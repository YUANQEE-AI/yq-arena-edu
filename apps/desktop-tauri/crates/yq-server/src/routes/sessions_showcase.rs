use crate::catalog::{catalog, get_scene_definition, get_unit_bundle};
use crate::crypto::verify_auth_token;
use crate::db::classroom::read_session_plan;
use crate::state::{
    api_error, AppState, ShowcaseHandoffEntry, MAX_SHOWCASE_HANDOFFS, SHOWCASE_HANDOFF_TTL_MS,
};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use rand::{Rng, RngCore};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/sessions/active", get(get_active_session))
        .route("/api/v1/sessions/start", post(start_session))
        .route("/api/v1/sessions/:session_id/control", post(control_session))
        .route("/api/v1/sessions/:session_id/help/:seat_no/resolve", post(resolve_help))
        .route("/api/v1/sessions/:session_id/works/:seat_no/return", post(return_work))
        .route("/api/v1/sessions/:session_id/replay", get(get_replay))
        .route("/api/v1/showcase/live", get(showcase_live))
        .route("/api/v1/showcase/handoff", post(create_showcase_handoff))
        .route("/api/v1/showcase/handoff/exchange", post(exchange_showcase_handoff))
}

fn last_collection(c: &Connection) -> rusqlite::Result<Option<Value>> {
    let last = c.query_row(
        "SELECT s.session_id, s.class_id, c.name, c.is_batch, s.plan_title_snapshot, s.ended_at,
                s.plan_units_snapshot_json, s.active_unit_index
         FROM sessions s JOIN classes c ON c.class_id = s.class_id
         WHERE s.status = 'ended' ORDER BY s.ended_at DESC, s.rowid DESC LIMIT 1",
        [], |r| Ok(json!({
            "session_id": r.get::<_, String>(0)?, "class_id": r.get::<_, String>(1)?,
            "class_name": r.get::<_, String>(2)?, "is_batch": r.get::<_, bool>(3)?,
            "plan_title": r.get::<_, Option<String>>(4)?, "ended_at": r.get::<_, Option<String>>(5)?,
            "raw": r.get::<_, Option<String>>(6)?, "index": r.get::<_, i64>(7)?,
        })),
    ).optional()?;
    let Some(mut last) = last else { return Ok(None); };
    let mut stmt = c.prepare(
        "SELECT w.seat_no, w.unit_id, w.student_nos_json, w.auto_submitted, w.synced_after_end, w.saved_at,
           w.work_id, EXISTS (SELECT 1 FROM run_records r WHERE r.session_id = w.session_id AND r.unit_id = w.unit_id
             AND r.seat_no = w.seat_no AND r.outcome = 'completed')
         FROM works w WHERE w.session_id = ?1 AND w.status = 'submitted' ORDER BY w.unit_id, w.seat_no",
    )?;
    let works = stmt.query_map(params![last["session_id"].as_str()], |r| {
        let uid: String = r.get(1)?;
        let raw: String = r.get(2)?;
        let title = get_unit_bundle(&uid).and_then(|b| b.pointer("/task/title").and_then(Value::as_str)).unwrap_or(&uid);
        Ok(json!({
            "seat_no": r.get::<_, i64>(0)?, "unit_id": uid, "unit_title": title,
            "student_nos": serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default(),
            "auto_submitted": r.get::<_, bool>(3)?, "synced_after_end": r.get::<_, bool>(4)?,
            "saved_at": r.get::<_, String>(5)?, "work_id": r.get::<_, String>(6)?, "completed": r.get::<_, bool>(7)?,
        }))
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let assigned = if last["is_batch"] == true {
        Vec::new()
    } else {
        let mut stmt = c.prepare(
            "SELECT CAST(seat.key AS INTEGER)
           FROM sessions s, json_each(s.temp_seating_json) seat
           WHERE s.session_id = ?1 AND EXISTS (
             SELECT 1 FROM json_each(seat.value) member
             WHERE member.value NOT IN (SELECT value FROM json_each(s.absent_nos_json))
           ) ORDER BY 1",
        )?;
        let seats = stmt.query_map(params![last["session_id"].as_str()], |row| row.get::<_, i64>(0))?;
        seats.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let units: Vec<Value> = serde_json::from_str(last["raw"].as_str().unwrap_or("[]")).unwrap_or_default();
    last["units"] = Value::Array(units.iter().enumerate()
        .filter(|(i, u)| *i <= last["index"].as_u64().unwrap_or_default() as usize || works.iter().any(|w| w["unit_id"] == u["unit_id"]))
        .map(|(_, u)| {
            let uid = u["unit_id"].as_str().unwrap_or_default();
            let title = get_unit_bundle(uid).and_then(|b| b.pointer("/task/title").and_then(Value::as_str)).unwrap_or(uid);
            json!({ "unit_id": uid, "title": title })
        }).collect());
    if let Some(map) = last.as_object_mut() {
        map.remove("raw");
        map.remove("index");
    }
    last["assigned_seats"] = json!(assigned);
    last["works"] = Value::Array(works);
    Ok(Some(last))
}

async fn get_active_session(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let ses: Option<Value> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT session_id, class_id, plan_id, class_code, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json, status, billing_mode, temp_seating_json, absent_nos_json, started_at, ended_at FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| {
                Ok(json!({
                    "session_id": r.get::<_, String>(0)?,
                    "class_id": r.get::<_, String>(1)?,
                    "plan_id": r.get::<_, String>(2)?,
                    "class_code": r.get::<_, String>(3)?,
                    "active_unit_index": r.get::<_, i64>(4)?,
                    "paused": r.get::<_, i64>(5)? != 0,
                    "focus_locked": r.get::<_, i64>(6)? != 0,
                    "locked_seats_json": r.get::<_, String>(7)?,
                    "black_screen": r.get::<_, i64>(8)? != 0,
                    "black_screen_seats_json": r.get::<_, String>(9)?,
                    "input_locked": r.get::<_, i64>(10)? != 0,
                    "input_locked_seats_json": r.get::<_, String>(11)?,
                    "status": r.get::<_, String>(12)?,
                    "billing_mode": r.get::<_, Option<String>>(13)?,
                    "temp_seating_json": r.get::<_, String>(14)?,
                    "absent_nos_json": r.get::<_, String>(15)?,
                    "started_at": r.get::<_, String>(16)?,
                    "ended_at": r.get::<_, Option<String>>(17)?,
                }))
            },
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some(mut s_obj) = ses else {
        return match state.db.with_conn(last_collection) {
            Ok(last) => Json(json!({ "ok": true, "session": null, "last_collection": last })).into_response(),
            Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "收取记录加载失败" }))).into_response(),
        };
    };
    let sid = s_obj["session_id"].as_str().unwrap_or("").to_string();
    let cid = s_obj["class_id"].as_str().unwrap_or("").to_string();
    let uidx = s_obj["active_unit_index"].as_i64().unwrap_or(0);

    let online = state.get_online_seats_map(&sid);
    let (running, focus_map, guard_map, agent_seats) = {
        let t = state.trackers.lock().unwrap();
        (
            t.running_seats_by_session.get(&sid).cloned().unwrap_or_default(),
            t.focus_state_by_session.get(&sid).cloned(),
            t.guard_state_by_session.get(&sid).cloned(),
            t.ws_clients.values().filter(|c| c.role == "agent").filter_map(|c| c.seat_no).collect(),
        )
    };
    let dash = state.db.build_dashboard(&sid, &online, &running, focus_map.as_ref(), guard_map.as_ref(), Some(&agent_seats));
    let cls_info: (String, String, bool, String) = state.db.with_conn(|c| {
        c.query_row("SELECT name, grade, is_batch, display_mode FROM classes WHERE class_id = ?1", params![&cid], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0, r.get(3)?)))
            .unwrap_or_default()
    });
    if let Some((plan, plan_units, _, _, _, task, _)) = state.build_unit_context_for_session(&sid, uidx) {
        let units_summary: Vec<Value> = plan_units
            .iter()
            .map(|u| {
                let uid = u["unit_id"].as_str().unwrap_or("");
                json!({
                    "unit_id": uid,
                    "title": get_unit_bundle(uid).and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str())).unwrap_or(uid),
                    "level": u["level"],
                })
            })
            .collect();
        let locked_seats: Value = serde_json::from_str(s_obj["locked_seats_json"].as_str().unwrap_or("[]")).unwrap_or(json!([]));
        let black_seats: Value = serde_json::from_str(s_obj["black_screen_seats_json"].as_str().unwrap_or("[]")).unwrap_or(json!([]));
        let input_seats: Value = serde_json::from_str(s_obj["input_locked_seats_json"].as_str().unwrap_or("[]")).unwrap_or(json!([]));
        let temp_seating: Value = serde_json::from_str(s_obj["temp_seating_json"].as_str().unwrap_or("{}")).unwrap_or(json!({}));
        let absent_nos: Value = serde_json::from_str(s_obj["absent_nos_json"].as_str().unwrap_or("[]")).unwrap_or(json!([]));
        let m = s_obj.as_object_mut().unwrap();
        m.insert("locked_seats".to_string(), locked_seats);
        m.insert("black_screen_seats".to_string(), black_seats);
        m.insert("input_locked_seats".to_string(), input_seats);
        m.insert("class_name".to_string(), json!(cls_info.0));
        m.insert("grade".to_string(), json!(cls_info.1));
        m.insert("is_batch".to_string(), json!(cls_info.2));
        m.insert("display_mode".to_string(), json!(cls_info.3));
        m.insert("plan_title".to_string(), plan["title"].clone());
        m.insert("units".to_string(), Value::Array(units_summary));
        m.insert("active_unit_id".to_string(), task["unit_id"].clone());
        m.insert("active_unit_title".to_string(), task["title"].clone());
        m.insert("temp_seating".to_string(), temp_seating);
        m.insert("absent_nos".to_string(), absent_nos);
    }
    let (seats, help_queue) = dash.map(|(s, h, _, _)| (s, h)).unwrap_or_default();
    Json(json!({ "ok": true, "session": s_obj, "seats": seats, "help_queue": help_queue })).into_response()
}

