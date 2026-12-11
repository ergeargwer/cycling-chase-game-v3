// EncounterScheduler — eligibility filtering + weighted selection + cooldown
// bookkeeping (Phase 3). Deterministic: all randomness comes from the injected
// seeded RNG, all time from the dt passed to tick(). The scheduler never
// spawns anything itself — it only answers "which encounter, if any, now?".
import { capsForLevel } from './ThreatManager';
import type { DifficultyLevel, EncounterDefinition, SchedulingPhase } from './EncounterDefinition';
import type { EncounterRegistry } from './EncounterRegistry';
import { SeededRng } from './rng';

export interface SchedulerTickInput {
  environmentId: string;
  level: DifficultyLevel;
  phase: SchedulingPhase;
  sessionSec: number;
  characterCooldownSec: (characterId: string) => number;
}

export class EncounterScheduler {
  private readonly registry: EncounterRegistry;
  private readonly rng: SeededRng;
  private readonly lastEncounterAtSec = new Map<string, number>();
  private readonly lastCharacterSpawnAtSec = new Map<string, number>();
  private nowSec = 0;
  private timeToNextSec: number;

  constructor(registry: EncounterRegistry, seed: number, initialDelaySec?: number) {
    this.registry = registry;
    this.rng = new SeededRng(seed);
    this.timeToNextSec = initialDelaySec ?? 8;
  }

  get timeToNext(): number {
    return this.timeToNextSec;
  }

  get clock(): number {
    return this.nowSec;
  }

  get lastEncounterAt(): ReadonlyMap<string, number> {
    return this.lastEncounterAtSec;
  }

  get lastCharacterSpawnAt(): ReadonlyMap<string, number> {
    return this.lastCharacterSpawnAtSec;
  }

  reset(initialDelaySec?: number): void {
    this.nowSec = 0;
    this.lastEncounterAtSec.clear();
    this.lastCharacterSpawnAtSec.clear();
    this.timeToNextSec = initialDelaySec ?? 8;
  }

  /** Advance the scheduler's monotonic clock (called every director update,
   *  including while an encounter is active, so cooldowns stay honest). */
  advance(dtSec: number): void {
    if (!(dtSec >= 0) || !Number.isFinite(dtSec)) return;
    this.nowSec += dtSec;
  }

  /** Eligible encounters right now (pure filter; also used by the director for forced requests). */
  eligible(input: SchedulerTickInput): readonly EncounterDefinition[] {
    const caps = capsForLevel(input.level);
    return this.registry.eligibleFor({
      environmentId: input.environmentId,
      level: input.level,
      phase: input.phase,
      sessionSec: input.sessionSec,
      nowSec: this.nowSec,
      lastEncounterAtSec: this.lastEncounterAtSec,
      lastCharacterSpawnAtSec: this.lastCharacterSpawnAtSec,
      characterCooldownSec: input.characterCooldownSec,
      maxBaseIntensity: caps.maxBaseIntensity,
      maxActiveCharacters: caps.maxActiveCharacters,
    });
  }

  /**
   * Advance the countdown. When it fires, pick one eligible encounter by
   * weight (seeded RNG) and return it; otherwise return null. After a pick
   * the countdown restarts at a fresh seeded gap; when nothing is eligible
   * it retries after a short delay instead of a full gap.
   */
  tick(dtSec: number, input: SchedulerTickInput): EncounterDefinition | null {
    if (!(dtSec >= 0) || !Number.isFinite(dtSec)) return null;
    this.timeToNextSec -= dtSec;
    if (this.timeToNextSec > 0) return null;
    const eligible = this.eligible(input);
    if (eligible.length === 0) {
      this.timeToNextSec = 5; // retry soon; do not burn a full gap on nothing
      return null;
    }
    const picked = this.rng.pickWeighted(eligible.map((d) => ({ value: d, weight: d.weight })));
    const caps = capsForLevel(input.level);
    this.timeToNextSec = this.rng.range(caps.minGapSec, caps.minGapSec + 13);
    return picked;
  }

  /** Record that an encounter started (its characters count as spawned now). */
  recordEncounterStarted(definition: EncounterDefinition): void {
    this.lastEncounterAtSec.set(definition.id, this.nowSec);
    for (const c of definition.characters) this.lastCharacterSpawnAtSec.set(c, this.nowSec);
  }

  /** Test hook: pretend an encounter ran at a given clock time. */
  debugMarkEncounterRun(encounterId: string, atSec: number): void {
    this.lastEncounterAtSec.set(encounterId, atSec);
  }

  /** Test hook: pretend a character spawned at a given clock time. */
  debugMarkCharacterSpawn(characterId: string, atSec: number): void {
    this.lastCharacterSpawnAtSec.set(characterId, atSec);
  }
}
