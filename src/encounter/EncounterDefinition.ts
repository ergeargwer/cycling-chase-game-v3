// EncounterDefinition — strongly typed, data-driven encounter contract (Phase 3).
// An encounter says WHO spawns, WHERE, WHEN and HOW INTENSE — never HOW a
// character moves (that lives in Phase 2 behavior profiles) and never anything
// about trainer resistance (the encounter system only reads fitness data).
// JSON never executes code: all behaviour resolves through registered TS
// implementations; the validator below is the authoritative check at load time.
import type { CharacterRegistry } from '../characters/CharacterRegistry';
import type { SpawnPosition } from '../characters/CharacterDefinition';
import { formatIssues, isRecord, type ValidationIssue } from '../characters/validation';

export type DifficultyLevel = 1 | 2 | 3 | 4 | 5;

export type EncounterType = 'chase' | 'ambient' | 'traffic' | 'multi' | 'recovery';

export const ENCOUNTER_TYPES: readonly EncounterType[] = ['chase', 'ambient', 'traffic', 'multi', 'recovery'] as const;

/** Director phases from which an encounter may be selected (scheduling only). */
export type SchedulingPhase = 'CALM' | 'RECOVERY';

export type EncounterOutcome = 'completed' | 'early-exit' | 'failed' | 'aborted-environment' | 'stopped';

export interface SpawnPlanEntry {
  characterId: string;
  position: SpawnPosition;
  delaySec: number;
}

export interface EncounterDefinition {
  id: string;
  name: string;
  description: string;
  type: EncounterType;
  characters: string[];
  spawnPlan: SpawnPlanEntry[];
  environments: string[];
  weight: number;
  eligibility: {
    minDifficulty: DifficultyLevel;
    maxDifficulty: DifficultyLevel;
    minSessionSec: number;
    allowedPhases: SchedulingPhase[];
  };
  intensity: { base: number; peak: number; rampSec: number };
  duration: { minSec: number; maxSec: number };
  cooldownSec: number;
  warning: { required: boolean; leadSec: number };
  exitConditions: ('durationElapsed' | 'allCharactersExited')[];
  tags: string[];
}

export const ENCOUNTER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Minimum reaction window (seconds) before a high-intensity encounter spawns. */
export const MIN_WARNING_LEAD_SEC = 2.5;

/** Maximum characters in one encounter (shipped definitions use at most 2). */
export const MAX_CHARACTERS_PER_ENCOUNTER = 3;

export class EncounterValidationError extends Error {
  readonly issues: readonly ValidationIssue[];
  constructor(issues: readonly ValidationIssue[]) {
    super(`Encounter validation failed (${issues.length} issue(s)): ${formatIssues(issues)}`);
    this.name = 'EncounterValidationError';
    this.issues = issues;
  }
}

export interface EncounterDefinitionValidationOptions {
  characterRegistry: CharacterRegistry;
  knownEnvironmentIds: readonly string[];
}

const SPAWN_POSITIONS: readonly string[] = [
  'FRONT_FAR', 'FRONT_SIDE', 'REAR', 'LEFT_ROADSIDE', 'RIGHT_ROADSIDE', 'BACKGROUND', 'SKY', 'SPECIAL_ENTRY',
];

function checkNoUnknownKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  file: string,
  field: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      issues.push({ file, field: `${field}.${key}`, expected: `one of: ${allowed.join(', ')}`, actual: String(key) });
    }
  }
}

/**
 * Validate raw (untrusted) encounter-definition JSON, including cross-checks
 * against the CharacterRegistry. Returns issues; empty = valid. Never throws
 * on malformed input.
 */
