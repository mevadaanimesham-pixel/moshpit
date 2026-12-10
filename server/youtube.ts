import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  type AudioSource,
  type DiscoverResponse,
  type YouTubeSearchResult,
} from '../shared/protocol.js';

const execFileAsync = promisify(execFile);
const VALID_YOUTUBE_ID = /^[a-zA-Z0-9_-]{11}$/;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const MAX_CACHED_AUDIO_FILES = 100;
const MAX_CACHED_AUDIO_BYTES = 500 * 1024 * 1024;
const MAX_RELATED_CACHE_SIZE = 200;

let cachedCookiesPath: string | null | undefined;
function getYtDlpExtraArgs(): string[] {
  const args = ['--extractor-args', 'youtube:player_client=android,web'];
  if (cachedCookiesPath === undefined) {
    const b64 = (process.env.YT_DLP_COOKIES_B64 ?? '').trim();
    if (b64) {
      try {
        const targetPath = path.join(os.tmpdir(), 'moshpit-yt-cookies.txt');
        fs.writeFileSync(targetPath, Buffer.from(b64, 'base64').toString('utf8'), 'utf8');
        cachedCookiesPath = targetPath;
      } catch {
        cachedCookiesPath = null;
      }
    } else {
      cachedCookiesPath = null;
    }
  }
  if (cachedCookiesPath) {
    args.push('--cookies', cachedCookiesPath);
  }
  return args;
}

const activeDownloadProcs = new Set<ChildProcess>();
const inFlightDownloads = new Map<string, Promise<AudioSource>>();

export function killActiveDownloads(): void {
  for (const proc of activeDownloadProcs) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore already-exited process
    }
  }
  activeDownloadProcs.clear();
}

function isValidYouTubeId(id: unknown): id is string {
  return typeof id === 'string' && VALID_YOUTUBE_ID.test(id);
}

interface CachedTrackEntry {
  youtubeId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
  cachedAt: number;
}

const CACHE_INDEX_PATH = path.resolve(process.cwd(), '.cache', 'audio-index.json');
let cachedTrackIndex: Map<string, CachedTrackEntry> | null = null;

function isSafeThumbnailUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'i.ytimg.com' ||
        parsed.hostname.endsWith('.ytimg.com') ||
        parsed.hostname === 'yt3.ggpht.com')
    );
  } catch {
    return false;
  }
}

export function sanitizeMetadataHint(raw: unknown): YouTubeSearchResult | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const youtubeId = isValidYouTubeId(obj.youtubeId) ? obj.youtubeId : null;
  if (!youtubeId) return undefined;

  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 160) : '';
  if (!title) return undefined;

  const artist = typeof obj.artist === 'string' && obj.artist.trim() ? obj.artist.trim().slice(0, 100) : 'YouTube';
  const durationSeconds =
    typeof obj.durationSeconds === 'number' && Number.isFinite(obj.durationSeconds) && obj.durationSeconds >= 0
      ? Math.round(Math.min(obj.durationSeconds, 86400))
      : 0;
  const thumbnailUrl = isSafeThumbnailUrl(obj.thumbnailUrl)
    ? obj.thumbnailUrl
    : `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;

  return {
    youtubeId,
    title,
    artist,
    durationSeconds,
    thumbnailUrl,
    webpageUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
  };
}

function loadCachedTrackIndex(): Map<string, CachedTrackEntry> {
  if (cachedTrackIndex) return cachedTrackIndex;
  const map = new Map<string, CachedTrackEntry>();
  try {
    if (fs.existsSync(CACHE_INDEX_PATH)) {
      const raw: unknown = JSON.parse(fs.readFileSync(CACHE_INDEX_PATH, 'utf8'));
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (entry && typeof entry === 'object') {
            const item = entry as Record<string, unknown>;
            if (isValidYouTubeId(item.youtubeId) && typeof item.title === 'string' && item.title.trim()) {
              map.set(item.youtubeId, {
                youtubeId: item.youtubeId,
                title: item.title.trim().slice(0, 160),
                artist: typeof item.artist === 'string' && item.artist.trim() ? item.artist.trim().slice(0, 100) : 'YouTube',
                durationSeconds:
                  typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds) && item.durationSeconds >= 0
                    ? Math.round(item.durationSeconds)
                    : 0,
                thumbnailUrl: isSafeThumbnailUrl(item.thumbnailUrl)
                  ? item.thumbnailUrl
                  : `https://i.ytimg.com/vi/${item.youtubeId}/hqdefault.jpg`,
                cachedAt: typeof item.cachedAt === 'number' && Number.isFinite(item.cachedAt) ? item.cachedAt : Date.now(),
              });
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal index read failure
  }
  cachedTrackIndex = map;
  return map;
}

