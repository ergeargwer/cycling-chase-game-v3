// CharacterDevPanel — DEV-ONLY character test interface (Phase 2).
// Shown only when the game enables it (Vite dev mode, or ?chardev=1 in the
// URL — an explicit opt-in; off by default in production builds). This is
// NOT the Encounter Director: it only lists registered characters, spawns a
// selected character at a chosen spawn position, triggers behavior events,
// shows the live FSM state, and removes one/all instances. All logic is
// generic over the registry — no character ids are hard-coded here.
import type { SpawnPosition } from '../characters/CharacterDefinition';
import type { ActiveCharacterView } from '../characters/CharacterManager';

export interface CharacterDevCallbacks {
  listCharacters(): readonly { id: string; rigType: string }[];
  spawn(characterId: string, position: SpawnPosition): Promise<string>;
  resolvePosition(position: SpawnPosition): { x: number; y: number };
  sendEvent(instanceId: string, eventName: string): boolean;
  remove(instanceId: string): Promise<boolean>;
  removeAll(): Promise<void>;
  getActive(): readonly ActiveCharacterView[];
}

const POSITIONS: readonly SpawnPosition[] = [
  'FRONT_FAR',
  'FRONT_SIDE',
  'REAR',
  'LEFT_ROADSIDE',
  'RIGHT_ROADSIDE',
  'BACKGROUND',
  'SKY',
  'SPECIAL_ENTRY',
];

export class CharacterDevPanel {
  private readonly root: HTMLElement;
  private readonly callbacks: CharacterDevCallbacks;
  private readonly refreshTimer: ReturnType<typeof setInterval>;
  private destroyed = false;

  constructor(container: HTMLElement, callbacks: CharacterDevCallbacks) {
    this.root = container;
    this.callbacks = callbacks;
    this.root.classList.add('char-dev');
    const options = callbacks
      .listCharacters()
      .map((c) => `<option value="${c.id}">${c.id} (${c.rigType})</option>`)
      .join('');
    const posOptions = POSITIONS.map((p) => `<option value="${p}">${p}</option>`).join('');
    this.root.innerHTML = `
      <div class="char-dev-title">角色測試（開發用）</div>
      <div class="char-dev-row">
        <select id="char-dev-select" aria-label="選擇角色">${options}</select>
        <select id="char-dev-pos" aria-label="登場位置">${posOptions}</select>
        <button type="button" id="char-dev-spawn">登場</button>
      </div>
      <div class="char-dev-row">
        <input id="char-dev-event" type="text" placeholder="事件名稱，如 spawn" value="spawn" aria-label="事件名稱" />
        <button type="button" id="char-dev-send">送事件</button>
        <button type="button" id="char-dev-remove-all">全部移除</button>
      </div>
      <div class="char-dev-status" id="char-dev-status">—</div>
      <div class="char-dev-list" id="char-dev-list">（無活動角色）</div>`;
    this.root.querySelector('#char-dev-spawn')?.addEventListener('click', () => void this.onSpawn());
    this.root.querySelector('#char-dev-send')?.addEventListener('click', () => this.onSendEvent());
    this.root.querySelector('#char-dev-remove-all')?.addEventListener('click', () => void this.onRemoveAll());
    this.refreshTimer = setInterval(() => this.refresh(), 500);
    this.refresh();
  }

  private selectedCharacter(): string {
    return (this.root.querySelector<HTMLSelectElement>('#char-dev-select')?.value ?? '');
  }

  private selectedPosition(): SpawnPosition {
    return (this.root.querySelector<HTMLSelectElement>('#char-dev-pos')?.value ?? 'REAR') as SpawnPosition;
  }

  private setStatus(text: string): void {
    const el = this.root.querySelector('#char-dev-status');
    if (el) el.textContent = text;
  }

  private async onSpawn(): Promise<void> {
    const id = this.selectedCharacter();
    if (!id) return;
    try {
      const instanceId = await this.callbacks.spawn(id, this.selectedPosition());
      this.setStatus(`已登場：${instanceId}`);
    } catch (err) {
      this.setStatus(`登場失敗：${String((err as Error)?.message ?? err)}`);
    }
    this.refresh();
  }

  private onSendEvent(): void {
    const name = this.root.querySelector<HTMLInputElement>('#char-dev-event')?.value.trim() ?? '';
    if (!name) return;
    const active = this.callbacks.getActive();
    if (active.length === 0) {
      this.setStatus('沒有活動角色可送事件');
      return;
    }
    const ok = this.callbacks.sendEvent(active[active.length - 1].instanceId, name);
    this.setStatus(ok ? `已送事件 '${name}'` : '送事件失敗（角色不存在）');
    this.refresh();
  }

  private async onRemoveAll(): Promise<void> {
    await this.callbacks.removeAll();
    this.setStatus('已移除全部角色');
    this.refresh();
  }

  refresh(): void {
    if (this.destroyed) return;
    const list = this.root.querySelector('#char-dev-list');
    if (!list) return;
    const active = this.callbacks.getActive();
    if (active.length === 0) {
      list.textContent = '（無活動角色）';
      return;
    }
    list.innerHTML = active
      .map(
        (a) =>
          `<div class="char-dev-item" data-instance="${a.instanceId}">
             <span>${a.definitionId} · ${a.instanceId}</span>
             <span>狀態 ${a.state} (${a.stateElapsedSec.toFixed(1)}s)</span>
             <span>位置 (${Math.round(a.position.x)}, ${Math.round(a.position.y)})</span>
             <button type="button" data-remove="${a.instanceId}">移除</button>
           </div>`,
      )
      .join('');
    for (const btn of list.querySelectorAll<HTMLButtonElement>('[data-remove]')) {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-remove');
        if (id) void this.callbacks.remove(id).then(() => this.refresh());
      });
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.refreshTimer);
    this.root.innerHTML = '';
  }
}
