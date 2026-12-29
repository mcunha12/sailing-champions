import {
  Color3,
  DynamicTexture,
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
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.45, 'rgba(240, 249, 255, 0.62)');
  grad.addColorStop(0.78, 'rgba(220, 242, 252, 0.18)');
  grad.addColorStop(1.0, 'rgba(210, 238, 250, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle lacy bubble speckles inside the foam patch.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  for (let i = 0; i < 18; i++) {
    const a = i * 2.39996;
    const r = 10 + (i * 19) % 34;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2.2 + (i % 3) * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

/**
 * Diegetic speed, foam & wind sensation:
 * 1. World-anchored 3D wake foam patches left behind on the water surface (rush past the hull & camera).
 * 2. Bow spray droplets kicking off both sides of the chine.
 * 3. Apparent-wind air streaks rushing past the boat & camera proportional to wind + boat speed.
 */
export class WindAndSprayEffects {
  private readonly streaks: WindStreak[] = [];
  private readonly streakMat: StandardMaterial;
  private readonly sprays: SprayDrop[] = [];
  private readonly sprayMat: StandardMaterial;
  private readonly wakePatches: WakePatch[] = [];
  private readonly wakePatchMat: StandardMaterial;
  private spraySpawnAccum = 0;
  private wakeSpawnAccum = 0;
  private wakeSideToggle = 1;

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
    this.sprayMat.alpha = 0.74;
    this.sprayMat.disableLighting = true;

    for (let i = 0; i < 48; i++) {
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
    this.wakePatchMat.alpha = 0.68;

    for (let i = 0; i < 54; i++) {
      const mesh = MeshBuilder.CreateDisc(`wakePatch_${i}`, { radius: 0.42, tessellation: 12 }, scene);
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
    const fwdX = Math.sin(boatHeading);
    const fwdZ = -Math.cos(boatHeading);
    const rightX = Math.cos(boatHeading);
    const rightZ = Math.sin(boatHeading);

    // 1. Apparent-wind air streaks: combine true wind + opposite of boat velocity so faster sailing
    // makes wind lines visibly rush past the camera & sail!
    const windSpeedMs = Math.max(2.5, windSpeedKts * 0.5144);
    const awx = -Math.sin(windFromRad) * windSpeedMs - fwdX * boatSpeed * 1.45;
    const awz = Math.cos(windFromRad) * windSpeedMs - fwdZ * boatSpeed * 1.45;
    const awSpeed = Math.hypot(awx, awz);
    const streakYaw = Math.atan2(awx, awz);

    const intensity = Math.min(1.2, Math.max(0.2, (windSpeedKts / 15) * 0.55 + speedRatio * 0.65));
    this.streakMat.alpha = 0.14 + Math.min(0.32, intensity * 0.24);

    const box = 28;
    const half = box * 0.5;
    for (const s of this.streaks) {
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

    // 2. World-anchored 3D wake foam patches: spawned at bow shoulders & stern, pinned to water coordinates
    // so they visibly stream backward past the boat & under the camera!
    if (boatSpeed > 0.45) {
      const rate = 6 + Math.min(28, boatSpeed * 4.5 + speedRatio * 14);
      this.wakeSpawnAccum += dt * rate;
      while (this.wakeSpawnAccum >= 1) {
        this.wakeSpawnAccum -= 1;
        const patch = this.wakePatches.find((p) => p.life <= 0);
        if (!patch) break;

        this.wakeSideToggle = -this.wakeSideToggle;
        const isBowShoulder = Math.random() > 0.42;
        if (isBowShoulder) {
          const side = this.wakeSideToggle;
          patch.x = boatX + fwdX * (0.65 + Math.random() * 0.45) + rightX * side * (0.62 + Math.random() * 0.18);
          patch.z = boatZ + fwdZ * (0.65 + Math.random() * 0.45) + rightZ * side * (0.62 + Math.random() * 0.18);
          patch.vx = rightX * side * (0.45 + speedRatio * 0.75);
          patch.vz = rightZ * side * (0.45 + speedRatio * 0.75);
          patch.baseScale = 0.65 + speedRatio * 0.55;
        } else {
          // Stern turbulent wash right in front of the chase camera!
          const jitter = (Math.random() - 0.5) * 0.65;
          patch.x = boatX - fwdX * (1.15 + Math.random() * 0.35) + rightX * jitter;
          patch.z = boatZ - fwdZ * (1.15 + Math.random() * 0.35) + rightZ * jitter;
          patch.vx = rightX * jitter * 0.35;
          patch.vz = rightZ * jitter * 0.35;
          patch.baseScale = 0.85 + speedRatio * 0.75;
        }

        patch.rotY = Math.random() * Math.PI * 2;
        patch.maxLife = 1.6 + Math.min(1.6, speedRatio * 1.4);
        patch.life = patch.maxLife;
        patch.mesh.setEnabled(true);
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
      p.mesh.position.set(p.x, waveY + 0.045, p.z);
      p.mesh.rotation.y = p.rotY;
      // Grow softly as foam spreads on the water, then shrink away near end of life.
      const fadeEnvelope = age < 0.7 ? 0.75 + age * 1.35 : (1 - age) / 0.3 * 1.65;
      const sc = Math.max(0.05, p.baseScale * fadeEnvelope);
      p.mesh.scaling.set(sc, sc, sc);
    }

    // 3. Bow spray fan kicking up off both sides of the hull!
    if (speedRatio > 0.22 && boatSpeed > 0.75) {
      const sprayIntensity = Math.min(1.8, (speedRatio - 0.18) * 2.1);
      this.spraySpawnAccum += dt * (sprayIntensity * 46);
      while (this.spraySpawnAccum >= 1) {
        this.spraySpawnAccum -= 1;
        const drop = this.sprays.find((d) => d.life <= 0);
        if (!drop) break;
        const side = Math.random() > 0.5 ? 1 : -1;
        const bx = boatX + fwdX * (0.85 + Math.random() * 0.25) + rightX * side * 0.52;
        const bz = boatZ + fwdZ * (0.85 + Math.random() * 0.25) + rightZ * side * 0.52;
        const by = sampleOceanWave(bx, bz, timeSeconds).height + 0.14;
        drop.x = bx;
        drop.y = by;
        drop.z = bz;
        drop.vx = rightX * side * (1.0 + Math.random() * 1.45 * sprayIntensity) + fwdX * boatSpeed * 0.25;
        drop.vy = 0.85 + Math.random() * 1.15 * sprayIntensity;
        drop.vz = rightZ * side * (1.0 + Math.random() * 1.45 * sprayIntensity) + fwdZ * boatSpeed * 0.25;
        drop.maxLife = 0.34 + Math.random() * 0.30;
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
