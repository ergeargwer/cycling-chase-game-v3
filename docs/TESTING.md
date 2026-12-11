# Testing — Phases 1–3 + environment-switch fix

## 1. Test infrastructure

- **Runner:** Node.js built-in test runner (`node:test` + `node:assert/strict`),
  executed through `tsx` (`tsx --test src/tests/*.test.ts`).
  `tsx` is needed because Node's native ESM loader requires file extensions
  on relative imports and does not resolve JSON imports from TS the way Vite
  does; `tsx` resolves both. No other test framework was added (v2 had none).
- **Command:** `npm test`
- **Scope rule:** unit tests cover **pure modules only** (no Pixi, no DOM,
  no GPU, no BLE hardware). Anything needing Pixi is verified by the Electron
  runtime check (§3) instead of being faked in a test — with one deliberate
  exception: `src/tests/environment-manager.test.ts` drives the real
  `EnvironmentManager` against a fake Assets backend that faithfully
  reproduces Pixi 8.23's cache semantics (loader dedups by src URL; unload
  destroys the texture and nulls its source). The fake exists only to pin
  the manager's unload/reuse decisions; the real loader path is proven by
  the Electron env-switch probe (§12).

## 2. Unit tests (23 tests, all passing at Phase 1 completion)

| File | Coverage |
|---|---|
| `src/tests/core.test.ts` (8) | GameLoop: clock establishment, 100 ms delta clamp, pause stops ticks + resume re-bases without a jump, handler add/remove/destroy. GameState: 6 plans, unknown-plan fallback, segment advance after 5 min, speed model (120 W → 20.16 km/h, 384 px/s; 0 W floor). EventBus: emit/unsubscribe. |
| `src/tests/world.test.ts` (6) | WorldState legal/illegal transitions. EnvironmentConfig: 12 environments validate clean, layer speeds are exactly [0.05, 0.18, 0.45, 0.88, 1.00, 1.25], unknown id → `shiba`, validator catches bad fog/speed/duplicate ids. Parallax math: offsets per speed factor, wrap-around. SafePlayArea: 1280×760 → ground 592.8, rider 275 px. Terrain: height continuous, grade finite. |
| `src/tests/fitness.test.ts` (6) | Simulator deterministic repeatability (same seed → identical 30-sample sequence), different seeds diverge, samples within 0.55–1.35× of target. Adapter: sim snapshot valid; missing HR → `null` (never invented); stale BLE (>3000 ms) → `stale` event + sim fallback, fallback power is not the stale 250 W; BLE disconnect → immediate sim fallback. |
| `src/tests/ik.test.ts` (3) | IK joint exactly `upperLen` from root, end on the root→target ray, unreachable target clamped without NaN, bend direction flips the knee side. |

## 3. Runtime verification (Electron, headless Xvfb + CDP)

Performed 2026-12-11 against the production build (`dist/` + `dist-electron/main/`):

1. App launches under `xvfb-run`, page `file://…/dist/index.html` loads, title correct.
2. Menu renders; clicking **進入世界** reaches `RUNNING` (9.7 s first load — texture
   loading under software GL; see report §Known limitations).
3. While `RUNNING`: HUD shows live values (e.g. 127 W / 87 RPM / 21.3 km/h / 00:00);
   rider created (`isReady: true`, display height 263 px at the actual window size);
   parallax tile offsets move (ΔL1 −15.4 px, ΔL2 −38.4 px over 1 s at the measured
   frame rate); crank angle advances.
4. Space pauses (`PAUSED`, parallax frozen), Space resumes (`RUNNING`).
5. HUD environment select switches `shiba → bear`; world stays `RUNNING`, elapsed
   time preserved, rider still ready, HUD environment label updates.
6. Esc pauses, Esc again exits to menu (`STOPPED`, menu visible, HUD hidden).
7. Screenshot (`docs/phase-1-world-screenshot.png`) visually confirms the rider,
   parallax forest, lamps, moon, road, and HUD.
