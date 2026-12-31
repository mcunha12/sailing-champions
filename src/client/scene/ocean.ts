import {
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  DynamicTexture,
  Effect,
  Engine,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  RawCubeTexture,
  Scene,
  ShaderMaterial,
  StandardMaterial,
  Vector2,
  Vector3,
  Vector4,
  VertexBuffer
} from '@babylonjs/core';
import { COURSE_BUOYS } from '../../shared/course.ts';

const OCEAN_VERT = /* glsl */ `
  precision highp float;

  attribute vec3 position;

  uniform mat4 world;
  uniform mat4 worldViewProjection;
  uniform float uTime;
  uniform vec3 uCameraPos;

  uniform sampler2D uWakeTex;
  uniform vec2 uWakeOrigin;
  uniform float uWakeSize;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWaveHeight;
  varying float vCrestSharp;
  varying float vWakeDisp;
  varying vec2 vWakeUv;

  // 4 ondas EXATAMENTE sincronizadas em altura e velocidade de fase com OCEAN_WAVES (src/shared/waves.ts)
  // + pinçamento horizontal visual sutil (estilo Gerstner / Sea of Thieves) para cristas esculpidas
  void evalOceanWaves(
    vec2 xz,
    float t,
    out float h,
    out vec2 pinchXZ,
    out vec2 slope,
    out float crestSharp
  ) {
    h = 0.0;
    pinchXZ = vec2(0.0);
    slope = vec2(0.0);
    crestSharp = 0.0;

    // Wave 1: dir=(0.28, 0.96), amp=0.19, wl=30.0, speed=1.04
    {
      vec2 d = vec2(0.28, 0.96);
      float k = 6.283185307 / 30.0;
      float omega = sqrt(9.81 * k) * 1.04;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.19 * s;
      pinchXZ -= d * (0.22 * c);
      slope += d * (0.19 * k * c * (1.0 + max(0.0, s) * 0.45));
      crestSharp += pow(max(0.0, s), 1.6) * 0.46;
    }
    // Wave 2: dir=(-0.45, 0.89), amp=0.12, wl=19.0, speed=1.16
    {
      vec2 d = vec2(-0.45, 0.89);
      float k = 6.283185307 / 19.0;
      float omega = sqrt(9.81 * k) * 1.16;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.12 * s;
      pinchXZ -= d * (0.15 * c);
      slope += d * (0.12 * k * c * (1.0 + max(0.0, s) * 0.45));
      crestSharp += pow(max(0.0, s), 1.6) * 0.34;
    }
    // Wave 3: dir=(0.72, 0.69), amp=0.065, wl=11.5, speed=1.30
    {
      vec2 d = vec2(0.72, 0.69);
      float k = 6.283185307 / 11.5;
      float omega = sqrt(9.81 * k) * 1.30;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.065 * s;
      pinchXZ -= d * (0.09 * c);
      slope += d * (0.065 * k * c * (1.0 + max(0.0, s) * 0.4));
      crestSharp += pow(max(0.0, s), 1.5) * 0.22;
    }
    // Wave 4: dir=(-0.82, 0.57), amp=0.035, wl=6.8, speed=1.48
    {
      vec2 d = vec2(-0.82, 0.57);
      float k = 6.283185307 / 6.8;
      float omega = sqrt(9.81 * k) * 1.48;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.035 * s;
      pinchXZ -= d * (0.05 * c);
      slope += d * (0.035 * k * c);
      crestSharp += pow(max(0.0, s), 1.4) * 0.16;
    }
  }

  void main() {
    vec4 wp = world * vec4(position, 1.0);
    float distToCam = length(wp.xz - uCameraPos.xz);

    float h;
    vec2 pinchXZ;
    vec2 slope;
    float crestSharp;
    evalOceanWaves(wp.xz, uTime, h, pinchXZ, slope, crestSharp);

    // Detalhe de ondas curtas cruzadas apenas perto (dá relevo Sea of Thieves sem afetar flutuação)
    float nearFade = 1.0 - smoothstep(32.0, 160.0, distToCam);
    if (nearFade > 0.01) {
      vec2 d5 = vec2(0.55, -0.83);
      float k5 = 6.283185307 / 4.2;
      float p5 = dot(d5, wp.xz) * k5 - uTime * 2.1;
      h += 0.022 * nearFade * sin(p5);
      slope += d5 * (0.022 * nearFade * k5 * cos(p5));

      vec2 d6 = vec2(-0.91, -0.41);
      float k6 = 6.283185307 / 2.7;
      float p6 = dot(d6, wp.xz) * k6 - uTime * 2.75;
      h += 0.012 * nearFade * sin(p6);
      slope += d6 * (0.012 * nearFade * k6 * cos(p6));
    }

    // Reação 3D da água ao casco (proa empurrando crista / cava atrás da popa)
    // Amostragem fora de controle de fluxo não-uniforme para 100% compatibilidade WebGPU/WGSL.
    vec2 wakeUv = (wp.xz - uWakeOrigin) / uWakeSize;
    vec4 wakeSample = texture2D(uWakeTex, clamp(wakeUv, 0.0, 1.0));
    vec2 edge = smoothstep(0.0, 0.08, wakeUv) * smoothstep(1.0, 0.92, wakeUv);
    float mask = edge.x * edge.y;
    float wakeDisp = (wakeSample.g - 0.5) * 0.46 * mask;
    h += wakeDisp;

    // Atenua pinçamento horizontal muito longe para manter horizonte perfeitamente reto
    float pinchFade = 1.0 - smoothstep(120.0, 500.0, distToCam);
    vec3 displacedLocal = vec3(
      position.x + pinchXZ.x * pinchFade,
      position.y + h,
      position.z + pinchXZ.y * pinchFade
    );

    wp.x += pinchXZ.x * pinchFade;
    wp.y += h;
    wp.z += pinchXZ.y * pinchFade;

    vWorldPos = wp.xyz;
    vNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
    vWaveHeight = h;
    vCrestSharp = clamp(crestSharp, 0.0, 1.25);
    vWakeDisp = wakeDisp;
    vWakeUv = wakeUv;

    gl_Position = worldViewProjection * vec4(displacedLocal, 1.0);
  }
`;

