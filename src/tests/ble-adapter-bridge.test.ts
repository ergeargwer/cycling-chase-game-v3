// BleAdapterBridge + Phase 5.1 sim-guard tests. No real BLE, browser, or
// GPU: a fake BleAdapter implements the src/fitness/ble contract
// (BleAdapter / NormalizedFitnessData) structurally.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BleAdapterBridge } from '../fitness/BleAdapterBridge';
import type { BleAdapter, NormalizedFitnessData } from '../fitness/ble/BleAdapter';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import { EventBus } from '../core/EventBus';

type DataCb = (d: NormalizedFitnessData) => void;
type VoidCb = () => void;

class FakeAdapter implements BleAdapter {
  readonly kind: 'electron' | 'web-bluetooth' | 'simulation' = 'web-bluetooth';
  isConnected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  disposeCalls = 0;
  connectFailsWith: Error | null = null;
  private dataCbs = new Set<DataCb>();
  private connectCbs = new Set<VoidCb>();
  private disconnectCbs = new Set<VoidCb>();

  async connect(): Promise<void> {
    this.connectCalls += 1;
    if (this.connectFailsWith) throw this.connectFailsWith;
    this.isConnected = true;
    for (const cb of [...this.connectCbs]) cb();
  }

  async disconnect(): Promise<void> {
    this.disconnectCalls += 1;
    this.isConnected = false;
    for (const cb of [...this.disconnectCbs]) cb();
  }

  onData(cb: DataCb): () => void {
    this.dataCbs.add(cb);
    return () => {
      this.dataCbs.delete(cb);
    };
  }

  onConnect(cb: VoidCb): () => void {
    this.connectCbs.add(cb);
    return () => {
      this.connectCbs.delete(cb);
    };
  }

  onDisconnect(cb: VoidCb): () => void {
    this.disconnectCbs.add(cb);
    return () => {
      this.disconnectCbs.delete(cb);
    };
  }

  dispose(): void {
    this.disposeCalls += 1;
  }

  emitData(d: NormalizedFitnessData): void {
    for (const cb of [...this.dataCbs]) cb(d);
  }
}

const sample = (over: Partial<NormalizedFitnessData> = {}): NormalizedFitnessData => ({
  timestamp: 1_000_000,
  source: 'indoor-bike',
  ...over,
});

test('ble bridge: scan() connects the adapter and reports the transport label', async () => {
  const adapter = new FakeAdapter();
  const bridge = new BleAdapterBridge(adapter);
  assert.equal(bridge.transportKind, 'web-bluetooth');
  const res = await bridge.scan();
  assert.equal(res.ok, true);
  assert.equal(res.name, 'Web Bluetooth');
  assert.equal(adapter.connectCalls, 1);
  // Second scan while connected returns immediately without reconnecting.
  const again = await bridge.scan();
  assert.equal(again.ok, true);
  assert.equal(adapter.connectCalls, 1);
});

test('ble bridge: scan() failure is reported, not thrown', async () => {
  const adapter = new FakeAdapter();
  adapter.connectFailsWith = new Error('User cancelled');
  const bridge = new BleAdapterBridge(adapter);
  const res = await bridge.scan();
  assert.equal(res.ok, false);
  assert.equal(res.error, 'User cancelled');
});

test('ble bridge: data maps NormalizedFitnessData to BikeData; absent fields become 0', async () => {
  const adapter = new FakeAdapter();
  const bridge = new BleAdapterBridge(adapter);
  const seen: { power: number; cadence: number; hr: number }[] = [];
  bridge.onData((d) => seen.push(d));
  await bridge.scan();
  adapter.emitData(sample({ powerWatts: 180, cadenceRpm: 88 }));
  adapter.emitData(sample({ powerWatts: 200, cadenceRpm: 90, heartRateBpm: 140 }));
  assert.deepEqual(seen[0], { power: 180, cadence: 88, hr: 0 });
  assert.deepEqual(seen[1], { power: 200, cadence: 90, hr: 140 });
});

test('ble bridge: disconnect() and dispose() reach the adapter', async () => {
  const adapter = new FakeAdapter();
  const bridge = new BleAdapterBridge(adapter);
  await bridge.scan();
  await bridge.disconnect();
  assert.equal(adapter.disconnectCalls, 1);
  assert.equal(adapter.isConnected, false);
  bridge.dispose();
  assert.equal(adapter.disposeCalls, 1);
});

test('ble bridge: adapter destroy disposes the bridge adapter exactly once', async () => {
  const bus = new EventBus();
  const adapter = new FakeAdapter();
  const bridge = new BleAdapterBridge(adapter);
  const fitness = new FitnessDataAdapter(bus, { bridge, simMode: 'deterministic', simSeed: 3 });
  await bridge.scan();
  adapter.emitData(sample({ powerWatts: 180, cadenceRpm: 88, heartRateBpm: 130 }));
  assert.equal(fitness.snapshot().source, 'ble');
  fitness.destroy();
  assert.equal(adapter.disposeCalls, 1);
  fitness.destroy();
  assert.equal(adapter.disposeCalls, 1);
});

test('fitness: simulator does not advance while live BLE is fresh (Phase 5.1 guard)', () => {
  const bus = new EventBus();
  let now = 1_000_000;
  const fresh = new FitnessDataAdapter(bus, {
    simMode: 'deterministic',
    simSeed: 42,
    targetPower: 120,
    now: () => now,
  });
  const firstPower = fresh.snapshot().power;
  fresh.destroy();

  const adapter = new FitnessDataAdapter(bus, {
    simMode: 'deterministic',
    simSeed: 42,
    targetPower: 120,
    now: () => now,
  });
  adapter.injectBleSample(200, 90, 130);
  assert.equal(adapter.snapshot().source, 'ble');
  // 5 s of frames with fresh BLE: the sim must not tick underneath.
  adapter.update(5);
  assert.equal(adapter.snapshot().source, 'ble');
  assert.equal(adapter.snapshot().power, 200);
  // Disconnect: the sim resumes from where it froze (tick 1), not tick 6.
  adapter.injectBleDisconnect();
  assert.equal(adapter.snapshot().source, 'sim');
  assert.equal(adapter.snapshot().power, firstPower);
  adapter.destroy();
});
