// CharacterFactory — selects the actor from the validated rigType and loads
// its textures (Phase 2). Texture ownership is shared: textures live in
// PIXI.Assets (cache-first, alias `phase2:<id>:<part>`, mirroring the rider
// rig); actors destroy only their own sprites/containers, never the shared
// textures. The factory refcounts instances and unloads a character's
// textures only when no instance remains.
//
// Phase 4 hardening (see docs/PHASE-4-TECHNICAL-AUDIT.md D3):
// - A cached texture is never trusted blindly: it is reused only if it is
//   alive (`!destroyed && source && !source.destroyed`); a stale entry is
//   dropped and the texture reloaded. (Pixi's unload removes only the src
//   key from the cache, so an alias key can still point at a destroyed
//   texture — the same semantics behind the Phase 3 environment bug.)
// - Refcounting is per **src file**, not per definition id: Pixi dedups
//   by src, so two definitions sharing one file are one Texture instance.
//   A src is unloaded only when no live instance of any definition uses
//   it anymore.
// - Partial-load rollback: if creating an actor fails halfway through
//   loading its parts, the parts already loaded are released again, so no
//   texture is left loaded with no owner and no refcount entry.
// - The asset backend (cache/load/unload) is injectable, mirroring
//   EnvironmentManager, so unload decisions are unit-testable with a fake
//   that reproduces Pixi 8.23 cache semantics.
import * as PIXI from 'pixi.js';
import type { ChaserActor } from './CharacterActor';
import type { CharacterDefinition } from './CharacterDefinition';
import { CreatureCharacterActor, type CreatureTextures } from './CreatureCharacterActor';
import { VehicleCharacterActor, type VehicleTextures } from './VehicleCharacterActor';

export type TextureLoader = (
  definition: CharacterDefinition,
  part: string,
) => Promise<PIXI.Texture>;

/**
 * Minimal surface of PIXI.Assets that the character texture path uses.
 * Narrowed so tests can substitute a fake reproducing Pixi 8.23 cache
 * semantics without a GPU or a browser. Defaults to the real PIXI.Assets.
 */
export interface CharacterAssetBackend {
  readonly cache: {
    has(key: string): boolean;
    get(key: string): unknown;
    remove(key: string): void;
  };
  load(options: { alias: string; src: string }): Promise<PIXI.Texture>;
  unload(alias: string): Promise<void>;
}

export const defaultCharacterAssetBackend: CharacterAssetBackend = {
  cache: PIXI.Assets.cache,
  load: (options: { alias: string; src: string }) =>
    PIXI.Assets.load(options) as Promise<PIXI.Texture>,
  unload: (alias: string) => PIXI.Assets.unload(alias),
};

function textureSrc(definition: CharacterDefinition, part: string): string {
  return `assets/${definition.assetKey}/${part}`;
}

function textureAlias(definition: CharacterDefinition, part: string): string {
  return `phase2:${definition.id}:${part}`;
}

function isLiveTexture(tex: unknown): tex is PIXI.Texture {
  if (!tex || typeof tex !== 'object') return false;
  const t = tex as PIXI.Texture;
  return !t.destroyed && !!t.source && !t.source.destroyed;
}

/** The part file names an actor actually loads for a definition (the rig's
 *  parts — not `assets.parts`, which may list files the rig never loads). */
function loadedPartsFor(definition: CharacterDefinition): string[] {
  if (definition.rigType === 'creature_sheet') return ['run-sheet.png', 'attack-sheet.png'];
  if (definition.rigType === 'vehicle_rig' && definition.rig.type === 'vehicle_rig') {
    const rig = definition.rig;
    const parts = [rig.chassisChase, rig.chassisAggressive, rig.wheel];
    if (rig.chassisAlt) parts.push(rig.chassisAlt);
    return [...new Set(parts)];
  }
  return [...definition.assets.parts];
}

export async function pixiTextureLoader(
  definition: CharacterDefinition,
  part: string,
  backend: CharacterAssetBackend = defaultCharacterAssetBackend,
): Promise<PIXI.Texture> {
  const alias = textureAlias(definition, part);
  const src = textureSrc(definition, part);
  try {
    if (backend.cache.has(alias)) {
      const cached = backend.cache.get(alias) as PIXI.Texture | undefined;
      if (isLiveTexture(cached)) return cached;
      // Stale cache entry: the texture was destroyed by an earlier unload.
      // Drop it so the fresh load below replaces it instead of handing a
      // destroyed texture to the new actor.
      backend.cache.remove(alias);
    }
    const tex = await backend.load({ alias, src });
    if (!isLiveTexture(tex)) {
      throw new Error(`loaded texture for alias '${alias}' is not live`);
    }
    if (tex.source) tex.source.scaleMode = 'linear';
    return tex;
  } catch (err) {
    throw new Error(
      `Missing texture for character '${definition.id}': '${src}' (part '${part}') — ` +
        `check that the file exists under public/${definition.assetKey}/. Cause: ${String((err as Error)?.message ?? err)}`,
    );
  }
}

