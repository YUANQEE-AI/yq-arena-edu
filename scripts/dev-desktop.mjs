import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const desktopDir = path.join(rootDir, 'apps', 'desktop');
const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const electronBin = path.join(
  desktopDir,
  'node_modules',
  '.bin',
  isWin ? 'electron.cmd' : 'electron',
);

if (!fs.existsSync(electronBin)) {
  console.error('未检测到 Electron 依赖，请先执行：pnpm desktop:install');
  process.exit(1);
}

const serverPort = Number(process.env.PORT ?? 8780);
const clientPort = Number(process.env.VITE_PORT ?? 5173);
const serverUrl = `http://127.0.0.1:${serverPort}`;
const clientUrl = `http://127.0.0.1:${clientPort}`;

const children = [];

function spawnManaged(cmd, args, opts = {}) {
  const proc = spawn(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    ...opts,
  });
  children.push(proc);
  return proc;
}

function cleanup() {
  for (const proc of children) {
    if (!proc || proc.killed) continue;
    try {
      if (isWin && proc.pid) {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      // ignore
    }
  }
}

async function waitForHttp(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

spawnManaged(pnpmCmd, ['--filter', '@yq-edu/server', 'dev']);
spawnManaged(pnpmCmd, ['--filter', '@yq-edu/client', 'dev']);

const [srvReady, cliReady] = await Promise.all([
  waitForHttp(`${serverUrl}/api/v1/discovery`),
  waitForHttp(clientUrl),
]);

if (!srvReady || !cliReady) {
  console.error('等待本地开发服务启动超时，请检查端口 8780 / 5173 是否被占用。');
  cleanup();
  process.exit(1);
}

console.log(`正在启动桌面客户端（Web 热更新地址：${clientUrl}，后端地址：${serverUrl}）...`);
const desktopProc = spawnManaged(npmCmd, ['--prefix', 'apps/desktop', 'start'], {
  env: {
    ...process.env,
    YQ_CLIENT_URL: clientUrl,
    YQ_SERVER_URL: serverUrl,
  },
});

desktopProc.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});
