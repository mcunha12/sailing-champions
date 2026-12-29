import { describe, expect, it } from 'vitest';
import { COURSE, createInitialCourseState, updateCourseProgress } from '../course.ts';

describe('Circuito Barla-Gate & OCS anti-exploit', () => {
  it('blocks advancing to Boia 1 when OCS until returning behind the start line', () => {
    const cs = createInitialCourseState();

    // Cross start line early during pre-start -> triggers OCS.
    const early = updateCourseProgress(cs, 0, 5, 0, -5, false, 0);
    expect(early.ocsTriggered).toBe(true);
    expect(cs.ocs).toBe(true);

    // Sailing straight to Boia 1 while OCS must NOT validate Boia 1.
    updateCourseProgress(cs, 0, -5, 0, COURSE.boia1.z - 5, true, 30);
    updateCourseProgress(cs, 0, COURSE.boia1.z - 5, 20, COURSE.boia1.z + 5, true, 40);
    expect(cs.ocs).toBe(true);
    expect(cs.nextMark).toBe('start');

    // Return behind start line (z >= 2) clears OCS, then cross legally.
    updateCourseProgress(cs, 0, -2, 0, 4, true, 50);
    expect(cs.ocs).toBe(false);
    const legalStart = updateCourseProgress(cs, 0, 4, 0, -2, true, 55);
    expect(legalStart.markCompleted).toBe('start');
    expect(cs.nextMark).toBe('boia_1');
  });

  it('completes full Barla-Gate course: Start -> Boia 1 -> Gate -> Finish', () => {
    const cs = createInitialCourseState();
    updateCourseProgress(cs, 0, 4, 0, -2, true, 1);
    expect(cs.nextMark).toBe('boia_1');

    // Round Boia 1 to port.
    updateCourseProgress(cs, 0, -240, 0, -266, true, 100);
    updateCourseProgress(cs, 0, -266, 14, -255, true, 110);
    expect(cs.nextMark).toBe('gate');

    // Pass between Gate buoys and turn downwind.
    updateCourseProgress(cs, 200, -234, 218, -234, true, 180);
    updateCourseProgress(cs, 218, -234, 218, -200, true, 190);
    expect(cs.nextMark).toBe('finish');

    // Cross Finish line.
    const fin = updateCourseProgress(cs, 215, 16, 215, 24, true, 286);
    expect(fin.markCompleted).toBe('finish');
    expect(cs.finished).toBe(true);
    expect(cs.finishTimeSeconds).toBe(286);
  });
});
