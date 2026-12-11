// runtime — Phase 5.1 Step 2: BLE runtime detection + adapter selection.
//
// Safe in Node / tests: no top-level window / navigator access — every
// check reads globalThis at call time and returns 'unsupported' / false
// when the globals are absent.
//
// Simulation is NEVER a silent fallback here. createBleAdapter('auto')
// returns null when no BLE runtime is available; the caller must make
// simulation an explicit user choice (the FitnessSimulator), exactly as
// FitnessDataAdapter does today (sim is the default source, BLE only
// takes over on a live sample).

import type { BleAdapter, BleRuntime } from './BleAdapter';
import { ElectronBleAdapter } from './ElectronBleAdapter';
import { WebBluetoothAdapter } from './WebBluetoothAdapter';

export type BleAdapterPreference = 'auto' | 'electron' | 'web' | 'simulation';

/**
 * 'electron' when the preload bridge is present — window.bleBridge (the
 * existing FTMS/IPC path) or a window.electron / window.electronAPI
 * bridge. 'web' when running in a browser (window + document). Anything
 * else (Node, tests, SSR) is 'unsupported'.
 */
export function detectRuntime(): BleRuntime {
  const g = globalThis as unknown as {
    window?: { bleBridge?: unknown; electron?: unknown; electronAPI?: unknown; document?: unknown };
    navigator?: { bluetooth?: unknown };
  };
  const w = g.window;
  if (w && (w.bleBridge !== undefined || w.electron !== undefined || w.electronAPI !== undefined)) {
    return 'electron';
  }
  if (typeof w !== 'undefined' && typeof w.document !== 'undefined') return 'web';
  if (typeof g.navigator !== 'undefined' && g.navigator?.bluetooth !== undefined) return 'web';
  return 'unsupported';
}

/** True only when navigator.bluetooth exists. Safe in Node: returns false. */
export function isWebBluetoothSupported(): boolean {
  try {
    const nav = (globalThis as unknown as { navigator?: { bluetooth?: unknown } }).navigator;
    return Boolean(nav?.bluetooth);
  } catch {
    return false;
  }
}

/**
 * Build the adapter for the requested runtime, or null when it is not
 * available. 'auto' picks the Electron adapter in Electron, the Web
 * Bluetooth adapter in a supported browser, and null otherwise — it never
 * silently falls back to simulation. 'simulation' always returns null:
 * simulation is not a BleAdapter and must be chosen explicitly by the
 * caller (FitnessSimulator / FitnessDataAdapter).
 */
export function createBleAdapter(preferred: BleAdapterPreference = 'auto'): BleAdapter | null {
  switch (preferred) {
    case 'electron':
      return new ElectronBleAdapter();
    case 'web':
      return isWebBluetoothSupported() ? new WebBluetoothAdapter() : null;
    case 'simulation':
      return null;
    case 'auto':
    default: {
      if (detectRuntime() === 'electron') return new ElectronBleAdapter();
      if (isWebBluetoothSupported()) return new WebBluetoothAdapter();
      return null;
    }
  }
}
