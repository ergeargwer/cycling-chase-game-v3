// EncounterDirector — orchestrator for the Phase 3 encounter system.
// Owns the suspense state machine CALM → ANTICIPATION → ENCOUNTER → CHASE →
// PEAK → RECOVERY, the AdaptiveDifficulty level, and the EncounterScheduler.
// It contains NO character ids and NO encounter ids: every encounter comes
// from the validated EncounterRegistry. All time comes from the dt passed to
// update(); there are no timers, no DOM access, and no trainer writes — the
// director only reads fitness snapshots through the injected provider.
import { AdaptiveDifficulty } from './AdaptiveDifficulty';
import { hasPeakPhase, warningLeadSec, warningRequired, capsForLevel } from './ThreatManager';
import { EncounterScheduler } from './EncounterScheduler';
import { InteractionCoordinator } from './InteractionCoordinator';
import type { CharacterManager } from '../characters/CharacterManager';
import type { CharacterRegistry } from '../characters/CharacterRegistry';
import type { SpawnPosition } from '../characters/CharacterDefinition';
import type {
  DifficultyLevel,
  EncounterDefinition,
  EncounterOutcome,
  SchedulingPhase,
} from './EncounterDefinition';
import type { EncounterRegistry } from './EncounterRegistry';
import type { FitnessSnapshot } from '../fitness/FitnessState';
import { SeededRng } from './rng';

export type DirectorPhase = 'CALM' | 'ANTICIPATION' | 'ENCOUNTER' | 'CHASE' | 'PEAK' | 'RECOVERY';

export type EncounterEvent =
  | { type: 'encounter:warning'; encounterId: string; leadSec: number }
  | { type: 'encounter:started'; encounterId: string; instanceIds: readonly string[]; durationSec: number }
  | { type: 'encounter:phase'; encounterId: string | null; phase: DirectorPhase }
  | { type: 'encounter:ended'; encounterId: string; outcome: EncounterOutcome; durationSec: number }
  | { type: 'encounter:aborted'; encounterId: string; reason: string }
  | { type: 'difficulty:changed'; level: DifficultyLevel; reason: string };

export interface EncounterDiagnostics {
  readonly phase: DirectorPhase;
  readonly difficultyLevel: DifficultyLevel;
  readonly isDegraded: boolean;
  readonly activeEncounterId: string | null;
  readonly activeEncounterName: string | null;
  readonly activeInstanceIds: readonly string[];
  readonly encounterElapsedSec: number;
  readonly encounterDurationSec: number;
  readonly timeToNextSec: number;
  readonly cooldownRemainingSec: number;
  readonly sessionSec: number;
  readonly lastEncounterId: string | null;
  readonly lastOutcome: EncounterOutcome | null;
  readonly lastError: string | null;
}

export interface EncounterDirectorOptions {
  registry: EncounterRegistry;
  characterRegistry: CharacterRegistry;
  characters: CharacterManager;
  getFitnessSnapshot: () => FitnessSnapshot;
  getEnvironmentId: () => string;
  resolvePosition: (position: SpawnPosition) => { x: number; y: number; maxRightX?: number };
  seed?: number;
  initialDelaySec?: number;
  onEvent?: (event: EncounterEvent) => void;
}

const ACTIVE_PHASES: readonly DirectorPhase[] = ['ANTICIPATION', 'ENCOUNTER', 'CHASE', 'PEAK'];
const ABORT_RECOVERY_SEC = 10; // short cooldown after an environment abort
const RECOVERY_ENCOUNTER_DELAY_SEC = 2; // calm beat before a recovery encounter
const RECOVERY_ENCOUNTER_CHANCE = 0.6; // not every recovery has a calm encounter

export class EncounterDirector {
  private readonly registry: EncounterRegistry;
  private readonly characterRegistry: CharacterRegistry;
  private readonly characters: CharacterManager;
  private readonly getFitnessSnapshot: () => FitnessSnapshot;
  private readonly getEnvironmentId: () => string;
  private readonly resolvePosition: (position: SpawnPosition) => { x: number; y: number; maxRightX?: number };
  private readonly difficulty = new AdaptiveDifficulty();
  private readonly scheduler: EncounterScheduler;
  private readonly rng: SeededRng;
  private readonly listeners = new Set<(event: EncounterEvent) => void>();

