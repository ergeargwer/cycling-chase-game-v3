# Phase 2 — Character Framework: Implementation Report

- **Date:** 2026-12-11
- **Status: COMPLETE** — all Phase 2 acceptance criteria met (see §8). Two bugs
  found by runtime verification were fixed with regression tests (§7).
- **v3 repo:** `~/workspace/cycling-chase-game-v3` — **no git repo exists here**,
  so change evidence uses sha256 snapshots, not `git diff` (§6).
- **v2 audit copy:** `~/workspace/cycling-chase-game-v2-audit`, commit
  `2fcbd334f3740952ec8fcb25998d953d6fbdef9b` — **untouched** (verified:
  `git status --porcelain` empty, HEAD `2fcbd33`).

## 1. Summary

Phase 2 delivers a data-driven character framework: `CharacterDefinition` JSON
+ JSON Schema, a validated frozen `CharacterRegistry`, a hybrid behavior
engine (FSM in JSON, execution in TypeScript, no executable code in JSON),
shared creature/vehicle actor rigs, a lifecycle `CharacterManager`, the first
four characters (shiba, grandma, foodpanda, ambulance) each with a distinct
FSM, a dev-only character test panel, and a passing extensibility acceptance
test with a fifth character (`night-market-vendor`) added by data alone.
89/89 unit tests pass, TypeScript + production build pass, and the Electron
runtime smoke test verified all five characters rendering, progressing
through their FSMs, and exiting cleanly with zero console errors.

## 2. Architecture delivered

Modules (all under `src/characters/` unless noted):

| Module | Role |
|---|---|
| `CharacterDefinition.ts` | Definition types (discriminated rig unions, no `any`) + validator |
| `behavior-profile.ts` | Behavior-profile types + validator |
| `validation.ts` | Shared validation helpers (file/field/expected/actual issues) |
| `ActionRegistry.ts` | Closed set of 6 actions, deterministic, shared-dt only |
| `BehaviorRuntime.ts` | Deterministic FSM runtime (pure TS, no Pixi/DOM) |
| `CharacterRegistry.ts` | Validated, frozen, read-only registry |
| `character-config-loader.ts` | Vite `import.meta.glob` discovery (dev + prod) |
| `CharacterFactory.ts` | rigType → actor; `PIXI.Assets` loading, refcounted unload |
| `CreatureCharacterActor.ts` | `creature_sheet` actor (shiba) |
| `VehicleCharacterActor.ts` | ONE shared `vehicle_rig` actor (grandma/foodpanda/ambulance) |
| `CharacterManager.ts` | Spawn/update/event/remove lifecycle |
| `CharacterActor.ts` | Phase 1 rider contract + new `ChaserActor` interface |
| `src/ui/CharacterDevPanel.ts` | Dev-only test panel (list/spawn/position/event/state/remove) |
| `scripts/generate-asset-manifest.mjs` | Regenerates the asset manifest from `public/assets/characters` |

Data flow per frame: `GameLoop → Game.onFrame → WorldManager.update(dt)`
(unchanged) and `CharacterManager.update(dt)` (RUNNING only) → per ACTIVE
instance `BehaviorRuntime.update(dt)` → actions drive the actor
(`setPosition`/`setVisible`/`playAnimation`) → `actor.update(dt)`.
No new display objects per frame; no independent loops/timers in the
framework; all time comes from the shared frame delta.

**Protected-file rule:** `src/world/` is byte-identical to the pre-Phase-2
baseline (sha256 diff empty). `src/core/` differs in exactly one file,
`Game.ts` — the single documented generic wiring point (registry-driven
`CharacterManager` creation, per-frame `update(dt)`, `removeAll()` on
exit/destroy, dev-panel wiring). It contains zero character ids and zero
character-specific branches; the extensibility test greps `src/core/` +
`src/world/` for character ids and framework references to enforce this.
Evidence: `docs/phase-2-protected-baseline.sha256` (taken before any Phase 2
code) vs `docs/phase-2-protected-after.sha256` (diff = only `Game.ts`).

## 3. Character integration

