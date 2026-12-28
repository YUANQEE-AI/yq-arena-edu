use crate::catalog::{get_scene_family_name, get_unit_bundle};
use crate::db::{ArenaDb, FocusState, GuardState, OnlineSeatInfo};
use chrono::{DateTime, Utc};
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

type DashboardSessionRow = (String, String, i64, i64, i64, String, i64, String, i64, String, String, String, String);
type SeatRegTuple = (Option<String>, Option<String>, Option<String>, Option<String>);
type MetricsRunRow = (String, i64, String, String, String, Option<f64>, Option<f64>);

pub(crate) fn read_session_plan(conn: &Connection, session_id: &str) -> rusqlite::Result<(String, String, String)> {
    conn.query_row(
        "SELECT s.plan_id, COALESCE(s.plan_title_snapshot, p.title), COALESCE(s.plan_units_snapshot_json, p.units_json)
         FROM sessions s LEFT JOIN lesson_plans p ON p.plan_id = s.plan_id WHERE s.session_id = ?1",
        params![session_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
}

impl ArenaDb {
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
            "SELECT work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, saved_at, status, auto_submitted, synced_after_end, revision_note FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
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
                    "synced_after_end": r.get::<_, bool>(11)?,
                    "revision_note": r.get::<_, Option<String>>(12)?,
                }))
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn get_seat_quiz(&self, session_id: &str, seat_no: i64, unit_id: &str) -> Option<Value> {
        self.with_conn(|c| Self::read_quiz(c, session_id, seat_no, unit_id)).ok().flatten()
    }

    fn read_quiz(conn: &Connection, session_id: &str, seat_no: i64, unit_id: &str) -> rusqlite::Result<Option<Value>> {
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
    }

    pub fn upsert_seat_quiz(
        &self,
        session_id: &str,
        seat_no: i64,
        unit_id: &str,
        mut answers: Value,
        quiz: &[Value],
        badge: Option<&str>,
    ) -> rusqlite::Result<Option<Value>> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let authors: Option<String> = tx.query_row(
            "SELECT w.student_nos_json FROM works w JOIN sessions s ON s.session_id = w.session_id
             WHERE w.session_id = ?1 AND w.seat_no = ?2 AND w.unit_id = ?3
               AND w.status = 'submitted' AND s.status = 'active'",
            params![session_id, seat_no, unit_id], |row| row.get(0),
        ).optional()?;
        let Some(authors) = authors else { return Ok(None) };
        if let Some(previous) = Self::read_quiz(&tx, session_id, seat_no, unit_id)? {
            if previous["passed"] == true {
                return Ok(Some(previous));
            }
            for (i, q) in quiz.iter().enumerate() {
                let key = i.to_string();
                if previous["answers"][&key] == q["answer_index"] {
                    answers[key] = q["answer_index"].clone();
                }
            }
        }
        let correct_count = quiz.iter().enumerate()
            .filter(|(i, q)| answers[i.to_string()] == q["answer_index"]).count();
        let passed = !quiz.is_empty() && correct_count == quiz.len();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let mut rnd = [0u8; 2];
        rand::thread_rng().fill_bytes(&mut rnd);
        let quiz_id = format!("qz_{}_{}_{}", Utc::now().timestamp_millis(), seat_no, hex::encode(rnd));
        tx.execute(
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
                quiz_id, session_id, seat_no, authors, unit_id, answers.to_string(),
                correct_count, quiz.len(), passed, badge.filter(|_| passed), now,
            ],
        )?;
        let saved = Self::read_quiz(&tx, session_id, seat_no, unit_id)?;
        tx.commit()?;
        Ok(saved)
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
        let conn = self.conn.lock().unwrap();

        let ses: Option<DashboardSessionRow> = conn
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

        let mut name_map: HashMap<String, String> = HashMap::new();
        if !is_batch && display_mode != "student_no" {
            if let Ok(mut stmt) = conn.prepare("SELECT student_no, name_enc FROM students WHERE class_id = ?1") {
                if let Ok(rows) = stmt.query_map(params![&class_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                    for (sno, name_enc) in rows.flatten() {
                        let dec = crate::crypto::decrypt_string(&name_enc, &cfg.master_key_hex)
                            .unwrap_or_else(|_| "[密钥不匹配]".to_string());
                        name_map.insert(sno, dec);
                    }
                }
            }
        }

        let (_, _, units_json) = read_session_plan(&conn, session_id).ok()?;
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

        let mut reg_map: HashMap<i64, SeatRegTuple> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT seat_no, mac_address, ip_address, binding_source, client_version FROM seat_registry") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))) {
                for (sno, mac, ip, src, cv) in rows.flatten() {
                    reg_map.insert(sno, (mac, ip, src, cv));
                }
            }
        }

        let mut work_status_map: HashMap<i64, (String, String)> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT seat_no, status, saved_at FROM works WHERE session_id = ?1 AND unit_id = ?2") {
            if let Ok(rows) = stmt.query_map(params![session_id, &active_unit_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))) {
                for (sno, st, saved_at) in rows.flatten() {
                    work_status_map.insert(sno, (st, saved_at));
                }
            }
        }

        type RunSummary = (String, f64, String, f64);
        let mut runs_by_seat: HashMap<i64, Vec<RunSummary>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT run_id, seat_no, duration_s, outcome, auto_score FROM run_records WHERE session_id = ?1 AND unit_id = ?2 ORDER BY started_at ASC") {
            if let Ok(rows) = stmt.query_map(params![session_id, &active_unit_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, f64>(2)?, r.get::<_, String>(3)?, r.get::<_, f64>(4)?))) {
                for (rid, sno, dur, out, score) in rows.flatten() {
                    runs_by_seat.entry(sno).or_default().push((rid, dur, out, score));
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
            let w_status = work_status_map.get(&s).map(|x| x.0.as_str());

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
                .map(|v| v.iter().filter(|(_, _, o, _)| o == "completed").map(|(_, d, _, _)| *d).collect())
                .unwrap_or_default();
            let best_dur = completed_durs
                .iter()
                .copied()
                .reduce(f64::min);
            let best_score = s_runs.and_then(|runs| runs.iter()
                .filter(|(_, _, outcome, _)| completed_durs.is_empty() || outcome == "completed")
                .map(|(_, _, _, score)| *score).reduce(f64::max));
            let last_run = s_runs.and_then(|v| v.last());
            let best_outcome = if !completed_durs.is_empty() {
                Some("completed".to_string())
            } else {
                last_run.map(|(_, _, o, _)| o.clone())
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
                "work_saved_at": work_status_map.get(&s).map(|x| &x.1),
                "run_count": run_count,
                "best_duration_s": best_dur,
                "best_outcome": best_outcome,
                "best_auto_score": best_score,
                "last_run_id": last_run.map(|(rid, _, _, _)| rid.clone()),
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

        // Course records retain their original authors even after a later seating change.
        let mut stmt = conn.prepare(
            "SELECT run_id, seat_no, unit_id, params_json, started_at, duration_s, outcome, auto_score, session_id
             FROM run_records WHERE EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?1)
             ORDER BY started_at DESC, rowid DESC",
        ).ok()?;
        let my_runs = stmt.query_map(params![student_no], |r| {
            let raw: String = r.get(3)?;
            Ok(json!({
                "run_id": r.get::<_, String>(0)?, "seat_no": r.get::<_, i64>(1)?, "unit_id": r.get::<_, String>(2)?,
                "params": serde_json::from_str::<Value>(&raw).unwrap_or(json!({})),
                "started_at": r.get::<_, String>(4)?, "duration_s": r.get::<_, f64>(5)?,
                "outcome": r.get::<_, String>(6)?, "auto_score": r.get::<_, f64>(7)?, "session_id": r.get::<_, String>(8)?,
            }))
        }).ok()?.collect::<rusqlite::Result<Vec<_>>>().ok()?;

        let mut stmt = conn.prepare(
            "SELECT help_id, seat_no, created_at, status, unit_id, session_id FROM help_records
             WHERE EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?1)",
        ).ok()?;
        let my_helps = stmt.query_map(params![student_no], |r| Ok((
            r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?,
            r.get::<_, String>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, String>(5)?,
        ))).ok()?.collect::<rusqlite::Result<Vec<_>>>().ok()?;

        let mut stmt = conn.prepare(
            "SELECT w.work_id, w.session_id, w.seat_no, w.unit_id, w.saved_at, w.status, w.auto_submitted, w.synced_after_end
             FROM works w JOIN sessions s ON s.session_id = w.session_id
             WHERE EXISTS (SELECT 1 FROM json_each(w.student_nos_json) WHERE value = ?1)
             ORDER BY s.started_at DESC, w.saved_at DESC, w.rowid DESC",
        ).ok()?;
        let works = stmt.query_map(params![student_no], |r| {
            let uid: String = r.get(3)?;
            let work = json!({
                "work_id": r.get::<_, String>(0)?, "session_id": r.get::<_, String>(1)?,
                "seat_no": r.get::<_, i64>(2)?, "unit_id": uid, "saved_at": r.get::<_, String>(4)?,
                "status": r.get::<_, String>(5)?, "auto_submitted": r.get::<_, bool>(6)?, "synced_after_end": r.get::<_, bool>(7)?,
            });
            Ok((uid, work))
        }).ok()?;
        let mut latest_works = HashMap::new();
        let mut work_order = Vec::new();
        for row in works {
            let (uid, work) = row.ok()?;
            latest_works.entry(uid.clone()).or_insert_with(|| {
                work_order.push(uid);
                work
            });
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
        for (_, _, _, _, uid, _) in &my_helps {
            if let Some(u) = uid.as_deref() {
                if !u.is_empty() {
                    *help_by_unit.entry(u.to_string()).or_default() += 1;
                }
            }
        }

        let mut unit_ids = work_order;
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
        for u in help_by_unit.keys() {
            push_uid(u);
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
                "latest_work": latest_works.get(&uid),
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
                    "session_id": r["session_id"],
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
        for (hid, sno, ct, st, uid, sid) in &my_helps {
            let unit_id = uid.as_deref().unwrap_or_default();
            let title = get_unit_bundle(unit_id).and_then(|b| b.pointer("/task/title").and_then(Value::as_str)).unwrap_or("举手求助");
            timeline.push(json!({
                "kind": "help",
                "id": hid,
                "session_id": sid,
                "unit_id": unit_id,
                "unit_title": title,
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
        let runs: Vec<MetricsRunRow> = conn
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
        let removed_att = tx
            .execute("DELETE FROM afterschool_attendance WHERE student_no = ?1", params![student_no])
            .unwrap_or(0) as i64;
        let _ = tx.execute("DELETE FROM students WHERE student_no = ?1", params![student_no]);
        let any = touched
            || removed_runs > 0
            || removed_works > 0
            || removed_evals > 0
            || removed_helps > 0
            || removed_quizzes > 0
            || removed_snaps > 0
            || removed_att > 0;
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

}
