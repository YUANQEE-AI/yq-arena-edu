import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptBuffer, encryptBuffer, verifySignedLicenseSignatureAndRegion } from '../crypto.js';
import type { ArenaDatabase } from '../db.js';
import {
  CLOCK_ROLLBACK_TOLERANCE_MS,
  readAndVerifyMeterGuard,
  timingSafeHexEqual,
  verifyMeterVouchersAndLedger,
  writeMeterGuardFile,
} from './metering.js';

const RETENTION_BY_KIND: Record<'auto' | 'manual' | 'pre_upgrade', number> = {
  auto: 30,
  manual: 20,
  pre_upgrade: 10,
};
const MAX_TOTAL_ORPHAN_CLEANUP = 60;

const restoringDbPaths = new Set<string>();

export class BackupRestoreInProgressError extends Error {
  public readonly code = 'RESTORE_IN_PROGRESS';
  constructor(message = '正在执行加密备份恢复，请勿并发重复操作') {
    super(message);
    this.name = 'BackupRestoreInProgressError';
  }
}

export function isRestoreInProgress(dbPath: string): boolean {
  return restoringDbPaths.has(path.resolve(dbPath));
}

export function isSafeBackupFilename(filename: string): boolean {
  if (
    !filename ||
    filename.includes('..') ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('\0')
  ) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.yqbak$/.test(filename);
}

