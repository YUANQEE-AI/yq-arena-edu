import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'apps/server/src/index.ts');
const outDir = path.join(rootDir, 'apps/desktop/server-dist');
const outFile = path.join(outDir, 'server.cjs');

function loadEsbuild() {
  const probeRoots = [
    path.join(rootDir, 'package.json'),
    path.join(rootDir, 'apps/client/package.json'),
    path.join(rootDir, 'node_modules/tsx/package.json'),
  ];
  for (const base of probeRoots) {
    if (!fs.existsSync(base)) continue;
    try {
      const req = createRequire(base);
      return req('esbuild');
    } catch {
      // try next
    }
  }
  const pnpmDir = path.join(rootDir, 'node_modules/.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const match = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'));
    if (match) {
      const req = createRequire(path.join(pnpmDir, match, 'node_modules/esbuild/package.json'));
      return req('esbuild');
    }
  }
  throw new Error('无法定位 esbuild，请先执行 pnpm install');
}

const esbuild = loadEsbuild();
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [entryFile],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  keepNames: true,
  banner: {
    js: 'const __yqImportMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  define: {
    'import.meta.url': '__yqImportMetaUrl',
  },
  alias: {
    '@yq-edu/shared': path.join(rootDir, 'packages/shared/src/index.ts'),
    '@yq-edu/sim-engine': path.join(rootDir, 'packages/sim-engine/src/index.ts'),
    '@yq-edu/curriculum': path.join(rootDir, 'packages/curriculum/src/index.ts'),
  },
  external: ['node:*', 'bufferutil', 'utf-8-validate'],
  logLevel: 'warning',
});

// 安全红线校验：商业打包产物中必须内嵌厂商验签公钥，且绝不可包含任何厂商私钥！
const bundleText = fs.readFileSync(outFile, 'utf8');
if (!bundleText.includes('BEGIN PUBLIC KEY')) {
  fs.unlinkSync(outFile);
  throw new Error('安全校验失败：打包服务端未检测到内嵌厂商 Ed25519 公钥！请先执行 pnpm tools:keygen');
}
if (bundleText.includes('BEGIN PRIVATE KEY') || bundleText.includes('BEGIN EC PRIVATE KEY')) {
  fs.unlinkSync(outFile);
  throw new Error('安全红线拦截：检测到私钥内容混入商业服务端打包产物，已立即删除！');
}

const stat = fs.statSync(outFile);
const sha256 = crypto.createHash('sha256').update(bundleText).digest('hex');
console.log(`✅ 独立商业版校内服务端打包完成：${outFile}`);
console.log(`   文件体积：${(stat.size / (1024 * 1024)).toFixed(2)} MB | SHA-256：${sha256.slice(0, 16)}...`);
console.log('   安全自检：已内嵌厂商 Ed25519 验签公钥，确认零私钥泄漏。');
