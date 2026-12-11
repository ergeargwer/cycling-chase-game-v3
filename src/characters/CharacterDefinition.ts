// CharacterDefinition — strongly typed, data-driven character contract (Phase 2).
// The player rider is NOT a chaser: it has no CharacterDefinition (rig cyclist_rig
// is player-only) and the registry rejects id 'rider'.
import { isRecord, type ValidationIssue } from './validation';
import { validateBehaviorProfile, type BehaviorProfile } from './behavior-profile';

export type SpawnPosition =
  | 'FRONT_FAR'
  | 'FRONT_SIDE'
  | 'REAR'
  | 'LEFT_ROADSIDE'
  | 'RIGHT_ROADSIDE'
  | 'BACKGROUND'
  | 'SKY'
  | 'SPECIAL_ENTRY';

export const SPAWN_POSITIONS: readonly SpawnPosition[] = [
  'FRONT_FAR',
  'FRONT_SIDE',
  'REAR',
  'LEFT_ROADSIDE',
  'RIGHT_ROADSIDE',
  'BACKGROUND',
  'SKY',
  'SPECIAL_ENTRY',
] as const;

export type EncounterType = 'ambient' | 'chase' | 'traffic' | 'multi' | 'special';

export const ENCOUNTER_TYPES: readonly EncounterType[] = ['ambient', 'chase', 'traffic', 'multi', 'special'] as const;

export type RigType = 'creature_sheet' | 'vehicle_rig';

/** Creature rig: sprite-sheet frames sliced from run/attack sheets. */
export interface CreatureRigSettings {
  type: 'creature_sheet';
  cellWidth: number;
  cellHeight: number;
  /** Frames per row in the sheets. */
  cols: number;
  runFrames: number;
  runFps: number;
  attackFrames: number;
  attackFps: number;
  /** Fraction of a cell's height the visible body occupies (Art Bible / v2 sheet spec). */
  contentHeightRatio: number;
  /** Fraction of a cell's height where the feet touch the ground. */
  baselineRatio: number;
}

/** Vehicle rig: chassis sprites + rotating wheels + optional beacon. */
export interface VehicleRigSettings {
  type: 'vehicle_rig';
  chassisChase: string;
  chassisAggressive: string;
  /** Optional second chase frame (e.g. foodpanda pedal alternation). */
  chassisAlt?: string;
  wheel: string;
  /** Wheel centre x as a fraction of chassis width from the left edge (0..1). */
  frontWheelXRatio: number;
  rearWheelXRatio: number;
  /** Wheel centre height above the ground as a fraction of display height (0..1). */
  wheelYRatio: number;
  /** Wheel radius as a fraction of display height (0..1). */
  wheelRadiusRatio: number;
  beacon: 'none' | 'amber' | 'red_blue';
}

export type RigSettings = CreatureRigSettings | VehicleRigSettings;

/** Animation names each rig can play (validated against behavior profiles). */
export const RIG_ANIMATIONS: Record<RigType, readonly string[]> = {
  creature_sheet: ['run', 'attack'],
  vehicle_rig: ['chase', 'aggressive', 'siren'],
};

export interface CharacterDefinition {
  id: string;
  name: string;
  shortName: string;
  role: 'chaser' | 'ambient';
  rigType: RigType;
  rig: RigSettings;
  assetKey: string;
  assets: { parts: string[] };
  behaviorProfile: string;
  threatLevel: number;
  allowedEnvironments: string[];
  encounterTypes: EncounterType[];
  display: { height: number; anchorX: number; anchorY: number };
  spawnRules: { allowedPositions: SpawnPosition[]; minDistance: number; cooldown: number };
  interactionTags: string[];
  audioProfile?: string | null;
}

export const CHARACTER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** ids that may never be registered as characters (player rider is not a chaser). */
export const RESERVED_CHARACTER_IDS: readonly string[] = ['rider'];

export interface CharacterDefinitionValidationOptions {
  knownEnvironmentIds: readonly string[];
  /** Returns true when `characters/modern/<id>/<part>` exists (asset manifest). Null skips the check. */
  assetExists?: ((assetPath: string) => boolean) | null;
  /** The behavior profile JSON paired with this definition (validated together). */
  behaviorProfileRaw?: unknown;
  behaviorProfileFile?: string;
}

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
 * Validate raw (untrusted) character-definition JSON. Returns issues; empty = valid.
 * Also validates the paired behavior profile when `behaviorProfileRaw` is supplied.
 */
