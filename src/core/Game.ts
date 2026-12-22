// Game — app lifecycle: Pixi bootstrap, the single GameLoop, screen flow
// (menu → world), keyboard shortcuts, resize handling, clean shutdown.
// No top-level await in the renderer entry (see src/renderer/index.ts).
// Exactly one GameLoop handler is registered for world updates; pause/resume
// never creates a second loop or duplicate listeners.
import * as PIXI from 'pixi.js';
import { EventBus } from './EventBus';
import { GameLoop } from './GameLoop';
import { GameState, formatTime } from './GameState';
import { FitnessDataAdapter } from '../fitness/FitnessDataAdapter';
import type { BleBridgeAPI } from '../fitness/BleBridge';
import { WorldManager } from '../world/WorldManager';
import { RIDER_REFERENCE_DISPLAY_HEIGHT } from '../world/SafePlayArea';
import { ENVIRONMENTS, getEnvironment } from '../world/EnvironmentConfig';
import { HUDManager } from '../ui/HUDManager';
import { WorldStatusUI } from '../ui/WorldStatusUI';
import { CharacterManager } from '../characters/CharacterManager';
import type { CharacterRegistry } from '../characters/CharacterRegistry';
import type { SpawnPosition } from '../characters/CharacterDefinition';
import { loadCharacterRegistry } from '../characters/character-config-loader';
import { CharacterDevPanel } from '../ui/CharacterDevPanel';
// TEST-ONLY character menu (2026-12-22): removable — see TestCharacterMenu.ts.
import { installTestCharacterMenu } from '../ui/TestCharacterMenu';
import { EncounterDirector } from '../encounter/EncounterDirector';
import { loadEncounterRegistry } from '../encounter/encounter-config-loader';
import type { EncounterRegistry } from '../encounter/EncounterRegistry';
import { AudioManager } from '../audio/AudioManager';
import { AudioRouter } from '../audio/AudioRouter';
import { PerformanceMonitor, type PerformanceSnapshot } from './PerformanceMonitor';

/**
 * Phase 5.1: boot-time options for the BLE runtime selection. The renderer
 * entry resolves the transport (Electron / Web Bluetooth / unsupported) and
 * passes it in; without options the game keeps the legacy behaviour
 * (Electron preload bridge if present, otherwise simulation).
 */
export interface GameOptions {
  /** Bridge wrapping the selected BleAdapter (Electron / Web Bluetooth). */
  fitnessBridge?: BleBridgeAPI;
  /** True when this runtime cannot do BLE at all — the menu shows a
   *  compatibility message instead of silently running in simulation. */
  bleUnsupported?: boolean;
}

export class Game {
  private readonly app = new PIXI.Application();
  private readonly bus = new EventBus();
  private readonly loop = new GameLoop();
  private readonly gameState = new GameState();
  private readonly fitness: FitnessDataAdapter;
  private world: WorldManager | null = null;
  private hud: HUDManager | null = null;
  private statusUI: WorldStatusUI | null = null;
  private screen: 'menu' | 'world' = 'menu';
  private removeLoopHandler: (() => void) | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private initialized = false;
  // Phase 5.1: BLE runtime selection (from GameOptions). bleConnecting is
  // true only while a scan/connect is in flight, so the HUD can show
  // 'connecting' instead of the pre-scan state.
  private readonly bleUnsupported: boolean;
  private bleConnecting = false;
  // Phase 4 (D5): re-entrancy guards for the async session transitions.
  private enteringWorld = false;
  private exitingToMenu = false;
  // Phase 4 (Step 6, minimal): per-session encounter event log + last
  // session summary. Reset on every start; the menu shows a one-line
  // summary after exit. No other gameplay features are added here.
  private sessionEvents: { type: string; encounterId: string | null; atSec: number }[] = [];
  private lastSessionSummary = '';
  private directorUnsubscribe: (() => void) | null = null;
  // Phase 2 character framework: generic wiring only — no character ids or
  // character-specific branches anywhere in this file. The manager is driven
  // entirely by the validated CharacterRegistry.
  private characterManager: CharacterManager | null = null;
  private characterDevPanel: CharacterDevPanel | null = null;
  // TEST-ONLY character menu destroy handle (removable with its wiring).
  private removeTestCharacterMenu: (() => void) | null = null;
  // Phase 3 encounter director: generic wiring only — driven entirely by the
  // validated EncounterRegistry, no encounter or character ids here.
  private encounterDirector: EncounterDirector | null = null;
  private encounterRegistry: EncounterRegistry | null = null;
  // Phase 5: audio engine + router (data-driven, no character/encounter ids)
  // and performance instrumentation. AudioManager never throws; a missing
  // AudioContext degrades to silence via the null backend.
  private readonly audio = new AudioManager();
  private audioRouter: AudioRouter | null = null;
  private readonly perf = new PerformanceMonitor({
    heapBytes: () => {
      try {
        const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
        return typeof mem?.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null;
      } catch {
        return null;
      }
    },
  });

