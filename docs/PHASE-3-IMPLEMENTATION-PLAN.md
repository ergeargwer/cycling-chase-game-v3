# Phase 3 — Encounter Director: Implementation Plan

- **Date:** 2026-12-11
- **Status:** Plan (written before any Phase 3 code; implementation follows this plan)
- **Baseline:** Phase 1 complete (23/23 tests) + Phase 2 complete (89/89 tests, Electron verified). v3 has no git repo; change evidence uses sha256 snapshots (§11).
- **v2 audit copy:** `~/workspace/cycling-chase-game-v2-audit`, commit `2fcbd33` — READ-ONLY; verified clean before work started. No v2 assets are needed (all four characters already exist in v3).

## 1. Existing architecture (verified by inspection, Step 1 audit)

| Component | Actual API (read from source, not assumed) |
|---|---|
| `CharacterManager.spawn(definitionId, ctx)` | async; throws on unknown id / disallowed `SpawnPosition` / non-finite coords / actor failure; cleans up partial instances. `ctx = { position, x, y, environmentId? }`. Returns unique `instanceId`. |
| `CharacterManager.update(dt)` | Drains pending removals, advances each ACTIVE instance's `BehaviorRuntime`, auto-removes on exit request. `remove(id)`, `removeAll()`, `getActiveCharacters()`, `getDiagnostics(id)`, `activeCount`. |
| `CharacterRegistry` | `fromEntries(inputs, { knownEnvironmentIds, assetExists })`; frozen deep copies; `get(id)` throws with registered list; `has(id)`; `ids`; `getAll()`. |
| `BehaviorRuntime` | Deterministic FSM; `start()`, `update(dt)`, `sendEvent(name)`, `reset()`, `dispose()`; diagnostics `{ characterId, currentState, stateElapsedSec, activeActionIds, lastTransition, error }`. No timers, no randomness, no Pixi. |
| `EnvironmentManager` / `EnvironmentConfig` | 12 env ids: `shiba, bear, godzilla, redlady, jiangshi, alien, dumptruck, foodpanda, grandma, ambulance, firetruck, bikini`. `WorldManager.switchEnvironment(id)` emits `world:environment-changed`; `currentEnvironmentId` public. |
| `FitnessDataAdapter.snapshot()` | `{ power, cadence, heartRate: number \| null, targetPower, speedKmh, isConnected, isSimulated, isStale, source: 'sim' \| 'ble', lastUpdateTimestamp }`. `STALE_AFTER_MS = 3000`. No resistance/ERG writes anywhere. |
| `Game.ts` (approved generic wiring) | Single `GameLoop` handler `onFrame(dt)` calls `world.update(dt)` then `characterManager.update(dt)` when RUNNING; `exitToMenu` calls `characterManager.removeAll()`; `switchEnvironment` delegates to `world.switchEnvironment`; `resolveSpawnPosition(position)` maps the generic `SpawnPosition` enum to screen coords; `window.__game` and dev-only `window.__characters = { manager }` exposed. Contains zero character ids. |
| `GameLoop` | dt clamped to `MAX_DELTA_SEC = 0.1`; pause re-bases the clock (no catch-up jump). All director timing must come from this dt. |
| `EventBus` | Typed map; Phase 1 events only. The director does **not** extend it — it exposes its own listener set (`onEvent`), so no `src/core/` event-map change is needed. |
| Character data (audited) | shiba: envs `[shiba, bear]`, types `[chase, ambient]`, positions `[RIGHT_ROADSIDE, REAR, FRONT_SIDE]`, cooldown 30, threat 2. grandma: `[grandma, jiangshi]`, `[chase, ambient]`, `[REAR, RIGHT_ROADSIDE, FRONT_SIDE]`, cooldown 45, threat 3. foodpanda: `[foodpanda, shiba]`, `[chase, traffic]`, `[REAR, FRONT_SIDE, RIGHT_ROADSIDE]`, cooldown 30, threat 2. ambulance: `[ambulance, foodpanda]`, `[chase, traffic]`, `[REAR, FRONT_FAR, FRONT_SIDE]`, cooldown 60, threat 4. |

