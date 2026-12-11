// BLE parser tests (Phase 5.1 Step 4): valid packets for all four
// characteristics, flags / optional-field combinations, little-endian
// correctness, invalid lengths -> null, missing optional fields ->
// undefined (never 0), heart-rate 8-bit vs 16-bit, and revolution
// cadence derivation incl. uint16 wrap and stale / duplicate packets.
// No real device or browser: packets are hand-built DataViews.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCadenceRpm,
  hasEventTimeAdvanced,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
} from '../fitness/ble/parsers';

function dv(bytes: number[]): DataView {
  return new DataView(new Uint8Array(bytes).buffer);
}

function u16le(v: number): [number, number] {
  return [v & 0xff, (v >> 8) & 0xff];
}
function i16le(v: number): [number, number] {
  const u = v & 0xffff;
  return [u & 0xff, (u >> 8) & 0xff];
}
function u32le(v: number): [number, number, number, number] {
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
}

// --- Indoor Bike Data 0x2AD2 ----------------------------------------------

test('parsers: Indoor Bike Data — full packet, all fields, little-endian', () => {
  // Flags bits 1-12 set (0x1FFE); bit 0 = 0 so instantaneous speed IS present.
  const bytes = [
    0xfe, 0x1f,
    ...u16le(2500), // speed 25.00 km/h
    ...u16le(2000), // avg speed 20.00 km/h
    ...u16le(180), // cadence 90 rpm (0.5 rpm units)
    ...u16le(170), // avg cadence 85 rpm
    0x39, 0x30, 0x00, // distance 12345 m (uint24)
    ...i16le(10), // resistance
    ...i16le(250), // power
    ...i16le(240), // avg power
    ...u16le(100), ...u16le(200), 5, // energy: total / per-hour / per-minute
    130, // HR
    8, // MET
    ...u16le(3600), // elapsed
    ...u16le(1800), // remaining
  ];
  const p = parseIndoorBikeData(dv(bytes));
  assert.ok(p);
  assert.equal(p.instantaneousSpeedKmh, 25);
  assert.equal(p.averageSpeedKmh, 20);
  assert.equal(p.instantaneousCadenceRpm, 90);
  assert.equal(p.averageCadenceRpm, 85);
  assert.equal(p.totalDistanceMeters, 12345);
  assert.equal(p.resistanceLevel, 10);
  assert.equal(p.instantaneousPowerWatts, 250);
  assert.equal(p.averagePowerWatts, 240);
  assert.equal(p.totalEnergyKcal, 100);
  assert.equal(p.energyPerHourKcal, 200);
  assert.equal(p.energyPerMinuteKcal, 5);
  assert.equal(p.heartRateBpm, 130);
  assert.equal(p.metabolicEquivalent, 8);
  assert.equal(p.elapsedTimeSec, 3600);
  assert.equal(p.remainingTimeSec, 1800);
});

test('parsers: Indoor Bike Data — speed present only (flags 0x0000); the rest are undefined, not 0', () => {
  const p = parseIndoorBikeData(dv([0x00, 0x00, ...u16le(2500)]));
  assert.ok(p);
  assert.equal(p.instantaneousSpeedKmh, 25);
  assert.equal(p.instantaneousCadenceRpm, undefined);
  assert.equal(p.instantaneousPowerWatts, undefined);
  assert.equal(p.heartRateBpm, undefined);
  assert.equal(p.totalDistanceMeters, undefined);
  assert.equal(p.elapsedTimeSec, undefined);
});

test('parsers: Indoor Bike Data — bit 0 = 1 means NO instantaneous speed (inverted flag)', () => {
  // Flags 0x0001: speed absent, nothing else present. A parser that treats
  // bit 0 as "present when set" would read garbage / misalign here.
  const p = parseIndoorBikeData(dv([0x01, 0x00]));
  assert.ok(p);
  assert.equal(p.instantaneousSpeedKmh, undefined);
  assert.equal(p.instantaneousCadenceRpm, undefined);
});

test('parsers: Indoor Bike Data — negative power is preserved (signed int16)', () => {
  // Flags: bit 0 = 0 (speed present), bit 6 = power present -> 0x0040.
  const p = parseIndoorBikeData(dv([0x40, 0x00, ...u16le(1000), ...i16le(-12)]));
  assert.ok(p);
  assert.equal(p.instantaneousSpeedKmh, 10);
  assert.equal(p.instantaneousPowerWatts, -12);
});

test('parsers: Indoor Bike Data — invalid lengths return null', () => {
  assert.equal(parseIndoorBikeData(dv([])), null);
  assert.equal(parseIndoorBikeData(dv([0x00])), null);
  // Flags promise power (bit 6) + speed (bit 0 = 0) but the power bytes are missing.
  assert.equal(parseIndoorBikeData(dv([0x40, 0x00, 0x00, 0x00])), null);
  // Flags promise expended energy (bit 8) but only 2 of its 5 bytes are present.
  assert.equal(parseIndoorBikeData(dv([0x00, 0x01, ...u16le(1000), 0x01, 0x02])), null);
});

