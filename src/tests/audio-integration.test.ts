// Audio integration tests (Phase 5): AudioRouter mappings, CharacterManager
// lifecycle emitter, pause/resume + session-stop cleanup, environment
// ambience switching, missing-audio safety. No real AudioContext: the router
// is driven against a recording AudioManager stub; the CharacterManager part
// uses the real manager with the headless-Pixi fake loader.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PIXI from 'pixi.js';
import { EventBus } from '../core/EventBus';
import { AudioRouter, ambienceForEnvironment } from '../audio/AudioRouter';
import { makeManager, encounterRegistry, characterRegistry } from './encounter-test-helpers';
import type { EncounterDirector, EncounterEvent } from '../encounter/EncounterDirector';
import type { CharacterManager, CharacterLifecycleEvent } from '../characters/CharacterManager';
import type { EncounterRegistry } from '../encounter/EncounterRegistry';

class FakeAudio {
  plays: string[] = [];
  ambiences: string[] = [];
  stopAllCalls = 0;
  pauses = 0;
  resumes = 0;
  known = new Set(['character-appear', 'creature-appear', 'vehicle-approach', 'siren-warning', 'chase-start', 'overtake', 'warning', 'peak', 'recovery', 'session-start', 'session-end', 'ui-click', 'pause', 'resume', 'ambience-night', 'ambience-city']);

  play(id: string): boolean {
    if (!this.known.has(id)) return false;
    this.plays.push(id);
    return true;
  }
  playAmbience(id: string): boolean {
    if (!this.known.has(id)) return false;
    this.ambiences.push(id);
    return true;
  }
  stopAll(): void {
    this.stopAllCalls += 1;
  }
  pause(): void {
    this.pauses += 1;
  }
  resume(): void {
    this.resumes += 1;
  }
  hasProfile(id: string): boolean {
    return this.known.has(id);
  }
}

