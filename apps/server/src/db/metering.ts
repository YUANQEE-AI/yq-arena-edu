import crypto from 'node:crypto';
import fs from 'node:fs';
import type { MeterBillingMode, SignedVoucherFile } from '@yq-edu/shared';
import { computeMeterLedgerHash, hashVoucherId, signMeterGuardState, verifySignedVoucherFile } from '../crypto.js';
import type { ArenaDatabase } from '../db.js';

export const CLOCK_ROLLBACK_TOLERANCE_MS = 10 * 60 * 1000;
const STUDY_TOUR_GRACE_WINDOW_MS = 600_000;

export interface MeterGuardState {
  server_serial: string;
  voucher_count: number;
  max_ledger_id: number;
  last_entry_hash: string;
  last_ts: string;
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface VerifyMeterParams {
  voucherRows: Array<Record<string, unknown>>;
  ledgerRows: Array<Record<string, unknown>>;
  masterKeyHex: string;
  expectedSerial: string;
  trustedKeys: string[];
  productionMode: boolean;
  /** 备份恢复场景：大于恢复前水位的账本行或新增点卡行即使在演示模式也必须携带有效厂商签名 */
  preMaxLedgerId?: number;
  preVoucherHashes?: ReadonlySet<string>;
}

/**
 * P0-2：计次点卡与账本全量防篡改校验（同时用于 checkAndTouchMonotonicClock 与备份恢复 staging 预检）
 * 1. 校验每张 meter_vouchers 的 voucher_hash、面额及 Ed25519 签名（含 server_serial 与 trustedKeys）
 * 2. 校验 meter_ledger 链式 HMAC 哈希与逐条余额守恒
 * 3. 校验每条正向入账（recharge 必须 1:1 匹配唯一已验点卡；study_tour_grace_refund 仅允许 +1 且不超过同座扣次；禁止其他正向 entry_type）
 */
export function verifyMeterVouchersAndLedger(
  params: VerifyMeterParams,
):
  | {
      ok: true;
      voucherCount: number;
      maxLedgerId: number;
      ledgerHashById: Map<number, string>;
      highestLedgerTsMs: number;
    }
  | { ok: false; code: 'E408'; reason: string } {
  const {
    voucherRows,
    ledgerRows,
    masterKeyHex,
    expectedSerial,
    trustedKeys,
    productionMode,
    preMaxLedgerId,
    preVoucherHashes,
  } = params;

  const vouchersById = new Map<
    string,
    { voucherHash: string; voucherId: string; points: number; hasVerifiedSignedJson: boolean }
  >();

  for (const row of voucherRows) {
    const voucherHash = String(row.voucher_hash ?? '').trim();
    const voucherId = String(row.voucher_id ?? '').trim();
    const points = Number(row.points);
    if (!voucherHash || !voucherId || !Number.isInteger(points) || points <= 0) {
      return { ok: false, code: 'E408', reason: `点卡记录（${voucherId || 'unknown'}）字段非法，疑似数据库篡改` };
    }
    if (!timingSafeHexEqual(hashVoucherId(voucherId), voucherHash)) {
      return { ok: false, code: 'E408', reason: `点卡 ${voucherId} 哈希校验不匹配，疑似数据库篡改` };
    }
    if (vouchersById.has(voucherId)) {
      return { ok: false, code: 'E408', reason: `点卡 ${voucherId} 存在重复记录，疑似数据库篡改` };
    }

    const rawSigned = typeof row.signed_json === 'string' ? row.signed_json.trim() : '';
    let hasVerifiedSignedJson = false;
    if (rawSigned.length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawSigned);
      } catch {
        return { ok: false, code: 'E408', reason: `点卡 ${voucherId} 签名原文 JSON 损坏，疑似数据库篡改` };
      }
      const verified = verifySignedVoucherFile(parsed, expectedSerial, trustedKeys);
      if (!verified.ok) {
        return { ok: false, code: 'E408', reason: `点卡 ${voucherId} 签名校验失败：${verified.reason}` };
      }
      if (
        verified.voucher.payload.voucher_id !== voucherId ||
        verified.voucher.payload.points !== points ||
        verified.voucher.payload.server_serial !== expectedSerial ||
        !timingSafeHexEqual(hashVoucherId(verified.voucher.payload.voucher_id), voucherHash)
      ) {
        return { ok: false, code: 'E408', reason: `点卡 ${voucherId} 签名载荷与数据库记录不一致，疑似篡改` };
      }
      hasVerifiedSignedJson = true;
    } else if (productionMode || (preVoucherHashes !== undefined && !preVoucherHashes.has(voucherHash))) {
      return {
        ok: false,
        code: 'E408',
        reason: `点卡 ${voucherId} 缺少有效厂商数字签名（signed_json），拒绝信任`,
      };
    }

