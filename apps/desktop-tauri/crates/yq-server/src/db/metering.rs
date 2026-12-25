use crate::crypto::{
    compute_meter_ledger_hash, hash_voucher_id, pseudonymize_student_key, sign_meter_guard_state,
    verify_signed_voucher_file,
};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub(crate) fn ct_hash_eq(a: &str, b: &str) -> bool {
    !a.is_empty() && a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

#[derive(Debug, Clone)]
pub(crate) struct LedgerProvenanceSummary {
    pub voucher_count: i64,
    pub max_ledger_id: i64,
    pub last_entry_hash: String,
    pub max_ledger_ts: Option<String>,
    pub ledger_hash_by_id: HashMap<i64, String>,
}

struct VerifiedVoucherRow {
    voucher_hash: String,
    points: i64,
    verified_signed: bool,
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn verify_meter_ledger_and_vouchers(
    conn: &Connection,
    master_key_hex: &str,
    expected_serial: &str,
    trusted_keys: &[String],
    production_mode: bool,
    restore_baseline: Option<(i64, &HashSet<String>)>,
    allow_missing_tables: bool,
) -> Result<LedgerProvenanceSummary, String> {
    let voucher_cols: Vec<String> = {
        let mut stmt = conn
            .prepare("PRAGMA table_info(meter_vouchers)")
            .map_err(|e| format!("读取 meter_vouchers 表结构失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(|e| format!("遍历 meter_vouchers 表结构失败：{e}"))?;
        let mut cols = Vec::new();
        for r in rows {
            cols.push(r.map_err(|e| format!("解析 meter_vouchers 列信息失败：{e}"))?);
        }
        cols
    };
    let has_vouchers_table = !voucher_cols.is_empty();
    if !has_vouchers_table && !allow_missing_tables {
        return Err("缺少 meter_vouchers 计次点卡表，疑似数据库损坏或被篡改".to_string());
    }

    let mut vouchers_by_id: HashMap<String, VerifiedVoucherRow> = HashMap::new();
    let mut voucher_count: i64 = 0;

    if has_vouchers_table {
        let has_signed_json = voucher_cols.iter().any(|c| c == "signed_json");
        let v_sql = if has_signed_json {
            "SELECT voucher_hash, voucher_id, points, signed_json FROM meter_vouchers"
        } else {
            "SELECT voucher_hash, voucher_id, points, NULL FROM meter_vouchers"
        };
        let mut v_stmt = conn
            .prepare(v_sql)
            .map_err(|e| format!("读取计次点卡表失败：{e}"))?;
        let v_rows = v_stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("遍历计次点卡记录失败：{e}"))?;

        for row_res in v_rows {
            let (v_hash, vid, points, signed_json_opt) =
                row_res.map_err(|e| format!("计次点卡字段解码异常：{e}"))?;
            voucher_count += 1;
            let vid_trim = vid.trim();
            if vid_trim.is_empty() || points <= 0 {
                return Err(format!("计次点卡 {vid} 存在非法面值或标识，疑似篡改"));
            }
            let expected_hash = hash_voucher_id(vid_trim);
            if !ct_hash_eq(v_hash.trim(), &expected_hash) {
                return Err(format!("计次点卡 {vid} 哈希标识不匹配，疑似篡改"));
            }
            let raw_sj = signed_json_opt
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let verified_signed = match raw_sj {
                Some(sj) => {
                    let parsed: Value = serde_json::from_str(sj)
                        .map_err(|_| format!("计次点卡 {vid} 签名原文 JSON 格式损坏，疑似篡改"))?;
                    verify_signed_voucher_file(&parsed, expected_serial, trusted_keys).map_err(
                        |(_, reason)| format!("计次点卡 {vid} Ed25519 签名校验失败：{reason}"),
                    )?;
                    let payload_vid = parsed
                        .pointer("/payload/voucher_id")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or("");
                    let payload_pts = parsed
                        .pointer("/payload/points")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    if payload_vid != vid_trim || payload_pts != points {
                        return Err(format!(
                            "计次点卡 {vid} 签名内容与入库字段不一致（点数/编号篡改）"
                        ));
                    }
                    true
                }
                None => {
                    let newly_introduced = restore_baseline
                        .is_some_and(|(_, pre_hashes)| !pre_hashes.contains(v_hash.trim()));
                    if production_mode || newly_introduced {
                        return Err(format!(
                            "计次点卡 {vid} 缺少有效厂商签名原文，疑似非法伪造或离线篡改"
                        ));
                    }
                    false
                }
            };
            if vouchers_by_id
                .insert(
                    vid_trim.to_string(),
                    VerifiedVoucherRow {
                        voucher_hash: v_hash.trim().to_string(),
                        points,
                        verified_signed,
                    },
                )
                .is_some()
            {
                return Err(format!("计次点卡 {vid} 存在重复核销记录，疑似篡改"));
            }
        }
    }

    let has_ledger_table: bool = {
        let mut stmt = conn
            .prepare("PRAGMA table_info(meter_ledger)")
            .map_err(|e| format!("读取 meter_ledger 表结构失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(|e| format!("遍历 meter_ledger 表结构失败：{e}"))?;
        let mut has_any = false;
        for r in rows {
            r.map_err(|e| format!("解析 meter_ledger 列信息失败：{e}"))?;
            has_any = true;
        }
        has_any
    };
    if !has_ledger_table && !allow_missing_tables {
        return Err("缺少 meter_ledger 计次账本表，疑似数据库损坏或被篡改".to_string());
    }

    let mut prev_hash = "GENESIS".to_string();
    let mut balance = 0i64;
    let mut max_ledger_id = 0i64;
    let mut max_ledger_ts: Option<String> = None;
    let mut ledger_hash_by_id: HashMap<i64, String> = HashMap::new();
    let mut credited_vouchers: HashSet<String> = HashSet::new();
    let mut deduct_counts: HashMap<(String, i64), i64> = HashMap::new();
    let mut refund_counts: HashMap<(String, i64), i64> = HashMap::new();

    if has_ledger_table {
        let mut stmt = conn
            .prepare(
                "SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at FROM meter_ledger ORDER BY id ASC",
            )
            .map_err(|e| format!("读取计次账本失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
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
            })
            .map_err(|e| format!("遍历计次账本失败：{e}"))?;

        for row_res in rows {
            let row = row_res.map_err(|e| format!("计次账本字段解码异常：{e}"))?;
            let (
                id,
                entry_type,
                delta_points,
                balance_after,
                billing_mode,
                class_id,
                session_id,
                seat_no,
                student_key,
                voucher_id,
                detail,
                row_prev_hash,
                row_entry_hash,
                created_at,
            ) = row;

            balance = balance
                .checked_add(delta_points)
                .ok_or_else(|| format!("计次账本第 #{id} 条余额发生整数溢出，疑似篡改"))?;
            max_ledger_ts = Some(monotonic_max_ts(max_ledger_ts.as_deref(), &created_at));

            let entry = json!({
                "entry_type": &entry_type,
                "delta_points": delta_points,
                "balance_after": balance_after,
                "billing_mode": &billing_mode,
                "class_id": &class_id,
                "session_id": &session_id,
                "seat_no": seat_no,
                "student_key": &student_key,
                "voucher_id": &voucher_id,
                "detail": &detail,
                "created_at": &created_at,
            });
            let expected = compute_meter_ledger_hash(&prev_hash, &entry, master_key_hex);
            if !ct_hash_eq(&row_prev_hash, &prev_hash)
                || !ct_hash_eq(&row_entry_hash, &expected)
                || balance_after != balance
            {
                return Err(format!("计次账本第 #{id} 条校验哈希异常，疑似数据库篡改"));
            }

            // Provenance verification for every positive credit or refund entry
            match entry_type.as_str() {
                "recharge" => {
                    if delta_points <= 0 {
                        return Err(format!(
                            "计次账本第 #{id} 条充值记录点数必须为正数，疑似篡改"
                        ));
                    }
                    let vid = voucher_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            format!("计次账本第 #{id} 条充值记录缺少对应点卡编号，疑似篡改")
                        })?;
                    let v = vouchers_by_id.get(vid).ok_or_else(|| {
                        format!(
                            "计次账本第 #{id} 条充值记录引用的点卡 {vid} 不存在于核销表，疑似伪造点数"
                        )
                    })?;
                    if v.points != delta_points {
                        return Err(format!(
                            "计次账本第 #{id} 条充值点数（{delta_points}）与点卡 {vid} 面值（{}）不符，疑似篡改",
                            v.points
                        ));
                    }
                    if !credited_vouchers.insert(vid.to_string()) {
                        return Err(format!(
                            "计次账本第 #{id} 条重复入账点卡 {vid}，疑似伪造点数"
                        ));
                    }
                    let newly_introduced = restore_baseline.is_some_and(|(pre_mid, pre_hashes)| {
                        id > pre_mid || !pre_hashes.contains(&v.voucher_hash)
                    });
                    if (production_mode || newly_introduced) && !v.verified_signed {
                        return Err(format!(
                            "计次账本第 #{id} 条充值点卡 {vid} 未通过厂商 Ed25519 签名验证，拒绝放行"
                        ));
                    }
                }
                "study_tour_deduct" => {
                    if delta_points > 0 {
                        return Err(format!(
                            "计次账本第 #{id} 条扣点记录出现非法正向入账，疑似篡改"
                        ));
                    }
                    if let (Some(sid), Some(sno)) = (
                        session_id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                        seat_no.filter(|&n| n > 0),
                    ) {
                        *deduct_counts.entry((sid.to_string(), sno)).or_insert(0) += 1;
                    }
                }
                "study_tour_grace_refund" => {
                    if delta_points != 1 {
                        return Err(format!(
                            "计次账本第 #{id} 条研学退点记录点数必须为 +1，疑似篡改"
                        ));
                    }
                    let sid = session_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            format!("计次账本第 #{id} 条研学退点记录缺少 session_id，疑似篡改")
                        })?;
                    let sno = seat_no.filter(|&n| n > 0).ok_or_else(|| {
                        format!("计次账本第 #{id} 条研学退点记录缺少有效 seat_no，疑似篡改")
                    })?;
                    let key = (sid.to_string(), sno);
                    let prior_deducts = deduct_counts.get(&key).copied().unwrap_or(0);
                    let refunds = refund_counts.entry(key).or_insert(0);
                    *refunds += 1;
                    if *refunds > prior_deducts {
                        return Err(format!(
                            "计次账本第 #{id} 条研学退点次数超出对应座位先前扣点次数，疑似伪造点数"
                        ));
                    }
                }
                _ => {
                    if delta_points > 0 {
                        return Err(format!(
                            "计次账本第 #{id} 条存在未授权正向入账类型（{entry_type}），疑似篡改"
                        ));
                    }
                }
            }

            prev_hash = expected.clone();
            max_ledger_id = id;
            ledger_hash_by_id.insert(id, expected);
        }
    }

    Ok(LedgerProvenanceSummary {
        voucher_count,
        max_ledger_id,
        last_entry_hash: prev_hash,
        max_ledger_ts,
        ledger_hash_by_id,
    })
}

#[derive(Debug, Clone)]
pub struct VerifiedMeterGuard {
    pub voucher_count: i64,
    pub max_ledger_id: i64,
    pub last_entry_hash: String,
    pub last_ts: Option<String>,
}

#[derive(Debug)]
pub enum MeterWriteError {
    Rejected(&'static str, String),
    Storage(rusqlite::Error),
}

impl From<rusqlite::Error> for MeterWriteError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error)
    }
}

