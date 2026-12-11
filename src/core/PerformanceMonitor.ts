// PerformanceMonitor — pure frame-time / resource instrumentation (Phase 5).
// No Pixi, no DOM, no GPU access. Frame times come from GameLoop dt values
// (via recordFrame(nowMs)); counts are pushed in by Game each frame from
// existing getters. Heap is reported ONLY when the injected provider
// supplies it (performance.memory in Chromium/Electron); otherwise null —
// never invented. Texture count is the PIXI Assets cache size when Game
// supplies it, otherwise null. All numbers are labelled by the caller with
// their rendering environment; this module makes no hardware claim.
export interface PerformanceSnapshot {
  fps: number;
  frameTimeAvgMs: number;
  frameTimeP95Ms: number;
  frameTimeP99Ms: number;
  frameTimeWorstMs: number;
  sampleCount: number;
  droppedFrames: number;
  heapUsedMB: number | null;
  activeCharacters: number;
  activeEncounters: number;
  textureCacheEntries: number | null;
  windowSec: number;
}

export interface PerformanceMonitorOptions {
  /** Rolling window size in frames. Default 120. */
  windowFrames?: number;
  /** Heap provider, e.g. () => performance.memory?.usedJSHeapSize. Null = unavailable. */
  heapBytes?: (() => number | null | undefined) | null;
  /** Injectable clock (ms). Default Date.now. */
  now?: () => number;
}

export class PerformanceMonitor {
  private readonly windowFrames: number;
  private readonly heapBytes: (() => number | null | undefined) | null;
  private readonly now: () => number;
  private readonly frameTimesMs: number[] = [];
  private readonly frameAtMs: number[] = [];
  private droppedFrames = 0;
  private activeCharacters = 0;
  private activeEncounters = 0;
  private textureCacheEntries: number | null = null;

  constructor(options: PerformanceMonitorOptions = {}) {
    this.windowFrames = options.windowFrames ?? 120;
    this.heapBytes = options.heapBytes ?? null;
    this.now = options.now ?? (() => Date.now());
  }

  /** Record one frame. `frameTimeMs` is the frame's dt in ms (GameLoop dt*1000).
   *  Frames slower than 50 ms count as dropped (a missed 20 ms budget by
   *  2.5x); the threshold is a reporting convention, documented here. */
  recordFrame(frameTimeMs: number): void {
    if (!Number.isFinite(frameTimeMs) || frameTimeMs < 0) return;
    const nowMs = this.now();
    this.frameTimesMs.push(frameTimeMs);
    this.frameAtMs.push(nowMs);
    if (this.frameTimesMs.length > this.windowFrames) {
      this.frameTimesMs.shift();
      this.frameAtMs.shift();
    }
    if (frameTimeMs > 50) this.droppedFrames += 1;
  }

  setCounts(activeCharacters: number, activeEncounters: number, textureCacheEntries: number | null): void {
    this.activeCharacters = Math.max(0, Math.round(activeCharacters));
    this.activeEncounters = Math.max(0, Math.round(activeEncounters));
    this.textureCacheEntries = textureCacheEntries === null ? null : Math.max(0, Math.round(textureCacheEntries));
  }

  reset(): void {
    this.frameTimesMs.length = 0;
    this.frameAtMs.length = 0;
    this.droppedFrames = 0;
    this.activeCharacters = 0;
    this.activeEncounters = 0;
    this.textureCacheEntries = null;
  }

  get sampleCount(): number {
    return this.frameTimesMs.length;
  }

  snapshot(): PerformanceSnapshot {
    const sorted = [...this.frameTimesMs].sort((a, b) => a - b);
    const n = sorted.length;
    const avg = n === 0 ? 0 : sorted.reduce((s, v) => s + v, 0) / n;
    const percentile = (p: number): number => {
      if (n === 0) return 0;
      return sorted[Math.min(n - 1, Math.floor(p * n))];
    };
    const windowSec =
      this.frameAtMs.length >= 2
        ? Math.max(0, (this.frameAtMs[this.frameAtMs.length - 1] - this.frameAtMs[0]) / 1000)
        : 0;
    // FPS over the retained window: frames in the window / its wall span.
    const fps = windowSec > 0 ? n / windowSec : 0;
    let heapUsedMB: number | null = null;
    try {
      const bytes = this.heapBytes?.();
      heapUsedMB = typeof bytes === 'number' && Number.isFinite(bytes) ? bytes / 1024 / 1024 : null;
    } catch {
      heapUsedMB = null;
    }
    return Object.freeze({
      fps,
      frameTimeAvgMs: avg,
      frameTimeP95Ms: percentile(0.95),
      frameTimeP99Ms: percentile(0.99),
      frameTimeWorstMs: n === 0 ? 0 : sorted[n - 1],
      sampleCount: n,
      droppedFrames: this.droppedFrames,
      heapUsedMB,
      activeCharacters: this.activeCharacters,
      activeEncounters: this.activeEncounters,
      textureCacheEntries: this.textureCacheEntries,
      windowSec,
    });
  }
}
