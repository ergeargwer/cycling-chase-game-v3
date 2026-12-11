// character-config-loader — browser/Vite discovery of character JSON (Phase 2).
// Uses Vite import.meta.glob (eager) so definitions + behavior profiles are
// bundled in dev AND production; no runtime filesystem assumptions in the
// renderer (no `fs`). Files starting with `_template.` and the asset manifest
// itself are ignored. Pure validation/discovery logic lives in
// CharacterRegistry (unit-testable under tsx); this module is verified via
// the production build + runtime smoke test instead.
import { ENVIRONMENTS } from '../world/EnvironmentConfig';
import assetManifest from '../config/characters/asset-manifest.json';
import { CharacterRegistry, type RegistryEntryInput } from './CharacterRegistry';

function moduleJson(mod: unknown): unknown {
  if (typeof mod === 'object' && mod !== null && 'default' in (mod as Record<string, unknown>)) {
    return (mod as { default: unknown }).default;
  }
  return mod;
}

/** Discover + validate all character definitions. Throws loudly on any invalid entry. */
export function loadCharacterRegistry(): CharacterRegistry {
  const glob = import.meta.glob('../config/characters/*.json', { eager: true });
  const behaviorGlob = import.meta.glob('../config/characters/behaviors/*.json', { eager: true });
  const manifestFiles = new Set<string>(
    (assetManifest as { files: string[] }).files ?? [],
  );
  const entries: RegistryEntryInput[] = [];
  for (const [path, mod] of Object.entries(glob)) {
    const fileName = path.split('/').pop() ?? path;
    if (fileName.startsWith('_template.') || fileName === 'asset-manifest.json' || fileName.endsWith('.schema.json')) continue;
    const definition = moduleJson(mod);
    const defRecord = definition as { behaviorProfile?: unknown; id?: unknown };
    const profileRef = typeof defRecord?.behaviorProfile === 'string' ? defRecord.behaviorProfile : '';
    const behaviorPath = `../config/characters/${profileRef}`;
    const behaviorMod = behaviorGlob[behaviorPath];
    if (!behaviorMod) {
      throw new Error(
        `Character definition '${fileName}': behavior profile '${profileRef}' not found ` +
          `(looked for '${behaviorPath}' under src/config/characters/behaviors/)`,
      );
    }
    entries.push({
      source: fileName,
      definition,
      behaviorProfile: moduleJson(behaviorMod),
      behaviorProfileSource: profileRef,
    });
  }
  entries.sort((a, b) => a.source.localeCompare(b.source));
  return CharacterRegistry.fromEntries(entries, {
    knownEnvironmentIds: ENVIRONMENTS.map((e) => e.id),
    assetExists: (assetPath) => manifestFiles.has(assetPath),
  });
}
