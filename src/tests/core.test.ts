// Core unit tests: GameLoop, GameState, EventBus.
// Run with: npm test   (node --test, no browser/GPU needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { GameLoop, MAX_DELTA_SEC } from '../core/GameLoop';
import { GameState, findPlan, formatTime, speedFromPower, PLANS } from '../core/GameState';
import { EventBus } from '../core/EventBus';

test('GameLoop: first step establishes clock, second step delivers clamped dt', () => {
  const loop = new GameLoop();
  const dts: number[] = [];
  loop.addHandler((dt) => dts.push(dt));
  loop.step(1000);
  assert.equal(dts.length, 0);
  loop.step(1016);
  assert.equal(dts.length, 1);
  assert.ok(Math.abs(dts[0] - 0.016) < 1e-9);
});

test('GameLoop: large delta after inactivity is clamped to MAX_DELTA_SEC', () => {
  const loop = new GameLoop();
  const dts: number[] = [];
  loop.addHandler((dt) => dts.push(dt));
  loop.step(0);
  loop.step(5000); // 5 s gap (tab inactive)
  assert.equal(dts.length, 1);
  assert.equal(dts[0], MAX_DELTA_SEC);
});

test('GameLoop: pause stops ticks, resume re-bases without a jump', () => {
  const loop = new GameLoop();
  const dts: number[] = [];
  loop.addHandler((dt) => dts.push(dt));
  loop.step(0);
  loop.step(16);
  loop.pause();
  loop.step(100000); // while paused: nothing
  assert.equal(dts.length, 1);
  loop.resume();
  loop.step(100016); // first frame after resume only re-bases
  loop.step(100032);
  assert.equal(dts.length, 2);
  assert.ok(Math.abs(dts[1] - 0.016) < 1e-9);
});

test('GameLoop: duplicate start does not create a second loop (handler count stays 1)', () => {
  const loop = new GameLoop();
  const off = loop.addHandler(() => {});
  assert.equal(loop.handlerCount, 1);
  off();
  assert.equal(loop.handlerCount, 0);
  loop.destroy();
  assert.equal(loop.handlerCount, 0);
  assert.equal(loop.isRunning, false);
});

test('GameState: plans exist, free ride is the default fallback', () => {
  assert.equal(PLANS.length, 6);
  assert.equal(findPlan('free').id, 'free');
  assert.equal(findPlan('no-such-plan').id, 'warmup30');
  assert.equal(formatTime(65), '01:05');
  assert.equal(formatTime(0), '00:00');
});

test('GameState: start resets session, tickSecond advances target power', () => {
  const s = new GameState();
  s.selectPlan(findPlan('warmup30'));
  s.start();
  assert.equal(s.targetPower, 80);
  assert.equal(s.isRunning, true);
  for (let i = 0; i < 5 * 60; i++) s.tickSecond();
  assert.equal(s.currentSegment.watts, 110);
  assert.equal(s.totalElapsedSec, 300);
});

test('GameState: speed model matches v2 (120 W -> ~20.2 km/h, ~384 px/s)', () => {
  const { speedKmh, roadPxPerSec } = speedFromPower(120);
  assert.ok(Math.abs(speedKmh - 20.16) < 0.01);
  assert.ok(Math.abs(roadPxPerSec - 384) < 0.01);
  assert.equal(speedFromPower(0).speedKmh, 1.5 * 4.2); // floor at 1.5 units
  assert.equal(speedFromPower(-50).speedKmh, 1.5 * 4.2);
});

test('EventBus: emit reaches subscribers, unsubscribe stops delivery', () => {
  const bus = new EventBus();
  const seen: string[] = [];
  const off = bus.on('world:state-changed', (p) => seen.push(p.to));
  bus.emit('world:state-changed', { from: 'IDLE', to: 'RUNNING' });
  assert.deepEqual(seen, ['RUNNING']);
  assert.equal(bus.listenerCount('world:state-changed'), 1);
  off();
  bus.emit('world:state-changed', { from: 'RUNNING', to: 'PAUSED' });
  assert.deepEqual(seen, ['RUNNING']);
});
