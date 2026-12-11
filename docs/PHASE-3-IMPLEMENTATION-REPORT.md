# Phase 3 — Encounter Director: Implementation Report

- **Date:** 2026-12-11
- **Status: COMPLETE** — updated 2026-12-11 (see the amendment note below). Every Phase 3 encounter acceptance criterion is met and verified (see §8), including the previously unmet "no console errors" criterion and visual verification of all five encounters.
- **Amendment (2026-12-11):** this report was originally filed as **PARTIAL** because the Electron runtime run produced one console exception from a pre-existing Phase 1 environment-switch render bug (§7.3), which also blocked visual verification of the ambulance, compatible-switch and grandma-recovery encounters. That bug has since been fixed — root cause: `EnvironmentManager` unloaded a texture the incoming environment shared (all 12 environments share the L3 lamp file; Pixi dedups by src URL) — full report in `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`. All five encounters were then visually revalidated in Electron (driver `scripts/phase3-revalidate.mjs`, log `docs/phase3-revalidation-log.json`, screenshots `docs/phase3-reval-*.png`): 0 console errors/exceptions, every encounter confirmed by runtime state **and** a screenshot with the character(s) visibly rendered. The original PARTIAL wording and the §7.3 exception paragraph are kept below as history; the status line above is the current verdict. Nothing else in this report was rewritten.
- **v3 repo:** `~/workspace/cycling-chase-game-v3` — no git repo exists, so change evidence uses sha256 snapshots (§6).
- **v2 audit copy:** `~/workspace/cycling-chase-game-v2-audit`, commit `2fcbd33` — **untouched** (verified: `git status --porcelain` empty, HEAD `2fcbd33`).

## 1. Summary

Phase 3 delivers a data-driven Encounter Director: validated frozen JSON encounter definitions (5 shipped), a suspense state machine (CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY), adaptive difficulty D1–D5 from fitness snapshots with a deterministic D2 fallback, threat rules (peak ≥ 4 always warns, ≥ 2.5 s reaction window), a seeded-RNG scheduler with encounter + per-character cooldowns, staggered multi-character coordination, and a deterministic environment-change policy (incompatible → abort, compatible → continue). 143/143 unit tests pass (89 prior + 46 new + 8 environment-switch regression tests added by the bug fix; see the amendment note at the top), TypeScript + production build pass, and the Electron runtime check passed all six scripted checks with zero leaked characters.

## 2. Architecture delivered

Modules (all under `src/encounter/` unless noted):

| Module | Role |
|---|---|
| `EncounterDefinition.ts` | Definition types + validator, incl. cross-checks against the `CharacterRegistry` (shared-environment rule, type compatibility, spawn positions) |
| `EncounterRegistry.ts` | Validated, frozen, read-only registry; `eligibleFor()` pure filter |
| `AdaptiveDifficulty.ts` | D1–D5 level machine from `FitnessSnapshot`s; 1 Hz evaluation, 60-sample ring, bounded 16-entry history |
| `ThreatManager.ts` | Pure rules: difficulty caps, warning requirement/lead, PEAK existence |
| `EncounterScheduler.ts` | Eligibility + weighted selection (seeded RNG) + cooldown bookkeeping |
| `SpawnPlanner.ts` | Spawn-plan → timed spawn tasks, lazy position resolution |
| `InteractionCoordinator.ts` | One active encounter instance: staggered spawns, shared exit, cleanup |
| `EncounterDirector.ts` | Orchestrator: suspense state machine, `update(dt)`, env-change policy, `requestEncounter`, diagnostics, events, dev hooks |
| `encounter-config-loader.ts` | Vite `import.meta.glob` discovery of `src/config/encounters/*.json` |
| `rng.ts` | mulberry32 seeded PRNG (deterministic scheduling in tests) |
| `src/config/encounters/*.json` (5) + `encounter-definition.schema.json` | Shipped definitions + editor contract |
| `src/core/Game.ts` | Generic director wiring only (see §6) |
| `src/ui/HUDManager.ts` | Encounter status pill (`#hud-encounter`, `setEncounterStatus`, change-only) |

