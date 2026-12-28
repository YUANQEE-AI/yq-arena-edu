use crate::catalog::get_unit_bundle;
use crate::crypto::verify_signed_voucher_file;
use crate::exports::{
    build_certificates_html, build_grades_csv, build_grades_xlsx, build_meter_statement_csv,
    build_meter_statement_html, build_portfolio_printable_html, quiz_label, work_label, GradeExportRow,
};
use crate::state::{api_error, content_disposition_attachment, AppState};
use axum::body::Bytes;
use axum::extract::{Multipart, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::RngCore;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/records", get(get_records))
        .route("/api/v1/portfolios/:student_no", get(get_portfolio))
        .route("/api/v1/evaluations", post(save_evaluation))
        .route("/api/v1/exports/grades", get(export_grades))
        .route("/api/v1/exports/portfolio/:student_no", get(export_portfolio))
        .route("/api/v1/license/status", get(license_status))
        .route("/api/v1/license/sync-online", post(sync_online))
        .route("/api/v1/metering/status", get(metering_status))
        .route("/api/v1/admin/vouchers/import", post(import_voucher))
        .route("/api/v1/metering/430-checkin", post(checkin_430))
        .route("/api/v1/exports/metering-statement", get(export_metering_statement))
        .route("/api/v1/exports/certificates", get(export_certificates))
        .route("/api/v1/admin/samples/:filename", get(download_sample))
}

#[derive(Deserialize)]
struct RecordsQ {
    session_id: Option<String>,
    seat_no: Option<i64>,
    student_no: Option<String>,
    unit_id: Option<String>,
}

async fn get_records(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<RecordsQ>) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let (runs, snaps) = state.db.with_conn(|c| {
        let mut sql = "SELECT run_id, session_id, seat_no, student_nos_json, unit_id, params_json, started_at, duration_s, outcome, error_code, auto_score, photos_count FROM run_records WHERE 1=1".to_string();
        let mut args: Vec<rusqlite::types::Value> = Vec::new();
        if let Some(ref sid) = q.session_id { sql.push_str(" AND session_id = ?"); args.push(sid.clone().into()); }
        if let Some(sno) = q.seat_no { sql.push_str(" AND seat_no = ?"); args.push(sno.into()); }
        if let Some(ref uid) = q.unit_id { sql.push_str(" AND unit_id = ?"); args.push(uid.clone().into()); }
        if let Some(ref st) = q.student_no {
            sql.push_str(" AND EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?)");
            args.push(st.clone().into());
        }
        sql.push_str(" ORDER BY started_at DESC LIMIT 200");
        let runs: Vec<Value> = c
            .prepare(&sql)
            .and_then(|mut s| {
                s.query_map(rusqlite::params_from_iter(args.iter()), |r| {
                    let nos_j: String = r.get(3)?;
                    let p_j: String = r.get(5)?;
                    Ok(json!({
                        "run_id": r.get::<_, String>(0)?, "session_id": r.get::<_, String>(1)?, "seat_no": r.get::<_, i64>(2)?,
                        "student_nos": serde_json::from_str::<Value>(&nos_j).unwrap_or(json!([])),
                        "unit_id": r.get::<_, String>(4)?,
                        "params": serde_json::from_str::<Value>(&p_j).unwrap_or(json!({})),
                        "started_at": r.get::<_, String>(6)?, "duration_s": r.get::<_, f64>(7)?,
                        "outcome": r.get::<_, String>(8)?, "error_code": r.get::<_, String>(9)?,
                        "auto_score": r.get::<_, f64>(10)?, "photos_count": r.get::<_, i64>(11)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        let snaps: Vec<Value> = c
            .prepare("SELECT snapshot_id, session_id, seat_no, unit_id, reason, created_at FROM work_snapshots ORDER BY created_at DESC LIMIT 50")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "snapshot_id": r.get::<_, String>(0)?, "session_id": r.get::<_, String>(1)?,
                        "seat_no": r.get::<_, i64>(2)?, "unit_id": r.get::<_, String>(3)?,
                        "reason": r.get::<_, String>(4)?, "created_at": r.get::<_, String>(5)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        (runs, snaps)
    });
    Json(json!({ "ok": true, "runs": runs, "snapshots": snaps })).into_response()
}

#[derive(Deserialize)]
struct TokenQ {
    token: Option<String>,
    class_id: Option<String>,
    format: Option<String>,
}

async fn get_portfolio(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(student_no): Path<String>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let db = state.db.clone();
    let st_no = student_no.clone();
    match tokio::task::spawn_blocking(move || db.build_student_portfolio(&st_no)).await {
        Ok(Some(pf)) => Json(json!({ "ok": true, "portfolio": pf })).into_response(),
        Ok(None) => (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "学生不存在" }))).into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "加载学习档案失败" }))).into_response(),
    }
}

