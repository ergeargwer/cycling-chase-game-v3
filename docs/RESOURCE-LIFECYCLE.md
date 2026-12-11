# Resource Lifecycle

The ownership rules for every texture and display object in the game.
Read this before adding a loader, an actor, or a teardown path. The
rules were hardened in Phase 4 (`docs/PHASE-4-TECHNICAL-AUDIT.md`,
defects D1–D8); the Phase 3 environment-switch bug is the cautionary
example of what happens when they are broken.

## The one rule

**Destroy display objects before unloading the textures they
reference. Never destroy a shared-cache texture while any live object
may reference it. Cleanup runs in dependency order and is idempotent.**

## Who owns what

| Resource | Owner | Destroyed / unloaded by |
|---|---|---|
| Pixi Application / stage | `Game` | `Game.destroy()` |
| GameLoop (single rAF handler) | `Game` | `Game.destroy()` |
| World scene display objects (parallax, road, rider root) | `WorldManager` / `SceneManager` | `WorldManager.stop()` → `scene.clear()`; `SceneManager.destroy()` |
| Environment textures (`modern-env:<id>:<layer>`) | `EnvironmentManager` | `switchTo()` / `dispose()` — only srcs the new env does not use |
| Rider textures (`modern-rig:rider:<part>`) | `RiderController` | `RiderController.dispose()` → `unloadModernPartBundle` |
| Rider actor | `RiderController` | `dispose()` (idempotent flag) |
| Character actors + FSM runtimes | `CharacterManager` | `remove()` / `removeAll()` / `destroy()` |
| Character textures (`phase2:<id>:<part>`) | `CharacterFactory` | `release()` — only when no live instance uses that **src file** |
| Encounter state | `EncounterDirector` | `stop()` / `destroy()`; `start()` resets |
| Fitness sim / BLE state | `FitnessDataAdapter` (shared Game ↔ WorldManager) | `Game.destroy()` only — WorldManager destroys it only if it built it (`ownsFitness`) |
| DOM HUD / menu / pause / dev panel | `Game` | `Game.destroy()` |

Actors and worlds hold **references only** to textures. They destroy
their own sprites/containers and never the shared textures.

## Pixi cache semantics you must assume

Pixi 8's `Assets` loader **dedups by src URL**: two aliases for the
same file return the **same** Texture instance. `Assets.unload(alias)`
destroys that texture and removes **only the src key** from the cache —
an alias key can still point at a destroyed texture afterwards.

Consequences, all enforced in code:

1. **Never trust a cache hit.** Every loader re-validates:
   `!tex.destroyed && tex.source && !tex.source.destroyed`. A stale
   entry is dropped (`cache.remove(alias)`) and the texture reloaded.
   See `pixiTextureLoader`, `loadModernPartBundle`,
   `EnvironmentManager.loadOne`.
2. **Refcount by src, not by alias or definition.** Two definitions
   sharing one file are one Texture. `CharacterFactory` tracks
   per-src instance counts and unloads a src only at zero (all aliases
   registered for it). `EnvironmentManager` unloads only srcs the
   incoming environment does not use.
3. **Load new before unloading old.** `EnvironmentManager.switchTo`
   loads the new environment first, then unloads the old textures it
   does not reuse. `CharacterFactory.createActor` rolls back partial
   loads (parts already loaded are released again on failure).
4. **Display objects first, textures last.** Session teardown order
   (`WorldManager.stop()`):
   `beforeStop` (director stop → character removeAll) → rider dispose
   → `scene.clear()` (display objects) → environment dispose
   (textures) → camera reset. The `beforeStop` hook exists so a direct
   `world.stop()` is as safe as the Game path; it must stay idempotent.

## Session lifecycle

```
MENU -> INITIALIZING -> RUNNING <-> PAUSED -> STOPPING -> STOPPED -> MENU
```

- Pause is a **world state, not a loop state**. The GameLoop keeps
  running while paused (the world update freezes sim/parallax itself,
  and `Game.onFrame` gates characters/encounters on RUNNING). Never
  pause the loop for a world pause — doing so hid the pause overlay
  and froze the next session after a paused exit (Phase 4 D1).
- A new session resets: GameState, world elapsed, fitness session
  (`resetSession()` — sim tick count, PRNG, accumulator, stale flags;
  BLE connection untouched), difficulty, scheduler, director
  (including last-encounter fields). Nothing from the previous session
  survives: after every stop, active characters == 0 and the game
  layer has 0 children.
- Re-entrancy: session transitions are guarded by busy flags
  (`enteringWorld` / `exitingToMenu` in Game, `switching` in
  WorldManager). Duplicate calls are ignored, never queued.
- Init failure must leave nothing behind: a failed `start()` (env
  load or rider load) disposes what was built and ends STOPPED.

## What not to do

- Do not call `PIXI.Assets.unload` on an alias without checking
  whether another live object uses the same src.
- Do not add a timer (`setTimeout`/`setInterval`) to game logic; all
  time comes from the frame `dt`. (Only two timers exist in the app:
  the resize debounce and the dev-panel refresh, both cleared on
  destroy.)
- Do not destroy shared state from a non-owner (e.g. a manager
  destroying an injected adapter).
- Do not add a generic resource-management framework. The narrow
  asset-backend interfaces (`EnvironmentAssetBackend`,
  `CharacterAssetBackend`) exist so unload decisions are unit-testable
  with a fake reproducing Pixi cache semantics — that is the whole
  abstraction.

## Known gaps (not live defects)

- `FitnessDataAdapter` registers three `BleBridge` listeners in its
  constructor that can never be removed (the preload bridge API has no
  unsubscribe). One adapter exists in production; do not create
  adapters per session.
- Creature actors slice per-actor Texture objects from the sheet
  source in `sliceSheet`; `destroy()` does not destroy them. They are
  not in the Assets cache and become unreferenced with the sprite, so
  they are GC-eligible — a small transient allocation per spawn, not a
  GPU leak. Do not "fix" this by destroying them unless you can prove
  the shared source is never destroyed with them.
- `EncounterDirector.endEncounter()` fires `coordinator.end()` without
  awaiting it. Safe today (destroyed-texture revalidation + the
  coordinator's late-spawn guard), but serialise it if the director
  ever grows a queue.
