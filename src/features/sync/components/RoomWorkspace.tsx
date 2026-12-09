import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Download,
  Home,
  Keyboard,
  Laptop,
  LayoutGrid,
  Loader2,
  LogOut,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Smartphone,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  Youtube,
} from 'lucide-react';
import type {
  EqPreset,
  RepeatMode,
  YouTubeSearchResult,
} from '../../../../shared/protocol';
import { useLanRoom } from '../hooks/useLanRoom';
import { AdBanner } from '~components/AdBanner';
import { AudioVisualizer } from './AudioVisualizer';
import { FloatingWindow, type WindowBounds } from './FloatingWindow';
import { LiveLyricsPanel } from './LiveLyricsPanel';
import { PlayerDock } from './PlayerDock';
import { ReactiveMeshCanvas } from './ReactiveMeshCanvas';

const DiscoverTab = React.lazy(() => import('./DiscoverTab'));
const InstallAppModal = React.lazy(() => import('./InstallAppModal'));
const QrShareModal = React.lazy(() => import('./QrShareModal'));
const SpatialGrid = React.lazy(() => import('./SpatialGrid'));

interface RoomWorkspaceProps {
  roomId: string;
  username: string;
  onLeave: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

type NavTab = 'queue' | 'discover' | 'speakers' | 'tune';

const EQ_LABELS: Array<{ id: EqPreset; label: string }> = [
  { id: 'flat', label: 'Flat' },
  { id: 'bass', label: 'Bass Boost' },
  { id: 'vocal', label: 'Vocal' },
  { id: 'club', label: 'Club' },
];

const DEFAULT_HERO_BOUNDS: WindowBounds = { x: 24, y: 12, w: 500, h: 230 };
const DEFAULT_QUEUE_BOUNDS: WindowBounds = { x: 24, y: 256, w: 500, h: 355 };
const DEFAULT_SPATIAL_BOUNDS: WindowBounds = { x: 540, y: 12, w: 380, h: 325 };
const DEFAULT_LYRICS_BOUNDS: WindowBounds = { x: 540, y: 351, w: 380, h: 260 };

export const RoomWorkspace: React.FC<RoomWorkspaceProps> = ({ roomId, username, onLeave }) => {
  const room = useLanRoom(roomId, username);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [navTab, setNavTab] = useState<NavTab>('queue');
  const [resetToken, setResetToken] = useState(0);
  const [zOrder, setZOrder] = useState<Record<string, number>>({
    hero: 12,
    queue: 11,
    spatial: 10,
    lyrics: 13,
  });
  const topZRef = useRef(14);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const artworkRef = useRef<HTMLDivElement | null>(null);
  const prevLocalVolRef = useRef<number>(1.0);

  const {
    playTrack,
    addYouTube,
    setGlobalVolume,
    setLocalVolume,
    nextTrack,
    prevTrack,
    getCurrentTimeSec,
  } = room;

  const activeTrack = useMemo(
    () => room.audioSources.find((s) => s.id === room.playback?.trackId) ?? null,
    [room.audioSources, room.playback?.trackId]
  );

  const queuedTrackIds = useMemo(
    () => room.audioSources.map((s) => s.youtubeId),
    [room.audioSources]
  );

  const focusWindow = useCallback((id: string) => {
    topZRef.current += 1;
    const nextZ = topZRef.current;
    setZOrder((prev) => (prev[id] === nextZ ? prev : { ...prev, [id]: nextZ }));
  }, []);

  const handleResetLayout = useCallback(() => {
    setResetToken((n) => n + 1);
    setZOrder({ hero: 12, queue: 11, spatial: 10, lyrics: 13 });
  }, []);

  const handlePlayNowFromDiscover = useCallback(
    (song: YouTubeSearchResult) => {
      const existing = room.audioSources.find((s) => s.youtubeId === song.youtubeId);
      if (existing) {
        playTrack(existing.id, 0);
      } else {
        addYouTube(song.webpageUrl, song, true);
      }
    },
    [room.audioSources, playTrack, addYouTube]
  );

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  // 3D perspective mouse-reactive artwork
  useEffect(() => {
    const isPlaying = Boolean(room.playback?.isPlaying);
    const onMove = (e: MouseEvent) => {
      const el = artworkRef.current;
      if (!el || !isPlaying) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 380));
      const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 380));
      el.style.transform = `perspective(800px) rotateY(${dx * 9}deg) rotateX(${-dy * 9}deg) scale(1.02)`;
    };
    window.addEventListener('mousemove', onMove);
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (artworkRef.current) {
        artworkRef.current.style.transform = '';
      }
    };
  }, [room.playback?.isPlaying]);

  const handleSubmitQuery = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = query.trim();
      if (!trimmed) return;
      setSearchError(null);

      if (/^https?:\/\/(www\.|music\.|m\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)) {
        addYouTube(trimmed);
        setQuery('');
        setSearchResults([]);
        setNavTab('queue');
        return;
      }

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setSearching(true);
      try {
        const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Search failed (${res.status})`);
        }
        const data = (await res.json()) as { results?: YouTubeSearchResult[] };
        if (!controller.signal.aborted) {
          setSearchResults(data.results ?? []);
          setNavTab('queue');
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setSearchError(err instanceof Error ? err.message : 'YouTube search failed');
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    },
    [query, addYouTube]
  );

  const handleToggleShuffle = useCallback(() => {
    room.setShuffle(!(room.playback?.shuffle ?? false));
  }, [room]);

  const handleSeek = useCallback(
    (sec: number) => {
      if (activeTrack) playTrack(activeTrack.id, sec);
    },
    [activeTrack, playTrack]
  );

  const handleOpenQr = useCallback(() => {
    setQrOpen(true);
  }, []);

  const handlePickSearchResult = useCallback(
    (item: YouTubeSearchResult) => {
      addYouTube(item.webpageUrl, item);
      setSearchResults([]);
      setQuery('');
    },
    [addYouTube]
  );

  const handleTogglePlay = useCallback(() => {
    if (!activeTrack) return;
    if (room.playback?.isPlaying) {
      room.pauseTrack();
    } else {
      playTrack(activeTrack.id, getCurrentTimeSec());
    }
  }, [activeTrack, room, playTrack, getCurrentTimeSec]);

  const cycleRepeatMode = useCallback(() => {
    const cur = room.playback?.repeatMode ?? 'all';
    const next: RepeatMode = cur === 'all' ? 'one' : cur === 'one' ? 'off' : 'all';
    room.setRepeatMode(next);
  }, [room]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (qrOpen || installOpen) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.code === 'Space') {
        if (tag === 'BUTTON' || tag === 'A' || target?.getAttribute('role') === 'button') {
          return;
        }
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight' && activeTrack) {
        e.preventDefault();
        playTrack(
          activeTrack.id,
          Math.min(activeTrack.durationSeconds || 9999, getCurrentTimeSec() + 5)
        );
      } else if (e.key === 'ArrowLeft' && activeTrack) {
        e.preventDefault();
        playTrack(activeTrack.id, Math.max(0, getCurrentTimeSec() - 5));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setGlobalVolume(Math.min(1, (room.playback?.globalVolume ?? 0.85) + 0.05));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setGlobalVolume(Math.max(0, (room.playback?.globalVolume ?? 0.85) - 0.05));
      } else if (e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        nextTrack();
      } else if (e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        prevTrack();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        if (room.localVolume > 0) {
          prevLocalVolRef.current = room.localVolume;
          setLocalVolume(0);
        } else {
          setLocalVolume(prevLocalVolRef.current || 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    qrOpen,
    installOpen,
    activeTrack,
    handleTogglePlay,
    playTrack,
    getCurrentTimeSec,
    setGlobalVolume,
    nextTrack,
    prevTrack,
    setLocalVolume,
    room.playback?.globalVolume,
    room.localVolume,
  ]);

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#050507] text-white lg:h-screen lg:overflow-hidden">
      {/* Live 60fps Audio-Reactive Mesh Canvas + Blurred Artwork Backdrop */}
      <ReactiveMeshCanvas
        isPlaying={Boolean(room.playback?.isPlaying)}
        getFrequencyBins={room.getFrequencyBins}
      />
      {activeTrack && (
        <img
          src={activeTrack.thumbnailUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 h-full w-full scale-110 transform-gpu object-cover opacity-25 blur-3xl saturate-150 transition-opacity duration-500"
        />
      )}
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/75" />

      {/* TOP FLOATING APPLE-STYLE UTILITY BAR */}
      <header className="relative z-40 mx-auto flex w-full max-w-[1440px] shrink-0 flex-wrap items-center justify-between gap-2.5 px-4 pt-3 pb-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/50 py-1 pr-3.5 pl-1.5 backdrop-blur-2xl">
            <img src="/logo.jpg" alt="Moshpit" className="h-7 w-7 rounded-full object-cover shadow" />
            <span className="text-xs font-bold tracking-tight">Moshpit</span>
            <span className="h-3 w-px bg-white/15" />
            <span className="font-mono text-[11px] text-white/60">#{roomId}</span>
          </div>

          <div className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-[11px] backdrop-blur-2xl sm:flex">
            {room.connected ? (
              <>
                <Wifi className="h-3 w-3 text-emerald-400" />
                <span className="text-emerald-300">
                  {room.clockStats.isSynced
                    ? `${room.clockStats.rttMs.toFixed(1)}ms RTT`
                    : `Sync ${room.clockStats.pureCount}/16`}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3 text-amber-300" />
                <span className="text-amber-200">Offline</span>
              </>
            )}
          </div>
        </div>

        {/* Search Bar */}
        <form onSubmit={(e) => void handleSubmitQuery(e)} className="relative w-full max-w-sm md:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search YouTube or paste URL... (/)"
            className="w-full rounded-full border border-white/15 bg-black/50 py-1.5 pr-9 pl-9 text-xs text-white placeholder-white/45 backdrop-blur-2xl focus:border-[#fa243c] focus:outline-none"
          />
          {searching ? (
            <Loader2 className="absolute top-1/2 right-3 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#fa243c]" />
          ) : (
            query.trim() && (
              <button
                type="submit"
                aria-label="Search or add YouTube URL"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full bg-[#fa243c] p-1 text-white hover:bg-[#ff374e]"
                title="Search / Add"
              >
                <Plus className="h-3 w-3" />
              </button>
            )
          )}
        </form>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleResetLayout}
            title="Reset Window Positions & Sizes"
            className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-semibold text-white/80 backdrop-blur-2xl transition hover:bg-white/15 hover:text-white lg:inline-flex"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#fa243c]" />
            Reset Layout
          </button>
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-semibold text-white/85 backdrop-blur-2xl transition hover:bg-white/15"
          >
            <QrCode className="h-3.5 w-3.5 text-[#fa243c]" />
            <span className="hidden sm:inline">Invite</span>
          </button>
          <button
            type="button"
            onClick={() => setInstallOpen(true)}
            aria-label="Install App"
            title="Install App"
            className="rounded-full border border-white/15 bg-black/50 p-1.5 text-white/80 backdrop-blur-2xl transition hover:bg-white/15 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={room.requestSync}
            aria-label="Re-sync Clock"
            title="Re-sync Clock"
            className="rounded-full border border-white/15 bg-black/50 p-1.5 text-white/80 backdrop-blur-2xl transition hover:bg-white/15 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave Room"
            title="Leave Room"
            className="rounded-full border border-white/15 bg-black/50 p-1.5 text-white/75 backdrop-blur-2xl transition hover:bg-rose-500/25 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* BANNERS: Audio Unlock / Error / Download Job */}
      <div className="relative z-30 mx-auto flex w-full max-w-[1440px] shrink-0 flex-col gap-2 px-4">
        {(room.errorMsg || searchError) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/15 px-4 py-2 text-xs text-rose-100 backdrop-blur-xl"
          >
            <span>{searchError ?? room.errorMsg}</span>
            {searchError && (
              <button
                type="button"
                onClick={() => setSearchError(null)}
                className="rounded-lg px-2 py-0.5 text-[11px] font-medium text-rose-200 hover:bg-white/10"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {!room.audioUnlocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#fa243c]/40 bg-[#fa243c]/15 px-4 py-2 backdrop-blur-xl">
            <span className="text-xs font-medium text-rose-100">
              Tap <strong>Start Audio Engine</strong> to enable synced speaker output on this device.
            </span>
            <button
              type="button"
              onClick={() => void room.unlockAudio()}
              className="rounded-full bg-[#fa243c] px-4 py-1.5 text-xs font-bold text-white shadow transition hover:bg-[#ff374e]"
            >
              Start Audio Engine
            </button>
          </div>
        )}

        {room.activeJob && (
          <div className="rounded-2xl border border-white/15 bg-black/45 px-4 py-2 backdrop-blur-xl">
            <div className="flex items-center justify-between text-xs">
              <span className="truncate font-medium text-white/90">{room.activeJob.message}</span>
              <span className="font-mono text-[#fa243c]">{room.activeJob.progress}%</span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-[#fa243c] transition-all duration-300"
                style={{ width: `${room.activeJob.progress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* SPATIAL WORKSPACE (Movable & Resizable Windows on Desktop, Clean Stack on Mobile) */}
      <div className="relative z-20 mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-3 p-4 lg:block lg:min-h-0 lg:p-0">
        {/* WINDOW 1: NOW PLAYING HERO (3D Perspective Artwork) */}
        <FloatingWindow
          id="hero"
          title="Now Playing"
          defaultBounds={DEFAULT_HERO_BOUNDS}
          minWidth={360}
          minHeight={200}
          resetToken={resetToken}
          zIndex={zOrder.hero ?? 12}
          onFocus={focusWindow}
          headerRight={
            <span className="rounded-full bg-[#fa243c]/20 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
              {room.clients.length} {room.clients.length === 1 ? 'Speaker' : 'Speakers'}
            </span>
          }
        >
          <div className="flex h-full items-center gap-4">
            <div
              ref={artworkRef}
              className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl border border-white/25 bg-gradient-to-br from-[#fa243c]/40 to-zinc-900 shadow-[0_20px_45px_rgba(250,36,60,0.28)] transition-transform duration-300 sm:h-32 sm:w-32"
              style={{ transformStyle: 'preserve-3d' }}
            >
              {activeTrack ? (
                <img
                  src={activeTrack.thumbnailUrl}
                  alt={activeTrack.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-white/30">
                  <Youtube className="h-8 w-8" />
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/35 via-transparent to-white/20" />
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="min-w-0">
                <h1 className="truncate text-lg font-extrabold tracking-tight text-white sm:text-xl">
                  {activeTrack ? activeTrack.title : 'Moshpit Room'}
                </h1>
                <p className="truncate text-xs text-white/60">
                  {activeTrack ? activeTrack.artist : 'Search YouTube or open Discover'}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <AudioVisualizer
                  isPlaying={Boolean(room.playback?.isPlaying)}
                  getFrequencyBins={room.getFrequencyBins}
                />
                <button
                  type="button"
                  disabled={!activeTrack}
                  onClick={handleTogglePlay}
                  aria-label={room.playback?.isPlaying ? 'Pause track' : 'Play track'}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-zinc-950 shadow-lg transition hover:scale-105 active:scale-95 disabled:opacity-40"
                >
                  {room.playback?.isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </FloatingWindow>

        {/* WINDOW 2: UP NEXT / DISCOVER / SPEAKERS / TUNE */}
        <FloatingWindow
          id="queue"
          defaultBounds={DEFAULT_QUEUE_BOUNDS}
          minWidth={360}
          minHeight={240}
          resetToken={resetToken}
          zIndex={zOrder.queue ?? 11}
          onFocus={focusWindow}
          headerLeft={
            <nav aria-label="Room sections" className="flex items-center gap-1">
              <button
                type="button"
                aria-current={navTab === 'queue' ? 'page' : undefined}
                onClick={() => setNavTab('queue')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  navTab === 'queue' ? 'bg-white text-zinc-950' : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Home className="h-3 w-3" />
                Up Next ({room.audioSources.length})
              </button>
              <button
                type="button"
                aria-current={navTab === 'discover' ? 'page' : undefined}
                onClick={() => setNavTab('discover')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  navTab === 'discover' ? 'bg-white text-zinc-950' : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Compass className="h-3 w-3" />
                Discover
              </button>
              <button
                type="button"
                aria-current={navTab === 'speakers' ? 'page' : undefined}
                onClick={() => setNavTab('speakers')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  navTab === 'speakers' ? 'bg-white text-zinc-950' : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Users className="h-3 w-3" />
                ({room.clients.length})
              </button>
              <button
                type="button"
                aria-current={navTab === 'tune' ? 'page' : undefined}
                onClick={() => setNavTab('tune')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  navTab === 'tune' ? 'bg-white text-zinc-950' : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Sliders className="h-3 w-3" />
                Tune
              </button>
            </nav>
          }
        >
          <div className="flex h-full min-h-0 flex-col gap-2">
            {/* Search Results Drawer */}
            {searchResults.length > 0 && (
              <div className="flex max-h-44 shrink-0 flex-col gap-1.5 rounded-2xl border border-white/15 bg-black/45 p-2.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold tracking-wider text-white/60 uppercase">
                    YouTube Search Results
                  </span>
                  <button
                    type="button"
                    onClick={() => setSearchResults([])}
                    className="text-[11px] text-white/55 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                  {searchResults.map((item) => (
                    <div
                      key={item.youtubeId}
                      className="flex items-center justify-between gap-2.5 rounded-xl p-1.5 transition hover:bg-white/10"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          className="h-8 w-11 shrink-0 rounded-lg object-cover"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-white">{item.title}</div>
                          <div className="text-[10px] text-white/55">
                            {item.artist} · {formatTime(item.durationSeconds)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePickSearchResult(item)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fa243c] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#ff374e]"
                      >
                        <Plus className="h-3 w-3" /> Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {navTab === 'queue' && (
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                {room.audioSources.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 py-10 text-center">
                    <Youtube className="h-7 w-7 text-white/30" />
                    <p className="mt-2 text-xs font-medium text-white/75">Queue is empty</p>
                    <p className="mt-1 text-[11px] text-white/45">
                      Search YouTube above to start the session
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {room.audioSources.map((track, idx) => {
                      const isCurrent = track.id === room.playback?.trackId;
                      return (
                        <div
                          key={track.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => playTrack(track.id, 0)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              playTrack(track.id, 0);
                            }
                          }}
                          className={`group flex cursor-pointer items-center justify-between gap-3 rounded-xl px-2.5 py-2 transition focus:ring-2 focus:ring-[#fa243c]/60 focus:outline-none ${
                            isCurrent ? 'bg-[#fa243c]/15 ring-1 ring-[#fa243c]/35' : 'hover:bg-white/10'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="w-4 shrink-0 text-center font-mono text-[11px] text-white/45">
                              {idx + 1}
                            </span>
                            <img
                              src={track.thumbnailUrl}
                              alt={track.title}
                              className="h-9 w-9 shrink-0 rounded-lg object-cover shadow"
                            />
                            <div className="min-w-0">
                              <div
                                className={`truncate text-xs font-semibold ${
                                  isCurrent ? 'text-rose-200' : 'text-white'
                                }`}
                              >
                                {track.title}
                              </div>
                              <div className="truncate text-[11px] text-white/55">{track.artist}</div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono text-[11px] text-white/50">
                              {formatTime(track.durationSeconds)}
                            </span>
                            <button
                              type="button"
                              aria-label={`Remove ${track.title} from queue`}
                              onClick={(e) => {
                                e.stopPropagation();
                                room.deleteTrack(track.id);
                              }}
                              className="rounded-lg p-1 text-white/45 opacity-80 transition group-hover:opacity-100 hover:bg-white/15 hover:text-rose-300 focus:opacity-100 sm:opacity-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div
              className={navTab === 'discover' ? 'min-h-0 flex-1 overflow-y-auto pr-1' : 'hidden'}
              aria-hidden={navTab !== 'discover'}
            >
              <Suspense
                fallback={
                  <div className="flex items-center justify-center py-10 text-xs text-white/60">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading Discover...
                  </div>
                }
              >
                <DiscoverTab
                  activeTrack={activeTrack}
                  queuedTrackIds={queuedTrackIds}
                  onAddTrack={addYouTube}
                  onPlayNow={handlePlayNowFromDiscover}
                />
              </Suspense>
            </div>

            {navTab === 'speakers' && (
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                {room.clients.map((c) => {
                  const isMe = c.clientId === room.yourClientId;
                  const isMobile = c.device === 'iOS' || c.device === 'Android';
                  return (
                    <div
                      key={c.clientId}
                      className={`flex items-center justify-between rounded-2xl border p-2.5 ${
                        isMe ? 'border-[#fa243c]/40 bg-[#fa243c]/10' : 'border-white/10 bg-black/25'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        {isMobile ? (
                          <Smartphone className="h-4 w-4 shrink-0 text-white/75" />
                        ) : (
                          <Laptop className="h-4 w-4 shrink-0 text-white/75" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">
                            {c.username} {isMe && <span className="text-rose-300">(You)</span>}
                          </div>
                          <div className="text-[11px] text-white/55">
                            {c.device} · {c.isSynced ? `${c.rttMs.toFixed(0)}ms RTT` : 'Syncing...'}
                          </div>
                        </div>
                      </div>
                      <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[11px] text-white">
                        {Math.round(c.gain * 100)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {navTab === 'tune' && (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                <div>
                  <div className="flex justify-between text-xs text-white/75">
                    <span>This Device Volume</span>
                    <span className="font-mono text-white">{Math.round(room.localVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="This Device Volume"
                    min={0}
                    max={1}
                    step={0.01}
                    value={room.localVolume}
                    onChange={(e) => setLocalVolume(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#fa243c]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-white/75">
                    <span>Low-Pass Filter</span>
                    <span className="font-mono text-white">
                      {Math.round(room.playback?.lowPassFreq ?? 20000)} Hz
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Low-Pass Filter"
                    min={200}
                    max={20000}
                    step={100}
                    value={room.playback?.lowPassFreq ?? 20000}
                    onChange={(e) => room.setLowPassFreq(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#fa243c]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-white/75">
                    <span>Delay Nudge</span>
                    <span className="font-mono text-rose-300">
                      {room.nudgeMs > 0 ? `+${room.nudgeMs}` : room.nudgeMs} ms
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-5 gap-1.5">
                    {[-50, -10].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => void room.nudge(v)}
                        className="rounded-xl border border-white/15 bg-white/10 py-1 text-[11px] font-medium hover:bg-white/20"
                      >
                        {v}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => void room.resetNudge()}
                      title="Reset nudge"
                      className="flex items-center justify-center rounded-xl border border-white/15 bg-white/10 py-1 text-white/70 hover:bg-white/20 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                    {[10, 50].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => void room.nudge(v)}
                        className="rounded-xl border border-white/15 bg-white/10 py-1 text-[11px] font-medium hover:bg-white/20"
                      >
                        +{v}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="text-xs text-white/75">EQ Preset (Room)</span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {EQ_LABELS.map((eq) => {
                      const active = (room.playback?.eqPreset ?? 'flat') === eq.id;
                      return (
                        <button
                          key={eq.id}
                          type="button"
                          onClick={() => room.setEqPreset(eq.id)}
                          className={`rounded-xl border py-1 text-[11px] font-medium transition ${
                            active
                              ? 'border-[#fa243c] bg-[#fa243c]/25 text-white'
                              : 'border-white/15 bg-white/10 text-white/75 hover:bg-white/20'
                          }`}
                        >
                          {eq.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-white/10 pt-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/75">
                    <Keyboard className="h-3.5 w-3.5 text-[#fa243c]" />
                    Shortcuts
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-white/50">
                    <span>Space: Play/Pause</span>
                    <span>← / →: Seek ±5s</span>
                    <span>↑ / ↓: Volume ±5%</span>
                    <span>Shift+N/P: Next/Prev</span>
                    <span>M: Mute</span>
                    <span>/: Search</span>
                  </div>
                </div>
              </div>
            )}

            <AdBanner
              slot={import.meta.env.VITE_ADSENSE_SLOT_ROOM as string | undefined}
              className="mt-2 shrink-0"
            />
          </div>
        </FloatingWindow>

        {/* WINDOW 3: SPATIAL ROOM STAGE */}
        <FloatingWindow
          id="spatial"
          title="Spatial Room Stage"
          defaultBounds={DEFAULT_SPATIAL_BOUNDS}
          minWidth={300}
          minHeight={260}
          resetToken={resetToken}
          zIndex={zOrder.spatial ?? 10}
          onFocus={focusWindow}
        >
          <div className="h-full overflow-y-auto pr-0.5">
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-8 text-xs text-white/60">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading Spatial Stage...
                </div>
              }
            >
              <SpatialGrid
                clients={room.clients}
                yourClientId={room.yourClientId}
                listeningSource={room.playback?.listeningSource ?? { x: 50, y: 50 }}
                spatialEnabled={room.playback?.spatialEnabled ?? false}
                onToggleSpatial={room.setSpatialEnabled}
                onMoveListeningSource={room.setListeningSource}
              />
            </Suspense>
          </div>
        </FloatingWindow>

        {/* WINDOW 4: APPLE MUSIC SING LYRICS */}
        <FloatingWindow
          id="lyrics"
          title="Live Lyrics"
          defaultBounds={DEFAULT_LYRICS_BOUNDS}
          minWidth={280}
          minHeight={200}
          resetToken={resetToken}
          zIndex={zOrder.lyrics ?? 13}
          onFocus={focusWindow}
        >
          <LiveLyricsPanel
            track={activeTrack}
            isPlaying={Boolean(room.playback?.isPlaying)}
            getCurrentTimeSec={getCurrentTimeSec}
            onSeek={handleSeek}
          />
        </FloatingWindow>
      </div>

      {/* STICKY FLOATING PLAYER DOCK */}
      <footer className="relative z-40 mx-auto w-full max-w-3xl shrink-0 px-4 pb-3">
        <PlayerDock
          activeTrack={activeTrack}
          isPlaying={Boolean(room.playback?.isPlaying)}
          shuffle={Boolean(room.playback?.shuffle)}
          repeatMode={room.playback?.repeatMode ?? 'all'}
          globalVolume={room.playback?.globalVolume ?? 0.85}
          driftMs={room.driftMs}
          hasTracks={room.audioSources.length > 0}
          getCurrentTimeSec={getCurrentTimeSec}
          onTogglePlay={handleTogglePlay}
          onPrev={prevTrack}
          onNext={nextTrack}
          onToggleShuffle={handleToggleShuffle}
          onCycleRepeat={cycleRepeatMode}
          onSeek={handleSeek}
          onSetGlobalVolume={setGlobalVolume}
          onOpenQr={handleOpenQr}
        />
      </footer>

      <Suspense fallback={null}>
        {qrOpen && <QrShareModal roomId={roomId} isOpen={qrOpen} onClose={() => setQrOpen(false)} />}
        {installOpen && <InstallAppModal isOpen={installOpen} onClose={() => setInstallOpen(false)} />}
      </Suspense>
    </div>
  );
};

export default RoomWorkspace;
