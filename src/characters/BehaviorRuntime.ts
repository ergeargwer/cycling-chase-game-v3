// BehaviorRuntime — deterministic FSM runtime for one character instance (Phase 2).
// Pure TypeScript: no Pixi, no DOM, no timers, no randomness. All time comes
// from the shared frame delta passed to update(). Identical inputs (same dt
// sequence + same events) produce identical state traces.
import { createAction, type RunningAction } from './ActionRegistry';
import type { ChaserActor } from './CharacterActor';
import type { BehaviorCondition, BehaviorProfile, BehaviorTransition } from './behavior-profile';

export interface BehaviorDiagnostics {
  readonly characterId: string;
  readonly currentState: string;
  readonly stateElapsedSec: number;
  readonly activeActionIds: readonly string[];
  readonly lastTransition: { from: string; to: string; reason: string } | null;
  readonly error: string | null;
}

export interface BehaviorRuntimeHooks {
  /** Called when an `exit` action runs (manager removes the instance). */
  onExitRequest: () => void;
}

interface PendingEvent {
  name: string;
}

export class BehaviorRuntime {
  readonly characterId: string;
  private readonly profile: BehaviorProfile;
  private readonly actor: ChaserActor;
  private readonly hooks: BehaviorRuntimeHooks;
  private currentState = '';
  private stateElapsedSec = 0;
  private stateDistancePx = 0;
  private lastPosition: { x: number; y: number } | null = null;
  private activeActions: RunningAction[] = [];
  private completedActionIds = new Set<string>();
  private pendingEvents: PendingEvent[] = [];
  private lastTransition: { from: string; to: string; reason: string } | null = null;
  private started = false;
  private disposed = false;
  private error: string | null = null;

  constructor(profile: BehaviorProfile, actor: ChaserActor, hooks: BehaviorRuntimeHooks) {
    this.profile = profile;
    this.actor = actor;
    this.hooks = hooks;
    this.characterId = profile.id;
  }

  get diagnostics(): BehaviorDiagnostics {
    return {
      characterId: this.characterId,
      currentState: this.currentState,
      stateElapsedSec: this.stateElapsedSec,
      activeActionIds: this.activeActions.map((a) => a.id).filter((id): id is string => id !== null),
      lastTransition: this.lastTransition,
      error: this.error,
    };
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Enter the initial state and run its entry actions once. */
  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.enterState(this.profile.initialState, 'start');
  }

  /** Queue an external event; evaluated on the next update tick. */
  sendEvent(name: string): void {
    if (this.disposed || !this.started) return;
    this.pendingEvents.push({ name });
  }

  update(dt: number): void {
    if (this.disposed || !this.started) return;
    if (!(dt >= 0) || !Number.isFinite(dt)) {
      this.error = `invalid delta time: ${String(dt)}`;
      return;
    }
    this.stateElapsedSec += dt;
    // Track distance travelled in this state from actor movement.
    const pos = this.actor.getPosition();
    if (this.lastPosition) {
      this.stateDistancePx += Math.abs(pos.x - this.lastPosition.x) + Math.abs(pos.y - this.lastPosition.y);
    }
    this.lastPosition = { ...pos };
    // Advance active actions; drop completed ones (ids recorded for conditions).
    const stillActive: RunningAction[] = [];
    for (const action of this.activeActions) {
      let done = false;
      try {
        done = action.update(dt, this.actionContext());
      } catch (err) {
        this.error = `action '${action.type}' failed in state '${this.currentState}': ${String((err as Error)?.message ?? err)}`;
        done = true;
      }
      if (done) {
        if (action.id !== null) this.completedActionIds.add(action.id);
      } else {
        stillActive.push(action);
      }
    }
    this.activeActions = stillActive;
    // Timeout (state-level rule) takes precedence over table transitions.
    const state = this.currentStateDef();
    if (state?.timeoutSec !== undefined && state.timeoutTo !== undefined && this.stateElapsedSec >= state.timeoutSec) {
      this.transitionTo(state.timeoutTo, 'timeout');
      return;
    }
    // At most one transition per tick.
    const transition = this.pickTransition();
    if (transition) {
      this.transitionTo(transition.to, `condition:${transition.condition.type}`);
    }
  }

  /** Re-enter the initial state, cancelling all running actions. */
  reset(): void {
    if (this.disposed) return;
    this.cancelActiveActions();
    this.pendingEvents = [];
    this.lastTransition = { from: this.currentState, to: this.profile.initialState, reason: 'reset' };
    this.enterState(this.profile.initialState, 'reset');
  }

