import {
  FINISH_CUTOFF_SECONDS,
  MAX_PLAYERS,
  NickSchema,
  PENALTY_SECONDS,
  RECONNECT_WINDOW_MS,
  RoomCodeSchema,
  START_PROCEDURE_SECONDS,
  type BoatCustomization,
  type BoatInput,
  type BoatSnapshot,
  type ClientBoatPose,
  type CourseId,
  type LobbyPlayer,
  type PenaltyEvent,
  type PublicRoomSummary,
  type RankingEntry,
  type RoomPhase,
  type RoomStateSnapshot
} from '../shared/protocol.ts';
import {
  computeCourseProgress,
  createInitialCourseState,
  getCourseDefinition,
  updateCourseProgress,
  type CourseState
} from '../shared/course.ts';
import {
  computeWindShadowFactor,
  createBoatPhysics,
  resolveCollisions,
  stepBoatPhysics,
  type BoatPhysicsState
} from '../shared/physics.ts';
import {
  computeBotInput,
  createBotRuntime,
  pickBotNames,
  type BotRuntimeState
} from '../shared/botAi.ts';
import { sampleWind } from '../shared/wind.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface PlayerRecord {
  id: string;
  nick: string;
  sailCode: string;
  hullColor: string;
  isBot: boolean;
  botState: BotRuntimeState | null;
  ready: boolean;
  connected: boolean;
  joinedAtMs: number;
  disconnectedAtMs: number | null;
  ghostUntilMs: number;
  input: BoatInput;
  pendingDaggerDelta: number;
  hasClientAuthority: boolean;
  prevCourseX: number;
  prevCourseZ: number;
  physics: BoatPhysicsState;
  course: CourseState;
  penaltySeconds: number;
  dnf: boolean;
}

interface RoomRecord {
  code: string;
  courseId: CourseId;
  phase: RoomPhase;
  hostId: string;
  raceIndex: number;
  windSeed: number;
  createdAtMs: number;
  raceStartEpochMs: number | null;
  elapsedSeconds: number;
  countdownSeconds: number;
  raceTimeSeconds: number;
  finishCutoffRemainingSeconds: number | null;
  players: PlayerRecord[];
  cooldowns: Map<string, number>;
}

export type RoomActionError = {
  ok: false;
  code: 'nick_invalido' | 'codigo_invalido' | 'sala_cheia' | 'regata_andamento' | 'desconhecido';
  message: string;
};

export type RoomActionOk<T> = { ok: true } & T;

export interface TickEvents {
  penalties: Array<{ roomCode: string; event: PenaltyEvent }>;
  hostTransfers: Array<{ roomCode: string; newHostId: string }>;
}

