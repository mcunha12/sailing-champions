import {
  AbstractMesh,
  AssetContainer,
  Color3,
  InstantiatedEntries,
  Material,
  Mesh,
  MeshBuilder,
  Node as BabylonNode,
  PBRMaterial,
  Quaternion,
  Scene,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData
} from '@babylonjs/core';
import type { TelltaleState } from '../../shared/protocol.ts';
import { sampleOceanWave } from '../../shared/waves.ts';
import { createDacronSailTexture, createNonSlipDeckTexture, createTeakWoodTexture } from './textures.ts';

export interface OptimistVisualState {
  x: number;
  z: number;
  heading: number;
  speed: number;
  heel: number;
  pitch: number;
  rudder: number;
  sailAngle: number;
  daggerNotch: number;
  telltaleInner: TelltaleState;
  telltaleOuter: TelltaleState;
  luffAmount: number;
  sailEfficiency: number;
  speedRatio: number;
  awa: number;
  ghost: boolean;
}

interface PinnedTelltaleRibbon {
  mesh: Mesh;
  side: 'inner' | 'outer';
  yNorm: number;
  zNorm: number;
  baseY: number;
  baseZ: number;
}

const DRAFT_M = 0.14;
const SAIL_LUFF_Z = 0.03;
const SAIL_FOOT_Y = 0.02;
const SAIL_WIDTH = 1.92;
const SAIL_LUFF_H = 1.50; // Authentic Optimist luff ends at mast top while sprit lifts peak high above
const SAIL_PEAK_LIFT = 1.14; // High pointed sprit peak matching real IODA Optimist silhouette
const SAIL_LEECH_TAPER = 0.42; // Steep angled head edge + tapered top leading to pointed peak
const SPRIT_SIDE_X = -0.028; // Authentic Optimist sprit pole is ALWAYS on the port (left, -X) side of the sail
const TT_SEGMENTS = 6;
const TT_LENGTH = 0.28;
const TT_HALF_W = 0.011;

// Constantes exatas calibradas pelo relatório técnico de public/models/optimist.glb
const GLB_OFFSET_Y = 0.14; // Alinha y_glb=0 (linha d'água) com DRAFT_M=0.14 de hullGroup
const GLB_MAST_BASE_X = -0.0051;
const GLB_MAST_BASE_Y_HULL = 0.1327 + GLB_OFFSET_Y; // 0.2727 m
const GLB_MAST_BASE_Z = -0.8187;
const GLB_MAST_RAW_HEIGHT = 2.09562; // maxY local do nó Mast no .glb
const GLB_BOOM_Y = 0.63; // 21 cm acima da borda (0.42) e livre da extensão da cana (0.591)
const GLB_DAGGER_Z = -0.030; // Centro exato da fenda da caixa de bolina

interface AttachedGlbBoat {
  entries: InstantiatedEntries;
  wrapper: TransformNode;
  rudderNode: TransformNode | null;
  mastNode: TransformNode | null;
  clonedMaterial: PBRMaterial | null;
  meshes: Mesh[];
}

function findNodeByPrefix(
  roots: readonly BabylonNode[],
  prefix: string
): TransformNode | null {
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i];
    if (!r) continue;
    if (r instanceof TransformNode && (r.name === prefix || r.name.startsWith(`${prefix}_`))) return r;
    const descendants = r.getDescendants(false);
    for (let j = 0; j < descendants.length; j++) {
      const d = descendants[j];
      if (d instanceof TransformNode && (d.name === prefix || d.name.startsWith(`${prefix}_`))) return d;
    }
  }
  return null;
}

function instantiateOptimistGlb(
  scene: Scene,
  container: AssetContainer,
  parentHullGroup: TransformNode,
  id: string,
  targetMastTopY: number
): AttachedGlbBoat {
  const wrapper = new TransformNode(`opti_glb_${id}`, scene);
  wrapper.parent = parentHullGroup;
  wrapper.position.set(0, GLB_OFFSET_Y, 0);

  const entries = container.instantiateModelsToScene((name) => `${name}_${id}`, false);

  for (let i = 0; i < entries.rootNodes.length; i++) {
    const rootNode = entries.rootNodes[i];
    if (rootNode) {
      rootNode.parent = wrapper;
    }
  }

  const allMeshes: Mesh[] = [];
  const rawMeshes: AbstractMesh[] = wrapper.getChildMeshes(false);
  let sourcePbrMat: PBRMaterial | null = null;

  for (let i = 0; i < rawMeshes.length; i++) {
    const am = rawMeshes[i];
    if (!am) continue;
    if (!sourcePbrMat && am.material instanceof PBRMaterial) {
      sourcePbrMat = am.material;
    }
    if (am instanceof Mesh && am.getTotalVertices() > 0) {
      allMeshes.push(am);
    }
  }

  let clonedMaterial: PBRMaterial | null = null;
  if (sourcePbrMat) {
    clonedMaterial = sourcePbrMat.clone(`optiGlbMat_${id}`);
    clonedMaterial.backFaceCulling = false;
    clonedMaterial.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    clonedMaterial.alpha = 1.0;
  }

  for (let i = 0; i < allMeshes.length; i++) {
    const m = allMeshes[i];
    if (!m) continue;
    if (clonedMaterial) {
      m.material = clonedMaterial;
    }
    m.receiveShadows = true;
    m.renderingGroupId = 0;
    m.layerMask = 0x0fffffff;
  }

  const mastNode = findNodeByPrefix(entries.rootNodes, 'Mast');
  if (mastNode) {
    const desiredMastH = Math.max(1.8, targetMastTopY - GLB_MAST_BASE_Y_HULL);
    mastNode.scaling.y = desiredMastH / GLB_MAST_RAW_HEIGHT;
  }

  const rudderNode = findNodeByPrefix(entries.rootNodes, 'Rudder');
  if (rudderNode) {
    rudderNode.rotationQuaternion = null;
    rudderNode.rotation.set(0, 0, 0);
  }

  return {
    entries,
    wrapper,
    rudderNode,
    mastNode,
    clonedMaterial,
    meshes: allMeshes
  };
}

