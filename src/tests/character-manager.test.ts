// Character manager + rig integration tests (Phase 2).
// Headless Pixi: actors are built with PIXI.Texture.EMPTY via a fake loader
// (no GPU, no canvas). The real PIXI.Assets loader is exercised by the
// Electron runtime smoke test, not by unit tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { CharacterManager } from '../characters/CharacterManager';
import { CharacterRegistry, type RegistryEntryInput } from '../characters/CharacterRegistry';
import { CharacterFactory } from '../characters/CharacterFactory';
import { CreatureCharacterActor } from '../characters/CreatureCharacterActor';
import { VehicleCharacterActor } from '../characters/VehicleCharacterActor';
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

const ENTRIES: RegistryEntryInput[] = [
  { source: 'shiba.json', definition: shibaDef, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' },
  { source: 'grandma.json', definition: grandmaDef, behaviorProfile: grandmaProfile, behaviorProfileSource: 'behaviors/grandma.json' },
  { source: 'foodpanda.json', definition: foodpandaDef, behaviorProfile: foodpandaProfile, behaviorProfileSource: 'behaviors/foodpanda.json' },
  { source: 'ambulance.json', definition: ambulanceDef, behaviorProfile: ambulanceProfile, behaviorProfileSource: 'behaviors/ambulance.json' },
];

function registry() {
  return CharacterRegistry.fromEntries(ENTRIES, {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
  });
}

const fakeLoader = async (): Promise<PIXI.Texture> => PIXI.Texture.EMPTY;

function manager() {
  const host = new PIXI.Container();
  const m = new CharacterManager({ registry: registry(), host, factory: new CharacterFactory(fakeLoader) });
  return { m, host };
}

test('manager: spawn a valid character; FSM starts in ENTERING after the spawn event', async () => {
  const { m, host } = manager();
  const id = await m.spawn('shiba', { position: 'RIGHT_ROADSIDE', x: 900, y: 600 });
  assert.equal(m.activeCount, 1);
  assert.equal(host.children.length, 1);
  const diag = m.getDiagnostics(id);
  assert.equal(diag?.definitionId, 'shiba');
  assert.equal(diag?.state, 'ENTERING');
  assert.equal(diag?.visible, true);
  assert.deepEqual(diag?.position, { x: 900, y: 600 });
});

test('manager: spawn rejects unknown ids and disallowed positions', async () => {
  const { m } = manager();
  await assert.rejects(() => m.spawn('godzilla', { position: 'REAR', x: 0, y: 0 }), /Unknown character id 'godzilla'/);
  await assert.rejects(
    () => m.spawn('shiba', { position: 'SKY', x: 0, y: 0 }),
    /allowed positions: RIGHT_ROADSIDE, REAR, FRONT_SIDE/,
  );
  assert.equal(m.activeCount, 0);
});

test('manager: actor creation failure cleans up (no broken instance, host untouched)', async () => {
  const host = new PIXI.Container();
  const failing = new CharacterFactory(async () => {
    throw new Error(`Missing texture for character 'shiba': 'assets/characters/modern/shiba/run-sheet.png' (part 'run-sheet.png')`);
  });
  const m = new CharacterManager({ registry: registry(), host, factory: failing });
  await assert.rejects(() => m.spawn('shiba', { position: 'REAR', x: 0, y: 0 }), /run-sheet\.png/);
  assert.equal(m.activeCount, 0);
  assert.equal(host.children.length, 0);
});

test('manager: update advances the FSM through the full shiba lifecycle and auto-removes on exit', async () => {
  const { m } = manager();
  const id = await m.spawn('shiba', { position: 'REAR', x: 1000, y: 600 });
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    m.update(0.5);
    const d = m.getDiagnostics(id);
    if (d) seen.add(d.state);
    else break;
  }
  assert.ok(seen.has('ENTERING'), `states seen: ${[...seen]}`);
  assert.ok(seen.has('APPROACH'), `states seen: ${[...seen]}`);
  assert.ok(seen.has('CHASE'), `states seen: ${[...seen]}`);
  assert.ok(seen.has('ESCAPE'), `states seen: ${[...seen]}`);
  assert.equal(m.activeCount, 0, 'instance must be removed after EXITING');
  assert.equal(m.getDiagnostics(id), undefined);
});

