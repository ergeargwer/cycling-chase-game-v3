// WorldContext — the shared context handed to world subsystems.
// It carries only world/fitness/session state. It deliberately has no
// reference to any individual chaser character (ADR 0001 D6: WorldManager
// knows the CharacterRegistry, never individual characters; in Phase 1
// there is no registry yet, so there is no character reference at all).
import type { EventBus } from '../core/EventBus';
import type { GameState } from '../core/GameState';
import type { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import type { WorldState } from './WorldState';

export interface WorldContext {
  readonly bus: EventBus;
  readonly gameState: GameState;
  readonly fitness: FitnessDataAdapter;
  readonly environmentId: string;
  readonly worldState: WorldState;
  /** Session elapsed seconds (preserved across environment switches). */
  readonly elapsedSec: number;
}
