const { contextBridge, ipcRenderer } = require('electron');

const serverArg = process.argv.find((a) => a.startsWith('--yq-default-server-url='));
const defaultServerUrl = serverArg ? serverArg.slice('--yq-default-server-url='.length) : '';
const isPackaged = process.argv.includes('--yq-is-packaged=1');
const launchedAtLogin = process.argv.includes('--yq-launched-at-login=1');

contextBridge.exposeInMainWorld('yqDesktop', {
  isElectron: true,
  isPackaged,
  launchedAtLogin,
  platform: process.platform,
  defaultServerUrl,
  getMacAddress: () => ipcRenderer.invoke('yq:get-mac'),
  discoverServer: () => ipcRenderer.invoke('yq:discover-server'),
  getCacheDir: () => ipcRenderer.invoke('yq:get-cache-dir'),
  getAutoLaunch: () => ipcRenderer.invoke('yq:get-auto-launch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('yq:set-auto-launch', Boolean(enabled)),
  getHostStatus: () => ipcRenderer.invoke('yq:get-host-status'),
  setDeploymentMode: (mode) => ipcRenderer.invoke('yq:set-deployment-mode', mode),
  setClassroomLock: (locked) => ipcRenderer.invoke('yq:set-classroom-lock', Boolean(locked)),
  setBlackScreen: (enabled, message) => ipcRenderer.invoke('yq:set-black-screen', Boolean(enabled), message || ''),
  setInputLock: (locked) => ipcRenderer.invoke('yq:set-input-lock', Boolean(locked)),
  executePowerAction: (mode, delayS) => ipcRenderer.invoke('yq:execute-power-action', String(mode || ''), Number(delayS || 10)),
  getSystemGuardStatus: () => ipcRenderer.invoke('yq:get-system-guard-status'),
  recallWindow: () => ipcRenderer.invoke('yq:recall-window'),
  onWindowFocusChange: (cb) => {
    const handler = (_ev, focused) => cb(Boolean(focused));
    ipcRenderer.on('yq:window-focus', handler);
    return () => ipcRenderer.removeListener('yq:window-focus', handler);
  },
  onClassroomLockChanged: (cb) => {
    const handler = (_ev, locked) => cb(Boolean(locked));
    ipcRenderer.on('yq:classroom-lock-changed', handler);
    return () => ipcRenderer.removeListener('yq:classroom-lock-changed', handler);
  },
  onSystemGuardEvent: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('yq:system-guard-event', handler);
    return () => ipcRenderer.removeListener('yq:system-guard-event', handler);
  },
});
