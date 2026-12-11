// PerformanceMonitor tests (Phase 5): FPS / frame-time percentiles, dropped
// frames, heap reporting (only when the provider supplies it), counts, reset.
// Pure module — no Pixi, DOM, or GPU.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PerformanceMonitor } from '../core/PerformanceMonitor';

test('perf: empty monitor reports zeros and null heap, never NaN', () => {
  const m = new PerformanceMonitor();
  const s = m.snapshot();
  assert.equal(s.fps, 0);
  assert.equal(s.frameTimeAvgMs, 0);
  assert.equal(s.frameTimeP95Ms, 0);
  assert.equal(s.frameTimeP99Ms, 0);
  assert.equal(s.sampleCount, 0);
  assert.equal(s.heapUsedMB, null);
  assert.equal(s.droppedFrames, 0);
});

test('perf: steady 16.7 ms frames over 1 s give ~60 fps and matching percentiles', () => {
  let now = 0;
  const m = new PerformanceMonitor({ now: () => now });
  for (let i = 0; i < 60; i++) {
    now = i * (1000 / 60);
    m.recordFrame(1000 / 60);
  }
  const s = m.snapshot();
  assert.equal(s.sampleCount, 60);
  assert.ok(Math.abs(s.fps - 60) < 1.5, `fps ${s.fps}`);
  assert.ok(Math.abs(s.frameTimeAvgMs - 1000 / 60) < 0.01);
  assert.ok(Math.abs(s.frameTimeP95Ms - 1000 / 60) < 0.01);
  assert.equal(s.droppedFrames, 0);
});

test('perf: P95/P99 pick out the slow tail; frames over 50 ms count as dropped', () => {
  let now = 0;
  const m = new PerformanceMonitor({ now: () => now });
  for (let i = 0; i < 100; i++) {
    now = i * 16;
    m.recordFrame(i < 95 ? 16 : 120);
  }
  const s = m.snapshot();
  assert.equal(s.frameTimeP95Ms, 120);
  assert.equal(s.frameTimeP99Ms, 120);
  assert.equal(s.frameTimeWorstMs, 120);
  assert.equal(s.droppedFrames, 5);
  assert.ok(s.frameTimeAvgMs > 16 && s.frameTimeAvgMs < 25);
});

test('perf: invalid frame times are ignored', () => {
  const m = new PerformanceMonitor();
  m.recordFrame(NaN);
  m.recordFrame(-5);
  m.recordFrame(Infinity);
  assert.equal(m.sampleCount, 0);
});

test('perf: heap is reported only when the provider supplies it; a throwing provider yields null', () => {
  const withHeap = new PerformanceMonitor({ heapBytes: () => 10 * 1024 * 1024 });
  withHeap.recordFrame(16);
  assert.equal(withHeap.snapshot().heapUsedMB, 10);
  const throwing = new PerformanceMonitor({
    heapBytes: () => {
      throw new Error('no memory api');
    },
  });
  throwing.recordFrame(16);
  assert.equal(throwing.snapshot().heapUsedMB, null);
});

test('perf: counts are settable and reset clears everything', () => {
  const m = new PerformanceMonitor();
  m.recordFrame(16);
  m.setCounts(3, 1, 42);
  let s = m.snapshot();
  assert.equal(s.activeCharacters, 3);
  assert.equal(s.activeEncounters, 1);
  assert.equal(s.textureCacheEntries, 42);
  m.reset();
  s = m.snapshot();
  assert.equal(s.sampleCount, 0);
  assert.equal(s.activeCharacters, 0);
  assert.equal(s.textureCacheEntries, null);
  assert.equal(s.droppedFrames, 0);
});

test('perf: rolling window keeps only the newest frames', () => {
  let now = 0;
  const m = new PerformanceMonitor({ windowFrames: 10, now: () => now });
  for (let i = 0; i < 20; i++) {
    now = i * 16;
    m.recordFrame(16);
  }
  assert.equal(m.snapshot().sampleCount, 10);
});
