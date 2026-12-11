// Phase 4 resource-lifecycle regression tests.
//
// Drive the REAL CharacterFactory (and the real pixiTextureLoader) against
// a fake Assets backend that reproduces Pixi 8.23 cache semantics — the
// same approach as the environment-manager tests:
//   1. The loader dedups by src URL, so two aliases for the same file
//      return the SAME Texture instance.
//   2. Assets.unload(alias) destroys the texture and removes only the src
//      key from the cache — an alias key can still point at a destroyed
//      texture afterwards.
// These tests pin the Phase 4 fixes (audit D3): stale-cache revalidation,
// per-src refcounting, partial-load rollback, and "actor destroy never
// destroys shared textures".
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import {
  CharacterFactory,
  pixiTextureLoader,
  type CharacterAssetBackend,
} from '../characters/CharacterFactory';
import { CharacterManager } from '../characters/CharacterManager';
import { CharacterRegistry, type RegistryEntryInput } from '../characters/CharacterRegistry';
import type { CharacterDefinition } from '../characters/CharacterDefinition';
import shibaDef from '../config/characters/shiba.json';
import shibaProfile from '../config/characters/behaviors/shiba.json';
import grandmaDef from '../config/characters/grandma.json';
import grandmaProfile from '../config/characters/behaviors/grandma.json';
import assetManifest from '../config/characters/asset-manifest.json';

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

const ENTRIES: RegistryEntryInput[] = [
  { source: 'shiba.json', definition: shibaDef, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' },
  { source: 'grandma.json', definition: grandmaDef, behaviorProfile: grandmaProfile, behaviorProfileSource: 'behaviors/grandma.json' },
];

function registry(): CharacterRegistry {
  return CharacterRegistry.fromEntries(ENTRIES, {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
  });
}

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
      if (this.source && destroySource) {
        this.source.destroyed = true;
        this.source = null;
      }
      this.destroyed = true;
    },
  };
  return tex;
}

/** Pixi 8.23-faithful fake of the Assets surface CharacterFactory uses. */
class FakeAssets implements CharacterAssetBackend {
  private readonly bySrc = new Map<string, FakeTexture>();
  private readonly aliasToSrc = new Map<string, string>();
  private readonly cacheMap = new Map<string, FakeTexture>();
  readonly unloadCalls: string[] = [];
  readonly failSrcs = new Set<string>();
  /**
   * When true, cache.has() claims every phase2 alias exists. Used when the
   * factory's loader bypasses this backend (a fake loader returning
   * PIXI.Texture.EMPTY): in production the loader loads through the
   * backend, so the alias is genuinely in the cache at release time.
   */
  alwaysHasPhase2Aliases = false;

  readonly cache = {
    has: (key: string): boolean =>
      (this.alwaysHasPhase2Aliases && key.startsWith('phase2:')) || this.cacheMap.has(key),
    get: (key: string): unknown => this.cacheMap.get(key),
    remove: (key: string): void => {
      this.cacheMap.delete(key);
    },
  };

  async load(options: { alias: string; src: string }): Promise<PIXI.Texture> {
    const { alias, src } = options;
    if (this.failSrcs.has(src)) throw new Error(`fake load failure: ${src}`);
    this.aliasToSrc.set(alias, src);
    let tex = this.bySrc.get(src);
    // A dead texture (destroyed, or destroyed source) is never handed out
    // again — a fresh load creates a new one, as Pixi does after unload.
    if (!tex || tex.destroyed || !tex.source || tex.source.destroyed) {
      tex = makeTexture();
      this.bySrc.set(src, tex);
    }
    this.cacheMap.set(src, tex);
    this.cacheMap.set(alias, tex);
    return tex as unknown as PIXI.Texture;
  }

  async unload(alias: string): Promise<void> {
    this.unloadCalls.push(alias);
    const src = this.aliasToSrc.get(alias);
    // Best effort: an alias the backend never loaded through has nothing
    // to destroy (the factory's loader may have bypassed this backend).
    if (src === undefined) return;
    // _unloadFromResolved removes only the src key from the cache.
    this.cacheMap.delete(src);
    const tex = this.bySrc.get(src);
    this.bySrc.delete(src);
    tex?.destroy(true);
  }
}

function assertLive(tex: unknown, label: string): void {
  const t = tex as { destroyed: boolean; source: { destroyed: boolean } | null };
  assert.ok(t, `${label}: texture must exist`);
  assert.equal(t.destroyed, false, `${label}: texture must not be destroyed`);
  assert.ok(t.source, `${label}: texture source must not be null`);
  assert.equal(t.source.destroyed, false, `${label}: texture source must not be destroyed`);
}

const shiba = shibaDef as unknown as CharacterDefinition;

test('loader: a live cached texture is reused (dedup by src)', async () => {
  const backend = new FakeAssets();
  const first = await pixiTextureLoader(shiba, 'run-sheet.png', backend);
  const second = await pixiTextureLoader(shiba, 'run-sheet.png', backend);
  assert.equal(second, first, 'same alias must return the same instance');
  assertLive(second, 'cached texture');
});

test('loader: respawn after unload returns a live texture, never the destroyed one', async () => {
  const backend = new FakeAssets();
  const first = await pixiTextureLoader(shiba, 'run-sheet.png', backend);
  assertLive(first, 'first load');
  await backend.unload('phase2:shiba:run-sheet.png');
  assert.equal((first as unknown as { destroyed: boolean }).destroyed, true, 'unload must destroy the texture');
  // The alias key still points at the destroyed texture (Pixi semantics).
  assert.equal(backend.cache.has('phase2:shiba:run-sheet.png'), true, 'alias key survives unload in the fake');
  const second = await pixiTextureLoader(shiba, 'run-sheet.png', backend);
  assert.notEqual(second, first, 'must not hand back the destroyed texture');
  assertLive(second, 'respawned texture');
});

