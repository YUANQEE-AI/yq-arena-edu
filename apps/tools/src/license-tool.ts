#!/usr/bin/env node
/**
 * SV-16 元企内部离线授权签发与发布密钥管理工具（yq-license-tool）
 * ⚠️ 此工具仅供厂商离线环境使用，严禁随客户安装包一起分发！
 *
 * 命令：
 *   keygen           生成/初始化厂商发布用 Ed25519 密钥对（私钥存入 vendor-secrets/，公钥写入服务端内嵌模块）
 *   issue            按客户设备序列号签发正式或试用 .yqlic.json 授权文件，并记录 JSONL 追溯台账
 *   ledger           查看历史签发台账
 *   generate-samples 兼容测试模式示例生成
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalJson,
  LicensePayloadSchema,
  normalizeLocale,
  VoucherPayloadSchema,
  type LicensePayload,
  type LicenseType,
  type VoucherPayload,
} from '@yq-edu/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const releaseSecretDir = path.join(rootDir, 'vendor-secrets');
const releasePrivPath = path.join(releaseSecretDir, 'vendor_ed25519_private.pem');
const releasePubPath = path.join(releaseSecretDir, 'vendor_ed25519_public.pem');
const embeddedPubTsPath = path.join(rootDir, 'apps/server/src/vendor-public-key.ts');

const demoKeyDir = path.join(rootDir, 'data/server/vendor-private');
const demoPubPath = path.join(rootDir, 'data/server/yq_vendor_public.pem');
const ledgerPath = path.join(rootDir, 'data/vendor-ledger/issuance-ledger.jsonl');
const outDir = path.join(rootDir, 'data/issued-licenses');

function writeEmbeddedPublicKeyTs(pubPem: string): void {
  const escaped = pubPem.trim().replace(/`/g, '\\`');
  const content = `/**
 * 元企科技官方发布 Ed25519 验签公钥（只读内嵌于商业版校内服务端）
 * - 商业版客户端/校内服务端仅持有此公钥用于校验 .yqlic.json / .yqpack.json / .yqupd.json
 * - 对应的 Ed25519 私钥仅保存在厂商离线环境 vendor-secrets/vendor_ed25519_private.pem（严禁打包分发）
 * - 可通过 bun run tools:keygen 重新轮换生成发布密钥对
 */
export const EMBEDDED_VENDOR_PUBLIC_KEY_PEM = \`${escaped}
\`;
`;
  fs.writeFileSync(embeddedPubTsPath, content, 'utf8');
}

function generateReleaseKeyPair(force = false): { priv: string; pub: string; created: boolean } {
  fs.mkdirSync(releaseSecretDir, { recursive: true });
  if (!force && fs.existsSync(releasePrivPath) && fs.existsSync(releasePubPath)) {
    const priv = fs.readFileSync(releasePrivPath, 'utf8');
    const pub = fs.readFileSync(releasePubPath, 'utf8');
    writeEmbeddedPublicKeyTs(pub);
    return { priv, pub, created: false };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  fs.writeFileSync(releasePrivPath, priv, { mode: 0o600 });
  fs.writeFileSync(releasePubPath, pub, { mode: 0o644 });
  writeEmbeddedPublicKeyTs(pub);
  return { priv, pub, created: true };
}

function loadSigningKey(useDemoKey: boolean): { priv: string; pub: string; keySource: string } {
  if (!useDemoKey) {
    if (fs.existsSync(releasePrivPath) && fs.existsSync(releasePubPath)) {
      return {
        priv: fs.readFileSync(releasePrivPath, 'utf8'),
        pub: fs.readFileSync(releasePubPath, 'utf8'),
        keySource: releasePrivPath,
      };
    }
    const created = generateReleaseKeyPair(false);
    return { priv: created.priv, pub: created.pub, keySource: releasePrivPath };
  }
  fs.mkdirSync(demoKeyDir, { recursive: true });
  fs.mkdirSync(path.dirname(demoPubPath), { recursive: true });
  const privFile = path.join(demoKeyDir, 'vendor_ed25519_private.pem');
  if (fs.existsSync(privFile) && fs.existsSync(demoPubPath)) {
    return {
      priv: fs.readFileSync(privFile, 'utf8'),
      pub: fs.readFileSync(demoPubPath, 'utf8'),
      keySource: privFile,
    };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  fs.writeFileSync(privFile, priv, { mode: 0o600 });
  fs.writeFileSync(demoPubPath, pub, { mode: 0o644 });
  return { priv, pub, keySource: privFile };
}

function appendLedger(entry: Record<string, unknown>) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.appendFileSync(ledgerPath, JSON.stringify(entry) + '\n', 'utf8');
}

function parseArgs(argv: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      map[k] = v;
    }
  }
  return map;
}

function formatDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const [, , cmd, ...rest] = process.argv;
const args = parseArgs(rest);

if (cmd === 'keygen') {
  const force = args.force === 'true';
  const res = generateReleaseKeyPair(force);
  const pubFingerprint = crypto.createHash('sha256').update(res.pub).digest('hex').slice(0, 16).toUpperCase();
  console.log(res.created ? '✅ 已生成新的厂商发布 Ed25519 密钥对：' : 'ℹ️ 已存在厂商发布密钥对（已同步内嵌公钥；加 --force 可强制轮换）：');
  console.log(`   私钥（严禁外泄/严禁打包）：${releasePrivPath}`);
  console.log(`   公钥（已自动写入服务端）：  ${embeddedPubTsPath}`);
  console.log(`   公钥指纹（SHA-256 前16位）：${pubFingerprint}`);
} else if (cmd === 'issue') {
  const useDemoKey = args.demo === 'true';
  const { priv, keySource } = loadSigningKey(useDemoKey);
  const serial = (args.serial ?? '').trim();
  if (!serial) {
    console.error('❌ 请通过 --serial 指定目标校内服务器的设备序列号（例如 --serial YQSRV-8F3A-C219）');
    process.exit(1);
  }
  const school = args.school ?? '示例学校';
  const venue = args.venue ?? '信息科技教室 1';
  const licType = (args.type ?? 'perpetual') as LicenseType;
  if (!['perpetual', 'subscription', 'metered', 'demo'].includes(licType)) {
    console.error('❌ --type 仅支持 perpetual | subscription | metered | demo');
    process.exit(1);
  }
  const seats = Number(args.seats ?? 45);
  const teachers = Number(args.teachers ?? 3);
  const defaultPacks =
    licType === 'demo'
      ? 'PACK-BASE-1.0,PACK-SCN-PARK-1.0,PACK-BOT-MICRODUCK-1.0,PACK-BOT-FENGHUOLUN-1.0,PACK-CAMPUS-CUSTOM-1.0'
      : 'PACK-BASE-1.0';
  const packIds = (args.packs ?? defaultPacks)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const now = new Date();
  const trialDays = args['trial-days'] ? Number(args['trial-days']) : 0;
  const start = args.start ?? formatDateIso(now);
  const defaultDays = licType === 'demo' ? 90 : trialDays > 0 ? trialDays : 365;
  const end =
    args.end ??
    formatDateIso(new Date(now.getTime() + defaultDays * 24 * 60 * 60 * 1000));
  const expireAt =
    args.expire ??
    (licType === 'subscription' || licType === 'demo' ? end : null);
  const watermarkText =
    licType === 'demo'
      ? (args.watermark ?? `演示专用 · ${school}授权演示`)
      : (args.watermark ?? null);
  const countryCode = (args.country ?? 'CN').toUpperCase();
  const locale = normalizeLocale(args.locale ? String(args.locale) : 'zh-CN');
  const defaultSku =
    licType === 'subscription'
      ? 'EDU-S1'
      : licType === 'metered'
        ? 'EDU-Y1'
        : licType === 'demo'
          ? 'DEMO-KIT'
          : 'EDU-H1';
  const sku = args.sku ?? defaultSku;
  const licId =
    args.id ??
    `${sku.replace(/[^A-Z0-9]/g, '')}-${now.getFullYear()}-${String(crypto.randomInt(100000, 999999))}`;
  const defaultTierLabel =
    licType === 'subscription'
      ? '0 押金轻量年租版（EDU-S1）'
      : licType === 'metered'
        ? '研学与 430 课后计次版（EDU-Y1）'
        : licType === 'demo'
          ? '代理商便携演示盒（DEMO-KIT · 90天）'
          : trialDays > 0
            ? `科创教室（${trialDays}天试用）`
            : '科创教室 45 席永久买断版（EDU-H1）';
  const tierLabel = args['tier-label'] ?? defaultTierLabel;

  const payload: LicensePayload = LicensePayloadSchema.parse({
    license_id: licId,
    school_name: school,
    venue_name: venue,
    server_serial: serial,
    tier: 'maker_classroom',
    tier_label: tierLabel,
    modes: ['guided'],
    student_seats: seats,
    teacher_accounts: teachers,
    packs: packIds.map((pid) => ({ pack_id: pid, version: '2.0.0' })),
    service_start_date: start,
    service_end_date: end,
    issued_at: now.toISOString(),
    license_type: licType,
    sku,
    expire_at: expireAt,
    watermark_text: watermarkText,
    meter_enabled: licType === 'metered',
    country_code: countryCode,
    locale,
    enabled_packs: packIds,
    service_until: end,
  });

  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), priv).toString('base64');
  const signed = { format: 'yq-license-v2' as const, payload, signature: sig };

  fs.mkdirSync(outDir, { recursive: true });
  const target = args.out ? path.resolve(args.out) : path.join(outDir, `${licId}_${serial}.yqlic.json`);
  fs.writeFileSync(target, JSON.stringify(signed, null, 2), 'utf8');

  appendLedger({
    timestamp: now.toISOString(),
    action: `issue_${licType}_license`,
    operator: args.operator ?? 'yq-ops',
    license_id: licId,
    license_type: licType,
    sku,
    server_serial: serial,
    school_name: school,
    venue_name: venue,
    seats,
    teachers,
    packs: packIds,
    expire_at: expireAt,
    country_code: countryCode,
    locale,
    service_start_date: start,
    service_end_date: end,
    key_source: path.basename(keySource),
    output_file: target,
    sha256: crypto.createHash('sha256').update(JSON.stringify(signed)).digest('hex'),
  });

  console.log(`✅ 已签发 V2.0 离线授权文件：${target}`);
  console.log(`   授权编号：${licId} | 模式：${licType} (${sku}) | 类型：${tierLabel}`);
  console.log(`   绑定序列号：${serial} | 学校：${school}（${venue}）| 区域：${countryCode}/${locale}`);
  console.log(`   席位：${seats} | 教师：${teachers} | 服务期：${start} ~ ${end}${expireAt ? ` | 到期锁机：${expireAt}` : ''}`);
  if (watermarkText) console.log(`   演示水印：${watermarkText}`);
  console.log(`   已写入追溯台账：${ledgerPath}`);
} else if (cmd === 'voucher') {
  const useDemoKey = args.demo === 'true';
  const { priv, keySource } = loadSigningKey(useDemoKey);
  const serial = (args.serial ?? '').trim();
  const points = Number(args.points ?? 1000);
  if (!serial) {
    console.error('❌ 请通过 --serial 指定目标服务器设备序列号（例如 --serial YQSRV-8F3A-C219）');
    process.exit(1);
  }
  if (!Number.isInteger(points) || points <= 0) {
    console.error('❌ --points 必须为正整数（标准档：500 / 1000 / 3000）');
    process.exit(1);
  }
  const now = new Date();
  const voucherId =
    args.id ?? `YQV-${now.getFullYear()}-${String(points)}P-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const tierLabel = args.label ?? `${points} 点离线加密充值包`;
  const payload: VoucherPayload = VoucherPayloadSchema.parse({
    voucher_id: voucherId,
    server_serial: serial,
    points,
    tier_label: tierLabel,
    issued_at: now.toISOString(),
  });
  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), priv).toString('base64');
  const signed = { format: 'yq-voucher-v1' as const, payload, signature: sig };
  fs.mkdirSync(outDir, { recursive: true });
  const target = args.out ? path.resolve(args.out) : path.join(outDir, `${voucherId}_${serial}.yqvoucher.json`);
  fs.writeFileSync(target, JSON.stringify(signed, null, 2), 'utf8');
  appendLedger({
    timestamp: now.toISOString(),
    action: 'issue_meter_voucher',
    operator: args.operator ?? 'yq-ops',
    voucher_id: voucherId,
    server_serial: serial,
    points,
    key_source: path.basename(keySource),
    output_file: target,
    sha256: crypto.createHash('sha256').update(JSON.stringify(signed)).digest('hex'),
  });
  console.log(`✅ 已签发防重放离线点卡充值包：${target}`);
  console.log(`   点卡编号：${voucherId} | 绑定序列号：${serial} | 充值点数：${points} 点`);
  console.log(`   已写入追溯台账：${ledgerPath}`);
} else if (cmd === 'ledger') {
  if (!fs.existsSync(ledgerPath)) {
    console.log('暂无签发记录。');
  } else {
    const lines = fs.readFileSync(ledgerPath, 'utf8').trim().split('\n').filter(Boolean);
    console.log(`共 ${lines.length} 条签发记录：`);
    for (const l of lines) {
      const e = JSON.parse(l);
      if (e.voucher_id) {
        console.log(`- [${e.timestamp}] ${e.voucher_id} -> ${e.server_serial} (充值点卡, ${e.points} 点)`);
      } else {
        console.log(`- [${e.timestamp}] ${e.license_id} -> ${e.server_serial} (${e.school_name}, ${e.seats} 席位)`);
      }
    }
  }
} else if (cmd === 'generate-samples') {
  const { priv } = loadSigningKey(true);
  const sampleOut = path.join(rootDir, 'data/issued-licenses');
  fs.mkdirSync(sampleOut, { recursive: true });
  const payload: LicensePayload = LicensePayloadSchema.parse({
    license_id: 'YQEDU-2027-000888',
    school_name: '香洲区暨大未来小学',
    venue_name: '信息科技教室 1',
    server_serial: 'YQSRV-24A7-0091',
    tier: 'maker_classroom',
    tier_label: '科创教室（45席全包扩展）',
    modes: ['guided'],
    student_seats: 45,
    teacher_accounts: 3,
    packs: [
      { pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' },
      { pack_id: 'PACK-SCN-PARK-1.0', version: '2.0.0', name: '公园巡检场景课程包' },
      { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '2.0.0', name: 'YQ MicroDuck 机型课程包' },
      { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '2.0.0', name: 'YQ 风火轮机器人机型课程包' },
      { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '2.0.0', name: '校园专属场景包' },
    ],
    service_start_date: '2026-09-01',
    service_end_date: '2028-08-31',
    issued_at: new Date().toISOString(),
    license_type: 'perpetual',
    sku: 'EDU-H1',
    country_code: 'CN',
    locale: 'zh-CN',
  });
  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), priv).toString('base64');
  const out = path.join(sampleOut, 'sample_full_expansion.yqlic.json');
  fs.writeFileSync(out, JSON.stringify({ format: 'yq-license-v2', payload, signature: sig }, null, 2), 'utf8');
  appendLedger({ timestamp: new Date().toISOString(), action: 'generate_sample', license_id: payload.license_id, server_serial: payload.server_serial, school_name: payload.school_name, seats: 45 });
  console.log(`✅ 已生成示例扩展授权：${out}`);
} else {
  console.log(`用法（PRD V2.0）：
  bun run tools:keygen [--force]
  bun run tools:issue -- --serial YQSRV-XXXX-XXXX --type perpetual --school "暨大未来小学" --venue "科创教室1" --seats 45 --teachers 3
  bun run tools:issue -- --serial YQSRV-XXXX-XXXX --type subscription --expire 2027-12-31 --school "某某小学" --seats 45
  bun run tools:issue -- --serial YQSRV-XXXX-XXXX --type metered --school "某研学基地" --seats 45
  bun run tools:issue -- --serial YQSRV-XXXX-XXXX --type demo --watermark "演示专用 · 珠海某某科技授权演示"
  bun run tools:voucher -- --serial YQSRV-XXXX-XXXX --points 1000
  bun run tools:ledger`);
}
