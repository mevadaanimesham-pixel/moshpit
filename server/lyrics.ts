import type { LyricLine, LyricsResponse } from '../shared/protocol.js';

interface LrcLibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  duration?: number;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const LYRICS_CACHE = new Map<string, { expiresAt: number; data: LyricsResponse }>();
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_LYRICS_CACHE_SIZE = 250;

function setLyricsCache(key: string, expiresAt: number, data: LyricsResponse): void {
  if (LYRICS_CACHE.size >= MAX_LYRICS_CACHE_SIZE && !LYRICS_CACHE.has(key)) {
    const oldestKey = LYRICS_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      LYRICS_CACHE.delete(oldestKey);
    }
  }
  LYRICS_CACHE.set(key, { expiresAt, data });
}

function cleanTrackQuery(rawTitle: string, rawArtist: string): { title: string; artist: string } {
  const title = rawTitle
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:official|lyric|lyrics|audio|video|music video|4k|hd|full song)[^)]*\)/gi, ' ')
    .split('|')[0]
    .replace(/\s+-\s+.*(?:official|video|audio|4k).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const artist = rawArtist
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .trim();

  return { title: title || rawTitle.trim(), artist };
}

function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;

    while ((match = tagRegex.exec(rawLine)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracStr = match[3] ?? '0';
      const frac = Number(fracStr) / Math.pow(10, fracStr.length);
      timestamps.push(min * 60 + sec + frac);
    }

    const text = rawLine.replace(tagRegex, '').trim();
    if (!text) continue;

    if (timestamps.length === 0) {
      lines.push({ timeSec: null, text });
    } else {
      for (const timeSec of timestamps) {
        lines.push({ timeSec, text });
      }
    }
  }

  lines.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
  return lines;
}

export async function fetchSyncedLyrics(
  rawTitle: string,
  rawArtist: string,
  durationSeconds?: number
): Promise<LyricsResponse> {
  const { title, artist } = cleanTrackQuery(rawTitle, rawArtist);
  const cacheKey = `${title.toLowerCase()}::${artist.toLowerCase()}`;
  const cached = LYRICS_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const empty: LyricsResponse = {
    synced: false,
    lines: [],
    trackName: title,
    artistName: artist,
    source: 'none',
  };

  try {
    const query = artist && artist.toLowerCase() !== 'youtube' ? `${title} ${artist}` : title;
    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Moshpit/1.0' },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return empty;
    }

    const rawJson: unknown = await res.json();
    const records: LrcLibRecord[] = Array.isArray(rawJson) ? (rawJson as LrcLibRecord[]) : [];
    if (records.length === 0) {
      setLyricsCache(cacheKey, Date.now() + 5 * 60 * 1000, empty);
      return empty;
    }

    // Prefer records with syncedLyrics and closest duration
    const sorted = [...records].sort((a, b) => {
      const aSynced = a.syncedLyrics ? 1 : 0;
      const bSynced = b.syncedLyrics ? 1 : 0;
      if (aSynced !== bSynced) return bSynced - aSynced;
      if (durationSeconds && durationSeconds > 0) {
        const aDiff = Math.abs((a.duration ?? durationSeconds) - durationSeconds);
        const bDiff = Math.abs((b.duration ?? durationSeconds) - durationSeconds);
        return aDiff - bDiff;
      }
      return 0;
    });

    const best = sorted[0];
    if (best.syncedLyrics) {
      const parsed = parseLrc(best.syncedLyrics);
      if (parsed.length > 0) {
        const data: LyricsResponse = {
          synced: true,
          lines: parsed,
          trackName: best.trackName ?? title,
          artistName: best.artistName ?? artist,
          source: 'lrclib',
        };
        setLyricsCache(cacheKey, Date.now() + CACHE_TTL_MS, data);
        return data;
      }
    }

    if (best.plainLyrics) {
      const lines = best.plainLyrics
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text) => ({ timeSec: null, text }));
      const data: LyricsResponse = {
        synced: false,
        lines,
        trackName: best.trackName ?? title,
        artistName: best.artistName ?? artist,
        source: 'lrclib',
      };
      setLyricsCache(cacheKey, Date.now() + CACHE_TTL_MS, data);
      return data;
    }
  } catch {
    // Graceful fallback
  }

  return empty;
}
