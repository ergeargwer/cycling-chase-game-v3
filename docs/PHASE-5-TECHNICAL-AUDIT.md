# Phase 5 — Technical Audit

Date: 2026-12-11. Baseline: Phases 1–4 COMPLETE.
Verified baseline before any Phase 5 change: `npm test` **164/164 pass**,
`tsc --noEmit -p tsconfig.json` clean.
Method: read every source file in `src/audio`, `src/core`, `src/world`,
`src/characters`, `src/encounter`, `src/fitness`, `src/ui`, `src/main`,
`src/renderer`; grepped all `destroy`/`dispose`/`unload`/`setTimeout`/
`setInterval`/listener sites; checked `public/assets`, `electron-builder.yml`,
`package.json`, `vite.config.ts`, and the v2 audio source in the read-only
audit copy (`~/workspace/cycling-chase-game-v2-audit`, never modified).
Severity: **C** = confirmed defect, **P** = potential risk, **OK** = sound.

## 1. Audio — does not exist

- `src/audio/` contains only `README.md`. No `AudioManager.ts`, no
  `AudioPriorityManager.ts`, no audio assets anywhere in the repo:
  `find` for `*.mp3|*.wav|*.ogg` under `public/` and `src/` returns nothing.
  `public/assets/` holds only character/environment PNGs.
- v2 reference (audit copy, read-only): `game/audio/audio-manager.ts` —
  single shared `AudioContext`, autoplay unlock on pointerdown/keydown,
  volume/mute persisted to localStorage, Web Audio placeholder tones for
  8 events (`game_start`, `sprint_enter`, `danger_pulse`, `chaser_attack`,
  `vehicle_warning`, `pause`, `resume`, `game_finish`), per-event throttle.
  No recorded assets exist in v2 either; the asset spec is
  `docs/visual-overhaul/PHASE-4E-AUDIO-ASSET-SPEC.md` (BGM, bike/wind loop,
  sprint whoosh, heartbeat, chaser alert, vehicle horn, UI sfx — all
  *recommended*, none shipped). Phase 5 therefore synthesises tones via
  Web Audio (same approach as v2) and must ship a silent fallback so the
  game never depends on assets that do not exist.
- Character data already has the seam: `CharacterDefinition.audioProfile?:
  string | null`, validated as string-or-null, but **every shipped
  definition sets it to `null`** (`shiba`, `grandma`, `foodpanda`,
  `ambulance`, `night-market-vendor`, template). No code reads it.
- Encounter definitions carry no audio field; they do carry the data an
  audio router can use generically: `type`, `tags` (`warning`, `traffic`,
  `chase`, …), `intensity.base/peak`, `warning.required/leadSec`.
- Event seams that exist and are usable without new character/encounter ids:
  `EventBus` (`world:session-started`, `world:session-ended`,
  `world:environment-changed`, `world:state-changed`,
  `fitness:source-changed`, `fitness:stale`) — `on()` already returns an
  unsubscribe function; `EncounterDirector.onEvent()` returns an
  unsubscribe; `WorldManager` emits session/env/state events.
- Event seams that do **not** exist: `CharacterManager` has no lifecycle
  event emitter (spawn/remove are silent from the outside); `Game` has no
  audio hook; `WorldStatusUI`/`HUDManager` have no mute control.
- Consequence: audio integration needs (a) a data-driven `AudioManager`
  keyed by generic event/profile ids, never character ids; (b) a router
  mapping bus + director events to those ids; (c) a small lifecycle
  emitter on `CharacterManager` so appearance sounds can be driven from
  the definition's `audioProfile` (or a generic fallback), without
  touching any FSM implementation.

## 2. BLE lifecycle — listener leak confirmed, rest sound

- **A1 [C] `BleBridge` listeners cannot be unsubscribed.** `src/main/preload.ts`
  registers `ipcRenderer.on('ble:data'|'ble:connected'|'ble:disconnected', …)`
  and returns `void` from `onData/onConnect/onDisconnect`. The renderer
  interface `BleBridgeAPI` (src/fitness/BleBridge.ts) declares the same
  `void` return. `FitnessDataAdapter` registers three listeners in its
  constructor and `destroy()` only sets a flag — the callbacks stay
  registered for the app lifetime. Latent in production (one adapter
  exists), live the moment a second adapter is created (tests, restart
  paths): every adapter would receive every sample (duplicate updates).
