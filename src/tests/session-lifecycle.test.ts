// Phase 4 session-lifecycle regression tests.
//
// EncounterDirector restart/stop behaviour (real director + real manager,
// headless Pixi), FitnessDataAdapter session reset, and WorldManager
// session lifecycle (real manager with an injected fake environment
// backend + stub rider, headless Pixi containers — no GPU, no canvas).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { EventBus } from '../core/EventBus';
import { WorldManager } from '../world/WorldManager';
import { EnvironmentManager, type EnvironmentAssetBackend } from '../world/EnvironmentManager';
import type { RiderController } from '../characters/RiderController';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import {
  makeDirector,
  stepFor,
  stepUntil,
  flush,
  type DirectorHarness,
} from './encounter-test-helpers';

async function activeEncounter(harness: DirectorHarness): Promise<boolean> {
  const d = harness.director.diagnostics;
  return d.activeEncounterId !== null;
}

test('director: start() with a live encounter ends it — no orphaned characters in the new session', async () => {
  const h = makeDirector();
  h.director.start();
  await stepUntil(h, () => h.director.diagnostics.activeEncounterId !== null, 60);
  // Spawns are async: let the coordinator's spawn promises resolve.
  await flush();
  await stepFor(h, 1);
  assert.ok(await activeEncounter(h), 'an encounter must be active before the restart');
  assert.ok(h.manager.activeCount > 0, 'encounter characters must exist before the restart');
  // Restart WITHOUT stop() — the old code orphaned the coordinator here.
  h.director.start();
  assert.equal(h.director.currentPhase, 'CALM');
  assert.equal(h.director.diagnostics.lastEncounterId, null, 'last-encounter must not leak across sessions');
  assert.equal(h.director.difficultyLevel, 2);
  assert.equal(h.director.diagnostics.timeToNextSec, 8, 'scheduler must reset to the initial delay');
  await flush();
  await stepFor(h, 2);
  assert.equal(h.manager.activeCount, 0, 'previous encounter characters must be gone after restart');
  assert.equal(h.host.children.length, 0, 'host must have no orphaned actor roots');
});

test('director: stop() during ANTICIPATION removes nothing and leaves a clean state', async () => {
  const h = makeDirector();
  h.director.start();
  // Ambulance warning only runs in the ambulance/foodpanda environments.
  h.environmentId = 'ambulance';
  // Ambulance warning has a warning lead: force it and stop mid-warning.
  assert.equal(h.director.requestEncounter('ambulance-siren-warning', { force: true }), true);
  assert.equal(h.director.currentPhase, 'ANTICIPATION');
  await h.director.stop();
  await h.director.stop(); // idempotent
  assert.equal(h.manager.activeCount, 0);
  assert.equal(h.director.currentPhase, 'CALM');
  assert.equal(h.director.diagnostics.sessionSec, 0);
  h.director.start();
  assert.equal(h.director.currentPhase, 'CALM');
  assert.equal(h.director.diagnostics.timeToNextSec, 8);
});

test('director: stop() during RECOVERY leaves zero characters and a clean restart', async () => {
  const h = makeDirector();
  h.director.start();
  await stepUntil(h, () => h.director.currentPhase === 'RECOVERY', 120);
  assert.equal(h.director.currentPhase, 'RECOVERY');
  await h.director.stop();
  assert.equal(h.manager.activeCount, 0);
  assert.equal(h.host.children.length, 0);
  h.director.start();
  await stepFor(h, 5);
  assert.equal(h.director.diagnostics.lastEncounterId, null);
});

test('director: five start/stop cycles with encounters leave zero characters every time', async () => {
  const h = makeDirector();
  for (let cycle = 0; cycle < 5; cycle++) {
    h.director.start();
    await stepUntil(h, () => h.director.diagnostics.activeEncounterId !== null, 60);
    await flush();
    await stepFor(h, 1);
    assert.ok(h.manager.activeCount > 0, `cycle ${cycle}: encounter must spawn characters`);
    await h.director.stop();
    assert.equal(h.manager.activeCount, 0, `cycle ${cycle}: characters must be gone after stop`);
    assert.equal(h.host.children.length, 0, `cycle ${cycle}: host must be empty after stop`);
  }
});

test('director: stop() during an active two-character encounter removes both', async () => {
  const h = makeDirector();
  h.director.start();
  assert.equal(h.director.requestEncounter('shiba-foodpanda-rush', { force: true }), true);
  await stepUntil(h, () => h.manager.activeCount >= 2, 30);
  assert.ok(h.manager.activeCount >= 2, 'two-character encounter must spawn both');
  await h.director.stop();
  assert.equal(h.manager.activeCount, 0);
  assert.equal(h.host.children.length, 0);
});

