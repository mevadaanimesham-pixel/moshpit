import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Mic2 } from 'lucide-react';
import type { AudioSource, LyricsResponse } from '../../../../shared/protocol';

interface LiveLyricsPanelProps {
  track: AudioSource | null;
  isPlaying: boolean;
  getCurrentTimeSec: () => number;
  onSeek: (timeSec: number) => void;
}

export const LiveLyricsPanel: React.FC<LiveLyricsPanelProps> = React.memo(({
  track,
  isPlaying,
  getCurrentTimeSec,
  onSeek,
}) => {
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setCurrentTimeSec(getCurrentTimeSec());
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setCurrentTimeSec(getCurrentTimeSec());
    }, 200);
    return () => window.clearInterval(id);
  }, [isPlaying, track?.id, getCurrentTimeSec]);

  useEffect(() => {
    if (!track) {
      setLyrics(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      title: track.title,
      artist: track.artist,
      duration: String(track.durationSeconds || 0),
    });

    void fetch(`/api/lyrics?${params.toString()}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`Lyrics request failed (${r.status})`);
        return r.json() as Promise<LyricsResponse>;
      })
      .then((data) => {
        if (!controller.signal.aborted) setLyrics(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLyrics(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [track?.id, track?.title, track?.artist, track?.durationSeconds]);

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      const t = lyrics.lines[i].timeSec;
      if (t !== null && t <= currentTimeSec + 0.25) {
        idx = i;
      } else if (t !== null && t > currentTimeSec + 0.25) {
        break;
      }
    }
    return idx;
  }, [lyrics, currentTimeSec]);

  useEffect(() => {
    if (activeIndex < 0 || !activeLineRef.current || !containerRef.current) return;
    const container = containerRef.current;
    const line = activeLineRef.current;
    const targetTop =
      line.offsetTop - container.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [activeIndex]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden text-white">
      {/* Top Track Header */}
      <div className="flex shrink-0 items-center justify-between gap-2.5 border-b border-white/10 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {track ? (
            <img
              src={track.thumbnailUrl}
              alt={track.title}
              className="h-9 w-9 shrink-0 rounded-lg object-cover shadow"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/70">
              <Mic2 className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-white">
              {track ? track.title : 'Live Lyrics'}
            </div>
            <div className="truncate text-[11px] font-medium text-white/55">
              {track ? track.artist : 'Play a song to sync lyrics'}
            </div>
          </div>
        </div>
        {lyrics?.synced && (
          <span className="shrink-0 rounded-full bg-[#fa243c]/20 px-2 py-0.5 text-[9px] font-bold tracking-wider text-rose-200 uppercase">
            Synced
          </span>
        )}
      </div>

      {/* Scrollable Lyrics Body */}
      <div ref={containerRef} className="relative mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {!track ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center text-white/45">
            <Mic2 className="h-7 w-7 opacity-50" />
            <p className="mt-2 text-xs font-medium">No track playing</p>
          </div>
        ) : loading ? (
          <div className="flex h-full items-center justify-center gap-2 py-8 text-xs font-medium text-white/60">
            <Loader2 className="h-4 w-4 animate-spin text-[#fa243c]" />
            Fetching lyrics...
          </div>
        ) : !lyrics || lyrics.lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center text-white/50">
            <p className="text-xs font-semibold">Lyrics unavailable for this track</p>
            <p className="mt-1 text-[11px] opacity-75">
              Try a standard song title from Search
            </p>
          </div>
        ) : (
          lyrics.lines.map((line, idx) => {
            const isActive = idx === activeIndex;
            const isPast = activeIndex >= 0 && idx < activeIndex;
            const clickable = line.timeSec !== null;
            return (
              <button
                key={`${idx}-${line.text.slice(0, 12)}`}
                ref={isActive ? activeLineRef : undefined}
                type="button"
                disabled={!clickable}
                onClick={() => {
                  if (line.timeSec !== null) onSeek(line.timeSec);
                }}
                className={`block w-full text-left leading-snug transition-all duration-300 ${
                  clickable ? 'cursor-pointer hover:text-white' : 'cursor-default'
                } ${
                  isActive
                    ? 'origin-left scale-[1.03] text-base font-extrabold text-white drop-shadow-[0_0_16px_rgba(255,255,255,0.45)]'
                    : isPast
                      ? 'text-sm font-semibold text-white/30'
                      : 'text-sm font-semibold text-white/50'
                }`}
              >
                {line.text}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});

export default LiveLyricsPanel;
