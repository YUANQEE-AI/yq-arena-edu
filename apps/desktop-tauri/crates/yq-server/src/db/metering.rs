use crate::crypto::{compute_meter_ledger_hash, hash_voucher_id, sign_meter_guard_state};
use crate::db::{ArenaDb, ServerConfigRow};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;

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

impl ArenaDb {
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

        let (v_count, max_id, current_last_hash, tamper_err): (i64, i64, String, Option<String>) = {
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
            (vc, max_ledger_id, prev_hash, err_msg)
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

        let mut guard_high_ts: Option<String> = None;
        if let Ok(raw) = fs::read_to_string(&self.meter_guard_path) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                let state = &parsed["state"];
                let sig = parsed["sig"].as_str().unwrap_or("");
                let expected = sign_meter_guard_state(state, &cfg.master_key_hex);
                if sig == expected && state["server_serial"].as_str() == Some(&cfg.server_serial) {
                    let g_vc = state["voucher_count"].as_i64().unwrap_or(0);
                    let g_mid = state["max_ledger_id"].as_i64().unwrap_or(0);
                    let g_hash = state["last_entry_hash"].as_str().unwrap_or("");
                    if let Some(g_ts) = state["last_ts"].as_str() {
                        guard_high_ts = Some(g_ts.to_string());
                        if let Ok(g_dt) = DateTime::parse_from_rfc3339(g_ts) {
                            if now_ms + 10 * 60 * 1000 < g_dt.timestamp_millis() {
                                let reason = format!(
                                    "检测到系统时钟回拨（当前 {} 早于守护文件高水位 {g_ts}）",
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
                    let mut rollback_reason: Option<String> = None;
                    if v_count < g_vc || max_id < g_mid {
                        rollback_reason = Some(format!(
                            "检测到计次账本或已核销点卡发生回滚（当前 {v_count}/{max_id} < 历史水位 {g_vc}/{g_mid}）"
                        ));
                    } else if g_mid > 0 && !g_hash.is_empty() {
                        let hash_ok = if max_id == g_mid {
                            current_last_hash == g_hash
                        } else {
                            let conn = self.conn.lock().unwrap();
                            conn.query_row(
                                "SELECT entry_hash FROM meter_ledger WHERE id = ?1",
                                params![g_mid],
                                |r| r.get::<_, String>(0),
                            )
                            .optional()
                            .ok()
                            .flatten()
                            .is_some_and(|h| h == g_hash)
                        };
                        if !hash_ok {
                            rollback_reason = Some(format!(
                                "检测到计次账本在历史锚点 #{g_mid} 的哈希与守护水位不符，疑似数据库被替换或分叉"
                            ));
                        }
                    }
                    if let Some(reason) = rollback_reason {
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

        let now_str = now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let mut next_mono = monotonic_max_ts(cfg.last_monotonic_ts.as_deref(), &now_str);
        if let Some(ref g_ts) = guard_high_ts {
            next_mono = monotonic_max_ts(Some(&next_mono), g_ts);
        }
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

    pub fn import_verified_voucher(&self, voucher: &Value, actor: &str) -> Result<(i64, i64, String), MeterWriteError> {
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let vid = voucher.pointer("/payload/voucher_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let points = voucher.pointer("/payload/points").and_then(|v| v.as_i64()).unwrap_or(0);
        let tier_label = voucher.pointer("/payload/tier_label").and_then(|v| v.as_str()).unwrap_or("");
        let v_hash = hash_voucher_id(&vid);
        let cfg = self.get_config();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
        let dup = tx.query_row("SELECT voucher_id FROM meter_vouchers WHERE voucher_hash = ?1", params![&v_hash], |r| r.get::<_, String>(0))
            .optional()?.is_some();
        if dup {
            drop(tx);
            drop(conn);
            self.log_audit(actor, "admin", "voucher_replay_blocked", &format!("拦截重复导入点卡：{vid}"));
            return Err(MeterWriteError::Rejected("E407", format!("点卡 {vid} 已核销使用过，禁止重复充值")));
        }

        tx.execute(
            "INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![&v_hash, &vid, points, tier_label, &now, actor],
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
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let cfg = self.get_config();
        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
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
            return Ok((false, cur_bal));
        }
        if cur_bal < 1 {
            return Err(MeterWriteError::Rejected("E406", "离线点数余额不足（0 点），请导入新点卡充值包".to_string()));
        }
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let next = self.append_meter_ledger_locked(
            &tx,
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
        )?;
        tx.commit()?;
        self.checkpoint_meter_write(&conn, &cfg, &now);
        Ok((true, next))
    }

    pub fn refund_study_tour_grace_seat(&self, session_id: &str, class_id: &str, seat_no: i64) -> bool {
        let now_dt = Utc::now();
        if self.check_and_touch_monotonic_clock(now_dt).is_err() {
            return false;
        }
        let cfg = self.get_config();
        let conn = self.conn.lock().unwrap();
        let Ok(tx) = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate) else {
            return false;
        };
        let started_at: Option<String> = tx
            .query_row("SELECT started_at FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten();
        let Some(sa) = started_at else { return false };
        let Ok(dt) = DateTime::parse_from_rfc3339(&sa) else { return false };
        let elapsed_ms = now_dt.timestamp_millis() - dt.timestamp_millis();
        if !(0..=600_000).contains(&elapsed_ms) {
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
        self.check_and_touch_monotonic_clock(Utc::now())?;
        let cfg = self.get_config();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let conn = self.conn.lock().unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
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
                balance = self.append_meter_ledger_locked(
                    &tx, &cfg, "afterschool_430_deduct", -blocks, Some("afterschool_430"),
                    Some(class_id), Some(session_id), seat_no, Some(student_key), None,
                    &format!("公办 430 课后社团核销：学员 {student_key} 累计满 {} 节有效课时（-{blocks} 点）", blocks * 4),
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

