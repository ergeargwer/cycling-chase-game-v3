# Cycling Chase Game v3 — Asset Inventory (Phase 0)

- **Date:** 2026-12-11
- **v2 commit:** `2fcbd334f3740952ec8fcb25998d953d6fbdef9b`
- **Verdict key:** Reuse / Adapt / Rewrite / Discard (see audit report §8 for reasons)
- **Retro decision (2026-12-11, owner):** all retro-only assets are **Discard**.
  Shared assets retro depended on are listed in §6 and are **not** discarded.

> Counts below are from directory listings read in Phase 0. Individual files
> inside `assets/retro/*` subdirectories were not enumerated one by one;
> §2 lists the retro tree structure as read.

---

## 1. Modern character assets — Reuse (all 13)

Source: `assets/characters/modern/<id>/` — the v3 art baseline.

### 1.1 Player rider — `rider/` (cyclist_rig, 2-Bone IK)

| File | Use |
|---|---|
| `frame.png`, `wheel.png` | Bike frame + wheel |
| `torso.png` | Rider torso |
| `head_cruise.png`, `head_sprint.png`, `head_danger.png` | Head by state |
| `upper_leg.png`, `lower_leg.png`, `upper_arm.png`, `forearm.png` | IK limbs |

States: cruise / sprint / nervous / exhausted, 6 frames each, 8–14 fps.
Display height 275 px, tier M.

### 1.2 Chasers — per-character rig, animation, attack

| ID | Name | Rig | Parts in `assets/characters/modern/<id>/` | Normal animation | Attack / special |
|---|---|---|---|---|---|
| shiba | 柴犬 | creature_sheet | `run-sheet.png`, `attack-sheet.png` | run — 8 f, 12 fps | bark_lunge — 4 f, 12 fps |
| bear | 台灣黑熊（滑板車） | vehicle_rig | `run-sheet.png`, `attack-sheet.png`, `chassis_chase.png`, `chassis_aggressive.png`, `chassis_chase_glide.png`, `chassis_chase_push.png`, `wheel.png` | scooter_cruise — 3 f, 3 fps | scooter_turbo_roar — 1 f, 12 fps |
| godzilla | 直排輪哥吉拉 | creature_sheet | `run-sheet.png`, `attack-sheet.png` | run — 8 f, 10 fps | atomic_breath — 4 f, 10 fps |
| redlady | 紅衣長髮小姐 | vehicle_rig | `chassis_chase.png`, `chassis_aggressive.png`, `wheel.png` | glide_pedal — 6 f, 10 fps | reach_stare — 3 f, 10 fps |
| jiangshi | 跳殭屍 | creature_sheet | `run-sheet.png`, `attack-sheet.png` | stiff_hop — 8 f, 10 fps | talisman_flip — 4 f, 10 fps |
| alien | 外星人 | creature_sheet + UFO hover | `run-sheet.png`, `attack-sheet.png`, `ufo_chase.png`, `ufo_chase_alt.png`, `ufo_aggressive.png`, `ufo_aggressive_alt.png` | hover_scan — 2 f, 3 fps | tractor_beam — 2 f, 6 fps |
| dumptruck | 擬人化砂石車 | vehicle_rig | `chassis_chase.png`, `chassis_aggressive.png`, `dump_bed.png`, `wheel.png`, `smoke_puff.png` | rumble_drive — 6 f, 10 fps | horn_charge — 3 f, 12 fps |
| foodpanda | 外送員（SYM 4MICA） | vehicle_rig | `run-sheet.png`, `attack-sheet.png`, `chassis_chase.png`, `chassis_chase_alt.png`, `chassis_aggressive.png`, `wheel.png` | rush_run — 8 f, 12 fps | sprint_wave — 4 f, 11 fps |
| grandma | 三輪車阿嬤 | vehicle_rig | `chassis_chase.png`, `chassis_aggressive.png`, `wheel.png` | trike_pedal — 6 f, 9 fps | turbo_glare — 3 f, 11 fps |
| ambulance | 擬人化救護車 | vehicle_rig | `chassis_chase.png`, `chassis_aggressive.png`, `wheel.png` | siren_drive — 6 f, 12 fps | honk_flash — 3 f, 14 fps |
| firetruck | 擬人化消防車 | vehicle_rig | `chassis_chase.png`, `chassis_aggressive.png`, `turret.png`, `water_spray.png`, `wheel.png` | heavy_drive — 6 f, 10 fps | water_cannon_siren — 3 f, 12 fps |
| bikini | 比基尼騎手 | creature_sheet | `run-sheet.png`, `attack-sheet.png` | coastal_run — 8 f, 12 fps | wave_sprint — 4 f, 11 fps |

Display heights (Art Bible target, 760p baseline): shiba 108 (S), bear 280 (L),
godzilla 345 (L), redlady 235 (M), jiangshi 235 (M), alien 280 (M),
dumptruck 380 (XL), foodpanda 242 (M), grandma 222 (M), ambulance 355 (XL),
firetruck 375 (XL), bikini 218 (M). Anchor (0.5, 1.0) for all.

**Note:** bear and foodpanda have both sheet and chassis parts in the
manifest era — Phase 2 must confirm which set is authoritative per character
(the manifest lists `vehicle_rig` for both; the run/attack sheets may be
legacy or alternate states). Do not assume; check in Phase 2.

## 2. Retro assets — Discard (all)

`assets/retro/` — **none of this enters v3.**

