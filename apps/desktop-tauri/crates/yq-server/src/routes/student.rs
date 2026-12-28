use crate::catalog::{catalog, get_scene_definition, get_scene_family_name, get_trained_replay, get_unit_bundle};
use crate::db::classroom::read_session_plan;
use crate::state::{
    api_error, api_error_locale, extract_client_ip, meter_write_error, normalize_client_ip,
    AppState, ClassCodeFailure,
};
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, SecondsFormat, Utc};
use rand::RngCore;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::net::SocketAddr;
use subtle::ConstantTimeEq;

const CONFLICT_HELP_COOLDOWN_MS: i64 = 30_000;
const MAX_CONFLICT_HELP_ENTRIES: usize = 1024;

fn ct_str_eq(a: &str, b: &str) -> bool {
    !a.is_empty() && a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

fn check_cloud_lockdown_for_student(state: &AppState) -> Option<Response> {
    if state.cloud_control.get_state().locked {
        let locale = state.db.get_config().default_locale;
        return Some(api_error_locale(
            StatusCode::FORBIDDEN,
            "E410",
            "student",
            &[],
            None,
            &locale,
        ));
    }
    None
}

/// Checks whether the caller is the verified registered PC for `seat_no` by EITHER:
/// 1. Verified peer IP matching `seat_registry.ip_address` (excluding loopback), OR
/// 2. Server-issued `device_token` matching `seat_registry.device_token` in constant time.
///
/// Self-asserted `mac_address` is NEVER trusted to bypass `class_code` or authorize `force_reclaim`.
fn is_registered_pc_for_seat(
    state: &AppState,
    seat_no: i64,
    client_ip: &str,
    device_token: Option<&str>,
) -> bool {
    let reg: Option<(Option<String>, Option<String>)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT ip_address, device_token FROM seat_registry WHERE seat_no = ?1",
            params![seat_no],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((reg_ip, reg_tok)) = reg else {
        return false;
    };
    let norm_client_ip = normalize_client_ip(Some(client_ip));
    let ip_match = !norm_client_ip.is_empty()
        && norm_client_ip != "127.0.0.1"
        && norm_client_ip != "unknown"
        && reg_ip
            .as_deref()
            .map(|ip| normalize_client_ip(Some(ip)))
            .is_some_and(|stored_ip| !stored_ip.is_empty() && stored_ip == norm_client_ip);
    if ip_match {
        return true;
    }
    if let (Some(given), Some(stored)) = (
        device_token.map(str::trim).filter(|s| !s.is_empty()),
        reg_tok.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    ) {
        return ct_str_eq(given, stored);
    }
    false
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/student/join", post(student_join))
        .route("/api/v1/student/leave", post(student_leave))
        .route("/api/v1/demo-kit/units", get(demo_kit_units))
        .route("/api/v1/demo-kit/units/:unit_id", get(demo_kit_unit))
        .route("/api/v1/student/runs", post(student_runs))
        .route("/api/v1/student/works", post(student_works))
        .route("/api/v1/student/quiz", post(student_quiz))
        .route("/api/v1/student/help", post(student_help))
}

fn extract_claim_token<'a>(headers: &'a HeaderMap, body: &'a Value) -> Option<&'a str> {
    body.get("claim_token")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            headers
                .get("x-yq-claim-token")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
}

async fn student_join(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<Value>,
) -> Response {
    let cfg = state.db.get_config();
    if state.db.get_current_license().is_none() || !cfg.setup_completed {
        return api_error(StatusCode::FORBIDDEN, "E109", "student", &[], None);
    }
    // P1-7: Enforce E410 -> E408 (including perpetual meter_security_locked) -> E405
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let eval_lic = state.db.evaluate_current_license();
    if matches!(eval_lic.license_type.as_str(), "subscription" | "demo")
        || eval_lic.meter_enabled
        || cfg.meter_security_locked
    {
        if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
            return api_error(StatusCode::FORBIDDEN, code, "student", &[], Some(json!({ "detail": reason })));
        }
    }
    if eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "student", &[], None);
    }

    let seat_no_raw = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let class_code = body.get("class_code").and_then(|v| v.as_str()).unwrap_or("").trim();
    let has_class_code = !class_code.is_empty();
    // Key class_code rate limiting by peer socket IP (or trusted proxy header only when YQ_TRUST_PROXY=1)
    let client_ip = extract_client_ip(&headers, addr.as_ref());
    let client_key = if client_ip.is_empty() {
        "unknown".to_string()
    } else {
        client_ip.clone()
    };

    let now_ms = Utc::now().timestamp_millis();
    if has_class_code {
        let locked_until = {
            let mut t = state.trackers.lock().unwrap();
            t.prune_class_code_failures(now_ms);
            t.class_code_failures
                .get(&client_key)
                .map(|f| f.locked_until_ms)
                .unwrap_or(0)
        };
        if locked_until > now_ms {
            let retry_s = ((locked_until - now_ms) as f64 / 1000.0).ceil() as i64;
            return api_error(
                StatusCode::TOO_MANY_REQUESTS,
                "E106",
                "student",
                &[("n", seat_no_raw.to_string())],
                Some(json!({ "retry_after_s": retry_s })),
            );
        }
    }

    type ActiveSessionJoinRow = (String, String, i64, i64, i64, String, i64, String, i64, String, Option<String>);
    let ses: Option<ActiveSessionJoinRow> =
        state.db.with_conn(|c| {
            let sql = if !class_code.is_empty() {
                "SELECT session_id, class_id, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json, billing_mode FROM sessions WHERE status = 'active' AND class_code = ?1 ORDER BY started_at DESC LIMIT 1"
            } else {
                "SELECT session_id, class_id, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json, billing_mode FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1"
            };
            let mapper = |r: &rusqlite::Row| {
                Ok((
                    r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?,
                    r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?,
                ))
            };
            if !class_code.is_empty() {
                c.query_row(sql, params![class_code], mapper).optional().ok().flatten()
            } else {
                c.query_row(sql, [], mapper).optional().ok().flatten()
            }
        });

    let Some((session_id, class_id, active_unit_index, paused, focus_locked, locked_j, black_screen, black_j, input_locked, input_j, billing_mode)) = ses else {
        if !class_code.is_empty() {
            let next_count = {
                let mut t = state.trackers.lock().unwrap();
                t.prune_class_code_failures(now_ms);
                let entry = t.class_code_failures.entry(client_key.clone()).or_insert(
                    ClassCodeFailure {
                        count: 0,
                        locked_until_ms: 0,
                        last_seen_ms: now_ms,
                    },
                );
                entry.last_seen_ms = now_ms;
                entry.count += 1;
                if entry.count >= 5 {
                    entry.count = 0;
                    entry.locked_until_ms = now_ms + 60_000;
                    5
                } else {
                    entry.count
                }
            };
            if next_count >= 5 {
                state.db.log_audit(&format!("seat-{seat_no_raw}"), "student", "class_code_locked", "连续 5 次输错班级码，锁定 1 分钟");
                return api_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "E106",
                    "student",
                    &[("n", seat_no_raw.to_string())],
                    Some(json!({ "retry_after_s": 60 })),
                );
            }
            return api_error(
                StatusCode::BAD_REQUEST,
                "E103",
                "student",
                &[],
                Some(json!({ "remaining_attempts": 5 - next_count })),
            );
        }
        return api_error(StatusCode::NOT_FOUND, "E101", "student", &[], None);
    };

    if !class_code.is_empty() {
        state.trackers.lock().unwrap().class_code_failures.remove(&client_key);
    }

    // P1-7: Validate global seat range (1..=max_student_seats), then check E104 licensed seat overflow,
    // then enforce seat_no <= seat_capacity (400 E105) matching Node contract
    let max_student_seats = catalog().max_student_seats;
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no_raw < 1 || seat_no_raw > max_student_seats {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no_raw.to_string())], None);
    }
    let seat_no = seat_no_raw;
    let force_reclaim = body.get("force_reclaim").and_then(|v| v.as_bool()).unwrap_or(false);
    let req_claim_tok = extract_claim_token(&headers, &body).unwrap_or("");
    let lic_seats = seat_capacity as usize;

    let existing_token = state.get_seat_claim_token(&session_id, seat_no);
    let same_client = existing_token
        .as_deref()
        .is_some_and(|expected| ct_str_eq(req_claim_tok, expected));

    let current_size = state
        .trackers
        .lock()
        .unwrap()
        .active_seat_claims
        .get(&session_id)
        .map(|m| m.len())
        .unwrap_or(0);
    if existing_token.is_none() && current_size >= lic_seats {
        return api_error(
            StatusCode::FORBIDDEN,
            "E104",
            "student",
            &[],
            Some(json!({ "max_seats": lic_seats, "online_seats": current_size })),
        );
    }
    if seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }

    let is_registered_pc = is_registered_pc_for_seat(
        &state,
        seat_no,
        &client_ip,
        body.get("device_token").and_then(|v| v.as_str()),
    );
    if !has_class_code && !same_client && !is_registered_pc {
        return api_error(StatusCode::FORBIDDEN, "E103", "student", &[], None);
    }

    if existing_token.is_some() && !same_client && !force_reclaim {
        return api_error(StatusCode::CONFLICT, "E102", "student", &[("n", seat_no.to_string())], None);
    }

    let (student_nos, display_names, display_mode, is_batch) = state.get_effective_seat_students(&session_id, seat_no);
    if !is_batch && student_nos.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }

    if eval_lic.meter_enabled && !same_client {
        let bm = billing_mode.as_deref().unwrap_or("study_tour");
        let st_key = student_nos.first().cloned().unwrap_or_else(|| format!("SEAT-{seat_no:02}"));
        if bm == "study_tour" {
            if let Err(error) = state.db.deduct_study_tour_seat(&session_id, &class_id, seat_no, &st_key) {
                return meter_write_error(error, "student");
            }
        } else if bm == "afterschool_430" {
            let keys = if student_nos.is_empty() { std::slice::from_ref(&st_key) } else { &student_nos };
            if let Err(error) = state.db.record_afterschool_lessons(&class_id, &session_id, keys, Some(seat_no)) {
                return meter_write_error(error, "student");
            }
        }
    }

    let claim_token = if same_client {
        req_claim_tok.to_string()
    } else {
        let mut rnd = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut rnd);
        hex::encode(rnd)
    };
    let client_ver = body
        .get("client_version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| cfg.client_version.clone());
    let version_mismatch = client_ver != cfg.client_version;
    let claimed_at_iso = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);

    // P3-8: Re-verify seat capacity atomically right before claiming a new seat slot
    if !same_client && existing_token.is_none() {
        let current_size_now = state
            .trackers
            .lock()
            .unwrap()
            .active_seat_claims
            .get(&session_id)
            .map(|m| m.len())
            .unwrap_or(0);
        if current_size_now >= lic_seats {
            return api_error(
                StatusCode::FORBIDDEN,
                "E104",
                "student",
                &[],
                Some(json!({ "max_seats": lic_seats, "online_seats": current_size_now })),
            );
        }
    }

    state.set_seat_claim(
        &session_id,
        seat_no,
        &claim_token,
        Some(client_ver),
        &claimed_at_iso,
        now_ms,
    );
    if existing_token.is_some() && !same_client {
        // Proactively terminate displaced student WebSocket connections on force_reclaim
        state.disconnect_ws_by_seat_claim(&session_id, seat_no, Some(&claim_token));
    }

    let Some((plan, plan_units, unit_index, unit_cfg, bundle, task, scene)) =
        state.build_unit_context_for_session(&session_id, active_unit_index)
    else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "课程单元配置异常" }))).into_response();
    };
    let unit_id = task["unit_id"].as_str().unwrap_or("");
    let class_name: String = state.db.with_conn(|c| {
        c.query_row("SELECT name FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .unwrap_or_default()
    });
    let existing_work = state.db.get_seat_work(&session_id, seat_no, unit_id);
    let quiz_state = state.db.get_seat_quiz(&session_id, seat_no, unit_id);
    let runs = state.db.get_seat_runs(&session_id, seat_no, unit_id);
    let open_help: bool = state.db.with_conn(|c| {
        c.query_row(
            "SELECT 1 FROM help_records WHERE session_id = ?1 AND seat_no = ?2 AND status = 'open' LIMIT 1",
            params![&session_id, seat_no],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .ok()
        .flatten()
        .is_some()
    });
    let locked_seats: Vec<i64> = serde_json::from_str(&locked_j).unwrap_or_default();
    let black_seats: Vec<i64> = serde_json::from_str(&black_j).unwrap_or_default();
    let input_seats: Vec<i64> = serde_json::from_str(&input_j).unwrap_or_default();
    let (seat_unblack, seat_unlocked_input) = {
        let t = state.trackers.lock().unwrap();
        let ctrl = t.session_control_state.get(&session_id);
        (
            ctrl.is_some_and(|c| c.unblack_screen_seats.contains(&seat_no)),
            ctrl.is_some_and(|c| c.unlocked_input_seats.contains(&seat_no)),
        )
    };
    let level = unit_cfg["level"].as_i64().unwrap_or(1);
    let enable_py = unit_cfg["enable_python_view"].as_bool().unwrap_or(false) || level >= 3;
    let override_scene = unit_cfg.get("override_scene_id").and_then(|v| v.as_str());

    state.broadcast_dashboard(&session_id);

    Json(json!({
        "ok": true,
        "claim_token": claim_token,
        "session_id": session_id,
        "class_id": class_id,
        "class_name": class_name,
        "plan_title": plan["title"],
        "seat_no": seat_no,
        "display_names": display_names,
        "display_mode": display_mode,
        "is_batch": is_batch,
        "paused": paused != 0,
        "focus_locked": focus_locked != 0,
        "seat_locked": locked_seats.contains(&seat_no),
        "black_screen": ((black_screen != 0) && !seat_unblack) || black_seats.contains(&seat_no),
        "input_locked": ((input_locked != 0) && !seat_unlocked_input) || input_seats.contains(&seat_no),
        "unit_index": unit_index,
        "unit_total": plan_units.len(),
        "level": level,
        "enable_python_view": enable_py,
        "weight_ranges": unit_cfg.get("weight_ranges").cloned().unwrap_or(Value::Null),
        "license_type": eval_lic.license_type,
        "watermark_text": eval_lic.watermark_text,
        "task": task,
        "scene": scene,
        "initial_program": bundle["initialProgram"],
        "reference_program": if eval_lic.license_type == "demo" { bundle["referenceProgram"].clone() } else { Value::Null },
        "work": existing_work,
        "quiz_state": quiz_state,
        "recent_runs": runs,
        "help_active": open_help,
        "trained_replay": get_trained_replay(unit_id, override_scene),
        "version_mismatch": version_mismatch,
    }))
    .into_response()
}

async fn student_leave(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Json<Value> {
    let mut grace_refunded = false;
    if let (Some(sid), Some(sno), Some(tok)) = (
        body.get("session_id").and_then(|v| v.as_str()),
        body.get("seat_no").and_then(|v| v.as_i64()),
        extract_claim_token(&headers, &body),
    ) {
        let matched = state
            .get_seat_claim_token(sid, sno)
            .as_deref()
            .is_some_and(|expected| ct_str_eq(tok, expected));
        if matched {
            state.remove_seat_claim(sid, sno);
            state.disconnect_ws_by_seat_claim(sid, sno, None);
            if state.db.evaluate_current_license().meter_enabled {
                let ses_info: Option<(String, Option<String>, String)> = state.db.with_conn(|c| {
                    c.query_row(
                        "SELECT class_id, billing_mode, status FROM sessions WHERE session_id = ?1",
                        params![sid],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .optional()
                    .ok()
                    .flatten()
                });
                if let Some((cid, bm, status)) = ses_info {
                    if status == "active" && bm.as_deref().unwrap_or("study_tour") == "study_tour" {
                        grace_refunded = state.db.refund_study_tour_grace_seat(sid, &cid, sno);
                    }
                }
            }
            state.broadcast_dashboard(sid);
        }
    }
    Json(json!({ "ok": true, "grace_refunded": grace_refunded }))
}

async fn demo_kit_units(State(state): State<AppState>) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let eval_lic = state.db.evaluate_current_license();
    if eval_lic.license_type != "demo" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "message": "仅便携演示盒（DEMO-KIT）授权支持学生端演示快切" })),
        )
            .into_response();
    }
    if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
        return api_error(StatusCode::FORBIDDEN, code, "student", &[], Some(json!({ "detail": reason })));
    }
    if eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "student", &[], None);
    }
    let items: Vec<Value> = catalog()
        .units_list
        .iter()
        .map(|u| {
            let sid = u.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
            json!({
                "unit_id": u["task"]["unit_id"],
                "title": u["task"]["title"],
                "pack_id": u["task"]["pack_id"],
                "scene_id": sid,
                "scene_name": get_scene_family_name(sid),
                "model_id": u["task"]["robot"]["model_id"],
                "level": u["task"]["levels"]["default"],
                "summary": u.pointer("/task/meta/summary").and_then(|v| v.as_str()).unwrap_or(""),
            })
        })
        .collect();
    Json(json!({ "ok": true, "watermark_text": eval_lic.watermark_text, "units": items })).into_response()
}