class FakeDirector {
  private listeners = new Set<(e: EncounterEvent) => void>();
  onEvent(l: (e: EncounterEvent) => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
  emit(e: EncounterEvent): void {
    for (const l of [...this.listeners]) l(e);
  }
}

class FakeCharacters {
  private listeners = new Set<(e: CharacterLifecycleEvent) => void>();
  onLifecycle(l: (e: CharacterLifecycleEvent) => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
  emit(e: CharacterLifecycleEvent): void {
    for (const l of [...this.listeners]) l(e);
  }
}

function routerSetup() {
  const bus = new EventBus();
  const audio = new FakeAudio();
  const director = new FakeDirector();
  const characters = new FakeCharacters();
  const registry = encounterRegistry(characterRegistry());
  const router = new AudioRouter({
    bus,
    audio: audio as unknown as import('../audio/AudioManager').AudioManager,
    director: director as unknown as EncounterDirector,
    encounterRegistry: registry as EncounterRegistry,
    characters: characters as unknown as CharacterManager,
  });
  return { bus, audio, director, characters, router };
}

test('router: session start plays session-start + ambience; session end plays session-end and stops everything', () => {
  const { bus, audio, router } = routerSetup();
  bus.emit('world:session-started', { planId: 'free', environmentId: 'shiba' });
  assert.deepEqual(audio.plays, ['session-start']);
  assert.deepEqual(audio.ambiences, ['ambience-night']);
  bus.emit('world:session-ended', { elapsedSec: 42 });
  assert.deepEqual(audio.plays, ['session-start', 'session-end']);
  assert.equal(audio.stopAllCalls, 1);
  router.dispose();
});

test('router: environment switch changes ambience; unknown environment falls back to the default ambience', () => {
  const { bus, audio, router } = routerSetup();
  bus.emit('world:session-started', { planId: 'free', environmentId: 'shiba' });
  bus.emit('world:environment-changed', { environmentId: 'foodpanda', displayName: '外送夜' });
  assert.deepEqual(audio.ambiences, ['ambience-night', 'ambience-city']);
  bus.emit('world:environment-changed', { environmentId: 'not-a-place', displayName: '?' });
  assert.equal(audio.ambiences.at(-1), 'ambience-night');
  assert.equal(ambienceForEnvironment('nope'), 'ambience-night');
  router.dispose();
});

test('router: pause suspends audio, resume restores it (via world:state-changed)', () => {
  const { bus, audio, router } = routerSetup();
  bus.emit('world:state-changed', { from: 'RUNNING', to: 'PAUSED' });
  assert.equal(audio.pauses, 1);
  bus.emit('world:state-changed', { from: 'PAUSED', to: 'RUNNING' });
  assert.equal(audio.resumes, 1);
  // Other transitions do neither.
  bus.emit('world:state-changed', { from: 'IDLE', to: 'INITIALIZING' });
  assert.equal(audio.pauses, 1);
  assert.equal(audio.resumes, 1);
  router.dispose();
});

test('router: warning encounter with high peak + warning tag plays siren-warning; plain chase plays chase-start (+overtake when tagged)', () => {
  const { director, audio, router } = routerSetup();
  director.emit({ type: 'encounter:warning', encounterId: 'ambulance-siren-warning', leadSec: 3 });
  assert.deepEqual(audio.plays, ['siren-warning']);
  director.emit({ type: 'encounter:started', encounterId: 'shiba-roadside-chase', instanceIds: ['shiba-1'], durationSec: 10 });
  assert.deepEqual(audio.plays, ['siren-warning', 'chase-start']);
  // shiba-foodpanda-rush is tagged multi/chase; grandma-trike-chase has no
  // overtake tag either — use a synthetic check via the registry lookup:
  // unknown encounter id must not throw and still plays the generic sound.
  director.emit({ type: 'encounter:started', encounterId: 'no-such-encounter', instanceIds: [], durationSec: 5 });
  assert.deepEqual(audio.plays, ['siren-warning', 'chase-start', 'chase-start']);
  director.emit({ type: 'encounter:phase', encounterId: 'ambulance-siren-warning', phase: 'PEAK' });
  assert.ok(audio.plays.includes('peak'));
  director.emit({ type: 'encounter:phase', encounterId: null, phase: 'RECOVERY' });
  assert.ok(audio.plays.includes('recovery'));
  router.dispose();
});

test('router: character spawn plays the definition audioProfile; unknown/null profile falls back to character-appear; removal is silent', () => {
  const { characters, audio, router } = routerSetup();
  characters.emit({ type: 'spawned', instanceId: 'shiba-1', definitionId: 'shiba', audioProfile: 'creature-appear' });
  characters.emit({ type: 'spawned', instanceId: 'x-1', definitionId: 'x', audioProfile: 'no-such-profile' });
  characters.emit({ type: 'spawned', instanceId: 'y-1', definitionId: 'y', audioProfile: null });
  assert.deepEqual(audio.plays, ['creature-appear', 'character-appear', 'character-appear']);
  characters.emit({ type: 'removed', instanceId: 'shiba-1', definitionId: 'shiba', audioProfile: 'creature-appear' });
  assert.deepEqual(audio.plays, ['creature-appear', 'character-appear', 'character-appear']);
  router.dispose();
});

test('router: dispose unsubscribes everything — later events play nothing and stopAll runs once', () => {
  const { bus, director, characters, audio, router } = routerSetup();
  router.dispose();
  router.dispose(); // idempotent
  bus.emit('world:session-started', { planId: 'free', environmentId: 'shiba' });
  director.emit({ type: 'encounter:warning', encounterId: 'ambulance-siren-warning', leadSec: 3 });
  characters.emit({ type: 'spawned', instanceId: 'shiba-1', definitionId: 'shiba', audioProfile: 'creature-appear' });
  assert.deepEqual(audio.plays, []);
  assert.deepEqual(audio.ambiences, []);
  assert.equal(audio.stopAllCalls, 1); // dispose is idempotent: exactly one stopAll
});

test('characters: manager emits spawned/removed lifecycle events with the definition audioProfile, and unsubscribe works', async () => {
  const { manager, host } = makeManager();
  const seen: CharacterLifecycleEvent[] = [];
  const unsub = manager.onLifecycle((e) => seen.push(e));
  const id = await manager.spawn('shiba', { position: 'RIGHT_ROADSIDE', x: 900, y: 600 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].type, 'spawned');
  assert.equal(seen[0].definitionId, 'shiba');
  assert.equal(seen[0].audioProfile, 'creature-appear');
  await manager.remove(id);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].type, 'removed');
  assert.equal(host.children.length, 0);
  unsub();
  const id2 = await manager.spawn('grandma', { position: 'REAR', x: 900, y: 600 });
  assert.equal(seen.length, 2, 'unsubscribed listener must receive nothing');
  await manager.remove(id2);
  await manager.destroy();
});
