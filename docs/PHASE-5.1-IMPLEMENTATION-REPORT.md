# Phase 5.1 Implementation Report — GitHub Pages & Web Bluetooth Integration

Date: 2026-12-11. Branch: `main` (commit after this phase — see §6).

## 1. Objective

Deploy Cycling Chase Game v3 to GitHub Pages and implement direct
browser-based BLE connectivity to the ThinkRider XX PRO smart trainer. The web
version is an additional runtime target, not a replacement for Electron.

## 2. What was built

### Step 1 — Repository audit

`docs/PHASE-5.1-IMPLEMENTATION-PLAN.md` (audit agent). Findings:

- Repo was clean on `main`, single commit `09d5b98`, 297 tracked files, zero
  secrets committed; `.gitignore` covers `node_modules/`, `dist/`,
  `dist-electron/`, `release/`, `.env`, `*.log`, `.DS_Store`.
- Vite was already Pages-ready (`VITE_BASE` env, default `'./'`); no
  `.github/` workflow existed; `package-lock.json` is NOT tracked (so the
  workflow uses `npm install`, not `npm ci`).
- BLE data flow (Electron only) verified by reading: Noble
  (`src/main/ble-manager.ts`, FTMS 0x1826 / Indoor Bike Data 0x2AD2 / HR
  0x2A37) → IPC (double-registration guard) → preload `window.bleBridge` →
  `BleBridge` → `FitnessDataAdapter` (3 s stale rule → sim fallback, no
  auto-reconnect) → `Game` → `HUDManager` (source pill: SIM / BLE 已連線 /
  BLE 過期 → SIM). No Web Bluetooth existed anywhere in `src/` or `docs/`.
- `@abandonware/noble` is imported only by `src/main/ble-manager.ts` (lazy
  dynamic import), so the web bundle contains no native code.

### Steps 2–4 — BLE adapter abstraction, Web Bluetooth, parsers

New module `src/fitness/ble/`:

- `BleAdapter.ts` — `BleAdapter` interface (`connect`, `disconnect`,
  `onData`, `onConnect`, `onDisconnect`, `dispose`; all subscriptions return
  idempotent unsubscribe functions), `NormalizedFitnessData` (every sensor
  field optional; unavailable = `undefined`, never fabricated), `BleRuntime`,
  shared `idempotentUnsubscribe()` helper.
- `parsers.ts` — `parseIndoorBikeData`, `parseCyclingPowerMeasurement`,
  `parseCscMeasurement`, `parseHeartRateMeasurement`; `deriveCadenceRpm` /
  `hasEventTimeAdvanced` with uint16 wrap handling. Invalid lengths → `null`;
  missing fields → `undefined`.
- `WebBluetoothAdapter.ts` — `navigator.bluetooth` only, no top-level
  `navigator` access. Probes FTMS 0x1826/0x2AD2, Cycling Power 0x1818/0x2A63,
  CSC 0x1816/0x2A5B, Heart Rate 0x180D/0x2A37; subscribes only to what the
  device exposes; public `discovered` list. Handles
  `gattserverdisconnected`, manual reconnect (cached device, fresh
  `requestDevice()` fallback), `dispose()` removes listeners and disconnects
  GATT. **No characteristic write exists anywhere; the control-point
  characteristic is never requested.**
- `ElectronBleAdapter.ts` — thin wrapper over the existing `BleBridge`/IPC
  path; same interface and data shape; `setPower` never called.
- `runtime.ts` — `detectRuntime()`, `isWebBluetoothSupported()` (safe in
  Node), `createBleAdapter()` — `'auto'` picks Electron → Web Bluetooth →
  `null`; never silently falls back to simulation.

Parser corrections verified against Bluetooth SIG specs (deviations from the
original brief, all deliberate): FTMS bit 0 is inverted (0 = speed present);
Cycling Power has further optional fields after crank data, consumed in spec
order; CSC speed is never emitted (wheel circumference unknown — emitting it
would fabricate data); first crank packet emits no cadence, duplicate packets
emit nothing; CSC and Cycling Power share one last-crank sample.

### Step 5 — Runtime selection

- `src/fitness/BleAdapterBridge.ts` (new, the single translation point) —
  adapts `BleAdapter` to the legacy `BleBridgeAPI` `FitnessDataAdapter`
  consumes. Absent field → `0` at this boundary only; `setPower` is a
  deliberate no-op.
