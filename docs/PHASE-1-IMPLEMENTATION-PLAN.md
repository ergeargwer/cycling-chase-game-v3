# Phase 1 — Core World Prototype: Implementation Plan

- **Date:** 2026-12-11
- **v3 repo:** `~/workspace/cycling-chase-game-v3` (local only, no git repo — `git status` fails: "not a git repository"; no GitHub repo exists yet, per Phase 0)
- **v2 audit copy (read-only):** `~/workspace/cycling-chase-game-v2-audit`, commit `2fcbd334f3740952ec8fcb25998d953d6fbdef9b`
- **Status at plan time:** Phase 0 skeleton only — README placeholder files in every `src/` module, no code, no `public/`, no `index.html`, no `src/main/`, no `node_modules`, no assets in v3. **Not executable.**

## 1. Current v3 status (verified by inspection, 2026-12-11)

| Item | Status |
|---|---|
| `package.json` / `vite.config.ts` / `tsconfig*.json` / `electron-builder.yml` | Present, mirroring v2 stack (Electron 32, PixiJS 8, TS 5.9, Vite 6). **Gap:** `tsconfig.json` includes only `src/renderer`, so `src/core|world|fitness|…` would not be type-checked by `tsc`; `vite.config.ts` root is `src/renderer` with no `server.fs.allow` for imports outside the root. Both must be fixed in Phase 1. |
| `src/renderer/index.ts`, `index.html`, `src/main/*` | **Absent.** Must be created. |
| Assets in v3 | **None.** `public/` does not exist. See §2. |
| Tests | None (v2 also has none). Test script in `package.json` is `echo "No tests yet…" && exit 1`. |
| `node_modules` | Not installed. `npm install` required before any build/test. |

## 2. Asset availability report (physically verified in v2 audit copy)

Checked by listing files and reading PNG dimensions/sizes with Pillow — not assumed from the inventory.

### 2.1 Available in v2, to be copied into v3 `public/assets/` (modern only)

- **Player rider — 10/10 present**, `assets/characters/modern/rider/`: `frame.png` (512×364), `wheel.png` (320×320), `torso.png` (314×320), `head_cruise.png`, `head_sprint.png`, `head_danger.png` (224–225×256), `upper_leg.png`, `lower_leg.png`, `upper_arm.png`, `forearm.png`. Display height target 275 px (manifest, tier M), canonical rig height 460.
- **Modern environments — L1/L2 12/12 present**, `assets/environments/modern/<id>/l1-far.png` + `l2-mid.png`, all 1600 px wide (L1 1600×520 except foodpanda 1600×767; L2 1600×735–1054). L1 files are ~5–8 KB (mostly flat skyline silhouettes); L2 files are ~1.0–1.8 MB each (detailed mid-ground art).
- **L3 lamp — 1 file, shared:** only `assets/environments/modern/foodpanda/l3-lamp.png` (160×420) exists. All 12 v2 environment configs reference it as their L3 layer. This is a genuine shared dependency, not a gap.
- **Background art references — present in v2, NOT copied:** `assets/backgrounds/<id>.jpg` + `.png` (12 ids, 26 MB total). Phase 1 does not display them (parallax L0–L6 + road are the rendered world; v2 itself marks them "art reference only, not a scrolling background"). `artReferencePath` is therefore `null` in the v3 environment config, documented as a deliberate omission — not a missing runtime asset.

### 2.2 Missing in v3 (exact paths — all absent because v3 has no assets at all)

Before copying, every runtime asset below is missing from v3:

- `public/assets/characters/modern/rider/{frame,wheel,torso,head_cruise,head_sprint,head_danger,upper_leg,lower_leg,upper_arm,forearm}.png`
- `public/assets/environments/modern/{shiba,bear,godzilla,redlady,jiangshi,alien,dumptruck,foodpanda,grandma,ambulance,firetruck,bikini}/{l1-far,l2-mid}.png`
- `public/assets/environments/modern/foodpanda/l3-lamp.png`

