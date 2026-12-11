# Cycling Chase Game v3 — Architecture (Phase 1)

- **Date:** 2026-12-11 (Phase 1)
- **Stack:** Electron 32 · PixiJS 8.23 · TypeScript 5.9 (strict) · Vite 6 · Node 24 (tests)
- **Style:** modern cinematic only. Retro 16-bit / CRT is CUT (ADR 0001 D4) — no retro code, assets, or branches exist in v3.

## 1. Module map

```
src/
  core/        Game.ts          app lifecycle, Pixi bootstrap, screen flow, keyboard, shutdown
               GameLoop.ts      single frame loop, delta clamp 100 ms, pause/resume re-base
               GameState.ts     workout plans (v2), 1 s session tick, speed model
               EventBus.ts      typed pub/sub (Phase 1 events only)
  world/       WorldManager.ts  world state machine + per-frame update + env switching
               WorldState.ts    IDLE/INITIALIZING/RUNNING/PAUSED/STOPPING/STOPPED + transitions
               WorldContext.ts  shared context type (no character references)
               EnvironmentManager.ts  environment texture load/unload
               EnvironmentConfig.ts   typed view + validator over environments.json
               SceneManager.ts  Pixi layer stack + procedural terrain road
               ParallaxWorld.ts modern 6-layer parallax (L0 sky, L1/L2 tiles, L3 lamps, L6 fore)
               SafePlayArea.ts  viewport geometry (v2 visual-scale)
               terrain-model.ts terrain math (v2, pure)
               visual-config.ts parallax speeds, quality tiers, lighting profiles
  fitness/     FitnessDataAdapter.ts  sim + BLE, stale handling, single source for renderer
               FitnessState.ts  normalised snapshot interface
               FitnessSimulator.ts    deterministic (seeded) + variable sim
               BleBridge.ts     window.bleBridge or mock (no-ble)
  characters/  RiderController.ts  owns the player rider, created once per session
               CharacterActor.ts    actor contract (cruise|sprint only in Phase 1)
               rig/cyclist-rig.ts   modern rider rig + 2-Bone IK (v2, adapted)
               rig/ik-solver.ts     pure 2-Bone IK math (v2)
  camera/      CameraController.ts  intro settle + sprint look-ahead; extension hooks only
  ui/          HUDManager.ts    DOM glassmorphism HUD (text-only updates)
               WorldStatusUI.ts menu + pause overlay (DOM)
  config/environments/environments.json   12 data-driven environment definitions
  renderer/    index.ts (bootstrap, no top-level await), index.html, styles.css
  main/        Electron main: window, FTMS BleManager, IPC, preload
  tests/       node:test unit tests (tsx runner), pure modules only
```

## 2. Data flow (per frame)

```
BLE trainer ──(FTMS 0x1826, main)──▶ ipc ble:data ──▶ BleBridge ──┐
                                                                  ▼
                                              FitnessDataAdapter ──▶ snapshot {power, cadence, hr|null,
                                              (sim default; BLE when     targetPower, speedKmh, isStale,
                                               connected; stale >3 s      source, lastUpdateTimestamp}
                                               → sim fallback)            │
                                                                          ▼
GameLoop (1 handler, dt clamped ≤100 ms) ──▶ WorldManager.update(dt) ──▶ speed = max(1.5, power/25)
                                                                          │  roadDelta = speed·80·dt
                                                                          ├─▶ ParallaxWorld.update (L1/L2/L3/L6)
                                                                          ├─▶ SceneManager.update (road dashes)
                                                                          ├─▶ RiderController.update (crank/wheels/IK)
                                                                          ├─▶ CameraController.update (zoom/offset)
                                                                          └─▶ HUDManager.update (DOM text, changed only)
```

Session timing runs on a separate 1-second accumulator inside `WorldManager.update`
(segment changes, target power) — the same cadence as v2's 1-second training tick.

## 3. State machines

**World:** `IDLE → INITIALIZING → RUNNING ⇄ PAUSED → STOPPING → STOPPED → (IDLE|INITIALIZING)`.
Only the transitions in `WORLD_TRANSITIONS` are legal; `WorldManager.transition`
rejects anything else. Pause freezes simulation (parallax, rider, fitness, session
clock all stop); resume re-bases the loop clock so there is no movement jump.

**Rider visual:** `cruise ⇄ sprint`, switched only on `powerRatio >= 1.15`.
`nervous`/`exhausted` are not activated in Phase 1 (they need threat/fatigue logic
that does not exist yet); the neutral fallback is `cruise`. The rig's `head_danger`
texture is loaded but never shown.

## 4. Key invariants

1. **One loop.** `Game` registers exactly one `GameLoop` handler. Pause/resume
   never creates a second loop or duplicate listeners; `Game.destroy()` removes
   the handler, stops the loop, and destroys the world.
2. **Renderer never touches BLE.** All fitness data flows through
   `FitnessDataAdapter`. No `ble:set-power` IPC is invoked by the Phase 1 renderer.
3. **World knows no characters.** `WorldManager`/`SceneManager` contain no
   hard-coded chaser references (verified by grep in the Phase 1 report).
   The only actor is the player rider, owned by `RiderController`.
4. **Environments are data.** `environments.json` is the single source of truth
   for the 12 environments; `EnvironmentConfig.validateEnvironmentData` rejects
   bad ids, fog values, layer speeds, and missing palettes. Unknown ids fall back
   to `shiba` (v2 behaviour).
5. **No per-frame allocation in the hot path.** Rider rig, parallax layers,
   lamps, road dashes, and sprint lines are all created once; per-frame work is
   numeric updates and `Graphics.clear()`/redraw only when the road key changes.
6. **Stale data is never fresh.** BLE samples older than 3000 ms are marked
   stale, reported to the HUD, and replaced by simulation. The fallback never
   replays the stale power value.
7. **Delta clamp.** Frame deltas are clamped to 100 ms. Consequence (observed):
   at very low frame rates the world runs slower than real time instead of
   jumping — this is by design, not a bug.

## 5. What is deliberately NOT here (extension points only)

- `CameraExtensionHooks` (`src/camera/CameraController.ts`) — encounter focus /
  threat push-in / special zoom (Phase 6). Type only; never invoked in Phase 1.
- `GameEventMap` (`src/core/EventBus.ts`) — Phase 1 events only; encounter /
  difficulty events are added by later phases.
- `CharacterDefinition` JSON + `CharacterRegistry` — Phase 2.
- Encounter Director, difficulty controller, VFX system, audio manager,
  terrain minimap, workout ERG writes — all deferred; no placeholder
  implementations exist.

## 6. Build / entry points

- Web dev: `npm run dev:web` (Vite, port 5173; root `src/renderer`, `server.fs.allow`
  covers `src/core|world|…` imports outside the root).
- Web prod: `npm run build:web` → `dist/` (assets copied from `public/`).
- Electron: `npm run build` → `dist/` + `dist-electron/main/` (package.json `main`
  is `dist-electron/main/index.js`; `tsconfig.electron.json` uses `rootDir: "src"`).
- Tests: `npm test` (`tsx --test src/tests/*.test.ts`).
