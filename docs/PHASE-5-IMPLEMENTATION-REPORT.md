# Phase 5 — Implementation Report: Audio, BLE & Hardware Validation

Date: 2026-12-11. Status: **COMPLETE for software; hardware BLOCKED
(no trainer / Pi / Windows host in this environment).**
Baseline: Phases 1–4 COMPLETE (164/164 tests). Plan:
`docs/PHASE-5-IMPLEMENTATION-PLAN.md`. Audit:
`docs/PHASE-5-TECHNICAL-AUDIT.md` (findings A1–A4, B1–B3, C1, D1–D2).

## 1. What was done

### 1.1 Audit + plan (Step 1)

Full audit of `src/audio`, `src/core`, `src/world`, `src/characters`,
`src/encounter`, `src/fitness`, `src/ui`, `src/main`, `src/renderer`,
`public/assets`, `electron-builder.yml`, and the v2 audio source in the
read-only audit copy. Baseline re-verified before any change: 164/164
tests, `tsc` clean. Findings: no audio system at all and no audio assets;
BleBridge listeners unsubscribable (preload + renderer); no bridge
injection seam; `BleManager.scan()` leaks noble listeners; no
double-registration guard on IPC handlers; no performance instrumentation;
menu subtitle stale ("Phase 1"); packaging config points at a
non-existent `assets/` dir and puts `electron` in `dependencies`
(electron-builder rejects this).

### 1.2 BLE lifecycle (Step 2)

| Finding | Fix | Files |
|---|---|---|
| A1 — listeners unsubscribable | `onData/onConnect/onDisconnect` return an idempotent unsubscribe; preload removes the exact `ipcRenderer` listener; mock returns a noop | `src/fitness/BleBridge.ts`, `src/main/preload.ts` |
| A2 — no injection seam | `FitnessDataAdapter` accepts an optional `bridge` (default: real `BleBridge`); stores all three unsubscribes; `destroy()` calls each once, is idempotent, and falls the source back to `sim` so no stale `ble` snapshot outlives the adapter | `src/fitness/FitnessDataAdapter.ts` |
| A3 — noble listener leak, no scan guard | `scan()` rejects a concurrent scan, removes `stateChange`/`discover` listeners on every exit path, `disconnect()` removes the peripheral listener + clears the control char; `isScanning` exposed | `src/main/ble-manager.ts` |
| A4 — IPC double-registration throws | Module-level guard; second call is a no-op | `src/main/ipc-handlers.ts` |
| — | Scan guard in the adapter: concurrent scan → `already-scanning`; scan-while-connected returns the current device; `disconnectBle()` falls back to sim even if the bridge never emits; `bleConnectionState` (`disconnected/connected/stale`) + `duplicateSampleCount` diagnostics (identical samples counted, never dropped) | `src/fitness/FitnessDataAdapter.ts` |

Deliberately unchanged: FTMS parsing, the 3 s stale rule and sim
fallback, and the no-resistance rule — the renderer still never calls
`setPower`, and no trainer resistance/grade write was added. No
auto-reconnect (rescanning needs a user gesture; documented in
`docs/PHASE-5-BLE-VALIDATION.md`).

### 1.3 Audio engine (Step 3)

- `src/audio/AudioManager.ts` (new): data-driven, backend-injected.
  `WebAudioBackend` — one lazily created shared `AudioContext`, master
  gain bus, autoplay unlock on pointerdown/keydown (v2 pattern), tones
  built from profile data. `NullBackend` — silent fallback when no
  `AudioContext` exists or construction throws. Max 6 concurrent
  one-shot voices with priority eviction; per-profile throttling;
  single ambience loop voice with fade; pause/resume via context
  suspend/resume; volume/mute persisted to localStorage. Every public
  method is safe after `dispose()` and never throws; backend errors are
  counted (`errorCount`) and never reach the game loop.
