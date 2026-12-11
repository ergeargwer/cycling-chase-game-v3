# Cycling Chase Game v3 — Technical Audit Report (Phase 0)

- **Date:** 2026-12-11
- **v2 source:** `https://github.com/ergeargwer/cycling-chase-game-v2`
- **v2 commit audited:** `2fcbd334f3740952ec8fcb25998d953d6fbdef9b`
  （「Redesign Modern Foodpanda (SYM 4MICA scooter) and Godzilla (inline rollerblades)」）
- **Audit copy (read-only):** `~/workspace/cycling-chase-game-v2-audit` — v2 was **not modified**;
  no commits, no pushes, nothing installed or built in the v2 copy.
- **GDD:** Cycling Chase Game v3 GDD v0.1 (Dynamic Encounter Cycling Game)
- **Decisions applied:** ADR 0001 — retro visual style CUT, all 12 characters KEPT (modern),
  character extensibility is first-class.

> Honesty note (GDD Part 14.3): this audit is a **read-only code and asset review**.
> No build, test run, FPS/VRAM measurement, or real-trainer session was performed
> in Phase 0. Anything not read in the source is marked **Unknown / unverified**,
> not assumed.

---

## 1. v2 at a glance

| Item | Value (read from source) |
|---|---|
| Package | `cycling-chase-game`, version `1.3.0` |
| Stack | Electron 32 · PixiJS 8 · TypeScript 5.9 · Vite 6 · `@abandonware/noble` 1.9.2-15 |
| Entry | Electron: `dist-electron/main/index.js`; web: Vite root `src/renderer`, port 5173 |
| Renderer files | ~48 TypeScript files under `src/` (12,838 lines counted across src at audit time) |
| Main scene | `src/renderer/game/chase-scene.ts` — ~2,300 lines, single-chaser loop |
| Game state | `src/renderer/game/game-state.ts` — plans, power→distance, DogState FSM |
| Characters | 1 rider + 12 chasers, single manifest (`character-manifest.ts`) |
| Workouts | 6 plans (see §4) |
| Styles | Modern + Retro (16-bit) — **retro is CUT in v3, see §7** |
| Tests | None. No test script, no test files, no test framework |
| CI | One workflow: `.github/workflows/deploy-pages.yml` (GitHub Pages deploy only) |

---

## 2. Source module inventory (one line each)

### 2.1 Electron main process — `src/main/`

| File | Purpose |
|---|---|
| `index.ts` | Creates the 1280×760 BrowserWindow (min 900×600), contextIsolation on, nodeIntegration off; loads Vite dev server or `dist/index.html`; quits + BLE disconnect on close |
| `ble-manager.ts` | FTMS BLE manager via `@abandonware/noble` — scan/connect/parse (see §3) |
| `ipc-handlers.ts` | IPC: `ble:scan`, `ble:set-power`, `ble:disconnect`; pushes `ble:data` / `ble:connected` / `ble:disconnected` to renderer |
| `preload.ts` | contextBridge exposing `window.bleBridge` (scan / setPower / disconnect / onData / onConnect / onDisconnect) |
| `noble.d.ts` | Type declarations for noble |

### 2.2 Renderer bootstrap & scenes — `src/renderer/`

| File | Purpose |
|---|---|
| `index.ts` | PixiJS Application bootstrap; screen flow `menu → style → plan → chase`; BLE event wiring; 1-second training tick; frame ticker; resize debounce; Space/P pause, Esc pause/quit; `window.__gameNav` debug hook |
| `index.html` | Renderer HTML entry (Vite root) |
| `scenes/menu-scene.ts` | Main menu; BLE scan button + status |
| `scenes/style-select-scene.ts` | Modern/Retro style picker — **v3: delete, no style step** |
| `scenes/plan-scene.ts` | Workout-plan + theme picker |
| `ui/components.ts` | Pixi UI primitives: CircularGauge, MetricCard, SegmentTimeline, ThreatBar, glass panels, pills, buttons |
| `ui/theme.ts` | Theme colours, text styles, ratio colours |
| `utils/ble-bridge.ts` | Renderer-side BLE bridge wrapper; mock fallback (`no-ble`) in browser |
| `utils/analytics.ts` | Chase start/finish tracking hooks |

### 2.3 Game core — `src/renderer/game/`

