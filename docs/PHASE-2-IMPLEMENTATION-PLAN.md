# Phase 2 — Character Framework: Implementation Plan

- **Date:** 2026-12-11
- **Status:** Plan (written before any Phase 2 code; implementation follows this plan)
- **Baseline:** Phase 1 complete — 23/23 unit tests pass, TS + production build pass, Electron runtime verified, 60 FPS NOT VERIFIED, real BLE NOT VERIFIED.
- **v3 repo:** `~/workspace/cycling-chase-game-v3` — **no git repo exists here** (`git status` fails). Extensibility evidence therefore uses sha256 file snapshots, not `git diff` (see §11).
- **v2 audit copy:** `~/workspace/cycling-chase-game-v2-audit`, commit `2fcbd334f3740952ec8fcb25998d953d6fbdef9b` — READ-ONLY; assets are *copied out*, never modified in place.

## 1. Existing architecture (Phase 1, verified by inspection)

- `src/core/Game.ts` — app lifecycle, single `GameLoop` handler, menu → world flow, keyboard. Owns `WorldManager`, `HUDManager`, `WorldStatusUI`.
- `src/core/GameLoop.ts` — one loop, dt clamped ≤ 100 ms, pause/resume re-base.
- `src/core/EventBus.ts` — typed pub/sub, Phase 1 events only.
- `src/world/WorldManager.ts` — world state machine, env switching, per-frame update (parallax + road + rider + camera). **No chaser references.** `scene.gameLayer` is a public `PIXI.Container`; `riderX()` / `groundY()` are public geometry helpers.
- `src/world/SceneManager.ts` — layer stack bg → mid → road → game → fx; `clear()` removes children of all layers.
- `src/characters/CharacterActor.ts` — `ModernCharacterActor` contract for the player rider only (`cruise|sprint`).
- `src/characters/RiderController.ts` — owns the rider; loads part bundle via `PIXI.Assets` (cache-first, alias `modern:rider:<part>`), `dispose()` destroys rig and unloads the bundle.
- `src/characters/rig/cyclist-rig.ts` — rider rig + 2-Bone IK; pattern to follow for asset loading (cache-first `Assets.load`, explicit unload).
- `src/config/environments/environments.json` — 12 environments: `shiba, bear, godzilla, redlady, jiangshi, alien, dumptruck, foodpanda, grandma, ambulance, firetruck, bikini`.
- `src/config/characters/_template.new-character.json` — pre-Phase-2 template (old field shape: no `display`, no `rig`, no `version`); will be replaced by the Phase 2 schema.
- Tests: `tsx --test src/tests/*.test.ts` (`npm test`), pure modules only, no Pixi/DOM/GPU in unit tests.
- Renderer entry `src/renderer/index.ts` — no top-level await; `window.__game` exposed.

## 2. Integration points (no protected-file character logic)

| Need | Integration point | Protected-file change |
|---|---|---|
| Host container for actor roots | `WorldManager.scene.gameLayer` (already public) | **None** — `Game` passes the container to `CharacterManager`; `WorldManager`/`SceneManager` untouched |
| Per-frame update | `Game.onFrame` calls `characterManager.update(dt)` when screen is `world` | `src/core/Game.ts` only: generic wiring, zero character IDs, zero per-character branches |
| Spawn geometry | `scene.riderX()` / `scene.groundY()` / `app.screen` via `WorldManager` (public) | None — position mapping lives in `Game` (dev UI) and is generic over the `SpawnPosition` enum |
| Session end cleanup | `Game.exitToMenu` calls `characterManager.removeAll()` | Same generic wiring as above |
| Dev test UI | DOM panel `#char-dev` in `src/renderer/index.html` + `src/ui/CharacterDevPanel.ts`; shown only when `import.meta.env.DEV` **or** `?chardev=1` (explicit opt-in; default off in production builds) | None in `world/`; `Game.ts` generic wiring only |