test('manager: each character runs its own distinct FSM', async () => {
  const { m } = manager();
  const g = await m.spawn('grandma', { position: 'REAR', x: 1000, y: 600 });
  const f = await m.spawn('foodpanda', { position: 'REAR', x: 1000, y: 600 });
  const a = await m.spawn('ambulance', { position: 'REAR', x: 1000, y: 600 });
  for (let i = 0; i < 10; i++) m.update(0.5); // 5s: grandma TURBO, foodpanda CRUISING, ambulance WARNING_FLASH
  const states = new Map(
    [g, f, a].map((id) => [id, m.getDiagnostics(id)?.state]),
  );
  assert.equal(m.getDiagnostics(g)?.state, 'TURBO');
  assert.equal(m.getDiagnostics(f)?.state, 'CRUISING');
  assert.equal(m.getDiagnostics(a)?.state, 'WARNING_FLASH');
  assert.equal(new Set(states.values()).size, 3, 'FSM states must differ per character');
});

test('manager: sendEvent dispatch and remove one / remove all', async () => {
  const { m, host } = manager();
  const id1 = await m.spawn('shiba', { position: 'REAR', x: 900, y: 600 });
  const id2 = await m.spawn('grandma', { position: 'REAR', x: 900, y: 600 });
  assert.equal(m.sendEvent(id1, 'spawn'), true);
  assert.equal(m.sendEvent('no-such-instance', 'spawn'), false);
  assert.equal(await m.remove(id1), true);
  assert.equal(m.activeCount, 1);
  assert.equal(host.children.length, 1);
  assert.equal(await m.remove(id1), false, 'removing twice returns false');
  await m.removeAll();
  assert.equal(m.activeCount, 0);
  assert.equal(host.children.length, 0);
  await m.removeAll(); // idempotent
});

test('manager: repeated spawn/remove leaves no leaks (instance + host child counts return to 0)', async () => {
  const { m, host } = manager();
  for (let i = 0; i < 50; i++) {
    const id = await m.spawn(i % 2 === 0 ? 'shiba' : 'grandma', { position: 'REAR', x: 900, y: 600 });
    m.update(0.1);
    await m.remove(id);
  }
  assert.equal(m.activeCount, 0);
  assert.equal(host.children.length, 0);
  assert.equal(m.getActiveCharacters().length, 0);
});

test('manager: getActiveCharacters returns read-only views', async () => {
  const { m } = manager();
  await m.spawn('shiba', { position: 'REAR', x: 900, y: 600 });
  const views = m.getActiveCharacters();
  assert.ok(Object.isFrozen(views));
  assert.ok(Object.isFrozen(views[0]));
  assert.equal(views[0].definitionId, 'shiba');
});

// --- rig integration ---

test('rig: factory selects the correct actor per rigType', async () => {
  const factory = new CharacterFactory(fakeLoader);
  const reg = registry();
  const shiba = await factory.createActor(reg.get('shiba').definition);
  const grandma = await factory.createActor(reg.get('grandma').definition);
  const foodpanda = await factory.createActor(reg.get('foodpanda').definition);
  const ambulance = await factory.createActor(reg.get('ambulance').definition);
  assert.ok(shiba instanceof CreatureCharacterActor);
  assert.ok(grandma instanceof VehicleCharacterActor);
  assert.ok(foodpanda instanceof VehicleCharacterActor);
  assert.ok(ambulance instanceof VehicleCharacterActor);
  assert.equal(shiba.getVisualHeight(), 108);
  assert.equal(grandma.getVisualHeight(), 222);
  assert.equal(foodpanda.getVisualHeight(), 242);
  assert.equal(ambulance.getVisualHeight(), 355);
  shiba.destroy();
  grandma.destroy();
  foodpanda.destroy();
  ambulance.destroy();
});

