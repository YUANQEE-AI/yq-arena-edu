/**
 * NF-05 / CL-11 / SV-03 / SV-04：统一桌面客户端主进程（Electron 封装）
 * - 支持非管理员权限运行
 * - 支持机房还原卡外置缓存目录（命令行 --cache-dir=D:\YQArenaCache 或环境变量 YQ_CACHE_DIR）
 * - 读取本机真实网卡 MAC 地址用于 IF-02 机位自动识别
 * - 通过 UDP 41234 广播自动发现校内预装服务器（SV-03，10秒超时退回手工输入）
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 支持还原保护之外的分区存放缓存（CL-11）
const argCache = process.argv.find((a) => a.startsWith('--cache-dir='));
const customCacheDir = argCache ? argCache.slice('--cache-dir='.length) : process.env.YQ_CACHE_DIR;
if (customCacheDir) {
  try {
    fs.mkdirSync(customCacheDir, { recursive: true });
    app.setPath('userData', customCacheDir);
  } catch (err) {
    console.warn('无法使用外置缓存目录，回退默认路径:', err.message);
  }
}

function getPrimaryMacAddress() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (!item.internal && item.family === 'IPv4' && item.mac && item.mac !== '00:00:00:00:00:00') {
        return item.mac.toUpperCase();
      }
    }
  }
  return null;
}

function discoverLanServer(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      try { socket.close(); } catch {}
      resolve(val);
    };
    socket.on('error', () => done(null));
    socket.on('message', (msg) => {
      try {
        const parsed = JSON.parse(msg.toString('utf8'));
        if (parsed.service === 'yq-arena-os-edu') done(parsed);
      } catch {}
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        const packet = Buffer.from('YQ_ARENA_DISCOVER', 'utf8');
        socket.send(packet, 41234, '255.255.255.255');
      } catch {
        done(null);
      }
    });
    setTimeout(() => done(null), timeoutMs);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1280,
    minHeight: 720,
    title: 'YQ Arena OS 教育版',
    backgroundColor: '#F5F4F0',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const serverUrl = process.env.YQ_SERVER_URL;
  const localDist = path.resolve(__dirname, '../../client/dist/index.html');
  if (serverUrl) {
    win.loadURL(serverUrl);
  } else if (fs.existsSync(localDist)) {
    win.loadFile(localDist);
  } else {
    win.loadURL('http://127.0.0.1:8780');
  }
}

ipcMain.handle('yq:get-mac', () => getPrimaryMacAddress());
ipcMain.handle('yq:discover-server', () => discoverLanServer(3500));
ipcMain.handle('yq:get-cache-dir', () => app.getPath('userData'));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
