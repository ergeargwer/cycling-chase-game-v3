// BLE adapter tests (Phase 5.1 Steps 2-4): adapter selection
// (electron / web / unsupported), unsupported browser -> null + no throw,
// unsubscribe idempotence, repeated connect/disconnect cycles with mock
// GATT objects (no duplicate listeners), disconnect handling, stale data
// handling, no resistance commands (writeValue is never attempted), and
// the simulation-never-overwrites-live-data guard at the
// FitnessDataAdapter boundary.
// No real device or browser: navigator.bluetooth / GATT / BleBridge are
// all mocked here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebBluetoothAdapter } from '../fitness/ble/WebBluetoothAdapter';
import { ElectronBleAdapter } from '../fitness/ble/ElectronBleAdapter';
import { createBleAdapter, detectRuntime, isWebBluetoothSupported } from '../fitness/ble/runtime';
import type { BikeData, BleBridgeAPI } from '../fitness/BleBridge';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import { EventBus } from '../core/EventBus';
import { STALE_AFTER_MS } from '../fitness/FitnessState';

// ---------------------------------------------------------------------------
// Mock Web Bluetooth objects
// ---------------------------------------------------------------------------

const FTMS_SVC = '00001826-0000-1000-8000-00805f9b34fb';
const CPS_SVC = '00001818-0000-1000-8000-00805f9b34fb';
const CSC_SVC = '00001816-0000-1000-8000-00805f9b34fb';
const HR_SVC = '0000180d-0000-1000-8000-00805f9b34fb';
const IB_CHAR = '00002ad2-0000-1000-8000-00805f9b34fb';
const CPS_CHAR = '00002a63-0000-1000-8000-00805f9b34fb';
const CSC_CHAR = '00002a5b-0000-1000-8000-00805f9b34fb';
const HR_CHAR = '00002a37-0000-1000-8000-00805f9b34fb';