| File | Purpose |
|---|---|
| `game-state.ts` | Workout plans, segment timing, power/cadence/HR fields, distance model, DogState FSM (`chasing / retreating / resting / returning`), sim-mode power generator |
| `chase-scene.ts` | The whole chase game scene (~2,300 lines): background, rider, chaser, HUD, VFX, camera, audio triggers, terrain/minimap |
| `hud.ts` | Tactical Night-Sport glassmorphism HUD (power, cadence, HR, target, completion ring, segment timeline, threat bar, pause/finish overlays) |
| `themes.ts` | 12-theme ChaseTheme definitions (chaser config, background switches/colours); documents how to add a theme — **v3 replaces this with scene/event-compatibility config** |
| `visual-style.ts` | Modern/Retro style definitions, paths, parallax speeds, retro frame grids — **v3: keep only modern; retro half is deleted** |
| `retro-parallax.ts` | Retro L0–L4 + roadside-props parallax world — **v3: CUT, do not port** |
| `asset-loader.ts` | Texture loading with fallback |
| `audio/audio-manager.ts` | Single shared AudioContext, autoplay unlock, volume/mute in localStorage, Web Audio placeholder tones for 8 events |

### 2.4 Visual system — `src/renderer/game/visual/`

| File | Purpose |
|---|---|
| `visual-types.ts` | Core visual types: QualityTier, CharacterSizeTier (S/M/L/XL), CharacterRigType (`cyclist_rig / vehicle_rig / creature_sheet`), palettes, lighting, SafePlayArea |
| `visual-config.ts` | Modern parallax speeds, visual configuration |
| `visual-colors.ts` | Theme colour palettes (60-30-10), ink colours |
| `visual-lighting.ts` | Per-theme lighting profiles (key light, rim light, contact shadows) |
| `visual-effects.ts` | Ambient effect types |
| `visual-performance.ts` | Quality tiers (ULTRA/HIGH/BALANCED/PERFORMANCE) and feature flags |
| `visual-scale.ts` | Tier display-height rules, safe-label positioning |
| `index.ts` | Visual module barrel |
| `modern/camera-controller.ts` | Cinematic camera: intro settle, danger push-in, sprint look-ahead, trauma shake; road/game layers shake 1:1, HUD stable |
| `modern/modern-renderer-boundary.ts` | Modern visual session boundary (modern-only module isolation) |
| `modern/terrain-model.ts` | Terrain math: elevation, grade, workout progress, minimap mapping |
| `environments/environment-config.ts` | 12 modern environment configs (road style, fog, particles, ambient effects, L1–L3 assets) |
| `environments/environment-types.ts` | Environment config types |
| `environments/modern-parallax-world.ts` | Modern 6-layer parallax world renderer |
| `effects/modern-vfx-system.ts` | Modern VFX: fixed-capacity particle pool, sweat textures |
| `characters/character-manifest.ts` | **Single source of truth**: rider + 12 chasers (tier, rig, heights, palettes, rim light, animation/attack states, legacy frames) |
| `characters/character-config.ts` | Manifest queries, legacy-frame adapter, `validateCharacterManifests()` |
| `characters/character-types.ts` | Manifest entry types (`CharacterManifestEntry`, palette, rim light, animation states, legacy sheet) |
| `characters/assets/modern-character-assets.ts` | Modern part-bundle loading |
| `characters/renderers/character-actor.ts` | Character actor interface / update input |
| `characters/animation/creature-sprite-actor.ts` | Sheet-based creature animation (shiba, godzilla, jiangshi, bikini) |
| `characters/rig/cyclist-rig.ts` | Player rider rig: container/pivot/sprites + 2-Bone IK pedalling, canonical height 460 |
| `characters/rig/ik-solver.ts` | Two-bone IK solver |
| `characters/rig/vehicle-rig.ts` | Vehicle rig: chassis chase/aggressive, wheels, beacons, exhaust smoke pool, attachments (dump bed, turret) |
| `characters/rig/ufo-hover-actor.ts` | Alien UFO hover actor |

---

## 3. BLE FTMS integration flow (verified by reading source)