8. No console errors/exceptions in the second CDP run (after the `Assets.cache.has`
   fix; the first run only showed Pixi "asset not in cache" warnings from
   `Assets.get` on first load, which the fix removes).

## 4. What was NOT tested / NOT verified

- **60 FPS: NOT VERIFIED.** Measured 1.5–1.8 fps under Xvfb software rendering
  (SwiftShader, shared 1.5-CPU VM). This measures the test environment, not the
  game on real GPU hardware. No FPS claim is made for real hardware.
- **BLE hardware: NOT VERIFIED.** No trainer was connected. BLE code paths were
  exercised only via injected samples in unit tests and the `no-ble` mock path.
- **Web (browser) runtime: partially verified.** Dev server (`vite`, port 5174)
  serves the entry and `/@fs` modules with HTTP 200; `vite preview` serves the
  production build with HTTP 200 (index, JS bundle, rider/environment PNGs).
  No interactive browser session was driven.
- **Raspberry Pi 5 / Windows packaging: NOT VERIFIED.** No `electron-builder`
  packaging run was performed in Phase 1.
- **L1/L2 tile seamlessness: NOT VERIFIED by inspection of a full pan.** The
  screenshot shows no visible seam in the captured frame, but the 1600 px art
  was not proven seamless across a full tile cycle.
- **Memory growth over long sessions: NOT VERIFIED.** No long-run measurement
  was taken; the design (no per-frame allocation, texture unload on switch)
  is the mitigation, not a measurement.

## 5. How to re-run

```bash
cd ~/workspace/cycling-chase-game-v3
npm test                  # unit tests (198 tests: 23 Phase 1 + 66 Phase 2 + 46 Phase 3 + 8 env-switch regression + 21 Phase 4 + 34 Phase 5)
npx tsc --noEmit -p tsconfig.json
npx tsc --noEmit -p tsconfig.electron.json
npm run build             # full build: tsc + vite build + electron tsc
node scripts/phase4-verify.mjs   # Phase 4 Electron journey (needs the production build first)
node scripts/phase5-verify.mjs   # Phase 5 Electron journey: Phase 4 + audio/BLE-bridge/perf/menu checks
```

## 6. Phase 2 tests (66 tests)

| File | Coverage |
|---|---|
| `src/tests/character-definition.test.ts` (13) | All 4 shipped definitions validate clean; missing field, invalid ids, reserved `rider`, rigType/rig mismatch, bad threat/display, unknown env, unknown props, bad spawn rules, missing asset (exact path in the error), profile-id mismatch, bad `audioProfile` type. |
| `src/tests/behavior-profile.test.ts` (14) | Shipped profile validates clean; missing initial state, initial not in states, transition to/from unknown state, unknown condition/action, bad action params/timeout, timeout without `timeoutTo`, self-transition rules, duplicate state/action ids, unknown animation name, unknown props. |
| `src/tests/character-registry.test.ts` (8) | All 5 definitions discovered + validated; duplicate id, missing asset, profile-id mismatch, unknown action/condition rejected; unknown id throws with the registered list; definitions are frozen (mutation throws, value unchanged). |
| `src/tests/behavior-runtime.test.ts` (14) | Initial state, entry-actions-once, event transitions, action-completion transitions, timer/timeout, priority + stable declaration order, at most one transition per tick, `distanceReached`, action cancellation on transition, no event leakage across states, reset/dispose, invalid dt recorded, failing action recorded, determinism (identical inputs → identical traces), linear `move` (no compounding — regression test). |
| `src/tests/character-manager.test.ts` (13) | Spawn valid, reject unknown id / disallowed position, init-failure cleanup, full shiba lifecycle to auto-removal, distinct FSMs per character, event dispatch, remove one/all, 50× spawn/remove no leaks, read-only views; rig integration: correct actor per rigType, missing texture names the exact path, creature animation switching, ambulance beacon states, destroyed actor no-op + idempotent destroy. |
| `src/tests/character-extensibility.test.ts` (4) | **Acceptance test:** no file under `src/core/` or `src/world/` mentions any character id or references the framework in code (except the documented generic wiring in `core/Game.ts`); `night-market-vendor` discovered + validated from JSON alone; spawns, runs its FSM (`ENTERING → IDLE → EXITING`), auto-removes, disposes cleanly; fixture assets exist in the manifest. |

