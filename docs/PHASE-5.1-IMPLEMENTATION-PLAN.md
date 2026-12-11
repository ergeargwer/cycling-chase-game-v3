# Phase 5.1 — Implementation Plan: GitHub Pages & Web Bluetooth Integration

Date: 2026-12-11. Baseline: Phases 0–5 COMPLETE (198/198 tests).
Audit: this document, Step 1 (§1 below). No prior Phase 5.1 audit exists.

## Objective

Ship the game as a playable web app on GitHub Pages and let a browser
connect directly to a ThinkRider XX PRO trainer over Web Bluetooth —
no Electron, no native module, no install — while keeping the Electron
app, its Noble-based BLE path, and all 198 unit tests green.

## Principles

- Audit first, then implement (this plan follows the audit; no code was
  changed in Step 1).
- Web and Electron share one renderer and one fitness pipeline. The only
  new code is a bridge that implements the existing `BleBridgeAPI`
  interface; `FitnessDataAdapter`, `Game`, `HUDManager`, and the
  character wiring in `src/core/Game.ts` do not change shape.
- No trainer resistance/grade writes anywhere. Web Bluetooth is
  read-only for FTMS Indoor Bike Data (0x2AD2) and Heart Rate (0x2A37),
  exactly like the Electron path. `setPower` stays uncalled by the
  renderer on both platforms.
- JSON files never contain executable code. Character/environments/audio
  data stays data.
- No physical trainer is assumed available in this environment. Hardware
  items are reported BLOCKED / NOT VERIFIED when they cannot be measured
  here — never claimed.
- A Pages deployment is not claimed until the live URL serves the built
  game and the boot screen clears in a real browser.
- Web Bluetooth only exists in a secure context (HTTPS, or localhost)
  and only in Chromium-based browsers (Chrome / Edge). That is a
  platform fact, not a bug to work around; the UI must say so.

## 1. Step 1 — Audit + plan (done)

Deliverables: this file.

### 1.1 Repository state (verified 2026-12-11)

