export interface AudioSource {
  id: string;
  youtubeId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
  audioUrl: string;
  addedBy: string;
}

export interface SpatialPosition {
  x: number; // 0..100
  y: number; // 0..100
}

export interface RoomClient {
  clientId: string;
  username: string;
  device: string;
  isAdmin: boolean;
  isCreator: boolean;
  rttMs: number;
  offsetMs: number;
  isSynced: boolean;
  position: SpatialPosition;
  gain: number;
}

export const REPEAT_MODES = ['off', 'all', 'one'] as const;
export type RepeatMode = (typeof REPEAT_MODES)[number];

export const EQ_PRESETS = ['flat', 'bass', 'vocal', 'club'] as const;
export type EqPreset = (typeof EQ_PRESETS)[number];

export interface PlaybackState {
  isPlaying: boolean;
  trackId: string | null;
  trackTimeSeconds: number;
  serverAnchorTimeMs: number;
  globalVolume: number; // 0..1
  lowPassFreq: number; // 200..20000
  spatialEnabled: boolean;
  listeningSource: SpatialPosition;
  repeatMode: RepeatMode;
  shuffle: boolean;
  eqPreset: EqPreset;
}

export interface StreamJobUpdate {
  jobId: string;
  query: string;
  status: 'searching' | 'downloading' | 'ready' | 'failed';
  progress: number; // 0..100
  message: string;
  source?: AudioSource;
}

export interface LanNetworkInfo {
  port: number;
  urls: Array<{
    interfaceName: string;
    ip: string;
    url: string;
  }>;
  primaryUrl: string;
  ytDlpAvailable: boolean;
  ffmpegAvailable: boolean;
}

export interface YouTubeSearchResult {
  youtubeId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
  webpageUrl: string;
  isCached?: boolean;
}

export interface DiscoverResponse {
  seedTitle?: string;
  relatedSongs: YouTubeSearchResult[];
  cachedSongs: YouTubeSearchResult[];
  cachedAt: number;
}

export interface LyricLine {
  timeSec: number | null;
  text: string;
}

export interface LyricsResponse {
  synced: boolean;
  lines: LyricLine[];
  trackName: string;
  artistName: string;
  source: 'lrclib' | 'none';
}

// Client -> Server WebSocket messages
export type ClientMessage =
  | {
      type: 'NTP_REQUEST';
      t0: number;
      probeGroupId: number;
      probeGroupIndex: 0 | 1;
    }
  | {
      type: 'NTP_SYNC_REPORT';
      isSynced: boolean;
      rttMs: number;
      offsetMs: number;
    }
  | { type: 'SYNC' }
  | {
      type: 'PLAY';
      trackId: string;
      trackTimeSeconds: number;
    }
  | {
      type: 'PAUSE';
      trackId: string;
      trackTimeSeconds: number;
    }
  | {
      type: 'ADD_YOUTUBE';
      queryOrUrl: string;
      metadataHint?: YouTubeSearchResult;
      autoPlay?: boolean;
    }
  | {
      type: 'DELETE_AUDIO_SOURCE';
      trackId: string;
    }
  | {
      type: 'SET_GLOBAL_VOLUME';
      volume: number;
    }
  | {
      type: 'SET_LOW_PASS_FREQ';
      freq: number;
    }
  | {
      type: 'SET_SPATIAL_ENABLED';
      enabled: boolean;
    }
  | {
      type: 'SET_LISTENING_SOURCE';
      position: SpatialPosition;
    }
  | {
      type: 'SET_CLIENT_POSITION';
      clientId: string;
      position: SpatialPosition;
    }
  | { type: 'NEXT_TRACK' }
  | { type: 'PREV_TRACK' }
  | { type: 'TRACK_ENDED'; trackId: string }
  | { type: 'SET_REPEAT_MODE'; mode: RepeatMode }
  | { type: 'SET_SHUFFLE'; enabled: boolean }
  | { type: 'SET_EQ_PRESET'; preset: EqPreset };

// Server -> Client WebSocket messages
export type ServerMessage =
  | {
      type: 'NTP_RESPONSE';
      t0: number;
      t1: number;
      t2: number;
      probeGroupId: number;
      probeGroupIndex: 0 | 1;
    }
  | {
      type: 'ROOM_STATE';
      roomId: string;
      clients: RoomClient[];
      audioSources: AudioSource[];
      playback: PlaybackState;
      yourClientId: string;
    }
  | {
      type: 'SCHEDULED_ACTION';
      serverTimeToExecute: number;
      action:
        | {
            kind: 'PLAY';
            trackId: string;
            trackTimeSeconds: number;
          }
        | {
            kind: 'PAUSE';
            trackId: string;
            trackTimeSeconds: number;
          }
        | {
            kind: 'GLOBAL_VOLUME_CONFIG';
            volume: number;
          }
        | {
            kind: 'LOW_PASS_CONFIG';
            freq: number;
          }
        | {
            kind: 'SPATIAL_CONFIG';
            enabled: boolean;
            listeningSource: SpatialPosition;
            gains: Record<string, number>;
          }
        | {
            kind: 'EQ_CONFIG';
            preset: EqPreset;
          };
    }
  | {
      type: 'STREAM_JOB_UPDATE';
      job: StreamJobUpdate;
    }
  | {
      type: 'ERROR';
      message: string;
    };
