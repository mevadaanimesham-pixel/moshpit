const PROBE_GAP_MS = 25;
const PROBE_GAP_TOLERANCE_MS = 5;
const INITIAL_INTERVAL_MS = 50;
const STEADY_STATE_INTERVAL_MS = 2500;
const MAX_MEASUREMENTS = 16;
const SLIDING_WINDOW_MS = 600_000;
const DRIFT_MIN_SPAN_MS = 30_000;

export interface NtpMeasurement {
  t0: number;
  t1: number;
  t2: number;
  t3: number;
  rtt: number;
  offset: number;
}

interface EnvelopeSample {
  atMs: number;
  upper: number; // t1 - t0
  lower: number; // t2 - t3
}

export interface ClockStats {
  offsetMs: number;
  rttMs: number;
  driftPpm: number;
  pureCount: number;
  isSynced: boolean;
}

export function clientNowMs(): number {
  return performance.timeOrigin + performance.now();
}

export class ClockSyncEngine {
  private probeGroupId = 0;
  private pendingPairs = new Map<number, { m0?: NtpMeasurement; m1?: NtpMeasurement }>();
  private pairMinRtts: number[] = [];
  private envelope: EnvelopeSample[] = [];
  private pureCount = 0;
  private drift = 0;
  private refAtMs = 0;
  private offsetEstimate = 0;
  private rttEstimate = 0;
  private isSynced = false;
  private timerId: number | null = null;
  private probeTimerId: number | null = null;
  private startedAtMs = 0;
  private latestAtMs = 0;
  private lastSlopeSearchAtMs = 0;
  private lastStatsEmitAtMs = 0;

  private readonly sendProbe: (t0: number, groupId: number, index: 0 | 1) => void;
  private readonly onStats: (stats: ClockStats) => void;

  constructor(
    sendProbe: (t0: number, groupId: number, index: 0 | 1) => void,
    onStats: (stats: ClockStats) => void
  ) {
    this.sendProbe = sendProbe;
    this.onStats = onStats;
  }

  start(): void {
    this.stop();
    this.probeGroupId = 0;
    this.pendingPairs.clear();
    this.pairMinRtts = [];
    this.envelope = [];
    this.pureCount = 0;
    this.drift = 0;
    this.refAtMs = 0;
    this.latestAtMs = 0;
    this.offsetEstimate = 0;
    this.rttEstimate = 0;
    this.isSynced = false;
    this.startedAtMs = clientNowMs();
    this.lastSlopeSearchAtMs = 0;
    this.lastStatsEmitAtMs = 0;
    this.scheduleNext(10);
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.probeTimerId !== null) {
      window.clearTimeout(this.probeTimerId);
      this.probeTimerId = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    this.timerId = window.setTimeout(() => {
      const groupId = ++this.probeGroupId;
      this.pendingPairs.set(groupId, {});
      this.sendProbe(clientNowMs(), groupId, 0);

      this.probeTimerId = window.setTimeout(() => {
        this.probeTimerId = null;
        this.sendProbe(clientNowMs(), groupId, 1);
      }, PROBE_GAP_MS);

      const nextInterval = this.isSynced
        ? STEADY_STATE_INTERVAL_MS
        : this.pureCount < MAX_MEASUREMENTS
          ? INITIAL_INTERVAL_MS
          : 1000;
      this.scheduleNext(nextInterval);
    }, delayMs);
  }

  handleResponse(msg: {
    t0: number;
    t1: number;
    t2: number;
    probeGroupId: number;
    probeGroupIndex: 0 | 1;
  }): void {
    if (
      !Number.isFinite(msg.t0) ||
      !Number.isFinite(msg.t1) ||
      !Number.isFinite(msg.t2) ||
      msg.t0 <= 0 ||
      msg.t1 <= 0 ||
      msg.t2 <= 0
    ) {
      return;
    }
    const t3 = clientNowMs();
    const rtt = Math.max(0, t3 - msg.t0 - (msg.t2 - msg.t1));
    const offset = (msg.t1 - msg.t0 + (msg.t2 - t3)) / 2;

    const measurement: NtpMeasurement = {
      t0: msg.t0,
      t1: msg.t1,
      t2: msg.t2,
      t3,
      rtt,
      offset,
    };

    const atMs = (msg.t0 + t3) / 2;
    this.envelope.push({
      atMs,
      upper: msg.t1 - msg.t0,
      lower: msg.t2 - t3,
    });

    // Trim outside 10-minute sliding window
    const cutoff = atMs - SLIDING_WINDOW_MS;
    while (this.envelope.length > 1 && this.envelope[0].atMs < cutoff) {
      this.envelope.shift();
    }

    const pair = this.pendingPairs.get(msg.probeGroupId);
    if (pair) {
      if (msg.probeGroupIndex === 0) pair.m0 = measurement;
      else pair.m1 = measurement;

      if (pair.m0 && pair.m1) {
        this.pendingPairs.delete(msg.probeGroupId);
        const dt1 = pair.m1.t1 - pair.m0.t1;
        const dt0 = pair.m1.t0 - pair.m0.t0;
        const isPure = Math.abs(dt1 - dt0) <= PROBE_GAP_TOLERANCE_MS;
        if (isPure) {
          this.pureCount += 1;
          this.pairMinRtts.push(Math.min(pair.m0.rtt, pair.m1.rtt));
          if (this.pairMinRtts.length > MAX_MEASUREMENTS) {
            this.pairMinRtts.shift();
          }
        }
      }
    }

    // Prune stale pending pairs
    if (this.pendingPairs.size > 32) {
      const oldestKey = this.pendingPairs.keys().next().value;
      if (oldestKey !== undefined) this.pendingPairs.delete(oldestKey);
    }

    this.recomputeEstimate();
  }