function saveCachedTrackIndex(): void {
  if (!cachedTrackIndex) return;
  const payload = JSON.stringify(Array.from(cachedTrackIndex.values()), null, 2);
  void fs.promises
    .mkdir(path.dirname(CACHE_INDEX_PATH), { recursive: true })
    .then(() => fs.promises.writeFile(CACHE_INDEX_PATH, payload, 'utf8'))
    .catch(() => {
      // Non-fatal index write failure
    });
}

function recordCachedTrack(entry: Omit<CachedTrackEntry, 'cachedAt'>): void {
  const index = loadCachedTrackIndex();
  index.set(entry.youtubeId, { ...entry, cachedAt: Date.now() });
  saveCachedTrackIndex();
}

export function getCachedDiscoverTracks(excludeIds: ReadonlySet<string>): YouTubeSearchResult[] {
  const index = loadCachedTrackIndex();
  const list: Array<CachedTrackEntry & { result: YouTubeSearchResult }> = [];
  for (const entry of index.values()) {
    if (excludeIds.has(entry.youtubeId)) continue;
    if (!findCachedFile(entry.youtubeId)) continue;
    list.push({
      ...entry,
      result: {
        youtubeId: entry.youtubeId,
        title: entry.title,
        artist: entry.artist,
        durationSeconds: entry.durationSeconds,
        thumbnailUrl: entry.thumbnailUrl,
        webpageUrl: `https://www.youtube.com/watch?v=${entry.youtubeId}`,
        isCached: true,
      },
    });
  }
  list.sort((a, b) => b.cachedAt - a.cachedAt);
  return list.slice(0, 12).map((item) => item.result);
}

function pruneAudioCacheIfNeeded(): void {
  try {
    ensureAudioCacheDir();
    const files = fs
      .readdirSync(AUDIO_CACHE_DIR)
      .filter((name) => !name.endsWith('.part') && name !== 'index.json')
      .map((name) => {
        const fullPath = path.join(AUDIO_CACHE_DIR, name);
        const stat = fs.statSync(fullPath);
        return { name, fullPath, mtimeMs: stat.mtimeMs, size: stat.size, isFile: stat.isFile() };
      })
      .filter((entry) => entry.isFile);

    let totalBytes = files.reduce((acc, f) => acc + f.size, 0);
    if (files.length <= MAX_CACHED_AUDIO_FILES && totalBytes <= MAX_CACHED_AUDIO_BYTES) return;

    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const index = loadCachedTrackIndex();
    let indexChanged = false;
    let remainingCount = files.length;

    for (const file of files) {
      if (remainingCount <= MAX_CACHED_AUDIO_FILES && totalBytes <= MAX_CACHED_AUDIO_BYTES) break;
      fs.unlinkSync(file.fullPath);
      remainingCount -= 1;
      totalBytes -= file.size;
      const id = path.parse(file.name).name;
      if (isValidYouTubeId(id) && index.delete(id)) {
        indexChanged = true;
      }
    }
    if (indexChanged) saveCachedTrackIndex();
  } catch {
    // Non-fatal cache pruning failure
  }
}

let cachedYtDlpCmd: string | null = null;
let ytDlpNegativeUntilMs = 0;

