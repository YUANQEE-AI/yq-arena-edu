/**
 * YQ Arena OS 教室终端后台守护与防强杀代理（Watchdog + Pre-Launch Agent）
 *
 * 模式 1 — 防强杀守护模式（由 Electron 客户端在开启防脱离锁屏时自动派生）：
 *   ELECTRON_RUN_AS_NODE=1 <electron.exe> watchdog-agent.cjs \
 *     --monitor-pid=<pid> --lock-file=<path> --client-exec=<path> [--client-arg=...]
 *   每 1.5s 检查学生端进程；若锁屏期间被任务管理器意外结束（未收到 gracefulQuit 标记），
 *   将在 2 秒内自动重新拉起学生端并恢复锁定（内置防崩溃风暴退避）。
 *
 * 模式 2 — 常驻机房守护代理模式（由 Windows 计划任务/开机服务运行，未打开学生端也可受控）：
 *   node watchdog-agent.cjs --agent-mode --server-url=http://192.168.1.100:8780 --client-exec=<path>
 *   以 role=agent 连接校内服务端 WebSocket：
 *     - 教师端在学生未打开软件前即可看到“守护在线”
 *     - 响应 launch_client（一键远程拉起学生客户端）
 *     - 响应 black_screen / input_lock / power_action（调用原生 yq-system-guard.exe 执行）
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeHttpUrl, selectPrimaryMacAddress } = require('./net-utils.cjs');
const { createSystemGuardController } = require('./system-guard.cjs');

function parseArgs(argv) {
  const args = {
    monitorPid: 0,
    lockFile: '',
    clientExec: '',
    clientArgs: [],
    agentMode: false,
    serverUrl: '',
    seatNo: 0,
    dryRun: false,
    pollMs: 1500,
  };
  for (const a of argv) {
    if (a.startsWith('--monitor-pid=')) args.monitorPid = Number(a.slice('--monitor-pid='.length)) || 0;
    else if (a.startsWith('--lock-file=')) args.lockFile = a.slice('--lock-file='.length);
    else if (a.startsWith('--client-exec=')) args.clientExec = a.slice('--client-exec='.length);
    else if (a.startsWith('--client-arg=')) args.clientArgs.push(a.slice('--client-arg='.length));
    else if (a === '--agent-mode') args.agentMode = true;
    else if (a.startsWith('--server-url=')) args.serverUrl = normalizeHttpUrl(a.slice('--server-url='.length));
    else if (a.startsWith('--seat-no=')) args.seatNo = Number(a.slice('--seat-no='.length)) || 0;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a.startsWith('--poll-ms=')) args.pollMs = Math.max(200, Number(a.slice('--poll-ms='.length)) || 1500);
  }
  return args;
}

function isProcessAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function readLockState(lockFile) {
  if (!lockFile || !fs.existsSync(lockFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 纯决策函数（便于单元测试）：决定守护进程是否需要重新拉起客户端
 */
function evaluateWatchdogAction({ pidAlive, lockState, relaunchCount, maxRelaunches = 8 }) {
  if (!lockState) return 'exit_no_state';
  if (lockState.gracefulQuit) return 'exit_graceful';
  if (!lockState.locked) return 'exit_unlocked';
  if (pidAlive) return 'wait';
  if (relaunchCount >= maxRelaunches) return 'exit_limit';
  return 'relaunch';
}

