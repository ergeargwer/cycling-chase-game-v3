# Phase 5 — Audio Specification

Date: 2026-12-11. Status: implemented and verified in unit tests + Electron
(see `docs/PHASE-5-IMPLEMENTATION-REPORT.md`).

## 1. What exists now

- **Engine:** `src/audio/AudioManager.ts` — one shared `AudioContext`
  (`WebAudioBackend`, created lazily on first use), master gain bus,
  volume/mute persisted to localStorage (`cycling-chase-audio-settings-v1`).
  `NullBackend` is the silent fallback when `AudioContext` is unavailable
  or construction throws. Every public method is safe after `dispose()`
  and never throws; backend errors are counted in diagnostics
  (`errorCount`) and never reach the game loop.
- **Profiles are data:** `src/config/audio/audio-profiles.json`, validated
  by `src/audio/audio-profiles.ts` (`validateAudioProfiles` /
  `loadAudioProfiles`). Keys are **generic event ids only** — no character
  ids and no encounter ids. A character definition's `audioProfile` names
  one of these keys; an unknown key is a recorded no-op.
- **Router:** `src/audio/AudioRouter.ts` maps game events to manager
  calls and owns all unsubscribe handles.

## 2. Profile table (shipped)

| Profile id | Category | Priority | Throttle | Loop | Sound (synthesised) |
|---|---|---|---|---|---|
| `session-start` | ui | 3 | 120 ms | no | triangle 440→523 + 659 Hz chime |
| `session-end` | ui | 3 | 120 ms | no | triangle 523 + 659 + 784 Hz chime |
| `ui-click` | ui | 1 | 120 ms | no | sine 660 Hz blip |
| `pause` | ui | 2 | 200 ms | no | sine 420→320 Hz |
| `resume` | ui | 2 | 200 ms | no | sine 340→480 Hz |
| `character-appear` | appearance | 3 | 800 ms | no | sine 300→520 Hz rise |
| `creature-appear` | appearance | 3 | 800 ms | no | sine 520→780→620 Hz, two notes |
| `vehicle-approach` | appearance | 3 | 1000 ms | no | sawtooth 180→260 Hz |
| `siren-warning` | warning | 5 | 1400 ms | no | sawtooth 700/520/700 Hz, three notes |
| `chase-start` | chase | 4 | 1400 ms | no | sawtooth 280→190 Hz |
| `overtake` | overtake | 3 | 1000 ms | no | sine 360→720 Hz sweep |
| `warning` | warning | 4 | 1400 ms | no | sawtooth 310 + 246 Hz, two notes |
| `peak` | peak | 4 | 2000 ms | no | sine 98→62 Hz pulse |
| `recovery` | recovery | 2 | 2000 ms | no | triangle 392→523 Hz |
| `ambience-night` | ambience | 1 | — | yes | sine 55 Hz drone |
| `ambience-city` | ambience | 1 | — | yes | sine 82 Hz + triangle 110 Hz drone |

## 3. Event → sound mapping (AudioRouter)

| Game event | Sound | Notes |
|---|---|---|
| `world:session-started` | `session-start` + ambience for the environment | Ambience: `ambience-night` default; `ambience-city` for `dumptruck`, `foodpanda`, `grandma`, `ambulance`, `firetruck` (table in `AudioRouter.ts`); unknown environment → default |
| `world:session-ended` | `session-end`, then `stopAll()` | Also clears the paused flag first (a session can end while paused) |
| `world:environment-changed` | ambience for the new environment | `playAmbience` replaces the current loop with a fade; same ambience = no restart, no duplicate |
| `world:state-changed` → PAUSED | `pause()` (context suspend) | One-shots suppressed while paused; ambience voice stays current |
| `world:state-changed` PAUSED → RUNNING | `resume()` | |
| `encounter:warning` | `siren-warning` if definition tags include `warning` and `intensity.peak >= 4`, else `warning` | Resolved generically from the registry by encounter id |
| `encounter:started` | `chase-start`, plus `overtake` if tags include `overtake` | |
| `encounter:phase` PEAK | `peak` (throttled 2 s) | |
| `encounter:phase` RECOVERY | `recovery` | |
| `encounter:ended` / `aborted` | — (one-shots self-terminate; ambience continues) | |
| Character `spawned` | definition's `audioProfile`, else `character-appear` | Removal is silent (avoids chatter on `removeAll()`) |
| Menu start / pause / resume clicks | `ui-click` / `pause` / `resume` | Called by `Game` from existing call sites |

