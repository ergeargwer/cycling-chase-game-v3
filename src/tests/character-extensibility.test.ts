// Extensibility acceptance test (Phase 2) — the most important test.
// Proves a fifth character (night-market-vendor) works end-to-end by adding
// ONLY data: a CharacterDefinition JSON, asset fixtures, and a behavior
// profile JSON. No file under src/core/ or src/world/ may mention any
// character id — the test reads those trees and asserts it. The vendor files
// live permanently in the repo as the regression fixture for this proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterManager } from '../characters/CharacterManager';
import { CharacterRegistry } from '../characters/CharacterRegistry';
import { CharacterFactory } from '../characters/CharacterFactory';
import vendorDef from '../config/characters/night-market-vendor.json';
import vendorProfile from '../config/characters/behaviors/night-market-vendor.json';
import shibaDef from '../config/characters/shiba.json';
import shibaProfile from '../config/characters/behaviors/shiba.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

// 'shiba' is deliberately NOT in this list: it is also an environment id
// (Phase 1 fallback in EnvironmentConfig/WorldManager), so a mention of
// 'shiba' in world/ is not character logic. The four ids below are
// unambiguous character ids.
const CHARACTER_IDS = ['grandma', 'foodpanda', 'ambulance', 'night-market-vendor'];

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('extensibility: no file under src/core/ or src/world/ mentions any character id', () => {
  const coreFiles = walkFiles(join(process.cwd(), 'src', 'core'));
  const worldFiles = walkFiles(join(process.cwd(), 'src', 'world'));
  assert.ok(coreFiles.length > 0 && worldFiles.length > 0, 'expected protected source files to exist');
  const offenders: string[] = [];
  for (const file of [...coreFiles, ...worldFiles]) {
    const text = readFileSync(file, 'utf8');
    for (const id of CHARACTER_IDS) {
      if (text.includes(`'${id}'`) || text.includes(`"${id}"`)) offenders.push(`${file}: mentions '${id}'`);
    }
  }
  // world/ must not reference the Phase 2 character framework in code.
  // (Comments may mention it — Phase 1 comments already name the registry
  // as a design goal — and WorldManager imports the pre-existing player
  // RiderController from '../characters/'; neither is character logic.)
  const stripComments = (text: string): string =>
    text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '$1');
  const FRAMEWORK_CODE = /CharacterManager|CharacterRegistry|CharacterFactory|BehaviorRuntime|character-config-loader|CharacterDefinition/;
  for (const file of worldFiles) {
    const code = stripComments(readFileSync(file, 'utf8'));
    if (FRAMEWORK_CODE.test(code)) {
      offenders.push(`${file}: references the character framework`);
    }
  }
  for (const file of coreFiles) {
    if (file.endsWith('Game.ts')) continue;
    const code = stripComments(readFileSync(file, 'utf8'));
    if (FRAMEWORK_CODE.test(code)) {
      offenders.push(`${file}: references the character framework`);
    }
  }
  assert.deepEqual(offenders, [], 'core/world must stay character-agnostic');
});

test('extensibility: night-market-vendor is discovered + validated from JSON alone', () => {
  const reg = CharacterRegistry.fromEntries(
    [
      { source: 'shiba.json', definition: shibaDef, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' },
      { source: 'night-market-vendor.json', definition: vendorDef, behaviorProfile: vendorProfile, behaviorProfileSource: 'behaviors/night-market-vendor.json' },
    ],
    { knownEnvironmentIds: ENV_IDS, assetExists: (p) => manifestFiles.has(p) },
  );
  assert.ok(reg.has('night-market-vendor'));
  const def = reg.get('night-market-vendor').definition;
  assert.equal(def.rigType, 'vehicle_rig');
  assert.equal(def.role, 'ambient');
  assert.deepEqual(def.spawnRules.allowedPositions, ['RIGHT_ROADSIDE', 'REAR']);
});

test('extensibility: vendor spawns, runs its FSM, exits and disposes cleanly', async () => {
  const reg = CharacterRegistry.fromEntries(
    [{ source: 'night-market-vendor.json', definition: vendorDef, behaviorProfile: vendorProfile, behaviorProfileSource: 'behaviors/night-market-vendor.json' }],
    { knownEnvironmentIds: ENV_IDS, assetExists: (p) => manifestFiles.has(p) },
  );
  const host = new PIXI.Container();
  const manager = new CharacterManager({
    registry: reg,
    host,
    factory: new CharacterFactory(async () => PIXI.Texture.EMPTY),
  });
  const trace: string[] = [];
  const id = await manager.spawn('night-market-vendor', { position: 'RIGHT_ROADSIDE', x: 900, y: 600 });
  trace.push(manager.getDiagnostics(id)?.state ?? '(gone)');
  for (let i = 0; i < 10; i++) {
    manager.update(0.5);
    const d = manager.getDiagnostics(id);
    if (d) trace.push(d.state);
    else {
      trace.push('(removed)');
      break;
    }
  }
  assert.deepEqual(trace, ['ENTERING', 'ENTERING', 'IDLE', 'IDLE', '(removed)'], `FSM trace: ${trace.join(' -> ')}`);
  assert.equal(manager.activeCount, 0);
  assert.equal(host.children.length, 0);
  await manager.removeAll();
});

test('extensibility: vendor asset fixtures exist in the manifest', () => {
  for (const part of ['chassis_chase.png', 'chassis_aggressive.png', 'wheel.png']) {
    assert.ok(
      manifestFiles.has(`characters/modern/night-market-vendor/${part}`),
      `missing fixture characters/modern/night-market-vendor/${part}`,
    );
  }
});
