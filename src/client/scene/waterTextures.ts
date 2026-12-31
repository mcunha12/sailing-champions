import { Constants, RawTexture, Scene, Texture } from '@babylonjs/core';

export interface ProceduralWaterTextures {
  normalHeightTex: RawTexture;
  foamFrothTex: RawTexture;
  dispose: () => void;
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function smoothPeriodicNoise(u: number, v: number, period: number, seed: number): number {
  const fx = u * period;
  const fy = v * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

/**
 * Ruído periódico com picos esculpidos (ridged/sharp peaks + domain warp)
 * para gerar ondulações orgânicas estilo Sea of Thieves sem quadriculado.
 */
function evalTileableWaveHeight(u: number, v: number): number {
  const wx = (smoothPeriodicNoise(u, v, 4, 11) - 0.5) * 0.14;
  const wy = (smoothPeriodicNoise(u, v, 4, 29) - 0.5) * 0.14;
  const uu = u + wx;
  const vv = v + wy;

  let h = 0;
  let amp = 0.44;
  let period = 4;
  let norm = 0;

  for (let oct = 0; oct < 5; oct++) {
    const n = smoothPeriodicNoise(uu, vv, period, 101 + oct * 37);
    const ridged = 1.0 - Math.abs(n * 2.0 - 1.0);
    const sculpted = n * 0.42 + ridged * ridged * 0.58;
    h += sculpted * amp;
    norm += amp;
    period *= 2;
    amp *= 0.52;
  }

  return h / norm;
}

/**
 * Distância Worley/Voronoi periódica para bolhas reais de espuma oceânica (foam froth).
 */
function evalPeriodicWorley(u: number, v: number, cells: number, seed: number): number {
  const fx = u * cells;
  const fy = v * cells;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);

  let minDistSq = 4.0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = cx + 0.12 + 0.76 * hash2Periodic(cx, cy, cells, seed);
      const py = cy + 0.12 + 0.76 * hash2Periodic(cx, cy, cells, seed + 53);
      const ddx = px - fx;
      const ddy = py - fy;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < minDistSq) minDistSq = d2;
    }
  }
  return Math.sqrt(minDistSq);
}

/**
 * Gera duas texturas 256x256 100% tileáveis na GPU:
 * - normalHeightTex: R=nx, G=nz, B=ny (normal em tangent space), A=altura normalizada (0..1)
 * - foamFrothTex: R=espuma celular grossa, G=bolhas médias rendadas, B=espuma fina granulada
 */
export function createProceduralWaterTextures(scene: Scene): ProceduralWaterTextures {
  const size = 256;
  const heights = new Float32Array(size * size);

  // 1. Campo de altura orgânico tileável
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      heights[y * size + x] = evalTileableWaveHeight(u, v);
    }
  }

  let hMin = 1e9;
  let hMax = -1e9;
  for (let i = 0; i < heights.length; i++) {
    const val = heights[i] ?? 0;
    if (val < hMin) hMin = val;
    if (val > hMax) hMax = val;
  }
  const hSpan = Math.max(1e-4, hMax - hMin);
  for (let i = 0; i < heights.length; i++) {
    heights[i] = ((heights[i] ?? 0) - hMin) / hSpan;
  }

  // 2. Empacota Normal Map + Height em RGBA
  const normalData = new Uint8Array(size * size * 4);
  const strength = 5.4;
  const mask = size - 1;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = heights[ym * size + xm] ?? 0;
      const t = heights[ym * size + x] ?? 0;
      const tr = heights[ym * size + xp] ?? 0;
      const l = heights[y * size + xm] ?? 0;
      const r = heights[y * size + xp] ?? 0;
      const bl = heights[yp * size + xm] ?? 0;
      const b = heights[yp * size + x] ?? 0;
      const br = heights[yp * size + xp] ?? 0;

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.25 * strength;
      const dZ = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.25 * strength;

      const nx = -dX;
      const ny = 1.0;
      const nz = -dZ;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round(((nx * invLen) * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round(((ny * invLen) * 0.5 + 0.5) * 255);
      normalData[idx + 3] = Math.round((heights[y * size + x] ?? 0) * 255);
    }
  }

  const normalHeightTex = RawTexture.CreateRGBATexture(
    normalData,
    size,
    size,
    scene,
    true,
    false,
    Constants.TEXTURE_TRILINEAR_SAMPLINGMODE
  );
  normalHeightTex.name = 'oceanProcNormalHeightTex';
  normalHeightTex.wrapU = Texture.WRAP_ADDRESSMODE;
  normalHeightTex.wrapV = Texture.WRAP_ADDRESSMODE;

  // 3. Textura de espuma oceânica realista (bolhas Worley + espuma fina orgânica)
  const foamData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      const jx = (smoothPeriodicNoise(u, v, 8, 211) - 0.5) * 0.04;
      const jy = (smoothPeriodicNoise(u, v, 8, 227) - 0.5) * 0.04;
      const uu = u + jx;
      const vv = v + jy;

      const wLarge = evalPeriodicWorley(uu, vv, 10, 307);
      const wMed = evalPeriodicWorley(uu, vv, 22, 401);
      const wFine = evalPeriodicWorley(uu, vv, 44, 503);

      const clumps =
        smoothPeriodicNoise(uu, vv, 6, 601) * 0.55 +
        smoothPeriodicNoise(uu, vv, 14, 617) * 0.30 +
        Math.min(1, wLarge * 1.1) * 0.15;

      const bubbleWeb = Math.max(0, Math.min(1, wLarge * 0.58 + wMed * 0.55));
      const lacy = Math.pow(bubbleWeb, 1.35);

      const microFroth = Math.max(
        0,
        Math.min(
          1,
          wFine * 0.52 +
            smoothPeriodicNoise(uu, vv, 32, 709) * 0.32 +
            smoothPeriodicNoise(uu, vv, 64, 733) * 0.16
        )
      );

      const idx = (y * size + x) * 4;
      foamData[idx] = Math.round(Math.max(0, Math.min(1, clumps)) * 255);
      foamData[idx + 1] = Math.round(Math.max(0, Math.min(1, lacy)) * 255);
      foamData[idx + 2] = Math.round(Math.max(0, Math.min(1, microFroth)) * 255);
      foamData[idx + 3] = 255;
    }
  }

  const foamFrothTex = RawTexture.CreateRGBATexture(
    foamData,
    size,
    size,
    scene,
    true,
    false,
    Constants.TEXTURE_TRILINEAR_SAMPLINGMODE
  );
  foamFrothTex.name = 'oceanProcFoamFrothTex';
  foamFrothTex.wrapU = Texture.WRAP_ADDRESSMODE;
  foamFrothTex.wrapV = Texture.WRAP_ADDRESSMODE;

  return {
    normalHeightTex,
    foamFrothTex,
    dispose: () => {
      normalHeightTex.dispose();
      foamFrothTex.dispose();
    },
  };
}
