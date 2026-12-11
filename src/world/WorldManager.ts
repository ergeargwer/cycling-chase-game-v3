// WorldManager — owns the continuous world (Phase 1 core).
// Responsibilities: world state machine, environment selection/switching,
// per-frame world update (parallax + road + rider + camera), pause/resume,
// cleanup. It contains NO hard-coded reference to any chaser character and
// no encounter/difficulty logic (those are later phases).
import * as PIXI from 'pixi.js';
import { EventBus } from '../core/EventBus';
import { GameState, findPlan, speedFromPower } from '../core/GameState';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import { RiderController } from '../characters/RiderController';
import { CameraController } from '../camera/CameraController';
import { EnvironmentManager } from './EnvironmentManager';
import { getEnvironment } from './EnvironmentConfig';
import { SceneManager } from './SceneManager';
import { canTransition, type WorldState } from './WorldState';

export interface WorldManagerOptions {
  app: PIXI.Application;
  bus?: EventBus;
  gameState?: GameState;
  fitness?: FitnessDataAdapter;
  environmentId?: string;
  /** Test seam / injection: defaults to a new EnvironmentManager. */
  environmentManager?: EnvironmentManager;
  /** Test seam / injection: defaults to a new RiderController('ULTRA'). */
  rider?: RiderController;
  /**
   * Phase 4: run before the world itself tears down, in dependency order.
   * Game wires this to stop the encounter director and remove all
   * characters, so a direct world.stop() is as safe as the Game path and
   * no character survives a session. Must be idempotent.
   */
  beforeStop?: () => Promise<void>;
}

export class WorldManager {
  readonly bus: EventBus;
  readonly gameState: GameState;
  readonly fitness: FitnessDataAdapter;
  readonly environmentManager: EnvironmentManager;
  readonly scene: SceneManager;
  readonly rider: RiderController;
  readonly camera: CameraController;

  private state: WorldState = 'IDLE';
  private environmentId: string;
  private elapsed = 0;
  private sessionTickAccumulator = 0;
  private destroyed = false;
  private switching = false;
  /** True only when this manager built its own fitness adapter. */
  private readonly ownsFitness: boolean;
  private readonly beforeStop: (() => Promise<void>) | null;

  constructor(options: WorldManagerOptions) {
    this.bus = options.bus ?? new EventBus();
    this.gameState = options.gameState ?? new GameState();
    this.ownsFitness = !options.fitness;
    this.fitness = options.fitness ?? new FitnessDataAdapter(this.bus);
    this.environmentManager = options.environmentManager ?? new EnvironmentManager();
    this.rider = options.rider ?? new RiderController('ULTRA');
    this.beforeStop = options.beforeStop ?? null;
    this.environmentId = options.environmentId ?? 'shiba';
    this.scene = new SceneManager(options.app, () => this.gameState.workoutProgress);
    this.camera = new CameraController(
      { bgLayer: this.scene.bgLayer, midLayer: this.scene.midLayer, roadLayer: this.scene.roadLayer, gameLayer: this.scene.gameLayer, fxLayer: this.scene.fxLayer },
      this.scene.safeArea,
    );
  }

  get worldState(): WorldState {
    return this.state;
  }

  get currentEnvironmentId(): string {
    return this.environmentId;
  }

  get elapsedSec(): number {
    return this.elapsed;
  }

  private transition(to: WorldState): boolean {
    if (!canTransition(this.state, to)) return false;
    const from = this.state;
    this.state = to;
    this.bus.emit('world:state-changed', { from, to });
    return true;
  }

  /** Enter the world: load the environment, build the scene, create the rider. */
  async start(planId?: string): Promise<boolean> {
    if (this.state !== 'IDLE' && this.state !== 'STOPPED') return false;
    if (!this.transition('INITIALIZING')) return false;
    if (planId) {
      this.gameState.selectPlan(findPlan(planId));
    }
    const switched = await this.environmentManager.switchTo(this.environmentId);
    if (!switched) {
      this.transition('STOPPING');
      this.transition('STOPPED');
      return false;
    }
    await this.scene.setEnvironment(switched.environment, switched.textures);
    this.scene.setRoadPalette(switched.environment.palette.environment);
    const riderOk = await this.rider.create(switched.environment, this.scene.safeArea);
    if (!riderOk) {
      // Phase 4 (D6): a half-built world must not survive a failed start.
      // Tear down what was just built so the next start is clean.
      this.scene.clear();
      await this.environmentManager.dispose();
      this.transition('STOPPING');
      this.transition('STOPPED');
      return false;
    }
    this.scene.gameLayer.addChild(this.rider.actor!.root);
    this.gameState.start();
    this.fitness.resetSession();
    this.fitness.setTargetPower(this.gameState.targetPower);
    this.elapsed = 0;
    this.sessionTickAccumulator = 0;
    this.positionRider();
    this.bus.emit('world:session-started', { planId: this.gameState.plan.id, environmentId: this.environmentId });
    return this.transition('RUNNING');
  }

  pause(): boolean {
    if (this.state !== 'RUNNING') return false;
    this.gameState.isPaused = true;
    return this.transition('PAUSED');
  }

