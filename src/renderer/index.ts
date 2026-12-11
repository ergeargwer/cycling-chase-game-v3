// Renderer entry — no top-level await (see v2 index.ts: TLA + Pixi chunk
// circular imports deadlock production loads). bootstrap() is called once.
import { Game, type GameOptions } from '../core/Game';
import { BleAdapterBridge } from '../fitness/BleAdapterBridge';
import type { BleBridgeAPI } from '../fitness/BleBridge';

// Phase 5.1 — runtime selection. Resolved before the game is constructed:
//   Electron   → ElectronBleAdapter via createBleAdapter('auto')
//   browser with Web Bluetooth → WebBluetoothAdapter via createBleAdapter('auto')
//   unsupported browser → no bridge (simulation) + bleUnsupported, so the
//     menu shows a compatibility message instead of failing silently.
// The ble/ layer is loaded dynamically: if it is absent or fails to load
// (e.g. before the BLE layer lands), boot falls back to the built-in bridge
// (Electron preload bridge if present, otherwise simulation) and the game
// still starts. createBleAdapter never silently falls back to simulation
// itself — a null return here means "no BLE adapter", handled explicitly.
async function resolveBleOptions(): Promise<GameOptions> {
  try {
    const runtime = await import('../fitness/ble/runtime');
    const kind = runtime.detectRuntime();
    if (kind === 'unsupported') return { bleUnsupported: true };
    const adapter = runtime.createBleAdapter('auto');
    if (!adapter) {
      // 'web' runtime without a usable adapter = no Web Bluetooth.
      if (kind === 'web') return { bleUnsupported: true };
      console.warn('[ble] no BLE adapter from createBleAdapter — using built-in bridge');
      return {};
    }
    const bridge: BleBridgeAPI = new BleAdapterBridge(adapter);
    return { fitnessBridge: bridge };
  } catch (err) {
    console.warn('[ble] BLE runtime unavailable — running in simulation mode', err);
    return {};
  }
}

async function bootstrap(): Promise<void> {
  const options = await resolveBleOptions();
  const game = new Game(options);
  try {
    await game.init();
    const boot = document.getElementById('boot');
    if (boot) {
      boot.classList.add('hide');
      setTimeout(() => boot.remove(), 450);
    }
    (window as unknown as { __game: Game }).__game = game;
  } catch (err) {
    console.error('[bootstrap]', err);
    const boot = document.getElementById('boot');
    if (boot) {
      boot.innerHTML = `
          <div class="brand">SMART CYCLING</div>
          <div class="title">載入失敗</div>
          <div class="sub" style="letter-spacing:0.1em;max-width:80%;text-align:center;color:#f87171;margin-bottom:16px">
            ${String((err as Error)?.message || err)}
          </div>
          <button type="button" style="padding:10px 20px;border:0;border-radius:8px;background:#22d3ee;color:#06060f;font-weight:700;cursor:pointer"
            onclick="location.reload()">重新整理</button>
        `;
    }
  }
}

bootstrap();