export function createEncryptedBackup(
  host: ArenaDatabase,
  kind: 'auto' | 'manual' | 'pre_upgrade',
): {
  backup_id: string;
  filename: string;
  filePath: string;
  size_bytes: number;
  created_at: string;
} {
  const dbKey = path.resolve(host.dbPath);
  if (restoringDbPaths.has(dbKey)) {
    throw new BackupRestoreInProgressError();
  }
  const cfg = host.getConfig();
  const created_at = new Date().toISOString();
  const stamp = created_at.replace(/[:.]/g, '-');
  const randHex = crypto.randomBytes(2).toString('hex');
  const backup_id = `BAK-${Date.now()}-${randHex}`;
  const filename = `yq_arena_${kind}_${stamp}_${randHex}.yqbak`;
  const tempSqlite = path.join(host.backupDir, `.tmp_${backup_id}.sqlite`);
  const filePath = path.join(host.backupDir, filename);

  // 使用 SQLite 原生 VACUUM INTO 导出原子一致性快照
  if (fs.existsSync(tempSqlite)) fs.unlinkSync(tempSqlite);
  let plain: Buffer;
  try {
    const escapedPath = tempSqlite.replaceAll("'", "''");
    host.db.exec(`VACUUM INTO '${escapedPath}';`);
    plain = fs.readFileSync(tempSqlite);
  } finally {
    if (fs.existsSync(tempSqlite)) fs.unlinkSync(tempSqlite);
  }

  const encrypted = encryptBuffer(plain, cfg.master_key_hex);
  fs.writeFileSync(filePath, encrypted);

  host.db
    .prepare('INSERT INTO backups (backup_id, filename, size_bytes, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(backup_id, filename, encrypted.length, kind, '成功', created_at);
  host.db
    .prepare('UPDATE server_config SET last_backup_at = ?, last_backup_status = ? WHERE id = 1')
    .run(created_at, '成功');

  // 1. 30 天滚动清理
  const cutoff = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const expired = host.db
    .prepare('SELECT backup_id, filename FROM backups WHERE created_at < ?')
    .all(cutoff) as Array<{ backup_id: string; filename: string }>;
  for (const e of expired) {
    if (isSafeBackupFilename(e.filename)) {
      const p = path.join(host.backupDir, e.filename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    host.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(e.backup_id);
  }

  // 2. 按备份类型独立配额清理（防止高频手动备份冲刷驱逐 30 天自动备份）
  const kindLimit = RETENTION_BY_KIND[kind] ?? 20;
  const overflow = host.db
    .prepare('SELECT backup_id, filename FROM backups WHERE kind = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?')
    .all(kind, kindLimit) as Array<{ backup_id: string; filename: string }>;
  for (const o of overflow) {
    if (isSafeBackupFilename(o.filename)) {
      const p = path.join(host.backupDir, o.filename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    host.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(o.backup_id);
  }

  // 3. 兜底清理磁盘上未入库且超量的孤儿 .yqbak 文件（绝不误删仍在库中的 auto/pre_upgrade/manual 备份）
  try {
    const trackedRows = host.db.prepare('SELECT filename FROM backups').all() as Array<{ filename: string }>;
    const trackedSet = new Set(trackedRows.map((r) => r.filename));
    const onDisk = fs
      .readdirSync(host.backupDir)
      .filter((f) => isSafeBackupFilename(f))
      .map((f) => {
        const full = path.join(host.backupDir, f);
        return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (onDisk.length > MAX_TOTAL_ORPHAN_CLEANUP) {
      let remaining = onDisk.length;
      for (let i = onDisk.length - 1; i >= 0 && remaining > MAX_TOTAL_ORPHAN_CLEANUP; i--) {
        if (trackedSet.has(onDisk[i].name)) continue;
        try {
          fs.unlinkSync(onDisk[i].full);
          remaining -= 1;
        } catch {
          // ignore transient unlink error
        }
      }
    }
  } catch {
    // ignore fs listing edge cases
  }

  return { backup_id, filename, filePath, size_bytes: encrypted.length, created_at };
}

interface InspectStagingOptions {
  trustedKeys: string[];
  localSerial: string;
  regionCode: string;
  productionMode: boolean;
  keyChanged: boolean;
  preMaxLedgerId: number;
  preVoucherHashes: ReadonlySet<string>;
}

function inspectStagingDatabase(
  stagingPath: string,
  opts: InspectStagingOptions,
): {
  masterKeyHex: string;
  lastMonotonicTs: string | null;
  voucherCount: number;
  maxLedgerId: number;
  ledgerHashById: Map<number, string>;
  highWaterMs: number;
  deactivateMigratedLicense: boolean;
} {
  const stagingDb = new DatabaseSync(stagingPath);
  try {
    const icRows = stagingDb.prepare('PRAGMA integrity_check').all() as Array<Record<string, string>>;
    const icVals = icRows.map((r) => String(Object.values(r)[0] ?? '').toLowerCase());
    if (icVals.length !== 1 || icVals[0] !== 'ok') {
      throw new Error(`备份数据库完整性校验失败：${icVals.join('; ')}`);
    }
    const cfgRow = stagingDb
      .prepare('SELECT master_key_hex, last_monotonic_ts FROM server_config WHERE id = 1')
      .get() as { master_key_hex?: string; last_monotonic_ts?: string | null } | undefined;
    if (!cfgRow || !cfgRow.master_key_hex) {
      throw new Error('备份数据库缺少有效的 server_config 配置行');
    }
    const stagingMasterKey = String(cfgRow.master_key_hex);
    const stagingMonoTs = cfgRow.last_monotonic_ts ? String(cfgRow.last_monotonic_ts) : null;
    let highWaterMs = stagingMonoTs ? Date.parse(stagingMonoTs) : Number.NaN;

    const tables = new Set(
      (stagingDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
        (t) => t.name,
      ),
    );

    // P0-1：重验备份中全部 is_current = 1 的授权文件 Ed25519 签名、区域码与硬件序列号（仅信任内置厂商根公钥 + 恢复前已固定总部公钥）
    let deactivateMigratedLicense = false;
    if (tables.has('licenses')) {
      const activeLicRows = stagingDb
        .prepare('SELECT id, license_id, signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC')
        .all() as Array<{ id: number; license_id: string; signed_json: string }>;
      for (const licRow of activeLicRows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(licRow.signed_json ?? ''));
        } catch {
          throw new Error('E408: 备份中的授权文件签名校验失败，拒绝恢复');
        }
        const rawObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
        if (rawObj?.signature === 'DEMO_LOCAL_SEED') {
          if (opts.productionMode) {
            throw new Error('E408: 正式生产模式禁止恢复未签名的演示种子授权（DEMO_LOCAL_SEED），拒绝恢复');
          }
          continue;
        }
        const sigCheck = verifySignedLicenseSignatureAndRegion(parsed, opts.trustedKeys, opts.regionCode);
        if (!sigCheck.ok) {
          throw new Error(`E408: 备份中的授权文件签名校验失败，拒绝恢复（${sigCheck.reason}）`);
        }
        if (sigCheck.license.payload.server_serial !== opts.localSerial) {
          if (opts.keyChanged) {
            // 合法换机迁移（使用源机主密钥恢复教学数据）：置位标记，恢复后取消旧机硬件绑定授权激活状态
            deactivateMigratedLicense = true;
          } else {
            throw new Error(
              `E408: 备份中的授权文件序列号（${sigCheck.license.payload.server_serial}）与本机（${opts.localSerial}）不符，拒绝恢复`,
            );
          }
        }
      }
    }

    // P0-2：联合校验 meter_vouchers 厂商 Ed25519 签名与 meter_ledger 链式哈希及正向入账守恒
    const voucherRows = tables.has('meter_vouchers')
      ? (stagingDb.prepare('SELECT * FROM meter_vouchers').all() as Array<Record<string, unknown>>)
      : [];
    const ledgerRows = tables.has('meter_ledger')
      ? (stagingDb.prepare('SELECT * FROM meter_ledger ORDER BY id ASC').all() as Array<Record<string, unknown>>)
      : [];

    const meterVerify = verifyMeterVouchersAndLedger({
      voucherRows,
      ledgerRows,
      masterKeyHex: stagingMasterKey,
      expectedSerial: opts.localSerial,
      trustedKeys: opts.trustedKeys,
      productionMode: opts.productionMode,
      preMaxLedgerId: opts.preMaxLedgerId,
      preVoucherHashes: opts.preVoucherHashes,
    });
    if (!meterVerify.ok) {
      throw new Error(`E408: ${meterVerify.reason}，拒绝恢复`);
    }
    if (
      Number.isFinite(meterVerify.highestLedgerTsMs) &&
      (!Number.isFinite(highWaterMs) || meterVerify.highestLedgerTsMs > highWaterMs)
    ) {
      highWaterMs = meterVerify.highestLedgerTsMs;
    }

    return {
      masterKeyHex: stagingMasterKey,
      lastMonotonicTs: stagingMonoTs,
      voucherCount: meterVerify.voucherCount,
      maxLedgerId: meterVerify.maxLedgerId,
      ledgerHashById: meterVerify.ledgerHashById,
      highWaterMs,
      deactivateMigratedLicense,
    };
  } finally {
    try {
      stagingDb.close();
    } catch {
      // ignore
    }
  }
}

/**
 * 从加密 .yqbak 备份恢复数据库（SV-10 / P1-11 / P2-4）
 */
export function restoreFromEncryptedBackup(host: ArenaDatabase, blob: Buffer, keyHex?: string): void {
  const dbKey = path.resolve(host.dbPath);
  if (restoringDbPaths.has(dbKey)) {
    throw new BackupRestoreInProgressError();
  }

  const stagingPath = path.join(
    host.backupDir,
    `.staging_restore_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.sqlite`,
  );
  const preRestore = path.join(
    host.backupDir,
    `.pre_restore_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.sqlite`,
  );

  // P3-3：紧邻 try 之前写入恢复锁集合，确保任何前置构造异常都不会导致锁泄露
  restoringDbPaths.add(dbKey);
  try {
    const cfg = host.getConfig();
    // P0-3：在恢复前读取并快照全部安全/云控关键字段，锁定状态下拒绝通过旧备份绕过 E410
    const preSec = host.db
      .prepare(
        `SELECT cloud_locked, cloud_lock_reason, cloud_last_signed_policy_at,
                hq_public_key_pem, hq_api_url, hq_sync_enabled,
                meter_security_locked, meter_security_reason
         FROM server_config WHERE id = 1`,
      )
      .get() as {
      cloud_locked: number | null;
      cloud_lock_reason: string | null;
      cloud_last_signed_policy_at: string | null;
      hq_public_key_pem: string | null;
      hq_api_url: string | null;
      hq_sync_enabled: number | null;
      meter_security_locked: number | null;
      meter_security_reason: string | null;
    };
    if (Boolean(preSec.cloud_locked)) {
      throw new Error('E410: 当前处于总部远程锁定状态，锁定期间禁止执行加密备份恢复');
    }
    if (Boolean(preSec.meter_security_locked)) {
      throw new Error(
        `E408: ${preSec.meter_security_reason || '计次账本或时钟校验异常已锁定'}，禁止通过备份恢复清除安全锁定`,
      );
    }

    const useKey = (keyHex ?? cfg.master_key_hex).trim();
    const keyChanged = Boolean(keyHex && keyHex.trim() && keyHex.trim() !== cfg.master_key_hex);
    const localSerial = cfg.server_serial;
    const preTrustedKeys = host.getTrustedPublicKeys();
    const regionCode = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();

    const plain = decryptBuffer(blob, useKey);
    // 校验 SQLite 文件头
    if (plain.subarray(0, 16).toString('ascii') !== 'SQLite format 3\0') {
      throw new Error('解密后的文件不是有效的 SQLite 数据库');
    }

    const preGuard = readAndVerifyMeterGuard(host.meterGuardPath, cfg.master_key_hex, localSerial);
    if (preGuard.status === 'tampered') {
      throw new Error(`E408: ${preGuard.reason}，拒绝执行备份恢复`);
    }

    const preVoucherHashes = new Set(
      (host.db.prepare('SELECT voucher_hash FROM meter_vouchers').all() as Array<{ voucher_hash: string }>).map((r) =>
        String(r.voucher_hash),
      ),
    );
    const preVCount = preVoucherHashes.size;
    const preLastLedgerRow = host.db
      .prepare('SELECT id, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1')
      .get() as { id: number; entry_hash: string } | undefined;
    const preMaxLedger = Number(preLastLedgerRow?.id ?? 0);
    const preLastHash = preLastLedgerRow?.entry_hash ? String(preLastLedgerRow.entry_hash) : null;
    const preMonoMs = cfg.last_monotonic_ts ? Date.parse(cfg.last_monotonic_ts) : Number.NaN;

    // 1. 替换 live DB 之前，先在临时文件验证完整性、授权签名、点卡签名、账本哈希链与恢复前安全高水位线（P0-1 / P0-2 / P1-3）
    fs.writeFileSync(stagingPath, plain);
    const stagingInfo = inspectStagingDatabase(stagingPath, {
      trustedKeys: preTrustedKeys,
      localSerial,
      regionCode,
      productionMode: host.productionMode,
      keyChanged,
      preMaxLedgerId: preMaxLedger,
      preVoucherHashes,
    });

    const requiredVoucherCount = Math.max(preVCount, preGuard.status === 'ok' ? preGuard.state.voucher_count : 0);
    const requiredMaxLedgerId = Math.max(preMaxLedger, preGuard.status === 'ok' ? preGuard.state.max_ledger_id : 0);
    const requiredGuardTsMs =
      preGuard.status === 'ok' && Number.isFinite(Date.parse(preGuard.state.last_ts))
        ? Date.parse(preGuard.state.last_ts)
        : Number.NaN;

    if (stagingInfo.voucherCount < requiredVoucherCount || stagingInfo.maxLedgerId < requiredMaxLedgerId) {
      throw new Error(
        `E408: 拒绝恢复导致计次账本或点卡回滚的旧备份（备份 ${stagingInfo.voucherCount}/${stagingInfo.maxLedgerId} < 当前安全水位 ${requiredVoucherCount}/${requiredMaxLedgerId}）`,
      );
    }
    if (preGuard.status === 'ok' && preGuard.state.max_ledger_id > 0) {
      const anchorHash = stagingInfo.ledgerHashById.get(preGuard.state.max_ledger_id);
      if (!anchorHash || !timingSafeHexEqual(anchorHash, preGuard.state.last_entry_hash)) {
        throw new Error(
          `E408: 备份计次账本锚点哈希与当前安全哨兵（水位 #${preGuard.state.max_ledger_id}）不一致，疑似跨密钥或分叉回滚，已拒绝恢复`,
        );
      }
    }
    // P1-3：即使 .meter_guard.json 缺失或滞后，仍以实时数据库末条 entry_hash 做恒定时间双重锚定校验
    if (preMaxLedger > 0 && preLastHash) {
      const liveAnchorHash = stagingInfo.ledgerHashById.get(preMaxLedger);
      if (!liveAnchorHash || !timingSafeHexEqual(liveAnchorHash, preLastHash)) {
        throw new Error(
          `E408: 备份计次账本锚点哈希与当前实时数据库（水位 #${preMaxLedger}）不一致，疑似跨密钥或分叉回滚，已拒绝恢复`,
        );
      }
    }
    if (
      Number.isFinite(requiredGuardTsMs) &&
      (requiredVoucherCount > 0 || requiredMaxLedgerId > 0) &&
      (!Number.isFinite(stagingInfo.highWaterMs) || stagingInfo.highWaterMs + CLOCK_ROLLBACK_TOLERANCE_MS < requiredGuardTsMs)
    ) {
      throw new Error('E408: 备份单调时钟水位早于当前计次安全哨兵，已拒绝回滚恢复');
    }

    // P1-15：在触碰/重签 .meter_guard.json 之前快照原哨兵文件字节，若后续校验失败触发回滚则一并还原
    const hadPreGuardFile = fs.existsSync(host.meterGuardPath);
    const preGuardBytes = hadPreGuardFile ? fs.readFileSync(host.meterGuardPath) : null;

    // 2. P2-4：使用原子 VACUUM INTO 创建恢复前安全快照，避免 wal_checkpoint(TRUNCATE) busy 静默丢数据
    const escapedPreRestore = preRestore.replaceAll("'", "''");
    host.db.exec(`VACUUM INTO '${escapedPreRestore}';`);
    host.db.close();

    try {
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(host.dbPath + ext)) fs.unlinkSync(host.dbPath + ext);
      }
      fs.writeFileSync(host.dbPath, plain);
      host.db = new DatabaseSync(host.dbPath);
      host.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
      `);

      // P1-1：无论是否换密钥恢复，无条件保留本机硬件序列号，彻底封堵通过同密钥改库克隆他校序列号
      host.db.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run(localSerial);

      // P0-1：合法换机迁移恢复教学数据时，取消旧机硬件绑定授权的激活状态，新机需导入本机专属授权
      if (stagingInfo.deactivateMigratedLicense) {
        host.db.prepare('UPDATE licenses SET is_current = 0').run();
      }

      // 恢复后平滑补齐字段，确保外键约束开启，保持单调时钟与安全云控状态永不倒退
      host.initSchema();
      host.db.exec('PRAGMA foreign_keys = ON;');

      // P0-3：强制单调保留恢复前更高安全水位，绝不允许旧备份回退云控锁定、策略水位时间戳或已固定总部公钥
      const restoredSec = host.db
        .prepare(
          `SELECT cloud_locked, cloud_lock_reason, cloud_last_signed_policy_at,
                  hq_public_key_pem, hq_api_url, hq_sync_enabled,
                  meter_security_locked, meter_security_reason
           FROM server_config WHERE id = 1`,
        )
        .get() as {
        cloud_locked: number | null;
        cloud_lock_reason: string | null;
        cloud_last_signed_policy_at: string | null;
        hq_public_key_pem: string | null;
        hq_api_url: string | null;
        hq_sync_enabled: number | null;
        meter_security_locked: number | null;
        meter_security_reason: string | null;
      };
      const finalCloudLocked = preSec.cloud_locked || restoredSec.cloud_locked ? 1 : 0;
      const finalCloudLockReason = preSec.cloud_locked
        ? (preSec.cloud_lock_reason ?? restoredSec.cloud_lock_reason)
        : restoredSec.cloud_lock_reason;
      const finalMeterLocked = preSec.meter_security_locked || restoredSec.meter_security_locked ? 1 : 0;
      const finalMeterReason = preSec.meter_security_locked
        ? (preSec.meter_security_reason ?? restoredSec.meter_security_reason)
        : restoredSec.meter_security_reason;

      const preSignedMs = preSec.cloud_last_signed_policy_at ? Date.parse(preSec.cloud_last_signed_policy_at) : Number.NaN;
      const resSignedMs = restoredSec.cloud_last_signed_policy_at
        ? Date.parse(restoredSec.cloud_last_signed_policy_at)
        : Number.NaN;
      let finalLastSignedPolicyAt: string | null = restoredSec.cloud_last_signed_policy_at ?? preSec.cloud_last_signed_policy_at ?? null;
      if (Number.isFinite(preSignedMs) && (!Number.isFinite(resSignedMs) || preSignedMs >= resSignedMs)) {
        finalLastSignedPolicyAt = preSec.cloud_last_signed_policy_at;
      } else if (Number.isFinite(resSignedMs)) {
        finalLastSignedPolicyAt = restoredSec.cloud_last_signed_policy_at;
      }

      const prePinnedPub =
        preSec.hq_public_key_pem && preSec.hq_public_key_pem.includes('BEGIN PUBLIC KEY')
          ? preSec.hq_public_key_pem.trim()
          : null;
      // P0-1：严禁采纳备份中的 hq_public_key_pem（防止攻击者注入自有总部公钥绕过验签），始终仅保留恢复前已固定公钥（为空则置 NULL）
      const finalHqPubKey = prePinnedPub;
      const preHqUrl = preSec.hq_api_url && preSec.hq_api_url.trim() ? preSec.hq_api_url.trim() : null;
      const finalHqApiUrl = preHqUrl ?? restoredSec.hq_api_url ?? null;
      const finalHqSyncEnabled = preSec.hq_sync_enabled || restoredSec.hq_sync_enabled ? 1 : 0;

      const nowMs = Date.now();
      const restoredMonoMs = host.getConfig().last_monotonic_ts ? Date.parse(host.getConfig().last_monotonic_ts!) : Number.NaN;
      const highestMonoMs = Math.max(
        nowMs,
        Number.isFinite(preMonoMs) ? preMonoMs : 0,
        Number.isFinite(requiredGuardTsMs) ? requiredGuardTsMs : 0,
        Number.isFinite(restoredMonoMs) ? restoredMonoMs : 0,
      );
      host.db
        .prepare(
          `UPDATE server_config
           SET last_monotonic_ts = ?,
               cloud_locked = ?,
               cloud_lock_reason = ?,
               cloud_last_signed_policy_at = ?,
               hq_public_key_pem = ?,
               hq_api_url = ?,
               hq_sync_enabled = ?,
               meter_security_locked = ?,
               meter_security_reason = ?
           WHERE id = 1`,
        )
        .run(
          new Date(highestMonoMs).toISOString(),
          finalCloudLocked,
          finalCloudLockReason,
          finalLastSignedPolicyAt,
          finalHqPubKey,
          finalHqApiUrl,
          finalHqSyncEnabled,
          finalMeterLocked,
          finalMeterReason,
        );

      // 若合法换密钥恢复（例如无计次历史换机恢复）且已有哨兵文件，则使用新主密钥同步重签哨兵
      if (keyChanged && fs.existsSync(host.meterGuardPath)) {
        writeMeterGuardFile(host);
      }
      const clockCheck = host.checkAndTouchMonotonicClock(new Date());
      if (!clockCheck.ok) {
        throw new Error(`E408: ${clockCheck.reason}`);
      }
      if (fs.existsSync(preRestore)) fs.unlinkSync(preRestore);
    } catch (err) {
      try {
        host.db.close();
      } catch {
        // ignore if already closed
      }
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(host.dbPath + ext)) fs.unlinkSync(host.dbPath + ext);
      }
      if (fs.existsSync(preRestore)) {
        fs.copyFileSync(preRestore, host.dbPath);
        fs.unlinkSync(preRestore);
      }
      // P1-15：同步还原恢复前 .meter_guard.json，杜绝失败回滚后现网主密钥与哨兵失配永久 E408
      if (hadPreGuardFile && preGuardBytes !== null) {
        try {
          fs.writeFileSync(host.meterGuardPath, preGuardBytes, { mode: 0o600 });
        } catch {
          // ignore
        }
      } else if (!hadPreGuardFile && fs.existsSync(host.meterGuardPath)) {
        try {
          fs.unlinkSync(host.meterGuardPath);
        } catch {
          // ignore
        }
      }
      host.db = new DatabaseSync(host.dbPath);
      host.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
      `);
      throw err;
    }
  } finally {
    for (const tmpPath of [stagingPath, preRestore]) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    }
    restoringDbPaths.delete(dbKey);
  }
}
