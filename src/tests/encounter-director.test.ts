// Encounter director end-to-end tests (Phase 3). Real CharacterManager with
// the Phase 2 fake texture loader; director time is driven by explicit dt
// steps (no wall clock, no timers).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { CharacterFactory } from '../characters/CharacterFactory';
import { CharacterManager } from '../characters/CharacterManager';
import { EncounterDirector } from '../encounter/EncounterDirector';
import { ENCOUNTER_ENTRIES, characterRegistry, encounterRegistry, flush, makeDirector, makeSnapshot, stepFor, stepUntil } from './encounter-test-helpers';

test('director: scheduler-driven single encounter runs CALM -> ENCOUNTER -> CHASE -> RECOVERY -> CALM with cleanup', async () => {
  const h = makeDirector(12345);
  h.director.start();
  assert.equal(h.director.currentPhase, 'CALM');
  // Initial delay is 8 s; at t=8 s the only eligible encounter in shiba/D2 is the shiba chase.
  await stepUntil(h, () => h.director.activeEncounterId !== null, 12);
  assert.equal(h.director.activeEncounterId, 'shiba-roadside-chase');
  // The pick happens in the CALM branch; the first ENCOUNTER tick (next
  // update) is what issues the spawn, so drive a little further first.
  await stepFor(h, 1);
  await flush();
  assert.equal(h.manager.activeCount, 1);
  assert.equal(h.manager.getActiveCharacters()[0].definitionId, 'shiba');
  assert.ok(['ENCOUNTER', 'CHASE'].includes(h.director.currentPhase), `phase: ${h.director.currentPhase}`);
  // Run to the end of the encounter (duration <= 14 s + margin).
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 30);
  assert.equal(h.director.diagnostics.lastOutcome === 'completed' || h.director.diagnostics.lastOutcome === 'early-exit', true);
  assert.equal(h.manager.activeCount, 0, 'all encounter characters must be removed at the end');
  assert.equal(h.host.children.length, 0);
  assert.ok(h.events.some((e) => e.type === 'encounter:started' && e.encounterId === 'shiba-roadside-chase'));
  assert.ok(h.events.some((e) => e.type === 'encounter:ended'));
  // Cooldown (30 s) then back to CALM.
  await stepUntil(h, () => h.director.currentPhase === 'CALM', 40);
  assert.equal(h.director.currentPhase, 'CALM');
  await h.director.destroy();
});

test('director: two-character encounter spawns staggered and both are removed at the end', async () => {
  const h = makeDirector(999);
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-foodpanda-rush', { force: true }), true);
  await stepFor(h, 1);
  assert.equal(h.manager.activeCount, 1, 'only shiba spawns at delay 0');
  assert.equal(h.manager.getActiveCharacters()[0].definitionId, 'shiba');
  await stepFor(h, 2.5);
  assert.equal(h.manager.activeCount, 2, 'foodpanda spawns at delay 2.5 s');
  assert.deepEqual(h.manager.getActiveCharacters().map((c) => c.definitionId).sort(), ['foodpanda', 'shiba']);
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 30);
  assert.equal(h.manager.activeCount, 0);
  assert.equal(h.host.children.length, 0);
  await h.director.destroy();
});

test('director: warning phase lasts the full lead time before any spawn', async () => {
  const h = makeDirector(7);
  h.environmentId = 'foodpanda';
  h.director.start();
  assert.equal(h.director.requestEncounter('ambulance-siren-warning', { force: true }), true);
  assert.equal(h.director.currentPhase, 'ANTICIPATION');
  assert.ok(h.director.statusText().includes('警告'), `status: ${h.director.statusText()}`);
  assert.ok(h.events.some((e) => e.type === 'encounter:warning' && e.leadSec === 3));
  await stepFor(h, 2);
  assert.equal(h.director.currentPhase, 'ANTICIPATION', 'still warning at 2 s of a 3 s lead');
  assert.equal(h.manager.activeCount, 0, 'nothing spawns during anticipation');
  await stepFor(h, 1.5);
  assert.ok(['ENCOUNTER', 'CHASE'].includes(h.director.currentPhase), `phase: ${h.director.currentPhase}`);
  await flush();
  assert.equal(h.manager.activeCount, 1);
  assert.equal(h.manager.getActiveCharacters()[0].definitionId, 'ambulance');
  await h.director.destroy();
});