const OCEAN_FRAG = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWaveHeight;
  varying float vCrestSharp;
  varying float vWakeDisp;
  varying vec2 vWakeUv;

  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uHorizonColor;
  uniform vec2 uWindDir;

  uniform sampler2D uWakeTex;
  uniform vec2 uWakeOrigin;
  uniform float uWakeSize;

  uniform vec3 uBoatPos;
  uniform vec2 uBoatFwd;
  uniform float uBoatSpeed;

  uniform vec4 uBuoy0;
  uniform vec4 uBuoy1;
  uniform vec4 uBuoy2;
  uniform vec4 uBuoy3;
  uniform vec4 uBuoy4;
  uniform vec4 uBuoy5;
  uniform vec4 uBuoy6;
  uniform vec4 uBuoy7;
  uniform float uBuoyCount;

  void accumulateBuoy(vec4 b, vec2 wpXZ, float t, inout float buoyFoam, inout vec2 buoySlope) {
    vec2 diff = wpXZ - b.xy;
    float d = length(diff);
    float r = max(0.35, b.z);
    if (d < r + 4.8) {
      float edgeDist = max(0.0, d - r * 0.84);
      float collar = exp(-edgeDist * 2.0);
      float ringWave = sin(edgeDist * 5.8 - t * 3.8 + b.w);
      float ringMask = exp(-edgeDist * 0.80) * smoothstep(0.0, 0.28, edgeDist);
      buoyFoam += collar * 0.92 + max(0.0, ringWave) * ringMask * 0.48;

      vec2 radialDir = diff / max(d, 0.001);
      buoySlope += radialDir * cos(edgeDist * 5.8 - t * 3.8 + b.w) * ringMask * 0.22;
    }
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 m = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = m * p * 2.05 + vec2(5.2, 1.3);
      a *= 0.5;
    }
    return v;
  }

  // Espuma orgânica rendada (teia de veios e bolhas estilo Sea of Thieves)
  float lacyFoamPattern(vec2 xz, float t) {
    vec2 flow = uWindDir * t * 0.22;
    float n1 = fbm3(xz * 0.95 - flow);
    float n2 = fbm3(xz * 1.95 + vec2(t * 0.16, -t * 0.12) + vec2(n1 * 1.4, -n1 * 1.1));
    float web = 1.0 - abs(n2 * 2.0 - 1.0);
    web = pow(clamp(web, 0.0, 1.0), 2.2);
    float fine = noise2(xz * 4.6 + vec2(-t * 0.35, t * 0.28));
    return clamp(web * 0.58 + n1 * 0.26 + fine * 0.24, 0.0, 1.0);
  }

  // 4 camadas de micro-ondulações cruzadas para gerar facetas e glitter solar de diamante
  vec2 microRippleSlope(vec2 xz, float t, float detailFade, out float sparkleNoise) {
    if (detailFade <= 0.005) {
      sparkleNoise = 0.0;
      return vec2(0.0);
    }
    vec2 w = normalize(uWindDir + vec2(0.0001));
    vec2 wPerp = vec2(-w.y, w.x);

    vec2 uv1 = xz * 0.52 + w * t * 0.54;
    vec2 uv2 = xz * 1.24 - w * t * 0.38 + wPerp * t * 0.32;
    vec2 uv3 = xz * 2.65 + wPerp * t * 0.68 - w * t * 0.22;
    vec2 uv4 = xz * 5.20 - wPerp * t * 0.85 + w * t * 0.45;

    float e = 0.085;
    float h1x = noise2(uv1 + vec2(e, 0.0)) - noise2(uv1 - vec2(e, 0.0));
    float h1z = noise2(uv1 + vec2(0.0, e)) - noise2(uv1 - vec2(0.0, e));

    float h2x = noise2(uv2 + vec2(e, 0.0)) - noise2(uv2 - vec2(e, 0.0));
    float h2z = noise2(uv2 + vec2(0.0, e)) - noise2(uv2 - vec2(0.0, e));

    float h3x = noise2(uv3 + vec2(e, 0.0)) - noise2(uv3 - vec2(e, 0.0));
    float h3z = noise2(uv3 + vec2(0.0, e)) - noise2(uv3 - vec2(0.0, e));

    float s1 = noise2(uv4);
    float s2 = noise2(uv3 * 1.35 + vec2(7.3, -4.1));
    sparkleNoise = s1 * s2;

    vec2 slope = vec2(h1x, h1z) * 0.34 + vec2(h2x, h2z) * 0.24 + vec2(h3x, h3z) * 0.14;
    return slope * detailFade;
  }

  void main() {
    vec3 toCam = uCameraPos - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);
    vec3 L = normalize(uSunDir);

    float detailFade = 1.0 - smoothstep(32.0, 320.0, dist);
    float sparkleNoise;
    vec2 rippleSlope = microRippleSlope(vWorldPos.xz, uTime, detailFade, sparkleNoise);

    // Rastro persistente + gradiente 3D do rastro (amostragem em controle de fluxo uniforme para WebGPU/WGSL)
    vec2 edgeMask = smoothstep(0.0, 0.08, vWakeUv) * smoothstep(1.0, 0.92, vWakeUv);
    float wakeValid = edgeMask.x * edgeMask.y;
    vec2 safeUv = clamp(vWakeUv, 0.0, 1.0);
    float texStep = 1.5 / 256.0;
    vec4 wCenter = texture2D(uWakeTex, safeUv);
    float gx = texture2D(uWakeTex, clamp(safeUv + vec2(texStep, 0.0), 0.0, 1.0)).g
             - texture2D(uWakeTex, clamp(safeUv - vec2(texStep, 0.0), 0.0, 1.0)).g;
    float gz = texture2D(uWakeTex, clamp(safeUv + vec2(0.0, texStep), 0.0, 1.0)).g
             - texture2D(uWakeTex, clamp(safeUv - vec2(0.0, texStep), 0.0, 1.0)).g;
    float wakeFoam = wCenter.r * wakeValid;
    float wakeTurb = wCenter.b * wakeValid;
    vec2 wakeNormalOffset = vec2(gx, gz) * 2.5 * wakeValid;

    // Boias: colar de espuma e anéis concêntricos animados em volta de cada boia
    float buoyFoam = 0.0;
    vec2 buoySlope = vec2(0.0);
    if (uBuoyCount > 0.5) accumulateBuoy(uBuoy0, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 1.5) accumulateBuoy(uBuoy1, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 2.5) accumulateBuoy(uBuoy2, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 3.5) accumulateBuoy(uBuoy3, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 4.5) accumulateBuoy(uBuoy4, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 5.5) accumulateBuoy(uBuoy5, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 6.5) accumulateBuoy(uBuoy6, vWorldPos.xz, uTime, buoyFoam, buoySlope);
    if (uBuoyCount > 7.5) accumulateBuoy(uBuoy7, vWorldPos.xz, uTime, buoyFoam, buoySlope);

    vec3 N = normalize(vec3(
      vNormal.x - rippleSlope.x - wakeNormalOffset.x - buoySlope.x,
      vNormal.y,
      vNormal.z - rippleSlope.y - wakeNormalOffset.y - buoySlope.y
    ));

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.025 + 0.975 * pow(1.0 - ndotv, 4.4);

    // --- PALETA SEA OF THIEVES (cava profunda azul-petróleo -> turquesa-esmeralda translúcido nas cristas) ---
    vec3 troughDeep   = vec3(0.010, 0.135, 0.255);
    vec3 slopeMarine  = vec3(0.018, 0.350, 0.490);
    vec3 sssTurquoise = vec3(0.045, 0.840, 0.780);
    vec3 sssAquaGlow  = vec3(0.240, 0.960, 0.870);

    float heightT = clamp((vWaveHeight + 0.34) / 0.72, 0.0, 1.0);
    vec3 waterBody = mix(troughDeep, slopeMarine, smoothstep(0.08, 0.78, heightT));

    // Subsurface Scattering (SSS) intenso nas cristas
    vec3 lightThrough = normalize(-L + N * 0.55);
    float forwardScatter = pow(clamp(dot(V, lightThrough), 0.0, 1.0), 2.4);
    float topCrest = smoothstep(0.28, 0.92, heightT) * 0.65 + smoothstep(0.22, 0.88, vCrestSharp) * 0.65;
    float sssFactor = clamp(topCrest * (0.48 + 0.85 * forwardScatter), 0.0, 1.0);

    waterBody = mix(waterBody, sssTurquoise, sssFactor * 0.84);
    waterBody = mix(waterBody, sssAquaGlow, pow(sssFactor, 2.2) * 0.58);

    // Cáusticas claras visíveis olhando para baixo perto do barco
    float causticsMask = (1.0 - smoothstep(10.0, 62.0, dist)) * (1.0 - fresnel);
    if (causticsMask > 0.01) {
      float c1 = noise2(vWorldPos.xz * 1.40 + vec2(uTime * 0.34, -uTime * 0.22));
      float c2 = noise2(vWorldPos.xz * 2.15 - vec2(uTime * 0.26, uTime * 0.30));
      float caustic = pow(clamp(1.0 - abs(c1 - c2) * 2.8, 0.0, 1.0), 2.8);
      waterBody += vec3(0.14, 0.48, 0.46) * caustic * causticsMask * 0.48;
    }

    // Reflexo Fresnel do céu mediterrâneo claro
    vec3 R = reflect(-V, N);
    float rUp = clamp(R.y, 0.0, 1.0);
    vec3 skyReflect = mix(uHorizonColor, vec3(0.12, 0.48, 0.86), smoothstep(0.0, 0.58, rUp));

    // Glitter Solar Estilo Sea of Thieves
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float specBroad = pow(ndoth, 34.0) * 0.26;
    float specPath = pow(ndoth, 210.0) * 1.40;
    float diamondMask = smoothstep(0.38, 0.72, sparkleNoise);
    float specSparkle = pow(ndoth, 780.0) * 4.2 * (0.45 + diamondMask * 1.55);

    vec3 sunSpec = vec3(1.0, 0.97, 0.88) * (specBroad + specPath + specSparkle);

    vec3 color = mix(waterBody, skyReflect, clamp(fresnel * 0.82, 0.0, 0.88)) + sunSpec;

    // --- ESPUMA RENDADA 3D (cristas + rastro persistente + colar do casco + boias) ---
    float lacy = lacyFoamPattern(vWorldPos.xz, uTime);

    vec2 relBoat = vWorldPos.xz - uBoatPos.xz;
    vec2 boatRight = vec2(-uBoatFwd.y, uBoatFwd.x);
    float along = dot(relBoat, uBoatFwd);
    float across = dot(relBoat, boatRight);
    float hullDist = length(vec2(across * 1.12, (along - 0.14) * 0.66));
    float speedFactor = clamp(uBoatSpeed / 4.0, 0.0, 1.3);
    float hullCollar = smoothstep(1.50 + speedFactor * 0.38, 0.70, hullDist) *
                       smoothstep(-1.45, 0.38, along) * (0.30 + speedFactor * 0.75);

    float trailFoam = smoothstep(0.12, 0.72, wakeFoam * 1.18 + lacy * 0.42 * wakeFoam);

    float crestWeb = smoothstep(0.36, 0.84, vCrestSharp * (0.42 + lacy * 0.85));
    float crestPeak = smoothstep(0.68, 1.05, vCrestSharp + lacy * 0.22);
    float crestFoamMask = clamp(crestWeb * 0.58 + crestPeak * 0.75, 0.0, 0.92);

    float buoyFoamMask = smoothstep(0.20, 0.72, buoyFoam * (0.60 + lacy * 0.60));

    vec2 wDir = normalize(uWindDir + vec2(0.0001));
    vec2 wSide = vec2(-wDir.y, wDir.x);
    float streak = noise2(vec2(dot(vWorldPos.xz, wSide) * 0.52, dot(vWorldPos.xz, wDir) * 0.065 - uTime * 0.18));
    float windrow = smoothstep(0.76, 0.94, streak) * 0.14 * detailFade;

    float totalFoam = clamp(
      max(
        max(trailFoam, hullCollar * (0.55 + lacy * 0.72)),
        max(buoyFoamMask, crestFoamMask)
      ) + windrow,
      0.0,
      1.0
    );

    float foamLit = clamp(dot(N, L) * 0.42 + 0.68, 0.58, 1.05);
    vec3 foamSubmerged = vec3(0.42, 0.90, 0.90);
    vec3 foamWhite = vec3(0.98, 0.995, 1.0) * foamLit;
    vec3 foamColor = mix(foamSubmerged, foamWhite, smoothstep(0.20, 0.68, totalFoam + wakeTurb * 0.28));

    color = mix(color, foamColor, totalFoam * 0.95);

    // Perspectiva aérea suave fundindo o oceano distante ao horizonte claro luminoso
    float fogT = 1.0 - exp(-pow(dist * 0.00060, 1.68));
    color = mix(color, uHorizonColor, clamp(fogT, 0.0, 1.0));

    // Transparência real estilo Sea of Thieves: mostra o seabed turquesa ao olhar de cima perto do barco
    float baseAlpha = mix(0.74, 0.985, clamp(fresnel * 0.92 + smoothstep(16.0, 105.0, dist) * 0.65, 0.0, 1.0));
    float finalAlpha = clamp(max(baseAlpha, totalFoam * 0.98), 0.72, 1.0);

    gl_FragColor = vec4(color, finalAlpha);
  }
