export interface WaveComponent {
  dirX: number;
  dirZ: number;
  amplitude: number;
  wavelength: number;
  steepness: number;
  speed: number;
}

// Crisp coastal wind-chop waves (shorter, smaller, faster — no deep ocean swells)
// synced 1:1 between physics and ocean GLSL shader.
export const OCEAN_WAVES: readonly WaveComponent[] = [
  { dirX: 0.22, dirZ: 0.975, amplitude: 0.068, wavelength: 11.5, steepness: 0.26, speed: 1.25 },
  { dirX: -0.38, dirZ: 0.925, amplitude: 0.048, wavelength: 7.4, steepness: 0.24, speed: 1.38 },
  { dirX: 0.64, dirZ: 0.768, amplitude: 0.032, wavelength: 4.8, steepness: 0.22, speed: 1.55 },
  { dirX: -0.76, dirZ: 0.650, amplitude: 0.022, wavelength: 3.1, steepness: 0.18, speed: 1.72 }
];

export interface WaveSample {
  height: number;
  slopeX: number;
  slopeZ: number;
  /** Horizontal orbital wave velocity (m/s) along X and Z (forward on crests, backward in troughs). */
  orbitalVx: number;
  orbitalVz: number;
}

export function sampleOceanWave(x: number, z: number, timeSeconds: number): WaveSample {
  let height = 0;
  let slopeX = 0;
  let slopeZ = 0;
  let orbitalVx = 0;
  let orbitalVz = 0;

  for (const w of OCEAN_WAVES) {
    const k = (2 * Math.PI) / w.wavelength;
    const omega = Math.sqrt(9.81 * k) * w.speed;
    const phase = k * (w.dirX * x + w.dirZ * z) - omega * timeSeconds;
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);
    height += w.amplitude * sinP;
    const d = w.amplitude * k * cosP;
    slopeX += d * w.dirX;
    slopeZ += d * w.dirZ;
    // Deep-water linear wave theory: orbital horizontal velocity is in phase with crest elevation (sinP).
    const orb = w.amplitude * omega * sinP * 0.45;
    orbitalVx += orb * w.dirX;
    orbitalVz += orb * w.dirZ;
  }

  return { height, slopeX, slopeZ, orbitalVx, orbitalVz };
}