test('loader: a destroyed source (not just texture) is treated as stale', async () => {
  const backend = new FakeAssets();
  const first = await pixiTextureLoader(shiba, 'attack-sheet.png', backend);
  // Simulate a source destroyed without the texture flag (defensive path).
  (first as unknown as { source: { destroyed: boolean } }).source.destroyed = true;
  const second = await pixiTextureLoader(shiba, 'attack-sheet.png', backend);
  assert.notEqual(second, first);
  assertLive(second, 'reloaded texture');
});

test('factory: two definitions sharing one src file — releasing one must not destroy the shared texture', async () => {
  const backend = new FakeAssets();
  backend.alwaysHasPhase2Aliases = true;
  const fakeLoader = async (): Promise<PIXI.Texture> => PIXI.Texture.EMPTY;
  const factory = new CharacterFactory(fakeLoader, backend);
  // A twin definition sharing shiba's assetKey (same src files, new id).
  const twin = { ...shiba, id: 'shiba-twin' } as unknown as CharacterDefinition;
  const runSrc = 'assets/characters/modern/shiba/run-sheet.png';
  await factory.createActor(shiba);
  await factory.createActor(twin);
  assert.equal(factory.getSrcInstanceCount(runSrc), 2);
  await factory.release(shiba);
  assert.equal(factory.getSrcInstanceCount(runSrc), 1);
  assert.equal(backend.unloadCalls.length, 0, 'no unload while the twin still uses the src');
  await factory.release(twin);
  assert.equal(factory.getSrcInstanceCount(runSrc), 0);
  // Both aliases for the dead src are unloaded (either order).
  assert.ok(backend.unloadCalls.includes('phase2:shiba:run-sheet.png'), 'shiba alias unloaded');
  assert.ok(backend.unloadCalls.includes('phase2:shiba-twin:run-sheet.png'), 'twin alias unloaded');
});

test('factory: partial load failure rolls back already-loaded parts', async () => {
  const backend = new FakeAssets();
  backend.alwaysHasPhase2Aliases = true;
  const failingLoader = async (definition: CharacterDefinition, part: string): Promise<PIXI.Texture> => {
    if (part === 'attack-sheet.png') throw new Error(`Missing texture for character '${definition.id}'`);
    return PIXI.Texture.EMPTY;
  };
  const factory = new CharacterFactory(failingLoader, backend);
  await assert.rejects(() => factory.createActor(shiba), /Missing texture for character 'shiba'/);
  assert.equal(factory.getInstanceCount('shiba'), 0);
  const runSrc = 'assets/characters/modern/shiba/run-sheet.png';
  assert.equal(factory.getSrcInstanceCount(runSrc), 0, 'run-sheet refcount rolled back to 0');
  assert.ok(backend.unloadCalls.includes('phase2:shiba:run-sheet.png'), 'rolled-back part was unloaded');
});

test('factory: destroying an actor never destroys shared textures', async () => {
  const backend = new FakeAssets();
  backend.alwaysHasPhase2Aliases = true;
  const factory = new CharacterFactory(async () => PIXI.Texture.EMPTY, backend);
  const actor = await factory.createActor(shiba);
  assert.equal(factory.getInstanceCount('shiba'), 1);
  actor.destroy();
  actor.destroy(); // idempotent
  assert.equal(factory.getInstanceCount('shiba'), 1, 'actor destroy must not release the factory refcount');
  assert.equal(backend.unloadCalls.length, 0, 'actor destroy must not unload anything');
  await factory.release(shiba);
  assert.equal(factory.getInstanceCount('shiba'), 0);
  assert.ok(backend.unloadCalls.length > 0, 'release unloads once the last instance is gone');
});

test('manager: 50x spawn/remove leaves no instances, no host children, refcount 0', async () => {
  const backend = new FakeAssets();
  backend.alwaysHasPhase2Aliases = true;
  const host = new PIXI.Container();
  const factory = new CharacterFactory(async () => PIXI.Texture.EMPTY, backend);
  const m = new CharacterManager({ registry: registry(), host, factory });
  for (let i = 0; i < 50; i++) {
    const id = await m.spawn('shiba', { position: 'REAR', x: 900, y: 600 });
    assert.equal(m.activeCount, 1);
    assert.equal(host.children.length, 1);
    await m.remove(id);
    assert.equal(m.activeCount, 0);
    assert.equal(host.children.length, 0);
  }
  assert.equal(factory.getInstanceCount('shiba'), 0);
  assert.equal(factory.getSrcInstanceCount('assets/characters/modern/shiba/run-sheet.png'), 0);
  assert.equal(factory.getSrcInstanceCount('assets/characters/modern/shiba/attack-sheet.png'), 0);
});

test('manager: failed actor init leaves no instance and releases the partial load', async () => {
  const backend = new FakeAssets();
  backend.alwaysHasPhase2Aliases = true;
  const host = new PIXI.Container();
  const failing = new CharacterFactory(async () => {
    throw new Error(`Missing texture for character 'shiba'`);
  }, backend);
  const m = new CharacterManager({ registry: registry(), host, factory: failing });
  await assert.rejects(() => m.spawn('shiba', { position: 'REAR', x: 0, y: 0 }), /Missing texture/);
  assert.equal(m.activeCount, 0);
  assert.equal(host.children.length, 0);
  assert.equal(failing.getInstanceCount('shiba'), 0);
});
