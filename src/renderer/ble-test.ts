// BLE test page — dev/test interface for the Phase 5.1 BLE layer.
// Talks to the BleAdapter contract directly (createBleAdapter), never to
// the game loop. Unsupported fields display as "unavailable", never 0.
// No resistance/ERG control anywhere on this page.
import { createBleAdapter, detectRuntime, isWebBluetoothSupported } from '../fitness/ble/runtime';
import type { BleAdapter, NormalizedFitnessData } from '../fitness/ble/BleAdapter';

type FitnessSource = NormalizedFitnessData['source'];
const SOURCES: FitnessSource[] = ['indoor-bike', 'cycling-power', 'csc', 'heart-rate'];

const $ = (id: string): HTMLElement | null => document.getElementById(id);
const setText = (id: string, text: string): void => {
  const el = $(id);
  if (el) el.textContent = text;
};
const fmt = (value: number | undefined, unit: string): string =>
  value === undefined ? 'unavailable' : `${value} ${unit}`;

// The BleAdapter contract does not guarantee a device name, and only the
// WebBluetoothAdapter documents `discovered`. Both are read best-effort:
// anything absent is shown as "unavailable", never guessed.
type DiscoveredInfo = { service: string; characteristics: string[] }[];
function readDiscovered(adapter: BleAdapter): DiscoveredInfo | undefined {
  const maybe = (adapter as unknown as { discovered?: DiscoveredInfo }).discovered;
  return Array.isArray(maybe) ? maybe : undefined;
}
function readDeviceName(adapter: BleAdapter): string | undefined {
  const a = adapter as unknown as {
    deviceName?: unknown;
    device?: { name?: unknown } | null;
    getDeviceName?: unknown;
  };
  if (typeof a.deviceName === 'string' && a.deviceName) return a.deviceName;
  if (typeof a.device?.name === 'string' && a.device.name) return a.device.name;
  if (typeof a.getDeviceName === 'function') {
    try {
      const name = (a.getDeviceName as () => unknown)();
      if (typeof name === 'string' && name) return name;
    } catch {
      // Fall through to unavailable.
    }
  }
  return undefined;
}

let adapter: BleAdapter | null = null;
let subscribed = false;
let latest: NormalizedFitnessData | null = null;
const lastSeenMs: Partial<Record<FitnessSource, number>> = {};
let simOn = false;
let simTimer: ReturnType<typeof setInterval> | null = null;

function log(message: string, kind: 'info' | 'error' = 'info'): void {
  const box = $('bt-log');
  if (!box) return;
  const line = document.createElement('div');
  line.className = kind === 'error' ? 'ble-log-error' : 'ble-log-info';
  line.textContent = `${new Date().toLocaleTimeString()} — ${message}`;
  box.prepend(line);
  while (box.children.length > 200) box.lastElementChild?.remove();
}