No retro assets are missing because none are wanted: **no `assets/retro/` file is copied, and no retro code is ported** (`retro-parallax.ts`, `style-select-scene.ts`, `RETRO_*` constants, `?style=` param — all excluded).

### 2.3 Asset caveats found by physical inspection

- L1/L2 PNGs are 1600 px wide stills, not proven seamless tiles. v2 renders them as `PIXI.TilingSprite`; a visible seam is possible if the art edges do not match. Phase 1 keeps the v2 tiling approach and records seam-check as a manual visual verification item — it does **not** claim seamlessness without looking.
- `head_danger.png` exists but is **not used in Phase 1**: activating it would need threat/danger logic, which is deferred (Phase 3/5). The rig keeps the texture loaded (it is part of the rider bundle) but the Phase 1 visual state is only `cruise | sprint`.
- Rider `nervous` / `exhausted` animation states from the manifest (6 frames each) have **no separate part assets** — they are manifest animation names, not files. Phase 1 uses the documented neutral fallback: cruise/sprint only.

## 3. v2 source read (read-only, full where listed)

Read in full: `game-state.ts` (plans + sim generator + DogState FSM — plans/sim reused, DogState **not** ported), `visual/environments/modern-parallax-world.ts`, `visual/environments/environment-config.ts` + `environment-types.ts`, `visual/modern/camera-controller.ts`, `visual/modern/terrain-model.ts`, `visual/visual-config.ts`, `visual/visual-types.ts`, `visual/visual-performance.ts`, `visual/visual-scale.ts`, `visual/visual-colors.ts`, `visual/visual-lighting.ts`, `visual/visual-effects.ts`, `characters/rig/cyclist-rig.ts` (full, incl. `update`/`_solvePose`), `characters/rig/ik-solver.ts`, `characters/renderers/character-actor.ts`, `characters/assets/modern-character-assets.ts`, `game/asset-loader.ts`, `utils/ble-bridge.ts`, `main/ble-manager.ts`, `main/ipc-handlers.ts`, `main/preload.ts`, `main/index.ts`, `renderer/index.ts` (bootstrap rules: no top-level await, 1 s training tick, resize debounce, Space/P pause, Esc pause/quit).
Read in part (targeted grep + sections): `chase-scene.ts` (~2,300 lines — **not** copied wholesale; road/speed/ground formulas extracted: `speed = max(1.5, power/25)`, `km/h = speed × 4.2`, `roadDelta = speed × dt × 80`, `ROAD_TOP_RATIO 0.60`, `GROUND_IN_ROAD 0.50`, `RIDER_X_RATIO 0.78`, ground Y from terrain model), `audio/audio-manager.ts` (head only — **audio is out of Phase 1 scope except a minimal placeholder-tone manager is NOT built; no audio in Phase 1**).

## 4. Modules: reuse / adapt / implement / excluded