async fn save_evaluation(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let class_id = body.get("class_id").and_then(|v| v.as_str()).unwrap_or("");
    let student_no = body["student_no"].as_str().unwrap_or_default();
    let unit_id = body["unit_id"].as_str().unwrap_or_default();
    let archived = state.db.with_conn(|c| c.query_row(
        "SELECT c.archived FROM classes c JOIN students s ON s.class_id = c.class_id WHERE c.class_id = ?1 AND s.student_no = ?2",
        params![class_id, student_no], |r| r.get::<_, bool>(0),
    ).optional());
    let Ok(Some(is_archived)) = archived else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "核对班级、学生和评价单元后重试" }))).into_response();
    };
    if is_archived {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response();
    }
    let valid_grade = |g: &Value| matches!(g.as_str(), Some("excellent" | "good" | "keep_going"));
    let rubric = body["rubric_scores"].as_array().cloned().unwrap_or_default();
    if get_unit_bundle(unit_id).is_none() || !body["rubric_scores"].is_array()
        || (rubric.is_empty() && !valid_grade(&body["overall_grade"]))
        || body.get("overall_grade").is_some_and(|g| !valid_grade(g))
        || body.get("comment").is_some_and(|v| !v.is_string())
        || rubric.iter().any(|r| !r["item"].as_str().is_some_and(|s| !s.trim().is_empty())
            || !valid_grade(&r["grade"]) || !r["weight"].as_f64().is_some_and(|w| w > 0.0 && w <= 1.0))
    {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请检查评价项、权重和等级" }))).into_response();
    }
    let mut weighted = 0.0f64;
    let mut wsum = 0.0f64;
    for r in &rubric {
        let g = match r.get("grade").and_then(|v| v.as_str()) {
            Some("excellent") => 3.0,
            Some("keep_going") => 1.0,
            _ => 2.0,
        };
        let w = r.get("weight").and_then(|v| v.as_f64()).unwrap_or(0.0);
        weighted += g * w;
        wsum += w;
    }
    let avg = if wsum > 0.0 { weighted / wsum } else { 2.0 };
    let grade = body
        .get("overall_grade")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| if avg >= 2.55 { "excellent" } else if avg >= 1.65 { "good" } else { "keep_going" }.to_string());
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    let eval_id = format!("ev_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
    let comment = body.get("comment").and_then(|v| v.as_str()).unwrap_or("").trim();
    let result = state.db.with_conn(|c| {
        c.execute(
            r#"INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
               ON CONFLICT(student_no, unit_id) DO UPDATE SET
                 rubric_scores_json = excluded.rubric_scores_json,
                 class_id = excluded.class_id,
                 overall_grade = excluded.overall_grade,
                 comment = excluded.comment,
                 teacher_name = excluded.teacher_name,
                 updated_at = excluded.updated_at"#,
            params![&eval_id, student_no, class_id, unit_id, serde_json::to_string(&rubric).unwrap(), &grade, comment, &user.display_name, &now],
        )
    });
    if result.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "评价保存失败，请重试" }))).into_response();
    }
    Json(json!({ "ok": true, "overall_grade": grade })).into_response()
}