function evalSailBase(zNorm: number, yNorm: number): { y: number; z: number } {
  // Real IODA Optimist spritsail silhouette:
  // Shorter luff along mast + tall pointed sprit peak rising steeply above masthead + curved leech roach.
  const headCurve = Math.sin(zNorm * Math.PI) * 0.05 * yNorm;
  const y = SAIL_FOOT_Y + yNorm * SAIL_LUFF_H + yNorm * zNorm * SAIL_PEAK_LIFT + headCurve;
  const roach = Math.sin(yNorm * Math.PI) * 0.10 * zNorm;
  const z = SAIL_LUFF_Z + zNorm * SAIL_WIDTH * (1 - SAIL_LEECH_TAPER * yNorm) + roach;
  return { y, z };
}

function evalSailDeformX(
  zNorm: number,
  yNorm: number,
  by: number,
  bz: number,
  bellySign: number,
  bellyStrength: number,
  luffAmount: number,
  timeSeconds: number
): number {
  // Keep structural borders (luff, foot, head, leech) crisp so the Optimist silhouette never collapses downwind.
  const chordProfile = Math.sin(zNorm * Math.PI);
  const heightProfile = Math.sin(Math.min(1, yNorm * 0.94 + 0.06) * Math.PI);
  let camber = chordProfile * heightProfile * bellyStrength * bellySign;

  // Prevent sail cloth from clipping through the port-side (-X) sprit pole diagonal (from (0, 0.22) to (1, 1)).
  if (camber < 0) {
    const spritYNorm = 0.22 + zNorm * 0.78;
    const distFromSprit = Math.abs(yNorm - spritYNorm);
    if (distFromSprit < 0.24) {
      const spritGuard = 0.35 + 0.65 * (distFromSprit / 0.24);
      camber *= spritGuard;
    }
  }

  const flutter =
    luffAmount > 0.05
      ? Math.sin(timeSeconds * 24 + bz * 5.2 + by * 3.1) * 0.085 * luffAmount * chordProfile
      : Math.sin(timeSeconds * 6 + by * 2.5) * 0.006 * zNorm;
  return camber + flutter;
}

/**
 * Builds a realistic flared, chined Optimist pram hull with rocker & open cockpit walls.
 */
function createFlaredOptimistHull(scene: Scene, name: string, mat: PBRMaterial): Mesh {
  // 5 cross-sections from bow (-1.16) to stern (+1.16): [z, halfChine, halfGunwale, bottomY, topY]
  const stations: Array<[number, number, number, number, number]> = [
    [-1.16, 0.28, 0.42, 0.08, 0.56],
    [-0.62, 0.40, 0.55, 0.01, 0.54],
    [0.0, 0.44, 0.58, 0.0, 0.53],
    [0.65, 0.42, 0.56, 0.01, 0.53],
    [1.16, 0.37, 0.51, 0.06, 0.54]
  ];

  const positions: number[] = [];
  const indices: number[] = [];

  // Ring layout per station (4 vertices): 0=portTop, 1=portChine, 2=stbdChine, 3=stbdTop
  for (const [z, hc, hg, by, ty] of stations) {
    positions.push(-hg, ty, z);
    positions.push(-hc, by, z);
    positions.push(hc, by, z);
    positions.push(hg, ty, z);
  }

  const pushQuad = (a: number, b: number, c: number, d: number) => {
    indices.push(a, b, c, a, c, d);
  };

  for (let s = 0; s < stations.length - 1; s++) {
    const i0 = s * 4;
    const i1 = (s + 1) * 4;
    // Port side outer
    pushQuad(i0 + 0, i0 + 1, i1 + 1, i1 + 0);
    // Bottom outer
    pushQuad(i0 + 1, i0 + 2, i1 + 2, i1 + 1);
    // Starboard side outer
    pushQuad(i0 + 2, i0 + 3, i1 + 3, i1 + 2);
  }

  // Bow transom cap (station 0)
  pushQuad(0, 3, 2, 1);
  // Stern transom cap (station 4)
  const last = (stations.length - 1) * 4;
  pushQuad(last + 0, last + 1, last + 2, last + 3);

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  mesh.material = mat;
  return mesh;
}