    vouchersById.set(voucherId, { voucherHash, voucherId, points, hasVerifiedSignedJson });
  }

  let prevHash = 'GENESIS';
  let runningBalance = 0;
  let maxLedgerId = 0;
  let highestLedgerTsMs = Number.NaN;
  const ledgerHashById = new Map<number, string>();
  const creditedVoucherIds = new Set<string>();
  const studyTourDeductCounts = new Map<string, number>();
  const studyTourRefundCounts = new Map<string, number>();

  for (const row of ledgerRows) {
    const idNum = Number(row.id);
    const delta = Number(row.delta_points);
    if (!Number.isInteger(delta)) {
      return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条点数变更值非法，疑似数据库篡改` };
    }
    runningBalance += delta;
    const createdAt = String(row.created_at ?? '');
    const createdMs = Date.parse(createdAt);
    if (Number.isFinite(createdMs) && (!Number.isFinite(highestLedgerTsMs) || createdMs > highestLedgerTsMs)) {
      highestLedgerTsMs = createdMs;
    }
    const expected = computeMeterLedgerHash(
      prevHash,
      {
        entry_type: String(row.entry_type),
        delta_points: delta,
        balance_after: Number(row.balance_after),
        billing_mode: row.billing_mode ? String(row.billing_mode) : null,
        class_id: row.class_id ? String(row.class_id) : null,
        session_id: row.session_id ? String(row.session_id) : null,
        seat_no: row.seat_no !== null && row.seat_no !== undefined ? Number(row.seat_no) : null,
        student_key: row.student_key ? String(row.student_key) : null,
        voucher_id: row.voucher_id ? String(row.voucher_id) : null,
        detail: String(row.detail),
        created_at: createdAt,
      },
      masterKeyHex,
    );
    if (
      !timingSafeHexEqual(String(row.prev_hash ?? ''), prevHash) ||
      !timingSafeHexEqual(String(row.entry_hash ?? ''), expected) ||
      Number(row.balance_after) !== runningBalance
    ) {
      return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条校验哈希异常，疑似数据库篡改` };
    }

    const entryType = String(row.entry_type ?? '');
    if (entryType === 'recharge') {
      if (delta <= 0) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条充值点数必须大于 0` };
      }
      const vId = typeof row.voucher_id === 'string' ? row.voucher_id.trim() : '';
      const vInfo = vId ? vouchersById.get(vId) : undefined;
      if (!vInfo) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条充值记录缺少对应的已核销点卡，疑似伪造点数` };
      }
      if (vInfo.points !== delta) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条充值点数（${delta}）与点卡面额（${vInfo.points}）不一致` };
      }
      if (creditedVoucherIds.has(vId)) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条存在重复核销同一张点卡（${vId}）` };
      }
      const isNewlyIntroduced =
        (preMaxLedgerId !== undefined && idNum > preMaxLedgerId) ||
        (preVoucherHashes !== undefined && !preVoucherHashes.has(vInfo.voucherHash));
      if ((productionMode || isNewlyIntroduced) && !vInfo.hasVerifiedSignedJson) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条充值对应点卡 ${vId} 缺少有效厂商签名` };
      }
      creditedVoucherIds.add(vId);
    } else if (entryType === 'study_tour_deduct') {
      if (delta >= 0) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条研学扣次记录必须为负数` };
      }
      const sid = typeof row.session_id === 'string' ? row.session_id.trim() : '';
      const sno = row.seat_no !== null && row.seat_no !== undefined ? Number(row.seat_no) : Number.NaN;
      if (sid && Number.isInteger(sno) && sno >= 1) {
        const key = `${sid}#${sno}`;
        studyTourDeductCounts.set(key, (studyTourDeductCounts.get(key) ?? 0) + 1);
      }
    } else if (entryType === 'study_tour_grace_refund') {
      if (delta !== 1) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条研学宽限退次仅允许 +1 点` };
      }
      const sid = typeof row.session_id === 'string' ? row.session_id.trim() : '';
      const sno = row.seat_no !== null && row.seat_no !== undefined ? Number(row.seat_no) : Number.NaN;
      if (!sid || !Number.isInteger(sno) || sno < 1) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条研学退次缺少有效的课堂或座位标识` };
      }
      const key = `${sid}#${sno}`;
      const nextRefunds = (studyTourRefundCounts.get(key) ?? 0) + 1;
      const priorDeducts = studyTourDeductCounts.get(key) ?? 0;
      if (nextRefunds > priorDeducts) {
        return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条研学退次次数超过此前扣次记录，疑似伪造退点` };
      }
      studyTourRefundCounts.set(key, nextRefunds);
    } else if (delta > 0) {
      return { ok: false, code: 'E408', reason: `计次账本第 #${row.id} 条存在未授权正向点数类型（${entryType}）` };
    }

    prevHash = expected;
    maxLedgerId = idNum;
    ledgerHashById.set(idNum, expected);
  }

  return {
    ok: true,
    voucherCount: voucherRows.length,
    maxLedgerId,
    ledgerHashById,
    highestLedgerTsMs,
  };
}