  constructor(options: GameOptions = {}) {
    this.fitness = new FitnessDataAdapter(this.bus, {
      simMode: 'variable',
      ...(options.fitnessBridge ? { bridge: options.fitnessBridge } : {}),
    });
    this.bleUnsupported = options.bleUnsupported ?? false;
  }

  /** Phase 5 diagnostics for CDP / dev tooling. */
  get audioManager(): AudioManager {
    return this.audio;
  }

  get performanceSnapshot(): PerformanceSnapshot {
    return this.perf.snapshot();
  }

  get worldManager(): WorldManager | null {
    return this.world;
  }

  /** Exposed for the dev-only character panel / CDP verification. */
  get characters(): CharacterManager | null {
    return this.characterManager;
  }

  /** Exposed for CDP verification / dev tooling. Null when encounters failed to load. */
  get encounters(): EncounterDirector | null {
    return this.encounterDirector;
  }

  get loopHandlerCount(): number {
    return this.loop.handlerCount;
  }

  /** Session event log for the current session (CDP/diagnostics). */
  get sessionEventLog(): readonly { type: string; encounterId: string | null; atSec: number }[] {
    return [...this.sessionEvents];
  }

  /** One-line summary of the last completed session ('' before any). */
  get lastSessionSummaryText(): string {
    return this.lastSessionSummary;
  }

  get isLoopPaused(): boolean {
    return this.loop.isPaused;
  }

