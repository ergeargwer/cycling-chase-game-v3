// Action registry — the closed set of actions JSON may reference (Phase 2).
// Each action is a small deterministic state machine driven only by the
// shared frame delta time. No timers, no loops, no DOM, no randomness.
// JSON action identifiers map to these explicitly registered TS actions only.
import type { BehaviorAction } from './behavior-profile';
import type { ChaserActor } from './CharacterActor';

export interface ActionContext {
  readonly actor: ChaserActor;
  /** Position of the actor at the moment the action started. */
  readonly startPosition: { x: number; y: number };
  /** Request the owning instance to exit (via the `exit` action). */
  readonly requestExit: () => void;
}

/** A running action instance. `update` returns true when the action completed. */
export interface RunningAction {
  readonly id: string | null;
  readonly type: BehaviorAction['type'];
  start(ctx: ActionContext): void;
  update(dt: number, ctx: ActionContext): boolean;
  cancel(ctx: ActionContext): void;
}

export type ActionFactory = (action: BehaviorAction) => RunningAction;

const DIRECTION_VECTORS: Record<string, { x: number; y: number }> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

function oneShot(type: BehaviorAction['type'], id: string | null, apply: (ctx: ActionContext) => void): RunningAction {
  let done = false;
  return {
    id,
    type,
    start(ctx: ActionContext): void {
      apply(ctx);
      done = true;
    },
    update(): boolean {
      return done;
    },
    cancel(): void {
      done = true;
    },
  };
}

function timed(
  type: BehaviorAction['type'],
  id: string | null,
  durationSec: number,
  onTick: (elapsed: number, ctx: ActionContext, start: { x: number; y: number }) => void,
  onDone?: (ctx: ActionContext) => void,
): RunningAction {
  let elapsed = 0;
  let done = false;
  // The start position is captured ONCE at start(). Re-reading it per tick
  // would compound the movement (each tick would restart from the current
  // position and add the full elapsed distance again).
  let start: { x: number; y: number } | null = null;
  return {
    id,
    type,
    start(ctx: ActionContext): void {
      elapsed = 0;
      start = { ...ctx.startPosition };
      onTick(0, ctx, start);
    },
    update(dt: number, ctx: ActionContext): boolean {
      if (done) return true;
      if (!start) start = { ...ctx.startPosition };
      elapsed += dt;
      onTick(Math.min(elapsed, durationSec), ctx, start);
      if (elapsed >= durationSec) {
        done = true;
        onDone?.(ctx);
      }
      return done;
    },
    cancel(): void {
      done = true;
    },
  };
}

export const ACTION_FACTORIES: Readonly<Record<BehaviorAction['type'], ActionFactory>> = {
  setVisibility: (action) => {
    const a = action as Extract<BehaviorAction, { type: 'setVisibility' }>;
    return oneShot('setVisibility', action.id ?? null, (ctx) => ctx.actor.setVisible(a.params.visible));
  },
  setPosition: (action) => {
    const a = action as Extract<BehaviorAction, { type: 'setPosition' }>;
    return oneShot('setPosition', action.id ?? null, (ctx) => {
      const pos = ctx.actor.getPosition();
      ctx.actor.setPosition(a.params.x ?? pos.x, a.params.y ?? pos.y);
    });
  },
  move: (action) => {
    const a = action as Extract<BehaviorAction, { type: 'move' }>;
    const dir = DIRECTION_VECTORS[a.params.direction];
    const duration = a.params.durationSec;
    if (duration === undefined) {
      // Unbounded move: runs until the state exits (cancelled by the runtime).
      // Start position captured once at start() — see timed() above.
      let elapsed = 0;
      let start: { x: number; y: number } | null = null;
      return {
        id: action.id ?? null,
        type: 'move',
        start(ctx: ActionContext): void {
          elapsed = 0;
          start = { ...ctx.startPosition };
        },
        update(dt: number, ctx: ActionContext): boolean {
          if (!start) start = { ...ctx.startPosition };
          elapsed += dt;
          ctx.actor.setPosition(
            start.x + dir.x * a.params.speedPxPerSec * elapsed,
            start.y + dir.y * a.params.speedPxPerSec * elapsed,
          );
          return false;
        },
        cancel(): void {
          // Position stays where the move left it; nothing to clean up.
        },
      };
    }
    return timed('move', action.id ?? null, duration, (elapsed, ctx, start) => {
      ctx.actor.setPosition(
        start.x + dir.x * a.params.speedPxPerSec * elapsed,
        start.y + dir.y * a.params.speedPxPerSec * elapsed,
      );
    });
  },
  playAnimation: (action) => {
    const a = action as Extract<BehaviorAction, { type: 'playAnimation' }>;
    return oneShot('playAnimation', action.id ?? null, (ctx) => ctx.actor.playAnimation(a.params.name));
  },
  wait: (action) => {
    const a = action as Extract<BehaviorAction, { type: 'wait' }>;
    return timed('wait', action.id ?? null, a.params.durationSec, () => undefined);
  },
  exit: (action) =>
    oneShot('exit', action.id ?? null, (ctx) => ctx.requestExit()),
};

/** Look up the factory for an action type; throws for unknown types (fail loudly). */
export function createAction(action: BehaviorAction): RunningAction {
  const factory = ACTION_FACTORIES[action.type];
  if (!factory) throw new Error(`Unknown behavior action type '${String((action as { type?: unknown }).type)}' — not registered`);
  return factory(action);
}
