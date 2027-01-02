import {
  COLLISION_COOLDOWN_MS,
  PENALTY_SECONDS,
  type BoatInput,
  type PenaltyReason,
  type TelltaleState
} from './protocol.ts';
import { COURSE_BUOYS, type BuoyDef } from './course.ts';
import { sampleOceanWave } from './waves.ts';
import { sampleWind } from './wind.ts';

export interface BoatPhysicsState {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  angularVelocity: number;
  speed: number;
  heel: number;
  pitch: number;
  rudder: number;
  sailSheet: number;
  sailAngle: number;
  daggerNotch: number;
  telltaleInner: TelltaleState;
  telltaleOuter: TelltaleState;
  luffAmount: number;
  /** 0..1 sail trim utilization of the day's max speed. */
  sailEfficiency: number;
  /** 0..1.2 current speed relative to day's max boat speed. */
  speedRatio: number;
  /** 0..1.25 current speed relative to the max possible speed for the current point of sail (pernada). */
  legSpeedRatio: number;
  awa: number;
  ghost: boolean;
}

export interface CollisionHit {
  offenderId: string;
  reason: PenaltyReason;
  addedSeconds: number;
}

/**
 * Exact 2D convex hull footprint of the Optimist gunwale in boat-local coordinates:
 * +x = starboard, -x = port, -z = bow (-1.16 m), +z = stern (+1.16 m).
 * Matches `createFlaredOptimistHull` in `src/client/scene/optimist.ts` 1:1.
 */
export const OPTIMIST_HULL_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [-0.42, -1.16],
  [0.42, -1.16],
  [0.55, -0.62],
  [0.58, 0.0],
  [0.56, 0.65],
  [0.51, 1.16],
  [-0.51, 1.16],
  [-0.56, 0.65],
  [-0.58, 0.0],
  [-0.55, -0.62]
];
const HULL_BOUNDING_RADIUS_M = 1.28; // Broad-phase circumradius (exact max corner is hypot(0.51, 1.16) = 1.267m)
const MAX_HEEL_RAD = 0.56; // ~32 deg, never capsizes
const MAX_RUDDER_RAD = 0.62;
const RUDDER_RATE = 2.6;
const RUDDER_RETURN_RATE = 3.2;
const SHEET_RATE = 0.58;
const MIN_BOOM_RAD = 0.06; // ~3.5 deg (over-sheeted centerline choke)
const MAX_BOOM_RAD = 1.54; // ~88 deg (full run, Optimist has no shrouds)

// Real IODA Optimist physical constants
const AIR_DENSITY = 1.225; // kg/m^3
const SAIL_AREA_M2 = 3.3; // official Optimist spritsail area
const TOTAL_MASS_KG = 68.0; // 35 kg hull + 33 kg agile youth skipper -> crisp acceleration response
const HULL_AIR_DRAG_CD = 0.075; // mast, hull & sailor windage relative to sail area
const HULL_SPEED_MS = 1.83; // 1.34 * sqrt(7.05 ft LWL) ≈ 3.56 kts displacement hull speed

// Granular 5-strip vertical sail aerodynamic model (foot -> mid -> sprit peak)
// Captures real vertical wind shear (stronger wind aloft) + natural sail twist (leech opens aloft).
interface SailStripDef {
  areaFrac: number;
  windSpeedMult: number;
  twistRad: number;
}