class FakeCharacteristic {
  uuid: string;
  value: DataView | null = null;
  listeners = new Map<string, Set<(e: unknown) => void>>();
  startCalls = 0;
  stopCalls = 0;
  writeValueCalls = 0;
  constructor(uuid: string) {
    this.uuid = uuid;
  }
  addEventListener(type: string, cb: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }
  removeEventListener(type: string, cb: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(cb);
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
  async startNotifications(): Promise<void> {
    this.startCalls += 1;
  }
  async stopNotifications(): Promise<void> {
    this.stopCalls += 1;
  }
  async writeValue(_data: unknown): Promise<void> {
    this.writeValueCalls += 1;
  }
  async writeValueWithResponse(_data: unknown): Promise<void> {
    this.writeValueCalls += 1;
  }
  async writeValueWithoutResponse(_data: unknown): Promise<void> {
    this.writeValueCalls += 1;
  }
  emit(bytes: number[]): void {
    this.value = new DataView(new Uint8Array(bytes).buffer);
    for (const cb of [...(this.listeners.get('characteristicvaluechanged') ?? [])]) {
      cb({ target: { value: this.value } });
    }
  }
}

class FakeService {
  uuid: string;
  chars = new Map<string, FakeCharacteristic>();
  constructor(uuid: string, charUuids: string[]) {
    this.uuid = uuid;
    for (const u of charUuids) this.chars.set(u, new FakeCharacteristic(u));
  }
  async getCharacteristic(uuid: string): Promise<FakeCharacteristic> {
    const c = this.chars.get(uuid);
    if (!c) throw new Error(`no characteristic ${uuid}`);
    return c;
  }
}

class FakeServer {
  services = new Map<string, FakeService>();
  disconnectCalls = 0;
  constructor(services: FakeService[]) {
    for (const s of services) this.services.set(s.uuid, s);
  }
  async getPrimaryService(uuid: string): Promise<FakeService> {
    const s = this.services.get(uuid);
    if (!s) throw new Error(`no service ${uuid}`);
    return s;
  }
  disconnect(): void {
    this.disconnectCalls += 1;
  }
}

class FakeDevice {
  name = 'FakeTrainer';
  gatt: {
    connected: boolean;
    connect: () => Promise<FakeServer>;
    disconnect: () => void;
  };
  listeners = new Map<string, Set<(e: unknown) => void>>();
  constructor(private readonly server: FakeServer) {
    this.gatt = {
      connected: false,
      connect: async () => {
        this.gatt.connected = true;
        return server;
      },
      disconnect: () => {
        this.gatt.connected = false;
      },
    };
  }
  addEventListener(type: string, cb: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }
  removeEventListener(type: string, cb: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(cb);
  }
  emitGattDisconnected(): void {
    this.gatt.connected = false;
    for (const cb of [...(this.listeners.get('gattserverdisconnected') ?? [])]) cb({});
  }
}

class FakeBluetooth {
  device: FakeDevice;
  requestDeviceCalls = 0;
  availability = true;
  constructor(server: FakeServer) {
    this.device = new FakeDevice(server);
  }
  async getAvailability(): Promise<boolean> {
    return this.availability;
  }
  async requestDevice(_opts: unknown): Promise<FakeDevice> {
    this.requestDeviceCalls += 1;
    return this.device;
  }
}

function ftmsServer(): FakeServer {
  return new FakeServer([new FakeService(FTMS_SVC, [IB_CHAR])]);
}
function fullServer(): FakeServer {
  return new FakeServer([
    new FakeService(FTMS_SVC, [IB_CHAR]),
    new FakeService(CPS_SVC, [CPS_CHAR]),
    new FakeService(CSC_SVC, [CSC_CHAR]),
    new FakeService(HR_SVC, [HR_CHAR]),
  ]);
}
function charOf(server: FakeServer, svc: string, char: string): FakeCharacteristic {
  return server.services.get(svc)!.chars.get(char)!;
}
function u16le(v: number): [number, number] {
  return [v & 0xff, (v >> 8) & 0xff];
}
function i16le(v: number): [number, number] {
  const u = v & 0xffff;
  return [u & 0xff, (u >> 8) & 0xff];
}

/** Node 24 exposes globalThis.navigator as a getter-only property, so
 *  mocking it (and window) needs Object.defineProperty, not assignment. */
function setGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
    enumerable: true,
  });
}
function removeGlobal(name: string): void {
  delete (globalThis as Record<string, unknown>)[name];
}

/** Install a fake navigator.bluetooth; returns a restore function. */
function withBluetooth(bt: FakeBluetooth | undefined): () => void {
  const g = globalThis as Record<string, unknown>;
  const prevNavigator = g.navigator;
  const hadWindow = 'window' in g;
  const prevWindow = g.window;
  setGlobal('navigator', bt === undefined ? {} : { bluetooth: bt });
  removeGlobal('window');
  return () => {
    setGlobal('navigator', prevNavigator);
    if (hadWindow) setGlobal('window', prevWindow);
    else removeGlobal('window');
  };
}

// ---------------------------------------------------------------------------
// Runtime selection
// ---------------------------------------------------------------------------

test('ble-adapter: unsupported environment (Node, no window/bluetooth) -> null, no throw', () => {
  const restore = withBluetooth(undefined);
  try {
    assert.equal(detectRuntime(), 'unsupported');
    assert.equal(isWebBluetoothSupported(), false);
    assert.equal(createBleAdapter('auto'), null);
    assert.equal(createBleAdapter('web'), null);
    assert.equal(createBleAdapter('simulation'), null);
  } finally {
    restore();
  }
});

test('ble-adapter: electron runtime detected from window.bleBridge; auto picks Electron adapter', () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevNavigator = g.navigator;
  const hadWindow = 'window' in g;
  setGlobal('window', { bleBridge: {} });
  setGlobal('navigator', {});
  try {
    assert.equal(detectRuntime(), 'electron');
    const a = createBleAdapter('auto');
    assert.ok(a);
    assert.equal(a.kind, 'electron');
    a.dispose();
  } finally {
    if (hadWindow) setGlobal('window', prevWindow);
    else removeGlobal('window');
    setGlobal('navigator', prevNavigator);
  }
});

