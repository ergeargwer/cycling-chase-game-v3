// Behavior profile types + validation (Phase 2, hybrid behavior engine).
// JSON defines the FSM; TypeScript implements the runtime. JSON must never
// contain executable code: conditions and actions are a closed, registered
// set of identifiers with typed params — no eval, no new Function, no
// dynamic imports, no arbitrary expression evaluation.
import { isRecord, type ValidationIssue } from './validation';

export type BehaviorConditionType =
  | 'event'
  | 'timerElapsed'
  | 'actionCompleted'
  | 'distanceReached'
  | 'always';

export type BehaviorCondition =
  | { type: 'event'; params: { name: string } }
  | { type: 'timerElapsed'; params: { seconds: number } }
  | { type: 'actionCompleted'; params: { actionId: string } }
  | { type: 'distanceReached'; params: { distancePx: number } }
  | { type: 'always'; params: Record<string, never> };

export type BehaviorActionType =
  | 'setVisibility'
  | 'setPosition'
  | 'move'
  | 'playAnimation'
  | 'wait'
  | 'exit';

export type BehaviorAction =
  | { id?: string; type: 'setVisibility'; params: { visible: boolean } }
  | { id?: string; type: 'setPosition'; params: { x?: number; y?: number } }
  | {
      id?: string;
      type: 'move';
      params: { speedPxPerSec: number; direction: 'left' | 'right' | 'up' | 'down'; durationSec?: number };
    }
  | { id?: string; type: 'playAnimation'; params: { name: string; loop?: boolean } }
  | { id?: string; type: 'wait'; params: { durationSec: number } }
  | { id?: string; type: 'exit'; params: Record<string, never> };

export interface BehaviorState {
  id: string;
  entryActions?: BehaviorAction[];
  updateActions?: BehaviorAction[];
  exitActions?: BehaviorAction[];
  timeoutSec?: number;
  timeoutTo?: string;
}

export interface BehaviorTransition {
  from: string;
  to: string;
  condition: BehaviorCondition;
  priority?: number;
  guard?: BehaviorCondition;
  allowSelf?: boolean;
}

export interface BehaviorProfile {
  id: string;
  version: number;
  initialState: string;
  states: BehaviorState[];
  transitions: BehaviorTransition[];
}

export const BEHAVIOR_CONDITION_TYPES: readonly BehaviorConditionType[] = [
  'event',
  'timerElapsed',
  'actionCompleted',
  'distanceReached',
  'always',
] as const;

export const BEHAVIOR_ACTION_TYPES: readonly BehaviorActionType[] = [
  'setVisibility',
  'setPosition',
  'move',
  'playAnimation',
  'wait',
  'exit',
] as const;

const CONDITION_KEYS: Record<BehaviorConditionType, readonly string[]> = {
  event: ['name'],
  timerElapsed: ['seconds'],
  actionCompleted: ['actionId'],
  distanceReached: ['distancePx'],
  always: [],
};

const ACTION_KEYS: Record<BehaviorActionType, readonly string[]> = {
  setVisibility: ['visible'],
  setPosition: ['x', 'y'],
  move: ['speedPxPerSec', 'direction', 'durationSec'],
  playAnimation: ['name', 'loop'],
  wait: ['durationSec'],
  exit: [],
};

const ACTION_REQUIRED_KEYS: Record<BehaviorActionType, readonly string[]> = {
  setVisibility: ['visible'],
  setPosition: [],
  move: ['speedPxPerSec', 'direction'],
  playAnimation: ['name'],
  wait: ['durationSec'],
  exit: [],
};

function checkNoUnknownKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  file: string,
  field: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      issues.push({ file, field: `${field}.${key}`, expected: `one of: ${allowed.join(', ')}`, actual: String(key) });
    }
  }
}