async fn demo_kit_unit(State(state): State<AppState>, Path(unit_id): Path<String>) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let eval_lic = state.db.evaluate_current_license();
    if eval_lic.license_type != "demo" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "message": "仅便携演示盒（DEMO-KIT）授权支持学生端演示快切" })),
        )
            .into_response();
    }
    if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
        return api_error(StatusCode::FORBIDDEN, code, "student", &[], Some(json!({ "detail": reason })));
    }
    if eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "student", &[], None);
    }
    let Some(bundle) = get_unit_bundle(&unit_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "演示单元不存在" }))).into_response();
    };
    let sid = bundle.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
    Json(json!({
        "ok": true,
        "task": bundle["task"],
        "scene": get_scene_definition(sid),
        "initial_program": bundle["initialProgram"],
        "reference_program": bundle["referenceProgram"],
        "trained_replay": get_trained_replay(&unit_id, None),
        "level": bundle["task"]["levels"]["default"],
    }))
    .into_response()
}

// Offline delivery can refer to an earlier unit of this lesson.
fn accepts_unit(state: &AppState, session_id: &str, unit_id: &str) -> bool {
    if get_unit_bundle(unit_id).is_none() {
        return false;
    }
    let Ok((_, _, raw)) = state.db.with_conn(|c| read_session_plan(c, session_id)) else { return false };
    let units = serde_json::from_str::<Vec<Value>>(&raw).unwrap_or_default();
    if units.iter().any(|u| u["unit_id"] == unit_id) {
        return true;
    }
    let license = state.db.evaluate_current_license();
    license.license_type == "demo" && !license.expired
}

