import { describe, expect, it } from 'vitest';
import {
  COURSE,
  createInitialCourseState,
  getCourseDefinition,
  updateCourseProgress
} from '../course.ts';

/** Simulates a smooth multi-step path through waypoints so polar winding angle accumulates realistically. */
function sailPath(
  cs: ReturnType<typeof createInitialCourseState>,
  pts: Array<[number, number]>,
  courseId: 'curto' | 'medio' | 'longo',
  startTime = 50
) {
  let t = startTime;
  let lastRes = { ocsTriggered: false, markCompleted: null as string | null };
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i]!;
    const [x1, z1] = pts[i + 1]!;
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps;
      const f1 = (s + 1) / steps;
      t += 1;
      lastRes = updateCourseProgress(
        cs,
        x0 + (x1 - x0) * f0,
        z0 + (z1 - z0) * f0,
        x0 + (x1 - x0) * f1,
        z0 + (z1 - z0) * f1,
        true,
        t,
        courseId
      );
    }
  }
  return lastRes;
}

describe('Circuitos Curto/Médio/Longo, sentido de contorno & OCS', () => {
  it('blocks advancing to Boia 1 when OCS until returning behind the start line', () => {
    const cs = createInitialCourseState();

    // Cross start line early during pre-start -> triggers OCS.
    const early = updateCourseProgress(cs, 0, 5, 0, -5, false, 0, 'medio');
    expect(early.ocsTriggered).toBe(true);
    expect(cs.ocs).toBe(true);

    // Sailing straight to Boia 1 while OCS must NOT validate Boia 1.
    updateCourseProgress(cs, 0, -5, 0, COURSE.boia1.z - 5, true, 30, 'medio');
    updateCourseProgress(cs, 0, COURSE.boia1.z - 5, 20, COURSE.boia1.z + 5, true, 40, 'medio');
    expect(cs.ocs).toBe(true);
    expect(cs.nextMark).toBe('start');

    // Return behind start line (z >= 2) clears OCS, then cross legally.
    updateCourseProgress(cs, 0, -2, 0, 4, true, 50, 'medio');
    expect(cs.ocs).toBe(false);
    const legalStart = updateCourseProgress(cs, 0, 4, 0, -2, true, 55, 'medio');
    expect(legalStart.markCompleted).toBe('start');
    expect(cs.nextMark).toBe('boia_1');
  });

  it('completes Curto (shared start/finish, CCW wide rounding), Médio (CW+CW), and Longo, rejecting wrong direction', () => {
    // 1) Curto shares exact same pair of buoys for start & finish (3 buoys total).
    const curtoDef = getCourseDefinition('curto');
    expect(curtoDef.sharedStartFinish).toBe(true);
    expect(curtoDef.buoys).toHaveLength(3);

    // Wrong CW rounding on Curto Boia 1 must NOT count:
    const cWrong = createInitialCourseState();
    updateCourseProgress(cWrong, 0, 4, 0, -2, true, 1, 'curto');
    sailPath(
      cWrong,
      [
        [-20, curtoDef.boia1.z + 25],
        [-18, curtoDef.boia1.z - 4],
        [0, curtoDef.boia1.z - 16],
        [18, curtoDef.boia1.z - 4],
        [18, curtoDef.boia1.z + 20]
      ],
      'curto'
    );
    expect(cWrong.nextMark).toBe('boia_1');

    // Normal wide CCW rounding (22m radius, no 360 loop needed!) MUST count immediately:
    const cShort = createInitialCourseState();
    updateCourseProgress(cShort, 0, 4, 0, -2, true, 1, 'curto');
    sailPath(
      cShort,
      [
        [24, curtoDef.boia1.z + 25],
        [22, curtoDef.boia1.z - 2],
        [0, curtoDef.boia1.z - 18],
        [-20, curtoDef.boia1.z - 2],
        [-18, curtoDef.boia1.z + 10]
      ],
      'curto'
    );
    expect(cShort.nextMark).toBe('finish');
    const finShort = updateCourseProgress(cShort, 0, -4, 0, 4, true, 160, 'curto');
    expect(finShort.markCompleted).toBe('finish');
    expect(cShort.finished).toBe(true);

    // 2) Médio: Start -> Boia 1 (CW) -> Boia 2 (CW) -> Finish
    const medDef = getCourseDefinition('medio');
    const cMed = createInitialCourseState();
    updateCourseProgress(cMed, 0, 4, 0, -2, true, 1, 'medio');
    sailPath(
      cMed,
      [
        [-18, medDef.boia1.z + 25],
        [-14, medDef.boia1.z - 4],
        [0, medDef.boia1.z - 14],
        [18, medDef.boia1.z - 6]
      ],
      'medio'
    );
    expect(cMed.nextMark).toBe('boia_2');
    sailPath(
      cMed,
      [
        [medDef.boia2!.x - 25, medDef.boia2!.z - 10],
        [medDef.boia2!.x + 4, medDef.boia2!.z - 14],
        [medDef.boia2!.x + 14, medDef.boia2!.z],
        [medDef.boia2!.x + 10, medDef.boia2!.z + 16]
      ],
      'medio'
    );
    expect(cMed.nextMark).toBe('finish');
    const finMed = updateCourseProgress(cMed, medDef.finishCenter.x, medDef.finishCenter.z - 4, medDef.finishCenter.x, medDef.finishCenter.z + 4, true, 286, 'medio');
    expect(finMed.markCompleted).toBe('finish');
    expect(cMed.finished).toBe(true);

    // 3) Longo: Start -> Boia 1 -> Boia 2 -> Gate -> Upwind Finish
    const longDef = getCourseDefinition('longo');
    const cLong = createInitialCourseState();
    updateCourseProgress(cLong, 0, 4, 0, -2, true, 1, 'longo');
    sailPath(
      cLong,
      [
        [-16, longDef.boia1.z + 25],
        [-12, longDef.boia1.z - 4],
        [0, longDef.boia1.z - 12],
        [16, longDef.boia1.z - 4]
      ],
      'longo'
    );
    expect(cLong.nextMark).toBe('boia_2');
    sailPath(
      cLong,
      [
        [longDef.boia2!.x - 20, longDef.boia2!.z - 10],
        [longDef.boia2!.x + 6, longDef.boia2!.z - 12],
        [longDef.boia2!.x + 12, longDef.boia2!.z + 2],
        [longDef.boia2!.x + 8, longDef.boia2!.z + 16]
      ],
      'longo'
    );
    expect(cLong.nextMark).toBe('gate');
    updateCourseProgress(cLong, longDef.gateCenter!.x, longDef.gateCenter!.z - 5, longDef.gateCenter!.x, longDef.gateCenter!.z + 6, true, 280, 'longo');
    updateCourseProgress(cLong, longDef.gateLeft!.x - 5, longDef.gateCenter!.z + 6, longDef.gateLeft!.x - 6, longDef.gateCenter!.z - 8, true, 295, 'longo');
    expect(cLong.nextMark).toBe('finish');
    const finLong = updateCourseProgress(cLong, longDef.finishCenter.x, longDef.finishCenter.z + 5, longDef.finishCenter.x, longDef.finishCenter.z - 5, true, 410, 'longo');
    expect(finLong.markCompleted).toBe('finish');
    expect(cLong.finished).toBe(true);
  });
});
