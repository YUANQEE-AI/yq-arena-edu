use crate::crypto::{decrypt_buffer, encrypt_buffer};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::time::SystemTime;

const MAX_RETAINED_BACKUPS: usize = 60;
const MAX_RETAINED_AUTO_BACKUPS: i64 = 30;
const MAX_RETAINED_MANUAL_BACKUPS: i64 = 30;

fn max_rfc3339_opt(a: Option<&str>, b: Option<&str>) -> Option<String> {
    match (a, b) {
        (None, None) => None,
        (Some(x), None) => Some(x.to_string()),
        (None, Some(y)) => Some(y.to_string()),
        (Some(x), Some(y)) => {
            if let (Ok(dx), Ok(dy)) = (DateTime::parse_from_rfc3339(x), DateTime::parse_from_rfc3339(y)) {
                if dy.timestamp_millis() > dx.timestamp_millis() {
                    Some(y.to_string())
                } else {
                    Some(x.to_string())
                }
            } else if y > x {
                Some(y.to_string())
            } else {
                Some(x.to_string())
            }
        }
    }
}

fn build_emergency_fallback_connection(cfg: &ServerConfigRow) -> Option<Connection> {
    let fallback = Connection::open_in_memory().ok()?;
    let _ = crate::db::schema::init_schema(&fallback);
    let _ = fallback.execute(
        r#"INSERT OR REPLACE INTO server_config (
            id, server_serial, school_name, venue_name, network_address, setup_completed,
            server_version, runtime_version, client_version, curriculum_version_label,
            master_key_hex, token_secret_hex, remote_support_enabled, remote_support_expires_at,
            remote_support_purpose, initial_admin_otp, last_backup_at, last_backup_status,
            lab_seat_claim_mode, last_monotonic_ts, meter_security_locked, meter_security_reason,
            default_locale
        ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)"#,
        params![
            &cfg.server_serial,
            &cfg.school_name,
            &cfg.venue_name,
            &cfg.network_address,
            if cfg.setup_completed { 1 } else { 0 },
            &cfg.server_version,
            &cfg.runtime_version,
            &cfg.client_version,
            &cfg.curriculum_version_label,
            &cfg.master_key_hex,
            &cfg.token_secret_hex,
            if cfg.remote_support_enabled { 1 } else { 0 },
            cfg.remote_support_expires_at.as_deref(),
            cfg.remote_support_purpose.as_deref(),
            cfg.initial_admin_otp.as_deref(),
            cfg.last_backup_at.as_deref(),
            cfg.last_backup_status.as_deref(),
            if cfg.lab_seat_claim_mode { 1 } else { 0 },
            cfg.last_monotonic_ts.as_deref(),
            if cfg.meter_security_locked { 1 } else { 0 },
            cfg.meter_security_reason.as_deref(),
            &cfg.default_locale,
        ],
    );
    Some(fallback)
}

pub fn is_valid_backup_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('.')
        || !trimmed.ends_with(".yqbak")
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
    {
        return false;
    }
    trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