Rig-integration tests use headless Pixi (`PIXI.Texture.EMPTY` via an injected
fake loader — no GPU, no canvas). The real `PIXI.Assets` loader path is
exercised by the Electron runtime smoke test (§7), not by unit tests.

## 7. Runtime verification (Electron, headless Xvfb + CDP) — Phase 2

Performed 2026-12-11 against the production build (`dist/`), served by
`vite preview` and loaded in Electron with `?chardev=1` (driver:
`/tmp/phase2-cdp.mjs`; log: `docs/phase-2-runtime-log.json`):

1. Registry loads in the app: 5 characters
   (`ambulance:vehicle_rig`, `foodpanda:vehicle_rig`, `grandma:vehicle_rig`,
   `night-market-vendor:vehicle_rig`, `shiba:creature_sheet`).
2. World reaches `RUNNING`; each of the 5 characters spawns (ENTERING,
   visible, at the spawn position), advances its FSM (shiba APPROACH,
   grandma CRUISING, foodpanda OVERTAKING, ambulance SIREN_DRIVE, vendor
   completes and auto-removes), and is removed cleanly (`activeCount` 0).
3. Shiba full lifecycle observed live: ENTERING → APPROACH → CHASE → ESCAPE
   → auto-removed after ~38 s real time (sim time runs slower than real time
   under software rendering because of the 100 ms delta clamp).
4. Screenshots (`docs/phase-2-*.png`) visually confirm each character
   rendered: shiba running beside the rider, grandma/foodpanda/ambulance
   chassis + wheels, vendor fixture; dev panel shows live FSM state.
5. **Zero console errors** across the whole run.

Bugs found by runtime verification (both fixed, with regression tests):
- The loader's `import.meta.glob` initially also matched the two
  `*.schema.json` files and failed the registry load; the game correctly
  kept running without characters. Fixed by skipping `*.schema.json`.
- `move` actions compounded their displacement (start position re-read every
  tick), sending characters thousands of px off-screen. Fixed by capturing
  the start position once at action start; regression test
  `runtime: move advances linearly…` added.

## 8. What is still NOT verified (Phase 2)

- **60 FPS: NOT VERIFIED** (same software-rendering caveat as Phase 1).
- **Long-session heap stability: NOT VERIFIED.** The 50× spawn/remove test
  proves instance/host-child counts return to 0; it does not measure heap.
- **Real BLE: NOT VERIFIED.**
- **Vehicle wheel calibration:** wheel positions are fractional estimates;
  screenshots show them plausible, but no per-character layout calibration
  against the v2 rig tables was done (see `PHASE-2-ASSET-DECISIONS.md` §3).

## 9. Phase 3 tests (46 tests)