Data flow per frame: `GameLoop → Game.onFrame → WorldManager.update(dt)` (unchanged) → `CharacterManager.update(dt)` (unchanged) → `EncounterDirector.update(dt)` (RUNNING only) → difficulty sampling (1 Hz) → scheduler / coordinator → `CharacterManager.spawn` (async, tracked as pending state) → diagnostics to HUD. No new display objects per frame; no independent loops/timers (verified by grep, §6); no Pixi/DOM imports in `src/encounter/`; no trainer resistance writes anywhere in the encounter system (verified by grep, §6).

**Protected-file rule:** `src/world/` is byte-identical to the pre-Phase-3 baseline. `src/core/` differs in exactly one file, `Game.ts` — the documented generic wiring (director creation from registries, per-frame `update(dt)`, `notifyEnvironmentChanged` on switch, `start()` on enter-world, `stop()` on exit/destroy, dev-only `window.__encounters`). It contains zero character ids, zero encounter ids and zero per-encounter branches; the extensibility tests grep both trees on every `npm test` run. Evidence: `docs/phase-3-protected-baseline.sha256` (taken before any Phase 3 code) vs `docs/phase-3-protected-after.sha256` (diff = only `Game.ts`).

## 3. Encounter definitions (shipped)

| Encounter | Type | Characters | Envs | Intensity | Warning | Duration | Cooldown | Role |
|---|---|---|---|---|---|---|---|---|
| `shiba-roadside-chase` | chase | shiba | shiba, bear | 2 → 3 | no | 8–14 s | 30 s | single-character |
| `grandma-trike-chase` | chase | grandma | grandma, jiangshi | 2 → 3 | no | 8–14 s | 30 s | single-character; makes the grandma-env recovery reachable |
| `shiba-foodpanda-rush` | multi | shiba + foodpanda | shiba | 3 → 3 | no | 10–16 s | 45 s | two-character, staggered 2.5 s |
| `ambulance-siren-warning` | traffic | ambulance | ambulance, foodpanda | 4 → 5 | yes, 3 s | 10–16 s | 60 s | warning / anticipation |
| `grandma-calm-cruise` | recovery | grandma | grandma, jiangshi | 1 → 1 | no | 10–16 s | 20 s | recovery-phase only |

Only the four validated characters are used. No new character assets, no audio prerequisite, no BLE resistance control. The two-character pairing is the only valid one among the four: shiba+foodpanda share environment `shiba`; every other pairing has an empty environment intersection and is rejected by the validator (unit-tested).

Two design decisions worth recording (both made during implementation, with reasons):

1. **A fifth definition was added** (`grandma-trike-chase`). As first designed, the recovery encounter was unreachable in live play: no CALM encounter existed in the grandma/jiangshi environments, so the director could never enter RECOVERY there. The extra single-character chase closes that gap.
2. **Recovery encounters are exempt from the per-character cooldown** (encounter-level `cooldownSec` still applies). Without the exemption, grandma's 45 s character cooldown would block her reappearance as the calm cruise immediately after her chase. The exemption is principled, not a shortcut: a recovery encounter is intensity 1 and ambient, so the calm character reappearing is the recovery beat, not repeated pressure. Documented in `docs/ENCOUNTER-DEFINITION-SPEC.md` §3 rule 5 and unit-tested.

## 4. Adaptive difficulty model (as implemented)