- `src/renderer/index.ts` — `resolveBleOptions()` dynamically imports the BLE
  runtime module before constructing the game; Electron → ElectronBleAdapter,
  supported browser → WebBluetoothAdapter, unsupported → `{ bleUnsupported:
  true }` (menu message, never a silent fallback); module load failure falls
  back to the built-in bridge/sim and the game still starts.
- `Game` — additive `GameOptions { fitnessBridge?, bleUnsupported? }`,
  `bleConnecting` flag, per-frame `refreshHudConnection()`; character wiring
  untouched. HUD pill shows source + status; `WorldStatusUI` shows a clear
  compatibility message and disables the scan button when unsupported.
- Simulation guard in `FitnessDataAdapter.update()`: while `source === 'ble'`
  AND the sample is fresh, simulator ticks are skipped; the staleness check
  still runs every frame so a dead link falls back and the sim resumes where
  it froze. `destroy()` now calls `bridge.dispose?.()` (best-effort).
  `BleBridgeAPI` gained additive optional `transportKind?` / `dispose?` only.

### Step 6 — GitHub Pages deployment

- `.github/workflows/deploy-pages.yml` (new): push to `main` + manual
  dispatch; checkout@v4, Node 22, `npm install`, `npm test`,
  `npx tsc --noEmit`, `VITE_BASE=/cycling-chase-game-v3/ npm run build:web`,
  configure-pages@v5, upload-pages-artifact@v3 (`dist/`), deploy-pages@v4.
  Permissions: contents read, pages write, id-token write. Concurrency group
  `pages`.
- `vite.config.ts` gained `rollupOptions.input` for the two entries
  (`index.html`, `ble-test.html`); the Pages base path comes from `VITE_BASE`
  as before. No other config change was needed.
- Renderer import graph verified noble-free; `dist/` output verified to
  contain no `noble` string and no Electron requires.
- **Manual step (not yet done):** repo Settings → Pages → "Build and
  deployment" → Source: **GitHub Actions**. The workflow cannot enable Pages
  itself. Until that is set, the first run fails and nothing is published.

### Step 7 — Web BLE test page

`src/renderer/ble-test.html` + `src/renderer/ble-test.ts` (second Vite entry,
linked from the game footer as "BLE 測試頁", relative `./ble-test.html`).
Shows browser compatibility, Bluetooth availability, Connect (direct user
gesture), device name, GATT status, discovered services/characteristics, live
Power/Cadence/Speed/Heart Rate, per-source freshness (ms), Disconnect, Manual
reconnect, LIVE/SIMULATION indicator, and a capped diagnostics log (200
lines). Unsupported fields show `unavailable`, never `0`.

## 3. Verification (run by the coordinator after integration)

| Check | Result |
|---|---|
| `npm test` | **239 pass, 0 fail** (198 pre-existing + 35 BLE + 6 bridge) |
| `npx tsc --noEmit` (web config) | exit 0, no errors |
| `npx tsc -p tsconfig.electron.json --noEmit` | exit 0, no errors |
| `npm run build` (tsc + vite + electron tsc) | succeeds |
| `VITE_BASE=/cycling-chase-game-v3/ npm run build:web` | succeeds in ~7 s; `dist/` has `index.html` + `ble-test.html` |
| `grep -ri noble dist/` | no matches |
| `grep -ri ipcRenderer / require('electron') dist/` | no matches |
| Asset paths in `dist/index.html` / `dist/ble-test.html` | prefixed `/cycling-chase-game-v3/` |
| HTTP smoke test (`python3 -m http.server` on `dist/`) | `index.html` 200, `ble-test.html` 200, main bundle 200 |
| Electron headless launch (`xvfb-run --no-sandbox`, 45 s) | app stays alive; no app-level JS errors (only pre-existing Chromium/D-Bus/GPU software-rendering noise) |

Not verified in this phase: real-browser Web Bluetooth permission prompt and
live GATT flow (no browser BLE environment here); physical trainer (none
here); packaged Electron app (electron-builder still BLOCKED on the
`@abandonware/noble` rebuild, unchanged from Phase 5); 60 FPS (still NOT
VERIFIED, 1.82 FPS under software rendering).

## 4. Deviations from the plan

- The audit plan (§3) proposed a `WebBluetoothBridge` implementing the
  existing `BleBridgeAPI` directly. The implementation instead uses a
  two-layer shape: `BleAdapter` (transport contract) + `BleAdapterBridge`
  (adapter → legacy `BleBridgeAPI`). Same behavior, cleaner separation — the
  game-facing bridge is unchanged in spirit, and the adapter layer is reusable
  by the test page without going through the legacy shape.