test('ble-adapter: web runtime with navigator.bluetooth -> auto picks WebBluetoothAdapter', () => {
  const restore = withBluetooth(new FakeBluetooth(ftmsServer()));
  const g = globalThis as Record<string, unknown>;
  const hadWindow = 'window' in g;
  const prevWindow = g.window;
  setGlobal('window', { document: {} });
  try {
    assert.equal(detectRuntime(), 'web');
    assert.equal(isWebBluetoothSupported(), true);
    const a = createBleAdapter('auto');
    assert.ok(a);
    assert.equal(a.kind, 'web-bluetooth');
    a.dispose();
  } finally {
    if (hadWindow) setGlobal('window', prevWindow);
    else removeGlobal('window');
    restore();
  }
});

test('ble-adapter: explicit web preference without bluetooth -> null; explicit simulation -> null', () => {
  const restore = withBluetooth(undefined);
  try {
    assert.equal(createBleAdapter('web'), null);
    assert.equal(createBleAdapter('simulation'), null);
  } finally {
    restore();
  }
});

// ---------------------------------------------------------------------------
// WebBluetoothAdapter
// ---------------------------------------------------------------------------

test('ble-adapter: web — connect discovers only the services the device exposes, subscribes, parses FTMS', async () => {
  const server = ftmsServer();
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    const seen: unknown[] = [];
    adapter.onData((d) => seen.push(d));
    let connected = 0;
    adapter.onConnect(() => connected++);
    await adapter.connect();
    assert.equal(adapter.isConnected, true);
    assert.equal(connected, 1);
    assert.equal(bt.requestDeviceCalls, 1);
    assert.deepEqual(adapter.discovered, [{ service: FTMS_SVC, characteristics: [IB_CHAR] }]);
    // FTMS: flags 0x0044 (bit 0=0 speed, bit 2 cadence, bit 6 power), speed 25, cad 90, power 250.
    charOf(server, FTMS_SVC, IB_CHAR).emit([
      0x44, 0x00, ...u16le(2500), ...u16le(180), ...i16le(250),
    ]);
    assert.equal(seen.length, 1);
    const d = seen[0] as { powerWatts: number; cadenceRpm: number; speedKmh: number; heartRateBpm?: number; source: string };
    assert.equal(d.powerWatts, 250);
    assert.equal(d.cadenceRpm, 90);
    assert.equal(d.speedKmh, 25);
    assert.equal(d.source, 'indoor-bike');
    assert.equal(d.heartRateBpm, undefined);
  } finally {
    adapter.dispose();
    restore();
  }
});

