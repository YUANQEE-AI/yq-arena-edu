/**
 * 正式商业版内置校内服务器守护模块（Host Mode）
 * - 利用 Electron 自身内置的 Node.js 22 + node:sqlite（ELECTRON_RUN_AS_NODE=1），无需客户电脑预装 Node/pnpm/Git
 * - 支持两种部署模式：
 *     1) host（校内主机 / 教师主机 / 单机一体版）：随应用启动本地校内服务器（0.0.0.0:8780 + UDP 41234），
 *        同局域网其他学生机（客户端或浏览器）均可直连使用。
 *     2) client（教室机位纯客户端模式）：不启动本地服务器，自动通过局域网发现或手工地址连接校内主机。
 * - 默认以正式商业模式（YQ_MODE=production）运行：无默认密码、无体验包、按本机硬件序列号验签正版授权。
 */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VIRTUAL_IFACE_PATTERN =
  /clash|flclash|mihomo|meta|wintun|tun\b|tap\b|vethernet|wsl|docker|vmware|virtualbox|vbox|tailscale|zerotier|wireguard|wg\d|utun|loopback|hamachi|npcap|hyper-v/i;

function getPreferredLanIp() {
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, items] of Object.entries(ifaces)) {
    const isVirtual = VIRTUAL_IFACE_PATTERN.test(name);
    for (const item of items || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      let score = 0;
      if (item.address.startsWith('192.168.') || item.address.startsWith('10.')) score += 100;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(item.address)) score += 90;
      if (!isVirtual) score += 50;
      if (!item.address.startsWith('198.18.') && !item.address.startsWith('169.254.')) score += 40;
      if (item.mac && item.mac !== '00:00:00:00:00:00') score += 20;
      list.push({ ip: item.address, score });
    }
  }
  list.sort((a, b) => b.score - a.score);
  return list[0]?.ip || '127.0.0.1';
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function extractFirstRunOtp(dataDir) {
  const otpPath = path.join(dataDir, 'FIRST_RUN_SETUP_PASSWORD.txt');
  try {
    if (!fs.existsSync(otpPath)) return null;
    const text = fs.readFileSync(otpPath, 'utf8');
    const m = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(text);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

async function checkServerHealth(baseUrl, timeoutMs = 1000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/v1/discovery`, { signal: controller.signal });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.service === 'yq-arena-os-edu');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function createEmbeddedServerManager({
  app,
  cliMode = '',
  cliDataDir = '',
  demoFlag = false,
  port = 8780,
}) {
  const userDataDir = app.getPath('userData');
  const configFile = path.join(userDataDir, 'desktop-config.json');
  const dataDir = cliDataDir
    ? path.resolve(cliDataDir)
    : process.env.YQ_DATA_DIR
      ? path.resolve(process.env.YQ_DATA_DIR)
      : path.join(userDataDir, 'server-data');

  const resolveServerBundle = () => {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'server-dist', 'server.cjs') : null,
      path.resolve(__dirname, '../server-dist/server.cjs'),
    ].filter(Boolean);
    return candidates.find((p) => fs.existsSync(p)) || null;
  };

  const resolveStaticClientDir = () => {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'client-dist') : null,
      path.resolve(__dirname, '../client-dist'),
      path.resolve(__dirname, '../../client/dist'),
    ].filter(Boolean);
    return candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) || null;
  };

  const resolveInstallerDefaultMode = () => {
    const modeFile = process.resourcesPath
      ? path.join(process.resourcesPath, 'deployment-mode.json')
      : null;
    const parsed = modeFile ? readJsonSafe(modeFile) : null;
    return parsed?.mode === 'client' ? 'client' : 'host';
  };

  const loadMode = () => {
    if (cliMode === 'client' || cliMode === 'host') return cliMode;
    if (process.env.YQ_DESKTOP_MODE === 'client' || process.env.YQ_DESKTOP_MODE === 'host') {
      return process.env.YQ_DESKTOP_MODE;
    }
    const saved = readJsonSafe(configFile);
    if (saved?.mode === 'client' || saved?.mode === 'host') return saved.mode;
    return resolveInstallerDefaultMode();
  };

  let mode = loadMode();
  let child = null;
  let managedByUs = false;
  let lastError = null;
  const localUrl = `http://127.0.0.1:${port}`;

  const saveMode = (nextMode) => {
    mode = nextMode === 'client' ? 'client' : 'host';
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const prev = readJsonSafe(configFile) || {};
      fs.writeFileSync(configFile, JSON.stringify({ ...prev, mode }, null, 2), 'utf8');
    } catch {
      // ignore write error
    }
  };

  const stop = async () => {
    if (!child) {
      managedByUs = false;
      return;
    }
    const proc = child;
    child = null;
    managedByUs = false;
    try {
      if (process.platform === 'win32' && proc.pid) {
        execFileSync('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      // ignore if already exited
    }
  };

  const startIfHost = async () => {
    lastError = null;
    const bundlePath = resolveServerBundle();
    if (mode !== 'host' || !bundlePath) {
      return getStatus();
    }

    // 若本机 8780 已有 YQ Arena OS 服务端在运行（如开发模式或已运行实例），直接复用不冲突
    if (await checkServerHealth(localUrl, 700)) {
      return getStatus();
    }

    if (child && !child.killed) {
      return getStatus();
    }

    fs.mkdirSync(dataDir, { recursive: true });
    const staticDir = resolveStaticClientDir();
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      HOST: '0.0.0.0',
      YQ_MODE: demoFlag || process.env.YQ_MODE === 'demo' ? 'demo' : 'production',
      YQ_DATA_DIR: dataDir,
      // 默认接入官网总部总控端；校方管理员可在界面一键切换为纯离线模式（SQLite 持久化覆盖）
      YQ_HQ_API_URL: process.env.YQ_HQ_API_URL || 'https://edu.arena.yuanqee.cn/master/api/v1',
      ...(staticDir ? { YQ_STATIC_CLIENT_DIR: staticDir } : {}),
    };

    const proc = spawn(process.execPath, [bundlePath], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child = proc;
    managedByUs = true;

    let stderrBuf = '';
    proc.stderr?.on('data', (chunk) => {
      stderrBuf = (stderrBuf + String(chunk)).slice(-2000);
    });
    proc.on('exit', (code) => {
      if (child === proc) {
        child = null;
        managedByUs = false;
        if (code && code !== 0) {
          lastError = stderrBuf.trim() || `内置校内服务端异常退出（代码 ${code}）`;
        }
      }
    });

    // 等待内置服务端监听就绪（最长 12 秒）
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (await checkServerHealth(localUrl, 500)) {
        lastError = null;
        break;
      }
      if (!child) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    return getStatus();
  };

  const getStatus = async () => {
    const bundlePath = resolveServerBundle();
    const running =
      mode === 'host'
        ? Boolean((child && !child.killed) || (await checkServerHealth(localUrl, 500)))
        : false;
    const lanIp = getPreferredLanIp();
    return {
      mode,
      bundledServerAvailable: Boolean(bundlePath),
      running,
      managedByUs,
      port,
      localUrl,
      lanUrl: `http://${lanIp}:${port}`,
      dataDir,
      firstRunOtp: mode === 'host' ? extractFirstRunOtp(dataDir) : null,
      lastError,
    };
  };

  const setDeploymentMode = async (nextMode) => {
    saveMode(nextMode);
    if (mode === 'client') {
      await stop();
    } else {
      await startIfHost();
    }
    return getStatus();
  };

  return {
    getMode: () => mode,
    startIfHost,
    stop,
    getStatus,
    setDeploymentMode,
  };
}

module.exports = {
  createEmbeddedServerManager,
  extractFirstRunOtp,
};
