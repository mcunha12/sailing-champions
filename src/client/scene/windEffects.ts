import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial
} from '@babylonjs/core';
import { sampleOceanWave } from '../../shared/waves.ts';
import type { GraphicsQuality } from '../settings.ts';

interface WindStreak {
  mesh: Mesh;
  ox: number;
  oy: number;
  oz: number;
  phase: number;
  speedMul: number;
  baseLen: number;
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

interface WakePatch {
  mesh: Mesh;
  x: number;
  z: number;
  vx: number;
  vz: number;
  rotY: number;
  baseScale: number;
  life: number;
  maxLife: number;
}

function createSoftFoamDiscTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('wakeFoamPatchTex', { width: 128, height: 128 }, scene, true);
  const ctx = tex.getContext();
  ctx.clearRect(0, 0, 128, 128);
  // Broken organic foam cluster (not a solid opaque disc)
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 58);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.42, 'rgba(236, 250, 255, 0.36)');
  grad.addColorStop(0.75, 'rgba(205, 242, 252, 0.10)');
  grad.addColorStop(1.0, 'rgba(200, 238, 250, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Bubbly frothy speckles for crisp broken sea-foam look
  for (let i = 0; i < 36; i++) {
    const a = i * 2.39996;
    const r = 6 + ((i * 23) % 44);
    const rad = 1.6 + (i % 4) * 1.3;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 255, 255, 0.90)' : 'rgba(225, 248, 255, 0.65)';
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

/**
 * Diegetic speed, foam & wind sensation calibrated for the Optimist pram hull:
 * 1. World-anchored 3D wake foam patches from flat-bow chines & wide transom stern.
 * 2. Bow spray droplets + immediate slam bursts on wave impact.
 * 3. Apparent-wind air streaks rushing past the boat & camera.
 */
export class WindAndSprayEffects {
  private readonly streaks: WindStreak[] = [];
  private readonly streakMat: StandardMaterial;
  private readonly sprays: SprayDrop[] = [];
  private readonly sprayMat: StandardMaterial;
  private readonly wakePatches: WakePatch[] = [];
  private readonly wakePatchMat: StandardMaterial;
  private spraySpawnAccum = 0;
  private wakeSpawnTimer = 0;
  private wakeSideToggle = 1;
  private qualityScale = 1.0;

  constructor(scene: Scene) {
    this.streakMat = new StandardMaterial('windStreakMat', scene);
    this.streakMat.emissiveColor = new Color3(0.95, 0.98, 1.0);
    this.streakMat.diffuseColor = new Color3(0.95, 0.98, 1.0);
    this.streakMat.alpha = 0.28;
    this.streakMat.disableLighting = true;

    for (let i = 0; i < 44; i++) {
      const baseLen = 2.0 + (i % 5) * 0.75;
      const mesh = MeshBuilder.CreateBox(`windStreak_${i}`, { width: 0.024, height: 0.014, depth: baseLen }, scene);
      mesh.material = this.streakMat;
      mesh.renderingGroupId = 3;
      this.streaks.push({
        mesh,
        ox: ((i * 29) % 28) - 14,
        oy: 0.35 + ((i * 17) % 24) * 0.14,
        oz: ((i * 41) % 28) - 14,
        phase: i * 1.7,
        speedMul: 0.85 + (i % 5) * 0.14,
        baseLen
      });
    }

    this.sprayMat = new StandardMaterial('bowSprayMat', scene);
    this.sprayMat.emissiveColor = new Color3(0.96, 0.99, 1.0);
    this.sprayMat.diffuseColor = new Color3(0.96, 0.99, 1.0);
    this.sprayMat.alpha = 0.76;
    this.sprayMat.disableLighting = true;

    for (let i = 0; i < 56; i++) {
      const mesh = MeshBuilder.CreateSphere(`spray_${i}`, { diameter: 0.11, segments: 5 }, scene);
      mesh.material = this.sprayMat;
      mesh.renderingGroupId = 3;
      mesh.setEnabled(false);
      this.sprays.push({ mesh, x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.5 });
    }

    this.wakePatchMat = new StandardMaterial('wakePatchMat', scene);
    const foamTex = createSoftFoamDiscTexture(scene);
    this.wakePatchMat.diffuseTexture = foamTex;
    this.wakePatchMat.opacityTexture = foamTex;
    this.wakePatchMat.emissiveColor = new Color3(0.92, 0.97, 1.0);
    this.wakePatchMat.diffuseColor = new Color3(0.95, 0.98, 1.0);
    this.wakePatchMat.disableLighting = true;
    this.wakePatchMat.backFaceCulling = false;
    this.wakePatchMat.alpha = 0.42;

    for (let i = 0; i < 64; i++) {
      const mesh = MeshBuilder.CreateDisc(`wakePatch_${i}`, { radius: 0.34, tessellation: 12 }, scene);
      mesh.rotation.x = Math.PI / 2;
      mesh.material = this.wakePatchMat;
      mesh.renderingGroupId = 3;
      mesh.setEnabled(false);
      this.wakePatches.push({
        mesh,
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        rotY: 0,
        baseScale: 1,
        life: 0,
        maxLife: 2.0
      });
    }
  }

  public setQuality(quality: GraphicsQuality): void {
    this.qualityScale = quality === 'high' ? 1.0 : quality === 'balanced' ? 0.75 : 0.45;
    const maxStreaks = Math.max(12, Math.round(this.streaks.length * this.qualityScale));
    for (let i = 0; i < this.streaks.length; i++) {
      this.streaks[i]?.mesh.setEnabled(i < maxStreaks);
    }
  }

  private spawnFoamPatch(
    x: number,
    z: number,
    vx: number,
    vz: number,
    baseScale: number,
    maxLife: number,
    maxActive: number
  ): void {
    for (let i = 0; i < maxActive; i++) {
      const patch = this.wakePatches[i];
      if (!patch || patch.life > 0) continue;
      patch.x = x;
      patch.z = z;
      patch.vx = vx;
      patch.vz = vz;
      patch.rotY = Math.random() * Math.PI * 2;
      patch.baseScale = baseScale;
      patch.maxLife = maxLife;
      patch.life = maxLife;
      patch.mesh.setEnabled(true);
      return;
    }
  }

  private spawnSprayDrop(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    maxActive: number
  ): void {
    for (let i = 0; i < maxActive; i++) {
      const drop = this.sprays[i];
      if (!drop || drop.life > 0) continue;
      drop.x = x;
      drop.y = y;
      drop.z = z;
      drop.vx = vx;
      drop.vy = vy;
      drop.vz = vz;
      drop.maxLife = maxLife;
      drop.life = maxLife;
      drop.mesh.setEnabled(true);
      return;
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
    windSpeedKts: number,
    slamImpact = 0,
    encounterIntensity = 0
  ): void {
    const fwdX = Math.sin(boatHeading);
    const fwdZ = -Math.cos(boatHeading);
    const rightX = Math.cos(boatHeading);
    const rightZ = Math.sin(boatHeading);

    const maxPatches = Math.max(18, Math.round(this.wakePatches.length * this.qualityScale));
    const maxSprays = Math.max(18, Math.round(this.sprays.length * this.qualityScale));
    const maxStreaks = Math.max(12, Math.round(this.streaks.length * this.qualityScale));

    // 1. Apparent-wind air streaks
    const windSpeedMs = Math.max(2.5, windSpeedKts * 0.5144);
    const awx = -Math.sin(windFromRad) * windSpeedMs - fwdX * boatSpeed * 1.45;
    const awz = Math.cos(windFromRad) * windSpeedMs - fwdZ * boatSpeed * 1.45;
    const awSpeed = Math.hypot(awx, awz);
    const streakYaw = Math.atan2(awx, awz);

    const intensity = Math.min(1.2, Math.max(0.2, (windSpeedKts / 15) * 0.55 + speedRatio * 0.65));
    this.streakMat.alpha = 0.14 + Math.min(0.30, intensity * 0.22);

    const box = 28;
    const half = box * 0.5;
    for (let i = 0; i < maxStreaks; i++) {
      const s = this.streaks[i];
      if (!s) continue;
      s.ox += awx * s.speedMul * dt;
      s.oz += awz * s.speedMul * dt;
      if (s.ox > half) s.ox -= box;
      if (s.ox < -half) s.ox += box;
      if (s.oz > half) s.oz -= box;
      if (s.oz < -half) s.oz += box;

      const x = boatX + s.ox;
      const z = boatZ + s.oz;
      const waveY = sampleOceanWave(x, z, timeSeconds).height;
      s.mesh.position.set(x, waveY + s.oy + Math.sin(timeSeconds * 2.4 + s.phase) * 0.10, z);
      s.mesh.rotation.y = streakYaw;
      s.mesh.scaling.z = 0.75 + Math.min(1.6, awSpeed * 0.11 + speedRatio * 0.65);
    }

    // 2. Complementary frothy foam patches along bow chines & stern quarters (boatSpeed > 0.45 m/s)
    const clampedRatio = Math.max(0, Math.min(1.25, speedRatio));
    if (boatSpeed > 0.45) {
      const emitInterval = (0.16 - Math.min(1, clampedRatio) * 0.11) / Math.max(0.45, this.qualityScale);
      this.wakeSpawnTimer += dt;
      while (this.wakeSpawnTimer >= emitInterval) {
        this.wakeSpawnTimer -= emitInterval;
        this.wakeSideToggle = -this.wakeSideToggle;

        const baseScale = 0.82 + clampedRatio * 0.48;
        const life = 1.8;
        const side = this.wakeSideToggle;

        if (Math.random() > 0.44) {
          // Bow chines (along = +0.98, side = ±0.54)
          const px = boatX + fwdX * 0.98 + rightX * side * 0.54;
          const pz = boatZ + fwdZ * 0.98 + rightZ * side * 0.54;
          const vx = rightX * side * (0.55 + clampedRatio * 0.85);
          const vz = rightZ * side * (0.55 + clampedRatio * 0.85);
          this.spawnFoamPatch(px, pz, vx, vz, baseScale * 0.88, life, maxPatches);
        } else {
          // Stern quarters (along = -1.20, side = ±0.48)
          const px = boatX - fwdX * 1.20 + rightX * side * 0.48;
          const pz = boatZ - fwdZ * 1.20 + rightZ * side * 0.48;
          const vx = rightX * side * (0.36 + clampedRatio * 0.52);
          const vz = rightZ * side * (0.36 + clampedRatio * 0.52);
          this.spawnFoamPatch(px, pz, vx, vz, baseScale, life, maxPatches);
        }
      }
    }

    // Immediate burst on flat-bow wave slam impact!
    if (slamImpact > 0.09) {
      const burstCount = Math.max(4, Math.round((6 + slamImpact * 7 + encounterIntensity * 3) * this.qualityScale));
      for (let i = 0; i < burstCount; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const bx = boatX + fwdX * (0.94 + Math.random() * 0.18) + rightX * side * (0.42 + Math.random() * 0.14);
        const bz = boatZ + fwdZ * (0.94 + Math.random() * 0.18) + rightZ * side * (0.42 + Math.random() * 0.14);
        const by = sampleOceanWave(bx, bz, timeSeconds).height + 0.16;
        const vSide = side * (1.4 + slamImpact * 2.2) * (0.75 + Math.random() * 0.5);
        const vy = (1.9 + slamImpact * 2.5) * (0.75 + Math.random() * 0.45);
        this.spawnSprayDrop(
          bx,
          by,
          bz,
          rightX * vSide + fwdX * boatSpeed * 0.25,
          vy,
          rightZ * vSide + fwdZ * boatSpeed * 0.25,
          0.42 + Math.random() * 0.26,
          maxSprays
        );
      }

      // Extra subtle outer foam patches on bow chines during slam
      for (const side of [-1, 1]) {
        const px = boatX + fwdX * 1.02 + rightX * side * 0.56;
        const pz = boatZ + fwdZ * 1.02 + rightZ * side * 0.56;
        this.spawnFoamPatch(
          px,
          pz,
          rightX * side * (0.95 + slamImpact * 1.15),
          rightZ * side * (0.95 + slamImpact * 1.15),
          0.62 + slamImpact * 0.38,
          1.4,
          maxPatches
        );
      }
    }

    for (const p of this.wakePatches) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.setEnabled(false);
        continue;
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vx *= Math.pow(0.35, dt);
      p.vz *= Math.pow(0.35, dt);
      const age = 1 - p.life / p.maxLife;
      const waveY = sampleOceanWave(p.x, p.z, timeSeconds).height;
      const liftY = 0.04 + clampedRatio * 0.02;
      p.mesh.position.set(p.x, waveY + liftY, p.z);
      p.mesh.rotation.y = p.rotY;
      // Smooth fade-in over first 15%, cubic fade-out toward end of life
      const fadeIn = Math.min(1, age / 0.15);
      const fadeOut = Math.pow(Math.max(0, 1 - age), 3);
      const sc = Math.max(0.03, p.baseScale * fadeIn * (0.65 + age * 0.95) * (0.25 + 0.75 * fadeOut));
      p.mesh.scaling.set(sc, sc, sc);
    }

    // 3. Continuous bow spray fan kicking up off both sides of the flat bow (boosted when punching into head seas!)
    if (speedRatio > 0.22 && boatSpeed > 0.78) {
      const encounterMul = 1 + Math.min(1.2, encounterIntensity) * 0.85;
      const sprayIntensity = Math.min(2.1, (speedRatio - 0.16) * 2.1 * encounterMul);
      this.spraySpawnAccum += dt * (sprayIntensity * 48 * this.qualityScale);
      while (this.spraySpawnAccum >= 1) {
        this.spraySpawnAccum -= 1;
        const side = Math.random() > 0.5 ? 1 : -1;
        const bx = boatX + fwdX * (0.92 + Math.random() * 0.18) + rightX * side * 0.48;
        const bz = boatZ + fwdZ * (0.92 + Math.random() * 0.18) + rightZ * side * 0.48;
        const by = sampleOceanWave(bx, bz, timeSeconds).height + 0.14;
        this.spawnSprayDrop(
          bx,
          by,
          bz,
          rightX * side * (1.0 + Math.random() * 1.45 * sprayIntensity) + fwdX * boatSpeed * 0.25,
          0.85 + Math.random() * 1.15 * sprayIntensity,
          rightZ * side * (1.0 + Math.random() * 1.45 * sprayIntensity) + fwdZ * boatSpeed * 0.25,
          0.34 + Math.random() * 0.30,
          maxSprays
        );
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
      const scale = 0.55 + (d.life / d.maxLife) * 1.05;
      d.mesh.scaling.setAll(scale);
    }
  }

  dispose(): void {
    for (const s of this.streaks) s.mesh.dispose();
    this.streakMat.dispose();
    for (const d of this.sprays) d.mesh.dispose();
    this.sprayMat.dispose();
    for (const p of this.wakePatches) p.mesh.dispose();
    this.wakePatchMat.dispose();
  }
}