async fn start_session(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    if !cfg.setup_completed || state.db.get_current_license().is_none() {
        return api_error(StatusCode::FORBIDDEN, "E109", "staff", &[], None);
    }
    // P1-7: Enforce E410 -> E408 (including perpetual meter_security_locked) -> E405
    let cloud = state.cloud_control.get_state();
    if cloud.locked {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "ok": false,
                "code": "E410",
                "message": cloud.lock_reason.unwrap_or_else(|| "总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实".to_string()),
            })),
        )
            .into_response();
    }
    let eval_lic = state.db.evaluate_current_license();
    if matches!(eval_lic.license_type.as_str(), "subscription" | "demo")
        || eval_lic.meter_enabled
        || cfg.meter_security_locked
    {
        if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
            return api_error(StatusCode::FORBIDDEN, code, "staff", &[], Some(json!({ "detail": reason })));
        }
    }
    if eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "staff", &[], None);
    }
    let class_id = body.get("class_id").and_then(|v| v.as_str()).unwrap_or("");
    let plan_id = body.get("plan_id").and_then(|v| v.as_str()).unwrap_or("");
    let cls: Option<(String, i64, Option<String>)> = state.db.with_conn(|c| {
        c.query_row("SELECT name, archived, billing_mode FROM classes WHERE class_id = ?1", params![class_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .ok()
            .flatten()
    });
    let plan: Option<(String, String)> = state.db.with_conn(|c| {
        c.query_row("SELECT title, units_json FROM lesson_plans WHERE plan_id = ?1", params![plan_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    });
    let (Some((cls_name, archived, cls_bm)), Some((plan_title, units_json))) = (cls, plan) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级或课堂计划不存在" }))).into_response();
    };
    if archived != 0 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级不可开课" }))).into_response();
    }
    let body_bm = body.get("billing_mode").and_then(|v| v.as_str());
    let effective_billing = if eval_lic.meter_enabled {
        let pick = body_bm.or(cls_bm.as_deref()).unwrap_or("study_tour");
        Some(if pick == "afterschool_430" { "afterschool_430" } else { "study_tour" }.to_string())
    } else {
        body_bm.map(|s| s.to_string()).or(cls_bm)
    };
    if eval_lic.meter_enabled && state.db.get_meter_state()["balance"].as_i64().unwrap_or(0) <= 0 {
        return api_error(StatusCode::FORBIDDEN, "E406", "staff", &[], None);
    }

    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let class_code = (1000 + rand::thread_rng().gen_range(0..9000)).to_string();
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    let session_id = format!("ses_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
    let plan_units: Vec<Value> = serde_json::from_str(&units_json).unwrap_or_default();
    let Some(first_uid) = plan_units.first().and_then(|u| u["unit_id"].as_str()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "课堂计划没有可下发的单元" }))).into_response();
    };
    // P2-1: Re-validate unit pack_id & override_scene_id pack authorization before starting session
    let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
    if !demo_active {
        let auth_packs = state.db.get_authorized_pack_ids();
        for u in &plan_units {
            let uid = u.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(bundle) = get_unit_bundle(uid) {
                let pack_id = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
                if !pack_id.is_empty() && !auth_packs.contains(pack_id) {
                    return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
                }
            }
            if let Some(ov_sid) = u.get("override_scene_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                if let Some(sc) = catalog().scenes_by_id.get(ov_sid) {
                    let sp = sc.get("packId").and_then(|v| v.as_str()).unwrap_or("");
                    if !sp.is_empty() && !auth_packs.contains(sp) {
                        return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
                    }
                }
            }
        }
    }
    let result = state.db.with_conn(|c| -> rusqlite::Result<Vec<String>> {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        let old_active = {
            let mut stmt = tx.prepare("SELECT session_id FROM sessions WHERE status = 'active'")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for old_sid in &old_active {
            finish_session(&tx, old_sid, &now)?;
        }
        tx.execute(
            "INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, billing_mode, started_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 0, 'active', ?7, ?8)",
            params![&session_id, class_id, plan_id, &plan_title, &units_json, &class_code, effective_billing.as_deref(), &now],
        )?;
        tx.commit()?;
        Ok(old_active)
    });
    let Ok(old_active) = result else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "开课未保存，请稍后重试" }))).into_response();
    };
    for old_sid in old_active {
        let ev = json!({ "event": "session_ended", "session_id": old_sid, "ts": now });
        state.broadcast_to_students(&old_sid, &ev, None);
        state.broadcast_to_agents(&ev, None);
        state.broadcast_to_showcase_and_teachers(&ev);
        state.clear_session_trackers(&old_sid);
    }

    // Clear stale class_code rate-limit counters when a new session starts
    state.trackers.lock().unwrap().class_code_failures.clear();

    state.db.log_audit(
        &user.username,
        "teacher",
        "start_session",
        &format!("开课：{cls_name} · {plan_title}（班级码 {class_code}{}）", effective_billing.as_deref().map(|b| format!(" · 计次口径 {b}")).unwrap_or_default()),
    );
    // P0-7: Omit class_code from unauthenticated student WS broadcast; keep for authenticated teachers/showcase
    let student_start_payload = json!({
        "event": "session_started",
        "session_id": session_id,
        "unit_id": first_uid,
        "unit_index": 0,
    });
    let staff_start_payload = json!({
        "event": "session_started",
        "session_id": session_id,
        "unit_id": first_uid,
        "unit_index": 0,
        "class_code": class_code,
    });
    state.broadcast_to_students(&session_id, &student_start_payload, None);
    state.broadcast_to_showcase_and_teachers(&staff_start_payload);
    state.broadcast_dashboard(&session_id);
    Json(json!({ "ok": true, "session_id": session_id, "class_code": class_code, "billing_mode": effective_billing })).into_response()
}