| File | Coverage |
|---|---|
| `src/tests/encounter-definition.test.ts` (13) | All 5 shipped definitions validate clean; unknown character, environment not allowed for a character, impossible pairing (no shared env), type/character mismatch, bad spawn position, spawn-plan/character-set mismatch, same-position stagger < 0.5 s, peak < base, bad durations/cooldown/weight, warning lead rules, `durationElapsed` mandatory, unknown keys/bad id/bad eligibility, duplicate ids abort load, registry frozen. |
| `src/tests/encounter-registry.test.ts` (7) | Eligibility by environment/level/phase/session time; encounter cooldown; per-character cooldown + recovery exemption; unknown id throws; scheduler determinism (same seed → same picks; different seeds diverge); unknown environment never picks. |
| `src/tests/adaptive-difficulty.test.ts` (8) | Starts D2; step-up rules + 30 s rate limit; step-down (never punishes); stale → D2 fallback + suspended step-up + 10 s fresh recovery; missing HR is not degraded; low cadence blocks step-up; history bounded at 16 + gates step-up; invalid dt ignored, debug hook, reset. |
| `src/tests/threat-manager.test.ts` (3) | Peak ≥ 4 forces a warning even when JSON says no; low-intensity needs no warning, no PEAK phase; caps never allow unlimited spawning. |
| `src/tests/encounter-director.test.ts` (13) | Scheduler-driven single encounter full lifecycle + cleanup; two-character staggered spawn + removal; warning lasts the full lead with zero spawns; cooldown blocks re-trigger, max-one-active; stale fitness → D2 fallback, keeps running; env switch aborts incompatible / keeps compatible / cancels pending warning; 3 repeated cycles, no leaks; spawn failure aborts gracefully; deterministic scheduling (same seed → same encounter order); recovery sequence (grandma chase → calm cruise → CALM); stop() cleanup, invalid dt, idempotent destroy; PEAK entered for peak ≥ 3 only. |
| `src/tests/encounter-extensibility.test.ts` (1) | No file under `src/core/` or `src/world/` mentions any encounter id; `src/world/` (and `src/core/` except the documented `Game.ts` wiring) does not reference the encounter framework in code. |
| `src/tests/encounter-test-helpers.ts` | Shared fixtures (not a test file): real registries + real `CharacterManager` with the Phase 2 fake texture loader, controllable fitness/env providers, `stepFor`/`stepUntil` drivers. |

## 10. Runtime verification (Electron, headless Xvfb + CDP) — Phase 3

Performed 2026-12-11 against the production build (`dist/`), driven by
`/tmp/phase3-cdp.mjs` (log: `docs/phase-3-runtime-log.json`); the director's
sim time was fast-forwarded through CDP (`director.update(0.5)`), while real
frames kept rendering. FPS sample 1.99 (software rendering — test-env
measurement, not a real-GPU claim).

1. Registry loads in the app: 5 encounters; 5 characters (incl. the
   `night-market-vendor` fixture). World reaches `RUNNING`.
2. Single encounter: `shiba-roadside-chase` forced, shiba spawns (ENTERING,
   visible), CHASE observed, ends `completed`, `activeCount` returns to 0.
3. Two-character encounter: `shiba-foodpanda-rush` forced, shiba then
   foodpanda spawn (staggered), both ACTIVE at once, ends `completed`,
   `activeCount` returns to 0. Screenshot `docs/phase-3-multi-encounter.png`
   shows both characters rendered beside the rider.
4. Warning encounter: env switched to `foodpanda`,
   `ambulance-siren-warning` forced → ANTICIPATION, HUD pill shows
   `警告：救護車鳴笛接近即將出現`, zero spawns for the full 3 s lead, then
   the ambulance spawns (ENTERING, PEAK observed), ends `completed`.
5. Env switch aborts incompatible encounter (`shiba → foodpanda` mid-chase:
   outcome `aborted-environment`, `activeCount` 0); compatible switch
   (`shiba → bear` mid-chase, game paused during the slow texture load)
   keeps the encounter (phase CHASE, `activeCount` 1), ends `completed`.
6. Recovery sequence: env `grandma`, `grandma-trike-chase` forced → ends
   `completed` → `grandma-calm-cruise` requested (no force) → grandma
   spawns in RECOVERY → ends `completed` → back to CALM.
