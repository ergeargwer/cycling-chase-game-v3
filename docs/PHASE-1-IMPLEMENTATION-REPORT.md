# Phase 1 — Core World Prototype: Implementation Report

- **Date:** 2026-12-11
- **v3 repo:** `~/workspace/cycling-chase-game-v3` (local only; no git repo and no GitHub repo exist yet — `git status` fails in this directory)
- **v2 audit copy:** `~/workspace/cycling-chase-game-v2-audit`, commit `2fcbd334f3740952ec8fcb25998d953d6fbdef9b` — **untouched** (verified: `git status --porcelain` empty, HEAD `2fcbd33`)
- **Status: PARTIAL — core world complete and verified in Electron; 60 FPS not verified (see §8).** All Phase 1 acceptance criteria are met except the FPS goal, which is an acceptance *goal*, not a presumed result, and is explicitly marked NOT VERIFIED.

## 1. Summary

Phase 1 delivers a functioning continuous cycling world. The app launches in dev
mode and as a production Electron build, shows a menu (plan + environment
selection, BLE scan), enters a running world with the modern rider (cyclist rig +
2-Bone IK) pedalling over a modern six-layer parallax environment, drives
power/cadence/speed/HR from a simulation (no trainer needed, BLE path kept
compatible), shows a live glassmorphism HUD, pauses/resumes with Space/P and
Esc, switches environments mid-session without breaking the loop or losing
session time, and exits cleanly to the menu. Verified live in Electron via CDP,
including a screenshot (`docs/phase-1-world-screenshot.png`).

## 2. Implemented vs not

| Area | Status |
|---|---|
| App launch (dev + production Electron) | Implemented, verified |
| Menu → world → menu flow | Implemented, verified (CDP) |
| World state machine (IDLE/INITIALIZING/RUNNING/PAUSED/STOPPING/STOPPED) | Implemented, unit tested |
| Modern parallax (L0–L6) moving with delta time, wrapping tiles | Implemented, verified (offsets move; screenshot) |
| Environment switching (12 envs, dev HUD control) | Implemented, verified (shiba → bear, session preserved) |
| Rider renders with modern assets, pedals, responds to sim (cruise/sprint) | Implemented, verified (screenshot + crank advance) |
| Sim fitness (deterministic + variable), HUD receives data | Implemented, unit tested + verified live |
| Stale BLE handling (>3 s → sim fallback) | Implemented, unit tested |
| Pause/resume (no duplicate loops/listeners, no jump) | Implemented, unit tested + verified live |
| No BLE resistance control / no ERG writes from renderer | Implemented (no `ble:set-power` call exists in renderer code) |
| WorldManager free of chaser references | Implemented, verified by grep |
| Data-driven environments | Implemented (JSON + validator, 12 envs) |
| Unit tests execute | Implemented — 23/23 pass |
| Production build executes | Implemented — `npm run build` passes |
| 60 FPS | **NOT VERIFIED** — 1.5–1.8 fps measured under Xvfb software rendering (see §8) |
| BLE hardware | **NOT VERIFIED** — no trainer connected |
| Long-session memory growth | **NOT VERIFIED** — no long-run measurement |

## 3. Files created

**Code (26 files):**
- `src/core/EventBus.ts`, `GameLoop.ts`, `GameState.ts`, `Game.ts`
- `src/world/WorldManager.ts`, `WorldState.ts`, `WorldContext.ts`, `EnvironmentManager.ts`, `EnvironmentConfig.ts`, `SceneManager.ts`, `ParallaxWorld.ts`, `SafePlayArea.ts`, `terrain-model.ts`, `visual-config.ts`
- `src/fitness/FitnessDataAdapter.ts`, `FitnessState.ts`, `FitnessSimulator.ts`, `BleBridge.ts`
- `src/characters/CharacterActor.ts`, `RiderController.ts`, `rig/cyclist-rig.ts`, `rig/ik-solver.ts`
- `src/camera/CameraController.ts`
- `src/ui/HUDManager.ts`, `WorldStatusUI.ts`
- `src/renderer/index.ts`, `index.html`, `styles.css`
- `src/main/index.ts`, `ble-manager.ts`, `ipc-handlers.ts`, `preload.ts`, `noble.d.ts`
- `src/config/environments/environments.json` (12 environments, palettes/fog/road/parallax/particles)

**Tests (4 files):** `src/tests/core.test.ts`, `world.test.ts`, `fitness.test.ts`, `ik.test.ts`

**Assets copied (modern only, 35 files, 18 MB):** `public/assets/characters/modern/rider/*.png` (10),
`public/assets/environments/modern/*/{l1-far,l2-mid}.png` (24) + `foodpanda/l3-lamp.png` (1).
No retro assets copied. `assets/backgrounds/*.jpg` were **not** copied (26 MB, art
references only, not displayed in Phase 1); `artReferencePath` is `null` by design.

**Docs:** `docs/PHASE-1-IMPLEMENTATION-PLAN.md`, `docs/PHASE-1-IMPLEMENTATION-REPORT.md`
(this file), `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/phase-1-world-screenshot.png`.