fn close_help(conn: &Connection, session_id: &str, now: &str) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE help_records SET status = 'resolved', resolved_at = ?1 WHERE session_id = ?2 AND status = 'open'",
        params![now, session_id],
    )
}

fn finish_session(conn: &Connection, session_id: &str, ended_at: &str) -> rusqlite::Result<()> {
    close_help(conn, session_id, ended_at)?;
    conn.execute(
        "UPDATE works SET status = 'submitted', auto_submitted = 1, revision_note = NULL WHERE session_id = ?1 AND status IN ('editing', 'returned')",
        params![session_id],
    )?;
    conn.execute(
        "UPDATE sessions SET status = 'ended', paused = 0, focus_locked = 0, locked_seats_json = '[]', black_screen = 0, black_screen_seats_json = '[]', input_locked = 0, input_locked_seats_json = '[]',
         temp_seating_json = json_patch(
         (SELECT json_group_object(CAST(m.seat_no AS TEXT), json(m.student_nos_json))
            FROM seat_maps m WHERE m.class_id = sessions.class_id),
         temp_seating_json
       ),
         ended_at = ?1 WHERE session_id = ?2",
        params![ended_at, session_id],
    )?;
    Ok(())
}

fn validate_seat_no(state: &AppState, raw: Option<i64>) -> Result<i64, Response> {
    let cap = state.db.get_seat_capacity().clamp(1, catalog().max_student_seats);
    let sno = raw.unwrap_or(0);
    if sno < 1 || sno > cap {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("请指定有效座位号（1–{cap}）") }))).into_response());
    }
    Ok(sno)
}

