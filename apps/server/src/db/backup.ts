import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptBuffer, encryptBuffer } from '../crypto.js';
import type { ArenaDatabase } from '../db.js';

const MAX_RETAINED_BACKUPS = 60;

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

  // 2. 强制最多保留 60 份 .yqbak 备份文件（防磁盘爆满）
  const overflow = host.db
    .prepare('SELECT backup_id, filename FROM backups ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?')
    .all(MAX_RETAINED_BACKUPS) as Array<{ backup_id: string; filename: string }>;
  for (const o of overflow) {
    if (isSafeBackupFilename(o.filename)) {
      const p = path.join(host.backupDir, o.filename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    host.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(o.backup_id);
  }

  // 兜底清理磁盘上可能残留的超量 .yqbak 文件
  try {
    const onDisk = fs
      .readdirSync(host.backupDir)
      .filter((f) => isSafeBackupFilename(f))
      .map((f) => {
        const full = path.join(host.backupDir, f);
        return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const extra of onDisk.slice(MAX_RETAINED_BACKUPS)) {
      try {
        fs.unlinkSync(extra.full);
      } catch {
        // ignore transient unlink error
      }
    }
  } catch {
    // ignore fs listing edge cases
  }

  return { backup_id, filename, filePath, size_bytes: encrypted.length, created_at };
}

/**
 * 从加密 .yqbak 备份恢复数据库（SV-10）
 */
export function restoreFromEncryptedBackup(host: ArenaDatabase, blob: Buffer, keyHex?: string): void {
  const cfg = host.getConfig();
  const useKey = (keyHex ?? cfg.master_key_hex).trim();
  const plain = decryptBuffer(blob, useKey);
  // 校验 SQLite 文件头
  if (plain.subarray(0, 16).toString('ascii') !== 'SQLite format 3\0') {
    throw new Error('解密后的文件不是有效的 SQLite 数据库');
  }
  const localSerial = cfg.server_serial;
  const preRestore = path.join(
    host.backupDir,
    `.pre_restore_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.sqlite`,
  );
  host.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  fs.copyFileSync(host.dbPath, preRestore);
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
    // 完整自检：确保 SQLite integrity_check 与 server_config id=1 唯一行均通过
    const icRows = host.db.prepare('PRAGMA integrity_check').all() as Array<Record<string, string>>;
    const icVals = icRows.map((r) => String(Object.values(r)[0] ?? '').toLowerCase());
    if (icVals.length !== 1 || icVals[0] !== 'ok') {
      throw new Error(`备份数据库完整性校验失败：${icVals.join('; ')}`);
    }
    const row = host.db.prepare('SELECT COUNT(*) as c FROM server_config WHERE id = 1').get() as { c: number } | undefined;
    if (!row || row.c !== 1) {
      throw new Error('备份数据库缺少有效的 server_config 配置行');
    }
    // 换机恢复时保留本机硬件序列号（SV-10）
    if (keyHex && keyHex.trim() && keyHex.trim() !== cfg.master_key_hex) {
      host.db.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run(localSerial);
    }
    // 恢复后平滑补齐字段，确保外键约束开启，并执行计次防回滚审计（E408）
    host.initSchema();
    host.db.exec('PRAGMA foreign_keys = ON;');
    host.checkAndTouchMonotonicClock(new Date());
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
    fs.copyFileSync(preRestore, host.dbPath);
    if (fs.existsSync(preRestore)) fs.unlinkSync(preRestore);
    host.db = new DatabaseSync(host.dbPath);
    host.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    throw err;
  }
}
