import {
  AbstractEngine,
  AssetContainer,
  DefaultRenderingPipeline,
  Engine,
  FreeCamera,
  ImageProcessingConfiguration,
  Scene,
  ShadowGenerator,
  Vector3,
  WebGPUEngine
} from '@babylonjs/core';
import type { BoatInput, BoatSnapshot, ClientBoatPose, CourseId, RoomStateSnapshot } from '../../shared/protocol.ts';
import { getCourseDefinition } from '../../shared/course.ts';
import {
  computeIdealSheet,
  computeWindShadowFactor,
  createBoatPhysics,
  normalizeAngle,
  resolveCollisions,
  stepBoatPhysics,
  type BoatPhysicsState
} from '../../shared/physics.ts';
import { sampleWind } from '../../shared/wind.ts';
import { createOceanEnvironment, type OceanEnvironment } from './ocean.ts';
import { OptimistBoatMesh, type OptimistVisualState } from './optimist.ts';
import { loadOptimistAssetContainer } from './optimistAsset.ts';
import { CourseMarkers } from './buoys.ts';
import { WindAndSprayEffects } from './windEffects.ts';
import { WindSockIndicator } from './windsock.ts';
import { WakeTrailSystem, type WakeBoatSample } from './wakeTrail.ts';
import { SailingAudio } from './audio.ts';
import { BoatCameraController } from './BoatCameraController.ts';
import {
  getDefaultSettings,
  getMaxDprForQuality,
  getShakeMultiplier,
  type GameSettings
} from '../settings.ts';

const RIVAL_ACCENTS = ['#2c6e8f', '#8f3a2c', '#2e6f56', '#6b538c', '#8a6d2c', '#456375'];

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  return a + diff * t;
}

