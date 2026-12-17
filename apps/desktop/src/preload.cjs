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
});