`;

const SKY_VERT = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  uniform mat4 worldViewProjection;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vLocalDir;

  uniform vec3 uSunDir;
  uniform float uTime;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbmClouds(vec2 p) {
    float v = 0.0;
    float amp = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 1.98 + vec2(11.3, 6.7);
      amp *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vLocalDir);
    vec3 sunDir = normalize(uSunDir);

    float up = clamp(dir.y, 0.0, 1.0);
    float sunDot = max(dot(dir, sunDir), 0.0);

    // Gradiente de verão Mediterrâneo / Sea of Thieves:
    // Horizonte luminoso claro -> céu azul-celeste vibrante -> zênite azul vivo
    vec3 horizonCol = vec3(0.84, 0.95, 0.995);
    vec3 midSkyCol  = vec3(0.26, 0.72, 0.96);
    vec3 zenithCol  = vec3(0.06, 0.40, 0.84);

    vec3 sky = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.30, up));
    sky = mix(sky, zenithCol, smoothstep(0.24, 0.92, up));

    // Brilho atmosférico claro ao redor do sol e rente ao horizonte (Mie scattering luminoso)
    float horizonHaze = pow(1.0 - up, 4.2);
    sky = mix(sky, vec3(0.95, 0.98, 1.0), horizonHaze * 0.62);
    sky += vec3(1.0, 0.97, 0.88) * pow(sunDot, 3.0) * (0.20 + horizonHaze * 0.34);

    // Nuvens cúmulos estilizadas (silhuetas fofas e pintadas estilo Sea of Thieves)
    if (dir.y > 0.01) {
      vec2 cloudUv = dir.xz / (dir.y + 0.22);
      vec2 drift1 = vec2(uTime * 0.0038, uTime * 0.0014);
      vec2 drift2 = vec2(-uTime * 0.0018, uTime * 0.0024);

      float cloudMacro = fbmClouds(cloudUv * 0.68 + drift1);
      float puffs = fbmClouds(cloudUv * 1.65 + drift2);
      float density = cloudMacro * 0.74 + puffs * 0.26;

      float cloudMask = smoothstep(0.55, 0.69, density);
      cloudMask *= smoothstep(0.015, 0.13, dir.y);

      float towardsSun = fbmClouds(cloudUv * 0.68 + drift1 + sunDir.xz * 0.09);
      float lit = clamp((density - towardsSun) * 2.8 + 0.62, 0.0, 1.0);
      lit = smoothstep(0.18, 0.85, lit);

      vec3 cloudBase = vec3(0.66, 0.81, 0.93);
      vec3 cloudTop  = vec3(1.0, 0.995, 0.97);
      vec3 cloudCol  = mix(cloudBase, cloudTop, lit);
      cloudCol += vec3(1.0, 0.97, 0.86) * pow(sunDot, 5.0) * 0.32;

      sky = mix(sky, cloudCol, cloudMask * 0.86);
    }

    // Halo solar amplo e disco solar luminoso (alimenta o bloom sutil)
    float sunHalo = pow(sunDot, 16.0) * 0.32 + pow(sunDot, 120.0) * 0.72;
    float sunDisc = smoothstep(0.9986, 0.99945, sunDot);
    sky += vec3(1.0, 0.97, 0.88) * sunHalo;
    sky += vec3(1.65, 1.58, 1.38) * sunDisc;

    // Hemisfério inferior coerente com a água profunda
    if (dir.y < 0.0) {
      float down = clamp(-dir.y, 0.0, 1.0);
      sky = mix(horizonCol * 0.9, vec3(0.02, 0.24, 0.40), smoothstep(0.0, 0.32, down));
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export function createMediterraneanEnvironmentTexture(
  scene: Scene,
  sunDir: Vector3
): RawCubeTexture {
  const size = 32;
  const sun = sunDir.clone().normalize();
  const faces: ArrayBufferView[] = [];

  const faceToDir = (face: number, u: number, v: number): Vector3 => {
    switch (face) {
      case 0: return new Vector3(1, -v, -u).normalize();
      case 1: return new Vector3(-1, -v, u).normalize();
      case 2: return new Vector3(u, 1, v).normalize();
      case 3: return new Vector3(u, -1, -v).normalize();
      case 4: return new Vector3(u, -v, 1).normalize();
      default: return new Vector3(-u, -v, -1).normalize();
    }
  };

  for (let face = 0; face < 6; face++) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = ((y + 0.5) / size) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1;
        const d = faceToDir(face, u, v);
        let r: number;
        let g: number;
        let b: number;

        if (d.y >= 0) {
          const t = Math.min(1, d.y);
          r = 0.84 * (1 - t) + 0.08 * t;
          g = 0.95 * (1 - t) + 0.42 * t;
          b = 0.995 * (1 - t) + 0.84 * t;
          const sDot = Math.max(0, Vector3.Dot(d, sun));
          const sunGlow = Math.pow(sDot, 14) * 0.52;
          r += sunGlow * 1.0;
          g += sunGlow * 0.97;
          b += sunGlow * 0.86;
        } else {
          const t = Math.min(1, -d.y);
          r = 0.48 * (1 - t) + 0.03 * t;
          g = 0.82 * (1 - t) + 0.36 * t;
          b = 0.88 * (1 - t) + 0.48 * t;
        }

        const idx = (y * size + x) * 4;
        data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
        data[idx + 3] = 255;
      }
    }
    faces.push(data);
  }

  const cube = new RawCubeTexture(
    scene,
    faces,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    Constants.TEXTURETYPE_UNSIGNED_BYTE,
    true,
    false,
    Constants.TEXTURE_TRILINEAR_SAMPLINGMODE
  );
  cube.coordinatesMode = Constants.TEXTURE_CUBIC_MODE;
  return cube;
}

export interface OceanEnvironment {
  sunLight: DirectionalLight;
  setWakeTexture: (tex: DynamicTexture) => void;
  update: (
    timeSeconds: number,
    focusX: number,
    focusZ: number,
    cameraPos: Vector3,
    boatPosX: number,
    boatPosZ: number,
    boatHeading: number,
    boatSpeed: number,
    windFromRad: number,
    wakeOriginX: number,
    wakeOriginZ: number,
    wakeWorldSize: number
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

  scene.clearColor = new Color4(0.82, 0.94, 0.99, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.00052;
  scene.fogColor = new Color3(0.82, 0.94, 0.99);

  // Mediterranean summer sunlight (Sea of Thieves look: sunlit glitter corridor + strong wave SSS).
  const sunDir = new Vector3(0.38, 0.44, -0.81).normalize();

  const envTex = createMediterraneanEnvironmentTexture(scene, sunDir);
  scene.environmentTexture = envTex;
  scene.environmentIntensity = 0.78;

  const skyDome = MeshBuilder.CreateSphere('skyDome', { diameter: 5200, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const skyMat = new ShaderMaterial(
    'skyMat',
    scene,
    { vertex: 'sailorSky', fragment: 'sailorSky' },
    {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'uSunDir', 'uTime']
    }
  );
  skyMat.setVector3('uSunDir', sunDir);
  skyMat.setFloat('uTime', 0);
  skyMat.backFaceCulling = false;
  skyMat.disableDepthWrite = true;
  skyDome.material = skyMat;
  skyDome.infiniteDistance = true;
  skyDome.renderingGroupId = 0;

  // Underwater Mediterranean turquoise sandy seabed visible through transparent water near the boat.
  const seabed = MeshBuilder.CreateGround('seabed', { width: 2600, height: 2600, subdivisions: 4 }, scene);
  seabed.position.y = -5.8;
  const seabedMat = new StandardMaterial('seabedMat', scene);
  const seabedTex = new DynamicTexture('seabedTex', 256, scene, true);
  const sCtx = seabedTex.getContext();
  sCtx.fillStyle = '#3bb8b4';
  sCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 180; i++) {
    const x = (i * 73) % 256;
    const y = (i * 139) % 256;
    const r = 14 + (i % 26);
    const g = sCtx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(165, 238, 228, 0.28)' : 'rgba(20, 118, 134, 0.24)');
    g.addColorStop(1, 'rgba(59, 184, 180, 0)');
    sCtx.fillStyle = g;
    sCtx.beginPath();
    sCtx.arc(x, y, r, 0, Math.PI * 2);
    sCtx.fill();
  }
  seabedTex.update();
  seabedTex.uScale = 65;
  seabedTex.vScale = 65;
  seabedMat.diffuseTexture = seabedTex;
  seabedMat.emissiveColor = new Color3(0.08, 0.30, 0.32);
  seabedMat.specularColor = new Color3(0.0, 0.0, 0.0);
  seabed.material = seabedMat;
  seabed.renderingGroupId = 0;

  const hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 1.02;
  hemiLight.diffuse = new Color3(0.80, 0.93, 1.0);
  hemiLight.groundColor = new Color3(0.06, 0.44, 0.52);

  const sunLight = new DirectionalLight('sunLight', sunDir.scale(-1), scene);
  sunLight.position = sunDir.scale(220);
  sunLight.intensity = 2.95;
  sunLight.diffuse = new Color3(1.0, 0.97, 0.90);
  sunLight.specular = new Color3(1.0, 0.98, 0.92);

  const oceanMesh = createConcentratedOceanMesh(scene);
  const oceanMat = new ShaderMaterial(
    'oceanMat',
    scene,
    { vertex: 'sailorOcean', fragment: 'sailorOcean' },
    {
      attributes: ['position'],
      samplers: ['uWakeTex'],
      uniforms: [
        'world',
        'worldViewProjection',
        'uTime',
        'uCameraPos',
        'uSunDir',
        'uHorizonColor',
        'uWindDir',
        'uWakeOrigin',
        'uWakeSize',
        'uBoatPos',
        'uBoatFwd',
        'uBoatSpeed',
        'uBuoy0',
        'uBuoy1',
        'uBuoy2',
        'uBuoy3',
        'uBuoy4',
        'uBuoy5',
        'uBuoy6',
        'uBuoy7',
        'uBuoyCount'
      ],
      needAlphaBlending: true
    }
  );
  oceanMat.alphaMode = Engine.ALPHA_COMBINE;
  oceanMat.disableDepthWrite = false;
  oceanMat.setFloat('uTime', 0);
  oceanMat.setVector3('uCameraPos', new Vector3(0, 3, 28));
  oceanMat.setVector3('uSunDir', sunDir);
  oceanMat.setColor3('uHorizonColor', new Color3(0.84, 0.95, 0.995));
  oceanMat.setVector2('uWindDir', new Vector2(0, 1));
  oceanMat.setVector2('uWakeOrigin', new Vector2(-42, -42));
  oceanMat.setFloat('uWakeSize', 84.0);
  oceanMat.setVector3('uBoatPos', new Vector3(0, 0, 22));
  oceanMat.setVector2('uBoatFwd', new Vector2(0, -1));
  oceanMat.setFloat('uBoatSpeed', 0);

  const maxBuoys = 8;
  for (let i = 0; i < maxBuoys; i++) {
    const b = COURSE_BUOYS[i];
    const vec = b ? new Vector4(b.x, b.z, b.radius, i * 1.37) : new Vector4(99999, 99999, 0.5, 0);
    oceanMat.setVector4(`uBuoy${i}`, vec);
  }
  oceanMat.setFloat('uBuoyCount', Math.min(COURSE_BUOYS.length, maxBuoys));
  oceanMesh.material = oceanMat;

  const hills = createCoastalHills(scene);
  const instancedTrees = createInstancedCoastalTrees(scene);

  return {
    sunLight,
    setWakeTexture(tex: DynamicTexture) {
      oceanMat.setTexture('uWakeTex', tex);
    },
    update(
      timeSeconds,
      focusX,
      focusZ,
      cameraPos,
      boatPosX,
      boatPosZ,
      boatHeading,
      boatSpeed,
      windFromRad,
      wakeOriginX,
      wakeOriginZ,
      wakeWorldSize
    ) {
      skyMat.setFloat('uTime', timeSeconds);
      oceanMat.setFloat('uTime', timeSeconds);
      oceanMat.setVector3('uCameraPos', cameraPos);
      oceanMat.setVector3('uBoatPos', new Vector3(boatPosX, 0, boatPosZ));
      oceanMat.setVector2('uBoatFwd', new Vector2(Math.sin(boatHeading), -Math.cos(boatHeading)));
      oceanMat.setVector2('uWindDir', new Vector2(-Math.sin(windFromRad), Math.cos(windFromRad)));
      oceanMat.setFloat('uBoatSpeed', boatSpeed);
      oceanMat.setVector2('uWakeOrigin', new Vector2(wakeOriginX, wakeOriginZ));
      oceanMat.setFloat('uWakeSize', wakeWorldSize);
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
      seabedTex.dispose();
      skyDome.dispose();
      skyMat.dispose();
      envTex.dispose();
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
  treeMat.diffuseColor = new Color3(0.22, 0.40, 0.25);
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

  const cSand = new Color3(0.80, 0.77, 0.68);
  const cGrass = new Color3(0.34, 0.50, 0.34);
  const cRock = new Color3(0.62, 0.63, 0.60);
  const cPeak = new Color3(0.70, 0.71, 0.67);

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
