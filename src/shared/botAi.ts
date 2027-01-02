import { getCourseDefinition, type BuoyDef, type CourseState } from './course.ts';
import { computeIdealSheet, normalizeAngle, type BoatPhysicsState } from './physics.ts';
import type { BoatInput, CourseId } from './protocol.ts';
import { sampleWind } from './wind.ts';

export interface BotProfile {
  /** 0.38 (novato) .. 0.88 (experiente) — nunca 1.0 perfeito. */
  skill: number;
  /** Erro fixo de trim da vela (-0.09..+0.09). */
  sheetBias: number;
  /** Amplitude de oscilação humana no trim da vela (0.03..0.10). */
  sheetNoiseAmp: number;
  /** Fase inicial para oscilações orgânicas. */
  noisePhase: number;
  /** Desvio do ângulo ótimo de orça em rad (-0.04..+0.12). */
  pointingOffsetRad: number;
  /** Posição X desejada na linha de largada (-42..+42). */
  startLineX: number;
  /** Faixa Z de espera na pré-largada (18..48 m) para evitar engarrafamento. */
  preStartBandZ: number;
  /** Agressividade na largada (0.35..0.88): distância de segurança antes do 00:00. */
  startAggression: number;
  /** Lado preferido no contravento (-1 esquerda, 0 centro, +1 direita). */
  preferredSide: -1 | 0 | 1;
  /** Largura do corredor de cambada no contravento (34..86 m). */
  tackCorridorHalfW: number;
  /** Folga ao contornar boias (5.0..10.5 m). */
  roundingMargin: number;
  /** Deslocamento Z ao cruzar o gate (-14..+14 m). */
  gateOffsetZ: number;
  /** Deslocamento X ao cruzar a linha de chegada (-30..+30 m). */
  finishOffsetX: number;
  /** Intervalo mínimo entre cambadas (7..13 s). */
  minTackIntervalSec: number;
}

export interface BotRuntimeState {
  profile: BotProfile;
  currentTack: 1 | -1;
  lastTackTimeSec: number;
  lastDaggerChangeSec: number;
  lastDecisionSec: number;
  cachedSteer: -1 | 0 | 1;
  cachedSheet: -1 | 0 | 1;
}

const BOT_NAMES: readonly string[] = [
  'Lucas',
  'Sofia',
  'Pedro',
  'Marina',
  'Gabriel',
  'Clara',
  'Thiago',
  'Laura',
  'Rafael',
  'Camila',
  'Bruno',
  'Helena',
  'Felipe',
  'Beatriz',
  'André',
  'Júlia',
  'Caio',
  'Lívia',
  'Mateus',
  'Manuela',
  'Diego',
  'Isabela',
  'Henrique',
  'Luiza'
];