async fn student_runs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let session_id = body.get("session_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let unit_id = body.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let session = state.db.with_conn(|c| c.query_row(
        "SELECT status, active_unit_index, ended_at FROM sessions WHERE session_id = ?1",
        params![session_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, Option<String>>(2)?)),
    ).optional());
    let Ok(Some((status, index, ended_at))) = session else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    if let Err(resp) = state.verify_student_claim(session_id, seat_no, extract_claim_token(&headers, &body)) {
        return resp;
    }
    let (student_nos, display_names, _, _) = state.get_effective_seat_students(session_id, seat_no);
    let mut rnd = [0u8; 3];
    rand::thread_rng().fill_bytes(&mut rnd);
    let run_id = body
        .get("run_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("run_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd)));
    let start = match body.get("started_at").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(s) => DateTime::parse_from_rfc3339(s).ok().map(|dt| dt.with_timezone(&Utc)),
        None => Some(Utc::now()),
    };
    let outcome = body["outcome"].as_str().unwrap_or_default();
    let duration_s = body["duration_s"].as_f64().unwrap_or(-1.0);
    if start.is_none() || !accepts_unit(&state, session_id, unit_id) || duration_s < 0.0
        || !matches!(outcome, "completed" | "incomplete" | "collision" | "timeout" | "aborted")
        || !(body["program"].is_object() || body["program"].is_array())
        || !body["seed"].is_i64() || !body["auto_score"].as_f64().is_some_and(|s| (0.0..=100.0).contains(&s))
    {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "运行记录或课堂单元无效" }))).into_response();
    }
    let start = start.unwrap_or_default();
    let submitted = state.db.with_conn(|c| {
        c.query_row(
            "SELECT saved_at FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3 AND status = 'submitted' AND NOT auto_submitted",
            params![session_id, seat_no, unit_id], |row| row.get::<_, String>(0),
        ).optional()
    });
    let Ok(submitted) = submitted else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "读取作品失败，请重试" }))).into_response();
    };
    let missing_time = body["started_at"].as_str().is_none_or(str::is_empty);
    let late = status == "ended" && (missing_time || ended_at.as_deref().and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .is_some_and(|end| start.timestamp_millis() > end.timestamp_millis() + 120_000));
    let locked = submitted.as_deref().is_some_and(|s| missing_time ||
        DateTime::parse_from_rfc3339(s).is_ok_and(|saved| start.timestamp_millis() > saved.timestamp_millis()));
    if late || locked {
        let recent = state.db.get_seat_runs(session_id, seat_no, unit_id);
        if recent.iter().any(|r| r["run_id"] == run_id) {
            return Json(json!({ "ok": true, "run_id": run_id, "duplicate": true, "recent_runs": recent })).into_response();
        }
        if locked {
            return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "作品已提交，请老师退回后再运行" }))).into_response();
        }
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "课堂已结束，不能追加课后运行" }))).into_response();
    }
    let started_at = start.to_rfc3339_opts(SecondsFormat::Millis, true);
    let auto_score = body["auto_score"].as_f64().unwrap_or_default();
    let inserted = state.db.with_conn(|c| {
        c.execute(
            r#"INSERT INTO run_records (
                run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json,
                seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
                photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20) ON CONFLICT(run_id) DO NOTHING"#,
            params![
                &run_id,
                session_id,
                seat_no,
                serde_json::to_string(&student_nos).unwrap_or_else(|_| "[]".to_string()),
                unit_id,
                serde_json::to_string(body.get("program").unwrap_or(&json!([]))).unwrap_or_else(|_| "[]".to_string()),
                serde_json::to_string(body.get("params").unwrap_or(&json!({}))).unwrap_or_else(|_| "{}".to_string()),
                body.get("weights").filter(|v| !v.is_null()).map(|v| serde_json::to_string(v).unwrap_or_default()),
                body.get("seed").and_then(|v| v.as_i64()).unwrap_or(0),
                &started_at,
                duration_s,
                outcome,
                body.get("error_code").and_then(|v| v.as_str()).unwrap_or(""),
                auto_score,
                body.get("collision_pos").filter(|v| !v.is_null()).map(|v| serde_json::to_string(v).unwrap_or_default()),
                body.get("photos_count").and_then(|v| v.as_i64()).unwrap_or(0),
                serde_json::to_string(body.get("events").unwrap_or(&json!([]))).unwrap_or_else(|_| "[]".to_string()),
                body.get("speed_multiplier").and_then(|v| v.as_f64()).unwrap_or(1.0),
                body.get("load_time_ms").and_then(|v| v.as_i64()),
                body.get("avg_fps").and_then(|v| v.as_f64()),
            ],
        )
    });
    let Ok(inserted) = inserted else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "保存运行记录失败，请重试" }))).into_response();
    };
    let recent = state.db.get_seat_runs(session_id, seat_no, unit_id);
    if inserted == 0 {
        if !recent.iter().any(|r| r["run_id"] == run_id) {
            return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "运行编号与其他记录冲突" }))).into_response();
        }
        return Json(json!({ "ok": true, "run_id": run_id, "duplicate": true, "recent_runs": recent })).into_response();
    }
    let live = status == "active" && state.build_unit_context_for_session(session_id, index)
        .is_some_and(|ctx| ctx.5["unit_id"] == unit_id);
    if live {
        if let Some(set) = state.trackers.lock().unwrap().running_seats_by_session.get_mut(session_id) {
            set.remove(&seat_no);
        }
    }
    if live && outcome == "completed" {
        let unit_title = get_unit_bundle(unit_id)
            .and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str()))
            .unwrap_or(unit_id);
        state.broadcast_to_showcase_and_teachers(&json!({
            "event": "showcase_celebration",
            "session_id": session_id,
            "seat_no": seat_no,
            "display_names": display_names,
            "duration_s": duration_s,
            "auto_score": auto_score,
            "run_id": run_id,
            "unit_id": unit_id,
            "unit_title": unit_title,
            "ts": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        }));
    }
    if live {
        state.broadcast_dashboard(session_id);
    }
    Json(json!({ "ok": true, "run_id": run_id, "recent_runs": recent })).into_response()
}

