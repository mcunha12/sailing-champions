import {
  Color3,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial
} from '@babylonjs/core';
import { sampleOceanWave } from '../../shared/waves.ts';

interface WindStreak {
  mesh: Mesh;
  ox: number;
  oy: number;
  oz: number;
  phase: number;
  speedMul: number;
}

interface SprayDrop {
  mesh: Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

/**
 * Diegetic speed & wind sensation:
 * - Delicate translucent air streaks drifting in live wind direction (visualizes gusts & speed without HUD).
 * - Bow spray droplets kicking off the chine proportional to boat speed.
 */
export class WindAndSprayEffects {
  private readonly streaks: WindStreak[] = [];
  private readonly streakMat: StandardMaterial;
  private readonly sprays: SprayDrop[] = [];
  private readonly sprayMat: StandardMaterial;
  private spawnAccum = 0;

  constructor(scene: Scene) {
    this.streakMat = new StandardMaterial('windStreakMat', scene);
    this.streakMat.emissiveColor = new Color3(0.92, 0.96, 1.0);
    this.streakMat.diffuseColor = new Color3(0.92, 0.96, 1.0);
    this.streakMat.alpha = 0.22;
    this.streakMat.disableLighting = true;

    for (let i = 0; i < 22; i++) {
      const mesh = MeshBuilder.CreateBox(`windStreak_${i}`, { width: 0.018, height: 0.014, depth: 2.2 + (i % 4) * 0.7 }, scene);
      mesh.material = this.streakMat;
      mesh.renderingGroupId = 2;
      this.streaks.push({
        mesh,
        ox: ((i * 37) % 44) - 22,
        oy: 0.9 + ((i * 19) % 28) * 0.14,
        oz: ((i * 53) % 44) - 22,
        phase: i * 1.7,
        speedMul: 0.8 + (i % 5) * 0.12
      });
    }

    this.sprayMat = new StandardMaterial('bowSprayMat', scene);
    this.sprayMat.emissiveColor = new Color3(0.94, 0.98, 1.0);
    this.sprayMat.diffuseColor = new Color3(0.94, 0.98, 1.0);
    this.sprayMat.alpha = 0.65;
    this.sprayMat.disableLighting = true;

    for (let i = 0; i < 28; i++) {
      const mesh = MeshBuilder.CreateSphere(`spray_${i}`, { diameter: 0.09, segments: 5 }, scene);
      mesh.material = this.sprayMat;
      mesh.renderingGroupId = 2;
      mesh.setEnabled(false);
      this.sprays.push({ mesh, x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.5 });
    }
  }

  update(
    dt: number,
    timeSeconds: number,
    boatX: number,
    boatZ: number,
    boatHeading: number,
    boatSpeed: number,
    speedRatio: number,
    windFromRad: number,
    windSpeedKts: number
  ): void {
    // Wind velocity direction (blowing FROM windFromRad -> toward (-sin, +cos)).
    const wx = -Math.sin(windFromRad);
    const wz = Math.cos(windFromRad);
    const windSpeedMs = Math.max(2.5, windSpeedKts * 0.5144);
    const streakYaw = Math.atan2(wx, wz);

    // Wind streaks intensify in opacity & length with wind strength + boat utilization (speedRatio).
    const intensity = Math.min(1, Math.max(0.15, (windSpeedKts / 16) * 0.65 + speedRatio * 0.45));
    this.streakMat.alpha = 0.10 + intensity * 0.24;

    const box = 44;
    const half = box * 0.5;
    for (const s of this.streaks) {
      s.ox += wx * (windSpeedMs + boatSpeed * 0.45) * s.speedMul * dt;
      s.oz += wz * (windSpeedMs + boatSpeed * 0.45) * s.speedMul * dt;
      if (s.ox > half) s.ox -= box;
      if (s.ox < -half) s.ox += box;
      if (s.oz > half) s.oz -= box;
      if (s.oz < -half) s.oz += box;

      const x = boatX + s.ox;
      const z = boatZ + s.oz;
      const waveY = sampleOceanWave(x, z, timeSeconds).height;
      s.mesh.position.set(x, waveY + s.oy + Math.sin(timeSeconds * 2 + s.phase) * 0.12, z);
      s.mesh.rotation.y = streakYaw;
      s.mesh.scaling.z = 0.75 + intensity * 0.85;
    }

    // Bow spray kicks up noticeably as boat approaches 60%..100% of the day's max speed!
    const fwdX = Math.sin(boatHeading);
    const fwdZ = -Math.cos(boatHeading);
    const rightX = Math.cos(boatHeading);
    const rightZ = Math.sin(boatHeading);

    if (speedRatio > 0.42 && boatSpeed > 1.1) {
      const sprayIntensity = Math.min(1.5, (speedRatio - 0.35) * 1.8);
      this.spawnAccum += dt * (sprayIntensity * 34);
      while (this.spawnAccum >= 1) {
        this.spawnAccum -= 1;
        const drop = this.sprays.find((d) => d.life <= 0);
        if (!drop) break;
        const side = Math.random() > 0.5 ? 1 : -1;
        const bx = boatX + fwdX * 0.95 + rightX * side * 0.48;
        const bz = boatZ + fwdZ * 0.95 + rightZ * side * 0.48;
        const by = sampleOceanWave(bx, bz, timeSeconds).height + 0.12;
        drop.x = bx;
        drop.y = by;
        drop.z = bz;
        drop.vx = rightX * side * (0.8 + Math.random() * 1.2 * sprayIntensity) + fwdX * boatSpeed * 0.35;
        drop.vy = 0.75 + Math.random() * 0.95 * sprayIntensity;
        drop.vz = rightZ * side * (0.8 + Math.random() * 1.2 * sprayIntensity) + fwdZ * boatSpeed * 0.35;
        drop.maxLife = 0.30 + Math.random() * 0.28;
        drop.life = drop.maxLife;
        drop.mesh.setEnabled(true);
      }
    }

    for (const d of this.sprays) {
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.mesh.setEnabled(false);
        continue;
      }
      d.vy -= 6.8 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.mesh.position.set(d.x, d.y, d.z);
      const scale = 0.55 + (d.life / d.maxLife) * 0.95;
      d.mesh.scaling.setAll(scale);
    }
  }

  dispose(): void {
    for (const s of this.streaks) s.mesh.dispose();
    this.streakMat.dispose();
    for (const d of this.sprays) d.mesh.dispose();
    this.sprayMat.dispose();
  }
}