async fn export_grades(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<TokenQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let Some(class_id) = q.class_id.as_deref().filter(|s| !s.is_empty()).map(str::to_string) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少 class_id" }))).into_response();
    };
    let fmt = q.format.as_deref().unwrap_or("xlsx").to_string();
    let db = state.db.clone();
    let cid_for_work = class_id.clone();
    let fmt_for_work = fmt.clone();
    let built = tokio::task::spawn_blocking(move || -> Result<Option<(usize, Vec<u8>)>, String> {
        let cls: Option<(String, i64)> = db.with_conn(|c| {
            c.query_row("SELECT name, is_batch FROM classes WHERE class_id = ?1", params![&cid_for_work], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .ok()
                .flatten()
        });
        let Some((cls_name, is_batch)) = cls else {
            return Ok(None);
        };
        let mut rows = Vec::new();
        if is_batch != 0 {
            let sids: Vec<String> = db.with_conn(|c| {
                c.prepare("SELECT session_id FROM sessions WHERE class_id = ?1")
                    .and_then(|mut s| s.query_map(params![&cid_for_work], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                    .unwrap_or_default()
            });
            for sid in sids {
                let records = db.with_conn(|c| -> rusqlite::Result<_> {
                    let mut stmt = c.prepare(
                        "WITH activity AS (
                          SELECT seat_no, unit_id FROM run_records WHERE session_id = ?1
                          UNION SELECT seat_no, unit_id FROM works WHERE session_id = ?1
                          UNION SELECT seat_no, unit_id FROM help_records WHERE session_id = ?1 AND unit_id IS NOT NULL
                        ), runs AS (
                          SELECT seat_no, unit_id, COUNT(*) AS cnt,
                            MIN(CASE WHEN outcome = 'completed' THEN duration_s END) AS best_d,
                            COALESCE(MAX(CASE WHEN outcome = 'completed' THEN auto_score END), MAX(auto_score)) AS best_s
                          FROM run_records WHERE session_id = ?1 GROUP BY seat_no, unit_id
                        ), helps AS (
                          SELECT seat_no, unit_id, COUNT(*) AS help_count FROM help_records WHERE session_id = ?1 GROUP BY seat_no, unit_id
                        )
                        SELECT a.seat_no, a.unit_id, COALESCE(r.cnt, 0) AS cnt, r.best_d, r.best_s, COALESCE(h.help_count, 0) AS help_count,
                          w.status, w.auto_submitted, w.synced_after_end, q.badge_name, q.correct_count, q.total_count
                        FROM activity a LEFT JOIN runs r USING (seat_no, unit_id) LEFT JOIN helps h USING (seat_no, unit_id)
                        LEFT JOIN works w ON w.session_id = ?1 AND w.seat_no = a.seat_no AND w.unit_id = a.unit_id
                        LEFT JOIN lesson_quiz_records q ON q.session_id = ?1 AND q.seat_no = a.seat_no AND q.unit_id = a.unit_id
                        ORDER BY a.seat_no, a.unit_id",
                    )?;
                    let records = stmt.query_map(params![&sid], |r| {
                        let work = json!({
                            "status": r.get::<_, Option<String>>(6)?,
                            "auto_submitted": r.get::<_, Option<bool>>(7)?,
                            "synced_after_end": r.get::<_, Option<bool>>(8)?,
                        });
                        let quiz = json!({
                            "badge_name": r.get::<_, Option<String>>(9)?,
                            "quiz_correct": r.get::<_, Option<i64>>(10)?,
                            "quiz_total": r.get::<_, Option<i64>>(11)?,
                        });
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?,
                            r.get::<_, Option<f64>>(3)?, r.get::<_, Option<f64>>(4)?, r.get::<_, i64>(5)?,
                            work_label(&work), quiz_label(&quiz)))
                    })?;
                    records.collect::<rusqlite::Result<Vec<_>>>()
                }).map_err(|err| err.to_string())?;
                for (sno, uid, cnt, best_d, best_s, help_count, work_status, quiz_result) in records {
                    let ut = get_unit_bundle(&uid).and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str())).unwrap_or(&uid).to_string();
                    rows.push(GradeExportRow {
                        student_no: format!("SEAT-{sno:02}"),
                        name: format!("研学 {sno:02} 号"),
                        class_name: cls_name.clone(),
                        unit_id: uid,
                        unit_title: ut,
                        run_count: cnt,
                        help_count,
                        best_outcome: (cnt > 0).then(|| if best_d.is_some() { "completed" } else { "incomplete" }.to_string()),
                        best_duration_s: best_d,
                        auto_score_ref: best_s,
                        teacher_grade: None,
                        teacher_comment: "研学批次临时记录".to_string(),
                        work_status: work_status.to_owned(),
                        quiz_result,
                    });
                }
            }
        } else {
            let studs: Vec<String> = db.with_conn(|c| {
                c.prepare("SELECT student_no FROM students WHERE class_id = ?1 ORDER BY student_no ASC")
                    .and_then(|mut s| s.query_map(params![&cid_for_work], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                    .unwrap_or_default()
            });
            for st in studs {
                let Some(pf) = db.build_student_portfolio(&st) else { continue };
                let units = pf["units"].as_array().cloned().unwrap_or_default();
                if units.is_empty() {
                    rows.push(GradeExportRow {
                        student_no: pf["student_no"].as_str().unwrap_or("").to_string(),
                        name: pf["name"].as_str().unwrap_or("").to_string(),
                        class_name: pf["class_name"].as_str().unwrap_or("").to_string(),
                        unit_id: "-".to_string(),
                        unit_title: "暂无运行记录".to_string(),
                        run_count: 0,
                        help_count: pf["total_helps"].as_i64().unwrap_or(0),
                        best_outcome: None,
                        best_duration_s: None,
                        auto_score_ref: None,
                        teacher_grade: None,
                        teacher_comment: String::new(),
                        work_status: "暂无作品".to_string(),
                        quiz_result: "-".to_string(),
                    });
                } else {
                    for u in units {
                        rows.push(GradeExportRow {
                            student_no: pf["student_no"].as_str().unwrap_or("").to_string(),
                            name: pf["name"].as_str().unwrap_or("").to_string(),
                            class_name: pf["class_name"].as_str().unwrap_or("").to_string(),
                            unit_id: u["unit_id"].as_str().unwrap_or("").to_string(),
                            unit_title: u["title"].as_str().unwrap_or("").to_string(),
                            run_count: u["run_count"].as_i64().unwrap_or(0),
                            help_count: u["help_count"].as_i64().unwrap_or(0),
                            best_outcome: u["best_outcome"].as_str().map(|s| s.to_string()),
                            best_duration_s: u["best_duration_s"].as_f64(),
                            auto_score_ref: u["auto_score_ref"].as_f64(),
                            teacher_grade: u["teacher_grade"].as_str().map(|s| s.to_string()),
                            teacher_comment: u["comment"].as_str().unwrap_or("").to_string(),
                            work_status: work_label(&u["latest_work"]).to_owned(),
                            quiz_result: quiz_label(&u),
                        });
                    }
                }
            }
        }
        let row_count = rows.len();
        let bytes = if fmt_for_work == "csv" {
            build_grades_csv(&rows)
        } else {
            build_grades_xlsx(&cls_name, &rows)?
        };
        Ok(Some((row_count, bytes)))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match built {
        Ok(None) => (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response(),
        Ok(Some((row_count, bytes))) => {
            state.db.log_audit(&user.username, "teacher", "export_grades", &format!("导出成绩 {fmt}（共 {row_count} 行，仅限校内使用）"));
            let mut h = HeaderMap::new();
            if fmt == "csv" {
                h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
                h.insert(
                    header::CONTENT_DISPOSITION,
                    content_disposition_attachment(&format!("grades_{class_id}.csv")),
                );
            } else {
                h.insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
                );
                h.insert(
                    header::CONTENT_DISPOSITION,
                    content_disposition_attachment(&format!("grades_{class_id}.xlsx")),
                );
            }
            (h, bytes).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

async fn export_portfolio(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(student_no): Path<String>,
    Query(q): Query<TokenQ>,
) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let db = state.db.clone();
    let st_no = student_no.clone();
    let html = match tokio::task::spawn_blocking(move || {
        db.build_student_portfolio(&st_no)
            .map(|pf| build_portfolio_printable_html(&pf))
    })
    .await
    {
        Ok(Some(h)) => h,
        Ok(None) => {
            return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "学生不存在" }))).into_response();
        }
        Err(_) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "导出学习档案失败" }))).into_response();
        }
    };
    state.db.log_audit(&user.username, "teacher", "export_portfolio", "导出单生可打印学习档案（仅限校内使用）");
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}

