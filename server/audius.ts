import type { YouTubeSearchResult } from '../shared/protocol.js';

interface AudiusTrack {
  id?: string;
  title?: string;
  duration?: number;
  user?: { name?: string };
  artwork?: { '480x480'?: string; '150x150'?: string } | null;
}

const VALID_AUDIUS_ID = /^[a-zA-Z0-9_-]{1,32}$/;

export function isValidAudiusId(id: unknown): id is string {
  return typeof id === 'string' && VALID_AUDIUS_ID.test(id);
}

export async function searchAudius(query: string): Promise<YouTubeSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const url = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(trimmed)}&app_name=Moshpit`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return [];

  const json = (await res.json()) as { data?: AudiusTrack[] };
  if (!Array.isArray(json.data)) return [];

  const results: YouTubeSearchResult[] = [];
  for (const item of json.data.slice(0, 8)) {
    if (!item.id || !isValidAudiusId(item.id) || !item.title) continue;
    const thumb = item.artwork?.['480x480'] ?? item.artwork?.['150x150'] ?? '/logo.jpg';
    results.push({
      youtubeId: `aud_${item.id}`,
      title: item.title,
      artist: item.user?.name ?? 'Audius Artist',
      durationSeconds: Math.round(item.duration ?? 0),
      thumbnailUrl: thumb,
      webpageUrl: `https://api.audius.co/v1/tracks/${item.id}/stream?app_name=Moshpit`,
    });
  }
  return results;
}