async fn control_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    type SessionControlRow = (String, i64, String, String, String, String, String);
    let ses: Option<SessionControlRow> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT status, active_unit_index, locked_seats_json, black_screen_seats_json, input_locked_seats_json, temp_seating_json, absent_nos_json FROM sessions WHERE session_id = ?1",
            params![&session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((status, active_unit_index, locked_j, black_j, input_j, temp_j, absent_j)) = ses else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    if status == "ended" {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "该课堂已结束，不可再执行课堂控制" }))).into_response();
    }
    let action = body.get("action").and_then(|v| v.as_str()).unwrap_or("");
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let confirmed = body.get("confirmed").and_then(|v| v.as_bool()).unwrap_or(false);

    match action {
        "pause" => {
            state.db.with_conn(|c| { let _ = c.execute("UPDATE sessions SET paused = 1 WHERE session_id = ?1", params![&session_id]); });
            state.broadcast_to_students(&session_id, &json!({ "event": "pause_all", "session_id": session_id, "paused": true }), None);
        }
        "resume" => {
            let cloud = state.cloud_control.get_state();
            if cloud.locked {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "ok": false,
                        "code": "E410",
                        "message": cloud.lock_reason.unwrap_or_else(|| "总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实".to_string()),
                    })),
                )
                    .into_response();
            }
            state.db.with_conn(|c| { let _ = c.execute("UPDATE sessions SET paused = 0 WHERE session_id = ?1", params![&session_id]); });
            state.broadcast_to_students(&session_id, &json!({ "event": "pause_all", "session_id": session_id, "paused": false }), None);
        }
        "focus_lock" | "focus_unlock" => {
            let locked = action == "focus_lock";
            state.db.with_conn(|c| { let _ = c.execute("UPDATE sessions SET focus_locked = ?1 WHERE session_id = ?2", params![if locked { 1 } else { 0 }, &session_id]); });
            {
                let mut t = state.trackers.lock().unwrap();
                t.session_control_state
                    .entry(session_id.clone())
                    .or_default()
                    .focus_locked = locked;
            }
            let ev = json!({ "event": "focus_lock", "session_id": session_id, "locked": locked });
            state.broadcast_to_students(&session_id, &ev, None);
            state.broadcast_to_agents(&ev, None);
            state.db.log_audit(&user.username, "teacher", action, &format!("{}全班防脱离专注锁定：{session_id}", if locked { "开启" } else { "解除" }));
        }
        "black_screen_all" | "unblack_screen_all" => {
            let enabled = action == "black_screen_all";
            state.db.with_conn(|c| {
                if enabled {
                    let _ = c.execute("UPDATE sessions SET black_screen = 1 WHERE session_id = ?1", params![&session_id]);
                } else {
                    let _ = c.execute("UPDATE sessions SET black_screen = 0, black_screen_seats_json = '[]' WHERE session_id = ?1", params![&session_id]);
                }
            });
            let msg = body.get("message").and_then(|v| v.as_str()).map(|s| s.to_string()).or_else(|| {
                if enabled { Some("请抬头看老师 · 课堂肃静模式".to_string()) } else { None }
            });
            {
                let mut t = state.trackers.lock().unwrap();
                let ctrl = t.session_control_state.entry(session_id.clone()).or_default();
                ctrl.black_screen = enabled;
                ctrl.unblack_screen_seats.clear();
                if enabled {
                    ctrl.black_screen_message = msg.clone();
                } else {
                    ctrl.black_screen_message = None;
                    ctrl.black_screen_seats.clear();
                    ctrl.black_screen_seat_messages.clear();
                }
            }
            let ev = json!({ "event": "black_screen", "session_id": session_id, "enabled": enabled, "message": msg });
            state.broadcast_to_students(&session_id, &ev, None);
            state.broadcast_to_agents(&ev, None);
            state.db.log_audit(&user.username, "teacher", action, &format!("{}全班肃静黑屏：{session_id}", if enabled { "开启" } else { "解除" }));
        }
        "black_screen_seat" | "unblack_screen_seat" => {
            let seat_no = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => n, Err(r) => return r };
            let mut set: BTreeSet<i64> = serde_json::from_str::<Vec<i64>>(&black_j).unwrap_or_default().into_iter().collect();
            let enabled = action == "black_screen_seat";
            if enabled { set.insert(seat_no); } else { set.remove(&seat_no); }
            state.db.with_conn(|c| {
                let _ = c.execute("UPDATE sessions SET black_screen_seats_json = ?1 WHERE session_id = ?2", params![serde_json::to_string(&set).unwrap(), &session_id]);
            });
            let msg = body.get("message").and_then(|v| v.as_str()).map(|s| s.to_string()).or_else(|| {
                if enabled { Some("请抬头看老师 · 教师已单独肃静黑屏".to_string()) } else { None }
            });
            {
                let mut t = state.trackers.lock().unwrap();
                let ctrl = t.session_control_state.entry(session_id.clone()).or_default();
                if enabled {
                    ctrl.black_screen_seats.insert(seat_no);
                    ctrl.unblack_screen_seats.remove(&seat_no);
                    if let Some(ref m) = msg {
                        ctrl.black_screen_seat_messages.insert(seat_no, m.clone());
                    }
                } else {
                    ctrl.black_screen_seats.remove(&seat_no);
                    ctrl.black_screen_seat_messages.remove(&seat_no);
                    ctrl.unblack_screen_seats.insert(seat_no);
                }
            }
            let ev = json!({ "event": "black_screen", "session_id": session_id, "seat_no": seat_no, "enabled": enabled, "message": msg });
            state.broadcast_to_students(&session_id, &ev, Some(seat_no));
            state.broadcast_to_agents(&ev, Some(seat_no));
            state.db.log_audit(&user.username, "teacher", action, &format!("{} {seat_no:02} 号机位肃静黑屏（课堂 {session_id}）", if enabled { "开启" } else { "解除" }));
        }
        "lock_input_all" | "unlock_input_all" => {
            let locked = action == "lock_input_all";
            state.db.with_conn(|c| {
                if locked {
                    let _ = c.execute("UPDATE sessions SET input_locked = 1 WHERE session_id = ?1", params![&session_id]);
                } else {
                    let _ = c.execute("UPDATE sessions SET input_locked = 0, input_locked_seats_json = '[]' WHERE session_id = ?1", params![&session_id]);
                }
            });
            {
                let mut t = state.trackers.lock().unwrap();
                let ctrl = t.session_control_state.entry(session_id.clone()).or_default();
                ctrl.input_locked = locked;
                ctrl.unlocked_input_seats.clear();
                if !locked {
                    ctrl.input_locked_seats.clear();
                }
            }
            let ev = json!({ "event": "input_lock", "session_id": session_id, "locked": locked });
            state.broadcast_to_students(&session_id, &ev, None);
            state.broadcast_to_agents(&ev, None);
            state.db.log_audit(&user.username, "teacher", action, &format!("{}全班键鼠外设：{session_id}", if locked { "锁定" } else { "解锁" }));
        }
        "lock_input_seat" | "unlock_input_seat" => {
            let seat_no = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => n, Err(r) => return r };
            let mut set: BTreeSet<i64> = serde_json::from_str::<Vec<i64>>(&input_j).unwrap_or_default().into_iter().collect();
            let locked = action == "lock_input_seat";
            if locked { set.insert(seat_no); } else { set.remove(&seat_no); }
            state.db.with_conn(|c| {
                let _ = c.execute("UPDATE sessions SET input_locked_seats_json = ?1 WHERE session_id = ?2", params![serde_json::to_string(&set).unwrap(), &session_id]);
            });
            {
                let mut t = state.trackers.lock().unwrap();
                let ctrl = t.session_control_state.entry(session_id.clone()).or_default();
                if locked {
                    ctrl.input_locked_seats.insert(seat_no);
                    ctrl.unlocked_input_seats.remove(&seat_no);
                } else {
                    ctrl.input_locked_seats.remove(&seat_no);
                    ctrl.unlocked_input_seats.insert(seat_no);
                }
            }
            let ev = json!({ "event": "input_lock", "session_id": session_id, "seat_no": seat_no, "locked": locked });
            state.broadcast_to_students(&session_id, &ev, Some(seat_no));
            state.broadcast_to_agents(&ev, Some(seat_no));
            state.db.log_audit(&user.username, "teacher", action, &format!("{} {seat_no:02} 号机位键鼠（课堂 {session_id}）", if locked { "锁定" } else { "解锁" }));
        }
        "launch_client_seat" => {
            let seat_no = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => n, Err(r) => return r };
            state.broadcast_to_agents(&json!({ "event": "launch_client", "session_id": session_id, "seat_no": seat_no }), Some(seat_no));
            state.db.log_audit(&user.username, "teacher", action, &format!("远程拉起 {seat_no:02} 号机位学生客户端"));
        }
        "launch_client_all" => {
            state.broadcast_to_agents(&json!({ "event": "launch_client", "session_id": session_id }), None);
            state.db.log_audit(&user.username, "teacher", action, &format!("远程拉起全班机位学生客户端（课堂 {session_id}）"));
        }
        "reboot_seat" | "shutdown_seat" | "reboot_all" | "shutdown_all" | "cancel_power_all" => {
            if action != "cancel_power_all" && !confirmed {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "远程重启或关机指令需要二次确认" }))).into_response();
            }
            let target = if action == "reboot_seat" || action == "shutdown_seat" {
                match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => Some(n), Err(r) => return r }
            } else {
                None
            };
            let mode = if action == "cancel_power_all" { "cancel" } else if action.starts_with("reboot") { "reboot" } else { "shutdown" };
            let delay_s = body.get("delay_s").and_then(|v| v.as_i64()).unwrap_or(10).clamp(5, 300);
            let ev = json!({ "event": "power_action", "session_id": session_id, "seat_no": target, "mode": mode, "delay_s": delay_s });
            state.broadcast_to_students(&session_id, &ev, target);
            state.broadcast_to_agents(&ev, target);
            let who = target.map(|n| format!("{n:02} 号机位")).unwrap_or_else(|| "全班终端".to_string());
            state.db.log_audit(&user.username, "teacher", action, &format!("{who}执行远程电源指令：{mode}（倒计时 {delay_s} 秒）"));
        }
        "lock_seat" | "unlock_seat" => {
            let seat_no = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => n, Err(r) => return r };
            let mut set: BTreeSet<i64> = serde_json::from_str::<Vec<i64>>(&locked_j).unwrap_or_default().into_iter().collect();
            let locking = action == "lock_seat";
            if locking { set.insert(seat_no); } else { set.remove(&seat_no); }
            state.db.with_conn(|c| {
                let _ = c.execute("UPDATE sessions SET locked_seats_json = ?1 WHERE session_id = ?2", params![serde_json::to_string(&set).unwrap(), &session_id]);
            });
            {
                let mut t = state.trackers.lock().unwrap();
                let ctrl = t.session_control_state.entry(session_id.clone()).or_default();
                if locking {
                    ctrl.locked_seats.insert(seat_no);
                } else {
                    ctrl.locked_seats.remove(&seat_no);
                }
            }
            state.broadcast_to_students(&session_id, &json!({ "event": "seat_lock", "session_id": session_id, "seat_no": seat_no, "locked": locking }), Some(seat_no));
            state.db.log_audit(&user.username, "teacher", action, &format!("{} {seat_no:02} 号机位（课堂 {session_id}）", if locking { "单独锁定" } else { "解除锁定" }));
        }
        "recall_seat" => {
            let seat_no = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) { Ok(n) => n, Err(r) => return r };
            state.broadcast_to_students(&session_id, &json!({ "event": "force_recall", "session_id": session_id, "seat_no": seat_no, "ts": now }), Some(seat_no));
        }
        "recall_all" => {
            state.broadcast_to_students(&session_id, &json!({ "event": "force_recall", "session_id": session_id, "ts": now }), None);
        }
        "reset_all" => {
            if let Some(set) = state.trackers.lock().unwrap().running_seats_by_session.get_mut(&session_id) {
                set.clear();
            }
            state.broadcast_to_students(&session_id, &json!({ "event": "reset_all", "session_id": session_id, "ts": now }), None);
        }
        "clear_all" => {
            if !confirmed {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "全班清空需要二次确认" }))).into_response();
            }
            if let Some((_, _, _, _, bundle, task, _)) = state.build_unit_context_for_session(&session_id, active_unit_index) {
                let uid = task["unit_id"].as_str().unwrap_or("");
                let init_prog = serde_json::to_string(&bundle["initialProgram"]).unwrap_or_else(|_| "[]".to_string());
                let clear_res: rusqlite::Result<()> = state.db.with_conn(|c| {
                    let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
                    let works: Vec<(String, i64, String, String, String)> = {
                        let mut stmt = tx.prepare("SELECT work_id, seat_no, student_nos_json, program_json, params_json FROM works WHERE session_id = ?1 AND unit_id = ?2")?;
                        let rows = stmt.query_map(params![&session_id, uid], |r| {
                            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                        })?;
                        rows.collect::<rusqlite::Result<Vec<_>>>()?
                    };
                    for (wid, sno, nos_j, prog_j, params_j) in works {
                        let mut rnd = [0u8; 3];
                        rand::thread_rng().fill_bytes(&mut rnd);
                        let sid = format!("snp_{}_{sno}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
                        tx.execute(
                            "INSERT INTO work_snapshots (snapshot_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '全班清空前自动快照', ?8)",
                            params![&sid, &session_id, sno, &nos_j, uid, &prog_j, &params_j, &now],
                        )?;
                        tx.execute(
                            "UPDATE works SET program_json = ?1, saved_at = ?2, status = 'editing', revision_note = NULL WHERE work_id = ?3",
                            params![&init_prog, &now, &wid],
                        )?;
                    }
                    tx.commit()
                });
                if clear_res.is_err() {
                    return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "全班清空未保存，请稍后重试" }))).into_response();
                }
            }
            state.broadcast_to_students(&session_id, &json!({ "event": "clear_all", "session_id": session_id, "ts": now }), None);
        }
        "dispatch_unit" => {
            // P1-7: Enforce E410 -> E408 (including perpetual meter_security_locked) -> E405
            let cloud = state.cloud_control.get_state();
            if cloud.locked {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "ok": false,
                        "code": "E410",
                        "message": cloud.lock_reason.unwrap_or_else(|| "总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实".to_string()),
                    })),
                )
                    .into_response();
            }
            let cfg = state.db.get_config();
            let eval_lic = state.db.evaluate_current_license();
            if matches!(eval_lic.license_type.as_str(), "subscription" | "demo")
                || eval_lic.meter_enabled
                || cfg.meter_security_locked
            {
                if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
                    return api_error(StatusCode::FORBIDDEN, code, "staff", &[], Some(json!({ "detail": reason })));
                }
            }
            if eval_lic.expired {
                return api_error(StatusCode::FORBIDDEN, "E405", "staff", &[], None);
            }
            let Ok((_, _, units_json)) = state.db.with_conn(|c| read_session_plan(c, &session_id)) else {
                return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂计划不存在" }))).into_response();
            };
            let plan_units: Vec<Value> = serde_json::from_str(&units_json).unwrap_or_default();
            let target_idx = body
                .get("unit_index")
                .and_then(|v| v.as_i64())
                .unwrap_or((active_unit_index + 1).min(plan_units.len() as i64 - 1));
            if target_idx < 0 || target_idx as usize >= plan_units.len() {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "没有更多单元可下发" }))).into_response();
            }
            let target_unit = &plan_units[target_idx as usize];
            let target_uid = target_unit["unit_id"].as_str().unwrap_or("");
            // P2-1: Re-validate unit pack_id & override_scene_id pack authorization before dispatch
            let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
            if !demo_active {
                let auth_packs = state.db.get_authorized_pack_ids();
                if let Some(bundle) = get_unit_bundle(target_uid) {
                    let pack_id = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
                    if !pack_id.is_empty() && !auth_packs.contains(pack_id) {
                        return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
                    }
                }
                if let Some(ov_sid) = target_unit.get("override_scene_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                    if let Some(sc) = catalog().scenes_by_id.get(ov_sid) {
                        let sp = sc.get("packId").and_then(|v| v.as_str()).unwrap_or("");
                        if !sp.is_empty() && !auth_packs.contains(sp) {
                            return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
                        }
                    }
                }
            }
            let result = state.db.with_conn(|c| {
                let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
                if target_idx != active_unit_index {
                    close_help(&tx, &session_id, &now)?;
                }
                let changed = tx.execute(
                    "UPDATE sessions SET active_unit_index = ?1, paused = 0 WHERE session_id = ?2 AND status = 'active' AND active_unit_index = ?3",
                    params![target_idx, &session_id, active_unit_index],
                )?;
                if changed == 0 { return Err(rusqlite::Error::QueryReturnedNoRows); }
                tx.commit()
            });
            if result.is_err() {
                return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "课堂已变化，请刷新后重试" }))).into_response();
            }
            state.trackers.lock().unwrap().running_seats_by_session.remove(&session_id);
            state.broadcast_to_students(&session_id, &json!({ "event": "dispatch_unit", "session_id": session_id, "unit_id": target_uid, "unit_index": target_idx }), None);
            state.broadcast_to_showcase_and_teachers(&json!({ "event": "unit_changed", "session_id": session_id, "unit_id": target_uid, "unit_index": target_idx }));
        }
        "end" => {
            let result = state.db.with_conn(|c| {
                let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
                finish_session(&tx, &session_id, &now)?;
                tx.commit()
            });
            if result.is_err() {
                return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "下课收作品未保存，请稍后重试" }))).into_response();
            }
            state.broadcast_to_students(&session_id, &json!({ "event": "black_screen", "session_id": session_id, "enabled": false }), None);
            state.broadcast_to_students(&session_id, &json!({ "event": "input_lock", "session_id": session_id, "locked": false }), None);
            state.broadcast_to_students(&session_id, &json!({ "event": "focus_lock", "session_id": session_id, "locked": false }), None);
            let ev = json!({ "event": "session_ended", "session_id": session_id, "ts": now });
            state.broadcast_to_students(&session_id, &ev, None);
            state.broadcast_to_agents(&ev, None);
            state.broadcast_to_showcase_and_teachers(&ev);
            state.db.log_audit(&user.username, "teacher", "end_session", &format!("下课收作品：{session_id}"));
            state.clear_session_trackers(&session_id);
        }
        "temp_seat" => {
            let sno = match validate_seat_no(&state, body.get("seat_no").and_then(|v| v.as_i64())) {
                Ok(n) => n,
                Err(r) => return r,
            };
            let Some(nos) = body.get("student_nos").and_then(|v| v.as_array()) else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "每座最多安排 2 名学生" }))).into_response();
            };
            if nos.len() > 2 {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "每座最多安排 2 名学生" }))).into_response();
            }
            let mut ts: HashMap<String, Value> = serde_json::from_str(&temp_j).unwrap_or_default();
            ts.insert(sno.to_string(), Value::Array(nos.clone()));
            state.db.with_conn(|c| {
                let _ = c.execute("UPDATE sessions SET temp_seating_json = ?1 WHERE session_id = ?2", params![serde_json::to_string(&ts).unwrap(), &session_id]);
            });
            state.broadcast_to_students(&session_id, &json!({ "event": "seating_updated", "session_id": session_id, "seat_no": sno }), Some(sno));
        }
        "toggle_absent" => {
            let Some(st_no) = body.get("student_no").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少学号" }))).into_response();
            };
            let mut set: BTreeSet<String> = serde_json::from_str::<Vec<String>>(&absent_j).unwrap_or_default().into_iter().collect();
            if body.get("absent").and_then(|v| v.as_bool()).unwrap_or(false) {
                set.insert(st_no.to_string());
            } else {
                set.remove(st_no);
            }
            state.db.with_conn(|c| {
                let _ = c.execute("UPDATE sessions SET absent_nos_json = ?1 WHERE session_id = ?2", params![serde_json::to_string(&set).unwrap(), &session_id]);
            });
        }
        _ => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "不支持的课堂控制指令" }))).into_response();
        }
    }

    state.broadcast_dashboard(&session_id);
    Json(json!({ "ok": true })).into_response()
}

