import {
  Color3,
  Color4,
  DirectionalLight,
  Effect,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Scene,
  ShaderMaterial,
  StandardMaterial,
  Vector2,
  Vector3,
  VertexBuffer
} from '@babylonjs/core';

const OCEAN_VERT = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  uniform mat4 world;
  uniform mat4 worldViewProjection;
  uniform float uTime;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vFoam;
  varying float vWaveHeight;

  struct Wave {
    vec2 dir;
    float amp;
    float wl;
    float spd;
  };

  void main() {
    vec4 wp = world * vec4(position, 1.0);
    vec2 p = wp.xz;

    Wave waves[4];
    waves[0] = Wave(vec2(0.28, 0.96), 0.19, 30.0, 1.04);
    waves[1] = Wave(vec2(-0.45, 0.89), 0.12, 19.0, 1.16);
    waves[2] = Wave(vec2(0.72, 0.69), 0.065, 11.5, 1.30);
    waves[3] = Wave(vec2(-0.82, 0.57), 0.035, 6.8, 1.48);

    float height = 0.0;
    float dHx = 0.0;
    float dHz = 0.0;
    float crest = 0.0;

    for (int i = 0; i < 4; i++) {
      float k = 6.2831853 / waves[i].wl;
      float c = sqrt(9.81 / k) * waves[i].spd;
      float phase = k * (dot(waves[i].dir, p) - c * uTime);
      float s = sin(phase);
      float co = cos(phase);
      height += waves[i].amp * s;
      float d = waves[i].amp * k * co;
      dHx += d * waves[i].dir.x;
      dHz += d * waves[i].dir.y;
      crest += max(0.0, s) * waves[i].amp;
    }

    vec3 displaced = vec3(position.x, position.y + height, position.z);
    vWorldPos = (world * vec4(displaced, 1.0)).xyz;
    vNormal = normalize(vec3(-dHx, 1.0, -dHz));
    vFoam = smoothstep(0.24, 0.42, crest);
    vWaveHeight = height;

    gl_Position = worldViewProjection * vec4(displaced, 1.0);
  }