**Architectural gap note:** `WorldManager` has no hook for "a subsystem wants per-frame updates / a layer to draw into". The gap is closed without touching `world/` by wiring at the `Game` level (the loop owner), which already calls `world.update(dt)` and `hud.update(...)` per frame. No silent bypass: this is documented here, and `Game.ts` will contain no character IDs or character-specific conditions — verified by grep in the report.

## 3. Proposed framework (modules, all under `src/characters/` unless noted)

```
src/characters/
  CharacterDefinition.ts   # types (discriminated rig unions) + validateCharacterDefinition(raw, ctx)
  behavior-profile.ts      # BehaviorProfile types + validateBehaviorProfile(raw, ctx)
  ActionRegistry.ts        # action/condition registries: id -> factory/validator; closed sets
  BehaviorRuntime.ts       # FSM runtime (pure TS, no Pixi): states, transitions, actions, diagnostics
  CharacterRegistry.ts     # pure registry: fromEntries() validates + builds read-only registry
  character-config-loader.ts # Vite import.meta.glob discovery (browser) + asset manifest check
  CharacterFactory.ts      # rigType -> actor; PIXI.Assets loading (cache-first, shared ownership)
  CreatureCharacterActor.ts# creature_sheet actor (sprite-sheet frames, manual frame advance)
  VehicleCharacterActor.ts # vehicle_rig actor (shared for grandma/foodpanda/ambulance; chassis swap,
                           #   rotating wheels, bob, beacon overlay; NO per-character subclasses)
  CharacterManager.ts      # spawn/update/event/remove lifecycle; instance states
  CharacterActor.ts        # ADD: ChaserActor interface (characterId, update, setPosition,
                           #   setVisible, playAnimation, destroy) — rider contract untouched
src/config/characters/
  character-definition.schema.json   # JSON Schema Draft 2020-12 (contract for editors)
  behavior-profile.schema.json       # JSON Schema Draft 2020-12 (contract for editors)
  asset-manifest.json                # generated list of asset files present in public/assets/characters
  shiba.json, grandma.json, foodpanda.json, ambulance.json
  behaviors/shiba.json, behaviors/grandma.json, behaviors/foodpanda.json, behaviors/ambulance.json
  behaviors/night-market-vendor.json + night-market-vendor.json (extensibility test only)
src/ui/CharacterDevPanel.ts  # dev-only panel (list/spawn/position/event/state/remove)
```

Data flow per frame: `GameLoop → Game.onFrame → WorldManager.update(dt)` (world, unchanged)
and `CharacterManager.update(dt)` → for each ACTIVE instance: `BehaviorRuntime.update(dt)`
(FSM + actions) → actions drive the actor (`setPosition`/`setVisible`/`playAnimation`/move
updates actor root) → actor updates its own sprites. No new display objects per frame;
no independent loops or timers anywhere in the framework (all time comes from the shared `dt`).

## 4. Asset availability (inspected 2026-12-11)

v3 `public/assets/characters/modern/` currently contains **only `rider/`** (10 files).
The four chaser asset sets exist only in the v2 audit copy and will be **copied** into v3 `public/`:

| Character | v2 files (verified present) | Sizes |
|---|---|---|
| shiba | `run-sheet.png` 1536×768, `attack-sheet.png` 1536×384 | run 8 f, 4 cols × 2 rows, cell 384×384; attack 4 f, 4 cols × 1 row, cell 384×384 |
| grandma | `chassis_chase.png` 491×492, `chassis_aggressive.png` 491×492, `wheel.png` 256×256 | — |
| foodpanda | `run-sheet.png` 2048×768, `attack-sheet.png` 2048×384, `chassis_chase.png` 631×540, `chassis_chase_alt.png` 631×540, `chassis_aggressive.png` 631×540, `wheel.png` 256×256 | — |
| ambulance | `chassis_chase.png` 849×492, `chassis_aggressive.png` 849×492, `wheel.png` 256×256 | — |

