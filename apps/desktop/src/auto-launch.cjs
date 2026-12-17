/**
 * Windows / macOS 桌面客户端开机自启动管理模块
 * - Windows：直接读写当前用户注册表 HKCU\Software\Microsoft\Windows\CurrentVersion\Run\YQArenaOSEdu，
 *   确保带空格与中文的可执行路径严格双引号包裹（与 NSIS build/installer.nsh 字节级完全一致），无需管理员权限。
 * - macOS：使用 Electron app.getLoginItemSettings / app.setLoginItemSettings。
 */
const { execFileSync } = require('node:child_process');
const {
  AUTO_LAUNCH_FLAG,
  AUTO_LAUNCH_REG_NAME,
  buildAutoLaunchSettings,
} = require('./net-utils.cjs');

const WIN_RUN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const WIN_APPROVED_REG_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';

function quoteWinArg(arg) {
  const s = String(arg || '');
  if (!s) return '""';
  if (/[\s"]/.test(s)) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

function formatWindowsAutoLaunchCommand(opts) {
  const settings = buildAutoLaunchSettings({ ...opts, enabled: true });
  const parts = [`"${String(settings.path).replace(/"/g, '')}"`, ...settings.args.map(quoteWinArg)];
  return parts.join(' ');
}

function queryWindowsRunEntry(regName = AUTO_LAUNCH_REG_NAME) {
  try {
    const out = execFileSync('reg.exe', ['query', WIN_RUN_REG_KEY, '/v', regName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const m = new RegExp(`${regName}\\s+REG_(?:EXPAND_)?SZ\\s+(.+)$`, 'im').exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function isWindowsStartupDisabledByTaskMgr(regName = AUTO_LAUNCH_REG_NAME) {
  try {
    const out = execFileSync('reg.exe', ['query', WIN_APPROVED_REG_KEY, '/v', regName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    // REG_BINARY 首字节 02/06 表示启用，03/07 表示在任务管理器中被禁用
    const m = new RegExp(`${regName}\\s+REG_BINARY\\s+([0-9a-fA-F]{2})`, 'i').exec(out);
    if (!m) return false;
    const firstByte = parseInt(m[1], 16);
    return (firstByte & 0x01) === 1;
  } catch {
    return false;
  }
}

function getAutoLaunchState({ app, platform = process.platform, execPath, appPath, isPackaged, launchedAtLogin }) {
  if (platform === 'win32') {
    const value = queryWindowsRunEntry(AUTO_LAUNCH_REG_NAME);
    const disabledByTaskMgr = value ? isWindowsStartupDisabledByTaskMgr(AUTO_LAUNCH_REG_NAME) : false;
    return {
      supported: true,
      openAtLogin: Boolean(value && !disabledByTaskMgr),
      launchedAtLogin: Boolean(launchedAtLogin),
      isPackaged: Boolean(isPackaged),
      registryName: AUTO_LAUNCH_REG_NAME,
      executablePath: execPath,
      commandLine: value || null,
    };
  }

  if (platform === 'darwin' && app) {
    const st = app.getLoginItemSettings({ args: [AUTO_LAUNCH_FLAG] });
    return {
      supported: true,
      openAtLogin: Boolean(st.openAtLogin),
      launchedAtLogin: Boolean(launchedAtLogin || st.wasOpenedAtLogin),
      isPackaged: Boolean(isPackaged),
      registryName: AUTO_LAUNCH_REG_NAME,
      executablePath: execPath,
      commandLine: null,
    };
  }

  return {
    supported: false,
    openAtLogin: false,
    launchedAtLogin: Boolean(launchedAtLogin),
    isPackaged: Boolean(isPackaged),
    registryName: AUTO_LAUNCH_REG_NAME,
    executablePath: execPath,
    commandLine: null,
  };
}

function setAutoLaunchState(
  enabled,
  { app, platform = process.platform, execPath, appPath, isPackaged, launchedAtLogin, cacheDir, serverUrl },
) {
  if (platform === 'win32') {
    if (enabled) {
      const cmdLine = formatWindowsAutoLaunchCommand({
        execPath,
        appPath,
        isPackaged,
        cacheDir,
        serverUrl,
      });
      execFileSync(
        'reg.exe',
        ['add', WIN_RUN_REG_KEY, '/v', AUTO_LAUNCH_REG_NAME, '/t', 'REG_SZ', '/d', cmdLine, '/f'],
        { stdio: 'ignore', windowsHide: true },
      );
      // 若之前在任务管理器被禁用，恢复启用时一并清除禁用标记
      try {
        execFileSync('reg.exe', ['delete', WIN_APPROVED_REG_KEY, '/v', AUTO_LAUNCH_REG_NAME, '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // ignore if not present
      }
    } else {
      try {
        execFileSync('reg.exe', ['delete', WIN_RUN_REG_KEY, '/v', AUTO_LAUNCH_REG_NAME, '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // ignore if already removed
      }
    }
    return getAutoLaunchState({ app, platform, execPath, appPath, isPackaged, launchedAtLogin });
  }

  if (platform === 'darwin' && app) {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: [AUTO_LAUNCH_FLAG],
    });
  }
  return getAutoLaunchState({ app, platform, execPath, appPath, isPackaged, launchedAtLogin });
}

module.exports = {
  WIN_RUN_REG_KEY,
  quoteWinArg,
  formatWindowsAutoLaunchCommand,
  queryWindowsRunEntry,
  getAutoLaunchState,
  setAutoLaunchState,
};
