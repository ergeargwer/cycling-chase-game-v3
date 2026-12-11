// parsers — Phase 5.1 Step 4: Bluetooth SIG characteristic parsers.
//
// Pure functions over a DataView. No I/O, no navigator, no state.
// Every parser returns `null` on an invalid / truncated packet and uses
// `undefined` for missing optional fields (never 0, never a guess).
// All multi-byte values are little-endian, per the Bluetooth SIG specs.
//
// Layouts verified against the Bluetooth SIG specifications (Fitness
// Machine Service v1.0, Cycling Power Service v1.1.1, Cycling Speed and
// Cadence Service, Heart Rate Service) via the SIG GATT Specification
// Supplement / generated copies:
//   Indoor Bike Data 0x2AD2, Cycling Power Measurement 0x2A63,
//   CSC Measurement 0x2A5B, Heart Rate Measurement 0x2A37.
//
// CORRECTION to the brief: in Indoor Bike Data, flags bit 0 ("More Data")
// is INVERTED — bit 0 = 0 means Instantaneous Speed IS present, bit 0 = 1
// means it is NOT present. Every other flag bit is 1 = present. The
// existing main-process parser (src/main/ble-manager.ts _parseBikeData)
// already treats bit 0 this way; this parser matches it and the SIG spec.
//
// Stale data: these parsers expose the raw event-time fields where the
// characteristic carries them (wheel / crank last-event-time ticks, and
// the FTMS elapsed-time timer). Callers detect staleness by comparing a
// new packet's event time against the previous packet's — see
// deriveCadenceRpm / hasEventTimeAdvanced. A repeated event time with
// unchanged counters is a duplicate, not fresh data.

function need(data: DataView, offset: number, size: number): boolean {
  return offset >= 0 && offset + size <= data.byteLength;
}

/** Read a little-endian uint24 (used for FTMS total distance). */
function getUint24(data: DataView, offset: number): number {
  return data.getUint8(offset) | (data.getUint8(offset + 1) << 8) | (data.getUint8(offset + 2) << 16);
}

// ---------------------------------------------------------------------------
// Indoor Bike Data — 0x2AD2 (Fitness Machine Service 0x1826)
// ---------------------------------------------------------------------------

export interface ParsedIndoorBikeData {
  flags: number;
  instantaneousSpeedKmh?: number;
  averageSpeedKmh?: number;
  instantaneousCadenceRpm?: number;
  averageCadenceRpm?: number;
  totalDistanceMeters?: number;
  resistanceLevel?: number;
  instantaneousPowerWatts?: number;
  averagePowerWatts?: number;
  totalEnergyKcal?: number;
  energyPerHourKcal?: number;
  energyPerMinuteKcal?: number;
  heartRateBpm?: number;
  metabolicEquivalent?: number;
  /** Machine-side workout timer, seconds. Caller may use it for staleness. */
  elapsedTimeSec?: number;
  remainingTimeSec?: number;
}

