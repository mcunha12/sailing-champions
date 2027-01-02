import Peer, { type DataConnection } from 'peerjs';
import {
  ClientMessageSchema,
  MAX_PLAYERS,
  type BoatCustomization,
  type BoatInput,
  type ClientBoatPose,
  type ClientMessage,
  type CourseId,
  type RoomStateSnapshot,
  type ServerMessage
} from '../../shared/protocol.ts';
import { RoomManager } from '../../server/roomManager.ts';
import type { NetCallbacks } from './client.ts';

const PEER_PREFIX = 'sailing-champions-v1-';

/**
 * 100% Vercel-compatible real-time multiplayer transport over WebRTC DataChannels.
 * Uses Host-Authoritative Star Topology:
 * - Host runs the exact shared RoomManager (30 Hz physics, 15 Hz broadcast).
 * - Up to 19 guests connect directly to the Host peer via the 4-char room code.
 */
export class WebRtcRoomTransport {
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private readonly guestConns = new Map<string, DataConnection>();
  private readonly playerByConn = new Map<DataConnection, string>();

  private manager: RoomManager | null = null;
  private localPlayerId: string | null = null;
  private roomCode: string | null = null;
  private isHost = false;
  private loopTimer: number | null = null;
  private directoryTimer: number | null = null;
  private lastDirectoryPushMs = 0;
  private roomCreatedAtMs = 0;
  private tickCount = 0;
  private lastTickMs = 0;
  private readonly callbacks: NetCallbacks;