```
Trainer (FTMS 0x1826, e.g. ThinkRider XXPRO)
  │  BLE advertise: service 0x1826, name contains THINKRIDER / XXPRO
  ▼
main/ble-manager.ts — noble scan (10 s timeout)
  │  discoverSomeServicesAndCharacteristics([0x1826, 0x180d],
  │    [0x2ad2 Indoor Bike Data, 0x2ad9 Control Point, 0x2a37 HR])
  ├─ 0x2ad2 notify → _parseBikeData: flags-driven offsets,
  │    cadence = uint16 >> 1, power = int16 (clamped ≥ 0)
  ├─ 0x2a37 notify → _parseHr: 8-bit or 16-bit by flags bit 0
  ├─ 0x2ad9 write [0x00] → request control; sendTargetPower(watts)
  │    writes [0x05, watts LE int16] (ERG target)
  └─ disconnect event → emit 'disconnect'
  ▼
main/ipc-handlers.ts — ble:scan / ble:set-power / ble:disconnect;
  forwards ble:data / ble:connected / ble:disconnected
  ▼
main/preload.ts — contextBridge window.bleBridge
  ▼
renderer/utils/ble-bridge.ts — BleBridge (mock fallback in browser: scan → no-ble)
  ▼
renderer/index.ts — BleBridge.onData → state.currentPower/Cadence/Hr
  (only when !simMode); onDisconnect → simMode = true (safe fallback)
  1-s tick: on segment change → BleBridge.setPower(targetWatts)
```

Notes:
- Scan accepts any FTMS advertiser **or** a ThinkRider-named device; no pairing/bonding logic in source.
- Power/cadence arrive at BLE notification rate; the game consumes them at a 1-second tick.
- ERG target power is written on segment change only.
- **No resistance/grade control is written by the game** — consistent with GDD §5.6
  (v3 must not write trainer resistance without a separate verified design).

## 4. Power / cadence / HR data flow & workout plans

- `GameState` holds `currentPower / currentCadence / currentHr / targetPower`,
  `powerHistory / targetHistory` (capped at 300 samples).
- Distance model (the v2 chase core): equilibrium distance from power ratio —
  0.55× → 0 m, 1.0× → 40 m, 1.45× → 80 m, linear between; exponential smoothing
  (`smoothRatio`, 0.35); approach rate 0.10/s, under-power boost 1.35×,
  over-power damping 0.85×. Danger ≤ 10 m, nervous ≤ 25 m.
- DogState FSM: `chasing → retreating (1 s) → resting (4–7 s) → returning
  (3.5 m/s close-in) → chasing`; rest only when distance ≥ 22 m, scheduled
  every 28–42 s of chasing. **This is a single-chaser rhythm loop — v3 replaces
  it with Encounter Director + per-character FSM; the distance math itself is
  reusable as one input to the difficulty controller.**
- Sim mode (no trainer): sinusoidal drift + noise around target ratio
  (0.55–1.35×), cadence ≈ 85 ±, HR derived from watts — simulation-first
  testing already exists and must be kept.
- Workout plans (hard-coded in `game-state.ts`, 6 plans):

| Plan | Segments (watts × min) |
|---|---|
| 基礎熱身 30分 | 80×5, 110×10, 140×10, 80×5 |
| 耐力提升 30分 | 85×5, 130×8, 150×12, 90×5 |
| 間歇訓練 60分 | 80×10, 220×5 / 90×5 ×3, 150×15, 85×5 |
| 節奏騎乘 60分 | 85×10, 170×15, 100×5, 180×20, 85×10 |
| 甜蜜點訓練 60分 | 80×8, 160×12 / 95×5, 165×12 / 95×5, 170×12, 80×6 |
| 自由騎乘 | 120×∞ |

---

## 5. Characters, rigs & animation (modern only in v3)

Full per-character inventory is in `docs/ASSET-INVENTORY.md` §3.
Summary from `character-manifest.ts`:

- **Player rider** — `cyclist_rig`, 2-Bone IK, parts: frame, wheel, torso,
  3 heads (cruise/sprint/danger), upper/lower leg, upper/forearm; states
  cruise/sprint/nervous/exhausted (6 frames each, 8–14 fps); display height 275 px.
- **creature_sheet (4):** shiba, godzilla, jiangshi, bikini — run-sheet +
  attack-sheet PNGs, 6–8 run frames, 3–4 attack frames.
- **vehicle_rig (7):** bear, redlady, dumptruck, foodpanda, grandma, ambulance,
  firetruck — chassis chase/aggressive parts + wheel (+ turret / dump bed /
  smoke / water spray attachments), beacons, particle modes.
