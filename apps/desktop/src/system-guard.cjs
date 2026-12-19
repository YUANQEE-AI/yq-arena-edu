/**
 * Windows 系统级课堂守护桥接模块（供 Electron 主进程与后台守护进程共同复用）
 * - 管理 yq-system-guard.exe 子进程（WH_KEYBOARD_LL 底层禁键、WH_MOUSE_LL 锁键鼠、多屏原生黑屏、远程电源指令）
 * - 实时只读检测本机 Windows 组策略/注册表机房策略状态（DisableTaskMgr / NoWinKeys）
 * - 任何异常或退出时保证释放全部钩子，绝不造成系统键鼠卡死
 */
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function resolveNativeGuardPath(opts = {}) {
  const candidates = [
    opts.explicitPath,
    opts.resourcesPath ? path.join(opts.resourcesPath, 'native', 'yq-system-guard.exe') : null,
    path.resolve(__dirname, '../native/yq-system-guard.exe'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function queryRegDword(keyPath, valueName) {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('reg.exe', ['query', keyPath, '/v', valueName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const m = new RegExp(`${valueName}\\s+REG_DWORD\\s+0x([0-9a-fA-F]+)`, 'i').exec(out);
    return m ? parseInt(m[1], 16) : null;
  } catch {
    return null;
  }
}

/**
 * 只读检测本机是否已应用方案 2（Windows 原生策略/机房母盘策略）
 */
function detectWindowsPolicyStatus(platform = process.platform) {
  if (platform !== 'win32') {
    return {
      supported: false,
      taskMgrDisabled: false,
      winKeysDisabled: false,
      kioskPolicyActive: false,
    };
  }
  const taskMgrHkcu = queryRegDword('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', 'DisableTaskMgr');
  const taskMgrHklm = queryRegDword('HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', 'DisableTaskMgr');
  const winKeysHkcu = queryRegDword('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer', 'NoWinKeys');
  const winKeysHklm = queryRegDword('HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer', 'NoWinKeys');
  const taskMgrDisabled = taskMgrHkcu === 1 || taskMgrHklm === 1;
  const winKeysDisabled = winKeysHkcu === 1 || winKeysHklm === 1;
  return {
    supported: true,
    taskMgrDisabled,
    winKeysDisabled,
    kioskPolicyActive: taskMgrDisabled || winKeysDisabled,
  };
}

function createSystemGuardController(opts = {}) {
  const platform = opts.platform || process.platform;
  const dryRunPower = Boolean(opts.dryRunPower);
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  const exePath = platform === 'win32' ? resolveNativeGuardPath(opts) : null;

  let proc = null;
  let buffer = '';
  let state = {
    keysLocked: false,
    inputLocked: false,
    blackScreen: false,
    message: '',
    elevated: false,
    monitors: 1,
    kbHook: false,
    mouseHook: false,
  };

  function handleLine(line) {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      if (typeof msg.keys_locked === 'boolean') state.keysLocked = msg.keys_locked;
      if (typeof msg.input_locked === 'boolean') state.inputLocked = msg.input_locked;
      if (typeof msg.black_screen === 'boolean') state.blackScreen = msg.black_screen;
      if (typeof msg.kb_hook === 'boolean') state.kbHook = msg.kb_hook;
      if (typeof msg.mouse_hook === 'boolean') state.mouseHook = msg.mouse_hook;
      if (typeof msg.elevated === 'boolean') state.elevated = msg.elevated;
      if (typeof msg.monitors === 'number') state.monitors = msg.monitors;
      onEvent(msg);
    } catch {
      // ignore non-JSON debug line
    }
  }

  function ensureRunning() {
    if (platform !== 'win32' || !exePath) return false;
    if (proc && !proc.killed && proc.exitCode === null) return true;
    const args = [`--parent-pid=${process.pid}`];
    if (dryRunPower) args.push('--dry-run-power');
    proc = spawn(exePath, args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        handleLine(line);
      }
    });
    proc.on('exit', () => {
      proc = null;
      state.kbHook = false;
      state.mouseHook = false;
    });
    proc.on('error', () => {
      proc = null;
    });
    return true;
  }

  function sendCommand(obj) {
    if (!ensureRunning() || !proc || !proc.stdin || !proc.stdin.writable) {
      return false;
    }
    try {
      proc.stdin.write(`${JSON.stringify(obj)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  function setState(patch = {}) {
    if (typeof patch.keysLocked === 'boolean') state.keysLocked = patch.keysLocked;
    if (typeof patch.inputLocked === 'boolean') state.inputLocked = patch.inputLocked;
    if (typeof patch.blackScreen === 'boolean') state.blackScreen = patch.blackScreen;
    if (typeof patch.message === 'string') state.message = patch.message;

    const needsActive = state.keysLocked || state.inputLocked || state.blackScreen;
    if (needsActive || proc) {
      sendCommand({
        cmd: 'set_state',
        lock_keys: state.keysLocked,
        input_locked: state.inputLocked,
        black_screen: state.blackScreen,
        message: state.message || undefined,
      });
    }
    return getStatus();
  }

  function unlockAll() {
    state.keysLocked = false;
    state.inputLocked = false;
    state.blackScreen = false;
    if (proc) {
      sendCommand({ cmd: 'unlock_all' });
    }
    return getStatus();
  }

  function executePower(mode, delayS = 10) {
    if (!['reboot', 'shutdown', 'cancel'].includes(mode)) {
      return { ok: false, error: 'unsupported_power_mode' };
    }
    const ok = sendCommand({ cmd: 'power', mode, delay_s: Math.max(5, Math.min(300, Number(delayS) || 10)) });
    return { ok, mode, delay_s: Math.max(5, Math.min(300, Number(delayS) || 10)), dry_run: dryRunPower };
  }

  function getStatus() {
    const policy = detectWindowsPolicyStatus(platform);
    return {
      supported: platform === 'win32',
      nativeHelperAvailable: Boolean(exePath),
      helperRunning: Boolean(proc && !proc.killed && proc.exitCode === null),
      keysLocked: state.keysLocked,
      inputLocked: state.inputLocked,
      blackScreen: state.blackScreen,
      kbHookActive: state.kbHook,
      mouseHookActive: state.mouseHook,
      elevated: state.elevated,
      monitors: state.monitors,
      policy,
    };
  }

  function stop() {
    if (!proc) return;
    const p = proc;
    proc = null;
    try {
      if (p.stdin && p.stdin.writable) {
        p.stdin.write('{"cmd":"quit"}\n');
        p.stdin.end();
      }
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (!p.killed && p.exitCode === null) p.kill();
      } catch {
        // ignore
      }
    }, 600);
  }

  return {
    exePath,
    ensureRunning,
    setState,
    unlockAll,
    executePower,
    getStatus,
    stop,
  };
}

module.exports = {
  resolveNativeGuardPath,
  detectWindowsPolicyStatus,
  createSystemGuardController,
};
