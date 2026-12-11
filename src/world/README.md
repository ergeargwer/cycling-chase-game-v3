# world — IMPLEMENTED (Phase 1)

`WorldManager.ts` (state machine IDLE/INITIALIZING/RUNNING/PAUSED/STOPPING/STOPPED, environment switching, per-frame update; no chaser references), `WorldState.ts`, `WorldContext.ts`, `EnvironmentManager.ts` (texture load/unload), `EnvironmentConfig.ts` (data-driven, JSON-backed, validated), `SceneManager.ts` (layer stack + procedural road), `ParallaxWorld.ts` (modern 6-layer parallax), `SafePlayArea.ts`, `terrain-model.ts`, `visual-config.ts` (parallax speeds + quality tiers + lighting). Retro world is CUT — do not port it.