async fn license_status(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let cfg = state.db.get_config();
    let lic = state.db.get_current_license();
    let eval_lic = state.db.evaluate_current_license();
    let active_sid: Option<String> = state.db.with_conn(|c| {
        c.query_row("SELECT session_id FROM sessions WHERE status = 'active' LIMIT 1", [], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    let online_seats = active_sid
        .as_deref()
        .map(|s| state.get_online_seats_map(s).len())
        .unwrap_or(0);
    let teacher_count: i64 = state.db.with_conn(|c| {
        c.query_row("SELECT COUNT(*) FROM users WHERE role = 'teacher' AND active = 1", [], |r| r.get(0)).unwrap_or(0)
    });
    let installed_packs: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT manifest_json FROM installed_packs")
            .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|rows| rows.flatten().filter_map(|j| serde_json::from_str(&j).ok()).collect()))
            .unwrap_or_default()
    });
    let sample_packages = if !state.db.production_mode {
        let sample_dir = state.db.sample_dir.clone();
        tokio::task::spawn_blocking(move || {
            let mut list = Vec::new();
            if sample_dir.exists() {
                if let Ok(rd) = fs::read_dir(&sample_dir) {
                    for ent in rd.flatten() {
                        if let Some(name) = ent.file_name().to_str() {
                            list.push(name.to_string());
                        }
                    }
                    list.sort();
                }
            }
            list
        })
        .await
        .unwrap_or_default()
    } else {
        Vec::new()
    };
    let remote_active = cfg.remote_support_enabled
        && cfg
            .remote_support_expires_at
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .is_none_or(|dt| dt.timestamp_millis() > Utc::now().timestamp_millis());
    Json(json!({
        "ok": true,
        "runtime_mode": if state.db.production_mode { "production" } else { "demo" },
        "server_serial": cfg.server_serial,
        "school_name": cfg.school_name,
        "venue_name": cfg.venue_name,
        "network_address": cfg.network_address,
        "server_version": cfg.server_version,
        "runtime_version": cfg.runtime_version,
        "client_version": cfg.client_version,
        "curriculum_version_label": cfg.curriculum_version_label,
        "setup_completed": cfg.setup_completed,
        "lab_seat_claim_mode": cfg.lab_seat_claim_mode,
        "seat_capacity": state.db.get_seat_capacity(),
        "license": lic.as_ref().and_then(|l| l.get("payload")).cloned().unwrap_or(Value::Null),
        "license_eval": eval_lic,
        "service_expired": eval_lic.service_expired,
        "online_seats": online_seats,
        "active_teacher_accounts": teacher_count,
        "metering": state.db.get_meter_state(),
        "installed_packs": installed_packs,
        "last_backup_at": cfg.last_backup_at,
        "last_backup_status": cfg.last_backup_status,
        "remote_support": {
            "enabled": remote_active,
            "expires_at": cfg.remote_support_expires_at,
            "purpose": cfg.remote_support_purpose,
        },
        "cloud_policy": state.cloud_control.get_state(),
        "cloud_config": state.cloud_control.get_config_summary(),
        "sample_packages": sample_packages,
    }))
    .into_response()
}

