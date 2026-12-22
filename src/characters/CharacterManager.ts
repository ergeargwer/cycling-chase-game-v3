// CharacterManager — spawn/update/event/remove lifecycle for character
// instances (Phase 2). Owns no character-specific logic: everything comes
// from the validated registry. Actor-creation failure cleans up partial
// resources and leaves no broken instance behind. No mutable runtime state
// is ever written into the shared (frozen) JSON definitions.
import type * as PIXI from 'pixi.js';
import { BehaviorRuntime } from './BehaviorRuntime';
import type { ChaserActor } from './CharacterActor';
import { CharacterFactory } from './CharacterFactory';
import type { CharacterDefinition, SpawnPosition } from './CharacterDefinition';
import type { CharacterRegistry } from './CharacterRegistry';

export type InstanceLifecycle = 'CREATED' | 'INITIALIZING' | 'ACTIVE' | 'EXITING' | 'DESTROYED';

export interface SpawnContext {
  /** Spawn position enum (validated against the definition's allowedPositions). */
  position: SpawnPosition;
  /** World coordinates in px (resolved by the caller from scene geometry).
   *  y is the actor's ground anchor and must be the scene GROUND_Y at x. */
  x: number;
  y: number;
  environmentId?: string;
  /** Optional right-edge limit in px: wide actors are shifted left so
   *  their right edge stays at or before this x (spawn-gap keeping). */
  maxRightX?: number;
}

export interface CharacterInstance {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly actor: ChaserActor;
  readonly runtime: BehaviorRuntime;
  readonly spawnContext: SpawnContext;
  lifecycle: InstanceLifecycle;
  error: string | null;
}

export interface ActiveCharacterView {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly lifecycle: InstanceLifecycle;
  readonly state: string;
  readonly stateElapsedSec: number;
  readonly position: { x: number; y: number };
  readonly visible: boolean;
  readonly error: string | null;
}

export interface CharacterManagerOptions {
  registry: CharacterRegistry;
  /** Pixi container actor roots are added to (the world's game layer). */
  host: PIXI.Container;
  factory?: CharacterFactory;
  /**
   * Uniform display scale applied to every actor root (definition display
   * heights are authored at the 760p baseline). The game passes the scene
   * viewportScale so characters scale together with the rider and their
   * relative proportions hold on any viewport. Defaults to 1.
   */
  getDisplayScale?: () => number;
}

/** Lifecycle event for outside observers (Phase 5 audio routing).
 *  `audioProfile` is the definition's data-driven profile key (or null);
 *  listeners resolve it, this manager never plays audio itself. */
export type CharacterLifecycleEvent =
  | { type: 'spawned'; instanceId: string; definitionId: string; audioProfile: string | null }
  | { type: 'removed'; instanceId: string; definitionId: string; audioProfile: string | null };

let instanceCounter = 0;

export class CharacterManager {
  private readonly registry: CharacterRegistry;
  private readonly host: PIXI.Container;
  private readonly factory: CharacterFactory;
  private readonly getDisplayScale: () => number;
  private readonly instances = new Map<string, CharacterInstance>();
  private readonly pendingRemoval = new Set<string>();
  private readonly lifecycleListeners = new Set<(event: CharacterLifecycleEvent) => void>();
  private destroyed = false;

  /** Subscribe to spawn/remove lifecycle events. Returns an unsubscribe. */
  onLifecycle(listener: (event: CharacterLifecycleEvent) => void): () => void {
    this.lifecycleListeners.add(listener);
    return () => {
      this.lifecycleListeners.delete(listener);
    };
  }

  private emitLifecycle(event: CharacterLifecycleEvent): void {
    for (const listener of [...this.lifecycleListeners]) {
      try {
        listener(event);
      } catch {
        // A failing observer must never break character lifecycle.
      }
    }
  }

  constructor(options: CharacterManagerOptions) {
    this.registry = options.registry;
    this.host = options.host;
    this.factory = options.factory ?? new CharacterFactory();
    this.getDisplayScale = options.getDisplayScale ?? (() => 1);
  }

