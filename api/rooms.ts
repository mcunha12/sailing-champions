import type { IncomingMessage, ServerResponse } from 'node:http';

interface PublicRoomRecord {
  code: string;
  hostNick: string;
  playerCount: number;
  maxPlayers: number;
  phase: 'lobby' | 'pre_start' | 'racing' | 'finished';
  createdAtMs: number;
  updatedAtMs: number;
}

const ROOM_TTL_MS = 35_000;
const KV_HASH_KEY = 'sailing_champions:public_rooms:v1';

// In-memory fallback store (works immediately on Vercel warm instances without external setup).
const memoryRooms = new Map<string, PublicRoomRecord>();

function getKvConfig(): { url: string; token: string } | null {
  const url = (process.env['KV_REST_API_URL'] ?? process.env['UPSTASH_REDIS_REST_URL'] ?? '').trim();
  const token = (process.env['KV_REST_API_TOKEN'] ?? process.env['UPSTASH_REDIS_REST_TOKEN'] ?? '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function kvCommand(cmd: unknown[]): Promise<unknown> {
  const cfg = getKvConfig();
  if (!cfg) return null;
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(cmd)
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as { result?: unknown };
  return json.result ?? null;
}

async function listRooms(nowMs: number): Promise<PublicRoomRecord[]> {
  const cfg = getKvConfig();
  if (cfg) {
    try {
      const raw = await kvCommand(['HVALS', KV_HASH_KEY]);
      if (Array.isArray(raw)) {
        const active: PublicRoomRecord[] = [];
        const expiredCodes: string[] = [];
        for (const item of raw) {
          if (typeof item !== 'string') continue;
          try {
            const parsed = JSON.parse(item) as PublicRoomRecord;
            if (nowMs - parsed.updatedAtMs <= ROOM_TTL_MS) {
              active.push(parsed);
            } else {
              expiredCodes.push(parsed.code);
            }
          } catch {
            // ignore malformed entry
          }
        }
        if (expiredCodes.length > 0) {
          void kvCommand(['HDEL', KV_HASH_KEY, ...expiredCodes]);
        }
        return active.sort((a, b) => b.createdAtMs - a.createdAtMs);
      }
    } catch {
      // fall back to in-memory
    }
  }

  const active: PublicRoomRecord[] = [];
  for (const [code, room] of memoryRooms.entries()) {
    if (nowMs - room.updatedAtMs > ROOM_TTL_MS) {
      memoryRooms.delete(code);
    } else {
      active.push(room);
    }
  }
  return active.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

async function upsertRoom(record: PublicRoomRecord): Promise<void> {
  memoryRooms.set(record.code, record);
  const cfg = getKvConfig();
  if (cfg) {
    try {
      await kvCommand(['HSET', KV_HASH_KEY, record.code, JSON.stringify(record)]);
    } catch {
      // ignore transient KV error
    }
  }
}

async function deleteRoom(code: string): Promise<void> {
  memoryRooms.delete(code);
  const cfg = getKvConfig();
  if (cfg) {
    try {
      await kvCommand(['HDEL', KV_HASH_KEY, code]);
    } catch {
      // ignore
    }
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
  } catch {
    return null;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const nowMs = Date.now();
  const url = new URL(req.url ?? '/api/rooms', 'http://localhost');

  if (req.method === 'GET') {
    const rooms = await listRooms(nowMs);
    res.statusCode = 200;
    res.end(JSON.stringify({ rooms, serverNowMs: nowMs }));
    return;
  }

  if (req.method === 'DELETE') {
    const code = (url.searchParams.get('code') ?? '').trim().toUpperCase();
    if (/^[A-Z0-9]{4}$/.test(code)) {
      await deleteRoom(code);
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === 'POST') {
    const body = (await readJsonBody(req)) as Partial<PublicRoomRecord> | null;
    const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
    const hostNick = typeof body?.hostNick === 'string' ? body.hostNick.trim().slice(0, 16) : '';
    if (!/^[A-Z0-9]{4}$/.test(code) || hostNick.length < 2) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'invalid_room' }));
      return;
    }

    const existing = memoryRooms.get(code);
    const phase =
      body?.phase === 'pre_start' || body?.phase === 'racing' || body?.phase === 'finished'
        ? body.phase
        : 'lobby';

    const record: PublicRoomRecord = {
      code,
      hostNick,
      playerCount: Math.max(1, Math.min(20, Number(body?.playerCount ?? 1))),
      maxPlayers: Math.max(1, Math.min(20, Number(body?.maxPlayers ?? 20))),
      phase,
      createdAtMs: typeof body?.createdAtMs === 'number' ? body.createdAtMs : (existing?.createdAtMs ?? nowMs),
      updatedAtMs: nowMs
    };

    await upsertRoom(record);
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, room: record }));
    return;
  }

  res.statusCode = 405;
  res.end(JSON.stringify({ error: 'method_not_allowed' }));
}
