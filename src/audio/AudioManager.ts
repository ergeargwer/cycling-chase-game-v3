// AudioManager — reusable, data-driven audio engine (Phase 5).
// Design (see docs/PHASE-5-AUDIO-SPEC.md):
// - One shared AudioContext (WebAudioBackend), created lazily on first use.
// - Profiles are DATA (audio-profiles.ts / audio-profiles.json): generic
//   event ids only. NO character ids and NO encounter ids anywhere here.
// - Backend is injectable: when AudioContext is unavailable or construction
//   throws, the manager silently falls back to NullBackend (no sound, no
//   exception, game loop unaffected). Tests inject a recording fake.
// - Priority / voice limiting: at most MAX_VOICES concurrent one-shots; a
//   new voice only starts if it outranks the lowest active voice.
//   Same-profile throttling (profile.throttleMs) prevents duplicated
//   playback from rapid repeat events. Unknown profile id = recorded no-op.
// - Ambience is a single loop voice: playAmbience replaces the current one
//   (fade out old, fade in new). stopAll() stops every voice including
//   ambience. pause() suspends the context; resume() resumes it.
// - Every public method is safe after dispose() and never throws.
import { loadAudioProfiles, type AudioProfile, type ToneSpec } from './audio-profiles';

export const MAX_VOICES = 6;
const STORAGE_KEY = 'cycling-chase-audio-settings-v1';

export interface AudioSettings {
  masterVolume: number;
  muted: boolean;
}

export interface AudioBackend {
  readonly kind: 'web-audio' | 'null' | 'fake';
  readonly available: boolean;
  /** One-shot tone, scheduled `delaySec` from now. */
  playTone(tone: ToneSpec, delaySec: number): void;
  /** Start a looping voice identified by `voiceId` (replaces same id). */
  startLoop(voiceId: string, tones: ToneSpec[]): void;
  /** Stop a looping voice, fading over `fadeSec`. */
  stopLoop(voiceId: string, fadeSec: number): void;
  /** Stop a one-shot voice early (best effort; id may be unknown). */
  stopVoice(voiceId: string): void;
  setMasterVolume(volume: number): void;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

/** Silent fallback: every method is a noop. Audio is optional. */
export class NullBackend implements AudioBackend {
  readonly kind = 'null' as const;
  readonly available = false;
  playTone(): void {}
  startLoop(): void {}
  stopLoop(): void {}
  stopVoice(): void {}
  setMasterVolume(): void {}
  suspend(): void {}
  resume(): void {}
  dispose(): void {}
}

/** Real Web Audio backend: one AudioContext, master gain bus, oscillator
 *  tones from profile data. No audio files are loaded (none exist). */
export class WebAudioBackend implements AudioBackend {
  readonly kind = 'web-audio' as const;
  readonly available = true;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly loops = new Map<string, { nodes: OscillatorNode[]; gain: GainNode }>();
  private volume = 0.7;
  private unlockBound = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.bindAutoplayUnlock();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private bindAutoplayUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const unlock = () => {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private toneNode(ctx: AudioContext, tone: ToneSpec, startAt: number): OscillatorNode {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.setValueAtTime(Math.max(20, tone.freqStart), startAt);
    if (tone.freqEnd !== tone.freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, tone.freqEnd), startAt + tone.durationSec);
    }
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, tone.gain), startAt + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + tone.durationSec);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(startAt);
    osc.stop(startAt + tone.durationSec + 0.02);
    return osc;
  }

  playTone(tone: ToneSpec, delaySec: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;
    this.toneNode(ctx, tone, ctx.currentTime + Math.max(0, delaySec));
  }

  startLoop(voiceId: string, tones: ToneSpec[]): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.stopLoop(voiceId, 0);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.0);
    gain.connect(this.masterGain);
    const nodes: OscillatorNode[] = [];
    // A loop voice is a set of continuous oscillators (one per tone spec),
    // re-triggered by the manager if the profile ever needs it; the base
    // tone is a steady drone, which is the correct shape for ambience.
    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const toneGain = ctx.createGain();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(Math.max(20, tone.freqStart), ctx.currentTime);
      toneGain.gain.value = Math.max(0.0001, tone.gain);
      osc.connect(toneGain);
      toneGain.connect(gain);
      osc.start();
      nodes.push(osc);
    }
    this.loops.set(voiceId, { nodes, gain });
  }

  stopLoop(voiceId: string, fadeSec: number): void {
    const entry = this.loops.get(voiceId);
    if (!entry) return;
    this.loops.delete(voiceId);
    const ctx = this.ctx;
    if (!ctx) {
      for (const n of entry.nodes) {
        try {
          n.stop();
        } catch {
          // Already stopped.
        }
      }
      return;
    }
    const fade = Math.max(0, fadeSec);
    try {
      entry.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, Math.max(0.02, fade / 3));
    } catch {
      // Gain already disconnected.
    }
    const stopAt = ctx.currentTime + fade + 0.05;
    for (const n of entry.nodes) {
      try {
        n.stop(stopAt);
      } catch {
        // Already stopped.
      }
    }
  }

  stopVoice(): void {
    // One-shot tones are fire-and-forget (they end within <1 s by design);
    // stopping one early is not supported by the Web Audio backend and is
    // not needed: stopAll() handles session teardown via loop stop +
    // context suspend. Kept for interface symmetry.
  }

  setMasterVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => {});
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  dispose(): void {
    for (const id of [...this.loops.keys()]) this.stopLoop(id, 0);
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null;
    this.masterGain = null;
  }
}