- **A2 [C] `BleBridge` is a module-level singleton bound at import time**
  (`window.bleBridge ?? mockBridge`). There is no injection seam, so the
  adapter cannot be unit-tested against a fake bridge that counts
  subscriptions — the lifecycle fix cannot be proven by tests without one.
- **A3 [P] `BleManager.scan()` (src/main/ble-manager.ts) leaks noble
  listeners.** Each `scan()` adds `noble.on('stateChange', …)` and
  `noble.on('discover', …)` and never removes them; a second scan adds a
  second pair, and the 10 s timeout path leaves them registered. No
  concurrent-scan guard: two overlapping scans can both resolve/connect.
  `disconnect()` does not remove the peripheral's `disconnect` listener.
- **A4 [P] `registerIpcHandlers` (src/main/ipc-handlers.ts) has no
  double-registration guard.** A second call would throw from
  `ipcMain.handle('ble:scan', …)` (duplicate handler). Not a live path
  today (`main/index.ts` calls it once), but the guard is one line.
- **OK — stale/fallback logic.** `FitnessDataAdapter`: stale rule
  (`STALE_AFTER_MS = 3000`), `fitness:stale` emitted once, fallback to
  sim (never the stale value), BLE disconnect → immediate sim fallback,
  HR `null` never invented, samples clamped. `resetSession()` deliberately
  leaves BLE untouched (connected trainer survives a session restart) —
  correct, keep it.
- **OK — no resistance control.** Nothing in the renderer calls
  `BleBridge.setPower`; `BleManager.sendTargetPower` exists in main but is
  only reachable via the `ble:set-power` IPC handler, which the renderer
  never invokes. Phase 5 must not change this. `BleManager._parseBikeData`
  parses FTMS Indoor Bike Data (0x2AD2) flags; HR via 0x2A37. No changes
  to parsing needed.
- **OK — mock fallback.** In a browser `BleBridge` is the `no-ble` mock;
  `scanBle()` resolves `{ok:false, error:'no-ble'}` and the game runs in
  sim. Any new bridge code must keep the mock's shape (unsubscribe = noop).

## 3. Game / world / encounter event lifecycle (audio + perf wiring points)

- `Game` owns one `GameLoop` handler, one `EventBus`, one
  `FitnessDataAdapter`, `WorldManager`, `CharacterManager`,
  `EncounterDirector`; `destroy()` already unsubscribes the director
  listener and destroys director/characters/world/fitness in order.
  `enterWorld`/`exitToMenu` are re-entrancy-guarded (Phase 4 D5);
  `exitToMenu` stops director → `removeAll()` → `world.stop()` →
  `loop.resume()`. Any audio stop must slot into `exitToMenu` *before*
  the menu shows, and into `destroy()`.
- `Game.onFrame` gates character/encounter updates on RUNNING and updates
  the HUD every frame — the natural place to feed a performance monitor
  (frame dt is already available; `nowMs` is passed to loop handlers).
- `GameLoop.step(nowMs)` is deterministic and testable; it exposes
  `ticks`, `isPaused`, `handlerCount`, but no frame-time history.
  `MAX_DELTA_SEC = 0.1` clamp means under slow software rendering sim
  time runs slower than wall time — FPS measured there is not game FPS.
- `WorldManager.pause()/resume()` are world-state transitions only; the
  loop keeps running (Phase 4 D1). Audio pause/resume must therefore key
  off `world:state-changed` (RUNNING ↔ PAUSED), not the loop.
- `EncounterDirector` phases: CALM → ANTICIPATION → ENCOUNTER → CHASE →
  PEAK → RECOVERY; events emitted: `encounter:warning`,
  `encounter:started`, `encounter:phase`, `encounter:ended`,
  `encounter:aborted`, `difficulty:changed`. All carry the encounter id
  and (for started) instance ids — the router can resolve the definition
  from the registry by id (generic lookup, no hardcoded ids) to read
  `tags`/`intensity`/`warning`.
- Timers in the app: only `Game` resize debounce (cleared on destroy),
  `CharacterDevPanel` 500 ms interval (cleared on destroy), BLE scan
  10 s timeout, renderer boot 450 ms removal. Audio must not add an
  unmanaged timer; fades are driven by the Web Audio clock, ambience
  loops by oscillator/gain nodes, throttling by timestamps.

## 4. Performance instrumentation — absent

- No FPS, frame-time, memory, or resource-count instrumentation anywhere
  (`grep fps|performance.memory` finds only animation fps in
  `CreatureCharacterActor` and the `requestAnimationFrame` in `GameLoop`).
  Phase 4 measured FPS (1.82 over 5 s) and heap (10 MB → 10 MB) only
  ad-hoc inside the verify script, via CDP `performance.memory` — not in
  the product.
