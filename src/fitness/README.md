# fitness — IMPLEMENTED (Phase 1)

`FitnessDataAdapter.ts` (single fitness source: sim + BLE via `BleBridge.ts`; stale > 3000 ms → sim fallback, never drives from stale data), `FitnessState.ts` (normalised snapshot interface), `FitnessSimulator.ts` (deterministic seeded mode + variable play mode, v2 sim formula). No ERG writes are made by the Phase 1 renderer; no resistance/grade control.
