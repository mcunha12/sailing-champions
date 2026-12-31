export interface WindSample {
  /** Direction the wind is blowing FROM, in radians (0 = from -Z / North). */
  fromRad: number;
  /** True wind speed in m/s. */
  speedMs: number;
  /** True wind speed in knots. */
  speedKts: number;
}

const BASE_WIND_FROM_RAD = 0;
const BASE_WIND_SPEED_MS = 6.2; // ~12 knots coastal breeze
const MS_TO_KTS = 1.943844;

// Synchronized dynamic wind with realistic, slow coastal wind shifts (±15° over minutes) and moving gust bands.
export function sampleWind(x: number, z: number, timeSeconds: number, seed = 0): WindSample {
  const t = timeSeconds + seed * 17.3;

  const shiftPrimary = Math.sin(t * 0.015) * 0.21; // ~±12° slow tactical shift (~7 min cycle)
  const shiftSecondary = Math.sin(t * 0.032 + 1.4) * 0.055; // ~±3.2° gentle drift (~3.3 min cycle)
  const spatialShift = Math.sin(x * 0.003 + z * 0.002 - t * 0.012) * 0.02;
  const fromRad = BASE_WIND_FROM_RAD + shiftPrimary + shiftSecondary + spatialShift;

  const globalGust = Math.sin(t * 0.075 + 0.6) * 1.1;
  const puffBand = Math.sin(z * 0.018 - t * 0.22 + x * 0.009) * 1.35;
  const ripple = Math.cos(x * 0.025 + z * 0.014 - t * 0.31) * 0.55;
  const speedMs = Math.max(2.6, Math.min(10.8, BASE_WIND_SPEED_MS + globalGust + puffBand + ripple));

  return {
    fromRad,
    speedMs,
    speedKts: speedMs * MS_TO_KTS
  };
}
