# Encounter System — Architecture & Data Flow (Phase 3)

- **Status:** Implemented per `docs/PHASE-3-IMPLEMENTATION-PLAN.md`
- **Scope:** `src/encounter/` only, plus generic wiring in `src/core/Game.ts` and an encounter status pill in `src/ui/HUDManager.ts`. `src/world/` is untouched.

## 1. Module map

| Module | Role | Depends on |
|---|---|---|
| `rng.ts` | `mulberry32(seed)` — tiny seeded PRNG; `next()`, `range(min, max)`, `pickWeighted(entries)`. Pure, no I/O. | — |
| `EncounterDefinition.ts` | `EncounterDefinition` types + `validateEncounterDefinition(raw, file, ctx)`. `ctx` carries the `CharacterRegistry` cross-checks and known environment ids. Returns `ValidationIssue[]`; empty = valid. | `characters/CharacterRegistry` (type + runtime cross-check), `characters/validation` |
| `EncounterRegistry.ts` | `EncounterRegistry.fromEntries(inputs, options)` — validates every definition, rejects duplicate ids, deep-freezes entries. `get/has/ids/getAll`, `eligibleFor(env, level, phase, ...)` filtering. | `EncounterDefinition` |
| `AdaptiveDifficulty.ts` | `AdaptiveDifficulty` — D1–D5 level machine from `FitnessSnapshot`s. 1 Hz evaluation, 60-sample ring, bounded 16-entry encounter history. Deterministic fallback to D2 on stale/missing data. | `fitness/FitnessState` (types only) |
| `ThreatManager.ts` | Pure functions over (definition, level): `effectivePeakIntensity`, `warningRequired`, `warningLeadSec`, `maxActiveCharacters`, `maxBaseIntensity`, `minGapSec`. No state. | `EncounterDefinition`, `AdaptiveDifficulty` (level type) |
| `EncounterScheduler.ts` | Eligibility filtering + weighted selection + cooldown bookkeeping. Owns `timeToNextSec`, per-encounter last-run timestamps, per-character last-spawn timestamps. Deterministic given seed + dt sequence. | `EncounterRegistry`, `ThreatManager`, `rng` |
| `SpawnPlanner.ts` | Resolves a definition's `spawnPlan` to timed spawn tasks using an injected `resolvePosition` callback. Enforces stagger order; exposes the next-due task. | `EncounterDefinition` |
| `InteractionCoordinator.ts` | One active encounter instance: executes spawn tasks via `CharacterManager`, tracks `instanceId`s, watches for all-characters-exited, ends by duration, removes instances, records the outcome. | `characters/CharacterManager`, `SpawnPlanner` |
| `EncounterDirector.ts` | Orchestrator: suspense state machine (CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY), `update(dt)`, `notifyEnvironmentChanged(id)`, `requestEncounter(id, opts)`, `start/stop/destroy`, diagnostics, `onEvent` listeners, dev hooks. | all of the above |
| `encounter-config-loader.ts` | Vite `import.meta.glob('../config/encounters/*.json')` discovery; builds the registry against the loaded `CharacterRegistry`. Browser-only (like the character loader); unit tests use `fromEntries` + direct JSON imports. | `EncounterRegistry`, `CharacterRegistry` |

## 2. Data flow

```
GameLoop (dt ≤ 100 ms, single handler)
  └─ Game.onFrame(dt)                      [src/core/Game.ts — generic wiring only]
       ├─ WorldManager.update(dt)          (unchanged, Phase 1)
       ├─ CharacterManager.update(dt)      (unchanged, Phase 2)
       └─ EncounterDirector.update(dt)     (only when worldState === 'RUNNING')
            ├─ snapshot = providers.getFitnessSnapshot()   (read-only)
            ├─ AdaptiveDifficulty.sample(snapshot) → level D1..D5 (1 Hz)
            ├─ phase machine (see §3):
            │    CALM: scheduler.tick → pick → ANTICIPATION (if warning) or ENCOUNTER
            │    ANTICIPATION: warning timer → ENCOUNTER
            │    ENCOUNTER/CHASE/PEAK: coordinator.tick(dt) → spawn tasks, exit checks
            │    RECOVERY: cooldown timer (+ at most one recovery encounter) → CALM
            └─ diagnostics → Game → HUDManager.setEncounterStatus(text) [change-only]
Game.switchEnvironment(id) → world.switchEnvironment(id)
                          └─ EncounterDirector.notifyEnvironmentChanged(id)
Game.enterWorld(...) → EncounterDirector.start()   (fresh session: history kept, timers reset)
Game.exitToMenu / destroy → EncounterDirector.stop() → coordinator removes its instances
```