7. Exit to menu: world `STOPPED`, `activeCount` 0.
8. **One console exception, pre-existing and unrelated to encounters:**
   switching to the `foodpanda` environment throws Pixi
   `TypeError: Cannot read properties of null (reading 'alphaMode')` in the
   render pipeline and the world canvas goes black for the rest of the
   session (HUD/DOM keeps working; encounter logic is unaffected).
   Reproduced with **zero encounter interaction** (`/tmp/phase3-env-probe.mjs`,
   log `docs/phase-3-env-probe-log.json`, screenshots
   `docs/probe-*.png`): shiba renders fine, the `foodpanda` switch throws
   and blackens the canvas, switching back to `bear` stays black. The
   switch path (`src/world/`, `EnvironmentManager`/`SceneManager`) is
   Phase 1 code, untouched by Phase 3 (sha256-verified). Consequence for
   this phase: the ambulance, compatible-switch and grandma-recovery
   encounters are verified by diagnostics + HUD + dev panel, **not**
   visually — their screenshots show a black canvas with a live HUD.
   The shiba single + multi encounters are verified visually (taken before
   any environment switch).

   **Fixed 2026-12-11** (see `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`):
   the root cause was a texture-ownership error in `EnvironmentManager`
   (all 12 environments share the L3 lamp file; Pixi dedups by src URL),
   not a render race. All five encounters were visually revalidated after
   the fix — see §13.2.

Bugs found by runtime verification (driver-side, both fixed in the driver,
not in product code):
- The first driver run treated an unchecked `requestEncounter` return as
  success: a natural scheduler pick (multi) had started during a slow env
  switch, the force request returned `false`, and the driver then tested
  the wrong encounter. Fixed by draining/checking (`ensureIdleAndForce` +
  asserting the active encounter id).
- The first `waitActiveCount` fast-forwarded sim time while waiting for a
  slow texture load, burning through the whole encounter before the first
  character attached. Fixed by waiting on wall-clock time instead.

## 11. What is still NOT verified (Phase 3)

- **60 FPS: NOT VERIFIED** (same software-rendering caveat as Phases 1–2).
- **Long-session heap stability: NOT VERIFIED.**
- **Real BLE: NOT VERIFIED.** Difficulty fallback paths are unit-tested with
  injected stale snapshots only.
- **Ambulance reachability in live play: NOT VERIFIED.** Base intensity 4
  needs D4+, which requires sustained strong riding; the encounter is
  verified via the dev `requestEncounter(id, { force: true })` hook.
- **Natural (unforced) scheduling in live play: PARTIALLY VERIFIED.**
  Scheduler picks are proven deterministic in unit tests and the director
  ran scheduler-driven cycles in unit tests, but the Electron run used
  forced triggers; a long natural session was not observed live.
- **Environment-switch render failure (pre-existing, §10.8): FIXED 2026-12-11.**
  Root cause was a texture-ownership error in `EnvironmentManager.switchTo`
  (all 12 environments share the L3 lamp file; Pixi dedups by src URL, so
  unloading the old environment destroyed the texture the new environment
  was already using). See `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md` and
  the new verification sections §12–§13.

## 12. Environment-switch regression tests (8 tests)

Added 2026-12-11 with the fix for the pre-existing Phase 1 render bug
(full report: `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`).

| File | Coverage |
|---|---|
| `src/tests/environment-manager.test.ts` (8) | Shared L3 survives a switch (same Texture instance, stays alive); unshared L1/L2 still unloaded on switch; sequential switches through all 12 environments keep every texture live; 5× repeated switching between two environments; revisiting an environment reloads its unloaded textures fresh (stale alias cache entry not reused); partial load failure never destroys the active environment's textures; dispose unloads current textures; unknown id falls back to shiba and stays live. The fake Assets backend reproduces Pixi 8.23 semantics (src-URL dedup; unload destroys the texture + nulls the source and removes only the src cache key). Verified to fail against the pre-fix implementation. |

## 13. Runtime verification (Electron, headless Xvfb + CDP) — environment switching + Phase 3 revalidation

Performed 2026-12-11 against the production build (`dist/`) after the fix.

### 13.1 Environment-switch probe — all 12 environments

Driver `scripts/env-switch-probe.mjs` (`full` mode; log
`docs/env-switch-full-log.json`, screenshots `docs/probe-*.png`); brightness
measured with `scripts/png-brightness.py` (0–765 scale; black canvas ≈ 34,
live world ≈ 92–188; frame-to-frame pixel diff ≈ 0 when frozen, ≈ 27–62
when rendering). 15 switches, **0 exceptions, 0 console errors**:

