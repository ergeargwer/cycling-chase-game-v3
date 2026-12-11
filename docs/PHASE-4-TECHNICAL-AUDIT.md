# Phase 4 — Technical Audit (Runtime & Resource Lifecycle)

Date: 2026-12-11. Baseline: Phase 1 COMPLETE, Phase 2 COMPLETE (89/89 tests),
Phase 3 COMPLETE after the environment-switch fix (143/143 tests).
Method: read every source file in `src/core`, `src/world`, `src/characters`
(incl. `rig/`), `src/encounter`, `src/fitness`, `src/ui`, `src/camera`,
`src/renderer`; grepped all `destroy`/`dispose`/`unload`/`setTimeout`/
`setInterval`/timer sites; ran the baseline suite (`npm test`: 143/143 pass).
No code was changed for this audit. Severity: **C** = confirmed defect
(code path exists and breaks a stated invariant), **P** = potential risk
(code path exists, harm needs a trigger that is plausible but not yet
observed), **OK** = verified sound.

## 1. Lifecycles mapped

### 1.1 Session lifecycle (as built)

```
MENU --enterWorld--> WorldManager.start() --RUNNING--> pause/resume
     --exitToMenu--> director.stop() -> characters.removeAll()
                  -> world.stop() -> screen=menu
GameLoop: ONE handler, registered once in Game.init(), runs for the app
lifetime. Game.onFrame gates character/encounter updates on RUNNING.
WorldState machine: IDLE -> INITIALIZING -> RUNNING <-> PAUSED -> STOPPING
-> STOPPED -> INITIALIZING. Illegal transitions rejected (canTransition).
```

### 1.2 Ownership (as built)

| Resource | Owner | Destroyed by |
|---|---|---|
| Pixi Application / stage | Game | Game.destroy() |
| GameLoop (single handler) | Game | Game.destroy() |
| WorldManager / SceneManager / ParallaxWorld display objects | WorldManager | WorldManager.stop() (clear) / destroy() |
| Environment textures (Assets cache) | EnvironmentManager | switchTo()/dispose() — keep-srcs guard (Phase 3 fix) |
| Rider textures (`modern-rig:rider:*`) | RiderController | RiderController.dispose() -> unloadModernPartBundle |
| Rider actor | RiderController | dispose() (idempotent flag) |
| Character actors + FSM runtimes | CharacterManager | remove()/removeAll()/destroy() |
| Character textures (`phase2:<id>:<part>`) | CharacterFactory (refcount per definition id) | release() when refcount hits 0 |
| Encounter state (phase, scheduler, difficulty, coordinator) | EncounterDirector | stop()/destroy(); start() resets most state |
| Fitness sim/BLE state | FitnessDataAdapter (shared Game <-> WorldManager) | destroy() (flag only; BleBridge listeners never unsubscribed) |
| DOM HUD/menu/pause/dev panel | Game | destroy() |

### 1.3 Texture / resource ownership rules the code already follows

- EnvironmentManager: load-new-first, unload-old-only-if-src-not-reused,
  re-validate cached texture (`destroyed` / `source.destroyed`) before reuse.
- Actors destroy only sprites/containers, never shared textures.
- CharacterFactory refcounts per definition; unloads only at zero.
- No timers in encounter/character/world code (all time from frame `dt`).
  Only timers in the app: Game resize debounce (cleared on destroy),
  CharacterDevPanel 500 ms refresh interval (cleared on destroy).

## 2. Confirmed defects

### D1 [C — CRITICAL] Exit-to-menu while paused leaves the GameLoop paused; the next session is frozen

- `Game.togglePause()` calls `this.loop.pause()` when pausing.
  `GameLoop.pause()` makes `step()` return early, so `Game.onFrame` never
  runs again until `loop.resume()`.
- `Game.exitToMenu()` never calls `loop.resume()`. Path: pause (Space/Esc)
  -> Esc again -> `exitToMenu()` -> menu. Loop stays paused.
- Next `enterWorld()`: `world.start()` succeeds, `worldState` is RUNNING,
  but no frames ever run — rider, parallax, HUD, encounters all frozen.
  The user sees a static world; only a page reload recovers it.
