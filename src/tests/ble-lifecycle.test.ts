// BLE lifecycle tests (Phase 5): subscription handles, unsubscribe/disposal,
// repeated connect/disconnect, repeated session start/stop, stale data,
// simulation fallback, listener cleanup, no duplicate data updates.
// No real trainer, browser, or GPU: a fake BleBridge counts subscriptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import { EventBus } from '../core/EventBus';
import type { BikeData, BleBridgeAPI } from '../fitness/BleBridge';
import { STALE_AFTER_MS } from '../fitness/FitnessState';

class FakeBridge implements BleBridgeAPI {
  dataCbs = new Set<(d: BikeData) => void>();
  connectCbs = new Set<(name: string) => void>();
  disconnectCbs = new Set<(msg: string) => void>();
  scanCalls = 0;
  disconnectCalls = 0;
  scanResult: { ok: boolean; name?: string; error?: string } = { ok: true, name: 'FakeTrainer' };
  scanDelayMs = 0;

  async scan() {
    this.scanCalls += 1;
    if (this.scanDelayMs > 0) await new Promise((r) => setTimeout(r, this.scanDelayMs));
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
  get subscriptionCount(): number {
    return this.dataCbs.size + this.connectCbs.size + this.disconnectCbs.size;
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

function adapterWith(bridge: FakeBridge, nowFn?: () => number) {
  const bus = new EventBus();
  const events: string[] = [];
  bus.on('fitness:source-changed', (p) => events.push(`source:${p.source}`));
  bus.on('fitness:stale', () => events.push('stale'));
  const adapter = new FitnessDataAdapter(bus, { bridge, now: nowFn ?? (() => 1_000_000), simMode: 'deterministic', simSeed: 3 });
  return { bus, adapter, events };
}

test('ble: adapter subscribes exactly 3 listeners; destroy unsubscribes all of them', () => {
  const bridge = new FakeBridge();
  const { adapter } = adapterWith(bridge);
  assert.equal(bridge.subscriptionCount, 3);
  adapter.destroy();
  assert.equal(bridge.subscriptionCount, 0);
  // Destroy is idempotent; a second call changes nothing.
  adapter.destroy();
  assert.equal(bridge.subscriptionCount, 0);
});

test('ble: destroyed adapter receives no further data (no duplicate/late updates)', () => {
  const bridge = new FakeBridge();
  const { adapter } = adapterWith(bridge);
  bridge.emitData({ power: 200, cadence: 90, hr: 130 });
  assert.equal(adapter.snapshot().source, 'ble');
  adapter.destroy();
  bridge.emitData({ power: 250, cadence: 95, hr: 140 });
  // Snapshot stays sim after destroy; the destroyed adapter ignores the sample.
  assert.equal(adapter.snapshot().source, 'sim');
  assert.equal(adapter.duplicateSampleCount, 0);
});

test('ble: two adapters are independent — destroying one does not silence the other', () => {
  const bridge = new FakeBridge();
  const a = adapterWith(bridge);
  const b = adapterWith(bridge);
  assert.equal(bridge.subscriptionCount, 6);
  bridge.emitData({ power: 180, cadence: 88, hr: 120 });
  assert.equal(a.adapter.snapshot().source, 'ble');
  assert.equal(b.adapter.snapshot().source, 'ble');
  a.adapter.destroy();
  assert.equal(bridge.subscriptionCount, 3);
  bridge.emitData({ power: 190, cadence: 89, hr: 121 });
  assert.equal(b.adapter.snapshot().power, 190);
  assert.equal(a.adapter.snapshot().source, 'sim');
  b.adapter.destroy();
  assert.equal(bridge.subscriptionCount, 0);
});

test('ble: repeated connect/disconnect cycles (10x) leave exactly one live subscription set and fall back to sim each time', () => {
  const bridge = new FakeBridge();
  const { adapter, events } = adapterWith(bridge);
  for (let i = 0; i < 10; i++) {
    bridge.emitConnect('FakeTrainer');
    assert.equal(adapter.isBleConnected, true);
    bridge.emitData({ power: 150 + i, cadence: 85, hr: 120 });
    assert.equal(adapter.snapshot().source, 'ble');
    bridge.emitDisconnect();
    assert.equal(adapter.isBleConnected, false);
    assert.equal(adapter.snapshot().source, 'sim');
    assert.equal(bridge.subscriptionCount, 3, `cycle ${i}: subscription leak`);
  }
  assert.equal(events.filter((e) => e === 'source:sim').length, 10);
  adapter.destroy();
});

test('ble: repeated session resetSession() does not touch the BLE connection', () => {
  const bridge = new FakeBridge();
  const { adapter } = adapterWith(bridge);
  bridge.emitConnect('FakeTrainer');
  bridge.emitData({ power: 200, cadence: 90, hr: 130 });
  for (let i = 0; i < 5; i++) {
    adapter.resetSession();
    assert.equal(adapter.isBleConnected, true);
    assert.equal(adapter.snapshot().source, 'ble');
    assert.equal(adapter.snapshot().power, 200);
  }
  adapter.destroy();
});

test('ble: stale data still falls back to sim and is not reused', () => {
  let now = 1_000_000;
  const bridge = new FakeBridge();
  const { adapter, events } = adapterWith(bridge, () => now);
  bridge.emitConnect('FakeTrainer');
  bridge.emitData({ power: 250, cadence: 95, hr: 140 });
  assert.equal(adapter.snapshot().source, 'ble');
  now += STALE_AFTER_MS + 100;
  adapter.update(0.016);
  assert.equal(adapter.snapshot().source, 'sim');
  assert.ok(events.includes('stale'));
  assert.ok(adapter.snapshot().power !== 250);
  assert.equal(adapter.bleConnectionState, 'stale'); // link up, but no fresh sample — stale, not 'connected'
  adapter.destroy();
});

test('ble: scan guard — concurrent scans return already-scanning; scan while connected returns the device', async () => {
  const bridge = new FakeBridge();
  bridge.scanDelayMs = 30;
  const { adapter } = adapterWith(bridge);
  const first = adapter.scanBle();
  const second = await adapter.scanBle();
  assert.equal(second.ok, false);
  assert.equal(second.error, 'already-scanning');
  const firstRes = await first;
  assert.equal(firstRes.ok, true);
  assert.equal(bridge.scanCalls, 1, 'the second scan must not start a second bridge scan');
  // Connected: scan is a no-op returning the current device.
  bridge.emitConnect('FakeTrainer');
  const third = await adapter.scanBle();
  assert.equal(third.ok, true);
  assert.equal(third.name, 'FakeTrainer');
  assert.equal(bridge.scanCalls, 1);
  adapter.destroy();
});

test('ble: disconnectBle falls back to sim even when the bridge emits nothing', async () => {
  const bridge = new FakeBridge();
  const { adapter } = adapterWith(bridge);
  bridge.emitConnect('FakeTrainer');
  bridge.emitData({ power: 200, cadence: 90, hr: 130 });
  assert.equal(adapter.snapshot().source, 'ble');
  // A bridge that never emits onDisconnect: disconnectBle still falls back.
  bridge.disconnectCbs.clear();
  await adapter.disconnectBle();
  assert.equal(adapter.snapshot().source, 'sim');
  assert.equal(bridge.disconnectCalls, 1);
  adapter.destroy();
});

test('ble: duplicate identical samples are counted, not applied twice over (values stay idempotent)', () => {
  const bridge = new FakeBridge();
  const { adapter } = adapterWith(bridge);
  bridge.emitData({ power: 180, cadence: 88, hr: 120 });
  bridge.emitData({ power: 180, cadence: 88, hr: 120 });
  bridge.emitData({ power: 180, cadence: 88, hr: 120 });
  assert.equal(adapter.duplicateSampleCount, 2);
  assert.equal(adapter.snapshot().power, 180);
  adapter.destroy();
});