  private started = false;
  private destroyed = false;
  private phase: DirectorPhase = 'CALM';
  private phaseElapsedSec = 0;
  private encounterElapsedSec = 0;
  private sessionSec = 0;
  private currentDef: EncounterDefinition | null = null;
  private pendingDef: EncounterDefinition | null = null;
  private currentDurationSec = 0;
  private warningLead = 0;
  private coordinator: InteractionCoordinator | null = null;
  private startedEmitted = false;
  private inRecoveryEncounter = false;
  private savedRecoveryRemainingSec = 0;
  private recoveryRemainingSec = 0;
  private recoveryEncounterUsed = false;
  private recoveryPendingDef: EncounterDefinition | null = null;
  private recoveryPendingDelaySec = 0;
  private lastEncounterId: string | null = null;
  private lastOutcome: EncounterOutcome | null = null;
  private lastError: string | null = null;

  constructor(options: EncounterDirectorOptions) {
    this.registry = options.registry;
    this.characterRegistry = options.characterRegistry;
    this.characters = options.characters;
    this.getFitnessSnapshot = options.getFitnessSnapshot;
    this.getEnvironmentId = options.getEnvironmentId;
    this.resolvePosition = options.resolvePosition;
    const seed = options.seed ?? ((Date.now() ^ 0x9e3779b9) >>> 0);
    this.scheduler = new EncounterScheduler(this.registry, seed, options.initialDelaySec ?? 8);
    this.rng = new SeededRng((seed ^ 0x9e3779b9) >>> 0);
    if (options.onEvent) this.listeners.add(options.onEvent);
  }

  get currentPhase(): DirectorPhase {
    return this.phase;
  }

  get difficultyLevel(): DifficultyLevel {
    return this.difficulty.currentLevel;
  }

  get activeEncounterId(): string | null {
    return this.currentDef?.id ?? null;
  }

  get lastErrorMessage(): string | null {
    return this.lastError;
  }

  get diagnostics(): EncounterDiagnostics {
    return Object.freeze({
      phase: this.phase,
      difficultyLevel: this.difficulty.currentLevel,
      isDegraded: this.difficulty.isDegraded,
      activeEncounterId: this.currentDef?.id ?? null,
      activeEncounterName: this.currentDef?.name ?? null,
      activeInstanceIds: Object.freeze(this.coordinator?.activeInstanceIds ?? []),
      encounterElapsedSec: this.encounterElapsedSec,
      encounterDurationSec: this.currentDurationSec,
      timeToNextSec: this.scheduler.timeToNext,
      cooldownRemainingSec: this.phase === 'RECOVERY' ? Math.max(0, this.recoveryRemainingSec) : 0,
      sessionSec: this.sessionSec,
      lastEncounterId: this.lastEncounterId,
      lastOutcome: this.lastOutcome,
      lastError: this.lastError,
    });
  }

  /** One-line HUD text (empty when stopped). */
  statusText(): string {
    if (!this.started) return '';
    const level = `D${this.difficulty.currentLevel}`;
    switch (this.phase) {
      case 'CALM':
        return `待機 · 難度 ${level}`;
      case 'ANTICIPATION':
        return `警告：${this.pendingDef?.name ?? '遭遇'}即將出現`;
      case 'ENCOUNTER':
      case 'CHASE':
      case 'PEAK':
        return `遭遇：${this.currentDef?.name ?? ''} · ${this.phase}`;
      case 'RECOVERY':
        return `恢復中 · 難度 ${level}`;
    }
  }

