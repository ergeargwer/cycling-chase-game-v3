// Behavior runtime tests (Phase 2) — pure TS, fake actor, no Pixi needed
// beyond a headless PIXI.Container for the actor root.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { BehaviorRuntime } from '../characters/BehaviorRuntime';
import type { ChaserActor } from '../characters/CharacterActor';
import type { BehaviorProfile } from '../characters/behavior-profile';

class FakeActor implements ChaserActor {
  readonly characterId = 'fake';
  readonly root = new PIXI.Container();
  visibleCalls: boolean[] = [];
  animations: string[] = [];
  positions: { x: number; y: number }[] = [];
  updateCalls = 0;
  destroyed = false;
  private pos = { x: 0, y: 0 };
  private animation = '';

  update(): void {
    this.updateCalls += 1;
  }
  setPosition(x: number, y: number): void {
    this.pos = { x, y };
    this.positions.push({ x, y });
  }
  getPosition(): { x: number; y: number } {
    return { ...this.pos };
  }
  setVisible(v: boolean): void {
    this.visibleCalls.push(v);
    this.root.visible = v;
  }
  playAnimation(name: string): void {
    if (name === 'explode') throw new Error(`unknown animation 'explode'`);
    this.animation = name;
    this.animations.push(name);
  }
  getCurrentAnimation(): string {
    return this.animation;
  }
  getVisualHeight(): number {
    return 100;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

function profile(overrides: Partial<BehaviorProfile> = {}): BehaviorProfile {
  return {
    id: 'fake',
    version: 1,
    initialState: 'HIDDEN',
    states: [
      { id: 'HIDDEN', entryActions: [{ type: 'setVisibility', params: { visible: false } }] },
      {
        id: 'ENTERING',
        entryActions: [{ type: 'setVisibility', params: { visible: true } }],
        updateActions: [{ id: 'enter-move', type: 'move', params: { speedPxPerSec: 100, direction: 'left', durationSec: 1 } }],
      },
      { id: 'DONE', entryActions: [{ type: 'exit', params: {} }] },
    ],
    transitions: [
      { from: 'HIDDEN', to: 'ENTERING', condition: { type: 'event', params: { name: 'spawn' } }, priority: 10 },
      { from: 'ENTERING', to: 'DONE', condition: { type: 'actionCompleted', params: { actionId: 'enter-move' } }, priority: 10 },
    ],
    ...overrides,
  };
}

function makeRuntime(p: BehaviorProfile, actor = new FakeActor()) {
  let exitRequested = false;
  const runtime = new BehaviorRuntime(p, actor, { onExitRequest: () => { exitRequested = true; } });
  return { runtime, actor, get exitRequested() { return exitRequested; } };
}

test('runtime: starts in initial state and runs entry actions exactly once', () => {
  const { runtime, actor } = makeRuntime(profile());
  runtime.start();
  assert.equal(runtime.diagnostics.currentState, 'HIDDEN');
  assert.deepEqual(actor.visibleCalls, [false]);
  runtime.update(0.5);
  runtime.update(0.5);
  assert.deepEqual(actor.visibleCalls, [false], 'entry actions must not re-run per tick');
});

test('runtime: external event triggers transition; entry actions of new state run once', () => {
  const { runtime, actor } = makeRuntime(profile());
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'ENTERING');
  assert.deepEqual(actor.visibleCalls, [false, true]);
  assert.deepEqual(runtime.diagnostics.lastTransition, { from: 'HIDDEN', to: 'ENTERING', reason: 'condition:event' });
});

test('runtime: action completion drives the next transition; exit action fires onExitRequest', () => {
  const t = makeRuntime(profile());
  t.runtime.start();
  t.runtime.sendEvent('spawn');
  t.runtime.update(0.1); // ENTERING
  t.runtime.update(0.5);
  assert.equal(t.runtime.diagnostics.currentState, 'ENTERING');
  t.runtime.update(0.5); // enter-move completes at 1.0s -> DONE
  assert.equal(t.runtime.diagnostics.currentState, 'DONE');
  assert.equal(t.exitRequested, true);
});

test('runtime: timerElapsed condition transitions after the timeout', () => {
  const p = profile({
    states: [
      { id: 'HIDDEN' },
      { id: 'WAITING', timeoutSec: 2, timeoutTo: 'DONE' },
      { id: 'DONE' },
    ],
    transitions: [{ from: 'HIDDEN', to: 'WAITING', condition: { type: 'event', params: { name: 'spawn' } } }],
  });
  const { runtime } = makeRuntime(p);
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'WAITING');
  runtime.update(1.9);
  assert.equal(runtime.diagnostics.currentState, 'WAITING');
  runtime.update(0.2);
  assert.equal(runtime.diagnostics.currentState, 'DONE');
  assert.equal(runtime.diagnostics.lastTransition?.reason, 'timeout');
});