**Key constraint discovered in audit — shared-environment rule for multi-character encounters.** Two characters can only appear together in an environment both allow. Valid pairs among the four: shiba+foodpanda in `shiba`; foodpanda+ambulance in `foodpanda`. All other pairings have an empty environment intersection and are rejected by validation. The shipped two-character encounter therefore uses shiba+foodpanda in `shiba`.

**Architectural gap note.** There is no per-frame hook for a subsystem below `Game`, and `WorldManager` must stay character/encounter-agnostic. The gap is closed the same way Phase 2 closed it: wiring at the `Game` level (the loop owner), which already calls `world.update(dt)` and `characterManager.update(dt)`. `Game.ts` gains only generic director wiring (create from registries, `update(dt)` when RUNNING, `notifyEnvironmentChanged(id)` on switch, `stop()` on exit/destroy, dev-only `window.__encounters` handle). No character ids, no encounter ids, no per-encounter branches in `Game.ts` — verified by the existing extensibility grep test plus a new encounter grep test.

## 2. Proposed system (modules, all under `src/encounter/` unless noted)

```
src/encounter/
  EncounterDefinition.ts   # EncounterDefinition types + validateEncounterDefinition(raw, ctx)
                           #   ctx carries CharacterRegistry cross-checks (see §3)
  EncounterRegistry.ts     # fromEntries(): validates, rejects duplicates, frozen read-only registry
  AdaptiveDifficulty.ts    # D1..D5 from fitness snapshots; deterministic fallback; history ring
  ThreatManager.ts         # warning requirement, reaction window, intensity caps, max counts
  EncounterScheduler.ts    # eligibility filtering, weighted selection (seeded RNG), cooldowns,
                           #   per-character cooldown respect, next-encounter timing
  SpawnPlanner.ts          # spawn-plan resolution (position -> coords via injected resolver),
                           #   stagger delays, same-position separation rule
  InteractionCoordinator.ts# one active encounter instance: pending spawns, shared exit,
                           #   early resolution, cleanup, history recording
  EncounterDirector.ts     # orchestrator: suspense state machine, update(dt), env-change policy,
                           #   start/stop/destroy, diagnostics, event listeners, dev hooks
  encounter-config-loader.ts # Vite import.meta.glob discovery (dev + prod), like character loader
  rng.ts                   # mulberry32 seeded RNG (pure, testable)
src/config/encounters/
  encounter-definition.schema.json  # JSON Schema Draft 2020-12 (editor/IDE contract)
  shiba-roadside-chase.json         # single-character
  grandma-trike-chase.json          # single-character (grandma envs; makes recovery reachable)
  shiba-foodpanda-rush.json         # two-character (multi)
  ambulance-siren-warning.json      # warning / anticipation
  grandma-calm-cruise.json          # recovery / cooldown (RECOVERY-phase only)
src/ui/HUDManager.ts       # ADD: encounter status pill + setEncounterStatus(text) (change-only)
src/core/Game.ts           # ADD: generic director wiring only (see §1 gap note)
src/tests/
  encounter-definition.test.ts  encounter-registry.test.ts
  adaptive-difficulty.test.ts   encounter-director.test.ts
  encounter-scheduler.test.ts   (selection/cooldown/determinism unit tests)
docs/
  PHASE-3-IMPLEMENTATION-PLAN.md (this file)
  ENCOUNTER-SYSTEM.md            # architecture, data flow, state model, API contracts
  ENCOUNTER-DEFINITION-SPEC.md   # JSON schema, validation rules, authoring guide
  PHASE-3-IMPLEMENTATION-REPORT.md
```