async fn resolve_help(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((session_id, seat_no)): Path<(String, i64)>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE help_records SET status = 'resolved', resolved_at = ?1 WHERE session_id = ?2 AND seat_no = ?3 AND status = 'open'",
            params![&now, &session_id, seat_no],
        );
    });
    state.broadcast_to_students(&session_id, &json!({ "event": "help_resolved", "session_id": session_id, "seat_no": seat_no }), Some(seat_no));
    state.broadcast_dashboard(&session_id);
    Json(json!({ "ok": true })).into_response()
}

async fn return_work(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((session_id, seat_no)): Path<(String, i64)>,
    body: Option<Json<Value>>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    if let Err(r) = validate_seat_no(&state, Some(seat_no)) { return r; }
    let body = body.map(|Json(v)| v).unwrap_or(Value::Null);
    let note = match body.get("revision_note") {
        None => None,
        Some(Value::String(s)) if s.chars().count() <= 160 => Some(s.trim()).filter(|v| !v.is_empty()),
        _ => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "修改建议最多 160 字" }))).into_response(),
    };
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let result = state.db.with_conn(|c| -> rusqlite::Result<_> {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        let session = tx.query_row(
            "SELECT status, active_unit_index FROM sessions WHERE session_id = ?1",
            params![&session_id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?)),
        ).optional()?;
        let Some((status, idx)) = session else {
            return Ok(Err((StatusCode::NOT_FOUND, "课堂不存在")));
        };
        if status != "active" {
            return Ok(Err((StatusCode::CONFLICT, "课堂已结束，作品已归档")));
        }
        let (_, _, raw) = read_session_plan(&tx, &session_id)?;
        let units: Value = serde_json::from_str(&raw).unwrap_or_default();
        let uid = units[idx]["unit_id"].as_str().unwrap_or("");
        if uid.is_empty() || body.get("unit_id").is_some_and(|v| v != uid) {
            return Ok(Err((StatusCode::CONFLICT, "课堂已切换单元，请刷新后重试")));
        }
        let work = tx.query_row(
            "SELECT status, saved_at FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
            params![&session_id, seat_no, uid], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        ).optional()?;
        let Some((status, saved_at)) = work else {
            return Ok(Err((StatusCode::NOT_FOUND, "该座位尚未保存作品")));
        };
        if status != "submitted" || body.get("expected_saved_at").is_some_and(|v| v.as_str() != Some(&saved_at)) {
            return Ok(Err((StatusCode::CONFLICT, "作品状态已变化，请刷新并核对后再退回")));
        }
        tx.execute(
            "UPDATE works SET status = 'returned', auto_submitted = 0, saved_at = MAX(saved_at, ?4), revision_note = ?5
             WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
            params![&session_id, seat_no, uid, &now, note],
        )?;
        let changes = tx.execute(
            "UPDATE help_records SET status = 'resolved', resolved_at = ?1 WHERE session_id = ?2 AND seat_no = ?3 AND status = 'open'",
            params![&now, &session_id, seat_no],
        )?;
        tx.commit()?;
        Ok(Ok((uid.to_owned(), changes)))
    });
    let (uid, changes) = match result {
        Ok(Ok(data)) => data,
        Ok(Err((status, message))) => return (status, Json(json!({ "ok": false, "message": message }))).into_response(),
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "退回作品失败，请稍后重试" }))).into_response(),
    };
    if changes > 0 {
        state.broadcast_to_students(&session_id, &json!({ "event": "help_resolved", "session_id": session_id, "seat_no": seat_no }), Some(seat_no));
    }
    state.broadcast_to_students(&session_id, &json!({ "event": "work_returned", "session_id": session_id, "seat_no": seat_no, "unit_id": uid, "revision_note": note, "ts": now }), Some(seat_no));
    state.broadcast_dashboard(&session_id);
    Json(json!({ "ok": true })).into_response()
}

