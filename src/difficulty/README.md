# difficulty — IMPLEMENTED (Phase 3)

Implemented as `src/encounter/AdaptiveDifficulty.ts` (+ the caps table in
`src/encounter/ThreatManager.ts`), owned by the EncounterDirector.

Five levels D1 Calm → D5 Special. Inputs: power, cadence, speed, heart rate
(if available), data freshness, target power, recent encounter history.
Rules, not medical judgement: power drop must never directly punish the
player; difficulty adjusts game content, never trainer resistance (v3 does
not write resistance control).

- Start D2. Step up (+1, max D5) on 30 s of sustained power/target ≥ 1.15
  with cadence ≥ 75, rate-limited to one step per 30 s, blocked when ≥ 4
  encounters ran in the last 5 min. Step down (−1, min D1) on 20 s of
  power/target < 0.65, rate-limited to one step per 15 s.
- Stale/missing fitness data forces the D2 fallback and suspends step-ups
  until 10 s of fresh data. Missing heart rate is not degraded: HR is only a
  confidence signal, never a difficulty input.
- Caps per level (higher power ≠ unlimited spawning): max base intensity
  D1–D5 = 2/3/3/4/5; max concurrent characters D1 = 1, D2–D5 = 2; minimum
  gap between major encounters 25/20/16/14/12 s; at most one active
  encounter ever.
