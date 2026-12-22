// SpawnPlanner — resolves an encounter definition's spawnPlan into timed
// spawn tasks (Phase 3). Positions are SpawnPosition enum values; screen
// coordinates are resolved lazily at spawn time through the injected resolver
// (the screen may have resized since the plan was made). No character ids are
// hard-coded here: everything comes from the definition.
import type { EncounterDefinition, SpawnPlanEntry } from './EncounterDefinition';
import type { SpawnPosition } from '../characters/CharacterDefinition';

export interface SpawnTask {
  readonly characterId: string;
  readonly position: SpawnPosition;
  /** Seconds after encounter start when this spawn is due. */
  readonly delaySec: number;
  /** True once a spawn attempt has been issued for this task. */
  attempted: boolean;
  /** Instance id once the spawn has resolved, null while in flight. */
  instanceId: string | null;
}

export class SpawnPlanner {
  private readonly tasks: SpawnTask[];

  constructor(definition: EncounterDefinition) {
    // Declaration order is the tie-break for equal delays.
    this.tasks = definition.spawnPlan.map((entry: SpawnPlanEntry) => ({
      characterId: entry.characterId,
      position: entry.position,
      delaySec: entry.delaySec,
      attempted: false,
      instanceId: null,
    }));
  }

  /** Tasks due at this encounter-elapsed time that have not been attempted. */
  dueTasks(elapsedSec: number): SpawnTask[] {
    return this.tasks.filter((t) => !t.attempted && t.delaySec <= elapsedSec);
  }

  get allAttempted(): boolean {
    return this.tasks.every((t) => t.attempted);
  }

  get taskCount(): number {
    return this.tasks.length;
  }

  get spawnedInstanceIds(): readonly string[] {
    return Object.freeze(this.tasks.map((t) => t.instanceId).filter((id): id is string => id !== null));
  }

  /** Resolve one task's screen coordinates now (lazy — screen may have moved). */
  resolve(task: SpawnTask, resolvePosition: (position: SpawnPosition) => { x: number; y: number; maxRightX?: number }): { x: number; y: number; maxRightX?: number } {
    return resolvePosition(task.position);
  }
}