async fn student_works(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let session_id = body.get("session_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let unit_id = body.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    if let Err(resp) = state.verify_student_claim(session_id, seat_no, extract_claim_token(&headers, &body)) {
        return resp;
    }
    let saved_at_dt = match body.get("saved_at").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(value) => match DateTime::parse_from_rfc3339(value) {
            Ok(time) => time.with_timezone(&Utc),
            Err(_) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "作品保存时间无效" }))).into_response(),
        },
        None => Utc::now(),
    };
    if !accepts_unit(&state, session_id, unit_id) || !(body["program"].is_object() || body["program"].is_array())
        || body.get("submit").is_some_and(|v| !v.is_boolean())
    {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "作品或课堂单元无效" }))).into_response();
    }
    let mut saved_at = saved_at_dt.to_rfc3339_opts(SecondsFormat::Millis, true);
    let (student_nos, _, _, _) = state.get_effective_seat_students(session_id, seat_no);
    let submit = body.get("submit").and_then(Value::as_bool).unwrap_or(false);

    let result = state.db.with_conn(|c| -> rusqlite::Result<(StatusCode, Value, bool)> {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        let session_row: Option<(String, Option<String>)> = tx
            .query_row(
                "SELECT status, ended_at FROM sessions WHERE session_id = ?1",
                params![session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((session_status, session_ended_at)) = session_row else {
            return Ok((StatusCode::NOT_FOUND, json!({ "ok": false, "message": "课堂不存在" }), false));
        };
        // P2-2: Reject ended-session writes created more than 120s after ended_at (clock-skew tolerant)
        if session_status == "ended" {
            if let Some(ended_dt) = session_ended_at
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            {
                if saved_at_dt.timestamp_millis() > ended_dt.timestamp_millis() + 120_000 {
                    return Ok((
                        StatusCode::CONFLICT,
                        json!({ "ok": false, "message": "课堂已结束，不能提交课后新建或修改的作品" }),
                        false,
                    ));
                }
            }
        }
        let existing: Option<(String, String, String, bool)> = tx
            .query_row(
                "SELECT work_id, status, saved_at, (auto_submitted AND NOT synced_after_end) FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
                params![session_id, seat_no, unit_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        if let Some((work_id, status, previous_saved_at, auto_submitted)) = &existing {
            if body.get("saved_at").is_none() && session_status == "active" && saved_at <= *previous_saved_at {
                if let Ok(dt) = DateTime::parse_from_rfc3339(previous_saved_at) {
                    saved_at = (dt.with_timezone(&Utc) + chrono::Duration::milliseconds(1)).to_rfc3339_opts(SecondsFormat::Millis, true);
                }
            }
            if status == "submitted" && session_status == "active" {
                if submit && saved_at == *previous_saved_at {
                    return Ok((StatusCode::OK, json!({ "ok": true, "work_id": work_id, "status": status, "saved_at": saved_at, "duplicate": true }), false));
                }
                return Ok((StatusCode::CONFLICT, json!({ "ok": false, "status": "submitted", "message": "作品已提交，如需修改请老师退回" }), false));
            }
            if saved_at <= *previous_saved_at || (status == "submitted" && !auto_submitted) {
                return Ok((StatusCode::OK, json!({
                    "ok": true,
                    "work_id": work_id,
                    "status": status,
                    "saved_at": previous_saved_at,
                    "skipped_stale": true,
                }), false));
            }
        }

        let status = if submit || session_status == "ended" { "submitted" } else { "editing" };
        let work_id = existing.map(|work| work.0).unwrap_or_else(|| {
            let mut rnd = [0u8; 2];
            rand::thread_rng().fill_bytes(&mut rnd);
            format!("wrk_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd))
        });
        // Track a one-shot catch-up independently of who initiated the submission.
        let ended = session_status == "ended";
        tx.execute(
            r#"INSERT INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, saved_at, status, auto_submitted, synced_after_end)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
               ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
                  student_nos_json = CASE WHEN excluded.synced_after_end THEN works.student_nos_json ELSE excluded.student_nos_json END,
                  program_json = excluded.program_json,
                  params_json = excluded.params_json,
                  weights_json = excluded.weights_json,
                  saved_at = excluded.saved_at,
                  status = excluded.status,
                  auto_submitted = excluded.auto_submitted,
                  synced_after_end = excluded.synced_after_end,
                  revision_note = CASE WHEN excluded.status = 'submitted' THEN NULL ELSE works.revision_note END"#,
            params![
                &work_id,
                session_id,
                seat_no,
                json!(student_nos).to_string(),
                unit_id,
                body.get("program").unwrap_or(&json!([])).to_string(),
                body.get("params").unwrap_or(&json!({})).to_string(),
                body.get("weights").filter(|v| !v.is_null()).map(Value::to_string),
                &saved_at,
                status,
                ended && !submit,
                ended,
            ],
        )?;
        tx.commit()?;
        Ok((StatusCode::OK, json!({ "ok": true, "work_id": work_id, "status": status, "saved_at": saved_at }), true))
    });
    let Ok((status, response, changed)) = result else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "作品写入失败，请稍后重试" }))).into_response();
    };
    if changed {
        state.broadcast_dashboard(session_id);
    }
    (status, Json(response)).into_response()
}

