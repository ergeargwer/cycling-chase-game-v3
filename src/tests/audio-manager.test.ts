// AudioManager tests (Phase 5): profiles, throttling, priority/voice limit,
// ambience lifecycle, pause/resume, mute/volume persistence, silent fallback
// on backend failure, unknown profiles, dispose safety. No real AudioContext:
// a recording fake backend stands in for Web Audio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioManager, NullBackend, type AudioBackend } from '../audio/AudioManager';
import { loadAudioProfiles, validateAudioProfiles, type AudioProfile, type ToneSpec } from '../audio/audio-profiles';
import profilesJson from '../config/audio/audio-profiles.json';

class FakeBackend implements AudioBackend {
  readonly kind = 'fake' as const;
  readonly available = true;
  tones: { tone: ToneSpec; delaySec: number }[] = [];
  loopsStarted: { voiceId: string; tones: ToneSpec[] }[] = [];
  loopsStopped: { voiceId: string; fadeSec: number }[] = [];
  voicesStopped: string[] = [];
  volumes: number[] = [];
  suspends = 0;
  resumes = 0;
  disposes = 0;
  throwOnPlay = false;

  playTone(tone: ToneSpec, delaySec: number): void {
    if (this.throwOnPlay) throw new Error('backend boom');
    this.tones.push({ tone, delaySec });
  }
  startLoop(voiceId: string, tones: ToneSpec[]): void {
    this.loopsStarted.push({ voiceId, tones });
  }
  stopLoop(voiceId: string, fadeSec: number): void {
    this.loopsStopped.push({ voiceId, fadeSec });
  }
  stopVoice(voiceId: string): void {
    this.voicesStopped.push(voiceId);
  }
  setMasterVolume(volume: number): void {
    this.volumes.push(volume);
  }
  suspend(): void {
    this.suspends += 1;
  }
  resume(): void {
    this.resumes += 1;
  }
  dispose(): void {
    this.disposes += 1;
  }
}

function testProfiles(): Map<string, AudioProfile> {
  const mk = (id: string, overrides: Partial<AudioProfile> = {}): AudioProfile => ({
    id,
    category: 'ui',
    priority: 2,
    throttleMs: 100,
    loop: false,
    fadeSec: 0,
    tones: [{ type: 'sine', freqStart: 440, freqEnd: 440, durationSec: 0.1, gain: 0.1, delaySec: 0 }],
    ...overrides,
  });
  return new Map([
    ['ui-click', mk('ui-click', { priority: 1, throttleMs: 120 })],
    ['warning', mk('warning', { category: 'warning', priority: 4, throttleMs: 1400 })],
    ['siren-warning', mk('siren-warning', { category: 'warning', priority: 5, throttleMs: 1400 })],
    ['peak', mk('peak', { category: 'peak', priority: 4, throttleMs: 2000 })],
    ['ambience-night', mk('ambience-night', { category: 'ambience', priority: 1, throttleMs: 0, loop: true, fadeSec: 1.5 })],
    ['ambience-city', mk('ambience-city', { category: 'ambience', priority: 1, throttleMs: 0, loop: true, fadeSec: 1.5 })],
  ]);
}

function manager(opts: { maxVoices?: number } = {}) {
  let now = 1_000_000;
  const backend = new FakeBackend();
  const storage = new Map<string, string>();
  const audio = new AudioManager({
    backend,
    profiles: testProfiles(),
    now: () => now,
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    maxVoices: opts.maxVoices,
  });
  return { audio, backend, storage, advance: (ms: number) => { now += ms; } };
}

test('audio: bundled profile JSON validates clean and every shipped profile is known', () => {
  assert.deepEqual(validateAudioProfiles(profilesJson), []);
  const map = loadAudioProfiles();
  for (const id of ['session-start', 'session-end', 'ui-click', 'pause', 'resume', 'character-appear', 'creature-appear', 'vehicle-approach', 'siren-warning', 'chase-start', 'overtake', 'warning', 'peak', 'recovery', 'ambience-night', 'ambience-city']) {
    assert.ok(map.has(id), `missing profile ${id}`);
  }
  // No profile id may name a character or encounter (generic ids only).
  for (const id of map.keys()) {
    assert.ok(!['shiba', 'grandma', 'foodpanda', 'ambulance'].includes(id), `profile id names a character: ${id}`);
  }
});

test('audio: invalid profile data is rejected by the validator, never silently accepted', () => {
  const issues = validateAudioProfiles({ profiles: [{ id: 'x', category: 'nope', priority: 9, throttleMs: -1, loop: 'yes', fadeSec: -1, tones: [] }] });
  assert.ok(issues.length >= 4, `expected several issues, got ${JSON.stringify(issues)}`);
  assert.deepEqual(validateAudioProfiles({}), [{ profileId: '(root)', message: 'expected { profiles: [...] }' }]);
});

test('audio: play() sounds once, then throttles repeats inside throttleMs', () => {
  const { audio, backend, advance } = manager();
  assert.equal(audio.play('ui-click'), true);
  assert.equal(backend.tones.length, 1);
  assert.equal(audio.play('ui-click'), false); // throttled
  assert.equal(backend.tones.length, 1);
  assert.equal(audio.diagnostics.throttledPlays, 1);
  advance(200);
  assert.equal(audio.play('ui-click'), true);
  assert.equal(backend.tones.length, 2);
  audio.dispose();
});

