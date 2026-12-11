# Character Framework (Phase 2)

How characters work in v3: data-driven definitions, a validated registry, a
hybrid behavior engine, shared actor rigs, and a lifecycle manager. No
character-specific code exists in `src/core/` or `src/world/`.

## 1. Big picture

```
JSON (data)                          TypeScript (code)
─────────────────────────────        ─────────────────────────────
src/config/characters/*.json         CharacterRegistry (validate + freeze)
  id, name, role, rigType, rig,      CharacterFactory (rigType -> actor)
  assets, behaviorProfile,           BehaviorRuntime (FSM + actions)
  threat, envs, display,             ActionRegistry (closed action set)
  spawn rules, tags, audio           CharacterManager (spawn/update/remove)
src/config/characters/behaviors/     CreatureCharacterActor (creature_sheet)
  *.json (FSM states/transitions/    VehicleCharacterActor (vehicle_rig)
  conditions/actions)                CharacterDevPanel (dev-only UI)
src/config/characters/asset-manifest.json (generated asset list)
```

Per frame (world screen, RUNNING only): `Game.onFrame` → `WorldManager.update(dt)`
(world, unchanged) and `CharacterManager.update(dt)` → each ACTIVE instance:
`BehaviorRuntime.update(dt)` (FSM + actions) → actions drive the actor
(`setPosition` / `setVisible` / `playAnimation`) → `actor.update(dt)`.

## 2. CharacterDefinition

`src/characters/CharacterDefinition.ts` + JSON Schema
`src/config/characters/character-definition.schema.json` (Draft 2020-12).
Required fields: `id` (`^[a-z][a-z0-9-]*$`; `rider` is reserved — the player
rider is not a chaser), `name`, `shortName`, `role` (`chaser|ambient`),
`rigType` (`creature_sheet|vehicle_rig`), `rig` (discriminated union — see
below), `assetKey`, `assets.parts`, `behaviorProfile` (`behaviors/<id>.json`),
`threatLevel` (1–5), `allowedEnvironments` (subset of the 12 environment ids),
`encounterTypes` (`ambient|chase|traffic|multi|special`), `display`
(`height > 0`, `anchorX/Y` in [0,1]), `spawnRules` (`allowedPositions` from
the 8-position enum, `minDistance >= 0`, `cooldown >= 0`),
`interactionTags`, optional `audioProfile` (`string|null`; `null` in Phase 2
— no audio assets exist).

Rig settings (discriminated union, no `any`):
- `creature_sheet`: `cellWidth, cellHeight, cols, runFrames, runFps,
  attackFrames, attackFps, contentHeightRatio, baselineRatio`.
- `vehicle_rig`: `chassisChase, chassisAggressive, chassisAlt?,
  wheel, frontWheelXRatio, rearWheelXRatio, wheelYRatio, wheelRadiusRatio,
  beacon ('none'|'amber'|'red_blue')`.

Validation (`validateCharacterDefinition`) rejects: missing fields, bad ids,
duplicate ids (registry level), rigType/rig mismatch, bad threat/display,
unknown environments, unknown properties (at every level), missing asset
files (checked against `asset-manifest.json`), rig-referenced parts missing
from `assets.parts`, and behavior-profile problems (validated together, id
must match). Every issue names file / field / expected / actual.

## 3. Registry

`CharacterRegistry.fromEntries(entries, { knownEnvironmentIds, assetExists })`
validates everything and builds a frozen, read-only registry (definitions
deep-copied + `Object.freeze`; `getAll()` returns a frozen array). Any
invalid entry aborts the load loudly — nothing is silently skipped.
`get(id)` throws for unknown ids, naming the registered ids.

Browser discovery (`character-config-loader.ts`) uses Vite
`import.meta.glob` (eager) over `src/config/characters/*.json` (skipping
`_template.*`, `asset-manifest.json`, `*.schema.json`) and
`behaviors/*.json`. It works in dev and in the production build (verified:
all five ids are present in the built bundle). There are no runtime
filesystem assumptions in the renderer; asset existence is checked against
the generated `asset-manifest.json` (regenerate with
`node scripts/generate-asset-manifest.mjs` after changing character assets).

## 4. Hybrid behavior engine

JSON defines: identity, rig, assets, display, environments, threat, spawn
constraints, behavior-profile ref, FSM states/transitions/conditions, action
identifiers + params, timeouts, initial state. TypeScript implements:
registry, validation, FSM runtime, transition evaluation, action registry,
actor creation, animation/movement control, lifecycle, disposal.

**Security:** JSON never contains executable code. No `eval`, no
`new Function`, no dynamic code execution, no script loading from JSON, no
unrestricted property access, no arbitrary module imports from JSON. Action
and condition identifiers map to explicitly registered TS implementations
only; unknown identifiers fail validation before any runtime use.

### Conditions (closed set)

`event {name}`, `timerElapsed {seconds}`, `actionCompleted {actionId}`,
`distanceReached {distancePx}`, `always {}`.

### Actions (closed set)

`setVisibility {visible}`, `setPosition {x?, y?}`, `move {speedPxPerSec,
direction, durationSec?}`, `playAnimation {name, loop?}`, `wait
{durationSec}`, `exit {}`. All run on the shared frame delta — no timers,
no loops, no randomness. `move` without `durationSec` runs until the state
exits (cancelled by the runtime). `exit` requests instance removal via the
manager. Actions are deterministic and cancellable with cleanup; completed
action ids are recorded per state for `actionCompleted` conditions.

