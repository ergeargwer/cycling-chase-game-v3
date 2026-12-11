# encounter — IMPLEMENTED (Phase 3)

Core v3 system — no v2 equivalent. Modules:

- `EncounterDirector.ts` — suspense state machine
  CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY; owns difficulty
  + scheduler; no character or encounter ids hard-coded.
- `EncounterRegistry.ts` — validated, frozen registry of encounter definitions.
- `EncounterDefinition.ts` — definition types + validator (incl. cross-checks
  against the CharacterRegistry: shared-environment rule, type compatibility,
  spawn positions).
- `EncounterScheduler.ts` — eligibility + weighted selection (seeded RNG) +
  cooldown bookkeeping (encounter cooldown + per-character cooldown).
- `ThreatManager.ts` — pure rules: warning requirement (peak ≥ 4 always warns),
  reaction window (≥ 2.5 s), difficulty caps.
- `AdaptiveDifficulty.ts` — D1–D5 from fitness snapshots; stale/missing data
  falls back to D2; never writes trainer resistance.
- `SpawnPlanner.ts` — spawn-plan → timed spawn tasks (lazy position resolution).
- `InteractionCoordinator.ts` — one active encounter instance: staggered
  spawns, shared exit, cleanup.
- `encounter-config-loader.ts` — Vite `import.meta.glob` discovery of
  `src/config/encounters/*.json` (dev + prod).
- `rng.ts` — mulberry32 seeded PRNG (deterministic scheduling in tests).

Definitions live in `src/config/encounters/` (see
`docs/ENCOUNTER-DEFINITION-SPEC.md`): `shiba-roadside-chase` (single),
`grandma-trike-chase` (single), `shiba-foodpanda-rush` (two-character),
`ambulance-siren-warning` (warning/anticipation),
`grandma-calm-cruise` (recovery-phase only).

Lifecycle (director phases): CALM (scheduling) → ANTICIPATION (warning, no
spawns) → ENCOUNTER (staggered spawn) → CHASE → PEAK (peak ≥ 3 only) →
RECOVERY (cooldown; at most one recovery encounter) → CALM. Environment
change mid-encounter aborts incompatible encounters and cancels pending
warnings; compatible encounters continue untouched.
