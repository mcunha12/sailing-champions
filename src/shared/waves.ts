export interface WaveComponent {
  dirX: number;
  dirZ: number;
  amplitude: number;
  wavelength: number;
  steepness: number;
  speed: number;
}

// Calmer, realistic coastal swells synced 1:1 between physics and ocean GLSL shader.
export const OCEAN_WAVES: readonly WaveComponent[] = [
  { dirX: 0.28, dirZ: 0.96, amplitude: 0.19, wavelength: 30.0, steepness: 0.30, speed: 1.04 },
  { dirX: -0.45, dirZ: 0.89, amplitude: 0.12, wavelength: 19.0, steepness: 0.24, speed: 1.16 },
  { dirX: 0.72, dirZ: 0.69, amplitude: 0.065, wavelength: 11.5, steepness: 0.18, speed: 1.30 },
  { dirX: -0.82, dirZ: 0.57, amplitude: 0.035, wavelength: 6.8, steepness: 0.14, speed: 1.48 }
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