function spawnDetachedClient(clientExec, clientArgs = []) {
  if (!clientExec || !fs.existsSync(clientExec)) return null;
  const finalArgs = [...clientArgs];
  if (!finalArgs.includes('--watchdog-relaunched')) {
    finalArgs.push('--watchdog-relaunched');
  }
  const child = spawn(clientExec, finalArgs, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
  return child.pid || null;
}

function runMonitorMode(opts) {
  let targetPid = opts.monitorPid;
  let relaunchCount = 0;

  const timer = setInterval(() => {
    const state = readLockState(opts.lockFile);
    const pidAlive = isProcessAlive(targetPid);
    const action = evaluateWatchdogAction({ pidAlive, lockState: state, relaunchCount });

    if (action === 'wait') return;
    if (action === 'relaunch') {
      relaunchCount += 1;
      if (opts.dryRun) {
        process.stdout.write(JSON.stringify({ event: 'watchdog_relaunch_dry_run', relaunchCount }) + '\n');
        clearInterval(timer);
        process.exit(0);
        return;
      }
      const newPid = spawnDetachedClient(opts.clientExec, opts.clientArgs);
      if (newPid) {
        targetPid = newPid;
        try {
          fs.writeFileSync(
            opts.lockFile,
            JSON.stringify({ ...(state || {}), pid: newPid, relaunchedAt: new Date().toISOString() }),
            'utf8',
          );
        } catch {
          // ignore
        }
      }
      return;
    }

    clearInterval(timer);
    process.exit(0);
  }, opts.pollMs);
}

async function runAgentMode(opts) {
  const serverUrl = opts.serverUrl || 'http://127.0.0.1:8780';
  const mac = selectPrimaryMacAddress(os.networkInterfaces()) || '';
  const guard = createSystemGuardController({
    dryRunPower: opts.dryRun,
    onEvent: (ev) => {
      if (ev.event === 'emergency_unlock') {
        guard.unlockAll();
      }
    },
  });

  let seatNo = opts.seatNo;
  let backoffMs = 1500;

  async function identifySeat() {
    if (seatNo > 0) return seatNo;
    try {
      const res = await fetch(`${serverUrl}/api/v1/seats/identify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mac_address: mac || undefined }),
      });
      if (res.ok) {
        const j = await res.json();
        if (j && j.seat_no) seatNo = Number(j.seat_no);
      }
    } catch {
      // retry later
    }
    return seatNo;
  }

  async function connectLoop() {
    await identifySeat();
    const wsUrl = serverUrl.replace(/^http/i, 'ws') + `/ws?role=agent${seatNo ? `&seat_no=${seatNo}` : ''}${mac ? `&mac=${encodeURIComponent(mac)}` : ''}`;
    if (typeof WebSocket !== 'function') {
      console.error('当前运行环境缺少全局 WebSocket（需 Node 22+ / Electron 35+）');
      process.exit(1);
    }

    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => {
      backoffMs = 1500;
      ws.send(
        JSON.stringify({
          type: 'agent_register',
          seat_no: seatNo || undefined,
          mac_address: mac || undefined,
          hostname: os.hostname(),
          guard: guard.getStatus(),
        }),
      );
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || '{}'));
        const event = String(msg.event || '');
        if (event === 'launch_client') {
          if (opts.clientExec && fs.existsSync(opts.clientExec) && !opts.dryRun) {
            spawnDetachedClient(opts.clientExec, opts.clientArgs);
          }
        } else if (event === 'black_screen') {
          guard.setState({ blackScreen: Boolean(msg.enabled), message: msg.message || '' });
        } else if (event === 'input_lock') {
          guard.setState({ inputLocked: Boolean(msg.locked) });
        } else if (event === 'focus_lock') {
          guard.setState({ keysLocked: Boolean(msg.locked) });
        } else if (event === 'session_ended') {
          guard.unlockAll();
        } else if (event === 'power_action') {
          guard.executePower(String(msg.mode || ''), Number(msg.delay_s || 10));
        }
      } catch {
        // ignore malformed message
      }
    });

    const scheduleReconnect = () => {
      setTimeout(() => {
        backoffMs = Math.min(15000, Math.round(backoffMs * 1.5));
        void connectLoop();
      }, backoffMs);
    };

    ws.addEventListener('close', scheduleReconnect);
    ws.addEventListener('error', () => {
      try { ws.close(); } catch { }
    });
  }

  process.on('SIGINT', () => { guard.stop(); process.exit(0); });
  process.on('SIGTERM', () => { guard.stop(); process.exit(0); });
  await connectLoop();
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.agentMode) {
    void runAgentMode(opts);
  } else if (opts.monitorPid > 0 && opts.lockFile) {
    runMonitorMode(opts);
  }
}

module.exports = {
  parseArgs,
  isProcessAlive,
  readLockState,
  evaluateWatchdogAction,
};