1. Initial load (`shiba`): RUNNING, brightness 112.8, frame diff 35.9.
2. `shiba → foodpanda`: ok, L3 same instance + alive, brightness 116.7.
3. Sequential through all 12 (`bear, godzilla, redlady, jiangshi, alien,
   dumptruck, foodpanda, grandma, ambulance, firetruck, bikini`): all ok,
   brightness 92.0–188.1, all frame diffs live.
4. Return to `shiba`, then repeated `shiba → foodpanda → bear → foodpanda`:
   all ok, L3 alive throughout.

Pre-fix baseline (same driver, `repro` mode): 1 `alphaMode` exception on
the first switch, brightness 112.8 → 33.9, frame diff 35.4 → 0.20; a
`shiba → bear`-only control run also threw identically, proving the bug
was never foodpanda-specific.

### 13.2 Phase 3 visual revalidation — all five encounters

Driver `scripts/phase3-revalidate.mjs` (log
`docs/phase3-revalidation-log.json`, screenshots
`docs/phase3-reval-*.png`); director sim time fast-forwarded through CDP
(`director.update(0.5)`) while real frames rendered; environment switches
go through the HUD select (the real user path, including
`encounterDirector.notifyEnvironmentChanged`). **0 console
errors/exceptions in the whole run.** Every encounter is confirmed by
runtime state **and** a screenshot with the character(s) visibly rendered:

1. `shiba-roadside-chase` (env `shiba`): CHASE, shiba-1 ENTERING visible,
   ends `completed`, `activeCount` 0.
2. `shiba-foodpanda-rush` (env `shiba`): both ACTIVE at once
   (`foodpanda+shiba`, 2.5 s stagger), ends `completed`.
3. `ambulance-siren-warning` (env `foodpanda`, switch first: 0 exceptions):
   ANTICIPATION, HUD `警告：救護車鳴笛接近即將出現`, `activeCount` 0 at
   2 s into the 3 s lead, then ambulance-4 ENTERING, ends `completed`.
   The ambulance is now confirmed visually in the foodpanda street.
4. Env abort: chase CHASE `activeCount` 1 → switch `shiba → foodpanda`
   (0 exceptions) → RECOVERY, `aborted-environment`, `activeCount` 0.
5. Compatible switch: chase CHASE `activeCount` 1 → switch `shiba → bear`
   (0 exceptions) → phase stays CHASE, `activeCount` 1, shiba-6 still
   active, ends `completed`.
6. Recovery: `grandma-trike-chase` ends `completed` →
   `grandma-calm-cruise` accepted, grandma-8 ENTERING, ends `completed`.
7. Switch during RECOVERY (`grandma → jiangshi`): 0 exceptions, phase
   stays RECOVERY.
8. Switch after `removeAll()` (`jiangshi → alien`): 0 exceptions,
   `activeCount` 0. Exit to menu: world `STOPPED`, `activeCount` 0.

## 14. Phase 4 tests (21 tests)

| File | Coverage |
|---|---|
| `src/tests/resource-lifecycle.test.ts` (8) | Real `CharacterFactory` + real `pixiTextureLoader` against a fake Assets backend reproducing Pixi 8.23 semantics (src-URL dedup; unload destroys the texture + nulls the source and removes only the src cache key): live-cache reuse; respawn after unload returns a live texture, never the destroyed one; destroyed source treated as stale; two definitions sharing one src file — releasing one must not unload (per-src refcounting); partial-load rollback (refcount back to 0, rolled-back part unloaded); actor destroy never unloads shared textures; 50× spawn/remove leak-free (refcounts 0, host empty); failed actor init leaves nothing. |
| `src/tests/session-lifecycle.test.ts` (13) | Director: start() with a live encounter ends it (no orphaned characters, last-encounter reset, scheduler back to 8 s); stop during ANTICIPATION / RECOVERY / active two-character encounter (0 characters, clean restart); 5 start/stop cycles with encounters (0 characters every time); stop idempotent. Fitness: `resetSession()` reproduces the first deterministic sample (this caught a real bug: `FitnessSimulator.reset()` did not reset the PRNG — fixed). WorldManager with injected fake environment backend + stub rider: stop ordering (beforeStop → rider dispose → scene clear → env unload, asserted via an order log); repeated start/stop (exactly one rider root, game layer empty after each stop); stop during PAUSED + fresh restart; rider-failure cleanup (env disposed, scene cleared, later start succeeds); concurrent env switches (exactly one wins); elapsed frozen while paused; `destroy()` does not destroy an injected (shared) fitness adapter. |

