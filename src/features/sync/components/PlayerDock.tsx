import React, { useEffect, useState } from 'react';
import {
  Activity,
  Pause,
  Play,
  QrCode,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react';
import type { AudioSource, RepeatMode } from '../../../../shared/protocol';

interface PlayerDockProps {
  activeTrack: AudioSource | null;
  isPlaying: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  globalVolume: number;
  driftMs: number;
  hasTracks: boolean;
  getCurrentTimeSec: () => number;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeek: (timeSec: number) => void;
  onSetGlobalVolume: (vol: number) => void;
  onOpenQr: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const PlayerDock: React.FC<PlayerDockProps> = React.memo(({
  activeTrack,
  isPlaying,
  shuffle,
  repeatMode,
  globalVolume,
  driftMs,
  hasTracks,
  getCurrentTimeSec,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
  onSeek,
  onSetGlobalVolume,
  onOpenQr,
}) => {
  const [timeSec, setTimeSec] = useState(0);
  const [draggingVal, setDraggingVal] = useState<number | null>(null);

  useEffect(() => {
    setDraggingVal(null);
  }, [activeTrack?.id]);

  useEffect(() => {
    setTimeSec(getCurrentTimeSec());
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setTimeSec(getCurrentTimeSec());
    }, 150);
    return () => window.clearInterval(id);
  }, [isPlaying, activeTrack?.id, getCurrentTimeSec]);

  const displayedSec = draggingVal ?? timeSec;
  const maxDuration = activeTrack?.durationSeconds && activeTrack.durationSeconds > 0 ? activeTrack.durationSeconds : 0;

  return (
    <div className="shrink-0 rounded-2xl border border-white/15 bg-black/25 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Drift & Mobile Invite */}
        <div className="flex items-center gap-2 text-xs text-white/70">
          {isPlaying && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 font-mono text-[10px]">
              <Activity className="h-3 w-3 text-emerald-300" />
              {driftMs >= 0 ? `+${driftMs}` : driftMs}ms
            </span>
          )}
          <button
            type="button"
            onClick={onOpenQr}
            aria-label="Invite WiFi or LAN speakers"
            className="apple-spring rounded-full p-1.5 text-white/65 hover:bg-white/10 hover:text-white lg:hidden"
            title="Invite WiFi/LAN"
          >
            <QrCode className="h-4 w-4" />
          </button>
        </div>

        {/* Center: Transport */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
            aria-pressed={shuffle}
            title="Shuffle"
            className={`apple-spring rounded-full p-1.5 active:scale-90 ${
              shuffle
                ? 'bg-emerald-400/20 text-emerald-300'
                : 'text-white/55 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Shuffle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onPrev}
            aria-label="Previous track"
            title="Previous (Shift+P)"
            className="apple-spring rounded-full p-1.5 text-white/80 hover:bg-white/10 active:scale-90 disabled:opacity-35"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            disabled={!activeTrack}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title="Play / Pause (Space)"
            className="apple-spring flex h-10 w-10 items-center justify-center rounded-full bg-white text-zinc-950 shadow hover:scale-105 active:scale-95 disabled:opacity-35"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onNext}
            aria-label="Next track"
            title="Next (Shift+N)"
            className="apple-spring rounded-full p-1.5 text-white/80 hover:bg-white/10 active:scale-90 disabled:opacity-35"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={onCycleRepeat}
            aria-label={`Repeat mode: ${repeatMode}`}
            title={`Repeat: ${repeatMode}`}
            className={`apple-spring rounded-full p-1.5 active:scale-90 ${
              repeatMode !== 'off'
                ? 'bg-emerald-400/20 text-emerald-300'
                : 'text-white/55 hover:bg-white/10 hover:text-white'
            }`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="h-3.5 w-3.5" />
            ) : (
              <Repeat className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Right: Room Volume */}
        <div className="flex items-center gap-2 text-white/70">
          <Volume2 className="h-4 w-4 shrink-0" />
          <input
            type="range"
            aria-label="Room Global Volume"
            min={0}
            max={1}
            step={0.01}
            value={globalVolume}
            onChange={(e) => onSetGlobalVolume(Number(e.target.value))}
            className="w-20"
            title="Room Global Volume"
          />
        </div>
      </div>

      {/* Smooth Scrubber Row */}
      <div className="mt-2 flex items-center gap-3">
        <span className="w-9 font-mono text-[10px] text-white/60">
          {formatTime(displayedSec)}
        </span>
        <input
          type="range"
          aria-label="Seek track position"
          min={0}
          max={maxDuration || 1}
          step={0.25}
          value={maxDuration > 0 ? Math.min(displayedSec, maxDuration) : 0}
          disabled={!activeTrack || maxDuration === 0}
          onChange={(e) => setDraggingVal(Number(e.currentTarget.value))}
          onPointerUp={(e) => {
            const val = Number(e.currentTarget.value);
            setDraggingVal(null);
            onSeek(val);
          }}
          onPointerCancel={() => setDraggingVal(null)}
          onBlur={() => setDraggingVal(null)}
          onKeyUp={(e) => {
            if (
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'ArrowUp' ||
              e.key === 'ArrowDown' ||
              e.key === 'Home' ||
              e.key === 'End' ||
              e.key === 'PageUp' ||
              e.key === 'PageDown'
            ) {
              const val = Number(e.currentTarget.value);
              setDraggingVal(null);
              onSeek(val);
            }
          }}
          className="flex-1"
        />
        <span className="w-9 text-right font-mono text-[10px] text-white/60">
          {formatTime(activeTrack?.durationSeconds ?? 0)}
        </span>
      </div>
    </div>
  );
});

export default PlayerDock;