  private displayScale(): number {
    const s = this.getDisplayScale();
    return Number.isFinite(s) && s > 0 ? s : 1;
  }

  get activeCount(): number {
    return this.instances.size;
  }

  /** Read-only list of registered characters for dev/test tooling. */
  get registeredCharacters(): readonly {
    id: string;
    rigType: string;
    name: string;
    allowedPositions: readonly SpawnPosition[];
  }[] {
    return Object.freeze(
      this.registry.getAll().map((c) =>
        Object.freeze({
          id: c.definition.id,
          rigType: c.definition.rigType,
          name: c.definition.name,
          allowedPositions: Object.freeze([...c.definition.spawnRules.allowedPositions]),
        }),
      ),
    );
  }

  /** Spawn a character by definition id. Returns the unique instance id. Throws on unknown id / disallowed position / actor failure (no partial instance left). */
  async spawn(definitionId: string, ctx: SpawnContext): Promise<string> {
    if (this.destroyed) throw new Error('CharacterManager is destroyed');
    const entry = this.registry.get(definitionId); // throws for unknown ids
    const definition: CharacterDefinition = entry.definition;
    if (!definition.spawnRules.allowedPositions.includes(ctx.position)) {
      throw new Error(
        `Cannot spawn character '${definitionId}' at position '${ctx.position}' — allowed positions: ${definition.spawnRules.allowedPositions.join(', ')}`,
      );
    }
    if (!Number.isFinite(ctx.x) || !Number.isFinite(ctx.y)) {
      throw new Error(`Cannot spawn character '${definitionId}': spawn coordinates must be finite numbers, got x=${String(ctx.x)} y=${String(ctx.y)}`);
    }
    const instanceId = `${definitionId}-${++instanceCounter}`;
    let actor: ChaserActor | null = null;
    try {
      actor = await this.factory.createActor(definition);
    } catch (err) {
      // No instance was registered; surface the factory's actionable error.
      throw new Error(`Failed to spawn character '${definitionId}': ${String((err as Error)?.message ?? err)}`);
    }
    const instance: CharacterInstance = {
      instanceId,
      definitionId,
      actor,
      runtime: null as unknown as BehaviorRuntime, // assigned below (runtime needs the instance for exit)
      spawnContext: { ...ctx },
      lifecycle: 'CREATED',
      error: null,
    };
    const runtime = new BehaviorRuntime(entry.behaviorProfile, actor, {
      onExitRequest: () => {
        if (instance.lifecycle === 'ACTIVE') {
          instance.lifecycle = 'EXITING';
          this.pendingRemoval.add(instanceId);
        }
      },
    });
    (instance as { runtime: BehaviorRuntime }).runtime = runtime;
    this.instances.set(instanceId, instance);
    instance.lifecycle = 'INITIALIZING';
    try {
      const scale = this.displayScale();
      actor.root.scale.set(scale);
      let spawnX = ctx.x;
      if (ctx.maxRightX !== undefined && Number.isFinite(ctx.maxRightX) && actor.getVisualWidth) {
        spawnX = Math.min(spawnX, ctx.maxRightX - (actor.getVisualWidth() * scale) / 2);
      }
      actor.setPosition(spawnX, ctx.y);
      actor.setVisible(false); // HIDDEN initial state hides it; FSM entry actions reveal it
      this.host.addChild(actor.root);
      runtime.start();
      runtime.sendEvent('spawn');
      runtime.update(0); // process the spawn transition deterministically
    } catch (err) {
      // Initialisation failed: clean up everything, leave no broken instance.
      await this.destroyInstance(instance, `initialisation failed: ${String((err as Error)?.message ?? err)}`);
      throw new Error(`Failed to spawn character '${definitionId}': ${String((err as Error)?.message ?? err)}`);
    }
    instance.lifecycle = 'ACTIVE';
    this.emitLifecycle({
      type: 'spawned',
      instanceId,
      definitionId,
      audioProfile: definition.audioProfile ?? null,
    });
    return instanceId;
  }

