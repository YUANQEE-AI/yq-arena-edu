use crate::catalog::catalog;
use crate::crypto::{
    decrypt_string, encrypt_string, evaluate_license_status, verify_signed_license_file,
    LicenseEvaluation,
};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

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
    pub last_signed_policy_at: Option<String>,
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

type PersistedCloudPolicyRow = (
    i64,
    i64,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);
type SeatClaimQueryRow = (String, Option<String>, String, String, Option<String>);
pub type PersistedSeatClaimEntry = (String, Option<String>, i64);
pub type ActiveSeatClaimsMap = HashMap<String, HashMap<i64, PersistedSeatClaimEntry>>;

impl ArenaDb {
    pub fn get_server_version(&self) -> String {
        self.conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT server_version FROM server_config WHERE id = 1",
                [],
                |r| r.get::<_, String>(0),
            )
            .unwrap_or_else(|_| catalog().app_version.clone())
    }

    pub fn get_cached_server_version(&self) -> String {
        self.cached_server_version.read().unwrap().clone()
    }

    pub fn set_cached_server_version(&self, version: &str) {
        let trimmed = version.trim();
        if !trimmed.is_empty() {
            *self.cached_server_version.write().unwrap() = trimmed.to_string();
        }
    }

    pub fn refresh_server_version(&self) -> String {
        let ver = self.get_server_version();
        self.set_cached_server_version(&ver);
        ver
    }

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
                    default_locale: crate::catalog::normalize_locale(&loc).to_string(),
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

    pub(crate) fn expected_region_code() -> String {
        std::env::var("YQ_REGION_CODE")
            .unwrap_or_else(|_| "CN".to_string())
            .trim()
            .to_uppercase()
    }

    pub(crate) fn trusted_public_keys_in_conn(&self, conn: &Connection) -> Vec<String> {
        let mut keys = vec![self.public_key_pem.clone()];
        let hq_pub = conn
            .query_row(
                "SELECT hq_public_key_pem FROM server_config WHERE id = 1",
                [],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional()
            .ok()
            .flatten()
            .flatten()
            .map(|s| s.trim().to_string())
            .filter(|s| s.contains("BEGIN PUBLIC KEY"));
        if let Some(trimmed) = hq_pub {
            if !keys.iter().any(|x| x == &trimmed) {
                keys.push(trimmed);
            }
        }
        keys
    }

    pub(crate) fn get_current_license_in_conn(&self, conn: &Connection) -> Option<Value> {
        let raw: String = conn
            .query_row(
                "SELECT signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()?;
        let parsed: Value = serde_json::from_str(&raw).ok()?;
        let sig = parsed
            .get("signature")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if sig == "DEMO_LOCAL_SEED" {
            if self.production_mode {
                return None;
            }
            return parsed.get("payload").is_some_and(|p| p.is_object()).then_some(parsed);
        }
        let local_serial: String = conn
            .query_row(
                "SELECT server_serial FROM server_config WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .ok()?;
        let trusted_keys = self.trusted_public_keys_in_conn(conn);
        let region = Self::expected_region_code();
        verify_signed_license_file(&parsed, &local_serial, &trusted_keys, Some(&region)).ok()
    }

    pub fn get_current_license(&self) -> Option<Value> {
        let conn = self.conn.lock().unwrap();
        self.get_current_license_in_conn(&conn)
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

    /// Only the compiled-in (in production) vendor root public key.
    /// MUST be used for offline vouchers, course packs, update packs, and setup-wizard licenses.
    pub fn get_vendor_root_public_keys(&self) -> Vec<String> {
        vec![self.public_key_pem.clone()]
    }

    pub fn get_hq_public_key_pem(&self) -> Option<String> {
        self.conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT hq_public_key_pem FROM server_config WHERE id = 1",
                [],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional()
            .ok()
            .flatten()
            .flatten()
            .map(|s| s.trim().to_string())
            .filter(|s| s.contains("BEGIN PUBLIC KEY"))
    }

    pub fn get_trusted_public_keys(&self) -> Vec<String> {
        let mut keys = vec![self.public_key_pem.clone()];
        if let Some(trimmed) = self.get_hq_public_key_pem() {
            if !keys.iter().any(|x| x == &trimmed) {
                keys.push(trimmed);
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
        let default_url = self
            .default_hq_api_url
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_string();
        let (effective, source) = match &db_url_clean {
            Some(u) => (
                u.trim_end_matches('/').to_string(),
                if u.is_empty() { "none" } else { "db" }.to_string(),
            ),
            None if !env_url.is_empty() => (
                env_url.trim_end_matches('/').to_string(),
                "env".to_string(),
            ),
            None if !default_url.is_empty() => (
                default_url.trim_end_matches('/').to_string(),
                "default".to_string(),
            ),
            None => (String::new(), "none".to_string()),
        };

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
        let (reg, locked, reason, ann, synced_at, last_signed_at, ack_json): PersistedCloudPolicyRow = conn
            .query_row(
                "SELECT cloud_registered, cloud_locked, cloud_lock_reason, cloud_announcement, cloud_synced_at, cloud_last_signed_policy_at, cloud_last_command_ack_json FROM server_config WHERE id = 1",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                },
            )
            .unwrap_or((0, 0, None, None, None, None, None));
        let last_command_ack = ack_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<CommandAck>(s).ok());
        PersistedCloudPolicy {
            registered: reg != 0,
            locked: locked != 0,
            lock_reason: reason,
            announcement: ann,
            synced_at,
            last_signed_policy_at: last_signed_at,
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
                   cloud_last_signed_policy_at = ?6,
                   cloud_last_command_ack_json = ?7
               WHERE id = 1"#,
            params![
                if p.registered { 1 } else { 0 },
                if p.locked { 1 } else { 0 },
                p.lock_reason.as_deref(),
                p.announcement.as_deref(),
                p.synced_at.as_deref(),
                p.last_signed_policy_at.as_deref(),
                ack_json.as_deref(),
            ],
        );
    }

    pub fn apply_verified_license(&self, license: &Value, expected_signature: Option<&str>) -> rusqlite::Result<bool> {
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
        let locale_opt = license
            .pointer("/payload/locale")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(crate::catalog::normalize_locale);
        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
        if let Some(expected) = expected_signature {
            let current: Option<String> = tx.query_row(
                "SELECT signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1",
                [],
                |row| row.get(0),
            ).optional()?;
            let parsed = current.and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
            let signature = parsed.as_ref().and_then(|value| value["signature"].as_str()).unwrap_or("");
            if signature != expected {
                return Ok(false);
            }
        }
        tx.execute("UPDATE licenses SET is_current = 0", [])?;
        tx.execute(
            "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?1, ?2, ?3, 1)",
            params![lic_id, license.to_string(), now],
        )?;
        if !school.is_empty() || !venue.is_empty() {
            tx.execute(
                "UPDATE server_config SET school_name = ?1, venue_name = ?2 WHERE id = 1",
                params![school, venue],
            )?;
        }
        if let Some(loc) = locale_opt {
            tx.execute(
                "UPDATE server_config SET default_locale = ?1 WHERE id = 1",
                params![loc],
            )?;
        }
        tx.commit()?;
        Ok(true)
    }

    pub fn get_authorized_pack_ids(&self) -> HashSet<String> {
        let mut raw_ids = Vec::new();
        if let Some(lic) = self.get_current_license() {
            if let Some(arr) = lic.pointer("/payload/packs").and_then(|v| v.as_array()) {
                for p in arr {
                    if let Some(id) = p.get("pack_id").and_then(|v| v.as_str()) {
                        raw_ids.push(id.to_string());
                    }
                }
            }
        }
        expand_authorized_pack_ids(raw_ids)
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

    pub fn sync_hq_teachers(&self, teachers: &[Value]) -> (usize, usize, Vec<String>) {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let mut seen_uids: HashSet<String> = HashSet::new();
        let mut revoked_uids: Vec<String> = Vec::new();
        let mut changed = 0usize;

        for t in teachers {
            let raw_uid = t.get("uid").and_then(|v| v.as_str()).unwrap_or("").trim();
            let username = t.get("username").and_then(|v| v.as_str()).unwrap_or("").trim();
            let display_name = t
                .get("display_name")
                .and_then(|v| v.as_str())
                .unwrap_or(username)
                .trim();
            let pw_hash = t.get("password_hash").and_then(|v| v.as_str()).unwrap_or("").trim();
            let active = if t.get("active").and_then(|v| v.as_bool()).unwrap_or(true) {
                1i64
            } else {
                0i64
            };
            if raw_uid.is_empty() || username.is_empty() || pw_hash.is_empty() {
                continue;
            }
            let local_uid = if raw_uid.starts_with("hq_") {
                raw_uid.to_string()
            } else {
                format!("hq_{raw_uid}")
            };
            seen_uids.insert(local_uid.clone());

            // P2-6: Look up by stable HQ uid first (supporting teacher username renames), then fall back to username.
            let existing: Option<(String, String, String, String, String, i64)> = conn
                .query_row(
                    "SELECT uid, username, role, display_name, password_hash, active FROM users WHERE uid = ?1",
                    params![&local_uid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                )
                .optional()
                .ok()
                .flatten()
                .or_else(|| {
                    conn.query_row(
                        "SELECT uid, username, role, display_name, password_hash, active FROM users WHERE username = ?1",
                        params![username],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                    )
                    .optional()
                    .ok()
                    .flatten()
                });

            match existing {
                Some((existing_uid, cur_username, role, cur_name, cur_hash, cur_active)) => {
                    if role != "teacher" {
                        continue; // Never overwrite local admin account
                    }
                    let username_changed = cur_username != username;
                    if username_changed {
                        let conflict: bool = conn
                            .query_row(
                                "SELECT 1 FROM users WHERE username = ?1 AND uid != ?2",
                                params![username, &existing_uid],
                                |r| r.get::<_, i64>(0),
                            )
                            .optional()
                            .ok()
                            .flatten()
                            .is_some();
                        if conflict {
                            continue;
                        }
                    }
                    if username_changed || cur_name != display_name || cur_hash != pw_hash || cur_active != active {
                        let bump_tv = if username_changed || cur_hash != pw_hash || (cur_active != 0 && active == 0) {
                            1i64
                        } else {
                            0i64
                        };
                        if conn.execute(
                            "UPDATE users SET username = ?1, display_name = ?2, password_hash = ?3, active = ?4, failed_attempts = 0, locked_until = NULL, token_version = COALESCE(token_version, 1) + ?5, updated_at = ?6 WHERE uid = ?7 AND role = 'teacher'",
                            params![username, display_name, pw_hash, active, bump_tv, &now, &existing_uid],
                        ).is_ok() {
                            if bump_tv > 0 {
                                revoked_uids.push(existing_uid);
                            }
                            changed += 1;
                        }
                    }
                }
                None => {
                    if conn.execute(
                        "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?1, ?2, ?3, 'teacher', ?4, ?5, ?6, ?6)",
                        params![&local_uid, username, display_name, pw_hash, active, &now],
                    ).is_ok() {
                        changed += 1;
                    }
                }
            }
        }

        // Soft-disable previously HQ-synced teachers removed from HQ roster (preserves class history FKs)
        let synced_active: Vec<String> = conn
            .prepare("SELECT uid FROM users WHERE role = 'teacher' AND uid LIKE 'hq_%' AND active = 1")
            .and_then(|mut s| {
                s.query_map([], |r| r.get::<_, String>(0))
                    .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();

        for uid in synced_active {
            if !seen_uids.contains(&uid) {
                let _ = conn.execute(
                    "UPDATE users SET active = 0, token_version = COALESCE(token_version, 1) + 1, updated_at = ?1 WHERE uid = ?2",
                    params![&now, &uid],
                );
                revoked_uids.push(uid);
                changed += 1;
            }
        }

        (changed, seen_uids.len(), revoked_uids)
    }

    pub fn upsert_seat_claim(
        &self,
        session_id: &str,
        seat_no: i64,
        claim_token: &str,
        client_version: Option<&str>,
        claimed_at: &str,
    ) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            r#"INSERT INTO seat_claims (session_id, seat_no, claim_token, client_version, claimed_at)
               VALUES (?1, ?2, ?3, ?4, ?5)
               ON CONFLICT(session_id, seat_no) DO UPDATE SET
                 claim_token = excluded.claim_token,
                 client_version = excluded.client_version,
                 claimed_at = excluded.claimed_at"#,
            params![session_id, seat_no, claim_token, client_version, claimed_at],
        );
    }

    pub fn delete_seat_claim(&self, session_id: &str, seat_no: i64) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "DELETE FROM seat_claims WHERE session_id = ?1 AND seat_no = ?2",
            params![session_id, seat_no],
        );
    }

    pub fn prune_expired_seat_claims(&self) {
        let cutoff = (Utc::now() - Duration::hours(24))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            r#"DELETE FROM seat_claims
               WHERE session_id NOT IN (SELECT session_id FROM sessions)
                  OR session_id IN (
                      SELECT session_id FROM sessions
                      WHERE status = 'ended' AND ended_at IS NOT NULL AND ended_at < ?1
                  )"#,
            params![&cutoff],
        );
    }

    /// Returns `(claim_token, client_version, claimed_at_ms, is_active_session)` if a valid
    /// persisted claim exists (active session OR ended within the last 24 hours).
    pub fn get_persisted_seat_claim(
        &self,
        session_id: &str,
        seat_no: i64,
    ) -> Option<(String, Option<String>, i64, bool)> {
        let cutoff = (Utc::now() - Duration::hours(24))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let row: Option<SeatClaimQueryRow> = conn
            .query_row(
                r#"SELECT sc.claim_token, sc.client_version, sc.claimed_at, s.status, s.ended_at
                   FROM seat_claims sc
                   JOIN sessions s ON s.session_id = sc.session_id
                   WHERE sc.session_id = ?1 AND sc.seat_no = ?2"#,
                params![session_id, seat_no],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .ok()
            .flatten();
        let (tok, cv, claimed_at, status, ended_at) = row?;
        if tok.trim().is_empty() {
            return None;
        }
        let is_active = status == "active";
        if !is_active {
            let valid_grace = ended_at
                .as_deref()
                .is_some_and(|ea| ea >= cutoff.as_str());
            if !valid_grace {
                return None;
            }
        }
        let claimed_at_ms = DateTime::parse_from_rfc3339(&claimed_at)
            .map(|dt| dt.timestamp_millis())
            .unwrap_or_else(|_| Utc::now().timestamp_millis());
        Some((tok, cv, claimed_at_ms, is_active))
    }

    pub fn load_active_seat_claims(&self) -> ActiveSeatClaimsMap {
        self.prune_expired_seat_claims();
        let conn = self.conn.lock().unwrap();
        let mut out: ActiveSeatClaimsMap = HashMap::new();
        if let Ok(mut stmt) = conn.prepare(
            r#"SELECT sc.session_id, sc.seat_no, sc.claim_token, sc.client_version, sc.claimed_at
               FROM seat_claims sc
               JOIN sessions s ON s.session_id = sc.session_id
               WHERE s.status = 'active'"#,
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                ))
            }) {
                for (sid, sno, tok, cv, claimed_at) in rows.flatten() {
                    if tok.trim().is_empty() {
                        continue;
                    }
                    let ts_ms = DateTime::parse_from_rfc3339(&claimed_at)
                        .map(|dt| dt.timestamp_millis())
                        .unwrap_or_else(|_| Utc::now().timestamp_millis());
                    out.entry(sid).or_default().insert(sno, (tok, cv, ts_ms));
                }
            }
        }
        out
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

    pub fn get_student_name_map_for_class(&self, class_id: &str) -> HashMap<String, String> {
        let key = self.get_config().master_key_hex;
        let conn = self.conn.lock().unwrap();
        let mut map = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT student_no, name_enc FROM students WHERE class_id = ?1") {
            if let Ok(rows) = stmt.query_map(params![class_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                for pair in rows.flatten() {
                    let dec = decrypt_string(&pair.1, &key).unwrap_or_else(|_| "[密钥不匹配]".to_string());
                    map.insert(pair.0, dec);
                }
            }
        }
        map
    }

    pub fn get_student_name_map_for_nos(&self, student_nos: &[String]) -> HashMap<String, String> {
        if student_nos.is_empty() {
            return HashMap::new();
        }
        let key = self.get_config().master_key_hex;
        let conn = self.conn.lock().unwrap();
        let mut map = HashMap::with_capacity(student_nos.len());
        if let Ok(mut stmt) = conn.prepare("SELECT name_enc FROM students WHERE student_no = ?1") {
            for sno in student_nos {
                if let Ok(Some(name_enc)) = stmt.query_row(params![sno], |r| r.get::<_, String>(0)).optional() {
                    let dec = decrypt_string(&name_enc, &key).unwrap_or_else(|_| "[密钥不匹配]".to_string());
                    map.insert(sno.clone(), dec);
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

}

pub fn expand_authorized_pack_ids<I: IntoIterator<Item = String>>(ids: I) -> HashSet<String> {
    let mut out = HashSet::new();
    for id in ids {
        if id.is_empty() {
            continue;
        }
        match id.as_str() {
            "base_v2" => {
                out.insert("PACK-BASE-1.0".to_string());
            }
            "arm_expansion" | "secondary_virtual_lab" => {
                out.insert("PACK-BASE-1.0".to_string());
                out.insert("PACK-BOT-MICRODUCK-1.0".to_string());
            }
            "park_expansion" => {
                out.insert("PACK-SCN-PARK-1.0".to_string());
                out.insert("PACK-BOT-FENGHUOLUN-1.0".to_string());
            }
            "campus_custom" => {
                out.insert("PACK-CAMPUS-CUSTOM-1.0".to_string());
            }
            _ => {}
        }
        out.insert(id);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::expand_authorized_pack_ids;

    #[test]
    fn expands_hq_pack_ids_to_school_catalog_packs() {
        let expanded = expand_authorized_pack_ids(vec![
            "base_v2".to_string(),
            "park_expansion".to_string(),
            "secondary_virtual_lab".to_string(),
            "campus_custom".to_string(),
        ]);
        assert!(expanded.contains("base_v2"));
        assert!(expanded.contains("PACK-BASE-1.0"));
        assert!(expanded.contains("PACK-SCN-PARK-1.0"));
        assert!(expanded.contains("PACK-BOT-FENGHUOLUN-1.0"));
        assert!(expanded.contains("PACK-BOT-MICRODUCK-1.0"));
        assert!(expanded.contains("PACK-CAMPUS-CUSTOM-1.0"));
    }

    #[test]
    fn applies_and_preserves_all_four_locales() {
        let tmp = std::env::temp_dir().join(format!("yq-locale-db-{}", rand::random::<u64>()));
        let db = crate::db::ArenaDb::open(crate::db::ArenaDbOptions {
            data_dir: tmp.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: None,
            server_serial: None,
            default_hq_api_url: None,
        })
        .unwrap();

        for loc in ["zh-TW", "pt-PT", "en-US", "zh-CN"] {
            let lic = serde_json::json!({
                "format": "yq-license-v2",
                "payload": {
                    "license_id": format!("LIC-{loc}"),
                    "school_name": "Locale Test School",
                    "venue_name": "Lab 1",
                    "locale": loc
                },
                "signature": format!("SIG-{loc}")
            });
            assert!(db.apply_verified_license(&lic, None).unwrap());
            assert_eq!(db.get_config().default_locale, loc);
        }

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
