import {
  Color3,
  DynamicTexture,
  LinesMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer
} from '@babylonjs/core';
import { sampleOceanWave } from '../../shared/waves.ts';

const ORBIT_RADIUS_M = 3.1;
const SOCK_LENGTH_M = 0.88;
const MOUTH_RADIUS_M = 0.18;
const TAIL_RADIUS_M = 0.055;
const LENGTH_SEGS = 10;
const RADIAL_SEGS = 16;

function createWindsockStripeTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('windsockStripesTex', { width: 64, height: 256 }, scene, true);
  const ctx = tex.getContext();
  // 5 alternating high-visibility aviation red and crisp white circumferential bands along tube length (V axis).
  const bands = ['#e02819', '#f7f9fb', '#e02819', '#f7f9fb', '#e02819'];
  const bandH = 256 / bands.length;
  bands.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(0, Math.floor(i * bandH), 64, Math.ceil(bandH) + 1);
  });
  // Subtle fabric seam shadows between bands.
  ctx.strokeStyle = 'rgba(20, 24, 30, 0.18)';
  ctx.lineWidth = 2;
  for (let i = 1; i < bands.length; i++) {
    const y = i * bandH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(64, y);
    ctx.stroke();
  }
  tex.update();
  return tex;
}

/**
 * 3D red-and-white conical windsock (bandeirola) riding a circular orbital track
 * around the hero Optimist at the exact wind-origin angle, with the mouth (bocal)
 * always pointed inward toward the boat.
 */
export class WindSockIndicator {
  private readonly root: TransformNode;
  private readonly sockPivot: TransformNode;
  private readonly sockMesh: Mesh;
  private readonly sockBasePos: Float32Array;
  private readonly railLine: LinesMesh;

  constructor(scene: Scene) {
    this.root = new TransformNode('windsock_orbit_root', scene);
    this.sockPivot = new TransformNode('windsock_pivot', scene);
    this.sockPivot.parent = this.root;

    // Subtle translucent circular rail around the boat so the orbital track reads cleanly.
    const railPts: Vector3[] = [];
    const railSegs = 64;
    for (let i = 0; i <= railSegs; i++) {
      const a = (i / railSegs) * Math.PI * 2;
      railPts.push(new Vector3(Math.sin(a) * ORBIT_RADIUS_M, 0, -Math.cos(a) * ORBIT_RADIUS_M));
    }
    this.railLine = MeshBuilder.CreateLines('windsockRail', { points: railPts }, scene);
    this.railLine.color = new Color3(0.92, 0.96, 1.0);
    this.railLine.alpha = 0.22;
    this.railLine.renderingGroupId = 2;
    this.railLine.parent = this.root;

    // Metallic rim hoop at the open mouth (bocal, z = 0 in local space, facing inward toward boat).
    const hoopMat = new PBRMaterial('windsockHoopMat', scene);
    hoopMat.albedoColor = Color3.FromHexString('#d2dbe2');
    hoopMat.metallic = 0.85;
    hoopMat.roughness = 0.25;

    const hoop = MeshBuilder.CreateTorus(
      'windsockHoop',
      { diameter: MOUTH_RADIUS_M * 2, thickness: 0.018, tessellation: 18 },
      scene
    );
    hoop.rotation.x = Math.PI / 2;
    hoop.material = hoopMat;
    hoop.parent = this.sockPivot;

    // Open-ended tapered conical fabric tube extending along -Z (from bocal at z=0 outward to tail at z=-SOCK_LENGTH_M).
    // Local +Z faces inward toward the boat, so the wide open bocal at z=0 faces directly into the boat!
    const path: Vector3[] = [];
    for (let i = 0; i <= LENGTH_SEGS; i++) {
      const t = i / LENGTH_SEGS;
      path.push(new Vector3(0, 0, -t * SOCK_LENGTH_M));
    }

    this.sockMesh = MeshBuilder.CreateTube(
      'windsockCone',
      {
        path,
        radiusFunction: (i) => {
          const t = i / LENGTH_SEGS;
          return MOUTH_RADIUS_M * (1 - t) + TAIL_RADIUS_M * t;
        },
        tessellation: RADIAL_SEGS,
        cap: Mesh.NO_CAP,
        updatable: true
      },
      scene
    );

    const sockMat = new PBRMaterial('windsockMat', scene);
    sockMat.albedoTexture = createWindsockStripeTexture(scene);
    sockMat.roughness = 0.58;
    sockMat.metallic = 0.0;
    sockMat.backFaceCulling = false;
    sockMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    sockMat.alpha = 1.0;
    this.sockMesh.material = sockMat;
    this.sockMesh.parent = this.sockPivot;

    const pos = this.sockMesh.getVerticesData(VertexBuffer.PositionKind)!;
    this.sockBasePos = new Float32Array(pos);
  }

  setVisible(visible: boolean): void {
    this.root.setEnabled(visible);
  }

  update(
    boatX: number,
    boatZ: number,
    windFromRad: number,
    windSpeedKts: number,
    timeSeconds: number
  ): void {
    const centerWaveY = sampleOceanWave(boatX, boatZ, timeSeconds).height;
    this.root.position.set(boatX, centerWaveY + 0.16, boatZ);

    // Position on circumference at the exact direction wind comes FROM:
    // windFromRad = 0 -> from -Z (North), +PI/2 -> from +X (East).
    const ox = Math.sin(windFromRad) * ORBIT_RADIUS_M;
    const oz = -Math.cos(windFromRad) * ORBIT_RADIUS_M;
    const sockWaveY = sampleOceanWave(boatX + ox, boatZ + oz, timeSeconds).height;

    this.sockPivot.position.set(ox, sockWaveY - centerWaveY + 0.42, oz);

    // Rotate so local +Z (the open bocal mouth) points strictly INWARD toward the boat center (0, 0),
    // and local -Z (tail) extends radially outward along the wind-origin ray.
    // In right-handed coords, rotating local +Z by -windFromRad around Y yields (-sin(windFromRad), 0, +cos(windFromRad)) = inward!
    this.sockPivot.rotation.set(0, -windFromRad, 0);

    // Animate lively fabric ripple & slight wind droop/lift based on wind speed in knots.
    const windNorm = Math.max(0.2, Math.min(1.4, windSpeedKts / 12));
    const pos = this.sockMesh.getVerticesData(VertexBuffer.PositionKind);
    if (pos) {
      const freq = 10 + windNorm * 6;
      const amp = 0.032 + windNorm * 0.025;
      const droop = Math.max(0, (1 - windNorm) * 0.16);

      for (let i = 0; i < pos.length; i += 3) {
        const bx = this.sockBasePos[i] ?? 0;
        const by = this.sockBasePos[i + 1] ?? 0;
        const bz = this.sockBasePos[i + 2] ?? 0;
        const frac = Math.min(1, Math.max(0, -bz / SOCK_LENGTH_M));
        const flex = frac * frac;

        const waveX = Math.sin(timeSeconds * freq - frac * 5.2) * amp * flex;
        const waveY = Math.cos(timeSeconds * (freq * 0.85) - frac * 4.4) * (amp * 0.75) * flex - droop * flex;

        pos[i] = bx + waveX;
        pos[i + 1] = by + waveY;
        pos[i + 2] = bz;
      }
      this.sockMesh.updateVerticesData(VertexBuffer.PositionKind, pos);
      this.sockMesh.createNormals(true);
    }
  }

  dispose(): void {
    this.railLine.dispose();
    this.root.dispose(false, true);
  }
}