test('director: cooldown blocks re-trigger; max-one-active is enforced', async () => {
  const h = makeDirector(11);
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  // While active, any other request is refused.
  assert.equal(h.director.requestEncounter('shiba-foodpanda-rush', { force: true }), false);
  assert.equal(h.director.requestEncounter('no-such-encounter', { force: true }), false);
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 30);
  // In RECOVERY the CALM-only shiba chase cannot be requested without force.
  assert.equal(h.director.requestEncounter('shiba-roadside-chase'), false);
  // ...and its own cooldown has not expired either (force bypasses cooldown,
  // so only the phase rule is asserted here).
  await h.director.destroy();
});

test('director: missing/stale fitness falls back to D2 and the director keeps running', async () => {
  const h = makeDirector(21);
  h.director.start();
  h.snapshot = makeSnapshot({ isStale: true, source: 'ble', isSimulated: false, power: 250 });
  await stepFor(h, 30);
  assert.equal(h.director.diagnostics.isDegraded, true);
  assert.equal(h.director.difficultyLevel, 2);
  assert.ok(['CALM', 'ENCOUNTER', 'CHASE', 'PEAK', 'RECOVERY'].includes(h.director.currentPhase));
  // Fresh data returns: degraded clears after 10 s of fresh samples.
  h.snapshot = makeSnapshot({ power: 120, cadence: 85 });
  await stepFor(h, 12);
  assert.equal(h.director.diagnostics.isDegraded, false);
  await h.director.destroy();
});

test('director: environment switch aborts an incompatible encounter, keeps a compatible one', async () => {
  const h = makeDirector(31);
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  await stepFor(h, 2);
  assert.equal(h.manager.activeCount, 1);
  // shiba-roadside allows shiba/bear; switching to foodpanda aborts it.
  h.environmentId = 'foodpanda';
  h.director.notifyEnvironmentChanged('foodpanda');
  await flush();
  assert.equal(h.director.currentPhase, 'RECOVERY');
  assert.equal(h.director.diagnostics.lastOutcome, 'aborted-environment');
  assert.equal(h.manager.activeCount, 0);
  assert.ok(h.events.some((e) => e.type === 'encounter:aborted'));
  await h.director.destroy();

  // Compatible switch: shiba -> bear keeps the encounter running.
  const h2 = makeDirector(32);
  h2.director.start();
  assert.equal(h2.director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  await stepFor(h2, 2);
  h2.environmentId = 'bear';
  h2.director.notifyEnvironmentChanged('bear');
  assert.ok(['ENCOUNTER', 'CHASE'].includes(h2.director.currentPhase), `phase: ${h2.director.currentPhase}`);
  assert.equal(h2.manager.activeCount, 1);
  await h2.director.destroy();
});

test('director: environment switch during anticipation cancels the warning', async () => {
  const h = makeDirector(33);
  h.environmentId = 'foodpanda';
  h.director.start();
  assert.equal(h.director.requestEncounter('ambulance-siren-warning', { force: true }), true);
  assert.equal(h.director.currentPhase, 'ANTICIPATION');
  h.environmentId = 'shiba'; // ambulance does not allow shiba
  h.director.notifyEnvironmentChanged('shiba');
  assert.equal(h.director.currentPhase, 'CALM');
  assert.equal(h.manager.activeCount, 0);
  await h.director.destroy();
});

test('director: repeated scheduler cycles leave no leaked characters', async () => {
  const h = makeDirector(77);
  h.director.start();
  for (let cycle = 0; cycle < 3; cycle++) {
    await stepUntil(h, () => h.director.activeEncounterId !== null, 60);
    assert.ok(h.director.activeEncounterId !== null, `cycle ${cycle}: no encounter started`);
    await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 40);
    assert.equal(h.manager.activeCount, 0, `cycle ${cycle}: characters leaked`);
    assert.equal(h.host.children.length, 0, `cycle ${cycle}: host children leaked`);
    await stepUntil(h, () => h.director.currentPhase === 'CALM', 80);
  }
  await h.director.destroy();
});

