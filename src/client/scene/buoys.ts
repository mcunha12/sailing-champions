import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { getCourseDefinition, type BuoyDef, type TurnDirection } from '../../shared/course.ts';
import type { CourseId } from '../../shared/protocol.ts';
import { sampleOceanWave } from '../../shared/waves.ts';

interface BuoyInstance {
  def: BuoyDef;
  node: TransformNode;
  arrowSpinner: TransformNode | null;
  turnDir: TurnDirection | null;
}

interface FloatingLineSeg {
  mesh: Mesh;
  x: number;
  z: number;
}

/**
 * Builds a bright floating 3D circular arrow halo hovering above a rounding buoy,
 * spinning continuously in the exact direction the sailor must round (cw / ccw).
 */
function createSpinningTurnArrow(
  scene: Scene,
  id: string,
  turnDir: TurnDirection,
  mat: StandardMaterial
): TransformNode {
  const spinner = new TransformNode(`buoyArrow_${id}`, scene);
  const radius = 2.55;
  const dirSign = turnDir === 'cw' ? 1 : -1;

  // Two opposing curved arc segments (~115 deg each) with conical arrowheads at their leading tips.
  for (let arm = 0; arm < 2; arm++) {
    const baseAngle = arm * Math.PI;
    const arcPts: Vector3[] = [];
    const steps = 14;
    const span = 2.05; // ~117 deg
    for (let s = 0; s <= steps; s++) {
      const a = baseAngle + dirSign * (s / steps) * span;
      arcPts.push(new Vector3(Math.sin(a) * radius, 0, -Math.cos(a) * radius));
    }

    const arcTube = MeshBuilder.CreateTube(
      `buoyArc_${id}_${arm}`,
      { path: arcPts, radius: 0.14, tessellation: 10, cap: Mesh.CAP_START },
      scene
    );
    arcTube.material = mat;
    arcTube.renderingGroupId = 3;
    arcTube.isPickable = false;
    arcTube.parent = spinner;

    // Arrowhead cone placed at the leading tip of the arc pointing tangentially in the spin direction.
    const tipAngle = baseAngle + dirSign * span;
    const tipX = Math.sin(tipAngle) * radius;
    const tipZ = -Math.cos(tipAngle) * radius;
    const cone = MeshBuilder.CreateCylinder(
      `buoyTip_${id}_${arm}`,
      { diameterTop: 0, diameterBottom: 0.66, height: 0.88, tessellation: 10 },
      scene
    );
    cone.position.set(tipX, 0, tipZ);
    // Tangent along increasing angle: (cos(a), 0, sin(a)) * dirSign
    const tx = Math.cos(tipAngle) * dirSign;
    const tz = Math.sin(tipAngle) * dirSign;
    const yaw = Math.atan2(tx, tz);
    cone.rotation.set(Math.PI / 2, yaw, 0);
    cone.material = mat;
    cone.renderingGroupId = 3;
    cone.isPickable = false;
    cone.parent = spinner;
  }

  return spinner;
}

export class CourseMarkers {
  private readonly scene: Scene;
  private readonly root: TransformNode;
  private courseGroup: TransformNode | null = null;
  private currentCourseId: CourseId | null = null;
  private readonly buoys: BuoyInstance[] = [];
  private readonly lineSegments: FloatingLineSeg[] = [];

  private readonly orangeMat: PBRMaterial;
  private readonly yellowMat: PBRMaterial;
  private readonly whiteMat: PBRMaterial;
  private readonly arrowCwMat: StandardMaterial;
  private readonly arrowCcwMat: StandardMaterial;
  private readonly startLineMat: StandardMaterial;
  private readonly finishLineMat: StandardMaterial;

  constructor(scene: Scene, initialCourse: CourseId = 'medio') {
    this.scene = scene;
    this.root = new TransformNode('courseMarkers', scene);

    this.orangeMat = new PBRMaterial('buoyOrangeMat', scene);
    this.orangeMat.albedoColor = Color3.FromHexString('#f25b14');
    this.orangeMat.roughness = 0.32;
    this.orangeMat.metallic = 0.04;

    this.yellowMat = new PBRMaterial('buoyYellowMat', scene);
    this.yellowMat.albedoColor = Color3.FromHexString('#f2b714');
    this.yellowMat.roughness = 0.32;
    this.yellowMat.metallic = 0.04;

    this.whiteMat = new PBRMaterial('buoyWhiteMat', scene);
    this.whiteMat.albedoColor = Color3.FromHexString('#f5f8fa');
    this.whiteMat.roughness = 0.42;
    this.whiteMat.metallic = 0.02;

    this.arrowCwMat = new StandardMaterial('buoyArrowCwMat', scene);
    this.arrowCwMat.diffuseColor = Color3.FromHexString('#ff9c2a');
    this.arrowCwMat.emissiveColor = Color3.FromHexString('#ff6b1a');
    this.arrowCwMat.disableLighting = true;
    this.arrowCwMat.alpha = 0.92;

    this.arrowCcwMat = new StandardMaterial('buoyArrowCcwMat', scene);
    this.arrowCcwMat.diffuseColor = Color3.FromHexString('#3ef3ff');
    this.arrowCcwMat.emissiveColor = Color3.FromHexString('#12c8e8');
    this.arrowCcwMat.disableLighting = true;
    this.arrowCcwMat.alpha = 0.92;

    this.startLineMat = new StandardMaterial('startLineRibbonMat', scene);
    this.startLineMat.diffuseColor = Color3.FromHexString('#fff4d6');
    this.startLineMat.emissiveColor = Color3.FromHexString('#ff9e3b');
    this.startLineMat.disableLighting = true;
    this.startLineMat.alpha = 0.88;

    this.finishLineMat = new StandardMaterial('finishLineRibbonMat', scene);
    this.finishLineMat.diffuseColor = Color3.FromHexString('#c9ffe2');
    this.finishLineMat.emissiveColor = Color3.FromHexString('#38e898');
    this.finishLineMat.disableLighting = true;
    this.finishLineMat.alpha = 0.86;

    this.setCourse(initialCourse);
  }

