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
import { COURSE_BUOYS, type BuoyDef } from '../../shared/course.ts';
import { createProceduralWaterTextures } from './waterTextures.ts';

const OCEAN_VERT = /* glsl */ `
  // OCEAN_VERT (V3 — 4 ondas 1:1 com OCEAN_WAVES + picos orgânicos modulados por Simplex 2D)
  precision highp float;

  attribute vec3 position;

  uniform mat4 world;
  uniform mat4 worldViewProjection;
  uniform float uTime;
  uniform vec3 uCameraPos;

  uniform sampler2D uWakeTex;
  uniform vec2 uWakeOrigin;
  uniform float uWakeSize;
  uniform vec3 uBoatPos;

  varying vec3 vWorldPos;
  varying vec3 vMacroNormal;
  varying float vWaveHeight;
  varying float vCrestEnergy;
  varying vec2 vWakeUv;

  // Simplex 2D real (malha triangular — ZERO alinhamento quadrado/quadriculado!)
  vec3 mod289_3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289_2(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute3(vec3 x) { return mod289_3(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289_2(i);
    vec3 p = permute3(permute3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  // 4 ondas EXATAMENTE sincronizadas em altura e velocidade de fase com OCEAN_WAVES (src/shared/waves.ts)
  void evalBaseWaves(
    vec2 xz,
    float t,
    out float h,
    out vec2 slope,
    out float crestEnergy
  ) {
    h = 0.0;
    slope = vec2(0.0);
    crestEnergy = 0.0;

    // Wave 1: dir=(0.22, 0.975), amp=0.068, wl=11.5, speed=1.25
    {
      vec2 d = vec2(0.22, 0.975);
      float k = 6.283185307 / 11.5;
      float omega = sqrt(9.81 * k) * 1.25;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.068 * s;
      slope += d * (0.068 * k * c);
      crestEnergy += pow(max(0.0, s), 1.7) * 0.42;
    }
    // Wave 2: dir=(-0.38, 0.925), amp=0.048, wl=7.4, speed=1.38
    {
      vec2 d = vec2(-0.38, 0.925);
      float k = 6.283185307 / 7.4;
      float omega = sqrt(9.81 * k) * 1.38;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.048 * s;
      slope += d * (0.048 * k * c);
      crestEnergy += pow(max(0.0, s), 1.7) * 0.34;
    }
    // Wave 3: dir=(0.64, 0.768), amp=0.032, wl=4.8, speed=1.55
    {
      vec2 d = vec2(0.64, 0.768);
      float k = 6.283185307 / 4.8;
      float omega = sqrt(9.81 * k) * 1.55;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.032 * s;
      slope += d * (0.032 * k * c);
      crestEnergy += pow(max(0.0, s), 1.6) * 0.26;
    }
    // Wave 4: dir=(-0.76, 0.650), amp=0.022, wl=3.1, speed=1.72
    {
      vec2 d = vec2(-0.76, 0.650);
      float k = 6.283185307 / 3.1;
      float omega = sqrt(9.81 * k) * 1.72;
      float p = dot(d, xz) * k - t * omega;
      float s = sin(p);
      float c = cos(p);
      h += 0.022 * s;
      slope += d * (0.022 * k * c);
      crestEnergy += pow(max(0.0, s), 1.6) * 0.20;
    }
  }

  void main() {
    vec4 wp = world * vec4(position, 1.0);
    float distToCam = length(wp.xz - uCameraPos.xz);

    float h;
    vec2 slope;
    float crestEnergy;
    evalBaseWaves(wp.xz, uTime, h, slope, crestEnergy);

    // Micro-ondulação picadinha orgânica colada até 1.2m do casco (dando forte referência de velocidade relativa)
    float distBoat = length(wp.xz - uBoatPos.xz);
    float boatSafeMask = smoothstep(1.2, 2.8, distBoat);
    float chopFade = (1.0 - smoothstep(90.0, 360.0, distToCam)) * boatSafeMask;

    float sn1 = snoise(wp.xz * 0.24 + vec2(-uTime * 0.18, -uTime * 0.72));
    float sn2 = snoise(wp.xz * 0.46 + vec2(uTime * 0.22, -uTime * 0.88));
    float chop1 = (pow(sn1 * 0.5 + 0.5, 1.70) - 0.35) * 0.062;
    float chop2 = (pow(sn2 * 0.5 + 0.5, 1.80) - 0.35) * 0.036;
    float organicH = (chop1 + chop2) * chopFade;

    h += organicH;
    crestEnergy += max(0.0, organicH) * 2.4;

    // Reação 3D da água ao casco (amostragem em controle de fluxo uniforme para WebGPU/WGSL)
    vec2 wakeUv = (wp.xz - uWakeOrigin) / uWakeSize;
    vec4 wakeSample = texture2D(uWakeTex, clamp(wakeUv, 0.0, 1.0));
    vec2 edge = smoothstep(0.0, 0.08, wakeUv) * smoothstep(1.0, 0.92, wakeUv);
    float mask = edge.x * edge.y;
    h += (wakeSample.g - 0.5) * 0.38 * mask;

    wp.y += h;

    vWorldPos = wp.xyz;
    vMacroNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
    vWaveHeight = h;
    vCrestEnergy = clamp(crestEnergy, 0.0, 1.35);
    vWakeUv = wakeUv;

    gl_Position = worldViewProjection * vec4(position.x, position.y + h, position.z, 1.0);
  }
`;

