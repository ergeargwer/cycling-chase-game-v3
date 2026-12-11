// rng — tiny seeded PRNG (mulberry32) for deterministic encounter scheduling.
// Pure, no I/O, no Math.random: the same seed + the same call sequence
// always produces the same numbers, which is what makes scheduler tests
// deterministic. Production passes a time-derived seed; tests pass a fixed one.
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

export class SeededRng {
  private readonly nextFn: () => number;

  constructor(seed: number) {
    this.nextFn = mulberry32(seed);
  }

  /** Uniform float in [0, 1). */
  next(): number {
    return this.nextFn();
  }

  /** Uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + this.nextFn() * (max - min);
  }

  /** Weighted pick: entries carry a positive `weight`. Returns the picked entry. */
  pickWeighted<T>(entries: readonly { value: T; weight: number }[]): T {
    let total = 0;
    for (const e of entries) total += e.weight;
    let roll = this.nextFn() * total;
    for (const e of entries) {
      roll -= e.weight;
      if (roll <= 0) return e.value;
    }
    return entries[entries.length - 1].value;
  }
}