- Start D2. Step up (+1, max D5) on 30 s average power/target ≥ 1.15 with cadence ≥ 75, rate-limited to one step per 30 s, blocked when ≥ 4 encounters ran in the last 5 min. Step down (−1, min D1) on 20 s average power/target < 0.65, rate-limited to one step per 15 s. A power drop only reduces content intensity/frequency; it never adds resistance and never spawns a punishment encounter.
- Stale/missing data forces D2 and suspends step-ups until 10 s of fresh data. Missing heart rate is not degraded (HR is only a confidence signal; no max-HR is known).
- Caps per level D1–D5: max base intensity 2/3/3/4/5; max concurrent characters 1/2/2/2/2; minimum gap between major encounters 25/20/16/14/12 s; at most one active encounter ever. Higher power never means unlimited spawning.
- Consequence to be aware of: the ambulance encounter (base 4) is only eligible at D4+ in live scheduling, which requires sustained strong riding. It is verified via the dev `requestEncounter(id, { force: true })` hook; natural reachability in live play was not observed.

## 5. Suspense model (as implemented)

CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY → CALM. ANTICIPATION is entered only when a warning is required (JSON `required`, or ThreatManager forces one for peak ≥ 4); no character spawns during it, and the HUD pill shows the warning for the full lead (≥ 2.5 s). PEAK is the final 30% of the duration and is entered only when peak ≥ 3; low-intensity encounters (peak ≤ 2) go CHASE → RECOVERY directly. RECOVERY lasts the encounter's `cooldownSec` (10 s after an environment abort); at most one recovery encounter may run, in the first half of the window, with 0.6 probability per recovery. Every encounter ends by time (`durationElapsed` is a mandatory exit condition) even if characters never exit; `allCharactersExited` resolves it early.

## 6. Multi-character coordination & environment handling

Coordination lives only in encounter definitions + `InteractionCoordinator`: `spawnPlan` declares order, position and stagger; the coordinator spawns entries in delay order, tracks instance ids, never respawns mid-encounter, never sends FSM events, and removes whatever is still active when the shared clock ends the encounter. A spawn failure aborts the whole encounter (outcome `failed`) and removes any sibling already spawned — unit-tested with a failing factory.

Environment policy (`notifyEnvironmentChanged`, called by `Game` after a successful switch): pending ANTICIPATION for an incompatible encounter is cancelled back to CALM; an active incompatible encounter is aborted immediately (`aborted-environment`, short 10 s recovery); a compatible encounter continues untouched (no respawn, no repositioning); CALM/RECOVERY timers are preserved. Unknown environments admit no encounter (fail-closed).

## 7. Tests, build, runtime evidence

### 7.1 Unit tests — 135/135 pass (`npm test`, `tsx --test`)

46 new Phase 3 tests (see `docs/TESTING.md` §9 for the file-by-file table): definition validation (13), registry eligibility + scheduler determinism (7), adaptive difficulty (8), threat manager (3), director end-to-end (13), encounter extensibility grep (1), plus shared fixtures. Coverage includes: invalid definitions of every class, unknown character refs, environment compatibility, cooldowns (encounter + per-character + recovery exemption), warning rules, deterministic scheduling with seeded RNG, missing/stale fitness, environment switching during encounters, character cleanup, repeated cycles (3×, no leaks), spawn failure, and the PEAK skip rule for low-intensity encounters.

### 7.2 Build — pass

`npx tsc --noEmit` (both tsconfigs) and `npm run build` (tsc + vite + electron tsc) all pass; the 5 encounter JSONs are bundled into `dist/assets/index-*.js` (verified by grep).

### 7.3 Electron runtime verification — all six scripted checks passed, one pre-existing exception

Performed 2026-12-11 against the production build under `xvfb-run` + CDP (driver `/tmp/phase3-cdp.mjs`, log `docs/phase-3-runtime-log.json`); director sim time was fast-forwarded through CDP while real frames rendered. FPS sample **1.99** under software rendering (SwiftShader, shared 1.5-CPU VM) — a test-environment measurement, **not** a real-GPU claim; 60 FPS remains NOT VERIFIED.

