// Adaptive difficulty tests (Phase 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveDifficulty } from '../encounter/AdaptiveDifficulty';
import { capsForLevel } from '../encounter/ThreatManager';
import { makeSnapshot } from './encounter-test-helpers';

function feed(diff: AdaptiveDifficulty, seconds: number, power: number, cadence: number, extra: Partial<Parameters<AdaptiveDifficulty['sample']>[0]> = {}): void {
  for (let i = 0; i < seconds; i++) diff.sample(makeSnapshot({ power, cadence, ...extra }), 1);
}

test('difficulty: starts at D2; caps table is as specified', () => {
  const diff = new AdaptiveDifficulty();
  assert.equal(diff.currentLevel, 2);
  assert.equal(diff.isDegraded, false);
  assert.deepEqual(capsForLevel(1), { maxBaseIntensity: 2, maxActiveCharacters: 1, minGapSec: 25 });
  assert.deepEqual(capsForLevel(2), { maxBaseIntensity: 3, maxActiveCharacters: 2, minGapSec: 20 });
  assert.deepEqual(capsForLevel(5), { maxBaseIntensity: 5, maxActiveCharacters: 2, minGapSec: 12 });
});

test('difficulty: sustained strong riding steps up once per 30 s, never more', () => {
  const diff = new AdaptiveDifficulty();
  feed(diff, 29, 140, 80); // ratio 1.167, cadence 80 — not yet 30 samples
  assert.equal(diff.currentLevel, 2);
  feed(diff, 1, 140, 80); // 30th sample: step up
  assert.equal(diff.currentLevel, 3);
  feed(diff, 29, 140, 80); // still inside the 30 s rate limit
  assert.equal(diff.currentLevel, 3);
  feed(diff, 5, 140, 80); // past the rate limit: one more step
  assert.equal(diff.currentLevel, 4);
});

test('difficulty: sustained low power steps down (a drop never punishes the player)', () => {
  const diff = new AdaptiveDifficulty();
  feed(diff, 31, 140, 80);
  assert.equal(diff.currentLevel, 3);
  feed(diff, 21, 60, 60); // ratio 0.5 for 21 s
  assert.equal(diff.currentLevel, 2);
  // Stepping down only reduces content caps; level never drops below D1.
  feed(diff, 60, 60, 60);
  assert.ok(diff.currentLevel >= 1);
});

test('difficulty: stale data forces the D2 fallback and suspends step-ups', () => {
  const diff = new AdaptiveDifficulty();
  feed(diff, 31, 140, 80);
  assert.equal(diff.currentLevel, 3);
  // Stale BLE sample: immediate fallback to D2, degraded flag set.
  feed(diff, 2, 250, 90, { isStale: true, source: 'ble', isSimulated: false });
  assert.equal(diff.currentLevel, 2);
  assert.equal(diff.isDegraded, true);
  // Strong-but-stale data must NOT step the level back up.
  feed(diff, 40, 250, 90, { isStale: true, source: 'ble', isSimulated: false });
  assert.equal(diff.currentLevel, 2);
  // Fresh data for < 10 s: still degraded.
  feed(diff, 5, 140, 80);
  assert.equal(diff.isDegraded, true);
  // Fresh data for a full 10 s span (11 samples): degraded clears; strong
  // riding can step up again.
  feed(diff, 6, 140, 80);
  assert.equal(diff.isDegraded, false);
});

test('difficulty: missing heart rate is not degraded and does not block step-up', () => {
  const diff = new AdaptiveDifficulty();
  feed(diff, 31, 140, 80, { heartRate: null });
  assert.equal(diff.isDegraded, false);
  assert.equal(diff.currentLevel, 3);
});

test('difficulty: low cadence blocks step-up even at high power', () => {
  const diff = new AdaptiveDifficulty();
  feed(diff, 40, 160, 50); // ratio 1.33 but cadence 50 < 75
  assert.equal(diff.currentLevel, 2);
});

test('difficulty: encounter history is bounded and gates step-ups', () => {
  const diff = new AdaptiveDifficulty();
  for (let i = 0; i < 20; i++) diff.recordEncounterOutcome(`enc-${i}`, 'completed');
  assert.equal(diff.historyLength, 16, 'history ring must stay bounded at 16');
  assert.equal(diff.recentEncounterCount(300), 16);
  // 4+ recent encounters block step-up even with strong riding.
  feed(diff, 40, 140, 80);
  assert.equal(diff.currentLevel, 2);
});

test('difficulty: invalid dt is ignored, debug hook places the level', () => {
  const diff = new AdaptiveDifficulty();
  diff.sample(makeSnapshot({ power: 140, cadence: 80 }), NaN);
  diff.sample(makeSnapshot({ power: 140, cadence: 80 }), -1);
  assert.equal(diff.currentLevel, 2);
  diff.debugSetLevel(5);
  assert.equal(diff.currentLevel, 5);
  assert.equal(diff.caps.maxBaseIntensity, 5);
  diff.reset();
  assert.equal(diff.currentLevel, 2);
  assert.equal(diff.historyLength, 0);
});
