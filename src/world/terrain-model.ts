// Terrain model — pure math, reused from v2 visual/modern/terrain-model.ts
// (formulas and constants unchanged; no Pixi dependency).
import type { Segment } from '../core/GameState';

export interface TerrainSegment {
  readonly start: number;
  readonly end: number;
  readonly h0: number;
  readonly h1: number;
  readonly label: string;
}

export const TERRAIN_PROFILE: readonly TerrainSegment[] = [
  { start: 0.0, end: 0.2, h0: 0.28, h1: 0.28, label: '平路' },
  { start: 0.2, end: 0.4, h0: 0.28, h1: 0.55, label: '緩上坡' },
  { start: 0.4, end: 0.55, h0: 0.55, h1: 0.92, label: '陡上坡' },
  { start: 0.55, end: 0.75, h0: 0.92, h1: 0.22, label: '下坡' },
  { start: 0.75, end: 1.0, h0: 0.22, h1: 0.26, label: '平路' },
];

export const TERRAIN_SCREEN_SPAN = 0.1;
export const TERRAIN_MAX_ELEV_PX = 96;
export const FREE_RIDE_TERRAIN_CYCLE_SEC = 20 * 60;

function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export function getTerrainHeight(progress: number, profile: readonly TerrainSegment[] = TERRAIN_PROFILE): number {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= profile[0].start) return profile[0].h0;
  if (p >= profile[profile.length - 1].end) return profile[profile.length - 1].h1;
  for (const seg of profile) {
    if (p >= seg.start && p <= seg.end) {
      const t = (p - seg.start) / Math.max(1e-6, seg.end - seg.start);
      return seg.h0 + (seg.h1 - seg.h0) * smoothstep(t);
    }
  }
  return profile[profile.length - 1].h1;
}

export function getTerrainGrade(progress: number, profile: readonly TerrainSegment[] = TERRAIN_PROFILE): number {
  const eps = 0.008;
  return (getTerrainHeight(progress + eps, profile) - getTerrainHeight(progress - eps, profile)) / (2 * eps);
}

export function progressAtScreenX(screenX: number, viewportWidth: number, riderX: number, baseProgress: number): number {
  return Math.max(0, Math.min(1, baseProgress + ((screenX - riderX) / Math.max(1, viewportWidth)) * TERRAIN_SCREEN_SPAN));
}

export function getWorkoutProgress(segments: readonly Segment[], totalElapsedSec: number): number {
  const finite = segments.filter((s) => s.durationMin < 999);
  const totalMin = finite.reduce((a, s) => a + s.durationMin, 0);
  if (totalMin <= 0) return (totalElapsedSec % FREE_RIDE_TERRAIN_CYCLE_SEC) / FREE_RIDE_TERRAIN_CYCLE_SEC;
  return Math.max(0, Math.min(1, totalElapsedSec / (totalMin * 60)));
}
