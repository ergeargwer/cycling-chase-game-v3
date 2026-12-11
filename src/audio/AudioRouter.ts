// AudioRouter — maps game events to AudioManager calls (Phase 5).
// Owns NO synthesis and NO character/encounter ids: it resolves everything
// through data — the character definition's `audioProfile` key, the
// encounter definition's `tags`/`intensity` (looked up in the registry by
// id), and the environment id → ambience table below (unknown environment
// falls back to the default ambience). All subscriptions are stored and
// removed by dispose(); audio never continues after a session stops.
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from './AudioManager';
import type { EncounterDirector, EncounterEvent } from '../encounter/EncounterDirector';
import type { EncounterRegistry } from '../encounter/EncounterRegistry';
import type { CharacterManager, CharacterLifecycleEvent } from '../characters/CharacterManager';

/** Environment id → ambience profile. Environments not listed here use the
 *  default; this is a routing table, not per-environment audio logic. */
export const ENVIRONMENT_AMBIENCE: Readonly<Record<string, string>> = {
  shiba: 'ambience-night',
  bear: 'ambience-night',
  godzilla: 'ambience-night',
  redlady: 'ambience-night',
  jiangshi: 'ambience-night',
  alien: 'ambience-night',
  dumptruck: 'ambience-city',
  foodpanda: 'ambience-city',
  grandma: 'ambience-city',
  ambulance: 'ambience-city',
  firetruck: 'ambience-city',
  bikini: 'ambience-night',
};
export const DEFAULT_AMBIENCE = 'ambience-night';

export function ambienceForEnvironment(environmentId: string): string {
  return ENVIRONMENT_AMBIENCE[environmentId] ?? DEFAULT_AMBIENCE;
}

export interface AudioRouterOptions {
  bus: EventBus;
  audio: AudioManager;
  /** May be null when encounters failed to load (game runs without them). */
  director: EncounterDirector | null;
  encounterRegistry: EncounterRegistry | null;
  /** May be null when characters failed to load. */
  characters: CharacterManager | null;
}

export class AudioRouter {
  private readonly bus: EventBus;
  private readonly audio: AudioManager;
  private readonly director: EncounterDirector | null;
  private readonly encounterRegistry: EncounterRegistry | null;
  private readonly characters: CharacterManager | null;
  private readonly unsubscribes: (() => void)[] = [];
  private disposed = false;

  constructor(options: AudioRouterOptions) {
    this.bus = options.bus;
    this.audio = options.audio;
    this.director = options.director;
    this.encounterRegistry = options.encounterRegistry;
    this.characters = options.characters;

    this.unsubscribes.push(
      this.bus.on('world:session-started', (p) => {
        this.audio.play('session-start');
        this.audio.playAmbience(ambienceForEnvironment(p.environmentId));
      }),
    );
    this.unsubscribes.push(
      this.bus.on('world:session-ended', () => {
        // A session can end while paused: clear the paused flag first or
        // the next session's sounds would be suppressed.
        this.audio.resume();
        this.audio.play('session-end');
        this.audio.stopAll();
      }),
    );
    this.unsubscribes.push(
      this.bus.on('world:environment-changed', (p) => {
        // Crossfade: playAmbience replaces the current loop (fade out old).
        this.audio.playAmbience(ambienceForEnvironment(p.environmentId));
      }),
    );
    this.unsubscribes.push(
      this.bus.on('world:state-changed', (p) => {
        if (p.to === 'PAUSED') this.audio.pause();
        else if (p.from === 'PAUSED' && p.to === 'RUNNING') this.audio.resume();
      }),
    );
    if (this.director) {
      this.unsubscribes.push(this.director.onEvent((e) => this.onDirectorEvent(e)));
    }
    if (this.characters) {
      this.unsubscribes.push(this.characters.onLifecycle((e) => this.onCharacterEvent(e)));
    }
  }

  /** UI feedback sounds, called by Game from existing UI call sites. */
  uiClick(): void {
    this.audio.play('ui-click');
  }

  uiPause(): void {
    this.audio.play('pause');
  }

  uiResume(): void {
    this.audio.play('resume');
  }

  private onDirectorEvent(event: EncounterEvent): void {
    switch (event.type) {
      case 'encounter:warning': {
        const def = this.resolveEncounter(event.encounterId);
        // Siren profile when the definition is a high-intensity warning
        // (tags include 'warning' and peak >= 4); generic warning otherwise.
        if (def && def.tags.includes('warning') && def.intensity.peak >= 4) {
          this.audio.play('siren-warning');
        } else {
          this.audio.play('warning');
        }
        break;
      }
      case 'encounter:started': {
        const def = this.resolveEncounter(event.encounterId);
        this.audio.play('chase-start');
        if (def && def.tags.includes('overtake')) this.audio.play('overtake');
        break;
      }
      case 'encounter:phase': {
        if (event.phase === 'PEAK') this.audio.play('peak');
        else if (event.phase === 'RECOVERY') this.audio.play('recovery');
        break;
      }
      case 'encounter:ended':
      case 'encounter:aborted':
        // Encounter-scoped one-shots are <1 s and self-terminate; ambience
        // keeps playing. Nothing to stop.
        break;
      case 'difficulty:changed':
        break;
    }
  }

  private onCharacterEvent(event: CharacterLifecycleEvent): void {
    if (event.type !== 'spawned') return; // removals are silent (avoids chatter on removeAll)
    // Data-driven: the definition's audioProfile names a profile key;
    // unknown/null falls back to the generic appearance profile.
    const profileId = event.audioProfile && this.audio.hasProfile(event.audioProfile)
      ? event.audioProfile
      : 'character-appear';
    this.audio.play(profileId);
  }

  private resolveEncounter(encounterId: string) {
    try {
      return this.encounterRegistry?.get(encounterId) ?? null;
    } catch {
      return null;
    }
  }

  /** Unsubscribe everything and silence audio. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsub of this.unsubscribes.splice(0)) {
      try {
        unsub();
      } catch {
        // Best effort during teardown.
      }
    }
    this.audio.stopAll();
  }
}
