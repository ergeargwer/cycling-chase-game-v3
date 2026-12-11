// BleBridge — renderer-side BLE bridge wrapper, reused from v2
// utils/ble-bridge.ts. In a browser (no window.bleBridge) it falls back to a
// mock that reports `no-ble`; the game then runs in simulation mode.
// NOTE: Phase 5 — every subscription returns an unsubscribe function.
// The preload bridge removes the exact ipcRenderer listener it registered;
// the mock returns a noop. Callers MUST store the unsubscribe and call it
// on teardown (FitnessDataAdapter.destroy does this). No ERG writes:
// the renderer never calls setPower.
export interface BikeData {
  power: number;
  cadence: number;
  hr: number;
}

export interface BleBridgeAPI {
  scan(): Promise<{ ok: boolean; name?: string; error?: string }>;
  setPower(watts: number): Promise<void>;
  disconnect(): Promise<void>;
  /** Subscribe; returns an unsubscribe function (idempotent). */
  onData(cb: (data: BikeData) => void): () => void;
  onConnect(cb: (name: string) => void): () => void;
  onDisconnect(cb: (msg: string) => void): () => void;
  /** Phase 5.1: which transport this bridge uses. Bridges that wrap a
   *  BleAdapter (BleAdapterBridge) set it; the Electron preload bridge and
   *  the mock leave it unset and callers derive the kind instead. */
  transportKind?: 'electron' | 'web-bluetooth' | 'simulation';
  /** Phase 5.1: optional teardown for bridges that own an adapter
   *  (BleAdapterBridge.dispose). Called from FitnessDataAdapter.destroy. */
  dispose?: () => void;
}

declare global {
  interface Window {
    bleBridge?: BleBridgeAPI;
  }
}

const noopUnsubscribe = (): (() => void) => () => {};

const mockBridge: BleBridgeAPI = {
  scan: async () => ({ ok: false, error: 'no-ble' }),
  setPower: async () => {},
  disconnect: async () => {},
  onData: noopUnsubscribe,
  onConnect: noopUnsubscribe,
  onDisconnect: noopUnsubscribe,
};

export const BleBridge: BleBridgeAPI =
  typeof window !== 'undefined' && window.bleBridge ? window.bleBridge : mockBridge;

export function hasBleBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.bleBridge);
}
