// Fitness unit tests: simulator determinism/validity, adapter stale handling
// and BLE-disconnect fallback. No real BLE trainer, browser or GPU needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FitnessSimulator } from '../fitness/FitnessSimulator';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import { EventBus } from '../core/EventBus';
import { STALE_AFTER_MS } from '../fitness/FitnessState';

test('FitnessSimulator: deterministic mode is repeatable with the same seed', () => {
  const a = new FitnessSimulator({ mode: 'deterministic', seed: 42 });
  const b = new FitnessSimulator({ mode: 'deterministic', seed: 42 });
  const seqA = Array.from({ length: 30 }, () => a.next(120));
  const seqB = Array.from({ length: 30 }, () => b.next(120));
  assert.deepEqual(seqA, seqB);
});

test('FitnessSimulator: different seeds diverge; samples are always valid', () => {
  const a = new FitnessSimulator({ mode: 'deterministic', seed: 1 });
  const b = new FitnessSimulator({ mode: 'deterministic', seed: 2 });
  const seqA = Array.from({ length: 10 }, () => a.next(120));
  const seqB = Array.from({ length: 10 }, () => b.next(120));
  assert.notDeepEqual(seqA, seqB);
  for (const s of seqA) {
    assert.ok(s.power >= 66 && s.power <= 162, `power ${s.power} out of 0.55–1.35x of 120`);
    assert.ok(s.cadence >= 40 && s.cadence <= 130);
    assert.ok(s.heartRate > 0);
  }
});

test('FitnessDataAdapter: sim snapshot is valid and deterministic in test mode', () => {
  const bus = new EventBus();
  const adapter = new FitnessDataAdapter(bus, { simMode: 'deterministic', simSeed: 7, targetPower: 120 });
  const s = adapter.snapshot();
  assert.equal(s.isSimulated, true);
  assert.equal(s.source, 'sim');
  assert.equal(s.isStale, false);
  assert.ok(s.power > 0 && s.cadence > 0);
  assert.ok(s.heartRate !== null);
  assert.ok(s.speedKmh > 0);
  adapter.destroy();
});

test('FitnessDataAdapter: missing HR is reported as null, never invented', () => {
  const bus = new EventBus();
  let now = 1_000_000;
  const adapter = new FitnessDataAdapter(bus, { now: () => now, targetPower: 120 });
  adapter.injectBleSample(180, 88, null);
  const s = adapter.snapshot();
  assert.equal(s.source, 'ble');
  assert.equal(s.heartRate, null);
  assert.equal(s.power, 180);
  assert.equal(s.cadence, 88);
  adapter.destroy();
});

test('FitnessDataAdapter: stale BLE data is detected and falls back to sim', () => {
  const bus = new EventBus();
  const events: string[] = [];
  bus.on('fitness:stale', () => events.push('stale'));
  bus.on('fitness:source-changed', (p) => events.push(`source:${p.source}:stale=${p.stale}`));
  let now = 1_000_000;
  const adapter = new FitnessDataAdapter(bus, { now: () => now, targetPower: 120 });
  adapter.injectBleSample(250, 95, 140);
  assert.equal(adapter.snapshot().source, 'ble');
  now += STALE_AFTER_MS + 100; // 3.1 s without a BLE sample
  adapter.update(0.016);
  const s = adapter.snapshot();
  assert.equal(s.source, 'sim');
  assert.equal(s.isSimulated, true);
  assert.ok(events.includes('stale'), `expected stale event, got ${events}`);
  // Fallback power comes from the simulator, not the stale 250 W BLE value.
  assert.ok(s.power < 250 || s.power <= 162, `fallback power ${s.power} must not be the stale 250 W`);
  adapter.destroy();
});

test('FitnessDataAdapter: BLE disconnect falls back to sim immediately', () => {
  const bus = new EventBus();
  const adapter = new FitnessDataAdapter(bus, { targetPower: 120 });
  adapter.injectBleSample(200, 90, 130);
  assert.equal(adapter.snapshot().source, 'ble');
  adapter.injectBleDisconnect();
  const s = adapter.snapshot();
  assert.equal(s.source, 'sim');
  assert.equal(s.isSimulated, true);
  adapter.destroy();
});
