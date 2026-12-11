// GameState — session / workout-plan state (pure, no Pixi).
// Plans and the speed model are adapted from v2 game-state.ts / chase-scene.ts.
// The v2 DogState FSM and power→distance chase model are NOT ported:
// Phase 1 has no chaser, so there is no distance to compute.
export interface Segment {
  name: string;
  watts: number;
  durationMin: number; // 999 = unlimited
}

export interface WorkoutPlan {
  id: string;
  name: string;
  segments: Segment[];
}

export const PLANS: WorkoutPlan[] = [
  {
    id: 'warmup30',
    name: '基礎熱身 30分',
    segments: [
      { name: '暖身', watts: 80, durationMin: 5 },
      { name: '輕度有氧', watts: 110, durationMin: 10 },
      { name: '節奏', watts: 140, durationMin: 10 },
      { name: '緩和', watts: 80, durationMin: 5 },
    ],
  },
  {
    id: 'endurance30',
    name: '耐力提升 30分',
    segments: [
      { name: '暖身', watts: 85, durationMin: 5 },
      { name: '有氧穩態 I', watts: 130, durationMin: 8 },
      { name: '有氧穩態 II', watts: 150, durationMin: 12 },
      { name: '緩和', watts: 90, durationMin: 5 },
    ],
  },
  {
    id: 'interval60',
    name: '間歇訓練 60分',
    segments: [
      { name: '暖身', watts: 80, durationMin: 10 },
      { name: '高強度 1', watts: 220, durationMin: 5 },
      { name: '恢復', watts: 90, durationMin: 5 },
      { name: '高強度 2', watts: 220, durationMin: 5 },
      { name: '恢復', watts: 90, durationMin: 5 },
      { name: '高強度 3', watts: 220, durationMin: 5 },
      { name: '恢復', watts: 90, durationMin: 5 },
      { name: '有氧穩態', watts: 150, durationMin: 15 },
      { name: '緩和', watts: 85, durationMin: 5 },
    ],
  },
  {
    id: 'tempo60',
    name: '節奏騎乘 60分',
    segments: [
      { name: '暖身', watts: 85, durationMin: 10 },
      { name: '節奏 I', watts: 170, durationMin: 15 },
      { name: '恢復', watts: 100, durationMin: 5 },
      { name: '節奏 II', watts: 180, durationMin: 20 },
      { name: '緩和', watts: 85, durationMin: 10 },
    ],
  },
  {
    id: 'sweet60',
    name: '甜蜜點訓練 60分',
    segments: [
      { name: '暖身', watts: 80, durationMin: 8 },
      { name: '甜蜜點 I', watts: 160, durationMin: 12 },
      { name: '恢復', watts: 95, durationMin: 5 },
      { name: '甜蜜點 II', watts: 165, durationMin: 12 },
      { name: '恢復', watts: 95, durationMin: 5 },
      { name: '甜蜜點 III', watts: 170, durationMin: 12 },
      { name: '緩和', watts: 80, durationMin: 6 },
    ],
  },
  { id: 'free', name: '自由騎乘', segments: [{ name: '自由騎乘', watts: 120, durationMin: 999 }] },
];

export function findPlan(planId: string): WorkoutPlan {
  return PLANS.find((p) => p.id === planId) ?? PLANS[0];
}

/**
 * Speed model, reused from v2 chase-scene.ts (`speed = max(1.5, power/25)`,
 * `speedKmh = speed * 4.2`, road scroll `speed * 80 px/s`).
 * At 120 W this gives ~20.2 km/h and ~384 px/s of road scroll.
 */
export function speedFromPower(powerWatts: number): { speedUnits: number; speedKmh: number; roadPxPerSec: number } {
  const speedUnits = Math.max(1.5, Math.max(0, powerWatts) / 25);
  return { speedUnits, speedKmh: speedUnits * 4.2, roadPxPerSec: speedUnits * 80 };
}

export function formatTime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export class GameState {
  plan: WorkoutPlan = PLANS[0];
  segIdx = 0;
  segElapsedSec = 0;
  totalElapsedSec = 0;
  targetPower = 80;
  isRunning = false;
  isPaused = false;
  isFinished = false;

  selectPlan(plan: WorkoutPlan): void {
    this.plan = plan;
  }

  start(): void {
    this.segIdx = 0;
    this.segElapsedSec = 0;
    this.totalElapsedSec = 0;
    this.isRunning = true;
    this.isPaused = false;
    this.isFinished = false;
    this.targetPower = this.plan.segments[0].watts;
  }

  /** Advance one second of session time (called by the 1-second tick). */
  tickSecond(onSegmentChange?: (watts: number) => void): void {
    if (!this.isRunning || this.isPaused) return;
    const seg = this.plan.segments[this.segIdx];
    this.totalElapsedSec += 1;
    this.segElapsedSec += 1;
    this.targetPower = seg.watts;
    if (seg.durationMin < 999 && this.segElapsedSec >= seg.durationMin * 60) {
      this.segElapsedSec = 0;
      this.segIdx += 1;
      if (this.segIdx >= this.plan.segments.length) {
        this.isFinished = true;
        this.isRunning = false;
        return;
      }
      this.targetPower = this.plan.segments[this.segIdx].watts;
      onSegmentChange?.(this.targetPower);
    }
    const totalMin = this.plan.segments
      .filter((s) => s.durationMin < 999)
      .reduce((a, s) => a + s.durationMin, 0);
    if (totalMin > 0 && this.totalElapsedSec >= totalMin * 60) {
      this.isFinished = true;
      this.isRunning = false;
    }
  }

  get currentSegment(): Segment {
    return this.plan.segments[Math.min(this.segIdx, this.plan.segments.length - 1)];
  }

  /** Workout progress 0–1 for terrain; free ride cycles over 20 min (v2 terrain-model). */
  get workoutProgress(): number {
    const finite = this.plan.segments.filter((s) => s.durationMin < 999);
    const totalMin = finite.reduce((a, s) => a + s.durationMin, 0);
    if (totalMin <= 0) return (this.totalElapsedSec % 1200) / 1200;
    return Math.max(0, Math.min(1, this.totalElapsedSec / (totalMin * 60)));
  }
}
