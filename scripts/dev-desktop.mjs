import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tauriDir = path.join(rootDir, 'apps', 'desktop-tauri');
const isWin = process.platform === 'win32';
const bunCmd = 'bun';

const tauriCliDir = path.join(tauriDir, 'node_modules', '@tauri-apps', 'cli');
if (!fs.existsSync(tauriCliDir)) {
  console.error('未检测到 Tauri 2 CLI 依赖，请先执行：bun run desktop:install');
  process.exit(1);
}

const cargoBin = path.join(process.env.USERPROFILE || '', '.cargo', 'bin');
const bunBin = path.join(process.env.USERPROFILE || '', '.bun', 'bin');
const extraBins = [bunBin, cargoBin].filter((dir) => fs.existsSync(dir));
const envPath = extraBins.length > 0
  ? `${extraBins.join(path.delimiter)}${path.delimiter}${process.env.PATH || ''}`
  : process.env.PATH || '';

const catalogPath = path.join(tauriDir, 'crates', 'yq-server', 'assets', 'catalog-bundle.json');
if (!fs.existsSync(catalogPath)) {
  execSync(`${bunCmd} x tsx scripts/export-rust-catalog.mjs`, {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, PATH: envPath },
  });
}

const clientPort = Number(process.env.VITE_PORT ?? 5173);
const clientUrl = `http://127.0.0.1:${clientPort}`;
const children = [];

function spawnManaged(cmd, args, opts = {}) {
  const { env: extraEnv, ...rest } = opts;
  const proc = spawn(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    ...rest,
    env: { ...process.env, PATH: envPath, ...(extraEnv || {}) },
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

spawnManaged(bunCmd, ['run', '--filter', '@yq-edu/client', 'dev']);

const cliReady = await waitForHttp(clientUrl);
if (!cliReady) {
  console.error(`等待前端热更新服务超时：${clientUrl}`);
  cleanup();
  process.exit(1);
}

console.log(`正在启动 Tauri 2 桌面客户端（热更新前端：${clientUrl}，内置纯 Rust 服务端自动拉起或复用 8780）...`);
const desktopProc = spawnManaged(bunCmd, ['run', '--cwd', 'apps/desktop-tauri', 'dev'], {
  env: {
    YQ_CLIENT_URL: clientUrl,
  },
});

desktopProc.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});
