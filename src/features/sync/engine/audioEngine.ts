import type { EqPreset } from '../../../../shared/protocol';
import { ClockSyncEngine } from './clockSync';

const MAX_CACHED_BUFFERS = 2;
const MAX_CACHEABLE_DURATION_SEC = 900; // Skip caching >15m decoded PCM buffers to avoid multi-GB RAM spikes
const DRIFT_RESYNC_THRESHOLD_SEC = 0.025; // 25ms
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const EQ_CURVES: Record<EqPreset, { low: number; mid: number; high: number }> = {
  flat: { low: 0, mid: 0, high: 0 },
  bass: { low: 7, mid: -1.5, high: 1.5 },
  vocal: { low: -2.5, mid: 4.5, high: 2.5 },
  club: { low: 5.5, mid: -1, high: 4 },
};

export class AudioSyncEngine {
  private ctx: AudioContext | null = null;
  private lowShelfNode: BiquadFilterNode | null = null;
  private midPeakNode: BiquadFilterNode | null = null;
  private highShelfNode: BiquadFilterNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private activeSource: AudioBufferSourceNode | null = null;

  private bufferCache = new Map<string, AudioBuffer>();
  private loadingPromises = new Map<string, Promise<AudioBuffer>>();

  private currentTrackId: string | null = null;
  private isPlaying = false;
  private playStartCtxTime = 0;
  private playStartTrackOffset = 0;
  private activeOutputLeadSec = 0;
  private playGeneration = 0;
  private pendingStopSources = new Set<AudioBufferSourceNode>();
  private lastResyncAtMs = 0;

  private globalVolume = 0.85;
  private localVolume = 1.0;
  private spatialGain = 1.0;
  private lowPassFreq = 20000;
  private eqPreset: EqPreset = 'flat';
  private nudgeOffsetMs = 0;

  private readonly clockSync: ClockSyncEngine;
  private readonly onPlaybackUpdate?: (posSec: number, isPlaying: boolean) => void;
  private readonly onTrackEnded?: (trackId: string) => void;

  private wakeLock: WakeLockSentinel | null = null;
  private silentAudioEl: HTMLAudioElement | null = null;
  private visibilityHandler: (() => void) | null = null;