async fn student_quiz(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let Some(session_id) = body.get("session_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let Some(seat_no) = body.get("seat_no").and_then(|v| v.as_i64()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let Some(unit_id) = body.get("unit_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let ses_status: Option<String> = state.db.with_conn(|c| {
        c.query_row("SELECT status FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    let Some(ses_status) = ses_status else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    if ses_status != "active" {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "当前课堂已结束" }))).into_response();
    }
    if let Err(resp) = state.verify_student_claim(session_id, seat_no, extract_claim_token(&headers, &body)) {
        return resp;
    }
    let Some(bundle) = get_unit_bundle(unit_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "单元不存在" }))).into_response();
    };
    let quiz_list = bundle
        .pointer("/task/meta/lesson/quiz")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let Some(answers) = body["answers"].as_object().filter(|a| !a.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择答案" }))).into_response();
    };
    for (key, answer) in answers {
        let valid = key.parse::<usize>().ok().filter(|i| i.to_string() == *key)
            .and_then(|i| quiz_list.get(i))
            .and_then(|q| q["options"].as_array())
            .is_some_and(|options| answer.as_u64().is_some_and(|a| a < options.len() as u64));
        if !valid {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "题号或选项无效" }))).into_response();
        }
    }
    let badge = bundle.pointer("/task/meta/lesson/badge/name").and_then(Value::as_str);
    match state.db.upsert_seat_quiz(session_id, seat_no, unit_id, body["answers"].clone(), &quiz_list, badge) {
        Ok(Some(saved)) => Json(json!({ "ok": true, "quiz_state": saved })).into_response(),
        Ok(None) => (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "请先提交本单元作品，再进行测验" }))).into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "测验保存失败，请重试" }))).into_response(),
    }
}