export class SceneEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly audio = new SailingAudio();
  private engine: AbstractEngine | null = null;
  private scene: Scene | null = null;
  private camera: FreeCamera | null = null;
  private ocean: OceanEnvironment | null = null;
  private markers: CourseMarkers | null = null;
  private windEffects: WindAndSprayEffects | null = null;
  private windSock: WindSockIndicator | null = null;
  private wakeTrail: WakeTrailSystem | null = null;
  private cameraController: BoatCameraController | null = null;
  private optimistGlbContainer: AssetContainer | null = null;
  private idleBoat: OptimistBoatMesh | null = null;
  private shadowGenerator: ShadowGenerator | null = null;
  private pipeline: DefaultRenderingPipeline | null = null;
  private readonly boats = new Map<
    string,
    {
      mesh: OptimistBoatMesh;
      current: OptimistVisualState;
      target: OptimistVisualState;
      targetVx: number;
      targetVz: number;
      lastTargetPerfMs: number;
    }
  >();

  private disposed = false;
  private startPerfMs = performance.now();
  private lastFrameMs = performance.now();
  private heroId: string | null = null;
  private latestState: RoomStateSnapshot | null = null;
  private isLiveRace = false;
  private settings: GameSettings = getDefaultSettings();
  private idleSailCode = 'BRA 4166';
  private idleHullColor = '#ffffff';

  // Client-sided physics for own boat (0ms input lag) synced with raceStartEpochMs + NTP clock offset.
  private localInput: BoatInput = { steer: 0, sheet: 0, daggerDelta: 0 };
  private pendingDaggerDelta = 0;
  private clockOffsetMs = 0;
  private localHeroPhysics: BoatPhysicsState | null = null;
  private localHeroRaceKey = '';
  private localBuoyCooldowns = new Map<string, number>();
  private poseSendAccum = 0;
  private onLocalBoatPose: ((pose: ClientBoatPose) => void) | null = null;
  // Virtual Regatta-style autopilot: optional Auto-Trim (sail+daggerboard), TWA Lock & surgical PD Auto-Tack/Jibe.
  private autoTrimEnabled = false;
  private lastAutoDaggerMs = 0;
  private autoTackTargetTwa: number | null = null;
  private autoTackExpireMs = 0;
  private lockedTwaRad: number | null = null;
  private wasManualSteering = false;
  private onAutoTackStateChange: ((active: boolean) => void) | null = null;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.outline = 'none';
    container.appendChild(this.canvas);

    window.addEventListener('resize', this.handleResize);
    void this.initAsync();
  }

  private async initAsync(): Promise<void> {
    let eng: AbstractEngine;
    try {
      const supportsWebGPU = await WebGPUEngine.IsSupportedAsync;
      if (supportsWebGPU && !this.disposed) {
        const gpuEngine = new WebGPUEngine(this.canvas, { antialias: true, adaptToDeviceRatio: true });
        await gpuEngine.initAsync();
        eng = gpuEngine;
      } else {
        eng = new Engine(this.canvas, true, { preserveDrawingBuffer: false, stencil: true, powerPreference: 'high-performance' }, true);
      }
    } catch {
      eng = new Engine(this.canvas, true, { preserveDrawingBuffer: false, stencil: true, powerPreference: 'high-performance' }, true);
    }

    if (this.disposed) {
      eng.dispose();
      return;
    }

    this.engine = eng;
    const scene = new Scene(eng);
    scene.useRightHandedSystem = true;
    // Preserve depth across groups: Group 0 (seabed+hills+boats) -> Group 1 (cockpit water mask)
    // -> Group 2 (transparent ocean+rail) -> Group 3 (wake foam patches, bow spray & wind streaks).
    scene.setRenderingAutoClearDepthStencil(1, false, false, false);
    scene.setRenderingAutoClearDepthStencil(2, false, false, false);
    scene.setRenderingAutoClearDepthStencil(3, false, false, false);
    this.scene = scene;

    const camera = new FreeCamera('povCamera', new Vector3(-1.6, 2.35, 29.2), scene);
    camera.minZ = 0.25;
    camera.maxZ = 4800;
    camera.fov = 0.94;
    this.camera = camera;

    this.ocean = createOceanEnvironment(scene);
    this.markers = new CourseMarkers(scene);
    this.windEffects = new WindAndSprayEffects(scene);
    this.windSock = new WindSockIndicator(scene);
    this.wakeTrail = new WakeTrailSystem(scene, this.settings.graphicsQuality);
    this.ocean.setWakeTexture(this.wakeTrail.getTexture());
    this.cameraController = new BoatCameraController(this.canvas);
    this.optimistGlbContainer = await loadOptimistAssetContainer(scene);
    if (this.disposed) {
      this.optimistGlbContainer?.dispose();
      this.optimistGlbContainer = null;
      return;
    }
    this.idleBoat = new OptimistBoatMesh(
      scene,
      'idle',
      true,
      '#1b4d6e',
      this.optimistGlbContainer,
      this.idleSailCode,
      this.idleHullColor
    );

    // Real PCF soft shadow map from sunlight onto Optimist cockpit, floorboards & hull (NotSlopexe Ep. 4/8).
    const sg = new ShadowGenerator(1024, this.ocean.sunLight);
    sg.usePercentageCloserFiltering = true;
    sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    sg.bias = 0.0008;
    for (const m of this.idleBoat.shadowMeshes) {
      sg.addShadowCaster(m, true);
    }
    this.shadowGenerator = sg;

    const pipeline = new DefaultRenderingPipeline('defaultPipeline', true, scene, [camera]);
    pipeline.samples = 4;
    pipeline.fxaaEnabled = true;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 1.05;
    pipeline.bloomWeight = 0.24;
    pipeline.bloomKernel = 56;
    pipeline.bloomScale = 0.5;
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipeline.imageProcessing.exposure = 1.02;
    pipeline.imageProcessing.contrast = 1.11;
    this.pipeline = pipeline;

    if (this.latestState) {
      this.syncRoomState(this.latestState, this.heroId);
    }

    this.applyGraphicsProfile();

    eng.runRenderLoop(() => {
      if (this.disposed) return;
      this.renderFrame();
    });
  }

  unlockAudio(): void {
    this.audio.unlock();
  }

  public applySettings(next: GameSettings): void {
    this.settings = next;
    this.applyGraphicsProfile();
  }

  private applyGraphicsProfile(): void {
    if (!this.engine) return;
    const q = this.settings.graphicsQuality;

    const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetDpr = Math.min(nativeDpr, getMaxDprForQuality(q));
    this.engine.setHardwareScalingLevel(1 / Math.max(0.5, targetDpr));

    if (this.pipeline) {
      this.pipeline.samples = q === 'high' ? 4 : q === 'balanced' ? 2 : 1;
      this.pipeline.fxaaEnabled = true;
      this.pipeline.bloomEnabled = q !== 'low';
      this.pipeline.bloomWeight = q === 'high' ? 0.24 : 0.17;
    }

    if (this.shadowGenerator) {
      this.shadowGenerator.filteringQuality =
        q === 'high'
          ? ShadowGenerator.QUALITY_HIGH
          : q === 'balanced'
            ? ShadowGenerator.QUALITY_MEDIUM
            : ShadowGenerator.QUALITY_LOW;
    }

    if (this.scene && this.wakeTrail && this.ocean) {
      const tex = this.wakeTrail.setQuality(this.scene, q);
      this.ocean.setWakeTexture(tex);
    }

    this.windEffects?.setQuality(q);

    this.engine.resize();
  }

  public getCameraYaw(): number {
    return this.cameraController?.getCameraYaw() ?? 0;
  }

  public resetCameraBehindBoat(): void {
    this.cameraController?.resetBehindBoat();
  }

  public setLocalInput(input: BoatInput): void {
    // Manual steering immediately cancels any active auto-tack maneuver and releases TWA lock.
    if (input.steer !== 0) {
      this.lockedTwaRad = null;
      this.wasManualSteering = true;
      if (this.autoTackTargetTwa !== null) {
        this.autoTackTargetTwa = null;
        this.onAutoTackStateChange?.(false);
      }
    }
    this.localInput.steer = input.steer;
    this.localInput.sheet = input.sheet;
    if (input.daggerDelta !== 0) {
      this.pendingDaggerDelta += input.daggerDelta;
    }
  }

  public setAutoTrim(enabled: boolean): void {
    this.autoTrimEnabled = enabled;
    if (!enabled) {
      this.lockedTwaRad = null;
      if (this.autoTackTargetTwa !== null) {
        this.autoTackTargetTwa = null;
        this.onAutoTackStateChange?.(false);
      }
    }
  }

  public setAutoTackCallback(cb: ((active: boolean) => void) | null): void {
    this.onAutoTackStateChange = cb;
  }

  /**
   * Virtual Regatta-style 1-click Tack (upwind/reach) or Jibe (downwind):
   * locks onto the canonical optimal TWA on the opposite tack with zero-overshoot PD steering.
   */
  public triggerAutoTack(): void {
    if (!this.localHeroPhysics || !this.isLiveRace) return;
    if (this.autoTackTargetTwa !== null) {
      this.autoTackTargetTwa = null;
      this.onAutoTackStateChange?.(false);
      return;
    }
    const ph = this.localHeroPhysics;
    const syncedTime = this.latestState?.raceStartEpochMs
      ? Math.max(0, (Date.now() + this.clockOffsetMs - this.latestState.raceStartEpochMs) / 1000)
      : 0;
    const wind = sampleWind(ph.x, ph.z, syncedTime, this.latestState?.windSeed ?? 0);
    const twa = normalizeAngle(ph.heading - wind.fromRad);
    const absTwa = Math.abs(twa);
    const side = twa >= 0 ? 1 : -1;

    let targetRelTwa: number;
    if (absTwa < 2.05) {
      // Close-hauled (<66°) always snaps cleanly to optimal 45.8° (0.80 rad) on the opposite tack;
      // broader reaches mirror cleanly so the boat never degrades its angle across tacks.
      const angle = absTwa <= 1.15 ? 0.80 : Math.min(1.65, absTwa);
      targetRelTwa = -side * angle;
    } else {
      // Downwind jibe always snaps cleanly to optimal broad-reach/run ~152° (2.65 rad) on the opposite tack.
      targetRelTwa = -side * 2.65;
    }

    this.lockedTwaRad = null;
    this.autoTackTargetTwa = targetRelTwa;
    this.autoTackExpireMs = performance.now() + 6500;
    this.onAutoTackStateChange?.(true);
  }

  public setClockOffset(offsetMs: number): void {
    this.clockOffsetMs = offsetMs;
  }

  public setLocalPoseCallback(cb: ((pose: ClientBoatPose) => void) | null): void {
    this.onLocalBoatPose = cb;
  }

  public setPreviewCourse(courseId: CourseId): void {
    this.markers?.setCourse(courseId);
    this.ocean?.setCourseBuoys(getCourseDefinition(courseId).buoys);
  }

  public setIdleBoatCustomization(sailCode: string, hullColor: string): void {
    this.idleSailCode = sailCode;
    this.idleHullColor = hullColor;
    this.idleBoat?.applyCustomization(sailCode, hullColor);
  }

  syncRoomState(state: RoomStateSnapshot | null, playerId: string | null): void {
    this.latestState = state;
    this.heroId = playerId;
    const racingOrStart = state !== null && (state.phase === 'pre_start' || state.phase === 'racing' || state.phase === 'finished');
    this.isLiveRace = racingOrStart;

    if (!this.scene || !this.idleBoat) return;

    if (state?.courseId) {
      this.markers?.setCourse(state.courseId);
      this.ocean?.setCourseBuoys(getCourseDefinition(state.courseId).buoys);
    }

    this.idleBoat.setVisible(!racingOrStart);

    if (!state || !racingOrStart) {
      this.localHeroPhysics = null;
      this.localHeroRaceKey = '';
      this.localBuoyCooldowns.clear();
      this.lockedTwaRad = null;
      this.wasManualSteering = false;
      if (this.autoTackTargetTwa !== null) {
        this.autoTackTargetTwa = null;
        this.onAutoTackStateChange?.(false);
      }
      for (const entry of this.boats.values()) {
        entry.mesh.setVisible(false);
      }
      return;
    }

    const raceKey = `${state.code}:${state.raceIndex}`;
    if (raceKey !== this.localHeroRaceKey) {
      this.localHeroRaceKey = raceKey;
      this.localHeroPhysics = null;
      this.localBuoyCooldowns.clear();
    }

    this.audio.checkStartHorn(state.countdownSeconds, state.phase === 'pre_start');

    const activeIds = new Set<string>();
    state.boats.forEach((b: BoatSnapshot, idx: number) => {
      activeIds.add(b.id);
      const nextTarget: OptimistVisualState = {
        x: b.x,
        z: b.z,
        heading: b.heading,
        speed: b.speed,
        heel: b.heel,
        pitch: b.pitch,
        rudder: b.rudder,
        sailAngle: b.sailAngle,
        daggerNotch: b.daggerNotch,
        telltaleInner: b.telltaleInner,
        telltaleOuter: b.telltaleOuter,
        luffAmount: b.luffAmount ?? 0,
        sailEfficiency: b.sailEfficiency ?? 0.85,
        speedRatio: b.speedRatio ?? 0,
        awa: b.awa ?? 0.7,
        ghost: b.ghost
      };

      const existing = this.boats.get(b.id);
      const nowPerf = performance.now();
      if (existing) {
        existing.target = nextTarget;
        existing.targetVx = b.vx ?? 0;
        existing.targetVz = b.vz ?? 0;
        existing.lastTargetPerfMs = nowPerf;
        existing.mesh.setVisible(true);
      } else {
        const isHero = b.id === playerId;
        const accent = RIVAL_ACCENTS[idx % RIVAL_ACCENTS.length] ?? '#2c6e8f';
        const mesh = new OptimistBoatMesh(
          this.scene!,
          b.id,
          isHero,
          accent,
          this.optimistGlbContainer,
          b.sailCode,
          b.hullColor ?? '#ffffff'
        );
        if (this.shadowGenerator) {
          for (const m of mesh.shadowMeshes) {
            this.shadowGenerator.addShadowCaster(m, true);
          }
        }
        this.boats.set(b.id, {
          mesh,
          current: { ...nextTarget },
          target: nextTarget,
          targetVx: b.vx ?? 0,
          targetVz: b.vz ?? 0,
          lastTargetPerfMs: nowPerf
        });
      }

      if (b.id === playerId && !this.localHeroPhysics) {
        const ph = createBoatPhysics(b.id, b.x, b.z, b.heading);
        ph.vx = b.vx ?? 0;
        ph.vz = b.vz ?? 0;
        ph.speed = b.speed;
        ph.sailSheet = b.sailSheet;
        ph.sailAngle = b.sailAngle;
        ph.daggerNotch = b.daggerNotch;
        ph.ghost = b.ghost;
        this.localHeroPhysics = ph;
      }
    });

    for (const [id, entry] of this.boats.entries()) {
      if (!activeIds.has(id)) {
        entry.mesh.dispose();
        this.boats.delete(id);
      }
    }

    const hero = playerId ? state.boats.find((b) => b.id === playerId) : undefined;
    this.audio.updateAmbience(state.windSpeedKts, hero?.speed ?? 0);
  }

  private readonly handleResize = (): void => {
    this.applyGraphicsProfile();
  };

  private renderFrame(): void {
    if (!this.scene || !this.camera || !this.ocean || !this.markers || !this.idleBoat || !this.windEffects || !this.windSock) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    const elapsed = (nowMs - this.startPerfMs) / 1000;

    let focusX = 2.2;
    let focusZ = 22;
    let heroHeading = -0.42;
    let heroSpeed = 0.8;
    let heroSpeedRatio = 0.2;
    let heroSlamImpact = 0;
    let heroEncounter = 0;
    const wakeSamples: WakeBoatSample[] = [];
    let windDirRad = this.latestState?.windDirRad ?? 0;
    let windSpeedKts = this.latestState?.windSpeedKts ?? 12;

    // Synchronized race clock (shared across all clients via raceStartEpochMs + NTP offset).
    const syncedRaceTime =
      this.isLiveRace && this.latestState?.raceStartEpochMs
        ? Math.max(0, (Date.now() + this.clockOffsetMs - this.latestState.raceStartEpochMs) / 1000)
        : elapsed;
    const windSeed = this.latestState?.windSeed ?? 0;
    if (this.isLiveRace && this.latestState?.raceStartEpochMs) {
      const localWind = sampleWind(focusX, focusZ, syncedRaceTime, windSeed);
      windDirRad = localWind.fromRad;
      windSpeedKts = localWind.speedKts;
    }

    if (!this.isLiveRace) {
      const idleHeading = -0.42 + Math.sin(elapsed * 0.35) * 0.04;
      this.idleBoat.update(
        {
          x: 2.2,
          z: 22,
          heading: idleHeading,
          speed: 0.8,
          heel: -0.10 + Math.sin(elapsed * 0.7) * 0.03,
          pitch: Math.cos(elapsed * 0.6) * 0.02,
          rudder: 0,
          sailAngle: -0.34,
          daggerNotch: 3,
          telltaleInner: 'streaming',
          telltaleOuter: 'streaming',
          luffAmount: 0.08,
          sailEfficiency: 0.88,
          speedRatio: 0.2,
          awa: 0.72,
          ghost: false
        },
        elapsed,
        dt
      );
      wakeSamples.push({
        x: 2.2,
        z: 22,
        heading: idleHeading,
        speed: 0.8,
        speedRatio: 0.2,
        slamImpact: 0
      });
      this.camera.fov = 0.94;
      this.camera.position.set(-1.6, 2.35, 29.2);
      this.camera.setTarget(new Vector3(1.8, 1.35, 16.0));
    } else {
      const smooth = Math.min(1, dt * 11);
      const canSimHeroLocally =
        this.localHeroPhysics !== null &&
        this.latestState !== null &&
        (this.latestState.phase === 'pre_start' || this.latestState.phase === 'racing');

      if (canSimHeroLocally && this.localHeroPhysics) {
        const heroSnap = this.heroId ? this.latestState?.boats.find((b) => b.id === this.heroId) : undefined;
        this.localHeroPhysics.ghost = heroSnap?.ghost ?? false;

        // Build lightweight rival list for aerodynamic wind shadow (dirty air).
        const otherPhysics: BoatPhysicsState[] = [this.localHeroPhysics];
        for (const [id, entry] of this.boats.entries()) {
          if (id === this.heroId || entry.current.ghost) continue;
          const proxy = createBoatPhysics(id, entry.current.x, entry.current.z, entry.current.heading);
          otherPhysics.push(proxy);
        }
        const shadow = computeWindShadowFactor(this.localHeroPhysics, otherPhysics, windDirRad);

        const subSteps = 4;
        const subDt = dt / subSteps;

        // Resolve autopilot steering (surgical PD Auto-Tack/Jibe + Casual TWA Lock) & Auto-Trim.
        const heroWind = sampleWind(
          this.localHeroPhysics.x,
          this.localHeroPhysics.z,
          syncedRaceTime,
          windSeed
        );
        let effSteer: number = this.localInput.steer;
        let effSheet: number = this.localInput.sheet;
        let effDagger: number = Math.sign(this.pendingDaggerDelta);
        if (this.pendingDaggerDelta !== 0) {
          this.pendingDaggerDelta -= Math.sign(this.pendingDaggerDelta);
        }

        if (this.autoTackTargetTwa !== null && effSteer === 0) {
          const targetHeading = normalizeAngle(heroWind.fromRad + this.autoTackTargetTwa);
          const err = normalizeAngle(targetHeading - this.localHeroPhysics.heading);
          if (
            (Math.abs(err) < 0.03 && Math.abs(this.localHeroPhysics.angularVelocity) < 0.14) ||
            nowMs >= this.autoTackExpireMs
          ) {
            this.lockedTwaRad = this.autoTrimEnabled ? this.autoTackTargetTwa : null;
            this.autoTackTargetTwa = null;
            this.onAutoTackStateChange?.(false);
          } else {
            // PD steering: smoothly counters angular velocity to land on exact target with zero overshoot.
            const pd = err * 3.4 - this.localHeroPhysics.angularVelocity * 0.72;
            effSteer = Math.max(-1, Math.min(1, pd));
          }
        } else if (this.autoTrimEnabled && effSteer === 0) {
          // Casual TWA Lock: once player releases steering and rotation settles, hold exact angle to wind.
          if (this.wasManualSteering && Math.abs(this.localHeroPhysics.angularVelocity) < 0.22) {
            this.wasManualSteering = false;
            const curTwa = normalizeAngle(this.localHeroPhysics.heading - heroWind.fromRad);
            // Lock only outside dead-upwind no-go zone so player isn't trapped in irons.
            this.lockedTwaRad = Math.abs(curTwa) >= 0.62 ? curTwa : null;
          }
          if (this.lockedTwaRad !== null) {
            const desiredHeading = normalizeAngle(heroWind.fromRad + this.lockedTwaRad);
            const err = normalizeAngle(desiredHeading - this.localHeroPhysics.heading);
            if (Math.abs(err) > 0.015 || Math.abs(this.localHeroPhysics.angularVelocity) > 0.04) {
              const pd = err * 2.6 - this.localHeroPhysics.angularVelocity * 0.55;
              effSteer = Math.max(-0.5, Math.min(0.5, pd));
            }
          }
        }

        if ((this.autoTrimEnabled || this.autoTackTargetTwa !== null) && effSheet === 0) {
          // During auto-tack, pre-trim sail directly for the target tack angle so it exits smoothly on rails.
          const refAngle =
            this.autoTackTargetTwa !== null
              ? Math.abs(this.autoTackTargetTwa) * 0.86
              : Math.abs(this.localHeroPhysics.awa);
          const targetSheet = computeIdealSheet(refAngle);
          const diff = this.localHeroPhysics.sailSheet - targetSheet;
          if (Math.abs(diff) > 0.015) {
            effSheet = Math.max(-1, Math.min(1, diff * 10));
          }
        }

        if (this.autoTrimEnabled && effDagger === 0 && nowMs - this.lastAutoDaggerMs >= 1600) {
          const absAwa = Math.abs(this.localHeroPhysics.awa);
          const desiredNotch = absAwa < 1.15 ? 4 : absAwa > 2.05 ? 0 : 2;
          if (desiredNotch > this.localHeroPhysics.daggerNotch) {
            effDagger = 1;
            this.lastAutoDaggerMs = nowMs;
          } else if (desiredNotch < this.localHeroPhysics.daggerNotch) {
            effDagger = -1;
            this.lastAutoDaggerMs = nowMs;
          }
        }

        const stepInput: BoatInput = {
          steer: effSteer,
          sheet: effSheet,
          daggerDelta: effDagger
        };
        for (let s = 0; s < subSteps; s++) {
          const subIn = s === 0 ? stepInput : { steer: stepInput.steer, sheet: stepInput.sheet, daggerDelta: 0 };
          stepBoatPhysics(this.localHeroPhysics, subIn, subDt, syncedRaceTime + s * subDt, windSeed, shadow);
        }
        // Static buoy collision locally so the boat never passes through buoys while sailing client-sided.
        const courseBuoys = getCourseDefinition(this.latestState?.courseId ?? 'medio').buoys;
        resolveCollisions([this.localHeroPhysics], this.localBuoyCooldowns, Date.now(), windDirRad, courseBuoys);

        this.poseSendAccum += dt;
        if (this.poseSendAccum >= 0.066 && this.onLocalBoatPose) {
          this.poseSendAccum = 0;
          const ph = this.localHeroPhysics;
          this.onLocalBoatPose({
            x: Number(ph.x.toFixed(2)),
            z: Number(ph.z.toFixed(2)),
            vx: Number(ph.vx.toFixed(2)),
            vz: Number(ph.vz.toFixed(2)),
            heading: Number(ph.heading.toFixed(4)),
            speed: Number(ph.speed.toFixed(2)),
            heel: Number(ph.heel.toFixed(3)),
            pitch: Number(ph.pitch.toFixed(3)),
            rudder: Number(ph.rudder.toFixed(3)),
            sailAngle: Number(ph.sailAngle.toFixed(3)),
            sailSheet: Number(ph.sailSheet.toFixed(3)),
            daggerNotch: ph.daggerNotch,
            telltaleInner: ph.telltaleInner,
            telltaleOuter: ph.telltaleOuter,
            luffAmount: Number(ph.luffAmount.toFixed(2)),
            sailEfficiency: Number(ph.sailEfficiency.toFixed(2)),
            speedRatio: Number(ph.speedRatio.toFixed(2)),
            legSpeedRatio: Number(ph.legSpeedRatio.toFixed(2)),
            awa: Number(ph.awa.toFixed(3))
          });
        }
      }

      for (const [id, entry] of this.boats.entries()) {
        const c = entry.current;
        if (id === this.heroId && canSimHeroLocally && this.localHeroPhysics) {
          const ph = this.localHeroPhysics;
          c.x = ph.x;
          c.z = ph.z;
          c.heading = ph.heading;
          c.speed = ph.speed;
          c.heel = ph.heel;
          c.pitch = ph.pitch;
          c.rudder = ph.rudder;
          c.sailAngle = ph.sailAngle;
          c.daggerNotch = ph.daggerNotch;
          c.telltaleInner = ph.telltaleInner;
          c.telltaleOuter = ph.telltaleOuter;
          c.luffAmount = ph.luffAmount;
          c.sailEfficiency = ph.sailEfficiency;
          c.speedRatio = ph.speedRatio;
          c.awa = ph.awa;
          c.ghost = ph.ghost;
          entry.mesh.update(c, syncedRaceTime, dt);
          continue;
        }

        // Rival boats: dead-reckoning extrapolation (clamped to 120ms) + smooth exponential interpolation.
        const t = entry.target;
        const extrapSec = Math.min(0.12, Math.max(0, (nowMs - entry.lastTargetPerfMs) / 1000));
        const predX = t.x + entry.targetVx * extrapSec;
        const predZ = t.z + entry.targetVz * extrapSec;

        c.x += (predX - c.x) * smooth;
        c.z += (predZ - c.z) * smooth;
        c.heading = lerpAngle(c.heading, t.heading, smooth);
        c.speed += (t.speed - c.speed) * smooth;
        c.heel += (t.heel - c.heel) * smooth;
        c.pitch += (t.pitch - c.pitch) * smooth;
        c.rudder += (t.rudder - c.rudder) * smooth;
        c.sailAngle += (t.sailAngle - c.sailAngle) * smooth;
        c.daggerNotch = t.daggerNotch;
        c.telltaleInner = t.telltaleInner;
        c.telltaleOuter = t.telltaleOuter;
        c.luffAmount += (t.luffAmount - c.luffAmount) * smooth;
        c.sailEfficiency += (t.sailEfficiency - c.sailEfficiency) * smooth;
        c.speedRatio += (t.speedRatio - c.speedRatio) * smooth;
        c.awa = lerpAngle(c.awa, t.awa, smooth);
        c.ghost = t.ghost;
        entry.mesh.update(c, syncedRaceTime, dt);
      }

      const heroEntry = (this.heroId ? this.boats.get(this.heroId) : undefined) ?? this.boats.values().next().value;
      for (const entry of this.boats.values()) {
        const isHero = entry === heroEntry;
        const slam = entry.mesh.consumeSlamImpact();
        if (isHero) heroSlamImpact = slam;
        if (!entry.current.ghost) {
          wakeSamples.push({
            x: entry.current.x,
            z: entry.current.z,
            heading: entry.current.heading,
            speed: entry.current.speed,
            speedRatio: entry.current.speedRatio,
            slamImpact: slam
          });
        }
      }

      if (heroEntry && this.cameraController) {
        const h = heroEntry.current;
        focusX = h.x;
        focusZ = h.z;
        heroHeading = h.heading;
        heroSpeed = h.speed;
        heroSpeedRatio = h.speedRatio;
        heroEncounter = heroEntry.mesh.getEncounterIntensity();

        this.cameraController.update(this.camera, {
          boatX: h.x,
          boatY: heroEntry.mesh.getWorldY(),
          boatZ: h.z,
          boatHeading: h.heading,
          speedRatio: h.speedRatio,
          waveSlamImpact: heroSlamImpact,
          encounterIntensity: heroEncounter,
          dt,
          elapsed,
          shakeMultiplier: getShakeMultiplier(this.settings.cameraShake)
        });

        this.audio.updateAmbience(windSpeedKts, heroSpeed, heroEncounter);
        if (heroSlamImpact > 0.10) {
          this.audio.playHullSlap(heroSlamImpact);
        }
      }
    }

    const visualTime = this.isLiveRace ? syncedRaceTime : elapsed;
    this.windSock.setVisible(this.isLiveRace);
    if (this.isLiveRace) {
      this.windSock.update(focusX, focusZ, windDirRad, windSpeedKts, visualTime);
    }

    if (this.wakeTrail) {
      this.wakeTrail.update(focusX, focusZ, wakeSamples, dt);
      this.ocean.update(
        visualTime,
        focusX,
        focusZ,
        this.camera.position,
        focusX,
        focusZ,
        heroHeading,
        heroSpeed,
        windDirRad,
        this.wakeTrail.getOriginX(),
        this.wakeTrail.getOriginZ(),
        this.wakeTrail.worldSize
      );
    }
    this.windEffects.update(
      dt,
      visualTime,
      focusX,
      focusZ,
      heroHeading,
      heroSpeed,
      heroSpeedRatio,
      windDirRad,
      windSpeedKts,
      heroSlamImpact,
      heroEncounter
    );
    this.markers.update(visualTime);
    this.scene.render();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.handleResize);
    this.audio.dispose();
    this.pipeline?.dispose();
    this.shadowGenerator?.dispose();
    this.ocean?.dispose();
    this.markers?.dispose();
    this.windEffects?.dispose();
    this.windSock?.dispose();
    this.wakeTrail?.dispose();
    this.cameraController?.dispose();
    this.idleBoat?.dispose();
    for (const entry of this.boats.values()) {
      entry.mesh.dispose();
    }
    this.boats.clear();
    this.optimistGlbContainer?.dispose();
    this.optimistGlbContainer = null;
    this.scene?.dispose();
    this.engine?.dispose();
    this.canvas.remove();
  }
}
