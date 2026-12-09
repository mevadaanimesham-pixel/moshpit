import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioSource,
  ClientMessage,
  EqPreset,
  PlaybackState,
  RepeatMode,
  RoomClient,
  ServerMessage,
  SpatialPosition,
  StreamJobUpdate,
  YouTubeSearchResult,
} from '../../../../shared/protocol';
import { AudioSyncEngine } from '../engine/audioEngine';
import { ClockSyncEngine, type ClockStats } from '../engine/clockSync';

function generateSafeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateClientId(): string {
  const key = 'moshpit_client_id';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = generateSafeId();
    sessionStorage.setItem(key, id);
  }
  return id;
}

function detectDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Browser';
}

export interface UseLanRoomResult {
  connected: boolean;
  audioUnlocked: boolean;
  clients: RoomClient[];
  audioSources: AudioSource[];
  playback: PlaybackState | null;
  yourClientId: string;
  clockStats: ClockStats;
  activeJob: StreamJobUpdate | null;
  getCurrentTimeSec: () => number;
  localVolume: number;
  nudgeMs: number;
  driftMs: number;
  errorMsg: string | null;
  unlockAudio: () => Promise<void>;
  playTrack: (trackId: string, timeSec?: number) => void;
  pauseTrack: () => void;
  addYouTube: (queryOrUrl: string, metadataHint?: YouTubeSearchResult, autoPlay?: boolean) => void;
  deleteTrack: (trackId: string) => void;
  setGlobalVolume: (volume: number) => void;
  setLocalVolume: (volume: number) => void;
  setLowPassFreq: (freq: number) => void;
  setSpatialEnabled: (enabled: boolean) => void;
  setListeningSource: (pos: SpatialPosition) => void;
  nudge: (deltaMs: number) => Promise<void>;
  resetNudge: () => Promise<void>;
  nextTrack: () => void;
  prevTrack: () => void;
  setRepeatMode: (mode: RepeatMode) => void;
  setShuffle: (enabled: boolean) => void;
  setEqPreset: (preset: EqPreset) => void;
  requestSync: () => void;
  getFrequencyBins: (target: Uint8Array<ArrayBuffer>) => boolean;
}

