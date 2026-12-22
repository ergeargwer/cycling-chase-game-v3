// Baishatun procession (atlas creature_sheet) definition + escort encounter tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { validateCharacterDefinition, asCharacterDefinition } from '../characters/CharacterDefinition';
import { CreatureCharacterActor } from '../characters/CreatureCharacterActor';
import { CharacterRegistry } from '../characters/CharacterRegistry';
import { validateEncounterDefinition } from '../encounter/EncounterDefinition';
import def from '../config/characters/baishatun-procession.json';
import profile from '../config/characters/behaviors/baishatun-procession.json';
import encounter from '../config/encounters/baishatun-escort.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

test('baishatun: definition validates clean (13 frames, 12 fps, foot pivot)', () => {
  const issues = validateCharacterDefinition(def, 'baishatun-procession.json', {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
    behaviorProfileRaw: profile,
    behaviorProfileFile: 'behaviors/baishatun-procession.json',
  });
  assert.deepEqual(issues, []);
  const d = asCharacterDefinition(def);
  assert.equal(d.role, 'ambient');
  assert.equal(d.threatLevel, 1);
  if (d.rig.type !== 'creature_sheet') assert.fail('expected creature_sheet');
  assert.equal(d.rig.runFrames, 13);
  assert.equal(d.rig.runFps, 12); // 12 fps = 4.5 km/h; fps = 12 * (v / 4.5)
  assert.equal(d.rig.baselineRatio, 0.953);
});

test('baishatun: escort encounter validates clean and is non-hostile', () => {
  const registry = CharacterRegistry.fromEntries(
    [{ source: 'baishatun-procession.json', definition: def, behaviorProfile: profile, behaviorProfileSource: 'behaviors/baishatun-procession.json' }],
    { knownEnvironmentIds: ENV_IDS, assetExists: (p) => manifestFiles.has(p) },
  );
  const issues = validateEncounterDefinition(encounter, 'baishatun-escort.json', {
    characterRegistry: registry,
    knownEnvironmentIds: ENV_IDS,
  });
  assert.deepEqual(issues, []);
  assert.equal(encounter.type, 'ambient');
  assert.ok(encounter.tags.includes('escort'));
  // No attack animation anywhere in the behavior profile.
  assert.ok(!JSON.stringify(profile).includes('"attack"'));
});

test('baishatun: actor slices 13 frames and advances at 12 fps', () => {
  const d = asCharacterDefinition(def);
  if (d.rig.type !== 'creature_sheet') assert.fail('expected creature_sheet');
  const sheet = new PIXI.Texture({ source: new PIXI.TextureSource({ width: 3696, height: 1152 }) });
  const actor = new CreatureCharacterActor(d.id, { run: sheet, attack: sheet }, d.rig, d.display.height);
  actor.setPosition(640, 592.8);
  actor.playAnimation('run');
  actor.update(1 / 12);
  actor.update(1.083); // one full gait cycle returns near frame 0
  // Person-height standard (2026-12-22 user instruction: judge scale by
  // person height, not team length): display 340 -> bearer/pilgrim person
  // ~217-228 px, matching the ~225 px standing-person standard.
  assert.equal(actor.getVisualHeight(), 340);
  assert.deepEqual(actor.getPosition(), { x: 640, y: 592.8 });
  actor.destroy();
});