export async function resolveYtDlpCommand(): Promise<string | null> {
  if (cachedYtDlpCmd) return cachedYtDlpCmd;
  if (Date.now() < ytDlpNegativeUntilMs) return null;

  const candidates: string[] = ['yt-dlp', path.resolve(process.cwd(), 'bin', 'yt-dlp.exe')];
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe'));

  const wingetPkgDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (fs.existsSync(wingetPkgDir)) {
    for (const entry of fs.readdirSync(wingetPkgDir)) {
      if (entry.startsWith('yt-dlp.yt-dlp')) {
        candidates.push(path.join(wingetPkgDir, entry, 'yt-dlp.exe'));
      }
    }
  }

  for (const cmd of candidates) {
    if (cmd !== 'yt-dlp' && !fs.existsSync(cmd)) continue;
    try {
      await execFileAsync(cmd, ['--version'], { timeout: 3000 });
      cachedYtDlpCmd = cmd;
      return cmd;
    } catch {
      // Try next candidate
    }
  }

  ytDlpNegativeUntilMs = Date.now() + 30_000;
  return null;
}

async function requireYtDlpCommand(): Promise<string> {
  const cmd = await resolveYtDlpCommand();
  if (!cmd) {
    throw new Error('yt-dlp not found. Install yt-dlp on the host PC.');
  }
  return cmd;
}

export const AUDIO_CACHE_DIR = path.resolve(process.cwd(), '.cache', 'audio');

export function ensureAudioCacheDir(): void {
  fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
}

export function isYouTubePlaylistUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!isYouTubeUrl(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    // Explicit /playlist or URL with list= and no single video v=
    return u.pathname.includes('/playlist') || (u.searchParams.has('list') && !u.searchParams.has('v'));
  } catch {
    return false;
  }
}

function parseYtDlpSearchResults(stdout: string): YouTubeSearchResult[] {
  const results: YouTubeSearchResult[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line) as YtDlpJson;
      if (!item.id || !item.title || !isValidYouTubeId(item.id)) continue;
      results.push({
        youtubeId: item.id,
        title: item.title,
        artist: item.artist ?? item.channel ?? item.uploader ?? 'YouTube',
        durationSeconds: Math.round(item.duration ?? 0),
        thumbnailUrl: item.thumbnail ?? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
        webpageUrl: item.webpage_url ?? `https://www.youtube.com/watch?v=${item.id}`,
      });
    } catch {
      // Skip malformed line
    }
  }
  return results;
}

export async function fetchPlaylistEntries(playlistUrl: string, limit = 25): Promise<YouTubeSearchResult[]> {
  const trimmed = playlistUrl.trim();
  if (!isYouTubeUrl(trimmed)) {
    throw new Error('Invalid YouTube playlist URL.');
  }
  const ytDlpCmd = await requireYtDlpCommand();
  const { stdout } = await execFileAsync(
    ytDlpCmd,
    ['--flat-playlist', '--dump-json', '--no-warnings', '--playlist-end', String(limit), '--', trimmed],
    { timeout: 25000, maxBuffer: 15 * 1024 * 1024 }
  );

  return parseYtDlpSearchResults(stdout);
}

function isYouTubeUrl(input: string): boolean {
  return /^https?:\/\/(www\.|music\.|m\.)?(youtube\.com|youtu\.be)\//i.test(input.trim());
}

function extractYouTubeIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    const vParam = u.searchParams.get('v');
    if (vParam) return vParam;
    const pathMatch = /^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/.exec(u.pathname);
    return pathMatch ? pathMatch[1] : null;
  } catch {
    return null;
  }
}

interface YtDlpJson {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  artist?: string;
  duration?: number;
  thumbnail?: string;
  webpage_url?: string;
}

export async function searchYouTube(query: string): Promise<YouTubeSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const ytDlpCmd = await requireYtDlpCommand();
  const { stdout } = await execFileAsync(
    ytDlpCmd,
    ['--dump-json', '--flat-playlist', '--no-warnings', '--', `ytsearch8:${trimmed}`],
    { timeout: 20000, maxBuffer: 10 * 1024 * 1024 }
  );

  return parseYtDlpSearchResults(stdout);
}

