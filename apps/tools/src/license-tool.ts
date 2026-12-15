#!/usr/bin/env node
/**
 * SV-16　元企内部离线授权签发工具（yq-license-tool）
 * 功能：登记服务器序列号、使用 Ed25519 私钥签发/重签离线授权文件、记录可追溯台账（JSONL）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, LicensePayloadSchema, type LicensePayload } from '@yq-edu/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const keyDir = path.join(rootDir, 'data/server/vendor-private');
const pubPath = path.join(rootDir, 'data/server/yq_vendor_public.pem');
const ledgerPath = path.join(rootDir, 'data/vendor-ledger/issuance-ledger.jsonl');
const outDir = path.join(rootDir, 'data/issued-licenses');

function ensureKeys(): { priv: string; pub: string } {
  fs.mkdirSync(keyDir, { recursive: true });
  fs.mkdirSync(path.dirname(pubPath), { recursive: true });
  const privFile = path.join(keyDir, 'vendor_ed25519_private.pem');
  if (fs.existsSync(privFile) && fs.existsSync(pubPath)) {
    return {
      priv: fs.readFileSync(privFile, 'utf8'),
      pub: fs.readFileSync(pubPath, 'utf8'),
    };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  fs.writeFileSync(privFile, priv, { mode: 0o600 });
  fs.writeFileSync(pubPath, pub, { mode: 0o644 });
  return { priv, pub };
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

const [, , cmd, ...rest] = process.argv;
const args = parseArgs(rest);

if (cmd === 'issue') {
  const { priv } = ensureKeys();
  const serial = args.serial ?? 'YQSRV-24A7-0091';
  const school = args.school ?? '香洲区暨大未来小学';
  const venue = args.venue ?? '信息科技教室 1';
  const seats = Number(args.seats ?? 20);
  const teachers = Number(args.teachers ?? 1);
  const packIds = (args.packs ?? 'PACK-BASE-1.0').split(',').map((s) => s.trim()).filter(Boolean);
  const start = args.start ?? '2026-09-01';
  const end = args.end ?? '2027-08-31';
  const licId = args.id ?? `YQEDU-2027-${String(crypto.randomInt(100000, 999999))}`;

  const payload: LicensePayload = LicensePayloadSchema.parse({
    license_id: licId,
    school_name: school,
    venue_name: venue,
    server_serial: serial,
    tier: 'maker_classroom',
    tier_label: '科创教室',
    modes: ['guided'],
    student_seats: seats,
    teacher_accounts: teachers,
    packs: packIds.map((pid) => ({ pack_id: pid, version: '1.0.0' })),
    service_start_date: start,
    service_end_date: end,
    issued_at: new Date().toISOString(),
  });

  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), priv).toString('base64');
  const signed = { format: 'yq-license-v1' as const, payload, signature: sig };

  fs.mkdirSync(outDir, { recursive: true });
  const target = args.out ? path.resolve(args.out) : path.join(outDir, `${licId}_${serial}.yqlic.json`);
  fs.writeFileSync(target, JSON.stringify(signed, null, 2), 'utf8');

  appendLedger({
    timestamp: new Date().toISOString(),
    action: 'issue_license',
    operator: args.operator ?? 'yq-ops',
    license_id: licId,
    server_serial: serial,
    school_name: school,
    seats,
    teachers,
    packs: packIds,
    service_end_date: end,
    output_file: target,
    sha256: crypto.createHash('sha256').update(JSON.stringify(signed)).digest('hex'),
  });

  console.log(`✅ 已签发离线授权文件：${target}`);
  console.log(`   授权编号：${licId} | 绑定序列号：${serial} | 席位：${seats} | 教师：${teachers}`);
  console.log(`   已写入追溯台账：${ledgerPath}`);
} else if (cmd === 'ledger') {
  if (!fs.existsSync(ledgerPath)) {
    console.log('暂无签发记录。');
  } else {
    const lines = fs.readFileSync(ledgerPath, 'utf8').trim().split('\n').filter(Boolean);
    console.log(`共 ${lines.length} 条签发记录：`);
    for (const l of lines) {
      const r = JSON.parse(l);
      console.log(`- [${r.timestamp}] ${r.license_id} -> ${r.server_serial} (${r.school_name}, ${r.seats} 席位)`);
    }
  }
} else if (cmd === 'generate-samples') {
  const { priv } = ensureKeys();
  const sampleOut = path.join(rootDir, 'data/issued-licenses');
  fs.mkdirSync(sampleOut, { recursive: true });
  const payload: LicensePayload = {
    license_id: 'YQEDU-2027-000888',
    school_name: '香洲区暨大未来小学',
    venue_name: '信息科技教室 1',
    server_serial: 'YQSRV-24A7-0091',
    tier: 'maker_classroom',
    tier_label: '科创教室（全包扩展）',
    modes: ['guided'],
    student_seats: 40,
    teacher_accounts: 3,
    packs: [
      { pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' },
      { pack_id: 'PACK-SCN-PARK-1.0', version: '1.0.0', name: '公园巡检场景课程包' },
      { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '1.0.0', name: 'YQ MicroDuck 机型课程包' },
      { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '1.0.0', name: 'YQ 风火轮机器人机型课程包' },
      { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '1.0.0', name: '校园专属场景包' },
    ],
    service_start_date: '2026-09-01',
    service_end_date: '2028-08-31',
    issued_at: new Date().toISOString(),
  };
  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), 'utf8'), priv).toString('base64');
  const out = path.join(sampleOut, 'sample_full_expansion.yqlic.json');
  fs.writeFileSync(out, JSON.stringify({ format: 'yq-license-v1', payload, signature: sig }, null, 2), 'utf8');
  appendLedger({ timestamp: new Date().toISOString(), action: 'generate_sample', license_id: payload.license_id, server_serial: payload.server_serial, school_name: payload.school_name, seats: 40 });
  console.log(`✅ 已生成示例扩展授权：${out}`);
} else {
  console.log(`用法：
  tsx src/license-tool.ts issue --serial YQSRV-24A7-0091 --school "某某小学" --venue "信息科技教室1" --seats 20 --teachers 1 --packs "PACK-BASE-1.0,PACK-SCN-PARK-1.0" --start 2027-01-01 --end 2027-12-31
  tsx src/license-tool.ts ledger
  tsx src/license-tool.ts generate-samples`);
}
