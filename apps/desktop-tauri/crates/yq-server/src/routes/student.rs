use crate::catalog::{catalog, get_scene_definition, get_scene_family_name, get_trained_replay, get_unit_bundle};
use crate::db::SeatQuizUpsert;
use crate::state::{
    api_error, extract_client_ip, meter_write_error, AppState, ClassCodeFailure, SeatClaim,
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
use std::collections::HashMap;
use std::net::SocketAddr;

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
    let Some(lic) = state.db.get_current_license() else {
        return api_error(StatusCode::FORBIDDEN, "E109", "student", &[], None);
    };
    if !cfg.setup_completed {
        return api_error(StatusCode::FORBIDDEN, "E109", "student", &[], None);
    }
    let eval_lic = state.db.evaluate_current_license();
    if eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "student", &[], None);
    }
    if state.cloud_control.get_state().locked {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "code": "E410", "message": "学校服务已暂停，请联系老师" })),
        )
            .into_response();
    }

    let seat_no_raw = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let class_code = body.get("class_code").and_then(|v| v.as_str()).unwrap_or("").trim();
    // Key class_code rate limiting by peer socket IP (or trusted proxy header only when YQ_TRUST_PROXY=1)
    let client_ip = extract_client_ip(&headers, addr.as_ref());
    let client_key = if client_ip.is_empty() {
        "unknown".to_string()
    } else {
        client_ip
    };

    let now_ms = Utc::now().timestamp_millis();
    if !class_code.is_empty() {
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

    let seat_capacity = state.db.get_seat_capacity();
    if seat_no_raw < 1 || seat_no_raw > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no_raw.to_string())], None);
    }
    let seat_no = seat_no_raw;
    let force_reclaim = body.get("force_reclaim").and_then(|v| v.as_bool()).unwrap_or(false);
    let req_claim_tok = body.get("claim_token").and_then(|v| v.as_str()).unwrap_or("");
    let lic_seats = lic.pointer("/payload/student_seats").and_then(|v| v.as_i64()).unwrap_or(45) as usize;

    let same_client = {
        let t = state.trackers.lock().unwrap();
        let existing = t.active_seat_claims.get(&session_id).and_then(|m| m.get(&seat_no));
        let same = existing.is_some_and(|e| !req_claim_tok.is_empty() && e.claim_token == req_claim_tok);
        if existing.is_some() && !same && !force_reclaim {
            return api_error(StatusCode::CONFLICT, "E102", "student", &[("n", seat_no.to_string())], None);
        }
        let current_size = t.active_seat_claims.get(&session_id).map(|m| m.len()).unwrap_or(0);
        if existing.is_none() && current_size >= lic_seats {
            return api_error(
                StatusCode::FORBIDDEN,
                "E104",
                "student",
                &[],
                Some(json!({ "max_seats": lic_seats, "online_seats": current_size })),
            );
        }
        same
    };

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
        .map(|s| s.to_string())
        .unwrap_or_else(|| cfg.client_version.clone());

    {
        let mut t = state.trackers.lock().unwrap();
        let claims = t.active_seat_claims.entry(session_id.clone()).or_default();
        claims.insert(
            seat_no,
            SeatClaim {
                claim_token: claim_token.clone(),
                client_version: Some(client_ver),
                claimed_at_ms: now_ms,
            },
        );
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
        "black_screen": (black_screen != 0) || black_seats.contains(&seat_no),
        "input_locked": (input_locked != 0) || input_seats.contains(&seat_no),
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
        "version_mismatch": false,
    }))
    .into_response()
}

async fn student_leave(State(state): State<AppState>, Json(body): Json<Value>) -> Json<Value> {
    let mut grace_refunded = false;
    if let (Some(sid), Some(sno), Some(tok)) = (
        body.get("session_id").and_then(|v| v.as_str()),
        body.get("seat_no").and_then(|v| v.as_i64()),
        body.get("claim_token").and_then(|v| v.as_str()),
    ) {
        let matched = {
            let mut t = state.trackers.lock().unwrap();
            let ok = t
                .active_seat_claims
                .get(sid)
                .and_then(|m| m.get(&sno))
                .is_some_and(|e| e.claim_token == tok);
            if ok {
                if let Some(m) = t.active_seat_claims.get_mut(sid) {
                    m.remove(&sno);
                }
                if let Some(s) = t.running_seats_by_session.get_mut(sid) {
                    s.remove(&sno);
                }
            }
            ok
        };
        if matched {
            if state.db.evaluate_current_license().meter_enabled {
                let ses_info: Option<(String, Option<String>)> = state.db.with_conn(|c| {
                    c.query_row(
                        "SELECT class_id, billing_mode FROM sessions WHERE session_id = ?1",
                        params![sid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .ok()
                    .flatten()
                });
                if let Some((cid, bm)) = ses_info {
                    if bm.as_deref().unwrap_or("study_tour") == "study_tour" {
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
    let eval_lic = state.db.evaluate_current_license();
    if eval_lic.license_type != "demo" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "message": "仅便携演示盒（DEMO-KIT）授权支持学生端演示快切" })),
        )
            .into_response();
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
    let eval_lic = state.db.evaluate_current_license();
    if eval_lic.license_type != "demo" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "message": "仅便携演示盒（DEMO-KIT）授权支持学生端演示快切" })),
        )
            .into_response();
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

