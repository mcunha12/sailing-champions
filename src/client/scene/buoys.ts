import {
  Color3,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { COURSE, COURSE_BUOYS, type BuoyDef } from '../../shared/course.ts';
import { sampleOceanWave } from '../../shared/waves.ts';

interface BuoyInstance {
  def: BuoyDef;
  node: TransformNode;
}

export class CourseMarkers {
  private readonly root: TransformNode;
  private readonly buoys: BuoyInstance[] = [];

  constructor(scene: Scene) {
    this.root = new TransformNode('courseMarkers', scene);

    const orangeMat = new PBRMaterial('buoyOrangeMat', scene);
    orangeMat.albedoColor = Color3.FromHexString('#f25b14');
    orangeMat.roughness = 0.32;
    orangeMat.metallic = 0.04;

    const yellowMat = new PBRMaterial('buoyYellowMat', scene);
    yellowMat.albedoColor = Color3.FromHexString('#f2b714');
    yellowMat.roughness = 0.32;
    yellowMat.metallic = 0.04;

    const whiteMat = new PBRMaterial('buoyWhiteMat', scene);
    whiteMat.albedoColor = Color3.FromHexString('#f5f8fa');
    whiteMat.roughness = 0.42;
    whiteMat.metallic = 0.02;

    for (const def of COURSE_BUOYS) {
      const node = new TransformNode(`buoy_${def.id}`, scene);
      node.parent = this.root;
      const bodyMat = def.kind === 'start' || def.kind === 'finish' ? yellowMat : orangeMat;

      const body = MeshBuilder.CreateCylinder(
        `buoyBody_${def.id}`,
        { diameterTop: def.radius * 0.88, diameterBottom: def.radius * 1.12, height: 2.35, tessellation: 16 },
        scene
      );
      body.position.y = 0.85;
      body.material = bodyMat;
      body.parent = node;

      const stripe = MeshBuilder.CreateCylinder(
        `buoyStripe_${def.id}`,
        { diameterTop: def.radius * 0.98, diameterBottom: def.radius * 1.04, height: 0.42, tessellation: 16 },
        scene
      );
      stripe.position.y = 1.05;
      stripe.material = whiteMat;
      stripe.parent = node;

      const cap = MeshBuilder.CreateSphere(`buoyCap_${def.id}`, { diameter: def.radius * 0.88, segments: 12 }, scene);
      cap.position.y = 2.0;
      cap.material = bodyMat;
      cap.parent = node;

      node.position.set(def.x, 0, def.z);
      this.buoys.push({ def, node });
    }

    const startLine = MeshBuilder.CreateDashedLines(
      'startLine',
      {
        points: [
          new Vector3(COURSE.startLeft.x, 0.32, COURSE.startLeft.z),
          new Vector3(COURSE.startRight.x, 0.32, COURSE.startRight.z)
        ],
        dashSize: 3.5,
        gapSize: 3.5,
        dashNb: 24
      },
      scene
    );
    startLine.color = Color3.FromHexString('#f3f6f8');
    startLine.parent = this.root;

    const finishLine = MeshBuilder.CreateDashedLines(
      'finishLine',
      {
        points: [
          new Vector3(COURSE.finishLeft.x, 0.32, COURSE.finishLeft.z),
          new Vector3(COURSE.finishRight.x, 0.32, COURSE.finishRight.z)
        ],
        dashSize: 3.5,
        gapSize: 3.5,
        dashNb: 24
      },
      scene
    );
    finishLine.color = Color3.FromHexString('#86ebb0');
    finishLine.parent = this.root;
  }

  update(timeSeconds: number): void {
    for (const b of this.buoys) {
      const wave = sampleOceanWave(b.def.x, b.def.z, timeSeconds);
      b.node.position.y = wave.height - 0.18;
      b.node.rotation.x = wave.slopeZ * 0.55;
      b.node.rotation.z = -wave.slopeX * 0.55;
    }
  }

  dispose(): void {
    this.root.dispose(false, true);
  }
}
