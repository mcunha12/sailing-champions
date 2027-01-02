import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { ClientMessageSchema, type ServerMessage } from '../shared/protocol.ts';
import { RoomManager } from './roomManager.ts';

const PORT = Number(process.env['PORT'] ?? 3001);
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary'
};

const manager = new RoomManager();
const socketsByPlayer = new Map<string, WebSocket>();
const playerBySocket = new Map<WebSocket, string>();

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(code: string, msg: ServerMessage): void {
  const snap = manager.getRoomSnapshot(code);
  if (!snap) return;
  for (const p of snap.players) {
    const ws = socketsByPlayer.get(p.id);
    if (ws) send(ws, msg);
  }
}

const server = http.createServer((req, res) => {
  const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
  if (reqPath === '/api/rooms') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ rooms: manager.listPublicRooms(), serverNowMs: Date.now() }));
    return;
  }

  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Sailor Game WebSocket server running. Use Vite dev server on :5173.');
    return;
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString('utf-8'));
    } catch {
      send(ws, { type: 'error', code: 'desconhecido', message: 'Mensagem inválida' });
      return;
    }

    const parsed = ClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      send(ws, { type: 'error', code: 'desconhecido', message: 'Comando inválido' });
      return;
    }

    const msg = parsed.data;

    if (msg.type === 'list_rooms') {
      send(ws, { type: 'room_list', rooms: manager.listPublicRooms() });
      return;
    }

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', clientSentMs: msg.clientSentMs, serverNowMs: Date.now() });
      return;
    }

    if (msg.type === 'create_room') {
      const res = manager.createRoom(msg.nick, Date.now(), msg.courseId ?? 'medio', msg.customization);
      if (!res.ok) {
        send(ws, { type: 'error', code: res.code, message: res.message });
        return;
      }
      socketsByPlayer.set(res.playerId, ws);
      playerBySocket.set(ws, res.playerId);
      send(ws, { type: 'welcome', playerId: res.playerId, state: res.state });
      return;
    }

    if (msg.type === 'join_room') {
      const res = manager.joinRoom(msg.code, msg.nick, Date.now(), msg.customization);
      if (!res.ok) {
        send(ws, { type: 'error', code: res.code, message: res.message });
        return;
      }
      socketsByPlayer.set(res.playerId, ws);
      playerBySocket.set(ws, res.playerId);
      send(ws, { type: 'welcome', playerId: res.playerId, state: res.state });
      broadcastRoom(res.code, { type: 'state', state: res.state });
      return;
    }

    if (msg.type === 'reconnect') {
      const res = manager.reconnect(msg.code, msg.playerId);
      if (!res.ok) {
        send(ws, { type: 'error', code: res.code, message: res.message });
        return;
      }
      socketsByPlayer.set(msg.playerId, ws);
      playerBySocket.set(ws, msg.playerId);
      send(ws, { type: 'welcome', playerId: msg.playerId, state: res.state });
      broadcastRoom(res.code, { type: 'state', state: res.state });
      return;
    }

    const playerId = playerBySocket.get(ws);
    if (!playerId) return;

    if (msg.type === 'set_course') {
      const res = manager.setCourse(playerId, msg.courseId);
      if (res) broadcastRoom(res.roomCode, { type: 'state', state: res.state });
      return;
    }

    if (msg.type === 'toggle_ready') {
      const res = manager.toggleReady(playerId);
      if (res) broadcastRoom(res.roomCode, { type: 'state', state: res.state });
      return;
    }

    if (msg.type === 'force_init') {
      const res = manager.forceInit(playerId);
      if (res) broadcastRoom(res.roomCode, { type: 'state', state: res.state });
      return;
    }

    if (msg.type === 'new_race') {
      const res = manager.newRace(playerId);
      if (res) broadcastRoom(res.roomCode, { type: 'state', state: res.state });
      return;
    }

    if (msg.type === 'input') {
      manager.setInput(playerId, msg.input);
      return;
    }

    if (msg.type === 'boat_pose') {
      manager.applyClientPose(playerId, msg.pose);
      return;
    }

    if (msg.type === 'leave_room') {
      socketsByPlayer.delete(playerId);
      playerBySocket.delete(ws);
      const res = manager.leaveRoom(playerId);
      if (res?.state) {
        if (res.newHostId) {
          broadcastRoom(res.roomCode, { type: 'host_transferred', newHostId: res.newHostId });
        }
        broadcastRoom(res.roomCode, { type: 'state', state: res.state });
      }
    }
  });

  ws.on('close', () => {
    const playerId = playerBySocket.get(ws);
    if (!playerId) return;
    playerBySocket.delete(ws);
    if (socketsByPlayer.get(playerId) === ws) {
      socketsByPlayer.delete(playerId);
    }
    const res = manager.handleDisconnect(playerId);
    if (res?.state) {
      if (res.newHostId) {
        broadcastRoom(res.roomCode, { type: 'host_transferred', newHostId: res.newHostId });
      }
      broadcastRoom(res.roomCode, { type: 'state', state: res.state });
    }
  });
});

// 30 Hz authoritative physics loop, 15 Hz state broadcast.
let tickCount = 0;
let lastTickMs = Date.now();
const loop = setInterval(() => {
  const nowMs = Date.now();
  const dt = Math.min(0.05, Math.max(0.005, (nowMs - lastTickMs) / 1000));
  lastTickMs = nowMs;
  tickCount += 1;

  const events = manager.tick(dt, nowMs);
  for (const p of events.penalties) {
    broadcastRoom(p.roomCode, { type: 'penalty', event: p.event });
  }

  if (tickCount % 2 === 0) {
    for (const code of manager.getAllRoomCodes()) {
      const snap = manager.getRoomSnapshot(code);
      if (snap && (snap.phase === 'pre_start' || snap.phase === 'racing' || snap.phase === 'finished')) {
        broadcastRoom(code, { type: 'state', state: snap });
      }
    }
  }
}, 33);

server.listen(PORT, () => {
  console.log(`Sailor Game server listening on http://127.0.0.1:${PORT}`);
});

function shutdown(): void {
  clearInterval(loop);
  wss.close();
  server.close();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
