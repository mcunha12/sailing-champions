import {
  Color3,
  DirectionalLight,
  FreeCamera,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  Viewport,
} from '@babylonjs/core';

export const WIND_ARROW_LAYER_MASK = 0x20000000;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function colorForWindKts(kts: number): Color3 {
  const cWeak = new Color3(0.16, 0.92, 0.72);
  const cMid = new Color3(1.0, 0.82, 0.18);
  const cStrong = new Color3(1.0, 0.42, 0.14);
  const cGust = new Color3(0.98, 0.18, 0.22);

  if (kts <= 10.5) {
    return Color3.Lerp(cWeak, cMid, clamp((kts - 5.0) / 5.5, 0, 1));
  }
  if (kts <= 15.5) {
    return Color3.Lerp(cMid, cStrong, clamp((kts - 10.5) / 5.0, 0, 1));
  }
  return Color3.Lerp(cStrong, cGust, clamp((kts - 15.5) / 5.0, 0, 1));
}

export class WindArrow3DIndicator {
  public readonly camera: FreeCamera;
  private readonly root: TransformNode;
  private readonly arrowPivot: TransformNode;
  private readonly arrowMat: PBRMaterial;
  private readonly ringMat: PBRMaterial;
  private readonly meshes: Mesh[] = [];
  private readonly hemi: HemisphericLight;
  private readonly keyLight: DirectionalLight;
  private smoothAngle = 0;
  private initializedAngle = false;

  constructor(scene: Scene) {
    const anchor = new Vector3(0, 2600, 0);

    this.camera = new FreeCamera('windArrowCam', anchor.add(new Vector3(0, 2.35, 3.35)), scene);
    this.camera.setTarget(anchor);
    this.camera.fov = 0.52;
    this.camera.minZ = 0.1;
    this.camera.maxZ = 30;
    this.camera.layerMask = WIND_ARROW_LAYER_MASK;
    this.camera.viewport = new Viewport(0.43, 0.81, 0.14, 0.17);

    this.hemi = new HemisphericLight('windArrowHemi', new Vector3(0, 1, 0.3), scene);
    this.hemi.intensity = 1.1;
    this.hemi.diffuse = new Color3(0.92, 0.97, 1.0);
    this.hemi.groundColor = new Color3(0.18, 0.28, 0.42);
    this.hemi.includeOnlyWithLayerMask = WIND_ARROW_LAYER_MASK;

    this.keyLight = new DirectionalLight('windArrowKey', new Vector3(-0.35, -0.8, -0.45), scene);
    this.keyLight.intensity = 1.8;
    this.keyLight.diffuse = new Color3(1.0, 0.98, 0.92);
    this.keyLight.includeOnlyWithLayerMask = WIND_ARROW_LAYER_MASK;

    this.root = new TransformNode('windArrowRoot', scene);
    this.root.position.copyFrom(anchor);

    this.arrowPivot = new TransformNode('windArrowPivot', scene);
    this.arrowPivot.parent = this.root;

    this.arrowMat = new PBRMaterial('windArrowMat', scene);
    this.arrowMat.albedoColor = new Color3(0.2, 0.9, 0.72);
    this.arrowMat.emissiveColor = new Color3(0.05, 0.22, 0.18);
    this.arrowMat.metallic = 0.22;
    this.arrowMat.roughness = 0.28;

    this.ringMat = new PBRMaterial('windRingMat', scene);
    this.ringMat.albedoColor = new Color3(0.85, 0.94, 1.0);
    this.ringMat.emissiveColor = new Color3(0.16, 0.26, 0.38);
    this.ringMat.metallic = 0.35;
    this.ringMat.roughness = 0.35;
    this.ringMat.alpha = 0.52;

    const ring = MeshBuilder.CreateTorus(
      'windArrowRing',
      { diameter: 2.05, thickness: 0.065, tessellation: 36 },
      scene
    );
    ring.parent = this.root;
    ring.position.y = -0.18;
    ring.material = this.ringMat;
    this.registerMesh(ring);

    const head = MeshBuilder.CreateCylinder(
      'windArrowHead',
      { diameterTop: 0, diameterBottom: 0.76, height: 0.92, tessellation: 18 },
      scene
    );
    head.parent = this.arrowPivot;
    head.rotation.x = -Math.PI / 2;
    head.position.z = -0.46;
    head.material = this.arrowMat;
    this.registerMesh(head);

    const shaft = MeshBuilder.CreateCylinder(
      'windArrowShaft',
      { diameterTop: 0.24, diameterBottom: 0.32, height: 0.96, tessellation: 16 },
      scene
    );
    shaft.parent = this.arrowPivot;
    shaft.rotation.x = -Math.PI / 2;
    shaft.position.z = 0.36;
    shaft.material = this.arrowMat;
    this.registerMesh(shaft);

    const fin = MeshBuilder.CreateBox(
      'windArrowFin',
      { width: 0.54, height: 0.09, depth: 0.34 },
      scene
    );
    fin.parent = this.arrowPivot;
    fin.position.z = 0.72;
    fin.material = this.arrowMat;
    this.registerMesh(fin);

    this.setVisible(false);
  }