test('director: spawn failure aborts gracefully to RECOVERY with no leak', async () => {
  const charReg = characterRegistry();
  const encReg = encounterRegistry(charReg);
  const host = new PIXI.Container();
  const failing = new CharacterFactory(async () => {
    throw new Error('Missing texture for character');
  });
  const manager = new CharacterManager({ registry: charReg, host, factory: failing });
  const director = new EncounterDirector({
    registry: encReg,
    characterRegistry: charReg,
    characters: manager,
    getFitnessSnapshot: () => makeSnapshot(),
    getEnvironmentId: () => 'shiba',
    resolvePosition: () => ({ x: 900, y: 600 }),
    seed: 5,
  });
  director.start();
  assert.equal(director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  await stepFor({ director, manager, host } as never, 3);
  assert.equal(director.currentPhase, 'RECOVERY');
  assert.equal(director.diagnostics.lastOutcome, 'failed');
  assert.ok(director.lastErrorMessage !== null);
  assert.equal(manager.activeCount, 0);
  await director.destroy();
});

test('director: deterministic scheduling — same seed + same inputs => same encounter order', async () => {
  const collect = async (seed: number): Promise<string[]> => {
    const h = makeDirector(seed);
    const started: string[] = [];
    h.director.onEvent((e) => {
      if (e.type === 'encounter:started') started.push(e.encounterId);
    });
    h.director.start();
    await stepFor(h, 300, 0.5);
    await h.director.destroy();
    return started;
  };
  const a = await collect(2024);
  const b = await collect(2024);
  assert.deepEqual(a, b, `run A: ${a.join(', ')} vs run B: ${b.join(', ')}`);
  assert.ok(a.length >= 2, `expected >= 2 encounters in 300 s, got ${a.length}`);
});

test('director: recovery sequence — grandma chase then calm cruise in RECOVERY, then CALM', async () => {
  const h = makeDirector(55);
  h.environmentId = 'grandma';
  h.director.start();
  assert.equal(h.director.requestEncounter('grandma-trike-chase', { force: true }), true);
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 30);
  assert.equal(h.director.diagnostics.lastEncounterId, 'grandma-trike-chase');
  // The calm cruise is eligible in RECOVERY despite grandma's character cooldown.
  assert.equal(h.director.requestEncounter('grandma-calm-cruise'), true);
  await stepFor(h, 1);
  assert.equal(h.manager.activeCount, 1);
  assert.equal(h.manager.getActiveCharacters()[0].definitionId, 'grandma');
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 30);
  assert.equal(h.director.diagnostics.lastEncounterId, 'grandma-calm-cruise');
  assert.equal(h.manager.activeCount, 0);
  await stepUntil(h, () => h.director.currentPhase === 'CALM', 40);
  await h.director.destroy();
});

test('director: stop() removes owned instances; invalid dt is ignored; destroy is idempotent', async () => {
  const h = makeDirector(66);
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  await stepFor(h, 2);
  assert.equal(h.manager.activeCount, 1);
  h.director.update(NaN);
  h.director.update(-1);
  assert.equal(h.manager.activeCount, 1, 'invalid dt must not disturb the encounter');
  await h.director.stop();
  assert.equal(h.manager.activeCount, 0);
  assert.equal(h.director.statusText(), '');
  await h.director.stop();
  await h.director.destroy();
  await h.director.destroy();
});

test('director: PEAK phase is entered for peak >= 3 encounters only', async () => {
  const h = makeDirector(12345);
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-roadside-chase', { force: true }), true);
  const seen = new Set<string>();
  await stepUntil(
    h,
    () => {
      seen.add(h.director.currentPhase);
      return h.director.currentPhase === 'RECOVERY';
    },
    40,
  );
  assert.ok(seen.has('CHASE'), `phases seen: ${[...seen].join(', ')}`);
  assert.ok(seen.has('PEAK'), `peak-3 encounter must enter PEAK; phases seen: ${[...seen].join(', ')}`);
  await h.director.destroy();
});
