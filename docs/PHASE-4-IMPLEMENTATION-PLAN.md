# Phase 4 — Implementation Plan: Gameplay Integration & Runtime Hardening

Date: 2026-12-11. Based on `docs/PHASE-4-TECHNICAL-AUDIT.md` (Step 1).
Baseline: 143/143 unit tests pass; Phase 3 COMPLETE.

## 1. Ownership strategy (minimal, no new framework)

One rule, applied everywhere: **destroy display objects before unloading
the textures they reference; never destroy a shared-cache texture while
any live object may reference it; cleanup runs in dependency order and is
idempotent.**

- Textures live in `PIXI.Assets` and are owned by their loader
  (EnvironmentManager / CharacterFactory / rider bundle loader). Actors
  and worlds hold references only, and destroy only their own display
  objects.
- Cache hits are never trusted blindly: a cached texture is reused only
  if `!destroyed && source && !source.destroyed`; a stale entry is
  dropped and the texture reloaded.
- Refcounting is per **src file** (Pixi dedups by src), not per alias or
  per definition id.
- Teardown order for a session, enforced in code rather than by caller
  discipline: director stop -> character removeAll -> rider dispose ->
  scene clear (display objects) -> environment dispose (textures) ->
  camera reset. `WorldManager.stop()` performs this via an injected
  `beforeStop` hook so a direct `world.stop()` is as safe as the Game
  path; the hook is idempotent, so the Game path calling the same steps
  explicitly is harmless.
- No generic resource manager, no new framework, no new dependencies.
  The only new abstraction is a narrow asset-backend interface for
  CharacterFactory, mirroring the one EnvironmentManager already has, so
  the unload decisions are unit-testable with a fake.

## 2. Confirmed defects -> changes