## 4. Files modified

- `package.json` — test script `tsx --test src/tests/*.test.ts`; added devDependency `tsx@4.23.15` (test runner resolution for extensionless TS + JSON imports).
- `tsconfig.json` — `include` widened from `src/renderer` to `src/**/*`, added `resolveJsonModule`.
- `tsconfig.electron.json` — added missing `esModuleInterop: true` (v2 had it; without it `tsc -p tsconfig.electron.json` failed with TS1259 on `import path from 'path'`); changed `rootDir` from `src/main` to `src` so output is `dist-electron/main/index.js` as package.json `main` requires (with `src/main` the build silently produced `dist-electron/index.js` and Electron failed to launch: "Cannot find module '…/dist-electron/main/index.js'").
- `vite.config.ts` — added `server.fs.allow: [project root]` so the renderer (root `src/renderer`) can import `src/core|world|…` modules.
- `src/*/README.md` (10 files) — placeholder "NOT IMPLEMENTED" notes replaced with Phase 1 status for implemented modules; `encounter/`, `difficulty/`, `audio/` READMEs unchanged (not implemented).
- `package-lock.json` — regenerated by `npm install` (474 packages + tsx).

## 5. Files reused / adapted (from v2, read-only source)

| v2 source | v3 use |
|---|---|
| `main/ble-manager.ts`, `ipc-handlers.ts`, `preload.ts`, `main/index.ts` | Reused near-verbatim |
| `utils/ble-bridge.ts` | Reused (`src/fitness/BleBridge.ts`) |
| `game-state.ts` plans + sim generator | Adapted (plans verbatim; sim formula adapted; DogState/distance model excluded) |
| `visual-config.ts` `MODERN_PARALLAX_SPEED` | Reused (moved to `src/world/visual-config.ts`) |
| `visual-colors.ts` / `visual-lighting.ts` palettes | Adapted into `environments.json` data |
| `environment-config.ts` (12 envs) | Adapted into `environments.json` data |
| `modern-parallax-world.ts` | Adapted (`ParallaxWorld.ts`) |
| `terrain-model.ts`, `visual-scale.ts` (`computeSafePlayArea`) | Reused (pure math) |
| `cyclist-rig.ts`, `ik-solver.ts` | Adapted (input contract without `dogState`/threat; cruise/sprint only) |
| `camera-controller.ts` | Adapted (intro + sprint look-ahead; danger/trauma removed) |
| `hud.ts` / `ui/components.ts` / `ui/theme.ts` | Adapted as DOM HUD (glassmorphism kept) |
| `chase-scene.ts` (~2,300 lines) | **Not copied** — decomposed; road/speed/ground formulas extracted only |
| `retro-parallax.ts`, `style-select-scene.ts`, `RETRO_*`, `?style=` | Discarded, nothing ported |

## 6. Architecture / data flow

See `docs/ARCHITECTURE.md` for the module map, per-frame data flow diagram,
state machines, and the seven invariants (one loop; renderer never touches BLE;
world knows no characters; environments are data; no per-frame allocation in the
hot path; stale data is never fresh; 100 ms delta clamp).

## 7. Commands executed and results

| Command | Result |
|---|---|
| `npm install --ignore-scripts` then `node node_modules/electron/install.js` | PASS — 474 packages; PixiJS 8.23.0; Electron binary installed (the `--ignore-scripts` install had skipped Electron's download; the binary was installed afterwards by running its installer directly) |
| `npm test` | **PASS — 23/23 tests, 0 fail** (`tsx --test`, ~0.8 s) |
| `npx tsc --noEmit -p tsconfig.json` | PASS (after fixing 3 wrong relative import paths) |
| `npx tsc --noEmit -p tsconfig.electron.json` | PASS (after adding `esModuleInterop`) |
| `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`) | **PASS** — Vite built 782 modules in ~6 s; `dist/index.html` + JS bundle (358 kB, 110 kB gzip) + game assets in `dist/assets/`; `dist-electron/main/*.js` |
| `npm run dev:web` (vite, port 5174 — 5173 was taken by another app) | PASS — index 200, rider PNG 200, `/@fs/…/src/core/GameLoop.ts` 200 (fs.allow works) |
| `npm run preview:web` (port 4173) | PASS — index 200, JS bundle 200, rider frame 200 (134,896 B), shiba L2 200 (1,458,390 B) |
| Electron under `xvfb-run` + CDP (`--remote-debugging-port=9222 --no-sandbox`) | PASS — app launches, page loads, menu → RUNNING in 9.7 s (first load), pause/resume, env switch, exit all verified; **0 console errors** in the second run |
| `git status` in v2 audit copy | Clean, HEAD `2fcbd33` — v2 untouched |

## 8. Runtime verification results (Electron, CDP)

- Boot: `window.__game` present, canvas present, menu visible, boot overlay removed.
- Enter world: `RUNNING`, sim snapshot e.g. 127 W / 87 RPM / 21.3 km/h, source `sim`;
  rider ready, display height 263 px (window slightly smaller than 1280×760);
  HUD power/speed/elapsed show live values.