function createPinnedRibbonMesh(scene: Scene, name: string, mat: StandardMaterial): Mesh {
  const positions = new Float32Array((TT_SEGMENTS + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i < TT_SEGMENTS; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const normals = new Float32Array((TT_SEGMENTS + 1) * 2 * 3);
  for (let i = 0; i < normals.length; i += 3) {
    normals[i] = 1;
    normals[i + 1] = 0;
    normals[i + 2] = 0;
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh, true);
  mesh.material = mat;
  return mesh;
}

export class OptimistBoatMesh {
  readonly root: TransformNode;
  readonly shadowMeshes: Mesh[] = [];
  private readonly hullGroup: TransformNode;
  private readonly boomPivot: TransformNode;
  private readonly rudderPivot: TransformNode | null;
  private readonly birutaPivot: TransformNode;
  private readonly daggerBlade: Mesh;
  private readonly sailMesh: Mesh;
  private readonly sailBaseNorms: Array<{ zNorm: number; yNorm: number; by: number; bz: number }> = [];
  private readonly telltales: PinnedTelltaleRibbon[] = [];
  private readonly hullMat: PBRMaterial | null;
  private readonly sailMat: PBRMaterial;
  private sailTex: Texture;
  private readonly sceneRef: Scene;
  private glbBoat: AttachedGlbBoat | null = null;
  private readonly ownedMaterials: Material[] = [];
  private readonly ownedTextures: Texture[] = [];
  private currentSailCode: string;
  private currentHullColor: string;

  // 6-point spring-damper hydrostatic state for natural momentum & inertia on waves.
  private heaveY: number | null = null;
  private heaveVel = 0;
  private wavePitch = 0;
  private pitchVel = 0;
  private waveRoll = 0;
  private rollVel = 0;
  private prevBowRelHeight = 0;
  private slamCooldown = 0;
  private pendingSlamImpact = 0;
  private encounterIntensity = 0;

  constructor(
    scene: Scene,
    id: string,
    isHero: boolean,
    accentHex = '#1b4d6e',
    glbContainer: AssetContainer | null = null,
    sailCode?: string,
    hullColor = '#ffffff'
  ) {
    this.sceneRef = scene;
    this.currentSailCode = sailCode ?? (isHero ? 'BRA 4166' : `BRA ${3100 + ((id.charCodeAt(0) * 37 + id.length * 19) % 890)}`);
    this.currentHullColor = hullColor;
    this.root = new TransformNode(`opti_root_${id}`, scene);
    this.hullGroup = new TransformNode(`opti_hull_${id}`, scene);
    this.hullGroup.parent = this.root;

    const trimMat = new PBRMaterial(`trimMat_${id}`, scene);
    trimMat.albedoColor = Color3.FromHexString(isHero ? '#163f5c' : accentHex);
    trimMat.roughness = 0.34;
    trimMat.metallic = 0.08;
    this.ownedMaterials.push(trimMat);

    const teakTex = createTeakWoodTexture(scene, id);
    this.ownedTextures.push(teakTex);

    const woodMat = new PBRMaterial(`woodMat_${id}`, scene);
    woodMat.albedoTexture = teakTex;
    woodMat.albedoColor = Color3.FromHexString('#e4bd87');
    woodMat.roughness = 0.40;
    woodMat.metallic = 0.02;
    this.ownedMaterials.push(woodMat);

    const metalMat = new PBRMaterial(`metalMat_${id}`, scene);
    metalMat.albedoColor = Color3.FromHexString('#cbd5dd');
    metalMat.roughness = 0.22;
    metalMat.metallic = 0.85;
    this.ownedMaterials.push(metalMat);

    const darkRigMat = new PBRMaterial(`darkRigMat_${id}`, scene);
    darkRigMat.albedoColor = Color3.FromHexString('#1e262c');
    darkRigMat.roughness = 0.65;
    darkRigMat.metallic = 0.1;
    this.ownedMaterials.push(darkRigMat);

    const waterMaskMat = new StandardMaterial(`waterMaskMat_${id}`, scene);
    waterMaskMat.disableColorWrite = true;
    waterMaskMat.disableLighting = true;
    waterMaskMat.backFaceCulling = false;
    this.ownedMaterials.push(waterMaskMat);

    const boomY = glbContainer ? GLB_BOOM_Y : 0.72;
    const mastX = glbContainer ? GLB_MAST_BASE_X : 0;
    const mastZ = glbContainer ? GLB_MAST_BASE_Z : -0.68;
    const mastTopY = boomY + SAIL_LUFF_H + 0.14; // 2.79m (GLB) / 2.88m (procedural)

    if (glbContainer) {
      this.hullMat = null;
      this.rudderPivot = null;
      this.glbBoat = instantiateOptimistGlb(scene, glbContainer, this.hullGroup, id, mastTopY);
      if (this.glbBoat.clonedMaterial) {
        this.glbBoat.clonedMaterial.albedoColor = Color3.FromHexString(this.currentHullColor);
      }
      this.shadowMeshes.push(...this.glbBoat.meshes);

      // Depth-only cockpit water-mask (Group 1) calibrated inside the .glb cockpit walls.
      const waterMask = MeshBuilder.CreateBox(`waterMask_${id}`, { width: 0.84, height: 0.04, depth: 1.84 }, scene);
      waterMask.position.set(0, 0.35, 0.14);
      waterMask.material = waterMaskMat;
      waterMask.renderingGroupId = 1;
      waterMask.parent = this.hullGroup;

      // Procedural daggerboard fitted to the .glb daggerboard trunk slot (Z = -0.030).
      this.daggerBlade = MeshBuilder.CreateBox(`dagger_${id}`, { width: 0.026, height: 0.84, depth: 0.32 }, scene);
      this.daggerBlade.position.set(0, 0.43, GLB_DAGGER_Z);
      this.daggerBlade.material = woodMat;
      this.daggerBlade.renderingGroupId = 0;
      this.daggerBlade.layerMask = 0x0fffffff;
      this.daggerBlade.parent = this.hullGroup;

      const daggerHandle = MeshBuilder.CreateBox(`daggerHandle_${id}`, { width: 0.044, height: 0.036, depth: 0.37 }, scene);
      daggerHandle.position.set(0, 0.42, 0);
      daggerHandle.material = trimMat;
      daggerHandle.renderingGroupId = 0;
      daggerHandle.layerMask = 0x0fffffff;
      daggerHandle.parent = this.daggerBlade;
    } else {
      const hullMat = new PBRMaterial(`hullMat_${id}`, scene);
      hullMat.albedoColor = Color3.FromHexString(this.currentHullColor === '#ffffff' ? '#f5f7f9' : this.currentHullColor);
      hullMat.roughness = 0.18;
      hullMat.metallic = 0.03;
      hullMat.backFaceCulling = false;
      this.hullMat = hullMat;
      this.ownedMaterials.push(hullMat);

      const teakMat = new PBRMaterial(`teakMat_${id}`, scene);
      teakMat.albedoTexture = teakTex;
      teakMat.roughness = 0.56;
      teakMat.metallic = 0.02;
      this.ownedMaterials.push(teakMat);

      const bagMat = new PBRMaterial(`bagMat_${id}`, scene);
      bagMat.albedoColor = Color3.FromHexString('#d65322');
      bagMat.roughness = 0.42;
      bagMat.metallic = 0.02;
      this.ownedMaterials.push(bagMat);

      const deckTex = createNonSlipDeckTexture(scene, id);
      this.ownedTextures.push(deckTex);
      const deckMat = new PBRMaterial(`deckMat_${id}`, scene);
      deckMat.albedoTexture = deckTex;
      deckMat.roughness = 0.72;
      deckMat.metallic = 0.02;
      this.ownedMaterials.push(deckMat);

      // 1. Realistic flared, rockered Optimist pram hull shell (double-sided white fiberglass gelcoat).
      const hullShell = createFlaredOptimistHull(scene, `hullShell_${id}`, hullMat);
      hullShell.receiveShadows = true;
      hullShell.parent = this.hullGroup;
      this.shadowMeshes.push(hullShell);

      const cockpitSole = MeshBuilder.CreateBox(`sole_${id}`, { width: 0.78, height: 0.02, depth: 1.92 }, scene);
      cockpitSole.position.set(0, 0.095, 0.04);
      cockpitSole.material = deckMat;
      cockpitSole.receiveShadows = true;
      cockpitSole.parent = this.hullGroup;

      for (let s = -2; s <= 2; s++) {
        const slat = MeshBuilder.CreateBox(`slat_${id}_${s}`, { width: 0.10, height: 0.022, depth: 1.66 }, scene);
        slat.position.set(s * 0.145, 0.115, 0.06);
        slat.material = teakMat;
        slat.receiveShadows = true;
        slat.parent = this.hullGroup;
      }

      for (const sideX of [-0.21, 0.21]) {
        const strap = MeshBuilder.CreateBox(`strap_${id}_${sideX}`, { width: 0.055, height: 0.014, depth: 0.92 }, scene);
        strap.position.set(sideX, 0.175, 0.50);
        strap.material = darkRigMat;
        strap.parent = this.hullGroup;
      }

      const deckBlock = MeshBuilder.CreateCylinder(`deckBlock_${id}`, { diameter: 0.07, height: 0.06, tessellation: 10 }, scene);
      deckBlock.position.set(0, 0.16, 0.34);
      deckBlock.material = darkRigMat;
      deckBlock.parent = this.hullGroup;

      const railL = MeshBuilder.CreateBox(`railL_${id}`, { width: 0.08, height: 0.055, depth: 2.34 }, scene);
      railL.position.set(-0.54, 0.545, 0);
      railL.rotation.y = 0.035;
      railL.material = trimMat;
      railL.parent = this.hullGroup;

      const railR = MeshBuilder.CreateBox(`railR_${id}`, { width: 0.08, height: 0.055, depth: 2.34 }, scene);
      railR.position.set(0.54, 0.545, 0);
      railR.rotation.y = -0.035;
      railR.material = trimMat;
      railR.parent = this.hullGroup;

      const railBow = MeshBuilder.CreateBox(`railBow_${id}`, { width: 0.88, height: 0.06, depth: 0.09 }, scene);
      railBow.position.set(0, 0.56, -1.16);
      railBow.material = trimMat;
      railBow.parent = this.hullGroup;

      const railStern = MeshBuilder.CreateBox(`railStern_${id}`, { width: 1.06, height: 0.06, depth: 0.08 }, scene);
      railStern.position.set(0, 0.545, 1.16);
      railStern.material = trimMat;
      railStern.parent = this.hullGroup;

      const waterMask = MeshBuilder.CreateBox(`waterMask_${id}`, { width: 0.94, height: 0.04, depth: 2.20 }, scene);
      waterMask.position.set(0, 0.50, 0);
      waterMask.material = waterMaskMat;
      waterMask.renderingGroupId = 1;
      waterMask.parent = this.hullGroup;

      const thwart = MeshBuilder.CreateBox(`thwart_${id}`, { width: 1.08, height: 0.045, depth: 0.25 }, scene);
      thwart.position.set(0, 0.39, 0.08);
      thwart.material = hullMat;
      thwart.parent = this.hullGroup;

      const bagLeft = MeshBuilder.CreateCylinder(`bagL_${id}`, { diameter: 0.22, height: 0.88, tessellation: 14 }, scene);
      bagLeft.rotation.x = Math.PI / 2;
      bagLeft.position.set(-0.37, 0.29, 0.36);
      bagLeft.material = bagMat;
      bagLeft.parent = this.hullGroup;

      const bagRight = MeshBuilder.CreateCylinder(`bagR_${id}`, { diameter: 0.22, height: 0.88, tessellation: 14 }, scene);
      bagRight.rotation.x = Math.PI / 2;
      bagRight.position.set(0.37, 0.29, 0.36);
      bagRight.material = bagMat;
      bagRight.parent = this.hullGroup;

      const bagBow = MeshBuilder.CreateCylinder(`bagBow_${id}`, { diameter: 0.20, height: 0.66, tessellation: 12 }, scene);
      bagBow.rotation.z = Math.PI / 2;
      bagBow.position.set(0, 0.28, -0.92);
      bagBow.material = bagMat;
      bagBow.parent = this.hullGroup;

      const trunk = MeshBuilder.CreateBox(`trunk_${id}`, { width: 0.13, height: 0.36, depth: 0.50 }, scene);
      trunk.position.set(0, 0.28, -0.04);
      trunk.material = hullMat;
      trunk.parent = this.hullGroup;

      const slotLip = MeshBuilder.CreateBox(`slotLip_${id}`, { width: 0.09, height: 0.015, depth: 0.42 }, scene);
      slotLip.position.set(0, 0.465, -0.04);
      slotLip.material = darkRigMat;
      slotLip.parent = this.hullGroup;

      this.daggerBlade = MeshBuilder.CreateBox(`dagger_${id}`, { width: 0.036, height: 0.98, depth: 0.34 }, scene);
      this.daggerBlade.position.set(0, 0.28, -0.04);
      this.daggerBlade.material = woodMat;
      this.daggerBlade.parent = this.hullGroup;

      const daggerHandle = MeshBuilder.CreateBox(`daggerHandle_${id}`, { width: 0.052, height: 0.04, depth: 0.39 }, scene);
      daggerHandle.position.set(0, 0.49, 0);
      daggerHandle.material = darkRigMat;
      daggerHandle.parent = this.daggerBlade;

      this.rudderPivot = new TransformNode(`rudderPivot_${id}`, scene);
      this.rudderPivot.position.set(0, 0.50, 1.18);
      this.rudderPivot.parent = this.hullGroup;

      const rudderBlade = MeshBuilder.CreateBox(`rudderBlade_${id}`, { width: 0.032, height: 0.82, depth: 0.27 }, scene);
      rudderBlade.position.set(0, -0.35, 0.13);
      rudderBlade.material = woodMat;
      rudderBlade.parent = this.rudderPivot;

      const tiller = MeshBuilder.CreateCylinder(`tiller_${id}`, { diameterTop: 0.030, diameterBottom: 0.038, height: 0.88, tessellation: 8 }, scene);
      tiller.rotation.x = Math.PI / 2;
      tiller.position.set(0, 0.09, -0.38);
      tiller.material = metalMat;
      tiller.parent = this.rudderPivot;

      const extension = MeshBuilder.CreateCylinder(`tillerExt_${id}`, { diameter: 0.018, height: 0.62, tessellation: 8 }, scene);
      extension.rotation.x = Math.PI / 2;
      extension.rotation.z = 0.28;
      extension.position.set(-0.14, 0.12, -0.78);
      extension.material = darkRigMat;
      extension.parent = this.rudderPivot;

      const mastH = mastTopY - 0.12;
      const mast = MeshBuilder.CreateCylinder(`mast_${id}`, { diameterTop: 0.044, diameterBottom: 0.060, height: mastH, tessellation: 12 }, scene);
      mast.position.set(0, 0.12 + mastH / 2, mastZ);
      mast.material = metalMat;
      mast.parent = this.hullGroup;
      this.shadowMeshes.push(mast);
    }

    // Masthead biruta (Windex wind vane) mounted directly on mast top.
    const birutaPin = MeshBuilder.CreateCylinder(`birutaPin_${id}`, { diameter: 0.014, height: 0.22, tessellation: 8 }, scene);
    birutaPin.position.set(mastX, mastTopY + 0.11, mastZ);
    birutaPin.material = metalMat;
    birutaPin.parent = this.hullGroup;

    this.birutaPivot = new TransformNode(`birutaPivot_${id}`, scene);
    this.birutaPivot.position.set(mastX, mastTopY + 0.22, mastZ);
    this.birutaPivot.parent = this.hullGroup;

    const birutaMat = new StandardMaterial(`birutaMat_${id}`, scene);
    birutaMat.diffuseColor = Color3.FromHexString(isHero ? '#e6391e' : accentHex);
    birutaMat.emissiveColor = Color3.FromHexString(isHero ? '#8a1c0c' : accentHex).scale(0.55);
    birutaMat.backFaceCulling = false;
    this.ownedMaterials.push(birutaMat);

    const birutaShaft = MeshBuilder.CreateCylinder(`birutaShaft_${id}`, { diameter: 0.012, height: 0.44, tessellation: 8 }, scene);
    birutaShaft.rotation.x = Math.PI / 2;
    birutaShaft.position.set(0, 0, 0.03);
    birutaShaft.material = metalMat;
    birutaShaft.parent = this.birutaPivot;

    const birutaHead = MeshBuilder.CreateCylinder(`birutaHead_${id}`, { diameterTop: 0, diameterBottom: 0.075, height: 0.15, tessellation: 3 }, scene);
    birutaHead.rotation.x = -Math.PI / 2;
    birutaHead.position.set(0, 0, -0.20);
    birutaHead.material = birutaMat;
    birutaHead.parent = this.birutaPivot;

    const birutaTail = MeshBuilder.CreateBox(`birutaTail_${id}`, { width: 0.012, height: 0.12, depth: 0.18 }, scene);
    birutaTail.position.set(0, 0.02, 0.18);
    birutaTail.material = birutaMat;
    birutaTail.parent = this.birutaPivot;

    // Boom pivot at exact gooseneck on mast.
    this.boomPivot = new TransformNode(`boomPivot_${id}`, scene);
    this.boomPivot.position.set(mastX, boomY, mastZ);
    this.boomPivot.parent = this.hullGroup;

    const boomLen = SAIL_LUFF_Z + SAIL_WIDTH + 0.06;
    const boom = MeshBuilder.CreateCylinder(`boom_${id}`, { diameter: 0.042, height: boomLen, tessellation: 10 }, scene);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 0, boomLen / 2);
    boom.material = metalMat;
    boom.parent = this.boomPivot;

    // Boom pulley blocks + accent straps (differentiates rivals without tinting the .glb hull).
    for (const bz of [0.85, 1.38]) {
      const band = MeshBuilder.CreateCylinder(`boomBand_${id}_${bz}`, { diameter: 0.052, height: 0.045, tessellation: 10 }, scene);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0, bz);
      band.material = glbContainer ? trimMat : darkRigMat;
      band.parent = this.boomPivot;

      const pulley = MeshBuilder.CreateCylinder(`boomPulley_${id}_${bz}`, { diameter: 0.045, height: 0.022, tessellation: 10 }, scene);
      pulley.rotation.z = Math.PI / 2;
      pulley.position.set(0, -0.042, bz);
      pulley.material = darkRigMat;
      pulley.parent = this.boomPivot;
    }

    // Mast lacing ties (6 rings connecting luff of sail cleanly to mast).
    for (let r = 0; r < 6; r++) {
      const ry = SAIL_FOOT_Y + 0.12 + (r / 5) * (SAIL_LUFF_H - 0.16);
      const tie = MeshBuilder.CreateTorus(`tie_${id}_${r}`, { diameter: 0.072, thickness: 0.011, tessellation: 10 }, scene);
      tie.position.set(0, ry, 0.015);
      tie.material = darkRigMat;
      tie.parent = this.boomPivot;
    }

    // Diagonal sprit pole (espicha) ALWAYS on the port (left, -X) side of the sail,
    // anchored from mast snotter to the exact pointed Peak corner!
    const peakCorner = evalSailBase(1.0, 1.0);
    const spritStart = new Vector3(SPRIT_SIDE_X, 0.36, 0.02);
    const spritEnd = new Vector3(SPRIT_SIDE_X, peakCorner.y, peakCorner.z);
    const spritVec = spritEnd.subtract(spritStart);
    const spritLen = spritVec.length();
    const sprit = MeshBuilder.CreateCylinder(`sprit_${id}`, { diameter: 0.028, height: spritLen, tessellation: 8 }, scene);
    sprit.position.copyFrom(spritStart.add(spritEnd).scale(0.5));
    const spritQuat = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), spritVec.normalize(), spritQuat);
    sprit.rotationQuaternion = spritQuat;
    sprit.material = metalMat;
    sprit.parent = this.boomPivot;

    // 3. 100% Opaque curved Dacron sail mesh anchored directly to Tack, Clew, Throat & Peak!
    this.sailMesh = MeshBuilder.CreateGround(
      `sail_${id}`,
      { width: 1, height: 1, subdivisions: 14, updatable: true },
      scene
    );
    const pos = this.sailMesh.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < pos.length; i += 3) {
      const zNorm = Math.max(0, Math.min(1, (pos[i] ?? 0) + 0.5));
      const yNorm = Math.max(0, Math.min(1, (pos[i + 2] ?? 0) + 0.5));
      const { y, z } = evalSailBase(zNorm, yNorm);
      this.sailBaseNorms.push({ zNorm, yNorm, by: y, bz: z });
      pos[i] = 0;
      pos[i + 1] = y;
      pos[i + 2] = z;
    }
    this.sailMesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    this.sailMesh.createNormals(true);

    const sailTex = createDacronSailTexture(scene, this.currentSailCode);
    this.sailTex = sailTex;
    this.sailMat = new PBRMaterial(`sailMat_${id}`, scene);
    this.sailMat.albedoTexture = sailTex;
    this.sailMat.roughness = 0.50;
    this.sailMat.metallic = 0.0;
    this.sailMat.backFaceCulling = false;
    this.sailMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    this.sailMat.alpha = 1.0;
    this.ownedMaterials.push(this.sailMat);
    this.sailMesh.material = this.sailMat;
    this.sailMesh.receiveShadows = true;
    this.sailMesh.renderingGroupId = 0;
    this.sailMesh.layerMask = 0x0fffffff;
    this.sailMesh.parent = this.boomPivot;
    this.shadowMeshes.push(this.sailMesh, boom);

    // 4. True pinned flexible 6-segment telltale ribbons (fitinhas) glued to the sail at vertex 0!
    const redMat = new StandardMaterial(`ttRed_${id}`, scene);
    redMat.emissiveColor = Color3.FromHexString('#e03422');
    redMat.diffuseColor = Color3.FromHexString('#e03422');
    redMat.disableLighting = true;
    redMat.backFaceCulling = false;
    this.ownedMaterials.push(redMat);

    const greenMat = new StandardMaterial(`ttGreen_${id}`, scene);
    greenMat.emissiveColor = Color3.FromHexString('#179e59');
    greenMat.diffuseColor = Color3.FromHexString('#179e59');
    greenMat.disableLighting = true;
    greenMat.backFaceCulling = false;
    this.ownedMaterials.push(greenMat);

    const yNorms = [0.28, 0.52, 0.76];
    const zNormPin = 0.22;
    for (let hIdx = 0; hIdx < yNorms.length; hIdx++) {
      const yNorm = yNorms[hIdx]!;
      const pt = evalSailBase(zNormPin, yNorm);

      const innerMesh = createPinnedRibbonMesh(scene, `ttIn_${id}_${hIdx}`, redMat);
      innerMesh.parent = this.boomPivot;
      this.telltales.push({ mesh: innerMesh, side: 'inner', yNorm, zNorm: zNormPin, baseY: pt.y, baseZ: pt.z });

      const outerMesh = createPinnedRibbonMesh(scene, `ttOut_${id}_${hIdx}`, greenMat);
      outerMesh.parent = this.boomPivot;
      this.telltales.push({ mesh: outerMesh, side: 'outer', yNorm, zNorm: zNormPin, baseY: pt.y, baseZ: pt.z });
    }
  }

  setVisible(visible: boolean): void {
    this.root.setEnabled(visible);
  }

  public applyCustomization(sailCode: string, hullColor: string): void {
    if (sailCode !== this.currentSailCode) {
      this.currentSailCode = sailCode;
      const prevTex = this.sailTex;
      const nextTex = createDacronSailTexture(this.sceneRef, sailCode);
      this.sailMat.albedoTexture = nextTex;
      this.sailTex = nextTex;
      prevTex.dispose();
    }
    if (hullColor !== this.currentHullColor) {
      this.currentHullColor = hullColor;
      const col = Color3.FromHexString(hullColor);
      if (this.glbBoat?.clonedMaterial) {
        this.glbBoat.clonedMaterial.albedoColor = col;
      } else if (this.hullMat) {
        this.hullMat.albedoColor = hullColor === '#ffffff' ? Color3.FromHexString('#f5f7f9') : col;
      }
    }
  }

  public consumeSlamImpact(): number {
    const val = this.pendingSlamImpact;
    this.pendingSlamImpact = 0;
    return val;
  }

  public getEncounterIntensity(): number {
    return this.encounterIntensity;
  }

  public getWorldY(): number {
    return this.root.position.y;
  }

  update(state: OptimistVisualState, timeSeconds: number, dtSeconds = 1 / 60): void {
    const dt = Math.min(0.05, Math.max(0.001, dtSeconds));

    // 6-point spring-damper hydrostatic buoyancy for realistic wave momentum & inertia.
    const fwdX = Math.sin(state.heading);
    const fwdZ = -Math.cos(state.heading);
    const rightX = Math.cos(state.heading);
    const rightZ = Math.sin(state.heading);

    const hBP = sampleOceanWave(state.x + fwdX * 1.05 - rightX * 0.42, state.z + fwdZ * 1.05 - rightZ * 0.42, timeSeconds).height;
    const hBS = sampleOceanWave(state.x + fwdX * 1.05 + rightX * 0.42, state.z + fwdZ * 1.05 + rightZ * 0.42, timeSeconds).height;
    const hMP = sampleOceanWave(state.x - rightX * 0.52, state.z - rightZ * 0.52, timeSeconds).height;
    const hMS = sampleOceanWave(state.x + rightX * 0.52, state.z + rightZ * 0.52, timeSeconds).height;
    const hSP = sampleOceanWave(state.x - fwdX * 1.05 - rightX * 0.44, state.z - fwdZ * 1.05 - rightZ * 0.44, timeSeconds).height;
    const hSS = sampleOceanWave(state.x - fwdX * 1.05 + rightX * 0.44, state.z - fwdZ * 1.05 + rightZ * 0.44, timeSeconds).height;

    const hBow = (hBP + hBS) * 0.5;
    const hStern = (hSP + hSS) * 0.5;
    const hPort = (hBP + hMP + hSP) / 3;
    const hStbd = (hBS + hMS + hSS) / 3;
    const hAvg = (hBP + hBS + hMP + hMS + hSP + hSS) / 6;
    const hMax = Math.max(hBP, hBS, hMP, hMS, hSP, hSS);

    // Encounter frequency (omega_e = omega - k·v):
    // Dominant waves travel roughly toward +Z (downwind), so sailing upwind (-Z) increases encounter frequency sharply.
    const headSeaDot = -(fwdX * 0.12 + fwdZ * 0.99);
    const headSeaFactor = Math.max(0, headSeaDot);
    const speedFactorForWaves = Math.min(1.25, state.speed / 1.85);
    const targetEncounter = headSeaFactor * speedFactorForWaves;
    this.encounterIntensity += (targetEncounter - this.encounterIntensity) * Math.min(1, dt * 5.0);

    // Dynamic planing lift when approaching 70%..100% of the day's max speed.
    const planingLift = Math.min(0.08, Math.max(0, (state.speedRatio - 0.55) * 0.14));
    const targetY = hAvg * 0.55 + hMax * 0.45 - DRAFT_M + 0.045 + planingLift;

    // Stiffen spring response with encounter frequency so moving into chop tracks rapid wave faces
    // instead of low-pass filtering them out, while keeping stopped/idle motion unchanged.
    const heaveK = 78.0 + this.encounterIntensity * 58.0;
    const heaveC = 12.5 + this.encounterIntensity * 2.8;
    if (this.heaveY === null) {
      this.heaveY = targetY;
      this.heaveVel = 0;
    } else {
      const heaveAcc = (targetY - this.heaveY) * heaveK - this.heaveVel * heaveC;
      this.heaveVel += heaveAcc * dt;
      this.heaveY += this.heaveVel * dt;
    }

    const pitchTarget = Math.atan2(hBow - hStern, 2.1);
    const pitchK = 32.0 + this.encounterIntensity * 62.0;
    const pitchC = 8.0 + this.encounterIntensity * 2.2;
    const pitchAcc = (pitchTarget - this.wavePitch) * pitchK - this.pitchVel * pitchC;
    this.pitchVel += pitchAcc * dt;
    this.wavePitch += this.pitchVel * dt;

    const rollTarget = Math.atan2(hPort - hStbd, 1.0);
    const rollK = 30.0 + this.encounterIntensity * 24.0;
    const rollC = 7.8 + this.encounterIntensity * 1.6;
    const rollAcc = (rollTarget - this.waveRoll) * rollK - this.rollVel * rollC;
    this.rollVel += rollAcc * dt;
    this.waveRoll += this.rollVel * dt;

    this.root.position.set(state.x, this.heaveY, state.z);
    this.root.rotation.set(0, -state.heading, 0);

    // Keep idle sway organic when stopped, and amplify crisp pitch response when punching into head seas!
    const lowSpeedT = Math.max(0, Math.min(1, 1 - state.speedRatio / 0.35));
    const idleSwayBoost = 1.0 + lowSpeedT * lowSpeedT * 0.48;
    const headSeaPitchBoost = 1.0 + this.encounterIntensity * 0.55;

    const totalHeel = Math.max(-0.46, Math.min(0.46, state.heel * 0.78 + this.waveRoll * 0.65 * idleSwayBoost));
    const totalPitch = Math.max(-0.36, Math.min(0.36, this.wavePitch * 0.92 * Math.max(idleSwayBoost, headSeaPitchBoost)));
    this.hullGroup.rotation.set(totalPitch, 0, -totalHeel);

    // 2) Detecção de batida da proa chata (pram bow) nas ondas — calibrada para frequência de encontro real:
    this.slamCooldown = Math.max(0, this.slamCooldown - dt);
    const bowWorldX = state.x + fwdX * 1.08;
    const bowWorldZ = state.z + fwdZ * 1.08;
    const bowWaveH = sampleOceanWave(bowWorldX, bowWorldZ, timeSeconds).height;
    const bowY = this.root.position.y + Math.sin(this.wavePitch) * 1.08;
    const bowRelHeight = bowY - bowWaveH;
    const bowDropSpeed = (this.prevBowRelHeight - bowRelHeight) / Math.max(0.008, dt);
    this.prevBowRelHeight = bowRelHeight;

    if (
      this.slamCooldown <= 0 &&
      state.speed > 1.05 &&
      bowRelHeight < 0.12 &&
      bowDropSpeed > 0.38
    ) {
      const speedFactor = Math.min(1.0, (state.speed - 0.85) / 2.2);
      const dropFactor = Math.min(1.0, (bowDropSpeed - 0.30) / 1.25);
      const headBoost = 0.75 + this.encounterIntensity * 0.45;
      const impact = Math.min(1.0, speedFactor * dropFactor * headBoost);
      if (impact > 0.09) {
        this.pendingSlamImpact = Math.max(this.pendingSlamImpact, impact);
        // Subtle crisp upward pitch kick on flat-bow wave slap
        this.pitchVel += impact * 0.65;
        this.slamCooldown = 0.28;
      }
    }

    // Real Optimist tiller/rudder direction: turning starboard (+rudder) swings rudder blade to starboard (+X)
    // and tiller handle to port (-X).
    if (this.glbBoat?.rudderNode) {
      this.glbBoat.rudderNode.rotation.y = state.rudder * 0.9;
    } else if (this.rudderPivot) {
      this.rudderPivot.rotation.y = state.rudder * 0.9;
    }

    // 5-notch daggerboard vertical travel (0 = raised high out of trunk, 4 = lowered deep).
    const daggerDepth = state.daggerNotch / 4;
    this.daggerBlade.position.y = this.glbBoat
      ? 0.43 - daggerDepth * 0.48
      : 0.72 - daggerDepth * 0.54;

    // Boom & sail swing to leeward matching heel direction.
    this.boomPivot.rotation.y = state.sailAngle;

    // Masthead biruta points into live apparent wind with gentle gust shimmer.
    const birutaFlutter = Math.sin(timeSeconds * 11.5) * 0.035;
    this.birutaPivot.rotation.y = -state.awa + birutaFlutter;

    // Update curved Dacron sail vertices:
    // Tighter, flatter airfoil upwind when sheeted in; deeper, structured fuller draft downwind without collapsing silhouette.
    const pos = this.sailMesh.getVerticesData(VertexBuffer.PositionKind);
    const bellySign = state.awa >= 0 ? -1 : 1;
    const absAwa = Math.abs(state.awa);
    const downwindDraftBoost = Math.max(0, Math.min(1, (absAwa - 1.45) / 1.15)) * 0.09;
    const bellyStrength = (0.11 + state.sailEfficiency * 0.12 + downwindDraftBoost) * (1 - state.luffAmount * 0.65);
    if (pos) {
      for (let i = 0; i < this.sailBaseNorms.length; i++) {
        const info = this.sailBaseNorms[i]!;
        const dx = evalSailDeformX(
          info.zNorm,
          info.yNorm,
          info.by,
          info.bz,
          bellySign,
          bellyStrength,
          state.luffAmount,
          timeSeconds
        );
        pos[i * 3] = dx;
        pos[i * 3 + 1] = info.by;
        pos[i * 3 + 2] = info.bz;
      }
      this.sailMesh.updateVerticesData(VertexBuffer.PositionKind, pos);
      this.sailMesh.createNormals(true);
    }

    // Update 6-segment pinned telltale ribbons: inner = windward side, outer = leeward side (flips cleanly on tack!).
    const windwardSide = state.awa >= 0 ? 1 : -1;
    for (let idx = 0; idx < this.telltales.length; idx++) {
      const tt = this.telltales[idx]!;
      const ttState = tt.side === 'inner' ? state.telltaleInner : state.telltaleOuter;
      const sideSign = tt.side === 'inner' ? windwardSide : -windwardSide;
      const ribbonPos = tt.mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!ribbonPos) continue;

      const minClearance = 0.024;
      const pinX =
        evalSailDeformX(
          tt.zNorm,
          tt.yNorm,
          tt.baseY,
          tt.baseZ,
          bellySign,
          bellyStrength,
          state.luffAmount,
          timeSeconds
        ) +
        sideSign * minClearance;

      for (let s = 0; s <= TT_SEGMENTS; s++) {
        const frac = s / TT_SEGMENTS; // 0 = pinned on sail, 1 = free trailing tip
        const bend = frac * frac;
        const z = tt.baseZ + frac * TT_LENGTH;
        const zNormSample = Math.min(1, tt.zNorm + (frac * TT_LENGTH) / SAIL_WIDTH);
        const rawSailX = evalSailDeformX(
          zNormSample,
          tt.yNorm,
          tt.baseY,
          z,
          bellySign,
          bellyStrength,
          state.luffAmount,
          timeSeconds
        );
        const safeSailX = rawSailX + sideSign * minClearance;

        let x = frac === 0 ? pinX : safeSailX;
        let y = tt.baseY;

        if (ttState === 'streaming') {
          x += sideSign * (0.008 + Math.abs(Math.sin(timeSeconds * 14 - frac * 4.5 + idx)) * 0.008) * bend;
          y += Math.cos(timeSeconds * 11 - frac * 3.8 + idx) * 0.006 * bend;
        } else if (ttState === 'luffing') {
          x += sideSign * (0.045 + Math.abs(Math.sin(timeSeconds * 26 - frac * 5.5 + idx * 1.9)) * 0.065) * bend;
          y += (0.11 + Math.cos(timeSeconds * 22 - frac * 4.8 + idx) * 0.055) * bend;
        } else {
          x += sideSign * (0.032 + Math.abs(Math.sin(timeSeconds * 12 - frac * 3.5 + idx)) * 0.035) * bend;
          y += (-0.15 + Math.sin(timeSeconds * 10 - frac * 3.0 + idx) * 0.030) * bend;
        }

        // Hard clamp so telltales NEVER cross through the sail surface to the opposite side!
        if (sideSign < 0) {
          x = Math.min(x, safeSailX);
        } else {
          x = Math.max(x, safeSailX);
        }

        const vTop = s * 2 * 3;
        const vBot = (s * 2 + 1) * 3;
        ribbonPos[vTop] = x;
        ribbonPos[vTop + 1] = y + TT_HALF_W;
        ribbonPos[vTop + 2] = z;

        ribbonPos[vBot] = x;
        ribbonPos[vBot + 1] = y - TT_HALF_W;
        ribbonPos[vBot + 2] = z;
      }

      tt.mesh.updateVerticesData(VertexBuffer.PositionKind, ribbonPos);
    }

    if (this.glbBoat?.clonedMaterial) {
      const mat = this.glbBoat.clonedMaterial;
      if (state.ghost) {
        if (mat.transparencyMode !== PBRMaterial.PBRMATERIAL_ALPHABLEND) {
          mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
          mat.alpha = 0.46;
        }
      } else if (mat.transparencyMode !== PBRMaterial.PBRMATERIAL_OPAQUE) {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        mat.alpha = 1.0;
      }
    } else if (this.hullMat) {
      this.hullMat.transparencyMode = state.ghost ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE;
      this.hullMat.alpha = state.ghost ? 0.46 : 1.0;
    }
    this.sailMat.transparencyMode = state.ghost ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE;
    this.sailMat.alpha = state.ghost ? 0.42 : 1.0;
  }

  dispose(): void {
    if (this.glbBoat) {
      // Descarta apenas o material clonado SEM descartar as texturas compartilhadas do AssetContainer!
      this.glbBoat.clonedMaterial?.dispose(false, false);
      this.glbBoat.entries.dispose();
      this.glbBoat.wrapper.dispose(false, false);
      this.glbBoat = null;
    }
    for (let i = 0; i < this.ownedMaterials.length; i++) {
      this.ownedMaterials[i]?.dispose(false, false);
    }
    this.ownedMaterials.length = 0;
    for (let i = 0; i < this.ownedTextures.length; i++) {
      this.ownedTextures[i]?.dispose();
    }
    this.ownedTextures.length = 0;
    this.sailTex.dispose();
    this.root.dispose(false, false);
  }
}
