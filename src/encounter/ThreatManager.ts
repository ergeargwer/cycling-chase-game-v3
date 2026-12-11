// ThreatManager — pure rules over (encounter definition, difficulty level).
// No state, no I/O: given a definition and a level it answers the safety
// questions — is a warning required, how long must the reaction window be,
// and what does this level allow. The difficulty caps live here so the
// scheduler, the registry filter and the director all read one table.
import type { DifficultyLevel, EncounterDefinition } from './EncounterDefinition';
import { MIN_WARNING_LEAD_SEC } from './EncounterDefinition';

export interface DifficultyCaps {
  /** Highest base intensity an encounter may have at this level. */
  maxBaseIntensity: number;
  /** Most characters that may be active at once at this level. */
  maxActiveCharacters: number;
  /** Minimum gap (seconds) between major encounters at this level. */
  minGapSec: number;
}

/** Indexed by level-1. Higher power never means unlimited spawning: the caps
 *  grow slowly and the encounter count stays bounded at every level. */
const CAPS_BY_LEVEL: readonly DifficultyCaps[] = [
  { maxBaseIntensity: 2, maxActiveCharacters: 1, minGapSec: 25 }, // D1
  { maxBaseIntensity: 3, maxActiveCharacters: 2, minGapSec: 20 }, // D2
  { maxBaseIntensity: 3, maxActiveCharacters: 2, minGapSec: 16 }, // D3
  { maxBaseIntensity: 4, maxActiveCharacters: 2, minGapSec: 14 }, // D4
  { maxBaseIntensity: 5, maxActiveCharacters: 2, minGapSec: 12 }, // D5
];

export function capsForLevel(level: DifficultyLevel): DifficultyCaps {
  return CAPS_BY_LEVEL[level - 1];
}

/** Effective peak intensity of a definition at a level (definitions whose
 *  base exceeds the level cap are ineligible, so the peak is never raised). */
export function effectivePeakIntensity(definition: EncounterDefinition): number {
  return definition.intensity.peak;
}

/**
 * A warning is required when the author asked for one OR when the encounter
 * is high-intensity (peak >= 4). Safety beats authoring: a peak-4+ encounter
 * can never spawn without an anticipation phase, even if the JSON says
 * `warning.required: false`.
 */
export function warningRequired(definition: EncounterDefinition): boolean {
  return definition.warning.required || definition.intensity.peak >= 4;
}

/** Reaction window in seconds: 0 when no warning, otherwise at least the
 *  minimum (2.5 s) and at least what the author requested. */
export function warningLeadSec(definition: EncounterDefinition): number {
  if (!warningRequired(definition)) return 0;
  return Math.max(MIN_WARNING_LEAD_SEC, definition.warning.leadSec);
}

/** PEAK phase exists only for encounters with a real high-intensity window. */
export function hasPeakPhase(definition: EncounterDefinition): boolean {
  return effectivePeakIntensity(definition) >= 3;
}
