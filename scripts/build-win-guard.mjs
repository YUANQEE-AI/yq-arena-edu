import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcFile = path.join(rootDir, 'apps/desktop-tauri/native/win-system-guard.cs');
const outFile = path.join(rootDir, 'apps/desktop-tauri/src-tauri/resources/native/yq-system-guard.exe');

function findCscExe() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

if (process.platform !== 'win32') {
  console.log('ℹ️ 当前非 Windows 平台，跳过编译 Win32 系统守护助手 yq-system-guard.exe。');
  process.exit(0);
}

const csc = findCscExe();
if (!csc) {
  console.error('❌ 未找到 .NET Framework csc.exe，无法编译 yq-system-guard.exe。');
  process.exit(1);
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
execFileSync(
  csc,
  [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
    `/out:${outFile}`,
    srcFile,
  ],
  { stdio: 'inherit' },
);

// 非破坏性冒烟自检：验证 JSON-line status + dry-run power + quit 协议闭环
const probe = spawnSync(outFile, ['--dry-run-power'], {
  input: '{"cmd":"status"}\n{"cmd":"power","mode":"reboot","delay_s":15}\n{"cmd":"quit"}\n',
  encoding: 'utf8',
  timeout: 8000,
});

if (probe.status !== 0) {
  console.error('❌ yq-system-guard.exe 冒烟测试失败:', probe.stderr || probe.stdout);
  process.exit(1);
}

const lines = probe.stdout
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const hasReady = lines.some((m) => m.event === 'ready' && m.ok === true);
const hasDryPower = lines.some((m) => m.event === 'power_result' && m.ok === true && m.dry_run === true);
if (!hasReady || !hasDryPower) {
  console.error('❌ yq-system-guard.exe 协议校验未通过:', lines);
  process.exit(1);
}

const stat = fs.statSync(outFile);
console.log(`✅ Windows 底层守护助手编译并通过自检：${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