test('ble-adapter: web — HR + CSC + CPS notifications convert with correct source attribution; CSC speed is never fabricated', async () => {
  const server = fullServer();
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    const seen: { source: string; powerWatts?: number; cadenceRpm?: number; heartRateBpm?: number; speedKmh?: number }[] = [];
    adapter.onData((d) => seen.push(d));
    await adapter.connect();
    assert.equal(adapter.discovered.length, 4);

    // Heart rate, 8-bit, 72 bpm.
    charOf(server, HR_SVC, HR_CHAR).emit([0x00, 72]);
    // CSC: first crank packet stores the baseline, emits nothing (no cadence yet).
    charOf(server, CSC_SVC, CSC_CHAR).emit([0x02, ...u16le(100), ...u16le(0)]);
    assert.equal(seen.filter((s) => s.source === 'csc').length, 0);
    // CSC: +1 rev in 1024 ticks (1 s) -> 60 rpm. No speed: circumference unknown.
    charOf(server, CSC_SVC, CSC_CHAR).emit([0x02, ...u16le(101), ...u16le(1024)]);
    const csc = seen.filter((s) => s.source === 'csc');
    assert.equal(csc.length, 1);
    assert.equal(csc[0].cadenceRpm, 60);
    assert.equal(csc[0].speedKmh, undefined);
    // Duplicate CSC packet (same revs, same event time) is stale: no second emission.
    charOf(server, CSC_SVC, CSC_CHAR).emit([0x02, ...u16le(101), ...u16le(1024)]);
    assert.equal(seen.filter((s) => s.source === 'csc').length, 1);
    // Stopped pedalling: revs unchanged, time advanced -> cadence 0 (real, not stale).
    charOf(server, CSC_SVC, CSC_CHAR).emit([0x02, ...u16le(101), ...u16le(2048)]);
    assert.equal(seen.filter((s) => s.source === 'csc').length, 2);
    assert.equal(seen.filter((s) => s.source === 'csc')[1].cadenceRpm, 0);

    const hr = seen.filter((s) => s.source === 'heart-rate');
    assert.equal(hr.length, 1);
    assert.equal(hr[0].heartRateBpm, 72);

    // Cycling Power: power 200 W, crank baseline for this adapter's shared
    // crank tracker was set by CSC above (101 revs @ 2048 ticks); a CPS
    // packet with the same crank sample yields power but no cadence.
    charOf(server, CPS_SVC, CPS_CHAR).emit([0x20, 0x00, ...i16le(200), ...u16le(101), ...u16le(2048)]);
    const cps = seen.filter((s) => s.source === 'cycling-power');
    assert.equal(cps.length, 1);
    assert.equal(cps[0].powerWatts, 200);
    assert.equal(cps[0].cadenceRpm, undefined);
  } finally {
    adapter.dispose();
    restore();
  }
});

test('ble-adapter: web — no characteristic write is ever attempted', async () => {
  const server = fullServer();
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    await adapter.connect();
    charOf(server, FTMS_SVC, IB_CHAR).emit([0x44, 0x00, ...u16le(2500), ...u16le(180), ...i16le(250)]);
    charOf(server, HR_SVC, HR_CHAR).emit([0x00, 80]);
    charOf(server, CSC_SVC, CSC_CHAR).emit([0x02, ...u16le(10), ...u16le(0)]);
    charOf(server, CPS_SVC, CPS_CHAR).emit([0x00, 0x00, ...i16le(150)]);
    await adapter.disconnect();
    for (const svc of server.services.values()) {
      for (const ch of svc.chars.values()) {
        assert.equal(ch.writeValueCalls, 0, `${ch.uuid} must never be written to`);
      }
    }
  } finally {
    adapter.dispose();
    restore();
  }
});

test('ble-adapter: web — unsubscribe is idempotent and stops events; double-unsubscribe is safe', async () => {
  const server = ftmsServer();
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    await adapter.connect();
    let count = 0;
    const unsub = adapter.onData(() => count++);
    charOf(server, FTMS_SVC, IB_CHAR).emit([0x44, 0x00, ...u16le(2500), ...u16le(180), ...i16le(250)]);
    assert.equal(count, 1);
    unsub();
    unsub(); // second call is a no-op, must not throw
    charOf(server, FTMS_SVC, IB_CHAR).emit([0x44, 0x00, ...u16le(2500), ...u16le(180), ...i16le(260)]);
    assert.equal(count, 1, 'no events after unsubscribe');
  } finally {
    adapter.dispose();
    restore();
  }
});

test('ble-adapter: web — repeated connect/disconnect cycles add no duplicate listeners; gatt disconnect is surfaced', async () => {
  const server = ftmsServer();
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    const reasons: (string | undefined)[] = [];
    adapter.onDisconnect((r) => reasons.push(r));
    const ch = charOf(server, FTMS_SVC, IB_CHAR);
    for (let i = 0; i < 3; i++) {
      await adapter.connect();
      assert.equal(adapter.isConnected, true);
      assert.equal(ch.listenerCount('characteristicvaluechanged'), 1, `cycle ${i}: duplicate listener`);
      assert.equal(ch.startCalls, i + 1);
      ch.emit([0x44, 0x00, ...u16le(2500), ...u16le(180), ...i16le(200 + i)]);
      await adapter.disconnect();
      assert.equal(adapter.isConnected, false);
      assert.equal(ch.listenerCount('characteristicvaluechanged'), 0, `cycle ${i}: listener leak`);
    }
    assert.equal(reasons.length, 3);
    // GATT-level disconnect (device powered off / out of range).
    await adapter.connect();
    bt.device.emitGattDisconnected();
    assert.equal(adapter.isConnected, false);
    assert.equal(reasons.length, 4);
    assert.equal(reasons[3], 'gattserverdisconnected');
    // Manual reconnect after a GATT disconnect works (cached device reused).
    await adapter.connect();
    assert.equal(adapter.isConnected, true);
    assert.equal(ch.listenerCount('characteristicvaluechanged'), 1);
  } finally {
    adapter.dispose();
    restore();
  }
});

