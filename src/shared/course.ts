import type { MarkId } from './protocol.ts';

export interface Vec2 {
  x: number;
  z: number;
}

export interface BuoyDef {
  id: string;
  x: number;
  z: number;
  radius: number;
  kind: 'start' | 'mark1' | 'gate' | 'finish';
}

/**
 * Circuito Barla-Gate (Y-up world, wind blows FROM -Z toward +Z):
 * - Start line at z = 0 (between x = -48 and x = +48). Pre-start area is z > 0.
 * - Leg 1 (Upwind / Contravento): Start (0, 0) -> Boia 1 (0, -260), port rounding (counter-clockwise).
 * - Leg 2 (Reach / Través): Boia 1 (0, -260) -> Gate (x = +215, z = -210 and x = +215, z = -258).
 * - Leg 3 (Downwind / Popa): Gate (+215, -234) -> Finish line at z = +20 (x = +170 to +260).
 */
export const COURSE = {
  startLeft: { x: -48, z: 0 },
  startRight: { x: 48, z: 0 },
  boia1: { x: 0, z: -260 },
  gateTop: { x: 215, z: -258 },
  gateBottom: { x: 215, z: -210 },
  gateCenter: { x: 215, z: -234 },
  finishLeft: { x: 170, z: 20 },
  finishRight: { x: 260, z: 20 },
  finishCenter: { x: 215, z: 20 }
} as const;

export const COURSE_BUOYS: readonly BuoyDef[] = [
  { id: 'start_left', x: COURSE.startLeft.x, z: COURSE.startLeft.z, radius: 1.6, kind: 'start' },
  { id: 'start_right', x: COURSE.startRight.x, z: COURSE.startRight.z, radius: 1.6, kind: 'start' },
  { id: 'boia_1', x: COURSE.boia1.x, z: COURSE.boia1.z, radius: 2.0, kind: 'mark1' },
  { id: 'gate_top', x: COURSE.gateTop.x, z: COURSE.gateTop.z, radius: 1.8, kind: 'gate' },
  { id: 'gate_bottom', x: COURSE.gateBottom.x, z: COURSE.gateBottom.z, radius: 1.8, kind: 'gate' },
  { id: 'finish_left', x: COURSE.finishLeft.x, z: COURSE.finishLeft.z, radius: 1.6, kind: 'finish' },
  { id: 'finish_right', x: COURSE.finishRight.x, z: COURSE.finishRight.z, radius: 1.6, kind: 'finish' }
];

export interface CourseState {
  nextMark: MarkId;
  ocs: boolean;
  boia1EnteredZone: boolean;
  boia1PassedNorth: boolean;
  gateEnteredBetween: boolean;
  finished: boolean;
  finishTimeSeconds: number | null;
}

export function createInitialCourseState(): CourseState {
  return {
    nextMark: 'start',
    ocs: false,
    boia1EnteredZone: false,
    boia1PassedNorth: false,
    gateEnteredBetween: false,
    finished: false,
    finishTimeSeconds: null
  };
}

export function getTargetPosition(nextMark: MarkId, ocs: boolean): Vec2 {
  if (ocs || nextMark === 'start') return { x: 0, z: 0 };
  if (nextMark === 'boia_1') return COURSE.boia1;
  if (nextMark === 'gate') return COURSE.gateCenter;
  return COURSE.finishCenter;
}

export function getTargetLabel(nextMark: MarkId, ocs: boolean): string {
  if (ocs) return 'Retornar à largada';
  if (nextMark === 'start') return 'Largada';
  if (nextMark === 'boia_1') return '↺ Boia 1';
  if (nextMark === 'gate') return 'Gate';
  return 'Chegada';
}

