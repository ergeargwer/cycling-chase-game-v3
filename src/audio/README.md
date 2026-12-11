# audio — IMPLEMENTED (Phase 5)

- `AudioManager.ts` — data-driven engine: one shared `AudioContext`
  (`WebAudioBackend`, lazy), `NullBackend` silent fallback when no
  `AudioContext` exists or construction fails. Profiles are data
  (`audio-profiles.ts` + `src/config/audio/audio-profiles.json`), keyed by
  GENERIC event ids only — no character or encounter ids in the engine.
  Priority / voice limiting (max 6 concurrent one-shots), per-profile
  throttling, single ambience loop voice with fade, pause/resume via
  context suspend/resume, volume/mute persisted to localStorage.
  Every public method is safe after `dispose()` and never throws.
- `AudioRouter.ts` — maps game events to manager calls: bus
  (`world:session-started/ended`, `world:environment-changed`,
  `world:state-changed`), `EncounterDirector` events (warning / started /
  phase, resolved generically via the encounter registry's `tags` /
  `intensity`), `CharacterManager` lifecycle events (the definition's
  `audioProfile` key, generic fallback `character-appear`), and UI clicks
  from `Game`. Owns all unsubscribe handles; `dispose()` silences audio.
- `audio-profiles.ts` — validates the JSON profile table at load.
- `PerformanceMonitor` lives in `src/core/`, not here.

Recorded assets: NONE exist yet (same as v2). All sound is synthesised
Web Audio tones. The recorded-asset drop-in list is in
`docs/PHASE-5-AUDIO-SPEC.md`; adding a real file means adding a profile
entry (or a backend that loads it), not changing game code.