No chaser assets are missing. No assets will be invented. Decisions (full reasoning in
`docs/PHASE-2-ASSET-DECISIONS.md`):
- **shiba:** `creature_sheet`, sheet specs from v2 `creature-sprite-actor.ts` (`SHIBA_SHEET_SPEC`: cell 384×384, contentHeightRatio 220/384, baselineRatio 356/384, run 8 f @ 12 fps, attack 4 f @ 12 fps). Target display height 108 (Art Bible, manifest `targetDisplayHeight`).
- **grandma / ambulance:** `vehicle_rig`, chassis parts authoritative (manifest `rigType: vehicle_rig`; v2 `vehicle-rig.ts` part bundles). Display heights 222 / 355.
- **foodpanda:** `vehicle_rig` authoritative — manifest `rigType` is `vehicle_rig` and the v2 vehicle-rig bundle lists chassis parts (incl. `chassis_chase_alt` as the 2nd pedal frame). The `run-sheet.png`/`attack-sheet.png` also exist (v2 creature-actor pilot spec: 8 f run @ 12 fps, 4 f attack @ 11 fps, cell 512×384), but they are **not** the manifest's primary path and are **not loaded** in v3; the sheet files are still copied into v3 `public/` as reference only, and the decision is recorded so a future phase can revisit it with evidence. Chassis animation: alternate `chassis_chase` / `chassis_chase_alt` for pedal motion; `chassis_aggressive` for the aggressive visual state.
- The v2 full vehicle-rig layout tables (per-character wheel coordinates, exhaust, headlights, particle pools) are **not** ported: Phase 2 uses a simplified shared vehicle actor (chassis + 2 rotating wheels positioned by rig-setting fractions + bob + beacon overlay). This is a deliberate scope decision, documented as a limitation; per-character layout calibration is Phase 3+ work if visual fidelity requires it. No asset is stretched/distorted: chassis is scaled uniformly to the Art Bible display height.
- Rider (`rider`, `cyclist_rig`) is **not** a chaser and gets no `CharacterDefinition`; the registry rejects id `rider`.

## 5. JSON schema design

### 5.1 `CharacterDefinition` (required unless noted)

```json
{
  "id": "shiba", "name": "柴犬", "shortName": "柴犬", "role": "chaser",
  "rigType": "creature_sheet",
  "rig": { "type": "creature_sheet", "cellWidth": 384, "cellHeight": 384, "cols": 4,
           "runFrames": 8, "runFps": 12, "attackFrames": 4, "attackFps": 12,
           "contentHeightRatio": 0.5729, "baselineRatio": 0.9271 },
  "assetKey": "characters/modern/shiba",
  "assets": { "parts": ["run-sheet.png", "attack-sheet.png"] },
  "behaviorProfile": "behaviors/shiba.json",
  "threatLevel": 2,
  "allowedEnvironments": ["shiba", "bear"],
  "encounterTypes": ["chase", "ambient"],
  "display": { "height": 108, "anchorX": 0.5, "anchorY": 1.0 },
  "spawnRules": { "allowedPositions": ["RIGHT_ROADSIDE", "REAR"], "minDistance": 5, "cooldown": 30 },
  "interactionTags": ["chase"],
  "audioProfile": null
}
```