export class CharacterFactory {
  private readonly loader: TextureLoader;
  private readonly assets: CharacterAssetBackend;
  private readonly refCounts = new Map<string, number>();
  /** src -> live instances using it (any definition). Pixi dedups by src. */
  private readonly srcRefCounts = new Map<string, number>();
  /** alias -> src for every texture this factory loaded (strings only). */
  private readonly aliasSrc = new Map<string, string>();

  constructor(
    loader: TextureLoader | undefined = undefined,
    assets: CharacterAssetBackend = defaultCharacterAssetBackend,
  ) {
    this.assets = assets;
    this.loader = loader ?? ((definition, part) => pixiTextureLoader(definition, part, this.assets));
  }

  /** Create an actor for a validated definition. Throws (with the exact asset path) on load failure. */
  async createActor(definition: CharacterDefinition): Promise<ChaserActor> {
    const loadedParts: string[] = [];
    const load = async (part: string): Promise<PIXI.Texture> => {
      const tex = await this.loader(definition, part);
      loadedParts.push(part);
      const src = textureSrc(definition, part);
      this.aliasSrc.set(textureAlias(definition, part), src);
      this.srcRefCounts.set(src, (this.srcRefCounts.get(src) ?? 0) + 1);
      return tex;
    };
    let actor: ChaserActor;
    try {
      if (definition.rigType === 'creature_sheet') {
        const rig = definition.rig;
        if (rig.type !== 'creature_sheet') throw new Error(`Character '${definition.id}': rigType/rig mismatch`);
        const textures: CreatureTextures = {
          run: await load('run-sheet.png'),
          attack: await load('attack-sheet.png'),
        };
        actor = new CreatureCharacterActor(definition.id, textures, rig, definition.display.height);
      } else if (definition.rigType === 'vehicle_rig') {
        const rig = definition.rig;
        if (rig.type !== 'vehicle_rig') throw new Error(`Character '${definition.id}': rigType/rig mismatch`);
        const textures: VehicleTextures = {
          chassisChase: await load(rig.chassisChase),
          chassisAggressive: await load(rig.chassisAggressive),
          chassisAlt: rig.chassisAlt ? await load(rig.chassisAlt) : undefined,
          wheel: await load(rig.wheel),
        };
        actor = new VehicleCharacterActor(definition.id, textures, rig, definition.display.height);
      } else {
        throw new Error(`Character '${definition.id}': unsupported rigType '${String(definition.rigType)}'`);
      }
    } catch (err) {
      // Partial load: release the parts that did load, so no texture is
      // left loaded with no owner and no refcount entry.
      await this.releaseParts(definition, loadedParts);
      throw err;
    }
    this.refCounts.set(definition.id, (this.refCounts.get(definition.id) ?? 0) + 1);
    return actor;
  }

  /** Release one instance; unloads a src file only when no live instance of any definition still uses it. */
  async release(definition: CharacterDefinition): Promise<void> {
    const remaining = Math.max(0, (this.refCounts.get(definition.id) ?? 0) - 1);
    this.refCounts.set(definition.id, remaining);
    await this.releaseParts(definition, loadedPartsFor(definition));
  }

  getInstanceCount(id: string): number {
    return this.refCounts.get(id) ?? 0;
  }

  /** Test/diagnostic aid: live instances using a src file. */
  getSrcInstanceCount(src: string): number {
    return this.srcRefCounts.get(src) ?? 0;
  }

  /**
   * Decrement the per-src counts for `parts` of one instance and unload
   * every src whose count reaches zero (all aliases registered for it).
   * Best effort: a missing alias is not an error.
   */
  private async releaseParts(definition: CharacterDefinition, parts: readonly string[]): Promise<void> {
    const deadSrcs = new Set<string>();
    for (const part of parts) {
      const src = textureSrc(definition, part);
      const before = this.srcRefCounts.get(src) ?? 0;
      if (before <= 0) continue; // this instance never held this src; never drive another owner's count down
      const remaining = before - 1;
      this.srcRefCounts.set(src, remaining);
      if (remaining === 0) deadSrcs.add(src);
    }
    for (const src of deadSrcs) {
      for (const [alias, aliasSrc] of [...this.aliasSrc.entries()]) {
        if (aliasSrc !== src) continue;
        try {
          if (this.assets.cache.has(alias)) await this.assets.unload(alias);
        } catch {
          // Best effort; a missing alias is not an error.
        }
        this.aliasSrc.delete(alias);
      }
    }
  }
}