  private evaluateBounds(slope: number, ref: number): { top: number; bottom: number; margin: number } {
    let top = Infinity;
    let bottom = -Infinity;
    for (const s of this.envelope) {
      const shift = slope * (s.atMs - ref);
      const u = s.upper - shift;
      const l = s.lower - shift;
      if (u < top) top = u;
      if (l > bottom) bottom = l;
    }
    return { top, bottom, margin: top - bottom };
  }

  private recomputeEstimate(): void {
    if (this.envelope.length === 0) return;
    const latest = this.envelope[this.envelope.length - 1];
    const earliest = this.envelope[0];
    const span = latest.atMs - earliest.atMs;

    const nowMs = clientNowMs();
    if (span >= DRIFT_MIN_SPAN_MS && nowMs - this.lastSlopeSearchAtMs >= 5000) {
      this.lastSlopeSearchAtMs = nowMs;
      const ref = latest.atMs;
      let lo = -2e-4;
      let hi = 2e-4;
      // 60-iteration ternary search maximizing margin = top - bottom
      for (let i = 0; i < 60; i++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        const b1 = this.evaluateBounds(m1, ref).margin;
        const b2 = this.evaluateBounds(m2, ref).margin;
        if (b1 < b2) lo = m1;
        else hi = m2;
      }
      const bestSlope = (lo + hi) / 2;
      const best = this.evaluateBounds(bestSlope, ref);
      const current = this.evaluateBounds(this.drift, this.refAtMs || ref);
      if (best.margin - current.margin > 1) {
        this.drift = bestSlope;
        this.refAtMs = ref;
      }
    } else if (this.refAtMs === 0) {
      this.refAtMs = latest.atMs;
    }

    let bounds = this.evaluateBounds(this.drift, this.refAtMs);
    if (bounds.margin < -2 && this.envelope.length > 2) {
      // Check if only the newest sample is a single-sample outlier before evicting older history
      const prevLen = this.envelope.length;
      const newest = this.envelope[prevLen - 1];
      this.envelope.pop();
      const withoutNewest = this.evaluateBounds(this.drift, this.refAtMs);
      if (withoutNewest.margin >= -2) {
        bounds = withoutNewest;
      } else {
        this.envelope.push(newest);
        while (bounds.margin < -2 && this.envelope.length > 2) {
          const drop = Math.max(1, Math.floor(this.envelope.length * 0.1));
          this.envelope.splice(0, drop);
          bounds = this.evaluateBounds(this.drift, this.refAtMs);
        }
      }
    }

    const activeLatest = this.envelope[this.envelope.length - 1] ?? latest;
    this.latestAtMs = activeLatest.atMs;
    const midpoint = (bounds.top + bounds.bottom) / 2;
    this.offsetEstimate = midpoint + this.drift * (activeLatest.atMs - this.refAtMs);

    if (this.pairMinRtts.length > 0) {
      const sum = this.pairMinRtts.reduce((a, b) => a + b, 0);
      this.rttEstimate = sum / this.pairMinRtts.length;
    } else {
      this.rttEstimate = Math.max(0, bounds.top - bounds.bottom);
    }

    let justSynced = false;
    if (!this.isSynced) {
      const elapsed = nowMs - this.startedAtMs;
      if (this.pureCount >= MAX_MEASUREMENTS || (this.envelope.length >= 8 && elapsed > 4000)) {
        this.isSynced = true;
        justSynced = true;
      }
    }

    if (justSynced || nowMs - this.lastStatsEmitAtMs >= 500) {
      this.lastStatsEmitAtMs = nowMs;
      this.onStats({
        offsetMs: this.offsetEstimate,
        rttMs: this.rttEstimate,
        driftPpm: Math.round(this.drift * 1_000_000 * 10) / 10,
        pureCount: this.pureCount,
        isSynced: this.isSynced,
      });
    }
  }

  getEstimatedServerTimeMs(): number {
    const now = clientNowMs();
    const driftDelta = this.latestAtMs > 0 ? this.drift * (now - this.latestAtMs) : 0;
    return now + this.offsetEstimate + driftDelta;
  }

  getStats(): ClockStats {
    return {
      offsetMs: this.offsetEstimate,
      rttMs: this.rttEstimate,
      driftPpm: Math.round(this.drift * 1_000_000 * 10) / 10,
      pureCount: this.pureCount,
      isSynced: this.isSynced,
    };
  }
}