impl ArenaDb {
    pub fn create_encrypted_backup(&self, kind: &str) -> Result<Value, String> {
        let cfg = self.get_config();
        let created_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let stamp = created_at.replace([':', '.'], "-");
        let safe_kind: String = kind
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
            .collect();
        let effective_kind = if safe_kind.is_empty() { "manual" } else { &safe_kind };
        let mut rnd = [0u8; 4];
        rand::thread_rng().fill_bytes(&mut rnd);
        let rand_hex = hex::encode(rnd);
        let backup_id = format!("BAK-{}-{}", Utc::now().timestamp_millis(), &rand_hex[..4]);
        let filename = format!("yq_arena_{effective_kind}_{stamp}_{rand_hex}.yqbak");
        let temp_sqlite = self.backup_dir.join(format!(".tmp_{backup_id}_{rand_hex}.sqlite"));
        let file_path = self.backup_dir.join(&filename);

        {
            let conn = self.conn.lock().unwrap();
            let _ = fs::remove_file(&temp_sqlite);
            let target_str = temp_sqlite.to_string_lossy().to_string();
            let vacuum_res = conn.execute("VACUUM INTO ?1", params![&target_str]);
            if let Err(err) = vacuum_res {
                let _ = fs::remove_file(&temp_sqlite);
                return Err(format!("atomic backup VACUUM INTO failed: {err}"));
            }
        }
        // Read temp snapshot outside self.conn lock so DB queries are never blocked on file I/O
        let plain_res = fs::read(&temp_sqlite).map_err(|e| e.to_string());
        let _ = fs::remove_file(&temp_sqlite);
        let plain = plain_res?;

        let encrypted = encrypt_buffer(&plain, &cfg.master_key_hex)?;
        fs::write(&file_path, &encrypted).map_err(|e| e.to_string())?;

        let cutoff = (Utc::now() - Duration::days(30)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let tracked_filenames: HashSet<String> = {
            let conn = self.conn.lock().unwrap();
            let _ = conn.execute(
                "INSERT INTO backups (backup_id, filename, size_bytes, kind, status, created_at) VALUES (?1, ?2, ?3, ?4, '成功', ?5)",
                params![&backup_id, &filename, encrypted.len() as i64, effective_kind, &created_at],
            );
            let _ = conn.execute(
                "UPDATE server_config SET last_backup_at = ?1, last_backup_status = '成功' WHERE id = 1",
                params![&created_at],
            );
            if let Ok(mut stmt) = conn.prepare("SELECT backup_id, filename FROM backups WHERE created_at < ?1") {
                let expired: Vec<(String, String)> = stmt
                    .query_map(params![&cutoff], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map(|rows| rows.flatten().collect())
                    .unwrap_or_default();
                for (bid, fname) in expired {
                    if is_valid_backup_filename(&fname) {
                        let _ = fs::remove_file(self.backup_dir.join(&fname));
                    }
                    let _ = conn.execute("DELETE FROM backups WHERE backup_id = ?1", params![bid]);
                }
            }
            // Protect 'auto' backups from being evicted by repeated manual backup requests
            for (sql, limit) in [
                (
                    "SELECT backup_id, filename FROM backups WHERE kind = 'auto' ORDER BY created_at DESC LIMIT -1 OFFSET ?1",
                    MAX_RETAINED_AUTO_BACKUPS,
                ),
                (
                    "SELECT backup_id, filename FROM backups WHERE kind != 'auto' ORDER BY created_at DESC LIMIT -1 OFFSET ?1",
                    MAX_RETAINED_MANUAL_BACKUPS,
                ),
            ] {
                if let Ok(mut stmt) = conn.prepare(sql) {
                    let overflow: Vec<(String, String)> = stmt
                        .query_map(params![limit], |r| Ok((r.get(0)?, r.get(1)?)))
                        .map(|rows| rows.flatten().collect())
                        .unwrap_or_default();
                    for (bid, fname) in overflow {
                        if is_valid_backup_filename(&fname) {
                            let _ = fs::remove_file(self.backup_dir.join(&fname));
                        }
                        let _ = conn.execute("DELETE FROM backups WHERE backup_id = ?1", params![bid]);
                    }
                }
            }
            conn.prepare("SELECT filename FROM backups")
                .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|rows| rows.flatten().collect()))
                .unwrap_or_default()
        };

        // Sweep orphan .yqbak files on disk if total exceeds MAX_RETAINED_BACKUPS (preserving auto backups first)
        self.sweep_orphan_backup_files(&tracked_filenames);

        Ok(json!({
            "backup_id": backup_id,
            "filename": filename,
            "filePath": file_path.to_string_lossy(),
            "size_bytes": encrypted.len(),
            "created_at": created_at,
        }))
    }

