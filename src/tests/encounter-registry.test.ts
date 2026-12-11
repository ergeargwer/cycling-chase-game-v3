// Encounter registry eligibility + scheduler determinism tests (Phase 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EncounterScheduler } from '../encounter/EncounterScheduler';
import { ENCOUNTER_ENTRIES, characterRegistry, encounterRegistry, ENV_IDS } from './encounter-test-helpers';

const charReg = characterRegistry();
const encReg = encounterRegistry(charReg);
const charCooldown = (id: string): number => charReg.get(id).definition.spawnRules.cooldown;

function eligible(env: string, level: 1 | 2 | 3 | 4 | 5, phase: 'CALM' | 'RECOVERY', sessionSec: number, extra: Partial<{
  lastEncounterAtSec: Map<string, number>;
  lastCharacterSpawnAtSec: Map<string, number>;
  maxBaseIntensity: number;
  maxActiveCharacters: number;
}> = {}) {
  return encReg.eligibleFor({
    environmentId: env,
    level,
    phase,
    sessionSec,
    nowSec: 100,
    lastEncounterAtSec: extra.lastEncounterAtSec ?? new Map(),
    lastCharacterSpawnAtSec: extra.lastCharacterSpawnAtSec ?? new Map(),
    characterCooldownSec: charCooldown,
    maxBaseIntensity: extra.maxBaseIntensity ?? (level === 1 ? 2 : level === 2 || level === 3 ? 3 : level === 4 ? 4 : 5),
    maxActiveCharacters: extra.maxActiveCharacters ?? (level === 1 ? 1 : 2),
  });
}

test('registry: eligibility filters by environment, level, phase and session time', () => {
  // shiba env, D2, session 0: only the single shiba chase (multi needs 10 s).
  assert.deepEqual(eligible('shiba', 2, 'CALM', 0).map((d) => d.id), ['shiba-roadside-chase']);
  // Session 20 s: the two-character rush joins.
  assert.deepEqual(eligible('shiba', 2, 'CALM', 20).map((d) => d.id).sort(), ['shiba-foodpanda-rush', 'shiba-roadside-chase']);
  // D1 caps base intensity at 2 and characters at 1: multi (base 3, 2 chars) excluded.
  assert.deepEqual(eligible('shiba', 1, 'CALM', 20).map((d) => d.id), ['shiba-roadside-chase']);
  // Grandma env: only the grandma chase in CALM; the recovery cruise only in RECOVERY.
  assert.deepEqual(eligible('grandma', 2, 'CALM', 0).map((d) => d.id), ['grandma-trike-chase']);
  assert.deepEqual(eligible('grandma', 2, 'RECOVERY', 0).map((d) => d.id), ['grandma-calm-cruise']);
  // Ambulance env: the siren warning needs D4+ (base intensity 4 exceeds the
  // D2 cap of 3) and 20 s of session time.
  assert.deepEqual(eligible('ambulance', 2, 'CALM', 20).map((d) => d.id), []);
  assert.deepEqual(eligible('ambulance', 4, 'CALM', 20).map((d) => d.id), ['ambulance-siren-warning']);
  assert.deepEqual(eligible('ambulance', 4, 'CALM', 0).map((d) => d.id), []);
  // Unknown environment: nothing is eligible (fail-closed).
  assert.deepEqual(eligible('no-such-env', 5, 'CALM', 100).map((d) => d.id), []);
});

test('registry: encounter cooldown blocks re-selection until it expires', () => {
  const last = new Map([['shiba-roadside-chase', 90]]);
  assert.deepEqual(eligible('shiba', 2, 'CALM', 0, { lastEncounterAtSec: last }).map((d) => d.id), []);
  const expired = new Map([['shiba-roadside-chase', 60]]);
  assert.deepEqual(eligible('shiba', 2, 'CALM', 0, { lastEncounterAtSec: expired }).map((d) => d.id), ['shiba-roadside-chase']);
});

