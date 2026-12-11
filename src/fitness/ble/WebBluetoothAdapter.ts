// WebBluetoothAdapter — Phase 5.1 Step 3: Web Bluetooth BLE adapter.
//
// Uses navigator.bluetooth only. No top-level navigator access: every
// access goes through getBluetooth() at call time, so this module imports
// cleanly in Node / unit tests (where navigator.bluetooth is absent).
//
// Read-only sensor data only. This adapter NEVER writes to a
// characteristic: no writeValue / writeValueWithResponse / writeValueWithout
// Response calls exist anywhere in this file, and no control-point (0x2AD9)
// or HR control-point (0x2A39) characteristic is ever requested.
//
// Services probed (none assumed to exist — each is tried, failures are
// skipped, only what the device exposes is subscribed):
//   0x1826 Fitness Machine  -> 0x2AD2 Indoor Bike Data
//   0x1818 Cycling Power    -> 0x2A63 Cycling Power Measurement
//   0x1816 CSC              -> 0x2A5B CSC Measurement
//   0x180D Heart Rate       -> 0x2A37 Heart Rate Measurement
// What was actually found is recorded in the public `discovered` field
// for the Phase 5.1 test page.
//
// requestDevice() must be called from a user gesture — connect() is the
// entry point and is expected to be called from one (e.g. a menu click).
// Reconnect: connect() again reuses the cached device's GATT connection
// when possible and falls back to a fresh requestDevice() if that fails.

import {
  idempotentUnsubscribe,
  type BleAdapter,
  type NormalizedFitnessData,
} from './BleAdapter';
import {
  deriveCadenceRpm,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
} from './parsers';

export const FITNESS_MACHINE_SERVICE = '00001826-0000-1000-8000-00805f9b34fb';
export const CYCLING_POWER_SERVICE = '00001818-0000-1000-8000-00805f9b34fb';
export const CSC_SERVICE = '00001816-0000-1000-8000-00805f9b34fb';
export const HEART_RATE_SERVICE = '0000180d-0000-1000-8000-00805f9b34fb';
export const INDOOR_BIKE_DATA_CHAR = '00002ad2-0000-1000-8000-00805f9b34fb';
export const CYCLING_POWER_CHAR = '00002a63-0000-1000-8000-00805f9b34fb';
export const CSC_CHAR = '00002a5b-0000-1000-8000-00805f9b34fb';
export const HEART_RATE_CHAR = '00002a37-0000-1000-8000-00805f9b34fb';

