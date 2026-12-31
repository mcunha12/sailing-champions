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
const SHEET_RATE = 0.62;
const MAX_BOOM_RAD = 1.42;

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
 * Maximum boat speed (m/s) allowed by the day's wind speed (knots) for an Optimist.
 * Scales smoothly from light air (~2.0 m/s at 5 kts) through hull speed (~3.9 m/s at 12 kts)
 * up to planing breeze (~5.4 m/s at 20 kts).
 */
export function computeWindMaxSpeedMs(windSpeedKts: number): number {
  const kts = Math.max(2, Math.min(24, windSpeedKts));
  return 0.95 + 0.31 * kts - 0.0042 * kts * kts;
}

/**
 * Computes ideal sail sheet (0.08 tight .. 1.0 eased) for a given apparent wind angle |awa| (rad).
 */
export function computeIdealSheet(absAwa: number): number {
  const norm = Math.max(0, Math.min(1, (absAwa - 0.55) / (Math.PI - 0.55)));
  return 0.12 + norm * 0.86;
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
    boat.sailSheet = Math.max(0.08, Math.min(1.0, boat.sailSheet - input.sheet * SHEET_RATE * dt));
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

  // Apparent wind vector (airflow felt on boat) = true wind - boat velocity.
  const awx = twx - boat.vx;
  const awz = twz - boat.vz;

  // Direction apparent wind comes FROM in world coordinates (0 = from -Z).
  const awFromWorld = Math.atan2(-awx, awz);
  // Relative angle from bow: > 0 means wind from starboard, < 0 means wind from port.
  const awa = normalizeAngle(awFromWorld - boat.heading);
  boat.awa = awa;

  const absAwa = Math.abs(awa);
  const tackSign = awa >= 0 ? 1 : -1;
  const maxBoom = boat.sailSheet * MAX_BOOM_RAD;
  const boomMagnitude = Math.min(maxBoom, Math.max(0.04, absAwa - 0.08));
  // Boom swings to leeward (opposite sign of wind side).
  const targetSailAngle = -tackSign * boomMagnitude;
  boat.sailAngle += (targetSailAngle - boat.sailAngle) * Math.min(1, dt * 10);

  // 1. Maximum boat speed determined by the day's wind speed (knots) & point of sail polar.
  const windKts = effWindSpeed * 1.943844;
  const dayMaxSpeedMs = computeWindMaxSpeedMs(windKts);

  // Point-of-sail polar factor (0 in irons, ~0.78 close-hauled, 1.0 beam/broad reach, ~0.88 dead run).
  let polarFactor = 0.0;
  if (absAwa < 0.44) {
    polarFactor = 0.04;
  } else if (absAwa < 0.85) {
    polarFactor = 0.04 + ((absAwa - 0.44) / 0.41) * 0.74;
  } else if (absAwa < 2.25) {
    const reachCurve = Math.sin(((absAwa - 0.85) / 1.40) * Math.PI);
    polarFactor = 0.78 + 0.22 * reachCurve;
  } else {
    polarFactor = 0.88 - ((absAwa - 2.25) / (Math.PI - 2.25)) * 0.06;
  }

  // 2. Sail trim vs wind -> % utilization (sailEfficiency in 0..1) + telltales!
  const idealSheet = computeIdealSheet(absAwa);
  const sheetError = boat.sailSheet - idealSheet; // > 0 = too eased (luffing), < 0 = too tight (stalled)
  const absSheetErr = Math.abs(sheetError);

  let sailEfficiency = 1.0;
  let luffAmount = 0;
  let telltaleInner: TelltaleState = 'streaming';
  let telltaleOuter: TelltaleState = 'streaming';

  if (absAwa < 0.44) {
    // In irons (proa ao vento): sail luffs heavily, near-zero efficiency.
    sailEfficiency = 0.06;
    luffAmount = 1.0;
    telltaleInner = 'luffing';
    telltaleOuter = 'luffing';
  } else if (absSheetErr <= 0.08) {
    // Sweet spot: 94%..100% of wind max speed, both telltales streaming cleanly!
    sailEfficiency = 1.0 - (absSheetErr / 0.08) * 0.06;
    luffAmount = 0;
    telltaleInner = 'streaming';
    telltaleOuter = 'streaming';
  } else if (sheetError > 0.08) {
    // Over-eased (muito folgada): efficiency drops, inner telltale luffs & sail flutters.
    const excess = Math.min(1, (sheetError - 0.08) / 0.55);
    sailEfficiency = Math.max(0.16, 0.94 - excess * 0.78);
    luffAmount = Math.min(1, excess * 1.15);
    telltaleInner = 'luffing';
    telltaleOuter = excess > 0.55 ? 'luffing' : 'streaming';
  } else {
    // Over-sheeted (muito caçada/apertada): efficiency drops, outer telltale stalls & heel increases.
    const excess = Math.min(1, (-sheetError - 0.08) / 0.55);
    sailEfficiency = Math.max(0.24, 0.94 - excess * 0.70);
    luffAmount = 0;
    telltaleInner = 'streaming';
    telltaleOuter = 'stalled';
  }

  boat.luffAmount = luffAmount;
  boat.sailEfficiency = sailEfficiency;
  boat.telltaleInner = telltaleInner;
  boat.telltaleOuter = telltaleOuter;

  // Daggerboard (bolina) 5-notch trade-off:
  // Upwind needs lowered daggerboard (4) to prevent leeway; downwind rewards raised daggerboard (0..1) with less drag.
  const daggerDepth = boat.daggerNotch / 4;
  const isUpwind = absAwa < 1.15;
  const isDownwind = absAwa > 2.05;
  let daggerSpeedFactor = 1.0;
  if (isUpwind) {
    daggerSpeedFactor = 0.76 + 0.24 * daggerDepth;
  } else if (isDownwind) {
    daggerSpeedFactor = 1.06 - 0.16 * daggerDepth;
  } else {
    daggerSpeedFactor = 1.02 - Math.abs(daggerDepth - 0.5) * 0.10;
  }

  const lateralKeelFactor = 0.22 + 0.78 * daggerDepth;
  const sidePower = (0.35 + 0.65 * sailEfficiency) * (sheetError < -0.08 ? 1.22 : 1.0);
  const sideForce = -tackSign * Math.sin(absAwa) * sidePower * (effWindSpeed * effWindSpeed) * 2.1;

  // Heeling from lateral force, clamped safely so Optimist never capsizes.
  const targetHeel = Math.max(-MAX_HEEL_RAD, Math.min(MAX_HEEL_RAD, (sideForce / 145) * (0.65 + 0.35 * daggerDepth)));
  boat.heel += (targetHeel - boat.heel) * Math.min(1, dt * 4.5);

  const excessHeel = Math.max(0, Math.abs(boat.heel) - 0.38);
  const heelEfficiency = Math.max(0.72, 1 - excessHeel * 1.1);

  // Target equilibrium speed on flat water = dayMaxSpeed * polar * sailEfficiency * dagger * heel.
  const targetFlatSpeed = dayMaxSpeedMs * polarFactor * sailEfficiency * daggerSpeedFactor * heelEfficiency;

  // Wave interaction: real gravitational slope surfing & orbital inertia!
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

  // Smooth hydrodynamic inertia toward targetFlatSpeed + real wave-slope gravity (-g * sin(theta)).
  const hullMass = 72;
  const speedResponseRate = 0.92; // realistic ~2.5s acceleration inertia
  const rudderBrake = Math.abs(boat.rudder) * 0.42 * Math.max(0, vFwd);
  const gravitySlopeAccel = -9.81 * Math.sin(slopeAngle) * 1.15;
  const climbBrake = Math.max(0, slopeAlong) * 0.45 * Math.max(0, vFwd);
  const netFwdAccel = (targetFlatSpeed - vFwd) * speedResponseRate + gravitySlopeAccel - rudderBrake - climbBrake;

  const lateralDrag = (18 + 110 * lateralKeelFactor) * vSide;
  const netSideAccel = (sideForce * (1.05 - 0.55 * lateralKeelFactor) - lateralDrag) / hullMass;

  const newVFwd = Math.max(-0.6, Math.min(dayMaxSpeedMs * 1.25, vFwd + netFwdAccel * dt));
  const newVSide = vSide + netSideAccel * dt;

  const flowSpeed = Math.max(0.75, Math.abs(newVFwd) + 0.35);
  const targetYawRate = boat.rudder * 1.18 * Math.min(1.8, flowSpeed / 1.8);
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
  boat.speedRatio = Math.max(0, Math.min(1.2, boat.speed / Math.max(0.5, dayMaxSpeedMs)));
  const optimalDaggerFactor = isUpwind ? 1.0 : isDownwind ? 1.06 : 1.02;
  const legMaxSpeedMs = dayMaxSpeedMs * Math.max(0.28, polarFactor) * optimalDaggerFactor;
  boat.legSpeedRatio = Math.max(0, Math.min(1.25, boat.speed / Math.max(0.5, legMaxSpeedMs)));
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
