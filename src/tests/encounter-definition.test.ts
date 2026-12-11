// Encounter definition validation tests (Phase 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEncounterDefinition, EncounterValidationError } from '../encounter/EncounterDefinition';
import { EncounterRegistry } from '../encounter/EncounterRegistry';
import { ENCOUNTER_ENTRIES, characterRegistry } from './encounter-test-helpers';

const charReg = characterRegistry();
const ctx = { characterRegistry: charReg, knownEnvironmentIds: ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'] };

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function baseDef() {
  return clone(ENCOUNTER_ENTRIES[0].definition) as Record<string, unknown>;
}

test('definition: all 5 shipped definitions validate clean', () => {
  const reg = EncounterRegistry.fromEntries(ENCOUNTER_ENTRIES, {
    characterRegistry: charReg,
    knownEnvironmentIds: ctx.knownEnvironmentIds,
  });
  assert.equal(reg.size, 5);
  assert.deepEqual([...reg.ids].sort(), [
    'ambulance-siren-warning',
    'grandma-calm-cruise',
    'grandma-trike-chase',
    'shiba-foodpanda-rush',
    'shiba-roadside-chase',
  ]);
});

test('definition: unknown character id is rejected with the field named', () => {
  const def = baseDef();
  def.characters = ['shiba', 'godzilla'];
  def.spawnPlan = [
    { characterId: 'shiba', position: 'RIGHT_ROADSIDE', delaySec: 0 },
    { characterId: 'godzilla', position: 'REAR', delaySec: 1 },
  ];
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'characters[1]' && i.actual.includes("unknown character 'godzilla'")), JSON.stringify(issues));
});

test('definition: environment not allowed for a character is rejected (shared-environment rule)', () => {
  const def = clone(ENCOUNTER_ENTRIES[2].definition) as Record<string, unknown>; // shiba-foodpanda-rush
  def.environments = ['bear']; // foodpanda does not allow bear
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'environments[0]' && i.actual.includes("foodpanda")), JSON.stringify(issues));
});

test('definition: impossible pairing (shiba + grandma) has no shared environment', () => {
  const def = baseDef();
  def.id = 'impossible-pair';
  def.characters = ['shiba', 'grandma'];
  def.spawnPlan = [
    { characterId: 'shiba', position: 'REAR', delaySec: 0 },
    { characterId: 'grandma', position: 'RIGHT_ROADSIDE', delaySec: 1 },
  ];
  def.environments = ['shiba'];
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.actual.includes("grandma") && i.actual.includes('shiba')), JSON.stringify(issues));
});

test('definition: type/character mismatch is rejected', () => {
  const def = baseDef();
  def.type = 'traffic'; // shiba has chase/ambient only
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'type' && i.actual.includes('shiba')), JSON.stringify(issues));

  const recovery = clone(ENCOUNTER_ENTRIES[4].definition) as Record<string, unknown>; // grandma recovery
  recovery.characters = ['foodpanda']; // foodpanda has no ambient
  recovery.spawnPlan = [{ characterId: 'foodpanda', position: 'REAR', delaySec: 0 }];
  recovery.environments = ['foodpanda'];
  const issues2 = validateEncounterDefinition(recovery, 'test.json', ctx);
  assert.ok(issues2.some((i) => i.field === 'type'), JSON.stringify(issues2));
});

test('definition: bad spawn position is rejected', () => {
  const def = baseDef();
  (def.spawnPlan as { position: string }[])[0].position = 'SKY'; // shiba cannot spawn in SKY
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'spawnPlan[0].position'), JSON.stringify(issues));
});

test('definition: spawn plan must cover exactly the character set', () => {
  const def = clone(ENCOUNTER_ENTRIES[2].definition) as Record<string, unknown>; // multi
  def.spawnPlan = [{ characterId: 'shiba', position: 'REAR', delaySec: 0 }]; // foodpanda missing
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'spawnPlan' && i.expected.includes('one entry per character')), JSON.stringify(issues));
});

test('definition: same-position entries closer than 0.5 s are rejected', () => {
  const def = clone(ENCOUNTER_ENTRIES[2].definition) as Record<string, unknown>;
  def.spawnPlan = [
    { characterId: 'shiba', position: 'REAR', delaySec: 0 },
    { characterId: 'foodpanda', position: 'REAR', delaySec: 0.2 },
  ];
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'spawnPlan' && i.expected.includes('0.5')), JSON.stringify(issues));
});