test('rig: missing texture fails with a clear error naming the exact path', async () => {
  const failing = new CharacterFactory(async (def, part) => {
    throw new Error(`Missing texture for character '${def.id}': 'assets/${def.assetKey}/${part}' (part '${part}')`);
  });
  const reg = registry();
  await assert.rejects(
    () => failing.createActor(reg.get('ambulance').definition),
    /assets\/characters\/modern\/ambulance\/chassis_chase\.png/,
  );
});

test('rig: creature actor switches animations; unknown animation throws', async () => {
  const factory = new CharacterFactory(fakeLoader);
  const actor = await factory.createActor(registry().get('shiba').definition);
  assert.equal(actor.getCurrentAnimation(), 'run');
  actor.playAnimation('attack');
  assert.equal(actor.getCurrentAnimation(), 'attack');
  actor.update(0.1);
  assert.throws(() => actor.playAnimation('fly'), /unknown animation 'fly'/);
  actor.destroy();
});

test('rig: vehicle beacon — ambulance siren/aggressive flash, chase does not', async () => {
  const factory = new CharacterFactory(fakeLoader);
  const reg = registry();
  const ambulance = (await factory.createActor(reg.get('ambulance').definition)) as VehicleCharacterActor;
  ambulance.playAnimation('chase');
  assert.equal(ambulance.isBeaconActive(), false);
  ambulance.playAnimation('siren');
  assert.equal(ambulance.isBeaconActive(), true);
  ambulance.playAnimation('aggressive');
  assert.equal(ambulance.isBeaconActive(), true);
  ambulance.update(0.4); // beacon phase flips without throwing
  const grandma = (await factory.createActor(reg.get('grandma').definition)) as VehicleCharacterActor;
  grandma.playAnimation('aggressive');
  assert.equal(grandma.isBeaconActive(), false, 'grandma has no beacon configured');
  ambulance.destroy();
  grandma.destroy();
});

test('rig: destroyed actor no longer updates and destroy is idempotent', async () => {
  const factory = new CharacterFactory(fakeLoader);
  const actor = await factory.createActor(registry().get('shiba').definition);
  actor.setPosition(100, 200);
  actor.destroy();
  actor.destroy(); // must not throw
  assert.doesNotThrow(() => actor.update(1));
  assert.doesNotThrow(() => actor.setVisible(true));
  assert.deepEqual(actor.getPosition(), { x: 100, y: 200 });
});

test('manager: displayScale scales actor root uniformly; maxRightX clamps wide spawn', async () => {
  const host = new PIXI.Container();
  let scale = 2;
  const m = new CharacterManager({
    registry: registry(),
    host,
    factory: new CharacterFactory(fakeLoader),
    getDisplayScale: () => scale,
  });
  // Shiba visual width = 384 * 108 / (384 * 0.5729) = 188.5px at baseline;
  // at scale 2 half-width is 188.5px, so maxRightX 500 clamps x to ~311.5.
  const id = await m.spawn('shiba', { position: 'FRONT_SIDE', x: 900, y: 600, maxRightX: 500 });
  const root = host.children[0] as PIXI.Container;
  assert.equal(root.scale.x, 2);
  assert.equal(root.scale.y, 2);
  const pos = m.getDiagnostics(id)?.position;
  assert.ok(pos && Math.abs(pos.x - 311.5) < 1, `clamped x=${pos?.x}`);
  assert.equal(pos?.y, 600);
  // Resize: live actors follow the new display scale on update.
  scale = 1.5;
  m.update(0.016);
  assert.equal(root.scale.x, 1.5);
  await m.destroy();
});