function findCachedFile(youtubeId: string): string | null {
  if (!isValidYouTubeId(youtubeId)) return null;
  ensureAudioCacheDir();
  for (const ext of ['.m4a', '.webm', '.opus', '.mp3']) {
    const candidate = path.join(AUDIO_CACHE_DIR, `${youtubeId}${ext}`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
      return `${youtubeId}${ext}`;
    }
  }
  ytDlpNegativeUntilMs = Date.now() + 30_000;
  return null;
}

export async function downloadYouTubeAudio(
  queryOrUrl: string,
  addedBy: string,
  onProgress: (progress: number, message: string) => void,
  rawMetadataHint?: unknown
): Promise<AudioSource> {
  ensureAudioCacheDir();
  const metadataHint = sanitizeMetadataHint(rawMetadataHint);
  const rawHintId = metadataHint?.youtubeId ?? (isYouTubeUrl(queryOrUrl) ? extractYouTubeIdFromUrl(queryOrUrl) : null);
  const hintedId = isValidYouTubeId(rawHintId) ? rawHintId : null;

  if (hintedId) {
    const cachedFilename = findCachedFile(hintedId);
    if (cachedFilename) {
      const indexed = loadCachedTrackIndex().get(hintedId);
      const title = metadataHint?.title ?? indexed?.title ?? hintedId;
      const artist = metadataHint?.artist ?? indexed?.artist ?? 'YouTube';
      const durationSeconds = metadataHint?.durationSeconds ?? indexed?.durationSeconds ?? 0;
      const thumbnailUrl =
        metadataHint?.thumbnailUrl ??
        indexed?.thumbnailUrl ??
        `https://i.ytimg.com/vi/${hintedId}/hqdefault.jpg`;
      if (metadataHint && !indexed) {
        recordCachedTrack({ youtubeId: hintedId, title, artist, durationSeconds, thumbnailUrl });
      }
      onProgress(100, `Loaded "${title}" from cache`);
      return {
        id: hintedId,
        youtubeId: hintedId,
        title,
        artist,
        durationSeconds,
        thumbnailUrl,
        audioUrl: `/audio/${encodeURIComponent(cachedFilename)}`,
        addedBy,
      };
    }
  }

  const dedupeKey = hintedId ?? `q:${queryOrUrl.trim().toLowerCase()}`;
  const existing = inFlightDownloads.get(dedupeKey);
  if (existing) {
    onProgress(15, `Joining active download for "${metadataHint?.title ?? 'track'}"...`);
    const source = await existing;
    return { ...source, addedBy };
  }

  const downloadPromise = runYouTubeDownload(queryOrUrl, addedBy, onProgress, metadataHint);
  inFlightDownloads.set(dedupeKey, downloadPromise);
  try {
    return await downloadPromise;
  } finally {
    inFlightDownloads.delete(dedupeKey);
  }
}