**Update order matters.** The director runs *after* `CharacterManager.update(dt)` so that characters spawned on a previous frame have already advanced one tick, and characters whose FSM requested exit this frame are already pending removal when the coordinator checks liveness. The director never calls `CharacterManager.update` itself and never spawns synchronously inside `update(dt)`: `CharacterManager.spawn` is async, so the coordinator issues the call and records the spawn as *pending*; the returned `instanceId` is attached when the promise resolves. A spawn resolving after its encounter already ended is removed immediately (no orphan instances).

**No resistance control.** The director only *reads* `FitnessDataAdapter.snapshot()`. It never calls `setTargetPower`, any BLE write, or any ERG API. Verified by grep (see the implementation report).

## 3. State model

### 3.1 Director phases

| Phase | Entry condition | Exit condition | What runs |
|---|---|---|---|
| `CALM` | session start; RECOVERY timer done | scheduler picks an encounter (timer elapsed, or `requestEncounter`) | scheduler countdown; difficulty sampling |
| `ANTICIPATION` | picked encounter requires a warning | warning timer elapsed → ENCOUNTER; env becomes incompatible → CALM | warning shown on HUD; no spawns |
| `ENCOUNTER` | warning done, or no-warning pick | all spawn tasks attempted → CHASE; any spawn failure → abort → RECOVERY | coordinator executes the staggered spawn plan |
| `CHASE` | all spawns attempted | elapsed ≥ 70% of duration → PEAK (if peak ≥ 3) or RECOVERY (if peak ≤ 2); all characters exited → RECOVERY (early) | characters run their Phase 2 FSMs |
| `PEAK` | CHASE at 70% of duration, peak ≥ 3 | elapsed ≥ 100% of duration → RECOVERY; all characters exited → RECOVERY (early) | no new spawns; window only |
| `RECOVERY` | encounter ended (any outcome) | cooldown timer elapsed → CALM | at most one `recovery`-phase encounter, in the first half of the window |

Low-intensity encounters (peak ≤ 2) skip PEAK; no-warning encounters skip ANTICIPATION. The *major-encounter* path is the full chain CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY.

### 3.2 Active encounter instance (owned by `InteractionCoordinator`)

```
pending-spawn → spawning → active → ending → done
```

- `pending-spawn`: spawn tasks not yet due (stagger `delaySec`).
- `spawning`: `manager.spawn(...)` promise in flight.
- `active`: at least one instance alive.
- `ending`: duration elapsed or all instances gone; remaining instances removed.
- `done`: outcome recorded (`completed | early-exit | failed | aborted-environment`), history updated, control returned to the director.

### 3.3 Difficulty levels

D1 (calm) → D5 (special). Start D2. Step up/down rules, caps and the degraded-data fallback are specified in `AdaptiveDifficulty.ts` and §5 of the plan. The level gates *content* (which encounters are eligible, how intense, how often) — never trainer resistance.

## 4. API contracts

### `EncounterDirectorOptions`

```ts
interface EncounterDirectorOptions {
  registry: EncounterRegistry;
  characters: CharacterManager;
  getFitnessSnapshot: () => FitnessSnapshot;
  getEnvironmentId: () => string;
  resolvePosition: (position: SpawnPosition) => { x: number; y: number };
  getSessionTimeSec?: () => number;   // defaults to the director's own accumulated RUNNING time
  seed?: number;                      // default: time-derived; tests pass a fixed seed
  maxActiveEncounters?: number;       // default 1
  onEvent?: (event: EncounterEvent) => void;
}
```

### `EncounterDirector` (public surface)

```ts
class EncounterDirector {
  constructor(options: EncounterDirectorOptions);
  start(): void;                       // (re)start a session: phase CALM, timers reset
  update(dtSec: number): void;         // per-frame; no-op when stopped/destroyed; dt must be finite ≥ 0
  notifyEnvironmentChanged(environmentId: string): void;
  requestEncounter(encounterId: string, opts?: { force?: boolean }): boolean;
  stopCurrentEncounter(reason?: string): Promise<void>;
  stop(): Promise<void>;               // end encounter + remove owned instances; idempotent
  destroy(): Promise<void>;            // stop + drop listeners; idempotent
  onEvent(listener: (e: EncounterEvent) => void): () => void;
  get phase(): DirectorPhase;
  get diagnostics(): EncounterDiagnostics;   // frozen snapshot: phase, level, active encounter, timers, counts
  statusText(): string;                // one-line HUD text, e.g. "遭遇：柴犬追逐 · CHASE"
  debugSetDifficulty(level: DifficultyLevel): void;  // test/dev hook only
}
```

`EncounterEvent` (all payloads are plain data):

```ts
type EncounterEvent =
  | { type: 'encounter:warning'; encounterId: string; leadSec: number }
  | { type: 'encounter:started'; encounterId: string; instanceIds: string[]; durationSec: number }
  | { type: 'encounter:phase'; encounterId: string | null; phase: DirectorPhase }
  | { type: 'encounter:ended'; encounterId: string; outcome: EncounterOutcome; durationSec: number }
  | { type: 'encounter:aborted'; encounterId: string; reason: string }
  | { type: 'difficulty:changed'; level: DifficultyLevel; reason: string };
```