  private readonly handleBeforeUnload = (): void => {
    if (this.isHost && this.roomCode) {
      void fetch(`/api/rooms?code=${encodeURIComponent(this.roomCode)}`, {
        method: 'DELETE',
        keepalive: true
      }).catch(() => {});
    }
  };

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
  }

  send(msg: ClientMessage): void {
    if (msg.type === 'create_room') {
      this.startAsHost(msg.nick, msg.courseId ?? 'medio', msg.customization);
      return;
    }
    if (msg.type === 'join_room') {
      this.joinAsGuest(msg.code.trim().toUpperCase(), msg.nick, msg.customization);
      return;
    }
    if (msg.type === 'leave_room') {
      this.leave();
      return;
    }

    if (this.isHost) {
      this.handleHostLocalAction(msg);
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg);
    }
  }

  sendInput(input: BoatInput): void {
    if (this.isHost) {
      if (this.manager && this.localPlayerId) {
        this.manager.setInput(this.localPlayerId, input);
      }
      return;
    }
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'input', input } satisfies ClientMessage);
    }
  }

  sendBoatPose(pose: ClientBoatPose): void {
    if (this.isHost) {
      if (this.manager && this.localPlayerId) {
        this.manager.applyClientPose(this.localPlayerId, pose);
      }
      return;
    }
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'boat_pose', pose } satisfies ClientMessage);
    }
  }

  sendPing(): void {
    if (this.isHost) {
      this.callbacks.onPingUpdate?.(0, 0);
      return;
    }
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'ping', clientSentMs: Date.now() } satisfies ClientMessage);
    }
  }

  retryReconnect(): void {
    if (!this.isHost && this.roomCode && this.localPlayerId && this.peer) {
      this.callbacks.onConnectionStatus('reconnecting');
      const conn = this.peer.connect(`${PEER_PREFIX}${this.roomCode}`, { reliable: true });
      this.attachGuestConnection(conn, { type: 'reconnect', code: this.roomCode, playerId: this.localPlayerId });
    }
  }

  dispose(): void {
    this.leave();
  }

  private startAsHost(
    nick: string,
    courseId: CourseId = 'medio',
    customization?: BoatCustomization
  ): void {
    this.leave();
    const rm = new RoomManager();
    const res = rm.createRoom(nick, Date.now(), courseId, customization);
    if (!res.ok) {
      this.callbacks.onError(res.code, res.message);
      return;
    }

    this.isHost = true;
    this.manager = rm;
    this.localPlayerId = res.playerId;
    this.roomCode = res.code;
    this.roomCreatedAtMs = Date.now();
    this.callbacks.onConnectionStatus('connected');
    this.callbacks.onPingUpdate?.(0, 0);
    this.callbacks.onWelcome(res.playerId, res.state);

    window.addEventListener('beforeunload', this.handleBeforeUnload);
    this.publishRoomDirectory(res.state, true);
    this.directoryTimer = window.setInterval(() => {
      if (!this.manager || !this.roomCode) return;
      const snap = this.manager.getRoomSnapshot(this.roomCode);
      if (snap) this.publishRoomDirectory(snap, true);
    }, 12_000);

    // Open Host WebRTC peer with deterministic room-code ID so friends join by code!
    const peer = new Peer(`${PEER_PREFIX}${res.code}`);
    this.peer = peer;

    peer.on('connection', (conn) => {
      this.attachHostSideGuest(conn);
    });

    peer.on('error', () => {
      // Even if signaling server is temporarily busy, solo host continues seamlessly.
    });

    // 30 Hz authoritative physics loop, 15 Hz broadcast to all guests.
    this.lastTickMs = performance.now();
    this.tickCount = 0;
    this.loopTimer = window.setInterval(() => {
      if (!this.manager || !this.roomCode) return;
      const nowMs = performance.now();
      const dt = Math.min(0.05, Math.max(0.005, (nowMs - this.lastTickMs) / 1000));
      this.lastTickMs = nowMs;
      this.tickCount += 1;

      const events = this.manager.tick(dt, Date.now());
      for (const p of events.penalties) {
        this.callbacks.onPenalty(p.event);
        this.broadcastToGuests({ type: 'penalty', event: p.event });
      }

      if (this.tickCount % 2 === 0) {
        const snap = this.manager.getRoomSnapshot(this.roomCode);
        if (snap && (snap.phase === 'pre_start' || snap.phase === 'racing' || snap.phase === 'finished')) {
          this.callbacks.onState(snap);
          this.broadcastToGuests({ type: 'state', state: snap });
        }
      }
    }, 33);
  }

  private attachHostSideGuest(conn: DataConnection): void {
    conn.on('data', (raw) => {
      const parsed = ClientMessageSchema.safeParse(raw);
      if (!parsed.success || !this.manager) return;
      const msg = parsed.data;

      if (msg.type === 'ping') {
        conn.send({ type: 'pong', clientSentMs: msg.clientSentMs, serverNowMs: Date.now() } satisfies ServerMessage);
        return;
      }

      if (msg.type === 'join_room') {
        const res = this.manager.joinRoom(msg.code, msg.nick);
        if (!res.ok) {
          conn.send({ type: 'error', code: res.code, message: res.message } satisfies ServerMessage);
          return;
        }
        this.guestConns.set(res.playerId, conn);
        this.playerByConn.set(conn, res.playerId);
        conn.send({ type: 'welcome', playerId: res.playerId, state: res.state } satisfies ServerMessage);
        this.emitStateToAll(res.state);
        return;
      }

      if (msg.type === 'reconnect') {
        const res = this.manager.reconnect(msg.code, msg.playerId);
        if (!res.ok) {
          conn.send({ type: 'error', code: res.code, message: res.message } satisfies ServerMessage);
          return;
        }
        this.guestConns.set(msg.playerId, conn);
        this.playerByConn.set(conn, msg.playerId);
        conn.send({ type: 'welcome', playerId: msg.playerId, state: res.state } satisfies ServerMessage);
        this.emitStateToAll(res.state);
        return;
      }

      const pid = this.playerByConn.get(conn);
      if (!pid) return;

      if (msg.type === 'toggle_ready') {
        const res = this.manager.toggleReady(pid);
        if (res) this.emitStateToAll(res.state);
      } else if (msg.type === 'input') {
        this.manager.setInput(pid, msg.input);
      } else if (msg.type === 'boat_pose') {
        this.manager.applyClientPose(pid, msg.pose);
      } else if (msg.type === 'leave_room') {
        this.removeGuestConn(conn, true);
      }
    });

    conn.on('close', () => {
      this.removeGuestConn(conn, false);
    });
  }

  private removeGuestConn(conn: DataConnection, intentional: boolean): void {
    const pid = this.playerByConn.get(conn);
    if (!pid || !this.manager) return;
    this.playerByConn.delete(conn);
    if (this.guestConns.get(pid) === conn) {
      this.guestConns.delete(pid);
    }
    const res = intentional ? this.manager.leaveRoom(pid) : this.manager.handleDisconnect(pid);
    if (res?.state) {
      this.emitStateToAll(res.state);
    }
  }

  private handleHostLocalAction(msg: ClientMessage): void {
    if (!this.manager || !this.localPlayerId) return;
    if (msg.type === 'set_course') {
      const res = this.manager.setCourse(this.localPlayerId, msg.courseId);
      if (res) this.emitStateToAll(res.state);
    } else if (msg.type === 'toggle_ready') {
      const res = this.manager.toggleReady(this.localPlayerId);
      if (res) this.emitStateToAll(res.state);
    } else if (msg.type === 'force_init') {
      const res = this.manager.forceInit(this.localPlayerId);
      if (res) this.emitStateToAll(res.state);
    } else if (msg.type === 'new_race') {
      const res = this.manager.newRace(this.localPlayerId);
      if (res) this.emitStateToAll(res.state);
    }
  }

  private joinAsGuest(code: string, nick: string, customization?: BoatCustomization): void {
    this.leave();
    this.isHost = false;
    this.roomCode = code;

    const peer = new Peer();
    this.peer = peer;

    peer.on('open', () => {
      const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
      this.attachGuestConnection(conn, { type: 'join_room', nick, code, customization });
    });

    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') {
        this.callbacks.onError('codigo_invalido', 'Sala não encontrada');
      } else {
        this.callbacks.onError('desconhecido', 'Não foi possível conectar à sala');
      }
    });
  }

  private attachGuestConnection(conn: DataConnection, initialMsg: ClientMessage): void {
    this.hostConn = conn;

    conn.on('open', () => {
      this.callbacks.onConnectionStatus('connected');
      conn.send(initialMsg);
    });

    conn.on('data', (raw) => {
      const msg = raw as ServerMessage;
      if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
      if (msg.type === 'welcome') {
        this.localPlayerId = msg.playerId;
        this.callbacks.onWelcome(msg.playerId, msg.state);
      } else if (msg.type === 'state') {
        this.callbacks.onState(msg.state);
      } else if (msg.type === 'pong') {
        const now = Date.now();
        const rtt = Math.max(0, Math.round(now - msg.clientSentMs));
        const offset = Math.round(msg.serverNowMs - (msg.clientSentMs + rtt / 2));
        this.callbacks.onPingUpdate?.(rtt, offset);
      } else if (msg.type === 'penalty') {
        this.callbacks.onPenalty(msg.event);
      } else if (msg.type === 'host_transferred') {
        this.callbacks.onHostTransferred(msg.newHostId);
      } else if (msg.type === 'error') {
        this.callbacks.onError(msg.code, msg.message);
      }
    });

    conn.on('close', () => {
      if (this.localPlayerId) {
        this.callbacks.onConnectionStatus('lost');
      }
    });
  }

  private emitStateToAll(state: RoomStateSnapshot): void {
    this.callbacks.onState(state);
    this.broadcastToGuests({ type: 'state', state });
    if (this.isHost) {
      this.publishRoomDirectory(state, false);
    }
  }

  private publishRoomDirectory(state: RoomStateSnapshot, force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastDirectoryPushMs < 2500) return;
    this.lastDirectoryPushMs = now;
    const hostPlayer = state.players.find((p) => p.isHost) ?? state.players[0];
    if (!hostPlayer) return;
    void fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: state.code,
        hostNick: hostPlayer.nick,
        playerCount: state.players.filter((p) => p.connected).length,
        maxPlayers: MAX_PLAYERS,
        phase: state.phase,
        createdAtMs: this.roomCreatedAtMs || now
      })
    }).catch(() => {
      // Directory unavailable in offline/dev mode; room still works via direct code.
    });
  }

  private broadcastToGuests(msg: ServerMessage): void {
    for (const conn of this.guestConns.values()) {
      if (conn.open) conn.send(msg);
    }
  }

  private leave(): void {
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    if (this.directoryTimer !== null) {
      window.clearInterval(this.directoryTimer);
      this.directoryTimer = null;
    }
    if (this.isHost && this.roomCode) {
      void fetch(`/api/rooms?code=${encodeURIComponent(this.roomCode)}`, {
        method: 'DELETE',
        keepalive: true
      }).catch(() => {});
    }
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (!this.isHost && this.hostConn?.open) {
      this.hostConn.send({ type: 'leave_room' } satisfies ClientMessage);
    }
    this.hostConn?.close();
    this.hostConn = null;
    for (const conn of this.guestConns.values()) {
      conn.close();
    }
    this.guestConns.clear();
    this.playerByConn.clear();
    this.peer?.destroy();
    this.peer = null;
    this.manager = null;
    this.localPlayerId = null;
    this.roomCode = null;
    this.isHost = false;
  }
}