Data flow per frame: `GameLoop → Game.onFrame → WorldManager.update(dt)` (unchanged) → `CharacterManager.update(dt)` (unchanged) → `EncounterDirector.update(dt)` → director reads the current fitness snapshot + environment id through injected providers → `AdaptiveDifficulty` (1 Hz evaluation) → `EncounterScheduler` (CALM timing / selection) → `InteractionCoordinator` (spawn execution via `SpawnPlanner` + `CharacterManager.spawn`, phase timers, shared exit) → diagnostics to HUD via `Game` (`setEncounterStatus`, change-only text). No new display objects per frame; no independent loops/timers anywhere (all time from shared dt; `CharacterManager.spawn` is async but the director never blocks the frame on it — pending spawns are tracked as state).

## 3. Encounter definition schema (summary; full spec in `docs/ENCOUNTER-DEFINITION-SPEC.md`)

```json
{
  "id": "shiba-foodpanda-rush",
  "name": "柴犬與外送員夾擊", "description": "…",
  "type": "multi",
  "characters": ["shiba", "foodpanda"],
  "spawnPlan": [
    { "characterId": "shiba", "position": "REAR", "delaySec": 0 },
    { "characterId": "foodpanda", "position": "FRONT_SIDE", "delaySec": 2.5 }
  ],
  "environments": ["shiba"],
  "weight": 1,
  "eligibility": { "minDifficulty": 2, "maxDifficulty": 5, "minSessionSec": 10, "allowedPhases": ["CALM"] },
  "intensity": { "base": 3, "peak": 3, "rampSec": 4 },
  "duration": { "minSec": 10, "maxSec": 16 },
  "cooldownSec": 45,
  "warning": { "required": false, "leadSec": 0 },
  "exitConditions": ["durationElapsed", "allCharactersExited"],
  "tags": ["multi", "chase"]
}
```

Validation rules (all enforced at load; any failure aborts the registry load loudly):

- `id` unique, pattern `^[a-z][a-z0-9-]*$`; no unknown top-level keys.
- `type` ∈ `chase | ambient | traffic | multi | recovery`. `characters`: 1–3 ids, no duplicates; every id must exist in the `CharacterRegistry`.
- **Environment compatibility (hard rule):** every `environments` entry must be in every listed character's `allowedEnvironments`. (This is what forces the shiba+foodpanda pairing above.)
- **Type compatibility:** for `type` ≠ `multi`/`recovery`, every character's `encounterTypes` must include `type`. For `multi`, every character must include `chase`. For `recovery`, every character must include `ambient`.
- `spawnPlan`: exactly one entry per listed character (same set, no extras); each `position` must be in that character's `spawnRules.allowedPositions`; `delaySec` ≥ 0; two entries sharing a position must be ≥ 0.5 s apart (stagger separation).
- `intensity`: integers 1–5, `peak >= base`; `rampSec` ≥ 0 and ≤ `duration.minSec`.
- `duration`: `minSec` ≥ 3, `maxSec` ≥ `minSec`, `maxSec` ≤ 60.
- `cooldownSec` ≥ 10 (major) — enforced ≥ 10 for all shipped definitions; recovery ≥ 5 is allowed by the validator only when `type === 'recovery'`? No — keep one rule: `cooldownSec` ≥ 5, and the *scheduler* enforces a global minimum gap of 10 s between major encounters. Simpler and testable.
- `warning`: `required` boolean; if `required`, `leadSec` ≥ 2.5 (minimum reaction window, ThreatManager floor); if not required, `leadSec` must be 0. ThreatManager additionally *forces* a warning (lead ≥ 2.5 s) for any encounter whose effective peak intensity is ≥ 4, even if the JSON says not required — safety beats authoring.
- `eligibility`: `minDifficulty`/`maxDifficulty` integers 1–5, min ≤ max; `minSessionSec` ≥ 0; `allowedPhases` non-empty ⊆ `CALM | RECOVERY` (encounters never schedule from other phases).
- `exitConditions`: non-empty ⊆ `durationElapsed | allCharactersExited`; `durationElapsed` is mandatory (every encounter ends by time even if characters never exit).
- `weight` > 0; `tags` array of non-empty strings.
- JSON never executes code: no `eval`/`new Function`/dynamic import; condition/action identifiers are the closed sets already validated in Phase 2 profiles. Encounter JSON contains only data; all behaviour resolves through registered TS implementations.