| Subtree | Contents (as listed) |
|---|---|
| `retro/characters/` | `rider.png` |
| `retro/chasers/` | 12 files, one per chaser id (`shiba.png` … `bikini.png`) |
| `retro/mid/` | Per-theme mid strips (12 theme dirs) |
| `retro/props/` | Per-theme roadside props (12 theme dirs + `shared/`) |
| `retro/tiles/` | Per-theme tiles (12 theme dirs + `shared/` incl. road-body, road-dash, road-edge, shoulder, sky-night, moon) |
| `retro/fx/` | Per-theme FX sheets + `shared/` + `sweat.png` |
| `retro/hud/` | Retro HUD assets |
| `retro/_ai_ref/` | AI reference images (`rider_ai.jpg`, `shiba_ai.jpg`, `columbarium_*`, cell PNGs) |
| `retro/README.md`, `retro/GENERATION_LOG.md` | Retro generation docs |

Also Discard: `tools/retro_gen/` (`generate_all.py`, README),
`docs/retro-asset-spec.md`, `docs/retro-scene-props-spec.md`.

## 3. Modern environments — Reuse

`assets/environments/modern/<theme>/` — L1 far + L2 mid PNG per theme
(12 themes; foodpanda additionally has `l3-lamp.png`, which most themes
reuse as their L3 layer — shared dependency, see §6).
Plus `assets/backgrounds/<id>.jpg` and `.png` (12 themes, art references).

| Theme | Road style | Fog | Particles |
|---|---|---|---|
| shiba | asphalt_highway | 0.14 | stars |
| bear | forest_trail | 0.34 | fireflies, falling_leaves |
| godzilla | urban_wet_asphalt | 0.18 | neon_bokeh |
| redlady | cemetery_damp_lane | 0.42 | will_o_wisp |
| jiangshi | rural_village_road | 0.38 | will_o_wisp |
| alien | (see environment-config.ts) | — | — |
| dumptruck | (see environment-config.ts) | — | — |
| foodpanda | (see environment-config.ts) | — | — |
| grandma | (see environment-config.ts) | — | — |
| ambulance | (see environment-config.ts) | — | — |
| firetruck | (see environment-config.ts) | — | — |
| bikini | (see environment-config.ts) | — | — |

(Full per-theme values for alien/dumptruck/foodpanda/grandma/ambulance/
firetruck/bikini are in v2 `environment-config.ts`; Phase 0 read the file
head and the first five themes in full — Phase 1 should re-read the whole
file when building the v3 environment config.)

## 4. FX — Reuse (modern) / Discard (retro)

| Asset | Verdict |
|---|---|
| `assets/fx/modern/sweat-sheet.png` | Reuse — modern VFX sweat particles |
| `assets/sweat.png` | Reuse — modern sweat sprite (retro used a different file) |
| `assets/retro/fx/**` | Discard |

## 5. Legacy sprite sheets — Adapt (compat only)

Root-level `assets/<id>.png` (rider, dog/shiba, bear, godzilla, redlady,
jiangshi, alien, dumptruck, foodpanda, grandma, ambulance, firetruck, bikini),
plus `assets/chaser-frames.json`, `assets/sprite-frames.json`,
`assets/sprites/` (cyclist frames). These are the legacy sheets the manifest's
`legacy` section references (1320×398/400 sheets, 6 primary + 3 secondary
frames each). Keep as compatibility reference in v2; v3's primary art is the
modern part bundles in §1. Do not treat legacy frame rects as the v3 spec.

## 6. Shared assets retro depended on — Keep (modern use)

| Item | Why it stays |
|---|---|
| `PARALLAX_SPEED` L0–L6 (0.08 / 0.20 / 0.48 / 0.90 / 1.00 / 1.12) | Defined in `visual-style.ts`, used by modern parallax too; move to modern visual config in v3 |
| `FrameRect` type | Generic geometry type, not retro-specific |
| `assets/environments/modern/foodpanda/l3-lamp.png` | Reused as L3 lamp layer by most modern themes |
| `assets/backgrounds/*` | Modern art references |
| `docs/visual-overhaul/ART-BIBLE.md` etc. | Design specs (modern); retro-specific docs inside that folder were not individually classified — Phase 1 to confirm |

## 7. Docs & specs — inventory

| Doc | Verdict |
|---|---|
| `docs/architecture-visual-style.md` | Adapt — visual architecture reference |
| `docs/visual-overhaul/ART-BIBLE.md` | Reuse — Art Bible v1.0 (tier/rig/heights) |
| `docs/visual-overhaul/ASSET-INVENTORY.md`, `CHARACTER-INVENTORY.md` | Reuse — v2's own inventories, cross-check source |
| `docs/visual-overhaul/PHASE-*-IMPLEMENTATION-REPORT.md`, `PHASE-*-TECHNICAL-READINESS.md` | Reuse — phase history, do not redo |
| `docs/visual-overhaul/PHASE-4E-AUDIO-ASSET-SPEC.md` | Reuse — audio asset requirements (no recorded assets exist) |
| `docs/visual-overhaul/AI-ASSET-GENERATION-GUIDE.md`, `ART-DIRECTION-PROPOSAL.md` | Adapt — generation process, verify licences |
| `docs/retro-asset-spec.md`, `docs/retro-scene-props-spec.md` | Discard (v3) |
| `docs/dev-log-2026-08-07.md` | Reuse — history |
| `cycling-chase-game-prompt.md` | Adapt — original project prompt |

## 8. Missing / to be created in v3

- Recorded audio assets (none in v2; placeholder Web Audio tones only).
- `CharacterDefinition` JSON files for all 13 characters (Phase 2 conversion).
- `EncounterDefinition` JSON files (Phase 3).
- Behaviour-profile JSON format (Phase 2 design decision).
- Environment/event-compatibility tables (Phase 1/3).
- Licence/provenance record per modern asset (Phase 0 gap — see audit §10.4).
