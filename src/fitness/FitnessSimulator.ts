// FitnessSimulator — simulation-first power/cadence/HR generator.
// Adapted from v2 game-state.ts sim mode (sinusoidal drift + noise around the
// target ratio 0.55–1.35×, cadence ≈ 85 ±, HR derived from watts).
// Deterministic mode uses a seeded PRNG (mulberry32): same seed + same
// target + same tick count ⇒ identical samples. Variable mode uses Math.random.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimSample {
  power: number;
  cadence: number;
  heartRate: number;
}

export interface FitnessSimulatorOptions {
  /** Fixed seed for deterministic mode. Ignored in variable mode. */
  seed?: number;
  /** 'deterministic' (seeded, repeatable — for tests) or 'variable' (play). */
  mode?: 'deterministic' | 'variable';
}

export class FitnessSimulator {
  private random: () => number;
  private readonly mode: 'deterministic' | 'variable';
  private readonly seed: number;
  private tickCount = 0;

  constructor(options: FitnessSimulatorOptions = {}) {
    this.mode = options.mode ?? 'deterministic';
    this.seed = options.seed ?? 20261211;
    this.random = this.makeRandom();
  }

  private makeRandom(): () => number {
    return this.mode === 'deterministic' ? mulberry32(this.seed) : () => Math.random();
  }

  get ticks(): number {
    return this.tickCount;
  }

  /**
   * Reset the tick count AND the PRNG, so a reset simulator reproduces
   * the exact same sample sequence as a fresh one with the same seed.
   * (Phase 4: FitnessDataAdapter.resetSession relies on this — resetting
   * only the tick count left the noise sequence mid-stream, so a new
   * session did not start from the same sim phase.)
   */
  reset(): void {
    this.tickCount = 0;
    this.random = this.makeRandom();
  }

  /** One simulated second at the given target power. */
  next(targetPower: number): SimSample {
    this.tickCount += 1;
    const t = this.tickCount;
    const drift = Math.sin(t * 0.35) * 0.12 + Math.sin(t * 0.11) * 0.06;
    const noise = (this.random() - 0.5) * 0.08;
    const simRatio = Math.max(0.55, Math.min(1.35, 1 + drift + noise));
    const power = Math.max(0, Math.round(targetPower * simRatio));
    const cadence = Math.round(85 + (simRatio - 1) * 25 + (this.random() - 0.5) * 6);
    const heartRate = Math.round(
      125 + (targetPower - 100) * 0.28 + (simRatio - 1) * 40 + (this.random() - 0.5) * 4,
    );
    return { power, cadence: Math.max(0, cadence), heartRate: Math.max(0, heartRate) };
  }
}