- **alien** — `creature_sheet` + `UfoHoverActor` (hover_scan 2 frames, tractor_beam).
- Manifest also carries: tier (S/M/L/XL), target display height, aspect ratio,
  anchor (0.5, 1.0), palette, rim light, legacy sheet frame rects (6 primary +
  3 secondary per character, sheet 1320×398/400) with a validator
  (`validateCharacterManifests()` — tier ranges, aspect ratio, frame bounds).

**v2 limitation for v3:** the manifest is hard-coded TypeScript. v3 must convert
it to data-driven `CharacterDefinition` JSON (see ADR 0001 D6 and
`docs/ADDING-A-CHARACTER.md`). The manifest's *values* (heights, tiers, rigs,
animation names/fps) are the conversion source; its legacy frame rects are
compatibility data only, not the v3 spec.

---

## 6. Scenes, environments, effects, audio, HUD, camera

- **Scenes:** menu → style → plan → chase. v3 drops the style step.
  `chase-scene.ts` is the monolith to decompose in Phase 1 (background,
  rider, chaser, HUD, VFX, camera, audio all wired in one file).
- **Environments:** 12 modern configs (`environment-config.ts`), each with
  road style, fog alpha (0.14–0.42), particle styles (stars, fireflies,
  falling leaves, neon bokeh, will-o-wisp), ambient effects, and L1/L2
  parallax PNGs per theme (+ shared `foodpanda/l3-lamp.png` reused as L3
  in most themes — noted as a shared-asset dependency in the inventory).
  Background art references: `assets/backgrounds/<id>.jpg` (+ `.png`).
- **Effects:** `modern-vfx-system.ts` — fixed-capacity particle pool
  (no per-frame allocation), sweat sheet `assets/fx/modern/sweat-sheet.png`.
  Retro FX (`assets/retro/fx/…`) are CUT.
- **Audio:** single shared AudioContext, 8 placeholder Web Audio tones
  (no recorded audio files in the repo — see §8 gap). Settings persisted
  to localStorage. Phase 4E spec exists in docs; no real assets.
- **HUD:** glassmorphism tactical HUD — completion ring, power/cadence/HR/
  target/speed cards, segment timeline, threat bar, chaser label, rest banner,
  pause/finish overlays, mute button. v3 adds encounter/threat/world-status
  indicators on top of this, not a redesign.
- **Camera:** modern-only `CameraController` — intro settle (1.04→1.00, 0.75 s),
  danger push-in (zoom 1.035), sprint look-ahead (powerRatio ≥ 1.15),
  trauma shake with damping. Reusable; v3 adds encounter focus / special zoom.

## 7. Retro cut — what is removed and what it touched

Decision (2026-12-11, owner): **retro 16-bit / CRT mode is out of v3.**

| Retro-only item | Disposition |
|---|---|
| `assets/retro/` (characters, chasers, mid, props, tiles, fx, hud, `_ai_ref`, GENERATION_LOG, README) | **Discard** — not copied to v3 |
| `src/renderer/game/retro-parallax.ts` | **Discard** — do not port |
| `docs/retro-asset-spec.md`, `docs/retro-scene-props-spec.md` | **Discard** as v3 specs (kept only in v2 repo for reference) |
| `tools/retro_gen/` (`generate_all.py`, README) | **Discard** |
| `visual-style.ts` retro half: `retroPath`, `RETRO_*` constants, `RETRO_DISPLAY`, `RETRO_RUN/ATTACK_FRAMES`, `retroGridFrames`, `retroChaserDisplayHeight`, `wantsCrtOverlay`, `textureScaleMode` retro branch | **Discard** |
| `themes.ts` retro references (retro chaser paths, retro frame imports) | **Discard** the retro branches |
| `scenes/style-select-scene.ts` | **Discard** — no style selection in v3 |
| `chase-scene.ts` retro branches (CRT overlay, nearest texture mode, retro frames) | **Discard** during Phase 1 rewrite |
| `index.ts` `?style=` param and `state.setVisualStyle` flow | **Discard** |

**Shared assets retro depended on (NOT discarded — they are modern/shared):**
`PARALLAX_SPEED` L0–L6 values (defined in `visual-style.ts`, used by both modes;
move into modern visual config in v3), `FrameRect` type, `assets/sweat.png`
(modern sweat; retro used `assets/retro/fx/sweat.png` — different file),
`assets/chaser-frames.json` / `sprite-frames.json` (legacy frame data, modern
mode also references them via the manifest's legacy section — keep as
compatibility reference only, do not treat as v3 spec).

