// EnvironmentManager — loads/unloads environment textures and validates
// environment definitions. It knows environments (data), never characters.
//
// Texture ownership (see docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md):
// Pixi's Assets loader dedups by src URL, so two environments whose layers
// point at the same file receive the SAME Texture instance (all 12
// environments share assets/environments/modern/foodpanda/l3-lamp.png).
// Unloading the previous environment must therefore never destroy a texture
// the incoming environment is already using, and a cached texture must be
// re-validated before reuse (Assets.unload removes only the src key from
// the cache, so an alias key can still point at a destroyed texture).
import * as PIXI from 'pixi.js';
import { getEnvironment, layerSpec, validateEnvironmentData, ENVIRONMENTS, type EnvironmentDefinition } from './EnvironmentConfig';
import type { EnvironmentTextures } from './ParallaxWorld';
import environmentsData from '../config/environments/environments.json';

/**
 * Minimal surface of PIXI.Assets that EnvironmentManager uses. Narrowed so
 * tests can substitute a fake reproducing Pixi 8.23 cache semantics (loader
 * dedups by src URL; unload destroys the texture and nulls its source)
 * without a GPU or a browser. Defaults to the real PIXI.Assets.
 */
export interface EnvironmentAssetBackend {
  readonly cache: {
    has(key: string): boolean;
    get(key: string): unknown;
    remove(key: string): void;
  };
  load(options: { alias: string; src: string }): Promise<PIXI.Texture>;
  unload(alias: string): Promise<void>;
}

type LayerSuffix = 'l1' | 'l2' | 'l3';

export class EnvironmentManager {
  private current: EnvironmentDefinition | null = null;
  private currentTextures: EnvironmentTextures | null = null;
  /** alias -> src for every texture this manager loaded (strings only). */
  private readonly aliasSrc = new Map<string, string>();
  private readonly assets: EnvironmentAssetBackend;

  constructor(assets: EnvironmentAssetBackend = PIXI.Assets) {
    this.assets = assets;
  }

  /** Validate the bundled environment data at startup. Empty = valid. */
  static validateBundled(): { environmentId: string; message: string }[] {
    return validateEnvironmentData(environmentsData);
  }

  get currentEnvironment(): EnvironmentDefinition | null {
    return this.current;
  }

  get currentEnvironmentId(): string | null {
    return this.current?.id ?? null;
  }

  get environments(): readonly EnvironmentDefinition[] {
    return ENVIRONMENTS;
  }

  private async loadOne(alias: string, src: string): Promise<PIXI.Texture | null> {
    try {
      if (this.assets.cache.has(alias)) {
        const existing = this.assets.cache.get(alias) as PIXI.Texture | undefined;
        if (existing && !existing.destroyed && existing.source && !existing.source.destroyed) {
          existing.source.scaleMode = 'linear';
          return existing;
        }
        // Stale cache entry: the texture was destroyed by an earlier unload.
        // Assets.unload removes only the src key, so the alias key can still
        // point at a dead texture. Drop it so the fresh load below replaces
        // it instead of handing a destroyed texture to the new world.
        this.assets.cache.remove(alias);
      }
      const tex = await this.assets.load({ alias, src });
      if (tex?.source) tex.source.scaleMode = 'linear';
      return tex;
    } catch {
      return null;
    }
  }

  /** Load textures for an environment. Returns null if L1 or L2 is missing. */
  async load(environmentId: string): Promise<EnvironmentTextures | null> {
    const env = getEnvironment(environmentId);
    const l1Path = layerSpec(env, 'L1')?.assetPath;
    const l2Path = layerSpec(env, 'L2')?.assetPath;
    const l3Path = layerSpec(env, 'L3')?.assetPath;
    if (!l1Path || !l2Path) return null;
    const loadedAliases: string[] = [];
    const loadTracked = async (suffix: LayerSuffix, src: string): Promise<PIXI.Texture | null> => {
      const alias = `modern-env-${env.id}-${suffix}`;
      const tex = await this.loadOne(alias, src);
      if (tex) {
        loadedAliases.push(alias);
        this.aliasSrc.set(alias, src);
      }
      return tex;
    };
    const [l1Far, l2Mid, l3Lamp] = await Promise.all([
      loadTracked('l1', l1Path),
      loadTracked('l2', l2Path),
      l3Path ? loadTracked('l3', l3Path) : Promise.resolve(null),
    ]);
    if (!l1Far || !l2Mid) {
      // Partial load: release what was just loaded, but never a texture the
      // still-active environment is rendering — it may be the same instance
      // (Pixi dedups by src, so a shared file is one Texture object).
      const keepSrcs = new Set<string>();
      for (const alias of this.currentTextures?.loadedAliases ?? []) {
        const src = this.aliasSrc.get(alias);
        if (src) keepSrcs.add(src);
      }
      await this.unloadAliases(loadedAliases, keepSrcs);
      return null;
    }
    return { environmentId: env.id, l1Far, l2Mid, l3Lamp, loadedAliases };
  }

  private async unloadAliases(aliases: readonly string[], keepSrcs: ReadonlySet<string> = new Set()): Promise<void> {
    for (const alias of aliases) {
      const src = this.aliasSrc.get(alias);
      if (src !== undefined && keepSrcs.has(src)) continue;
      try {
        if (this.assets.cache.has(alias)) await this.assets.unload(alias);
      } catch {
        // best effort
      }
    }
  }

  /**
   * Switch to a new environment, unloading the previous textures. The new
   * environment's textures are loaded first (the old world stays visible
   * during the load); the previous textures are unloaded only after, and
   * only those whose file the new environment does not itself use — a
   * shared file is the same Texture instance in both environments, and
   * destroying it would hand the new world a dead texture.
   */
  async switchTo(environmentId: string): Promise<{ environment: EnvironmentDefinition; textures: EnvironmentTextures } | null> {
    const textures = await this.load(environmentId);
    if (!textures) return null;
    const keepSrcs = new Set<string>();
    for (const alias of textures.loadedAliases) {
      const src = this.aliasSrc.get(alias);
      if (src) keepSrcs.add(src);
    }
    await this.unloadCurrentTextures(keepSrcs);
    this.current = getEnvironment(environmentId);
    this.currentTextures = textures;
    return { environment: this.current, textures };
  }

  async unloadCurrentTextures(keepSrcs: ReadonlySet<string> = new Set()): Promise<void> {
    if (!this.currentTextures) return;
    await this.unloadAliases(this.currentTextures.loadedAliases, keepSrcs);
    this.currentTextures = null;
  }

  async dispose(): Promise<void> {
    await this.unloadCurrentTextures();
    this.current = null;
  }
}
