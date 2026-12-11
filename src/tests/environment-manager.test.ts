// EnvironmentManager regression tests — the environment-switch rendering
// bug (docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md).
//
// These tests drive the REAL EnvironmentManager against a fake Assets
// backend that faithfully reproduces the two Pixi 8.23 behaviours that
// caused the bug:
//   1. The loader dedups by src URL (Loader.promiseCache is keyed by
//      absolute URL), so two aliases for the same file return the SAME
//      Texture instance. All 12 environments share L3:
//      assets/environments/modern/foodpanda/l3-lamp.png.
//   2. Assets.unload(alias) destroys the texture (loadTextures unload ->
//      texture.destroy(true): destroyed=true, source=null) and removes
//      only the src key from the cache — an alias key can still point at
//      a destroyed texture afterwards.
// The Electron runtime test (scripts/env-switch-probe.mjs, full mode) is
// the end-to-end proof against the real loader; these unit tests pin the
// manager's decisions (skip shared srcs on unload; re-validate cached
// textures) so the bug cannot silently return.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { EnvironmentManager, type EnvironmentAssetBackend } from '../world/EnvironmentManager';
import { ENVIRONMENTS } from '../world/EnvironmentConfig';

interface FakeSource {
  scaleMode: string;
  destroyed: boolean;
}

interface FakeTexture {
  destroyed: boolean;
  source: FakeSource | null;
  destroy(destroySource?: boolean): void;
}

function makeTexture(): FakeTexture {
  const source: FakeSource = { scaleMode: 'linear', destroyed: false };
  const tex: FakeTexture = {
    destroyed: false,
    source,
    destroy(destroySource = false) {
      if (this.source) {
        if (destroySource) {
          this.source.destroyed = true;
          this.source = null;
        }
      }
      this.destroyed = true;
    },
  };
  return tex;
}

/** Pixi 8.23-faithful fake of the Assets surface EnvironmentManager uses. */
class FakeAssets implements EnvironmentAssetBackend {
  /** src -> texture (loader promiseCache, keyed by src URL). */
  private readonly bySrc = new Map<string, FakeTexture>();
  /** alias -> src (resolver). */
  private readonly aliasToSrc = new Map<string, string>();
  /** cache key (src or alias) -> texture. */
  private readonly cacheMap = new Map<string, FakeTexture>();
  /** Srcs whose load must fail (partial-load failure injection). */
  readonly failSrcs = new Set<string>();

  readonly cache = {
    has: (key: string): boolean => this.cacheMap.has(key),
    get: (key: string): unknown => this.cacheMap.get(key),
    remove: (key: string): void => { this.cacheMap.delete(key); },
  };

  async load(options: { alias: string; src: string }): Promise<PIXI.Texture> {
    const { alias, src } = options;
    if (this.failSrcs.has(src)) throw new Error(`fake load failure: ${src}`);
    this.aliasToSrc.set(alias, src);
    let tex = this.bySrc.get(src);
    if (!tex) {
      tex = makeTexture();
      this.bySrc.set(src, tex);
    }
    // _mapLoadToResolve: Cache.set([src, ...aliases], asset).
    this.cacheMap.set(src, tex);
    this.cacheMap.set(alias, tex);
    return tex as unknown as PIXI.Texture;
  }

  async unload(alias: string): Promise<void> {
    const src = this.aliasToSrc.get(alias);
    if (src === undefined) throw new Error(`[Assets] could not resolve alias ${alias}`);
    // _unloadFromResolved removes only the src key from the cache.
    this.cacheMap.delete(src);
    const tex = this.bySrc.get(src);
    this.bySrc.delete(src);
    // loadTextures unload: texture.destroy(true).
    tex?.destroy(true);
  }
}

function assertLive(tex: PIXI.Texture | null, label: string): void {
  assert.ok(tex, `${label}: texture must exist`);
  assert.equal(tex.destroyed, false, `${label}: texture must not be destroyed`);
  assert.ok(tex.source, `${label}: texture source must not be null`);
  assert.equal(tex.source.destroyed, false, `${label}: texture source must not be destroyed`);
}

test('shared L3 survives an environment switch (root-cause regression)', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const shiba = await mgr.switchTo('shiba');
  assert.ok(shiba);
  const shibaL3 = shiba.textures.l3Lamp;
  assertLive(shibaL3, 'shiba l3');

  const foodpanda = await mgr.switchTo('foodpanda');
  assert.ok(foodpanda);
  // Same file -> same Texture instance (Pixi dedups by src).
  assert.equal(foodpanda.textures.l3Lamp, shibaL3, 'foodpanda l3 must be the same instance as shiba l3');
  // The old code destroyed it here (unload of modern-env-shiba-l3).
  assertLive(foodpanda.textures.l3Lamp, 'foodpanda l3 after switch');
  assertLive(shibaL3, 'shiba l3 object after switch (shared instance)');

  const bear = await mgr.switchTo('bear');
  assert.ok(bear);
  assert.equal(bear.textures.l3Lamp, shibaL3);
  assertLive(bear.textures.l3Lamp, 'bear l3 after switch');
});