---

## 8. Reuse assessment (mapped to v3 target architecture)

| v2 module / asset | v3 target | Verdict | Reason |
|---|---|---|---|
| `main/ble-manager.ts` | fitness | **Reuse** | FTMS parsing is protocol-correct as read; no v3 change needed |
| `main/ipc-handlers.ts`, `main/preload.ts`, `utils/ble-bridge.ts` | fitness | **Reuse** | Thin, correct IPC bridge; mock fallback already exists |
| `main/index.ts` | core (Electron shell) | **Reuse** | Window/IPC setup is generic |
| `game-state.ts` — plans, segment timing, sim generator | core / fitness | **Reuse** | Plans and sim mode are data + a tested generator |
| `game-state.ts` — distance model, DogState FSM | difficulty / encounter | **Adapt** | Distance math is a useful input; single-chaser FSM must be replaced by Encounter Director + per-character FSM |
| `character-manifest.ts` (values) | characters / config | **Adapt** | Convert hard-coded TS manifest to `CharacterDefinition` JSON; keep heights/tiers/rigs/animations |
| `character-config.ts` (validator) | characters | **Adapt** | Validation logic carries over; target becomes JSON registry |
| `character-types.ts` | characters | **Adapt** | Types are the basis for the JSON schema; `legacy` section becomes optional compat data |
| `rig/cyclist-rig.ts`, `rig/ik-solver.ts` | characters | **Reuse** | Rider rig is modern-only and self-contained |
| `rig/vehicle-rig.ts` | characters | **Reuse** | 7 vehicle chasers share one rig; attachments/beacons/particles already generic |
| `rig/ufo-hover-actor.ts` | characters | **Reuse** | Alien hover behaviour is isolated |
| `animation/creature-sprite-actor.ts` | characters | **Reuse** | Sheet animation for 4 creature chasers |
| `renderers/character-actor.ts` | characters | **Adapt** | Actor interface needs multi-character + FSM inputs |
| `assets/characters/modern/*` (all 13) | characters | **Reuse** | Modern rig parts are the v3 art baseline |
| `assets/<id>.png` legacy sheets | characters | **Adapt** | Fallback/compat only; modern part bundles are primary |
| `environments/modern-parallax-world.ts`, `environment-config.ts` | world | **Reuse** | Modern 6-layer parallax + 12 configs; add event-compatibility weights in Phase 1/3 |
| `assets/environments/modern/*` | world | **Reuse** | L1/L2 per theme |
| `assets/backgrounds/<id>.jpg/.png` | world | **Reuse** | Art references per theme |
| `visual/modern/terrain-model.ts` | world | **Reuse** | Terrain math is decoupled from the chaser |
| `visual/modern/camera-controller.ts` | camera | **Reuse** | Add encounter-focus hooks in Phase 6 |
| `visual-colors.ts`, `visual-lighting.ts`, `visual-scale.ts`, `visual-performance.ts`, `visual-config.ts` | world / ui | **Reuse** | Modern-only design system (verify no retro imports remain) |
| `effects/modern-vfx-system.ts`, `assets/fx/modern/sweat-sheet.png` | world | **Reuse** | Fixed-capacity particle pool is the v3 performance pattern |
| `audio/audio-manager.ts` | audio | **Reuse** | Single AudioContext + placeholder tones; add priority manager in Phase 6 |
| `game/hud.ts`, `ui/components.ts`, `ui/theme.ts` | ui | **Adapt** | Keep glassmorphism HUD; add encounter/threat/world indicators |
| `scenes/menu-scene.ts`, `scenes/plan-scene.ts` | ui | **Adapt** | Keep; remove style step from flow |
| `asset-loader.ts` | core | **Reuse** | Texture loading with fallback |
| `utils/analytics.ts` | core | **Adapt** | Extend start/finish tracking to encounter metrics (Part 15) |
| `chase-scene.ts` | — (decompose) | **Rewrite** | ~2,300-line monolith: single-chaser loop + modern/retro branches; split into WorldManager + EncounterDirector + CharacterManager in Phase 1–3 |
| `themes.ts` | config | **Rewrite** | Single-theme binding; replace with scene/event-compatibility config + JSON encounter definitions |
| `visual-style.ts` | — | **Rewrite** | Split: modern settings stay, retro half deleted |
| `retro-parallax.ts`, `assets/retro/**`, `tools/retro_gen/` | — | **Discard** | Retro cut (ADR 0001 D4) |
| `scenes/style-select-scene.ts` | — | **Discard** | No style selection in v3 |
| `docs/retro-*.md` | — | **Discard** | Retro specs, v2-only |
| `vite.config.ts`, `tsconfig*.json`, `electron-builder.yml`, `package.json` scripts | — | **Reuse** | Stack identical; v3 skeleton mirrors them (appId/productName updated) |
| `.github/workflows/deploy-pages.yml` | — | **Adapt** | Pages deploy only; v3 needs build + test CI in Phase 8 |