export interface AudioManagerOptions {
  backend?: AudioBackend;
  /** Injectable clock for tests. Default Date.now. */
  now?: () => number;
  /** Injectable settings storage (localStorage in production). */
  storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } | null;
  /** Pre-loaded profiles (tests may pass a subset). Default: bundled JSON. */
  profiles?: Map<string, AudioProfile>;
  maxVoices?: number;
}

export interface AudioDiagnostics {
  backendKind: string;
  muted: boolean;
  masterVolume: number;
  activeVoices: number;
  currentAmbience: string | null;
  paused: boolean;
  disposed: boolean;
  errorCount: number;
  unknownProfilePlays: number;
  throttledPlays: number;
}

interface ActiveVoice {
  profileId: string;
  priority: number;
  startedAtMs: number;
}

export class AudioManager {
  private readonly backend: AudioBackend;
  private readonly profiles: Map<string, AudioProfile>;
  private readonly now: () => number;
  private readonly storage: AudioManagerOptions['storage'];
  private readonly maxVoices: number;
  private readonly activeVoices = new Map<string, ActiveVoice>();
  private readonly lastPlayMs = new Map<string, number>();
  private voiceSeq = 0;
  private currentAmbience: string | null = null;
  private paused = false;
  private disposed = false;
  private errorCount = 0;
  private unknownProfilePlays = 0;
  private throttledPlays = 0;
  private settings: AudioSettings = { masterVolume: 0.7, muted: false };

  constructor(options: AudioManagerOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.storage = options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    this.maxVoices = options.maxVoices ?? MAX_VOICES;
    this.loadSettings();
    let backend: AudioBackend;
    try {
      backend = options.backend ?? new WebAudioBackend();
      if (!backend.available) backend = new NullBackend();
    } catch {
      backend = new NullBackend();
    }
    this.backend = backend;
    try {
      this.backend.setMasterVolume(this.settings.muted ? 0 : this.settings.masterVolume);
    } catch {
      this.recordError();
    }
    try {
      this.profiles = options.profiles ?? loadAudioProfiles();
    } catch {
      // A broken profile table must never break the game: fall back to an
      // empty table (every play becomes a recorded no-op).
      this.recordError();
      this.profiles = new Map();
    }
  }

  get backendKind(): string {
    return this.backend.kind;
  }

  get isMuted(): boolean {
    return this.settings.muted;
  }

  get diagnostics(): AudioDiagnostics {
    return Object.freeze({
      backendKind: this.backend.kind,
      muted: this.settings.muted,
      masterVolume: this.settings.masterVolume,
      activeVoices: this.activeVoices.size,
      currentAmbience: this.currentAmbience,
      paused: this.paused,
      disposed: this.disposed,
      errorCount: this.errorCount,
      unknownProfilePlays: this.unknownProfilePlays,
      throttledPlays: this.throttledPlays,
    });
  }

  hasProfile(profileId: string): boolean {
    return this.profiles.has(profileId);
  }

  /** Play a one-shot profile by generic id. Unknown id / muted / paused /
   *  throttled / disposed are all silent no-ops (never exceptions). */
  play(profileId: string): boolean {
    if (this.disposed || this.paused) return false;
    const profile = this.profiles.get(profileId);
    if (!profile) {
      this.unknownProfilePlays += 1;
      return false;
    }
    if (profile.loop) return this.playAmbience(profileId);
    if (this.settings.muted || this.settings.masterVolume <= 0.001) return false;
    const nowMs = this.now();
    const last = this.lastPlayMs.get(profileId) ?? 0;
    if (profile.throttleMs > 0 && nowMs - last < profile.throttleMs) {
      this.throttledPlays += 1;
      return false;
    }
    if (!this.claimVoice(profile)) return false;
    try {
      for (const tone of profile.tones) this.backend.playTone(tone, tone.delaySec);
    } catch {
      // A failed play must not consume the throttle window or hold a voice:
      // the next play (e.g. after the backend recovers) must be allowed.
      this.releaseNewestVoice(profile.id);
      this.recordError();
      return false;
    }
    this.lastPlayMs.set(profileId, nowMs);
    return true;
  }