/** Minimal structural view of the Web Bluetooth objects we use (the TS DOM lib has no Web Bluetooth types). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBluetooth = any;

interface SubscribedCharacteristic {
  char: AnyBluetooth;
  uuid: string;
  handler: (event: AnyBluetooth) => void;
}

interface CrankSample {
  revolutions: number;
  eventTimeTicks: number;
  ticksPerSecond: number;
}

function getBluetooth(): AnyBluetooth | null {
  try {
    const nav = (globalThis as AnyBluetooth).navigator;
    return nav?.bluetooth ?? null;
  } catch {
    return null;
  }
}

export class WebBluetoothAdapter implements BleAdapter {
  readonly kind = 'web-bluetooth' as const;

  /** What the last connect() actually found on the device (for the test page). */
  public discovered: { service: string; characteristics: string[] }[] = [];

  private device: AnyBluetooth | null = null;
  private server: AnyBluetooth | null = null;
  private connected = false;
  private disposed = false;
  private connectInFlight: Promise<void> | null = null;
  private subscriptions: SubscribedCharacteristic[] = [];
  private readonly dataCbs = new Set<(d: NormalizedFitnessData) => void>();
  private readonly connectCbs = new Set<() => void>();
  private readonly disconnectCbs = new Set<(reason?: string) => void>();
  private gattDisconnectHandler: ((event: AnyBluetooth) => void) | null = null;
  /** Last crank sample, for cadence derived from CSC / Cycling Power revolutions. */
  private lastCrank: CrankSample | null = null;

  get isConnected(): boolean {
    return this.connected;
  }

  get deviceName(): string | undefined {
    return this.device?.name as string | undefined;
  }

  async connect(): Promise<void> {
    if (this.disposed) throw new Error('WebBluetoothAdapter is disposed');
    if (this.connected) return;
    if (this.connectInFlight) return this.connectInFlight;
    this.connectInFlight = this.doConnect();
    try {
      await this.connectInFlight;
    } finally {
      this.connectInFlight = null;
    }
  }

  private async doConnect(): Promise<void> {
    const bluetooth = getBluetooth();
    if (!bluetooth) {
      throw new Error('Web Bluetooth is not available in this browser');
    }
    if (typeof bluetooth.getAvailability === 'function') {
      const available = await bluetooth.getAvailability();
      if (!available) throw new Error('Bluetooth is not available on this device');
    }

    // Reuse the cached device when possible (manual reconnect path);
    // fall back to a fresh device chooser if the cached GATT link fails.
    if (!this.device) {
      this.device = await bluetooth.requestDevice({
        filters: [
          { services: [FITNESS_MACHINE_SERVICE] },
          { services: [CYCLING_POWER_SERVICE] },
          { services: [CSC_SERVICE] },
          { services: [HEART_RATE_SERVICE] },
        ],
        optionalServices: [
          FITNESS_MACHINE_SERVICE,
          CYCLING_POWER_SERVICE,
          CSC_SERVICE,
          HEART_RATE_SERVICE,
        ],
      });
      this.attachGattDisconnectListener();
    }
    if (!this.device?.gatt) throw new Error('Selected device has no GATT server');

    try {
      this.server = await this.device.gatt.connect();
    } catch (err) {
      // Cached device is stale (e.g. forgotten / out of range): forget it
      // and ask the user to pick a device again.
      if (this.device) {
        this.detachGattDisconnectListener();
        this.device = null;
        this.server = null;
      }
      this.device = await bluetooth.requestDevice({
        filters: [
          { services: [FITNESS_MACHINE_SERVICE] },
          { services: [CYCLING_POWER_SERVICE] },
          { services: [CSC_SERVICE] },
          { services: [HEART_RATE_SERVICE] },
        ],
        optionalServices: [
          FITNESS_MACHINE_SERVICE,
          CYCLING_POWER_SERVICE,
          CSC_SERVICE,
          HEART_RATE_SERVICE,
        ],
      });
      this.attachGattDisconnectListener();
      this.server = await this.device.gatt.connect();
    }

    await this.discoverAndSubscribe();
    this.connected = true;
    this.emitConnect();
  }

  private attachGattDisconnectListener(): void {
    if (!this.device || typeof this.device.addEventListener !== 'function') return;
    this.gattDisconnectHandler = () => this.onGattDisconnected();
    this.device.addEventListener('gattserverdisconnected', this.gattDisconnectHandler);
  }

  private detachGattDisconnectListener(): void {
    if (!this.device || !this.gattDisconnectHandler) return;
    try {
      this.device.removeEventListener('gattserverdisconnected', this.gattDisconnectHandler);
    } catch {
      // Listener already gone; not an error.
    }
    this.gattDisconnectHandler = null;
  }

  private async discoverAndSubscribe(): Promise<void> {
    if (!this.server) throw new Error('No GATT server');
    const found: { service: string; characteristics: string[] }[] = [];
    const plan: { service: string; chars: string[] }[] = [
      { service: FITNESS_MACHINE_SERVICE, chars: [INDOOR_BIKE_DATA_CHAR] },
      { service: CYCLING_POWER_SERVICE, chars: [CYCLING_POWER_CHAR] },
      { service: CSC_SERVICE, chars: [CSC_CHAR] },
      { service: HEART_RATE_SERVICE, chars: [HEART_RATE_CHAR] },
    ];
    for (const { service: serviceUuid, chars } of plan) {
      let service: AnyBluetooth;
      try {
        service = await this.server.getPrimaryService(serviceUuid);
      } catch {
        continue; // Service not exposed by this device — probe the next one.
      }
      const subscribed: string[] = [];
      for (const charUuid of chars) {
        let char: AnyBluetooth;
        try {
          char = await service.getCharacteristic(charUuid);
        } catch {
          continue; // Characteristic not exposed — skip it.
        }
        await this.subscribe(char, charUuid);
        subscribed.push(char.uuid ?? charUuid);
      }
      found.push({ service: service.uuid ?? serviceUuid, characteristics: subscribed });
    }
    this.discovered = found;
    if (this.subscriptions.length === 0) {
      try {
        this.server.disconnect();
      } catch {
        // Best effort.
      }
      this.server = null;
      throw new Error('No supported fitness service found on this device');
    }
  }

  private async subscribe(char: AnyBluetooth, charUuid: string): Promise<void> {
    const handler = (event: AnyBluetooth) => {
      const value: DataView | undefined =
        event?.target?.value ?? (char.value as DataView | undefined);
      if (value) this.handleNotification(charUuid, value);
    };
    char.addEventListener('characteristicvaluechanged', handler);
    await char.startNotifications();
    this.subscriptions.push({ char, uuid: charUuid, handler });
  }

  private async stopAllNotifications(): Promise<void> {
    const subs = this.subscriptions.splice(0);
    for (const { char, handler } of subs) {
      try {
        char.removeEventListener('characteristicvaluechanged', handler);
      } catch {
        // Already removed.
      }
      try {
        await char.stopNotifications();
      } catch {
        // Already stopped / disconnected.
      }
    }
  }

  private onGattDisconnected(): void {
    if (this.disposed) return;
    // Fire-and-forget cleanup; the disconnect event itself is synchronous.
    void this.stopAllNotifications();
    this.server = null;
    if (this.connected) {
      this.connected = false;
      this.emitDisconnect('gattserverdisconnected');
    }
  }

  async disconnect(): Promise<void> {
    if (this.disposed) return;
    await this.stopAllNotifications();
    const wasConnected = this.connected;
    this.connected = false;
    if (this.server) {
      try {
        this.server.disconnect();
      } catch {
        // Already disconnected.
      }
      this.server = null;
    } else if (this.device?.gatt?.connected) {
      try {
        this.device.gatt.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    if (wasConnected) this.emitDisconnect('manual disconnect');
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
    // Remove subscribers first so no disconnect event can reach them.
    this.dataCbs.clear();
    this.connectCbs.clear();
    this.disconnectCbs.clear();
    this.detachGattDisconnectListener();
    void this.stopAllNotifications();
    try {
      this.server?.disconnect();
    } catch {
      // Best effort.
    }
    try {
      this.device?.gatt?.disconnect();
    } catch {
      // Best effort.
    }
    this.server = null;
    this.connected = false;
    this.lastCrank = null;
  }

  // -- notification handling -------------------------------------------------

  private handleNotification(charUuid: string, value: DataView): void {
    if (this.disposed || !this.connected) return;
    const now = Date.now();
    if (charUuid === INDOOR_BIKE_DATA_CHAR) {
      const p = parseIndoorBikeData(value);
      if (!p) return;
      const out: NormalizedFitnessData = { timestamp: now, source: 'indoor-bike' };
      if (p.instantaneousPowerWatts !== undefined) out.powerWatts = p.instantaneousPowerWatts;
      if (p.instantaneousCadenceRpm !== undefined) out.cadenceRpm = p.instantaneousCadenceRpm;
      if (p.instantaneousSpeedKmh !== undefined) out.speedKmh = p.instantaneousSpeedKmh;
      if (p.heartRateBpm !== undefined) out.heartRateBpm = p.heartRateBpm;
      if (p.totalDistanceMeters !== undefined) out.distanceMeters = p.totalDistanceMeters;
      if (this.hasAnyField(out)) this.emitData(out);
      return;
    }
    if (charUuid === CYCLING_POWER_CHAR) {
      const p = parseCyclingPowerMeasurement(value);
      if (!p) return;
      const out: NormalizedFitnessData = {
        timestamp: now,
        source: 'cycling-power',
        powerWatts: p.instantaneousPowerWatts,
      };
      const cadence = this.cadenceFromCrank(
        p.cumulativeCrankRevolutions,
        p.lastCrankEventTimeTicks,
        1024,
      );
      if (cadence !== undefined) out.cadenceRpm = cadence;
      this.emitData(out);
      return;
    }
    if (charUuid === CSC_CHAR) {
      const p = parseCscMeasurement(value);
      if (!p) return;
      const cadence = this.cadenceFromCrank(
        p.cumulativeCrankRevolutions,
        p.lastCrankEventTimeTicks,
        1024,
      );
      // Wheel revolutions alone cannot give speed without a wheel
      // circumference, which we do not know — so speed is never emitted
      // from CSC. A first / duplicate crank packet yields no cadence
      // and therefore no sample at all (never fabricated).
      if (cadence === undefined) return;
      this.emitData({ timestamp: now, source: 'csc', cadenceRpm: cadence });
      return;
    }
    if (charUuid === HEART_RATE_CHAR) {
      const p = parseHeartRateMeasurement(value);
      if (!p) return;
      this.emitData({ timestamp: now, source: 'heart-rate', heartRateBpm: p.heartRateBpm });
      return;
    }
  }

  /**
   * Cadence from a crank-revolution pair. Stores the sample for the next
   * notification. Returns undefined on the first sample (no previous to
   * differentiate against) or on a duplicate / stale packet (event time
   * did not advance) — the caller then emits no cadence rather than a
   * fabricated or repeated value.
   */
  private cadenceFromCrank(
    revolutions: number | undefined,
    eventTimeTicks: number | undefined,
    ticksPerSecond: number,
  ): number | undefined {
    if (revolutions === undefined || eventTimeTicks === undefined) return undefined;
    const prev = this.lastCrank;
    this.lastCrank = { revolutions, eventTimeTicks, ticksPerSecond };
    if (!prev) return undefined;
    const rpm = deriveCadenceRpm(
      prev.revolutions,
      prev.eventTimeTicks,
      revolutions,
      eventTimeTicks,
      ticksPerSecond,
    );
    return rpm === null ? undefined : rpm;
  }

  private hasAnyField(d: NormalizedFitnessData): boolean {
    return (
      d.powerWatts !== undefined ||
      d.cadenceRpm !== undefined ||
      d.speedKmh !== undefined ||
      d.heartRateBpm !== undefined ||
      d.distanceMeters !== undefined
    );
  }

  private emitData(d: NormalizedFitnessData): void {
    for (const cb of [...this.dataCbs]) cb(d);
  }

  private emitConnect(): void {
    for (const cb of [...this.connectCbs]) cb();
  }

  private emitDisconnect(reason?: string): void {
    for (const cb of [...this.disconnectCbs]) cb(reason);
  }
}
