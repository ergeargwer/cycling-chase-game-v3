// Audio profiles — data-driven table for AudioManager (Phase 5).
// Source of truth is src/config/audio/audio-profiles.json; this module
// validates it and exposes it as typed data. No character ids and no
// encounter ids appear here: keys are generic event ids only.
// A character definition's `audioProfile` names one of these keys.
import profilesJson from '../config/audio/audio-profiles.json';

export type AudioCategory =
  | 'ambience'
  | 'appearance'
  | 'chase'
  | 'overtake'
  | 'warning'
  | 'peak'
  | 'recovery'
  | 'ui';

export interface ToneSpec {
  type: 'sine' | 'triangle' | 'sawtooth' | 'square';
  freqStart: number;
  freqEnd: number;
  durationSec: number;
  gain: number;
  delaySec: number;
}

export interface AudioProfile {
  id: string;
  category: AudioCategory;
  /** 1 (lowest) – 5 (highest). Used by the priority / voice-limit logic. */
  priority: number;
  /** Minimum ms between two plays of this profile (0 = no throttle). */
  throttleMs: number;
  loop: boolean;
  fadeSec: number;
  tones: ToneSpec[];
}

export interface AudioProfileValidationIssue {
  profileId: string;
  message: string;
}

const CATEGORIES: readonly string[] = [
  'ambience', 'appearance', 'chase', 'overtake', 'warning', 'peak', 'recovery', 'ui',
];
const TONE_TYPES: readonly string[] = ['sine', 'triangle', 'sawtooth', 'square'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validate raw profile JSON. Returns issues; empty = valid. Never throws. */
export function validateAudioProfiles(raw: unknown): AudioProfileValidationIssue[] {
  const issues: AudioProfileValidationIssue[] = [];
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) {
    return [{ profileId: '(root)', message: 'expected { profiles: [...] }' }];
  }
  const seen = new Set<string>();
  for (const p of raw.profiles) {
    const id = isRecord(p) && typeof p.id === 'string' ? p.id : '(missing id)';
    if (seen.has(id)) issues.push({ profileId: id, message: 'duplicate profile id' });
    seen.add(id);
    if (!isRecord(p)) {
      issues.push({ profileId: id, message: 'profile is not an object' });
      continue;
    }
    if (typeof p.id !== 'string' || p.id.length === 0) issues.push({ profileId: id, message: 'id must be a non-empty string' });
    if (typeof p.category !== 'string' || !CATEGORIES.includes(p.category)) {
      issues.push({ profileId: id, message: `category must be one of ${CATEGORIES.join(', ')}` });
    }
    if (typeof p.priority !== 'number' || p.priority < 1 || p.priority > 5) {
      issues.push({ profileId: id, message: 'priority must be 1–5' });
    }
    if (typeof p.throttleMs !== 'number' || p.throttleMs < 0) {
      issues.push({ profileId: id, message: 'throttleMs must be >= 0' });
    }
    if (typeof p.loop !== 'boolean') issues.push({ profileId: id, message: 'loop must be boolean' });
    if (typeof p.fadeSec !== 'number' || p.fadeSec < 0) {
      issues.push({ profileId: id, message: 'fadeSec must be >= 0' });
    }
    if (!Array.isArray(p.tones) || p.tones.length === 0) {
      issues.push({ profileId: id, message: 'tones must be a non-empty array' });
      continue;
    }
    for (const t of p.tones) {
      if (!isRecord(t)) {
        issues.push({ profileId: id, message: 'tone is not an object' });
        continue;
      }
      if (typeof t.type !== 'string' || !TONE_TYPES.includes(t.type)) {
        issues.push({ profileId: id, message: `tone type must be one of ${TONE_TYPES.join(', ')}` });
      }
      for (const f of ['freqStart', 'freqEnd', 'durationSec', 'gain', 'delaySec'] as const) {
        if (typeof t[f] !== 'number' || !Number.isFinite(t[f])) {
          issues.push({ profileId: id, message: `tone.${f} must be a finite number` });
        }
      }
      if (typeof t.freqStart === 'number' && t.freqStart <= 0) {
        issues.push({ profileId: id, message: 'tone.freqStart must be > 0' });
      }
      if (typeof t.durationSec === 'number' && t.durationSec <= 0) {
        issues.push({ profileId: id, message: 'tone.durationSec must be > 0' });
      }
    }
  }
  return issues;
}

function toProfile(p: Record<string, unknown>): AudioProfile {
  return {
    id: p.id as string,
    category: p.category as AudioCategory,
    priority: p.priority as number,
    throttleMs: p.throttleMs as number,
    loop: p.loop as boolean,
    fadeSec: p.fadeSec as number,
    tones: (p.tones as Record<string, unknown>[]).map((t) => ({
      type: t.type as ToneSpec['type'],
      freqStart: t.freqStart as number,
      freqEnd: t.freqEnd as number,
      durationSec: t.durationSec as number,
      gain: t.gain as number,
      delaySec: t.delaySec as number,
    })),
  };
}

/** Load the bundled profiles. Throws on invalid data (fail fast at boot,
 *  before any session starts); AudioManager itself never throws on a
 *  missing/unknown profile id at play time. */
export function loadAudioProfiles(): Map<string, AudioProfile> {
  const issues = validateAudioProfiles(profilesJson);
  if (issues.length > 0) {
    throw new Error(
      `Audio profile validation failed: ${issues.map((i) => `${i.profileId}: ${i.message}`).join('; ')}`,
    );
  }
  const map = new Map<string, AudioProfile>();
  for (const p of (profilesJson as { profiles: Record<string, unknown>[] }).profiles) {
    map.set(p.id as string, toProfile(p));
  }
  return map;
}

/** All bundled profile ids (for diagnostics / tests). */
export function bundledProfileIds(): string[] {
  return (profilesJson as { profiles: { id: string }[] }).profiles.map((p) => p.id);
}