`;

// GTA IV / Ninja Fluids inspired ocean: transparent shallow turquoise, deep Atlantic navy,
// crisp multi-octave capillary reflections, live Kelvin V-wake & foaming stern wash.
const OCEAN_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyZenith;
  uniform vec3 uHorizonColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec2 uBoatPos;
  uniform vec2 uBoatFwd;
  uniform float uBoatSpeed;
  uniform float uSpeedRatio;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vFoam;
  varying float vWaveHeight;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  vec3 multiOctaveNormal(vec2 p, float t) {
    float e = 0.09;
    vec2 p1 = p * 0.38 + vec2(t * 0.30, t * 0.52);
    vec2 p2 = p * 0.95 + vec2(-t * 0.58, t * 0.36);
    vec2 p3 = p * 2.35 + vec2(t * 0.85, -t * 0.65);
    vec2 p4 = p * 5.20 + vec2(-t * 1.20, t * 0.95);

    float h0 = noise(p1) * 0.44 + noise(p2) * 0.28 + noise(p3) * 0.17 + noise(p4) * 0.11;
    float hx = noise(p1 + vec2(e, 0.0)) * 0.44 + noise(p2 + vec2(e, 0.0)) * 0.28 + noise(p3 + vec2(e, 0.0)) * 0.17 + noise(p4 + vec2(e, 0.0)) * 0.11;
    float hz = noise(p1 + vec2(0.0, e)) * 0.44 + noise(p2 + vec2(0.0, e)) * 0.28 + noise(p3 + vec2(0.0, e)) * 0.17 + noise(p4 + vec2(0.0, e)) * 0.11;

    return normalize(vec3((h0 - hx) * 2.2, 1.0, (h0 - hz) * 2.2));
  }

  void main() {
    vec3 viewVec = uCameraPos - vWorldPos;
    float dist = length(viewVec);
    vec3 V = viewVec / max(dist, 0.001);

    float detailFade = 1.0 - smoothstep(35.0, 420.0, dist);
    vec3 rN = multiOctaveNormal(vWorldPos.xz, uTime);
    vec3 N = normalize(mix(vNormal, normalize(vNormal + vec3(rN.x, 0.0, rN.z) * 0.52), detailFade));

    // Live Kelvin V-wake & churning stern foam driven by % of day's max speed (uSpeedRatio)!
    vec2 rel = vWorldPos.xz - uBoatPos;
    vec2 boatRight = vec2(-uBoatFwd.y, uBoatFwd.x);
    float along = dot(rel, uBoatFwd); // > 0 ahead of bow, < 0 behind stern
    float across = abs(dot(rel, boatRight));
    float speedFactor = clamp(uSpeedRatio * 1.12, 0.0, 1.35) * smoothstep(0.25, 1.4, uBoatSpeed);

    float wakeFoam = 0.0;
    float wakeLen = 12.0 + 30.0 * clamp(uSpeedRatio, 0.0, 1.2);
    if (along < 1.9 && along > -wakeLen && speedFactor > 0.02) {
      float aftDist = max(0.0, 1.4 - along);
      float coneEdge = 0.54 + aftDist * 0.34;
      float edgeBand = exp(-pow((across - coneEdge) / (0.36 + aftDist * 0.045), 2.0));
      float centerWash = exp(-pow(across / (0.56 + aftDist * 0.065), 2.0)) * exp(-aftDist * (0.12 - 0.045 * clamp(uSpeedRatio, 0.0, 1.0)));
      float wakeFade = exp(-aftDist * (0.11 - 0.045 * clamp(uSpeedRatio, 0.0, 1.0))) * smoothstep(0.0, 0.55, aftDist);

      float rippleWave = sin(aftDist * 4.8 - uTime * (6.0 + uBoatSpeed * 1.6) + across * 3.0);
      N = normalize(N + vec3(boatRight.x, 0.0, boatRight.y) * rippleWave * edgeBand * wakeFade * 0.28 * speedFactor);

      float foamTex = fbm(vWorldPos.xz * 1.9 - uBoatFwd * uTime * (0.8 + uBoatSpeed * 0.45));
      float rawWake = (edgeBand * 0.90 + centerWash * 1.25) * wakeFade * speedFactor;
      wakeFoam = smoothstep(0.20, 0.66, rawWake * (0.65 + foamTex * 0.95));

      // Crisp bow wave white collar right around the front chine when locked into high trim efficiency.
      float bowRing = exp(-pow(length(rel - uBoatFwd * 0.95) - 0.66, 2.0) * 6.0) * speedFactor;
      wakeFoam = max(wakeFoam, bowRing * smoothstep(0.18, 0.76, foamTex) * 1.05);
    }

    // Physical Fresnel (water IOR 1.333 -> F0 = 0.02).
    float NdotV = max(dot(N, V), 0.001);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 4.6);

    // Rich deep cobalt-navy Mediterranean water body + subtle subsurface sapphire-teal scatter.
    float sss = pow(max(dot(V, -uSunDir + N * 0.55), 0.0), 2.8) * (0.45 + 0.55 * vFoam);
    float crestLight = smoothstep(-0.22, 0.34, vWaveHeight);
    vec3 refractedBody = mix(uDeepColor, uShallowColor, clamp(crestLight * 0.65 + sss * 0.55, 0.0, 1.0));
    refractedBody += vec3(0.03, 0.22, 0.34) * sss * 0.85;

    // Glossy sky & golden-hour solar reflection across faceted wind ripples.
    vec3 R = reflect(-V, N);
    float reflElev = clamp(R.y, 0.0, 1.0);
    vec3 skyRefl = mix(uHorizonColor, uSkyZenith, pow(reflElev, 0.52));
    float cloudRefl = fbm(R.xz / (reflElev + 0.22) * 0.65 + vec2(uTime * 0.012, 0.0));
    skyRefl = mix(skyRefl, skyRefl * 1.15 + vec3(0.08, 0.07, 0.05), smoothstep(0.46, 0.76, cloudRefl) * 0.38);

    vec3 color = mix(refractedBody, skyRefl, clamp(fresnel * 0.92, 0.05, 0.94));

    // Warm peach/amber golden-hour solar highlight path dancing on ripples.
    vec3 H = normalize(uSunDir + V);
    float NdotH = max(dot(N, H), 0.0);
    float specPinpoint = pow(NdotH, 480.0) * 4.6;
    float specBroad = pow(NdotH, 34.0) * 0.42;
    color += uSunColor * (specPinpoint + specBroad);

    // Natural lacy whitecap foam + wind streaks on ocean surface.
    float foamLace = fbm(vWorldPos.xz * 1.35 + vec2(uTime * 0.18, -uTime * 0.14));
    float crestFoam = smoothstep(0.46, 0.78, vFoam * foamLace * 1.55) * detailFade * 0.65;
    float totalFoam = clamp(max(crestFoam, wakeFoam), 0.0, 0.95);
    vec3 foamColor = mix(vec3(0.84, 0.92, 0.95), vec3(0.98, 0.99, 1.0), NdotH * 0.5 + 0.5);
    color = mix(color, foamColor, totalFoam);

    // Distance atmospheric horizon fog.
    float fogFactor = 1.0 - exp(-pow(dist * 0.00076, 1.75));
    color = mix(color, uHorizonColor, clamp(fogFactor, 0.0, 0.96));

    // True optical transparency at steep looking-down angles (reveals keel, rudder, daggerboard & seabed!),
    // becoming fully opaque at grazing Fresnel angles, foam, and distance.
    float baseAlpha = mix(0.76, 0.99, clamp(fresnel * 1.35 + totalFoam + smoothstep(14.0, 65.0, dist), 0.0, 1.0));
    gl_FragColor = vec4(color, baseAlpha);
  }
`;

