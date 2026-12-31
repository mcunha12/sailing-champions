import {
  RECONNECT_WINDOW_MS,
  type BoatInput,
  type ClientBoatPose,
  type ClientMessage,
  type PenaltyEvent,
  type PublicRoomSummary,
  type RoomStateSnapshot,
  type ServerMessage
} from '../../shared/protocol.ts';
import { WebRtcRoomTransport } from './webrtcTransport.ts';

export type ConnectionStatus = 'connected' | 'reconnecting' | 'lost';

export interface NetCallbacks {
  onWelcome: (playerId: string, state: RoomStateSnapshot) => void;
  onState: (state: RoomStateSnapshot) => void;
  onPenalty: (event: PenaltyEvent) => void;
  onHostTransferred: (newHostId: string) => void;
  onError: (code: string, message: string) => void;
  onConnectionStatus: (status: ConnectionStatus) => void;
  onPingUpdate?: (pingMs: number, clockOffsetMs: number) => void;
}

/**
 * Dual-mode multiplayer transport:
 * - On localhost (or when VITE_WS_URL is set): connects to the Node WebSocket server.
 * - On Vercel (or any static host without VITE_WS_URL): uses 100% browser-native WebRTC
 *   Host-Authoritative Star Topology (up to 20 players directly on Vercel, zero extra servers!).
 */
export class GameNetClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private lostTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastSession: { code: string; playerId: string } | null = null;
  private pendingQueue: ClientMessage[] = [];
  private closedManually = false;
  private readonly callbacks: NetCallbacks;
  private readonly useWebRtc: boolean;
  private webrtc: WebRtcRoomTransport | null = null;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
    const configuredWs = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    this.useWebRtc = !configuredWs && !isLocalhost;
  }

  connect(): void {
    this.startPingLoop();
    if (this.useWebRtc) {
      if (!this.webrtc) {
        this.webrtc = new WebRtcRoomTransport(this.callbacks);
      }
      this.callbacks.onConnectionStatus('connected');
      return;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedManually = false;

    const configuredWs = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = configuredWs && configuredWs.length > 0 ? configuredWs : `${proto}//${window.location.host}/ws`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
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
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.closedManually || !this.lastSession) return;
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
    if (this.useWebRtc) {
      if (!this.webrtc) this.webrtc = new WebRtcRoomTransport(this.callbacks);
      this.webrtc.send(msg);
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
    if (this.useWebRtc) {
      this.webrtc?.sendInput(input);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'input', input });
    }
  }

  sendBoatPose(pose: ClientBoatPose): void {
    if (this.useWebRtc) {
      this.webrtc?.sendBoatPose(pose);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'boat_pose', pose });
    }
  }

  async fetchPublicRooms(): Promise<{ rooms: PublicRoomSummary[]; pingMs: number }> {
    const t0 = performance.now();
    try {
      const resp = await fetch('/api/rooms', { cache: 'no-store' });
      const pingMs = Math.max(1, Math.round(performance.now() - t0));
      if (!resp.ok) return { rooms: [], pingMs };
      const data = (await resp.json()) as { rooms?: PublicRoomSummary[] };
      return {
        rooms: Array.isArray(data.rooms) ? data.rooms : [],
        pingMs
      };
    } catch {
      return { rooms: [], pingMs: Math.max(1, Math.round(performance.now() - t0)) };
    }
  }

  retryReconnect(): void {
    if (this.useWebRtc) {
      this.webrtc?.retryReconnect();
      return;
    }
    this.clearTimers();
    this.callbacks.onConnectionStatus('reconnecting');
    this.connect();
  }

  clearSession(): void {
    this.lastSession = null;
    this.clearTimers();
    this.callbacks.onConnectionStatus('connected');
  }

  dispose(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.webrtc?.dispose();
    this.webrtc = null;
    this.ws?.close();
    this.ws = null;
  }

  private startPingLoop(): void {
    if (this.pingTimer !== null) return;
    this.pingTimer = window.setInterval(() => {
      if (this.useWebRtc) {
        this.webrtc?.sendPing();
      } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendRaw({ type: 'ping', clientSentMs: Date.now() });
      }
    }, 2000);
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