| v2 module | v3 target | Verdict |
|---|---|---|
| `main/ble-manager.ts` (FTMS 0x1826 parse) | `src/main/ble-manager.ts` | Reuse (near-verbatim, typed) — **no resistance/grade control added; `sendTargetPower` (ERG) is retained as-is from v2, Phase 1 does not call it** |
| `main/ipc-handlers.ts`, `main/preload.ts`, `main/index.ts` | `src/main/*` | Reuse (near-verbatim, v3 appId/productName) |
| `utils/ble-bridge.ts` | `src/fitness/BleBridge.ts` | Reuse (mock fallback `no-ble` in browser) |
| `game-state.ts` plans + sim generator | `src/core/GameState.ts` + `src/fitness/FitnessSimulator.ts` | Adapt — plans verbatim (6 plans); sim drift/noise formula adapted; DogState/distance model **excluded** |
| `visual-config.ts` `MODERN_PARALLAX_SPEED` | `src/world/visual-config.ts` | Reuse — L0 0.05 / L1 0.18 / L2 0.45 / L3 0.88 / L4 1.00 / L6 1.25 |
| `visual-colors.ts` + `visual-lighting.ts` palettes | `src/config/environments/environments.json` | Adapt — palette/lighting values become data in the environment JSON (no TS hard-coding per theme) |
| `environment-config.ts` (12 envs) | `src/config/environments/environments.json` | Adapt — same 12 ids, road styles, fog alphas, particle styles; L4/L6 have no asset files (procedural in v2) so `assetPath: null` |
| `modern-parallax-world.ts` | `src/world/ParallaxWorld.ts` | Adapt — sky/stars/moon, L1/L2 TilingSprite, fog band, L3 lamps, L6 foreground; ground callback via terrain model; **no retro branch** |
| `terrain-model.ts` | `src/world/terrain-model.ts` | Reuse (pure math, verbatim formulas) |
| `visual-scale.ts` `computeSafePlayArea` | `src/world/SafePlayArea.ts` | Reuse (pure math) |
| `cyclist-rig.ts` + `ik-solver.ts` | `src/characters/rig/*` | Adapt — rig kept; `CharacterUpdateInput` redefined without `dogState`/`isDanger`/`isNervous`; visual state `cruise|sprint` only (see §2.3) |
| `camera-controller.ts` | `src/camera/CameraController.ts` | Adapt — intro settle + sprint look-ahead kept; danger push-in / trauma shake **removed** (they depend on threat state); extension-point types for future encounter focus / push-in / special zoom only |
| `hud.ts` / `ui/components.ts` / `ui/theme.ts` | `src/ui/HUDManager.ts` + `WorldStatusUI.ts` | Adapt — **DOM overlay HUD instead of Pixi HUD** (independent from world rendering, no per-frame object recreation, glassmorphism styling kept); no threat bar, no encounter indicators |
| `audio-manager.ts` | — | **Excluded from Phase 1** (no audio; placeholder tones are not a Phase 1 acceptance item) |
| `chase-scene.ts` | `src/world/*` + `src/core/Game.ts` | Rewrite/decompose — monolith split; chaser, VFX, minimap, CRT, threat logic all excluded |
| `themes.ts`, `visual-style.ts` (retro half), `retro-parallax.ts`, `style-select-scene.ts` | — | Discard |

### New modules (no v2 equivalent)

- `src/core/EventBus.ts`, `GameLoop.ts` (single ticker, delta clamp), `Game.ts` (lifecycle + Pixi bootstrap + keyboard + screen flow `menu → world`)
- `src/world/WorldManager.ts`, `WorldState.ts`, `WorldContext.ts`, `EnvironmentManager.ts`, `SceneManager.ts`
- `src/fitness/FitnessState.ts`, `FitnessDataAdapter.ts` (sim + BLE, stale handling)
- `src/characters/CharacterActor.ts`, `RiderController.ts`
- `src/config/environments/environments.json` (+ `src/world/EnvironmentConfig.ts` types/validator)
- `src/tests/*` — Node built-in test runner (`node --test` with Node 24 type-stripping; pure modules only, no Pixi/GPU/BLE in tests). No new test framework dependency.

## 5. Expected file changes

**Created:** all files in §4 "New modules" + `src/renderer/index.ts`, `src/renderer/index.html`, `src/renderer/styles.css`, `src/main/*` (4 files + `noble.d.ts`), `public/assets/…` (copied modern assets, §2.1), `docs/PHASE-1-IMPLEMENTATION-PLAN.md` (this file), `docs/PHASE-1-IMPLEMENTATION-REPORT.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`.
**Modified:** `package.json` (test script → `node --test`, add `tsx` only if Node type-stripping proves insufficient; keep scripts otherwise), `tsconfig.json` (include `src/**/*`, add `resolveJsonModule`), `vite.config.ts` (`server.fs.allow` for imports outside `src/renderer` root).
**Untouched:** `~/workspace/cycling-chase-game-v2-audit` (read-only; verified unchanged at end), retro anything, `docs/TECHNICAL-AUDIT-REPORT.md`, `docs/adr/0001-v3-architecture.md`.

## 6. Key design decisions (Phase 1)

