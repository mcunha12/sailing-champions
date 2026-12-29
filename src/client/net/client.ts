import {
  RECONNECT_WINDOW_MS,
  type BoatInput,
  type ClientMessage,
  type PenaltyEvent,
  type RoomStateSnapshot,
  type ServerMessage
} from '../../shared/protocol.ts';
import { RoomManager } from '../../server/roomManager.ts';

export type ConnectionStatus = 'connected' | 'reconnecting' | 'lost';

export interface NetCallbacks {
  onWelcome: (playerId: string, state: RoomStateSnapshot) => void;
  onState: (state: RoomStateSnapshot) => void;
  onPenalty: (event: PenaltyEvent) => void;
  onHostTransferred: (newHostId: string) => void;
  onError: (code: string, message: string) => void;
  onConnectionStatus: (status: ConnectionStatus) => void;
}

export class GameNetClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private lostTimer: number | null = null;
  private lastSession: { code: string; playerId: string } | null = null;
  private pendingQueue: ClientMessage[] = [];
  private closedManually = false;
  private readonly callbacks: NetCallbacks;

  // In-browser fallback when hosted statically (e.g., Vercel without VITE_WS_URL).
  private localMode = false;
  private localManager: RoomManager | null = null;
  private localPlayerId: string | null = null;
  private localLoopTimer: number | null = null;
  private localLastMs = 0;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
  }

  connect(): void {
    if (this.localMode) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedManually = false;

    const configuredWs = (import.meta.env['VITE_WS_URL'] as string | undefined)?.trim();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = configuredWs && configuredWs.length > 0 ? configuredWs : `${proto}//${window.location.host}/ws`;

    // On static hosts (like Vercel) without VITE_WS_URL, switch cleanly to in-browser simulation if WS fails.
    const isStaticHost = !configuredWs && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1';

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      if (isStaticHost) this.enableLocalFallback();
      return;
    }
    this.ws = ws;

    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.clearTimers();
      this.callbacks.onConnectionStatus('connected');
      if (this.lastSession) {
        this.sendRaw({ type: 'reconnect', code: this.lastSession.code, playerId: this.lastSession.playerId });
      }
      while (this.pendingQueue.length > 0) {
        const next = this.pendingQueue.shift();
        if (next) this.sendRaw(next);
      }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(ev.data) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'welcome') {
        this.lastSession = { code: msg.state.code, playerId: msg.playerId };
        this.callbacks.onWelcome(msg.playerId, msg.state);
      } else if (msg.type === 'state') {
        this.callbacks.onState(msg.state);
      } else if (msg.type === 'penalty') {
        this.callbacks.onPenalty(msg.event);
      } else if (msg.type === 'host_transferred') {
        this.callbacks.onHostTransferred(msg.newHostId);
      } else if (msg.type === 'error') {
        this.callbacks.onError(msg.code, msg.message);
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.closedManually) return;
      if (!opened && isStaticHost) {
        this.enableLocalFallback();
        return;
      }
      if (!this.lastSession) return;
      this.callbacks.onConnectionStatus('reconnecting');
      if (this.lostTimer === null) {
        this.lostTimer = window.setTimeout(() => {
          this.callbacks.onConnectionStatus('lost');
        }, RECONNECT_WINDOW_MS);
      }
      this.reconnectTimer = window.setTimeout(() => {
        this.connect();
      }, 1500);
    };
  }

  send(msg: ClientMessage): void {
    if (this.localMode) {
      this.handleLocalMessage(msg);
      return;
    }
    if (msg.type === 'leave_room') {
      this.lastSession = null;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingQueue.push(msg);
      this.connect();
      return;
    }
    this.sendRaw(msg);
  }

  sendInput(input: BoatInput): void {
    if (this.localMode) {
      if (this.localManager && this.localPlayerId) {
        this.localManager.setInput(this.localPlayerId, input);
      }
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'input', input });
    }
  }

  retryReconnect(): void {
    if (this.localMode) return;
    this.clearTimers();
    this.callbacks.onConnectionStatus('reconnecting');
    this.connect();
  }

  clearSession(): void {
    this.lastSession = null;
    this.localPlayerId = null;
    this.clearTimers();
    this.callbacks.onConnectionStatus('connected');
  }

  dispose(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.localLoopTimer !== null) {
      window.clearInterval(this.localLoopTimer);
      this.localLoopTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  private enableLocalFallback(): void {
    if (this.localMode) return;
    this.localMode = true;
    this.localManager = new RoomManager();
    this.localLastMs = performance.now();
    this.callbacks.onConnectionStatus('connected');

    this.localLoopTimer = window.setInterval(() => {
      if (!this.localManager || !this.localPlayerId) return;
      const nowMs = performance.now();
      const dt = Math.min(0.05, Math.max(0.005, (nowMs - this.localLastMs) / 1000));
      this.localLastMs = nowMs;
      const events = this.localManager.tick(dt, Date.now());
      for (const p of events.penalties) {
        this.callbacks.onPenalty(p.event);
      }
      const code = this.localManager.getRoomCodeForPlayer(this.localPlayerId);
      if (code) {
        const snap = this.localManager.getRoomSnapshot(code);
        if (snap && (snap.phase === 'pre_start' || snap.phase === 'racing' || snap.phase === 'finished')) {
          this.callbacks.onState(snap);
        }
      }
    }, 33);

    while (this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift();
      if (next) this.handleLocalMessage(next);
    }
  }

  private handleLocalMessage(msg: ClientMessage): void {
    const rm = this.localManager;
    if (!rm) return;

    if (msg.type === 'create_room') {
      const res = rm.createRoom(msg.nick);
      if (!res.ok) {
        this.callbacks.onError(res.code, res.message);
        return;
      }
      this.localPlayerId = res.playerId;
      this.callbacks.onWelcome(res.playerId, res.state);
      return;
    }
    if (msg.type === 'join_room') {
      const res = rm.joinRoom(msg.code, msg.nick);
      if (!res.ok) {
        this.callbacks.onError(res.code, res.message);
        return;
      }
      this.localPlayerId = res.playerId;
      this.callbacks.onWelcome(res.playerId, res.state);
      return;
    }
    if (!this.localPlayerId) return;
    if (msg.type === 'toggle_ready') {
      const res = rm.toggleReady(this.localPlayerId);
      if (res) this.callbacks.onState(res.state);
    } else if (msg.type === 'force_init') {
      const res = rm.forceInit(this.localPlayerId);
      if (res) this.callbacks.onState(res.state);
    } else if (msg.type === 'new_race') {
      const res = rm.newRace(this.localPlayerId);
      if (res) this.callbacks.onState(res.state);
    } else if (msg.type === 'leave_room') {
      rm.leaveRoom(this.localPlayerId);
      this.localPlayerId = null;
    }
  }

  private sendRaw(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.lostTimer !== null) {
      window.clearTimeout(this.lostTimer);
      this.lostTimer = null;
    }
  }
}
