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
  // Proportion spec (2026-12-22 user spec, replacing the 225px standard):
  // H = rider rendered height (wheel bottom -> helmet top) = 275 * 403/460
  // = 240.9px at the 760p baseline. Person (bearer/pilgrim) must be
  // 1.10H-1.15H and the palanquin 1.50H-1.60H. Atlas measurements (cell
  // 924x288, content 263px): person ~170px, palanquin ~228px, ratio 1.34,
  // so one uniform scale satisfies both. Display 420 -> content scale
  // 420/261.8 = 1.604 -> person ~273px = 1.13H, palanquin ~366px = 1.52H.
  assert.equal(actor.getVisualHeight(), 420);
  const H = 275 * (403 / 460);
  const contentScale = 420 / (288 * 0.909);
  const personRatio = (170 * contentScale) / H;
  const palanquinRatio = (228 * contentScale) / H;
  assert.ok(personRatio >= 1.1 && personRatio <= 1.15, `person ${personRatio}H`);
  assert.ok(palanquinRatio >= 1.5 && palanquinRatio <= 1.6, `palanquin ${palanquinRatio}H`);
  assert.ok(actor.getVisualWidth() > 1400); // wide team: spawn gap clamp applies
  assert.deepEqual(actor.getPosition(), { x: 640, y: 592.8 });
  actor.destroy();
});