  /** Per-frame update (shared delta time). Drains pending removals first. */
  update(dt: number): void {
    if (this.destroyed) return;
    // Keep actors at the live display scale so a viewport resize rescales
    // characters together with the rider (uniform scale, feet anchor fixed).
    const scale = this.displayScale();
    for (const instance of this.instances.values()) {
      if (instance.actor.root.scale.x !== scale) instance.actor.root.scale.set(scale);
    }
    this.drainPendingRemovals();
    for (const instance of [...this.instances.values()]) {
      if (instance.lifecycle !== 'ACTIVE') continue;
      try {
        instance.runtime.update(dt);
        instance.actor.update(dt);
      } catch (err) {
        instance.error = String((err as Error)?.message ?? err);
        void this.destroyInstance(instance, instance.error);
        continue;
      }
      // The runtime may have requested exit during this tick.
      if (instance.lifecycle !== 'ACTIVE') this.pendingRemoval.add(instance.instanceId);
    }
    this.drainPendingRemovals();
  }

  /** Send an external event to one instance (e.g. 'spawn', 'despawn'). Returns false for unknown instances. */
  sendEvent(instanceId: string, eventName: string): boolean {
    const instance = this.instances.get(instanceId);
    if (!instance || instance.lifecycle !== 'ACTIVE') return false;
    instance.runtime.sendEvent(eventName);
    return true;
  }

  /** Read-only diagnostics for one instance (or undefined). */
  getDiagnostics(instanceId: string): ActiveCharacterView | undefined {
    const instance = this.instances.get(instanceId);
    if (!instance) return undefined;
    return this.viewOf(instance);
  }

  /** Read-only views of all live instances. */
  getActiveCharacters(): readonly ActiveCharacterView[] {
    return Object.freeze([...this.instances.values()].map((i) => this.viewOf(i)));
  }

  /** Remove one instance (dispose runtime + actor, remove from host). Returns false for unknown instances. */
  async remove(instanceId: string): Promise<boolean> {
    const instance = this.instances.get(instanceId);
    if (!instance) return false;
    await this.destroyInstance(instance, null);
    return true;
  }

  /** Remove all instances. Idempotent. */
  async removeAll(): Promise<void> {
    for (const instance of [...this.instances.values()]) {
      await this.destroyInstance(instance, null);
    }
    this.pendingRemoval.clear();
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    await this.removeAll();
    this.lifecycleListeners.clear();
  }

  private viewOf(instance: CharacterInstance): ActiveCharacterView {
    const diag = instance.runtime.diagnostics;
    return Object.freeze({
      instanceId: instance.instanceId,
      definitionId: instance.definitionId,
      lifecycle: instance.lifecycle,
      state: diag.currentState,
      stateElapsedSec: diag.stateElapsedSec,
      position: instance.actor.getPosition(),
      visible: instance.actor.root.visible,
      error: instance.error ?? diag.error,
    });
  }

  private drainPendingRemovals(): void {
    if (this.pendingRemoval.size === 0) return;
    const ids = [...this.pendingRemoval];
    this.pendingRemoval.clear();
    for (const id of ids) {
      const instance = this.instances.get(id);
      if (instance) void this.destroyInstance(instance, null);
    }
  }

  private async destroyInstance(instance: CharacterInstance, error: string | null): Promise<void> {
    if (instance.lifecycle === 'DESTROYED') return;
    instance.lifecycle = 'DESTROYED';
    if (error) instance.error = error;
    this.instances.delete(instance.instanceId);
    this.pendingRemoval.delete(instance.instanceId);
    this.emitLifecycle({
      type: 'removed',
      instanceId: instance.instanceId,
      definitionId: instance.definitionId,
      audioProfile: this.registry.get(instance.definitionId).definition.audioProfile ?? null,
    });
    try {
      instance.runtime.dispose();
    } catch {
      // Best effort during teardown.
    }
    try {
      this.host.removeChild(instance.actor.root);
    } catch {
      // Already removed (e.g. scene clear); not an error.
    }
    try {
      instance.actor.destroy();
    } catch {
      // Best effort during teardown.
    }
    try {
      await this.factory.release(this.registry.get(instance.definitionId).definition);
    } catch {
      // Registry lookup cannot fail here (definition existed at spawn), but
      // teardown must never throw.
    }
  }
}