  resume(): boolean {
    if (this.state !== 'PAUSED') return false;
    this.gameState.isPaused = false;
    return this.transition('RUNNING');
  }

  /**
   * Exit the world cleanly. Fitness state and elapsed time are reported,
   * not kept running. Phase 4 (D2): teardown runs in dependency order —
   * encounter/character cleanup first (via beforeStop), then the rider,
   * then the scene's display objects, and only then the environment
   * textures those objects referenced. Unloading textures before the
   * display objects are gone is the wrong order (see the Phase 3 bug).
   */
  async stop(): Promise<boolean> {
    if (this.state === 'IDLE' || this.state === 'STOPPED') return false;
    if (!this.transition('STOPPING')) return false;
    this.gameState.isRunning = false;
    if (this.beforeStop) {
      try {
        await this.beforeStop();
      } catch {
        // Teardown must continue even if the hook fails.
      }
    }
    await this.rider.dispose();
    this.scene.clear();
    await this.environmentManager.dispose();
    this.camera.resetTransforms();
    this.bus.emit('world:session-ended', { elapsedSec: this.elapsed });
    return this.transition('STOPPED');
  }

  /** Switch environment mid-session. Fitness state + elapsed time preserved. */
  async switchEnvironment(environmentId: string): Promise<boolean> {
    if (this.state !== 'RUNNING' && this.state !== 'PAUSED') return false;
    if (environmentId === this.environmentId) return true;
    // Phase 4 (D5): concurrent switches would interleave load/unload
    // sequences against one current-textures slot. Reject the second.
    if (this.switching) return false;
    this.switching = true;
    try {
      const switched = await this.environmentManager.switchTo(environmentId);
      if (!switched) return false;
      this.environmentId = environmentId;
      await this.scene.setEnvironment(switched.environment, switched.textures);
      this.scene.setRoadPalette(switched.environment.palette.environment);
      this.rider.applyEnvironment(switched.environment);
      this.positionRider();
      this.bus.emit('world:environment-changed', { environmentId, displayName: switched.environment.displayName });
      return true;
    } finally {
      this.switching = false;
    }
  }

  /** Set the starting environment before start() (menu selection). */
  setEnvironmentId(environmentId: string): void {
    this.environmentId = getEnvironment(environmentId).id;
  }

  private positionRider(): void {
    const rig = this.rider.actor;
    if (!rig) return;
    rig.root.x = this.scene.riderX();
    rig.root.y = this.scene.groundY();
    rig.root.rotation = 0;
  }

  /** Per-frame update. Called by GameLoop exactly once per frame. */
  update(dt: number): void {
    if (this.destroyed) return;
    if (this.state === 'PAUSED' || this.state === 'STOPPED' || this.state === 'IDLE') {
      // Paused: camera settles, nothing moves. No fitness advance, no parallax.
      this.camera.syncGameplayState({ isRunning: this.gameState.isRunning, isPaused: true, isFinished: this.gameState.isFinished, powerRatio: 1 });
      this.camera.update(dt, 0);
      return;
    }
    if (this.state !== 'RUNNING') return;
    this.elapsed += dt;
    this.fitness.update(dt);
    const snapshot = this.fitness.snapshot();
    // 1-second session tick (segment timing, target power).
    this.sessionTickAccumulator += dt;
    while (this.sessionTickAccumulator >= 1) {
      this.sessionTickAccumulator -= 1;
      this.gameState.tickSecond();
      this.fitness.setTargetPower(this.gameState.targetPower);
    }
    const { roadPxPerSec, speedKmh } = speedFromPower(snapshot.power);
    void speedKmh;
    const roadDeltaPx = roadPxPerSec * dt;
    this.scene.parallaxWorld?.update(dt, roadDeltaPx);
    this.scene.update(roadDeltaPx);
    const powerRatio = snapshot.power / Math.max(1, snapshot.targetPower);
    this.positionRider();
    const tilt = Math.max(-0.12, Math.min(0.12, -this.scene.terrainGradeAtRider() * 0.04));
    if (this.rider.actor) this.rider.actor.root.rotation = tilt;
    this.rider.update({
      dt,
      elapsed: this.elapsed,
      roadSpeedPxPerSec: roadPxPerSec,
      cadenceRpm: snapshot.cadence,
      powerRatio,
      terrainGrade: this.scene.terrainGradeAtRider(),
    });
    this.camera.syncGameplayState({ isRunning: true, isPaused: false, isFinished: this.gameState.isFinished, powerRatio });
    this.camera.update(dt, roadDeltaPx);
  }

  resize(): void {
    this.scene.resize();
    this.camera.resize(this.scene.safeArea);
    this.rider.resize(this.scene.safeArea);
    this.positionRider();
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    if (this.state === 'RUNNING' || this.state === 'PAUSED') await this.stop();
    this.scene.destroy();
    // Phase 4 (D7): destroy the fitness adapter only when this manager
    // owns it. Game normally injects a shared adapter and destroys it
    // itself; destroying shared state from a non-owner would kill fitness
    // for the rest of the app.
    if (this.ownsFitness) this.fitness.destroy();
  }
}
