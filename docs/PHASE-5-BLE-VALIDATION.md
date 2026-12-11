# Phase 5 — BLE Validation

Date: 2026-12-11. Status: **software validation COMPLETE; hardware
validation NOT VERIFIED (no trainer available in this environment).**
No claim in this document is based on a real trainer connection.

## 1. What changed in Phase 5 (software)

- `src/fitness/BleBridge.ts` + `src/main/preload.ts`: every subscription
  (`onData` / `onConnect` / `onDisconnect`) now returns an **unsubscribe
  function** that removes the exact `ipcRenderer` listener registered for
  that callback (idempotent). The browser mock returns a noop unsubscribe.
  Verified in Electron: `typeof window.bleBridge.onData(() => {}) ===
  'function'`, calling the returned function twice does not throw.
- `src/fitness/FitnessDataAdapter.ts`: optional injected `bridge`
  (default: the real `BleBridge`); stores all three unsubscribe handles
  and calls each exactly once in `destroy()` (idempotent); `destroy()`
  also falls the source back to `sim` so no stale `ble` snapshot outlives
  the adapter. Scan guard: a scan in flight returns
  `{ok:false, error:'already-scanning'}`; scanning while connected
  returns the current device without starting a second scan.
  `disconnectBle()` falls back to sim even if the bridge never emits
  `onDisconnect`. New diagnostics: `bleConnectionState`
  (`disconnected | connected | stale`) and `duplicateSampleCount`
  (identical consecutive samples are counted, never dropped — FTMS
  notifications legitimately repeat values).
- `src/main/ble-manager.ts`: `scan()` rejects a second concurrent scan,
  removes its noble `stateChange`/`discover` listeners on every exit path
  (timeout, discover, error), and `disconnect()` removes the peripheral
  `disconnect` listener and clears the control characteristic. `isScanning`
  exposed for diagnostics.
- `src/main/ipc-handlers.ts`: double-registration guard — a second
  `registerIpcHandlers()` call is a no-op instead of throwing on a
  duplicate `ipcMain.handle` channel.
- **Unchanged, by design:** FTMS parsing (`_parseBikeData` 0x2AD2,
  `_parseHr` 0x2A37), the stale rule (`STALE_AFTER_MS = 3000`, stale →
  `fitness:stale` once + sim fallback, never the stale value), and the
  no-resistance rule — the renderer never calls `setPower`, and no
  trainer resistance/grade write was added.

## 2. Software validation performed (this environment)

Unit tests — `src/tests/ble-lifecycle.test.ts` (9 tests, all passing as
part of the 198-test suite):

| Test | What it proves |
|---|---|
| subscribe exactly 3, destroy unsubscribes all | Listener lifecycle is owned and released |
| destroyed adapter receives no further data | No late/duplicate updates after destroy |
| two adapters are independent | Destroying one does not silence the other; no cross-fire |
| 10× connect/disconnect cycles | Exactly one live subscription set throughout; sim fallback every cycle |
| 5× `resetSession()` | BLE connection/source untouched across session restarts |
| stale data fallback | Stale (>3 s) → sim, stale value never reused, state reports `stale` |
| scan guard | Concurrent scan → `already-scanning`, 1 bridge scan; scan-while-connected returns the device |
| `disconnectBle` with a silent bridge | Sim fallback even when the bridge emits nothing |
| duplicate identical samples | Counted (2 duplicates counted), values stay idempotent |

Electron runtime (`scripts/phase5-verify.mjs`, 0 console errors):
preload unsubscribe shape verified live (see §1). The BLE scan itself
was **not** run in Electron (it would invoke noble against no hardware
and time out after 10 s); the `no-ble` mock path is exercised by the
browser fallback and by unit tests.

## 3. Hardware validation — NOT VERIFIED (procedures for a real run)

The procedures below are repeatable and ready to run. They need a real
FTMS trainer, a machine with Bluetooth, and the packaged (or dev) app.
**None of them has been executed.** Do not mark them complete until the
run sheet (§5) is filled in with real measurements.

### Procedure H1 — Discovery & connect (ThinkRider XXPRO or any FTMS trainer)
1. Power on the trainer; confirm it advertises FTMS (0x1826).
2. Launch the app, menu → **掃描訓練台 (BLE)**.
3. Expect: status changes to `已連線訓練台：<name>` within the 10 s scan
   window; HUD source pill shows `BLE 已連線`.