// --- Cycling Power Measurement 0x2A63 -------------------------------------

test('parsers: Cycling Power — pedal balance, torque, wheel + crank revolutions', () => {
  // Flags bits 0, 2, 4, 5 (0x0035).
  const bytes = [
    0x35, 0x00,
    ...i16le(250), // power
    100, // pedal balance raw 100 -> 50 %
    ...u16le(320), // accumulated torque raw 320 -> 10 N·m (1/32)
    ...u32le(1000), ...u16le(2048), // wheel revs, last wheel event 2048 ticks = 1 s (1/2048)
    ...u16le(100), ...u16le(1024), // crank revs, last crank event 1024 ticks = 1 s (1/1024)
  ];
  const p = parseCyclingPowerMeasurement(dv(bytes));
  assert.ok(p);
  assert.equal(p.instantaneousPowerWatts, 250);
  assert.equal(p.pedalPowerBalancePercent, 50);
  assert.equal(p.pedalPowerBalanceReference, 'unknown');
  assert.equal(p.accumulatedTorqueNm, 10);
  assert.equal(p.accumulatedTorqueSource, 'wheel');
  assert.equal(p.cumulativeWheelRevolutions, 1000);
  assert.equal(p.lastWheelEventTimeTicks, 2048);
  assert.equal(p.lastWheelEventTimeSec, 1);
  assert.equal(p.cumulativeCrankRevolutions, 100);
  assert.equal(p.lastCrankEventTimeTicks, 1024);
  assert.equal(p.lastCrankEventTimeSec, 1);
});

test('parsers: Cycling Power — minimal packet (power only); optional fields undefined', () => {
  const p = parseCyclingPowerMeasurement(dv([0x00, 0x00, ...i16le(-5)]));
  assert.ok(p);
  assert.equal(p.instantaneousPowerWatts, -5);
  assert.equal(p.pedalPowerBalancePercent, undefined);
  assert.equal(p.accumulatedTorqueNm, undefined);
  assert.equal(p.cumulativeWheelRevolutions, undefined);
  assert.equal(p.cumulativeCrankRevolutions, undefined);
  assert.equal(p.accumulatedEnergyKj, undefined);
});

test('parsers: Cycling Power — later optional fields stay aligned when earlier ones are present', () => {
  // Flags bits 6 (extreme force) + 14 (accumulated energy): 0x4040.
  const p = parseCyclingPowerMeasurement(
    dv([0x40, 0x40, ...i16le(100), ...i16le(500), ...i16le(100), ...u16le(42)]),
  );
  assert.ok(p);
  assert.equal(p.instantaneousPowerWatts, 100);
  assert.equal(p.extremeForceMaxN, 500);
  assert.equal(p.extremeForceMinN, 100);
  assert.equal(p.accumulatedEnergyKj, 42);
});

test('parsers: Cycling Power — invalid lengths return null', () => {
  assert.equal(parseCyclingPowerMeasurement(dv([])), null);
  assert.equal(parseCyclingPowerMeasurement(dv([0x00, 0x00, 0x00])), null);
  // Wheel data promised (bit 4) but truncated.
  assert.equal(parseCyclingPowerMeasurement(dv([0x10, 0x00, ...i16le(100), 0x01, 0x02])), null);
});

// --- CSC Measurement 0x2A5B -------------------------------------------------

test('parsers: CSC — wheel + crank, both 1/1024 s event times', () => {
  const p = parseCscMeasurement(
    dv([0x03, ...u32le(1000), ...u16le(1024), ...u16le(65535), ...u16le(64512)]),
  );
  assert.ok(p);
  assert.equal(p.cumulativeWheelRevolutions, 1000);
  assert.equal(p.lastWheelEventTimeTicks, 1024);
  assert.equal(p.lastWheelEventTimeSec, 1);
  assert.equal(p.cumulativeCrankRevolutions, 65535);
  assert.equal(p.lastCrankEventTimeTicks, 64512);
  assert.equal(p.lastCrankEventTimeSec, 63);
});

test('parsers: CSC — wheel-only and crank-only packets leave the other side undefined', () => {
  const wheelOnly = parseCscMeasurement(dv([0x01, ...u32le(42), ...u16le(2048)]));
  assert.ok(wheelOnly);
  assert.equal(wheelOnly.cumulativeWheelRevolutions, 42);
  assert.equal(wheelOnly.cumulativeCrankRevolutions, undefined);
  assert.equal(wheelOnly.lastCrankEventTimeTicks, undefined);

  const crankOnly = parseCscMeasurement(dv([0x02, ...u16le(7), ...u16le(512)]));
  assert.ok(crankOnly);
  assert.equal(crankOnly.cumulativeCrankRevolutions, 7);
  assert.equal(crankOnly.lastCrankEventTimeSec, 0.5);
  assert.equal(crankOnly.cumulativeWheelRevolutions, undefined);
});

