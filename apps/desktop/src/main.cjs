/**
 * NF-05 / CL-11 / SV-03 / SV-04：统一桌面客户端主进程（Electron 封装）
 * - 支持商业化一体交付：内置独立生产级校内服务器（主机模式，零 Node/Git 依赖，同局域网浏览器/客户端可连）
 *   以及教室机位纯客户端模式（/CLIENTONLY 静默安装或设置界面切换）
 * - 支持非管理员权限运行（asInvoker）与单实例保护（避免开机自启动与桌面快捷方式重复多开）
 * - 支持 Windows 开机自动启动（安装器自动写入 HKCU\...\Run\YQArenaOSEdu，应用内也可随时开关）
 * - 支持机房还原卡外置缓存目录（命令行 --cache-dir=D:\YQArenaCache 或环境变量 YQ_CACHE_DIR）
 * - 支持指定校内服务器地址（--server-url=http://192.168.1.100:8780 或环境变量 YQ_SERVER_URL）
 * - 读取本机真实物理网卡 MAC 地址用于 IF-02 机位自动识别（自动跳过虚拟网卡）
 * - 通过 UDP 41234（本机回环 + 局域网子网定向广播 + 全局广播）及本机 HTTP 回退探测校内服务器
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  getDiscoveryTargets,
  isLaunchedAtLogin,
  isTeacherEmergencyUnlockShortcut,
  normalizeHttpUrl,
  resolveRendererTarget,
  selectPrimaryMacAddress,
  shouldBlockLockedShortcut,
} = require('./net-utils.cjs');
const {
  getAutoLaunchState: readAutoLaunchState,
  setAutoLaunchState: writeAutoLaunchState,
} = require('./auto-launch.cjs');
const { createEmbeddedServerManager } = require('./embedded-server.cjs');
const { createSystemGuardController } = require('./system-guard.cjs');

function getCliArgValue(prefix) {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : '';
}

// 支持还原保护之外的分区存放缓存（CL-11）
const customCacheDir = getCliArgValue('--cache-dir=') || process.env.YQ_CACHE_DIR;
if (customCacheDir) {
  try {
    fs.mkdirSync(customCacheDir, { recursive: true });
    app.setPath('userData', customCacheDir);
  } catch (err) {
    console.warn('无法使用外置缓存目录，回退默认路径:', err.message);
  }
}

const configuredServerUrl = normalizeHttpUrl(
  getCliArgValue('--server-url=') || process.env.YQ_SERVER_URL || '',
);
const configuredClientUrl = normalizeHttpUrl(
  getCliArgValue('--client-url=') || process.env.YQ_CLIENT_URL || '',
);
const cliMode = getCliArgValue('--mode=');
const cliDataDir = getCliArgValue('--data-dir=');
const demoFlag = process.argv.includes('--demo');
const loadRemote =
  process.argv.includes('--load-remote') || process.env.YQ_LOAD_REMOTE === '1';
const launchedAtLogin = isLaunchedAtLogin(process.argv);

let mainWindow = null;
let embeddedServer = null;
let classroomLocked = false;
let blackScreenActive = false;
let blackScreenMessage = '';
let inputLockedActive = false;
let isQuitting = false;
let systemGuard = null;
let watchdogSpawned = false;

function getWatchdogLockFilePath() {
  try {
    return path.join(app.getPath('userData'), 'classroom-watchdog-state.json');
  } catch {
    return path.join(os.tmpdir(), 'yq-arena-watchdog-state.json');
  }
}

function writeWatchdogLockFile(gracefulQuit = false) {
  const locked = !gracefulQuit && (classroomLocked || blackScreenActive || inputLockedActive);
  try {
    const file = getWatchdogLockFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        pid: process.pid,
        locked,
        gracefulQuit,
        updatedAt: new Date().toISOString(),
      }),
      'utf8',
    );
  } catch {
    // ignore file write failure
  }
}

function ensureAntiKillWatchdog() {
  if (watchdogSpawned || process.platform !== 'win32') return;
  const anyLocked = classroomLocked || blackScreenActive || inputLockedActive;
  if (!anyLocked) return;
  const scriptPath = path.join(__dirname, 'watchdog-agent.cjs');
  if (!fs.existsSync(scriptPath)) return;
  try {
    const lockFile = getWatchdogLockFilePath();
    const clientArgs = [];
    if (!app.isPackaged) clientArgs.push(app.getAppPath());
    if (configuredServerUrl) clientArgs.push(`--server-url=${configuredServerUrl}`);
    if (customCacheDir) clientArgs.push(`--cache-dir=${customCacheDir}`);
    const watchdogArgs = [
      scriptPath,
      `--monitor-pid=${process.pid}`,
      `--lock-file=${lockFile}`,
      `--client-exec=${process.execPath}`,
      ...clientArgs.map((a) => `--client-arg=${a}`),
    ];
    const child = spawn(process.execPath, watchdogArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    child.unref();
    watchdogSpawned = true;
    child.on('exit', () => {
      watchdogSpawned = false;
    });
  } catch {
    // non-fatal if watchdog cannot spawn
  }
}

function getOrCreateSystemGuard() {
  if (systemGuard) return systemGuard;
  systemGuard = createSystemGuardController({
    resourcesPath: process.resourcesPath,
    onEvent: (ev) => {
      if (ev && ev.event === 'emergency_unlock') {
        classroomLocked = false;
        blackScreenActive = false;
        inputLockedActive = false;
        syncWindowLockAppearance();
        writeWatchdogLockFile(false);
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.send('yq:classroom-lock-changed', false);
            mainWindow.webContents.send('yq:system-guard-event', ev);
          } catch {
            // ignore
          }
        }
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.webContents.send('yq:system-guard-event', ev);
        } catch {
          // ignore
        }
      }
    },
  });
  return systemGuard;
}

function syncWindowLockAppearance() {
  const win = mainWindow;
  const anyHardLock = classroomLocked || blackScreenActive || inputLockedActive;
  if (!win || win.isDestroyed()) return;
  try {
    if (anyHardLock) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.setKiosk(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setClosable(false);
      win.setMinimizable(false);
      win.focus();
    } else {
      win.setAlwaysOnTop(false);
      win.setKiosk(false);
      win.setClosable(true);
      win.setMinimizable(true);
    }
  } catch (err) {
    console.warn('切换课堂防脱离锁定状态失败:', err.message);
  }
}

function syncAllSystemGuardLayers() {
  syncWindowLockAppearance();
  const guard = getOrCreateSystemGuard();
  guard.setState({
    keysLocked: classroomLocked,
    inputLocked: inputLockedActive,
    blackScreen: blackScreenActive,
    message: blackScreenMessage,
  });
  writeWatchdogLockFile(false);
  if (classroomLocked || blackScreenActive || inputLockedActive) {
    ensureAntiKillWatchdog();
  }
}

function applyClassroomLock(locked) {
  classroomLocked = Boolean(locked);
  syncAllSystemGuardLayers();
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('yq:classroom-lock-changed', classroomLocked);
    } catch {
      // ignore
    }
  }
  return { locked: classroomLocked, guard: getOrCreateSystemGuard().getStatus() };
}

function applyBlackScreen(enabled, message = '') {
  blackScreenActive = Boolean(enabled);
  blackScreenMessage = message ? String(message) : '';
  syncAllSystemGuardLayers();
  return { enabled: blackScreenActive, guard: getOrCreateSystemGuard().getStatus() };
}

function applyInputLock(locked) {
  inputLockedActive = Boolean(locked);
  syncAllSystemGuardLayers();
  return { locked: inputLockedActive, guard: getOrCreateSystemGuard().getStatus() };
}

function getFullSystemGuardStatus() {
  const st = getOrCreateSystemGuard().getStatus();
  return {
    ...st,
    classroomLocked,
    watchdogActive: watchdogSpawned,
  };
}

function recallMainWindow() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return { ok: false };
  try {
    if (win.isMinimized()) win.restore();
    win.show();
    if (typeof win.moveTop === 'function') win.moveTop();
    win.focus();
    // 短暂置顶拉回前台，再恢复非锁屏层级
    if (!classroomLocked) {
      win.setAlwaysOnTop(true);
      setTimeout(() => {
        if (win && !win.isDestroyed() && !classroomLocked) {
          win.setAlwaysOnTop(false);
        }
      }, 600);
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function getPrimaryMacAddress() {
  return selectPrimaryMacAddress(os.networkInterfaces());
}

function getAutoLaunchState() {
  return readAutoLaunchState({
    app,
    execPath: process.execPath,
    appPath: app.getAppPath(),
    isPackaged: app.isPackaged,
    launchedAtLogin,
  });
}

function setAutoLaunchState(enabled) {
  return writeAutoLaunchState(Boolean(enabled), {
    app,
    execPath: process.execPath,
    appPath: app.getAppPath(),
    isPackaged: app.isPackaged,
    launchedAtLogin,
    cacheDir: customCacheDir || '',
    serverUrl: configuredServerUrl || '',
  });
}

async function probeHttpDiscovery(baseUrl, timeoutMs = 1200) {
  const clean = normalizeHttpUrl(baseUrl);
  if (!clean) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${clean}/api/v1/discovery`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.server_serial) return null;
    return {
      service: 'yq-arena-os-edu',
      url: clean,
      ips: Array.isArray(data.lan_ips) ? data.lan_ips : [],
      port: Number(new URL(clean).port || 80),
      server_serial: data.server_serial,
      school_name: data.school_name,
      venue_name: data.venue_name,
      version: data.server_version,
      setup_completed: Boolean(data.setup_completed),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function udpDiscoverLanServer(timeoutMs = 2200) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(val);
    };
    socket.on('error', () => done(null));
    socket.on('message', (msg, rinfo) => {
      try {
        const parsed = JSON.parse(msg.toString('utf8'));
        if (parsed && parsed.service === 'yq-arena-os-edu') {
          done({ ...parsed, _rinfoAddress: rinfo.address });
        }
      } catch {
        // ignore malformed packets
      }
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        const packet = Buffer.from('YQ_ARENA_DISCOVER', 'utf8');
        const targets = getDiscoveryTargets(os.networkInterfaces());
        for (const target of targets) {
          socket.send(packet, 41234, target, () => {
            // ignore individual interface send errors
          });
        }
      } catch {
        done(null);
      }
    });
    setTimeout(() => done(null), timeoutMs);
  });
}

async function discoverLanServer(timeoutMs = 3500) {
  // 若本机为主机模式且内置服务端运行中，直接优先连接本机 127.0.0.1:8780
  if (embeddedServer && embeddedServer.getMode() === 'host') {
    const localVerified = await probeHttpDiscovery('http://127.0.0.1:8780', 1000);
    if (localVerified) return localVerified;
  }

  const udpResp = await udpDiscoverLanServer(Math.min(2200, timeoutMs));
  if (udpResp) {
    const port = Number(udpResp.port || 8780);
    const candidateUrls = [];
    if (udpResp._rinfoAddress === '127.0.0.1') {
      candidateUrls.push(`http://127.0.0.1:${port}`);
    }
    if (udpResp.url) candidateUrls.push(udpResp.url);
    if (Array.isArray(udpResp.ips)) {
      for (const ip of udpResp.ips) {
        candidateUrls.push(`http://${ip}:${port}`);
      }
    }
    if (udpResp._rinfoAddress) {
      candidateUrls.push(`http://${udpResp._rinfoAddress}:${port}`);
    }
    candidateUrls.push(`http://127.0.0.1:${port}`);

    for (const candidate of Array.from(new Set(candidateUrls))) {
      const verified = await probeHttpDiscovery(candidate, 900);
      if (verified) return verified;
    }
    return udpResp;
  }

  // UDP 被本机防火墙拦截或单机演示时，快速探测预设地址与本机默认 8780 端口
  const fallbacks = Array.from(
    new Set([configuredServerUrl, 'http://127.0.0.1:8780'].filter(Boolean)),
  );
  for (const fallbackUrl of fallbacks) {
    const verified = await probeHttpDiscovery(fallbackUrl, 1200);
    if (verified) return verified;
  }
  return null;
}

function resolveWindowIcon() {
  const candidates = [
    path.resolve(__dirname, '../build/icon.ico'),
    process.resourcesPath ? path.join(process.resourcesPath, 'client-dist', 'logo-icon.png') : null,
    path.resolve(__dirname, '../client-dist/logo-icon.png'),
    path.resolve(__dirname, '../../client/dist/logo-icon.png'),
    path.resolve(__dirname, '../../client/public/logo-icon.png'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

function isAllowedPopupUrl(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function createWindow() {
  const additionalArguments = [];
  if (configuredServerUrl) {
    additionalArguments.push(`--yq-default-server-url=${configuredServerUrl}`);
  }
  if (app.isPackaged) {
    additionalArguments.push('--yq-is-packaged=1');
  }
  if (launchedAtLogin) {
    additionalArguments.push('--yq-launched-at-login=1');
  }

  const win = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'YQ Arena 具身智能教育实训平台',
    icon: resolveWindowIcon(),
    backgroundColor: '#F3F6FA',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow = win;
  win.on('close', (e) => {
    if ((classroomLocked || blackScreenActive || inputLockedActive) && !isQuitting) {
      e.preventDefault();
      recallMainWindow();
    }
  });
  win.on('focus', () => {
    try {
      win.webContents.send('yq:window-focus', true);
    } catch {
      // ignore
    }
  });
  win.on('blur', () => {
    try {
      win.webContents.send('yq:window-focus', false);
    } catch {
      // ignore
    }
    if ((classroomLocked || blackScreenActive || inputLockedActive) && !isQuitting) {
      setTimeout(() => {
        if ((classroomLocked || blackScreenActive || inputLockedActive) && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        }
      }, 150);
    }
  });
  win.webContents.on('before-input-event', (event, input) => {
    if (!(classroomLocked || blackScreenActive || inputLockedActive)) return;
    if (isTeacherEmergencyUnlockShortcut(input)) {
      event.preventDefault();
      classroomLocked = false;
      blackScreenActive = false;
      inputLockedActive = false;
      syncAllSystemGuardLayers();
      try {
        win.webContents.send('yq:classroom-lock-changed', false);
        win.webContents.send('yq:system-guard-event', { event: 'emergency_unlock' });
      } catch {
        // ignore
      }
      return;
    }
    if (shouldBlockLockedShortcut(input)) {
      event.preventDefault();
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // 支持教师端打印学习档案 PDF / 座位表等新窗口打开（TE-17）
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedPopupUrl(url)) {
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 1040,
        height: 780,
        autoHideMenuBar: true,
        title: 'YQ Arena 具身智能教育实训平台 · 预览与打印',
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
        },
      },
    };
  });

  const resourcesClientIndex = process.resourcesPath
    ? path.join(process.resourcesPath, 'client-dist', 'index.html')
    : '';
  const packagedDistPath =
    resourcesClientIndex && fs.existsSync(resourcesClientIndex)
      ? resourcesClientIndex
      : path.resolve(__dirname, '../client-dist/index.html');

  const entry = resolveRendererTarget({
    clientUrl: configuredClientUrl,
    serverUrl: configuredServerUrl,
    loadRemote,
    packagedDistPath,
    devDistPath: path.resolve(__dirname, '../../client/dist/index.html'),
    existsSync: fs.existsSync,
  });

  if (entry.type === 'file') {
    void win.loadFile(entry.target);
  } else {
    void win.loadURL(entry.target);
  }
}

ipcMain.handle('yq:get-mac', () => getPrimaryMacAddress());
ipcMain.handle('yq:discover-server', () => discoverLanServer(3500));
ipcMain.handle('yq:get-cache-dir', () => app.getPath('userData'));
ipcMain.handle('yq:get-auto-launch', () => getAutoLaunchState());
ipcMain.handle('yq:set-auto-launch', (_ev, enabled) => setAutoLaunchState(Boolean(enabled)));
ipcMain.handle('yq:get-host-status', async () =>
  embeddedServer ? embeddedServer.getStatus() : null,
);
ipcMain.handle('yq:set-deployment-mode', async (_ev, nextMode) =>
  embeddedServer ? embeddedServer.setDeploymentMode(nextMode) : null,
);
ipcMain.handle('yq:set-classroom-lock', (_ev, locked) => applyClassroomLock(Boolean(locked)));
ipcMain.handle('yq:set-black-screen', (_ev, enabled, message) => applyBlackScreen(Boolean(enabled), message));
ipcMain.handle('yq:set-input-lock', (_ev, locked) => applyInputLock(Boolean(locked)));
ipcMain.handle('yq:execute-power-action', (_ev, mode, delayS) =>
  getOrCreateSystemGuard().executePower(String(mode || ''), Number(delayS || 10)),
);
ipcMain.handle('yq:get-system-guard-status', () => getFullSystemGuardStatus());
ipcMain.handle('yq:recall-window', () => recallMainWindow());

// 单实例保护：开机自启动后再点击桌面快捷方式时唤醒已有窗口，不重复多开
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    embeddedServer = createEmbeddedServerManager({
      app,
      cliMode,
      cliDataDir,
      demoFlag,
      port: Number(process.env.PORT ?? 8780),
    });
    // 若为主机模式，先拉起内置生产校内服务端再显示窗口，实现开箱即用
    await embeddedServer.startIfHost();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    classroomLocked = false;
    blackScreenActive = false;
    inputLockedActive = false;
    writeWatchdogLockFile(true);
    if (systemGuard) {
      systemGuard.stop();
      systemGuard = null;
    }
    if (embeddedServer) {
      void embeddedServer.stop();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