function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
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
  raceTimeSeconds: number
): CourseStepResult {
  if (cs.finished) return { ocsTriggered: false, markCompleted: null };

  // Pre-start OCS check: crossing z < 0 between start buoys before 00:00 triggers OCS.
  if (!isRacing) {
    const withinStartX = x >= COURSE.startLeft.x - 10 && x <= COURSE.startRight.x + 10;
    if (!cs.ocs && prevZ >= 0 && z < 0 && withinStartX) {
      cs.ocs = true;
      return { ocsTriggered: true, markCompleted: null };
    }
    // Boat returns cleanly behind the start line before the gun.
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
    const crossedLine = prevZ >= 0 && z < 0 && x >= COURSE.startLeft.x - 12 && x <= COURSE.startRight.x + 12;
    const alreadyBeyondValid = z < 0 && !cs.ocs;
    if (crossedLine || alreadyBeyondValid) {
      cs.nextMark = 'boia_1';
      return { ocsTriggered: false, markCompleted: 'start' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 1: Port rounding around Boia 1 (pass north of z = -260, then exit heading east/south-east with x > 4).
  if (cs.nextMark === 'boia_1') {
    const d1 = dist(x, z, COURSE.boia1.x, COURSE.boia1.z);
    if (d1 < 42) cs.boia1EnteredZone = true;
    if (cs.boia1EnteredZone && z < COURSE.boia1.z - 2) {
      cs.boia1PassedNorth = true;
    }
    // Port rounding: approach from south/east, go north of buoy, exit to the east/south-east.
    // Also allow passing west-to-east north of buoy for smooth gameplay without getting stuck.
    if (cs.boia1PassedNorth && x > COURSE.boia1.x + 8 && z > COURSE.boia1.z - 35) {
      cs.nextMark = 'gate';
      return { ocsTriggered: false, markCompleted: 'boia_1' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 2: Gate (2 buoys at x=215, z=-258 and z=-210). Pass between them then turn south toward finish.
  if (cs.nextMark === 'gate') {
    const passedGateLine = prevX <= COURSE.gateCenter.x && x > COURSE.gateCenter.x && z >= COURSE.gateTop.z - 6 && z <= COURSE.gateBottom.z + 6;
    const insideGate = Math.abs(x - COURSE.gateCenter.x) < 18 && z >= COURSE.gateTop.z - 4 && z <= COURSE.gateBottom.z + 4;
    if (passedGateLine || insideGate) {
      cs.gateEnteredBetween = true;
    }
    // Outward rounding complete once boat clears south of the gate (z > -205) after passing between.
    if (cs.gateEnteredBetween && z > COURSE.gateBottom.z + 5) {
      cs.nextMark = 'finish';
      return { ocsTriggered: false, markCompleted: 'gate' };
    }
    return { ocsTriggered: false, markCompleted: null };
  }

  // Leg 3: Downwind to finish line (z = +20, x between 170 and 260).
  if (cs.nextMark === 'finish') {
    const crossedFinish = prevZ <= COURSE.finishCenter.z && z > COURSE.finishCenter.z && x >= COURSE.finishLeft.x - 10 && x <= COURSE.finishRight.x + 10;
    if (crossedFinish) {
      cs.nextMark = 'done';
      cs.finished = true;
      cs.finishTimeSeconds = raceTimeSeconds;
      return { ocsTriggered: false, markCompleted: 'finish' };
    }
  }

  return { ocsTriggered: false, markCompleted: null };
}

export function computeCourseProgress(cs: CourseState, x: number, z: number): number {
  if (cs.finished) return 4000;
  if (cs.ocs) return -50 - Math.max(0, -z);
  if (cs.nextMark === 'start') {
    return Math.max(-100, -z);
  }
  if (cs.nextMark === 'boia_1') {
    const d = dist(x, z, COURSE.boia1.x, COURSE.boia1.z);
    return 1000 - Math.min(950, d * 3.0);
  }
  if (cs.nextMark === 'gate') {
    const d = dist(x, z, COURSE.gateCenter.x, COURSE.gateCenter.z);
    return 2000 - Math.min(950, d * 3.2);
  }
  const d = dist(x, z, COURSE.finishCenter.x, COURSE.finishCenter.z);
  return 3000 - Math.min(950, d * 3.0);
}
