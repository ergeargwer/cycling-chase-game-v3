// FitnessState — the normalised, read-only fitness interface.
// The renderer depends on this adapter, never directly on BLE.
// Stale data is marked stale and never treated as fresh.
import { speedFromPower } from '../core/GameState';

export type FitnessSource = 'sim' | 'ble';

export interface FitnessSnapshot {
  power: number; // watts, >= 0
  cadence: number; // rpm, >= 0
  heartRate: number | null; // bpm, null when no HR source
  targetPower: number; // watts
  speedKmh: number; // derived from power (v2 model)
  isConnected: boolean; // a live source (sim counts as connected; BLE only when linked)
  isSimulated: boolean; // true when the values come from the simulator
  isStale: boolean; // true when the last live sample is older than STALE_AFTER_MS
  source: FitnessSource;
  lastUpdateTimestamp: number; // ms epoch of the last accepted sample
}

/** BLE samples older than this are stale (never treated as fresh). */
export const STALE_AFTER_MS = 3000;

export function isStale(lastUpdateTimestamp: number, nowMs: number): boolean {
  return nowMs - lastUpdateTimestamp > STALE_AFTER_MS;
}

export function snapshotSpeedKmh(powerWatts: number): number {
  return speedFromPower(powerWatts).speedKmh;
}

export function clampFitnessSample(power: number, cadence: number, heartRate: number | null): { power: number; cadence: number; heartRate: number | null } {
  return {
    power: Number.isFinite(power) ? Math.max(0, Math.round(power)) : 0,
    cadence: Number.isFinite(cadence) ? Math.max(0, Math.round(cadence)) : 0,
    heartRate: heartRate === null || !Number.isFinite(heartRate) ? null : Math.max(0, Math.round(heartRate)),
  };
}