test('fitness: resetSession() restarts the simulator deterministically', () => {
  const bus = new EventBus();
  const fresh = new FitnessDataAdapter(bus, { simMode: 'deterministic', simSeed: 42, targetPower: 120 });
  const first = fresh.snapshot();
  const adapter = new FitnessDataAdapter(bus, { simMode: 'deterministic', simSeed: 42, targetPower: 120 });
  adapter.update(5);
  const drifted = adapter.snapshot();
  assert.notDeepEqual(
    { power: drifted.power, cadence: drifted.cadence },
    { power: first.power, cadence: first.cadence },
    'sim must advance away from the first sample after 5 s',
  );
  adapter.resetSession();
  const restarted = adapter.snapshot();
  assert.equal(restarted.power, first.power, 'reset must reproduce the first sample');
  assert.equal(restarted.cadence, first.cadence);
  assert.equal(restarted.heartRate, first.heartRate);
});

// --- WorldManager session lifecycle ---------------------------------------

/** Fake Assets backend returning the live EMPTY texture for every src. */
class EmptyAssets implements EnvironmentAssetBackend {
  readonly unloadCalls: string[] = [];
  private readonly cacheMap = new Map<string, PIXI.Texture>();

  constructor(private readonly onUnload: ((alias: string) => void) | null = null) {}
  readonly cache = {
    has: (key: string): boolean => this.cacheMap.has(key),
    get: (key: string): unknown => this.cacheMap.get(key),
    remove: (key: string): void => {
      this.cacheMap.delete(key);
    },
  };

  async load(options: { alias: string; src: string }): Promise<PIXI.Texture> {
    this.cacheMap.set(options.alias, PIXI.Texture.EMPTY);
    this.cacheMap.set(options.src, PIXI.Texture.EMPTY);
    return PIXI.Texture.EMPTY;
  }

  async unload(alias: string): Promise<void> {
    this.unloadCalls.push(alias);
    this.onUnload?.(alias);
    this.cacheMap.delete(alias);
  }
}

function fakeApp(): PIXI.Application {
  return {
    screen: { width: 1280, height: 760 },
    stage: new PIXI.Container(),
  } as unknown as PIXI.Application;
}

function stubRider(createOk = true, onDispose: (() => void) | null = null): { rider: RiderController; disposeCalls: number[]; created: { count: number } } {
  const disposeCalls: number[] = [];
  const created = { count: 0 };
  const rider = {
    actor: { root: new PIXI.Container() },
    create: async () => {
      created.count += 1;
      return createOk;
    },
    dispose: async () => {
      disposeCalls.push(1);
      onDispose?.();
    },
    applyEnvironment: () => {},
    update: () => {},
    resize: () => {},
  } as unknown as RiderController;
  return { rider, disposeCalls, created };
}

function makeWorld(overrides: {
  createOk?: boolean;
  beforeStop?: () => Promise<void>;
  fitness?: FitnessDataAdapter;
  /** Shared order log: beforeStop / riderDispose / envUnload markers. */
  order?: string[];
} = {}): {
  wm: WorldManager;
  assets: EmptyAssets;
  disposeCalls: number[];
  created: { count: number };
  beforeStopCalls: number[];
} {
  const order = overrides.order;
  const assets = new EmptyAssets(order ? () => order.push('envUnload') : null);
  const envManager = new EnvironmentManager(assets);
  const { rider, disposeCalls, created } = stubRider(overrides.createOk ?? true, order ? () => order.push('riderDispose') : null);
  const beforeStopCalls: number[] = [];
  const wm = new WorldManager({
    app: fakeApp(),
    fitness: overrides.fitness ?? new FitnessDataAdapter(new EventBus(), { simMode: 'deterministic', simSeed: 7 }),
    environmentManager: envManager,
    rider,
    beforeStop: async () => {
      beforeStopCalls.push(1);
      order?.push('beforeStop');
      await overrides.beforeStop?.();
    },
  });
  return { wm, assets, disposeCalls, created, beforeStopCalls };
}

test('world: stop ordering — beforeStop, then rider dispose, then scene clear, then env unload', async () => {
  const order: string[] = [];
  const { wm, assets, disposeCalls, beforeStopCalls } = makeWorld({ order });
  assert.equal(await wm.start('free'), true);
  assert.equal(wm.worldState, 'RUNNING');
  assert.equal(wm.scene.gameLayer.children.length, 1, 'rider root must be in the game layer while running');
  const disposeCountBefore = disposeCalls.length;
  assert.equal(await wm.stop(), true);
  assert.equal(wm.worldState, 'STOPPED');
  assert.equal(beforeStopCalls.length, 1, 'beforeStop hook must run on stop');
  assert.equal(disposeCalls.length, disposeCountBefore + 1, 'rider must be disposed on stop');
  assert.equal(wm.scene.gameLayer.children.length, 0, 'scene must be cleared on stop');
  assert.equal(wm.environmentManager.currentEnvironment, null, 'environment must be disposed on stop');
  assert.ok(assets.unloadCalls.length > 0, 'environment textures must be unloaded on stop');
  // Dependency order: character/encounter cleanup first, rider dispose
  // second, environment texture unload last (scene clear sits between
  // rider dispose and env unload in stop(); its effect is the empty
  // game layer asserted above).
  assert.equal(order[0], 'beforeStop', `first teardown step must be beforeStop, got ${JSON.stringify(order)}`);
  assert.ok(order.indexOf('riderDispose') < order.indexOf('envUnload'), `rider dispose must precede env unload, got ${JSON.stringify(order)}`);
});

