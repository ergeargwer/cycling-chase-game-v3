# Phase 4 — Implementation Report: Gameplay Integration & Runtime Hardening

Date: 2026-12-11. Status: **COMPLETE**.
Baseline: Phase 3 COMPLETE (143/143 tests). Plan: `docs/PHASE-4-IMPLEMENTATION-PLAN.md`.
Audit: `docs/PHASE-4-TECHNICAL-AUDIT.md` (defects D1–D8).

## 1. What was done

### 1.1 Audit + plan (Steps 1–2)

Full runtime audit of `src/core`, `src/world`, `src/characters` (incl.
`rig/`), `src/encounter`, `src/fitness`, `src/ui`, `src/camera`,
`src/renderer`: lifecycles, texture/resource ownership, environment
switching, session init/shutdown. Eight confirmed defects (D1–D8),
documented with the exact code path for each; the two deferred risks
from Phase 3 were verified independently rather than assumed:

- **(A) Character texture lifecycle — CONFIRMED, not just potential.**
  The same bug class as the environment bug exists in three places, and
  the respawn-after-unload case fires on ordinary play (no shared file
  between characters needed): `pixiTextureLoader` returned cached
  textures without a destroyed check; the rider bundle loader had the
  identical hole plus no partial-load rollback; `CharacterFactory`
  refcounted per definition id while Pixi dedups by src. The
  shared-src-across-definitions sub-case cannot fire today (verified:
  every definition's assets live under its own
  `assets/characters/modern/<id>/` directory) — but the per-src
  refcounting now covers it for future data-driven characters anyway.
- **(B) WorldManager.stop() lifecycle — CONFIRMED.** Textures were
  unloaded before the display objects referencing them were destroyed,
  and `stop()` removed no characters at all (cleanup depended entirely
  on the Game caller).

### 1.2 Fixes (Step 3)

