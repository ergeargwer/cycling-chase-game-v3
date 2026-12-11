# Phase 2 — Asset Decisions

- **Date:** 2026-12-11
- **Sources inspected:** v2 audit copy `assets/characters/modern/{shiba,grandma,foodpanda,ambulance}/`
  (read-only), v2 `character-manifest.ts` (SSOT for rig type / display height /
  animation names), v2 `creature-sprite-actor.ts` sheet specs, v2 `vehicle-rig.ts`
  part bundles, `docs/ASSET-INVENTORY.md` §1.
- **v3 state before Phase 2:** `public/assets/characters/modern/` contained only
  `rider/` (10 files). The four chaser sets were **copied** from the v2 audit
  copy into v3 `public/` (copy only — nothing in v2 was modified). No assets
  were invented; no asset was stretched or distorted to hide a missing part.

## 1. What was copied (verified present in v2)

| Character | Files | Pixel sizes |
|---|---|---|
| shiba | `run-sheet.png`, `attack-sheet.png` | run 1536×768, attack 1536×384 |
| grandma | `chassis_chase.png`, `chassis_aggressive.png`, `wheel.png` | chassis 491×492, wheel 256×256 |
| foodpanda | `run-sheet.png`, `attack-sheet.png`, `chassis_chase.png`, `chassis_chase_alt.png`, `chassis_aggressive.png`, `wheel.png` | sheets 2048×768 / 2048×384, chassis 631×540, wheel 256×256 |
| ambulance | `chassis_chase.png`, `chassis_aggressive.png`, `wheel.png` | chassis 849×492, wheel 256×256 |

No chaser asset was missing. All four characters render from real art.

## 2. Decisions

### 2.1 shiba — `creature_sheet` (unambiguous)

- Manifest `rigType: creature_sheet`; animation `run` 8 f @ 12 fps, attack
  `bark_lunge` 4 f @ 12 fps; target display height 108 (tier S).
- Sheet geometry from v2 `SHIBA_SHEET_SPEC`: cell 384×384, 4 cols
  (run = 4 cols × 2 rows, attack = 4 cols × 1 row), `contentHeightRatio`
  220/384, `baselineRatio` 356/384. These values are stored in the
  definition's `rig` object (`shiba.json`) — data, not code.
- The v2 manifest's `legacy` frame rects (1320×398 sheets) are compatibility
  references only and were **not** used.

### 2.2 grandma / ambulance — `vehicle_rig` (unambiguous)

- Manifest `rigType: vehicle_rig`; v2 `vehicle-rig.ts` part bundles list
  exactly `chassis_chase / chassis_aggressive / wheel` for both.
- Animation names from the manifest (`trike_pedal` 6 f @ 9 fps,
  `siren_drive` 6 f @ 12 fps) describe *pedal/drive motion*, not sprite
  sheets — there are no sheets for these characters, so the Phase 2 vehicle
  actor renders motion with chassis swaps, rotating wheels and bobbing
  (see §3). Display heights 222 / 355 from the manifest.

### 2.3 foodpanda — `vehicle_rig` is authoritative; sheets are reference-only

This was the one genuinely ambiguous case (flagged in `ASSET-INVENTORY.md`
§1.2 / §8 and in the Phase 1 report):

- **Evidence for chassis:** the manifest (SSOT) says `rigType: vehicle_rig`
  and lists animation `rush_run` / `sprint_wave` as motion names; the v2
  `vehicle-rig.ts` `FOODPANDA_MODERN_PARTS` bundle lists `chassis_chase`,
  `chassis_chase_alt`, `chassis_aggressive`, `wheel`. A vehicle rig cannot
  be built from sheets alone — it needs the chassis parts.
- **Evidence for sheets:** v2 `creature-sprite-actor.ts` also defines a
  `FOODPANDA_SHEET_SPEC` (cell 512×384, run 8 f @ 12 fps, attack 4 f @ 11 fps)
  and the sheet files exist on disk.
- **Decision:** the chassis set is the primary rendering path in v3
  (definition `rigType: vehicle_rig`). `chassis_chase_alt` is used as the
  second pedal frame, alternating with `chassis_chase` while moving.
  The sheet files are still copied into v3 `public/` (they are real v2
  assets, not invented) but are **not loaded** by the factory — the
  definition's `assets.parts` lists only the four chassis/wheel files, and
  the registry rejects unlisted parts. If a future phase finds the chassis
  art reads poorly as "rush" motion, the sheets are on disk and the decision
  can be revisited with screenshot evidence — not silently changed.

### 2.4 night-market-vendor (extensibility fixture) — generated placeholders

- The fixture assets are **generated** solid-colour PNGs (PIL), clearly
  labelled as a test fixture in the definition name. They are not presented
  as art. They exist so the extensibility test can prove asset loading
  through the real factory path without depending on v2 art.

## 3. What was deliberately NOT ported from v2

- The full v2 `vehicle-rig.ts` per-character layout tables (wheel
  coordinates in canonical space, exhaust tips, headlight positions, beacon
  positions, particle pools, dump-bed/turret pivots). Phase 2 uses a
  simplified shared vehicle actor: wheels positioned by rig-setting
  fractions of chassis width / display height, calibrated by eye from the
  chassis art (documented per character in its definition JSON; e.g.
  grandma `frontWheelXRatio 0.82 / rearWheelXRatio 0.18 / wheelYRatio 0.16 /
  wheelRadiusRatio 0.16`). This is a known fidelity gap: wheel placement may
  sit slightly off the chassis wheel wells. It is visible in the runtime
  screenshots and is Phase 3+ calibration work if it matters — it was not
  hidden by stretching the art (chassis is scaled uniformly to the Art Bible
  display height, aspect preserved).
- No exhaust smoke / headlight cones / particle pools (v2 vehicle-rig
  features). The ambulance beacon is procedural `PIXI.Graphics` circles
  (red/blue alternating), not an asset.

## 4. Display heights and anchors (Art Bible / manifest targets)

| Character | Height | Anchor |
|---|---|---|
| shiba | 108 | (0.5, 1.0) |
| grandma | 222 | (0.5, 1.0) |
| foodpanda | 242 | (0.5, 1.0) |
| ambulance | 355 | (0.5, 1.0) |
| night-market-vendor (fixture) | 200 | (0.5, 1.0) |

All stored in each definition's `display` object. Legacy display heights
(170 / 295 / 360 / 400) were **not** used.

## 5. Audio

No recorded audio assets exist (Phase 0 gap, unchanged). All four
definitions set `"audioProfile": null`. The ambulance "siren" is a visual
beacon state only — there is no siren audio, and none is faked.