export function parseIndoorBikeData(data: DataView): ParsedIndoorBikeData | null {
  if (data.byteLength < 2) return null;
  const flags = data.getUint16(0, true);
  let offset = 2;
  const out: ParsedIndoorBikeData = { flags };

  // Bit 0 (More Data) is INVERTED: 0 = instantaneous speed present.
  if ((flags & 0x0001) === 0) {
    if (!need(data, offset, 2)) return null;
    out.instantaneousSpeedKmh = data.getUint16(offset, true) / 100;
    offset += 2;
  }
  if (flags & 0x0002) {
    if (!need(data, offset, 2)) return null;
    out.averageSpeedKmh = data.getUint16(offset, true) / 100;
    offset += 2;
  }
  if (flags & 0x0004) {
    if (!need(data, offset, 2)) return null;
    out.instantaneousCadenceRpm = data.getUint16(offset, true) / 2;
    offset += 2;
  }
  if (flags & 0x0008) {
    if (!need(data, offset, 2)) return null;
    out.averageCadenceRpm = data.getUint16(offset, true) / 2;
    offset += 2;
  }
  if (flags & 0x0010) {
    if (!need(data, offset, 3)) return null;
    out.totalDistanceMeters = getUint24(data, offset);
    offset += 3;
  }
  if (flags & 0x0020) {
    if (!need(data, offset, 2)) return null;
    out.resistanceLevel = data.getInt16(offset, true);
    offset += 2;
  }
  if (flags & 0x0040) {
    if (!need(data, offset, 2)) return null;
    out.instantaneousPowerWatts = data.getInt16(offset, true);
    offset += 2;
  }
  if (flags & 0x0080) {
    if (!need(data, offset, 2)) return null;
    out.averagePowerWatts = data.getInt16(offset, true);
    offset += 2;
  }
  if (flags & 0x0100) {
    // Expended energy: total uint16 (kcal), per-hour uint16 (kcal), per-minute uint8 (kcal).
    if (!need(data, offset, 5)) return null;
    out.totalEnergyKcal = data.getUint16(offset, true);
    out.energyPerHourKcal = data.getUint16(offset + 2, true);
    out.energyPerMinuteKcal = data.getUint8(offset + 4);
    offset += 5;
  }
  if (flags & 0x0200) {
    if (!need(data, offset, 1)) return null;
    out.heartRateBpm = data.getUint8(offset);
    offset += 1;
  }
  if (flags & 0x0400) {
    if (!need(data, offset, 1)) return null;
    out.metabolicEquivalent = data.getUint8(offset);
    offset += 1;
  }
  if (flags & 0x0800) {
    if (!need(data, offset, 2)) return null;
    out.elapsedTimeSec = data.getUint16(offset, true);
    offset += 2;
  }
  if (flags & 0x1000) {
    if (!need(data, offset, 2)) return null;
    out.remainingTimeSec = data.getUint16(offset, true);
    offset += 2;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cycling Power Measurement — 0x2A63 (Cycling Power Service 0x1818)
// ---------------------------------------------------------------------------

export interface ParsedCyclingPowerMeasurement {
  flags: number;
  instantaneousPowerWatts: number;
  pedalPowerBalancePercent?: number;
  pedalPowerBalanceReference?: 'unknown' | 'left';
  accumulatedTorqueNm?: number;
  accumulatedTorqueSource?: 'wheel' | 'crank';
  cumulativeWheelRevolutions?: number;
  /** Raw last wheel event time, ticks of 1/2048 s. */
  lastWheelEventTimeTicks?: number;
  lastWheelEventTimeSec?: number;
  cumulativeCrankRevolutions?: number;
  /** Raw last crank event time, ticks of 1/1024 s. */
  lastCrankEventTimeTicks?: number;
  lastCrankEventTimeSec?: number;
  extremeForceMaxN?: number;
  extremeForceMinN?: number;
  extremeTorqueMaxNm?: number;
  extremeTorqueMinNm?: number;
  extremeAngleMaxDeg?: number;
  extremeAngleMinDeg?: number;
  topDeadSpotAngleDeg?: number;
  bottomDeadSpotAngleDeg?: number;
  accumulatedEnergyKj?: number;
}

export function parseCyclingPowerMeasurement(data: DataView): ParsedCyclingPowerMeasurement | null {
  if (data.byteLength < 4) return null;
  const flags = data.getUint16(0, true);
  let offset = 2;
  const out: ParsedCyclingPowerMeasurement = {
    flags,
    instantaneousPowerWatts: data.getInt16(offset, true),
  };
  offset += 2;

  if (flags & 0x0001) {
    if (!need(data, offset, 1)) return null;
    // uint8, 0.5 % resolution: raw 100 == 50 %.
    out.pedalPowerBalancePercent = data.getUint8(offset) / 2;
    out.pedalPowerBalanceReference = flags & 0x0002 ? 'left' : 'unknown';
    offset += 1;
  }
  if (flags & 0x0004) {
    if (!need(data, offset, 2)) return null;
    // uint16, 1/32 N·m resolution.
    out.accumulatedTorqueNm = data.getUint16(offset, true) / 32;
    out.accumulatedTorqueSource = flags & 0x0008 ? 'crank' : 'wheel';
    offset += 2;
  }
  if (flags & 0x0010) {
    if (!need(data, offset, 6)) return null;
    out.cumulativeWheelRevolutions = data.getUint32(offset, true);
    out.lastWheelEventTimeTicks = data.getUint16(offset + 4, true);
    out.lastWheelEventTimeSec = out.lastWheelEventTimeTicks / 2048;
    offset += 6;
  }
  if (flags & 0x0020) {
    if (!need(data, offset, 4)) return null;
    out.cumulativeCrankRevolutions = data.getUint16(offset, true);
    out.lastCrankEventTimeTicks = data.getUint16(offset + 2, true);
    out.lastCrankEventTimeSec = out.lastCrankEventTimeTicks / 1024;
    offset += 4;
  }
  // The remaining optional fields must still be consumed in spec order,
  // otherwise a packet that carries them would misalign everything after.
  if (flags & 0x0040) {
    if (!need(data, offset, 4)) return null;
    out.extremeForceMaxN = data.getInt16(offset, true);
    out.extremeForceMinN = data.getInt16(offset + 2, true);
    offset += 4;
  }
  if (flags & 0x0100) {
    if (!need(data, offset, 4)) return null;
    out.extremeTorqueMaxNm = data.getInt16(offset, true) / 32;
    out.extremeTorqueMinNm = data.getInt16(offset + 2, true) / 32;
    offset += 4;
  }
  if (flags & 0x0400) {
    if (!need(data, offset, 4)) return null;
    out.extremeAngleMaxDeg = data.getUint16(offset, true);
    out.extremeAngleMinDeg = data.getUint16(offset + 2, true);
    offset += 4;
  }
  if (flags & 0x1000) {
    if (!need(data, offset, 2)) return null;
    out.topDeadSpotAngleDeg = data.getUint16(offset, true);
    offset += 2;
  }
  if (flags & 0x2000) {
    if (!need(data, offset, 2)) return null;
    out.bottomDeadSpotAngleDeg = data.getUint16(offset, true);
    offset += 2;
  }
  if (flags & 0x4000) {
    if (!need(data, offset, 2)) return null;
    // uint16, 1000 J per unit == 1 kJ per unit.
    out.accumulatedEnergyKj = data.getUint16(offset, true);
    offset += 2;
  }
  // Bit 15 (offset compensation indicator) carries no payload field.
  return out;
}

// ---------------------------------------------------------------------------
// CSC Measurement — 0x2A5B (Cycling Speed and Cadence Service 0x1816)
// ---------------------------------------------------------------------------

export interface ParsedCscMeasurement {
  flags: number;
  cumulativeWheelRevolutions?: number;
  /** Raw last wheel event time, ticks of 1/1024 s. */
  lastWheelEventTimeTicks?: number;
  lastWheelEventTimeSec?: number;
  cumulativeCrankRevolutions?: number;
  /** Raw last crank event time, ticks of 1/1024 s. */
  lastCrankEventTimeTicks?: number;
  lastCrankEventTimeSec?: number;
}

export function parseCscMeasurement(data: DataView): ParsedCscMeasurement | null {
  if (data.byteLength < 1) return null;
  const flags = data.getUint8(0);
  let offset = 1;
  const out: ParsedCscMeasurement = { flags };
  if (flags & 0x01) {
    if (!need(data, offset, 6)) return null;
    out.cumulativeWheelRevolutions = data.getUint32(offset, true);
    out.lastWheelEventTimeTicks = data.getUint16(offset + 4, true);
    out.lastWheelEventTimeSec = out.lastWheelEventTimeTicks / 1024;
    offset += 6;
  }
  if (flags & 0x02) {
    if (!need(data, offset, 4)) return null;
    out.cumulativeCrankRevolutions = data.getUint16(offset, true);
    out.lastCrankEventTimeTicks = data.getUint16(offset + 2, true);
    out.lastCrankEventTimeSec = out.lastCrankEventTimeTicks / 1024;
    offset += 4;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Heart Rate Measurement — 0x2A37 (Heart Rate Service 0x180D)
// ---------------------------------------------------------------------------

export interface ParsedHeartRateMeasurement {
  flags: number;
  heartRateBpm: number;
  sensorContactSupported: boolean;
  /** undefined when the sensor does not support contact detection. */
  sensorContactDetected?: boolean;
  /** Raw uint16 energy expended, as transmitted. */
  energyExpended?: number;
  /** Raw RR intervals, ticks of 1/1024 s. */
  rrIntervals?: number[];
  /** RR intervals converted to milliseconds. */
  rrIntervalsMs?: number[];
}

export function parseHeartRateMeasurement(data: DataView): ParsedHeartRateMeasurement | null {
  if (data.byteLength < 2) return null;
  const flags = data.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  let offset = 1;
  const out: ParsedHeartRateMeasurement = {
    flags,
    heartRateBpm: 0,
    sensorContactSupported: contactSupported,
  };
  if (contactSupported) out.sensorContactDetected = (flags & 0x02) !== 0;

  if (is16Bit) {
    if (!need(data, offset, 2)) return null;
    out.heartRateBpm = data.getUint16(offset, true);
    offset += 2;
  } else {
    out.heartRateBpm = data.getUint8(offset);
    offset += 1;
  }
  if (flags & 0x08) {
    if (!need(data, offset, 2)) return null;
    out.energyExpended = data.getUint16(offset, true);
    offset += 2;
  }
  if (flags & 0x10) {
    const rr: number[] = [];
    const rrMs: number[] = [];
    while (offset < data.byteLength) {
      if (!need(data, offset, 2)) return null;
      const raw = data.getUint16(offset, true);
      rr.push(raw);
      rrMs.push((raw / 1024) * 1000);
      offset += 2;
    }
    out.rrIntervals = rr;
    out.rrIntervalsMs = rrMs;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Revolution-derived rates + stale / duplicate detection
// ---------------------------------------------------------------------------

/**
 * Cadence (rpm) from two consecutive crank-revolution samples.
 * Counters are uint16 and wrap at 65536 — both the revolution count and
 * the event time wrap, and both are handled.
 * Returns null when the rate cannot be derived (no time advance — i.e. a
 * duplicate / stale packet — or a missing sample). Returns 0 when the
 * event time advanced but the crank did not move (rider stopped).
 */
export function deriveCadenceRpm(
  prevRevolutions: number,
  prevEventTimeTicks: number,
  nextRevolutions: number,
  nextEventTimeTicks: number,
  ticksPerSecond = 1024,
): number | null {
  const deltaTicks = (nextEventTimeTicks - prevEventTimeTicks + 65536) % 65536;
  if (deltaTicks === 0) return null;
  const deltaRevs = (nextRevolutions - prevRevolutions + 65536) % 65536;
  if (deltaRevs === 0) return 0;
  return (deltaRevs / (deltaTicks / ticksPerSecond)) * 60;
}

/** True when the event time advanced past the previous sample (modulo 2^16). */
export function hasEventTimeAdvanced(prevTicks: number, nextTicks: number): boolean {
  return ((nextTicks - prevTicks + 65536) % 65536) !== 0;
}