async fn sync_online(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    Json(state.cloud_control.sync_with_hq(false, Some(&user.username), Some(&user.role)).await).into_response()
}

async fn metering_status(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let integrity_ok = state
        .db
        .check_and_touch_monotonic_clock_async(Utc::now())
        .await
        .is_ok();
    let mut m = state.db.get_meter_state();
    let club_rows: Vec<Value> = state.db.with_conn(|c| {
        c.prepare(
            r#"SELECT a.class_id, c.name, a.student_no, COUNT(*),
                      SUM(CASE WHEN a.credited = 0 THEN 1 ELSE 0 END),
                      SUM(CASE WHEN a.credited = 1 THEN 1 ELSE 0 END)
               FROM afterschool_attendance a LEFT JOIN classes c ON c.class_id = a.class_id
               GROUP BY a.class_id, a.student_no ORDER BY a.class_id ASC, a.student_no ASC"#,
        )
        .and_then(|mut s| {
            s.query_map([], |r| {
                Ok(json!({
                    "class_id": r.get::<_, String>(0)?, "class_name": r.get::<_, Option<String>>(1)?,
                    "student_no": r.get::<_, String>(2)?, "total_lessons": r.get::<_, i64>(3)?,
                    "uncredited_lessons": r.get::<_, i64>(4)?, "credited_lessons": r.get::<_, i64>(5)?,
                }))
            })
            .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default()
    });
    if let Some(obj) = m.as_object_mut() {
        obj.insert("ok".to_string(), json!(true));
        obj.insert("integrity_ok".to_string(), json!(integrity_ok));
        obj.insert("afterschool_summary".to_string(), Value::Array(club_rows));
    }
    Json(m).into_response()
}

async fn import_voucher(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let ctype = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    let raw_json: Value = if ctype.starts_with("multipart/") {
        use axum::extract::FromRequest;
        let Ok(mut mp) = Multipart::from_request(req, &state).await else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请上传离线点卡充值包文件" }))).into_response();
        };
        let mut parsed = None;
        while let Ok(Some(f)) = mp.next_field().await {
            if let Ok(bytes) = f.bytes().await {
                if !bytes.is_empty() {
                    parsed = serde_json::from_slice(&bytes).ok();
                    break;
                }
            }
        }
        match parsed {
            Some(v) => v,
            None => return api_error(StatusCode::BAD_REQUEST, "E407", "staff", &[], None),
        }
    } else {
        let Ok(bytes): Result<Bytes, _> = axum::body::to_bytes(req.into_body(), 10 * 1024 * 1024).await else {
            return api_error(StatusCode::BAD_REQUEST, "E407", "staff", &[], None);
        };
        let v: Value = serde_json::from_slice(&bytes).unwrap_or(json!({}));
        if let Some(fname) = v.get("sample_filename").and_then(|x| x.as_str()) {
            if state.db.production_mode {
                return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "message": "正式商业版请上传元企科技签发的离线点卡充值包文件" }))).into_response();
            }
            let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
            let full = state.db.sample_dir.join(&safe);
            let loaded_opt = tokio::task::spawn_blocking(move || {
                fs::read_to_string(&full).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok())
            })
            .await
            .ok()
            .flatten();
            match loaded_opt {
                Some(loaded) => loaded,
                None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "示例点卡文件不存在" }))).into_response(),
            }
        } else {
            v
        }
    };

    let cfg = state.db.get_config();
    // P0-LIC-2: Vouchers MUST be verified ONLY against the compiled-in vendor root public key
    let keys = state.db.get_vendor_root_public_keys();
    let verified = match verify_signed_voucher_file(&raw_json, &cfg.server_serial, &keys) {
        Ok(v) => v,
        Err((code, reason)) => {
            state.db.log_audit(&user.username, "admin", "import_voucher_failed", &format!("{code}: {reason}"));
            return api_error(StatusCode::BAD_REQUEST, code, "staff", &[], Some(json!({ "detail": reason })));
        }
    };
    match state.db.import_verified_voucher(&verified, &user.username) {
        Ok((balance, points, voucher_id)) => {
            Json(json!({ "ok": true, "balance": balance, "points": points, "points_added": points, "voucher_id": voucher_id })).into_response()
        }
        Err(error) => crate::state::meter_write_error(error, "staff"),
    }
}