## 15. Runtime verification (Electron, headless Xvfb + CDP) — Phase 4 full journey

Performed 2026-12-11 against the production build (`dist/`). Driver
`scripts/phase4-verify.mjs` (log `docs/phase-4-runtime-log.json`,
screenshots `docs/phase-4-*.png`); environment switches and exits go
through the real user paths (HUD env select, HUD 結束 button, Space /
Esc keys — not direct `worldManager.stop()` calls). **0 console
errors, 0 exceptions, 0 check failures (exit code 0).**

1. Session 1: menu → RUNNING; `shiba-roadside-chase` CHASE → completed,
   0 active. Space pauses (PAUSED, pause overlay visible, GameLoop
   NOT paused, elapsed frozen) → Space resumes (elapsed advances).
   Env `shiba → bear`, still RUNNING. `shiba-foodpanda-rush`: both
   characters active (screenshot) → stop **mid-encounter via the HUD
   exit button** → STOPPED, 0 active, game layer empty, menu visible,
   HUD hidden, session summary shown:
   `上次騎乘 00:07 · 遭遇 2 次（結束 1 次）· 難度 D2`.
2. Session 2: fresh start (CALM/D2, 0 characters); env `foodpanda`;
   `ambulance-siren-warning`: ANTICIPATION with 0 characters during
   the warning lead, ambulance spawns, ends `completed`. Pause, then
   **Esc exit-to-menu while PAUSED** → STOPPED, 0 active, loop not
   paused.
3. Session 3 (the D1 regression proof): start after the paused exit —
   **live, not frozen**: elapsed 0.1 → 1.3 over 6 s real time, parallax
   L1 −9.4 → −68.0 px, L2 −23.6 → −169.9 px. `grandma-trike-chase` →
   completed, `grandma-calm-cruise` → completed, HUD exit → clean stop,
   summary updated.
4. Double-click on 進入世界: single RUNNING session, menu hidden; exit
   clean.

## 16. Performance measurement (Phase 4) — what was measured, what was not

Measured in the same Electron run as §15 (Xvfb software rendering,
SwiftShader, shared 1.5-CPU VM — the test environment, not hardware):

- FPS: **1.82 over 5 s real time** while RUNNING in session 3.
- JS heap (`performance.memory`): **10 MB before sessions → 10 MB
  after** three sessions plus a double-click session (no growth).
- `gameLayer` children 0 and active characters 0 after every stop;
  0 unhandled rendering exceptions across the run.

**NOT VERIFIED (unchanged from earlier phases): 60 FPS** (no
real-GPU evidence); **real GPU, Raspberry Pi 5, Windows packaging**;
**BLE hardware** (no trainer connected; BLE paths only via injected
samples and the `no-ble` mock); **long-session soak** (no multi-hour
run — heap stability across repeated sessions is not a soak test).
No BLE resistance control was introduced in Phase 4.

## 17. Phase 5 tests (34 tests; 198 total)

