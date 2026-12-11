// HUDManager — minimal functional DOM HUD (glassmorphism, v2 HUD style).
// Independent from world rendering: it never touches Pixi objects, and it
// updates text only when the displayed value changes (no per-frame recreation).
// Shows: power, cadence, speed, HR (— when absent), target power, elapsed
// session time, environment, world state, sim/BLE status, and (Phase 3) the
// encounter director's status line (warning / active encounter / recovery).
// The encounter pill only ever shows text the director reports; it never
// invents encounter data.
import type { FitnessSnapshot } from '../fitness/FitnessState';
import { formatTime } from '../core/GameState';

export interface HudCallbacks {
  onPauseToggle: () => void;
  onExit: () => void;
  onEnvironmentChange: (environmentId: string) => void;
}

export type HudConnectionStatus = 'connected' | 'disconnected' | 'connecting' | 'stale';

export class HUDManager {
  private readonly root: HTMLElement;
  private readonly els: Record<string, HTMLElement> = {};
  private readonly lastText: Record<string, string> = {};
  private envSelect: HTMLSelectElement | null = null;
  // Phase 5.1: connection source + status for the source pill, fed by Game
  // each frame from the fitness adapter (transport kind, live BLE state).
  // Null = not set; update() then falls back to the legacy derivation.
  private connectionSource: string | null = null;
  private connectionStatus: HudConnectionStatus | null = null;

  constructor(container: HTMLElement, environments: readonly { id: string; displayName: string }[], callbacks: HudCallbacks) {
    this.root = container;
    this.root.classList.add('hud');
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-card"><span class="hud-label">功率</span><span class="hud-value" id="hud-power">—</span><span class="hud-unit">W</span></div>
        <div class="hud-card"><span class="hud-label">踏頻</span><span class="hud-value" id="hud-cadence">—</span><span class="hud-unit">RPM</span></div>
        <div class="hud-card"><span class="hud-label">速度</span><span class="hud-value" id="hud-speed">—</span><span class="hud-unit">km/h</span></div>
        <div class="hud-card"><span class="hud-label">心率</span><span class="hud-value" id="hud-hr">—</span><span class="hud-unit">BPM</span></div>
        <div class="hud-card"><span class="hud-label">目標功率</span><span class="hud-value" id="hud-target">—</span><span class="hud-unit">W</span></div>
        <div class="hud-card"><span class="hud-label">時間</span><span class="hud-value" id="hud-elapsed">00:00</span></div>
      </div>
      <div class="hud-bottom">
        <span class="hud-pill" id="hud-env">—</span>
        <span class="hud-pill" id="hud-state">IDLE</span>
        <span class="hud-pill" id="hud-source">SIM</span>
        <span class="hud-pill" id="hud-encounter">—</span>
        <label class="hud-env-label">場景
          <select id="hud-env-select" aria-label="切換場景（開發用）"></select>
        </label>
        <button type="button" id="hud-pause" class="hud-btn">暫停</button>
        <button type="button" id="hud-exit" class="hud-btn">結束</button>
      </div>`;
    for (const id of ['power', 'cadence', 'speed', 'hr', 'target', 'elapsed', 'env', 'state', 'source', 'encounter']) {
      const el = this.root.querySelector<HTMLElement>(`#hud-${id}`);
      if (el) this.els[id] = el;
    }
    this.envSelect = this.root.querySelector<HTMLSelectElement>('#hud-env-select');
    if (this.envSelect) {
      for (const env of environments) {
        const opt = document.createElement('option');
        opt.value = env.id;
        opt.textContent = env.displayName;
        this.envSelect.appendChild(opt);
      }
      this.envSelect.addEventListener('change', () => {
        if (this.envSelect) callbacks.onEnvironmentChange(this.envSelect.value);
      });
    }
    this.root.querySelector('#hud-pause')?.addEventListener('click', () => callbacks.onPauseToggle());
    this.root.querySelector('#hud-exit')?.addEventListener('click', () => callbacks.onExit());
  }

  private setText(key: string, text: string): void {
    if (this.lastText[key] === text) return;
    this.lastText[key] = text;
    const el = this.els[key];
    if (el) el.textContent = text;
  }

  update(snapshot: FitnessSnapshot, worldState: string, environmentName: string, elapsedSec: number): void {
    this.setText('power', String(snapshot.power));
    this.setText('cadence', String(snapshot.cadence));
    this.setText('speed', snapshot.speedKmh.toFixed(1));
    this.setText('hr', snapshot.heartRate === null ? '—' : String(snapshot.heartRate));
    this.setText('target', String(snapshot.targetPower));
    this.setText('elapsed', formatTime(elapsedSec));
    this.setText('env', environmentName);
    this.setText('state', worldState);
    this.setText('source', this.sourceText(snapshot));
    const pauseBtn = this.root.querySelector('#hud-pause');
    if (pauseBtn) pauseBtn.textContent = worldState === 'PAUSED' ? '繼續' : '暫停';
  }

  /**
   * Phase 5.1: connection source pill. When a source label has been set
   * (Electron BLE / Web Bluetooth / Simulation / Unsupported) the pill
   * shows "<source> · <status>"; without one it keeps the legacy text
   * ('BLE 已連線' / 'BLE 過期 → SIM' / 'SIM 模擬').
   */
  private sourceText(snapshot: FitnessSnapshot): string {
    if (this.connectionStatus === 'connecting') {
      return `${this.connectionSource ?? 'BLE'} · 連線中…`;
    }
    if (this.connectionSource !== null) {
      const status =
        this.connectionStatus ??
        (snapshot.isStale ? 'stale' : snapshot.source === 'ble' ? 'connected' : 'disconnected');
      const statusText =
        status === 'connected' ? '已連線' : status === 'stale' ? '已連線（過期）' : '未連線';
      return `${this.connectionSource} · ${statusText}`;
    }
    return snapshot.isStale ? 'BLE 過期 → SIM' : snapshot.source === 'ble' ? 'BLE 已連線' : 'SIM 模擬';
  }

  /** Phase 5.1: set the connection source label for the source pill
   *  ('Electron BLE' | 'Web Bluetooth' | 'Simulation' | 'Unsupported'). */
  setConnectionSource(label: string): void {
    this.connectionSource = label;
  }

  /** Phase 5.1: set the live connection status for the source pill. */
  setConnectionStatus(status: HudConnectionStatus): void {
    this.connectionStatus = status;
  }

  setEnvironmentId(environmentId: string): void {
    if (this.envSelect && this.envSelect.value !== environmentId) this.envSelect.value = environmentId;
  }

  /** Encounter status line from the director (change-only, like all HUD text).
   *  Empty string clears the pill back to '—'. */
  setEncounterStatus(text: string): void {
    this.setText('encounter', text === '' ? '—' : text);
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  destroy(): void {
    this.root.innerHTML = '';
  }
}
