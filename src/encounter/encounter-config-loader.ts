// encounter-config-loader — browser/Vite discovery of encounter JSON (Phase 3).
// Uses Vite import.meta.glob (eager) so definitions are bundled in dev AND
// production; no runtime filesystem assumptions in the renderer (no `fs`).
// Files ending with `.schema.json` are ignored. Pure validation/discovery
// logic lives in EncounterRegistry (unit-testable under tsx); this module is
// verified via the production build + runtime smoke test instead.
import { ENVIRONMENTS } from '../world/EnvironmentConfig';
import type { CharacterRegistry } from '../characters/CharacterRegistry';
import { EncounterRegistry, type EncounterRegistryEntryInput } from './EncounterRegistry';

/** Discover + validate all encounter definitions. Throws loudly on any invalid entry. */
export function loadEncounterRegistry(characterRegistry: CharacterRegistry): EncounterRegistry {
  const glob = import.meta.glob('../config/encounters/*.json', { eager: true });
  const entries: EncounterRegistryEntryInput[] = [];
  for (const [path, mod] of Object.entries(glob)) {
    const fileName = path.split('/').pop() ?? path;
    if (fileName.endsWith('.schema.json')) continue;
    const definition =
      typeof mod === 'object' && mod !== null && 'default' in (mod as Record<string, unknown>)
        ? (mod as { default: unknown }).default
        : mod;
    entries.push({ source: fileName, definition });
  }
  entries.sort((a, b) => a.source.localeCompare(b.source));
  return EncounterRegistry.fromEntries(entries, {
    characterRegistry,
    knownEnvironmentIds: ENVIRONMENTS.map((e) => e.id),
  });
}