export function readAndVerifyMeterGuard(
  meterGuardPath: string,
  masterKeyHex: string,
  expectedSerial: string,
):
  | { status: 'missing' }
  | { status: 'ok'; state: MeterGuardState }
  | { status: 'tampered'; reason: string } {
  if (!fs.existsSync(meterGuardPath)) {
    return { status: 'missing' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(meterGuardPath, 'utf8'));
  } catch {
    return { status: 'tampered', reason: '计次哨兵文件（.meter_guard.json）损坏或无法解析，疑似外部篡改' };
  }
  if (!raw || typeof raw !== 'object') {
    return { status: 'tampered', reason: '计次哨兵文件（.meter_guard.json）结构非法，疑似外部篡改' };
  }
  const obj = raw as { state?: Record<string, unknown>; sig?: unknown };
  if (!obj.state || typeof obj.state !== 'object' || typeof obj.sig !== 'string' || !obj.sig.trim()) {
    return { status: 'tampered', reason: '计次哨兵文件缺少 state 或签名字段，疑似外部篡改' };
  }
  const st = obj.state;
  if (
    typeof st.server_serial !== 'string' ||
    typeof st.voucher_count !== 'number' ||
    !Number.isInteger(st.voucher_count) ||
    st.voucher_count < 0 ||
    typeof st.max_ledger_id !== 'number' ||
    !Number.isInteger(st.max_ledger_id) ||
    st.max_ledger_id < 0 ||
    typeof st.last_entry_hash !== 'string' ||
    typeof st.last_ts !== 'string'
  ) {
    return { status: 'tampered', reason: '计次哨兵文件字段类型异常，疑似外部篡改' };
  }
  const expectedSig = signMeterGuardState(st, masterKeyHex);
  if (!timingSafeHexEqual(obj.sig.trim(), expectedSig)) {
    return { status: 'tampered', reason: '计次哨兵文件（.meter_guard.json）HMAC 校验失败，疑似外部篡改或跨密钥回滚' };
  }
  if (st.server_serial !== expectedSerial) {
    return {
      status: 'tampered',
      reason: `计次哨兵文件设备序列号不匹配（文件 ${st.server_serial}，本机 ${expectedSerial}）`,
    };
  }
  return {
    status: 'ok',
    state: {
      server_serial: st.server_serial,
      voucher_count: st.voucher_count,
      max_ledger_id: st.max_ledger_id,
      last_entry_hash: st.last_entry_hash,
      last_ts: st.last_ts,
    },
  };
}

