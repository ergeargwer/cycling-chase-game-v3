// AdaptiveDifficulty — D1..D5 level machine from fitness snapshots (Phase 3).
// Pure TypeScript: no Pixi, no DOM, no timers, no trainer writes. All time
// comes from the dt passed to sample(). The level gates *content* (which
// encounters are eligible, how intense, how often) — never trainer resistance.
//
// Rules:
// - Start D2 (deterministic fallback baseline).
// - Degraded data (stale snapshot, or no live source): level is forced to D2
//   and step-ups are suspended until 10 s of fresh data have been seen.
//   Missing heart rate is NOT degraded: HR is only a confidence signal, never
//   a difficulty input (no max-HR is known, so HR must not drive the level).
// - Step up (+1, max D5): 30 s average power/target >= 1.15 AND average
//   cadence >= 75, at least 30 s since the last change, < 4 encounters in the
//   last 5 minutes. At most one step per evaluation.
// - Step down (-1, min D1): 20 s average power/target < 0.65, at least 15 s
//   since the last change. A power drop never punishes the player: stepping
//   down only reduces encounter intensity/frequency.
import { capsForLevel, type DifficultyCaps } from './ThreatManager';
import type { DifficultyLevel, EncounterOutcome } from './EncounterDefinition';
import type { FitnessSnapshot } from '../fitness/FitnessState';

const RING_SIZE = 60; // 1 Hz samples, 60 s of history
const FRESH_RECOVERY_SEC = 10; // fresh data needed before leaving degraded mode
const STEP_UP_WINDOW_SEC = 30;
const STEP_DOWN_WINDOW_SEC = 20;
const STEP_UP_MIN_INTERVAL_SEC = 30;
const STEP_DOWN_MIN_INTERVAL_SEC = 15;
const STEP_UP_MIN_CADENCE = 75;
const STEP_UP_MIN_POWER_RATIO = 1.15;
const STEP_DOWN_MAX_POWER_RATIO = 0.65;
const MAX_HISTORY_ENTRIES = 16;
const RECENT_ENCOUNTER_WINDOW_SEC = 300;
const RECENT_ENCOUNTER_LIMIT = 4;

interface EncounterHistoryEntry {
  encounterId: string;
  outcome: EncounterOutcome;
  atSec: number;
}

export class AdaptiveDifficulty {
  private level: DifficultyLevel = 2;
  private readonly ringPowerRatio = new Array<number>(RING_SIZE).fill(0);
  private readonly ringCadence = new Array<number>(RING_SIZE).fill(0);
  private ringIndex = 0;
  private ringCount = 0;
  private evalAccumulatorSec = 0;
  private elapsedSec = 0;
  private lastChangeAtSec = -STEP_UP_MIN_INTERVAL_SEC;
  private degraded = false;
  private freshSinceSec: number | null = null;
  private readonly history: EncounterHistoryEntry[] = [];

  get currentLevel(): DifficultyLevel {
    return this.level;
  }

  get isDegraded(): boolean {
    return this.degraded;
  }

  get caps(): DifficultyCaps {
    return capsForLevel(this.level);
  }

  get elapsed(): number {
    return this.elapsedSec;
  }

  /** Test/dev hook: place the level directly (bypasses the step rules). */
  debugSetLevel(level: DifficultyLevel): void {
    this.level = level;
    this.lastChangeAtSec = this.elapsedSec;
  }

  reset(): void {
    this.level = 2;
    this.ringPowerRatio.fill(0);
    this.ringCadence.fill(0);
    this.ringIndex = 0;
    this.ringCount = 0;
    this.evalAccumulatorSec = 0;
    this.elapsedSec = 0;
    this.lastChangeAtSec = -STEP_UP_MIN_INTERVAL_SEC;
    this.degraded = false;
    this.freshSinceSec = null;
    this.history.length = 0;
  }

