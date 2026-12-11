// GameLoop — the single frame loop of the app (PixiJS v8 ticker is NOT used
// for game updates, so there is exactly one place callbacks can be registered).
// Delta time is clamped so tab inactivity / hitches cannot teleport the world.
// Pause stops simulation; resume re-bases the clock so there is no jump.
// `step(nowMs)` is public so tests can drive the loop deterministically
// without a browser or requestAnimationFrame.
export const MAX_DELTA_SEC = 0.1; // 100 ms clamp

export type TickHandler = (dtSec: number, nowMs: number) => void;

export class GameLoop {
  private handlers = new Set<TickHandler>();
  private rafId: number | null = null;
  private lastNowMs: number | null = null;
  private paused = false;
  private tickCount = 0;

  /** Number of times the loop has invoked handlers (test/diagnostic aid). */
  get ticks(): number {
    return this.tickCount;
  }

  get isRunning(): boolean {
    return this.rafId !== null;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get handlerCount(): number {
    return this.handlers.size;
  }

  addHandler(handler: TickHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  start(): void {
    if (this.rafId !== null) return; // never register a second loop
    this.lastNowMs = null;
    const frame = (nowMs: number) => {
      this.rafId = requestAnimationFrame(frame);
      this.step(nowMs);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastNowMs = null;
  }

  pause(): void {
    this.paused = true;
    this.lastNowMs = null; // re-base on resume: no catch-up jump
  }

  resume(): void {
    this.paused = false;
    this.lastNowMs = null;
  }

  /** Advance one frame. Called by rAF in production, directly in tests. */
  step(nowMs: number): void {
    if (this.paused) return;
    if (this.lastNowMs === null) {
      this.lastNowMs = nowMs;
      return; // first frame only establishes the clock
    }
    let dt = (nowMs - this.lastNowMs) / 1000;
    this.lastNowMs = nowMs;
    if (!(dt > 0)) return; // clock went backwards / duplicate timestamp: skip
    if (dt > MAX_DELTA_SEC) dt = MAX_DELTA_SEC;
    this.tickCount += 1;
    for (const h of [...this.handlers]) h(dt, nowMs);
  }

  destroy(): void {
    this.stop();
    this.handlers.clear();
    this.paused = false;
  }
}