async fn student_help(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<Value>,
) -> Response {
    if let Some(resp) = check_cloud_lockdown_for_student(&state) {
        return resp;
    }
    let session_id = body.get("session_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let active = body.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
    let conflict_alert = body.get("conflict_alert").and_then(|v| v.as_bool()).unwrap_or(false);
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let ses: Option<(i64, String, String)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT active_unit_index, status, class_code FROM sessions WHERE session_id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((uidx, ses_status, ses_class_code)) = ses else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    if ses_status != "active" {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "当前课堂已结束" }))).into_response();
    }
    let provided_tok = extract_claim_token(&headers, &body);
    let client_ip = extract_client_ip(&headers, addr.as_ref());
    // P1-13: Permit unauthenticated conflict_alert when seat has an active claim OR caller provides
    // the active session's class_code OR caller peer IP (or device_token) matches seat_registry for seat_no.
    let has_active_claim = state.get_seat_claim_token(session_id, seat_no).is_some();
    let class_code_matches = !ses_class_code.trim().is_empty()
        && body
            .get("class_code")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .is_some_and(|cc| ct_str_eq(cc, ses_class_code.trim()));
    let registered_pc_matches = is_registered_pc_for_seat(
        &state,
        seat_no,
        &client_ip,
        body.get("device_token").and_then(|v| v.as_str()),
    );
    let allow_conflict_alert =
        active && conflict_alert && (has_active_claim || class_code_matches || registered_pc_matches);
    if allow_conflict_alert {
        if state.verify_student_claim(session_id, seat_no, provided_tok).is_err() {
            let rate_key = format!(
                "{}:{session_id}:{seat_no}",
                if client_ip.is_empty() { "unknown" } else { &client_ip }
            );
            let now_ms = Utc::now().timestamp_millis();
            let mut t = state.trackers.lock().unwrap();
            t.conflict_help_last_ms
                .retain(|_, ts| now_ms.saturating_sub(*ts) < CONFLICT_HELP_COOLDOWN_MS);
            if t.conflict_help_last_ms.len() >= MAX_CONFLICT_HELP_ENTRIES {
                if let Some(oldest_k) = t
                    .conflict_help_last_ms
                    .iter()
                    .min_by_key(|(_, ts)| **ts)
                    .map(|(k, _)| k.clone())
                {
                    t.conflict_help_last_ms.remove(&oldest_k);
                }
            }
            if let Some(&prev_ms) = t.conflict_help_last_ms.get(&rate_key) {
                let elapsed = now_ms.saturating_sub(prev_ms);
                if elapsed < CONFLICT_HELP_COOLDOWN_MS {
                    let retry_s = ((CONFLICT_HELP_COOLDOWN_MS - elapsed) as f64 / 1000.0).ceil() as i64;
                    return (
                        StatusCode::TOO_MANY_REQUESTS,
                        Json(json!({
                            "ok": false,
                            "code": "E106",
                            "message": format!("座位冲突求助提示过于频繁，请 {retry_s} 秒后再试"),
                            "retry_after_s": retry_s,
                        })),
                    )
                        .into_response();
                }
            }
            t.conflict_help_last_ms.insert(rate_key, now_ms);
        }
    } else if let Err(resp) = state.verify_student_claim(session_id, seat_no, provided_tok) {
        return resp;
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if active {
        let already: bool = state.db.with_conn(|c| {
            c.query_row(
                "SELECT 1 FROM help_records WHERE session_id = ?1 AND seat_no = ?2 AND status = 'open' LIMIT 1",
                params![session_id, seat_no],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .ok()
            .flatten()
            .is_some()
        });
        if !already {
            let (student_nos, _, _, _) = state.get_effective_seat_students(session_id, seat_no);
            let uid_opt = body
                .get("unit_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| {
                    state
                        .build_unit_context_for_session(session_id, uidx)
                        .and_then(|(_, _, _, _, _, task, _)| task["unit_id"].as_str().map(|s| s.to_string()))
                });
            let mut rnd = [0u8; 3];
            rand::thread_rng().fill_bytes(&mut rnd);
            let help_id = format!("hlp_{}_{seat_no}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
            state.db.with_conn(|c| {
                let _ = c.execute(
                    "INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, unit_id, created_at, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open')",
                    params![&help_id, session_id, seat_no, serde_json::to_string(&student_nos).unwrap_or_else(|_| "[]".to_string()), uid_opt.as_deref(), &now],
                );
            });
        }
    } else {
        state.db.with_conn(|c| {
            let _ = c.execute(
                "UPDATE help_records SET status = 'resolved', resolved_at = ?1 WHERE session_id = ?2 AND seat_no = ?3 AND status = 'open'",
                params![&now, session_id, seat_no],
            );
        });
    }
    state.broadcast_dashboard(session_id);
    Json(json!({ "ok": true, "active": active })).into_response()
}
