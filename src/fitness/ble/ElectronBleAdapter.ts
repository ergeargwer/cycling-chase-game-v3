// ElectronBleAdapter — Phase 5.1 Step 2: Electron BLE adapter.
//
// Thin wrapper over the existing BleBridge / IPC path (preload exposes
// window.bleBridge; main runs BleManager over noble). It reuses BleBridge's
// public behaviour exactly — it does not duplicate game logic, does not
// change BleBridge, and does not add any resistance / ERG write: the only
// bridge calls are scan() and disconnect(). BleBridge.setPower is never
// called from here (or anywhere in the renderer).
//
// BleBridge delivers BikeData { power, cadence, hr } where hr === 0 means
// "no heart-rate source" (the same convention FitnessDataAdapter uses:
// 0 -> null). That is preserved here as heartRateBpm === undefined.
// Every other field of NormalizedFitnessData is unavailable over this
// path (the main-process FTMS parser does not forward speed / distance),
// so it stays undefined rather than being invented.

import { BleBridge, type BleBridgeAPI, type BikeData } from '../BleBridge';
import { idempotentUnsubscribe, type BleAdapter, type NormalizedFitnessData } from './BleAdapter';

export class ElectronBleAdapter implements BleAdapter {
  readonly kind = 'electron' as const;

  private readonly bridge: BleBridgeAPI;
  private readonly dataCbs = new Set<(d: NormalizedFitnessData) => void>();
  private readonly connectCbs = new Set<() => void>();
  private readonly disconnectCbs = new Set<(reason?: string) => void>();
  private readonly bridgeUnsubs: (() => void)[] = [];
  private connected = false;
  private disposed = false;
  private deviceName = '';

  constructor(bridge: BleBridgeAPI = BleBridge) {
    this.bridge = bridge;
    this.bridgeUnsubs.push(
      this.bridge.onData((data: BikeData) => this.onBridgeData(data)),
      this.bridge.onConnect((name: string) => this.markConnected(name)),
      this.bridge.onDisconnect((msg: string) => this.markDisconnected(msg)),
    );
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get bleDeviceName(): string {
    return this.deviceName;
  }

  /** Scan (Electron only) and connect. Rejects when no trainer is found. */
  async connect(): Promise<void> {
    if (this.disposed) throw new Error('ElectronBleAdapter is disposed');
    if (this.connected) return;
    const result = await this.bridge.scan();
    if (!result.ok) {
      throw new Error(result.error ?? 'BLE scan failed');
    }
    // In the real flow the bridge emits onConnect before scan() resolves,
    // so markConnected has usually already run. Fake / silent bridges may
    // not emit it — a successful scan still means we are connected.
    this.markConnected(result.name ?? '');
  }

  async disconnect(): Promise<void> {
    if (this.disposed) return;
    await this.bridge.disconnect();
    // The bridge's onDisconnect also runs; markDisconnected is idempotent
    // on the transition, so a silent bridge still falls back immediately.
    this.markDisconnected('manual disconnect');
  }

  onData(cb: (d: NormalizedFitnessData) => void): () => void {
    if (this.disposed) return () => {};
    this.dataCbs.add(cb);
    return idempotentUnsubscribe(() => this.dataCbs.delete(cb));
  }

  onConnect(cb: () => void): () => void {
    if (this.disposed) return () => {};
    this.connectCbs.add(cb);
    return idempotentUnsubscribe(() => this.connectCbs.delete(cb));
  }

  onDisconnect(cb: (reason?: string) => void): () => void {
    if (this.disposed) return () => {};
    this.disconnectCbs.add(cb);
    return idempotentUnsubscribe(() => this.disconnectCbs.delete(cb));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.dataCbs.clear();
    this.connectCbs.clear();
    this.disconnectCbs.clear();
    for (const unsub of this.bridgeUnsubs.splice(0)) {
      try {
        unsub();
      } catch {
        // Best effort during teardown.
      }
    }
    this.connected = false;
  }

  private onBridgeData(data: BikeData): void {
    if (this.disposed) return;
    const out: NormalizedFitnessData = {
      timestamp: Date.now(),
      source: 'indoor-bike',
      powerWatts: data.power,
      cadenceRpm: data.cadence,
    };
    // hr === 0 is BleBridge's "no HR source" — never invent a heart rate.
    if (data.hr !== 0) out.heartRateBpm = data.hr;
    for (const cb of [...this.dataCbs]) cb(out);
  }

  private markConnected(name: string): void {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.deviceName = name;
    for (const cb of [...this.connectCbs]) cb();
  }

  private markDisconnected(reason?: string): void {
    if (!this.connected) return;
    this.connected = false;
    this.deviceName = '';
    for (const cb of [...this.disconnectCbs]) cb(reason);
  }
}
