# Web Bluetooth Architecture — Cycling Chase Game v3, Phase 5.1

Date: 2026-12-11. Status: implemented, unit-tested, web build verified. Hardware
validation NOT VERIFIED (no physical trainer in this environment).

## Goal

Add a browser runtime target to the game so it can connect directly to a smart
trainer (ThinkRider XX PRO) through the Web Bluetooth API, with no Electron
required. The web build is an additional runtime target, not a replacement for
Electron. Electron BLE (Noble) is preserved and still works.

## Design principles

- **One normalized data shape.** Both transports produce the same
  `NormalizedFitnessData`. Game logic never knows which transport is live.
- **Read-only BLE.** No control-point writes, no resistance/ERG commands, no
  `writeValue` calls anywhere. The only BLE operations are: request a device,
  connect GATT, discover services/characteristics, subscribe to notifications,
  disconnect.
- **No fabricated values.** Every sensor field is optional. A sensor the device
  does not expose is `undefined`, never `0`. The game HUD and the BLE test page
  show unavailable fields as unavailable.
- **Simulation never overwrites live data.** While a live BLE source is
  connected and fresh, simulator ticks are skipped. Only staleness or
  disconnect falls back to simulation.
- **Idempotent unsubscribes everywhere.** Every event subscription returns an
  unsubscribe function that is safe to call twice and never fires after it runs.

## Components

### `src/fitness/ble/BleAdapter.ts` — the contract

```ts
interface BleAdapter {
  readonly kind: 'electron' | 'web-bluetooth' | 'simulation';
  readonly isConnected: boolean;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onData(cb: (d: NormalizedFitnessData) => void): () => void;
  onConnect(cb: () => void): () => void;
  onDisconnect(cb: (reason?: string) => void): () => void;
  dispose(): void;
}

interface NormalizedFitnessData {
  powerWatts?: number;
  cadenceRpm?: number;
  speedKmh?: number;
  heartRateBpm?: number;
  distanceMeters?: number;
  timestamp: number;
  source: 'indoor-bike' | 'cycling-power' | 'csc' | 'heart-rate';
}
```

`source` records which characteristic each measurement came from, so the UI
and diagnostics can attribute every value. `timestamp` is `Date.now()` at
receipt. A shared `idempotentUnsubscribe()` helper backs all subscriptions.

### `src/fitness/ble/parsers.ts` — protocol parsers

Pure functions, no I/O, fully unit-tested:

| Parser | Characteristic | Notes |
|---|---|---|
| `parseIndoorBikeData` | FTMS Indoor Bike Data 0x2AD2 | 16-bit flags; FTMS bit 0 is inverted (0 = speed present). Speed, cadence, distance, resistance, power, energy, HR, MET, elapsed/remaining time. |
| `parseCyclingPowerMeasurement` | Cycling Power 0x2A63 | 16-bit flags, instantaneous power int16; optional pedal balance, accumulated torque, wheel/crank revolution data, extreme force/torque/angles, dead-spot, accumulated energy. |
| `parseCscMeasurement` | CSC 0x2A5B | 8-bit flags; cumulative wheel/crank revolutions + 1/1024 s event times. |
| `parseHeartRateMeasurement` | Heart Rate 0x2A37 | 8-bit flags; HR uint8 or uint16; optional energy expended and RR-intervals. |

All parsers return `null` on invalid packet length and `undefined` for missing
optional fields. Little-endian throughout. `deriveCadenceRpm` /
`hasEventTimeAdvanced` convert revolution counters into cadence with uint16
wrap handling; a first packet or a duplicate packet (same event time) yields no
cadence rather than a fabricated or repeated value. Cadence 0 is emitted only
when the event time advances while revolutions do not (rider stopped).

Speed is never derived from wheel revolutions: wheel circumference is unknown,
so emitting a speed would fabricate data.

### `src/fitness/ble/WebBluetoothAdapter.ts` — browser transport

- Guards every `navigator.bluetooth` access; the module imports cleanly in
  Node/tests (no top-level `navigator` access).