test('runtime: higher priority transition wins; equal priority keeps declaration order', () => {
  const p = profile({
    states: [{ id: 'HIDDEN' }, { id: 'A' }, { id: 'B' }],
    transitions: [
      { from: 'HIDDEN', to: 'A', condition: { type: 'always', params: {} }, priority: 1 },
      { from: 'HIDDEN', to: 'B', condition: { type: 'always', params: {} }, priority: 5 },
    ],
  });
  const { runtime } = makeRuntime(p);
  runtime.start();
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'B', 'higher priority must win');
  const p2 = profile({
    states: [{ id: 'HIDDEN' }, { id: 'A' }, { id: 'B' }],
    transitions: [
      { from: 'HIDDEN', to: 'A', condition: { type: 'always', params: {} }, priority: 3 },
      { from: 'HIDDEN', to: 'B', condition: { type: 'always', params: {} }, priority: 3 },
    ],
  });
  const r2 = makeRuntime(p2);
  r2.runtime.start();
  r2.runtime.update(0.1);
  assert.equal(r2.runtime.diagnostics.currentState, 'A', 'tie must keep declaration order');
});

test('runtime: at most one transition per tick', () => {
  const p = profile({
    states: [{ id: 'HIDDEN' }, { id: 'A' }, { id: 'B' }],
    transitions: [
      { from: 'HIDDEN', to: 'A', condition: { type: 'always', params: {} } },
      { from: 'A', to: 'B', condition: { type: 'always', params: {} } },
    ],
  });
  const { runtime } = makeRuntime(p);
  runtime.start();
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'A', 'second hop must wait for the next tick');
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'B');
});

test('runtime: move advances linearly from its start position (no compounding)', () => {
  const p = profile({
    states: [
      { id: 'HIDDEN' },
      { id: 'MOVING', updateActions: [{ id: 'm', type: 'move', params: { speedPxPerSec: 100, direction: 'left', durationSec: 1 } }] },
      { id: 'DONE' },
    ],
    transitions: [
      { from: 'HIDDEN', to: 'MOVING', condition: { type: 'event', params: { name: 'spawn' } } },
      { from: 'MOVING', to: 'DONE', condition: { type: 'actionCompleted', params: { actionId: 'm' } } },
    ],
  });
  const { runtime, actor } = makeRuntime(p);
  actor.setPosition(500, 300);
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1); // -> MOVING
  for (let i = 0; i < 11; i++) runtime.update(0.1); // 1.1s of movement (0.1 added 10x is 0.9999… < 1 in floats, so completion lands on the 11th tick)
  assert.equal(runtime.diagnostics.currentState, 'DONE');
  assert.ok(Math.abs(actor.getPosition().x - 400) < 0.001, `expected x=400, got ${actor.getPosition().x}`);
  assert.equal(actor.getPosition().y, 300);
});