test('unshared textures are still unloaded on switch (no leak regression)', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const shiba = await mgr.switchTo('shiba');
  assert.ok(shiba);
  const shibaL1 = shiba.textures.l1Far;
  const shibaL2 = shiba.textures.l2Mid;
  await mgr.switchTo('foodpanda');
  assert.equal(shibaL1.destroyed, true, 'old l1 must be destroyed after switch');
  assert.equal(shibaL1.source, null, 'old l1 source must be nulled after unload');
  assert.equal(shibaL2.destroyed, true, 'old l2 must be destroyed after switch');
});

test('sequential switches through all 12 environments keep every texture live', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const order = [...ENVIRONMENTS.map((e) => e.id)];
  assert.equal(order.length, 12);
  let previousL3: PIXI.Texture | null = null;
  for (const id of order) {
    const switched = await mgr.switchTo(id);
    assert.ok(switched, `switch to ${id} must succeed`);
    assert.equal(mgr.currentEnvironmentId, id);
    assertLive(switched.textures.l1Far, `${id} l1`);
    assertLive(switched.textures.l2Mid, `${id} l2`);
    assertLive(switched.textures.l3Lamp, `${id} l3`);
    if (previousL3) assert.equal(switched.textures.l3Lamp, previousL3, `${id} l3 must stay the shared instance`);
    previousL3 = switched.textures.l3Lamp;
  }
  // And back to the start: revisit after unload must reload fresh, live textures.
  const back = await mgr.switchTo('shiba');
  assert.ok(back);
  assertLive(back.textures.l1Far, 'shiba l1 on revisit');
  assertLive(back.textures.l3Lamp, 'shiba l3 on revisit');
});

test('repeated switching between two environments stays live', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  let l3: PIXI.Texture | null = null;
  for (let i = 0; i < 5; i++) {
    const a = await mgr.switchTo('shiba');
    const b = await mgr.switchTo('foodpanda');
    assert.ok(a && b);
    assertLive(b.textures.l3Lamp, `foodpanda l3 round ${i}`);
    if (l3) assert.equal(b.textures.l3Lamp, l3, `l3 instance stable round ${i}`);
    l3 = b.textures.l3Lamp;
  }
});

test('revisiting an environment reloads its unloaded textures fresh (stale cache)', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const first = await mgr.switchTo('shiba');
  assert.ok(first);
  const firstL1 = first.textures.l1Far;
  await mgr.switchTo('bear');
  assert.equal(firstL1.destroyed, true, 'shiba l1 destroyed after leaving');
  // The alias cache key still points at the destroyed texture (Pixi removes
  // only the src key on unload); loadOne must not hand it back.
  const back = await mgr.switchTo('shiba');
  assert.ok(back);
  assert.notEqual(back.textures.l1Far, firstL1, 'revisit must load a fresh l1, not the destroyed one');
  assertLive(back.textures.l1Far, 'shiba l1 on revisit');
  assertLive(back.textures.l2Mid, 'shiba l2 on revisit');
  assertLive(back.textures.l3Lamp, 'shiba l3 on revisit');
});

test('partial load failure never destroys the active environment textures', async () => {
  const assets = new FakeAssets();
  const mgr = new EnvironmentManager(assets);
  const shiba = await mgr.switchTo('shiba');
  assert.ok(shiba);
  const shibaL1 = shiba.textures.l1Far;
  const shibaL3 = shiba.textures.l3Lamp;
  // Fail bear's L1: the switch must fail and shiba must stay fully alive
  // (its shared L3 is the same instance bear's L3 load would have returned).
  assets.failSrcs.add('assets/environments/modern/bear/l1-far.png');
  const failed = await mgr.switchTo('bear');
  assert.equal(failed, null, 'switch with a failed load must return null');
  assert.equal(mgr.currentEnvironmentId, 'shiba', 'current environment must stay shiba');
  assertLive(shibaL1, 'shiba l1 after failed switch');
  assertLive(shibaL3, 'shiba l3 after failed switch');
  // Recovery: with the failure cleared the switch works and L3 stays live.
  assets.failSrcs.clear();
  const bear = await mgr.switchTo('bear');
  assert.ok(bear);
  assert.equal(bear.textures.l3Lamp, shibaL3, 'bear l3 is the shared instance');
  assertLive(bear.textures.l3Lamp, 'bear l3 after recovery switch');
});

test('dispose unloads the current environment textures', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const shiba = await mgr.switchTo('shiba');
  assert.ok(shiba);
  const shibaL3 = shiba.textures.l3Lamp;
  assert.ok(shibaL3);
  await mgr.dispose();
  assert.equal(mgr.currentEnvironmentId, null);
  assert.equal(shiba.textures.l1Far.destroyed, true);
  assert.equal(shibaL3.destroyed, true, 'shared l3 is destroyed on dispose (no live world uses it)');
});

test('switchTo with an unknown id falls back to shiba and stays live', async () => {
  const mgr = new EnvironmentManager(new FakeAssets());
  const switched = await mgr.switchTo('no-such-env');
  assert.ok(switched);
  assert.equal(switched.environment.id, 'shiba');
  assertLive(switched.textures.l1Far, 'fallback l1');
  assertLive(switched.textures.l3Lamp, 'fallback l3');
});