#[derive(Deserialize)]
struct ReplayQuery {
    seat_no: Option<i64>,
    run_id: Option<String>,
    unit_id: Option<String>,
}

async fn get_replay(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Query(q): Query<ReplayQuery>,
) -> Response {
    // SV-11 + P1-6: Student works, programs, and run replays are strictly restricted to teacher Bearer auth
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let ses: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT active_unit_index FROM sessions WHERE session_id = ?1", params![&session_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    let Some(uidx) = ses else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    let Some((_, plan_units, _, _, _, task_ctx, scene_ctx)) = state.build_unit_context_for_session(&session_id, uidx) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "单元不存在" }))).into_response();
    };
    let requested = q.unit_id.unwrap_or_else(|| task_ctx["unit_id"].as_str().unwrap_or_default().to_owned());
    let uid = requested.as_str();
    let seat_no = q.seat_no.unwrap_or(1);
    let runs = state.db.get_seat_runs(&session_id, seat_no, uid);
    let selected_run = match q.run_id.as_deref() {
        Some(rid) => runs.iter().find(|r| r["run_id"].as_str() == Some(rid)).cloned(),
        None => runs.last().cloned(),
    };
    let work = state.db.get_seat_work(&session_id, seat_no, uid);
    let (_, display_names, _, _) = state.get_effective_seat_students(&session_id, seat_no);
    let Some(bundle) = get_unit_bundle(uid) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "单元不存在" }))).into_response();
    };
    let (task, scene) = if task_ctx["unit_id"] == uid {
        (task_ctx, scene_ctx)
    } else if let Some(i) = plan_units.iter().position(|u| u["unit_id"] == uid) {
        let Some((_, _, _, _, _, task, scene)) = state.build_unit_context_for_session(&session_id, i as i64) else {
            return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "单元不存在" }))).into_response();
        };
        (task, scene)
    } else {
        let scene_id = bundle.pointer("/task/scene/scene_id").and_then(Value::as_str).unwrap_or("");
        (bundle["task"].clone(), get_scene_definition(scene_id))
    };
    let snapshots: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT snapshot_id, reason, created_at, program_json, params_json FROM work_snapshots WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3 ORDER BY created_at DESC")
            .and_then(|mut s| {
                s.query_map(params![&session_id, seat_no, uid], |r| {
                    let pj: String = r.get(3)?;
                    let prj: String = r.get(4)?;
                    Ok(json!({
                        "snapshot_id": r.get::<_, String>(0)?,
                        "reason": r.get::<_, String>(1)?,
                        "created_at": r.get::<_, String>(2)?,
                        "program": serde_json::from_str::<Value>(&pj).unwrap_or(json!([])),
                        "params": serde_json::from_str::<Value>(&prj).unwrap_or(json!({})),
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    Json(json!({
        "ok": true,
        "seat_no": seat_no,
        "display_names": display_names,
        "task": task,
        "scene": scene,
        "runs": runs,
        "selected_run": selected_run,
        "work": work,
        "snapshots": snapshots,
    }))
    .into_response()
}

async fn showcase_live(State(state): State<AppState>, headers: HeaderMap) -> Response {
    // P1-3 (SV-11) + P1-6: Showcase live view carries student PII & programs; strictly Bearer teacher auth
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let cfg = state.db.get_config();
    let eval_lic = state.db.evaluate_current_license();
    let cap = state.db.get_seat_capacity();
    let ses: Option<(String, String, String, i64, i64)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT session_id, class_id, class_code, active_unit_index, paused FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((sid, cid, class_code, uidx, paused)) = ses else {
        return Json(json!({
            "ok": true, "school_name": cfg.school_name, "venue_name": cfg.venue_name,
            "seat_capacity": cap, "watermark_text": eval_lic.watermark_text, "license_type": eval_lic.license_type,
            "session": null, "seats": [],
            "kpis": { "online_count": 0, "active_count": 0, "seat_capacity": cap, "completed_count": 0, "completion_rate_pct": 0, "avg_duration_s": null, "fastest_duration_s": null, "fastest_seat_no": null, "help_count": 0 },
            "featured_runs": [],
        }))
        .into_response();
    };
    let online = state.get_online_seats_map(&sid);
    let (running, focus_map, guard_map, agent_seats) = {
        let t = state.trackers.lock().unwrap();
        (
            t.running_seats_by_session.get(&sid).cloned().unwrap_or_default(),
            t.focus_state_by_session.get(&sid).cloned(),
            t.guard_state_by_session.get(&sid).cloned(),
            t.ws_clients.values().filter(|c| c.role == "agent").filter_map(|c| c.seat_no).collect(),
        )
    };
    let (seats, help_queue) = state
        .db
        .build_dashboard(&sid, &online, &running, focus_map.as_ref(), guard_map.as_ref(), Some(&agent_seats))
        .map(|(s, h, _, _)| (s, h))
        .unwrap_or_default();
    let Some((plan, _, _, _, _, task, scene)) = state.build_unit_context_for_session(&sid, uidx) else {
        return Json(json!({ "ok": true, "session": null, "seats": [] })).into_response();
    };
    let (cls_name, cls_grade): (String, String) = state.db.with_conn(|c| {
        c.query_row("SELECT name, grade FROM classes WHERE class_id = ?1", params![&cid], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap_or_default()
    });

    let online_count = seats.iter().filter(|s| s["online"].as_bool().unwrap_or(false)).count();
    let active_count = seats
        .iter()
        .filter(|s| {
            s["display_names"].as_array().is_some_and(|a| !a.is_empty())
                || s["online"].as_bool().unwrap_or(false)
                || s["run_count"].as_i64().unwrap_or(0) > 0
                || s["status"] != "not_started"
        })
        .count();
    let completed_seats: Vec<&Value> = seats
        .iter()
        .filter(|s| s["best_outcome"] == "completed")
        .collect();
    let durs: Vec<f64> = completed_seats
        .iter()
        .filter_map(|s| s["best_duration_s"].as_f64())
        .filter(|d| *d > 0.0)
        .collect();
    let avg_dur = if !durs.is_empty() {
        Some(((durs.iter().sum::<f64>() / durs.len() as f64) * 10.0).round() / 10.0)
    } else {
        None
    };
    let mut fastest_dur: Option<f64> = None;
    let mut fastest_seat: Option<i64> = None;
    for s in &completed_seats {
        if let Some(d) = s["best_duration_s"].as_f64().filter(|d| *d > 0.0) {
            if fastest_dur.is_none_or(|f| d < f) {
                fastest_dur = Some(d);
                fastest_seat = s["seat_no"].as_i64();
            }
        }
    }
    let completed_count = completed_seats.len();
    let denom = active_count.max(1) as f64;
    let completion_rate = ((completed_count as f64 / denom) * 100.0).round() as i64;

    let seat_names: HashMap<i64, Value> = seats
        .iter()
        .filter_map(|s| Some((s["seat_no"].as_i64()?, s["display_names"].clone())))
        .collect();
    let uid = task["unit_id"].as_str().unwrap_or("");
    let featured_runs: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT run_id, seat_no, duration_s, auto_score, started_at, program_json, params_json, seed, weights_json FROM run_records WHERE session_id = ?1 AND unit_id = ?2 AND outcome = 'completed' ORDER BY started_at DESC LIMIT 12")
            .and_then(|mut s| {
                s.query_map(params![&sid, uid], |r| {
                    let sno: i64 = r.get(1)?;
                    let pj: String = r.get(5)?;
                    let prj: String = r.get(6)?;
                    Ok(json!({
                        "run_id": r.get::<_, String>(0)?,
                        "seat_no": sno,
                        "display_names": seat_names.get(&sno).cloned().unwrap_or_else(|| json!([format!("{sno:02} 号座")])),
                        "duration_s": r.get::<_, f64>(2)?,
                        "auto_score": r.get::<_, f64>(3)?,
                        "started_at": r.get::<_, String>(4)?,
                        "program": serde_json::from_str::<Value>(&pj).unwrap_or(json!([])),
                        "params": serde_json::from_str::<Value>(&prj).unwrap_or(json!({})),
                        "seed": r.get::<_, i64>(7)?,
                        "weights": r.get::<_, Option<String>>(8)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });

    Json(json!({
        "ok": true,
        "school_name": cfg.school_name,
        "venue_name": cfg.venue_name,
        "seat_capacity": cap,
        "watermark_text": eval_lic.watermark_text,
        "license_type": eval_lic.license_type,
        "session": {
            "session_id": sid,
            "class_name": cls_name,
            "grade": cls_grade,
            "plan_title": plan["title"],
            "class_code": class_code,
            "unit_id": uid,
            "unit_title": task["title"],
            "curriculum_standards": task.pointer("/meta/curriculum_standards").cloned().unwrap_or(json!([])),
            "gd_2plus1_grade": task.pointer("/meta/gd_2plus1_grade").and_then(|v| v.as_str()).unwrap_or(""),
            "competition_tags": task.pointer("/meta/competition_tags").cloned().unwrap_or(json!([])),
            "paused": paused != 0,
        },
        "task": task,
        "scene": scene,
        "seats": seats,
        "kpis": {
            "online_count": online_count,
            "active_count": active_count,
            "seat_capacity": cap,
            "completed_count": completed_count,
            "completion_rate_pct": completion_rate,
            "avg_duration_s": avg_dur,
            "fastest_duration_s": fastest_dur,
            "fastest_seat_no": fastest_seat,
            "help_count": help_queue.len(),
        },
        "featured_runs": featured_runs,
    }))
    .into_response()
}

/// P1-7: Generates a single-use, 60-second showcase handoff ticket so Tauri desktop
/// (`tauri.localhost` -> `127.0.0.1:8780`) can open the projection screen without relying on
/// shared `localStorage` or putting bearer JWTs in the URL.
async fn create_showcase_handoff(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let raw_token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    if raw_token.is_empty() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "code": "E107", "message": "请先登录" })),
        )
            .into_response();
    }
    let mut rnd = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut rnd);
    let ticket = hex::encode(rnd);
    let now_ms = Utc::now().timestamp_millis();
    {
        let mut t = state.trackers.lock().unwrap();
        t.showcase_handoffs.retain(|_, v| v.expires_at_ms > now_ms);
        while t.showcase_handoffs.len() >= MAX_SHOWCASE_HANDOFFS {
            let oldest = t
                .showcase_handoffs
                .iter()
                .min_by_key(|(_, v)| v.expires_at_ms)
                .map(|(k, _)| k.clone());
            match oldest {
                Some(k) => {
                    t.showcase_handoffs.remove(&k);
                }
                None => break,
            }
        }
        t.showcase_handoffs.insert(
            ticket.clone(),
            ShowcaseHandoffEntry {
                token: raw_token.to_string(),
                uid: user.uid,
                expires_at_ms: now_ms + SHOWCASE_HANDOFF_TTL_MS,
            },
        );
    }
    Json(json!({
        "ok": true,
        "ticket": ticket,
        "expires_in": SHOWCASE_HANDOFF_TTL_MS / 1000,
    }))
    .into_response()
}

/// P1-7: Public single-use exchange endpoint for showcase handoff tickets.
async fn exchange_showcase_handoff(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> Response {
    let invalid_resp = || {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "ok": false,
                "code": "E107",
                "message": "投屏票据无效或已过期，请从教师端重新打开大屏",
            })),
        )
            .into_response()
    };
    let ticket = body
        .get("ticket")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    if ticket.is_empty() {
        return invalid_resp();
    }
    let now_ms = Utc::now().timestamp_millis();
    let entry = {
        let mut t = state.trackers.lock().unwrap();
        t.showcase_handoffs.retain(|_, v| v.expires_at_ms > now_ms);
        t.showcase_handoffs.remove(ticket)
    };
    let Some(handoff) = entry else {
        return invalid_resp();
    };
    if handoff.expires_at_ms <= now_ms {
        return invalid_resp();
    }
    let secret = state.db.get_config().token_secret_hex;
    let Some(user) = verify_auth_token(&handoff.token, &secret) else {
        return invalid_resp();
    };
    if user.role != "teacher" || user.uid != handoff.uid {
        return invalid_resp();
    }
    let row: Option<(i64, i64)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT active, COALESCE(token_version, 1) FROM users WHERE uid = ?1 AND role = 'teacher'",
            params![&user.uid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    match row {
        Some((1, db_tv)) if db_tv == user.tv => {
            Json(json!({ "ok": true, "token": handoff.token })).into_response()
        }
        _ => invalid_resp(),
    }
}