test('parsers: CSC — flags 0x00 is a valid empty packet; truncated packets are null', () => {
  const empty = parseCscMeasurement(dv([0x00]));
  assert.ok(empty);
  assert.equal(empty.cumulativeWheelRevolutions, undefined);
  assert.equal(parseCscMeasurement(dv([])), null);
  assert.equal(parseCscMeasurement(dv([0x03, 0x01, 0x02, 0x03, 0x04])), null);
});

// --- Heart Rate Measurement 0x2A37 ------------------------------------------

test('parsers: Heart Rate — 8-bit value, no contact support', () => {
  const p = parseHeartRateMeasurement(dv([0x00, 72]));
  assert.ok(p);
  assert.equal(p.heartRateBpm, 72);
  assert.equal(p.sensorContactSupported, false);
  assert.equal(p.sensorContactDetected, undefined);
  assert.equal(p.energyExpended, undefined);
  assert.equal(p.rrIntervals, undefined);
});

test('parsers: Heart Rate — 16-bit value', () => {
  const p = parseHeartRateMeasurement(dv([0x01, ...u16le(300)]));
  assert.ok(p);
  assert.equal(p.heartRateBpm, 300);
});

test('parsers: Heart Rate — contact, energy expended and RR intervals (1/1024 s)', () => {
  // Flags 0x1E: contact detected + supported, energy present, RR present.
  const p = parseHeartRateMeasurement(
    dv([0x1e, 70, ...u16le(750), ...u16le(890), ...u16le(870)]),
  );
  assert.ok(p);
  assert.equal(p.heartRateBpm, 70);
  assert.equal(p.sensorContactSupported, true);
  assert.equal(p.sensorContactDetected, true);
  assert.equal(p.energyExpended, 750);
  assert.deepEqual(p.rrIntervals, [890, 870]);
  assert.ok(p.rrIntervalsMs);
  assert.ok(Math.abs(p.rrIntervalsMs[0] - (890 / 1024) * 1000) < 0.001);
  assert.ok(Math.abs(p.rrIntervalsMs[1] - (870 / 1024) * 1000) < 0.001);
});

test('parsers: Heart Rate — 16-bit + energy shifts the RR offset (no fixed indices)', () => {
  // Flags 0x19: 16-bit HR, energy present, RR present.
  const p = parseHeartRateMeasurement(
    dv([0x19, ...u16le(200), ...u16le(10), ...u16le(1024)]),
  );
  assert.ok(p);
  assert.equal(p.heartRateBpm, 200);
  assert.equal(p.energyExpended, 10);
  assert.deepEqual(p.rrIntervals, [1024]);
  assert.deepEqual(p.rrIntervalsMs, [1000]);
});

test('parsers: Heart Rate — invalid lengths return null', () => {
  assert.equal(parseHeartRateMeasurement(dv([])), null);
  assert.equal(parseHeartRateMeasurement(dv([0x00])), null);
  // 16-bit HR promised but only one byte follows.
  assert.equal(parseHeartRateMeasurement(dv([0x01, 0x2c])), null);
  // Energy promised but missing.
  assert.equal(parseHeartRateMeasurement(dv([0x08, 70])), null);
  // RR promised but a trailing odd byte remains.
  assert.equal(parseHeartRateMeasurement(dv([0x10, 70, 0x00])), null);
});

// --- Revolution-derived cadence / stale detection ---------------------------

test('parsers: deriveCadenceRpm — 1 rev/s is 60 rpm; no movement is 0 rpm', () => {
  assert.equal(deriveCadenceRpm(100, 0, 101, 1024, 1024), 60);
  assert.equal(deriveCadenceRpm(100, 0, 100, 1024, 1024), 0);
});

test('parsers: deriveCadenceRpm — uint16 wrap on both counters still gives 60 rpm', () => {
  // Crank 65535 -> 1 (+2 rev), event time 64512 -> 1024 (+2048 ticks = 2 s).
  assert.equal(deriveCadenceRpm(65535, 64512, 1, 1024, 1024), 60);
});

test('parsers: deriveCadenceRpm — duplicate packet (no time advance) is stale: null', () => {
  assert.equal(deriveCadenceRpm(100, 1024, 100, 1024, 1024), null);
  assert.equal(deriveCadenceRpm(100, 1024, 101, 1024, 1024), null);
  assert.equal(hasEventTimeAdvanced(1024, 1024), false);
  assert.equal(hasEventTimeAdvanced(1024, 2048), true);
  // Wrapped advance also counts.
  assert.equal(hasEventTimeAdvanced(64512, 1024), true);
});