  constructor(
    clockSync: ClockSyncEngine,
    onPlaybackUpdate?: (posSec: number, isPlaying: boolean) => void,
    onTrackEnded?: (trackId: string) => void
  ) {
    this.clockSync = clockSync;
    this.onPlaybackUpdate = onPlaybackUpdate;
    this.onTrackEnded = onTrackEnded;
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'playback' });

      this.lowShelfNode = this.ctx.createBiquadFilter();
      this.lowShelfNode.type = 'lowshelf';
      this.lowShelfNode.frequency.value = 110;

      this.midPeakNode = this.ctx.createBiquadFilter();
      this.midPeakNode.type = 'peaking';
      this.midPeakNode.frequency.value = 1000;
      this.midPeakNode.Q.value = 1.0;

      this.highShelfNode = this.ctx.createBiquadFilter();
      this.highShelfNode.type = 'highshelf';
      this.highShelfNode.frequency.value = 7500;

      this.filterNode = this.ctx.createBiquadFilter();
      this.filterNode.type = 'lowpass';
      this.filterNode.frequency.value = this.lowPassFreq;

      this.analyserNode = this.ctx.createAnalyser();
      this.analyserNode.fftSize = 64;
      this.analyserNode.smoothingTimeConstant = 0.78;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.computeEffectiveGain();

      this.lowShelfNode.connect(this.midPeakNode);
      this.midPeakNode.connect(this.highShelfNode);
      this.highShelfNode.connect(this.filterNode);
      this.filterNode.connect(this.analyserNode);
      this.analyserNode.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.setEqPreset(this.eqPreset);
    }

    if (this.ctx.state === 'running') {
      return;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.triggerSilentAudioUnlock();
    void this.requestWakeLock();
  }

  private triggerSilentAudioUnlock(): void {
    try {
      if (!this.silentAudioEl && typeof Audio !== 'undefined') {
        const audio = new Audio(SILENT_WAV_DATA_URI);
        audio.setAttribute('playsinline', 'true');
        audio.preload = 'auto';
        this.silentAudioEl = audio;
      }
      if (this.silentAudioEl) {
        this.silentAudioEl.currentTime = 0;
        const playPromise = this.silentAudioEl.play();
        if (playPromise) {
          void playPromise.catch(() => {
            // Ignore autoplay restriction if unlock() was called outside a user gesture
          });
        }
      }
    } catch {
      // Ignore silent audio unlock errors on unsupported environments
    }

    if (this.ctx) {
      try {
        const silentBuf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch {
        // Ignore silent buffer errors
      }
    }
  }

  private async requestWakeLock(): Promise<void> {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;

    if (!this.visibilityHandler && typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible' && this.isUnlocked()) {
          void this.requestWakeLock();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (this.wakeLock && !this.wakeLock.released) return;

    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
      });
    } catch {
      // Wake Lock may be unavailable on non-HTTPS LAN origins or battery-saver mode
    }
  }

  isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  getFrequencyBins(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyserNode || !this.isPlaying) {
      target.fill(0);
      return false;
    }
    this.analyserNode.getByteFrequencyData(target);
    return true;
  }

  private computeEffectiveGain(): number {
    return Math.max(0, Math.min(1, this.globalVolume * this.localVolume * this.spatialGain));
  }

  private applyGain(rampSeconds = 0.05): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.computeEffectiveGain();
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(target, now + rampSeconds);
  }

  setGlobalVolume(volume: number): void {
    this.globalVolume = Math.max(0, Math.min(1, volume));
    this.applyGain(0.06);
  }

  setLocalVolume(volume: number): void {
    this.localVolume = Math.max(0, Math.min(1, volume));
    this.applyGain(0.04);
  }

  setSpatialGain(gain: number): void {
    this.spatialGain = Math.max(0, Math.min(1, gain));
    this.applyGain(0.12);
  }

  setLowPassFreq(freq: number): void {
    this.lowPassFreq = Math.max(200, Math.min(20000, freq));
    if (!this.ctx || !this.filterNode) return;
    const now = this.ctx.currentTime;
    this.filterNode.frequency.cancelScheduledValues(now);
    this.filterNode.frequency.setTargetAtTime(this.lowPassFreq, now, 0.04);
  }

  setEqPreset(preset: EqPreset): void {
    this.eqPreset = preset;
    if (!this.ctx || !this.lowShelfNode || !this.midPeakNode || !this.highShelfNode) return;
    const curve = EQ_CURVES[preset];
    const now = this.ctx.currentTime;
    this.lowShelfNode.gain.setTargetAtTime(curve.low, now, 0.05);
    this.midPeakNode.gain.setTargetAtTime(curve.mid, now, 0.05);
    this.highShelfNode.gain.setTargetAtTime(curve.high, now, 0.05);
  }

  getNudgeMs(): number {
    return this.nudgeOffsetMs;
  }

  resetNudge(audioUrl?: string): Promise<void> {
    return this.nudge(-this.nudgeOffsetMs, audioUrl);
  }

  preloadTrack(trackId: string, audioUrl: string): void {
    if (!this.isUnlocked()) return;
    if (this.bufferCache.has(trackId) || this.loadingPromises.has(trackId)) return;
    void this.loadTrack(trackId, audioUrl).catch(() => {
      // Background preload failures will surface on explicit play
    });
  }

  async loadTrack(trackId: string, audioUrl: string): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(trackId);
    if (cached) {
      this.bufferCache.delete(trackId);
      this.bufferCache.set(trackId, cached);
      return cached;
    }

    const inFlight = this.loadingPromises.get(trackId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      await this.unlock();
      if (!this.ctx) throw new Error('AudioContext not initialized');
      const res = await fetch(audioUrl);
      if (!res.ok) throw new Error(`Failed to fetch audio (${res.status})`);
      const arrayBuffer = await res.arrayBuffer();
      const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer);

      if (audioBuffer.duration <= MAX_CACHEABLE_DURATION_SEC) {
        this.bufferCache.set(trackId, audioBuffer);
        while (this.bufferCache.size > MAX_CACHED_BUFFERS) {
          const oldestKey = this.bufferCache.keys().next().value;
          if (oldestKey !== undefined && oldestKey !== trackId) {
            this.bufferCache.delete(oldestKey);
          } else {
            break;
          }
        }
      }
      return audioBuffer;
    })();

    this.loadingPromises.set(trackId, promise);
    try {
      return await promise;
    } finally {
      this.loadingPromises.delete(trackId);
    }
  }

  private getHardwareOutputLeadMs(): number {
    if (!this.ctx) return 0;
    const rawLatency = this.ctx.outputLatency || this.ctx.baseLatency || 0.02;
    return Math.min(250, Math.max(0, rawLatency * 1000));
  }

  private stopActiveSource(whenCtxTime?: number): void {
    if (whenCtxTime === undefined || !this.ctx || whenCtxTime <= this.ctx.currentTime) {
      for (const pending of this.pendingStopSources) {
        try {
          pending.stop();
          pending.disconnect();
        } catch {
          // Ignore already stopped source
        }
      }
      this.pendingStopSources.clear();
    }

    if (!this.activeSource) return;
    const sourceToStop = this.activeSource;
    this.activeSource = null;

    try {
      if (whenCtxTime !== undefined && this.ctx && whenCtxTime > this.ctx.currentTime) {
        this.pendingStopSources.add(sourceToStop);
        sourceToStop.stop(whenCtxTime);
      } else {
        sourceToStop.stop();
        sourceToStop.disconnect();
      }
    } catch {
      // Source may already be stopped
      this.pendingStopSources.delete(sourceToStop);
    }
  }

  async schedulePlay(
    serverTimeToExecute: number,
    trackId: string,
    audioUrl: string,
    trackTimeSeconds: number
  ): Promise<void> {
    const gen = ++this.playGeneration;
    await this.unlock();
    if (gen !== this.playGeneration || !this.ctx || !this.filterNode) return;
    if (this.ctx.state !== 'running') return;

    const buffer = await this.loadTrack(trackId, audioUrl);
    if (gen !== this.playGeneration || !this.ctx || !this.filterNode) return;
    this.stopActiveSource();

    const estServerNow = this.clockSync.getEstimatedServerTimeMs();
    const leadMs = this.getHardwareOutputLeadMs();
    const totalLeadMs = leadMs + this.nudgeOffsetMs;
    const deltaMs = serverTimeToExecute - (estServerNow + totalLeadMs);

    let delaySec = deltaMs / 1000;
    let offsetSec = Math.max(0, trackTimeSeconds);

    if (delaySec < 0.02) {
      const catchupSec = Math.abs(delaySec) + 0.08;
      offsetSec += catchupSec;
      delaySec = 0.08;
    }

    if (offsetSec >= buffer.duration) {
      this.isPlaying = false;
      this.onPlaybackUpdate?.(buffer.duration, false);
      return;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.lowShelfNode ?? this.filterNode);

    const startAt = this.ctx.currentTime + delaySec;
    source.start(startAt, offsetSec);

    this.activeSource = source;
    this.currentTrackId = trackId;
    this.isPlaying = true;
    this.playStartCtxTime = startAt;
    this.playStartTrackOffset = offsetSec;
    this.activeOutputLeadSec = totalLeadMs / 1000;

    source.onended = () => {
      this.pendingStopSources.delete(source);
      if (this.activeSource === source) {
        this.activeSource = null;
        this.isPlaying = false;
        this.onPlaybackUpdate?.(buffer.duration, false);
        this.onTrackEnded?.(trackId);
      }
    };
  }

  schedulePause(serverTimeToExecute: number, trackTimeSeconds: number): void {
    ++this.playGeneration;
    if (!this.ctx) {
      this.isPlaying = false;
      this.playStartTrackOffset = trackTimeSeconds;
      return;
    }
    const estServerNow = this.clockSync.getEstimatedServerTimeMs();
    const leadMs = this.getHardwareOutputLeadMs();
    const delaySec = Math.max(0, (serverTimeToExecute - estServerNow - this.nudgeOffsetMs - leadMs) / 1000);
    this.stopActiveSource(this.ctx.currentTime + delaySec);
    this.isPlaying = false;
    this.playStartTrackOffset = trackTimeSeconds;
    this.onPlaybackUpdate?.(trackTimeSeconds, false);
  }

  async correctDriftIfNeeded(
    trackId: string,
    audioUrl: string,
    expectedTrackPosSec: number
  ): Promise<number> {
    if (!this.isPlaying || !this.ctx || this.currentTrackId !== trackId) return 0;
    // Compare acoustic room position (accounting for scheduled output lead + nudge) against expected room position
    const acousticElapsed = this.ctx.currentTime - (this.playStartCtxTime + this.activeOutputLeadSec);
    if (acousticElapsed < 0) return 0;
    const actualRoomPos = Math.max(0, this.playStartTrackOffset + acousticElapsed);
    const driftSec = actualRoomPos - expectedTrackPosSec;

    if (Math.abs(driftSec) > DRIFT_RESYNC_THRESHOLD_SEC && performance.now() - this.lastResyncAtMs > 2500) {
      this.lastResyncAtMs = performance.now();
      const targetExec = this.clockSync.getEstimatedServerTimeMs() + 120;
      await this.schedulePlay(targetExec, trackId, audioUrl, expectedTrackPosSec + 0.12);
    }
    return Math.round(driftSec * 1000);
  }

  async nudge(deltaMs: number, audioUrl?: string): Promise<void> {
    this.nudgeOffsetMs += deltaMs;
    if (!this.isPlaying || !this.ctx || !this.currentTrackId || !audioUrl) return;
    const currentPos = this.getCurrentPositionSeconds();
    const nextPos = Math.max(0, currentPos + deltaMs / 1000);
    await this.schedulePlay(
      this.clockSync.getEstimatedServerTimeMs() + 80,
      this.currentTrackId,
      audioUrl,
      nextPos
    );
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  getCurrentPositionSeconds(): number {
    if (!this.isPlaying || !this.ctx) return this.playStartTrackOffset;
    if (this.ctx.currentTime < this.playStartCtxTime) {
      return this.playStartTrackOffset;
    }
    return Math.max(0, this.playStartTrackOffset + (this.ctx.currentTime - this.playStartCtxTime));
  }

  dispose(): void {
    ++this.playGeneration;
    this.stopActiveSource();
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.wakeLock) {
      void this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
    if (this.silentAudioEl) {
      this.silentAudioEl.pause();
      this.silentAudioEl.src = '';
      this.silentAudioEl = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