export function useLanRoom(roomId: string, username: string): UseLanRoomResult {
  const [connected, setConnected] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [clients, setClients] = useState<RoomClient[]>([]);
  const [audioSources, setAudioSources] = useState<AudioSource[]>([]);
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [yourClientId, setYourClientId] = useState('');
  const [activeJob, setActiveJob] = useState<StreamJobUpdate | null>(null);
  const [localVolume, setLocalVolumeState] = useState(1.0);
  const [nudgeMs, setNudgeMs] = useState(0);
  const [driftMs, setDriftMs] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clockStats, setClockStats] = useState<ClockStats>({
    offsetMs: 0,
    rttMs: 0,
    driftPpm: 0,
    pureCount: 0,
    isSynced: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const clockRef = useRef<ClockSyncEngine | null>(null);
  const audioRef = useRef<AudioSyncEngine | null>(null);
  const audioSourcesRef = useRef<AudioSource[]>([]);
  const playbackRef = useRef<PlaybackState | null>(null);
  const clientIdRef = useRef<string>(getOrCreateClientId());

  audioSourcesRef.current = audioSources;
  playbackRef.current = playback;

  const sendWs = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let jobClearTimer: number | null = null;
    let lastSyncReportAtMs = 0;

    setConnected(false);
    setAudioUnlocked(false);
    setClients([]);
    setAudioSources([]);
    setPlayback(null);
    setActiveJob(null);
    setErrorMsg(null);
    setNudgeMs(0);
    setDriftMs(0);
    audioSourcesRef.current = [];
    playbackRef.current = null;

    const clock = new ClockSyncEngine(
      (t0, probeGroupId, probeGroupIndex) => {
        sendWs({ type: 'NTP_REQUEST', t0, probeGroupId, probeGroupIndex });
      },
      (stats) => {
        setClockStats(stats);
        const now = performance.now();
        if (stats.isSynced && (lastSyncReportAtMs === 0 || now - lastSyncReportAtMs >= 10_000)) {
          lastSyncReportAtMs = now;
          sendWs({
            type: 'NTP_SYNC_REPORT',
            isSynced: stats.isSynced,
            rttMs: stats.rttMs,
            offsetMs: stats.offsetMs,
          });
        }
      }
    );

    const audio = new AudioSyncEngine(
      clock,
      () => {
        // Position is read on-demand by PlayerDock & LiveLyricsPanel to avoid full-tree re-renders
      },
      (endedTrackId) => {
        sendWs({ type: 'TRACK_ENDED', trackId: endedTrackId });
      }
    );

    clockRef.current = clock;
    audioRef.current = audio;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        roomId,
        username,
        clientId: clientIdRef.current,
        device: detectDeviceLabel(),
      });
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || wsRef.current !== ws) return;
        lastSyncReportAtMs = 0;
        setConnected(true);
        setErrorMsg(null);
        clock.start();
      };

      ws.onmessage = (event) => {
        if (disposed || wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data as string) as ServerMessage;
          switch (msg.type) {
            case 'NTP_RESPONSE':
              clock.handleResponse(msg);
              break;
            case 'ROOM_STATE':
              audioSourcesRef.current = msg.audioSources;
              playbackRef.current = msg.playback;
              setClients(msg.clients);
              setAudioSources(msg.audioSources);
              setPlayback(msg.playback);
              setYourClientId(msg.yourClientId);
              audio.setGlobalVolume(msg.playback.globalVolume);
              audio.setLowPassFreq(msg.playback.lowPassFreq);
              audio.setEqPreset(msg.playback.eqPreset);
              {
                const selfClient = msg.clients.find((c) => c.clientId === msg.yourClientId);
                if (selfClient) {
                  audio.setSpatialGain(selfClient.gain);
                }
                if (!msg.playback.isPlaying && audio.getIsPlaying()) {
                  audio.schedulePause(Date.now(), msg.playback.trackTimeSeconds);
                }
              }
              // Pre-decode active + next queued tracks in background when unlocked
              if (audio.isUnlocked() && msg.audioSources.length > 0) {
                const activeIdx = msg.audioSources.findIndex((s) => s.id === msg.playback.trackId);
                const startIdx = activeIdx >= 0 ? activeIdx : 0;
                const toPreload = [
                  msg.audioSources[startIdx],
                  msg.audioSources[(startIdx + 1) % msg.audioSources.length],
                  msg.audioSources[(startIdx + 2) % msg.audioSources.length],
                ].filter(Boolean);
                for (const s of toPreload) {
                  audio.preloadTrack(s.id, s.audioUrl);
                }
              }
              break;
            case 'SCHEDULED_ACTION': {
              const { action, serverTimeToExecute } = msg;
              if (action.kind === 'PLAY') {
                const src = audioSourcesRef.current.find((s) => s.id === action.trackId);
                if (src && audio.isUnlocked()) {
                  void audio
                    .schedulePlay(
                      serverTimeToExecute,
                      action.trackId,
                      src.audioUrl,
                      action.trackTimeSeconds
                    )
                    .catch((err: unknown) => {
                      setErrorMsg(err instanceof Error ? err.message : 'Failed to play audio');
                    });
                }
              } else if (action.kind === 'PAUSE') {
                audio.schedulePause(serverTimeToExecute, action.trackTimeSeconds);
              } else if (action.kind === 'GLOBAL_VOLUME_CONFIG') {
                audio.setGlobalVolume(action.volume);
              } else if (action.kind === 'LOW_PASS_CONFIG') {
                audio.setLowPassFreq(action.freq);
              } else if (action.kind === 'SPATIAL_CONFIG') {
                const myGain = action.gains[clientIdRef.current];
                if (typeof myGain === 'number') {
                  audio.setSpatialGain(myGain);
                }
              } else if (action.kind === 'EQ_CONFIG') {
                audio.setEqPreset(action.preset);
              }
              break;
            }
            case 'STREAM_JOB_UPDATE':
              setActiveJob(msg.job);
              if (msg.job.status === 'ready') {
                if (jobClearTimer !== null) window.clearTimeout(jobClearTimer);
                jobClearTimer = window.setTimeout(() => {
                  jobClearTimer = null;
                  setActiveJob((prev) => (prev?.jobId === msg.job.jobId ? null : prev));
                }, 2500);
              }
              break;
            case 'ERROR':
              setErrorMsg(msg.message);
              break;
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onerror = () => {
        // Error handled by onclose reconnect
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setConnected(false);
          clock.stop();
        }
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
    };

    connect();

    // Periodic drift check every 1.5s to snap devices back within 25ms
    const driftTicker = window.setInterval(() => {
      const pb = playbackRef.current;
      const a = audioRef.current;
      const c = clockRef.current;
      if (!pb?.isPlaying || !pb.trackId || !a?.isUnlocked() || !c) {
        setDriftMs(0);
        return;
      }
      const src = audioSourcesRef.current.find((s) => s.id === pb.trackId);
      if (!src) return;
      const elapsedSec = Math.max(0, (c.getEstimatedServerTimeMs() - pb.serverAnchorTimeMs) / 1000);
      const expectedPos = pb.trackTimeSeconds + elapsedSec;
      void a
        .correctDriftIfNeeded(pb.trackId, src.audioUrl, expectedPos)
        .then((d) => {
          if (!disposed) setDriftMs(d);
        })
        .catch(() => {});
    }, 1500);

    return () => {
      disposed = true;
      window.clearInterval(driftTicker);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (jobClearTimer !== null) window.clearTimeout(jobClearTimer);
      clock.stop();
      audio.dispose();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [roomId, username, sendWs]);

  const unlockAudio = useCallback(async () => {
    if (!audioRef.current) return;
    await audioRef.current.unlock();
    if (!audioRef.current.isUnlocked()) return;
    setAudioUnlocked(true);
    for (const s of audioSourcesRef.current.slice(0, 3)) {
      audioRef.current.preloadTrack(s.id, s.audioUrl);
    }
    sendWs({ type: 'SYNC' });
  }, [sendWs]);

  const playTrack = useCallback(
    (trackId: string, timeSec = 0) => {
      sendWs({ type: 'PLAY', trackId, trackTimeSeconds: timeSec });
    },
    [sendWs]
  );

  const pauseTrack = useCallback(() => {
    const trackId = playbackRef.current?.trackId;
    if (!trackId) return;
    const pos = audioRef.current?.getCurrentPositionSeconds() ?? 0;
    sendWs({ type: 'PAUSE', trackId, trackTimeSeconds: pos });
  }, [sendWs]);

  const addYouTube = useCallback(
    (queryOrUrl: string, metadataHint?: YouTubeSearchResult, autoPlay = false) => {
      sendWs({ type: 'ADD_YOUTUBE', queryOrUrl, metadataHint, autoPlay });
    },
    [sendWs]
  );

  const deleteTrack = useCallback(
    (trackId: string) => {
      sendWs({ type: 'DELETE_AUDIO_SOURCE', trackId });
    },
    [sendWs]
  );

  const setGlobalVolume = useCallback(
    (volume: number) => {
      sendWs({ type: 'SET_GLOBAL_VOLUME', volume });
    },
    [sendWs]
  );

  const setLocalVolume = useCallback((volume: number) => {
    setLocalVolumeState(volume);
    audioRef.current?.setLocalVolume(volume);
  }, []);

  const setLowPassFreq = useCallback(
    (freq: number) => {
      sendWs({ type: 'SET_LOW_PASS_FREQ', freq });
    },
    [sendWs]
  );

  const setSpatialEnabled = useCallback(
    (enabled: boolean) => {
      sendWs({ type: 'SET_SPATIAL_ENABLED', enabled });
    },
    [sendWs]
  );

  const setListeningSource = useCallback(
    (position: SpatialPosition) => {
      sendWs({ type: 'SET_LISTENING_SOURCE', position });
    },
    [sendWs]
  );

  const nudge = useCallback(async (deltaMs: number) => {
    if (!audioRef.current) return;
    const trackId = playbackRef.current?.trackId;
    const src = audioSourcesRef.current.find((s) => s.id === trackId);
    await audioRef.current.nudge(deltaMs, src?.audioUrl);
    setNudgeMs(audioRef.current.getNudgeMs());
  }, []);

  const resetNudge = useCallback(async () => {
    if (!audioRef.current) return;
    const trackId = playbackRef.current?.trackId;
    const src = audioSourcesRef.current.find((s) => s.id === trackId);
    await audioRef.current.resetNudge(src?.audioUrl);
    setNudgeMs(audioRef.current.getNudgeMs());
  }, []);

  const nextTrack = useCallback(() => {
    sendWs({ type: 'NEXT_TRACK' });
  }, [sendWs]);

  const prevTrack = useCallback(() => {
    sendWs({ type: 'PREV_TRACK' });
  }, [sendWs]);

  const setRepeatMode = useCallback(
    (mode: RepeatMode) => {
      sendWs({ type: 'SET_REPEAT_MODE', mode });
    },
    [sendWs]
  );

  const setShuffle = useCallback(
    (enabled: boolean) => {
      sendWs({ type: 'SET_SHUFFLE', enabled });
    },
    [sendWs]
  );

  const setEqPreset = useCallback(
    (preset: EqPreset) => {
      sendWs({ type: 'SET_EQ_PRESET', preset });
    },
    [sendWs]
  );

  const requestSync = useCallback(() => {
    sendWs({ type: 'SYNC' });
  }, [sendWs]);

  const getFrequencyBins = useCallback((target: Uint8Array<ArrayBuffer>) => {
    return audioRef.current?.getFrequencyBins(target) ?? false;
  }, []);

  // Desktop MediaSession (Windows/macOS hardware media keys & OS overlay)
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const track = audioSources.find((s) => s.id === playback?.trackId);
    if (track) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: [{ src: track.thumbnailUrl, sizes: '480x360', type: 'image/jpeg' }],
      });
    }
    navigator.mediaSession.playbackState = playback?.isPlaying ? 'playing' : 'paused';

    navigator.mediaSession.setActionHandler('play', () => {
      if (track) playTrack(track.id, audioRef.current?.getCurrentPositionSeconds() ?? 0);
    });
    navigator.mediaSession.setActionHandler('pause', () => pauseTrack());
    navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
    navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (track && typeof details.seekTime === 'number') {
        playTrack(track.id, details.seekTime);
      }
    });

    return () => {
      if (!('mediaSession' in navigator)) return;
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.setActionHandler('play', null);
      navigator.mediaSession.setActionHandler('pause', null);
      navigator.mediaSession.setActionHandler('nexttrack', null);
      navigator.mediaSession.setActionHandler('previoustrack', null);
      navigator.mediaSession.setActionHandler('seekto', null);
    };
  }, [audioSources, playback?.trackId, playback?.isPlaying, playTrack, pauseTrack, nextTrack, prevTrack]);

  const getCurrentTimeSec = useCallback(() => {
    return audioRef.current?.getCurrentPositionSeconds() ?? 0;
  }, []);

  return useMemo(
    () => ({
      connected,
      audioUnlocked,
      clients,
      audioSources,
      playback,
      yourClientId,
      clockStats,
      activeJob,
      getCurrentTimeSec,
      localVolume,
      nudgeMs,
      driftMs,
      errorMsg,
      unlockAudio,
      playTrack,
      pauseTrack,
      addYouTube,
      deleteTrack,
      setGlobalVolume,
      setLocalVolume,
      setLowPassFreq,
      setSpatialEnabled,
      setListeningSource,
      nudge,
      resetNudge,
      nextTrack,
      prevTrack,
      setRepeatMode,
      setShuffle,
      setEqPreset,
      requestSync,
      getFrequencyBins,
    }),
    [
      connected,
      audioUnlocked,
      clients,
      audioSources,
      playback,
      yourClientId,
      clockStats,
      activeJob,
      getCurrentTimeSec,
      localVolume,
      nudgeMs,
      driftMs,
      errorMsg,
      unlockAudio,
      playTrack,
      pauseTrack,
      addYouTube,
      deleteTrack,
      setGlobalVolume,
      setLocalVolume,
      setLowPassFreq,
      setSpatialEnabled,
      setListeningSource,
      nudge,
      resetNudge,
      nextTrack,
      prevTrack,
      setRepeatMode,
      setShuffle,
      setEqPreset,
      requestSync,
      getFrequencyBins,
    ]
  );
}