test('ble-adapter: web — connect with no bluetooth / unavailable bluetooth rejects; dispose blocks connect', async () => {
  const restore = withBluetooth(undefined);
  const adapter = new WebBluetoothAdapter();
  try {
    await assert.rejects(() => adapter.connect(), /not available/);
    assert.equal(adapter.isConnected, false);
  } finally {
    adapter.dispose();
    restore();
  }

  const bt = new FakeBluetooth(ftmsServer());
  bt.availability = false;
  const restore2 = withBluetooth(bt);
  const adapter2 = new WebBluetoothAdapter();
  try {
    await assert.rejects(() => adapter2.connect(), /not available/);
  } finally {
    adapter2.dispose();
    restore2();
  }

  const restore3 = withBluetooth(new FakeBluetooth(ftmsServer()));
  const adapter3 = new WebBluetoothAdapter();
  adapter3.dispose();
  await assert.rejects(() => adapter3.connect(), /disposed/);
  restore3();
});

test('ble-adapter: web — device with no supported service rejects and disconnects GATT', async () => {
  const server = new FakeServer([]);
  const bt = new FakeBluetooth(server);
  const restore = withBluetooth(bt);
  const adapter = new WebBluetoothAdapter();
  try {
    await assert.rejects(() => adapter.connect(), /No supported fitness service/);
    assert.equal(adapter.isConnected, false);
    assert.equal(server.disconnectCalls, 1);
  } finally {
    adapter.dispose();
    restore();
  }
});

// ---------------------------------------------------------------------------
// ElectronBleAdapter (fake BleBridge)
// ---------------------------------------------------------------------------

class FakeBridge implements BleBridgeAPI {
  dataCbs = new Set<(d: BikeData) => void>();
  connectCbs = new Set<(name: string) => void>();
  disconnectCbs = new Set<(msg: string) => void>();
  scanCalls = 0;
  disconnectCalls = 0;
  scanResult: { ok: boolean; name?: string; error?: string } = { ok: true, name: 'FakeTrainer' };
  async scan() {
    this.scanCalls += 1;
    return this.scanResult;
  }
  async setPower(): Promise<void> {}
  async disconnect(): Promise<void> {
    this.disconnectCalls += 1;
  }
  onData(cb: (d: BikeData) => void): () => void {
    this.dataCbs.add(cb);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.dataCbs.delete(cb);
    };
  }
  onConnect(cb: (name: string) => void): () => void {
    this.connectCbs.add(cb);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.connectCbs.delete(cb);
    };
  }
  onDisconnect(cb: (msg: string) => void): () => void {
    this.disconnectCbs.add(cb);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.disconnectCbs.delete(cb);
    };
  }
  emitData(d: BikeData): void {
    for (const cb of [...this.dataCbs]) cb(d);
  }
  emitConnect(name: string): void {
    for (const cb of [...this.connectCbs]) cb(name);
  }
  emitDisconnect(msg = 'lost'): void {
    for (const cb of [...this.disconnectCbs]) cb(msg);
  }
}