const OCEAN_FRAG = /* glsl */ `
  // OCEAN_FRAG (V3 — 3 camadas rotacionadas de Normal+Height Map orgânico, cor turquesa Mediterrânea,
  // microespuma no topo das ondinhas e esteira espumosa realista do Optimist)
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vMacroNormal;
  varying float vWaveHeight;
  varying float vCrestEnergy;
  varying vec2 vWakeUv;

  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uHorizonColor;
  uniform vec2 uWindDir;

  uniform sampler2D uWakeTex;
  uniform sampler2D uWaterNormalTex;
  uniform sampler2D uFoamTex;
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

  mat2 rot2(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
  }

  void accumulateBuoy(vec4 b, vec2 wpXZ, float t, inout float buoyFoam, inout vec2 buoySlope) {
    vec2 diff = wpXZ - b.xy;
    float d = length(diff);
    float r = max(0.35, b.z);
    if (d < r + 4.2) {
      float edgeDist = max(0.0, d - r * 0.84);
      float collar = exp(-edgeDist * 2.1);
      float ringWave = sin(edgeDist * 5.8 - t * 3.8 + b.w);
      float ringMask = exp(-edgeDist * 0.85) * smoothstep(0.0, 0.25, edgeDist);
      buoyFoam += collar * 0.92 + max(0.0, ringWave) * ringMask * 0.44;

      vec2 radialDir = diff / max(d, 0.001);
      buoySlope += radialDir * cos(edgeDist * 5.8 - t * 3.8 + b.w) * ringMask * 0.18;
    }
  }

  // Decodifica normal map orgânico (R=nx, G=nz, B=ny, A=height) girando de volta para espaço de mundo
  void sampleRotatedWaveLayer(
    vec2 xz,
    float scale,
    float angle,
    vec2 scroll,
    out vec2 slopeOut,
    out float heightOut
  ) {
    mat2 R = rot2(angle);
    mat2 Rinv = rot2(-angle);
    vec2 uv = (R * xz) * scale + scroll;
    vec4 s = texture2D(uWaterNormalTex, uv);
    vec2 localXZ = s.rg * 2.0 - 1.0;
    float localY = max(0.15, s.b * 2.0 - 1.0);
    slopeOut = Rinv * (localXZ / localY);
    heightOut = s.a;
  }

  void main() {
    vec3 toCam = uCameraPos - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);
    vec3 L = normalize(uSunDir);

    vec2 wDir = normalize(uWindDir + vec2(0.0001));
    vec2 wPerp = vec2(-wDir.y, wDir.x);

    // --- 3 CAMADAS ROTACIONADAS CORRENDO COERENTEMENTE A FAVOR DO VENTO (FORTE VELOCIDADE RELATIVA!) ---
    float detailNear = 1.0 - smoothstep(18.0, 260.0, dist);
    float detailFar  = 1.0 - smoothstep(90.0, 620.0, dist);

    vec2 s1, s2, s3;
    float h1, h2, h3;

    // Note: in sampleRotatedWaveLayer, uv = (R * xz) * scale + scroll;
    // to advect wave features along +wDir at speed V m/s, scroll = -(R * wDir) * (V * scale * uTime).
    vec2 adv1 = -(rot2(0.19) * normalize(wDir * 0.96 + wPerp * 0.26)) * (1.75 * 0.088 * uTime);
    vec2 adv2 = -(rot2(0.86) * normalize(wDir * 0.95 - wPerp * 0.30)) * (2.25 * 0.172 * uTime);
    vec2 adv3 = -(rot2(2.11) * normalize(wDir * 0.98 + wPerp * 0.18)) * (2.85 * 0.345 * uTime);

    sampleRotatedWaveLayer(vWorldPos.xz, 0.088, 0.19, adv1, s1, h1);
    sampleRotatedWaveLayer(vWorldPos.xz, 0.172, 0.86, adv2, s2, h2);
    sampleRotatedWaveLayer(vWorldPos.xz, 0.345, 2.11, adv3, s3, h3);

    vec2 detailSlope = (s1 * 0.54 + s2 * 0.48) * detailFar + s3 * 0.36 * detailNear;
    float ripplePeak = clamp(h1 * 0.46 + h2 * 0.36 + h3 * 0.18, 0.0, 1.0);

    // --- RASTRO PERSISTENTE (amostragem em controle de fluxo uniforme para WebGPU/WGSL) ---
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
    float wakeAerated = wCenter.b * wakeValid;
    vec2 wakeNormalOffset = vec2(gx, gz) * 1.65 * wakeValid;

    // --- BOIAS DO PERCURSO: espuma e anéis orgânicos ---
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

    // Normal final suave e orgânica (sem amplificar vMacroNormal -> zero facetas de triângulo!)
    vec3 N = normalize(vec3(
      vMacroNormal.x * 0.82 - detailSlope.x - wakeNormalOffset.x - buoySlope.x,
      1.0,
      vMacroNormal.z * 0.82 - detailSlope.y - wakeNormalOffset.y - buoySlope.y
    ));

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float ndotl = clamp(dot(N, L), 0.0, 1.0);
    float fresnel = 0.025 + 0.975 * pow(1.0 - ndotv, 4.6);

    // --- PALETA AZUL MARINHO PROFUNDO (ALTO CONTRASTE COM ESPUMAS E ONDINHAS) ---
    vec3 troughBlue    = vec3(0.006, 0.045, 0.125);
    vec3 midDeepBlue   = vec3(0.012, 0.115, 0.255);
    vec3 sunlitMarine  = vec3(0.025, 0.205, 0.375);
    vec3 sssDeepTeal   = vec3(0.045, 0.335, 0.475);

    float macroT = clamp((vWaveHeight + 0.22) / 0.48, 0.0, 1.0);
    float waveElev = clamp(macroT * 0.52 + ripplePeak * 0.58, 0.0, 1.0);

    vec3 waterBody = mix(troughBlue, midDeepBlue, smoothstep(0.10, 0.65, waveElev));
    waterBody = mix(waterBody, sunlitMarine, smoothstep(0.42, 0.88, waveElev) * (0.45 + 0.55 * ndotl));

    // Subsurface Scattering sutil azul-petróleo apenas nas cristas mais finas
    float backScatter = pow(clamp(dot(V, normalize(-L + N * 0.45)), 0.0, 1.0), 2.5);
    float peakSSS = smoothstep(0.60, 0.94, waveElev) * (0.38 + 0.62 * backScatter);
    waterBody = mix(waterBody, sssDeepTeal, clamp(peakSSS * 0.55, 0.0, 0.62));

    // --- TEXTURA DE ESPUMA REALISTA CORRENDO COM O VENTO + FAIXAS DE VENTO (LANGMUIR STREAKS) ---
    vec2 foamUv1 = (rot2(0.31) * (vWorldPos.xz - wDir * uTime * 1.45)) * 0.24;
    vec2 foamUv2 = (rot2(1.42) * (vWorldPos.xz - wDir * uTime * 1.85)) * 0.58;
    vec3 f1 = texture2D(uFoamTex, foamUv1).rgb;
    vec3 f2 = texture2D(uFoamTex, foamUv2).rgb;

    float foamBubbles = clamp(f1.g * 0.48 + f2.b * 0.36 + f1.r * 0.24, 0.0, 1.0);
    float foamFine    = clamp(f2.g * 0.55 + f2.b * 0.45, 0.0, 1.0);

    // Subtle organic Langmuir wind-foam lanes aligned with wind direction (optical flow speed reference!)
    vec2 langUv = vec2(
      dot(vWorldPos.xz, wPerp) * 0.36,
      (dot(vWorldPos.xz, wDir) - uTime * 1.55) * 0.048
    );
    float langNoise = texture2D(uFoamTex, langUv).r;
    float langStreaks = smoothstep(0.68, 0.91, langNoise) * smoothstep(0.35, 0.80, foamFine) * 0.28 * detailNear;

    // Água aerada azul-clara sob a esteira (contraste nítido no azul escuro)
    waterBody = mix(
      waterBody,
      vec3(0.16, 0.52, 0.72),
      clamp(wakeAerated * (0.45 + f1.r * 0.55) * 0.68, 0.0, 0.75)
    );

    // --- REFLEXO DO CÉU + BRILHO SOLAR CINTILANTE ORGÂNICO ---
    vec3 R = reflect(-V, N);
    float rUp = clamp(R.y, 0.0, 1.0);
    vec3 skyReflect = mix(uHorizonColor * 0.78, vec3(0.04, 0.24, 0.54), smoothstep(0.0, 0.55, rUp));
    vec3 color = mix(waterBody, skyReflect, clamp(fresnel * 0.52, 0.0, 0.68));

    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float specSheen = pow(ndoth, 80.0) * 0.20;
    float specGlint = pow(ndoth, 380.0) * 1.35;
    float specDiamond = pow(ndoth, 1450.0) * 4.4 * (0.4 + h3 * 0.9);
    color += vec3(1.0, 0.97, 0.88) * (specSheen + specGlint + specDiamond);

    // --- 1) MICROESPUMINHA NO TOPO DE CADA ONDINHA ---
    float slopeSteep = length(detailSlope);
    float localPeakTip = smoothstep(0.66, 0.90, ripplePeak) * (0.55 + 0.45 * smoothstep(0.28, 0.85, slopeSteep));
    float macroCapTip  = smoothstep(0.58, 0.98, vCrestEnergy * 0.75 + ripplePeak * 0.45);
    float waveMicroFoam = clamp(
      smoothstep(0.32, 0.78, localPeakTip * (0.55 + foamFine * 0.95)) * 0.62 * detailNear +
      smoothstep(0.42, 0.85, macroCapTip * (0.45 + foamBubbles * 0.95)) * 0.72 * detailFar,
      0.0,
      0.85
    );

    // --- 2) ESPUMA REALISTA SAINDO DO BARCO (PROA CHATA + QUINAS + ESTEIRA RENDADA) ---
    vec2 relBoat = vWorldPos.xz - uBoatPos.xz;
    vec2 boatRight = vec2(-uBoatFwd.y, uBoatFwd.x);
    float along = dot(relBoat, uBoatFwd);
    float across = dot(relBoat, boatRight);
    float speedNorm = clamp(uBoatSpeed / 2.55, 0.0, 1.3);

    float bowCollarDist = length(vec2(across / (0.68 + speedNorm * 0.22), (along - 0.35) / (1.15 + speedNorm * 0.20)));
    float bowCollar = smoothstep(1.28, 0.76, bowCollarDist) *
                      smoothstep(-1.30, 0.20, along) *
                      (0.22 + speedNorm * 0.88);
    float hullFoam = smoothstep(0.22, 0.72, bowCollar * (0.55 + foamBubbles * 0.85));

    float wakeSurfaceFoam = smoothstep(0.14, 0.70, wakeFoam * (0.45 + foamBubbles * 0.95));
    float wakeLacyEdge = smoothstep(0.06, 0.32, wakeFoam) * smoothstep(0.55, 0.88, foamFine) * 0.65;
    float boatWakeFoam = max(hullFoam, max(wakeSurfaceFoam, wakeLacyEdge));

    // --- 3) ESPUMA DAS BOIAS ---
    float buoyFoamMask = smoothstep(0.22, 0.72, buoyFoam * (0.55 + foamBubbles * 0.80));

    float totalFoam = clamp(
      max(max(boatWakeFoam, buoyFoamMask), max(waveMicroFoam, langStreaks)),
      0.0,
      1.0
    );

    float foamLit = clamp(ndotl * 0.30 + 0.76, 0.66, 1.05);
    vec3 foamSubCol = vec3(0.58, 0.93, 0.94);
    vec3 foamTopCol = vec3(0.98, 0.995, 1.0) * foamLit;
    vec3 foamCol = mix(foamSubCol, foamTopCol, smoothstep(0.18, 0.66, totalFoam));

    color = mix(color, foamCol, totalFoam * 0.94);

    float fogT = 1.0 - exp(-pow(dist * 0.00056, 1.68));
    color = mix(color, uHorizonColor, clamp(fogT, 0.0, 1.0));

    float baseAlpha = mix(0.84, 0.99, clamp(fresnel * 0.85 + smoothstep(16.0, 95.0, dist) * 0.70, 0.0, 1.0));
    float finalAlpha = clamp(max(baseAlpha, totalFoam * 0.98), 0.82, 1.0);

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
  setCourseBuoys: (buoys: readonly BuoyDef[]) => void;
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
  const subs = 220;
  const mesh = MeshBuilder.CreateGround('ocean', { width: 2, height: 2, subdivisions: subs, updatable: true }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    const warp = (v: number): number => {
      const s = Math.sign(v);
      const a = Math.abs(v);
      return s * (a * 44 + a * a * a * 1156);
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

  // Clean deep turquoise seabed (enhances subtle near-hull translucency without washing out the ocean).
  const seabed = MeshBuilder.CreateGround('seabed', { width: 2600, height: 2600, subdivisions: 4 }, scene);
  seabed.position.y = -7.2;
  const seabedMat = new StandardMaterial('seabedMat', scene);
  seabedMat.diffuseTexture = null;
  seabedMat.diffuseColor = new Color3(0.008, 0.055, 0.12);
  seabedMat.emissiveColor = new Color3(0.004, 0.025, 0.06);
  seabedMat.specularColor = Color3.Black();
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

  const waterTextures = createProceduralWaterTextures(scene);
  const oceanMesh = createConcentratedOceanMesh(scene);
  const oceanMat = new ShaderMaterial(
    'oceanMat',
    scene,
    { vertex: 'sailorOcean', fragment: 'sailorOcean' },
    {
      attributes: ['position'],
      samplers: ['uWakeTex', 'uWaterNormalTex', 'uFoamTex'],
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
  oceanMat.setTexture('uWaterNormalTex', waterTextures.normalHeightTex);
  oceanMat.setTexture('uFoamTex', waterTextures.foamFrothTex);
  oceanMat.setFloat('uTime', 0);
  oceanMat.setVector3('uCameraPos', new Vector3(0, 3, 28));
  oceanMat.setVector3('uSunDir', sunDir);
  oceanMat.setColor3('uHorizonColor', new Color3(0.76, 0.90, 0.98));
  oceanMat.setVector2('uWindDir', new Vector2(0, 1));
  oceanMat.setVector2('uWakeOrigin', new Vector2(-42, -42));
  oceanMat.setFloat('uWakeSize', 84.0);
  oceanMat.setVector3('uBoatPos', new Vector3(0, 0, 22));
  oceanMat.setVector2('uBoatFwd', new Vector2(0, -1));
  oceanMat.setFloat('uBoatSpeed', 0);

  const maxBuoys = 8;
  const applyCourseBuoys = (buoys: readonly BuoyDef[]) => {
    for (let i = 0; i < maxBuoys; i++) {
      const b = buoys[i];
      const vec = b ? new Vector4(b.x, b.z, b.radius, i * 1.37) : new Vector4(99999, 99999, 0.5, 0);
      oceanMat.setVector4(`uBuoy${i}`, vec);
    }
    oceanMat.setFloat('uBuoyCount', Math.min(buoys.length, maxBuoys));
  };
  applyCourseBuoys(COURSE_BUOYS);
  oceanMesh.material = oceanMat;

  const hills = createCoastalHills(scene);
  const instancedTrees = createInstancedCoastalTrees(scene);

  return {
    sunLight,
    setWakeTexture(tex: DynamicTexture) {
      oceanMat.setTexture('uWakeTex', tex);
    },
    setCourseBuoys(buoys: readonly BuoyDef[]) {
      applyCourseBuoys(buoys);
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
      waterTextures.dispose();
      seabed.dispose();
      seabedMat.dispose();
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