- Secondary effect of the same design: the pause overlay is shown only
  from `onFrame` (`if PAUSED showPause()`), which cannot run while the loop
  is paused — so the pause overlay **never appears**. The pause state is
  only visible via the HUD state pill (which also stops updating).
- Fix: do not pause the GameLoop for a world pause. `WorldManager.update`
  already handles PAUSED correctly (camera settles, no fitness advance, no
  parallax), and `Game.onFrame` already gates character/encounter updates
  on RUNNING. Keep the loop running; pause is a world state, not a loop
  state. Defensively `loop.resume()` in `exitToMenu()`/`enterWorld()`.

### D2 [C] WorldManager.stop() unloads textures before destroying the display objects that reference them

Order in `stop()`: `rider.dispose()` -> `environmentManager.dispose()`
(unloads env textures) -> `scene.clear()` (destroys ParallaxWorld, whose
sprites/tiling sprites still reference those textures) -> `camera.reset`.
Dependency order must be display-objects-first, textures-last. Today the
risk is latent (Pixi sprite destroy does not dereference texture sources
in a way that throws here), but it is the same wrong order that produced
the Phase 3 bug, and any future render work between the two steps would
read destroyed textures. Also `stop()` does not remove characters at all:
character cleanup depends entirely on `Game.exitToMenu()` calling
`removeAll()` first. A direct `world.stop()` (or any future caller) leaves
character actors ACTIVE in CharacterManager while `SceneManager.clear()`
silently detaches their roots from `gameLayer` — invisible, still
counted as active, still updated on the next session's first RUNNING
frame, and their roots are gone so they can never be re-added.
Fix: `stop()` order = (a) pre-stop hook (director stop + character
removeAll, wired by Game, idempotent), (b) rider dispose,
(c) scene.clear(), (d) environment dispose, (e) camera reset.
`SceneManager.clear()` must also destroy the road Graphics objects
(`buildRoad` currently creates fresh Graphics per environment switch and
never destroys the old ones — one orphaned Graphics set per switch).

### D3 [C] Character texture lifecycle has the same bug class as the environment bug — and it CAN fire on respawn today

Verified independently of the environment root cause; three separate holes:

1. **`pixiTextureLoader` returns cached textures without a destroyed
   check.** Unlike `EnvironmentManager.loadOne`, it does
   `if (cache.has(alias)) return Assets.get(alias)` with no
   `destroyed` / `source.destroyed` validation. After
   `CharacterFactory.release()` unloads an alias, the alias key can still
   point at a destroyed texture (exactly the Pixi semantics documented in
   the Phase 3 bug report: `unload` removes only the src key). The next
   spawn of the same character then builds an actor from a destroyed
   texture. This needs no shared file between characters — it fires on
   ordinary respawn after removal.
2. **`loadModernPartBundle` (rider) has the identical hole**, and on
   partial load failure it returns `null` without unloading the parts
   already loaded (leak + stale cache entries).
3. **`CharacterFactory.createActor` has no partial-load cleanup**: parts
   load sequentially; if the second part throws, the first part's texture
   stays loaded with no refcount entry and is never released.
4. **`CharacterFactory.release()` bypasses the injected loader** and
   touches `PIXI.Assets` directly, and its refcount is per definition id
   while Pixi dedups by **src**. Two definitions sharing one src file
   (none do today, but the registry is data-driven and a future character
   could) would have the second definition's release destroy a texture
   the first still renders. Refcounting must be per src, not per id.
