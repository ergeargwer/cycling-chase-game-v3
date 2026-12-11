# Encounter Definition Spec (Phase 3)

Authoring contract for `src/config/encounters/*.json`. The runtime validator
(`src/encounter/EncounterDefinition.ts`) is authoritative; the JSON Schema
file (`encounter-definition.schema.json`) is the editor/IDE contract. The two
enforce the same rules — if they ever disagree, the TS validator wins and the
schema must be fixed.

## 1. Full example

```json
{
  "id": "shiba-foodpanda-rush",
  "name": "柴犬與外送員夾擊",
  "description": "柴犬從後方接近，外送員隨後從前方切入，兩者同時在場。",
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

## 2. Field reference

| Field | Type | Rules |
|---|---|---|
| `id` | string | Required, unique across the registry, pattern `^[a-z][a-z0-9-]*$`. |
| `name` | string | Required, non-empty. Display name (shown in HUD/diagnostics). |
| `description` | string | Required, non-empty. One sentence: what the player sees. |
| `type` | string | Required. One of `chase \| ambient \| traffic \| multi \| recovery`. |
| `characters` | string[] | Required, 1–3 ids, no duplicates. Every id must exist in the `CharacterRegistry`. |
| `spawnPlan` | object[] | Required. Exactly one entry per id in `characters` (same set, no extras, no omissions). Each entry: `{ characterId, position, delaySec }`. |
| `spawnPlan[].position` | string | Required. Must be in that character's `spawnRules.allowedPositions`. |
| `spawnPlan[].delaySec` | number | Required, ≥ 0. Stagger between entries. Two entries sharing a position must be ≥ 0.5 s apart. |
| `environments` | string[] | Required, non-empty. Every entry must be a known environment id **and** in every listed character's `allowedEnvironments` (the shared-environment rule). |
| `weight` | number | Required, > 0. Relative selection weight among eligible encounters (default 1). |
| `eligibility.minDifficulty` | integer | Required, 1–5. |
| `eligibility.maxDifficulty` | integer | Required, 1–5, ≥ `minDifficulty`. |
| `eligibility.minSessionSec` | number | Required, ≥ 0. Seconds of session time before this encounter may be selected. |
| `eligibility.allowedPhases` | string[] | Required, non-empty, ⊆ `CALM \| RECOVERY`. Encounters are only ever selected from these director phases. |
| `intensity.base` | integer | Required, 1–5. |
| `intensity.peak` | integer | Required, 1–5, ≥ `base`. |
| `intensity.rampSec` | number | Required, ≥ 0 and ≤ `duration.minSec`. Time from spawn to peak intensity. |
| `duration.minSec` | number | Required, ≥ 3. |
| `duration.maxSec` | number | Required, ≥ `minSec`, ≤ 60. Actual duration is picked per run by the seeded RNG in `[minSec, maxSec]`. |
| `cooldownSec` | number | Required, ≥ 5. Seconds after this encounter ends before it may be selected again. (The scheduler additionally enforces a global minimum gap between major encounters and each character's own `spawnRules.cooldown`.) |
| `warning.required` | boolean | Required. |
| `warning.leadSec` | number | Required. If `required` is true: ≥ 2.5 (minimum reaction window). If false: must be 0. Note: `ThreatManager` forces a warning (lead ≥ 2.5 s) for any encounter whose effective peak intensity is ≥ 4, regardless of this field. |
| `exitConditions` | string[] | Required, non-empty, ⊆ `durationElapsed \| allCharactersExited`. `durationElapsed` is mandatory — every encounter ends by time even if characters never exit. |
| `tags` | string[] | Required (may be empty? No — must be an array; empty allowed). Non-empty strings. Free-form labels for filtering/debugging. |

Unknown top-level or nested keys are rejected. All numbers must be finite.

## 3. Cross-check rules (against the CharacterRegistry)

1. **Character existence** — every `characters` entry and every `spawnPlan[].characterId` must be a registered character id. Unknown ids fail the whole registry load with the file/field named.
2. **Shared environment** — `environments` ⊆ ⋂ `allowedEnvironments` of the listed characters. A pair with no shared environment (e.g. shiba + grandma) can never be authored; the validator reports the exact environment and character.
3. **Type compatibility** — for `type` in `chase | ambient | traffic`, every character's `encounterTypes` must include `type`. For `multi`, every character must include `chase`. For `recovery`, every character must include `ambient`.
4. **Spawn positions** — each plan entry's `position` must be in that character's `spawnRules.allowedPositions`.
5. **Per-character cooldowns** — not a load-time rule; at runtime the scheduler refuses an encounter while any of its characters is inside its own `spawnRules.cooldown` window (in addition to the encounter's `cooldownSec`). Exception: `type: 'recovery'` encounters are exempt from the per-character cooldown (the encounter-level `cooldownSec` still applies) — a recovery beat is intensity 1 and ambient, so the calm character reappearing is the recovery, not repeated pressure.

## 4. What JSON may never contain

- No code, expressions, or script references: no `eval`, no `new Function`, no dynamic imports, no file paths to scripts. Encounter JSON is data only.
- No trainer-control parameters: no resistance, ERG, grade, or power-target fields. The encounter system only *reads* fitness data.
- No per-character behaviour overrides: character behaviour lives in Phase 2 behavior profiles. Encounter JSON only says *who* spawns, *where*, *when*, and *how intense* — never *how a character moves*.
- No hardcoded screen coordinates: positions are `SpawnPosition` enum values resolved at runtime by the injected resolver.

## 5. Shipped definitions

| id | type | characters | environments | intensity | warning | duration | cooldown |
|---|---|---|---|---|---|---|---|
| `shiba-roadside-chase` | chase | shiba | shiba, bear | 2 → 3 | no | 8–14 s | 30 s |
| `grandma-trike-chase` | chase | grandma | grandma, jiangshi | 2 → 3 | no | 8–14 s | 30 s |
| `shiba-foodpanda-rush` | multi | shiba, foodpanda | shiba | 3 → 3 | no | 10–16 s | 45 s |
| `ambulance-siren-warning` | traffic | ambulance | ambulance, foodpanda | 4 → 5 | yes, 3 s | 10–16 s | 60 s |
| `grandma-calm-cruise` | recovery | grandma | grandma, jiangshi | 1 → 1 | no | 10–16 s | 20 s |

Notes on the shipped set:

- `shiba-roadside-chase` is the only single-character chase; it is eligible from D1 (minDifficulty 1) so a session can produce an encounter early.
- `shiba-foodpanda-rush` is the only valid two-character pairing among the four validated characters (shared environment `shiba`; foodpanda also allows `shiba`, shiba also allows `bear` — the intersection is `shiba` only).
- `ambulance-siren-warning` is the warning/anticipation encounter: `warning.required` is true with a 3 s lead, and its peak intensity 5 would force a warning even if the author forgot it.
- `grandma-calm-cruise` is the recovery encounter: `allowedPhases: ["RECOVERY"]` only, intensity 1, so it can only appear as a calm-down beat after a major encounter, never as a scheduled CALM encounter. It is reachable in live play only in the grandma/jiangshi environments, after `grandma-trike-chase` — and only because `recovery`-type encounters are exempt from the per-character cooldown (§3 rule 5): the character cooldown would otherwise block grandma's reappearance for 45 s.

## 6. Adding a new encounter (authoring checklist)

1. Copy an existing definition; change `id` (unique, lowercase kebab-case).
2. Pick characters; check their shared environments first (`allowedEnvironments` intersection) — if empty, the pairing is impossible.
3. Pick `spawnPlan` positions from each character's `spawnRules.allowedPositions`; stagger same-position entries by ≥ 0.5 s.
4. Set `type` consistently with the characters' `encounterTypes` (§3 rule 3).
5. Set intensity, duration, cooldown, warning (lead ≥ 2.5 s when required).
6. Run `npm test` — the definition tests load every file under `src/config/encounters/` and will fail loudly with file/field/expected/actual if any rule is broken.
7. Verify live in Electron with `?chardev=1` and the director dev hook (`window.__encounters.director.requestEncounter('<id>', { force: true })`).