test('registry: per-character cooldown blocks reuse; recovery encounters are exempt', () => {
  // Shiba spawned 10 s ago (cooldown 30 s): both shiba encounters blocked.
  const lastSpawn = new Map([['shiba', 90]]);
  assert.deepEqual(eligible('shiba', 2, 'CALM', 20, { lastCharacterSpawnAtSec: lastSpawn }).map((d) => d.id), []);
  // Grandma spawned 10 s ago (cooldown 45 s): her CALM chase is blocked,
  // but the recovery cruise is exempt and stays eligible in RECOVERY.
  const grandmaSpawn = new Map([['grandma', 90]]);
  assert.deepEqual(eligible('grandma', 2, 'CALM', 0, { lastCharacterSpawnAtSec: grandmaSpawn }).map((d) => d.id), []);
  assert.deepEqual(eligible('grandma', 2, 'RECOVERY', 0, { lastCharacterSpawnAtSec: grandmaSpawn }).map((d) => d.id), ['grandma-calm-cruise']);
});

test('registry: unknown encounter id throws with the registered list', () => {
  assert.throws(() => encReg.get('nope'), /Unknown encounter id 'nope'.*shiba-roadside-chase/);
  assert.equal(encReg.has('shiba-roadside-chase'), true);
  assert.equal(encReg.has('nope'), false);
});

test('scheduler: same seed + same inputs => same pick sequence (deterministic)', () => {
  const run = (): string[] => {
    const scheduler = new EncounterScheduler(encReg, 42, 0);
    const picks: string[] = [];
    const input = {
      environmentId: 'shiba',
      level: 2 as const,
      phase: 'CALM' as const,
      sessionSec: 100,
      characterCooldownSec: charCooldown,
    };
    for (let i = 0; i < 240; i++) {
      scheduler.advance(1);
      const picked = scheduler.tick(1, input);
      if (picked) {
        picks.push(picked.id);
        scheduler.recordEncounterStarted(picked);
      }
    }
    return picks;
  };
  const a = run();
  const b = run();
  assert.deepEqual(a, b);
  assert.ok(a.length >= 2, `expected several picks in 240 s, got ${a.length}: ${a.join(', ')}`);
  assert.ok(a.includes('shiba-roadside-chase'), `picks: ${a.join(', ')}`);
});

test('scheduler: different seeds diverge', () => {
  const run = (seed: number): string[] => {
    const scheduler = new EncounterScheduler(encReg, seed, 0);
    const picks: string[] = [];
    const input = {
      environmentId: 'shiba',
      level: 2 as const,
      phase: 'CALM' as const,
      sessionSec: 100,
      characterCooldownSec: charCooldown,
    };
    for (let i = 0; i < 240; i++) {
      scheduler.advance(1);
      const picked = scheduler.tick(1, input);
      if (picked) {
        picks.push(picked.id);
        scheduler.recordEncounterStarted(picked);
      }
    }
    return picks;
  };
  assert.notDeepEqual(run(1), run(2));
});

test('scheduler: unknown environment never yields a pick; cooldown is respected', () => {
  const scheduler = new EncounterScheduler(encReg, 7, 0);
  const input = {
    environmentId: 'alien',
    level: 5 as const,
    phase: 'CALM' as const,
    sessionSec: 100,
    characterCooldownSec: charCooldown,
  };
  for (let i = 0; i < 60; i++) {
    scheduler.advance(1);
    assert.equal(scheduler.tick(1, input), null);
  }
  // Cooldown: right after recording a run, the same encounter is ineligible
  // (encounter cooldown + per-character cooldown); after 35 s it is eligible again.
  const s2 = new EncounterScheduler(encReg, 7, 0);
  const shibaInput = { ...input, environmentId: 'shiba', level: 2 as const };
  s2.advance(1);
  const first = s2.tick(1, shibaInput);
  assert.equal(first?.id, 'shiba-roadside-chase');
  s2.recordEncounterStarted(first);
  assert.deepEqual(s2.eligible(shibaInput).map((d) => d.id), [], 'cooldown must block an immediate re-pick');
  for (let i = 0; i < 35; i++) s2.advance(1);
  // Both shiba encounters are eligible again: the encounter cooldown (30 s)
  // and the shiba character cooldown (30 s) have expired, and the multi
  // needs only 10 s of session time (sessionSec is 100 here).
  assert.deepEqual(s2.eligible(shibaInput).map((d) => d.id).sort(), ['shiba-foodpanda-rush', 'shiba-roadside-chase']);
});