---

## 9. Build, entry points & CI (verified from source)

- **Scripts:** `dev` (Vite + Electron via concurrently/wait-on), `dev:web` (Vite only),
  `build` (`tsc && vite build && tsc -p tsconfig.electron.json`),
  `build:web`, `preview:web`, `dist:pi` (linux arm64 AppImage),
  `dist:win` (nsis x64), `postinstall` (electron-rebuild noble).
- **Electron vs web:** Electron adds BLE (noble, main process) + window shell;
  web runs simulation mode only (ble-bridge mock). Same renderer code both ways.
- **Vite:** root `src/renderer`, publicDir `public`, base `./` (or `VITE_BASE`),
  build target es2022, outDir `dist`, dev port 5173.
- **electron-builder:** appId `com.smartcycling.cyclingchasegame`, output `release/`,
  files `dist/**`, `dist-electron/**`, `assets/**`; Linux arm64 AppImage, Win x64 NSIS.
- **CI:** only `deploy-pages.yml`. **No test job, no build check, no lint.**
  v3 Phase 8 must add build + test CI; do not claim CI coverage exists.

## 10. Known gaps / unknowns (before Phase 1)

1. **No tests in v2** — no unit/integration/simulation tests to carry over;
   Phase 1 must create the test harness from scratch.
2. **No performance data** — no FPS/VRAM/memory measurements were taken in
   Phase 0; the 60 FPS target is an acceptance goal, not a measured baseline.
3. **No real-device verification** — BLE flow was verified by reading code only;
   no trainer was connected, no ERG write was observed on hardware.
4. **Asset licensing / provenance** — modern character/environment art sources
   are not recorded in the repo files read; `docs/visual-overhaul/` contains
   AI-asset generation guides and briefs, but Phase 0 did not verify licences
   for each asset. Confirm before public release.
5. **Retro shared-dependency check** — `PARALLAX_SPEED` and `FrameRect` are
   the only shared items found by reading; a full grep-level sweep for
   `retro` references across v2 was not performed in Phase 0 (read-only
   review, no repo-wide search tool run). Phase 1 must sweep before deleting.
6. **Manifest conversion risk** — `character-manifest.ts` mixes Art Bible
   target specs with legacy sheet data; the JSON conversion must decide
   per-field which is authoritative (target spec wins).
7. **Chase-scene decomposition** — the exact split of `chase-scene.ts` into
   World/Encounter/Character modules cannot be finalised until Phase 1
   reads the full file (2,300 lines; Phase 0 read the header and structure).
8. **Audio assets** — no recorded audio exists; Phase 6 needs either new
   recordings or continued placeholder tones (GDD allows placeholders).
9. **GitHub repo for v3 does not exist yet** — skeleton is local only;
   creating/pushing the repo is an owner decision, not done in Phase 0.
10. **Character behaviour profiles** — v2 has no behaviour-profile data
    (behaviour is implicit in `chase-scene.ts` + `GameState`); Phase 2 must
    design the behaviour JSON format from the GDD, not from v2.

## 11. Phase 0 acceptance (per GDD Part 11)

- [x] v2 repository read-only inventoried; v2 not modified.
- [x] Existing modules, character rigs/animations, scenes, BLE FTMS, plans,
      power data flow documented.
- [x] v3 skeleton created as an independent local project.
- [x] Reusable-asset list produced (this report + `ASSET-INVENTORY.md`).
- [x] Licence/asset-source gap flagged (§10.4) — not resolved in Phase 0.
- [x] Executable v3 base project: skeleton only — **not yet executable**;
      no code is implemented, so no build was run and none is claimed.
      Making it executable is Phase 1 work.
