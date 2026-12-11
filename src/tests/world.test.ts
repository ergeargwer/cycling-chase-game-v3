// World unit tests: state machine, environment config validation,
// parallax math, safe play area, terrain model. No Pixi/GPU needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, type WorldState } from '../world/WorldState';
import { validateEnvironmentData, ENVIRONMENTS, getEnvironment, layerSpec } from '../world/EnvironmentConfig';
import environmentsData from '../config/environments/environments.json';
import { parallaxOffset, wrapOffset, MODERN_PARALLAX_SPEED } from '../world/visual-config';
import { computeSafePlayArea, computeRiderDisplayHeight } from '../world/SafePlayArea';
import { getTerrainHeight, getTerrainGrade } from '../world/terrain-model';

test('WorldState: legal transitions allowed, illegal transitions rejected', () => {
  assert.equal(canTransition('IDLE', 'INITIALIZING'), true);
  assert.equal(canTransition('RUNNING', 'PAUSED'), true);
  assert.equal(canTransition('PAUSED', 'RUNNING'), true);
  assert.equal(canTransition('RUNNING', 'STOPPING'), true);
  assert.equal(canTransition('STOPPING', 'STOPPED'), true);
  assert.equal(canTransition('STOPPED', 'INITIALIZING'), true);
  assert.equal(canTransition('IDLE', 'RUNNING'), false);
  assert.equal(canTransition('RUNNING', 'IDLE'), false);
  assert.equal(canTransition('PAUSED', 'IDLE'), false);
  assert.equal(canTransition('STOPPED', 'RUNNING'), false);
  const all: WorldState[] = ['IDLE', 'INITIALIZING', 'RUNNING', 'PAUSED', 'STOPPING', 'STOPPED'];
  // Every state has at least one outgoing transition (no dead ends except by design).
  for (const s of all) assert.ok(all.some((t) => canTransition(s, t)));
});

test('EnvironmentConfig: bundled data has 12 environments and validates clean', () => {
  assert.equal(ENVIRONMENTS.length, 12);
  assert.deepEqual(validateEnvironmentData(environmentsData), []);
  for (const env of ENVIRONMENTS) {
    assert.ok(env.id.length > 0);
    assert.ok(env.displayName.length > 0);
    assert.ok(env.fogAlpha >= 0 && env.fogAlpha <= 1);
    const l1 = layerSpec(env, 'L1');
    const l2 = layerSpec(env, 'L2');
    assert.ok(l1?.assetPath?.endsWith('l1-far.png'));
    assert.ok(l2?.assetPath?.endsWith('l2-mid.png'));
    // Speed factors are the v2 modern values, in order L0 < L1 < L2 < L3 < L4 < L6.
    const speeds = env.layers.map((l) => l.speed);
    assert.deepEqual(speeds, [0.05, 0.18, 0.45, 0.88, 1.0, 1.25]);
  }
});

test('EnvironmentConfig: unknown id falls back to shiba; validator catches bad data', () => {
  assert.equal(getEnvironment('no-such-env').id, 'shiba');
  const bad = validateEnvironmentData({
    environments: [
      { id: 'x', displayName: '', fogAlpha: 2, layers: [{ layer: 'L1', speed: 99, assetPath: 5 }], palette: {} },
      { id: 'x', displayName: 'dup', fogAlpha: 0.1, layers: [{ layer: 'L1', speed: 0.18, assetPath: null }], palette: { environment: {}, focalLight: {} } },
    ],
  });
  assert.ok(bad.length >= 3, `expected >=3 issues, got ${bad.length}: ${JSON.stringify(bad)}`);
  assert.deepEqual(validateEnvironmentData({}), [{ environmentId: '', message: 'root must be an object with an environments array' }]);
});

test('Parallax: offsets move per speed factor, wrap keeps layers gap-free', () => {
  // roadDelta 384 px/s (120 W) for 1 s: L1 moves 69.12 px, L6 moves 480 px.
  assert.ok(Math.abs(parallaxOffset(0, 384, MODERN_PARALLAX_SPEED.L1) - -69.12) < 1e-9);
  assert.ok(Math.abs(parallaxOffset(0, 384, MODERN_PARALLAX_SPEED.L6) - -480) < 1e-9);
  assert.ok(Math.abs(parallaxOffset(0, 384, MODERN_PARALLAX_SPEED.L0) - -19.2) < 1e-9);
  assert.equal(wrapOffset(1700, 1600), 100);
  assert.equal(wrapOffset(-100, 1600), 1500);
  assert.equal(wrapOffset(0, 1600), 0);
});

test('SafePlayArea: 1280x760 baseline gives ground 592.8 and rider 275 px', () => {
  const area = computeSafePlayArea(1280, 760);
  assert.ok(Math.abs(area.groundBaselineY - 592.8) < 0.01);
  assert.ok(Math.abs(area.viewportScale - 1) < 0.01);
  assert.equal(computeRiderDisplayHeight(area), 275);
  const small = computeSafePlayArea(900, 600);
  assert.ok(small.viewportScale < 1);
  assert.ok(computeRiderDisplayHeight(small) < 275);
});

test('Terrain: height is continuous across the profile, grade is finite', () => {
  let prev = getTerrainHeight(0);
  for (let p = 0.05; p <= 1.0001; p += 0.05) {
    const h = getTerrainHeight(p);
    assert.ok(h >= 0 && h <= 1);
    assert.ok(Math.abs(h - prev) < 0.3, `jump at ${p}`);
    prev = h;
    assert.ok(Number.isFinite(getTerrainGrade(p)));
  }
});