test('ble-adapter: electron — connect/scan, normalised data, hr 0 means no HR (undefined, never 0)', async () => {
  const bridge = new FakeBridge();
  const adapter = new ElectronBleAdapter(bridge);
  try {
    const seen: { powerWatts?: number; cadenceRpm?: number; heartRateBpm?: number; source: string }[] = [];
    adapter.onData((d) => seen.push(d));
    bridge.emitConnect('FakeTrainer');
    await adapter.connect();
    assert.equal(adapter.isConnected, true);
    assert.equal(adapter.kind, 'electron');
    bridge.emitData({ power: 200, cadence: 90, hr: 0 });
    bridge.emitData({ power: 210, cadence: 91, hr: 130 });
    assert.equal(seen.length, 2);
    assert.equal(seen[0].powerWatts, 200);
    assert.equal(seen[0].cadenceRpm, 90);
    assert.equal(seen[0].heartRateBpm, undefined);
    assert.equal(seen[0].source, 'indoor-bike');
    assert.equal(seen[1].heartRateBpm, 130);
    await adapter.disconnect();
    assert.equal(adapter.isConnected, false);
    assert.equal(bridge.disconnectCalls, 1);
  } finally {
    adapter.dispose();
  }
});

test('ble-adapter: electron — scan failure rejects and leaves the adapter disconnected; unsubscribe is idempotent', async () => {
  const bridge = new FakeBridge();
  bridge.scanResult = { ok: false, error: 'no-ble' };
  const adapter = new ElectronBleAdapter(bridge);
  try {
    await assert.rejects(() => adapter.connect(), /no-ble/);
    assert.equal(adapter.isConnected, false);
    let count = 0;
    const unsub = adapter.onData(() => count++);
    unsub();
    unsub();
    bridge.emitData({ power: 100, cadence: 80, hr: 90 });
    assert.equal(count, 0);
  } finally {
    adapter.dispose();
  }
});

test('ble-adapter: electron — dispose unsubscribes from the bridge; destroyed adapter gets no data', async () => {
  const bridge = new FakeBridge();
  const adapter = new ElectronBleAdapter(bridge);
  let count = 0;
  adapter.onData(() => count++);
  bridge.emitData({ power: 100, cadence: 80, hr: 90 });
  assert.equal(count, 1);
  adapter.dispose();
  adapter.dispose(); // idempotent
  assert.equal(bridge.dataCbs.size, 0);
  assert.equal(bridge.connectCbs.size, 0);
  assert.equal(bridge.disconnectCbs.size, 0);
  bridge.emitData({ power: 200, cadence: 90, hr: 100 });
  assert.equal(count, 1);
});

// ---------------------------------------------------------------------------
// Simulation-never-overwrites-live-data guard (FitnessDataAdapter boundary)
// ---------------------------------------------------------------------------

test('ble-adapter: simulation never overwrites live BLE data at the FitnessDataAdapter boundary', () => {
  const bridge = new FakeBridge();
  const bus = new EventBus();
  let now = 1_000_000;
  const adapter = new FitnessDataAdapter(bus, { bridge, now: () => now, simMode: 'deterministic', simSeed: 3 });
  try {
    bridge.emitConnect('FakeTrainer');
    bridge.emitData({ power: 250, cadence: 95, hr: 140 });
    assert.equal(adapter.snapshot().source, 'ble');
    assert.equal(adapter.snapshot().power, 250);
    // Advance the simulator well past many sim ticks while BLE stays fresh
    // (keep the BLE timestamp fresh so the stale rule does not fire).
    for (let i = 0; i < 10; i++) {
      now += 100;
      bridge.emitData({ power: 250, cadence: 95, hr: 140 });
      adapter.update(1);
    }
    assert.equal(adapter.snapshot().source, 'ble');
    assert.equal(adapter.snapshot().power, 250, 'sim ticks must not overwrite the live BLE value');
    // Only once BLE goes stale does the adapter fall back — and the
    // fallback value comes from the simulator, not the stale BLE sample.
    now += STALE_AFTER_MS + 100;
    adapter.update(0.016);
    assert.equal(adapter.snapshot().source, 'sim');
    assert.notEqual(adapter.snapshot().power, 250);
  } finally {
    adapter.destroy();
  }
});