| Character | Rig | Asset validation | FSM | Runtime verification |
|---|---|---|---|---|
| shiba | creature_sheet | PASS (run/attack sheets, 8 f/4 f) | HIDDEN→ENTERING→APPROACH→CHASE→ESCAPE→EXITING | PASS — rendered running beside rider; full lifecycle observed live (ENTERING→APPROACH→CHASE→ESCAPE→auto-removed ~38 s); `attack` animation loadable, no combat |
| grandma | vehicle_rig | PASS (chassis ×2, wheel) | HIDDEN→ENTERING→CRUISING→TURBO→EXITING | PASS — rendered on trike; CRUISING observed; TURBO is a visual state only |
| foodpanda | vehicle_rig | PASS (chassis ×3 incl. alt, wheel; sheets copied but not loaded — see §4) | HIDDEN→ENTERING→OVERTAKING→CRUISING→EXITING | PASS — rendered on scooter; OVERTAKING observed |
| ambulance | vehicle_rig | PASS (chassis ×2, wheel) | HIDDEN→ENTERING→SIREN_DRIVE→WARNING_FLASH→EXITING | PASS — rendered; SIREN_DRIVE observed; beacon flashes (visual only, no audio) |

All four spawn at their configured positions, become visible on `spawn`,
move left at their profiled speeds, and exit via the `exit` action
(manager auto-removes them; `activeCount` returns to 0).

## 4. Asset decisions

Full reasoning: `docs/PHASE-2-ASSET-DECISIONS.md`. Headlines:

- v3 had **no** chaser assets before Phase 2; the four sets were copied from
  the v2 audit copy into `public/assets/characters/modern/` (copy only, v2
  untouched). Nothing was missing; nothing was invented.
- shiba: `creature_sheet`, sheet geometry from v2 `SHIBA_SHEET_SPEC`
  (cell 384×384, 4 cols, content 220/384, baseline 356/384), height 108.
- grandma/ambulance: `vehicle_rig`, heights 222/355.
- **foodpanda: `vehicle_rig` is authoritative.** The manifest `rigType` is
  `vehicle_rig` and the v2 vehicle-rig bundle lists the chassis parts
  (incl. `chassis_chase_alt` as the 2nd pedal frame). The `run-sheet.png` /
  `attack-sheet.png` also exist (v2 creature-actor pilot spec) but are **not
  loaded** in v3 — the definition lists only the four chassis/wheel files.
  The sheets are copied to disk as reference so the decision can be
  revisited with evidence.
- The full v2 vehicle-rig layout tables (per-character wheel coordinates,
  exhaust, headlights, particle pools) were **not** ported. Phase 2 uses a
  simplified shared vehicle actor with fractional wheel placement,
  calibrated by eye. Screenshots show the placement reads correctly
  (wheels sit in the wheel wells); per-character calibration is Phase 3+
  work if needed. No asset was stretched: chassis scale is uniform to the
  Art Bible height.
- All definitions set `"audioProfile": null` — no audio assets exist; the
  ambulance siren is visual only.

## 5. Behavior engine (as implemented)

- **Conditions:** `event`, `timerElapsed`, `actionCompleted`,
  `distanceReached`, `always` — closed set, registered + validated.
- **Actions:** `setVisibility`, `setPosition`, `move`, `playAnimation`,
  `wait`, `exit` — closed set, typed params, deterministic
  completion/cancellation, shared delta time only.
- **Runtime rules:** at most one transition per tick; priority order
  (higher first), stable declaration-order tie-break; state `timeoutSec` /
  `timeoutTo` checked before table transitions; self-transitions rejected
  unless `allowSelf: true`; pending events cleared on state change;
  unfinished actions cancelled on transition; `reset()`/`dispose()`
  idempotent; read-only diagnostics (character id, current state, state
  elapsed, active actions, last transition, error). Deterministic for
  identical inputs (unit-tested).
- **Security:** JSON contains no executable code. No `eval`, no
  `new Function`, no dynamic code execution, no script loading from JSON, no
  unrestricted property access, no arbitrary module imports from JSON.
  Action/condition identifiers map to explicitly registered TS
  implementations; unknown identifiers fail validation before runtime use.

## 6. Extensibility acceptance test (evidence)