async fn student_runs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let session_id = body.get("session_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let unit_id = body.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let exists: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get::<_, i64>(0))
            .optional()
            .ok()
            .flatten()
            .is_some()
    });
    if !exists {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    }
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
    let started_at = body
        .get("started_at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
    let outcome = body.get("outcome").and_then(|v| v.as_str()).unwrap_or("incomplete");
    let duration_s = body.get("duration_s").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let auto_score = body.get("auto_score").and_then(|v| v.as_f64()).unwrap_or(0.0);

    state.db.with_conn(|c| {
        let _ = c.execute(
            r#"INSERT OR IGNORE INTO run_records (
                run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json,
                seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
                photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)"#,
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
        );
    });

    if let Some(set) = state.trackers.lock().unwrap().running_seats_by_session.get_mut(session_id) {
        set.remove(&seat_no);
    }
    if outcome == "completed" {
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
    state.broadcast_dashboard(session_id);
    let recent = state.db.get_seat_runs(session_id, seat_no, unit_id);
    Json(json!({ "ok": true, "run_id": run_id, "recent_runs": recent })).into_response()
}

async fn student_works(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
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
    let saved_at = match body.get("saved_at").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(value) => match DateTime::parse_from_rfc3339(value) {
            Ok(time) => time.with_timezone(&Utc),
            Err(_) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "作品保存时间无效" }))).into_response(),
        },
        None => Utc::now(),
    }.to_rfc3339_opts(SecondsFormat::Millis, true);
    let (student_nos, _, _, _) = state.get_effective_seat_students(session_id, seat_no);
    let submit = body.get("submit").and_then(Value::as_bool).unwrap_or(false);

    let result = state.db.with_conn(|c| -> rusqlite::Result<(StatusCode, Value, bool)> {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        let session_status: Option<String> = tx
            .query_row("SELECT status FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get(0))
            .optional()?;
        let Some(session_status) = session_status else {
            return Ok((StatusCode::NOT_FOUND, json!({ "ok": false, "message": "课堂不存在" }), false));
        };
        let existing: Option<(String, String, String, bool)> = tx
            .query_row(
                "SELECT work_id, status, saved_at, auto_submitted FROM works WHERE session_id = ?1 AND seat_no = ?2 AND unit_id = ?3",
                params![session_id, seat_no, unit_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        if let Some((work_id, status, previous_saved_at, auto_submitted)) = &existing {
            if status == "submitted" && session_status == "active" {
                return Ok((StatusCode::CONFLICT, json!({ "ok": false, "message": "作品已提交，如需修改请老师退回" }), false));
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
        tx.execute(
            r#"INSERT INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, saved_at, status, auto_submitted)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
               ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
                  student_nos_json = excluded.student_nos_json,
                  program_json = excluded.program_json,
                  params_json = excluded.params_json,
                  weights_json = excluded.weights_json,
                  saved_at = excluded.saved_at,
                  status = excluded.status,
                  auto_submitted = excluded.auto_submitted"#,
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
                session_status == "ended" && !submit,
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
    let Some(session_id) = body.get("session_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let Some(seat_no) = body.get("seat_no").and_then(|v| v.as_i64()).filter(|n| *n > 0) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let Some(unit_id) = body.get("unit_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少课堂、座位或单元标识" }))).into_response();
    };
    let exists: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM sessions WHERE session_id = ?1", params![session_id], |r| r.get::<_, i64>(0))
            .optional()
            .ok()
            .flatten()
            .is_some()
    });
    if !exists {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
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
    let mut normalized = HashMap::new();
    let mut normalized_json = serde_json::Map::new();
    if let Some(ans_obj) = body.get("answers").and_then(|v| v.as_object()) {
        for (k, v) in ans_obj {
            if let (Ok(qi), Some(ai)) = (k.parse::<usize>(), v.as_i64()) {
                if qi < quiz_list.len() && ai >= 0 {
                    normalized.insert(qi, ai);
                    normalized_json.insert(qi.to_string(), json!(ai));
                }
            }
        }
    }
    let correct_count = quiz_list
        .iter()
        .enumerate()
        .filter(|(idx, q)| normalized.get(idx).copied() == q.get("answer_index").and_then(|v| v.as_i64()))
        .count() as i64;
    let total_count = quiz_list.len() as i64;
    let passed = total_count > 0 && correct_count == total_count;
    let badge_name = if passed {
        bundle.pointer("/task/meta/lesson/badge/name").and_then(|v| v.as_str())
    } else {
        None
    };
    let (student_nos, _, _, _) = state.get_effective_seat_students(session_id, seat_no);
    let saved = state.db.upsert_seat_quiz(SeatQuizUpsert {
        session_id,
        seat_no,
        student_nos: &student_nos,
        unit_id,
        answers: &Value::Object(normalized_json),
        correct_count,
        total_count,
        passed,
        badge_name,
    });
    Json(json!({ "ok": true, "quiz_state": saved })).into_response()
}

async fn student_help(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let session_id = body.get("session_id").and_then(|v| v.as_str()).unwrap_or("");
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let active = body.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
    let seat_capacity = state.db.get_seat_capacity();
    if seat_no < 1 || seat_no > seat_capacity {
        return api_error(StatusCode::BAD_REQUEST, "E105", "student", &[("n", seat_no.to_string())], None);
    }
    let ses: Option<i64> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT active_unit_index FROM sessions WHERE session_id = ?1",
            params![session_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some(uidx) = ses else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂不存在" }))).into_response();
    };
    if let Err(resp) = state.verify_student_claim(session_id, seat_no, extract_claim_token(&headers, &body)) {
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
            let help_id = format!("hlp_{}_{seat_no}", Utc::now().timestamp_millis());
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
