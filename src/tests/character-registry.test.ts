// Character registry tests (Phase 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CharacterRegistry, type RegistryEntryInput } from '../characters/CharacterRegistry';
import shibaDef from '../config/characters/shiba.json';
import shibaProfile from '../config/characters/behaviors/shiba.json';
import grandmaDef from '../config/characters/grandma.json';
import grandmaProfile from '../config/characters/behaviors/grandma.json';
import foodpandaDef from '../config/characters/foodpanda.json';
import foodpandaProfile from '../config/characters/behaviors/foodpanda.json';
import ambulanceDef from '../config/characters/ambulance.json';
import ambulanceProfile from '../config/characters/behaviors/ambulance.json';
import vendorDef from '../config/characters/night-market-vendor.json';
import vendorProfile from '../config/characters/behaviors/night-market-vendor.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

const ALL: RegistryEntryInput[] = [
  { source: 'shiba.json', definition: shibaDef, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' },
  { source: 'grandma.json', definition: grandmaDef, behaviorProfile: grandmaProfile, behaviorProfileSource: 'behaviors/grandma.json' },
  { source: 'foodpanda.json', definition: foodpandaDef, behaviorProfile: foodpandaProfile, behaviorProfileSource: 'behaviors/foodpanda.json' },
  { source: 'ambulance.json', definition: ambulanceDef, behaviorProfile: ambulanceProfile, behaviorProfileSource: 'behaviors/ambulance.json' },
  { source: 'night-market-vendor.json', definition: vendorDef, behaviorProfile: vendorProfile, behaviorProfileSource: 'behaviors/night-market-vendor.json' },
];

function load(entries = ALL) {
  return CharacterRegistry.fromEntries(entries, {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
  });
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

test('registry: all five shipped definitions discovered and validated', () => {
  const reg = load();
  assert.equal(reg.size, 5);
  for (const id of ['shiba', 'grandma', 'foodpanda', 'ambulance', 'night-market-vendor']) {
    assert.ok(reg.has(id), `missing ${id}`);
  }
  assert.equal(reg.get('shiba').definition.rigType, 'creature_sheet');
  assert.equal(reg.get('grandma').definition.rigType, 'vehicle_rig');
  assert.equal(reg.get('ambulance').behaviorProfile.initialState, 'HIDDEN');
});

test('registry: duplicate id rejected', () => {
  const dup = [...ALL, { source: 'shiba-copy.json', definition: clone(shibaDef), behaviorProfile: clone(shibaProfile), behaviorProfileSource: 'behaviors/shiba.json' }];
  assert.throws(() => load(dup), /duplicate 'shiba'/);
});

test('registry: missing asset rejected', () => {
  const def = clone(shibaDef) as Record<string, unknown>;
  (def.assets as { parts: string[] }).parts = ['run-sheet.png', 'attack-sheet.png', 'ghost.png'];
  assert.throws(
    () => load([{ source: 'shiba.json', definition: def, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' }]),
    /missing 'characters\/modern\/shiba\/ghost\.png'/,
  );
});

test('registry: missing behavior profile rejected (profile id mismatch / invalid profile)', () => {
  assert.throws(
    () => load([{ source: 'shiba.json', definition: shibaDef, behaviorProfile: grandmaProfile, behaviorProfileSource: 'behaviors/grandma.json' }]),
    /match the character definition id/,
  );
});

test('registry: unknown action in a profile rejected', () => {
  const profile = clone(shibaProfile) as Record<string, unknown>;
  const states = profile.states as Record<string, unknown>[];
  const hidden = states.find((s) => s.id === 'HIDDEN') as Record<string, unknown>;
  (hidden.entryActions as Record<string, unknown>[]).push({ type: 'teleport', params: {} });
  assert.throws(
    () => load([{ source: 'shiba.json', definition: shibaDef, behaviorProfile: profile, behaviorProfileSource: 'behaviors/shiba.json' }]),
    /teleport/,
  );
});

test('registry: unknown condition in a profile rejected', () => {
  const profile = clone(shibaProfile) as Record<string, unknown>;
  (profile.transitions as Record<string, unknown>[])[0].condition = { type: 'moonPhase', params: {} };
  assert.throws(
    () => load([{ source: 'shiba.json', definition: shibaDef, behaviorProfile: profile, behaviorProfileSource: 'behaviors/shiba.json' }]),
    /moonPhase/,
  );
});

test('registry: unknown character id throws with the registered list', () => {
  const reg = load();
  assert.throws(() => reg.get('godzilla'), /Unknown character id 'godzilla'/);
});

test('registry: definitions are read-only (frozen; callers cannot mutate shared JSON)', () => {
  const reg = load();
  const def = reg.get('shiba').definition;
  assert.ok(Object.isFrozen(def));
  assert.ok(Object.isFrozen(def.display));
  assert.ok(Object.isFrozen(reg.getAll()));
  assert.throws(() => {
    (def as unknown as { threatLevel: number }).threatLevel = 99;
  }, TypeError);
  assert.equal(reg.get('shiba').definition.threatLevel, 2);
});
