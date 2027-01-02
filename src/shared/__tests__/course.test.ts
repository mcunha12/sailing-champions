import { describe, expect, it } from 'vitest';
import {
  COURSE,
  createInitialCourseState,
  getCourseDefinition,
  updateCourseProgress
} from '../course.ts';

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

  it('completes Curto (CCW), Médio (CW+CW), and Longo (CW+CW+Gate+Upwind) and rejects wrong rounding direction', () => {
    // 1) Curto: wrong CW rounding on Boia 1 must NOT count; valid CCW rounding completes Boia 1 -> Finish.
    const curtoDef = getCourseDefinition('curto');
    const cShort = createInitialCourseState();
    updateCourseProgress(cShort, 0, 4, 0, -2, true, 1, 'curto');
    expect(cShort.nextMark).toBe('boia_1');
    // Wrong way (passing north from left to right -> CW instead of CCW)
    updateCourseProgress(cShort, -10, curtoDef.boia1.z - 5, 10, curtoDef.boia1.z - 5, true, 50, 'curto');
    updateCourseProgress(cShort, 10, curtoDef.boia1.z - 5, 10, curtoDef.boia1.z + 10, true, 60, 'curto');
    expect(cShort.nextMark).toBe('boia_1');
    // Correct CCW rounding (right -> north -> left -> south)
    updateCourseProgress(cShort, 8, curtoDef.boia1.z - 4, -6, curtoDef.boia1.z - 4, true, 80, 'curto');
    updateCourseProgress(cShort, -6, curtoDef.boia1.z - 4, -8, curtoDef.boia1.z + 4, true, 90, 'curto');
    expect(cShort.nextMark).toBe('finish');
    const finShort = updateCourseProgress(cShort, 0, curtoDef.finishCenter.z - 4, 0, curtoDef.finishCenter.z + 4, true, 160, 'curto');
    expect(finShort.markCompleted).toBe('finish');
    expect(cShort.finished).toBe(true);

    // 2) Médio: Start -> Boia 1 (CW) -> Boia 2 (CW) -> Finish
    const medDef = getCourseDefinition('medio');
    const cMed = createInitialCourseState();
    updateCourseProgress(cMed, 0, 4, 0, -2, true, 1, 'medio');
    updateCourseProgress(cMed, -6, medDef.boia1.z + 10, 0, medDef.boia1.z - 6, true, 100, 'medio');
    updateCourseProgress(cMed, 0, medDef.boia1.z - 6, 14, medDef.boia1.z + 2, true, 110, 'medio');
    expect(cMed.nextMark).toBe('boia_2');
    updateCourseProgress(cMed, medDef.boia2!.x - 10, medDef.boia2!.z - 4, medDef.boia2!.x + 6, medDef.boia2!.z - 4, true, 180, 'medio');
    updateCourseProgress(cMed, medDef.boia2!.x + 6, medDef.boia2!.z - 4, medDef.boia2!.x + 6, medDef.boia2!.z + 14, true, 190, 'medio');
    expect(cMed.nextMark).toBe('finish');
    const finMed = updateCourseProgress(cMed, medDef.finishCenter.x, medDef.finishCenter.z - 4, medDef.finishCenter.x, medDef.finishCenter.z + 4, true, 286, 'medio');
    expect(finMed.markCompleted).toBe('finish');
    expect(cMed.finished).toBe(true);

    // 3) Longo: Start -> Boia 1 -> Boia 2 -> Gate -> Upwind Finish
    const longDef = getCourseDefinition('longo');
    const cLong = createInitialCourseState();
    updateCourseProgress(cLong, 0, 4, 0, -2, true, 1, 'longo');
    updateCourseProgress(cLong, -6, longDef.boia1.z + 10, 0, longDef.boia1.z - 6, true, 100, 'longo');
    updateCourseProgress(cLong, 0, longDef.boia1.z - 6, 14, longDef.boia1.z + 2, true, 110, 'longo');
    expect(cLong.nextMark).toBe('boia_2');
    updateCourseProgress(cLong, longDef.boia2!.x - 10, longDef.boia2!.z - 4, longDef.boia2!.x + 6, longDef.boia2!.z - 4, true, 180, 'longo');
    updateCourseProgress(cLong, longDef.boia2!.x + 6, longDef.boia2!.z - 4, longDef.boia2!.x + 6, longDef.boia2!.z + 14, true, 190, 'longo');
    expect(cLong.nextMark).toBe('gate');
    // Pass between gate buoys going south, round left gate buoy CW heading north
    updateCourseProgress(cLong, longDef.gateCenter!.x, longDef.gateCenter!.z - 5, longDef.gateCenter!.x, longDef.gateCenter!.z + 6, true, 280, 'longo');
    updateCourseProgress(cLong, longDef.gateLeft!.x - 5, longDef.gateCenter!.z + 6, longDef.gateLeft!.x - 6, longDef.gateCenter!.z - 8, true, 295, 'longo');
    expect(cLong.nextMark).toBe('finish');
    // Cross upwind finish line going north
    const finLong = updateCourseProgress(cLong, longDef.finishCenter.x, longDef.finishCenter.z + 5, longDef.finishCenter.x, longDef.finishCenter.z - 5, true, 410, 'longo');
    expect(finLong.markCompleted).toBe('finish');
    expect(cLong.finished).toBe(true);
  });
});
