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
  awa: number;
  ghost: boolean;
}

export interface CollisionHit {
  offenderId: string;
  reason: PenaltyReason;
  addedSeconds: number;
}

export const BOAT_RADIUS_M = 1.3;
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
    awa: 0.7,
    ghost: false
  };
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
  const awSpeed = Math.hypot(awx, awz);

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

  const aoa = absAwa - boomMagnitude;

  // Aerodynamic lift & drag polar for Optimist sprit sail.
  let liftCoeff = 0;
  let dragCoeff = 0.08;
  let luffAmount = 0;
  let telltaleInner: TelltaleState = 'streaming';
  let telltaleOuter: TelltaleState = 'streaming';

  if (absAwa < 0.44) {
    // In irons (proa ao vento): sail luffs heavily, almost no drive.
    luffAmount = 1.0;
    liftCoeff = 0.05;
    dragCoeff = 0.45;
    telltaleInner = 'luffing';
    telltaleOuter = 'luffing';
  } else if (absAwa > 2.35) {
    // Running downwind (popa): pure drag push, best when eased out.
    const easeFactor = Math.min(1, boomMagnitude / 1.15);
    liftCoeff = 0.18 * easeFactor;
    dragCoeff = 0.35 + 0.95 * easeFactor;
    luffAmount = easeFactor < 0.45 ? 0.35 : 0;
    telltaleInner = easeFactor > 0.55 ? 'streaming' : 'stalled';
    telltaleOuter = 'streaming';
  } else {
    // Upwind & reaching: airfoil lift peaks around aoa = 0.28 rad (~16 deg).
    if (aoa < 0.14) {
      luffAmount = Math.min(1, (0.14 - aoa) / 0.14);
      liftCoeff = Math.max(0.08, 0.95 * (1 - luffAmount * 0.85));
      dragCoeff = 0.12 + luffAmount * 0.22;
      telltaleInner = 'luffing';
      telltaleOuter = 'streaming';
    } else if (aoa <= 0.52) {
      const peak = 1 - Math.abs(aoa - 0.30) / 0.48;
      liftCoeff = 1.05 + 0.45 * Math.max(0, peak);
      dragCoeff = 0.12 + 0.18 * (aoa / 0.52);
      telltaleInner = 'streaming';
      telltaleOuter = 'streaming';
    } else {
      const stall = Math.min(1, (aoa - 0.52) / 0.75);
      liftCoeff = Math.max(0.28, 1.15 - stall * 0.78);
      dragCoeff = 0.28 + stall * 0.65;
      telltaleInner = 'streaming';
      telltaleOuter = 'stalled';
    }
  }

  boat.luffAmount = luffAmount;
  boat.telltaleInner = telltaleInner;
  boat.telltaleOuter = telltaleOuter;

  const qAir = 0.5 * 1.225 * awSpeed * awSpeed * 3.5; // Optimist 3.5 m² sail area
  const liftForce = qAir * liftCoeff;
  const dragForce = qAir * dragCoeff;

  // Project aerodynamic forces onto boat forward and lateral (starboard) axes.
  let thrust = liftForce * Math.sin(absAwa) - dragForce * Math.cos(absAwa);
  // Downwind push when running deep.
  if (absAwa > 2.2) {
    thrust = Math.max(thrust, dragForce * Math.cos(Math.PI - absAwa) * 0.92);
  }
  const sideForce = -tackSign * (liftForce * Math.cos(absAwa) + dragForce * Math.sin(absAwa));

  // Daggerboard (bolina) in 5 discrete notches: 0 (0%) to 4 (100%).
  const daggerDepth = boat.daggerNotch / 4;
  // Lateral resistance prevents leeway upwind; hull + daggerboard drag slows downwind.
  const lateralKeelFactor = 0.22 + 0.78 * daggerDepth;
  const daggerDragCoeff = 0.04 + 0.24 * daggerDepth;

  // Heeling from lateral force, clamped safely so Optimist never capsizes.
  const targetHeel = Math.max(-MAX_HEEL_RAD, Math.min(MAX_HEEL_RAD, (sideForce / 145) * (0.65 + 0.35 * daggerDepth)));
  boat.heel += (targetHeel - boat.heel) * Math.min(1, dt * 4.5);

  // Over-heeling reduces sail efficiency and adds hull form drag.
  const excessHeel = Math.max(0, Math.abs(boat.heel) - 0.36);
  const heelEfficiency = Math.max(0.55, 1 - excessHeel * 1.6);

  // Wave interaction: real gravitational slope surfing & orbital inertia!
  const wave = sampleOceanWave(boat.x, boat.z, timeSeconds);
  // Positive slopeAlong = climbing UP a wave face; negative slopeAlong = surfing DOWN a wave face.
  const slopeAlong = wave.slopeX * fwdX + wave.slopeZ * fwdZ;
  const slopeAngle = Math.atan(slopeAlong);
  const wavePitch = -slopeAngle * 0.85;
  boat.pitch += (wavePitch - boat.pitch) * Math.min(1, dt * 6.0);
  const waveRoll = (wave.slopeX * rightX + wave.slopeZ * rightZ) * 0.35;
  boat.heel = Math.max(-MAX_HEEL_RAD, Math.min(MAX_HEEL_RAD, boat.heel + waveRoll * dt * 2.0));

  // Current boat velocity relative to the moving orbital water surface.
  const vRelX = boat.vx - wave.orbitalVx;
  const vRelZ = boat.vz - wave.orbitalVz;
  const vFwd = vRelX * fwdX + vRelZ * fwdZ;
  const vSide = vRelX * rightX + vRelZ * rightZ;

  // Hydrodynamic forward drag + real gravity component along the wave slope (-m * g * sin(theta)).
  const hullMass = 72; // Optimist hull + sailor ~72 kg
  const gravitySlopeForce = -hullMass * 9.81 * Math.sin(slopeAngle) * 1.15;
  const rudderDrag = Math.abs(boat.rudder) * 2.2 * Math.abs(vFwd);
  // Bow-entry wave resistance only when climbing into an oncoming wave face (slopeAlong > 0).
  const climbResistance = Math.max(0, slopeAlong) * 28 * Math.max(0, vFwd);
  const fwdDrag = (6.8 + 11.5 * daggerDragCoeff) * vFwd * Math.abs(vFwd) + 4.5 * vFwd + rudderDrag + climbResistance;
  const netFwdAccel = (thrust * heelEfficiency + gravitySlopeForce - fwdDrag) / hullMass;

  // Lateral velocity damped strongly when daggerboard is down, slips (leeway) when raised!
  const lateralDrag = (18 + 110 * lateralKeelFactor) * vSide;
  const netSideAccel = (sideForce * (1.05 - 0.55 * lateralKeelFactor) - lateralDrag) / hullMass;

  const newVFwd = Math.max(-0.8, Math.min(6.6, vFwd + netFwdAccel * dt));
  const newVSide = vSide + netSideAccel * dt;

  // Steering: rudder authority scales with water flow over rudder (+ minimal sculling flow).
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