- `connect()` calls `navigator.bluetooth.requestDevice()` (must run inside a
  user gesture — the test page's Connect button calls it directly; the menu
  scan path keeps the async chain short) with filters for the four services,
  then connects GATT and probes each service/characteristic in turn:
  FTMS 0x1826 / 0x2AD2, Cycling Power 0x1818 / 0x2A63, CSC 0x1816 / 0x2A5B,
  Heart Rate 0x180D / 0x2A37. Only characteristics the device actually exposes
  are subscribed to; the result is published in `discovered: { service,
  characteristics[] }[]` for the test page.
- Notifications are parsed with the parsers above and emitted as
  `NormalizedFitnessData` with correct `source` attribution. CSC and Cycling
  Power share one last-crank sample (a device exposing both reports the same
  crank), so a duplicate crank sample yields power but no cadence.
- Handles `gattserverdisconnected`; `connect()` again performs manual
  reconnect (reuses the cached device, falls back to a fresh
  `requestDevice()`). `dispose()` removes all listeners and disconnects GATT.
- No characteristic is ever written to; the control-point characteristic is
  never requested.

### `src/fitness/ble/ElectronBleAdapter.ts` — Electron transport

Thin wrapper over the existing `BleBridge`/IPC/Noble path. Same
`BleAdapter` interface, same `NormalizedFitnessData` shape, same unsubscribe
semantics. Converts legacy `BikeData` to normalized data (`hr === 0` →
`heartRateBpm: undefined`, matching `FitnessDataAdapter`'s convention).
`setPower` is never called. Accepts an injected bridge for tests.

### `src/fitness/ble/runtime.ts` — runtime detection and selection

- `detectRuntime()`: `'electron'` when `window.bleBridge` / `window.electron` /
  `window.electronAPI` is present, `'web'` in a browser, `'unsupported'`
  otherwise (Node, SSR, no window).
- `isWebBluetoothSupported()`: safe in Node (returns `false`).
- `createBleAdapter(preferred = 'auto')`: `'auto'` picks Electron adapter in
  Electron, Web Bluetooth adapter in a supported browser, `null` when
  unsupported. It never silently falls back to simulation; `'simulation'`
  returns `null` because simulation is not a `BleAdapter` — it is an explicit
  user choice handled by the game.

### `src/fitness/BleAdapterBridge.ts` — the single translation point

Adapts the new `BleAdapter` contract to the legacy `BleBridgeAPI` that
`FitnessDataAdapter` already consumes. This is the only place the two shapes
meet. `scan()` → `adapter.connect()`; `onData` maps `NormalizedFitnessData` →
legacy `BikeData` (an absent field becomes `0` at this boundary only —
`FitnessDataAdapter` already treats HR 0 as null, and power/cadence 0 are valid
"no data" values on the game path). `setPower` is a deliberate no-op (no ERG).
`dispose()` forwards to the adapter. `transportKind` reports the adapter kind
for the HUD.

### Runtime selection wiring

`src/renderer/index.ts` `resolveBleOptions()` dynamically imports
`../fitness/ble/runtime` before constructing the game and passes a
`GameOptions { fitnessBridge?, bleUnsupported? }` into `Game`. Electron →
`createBleAdapter('auto')` (ElectronBleAdapter); supported browser →
WebBluetoothAdapter; unsupported browser → `{ bleUnsupported: true }` (no
bridge, simulation plus a menu message, never a silent fallback). If the BLE
module fails to load, boot falls back to the built-in bridge/sim and the game
still starts.

`Game` keeps a `bleConnecting` flag around `scanBle()` and calls
`refreshHudConnection()` each frame before `hud.update()`. The HUD pill shows
source + status: `Electron BLE · 已連線`, `Web Bluetooth · 連線中…`,
`Simulation · 已連線`, `Unsupported · 未連線`, stale → `已連線（過期）`.
`WorldStatusUI.setBleUnsupported()` shows a clear compatibility message and
disables the scan button in unsupported browsers.

### Simulation guard

In `FitnessDataAdapter.update()`: while `source === 'ble'` AND the sample is
fresh, simulator ticks are skipped (the sim freezes in place). The staleness
check still runs every frame, so a dead link falls back to simulation and the
sim resumes where it froze. `snapshot()` returns BLE data while the source is
`'ble'`; only staleness/disconnect switches it to sim, and the fallback value
comes from the simulator, never from a replayed stale sample. The existing
3 s stale rule is unchanged.

## Web build and deployment

- Vite config already supported `VITE_BASE` (default `'./'`); the Pages
  workflow passes `VITE_BASE=/cycling-chase-game-v3/`.
- `vite.config.ts` has `rollupOptions.input` for two entries: `index.html`
  (the game) and `ble-test.html` (the BLE test page).
- The renderer import graph contains no `noble`, `ipcRenderer`,
  `child_process`, or `electron` imports. Noble lives only in
  `src/main/ble-manager.ts` (Electron main process, separate tsconfig, outside
  the Vite graph). Verified: no `noble` string in `dist/` output.
- `.github/workflows/deploy-pages.yml`: push to `main` + manual dispatch;
  checkout, Node 22, `npm install` (NOT `npm ci` — `package-lock.json` is not
  tracked), `npm test`, `npx tsc --noEmit`,
  `VITE_BASE=/cycling-chase-game-v3/ npm run build:web`, configure-pages,
  upload-pages-artifact (`dist/`), deploy-pages. Permissions: contents read,
  pages write, id-token write. Concurrency group `pages`.
- One-time manual step: repo Settings → Pages → "Build and deployment" →
  Source: **GitHub Actions**. The workflow cannot enable Pages itself.

## Web BLE test page

`src/renderer/ble-test.html` + `src/renderer/ble-test.ts`, linked from the
game page footer ("BLE 測試頁", relative `./ble-test.html` so it works under
both `./` and the Pages base path). Shows: browser compatibility (runtime,
Web Bluetooth support, `navigator.bluetooth`, secure context, UA), Connect
button (direct user gesture), device name, GATT status, discovered services +
characteristics, live Power / Cadence / Speed / Heart Rate, per-source data
freshness in ms, Disconnect, Manual reconnect, LIVE/SIMULATION mode indicator
(sim toggle feeds synthetic samples through the same display path), and a
capped diagnostics log (200 lines) for connection/parsing errors.
Unsupported fields show `unavailable`, never `0`.

## What is NOT verified

- **Physical hardware.** No ThinkRider XX PRO (or any trainer) exists in this
  environment. All BLE behavior is validated against mocked GATT objects and
  hand-built packets only. See `docs/THINKRIDER-XX-PRO-TEST-REPORT.md` for the
  procedure and the evidence still needed.
- **Browser runtime.** The production build loads and serves correctly (HTTP
  200 on `index.html`, `ble-test.html`, and the main bundle), but the Web
  Bluetooth permission prompt and live GATT flow have not run in a real
  browser here.
- **Electron packaging.** Still BLOCKED (electron-builder stalls rebuilding
  `@abandonware/noble`, Phase 5). The Electron app runs from source under
  xvfb; the packaged app was not produced in this phase.
- **60 FPS.** Still NOT VERIFIED (1.82 FPS under software rendering, Phase 5).

## Files

- `src/fitness/ble/BleAdapter.ts`, `parsers.ts`, `WebBluetoothAdapter.ts`,
  `ElectronBleAdapter.ts`, `runtime.ts`
- `src/fitness/BleAdapterBridge.ts`
- `src/renderer/ble-test.html`, `src/renderer/ble-test.ts`
- `src/tests/ble-parsers.test.ts`, `src/tests/ble-adapter.test.ts`,
  `src/tests/ble-adapter-bridge.test.ts`
- `.github/workflows/deploy-pages.yml`
- Modified (additive): `src/renderer/index.ts`, `src/core/Game.ts`,
  `src/ui/HUDManager.ts`, `src/ui/WorldStatusUI.ts`,
  `src/fitness/FitnessDataAdapter.ts`, `src/fitness/BleBridge.ts`,
  `src/renderer/index.html`, `src/renderer/styles.css`, `vite.config.ts`
