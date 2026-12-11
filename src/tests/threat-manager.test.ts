// Threat manager rules tests (Phase 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { capsForLevel, hasPeakPhase, warningLeadSec, warningRequired } from '../encounter/ThreatManager';
import { ENCOUNTER_ENTRIES, characterRegistry, encounterRegistry } from './encounter-test-helpers';

const reg = encounterRegistry(characterRegistry());

test('threat: warning is required for peak >= 4 even when the JSON says no', () => {
  const ambulance = reg.get('ambulance-siren-warning');
  assert.equal(warningRequired(ambulance), true);
  assert.equal(warningLeadSec(ambulance), 3);
  // A peak-4 encounter with required:false still forces a warning of >= 2.5 s.
  const forced = { ...ambulance, warning: { required: false, leadSec: 0 } };
  assert.equal(warningRequired(forced), true);
  assert.equal(warningLeadSec(forced), 2.5);
});

test('threat: low-intensity encounters need no warning and have no peak phase', () => {
  const shiba = reg.get('shiba-roadside-chase');
  assert.equal(warningRequired(shiba), false);
  assert.equal(warningLeadSec(shiba), 0);
  assert.equal(hasPeakPhase(shiba), true); // peak 3 => peak phase exists
  const recovery = reg.get('grandma-calm-cruise');
  assert.equal(warningRequired(recovery), false);
  assert.equal(hasPeakPhase(recovery), false); // peak 1 => no peak phase
  const multi = reg.get('shiba-foodpanda-rush');
  assert.equal(hasPeakPhase(multi), true);
});

test('threat: caps never allow unlimited spawning at high levels', () => {
  for (const level of [1, 2, 3, 4, 5] as const) {
    const caps = capsForLevel(level);
    assert.ok(caps.maxActiveCharacters <= 2, `D${level} maxActiveCharacters ${caps.maxActiveCharacters}`);
    assert.ok(caps.minGapSec >= 12, `D${level} minGapSec ${caps.minGapSec}`);
    assert.ok(caps.maxBaseIntensity <= 5);
  }
  assert.equal(ENCOUNTER_ENTRIES.length, 5);
});