| # | Defect (audit) | Change | Files |
|---|---|---|---|
| D1 | Loop stays paused after exit-to-menu while paused; pause overlay never shows | Game no longer pauses the GameLoop for world pause (world PAUSED already freezes sim/parallax; onFrame gates characters/encounters on RUNNING). Defensively `loop.resume()` in `enterWorld`/`exitToMenu`. GameLoop pause API kept for tests/other uses. | `src/core/Game.ts` |
| D2 | stop() unloads textures before scene.clear(); characters not removed by stop() | Reorder `WorldManager.stop()`: `beforeStop` hook (director stop + removeAll) -> rider dispose -> `scene.clear()` -> env dispose -> camera reset. `SceneManager.buildRoad` destroys previous road Graphics before replacing; `clear()` destroys road Graphics and replaces them with fresh (unparented) instances so later resize/redraw is safe. | `src/world/WorldManager.ts`, `src/world/SceneManager.ts`, `src/core/Game.ts` (wire hook) |
| D3 | Character/rider texture lifecycle: stale-cache reuse, partial-load leaks, per-id refcount, direct Assets use in factory | `pixiTextureLoader` + `loadModernPartBundle`: validate cached texture (destroyed/source), drop stale entry, reload; `loadModernPartBundle` rolls back partial loads. `CharacterFactory.createActor`: rollback on partial failure. Factory gains src-level refcount + injectable asset backend (cache/load/unload); `release()` unloads a src only when its refcount hits 0. | `src/characters/CharacterFactory.ts`, `src/characters/rig/cyclist-rig.ts` |
| D4 | director.start() orphans live coordinator; stale last-encounter | `start()`: end any live coordinator first (fire-and-forget; coordinator's late-spawn guard removes strays), reset `lastEncounterId`/`lastOutcome`. `stop()`: also reset phase/session/recovery bookkeeping. | `src/encounter/EncounterDirector.ts` |
| D5 | Re-entrant enterWorld / switchEnvironment / exitToMenu | Busy flags: Game `enteringWorld`/`exitingToMenu` (ignore duplicates, cleared on all paths incl. failure); WorldManager `switching` flag (concurrent switch returns false). | `src/core/Game.ts`, `src/world/WorldManager.ts` |
| D6 | start() rider-failure leaks half-built world | On rider failure: `scene.clear()` + `environmentManager.dispose()` before STOPPING -> STOPPED. | `src/world/WorldManager.ts` |
| D7 | WorldManager.destroy() destroys shared fitness | Track `ownsFitness` (true only when WorldManager built its own adapter); destroy only then. BleBridge listener leak documented as known limitation (preload API has no unsubscribe; single adapter in production). | `src/world/WorldManager.ts`, `src/fitness/FitnessDataAdapter.ts` (add `resetSession()`) |
| D8 | CyclistRig.destroy() not idempotent | Destroyed guard. | `src/characters/rig/cyclist-rig.ts` |
| — | Fitness sim state survives restart | `FitnessDataAdapter.resetSession()`: reset sim accumulator + simulator tickCount + stale flags; called from `WorldManager.start()`. BLE connection/source untouched. | `src/fitness/FitnessDataAdapter.ts`, `src/world/WorldManager.ts` |
| — | Game.init() double-init | Guard flag; second `init()` returns early (no second loop handler / listeners). | `src/core/Game.ts` |

## 3. Session lifecycle (Step 3) — target behaviour

```
MENU -> INITIALIZING -> RUNNING <-> PAUSED -> STOPPING -> STOPPED -> MENU
```

- start: resets GameState, world elapsed, fitness session, difficulty,
  scheduler, director (incl. last-encounter), camera; no character or
  encounter survives from the previous session (verified by test +
  Electron: `activeCount == 0` after every stop).
- pause/resume: repeatable, overlay visible while paused, HUD keeps
  updating with frozen values, no dt jump on resume (loop keeps running;
  world update is gated on RUNNING; GameLoop dt clamp still applies).
- stop: during CALM / active encounter / RECOVERY / ANTICIPATION /
  mid-environment-switch — all end with zero active characters, zero
  orphaned display objects in `gameLayer`, env textures unloaded.
- restart / return-to-menu-then-start: identical to a fresh first start.
- init failure (env load fails, rider load fails): session returns to
  MENU/STOPPED with no partial world, no leaked textures, and a later
  start succeeds.

## 4. Files expected to change

Source (minimal, surgical): `src/core/Game.ts`, `src/world/WorldManager.ts`,
`src/world/SceneManager.ts`, `src/characters/CharacterFactory.ts`,
`src/characters/rig/cyclist-rig.ts`, `src/encounter/EncounterDirector.ts`,
`src/fitness/FitnessDataAdapter.ts`.
New tests: `src/tests/resource-lifecycle.test.ts`,
`src/tests/session-lifecycle.test.ts`.
New: `scripts/phase4-verify.mjs` (Electron/CDP journey driver),
`docs/PHASE-4-IMPLEMENTATION-REPORT.md`, `docs/RESOURCE-LIFECYCLE.md`,
updated `docs/TESTING.md`.
Deliberately unchanged: CharacterManager, InteractionCoordinator,
EncounterScheduler, AdaptiveDifficulty, EnvironmentManager, GameLoop,
ParallaxWorld, CharacterActor implementations (except where a defect
above names them) — their audit verdict was sound.

## 5. Regression strategy

- Unit (headless, `npm test`): fake Assets backend reproducing Pixi 8.23
  cache semantics (dedup by src; unload destroys texture + nulls source;
  alias key may still point at the destroyed texture) — same approach as
  the existing environment-manager tests — driving the real
  CharacterFactory and rider bundle loader.
  - shared character texture: two definitions sharing one src file;
    releasing one must not destroy the texture the other renders.
  - stale cache: unload then respawn returns a live texture, never the
    destroyed one (character + rider loaders).
  - partial load: factory/rider loader failure mid-bundle releases
    already-loaded parts; refcount returns to 0; no instance left.
  - actor destroy never destroys shared textures (factory refcount
    unchanged by actor destroy; release is what unloads).
  - repeated spawn/remove 50x: refcount 0, host children 0, no leaked
    instances.
  - WorldManager with injected fake environment backend + stub rider:
    stop ordering (beforeStop before rider dispose before scene clear
    before env dispose), start rider-failure cleanup, repeated
    start/stop, stop during PAUSED, switch-while-switching rejected,
    ownsFitness behaviour.
  - EncounterDirector: start() with a live encounter ends it and removes
    its characters; restart resets difficulty/scheduler/last-encounter;
    stop during ANTICIPATION/ENCOUNTER/RECOVERY leaves zero characters;
    stop() idempotent; start() after stop() is a clean session.
  - GameLoop: pause/resume semantics unchanged (existing core tests).
- Electron (Xvfb + CDP, production build): full user journey — menu ->
  world -> forced encounters (all 5, incl. two-character) -> pause/resume
  (overlay visible) -> env switches incl. during an encounter -> stop
  mid-encounter -> menu -> second session -> pause -> Esc exit-to-menu
  -> third session (the D1 regression: must be live, not frozen) ->
  repeat; screenshots + diagnostics per step; zero console exceptions;
  `PIXI.Assets.cache` size and `gameLayer` children counted after each
  stop.
- No new character roster, no new encounter definitions, no BLE
  resistance control in this phase.

## 6. Gameplay review (Step 6) — scope

Review only, after lifecycle stability is proven. Separate existing
functionality from proposals; implement only the minimal session-summary
+ event-history surface that the lifecycle work already makes available:
Game records director events into an in-memory per-session log (reset on
start, exposed for diagnostics) and the menu shows a one-line summary of
the last session (duration, encounters completed, final difficulty).
Everything else is a proposal in the report, not implemented here:
audio (not implemented at all — `src/audio` is a README only), encounter
visual feedback beyond the HUD pill, camera focus/threat push-in
(Phase 6 extension seam, unused), HUD encounter progress, pacing tuning.

## 7. Performance / hardware (Step 7) — scope

Measure in the Electron run: frame time / FPS, `performance.memory`
(if available), `PIXI.Assets.cache` size, renderer texture count,
stage display-object count, active characters — before/after a long
session and across repeated sessions. Report Xvfb software-rendering
numbers as what they are (test-environment measurements, not hardware
claims). **Do not claim 60 FPS** without real-GPU evidence; **do not
introduce BLE resistance control**; **do not claim BLE verification**
(no trainer in this environment).

## 8. Acceptance criteria

1. All pre-existing tests still pass (143) plus new Phase 4 tests; `tsc`
   clean for both configs; production build succeeds.
2. D1–D8 fixed with a regression test or an Electron check each; no
   defect left as "fixed" without evidence.
3. Electron journey completes end-to-end (incl. the paused-exit ->
   restart case) with zero console exceptions and zero orphaned
   characters/display objects after every stop.
4. Repeated start/stop (unit + Electron) is leak-free by the counts in §5.
5. Docs delivered: audit (done), plan (this file), implementation report,
   resource-lifecycle guide, updated TESTING.md. Status reported
   honestly (COMPLETE / PARTIAL / BLOCKED); hardware claims marked
   NOT VERIFIED where no evidence exists.