  async init(): Promise<void> {
    // Phase 4: a second init() must never register a second loop handler
    // or duplicate window listeners.
    if (this.initialized) return;
    await this.app.init({
      resizeTo: window,
      backgroundColor: 0x06060f,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    this.initialized = true;
    document.body.appendChild(this.app.canvas);

    const hudEl = document.getElementById('hud');
    const menuEl = document.getElementById('menu');
    const pauseEl = document.getElementById('pause');
    if (!hudEl || !menuEl || !pauseEl) throw new Error('Missing #hud / #menu / #pause elements in index.html');
    const envList = ENVIRONMENTS.map((e) => ({ id: e.id, displayName: e.displayName }));

    // Phase 4 (D2): world.stop() runs this hook first, so a direct stop is
    // as safe as the Game path — director stopped, characters removed,
    // before the rider/scene/textures tear down. Idempotent by design.
    this.world = new WorldManager({
      app: this.app,
      bus: this.bus,
      gameState: this.gameState,
      fitness: this.fitness,
      beforeStop: async () => {
        await this.encounterDirector?.stop();
        await this.characterManager?.removeAll();
      },
    });
    this.initCharacters();
    this.hud = new HUDManager(hudEl, envList, {
      onPauseToggle: () => this.togglePause(),
      onExit: () => void this.exitToMenu(),
      onEnvironmentChange: (id) => void this.switchEnvironment(id),
    });
    // TEST-ONLY character menu (2026-12-22): dropdown in the HUD bottom bar
    // to spawn any registered character for visual testing. REMOVAL: delete
    // this block, the import + field above, src/ui/TestCharacterMenu.ts and
    // src/tests/test-character-menu.test.ts. Generic wiring only.
    if (this.characterManager) {
      const manager = this.characterManager;
      const hudBottom = hudEl.querySelector<HTMLElement>('.hud-bottom');
      if (hudBottom) {
        this.removeTestCharacterMenu = installTestCharacterMenu(hudBottom, {
          listCharacters: () => manager.registeredCharacters,
          spawn: (characterId, position) => {
            const { x, y, maxRightX } = this.resolveSpawnPosition(position);
            return manager.spawn(characterId, {
              position,
              x,
              y,
              maxRightX,
              environmentId: this.world?.currentEnvironmentId,
            });
          },
        });
      }
    }
    this.statusUI = new WorldStatusUI(menuEl, pauseEl, envList, {
      onStart: (planId, environmentId) => void this.enterWorld(planId, environmentId),
      onResume: () => this.togglePause(),
      onExitToMenu: () => void this.exitToMenu(),
      onBleScan: () => void this.scanBle(),
      onToggleMute: () => this.audio.toggleMute(),
    });
    // Phase 5.1: unsupported runtime — say so in the menu, do not fail
    // silently into simulation.
    if (this.bleUnsupported) this.statusUI.setBleUnsupported();

    // Single loop handler for the whole app.
    this.removeLoopHandler = this.loop.addHandler((dt, nowMs) => this.onFrame(dt, nowMs));
    this.loop.start();

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    this.showMenu();
  }

  private onFrame(dt: number, nowMs: number): void {
    // Phase 5: performance instrumentation runs even when the screen is
    // the menu (frame times still describe the renderer), but counts are
    // only meaningful in-world. recordFrame uses the loop's own clock.
    this.perf.recordFrame(dt * 1000);
    void nowMs;
    if (this.destroyed || this.screen !== 'world' || !this.world) return;
    this.world.update(dt);
    if (this.world.worldState === 'RUNNING') {
      this.characterManager?.update(dt);
      this.encounterDirector?.update(dt);
      this.hud?.setEncounterStatus(this.encounterDirector?.statusText() ?? '');
    }
    let textureCacheEntries: number | null = null;
    try {
      const cache = PIXI.Assets.cache as unknown as { size?: number };
      textureCacheEntries = typeof cache?.size === 'number' ? cache.size : null;
    } catch {
      textureCacheEntries = null;
    }
    this.perf.setCounts(
      this.characterManager?.activeCount ?? 0,
      this.encounterDirector?.activeEncounterId ? 1 : 0,
      textureCacheEntries,
    );
    const snapshot = this.fitness.snapshot();
    this.refreshHudConnection();
    this.hud?.update(snapshot, this.world.worldState, getEnvironment(this.world.currentEnvironmentId).displayName, this.world.elapsedSec);
    if (this.world.worldState === 'PAUSED') this.statusUI?.showPause();
    else this.statusUI?.hidePause();
  }

  private showMenu(): void {
    this.screen = 'menu';
    this.statusUI?.showMenu();
    this.hud?.hide();
  }

  private async enterWorld(planId: string, environmentId: string): Promise<void> {
    if (!this.world || this.enteringWorld) return;
    if (this.world.worldState !== 'IDLE' && this.world.worldState !== 'STOPPED') return;
    this.enteringWorld = true;
    try {
      // Phase 4 (D1): the loop must never stay paused across sessions.
      this.loop.resume();
      this.audioRouter?.uiClick();
      this.perf.reset();
      this.world.setEnvironmentId(environmentId);
      this.statusUI?.hideMenu();
      const ok = await this.world.start(planId);
      if (!ok) {
        this.showMenu();
        return;
      }
      this.screen = 'world';
      this.sessionEvents = [];
      this.encounterDirector?.start();
      this.hud?.setEnvironmentId(environmentId);
      this.hud?.show();
    } finally {
      this.enteringWorld = false;
    }
  }

  private async exitToMenu(): Promise<void> {
    if (!this.world || this.exitingToMenu) return;
    this.exitingToMenu = true;
    try {
      const elapsed = this.world.elapsedSec;
      await this.encounterDirector?.stop();
      this.hud?.setEncounterStatus('');
      await this.characterManager?.removeAll();
      await this.world.stop();
      // Phase 4 (D1): resume the loop even when exiting from PAUSED, or
      // the next session would be frozen with a RUNNING world and no
      // frames. (With the D1 fix the loop is no longer paused by pause
      // itself; this is defence in depth.)
      this.loop.resume();
      this.screen = 'menu';
      this.showMenu();
      this.lastSessionSummary = this.buildSessionSummary(elapsed);
      this.statusUI?.setLastSessionSummary(this.lastSessionSummary);
    } finally {
      this.exitingToMenu = false;
    }
  }

  private buildSessionSummary(elapsedSec: number): string {
    const started = this.sessionEvents.filter((e) => e.type === 'encounter:started').length;
    const ended = this.sessionEvents.filter((e) => e.type === 'encounter:ended').length;
    const level = this.encounterDirector?.difficultyLevel ?? 2;
    return `上次騎乘 ${formatTime(elapsedSec)} · 遭遇 ${started} 次（結束 ${ended} 次）· 難度 D${level}`;
  }

  /**
   * Phase 4 (D1): pausing the world no longer pauses the GameLoop.
   * WorldManager.update already freezes fitness/parallax while PAUSED, and
   * onFrame gates character/encounter updates on RUNNING — so the loop can
   * keep running: the pause overlay actually appears (it is shown from
   * onFrame), the HUD keeps updating with frozen values, and exiting to
   * the menu while paused cannot strand the loop in a paused state.
   */
  private togglePause(): void {
    if (!this.world || this.screen !== 'world') return;
    if (this.world.worldState === 'RUNNING') {
      this.world.pause();
      this.audioRouter?.uiPause();
    } else if (this.world.worldState === 'PAUSED') {
      this.world.resume();
      this.audioRouter?.uiResume();
    }
  }

  private async switchEnvironment(environmentId: string): Promise<void> {
    if (!this.world) return;
    const ok = await this.world.switchEnvironment(environmentId);
    if (ok) {
      this.hud?.setEnvironmentId(environmentId);
      this.encounterDirector?.notifyEnvironmentChanged(environmentId);
    }
  }

  private async scanBle(): Promise<void> {
    this.bleConnecting = true;
    try {
      const res = await this.fitness.scanBle();
      if (res?.ok) this.statusUI?.setBleStatus(true, res.name ?? '騎行台');
      else this.statusUI?.setBleStatus(false, '');
    } finally {
      this.bleConnecting = false;
    }
  }

  /**
   * Phase 5.1: feed the HUD source pill each frame (change-only text, so
   * this is cheap). Source is the live transport — Electron BLE /
   * Web Bluetooth while BLE data is flowing, Simulation while the sim is
   * the active source, Unsupported when the runtime cannot do BLE.
   * Status is connected / disconnected / connecting; simulation counts as
   * connected because it is live data, and a stale BLE link reports stale
   * through the adapter state.
   */
  private refreshHudConnection(): void {
    if (!this.hud) return;
    const kind = this.fitness.bleTransportKind;
    const liveBle = this.fitness.currentSource === 'ble';
    let label: string;
    if (this.bleConnecting || liveBle) {
      label = kind === 'electron' ? 'Electron BLE' : 'Web Bluetooth';
    } else if (this.bleUnsupported) {
      label = 'Unsupported';
    } else {
      label = 'Simulation';
    }
    this.hud.setConnectionSource(label);
    const status = this.bleConnecting
      ? 'connecting'
      : liveBle
        ? this.fitness.bleConnectionState
        : this.bleUnsupported
          ? 'disconnected'
          : 'connected';
    this.hud.setConnectionStatus(status);
  }

  /**
   * Phase 2 character framework wiring (generic — driven by the registry).
   * A registry load failure must not break the world: the game still boots
   * and runs without characters, and the error is reported to the console.
   * The dev panel is enabled only in Vite dev mode or with ?chardev=1.
   */
  private initCharacters(): void {
    if (!this.world) return;
    try {
      const registry = loadCharacterRegistry();
      const world = this.world;
      this.characterManager = new CharacterManager({
        registry,
        host: world.scene.gameLayer,
        // Characters scale with the viewport exactly like the rider, so
        // relative proportions (person vs rider height H) hold on any screen.
        getDisplayScale: () => world.scene.safeArea.viewportScale,
      });
      this.initEncounters(registry);
    } catch (err) {
      console.error('[characters] registry failed to load — running without characters', err);
      this.characterManager = null;
      // Audio still works without characters (bus/UI events only).
      this.audioRouter = new AudioRouter({
        bus: this.bus,
        audio: this.audio,
        director: null,
        encounterRegistry: null,
        characters: null,
      });
      return;
    }
    const devEnabled =
      import.meta.env.DEV || new URLSearchParams(window.location.search).has('chardev');
    if (!devEnabled || !this.characterManager) return;
    const panelEl = document.getElementById('char-dev');
    if (!panelEl) return;
    const manager = this.characterManager;
    panelEl.classList.remove('hidden');
    this.characterDevPanel = new CharacterDevPanel(panelEl, {
      listCharacters: () => manager.registeredCharacters,
      spawn: (characterId, position) => {
        const { x, y, maxRightX } = this.resolveSpawnPosition(position);
        return manager.spawn(characterId, { position, x, y, maxRightX, environmentId: this.world?.currentEnvironmentId });
      },
      resolvePosition: (position) => this.resolveSpawnPosition(position),
      sendEvent: (instanceId, eventName) => manager.sendEvent(instanceId, eventName),
      remove: (instanceId) => manager.remove(instanceId),
      removeAll: () => manager.removeAll(),
      getActive: () => manager.getActiveCharacters(),
    });
    (window as unknown as { __characters: unknown }).__characters = { manager };
    if (this.encounterDirector) {
      const director = this.encounterDirector;
      (window as unknown as { __encounters: unknown }).__encounters = { director };
    }
  }

  /**
   * Phase 3 encounter director wiring (generic — driven by the registries).
   * An encounter-registry load failure must not break the world or the
   * characters: the game still boots and runs without encounters, and the
   * error is reported to the console.
   */
  private initEncounters(characterRegistry: CharacterRegistry): void {
    if (!this.world || !this.characterManager) return;
    try {
      const encounterRegistry = loadEncounterRegistry(characterRegistry);
      this.encounterRegistry = encounterRegistry;
      const manager = this.characterManager;
      this.encounterDirector = new EncounterDirector({
        registry: encounterRegistry,
        characterRegistry,
        characters: manager,
        getFitnessSnapshot: () => this.fitness.snapshot(),
        getEnvironmentId: () => this.world?.currentEnvironmentId ?? 'shiba',
        resolvePosition: (position) => this.resolveSpawnPosition(position),
      });
      // Phase 4 (Step 6, minimal): record director events into the
      // per-session log used for the menu's last-session summary.
      const director = this.encounterDirector;
      this.directorUnsubscribe = director.onEvent((event) => {
        this.sessionEvents.push({
          type: event.type,
          encounterId: 'encounterId' in event ? event.encounterId : null,
          atSec: this.world?.elapsedSec ?? 0,
        });
      });
      // Phase 5: audio routing (created once; it survives session restarts
      // and is disposed in destroy()). It subscribes to the bus, the
      // director and the character manager — all generically.
      this.audioRouter = new AudioRouter({
        bus: this.bus,
        audio: this.audio,
        director: this.encounterDirector,
        encounterRegistry: this.encounterRegistry,
        characters: this.characterManager,
      });
    } catch (err) {
      console.error('[encounters] registry failed to load — running without encounters', err);
      this.encounterDirector = null;
      this.encounterRegistry = null;
      // Audio still works without encounters: route bus + character events.
      this.audioRouter = new AudioRouter({
        bus: this.bus,
        audio: this.audio,
        director: null,
        encounterRegistry: null,
        characters: this.characterManager,
      });
    }
  }

  /**
   * Map a generic spawn position to world coordinates (no character logic).
   * GROUND_Y lock: every ground position's y is the scene ground baseline
   * at that x (SceneManager.groundYAt) — the same baseline the rider's
   * tyre bottoms rest on — so feet/wheels never float or sink, including
   * on terrain slopes. FRONT_SIDE also carries maxRightX: wide actors
   * (e.g. a procession team) are shifted left to keep a gap before the
   * rider's rear tyre.
   */
  private resolveSpawnPosition(position: SpawnPosition): { x: number; y: number; maxRightX?: number } {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const scene = this.world?.scene;
    const groundYAt = (x: number): number => scene?.groundYAt(x) ?? H * 0.8;
    const riderX = scene?.riderX() ?? W * 0.78;
    switch (position) {
      case 'FRONT_FAR': {
        const x = W * 0.12;
        return { x, y: groundYAt(x) };
      }
      case 'FRONT_SIDE': {
        const x = W * 0.35;
        const viewportScale = scene?.safeArea.viewportScale ?? 1;
        const riderDisplay = this.world?.rider.displayHeight || RIDER_REFERENCE_DISPLAY_HEIGHT * viewportScale;
        // Rear tyre back edge: riderX + (rearWheel.x - wheelRadius) in
        // canonical units (-134 - 96 = -230), scaled; keep a 40px gap.
        const maxRightX = riderX - 230 * (riderDisplay / 460) - 40 * viewportScale;
        return { x, y: groundYAt(x), maxRightX };
      }
      case 'REAR': {
        const x = Math.min(W - 40, riderX + 180);
        return { x, y: groundYAt(x) };
      }
      case 'LEFT_ROADSIDE': {
        const x = W * 0.45;
        return { x, y: groundYAt(x) - 30 };
      }
      case 'RIGHT_ROADSIDE': {
        const x = W * 0.85;
        return { x, y: groundYAt(x) };
      }
      case 'BACKGROUND': {
        const x = W * 0.2;
        return { x, y: groundYAt(x) - 140 };
      }
      case 'SKY':
        return { x: W * 0.5, y: H * 0.25 };
      case 'SPECIAL_ENTRY': {
        const x = W * 0.05;
        return { x, y: groundYAt(x) };
      }
      default: {
        const x = riderX + 120;
        return { x, y: groundYAt(x) };
      }
    }
  }
  private onResize = (): void => {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.world?.resize(), 150);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    if (this.screen !== 'world') return;
    if (e.code === 'Space' || e.code === 'KeyP') {
      e.preventDefault();
      this.togglePause();
    } else if (e.code === 'Escape') {
      if (this.world?.worldState === 'PAUSED') void this.exitToMenu();
      else this.togglePause();
    }
  };

  /** Clean shutdown: stop the loop, remove listeners, destroy the world. */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.removeLoopHandler?.();
    this.removeLoopHandler = null;
    this.loop.destroy();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.characterDevPanel?.destroy();
    this.characterDevPanel = null;
    // TEST-ONLY character menu cleanup (removable with its wiring).
    this.removeTestCharacterMenu?.();
    this.removeTestCharacterMenu = null;
    this.audioRouter?.dispose();
    this.audioRouter = null;
    this.audio.dispose();
    this.directorUnsubscribe?.();
    this.directorUnsubscribe = null;
    await this.encounterDirector?.destroy();
    this.encounterDirector = null;
    await this.characterManager?.destroy();
    this.characterManager = null;
    await this.world?.destroy();
    this.hud?.destroy();
    this.statusUI?.destroy();
    this.fitness.destroy();
    this.app.destroy(true, { children: true });
  }
}
