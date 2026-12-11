// EventBus — tiny typed pub/sub. Pure, no Pixi dependency.
// Phase 1 events only. Encounter/difficulty events are NOT defined here;
// later phases add their own event names to this map (extension point).
export type GameEventMap = {
  'world:state-changed': { from: string; to: string };
  'world:environment-changed': { environmentId: string; displayName: string };
  'world:session-started': { planId: string; environmentId: string };
  'world:session-ended': { elapsedSec: number };
  'fitness:source-changed': { source: string; stale: boolean };
  'fitness:stale': { lastUpdateAgeMs: number };
};

export type GameEventName = keyof GameEventMap;

export class EventBus {
  private listeners = new Map<GameEventName, Set<(payload: never) => void>>();

  on<K extends GameEventName>(event: K, handler: (payload: GameEventMap[K]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const fn = handler as (payload: never) => void;
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  emit<K extends GameEventName>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) fn(payload as never);
  }

  listenerCount(event: GameEventName): number {
    return this.listeners.get(event)?.size ?? 0;
  }

  clear(): void {
    this.listeners.clear();
  }
}
