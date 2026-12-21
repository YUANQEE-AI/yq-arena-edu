import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function run(cmd, env) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, { cwd: rootDir, stdio: 'inherit', ...(env ? { env: { ...process.env, ...env } } : {}) });
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

function auditResourcesDir(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor-private' || entry.name === 'vendor-secrets' || entry.name === 'sample-packages') {
        throw new Error(`安全审计失败：发布目录禁止包含敏感目录 ${full}`);
      }
      auditResourcesDir(full);
    } else if (/private\.pem$/i.test(entry.name) || /\.yqlic\.json$/i.test(entry.name)) {
      throw new Error(`安全审计失败：发布目录禁止包含私钥或示例授权文件 ${full}`);
    }
  }
}

console.log('══════════════════════════════════════════════════════════════');
console.log('  YQ Arena OS 教育版 · Windows 正式商业版打包与安全审计流程');
console.log('══════════════════════════════════════════════════════════════');

// 1. 全量编译所有工作区包与前端（强制相对路径构建，确保 Electron file:// 加载资源零白屏）
run(`${pnpmCmd} build`, { VITE_ELECTRON_BUILD: '1' });

// 2. 编译并冒烟自检 Windows 系统级守护助手
run('node scripts/build-win-guard.mjs');

// 3. 打包独立内置校内服务端（自动校验已内嵌厂商公钥且零私钥泄漏）
run('node scripts/bundle-desktop-server.mjs');

// 4. 清理旧版本安装包产物，确保 SHA256SUMS.txt 仅包含本次发版
const distDir = path.join(rootDir, 'apps/desktop/dist-installers');
if (fs.existsSync(distDir)) {
  for (const name of fs.readdirSync(distDir)) {
    if (/^YQ-Arena-OS-Edu-Setup-.*\.(exe|blockmap)$/i.test(name)) {
      fs.unlinkSync(path.join(distDir, name));
    }
  }
}

// 5. 构建 Windows NSIS 正式商业安装包
run(`${npmCmd} --prefix apps/desktop run dist:win`);

// 6. 审计打包输出目录，确保不含任何厂商私钥或示例授权文件
const unpackedResources = path.join(rootDir, 'apps/desktop/dist-installers/win-unpacked/resources');
auditResourcesDir(unpackedResources);

const serverBundleOut = path.join(unpackedResources, 'server-dist/server.cjs');
const clientIndexOut = path.join(unpackedResources, 'client-dist/index.html');
const guardExeOut = path.join(unpackedResources, 'native/yq-system-guard.exe');
if (!fs.existsSync(serverBundleOut)) {
  throw new Error(`构建校验失败：缺少内置服务端产物 ${serverBundleOut}`);
}
if (!fs.existsSync(clientIndexOut)) {
  throw new Error(`构建校验失败：缺少客户端静态资源 ${clientIndexOut}`);
}
const clientIndexHtml = fs.readFileSync(clientIndexOut, 'utf8');
if (/(?:src|href)=["']\/assets\//i.test(clientIndexHtml)) {
  throw new Error('构建校验失败：client-dist/index.html 含绝对根路径 /assets/，会导致 Electron file:// 模式白屏，请使用 VITE_ELECTRON_BUILD=1 重新构建');
}
if (!fs.existsSync(guardExeOut)) {
  throw new Error(`构建校验失败：缺少 Windows 系统守护助手 ${guardExeOut}`);
}

// 7. 生成交付校验文件 SHA256SUMS.txt
const installers = fs
  .readdirSync(distDir)
  .filter((f) => /^YQ-Arena-OS-Edu-Setup-.*\.exe$/i.test(f))
  .sort();
if (installers.length === 0) {
  throw new Error('未找到生成的 Windows NSIS 安装包 (.exe)');
}

const lines = installers.map((name) => {
  const full = path.join(distDir, name);
  const digest = sha256File(full);
  const mb = (fs.statSync(full).size / (1024 * 1024)).toFixed(2);
  console.log(`\n📦 安装包就绪：${full}`);
  console.log(`   大小：${mb} MB | SHA-256：${digest}`);
  return `${digest}  ${name}`;
});
const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, lines.join('\n') + '\n', 'utf8');
console.log(`✅ 校验清单已生成：${sumsPath}`);
console.log('✅ 安全审计通过：安装包仅含厂商验签公钥，零私钥/零测试授权，默认正式商业模式。');