async function runYouTubeDownload(
  queryOrUrl: string,
  addedBy: string,
  onProgress: (progress: number, message: string) => void,
  metadataHint?: YouTubeSearchResult
): Promise<AudioSource> {
  const ytDlpCmd = await requireYtDlpCommand();
  const target = isYouTubeUrl(queryOrUrl) ? queryOrUrl.trim() : `ytsearch1:${queryOrUrl.trim()}`;
  const label = metadataHint?.title ?? 'track';

  onProgress(10, `Fetching "${label}"...`);
  const outputTemplate = path.join(AUDIO_CACHE_DIR, '%(id)s.%(ext)s');

  // Single-pass download of fast-decoding native m4a/webm audio (<=160kbps for rapid LAN streaming)
  const meta = await new Promise<YtDlpJson>((resolve, reject) => {
    const proc = spawn(ytDlpCmd, [
      ...getYtDlpExtraArgs(),
      '-f',
      'bestaudio[ext=m4a][abr<=160]/bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio',
      '--concurrent-fragments',
      '8',
      '--socket-timeout',
      '10',
      '--match-filter',
      '!is_live',
      '--no-playlist',
      '--newline',
      '--no-warnings',
      '--print-json',
      '--no-simulate',
      '-o',
      outputTemplate,
      '--',
      target,
    ]);

    activeDownloadProcs.add(proc);
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        activeDownloadProcs.delete(proc);
        try {
          proc.kill('SIGTERM');
          setTimeout(() => {
            try {
              if (!proc.killed) proc.kill('SIGKILL');
            } catch {
              // Ignore
            }
          }, 3000);
        } catch {
          // Ignore kill errors
        }
        reject(new Error(`Download timed out for "${label}"`));
      }
    }, DOWNLOAD_TIMEOUT_MS);

    let lineBuffer = '';
    let stderrBuf = '';
    let parsedMeta: YtDlpJson | null = null;

    proc.stdout.on('data', (chunk: Buffer) => {
      lineBuffer += chunk.toString('utf8');
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const match = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
        if (match) {
          const pct = Math.min(96, Math.max(12, Math.round(12 + Number(match[1]) * 0.84)));
          onProgress(pct, `Downloading "${label}" (${match[1]}%)...`);
        }
        const trimmed = line.trim();
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          try {
            parsedMeta = JSON.parse(trimmed) as YtDlpJson;
          } catch {
            // Ignore malformed JSON line
          }
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      activeDownloadProcs.delete(proc);
      clearTimeout(timeoutId);
      if (!settled) {
        settled = true;
        reject(new Error(`Failed to start yt-dlp: ${err.message}`));
      }
    });

    proc.on('close', (code) => {
      activeDownloadProcs.delete(proc);
      clearTimeout(timeoutId);
      if (lineBuffer.trim().startsWith('{') && lineBuffer.trim().endsWith('}')) {
        try {
          parsedMeta = JSON.parse(lineBuffer.trim()) as YtDlpJson;
        } catch {
          // Ignore trailing partial line
        }
      }
      if (settled) return;
      settled = true;
      if (code === 0 && parsedMeta?.id && isValidYouTubeId(parsedMeta.id)) {
        resolve(parsedMeta);
      } else {
        reject(new Error(stderrBuf.trim() || `yt-dlp exited with code ${code} (livestreams are not supported)`));
      }
    });
  });

  const youtubeId = meta.id as string;
  const title = meta.title ?? metadataHint?.title ?? 'Unknown Track';
  const artist = meta.artist ?? meta.channel ?? meta.uploader ?? metadataHint?.artist ?? 'YouTube';
  const durationSeconds = Math.round(meta.duration ?? metadataHint?.durationSeconds ?? 0);
  const thumbnailUrl = meta.thumbnail ?? metadataHint?.thumbnailUrl ?? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;

  const finalFilename = findCachedFile(youtubeId);
  if (!finalFilename) {
    throw new Error('Audio download completed, but cached file was not found.');
  }

  recordCachedTrack({
    youtubeId,
    title,
    artist,
    durationSeconds,
    thumbnailUrl,
  });
  pruneAudioCacheIfNeeded();
  onProgress(100, `"${title}" ready`);
  return {
    id: youtubeId,
    youtubeId,
    title,
    artist,
    durationSeconds,
    thumbnailUrl,
    audioUrl: `/audio/${encodeURIComponent(finalFilename)}`,
    addedBy,
  };
}

function decorateWithCacheAndFilter(
  tracks: YouTubeSearchResult[],
  excludeIds: ReadonlySet<string>
): YouTubeSearchResult[] {
  const seen = new Set<string>();
  const out: YouTubeSearchResult[] = [];
  for (const t of tracks) {
    if (seen.has(t.youtubeId) || excludeIds.has(t.youtubeId)) continue;
    if (t.durationSeconds <= 0) continue;
    seen.add(t.youtubeId);
    out.push({
      ...t,
      isCached: Boolean(findCachedFile(t.youtubeId)),
    });
  }
  return out;
}