impl From<(&'static str, String)> for MeterWriteError {
    fn from((code, reason): (&'static str, String)) -> Self {
        Self::Rejected(code, reason)
    }
}

fn monotonic_max_ts(prev: Option<&str>, candidate: &str) -> String {
    if let Some(p) = prev {
        if let (Ok(p_dt), Ok(c_dt)) = (DateTime::parse_from_rfc3339(p), DateTime::parse_from_rfc3339(candidate)) {
            if c_dt.timestamp_millis() <= p_dt.timestamp_millis() {
                return p.to_string();
            }
        }
    }
    candidate.to_string()
}

pub(crate) fn read_config_in_conn(conn: &Connection) -> rusqlite::Result<ServerConfigRow> {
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
}

fn evaluate_license_in_conn(db: &ArenaDb, conn: &Connection, now: DateTime<Utc>) -> crate::crypto::LicenseEvaluation {
    let lic = db.get_current_license_in_conn(conn);
    crate::crypto::evaluate_license_status(lic.as_ref().and_then(|v| v.get("payload")), now)
}

fn persist_meter_security_lock_in_tx(tx: &Connection, reason: &str) {
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let _ = tx.execute(
        "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ?1 WHERE id = 1",
        params![reason],
    );
    let _ = tx.execute(
        "INSERT INTO audit_logs (actor, role, action, detail, created_at) VALUES ('system', 'admin', 'meter_security_alert_E408', ?1, ?2)",
        params![reason, &now],
    );
}

impl ArenaDb {
    pub(crate) fn verify_meter_guard_file(
        &self,
        master_key_hex: &str,
        expected_serial: &str,
    ) -> Result<Option<VerifiedMeterGuard>, String> {
        let raw = match fs::read_to_string(&self.meter_guard_path) {
            Ok(s) => s,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
            Err(err) => {
                return Err(format!("计次守护文件无法读取（{err}），疑似权限异常或被篡改"));
            }
        };
        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|_| "计次守护文件格式损坏，疑似被篡改".to_string())?;
        let Some(state) = parsed.get("state").filter(|v| v.is_object()) else {
            return Err("计次守护文件缺少状态主体，疑似被篡改".to_string());
        };
        let sig = parsed
            .get("sig")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let expected = sign_meter_guard_state(state, master_key_hex);
        let sig_ok = !sig.is_empty()
            && sig.len() == expected.len()
            && bool::from(sig.as_bytes().ct_eq(expected.as_bytes()));
        if !sig_ok {
            return Err("计次守护文件签名校验失败，疑似被篡改或密钥不匹配".to_string());
        }
        if state.get("server_serial").and_then(|v| v.as_str()) != Some(expected_serial) {
            return Err("计次守护文件设备序列号与本机不符，疑似跨机替换".to_string());
        }
        Ok(Some(VerifiedMeterGuard {
            voucher_count: state.get("voucher_count").and_then(|v| v.as_i64()).unwrap_or(0),
            max_ledger_id: state.get("max_ledger_id").and_then(|v| v.as_i64()).unwrap_or(0),
            last_entry_hash: state
                .get("last_entry_hash")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            last_ts: state
                .get("last_ts")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
        }))
    }

    pub(crate) fn write_meter_guard_file_locked(&self, conn: &Connection, cfg: &ServerConfigRow) {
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

    /// Verifies monotonic clock (including `MAX(meter_ledger.created_at)`), ledger HMAC chain,
    /// and fail-closed `.meter_guard.json` integrity INSIDE an open `BEGIN IMMEDIATE` transaction.
    /// On tamper/clock-rewind detection, writes `meter_security_locked = 1` + audit log into `tx`
    /// so the caller can commit the security lock before returning `E408`.
    fn check_and_touch_monotonic_clock_in_tx(
        &self,
        tx: &Connection,
        now: DateTime<Utc>,
    ) -> Result<(ServerConfigRow, bool), (&'static str, String)> {
        let cfg = read_config_in_conn(tx)
            .map_err(|e| ("E408", format!("读取服务器安全配置失败：{e}")))?;
        if cfg.meter_security_locked {
            return Err((
                "E408",
                cfg.meter_security_reason
                    .unwrap_or_else(|| "计次账本或时钟校验异常已锁定".to_string()),
            ));
        }

        let now_ms = now.timestamp_millis();
        let now_str = now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        if let Some(ref prev_s) = cfg.last_monotonic_ts {
            if let Ok(prev_dt) = DateTime::parse_from_rfc3339(prev_s) {
                if now_ms + 10 * 60 * 1000 < prev_dt.timestamp_millis() {
                    let reason = format!(
                        "检测到系统时钟回拨（当前 {now_str} 早于高水位 {prev_s}）"
                    );
                    persist_meter_security_lock_in_tx(tx, &reason);
                    return Err(("E408", reason));
                }
            }
        }

        let trusted_keys = self.trusted_public_keys_in_conn(tx);
        let summary = match verify_meter_ledger_and_vouchers(
            tx,
            &cfg.master_key_hex,
            &cfg.server_serial,
            &trusted_keys,
            self.production_mode,
            None,
            false,
        ) {
            Ok(s) => s,
            Err(reason) => {
                persist_meter_security_lock_in_tx(tx, &reason);
                return Err(("E408", reason));
            }
        };
        let current_last_hash = summary.last_entry_hash;
        let max_ledger_id = summary.max_ledger_id;
        let max_ledger_ts = summary.max_ledger_ts;
        let v_count = summary.voucher_count;

        if let Some(ref ledger_ts) = max_ledger_ts {
            if let Ok(l_dt) = DateTime::parse_from_rfc3339(ledger_ts) {
                if now_ms + 10 * 60 * 1000 < l_dt.timestamp_millis() {
                    let reason = format!(
                        "检测到系统时钟回拨（当前 {now_str} 早于账本最新记录 {ledger_ts}）"
                    );
                    persist_meter_security_lock_in_tx(tx, &reason);
                    return Err(("E408", reason));
                }
            }
        }

        let guard_opt = match self.verify_meter_guard_file(&cfg.master_key_hex, &cfg.server_serial) {
            Ok(v) => v,
            Err(reason) => {
                persist_meter_security_lock_in_tx(tx, &reason);
                return Err(("E408", reason));
            }
        };

        let mut guard_high_ts: Option<String> = None;
        if let Some(guard) = guard_opt {
            if let Some(ref g_ts) = guard.last_ts {
                guard_high_ts = Some(g_ts.clone());
                if let Ok(g_dt) = DateTime::parse_from_rfc3339(g_ts) {
                    if now_ms + 10 * 60 * 1000 < g_dt.timestamp_millis() {
                        let reason = format!(
                            "检测到系统时钟回拨（当前 {now_str} 早于守护文件高水位 {g_ts}）"
                        );
                        persist_meter_security_lock_in_tx(tx, &reason);
                        return Err(("E408", reason));
                    }
                }
            }
            let mut rollback_reason: Option<String> = None;
            if v_count < guard.voucher_count || max_ledger_id < guard.max_ledger_id {
                rollback_reason = Some(format!(
                    "检测到计次账本或已核销点卡发生回滚（当前 {v_count}/{max_ledger_id} < 历史水位 {}/{}）",
                    guard.voucher_count, guard.max_ledger_id
                ));
            } else if guard.max_ledger_id > 0 && !guard.last_entry_hash.is_empty() {
                let hash_ok = if max_ledger_id == guard.max_ledger_id {
                    ct_hash_eq(&current_last_hash, &guard.last_entry_hash)
                } else {
                    summary
                        .ledger_hash_by_id
                        .get(&guard.max_ledger_id)
                        .is_some_and(|h| ct_hash_eq(h, &guard.last_entry_hash))
                };
                if !hash_ok {
                    rollback_reason = Some(format!(
                        "检测到计次账本在历史锚点 #{} 的哈希与守护水位不符，疑似数据库被替换或分叉",
                        guard.max_ledger_id
                    ));
                }
            }
            if let Some(reason) = rollback_reason {
                persist_meter_security_lock_in_tx(tx, &reason);
                return Err(("E408", reason));
            }
        }

        let mut next_mono = monotonic_max_ts(cfg.last_monotonic_ts.as_deref(), &now_str);
        if let Some(ref l_ts) = max_ledger_ts {
            next_mono = monotonic_max_ts(Some(&next_mono), l_ts);
        }
        if let Some(ref g_ts) = guard_high_ts {
            next_mono = monotonic_max_ts(Some(&next_mono), g_ts);
        }
        let mut cfg_updated = cfg.clone();
        cfg_updated.last_monotonic_ts = Some(next_mono.clone());
        let _ = tx.execute(
            "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
            params![&next_mono],
        );
        let eval_lic = evaluate_license_in_conn(self, tx, now);
        let should_write_guard = v_count > 0
            || max_ledger_id > 0
            || eval_lic.meter_enabled
            || matches!(eval_lic.license_type.as_str(), "subscription" | "demo");
        Ok((cfg_updated, should_write_guard))
    }

    pub(crate) fn check_and_touch_monotonic_clock_in_conn(
        &self,
        conn: &Connection,
        now: DateTime<Utc>,
    ) -> Result<(), (&'static str, String)> {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)
            .map_err(|e| ("E408", format!("无法开启计量安全事务：{e}")))?;
        match self.check_and_touch_monotonic_clock_in_tx(&tx, now) {
            Ok((cfg_updated, should_write_guard)) => {
                let _ = tx.commit();
                if should_write_guard {
                    self.write_meter_guard_file_locked(conn, &cfg_updated);
                }
                Ok(())
            }
            Err(err) => {
                // Commit the persisted meter_security_locked = 1 and audit_logs entry
                let _ = tx.commit();
                Err(err)
            }
        }
    }

    pub fn check_and_touch_monotonic_clock(&self, now: DateTime<Utc>) -> Result<(), (&'static str, String)> {
        let conn = self.conn.lock().unwrap();
        self.check_and_touch_monotonic_clock_in_conn(&conn, now)
    }

    pub async fn check_and_touch_monotonic_clock_async(
        self: &Arc<Self>,
        now: DateTime<Utc>,
    ) -> Result<(), (&'static str, String)> {
        let db = Arc::clone(self);
        tokio::task::spawn_blocking(move || db.check_and_touch_monotonic_clock(now))
            .await
            .unwrap_or_else(|e| Err(("E408", format!("计量安全校验任务异常：{e}"))))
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
    ) -> rusqlite::Result<i64> {
        let (prev_balance, prev_hash): (i64, String) = conn
            .query_row(
                "SELECT balance_after, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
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
        conn.execute(
            r#"INSERT INTO meter_ledger (
                entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no,
                student_key, voucher_id, detail, prev_hash, entry_hash, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"#,
            params![
                entry_type, delta_points, balance_after, billing_mode, class_id, session_id,
                seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at,
            ],
        )?;
        let next_mono = monotonic_max_ts(cfg.last_monotonic_ts.as_deref(), created_at);
        conn.execute(
            "UPDATE server_config SET last_monotonic_ts = ?1 WHERE id = 1",
            params![&next_mono],
        )?;
        Ok(balance_after)
    }

    fn checkpoint_meter_write(&self, conn: &Connection, cfg: &ServerConfigRow, created_at: &str) {
        let mut updated = cfg.clone();
        updated.last_monotonic_ts = Some(monotonic_max_ts(cfg.last_monotonic_ts.as_deref(), created_at));
        self.write_meter_guard_file_locked(conn, &updated);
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

    /// P2-3: Unbounded ledger export for full financial reconciliation statements.
    pub fn get_all_meter_ledger_entries(&self) -> Vec<Value> {
        let conn = self.conn.lock().unwrap();
        conn.prepare("SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, created_at FROM meter_ledger ORDER BY id DESC")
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
            .unwrap_or_default()
    }

    /// P2-9: Fetch local deduction rows strictly after `after_id` for idempotent HQ reconciliation.
    pub fn get_unsynced_meter_deductions(&self, after_id: i64, limit: i64) -> Vec<(i64, i64, String, String)> {
        let conn = self.conn.lock().unwrap();
        conn.prepare(
            "SELECT id, -delta_points, COALESCE(billing_mode, 'study_tour'), detail FROM meter_ledger WHERE id > ?1 AND delta_points < 0 ORDER BY id ASC LIMIT ?2",
        )
        .and_then(|mut s| {
            s.query_map(params![after_id, limit], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default()
    }

    pub fn import_verified_voucher(&self, voucher: &Value, actor: &str) -> Result<(i64, i64, String), MeterWriteError> {
        let vid = voucher.pointer("/payload/voucher_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let points = voucher.pointer("/payload/points").and_then(|v| v.as_i64()).unwrap_or(0);
        let tier_label = voucher.pointer("/payload/tier_label").and_then(|v| v.as_str()).unwrap_or("");
        let v_hash = hash_voucher_id(&vid);
        let now_dt = Utc::now();
        let now = now_dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
        let (cfg, _) = match self.check_and_touch_monotonic_clock_in_tx(&tx, now_dt) {
            Ok(v) => v,
            Err(err) => {
                let _ = tx.commit();
                return Err(err.into());
            }
        };
        let dup = tx.query_row("SELECT voucher_id FROM meter_vouchers WHERE voucher_hash = ?1", params![&v_hash], |r| r.get::<_, String>(0))
            .optional()?.is_some();
        if dup {
            drop(tx);
            drop(conn);
            self.log_audit(actor, "admin", "voucher_replay_blocked", &format!("拦截重复导入点卡：{vid}"));
            return Err(MeterWriteError::Rejected("E407", format!("点卡 {vid} 已核销使用过，禁止重复充值")));
        }

        let signed_json = serde_json::to_string(voucher)
            .map_err(|e| MeterWriteError::Rejected("E407", format!("序列化点卡数据失败：{e}")))?;

        tx.execute(
            "INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor, signed_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![&v_hash, &vid, points, tier_label, &now, actor, &signed_json],
        )?;
        let balance = self.append_meter_ledger_locked(
            &tx, &cfg, "recharge", points, None, None, None, None, None, Some(&vid),
            &format!("导入离线点卡充值包 {vid}（+{points} 点 · {tier_label}）"), &now,
        )?;
        tx.commit()?;
        self.checkpoint_meter_write(&conn, &cfg, &now);
        drop(conn);
        self.log_audit(actor, "admin", "import_voucher", &format!("成功导入点卡 {vid}，充值 {points} 点，当前余额 {balance} 点"));
        Ok((balance, points, vid))
    }

    pub fn deduct_study_tour_seat(&self, session_id: &str, class_id: &str, seat_no: i64, student_key: &str) -> Result<(bool, i64), MeterWriteError> {
        let now_dt = Utc::now();
        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
        let (cfg, _) = match self.check_and_touch_monotonic_clock_in_tx(&tx, now_dt) {
            Ok(v) => v,
            Err(err) => {
                let _ = tx.commit();
                return Err(err.into());
            }
        };
        let net: i64 = tx.query_row(
            "SELECT COALESCE(SUM(delta_points), 0) FROM meter_ledger WHERE session_id = ?1 AND seat_no = ?2 AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')",
            params![session_id, seat_no],
            |r| r.get(0),
        )?;
        let cur_bal: i64 = tx
            .query_row("SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .optional()?
            .unwrap_or(0);
        if net < 0 {
            let _ = tx.commit();
            return Ok((false, cur_bal));
        }
        if cur_bal < 1 {
            return Err(MeterWriteError::Rejected("E406", "离线点数余额不足（0 点），请导入新点卡充值包".to_string()));
        }
        let now = now_dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let safe_student_key = pseudonymize_student_key(student_key, &cfg.master_key_hex);
        let next = self.append_meter_ledger_locked(
            &tx,
            &cfg,
            "study_tour_deduct",
            -1,
            Some("study_tour"),
            Some(class_id),
            Some(session_id),
            Some(seat_no),
            Some(&safe_student_key),
            None,
            &format!("研学体验模式核销：{seat_no:02} 号座入座体验（-1 点）"),
            &now,
        )?;
        tx.commit()?;
        self.checkpoint_meter_write(&conn, &cfg, &now);
        Ok((true, next))
    }

    pub fn refund_study_tour_grace_seat(&self, session_id: &str, class_id: &str, seat_no: i64) -> bool {
        let now_dt = Utc::now();
        let conn = self.conn.lock().unwrap();
        let Ok(tx) = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate) else {
            return false;
        };
        let (cfg, _) = match self.check_and_touch_monotonic_clock_in_tx(&tx, now_dt) {
            Ok(v) => v,
            Err(_) => {
                let _ = tx.commit();
                return false;
            }
        };
        let ses_row: Option<(String, String)> = tx
            .query_row(
                "SELECT started_at, status FROM sessions WHERE session_id = ?1",
                params![session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten();
        let Some((sa, ses_status)) = ses_row else { return false };
        if ses_status != "active" {
            return false;
        }
        let Ok(ses_dt) = DateTime::parse_from_rfc3339(&sa) else { return false };
        let ses_elapsed_ms = now_dt.timestamp_millis() - ses_dt.timestamp_millis();
        if ses_elapsed_ms < 0 {
            return false;
        }
        // P1-5: Do NOT refund if the seat has already submitted work in this session.
        let has_submitted: bool = tx
            .query_row(
                "SELECT 1 FROM works WHERE session_id = ?1 AND seat_no = ?2 AND status = 'submitted' LIMIT 1",
                params![session_id, seat_no],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .ok()
            .flatten()
            .is_some();
        if has_submitted {
            return false;
        }
        let Ok(net) = tx.query_row(
            "SELECT COALESCE(SUM(delta_points), 0) FROM meter_ledger WHERE session_id = ?1 AND seat_no = ?2 AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')",
            params![session_id, seat_no],
            |r| r.get::<_, i64>(0),
        ) else {
            return false;
        };
        if net >= 0 {
            return false;
        }
        // P1-5: Measure the 10-minute grace window from this seat's latest deduction timestamp.
        let latest_deduct_ts: Option<String> = tx
            .query_row(
                "SELECT created_at FROM meter_ledger WHERE session_id = ?1 AND seat_no = ?2 AND entry_type = 'study_tour_deduct' ORDER BY id DESC LIMIT 1",
                params![session_id, seat_no],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let Some(deduct_ts) = latest_deduct_ts else { return false };
        let Ok(deduct_dt) = DateTime::parse_from_rfc3339(&deduct_ts) else { return false };
        let deduct_elapsed_ms = now_dt.timestamp_millis() - deduct_dt.timestamp_millis();
        if !(0..=600_000).contains(&deduct_elapsed_ms) {
            return false;
        }
        let now = now_dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let result = self.append_meter_ledger_locked(
            &tx,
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
        if result.is_err() || tx.commit().is_err() {
            return false;
        }
        self.checkpoint_meter_write(&conn, &cfg, &now);
        true
    }

    pub fn record_afterschool_lessons(&self, class_id: &str, session_id: &str, student_keys: &[String], seat_no: Option<i64>) -> Result<Value, MeterWriteError> {
        let now_dt = Utc::now();
        let now = now_dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
        let (cfg, _) = match self.check_and_touch_monotonic_clock_in_tx(&tx, now_dt) {
            Ok(v) => v,
            Err(err) => {
                let _ = tx.commit();
                return Err(err.into());
            }
        };
        let mut total_deducted = 0;
        let mut balance: i64 = tx
            .query_row("SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .optional()?.unwrap_or(0);
        let mut results = Vec::new();
        let mut seen = HashSet::new();
        for student_key in student_keys.iter().filter(|key| seen.insert(key.as_str())) {
            tx.execute(
                "INSERT OR IGNORE INTO afterschool_attendance (class_id, student_no, session_id, credited, created_at) VALUES (?1, ?2, ?3, 0, ?4)",
                params![class_id, student_key, session_id, &now],
            )?;
            let pending: i64 = tx.query_row(
                "SELECT COUNT(*) FROM afterschool_attendance WHERE class_id = ?1 AND student_no = ?2 AND credited = 0",
                params![class_id, student_key],
                |r| r.get(0),
            )?;
            let blocks = pending / 4;
            if balance < blocks {
                return Err(MeterWriteError::Rejected("E406", format!("430 课后社团扣点余额不足（需 {} 点，当前 {} 点）", total_deducted + blocks, balance + total_deducted)));
            }
            if blocks > 0 {
                tx.execute(
                    "UPDATE afterschool_attendance SET credited = 1 WHERE id IN (
                         SELECT id FROM afterschool_attendance
                         WHERE class_id = ?1 AND student_no = ?2 AND credited = 0 ORDER BY id ASC LIMIT ?3
                     )",
                    params![class_id, student_key, blocks * 4],
                )?;
                let safe_student_key = pseudonymize_student_key(student_key, &cfg.master_key_hex);
                balance = self.append_meter_ledger_locked(
                    &tx, &cfg, "afterschool_430_deduct", -blocks, Some("afterschool_430"),
                    Some(class_id), Some(session_id), seat_no, Some(&safe_student_key), None,
                    &format!("公办 430 课后社团核销：学员 {safe_student_key} 累计满 {} 节有效课时（-{blocks} 点）", blocks * 4),
                    &now,
                )?;
                total_deducted += blocks;
            }
            results.push(json!({ "student_no": student_key, "uncredited_lessons": pending % 4, "deducted_points": blocks }));
        }
        tx.commit()?;
        if total_deducted > 0 {
            self.checkpoint_meter_write(&conn, &cfg, &now);
        }
        Ok(json!({ "ok": true, "session_id": session_id, "total_deducted": total_deducted, "balance": balance, "results": results }))
    }
}