/** Deterministic PRNG (Mulberry32) seeded per race + bot index so every regatta is different. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickBotNames(count: number, seed: number, takenNicks: Set<string>): string[] {
  const rand = mulberry32(seed * 7919 + 131);
  const pool = [...BOT_NAMES];
  // Fisher-Yates shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  const chosen: string[] = [];
  for (const name of pool) {
    if (chosen.length >= count) break;
    if (!takenNicks.has(name.toLowerCase())) {
      takenNicks.add(name.toLowerCase());
      chosen.push(name);
    }
  }
  let fallback = 1;
  while (chosen.length < count) {
    const name = `Velejador ${fallback++}`;
    if (!takenNicks.has(name.toLowerCase())) {
      takenNicks.add(name.toLowerCase());
      chosen.push(name);
    }
  }
  return chosen;
}

export function createBotRuntime(botIndex: number, totalBots: number, raceSeed: number): BotRuntimeState {
  const rand = mulberry32(raceSeed * 3571 + botIndex * 997 + 17);

  // Bell-like skill spread (0.40..0.88): few rookies, solid mid-fleet, 2-3 strong racers, nobody unbeatable.
  const u = (rand() + rand()) * 0.5;
  const skill = 0.40 + u * 0.48;
  const imperfection = 1 - skill;

  // Distribute start-line positions across the fleet with random jitter so bots don't pile up.
  const slotNorm = totalBots > 1 ? botIndex / (totalBots - 1) : 0.5;
  const startLineX = Math.max(-38, Math.min(38, (slotNorm * 2 - 1) * 36 + (rand() - 0.5) * 10));

  const sideRoll = rand();
  const preferredSide: -1 | 0 | 1 = sideRoll < 0.36 ? -1 : sideRoll < 0.72 ? 1 : 0;

  const profile: BotProfile = {
    skill,
    sheetBias: (rand() * 2 - 1) * (0.04 + imperfection * 0.08),
    sheetNoiseAmp: 0.025 + imperfection * 0.075,
    noisePhase: rand() * Math.PI * 2,
    pointingOffsetRad: -0.02 + rand() * (0.05 + imperfection * 0.09),
    startLineX,
    preStartBandZ: 18 + (botIndex % 4) * 9 + rand() * 4,
    startAggression: 0.35 + skill * 0.45 + (rand() - 0.5) * 0.16,
    preferredSide,
    tackCorridorHalfW: 36 + rand() * 52,
    roundingMargin: 5.5 + rand() * 5.0,
    gateOffsetZ: (rand() * 2 - 1) * 14,
    finishOffsetX: (rand() * 2 - 1) * 30,
    minTackIntervalSec: 7.5 + rand() * 5.5
  };

  return {
    profile,
    currentTack: preferredSide !== 0 ? preferredSide : (rand() < 0.5 ? 1 : -1),
    lastTackTimeSec: -20,
    lastDaggerChangeSec: -10,
    lastDecisionSec: -1,
    cachedSteer: 0,
    cachedSheet: 0
  };
}

function headingToward(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, -(toZ - fromZ));
}

function shouldBotYield(me: BoatPhysicsState, other: BoatPhysicsState, windFromRad: number): boolean {
  const myStarboard = me.awa >= 0;
  const otherStarboard = other.awa >= 0;
  if (myStarboard !== otherStarboard) {
    return !myStarboard; // Port gives way to Starboard
  }
  const myFwdX = Math.sin(me.heading);
  const myFwdZ = -Math.cos(me.heading);
  const relAlong = (other.x - me.x) * myFwdX + (other.z - me.z) * myFwdZ;
  if (Math.abs(relAlong) > 1.5) {
    return relAlong > 0; // Overtaking boat astern gives way
  }
  const windUpX = Math.sin(windFromRad);
  const windUpZ = -Math.cos(windFromRad);
  return me.x * windUpX + me.z * windUpZ >= other.x * windUpX + other.z * windUpZ; // Windward gives way
}

/**
 * Computes steering adjustment (rad) to avoid buoys and predicted boat-to-boat collisions (CPA).
 */
function computeAvoidanceOffset(
  me: BoatPhysicsState,
  allBoats: readonly BoatPhysicsState[],
  windFromRad: number,
  buoys: readonly BuoyDef[]
): { headingOffsetRad: number; urgent: boolean } {
  const fwdX = Math.sin(me.heading);
  const fwdZ = -Math.cos(me.heading);
  const rightX = Math.cos(me.heading);
  const rightZ = Math.sin(me.heading);

  let steerBias = 0;
  let urgent = false;

  // 1. Static buoy avoidance (look ahead 3.4s with generous 5m clearance).
  const lookAheadT = 3.4;
  for (const buoy of buoys) {
    const dx = buoy.x - me.x;
    const dz = buoy.z - me.z;
    const distNow = Math.hypot(dx, dz);
    if (distNow > 18) continue;

    const along = dx * fwdX + dz * fwdZ;
    const lateral = dx * rightX + dz * rightZ;
    const safeClear = buoy.radius + 5.2;
    if (along > -1.2 && along < Math.max(7.0, me.speed * lookAheadT + 3.5) && Math.abs(lateral) < safeClear) {
      const side = lateral >= 0 ? -1 : 1; // Steer away from buoy side
      const strength = (1 - Math.abs(lateral) / safeClear) * (1 - Math.max(0, along) / 18);
      steerBias += side * (0.75 + strength * 0.95);
      if (distNow < buoy.radius + 4.8) urgent = true;
    }
  }

  // 2. Boat-to-boat predictive CPA collision avoidance with right-of-way awareness.
  for (const other of allBoats) {
    if (other.id === me.id || other.ghost) continue;
    const rx = other.x - me.x;
    const rz = other.z - me.z;
    const distSq = rx * rx + rz * rz;
    if (distSq > 22 * 22) continue;

    const rvx = other.vx - me.vx;
    const rvz = other.vz - me.vz;
    const rvSq = rvx * rvx + rvz * rvz;
    const tCpa = rvSq > 0.01 ? Math.max(0, Math.min(4.5, -(rx * rvx + rz * rvz) / rvSq)) : 0;
    const cpaX = rx + rvx * tCpa;
    const cpaZ = rz + rvz * tCpa;
    const cpaDist = Math.hypot(cpaX, cpaZ);

    const mustYield = shouldBotYield(me, other, windFromRad);
    const triggerDist = mustYield ? 7.6 : 4.8; // Even right-of-way boat avoids imminent crash
    if (cpaDist < triggerDist) {
      const latNow = rx * rightX + rz * rightZ;
      const alongNow = rx * fwdX + rz * fwdZ;
      if (alongNow < -2.4 && distSq > 4.2 * 4.2) continue;

      // Steer away from the side where the other boat will pass.
      const awaySign = latNow >= 0 ? -1 : 1;
      const urgency = (1 - cpaDist / triggerDist) * (mustYield ? 1.15 : 0.85);
      steerBias += awaySign * (0.62 + urgency * 0.95);
      if (cpaDist < 3.8 || Math.sqrt(distSq) < 4.8) {
        urgent = true;
      }
    }
  }

  const clamped = Math.max(-1.35, Math.min(1.35, steerBias));
  return { headingOffsetRad: clamped, urgent };
}