const RELATED_CACHE_TTL_MS = 5 * 60 * 1000;
const RELATED_EMPTY_TTL_MS = 2 * 60 * 1000;
const RELATED_LIVE_TIMEOUT_MS = 3500;

const relatedTrackCache = new Map<string, { expiresAt: number; songs: YouTubeSearchResult[] }>();
const relatedTrackInFlight = new Map<string, Promise<YouTubeSearchResult[]>>();

function setRelatedTrackCache(seedId: string, expiresAt: number, songs: YouTubeSearchResult[]): void {
  if (relatedTrackCache.size >= MAX_RELATED_CACHE_SIZE && !relatedTrackCache.has(seedId)) {
    const oldestKey = relatedTrackCache.keys().next().value;
    if (oldestKey !== undefined) relatedTrackCache.delete(oldestKey);
  }
  relatedTrackCache.set(seedId, { expiresAt, songs });
}

async function fetchRelatedForTrack(
  seedId: string,
  seedTitle?: string,
  seedArtist?: string
): Promise<YouTubeSearchResult[]> {
  if (!isValidYouTubeId(seedId)) return [];

  const now = Date.now();
  const cached = relatedTrackCache.get(seedId);
  if (cached && cached.expiresAt > now) {
    return cached.songs;
  }

  const ytDlpCmd = await resolveYtDlpCommand();
  if (!ytDlpCmd) return [];

  let inFlight = relatedTrackInFlight.get(seedId);
  if (!inFlight) {
    inFlight = (async () => {
      try {
        let entries = await fetchPlaylistEntries(
          `https://www.youtube.com/playlist?list=RD${seedId}`,
          15
        ).catch(() => [] as YouTubeSearchResult[]);
        entries = entries.filter((item) => item.youtubeId !== seedId && item.durationSeconds > 0);

        if (entries.length < 4 && (seedTitle || seedArtist)) {
          const query = [seedArtist, seedTitle, 'similar songs'].filter(Boolean).join(' ');
          const searchFallback = await searchYouTube(query).catch(() => [] as YouTubeSearchResult[]);
          const existingIds = new Set(entries.map((e) => e.youtubeId));
          for (const item of searchFallback) {
            if (item.youtubeId !== seedId && item.durationSeconds > 0 && !existingIds.has(item.youtubeId)) {
              entries.push(item);
              existingIds.add(item.youtubeId);
            }
          }
        }

        const sliced = entries.slice(0, 10);
        setRelatedTrackCache(
          seedId,
          Date.now() + (sliced.length > 0 ? RELATED_CACHE_TTL_MS : RELATED_EMPTY_TTL_MS),
          sliced
        );
        return sliced;
      } finally {
        relatedTrackInFlight.delete(seedId);
      }
    })();
    relatedTrackInFlight.set(seedId, inFlight);
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<YouTubeSearchResult[]>((resolve) => {
    timeoutId = setTimeout(() => resolve([]), RELATED_LIVE_TIMEOUT_MS);
  });

  const result = await Promise.race([inFlight, timeoutPromise]);
  if (timeoutId !== undefined) clearTimeout(timeoutId);
  return result;
}

export async function getDiscoverSuggestions(options?: {
  seedId?: string;
  seedTitle?: string;
  seedArtist?: string;
  excludeIds?: string[];
}): Promise<DiscoverResponse> {
  const excludeSet = new Set(
    (options?.excludeIds ?? []).filter((id) => isValidYouTubeId(id))
  );
  if (options?.seedId && isValidYouTubeId(options.seedId)) {
    excludeSet.add(options.seedId);
  }

  const relatedRaw = options?.seedId
    ? await fetchRelatedForTrack(options.seedId, options.seedTitle, options.seedArtist)
    : [];

  const cachedSongs = getCachedDiscoverTracks(excludeSet);
  const relatedSongs = decorateWithCacheAndFilter(relatedRaw, excludeSet);

  return {
    seedTitle: options?.seedTitle,
    relatedSongs,
    cachedSongs,
    cachedAt: Date.now(),
  };
}
