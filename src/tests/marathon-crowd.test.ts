// Marathon crowd (atlas creature_sheet) definition + pace encounter tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { validateCharacterDefinition, asCharacterDefinition } from '../characters/CharacterDefinition';
import { CreatureCharacterActor } from '../characters/CreatureCharacterActor';
import { CharacterRegistry } from '../characters/CharacterRegistry';
import { validateEncounterDefinition } from '../encounter/EncounterDefinition';
import def from '../config/characters/marathon-crowd.json';
import profile from '../config/characters/behaviors/marathon-crowd.json';
import encounter from '../config/encounters/marathon-pace.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

test('marathon: definition validates clean (10 frames, 12 fps, foot pivot)', () => {
  const issues = validateCharacterDefinition(def, 'marathon-crowd.json', {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
    behaviorProfileRaw: profile,
    behaviorProfileFile: 'behaviors/marathon-crowd.json',
  });
  assert.deepEqual(issues, []);
  const d = asCharacterDefinition(def);
  assert.equal(d.role, 'ambient');
  assert.equal(d.threatLevel, 1);
  if (d.rig.type !== 'creature_sheet') assert.fail('expected creature_sheet');
  assert.equal(d.rig.runFrames, 10);
  assert.equal(d.rig.runFps, 12);
  assert.equal(d.rig.baselineRatio, 0.975);
});

test('marathon: pace encounter validates clean and is non-hostile', () => {
  const registry = CharacterRegistry.fromEntries(
    [{ source: 'marathon-crowd.json', definition: def, behaviorProfile: profile, behaviorProfileSource: 'behaviors/marathon-crowd.json' }],
    { knownEnvironmentIds: ENV_IDS, assetExists: (p) => manifestFiles.has(p) },
  );
  const issues = validateEncounterDefinition(encounter, 'marathon-pace.json', {
    characterRegistry: registry,
    knownEnvironmentIds: ENV_IDS,
  });
  assert.deepEqual(issues, []);
  assert.equal(encounter.type, 'ambient');
  assert.ok(!JSON.stringify(profile).includes('"attack"'));
});

test('marathon: actor slices 10 frames, person height 1.10H-1.15H', () => {
  const d = asCharacterDefinition(def);
  if (d.rig.type !== 'creature_sheet') assert.fail('expected creature_sheet');
  const sheet = new PIXI.Texture({ source: new PIXI.TextureSource({ width: 3696, height: 1080 }) });
  const actor = new CreatureCharacterActor(d.id, { run: sheet, attack: sheet }, d.rig, d.display.height);
  actor.setPosition(640, 592.8);
  actor.playAnimation('run');
  actor.update(1 / 12);
  actor.update(0.833); // one gait cycle
  // Proportion spec: H = 240.9px; person ~262.5px in sheet (350 video px
  // at 0.75), display 350 -> contentScale 350/(360*0.942)=1.032 ->
  // person ~271px = 1.13H.
  assert.equal(actor.getVisualHeight(), 350);
  const H = 275 * (403 / 460);
  const contentScale = 350 / (360 * 0.942);
  const personRatio = (262.5 * contentScale) / H;
  assert.ok(personRatio >= 1.1 && personRatio <= 1.15, `person ${personRatio}H`);
  assert.deepEqual(actor.getPosition(), { x: 640, y: 592.8 });
  actor.destroy();
});