const SKY_VERT = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  uniform mat4 worldViewProjection;
  varying vec3 vDir;

  void main() {
    vDir = normalize(position);
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform float uTime;
  varying vec3 vDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uZenithColor, pow(h, 0.52));

    // Volumetric-style multi-layer coastal cumulus clouds with sunlit tops and cool undersides.
    if (d.y > 0.025) {
      vec2 baseUv = d.xz / (d.y + 0.16);
      float cLow = fbm(baseUv * 0.95 + vec2(uTime * 0.006, uTime * 0.003));
      float cHigh = fbm(baseUv * 1.45 + vec2(uTime * 0.011, -uTime * 0.004) + vec2(3.1, 1.7));
      float cLit = fbm(baseUv * 0.95 + uSunDir.xz * 0.07 + vec2(uTime * 0.006, uTime * 0.003));
      float density = smoothstep(0.46, 0.76, cLow * 0.68 + cHigh * 0.32) * smoothstep(0.025, 0.20, d.y);
      float selfShadow = clamp((cLow - cLit) * 2.2 + 0.62, 0.25, 1.0);
      vec3 cloudColor = mix(vec3(0.72, 0.80, 0.88), vec3(1.0, 0.99, 0.96), selfShadow);
      col = mix(col, cloudColor, density * 0.68);
    }

    // Soft coastal atmospheric haze belt right above horizon ("seeing the air").
    float haze = exp(-max(d.y, 0.0) * 14.0);
    col = mix(col, uHorizonColor * 1.04, haze * 0.55);

    float sunAmt = max(dot(d, uSunDir), 0.0);
    col += uSunColor * pow(sunAmt, 12.0) * 0.22;
    col += uSunColor * pow(sunAmt, 180.0) * 0.85;
    col += vec3(1.5, 1.44, 1.32) * smoothstep(0.9992, 0.99985, sunAmt);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface OceanEnvironment {
  sunLight: DirectionalLight;
  update: (
    timeSeconds: number,
    focusX: number,
    focusZ: number,
    cameraPos: Vector3,
    boatPosX: number,
    boatPosZ: number,
    boatHeading: number,
    boatSpeed: number,
    speedRatio: number
  ) => void;
  dispose: () => void;
}