async fn checkin_430(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    // P2-4: Enforce setup/license, E410 -> E408 -> E405, meter_enabled, and non-archived class_id checks
    let cfg = state.db.get_config();
    if !cfg.setup_completed || state.db.get_current_license().is_none() {
        return api_error(StatusCode::FORBIDDEN, "E109", "staff", &[], None);
    }
    let cloud = state.cloud_control.get_state();
    if cloud.locked {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "ok": false,
                "code": "E410",
                "message": cloud.lock_reason.unwrap_or_else(|| "总部云控中心已暂时暂停本校服务，请联系元企科技客服核实".to_string()),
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
    if !eval_lic.meter_enabled {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "message": "当前授权未启用计次模式（EDU-Y1），无需 430 打卡扣点" })),
        )
            .into_response();
    }
    let Some(class_id) = body.get("class_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择 430 社团班与出勤学员" }))).into_response();
    };
    let cls_archived: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    match cls_archived {
        None => {
            return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "430 社团班级不存在" }))).into_response();
        }
        Some(1) => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级不可执行 430 打卡扣点" }))).into_response();
        }
        _ => {}
    }
    let Some(student_nos) = body.get("student_nos").and_then(|v| v.as_array()).filter(|a| !a.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择 430 社团班与出勤学员" }))).into_response();
    };
    let Some(students) = student_nos.iter().map(|student| {
        student.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
    }).collect::<Option<Vec<_>>>() else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择 430 社团班与出勤学员" }))).into_response();
    };
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    let session_id = body
        .get("session_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("club430_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd)));
    match state.db.record_afterschool_lessons(class_id, &session_id, &students, None) {
        Ok(result) => Json(result).into_response(),
        Err(error) => crate::state::meter_write_error(error, "staff"),
    }
}