export function validateCharacterDefinition(
  raw: unknown,
  file: string,
  options: CharacterDefinitionValidationOptions,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    return [{ file, field: '(root)', expected: 'character definition object', actual: String(raw) }];
  }
  checkNoUnknownKeys(
    raw,
    [
      'id', 'name', 'shortName', 'role', 'rigType', 'rig', 'assetKey', 'assets', 'behaviorProfile',
      'threatLevel', 'allowedEnvironments', 'encounterTypes', 'display', 'spawnRules',
      'interactionTags', 'audioProfile',
    ],
    file,
    '(root)',
    issues,
  );
  const id = raw.id;
  if (typeof id !== 'string' || !CHARACTER_ID_PATTERN.test(id)) {
    issues.push({ file, field: 'id', expected: 'pattern ^[a-z][a-z0-9-]*$', actual: String(id) });
  } else if (RESERVED_CHARACTER_IDS.includes(id)) {
    issues.push({ file, field: 'id', expected: "not a reserved id ('rider' is the player, not a chaser)", actual: id });
  }
  const nonEmptyString = (field: string): void => {
    if (typeof raw[field] !== 'string' || (raw[field] as string).length === 0) {
      issues.push({ file, field, expected: 'non-empty string', actual: String(raw[field]) });
    }
  };
  nonEmptyString('name');
  nonEmptyString('shortName');
  if (raw.role !== 'chaser' && raw.role !== 'ambient') {
    issues.push({ file, field: 'role', expected: 'chaser | ambient', actual: String(raw.role) });
  }
  if (raw.rigType !== 'creature_sheet' && raw.rigType !== 'vehicle_rig') {
    issues.push({ file, field: 'rigType', expected: 'creature_sheet | vehicle_rig', actual: String(raw.rigType) });
  }
  // Rig settings (discriminated union): rig.type must match rigType.
  let rigType: RigType | null = null;
  if (raw.rigType === 'creature_sheet' || raw.rigType === 'vehicle_rig') rigType = raw.rigType;
  if (!isRecord(raw.rig)) {
    issues.push({ file, field: 'rig', expected: 'rig settings object', actual: String(raw.rig) });
  } else if (rigType !== null) {
    const rig = raw.rig;
    if (rig.type !== rigType) {
      issues.push({ file, field: 'rig.type', expected: rigType, actual: String(rig.type) });
    }
    if (rigType === 'creature_sheet') {
      checkNoUnknownKeys(
        rig,
        ['type', 'cellWidth', 'cellHeight', 'cols', 'runFrames', 'runFps', 'attackFrames', 'attackFps', 'contentHeightRatio', 'baselineRatio'],
        file, 'rig', issues,
      );
      const posInt = (f: string): void => {
        if (typeof rig[f] !== 'number' || !Number.isInteger(rig[f]) || (rig[f] as number) <= 0) {
          issues.push({ file, field: `rig.${f}`, expected: 'integer > 0', actual: String(rig[f]) });
        }
      };
      const posNum = (f: string): void => {
        if (typeof rig[f] !== 'number' || !Number.isFinite(rig[f]) || (rig[f] as number) <= 0) {
          issues.push({ file, field: `rig.${f}`, expected: 'number > 0', actual: String(rig[f]) });
        }
      };
      posInt('cellWidth');
      posInt('cellHeight');
      posInt('cols');
      posInt('runFrames');
      posInt('attackFrames');
      posNum('runFps');
      posNum('attackFps');
      for (const f of ['contentHeightRatio', 'baselineRatio'] as const) {
        if (typeof rig[f] !== 'number' || !Number.isFinite(rig[f]) || (rig[f] as number) <= 0 || (rig[f] as number) > 1) {
          issues.push({ file, field: `rig.${f}`, expected: 'number in (0, 1]', actual: String(rig[f]) });
        }
      }
      if (typeof rig.runFrames === 'number' && typeof rig.cols === 'number' && rig.runFrames > rig.cols * 4) {
        issues.push({ file, field: 'rig.runFrames', expected: `<= cols * 4 (${rig.cols * 4})`, actual: String(rig.runFrames) });
      }
    } else {
      checkNoUnknownKeys(
        rig,
        ['type', 'chassisChase', 'chassisAggressive', 'chassisAlt', 'wheel', 'frontWheelXRatio', 'rearWheelXRatio', 'wheelYRatio', 'wheelRadiusRatio', 'beacon'],
        file, 'rig', issues,
      );
      for (const f of ['chassisChase', 'chassisAggressive', 'wheel'] as const) {
        if (typeof rig[f] !== 'string' || (rig[f] as string).length === 0) {
          issues.push({ file, field: `rig.${f}`, expected: 'non-empty string (asset file name)', actual: String(rig[f]) });
        }
      }
      if (rig.chassisAlt !== undefined && (typeof rig.chassisAlt !== 'string' || rig.chassisAlt.length === 0)) {
        issues.push({ file, field: 'rig.chassisAlt', expected: 'non-empty string (asset file name)', actual: String(rig.chassisAlt) });
      }
      for (const f of ['frontWheelXRatio', 'rearWheelXRatio', 'wheelYRatio', 'wheelRadiusRatio'] as const) {
        if (typeof rig[f] !== 'number' || !Number.isFinite(rig[f]) || (rig[f] as number) <= 0 || (rig[f] as number) > 1) {
          issues.push({ file, field: `rig.${f}`, expected: 'number in (0, 1]', actual: String(rig[f]) });
        }
      }
      if (!['none', 'amber', 'red_blue'].includes(String(rig.beacon))) {
        issues.push({ file, field: 'rig.beacon', expected: 'none | amber | red_blue', actual: String(rig.beacon) });
      }
    }
  }
  if (typeof raw.assetKey !== 'string' || !/^characters\/modern\/[a-z][a-z0-9-]*$/.test(raw.assetKey)) {
    issues.push({ file, field: 'assetKey', expected: 'pattern ^characters/modern/[a-z][a-z0-9-]*$', actual: String(raw.assetKey) });
  }
  if (!isRecord(raw.assets) || !Array.isArray(raw.assets.parts) || raw.assets.parts.length === 0) {
    issues.push({ file, field: 'assets.parts', expected: 'non-empty array of .png file names', actual: String(raw.assets) });
  } else {
    checkNoUnknownKeys(raw.assets, ['parts'], file, 'assets', issues);
    const seenParts = new Set<string>();
    for (let i = 0; i < raw.assets.parts.length; i++) {
      const part = raw.assets.parts[i] as unknown;
      if (typeof part !== 'string' || !/^[A-Za-z0-9._-]+\.png$/.test(part)) {
        issues.push({ file, field: `assets.parts[${i}]`, expected: 'file name ending .png, no path separators', actual: String(part) });
        continue;
      }
      if (seenParts.has(part)) {
        issues.push({ file, field: `assets.parts[${i}]`, expected: 'unique part file name', actual: `duplicate '${part}'` });
      }
      seenParts.add(part);
      if (options.assetExists && typeof raw.assetKey === 'string' && !options.assetExists(`${raw.assetKey}/${part}`)) {
        issues.push({
          file,
          field: `assets.parts[${i}]`,
          expected: `asset file to exist in the asset manifest`,
          actual: `missing '${raw.assetKey}/${part}'`,
        });
      }
    }
    // Rig-referenced part files must be listed in assets.parts.
    if (isRecord(raw.rig)) {
      const rigParts: string[] = [];
      if (raw.rigType === 'creature_sheet') rigParts.push('run-sheet.png', 'attack-sheet.png');
      else {
        for (const f of ['chassisChase', 'chassisAggressive', 'chassisAlt', 'wheel'] as const) {
          if (typeof raw.rig[f] === 'string') rigParts.push(raw.rig[f] as string);
        }
      }
      for (const p of rigParts) {
        if (!seenParts.has(p)) {
          issues.push({ file, field: 'assets.parts', expected: `to include rig-referenced part '${p}'`, actual: 'missing' });
        }
      }
    }
  }
  if (typeof raw.behaviorProfile !== 'string' || !/^behaviors\/[A-Za-z0-9._-]+\.json$/.test(raw.behaviorProfile)) {
    issues.push({ file, field: 'behaviorProfile', expected: 'pattern ^behaviors/<name>.json$', actual: String(raw.behaviorProfile) });
  }
  if (typeof raw.threatLevel !== 'number' || !Number.isInteger(raw.threatLevel) || raw.threatLevel < 1 || raw.threatLevel > 5) {
    issues.push({ file, field: 'threatLevel', expected: 'integer in 1..5', actual: String(raw.threatLevel) });
  }
  if (!Array.isArray(raw.allowedEnvironments) || raw.allowedEnvironments.length === 0) {
    issues.push({ file, field: 'allowedEnvironments', expected: 'non-empty array of environment ids', actual: String(raw.allowedEnvironments) });
  } else {
    for (let i = 0; i < raw.allowedEnvironments.length; i++) {
      const env = raw.allowedEnvironments[i] as unknown;
      if (typeof env !== 'string' || !options.knownEnvironmentIds.includes(env)) {
        issues.push({
          file,
          field: `allowedEnvironments[${i}]`,
          expected: `one of: ${options.knownEnvironmentIds.join(', ')}`,
          actual: String(env),
        });
      }
    }
  }
  if (!Array.isArray(raw.encounterTypes) || raw.encounterTypes.length === 0) {
    issues.push({ file, field: 'encounterTypes', expected: 'non-empty array', actual: String(raw.encounterTypes) });
  } else {
    for (let i = 0; i < raw.encounterTypes.length; i++) {
      if (!(ENCOUNTER_TYPES as readonly string[]).includes(String(raw.encounterTypes[i]))) {
        issues.push({
          file,
          field: `encounterTypes[${i}]`,
          expected: `one of: ${ENCOUNTER_TYPES.join(', ')}`,
          actual: String(raw.encounterTypes[i]),
        });
      }
    }
  }
  if (!isRecord(raw.display)) {
    issues.push({ file, field: 'display', expected: 'display object {height, anchorX, anchorY}', actual: String(raw.display) });
  } else {
    checkNoUnknownKeys(raw.display, ['height', 'anchorX', 'anchorY'], file, 'display', issues);
    if (typeof raw.display.height !== 'number' || !Number.isFinite(raw.display.height) || raw.display.height <= 0) {
      issues.push({ file, field: 'display.height', expected: 'number > 0', actual: String(raw.display.height) });
    }
    for (const f of ['anchorX', 'anchorY'] as const) {
      if (typeof raw.display[f] !== 'number' || !Number.isFinite(raw.display[f]) || raw.display[f] < 0 || raw.display[f] > 1) {
        issues.push({ file, field: `display.${f}`, expected: 'number in [0, 1]', actual: String(raw.display[f]) });
      }
    }
  }
  if (!isRecord(raw.spawnRules)) {
    issues.push({ file, field: 'spawnRules', expected: 'spawnRules object', actual: String(raw.spawnRules) });
  } else {
    checkNoUnknownKeys(raw.spawnRules, ['allowedPositions', 'minDistance', 'cooldown'], file, 'spawnRules', issues);
    if (!Array.isArray(raw.spawnRules.allowedPositions) || raw.spawnRules.allowedPositions.length === 0) {
      issues.push({ file, field: 'spawnRules.allowedPositions', expected: 'non-empty array', actual: String(raw.spawnRules.allowedPositions) });
    } else {
      for (let i = 0; i < raw.spawnRules.allowedPositions.length; i++) {
        if (!(SPAWN_POSITIONS as readonly string[]).includes(String(raw.spawnRules.allowedPositions[i]))) {
          issues.push({
            file,
            field: `spawnRules.allowedPositions[${i}]`,
            expected: `one of: ${SPAWN_POSITIONS.join(', ')}`,
            actual: String(raw.spawnRules.allowedPositions[i]),
          });
        }
      }
    }
    for (const f of ['minDistance', 'cooldown'] as const) {
      if (typeof raw.spawnRules[f] !== 'number' || !Number.isFinite(raw.spawnRules[f]) || raw.spawnRules[f] < 0) {
        issues.push({ file, field: `spawnRules.${f}`, expected: 'number >= 0', actual: String(raw.spawnRules[f]) });
      }
    }
  }
  if (!Array.isArray(raw.interactionTags)) {
    issues.push({ file, field: 'interactionTags', expected: 'array of strings', actual: String(raw.interactionTags) });
  } else {
    for (let i = 0; i < raw.interactionTags.length; i++) {
      if (typeof raw.interactionTags[i] !== 'string' || (raw.interactionTags[i] as string).length === 0) {
        issues.push({ file, field: `interactionTags[${i}]`, expected: 'non-empty string', actual: String(raw.interactionTags[i]) });
      }
    }
  }
  if (raw.audioProfile !== undefined && raw.audioProfile !== null && typeof raw.audioProfile !== 'string') {
    issues.push({ file, field: 'audioProfile', expected: 'string | null', actual: String(raw.audioProfile) });
  }
  // Paired behavior profile: must exist, validate, and its id must match the definition id.
  if (options.behaviorProfileRaw !== undefined) {
    const profileFile = options.behaviorProfileFile ?? `${file}:behaviorProfile`;
    const profileIssues = validateBehaviorProfile(
      options.behaviorProfileRaw,
      profileFile,
      { knownAnimations: rigType ? RIG_ANIMATIONS[rigType] : null },
    );
    issues.push(...profileIssues);
    if (isRecord(options.behaviorProfileRaw) && typeof id === 'string') {
      const profile = options.behaviorProfileRaw as unknown as { id?: unknown };
      if (typeof profile.id === 'string' && profile.id !== id) {
        issues.push({
          file: profileFile,
          field: 'id',
          expected: `to match the character definition id '${id}'`,
          actual: profile.id,
        });
      }
    }
  }
  return issues;
}

/** Narrow a validated definition to its typed form (call only when issues is empty). */
export function asCharacterDefinition(raw: unknown): CharacterDefinition {
  return raw as CharacterDefinition;
}

export function asBehaviorProfile(raw: unknown): BehaviorProfile {
  return raw as BehaviorProfile;
}
