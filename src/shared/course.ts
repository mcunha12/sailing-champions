import type { CourseId, MarkId } from './protocol.ts';

export interface Vec2 {
  x: number;
  z: number;
}

export type TurnDirection = 'cw' | 'ccw';

export interface BuoyDef {
  id: string;
  x: number;
  z: number;
  radius: number;
  kind: 'start' | 'mark1' | 'mark2' | 'gate' | 'finish';
  /** Required rounding direction shown by the spinning 3D arrow above rounding buoys. */
  turnDir?: TurnDirection;
}

export interface CourseDefinition {
  id: CourseId;
  name: string;
  startLeft: Vec2;
  startRight: Vec2;
  boia1: Vec2;
  boia1Turn: TurnDirection;
  boia2: Vec2 | null;
  boia2Turn: TurnDirection | null;
  gateLeft: Vec2 | null;
  gateRight: Vec2 | null;
  gateCenter: Vec2 | null;
  finishLeft: Vec2;
  finishRight: Vec2;
  finishCenter: Vec2;
  /** True when start and finish share the exact same pair of buoys. */
  sharedStartFinish: boolean;
  /** Direction of crossing the finish line: 'south' (+Z, downwind) or 'north' (-Z, upwind). */
  finishCrossDir: 'south' | 'north';
  buoys: readonly BuoyDef[];
}

const COURSE_CURTO: CourseDefinition = {
  id: 'curto',
  name: 'Curto',
  startLeft: { x: -48, z: 0 },
  startRight: { x: 48, z: 0 },
  boia1: { x: 0, z: -210 },
  boia1Turn: 'ccw', // Contorno anti-horário (por bombordo: entra pela direita, passa ao norte, sai pela esquerda em popa)
  boia2: null,
  boia2Turn: null,
  gateLeft: null,
  gateRight: null,
  gateCenter: null,
  // Mesmo par de boias para largada e chegada
  finishLeft: { x: -48, z: 0 },
  finishRight: { x: 48, z: 0 },
  finishCenter: { x: 0, z: 0 },
  sharedStartFinish: true,
  finishCrossDir: 'south',
  buoys: [
    { id: 'start_left', x: -48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'start_right', x: 48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'boia_1', x: 0, z: -210, radius: 2.0, kind: 'mark1', turnDir: 'ccw' }
  ]
};

const COURSE_MEDIO: CourseDefinition = {
  id: 'medio',
  name: 'Médio',
  startLeft: { x: -48, z: 0 },
  startRight: { x: 48, z: 0 },
  boia1: { x: 0, z: -240 },
  boia1Turn: 'cw', // Contorno horário: passa ao norte e sai para leste (través)
  boia2: { x: 195, z: -210 },
  boia2Turn: 'cw', // Contorno horário: passa a leste/norte e sai para o sul (popa)
  gateLeft: null,
  gateRight: null,
  gateCenter: null,
  finishLeft: { x: 145, z: 20 },
  finishRight: { x: 245, z: 20 },
  finishCenter: { x: 195, z: 20 },
  sharedStartFinish: false,
  finishCrossDir: 'south',
  buoys: [
    { id: 'start_left', x: -48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'start_right', x: 48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'boia_1', x: 0, z: -240, radius: 2.0, kind: 'mark1', turnDir: 'cw' },
    { id: 'boia_2', x: 195, z: -210, radius: 2.0, kind: 'mark2', turnDir: 'cw' },
    { id: 'finish_left', x: 145, z: 20, radius: 1.6, kind: 'finish' },
    { id: 'finish_right', x: 245, z: 20, radius: 1.6, kind: 'finish' }
  ]
};

