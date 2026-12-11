// Character definition validation tests (Phase 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCharacterDefinition } from '../characters/CharacterDefinition';
import shibaDef from '../config/characters/shiba.json';
import shibaProfile from '../config/characters/behaviors/shiba.json';
import grandmaDef from '../config/characters/grandma.json';
import grandmaProfile from '../config/characters/behaviors/grandma.json';
import foodpandaDef from '../config/characters/foodpanda.json';
import foodpandaProfile from '../config/characters/behaviors/foodpanda.json';
import ambulanceDef from '../config/characters/ambulance.json';
import ambulanceProfile from '../config/characters/behaviors/ambulance.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);
const assetExists = (p: string): boolean => manifestFiles.has(p);

function validate(def: unknown, profile: unknown, file = 'test.json') {
  return validateCharacterDefinition(def, file, {
    knownEnvironmentIds: ENV_IDS,
    assetExists,
    behaviorProfileRaw: profile,
    behaviorProfileFile: 'behaviors/test.json',
  });
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

test('definition: all four shipped definitions validate clean', () => {
  assert.deepEqual(validate(shibaDef, shibaProfile, 'shiba.json'), []);
  assert.deepEqual(validate(grandmaDef, grandmaProfile, 'grandma.json'), []);
  assert.deepEqual(validate(foodpandaDef, foodpandaProfile, 'foodpanda.json'), []);
  assert.deepEqual(validate(ambulanceDef, ambulanceProfile, 'ambulance.json'), []);
});

test('definition: missing required field rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  delete def.threatLevel;
  const issues = validate(def, shibaProfile);
  assert.ok(issues.some((i) => i.field === 'threatLevel'), JSON.stringify(issues));
});

test('definition: invalid ids rejected (uppercase, leading digit, empty)', () => {
  for (const bad of ['Shiba', '1shiba', '', 'shiba_dog']) {
    const def = clone(shibaDef) as Record<string, unknown>;
    def.id = bad;
    const issues = validate(def, shibaProfile);
    assert.ok(issues.some((i) => i.field === 'id'), `id '${bad}' should be rejected: ${JSON.stringify(issues)}`);
  }
});

test('definition: reserved id rider rejected (rider is not a chaser)', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  def.id = 'rider';
  assert.ok(validate(def, shibaProfile).some((i) => i.field === 'id'));
});

test('definition: rigType/rig mismatch rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  def.rigType = 'vehicle_rig';
  assert.ok(validate(def, shibaProfile).some((i) => i.field === 'rig.type'));
});

test('definition: invalid threat levels rejected (0, 6, non-integer)', () => {
  for (const bad of [0, 6, 2.5, 'high']) {
    const def = clone(shibaDef) as Record<string, unknown>;
    def.threatLevel = bad;
    assert.ok(validate(def, shibaProfile).some((i) => i.field === 'threatLevel'), `threat ${String(bad)}`);
  }
});

test('definition: invalid display rejected (height 0, anchor out of range)', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  (def.display as Record<string, unknown>).height = 0;
  assert.ok(validate(def, shibaProfile).some((i) => i.field === 'display.height'));
  const def2 = clone(shibaDef) as Record<string, unknown>;
  (def2.display as Record<string, unknown>).anchorX = 1.5;
  assert.ok(validate(def2, shibaProfile).some((i) => i.field === 'display.anchorX'));
});

test('definition: unknown environment rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  def.allowedEnvironments = ['shiba', 'neverland'];
  assert.ok(validate(def, shibaProfile).some((i) => i.field === 'allowedEnvironments[1]'));
});

test('definition: unknown properties rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  def.bonusPoints = 99;
  assert.ok(validate(def, shibaProfile).some((i) => i.field === '(root).bonusPoints'));
  const def2 = clone(shibaDef) as Record<string, unknown>;
  (def2.display as Record<string, unknown>).surprise = true;
  assert.ok(validate(def2, shibaProfile).some((i) => i.field === 'display.surprise'));
});

test('definition: invalid spawn rules rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  (def.spawnRules as Record<string, unknown>).allowedPositions = ['MOON'];
  assert.ok(validate(def, shibaProfile).some((i) => i.field.includes('allowedPositions')));
  const def2 = clone(shibaDef) as Record<string, unknown>;
  (def2.spawnRules as Record<string, unknown>).minDistance = -1;
  assert.ok(validate(def2, shibaProfile).some((i) => i.field === 'spawnRules.minDistance'));
});

test('definition: missing asset file rejected with the exact path', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  (def.assets as { parts: string[] }).parts = ['run-sheet.png', 'missing-sheet.png'];
  const issues = validate(def, shibaProfile);
  assert.ok(issues.some((i) => i.actual.includes('characters/modern/shiba/missing-sheet.png')), JSON.stringify(issues));
});

test('definition: behavior profile id must match the definition id', () => {
  const issues = validate(shibaDef, grandmaProfile, 'shiba.json');
  assert.ok(issues.some((i) => i.field === 'id' && i.actual === 'grandma'), JSON.stringify(issues));
});

test('definition: invalid audioProfile type rejected; null accepted', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  def.audioProfile = 42;
  assert.ok(validate(def, shibaProfile).some((i) => i.field === 'audioProfile'));
  const def2 = clone(shibaDef) as Record<string, unknown>;
  def2.audioProfile = null;
  assert.deepEqual(validate(def2, shibaProfile), []);
});