function randomInt(min: number, maxExclusive: number): number {
  return min + Math.floor(Math.random() * (maxExclusive - min));
}

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `p-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `R${randomInt(100, 999)}`;
}

function makeUniqueNick(baseNick: string, players: readonly PlayerRecord[]): string {
  const taken = new Set(players.map((p) => p.nick.toLowerCase()));
  if (!taken.has(baseNick.toLowerCase())) return baseNick;
  for (let n = 2; n <= MAX_PLAYERS + 2; n++) {
    const candidate = `${baseNick} ${n}`.slice(0, 16);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return baseNick;
}

function spawnPosition(index: number, total: number): { x: number; z: number } {
  const cols = Math.min(total, 10);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const spread = 8.5;
  const x = (col - (cols - 1) / 2) * spread;
  const z = 34 + row * 12;
  return { x, z };
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly playerRoom = new Map<string, string>();

  createRoom(
    rawNick: string,
    nowMs = Date.now(),
    courseId: CourseId = 'medio',
    customization?: BoatCustomization
  ): RoomActionOk<{ playerId: string; code: string; state: RoomStateSnapshot }> | RoomActionError {
    const parsed = NickSchema.safeParse(rawNick);
    if (!parsed.success) {
      return { ok: false, code: 'nick_invalido', message: 'Use de 2 a 16 caracteres' };
    }

    const code = generateRoomCode(new Set(this.rooms.keys()));
    const playerId = randomUuid();
    const player = this.createPlayerRecord(playerId, parsed.data, 0, 1, nowMs, customization);

    const room: RoomRecord = {
      code,
      courseId,
      phase: 'lobby',
      hostId: playerId,
      raceIndex: 1,
      windSeed: randomInt(1, 10000),
      createdAtMs: nowMs,
      raceStartEpochMs: null,
      elapsedSeconds: 0,
      countdownSeconds: START_PROCEDURE_SECONDS,
      raceTimeSeconds: 0,
      finishCutoffRemainingSeconds: null,
      players: [player],
      cooldowns: new Map()
    };

    this.rooms.set(code, room);
    this.playerRoom.set(playerId, code);
    return { ok: true, playerId, code, state: this.buildSnapshot(room) };
  }

  joinRoom(
    rawCode: string,
    rawNick: string,
    nowMs = Date.now(),
    customization?: BoatCustomization
  ): RoomActionOk<{ playerId: string; code: string; state: RoomStateSnapshot }> | RoomActionError {
    const nickParsed = NickSchema.safeParse(rawNick);
    if (!nickParsed.success) {
      return { ok: false, code: 'nick_invalido', message: 'Use de 2 a 16 caracteres' };
    }
    const codeParsed = RoomCodeSchema.safeParse(rawCode);
    if (!codeParsed.success) {
      return { ok: false, code: 'codigo_invalido', message: 'Sala não encontrada' };
    }

    const room = this.rooms.get(codeParsed.data);
    if (!room) {
      return { ok: false, code: 'codigo_invalido', message: 'Sala não encontrada' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, code: 'regata_andamento', message: 'Regata já em andamento' };
    }
    if (room.players.length >= MAX_PLAYERS) {
      return { ok: false, code: 'sala_cheia', message: 'Sala cheia (20/20)' };
    }

    const playerId = randomUuid();
    const uniqueNick = makeUniqueNick(nickParsed.data, room.players);
    const player = this.createPlayerRecord(
      playerId,
      uniqueNick,
      room.players.length,
      room.players.length + 1,
      nowMs,
      customization
    );
    room.players.push(player);
    this.playerRoom.set(playerId, room.code);

    return { ok: true, playerId, code: room.code, state: this.buildSnapshot(room) };
  }

  reconnect(rawCode: string, playerId: string, nowMs = Date.now()): RoomActionOk<{ code: string; state: RoomStateSnapshot }> | RoomActionError {
    const codeParsed = RoomCodeSchema.safeParse(rawCode);
    if (!codeParsed.success) {
      return { ok: false, code: 'codigo_invalido', message: 'Sala não encontrada' };
    }
    const room = this.rooms.get(codeParsed.data);
    if (!room) {
      return { ok: false, code: 'codigo_invalido', message: 'Sala não encontrada' };
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      return { ok: false, code: 'codigo_invalido', message: 'Sala não encontrada' };
    }

    player.connected = true;
    player.disconnectedAtMs = null;
    // 2s collision protection after rejoining on water.
    player.ghostUntilMs = nowMs + 2000;
    player.physics.ghost = true;
    this.playerRoom.set(playerId, room.code);
    return { ok: true, code: room.code, state: this.buildSnapshot(room) };
  }

  setCourse(playerId: string, courseId: CourseId): { roomCode: string; state: RoomStateSnapshot } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room || room.phase !== 'lobby' || room.hostId !== playerId) return null;
    room.courseId = courseId;
    return { roomCode: room.code, state: this.buildSnapshot(room) };
  }

  toggleReady(playerId: string): { roomCode: string; state: RoomStateSnapshot } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room || room.phase !== 'lobby') return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;

    player.ready = !player.ready;
    // Auto-start only when 2+ players are in the room and 100% are ready.
    const connectedPlayers = room.players.filter((p) => p.connected);
    if (connectedPlayers.length >= 2 && connectedPlayers.every((p) => p.ready)) {
      this.startRace(room);
    }

    return { roomCode: room.code, state: this.buildSnapshot(room) };
  }

  forceInit(playerId: string): { roomCode: string; state: RoomStateSnapshot } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room || room.phase !== 'lobby' || room.hostId !== playerId) return null;
    if (room.players.length < 1) return null;

    this.startRace(room);
    return { roomCode: room.code, state: this.buildSnapshot(room) };
  }

  newRace(playerId: string): { roomCode: string; state: RoomStateSnapshot } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room || room.phase !== 'finished' || room.hostId !== playerId) return null;

    room.phase = 'lobby';
    room.raceIndex += 1;
    room.windSeed += 13;
    room.countdownSeconds = START_PROCEDURE_SECONDS;
    room.raceTimeSeconds = 0;
    room.finishCutoffRemainingSeconds = null;
    room.cooldowns.clear();
    room.players = room.players.filter((p) => !p.isBot && p.connected);
    room.players.forEach((p, idx) => {
      const pos = spawnPosition(idx, room.players.length);
      p.ready = false;
      p.penaltySeconds = 0;
      p.dnf = false;
      p.course = createInitialCourseState();
      p.physics = createBoatPhysics(p.id, pos.x, pos.z, -0.55);
    });

    return { roomCode: room.code, state: this.buildSnapshot(room) };
  }

  setInput(playerId: string, input: BoatInput): void {
    const room = this.getRoomByPlayer(playerId);
    if (!room) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return;
    player.input = { steer: input.steer, sheet: input.sheet, daggerDelta: 0 };
    if (input.daggerDelta !== 0) {
      player.pendingDaggerDelta = Math.max(-4, Math.min(4, player.pendingDaggerDelta + input.daggerDelta));
    }
  }

  leaveRoom(playerId: string): { roomCode: string; newHostId: string | null; state: RoomStateSnapshot | null } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room) return null;
    this.playerRoom.delete(playerId);
    room.players = room.players.filter((p) => p.id !== playerId);

    const hasHuman = room.players.some((p) => !p.isBot);
    if (room.players.length === 0 || !hasHuman) {
      this.rooms.delete(room.code);
      return { roomCode: room.code, newHostId: null, state: null };
    }

    const newHostId = this.ensureHost(room);
    return { roomCode: room.code, newHostId, state: this.buildSnapshot(room) };
  }

  handleDisconnect(playerId: string, nowMs = Date.now()): { roomCode: string; newHostId: string | null; state: RoomStateSnapshot | null } | null {
    const room = this.getRoomByPlayer(playerId);
    if (!room) return null;

    if (room.phase === 'lobby' || room.phase === 'finished') {
      return this.leaveRoom(playerId);
    }

    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;

    player.connected = false;
    player.disconnectedAtMs = nowMs;
    player.physics.ghost = true;
    player.input = { steer: 0, sheet: 0, daggerDelta: 0 };

    const newHostId = this.ensureHost(room);
    return { roomCode: room.code, newHostId, state: this.buildSnapshot(room) };
  }

  tick(dtSeconds: number, nowMs = Date.now()): TickEvents {
    const events: TickEvents = { penalties: [], hostTransfers: [] };

    for (const room of this.rooms.values()) {
      room.elapsedSeconds += dtSeconds;

      if (room.phase !== 'pre_start' && room.phase !== 'racing') continue;

      // Remove permanently expired disconnected players (> 15s) if all connected left.
      for (const p of room.players) {
        if (!p.connected && p.disconnectedAtMs !== null && nowMs - p.disconnectedAtMs > RECONNECT_WINDOW_MS) {
          p.dnf = true;
        }
        if (p.connected && p.physics.ghost && nowMs >= p.ghostUntilMs) {
          p.physics.ghost = false;
        }
      }

      if (room.phase === 'pre_start') {
        room.countdownSeconds = Math.max(0, room.countdownSeconds - dtSeconds);
        if (room.countdownSeconds <= 0) {
          room.phase = 'racing';
          room.raceTimeSeconds = 0;
        }
      } else {
        room.raceTimeSeconds += dtSeconds;
      }

      const isRacing = room.phase === 'racing';

      const allPhysics = room.players.map((pl) => pl.physics);
      const centerWindNow = sampleWind(0, 0, room.elapsedSeconds, room.windSeed);

      // Update AI controls for all bots before physics integration.
      for (const p of room.players) {
        if (!p.isBot || !p.botState) continue;
        const aiInput = computeBotInput(
          p.botState,
          p.physics,
          p.course,
          allPhysics,
          isRacing,
          room.countdownSeconds,
          room.elapsedSeconds,
          room.windSeed,
          room.courseId
        );
        p.input = { steer: aiInput.steer, sheet: aiInput.sheet, daggerDelta: 0 };
        if (aiInput.daggerDelta !== 0) {
          p.pendingDaggerDelta = Math.max(-4, Math.min(4, p.pendingDaggerDelta + aiInput.daggerDelta));
        }
      }

      // 4 fixed physics sub-steps per 33ms tick (~120 Hz) for smooth wave-slope surfing & steering stability.
      const subSteps = 4;
      const subDt = dtSeconds / subSteps;

      for (const p of room.players) {
      if (p.hasClientAuthority && !p.physics.ghost) {
          // Client simulated its own boat locally (0ms input lag); use last course position for line crossing checks.
          const prevX = p.prevCourseX;
          const prevZ = p.prevCourseZ;
          p.prevCourseX = p.physics.x;
          p.prevCourseZ = p.physics.z;
          if (!p.dnf) {
            const courseRes = updateCourseProgress(
              p.course,
              prevX,
              prevZ,
              p.physics.x,
              p.physics.z,
              isRacing,
              room.raceTimeSeconds,
              room.courseId
            );
            if (courseRes.ocsTriggered) {
              p.penaltySeconds += PENALTY_SECONDS;
              events.penalties.push({
                roomCode: room.code,
                event: {
                  playerId: p.id,
                  reason: 'ocs',
                  addedSeconds: PENALTY_SECONDS,
                  totalSeconds: p.penaltySeconds,
                  timestampMs: nowMs
                }
              });
            }
            if (courseRes.markCompleted === 'finish' && room.finishCutoffRemainingSeconds === null) {
              room.finishCutoffRemainingSeconds = FINISH_CUTOFF_SECONDS;
            }
          }
          continue;
        }

        const prevX = p.physics.x;
        const prevZ = p.physics.z;
        const stepInput: BoatInput = {
          steer: p.input.steer,
          sheet: p.input.sheet,
          daggerDelta: Math.sign(p.pendingDaggerDelta)
        };
        if (p.pendingDaggerDelta !== 0) {
          p.pendingDaggerDelta -= Math.sign(p.pendingDaggerDelta);
        }

        const shadow = computeWindShadowFactor(p.physics, allPhysics, centerWindNow.fromRad);
        for (let s = 0; s < subSteps; s++) {
          const subInput = s === 0 ? stepInput : { steer: stepInput.steer, sheet: stepInput.sheet, daggerDelta: 0 };
          stepBoatPhysics(p.physics, subInput, subDt, room.elapsedSeconds + s * subDt, room.windSeed, shadow);
        }
        p.prevCourseX = p.physics.x;
        p.prevCourseZ = p.physics.z;

        if (!p.dnf) {
          const courseRes = updateCourseProgress(
            p.course,
            prevX,
            prevZ,
            p.physics.x,
            p.physics.z,
            isRacing,
            room.raceTimeSeconds,
            room.courseId
          );
          if (courseRes.ocsTriggered) {
            p.penaltySeconds += PENALTY_SECONDS;
            events.penalties.push({
              roomCode: room.code,
              event: {
                playerId: p.id,
                reason: 'ocs',
                addedSeconds: PENALTY_SECONDS,
                totalSeconds: p.penaltySeconds,
                timestampMs: nowMs
              }
            });
          }
          if (courseRes.markCompleted === 'finish' && room.finishCutoffRemainingSeconds === null) {
            room.finishCutoffRemainingSeconds = FINISH_CUTOFF_SECONDS;
          }
        }
      }

      const centerWind = sampleWind(0, 0, room.elapsedSeconds, room.windSeed);
      const courseBuoys = getCourseDefinition(room.courseId).buoys;
      const hits = resolveCollisions(
        room.players.map((p) => p.physics),
        room.cooldowns,
        nowMs,
        centerWind.fromRad,
        courseBuoys
      );
      for (const hit of hits) {
        const offender = room.players.find((p) => p.id === hit.offenderId);
        if (!offender || offender.course.finished) continue;
        offender.penaltySeconds += hit.addedSeconds;
        events.penalties.push({
          roomCode: room.code,
          event: {
            playerId: offender.id,
            reason: hit.reason,
            addedSeconds: hit.addedSeconds,
            totalSeconds: offender.penaltySeconds,
            timestampMs: nowMs
          }
        });
      }

      // Check race completion / 90s finish cutoff.
      if (room.phase === 'racing') {
        const activePlayers = room.players.filter((p) => !p.dnf);
        const allFinished = activePlayers.length > 0 && activePlayers.every((p) => p.course.finished);

        if (room.finishCutoffRemainingSeconds !== null) {
          room.finishCutoffRemainingSeconds = Math.max(0, room.finishCutoffRemainingSeconds - dtSeconds);
        }

        if (allFinished || (room.finishCutoffRemainingSeconds !== null && room.finishCutoffRemainingSeconds <= 0)) {
          for (const p of room.players) {
            if (!p.course.finished) p.dnf = true;
          }
          room.phase = 'finished';
        }
      }

      // Clean up empty rooms where all human players disconnected past reconnect window.
      const humans = room.players.filter((p) => !p.isBot);
      if (
        humans.length === 0 ||
        humans.every((p) => !p.connected && p.disconnectedAtMs !== null && nowMs - p.disconnectedAtMs > RECONNECT_WINDOW_MS)
      ) {
        for (const p of room.players) this.playerRoom.delete(p.id);
        this.rooms.delete(room.code);
      }
    }

    return events;
  }

  getRoomCodeForPlayer(playerId: string): string | null {
    return this.playerRoom.get(playerId) ?? null;
  }

  getRoomSnapshot(code: string): RoomStateSnapshot | null {
    const room = this.rooms.get(code);
    return room ? this.buildSnapshot(room) : null;
  }

  getAllRoomCodes(): string[] {
    return Array.from(this.rooms.keys());
  }

  listPublicRooms(nowMs = Date.now()): PublicRoomSummary[] {
    const list: PublicRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      const host = room.players.find((p) => p.id === room.hostId) ?? room.players.find((p) => !p.isBot) ?? room.players[0];
      if (!host) continue;
      list.push({
        code: room.code,
        hostNick: host.nick,
        playerCount: room.players.filter((p) => !p.isBot && p.connected).length,
        maxPlayers: MAX_PLAYERS,
        phase: room.phase,
        courseId: room.courseId,
        createdAtMs: room.createdAtMs,
        updatedAtMs: nowMs
      });
    }
    return list.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  applyClientPose(playerId: string, pose: ClientBoatPose): void {
    const room = this.getRoomByPlayer(playerId);
    if (!room || (room.phase !== 'pre_start' && room.phase !== 'racing')) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player || player.isBot || player.physics.ghost) return;

    player.hasClientAuthority = true;
    const ph = player.physics;
    ph.x = pose.x;
    ph.z = pose.z;
    ph.vx = Math.max(-12, Math.min(12, pose.vx));
    ph.vz = Math.max(-12, Math.min(12, pose.vz));
    ph.heading = pose.heading;
    ph.speed = Math.max(0, Math.min(12, pose.speed));
    ph.heel = Math.max(-0.6, Math.min(0.6, pose.heel));
    ph.pitch = Math.max(-0.5, Math.min(0.5, pose.pitch));
    ph.rudder = Math.max(-0.65, Math.min(0.65, pose.rudder));
    ph.sailAngle = pose.sailAngle;
    ph.sailSheet = Math.max(0.08, Math.min(1.0, pose.sailSheet));
    ph.daggerNotch = Math.max(0, Math.min(4, Math.round(pose.daggerNotch)));
    ph.telltaleInner = pose.telltaleInner;
    ph.telltaleOuter = pose.telltaleOuter;
    ph.luffAmount = Math.max(0, Math.min(1, pose.luffAmount));
    ph.sailEfficiency = Math.max(0, Math.min(1, pose.sailEfficiency));
    ph.speedRatio = Math.max(0, Math.min(1.3, pose.speedRatio));
    ph.legSpeedRatio = Math.max(0, Math.min(1.3, pose.legSpeedRatio));
    ph.awa = pose.awa;
  }

  private getRoomByPlayer(playerId: string): RoomRecord | null {
    const code = this.playerRoom.get(playerId);
    if (!code) return null;
    return this.rooms.get(code) ?? null;
  }

  private createPlayerRecord(
    id: string,
    nick: string,
    index: number,
    total: number,
    nowMs: number,
    customization?: BoatCustomization
  ): PlayerRecord {
    const pos = spawnPosition(index, total);
    const letters = (customization?.sailLetters ?? 'BRA').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'BRA';
    const num = (customization?.sailNumber ?? String(4100 + ((index * 37) % 890))).replace(/[^0-9]/g, '').slice(0, 4) || '4166';
    const hullColor = customization?.hullColor ?? '#ffffff';
    return {
      id,
      nick,
      sailCode: `${letters} ${num}`,
      hullColor,
      isBot: false,
      botState: null,
      ready: false,
      connected: true,
      joinedAtMs: nowMs,
      disconnectedAtMs: null,
      ghostUntilMs: 0,
      input: { steer: 0, sheet: 0, daggerDelta: 0 },
      pendingDaggerDelta: 0,
      hasClientAuthority: false,
      prevCourseX: pos.x,
      prevCourseZ: pos.z,
      physics: createBoatPhysics(id, pos.x, pos.z, -0.55),
      course: createInitialCourseState(),
      penaltySeconds: 0,
      dnf: false
    };
  }

  private startRace(room: RoomRecord): void {
    room.phase = 'pre_start';
    room.raceStartEpochMs = Date.now();
    room.elapsedSeconds = 0;
    room.countdownSeconds = START_PROCEDURE_SECONDS;
    room.raceTimeSeconds = 0;
    room.finishCutoffRemainingSeconds = null;
    room.cooldowns.clear();

    // Remove any leftover bots from previous races and fill fleet up to 20 boats.
    room.players = room.players.filter((p) => !p.isBot);
    const botsNeeded = Math.max(0, MAX_PLAYERS - room.players.length);
    if (botsNeeded > 0) {
      const takenNicks = new Set(room.players.map((p) => p.nick.toLowerCase()));
      const botSeed = room.windSeed * 31 + room.raceIndex * 997 + (room.raceStartEpochMs % 10000);
      const botNames = pickBotNames(botsNeeded, botSeed, takenNicks);
      const botCountries = ['BRA', 'ARG', 'URU', 'ESP', 'ITA', 'POR', 'FRA', 'USA'];
      const botColors = ['#ffffff', '#ffffff', '#2979c8', '#d93b3b', '#209c72', '#f29422', '#435366'];
      for (let i = 0; i < botsNeeded; i++) {
        const botId = `bot-${room.raceIndex}-${i + 1}`;
        const botCustom: BoatCustomization = {
          sailLetters: botCountries[(botSeed + i * 3) % botCountries.length]!,
          sailNumber: String(1100 + ((botSeed * 17 + i * 431) % 8800)),
          hullColor: botColors[(botSeed + i) % botColors.length]!
        };
        const botRecord = this.createPlayerRecord(
          botId,
          botNames[i]!,
          room.players.length,
          MAX_PLAYERS,
          room.raceStartEpochMs,
          botCustom
        );
        botRecord.isBot = true;
        botRecord.ready = true;
        botRecord.botState = createBotRuntime(i, botsNeeded, botSeed);
        room.players.push(botRecord);
      }
    }

    room.players.forEach((p, idx) => {
      const pos = spawnPosition(idx, room.players.length);
      p.physics = createBoatPhysics(p.id, pos.x, pos.z, -0.62);
      p.course = createInitialCourseState();
      p.penaltySeconds = 0;
      p.dnf = false;
      p.hasClientAuthority = false;
      p.prevCourseX = pos.x;
      p.prevCourseZ = pos.z;
      p.pendingDaggerDelta = 0;
      p.input = { steer: 0, sheet: 0, daggerDelta: 0 };
    });
  }

  private ensureHost(room: RoomRecord): string | null {
    const currentHost = room.players.find((p) => p.id === room.hostId && !p.isBot && p.connected);
    if (currentHost) return null;
    const nextHost = room.players
      .filter((p) => !p.isBot && p.connected)
      .sort((a, b) => a.joinedAtMs - b.joinedAtMs)[0];
    if (!nextHost) return null;
    room.hostId = nextHost.id;
    return nextHost.id;
  }

  private buildSnapshot(room: RoomRecord): RoomStateSnapshot {
    const wind = sampleWind(0, 0, room.elapsedSeconds, room.windSeed);
    const players: LobbyPlayer[] = room.players.map((p) => ({
      id: p.id,
      nick: p.nick,
      ready: p.ready,
      isHost: p.id === room.hostId,
      connected: p.connected,
      isBot: p.isBot
    }));

    const boats: BoatSnapshot[] = room.players.map((p) => ({
      id: p.id,
      nick: p.nick,
      sailCode: p.sailCode,
      hullColor: p.hullColor,
      x: Number(p.physics.x.toFixed(2)),
      z: Number(p.physics.z.toFixed(2)),
      vx: Number(p.physics.vx.toFixed(2)),
      vz: Number(p.physics.vz.toFixed(2)),
      heading: Number(p.physics.heading.toFixed(4)),
      speed: Number(p.physics.speed.toFixed(2)),
      heel: Number(p.physics.heel.toFixed(3)),
      pitch: Number(p.physics.pitch.toFixed(3)),
      rudder: Number(p.physics.rudder.toFixed(3)),
      sailAngle: Number(p.physics.sailAngle.toFixed(3)),
      sailSheet: Number(p.physics.sailSheet.toFixed(3)),
      daggerNotch: p.physics.daggerNotch,
      telltaleInner: p.physics.telltaleInner,
      telltaleOuter: p.physics.telltaleOuter,
      luffAmount: Number(p.physics.luffAmount.toFixed(2)),
      sailEfficiency: Number(p.physics.sailEfficiency.toFixed(2)),
      speedRatio: Number(p.physics.speedRatio.toFixed(2)),
      legSpeedRatio: Number(p.physics.legSpeedRatio.toFixed(2)),
      awa: Number(p.physics.awa.toFixed(3)),
      nextMark: p.course.nextMark,
      ocs: p.course.ocs,
      penaltySeconds: p.penaltySeconds,
      progress: Number(computeCourseProgress(p.course, p.physics.x, p.physics.z, room.courseId).toFixed(1)),
      finished: p.course.finished,
      finishTimeSeconds: p.course.finishTimeSeconds !== null ? Number(p.course.finishTimeSeconds.toFixed(1)) : null,
      dnf: p.dnf,
      ghost: p.physics.ghost,
      connected: p.connected,
      isBot: p.isBot
    }));

    const sorted = [...boats].sort((a, b) => {
      if (a.finished && b.finished) {
        const ta = (a.finishTimeSeconds ?? 0) + a.penaltySeconds;
        const tb = (b.finishTimeSeconds ?? 0) + b.penaltySeconds;
        return ta - tb;
      }
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
      return b.progress - a.progress;
    });

    const ranking: RankingEntry[] = sorted.map((b, idx) => ({
      id: b.id,
      nick: b.nick,
      position: idx + 1,
      rawTimeSeconds: b.finishTimeSeconds,
      penaltySeconds: b.penaltySeconds,
      correctedTimeSeconds: b.finishTimeSeconds !== null ? Number((b.finishTimeSeconds + b.penaltySeconds).toFixed(1)) : null,
      finished: b.finished,
      dnf: b.dnf,
      connected: b.connected,
      isBot: b.isBot
    }));

    return {
      code: room.code,
      courseId: room.courseId,
      phase: room.phase,
      hostId: room.hostId,
      raceIndex: room.raceIndex,
      raceTimeSeconds: Number(room.raceTimeSeconds.toFixed(1)),
      countdownSeconds: Number(room.countdownSeconds.toFixed(1)),
      finishCutoffRemainingSeconds: room.finishCutoffRemainingSeconds !== null ? Number(room.finishCutoffRemainingSeconds.toFixed(1)) : null,
      serverNowMs: Date.now(),
      raceStartEpochMs: room.raceStartEpochMs,
      windSeed: room.windSeed,
      windDirRad: Number(wind.fromRad.toFixed(3)),
      windSpeedKts: Number(wind.speedKts.toFixed(1)),
      players,
      boats,
      ranking
    };
  }
}