/**
 * Computes human-like BoatInput for an AI sailor on the Optimist course.
 */
export function computeBotInput(
  bot: BotRuntimeState,
  boat: BoatPhysicsState,
  course: CourseState,
  allBoats: readonly BoatPhysicsState[],
  isRacing: boolean,
  countdownSeconds: number,
  elapsedSeconds: number,
  windSeed: number,
  courseId: CourseId = 'medio'
): BoatInput {
  if (boat.ghost || course.finished) {
    return { steer: 0, sheet: 0, daggerDelta: 0 };
  }

  const def = getCourseDefinition(courseId);
  const p = bot.profile;
  const wind = sampleWind(boat.x, boat.z, elapsedSeconds, windSeed);
  const windFrom = wind.fromRad;

  const steerUpwindTo = (wpX: number, wpZ: number, corridorCenterX: number): number => {
    const directHeading = headingToward(boat.x, boat.z, wpX, wpZ);
    const relToWind = normalizeAngle(directHeading - windFrom);
    if (Math.abs(relToWind) >= closeHauledAngle - 0.04) {
      return directHeading;
    }
    const distToMark = Math.hypot(wpX - boat.x, wpZ - boat.z);
    const canTack = elapsedSeconds - bot.lastTackTimeSec >= p.minTackIntervalSec;
    const pastLeft = boat.x < corridorCenterX - p.tackCorridorHalfW;
    const pastRight = boat.x > corridorCenterX + p.tackCorridorHalfW;

    const laylineReached =
      (bot.currentTack === 1 && relToWind < -(closeHauledAngle * 0.72)) ||
      (bot.currentTack === -1 && relToWind > closeHauledAngle * 0.72);

    if (canTack) {
      if (laylineReached && distToMark < 180) {
        bot.currentTack = bot.currentTack === 1 ? -1 : 1;
        bot.lastTackTimeSec = elapsedSeconds;
      } else if (bot.currentTack === 1 && pastRight) {
        bot.currentTack = -1;
        bot.lastTackTimeSec = elapsedSeconds;
      } else if (bot.currentTack === -1 && pastLeft) {
        bot.currentTack = 1;
        bot.lastTackTimeSec = elapsedSeconds;
      }
    }
    return normalizeAngle(windFrom + bot.currentTack * closeHauledAngle);
  };

  // Determine desired heading based on race phase & course leg.
  let desiredHeading = boat.heading;
  let desiredSheetOverride: number | null = null;

  const closeHauledAngle = 0.79 + p.pointingOffsetRad; // ~45°..52° off true wind

  if (!isRacing) {
    // --- PRE-START PROCEDURE ---
    if (course.ocs) {
      // Crossed early: immediately turn back behind the start line (z > 10).
      desiredHeading = headingToward(boat.x, boat.z, p.startLineX, 14);
    } else {
      const distToLine = Math.max(0, boat.z);
      const estSpeed = Math.max(1.1, boat.speed * 0.85 + 0.55);
      const approachWindow = 14 + (1 - p.startAggression) * 10;
      const timeToCross = distToLine / estSpeed;

      if (countdownSeconds <= approachWindow && timeToCross >= countdownSeconds - (1.8 - p.startAggression * 1.4)) {
        // Final timed run to the start line at chosen startLineX.
        desiredHeading = headingToward(boat.x, boat.z, p.startLineX, -12);
        // Clamp out of no-go zone so bot keeps moving smoothly.
        const relToWind = normalizeAngle(desiredHeading - windFrom);
        if (Math.abs(relToWind) < closeHauledAngle) {
          const tack = relToWind >= 0 ? 1 : -1;
          desiredHeading = normalizeAngle(windFrom + tack * closeHauledAngle);
        }
      } else {
        // Kill time safely behind the line in individual Z bands so 19 bots don't crowd together.
        const bandZ = p.preStartBandZ;
        if (boat.z < 12) {
          // Too close to line before gun: bear away south-east/west to stay clear of OCS.
          desiredHeading = normalizeAngle(windFrom + (boat.x >= p.startLineX ? -2.1 : 2.1));
        } else if (boat.z > bandZ + 12) {
          desiredHeading = headingToward(boat.x, boat.z, p.startLineX, bandZ);
        } else {
          // Patrol laterally in own Z band near chosen startLineX.
          const patrolDir = Math.sin(elapsedSeconds * 0.12 + p.noisePhase) >= 0 ? 1 : -1;
          const targetX = Math.max(-44, Math.min(44, p.startLineX + patrolDir * 16));
          desiredHeading = headingToward(boat.x, boat.z, targetX, bandZ);
        }
        // Ease sail while staging close to the line so bot doesn't surge across prematurely.
        if (boat.z < 16 && countdownSeconds > 8) {
          desiredSheetOverride = 0.88;
        }
      }
    }
  } else if (course.ocs) {
    // --- RACING BUT OCS: RETURN BEHIND LINE ---
    desiredHeading = headingToward(boat.x, boat.z, Math.max(-36, Math.min(36, boat.x)), 10);
  } else if (course.nextMark === 'start') {
    desiredHeading = headingToward(boat.x, boat.z, p.startLineX, -20);
    const rel = normalizeAngle(desiredHeading - windFrom);
    if (Math.abs(rel) < closeHauledAngle) {
      desiredHeading = normalizeAngle(windFrom + bot.currentTack * closeHauledAngle);
    }
  } else if (course.nextMark === 'boia_1') {
    // --- LEG 1: UPWIND TO BOIA 1 ---
    const b1 = def.boia1;
    let wpX: number;
    let wpZ: number;
    if (def.boia1Turn === 'ccw') {
      // Curto: anti-horário (↺) -> entra pela direita, passa ao norte, sai pela esquerda em popa.
      if (!course.boia1PassedNorth) {
        if (!course.boia1EnteredZone && boat.z < b1.z - 12) {
          wpX = b1.x + 10;
          wpZ = b1.z - 8;
        } else {
          wpX = b1.x + p.roundingMargin * 0.9;
          wpZ = b1.z - p.roundingMargin - 2.0;
        }
      } else {
        wpX = b1.x - 18;
        wpZ = b1.z + 18;
      }
    } else {
      // Médio & Longo: horário (↻) -> entra pela esquerda/sul, passa ao norte, sai para leste.
      if (!course.boia1PassedNorth) {
        if (!course.boia1EnteredZone && boat.z < b1.z - 12) {
          wpX = b1.x - 10;
          wpZ = b1.z - 8;
        } else {
          wpX = b1.x - p.roundingMargin * 0.9;
          wpZ = b1.z - p.roundingMargin - 2.0;
        }
      } else {
        wpX = b1.x + 28;
        wpZ = b1.z - 4;
      }
    }
    desiredHeading = steerUpwindTo(wpX, wpZ, p.preferredSide * 24);
  } else if (course.nextMark === 'boia_2' && def.boia2) {
    // --- LEG 2: REACH TO BOIA 2 (CLOCKWISE ↻) ---
    const b2 = def.boia2;
    if (!course.boia2PassedEast) {
      desiredHeading = headingToward(boat.x, boat.z, b2.x + p.roundingMargin + 3, b2.z - p.roundingMargin * 0.4);
    } else {
      desiredHeading = headingToward(boat.x, boat.z, b2.x + p.roundingMargin * 0.4, b2.z + 28);
    }
  } else if (course.nextMark === 'gate' && def.gateLeft && def.gateRight && def.gateCenter) {
    // --- LEG 3 (LONGO): DOWNWIND TO GATE -> ROUND LEFT (CW) OR RIGHT (CCW) BUOY ---
    const pickLeft = p.preferredSide <= 0;
    const gZ = def.gateCenter.z;
    if (!course.gatePassedSouth) {
      const targetX = pickLeft ? def.gateLeft.x + 14 : def.gateRight.x - 14;
      desiredHeading = headingToward(boat.x, boat.z, targetX, gZ + 12);
    } else {
      const roundX = pickLeft ? def.gateLeft.x - p.roundingMargin - 2 : def.gateRight.x + p.roundingMargin + 2;
      desiredHeading = steerUpwindTo(roundX, gZ - 18, def.gateCenter.x + p.preferredSide * 20);
    }
  } else {
    // --- FINAL LEG: FINISH ---
    const targetX = def.finishCenter.x + p.finishOffsetX;
    if (def.finishCrossDir === 'north') {
      desiredHeading = steerUpwindTo(targetX, def.finishCenter.z - 22, def.finishCenter.x + p.preferredSide * 20);
    } else {
      desiredHeading = headingToward(boat.x, boat.z, targetX, def.finishCenter.z + 24);
    }
  }

  // Apply buoy & boat collision avoidance override, keeping boat out of the no-go zone.
  const avoidance = computeAvoidanceOffset(boat, allBoats, windFrom, def.buoys);
  if (Math.abs(avoidance.headingOffsetRad) > 0.01) {
    desiredHeading = normalizeAngle(desiredHeading + avoidance.headingOffsetRad);
    const relAfterAvoid = normalizeAngle(desiredHeading - windFrom);
    if (Math.abs(relAfterAvoid) < 0.68 && boat.speed < 1.35) {
      const side = relAfterAvoid >= 0 ? 1 : -1;
      desiredHeading = normalizeAngle(windFrom + side * (closeHauledAngle + 0.12));
    }
  }

  // Anti-irons recovery: if stalled head-to-wind, bear off onto currentTack.
  if (boat.speed < 0.7 && Math.abs(boat.awa) < 0.52) {
    desiredHeading = normalizeAngle(windFrom + bot.currentTack * (closeHauledAngle + 0.18));
  }

  // Humanized steering with small deadband + slight organic wander.
  const wander = Math.sin(elapsedSeconds * 0.45 + p.noisePhase) * (0.02 + (1 - p.skill) * 0.05);
  const headingErr = normalizeAngle(desiredHeading + wander - boat.heading);
  const steerDeadband = avoidance.urgent ? 0.04 : 0.075;
  let steer: -1 | 0 | 1 = 0;
  if (headingErr > steerDeadband) steer = 1;
  else if (headingErr < -steerDeadband) steer = -1;

  // Humanized sail trim: aims near computeIdealSheet(|awa|) with personality bias & slow drift.
  const idealSheet = desiredSheetOverride ?? computeIdealSheet(Math.abs(boat.awa));
  const sheetWave = Math.sin(elapsedSeconds * 0.35 + p.noisePhase * 1.7) * p.sheetNoiseAmp;
  const targetSheet = Math.max(0.04, Math.min(1.0, idealSheet + p.sheetBias + sheetWave));
  const sheetDiff = boat.sailSheet - targetSheet;
  let sheet: -1 | 0 | 1 = 0;
  if (sheetDiff > 0.04) sheet = 1; // Caçar (reduce sailSheet)
  else if (sheetDiff < -0.04) sheet = -1; // Folgar (increase sailSheet)

  // Daggerboard management every ~2.5s depending on point of sail.
  let daggerDelta: -1 | 0 | 1 = 0;
  if (elapsedSeconds - bot.lastDaggerChangeSec >= 2.5) {
    const absAwa = Math.abs(boat.awa);
    let desiredNotch = 2;
    if (absAwa < 1.15) {
      desiredNotch = p.skill > 0.55 ? 4 : 3;
    } else if (absAwa > 2.05) {
      desiredNotch = p.skill > 0.60 ? 0 : 1;
    } else {
      desiredNotch = 2;
    }
    if (desiredNotch > boat.daggerNotch) {
      daggerDelta = 1;
      bot.lastDaggerChangeSec = elapsedSeconds;
    } else if (desiredNotch < boat.daggerNotch) {
      daggerDelta = -1;
      bot.lastDaggerChangeSec = elapsedSeconds;
    }
  }

  bot.cachedSteer = steer;
  bot.cachedSheet = sheet;
  bot.lastDecisionSec = elapsedSeconds;

  return { steer, sheet, daggerDelta };
}
