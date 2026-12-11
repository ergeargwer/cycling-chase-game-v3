// CharacterRegistry — validated, read-only registry of character definitions
// (Phase 2). Callers cannot mutate shared JSON: definitions and profiles are
// deep-copied and frozen at load time. Any invalid definition/profile aborts
// the load loudly — nothing is silently skipped.
import {
  asBehaviorProfile,
  asCharacterDefinition,
  validateCharacterDefinition,
  type CharacterDefinition,
} from './CharacterDefinition';
import type { BehaviorProfile } from './behavior-profile';
import { CharacterValidationError, formatIssues, type ValidationIssue } from './validation';

export interface RegistryEntryInput {
  /** Human-readable source label used in error messages, e.g. 'shiba.json'. */
  source: string;
  definition: unknown;
  behaviorProfile: unknown;
  behaviorProfileSource: string;
}

export interface RegistryOptions {
  knownEnvironmentIds: readonly string[];
  assetExists?: ((assetPath: string) => boolean) | null;
}

export interface RegisteredCharacter {
  readonly definition: CharacterDefinition;
  readonly behaviorProfile: BehaviorProfile;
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

export class CharacterRegistry {
  private readonly byId = new Map<string, RegisteredCharacter>();

  private constructor(entries: readonly RegisteredCharacter[]) {
    for (const entry of entries) this.byId.set(entry.definition.id, entry);
  }

  static fromEntries(inputs: readonly RegistryEntryInput[], options: RegistryOptions): CharacterRegistry {
    const issues: ValidationIssue[] = [];
    const seen = new Set<string>();
    const entries: RegisteredCharacter[] = [];
    for (const input of inputs) {
      const defIssues = validateCharacterDefinition(input.definition, input.source, {
        knownEnvironmentIds: options.knownEnvironmentIds,
        assetExists: options.assetExists ?? null,
        behaviorProfileRaw: input.behaviorProfile,
        behaviorProfileFile: input.behaviorProfileSource,
      });
      issues.push(...defIssues);
      const def = input.definition as { id?: unknown } | null;
      if (typeof def?.id === 'string') {
        if (seen.has(def.id)) {
          issues.push({
            file: input.source,
            field: 'id',
            expected: 'unique character id',
            actual: `duplicate '${def.id}'`,
          });
        }
        seen.add(def.id);
      }
      if (defIssues.length === 0) {
        entries.push({
          definition: deepFreezeCopy(asCharacterDefinition(input.definition)),
          behaviorProfile: deepFreezeCopy(asBehaviorProfile(input.behaviorProfile)),
        });
      }
    }
    if (issues.length > 0) throw new CharacterValidationError(issues);
    return new CharacterRegistry(entries);
  }

  get(id: string): RegisteredCharacter {
    const entry = this.byId.get(id);
    if (!entry) {
      throw new Error(
        `Unknown character id '${id}' — registered characters: ${[...this.byId.keys()].join(', ') || '(none)'}`,
      );
    }
    return entry;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get ids(): readonly string[] {
    return [...this.byId.keys()];
  }

  /** Read-only list of all registered characters (frozen entries, frozen array). */
  getAll(): readonly RegisteredCharacter[] {
    return Object.freeze([...this.byId.values()]);
  }

  get size(): number {
    return this.byId.size;
  }
}

export { formatIssues };