export function validateEncounterDefinition(
  raw: unknown,
  file: string,
  options: EncounterDefinitionValidationOptions,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    return [{ file, field: '(root)', expected: 'encounter definition object', actual: String(raw) }];
  }
  checkNoUnknownKeys(
    raw,
    [
      'id', 'name', 'description', 'type', 'characters', 'spawnPlan', 'environments', 'weight',
      'eligibility', 'intensity', 'duration', 'cooldownSec', 'warning', 'exitConditions', 'tags',
    ],
    file, '(root)', issues,
  );
  const id = raw.id;
  if (typeof id !== 'string' || !ENCOUNTER_ID_PATTERN.test(id)) {
    issues.push({ file, field: 'id', expected: 'pattern ^[a-z][a-z0-9-]*$', actual: String(id) });
  }
  for (const f of ['name', 'description'] as const) {
    if (typeof raw[f] !== 'string' || (raw[f] as string).length === 0) {
      issues.push({ file, field: f, expected: 'non-empty string', actual: String(raw[f]) });
    }
  }
  const type = raw.type;
  if (typeof type !== 'string' || !(ENCOUNTER_TYPES as readonly string[]).includes(type)) {
    issues.push({ file, field: 'type', expected: `one of: ${ENCOUNTER_TYPES.join(', ')}`, actual: String(type) });
  }
  // --- characters -----------------------------------------------------------
  const characters: string[] = [];
  if (!Array.isArray(raw.characters) || raw.characters.length === 0 || raw.characters.length > MAX_CHARACTERS_PER_ENCOUNTER) {
    issues.push({
      file, field: 'characters',
      expected: `array of 1..${MAX_CHARACTERS_PER_ENCOUNTER} character ids`,
      actual: String(raw.characters),
    });
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < raw.characters.length; i++) {
      const c = raw.characters[i] as unknown;
      if (typeof c !== 'string' || c.length === 0) {
        issues.push({ file, field: `characters[${i}]`, expected: 'non-empty string', actual: String(c) });
        continue;
      }
      if (seen.has(c)) issues.push({ file, field: `characters[${i}]`, expected: 'unique character id', actual: `duplicate '${c}'` });
      seen.add(c);
      characters.push(c);
      if (!options.characterRegistry.has(c)) {
        issues.push({
          file, field: `characters[${i}]`,
          expected: `a registered character id (one of: ${options.characterRegistry.ids.join(', ') || '(none)'})`,
          actual: `unknown character '${c}'`,
        });
      }
    }
  }
  // --- environments (shared-environment rule) -------------------------------
  const environments: string[] = [];
  if (!Array.isArray(raw.environments) || raw.environments.length === 0) {
    issues.push({ file, field: 'environments', expected: 'non-empty array of environment ids', actual: String(raw.environments) });
  } else {
    for (let i = 0; i < raw.environments.length; i++) {
      const env = raw.environments[i] as unknown;
      if (typeof env !== 'string' || !options.knownEnvironmentIds.includes(env)) {
        issues.push({
          file, field: `environments[${i}]`,
          expected: `one of: ${options.knownEnvironmentIds.join(', ')}`,
          actual: String(env),
        });
        continue;
      }
      environments.push(env);
      // Every listed character must allow this environment.
      for (const c of characters) {
        if (!options.characterRegistry.has(c)) continue;
        const def = options.characterRegistry.get(c).definition;
        if (!def.allowedEnvironments.includes(env)) {
          issues.push({
            file, field: `environments[${i}]`,
            expected: `environment '${env}' to be allowed for character '${c}' (allows: ${def.allowedEnvironments.join(', ')})`,
            actual: `character '${c}' does not allow '${env}'`,
          });
        }
      }
    }
  }
  // --- type compatibility ----------------------------------------------------
  if (typeof type === 'string' && (ENCOUNTER_TYPES as readonly string[]).includes(type) && characters.length > 0) {
    for (const c of characters) {
      if (!options.characterRegistry.has(c)) continue;
      const def = options.characterRegistry.get(c).definition;
      const required = type === 'multi' ? 'chase' : type === 'recovery' ? 'ambient' : type;
      if (!def.encounterTypes.includes(required as never)) {
        issues.push({
          file, field: 'type',
          expected: `every character's encounterTypes to include '${required}' for type '${type}' (character '${c}' has: ${def.encounterTypes.join(', ')})`,
          actual: `character '${c}' does not support '${required}'`,
        });
      }
    }
  }
  // --- spawn plan ------------------------------------------------------------
  if (!Array.isArray(raw.spawnPlan) || raw.spawnPlan.length === 0) {
    issues.push({ file, field: 'spawnPlan', expected: 'non-empty array with one entry per character', actual: String(raw.spawnPlan) });
  } else {
    const planIds: string[] = [];
    const byPosition = new Map<string, number[]>();
    for (let i = 0; i < raw.spawnPlan.length; i++) {
      const entry = raw.spawnPlan[i] as unknown;
      if (!isRecord(entry)) {
        issues.push({ file, field: `spawnPlan[${i}]`, expected: 'spawn plan entry object', actual: String(entry) });
        continue;
      }
      checkNoUnknownKeys(entry, ['characterId', 'position', 'delaySec'], file, `spawnPlan[${i}]`, issues);
      const cid = entry.characterId;
      if (typeof cid !== 'string' || cid.length === 0) {
        issues.push({ file, field: `spawnPlan[${i}].characterId`, expected: 'non-empty string', actual: String(cid) });
      } else {
        planIds.push(cid);
        if (!characters.includes(cid)) {
          issues.push({
            file, field: `spawnPlan[${i}].characterId`,
            expected: `one of the encounter's characters (${characters.join(', ') || '(none)'})`,
            actual: `'${cid}' is not in characters`,
          });
        }
        if (typeof entry.position === 'string' && SPAWN_POSITIONS.includes(entry.position) && options.characterRegistry.has(cid)) {
          const def = options.characterRegistry.get(cid).definition;
          if (!def.spawnRules.allowedPositions.includes(entry.position as SpawnPosition)) {
            issues.push({
              file, field: `spawnPlan[${i}].position`,
              expected: `one of ${def.spawnRules.allowedPositions.join(', ')} for character '${cid}'`,
              actual: String(entry.position),
            });
          }
        } else if (typeof entry.position !== 'string' || !SPAWN_POSITIONS.includes(entry.position)) {
          issues.push({ file, field: `spawnPlan[${i}].position`, expected: `one of: ${SPAWN_POSITIONS.join(', ')}`, actual: String(entry.position) });
        }
        if (typeof entry.delaySec !== 'number' || !Number.isFinite(entry.delaySec) || entry.delaySec < 0) {
          issues.push({ file, field: `spawnPlan[${i}].delaySec`, expected: 'number >= 0', actual: String(entry.delaySec) });
        }
      }
      if (typeof entry.position === 'string' && typeof entry.delaySec === 'number') {
        const list = byPosition.get(entry.position) ?? [];
        list.push(entry.delaySec);
        byPosition.set(entry.position, list);
      }
    }
    // Plan must cover exactly the character set (same ids, no extras/omissions).
    const sortedPlan = [...planIds].sort();
    const sortedChars = [...characters].sort();
    if (sortedPlan.length !== sortedChars.length || sortedPlan.some((v, i) => v !== sortedChars[i])) {
      issues.push({
        file, field: 'spawnPlan',
        expected: `one entry per character (${sortedChars.join(', ') || '(none)'})`,
        actual: `plan covers (${sortedPlan.join(', ') || '(none)'})`,
      });
    }
    // Same-position entries must be staggered by >= 0.5 s.
    for (const [position, delays] of byPosition) {
      const sorted = [...delays].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] - sorted[i - 1] < 0.5) {
          issues.push({
            file, field: 'spawnPlan',
            expected: `entries sharing position '${position}' to be >= 0.5 s apart`,
            actual: `delays ${sorted.join(', ')} are too close`,
          });
        }
      }
    }
  }
  // --- weight -----------------------------------------------------------------
  if (typeof raw.weight !== 'number' || !Number.isFinite(raw.weight) || raw.weight <= 0) {
    issues.push({ file, field: 'weight', expected: 'number > 0', actual: String(raw.weight) });
  }
  // --- eligibility -------------------------------------------------------------
  if (!isRecord(raw.eligibility)) {
    issues.push({ file, field: 'eligibility', expected: 'eligibility object', actual: String(raw.eligibility) });
  } else {
    checkNoUnknownKeys(raw.eligibility, ['minDifficulty', 'maxDifficulty', 'minSessionSec', 'allowedPhases'], file, 'eligibility', issues);
    const minD = raw.eligibility.minDifficulty;
    const maxD = raw.eligibility.maxDifficulty;
    if (typeof minD !== 'number' || !Number.isInteger(minD) || minD < 1 || minD > 5) {
      issues.push({ file, field: 'eligibility.minDifficulty', expected: 'integer in 1..5', actual: String(minD) });
    }
    if (typeof maxD !== 'number' || !Number.isInteger(maxD) || maxD < 1 || maxD > 5) {
      issues.push({ file, field: 'eligibility.maxDifficulty', expected: 'integer in 1..5', actual: String(maxD) });
    }
    if (typeof minD === 'number' && typeof maxD === 'number' && minD > maxD) {
      issues.push({ file, field: 'eligibility', expected: 'minDifficulty <= maxDifficulty', actual: `${String(minD)} > ${String(maxD)}` });
    }
    if (typeof raw.eligibility.minSessionSec !== 'number' || !Number.isFinite(raw.eligibility.minSessionSec) || raw.eligibility.minSessionSec < 0) {
      issues.push({ file, field: 'eligibility.minSessionSec', expected: 'number >= 0', actual: String(raw.eligibility.minSessionSec) });
    }
    if (!Array.isArray(raw.eligibility.allowedPhases) || raw.eligibility.allowedPhases.length === 0) {
      issues.push({ file, field: 'eligibility.allowedPhases', expected: "non-empty array ⊆ ['CALM', 'RECOVERY']", actual: String(raw.eligibility.allowedPhases) });
    } else {
      for (let i = 0; i < raw.eligibility.allowedPhases.length; i++) {
        const p = raw.eligibility.allowedPhases[i] as unknown;
        if (p !== 'CALM' && p !== 'RECOVERY') {
          issues.push({ file, field: `eligibility.allowedPhases[${i}]`, expected: 'CALM | RECOVERY', actual: String(p) });
        }
      }
    }
  }
  // --- intensity / duration / cooldown / warning / exit -------------------------
  if (!isRecord(raw.intensity)) {
    issues.push({ file, field: 'intensity', expected: 'intensity object {base, peak, rampSec}', actual: String(raw.intensity) });
  } else {
    checkNoUnknownKeys(raw.intensity, ['base', 'peak', 'rampSec'], file, 'intensity', issues);
    for (const f of ['base', 'peak'] as const) {
      if (typeof raw.intensity[f] !== 'number' || !Number.isInteger(raw.intensity[f]) || raw.intensity[f] < 1 || raw.intensity[f] > 5) {
        issues.push({ file, field: `intensity.${f}`, expected: 'integer in 1..5', actual: String(raw.intensity[f]) });
      }
    }
    if (typeof raw.intensity.base === 'number' && typeof raw.intensity.peak === 'number' && raw.intensity.peak < raw.intensity.base) {
      issues.push({ file, field: 'intensity', expected: 'peak >= base', actual: `base ${String(raw.intensity.base)} > peak ${String(raw.intensity.peak)}` });
    }
    if (typeof raw.intensity.rampSec !== 'number' || !Number.isFinite(raw.intensity.rampSec) || raw.intensity.rampSec < 0) {
      issues.push({ file, field: 'intensity.rampSec', expected: 'number >= 0', actual: String(raw.intensity.rampSec) });
    }
  }
  let durationMinSec: number | null = null;
  if (!isRecord(raw.duration)) {
    issues.push({ file, field: 'duration', expected: 'duration object {minSec, maxSec}', actual: String(raw.duration) });
  } else {
    checkNoUnknownKeys(raw.duration, ['minSec', 'maxSec'], file, 'duration', issues);
    if (typeof raw.duration.minSec !== 'number' || !Number.isFinite(raw.duration.minSec) || raw.duration.minSec < 3) {
      issues.push({ file, field: 'duration.minSec', expected: 'number >= 3', actual: String(raw.duration.minSec) });
    } else {
      durationMinSec = raw.duration.minSec;
    }
    if (typeof raw.duration.maxSec !== 'number' || !Number.isFinite(raw.duration.maxSec) || raw.duration.maxSec > 60) {
      issues.push({ file, field: 'duration.maxSec', expected: 'number in [minSec, 60]', actual: String(raw.duration.maxSec) });
    } else if (typeof raw.duration.minSec === 'number' && raw.duration.maxSec < raw.duration.minSec) {
      issues.push({ file, field: 'duration', expected: 'maxSec >= minSec', actual: `minSec ${String(raw.duration.minSec)} > maxSec ${String(raw.duration.maxSec)}` });
    }
  }
  if (isRecord(raw.intensity) && durationMinSec !== null && typeof raw.intensity.rampSec === 'number' && raw.intensity.rampSec > durationMinSec) {
    issues.push({ file, field: 'intensity.rampSec', expected: `<= duration.minSec (${durationMinSec})`, actual: String(raw.intensity.rampSec) });
  }
  if (typeof raw.cooldownSec !== 'number' || !Number.isFinite(raw.cooldownSec) || raw.cooldownSec < 5) {
    issues.push({ file, field: 'cooldownSec', expected: 'number >= 5', actual: String(raw.cooldownSec) });
  }
  if (!isRecord(raw.warning)) {
    issues.push({ file, field: 'warning', expected: 'warning object {required, leadSec}', actual: String(raw.warning) });
  } else {
    checkNoUnknownKeys(raw.warning, ['required', 'leadSec'], file, 'warning', issues);
    if (typeof raw.warning.required !== 'boolean') {
      issues.push({ file, field: 'warning.required', expected: 'boolean', actual: String(raw.warning.required) });
    }
    if (typeof raw.warning.leadSec !== 'number' || !Number.isFinite(raw.warning.leadSec) || raw.warning.leadSec < 0) {
      issues.push({ file, field: 'warning.leadSec', expected: 'number >= 0', actual: String(raw.warning.leadSec) });
    } else if (raw.warning.required === true && raw.warning.leadSec < MIN_WARNING_LEAD_SEC) {
      issues.push({
        file, field: 'warning.leadSec',
        expected: `>= ${MIN_WARNING_LEAD_SEC} when warning is required (minimum reaction window)`,
        actual: String(raw.warning.leadSec),
      });
    } else if (raw.warning.required === false && raw.warning.leadSec !== 0) {
      issues.push({ file, field: 'warning.leadSec', expected: '0 when warning is not required', actual: String(raw.warning.leadSec) });
    }
  }
  if (!Array.isArray(raw.exitConditions) || raw.exitConditions.length === 0) {
    issues.push({ file, field: 'exitConditions', expected: "non-empty array ⊆ ['durationElapsed', 'allCharactersExited']", actual: String(raw.exitConditions) });
  } else {
    for (let i = 0; i < raw.exitConditions.length; i++) {
      const c = raw.exitConditions[i] as unknown;
      if (c !== 'durationElapsed' && c !== 'allCharactersExited') {
        issues.push({ file, field: `exitConditions[${i}]`, expected: 'durationElapsed | allCharactersExited', actual: String(c) });
      }
    }
    if (!raw.exitConditions.includes('durationElapsed')) {
      issues.push({ file, field: 'exitConditions', expected: "to include 'durationElapsed' (every encounter ends by time)", actual: String(raw.exitConditions) });
    }
  }
  if (!Array.isArray(raw.tags)) {
    issues.push({ file, field: 'tags', expected: 'array of strings', actual: String(raw.tags) });
  } else {
    for (let i = 0; i < raw.tags.length; i++) {
      if (typeof raw.tags[i] !== 'string' || (raw.tags[i] as string).length === 0) {
        issues.push({ file, field: `tags[${i}]`, expected: 'non-empty string', actual: String(raw.tags[i]) });
      }
    }
  }
  return issues;
}

/** Narrow a validated definition to its typed form (call only when issues is empty). */
export function asEncounterDefinition(raw: unknown): EncounterDefinition {
  return raw as EncounterDefinition;
}