## 4. Suspense model

Director phases (single global state machine; one active encounter at a time):

```
CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY → CALM
```

- **CALM** — no active encounter. Scheduler counts down `timeToNextSec` (seeded-RNG pick in `[minGapSec, maxGapSec]` for the current difficulty; defaults 12–25 s, longer at D1). A manual `requestEncounter(id)` may jump the queue (still subject to eligibility rules unless `force` is used by dev tooling).
- **ANTICIPATION** — warning phase. Entered only when the selected encounter requires a warning (JSON `required`, or ThreatManager forces one for peak ≥ 4). HUD shows a warning pill for the full `leadSec` (≥ 2.5 s); no character spawns during it. If the environment changes to one incompatible with the pending encounter, ANTICIPATION is cancelled back to CALM.
- **ENCOUNTER** — spawn phase. `InteractionCoordinator` executes the `spawnPlan` stagger (each entry spawns at its `delaySec` via `CharacterManager.spawn` + the injected position resolver). Ends when all planned spawns have been attempted. A spawn failure aborts the whole encounter: already-spawned instances are removed, the encounter is recorded as `failed`, director enters RECOVERY.
- **CHASE** — characters active. Ends at 70% of the chosen duration (or earlier if all characters have exited → early resolution), then:
- **PEAK** — high-intensity window, the final 30% of the duration. Only entered when effective peak intensity ≥ 3; low-intensity encounters (peak ≤ 2) go CHASE → RECOVERY directly. PEAK is a *window*, not a spawn event: no new characters spawn in PEAK.
- **RECOVERY** — cooldown after an encounter ends (`cooldownSec` from the definition, minimum 10 s for major encounters). Only `recovery`-phase-eligible encounters may run here (the grandma calm cruise), at most one, and only in the first half of the recovery window. Then CALM.

Phase transitions are timer-driven from dt only; pause freezes them (director is only updated when the world is RUNNING). The director never spawns during PAUSED, and never spawns a character that would block the rider with no reaction window: every spawn uses the character's own `spawnRules.allowedPositions` (roadside/rear/front, never on top of the rider) and high-intensity encounters always pass through ANTICIPATION first.

## 5. Adaptive difficulty (D1–D5)

Inputs per snapshot: power, cadence, speed (derived), heart rate if available, `isStale`, `source`, `targetPower`. Evaluated at 1 Hz from a bounded 60-sample ring (power ratio + cadence); no per-frame allocation beyond the ring slot reuse.

- **Start level D2** (deterministic fallback baseline).
- **Degraded data:** `isStale === true`, or no fresh sample, → level is forced to D2 and step-ups are suspended until 10 s of fresh data. Missing HR is *not* degraded: HR is used only as a confidence signal, never as a difficulty input (no max-HR is known, so HR must not drive level changes).
- **Step up (+1, max D5):** 30 s average `power/targetPower ≥ 1.15` AND average cadence ≥ 75 AND ≥ 30 s since the last change AND < 4 encounters in the last 5 min.
- **Step down (−1, min D1):** 20 s average power ratio < 0.65 (rate-limited to one step per 15 s). A power drop never punishes the player: stepping down only reduces encounter intensity/frequency; it never adds resistance (the game writes no resistance commands at all) and never spawns a "punishment" encounter.
- **Caps (higher power ≠ unlimited spawning):** max base intensity by level D1–D5 = `[2, 3, 3, 4, 5]`; max concurrent characters D1 = 1, D2–D5 = 2; minimum gap between major encounters D1 = 25 s → D5 = 12 s; at most one active encounter ever. Encounter *eligibility* additionally filters by the definition's `minDifficulty`/`maxDifficulty`.
- **History:** bounded ring of the last 16 encounter outcomes `{ encounterId, startedAtSec, result: 'completed' | 'early-exit' | 'failed' | 'aborted-environment' }` plus per-character last-spawn timestamps. The scheduler respects each character's own `spawnRules.cooldown` (30/45/30/60 s) on top of the encounter `cooldownSec`.