Character `audioProfile` values (data only, in the character JSONs):
`shiba` → `creature-appear`; `grandma`, `foodpanda` → `vehicle-approach`;
`ambulance` → `siren-warning`; `night-market-vendor` → `character-appear`;
template stays `null`.

## 4. Priority / voice rules

- At most **6 concurrent one-shot voices**. A new voice is admitted when
  under the cap; at the cap it only starts if its priority exceeds the
  lowest active voice (oldest on ties), which is then stopped.
- Same-profile throttling per `throttleMs` prevents duplicated playback
  from rapid repeat events (e.g. PEAK re-entry, repeated spawns).
- Ambience is a **single** loop voice; starting the same ambience twice
  is a no-op; switching fades the old one out.
- `stopAll()` stops ambience and all voices. It runs on session end,
  on `AudioRouter.dispose()`, and on `Game.destroy()`.

## 5. Failure behaviour (guaranteed, tested)

- No `AudioContext` / construction throws → `NullBackend`: silence, no
  exception, game unaffected.
- Unknown profile id → recorded no-op (`unknownProfilePlays` in
  diagnostics), no exception.
- Backend throws mid-play → `play()` returns `false`, `errorCount`
  increments, the throttle window and voice are **not** consumed, and
  the next play after recovery works (regression-tested).
- Broken profile JSON → manager falls back to an empty table (recorded
  error); the game boots and runs silently.
- Muted or master volume ≈ 0 → playback suppressed before any backend call.
- `play()` after `dispose()`, double `dispose()`, double `stopAll()` →
  no-ops.

## 6. Recorded assets — NOT shipped (drop-in list)

No recorded audio files exist in this repo (same as v2). When real files
are produced, they replace synthesised profiles **as data**, not code:
add the file under `public/assets/audio/`, add a backend that loads it
(or extend `WebAudioBackend` with a sample player), and point the profile
at it. Suggested mapping (from the v2 asset spec
`docs/visual-overhaul/PHASE-4E-AUDIO-ASSET-SPEC.md` in the v2 audit copy):

| Recorded file (suggested) | Replaces profile | Notes |
|---|---|---|
| `assets/audio/bgm-night-ride.ogg` (90–120 s, loop, −16 LUFS) | `ambience-night` | Night BGM; pause fades it out |
| `assets/audio/loop-bike-wind.ogg` (4–6 s, loop, −22 LUFS) | — (new `ambience-wind` profile) | Pitch/volume follow speed — needs a router input that does not exist yet |
| `assets/audio/sfx-sprint-whoosh.ogg` (0.4 s) | `overtake` | |
| `assets/audio/sfx-danger-heartbeat.ogg` (0.5 s) | `peak` | |
| `assets/audio/sfx-chaser-alert.ogg` (0.5 s) | `chase-start` | |
| `assets/audio/sfx-vehicle-horn.ogg` (0.6 s) | `warning` | |
| `assets/audio/sfx-siren.ogg` (loopable) | `siren-warning` | Ambulance only, via `audioProfile` |
| `assets/audio/sfx-ui-*.ogg` (0.3–1.2 s) | `session-start`, `session-end`, `ui-click`, `pause`, `resume` | |
| Per-character sounds (e.g. dog bark, tricycle bell) | `creature-appear`, `vehicle-approach` | One profile per character *type*, still keyed by the definition's `audioProfile` — never by character id in code |

Do **not** present synthesised tones as recorded assets. The Electron
verification confirms the backend is `web-audio` and the routing works;
it does not judge sound quality, which is a human decision for later.
