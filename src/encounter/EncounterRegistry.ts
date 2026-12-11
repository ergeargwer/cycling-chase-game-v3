// EncounterRegistry — validated, read-only registry of encounter definitions
// (Phase 3). Mirrors the Phase 2 CharacterRegistry: definitions are
// deep-copied and frozen at load time, any invalid definition aborts the load
// loudly, nothing is silently skipped.
import {
  asEncounterDefinition,
  EncounterValidationError,
  validateEncounterDefinition,
  type DifficultyLevel,
  type EncounterDefinition,
  type SchedulingPhase,
} from './EncounterDefinition';
import type { CharacterRegistry } from '../characters/CharacterRegistry';
import { formatIssues, type ValidationIssue } from '../characters/validation';

export interface EncounterRegistryEntryInput {
  /** Human-readable source label used in error messages, e.g. 'shiba-roadside-chase.json'. */
  source: string;
  definition: unknown;
}

export interface EncounterRegistryOptions {
  characterRegistry: CharacterRegistry;
  knownEnvironmentIds: readonly string[];
}

export interface EligibilityInput {
  environmentId: string;
  level: DifficultyLevel;
  phase: SchedulingPhase;
  sessionSec: number;
  /** Director monotonic clock (accumulated dt), seconds. */
  nowSec: number;
  lastEncounterAtSec: ReadonlyMap<string, number>;
  lastCharacterSpawnAtSec: ReadonlyMap<string, number>;
  /** Per-character cooldown from the character's own spawnRules. */
  characterCooldownSec: (characterId: string) => number;
  maxBaseIntensity: number;
  maxActiveCharacters: number;
}

function deepFreezeCopy<T>(value: T): T {
  const copy = JSON.parse(JSON.stringify(value)) as T;
  const freeze = (v: unknown): void => {
    if (typeof v === 'object' && v !== null) {
      for (const child of Object.values(v as Record<string, unknown>)) freeze(child);
      Object.freeze(v);
    }
  };
  freeze(copy);
  return copy;
}

export class EncounterRegistry {
  private readonly byId = new Map<string, EncounterDefinition>();

  private constructor(entries: readonly EncounterDefinition[]) {
    for (const entry of entries) this.byId.set(entry.id, entry);
  }

  static fromEntries(inputs: readonly EncounterRegistryEntryInput[], options: EncounterRegistryOptions): EncounterRegistry {
    const issues: ValidationIssue[] = [];
    const seen = new Set<string>();
    const entries: EncounterDefinition[] = [];
    for (const input of inputs) {
      const defIssues = validateEncounterDefinition(input.definition, input.source, {
        characterRegistry: options.characterRegistry,
        knownEnvironmentIds: options.knownEnvironmentIds,
      });
      issues.push(...defIssues);
      const def = input.definition as { id?: unknown } | null;
      if (typeof def?.id === 'string') {
        if (seen.has(def.id)) {
          issues.push({ file: input.source, field: 'id', expected: 'unique encounter id', actual: `duplicate '${def.id}'` });
        }
        seen.add(def.id);
      }
      if (defIssues.length === 0) entries.push(deepFreezeCopy(asEncounterDefinition(input.definition)));
    }
    if (issues.length > 0) throw new EncounterValidationError(issues);
    return new EncounterRegistry(entries);
  }

  get(id: string): EncounterDefinition {
    const entry = this.byId.get(id);
    if (!entry) {
      throw new Error(`Unknown encounter id '${id}' — registered encounters: ${[...this.byId.keys()].join(', ') || '(none)'}`);
    }
    return entry;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get ids(): readonly string[] {
    return [...this.byId.keys()];
  }

  /** Read-only list of all registered encounters (frozen entries, frozen array). */
  getAll(): readonly EncounterDefinition[] {
    return Object.freeze([...this.byId.values()]);
  }

  get size(): number {
    return this.byId.size;
  }

  /**
   * Encounters that may be selected right now. Pure function of the inputs —
   * no hidden state, so the scheduler and the director agree exactly.
   */
  eligibleFor(input: EligibilityInput): readonly EncounterDefinition[] {
    const out: EncounterDefinition[] = [];
    for (const def of this.byId.values()) {
      if (!def.environments.includes(input.environmentId)) continue;
      if (input.level < def.eligibility.minDifficulty || input.level > def.eligibility.maxDifficulty) continue;
      if (!def.eligibility.allowedPhases.includes(input.phase)) continue;
      if (input.sessionSec < def.eligibility.minSessionSec) continue;
      if (def.intensity.base > input.maxBaseIntensity) continue;
      if (def.characters.length > input.maxActiveCharacters) continue;
      const lastRun = input.lastEncounterAtSec.get(def.id);
      if (lastRun !== undefined && input.nowSec - lastRun < def.cooldownSec) continue;
      // Per-character cooldown: a character that just spawned may not be
      // pressured again immediately. Recovery encounters are exempt — they
      // are intensity-1 ambient beats, and reusing the calm character IS the
      // recovery (e.g. grandma reappearing as a calm cruise after her chase);
      // the encounter-level cooldownSec above still applies to them.
      if (def.type !== 'recovery') {
        let charCoolingDown = false;
        for (const c of def.characters) {
          const lastSpawn = input.lastCharacterSpawnAtSec.get(c);
          if (lastSpawn !== undefined && input.nowSec - lastSpawn < input.characterCooldownSec(c)) {
            charCoolingDown = true;
            break;
          }
        }
        if (charCoolingDown) continue;
      }
      out.push(def);
    }
    return Object.freeze(out);
  }
}

export { formatIssues };