- `BleAdapter` does not expose a device name; the test page reads
  `WebBluetoothAdapter.deviceName` best-effort and shows `unavailable`
  otherwise. Recommend adding `deviceName` to the contract if the layer is
  revised.
- Electron BLE now goes through the new `ElectronBleAdapter` instead of the
  previously proven direct `BleBridge` default. It is covered by unit tests
  and the headless launch above, but needs verification on real Electron
  hardware; the fallback is to pass no bridge in Electron (old path).
- The menu scan path (`click → Game.scanBle → fitness.scanBle → bridge.scan
  → adapter.connect()`) has async hops before `requestDevice()`; Chrome
  transient activation usually survives this, but the test page's Connect
  button (direct `adapter.connect()` from the click) is the shortest, safest
  path — test there first.

## 5. Completion statuses

1. **Web application build: COMPLETE.** `build:web` succeeds with the Pages
   base path; both entries build; bundle is noble-free; HTTP smoke test
   passes.
2. **GitHub Pages deployment: PARTIAL.** Workflow is committed and will run on
   push to `main`, but Pages has not been enabled in repo Settings (manual
   step, cannot be done from this VM — `api.github.com` returns 403 here),
   and no workflow run has gone green yet. The live site is NOT up until the
   user enables Pages (Settings → Pages → Source: GitHub Actions) and the
   first run succeeds. Expected URL:
   `https://ergeargwer.github.io/cycling-chase-game-v3/`
3. **Web Bluetooth implementation: COMPLETE** (software). Adapter abstraction,
   WebBluetoothAdapter, four parsers, runtime selection, HUD status, sim
   guard, and test page are implemented and unit-tested (41 new tests). Real
   browser + real device behavior is NOT VERIFIED (see 4/5 below).
4. **ThinkRider XX PRO hardware validation: NOT VERIFIED.** No trainer in this
   environment. Procedure H1–H11 documented in
   `docs/THINKRIDER-XX-PRO-TEST-REPORT.md`; evidence needed is listed there.
5. **Electron regression: COMPLETE.** 198 pre-existing tests pass unchanged,
   both typechecks pass, full build succeeds, Electron app launches headless
   with no app-level JS errors, simulation mode intact (sim guard tested).

## 6. Commit

- Repo: https://github.com/ergeargwer/cycling-chase-game-v3, branch `main`.
- Phase 5.1 commit: `6e9b2d3` ("Phase 5.1: GitHub Pages & Web Bluetooth
  Integration"), pushed to `origin/main` 2026-12-11; repo now has 313 tracked
  files.
- Files added: `docs/PHASE-5.1-IMPLEMENTATION-PLAN.md`,
  `docs/PHASE-5.1-IMPLEMENTATION-REPORT.md`,
  `docs/WEB-BLUETOOTH-ARCHITECTURE.md`,
  `docs/THINKRIDER-XX-PRO-TEST-REPORT.md`, `.github/workflows/deploy-pages.yml`,
  `src/fitness/ble/` (5 files), `src/fitness/BleAdapterBridge.ts`,
  `src/renderer/ble-test.html`, `src/renderer/ble-test.ts`,
  `src/tests/ble-parsers.test.ts`, `src/tests/ble-adapter.test.ts`,
  `src/tests/ble-adapter-bridge.test.ts`.
- Files modified (additive only): `src/core/Game.ts`,
  `src/fitness/BleBridge.ts`, `src/fitness/FitnessDataAdapter.ts`,
  `src/renderer/index.ts`, `src/renderer/index.html`,
  `src/renderer/styles.css`, `src/ui/HUDManager.ts`,
  `src/ui/WorldStatusUI.ts`, `vite.config.ts`.
- Preserved untouched: `WorldManager`, `CharacterManager`,
  `EncounterDirector`, `AudioManager`, `BleBridge` behavior, `FitnessSimulator`,
  `src/main/ble-manager.ts`, all Phase 0–5 systems. No resistance/ERG code
  added anywhere. No executable code in JSON.

## 7. Remaining work (not this phase)

- User: enable Pages in repo Settings (Source: GitHub Actions), then confirm
  the first workflow run goes green and the site loads.
- Physical ThinkRider XX PRO validation H1–H11 with a real trainer and a
  real browser (see `docs/THINKRIDER-XX-PRO-TEST-REPORT.md`).
- Real-browser check of the Web Bluetooth permission prompt and the menu scan
  path's transient activation.
- Consider `deviceName` on the `BleAdapter` contract, and
  `npm install --ignore-scripts` in CI if the `postinstall` electron-rebuild
  step proves slow on runners.
