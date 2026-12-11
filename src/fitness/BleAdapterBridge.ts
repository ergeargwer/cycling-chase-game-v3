// BleAdapterBridge — adapts the Phase 5.1 BleAdapter contract
// (src/fitness/ble/) to the legacy BleBridgeAPI that FitnessDataAdapter
// consumes. This is the only place the new adapter shape meets the old
// bridge shape: no other file translates between them.
//
// Mapping: NormalizedFitnessData → BikeData. Sensor fields are optional in
// the new contract (absent = undefined, never 0); BikeData is the legacy
// all-numeric shape, so an absent field becomes 0 at this boundary.
// FitnessDataAdapter already treats hr 0 as null, and power/cadence 0 are
// valid "no data" values on the game path. The BLE test page
// (src/renderer/ble-test.ts) reads NormalizedFitnessData directly and
// preserves undefined (shows "unavailable").
//
// No resistance/ERG control: setPower is a no-op by design.
import type { BleAdapter, NormalizedFitnessData } from './ble/BleAdapter';
import type { BikeData, BleBridgeAPI } from './BleBridge';

export class BleAdapterBridge implements BleBridgeAPI {
  readonly transportKind: BleAdapter['kind'];
  private readonly adapter: BleAdapter;
  private readonly label: string;

  constructor(adapter: BleAdapter, label?: string) {
    this.adapter = adapter;
    this.transportKind = adapter.kind;
    this.label =
      label ??
      (adapter.kind === 'electron'
        ? 'Electron BLE'
        : adapter.kind === 'web-bluetooth'
          ? 'Web Bluetooth'
          : 'Simulation');
  }

  get kind(): BleAdapter['kind'] {
    return this.adapter.kind;
  }

  get isConnected(): boolean {
    return this.adapter.isConnected;
  }

  /**
   * Connect through the adapter. Called from the menu scan button (a user
   * gesture), which the Web Bluetooth requestDevice call requires — keep
   * this path short and do not insert unrelated awaits before connect().
   * Already-connected returns the current device immediately.
   */
  async scan(): Promise<{ ok: boolean; name?: string; error?: string }> {
    if (this.adapter.isConnected) return { ok: true, name: this.label };
    try {
      await this.adapter.connect();
      return { ok: true, name: this.label };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** No ERG writes — intentionally a no-op. */
  async setPower(): Promise<void> {}

  async disconnect(): Promise<void> {
    await this.adapter.disconnect();
  }

  onData(cb: (data: BikeData) => void): () => void {
    return this.adapter.onData((data: NormalizedFitnessData) => {
      cb({
        power: data.powerWatts ?? 0,
        cadence: data.cadenceRpm ?? 0,
        hr: data.heartRateBpm ?? 0,
      });
    });
  }

  onConnect(cb: (name: string) => void): () => void {
    // The BleAdapter contract carries no device name on connect; report the
    // transport label so the menu/HUD can show which BLE path is live.
    return this.adapter.onConnect(() => cb(this.label));
  }

  onDisconnect(cb: (msg: string) => void): () => void {
    return this.adapter.onDisconnect(() => cb('disconnected'));
  }

  /** Release the owned adapter (called from FitnessDataAdapter.destroy). */
  dispose(): void {
    this.adapter.dispose();
  }
}
