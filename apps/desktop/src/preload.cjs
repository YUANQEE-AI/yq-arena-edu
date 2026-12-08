const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yqDesktop', {
  isElectron: true,
  getMacAddress: () => ipcRenderer.invoke('yq:get-mac'),
  discoverServer: () => ipcRenderer.invoke('yq:discover-server'),
  getCacheDir: () => ipcRenderer.invoke('yq:get-cache-dir'),
});
