import { describe, expect, it } from 'vitest';
import { createBoatPhysics, resolveCollisions, stepBoatPhysics } from '../physics.ts';

describe('Optimist physics & right-of-way', () => {
  it('reduces upwind leeway with daggerboard down and increases downwind speed with daggerboard up', () => {
    // Upwind test (heading 48° off wind): lowered daggerboard (4) should drift less laterally than raised (0).
    const upDown = createBoatPhysics('a', 0, 0, 0.84);
    const upRaised = createBoatPhysics('b', 0, 0, 0.84);
    upDown.daggerNotch = 4;
    upDown.sailSheet = 0.25;
    upRaised.daggerNotch = 0;
    upRaised.sailSheet = 0.25;

    for (let i = 0; i < 180; i++) {
      stepBoatPhysics(upDown, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
      stepBoatPhysics(upRaised, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    // Better upwind VMG (-z progress) when daggerboard is lowered.
    expect(-upDown.z).toBeGreaterThan(-upRaised.z);

    // Downwind test (heading PI): raised daggerboard (0) should be faster than lowered (4).
    const dnRaised = createBoatPhysics('c', 0, 0, Math.PI);
    const dnLowered = createBoatPhysics('d', 0, 0, Math.PI);
    dnRaised.daggerNotch = 0;
    dnRaised.sailSheet = 0.95;
    dnLowered.daggerNotch = 4;
    dnLowered.sailSheet = 0.95;

    for (let i = 0; i < 180; i++) {
      stepBoatPhysics(dnRaised, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
      stepBoatPhysics(dnLowered, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    expect(dnRaised.speed).toBeGreaterThan(dnLowered.speed);
    expect(upDown.legSpeedRatio).toBeGreaterThan(0.7);
    expect(upDown.legSpeedRatio).toBeLessThanOrEqual(1.25);
    expect(Math.abs(upDown.heel)).toBeLessThanOrEqual(0.57);

    // Real aerodynamic sail trim response: optimal upwind trim beats over-sheeted (stalled) and over-eased (luffing).
    const upStalled = createBoatPhysics('s', 0, 0, 0.84);
    const upLuffing = createBoatPhysics('l', 0, 0, 0.84);
    upStalled.daggerNotch = 4;
    upStalled.sailSheet = 0.0;
    upLuffing.daggerNotch = 4;
    upLuffing.sailSheet = 0.85;
    for (let i = 0; i < 180; i++) {
      stepBoatPhysics(upStalled, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
      stepBoatPhysics(upLuffing, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    expect(upDown.speed).toBeGreaterThan(upStalled.speed * 1.15);
    expect(upDown.speed).toBeGreaterThan(upLuffing.speed * 2.0);
    expect(upStalled.telltaleOuter).toBe('stalled');
    expect(upLuffing.telltaleInner).toBe('luffing');

    // Tack symmetry & recovery: tacking from starboard (-45°) to port (+45°) without touching sail recovers speed cleanly.
    const tackBoat = createBoatPhysics('tack', 0, 0, -0.785);
    tackBoat.daggerNotch = 4;
    tackBoat.sailSheet = 0.16;
    for (let i = 0; i < 180; i++) {
      stepBoatPhysics(tackBoat, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    const speedBeforeTack = tackBoat.speed;
    for (let i = 180; i < 390; i++) {
      const err = 0.785 - tackBoat.heading;
      const steer = err > 0.04 ? 1 : err < -0.04 ? -1 : 0;
      stepBoatPhysics(tackBoat, { steer, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    expect(tackBoat.speed).toBeGreaterThan(speedBeforeTack * 0.8);

    // Downwind sail trim response: eased sail (1.0) is much faster than over-sheeted (0.1).
    const dnTight = createBoatPhysics('dt', 0, 0, Math.PI - 0.08);
    dnTight.daggerNotch = 0;
    dnTight.sailSheet = 0.1;
    for (let i = 0; i < 180; i++) {
      stepBoatPhysics(dnTight, { steer: 0, sheet: 0, daggerDelta: 0 }, 1 / 30, i / 30);
    }
    expect(dnRaised.speed).toBeGreaterThan(dnTight.speed * 1.5);
  });

  it('uses exact Optimist hull polygon (SAT) for collisions, right-of-way, and 5s cooldown', () => {
    // Two parallel boats 1.4m apart side-by-side (hull beam is 1.16m -> 0.24m clear gap):
    // must NOT collide even though 1.4m is well inside a circular bounding radius.
    const parallelA = createBoatPhysics('pa', 0, 0, 0);
    const parallelB = createBoatPhysics('pb', 1.4, 0, 0);
    expect(resolveCollisions([parallelA, parallelB], new Map(), 10000, 0, [])).toHaveLength(0);

    // Same 1.4m center distance bow-to-stern (hull length is 2.32m -> hulls overlap by 0.92m): MUST collide.
    const bowA = createBoatPhysics('ba', 0, 0, 0);
    const bowB = createBoatPhysics('bb', 0, -1.4, 0);
    expect(resolveCollisions([bowA, bowB], new Map(), 10000, 0, [])).toHaveLength(1);

    // Crossing starboard vs port with actual hull overlap:
    const stbd = createBoatPhysics('stbd', 0, 0, -0.8);
    stbd.awa = 0.8; // wind from starboard (starboard tack)
    const port = createBoatPhysics('port', 1.2, 0, 0.8);
    port.awa = -0.8; // wind from port (port tack)

    const cooldowns = new Map<string, number>();
    const first = resolveCollisions([stbd, port], cooldowns, 10000, 0, []);
    expect(first).toHaveLength(1);
    expect(first[0]?.offenderId).toBe('port');
    expect(first[0]?.addedSeconds).toBe(15);
    // Boats pass through each other without physical displacement (reduces ping rubber-banding).
    expect(stbd.x).toBe(0);
    expect(port.x).toBe(1.2);

    // Re-colliding within 5s should not re-penalize.
    port.x = stbd.x + 1.0;
    port.z = stbd.z;
    const withinCooldown = resolveCollisions([stbd, port], cooldowns, 12000, 0, []);
    expect(withinCooldown).toHaveLength(0);
  });
});
