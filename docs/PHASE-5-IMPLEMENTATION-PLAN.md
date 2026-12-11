# Phase 5 — Implementation Plan: Audio, BLE & Hardware Validation

Date: 2026-12-11. Baseline: Phases 1–4 COMPLETE (164/164 tests).
Audit: `docs/PHASE-5-TECHNICAL-AUDIT.md` (findings A1–A4, B1–B3, C1, D1–D2).

## Principles

- Audit first, then implement (this plan follows the audit, no broad
  implementation preceded it).
- No hardcoded character or encounter ids in `AudioManager` or the BLE
  code. Audio is driven by generic event ids + data (`audioProfile`
  keys from character JSON, `tags`/`intensity` from encounter JSON).
- No trainer resistance/grade writes. No change to FTMS parsing.
- No physical trainer is assumed available. Hardware items are reported
  BLOCKED / NOT VERIFIED when they cannot be measured here — never
  claimed.
- Audio failures must never stop the game loop: every audio call is
  guarded, the backend is swappable, and missing assets/context degrade
  to silence.
- 60 FPS is not claimed without real-GPU evidence; software-rendering
  numbers are labelled as such.

## Step 1 — Audit + plan (done)

Deliverables: `docs/PHASE-5-TECHNICAL-AUDIT.md` (this plan's companion),
this file.

## Step 2 — BLE lifecycle

Files: `src/fitness/BleBridge.ts`, `src/main/preload.ts`,
`src/fitness/FitnessDataAdapter.ts`, `src/main/ble-manager.ts`,
`src/main/ipc-handlers.ts`, tests in `src/tests/ble-lifecycle.test.ts`.

1. `BleBridgeAPI`: `onData/onConnect/onDisconnect` return
   `() => void` (unsubscribe). Real bridge (preload): keep the exact
   handler reference, `ipcRenderer.removeListener(channel, handler)` on
   unsubscribe; idempotent. Mock bridge: return a noop unsubscribe.
   Backwards-compatible in the only sense that matters: all callers are
   in this repo and are updated together.
2. `FitnessDataAdapter`: new optional constructor option
   `bridge?: BleBridgeAPI` (default: module `BleBridge`). Store the three
   unsubscribe functions; `destroy()` calls each once, is idempotent,
   and sets `destroyed` so late bridge callbacks are ignored (existing
   guard kept). Add a scan guard: `scanBle()` returns
   `{ok:false, error:'already-scanning'}` while a scan is in flight and
   `{ok:true, name}` immediately when already connected; clear the flag
   on settle. Expose `bleConnectionState` (`disconnected | connected |
   stale`) derived from existing source/stale state — no new state
   machine, no auto-reconnect (rescanning needs a user gesture; document
   it). Duplicate-callback prevention is structural: one subscription
   per adapter, removed on destroy; a fake bridge in tests proves a
   destroyed adapter receives nothing and two adapters do not cross-fire.
3. `BleManager.scan()`: replace `noble.on` with `once` + explicit
   `removeListener` on every exit path (timeout, discover, error);
   reject a second concurrent scan; `disconnect()` removes the
   peripheral `disconnect` listener and clears `controlChar`.
4. `registerIpcHandlers`: module-level guard so a second call is a
   no-op instead of an `ipcMain.handle` duplicate-handler throw.
5. Tests (`ble-lifecycle.test.ts`, fake bridge with subscribe/unsubscribe
   counting): subscribe returns a working unsubscribe; adapter destroy
   unsubscribes all three and ignores late data; two adapters are
   independent (destroying one does not silence the other); repeated
   connect/disconnect cycles (10×) leave exactly one live subscription
   and correct sim fallback each time; repeated session `resetSession()`
   does not touch BLE; stale data still falls back to sim; scan guard
   (concurrent scans, scan-while-connected).

## Step 3 — Audio engine

Files: `src/audio/AudioManager.ts` (new), `src/audio/audio-profiles.ts`
(new, data table), `src/audio/README.md` (rewrite),
`src/config/audio/audio-profiles.json` (new, the editable profile table),
tests in `src/tests/audio-manager.test.ts`.

- `AudioManager` is backend-injected:
  `AudioBackend` interface (`playTone`, `startLoop`, `stopLoop`,
  `setMasterVolume`, `suspend`, `resume`, `dispose`, `available`).
  `WebAudioBackend` — one shared `AudioContext`, master + sfx + ambience
  gain buses, autoplay unlock on first pointerdown/keydown (v2 pattern),
  tones built from profile data (oscillator type, freq sweep, duration,
  gain, attack). `NullBackend` — every method a noop; used when
  `AudioContext` is unavailable, construction throws, or assets are
  missing. The manager never throws from `play*`/`stop*`: backend errors
  are caught, counted (`errorCount`, exposed for diagnostics), and the
  manager falls back to the null backend.
- Profiles are data, not code: `audio-profiles.json` lists one profile
  per generic event id — `session-start`, `session-end`, `ui-click`,
  `pause`, `resume`, `character-appear`, `creature-appear`,
  `vehicle-approach`, `siren-warning`, `chase-start`, `overtake`,
  `warning`, `peak`, `recovery`, `ambience-night`, `ambience-city` —
  each with `category` (ambience | appearance | chase | overtake |
  warning | peak | recovery | ui), `priority` (1–5), `throttleMs`,
  `maxConcurrent`, `loop` (ambience only), `fadeSec`, and tone
  parameters. The TS module validates the JSON at load (unknown profile
  id → `play()` is a recorded no-op, never an exception) and ships the
  same table as a TS fallback so a missing/broken JSON cannot break the
  game. No character or encounter ids appear in the table.
- `AudioManager` API: `play(eventId, opts?)`, `playAmbience(profileId)`,
  `stopAmbience(fadeSec?)`, `stopAll()`, `pause()`/`resume()`,
  `setMasterVolume`, `setMuted`/`toggleMute` (persisted to localStorage,
  v2 key versioned), `dispose()`, diagnostics (`activeVoices`,
  `currentAmbience`, `muted`, `errorCount`, `backendKind`).
  Priority: when `activeVoices >= maxConcurrent`, a new voice only
  starts if its priority exceeds the lowest active voice (which is
  stopped); same-event throttling per profile `throttleMs` prevents
  duplicated playback; `play()` after `dispose()` is a no-op.
- No recorded audio assets are added (none exist; v2 spec lists them as
  future work). The audio spec doc records exactly which recorded files
  would replace which synthesised profiles, so a later asset drop-in is
  a data change, not a code change.

## Step 4 — Audio integration

Files: `src/audio/AudioRouter.ts` (new), `src/characters/CharacterManager.ts`
(lifecycle emitter only), `src/core/Game.ts`, `src/core/EventBus.ts`
(new event names), `src/config/characters/*.json` (`audioProfile` values),
tests in `src/tests/audio-integration.test.ts`.

- `EventBus`: add `world:paused` / `world:resumed`? — No: reuse the
  existing `world:state-changed` (`from`/`to`) so no new bus surface is
  needed. Router keys pause/resume off `to === 'PAUSED'` / `'RUNNING'`.
- `CharacterManager.onLifecycle(listener): unsubscribe` — emits
  `{type:'spawned'|'removed', instanceId, definitionId, audioProfile}`
  where `audioProfile` is read from the (frozen) definition. No FSM
  changes; the emitter fires after a successful spawn and after removal.
- `AudioRouter` (owns no audio synthesis; it only maps events → manager
  calls, and owns all unsubscribe handles):
  - `world:session-started` → `session-start` + ambience for the
    session environment; `world:session-ended` → `session-end` +
    `stopAll()`.
  - `world:environment-changed` → crossfade ambience (stop old with
    fade, start new; unknown environment → default `ambience-night`).
  - `world:state-changed` → PAUSED: `pause()` (ambience fades out,
    one-shots suppressed while paused); RUNNING from PAUSED: `resume()`.
  - Director `encounter:warning` → `warning` (or `siren-warning` when
    the resolved definition's tags include `warning` and peak ≥ 4 —
    resolved generically from the registry, not by id);
    `encounter:started` → `chase-start`, plus `overtake` when tags
    include `overtake`; `encounter:phase` PEAK → `peak` (throttled);
    RECOVERY → `recovery`; `encounter:ended`/`aborted` → stop
    encounter-scoped voices (ambience keeps playing).
  - Character `spawned` → play `definition.audioProfile` if it names a
    known profile, else `character-appear`; `removed` → nothing (no
    per-removal sound; avoids chatter on mass `removeAll()`).
  - UI: menu start / pause / resume / exit clicks → `ui-click`,
    `pause`, `resume` via the existing `Game` call sites (router
    exposes `uiClick()` etc.; Game calls them — no DOM coupling in the
    router).
  - Router `dispose()` unsubscribes bus + director + character listeners
    and calls `manager.stopAll()`; Game calls it in `exitToMenu` (stop
    only) and `destroy()` (full dispose). Invariants tested: no audio
    continues after session stop; pause/resume correct; env switch
    changes ambience exactly once; missing/unknown profile id produces
    no exception and no voice; double `dispose()` safe.
- Character JSON `audioProfile` values (data only): `shiba` →
  `creature-appear`, `grandma` → `vehicle-approach`, `foodpanda` →
  `vehicle-approach`, `ambulance` → `siren-warning`,
  `night-market-vendor` → `character-appear`. Template stays `null`.
  Registry validation already accepts string-or-null; no schema change
  needed beyond the existing description.

## Step 5 — Performance instrumentation

Files: `src/core/PerformanceMonitor.ts` (new), `src/core/Game.ts`
(wiring only), tests in `src/tests/performance-monitor.test.ts`.

- `PerformanceMonitor` (pure, no Pixi/DOM): rolling window (default
  120 frames) of frame times; `recordFrame(nowMs)`; snapshot:
  `fps` (frames / elapsed in window), `frameTimeAvgMs`, `p95Ms`,
  `p99Ms`, `worstMs`, `sampleCount`, `droppedFrames` (dt > 2× median
  budget, counted, not asserted), `heapUsedMB` (from an injected
  `performance.memory`-style provider; `null` when unavailable),
  `activeCharacters`, `activeEncounters` (set by Game each frame from
  existing getters), `textureCacheEntries` (set by Game from
  `PIXI.Assets.cache.size` when available, else `null`).
  `reset()` per session. No allocation per frame beyond the ring buffer.
- `Game` wires it in `onFrame` (already has dt/nowMs) and exposes
  `performanceSnapshot()` + `window.__game.performance` for the verify
  script / dev tools. HUD does not gain a perf overlay (player-facing
  noise); the data is for diagnostics and the Phase 5 report.
- The verify script reports FPS + P95/P99 + heap with the rendering
  environment labelled (Xvfb/SwiftShader vs real GPU). No 60 FPS claim
  is made from this environment.

## Step 6 — Hardware validation plan

Deliverable: `docs/PHASE-5-BLE-VALIDATION.md` (procedures, not claims).
Repeatable procedures for a real FTMS trainer (power, cadence, speed,
HR when supported, disconnect/reconnect, long-duration soak, Electron
on target hardware), with device-model / environment recording sheets.
Executed here only as far as this environment allows: unit tests with a
fake bridge + the `no-ble` mock path in Electron. Everything needing a
trainer, a Pi 5, or a Windows machine is recorded **BLOCKED /
NOT VERIFIED** with the exact blocker (no trainer in this VM; no Pi;
no Windows host).

## Step 7 — Electron packaging

- Audit `npm run build` (tsc + vite + electron tsc) and the produced
  `dist/` + `dist-electron/` layout; confirm `dist/assets/` contains the
  PNG assets and that no audio asset is required at runtime (synthesised
  tones need no files). Note the `electron-builder.yml` `assets/**`
  glob points at a non-existent top-level `assets/` dir.
- Only implement packaging changes validatable here. A full
  `electron-builder` run for arm64/Windows cannot be validated on this
  x64 Linux VM and is not claimed. If a `--dir` Linux x64 unpacked build
  succeeds here, record it; if it fails for environment reasons
  (network/download), record the failure, do not work around it with
  unverified config changes.

## Step 8 — UI cleanup

- `WorldStatusUI` menu subtitle → `動態遭遇的夜騎世界（模擬模式，無需訓練台）`
  (no phase numbers). Add a mute toggle button in the menu
  (`onToggleMute` callback → `Game` → `AudioManager.toggleMute()`),
  label reflects state. No other player-facing copy changes.

## Acceptance checklist

- [ ] BLE listener lifecycle safe + tested (fake bridge, destroy,
      repeated connect/disconnect, repeated sessions, stale, fallback,
      no duplicates).
- [ ] AudioManager implemented + integrated (router, env/director/
      character/UI mappings); cleanup + pause/resume verified in tests
      and in Electron.
- [ ] Performance instrumentation available + reported with its
      environment label.
- [ ] Electron runtime regression passes (Phase 4 journey + audio/pause/
      env-switch checks, 0 console errors).
- [ ] Packaging verified where supported; Pi/Win/hardware explicitly
      NOT VERIFIED.
- [ ] Docs: `PHASE-5-IMPLEMENTATION-REPORT.md`, `PHASE-5-AUDIO-SPEC.md`,
      `PHASE-5-BLE-VALIDATION.md`, `PHASE-5-PERFORMANCE-REPORT.md`,
      updated `TESTING.md`. Status reported honestly
      (COMPLETE / PARTIAL / BLOCKED per item).