1. **Single:** `shiba-roadside-chase` forced → shiba spawns (ENTERING, visible), CHASE observed, ends `completed`, `activeCount` 0. Screenshot `docs/phase-3-shiba-encounter.png` shows shiba running beside the rider; HUD pill `遭遇：柴犬路邊追逐 · CHASE`.
2. **Two-character:** `shiba-foodpanda-rush` forced → shiba then foodpanda spawn (staggered), both ACTIVE at once (shiba APPROACH, foodpanda ENTERING), ends `completed`, `activeCount` 0. Screenshot `docs/phase-3-multi-encounter.png` shows both rendered.
3. **Warning/anticipation:** env `foodpanda`, `ambulance-siren-warning` forced → ANTICIPATION, HUD pill `警告：救護車鳴笛接近即將出現` (screenshot `docs/phase-3-ambulance-warning.png`), zero spawns for the full 3 s lead, then the ambulance spawns (ENTERING, PEAK observed), ends `completed`, `activeCount` 0. Note: the world canvas was black in this step (see the exception below), so the ambulance is verified by diagnostics + HUD + dev panel, not visually.
4. **Environment abort:** `shiba-roadside-chase` active (CHASE, `activeCount` 1), game paused during the slow texture load, env `shiba → foodpanda` → phase RECOVERY, outcome `aborted-environment`, `activeCount` 0.
5. **Compatible switch:** `shiba-roadside-chase` active (CHASE, `activeCount` 1), paused, env `shiba → bear` → phase stays CHASE, `activeCount` 1, then ends `completed`, `activeCount` 0.
6. **Recovery:** env `grandma`, `grandma-trike-chase` forced → ends `completed` → `grandma-calm-cruise` requested **without** force → accepted, grandma spawns in RECOVERY → ends `completed` → back to CALM. Exit to menu: world `STOPPED`, `activeCount` 0.

**The one console exception (pre-existing, not encounter code) — FIXED 2026-12-11, see `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`.** Switching to the `foodpanda` environment throws Pixi `TypeError: Cannot read properties of null (reading 'alphaMode')` in the render pipeline (`RenderTargetSystem`), and the world canvas goes black for the rest of the session (HUD/DOM keeps working; encounter logic is unaffected). Reproduced with **zero encounter interaction** (probe `/tmp/phase3-env-probe.mjs`, log `docs/phase-3-env-probe-log.json`, screenshots `docs/probe-*.png`): shiba renders fine, the `foodpanda` switch throws and blackens the canvas, switching back to `bear` stays black. The switch path (`src/world/`, `EnvironmentManager`/`SceneManager`) is Phase 1 code, untouched by Phase 3. Consequence: the ambulance, compatible-switch and grandma-recovery encounters are verified by diagnostics + HUD + dev panel, not visually; only the shiba single + multi encounters have visual confirmation (taken before any environment switch). Total console entries in the final run: 2, errors/exceptions: 1 (this one).

**Revalidation after the fix (2026-12-11).** The bug is fixed and all five encounters are now visually verified — driver `scripts/phase3-revalidate.mjs`, log `docs/phase3-revalidation-log.json`, 0 console errors/exceptions in the whole run:

