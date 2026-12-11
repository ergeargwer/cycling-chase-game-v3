// WorldState — the Phase 1 world lifecycle. Explicit transitions only;
// anything not in WORLD_TRANSITIONS is rejected (returns false, no change).
export type WorldState =
  | 'IDLE'
  | 'INITIALIZING'
  | 'RUNNING'
  | 'PAUSED'
  | 'STOPPING'
  | 'STOPPED';

export const WORLD_TRANSITIONS: Readonly<Record<WorldState, readonly WorldState[]>> = {
  IDLE: ['INITIALIZING'],
  INITIALIZING: ['RUNNING', 'STOPPING'],
  RUNNING: ['PAUSED', 'STOPPING'],
  PAUSED: ['RUNNING', 'STOPPING'],
  STOPPING: ['STOPPED', 'IDLE'],
  STOPPED: ['IDLE', 'INITIALIZING'],
};

export function canTransition(from: WorldState, to: WorldState): boolean {
  return (WORLD_TRANSITIONS[from] as readonly WorldState[]).includes(to);
}