function renderCompat(): void {
  let runtime = 'unknown';
  try {
    runtime = detectRuntime();
  } catch (err) {
    log(`detectRuntime() failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }
  setText('bt-runtime', runtime);
  let supported = false;
  try {
    supported = isWebBluetoothSupported();
  } catch (err) {
    log(`isWebBluetoothSupported() failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }
  setText('bt-webbt', supported ? '是' : '否');
  const navBt = (navigator as unknown as { bluetooth?: unknown }).bluetooth !== undefined;
  setText('bt-navbt', navBt ? '存在' : '不存在');
  setText('bt-secure', window.isSecureContext ? '是' : '否（Web Bluetooth 需要 HTTPS 或 localhost）');
  setText('bt-ua', navigator.userAgent);
  if (runtime === 'unsupported' || !supported) {
    log('此瀏覽器不支援 Web Bluetooth — 連線按鈕將無法建立轉接器。', 'error');
  }
}

function renderMode(): void {
  const mode = simOn ? 'SIMULATION（模擬數據）' : adapter ? `LIVE · ${adapter.kind}` : 'LIVE（尚未建立轉接器）';
  setText('bt-mode', mode);
  setText('bt-gatt', adapter?.isConnected ? '已連線' : '未連線');
}

function renderDiscovered(): void {
  if (!adapter) {
    setText('bt-services', 'unavailable');
    setText('bt-chars', 'unavailable');
    return;
  }
  const discovered = readDiscovered(adapter);
  if (!discovered) {
    setText('bt-services', 'unavailable（此轉接器未提供服務清單）');
    setText('bt-chars', 'unavailable');
    return;
  }
  if (discovered.length === 0) {
    setText('bt-services', '尚未發現服務（連線後顯示）');
    setText('bt-chars', '—');
    return;
  }
  setText('bt-services', discovered.map((d) => d.service).join(', '));
  setText(
    'bt-chars',
    discovered.map((d) => `${d.service}: ${d.characteristics.join(', ') || '—'}`).join(' | '),
  );
}

function renderLive(): void {
  setText('bt-power', fmt(latest?.powerWatts, 'W'));
  setText('bt-cadence', fmt(latest?.cadenceRpm, 'RPM'));
  setText('bt-speed', fmt(latest?.speedKmh, 'km/h'));
  setText('bt-hr', fmt(latest?.heartRateBpm, 'BPM'));
  setText('bt-device', adapter ? (readDeviceName(adapter) ?? 'unavailable') : 'unavailable');
}

function renderFreshness(): void {
  const now = Date.now();
  for (const source of SOURCES) {
    const last = lastSeenMs[source];
    setText(`bt-fresh-${source}`, last === undefined ? '—' : `${now - last} ms`);
  }
}

function acceptSample(data: NormalizedFitnessData): void {
  latest = data;
  lastSeenMs[data.source] = Date.now();
  renderLive();
  renderDiscovered();
}

function onBleData(data: NormalizedFitnessData): void {
  try {
    acceptSample(data);
  } catch (err) {
    log(`封包處理錯誤：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

function ensureSubscriptions(): void {
  if (!adapter || subscribed) return;
  subscribed = true;
  adapter.onData(onBleData);
  adapter.onConnect(() => {
    log('轉接器已連線');
    renderMode();
    renderDiscovered();
    renderLive();
  });
  adapter.onDisconnect(() => {
    log('轉接器已中斷連線');
    renderMode();
  });
}

async function connect(): Promise<void> {
  if (simOn) {
    log('模擬模式開啟中 — 請先關閉模擬數據再連線。', 'error');
    return;
  }
  try {
    if (!adapter) {
      adapter = createBleAdapter('auto');
      if (!adapter) {
        log('createBleAdapter() 回傳 null — 此環境不支援 BLE。', 'error');
        renderMode();
        return;
      }
      log(`已建立轉接器（${adapter.kind}）`);
    }
    ensureSubscriptions();
    // Direct from the click handler: requestDevice needs a user gesture,
    // so do not insert unrelated awaits before connect().
    await adapter.connect();
    log('connect() 完成');
    renderMode();
    renderDiscovered();
    renderLive();
  } catch (err) {
    log(`連線失敗：${err instanceof Error ? err.message : String(err)}`, 'error');
    renderMode();
  }
}

async function disconnect(): Promise<void> {
  if (!adapter) {
    log('尚未建立轉接器。');
    return;
  }
  try {
    await adapter.disconnect();
    log('disconnect() 完成');
  } catch (err) {
    log(`中斷失敗：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
  renderMode();
}

async function reconnect(): Promise<void> {
  if (simOn) {
    log('模擬模式開啟中 — 請先關閉模擬數據再重新連線。', 'error');
    return;
  }
  if (!adapter) {
    await connect();
    return;
  }
  try {
    await adapter.disconnect();
  } catch {
    // Already disconnected — proceed to connect anyway.
  }
  try {
    ensureSubscriptions();
    await adapter.connect();
    log('手動重新連線完成');
  } catch (err) {
    log(`重新連線失敗：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
  renderMode();
  renderDiscovered();
  renderLive();
}

function setSim(on: boolean): void {
  simOn = on;
  const btn = $('bt-sim');
  if (btn) btn.textContent = on ? '模擬數據：開' : '模擬數據：關';
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
  if (on) {
    latest = null;
    log('模擬模式開啟 — 顯示合成數據，不連接任何裝置。');
    simTimer = setInterval(() => {
      const t = Date.now();
      acceptSample({
        powerWatts: 110 + Math.round(30 * Math.sin(t / 5000)),
        cadenceRpm: 82 + Math.round(6 * Math.sin(t / 7000)),
        speedKmh: 28 + Math.round(4 * Math.sin(t / 5000)),
        heartRateBpm: 128 + Math.round(8 * Math.sin(t / 9000)),
        timestamp: t,
        source: 'indoor-bike',
      });
    }, 1000);
  } else {
    latest = null;
    renderLive();
    log('模擬模式關閉。');
  }
  renderMode();
}

$('bt-connect')?.addEventListener('click', () => void connect());
$('bt-disconnect')?.addEventListener('click', () => void disconnect());
$('bt-reconnect')?.addEventListener('click', () => void reconnect());
$('bt-sim')?.addEventListener('click', () => setSim(!simOn));
$('bt-clear-log')?.addEventListener('click', () => {
  const box = $('bt-log');
  if (box) box.innerHTML = '';
});

renderCompat();
renderMode();
renderLive();
renderFreshness();
setInterval(renderFreshness, 250);
log('BLE 測試頁已載入。');
