// InteractionCoordinator — owns ONE active encounter instance (Phase 3).
// Executes the staggered spawn plan through CharacterManager, tracks the
// spawned instance ids, watches for characters exiting early, and removes
// whatever is still active when the encounter ends. Character behaviour stays
// in Phase 2 profiles: the coordinator never sends FSM events and never
// modifies a profile. All time comes from the director's dt; CharacterManager
// spawn calls are async, so in-flight spawns are tracked as pending state and
// a spawn that resolves after the encounter ended is removed immediately.
import type { CharacterManager } from '../characters/CharacterManager';
import type { SpawnPosition } from '../characters/CharacterDefinition';
import type { EncounterDefinition, EncounterOutcome } from './EncounterDefinition';
import { SpawnPlanner } from './SpawnPlanner';

export type CoordinatorStatus = 'spawning' | 'active' | 'ended';

export interface CoordinatorOptions {
  characters: CharacterManager;
  getEnvironmentId: () => string;
  resolvePosition: (position: SpawnPosition) => { x: number; y: number; maxRightX?: number };
  onFirstSpawn?: (instanceId: string) => void;
  onSpawnError?: (characterId: string, error: string) => void;
}

export interface CoordinatorTick {
  status: CoordinatorStatus;
  /** Set when status is 'ended'. */
  outcome?: EncounterOutcome;
  activeInstanceIds: readonly string[];
}

export class InteractionCoordinator {
  private readonly characters: CharacterManager;
  private readonly getEnvironmentId: () => string;
  private readonly resolvePosition: (position: SpawnPosition) => { x: number; y: number; maxRightX?: number };
  private readonly onFirstSpawn?: (instanceId: string) => void;
  private readonly onSpawnError?: (characterId: string, error: string) => void;
  private readonly definition: EncounterDefinition;
  private readonly planner: SpawnPlanner;
  private pendingSpawns = 0;
  private spawnFailed = false;
  private spawnError = '';
  private everSpawned = false;
  private firstSpawnReported = false;
  private ended = false;
  private removalDone = false;
  private endOutcome: EncounterOutcome | null = null;

  constructor(definition: EncounterDefinition, options: CoordinatorOptions) {
    this.definition = definition;
    this.planner = new SpawnPlanner(definition);
    this.characters = options.characters;
    this.getEnvironmentId = options.getEnvironmentId;
    this.resolvePosition = options.resolvePosition;
    this.onFirstSpawn = options.onFirstSpawn;
    this.onSpawnError = options.onSpawnError;
  }

  get encounterId(): string {
    return this.definition.id;
  }

  get activeInstanceIds(): readonly string[] {
    return this.planner.spawnedInstanceIds;
  }

  get isEnded(): boolean {
    return this.ended;
  }

  get allSpawnsAttempted(): boolean {
    return this.planner.allAttempted;
  }

  get failureReason(): string {
    return this.spawnError;
  }

  /** Advance spawns + liveness. `elapsedSec` is encounter-elapsed time. */
  update(elapsedSec: number): CoordinatorTick {
    if (this.ended) return { status: 'ended', outcome: this.endOutcome ?? 'completed', activeInstanceIds: this.activeInstanceIds };
    // Issue due spawns (async; results attach via the promise handlers).
    for (const task of this.planner.dueTasks(elapsedSec)) {
      task.attempted = true;
      const { x, y, maxRightX } = this.planner.resolve(task, this.resolvePosition);
      this.pendingSpawns++;
      void this.characters
        .spawn(task.characterId, { position: task.position, x, y, maxRightX, environmentId: this.getEnvironmentId() })
        .then((instanceId) => {
          this.pendingSpawns--;
          if (this.ended) {
            // Spawn resolved after the encounter ended: remove immediately, never orphan.
            void this.characters.remove(instanceId);
            return;
          }
          task.instanceId = instanceId;
          this.everSpawned = true;
          if (!this.firstSpawnReported) {
            this.firstSpawnReported = true;
            this.onFirstSpawn?.(instanceId);
          }
        })
        .catch((err: unknown) => {
          this.pendingSpawns--;
          this.spawnFailed = true;
          this.spawnError = String((err as Error)?.message ?? err);
          this.onSpawnError?.(task.characterId, this.spawnError);
        });
    }
    if (this.spawnFailed && this.pendingSpawns === 0) {
      return this.finish('failed');
    }
    const alive = this.liveInstanceIds();
    if (this.planner.allAttempted && this.pendingSpawns === 0) {
      if (!this.everSpawned) return this.finish('failed');
      if (alive.length === 0) return this.finish('early-exit');
    }
    return { status: this.planner.allAttempted ? 'active' : 'spawning', activeInstanceIds: alive };
  }

  /** End the encounter now: remove every still-active owned instance.
   *  Removal runs even when the coordinator already finished on its own
   *  (e.g. a spawn failed after a sibling spawned): finishing and removing
   *  are tracked separately so a failed encounter never leaks an instance. */
  async end(outcome: EncounterOutcome): Promise<void> {
    if (!this.ended) this.finish(outcome);
    if (this.removalDone) return;
    this.removalDone = true;
    const ids = [...this.planner.spawnedInstanceIds];
    for (const id of ids) {
      try {
        await this.characters.remove(id);
      } catch {
        // Teardown is best-effort; a missing instance is already gone.
      }
    }
  }

  private liveInstanceIds(): string[] {
    const out: string[] = [];
    for (const id of this.planner.spawnedInstanceIds) {
      if (this.characters.getDiagnostics(id) !== undefined) out.push(id);
    }
    return out;
  }

  private finish(outcome: EncounterOutcome): CoordinatorTick {
    this.ended = true;
    this.endOutcome = outcome;
    return { status: 'ended', outcome, activeInstanceIds: this.liveInstanceIds() };
  }
}
