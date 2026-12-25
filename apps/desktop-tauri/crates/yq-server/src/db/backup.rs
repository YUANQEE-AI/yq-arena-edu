use crate::crypto::{decrypt_buffer, encrypt_buffer, verify_signed_license_file};
use crate::db::metering::{ct_hash_eq, read_config_in_conn, verify_meter_ledger_and_vouchers};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fmt;
use std::fs;
use std::time::SystemTime;

const MAX_RETAINED_BACKUPS: usize = 60;
const MAX_RETAINED_AUTO_BACKUPS: i64 = 30;
const MAX_RETAINED_MANUAL_BACKUPS: i64 = 20;
const MAX_RETAINED_PRE_UPGRADE_BACKUPS: i64 = 10;
const CLOCK_ROLLBACK_TOLERANCE_MS: i64 = 10 * 60 * 1000;

#[derive(Debug, Clone)]
pub enum BackupRestoreError {
    InProgress,
    CloudLocked(String),
    SecurityViolation(String),
    Invalid(String),
}

impl fmt::Display for BackupRestoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InProgress => write!(f, "正在执行加密备份恢复，请勿并发重复操作"),
            Self::CloudLocked(msg) => write!(f, "{msg}"),
            Self::SecurityViolation(msg) => write!(f, "{msg}"),
            Self::Invalid(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for BackupRestoreError {}

struct PreRestoreSecuritySnapshot {
    cloud_locked: bool,
    cloud_lock_reason: Option<String>,
    cloud_last_signed_policy_at: Option<String>,
    hq_public_key_pem: Option<String>,
    hq_api_url: Option<String>,
    hq_sync_enabled: bool,
    meter_security_locked: bool,
    meter_security_reason: Option<String>,
}

fn read_security_snapshot(conn: &Connection) -> PreRestoreSecuritySnapshot {
    conn.query_row(
        r#"SELECT COALESCE(cloud_locked, 0), cloud_lock_reason, cloud_last_signed_policy_at,
                  hq_public_key_pem, hq_api_url, COALESCE(hq_sync_enabled, 1),
                  COALESCE(meter_security_locked, 0), meter_security_reason
           FROM server_config WHERE id = 1"#,
        [],
        |r| {
            Ok(PreRestoreSecuritySnapshot {
                cloud_locked: r.get::<_, i64>(0)? != 0,
                cloud_lock_reason: r.get(1)?,
                cloud_last_signed_policy_at: r.get(2)?,
                hq_public_key_pem: r.get(3)?,
                hq_api_url: r.get(4)?,
                hq_sync_enabled: r.get::<_, i64>(5)? != 0,
                meter_security_locked: r.get::<_, i64>(6)? != 0,
                meter_security_reason: r.get(7)?,
            })
        },
    )
    .unwrap_or(PreRestoreSecuritySnapshot {
        cloud_locked: false,
        cloud_lock_reason: None,
        cloud_last_signed_policy_at: None,
        hq_public_key_pem: None,
        hq_api_url: None,
        hq_sync_enabled: true,
        meter_security_locked: false,
        meter_security_reason: None,
    })
}

fn read_live_meter_watermarks(conn: &Connection) -> (i64, i64, Option<String>, HashSet<String>) {
    let vc: i64 = conn
        .query_row("SELECT COUNT(*) FROM meter_vouchers", [], |r| r.get(0))
        .unwrap_or(0);
    let mid: i64 = conn
        .query_row("SELECT COALESCE(MAX(id), 0) FROM meter_ledger", [], |r| r.get(0))
        .unwrap_or(0);
    let lh: Option<String> = conn
        .query_row(
            "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let hashes: HashSet<String> = conn
        .prepare("SELECT voucher_hash FROM meter_vouchers")
        .and_then(|mut s| {
            s.query_map([], |r| r.get::<_, String>(0))
                .map(|rows| rows.flatten().map(|h| h.trim().to_string()).collect())
        })
        .unwrap_or_default();
    (vc, mid, lh, hashes)
}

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
        let Ok(_backup_guard) = self.restore_lock.try_lock() else {
            return Err("正在执行加密备份或恢复操作，请勿并发重复操作".to_string());
        };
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
            // Protect auto / manual / pre_upgrade backups in separate retention buckets (matching Node)
            for (sql, limit) in [
                (
                    "SELECT backup_id, filename FROM backups WHERE kind = 'auto' ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?1",
                    MAX_RETAINED_AUTO_BACKUPS,
                ),
                (
                    "SELECT backup_id, filename FROM backups WHERE kind = 'manual' ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?1",
                    MAX_RETAINED_MANUAL_BACKUPS,
                ),
                (
                    "SELECT backup_id, filename FROM backups WHERE kind = 'pre_upgrade' ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?1",
                    MAX_RETAINED_PRE_UPGRADE_BACKUPS,
                ),
                (
                    "SELECT backup_id, filename FROM backups WHERE kind NOT IN ('auto', 'manual', 'pre_upgrade') ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?1",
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

    pub fn restore_from_encrypted_backup(
        &self,
        blob: &[u8],
        key_hex: Option<&str>,
    ) -> Result<(), BackupRestoreError> {
        let Ok(_restore_guard) = self.restore_lock.try_lock() else {
            return Err(BackupRestoreError::InProgress);
        };
        let cfg = self.get_config();
        let pre_sec = {
            let conn = self.conn.lock().unwrap();
            read_security_snapshot(&conn)
        };
        if pre_sec.cloud_locked {
            return Err(BackupRestoreError::CloudLocked(
                pre_sec.cloud_lock_reason.unwrap_or_else(|| {
                    "当前节点处于总部远程锁定状态，禁止执行备份恢复".to_string()
                }),
            ));
        }
        if pre_sec.meter_security_locked {
            return Err(BackupRestoreError::SecurityViolation(format!(
                "E408: {}，禁止通过备份恢复清除安全锁定",
                pre_sec
                    .meter_security_reason
                    .unwrap_or_else(|| "计次账本或时钟校验异常已锁定".to_string())
            )));
        }

        let use_key = key_hex
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(&cfg.master_key_hex);
        let key_changed = use_key != cfg.master_key_hex;
        let plain = decrypt_buffer(blob, use_key).map_err(BackupRestoreError::Invalid)?;
        if plain.len() < 16 || &plain[..16] != b"SQLite format 3\0" {
            return Err(BackupRestoreError::Invalid(
                "解密后的文件不是有效的 SQLite 数据库".to_string(),
            ));
        }

        // Snapshot pre-restore .meter_guard.json raw bytes for atomic rollback and TOCTOU check
        let pre_guard_bytes = fs::read(&self.meter_guard_path).ok();

        // Verify .meter_guard.json against the PRE-RESTORE master key before touching DB
        let pre_guard = self
            .verify_meter_guard_file(&cfg.master_key_hex, &cfg.server_serial)
            .map_err(|reason| {
                BackupRestoreError::SecurityViolation(format!("E408: {reason}，拒绝执行备份恢复"))
            })?;

        let (pre_vc, pre_mid, pre_last_hash, pre_voucher_hashes) = {
            let conn = self.conn.lock().unwrap();
            read_live_meter_watermarks(&conn)
        };
        let req_vc = pre_vc.max(pre_guard.as_ref().map(|g| g.voucher_count).unwrap_or(0));
        let req_mid = pre_mid.max(pre_guard.as_ref().map(|g| g.max_ledger_id).unwrap_or(0));
        let req_mono = max_rfc3339_opt(
            cfg.last_monotonic_ts.as_deref(),
            pre_guard.as_ref().and_then(|g| g.last_ts.as_deref()),
        );
        let pre_guard_ts_ms = pre_guard
            .as_ref()
            .and_then(|g| g.last_ts.as_deref())
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.timestamp_millis());

        // Trusted public keys for staging verification: compiled-in vendor root + pre-restore pinned HQ pubkey ONLY!
        let mut pre_trusted_keys = vec![self.public_key_pem.clone()];
        if let Some(pinned) = pre_sec
            .hq_public_key_pem
            .as_deref()
            .map(str::trim)
            .filter(|s| s.contains("BEGIN PUBLIC KEY"))
        {
            if !pre_trusted_keys.iter().any(|k| k == pinned) {
                pre_trusted_keys.push(pinned.to_string());
            }
        }
        let local_serial = cfg.server_serial.clone();
        let expected_region = Self::expected_region_code();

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
            return Err(BackupRestoreError::Invalid(format!("写入校验临时库失败：{e}")));
        }

        let precheck: Result<bool, BackupRestoreError> = (|| {
            let probe = Connection::open(&temp_validate)
                .map_err(|e| BackupRestoreError::Invalid(format!("无法打开备份数据库：{e}")))?;
            let integrity_rows: Vec<String> = probe
                .prepare("PRAGMA integrity_check")
                .and_then(|mut s| {
                    s.query_map([], |r| r.get::<_, String>(0))
                        .map(|rows| rows.flatten().collect())
                })
                .map_err(|e| BackupRestoreError::Invalid(format!("备份数据库完整性检查失败：{e}")))?;
            if integrity_rows.len() != 1 || !integrity_rows[0].eq_ignore_ascii_case("ok") {
                return Err(BackupRestoreError::Invalid(format!(
                    "备份数据库完整性校验失败：{}",
                    integrity_rows.join("; ")
                )));
            }
            let (staging_master_key, staging_mono_ts): (String, Option<String>) = probe
                .query_row(
                    "SELECT master_key_hex, last_monotonic_ts FROM server_config WHERE id = 1",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| {
                    BackupRestoreError::Invalid("备份数据库缺少有效的 server_config 配置行".to_string())
                })?;
            if staging_master_key.trim().is_empty() {
                return Err(BackupRestoreError::Invalid(
                    "备份数据库缺少有效的 master_key_hex 配置".to_string(),
                ));
            }
            let _: i64 = probe
                .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
                .map_err(|_| BackupRestoreError::Invalid("备份数据库缺少有效的 users 表".to_string()))?;

            let tables: HashSet<String> = probe
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
                .and_then(|mut s| {
                    s.query_map([], |r| r.get::<_, String>(0))
                        .map(|rows| rows.flatten().collect())
                })
                .unwrap_or_default();

            // P0-1: Cryptographically verify every active license row in the backup against pre-restore trusted keys ONLY
            let mut deactivate_foreign_license = false;
            if tables.contains("licenses") {
                let mut lic_stmt = probe
                    .prepare("SELECT signed_json FROM licenses WHERE is_current = 1")
                    .map_err(|e| {
                        BackupRestoreError::SecurityViolation(format!(
                            "E408: 读取备份授权表失败：{e}"
                        ))
                    })?;
                let lic_rows = lic_stmt
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(|e| {
                        BackupRestoreError::SecurityViolation(format!(
                            "E408: 遍历备份授权表失败：{e}"
                        ))
                    })?;
                for raw_res in lic_rows {
                    let raw_json = raw_res.map_err(|e| {
                        BackupRestoreError::SecurityViolation(format!(
                            "E408: 读取备份授权记录失败：{e}"
                        ))
                    })?;
                    let parsed: Value = serde_json::from_str(&raw_json).map_err(|_| {
                        BackupRestoreError::SecurityViolation(
                            "E408: 备份中的授权文件签名校验失败，拒绝恢复".to_string(),
                        )
                    })?;
                    let sig = parsed
                        .get("signature")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or("");
                    if sig == "DEMO_LOCAL_SEED" {
                        if self.production_mode {
                            return Err(BackupRestoreError::SecurityViolation(
                                "E408: 正式商业版禁止恢复演示种子授权，拒绝恢复".to_string(),
                            ));
                        }
                        if !parsed.get("payload").is_some_and(|p| p.is_object()) {
                            return Err(BackupRestoreError::SecurityViolation(
                                "E408: 备份中的授权文件签名校验失败，拒绝恢复".to_string(),
                            ));
                        }
                        continue;
                    }
                    let file_serial = parsed
                        .pointer("/payload/server_serial")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            BackupRestoreError::SecurityViolation(
                                "E408: 备份中的授权文件签名校验失败，拒绝恢复".to_string(),
                            )
                        })?;
                    // First verify Ed25519 signature, format, locale, and region against pre-restore trusted keys ONLY
                    verify_signed_license_file(
                        &parsed,
                        file_serial,
                        &pre_trusted_keys,
                        Some(&expected_region),
                    )
                    .map_err(|_| {
                        BackupRestoreError::SecurityViolation(
                            "E408: 备份中的授权文件签名校验失败，拒绝恢复".to_string(),
                        )
                    })?;
                    // Now enforce hardware serial binding
                    if file_serial != local_serial {
                        if key_changed {
                            // Legitimate cross-machine migration: preserve teaching data, deactivate foreign license post-swap
                            deactivate_foreign_license = true;
                        } else {
                            return Err(BackupRestoreError::SecurityViolation(format!(
                                "E408: 备份中的授权文件绑定序列号（{file_serial}）与本机（{local_serial}）不符，拒绝恢复"
                            )));
                        }
                    }
                }
            }

            let mut staging_high_water_ms: Option<i64> = staging_mono_ts
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.timestamp_millis());

            // P0-2: Verify meter_vouchers Ed25519 signatures and meter_ledger HMAC chain + provenance
            let summary = verify_meter_ledger_and_vouchers(
                &probe,
                &staging_master_key,
                &local_serial,
                &pre_trusted_keys,
                self.production_mode,
                Some((pre_mid, &pre_voucher_hashes)),
                true,
            )
            .map_err(|reason| BackupRestoreError::SecurityViolation(format!("E408: {reason}")))?;

            let cand_vc = summary.voucher_count;
            let cand_mid = summary.max_ledger_id;
            let ledger_hash_by_id = summary.ledger_hash_by_id;
            if let Some(ref ts) = summary.max_ledger_ts {
                if let Ok(dt) = DateTime::parse_from_rfc3339(ts) {
                    let ms = dt.timestamp_millis();
                    if staging_high_water_ms.is_none_or(|cur| ms > cur) {
                        staging_high_water_ms = Some(ms);
                    }
                }
            }

            // Prevent rolling back metered voucher/ledger watermarks via older or cross-key backups
            if cand_vc < req_vc || cand_mid < req_mid {
                return Err(BackupRestoreError::SecurityViolation(format!(
                    "E408: 备份中的计次账本水位（{cand_vc}/{cand_mid}）低于本机历史水位（{req_vc}/{req_mid}），禁止通过旧备份回滚点券"
                )));
            }
            if let Some(ref g) = pre_guard {
                if g.max_ledger_id > 0 {
                    let anchor_ok = ledger_hash_by_id
                        .get(&g.max_ledger_id)
                        .is_some_and(|h| ct_hash_eq(h, &g.last_entry_hash));
                    if !anchor_ok {
                        return Err(BackupRestoreError::SecurityViolation(format!(
                            "E408: 备份计次账本锚点哈希与当前安全哨兵（水位 #{}）不一致，疑似跨密钥或分叉回滚，已拒绝恢复",
                            g.max_ledger_id
                        )));
                    }
                }
            }
            // P2-5: Independently verify live DB pre_last_hash even when pre_guard exists with max_ledger_id == 0
            if pre_mid > 0 {
                if let Some(ref expected_h) = pre_last_hash {
                    let anchor_ok = ledger_hash_by_id
                        .get(&pre_mid)
                        .is_some_and(|h| ct_hash_eq(h, expected_h));
                    if !anchor_ok {
                        return Err(BackupRestoreError::SecurityViolation(format!(
                            "E408: 备份计次账本锚点哈希与本机账本（水位 #{pre_mid}）不一致，已拒绝恢复"
                        )));
                    }
                }
            }
            if let Some(g_ts_ms) = pre_guard_ts_ms {
                if (req_vc > 0 || req_mid > 0)
                    && staging_high_water_ms
                        .is_none_or(|hw| hw + CLOCK_ROLLBACK_TOLERANCE_MS < g_ts_ms)
                {
                    return Err(BackupRestoreError::SecurityViolation(
                        "E408: 备份单调时钟水位早于当前计次安全哨兵，已拒绝回滚恢复".to_string(),
                    ));
                }
            }
            Ok(deactivate_foreign_license)
        })();
        cleanup_validate();
        let deactivate_foreign_license = precheck?;

        let pre_restore = self.backup_dir.join(format!(
            ".pre_restore_{}_{}.sqlite",
            Utc::now().timestamp_millis(),
            hex::encode(rnd)
        ));

        let mut conn_guard = self.conn.lock().unwrap();

        // P1-2: Close TOCTOU window between precheck and live DB swap by re-verifying live security state & watermarks under conn_guard
        {
            let live_sec = read_security_snapshot(&conn_guard);
            if live_sec.cloud_locked {
                return Err(BackupRestoreError::CloudLocked(
                    live_sec.cloud_lock_reason.unwrap_or_else(|| {
                        "当前节点处于总部远程锁定状态，禁止执行备份恢复".to_string()
                    }),
                ));
            }
            if live_sec.meter_security_locked {
                return Err(BackupRestoreError::SecurityViolation(format!(
                    "E408: {}，禁止通过备份恢复清除安全锁定",
                    live_sec
                        .meter_security_reason
                        .unwrap_or_else(|| "计次账本或时钟校验异常已锁定".to_string())
                )));
            }
            let live_guard_bytes = fs::read(&self.meter_guard_path).ok();
            let (live_vc, live_mid, live_last_hash, _) = read_live_meter_watermarks(&conn_guard);
            let live_cfg = read_config_in_conn(&conn_guard)
                .map_err(|e| BackupRestoreError::Invalid(format!("重读本机配置失败：{e}")))?;
            let guard_changed = live_guard_bytes != pre_guard_bytes;
            let watermark_changed =
                live_vc != pre_vc || live_mid != pre_mid || live_last_hash != pre_last_hash;
            let security_changed = live_sec.hq_public_key_pem != pre_sec.hq_public_key_pem
                || live_sec.cloud_last_signed_policy_at != pre_sec.cloud_last_signed_policy_at
                || live_cfg.master_key_hex != cfg.master_key_hex
                || live_cfg.server_serial != cfg.server_serial;
            if guard_changed || watermark_changed || security_changed {
                return Err(BackupRestoreError::SecurityViolation(
                    "E408: 备份恢复预检期间检测到系统安全状态或计次水位发生变更，已中止恢复，请重试"
                        .to_string(),
                ));
            }
        }

        let _ = fs::remove_file(&pre_restore);
        let pre_restore_str = pre_restore.to_string_lossy().to_string();
        if let Err(err) = conn_guard.execute("VACUUM INTO ?1", params![&pre_restore_str]) {
            let _ = fs::remove_file(&pre_restore);
            return Err(BackupRestoreError::Invalid(format!(
                "创建恢复前回滚快照失败：{err}"
            )));
        }

        // Replace live connection with a valid fallback handle while swapping file (never empty in-memory DB)
        let dummy = build_emergency_fallback_connection(&cfg)
            .ok_or_else(|| BackupRestoreError::Invalid("无法准备临时恢复连接".to_string()))?;
        let old = std::mem::replace(&mut *conn_guard, dummy);
        drop(old);

        let restore_result: Result<String, BackupRestoreError> = (|| {
            for ext in ["-wal", "-shm"] {
                let p = self.db_path.with_file_name(format!("arena_edu.sqlite{ext}"));
                let _ = fs::remove_file(p);
            }
            fs::write(&self.db_path, &plain)
                .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
            let next = Connection::open(&self.db_path)
                .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
            next.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA busy_timeout = 5000;",
            )
            .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
            // P1-1: Unconditionally preserve this machine's hardware server_serial on EVERY restore (regardless of key_changed)
            next.execute(
                "UPDATE server_config SET server_serial = ?1 WHERE id = 1",
                params![&local_serial],
            )
            .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
            if deactivate_foreign_license {
                next.execute("UPDATE licenses SET is_current = 0", [])
                    .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
            }
            crate::db::schema::init_schema(&next)
                .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;

            // Preserve monotonic clock high-water mark (never regress)
            let now_iso = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let cur_ts: Option<String> = next
                .query_row(
                    "SELECT last_monotonic_ts FROM server_config WHERE id = 1",
                    [],
                    |r| r.get(0),
                )
                .ok()
                .flatten();
            let floor = max_rfc3339_opt(req_mono.as_deref(), Some(now_iso.as_str()));
            if let Some(merged) = max_rfc3339_opt(cur_ts.as_deref(), floor.as_deref()) {
                let _ = next.execute(
                    "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
                    params![&merged],
                );
            }

            // P0-1 & P0-3: Monotonically preserve pre-restore cloud & meter security fields; NEVER adopt hq_public_key_pem from backup!
            let restored_sec = read_security_snapshot(&next);
            let merged_cloud_locked = pre_sec.cloud_locked || restored_sec.cloud_locked;
            let merged_cloud_lock_reason = if pre_sec.cloud_locked {
                pre_sec.cloud_lock_reason.clone().or(restored_sec.cloud_lock_reason)
            } else if restored_sec.cloud_locked {
                restored_sec.cloud_lock_reason
            } else {
                None
            };
            let merged_cloud_last_signed = max_rfc3339_opt(
                pre_sec.cloud_last_signed_policy_at.as_deref(),
                restored_sec.cloud_last_signed_policy_at.as_deref(),
            );
            let merged_hq_pub = pre_sec
                .hq_public_key_pem
                .as_deref()
                .map(str::trim)
                .filter(|s| s.contains("BEGIN PUBLIC KEY"))
                .map(str::to_string);
            let merged_hq_url = match pre_sec
                .hq_api_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(url) => Some(url.to_string()),
                None => restored_sec.hq_api_url,
            };
            let merged_hq_sync_enabled = pre_sec.hq_sync_enabled || restored_sec.hq_sync_enabled;
            let merged_meter_locked =
                pre_sec.meter_security_locked || restored_sec.meter_security_locked;
            let merged_meter_reason = if pre_sec.meter_security_locked {
                pre_sec
                    .meter_security_reason
                    .clone()
                    .or(restored_sec.meter_security_reason)
            } else if restored_sec.meter_security_locked {
                restored_sec.meter_security_reason
            } else {
                None
            };
            next.execute(
                r#"UPDATE server_config
                   SET cloud_locked = ?1,
                       cloud_lock_reason = ?2,
                       cloud_last_signed_policy_at = ?3,
                       hq_public_key_pem = ?4,
                       hq_api_url = ?5,
                       hq_sync_enabled = ?6,
                       meter_security_locked = ?7,
                       meter_security_reason = ?8
                   WHERE id = 1"#,
                params![
                    if merged_cloud_locked { 1 } else { 0 },
                    merged_cloud_lock_reason.as_deref(),
                    merged_cloud_last_signed.as_deref(),
                    merged_hq_pub.as_deref(),
                    merged_hq_url.as_deref(),
                    if merged_hq_sync_enabled { 1 } else { 0 },
                    if merged_meter_locked { 1 } else { 0 },
                    merged_meter_reason.as_deref(),
                ],
            )
            .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;

            // P1-4: Re-sign .meter_guard.json WHILE STILL HOLDING conn_guard (eliminates TOCTOU window)
            if key_changed && (pre_guard.is_some() || req_vc > 0 || req_mid > 0 || self.meter_guard_path.exists()) {
                let next_cfg = read_config_in_conn(&next)
                    .map_err(|e| BackupRestoreError::Invalid(e.to_string()))?;
                self.write_meter_guard_file_locked(&next, &next_cfg);
            }

            // P1-4: Run monotonic clock & ledger/guard verification BEFORE deleting pre_restore; propagate E408 to roll back
            if let Err((_code, reason)) =
                self.check_and_touch_monotonic_clock_in_conn(&next, Utc::now())
            {
                return Err(BackupRestoreError::SecurityViolation(format!(
                    "E408: {reason}"
                )));
            }

            let next_ver = next
                .query_row(
                    "SELECT server_version FROM server_config WHERE id = 1",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .unwrap_or_else(|_| crate::catalog::catalog().app_version.clone());

            *conn_guard = next;
            Ok(next_ver)
        })();

        let restored_version = match restore_result {
            Ok(ver) => ver,
            Err(err) => {
                // Roll back BOTH .meter_guard.json AND arena_edu.sqlite atomically while still holding conn_guard
                match pre_guard_bytes {
                    Some(ref bytes) => {
                        let _ = fs::write(&self.meter_guard_path, bytes);
                    }
                    None => {
                        let _ = fs::remove_file(&self.meter_guard_path);
                    }
                }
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
                    let _ = fallback_pre
                        .execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
                    *conn_guard = fallback_pre;
                }
                return Err(err);
            }
        };

        drop(conn_guard);
        self.set_cached_server_version(&restored_version);
        let _ = fs::remove_file(&pre_restore);
        Ok(())
    }
}