Fix: destroyed/source validation on cache hit in both loaders (reload
after dropping the stale entry); partial-load rollback in
`createActor`/`loadModernPartBundle`; src-level refcount in the factory
with an injectable asset backend (same narrow interface shape as
`EnvironmentManager`'s) so the behaviour is unit-testable.

### D4 [C] EncounterDirector.start() orphans a live coordinator (and its characters)

`start()` sets `this.coordinator = null` without ending it. If `start()`
is ever called while an encounter is active — restart without a prior
`stop()`, or a second `enterWorld` — the coordinator's spawned instances
are never removed: they stay ACTIVE in CharacterManager into the new
session, the new session's scheduler/difficulty have been reset around
them, and nothing owns them any more. (The normal path is saved only
because `Game.exitToMenu()` calls `director.stop()` first.)
`start()` also does not reset `lastEncounterId`/`lastOutcome`, so
diagnostics and any session summary report the previous session's
encounter after a restart. `endEncounter()` fires `coordinator.end()`
without awaiting it, so a recovery encounter can begin spawning while the
previous encounter's async removal (texture unload) is still in flight;
D3's destroyed-texture fix is what makes that race safe rather than
leaving it to timing.
Fix: `start()` ends any live coordinator first (fire-and-forget removal
with the orphan guard already in InteractionCoordinator), resets
last-encounter fields; `stop()` also resets phase/session/recovery
bookkeeping so a stopped director is clean even without a later `start()`.

### D5 [C] Game session transitions are not re-entrant safe

- `enterWorld()` double-invocation (double-click on 進入世界, or Enter
  key + click): the second call sees `world.start()` return `false`
  (state is INITIALIZING, not IDLE/STOPPED) and calls `showMenu()` —
  returning the user to the menu while the first start is still
  initialising. The first start then completes into a world the user was
  just shown out of (`screen` is overwritten to `'world'` by the first
  call after `showMenu`, so the outcome is a race, not a clean state).
- `WorldManager.switchEnvironment()` has no in-flight guard: two
  concurrent switches interleave `EnvironmentManager.switchTo` load/unload
  sequences against one `currentTextures` slot.
- `Game.exitToMenu()` has no in-progress guard either; concurrent calls
  interleave `director.stop` / `removeAll` / `world.stop`.
Fix: busy flags in Game (`entering`/`exiting`) and in WorldManager
(`switching`), ignored duplicate calls, cleared on all paths including
failure.

### D6 [C] WorldManager.start() failure after rider creation failure leaks a half-built world

If `environmentManager.switchTo` succeeds but `rider.create()` fails,
`start()` transitions STOPPING -> STOPPED and returns `false` without
unloading the environment or clearing the scene. The next `start()` works
around it (it rebuilds the scene), but the failed session leaves loaded
textures + a built parallax world behind a STOPPED state, and
`environmentManager.current` is non-null while no session exists.
(The env-switch-failure path is fine: `load()` already rolls back
partial loads.) Fix: on rider failure, `scene.clear()` +
`environmentManager.dispose()` before transitioning to STOPPED.

### D7 [C] Shared FitnessDataAdapter is destroyed by a non-owner

`WorldManager.destroy()` calls `this.fitness.destroy()`, but the adapter
is normally injected by Game and shared (`Game.fitness` is the same
instance; `Game.destroy()` destroys it again). Destroying shared state
from a non-owner is the wrong ownership: if the world is ever destroyed
while the Game lives on, fitness is dead for the rest of the app.
Fix: track `ownsFitness` (true only when WorldManager constructed its
own adapter); destroy it only then. Same class of issue, smaller:
`FitnessDataAdapter.destroy()` only sets a flag — the three `BleBridge`
listener registrations made in its constructor can never be removed
(the preload bridge API has no unsubscribe), so every adapter instance
leaks three listeners for the app lifetime. One adapter exists in
production, so this is a latent leak, not a live one; documented, not
worked around in the renderer.

### D8 [P] CyclistRig.destroy() is not idempotent

No destroyed guard (unlike both chaser actors). `root.destroy()` twice
on a Pixi container is not a guaranteed no-op. Only saved today because
`RiderController.dispose()` guards with its own flag and nulls the rig.
Fix: one-line guard in `CyclistRig.destroy()`.

## 3. Verified sound (no change needed)

- **EnvironmentManager** after the Phase 3 fix: load-new-first,
  keep-srcs unload, stale-cache revalidation, partial-load rollback that
  spares the active environment. 8 existing tests pin this.
- **CharacterManager**: spawn validates id/position/finite coords;
  init-failure path destroys the partial instance and leaves no broken
  instance; `removeAll`/`destroy` idempotent; `update()` drains pending
  removals before and after the tick; `destroyInstance` removes from the
  map *before* the async factory release, so no double-destroy; actor
  `destroy()` is idempotent on both rigs and `update()` is a no-op after
  destroy; `getPosition()` survives destroy via saved last/final position.
- **InteractionCoordinator**: spawn resolving after `end()` is removed
  immediately (never orphaned); `end()` is removal-idempotent via
  `removalDone`; `finish()`/`end()` tracked separately so a failed
  encounter still removes siblings.
- **EncounterScheduler / AdaptiveDifficulty**: pure, dt-driven, no
  timers; `reset()` clears clocks, cooldown maps, ring buffers, history.
- **GameLoop**: single handler, `start()` refuses a second rAF loop,
  100 ms dt clamp, pause re-bases the clock, `destroy()` clears handlers.
  (Its pause API is kept; Game just stops using it for world pause — D1.)
- **SceneManager.setEnvironment**: destroys the old ParallaxWorld before
  building the new one; ParallaxWorld.destroy destroys only display
  objects, never textures.
- **EventBus**: no subscribers exist in production code today (emits only);
  nothing to leak. `clear()` exists for shutdown.
- **CameraController**: `resetTransforms()` restores scale/position;
  intro timer is per-session state but is reset by `resetTransforms`
  (`introTimer = 0`) — no stale zoom across sessions.
- **HUDManager / WorldStatusUI / CharacterDevPanel**: DOM-only, no Pixi;
  dev panel interval cleared on destroy; HUD `destroy()` clears innerHTML.
  (HUD listeners are attached to elements that are discarded with the
  innerHTML — no global listeners.)
- **Game.destroy()** order is correct (loop -> listeners -> dev panel ->
  director -> characters -> world -> HUD/menu -> fitness -> app) and
  `Game.init()` registers exactly one loop handler. `Game.init()` itself
  has no double-init guard — minor; see plan.

## 4. Deferred risks (verified as NOT live defects)

- **(A) Character texture lifecycle** — see D3: confirmed, not merely
  potential. The shared-src-across-definitions sub-case cannot fire
  today (no two definitions share a src file — verified: each
  definition's assets live under its own `assets/characters/modern/<id>/`
  directory), but the respawn-after-unload sub-case can.
- **(B) WorldManager.stop() lifecycle** — see D2/D6: confirmed ordering
  defect + missing character cleanup for direct callers. The
  `scene.clear()`-before-texture-unload order is wrong in the same way
  the env bug was, even though no exception has been observed from it.
- **Creature slice textures**: `sliceSheet` creates per-actor Texture
  objects sharing the sheet source; `destroy()` does not destroy them.
  They are not in the Assets cache and become unreferenced when the
  sprite is destroyed, so they are GC-eligible — a small transient
  allocation per spawn, not a GPU leak. Deliberately not "fixed" by
  destroying them: destroying a slice texture must never destroy the
  shared source, and the saving would be negligible. Noted for a future
  profiler pass if spawn churn grows.
- **CharacterManager.update() fire-and-forget destroys**: `void
  destroyInstance(...)` in the update path is safe because the instance
  is removed from the map synchronously first; a second destroy is a
  no-op via the DESTROYED guard. Left as is.
- **No duplicate ticker**: Pixi's own ticker is never used for game
  updates; only `GameLoop` (rAF) drives frames. Confirmed by grep — no
  `app.ticker` usage anywhere in `src/`.

## 5. Session-state reset checklist (what survives a restart today)

| State | Reset on new session? |
|---|---|
| GameState (plan, segments, elapsed) | Yes — `GameState.start()` |
| WorldManager elapsed / tick accumulator | Yes — `start()` |
| Fitness target power | Yes — `setTargetPower` in `start()` |
| Fitness sim accumulator / tickCount | **No** — sim continues across sessions (D-fix: add `resetSession()`) |
| AdaptiveDifficulty (level, rings, history) | Yes — `director.start()` -> `difficulty.reset()` |
| EncounterScheduler (clock, cooldowns, timeToNext) | Yes — `director.start()` -> `scheduler.reset(8)` |
| Director phase / coordinator / pending defs | Yes, except orphan case (D4) and last-encounter fields (D4) |
| Character instances | Yes, via `Game.exitToMenu()` only — not via `world.stop()` (D2) |
| Environment | Rebuilt per start; `currentEnvironmentId` persists as the menu choice (correct) |
| Camera zoom/intro | Yes — `resetTransforms()` in `stop()` |
| HUD encounter pill | Yes — `exitToMenu()` clears it |
| BLE connection | Persists across sessions (correct — do not disconnect on stop) |
| GameLoop paused flag | **No** — D1: persists and freezes the next session |
