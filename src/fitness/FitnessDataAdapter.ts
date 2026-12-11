// FitnessDataAdapter — the single fitness source for the renderer.
// Sources: simulation (default, always available) and BLE via BleBridge
// (Electron only). The renderer never touches BLE directly.
// Stale rule: a BLE sample older than STALE_AFTER_MS is stale — the adapter
// marks it, emits 'fitness:stale', and falls back to simulation rather than
// driving the world from old data. It never invents high power: the sim
// fallback follows the sim generator, not the last BLE value.
// No resistance/grade control and no ERG writes are performed here.
import { EventBus } from '../core/EventBus';
import { BleBridge, type BleBridgeAPI, hasBleBridge } from './BleBridge';
import { FitnessSimulator } from './FitnessSimulator';
import { STALE_AFTER_MS, clampFitnessSample, isStale, snapshotSpeedKmh, type FitnessSnapshot, type FitnessSource } from './FitnessState';

export type BleConnectionState = 'disconnected' | 'connected' | 'stale';

export interface FitnessDataAdapterOptions {
  targetPower?: number;
  /** 'deterministic' for tests, 'variable' for play. Default 'variable'. */
  simMode?: 'deterministic' | 'variable';
  simSeed?: number;
  now?: () => number;
  /** Injection seam (Phase 5): defaults to the real BleBridge. Tests pass a fake bridge. */
  bridge?: BleBridgeAPI;
}

export class FitnessDataAdapter {
  private readonly bus: EventBus;
  private readonly simulator: FitnessSimulator;
  private readonly now: () => number;
  private targetPower: number;
  private source: FitnessSource = 'sim';
  private bleConnected = false;
  private bleDeviceName = '';
  private lastBleTimestamp = 0;
  private lastBlePower = 0;
  private lastBleCadence = 0;
  private lastBleHr: number | null = null;
  private lastSim: { power: number; cadence: number; heartRate: number } = { power: 0, cadence: 0, heartRate: 0 };
  private simAccumulatorSec = 0;
  private staleEmitted = false;
  private destroyed = false;
  private readonly bridge: BleBridgeAPI;
  private readonly unsubscribes: (() => void)[] = [];
  private scanInFlight = false;
  /** Consecutive identical BLE samples delivered by the bridge (diagnostic). */
  private duplicateSamples = 0;
  private lastSampleKey = '';

  constructor(bus: EventBus, options: FitnessDataAdapterOptions = {}) {
    this.bus = bus;
    this.targetPower = options.targetPower ?? 120;
    this.simulator = new FitnessSimulator({ mode: options.simMode ?? 'variable', seed: options.simSeed });
    this.now = options.now ?? (() => Date.now());
    this.bridge = options.bridge ?? BleBridge;
    // Seed one sim sample so the first snapshot is valid without waiting 1 s.
    this.lastSim = this.simulator.next(this.targetPower);
    // Phase 5: store every unsubscribe; destroy() calls them exactly once.
    // One subscription per adapter — a second adapter never shares these.
    this.unsubscribes.push(this.bridge.onData((data) => this.onBleData(data)));
    this.unsubscribes.push(this.bridge.onConnect((name) => this.onBleConnect(name)));
    this.unsubscribes.push(this.bridge.onDisconnect(() => this.onBleDisconnect()));
  }

  get currentSource(): FitnessSource {
    return this.source;
  }

  /** Derived BLE connection state (no new state machine). */
  get bleConnectionState(): BleConnectionState {
    if (!this.bleConnected) return 'disconnected';
    if (isStale(this.lastBleTimestamp, this.now())) return 'stale';
    return 'connected';
  }

  get duplicateSampleCount(): number {
    return this.duplicateSamples;
  }

  get isBleConnected(): boolean {
    return this.bleConnected;
  }

  /**
   * Phase 5.1: which transport the active bridge uses. A BleAdapterBridge
   * reports its adapter kind ('electron' | 'web-bluetooth'); the legacy
   * Electron preload bridge reports 'electron'; anything else (mock, no
   * bridge) is 'simulation'. The HUD derives its source pill from this.
   */
  get bleTransportKind(): 'electron' | 'web-bluetooth' | 'simulation' {
    return this.bridge.transportKind ?? (hasBleBridge() ? 'electron' : 'simulation');
  }

  get deviceName(): string {
    return this.bleDeviceName;
  }

  setTargetPower(watts: number): void {
    this.targetPower = Math.max(0, Math.round(watts));
  }

  getTargetPower(): number {
    return this.targetPower;
  }

  /** BLE scan (Electron only). In a browser this resolves { ok:false, error:'no-ble' }.
   *  Phase 5 scan guard: a scan already in flight returns 'already-scanning';
   *  scanning while already connected returns the current device immediately
   *  instead of starting a second scan. No auto-reconnect: a disconnect is
   *  surfaced to the user, who rescans from the menu. */
  async scanBle(): Promise<{ ok: boolean; name?: string; error?: string }> {
    if (this.bleConnected) return { ok: true, name: this.bleDeviceName || '騎行台' };
    if (this.scanInFlight) return { ok: false, error: 'already-scanning' };
    this.scanInFlight = true;
    try {
      return await this.bridge.scan();
    } finally {
      this.scanInFlight = false;
    }
  }

  async disconnectBle(): Promise<void> {
    await this.bridge.disconnect();
    // The bridge's onDisconnect callback also runs; calling the handler
    // directly keeps the fallback immediate even for bridges that do not
    // emit it (e.g. the mock / a fake in tests).
    this.onBleDisconnect();
  }