test('audio: unknown profile id is a recorded no-op, never an exception', () => {
  const { audio, backend } = manager();
  assert.equal(audio.play('no-such-profile'), false);
  assert.equal(audio.playAmbience('no-such-profile'), false);
  assert.equal(backend.tones.length, 0);
  assert.equal(audio.diagnostics.unknownProfilePlays, 2);
  audio.dispose();
});

test('audio: voice limit — a higher-priority voice evicts the lowest; a lower one is refused', () => {
  const { audio, backend, advance } = manager({ maxVoices: 2 });
  // Fill the two voices with low-priority ui-clicks. Throttle would block a
  // second ui-click, so use distinct low-priority profiles via direct play
  // of two different ids — instead fill with warning (p4) then check evict.
  assert.equal(audio.play('warning'), true);
  advance(1500); // past warning throttle; voice record still live (tone 0.1 s + 100 ms ttl at same clock? advance moves clock, prune on next claim)
  assert.equal(audio.play('peak'), true);
  assert.equal(backend.tones.length, 2);
  // Voices pruned by ttl on the next claim (clock advanced past 0.2 s ttl),
  // so this is a fresh claim, not an eviction — assert the cap instead via
  // a no-advance fill: two voices live, third low-priority refused.
  const m2 = manager({ maxVoices: 1 });
  assert.equal(m2.audio.play('warning'), true);
  assert.equal(m2.audio.play('ui-click'), false); // priority 1 < 4: refused
  assert.equal(m2.audio.play('siren-warning'), true); // priority 5 > 4: evicts
  assert.equal(m2.backend.voicesStopped.length, 1);
  m2.audio.dispose();
  audio.dispose();
});

test('audio: ambience starts once, replaces on switch, never duplicates', () => {
  const { audio, backend } = manager();
  assert.equal(audio.playAmbience('ambience-night'), true);
  assert.equal(backend.loopsStarted.length, 1);
  assert.equal(audio.playAmbience('ambience-night'), true); // same: no restart
  assert.equal(backend.loopsStarted.length, 1);
  assert.equal(audio.playAmbience('ambience-city'), true);
  assert.equal(backend.loopsStarted.length, 2);
  assert.equal(backend.loopsStopped.length, 1);
  assert.equal(backend.loopsStopped[0].voiceId, 'ambience:ambience-night');
  assert.equal(audio.diagnostics.currentAmbience, 'ambience-city');
  audio.stopAmbience();
  assert.equal(audio.diagnostics.currentAmbience, null);
  assert.equal(backend.loopsStopped.length, 2);
  audio.dispose();
});

test('audio: stopAll silences ambience and voices; pause/resume suspend and restore', () => {
  const { audio, backend } = manager();
  audio.playAmbience('ambience-night');
  audio.play('warning');
  audio.stopAll();
  assert.equal(audio.diagnostics.currentAmbience, null);
  assert.equal(audio.diagnostics.activeVoices, 0);
  audio.pause();
  assert.equal(backend.suspends, 1);
  assert.equal(audio.play('ui-click'), false); // suppressed while paused
  audio.resume();
  assert.equal(backend.resumes, 1);
  assert.equal(audio.play('ui-click'), true);
  audio.dispose();
});

test('audio: mute suppresses playback and persists; volume clamps and persists', () => {
  const { audio, backend, storage } = manager();
  audio.setMuted(true);
  assert.equal(audio.isMuted, true);
  assert.equal(audio.play('ui-click'), false);
  assert.equal(backend.volumes.at(-1), 0);
  assert.equal(JSON.parse(storage.get('cycling-chase-audio-settings-v1')!).muted, true);
  audio.setMuted(false);
  audio.setMasterVolume(2); // clamps to 1
  assert.equal(audio.diagnostics.masterVolume, 1);
  audio.setMasterVolume(-1); // clamps to 0
  assert.equal(audio.diagnostics.masterVolume, 0);
  audio.dispose();
});

test('audio: backend failure degrades silently — play() returns false, error counted, game unaffected', () => {
  const { audio, backend } = manager();
  backend.throwOnPlay = true;
  assert.equal(audio.play('ui-click'), false);
  assert.equal(audio.diagnostics.errorCount, 1);
  backend.throwOnPlay = false;
  // Manager keeps working after a backend failure.
  assert.equal(audio.play('ui-click'), true);
  audio.dispose();
});

test('audio: NullBackend manager never throws and reports kind null', () => {
  const audio = new AudioManager({ backend: new NullBackend(), profiles: testProfiles(), storage: null });
  assert.equal(audio.backendKind, 'null');
  // Null backend: play() still succeeds (tones are noops) — silence, not an error.
  assert.equal(audio.play('ui-click'), true);
  audio.dispose();
  assert.equal(audio.diagnostics.disposed, true);
});

test('audio: dispose is idempotent and play() after dispose is a no-op', () => {
  const { audio, backend } = manager();
  audio.play('ui-click');
  audio.dispose();
  audio.dispose();
  assert.equal(backend.disposes, 1);
  assert.equal(audio.play('ui-click'), false);
  assert.equal(audio.playAmbience('ambience-night'), false);
});