  onEvent(listener: (event: EncounterEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Test/dev hook: place the difficulty level directly. */
  debugSetDifficulty(level: DifficultyLevel): void {
    this.difficulty.debugSetLevel(level);
  }

  /**
   * (Re)start a session: phase CALM, timers reset, difficulty back to D2.
   * Phase 4: a live coordinator from a previous session is ended first —
   * dropping it (the old code set `coordinator = null` without ending it)
   * orphaned its spawned characters into the new session. The end is
   * fire-and-forget here because start() is synchronous; the coordinator's
   * own late-spawn guard removes any spawn that resolves after the end.
   * Last-encounter fields are also reset so diagnostics never report the
   * previous session's encounter after a restart.
   */
  start(): void {
    if (this.destroyed) return;
    if (this.coordinator) {
      const previous = this.coordinator;
      this.coordinator = null;
      void previous.end('stopped');
    }
    this.started = true;
    this.difficulty.reset();
    this.scheduler.reset(8);
    this.currentDef = null;
    this.pendingDef = null;
    this.recoveryPendingDef = null;
    this.inRecoveryEncounter = false;
    this.savedRecoveryRemainingSec = 0;
    this.recoveryEncounterUsed = false;
    this.recoveryPendingDelaySec = 0;
    this.phaseElapsedSec = 0;
    this.sessionSec = 0;
    this.encounterElapsedSec = 0;
    this.currentDurationSec = 0;
    this.recoveryRemainingSec = 0;
    this.lastEncounterId = null;
    this.lastOutcome = null;
    this.lastError = null;
    this.startedEmitted = false;
    this.setPhase('CALM');
  }

  /** Per-frame update. No-op when stopped/destroyed or on invalid dt. */
  update(dtSec: number): void {
    if (!this.started || this.destroyed) return;
    if (!(dtSec >= 0) || !Number.isFinite(dtSec)) {
      this.lastError = `invalid delta time: ${String(dtSec)}`;
      return;
    }
    this.sessionSec += dtSec;
    this.phaseElapsedSec += dtSec;
    this.scheduler.advance(dtSec);
    const levelBefore = this.difficulty.currentLevel;
    const snapshot = this.getFitnessSnapshot();
    this.difficulty.sample(snapshot, dtSec);
    if (this.difficulty.currentLevel !== levelBefore) {
      this.emit({
        type: 'difficulty:changed',
        level: this.difficulty.currentLevel,
        reason: this.difficulty.isDegraded ? 'degraded-data-fallback' : 'fitness-trend',
      });
    }
    switch (this.phase) {
      case 'CALM': {
        const picked = this.scheduler.tick(dtSec, this.tickInput('CALM'));
        if (picked) this.beginEncounter(picked, false);
        break;
      }
      case 'ANTICIPATION': {
        if (this.phaseElapsedSec >= this.warningLead) this.startSpawning();
        break;
      }
      case 'ENCOUNTER':
      case 'CHASE':
      case 'PEAK': {
        this.encounterElapsedSec += dtSec;
        const coordinator = this.coordinator;
        if (!coordinator || !this.currentDef) {
          this.endEncounter('failed');
          break;
        }
        const tick = coordinator.update(this.encounterElapsedSec);
        if (tick.status === 'ended') {
          this.endEncounter(tick.outcome ?? 'completed');
          break;
        }
        if (this.encounterElapsedSec >= this.currentDurationSec) {
          this.endEncounter('completed');
          break;
        }
        if (this.phase === 'ENCOUNTER' && coordinator.allSpawnsAttempted) this.setPhase('CHASE');
        else if (
          this.phase === 'CHASE' &&
          hasPeakPhase(this.currentDef) &&
          this.encounterElapsedSec >= this.currentDurationSec * 0.7
        ) {
          this.setPhase('PEAK');
        }
        break;
      }
      case 'RECOVERY': {
        this.recoveryRemainingSec -= dtSec;
        if (this.recoveryPendingDef) {
          this.recoveryPendingDelaySec -= dtSec;
          if (this.recoveryPendingDelaySec <= 0) {
            const def = this.recoveryPendingDef;
            this.recoveryPendingDef = null;
            this.beginEncounter(def, true);
            break;
          }
        }
        if (this.recoveryRemainingSec <= 0) this.setPhase('CALM');
        break;
      }
    }
  }

  /**
   * Environment changed (called by Game after a successful switch).
   * Incompatible pending/active encounters are cancelled/aborted; compatible
   * ones continue untouched; CALM/RECOVERY timers are preserved.
   */
  notifyEnvironmentChanged(environmentId: string): void {
    if (!this.started || this.destroyed) return;
    if (this.phase === 'ANTICIPATION' && this.pendingDef && !this.pendingDef.environments.includes(environmentId)) {
      const def = this.pendingDef;
      this.pendingDef = null;
      this.emit({ type: 'encounter:aborted', encounterId: def.id, reason: 'environment-changed' });
      this.setPhase('CALM');
      return;
    }
    if (ACTIVE_PHASES.includes(this.phase) && this.currentDef && !this.currentDef.environments.includes(environmentId)) {
      const def = this.currentDef;
      this.emit({ type: 'encounter:aborted', encounterId: def.id, reason: 'environment-changed' });
      this.endEncounter('aborted-environment');
    }
  }

  /**
   * Manually request an encounter (dev panel / CDP verification / future UI).
   * Without `force`, every eligibility rule applies (environment, difficulty,
   * phase, cooldowns, caps). With `force`, the scheduling timer, cooldowns
   * and difficulty gates are bypassed — but environment compatibility and the
   * max-active-characters cap are still enforced, and an active encounter
   * still blocks the request. Returns false when the request is refused.
   */
  requestEncounter(encounterId: string, opts?: { force?: boolean }): boolean {
    if (!this.started || this.destroyed) return false;
    if (this.phase !== 'CALM' && this.phase !== 'RECOVERY') return false;
    let def: EncounterDefinition;
    try {
      def = this.registry.get(encounterId);
    } catch {
      return false;
    }
    const environmentId = this.getEnvironmentId();
    if (!def.environments.includes(environmentId)) return false;
    const caps = capsForLevel(this.difficulty.currentLevel);
    if (def.characters.length > caps.maxActiveCharacters) return false;
    if (!opts?.force) {
      const eligible = this.scheduler.eligible(this.tickInput(this.phase === 'RECOVERY' ? 'RECOVERY' : 'CALM'));
      if (!eligible.some((d) => d.id === encounterId)) return false;
    }
    this.beginEncounter(def, this.phase === 'RECOVERY');
    return true;
  }

  /** End the current encounter now (manual stop). */
  async stopCurrentEncounter(): Promise<void> {
    if (!this.coordinator && !this.currentDef && !this.pendingDef) return;
    const def = this.currentDef ?? this.pendingDef;
    this.pendingDef = null;
    if (this.coordinator) {
      await this.coordinator.end('stopped');
      this.coordinator = null;
    }
    if (def) {
      this.lastEncounterId = def.id;
      this.lastOutcome = 'stopped';
      this.difficulty.recordEncounterOutcome(def.id, 'stopped');
    }
    this.currentDef = null;
    this.setPhase('CALM');
  }

  /** End any encounter and remove owned instances. Idempotent. Phase 4:
   *  a stopped director leaves clean bookkeeping (phase/session/recovery
   *  timers reset) so a later start() is a fresh session even if stop()
   *  is the last call before it. */
  async stop(): Promise<void> {
    if (!this.started && !this.coordinator) return;
    this.started = false;
    this.pendingDef = null;
    this.recoveryPendingDef = null;
    if (this.coordinator) {
      await this.coordinator.end('stopped');
      this.coordinator = null;
    }
    this.currentDef = null;
    this.phase = 'CALM';
    this.phaseElapsedSec = 0;
    this.sessionSec = 0;
    this.encounterElapsedSec = 0;
    this.currentDurationSec = 0;
    this.recoveryRemainingSec = 0;
    this.savedRecoveryRemainingSec = 0;
    this.recoveryPendingDelaySec = 0;
    this.inRecoveryEncounter = false;
    this.recoveryEncounterUsed = false;
    this.startedEmitted = false;
    this.warningLead = 0;
    this.phaseElapsedSec = 0;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    await this.stop();
    this.destroyed = true;
    this.listeners.clear();
  }

  private tickInput(phase: SchedulingPhase) {
    return {
      environmentId: this.getEnvironmentId(),
      level: this.difficulty.currentLevel,
      phase,
      sessionSec: this.sessionSec,
      characterCooldownSec: (characterId: string): number => {
        try {
          return this.characterRegistry.get(characterId).definition.spawnRules.cooldown;
        } catch {
          return 0;
        }
      },
    };
  }

  private setPhase(phase: DirectorPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.phaseElapsedSec = 0;
    this.emit({ type: 'encounter:phase', encounterId: this.currentDef?.id ?? this.pendingDef?.id ?? null, phase });
  }

  private beginEncounter(def: EncounterDefinition, fromRecovery: boolean): void {
    this.currentDef = def;
    this.pendingDef = null;
    this.recoveryPendingDef = null; // a manual/auto pick supersedes any pending recovery beat
    this.currentDurationSec = this.rng.range(def.duration.minSec, def.duration.maxSec);
    this.encounterElapsedSec = 0;
    this.startedEmitted = false;
    this.inRecoveryEncounter = fromRecovery;
    if (fromRecovery) this.savedRecoveryRemainingSec = this.recoveryRemainingSec;
    this.scheduler.recordEncounterStarted(def);
    if (warningRequired(def)) {
      this.pendingDef = def;
      this.warningLead = warningLeadSec(def);
      this.emit({ type: 'encounter:warning', encounterId: def.id, leadSec: this.warningLead });
      this.setPhase('ANTICIPATION');
    } else {
      this.startSpawning();
    }
  }

  private startSpawning(): void {
    const def = this.currentDef;
    if (!def) return;
    this.pendingDef = null;
    this.coordinator = new InteractionCoordinator(def, {
      characters: this.characters,
      getEnvironmentId: this.getEnvironmentId,
      resolvePosition: this.resolvePosition,
      onFirstSpawn: (instanceId) => {
        if (this.startedEmitted || !this.currentDef) return;
        this.startedEmitted = true;
        this.emit({
          type: 'encounter:started',
          encounterId: this.currentDef.id,
          instanceIds: this.coordinator?.activeInstanceIds ?? [instanceId],
          durationSec: this.currentDurationSec,
        });
      },
      onSpawnError: (_characterId, error) => {
        this.lastError = error;
      },
    });
    this.encounterElapsedSec = 0;
    this.setPhase('ENCOUNTER');
  }

  private endEncounter(outcome: EncounterOutcome): void {
    const def = this.currentDef;
    const coordinator = this.coordinator;
    this.coordinator = null;
    this.currentDef = null;
    this.pendingDef = null;
    const durationSec = this.currentDurationSec;
    this.currentDurationSec = 0;
    if (coordinator) void coordinator.end(outcome);
    if (def) {
      this.lastEncounterId = def.id;
      this.lastOutcome = outcome;
      this.difficulty.recordEncounterOutcome(def.id, outcome);
      this.emit({ type: 'encounter:ended', encounterId: def.id, outcome, durationSec });
    }
    if (this.inRecoveryEncounter) {
      // A recovery encounter ends back into the recovery it interrupted.
      this.inRecoveryEncounter = false;
      this.recoveryRemainingSec = Math.max(5, this.savedRecoveryRemainingSec);
      this.setPhase('RECOVERY');
      return;
    }
    this.recoveryRemainingSec =
      outcome === 'aborted-environment' ? ABORT_RECOVERY_SEC : (def?.cooldownSec ?? ABORT_RECOVERY_SEC);
    this.recoveryEncounterUsed = false;
    this.recoveryPendingDef = null;
    this.setPhase('RECOVERY');
    // A recovery encounter may run once, in the first half of the window,
    // and only after a completed / early-exit major encounter.
    if ((outcome === 'completed' || outcome === 'early-exit') && def) {
      const recovery = this.scheduler.eligible(this.tickInput('RECOVERY'));
      if (recovery.length > 0 && this.rng.next() < RECOVERY_ENCOUNTER_CHANCE) {
        this.recoveryPendingDef = this.pickWeighted(recovery);
        this.recoveryPendingDelaySec = RECOVERY_ENCOUNTER_DELAY_SEC;
        this.recoveryEncounterUsed = true;
      }
    }
  }

  private pickWeighted(defs: readonly EncounterDefinition[]): EncounterDefinition {
    return this.rng.pickWeighted(defs.map((d) => ({ value: d, weight: d.weight })));
  }

  private emit(event: EncounterEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A listener failure must never break the director update loop.
      }
    }
  }
}
