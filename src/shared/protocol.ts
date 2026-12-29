import { z } from 'zod';

export const MAX_PLAYERS = 20;
export const START_PROCEDURE_SECONDS = 120;
export const PENALTY_SECONDS = 15;
export const COLLISION_COOLDOWN_MS = 5000;
export const RECONNECT_WINDOW_MS = 15000;
export const FINISH_CUTOFF_SECONDS = 90;

export const NickSchema = z
  .string()
  .trim()
  .min(2, 'Use de 2 a 16 caracteres')
  .max(16, 'Use de 2 a 16 caracteres')
  .regex(/^[\p{L}\p{N} _-]+$/u, 'Use de 2 a 16 caracteres');

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/, 'Sala não encontrada');

export const DaggerNotchSchema = z.number().int().min(0).max(4);

export const BoatInputSchema = z.object({
  steer: z.number().int().min(-1).max(1),
  sheet: z.number().int().min(-1).max(1),
  daggerDelta: z.number().int().min(-1).max(1)
});

export type BoatInput = z.infer<typeof BoatInputSchema>;

export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_room'), nick: z.string() }),
  z.object({ type: z.literal('join_room'), nick: z.string(), code: z.string() }),
  z.object({ type: z.literal('reconnect'), code: z.string(), playerId: z.string() }),
  z.object({ type: z.literal('toggle_ready') }),
  z.object({ type: z.literal('force_init') }),
  z.object({ type: z.literal('input'), input: BoatInputSchema }),
  z.object({ type: z.literal('new_race') }),
  z.object({ type: z.literal('leave_room') })
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export type RoomPhase = 'lobby' | 'pre_start' | 'racing' | 'finished';

export type MarkId = 'start' | 'boia_1' | 'gate' | 'finish' | 'done';

export type PenaltyReason = 'ocs' | 'buoy' | 'collision';

export type TelltaleState = 'streaming' | 'luffing' | 'stalled';

export interface LobbyPlayer {
  id: string;
  nick: string;
  ready: boolean;
  isHost: boolean;
  connected: boolean;
}

export interface BoatSnapshot {
  id: string;
  nick: string;
  x: number;
  z: number;
  heading: number;
  speed: number;
  heel: number;
  pitch: number;
  rudder: number;
  sailAngle: number;
  sailSheet: number;
  daggerNotch: number;
  telltaleInner: TelltaleState;
  telltaleOuter: TelltaleState;
  luffAmount: number;
  sailEfficiency: number;
  speedRatio: number;
  legSpeedRatio: number;
  awa: number;
  nextMark: MarkId;
  ocs: boolean;
  penaltySeconds: number;
  progress: number;
  finished: boolean;
  finishTimeSeconds: number | null;
  dnf: boolean;
  ghost: boolean;
  connected: boolean;
}

export interface RankingEntry {
  id: string;
  nick: string;
  position: number;
  rawTimeSeconds: number | null;
  penaltySeconds: number;
  correctedTimeSeconds: number | null;
  finished: boolean;
  dnf: boolean;
  connected: boolean;
}

export interface PenaltyEvent {
  playerId: string;
  reason: PenaltyReason;
  addedSeconds: number;
  totalSeconds: number;
  timestampMs: number;
}

export interface RoomStateSnapshot {
  code: string;
  phase: RoomPhase;
  hostId: string;
  raceIndex: number;
  raceTimeSeconds: number;
  countdownSeconds: number;
  finishCutoffRemainingSeconds: number | null;
  windDirRad: number;
  windSpeedKts: number;
  players: LobbyPlayer[];
  boats: BoatSnapshot[];
  ranking: RankingEntry[];
}

export type ServerMessage =
  | { type: 'welcome'; playerId: string; state: RoomStateSnapshot }
  | { type: 'state'; state: RoomStateSnapshot }
  | { type: 'penalty'; event: PenaltyEvent }
  | { type: 'host_transferred'; newHostId: string }
  | { type: 'error'; code: 'nick_invalido' | 'codigo_invalido' | 'sala_cheia' | 'regata_andamento' | 'desconhecido'; message: string };
