import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  AudioSource,
  DiscoverResponse,
  YouTubeSearchResult,
} from '../../../../shared/protocol';

interface DiscoverTabProps {
  activeTrack: AudioSource | null;
  queuedTrackIds: string[];
  onAddTrack: (queryOrUrl: string, metadataHint?: YouTubeSearchResult, autoPlay?: boolean) => void;
  onPlayNow: (song: YouTubeSearchResult) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const DiscoverTab: React.FC<DiscoverTabProps> = ({
  activeTrack,
  queuedTrackIds,
  onAddTrack,
  onPlayNow,
}) => {
  const [data, setData] = useState<DiscoverResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const queuedTimersRef = useRef<Map<string, number>>(new Map());

  const seedId = activeTrack?.youtubeId ?? '';
  const seedTitle = activeTrack?.title ?? '';
  const seedArtist = activeTrack?.artist ?? '';

  useEffect(() => {
    const timers = queuedTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (seedId) {
      params.set('seedId', seedId);
      if (seedTitle) params.set('seedTitle', seedTitle);
      if (seedArtist) params.set('seedArtist', seedArtist);
    }

    const qs = params.toString();
    void fetch(qs ? `/api/discover?${qs}` : '/api/discover', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to load discover (${res.status})`);
        }
        return res.json() as Promise<DiscoverResponse>;
      })
      .then((json) => {
        if (!controller.signal.aborted) {
          setData(json);
        }
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load suggestions');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [seedId, seedTitle, seedArtist, refreshTick]);

  const queuedSet = useMemo(() => new Set(queuedTrackIds), [queuedTrackIds]);

  const relatedSongs = useMemo(
    () => (data?.relatedSongs ?? []).filter((s) => !queuedSet.has(s.youtubeId)),
    [data?.relatedSongs, queuedSet]
  );

  const cachedSongs = useMemo(
    () => (data?.cachedSongs ?? []).filter((s) => !queuedSet.has(s.youtubeId)),
    [data?.cachedSongs, queuedSet]
  );

  const markQueued = useCallback((id: string) => {
    setQueuedIds((prev) => ({ ...prev, [id]: true }));
    const existing = queuedTimersRef.current.get(id);
    if (existing !== undefined) window.clearTimeout(existing);
    const timerId = window.setTimeout(() => {
      queuedTimersRef.current.delete(id);
      setQueuedIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 1600);
    queuedTimersRef.current.set(id, timerId);
  }, []);

  const handleQueueSong = useCallback(
    (song: YouTubeSearchResult) => {
      onAddTrack(song.webpageUrl, song, false);
      markQueued(song.youtubeId);
    },
    [markQueued, onAddTrack]
  );

  const handlePlaySongNow = useCallback(
    (song: YouTubeSearchResult) => {
      onPlayNow(song);
      markQueued(song.youtubeId);
    },
    [markQueued, onPlayNow]
  );

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
        <div>
          <h2 className="text-sm font-bold text-white">Discover</h2>
          <p className="text-[11px] text-white/55">
            Queue-reactive Up Next radio &amp; instant cached tracks
          </p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshTick((n) => n + 1)}
          aria-label="Refresh Discover recommendations"
          title="Refresh recommendations"
          className="shrink-0 rounded-full border border-white/15 bg-white/[0.07] p-1.5 text-white/70 transition hover:bg-white/15 hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#fa243c]' : ''}`} />
        </button>
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-2xl border border-white/10 bg-white/[0.06]"
            />
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-rose-500/25 bg-rose-500/10 py-10 text-center">
          <p className="text-xs font-medium text-rose-200">{error}</p>
          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1 text-xs font-semibold text-white hover:bg-white/20"
          >
            Retry
          </button>
        </div>
      ) : relatedSongs.length === 0 && cachedSongs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 py-12 text-center">
          <Music2 className="h-8 w-8 text-white/30" />
          <p className="mt-2.5 text-sm font-medium text-white/80">Nothing to suggest yet</p>
          <p className="mt-1 max-w-xs text-xs text-white/50">
            Search and queue a song to unlock live Up Next radio and build your Instant Play library.
          </p>
        </div>
      ) : (
        <>
          {/* Section 1: Queue-Driven "Because You're Playing X" */}
          {relatedSongs.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="inline-flex items-center gap-1.5 truncate text-[11px] font-semibold tracking-wider text-white/75 uppercase">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#fa243c]" />
                  <span className="truncate">
                    Because You&apos;re Playing {data?.seedTitle || activeTrack?.title || 'Your Queue'}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {relatedSongs.slice(0, 6).map((song) => {
                  const isAdded = Boolean(queuedIds[song.youtubeId]);
                  return (
                    <div
                      key={song.youtubeId}
                      className="group flex flex-col justify-between gap-2.5 rounded-2xl border border-white/15 bg-white/[0.07] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-xl transition hover:border-white/25 hover:bg-white/[0.11]"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={song.thumbnailUrl}
                          alt={song.title}
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.src = '/logo.jpg';
                          }}
                          className="h-12 w-12 shrink-0 rounded-xl border border-white/15 object-cover shadow"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-white">{song.title}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-white/60">
                            <span className="truncate">{song.artist}</span>
                            {song.durationSeconds > 0 && (
                              <span className="shrink-0">· {formatDuration(song.durationSeconds)}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {song.isCached ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <Zap className="h-3 w-3" /> Instant
                          </span>
                        ) : (
                          <span className="text-[10px] text-white/40">Up Next Radio</span>
                        )}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleQueueSong(song)}
                            aria-label={`Queue ${song.title}`}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              isAdded
                                ? 'bg-emerald-500/25 text-emerald-200'
                                : 'bg-white/15 text-white hover:bg-white/25'
                            }`}
                          >
                            {isAdded ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                            {isAdded ? 'Queued' : 'Queue'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePlaySongNow(song)}
                            aria-label={`Play ${song.title} now`}
                            className="inline-flex items-center gap-1 rounded-full bg-[#fa243c] px-3 py-1 text-[11px] font-semibold text-white shadow-sm shadow-[#fa243c]/30 transition hover:bg-[#ff374e]"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            Play
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 2: Instant Play (Already Cached on Host) */}
          {cachedSongs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-emerald-300/90 uppercase">
                  <Zap className="h-3.5 w-3.5" />
                  Instant Play (Ready on Host)
                </span>
                <span className="text-[10px] text-white/40">0ms load</span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {cachedSongs.map((song) => {
                  const isAdded = Boolean(queuedIds[song.youtubeId]);
                  return (
                    <div
                      key={song.youtubeId}
                      className="flex items-center justify-between gap-2.5 rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.06] p-2.5 transition hover:border-emerald-400/35 hover:bg-emerald-500/[0.11]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img
                          src={song.thumbnailUrl}
                          alt={song.title}
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.src = '/logo.jpg';
                          }}
                          className="h-10 w-10 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">{song.title}</div>
                          <div className="truncate text-[11px] text-white/55">{song.artist}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleQueueSong(song)}
                          aria-label={`Queue ${song.title}`}
                          className="rounded-full bg-white/10 p-1.5 text-white/80 transition hover:bg-white/20"
                          title="Add to Queue"
                        >
                          {isAdded ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Plus className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePlaySongNow(song)}
                          aria-label={`Play ${song.title} now`}
                          className="rounded-full bg-emerald-400 p-1.5 text-zinc-950 shadow transition hover:bg-emerald-300"
                          title="Play Now"
                        >
                          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default DiscoverTab;
