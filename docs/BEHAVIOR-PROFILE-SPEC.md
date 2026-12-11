# Behavior Profile Spec (Phase 2)

The format for `src/config/characters/behaviors/<id>.json`. JSON Schema:
`src/config/characters/behavior-profile.schema.json` (Draft 2020-12).
Runtime validator: `src/characters/behavior-profile.ts`
(`validateBehaviorProfile`); runtime: `src/characters/BehaviorRuntime.ts`.

## 1. Top level

```json
{
  "id": "shiba",
  "version": 1,
  "initialState": "HIDDEN",
  "states": [ "..." ],
  "transitions": [ "..." ]
}
```

- `id` — must match the owning `CharacterDefinition` id (registry enforces it).
- `version` — integer ≥ 1. Bump when the profile meaningfully changes.
- `initialState` — must be one of the declared states.
- `states` — non-empty array, unique ids.
- `transitions` — array (may be empty only if the profile has a single state).

Unknown top-level properties are rejected.

## 2. States

```json
{
  "id": "CHASE",
  "entryActions": [{ "type": "playAnimation", "params": { "name": "run" } }],
  "updateActions": [{ "id": "chase-move", "type": "move",
    "params": { "speedPxPerSec": 260, "direction": "left", "durationSec": 2.5 } }],
  "exitActions": [],
  "timeoutSec": 10,
  "timeoutTo": "EXITING"
}
```

- `entryActions` — run once when the state is entered (in declaration order).
- `updateActions` — started on entry, advanced every tick until complete or
  until the state exits (then cancelled).
- `exitActions` — run (one-shot, best effort) when leaving the state.
- `timeoutSec` + `timeoutTo` — optional, but must appear together.
  When state time reaches `timeoutSec`, the FSM transitions to `timeoutTo`
  (reason `timeout`, checked before table transitions). `timeoutTo` must be
  a declared state.
- Action `id`s are optional; when present they must be unique **within the
  state** and are referenced by `actionCompleted` conditions.

## 3. Transitions

```json
{
  "from": "HIDDEN",
  "to": "ENTERING",
  "condition": { "type": "event", "params": { "name": "spawn" } },
  "priority": 10,
  "guard": { "type": "timerElapsed", "params": { "seconds": 0.5 } },
  "allowSelf": false
}
```

- `from` / `to` must be declared states.
- `priority` (default 0) — higher wins; ties break by declaration order.
- `guard` (optional) — a second condition that must also hold.
- `allowSelf` (default `false`) — `from === to` is rejected unless `true`.
- Evaluation: at most **one** transition per tick. Transitions are evaluated
  after actions advance in the same tick.

## 4. Conditions (closed set — nothing else is valid)

| Type | Params | Meaning |
|---|---|---|
| `event` | `{ name }` | An external event with this name was sent (`sendEvent`) and not yet consumed. Consumed on match. Pending events are cleared on state change. |
| `timerElapsed` | `{ seconds }` (> 0) | Time in the current state ≥ `seconds` (shared frame delta only). |
| `actionCompleted` | `{ actionId }` | The named action completed in the current state. |
| `distanceReached` | `{ distancePx }` (> 0) | Actor travelled ≥ `distancePx` (Manhattan px) since entering this state. |
| `always` | `{}` | Always true. |

There is no expression language. There is no `eval` / `new Function` /
dynamic import anywhere in the behavior path. A condition type outside this
table fails validation.

## 5. Actions (closed set — nothing else is valid)

| Type | Params | Behaviour |
|---|---|---|
| `setVisibility` | `{ visible: boolean }` | One-shot: show/hide the actor. |
| `setPosition` | `{ x?, y? }` (at least one) | One-shot: move the actor's anchor point (unset axis keeps its value). |
| `move` | `{ speedPxPerSec >= 0, direction: left\|right\|up\|down, durationSec? }` | Moves the actor from its position at action start. With `durationSec` it completes after that long; without it, it runs until the state exits (cancelled by the runtime — position stays where it stopped). |
| `playAnimation` | `{ name, loop? }` | One-shot: plays a rig animation. Creature: `run`, `attack`. Vehicle: `chase`, `aggressive`, `siren`. Unknown names fail validation (registry) and throw at runtime. |
| `wait` | `{ durationSec }` (> 0) | Completes after `durationSec` of state time. Does nothing visible — use it to dwell in a state. |
| `exit` | `{}` | One-shot: requests instance removal via the manager (lifecycle → EXITING → DESTROYED). |

All actions are driven only by the shared frame delta. They are
deterministic (same dt sequence + events → same trace) and cancellable:
when a state exits, unfinished actions are cancelled and never resume.

## 6. Worked example (shiba, abbreviated)

```json
{
  "id": "shiba", "version": 1, "initialState": "HIDDEN",
  "states": [
    { "id": "HIDDEN",
      "entryActions": [{ "type": "setVisibility", "params": { "visible": false } }] },
    { "id": "ENTERING",
      "entryActions": [{ "type": "setVisibility", "params": { "visible": true } },
                       { "type": "playAnimation", "params": { "name": "run" } }],
      "updateActions": [{ "id": "enter-move", "type": "move",
        "params": { "speedPxPerSec": 120, "direction": "left", "durationSec": 1.5 } }] },
    { "id": "EXITING",
      "entryActions": [{ "type": "exit", "params": {} }] }
  ],
  "transitions": [
    { "from": "HIDDEN", "to": "ENTERING",
      "condition": { "type": "event", "params": { "name": "spawn" } }, "priority": 10 },
    { "from": "ENTERING", "to": "EXITING",
      "condition": { "type": "actionCompleted", "params": { "actionId": "enter-move" } } }
  ]
}
```

The manager sends the `spawn` event immediately after spawn; the runtime
enters `ENTERING`, reveals the actor, plays `run`, moves it left for 1.5 s,
then transitions to `EXITING`, whose `exit` action removes the instance.

## 7. Diagnostics

`BehaviorRuntime.diagnostics` (read-only): `characterId`, `currentState`,
`stateElapsedSec`, `activeActionIds`, `lastTransition { from, to, reason }`,
`error` (first recorded error, if any). The dev panel shows state +
elapsed per instance; CDP checks read the same values via
`manager.getDiagnostics(instanceId)`.