test('world: repeated start/stop is clean — no duplicate rider roots, no leftover children', async () => {
  const { wm, disposeCalls } = makeWorld();
  for (let i = 0; i < 3; i++) {
    assert.equal(await wm.start('free'), true, `start ${i} must succeed`);
    assert.equal(wm.worldState, 'RUNNING');
    assert.equal(wm.scene.gameLayer.children.length, 1, `run ${i}: exactly one rider root`);
    assert.equal(wm.elapsedSec, 0);
    wm.update(1);
    assert.ok(wm.elapsedSec > 0, 'elapsed must advance while running');
    assert.equal(await wm.stop(), true, `stop ${i} must succeed`);
    assert.equal(wm.worldState, 'STOPPED');
    assert.equal(wm.scene.gameLayer.children.length, 0, `stop ${i}: game layer must be empty`);
    assert.equal(wm.environmentManager.currentEnvironment, null);
  }
  assert.equal(disposeCalls.length, 3, 'rider disposed once per session');
});

test('world: stop during PAUSED works and a later start is fresh', async () => {
  const { wm } = makeWorld();
  assert.equal(await wm.start('free'), true);
  assert.equal(wm.pause(), true);
  assert.equal(wm.worldState, 'PAUSED');
  assert.equal(await wm.stop(), true);
  assert.equal(wm.worldState, 'STOPPED');
  assert.equal(await wm.start('free'), true);
  assert.equal(wm.worldState, 'RUNNING');
  assert.equal(wm.elapsedSec, 0);
  await wm.stop();
});

test('world: rider creation failure cleans up the half-built world', async () => {
  const { wm } = makeWorld({ createOk: false });
  assert.equal(await wm.start('free'), false);
  assert.equal(wm.worldState, 'STOPPED');
  assert.equal(wm.environmentManager.currentEnvironment, null, 'environment must be disposed after failed start');
  assert.equal(wm.scene.gameLayer.children.length, 0, 'scene must be cleared after failed start');
  // A later start with a working rider succeeds (fresh manager, same shape).
  const ok = makeWorld({ createOk: true });
  assert.equal(await ok.wm.start('free'), true);
  await ok.wm.stop();
});

test('world: concurrent environment switches — exactly one wins', async () => {
  const { wm } = makeWorld();
  assert.equal(await wm.start('free'), true);
  const [a, b] = await Promise.all([
    wm.switchEnvironment('bear'),
    wm.switchEnvironment('godzilla'),
  ]);
  assert.equal([a, b].filter(Boolean).length, 1, 'exactly one concurrent switch must succeed');
  assert.equal(wm.worldState, 'RUNNING');
  assert.ok(wm.currentEnvironmentId === 'bear' || wm.currentEnvironmentId === 'godzilla');
  await wm.stop();
});

test('world: pause/resume does not advance elapsed time while paused', async () => {
  const { wm } = makeWorld();
  assert.equal(await wm.start('free'), true);
  wm.update(1);
  const elapsed = wm.elapsedSec;
  assert.ok(elapsed > 0);
  assert.equal(wm.pause(), true);
  wm.update(5);
  assert.equal(wm.elapsedSec, elapsed, 'elapsed must freeze while paused');
  assert.equal(wm.resume(), true);
  wm.update(1);
  assert.ok(wm.elapsedSec > elapsed, 'elapsed must advance again after resume');
  await wm.stop();
});

test('world: destroy() does not destroy an injected (shared) fitness adapter', async () => {
  const bus = new EventBus();
  const fitness = new FitnessDataAdapter(bus, { simMode: 'deterministic', simSeed: 3, targetPower: 120 });
  const { wm } = makeWorld({ fitness });
  assert.equal(await wm.start('free'), true);
  await wm.destroy();
  // The shared adapter must still work after the world is destroyed.
  const before = fitness.snapshot();
  fitness.update(2);
  const after = fitness.snapshot();
  assert.notEqual(after.power, before.power, 'shared fitness must keep simulating after world destroy');
});