- Parallax moves while running: ΔL1 −15.4 px, ΔL2 −38.4 px over 1 s (ratio 0.40 ≈
  0.18/0.45 speed ratio — correct; absolute magnitude is low because of the
  frame rate, see below). Crank angle advances (5.14 → 1.64 rad over 1 s).
- Pause (Space): `PAUSED`, parallax frozen. Resume (Space): `RUNNING`.
- Env switch (HUD select shiba → bear): stays `RUNNING`, elapsed preserved,
  rider still ready, HUD label "森林黑熊".
- Esc: pause; Esc again: `STOPPED`, menu visible, HUD hidden.
- Screenshot confirms the rider, parallax forest, lamps, moon, road, HUD.

**Performance — NOT VERIFIED at 60 FPS.** Measured **1.5–1.8 fps** while RUNNING
under Xvfb software rendering (SwiftShader, shared 1.5-CPU VM, 1280×760 window,
ULTRA quality). This measures the software-rendering test environment, not the
game on real GPU hardware, so no FPS claim is made for real hardware. A real
consequence was observed and is by design: the 100 ms delta clamp means at
~1.5 fps each frame advances simulation by only 0.1 s, so the world runs in
slow motion (elapsed 00:04 after ~25 real seconds) instead of jumping. First
load to `RUNNING` took 9.7 s (large L2 textures ~1.0–1.8 MB each loading under
software GL). Both numbers must be re-measured on real hardware before any
performance claim.

## 9. Known limitations

1. **FPS / load time under software rendering** (§8). Needs a real-GPU re-measure.
2. **L1/L2 tile seamlessness not proven.** The screenshot shows no seam in one
   frame, but the 1600 px art was not verified across a full tile cycle.
3. **First-load latency 9.7 s** in this environment (see §8).
4. **Pixi "asset not in cache" warnings** appeared in the first CDP run from
   `Assets.get()` on first load; fixed by using `Assets.cache.has()` first —
   second CDP run shows 0 console errors (warnings were not re-collected).
5. **Environment-switch render failure (Phase 1 defect) — FIXED 2026-12-11.**
   `EnvironmentManager.switchTo` unloaded the previous environment's textures
   after loading the new one's, but all 12 environments share the L3 lamp file
   and Pixi dedups by src URL, so the unload destroyed the texture the new
   world was already using; the next render threw `TypeError: Cannot read
   properties of null (reading 'alphaMode')` and Pixi's ticker never
   re-scheduled, blackening the canvas for the session. It was present from
   Phase 1 (the `shiba → bear` check in §3.5 verified logic/DOM state only,
   so it did not detect the throw) and blocked Phase 3's visual verification
   until fixed. Fix + full report: `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`.
6. **Rider head_danger texture is loaded but never shown** (deliberate; no threat
   logic in Phase 1). Rider `nervous`/`exhausted` states are not activated.
7. **No audio** in Phase 1 (out of scope; `audio/` is untouched).
8. **No workout-plan auto-advance ERG writes.** `GameState.tickSecond` advances
   segments/target power, but nothing calls `ble:set-power` — deliberate for Phase 1.
9. **Menu BLE scan button** calls `BleBridge.scan()`; in a browser it returns
   `no-ble` and the UI stays in sim mode. Real-trainer scan was not tested.
10. **No `electron-builder` packaging run** in Phase 1 (no dist:pi/dist:win).
11. **Vite dev port conflict:** port 5173 was already in use by another app on
    this machine (shioaji-pro-app); dev verification used port 5174.

## 10. Deferred functionality (not implemented, extension points only)

EncounterDirector, EncounterRegistry, weighted event selection, character FSM,
multi-character interaction, AdaptiveDifficultyController, ThreatEvaluator,
RecoveryController, dynamic weather, special/boss encounters, new character
behaviour profiles, new recorded audio, VFX system, terrain minimap.
Extension points: `CameraExtensionHooks` (camera), `GameEventMap` (event bus).

## 11. Recommended Phase 2 work

1. Re-measure FPS and load time on real GPU hardware (and on Raspberry Pi 5);
   if ULTRA is too heavy, wire `recommendQualityTier()` / quality selection.
2. Character framework: `CharacterDefinition` JSON for the rider + first 4
   chasers (from the manifest values), `CharacterRegistry` with validation,
   behaviour-profile JSON format (ADR 0002), and the Phase 2 acceptance test
   (add a character without touching `core/` or `world/`).
3. Decide the authoritative art set for bear/foodpanda (sheet vs chassis parts)
   before converting their manifests.
4. Verify L1/L2 tile seamlessness across a full pan; if seams exist, fix the
   art or the tiling, don't silently stretch.
5. Real-trainer BLE smoke test (scan/connect/data + disconnect fallback) on
   hardware; decide deliberately whether/when Phase 7 enables ERG writes.
6. Create the v3 GitHub repo (owner decision, pending since Phase 0) and set up
   build + test CI.