const COURSE_LONGO: CourseDefinition = {
  id: 'longo',
  name: 'Longo',
  startLeft: { x: -48, z: 0 },
  startRight: { x: 48, z: 0 },
  boia1: { x: 0, z: -240 },
  boia1Turn: 'cw',
  boia2: { x: 195, z: -210 },
  boia2Turn: 'cw',
  gateLeft: { x: 158, z: 10 },
  gateRight: { x: 232, z: 10 },
  gateCenter: { x: 195, z: 10 },
  finishLeft: { x: 155, z: -155 },
  finishRight: { x: 235, z: -155 },
  finishCenter: { x: 195, z: -155 },
  sharedStartFinish: false,
  finishCrossDir: 'north', // Orça final do Gate (z=+10) até a Chegada (z=-155)
  buoys: [
    { id: 'start_left', x: -48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'start_right', x: 48, z: 0, radius: 1.6, kind: 'start' },
    { id: 'boia_1', x: 0, z: -240, radius: 2.0, kind: 'mark1', turnDir: 'cw' },
    { id: 'boia_2', x: 195, z: -210, radius: 2.0, kind: 'mark2', turnDir: 'cw' },
    { id: 'gate_left', x: 158, z: 10, radius: 1.8, kind: 'gate', turnDir: 'cw' },
    { id: 'gate_right', x: 232, z: 10, radius: 1.8, kind: 'gate', turnDir: 'ccw' },
    { id: 'finish_left', x: 155, z: -155, radius: 1.6, kind: 'finish' },
    { id: 'finish_right', x: 235, z: -155, radius: 1.6, kind: 'finish' }
  ]
};

export const COURSES: Record<CourseId, CourseDefinition> = {
  curto: COURSE_CURTO,
  medio: COURSE_MEDIO,
  longo: COURSE_LONGO
};

export const COURSE_LIST: readonly CourseDefinition[] = [COURSE_CURTO, COURSE_MEDIO, COURSE_LONGO];

export function getCourseDefinition(courseId: CourseId = 'medio'): CourseDefinition {
  return COURSES[courseId] ?? COURSE_MEDIO;
}

// Default exports kept for backwards compatibility
export const COURSE = COURSE_MEDIO;
export const COURSE_BUOYS: readonly BuoyDef[] = COURSE_MEDIO.buoys;

export interface CourseState {
  nextMark: MarkId;
  ocs: boolean;
  boia1EnteredZone: boolean;
  boia1PassedNorth: boolean;
  /** Signed cumulative angular sweep around Boia 1 (+ = CW, - = CCW). */
  boia1Winding: number;
  boia2EnteredZone: boolean;
  boia2PassedEast: boolean;
  /** Signed cumulative angular sweep around Boia 2 (+ = CW, - = CCW). */
  boia2Winding: number;
  gateEnteredBetween: boolean;
  gatePassedSouth: boolean;
  finished: boolean;
  finishTimeSeconds: number | null;
}

export function createInitialCourseState(): CourseState {
  return {
    nextMark: 'start',
    ocs: false,
    boia1EnteredZone: false,
    boia1PassedNorth: false,
    boia1Winding: 0,
    boia2EnteredZone: false,
    boia2PassedEast: false,
    boia2Winding: 0,
    gateEnteredBetween: false,
    gatePassedSouth: false,
    finished: false,
    finishTimeSeconds: null
  };
}

export function getTargetPosition(nextMark: MarkId, ocs: boolean, courseId: CourseId = 'medio'): Vec2 {
  const def = getCourseDefinition(courseId);
  if (ocs || nextMark === 'start') return { x: 0, z: 0 };
  if (nextMark === 'boia_1') return def.boia1;
  if (nextMark === 'boia_2' && def.boia2) return def.boia2;
  if (nextMark === 'gate' && def.gateCenter) return def.gateCenter;
  return def.finishCenter;
}

export function getTargetLabel(nextMark: MarkId, ocs: boolean, courseId: CourseId = 'medio'): string {
  const def = getCourseDefinition(courseId);
  if (ocs) return 'Retornar à largada';
  if (nextMark === 'start') return 'Largada';
  if (nextMark === 'boia_1') return def.boia1Turn === 'ccw' ? '↺ Boia 1' : '↻ Boia 1';
  if (nextMark === 'boia_2') return '↻ Boia 2';
  if (nextMark === 'gate') return 'Gate (↻ / ↺)';
  return 'Chegada';
}

function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

