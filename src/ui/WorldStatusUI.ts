// WorldStatusUI — menu screen + pause overlay (DOM).
// Menu: plan select, environment select, start button, BLE scan + status.
// Pause overlay: resume / exit. No encounter UI anywhere in Phase 1.
import { PLANS } from '../core/GameState';

export interface WorldStatusCallbacks {
  onStart: (planId: string, environmentId: string) => void;
  onResume: () => void;
  onExitToMenu: () => void;
  onBleScan: () => void;
  /** Phase 5: toggle audio mute; returns the new muted state. Optional (older callers). */
  onToggleMute?: () => boolean;
}

export class WorldStatusUI {
  private readonly menuRoot: HTMLElement;
  private readonly pauseRoot: HTMLElement;
  private planSelect: HTMLSelectElement | null = null;
  private envSelect: HTMLSelectElement | null = null;
  private bleStatus: HTMLElement | null = null;

  constructor(
    menuContainer: HTMLElement,
    pauseContainer: HTMLElement,
    environments: readonly { id: string; displayName: string }[],
    callbacks: WorldStatusCallbacks,
  ) {
    this.menuRoot = menuContainer;
    this.pauseRoot = pauseContainer;
    this.menuRoot.classList.add('menu');
    this.menuRoot.innerHTML = `
      <div class="menu-panel">
        <div class="brand">SMART CYCLING · v3</div>
        <h1>智慧騎行 — 動態世界</h1>
        <p class="menu-sub">動態遭遇的夜騎世界（模擬模式，無需訓練台）</p>
        <label class="menu-field">課表
          <select id="menu-plan"></select>
        </label>
        <label class="menu-field">場景
          <select id="menu-env"></select>
        </label>
        <button type="button" id="menu-start" class="menu-btn-primary">進入世界</button>
        <button type="button" id="menu-ble" class="menu-btn">掃描訓練台 (BLE)</button>
        <button type="button" id="menu-mute" class="menu-btn">音效：開</button>
        <p class="menu-status" id="menu-ble-status">未連線訓練台 — 以模擬模式騎乘</p>
        <p class="menu-status" id="menu-summary"></p>
        <p class="menu-hint">空白鍵 / P：暫停・繼續　　Esc：暫停 / 回主選單</p>
      </div>`;
    this.pauseRoot.classList.add('pause-overlay', 'hidden');
    this.pauseRoot.innerHTML = `
      <div class="menu-panel">
        <h1>已暫停</h1>
        <p class="menu-sub">世界已停止，騎乘數據保持不變。</p>
        <button type="button" id="pause-resume" class="menu-btn-primary">繼續騎乘</button>
        <button type="button" id="pause-exit" class="menu-btn">結束並回主選單</button>
      </div>`;

    this.planSelect = this.menuRoot.querySelector<HTMLSelectElement>('#menu-plan');
    if (this.planSelect) {
      for (const plan of PLANS) {
        const opt = document.createElement('option');
        opt.value = plan.id;
        opt.textContent = `${plan.name}（${plan.segments[0].watts}W 起）`;
        this.planSelect.appendChild(opt);
      }
    }
    this.envSelect = this.menuRoot.querySelector<HTMLSelectElement>('#menu-env');
    if (this.envSelect) {
      for (const env of environments) {
        const opt = document.createElement('option');
        opt.value = env.id;
        opt.textContent = env.displayName;
        this.envSelect.appendChild(opt);
      }
    }
    this.bleStatus = this.menuRoot.querySelector<HTMLElement>('#menu-ble-status');
    this.menuRoot.querySelector('#menu-start')?.addEventListener('click', () => {
      callbacks.onStart(this.planSelect?.value ?? 'free', this.envSelect?.value ?? 'shiba');
    });
    this.menuRoot.querySelector('#menu-ble')?.addEventListener('click', () => callbacks.onBleScan());
    this.menuRoot.querySelector('#menu-mute')?.addEventListener('click', (e) => {
      if (!callbacks.onToggleMute) return;
      const muted = callbacks.onToggleMute();
      (e.currentTarget as HTMLElement).textContent = muted ? '音效：關' : '音效：開';
    });
    this.pauseRoot.querySelector('#pause-resume')?.addEventListener('click', () => callbacks.onResume());
    this.pauseRoot.querySelector('#pause-exit')?.addEventListener('click', () => callbacks.onExitToMenu());
  }

  setBleStatus(connected: boolean, name: string): void {
    if (!this.bleStatus) return;
    this.bleStatus.textContent = connected ? `已連線訓練台：${name}` : '未連線訓練台 — 以模擬模式騎乘';
  }

  /**
   * Phase 5.1: this browser/runtime cannot do BLE at all (no Electron
   * preload bridge, no Web Bluetooth). Show a clear compatibility message
   * in the menu — never a silent sim fallback — and disable the scan
   * button so the user is not invited to try a scan that cannot work.
   */
  setBleUnsupported(): void {
    if (this.bleStatus) {
      this.bleStatus.textContent =
        '此瀏覽器不支援 Web Bluetooth — 請使用 Chrome 或 Edge（桌機 / Android）連接訓練台；目前以模擬模式騎乘。';
    }
    const scanBtn = this.menuRoot.querySelector<HTMLButtonElement>('#menu-ble');
    if (scanBtn) scanBtn.disabled = true;
  }

  /** Phase 4: one-line summary of the last completed session. Empty clears it. */
  setLastSessionSummary(text: string): void {
    const el = this.menuRoot.querySelector<HTMLElement>('#menu-summary');
    if (el) el.textContent = text;
  }

  showMenu(): void {
    this.menuRoot.classList.remove('hidden');
    this.pauseRoot.classList.add('hidden');
  }

  hideMenu(): void {
    this.menuRoot.classList.add('hidden');
  }

  showPause(): void {
    this.pauseRoot.classList.remove('hidden');
  }

  hidePause(): void {
    this.pauseRoot.classList.add('hidden');
  }

  destroy(): void {
    this.menuRoot.innerHTML = '';
    this.pauseRoot.innerHTML = '';
  }
}