  recordEncounterOutcome(encounterId: string, outcome: EncounterOutcome): void {
    this.history.push({ encounterId, outcome, atSec: this.elapsedSec });
    if (this.history.length > MAX_HISTORY_ENTRIES) this.history.shift();
  }

  recentEncounterCount(windowSec: number): number {
    const cutoff = this.elapsedSec - windowSec;
    let n = 0;
    for (const h of this.history) if (h.atSec >= cutoff) n++;
    return n;
  }

  get historyLength(): number {
    return this.history.length;
  }

  /**
   * Feed one frame's snapshot. Evaluation runs at 1 Hz; the returned level is
   * the level after any evaluation that ran on this call.
   */
  sample(snapshot: FitnessSnapshot, dtSec: number): DifficultyLevel {
    if (!(dtSec >= 0) || !Number.isFinite(dtSec)) return this.level;
    this.elapsedSec += dtSec;
    const fresh = !snapshot.isStale && snapshot.isConnected;
    if (!fresh) {
      this.degraded = true;
      this.freshSinceSec = null;
      if (this.level !== 2) this.level = 2;
      // Degraded samples are not recorded: never learn from stale data.
      return this.level;
    }
    if (this.degraded) {
      if (this.freshSinceSec === null) this.freshSinceSec = this.elapsedSec;
      if (this.elapsedSec - this.freshSinceSec < FRESH_RECOVERY_SEC) return this.level;
      this.degraded = false;
      this.freshSinceSec = null;
    }
    // Record one sample per whole second (accumulator; dt is the frame delta).
    this.evalAccumulatorSec += dtSec;
    while (this.evalAccumulatorSec >= 1) {
      this.evalAccumulatorSec -= 1;
      const target = Math.max(1, snapshot.targetPower);
      this.ringPowerRatio[this.ringIndex] = snapshot.power / target;
      this.ringCadence[this.ringIndex] = snapshot.cadence;
      this.ringIndex = (this.ringIndex + 1) % RING_SIZE;
      if (this.ringCount < RING_SIZE) this.ringCount++;
      this.evaluate();
    }
    return this.level;
  }

  private averageLast(seconds: number, ring: readonly number[]): number {
    const n = Math.min(seconds, this.ringCount);
    if (n === 0) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += ring[(this.ringIndex - 1 - i + RING_SIZE * 2) % RING_SIZE];
    }
    return sum / n;
  }

  private evaluate(): void {
    const sinceChange = this.elapsedSec - this.lastChangeAtSec;
    // Step up: sustained strong riding, cadence kept up, not too soon, not
    // too many recent encounters. Never more than +1 per evaluation.
    if (
      this.level < 5 &&
      sinceChange >= STEP_UP_MIN_INTERVAL_SEC &&
      this.ringCount >= STEP_UP_WINDOW_SEC &&
      this.averageLast(STEP_UP_WINDOW_SEC, this.ringPowerRatio) >= STEP_UP_MIN_POWER_RATIO &&
      this.averageLast(STEP_UP_WINDOW_SEC, this.ringCadence) >= STEP_UP_MIN_CADENCE &&
      this.recentEncounterCount(RECENT_ENCOUNTER_WINDOW_SEC) < RECENT_ENCOUNTER_LIMIT
    ) {
      this.level = (this.level + 1) as DifficultyLevel;
      this.lastChangeAtSec = this.elapsedSec;
      return;
    }
    // Step down: sustained low power. Only reduces content intensity.
    if (
      this.level > 1 &&
      sinceChange >= STEP_DOWN_MIN_INTERVAL_SEC &&
      this.ringCount >= STEP_DOWN_WINDOW_SEC &&
      this.averageLast(STEP_DOWN_WINDOW_SEC, this.ringPowerRatio) < STEP_DOWN_MAX_POWER_RATIO
    ) {
      this.level = (this.level - 1) as DifficultyLevel;
      this.lastChangeAtSec = this.elapsedSec;
    }
  }
}
