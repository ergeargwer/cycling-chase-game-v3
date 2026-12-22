// CharacterActor — the visual actor contract for Phase 1.
// Actors are pure visual layer: they read game state, never write it back.
// Phase 1 has exactly one actor: the player rider (cyclist_rig).
// Per-character FSM / multi-character inputs are Phase 2+ and are NOT
// part of this interface.
import type * as PIXI from 'pixi.js';
import type { LightingProfile, QualitySettings } from '../world/visual-config';

/**
 * Rider visual state in Phase 1.
 * - cruise: power ratio < 1.15
 * - sprint: power ratio >= 1.15
 * `nervous` / `exhausted` exist in the v2 manifest as animation names, but
 * they have no separate part assets and need threat/fatigue logic that does
 * not exist in Phase 1. They are deliberately NOT activated here; the
 * neutral fallback is cruise. See docs/PHASE-1-IMPLEMENTATION-REPORT.md.
 */
export type RiderVisualState = 'cruise' | 'sprint';

export interface CharacterUpdateInput {
  readonly dt: number;
  readonly elapsed: number;
  readonly roadSpeedPxPerSec: number;
  readonly cadenceRpm: number;
  /** currentPower / targetPower (1.0 = on target, >= 1.15 = sprint). */
  readonly powerRatio: number;
  readonly terrainGrade: number;
  readonly quality: QualitySettings;
  readonly lighting: LightingProfile;
}

export interface ModernCharacterActor {
  readonly id: string;
  readonly root: PIXI.Container;
  setDisplayHeight(heightPx: number): void;
  getVisualHeight(): number;
  applyLighting(lighting: LightingProfile): void;
  update(input: CharacterUpdateInput): void;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Phase 2 — ChaserActor: visual actor contract for data-driven characters.
// Implemented by CreatureCharacterActor (creature_sheet) and
// VehicleCharacterActor (vehicle_rig); selected by CharacterFactory from the
// validated rigType. Actors are pure visual layer: they read game state,
// never write it back, and never contain character-specific FSM logic —
// behaviour lives in BehaviorRuntime + behavior-profile JSON.
// ---------------------------------------------------------------------------

/** Visual position of an actor's anchor point (display.anchor) in world px. */
export interface ActorPosition {
  x: number;
  y: number;
}

export interface ChaserActor {
  /** Definition id of the character this actor renders (e.g. 'shiba'). */
  readonly characterId: string;
  /** Pixi root container, added to the world's game layer by CharacterManager. */
  readonly root: PIXI.Container;
  /** Advance animation/movement visuals by shared frame delta seconds. No-op after destroy. */
  update(deltaSeconds: number): void;
  /** Place the actor's anchor point at world coordinates (px). */
  setPosition(x: number, y: number): void;
  getPosition(): ActorPosition;
  setVisible(visible: boolean): void;
  /** Play a named animation from the rig's known set (creature: run|attack; vehicle: chase|aggressive|siren). Throws on unknown names. */
  playAnimation(name: string): void;
  /** Current animation name ('' before the first playAnimation). */
  getCurrentAnimation(): string;
  getVisualHeight(): number;
  /** Rendered width in px at baseline scale, when the rig knows it (wide
   *  actors use it for spawn-gap clamping). Optional. */
  getVisualWidth?(): number;
  /** Idempotent: safe to call repeatedly; after destroy, update() is a no-op. */
  destroy(): void;
}