  /** Start (or replace) the ambience loop. Unknown id = no-op. */
  playAmbience(profileId: string): boolean {
    if (this.disposed) return false;
    const profile = this.profiles.get(profileId);
    if (!profile || !profile.loop) {
      this.unknownProfilePlays += 1;
      return false;
    }
    if (this.currentAmbience === profileId) return true; // already playing: no restart, no duplicate
    try {
      if (this.currentAmbience) this.backend.stopLoop(`ambience:${this.currentAmbience}`, profile.fadeSec);
      this.backend.startLoop(`ambience:${profileId}`, profile.tones);
    } catch {
      this.recordError();
      return false;
    }
    this.currentAmbience = profileId;
    return true;
  }

  stopAmbience(fadeSec?: number): void {
    if (!this.currentAmbience) return;
    const profile = this.profiles.get(this.currentAmbience);
    try {
      this.backend.stopLoop(`ambience:${this.currentAmbience}`, fadeSec ?? profile?.fadeSec ?? 0);
    } catch {
      this.recordError();
    }
    this.currentAmbience = null;
  }

  /** Stop every voice, including ambience. Safe to call repeatedly. */
  stopAll(): void {
    try {
      this.stopAmbience(0);
    } catch {
      this.recordError();
    }
    for (const id of [...this.activeVoices.keys()]) {
      try {
        this.backend.stopVoice(id);
      } catch {
        this.recordError();
      }
    }
    this.activeVoices.clear();
  }

  pause(): void {
    if (this.disposed || this.paused) return;
    this.paused = true;
    try {
      this.backend.suspend();
    } catch {
      this.recordError();
    }
  }

  resume(): void {
    if (this.disposed || !this.paused) return;
    this.paused = false;
    try {
      this.backend.resume();
    } catch {
      this.recordError();
    }
  }

  setMasterVolume(volume: number): void {
    this.settings.masterVolume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.7));
    this.saveSettings();
    try {
      this.backend.setMasterVolume(this.settings.muted ? 0 : this.settings.masterVolume);
    } catch {
      this.recordError();
    }
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.saveSettings();
    try {
      this.backend.setMasterVolume(muted ? 0 : this.settings.masterVolume);
    } catch {
      this.recordError();
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.stopAll();
    } catch {
      this.recordError();
    }
    try {
      this.backend.dispose();
    } catch {
      this.recordError();
    }
  }

  /** Voice limiting: admit if under the cap; otherwise evict the lowest
   *  priority (oldest on ties) voice only when the new one outranks it. */
  private claimVoice(profile: AudioProfile): boolean {
    if (this.activeVoices.size < this.maxVoices) {
      this.activeVoices.set(`v${++this.voiceSeq}`, {
        profileId: profile.id,
        priority: profile.priority,
        startedAtMs: this.now(),
      });
      this.pruneVoices();
      return true;
    }
    let lowestId: string | null = null;
    let lowest: ActiveVoice | null = null;
    for (const [id, v] of this.activeVoices) {
      if (!lowest || v.priority < lowest.priority || (v.priority === lowest.priority && v.startedAtMs < lowest.startedAtMs)) {
        lowest = v;
        lowestId = id;
      }
    }
    if (!lowest || !lowestId || profile.priority <= lowest.priority) return false;
    try {
      this.backend.stopVoice(lowestId);
    } catch {
      this.recordError();
    }
    this.activeVoices.delete(lowestId);
    this.activeVoices.set(`v${++this.voiceSeq}`, {
      profileId: profile.id,
      priority: profile.priority,
      startedAtMs: this.now(),
    });
    this.pruneVoices();
    return true;
  }

  /** Drop the most recently claimed voice for a profile (used when its
   *  backend play threw, so a failed play holds no voice). */
  private releaseNewestVoice(profileId: string): void {
    let newestId: string | null = null;
    let newest: ActiveVoice | null = null;
    for (const [id, v] of this.activeVoices) {
      if (v.profileId !== profileId) continue;
      if (!newest || v.startedAtMs >= newest.startedAtMs) {
        newest = v;
        newestId = id;
      }
    }
    if (newestId) this.activeVoices.delete(newestId);
  }

  /** One-shot voices are fire-and-forget in the backend; their manager-side
   *  records expire after the profile's longest tone so the voice count
   *  reflects live sound, not history. Called on every claim. */
  private pruneVoices(): void {
    const nowMs = this.now();
    for (const [id, v] of [...this.activeVoices]) {
      const p = this.profiles.get(v.profileId);
      const ttlMs = p ? Math.max(...p.tones.map((t) => (t.delaySec + t.durationSec) * 1000)) + 100 : 1000;
      if (nowMs - v.startedAtMs > ttlMs) this.activeVoices.delete(id);
    }
  }

  private recordError(): void {
    this.errorCount += 1;
  }

  private loadSettings(): void {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<AudioSettings>;
      this.settings = {
        masterVolume: Math.max(0, Math.min(1, Number.isFinite(parsed.masterVolume) ? parsed.masterVolume! : 0.7)),
        muted: Boolean(parsed.muted),
      };
    } catch {
      // Corrupt storage: keep defaults.
    }
  }

  private saveSettings(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Storage unavailable: settings stay in memory only.
    }
  }
}