Fifth character `night-market-vendor` (vehicle_rig, ambient, generated-PNG
fixture assets, simple `HIDDEN → ENTERING → IDLE → EXITING` profile):

1. ✅ Add `CharacterDefinition` JSON — `src/config/characters/night-market-vendor.json`
2. ✅ Add asset fixture — `public/assets/characters/modern/night-market-vendor/*.png`
3. ✅ Add behavior profile JSON — `src/config/characters/behaviors/night-market-vendor.json`
4. ✅ Registry discovers it — unit test + runtime: registry lists
   `night-market-vendor:vehicle_rig` (5 ids total in the built app)
5. ✅ Validates it — `CharacterRegistry.fromEntries` accepts it; invalid
   variants rejected by the same validators
6. ✅ `CharacterManager` spawns it — runtime: `night-market-vendor-5`,
   ENTERING, visible, at (1126, 600)
7. ✅ `BehaviorRuntime` executes its transitions — runtime: ENTERING → IDLE
   → auto-removed (its 2 s sim lifecycle completed inside the 12 s observation window)
8. ✅ Exits/disposes cleanly — `activeCount` 0 after removal; host children 0
- **No files under `src/core/` or `src/world/` modified for the vendor:**
  the sha256 comparison (§2) shows the only core change in all of Phase 2
  is the documented generic `Game.ts` wiring, and `src/world/` is
  byte-identical to baseline. The automated test
  (`src/tests/character-extensibility.test.ts`) greps both trees for
  character ids and framework references on every `npm test` run.
- The vendor files stay in the repo permanently as the regression fixture.

## 7. Bugs found and fixed during verification

1. **Loader glob matched the JSON Schemas.** `import.meta.glob` over
   `src/config/characters/*.json` picked up `character-definition.schema.json`
   and `behavior-profile.schema.json`, which are not character definitions,
   and the registry load failed. The game correctly kept running without
   characters (`[characters] registry failed to load` in the console — the
   fail-safe worked as designed). Fix: skip `*.schema.json` in the loader.
2. **`move` actions compounded displacement.** The action re-read its start
   position from the runtime context every tick, so each tick added the full
   elapsed distance again from the current position — characters flew
   thousands of px off-screen (shiba reached x = −12994 in the first run).
   Fix: capture the start position once at action `start()`. Regression
   test added: `runtime: move advances linearly from its start position
   (no compounding)`. Second runtime run confirmed sane positions
   (shiba mid x = 750, foodpanda x = 520, ambulance x = 724 — all on-screen).
3. **Float note (not a bug):** 0.1 added ten times is 0.9999999999999999, so
   a 1.0 s action completes one tick late under 0.1 s steps. Expected
   floating-point behaviour; the regression test documents it.

## 8. Validation table

| Check | Result |
|---|---|
| Character-definition tests (13) | PASS |
| Behavior-profile tests (14) | PASS |
| Registry tests (8) | PASS |
| Behavior-runtime tests (14) | PASS |
| Character-manager + rig tests (13) | PASS |
| Extensibility tests (4) | PASS |
| Phase 1 tests (23, regression) | PASS |
| **Unit tests total** | **PASS — 89/89** (`npm test`) |
| TypeScript (`tsc --noEmit`, both configs) | PASS |
| Production build (`npm run build`) | PASS — all 5 character ids present in the built bundle; all asset dirs copied to `dist/` |
| Web runtime (`vite preview`, HTTP 200) | PASS — index + shiba sheet served |
| Electron runtime (prod build, Xvfb + CDP) | PASS — registry loads, world RUNNING, all 5 characters spawn / progress FSM / remove, shiba full lifecycle auto-removal observed, 0 console errors; screenshots `docs/phase-2-*.png`, log `docs/phase-2-runtime-log.json` |
| Resource stress (50× spawn/remove) | PASS — instance count and host children return to 0 (unit test). Heap stability NOT VERIFIED (no long-run measurement) |
| 60 FPS | NOT VERIFIED (software rendering; same caveat as Phase 1) |
| Real BLE | NOT VERIFIED |

## 9. Files created and modified

