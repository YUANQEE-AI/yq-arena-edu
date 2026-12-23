import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tauriDir = path.join(rootDir, 'apps/desktop-tauri');
const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const cargoBin = path.join(process.env.USERPROFILE || '', '.cargo', 'bin');
const pathWithCargo = fs.existsSync(cargoBin)
  ? `${cargoBin}${path.delimiter}${process.env.PATH || ''}`
  : process.env.PATH || '';

function run(cmd, cwd = rootDir, extraEnv = {}) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, PATH: pathWithCargo, ...extraEnv },
  });
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

function auditDir(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (['vendor-private', 'vendor-secrets', 'sample-packages'].includes(entry.name)) {
        throw new Error(`安全审计失败：发布目录禁止包含敏感目录 ${full}`);
      }
      auditDir(full);
    } else if (/private\.pem$/i.test(entry.name) || /\.yqlic\.json$/i.test(entry.name) || /^node\.exe$/i.test(entry.name)) {
      throw new Error(`安全审计失败：发布目录禁止包含 ${full}`);
    }
  }
}

console.log('══════════════════════════════════════════════════════════════');
console.log('  YQ Arena OS 教育版 · Tauri 2 + 纯 Rust 服务端打包与审计流程');
console.log('══════════════════════════════════════════════════════════════');

// 1. 导出课程目录与演示预计算结果至 Rust 内嵌资源
run(`${pnpmCmd} exec tsx scripts/export-rust-catalog.mjs`);

// 2. 全量编译工作区包与前端（强制相对路径兼顾离线）
run(`${pnpmCmd} build`, rootDir, { VITE_DESKTOP_BUILD: '1' });

// 3. 编译 Windows 系统级守护助手（直出至 Tauri 资源目录）
run('node scripts/build-win-guard.mjs');

// 4. 确保 Tauri CLI 依赖已安装
if (!fs.existsSync(path.join(tauriDir, 'node_modules/@tauri-apps/cli'))) {
  run(`${npmCmd} --prefix apps/desktop-tauri install`);
}

// 5. 分别打包教师端和学生端，仅将本次构建的两份安装包放入分发目录。
const configDir = path.join(tauriDir, 'src-tauri');
const teacherConfig = JSON.parse(fs.readFileSync(path.join(configDir, 'tauri.conf.json'), 'utf8'));
const studentConfig = JSON.parse(fs.readFileSync(path.join(configDir, 'tauri.student.conf.json'), 'utf8'));
const releaseDir = path.join(tauriDir, 'target/release');
const nsisDir = path.join(releaseDir, 'bundle/nsis');
const distributionDir = path.join(tauriDir, 'dist-installers');
const architecture = process.arch === 'ia32' ? 'x86' : process.arch;
const installerName = (productName) => `${productName}_${teacherConfig.version}_${architecture}-setup.exe`;

run(`${npmCmd} --prefix apps/desktop-tauri run build`);
const teacherExe = path.join(releaseDir, 'yq-arena-desktop.exe');
const teacherBinary = fs.readFileSync(teacherExe);
try {
  run(`${npmCmd} --prefix apps/desktop-tauri run build -- --config src-tauri/tauri.student.conf.json`);
} finally {
  // The student build uses the same Cargo target before Tauri renames the binary.
  fs.writeFileSync(teacherExe, teacherBinary);
}

auditDir(path.join(releaseDir, 'resources'));
auditDir(nsisDir);
const installers = [installerName(teacherConfig.productName), installerName(studentConfig.productName)];
fs.mkdirSync(distributionDir, { recursive: true });
const lines = installers.map((name) => {
  const full = path.join(distributionDir, name);
  fs.copyFileSync(path.join(nsisDir, name), full);
  const digest = sha256File(full);
  const mb = (fs.statSync(full).size / (1024 * 1024)).toFixed(2);
  console.log(`\n📦 Tauri 2 安装包就绪：${full}`);
  console.log(`   大小：${mb} MB | SHA-256：${digest}`);
  return `${digest}  ${name}`;
});
const sumsPath = path.join(distributionDir, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, lines.join('\n') + '\n', 'utf8');
console.log(`✅ 校验清单已生成：${sumsPath}`);
console.log('✅ 安全审计通过：纯 Rust 内置校内服务端（零 node.exe），仅含厂商验签公钥，零私钥/零测试授权。');
