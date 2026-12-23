use crate::crypto::{decrypt_buffer, encrypt_buffer};
use crate::db::ArenaDb;
use chrono::{Duration, Utc};
use rand::RngCore;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::fs;

const MAX_RETAINED_BACKUPS: i64 = 60;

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
        let mut rnd = [0u8; 2];
        rand::thread_rng().fill_bytes(&mut rnd);
        let backup_id = format!("BAK-{}-{}", Utc::now().timestamp_millis(), hex::encode(rnd));
        let filename = format!("yq_arena_{effective_kind}_{stamp}.yqbak");
        let temp_sqlite = self.backup_dir.join(format!(".tmp_{backup_id}.sqlite"));
        let file_path = self.backup_dir.join(&filename);

        let plain = {
            let conn = self.conn.lock().unwrap();
            let _ = fs::remove_file(&temp_sqlite);
            let target_str = temp_sqlite.to_string_lossy().to_string();
            let vacuum_res = conn.execute("VACUUM INTO ?1", params![&target_str]);
            if let Err(err) = vacuum_res {
                let _ = fs::remove_file(&temp_sqlite);
                return Err(format!("atomic backup VACUUM INTO failed: {err}"));
            }
            let bytes = fs::read(&temp_sqlite).map_err(|e| e.to_string());
            let _ = fs::remove_file(&temp_sqlite);
            bytes?
        };

        let encrypted = encrypt_buffer(&plain, &cfg.master_key_hex)?;
        fs::write(&file_path, &encrypted).map_err(|e| e.to_string())?;

        let cutoff = (Utc::now() - Duration::days(30)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        {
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
            if let Ok(mut stmt) = conn.prepare(
                "SELECT backup_id, filename FROM backups ORDER BY created_at DESC LIMIT -1 OFFSET ?1",
            ) {
                let overflow: Vec<(String, String)> = stmt
                    .query_map(params![MAX_RETAINED_BACKUPS], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map(|rows| rows.flatten().collect())
                    .unwrap_or_default();
                for (bid, fname) in overflow {
                    if is_valid_backup_filename(&fname) {
                        let _ = fs::remove_file(self.backup_dir.join(&fname));
                    }
                    let _ = conn.execute("DELETE FROM backups WHERE backup_id = ?1", params![bid]);
                }
            };
        }

        Ok(json!({
            "backup_id": backup_id,
            "filename": filename,
            "filePath": file_path.to_string_lossy(),
            "size_bytes": encrypted.len(),
            "created_at": created_at,
        }))
    }

    pub fn restore_from_encrypted_backup(&self, blob: &[u8], key_hex: Option<&str>) -> Result<(), String> {
        let cfg = self.get_config();
        let use_key = key_hex.map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or(&cfg.master_key_hex);
        let plain = decrypt_buffer(blob, use_key)?;
        if plain.len() < 16 || &plain[..16] != b"SQLite format 3\0" {
            return Err("解密后的文件不是有效的 SQLite 数据库".to_string());
        }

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
            Ok(())
        })();
        cleanup_validate();
        precheck?;

        let local_serial = cfg.server_serial.clone();
        let pre_restore = self.backup_dir.join(format!(".pre_restore_{}.sqlite", Utc::now().timestamp_millis()));

        let mut conn_guard = self.conn.lock().unwrap();
        let _ = conn_guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        fs::copy(&self.db_path, &pre_restore).map_err(|e| e.to_string())?;

        // Replace live connection with a temporary in-memory handle while swapping file
        let dummy = Connection::open_in_memory().map_err(|e| e.to_string())?;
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
            *conn_guard = next;
            Ok(())
        })();

        if let Err(err) = restore_result {
            for ext in ["-wal", "-shm"] {
                let p = self.db_path.with_file_name(format!("arena_edu.sqlite{ext}"));
                let _ = fs::remove_file(p);
            }
            let _ = fs::copy(&pre_restore, &self.db_path);
            let _ = fs::remove_file(&pre_restore);
            if let Ok(reopen) = Connection::open(&self.db_path) {
                let _ = reopen.execute_batch(
                    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
                );
                *conn_guard = reopen;
            }
            return Err(err);
        }

        let _ = fs::remove_file(&pre_restore);
        drop(conn_guard);
        let _ = self.check_and_touch_monotonic_clock(Utc::now());
        Ok(())
    }
}
