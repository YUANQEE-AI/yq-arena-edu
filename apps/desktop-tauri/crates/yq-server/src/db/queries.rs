use crate::catalog::{catalog, get_scene_family_name, get_unit_bundle};
use crate::crypto::{
    compute_meter_ledger_hash, decrypt_buffer, decrypt_string, encrypt_buffer, encrypt_string,
    evaluate_license_status, hash_voucher_id, sign_meter_guard_state, LicenseEvaluation,
};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandAck {
    pub command_id: String,
    pub command_type: String,
    pub acked_at: String,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct CloudConfig {
    pub hq_api_url: String,
    pub hq_sync_enabled: bool,
    pub has_device_secret: bool,
    pub device_secret_plain: Option<String>,
    pub device_secret_hint: Option<String>,
    pub has_hq_public_key: bool,
    pub source: String,
}

#[derive(Debug, Clone)]
pub struct PersistedCloudPolicy {
    pub registered: bool,
    pub locked: bool,
    pub lock_reason: Option<String>,
    pub announcement: Option<String>,
    pub synced_at: Option<String>,
    pub last_command_ack: Option<CommandAck>,
}

#[derive(Debug, Clone)]
pub struct OnlineSeatInfo {
    pub client_version: Option<String>,
}

#[derive(Debug, Clone)]
pub struct FocusState {
    pub focused: bool,
    pub away_count: i64,
}

#[derive(Debug, Clone)]
pub struct GuardState {
    pub os_guard_active: bool,
    pub client_platform: Option<String>,
}

impl ArenaDb {
    pub fn get_config(&self) -> ServerConfigRow {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            r#"SELECT server_serial, school_name, venue_name, network_address, setup_completed,
                      server_version, runtime_version, client_version, curriculum_version_label,
                      master_key_hex, token_secret_hex, remote_support_enabled, remote_support_expires_at,
                      remote_support_purpose, initial_admin_otp, last_backup_at, last_backup_status,
                      lab_seat_claim_mode, last_monotonic_ts, meter_security_locked, meter_security_reason,
                      default_locale
               FROM server_config WHERE id = 1"#,
            [],
            |r| {
                let loc: String = r.get(21)?;
                Ok(ServerConfigRow {
                    server_serial: r.get(0)?,
                    school_name: r.get(1)?,
                    venue_name: r.get(2)?,
                    network_address: r.get(3)?,
                    setup_completed: r.get::<_, i64>(4)? != 0,
                    server_version: r.get(5)?,
                    runtime_version: r.get(6)?,
                    client_version: r.get(7)?,
                    curriculum_version_label: r.get(8)?,
                    master_key_hex: r.get(9)?,
                    token_secret_hex: r.get(10)?,
                    remote_support_enabled: r.get::<_, i64>(11)? != 0,
                    remote_support_expires_at: r.get(12)?,
                    remote_support_purpose: r.get(13)?,
                    initial_admin_otp: r.get(14)?,
                    last_backup_at: r.get(15)?,
                    last_backup_status: r.get(16)?,
                    lab_seat_claim_mode: r.get::<_, i64>(17)? != 0,
                    last_monotonic_ts: r.get(18)?,
                    meter_security_locked: r.get::<_, i64>(19)? != 0,
                    meter_security_reason: r.get(20)?,
                    default_locale: if loc == "en-US" { "en-US".to_string() } else { "zh-CN".to_string() },
                })
            },
        )
        .expect("server_config row id=1 must exist")
    }

    pub fn switch_demo_school(&self, school_name: &str, record_audit: bool) -> ServerConfigRow {
        let clean = school_name.trim();
        let prev = self.get_config().school_name;
        {
            let conn = self.conn.lock().unwrap();
            let _ = conn.execute(
                "UPDATE server_config SET school_name = ?1 WHERE id = 1",
                params![clean],
            );
            // Update local demo license school_name if unsigned demo seed
            if let Ok(Some((id, raw))) = conn
                .query_row(
                    "SELECT id, signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1",
                    [],
                    |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()
            {
                if let Ok(mut parsed) = serde_json::from_str::<Value>(&raw) {
                    if parsed.get("signature").and_then(|v| v.as_str()) == Some("DEMO_LOCAL_SEED") {
                        if let Some(p) = parsed.get_mut("payload").and_then(|v| v.as_object_mut()) {
                            p.insert("school_name".to_string(), Value::String(clean.to_string()));
                            let _ = conn.execute(
                                "UPDATE licenses SET signed_json = ?1 WHERE id = ?2",
                                params![parsed.to_string(), id],
                            );
                        }
                    }
                }
            }
        }
        if record_audit && prev != clean {
            self.log_audit(
                "demo_switch",
                "admin",
                "switch_demo_school",
                &format!("切换测试学校：{prev} -> {clean}"),
            );
        }
        self.get_config()
    }

    pub fn get_current_license(&self) -> Option<Value> {
        let conn = self.conn.lock().unwrap();
        let raw: Option<String> = conn
            .query_row(
                "SELECT signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        raw.and_then(|s| serde_json::from_str(&s).ok())
    }

    pub fn get_seat_capacity(&self) -> i64 {
        let cat = catalog();
        let raw = self
            .get_current_license()
            .and_then(|v| v.pointer("/payload/student_seats").and_then(|x| x.as_i64()))
            .unwrap_or(cat.default_student_seats);
        raw.clamp(1, cat.max_student_seats)
    }

    pub fn evaluate_current_license(&self) -> LicenseEvaluation {
        let lic = self.get_current_license();
        evaluate_license_status(lic.as_ref().and_then(|v| v.get("payload")), Utc::now())
    }

    pub fn get_trusted_public_keys(&self) -> Vec<String> {
        let mut keys = vec![self.public_key_pem.clone()];
        let hq_pub: Option<String> = self
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT hq_public_key_pem FROM server_config WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
            .flatten();
        if let Some(k) = hq_pub {
            let trimmed = k.trim();
            if trimmed.contains("BEGIN PUBLIC KEY") && !keys.iter().any(|x| x == trimmed) {
                keys.push(trimmed.to_string());
            }
        }
        keys
    }

    pub fn get_cloud_config(&self) -> CloudConfig {
        let (master_key, db_url, sync_enabled, secret_enc, hq_pub): (
            String,
            Option<String>,
            i64,
            Option<String>,
            Option<String>,
        ) = self
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT master_key_hex, hq_api_url, hq_sync_enabled, hq_device_secret_enc, hq_public_key_pem FROM server_config WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .expect("server_config row exists");

        let db_url_clean = db_url.map(|s| s.trim().to_string());
        let env_url = std::env::var("YQ_HQ_API_URL").unwrap_or_default().trim().to_string();
        let effective = match &db_url_clean {
            Some(u) => u.trim_end_matches('/').to_string(),
            None => env_url.trim_end_matches('/').to_string(),
        };
        let source = match &db_url_clean {
            Some(u) => if u.is_empty() { "none" } else { "db" },
            None => if env_url.is_empty() { "none" } else { "env" },
        }
        .to_string();

        let mut secret_plain = secret_enc
            .as_deref()
            .and_then(|enc| decrypt_string(enc, &master_key).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if secret_plain.is_none() {
            if let Ok(env_sec) = std::env::var("YQ_HQ_DEVICE_SECRET") {
                let t = env_sec.trim();
                if !t.is_empty() {
                    secret_plain = Some(t.to_string());
                }
            }
        }

        let hint = secret_plain.as_deref().map(|s| {
            if s.chars().count() > 4 {
                let tail: String = s.chars().rev().take(4).collect::<String>().chars().rev().collect();
                format!("****{tail}")
            } else {
                "****".to_string()
            }
        });

        CloudConfig {
            hq_api_url: effective,
            hq_sync_enabled: sync_enabled != 0,
            has_device_secret: secret_plain.is_some(),
            device_secret_plain: secret_plain,
            device_secret_hint: hint,
            has_hq_public_key: hq_pub.as_deref().is_some_and(|p| p.contains("BEGIN PUBLIC KEY")),
            source,
        }
    }

    pub fn update_cloud_config(
        &self,
        hq_api_url: Option<Option<&str>>,
        hq_sync_enabled: Option<bool>,
        hq_device_secret: Option<&str>,
        clear_secret: bool,
        hq_public_key_pem: Option<Option<&str>>,
    ) {
        let master_key = self.get_config().master_key_hex;
        let conn = self.conn.lock().unwrap();
        if let Some(url_opt) = hq_api_url {
            let val = url_opt.map(|s| s.trim().trim_end_matches('/').to_string());
            let _ = conn.execute("UPDATE server_config SET hq_api_url = ?1 WHERE id = 1", params![val]);
        }
        if let Some(enabled) = hq_sync_enabled {
            let _ = conn.execute(
                "UPDATE server_config SET hq_sync_enabled = ?1 WHERE id = 1",
                params![if enabled { 1 } else { 0 }],
            );
        }
        if clear_secret {
            let _ = conn.execute("UPDATE server_config SET hq_device_secret_enc = NULL WHERE id = 1", []);
        } else if let Some(sec) = hq_device_secret {
            let trimmed = sec.trim();
            if !trimmed.is_empty() {
                if let Ok(enc) = encrypt_string(trimmed, &master_key) {
                    let _ = conn.execute(
                        "UPDATE server_config SET hq_device_secret_enc = ?1 WHERE id = 1",
                        params![enc],
                    );
                }
            }
        }
        if let Some(pem_opt) = hq_public_key_pem {
            match pem_opt.map(|s| s.trim()).filter(|s| !s.is_empty()) {
                Some(pem) if pem.contains("BEGIN PUBLIC KEY") => {
                    let _ = conn.execute(
                        "UPDATE server_config SET hq_public_key_pem = ?1 WHERE id = 1",
                        params![pem],
                    );
                }
                None => {
                    let _ = conn.execute("UPDATE server_config SET hq_public_key_pem = NULL WHERE id = 1", []);
                }
                _ => {}
            }
        }
    }

    pub fn get_persisted_cloud_policy(&self) -> PersistedCloudPolicy {
        let conn = self.conn.lock().unwrap();
        let (reg, locked, reason, ann, synced_at, ack_json): (
            i64,
            i64,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT cloud_registered, cloud_locked, cloud_lock_reason, cloud_announcement, cloud_synced_at, cloud_last_command_ack_json FROM server_config WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap_or((0, 0, None, None, None, None));
        let last_command_ack = ack_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<CommandAck>(s).ok());
        PersistedCloudPolicy {
            registered: reg != 0,
            locked: locked != 0,
            lock_reason: reason,
            announcement: ann,
            synced_at,
            last_command_ack,
        }
    }

    pub fn save_persisted_cloud_policy(&self, p: &PersistedCloudPolicy) {
        let ack_json = p
            .last_command_ack
            .as_ref()
            .and_then(|a| serde_json::to_string(a).ok());
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            r#"UPDATE server_config
               SET cloud_registered = ?1,
                   cloud_locked = ?2,
                   cloud_lock_reason = ?3,
                   cloud_announcement = ?4,
                   cloud_synced_at = ?5,
                   cloud_last_command_ack_json = ?6
               WHERE id = 1"#,
            params![
                if p.registered { 1 } else { 0 },
                if p.locked { 1 } else { 0 },
                p.lock_reason.as_deref(),
                p.announcement.as_deref(),
                p.synced_at.as_deref(),
                ack_json.as_deref(),
            ],
        );
    }

    pub fn apply_verified_license(&self, license: &Value) {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let lic_id = license
            .pointer("/payload/license_id")
            .and_then(|v| v.as_str())
            .unwrap_or("UNKNOWN");
        let school = license
            .pointer("/payload/school_name")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let venue = license
            .pointer("/payload/venue_name")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute("UPDATE licenses SET is_current = 0", []);
        let _ = conn.execute(
            "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?1, ?2, ?3, 1)",
            params![lic_id, serde_json::to_string(license).unwrap_or_default(), now],
        );
        if !school.is_empty() || !venue.is_empty() {
            let _ = conn.execute(
                "UPDATE server_config SET school_name = ?1, venue_name = ?2 WHERE id = 1",
                params![school, venue],
            );
        }
    }

    pub fn get_authorized_pack_ids(&self) -> HashSet<String> {
        let mut out = HashSet::new();
        if let Some(lic) = self.get_current_license() {
            if let Some(arr) = lic.pointer("/payload/packs").and_then(|v| v.as_array()) {
                for p in arr {
                    if let Some(id) = p.get("pack_id").and_then(|v| v.as_str()) {
                        out.insert(id.to_string());
                    }
                }
            }
        }
        out
    }

    pub fn get_installed_pack_ids(&self) -> HashSet<String> {
        let conn = self.conn.lock().unwrap();
        let mut out = HashSet::new();
        if let Ok(mut stmt) = conn.prepare("SELECT pack_id FROM installed_packs") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for id in rows.flatten() {
                    out.insert(id);
                }
            }
        }
        out
    }

    pub fn log_audit(&self, actor: &str, role: &str, action: &str, detail: &str) {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO audit_logs (actor, role, action, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![actor, role, action, detail, now],
        );
    }

    pub fn encrypt_student_name(&self, name: &str) -> String {
        let key = self.get_config().master_key_hex;
        encrypt_string(name, &key).unwrap_or_default()
    }

    pub fn decrypt_student_name(&self, enc: &str) -> String {
        let key = self.get_config().master_key_hex;
        decrypt_string(enc, &key).unwrap_or_else(|_| "[密钥不匹配]".to_string())
    }

    pub fn get_student_name_map(&self) -> HashMap<String, String> {
        let key = self.get_config().master_key_hex;
        let conn = self.conn.lock().unwrap();
        let mut map = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT student_no, name_enc FROM students") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                for pair in rows.flatten() {
                    let dec = decrypt_string(&pair.1, &key).unwrap_or_else(|_| "[密钥不匹配]".to_string());
                    map.insert(pair.0, dec);
                }
            }
        }
        map
    }

    pub fn get_all_student_sensitive_strings(&self) -> Vec<String> {
        let map = self.get_student_name_map();
        let mut out = Vec::with_capacity(map.len() * 2);
        for (no, name) in map {
            out.push(no);
            if !name.is_empty() && name != "[密钥不匹配]" {
                out.push(name);
            }
        }
        out
    }

    pub fn create_encrypted_backup(&self, kind: &str) -> Result<Value, String> {
        let cfg = self.get_config();
        let created_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let stamp = created_at.replace([':', '.'], "-");
        let mut rnd = [0u8; 2];
        rand::thread_rng().fill_bytes(&mut rnd);
        let backup_id = format!("BAK-{}-{}", Utc::now().timestamp_millis(), hex::encode(rnd));
        let filename = format!("yq_arena_{kind}_{stamp}.yqbak");
        let temp_sqlite = self.backup_dir.join(format!(".tmp_{backup_id}.sqlite"));
        let file_path = self.backup_dir.join(&filename);

        let plain = {
            let conn = self.conn.lock().unwrap();
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            fs::copy(&self.db_path, &temp_sqlite).map_err(|e| e.to_string())?;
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
                params![&backup_id, &filename, encrypted.len() as i64, kind, &created_at],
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
                    let _ = fs::remove_file(self.backup_dir.join(&fname));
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
            next.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
                .map_err(|e| e.to_string())?;
            let cnt: i64 = next
                .query_row("SELECT COUNT(*) FROM server_config WHERE id = 1", [], |r| r.get(0))
                .map_err(|_| "备份数据库缺少有效的 server_config 配置行".to_string())?;
            if cnt != 1 {
                return Err("备份数据库缺少有效的 server_config 配置行".to_string());
            }
            let qc: String = next
                .query_row("PRAGMA quick_check", [], |r| r.get(0))
                .unwrap_or_default();
            if !qc.eq_ignore_ascii_case("ok") {
                return Err(format!("备份数据库完整性校验失败：{qc}"));
            }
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
                let _ = reopen.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
                *conn_guard = reopen;
            }
            return Err(err);
        }

        let _ = fs::remove_file(&pre_restore);
        drop(conn_guard);
        let _ = self.check_and_touch_monotonic_clock(Utc::now());
        Ok(())
    }

    pub fn get_seat_runs(&self, session_id: &str, seat_no: i64, unit_id: &str) -> Vec<Value> {
        let conn = self.conn.lock().unwrap();
        let Ok(mut stmt) = conn.prepare(
            "SELECT run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json, photos_count, events_json, speed_multiplier, load_time_ms, avg_fps FROM run_records WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3 ORDER BY started_at ASC",
        ) else {
            return vec![];
        };
        stmt.query_map(params![session_id, seat_no, unit_id], |r| {
            let nos_s: String = r.get(3)?;
            let prog_s: String = r.get(5)?;
            let params_s: String = r.get(6)?;
            let weights_s: Option<String> = r.get(7)?;
            let col_s: Option<String> = r.get(14)?;
            let ev_s: String = r.get(16)?;
            Ok(json!({
                "run_id": r.get::<_, String>(0)?,
                "session_id": r.get::<_, String>(1)?,
                "seat_no": r.get::<_, i64>(2)?,
                "student_nos": serde_json::from_str::<Value>(&nos_s).unwrap_or(json!([])),
                "unit_id": r.get::<_, String>(4)?,
                "program": serde_json::from_str::<Value>(&prog_s).unwrap_or(json!([])),
                "params": serde_json::from_str::<Value>(&params_s).unwrap_or(json!({})),
                "weights": weights_s.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                "seed": r.get::<_, i64>(8)?,
                "started_at": r.get::<_, String>(9)?,
                "duration_s": r.get::<_, f64>(10)?,
                "outcome": r.get::<_, String>(11)?,
                "error_code": r.get::<_, String>(12)?,
                "auto_score": r.get::<_, f64>(13)?,
                "collision_pos": col_s.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                "photos_count": r.get::<_, i64>(15)?,
                "events": serde_json::from_str::<Value>(&ev_s).unwrap_or(json!([])),
                "speed_multiplier": r.get::<_, f64>(17).unwrap_or(1.0),
                "load_time_ms": r.get::<_, Option<i64>>(18)?,
                "avg_fps": r.get::<_, Option<f64>>(19)?,
            }))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    pub fn get_seat_work(&self, session_id: &str, seat_no: i64, unit_id: &str) -> Option<Value> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, saved_at, status, auto_submitted FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
            params![session_id, seat_no, unit_id],
            |r| {
                let nos_s: String = r.get(3)?;
                let prog_s: String = r.get(5)?;
                let params_s: String = r.get(6)?;
                let weights_s: Option<String> = r.get(7)?;
                Ok(json!({
                    "work_id": r.get::<_, String>(0)?,
                    "session_id": r.get::<_, String>(1)?,
                    "seat_no": r.get::<_, i64>(2)?,
                    "student_nos": serde_json::from_str::<Value>(&nos_s).unwrap_or(json!([])),
                    "unit_id": r.get::<_, String>(4)?,
                    "program": serde_json::from_str::<Value>(&prog_s).unwrap_or(json!([])),
                    "params": serde_json::from_str::<Value>(&params_s).unwrap_or(json!({})),
                    "weights": weights_s.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                    "saved_at": r.get::<_, String>(8)?,
                    "status": r.get::<_, String>(9)?,
                    "auto_submitted": r.get::<_, i64>(10)? != 0,
                }))
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn get_seat_quiz(&self, session_id: &str, seat_no: i64, unit_id: &str) -> Option<Value> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT answers_json, correct_count, total_count, passed, badge_name, updated_at FROM lesson_quiz_records WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
            params![session_id, seat_no, unit_id],
            |r| {
                let ans_s: String = r.get(0)?;
                Ok(json!({
                    "answers": serde_json::from_str::<Value>(&ans_s).unwrap_or(json!({})),
                    "correct_count": r.get::<_, i64>(1)?,
                    "total_count": r.get::<_, i64>(2)?,
                    "passed": r.get::<_, i64>(3)? != 0,
                    "badge_name": r.get::<_, Option<String>>(4)?,
                    "updated_at": r.get::<_, String>(5)?,
                }))
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn upsert_seat_quiz(
        &self,
        session_id: &str,
        seat_no: i64,
        student_nos: &[String],
        unit_id: &str,
        answers: &Value,
        correct_count: i64,
        total_count: i64,
        passed: bool,
        badge_name: Option<&str>,
    ) -> Value {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let existing: Option<String> = conn
            .query_row(
                "SELECT quiz_id FROM lesson_quiz_records WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
                params![session_id, seat_no, unit_id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let mut rnd = [0u8; 2];
        rand::thread_rng().fill_bytes(&mut rnd);
        let quiz_id = existing.unwrap_or_else(|| {
            format!("qz_{}_{}_{}", Utc::now().timestamp_millis(), seat_no, hex::encode(rnd))
        });
        let _ = conn.execute(
            r#"INSERT INTO lesson_quiz_records (
                quiz_id, session_id, seat_no, student_nos_json, unit_id, answers_json,
                correct_count, total_count, passed, badge_name, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
                student_nos_json = excluded.student_nos_json,
                answers_json = excluded.answers_json,
                correct_count = excluded.correct_count,
                total_count = excluded.total_count,
                passed = excluded.passed,
                badge_name = excluded.badge_name,
                updated_at = excluded.updated_at"#,
            params![
                &quiz_id,
                session_id,
                seat_no,
                serde_json::to_string(student_nos).unwrap_or_else(|_| "[]".to_string()),
                unit_id,
                serde_json::to_string(answers).unwrap_or_else(|_| "{}".to_string()),
                correct_count,
                total_count,
                if passed { 1 } else { 0 },
                badge_name,
                &now,
            ],
        );
        json!({
            "quiz_id": quiz_id,
            "answers": answers,
            "correct_count": correct_count,
            "total_count": total_count,
            "passed": passed,
            "badge_name": badge_name,
            "updated_at": now,
        })
    }

    pub fn build_dashboard(
        &self,
        session_id: &str,
        online_seats: &HashMap<i64, OnlineSeatInfo>,
        running_seats: &HashSet<i64>,
        focus_states: Option<&HashMap<i64, FocusState>>,
        guard_states: Option<&HashMap<i64, GuardState>>,
        agent_seats: Option<&HashSet<i64>>,
    ) -> Option<(Vec<Value>, Vec<Value>, Value, String)> {
        let cfg = self.get_config();
        let seat_capacity = self.get_seat_capacity();
        let name_map = self.get_student_name_map();
        let conn = self.conn.lock().unwrap();

        let ses: Option<(String, String, i64, i64, i64, String, i64, String, i64, String, String, String, String)> = conn
            .query_row(
                "SELECT class_id, plan_id, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json, status, temp_seating_json, absent_nos_json FROM sessions WHERE session_id = ?1",
                params![session_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?, r.get(12)?)),
            )
            .optional()
            .ok()
            .flatten();
        let (class_id, plan_id, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json, status, temp_seating_json, absent_nos_json) = ses?;

        let (display_mode, is_batch): (String, bool) = conn
            .query_row(
                "SELECT display_mode, is_batch FROM classes WHERE class_id = ?1",
                params![&class_id],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
            )
            .ok()?;

        let units_json: String = conn
            .query_row(
                "SELECT units_json FROM lesson_plans WHERE plan_id = ?1",
                params![&plan_id],
                |r| r.get(0),
            )
            .ok()?;
        let plan_units: Vec<Value> = serde_json::from_str(&units_json).unwrap_or_default();
        let idx = (active_unit_index.max(0) as usize).min(plan_units.len().saturating_sub(1));
        let active_unit_id = plan_units
            .get(idx)
            .and_then(|u| u.get("unit_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("BASE-XQ-03")
            .to_string();

        let temp_seating: HashMap<String, Vec<String>> =
            serde_json::from_str(&temp_seating_json).unwrap_or_default();
        let absent_set: HashSet<String> =
            serde_json::from_str::<Vec<String>>(&absent_nos_json)
                .unwrap_or_default()
                .into_iter()
                .collect();
        let locked_set: HashSet<i64> =
            serde_json::from_str::<Vec<i64>>(&locked_seats_json)
                .unwrap_or_default()
                .into_iter()
                .collect();
        let black_set: HashSet<i64> =
            serde_json::from_str::<Vec<i64>>(&black_screen_seats_json)
                .unwrap_or_default()
                .into_iter()
                .collect();
        let input_set: HashSet<i64> =
            serde_json::from_str::<Vec<i64>>(&input_locked_seats_json)
                .unwrap_or_default()
                .into_iter()
                .collect();

        let mut base_seat_map: HashMap<i64, Vec<String>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?1") {
            if let Ok(rows) = stmt.query_map(params![&class_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))) {
                for (sno, j) in rows.flatten() {
                    base_seat_map.insert(sno, serde_json::from_str(&j).unwrap_or_default());
                }
            }
        }

        let mut reg_map: HashMap<i64, (Option<String>, Option<String>, Option<String>, Option<String>)> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT seat_no, mac_address, ip_address, binding_source, client_version FROM seat_registry") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))) {
                for (sno, mac, ip, src, cv) in rows.flatten() {
                    reg_map.insert(sno, (mac, ip, src, cv));
                }
            }
        }

        let mut work_status_map: HashMap<i64, String> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT seat_no, status FROM works WHERE session_id = ?1 AND unit_id = ?2") {
            if let Ok(rows) = stmt.query_map(params![session_id, &active_unit_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))) {
                for (sno, st) in rows.flatten() {
                    work_status_map.insert(sno, st);
                }
            }
        }

        let mut runs_by_seat: HashMap<i64, Vec<(String, f64, String)>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT run_id, seat_no, duration_s, outcome FROM run_records WHERE session_id = ?1 AND unit_id = ?2 ORDER BY started_at ASC") {
            if let Ok(rows) = stmt.query_map(params![session_id, &active_unit_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, f64>(2)?, r.get::<_, String>(3)?))) {
                for (rid, sno, dur, out) in rows.flatten() {
                    runs_by_seat.entry(sno).or_default().push((rid, dur, out));
                }
            }
        }

        let mut help_queue: Vec<Value> = Vec::new();
        let mut help_by_seat: HashMap<i64, String> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT help_id, session_id, seat_no, student_nos_json, created_at FROM help_records WHERE session_id = ?1 AND status = 'open' ORDER BY created_at ASC") {
            if let Ok(rows) = stmt.query_map(params![session_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?))) {
                for (hid, sid, sno, nos_s, cat_ts) in rows.flatten() {
                    help_by_seat.insert(sno, cat_ts.clone());
                    help_queue.push(json!({
                        "help_id": hid,
                        "session_id": sid,
                        "seat_no": sno,
                        "student_nos": serde_json::from_str::<Value>(&nos_s).unwrap_or(json!([])),
                        "created_at": cat_ts,
                        "status": "open",
                        "resolved_at": null,
                    }));
                }
            }
        }

        let mut seats = Vec::with_capacity(seat_capacity as usize);
        for s in 1..=seat_capacity {
            let nos = temp_seating
                .get(&s.to_string())
                .or_else(|| base_seat_map.get(&s))
                .cloned()
                .unwrap_or_default();
            let present_nos: Vec<String> = nos.iter().filter(|n| !absent_set.contains(*n)).cloned().collect();
            let absent_nos: Vec<String> = nos.iter().filter(|n| absent_set.contains(*n)).cloned().collect();
            let s_runs = runs_by_seat.get(&s);
            let run_count = s_runs.map(|v| v.len()).unwrap_or(0);
            let online_info = online_seats.get(&s);
            let w_status = work_status_map.get(&s).map(|x| x.as_str());

            let display_names: Vec<String> = if is_batch {
                if online_info.is_some() || w_status.is_some() || run_count > 0 {
                    vec![format!("研学 {s:02} 号")]
                } else {
                    vec![]
                }
            } else {
                present_nos
                    .iter()
                    .map(|n| {
                        if display_mode == "student_no" {
                            n.clone()
                        } else {
                            name_map.get(n).cloned().unwrap_or_else(|| n.clone())
                        }
                    })
                    .collect()
            };

            let completed_durs: Vec<f64> = s_runs
                .map(|v| v.iter().filter(|(_, _, o)| o == "completed").map(|(_, d, _)| *d).collect())
                .unwrap_or_default();
            let best_dur = completed_durs
                .iter()
                .copied()
                .reduce(f64::min);
            let last_run = s_runs.and_then(|v| v.last());
            let best_outcome = if !completed_durs.is_empty() {
                Some("completed".to_string())
            } else {
                last_run.map(|(_, _, o)| o.clone())
            };

            let st = if w_status == Some("pending_sync") {
                "pending_sync"
            } else if w_status == Some("submitted") {
                "submitted"
            } else if w_status == Some("returned") {
                "returned"
            } else if running_seats.contains(&s) {
                "running"
            } else if !completed_durs.is_empty() {
                "completed"
            } else if w_status.is_some() || run_count > 0 || online_info.is_some() {
                "editing"
            } else {
                "not_started"
            };

            let reg = reg_map.get(&s);
            let c_ver = online_info
                .and_then(|i| i.client_version.clone())
                .or_else(|| reg.and_then(|r| r.3.clone()));
            let focus = focus_states.and_then(|m| m.get(&s));
            let guard = guard_states.and_then(|m| m.get(&s));
            let help_since = help_by_seat.get(&s).cloned();

            seats.push(json!({
                "seat_no": s,
                "mac_address": reg.and_then(|r| r.0.clone()),
                "ip_address": reg.and_then(|r| r.1.clone()),
                "binding_source": reg.and_then(|r| r.2.clone()),
                "student_nos": present_nos,
                "display_names": display_names,
                "absent_nos": absent_nos,
                "online": online_info.is_some(),
                "status": st,
                "run_count": run_count,
                "best_duration_s": best_dur,
                "best_outcome": best_outcome,
                "last_run_id": last_run.map(|(rid, _, _)| rid.clone()),
                "help_active": help_since.is_some(),
                "help_since": help_since,
                "pending_sync": w_status == Some("pending_sync"),
                "client_version": c_ver,
                "version_mismatch": c_ver.as_deref().is_some_and(|v| v != cfg.client_version),
                "seat_locked": locked_set.contains(&s),
                "black_screen": (black_screen != 0) || black_set.contains(&s),
                "input_locked": (input_locked != 0) || input_set.contains(&s),
                "os_guard_active": guard.is_some_and(|g| g.os_guard_active),
                "agent_online": agent_seats.is_some_and(|set| set.contains(&s)),
                "client_platform": guard.and_then(|g| g.client_platform.clone()),
                "focused": if online_info.is_some() { focus.map(|f| f.focused).unwrap_or(true) } else { true },
                "away_count": focus.map(|f| f.away_count).unwrap_or(0),
            }));
        }

        let session_obj = json!({
            "session_id": session_id,
            "class_id": class_id,
            "plan_id": plan_id,
            "active_unit_index": active_unit_index,
            "paused": paused != 0,
            "focus_locked": focus_locked != 0,
            "locked_seats_json": locked_seats_json,
            "black_screen": black_screen != 0,
            "black_screen_seats_json": black_screen_seats_json,
            "input_locked": input_locked != 0,
            "input_locked_seats_json": input_locked_seats_json,
            "status": status,
        });

        Some((seats, help_queue, session_obj, active_unit_id))
    }

    pub fn build_student_portfolio(&self, student_no: &str) -> Option<Value> {
        let cfg = self.get_config();
        let (class_id, name_enc): (String, String) = {
            let conn = self.conn.lock().unwrap();
            conn.query_row(
                "SELECT class_id, name_enc FROM students WHERE student_no = ?1",
                params![student_no],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()?
        };
        let name = self.decrypt_student_name(&name_enc);

        let conn = self.conn.lock().unwrap();
        let (class_name, grade, semester, archived): (String, String, String, bool) = conn
            .query_row(
                "SELECT name, grade, semester, archived FROM classes WHERE class_id = ?1",
                params![&class_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0)),
            )
            .ok()?;

        let mut my_runs: Vec<Value> = Vec::new();
        if let Ok(mut stmt) = conn.prepare("SELECT run_id, seat_no, student_nos_json, unit_id, params_json, started_at, duration_s, outcome, auto_score FROM run_records ORDER BY started_at DESC") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?,
                    r.get::<_, f64>(6)?, r.get::<_, String>(7)?, r.get::<_, f64>(8)?,
                ))
            }) {
                for (rid, sno, nos_s, uid, p_s, st, dur, out, score) in rows.flatten() {
                    let nos: Vec<String> = serde_json::from_str(&nos_s).unwrap_or_default();
                    if nos.iter().any(|n| n == student_no) {
                        my_runs.push(json!({
                            "run_id": rid, "seat_no": sno, "unit_id": uid,
                            "params": serde_json::from_str::<Value>(&p_s).unwrap_or(json!({})),
                            "started_at": st, "duration_s": dur, "outcome": out, "auto_score": score,
                        }));
                    }
                }
            }
        }

        let mut my_helps: Vec<(String, i64, String, String, Option<String>)> = Vec::new();
        if let Ok(mut stmt) = conn.prepare("SELECT help_id, seat_no, student_nos_json, created_at, status, unit_id FROM help_records") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, Option<String>>(5)?))) {
                for (hid, sno, nos_s, ct, st, uid) in rows.flatten() {
                    let nos: Vec<String> = serde_json::from_str(&nos_s).unwrap_or_default();
                    if nos.iter().any(|n| n == student_no) {
                        my_helps.push((hid, sno, ct, st, uid));
                    }
                }
            }
        }

        let mut eval_map: HashMap<String, Value> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at FROM evaluations WHERE student_no = ?1") {
            if let Ok(rows) = stmt.query_map(params![student_no], |r| {
                let rub_s: String = r.get(4)?;
                Ok((
                    r.get::<_, String>(3)?,
                    json!({
                        "eval_id": r.get::<_, String>(0)?,
                        "student_no": r.get::<_, String>(1)?,
                        "class_id": r.get::<_, String>(2)?,
                        "unit_id": r.get::<_, String>(3)?,
                        "rubric_scores": serde_json::from_str::<Value>(&rub_s).unwrap_or(json!([])),
                        "overall_grade": r.get::<_, String>(5)?,
                        "comment": r.get::<_, String>(6)?,
                        "teacher_name": r.get::<_, String>(7)?,
                        "updated_at": r.get::<_, String>(8)?,
                    }),
                ))
            }) {
                for (uid, val) in rows.flatten() {
                    eval_map.insert(uid, val);
                }
            }
        }

        let mut quiz_by_unit: HashMap<String, (bool, i64, i64, Option<String>, String)> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT student_nos_json, unit_id, passed, correct_count, total_count, badge_name, updated_at FROM lesson_quiz_records ORDER BY updated_at DESC") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, String>(6)?))) {
                for (nos_s, uid, passed, correct, total, badge, uat) in rows.flatten() {
                    let nos: Vec<String> = serde_json::from_str(&nos_s).unwrap_or_default();
                    if !nos.iter().any(|n| n == student_no) {
                        continue;
                    }
                    let replace = match quiz_by_unit.get(&uid) {
                        None => true,
                        Some((p, c, _, _, _)) => (passed && !*p) || (passed == *p && correct > *c),
                    };
                    if replace {
                        quiz_by_unit.insert(uid, (passed, correct, total, badge, uat));
                    }
                }
            }
        }

        let mut help_by_unit: HashMap<String, i64> = HashMap::new();
        for (_, _, _, _, uid) in &my_helps {
            if let Some(u) = uid.as_deref() {
                if !u.is_empty() {
                    *help_by_unit.entry(u.to_string()).or_default() += 1;
                }
            }
        }

        let mut unit_ids: Vec<String> = Vec::new();
        let mut push_uid = |id: &str| {
            if !unit_ids.iter().any(|x| x == id) {
                unit_ids.push(id.to_string());
            }
        };
        for r in &my_runs {
            if let Some(u) = r["unit_id"].as_str() {
                push_uid(u);
            }
        }
        for u in eval_map.keys() {
            push_uid(u);
        }
        for u in quiz_by_unit.keys() {
            push_uid(u);
        }

        let mut units = Vec::new();
        let mut earned_badges = Vec::new();
        let mut completed_units = 0i64;
        for uid in unit_ids {
            let bundle = get_unit_bundle(&uid);
            let title = bundle
                .and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str()))
                .unwrap_or(&uid)
                .to_string();
            let scene_name = bundle
                .and_then(|b| b.pointer("/task/scene/scene_id").and_then(|v| v.as_str()))
                .map(get_scene_family_name)
                .unwrap_or("未知场景")
                .to_string();
            let u_runs: Vec<&Value> = my_runs
                .iter()
                .filter(|r| r["unit_id"].as_str() == Some(uid.as_str()))
                .collect();
            let completed: Vec<&&Value> = u_runs
                .iter()
                .filter(|r| r["outcome"].as_str() == Some("completed"))
                .collect();
            let best_dur = completed
                .iter()
                .filter_map(|r| r["duration_s"].as_f64())
                .reduce(f64::min);
            let best_score = if !completed.is_empty() {
                completed.iter().filter_map(|r| r["auto_score"].as_f64()).reduce(f64::max)
            } else {
                u_runs.iter().filter_map(|r| r["auto_score"].as_f64()).reduce(f64::max)
            };
            let best_outcome = if !completed.is_empty() {
                completed_units += 1;
                Some("completed".to_string())
            } else {
                u_runs.first().and_then(|r| r["outcome"].as_str().map(|s| s.to_string()))
            };
            let ev = eval_map.get(&uid);
            let qz = quiz_by_unit.get(&uid);
            let q_total = qz.map(|q| q.2).unwrap_or_else(|| {
                bundle
                    .and_then(|b| b.pointer("/task/meta/lesson/quiz").and_then(|v| v.as_array()))
                    .map(|a| a.len() as i64)
                    .unwrap_or(0)
            });
            let badge_name = if qz.is_some_and(|q| q.0) {
                qz.and_then(|q| q.3.clone()).or_else(|| {
                    bundle
                        .and_then(|b| b.pointer("/task/meta/lesson/badge/name").and_then(|v| v.as_str()))
                        .map(|s| s.to_string())
                })
            } else {
                None
            };
            if let (Some(q), Some(ref bn)) = (qz, &badge_name) {
                if q.0 {
                    earned_badges.push(json!({
                        "unit_id": uid,
                        "unit_title": title,
                        "badge_name": bn,
                        "earned_at": q.4,
                    }));
                }
            }
            units.push(json!({
                "unit_id": uid,
                "title": title,
                "scene_name": scene_name,
                "run_count": u_runs.len(),
                "help_count": help_by_unit.get(&uid).copied().unwrap_or(0),
                "best_outcome": best_outcome,
                "best_duration_s": best_dur,
                "auto_score_ref": best_score,
                "quiz_passed": qz.is_some_and(|q| q.0),
                "quiz_correct": qz.map(|q| q.1).unwrap_or(0),
                "quiz_total": q_total,
                "badge_name": badge_name,
                "teacher_grade": ev.and_then(|e| e.get("overall_grade")).cloned().unwrap_or(Value::Null),
                "comment": ev.and_then(|e| e.get("comment").and_then(|v| v.as_str())).unwrap_or(""),
                "rubric_scores": ev.and_then(|e| e.get("rubric_scores")).cloned().unwrap_or(json!([])),
                "rubric_template": bundle.and_then(|b| b.pointer("/task/rubric")).cloned().unwrap_or(json!([])),
            }));
        }

        let mut timeline: Vec<Value> = my_runs
            .iter()
            .take(30)
            .map(|r| {
                let uid = r["unit_id"].as_str().unwrap_or("");
                let ut = get_unit_bundle(uid)
                    .and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str()))
                    .unwrap_or(uid);
                json!({
                    "kind": "run",
                    "id": r["run_id"],
                    "unit_id": uid,
                    "unit_title": ut,
                    "t": r["started_at"],
                    "seat_no": r["seat_no"],
                    "outcome": r["outcome"],
                    "duration_s": r["duration_s"],
                    "auto_score": r["auto_score"],
                    "params": r["params"],
                })
            })
            .collect();
        for (hid, sno, ct, st, _) in &my_helps {
            timeline.push(json!({
                "kind": "help",
                "id": hid,
                "unit_id": "",
                "unit_title": "举手求助",
                "t": ct,
                "seat_no": sno,
                "outcome": st,
                "duration_s": 0,
                "auto_score": 0,
                "params": {},
            }));
        }
        timeline.sort_by(|a, b| {
            let ta = a["t"].as_str().unwrap_or("");
            let tb = b["t"].as_str().unwrap_or("");
            tb.cmp(ta)
        });

        Some(json!({
            "school_name": cfg.school_name,
            "venue_name": cfg.venue_name,
            "student_no": student_no,
            "name": name,
            "class_id": class_id,
            "class_name": class_name,
            "grade": grade,
            "semester": semester,
            "archived": archived,
            "completed_units": completed_units,
            "earned_badges_count": earned_badges.len(),
            "earned_badges": earned_badges,
            "total_runs": my_runs.len(),
            "total_helps": my_helps.len(),
            "units": units,
            "timeline": timeline,
            "generated_at": Utc::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        }))
    }

    pub fn compute_anonymized_metrics(&self) -> Value {
        let conn = self.conn.lock().unwrap();
        let runs: Vec<(String, i64, String, String, String, Option<f64>, Option<f64>)> = conn
            .prepare("SELECT session_id, seat_no, unit_id, outcome, started_at, load_time_ms, avg_fps FROM run_records ORDER BY started_at ASC")
            .and_then(|mut s| {
                s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))
                    .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        let helps_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM help_records", [], |r| r.get(0))
            .unwrap_or(0);
        let prep_durs: Vec<f64> = conn
            .prepare("SELECT prep_duration_s FROM lesson_plans")
            .and_then(|mut s| s.query_map([], |r| r.get::<_, f64>(0)).map(|rows| rows.flatten().collect()))
            .unwrap_or_default();
        let sessions: Vec<(String, String)> = conn
            .prepare("SELECT session_id, started_at FROM sessions")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map(|rows| rows.flatten().collect()))
            .unwrap_or_default();
        let crashes: i64 = conn
            .query_row("SELECT COUNT(*) FROM telemetry_events WHERE event_type = 'crash'", [], |r| r.get(0))
            .unwrap_or(0);

        let mut seat_keys = HashSet::new();
        let mut completed_seat_keys = HashSet::new();
        let mut seat_unit_keys = HashSet::new();
        let mut load_times = Vec::new();
        let mut fps_vals = Vec::new();

        let ses_start_map: HashMap<String, i64> = sessions
            .iter()
            .filter_map(|(sid, ts)| DateTime::parse_from_rfc3339(ts).ok().map(|dt| (sid.clone(), dt.timestamp_millis())))
            .collect();
        let mut seen_first = HashSet::new();
        let mut first_finish_min = Vec::new();

        for (sid, sno, uid, outcome, started_at, load_ms, fps) in &runs {
            let sk = format!("{sid}:{sno}");
            seat_keys.insert(sk.clone());
            seat_unit_keys.insert(format!("{sid}:{sno}:{uid}"));
            if outcome == "completed" {
                completed_seat_keys.insert(sk.clone());
                if seen_first.insert(sk) {
                    if let (Some(st), Ok(rt)) = (ses_start_map.get(sid), DateTime::parse_from_rfc3339(started_at)) {
                        let rm = rt.timestamp_millis();
                        if rm >= *st {
                            first_finish_min.push(((rm - *st) as f64 / 60_000.0).min(40.0));
                        }
                    }
                }
            }
            if let Some(lm) = load_ms {
                if lm.is_finite() && *lm > 0.0 {
                    load_times.push(*lm);
                }
            }
            if let Some(fv) = fps {
                if fv.is_finite() && *fv > 0.0 {
                    fps_vals.push(*fv);
                }
            }
        }

        let avg = |a: &[f64]| -> f64 {
            if a.is_empty() {
                0.0
            } else {
                ((a.iter().sum::<f64>() / a.len() as f64) * 100.0).round() / 100.0
            }
        };
        let s_len = sessions.len() as f64;
        let sk_len = seat_keys.len() as f64;

        json!({
            "privacy_note": "本运行统计报告已自动隐藏全部学生姓名与学号信息",
            "generated_at": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            "total_sessions": sessions.len(),
            "total_runs": runs.len(),
            "total_helps": helps_count,
            "avg_first_completion_min": avg(&first_finish_min),
            "avg_helps_per_seat_session": if sk_len > 0.0 { ((helps_count as f64 / sk_len) * 100.0).round() / 100.0 } else { 0.0 },
            "class_completion_rate_pct": if sk_len > 0.0 { ((completed_seat_keys.len() as f64 / sk_len) * 1000.0).round() / 10.0 } else { 0.0 },
            "avg_runs_per_seat_unit": if !seat_unit_keys.is_empty() { ((runs.len() as f64 / seat_unit_keys.len() as f64) * 100.0).round() / 100.0 } else { 0.0 },
            "avg_prep_duration_min": ((avg(&prep_durs) / 60.0) * 10.0).round() / 10.0,
            "crash_rate_per_100_sessions": if s_len > 0.0 { ((crashes as f64 / s_len) * 10000.0).round() / 100.0 } else { 0.0 },
            "avg_scene_load_time_ms": avg(&load_times).round() as i64,
            "avg_viewport_fps": avg(&fps_vals),
        })
    }

    pub fn delete_student_completely(&self, student_no: &str) -> (bool, i64, i64, i64, i64) {
        let mut conn = self.conn.lock().unwrap();
        let exists: bool = conn
            .query_row("SELECT 1 FROM students WHERE student_no = ?1", params![student_no], |r| r.get::<_, i64>(0))
            .optional()
            .ok()
            .flatten()
            .is_some();
        let mut touched = exists;
        let Ok(tx) = conn.transaction() else {
            return (false, 0, 0, 0, 0);
        };

        let seat_maps: Vec<(String, i64, String)> = tx
            .prepare("SELECT class_id, seat_no, student_nos_json FROM seat_maps")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map(|x| x.flatten().collect()))
            .unwrap_or_default();
        for (cid, sno, j) in seat_maps {
            let nos: Vec<String> = serde_json::from_str(&j).unwrap_or_default();
            if nos.iter().any(|n| n == student_no) {
                touched = true;
                let rem: Vec<String> = nos.into_iter().filter(|n| n != student_no).collect();
                let _ = tx.execute(
                    "UPDATE seat_maps SET student_nos_json = ?1 WHERE class_id = ?2 AND seat_no = ?3",
                    params![serde_json::to_string(&rem).unwrap(), cid, sno],
                );
            }
        }

        let sessions: Vec<(String, String, String)> = tx
            .prepare("SELECT session_id, temp_seating_json, absent_nos_json FROM sessions")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map(|x| x.flatten().collect()))
            .unwrap_or_default();
        for (sid, ts_j, abs_j) in sessions {
            let mut ts: HashMap<String, Vec<String>> = serde_json::from_str(&ts_j).unwrap_or_default();
            let mut changed = false;
            for v in ts.values_mut() {
                let prev = v.len();
                v.retain(|n| n != student_no);
                if v.len() != prev {
                    changed = true;
                }
            }
            let abs: Vec<String> = serde_json::from_str::<Vec<String>>(&abs_j)
                .unwrap_or_default()
                .into_iter()
                .filter(|n| n != student_no)
                .collect();
            if changed || abs_j.contains(student_no) {
                let _ = tx.execute(
                    "UPDATE sessions SET temp_seating_json = ?1, absent_nos_json = ?2 WHERE session_id = ?3",
                    params![serde_json::to_string(&ts).unwrap(), serde_json::to_string(&abs).unwrap(), sid],
                );
            }
        }

        let clean_table = |tx: &rusqlite::Transaction, table: &str, pk: &str| -> i64 {
            let rows: Vec<(String, String)> = tx
                .prepare(&format!("SELECT {pk}, student_nos_json FROM {table}"))
                .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map(|x| x.flatten().collect()))
                .unwrap_or_default();
            let mut removed = 0i64;
            for (id, j) in rows {
                let nos: Vec<String> = serde_json::from_str(&j).unwrap_or_default();
                if !nos.iter().any(|n| n == student_no) {
                    continue;
                }
                let rem: Vec<String> = nos.into_iter().filter(|n| n != student_no).collect();
                if rem.is_empty() {
                    let _ = tx.execute(&format!("DELETE FROM {table} WHERE {pk} = ?1"), params![id]);
                } else {
                    let _ = tx.execute(
                        &format!("UPDATE {table} SET student_nos_json = ?1 WHERE {pk} = ?2"),
                        params![serde_json::to_string(&rem).unwrap(), id],
                    );
                }
                removed += 1;
            }
            removed
        };

        let removed_runs = clean_table(&tx, "run_records", "run_id");
        let removed_works = clean_table(&tx, "works", "work_id");
        let _ = clean_table(&tx, "work_snapshots", "snapshot_id");
        let removed_helps = clean_table(&tx, "help_records", "help_id");
        let removed_quizzes = clean_table(&tx, "lesson_quiz_records", "quiz_id");
        let removed_evals = tx
            .execute("DELETE FROM evaluations WHERE student_no = ?1", params![student_no])
            .unwrap_or(0) as i64;
        let removed_snaps = tx
            .execute("DELETE FROM portfolio_snapshots WHERE student_no = ?1", params![student_no])
            .unwrap_or(0) as i64;
        let _ = tx.execute("DELETE FROM students WHERE student_no = ?1", params![student_no]);
        let any = touched
            || removed_runs > 0
            || removed_works > 0
            || removed_evals > 0
            || removed_helps > 0
            || removed_quizzes > 0
            || removed_snaps > 0;
        let _ = tx.commit();
        drop(conn);
        if any {
            self.log_audit(
                "admin",
                "admin",
                "delete_student",
                "已按学号彻底删除 1 名学生的全部数据（本机备份副本随 30 天保留期滚动删除）",
            );
        }
        (any, removed_runs, removed_works, removed_evals, removed_helps)
    }

    // =========================================================================
    // Metering / Voucher / Tamper-evident hash chain
    // =========================================================================

    fn write_meter_guard_file_locked(&self, conn: &Connection, cfg: &ServerConfigRow) {
        let v_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM meter_vouchers", [], |r| r.get(0))
            .unwrap_or(0);
        let (max_id, last_hash): (i64, String) = conn
            .query_row(
                "SELECT COALESCE(MAX(id), 0), COALESCE((SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1), 'GENESIS') FROM meter_ledger",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((0, "GENESIS".to_string()));
        let last_ts = cfg
            .last_monotonic_ts
            .clone()
            .unwrap_or_else(|| Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        let state = json!({
            "server_serial": cfg.server_serial,
            "voucher_count": v_count,
            "max_ledger_id": max_id,
            "last_entry_hash": last_hash,
            "last_ts": last_ts,
        });
        let sig = sign_meter_guard_state(&state, &cfg.master_key_hex);
        let content = serde_json::to_string_pretty(&json!({ "state": state, "sig": sig })).unwrap_or_default();
        let _ = fs::write(&self.meter_guard_path, content);
    }

    pub fn check_and_touch_monotonic_clock(&self, now: DateTime<Utc>) -> Result<(), (&'static str, String)> {
        let cfg = self.get_config();
        if cfg.meter_security_locked {
            return Err((
                "E408",
                cfg.meter_security_reason
                    .unwrap_or_else(|| "计次账本或时钟校验异常已锁定".to_string()),
            ));
        }

        let now_ms = now.timestamp_millis();
        if let Some(ref prev_s) = cfg.last_monotonic_ts {
            if let Ok(prev_dt) = DateTime::parse_from_rfc3339(prev_s) {
                if now_ms + 10 * 60 * 1000 < prev_dt.timestamp_millis() {
                    let reason = format!(
                        "检测到系统时钟回拨（当前 {} 早于高水位 {prev_s}）",
                        now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
                    );
                    {
                        let conn = self.conn.lock().unwrap();
                        let _ = conn.execute(
                            "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ?1 WHERE id = 1",
                            params![&reason],
                        );
                    }
                    self.log_audit("system", "admin", "meter_security_alert_E408", &reason);
                    return Err(("E408", reason));
                }
            }
        }

        let (v_count, max_id, tamper_err): (i64, i64, Option<String>) = {
            let conn = self.conn.lock().unwrap();
            let mut prev_hash = "GENESIS".to_string();
            let mut balance = 0i64;
            let mut err_msg = None;
            let mut max_ledger_id = 0i64;

            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at FROM meter_ledger ORDER BY id ASC",
            ) {
                if let Ok(rows) = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, Option<i64>>(7)?,
                        r.get::<_, Option<String>>(8)?,
                        r.get::<_, Option<String>>(9)?,
                        r.get::<_, String>(10)?,
                        r.get::<_, String>(11)?,
                        r.get::<_, String>(12)?,
                        r.get::<_, String>(13)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        max_ledger_id = row.0;
                        balance += row.2;
                        let entry = json!({
                            "entry_type": row.1,
                            "delta_points": row.2,
                            "balance_after": row.3,
                            "billing_mode": row.4,
                            "class_id": row.5,
                            "session_id": row.6,
                            "seat_no": row.7,
                            "student_key": row.8,
                            "voucher_id": row.9,
                            "detail": row.10,
                            "created_at": row.13,
                        });
                        let expected = compute_meter_ledger_hash(&prev_hash, &entry, &cfg.master_key_hex);
                        if row.11 != prev_hash || row.12 != expected || row.3 != balance {
                            err_msg = Some(format!("计次账本第 #{} 条校验哈希异常，疑似数据库篡改", row.0));
                            break;
                        }
                        prev_hash = expected;
                    }
                }
            }
            let vc: i64 = conn
                .query_row("SELECT COUNT(*) FROM meter_vouchers", [], |r| r.get(0))
                .unwrap_or(0);
            (vc, max_ledger_id, err_msg)
        };

        if let Some(reason) = tamper_err {
            {
                let conn = self.conn.lock().unwrap();
                let _ = conn.execute(
                    "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ?1 WHERE id = 1",
                    params![&reason],
                );
            }
            self.log_audit("system", "admin", "meter_security_alert_E408", &reason);
            return Err(("E408", reason));
        }

        if let Ok(raw) = fs::read_to_string(&self.meter_guard_path) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                let state = &parsed["state"];
                let sig = parsed["sig"].as_str().unwrap_or("");
                let expected = sign_meter_guard_state(state, &cfg.master_key_hex);
                if sig == expected && state["server_serial"].as_str() == Some(&cfg.server_serial) {
                    let g_vc = state["voucher_count"].as_i64().unwrap_or(0);
                    let g_mid = state["max_ledger_id"].as_i64().unwrap_or(0);
                    if v_count < g_vc || max_id < g_mid {
                        let reason = format!(
                            "检测到计次账本或已核销点卡发生回滚（当前 {v_count}/{max_id} < 历史水位 {g_vc}/{g_mid}）"
                        );
                        {
                            let conn = self.conn.lock().unwrap();
                            let _ = conn.execute(
                                "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ?1 WHERE id = 1",
                                params![&reason],
                            );
                        }
                        self.log_audit("system", "admin", "meter_security_alert_E408", &reason);
                        return Err(("E408", reason));
                    }
                }
            }
        }

        let next_mono = match &cfg.last_monotonic_ts {
            Some(prev) => {
                if DateTime::parse_from_rfc3339(prev).is_ok_and(|dt| now_ms <= dt.timestamp_millis()) {
                    prev.clone()
                } else {
                    now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
                }
            }
            None => now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        };
        let mut cfg_updated = cfg.clone();
        cfg_updated.last_monotonic_ts = Some(next_mono.clone());
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
            params![&next_mono],
        );
        if v_count > 0 || max_id > 0 {
            self.write_meter_guard_file_locked(&conn, &cfg_updated);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn append_meter_ledger_locked(
        &self,
        conn: &Connection,
        cfg: &ServerConfigRow,
        entry_type: &str,
        delta_points: i64,
        billing_mode: Option<&str>,
        class_id: Option<&str>,
        session_id: Option<&str>,
        seat_no: Option<i64>,
        student_key: Option<&str>,
        voucher_id: Option<&str>,
        detail: &str,
        created_at: &str,
    ) -> i64 {
        let (prev_balance, prev_hash): (i64, String) = conn
            .query_row(
                "SELECT balance_after, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((0, "GENESIS".to_string()));
        let balance_after = prev_balance + delta_points;
        let entry = json!({
            "entry_type": entry_type,
            "delta_points": delta_points,
            "balance_after": balance_after,
            "billing_mode": billing_mode,
            "class_id": class_id,
            "session_id": session_id,
            "seat_no": seat_no,
            "student_key": student_key,
            "voucher_id": voucher_id,
            "detail": detail,
            "created_at": created_at,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &cfg.master_key_hex);
        let _ = conn.execute(
            r#"INSERT INTO meter_ledger (
                entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no,
                student_key, voucher_id, detail, prev_hash, entry_hash, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"#,
            params![
                entry_type, delta_points, balance_after, billing_mode, class_id, session_id,
                seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at,
            ],
        );
        let _ = conn.execute(
            "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
            params![created_at],
        );
        let mut updated = cfg.clone();
        updated.last_monotonic_ts = Some(created_at.to_string());
        self.write_meter_guard_file_locked(conn, &updated);
        balance_after
    }

    pub fn get_meter_state(&self) -> Value {
        let cfg = self.get_config();
        let eval_lic = self.evaluate_current_license();
        let conn = self.conn.lock().unwrap();
        let balance: i64 = conn
            .query_row("SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .unwrap_or(0);
        let (recharged, deducted, refunded): (i64, i64, i64) = conn
            .query_row(
                r#"SELECT
                  COALESCE(SUM(CASE WHEN delta_points > 0 AND entry_type = 'recharge' THEN delta_points ELSE 0 END), 0),
                  COALESCE(SUM(CASE WHEN delta_points < 0 THEN -delta_points ELSE 0 END), 0),
                  COALESCE(SUM(CASE WHEN entry_type = 'study_tour_grace_refund' THEN delta_points ELSE 0 END), 0)
                FROM meter_ledger"#,
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap_or((0, 0, 0));
        let vouchers: Vec<Value> = conn
            .prepare("SELECT voucher_id, points, tier_label, imported_at, actor FROM meter_vouchers ORDER BY imported_at DESC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "voucher_id": r.get::<_, String>(0)?,
                        "points": r.get::<_, i64>(1)?,
                        "tier_label": r.get::<_, Option<String>>(2)?,
                        "imported_at": r.get::<_, String>(3)?,
                        "actor": r.get::<_, String>(4)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        let ledger: Vec<Value> = conn
            .prepare("SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, created_at FROM meter_ledger ORDER BY id DESC LIMIT 200")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "entry_type": r.get::<_, String>(1)?,
                        "delta_points": r.get::<_, i64>(2)?,
                        "balance_after": r.get::<_, i64>(3)?,
                        "billing_mode": r.get::<_, Option<String>>(4)?,
                        "class_id": r.get::<_, Option<String>>(5)?,
                        "session_id": r.get::<_, Option<String>>(6)?,
                        "seat_no": r.get::<_, Option<i64>>(7)?,
                        "student_key": r.get::<_, Option<String>>(8)?,
                        "voucher_id": r.get::<_, Option<String>>(9)?,
                        "detail": r.get::<_, String>(10)?,
                        "created_at": r.get::<_, String>(11)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();

        json!({
            "meter_enabled": eval_lic.meter_enabled,
            "balance": balance,
            "total_recharged": recharged,
            "total_consumed": (deducted - refunded).max(0),
            "security_locked": cfg.meter_security_locked,
            "security_reason": cfg.meter_security_reason,
            "vouchers": vouchers,
            "ledger": ledger,
        })
    }

    pub fn import_verified_voucher(&self, voucher: &Value, actor: &str) -> Result<(i64, i64, String), (&'static str, String)> {
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let vid = voucher.pointer("/payload/voucher_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let points = voucher.pointer("/payload/points").and_then(|v| v.as_i64()).unwrap_or(0);
        let tier_label = voucher.pointer("/payload/tier_label").and_then(|v| v.as_str()).unwrap_or("");
        let v_hash = hash_voucher_id(&vid);
        let cfg = self.get_config();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        let dup = {
            let conn = self.conn.lock().unwrap();
            conn.query_row("SELECT voucher_id FROM meter_vouchers WHERE voucher_hash = ?1", params![&v_hash], |r| r.get::<_, String>(0))
                .optional()
                .ok()
                .flatten()
                .is_some()
        };
        if dup {
            self.log_audit(actor, "admin", "voucher_replay_blocked", &format!("拦截重复导入点卡：{vid}"));
            return Err(("E407", format!("点卡 {vid} 已核销使用过，禁止重复充值")));
        }

        let balance = {
            let conn = self.conn.lock().unwrap();
            let _ = conn.execute(
                "INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![&v_hash, &vid, points, tier_label, &now, actor],
            );
            self.append_meter_ledger_locked(
                &conn,
                &cfg,
                "recharge",
                points,
                None,
                None,
                None,
                None,
                None,
                Some(&vid),
                &format!("导入离线点卡充值包 {vid}（+{points} 点 · {tier_label}）"),
                &now,
            )
        };
        self.log_audit(actor, "admin", "import_voucher", &format!("成功导入点卡 {vid}，充值 {points} 点，当前余额 {balance} 点"));
        Ok((balance, points, vid))
    }

    pub fn deduct_study_tour_seat(&self, session_id: &str, class_id: &str, seat_no: i64, student_key: &str) -> Result<(bool, i64), (&'static str, String)> {
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let cfg = self.get_config();
        let conn = self.conn.lock().unwrap();
        let net: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(delta_points), 0) FROM meter_ledger WHERE session_id = ?1 AND seat_no = ?2 AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')",
                params![session_id, seat_no],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let cur_bal: i64 = conn
            .query_row("SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .unwrap_or(0);
        if net < 0 {
            return Ok((false, cur_bal));
        }
        if cur_bal < 1 {
            return Err(("E406", "离线点数余额不足（0 点），请导入新点卡充值包".to_string()));
        }
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let next = self.append_meter_ledger_locked(
            &conn,
            &cfg,
            "study_tour_deduct",
            -1,
            Some("study_tour"),
            Some(class_id),
            Some(session_id),
            Some(seat_no),
            Some(student_key),
            None,
            &format!("研学体验模式核销：{seat_no:02} 号座入座体验（-1 点）"),
            &now,
        );
        Ok((true, next))
    }

    pub fn refund_study_tour_grace_seat(&self, session_id: &str, class_id: &str, seat_no: i64) -> bool {
        let cfg = self.get_config();
        let conn = self.conn.lock().unwrap();
        let started_at: Option<String> = conn
            .query_row("SELECT started_at FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten();
        let Some(sa) = started_at else { return false };
        let Ok(dt) = DateTime::parse_from_rfc3339(&sa) else { return false };
        if Utc::now().timestamp_millis() - dt.timestamp_millis() > 10 * 60 * 1000 {
            return false;
        }
        let net: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(delta_points), 0) FROM meter_ledger WHERE session_id = ?1 AND seat_no = ?2 AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')",
                params![session_id, seat_no],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if net >= 0 {
            return false;
        }
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let _ = self.append_meter_ledger_locked(
            &conn,
            &cfg,
            "study_tour_grace_refund",
            1,
            Some("study_tour"),
            Some(class_id),
            Some(session_id),
            Some(seat_no),
            None,
            None,
            &format!("研学 10 分钟内误入退座自动退回：{seat_no:02} 号座（+1 点）"),
            &now,
        );
        true
    }

    pub fn record_afterschool_lesson(&self, class_id: &str, session_id: &str, student_key: &str, seat_no: Option<i64>) -> Result<(i64, i64, i64), (&'static str, String)> {
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let cfg = self.get_config();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "INSERT OR IGNORE INTO afterschool_attendance (class_id, student_no, session_id, credited, created_at) VALUES (?1, ?2, ?3, 0, ?4)",
            params![class_id, student_key, session_id, &now],
        );
        let pending_ids: Vec<i64> = conn
            .prepare("SELECT id FROM afterschool_attendance WHERE class_id = ?1 AND student_no = ?2 AND credited = 0 ORDER BY id ASC")
            .and_then(|mut s| s.query_map(params![class_id, student_key], |r| r.get::<_, i64>(0)).map(|x| x.flatten().collect()))
            .unwrap_or_default();
        let mut deducted = 0i64;
        let mut balance: i64 = conn
            .query_row("SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .unwrap_or(0);
        if pending_ids.len() >= 4 {
            let blocks = (pending_ids.len() / 4) as i64;
            if balance < blocks {
                return Err(("E406", format!("430 课后社团扣点余额不足（需 {blocks} 点，当前 {balance} 点）")));
            }
            for id in &pending_ids[..(blocks as usize * 4)] {
                let _ = conn.execute("UPDATE afterschool_attendance SET credited = 1 WHERE id = ?1", params![id]);
            }
            balance = self.append_meter_ledger_locked(
                &conn,
                &cfg,
                "afterschool_430_deduct",
                -blocks,
                Some("afterschool_430"),
                Some(class_id),
                Some(session_id),
                seat_no,
                Some(student_key),
                None,
                &format!("公办 430 课后社团核销：学员 {student_key} 累计满 {} 节有效课时（-{blocks} 点）", blocks * 4),
                &now,
            );
            deducted = blocks;
        }
        let remain: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM afterschool_attendance WHERE class_id = ?1 AND student_no = ?2 AND credited = 0",
                params![class_id, student_key],
                |r| r.get(0),
            )
            .unwrap_or(0);
        Ok((remain, deducted, balance))
    }
}
