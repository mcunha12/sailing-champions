import { FreeCamera, Vector3 } from '@babylonjs/core';
import { sampleOceanWave } from '../../shared/waves.ts';

export interface BoatCameraUpdateInput {
  boatX: number;
  boatY: number;
  boatZ: number;
  boatHeading: number;
  speedRatio: number;
  waveSlamImpact: number;
  encounterIntensity?: number;
  dt: number;
  elapsed: number;
  shakeMultiplier: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + normalizeAngle(b - a) * t;
}

export class BoatCameraController {
  private readonly canvas: HTMLCanvasElement;

  private targetOrbitYaw = 0;
  private currentOrbitYaw = 0;

  // 0 = perto/baixo atrás do barco (estilo GTA); 1 = longe/alto (visão tática)
  private targetZoomT = 0.24;
  private currentZoomT = 0.24;

  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private activePointerType: string = 'mouse';

  private smoothedTarget = new Vector3(0, 1.2, 0);
  private initialized = false;

  private prevHeading = 0;
  private hasPrevHeading = false;
  private slamEnergy = 0;
  private turnShakeSmoothed = 0;
  private currentCameraWorldYaw = 0;

  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.style.touchAction = 'none';

    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => e.preventDefault();

    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
  }

  public dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
  }

  public resetBehindBoat(): void {
    this.targetOrbitYaw = 0;
  }

  public getCameraYaw(): number {
    return this.currentCameraWorldYaw;
  }

  public getZoomT(): number {
    return this.currentZoomT;
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('.ui-interactive, button, input, select, textarea, a'));
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.isInteractiveTarget(e.target)) return;
    if (this.activePointerId !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;

    this.activePointerId = e.pointerId;
    this.activePointerType = e.pointerType;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.activePointerId === null || e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const isTouch = this.activePointerType === 'touch' || this.activePointerType === 'pen';
    const yawSens = isTouch ? 0.0068 : 0.0052;

    this.targetOrbitYaw = normalizeAngle(this.targetOrbitYaw + dx * yawSens);

    if (isTouch) {
      // Arrastar para cima afasta e sobe a visão; arrastar para baixo aproxima atrás do barco
      const zoomSens = 0.0034;
      this.targetZoomT = clamp(this.targetZoomT - dy * zoomSens, 0, 1);
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId !== null && e.pointerId === this.activePointerId) {
      this.activePointerId = null;
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    const step = clamp(e.deltaY * 0.00085, -0.18, 0.18);
    this.targetZoomT = clamp(this.targetZoomT + step, 0, 1);
  }

  public update(camera: FreeCamera, input: BoatCameraUpdateInput): void {
    const dt = clamp(input.dt, 0.001, 0.05);

    const orbitSmooth = 1 - Math.exp(-dt * 12.5);
    const zoomSmooth = 1 - Math.exp(-dt * 9.5);
    this.currentOrbitYaw = lerpAngle(this.currentOrbitYaw, this.targetOrbitYaw, orbitSmooth);
    this.currentZoomT = lerp(this.currentZoomT, this.targetZoomT, zoomSmooth);

    let yawRate = 0;
    if (this.hasPrevHeading) {
      yawRate = normalizeAngle(input.boatHeading - this.prevHeading) / dt;
    }
    this.prevHeading = input.boatHeading;
    this.hasPrevHeading = true;

    if (input.waveSlamImpact > 0.01) {
      this.slamEnergy = Math.min(1.0, Math.max(this.slamEnergy, input.waveSlamImpact));
    }
    this.slamEnergy *= Math.exp(-dt * 6.8);

    const rawTurnShake =
      clamp((Math.abs(yawRate) - 0.35) * 0.42, 0, 1) * clamp(input.speedRatio, 0, 1.2);
    this.turnShakeSmoothed = lerp(this.turnShakeSmoothed, rawTurnShake, 1 - Math.exp(-dt * 8.0));

    const z = this.currentZoomT;
    const zCurve = z * z * (3 - 2 * z);

    const speedPull = Math.min(0.32, input.speedRatio * 0.25) * (1 - zCurve * 0.5);
    const distance = lerp(3.85, 14.5, zCurve) - speedPull;
    const pitchRad = lerp((13.5 * Math.PI) / 180, (44.0 * Math.PI) / 180, zCurve);

    const camYaw = input.boatHeading + this.currentOrbitYaw;
    this.currentCameraWorldYaw = normalizeAngle(camYaw);

    const fwdX = Math.sin(camYaw);
    const fwdZ = -Math.cos(camYaw);
    const rightX = Math.cos(camYaw);
    const rightZ = Math.sin(camYaw);

    const lookAhead = lerp(2.6, 0.9, zCurve);
    const targetHeight = input.boatY + lerp(1.18, 0.75, zCurve);
    const desiredTargetX = input.boatX + fwdX * lookAhead;
    const desiredTargetZ = input.boatZ + fwdZ * lookAhead;

    if (!this.initialized) {
      this.smoothedTarget.set(desiredTargetX, targetHeight, desiredTargetZ);
      this.initialized = true;
    } else {
      const targetSmooth = 1 - Math.exp(-dt * 14.0);
      this.smoothedTarget.x = lerp(this.smoothedTarget.x, desiredTargetX, targetSmooth);
      this.smoothedTarget.y = lerp(this.smoothedTarget.y, targetHeight, targetSmooth);
      this.smoothedTarget.z = lerp(this.smoothedTarget.z, desiredTargetZ, targetSmooth);
    }

    const horizDist = Math.cos(pitchRad) * distance;
    const vertDist = Math.sin(pitchRad) * distance;

    let camX = input.boatX - fwdX * horizDist;
    let camZ = input.boatZ - fwdZ * horizDist;
    let camY = input.boatY + 1.05 + vertDist;

    const encounter = clamp(input.encounterIntensity ?? 0, 0, 1.4);
    const shakeScale = input.shakeMultiplier;
    if (shakeScale > 0.001) {
      const t = input.elapsed;
      const slamY =
        (Math.sin(t * 42.0) * 0.65 + Math.cos(t * 67.0) * 0.35) *
        this.slamEnergy *
        0.24 *
        shakeScale;
      const slamX = Math.sin(t * 31.0) * this.slamEnergy * 0.10 * shakeScale;

      const turnVib =
        (Math.sin(t * 28.0) * 0.6 + Math.cos(t * 49.0) * 0.4) *
        this.turnShakeSmoothed *
        0.11 *
        shakeScale;
      const turnLean = clamp(yawRate * 0.08, -0.22, 0.22) * input.speedRatio * shakeScale;

      // Encounter-frequency rhythmic chop vibration: faster & crisper punching into head seas, calmer downwind.
      const chopFreq = 12.5 + encounter * 9.5;
      const chopAmp = (Math.max(0, input.speedRatio - 0.35) * 0.030 + encounter * 0.032) * shakeScale;
      const highSpeedChop = Math.sin(t * chopFreq) * chopAmp;

      camX += rightX * (slamX + turnVib + turnLean);
      camZ += rightZ * (slamX + turnVib + turnLean);
      camY += slamY + highSpeedChop;
    }

    const waveAtCam = sampleOceanWave(camX, camZ, input.elapsed);
    const minSafeY = waveAtCam.height + 0.58;
    if (camY < minSafeY) {
      camY = minSafeY;
    }

    camera.position.set(camX, camY, camZ);
    camera.setTarget(this.smoothedTarget);

    const nearBoost = 1 - zCurve * 0.55;
    const encounterFov = encounter * 0.045 * nearBoost;
    const targetFov = 0.88 + clamp((input.speedRatio - 0.10) * 0.24 * nearBoost + encounterFov, 0, 0.26);
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-dt * 4.5));
  }
}
