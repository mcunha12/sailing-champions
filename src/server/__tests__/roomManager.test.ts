import { describe, expect, it } from 'vitest';
import { RoomManager } from '../roomManager.ts';

describe('RoomManager multiplayer rules', () => {
  it('enforces 20-player cap, duplicate nick suffixes, solo force_init, and automatic host transfer', () => {
    const rm = new RoomManager();
    const created = rm.createRoom('Marcelo', 1000);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Solo player marking Ready must NOT auto-start (prevents locking out friends).
    const soloReady = rm.toggleReady(created.playerId);
    expect(soloReady?.state.phase).toBe('lobby');

    // Duplicate nick gets numeric suffix.
    const dup = rm.joinRoom(created.code, 'Marcelo', 2000);
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.state.players.find((p) => p.id === dup.playerId)?.nick).toBe('Marcelo 2');

    // Fill room up to 20, 21st must fail with sala_cheia.
    for (let i = 3; i <= 20; i++) {
      const r = rm.joinRoom(created.code, `Velejador${i}`, 2000 + i);
      expect(r.ok).toBe(true);
    }
    const overflow = rm.joinRoom(created.code, 'Extra21', 3000);
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('sala_cheia');

    // Host disconnects -> transfers automatically to next oldest player (dup).
    const disc = rm.handleDisconnect(created.playerId, 4000);
    expect(disc?.newHostId).toBe(dup.playerId);

    // New host can force_init -> enters 2-minute pre_start and fills remaining slots with bots up to 20.
    const started = rm.forceInit(dup.playerId);
    expect(started?.state.phase).toBe('pre_start');
    expect(started?.state.countdownSeconds).toBe(120);
    expect(started?.state.boats).toHaveLength(20);

    // Solo room also fills to 20 boats (1 human + 19 bots) with unique nicks.
    const solo = rm.createRoom('Solo', 5000);
    expect(solo.ok).toBe(true);
    if (!solo.ok) return;
    const soloStart = rm.forceInit(solo.playerId);
    expect(soloStart?.state.boats).toHaveLength(20);
    expect(soloStart?.state.boats.filter((b) => b.isBot)).toHaveLength(19);
    // Public room listing counts only human players, not bots.
    const listed = rm.listPublicRooms(6000).find((r) => r.code === solo.code);
    expect(listed?.playerCount).toBe(1);
  });
});
