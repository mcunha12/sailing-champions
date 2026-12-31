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
 * - R: Espuma de superfície (braços em V e linha de proa) — quebrada por ruído granular no shader
 * - G: Deslocamento 3D da superfície (0.5 = neutro, >0.5 = onda de proa/V-wake, <0.5 = cava central)
 * - B: Água aerada submersa (brilho turquesa de bolhas sob a espuma)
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

    // Dissipação limpa (~4.5 segundos de rastro fluido sem acumular mancha parada)
    const decayAlpha = 1 - Math.exp(-stepDt * 0.65);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(0, 128, 0, ${decayAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, res, res);

    const pxPerMeter = res / this.worldSize;

    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      if (!b) continue;

      // Barco quase parado não gera bola branca
      if (b.speed < 0.25 && b.slamImpact < 0.1) continue;

      const u = (b.x - this.originX) / this.worldSize;
      const v = (b.z - this.originZ) / this.worldSize;
      if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) continue;

      const cx = u * res;
      const cy = v * res;
      const speedNorm = Math.max(0, Math.min(1.25, b.speed / 3.8));

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(b.heading);

      // 1) Linha fina de corte da proa chata do Optimist (-Y = frente, largura real ~1.1m)
      const bowY = -1.06 * pxPerMeter;
      const bowHalfW = (0.48 + speedNorm * 0.24 + b.slamImpact * 0.28) * pxPerMeter;
      const bowThick = (0.24 + speedNorm * 0.16) * pxPerMeter;
      const bowAlpha = Math.min(0.82, 0.15 + speedNorm * 0.55 + b.slamImpact * 0.35);

      const bowGrad = ctx.createRadialGradient(0, bowY, bowHalfW * 0.1, 0, bowY, bowHalfW);
      bowGrad.addColorStop(0, `rgba(215, 236, 245, ${bowAlpha.toFixed(3)})`);
      bowGrad.addColorStop(0.55, `rgba(145, 200, 205, ${(bowAlpha * 0.52).toFixed(3)})`);
      bowGrad.addColorStop(1, 'rgba(0, 128, 0, 0)');

      ctx.save();
      ctx.scale(1, bowThick / Math.max(1, bowHalfW));
      ctx.fillStyle = bowGrad;
      ctx.beginPath();
      ctx.arc(0, bowY * (bowHalfW / Math.max(1, bowThick)), bowHalfW, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2) Braços estreitos do V-wake partindo das quinas laterais da proa/meia-nau
      if (b.speed > 0.45) {
        const armOffsetX = (0.58 + speedNorm * 0.34) * pxPerMeter;
        const armOffsetY = (0.85 + speedNorm * 0.45) * pxPerMeter;
        const armR = (0.34 + speedNorm * 0.24) * pxPerMeter;
        const armAlpha = Math.min(0.75, speedNorm * 0.58);

        for (const side of [-1, 1]) {
          const sx = side * armOffsetX;
          const sy = armOffsetY;
          const sGrad = ctx.createRadialGradient(sx, sy, armR * 0.08, sx, sy, armR);
          sGrad.addColorStop(0, `rgba(205, 224, 220, ${armAlpha.toFixed(3)})`);
          sGrad.addColorStop(0.55, `rgba(120, 178, 175, ${(armAlpha * 0.45).toFixed(3)})`);
          sGrad.addColorStop(1, 'rgba(0, 128, 0, 0)');
          ctx.fillStyle = sGrad;
          ctx.beginPath();
          ctx.arc(sx, sy, armR, 0, Math.PI * 2);
          ctx.fill();
        }

        // 3) Faixa central turbulenta atrás do espelho de popa (mais turquesa aerado que branco chapado)
        const sternY = 1.28 * pxPerMeter;
        const sternR = (0.46 + speedNorm * 0.32) * pxPerMeter;
        const sternAlpha = Math.min(0.68, speedNorm * 0.54);
        const sternGrad = ctx.createRadialGradient(0, sternY, sternR * 0.1, 0, sternY, sternR);
        sternGrad.addColorStop(0, `rgba(165, 76, 245, ${sternAlpha.toFixed(3)})`);
        sternGrad.addColorStop(0.55, `rgba(95, 102, 185, ${(sternAlpha * 0.52).toFixed(3)})`);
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