**Created — code (13):** `src/characters/CharacterDefinition.ts`,
`behavior-profile.ts`, `validation.ts`, `ActionRegistry.ts`,
`BehaviorRuntime.ts`, `CharacterRegistry.ts`, `character-config-loader.ts`,
`vite-glob.d.ts`, `CharacterFactory.ts`, `CreatureCharacterActor.ts`,
`VehicleCharacterActor.ts`, `CharacterManager.ts`, `src/ui/CharacterDevPanel.ts`.

**Created — config/data (14):** `src/config/characters/{shiba,grandma,
foodpanda,ambulance,night-market-vendor}.json`,
`src/config/characters/behaviors/{shiba,grandma,foodpanda,ambulance,
night-market-vendor}.json`, `character-definition.schema.json`,
`behavior-profile.schema.json`, `asset-manifest.json`,
`scripts/generate-asset-manifest.mjs`.

**Created — tests (6):** `src/tests/character-definition.test.ts`,
`behavior-profile.test.ts`, `character-registry.test.ts`,
`behavior-runtime.test.ts`, `character-manager.test.ts`,
`character-extensibility.test.ts`.

**Created — assets (copied from v2, 17 files):**
`public/assets/characters/modern/{shiba,grandma,foodpanda,ambulance}/*.png`
+ generated vendor fixtures (3 files).

**Created — docs (7 + evidence):** `docs/PHASE-2-IMPLEMENTATION-PLAN.md`,
`docs/PHASE-2-IMPLEMENTATION-REPORT.md` (this file),
`docs/PHASE-2-ASSET-DECISIONS.md`, `docs/CHARACTER-FRAMEWORK.md`,
`docs/BEHAVIOR-PROFILE-SPEC.md`, `docs/phase-2-runtime-log.json`,
`docs/phase-2-*.png` (11 screenshots), `docs/phase-2-protected-baseline.sha256`,
`docs/phase-2-protected-after.sha256`.

**Modified (4):** `src/core/Game.ts` (generic character wiring only — see §2),
`src/characters/CharacterActor.ts` (added `ChaserActor` interface; rider
contract untouched), `src/characters/README.md`,
`src/config/characters/_template.new-character.json` (new schema shape),
`src/renderer/index.html` (`#char-dev` container), `src/renderer/styles.css`
(dev-panel styles), `docs/ADDING-A-CHARACTER.md` (rewritten to the
implemented workflow), `docs/TESTING.md` (Phase 2 sections).

**Not modified:** `src/world/` (byte-identical), v2 audit copy (clean),
all other `src/core/` files.

## 10. Known limitations

1. **FPS / load time under software rendering** — same as Phase 1; needs a
   real-GPU re-measure before any performance claim.
2. **Vehicle wheel calibration** — fractional estimates, not the v2 layout
   tables; screenshots look right, but no per-character calibration was done.
3. **Foodpanda sheets unused** — `run-sheet.png`/`attack-sheet.png` are on
   disk but not loaded (chassis is authoritative); revisit with evidence if
   the chassis motion reads poorly.
4. **Dev panel is DOM + polling** (500 ms refresh) — dev-only, acceptable;
   not a production UI.
5. **Long-session heap stability NOT VERIFIED** — only instance-count
   leak-freedom was measured.
6. **No git repo in v3** — change evidence is sha256 snapshots, not diffs.
7. **Only 4 of 12 chasers converted** — bear, godzilla, redlady, jiangshi,
   alien, dumptruck, firetruck, bikini still need definition + behavior
   JSON (same workflow; bear needs the sheet-vs-chassis decision first).
8. **Registry failure disables all characters** (fail-loud by design) — a
   single bad definition blocks the whole registry; per-character skip with
   a warning was considered and rejected (silent skips hide errors).

## 11. Phase 3 readiness

The framework is ready for the Encounter Director: it can already spawn any
registered character by id, drive its FSM, dispatch events, read diagnostics,
and remove it — all through data, with no core/world changes per character.
What Phase 3 still needs to build (NOT implemented here): EncounterDirector,
EncounterRegistry, weighted event selection, random encounter scheduling,
multi-character interaction, AdaptiveDifficultyController, ThreatEvaluator,
RecoveryController, dynamic weather, boss/special encounters, trainer
resistance control. No Phase 3 code, placeholder, or fake was added in
Phase 2.
