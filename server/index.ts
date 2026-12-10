import cors from 'cors';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocketServer, type WebSocket } from 'ws';
import { isValidAudiusId, searchAudius } from './audius.js';
import { getLanNetworkInfo } from './lanInfo.js';
import { fetchSyncedLyrics } from './lyrics.js';
import { RoomManager } from './roomManager.js';
import {
  AUDIO_CACHE_DIR,
  ensureAudioCacheDir,
  getDiscoverSuggestions,
  killActiveDownloads,
  searchYouTube,
} from './youtube.js';

const PORT = Number(process.env.PORT ?? 3000);
const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN ?? '').trim();
const app = express();
app.set('trust proxy', 1);

function isAllowedOrigin(origin: string | undefined, requestHost?: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGIN && origin === ALLOWED_ORIGIN) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (requestHost && parsedOrigin.host === requestHost) {
      return true;
    }
    const rawHost = parsedOrigin.hostname;
    const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
      return true;
    }
    if (net.isIPv4(host)) {
      return (
        host.startsWith('192.168.') ||
        host.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      );
    }
    return false;
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  cors({
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin, req.headers.host));
    },
  })(req, res, next);
});

ensureAudioCacheDir();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: Date.now() });
});

app.get('/api/lan-info', async (_req, res) => {
  const info = await getLanNetworkInfo(PORT);
  res.json(info);
});

app.get('/api/youtube/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
  if (!q) {
    res.json({ results: [] });
    return;
  }
  try {
    const [audiusResults, ytResults] = await Promise.all([
      searchAudius(q).catch(() => []),
      searchYouTube(q).catch(() => []),
    ]);
    res.json({ results: [...audiusResults, ...ytResults] });
  } catch (err: unknown) {
    console.error('[youtube/search]', err);
    res.status(500).json({ error: 'Music search failed', results: [] });
  }
});

app.get('/api/audius/stream/:trackId', async (req, res) => {
  const { trackId } = req.params;
  if (!isValidAudiusId(trackId)) {
    res.status(400).json({ error: 'Invalid Audius track ID' });
    return;
  }
  try {
    const upstream = await fetch(
      `https://api.audius.co/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=Moshpit`,
      { redirect: 'follow', signal: AbortSignal.timeout(20_000) }
    );
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'Failed to stream Audius track' });
      return;
    }
    const contentType = upstream.headers.get('content-type') ?? 'audio/mpeg';
    res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const arrayBuf = await upstream.arrayBuffer();
    res.send(Buffer.from(arrayBuf));
  } catch {
    res.status(502).json({ error: 'Audius stream failed' });
  }
});

app.get('/api/discover', async (req, res) => {
  const seedId = typeof req.query.seedId === 'string' ? req.query.seedId.trim() : undefined;
  const seedTitle = typeof req.query.seedTitle === 'string' ? req.query.seedTitle.trim().slice(0, 120) : undefined;
  const seedArtist = typeof req.query.seedArtist === 'string' ? req.query.seedArtist.trim().slice(0, 80) : undefined;
  const excludeRaw = typeof req.query.exclude === 'string' ? req.query.exclude : '';
  const excludeIds = excludeRaw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 100);

  try {
    const data = await getDiscoverSuggestions({
      seedId,
      seedTitle,
      seedArtist,
      excludeIds,
    });
    res.json(data);
  } catch (err: unknown) {
    console.error('[discover]', err);
    res.status(500).json({ error: 'Discover fetch failed' });
  }
});

app.get('/api/lyrics', async (req, res) => {
  const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 200) : '';
  const artist = typeof req.query.artist === 'string' ? req.query.artist.trim().slice(0, 200) : '';
  const duration = Number(req.query.duration ?? 0) || undefined;
  if (!title) {
    res.json({ synced: false, lines: [], trackName: '', artistName: '', source: 'none' });
    return;
  }
  const data = await fetchSyncedLyrics(title, artist, duration);
  res.json(data);
});

app.get('/api/qr', async (req, res) => {
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  if (!url || url.length > 512) {
    res.status(400).json({ error: 'Invalid or missing url query parameter' });
    return;
  }
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      margin: 2,
      width: 280,
      color: { dark: '#10b981', light: '#09090b' },
    });
    res.json({ dataUrl });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'QR generation failed';
    res.status(500).json({ error: message });
  }
});

// Serve cached YouTube audio files with range requests enabled for LAN devices
app.use(
  '/audio',
  express.static(AUDIO_CACHE_DIR, {
    acceptRanges: true,
    maxAge: '1d',
  })
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use('/audio', (_req, res) => {
  res.status(404).send('Audio not found');
});

// Serve built Vite SPA if present
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: (info: { origin: string; req: http.IncomingMessage }) =>
    isAllowedOrigin(info.origin, info.req.headers.host),
});
const roomManager = new RoomManager();
const socketAlive = new WeakMap<WebSocket, boolean>();

const heartbeatTimer = setInterval(() => {
  for (const client of wss.clients) {
    if (socketAlive.get(client) === false) {
      client.terminate();
      continue;
    }
    socketAlive.set(client, false);
    client.ping();
  }
}, 30_000);

wss.on('connection', (ws, req) => {
  let reqUrl: URL;
  try {
    reqUrl = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
  } catch {
    ws.close(1008, 'Invalid request URL');
    return;
  }

  const roomId = (reqUrl.searchParams.get('roomId') ?? '').trim().slice(0, 32) || '000000';
  const username = (reqUrl.searchParams.get('username') ?? '').trim().slice(0, 32) || 'Device';
  const clientId = (reqUrl.searchParams.get('clientId') ?? '').trim().slice(0, 64) || crypto.randomUUID();
  const device = (reqUrl.searchParams.get('device') ?? '').trim().slice(0, 48) || 'Browser';

  socketAlive.set(ws, true);
  ws.on('pong', () => {
    socketAlive.set(ws, true);
  });

  roomManager.joinRoom(ws, { roomId, username, clientId, device });

  ws.on('message', (raw) => {
    try {
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      roomManager.handleMessage(roomId, clientId, parsed);
    } catch {
      // Ignore malformed JSON frames
    }
  });

  ws.on('error', () => {
    roomManager.leaveRoom(roomId, clientId, ws);
  });

  ws.on('close', () => {
    roomManager.leaveRoom(roomId, clientId, ws);
  });
});

function shutdown(): void {
  clearInterval(heartbeatTimer);
  killActiveDownloads();
  wss.close();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', async () => {
  const info = await getLanNetworkInfo(PORT);
  console.log(`\nMoshpit server listening on port ${PORT}`);
  console.log(`Primary LAN URL: ${info.primaryUrl}`);
  for (const entry of info.urls) {
    console.log(`  - ${entry.interfaceName}: ${entry.url}`);
  }
  console.log(`yt-dlp: ${info.ytDlpAvailable ? 'available' : 'NOT FOUND (install yt-dlp to download YouTube audio)'}`);
  console.log(`ffmpeg: ${info.ffmpegAvailable ? 'available' : 'NOT FOUND'}\n`);
});