function createConcentratedOceanMesh(scene: Scene): Mesh {
  const subs = 180;
  const mesh = MeshBuilder.CreateGround('ocean', { width: 2, height: 2, subdivisions: subs, updatable: true }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    const warp = (v: number): number => {
      const s = Math.sign(v);
      const a = Math.abs(v);
      return s * (a * 55 + a * a * a * 1145);
    };
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = warp(pos[i] ?? 0);
      pos[i + 2] = warp(pos[i + 2] ?? 0);
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.refreshBoundingInfo();
  }
  mesh.renderingGroupId = 2;
  return mesh;
}

export function createOceanEnvironment(scene: Scene): OceanEnvironment {
  Effect.ShadersStore['sailorOceanVertexShader'] = OCEAN_VERT;
  Effect.ShadersStore['sailorOceanFragmentShader'] = OCEAN_FRAG;
  Effect.ShadersStore['sailorSkyVertexShader'] = SKY_VERT;
  Effect.ShadersStore['sailorSkyFragmentShader'] = SKY_FRAG;

  scene.clearColor = new Color4(0.84, 0.82, 0.78, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.00052;
  scene.fogColor = new Color3(0.88, 0.83, 0.77);

  // Low-angle Mediterranean golden-hour sunlight (warm peach-gold rim light + deep cobalt sky).
  const sunDir = new Vector3(0.46, 0.30, -0.83).normalize();

  const skyDome = MeshBuilder.CreateSphere('skyDome', { diameter: 5200, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const skyMat = new ShaderMaterial(
    'skyMat',
    scene,
    { vertex: 'sailorSky', fragment: 'sailorSky' },
    {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'uSunDir', 'uZenithColor', 'uHorizonColor', 'uSunColor', 'uTime']
    }
  );
  skyMat.setVector3('uSunDir', sunDir);
  skyMat.setColor3('uZenithColor', new Color3(0.14, 0.36, 0.68));
  skyMat.setColor3('uHorizonColor', new Color3(0.91, 0.83, 0.74));
  skyMat.setColor3('uSunColor', new Color3(1.0, 0.87, 0.68));
  skyMat.setFloat('uTime', 0);
  skyMat.backFaceCulling = false;
  skyMat.disableDepthWrite = true;
  skyDome.material = skyMat;
  skyDome.infiniteDistance = true;
  skyDome.renderingGroupId = 0;

  // Underwater deep sandy-teal seabed visible through transparent near-hull water!
  const seabed = MeshBuilder.CreateGround('seabed', { width: 2600, height: 2600, subdivisions: 4 }, scene);
  seabed.position.y = -7.5;
  const seabedMat = new StandardMaterial('seabedMat', scene);
  seabedMat.diffuseColor = new Color3(0.08, 0.24, 0.28);
  seabedMat.specularColor = new Color3(0.0, 0.0, 0.0);
  seabed.material = seabedMat;
  seabed.renderingGroupId = 0;

  const hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 0.90;
  hemiLight.diffuse = new Color3(0.76, 0.86, 0.98);
  hemiLight.groundColor = new Color3(0.06, 0.18, 0.32);

  const sunLight = new DirectionalLight('sunLight', sunDir.scale(-1), scene);
  sunLight.position = sunDir.scale(220);
  sunLight.intensity = 2.65;
  sunLight.diffuse = new Color3(1.0, 0.91, 0.78);

  const oceanMesh = createConcentratedOceanMesh(scene);
  const oceanMat = new ShaderMaterial(
    'oceanMat',
    scene,
    { vertex: 'sailorOcean', fragment: 'sailorOcean' },
    {
      attributes: ['position'],
      uniforms: [
        'world',
        'worldViewProjection',
        'uTime',
        'uCameraPos',
        'uSunDir',
        'uSunColor',
        'uSkyZenith',
        'uHorizonColor',
        'uDeepColor',
        'uShallowColor',
        'uBoatPos',
        'uBoatFwd',
        'uBoatSpeed',
        'uSpeedRatio'
      ],
      needAlphaBlending: true
    }
  );
  oceanMat.setFloat('uTime', 0);
  oceanMat.setVector3('uCameraPos', new Vector3(0, 3, 28));
  oceanMat.setVector3('uSunDir', sunDir);
  oceanMat.setColor3('uSunColor', new Color3(1.0, 0.86, 0.66));
  oceanMat.setColor3('uSkyZenith', new Color3(0.16, 0.40, 0.72));
  oceanMat.setColor3('uHorizonColor', new Color3(0.90, 0.82, 0.74));
  oceanMat.setColor3('uDeepColor', new Color3(0.02, 0.10, 0.22));
  oceanMat.setColor3('uShallowColor', new Color3(0.05, 0.22, 0.38));
  oceanMat.setVector2('uBoatPos', new Vector2(0, 22));
  oceanMat.setVector2('uBoatFwd', new Vector2(0, -1));
  oceanMat.setFloat('uBoatSpeed', 0);
  oceanMat.setFloat('uSpeedRatio', 0);
  oceanMesh.material = oceanMat;

  const hills = createCoastalHills(scene);
  const instancedTrees = createInstancedCoastalTrees(scene);

  return {
    sunLight,
    update(timeSeconds, focusX, focusZ, cameraPos, boatPosX, boatPosZ, boatHeading, boatSpeed, speedRatio) {
      skyMat.setFloat('uTime', timeSeconds);
      oceanMat.setFloat('uTime', timeSeconds);
      oceanMat.setVector3('uCameraPos', cameraPos);
      oceanMat.setVector2('uBoatPos', new Vector2(boatPosX, boatPosZ));
      oceanMat.setVector2('uBoatFwd', new Vector2(Math.sin(boatHeading), -Math.cos(boatHeading)));
      oceanMat.setFloat('uBoatSpeed', boatSpeed);
      oceanMat.setFloat('uSpeedRatio', speedRatio);
      oceanMesh.position.x = focusX;
      oceanMesh.position.z = focusZ;
      seabed.position.x = focusX;
      seabed.position.z = focusZ;
    },
    dispose() {
      oceanMesh.dispose();
      oceanMat.dispose();
      seabed.dispose();
      seabedMat.dispose();
      skyDome.dispose();
      skyMat.dispose();
      instancedTrees.dispose();
      for (const h of hills) h.dispose();
    }
  };
}

// Single-draw-call ThinInstanced coastal pine/shrub canopy across all headlands (NotSlopexe Ep. 7).
function createInstancedCoastalTrees(scene: Scene): Mesh {
  const treeBase = MeshBuilder.CreateCylinder(
    'coastalTreeProto',
    { diameterTop: 0.4, diameterBottom: 7.5, height: 15, tessellation: 6 },
    scene
  );
  const treeMat = new StandardMaterial('coastalTreeMat', scene);
  treeMat.diffuseColor = new Color3(0.18, 0.28, 0.19);
  treeMat.specularColor = new Color3(0.02, 0.02, 0.02);
  treeBase.material = treeMat;
  treeBase.renderingGroupId = 0;

  const configs = [
    { x: -780, z: -980, rx: 460, rz: 240, h: 118, seed: 1.2 },
    { x: 180, z: -1160, rx: 540, rz: 260, h: 145, seed: 2.7 },
    { x: 960, z: -720, rx: 420, rz: 280, h: 108, seed: 4.1 },
    { x: 1120, z: 240, rx: 320, rz: 460, h: 86, seed: 5.5 },
    { x: -1020, z: -120, rx: 310, rz: 440, h: 94, seed: 6.8 }
  ];

  const matrices: number[] = [];
  for (const cfg of configs) {
    for (let i = 0; i < 220; i++) {
      const a = i * 2.39996 + cfg.seed;
      const r = Math.sqrt((i + 0.5) / 220) * 0.84;
      const lx = Math.cos(a) * r;
      const lz = Math.sin(a) * r;
      const mask = Math.max(0, 1 - (lx * lx + lz * lz));
      const ridge =
        0.55 +
        0.28 * Math.sin(lx * 3.8 + cfg.seed) * Math.cos(lz * 2.9 - cfg.seed) +
        0.17 * Math.cos(lx * 7.4 - lz * 6.1 + cfg.seed * 2);
      const y = Math.pow(mask, 1.45) * cfg.h * Math.max(0.2, ridge) - 4.5;
      if (y < 4 || y > cfg.h * 0.68) continue;

      const wx = cfg.x + lx * cfg.rx;
      const wz = cfg.z + lz * cfg.rz;
      const sc = 0.75 + ((i * 17) % 10) * 0.08;
      // 4x4 column-major scale + translation matrix for ThinInstance buffer.
      matrices.push(
        sc, 0, 0, 0,
        0, sc * 1.15, 0, 0,
        0, 0, sc, 0,
        wx, y + 6.5 * sc, wz, 1
      );
    }
  }

  treeBase.thinInstanceSetBuffer('matrix', new Float32Array(matrices), 16, true);
  return treeBase;
}

function createCoastalHills(scene: Scene): Mesh[] {
  const meshes: Mesh[] = [];
  const configs = [
    { x: -780, z: -980, rx: 460, rz: 240, h: 118, seed: 1.2 },
    { x: 180, z: -1160, rx: 540, rz: 260, h: 145, seed: 2.7 },
    { x: 960, z: -720, rx: 420, rz: 280, h: 108, seed: 4.1 },
    { x: 1120, z: 240, rx: 320, rz: 460, h: 86, seed: 5.5 },
    { x: -1020, z: -120, rx: 310, rz: 440, h: 94, seed: 6.8 }
  ];

  const hillMat = new StandardMaterial('coastHillMat', scene);
  hillMat.specularColor = new Color3(0.05, 0.05, 0.05);

  const cSand = new Color3(0.66, 0.61, 0.50);
  const cGrass = new Color3(0.31, 0.39, 0.29);
  const cRock = new Color3(0.38, 0.40, 0.38);
  const cPeak = new Color3(0.46, 0.48, 0.44);

  for (let idx = 0; idx < configs.length; idx++) {
    const cfg = configs[idx]!;
    const mesh = MeshBuilder.CreateGround(
      `coastHill_${idx}`,
      { width: cfg.rx * 2, height: cfg.rz * 2, subdivisions: 28, updatable: true },
      scene
    );
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (positions) {
      const colors = new Float32Array((positions.length / 3) * 4);
      const col = new Color3();
      for (let i = 0; i < positions.length; i += 3) {
        const lx = (positions[i] ?? 0) / cfg.rx;
        const lz = (positions[i + 2] ?? 0) / cfg.rz;
        const r2 = lx * lx + lz * lz;
        const mask = Math.max(0, 1 - r2);
        const ridge =
          0.55 +
          0.28 * Math.sin(lx * 3.8 + cfg.seed) * Math.cos(lz * 2.9 - cfg.seed) +
          0.17 * Math.cos(lx * 7.4 - lz * 6.1 + cfg.seed * 2);
        const y = Math.pow(mask, 1.45) * cfg.h * Math.max(0.2, ridge) - 4.5;
        positions[i + 1] = y;

        if (y < 3) {
          col.copyFrom(cSand);
        } else if (y < cfg.h * 0.42) {
          Color3.LerpToRef(cGrass, cRock, (y - 3) / (cfg.h * 0.42), col);
        } else {
          Color3.LerpToRef(cRock, cPeak, Math.min(1, (y - cfg.h * 0.42) / (cfg.h * 0.45)), col);
        }
        const ci = (i / 3) * 4;
        colors[ci] = col.r;
        colors[ci + 1] = col.g;
        colors[ci + 2] = col.b;
        colors[ci + 3] = 1.0;
      }
      mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
      mesh.setVerticesData(VertexBuffer.ColorKind, colors);
      mesh.createNormals(true);
    }
    mesh.material = hillMat;
    mesh.position.set(cfg.x, 0, cfg.z);
    mesh.renderingGroupId = 0;
    meshes.push(mesh);
  }

  return meshes;
}