## 6. Multi-character coordination

Coordination lives only in encounter definitions + `InteractionCoordinator`; the director contains no character ids. `spawnPlan` declares order, position and stagger; the coordinator:

1. Spawns entries in `delaySec` order (ties broken by declaration order).
2. Tracks `instanceId` per character; if one character's FSM exits early (auto-removal by `CharacterManager`), the other continues — no mid-encounter respawn.
3. Ends the encounter by the shared clock (`durationElapsed`) or when all characters have exited (`allCharactersExited`).
4. On end, removes any still-active instances (`manager.remove`), records the outcome, and hands the director to RECOVERY.

Character behaviour stays in Phase 2 profiles; the coordinator never sends FSM events to characters (their profiles run their own course) and never modifies a profile.

## 7. Environment handling

- Eligibility is evaluated against the *current* environment id at selection time.
- `notifyEnvironmentChanged(newId)` (called from `Game.switchEnvironment` after a successful switch):
  - Pending ANTICIPATION for an incompatible encounter → cancelled, back to CALM (warning cleared).
  - Active encounter incompatible with the new environment → aborted immediately: instances removed, outcome `aborted-environment`, RECOVERY with a short (10 s) cooldown.
  - Compatible active encounter → continues unchanged (characters keep their FSM state; no respawn, no repositioning).
  - CALM/RECOVERY timers are preserved across a switch.
- If the environment id is unknown to the encounter registry, no encounter is eligible (fail-closed).

## 8. Minimum viable encounter set (shipped)

| Encounter | Type | Characters | Envs | Intensity | Warning | Duration | Cooldown | Role |
|---|---|---|---|---|---|---|---|---|
| `shiba-roadside-chase` | chase | shiba | shiba, bear | base 2 / peak 3 | no | 8–14 s | 30 s | single-character |
| `grandma-trike-chase` | chase | grandma | grandma, jiangshi | base 2 / peak 3 | no | 8–14 s | 30 s | single-character; the CALM encounter that makes the grandma-environment recovery reachable in live play |
| `shiba-foodpanda-rush` | multi | shiba + foodpanda | shiba | base 3 / peak 3 | no | 10–16 s | 45 s | two-character, staggered 2.5 s |
| `ambulance-siren-warning` | traffic | ambulance | ambulance, foodpanda | base 4 / peak 5 | yes, 3 s | 10–16 s | 60 s | warning / anticipation |
| `grandma-calm-cruise` | recovery | grandma | grandma, jiangshi | base 1 / peak 1 | no | 10–16 s | 20 s | recovery-phase only |

Only the four validated characters are used. No new character assets, no audio prerequisite, no BLE resistance control.

## 9. Tests (existing framework: `tsx` + `node:test`)

- `encounter-definition.test.ts` — the 5 shipped definitions validate clean; duplicate id, unknown character, environment not allowed for a character, type/character mismatch, bad spawn position, spawn-plan/character-set mismatch, same-position stagger < 0.5 s, peak < base, duration min > max, warning required with lead < 2.5 s, missing mandatory `durationElapsed` exit, unknown keys, bad eligibility ranges.
- `encounter-registry.test.ts` — `fromEntries` accepts the shipped set; duplicate ids rejected; unknown-character refs rejected at load; registry frozen (mutation throws); `eligibleFor(environmentId, level, phase, nowSec, history)` filters correctly.
- `adaptive-difficulty.test.ts` — starts D2; stale snapshot forces D2 + suspends step-up; missing HR does not change the level; sustained high power steps up once per 30 s (not more); sustained low power steps down; caps: D1 encounter intensity cap 2, max characters 1; history ring bounded.
- `encounter-scheduler.test.ts` — weighted selection is deterministic for a fixed seed (same seed → same pick sequence); cooldown blocks re-selection; per-character cooldown respected; unknown environment → nothing eligible; selection never picks an encounter whose characters exceed the level's max-character cap.
- `encounter-director.test.ts` — full lifecycle with the real `CharacterManager` + fake texture loader (proven Phase 2 pattern): CALM → (warning) ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY → CALM for the ambulance encounter; single-character spawn; two-character staggered spawn (both instance ids tracked, both removed at end); warning lasts the full lead time before any spawn; cooldown blocks immediate re-trigger; max-one-active enforced (`requestEncounter` while active is rejected); missing/stale fitness → D2 fallback, director keeps running; environment switch mid-encounter aborts incompatible / keeps compatible; repeated cycles (3×) leave `activeCount` 0 and no leaked instances; spawn failure (failing factory) aborts gracefully to RECOVERY; `stop()` removes all director-owned instances; deterministic scheduling with a fixed seed (same seed + same dt sequence → same encounter order).
- Extensibility guard: extend the existing grep test (or add an encounter equivalent) so no file under `src/core/` (except the documented `Game.ts` wiring) or `src/world/` mentions encounter ids, character ids, or the `EncounterDirector`/`EncounterRegistry` symbols in code.