1. **Speed model (reused from v2 `chase-scene.ts`):** `speed = max(1.5, power/25)`; `speedKmh = speed × 4.2`; `roadDeltaPx = speed × dt × 80`. At 120 W → ~20.2 km/h, ~384 px/s road scroll.
2. **Fitness stale rule:** BLE data older than 3000 ms is stale → adapter marks `isStale: true`, HUD shows it, and the adapter falls back to simulation (never drives the world from stale BLE data, never invents high power). Sim fallback power follows the sim generator, not the last BLE value.
3. **Deterministic sim:** seeded PRNG (mulberry32); same seed + same target + same tick count ⇒ identical power/cadence sequence. Variable (play) mode uses `Math.random`.
4. **Delta clamp:** `GameLoop` clamps frame delta to 100 ms (tab inactivity / hitches cannot teleport the world). Pause stops simulation; resume re-bases the clock so there is no movement jump.
5. **Environment switching:** `EnvironmentManager.switchEnvironment(id)` disposes the old `ParallaxWorld` (destroys owned containers, unloads its texture aliases), builds the new one, resets parallax offsets; fitness state + session elapsed time are preserved. Dev-only control (HUD select + `1–9,0` keys are **not** added; HUD `<select>` only, to avoid shortcut conflicts).
6. **Rider anchor:** root at `(0.78 × W, groundY)`, anchor `(0.5, 1.0)` via rig root; display height 275 px at 760p baseline, scaled by `viewportScale` (clamped 0.72–1.85 per v2 `visual-scale.ts`). Rider is created once per world entry, never per frame.
7. **HUD is DOM, not Pixi:** text updates only when the displayed value changes; no encounter/threat UI; HR shows `—` when absent.
8. **No ERG writes in Phase 1:** `BleManager.sendTargetPower` exists in the reused main-process code (v2 behaviour) but nothing in Phase 1 calls it — no `ble:set-power` IPC is invoked from the renderer. This is recorded so a later phase can decide deliberately.

## 7. Technical risks

| Risk | Mitigation |
|---|---|
| Vite root `src/renderer` importing `../../core` etc. may be blocked by Vite's fs allow-list | Add `server.fs.allow: [project root]`; verify with `vite build` + `dev:web` smoke test |
| `tsc` (build script) only includes `src/renderer` in Phase 0 config | Widen `tsconfig.json` include; keep `tsconfig.electron.json` for `src/main` |
| L1/L2 art may not tile seamlessly | TilingSprite as in v2; manual visual check recorded honestly (seam = known limitation, not silently fixed) |
| PixiJS 8 API drift vs v2 code (e.g. `TilingSprite` constructor options, `Assets.load`) | Adapt to installed Pixi 8 version actually present; type-check is the gate |
| Electron + `@abandonware/noble` native build on this VM | `npm install` may need `--ignore-scripts` fallback; Electron runtime check is best-effort — if the Electron binary cannot launch here, record NOT VERIFIED rather than faking it |
| No GPU/headless browser in this environment | Runtime verification via `vite preview` + `curl` (serves HTML/JS) plus Pixi headless init attempt; real visual verification needs a browser — record as manual/not-verified if unavailable |

## 8. Validation commands (to be run and recorded with real output)

```bash
cd ~/workspace/cycling-chase-game-v3
npm install
npx tsc --noEmit -p tsconfig.json          # renderer + core/world/fitness/…
npx tsc --noEmit -p tsconfig.electron.json # main process
npm test                                    # node --test src/tests/*.test.ts
npm run build                               # tsc && vite build && tsc -p tsconfig.electron.json
npm run build:web                           # vite build (web-only check)
npm run dev:web & curl -s localhost:5173/   # dev server serves entry (smoke only)
# Electron: npm run dev (best effort; record actual result)
# v2 untouched: diff -r v2-audit vs checksum spot-check / git status in audit copy if it is a repo
```

## 9. Deferred (explicitly NOT in Phase 1)

EncounterDirector, EncounterRegistry, weighted event selection, character FSM, multi-character interaction, AdaptiveDifficultyController, ThreatEvaluator, RecoveryController, dynamic weather, special/boss encounters, new character behaviour profiles, new recorded audio, VFX system, terrain minimap, workout-plan segment auto-advance ERG writes. Extension points only (types/hooks), no placeholder implementations claiming these features.