1. `shiba-roadside-chase`: CHASE, shiba-1 ENTERING visible, ends `completed`. Screenshot `docs/phase3-reval-shiba-encounter.png`.
2. `shiba-foodpanda-rush`: both ACTIVE at once (`foodpanda+shiba`), ends `completed`. Screenshot `docs/phase3-reval-multi-encounter.png` shows both rendered.
3. `ambulance-siren-warning` (env `foodpanda`, switch first: 0 exceptions): ANTICIPATION, HUD `警告：救護車鳴笛接近即將出現`, `activeCount` 0 at 2 s into the 3 s lead, then ambulance-4 ENTERING, ends `completed`. Screenshots `docs/phase3-reval-ambulance-warning.png` and `docs/phase3-reval-ambulance-encounter.png` — the ambulance is now confirmed visually in the foodpanda street that used to black-screen.
4. Env abort: chase CHASE `activeCount` 1 → switch `shiba → foodpanda` (0 exceptions) → RECOVERY, `aborted-environment`, `activeCount` 0. Screenshot `docs/phase3-reval-env-abort.png`.
5. Compatible switch: chase CHASE `activeCount` 1 → switch `shiba → bear` (0 exceptions) → phase stays CHASE, `activeCount` 1, shiba-6 still active, ends `completed`. Screenshot `docs/phase3-reval-compatible-switch.png` — shiba visible chasing the rider in the bear forest.
6. Recovery: `grandma-trike-chase` ends `completed` → `grandma-calm-cruise` accepted, grandma-8 ENTERING, ends `completed`. Screenshots `docs/phase3-reval-grandma-chase.png` and `docs/phase3-reval-grandma-recovery.png`.
7. Switch during RECOVERY (`grandma → jiangshi`): 0 exceptions, phase stays RECOVERY. Screenshot `docs/phase3-reval-recovery-switch.png`.
8. Switch after `removeAll()` (`jiangshi → alien`): 0 exceptions, `activeCount` 0. Screenshot `docs/phase3-reval-after-removeall-switch.png`.

Exit to menu: world `STOPPED`, `activeCount` 0. The environment-switch regression itself (all 12 envs, 15 switches, 0 exceptions) is in `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md` §5.2 (driver `scripts/env-switch-probe.mjs`, log `docs/env-switch-full-log.json`).

**Driver bugs found and fixed (driver-side, not product code):** (a) an unchecked `requestEncounter` return let a natural scheduler pick replace the intended encounter during a slow env switch — fixed by draining/checking (`ensureIdleAndForce` + asserting the active encounter id); (b) fast-forwarding sim time while waiting for a slow texture load burned through a whole encounter before its first character attached — fixed by waiting on wall-clock time instead. Both are recorded in `docs/TESTING.md` §10.

### 7.4 Performance / safety (measured + verified by inspection)

- Bounded counts: ≤ 1 active encounter, ≤ 2 active encounter characters (shipped defs), ≤ 16 history entries, 60-sample fitness ring. Repeated-cycle test: 3 full scheduler-driven cycles leave `activeCount` 0 and host children 0.
- No per-frame allocation on the hot path (ring slots reused; diagnostics built on read); no `setTimeout`/`setInterval`/`requestAnimationFrame` in `src/encounter/` (grep); no `eval`/`new Function` (grep); no Pixi/DOM imports in `src/encounter/` (grep).
- No trainer resistance commands: the encounter system only reads `FitnessDataAdapter.snapshot()`; grep confirms no `setTargetPower`/ERG/BLE-write calls in `src/encounter/` (only comments stating the prohibition).
- Long-session heap stability: NOT VERIFIED (counts return to 0; heap not measured). 60 FPS: NOT VERIFIED (1.99 fps under software rendering).

## 8. Acceptance criteria