- `id` pattern `^[a-z][a-z0-9-]*$`; `rider` reserved/rejected.
- `role`: `chaser | ambient`; `rigType`: `creature_sheet | vehicle_rig` (must match `rig.type`).
- `rig` is a **discriminated union** (TS) — `vehicle_rig` variant: `{ type, chassisChase, chassisAggressive, chassisAlt?, wheel, frontWheelXRatio, rearWheelXRatio, wheelYRatio, wheelRadiusRatio, beacon: 'none'|'amber'|'red_blue' }`. No `any` anywhere.
- `threatLevel` integer 1–5; `display.height > 0`, `anchorX/Y` in [0,1]; `spawnRules.minDistance >= 0`, `cooldown >= 0`; `allowedPositions` ⊆ {FRONT_FAR, FRONT_SIDE, REAR, LEFT_ROADSIDE, RIGHT_ROADSIDE, BACKGROUND, SKY, SPECIAL_ENTRY}; `encounterTypes` ⊆ {ambient, chase, traffic, multi, special}.
- `audioProfile`: `string | null` (optional; no audio assets exist — `null` means none; never a fake asset).
- Unknown properties rejected; duplicate IDs rejected; unknown environment IDs, unknown behavior-profile refs, unknown asset files (checked against `asset-manifest.json`), and unknown action/condition names (checked against the registries) all rejected with errors naming **file / field / expected / actual**.
- JSON Schema files (`character-definition.schema.json`, `behavior-profile.schema.json`) are Draft 2020-12 contracts for editors/CI. The **runtime** validator is hand-written TS (no new dependency — no ajv): it enforces exactly the same rules and is the authoritative check at load time. Reason documented: zero new deps, works identically under tsx tests and Vite, and the schema files stay as the human/IDE contract.

### 5.2 `BehaviorProfile`

```json
{
  "id": "shiba", "version": 1, "initialState": "HIDDEN",
  "states": [
    { "id": "HIDDEN", "entryActions": [{ "type": "setVisibility", "params": { "visible": false } }] },
    { "id": "ENTERING", "entryActions": [{ "type": "setVisibility", "params": { "visible": true } },
        { "type": "playAnimation", "params": { "name": "run" } }],
      "updateActions": [{ "id": "enter-move", "type": "move",
        "params": { "speedPxPerSec": 120, "direction": "left", "durationSec": 1.5 } }] }
  ],
  "transitions": [
    { "from": "HIDDEN", "to": "ENTERING", "condition": { "type": "event", "params": { "name": "spawn" } }, "priority": 10 }
  ]
}
```

- States: `id`, optional `entryActions` / `updateActions` / `exitActions`, optional `timeoutSec` + `timeoutTo` (both required together).
- Transitions: `from`, `to`, `condition`, optional `priority` (default 0), optional `guard` (a second condition), optional `allowSelf` (default false; `from === to` without it is rejected).
- Conditions (closed set, registered + validated, **no expression evaluation, no eval/`new Function`/dynamic import**): `event {name}`, `timerElapsed {seconds}`, `actionCompleted {actionId}`, `distanceReached {distancePx}`, `always {}`.
- Actions (closed set, typed params, deterministic completion/cancellation, shared `dt` only): `setVisibility {visible}`, `setPosition {x?, y?}`, `move {speedPxPerSec, direction: left|right|up|down, durationSec?}`, `playAnimation {name, loop?}`, `wait {durationSec}`, `exit {}`. Unknown action/condition types fail validation. Action `name` in `playAnimation` must be one of the actor's animations (`run`/`attack` for creature; `chase`/`aggressive` for vehicle) — validated at spawn time against the actor (registry validates the name against the rig's known animation set: creature `{run, attack}`, vehicle `{chase, aggressive}`).
- `exit` requests instance removal via the manager (no combat/collision mechanics anywhere).

## 6. Behavior engine design (hybrid)

