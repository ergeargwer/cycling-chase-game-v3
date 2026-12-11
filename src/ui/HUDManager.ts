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

export class HUDManager {
  private readonly root: HTMLElement;
  private readonly els: Record<string, HTMLElement> = {};
  private readonly lastText: Record<string, string> = {};
  private envSelect: HTMLSelectElement | null = null;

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
    const source = snapshot.isStale
      ? 'BLE 過期 → SIM'
      : snapshot.source === 'ble'
        ? 'BLE 已連線'
        : 'SIM 模擬';
    this.setText('source', source);
    const pauseBtn = this.root.querySelector('#hud-pause');
    if (pauseBtn) pauseBtn.textContent = worldState === 'PAUSED' ? '繼續' : '暫停';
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