/** Polar angle around mark (bx, bz) viewed from above: 0 = North (-Z), +PI/2 = East (+X), -PI/2 = West (-X). */
function polarAngleAround(x: number, z: number, bx: number, bz: number): number {
  return Math.atan2(x - bx, -(z - bz));
}

function wrapDeltaAngle(d: number): number {
  let out = d;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

export interface CourseStepResult {
  ocsTriggered: boolean;
  markCompleted: MarkId | null;
}

export function updateCourseProgress(
  cs: CourseState,
  prevX: number,
  prevZ: number,
  x: number,
  z: number,
  isRacing: boolean,
  raceTimeSeconds: number,
  courseId: CourseId = 'medio'
): CourseStepResult {
  if (cs.finished) return { ocsTriggered: false, markCompleted: null };
  const def = getCourseDefinition(courseId);

  // Pre-start OCS check: crossing z < 0 between start buoys before 00:00 triggers OCS.
  if (!isRacing) {
    const withinStartX = x >= def.startLeft.x - 10 && x <= def.startRight.x + 10;
    if (!cs.ocs && prevZ >= 0 && z < 0 && withinStartX) {
      cs.ocs = true;
      return { ocsTriggered: true, markCompleted: null };
    }
    if (cs.ocs && z >= 2.0) {
      cs.ocs = false;
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Once racing, if still OCS, boat must return behind z >= 2.0 before advancing.
  if (cs.ocs) {
    if (z >= 2.0) {
      cs.ocs = false;
      cs.nextMark = 'start';
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  if (cs.nextMark === 'start') {
    const crossedLine = prevZ >= 0 && z < 0 && x >= def.startLeft.x - 12 && x <= def.startRight.x + 12;
    const alreadyBeyondValid = z < 0 && !cs.ocs;
    if (crossedLine || alreadyBeyondValid) {
      cs.nextMark = 'boia_1';
      return { ocsTriggered: false, markCompleted: 'start' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 1: Boia 1 — true signed winding-angle rounding check (works at any rounding radius,
  // counts immediately upon completing a normal rounding curve, and strictly rejects opposite direction).
  if (cs.nextMark === 'boia_1') {
    const b1 = def.boia1;
    const d1 = dist(x, z, b1.x, b1.z);
    if (d1 < 65) {
      if (cs.boia1EnteredZone) {
        const aPrev = polarAngleAround(prevX, prevZ, b1.x, b1.z);
        const aNow = polarAngleAround(x, z, b1.x, b1.z);
        cs.boia1Winding += wrapDeltaAngle(aNow - aPrev);
      } else {
        cs.boia1EnteredZone = true;
        cs.boia1Winding = 0;
      }
      if (z < b1.z) {
        cs.boia1PassedNorth = true;
      }
    } else if (z > b1.z + 35) {
      // Far south of the mark again: reset rounding accumulator cleanly.
      cs.boia1EnteredZone = false;
      cs.boia1PassedNorth = false;
      cs.boia1Winding = 0;
    }

    if (def.boia1Turn === 'ccw') {
      // Curto (↺ CCW): pass north of Boia 1 while sweeping counter-clockwise (winding < -1.1 rad ≈ -63°),
      // then exit on the west/south side heading downwind.
      if (cs.boia1PassedNorth && cs.boia1Winding <= -1.1 && x < b1.x - 1 && z > b1.z - 8) {
        cs.nextMark = 'finish';
        return { ocsTriggered: false, markCompleted: 'boia_1' };
      }
    } else {
      // Médio & Longo (↻ CW): pass north of Boia 1 while sweeping clockwise (winding > +0.85 rad ≈ +49°),
      // then exit heading east toward Boia 2.
      if (cs.boia1PassedNorth && cs.boia1Winding >= 0.85 && x > b1.x + 2 && z > b1.z - 48) {
        cs.nextMark = def.boia2 ? 'boia_2' : 'finish';
        return { ocsTriggered: false, markCompleted: 'boia_1' };
      }
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 2 (Médio & Longo): Reach to Boia 2 (↻ CW) — pass east/north of Boia 2 sweeping clockwise, exit south.
  if (cs.nextMark === 'boia_2' && def.boia2) {
    const b2 = def.boia2;
    const d2 = dist(x, z, b2.x, b2.z);
    if (d2 < 65) {
      if (cs.boia2EnteredZone) {
        const aPrev = polarAngleAround(prevX, prevZ, b2.x, b2.z);
        const aNow = polarAngleAround(x, z, b2.x, b2.z);
        cs.boia2Winding += wrapDeltaAngle(aNow - aPrev);
      } else {
        cs.boia2EnteredZone = true;
        cs.boia2Winding = 0;
      }
      if (x > b2.x) {
        cs.boia2PassedEast = true;
      }
    }
    if (cs.boia2PassedEast && cs.boia2Winding >= 0.75 && z > b2.z + 2 && x > b2.x - 42) {
      cs.nextMark = def.gateCenter ? 'gate' : 'finish';
      return { ocsTriggered: false, markCompleted: 'boia_2' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 3 (Longo): Downwind to Gate -> pass between gateLeft and gateRight going south (z > gate.z),
  // then round either buoy (left CW or right CCW) and exit heading north for final upwind!
  if (cs.nextMark === 'gate' && def.gateLeft && def.gateRight && def.gateCenter) {
    const gZ = def.gateCenter.z;
    const betweenX = x >= def.gateLeft.x - 6 && x <= def.gateRight.x + 6;
    if (betweenX && prevZ <= gZ && z > gZ) {
      cs.gateEnteredBetween = true;
    }
    if (cs.gateEnteredBetween && z > gZ + 4) {
      cs.gatePassedSouth = true;
    }
    const clearedLeft = x < def.gateLeft.x - 2 && z < gZ - 4;
    const clearedRight = x > def.gateRight.x + 2 && z < gZ - 4;
    const clearedNorthUpwind = cs.gatePassedSouth && z < gZ - 10 && Math.abs(x - def.gateCenter.x) > 16;
    if (cs.gatePassedSouth && (clearedLeft || clearedRight || clearedNorthUpwind)) {
      cs.nextMark = 'finish';
      return { ocsTriggered: false, markCompleted: 'gate' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Final Leg: Finish line
  if (cs.nextMark === 'finish') {
    const fZ = def.finishCenter.z;
    const withinFinishX = x >= def.finishLeft.x - 10 && x <= def.finishRight.x + 10;
    const crossedFinish =
      def.finishCrossDir === 'south'
        ? prevZ <= fZ && z > fZ && withinFinishX
        : prevZ >= fZ && z < fZ && withinFinishX;
    if (crossedFinish) {
      cs.nextMark = 'done';
      cs.finished = true;
      cs.finishTimeSeconds = raceTimeSeconds;
      return { ocsTriggered: false, markCompleted: 'finish' };
    }
  }

  return { ocsTriggered: false, markCompleted: null };
}

export function computeCourseProgress(
  cs: CourseState,
  x: number,
  z: number,
  courseId: CourseId = 'medio'
): number {
  const def = getCourseDefinition(courseId);
  if (cs.finished) return 5000;
  if (cs.ocs) return -50 - Math.max(0, -z);
  if (cs.nextMark === 'start') {
    return Math.max(-100, -z);
  }
  if (cs.nextMark === 'boia_1') {
    const d = dist(x, z, def.boia1.x, def.boia1.z);
    return 1000 - Math.min(950, d * 3.0);
  }
  if (cs.nextMark === 'boia_2' && def.boia2) {
    const d = dist(x, z, def.boia2.x, def.boia2.z);
    return 2000 - Math.min(950, d * 3.0);
  }
  if (cs.nextMark === 'gate' && def.gateCenter) {
    const d = dist(x, z, def.gateCenter.x, def.gateCenter.z);
    return 3000 - Math.min(950, d * 3.0);
  }
  const d = dist(x, z, def.finishCenter.x, def.finishCenter.z);
  return 4000 - Math.min(950, d * 3.0);
}
