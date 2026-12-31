import {
  AbstractEngine,
  DefaultRenderingPipeline,
  Engine,
  FreeCamera,
  ImageProcessingConfiguration,
  Scene,
  ShadowGenerator,
  Vector3,
  WebGPUEngine
} from '@babylonjs/core';
import type { BoatSnapshot, RoomStateSnapshot } from '../../shared/protocol.ts';
import { createOceanEnvironment, type OceanEnvironment } from './ocean.ts';
import { OptimistBoatMesh, type OptimistVisualState } from './optimist.ts';
import { CourseMarkers } from './buoys.ts';
import { WindAndSprayEffects } from './windEffects.ts';
import { WindSockIndicator } from './windsock.ts';
import { WindArrow3DIndicator } from './windArrow3d.ts';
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
  private windArrow3D: WindArrow3DIndicator | null = null;
  private wakeTrail: WakeTrailSystem | null = null;
  private cameraController: BoatCameraController | null = null;
  private idleBoat: OptimistBoatMesh | null = null;
  private shadowGenerator: ShadowGenerator | null = null;
  private pipeline: DefaultRenderingPipeline | null = null;
  private readonly boats = new Map<string, { mesh: OptimistBoatMesh; current: OptimistVisualState; target: OptimistVisualState }>();

  private disposed = false;
  private startPerfMs = performance.now();
  private lastFrameMs = performance.now();
  private heroId: string | null = null;
  private latestState: RoomStateSnapshot | null = null;
  private isLiveRace = false;
  private settings: GameSettings = getDefaultSettings();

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
    camera.layerMask = 0x0fffffff;
    this.camera = camera;

    this.windArrow3D = new WindArrow3DIndicator(scene);
    this.windArrow3D.updateViewport(this.canvas.clientWidth, this.canvas.clientHeight);
    scene.activeCameras = [camera, this.windArrow3D.camera];
    scene.cameraToUseForPointers = camera;

    this.ocean = createOceanEnvironment(scene);
    this.markers = new CourseMarkers(scene);
    this.windEffects = new WindAndSprayEffects(scene);
    this.windSock = new WindSockIndicator(scene);
    this.wakeTrail = new WakeTrailSystem(scene, this.settings.graphicsQuality);
    this.ocean.setWakeTexture(this.wakeTrail.getTexture());
    this.cameraController = new BoatCameraController(this.canvas);
    this.idleBoat = new OptimistBoatMesh(scene, 'idle', true);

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
    pipeline.bloomThreshold = 0.88;
    pipeline.bloomWeight = 0.30;
    pipeline.bloomKernel = 56;
    pipeline.bloomScale = 0.5;
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipeline.imageProcessing.exposure = 1.02;
    pipeline.imageProcessing.contrast = 1.10;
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
      this.pipeline.bloomWeight = q === 'high' ? 0.30 : 0.22;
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

  syncRoomState(state: RoomStateSnapshot | null, playerId: string | null): void {
    this.latestState = state;
    this.heroId = playerId;
    const racingOrStart = state !== null && (state.phase === 'pre_start' || state.phase === 'racing' || state.phase === 'finished');
    this.isLiveRace = racingOrStart;

    if (!this.scene || !this.idleBoat) return;

    this.idleBoat.setVisible(!racingOrStart);

    if (!state || !racingOrStart) {
      for (const entry of this.boats.values()) {
        entry.mesh.setVisible(false);
      }
      return;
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
      if (existing) {
        existing.target = nextTarget;
        existing.mesh.setVisible(true);
      } else {
        const isHero = b.id === playerId;
        const accent = RIVAL_ACCENTS[idx % RIVAL_ACCENTS.length] ?? '#2c6e8f';
        const mesh = new OptimistBoatMesh(this.scene!, b.id, isHero, accent);
        if (this.shadowGenerator) {
          for (const m of mesh.shadowMeshes) {
            this.shadowGenerator.addShadowCaster(m, true);
          }
        }
        this.boats.set(b.id, { mesh, current: { ...nextTarget }, target: nextTarget });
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
    this.windArrow3D?.updateViewport(this.canvas.clientWidth, this.canvas.clientHeight);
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
    const wakeSamples: WakeBoatSample[] = [];
    const windDirRad = this.latestState?.windDirRad ?? 0;
    const windSpeedKts = this.latestState?.windSpeedKts ?? 12;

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
      for (const entry of this.boats.values()) {
        const c = entry.current;
        const t = entry.target;
        c.x += (t.x - c.x) * smooth;
        c.z += (t.z - c.z) * smooth;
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
        entry.mesh.update(c, elapsed, dt);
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

        this.cameraController.update(this.camera, {
          boatX: h.x,
          boatY: heroEntry.mesh.getWorldY(),
          boatZ: h.z,
          boatHeading: h.heading,
          speedRatio: h.speedRatio,
          waveSlamImpact: heroSlamImpact,
          dt,
          elapsed,
          shakeMultiplier: getShakeMultiplier(this.settings.cameraShake)
        });
      }
    }

    this.windSock.setVisible(this.isLiveRace);
    if (this.isLiveRace) {
      this.windSock.update(focusX, focusZ, windDirRad, windSpeedKts, elapsed);
    }

    const showWindArrow =
      this.latestState !== null &&
      (this.latestState.phase === 'pre_start' || this.latestState.phase === 'racing');
    this.windArrow3D?.update(
      windDirRad,
      windSpeedKts,
      this.cameraController?.getCameraYaw() ?? 0,
      elapsed,
      dt,
      showWindArrow
    );

    if (this.wakeTrail) {
      this.wakeTrail.update(focusX, focusZ, wakeSamples, dt);
      this.ocean.update(
        elapsed,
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
      elapsed,
      focusX,
      focusZ,
      heroHeading,
      heroSpeed,
      heroSpeedRatio,
      windDirRad,
      windSpeedKts,
      heroSlamImpact
    );
    this.markers.update(elapsed);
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
    this.windArrow3D?.dispose();
    this.wakeTrail?.dispose();
    this.cameraController?.dispose();
    this.idleBoat?.dispose();
    for (const entry of this.boats.values()) {
      entry.mesh.dispose();
    }
    this.boats.clear();
    this.scene?.dispose();
    this.engine?.dispose();
    this.canvas.remove();
  }
}