| Criterion | Result |
|---|---|
| Data-driven validated JSON encounter definitions (unique id, type, characters, env compat, eligibility, spawn constraints, intensity, duration, cooldown, warning, exit) | ✅ 5 shipped defs; validator + 13 definition tests |
| JSON never executes code; actions/conditions resolve through registered TS | ✅ validator + grep (no eval/`new Function`); behaviour stays in Phase 2 profiles |
| Adaptive difficulty from power/cadence/speed/HR/freshness/history/current intensity, deterministic fallback, never equates power with unlimited spawning | ✅ D1–D5 + caps; stale → D2; 8 difficulty tests |
| Suspense model CALM → ANTICIPATION → ENCOUNTER → CHASE → PEAK → RECOVERY, warnings, reaction window, cooldowns, max active, no sudden blocking spawns, recovery between majors | ✅ state machine + director tests; warning held 3 s with 0 spawns live |
| Multi-character coordination via definitions only, no hardcoded character ids in the director | ✅ spawnPlan-driven; extensibility grep test |
| Environment compatibility enforced; deterministic mid-encounter switch behaviour | ✅ abort/continue/cancel verified live + unit-tested |
| Minimum viable set: single, two-character, warning/anticipation, recovery/cooldown, only the four validated characters | ✅ 5 defs (incl. the extra grandma single that makes recovery reachable); no new assets, no audio, no BLE control |
| Automated tests (all listed areas) | ✅ 46 new tests, 135/135 total |
| Electron runtime verification (single, two-char, anticipation, chase/peak, recovery, env switching, no leaked characters) | ✅ all six checks passed; zero leaks |
| Electron runtime: no console errors | ✅ **MET after the fix** — the revalidation run (`docs/phase3-revalidation-log.json`) and the env-switch probe (`docs/env-switch-full-log.json`) both report 0 console errors/exceptions. (Originally ❌ NOT MET: one pre-existing Pixi exception during the `foodpanda` env switch; fixed 2026-12-11, see `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`.) |
| Performance/safety (bounded, no per-frame allocation where avoidable, no unmanaged timers, no leaks, no resistance commands, no unverified 60 FPS claim) | ✅ greps + measurements; 60 FPS explicitly not claimed |

## 9. Known limitations

1. **Pre-existing environment-switch render failure (Phase 1 bug) — FIXED 2026-12-11.** Root cause was a texture-ownership error in `EnvironmentManager.switchTo` (all 12 environments share the L3 lamp file; Pixi dedups by src URL, so unloading the old environment destroyed the texture the new environment was already using), not a render race. Full report: `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`. The fix (skip shared srcs on unload + re-validate cached textures) is covered by 8 new unit tests and a 12-environment Electron regression; all five encounters were visually revalidated (§7.3 revalidation addendum).
2. **Ambulance reachability in live play not observed.** Base intensity 4 needs D4+; verified via the force hook only.
3. **Natural scheduling in live play partially verified.** Determinism proven in unit tests; the Electron run used forced triggers. A long natural session was not observed live.
4. **HUD pill lags one phase at ~2 fps.** The pill updates on real frames, so under software rendering it can briefly show the previous phase (observed once: `恢復中` during ANTICIPATION, corrected on the next frame; the warning screenshot shows the correct text). Not a logic bug.
5. **60 FPS, long-session heap, real BLE: NOT VERIFIED** (same caveats as Phases 1–2).
6. **Director sim time vs wall time under software rendering.** The 100 ms dt clamp makes sim time run at ~0.13–0.2× wall time; the runtime driver fast-forwarded the director through CDP to keep the run practical. On real GPU hardware the pacing will be wall-clock.

## 10. Phase 4 recommendations

1. ~~Fix the environment-switch render failure first (§9.1)~~ — **DONE 2026-12-11** (see §9.1 and `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`); the Electron verification was re-run and the ambulance + grandma encounters are confirmed visually.
2. **Natural-scheduling live soak:** run a 20–30 min unforced session on real GPU hardware; log encounter order, difficulty trace and phase timings; confirm the scheduler picks feel paced (no bunching, recovery respected) and measure FPS properly.
3. **Difficulty calibration with real riding:** the D4+ gate for the ambulance and the 1.15 power-ratio step-up threshold are untested against real riders; collect a real session and tune `minDifficulty`/caps if high-intensity encounters are unreachable or too frequent.
4. **Dev encounter panel:** expose `requestEncounter` + difficulty override in the `#char-dev` panel (the hooks already exist) so future visual checks don't need CDP.
5. **Audio hooks (optional):** the ambulance warning is visual only; if siren audio is added later, it must be a separate asset decision (no audio assets exist today) and must respect the warning lead time.
6. **Long-session heap measurement:** add a heap-sampling run (e.g. 30 min with repeated encounters) to close the heap-stability gap.