test('runtime: distanceReached condition fires after movement', () => {
  const p = profile({
    states: [
      { id: 'HIDDEN' },
      { id: 'MOVING', updateActions: [{ id: 'm', type: 'move', params: { speedPxPerSec: 100, direction: 'left', durationSec: 5 } }] },
      { id: 'DONE' },
    ],
    transitions: [
      { from: 'HIDDEN', to: 'MOVING', condition: { type: 'event', params: { name: 'spawn' } } },
      { from: 'MOVING', to: 'DONE', condition: { type: 'distanceReached', params: { distancePx: 90 } } },
    ],
  });
  const { runtime } = makeRuntime(p);
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1);
  runtime.update(1.0); // moved 100px
  assert.equal(runtime.diagnostics.currentState, 'MOVING');
  runtime.update(1.0); // moved 200px total
  assert.equal(runtime.diagnostics.currentState, 'DONE');
});

test('runtime: unfinished actions are cancelled on transition (position stops advancing)', () => {
  const p = profile({
    states: [
      { id: 'HIDDEN' },
      { id: 'MOVING', updateActions: [{ id: 'm', type: 'move', params: { speedPxPerSec: 100, direction: 'left' } }] },
      { id: 'DONE' },
    ],
    transitions: [
      { from: 'HIDDEN', to: 'MOVING', condition: { type: 'event', params: { name: 'spawn' } } },
      { from: 'MOVING', to: 'DONE', condition: { type: 'timerElapsed', params: { seconds: 1 } } },
    ],
  });
  const { runtime, actor } = makeRuntime(p);
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1);
  runtime.update(0.5);
  const posBefore = actor.getPosition().x;
  assert.ok(posBefore < 0, 'move should have advanced left');
  runtime.update(0.6); // timer fires -> DONE, move cancelled
  assert.equal(runtime.diagnostics.currentState, 'DONE');
  const posAfterTransition = actor.getPosition().x;
  runtime.update(1.0);
  assert.equal(actor.getPosition().x, posAfterTransition, 'cancelled move must not keep advancing');
});

test('runtime: events for other states do not leak across state changes', () => {
  const p = profile();
  const { runtime } = makeRuntime(p);
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.sendEvent('spawn'); // second spawn must not re-trigger later
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'ENTERING');
  runtime.update(1.1); // -> DONE
  assert.equal(runtime.diagnostics.currentState, 'DONE');
});

test('runtime: reset re-enters the initial state; dispose stops all updates', () => {
  const { runtime, actor } = makeRuntime(profile());
  runtime.start();
  runtime.sendEvent('spawn');
  runtime.update(0.1);
  assert.equal(runtime.diagnostics.currentState, 'ENTERING');
  runtime.reset();
  assert.equal(runtime.diagnostics.currentState, 'HIDDEN');
  assert.deepEqual(actor.visibleCalls.slice(-1), [false]);
  runtime.dispose();
  runtime.update(1);
  runtime.sendEvent('spawn');
  runtime.update(1);
  assert.equal(runtime.diagnostics.currentState, 'HIDDEN');
  assert.equal(runtime.isDisposed, true);
  runtime.dispose(); // idempotent
});

test('runtime: invalid delta time is recorded, not thrown', () => {
  const { runtime } = makeRuntime(profile());
  runtime.start();
  runtime.update(Number.NaN);
  assert.ok(runtime.diagnostics.error?.includes('invalid delta time'));
});

test('runtime: failing action is recorded in diagnostics, runtime keeps going', () => {
  const p = profile({
    states: [
      { id: 'HIDDEN', entryActions: [{ type: 'playAnimation', params: { name: 'explode' } }] },
    ],
    transitions: [],
  });
  const { runtime } = makeRuntime(p);
  runtime.start();
  assert.ok(runtime.diagnostics.error?.includes('explode'), JSON.stringify(runtime.diagnostics));
  assert.equal(runtime.diagnostics.currentState, 'HIDDEN');
});

test('runtime: deterministic — identical inputs give identical traces', () => {
  const run = () => {
    const { runtime } = makeRuntime(profile());
    const trace: string[] = [];
    runtime.start();
    runtime.sendEvent('spawn');
    for (let i = 0; i < 20; i++) {
      runtime.update(0.1);
      trace.push(runtime.diagnostics.currentState);
    }
    return trace;
  };
  assert.deepEqual(run(), run());
});
