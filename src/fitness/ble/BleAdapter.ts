// BleAdapter — Phase 5.1 Step 2: BLE adapter abstraction.
//
// The contract another agent wires the HUD / renderer / GitHub Pages
// entry point against. Do not rename the exported names or paths.
//
// Three runtimes share one shape:
//   'electron'      — ElectronBleAdapter, over the existing BleBridge/IPC path
//   'web-bluetooth' — WebBluetoothAdapter, over navigator.bluetooth
//   'simulation'    — the FitnessSimulator (NOT a BleAdapter; simulation is
//                     an explicit user choice, never a silent fallback —
//                     see runtime.createBleAdapter).
//
// Read-only sensor data only. No resistance / ERG control, no control-point
// writes anywhere in this layer.

export type BleAdapterKind = 'electron' | 'web-bluetooth' | 'simulation';

export type NormalizedFitnessSource = 'indoor-bike' | 'cycling-power' | 'csc' | 'heart-rate';

/**
 * One normalised fitness sample, whatever the underlying sensor is.
 * Every field is OPTIONAL except `timestamp` / `source`: an unavailable
 * value is `undefined`, never fabricated (never 0, never a carried-over
 * stale value). Consumers must treat `undefined` as "no data".
 */
export interface NormalizedFitnessData {
  powerWatts?: number;
  cadenceRpm?: number;
  speedKmh?: number;
  heartRateBpm?: number;
  distanceMeters?: number;
  /** ms epoch (Date.now()) at which the sample was received / parsed. */
  timestamp: number;
  /** Which characteristic the sample came from. */
  source: NormalizedFitnessSource;
}

export interface BleAdapter {
  /** Connect to a device. In a browser this must be called from a user gesture. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Subscribe to normalised samples. Returns an idempotent unsubscribe. */
  onData(cb: (d: NormalizedFitnessData) => void): () => void;
  /** Subscribe to connect events. Returns an idempotent unsubscribe. */
  onConnect(cb: () => void): () => void;
  /** Subscribe to disconnect events. Returns an idempotent unsubscribe. */
  onDisconnect(cb: (reason?: string) => void): () => void;
  /** Remove all listeners and disconnect. Idempotent. */
  dispose(): void;
  readonly kind: 'electron' | 'web-bluetooth' | 'simulation';
  readonly isConnected: boolean;
}

/** Runtime the code is executing in (see src/fitness/ble/runtime.ts). */
export type BleRuntime = 'electron' | 'web' | 'unsupported';

/**
 * Make an unsubscribe idempotent: calling it twice is a no-op, and the
 * underlying removal runs at most once. Shared by every adapter so the
 * guarantee does not depend on any one implementation remembering it.
 */
export function idempotentUnsubscribe(remove: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    remove();
  };
}
