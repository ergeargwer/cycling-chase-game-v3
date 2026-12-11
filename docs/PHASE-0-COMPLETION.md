# Phase 0 — Completion Summary

- **Date:** 2026-12-11
- **GDD:** v3 GDD v0.1, Part 11 Phase 0 — Technical Audit & Project Foundation
- **v2 audited:** commit `2fcbd334f3740952ec8fcb25998d953d6fbdef9b`, read-only copy at
  `~/workspace/cycling-chase-game-v2-audit` (v2 not modified, nothing committed/pushed)

## Deliverables

| File | Contents |
|---|---|
| `docs/TECHNICAL-AUDIT-REPORT.md` | Full module inventory, BLE FTMS flow, power data flow, plans, rigs, scenes/effects/audio/HUD/camera, retro cut, reuse table, build/CI, gaps |
| `docs/ASSET-INVENTORY.md` | Per-character rig/animation/asset inventory (12 chasers + rider), retro discard list, modern environments, FX, legacy sheets, shared assets, missing items |
| `docs/adr/0001-v3-architecture.md` | ADR: independent repo, modular architecture, reuse-first, retro CUT, 12 characters KEPT, character extensibility first-class |
| `docs/ADDING-A-CHARACTER.md` | How to add a character without touching `core/` or `world/` |
| `README.md` | v3 vision, modes, v2 differences, roadmap, dev rules |
| `package.json`, `tsconfig.json`, `tsconfig.electron.json`, `vite.config.ts`, `electron-builder.yml`, `.gitignore` | Build config mirroring v2 stack (Electron 32, PixiJS 8, TypeScript, Vite 6) |

## Skeleton file list

```
cycling-chase-game-v3/
├── README.md
├── package.json
├── tsconfig.json
├── tsconfig.electron.json
├── vite.config.ts
├── electron-builder.yml
├── .gitignore
├── docs/
│   ├── TECHNICAL-AUDIT-REPORT.md
│   ├── ASSET-INVENTORY.md
│   ├── PHASE-0-COMPLETION.md
│   ├── ADDING-A-CHARACTER.md
│   └── adr/0001-v3-architecture.md
└── src/
    ├── core/README.md
    ├── world/README.md
    ├── encounter/README.md
    ├── characters/README.md
    ├── difficulty/README.md
    ├── fitness/README.md
    ├── camera/README.md
    ├── audio/README.md
    ├── ui/README.md
    ├── config/README.md
    ├── config/characters/_template.new-character.json
    ├── tests/README.md
    ├── main/README.md
    └── renderer/README.md
```

No `src/config/encounters|environments|difficulty` files yet — those are
populated in Phases 2–3. No GitHub repo was created and nothing was pushed.

## Decisions recorded (owner, 2026-12-11)

1. **CUT retro** — 16-bit pixel / CRT mode is out of v3; all retro-only assets,
   `retro-parallax.ts`, retro specs, `tools/retro_gen/`, and the style-select
   flow are Discard. Shared items retro used (`PARALLAX_SPEED`, `FrameRect`)
   are kept for modern use.
2. **KEEP all 12 characters** — modern cinematic versions, with rigs and
   animation/attack states inventoried per character.
3. **Character extensibility is first-class** — data-driven `CharacterDefinition`
   JSON + `CharacterRegistry` + behaviour profiles separate from core code;
   Phase 2 acceptance: add a character without modifying `core/` or `world/`,
   with actual evidence.

## Known gaps / unknowns before Phase 1

1. No tests in v2; test harness must be created from scratch.
2. No FPS/VRAM/memory measurements — 60 FPS is a goal, not a baseline.
3. BLE verified by code reading only — no real trainer connected.
4. Modern asset licences/provenance not verified.
5. No repo-wide `retro` reference sweep was performed in Phase 0 — Phase 1
   must sweep before deleting retro branches from adapted files.
6. `character-manifest.ts` mixes target specs with legacy data — JSON
   conversion must decide per-field authority (target spec wins).
7. `chase-scene.ts` (~2,300 lines) was not fully read in Phase 0 — its exact
   decomposition is Phase 1 work.
8. No recorded audio assets exist.
9. v3 GitHub repo does not exist yet (owner decision pending).
10. Behaviour-profile JSON format does not exist yet — Phase 2 design decision.
11. Bear/foodpanda have both sheet and chassis parts — Phase 2 must confirm
    which set is authoritative per character.
12. Environment config for 7 themes was not fully re-read in Phase 0 —
    Phase 1 to re-read `environment-config.ts` in full.

## Recommended Phase 1 next steps

1. Sweep v2 for all `retro` references; confirm the shared-dependency list (§6 of inventory).
2. Read `chase-scene.ts` in full; design the WorldManager / GameLoop split
   (world runs continuously; encounter logic leaves the scene).
3. Port `GameState` plans + sim generator into `src/core/` and `src/fitness/`
   (simulation-first: Phase 1 must run without BLE).
4. Port modern parallax + terrain + camera into `src/world/` and `src/camera/`.
5. Define the environment/event-compatibility table (GDD Part 4.2) from
   `environment-config.ts`.
6. Set up the test harness (unit + simulation replay) — v2 has none.
7. Decide: create the `cycling-chase-game-v3` GitHub repo (owner), or keep
   local-only until Phase 1 prototype runs.
8. Record the behaviour-profile JSON format decision as ADR 0002 in Phase 2
   (not Phase 1 — but note the dependency).