async fn export_metering_statement(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<TokenQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    let ms = state.db.get_meter_state();
    // P2-3: Export unbounded ledger entries so statements reconcile 100% with cumulative totals
    let entries = state.db.get_all_meter_ledger_entries();
    let fmt = q.format.as_deref().unwrap_or("html");
    state.db.log_audit(&user.username, &user.role, "export_metering_statement", &format!("导出研学/430计次核销对账单（{fmt}）"));
    if fmt == "csv" {
        let mut h = HeaderMap::new();
        h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
        h.insert(
            header::CONTENT_DISPOSITION,
            content_disposition_attachment(&format!("metering_statement_{}.csv", cfg.server_serial)),
        );
        return (h, build_meter_statement_csv(&entries)).into_response();
    }
    let html = build_meter_statement_html(
        &cfg.school_name,
        &cfg.venue_name,
        &cfg.server_serial,
        ms["balance"].as_i64().unwrap_or(0),
        ms["total_recharged"].as_i64().unwrap_or(0),
        ms["total_consumed"].as_i64().unwrap_or(0),
        &entries,
        &Utc::now().format("%Y-%m-%d %H:%M:%S").to_string(),
    );
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}

async fn export_certificates(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<TokenQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let Some(class_id) = q.class_id.as_deref().filter(|s| !s.is_empty()).map(str::to_string) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少 class_id" }))).into_response();
    };
    let db = state.db.clone();
    let built = tokio::task::spawn_blocking(move || -> Option<(String, usize, String)> {
        let cls: Option<(String, i64)> = db.with_conn(|c| {
            c.query_row("SELECT name, is_batch FROM classes WHERE class_id = ?1", params![&class_id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .ok()
                .flatten()
        });
        let (cls_name, is_batch) = cls?;
        let cfg = db.get_config();
        let mut unit_titles = BTreeSet::new();
        let mut recipients = Vec::new();
        if is_batch != 0 {
            let sids: Vec<String> = db.with_conn(|c| {
                c.prepare("SELECT session_id FROM sessions WHERE class_id = ?1")
                    .and_then(|mut s| s.query_map(params![&class_id], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                    .unwrap_or_default()
            });
            for sid in sids {
                let rr: Vec<(i64, String, i64, Option<f64>)> = db.with_conn(|c| {
                    c.prepare("SELECT seat_no, unit_id, SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), MIN(CASE WHEN outcome = 'completed' THEN duration_s END) FROM run_records WHERE session_id = ?1 GROUP BY seat_no")
                        .and_then(|mut s| s.query_map(params![&sid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map(|x| x.flatten().collect()))
                        .unwrap_or_default()
                });
                for (sno, uid, done_cnt, best_d) in rr {
                    if let Some(t) = get_unit_bundle(&uid).and_then(|b| b.pointer("/task/title").and_then(|v| v.as_str())) {
                        unit_titles.insert(t.to_string());
                    }
                    recipients.push(json!({
                        "display_name": format!("实践学员 {sno:02} 号"),
                        "student_no": format!("SEAT-{sno:02}"),
                        "completed_count": done_cnt.max(1),
                        "best_duration_s": best_d,
                    }));
                }
            }
            if recipients.is_empty() {
                recipients.push(json!({ "display_name": "实践体验学员 01 号", "student_no": "SEAT-01", "completed_count": 1, "best_duration_s": null }));
            }
        } else {
            let studs: Vec<String> = db.with_conn(|c| {
                c.prepare("SELECT student_no FROM students WHERE class_id = ?1 ORDER BY student_no ASC")
                    .and_then(|mut s| s.query_map(params![&class_id], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                    .unwrap_or_default()
            });
            for st in studs {
                let Some(pf) = db.build_student_portfolio(&st) else { continue };
                let mut best_d: Option<f64> = None;
                if let Some(arr) = pf["units"].as_array() {
                    for u in arr {
                        if let Some(t) = u["title"].as_str() { unit_titles.insert(t.to_string()); }
                        if let Some(d) = u["best_duration_s"].as_f64() {
                            best_d = Some(best_d.map_or(d, |cur| cur.min(d)));
                        }
                    }
                }
                recipients.push(json!({
                    "display_name": pf["name"],
                    "student_no": pf["student_no"],
                    "completed_count": pf["completed_units"],
                    "best_duration_s": best_d,
                }));
            }
        }
        let titles_vec: Vec<String> = unit_titles.into_iter().collect();
        let html = build_certificates_html(
            &cfg.school_name,
            &cls_name,
            &titles_vec,
            &Utc::now().format("%Y-%m-%d").to_string(),
            &recipients,
        );
        Some((cls_name, recipients.len(), html))
    })
    .await
    .ok()
    .flatten();

    let Some((cls_name, count, html)) = built else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级或研学批次不存在" }))).into_response();
    };
    state.db.log_audit(&user.username, "teacher", "export_certificates", &format!("批量导出实践结业证书（{cls_name}，共 {count} 份）"));
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}

async fn download_sample(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(filename): Path<String>,
    Query(q): Query<TokenQ>,
) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin"]) {
        return r;
    }
    if state.db.production_mode {
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "message": "正式商业版不提供内置测试体验包" }))).into_response();
    }
    let safe = std::path::Path::new(&filename).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
    let full = state.db.sample_dir.join(&safe);
    let read_res = tokio::task::spawn_blocking(move || fs::read(&full)).await;
    let Ok(Ok(bytes)) = read_res else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "示例文件不存在" }))).into_response();
    };
    let mut h = HeaderMap::new();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    h.insert(header::CONTENT_DISPOSITION, content_disposition_attachment(&safe));
    (h, bytes).into_response()
}