- **JSON defines:** identity, rig, assets, display, environments, threat, spawn constraints, behavior-profile ref, FSM states/transitions/conditions, action identifiers + params, timeouts, initial state.
- **TypeScript implements:** registry, validation, FSM runtime, transition evaluation, action registry, actor creation, animation/movement control, lifecycle, disposal.
- **Security:** JSON never contains executable code. No `eval`, no `new Function`, no dynamic code execution, no script loading from JSON, no unrestricted property access, no arbitrary module imports from JSON. Action identifiers map to explicitly registered TS actions only; unknown identifiers fail validation before any runtime use.
- **BehaviorRuntime** (pure TS, no Pixi — unit-testable): `load(profile)`, `start()` (enters initial state, runs entry actions once), `update(dt)` (runs update actions, advances timers, evaluates transitions), `sendEvent(name)`, `reset()`, `dispose()`. Rules: transitions evaluated in explicit `priority` order (higher first), stable declaration-order tie-break; **at most one transition per tick**; on transition, exit actions of the old state run, unfinished update actions are cancelled (with cleanup), entry actions of the new state run once. `distanceReached` uses cumulative absolute movement since state entry (tracked by the runtime from `move` actions). Timer uses accumulated `dt` only. Diagnostics (read-only): `characterId, currentState, stateElapsedSec, activeActionIds, lastTransition {from,to,reason}, error`. Deterministic for identical inputs (same dt sequence + events → same state trace).
- **ActionRegistry:** `Map<actionType, ActionFactory>`; each action implements `{ start(ctx), update(dt, ctx): boolean /*complete*/, cancel(ctx), dispose() }`. `ActionContext` exposes only: actor, position getters/setters, elapsed, requestExit, markDistance. Actions never touch the manager or the DOM.

## 7. Registry

- Pure core: `CharacterRegistry.fromEntries(entries, opts)` where `opts = { knownEnvironmentIds, assetExists, actionTypes, conditionTypes }`. Validates every definition + profile, rejects duplicates, builds a **frozen, read-only** registry (`Object.freeze` on definitions and maps; getters return frozen copies/views; callers cannot mutate shared JSON).
- Browser discovery: `character-config-loader.ts` uses Vite `import.meta.glob('../config/characters/*.json', { eager: true })` (ignores `_template.*` and `asset-manifest.json`, `behaviors/*` handled separately) + `import.meta.glob('../config/characters/behaviors/*.json', { eager: true })`. Verified in dev **and** production build (glob eager is bundled; the report records the prod-build check).
- Fail loudly: any invalid definition/profile aborts registry load with an actionable error; nothing is silently skipped.
- No runtime filesystem assumptions in the renderer (no `fs` in browser code; the asset manifest is a bundled JSON).

## 8. Actor adapters + factory

- `CharacterFactory.create(definition, textureLoader?)`: selects actor from validated `rigType`. Default loader uses `PIXI.Assets` cache-first (alias `phase2:<id>:<part>`), mirroring `cyclist-rig.ts`; shared texture ownership stays with `PIXI.Assets` — actors destroy only their own sprites/containers, never unload shared textures on per-instance destroy (unload only via an explicit `CharacterFactory.unloadCharacter(id)` when no instances remain; manager calls it on `removeAll`/shutdown).
- `CreatureCharacterActor`: builds frame textures by slicing sheet textures into cells (`new PIXI.Texture(base, new PIXI.Rectangle(...))` — no new texture upload per frame); manual frame advance in `update(dt)` (no `AnimatedSprite`, no ticker dependency — deterministic, headless-testable). Animations: `run` (loop), `attack` (loop while active; loaded/exposed, no combat). `setDisplayHeight` scales uniformly via `contentHeightRatio`/`baselineRatio` so the feet stay on the ground line.
- `VehicleCharacterActor` (one shared class for grandma/foodpanda/ambulance): chassis sprite (chase/aggressive swap via `playAnimation('chase'|'aggressive')`), two wheel sprites rotating at `speedPxPerSec / wheelRadius`, gentle bob (`sin` of elapsed), optional `chassisAlt` 2-frame pedal alternation for foodpanda, beacon overlay (procedural `PIXI.Graphics` circles, amber single-flash or red/blue alternating — visual only, no audio, no traffic AI). **No per-character vehicle subclasses.**
- `ChaserActor` interface: `characterId, update(deltaSeconds), setPosition(x, y), setVisible(visible), playAnimation(name), destroy()` — `destroy()` idempotent; a destroyed actor's `update` is a no-op.
- Reuse of v2 vehicle rig: the full v2 `vehicle-rig.ts` (per-character layout tables, exhaust particle pools, headlight cones) is **not** ported (see §4); the simplified shared actor is the Phase 2 rig, and the v2 file remains the reference for a future fidelity pass.

## 9. CharacterManager

