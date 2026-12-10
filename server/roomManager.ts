import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  EQ_PRESETS,
  REPEAT_MODES,
  type AudioSource,
  type ClientMessage,
  type PlaybackState,
  type RoomClient,
  type ServerMessage,
  type SpatialPosition,
} from '../shared/protocol.js';
import {
  downloadYouTubeAudio,
  fetchPlaylistEntries,
  isYouTubePlaylistUrl,
  sanitizeMetadataHint,
} from './youtube.js';

const EXECUTE_LEAD_MS = 280;
const MAX_QUEUE_SIZE = 100;
const VALID_EQ_PRESETS = new Set<string>(EQ_PRESETS);
const VALID_REPEAT_MODES = new Set<string>(REPEAT_MODES);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  if (!isFiniteNumber(value)) return null;
  return Math.max(min, Math.min(max, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function serverNowMs(): number {
  return performance.timeOrigin + performance.now();
}

interface ConnectedClient extends RoomClient {
  ws: WebSocket;
}

interface Room {
  roomId: string;
  clients: Map<string, ConnectedClient>;
  audioSources: AudioSource[];
  playback: PlaybackState;
  playVersion: number;
}

function defaultPositionForIndex(index: number): SpatialPosition {
  const angle = (index % 8) * ((2 * Math.PI) / 8);
  return {
    x: Math.round(50 + 32 * Math.cos(angle)),
    y: Math.round(50 + 32 * Math.sin(angle)),
  };
}

function computeSpatialGains(
  clients: Iterable<ConnectedClient>,
  listeningSource: SpatialPosition,
  spatialEnabled: boolean
): Record<string, number> {
  const gains: Record<string, number> = {};
  for (const client of clients) {
    if (!spatialEnabled) {
      gains[client.clientId] = 1;
      client.gain = 1;
      continue;
    }
    const dx = client.position.x - listeningSource.x;
    const dy = client.position.y - listeningSource.y;
    const dist = Math.hypot(dx, dy);
    // Smooth falloff across 0..100 grid, keeping a 0.12 floor so speakers stay audible
    const gain = Number(Math.max(0.12, Math.min(1, 1 - dist / 85)).toFixed(3));
    gains[client.clientId] = gain;
    client.gain = gain;
  }
  return gains;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  private getOrCreateRoom(roomId: string): Room {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        clients: new Map(),
        audioSources: [],
        playback: {
          isPlaying: false,
          trackId: null,
          trackTimeSeconds: 0,
          serverAnchorTimeMs: serverNowMs(),
          globalVolume: 0.85,
          lowPassFreq: 20000,
          spatialEnabled: false,
          listeningSource: { x: 50, y: 50 },
          repeatMode: 'all',
          shuffle: false,
          eqPreset: 'flat',
        },
        playVersion: 0,
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(room: Room, msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const client of room.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  private toPublicClients(room: Room): RoomClient[] {
    return Array.from(room.clients.values()).map(({ ws: _ws, ...rest }) => rest);
  }

  private broadcastRoomState(room: Room): void {
    const publicClients = this.toPublicClients(room);
    for (const client of room.clients.values()) {
      this.send(client.ws, {
        type: 'ROOM_STATE',
        roomId: room.roomId,
        clients: publicClients,
        audioSources: room.audioSources,
        playback: room.playback,
        yourClientId: client.clientId,
      });
    }
  }

  private currentTrackPosition(playback: PlaybackState): number {
    if (!playback.isPlaying) return playback.trackTimeSeconds;
    const elapsedSec = Math.max(0, (serverNowMs() - playback.serverAnchorTimeMs) / 1000);
    return playback.trackTimeSeconds + elapsedSec;
  }

  private sendError(ws: WebSocket, message: string): void {
    this.send(ws, { type: 'ERROR', message });
  }

  private isRoomActive(room: Room): boolean {
    return this.rooms.get(room.roomId) === room;
  }

  private addAudioSource(room: Room, source: AudioSource): void {
    if (!room.audioSources.some((s) => s.id === source.id)) {
      room.audioSources.push(source);
    }
    if (!room.playback.trackId) {
      room.playback.trackId = source.id;
    }
  }

  private broadcastSpatialConfig(room: Room, leadMs: number): void {
    const gains = computeSpatialGains(
      room.clients.values(),
      room.playback.listeningSource,
      room.playback.spatialEnabled
    );
    this.broadcast(room, {
      type: 'SCHEDULED_ACTION',
      serverTimeToExecute: serverNowMs() + leadMs,
      action: {
        kind: 'SPATIAL_CONFIG',
        enabled: room.playback.spatialEnabled,
        listeningSource: room.playback.listeningSource,
        gains,
      },
    });
    this.broadcastRoomState(room);
  }

  joinRoom(
    ws: WebSocket,
    params: { roomId: string; username: string; clientId: string; device: string }
  ): void {
    const room = this.getOrCreateRoom(params.roomId);
    const existing = room.clients.get(params.clientId);
    if (existing && existing.ws !== ws) {
      try {
        existing.ws.close(1000, 'Replaced by newer connection');
      } catch {
        // Ignore close error on stale socket
      }
    }

    const isCreator = existing ? existing.isCreator : room.clients.size === 0;
    const isAdmin = existing ? existing.isAdmin : isCreator;
    const position = existing ? existing.position : defaultPositionForIndex(room.clients.size);

    const client: ConnectedClient = {
      ws,
      clientId: params.clientId,
      username: params.username || 'Guest',
      device: params.device || 'Browser',
      isAdmin,
      isCreator,
      rttMs: existing?.rttMs ?? 0,
      offsetMs: existing?.offsetMs ?? 0,
      isSynced: existing?.isSynced ?? false,
      position,
      gain: existing?.gain ?? 1,
    };

    room.clients.set(params.clientId, client);
    computeSpatialGains(
      room.clients.values(),
      room.playback.listeningSource,
      room.playback.spatialEnabled
    );
    this.broadcastRoomState(room);
  }

  leaveRoom(roomId: string, clientId: string, ws?: WebSocket): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const existing = room.clients.get(clientId);
    if (!existing) return;
    if (ws && existing.ws !== ws) return;

    room.clients.delete(clientId);
    if (room.clients.size === 0) {
      this.rooms.delete(roomId);
      return;
    }

    if (existing.isAdmin && !Array.from(room.clients.values()).some((c) => c.isAdmin)) {
      const nextAdmin = room.clients.values().next().value;
      if (nextAdmin) {
        nextAdmin.isAdmin = true;
      }
    }

    this.broadcastSpatialConfig(room, 60);
  }

  private scheduleTrackPlay(room: Room, trackId: string, trackTimeSeconds = 0): void {
    room.playVersion += 1;
    const executeAt = serverNowMs() + EXECUTE_LEAD_MS;
    room.playback.isPlaying = true;
    room.playback.trackId = trackId;
    room.playback.trackTimeSeconds = trackTimeSeconds;
    room.playback.serverAnchorTimeMs = executeAt;

    this.broadcast(room, {
      type: 'SCHEDULED_ACTION',
      serverTimeToExecute: executeAt,
      action: {
        kind: 'PLAY',
        trackId,
        trackTimeSeconds,
      },
    });
    this.broadcastRoomState(room);
  }

  private pickNextTrackId(room: Room, direction: 1 | -1, isAutoAdvance = false): string | null {
    const list = room.audioSources;
    if (list.length === 0) return null;

    if (isAutoAdvance && room.playback.repeatMode === 'one' && room.playback.trackId) {
      return room.playback.trackId;
    }

    if (room.playback.shuffle && list.length > 1) {
      const candidates = list.filter((s) => s.id !== room.playback.trackId);
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      return picked?.id ?? list[0].id;
    }

    const idx = list.findIndex((s) => s.id === room.playback.trackId);
    if (idx === -1) return list[0].id;

    const nextIdx = idx + direction;
    if (nextIdx >= 0 && nextIdx < list.length) {
      return list[nextIdx].id;
    }

    if (room.playback.repeatMode === 'all' || !isAutoAdvance) {
      return list[(nextIdx + list.length) % list.length].id;
    }

    return null;
  }

  handleMessage(roomId: string, clientId: string, rawMsg: unknown): void {
    const room = this.rooms.get(roomId);
    const sender = room?.clients.get(clientId);
    if (!room || !sender) return;
    if (!isRecord(rawMsg) || typeof rawMsg.type !== 'string') {
      this.sendError(sender.ws, 'Invalid message format.');
      return;
    }

    const msg = rawMsg as ClientMessage;

    switch (msg.type) {
      case 'NTP_REQUEST': {
        if (!isFiniteNumber(msg.t0) || !isFiniteNumber(msg.probeGroupId) || !isFiniteNumber(msg.probeGroupIndex)) {
          return;
        }
        const t1 = serverNowMs();
        const t2 = serverNowMs();
        this.send(sender.ws, {
          type: 'NTP_RESPONSE',
          t0: msg.t0,
          t1,
          t2,
          probeGroupId: msg.probeGroupId,
          probeGroupIndex: msg.probeGroupIndex,
        });
        break;
      }

      case 'NTP_SYNC_REPORT': {
        if (typeof msg.isSynced !== 'boolean' || !isFiniteNumber(msg.rttMs) || !isFiniteNumber(msg.offsetMs)) {
          return;
        }
        sender.isSynced = msg.isSynced;
        sender.rttMs = Math.round(Math.max(0, Math.min(60000, msg.rttMs)) * 10) / 10;
        sender.offsetMs = Math.round(Math.max(-86_400_000, Math.min(86_400_000, msg.offsetMs)) * 10) / 10;
        this.broadcastRoomState(room);
        break;
      }

      case 'SYNC': {
        if (room.playback.isPlaying && room.playback.trackId) {
          const executeAt = serverNowMs() + EXECUTE_LEAD_MS;
          const posAtExecute =
            this.currentTrackPosition(room.playback) + EXECUTE_LEAD_MS / 1000;
          this.send(sender.ws, {
            type: 'SCHEDULED_ACTION',
            serverTimeToExecute: executeAt,
            action: {
              kind: 'PLAY',
              trackId: room.playback.trackId,
              trackTimeSeconds: posAtExecute,
            },
          });
        }
        break;
      }

      case 'PLAY': {
        if (typeof msg.trackId !== 'string' || !room.audioSources.some((s) => s.id === msg.trackId)) {
          this.sendError(sender.ws, 'Requested track is not in the room queue.');
          return;
        }
        const pos = clampNumber(msg.trackTimeSeconds ?? 0, 0, 86400);
        if (pos === null) return;
        this.scheduleTrackPlay(room, msg.trackId, pos);
        break;
      }

      case 'NEXT_TRACK': {
        const nextId = this.pickNextTrackId(room, 1, false);
        if (nextId) this.scheduleTrackPlay(room, nextId, 0);
        break;
      }

      case 'PREV_TRACK': {
        const prevId = this.pickNextTrackId(room, -1, false);
        if (prevId) this.scheduleTrackPlay(room, prevId, 0);
        break;
      }

      case 'TRACK_ENDED': {
        if (typeof msg.trackId !== 'string') return;
        // Deduplicate multiple clients reporting end of the same track
        if (!room.playback.isPlaying || room.playback.trackId !== msg.trackId) break;
        const nextId = this.pickNextTrackId(room, 1, true);
        if (nextId) {
          this.scheduleTrackPlay(room, nextId, 0);
        } else {
          room.playback.isPlaying = false;
          room.playback.trackTimeSeconds = 0;
          this.broadcastRoomState(room);
        }
        break;
      }

      case 'SET_REPEAT_MODE': {
        if (typeof msg.mode !== 'string' || !VALID_REPEAT_MODES.has(msg.mode)) return;
        room.playback.repeatMode = msg.mode;
        this.broadcastRoomState(room);
        break;
      }

      case 'SET_SHUFFLE': {
        if (typeof msg.enabled !== 'boolean') return;
        room.playback.shuffle = msg.enabled;
        this.broadcastRoomState(room);
        break;
      }

      case 'SET_EQ_PRESET': {
        if (typeof msg.preset !== 'string' || !VALID_EQ_PRESETS.has(msg.preset)) return;
        room.playback.eqPreset = msg.preset;
        this.broadcast(room, {
          type: 'SCHEDULED_ACTION',
          serverTimeToExecute: serverNowMs() + 60,
          action: { kind: 'EQ_CONFIG', preset: msg.preset },
        });
        this.broadcastRoomState(room);
        break;
      }

      case 'PAUSE': {
        if (typeof msg.trackId !== 'string' || !room.audioSources.some((s) => s.id === msg.trackId)) {
          return;
        }
        const pos = clampNumber(msg.trackTimeSeconds ?? 0, 0, 86400);
        if (pos === null) return;
        room.playVersion += 1;
        const executeAt = serverNowMs() + EXECUTE_LEAD_MS;
        room.playback.isPlaying = false;
        room.playback.trackId = msg.trackId;
        room.playback.trackTimeSeconds = pos;
        room.playback.serverAnchorTimeMs = executeAt;

        this.broadcast(room, {
          type: 'SCHEDULED_ACTION',
          serverTimeToExecute: executeAt,
          action: {
            kind: 'PAUSE',
            trackId: msg.trackId,
            trackTimeSeconds: pos,
          },
        });
        this.broadcastRoomState(room);
        break;
      }

      case 'ADD_YOUTUBE': {
        if (typeof msg.queryOrUrl !== 'string') {
          this.sendError(sender.ws, 'Invalid YouTube query.');
          return;
        }
        if (room.audioSources.length >= MAX_QUEUE_SIZE) {
          this.sendError(sender.ws, `Queue limit reached (${MAX_QUEUE_SIZE} tracks).`);
          return;
        }
        const jobId = crypto.randomUUID();
        const query = msg.queryOrUrl.trim();
        if (!query || query.length > 500) {
          this.sendError(sender.ws, 'Query must be between 1 and 500 characters.');
          return;
        }
        const requestPlayVersion = room.playVersion;
        const wantAutoPlay = msg.autoPlay === true;
        const safeHint = sanitizeMetadataHint(msg.metadataHint);

        // Instant zero-yt-dlp path for Audius public tracks
        const audiusMatch = /^https:\/\/api\.audius\.co\/v1\/tracks\/([a-zA-Z0-9_-]{1,32})\/stream/.exec(query);
        if (audiusMatch) {
          const audiusId = audiusMatch[1];
          const hintObj: Record<string, unknown> = isRecord(msg.metadataHint) ? msg.metadataHint : {};
          const source: AudioSource = {
            id: `aud_${audiusId}`,
            youtubeId: `aud_${audiusId}`,
            title: typeof hintObj.title === 'string' && hintObj.title.trim() ? hintObj.title.trim().slice(0, 160) : `Track ${audiusId}`,
            artist: typeof hintObj.artist === 'string' && hintObj.artist.trim() ? hintObj.artist.trim().slice(0, 100) : 'Audius Artist',
            durationSeconds:
              typeof hintObj.durationSeconds === 'number' && Number.isFinite(hintObj.durationSeconds)
                ? Math.round(Math.max(0, hintObj.durationSeconds))
                : 0,
            thumbnailUrl:
              typeof hintObj.thumbnailUrl === 'string' && hintObj.thumbnailUrl.startsWith('https://')
                ? hintObj.thumbnailUrl
                : '/logo.jpg',
            audioUrl: `/api/audius/stream/${encodeURIComponent(audiusId)}`,
            addedBy: sender.username,
          };
          this.addAudioSource(room, source);
          this.broadcast(room, {
            type: 'STREAM_JOB_UPDATE',
            job: {
              jobId,
              query,
              status: 'ready',
              progress: 100,
              message: `"${source.title}" added to queue`,
              source,
            },
          });
          if (wantAutoPlay && room.playVersion === requestPlayVersion) {
            this.scheduleTrackPlay(room, source.id, 0);
          } else {
            this.broadcastRoomState(room);
          }
          break;
        }

        if (isYouTubePlaylistUrl(query)) {
          void (async () => {
            try {
              if (!this.isRoomActive(room)) return;
              this.broadcast(room, {
                type: 'STREAM_JOB_UPDATE',
                job: {
                  jobId,
                  query,
                  status: 'searching',
                  progress: 5,
                  message: 'Loading YouTube playlist...',
                },
              });
              const entries = await fetchPlaylistEntries(query, 25);
              if (!this.isRoomActive(room)) return;
              if (entries.length === 0) {
                throw new Error('Playlist is empty or unavailable.');
              }
              let addedCount = 0;
              let autoPlayed = false;
              for (let i = 0; i < entries.length; i++) {
                if (!this.isRoomActive(room)) return;
                if (room.audioSources.length >= MAX_QUEUE_SIZE) break;
                const entry = entries[i];
                try {
                  const source = await downloadYouTubeAudio(
                    entry.webpageUrl,
                    sender.username,
                    (pct, message) => {
                      if (!this.isRoomActive(room)) return;
                      const overall = Math.round(((i + pct / 100) / entries.length) * 100);
                      this.broadcast(room, {
                        type: 'STREAM_JOB_UPDATE',
                        job: {
                          jobId,
                          query,
                          status: 'downloading',
                          progress: overall,
                          message: `[${i + 1}/${entries.length}] ${message}`,
                        },
                      });
                    },
                    entry
                  );
                  if (!this.isRoomActive(room)) return;
                  this.addAudioSource(room, source);
                  addedCount += 1;
                  if (wantAutoPlay && !autoPlayed && room.playVersion === requestPlayVersion) {
                    autoPlayed = true;
                    this.scheduleTrackPlay(room, source.id, 0);
                  } else {
                    this.broadcastRoomState(room);
                  }
                } catch {
                  // Skip unavailable/livestream entry and continue playlist
                }
              }
              if (addedCount === 0) {
                throw new Error('No playable tracks found in playlist.');
              }
              this.broadcast(room, {
                type: 'STREAM_JOB_UPDATE',
                job: {
                  jobId,
                  query,
                  status: 'ready',
                  progress: 100,
                  message: `Added ${addedCount} playlist tracks`,
                },
              });
            } catch (err: unknown) {
              if (!this.isRoomActive(room)) return;
              const errMsg = err instanceof Error ? err.message : 'Failed to load playlist';
              this.broadcast(room, {
                type: 'STREAM_JOB_UPDATE',
                job: { jobId, query, status: 'failed', progress: 0, message: errMsg },
              });
            }
          })();
          break;
        }

        void downloadYouTubeAudio(
          query,
          sender.username,
          (progress, message) => {
            if (!this.isRoomActive(room)) return;
            this.broadcast(room, {
              type: 'STREAM_JOB_UPDATE',
              job: {
                jobId,
                query,
                status: progress < 15 ? 'searching' : 'downloading',
                progress,
                message,
              },
            });
          },
          safeHint
        )
          .then((source) => {
            if (!this.isRoomActive(room)) return;
            this.addAudioSource(room, source);
            this.broadcast(room, {
              type: 'STREAM_JOB_UPDATE',
              job: {
                jobId,
                query,
                status: 'ready',
                progress: 100,
                message: `"${source.title}" added to queue`,
                source,
              },
            });
            if (wantAutoPlay && room.playVersion === requestPlayVersion) {
              this.scheduleTrackPlay(room, source.id, 0);
            } else {
              this.broadcastRoomState(room);
            }
          })
          .catch((err: unknown) => {
            if (!this.isRoomActive(room)) return;
            console.error('[ADD_YOUTUBE]', err);
            this.broadcast(room, {
              type: 'STREAM_JOB_UPDATE',
              job: {
                jobId,
                query,
                status: 'failed',
                progress: 0,
                message: 'Failed to load YouTube audio (livestreams and private videos are unsupported).',
              },
            });
          });
        break;
      }

      case 'DELETE_AUDIO_SOURCE': {
        if (typeof msg.trackId !== 'string') return;
        room.audioSources = room.audioSources.filter((s) => s.id !== msg.trackId);
        if (room.playback.trackId === msg.trackId) {
          const wasPlaying = room.playback.isPlaying;
          room.playVersion += 1;
          room.playback.isPlaying = false;
          room.playback.trackId = room.audioSources[0]?.id ?? null;
          room.playback.trackTimeSeconds = 0;
          if (wasPlaying) {
            this.broadcast(room, {
              type: 'SCHEDULED_ACTION',
              serverTimeToExecute: serverNowMs() + 40,
              action: {
                kind: 'PAUSE',
                trackId: msg.trackId,
                trackTimeSeconds: 0,
              },
            });
          }
        }
        this.broadcastRoomState(room);
        break;
      }

      case 'SET_GLOBAL_VOLUME': {
        const vol = clampNumber(msg.volume, 0, 1);
        if (vol === null) return;
        room.playback.globalVolume = vol;
        this.broadcast(room, {
          type: 'SCHEDULED_ACTION',
          serverTimeToExecute: serverNowMs() + 80,
          action: { kind: 'GLOBAL_VOLUME_CONFIG', volume: vol },
        });
        this.broadcastRoomState(room);
        break;
      }

      case 'SET_LOW_PASS_FREQ': {
        const freq = clampNumber(msg.freq, 200, 20000);
        if (freq === null) return;
        room.playback.lowPassFreq = freq;
        this.broadcast(room, {
          type: 'SCHEDULED_ACTION',
          serverTimeToExecute: serverNowMs() + 80,
          action: { kind: 'LOW_PASS_CONFIG', freq },
        });
        this.broadcastRoomState(room);
        break;
      }

      case 'SET_SPATIAL_ENABLED': {
        if (typeof msg.enabled !== 'boolean') return;
        room.playback.spatialEnabled = msg.enabled;
        this.broadcastSpatialConfig(room, 80);
        break;
      }

      case 'SET_LISTENING_SOURCE': {
        if (!isRecord(msg.position)) return;
        const x = clampNumber(msg.position.x, 0, 100);
        const y = clampNumber(msg.position.y, 0, 100);
        if (x === null || y === null) return;
        room.playback.listeningSource = { x, y };
        this.broadcastSpatialConfig(room, 60);
        break;
      }

      case 'SET_CLIENT_POSITION': {
        if (typeof msg.clientId !== 'string' || !isRecord(msg.position)) return;
        const target = room.clients.get(msg.clientId);
        if (!target) return;
        const x = clampNumber(msg.position.x, 0, 100);
        const y = clampNumber(msg.position.y, 0, 100);
        if (x === null || y === null) return;
        target.position = { x, y };
        this.broadcastSpatialConfig(room, 60);
        break;
      }
    }
  }
}