## 10. Performance / safety

- Bounded counts: ≤ 1 active encounter, ≤ 2 active encounter characters (shipped defs), ≤ 16 history entries, 60-sample fitness ring. No unbounded arrays.
- No per-frame allocation where avoidable: diagnostics objects are built only on change / on read, not per frame; the update path reuses the ring slots and preallocated plan state.
- No timers/listeners created by the director (only the shared dt; listeners are the director's own `onEvent` set, cleaned on `destroy()`).
- No trainer resistance commands: the director only *reads* fitness snapshots; it never calls `setTargetPower`, BLE writes, or any ERG/resistance API. (Verified by grep in the report.)
- 60 FPS is **NOT** claimed: same software-rendering caveat as Phases 1–2; the report will state measured frame rates with the test environment instead.

## 11. Runtime verification

- `npm test`, `npx tsc --noEmit` (both tsconfigs), `npm run build`.
- Electron production build under `xvfb-run` + CDP (as Phases 1–2): enter world (default env `shiba`), force-trigger each shipped encounter via the dev hook and observe: single shiba spawn + lifecycle; two-character staggered spawn; ambulance warning pill visible ≥ 3 s before spawn; CHASE/PEAK/RECOVERY phase transitions; environment switch `shiba → foodpanda` mid-encounter (abort path) and `shiba → bear` (compatible continuation); screenshots under `docs/`; zero console errors; `activeCount` returns to 0 after every encounter.
- Evidence: sha256 of `src/core/` + `src/world/` before (`docs/phase-3-protected-baseline.sha256`, taken 2026-12-11) vs after — the only `src/core/` change must be the generic `Game.ts` wiring (+ no `src/world/` change at all).

## 12. Docs to produce / update

- `docs/PHASE-3-IMPLEMENTATION-PLAN.md` (this file), `docs/ENCOUNTER-SYSTEM.md`, `docs/ENCOUNTER-DEFINITION-SPEC.md`, `docs/PHASE-3-IMPLEMENTATION-REPORT.md`
- `src/encounter/README.md` (replace NOT IMPLEMENTED stub), `src/difficulty/README.md` (point at the implemented adaptive difficulty), `docs/TESTING.md` (Phase 3 tests + runtime evidence)

## 13. Risks

1. **Async spawn vs sync frame loop** — `CharacterManager.spawn` is async; the director must treat spawn as a pending state, never `await` inside `update(dt)`. Mitigated by the coordinator's pending-spawn tracking + abort-on-failure path; a spawn that resolves after the encounter ended is removed immediately.
2. **Software-rendering timing** — under Xvfb the frame dt clamps at 100 ms, so sim time runs slower than wall time (as in Phase 2). Runtime checks use sim-time assertions (director diagnostics), not wall-clock timeouts.
3. **Ambulance reachability in live play** — base intensity 4 needs D4+, which requires sustained strong riding; the dev `requestEncounter(id, { force: true })` hook exists so the encounter is still verifiable live. The hook is documented as dev-only and never used by the scheduler.
4. **No git repo** — sha256 snapshots are the change evidence (see §11).