- `spawn(definitionId, ctx: { x, y, environmentId }) → instanceId | throws`: validates id, creates actor (factory) + runtime; on any failure, destroys partial resources and throws an actionable error (no broken instance left in the map). Instance: `{ instanceId, definitionId, actor, runtime, spawnContext, lifecycle }`.
- Lifecycle: `CREATED → INITIALIZING → ACTIVE → EXITING → DESTROYED`. `INITIALIZING`: actor added to host container, runtime `start()` (sends `spawn` event). `ACTIVE`: per-frame `runtime.update(dt)` + `actor.update(dt)`. `EXITING`: runtime requested exit (or `remove()` called) — runtime disposed, actor removed from container and destroyed, instance deleted. `removeAll()` disposes everything; no unbounded arrays of destroyed instances (map entries deleted on destroy).
- `sendEvent(instanceId, eventName)`, `getActiveCharacters()` returns read-only views (`ReadonlyArray<Readonly<...>>`), `update(dt)` iterates a snapshot so exit-during-update is safe.
- No mutable runtime state is ever written into shared JSON definitions (runtime state lives in `BehaviorRuntime` instances; definitions are frozen).

## 10. First four characters (distinct FSMs)

| Character | Rig | FSM | Notes |
|---|---|---|---|
| shiba | creature_sheet | `HIDDEN → ENTERING → APPROACH → CHASE → ESCAPE → EXITING` | roadside entry (`RIGHT_ROADSIDE`), `run` animation, short chase (`timerElapsed`), clean exit via `exit` action; `attack` animation loadable/exposable, **no combat/collision** |
| grandma | vehicle_rig | `HIDDEN → ENTERING → CRUISING → TURBO → EXITING` | controlled cruise, `TURBO` = temporary aggressive visual state (`chassis_aggressive`, faster wheels) on timer, then back/exit; turbo is a behavior demo, **not** a difficulty event |
| foodpanda | vehicle_rig | `HIDDEN → ENTERING → OVERTAKING → CRUISING → EXITING` | overtake-style movement (faster `move` past the rider's x, then settle); no interaction with other characters |
| ambulance | vehicle_rig | `HIDDEN → ENTERING → SIREN_DRIVE → WARNING_FLASH → EXITING` | siren-drive visual state, warning-light (beacon) flashing in `WARNING_FLASH`; **no real audio assets, no traffic AI** |

Spawn positions per character come from each definition's `spawnRules.allowedPositions`; the dev UI lets the tester pick among them.

## 11. Tests (existing framework: `tsx` + `node:test`; no new runner)

New files: `src/tests/character-definition.test.ts`, `character-registry.test.ts`, `behavior-profile.test.ts`, `behavior-runtime.test.ts`, `character-manager.test.ts`, `character-actors.test.ts` (rig integration, Pixi headless with `PIXI.Texture.EMPTY`-based fake loader — no GPU, no canvas), `character-extensibility.test.ts`.
Coverage per the task §13–§14, including: valid/invalid definitions (missing field, bad id, duplicate id, bad rig, bad threat, bad display, unknown env, unknown props); registry (all 4 discovered + validated, missing asset/profile rejected, duplicate rejected, unknown action rejected, prod build resolves definitions — the last via the Vite build output check, not a unit test); behavior-profile validation (missing initial state, initial not in states, transition to unknown state, unknown condition/action, bad params/timeout); runtime (initial state, entry-once, transitions, priority, stable ordering, timer, external events, action completion, cancellation, invalid transitions fail safely, reset, dispose); manager (spawn valid, reject unknown id, init-failure cleanup, update, event dispatch, remove one/all, repeated spawn/remove no leaks — instance count returns to 0, no retained references); rig integration (correct actor per character, missing texture → clear error naming the path, destroyed actor no-op update, destroy idempotent).

**Extensibility acceptance test** (`character-extensibility.test.ts` + a scripted check): temporary test character `night-market-vendor` (vehicle_rig, minimal generated-PNG fixture assets, simple `HIDDEN → ENTERING → IDLE → EXITING` profile). Proves: (1) add definition JSON, (2) add asset fixture, (3) add behavior JSON, (4) registry discovers it, (5) validates it, (6) manager spawns it, (7) runtime executes its transitions, (8) exits/disposes cleanly — with **no** file under `src/core/` or `src/world/` modified. Evidence: sha256 snapshot of `src/core/` + `src/world/` taken before implementation (`/tmp/phase2-protected-baseline.sha256`, also copied to `docs/` evidence in the report) and re-verified after; registry output, spawn result, FSM trace, and disposal result recorded in `docs/PHASE-2-IMPLEMENTATION-REPORT.md`. The vendor files live permanently in the repo as the regression fixture (they are the repeatable proof, not throwaway scratch).

## 12. Performance / resources

- No new Pixi display objects per frame (actors build their sprites once at creation; per-frame work is numeric + texture swaps from pre-sliced frames).
- Textures cached in `PIXI.Assets`, shared across instances of the same character; actors never unload shared textures on destroy.
- Completed actions removed from the active list each tick; no timers/listeners created by the runtime (only the shared `dt`); no independent game loops.
- Stress test (in `character-manager.test.ts` + a runtime smoke run): 50× spawn/remove cycles; assert active-instance count returns to 0 and no growth in retained instance references. Memory stability over long sessions is **NOT** claimed without measurement — the stress test measures instance-count/leak-freedom only, and the report will mark heap stability NOT VERIFIED.

## 13. Runtime verification

- `npm test`, `npx tsc --noEmit`, `npm run build` (full: tsc + vite + electron tsc).
- Web dev server smoke + `vite preview` smoke.
- Electron production build under `xvfb-run` + CDP (as Phase 1): launch with `?chardev=1`, enter world, spawn each of the 4 characters via the dev panel, capture screenshots + `window.__game` diagnostics (FSM state per character, exit observed), spawn the extensibility character, remove all. Screenshots saved under `docs/`.
- FPS: **NOT VERIFIED** (same software-rendering caveat as Phase 1 — no claim will be made).

## 14. Docs to produce / update

- `docs/PHASE-2-IMPLEMENTATION-PLAN.md` (this file)
- `docs/PHASE-2-IMPLEMENTATION-REPORT.md`
- `docs/PHASE-2-ASSET-DECISIONS.md`
- `docs/CHARACTER-FRAMEWORK.md`
- `docs/BEHAVIOR-PROFILE-SPEC.md`
- `docs/ADDING-A-CHARACTER.md` (rewrite to the implemented workflow)
- `docs/TESTING.md` (add Phase 2 tests)
- `src/characters/README.md` (update from Phase 1 status)

## 15. Risks

1. **No git repo in v3** — no `git diff` evidence; mitigated with sha256 snapshots (baseline taken 2026-12-11, see §11).
2. **Pixi headless in node tests** — `PIXI.Texture.EMPTY` / `PIXI.Sprite` construction without a renderer is expected to work (no GL context needed for object construction), but if it does not, rig-integration tests fall back to a minimal texture-like injection seam in the factory (loader returns `PIXI.Texture`); the fallback will be recorded, not hidden.
3. **Vehicle visual fidelity** — simplified shared vehicle actor may look plainer than v2's calibrated rigs (wheel placement is fractional, no exhaust/headlight). Accepted for Phase 2; visual check via screenshots will confirm acceptability, and the gap is documented.
4. **`import.meta.glob` + tsx** — glob is Vite-only; unit tests use `fromEntries()` with direct JSON imports instead, and the loader module is verified via the production build + runtime smoke test, not unit tests.
5. **Software-rendering FPS** — same as Phase 1; no FPS claim.
6. **Foodpanda sheet vs chassis** — decided chassis (see §4); if screenshots show the chassis art reads poorly as the "rush" animation, the decision is revisited in Phase 3 with evidence, not silently changed.