- `git status`: branch `main`, up to date with `origin/main`, working
  tree clean. Single commit `09d5b98` ("Initial commit: Cycling Chase
  Game v3 — Phases 0-5").
- `git ls-files`: 297 tracked files. No `.env`, no private keys, no
  credentials, no `*.log`, no build artifacts (`dist/`,
  `dist-electron/`, `release/`) committed — the secret scan over tracked
  paths returned zero matches.
- `.gitignore` contains exactly what the task requires: `node_modules/`,
  `dist/`, `dist-electron/`, `release/`, `.env`, `*.log`, `.DS_Store`.
- Remote: public GitHub repo
  `https://github.com/ergeargwer/cycling-chase-game-v3`, tracked as
  `origin/main`. No remote was created or pushed to in this step.
- No `.github/` directory exists — no Pages workflow, no CI of any kind.
  The workflow in Step 3 is created from scratch.

### 1.2 Build / entry points (verified)

- `package.json` (v0.1.0): `build` = `tsc && vite build && tsc -p
  tsconfig.electron.json`; `build:web` = `vite build`; `dev:web` =
  `vite`; `preview:web` = `vite preview`; `dev` runs Vite + Electron
  concurrently; `test` = `tsx --test src/tests/*.test.ts`. Runtime
  deps: `pixi.js ^8.0.0`, `@abandonware/noble ^1.9.2-15`. Dev deps:
  `electron ^32.0.0` (in `devDependencies` since the Phase 5 fix —
  electron-builder refuses it in `dependencies`), `vite ^6.0.0`,
  `electron-builder ^25.0.0`, `typescript ^5.9.0`, `tsx`, `@types/node`.
- `vite.config.ts`: **already Pages-ready.** `base` is
  `process.env.VITE_BASE || './'`, with the comment "GitHub Pages
  project site: VITE_BASE=/cycling-chase-game-v3/ / Local / Electron /
  relative path default './'". Root is `src/renderer`, `publicDir` is
  `public/`, build target `es2022`, `outDir` is `dist/` with
  `emptyOutDir: true`, dev server port 5173, `server.fs.allow` covers
  the project root (renderer imports `../../core`, `../../world`, …).
- `tsconfig.json`: strict, target ES2022, lib `ES2022 + DOM +
  DOM.Iterable`, `moduleResolution: bundler`, `noEmit: true`, includes
  `src/**/*`.
- `tsconfig.electron.json`: CommonJS, `rootDir: "src"`, `outDir:
  "dist-electron"`, includes `src/main/**/*` only.
- `electron-builder.yml`: appId `com.smartcycling.cyclingchasegame.v3`,
  productName `智慧騎行追逐模式 v3`, output `release/`, files
  `dist/**`, `dist-electron/**`, `assets/**`. The `assets/**` glob
  still points at a non-existent top-level `assets/` directory (known
  from Phase 5, harmless, left as-is). Linux target AppImage arm64,
  Windows target NSIS x64.
- Web entry points: `src/renderer/index.html` (`#boot`, `#hud`,
  `#char-dev`, `#menu`, `#pause`; `<script type="module"
  src="./index.ts">`; `./styles.css`) and `src/renderer/index.ts`
  (`bootstrap()`, no top-level await — TLA + Pixi chunk circular
  imports deadlock production loads; `Game.init()`, boot screen hidden
  on success, error UI with a reload button on failure, game exposed
  as `window.__game`).
- `public/assets/{characters,environments}` holds the PNG assets copied
  into `dist/assets/` by the Vite build.
- `src/tests/` holds 24 test files (including `ble-lifecycle.test.ts`,
  `fitness.test.ts`, `audio-manager.test.ts`); `scripts/` holds the
  Electron verify scripts (`phase5-verify.mjs`, `phase4-verify.mjs`,
  …). README has no mention of Pages or web deployment.

### 1.3 BLE data flow today (Electron only — verified by reading)

```
ThinkRider XX PRO ──(FTMS 0x1826, Noble in main)──▶ BleManager
  (src/main/ble-manager.ts: lazy dynamic import of @abandonware/noble;
   scan 10 s timeout, matches service 0x1826 or name THINKRIDER/XXPRO;
   subscribes Indoor Bike Data 0x2AD2 + HR 0x2A37; Control Point 0x2AD9
   held for sendTargetPower — NOT called by the renderer)
        │  EventEmitter 'data' / 'connect' / 'disconnect'
        ▼
src/main/ipc-handlers.ts — ipcMain.handle 'ble:scan' / 'ble:set-power' /
  'ble:disconnect'; forwards 'ble:data' / 'ble:connected' /
  'ble:disconnected' to the window. Double-registration guard (Phase 5).
        │  IPC
        ▼
src/main/preload.ts — contextBridge exposes window.bleBridge:
  scan / setPower / disconnect / onData / onConnect / onDisconnect.
  Every subscription returns an idempotent unsubscribe that removes the
  exact ipcRenderer listener (Phase 5).
        │  window.bleBridge
        ▼
src/fitness/BleBridge.ts — BleBridgeAPI; uses window.bleBridge when
  present, otherwise a mock bridge whose scan resolves
  { ok:false, error:'no-ble' }. hasBleBridge() reports which one is live.
  The renderer never calls setPower.
        │  injected bridge (default: module BleBridge)
        ▼
src/fitness/FitnessDataAdapter.ts — THE single fitness source for the
  renderer. Sources: simulation (default, always available) and BLE via
  the bridge. Stale rule: a BLE sample older than STALE_AFTER_MS = 3000
  (src/fitness/FitnessState.ts) is stale — emits 'fitness:stale' once
  and falls back to simulation, never replaying the stale value.
  Scan guard ('already-scanning' / scan-while-connected returns the
  device); no auto-reconnect (user rescans from the menu);
  bleConnectionState (disconnected | connected | stale);
  duplicateSampleCount diagnostics; destroy() unsubscribes all three
  bridge listeners exactly once and falls back to 'sim'; resetSession()
  restarts the simulator but leaves BLE untouched. Test hooks
  injectBleSample / injectBleDisconnect.
        │  snapshot() { power, cadence, hr|null, targetPower, speedKmh,
        │              isConnected, isSimulated, isStale, source,
        │              lastUpdateTimestamp }
        ▼
src/core/Game.ts — owns one FitnessDataAdapter (simMode 'variable');
  menu scan button (WorldStatusUI '掃描訓練台 (BLE)') → Game.scanBle()
  → fitness.scanBle() → statusUI.setBleStatus(...). GameLoop (dt
  clamped ≤ 100 ms) → WorldManager.update → HUDManager.update.
        │
        ▼
src/ui/HUDManager.ts — DOM HUD, text updated only when changed. Source
  pill: 'SIM 模擬' / 'BLE 已連線' / 'BLE 過期 → SIM'.
```

### 1.4 Simulation mode (verified)

- `src/fitness/FitnessSimulator.ts`: sinusoidal drift + noise around
  the target ratio 0.55–1.35×, cadence ≈ 85 ±, HR derived from watts.
  Deterministic mode uses seeded mulberry32 (default seed 20261211);
  variable mode uses `Math.random`. `reset()` restarts tick count AND
  PRNG so a new session reproduces the same sequence.
- In a browser today (no `window.bleBridge`) the mock bridge reports
  `no-ble`, the adapter stays on `sim`, and the game is fully playable
  without a trainer. This is the behaviour the Pages build must keep
  as its default; Web Bluetooth only replaces the mock when the user
  scans and a trainer is found.

### 1.5 What does NOT exist yet (verified by grep)

- No Web Bluetooth anywhere: zero matches for `navigator.bluetooth`,
  `requestDevice`, or `WebBluetooth` in `src/` or `docs/`.
- No GitHub Pages workflow, no `.github/` directory.
- No `VITE_BASE` set anywhere except the `vite.config.ts` default — the
  Pages base path is a one-line workflow env var, not a code change.
- `@abandonware/noble` is imported only by `src/main/ble-manager.ts`
  (lazy dynamic import) — nothing in the renderer imports it, so the
  web bundle (`vite build`) must not contain any native-module code.
  Verify this in Step 2 by grepping `dist/` for `noble` / `.node`.

### 1.6 Known constraints carried into this phase

- **electron-builder BLOCKED (environment).** Phase 5 report §1.7:
  `npx electron-builder --linux --x64 --dir` stalls indefinitely in
  the remote rebuild of `@abandonware/noble` (8+ minutes at 0 CPU, no
  `release/` output, no compiled `.node` binding anywhere under
  `node_modules/@abandonware/`; local `electron-rebuild` also stalls).
  No packaged app was produced. Do not claim a packaged build exists,
  and do not re-attempt the rebuild as part of Phase 5.1 unless the
  environment changes — the web path is the deliverable that avoids
  this blocker entirely.
- **No physical trainer in this environment.** Hardware validation
  stays NOT VERIFIED until run on a machine with Bluetooth and a real
  ThinkRider XX PRO (Step 8 procedures, not claims).
- **GitHub access from this VM is unreliable.** `api.github.com`
  returned 403 in prior work — prefer `git` over `github.com` and use
  the `gh` CLI for repo operations. The GitHub MCP connector cannot
  create repos or push files (403 on `create_repository` /
  `push_files`); use `git` + `gh` CLI for the workflow commit and any
  Pages enablement. If Pages cannot be enabled from this VM, the
  workflow file + exact manual enablement steps are still the
  deliverable, and the blocker is recorded, not worked around with
  unverified config.
- Phase 3 environment-switch alphaMode bug is still open (see
  `docs/ENVIRONMENT-SWITCHING-BUG-REPORT.md`); it is out of scope for
  5.1 unless it blocks the Pages smoke test, in which case record it
  and do not silently fix it inside this phase.

## 2. Step 2 — Web build hardening

Files: none expected to change; `vite.config.ts` only if the audit
missed something.

1. Run `npm run build:web` (do NOT run the full `npm run build` here —
   the Electron tsc pass is Step 9's job). Confirm `dist/index.html`
   exists, `dist/assets/` contains the JS bundle + `characters/` and
   `environments/` PNGs, and no `noble` / `.node` / `electron` strings
   appear anywhere under `dist/`.
2. Serve `dist/` with `npm run preview:web` and confirm the boot screen
   clears, the menu renders, and a sim session runs with 0 console
   errors. Record FPS / environment label (software rendering here —
   no 60 FPS claim).
3. Confirm the relative-base default (`./`) loads correctly from a
   sub-path (serve `dist/` under a nested prefix, or inspect the
   emitted asset URLs) so the Pages project-site base
   `/cycling-chase-game-v3/` is a config value, not a code fix.
4. If — and only if — the build or the sub-path load fails, fix the
   minimal cause in `vite.config.ts` (or the renderer import) and
   re-verify. Do not restructure the build.

## 3. Step 3 — GitHub Pages deployment

Files: `.github/workflows/pages.yml` (new). No code changes.

1. Workflow (GitHub-hosted, `actions/checkout`, `actions/setup-node`
   with the repo's Node version, `npm ci` — note: the repo has no
   `package-lock.json` in the tracked files; if `npm ci` cannot run,
   use `npm install` and record why — then `npm run build:web` with
   env `VITE_BASE: /cycling-chase-game-v3/`, upload `dist/` with
   `actions/upload-pages-artifact`, deploy with
   `actions/deploy-pages`). Permissions: `pages: write`,
   `id-token: write`, `contents: read`. Trigger: push to `main` (and
   manual `workflow_dispatch`).
2. Commit the workflow with `git` and push with `git`/`gh` (never the
   GitHub MCP connector — it cannot push files). If the push or the
   Pages enablement hits the `api.github.com` 403 from this VM, record
   the exact failure, leave the workflow file committed locally, and
   hand the parent the exact manual steps (repo Settings → Pages →
   Source: GitHub Actions) instead of retrying blindly.
3. Verify the live site at
   `https://ergeargwer.github.io/cycling-chase-game-v3/` — the page
   loads, the boot screen clears, the menu renders, a sim session
   starts. Record the deployment run URL and the first successful
   live-load evidence. Until that evidence exists, Pages deployment is
   NOT VERIFIED, not "done".

## 4. Step 4 — Web Bluetooth bridge

Files: `src/fitness/WebBluetoothBridge.ts` (new),
tests in `src/tests/web-bluetooth.test.ts` (new).

1. New class `WebBluetoothBridge implements BleBridgeAPI` — same
   interface as the preload bridge (`scan`, `setPower`, `disconnect`,
   `onData`, `onConnect`, `onDisconnect` returning idempotent
   unsubscribe functions). No new interface surface: the adapter
   already accepts any `BleBridgeAPI` via its injection seam.
2. `scan()`: guard `navigator.bluetooth` — absent → `{ ok:false,
   error:'no-ble' }` (same shape as the mock, so callers need no
   branch). Present → `navigator.bluetooth.requestDevice({ filters: [
   { services: [0x1826] } ], optionalServices: [0x180d] })` — a user
   gesture is required (the menu button click is the gesture; never
   call it on load). Then `gatt.connect()`, get FTMS service 0x1826,
   characteristics Indoor Bike Data 0x2AD2 and (if present) HR
   Measurement 0x2A37 on service 0x180d; `startNotifications()` on
   both; parse with the SAME flag logic as
   `BleManager._parseBikeData` / `_parseHr` (copy the parsing, do not
   redesign it — the two parsers must agree byte-for-byte on flags,
   cadence `>> 1`, power `readInt16LE` clamped ≥ 0). Emit through the
   same `onData` callbacks the adapter already subscribes to.
   `gattserverdisconnected` → `onDisconnect` callbacks.
3. `setPower()`: a no-op that resolves (same as the mock). No ERG /
   Control Point (0x2AD9) write exists in this bridge — the web path
   must not gain a write the Electron renderer does not use.
4. `disconnect()`: `gatt.disconnect()` if connected; idempotent;
   always safe to call twice.
5. Listener bookkeeping mirrors the preload bridge: store the exact
   `characteristicvaluechanged` handler per subscription, remove it on
   unsubscribe; unsubscribe is idempotent. A second `scan()` while
   connected returns the current device (same contract as the adapter
   guard); a scan while one is in flight is rejected by the adapter's
   existing guard, not re-implemented here.
6. Types: `navigator.bluetooth` is not in the default TS DOM lib for
   this target — add a minimal local `Bluetooth` type declaration
   (new `src/fitness/web-bluetooth.d.ts`, types only, no runtime code)
   rather than pulling a dependency. `tsc` must stay clean.

## 5. Step 5 — Bridge selection (web vs Electron)

Files: `src/fitness/BleBridge.ts` (selection logic only),
`src/fitness/FitnessDataAdapter.ts` (no change expected),
tests updated in `src/tests/ble-lifecycle.test.ts` only if the
selection changes a tested behaviour.

1. Selection order, in `BleBridge.ts` only: (a) `window.bleBridge`
   (Electron preload) wins when present; (b) otherwise, when
   `navigator.bluetooth` exists, the `WebBluetoothBridge`; (c)
   otherwise the existing `no-ble` mock. `hasBleBridge()` keeps its
   meaning (a real bridge exists) and gains a companion
   `bleBridgeKind(): 'electron' | 'web' | 'mock'` for the menu/HUD
   copy — no other caller branches on platform.
2. The adapter needs no change: it already takes any `BleBridgeAPI`
   and already owns the stale rule, sim fallback, scan guard, and
   destroy semantics. If Step 5 finds an adapter assumption that only
   holds for the Electron bridge, fix the adapter minimally and add a
   regression test — do not fork the adapter per platform.
3. `Game.ts` character wiring is untouched (protected). The only
   `Game.ts` change allowed in this phase is none — the scan button
   already calls `fitness.scanBle()`, which already delegates to
   whatever bridge is selected.

## 6. Step 6 — UI copy for the web path

Files: `src/ui/WorldStatusUI.ts` (status text only),
`src/ui/HUDManager.ts` (no change expected — the source pill already
covers `ble` / `sim` / stale).

1. Menu scan button keeps its label (`掃描訓練台 (BLE)`); the status
   line gains a platform-aware default: on the web with no Bluetooth
   support, `此瀏覽器不支援 Web Bluetooth — 以模擬模式騎乘（請用 Chrome / Edge）`;
   on the web with support, `未連線訓練台 — 以模擬模式騎乘`;
   after a web connect, `已連線訓練台：<name>` (same string as
   Electron). The copy is decided from `bleBridgeKind()`, not from
   user-agent sniffing.
2. The HUD source pill needs no change: a web BLE connection reports
   `source: 'ble'` through the same snapshot, so it already shows
   `BLE 已連線`, and stale web data already shows `BLE 過期 → SIM`.
3. No new menu screen, no new settings page, no phase numbers in any
   player-facing copy.

## 7. Step 7 — Tests

Files: `src/tests/web-bluetooth.test.ts` (new); existing suite must
stay green.

1. Fake `navigator.bluetooth` (a stub object injected per test — the
   real Web Bluetooth API does not exist in Node): `requestDevice`
   returns a fake device whose GATT server yields a fake FTMS service
   with Indoor Bike Data / HR characteristics; tests drive
   `characteristicvaluechanged` with hand-built flag buffers and assert
   the adapter receives the same power/cadence/HR the Electron parser
   produces for the same bytes (shared fixtures with
   `ble-lifecycle.test.ts` where possible — the two parsers must not
   drift).
2. Cases: scan with no `navigator.bluetooth` → `no-ble`; scan success
   → connected + live data + `source: 'ble'`; disconnect event →
   sim fallback; stale (> 3 s, fake clock) → sim fallback, stale value
   never reused; unsubscribe idempotence; `setPower` is a no-op that
   never writes; double scan while connected returns the device.
3. Full suite: `npm test` must pass (198 existing + new tests). `tsc`
   clean. No test touches a real radio.

## 8. Step 8 — Hardware validation: ThinkRider XX PRO over Web Bluetooth

Deliverable: `docs/PHASE-5.1-WEB-BLUETOOTH-VALIDATION.md`
(procedures + run sheet, not claims). None of these procedures can run
in this VM (no Bluetooth radio, no trainer); they are ready to run on a
machine with both.

- H1 — Discovery & connect (Pages site, Chrome/Edge, HTTPS): open the
  live Pages URL, menu → 掃描訓練台 (BLE), pick the ThinkRider XX PRO
  in the browser picker. Expect: status `已連線訓練台：<name>` within
  the picker + connect flow; HUD shows `BLE 已連線`. Record: trainer
  model/firmware, browser + version, time to connect, device name.
- H2 — Live data: ride steady ~120 W; expect HUD power/cadence/speed
  to track the trainer display within a few watts / a few rpm; HR
  appears when the trainer (or a paired HR strap) reports it, else `—`.
  Record 3 × 1-minute samples.
- H3 — Stale / disconnect: power off the trainer mid-session; expect
  HUD `BLE 過期 → SIM` within ~3 s, then sim driving; rescan
  reconnects. Record timings.
- H4 — Long soak: 30-minute session on web BLE; record any dropouts,
  duplicate-sample counts, and whether a rescan was ever needed.
- H5 — Electron regression on the same trainer (same procedures H1–H3
  against the Electron dev build) to prove the web path did not change
  the Noble path.
- H6 — Cross-check: same trainer, same ride, web vs Electron power
  traces agree (spot-check, not lab precision).

Until the run sheet is filled with real measurements, ThinkRider XX PRO
hardware validation is **NOT VERIFIED**.

## 9. Step 9 — Electron regression

Files: none expected to change.

1. `npm run build` (tsc + vite + electron tsc) passes; `dist/` +
   `dist-electron/main/` layout unchanged from Phase 5.
2. Electron dev run (`npm run dev`): Phase 4 journey (menu → session →
   encounters → pause/resume → exit) + audio checks, 0 console errors;
   BLE menu scan in the no-trainer environment still resolves cleanly
   to the mock/`no-ble` path (it must not throw and must not hang the
   menu — the 10 s Noble timeout is the expected behaviour, not a
   regression).
3. `npm test` green (Step 7). No `electron-builder` run is attempted
   (Step 1.6 blocker stands); packaging stays BLOCKED, recorded as
   such, not re-proven.
4. Docs: `PHASE-5.1-IMPLEMENTATION-REPORT.md`,
   `PHASE-5.1-WEB-BLUETOOTH-VALIDATION.md`, updated `TESTING.md` if a
   new test file or procedure is added. Status reported honestly
   (COMPLETE / PARTIAL / BLOCKED / NOT VERIFIED per item).

## Acceptance checklist

- [ ] Web build: `npm run build:web` produces a clean `dist/` with no
      noble/electron/native code; preview serves it with 0 console
      errors; sim session runs.
- [ ] Pages deployment: workflow committed + pushed via `git`/`gh`;
      live URL serves the game and the boot screen clears (or the
      exact blocker is recorded with manual enablement steps).
- [ ] Web Bluetooth implementation: `WebBluetoothBridge` implements
      `BleBridgeAPI`; FTMS parsing agrees byte-for-byte with the
      Electron parser; no ERG/Control Point write; secure-context and
      Chromium-only limits are surfaced in the UI; `tsc` clean.
- [ ] ThinkRider XX PRO hardware validation: procedures H1–H6 run on
      real hardware with a filled run sheet (or explicitly
      NOT VERIFIED with the blocker named).
- [ ] Electron regression: `npm run build` passes; dev Electron run
      clean (Phase 4 journey, 0 console errors); all unit tests pass;
      packaging still BLOCKED on the noble rebuild — recorded, not
      re-attempted without an environment change.

## Completion criteria (five separate statuses)

| # | Item | Status values |
|---|------|---------------|
| 1 | Web build | COMPLETE / PARTIAL / BLOCKED |
| 2 | Pages deployment | COMPLETE (live URL verified) / NOT VERIFIED |
| 3 | Web Bluetooth implementation | COMPLETE / PARTIAL / BLOCKED |
| 4 | ThinkRider XX PRO hardware validation | COMPLETE / NOT VERIFIED |
| 5 | Electron regression | COMPLETE / PARTIAL / BLOCKED (packaging stays BLOCKED on noble rebuild) |

No status is upgraded without the evidence named in its step. In
particular, "Pages deployment" is not COMPLETE from a green workflow
run alone — the live URL must serve the game — and hardware validation
is not COMPLETE from unit tests alone.
