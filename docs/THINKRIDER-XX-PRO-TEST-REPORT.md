# ThinkRider XX PRO Test Report — Cycling Chase Game v3, Phase 5.1

Date: 2026-12-11. **Status: NOT VERIFIED — no physical device evidence.**

## Summary

No ThinkRider XX PRO trainer (and no other BLE trainer) exists in this
environment. All Web Bluetooth behavior in Phase 5.1 was validated against
mocked GATT objects and hand-built protocol packets only. This report
documents the test procedure to run when a physical trainer is available, and
records exactly what has and has not been validated so far.

**Do not mark hardware validation COMPLETE without physical device evidence.**

## What was validated without hardware

- All four protocol parsers against hand-built packets (valid, minimal,
  flags/optional-field combinations, invalid lengths → `null`, missing fields
  → `undefined`): 20 tests in `src/tests/ble-parsers.test.ts`.
- Adapter selection, unsubscribe idempotence, 3× connect/disconnect cycles
  with no duplicate listeners, GATT disconnect surfacing, manual reconnect,
  no-service rejection, and the no-write guarantee (mock `writeValue*` spies
  stay at 0): 15 tests in `src/tests/ble-adapter.test.ts`.
- Bridge mapping, scan/connect/failure, disconnect/dispose, and the
  simulation guard: 6 tests in `src/tests/ble-adapter-bridge.test.ts`.
- Web build: `VITE_BASE=/cycling-chase-game-v3/ npm run build:web` succeeds;
  `dist/` contains no `noble` string and no Electron requires; asset paths
  are prefixed with `/cycling-chase-game-v3/`; `index.html`, `ble-test.html`,
  and the main bundle serve HTTP 200.
- Electron regression: 239/239 unit tests pass; `tsc` clean for both web and
  Electron configs; full `npm run build` succeeds; Electron app launched
  headless under xvfb and stayed alive 45 s with no app-level JS errors.

## Physical test procedure

Run on a machine with Bluetooth, in Chrome or Edge (Web Bluetooth requires a
secure context — `https://` or `localhost`), with the ThinkRider XX PRO
powered on and not connected to any other app. Open the deployed test page:

`https://ergeargwer.github.io/cycling-chase-game-v3/ble-test.html`

Record the result of each step (pass/fail + observed values + screenshots of
the test page and any diagnostics output).

### H1 — Browser detects Bluetooth availability

- Test page "Bluetooth availability" shows available.
- Expected: `navigator.bluetooth.getAvailability()` resolves `true`.
- Record: browser name/version, OS, secure context (https/localhost).

### H2 — Device appears in the chooser

- Tap Connect. The browser device chooser opens.
- Expected: the trainer appears (name contains "ThinkRider" or similar — record
  the exact advertised name).
- If it does not appear: check the trainer is awake/not paired elsewhere and
  that no other app holds the connection.

### H3 — User selects the trainer

- Select the trainer in the chooser.
- Expected: permission granted, no error in the diagnostics log.
- Record: device name shown on the test page.

### H4 — GATT connection succeeds

- Expected: GATT status shows connected; `gattserverdisconnected` does not
  fire immediately.
- Record: time from selection to connected.

### H5 — Supported characteristics are discovered

- Expected: the "available services / characteristics" section lists what the
  trainer actually exposes. The adapter probes FTMS 0x1826 / Indoor Bike Data
  0x2AD2, Cycling Power 0x1818 / 0x2A63, CSC 0x1816 / 0x2A5B, Heart Rate
  0x180D / 0x2A37 — but the trainer may expose only a subset.
- Record: the full discovered list, verbatim. Any service that is absent is
  expected and must be shown as unavailable, not as an error.

### H6 — Live power data updates

- Pedal the trainer. Expected: Live Power updates at least once per second
  and tracks effort (rises when pedalling harder, falls when easing off).
- Record: a 30 s sample (power values + timestamps), and which service the
  power came from (FTMS Indoor Bike Data vs Cycling Power Measurement).

### H7 — Cadence and speed validated when available

- Pedal at a steady cadence. Expected: Live Cadence matches a known cadence
  (count pedal strokes for 30 s, compare) within ±2 rpm; Live Speed, if the
  trainer reports it, is plausible for the effort.
- If the trainer exposes no cadence/speed source, record "unavailable" — do
  not treat it as a failure. Note: speed is never derived from wheel
  revolutions in this implementation (wheel circumference unknown), so a
  CSC-only trainer will show speed as unavailable by design.

### H8 — Heart rate validated when available

- If a heart-rate sensor is connected to the trainer (or the trainer exposes
  HR itself): Expected: Live Heart Rate is plausible and updates.
- If no HR source is exposed, record "unavailable" — not a failure.

### H9 — Disconnect is handled correctly

- Stop pedalling, then power off the trainer (or walk it out of range), or tap
  Disconnect.
- Expected: the test page shows disconnected, the game HUD (if open) falls
  back to simulation only after the staleness rule fires, and no stale BLE
  value is displayed as live. Diagnostics log records the disconnect reason.

### H10 — Manual reconnection works

- Power the trainer back on, tap Manual reconnect (or Connect again).
- Expected: GATT reconnects without reloading the page, live data resumes.
- Record: whether the cached-device reconnect or a fresh chooser was used.

### H11 — Repeated connection cycles do not leak listeners

- Repeat connect → ride 30 s → disconnect 5 times.
- Expected: no duplicate data events (power updates do not double), no growth
  in listener counts, no console errors, and the page stays responsive.
- Record: any diagnostics-log errors and a screenshot of the freshness panel
  after the 5th cycle.

## Evidence still needed

- [ ] H1–H11 results with the physical ThinkRider XX PRO, including
      screenshots of the test page (connected state, live values, discovered
      services) and the diagnostics log.
- [ ] The exact service/characteristic set the ThinkRider XX PRO exposes
      (H5), to confirm which of the four parsers are exercised by real data.
- [ ] A real-browser run of the Web Bluetooth permission prompt (H2–H3).
- [ ] Confirmation of which source supplies power on this trainer (FTMS vs
      Cycling Power) and whether cadence/speed/HR are available (H6–H8).

## Known design decisions that affect the physical test

- Speed is never derived from wheel revolutions (no wheel circumference), so
  a CSC-only trainer shows speed unavailable by design.
- First crank packet yields no cadence (no previous sample); duplicate packets
  yield nothing. Cadence appears from the second distinct crank sample.
- FTMS Indoor Bike Data bit 0 is inverted per the Bluetooth SIG spec (0 =
  speed present); the parser matches the existing Electron
  `BleManager._parseBikeData` behavior.
- No resistance/ERG control exists anywhere in the implementation; the trainer
  will not receive any commands from the game.
