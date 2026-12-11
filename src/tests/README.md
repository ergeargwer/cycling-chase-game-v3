# tests — IMPLEMENTED (Phase 1)

Unit tests run with `npm test` (`tsx --test`, Node built-in runner, no browser/GPU/BLE): `core.test.ts` (loop, state, speed model, event bus), `world.test.ts` (state machine, environment validation, parallax math, safe area, terrain), `fitness.test.ts` (deterministic sim, missing HR, stale detection, BLE-disconnect fallback), `ik.test.ts` (2-Bone IK geometry). See `docs/TESTING.md`.