### BehaviorRuntime

Pure TS (no Pixi/DOM). `start()` enters the initial state and runs entry
actions once; `update(dt)` advances actions, accumulates state time and
travelled distance, checks the state's `timeoutSec`/`timeoutTo`, then
evaluates transitions (explicit `priority`, higher first; stable
declaration-order tie-break; **at most one transition per tick**). On
transition: exit actions run, unfinished actions are cancelled, pending
events are cleared (no stale triggers), entry actions of the new state run
once. Self-transitions are rejected unless `allowSelf: true`.
`sendEvent(name)` queues an external event for the next tick.
`reset()` / `dispose()` are idempotent. Read-only diagnostics:
characterId, current state, state elapsed, active action ids, last
transition, error. Identical inputs → identical state traces (unit-tested).

## 5. Actors

`ChaserActor` interface (`src/characters/CharacterActor.ts`): `characterId`,
`root`, `update(deltaSeconds)`, `setPosition`, `getPosition`, `setVisible`,
`playAnimation`, `getCurrentAnimation`, `getVisualHeight`, `destroy()`
(idempotent; `update` is a no-op after destroy).

- `CreatureCharacterActor` — slices run/attack sheets into per-cell frame
  textures once (no per-frame allocation), advances frames manually from
  the shared delta. Animations: `run`, `attack` (loaded/exposed; no
  combat/collision mechanics).
- `VehicleCharacterActor` — **one shared class** for grandma, foodpanda,
  ambulance (and future vehicles). Chassis swap (`chase`/`aggressive`),
  optional `chassisAlt` pedal alternation, two rotating wheels (speed
  derived from measured movement), bob while moving, procedural beacon
  overlay. Animations: `chase`, `aggressive`, `siren`. No per-character
  vehicle subclasses exist.

`CharacterFactory` selects the actor from the validated `rigType` and loads
textures via `PIXI.Assets` (cache-first, alias `phase2:<id>:<part>`).
Textures are shared-owned by `PIXI.Assets`; actors destroy only their own
sprites/containers. The factory refcounts instances and unloads a
character's textures only when its last instance is gone. A load failure
throws naming the exact asset path.

## 6. CharacterManager

`spawn(definitionId, { position, x, y, environmentId? })` — validates the id
and the spawn position against the definition, creates the actor + runtime,
adds the actor root to the host container (the world's `gameLayer`, passed
in by `Game`), starts the runtime, sends the `spawn` event, and returns a
unique instance id. Any failure destroys partial resources and throws an
actionable error — no broken instance is left behind.

Lifecycle: `CREATED → INITIALIZING → ACTIVE → EXITING → DESTROYED`.
`update(dt)` drains pending removals, updates each ACTIVE instance's runtime
+ actor, and queues instances that requested exit. `sendEvent(instanceId,
name)`, `remove(instanceId)`, `removeAll()`, `getActiveCharacters()`
(read-only frozen views), `getDiagnostics(instanceId)`. No mutable runtime
state is ever written into the shared frozen definitions.

## 7. Game integration (the one generic wiring point)

`src/core/Game.ts` (only core file that references the framework) creates
the `CharacterManager` from `loadCharacterRegistry()` with host
`world.scene.gameLayer`, calls `manager.update(dt)` while RUNNING, and calls
`removeAll()` on exit-to-menu and destroy. It contains **zero character
ids and zero character-specific branches** — verified by the extensibility
test, which greps `src/core/` and `src/world/` for character ids and
framework references. `src/world/` is untouched by Phase 2. If the registry
fails to load, the game logs the error and runs without characters (the
world never breaks because of a bad character file).

## 8. Dev-only character test panel

`src/ui/CharacterDevPanel.ts` + `#char-dev` in `index.html`. Enabled only
in Vite dev mode or with `?chardev=1` (explicit opt-in; off by default in
production). Lists registered characters (id + rig), spawns the selected
character at a chosen spawn position, sends behavior events, shows live FSM
state / elapsed / position per instance, removes one/all. This is **not**
the Encounter Director: no scheduling, no weighting, no multi-character
interaction.

## 9. First four characters

| Character | Rig | FSM | Notes |
|---|---|---|---|
| shiba | creature_sheet | HIDDEN→ENTERING→APPROACH→CHASE→ESCAPE→EXITING | roadside entry, `run`, short chase, clean exit; `attack` loadable, no combat |
| grandma | vehicle_rig | HIDDEN→ENTERING→CRUISING→TURBO→EXITING | controlled cruise; TURBO = temporary aggressive visual state (demo, not difficulty) |
| foodpanda | vehicle_rig | HIDDEN→ENTERING→OVERTAKING→CRUISING→EXITING | overtake-style movement, no interaction with other characters |
| ambulance | vehicle_rig | HIDDEN→ENTERING→SIREN_DRIVE→WARNING_FLASH→EXITING | siren-drive visual state + warning-light flashing; no audio, no traffic AI |

## 10. Deliberately NOT implemented (Phase 3+)

EncounterDirector, EncounterRegistry, weighted event selection, random
encounter scheduling, multi-character interaction, AdaptiveDifficultyController,
ThreatEvaluator, RecoveryController, dynamic weather, boss/special encounters,
trainer resistance control. None of these exist even as placeholders.
