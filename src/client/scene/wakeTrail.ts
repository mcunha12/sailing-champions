import { DynamicTexture, Scene, Texture } from '@babylonjs/core';
import type { GraphicsQuality } from '../settings.ts';

export interface WakeBoatSample {
  x: number;
  z: number;
  heading: number;
  speed: number;
  speedRatio: number;
  slamImpact: number;
}

/**
 * Mapa dinâmico móvel de rastro fluido persistente (84m x 84m ao redor do foco).
 * RGBA:
 * - R: Densidade de espuma persistente (0..1)
 * - G: Deslocamento 3D da superfície (0.5 = neutro, >0.5 = onda de proa/V-wake, <0.5 = cava de popa)
 * - B: Turbulência/bolhas de espuma espessa (0..1)
 */
export class WakeTrailSystem {
  public readonly worldSize = 84.0;
  private resolution: number;
  private texture: DynamicTexture;
  private scratchCanvas: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;

  private originX = -42.0;
  private originZ = -42.0;
  private initialized = false;
  private accumTime = 0;

  constructor(scene: Scene, quality: GraphicsQuality) {
    this.resolution = quality === 'high' ? 512 : 256;
    this.texture = this.createTexture(scene, this.resolution);

    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = this.resolution;
    this.scratchCanvas.height = this.resolution;
    const ctx = this.scratchCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Falha ao criar contexto 2D para WakeTrailSystem');
    }
    this.scratchCtx = ctx;
    this.clearNeutral();
  }

  private createTexture(scene: Scene, res: number): DynamicTexture {
    const tex = new DynamicTexture(
      'oceanWakeTrailTex',
      { width: res, height: res },
      scene,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    return tex;
  }

  public getTexture(): DynamicTexture {
    return this.texture;
  }

  public getOriginX(): number {
    return this.originX;
  }

  public getOriginZ(): number {
    return this.originZ;
  }

  public setQuality(scene: Scene, quality: GraphicsQuality): DynamicTexture {
    const desired = quality === 'high' ? 512 : 256;
    if (desired === this.resolution) return this.texture;

    this.texture.dispose();
    this.resolution = desired;
    this.texture = this.createTexture(scene, desired);
    this.scratchCanvas.width = desired;
    this.scratchCanvas.height = desired;
    this.initialized = false;
    this.clearNeutral();
    return this.texture;
  }

  public dispose(): void {
    this.texture.dispose();
  }

  private clearNeutral(): void {
    const ctx = this.texture.getContext() as unknown as CanvasRenderingContext2D;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgb(0, 128, 0)';
    ctx.fillRect(0, 0, this.resolution, this.resolution);
    this.texture.update(false);
  }

  public update(
    focusX: number,
    focusZ: number,
    boats: readonly WakeBoatSample[],
    dt: number
  ): void {
    this.accumTime += dt;
    if (this.accumTime < 1 / 50) return;
    const stepDt = Math.min(0.06, this.accumTime);
    this.accumTime = 0;

    const res = this.resolution;
    const texelSize = this.worldSize / res;

    const desiredOriginX = Math.floor((focusX - this.worldSize * 0.5) / texelSize) * texelSize;
    const desiredOriginZ = Math.floor((focusZ - this.worldSize * 0.5) / texelSize) * texelSize;

    const ctx = this.texture.getContext() as unknown as CanvasRenderingContext2D;

    if (!this.initialized) {
      this.originX = desiredOriginX;
      this.originZ = desiredOriginZ;
      this.initialized = true;
      this.clearNeutral();
    } else {
      const shiftPxX = Math.round((desiredOriginX - this.originX) / texelSize);
      const shiftPxZ = Math.round((desiredOriginZ - this.originZ) / texelSize);

      if (Math.abs(shiftPxX) >= res || Math.abs(shiftPxZ) >= res) {
        this.originX = desiredOriginX;
        this.originZ = desiredOriginZ;
        this.clearNeutral();
      } else if (shiftPxX !== 0 || shiftPxZ !== 0) {
        this.scratchCtx.globalCompositeOperation = 'copy';
        this.scratchCtx.drawImage(ctx.canvas, 0, 0);

        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgb(0, 128, 0)';
        ctx.fillRect(0, 0, res, res);
        ctx.drawImage(this.scratchCanvas, -shiftPxX, -shiftPxZ);

        this.originX += shiftPxX * texelSize;
        this.originZ += shiftPxZ * texelSize;
      }
    }

    // Dissipação suave: esteira visível por ~6 segundos
    const decayAlpha = 1 - Math.exp(-stepDt * 0.48);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(0, 128, 0, ${decayAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, res, res);

    const pxPerMeter = res / this.worldSize;

    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      if (!b) continue;

      const u = (b.x - this.originX) / this.worldSize;
      const v = (b.z - this.originZ) / this.worldSize;
      if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) continue;

      const cx = u * res;
      const cy = v * res;
      const speedNorm = Math.max(0, Math.min(1.25, b.speedRatio));
      const intensity = Math.min(1.0, 0.14 + speedNorm * 0.80 + b.slamImpact * 0.45);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(b.heading);

      // A) Onda de proa chata (pram bow do Optimist) empurrando água em -Y
      const bowY = -1.08 * pxPerMeter;
      const bowRx = (0.76 + speedNorm * 0.56 + b.slamImpact * 0.40) * pxPerMeter;
      const bowRy = (0.50 + speedNorm * 0.34) * pxPerMeter;

      const bowGrad = ctx.createRadialGradient(0, bowY, bowRx * 0.14, 0, bowY, bowRx);
      const bowAlpha = Math.min(0.96, 0.30 + speedNorm * 0.64 + b.slamImpact * 0.38);
      bowGrad.addColorStop(0, `rgba(250, 244, 240, ${bowAlpha.toFixed(3)})`);
      bowGrad.addColorStop(0.55, `rgba(215, 220, 195, ${(bowAlpha * 0.60).toFixed(3)})`);
      bowGrad.addColorStop(1, 'rgba(0, 128, 0, 0)');

      ctx.save();
      ctx.scale(1, bowRy / Math.max(1, bowRx));
      ctx.fillStyle = bowGrad;
      ctx.beginPath();
      ctx.arc(0, bowY * (bowRx / Math.max(1, bowRy)), bowRx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // B) Quinas laterais + braços do V-wake + esteira larga da popa reta
      if (b.speed > 0.32) {
        const wakeSpread = (0.82 + speedNorm * 0.72) * pxPerMeter;
        const wakeBackY = (1.38 + speedNorm * 0.78) * pxPerMeter;
        const sideR = (0.58 + speedNorm * 0.46) * pxPerMeter;

        for (const side of [-1, 1]) {
          const sx = side * wakeSpread;
          const sy = wakeBackY * 0.55;
          const sGrad = ctx.createRadialGradient(sx, sy, sideR * 0.1, sx, sy, sideR);
          const sAlpha = Math.min(0.88, intensity * 0.55);
          sGrad.addColorStop(0, `rgba(232, 228, 210, ${sAlpha.toFixed(3)})`);
          sGrad.addColorStop(0.6, `rgba(150, 180, 138, ${(sAlpha * 0.46).toFixed(3)})`);
          sGrad.addColorStop(1, 'rgba(0, 128, 0, 0)');
          ctx.fillStyle = sGrad;
          ctx.beginPath();
          ctx.arc(sx, sy, sideR, 0, Math.PI * 2);
          ctx.fill();
        }

        const sternY = 1.25 * pxPerMeter;
        const sternR = (0.90 + speedNorm * 0.85) * pxPerMeter;
        const sternGrad = ctx.createRadialGradient(0, sternY, sternR * 0.1, 0, sternY, sternR);
        const sternAlpha = Math.min(0.94, intensity * 0.76);
        sternGrad.addColorStop(0, `rgba(242, 64, 248, ${sternAlpha.toFixed(3)})`);
        sternGrad.addColorStop(0.52, `rgba(190, 96, 185, ${(sternAlpha * 0.56).toFixed(3)})`);
        sternGrad.addColorStop(1, 'rgba(0, 128, 0, 0)');
        ctx.fillStyle = sternGrad;
        ctx.beginPath();
        ctx.arc(0, sternY, sternR, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    this.texture.update(false);
  }
}