test('definition: peak < base, bad durations, bad cooldown, bad weight rejected', () => {
  const peak = baseDef();
  (peak.intensity as Record<string, unknown>).peak = 1;
  assert.ok(validateEncounterDefinition(peak, 't.json', ctx).some((i) => i.field === 'intensity'));

  const dur = baseDef();
  (dur.duration as Record<string, unknown>).minSec = 20;
  (dur.duration as Record<string, unknown>).maxSec = 10;
  assert.ok(validateEncounterDefinition(dur, 't.json', ctx).some((i) => i.field === 'duration'));

  const short = baseDef();
  (short.duration as Record<string, unknown>).minSec = 2;
  assert.ok(validateEncounterDefinition(short, 't.json', ctx).some((i) => i.field === 'duration.minSec'));

  const cool = baseDef();
  cool.cooldownSec = 2;
  assert.ok(validateEncounterDefinition(cool, 't.json', ctx).some((i) => i.field === 'cooldownSec'));

  const w = baseDef();
  w.weight = 0;
  assert.ok(validateEncounterDefinition(w, 't.json', ctx).some((i) => i.field === 'weight'));
});

test('definition: warning rules — required needs lead >= 2.5 s, unrequired needs lead 0', () => {
  const req = baseDef();
  (req.warning as Record<string, unknown>).required = true;
  (req.warning as Record<string, unknown>).leadSec = 1;
  assert.ok(validateEncounterDefinition(req, 't.json', ctx).some((i) => i.field === 'warning.leadSec'));

  const notReq = baseDef();
  (notReq.warning as Record<string, unknown>).leadSec = 2;
  assert.ok(validateEncounterDefinition(notReq, 't.json', ctx).some((i) => i.field === 'warning.leadSec'));
});

test('definition: exitConditions must include durationElapsed', () => {
  const def = baseDef();
  def.exitConditions = ['allCharactersExited'];
  const issues = validateEncounterDefinition(def, 'test.json', ctx);
  assert.ok(issues.some((i) => i.field === 'exitConditions' && i.expected.includes('durationElapsed')), JSON.stringify(issues));
});

test('definition: unknown keys, bad id, bad eligibility rejected', () => {
  const unknown = baseDef();
  unknown.surprise = true;
  assert.ok(validateEncounterDefinition(unknown, 't.json', ctx).some((i) => i.field === '(root).surprise'));

  const badId = baseDef();
  badId.id = 'Shiba Chase!';
  assert.ok(validateEncounterDefinition(badId, 't.json', ctx).some((i) => i.field === 'id'));

  const elig = baseDef();
  (elig.eligibility as Record<string, unknown>).minDifficulty = 4;
  (elig.eligibility as Record<string, unknown>).maxDifficulty = 2;
  assert.ok(validateEncounterDefinition(elig, 't.json', ctx).some((i) => i.field === 'eligibility'));

  const phase = baseDef();
  (phase.eligibility as Record<string, unknown>).allowedPhases = ['CHASE'];
  assert.ok(validateEncounterDefinition(phase, 't.json', ctx).some((i) => i.field === 'eligibility.allowedPhases[0]'));
});

test('definition: duplicate encounter ids abort the registry load', () => {
  assert.throws(
    () =>
      EncounterRegistry.fromEntries([...ENCOUNTER_ENTRIES, { source: 'copy.json', definition: ENCOUNTER_ENTRIES[0].definition }], {
        characterRegistry: charReg,
        knownEnvironmentIds: ctx.knownEnvironmentIds,
      }),
    (err: unknown) => err instanceof EncounterValidationError && err.issues.some((i) => i.actual.includes('duplicate')),
  );
});

test('definition: registry entries are frozen (mutation throws, value unchanged)', () => {
  const reg = EncounterRegistry.fromEntries(ENCOUNTER_ENTRIES, {
    characterRegistry: charReg,
    knownEnvironmentIds: ctx.knownEnvironmentIds,
  });
  const def = reg.get('shiba-roadside-chase');
  assert.throws(() => {
    (def as unknown as Record<string, unknown>).weight = 99;
  });
  assert.equal(def.weight, 3);
});