/**
 * Resolves buoy touches and boat-to-boat collisions with sailing right-of-way:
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

  // 1. Buoy touches.
  for (const b of boats) {
    if (b.ghost) continue;
    for (const buoy of buoys) {
      const dx = b.x - buoy.x;
      const dz = b.z - buoy.z;
      const d = Math.hypot(dx, dz);
      const minDist = BOAT_RADIUS_M + buoy.radius;
      if (d < minDist && d > 0.0001) {
        const nx = dx / d;
        const nz = dz / d;
        const push = minDist - d + 0.15;
        b.x += nx * push;
        b.z += nz * push;
        b.vx = b.vx * 0.55 + nx * 0.9;
        b.vz = b.vz * 0.55 + nz * 0.9;

        const key = `buoy:${b.id}:${buoy.id}`;
        const last = cooldowns.get(key) ?? 0;
        if (nowMs - last >= COLLISION_COOLDOWN_MS) {
          cooldowns.set(key, nowMs);
          hits.push({ offenderId: b.id, reason: 'buoy', addedSeconds: PENALTY_SECONDS });
        }
      }
    }
  }

  // 2. Boat-to-boat collisions.
  const windUpX = Math.sin(windFromRad);
  const windUpZ = -Math.cos(windFromRad);

  for (let i = 0; i < boats.length; i++) {
    const a = boats[i]!;
    if (a.ghost) continue;
    for (let j = i + 1; j < boats.length; j++) {
      const b = boats[j]!;
      if (b.ghost) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const minDist = BOAT_RADIUS_M * 2;
      if (d < minDist && d > 0.0001) {
        const nx = dx / d;
        const nz = dz / d;
        const overlap = (minDist - d) * 0.5 + 0.12;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        // Damped bounce.
        a.vx = a.vx * 0.65 - nx * 0.6;
        a.vz = a.vz * 0.65 - nz * 0.6;
        b.vx = b.vx * 0.65 + nx * 0.6;
        b.vz = b.vz * 0.65 + nz * 0.6;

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