  private registerMesh(mesh: Mesh): void {
    mesh.layerMask = WIND_ARROW_LAYER_MASK;
    mesh.isPickable = false;
    this.meshes.push(mesh);
  }

  public updateViewport(canvasWidth: number, canvasHeight: number): void {
    if (canvasWidth <= 0 || canvasHeight <= 0) return;
    const aspect = canvasWidth / canvasHeight;
    const vpHeight = canvasHeight < 520 ? 0.19 : 0.145;
    const vpWidth = clamp((vpHeight / aspect) * 1.15, 0.075, 0.22);
    const x = 0.5 - vpWidth * 0.5;
    const y = 1.0 - vpHeight - 0.012;
    this.camera.viewport = new Viewport(x, y, vpWidth, vpHeight);
  }

  public setVisible(visible: boolean): void {
    for (let i = 0; i < this.meshes.length; i++) {
      const m = this.meshes[i];
      if (m) m.isVisible = visible;
    }
  }

  public update(
    windDirRad: number,
    windSpeedKts: number,
    cameraYaw: number,
    elapsed: number,
    dt: number,
    visible: boolean
  ): void {
    this.setVisible(visible);
    if (!visible) return;

    const windBlowYaw = windDirRad + Math.PI;
    const relativeYaw = windBlowYaw - cameraYaw;
    const targetRotY = -relativeYaw;

    if (!this.initializedAngle) {
      this.smoothAngle = targetRotY;
      this.initializedAngle = true;
    } else {
      let diff = targetRotY - this.smoothAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.smoothAngle += diff * (1 - Math.exp(-Math.min(0.05, dt) * 12));
    }

    const gustFactor = clamp((windSpeedKts - 6) / 14, 0, 1);
    const flutter = Math.sin(elapsed * (5.5 + gustFactor * 8.0)) * (0.03 + gustFactor * 0.06);
    const bob = Math.sin(elapsed * 2.8) * 0.045;

    this.arrowPivot.rotation.y = this.smoothAngle + flutter;
    this.arrowPivot.rotation.z = Math.sin(elapsed * 4.2) * 0.04 * gustFactor;
    this.arrowPivot.position.y = bob;

    const col = colorForWindKts(windSpeedKts);
    this.arrowMat.albedoColor.copyFrom(col);
    this.arrowMat.emissiveColor.set(col.r * 0.34, col.g * 0.34, col.b * 0.34);

    const s = lerp(0.94, 1.12, gustFactor);
    this.arrowPivot.scaling.set(s, s, s);
  }

  public dispose(): void {
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i]?.dispose();
    }
    this.arrowMat.dispose();
    this.ringMat.dispose();
    this.hemi.dispose();
    this.keyLight.dispose();
    this.arrowPivot.dispose();
    this.root.dispose();
    this.camera.dispose();
  }
}