| File | Coverage |
|---|---|
| `src/tests/ble-lifecycle.test.ts` (9) | Fake bridge with subscription counting: exactly 3 subscriptions; destroy unsubscribes all (idempotent); destroyed adapter ignores late data; two adapters independent; 10× connect/disconnect cycles; 5× `resetSession()` leaves BLE untouched; stale fallback + `stale` state; scan guard; `disconnectBle` with a silent bridge; duplicate samples counted, values idempotent. |
| `src/tests/audio-manager.test.ts` (11) | Bundled profile JSON validates clean, all 16 profiles known, no profile id names a character; validator rejects bad data; play + throttle; unknown profile = recorded no-op; voice limit (low priority refused, high priority evicts); ambience start/replace/no-duplicate; stopAll + pause/resume suppression; mute/volume persistence + clamping; backend failure degrades silently and the next play works; NullBackend; dispose idempotent + play-after-dispose no-op. |
| `src/tests/audio-integration.test.ts` (7) | Router: session start/end + ambience; env switch + unknown-env fallback; pause/resume via `state-changed`; siren vs generic warning, chase-start, unknown-encounter safety, PEAK/RECOVERY; character spawn profile / fallback / silent removal; dispose unsubscribes everything; real `CharacterManager` emits `spawned`/`removed` with the definition `audioProfile`. |
| `src/tests/performance-monitor.test.ts` (7) | Empty monitor = zeros + null heap; steady 16.7 ms frames → ~60 fps; P95/P99 tail + dropped-frame counting; invalid frame times ignored; heap only when supplied; counts + reset; rolling window keeps newest 120. |

## 18. Runtime verification (Electron, headless Xvfb + CDP) — Phase 5

Driver: `scripts/phase5-verify.mjs`; log: `docs/phase-5-runtime-log.json`.
Production build, `?chardev=1`. **0 console errors, 0 exceptions,
0 check failures.** The full Phase 4 journey (3 sessions, encounters,
warning, recovery, double-click guard) passed unchanged, plus Phase 5
checks: menu subtitle has no phase number; mute button present and its
toggle flips `muted` true then false; `bleBridge.onData` returns an
unsubscribe function (idempotent when called twice); audio backend is
`web-audio` with 0 errors at session start; ambience `ambience-night`
starts on session start; audio pauses while the world is paused and
resumes after; no ambience and not paused after session end (including
mid-encounter HUD exit and paused Esc exit); performance snapshot has
samples, finite ordered P95/P99, and a reported heap (9.54 MB mid-run).

## 19. Performance measurement (Phase 5) — what was measured, what was not

Measured in the same Electron run as §18 (Xvfb software rendering,
SwiftShader, shared 1.5-CPU VM — the test environment, not hardware).
Full detail: `docs/PHASE-5-PERFORMANCE-REPORT.md`.

- FPS: **1.82** (rAF 5 s and the in-product `PerformanceMonitor` agree).
- Frame time avg 96.2 ms; P95/P99/worst **100 ms — saturated at the
  100 ms `MAX_DELTA_SEC` clamp**, so the percentiles describe the clamp
  under software rendering, not raw frame cost.
- JS heap: **10 MB before → 10 MB after** (CDP `performance.memory`).
- `textureCacheEntries` reported as `null` (unavailable):
  `PIXI.Assets.cache.size` is not exposed as a plain number in this
  Pixi 8 build; the monitor reports `null` rather than guessing.

**NOT VERIFIED (unchanged): 60 FPS** (no real-GPU evidence); **real BLE
trainer** (procedures H1–H6 in `docs/PHASE-5-BLE-VALIDATION.md`, none
executed); **Raspberry Pi 5 / Windows packaging**; **packaged Linux
build** (electron-builder `--linux --x64 --dir` is BLOCKED in this
environment: the `@abandonware/noble` native rebuild stalls — remote
rebuild sat at 0 CPU for 8+ minutes, local `electron-rebuild` stalled
at "- Searching dependency tree", and no compiled `.node` binding exists
under `node_modules/@abandonware/`). No BLE resistance control was
introduced in Phase 5. No recorded audio assets exist; all sound is
synthesised Web Audio tones (see `docs/PHASE-5-AUDIO-SPEC.md`).
