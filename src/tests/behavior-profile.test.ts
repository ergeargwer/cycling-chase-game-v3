// Behavior profile validation tests (Phase 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBehaviorProfile } from '../characters/behavior-profile';
import shibaProfile from '../config/characters/behaviors/shiba.json';

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const base = (): Record<string, unknown> => clone(shibaProfile) as unknown as Record<string, unknown>;

test('behavior-profile: shipped shiba profile validates clean', () => {
  assert.deepEqual(validateBehaviorProfile(shibaProfile, 'behaviors/shiba.json', { knownAnimations: ['run', 'attack'] }), []);
});

test('behavior-profile: missing initialState rejected', () => {
  const p = base();
  delete p.initialState;
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'initialState'));
});

test('behavior-profile: initialState not in states rejected', () => {
  const p = base();
  p.initialState = 'NOWHERE';
  const issues = validateBehaviorProfile(p, 't.json');
  assert.ok(issues.some((i) => i.field === 'initialState' && i.actual === 'NOWHERE'), JSON.stringify(issues));
});

test('behavior-profile: transition to unknown state rejected', () => {
  const p = base();
  (p.transitions as Record<string, unknown>[])[0].to = 'NOWHERE';
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'transitions[0].to'));
});

test('behavior-profile: transition from unknown state rejected', () => {
  const p = base();
  (p.transitions as Record<string, unknown>[])[0].from = 'NOWHERE';
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'transitions[0].from'));
});

test('behavior-profile: unknown condition type rejected', () => {
  const p = base();
  ((p.transitions as Record<string, unknown>[])[0].condition as Record<string, unknown>).type = 'playerIsTired';
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'transitions[0].condition.type'));
});

test('behavior-profile: unknown action type rejected', () => {
  const p = base();
  const states = p.states as Record<string, unknown>[];
  const entering = states.find((s) => s.id === 'ENTERING') as Record<string, unknown>;
  (entering.entryActions as Record<string, unknown>[]).push({ type: 'teleport', params: {} });
  assert.ok(
    validateBehaviorProfile(p, 't.json').some((i) => i.field.includes('entryActions') && i.actual === 'teleport'),
    'teleport must be rejected',
  );
});

test('behavior-profile: invalid action params rejected (negative speed, zero wait)', () => {
  const p = base();
  const states = p.states as Record<string, unknown>[];
  const entering = states.find((s) => s.id === 'ENTERING') as Record<string, unknown>;
  ((entering.updateActions as Record<string, unknown>[])[0].params as Record<string, unknown>).speedPxPerSec = -5;
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field.includes('speedPxPerSec')));
  const p2 = base();
  const states2 = p2.states as Record<string, unknown>[];
  const hidden = states2.find((s) => s.id === 'HIDDEN') as Record<string, unknown>;
  (hidden.entryActions as Record<string, unknown>[]).push({ type: 'wait', params: { durationSec: 0 } });
  assert.ok(validateBehaviorProfile(p2, 't.json').some((i) => i.field.includes('durationSec')));
});

test('behavior-profile: timeout without timeoutTo rejected (and vice versa)', () => {
  const p = base();
  const states = p.states as Record<string, unknown>[];
  (states[0] as Record<string, unknown>).timeoutSec = 5;
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field.includes('timeout')));
  const p2 = base();
  const states2 = p2.states as Record<string, unknown>[];
  (states2[0] as Record<string, unknown>).timeoutTo = 'ENTERING';
  assert.ok(validateBehaviorProfile(p2, 't.json').some((i) => i.field.includes('timeout')));
});

test('behavior-profile: timeoutTo unknown state rejected', () => {
  const p = base();
  const states = p.states as Record<string, unknown>[];
  (states[0] as Record<string, unknown>).timeoutSec = 5;
  (states[0] as Record<string, unknown>).timeoutTo = 'NOWHERE';
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'states[0].timeoutTo'));
});

test('behavior-profile: self-transition without allowSelf rejected; allowed with allowSelf', () => {
  const p = base();
  (p.transitions as Record<string, unknown>[]).push({
    from: 'CHASE', to: 'CHASE', condition: { type: 'always', params: {} },
  });
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === 'transitions[5].allowSelf'));
  const p2 = base();
  (p2.transitions as Record<string, unknown>[]).push({
    from: 'CHASE', to: 'CHASE', condition: { type: 'always', params: {} }, allowSelf: true,
  });
  assert.deepEqual(validateBehaviorProfile(p2, 't.json'), []);
});

test('behavior-profile: duplicate state ids and duplicate action ids rejected', () => {
  const p = base();
  (p.states as Record<string, unknown>[]).push({ id: 'HIDDEN', entryActions: [] });
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.actual.includes("duplicate 'HIDDEN'")));
  const p2 = base();
  const states = p2.states as Record<string, unknown>[];
  const entering = states.find((s) => s.id === 'ENTERING') as Record<string, unknown>;
  (entering.updateActions as Record<string, unknown>[]).push({
    id: 'enter-move', type: 'wait', params: { durationSec: 1 },
  });
  assert.ok(validateBehaviorProfile(p2, 't.json').some((i) => i.actual.includes("duplicate 'enter-move'")));
});

test('behavior-profile: playAnimation with unknown animation name rejected (when rig animations known)', () => {
  const issues = validateBehaviorProfile(shibaProfile, 'behaviors/shiba.json', { knownAnimations: ['run'] });
  // shiba profile only plays 'run', so this passes; inject an attack-only check via a tweaked profile.
  assert.deepEqual(issues, []);
  const p = base();
  const states = p.states as Record<string, unknown>[];
  const entering = states.find((s) => s.id === 'ENTERING') as Record<string, unknown>;
  ((entering.entryActions as Record<string, unknown>[])[1].params as Record<string, unknown>).name = 'fly';
  assert.ok(
    validateBehaviorProfile(p, 't.json', { knownAnimations: ['run', 'attack'] }).some(
      (i) => i.field.includes('playAnimation') || i.actual === 'fly',
    ),
  );
});

test('behavior-profile: unknown properties rejected', () => {
  const p = base();
  p.secretSauce = 'eval("x")';
  assert.ok(validateBehaviorProfile(p, 't.json').some((i) => i.field === '(root).secretSauce'));
});