function validateCondition(raw: unknown, file: string, field: string, issues: ValidationIssue[]): void {
  if (!isRecord(raw)) {
    issues.push({ file, field, expected: 'condition object {type, params}', actual: String(raw) });
    return;
  }
  checkNoUnknownKeys(raw, ['type', 'params'], file, field, issues);
  const type = raw.type;
  if (typeof type !== 'string' || !(BEHAVIOR_CONDITION_TYPES as readonly string[]).includes(type)) {
    issues.push({
      file,
      field: `${field}.type`,
      expected: `one of: ${BEHAVIOR_CONDITION_TYPES.join(', ')}`,
      actual: String(type),
    });
    return;
  }
  if (!isRecord(raw.params)) {
    issues.push({ file, field: `${field}.params`, expected: 'params object', actual: String(raw.params) });
    return;
  }
  const params = raw.params as Record<string, unknown>;
  const allowed = CONDITION_KEYS[type as BehaviorConditionType];
  checkNoUnknownKeys(params, allowed, file, `${field}.params`, issues);
  const req = (key: string, pred: (v: unknown) => boolean, desc: string): void => {
    if (!pred(params[key])) {
      issues.push({ file, field: `${field}.params.${key}`, expected: desc, actual: String(params[key]) });
    }
  };
  switch (type as BehaviorConditionType) {
    case 'event':
      req('name', (v) => typeof v === 'string' && v.length > 0, 'non-empty string');
      break;
    case 'timerElapsed':
      req('seconds', (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'number > 0');
      break;
    case 'actionCompleted':
      req('actionId', (v) => typeof v === 'string' && v.length > 0, 'non-empty string');
      break;
    case 'distanceReached':
      req('distancePx', (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'number > 0');
      break;
    case 'always':
      break;
  }
}

function validateAction(
  raw: unknown,
  file: string,
  field: string,
  knownAnimations: readonly string[] | null,
  issues: ValidationIssue[],
): void {
  if (!isRecord(raw)) {
    issues.push({ file, field, expected: 'action object {type, params}', actual: String(raw) });
    return;
  }
  checkNoUnknownKeys(raw, ['id', 'type', 'params'], file, field, issues);
  if (raw.id !== undefined && (typeof raw.id !== 'string' || raw.id.length === 0)) {
    issues.push({ file, field: `${field}.id`, expected: 'non-empty string', actual: String(raw.id) });
  }
  const type = raw.type;
  if (typeof type !== 'string' || !(BEHAVIOR_ACTION_TYPES as readonly string[]).includes(type)) {
    issues.push({
      file,
      field: `${field}.type`,
      expected: `one of: ${BEHAVIOR_ACTION_TYPES.join(', ')}`,
      actual: String(type),
    });
    return;
  }
  if (!isRecord(raw.params)) {
    issues.push({ file, field: `${field}.params`, expected: 'params object', actual: String(raw.params) });
    return;
  }
  const params = raw.params as Record<string, unknown>;
  const allowed = ACTION_KEYS[type as BehaviorActionType];
  checkNoUnknownKeys(params, allowed, file, `${field}.params`, issues);
  for (const key of ACTION_REQUIRED_KEYS[type as BehaviorActionType]) {
    if (params[key] === undefined) {
      issues.push({ file, field: `${field}.params.${key}`, expected: 'required param', actual: 'missing' });
    }
  }
  const req = (key: string, pred: (v: unknown) => boolean, desc: string): void => {
    if (params[key] === undefined) return;
    if (!pred(params[key])) {
      issues.push({ file, field: `${field}.params.${key}`, expected: desc, actual: String(params[key]) });
    }
  };
  switch (type as BehaviorActionType) {
    case 'setVisibility':
      req('visible', (v) => typeof v === 'boolean', 'boolean');
      break;
    case 'setPosition':
      req('x', (v) => typeof v === 'number' && Number.isFinite(v), 'finite number');
      req('y', (v) => typeof v === 'number' && Number.isFinite(v), 'finite number');
      if (params.x === undefined && params.y === undefined) {
        issues.push({ file, field: `${field}.params`, expected: 'at least one of x, y', actual: 'neither set' });
      }
      break;
    case 'move':
      req('speedPxPerSec', (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'number >= 0');
      req('direction', (v) => ['left', 'right', 'up', 'down'].includes(String(v)), 'left | right | up | down');
      req('durationSec', (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'number > 0');
      break;
    case 'playAnimation': {
      req('name', (v) => typeof v === 'string' && v.length > 0, 'non-empty string');
      req('loop', (v) => typeof v === 'boolean', 'boolean');
      if (knownAnimations && typeof params.name === 'string' && !knownAnimations.includes(params.name)) {
        issues.push({
          file,
          field: `${field}.params.name`,
          expected: `one of: ${knownAnimations.join(', ')}`,
          actual: String(params.name),
        });
      }
      break;
    }
    case 'wait':
      req('durationSec', (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'number > 0');
      break;
    case 'exit':
      break;
  }
}

export interface BehaviorProfileValidationOptions {
  /** Animation names the actor for this rig can play; null skips the check. */
  knownAnimations?: readonly string[] | null;
}

/**
 * Validate raw (untrusted) behavior-profile JSON. Returns issues; empty = valid.
 * The returned profile is only safe to use when issues is empty.
 */
export function validateBehaviorProfile(
  raw: unknown,
  file: string,
  options: BehaviorProfileValidationOptions = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const knownAnimations = options.knownAnimations ?? null;
  if (!isRecord(raw)) {
    return [{ file, field: '(root)', expected: 'behavior profile object', actual: String(raw) }];
  }
  checkNoUnknownKeys(raw, ['id', 'version', 'initialState', 'states', 'transitions'], file, '(root)', issues);
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    issues.push({ file, field: 'id', expected: 'non-empty string', actual: String(raw.id) });
  }
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
    issues.push({ file, field: 'version', expected: 'integer >= 1', actual: String(raw.version) });
  }
  if (!Array.isArray(raw.states) || raw.states.length === 0) {
    issues.push({ file, field: 'states', expected: 'non-empty array', actual: String(raw.states) });
    return issues;
  }
  const stateIds = new Set<string>();
  for (let i = 0; i < raw.states.length; i++) {
    const s = raw.states[i] as unknown;
    const field = `states[${i}]`;
    if (!isRecord(s)) {
      issues.push({ file, field, expected: 'state object', actual: String(s) });
      continue;
    }
    checkNoUnknownKeys(s, ['id', 'entryActions', 'updateActions', 'exitActions', 'timeoutSec', 'timeoutTo'], file, field, issues);
    if (typeof s.id !== 'string' || s.id.length === 0) {
      issues.push({ file, field: `${field}.id`, expected: 'non-empty string', actual: String(s.id) });
      continue;
    }
    if (stateIds.has(s.id)) {
      issues.push({ file, field: `${field}.id`, expected: 'unique state id', actual: `duplicate '${s.id}'` });
    }
    stateIds.add(s.id);
    const hasTimeout = s.timeoutSec !== undefined;
    const hasTimeoutTo = s.timeoutTo !== undefined;
    if (hasTimeout !== hasTimeoutTo) {
      issues.push({
        file,
        field: `${field}.timeout`,
        expected: 'timeoutSec and timeoutTo must be set together',
        actual: hasTimeout ? 'timeoutTo missing' : 'timeoutSec missing',
      });
    }
    if (hasTimeout && (typeof s.timeoutSec !== 'number' || !Number.isFinite(s.timeoutSec) || s.timeoutSec <= 0)) {
      issues.push({ file, field: `${field}.timeoutSec`, expected: 'number > 0', actual: String(s.timeoutSec) });
    }
    if (hasTimeoutTo && (typeof s.timeoutTo !== 'string' || s.timeoutTo.length === 0)) {
      issues.push({ file, field: `${field}.timeoutTo`, expected: 'non-empty string', actual: String(s.timeoutTo) });
    }
    const actionIds = new Set<string>();
    for (const slot of ['entryActions', 'updateActions', 'exitActions'] as const) {
      const list = s[slot];
      if (list === undefined) continue;
      if (!Array.isArray(list)) {
        issues.push({ file, field: `${field}.${slot}`, expected: 'array', actual: String(list) });
        continue;
      }
      for (let j = 0; j < list.length; j++) {
        validateAction(list[j], file, `${field}.${slot}[${j}]`, knownAnimations, issues);
        const a = list[j] as unknown;
        if (isRecord(a) && typeof a.id === 'string') {
          if (actionIds.has(a.id)) {
            issues.push({
              file,
              field: `${field}.${slot}[${j}].id`,
              expected: 'unique action id within the state',
              actual: `duplicate '${a.id}'`,
            });
          }
          actionIds.add(a.id);
        }
      }
    }
  }
  if (typeof raw.initialState !== 'string' || raw.initialState.length === 0) {
    issues.push({ file, field: 'initialState', expected: 'non-empty string', actual: String(raw.initialState) });
  } else if (!stateIds.has(raw.initialState)) {
    issues.push({
      file,
      field: 'initialState',
      expected: `one of the declared states: ${[...stateIds].join(', ')}`,
      actual: raw.initialState,
    });
  }
  // timeoutTo targets must be declared states.
  for (let i = 0; i < raw.states.length; i++) {
    const s = raw.states[i] as unknown;
    if (isRecord(s) && typeof s.timeoutTo === 'string' && !stateIds.has(s.timeoutTo)) {
      issues.push({
        file,
        field: `states[${i}].timeoutTo`,
        expected: `one of the declared states: ${[...stateIds].join(', ')}`,
        actual: s.timeoutTo,
      });
    }
  }
  if (!Array.isArray(raw.transitions)) {
    issues.push({ file, field: 'transitions', expected: 'array', actual: String(raw.transitions) });
    return issues;
  }
  for (let i = 0; i < raw.transitions.length; i++) {
    const t = raw.transitions[i] as unknown;
    const field = `transitions[${i}]`;
    if (!isRecord(t)) {
      issues.push({ file, field, expected: 'transition object', actual: String(t) });
      continue;
    }
    checkNoUnknownKeys(t, ['from', 'to', 'condition', 'priority', 'guard', 'allowSelf'], file, field, issues);
    if (typeof t.from !== 'string' || !stateIds.has(t.from)) {
      issues.push({
        file,
        field: `${field}.from`,
        expected: `one of the declared states: ${[...stateIds].join(', ')}`,
        actual: String(t.from),
      });
    }
    if (typeof t.to !== 'string' || !stateIds.has(t.to)) {
      issues.push({
        file,
        field: `${field}.to`,
        expected: `one of the declared states: ${[...stateIds].join(', ')}`,
        actual: String(t.to),
      });
    }
    if (t.from === t.to && t.allowSelf !== true) {
      issues.push({
        file,
        field: `${field}.allowSelf`,
        expected: 'true (self-transitions are rejected unless explicitly enabled)',
        actual: String(t.allowSelf),
      });
    }
    if (t.priority !== undefined && (typeof t.priority !== 'number' || !Number.isFinite(t.priority))) {
      issues.push({ file, field: `${field}.priority`, expected: 'finite number', actual: String(t.priority) });
    }
    if (t.allowSelf !== undefined && typeof t.allowSelf !== 'boolean') {
      issues.push({ file, field: `${field}.allowSelf`, expected: 'boolean', actual: String(t.allowSelf) });
    }
    if (t.condition === undefined) {
      issues.push({ file, field: `${field}.condition`, expected: 'condition object', actual: 'missing' });
    } else {
      validateCondition(t.condition, file, `${field}.condition`, issues);
    }
    if (t.guard !== undefined) validateCondition(t.guard, file, `${field}.guard`, issues);
  }
  return issues;
}