- What is measurable in-product without a GPU: frame dt distribution
  (avg/P95/P99 over a rolling window), FPS over 1 s windows, JS heap via
  `performance.memory` when present (Chromium/Electron only — must report
  "unavailable" elsewhere, never invent a number), active character /
  encounter counts (already exposed by `CharacterManager.activeCount` and
  `EncounterDirector.diagnostics`), texture count via `PIXI.Assets.cache`
  size (approximation — cache keys include aliases; report as cache
  entries, not GPU textures).
- **Hard constraint:** Xvfb + SwiftShader software rendering on this VM
  measures ~1.5–2 fps. That is the test environment, not the game.
  Phase 5 must report the number with its environment and must not claim
  60 FPS on any hardware it did not measure.

## 5. Electron packaging

- `electron-builder.yml`: appId `com.smartcycling.cyclingchasegame.v3`,
  output `release/`, `files: dist/**, dist-electron/**, assets/**`.
  `assets/**` refers to a top-level `assets/` directory which **does not
  exist** in the repo (only `public/assets/` → copied to `dist/assets/`
  by Vite). Harmless today (electron-builder tolerates a missing glob)
  but misleading; audio assets, if any were added under `public/assets/`,
  would already be packaged via `dist/**`. No audio files exist, so no
  packaging change is needed for audio — verify, don't invent one.
- `package.json` scripts: `build` = `tsc && vite build && tsc -p
  tsconfig.electron.json`; `dist:pi` (linux arm64 AppImage),
  `dist:win` (nsis x64). `postinstall` runs `electron-rebuild -f -w
  @abandonware/noble || true` — noble is the BLE native module; a
  packaged build on a different arch needs the rebuild to have run for
  that target, which cannot be validated on this x64 VM for arm64.
- `src/main/index.ts`: window 1280×760, `contextIsolation: true`,
  `nodeIntegration: false`, preload `dist-electron/main/preload.js`,
  loads Vite dev server or `dist/index.html`. No BLE permission prompt
  handling (noble uses raw HCI on Linux / WinRT on Windows, not Web
  Bluetooth — no `session.setBluetooth…` handler exists or is needed).
  `window-all-closed` disconnects BLE then quits.
- No `sandbox`/`asarmor` flags, no code signing config — out of scope;
  report as-is, do not add signing.

## 6. UI copy

- `src/ui/WorldStatusUI.ts:33`: menu subtitle is
  `Phase 1：持續運作的騎乘世界（模擬模式，無需訓練台）` — stale since
  Phase 2. Only phase-numbered player-facing copy in the app
  (`grep Phase` in `src/` finds this line and the `SMART CYCLING · v3`
  brand only). Fix is a one-line copy change, no phase numbers in the
  replacement.

## 7. Findings summary

| # | Finding | Severity | Phase 5 action |
|---|---|---|---|
| A1 | BleBridge listeners unsubscribable (preload + renderer) | C | Unsubscribe handles in preload + `BleBridgeAPI`; adapter stores + calls them in `destroy()` |
| A2 | No bridge injection seam in FitnessDataAdapter | C | Optional `bridge` constructor option (default: real `BleBridge`); fake bridge in tests |
| A3 | BleManager.scan() leaks noble listeners, no scan guard | P | `once`/removeListener, scan-in-progress guard, peripheral listener cleanup on disconnect |
| A4 | registerIpcHandlers double-registration throws | P | One-line guard |
| B1 | No audio system at all; no audio assets | C | Web-Audio synthesised `AudioManager` + profiles + `NullBackend` silent fallback |
| B2 | CharacterManager has no lifecycle events | C | `onLifecycle` emitter (spawned/removed) with unsubscribe |
| B3 | No performance instrumentation | C | `PerformanceMonitor` (FPS, frame-time avg/P95/P99, heap when available, counts) |
| C1 | Menu subtitle says "Phase 1" | C | Copy fix, no phase numbers |
| D1 | No hardware validation possible here | — | Repeatable BLE/hardware test plan doc; report BLOCKED/NOT VERIFIED, never claim success |
| D2 | Packaging: `assets/**` glob points at a non-existent dir; arm64/Win packaging unvalidated here | P | Audit only; verify `npm run build` + packaged-dir layout where possible; do not claim Pi/Win verification |