  private onBleData(data: { power: number; cadence: number; hr: number }): void {
    if (this.destroyed) return;
    // Duplicate-callback accounting: an identical sample delivered twice in
    // a row is counted, not applied twice over (values are idempotent, but
    // the count proves whether the bridge double-delivers). Real FTMS
    // notifications repeat values legitimately, so duplicates are never
    // dropped — only counted.
    const key = `${data.power}|${data.cadence}|${data.hr}`;
    if (key === this.lastSampleKey) this.duplicateSamples += 1;
    this.lastSampleKey = key;
    const sample = clampFitnessSample(data.power, data.cadence, data.hr === 0 ? null : data.hr);
    this.lastBlePower = sample.power;
    this.lastBleCadence = sample.cadence;
    this.lastBleHr = sample.heartRate;
    this.lastBleTimestamp = this.now();
    this.staleEmitted = false;
    if (this.source !== 'ble') {
      this.source = 'ble';
      this.bus.emit('fitness:source-changed', { source: 'ble', stale: false });
    }
  }

  private onBleConnect(name: string): void {
    this.bleConnected = true;
    this.bleDeviceName = name;
    this.lastBleTimestamp = this.now();
  }

  private onBleDisconnect(): void {
    this.bleConnected = false;
    this.bleDeviceName = '';
    // Safe fallback: back to simulation; stale BLE values are discarded.
    if (this.source === 'ble') {
      this.source = 'sim';
      this.bus.emit('fitness:source-changed', { source: 'sim', stale: false });
    }
  }

  /** Test / diagnostic hook: inject a BLE sample without a real trainer. */
  injectBleSample(power: number, cadence: number, hr: number | null, timestampMs?: number): void {
    this.onBleData({ power, cadence, hr: hr ?? 0 });
    if (timestampMs !== undefined) this.lastBleTimestamp = timestampMs;
  }

  /** Test / diagnostic hook: simulate a BLE disconnect. */
  injectBleDisconnect(): void {
    this.onBleDisconnect();
  }

  /** Advance the simulator; call once per frame with the frame delta. */
  update(dtSec: number): void {
    if (this.destroyed) return;
    // Phase 5.1 guard — live and simulated data converge here: while a live
    // BLE source is connected AND fresh, simulator ticks are skipped, so sim
    // output can never advance underneath (or overwrite) live BLE data.
    // The stale check below still runs every frame, so a dead link falls
    // back to simulation and the sim resumes from where it froze.
    const liveBle = this.source === 'ble' && !isStale(this.lastBleTimestamp, this.now());
    if (!liveBle) {
      this.simAccumulatorSec += dtSec;
      while (this.simAccumulatorSec >= 1) {
        this.simAccumulatorSec -= 1;
        this.lastSim = this.simulator.next(this.targetPower);
      }
    }
    // Stale detection for the BLE source.
    if (this.source === 'ble' && isStale(this.lastBleTimestamp, this.now())) {
      if (!this.staleEmitted) {
        this.staleEmitted = true;
        this.bus.emit('fitness:stale', { lastUpdateAgeMs: this.now() - this.lastBleTimestamp });
      }
      // Fall back to simulation; do not keep driving from the stale sample.
      this.source = 'sim';
      this.bus.emit('fitness:source-changed', { source: 'sim', stale: true });
    }
  }

  snapshot(): FitnessSnapshot {
    const nowMs = this.now();
    if (this.source === 'ble') {
      const stale = isStale(this.lastBleTimestamp, nowMs);
      return {
        power: this.lastBlePower,
        cadence: this.lastBleCadence,
        heartRate: this.lastBleHr,
        targetPower: this.targetPower,
        speedKmh: snapshotSpeedKmh(this.lastBlePower),
        isConnected: true,
        isSimulated: false,
        isStale: stale,
        source: 'ble',
        lastUpdateTimestamp: this.lastBleTimestamp,
      };
    }
    return {
      power: this.lastSim.power,
      cadence: this.lastSim.cadence,
      heartRate: this.lastSim.heartRate,
      targetPower: this.targetPower,
      speedKmh: snapshotSpeedKmh(this.lastSim.power),
      isConnected: true,
      isSimulated: true,
      isStale: false,
      source: 'sim',
      lastUpdateTimestamp: nowMs,
    };
  }

  /**
   * Phase 4: reset per-session simulation state for a new session. The
   * simulator's tick count restarts so a new session starts from the same
   * deterministic sim phase; the accumulator and stale flags are cleared.
   * The BLE connection/source is deliberately untouched — a connected
   * trainer stays connected across sessions.
   */
  resetSession(): void {
    this.simulator.reset();
    this.simAccumulatorSec = 0;
    this.staleEmitted = false;
    this.lastSim = this.simulator.next(this.targetPower);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // A destroyed adapter reports no live source: fall back to sim so a
    // stale 'ble' snapshot can never outlive the adapter.
    this.source = 'sim';
    // Phase 5: unsubscribe every BleBridge listener exactly once, so a
    // destroyed adapter never receives (or double-handles) BLE data again.
    // Unsubscribe errors must never break teardown.
    for (const unsub of this.unsubscribes.splice(0)) {
      try {
        unsub();
      } catch {
        // Best effort during teardown.
      }
    }
    // Phase 5.1: release an owned adapter (BleAdapterBridge.dispose), if
    // the bridge has one. Best effort — teardown must never throw.
    try {
      this.bridge.dispose?.();
    } catch {
      // Best effort during teardown.
    }
  }
}

export { STALE_AFTER_MS };