  /** Cancel all running actions and stop the runtime. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelActiveActions();
    this.pendingEvents = [];
  }

  private actionContext() {
    return {
      actor: this.actor,
      startPosition: this.lastPosition ?? this.actor.getPosition(),
      requestExit: () => {
        this.hooks.onExitRequest();
      },
    };
  }

  private currentStateDef() {
    return this.profile.states.find((s) => s.id === this.currentState);
  }

  private enterState(stateId: string, reason: string): void {
    const def = this.profile.states.find((s) => s.id === stateId);
    if (!def) {
      this.error = `unknown state '${stateId}' (reason: ${reason})`;
      return;
    }
    this.currentState = stateId;
    this.stateElapsedSec = 0;
    this.stateDistancePx = 0;
    this.completedActionIds = new Set<string>();
    this.lastPosition = { ...this.actor.getPosition() };
    // Entry actions + update actions start on entry; one-shot actions complete
    // immediately and are recorded; ongoing ones stay in activeActions.
    const toStart = [...(def.entryActions ?? []), ...(def.updateActions ?? [])];
    for (const actionDef of toStart) {
      let action: RunningAction;
      try {
        action = createAction(actionDef);
      } catch (err) {
        this.error = `cannot create action '${String((actionDef as { type?: unknown }).type)}' in state '${stateId}': ${String((err as Error)?.message ?? err)}`;
        continue;
      }
      try {
        action.start(this.actionContext());
      } catch (err) {
        this.error = `action '${action.type}' failed to start in state '${stateId}': ${String((err as Error)?.message ?? err)}`;
        continue;
      }
      // One-shot actions report completion on their first update call.
      let done = false;
      try {
        done = action.update(0, this.actionContext());
      } catch (err) {
        this.error = `action '${action.type}' failed in state '${stateId}': ${String((err as Error)?.message ?? err)}`;
        done = true;
      }
      if (done) {
        if (action.id !== null) this.completedActionIds.add(action.id);
      } else {
        this.activeActions.push(action);
      }
    }
  }

  private cancelActiveActions(): void {
    for (const action of this.activeActions) {
      try {
        action.cancel(this.actionContext());
      } catch {
        // Cancellation is best-effort; the runtime is being torn down.
      }
    }
    this.activeActions = [];
  }

  private pickTransition(): BehaviorTransition | null {
    const candidates = this.profile.transitions
      .map((t, index) => ({ t, index }))
      .filter(({ t }) => t.from === this.currentState)
      .sort((a, b) => {
        const pa = a.t.priority ?? 0;
        const pb = b.t.priority ?? 0;
        if (pb !== pa) return pb - pa; // higher priority first
        return a.index - b.index; // stable declaration-order tie-break
      });
    for (const { t } of candidates) {
      if (t.guard && !this.conditionHolds(t.guard)) continue;
      if (this.conditionHolds(t.condition)) return t;
    }
    return null;
  }

  private conditionHolds(condition: BehaviorCondition): boolean {
    switch (condition.type) {
      case 'always':
        return true;
      case 'event': {
        const idx = this.pendingEvents.findIndex((e) => e.name === condition.params.name);
        if (idx === -1) return false;
        this.pendingEvents.splice(idx, 1); // consume on match
        return true;
      }
      case 'timerElapsed':
        return this.stateElapsedSec >= condition.params.seconds;
      case 'actionCompleted':
        return this.completedActionIds.has(condition.params.actionId);
      case 'distanceReached':
        return this.stateDistancePx >= condition.params.distancePx;
      default:
        return false;
    }
  }

  private transitionTo(to: string, reason: string): void {
    const from = this.currentState;
    const fromDef = this.currentStateDef();
    // Run exit actions of the old state (one-shot; best effort).
    for (const actionDef of fromDef?.exitActions ?? []) {
      try {
        const action = createAction(actionDef);
        action.start(this.actionContext());
        action.update(0, this.actionContext());
      } catch (err) {
        this.error = `exit action failed leaving state '${from}': ${String((err as Error)?.message ?? err)}`;
      }
    }
    this.cancelActiveActions();
    this.pendingEvents = []; // stale events must not leak into the next state
    this.lastTransition = { from, to, reason };
    this.enterState(to, reason);
  }
}