4. Record: trainer model, firmware if shown, time to connect, device name
   as displayed.

### Procedure H2 — Live data (power / cadence / speed / HR)
1. With H1 connected, start a session; ride at a steady ~120 W.
2. Expect: HUD power tracks the trainer (±10 W, allowing for the
   trainer's own update rate); cadence tracks pedalling; speed follows
   the power→speed model; HR shows a value when the trainer (or a
   paired HR strap via 0x180D) reports it, otherwise `—` (never invented).
3. Stop pedalling: power falls toward 0 within a few seconds; the world
   slows accordingly.
4. Record: sample values at 30 s intervals for 2 min; note any HR absence.

### Procedure H3 — Disconnect & reconnect
1. While riding, power off the trainer (or walk it out of range).
2. Expect: HUD source pill changes to `BLE 過期 → SIM` within ~3 s of the
   last sample, then sim values take over; the world keeps running; no
   exception; no frozen frame.
3. Power the trainer back on, menu → scan again (or rescan from the menu).
4. Expect: reconnects, source returns to `BLE 已連線`, values are live
   again (not the pre-disconnect values).
5. Repeat H3 twice. Record each disconnect detection time and reconnect time.

### Procedure H4 — Stale-data safety
1. Connect, ride, then stop the trainer's data (e.g. trainer stays
   connected but stops notifying — if reproducible; otherwise simulate by
   H3 step 2).
2. Expect: after 3 s without a sample the adapter marks data stale and
   falls back to sim; the world never drives from a frozen 250 W sample.
3. Record: time from last sample to sim fallback.

### Procedure H5 — Long-duration soak
1. Connect and ride (or leave the trainer powered and connected) for
   60 min, with at least two session start/stop cycles inside the hour.
2. Expect: no growth in subscription count (check via CDP:
   `window.bleBridge` has no observable counter — instead confirm no
   duplicate HUD updates and no rising `duplicateSampleCount` beyond
   legitimate repeats), no memory growth beyond ~20% of the start heap,
   no exceptions, sessions restart cleanly with BLE still connected.
3. Record: heap at 0 / 30 / 60 min, any exceptions, any reconnects needed.

### Procedure H6 — Electron on target hardware
1. **Raspberry Pi 5:** install the arm64 AppImage (`dist:pi`), run the
   app, repeat H1–H3. Record Pi model/OS, whether noble loads (native
   rebuild for arm64), and FPS from the performance snapshot.
2. **Windows x64:** install the NSIS build (`dist:win`), repeat H1–H3.
   Record Windows version, Bluetooth stack behaviour, and FPS.
3. **Linux x64 (this VM's packaged build):** run
   `release/linux-unpacked/` and repeat H1–H3 — this is the only target
   that can be attempted without new hardware, and it still needs a trainer.

## 4. Known limitations

- No auto-reconnect: after a disconnect the user rescans from the menu.
  This is deliberate (rescanning needs a user gesture and a fresh noble
  scan); H3 measures whether that flow is acceptable in practice.
- The preload unsubscribe was verified for shape/idempotence in Electron,
  but the **main-process** noble listener cleanup (H1/H5) can only be
  proven with a real scan/connect/disconnect cycle.
- `BleManager.scan()` still hard-codes the ThinkRider/XXPRO name match
  alongside the generic FTMS service match; other FTMS trainers connect
  via the service-UUID path, but only ThinkRider has been the manual
  target so far.
- HR depends on the trainer exposing 0x2A37; many trainers do not, and
  the app correctly reports `null` in that case — H2 must record which.

## 5. Run sheet (fill in on a real run)

| Field | Value |
|---|---|
| Date / tester | |
| Trainer model + firmware | |
| Host (Pi 5 / Windows / Linux x64) + OS version | |
| App build (version / packaged or dev) | |
| H1 connect time / device name | |
| H2 power/cadence/HR sample (30 s, 60 s, 90 s, 120 s) | |
| H3 disconnect detection time; reconnect time (×2) | |
| H4 stale fallback time | |
| H5 heap 0/30/60 min; exceptions; reconnects | |
| H6 Pi / Windows results | |
| Verdict (per procedure) | |