### `AdaptiveDifficulty` (public surface)

```ts
class AdaptiveDifficulty {
  constructor(options?: { initialLevel?: DifficultyLevel });
  sample(snapshot: FitnessSnapshot, dtSec: number): DifficultyLevel; // call per frame; evaluates at 1 Hz
  get level(): DifficultyLevel;
  get isDegraded(): boolean;          // true while data is stale/missing
  get caps(): { maxBaseIntensity: number; maxActiveCharacters: number; minGapSec: number };
  recordEncounterOutcome(encounterId: string, outcome: EncounterOutcome): void;
  get recentEncounterCount(windowSec: number): number;
  debugSetLevel(level: DifficultyLevel): void;
}
```

### `EncounterRegistry.eligibleFor`

```ts
eligibleFor(input: {
  environmentId: string;
  level: DifficultyLevel;
  phase: 'CALM' | 'RECOVERY';
  sessionSec: number;
  nowSec: number;                      // director monotonic clock (accumulated dt)
  lastEncounterAtSec: Map<string, number>;
  lastCharacterSpawnAtSec: Map<string, number>;
  characterCooldownSec: (characterId: string) => number;  // from CharacterRegistry spawnRules
  maxActiveCharacters: number;
}): readonly EncounterDefinition[];
```

## 5. Lifecycle ownership

| Resource | Owner | Cleanup |
|---|---|---|
| Encounter definitions (frozen JSON) | `EncounterRegistry` | never mutated; dropped with the director |
| Director timers (all dt-derived) | `EncounterDirector` | `stop()`/`destroy()` resets them; pause freezes them (no update calls while PAUSED) |
| Spawned character instances | `InteractionCoordinator` (via `CharacterManager`) | `stopCurrentEncounter`/`stop` removes owned instance ids; `CharacterManager.removeAll` on exit-to-menu is the backstop |
| Fitness history ring / encounter history | `AdaptiveDifficulty` | bounded (60 samples / 16 entries); dropped with the director |
| Event listeners | `EncounterDirector.onEvent` set | `destroy()` clears; each subscription returns an unsubscribe fn |
| HUD text | `HUDManager.setEncounterStatus` | `Game` clears it on exit-to-menu (`setEncounterStatus('')`) |

## 6. Failure handling

| Failure | Behaviour |
|---|---|
| Encounter registry fails to load (invalid JSON) | `Game` logs the error and runs without encounters (same resilience pattern as Phase 2 characters); the world still boots. |
| `requestEncounter` for an unknown id | Returns `false`; no state change; no throw. |
| `requestEncounter` while an encounter is active | Returns `false` (max-one-active); no queueing. |
| Spawn failure (texture/actor error) | Encounter aborted: spawned instances removed, outcome `failed`, director → RECOVERY. Error recorded in diagnostics (`lastError`). |
| Spawn resolves after the encounter ended | Instance removed immediately; never left orphaned. |
| Character auto-exits mid-encounter | Coordinator notices via `getActiveCharacters()`; encounter continues with the rest, or resolves early if none remain. No respawn. |
| Environment switch to an incompatible env | Active encounter aborted (`aborted-environment`), pending warning cancelled. Compatible encounters continue untouched. |
| Invalid dt (`NaN`, negative, non-finite) | Ignored (recorded in diagnostics); director state unchanged. |
| Fitness stale / missing | Difficulty falls back to D2; scheduling continues at D2 caps; no crash, no invented power. |
| `stop()`/`destroy()` called twice | Idempotent. |

## 7. Performance constraints

- ≤ 1 active encounter, ≤ 2 active encounter characters (shipped definitions), ≤ 16 history entries, 60-sample fitness ring — all bounded.
- No per-frame allocation on the hot path: the ring reuses slots; diagnostics objects are built on read; the scheduler only allocates when it picks (once per encounter).
- No `setTimeout`/`setInterval`/`requestAnimationFrame` in `src/encounter/`; no DOM access; no Pixi imports except through the injected `CharacterManager`.
- No new Pixi display objects are created by the director — only `CharacterManager.spawn` creates actors, at most 2 per encounter.

## 8. Test strategy

Unit tests (`tsx --test`, no GPU/DOM/BLE) cover: definition validation (valid + every invalid class), registry loading/freezing/eligibility, difficulty transitions + stale fallback + caps, scheduler determinism + cooldowns, and the director end-to-end with the real `CharacterManager` and a fake texture loader (the Phase 2 pattern). Electron runtime verification (Xvfb + CDP) covers the real texture path, HUD warning visibility, phase transitions in sim time, environment-switch abort/continue, and zero console errors. 60 FPS is not claimed (software rendering caveat, as in Phases 1–2).
