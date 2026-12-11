// Preload — reused from v2 src/main/preload.ts (near-verbatim).
// Phase 5: every subscription returns an unsubscribe function that removes
// the exact ipcRenderer listener registered for that callback, so renderer
// listeners can be disposed (previously they leaked for the app lifetime).
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('bleBridge', {
  scan: (): Promise<{ ok: boolean; name?: string; error?: string }> => ipcRenderer.invoke('ble:scan'),
  setPower: (watts: number): Promise<void> => ipcRenderer.invoke('ble:set-power', watts),
  disconnect: (): Promise<void> => ipcRenderer.invoke('ble:disconnect'),
  onData: (cb: (data: { power: number; cadence: number; hr: number }) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: { power: number; cadence: number; hr: number }) => cb(data);
    ipcRenderer.on('ble:data', handler);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      ipcRenderer.removeListener('ble:data', handler);
    };
  },
  onConnect: (cb: (name: string) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, name: string) => cb(name);
    ipcRenderer.on('ble:connected', handler);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      ipcRenderer.removeListener('ble:connected', handler);
    };
  },
  onDisconnect: (cb: (msg: string) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, msg: string) => cb(msg);
    ipcRenderer.on('ble:disconnected', handler);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      ipcRenderer.removeListener('ble:disconnected', handler);
    };
  },
});