  public setCourse(courseId: CourseId): void {
    if (this.currentCourseId === courseId) return;
    this.currentCourseId = courseId;

    if (this.courseGroup) {
      this.courseGroup.dispose(false, false);
      this.courseGroup = null;
    }
    this.buoys.length = 0;
    this.lineSegments.length = 0;

    const def = getCourseDefinition(courseId);
    const group = new TransformNode(`courseGroup_${courseId}`, this.scene);
    group.parent = this.root;
    this.courseGroup = group;

    for (const bDef of def.buoys) {
      const node = new TransformNode(`buoy_${bDef.id}`, this.scene);
      node.parent = group;
      const bodyMat = bDef.kind === 'start' || bDef.kind === 'finish' ? this.yellowMat : this.orangeMat;

      const body = MeshBuilder.CreateCylinder(
        `buoyBody_${bDef.id}`,
        { diameterTop: bDef.radius * 0.88, diameterBottom: bDef.radius * 1.12, height: 2.35, tessellation: 16 },
        this.scene
      );
      body.position.y = 0.85;
      body.material = bodyMat;
      body.parent = node;

      const stripe = MeshBuilder.CreateCylinder(
        `buoyStripe_${bDef.id}`,
        { diameterTop: bDef.radius * 0.98, diameterBottom: bDef.radius * 1.04, height: 0.42, tessellation: 16 },
        this.scene
      );
      stripe.position.y = 1.05;
      stripe.material = this.whiteMat;
      stripe.parent = node;

      const cap = MeshBuilder.CreateSphere(`buoyCap_${bDef.id}`, { diameter: bDef.radius * 0.88, segments: 12 }, this.scene);
      cap.position.y = 2.0;
      cap.material = bodyMat;
      cap.parent = node;

      // Floating 3D spinning arrow above every rounding buoy showing required turn direction!
      let arrowSpinner: TransformNode | null = null;
      if (bDef.turnDir) {
        const arrowMat = bDef.turnDir === 'cw' ? this.arrowCwMat : this.arrowCcwMat;
        arrowSpinner = createSpinningTurnArrow(this.scene, bDef.id, bDef.turnDir, arrowMat);
        arrowSpinner.position.y = 3.25;
        arrowSpinner.parent = node;
      }

      node.position.set(bDef.x, 0, bDef.z);
      this.buoys.push({ def: bDef, node, arrowSpinner, turnDir: bDef.turnDir ?? null });
    }

    // Highly visible floating segmented start line between startLeft and startRight!
    this.buildFloatingLine('start', def.startLeft, def.startRight, this.startLineMat, group, 26);

    // Draw separate finish line only when finish does not share the same pair of buoys as start (Curto).
    if (!def.sharedStartFinish) {
      this.buildFloatingLine('finish', def.finishLeft, def.finishRight, this.finishLineMat, group, 22);
    }
  }

  private buildFloatingLine(
    prefix: string,
    pA: { x: number; z: number },
    pB: { x: number; z: number },
    mat: StandardMaterial,
    parent: TransformNode,
    segments: number
  ): void {
    const dx = pB.x - pA.x;
    const dz = pB.z - pA.z;
    const totalLen = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const segLen = (totalLen / segments) * 0.62;

    for (let i = 0; i < segments; i++) {
      const t = (i + 0.5) / segments;
      const sx = pA.x + dx * t;
      const sz = pA.z + dz * t;
      const dash = MeshBuilder.CreateBox(
        `${prefix}LineSeg_${i}`,
        { width: 0.34, height: 0.08, depth: segLen },
        this.scene
      );
      dash.position.set(sx, 0.14, sz);
      dash.rotation.y = angle;
      dash.material = mat;
      dash.renderingGroupId = 3;
      dash.isPickable = false;
      dash.parent = parent;
      this.lineSegments.push({ mesh: dash, x: sx, z: sz });
    }
  }

  update(timeSeconds: number): void {
    for (let i = 0; i < this.buoys.length; i++) {
      const b = this.buoys[i]!;
      const wave = sampleOceanWave(b.def.x, b.def.z, timeSeconds);
      b.node.position.y = wave.height - 0.18;
      b.node.rotation.x = wave.slopeZ * 0.55;
      b.node.rotation.z = -wave.slopeX * 0.55;

      if (b.arrowSpinner && b.turnDir) {
        // Spin smoothly in the exact required rounding direction + gentle vertical bob!
        const spinSign = b.turnDir === 'cw' ? -1 : 1;
        b.arrowSpinner.rotation.y = timeSeconds * 1.45 * spinSign;
        b.arrowSpinner.position.y = 3.25 + Math.sin(timeSeconds * 2.6 + i) * 0.18;
      }
    }

    for (let i = 0; i < this.lineSegments.length; i++) {
      const seg = this.lineSegments[i]!;
      const wave = sampleOceanWave(seg.x, seg.z, timeSeconds);
      seg.mesh.position.y = wave.height + 0.11;
    }
  }

  dispose(): void {
    this.courseGroup?.dispose(false, false);
    this.orangeMat.dispose(false, false);
    this.yellowMat.dispose(false, false);
    this.whiteMat.dispose(false, false);
    this.arrowCwMat.dispose(false, false);
    this.arrowCcwMat.dispose(false, false);
    this.startLineMat.dispose(false, false);
    this.finishLineMat.dispose(false, false);
    this.root.dispose(false, false);
  }
}