- `src/config/audio/audio-profiles.json` (new) + `src/audio/audio-profiles.ts`
  (validator/loader): 16 generic profiles — `session-start`,
  `session-end`, `ui-click`, `pause`, `resume`, `character-appear`,
  `creature-appear`, `vehicle-approach`, `siren-warning`, `chase-start`,
  `overtake`, `warning`, `peak`, `recovery`, `ambience-night`,
  `ambience-city`. No character or encounter ids in the table.
- A failed play does not consume its throttle window or hold a voice
  (found by a test, fixed, regression-tested).

### 1.4 Audio integration (Step 4)

- `src/audio/AudioRouter.ts` (new): maps bus events
  (`world:session-started/ended`, `world:environment-changed`,
  `world:state-changed`), director events (warning/started/phase,
  resolved generically via the encounter registry's `tags`/`intensity`),
  character lifecycle events (the definition's `audioProfile` key, with
  generic `character-appear` fallback), and UI clicks from `Game`.
  Owns all unsubscribe handles; `dispose()` silences audio.
- `CharacterManager.onLifecycle()` (new emitter only — no FSM changes):
  emits `spawned`/`removed` with the definition's `audioProfile`.
  Removal is silent by router design (no chatter on `removeAll()`).
- Character JSON `audioProfile` values (data only): `shiba` →
  `creature-appear`; `grandma`, `foodpanda` → `vehicle-approach`;
  `ambulance` → `siren-warning`; `night-market-vendor` →
  `character-appear`; template stays `null`.
- `Game` wiring: creates one `AudioManager` + `AudioRouter` (also when
  the character or encounter registry fails to load, so audio degrades
  gracefully), `uiClick` on session start, `uiPause`/`uiResume` on
  pause toggles, router `dispose()` + audio `dispose()` in `destroy()`.
  Session end clears the paused flag before stopping audio, so a
  paused-exit cannot silence the next session.

### 1.5 Performance instrumentation (Step 5)

- `src/core/PerformanceMonitor.ts` (new, pure): rolling 120-frame
  window — FPS, frame-time avg/P95/P99/worst, dropped frames (>50 ms),
  JS heap only when `performance.memory` supplies it (else `null`),
  active character/encounter counts, texture-cache entries (currently
  `null` — see §5). Wired in `Game.onFrame`; exposed as
  `window.__game.performanceSnapshot`; reset per session.

### 1.6 Hardware validation plan (Step 6)

`docs/PHASE-5-BLE-VALIDATION.md`: repeatable procedures H1–H6 (discovery,
live data, disconnect/reconnect, stale safety, 60-min soak, Pi 5 /
Windows / Linux targets) plus a fill-in run sheet. **None executed** —
no trainer, Pi, or Windows host exists in this environment. Status is
explicitly NOT VERIFIED, never claimed.

### 1.7 Electron packaging (Step 7)

- `npm run build` passes (tsc + vite + electron tsc); `dist/` contains
  the bundle + `dist/assets/{characters,environments}` PNGs;
  `dist-electron/main/` contains `index.js`, `preload.js`,
  `ble-manager.js`, `ipc-handlers.js`. No audio asset is needed at
  runtime (synthesised tones), so nothing was added to the package for
  audio. The `electron-builder.yml` `assets/**` glob still points at a
  non-existent top-level `assets/` directory — harmless (builder
  tolerates it) and left as-is.
- **Fix applied and validated:** `electron` was in `dependencies`;
  electron-builder refuses that ("Package electron is only allowed in
  devDependencies"). Moved to `devDependencies` (`package.json`).
  The builder then progressed past the config check to the native-module
  rebuild stage.
- **Packaged build: BLOCKED (environment).** `npx electron-builder
  --linux --x64 --dir` stalls indefinitely in the remote rebuild of
  `@abandonware/noble`: the remote-rebuild process sat at 0 CPU for
  8+ minutes with no `release/` output, and no compiled `.node` binding
  exists anywhere under `node_modules/@abandonware/` (the `postinstall`
  rebuild is swallowed by `|| true`). A local rebuild was also tried
  (`npx electron-rebuild -f -w @abandonware/noble`, 100 s timeout): it
  stalled at "- Searching dependency tree" and produced no `.node`
  file. The native-module rebuild is therefore blocked in this
  environment (network-bound step, no progress). No packaged app was
  produced, and no Pi/Windows build was attempted. **Do not claim a
  packaged build exists.** The `electron` → devDependencies move above
  is still a genuine fix (the builder rejected the old layout before
  reaching the rebuild stage), and it was kept.

### 1.8 UI cleanup (Step 8)

- Menu subtitle: `Phase 1：持續運作的騎乘世界（模擬模式，無需訓練台）`
  → `動態遭遇的夜騎世界（模擬模式，無需訓練台）` — no phase numbers.
- Menu mute toggle button added (`音效：開/關`, wired to
  `AudioManager.toggleMute()` via `Game`). Verified in Electron.

## 2. Tests (Step 4 of the plan — 34 new, 198 total)

**198/198 unit tests pass** (164 pre-existing + 34 new). `tsc` clean for
both configs; production build succeeds.

| File | Coverage |
|---|---|
| `src/tests/ble-lifecycle.test.ts` (9) | Fake bridge with subscription counting: exactly 3 subscriptions, destroy unsubscribes all + idempotent; destroyed adapter ignores late data; two adapters independent; 10× connect/disconnect cycles (one live subscription set, sim fallback each time); 5× `resetSession()` leaves BLE untouched; stale fallback + `stale` state; scan guard (concurrent → `already-scanning`, 1 bridge scan; scan-while-connected returns device); `disconnectBle` with a silent bridge; duplicate samples counted, values idempotent |
| `src/tests/audio-manager.test.ts` (11) | Bundled profile JSON validates clean, all 16 profiles known, no profile id names a character; validator rejects bad data; play + throttle; unknown profile = recorded no-op; voice limit (low priority refused, high priority evicts); ambience start/replace/no-duplicate; stopAll + pause/resume suppression; mute/volume persistence + clamping; backend failure degrades silently and the next play works (regression fix: failed play must not consume throttle/voice); NullBackend; dispose idempotent + play-after-dispose no-op |
| `src/tests/audio-integration.test.ts` (7) | Router: session start/end + ambience; env switch + unknown-env fallback; pause/resume via `state-changed`; siren vs generic warning, chase-start + unknown-encounter safety, PEAK/RECOVERY; character spawn profile / fallback / silent removal; dispose unsubscribes everything (idempotent); real `CharacterManager` emits `spawned`/`removed` with the definition `audioProfile` and unsubscribe works |
| `src/tests/performance-monitor.test.ts` (7) | Empty monitor = zeros + null heap; steady 16.7 ms frames → ~60 fps; P95/P99 tail + dropped-frame counting; invalid frame times ignored; heap only when supplied, throwing provider → null; counts + reset; rolling window keeps newest 120 |

Failures found while writing the tests (all fixed, not waived):
`FitnessDataAdapter.destroy()` left the source as `ble` (a destroyed
adapter reported a live BLE snapshot) — destroy now falls back to `sim`;
`AudioManager.play()` consumed its throttle window and held a voice
when the backend threw — a failed play now releases both.

## 3. Electron runtime verification

Driver: `scripts/phase5-verify.mjs` (Phase 4 journey + Phase 5 checks);
log: `docs/phase-5-runtime-log.json`. Production build under `xvfb-run`,
CDP, `?chardev=1`. **0 console errors, 0 exceptions, 0 check failures.**

Phase 5 checks that passed live: menu subtitle has no phase number and
describes the game; mute button present; `bleBridge.onData` returns an
unsubscribe function and calling it twice does not throw; audio backend
is `web-audio` in Electron with 0 errors at session start; ambience
`ambience-night` starts on session start; audio pauses while the world
is paused (ambience stays current) and resumes after; ambience unchanged
across the shiba→bear env switch; **no ambience and not paused after
session end** (incl. the mid-encounter HUD exit and the paused Esc exit);
perf snapshot has samples, finite ordered P95/P99, and a reported heap;
mute toggle flips `muted` true then false. The full Phase 4 journey
(3 sessions, encounters, warning, recovery, double-click guard) passed
unchanged. Screenshots: `docs/phase-5-s1-running.png`,
`docs/phase-5-s1-shiba-encounter.png`, `docs/phase-5-s1-multi-encounter.png`,
`docs/phase-5-menu-after-s1.png`, `docs/phase-5-s2-ambulance-warning.png`,
`docs/phase-5-s2-ambulance-encounter.png`, `docs/phase-5-s3-running.png`,
`docs/phase-5-s3-grandma-recovery.png`.

Note: the first run of the new script wrote its log to the Phase 4
filename (a stale string in the copied script tail); the Phase 4 log was
restored from a backup taken before the run, the new output was copied
to `phase-5-runtime-log.json`, and the script was fixed to write the
Phase 5 filename.

## 4. Performance (see `docs/PHASE-5-PERFORMANCE-REPORT.md`)

- FPS **1.82** (rAF 5 s and the in-product monitor agree), frame-time
  avg 96.2 ms, P95/P99/worst **100 ms — saturated at the 100 ms
  `MAX_DELTA_SEC` clamp**, heap 10 MB → 10 MB across the sessions.
- All measured under Xvfb + SwiftShader software rendering on a shared
  1.5-CPU VM. **60 FPS is NOT VERIFIED** on any hardware; the numbers
  describe the test environment, not the game.

## 5. Known limitations / follow-ups

- `textureCacheEntries` is `null` in Electron: `PIXI.Assets.cache.size`
  is not exposed as a plain number in this Pixi 8 build. The monitor
  reports `null` rather than guessing; a probe fix is a small follow-up.
- No auto-reconnect for BLE (deliberate; user rescans from the menu).
- No recorded audio assets exist; all sound is synthesised. Sound
  quality was not judged — that is a human decision for later, using
  the drop-in list in `docs/PHASE-5-AUDIO-SPEC.md`.
- Packaged build blocked by the noble native rebuild (see §1.7); Pi 5
  and Windows packaging NOT VERIFIED; real BLE trainer NOT VERIFIED.
- `BleManager.scan()` still hard-codes the ThinkRider/XXPRO name match
  alongside the generic FTMS service match (pre-existing).

## 6. Files changed

Source: `src/fitness/BleBridge.ts`, `src/fitness/FitnessDataAdapter.ts`,
`src/main/preload.ts`, `src/main/ble-manager.ts`,
`src/main/ipc-handlers.ts`, `src/audio/AudioManager.ts` (new),
`src/audio/audio-profiles.ts` (new), `src/audio/AudioRouter.ts` (new),
`src/audio/README.md` (rewrite), `src/config/audio/audio-profiles.json`
(new), `src/config/characters/{shiba,grandma,foodpanda,ambulance,
night-market-vendor}.json` (`audioProfile` values),
`src/characters/CharacterManager.ts` (lifecycle emitter),
`src/core/Game.ts` (audio + perf wiring, mute callback),
`src/core/PerformanceMonitor.ts` (new),
`src/ui/WorldStatusUI.ts` (subtitle + mute button),
`package.json` (`electron` → devDependencies).
Tests: `src/tests/ble-lifecycle.test.ts`, `src/tests/audio-manager.test.ts`,
`src/tests/audio-integration.test.ts`,
`src/tests/performance-monitor.test.ts` (new).
Scripts: `scripts/phase5-verify.mjs` (new).
Docs: `docs/PHASE-5-TECHNICAL-AUDIT.md`,
`docs/PHASE-5-IMPLEMENTATION-PLAN.md`,
`docs/PHASE-5-IMPLEMENTATION-REPORT.md` (this file),
`docs/PHASE-5-AUDIO-SPEC.md`, `docs/PHASE-5-BLE-VALIDATION.md`,
`docs/PHASE-5-PERFORMANCE-REPORT.md`, updated `docs/TESTING.md`.
Verification artefacts: `docs/phase-5-runtime-log.json`,
`docs/phase-5-*.png` (8 screenshots).