export function writeMeterGuardFile(host: ArenaDatabase): void {
  const cfg = host.getConfig();
  const vCount = (host.db.prepare('SELECT COUNT(*) as c FROM meter_vouchers').get() as { c: number }).c;
  const maxLedgerRow = host.db
    .prepare(
      'SELECT COALESCE(MAX(id), 0) as m, COALESCE((SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1), ?) as h FROM meter_ledger',
    )
    .get('GENESIS') as { m: number; h: string };
  const state: MeterGuardState = {
    server_serial: cfg.server_serial,
    voucher_count: vCount,
    max_ledger_id: Number(maxLedgerRow.m ?? 0),
    last_entry_hash: String(maxLedgerRow.h ?? 'GENESIS'),
    last_ts: cfg.last_monotonic_ts ?? new Date().toISOString(),
  };
  const sig = signMeterGuardState(state as unknown as Record<string, unknown>, cfg.master_key_hex);
  try {
    fs.writeFileSync(host.meterGuardPath, JSON.stringify({ state, sig }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore fs permission edge cases
  }
}

function lockMeterSecurity(host: ArenaDatabase, reason: string): { ok: false; code: 'E408'; reason: string } {
  host.db
    .prepare('UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ? WHERE id = 1')
    .run(reason);
  host.logAudit('system', 'admin', 'meter_security_alert_E408', reason);
  return { ok: false, code: 'E408', reason };
}

export function checkAndTouchMonotonicClock(
  host: ArenaDatabase,
  now: Date = new Date(),
): { ok: true } | { ok: false; code: 'E408'; reason: string } {
  const cfg = host.getConfig();
  if (cfg.meter_security_locked) {
    return { ok: false, code: 'E408', reason: cfg.meter_security_reason || '计次账本或时钟校验异常已锁定' };
  }

  const nowMs = now.getTime();
  let highWaterMs = cfg.last_monotonic_ts ? Date.parse(cfg.last_monotonic_ts) : Number.NaN;

  const voucherRows = host.db.prepare('SELECT * FROM meter_vouchers').all() as Array<Record<string, unknown>>;
  const ledgerRows = host.db.prepare('SELECT * FROM meter_ledger ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const verifyRes = verifyMeterVouchersAndLedger({
    voucherRows,
    ledgerRows,
    masterKeyHex: cfg.master_key_hex,
    expectedSerial: cfg.server_serial,
    trustedKeys: host.getTrustedPublicKeys(),
    productionMode: host.productionMode,
  });
  if (!verifyRes.ok) {
    return lockMeterSecurity(host, verifyRes.reason);
  }
  if (
    Number.isFinite(verifyRes.highestLedgerTsMs) &&
    (!Number.isFinite(highWaterMs) || verifyRes.highestLedgerTsMs > highWaterMs)
  ) {
    highWaterMs = verifyRes.highestLedgerTsMs;
  }

  const vCount = verifyRes.voucherCount;
  const maxLedgerId = verifyRes.maxLedgerId;

  const guardCheck = readAndVerifyMeterGuard(host.meterGuardPath, cfg.master_key_hex, cfg.server_serial);
  if (guardCheck.status === 'tampered') {
    return lockMeterSecurity(host, guardCheck.reason);
  }
  if (guardCheck.status === 'ok') {
    const g = guardCheck.state;
    if (vCount < g.voucher_count || maxLedgerId < g.max_ledger_id) {
      return lockMeterSecurity(
        host,
        `检测到计次账本或已核销点卡发生回滚（当前 ${vCount}/${maxLedgerId} < 历史水位 ${g.voucher_count}/${g.max_ledger_id}）`,
      );
    }
    // 校验历史水位锚点处的 entry_hash，防止回滚旧库后伪造同长度账本分叉
    if (g.max_ledger_id > 0) {
      const anchorHash = verifyRes.ledgerHashById.get(g.max_ledger_id);
      if (!anchorHash || !timingSafeHexEqual(anchorHash, g.last_entry_hash)) {
        return lockMeterSecurity(
          host,
          `计次账本哨兵哈希不匹配（水位 #${g.max_ledger_id}），疑似账本被回滚或分叉篡改`,
        );
      }
    }
    const guardTsMs = Date.parse(g.last_ts);
    if (Number.isFinite(guardTsMs) && (!Number.isFinite(highWaterMs) || guardTsMs > highWaterMs)) {
      highWaterMs = guardTsMs;
    }
  }

  if (Number.isFinite(highWaterMs) && nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < highWaterMs) {
    return lockMeterSecurity(
      host,
      `检测到系统时钟回拨（当前 ${now.toISOString()} 早于高水位 ${new Date(highWaterMs).toISOString()}）`,
    );
  }

  // 单调递增高水位，永不回退，封堵小步回拨绕过
  const nextMonoMs = Number.isFinite(highWaterMs) ? Math.max(highWaterMs, nowMs) : nowMs;
  const nextMono = new Date(nextMonoMs).toISOString();
  host.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(nextMono);
  const evalLic = host.evaluateCurrentLicense(now);
  if (
    vCount > 0 ||
    maxLedgerId > 0 ||
    evalLic.meter_enabled ||
    evalLic.license_type === 'subscription' ||
    evalLic.license_type === 'demo'
  ) {
    writeMeterGuardFile(host);
  }
  return { ok: true };
}

function appendMeterLedger(
  host: ArenaDatabase,
  params: {
    entry_type: 'recharge' | 'study_tour_deduct' | 'study_tour_grace_refund' | 'afterschool_430_deduct';
    delta_points: number;
    billing_mode?: MeterBillingMode | null;
    class_id?: string | null;
    session_id?: string | null;
    seat_no?: number | null;
    student_key?: string | null;
    voucher_id?: string | null;
    detail: string;
    created_at?: string;
  },
): number {
  const cfg = host.getConfig();
  const last = host.db
    .prepare('SELECT balance_after, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1')
    .get() as { balance_after: number; entry_hash: string } | undefined;
  const prevHash = last?.entry_hash ?? 'GENESIS';
  const prevBalance = Number(last?.balance_after ?? 0);
  const balanceAfter = prevBalance + params.delta_points;
  const createdAt = params.created_at ?? new Date().toISOString();
  const entryHash = computeMeterLedgerHash(
    prevHash,
    {
      entry_type: params.entry_type,
      delta_points: params.delta_points,
      balance_after: balanceAfter,
      billing_mode: params.billing_mode ?? null,
      class_id: params.class_id ?? null,
      session_id: params.session_id ?? null,
      seat_no: params.seat_no ?? null,
      student_key: params.student_key ?? null,
      voucher_id: params.voucher_id ?? null,
      detail: params.detail,
      created_at: createdAt,
    },
    cfg.master_key_hex,
  );
  host.db
    .prepare(
      `INSERT INTO meter_ledger (
        entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no,
        student_key, voucher_id, detail, prev_hash, entry_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.entry_type,
      params.delta_points,
      balanceAfter,
      params.billing_mode ?? null,
      params.class_id ?? null,
      params.session_id ?? null,
      params.seat_no ?? null,
      params.student_key ?? null,
      params.voucher_id ?? null,
      params.detail,
      prevHash,
      entryHash,
      createdAt,
    );
  const prevMonoMs = cfg.last_monotonic_ts ? Date.parse(cfg.last_monotonic_ts) : Number.NaN;
  const createdMs = Date.parse(createdAt);
  const nextMono =
    Number.isFinite(prevMonoMs) && (!Number.isFinite(createdMs) || prevMonoMs > createdMs)
      ? cfg.last_monotonic_ts!
      : createdAt;
  host.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(nextMono);
  return balanceAfter;
}

export function getAllMeterLedgerEntries(host: ArenaDatabase) {
  return host.db
    .prepare(
      'SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, created_at FROM meter_ledger ORDER BY id DESC',
    )
    .all() as Array<Record<string, unknown>>;
}

function pseudonymizeMeterStudentKey(masterKeyHex: string, rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) return 'anon';
  const digest = crypto.createHmac('sha256', masterKeyHex).update(`meter_student:${clean}`).digest('hex').slice(0, 12);
  return `stu_${digest}`;
}

export function getMeterState(host: ArenaDatabase) {
  const cfg = host.getConfig();
  const evalLic = host.evaluateCurrentLicense();
  const last = host.db
    .prepare('SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1')
    .get() as { balance_after: number } | undefined;
  const totals = host.db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN delta_points > 0 AND entry_type = 'recharge' THEN delta_points ELSE 0 END), 0) as recharged,
        COALESCE(SUM(CASE WHEN delta_points < 0 THEN -delta_points ELSE 0 END), 0) as deducted,
        COALESCE(SUM(CASE WHEN entry_type = 'study_tour_grace_refund' THEN delta_points ELSE 0 END), 0) as refunded
       FROM meter_ledger`,
    )
    .get() as { recharged: number; deducted: number; refunded: number };
  const vouchers = host.db
    .prepare('SELECT voucher_id, points, tier_label, imported_at, actor FROM meter_vouchers ORDER BY imported_at DESC')
    .all() as Array<{ voucher_id: string; points: number; tier_label: string | null; imported_at: string; actor: string }>;
  const ledger = host.db
    .prepare(
      'SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, created_at FROM meter_ledger ORDER BY id DESC LIMIT 200',
    )
    .all() as Array<Record<string, unknown>>;

  return {
    meter_enabled: evalLic.meter_enabled,
    balance: Number(last?.balance_after ?? 0),
    total_recharged: Number(totals.recharged ?? 0),
    total_consumed: Math.max(0, Number(totals.deducted ?? 0) - Number(totals.refunded ?? 0)),
    security_locked: cfg.meter_security_locked,
    security_reason: cfg.meter_security_reason,
    vouchers,
    ledger,
  };
}

export function importVerifiedVoucher(
  host: ArenaDatabase,
  voucher: SignedVoucherFile,
  actor: string,
  rawVoucherJson?: unknown,
): { ok: true; balance: number; points: number; voucher_id: string } | { ok: false; code: 'E407' | 'E408'; reason: string } {
  const vHash = hashVoucherId(voucher.payload.voucher_id);
  const now = new Date().toISOString();
  const signedJson = JSON.stringify(rawVoucherJson ?? voucher);

  const outcome = host.writeTransaction(
    (): { ok: true; balance: number; points: number; voucher_id: string } | { ok: false; code: 'E407' | 'E408'; reason: string } => {
      const integrity = checkAndTouchMonotonicClock(host);
      if (!integrity.ok) return integrity;

      const exists = host.db.prepare('SELECT voucher_id FROM meter_vouchers WHERE voucher_hash = ?').get(vHash);
      if (exists) {
        return { ok: false, code: 'E407', reason: `点卡 ${voucher.payload.voucher_id} 已核销使用过，禁止重复充值` };
      }

      host.db
        .prepare(
          'INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, signed_json, imported_at, actor) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(vHash, voucher.payload.voucher_id, voucher.payload.points, voucher.payload.tier_label, signedJson, now, actor);
      const balance = appendMeterLedger(host, {
        entry_type: 'recharge',
        delta_points: voucher.payload.points,
        voucher_id: voucher.payload.voucher_id,
        detail: `导入离线点卡充值包 ${voucher.payload.voucher_id}（+${voucher.payload.points} 点 · ${voucher.payload.tier_label}）`,
        created_at: now,
      });
      return { ok: true, balance, points: voucher.payload.points, voucher_id: voucher.payload.voucher_id };
    },
  );

  if (outcome.ok) {
    writeMeterGuardFile(host);
    host.logAudit(
      actor,
      'admin',
      'import_voucher',
      `成功导入点卡 ${voucher.payload.voucher_id}，充值 ${voucher.payload.points} 点，当前余额 ${outcome.balance} 点`,
    );
  } else if (outcome.code === 'E407') {
    host.logAudit(actor, 'admin', 'voucher_replay_blocked', `拦截重复导入点卡：${voucher.payload.voucher_id}`);
  }
  return outcome;
}

export function deductStudyTourSeat(
  host: ArenaDatabase,
  sessionId: string,
  classId: string,
  seatNo: number,
  studentKey: string,
): { ok: true; charged: boolean; balance: number } | { ok: false; code: 'E406' | 'E408'; reason: string } {
  const outcome = host.writeTransaction(
    (): { ok: true; charged: boolean; balance: number } | { ok: false; code: 'E406' | 'E408'; reason: string } => {
      const integrity = checkAndTouchMonotonicClock(host);
      if (!integrity.ok) return integrity;

      const netCharged = host.db
        .prepare(
          `SELECT COALESCE(SUM(delta_points), 0) as s FROM meter_ledger
           WHERE session_id = ? AND seat_no = ? AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')`,
        )
        .get(sessionId, seatNo) as { s: number };
      const last = host.db
        .prepare('SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1')
        .get() as { balance_after: number } | undefined;
      const currentBalance = Number(last?.balance_after ?? 0);
      if (Number(netCharged.s) < 0) {
        return { ok: true, charged: false, balance: currentBalance };
      }

      if (currentBalance < 1) {
        return { ok: false, code: 'E406', reason: '离线点数余额不足（0 点），请导入新点卡充值包' };
      }
      const cfg = host.getConfig();
      const pseudoKey = pseudonymizeMeterStudentKey(cfg.master_key_hex, studentKey);
      const balance = appendMeterLedger(host, {
        entry_type: 'study_tour_deduct',
        delta_points: -1,
        billing_mode: 'study_tour',
        class_id: classId,
        session_id: sessionId,
        seat_no: seatNo,
        student_key: pseudoKey,
        detail: `研学体验模式核销：${String(seatNo).padStart(2, '0')} 号座入座体验（-1 点）`,
      });
      return { ok: true, charged: true, balance };
    },
  );

  if (outcome.ok && outcome.charged) {
    writeMeterGuardFile(host);
  }
  return outcome;
}

export function refundStudyTourGraceSeat(host: ArenaDatabase, sessionId: string, classId: string, seatNo: number): boolean {
  const refunded = host.writeTransaction(() => {
    const integrity = checkAndTouchMonotonicClock(host);
    if (!integrity.ok) return false;

    const ses = host.db.prepare('SELECT started_at, status FROM sessions WHERE session_id = ?').get(sessionId) as
      | { started_at: string; status: string }
      | undefined;
    if (!ses || ses.status !== 'active') return false;
    const nowMs = Date.now();
    const sesElapsedMs = nowMs - Date.parse(ses.started_at);
    if (!Number.isFinite(sesElapsedMs) || sesElapsedMs < 0) return false;

    // P1-5: Completed/submitted work consumes the session and cannot be refunded as accidental entry
    const submittedWork = host.db
      .prepare("SELECT 1 FROM works WHERE session_id = ? AND seat_no = ? AND status = 'submitted' LIMIT 1")
      .get(sessionId, seatNo);
    if (submittedWork) return false;

    const latestDeduct = host.db
      .prepare(
        `SELECT created_at FROM meter_ledger
         WHERE session_id = ? AND seat_no = ? AND entry_type = 'study_tour_deduct'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(sessionId, seatNo) as { created_at: string } | undefined;
    if (!latestDeduct) return false;

    const deductTs = Date.parse(latestDeduct.created_at);
    const refTs = Number.isFinite(deductTs) ? deductTs : Date.parse(ses.started_at);
    const elapsedMs = nowMs - refTs;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > STUDY_TOUR_GRACE_WINDOW_MS) return false;

    const netCharged = host.db
      .prepare(
        `SELECT COALESCE(SUM(delta_points), 0) as s FROM meter_ledger
         WHERE session_id = ? AND seat_no = ? AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')`,
      )
      .get(sessionId, seatNo) as { s: number };
    if (Number(netCharged.s) >= 0) return false;

    appendMeterLedger(host, {
      entry_type: 'study_tour_grace_refund',
      delta_points: 1,
      billing_mode: 'study_tour',
      class_id: classId,
      session_id: sessionId,
      seat_no: seatNo,
      detail: `研学 10 分钟内误入退座自动退回：${String(seatNo).padStart(2, '0')} 号座（+1 点）`,
    });
    return true;
  });
  if (refunded) {
    writeMeterGuardFile(host);
  }
  return refunded;
}

export function recordAfterSchoolLessons(
  host: ArenaDatabase,
  classId: string,
  sessionId: string,
  studentKeys: string[],
  seatNo?: number | null,
) {
  const now = new Date().toISOString();
  const outcome = host.writeTransaction(() => {
    const integrity = checkAndTouchMonotonicClock(host);
    if (!integrity.ok) return integrity;

    const attendance = host.db.prepare(
      `SELECT COUNT(CASE WHEN credited = 0 THEN 1 END) AS pending,
              COUNT(CASE WHEN session_id = ? THEN 1 END) AS already_recorded
       FROM afterschool_attendance WHERE class_id = ? AND student_no = ?`,
    );
    const students = [...new Set(studentKeys)].map((studentNo) => {
      const row = attendance.get(sessionId, classId, studentNo) as { pending: number; already_recorded: number };
      const lessons = row.pending + (row.already_recorded ? 0 : 1);
      return { student_no: studentNo, uncredited_lessons: lessons % 4, deducted_points: Math.floor(lessons / 4) };
    });
    const totalDeducted = students.reduce((total, student) => total + student.deducted_points, 0);
    const current = host.db.prepare('SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1').get();
    let balance = Number(current?.balance_after ?? 0);
    if (balance < totalDeducted) {
      return {
        ok: false as const,
        code: 'E406' as const,
        reason: `430 课后社团扣点余额不足（需 ${totalDeducted} 点，当前 ${balance} 点）`,
      };
    }

    const insert = host.db.prepare(
      'INSERT OR IGNORE INTO afterschool_attendance (class_id, student_no, session_id, credited, created_at) VALUES (?, ?, ?, 0, ?)',
    );
    const credit = host.db.prepare(
      `UPDATE afterschool_attendance SET credited = 1 WHERE id IN (
         SELECT id FROM afterschool_attendance
         WHERE class_id = ? AND student_no = ? AND credited = 0 ORDER BY id ASC LIMIT ?
       )`,
    );
    const cfg = host.getConfig();
    for (const { student_no: student, deducted_points: points } of students) {
      insert.run(classId, student, sessionId, now);
      if (points === 0) continue;
      credit.run(classId, student, points * 4);
      const pseudoKey = pseudonymizeMeterStudentKey(cfg.master_key_hex, student);
      balance = appendMeterLedger(host, {
        entry_type: 'afterschool_430_deduct',
        delta_points: -points,
        billing_mode: 'afterschool_430',
        class_id: classId,
        session_id: sessionId,
        seat_no: seatNo ?? null,
        student_key: pseudoKey,
        detail: `公办 430 课后社团核销：学员 ${pseudoKey} 累计满 ${points * 4} 节有效课时（-${points} 点）`,
        created_at: now,
      });
    }
    return { ok: true as const, session_id: sessionId, total_deducted: totalDeducted, balance, results: students };
  });
  if (outcome.ok && outcome.total_deducted > 0) writeMeterGuardFile(host);
  return outcome;
}