| Defect | Fix | Files |
|---|---|---|
| D1 — loop stays paused after paused exit; next session frozen; pause overlay never showed | World pause no longer pauses the GameLoop (world PAUSED already freezes sim/parallax; `onFrame` gates characters/encounters on RUNNING). `loop.resume()` defensively in `enterWorld`/`exitToMenu`. GameLoop pause API kept. | `src/core/Game.ts` |
| D2 — stop() order + no character cleanup | `stop()` order is now: `beforeStop` hook (director stop + character removeAll, wired by Game, idempotent) → rider dispose → `scene.clear()` → environment dispose → camera reset. `SceneManager.buildRoad` destroys previous road Graphics; `clear()` destroys them and leaves fresh instances so later resizes/redraws stay safe. | `src/world/WorldManager.ts`, `src/world/SceneManager.ts`, `src/core/Game.ts` |
| D3 — character/rider texture lifecycle | Cached textures re-validated (`!destroyed && source && !source.destroyed`, stale entry dropped + reload) in `pixiTextureLoader` and `loadModernPartBundle`; partial-load rollback in both the factory (`createActor`) and the rider loader; factory refcounting is now per **src file** with an injectable asset backend (mirrors EnvironmentManager). | `src/characters/CharacterFactory.ts`, `src/characters/rig/cyclist-rig.ts` |
| D4 — director.start() orphaned live coordinator | `start()` ends any live coordinator first (fire-and-forget; the coordinator's late-spawn guard removes strays) and resets last-encounter fields; `stop()` also resets phase/session/recovery bookkeeping. | `src/encounter/EncounterDirector.ts` |
| D5 — re-entrant transitions | Busy flags in Game (`enteringWorld`/`exitingToMenu`, cleared on all paths incl. failure) and WorldManager (`switching`; concurrent switch returns false). | `src/core/Game.ts`, `src/world/WorldManager.ts` |
| D6 — rider-failure half-built world | On rider failure, `scene.clear()` + `environmentManager.dispose()` before STOPPING → STOPPED. | `src/world/WorldManager.ts` |
| D7 — shared fitness destroyed by non-owner | `ownsFitness` flag; WorldManager destroys the adapter only when it built it. BleBridge listener leak documented as a known limitation (preload API has no unsubscribe; one adapter exists in production). | `src/world/WorldManager.ts` |
| D8 — CyclistRig.destroy() not idempotent | Destroyed guard. | `src/characters/rig/cyclist-rig.ts` |
| — | `FitnessDataAdapter.resetSession()` (sim accumulator + tick count + stale flags; BLE untouched) called from `WorldManager.start()`. Required a real fix in `FitnessSimulator.reset()`: it reset only the tick count, leaving the PRNG mid-stream, so a reset session did not reproduce the same sample sequence — `reset()` now recreates the PRNG from the seed. | `src/fitness/FitnessDataAdapter.ts`, `src/fitness/FitnessSimulator.ts` |
| — | `Game.init()` double-init guard (second call returns early; no second loop handler / listeners). | `src/core/Game.ts` |
| — | Session summary + event history (minimal, Step 6): Game records director events into a per-session log (reset on start, exposed as `sessionEventLog` for diagnostics) and the menu shows a one-line summary after exit (`上次騎乘 MM:SS · 遭遇 N 次（結束 M 次）· 難度 D level`). | `src/core/Game.ts`, `src/ui/WorldStatusUI.ts` |

Deliberately unchanged: CharacterManager, InteractionCoordinator,
EncounterScheduler, AdaptiveDifficulty, EnvironmentManager, GameLoop,
ParallaxWorld, both chaser actors — audit verdict was sound. No new
character roster, no new encounter definitions, no BLE resistance
control, no generic resource-management framework.

### 1.3 Session lifecycle (Step 3) — verified behaviour

```
MENU -> INITIALIZING -> RUNNING <-> PAUSED -> STOPPING -> STOPPED -> MENU
```

- Start resets GameState, world elapsed, fitness session, difficulty,
  scheduler, director (incl. last-encounter), camera; no character or
  encounter survives (unit + Electron: `activeCount == 0` and
  `gameLayer` children `== 0` after every stop).
- Pause/resume repeatable; pause overlay now actually appears; HUD
  keeps updating with frozen values; elapsed frozen while paused, no
  jump on resume.
- Stop works during CALM, active encounter, ANTICIPATION, RECOVERY,
  and mid-environment-switch.
- Restart / return-to-menu-then-start is identical to a fresh start.
- Init failure (rider load fails) leaves a clean STOPPED state with
  the environment disposed and the scene cleared; a later start
  succeeds (unit test).

## 2. Tests (Step 4)

- **164/164 unit tests pass** (143 pre-existing + 21 new Phase 4
  tests). `tsc` clean for both configs; production build succeeds.
- New `src/tests/resource-lifecycle.test.ts` (8): fake Assets backend
  reproducing Pixi 8.23 cache semantics driving the real factory and
  loader — live-cache reuse; respawn after unload returns a live
  texture, never the destroyed one; destroyed-source treated as stale;
  two definitions sharing one src (releasing one must not unload);
  partial-load rollback; actor destroy never unloads shared textures;
  50× spawn/remove leak-free; failed actor init leaves nothing.
- New `src/tests/session-lifecycle.test.ts` (13): director restart
  with a live encounter (no orphans); stop during ANTICIPATION /
  RECOVERY / active two-character encounter; 5 start/stop cycles;
  fitness `resetSession()` determinism; WorldManager stop ordering
  (beforeStop → rider dispose → scene clear → env unload, asserted via
  an order log); repeated start/stop; stop during PAUSED; rider-failure
  cleanup; concurrent env switches (exactly one wins); elapsed frozen
  while paused; `destroy()` does not destroy shared fitness.
- Failures found while writing the tests (all fixed, not waived):
  `FitnessSimulator.reset()` did not reset the PRNG (see §1.2);
  director tests needed a flush after async spawns resolve (test-only
  timing, not a product defect).

## 3. Electron runtime verification (Step 5)

Driver: `scripts/phase4-verify.mjs`; log: `docs/phase-4-runtime-log.json`.
Production build under `xvfb-run`, CDP, `?chardev=1`.

Journey completed with **0 console errors, 0 exceptions, 0 check
failures** (exit code 0):

1. Session 1: menu → RUNNING; shiba encounter (CHASE → completed,
   0 active); Space pause (PAUSED, overlay visible, loop NOT paused,
   elapsed frozen) → resume (elapsed advances); env shiba → bear;
   two-character encounter (shiba + foodpanda both active, screenshot)
   → stop **mid-encounter via the HUD 結束 button** → STOPPED,
   0 active, game layer empty, menu visible, HUD hidden, summary
   `上次騎乘 00:07 · 遭遇 2 次（結束 1 次）· 難度 D2`.
2. Session 2: fresh start (CALM/D2, 0 characters); env foodpanda;
   ambulance warning (ANTICIPATION, 0 characters during the lead) →
   spawn → completed; pause → **Esc exit-to-menu while PAUSED** →
   STOPPED, 0 active, loop not paused.
3. Session 3 (the D1 proof): start after the paused exit — **live,
   not frozen**: elapsed 0.1 → 1.3 over 6 s real time, parallax
   L1 −9.4 → −68.0 px, L2 −23.6 → −169.9 px; FPS measured (see §5);
   grandma chase → completed; grandma recovery → completed; HUD exit
   → clean stop, summary updated.
4. Double-click on 進入世界: single RUNNING session, menu hidden;
   exit clean.

Screenshots: `docs/phase-4-s1-running.png`,
`docs/phase-4-s1-shiba-encounter.png`,
`docs/phase-4-s1-multi-encounter.png`,
`docs/phase-4-s2-ambulance-warning.png`,
`docs/phase-4-s2-ambulance-encounter.png`,
`docs/phase-4-s3-running.png`,
`docs/phase-4-s3-grandma-recovery.png`,
`docs/phase-4-menu-after-s1.png`. Visually checked: shiba +
foodpanda + rider render with the HUD pill
`遭遇：柴犬與外送員夾擊 · CHASE`; grandma trike renders in the
grandma (lantern) environment; the menu shows the session summary.

## 4. Gameplay experience review (Step 6)

Existing functionality (verified in this phase): HUD encounter pill
(warning / active encounter + phase / recovery + difficulty D-level);
pause overlay; menu session summary + in-memory per-session event log;
environment switching incl. during encounters (compatible continues,
incompatible aborts); adaptive difficulty D1–D5 with degraded-data
fallback to D2; five encounter definitions; 50× spawn/remove
stability.

Proposals — **not implemented** in this phase, for a later decision:

- **Audio: none exists.** `src/audio` is a README only. GDD scope is
  an AudioManager + priority manager (Web Audio placeholder tones for
  8 events in v2; per-character sounds in v3). No audio was added here;
  encounters are currently silent apart from the HUD pill.
- Encounter visual feedback beyond the HUD pill (spawn flash,
  screen-edge threat indicator, encounter progress/countdown in HUD).
- Camera focus / threat push-in on encounter spawn — the Phase 6
  extension seam (`CameraExtensionHooks`) exists and is unused.
- Pacing tuning: scheduler gap ranges, recovery-encounter chance
  (currently 0.6), warning lead times — no data yet to tune against.
- Session summary persistence across app restarts (currently
  in-memory only; lost on reload) and richer stats (distance, average
  power, encounters per session).
- Cosmetic observations: the rider can be partly occluded by large
  characters (grandma trike overlap, see recovery screenshot); the
  menu subtitle still says "Phase 1" (stale copy); the dev panel
  overlaps the world in `?chardev=1` mode (dev-only, expected).

## 5. Performance / hardware readiness (Step 7)

Measured in the Electron run (same run as §3):

- FPS: **1.82 over 5 s real time** while RUNNING in session 3.
- JS heap: **10 MB before sessions → 10 MB after** three sessions
  plus a double-click session (no growth observed).
- `gameLayer` children: 0 after every stop; active characters: 0
  after every stop; 0 unhandled rendering exceptions across the run.

What these numbers do and do not mean:

- The FPS figure measures **Xvfb software rendering (SwiftShader) on
  a shared 1.5-CPU VM** — the test environment, not the game on real
  hardware. **60 FPS is NOT VERIFIED** and no such claim is made.
- Heap stability across repeated sessions is evidence for the
  lifecycle work (no per-session accumulation in the measured window),
  not a long-session soak test — no multi-hour run was performed.
- **Real GPU, Raspberry Pi 5, Windows packaging: NOT VERIFIED.**
- **BLE hardware: NOT VERIFIED.** No trainer was connected; BLE paths
  were exercised only via injected samples in unit tests and the
  `no-ble` mock path. **No BLE resistance control was introduced.**

## 6. Known limitations / follow-ups

- `FitnessDataAdapter.destroy()` only sets a flag; the three
  `BleBridge` listener registrations in its constructor can never be
  removed (the preload bridge API exposes no unsubscribe). One
  adapter exists in production, so this is latent, not live. Fixing it
  needs a preload API change.
- Creature slice textures (`sliceSheet`) are per-actor Texture objects
  sharing the sheet source and are not destroyed in `actor.destroy()`.
  They are not in the Assets cache and become unreferenced when the
  sprite is destroyed, so they are GC-eligible — a small transient
  allocation per spawn, not a GPU leak. Left as is; revisit if spawn
  churn grows (see `docs/RESOURCE-LIFECYCLE.md`).
- `endEncounter()` still fires `coordinator.end()` without awaiting
  it, so a recovery encounter can begin spawning while the previous
  encounter's async removal is in flight. Safe now because the
  factory/loader re-validate destroyed textures on cache hit (D3) and
  the coordinator's late-spawn guard removes strays — but serialising
  it would be cleaner if the director ever grows a queue.
- `Game.destroy()` during an in-flight `start()` (INITIALIZING) is
  untested; destroy-while-starting is not a user path (bootstrap calls
  `init()` once; the app closes via window close).

## 7. Files changed

Source: `src/core/Game.ts`, `src/world/WorldManager.ts`,
`src/world/SceneManager.ts`, `src/characters/CharacterFactory.ts`,
`src/characters/rig/cyclist-rig.ts`,
`src/encounter/EncounterDirector.ts`,
`src/fitness/FitnessDataAdapter.ts`,
`src/fitness/FitnessSimulator.ts`, `src/ui/WorldStatusUI.ts`.
Tests: `src/tests/resource-lifecycle.test.ts`,
`src/tests/session-lifecycle.test.ts` (new).
Scripts: `scripts/phase4-verify.mjs` (new).
Docs: `docs/PHASE-4-TECHNICAL-AUDIT.md`,
`docs/PHASE-4-IMPLEMENTATION-PLAN.md`,
`docs/PHASE-4-IMPLEMENTATION-REPORT.md` (this file),
`docs/RESOURCE-LIFECYCLE.md` (new), updated `docs/TESTING.md`.
Verification artefacts: `docs/phase-4-runtime-log.json`,
`docs/phase-4-*.png` (8 screenshots).
