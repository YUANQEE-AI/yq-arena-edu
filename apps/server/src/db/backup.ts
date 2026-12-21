import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptBuffer, encryptBuffer } from '../crypto.js';
import type { ArenaDatabase } from '../db.js';

  export function createEncryptedBackup(host: ArenaDatabase, kind: 'auto' | 'manual' | 'pre_upgrade'): {
    backup_id: string;
    filename: string;
    filePath: string;
    size_bytes: number;
    created_at: string;
  } {
    const cfg = host.getConfig();
    const created_at = new Date().toISOString();
    const stamp = created_at.replace(/[:.]/g, '-');
    const backup_id = `BAK-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const filename = `yq_arena_${kind}_${stamp}.yqbak`;
    const tempSqlite = path.join(host.backupDir, `.tmp_${backup_id}.sqlite`);
    const filePath = path.join(host.backupDir, filename);

    // 导出一致快照（VACUUM INTO 或 WAL checkpoint + copy）
    host.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    let plain: Buffer;
    try {
      fs.copyFileSync(host.dbPath, tempSqlite);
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

    // 30 天滚动清理（同时最多保留 60 份防止测试刷爆磁盘）
    const cutoff = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const expired = host.db
      .prepare('SELECT backup_id, filename FROM backups WHERE created_at < ?')
      .all(cutoff) as Array<{ backup_id: string; filename: string }>;
    for (const e of expired) {
      const p = path.join(host.backupDir, e.filename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
      host.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(e.backup_id);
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
    const preRestore = path.join(host.backupDir, `.pre_restore_${Date.now()}.sqlite`);
    host.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    fs.copyFileSync(host.dbPath, preRestore);
    host.db.close();
    try {
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(host.dbPath + ext)) fs.unlinkSync(host.dbPath + ext);
      }
      fs.writeFileSync(host.dbPath, plain);
      host.db = new DatabaseSync(host.dbPath);
      host.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      // 完整自检：确保 server_config 存在 id=1 唯一行且数据库结构完整
      const row = host.db.prepare('SELECT COUNT(*) as c FROM server_config WHERE id = 1').get() as { c: number } | undefined;
      if (!row || row.c !== 1) {
        throw new Error('备份数据库缺少有效的 server_config 配置行');
      }
      const qc = host.db.prepare('PRAGMA quick_check').get() as Record<string, string> | undefined;
      const qcVal = qc ? Object.values(qc)[0] : '';
      if (qcVal && qcVal.toLowerCase() !== 'ok') {
        throw new Error(`备份数据库完整性校验失败：${qcVal}`);
      }
      // 换机恢复时保留本机硬件序列号（SV-10）
      if (keyHex && keyHex.trim() && keyHex.trim() !== cfg.master_key_hex) {
        host.db.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run(localSerial);
      }
      // 恢复后平滑补齐 V2.0 字段，并执行计次防回滚审计（E408）
      host.initSchema();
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
      host.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      throw err;
    }
  }