    fn sweep_orphan_backup_files(&self, tracked_filenames: &HashSet<String>) {
        let Ok(entries) = fs::read_dir(&self.backup_dir) else {
            return;
        };
        let mut all_valid: Vec<(String, bool, SystemTime)> = Vec::new();
        for ent in entries.flatten() {
            let Some(name) = ent.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if !is_valid_backup_filename(&name) {
                continue;
            }
            let is_auto = name.starts_with("yq_arena_auto_");
            let mtime = ent
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            all_valid.push((name, is_auto, mtime));
        }
        if all_valid.len() <= MAX_RETAINED_BACKUPS {
            return;
        }
        let excess = all_valid.len() - MAX_RETAINED_BACKUPS;
        let mut orphans: Vec<(String, bool, SystemTime)> = all_valid
            .into_iter()
            .filter(|(name, _, _)| !tracked_filenames.contains(name))
            .collect();
        // Evict non-auto orphans before auto orphans, oldest first
        orphans.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.2.cmp(&b.2)));
        for (name, _, _) in orphans.into_iter().take(excess) {
            let _ = fs::remove_file(self.backup_dir.join(name));
        }
    }

    pub fn restore_from_encrypted_backup(&self, blob: &[u8], key_hex: Option<&str>) -> Result<(), String> {
        let _restore_guard = self.restore_lock.lock().unwrap();
        let cfg = self.get_config();
        let use_key = key_hex.map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or(&cfg.master_key_hex);
        let plain = decrypt_buffer(blob, use_key)?;
        if plain.len() < 16 || &plain[..16] != b"SQLite format 3\0" {
            return Err("解密后的文件不是有效的 SQLite 数据库".to_string());
        }

        // Verify .meter_guard.json against the PRE-RESTORE master key before touching DB
        let pre_guard = self.verify_meter_guard_file(&cfg.master_key_hex, &cfg.server_serial)?;
        let (pre_vc, pre_mid): (i64, i64) = {
            let conn = self.conn.lock().unwrap();
            let vc: i64 = conn
                .query_row("SELECT COUNT(*) FROM meter_vouchers", [], |r| r.get(0))
                .unwrap_or(0);
            let mid: i64 = conn
                .query_row("SELECT COALESCE(MAX(id), 0) FROM meter_ledger", [], |r| r.get(0))
                .unwrap_or(0);
            (vc, mid)
        };
        let req_vc = pre_vc.max(pre_guard.as_ref().map(|g| g.voucher_count).unwrap_or(0));
        let req_mid = pre_mid.max(pre_guard.as_ref().map(|g| g.max_ledger_id).unwrap_or(0));
        let req_mono = max_rfc3339_opt(
            cfg.last_monotonic_ts.as_deref(),
            pre_guard.as_ref().and_then(|g| g.last_ts.as_deref()),
        );

        // Pre-validate decrypted SQLite file on an isolated temporary connection BEFORE touching self.conn
        let mut rnd = [0u8; 4];
        rand::thread_rng().fill_bytes(&mut rnd);
        let temp_validate = self.backup_dir.join(format!(
            ".validate_restore_{}_{}.sqlite",
            Utc::now().timestamp_millis(),
            hex::encode(rnd)
        ));
        let cleanup_validate = || {
            let _ = fs::remove_file(&temp_validate);
            for ext in ["-wal", "-shm"] {
                let side = temp_validate.with_file_name(format!(
                    "{}{ext}",
                    temp_validate.file_name().and_then(|n| n.to_str()).unwrap_or("")
                ));
                let _ = fs::remove_file(side);
            }
        };
        if let Err(e) = fs::write(&temp_validate, &plain) {
            cleanup_validate();
            return Err(format!("写入校验临时库失败：{e}"));
        }
        let precheck: Result<(), String> = (|| {
            let probe = Connection::open(&temp_validate).map_err(|e| format!("无法打开备份数据库：{e}"))?;
            let integrity_rows: Vec<String> = probe
                .prepare("PRAGMA integrity_check")
                .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|rows| rows.flatten().collect()))
                .map_err(|e| format!("备份数据库完整性检查失败：{e}"))?;
            if integrity_rows.len() != 1 || !integrity_rows[0].eq_ignore_ascii_case("ok") {
                return Err(format!(
                    "备份数据库完整性校验失败：{}",
                    integrity_rows.join("; ")
                ));
            }
            let cnt: i64 = probe
                .query_row("SELECT COUNT(*) FROM server_config WHERE id = 1", [], |r| r.get(0))
                .map_err(|_| "备份数据库缺少有效的 server_config 配置行".to_string())?;
            if cnt != 1 {
                return Err("备份数据库缺少有效的 server_config 配置行".to_string());
            }
            let _: i64 = probe
                .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
                .map_err(|_| "备份数据库缺少有效的 users 表".to_string())?;

            // Prevent rolling back metered voucher/ledger watermarks via older or cross-key backups
            if req_vc > 0 || req_mid > 0 {
                let cand_vc: i64 = probe
                    .query_row("SELECT COUNT(*) FROM meter_vouchers", [], |r| r.get(0))
                    .unwrap_or(0);
                let cand_mid: i64 = probe
                    .query_row("SELECT COALESCE(MAX(id), 0) FROM meter_ledger", [], |r| r.get(0))
                    .unwrap_or(0);
                if cand_vc < req_vc || cand_mid < req_mid {
                    return Err(format!(
                        "备份中的计次账本水位（{cand_vc}/{cand_mid}）低于本机历史水位（{req_vc}/{req_mid}），禁止通过旧备份回滚点券（E408）"
                    ));
                }
            }
            Ok(())
        })();
        cleanup_validate();
        precheck?;

        let local_serial = cfg.server_serial.clone();
        let pre_restore = self.backup_dir.join(format!(
            ".pre_restore_{}_{}.sqlite",
            Utc::now().timestamp_millis(),
            hex::encode(rnd)
        ));

        let mut conn_guard = self.conn.lock().unwrap();
        let _ = fs::remove_file(&pre_restore);
        let pre_restore_str = pre_restore.to_string_lossy().to_string();
        if let Err(err) = conn_guard.execute("VACUUM INTO ?1", params![&pre_restore_str]) {
            let _ = fs::remove_file(&pre_restore);
            return Err(format!("创建恢复前回滚快照失败：{err}"));
        }

        // Replace live connection with a valid fallback handle while swapping file (never empty in-memory DB)
        let dummy = build_emergency_fallback_connection(&cfg)
            .ok_or_else(|| "无法准备临时恢复连接".to_string())?;
        let old = std::mem::replace(&mut *conn_guard, dummy);
        drop(old);

        let restore_result: Result<(), String> = (|| {
            for ext in ["-wal", "-shm"] {
                let p = self.db_path.with_file_name(format!("arena_edu.sqlite{ext}"));
                let _ = fs::remove_file(p);
            }
            fs::write(&self.db_path, &plain).map_err(|e| e.to_string())?;
            let next = Connection::open(&self.db_path).map_err(|e| e.to_string())?;
            next.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA busy_timeout = 5000;",
            )
            .map_err(|e| e.to_string())?;
            if use_key != cfg.master_key_hex {
                let _ = next.execute(
                    "UPDATE server_config SET server_serial = ?1 WHERE id = 1",
                    params![&local_serial],
                );
            }
            crate::db::schema::init_schema(&next).map_err(|e| e.to_string())?;
            if let Some(ref floor_ts) = req_mono {
                let cur_ts: Option<String> = next
                    .query_row("SELECT last_monotonic_ts FROM server_config WHERE id = 1", [], |r| r.get(0))
                    .ok()
                    .flatten();
                if let Some(merged) = max_rfc3339_opt(cur_ts.as_deref(), Some(floor_ts.as_str())) {
                    let _ = next.execute(
                        "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
                        params![&merged],
                    );
                }
            }
            *conn_guard = next;
            Ok(())
        })();

        if let Err(err) = restore_result {
            for ext in ["-wal", "-shm"] {
                let p = self.db_path.with_file_name(format!("arena_edu.sqlite{ext}"));
                let _ = fs::remove_file(p);
            }
            let copy_ok = fs::copy(&pre_restore, &self.db_path).is_ok();
            let reopened = if copy_ok {
                Connection::open(&self.db_path).ok()
            } else {
                None
            };
            if let Some(reopen) = reopened {
                let _ = reopen.execute_batch(
                    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
                );
                *conn_guard = reopen;
                let _ = fs::remove_file(&pre_restore);
            } else if let Ok(fallback_pre) = Connection::open(&pre_restore) {
                // Double-failure recovery: keep serving from intact pre_restore snapshot instead of panicking
                let _ = fallback_pre.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
                *conn_guard = fallback_pre;
            }
            return Err(err);
        }

        let _ = fs::remove_file(&pre_restore);
        // Re-sign .meter_guard.json with the restored DB's master key if cross-key restore occurred
        if use_key != cfg.master_key_hex && (pre_guard.is_some() || req_vc > 0 || req_mid > 0) {
            drop(conn_guard);
            let next_cfg = self.get_config();
            let conn_again = self.conn.lock().unwrap();
            self.write_meter_guard_file_locked(&conn_again, &next_cfg);
        } else {
            drop(conn_guard);
        }
        let _ = self.check_and_touch_monotonic_clock(Utc::now());
        Ok(())
    }
}
