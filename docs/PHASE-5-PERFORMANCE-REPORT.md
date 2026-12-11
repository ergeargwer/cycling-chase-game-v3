# Phase 5 — Performance Report

Date: 2026-12-11. Status: **instrumentation implemented and verified;
60 FPS NOT VERIFIED on any hardware.**

## 1. Instrumentation (new)

`src/core/PerformanceMonitor.ts` (pure, no Pixi/DOM/GPU), wired in
`Game.onFrame` and exposed as `window.__game.performanceSnapshot`:

- **FPS** — frames in the rolling 120-frame window / its wall-clock span.
- **Frame time** — average, P95, P99, worst (ms) over the same window.
- **Dropped frames** — frames with dt > 50 ms (reporting convention,
  documented in the module).
- **JS heap** — from `performance.memory` when available (Chromium /
  Electron only); `null` elsewhere, never invented.
- **Counts** — active characters, active encounters, texture-cache entries
  (the last is `null` in this build: `PIXI.Assets.cache.size` is not
  exposed the way the code probes it — see §4).
- `reset()` per session (called from `Game.enterWorld`).

Unit tests: `src/tests/performance-monitor.test.ts` (7 tests) — steady
16.7 ms frames give ~60 fps; P95/P99 pick out the slow tail; invalid
frame times ignored; heap only when the provider supplies it; rolling
window keeps the newest 120 frames; reset clears everything.

## 2. Measurements taken (Electron, Xvfb software rendering)

Environment: this VM — shared 1.5-CPU, Xvfb + SwiftShader software
rendering, production build, `scripts/phase5-verify.mjs`, 3 sessions +
double-click session, 0 console errors / 0 exceptions.

| Metric | Value | Notes |
|---|---|---|
| FPS (rAF, 5 s real time, session 3) | **1.82** | Independent re-measurement in the same run agrees with the monitor |
| FPS (PerformanceMonitor, session 3) | **1.82** (26 samples, 14.3 s window) | Same figure from the in-product monitor |
| Frame time avg | 96.2 ms | |
| Frame time P95 / P99 / worst | 100 / 100 / 100 ms | **Saturated at the 100 ms `MAX_DELTA_SEC` clamp** (see §3) |
| Dropped frames (>50 ms) | 25 of 26 samples | i.e. essentially every frame under software rendering |
| JS heap | 10 MB before → 10 MB after (CDP `performance.memory`); monitor reported 9.54 MB mid-run | No growth across 3 sessions + double-click session |
| Active characters / encounters after every stop | 0 / 0 | Lifecycle clean (Phase 4 result, re-confirmed) |
| Texture cache entries | `null` (unavailable) | See §4 |

## 3. What these numbers do and do not mean

- **They measure the test environment, not the game.** 1.82 fps under
  SwiftShader on a shared 1.5-CPU VM is a property of software rendering
  here, consistent with Phases 1–4 (1.5–1.99 fps in every prior run).
  **60 FPS is NOT VERIFIED** and no such claim is made.
- **P95/P99 are clamp-saturated, not raw frame costs.** The monitor
  records `GameLoop` dt, which is clamped to `MAX_DELTA_SEC = 0.1 s`.
  Under software rendering nearly every frame hits the clamp, so P95 =
  P99 = worst = 100 ms. On real hardware, where frames are ~16 ms, the
  same percentiles will be meaningful; here they only prove the monitor
  records and orders percentiles correctly (unit-tested with synthetic
  data). A future hardware run should also record *unclamped* frame
  times if raw cost is wanted — the current monitor deliberately uses
  the same dt the game simulates with, so its FPS is the game's FPS.
- **Heap stability is evidence for lifecycle hygiene, not a soak test.**
  10 MB → 10 MB across repeated sessions matches Phase 4. No multi-hour
  run was performed; the long-duration procedure is in
  `docs/PHASE-5-BLE-VALIDATION.md` (H5).
- **No GPU measurement exists.** There is no GPU timer, no draw-call
  count, and no vsync data in this environment. Do not quote these
  numbers as game performance on a Pi 5, Windows, or any real GPU.

## 4. Known gaps

- `textureCacheEntries` is `null` in Electron: the probe reads
  `PIXI.Assets.cache.size`, which Pixi 8's `Cache` does not expose as a
  plain `size` number in this build. The monitor reports `null`
  (unavailable) rather than guessing. Fixing the probe (e.g. counting
  via `Assets.cache._cache` or the resolver) is a small follow-up, not
  a correctness issue — the count is diagnostic only.
- FPS is computed from wall-clock span of the retained window; with very
  few samples (<2) it reports 0 rather than a noisy estimate.
- The monitor does not track per-system cost (parallax vs characters vs
  encounters); if a hardware run shows a bottleneck, add phase timings
  then, with real data to attribute.

## 5. How to re-measure (on real hardware)

1. Build and run the packaged (or dev) app on the target machine.
2. In the renderer console (or CDP): `window.__game.performanceSnapshot`
   during a live session — note FPS, P95/P99, heap, and counts.
3. Record the machine, GPU, OS, window size, session length, and whether
   an encounter was active.
4. Compare against this report's environment label — never against the
   1.82 fps figure as if it were a baseline for the game.