const SAIL_STRIPS: readonly SailStripDef[] = [
  { areaFrac: 0.23, windSpeedMult: 0.89, twistRad: 0.0 },    // Foot (along boom)
  { areaFrac: 0.24, windSpeedMult: 0.96, twistRad: 0.045 },  // Lower belly
  { areaFrac: 0.22, windSpeedMult: 1.02, twistRad: 0.095 },  // Mid belly / telltales
  { areaFrac: 0.18, windSpeedMult: 1.08, twistRad: 0.155 },  // Upper panel
  { areaFrac: 0.13, windSpeedMult: 1.14, twistRad: 0.22 }    // Sprit peak / upper leech
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates flexible low-aspect-ratio Optimist spritsail Cl and Cd across 0..180 deg AoA.
 * Soft progressive stall (unlike rigid aircraft wings) so tacking recovery feels natural and symmetric.
 */
export function evalSailAero(alphaRad: number): { cl: number; cd: number; stallFactor: number } {
  const a = Math.max(0, Math.min(Math.PI, alphaRad));
  const peakAlpha = 0.31; // ~17.8 deg optimal angle of attack for cambered spritsail
  const stallBlend = smoothstep(0.34, 0.64, a);

  const clAttached =
    a <= peakAlpha
      ? 1.60 * Math.sin((a / peakAlpha) * (Math.PI * 0.5))
      : Math.max(0.25, 1.60 * (1 - (a - peakAlpha) * 1.25));
  const cdAttached = 0.048 + (clAttached * clAttached) / (Math.PI * 3.1);

  const sinA = Math.sin(a);
  const clStalled = 0.86 * Math.sin(2 * a);
  const cdStalled = 0.08 + 1.34 * sinA * sinA;

  const cl = clAttached * (1 - stallBlend) + clStalled * stallBlend;
  const cd = cdAttached * (1 - stallBlend) + cdStalled * stallBlend;
  return { cl, cd, stallFactor: stallBlend };
}

/**
 * Integrates aerodynamic drive & side forces across 5 granular vertical sail strips,
 * each with its own local apparent wind vector (vertical shear) and natural leech twist.
 */
function evalGranularSailForces(
  twx: number,
  twz: number,
  boatVx: number,
  boatVz: number,
  heading: number,
  sheet: number
): {
  driveForceN: number;
  sideForceN: number;
  boomMag: number;
  midAlpha: number;
  luffFrac: number;
  stallFrac: number;
  awa: number;
  absAwa: number;
  tackSign: 1 | -1;
} {
  // Reference apparent wind at mid-sail height
  const refAwx = twx - boatVx;
  const refAwz = twz - boatVz;
  const refAwFrom = Math.atan2(-refAwx, refAwz);
  const refAwa = normalizeAngle(refAwFrom - heading);
  const absRefAwa = Math.abs(refAwa);
  const tackSign: 1 | -1 = refAwa >= 0 ? 1 : -1;

  const maxBoom = MIN_BOOM_RAD + sheet * (MAX_BOOM_RAD - MIN_BOOM_RAD);
  const boomMag = Math.min(maxBoom, absRefAwa);

  let totalDriveN = 0;
  let totalSideN = 0;
  let luffWeight = 0;
  let stallWeight = 0;
  let midAlpha = Math.max(0, absRefAwa - boomMag);

  for (let i = 0; i < SAIL_STRIPS.length; i++) {
    const strip = SAIL_STRIPS[i]!;
    // Strip-specific apparent wind vector with vertical wind shear
    const sAwx = twx * strip.windSpeedMult - boatVx;
    const sAwz = twz * strip.windSpeedMult - boatVz;
    const sVaSq = sAwx * sAwx + sAwz * sAwz;
    const sAwFrom = Math.atan2(-sAwx, sAwz);
    const sAwa = normalizeAngle(sAwFrom - heading);
    const sAbsAwa = Math.abs(sAwa);

    // Upper leech twists open slightly more when sheet is eased
    const effectiveTwist = strip.twistRad * (0.45 + 0.55 * sheet);
    const stripBoom = Math.min(sAbsAwa, boomMag + effectiveTwist);
    const alpha = Math.max(0, sAbsAwa - stripBoom);
    if (i === 2) midAlpha = alpha;

    const { cl, cd, stallFactor } = evalSailAero(alpha);
    const sinB = Math.sin(sAbsAwa);
    const cosB = Math.cos(sAbsAwa);
    const totalCd = cd + HULL_AIR_DRAG_CD;

    const qStrip = 0.5 * AIR_DENSITY * sVaSq * (SAIL_AREA_M2 * strip.areaFrac);
    totalDriveN += qStrip * (cl * sinB - totalCd * cosB);
    totalSideN += qStrip * (cl * cosB + totalCd * sinB);

    if (alpha < 0.16) {
      luffWeight += strip.areaFrac * Math.min(1, (0.16 - alpha) / 0.14);
    }
    if (sAbsAwa < 1.9 && alpha > 0.40) {
      stallWeight += strip.areaFrac * Math.max(stallFactor, (alpha - 0.40) / 0.25);
    }
  }

  return {
    driveForceN: totalDriveN,
    sideForceN: -tackSign * totalSideN,
    boomMag,
    midAlpha,
    luffFrac: Math.max(0, Math.min(1, luffWeight)),
    stallFrac: Math.max(0, Math.min(1, stallWeight)),
    awa: refAwa,
    absAwa: absRefAwa,
    tackSign
  };
}

/** Hydrodynamic forward drag force (Newtons) for an Optimist pram hull (displacement + wave + semi-planing). */
function evalHullForwardDragN(vFwd: number, daggerDepth: number, absVSide: number): number {
  // Flat 1.02m stern transom creates heavy drag when drifting astern (vFwd < 0).
  const baseFriction = vFwd < 0 ? 52.0 : 9.4 + 4.2 * daggerDepth;
  const viscous = baseFriction * vFwd * Math.abs(vFwd);
  // Wave-making drag peaks around hull speed (~3.56 kts / 1.83 m/s), easing slightly as flat bottom semi-planes.
  const vPos = Math.max(0, vFwd);
  const froudeRatio = vPos / HULL_SPEED_MS;
  const planingRelief = 1 / (1 + 0.45 * Math.max(0, vPos - 1.90) * Math.max(0, vPos - 1.90));
  const waveDrag = 9.8 * vPos * Math.pow(froudeRatio, 3.2) * planingRelief;
  // Induced drag from leeway (sideslipping hull & daggerboard).
  const leewayDrag = 16.0 * absVSide * absVSide * (0.4 + 0.6 * daggerDepth);
  return viscous + waveDrag + (vFwd >= 0 ? leewayDrag : -leewayDrag);
}

/** Solves equilibrium boat speed (m/s) for a given forward driving force (Newtons) via fast Newton/bisection. */
function solveEquilibriumSpeedMs(driveForceN: number, daggerDepth: number): number {
  if (driveForceN <= 0.1) return 0;
  let lo = 0;
  let hi = 4.5;
  for (let i = 0; i < 12; i++) {
    const mid = 0.5 * (lo + hi);
    if (evalHullForwardDragN(mid, daggerDepth, 0) < driveForceN) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function createBoatPhysics(id: string, x: number, z: number, heading = 0): BoatPhysicsState {
  return {
    id,
    x,
    z,
    vx: 0,
    vz: 0,
    heading,
    angularVelocity: 0,
    speed: 0,
    heel: 0,
    pitch: 0,
    rudder: 0,
    sailSheet: 0.35,
    sailAngle: 0.3,
    daggerNotch: 4,
    telltaleInner: 'streaming',
    telltaleOuter: 'streaming',
    luffAmount: 0,
    sailEfficiency: 0.85,
    speedRatio: 0,
    legSpeedRatio: 0,
    awa: 0.7,
    ghost: false
  };
}

/**
 * Realistic peak Optimist speed (m/s) for the day's wind speed (knots) on a beam reach.
 * Scales from ~2.5 kts (1.3 m/s) in 5 kts breeze through ~4.5 kts (2.3 m/s) in 12 kts
 * up to ~5.8 kts (3.0 m/s) semi-planing in 20 kts.
 */
export function computeWindMaxSpeedMs(windSpeedKts: number): number {
  const kts = Math.max(2, Math.min(24, windSpeedKts));
  return 0.55 + 0.175 * kts - 0.0024 * kts * kts;
}

/**
 * Computes optimal sail sheet (0..1) that maximizes forward drive for a given apparent wind angle |awa| (rad).
 */
export function computeIdealSheet(absAwa: number): number {
  if (absAwa <= 0.36) return 0.15;
  if (absAwa >= 2.05) return 1.0;
  const targetBoom = Math.max(MIN_BOOM_RAD, Math.min(MAX_BOOM_RAD, absAwa - 0.30));
  return Math.max(0, Math.min(1, (targetBoom - MIN_BOOM_RAD) / (MAX_BOOM_RAD - MIN_BOOM_RAD)));
}

export function stepBoatPhysics(
  boat: BoatPhysicsState,
  input: BoatInput,
  dtSeconds: number,
  timeSeconds: number,
  windSeed = 0,
  windShadowFactor = 1.0
): void {
  const dt = Math.min(0.05, Math.max(0.001, dtSeconds));

  if (boat.ghost) {
    boat.vx *= Math.pow(0.25, dt);
    boat.vz *= Math.pow(0.25, dt);
    boat.x += boat.vx * dt;
    boat.z += boat.vz * dt;
    boat.speed = Math.hypot(boat.vx, boat.vz);
    boat.heel *= Math.pow(0.15, dt);
    return;
  }

  // Daggerboard discrete notch step (0 = 0% raised, 4 = 100% lowered).
  if (input.daggerDelta !== 0) {
    boat.daggerNotch = Math.max(0, Math.min(4, boat.daggerNotch + input.daggerDelta));
  }

  // Sail trim: sheet = +1 (caçar / pull in -> lower sailSheet), -1 (folgar / ease out -> higher sailSheet).
  if (input.sheet !== 0) {
    boat.sailSheet = Math.max(0.0, Math.min(1.0, boat.sailSheet - input.sheet * SHEET_RATE * dt));
  }

  // Rudder with smooth auto-centering when steering input is released.
  if (input.steer !== 0) {
    boat.rudder = Math.max(-MAX_RUDDER_RAD, Math.min(MAX_RUDDER_RAD, boat.rudder + input.steer * RUDDER_RATE * dt));
  } else {
    const returnStep = RUDDER_RETURN_RATE * dt;
    if (Math.abs(boat.rudder) <= returnStep) {
      boat.rudder = 0;
    } else {
      boat.rudder -= Math.sign(boat.rudder) * returnStep;
    }
  }

  const fwdX = Math.sin(boat.heading);
  const fwdZ = -Math.cos(boat.heading);
  const rightX = Math.cos(boat.heading);
  const rightZ = Math.sin(boat.heading);

  const wind = sampleWind(boat.x, boat.z, timeSeconds, windSeed);
  // Apply aerodynamic dirty-air wind shadow (vento sujo) when sailing in a windward boat's wake.
  const effWindSpeed = wind.speedMs * windShadowFactor;
  // True wind blows FROM wind.fromRad (0 = from -Z toward +Z).
  const twx = -Math.sin(wind.fromRad) * effWindSpeed;
  const twz = Math.cos(wind.fromRad) * effWindSpeed;

  // 1. Granular 5-strip aerodynamic integration (vertical wind shear + natural leech twist).
  const aero = evalGranularSailForces(twx, twz, boat.vx, boat.vz, boat.heading, boat.sailSheet);
  boat.awa = aero.awa;
  const absAwa = aero.absAwa;
  const tackSign = aero.tackSign;

  const idealSheet = computeIdealSheet(absAwa);
  const idealAero = evalGranularSailForces(twx, twz, boat.vx, boat.vz, boat.heading, idealSheet);

  // Boom swings to leeward (opposite sign of wind side).
  const targetSailAngle = -tackSign * aero.boomMag;
  boat.sailAngle += (targetSailAngle - boat.sailAngle) * Math.min(1, dt * 11);

  // 2. Sail efficiency, luffing and telltales directly driven by granular strip AoA.
  const bestDriveN = Math.max(1.0, idealAero.driveForceN);
  const sailEfficiency =
    idealAero.driveForceN <= 1.5
      ? 0
      : Math.max(0, Math.min(1, Math.max(0, aero.driveForceN) / bestDriveN));

  let luffAmount = 0;
  let telltaleInner: TelltaleState = 'streaming';
  let telltaleOuter: TelltaleState = 'streaming';

  if (absAwa < 0.36 || aero.midAlpha < 0.05) {
    // In irons or completely luffing (zero angle of attack): sail flutters, no lift.
    luffAmount = 1.0;
    telltaleInner = 'luffing';
    telltaleOuter = 'luffing';
  } else if (absAwa <= 1.92) {
    // Airfoil regime (upwind to broad reach): telltales read granular flow attachment.
    if (aero.luffFrac > 0.12) {
      luffAmount = Math.min(1, aero.luffFrac * 1.25);
      telltaleInner = 'luffing';
      telltaleOuter = aero.luffFrac > 0.65 ? 'luffing' : 'streaming';
    } else if (aero.stallFrac > 0.16) {
      luffAmount = 0;
      telltaleInner = 'streaming';
      telltaleOuter = 'stalled';
    } else {
      luffAmount = 0;
      telltaleInner = 'streaming';
      telltaleOuter = 'streaming';
    }
  } else {
    // Deep downwind / running regime (>110 deg): sail works as drag/parachute; easing increases drive.
    luffAmount = 0;
    telltaleInner = 'streaming';
    telltaleOuter = boat.sailSheet < 0.72 ? 'stalled' : 'streaming';
  }

  boat.luffAmount = luffAmount;
  boat.sailEfficiency = sailEfficiency;
  boat.telltaleInner = telltaleInner;
  boat.telltaleOuter = telltaleOuter;

  // 3. Heel reduces effective projected sail area (cos(heel)^1.2) just like a real Optimist.
  const heelCos = Math.pow(Math.cos(boat.heel), 1.2);
  const driveForceN = aero.driveForceN * heelCos;
  const sideForceN = aero.sideForceN * heelCos;

  // 4. Daggerboard (bolina) 5-notch hydrodynamic trade-off:
  // Lowered (4) gives strong lateral keel lift/resistance (minimal upwind leeway) at slight extra wetted drag.
  // Raised (0) minimizes wetted drag downwind (faster run) but allows heavy leeway upwind.
  const daggerDepth = boat.daggerNotch / 4;
  const lateralKeelCoeff = 24.0 + 420.0 * daggerDepth;

  // Heeling moment from aerodynamic side force vs hull/hiker righting moment.
  const targetHeel = Math.max(
    -MAX_HEEL_RAD,
    Math.min(MAX_HEEL_RAD, (sideForceN / 260) * (0.72 + 0.28 * daggerDepth))
  );
  boat.heel += (targetHeel - boat.heel) * Math.min(1, dt * 4.5);

  // 5. Wave interaction: real gravitational slope surfing (-g * sin(theta)) & orbital velocity.
  const wave = sampleOceanWave(boat.x, boat.z, timeSeconds);
  const slopeAlong = wave.slopeX * fwdX + wave.slopeZ * fwdZ;
  const slopeAngle = Math.atan(slopeAlong);
  const wavePitch = -slopeAngle * 0.85;
  boat.pitch += (wavePitch - boat.pitch) * Math.min(1, dt * 6.0);
  const waveRoll = (wave.slopeX * rightX + wave.slopeZ * rightZ) * 0.35;
  boat.heel = Math.max(-MAX_HEEL_RAD, Math.min(MAX_HEEL_RAD, boat.heel + waveRoll * dt * 2.0));

  const vRelX = boat.vx - wave.orbitalVx;
  const vRelZ = boat.vz - wave.orbitalVz;
  const vFwd = vRelX * fwdX + vRelZ * fwdZ;
  const vSide = vRelX * rightX + vRelZ * rightZ;

  // 6. Real F = m * a longitudinal & lateral integration (Newtons / 68 kg).
  const hullDragN = evalHullForwardDragN(vFwd, daggerDepth, Math.abs(vSide));
  // Mild realistic rudder drag so tacking carries momentum smoothly onto the opposite tack.
  const rudderDragN = Math.abs(boat.rudder) * 11.0 * Math.max(0, vFwd) * Math.max(0, vFwd);
  const gravitySlopeN = -TOTAL_MASS_KG * 9.81 * Math.sin(slopeAngle) * 0.95;
  const netFwdAccel = (driveForceN - hullDragN - rudderDragN + gravitySlopeN) / TOTAL_MASS_KG;

  // Lateral hydrodynamic resistance (keel/daggerboard + hull sides).
  const lateralDragN = lateralKeelCoeff * vSide * (0.65 + Math.abs(vFwd) * 0.85 + Math.abs(vSide));
  const netSideAccel = (sideForceN - lateralDragN) / TOTAL_MASS_KG;

  const newVFwd = Math.max(-0.55, Math.min(4.2, vFwd + netFwdAccel * dt));
  const newVSide = Math.max(-1.6, Math.min(1.6, vSide + netSideAccel * dt));

  const flowSpeed = Math.max(0.55, Math.abs(newVFwd) + 0.25);
  const targetYawRate = boat.rudder * 1.25 * Math.min(1.75, flowSpeed / 1.45);
  boat.angularVelocity += (targetYawRate - boat.angularVelocity) * Math.min(1, dt * 7.5);
  boat.heading = normalizeAngle(boat.heading + boat.angularVelocity * dt);

  const nextFwdX = Math.sin(boat.heading);
  const nextFwdZ = -Math.cos(boat.heading);
  const nextRightX = Math.cos(boat.heading);
  const nextRightZ = Math.sin(boat.heading);

  boat.vx = nextFwdX * newVFwd + nextRightX * newVSide + wave.orbitalVx;
  boat.vz = nextFwdZ * newVFwd + nextRightZ * newVSide + wave.orbitalVz;
  boat.x += boat.vx * dt;
  boat.z += boat.vz * dt;
  boat.speed = Math.hypot(boat.vx, boat.vz);

  // 7. Telemetry ratios: speed vs day's max & speed vs optimal achievable speed for THIS heading/wind.
  const windKts = effWindSpeed * 1.943844;
  const dayMaxSpeedMs = computeWindMaxSpeedMs(windKts);
  boat.speedRatio = Math.max(0, Math.min(1.2, boat.speed / Math.max(0.4, dayMaxSpeedMs)));

  const optimalDagger = absAwa < 1.2 ? 1.0 : absAwa > 2.1 ? 0.0 : 0.5;
  const optimalDriveN = Math.max(0, idealAero.driveForceN);
  const legMaxSpeedMs = Math.max(0.35, solveEquilibriumSpeedMs(optimalDriveN, optimalDagger));
  boat.legSpeedRatio =
    idealAero.driveForceN <= 2.0
      ? 0
      : Math.max(0, Math.min(1.25, boat.speed / legMaxSpeedMs));
}

/**
 * Computes aerodynamic wind-shadow attenuation (0.72..1.0) cast by windward boats
 * within ~18m downwind cone (sailing equivalent of slipstream/dirty air).
 */
export function computeWindShadowFactor(
  target: BoatPhysicsState,
  allBoats: readonly BoatPhysicsState[],
  windFromRad: number
): number {
  const downX = -Math.sin(windFromRad);
  const downZ = Math.cos(windFromRad);
  const perpX = Math.cos(windFromRad);
  const perpZ = Math.sin(windFromRad);
  let factor = 1.0;

  for (const other of allBoats) {
    if (other.id === target.id || other.ghost) continue;
    const dx = target.x - other.x;
    const dz = target.z - other.z;
    const alongDown = dx * downX + dz * downZ;
    if (alongDown < 1.5 || alongDown > 18.0) continue;
    const lateral = Math.abs(dx * perpX + dz * perpZ);
    const coneHalfW = 1.6 + alongDown * 0.14;
    if (lateral < coneHalfW) {
      const strength = (1 - alongDown / 18.0) * (1 - lateral / coneHalfW);
      factor = Math.min(factor, 1 - strength * 0.28);
    }
  }
  return factor;
}

interface Vec2 {
  x: number;
  z: number;
}

function getBoatWorldPolygon(boat: BoatPhysicsState): Vec2[] {
  const fwdX = Math.sin(boat.heading);
  const fwdZ = -Math.cos(boat.heading);
  const rightX = Math.cos(boat.heading);
  const rightZ = Math.sin(boat.heading);
  const pts: Vec2[] = new Array(OPTIMIST_HULL_POLYGON.length);
  for (let i = 0; i < OPTIMIST_HULL_POLYGON.length; i++) {
    const [lx, lz] = OPTIMIST_HULL_POLYGON[i]!;
    pts[i] = {
      x: boat.x + lx * rightX - lz * fwdX,
      z: boat.z + lx * rightZ - lz * fwdZ
    };
  }
  return pts;
}

function hasSeparatingAxis(poly1: readonly Vec2[], poly2: readonly Vec2[]): boolean {
  const len = poly1.length;
  for (let i = 0; i < len; i++) {
    const p1 = poly1[i]!;
    const p2 = poly1[(i + 1) % len]!;
    // Outward edge normal in (x, z)
    const nx = p2.z - p1.z;
    const nz = -(p2.x - p1.x);

    let min1 = Infinity;
    let max1 = -Infinity;
    for (let k = 0; k < poly1.length; k++) {
      const p = poly1[k]!;
      const proj = p.x * nx + p.z * nz;
      if (proj < min1) min1 = proj;
      if (proj > max1) max1 = proj;
    }

    let min2 = Infinity;
    let max2 = -Infinity;
    for (let k = 0; k < poly2.length; k++) {
      const p = poly2[k]!;
      const proj = p.x * nx + p.z * nz;
      if (proj < min2) min2 = proj;
      if (proj > max2) max2 = proj;
    }

    if (max1 < min2 || max2 < min1) {
      return true;
    }
  }
  return false;
}

/** Exact convex-polygon SAT overlap test between two Optimist hulls. */
export function boatsCollide(a: BoatPhysicsState, b: BoatPhysicsState): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const broad = HULL_BOUNDING_RADIUS_M * 2;
  if (dx * dx + dz * dz >= broad * broad) return false;

  const polyA = getBoatWorldPolygon(a);
  const polyB = getBoatWorldPolygon(b);
  return !hasSeparatingAxis(polyA, polyB) && !hasSeparatingAxis(polyB, polyA);
}

/** Exact convex-polygon vs circle contact test for a boat hull and a cylindrical buoy. */
function collideHullWithBuoy(
  boat: BoatPhysicsState,
  buoy: BuoyDef
): { nx: number; nz: number; penetration: number } | null {
  const dx = buoy.x - boat.x;
  const dz = buoy.z - boat.z;
  const broad = HULL_BOUNDING_RADIUS_M + buoy.radius;
  if (dx * dx + dz * dz >= broad * broad) return null;

  const fwdX = Math.sin(boat.heading);
  const fwdZ = -Math.cos(boat.heading);
  const rightX = Math.cos(boat.heading);
  const rightZ = Math.sin(boat.heading);

  // Buoy center in boat-local (x = starboard, z = aft) coordinates.
  const localX = dx * rightX + dz * rightZ;
  const localZ = -(dx * fwdX + dz * fwdZ);

  let inside = true;
  let minDistSq = Infinity;
  let closestX = 0;
  let closestZ = 0;
  let nearestOutNx = 0;
  let nearestOutNz = -1;

  const len = OPTIMIST_HULL_POLYGON.length;
  for (let i = 0; i < len; i++) {
    const [x0, z0] = OPTIMIST_HULL_POLYGON[i]!;
    const [x1, z1] = OPTIMIST_HULL_POLYGON[(i + 1) % len]!;
    const ex = x1 - x0;
    const ez = z1 - z0;
    const cross = ex * (localZ - z0) - ez * (localX - x0);
    if (cross < 0) inside = false;

    const edgeLenSq = ex * ex + ez * ez;
    const t = Math.max(0, Math.min(1, ((localX - x0) * ex + (localZ - z0) * ez) / edgeLenSq));
    const cx = x0 + t * ex;
    const cz = z0 + t * ez;
    const cdx = localX - cx;
    const cdz = localZ - cz;
    const d2 = cdx * cdx + cdz * cdz;
    if (d2 < minDistSq) {
      minDistSq = d2;
      closestX = cx;
      closestZ = cz;
      const edgeLen = Math.sqrt(edgeLenSq);
      nearestOutNx = ez / edgeLen;
      nearestOutNz = -ex / edgeLen;
    }
  }

  if (!inside && minDistSq >= buoy.radius * buoy.radius) {
    return null;
  }

  let pushLocalX: number;
  let pushLocalZ: number;
  let penetration: number;

  if (inside) {
    // Push boat opposite to nearest outward edge normal so buoy exits cleanly.
    const distToEdge = Math.sqrt(minDistSq);
    pushLocalX = -nearestOutNx;
    pushLocalZ = -nearestOutNz;
    penetration = distToEdge + buoy.radius;
  } else {
    const dist = Math.sqrt(minDistSq);
    if (dist < 0.0001) {
      pushLocalX = -nearestOutNx;
      pushLocalZ = -nearestOutNz;
    } else {
      // Direction from buoy center toward closest point on hull (pushes boat away from buoy).
      pushLocalX = (closestX - localX) / dist;
      pushLocalZ = (closestZ - localZ) / dist;
    }
    penetration = buoy.radius - dist;
  }

  const worldNx = pushLocalX * rightX - pushLocalZ * fwdX;
  const worldNz = pushLocalX * rightZ - pushLocalZ * fwdZ;
  return { nx: worldNx, nz: worldNz, penetration };
}

/**
 * Resolves buoy touches and boat-to-boat collisions with exact Optimist hull geometry (SAT)
 * and sailing right-of-way:
 * 1) Port tack gives way to Starboard tack.
 * 2) Same tack overlapped: Windward boat gives way to Leeward boat.
 * 3) Clear astern: Overtaking boat gives way to boat ahead.
 */
export function resolveCollisions(
  boats: BoatPhysicsState[],
  cooldowns: Map<string, number>,
  nowMs: number,
  windFromRad: number,
  buoys: readonly BuoyDef[] = COURSE_BUOYS
): CollisionHit[] {
  const hits: CollisionHit[] = [];

  // 1. Exact hull-vs-cylinder buoy touches.
  for (const b of boats) {
    if (b.ghost) continue;
    for (const buoy of buoys) {
      const contact = collideHullWithBuoy(b, buoy);
      if (contact) {
        const push = contact.penetration + 0.12;
        b.x += contact.nx * push;
        b.z += contact.nz * push;
        b.vx = b.vx * 0.55 + contact.nx * 0.9;
        b.vz = b.vz * 0.55 + contact.nz * 0.9;

        const key = `buoy:${b.id}:${buoy.id}`;
        const last = cooldowns.get(key) ?? 0;
        if (nowMs - last >= COLLISION_COOLDOWN_MS) {
          cooldowns.set(key, nowMs);
          hits.push({ offenderId: b.id, reason: 'buoy', addedSeconds: PENALTY_SECONDS });
        }
      }
    }
  }

  // 2. Exact hull-vs-hull (SAT) boat-to-boat collisions: no physical repulsion/bounce so boats pass
  // cleanly through each other without latency rubber-banding; overlap still arbitrates right-of-way
  // and applies +15s penalty.
  const windUpX = Math.sin(windFromRad);
  const windUpZ = -Math.cos(windFromRad);

  for (let i = 0; i < boats.length; i++) {
    const a = boats[i]!;
    if (a.ghost) continue;
    for (let j = i + 1; j < boats.length; j++) {
      const b = boats[j]!;
      if (b.ghost) continue;

      if (boatsCollide(a, b)) {
        const pairKey = a.id < b.id ? `boat:${a.id}:${b.id}` : `boat:${b.id}:${a.id}`;
        const last = cooldowns.get(pairKey) ?? 0;
        if (nowMs - last >= COLLISION_COOLDOWN_MS) {
          cooldowns.set(pairKey, nowMs);
          const offender = pickCollisionOffender(a, b, windUpX, windUpZ);
          hits.push({ offenderId: offender.id, reason: 'collision', addedSeconds: PENALTY_SECONDS });
        }
      }
    }
  }

  return hits;
}

function pickCollisionOffender(
  a: BoatPhysicsState,
  b: BoatPhysicsState,
  windUpX: number,
  windUpZ: number
): BoatPhysicsState {
  const aStarboard = a.awa >= 0;
  const bStarboard = b.awa >= 0;

  // Rule 10: Opposite tacks -> Port gives way to Starboard.
  if (aStarboard !== bStarboard) {
    return aStarboard ? b : a;
  }

  // Rule 12: Clear astern / overtaking -> boat behind gives way.
  const aFwdX = Math.sin(a.heading);
  const aFwdZ = -Math.cos(a.heading);
  const relAlongA = (b.x - a.x) * aFwdX + (b.z - a.z) * aFwdZ;
  if (Math.abs(relAlongA) > 1.35) {
    return relAlongA > 0 ? a : b;
  }

  // Rule 11: Same tack overlapped -> Windward boat gives way to Leeward boat.
  const aWindwardProj = a.x * windUpX + a.z * windUpZ;
  const bWindwardProj = b.x * windUpX + b.z * windUpZ;
  return aWindwardProj >= bWindwardProj ? a : b;
}
