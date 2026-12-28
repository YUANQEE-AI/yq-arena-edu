use crate::catalog::{
    can_switch_unit_to_scene, catalog, format_error_message, get_scene_definition, get_unit_bundle,
    max_open_params_for_level, normalize_lesson_settings,
};
use crate::exports::{build_roster_template_xlsx, parse_roster_xlsx};
use crate::state::{api_error, content_disposition_attachment, AppState};
use axum::body::Bytes;
use axum::extract::{Multipart, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use rand::RngCore;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/classes", get(list_classes).post(create_class))
        .route("/api/v1/classes/:class_id", patch(patch_class))
        .route("/api/v1/batches/:class_id/purge", delete(purge_batch))
        .route("/api/v1/classes/:class_id/roster", get(get_roster))
        .route("/api/v1/classes/:class_id/students", post(add_student))
        .route("/api/v1/classes/:class_id/students/:student_no", delete(remove_student))
        .route("/api/v1/classes/:class_id/roster/template", get(roster_template))
        .route("/api/v1/classes/:class_id/roster/import", post(import_roster))
        .route("/api/v1/classes/:class_id/seating", put(save_seating))
        .route("/api/v1/lesson-plans", get(list_plans).post(save_plan))
        .route("/api/v1/lesson-plans/:plan_id/copy", post(copy_plan))
}

#[derive(Deserialize)]
struct TokenQ {
    token: Option<String>,
    class_id: Option<String>,
}

async fn list_classes(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let classes: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, billing_mode, meter_settled, created_at FROM classes ORDER BY is_batch ASC, archived ASC, created_at ASC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    let cid: String = r.get(0)?;
                    Ok((cid, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, String>(6)?, r.get::<_, i64>(7)? != 0, r.get::<_, i64>(8)? != 0, r.get::<_, Option<String>>(9)?, r.get::<_, i64>(10)?, r.get::<_, String>(11)?))
                })
                .map(|rows| {
                    rows.flatten()
                        .map(|(cid, name, grade, tuid, tname, dm, sem, arch, batch, bm, ms, cat)| {
                            let cnt: i64 = c.query_row("SELECT COUNT(*) FROM students WHERE class_id = ?1", params![&cid], |x| x.get(0)).unwrap_or(0);
                            json!({
                                "class_id": cid, "name": name, "grade": grade, "teacher_uid": tuid, "teacher_name": tname,
                                "display_mode": dm, "semester": sem, "archived": arch, "is_batch": batch,
                                "billing_mode": bm, "meter_settled": ms, "created_at": cat, "student_count": cnt,
                            })
                        })
                        .collect()
                })
            })
            .unwrap_or_default()
    });
    Json(json!({ "ok": true, "classes": classes })).into_response()
}

async fn create_class(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请填写班级名称" }))).into_response();
    }
    let is_batch = body.get("is_batch").and_then(|v| v.as_bool()).unwrap_or(false);
    let eval_lic = state.db.evaluate_current_license();
    if is_batch && eval_lic.meter_enabled {
        if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
            return api_error(StatusCode::FORBIDDEN, code, "staff", &[], Some(json!({ "detail": reason })));
        }
        if state.db.get_meter_state()["balance"].as_i64().unwrap_or(0) <= 0 {
            return api_error(StatusCode::FORBIDDEN, "E406", "staff", &[], None);
        }
    }
    let billing_mode: Option<&str> = match body.get("billing_mode").and_then(|v| v.as_str()) {
        Some("afterschool_430") => Some("afterschool_430"),
        Some("study_tour") => Some("study_tour"),
        Some(_) => Some("study_tour"),
        None if is_batch => Some("study_tour"),
        None => None,
    };
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    let class_id = format!("{}_{}_{}", if is_batch { "batch" } else { "cls" }, Utc::now().timestamp_millis(), hex::encode(rnd));
    let grade = body
        .get("grade")
        .and_then(|v| v.as_str())
        .unwrap_or(if billing_mode == Some("afterschool_430") {
            "430课后社团"
        } else if is_batch {
            "研学批次"
        } else {
            "三年级"
        })
        .trim();
    let semester = body.get("semester").and_then(|v| v.as_str()).unwrap_or("2027 春季学期").trim();
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, billing_mode, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'name', ?6, 0, ?7, ?8, ?9)",
            params![&class_id, name, grade, &user.uid, &user.display_name, semester, if is_batch { 1 } else { 0 }, billing_mode, &now],
        );
    });
    state.db.log_audit(
        &user.username,
        &user.role,
        if is_batch { "create_batch" } else { "create_class" },
        &format!("新建：{name}{}", billing_mode.map(|b| format!("（口径：{b}）")).unwrap_or_default()),
    );
    Json(json!({ "ok": true, "class_id": class_id, "billing_mode": billing_mode })).into_response()
}

async fn patch_class(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cls: Option<(i64, String)> = state.db.with_conn(|c| {
        c.query_row("SELECT archived, semester FROM classes WHERE class_id = ?1", params![&class_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    });
    let Some((archived, semester)) = cls else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response();
    };
    if archived != 0 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级为只读状态" }))).into_response();
    }
    if let Some(dm) = body.get("display_mode").and_then(|v| v.as_str()) {
        if dm != "name" && dm != "student_no" {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的显示方式（仅支持 name / student_no）" }))).into_response();
        }
        state.db.with_conn(|c| {
            let _ = c.execute("UPDATE classes SET display_mode = ?1 WHERE class_id = ?2", params![dm, &class_id]);
        });
    }
    if let Some(name) = body.get("name").and_then(|v| v.as_str()) {
        state.db.with_conn(|c| {
            let _ = c.execute("UPDATE classes SET name = ?1 WHERE class_id = ?2", params![name.trim(), &class_id]);
        });
    }
    if let Some(grade) = body.get("grade").and_then(|v| v.as_str()) {
        state.db.with_conn(|c| {
            let _ = c.execute("UPDATE classes SET grade = ?1 WHERE class_id = ?2", params![grade.trim(), &class_id]);
        });
    }
    if body.get("archived").and_then(|v| v.as_bool()) == Some(true) {
        let db = state.db.clone();
        let cid_owned = class_id.clone();
        let sem_owned = semester.clone();
        let archived_count = tokio::task::spawn_blocking(move || -> Result<usize, String> {
            let studs: Vec<String> = db.with_conn(|c| {
                let _ = c.execute("UPDATE classes SET archived = 1 WHERE class_id = ?1", params![&cid_owned]);
                c.prepare("SELECT student_no FROM students WHERE class_id = ?1")
                    .and_then(|mut s| s.query_map(params![&cid_owned], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                    .unwrap_or_default()
            });
            let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let mut snapshots: Vec<(String, String, String)> = Vec::with_capacity(studs.len());
            for st in &studs {
                if let Some(pf) = db.build_student_portfolio(st) {
                    let enc = db.encrypt_student_name(&pf.to_string());
                    let mut rnd = [0u8; 3];
                    rand::thread_rng().fill_bytes(&mut rnd);
                    let snap_id = format!("pfs_{}_{st}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
                    snapshots.push((snap_id, st.clone(), enc));
                }
            }
            db.with_conn(|c| -> rusqlite::Result<()> {
                let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
                for (snap_id, st, enc) in &snapshots {
                    tx.execute(
                        "INSERT INTO portfolio_snapshots (snapshot_id, class_id, student_no, semester, payload_enc, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![snap_id, &cid_owned, st, &sem_owned, enc, &now],
                    )?;
                }
                tx.commit()
            })
            .map_err(|e| e.to_string())?;
            Ok(studs.len())
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
        match archived_count {
            Ok(cnt) => {
                state.db.log_audit(&user.username, &user.role, "archive_class", &format!("归档班级并生成 {cnt} 份学习档案快照"));
            }
            Err(e) => {
                return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": format!("归档班级失败：{e}") }))).into_response();
            }
        }
    }
    Json(json!({ "ok": true })).into_response()
}

async fn purge_batch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let exists: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM classes WHERE class_id = ?1 AND is_batch = 1", params![&class_id], |r| r.get::<_, i64>(0))
            .optional()
            .ok()
            .flatten()
            .is_some()
    });
    if !exists {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "研学批次不存在" }))).into_response();
    }
    let sids: Vec<String> = state.db.with_conn(|c| {
        c.prepare("SELECT session_id FROM sessions WHERE class_id = ?1")
            .and_then(|mut s| s.query_map(params![&class_id], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
            .unwrap_or_default()
    });
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    for sid in &sids {
        // P2-7: Broadcast session_ended before clearing trackers & deleting the study-tour batch
        let ev = json!({ "event": "session_ended", "session_id": sid, "ts": now });
        state.broadcast_to_students(sid, &ev, None);
        state.broadcast_to_agents(&ev, None);
        state.broadcast_to_showcase_and_teachers(&ev);
        state.clear_session_trackers(sid);
    }
    state.db.with_conn(|c| {
        for sid in &sids {
            let _ = c.execute("DELETE FROM seat_claims WHERE session_id = ?1", params![sid]);
        }
        let _ = c.execute("DELETE FROM classes WHERE class_id = ?1", params![&class_id]);
    });
    state.db.log_audit(&user.username, &user.role, "purge_batch", &format!("彻底清理研学批次 {class_id} 的全部作品与过程记录"));
    Json(json!({ "ok": true, "message": "研学批次全部记录已从数据库清理，本机备份副本将随 30 天保留期滚动删除。" })).into_response()
}

async fn get_roster(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let cls: Option<Value> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, billing_mode, created_at FROM classes WHERE class_id = ?1",
            params![&class_id],
            |r| {
                Ok(json!({
                    "class_id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "grade": r.get::<_, String>(2)?,
                    "teacher_uid": r.get::<_, String>(3)?, "teacher_name": r.get::<_, String>(4)?, "display_mode": r.get::<_, String>(5)?,
                    "semester": r.get::<_, String>(6)?, "archived": r.get::<_, i64>(7)? != 0, "is_batch": r.get::<_, i64>(8)? != 0,
                    "billing_mode": r.get::<_, Option<String>>(9)?, "created_at": r.get::<_, String>(10)?,
                }))
            },
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some(cls_obj) = cls else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response();
    };
    let rows: Vec<(String, String, String, String)> = state.db.with_conn(|c| {
        c.prepare("SELECT student_no, name_enc, class_id, status FROM students WHERE class_id = ?1 ORDER BY student_no ASC")
            .and_then(|mut s| s.query_map(params![&class_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map(|x| x.flatten().collect()))
            .unwrap_or_default()
    });
    let students: Vec<Value> = rows
        .into_iter()
        .map(|(no, enc, cid, st)| json!({ "student_no": no, "name": state.db.decrypt_student_name(&enc), "class_id": cid, "status": st }))
        .collect();
    let mut seat_map = serde_json::Map::new();
    state.db.with_conn(|c| {
        if let Ok(mut stmt) = c.prepare("SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?1 ORDER BY seat_no ASC") {
            if let Ok(rows) = stmt.query_map(params![&class_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))) {
                for (sno, j) in rows.flatten() {
                    seat_map.insert(sno.to_string(), serde_json::from_str(&j).unwrap_or(json!([])));
                }
            }
        }
    });
    Json(json!({
        "ok": true,
        "class": cls_obj,
        "students": students,
        "seat_map": seat_map,
        "seat_capacity": state.db.get_seat_capacity(),
    }))
    .into_response()
}

async fn add_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let archived: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    match archived {
        None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response(),
        Some(1) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response(),
        _ => {}
    }
    let no = body.get("student_no").and_then(|v| v.as_str()).unwrap_or("").trim();
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if no.is_empty() || name.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "E110", "staff", &[("n", "1".to_string())], None);
    }
    let dup: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM students WHERE student_no = ?1", params![no], |r| r.get::<_, i64>(0))
            .optional()
            .ok()
            .flatten()
            .is_some()
    });
    if dup {
        return api_error(StatusCode::CONFLICT, "E110", "staff", &[("n", "1".to_string())], None);
    }
    let enc = state.db.encrypt_student_name(name);
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, ?3, 'active', ?4)",
            params![no, &enc, &class_id, &now],
        );
    });
    Json(json!({ "ok": true, "student": { "student_no": no, "name": name, "class_id": class_id, "status": "active" } })).into_response()
}

async fn remove_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((class_id, student_no)): Path<(String, String)>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let archived: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    if archived == Some(1) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response();
    }
    state.db.with_conn(|c| {
        let rows: Vec<(i64, String)> = c
            .prepare("SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?1")
            .and_then(|mut s| s.query_map(params![&class_id], |r| Ok((r.get(0)?, r.get(1)?))).map(|x| x.flatten().collect()))
            .unwrap_or_default();
        for (sno, j) in rows {
            let nos: Vec<String> = serde_json::from_str::<Vec<String>>(&j)
                .unwrap_or_default()
                .into_iter()
                .filter(|n| n != &student_no)
                .collect();
            let _ = c.execute(
                "UPDATE seat_maps SET student_nos_json = ?1 WHERE class_id = ?2 AND seat_no = ?3",
                params![serde_json::to_string(&nos).unwrap(), &class_id, sno],
            );
        }
        let _ = c.execute("DELETE FROM students WHERE class_id = ?1 AND student_no = ?2", params![&class_id, &student_no]);
    });
    Json(json!({ "ok": true })).into_response()
}

async fn roster_template(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
    Query(q): Query<TokenQ>,
) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["teacher", "admin"]) {
        return r;
    }
    let cname: String = state.db.with_conn(|c| {
        c.query_row("SELECT name FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .unwrap_or_else(|_| "示例班级".to_string())
    });
    let build_res = tokio::task::spawn_blocking(move || build_roster_template_xlsx(&cname))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match build_res {
        Ok(buf) => {
            let mut h = HeaderMap::new();
            h.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            );
            h.insert(
                header::CONTENT_DISPOSITION,
                content_disposition_attachment("roster_template.xlsx"),
            );
            (h, buf).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

async fn import_roster(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
    req: Request,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let archived: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    match archived {
        None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response(),
        Some(1) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response(),
        _ => {}
    }

    let ctype = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let existing: HashSet<String> = state.db.with_conn(|c| {
        c.prepare("SELECT student_no FROM students")
            .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
            .unwrap_or_default()
    });

    let mut file_bytes: Option<Vec<u8>> = None;
    if ctype.starts_with("multipart/") {
        use axum::extract::FromRequest;
        let Ok(mut mp) = Multipart::from_request(req, &state).await else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的上传数据" }))).into_response();
        };
        while let Ok(Some(field)) = mp.next_field().await {
            if let Ok(data) = field.bytes().await {
                if !data.is_empty() {
                    file_bytes = Some(data.to_vec());
                    break;
                }
            }
        }
    } else {
        let Ok(bytes): Result<Bytes, _> = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024).await else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "读取请求体失败" }))).into_response();
        };
        let b: Value = serde_json::from_slice(&bytes).unwrap_or(json!({}));
        if let Some(b64) = b.get("base64").and_then(|v| v.as_str()) {
            file_bytes = B64.decode(b64).ok();
        } else if let Some(rows) = b.get("rows").and_then(|v| v.as_array()) {
            let mut errors = Vec::new();
            let mut to_insert: Vec<(String, String)> = Vec::new();
            let mut seen = HashSet::new();
            let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            for (idx, row) in rows.iter().enumerate() {
                let rn = idx + 2;
                let no = row.get("student_no").and_then(|v| v.as_str()).unwrap_or("").trim();
                let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                if no.is_empty() || name.is_empty() || seen.contains(no) || existing.contains(no) {
                    errors.push(json!({ "row": rn, "code": "E110", "message": format_error_message("E110", "staff", &[("n", rn.to_string())]) }));
                    continue;
                }
                seen.insert(no.to_string());
                let enc = state.db.encrypt_student_name(name);
                to_insert.push((no.to_string(), enc));
            }
            let ins_res: rusqlite::Result<()> = state.db.with_conn(|c| {
                let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
                for (no, enc) in &to_insert {
                    tx.execute(
                        "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, ?3, 'active', ?4)",
                        params![no, enc, &class_id, &now],
                    )?;
                }
                tx.commit()
            });
            if ins_res.is_err() {
                return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "花名册导入发生学号冲突，请检查后重试" }))).into_response();
            }
            let inserted = to_insert.len();
            state.db.log_audit(&user.username, &user.role, "import_roster", &format!("导入花名册：成功 {inserted} 人，错误 {} 行", errors.len()));
            return Json(json!({ "ok": errors.is_empty(), "imported_count": inserted, "errors": errors })).into_response();
        }
    }

    let Some(buf) = file_bytes else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请上传 Excel (.xlsx) 花名册文件" }))).into_response();
    };
    let parsed = tokio::task::spawn_blocking(move || parse_roster_xlsx(&buf, &existing))
        .await
        .ok()
        .and_then(|r| r.ok());
    let Some((valid, errors)) = parsed else {
        return api_error(StatusCode::BAD_REQUEST, "E110", "staff", &[("n", "1".to_string())], None);
    };
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let to_insert: Vec<(String, String)> = valid
        .iter()
        .map(|r| (r.student_no.clone(), state.db.encrypt_student_name(&r.name)))
        .collect();
    let ins_res: rusqlite::Result<()> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        for (no, enc) in &to_insert {
            tx.execute(
                "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, ?3, 'active', ?4)",
                params![no, enc, &class_id, &now],
            )?;
        }
        tx.commit()
    });
    if ins_res.is_err() {
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "花名册导入发生学号冲突，请检查后重试" }))).into_response();
    }
    state.db.log_audit(&user.username, &user.role, "import_roster", &format!("Excel 导入花名册：成功 {} 人，错误 {} 行", valid.len(), errors.len()));
    Json(json!({ "ok": errors.is_empty(), "imported_count": valid.len(), "errors": errors })).into_response()
}

async fn save_seating(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(class_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let archived: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![&class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    match archived {
        None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response(),
        Some(1) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response(),
        _ => {}
    }
    if let Some(dm) = body.get("display_mode").and_then(|v| v.as_str()) {
        if dm != "name" && dm != "student_no" {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的显示方式" }))).into_response();
        }
        state.db.with_conn(|c| {
            let _ = c.execute("UPDATE classes SET display_mode = ?1 WHERE class_id = ?2", params![dm, &class_id]);
        });
    }
    let cap = state.db.get_seat_capacity() as usize;
    if body.get("auto_assign").and_then(|v| v.as_bool()) == Some(true) {
        let studs: Vec<String> = state.db.with_conn(|c| {
            c.prepare("SELECT student_no FROM students WHERE class_id = ?1 ORDER BY student_no ASC")
                .and_then(|mut s| s.query_map(params![&class_id], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                .unwrap_or_default()
        });
        let per_seat = body
            .get("per_seat")
            .and_then(|v| v.as_u64())
            .map(|n| (n as usize).clamp(1, 2))
            .unwrap_or(if studs.len() > cap { 2 } else { 1 });
        let save_res: rusqlite::Result<()> = state.db.with_conn(|c| {
            let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
            tx.execute("DELETE FROM seat_maps WHERE class_id = ?1", params![&class_id])?;
            for s in 1..=cap {
                let start = (s - 1).saturating_mul(per_seat);
                let end = start.saturating_add(per_seat).min(studs.len());
                let chunk: Vec<String> = if start < studs.len() { studs[start..end].to_vec() } else { vec![] };
                tx.execute(
                    "INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?1, ?2, ?3)",
                    params![&class_id, s as i64, serde_json::to_string(&chunk).unwrap()],
                )?;
            }
            tx.commit()
        });
        if save_res.is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "座位分配保存失败" }))).into_response();
        }
        return Json(json!({ "ok": true, "seat_capacity": cap, "per_seat": per_seat })).into_response();
    }

    if let Some(sm_obj) = body.get("seat_map").and_then(|v| v.as_object()) {
        let max_seats = catalog().max_student_seats;
        let mut normalized: HashMap<i64, Value> = HashMap::new();
        for (k, v) in sm_obj {
            let Ok(sno) = k.parse::<i64>() else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("无效的座位号：{k}") }))).into_response();
            };
            if sno < 1 || sno > max_seats {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("无效的座位号：{k}") }))).into_response();
            }
            let Some(arr) = v.as_array() else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("第 {sno} 号座位最多安排 2 名学生") }))).into_response();
            };
            if arr.len() > 2 {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("第 {sno} 号座位最多安排 2 名学生") }))).into_response();
            }
            normalized.insert(sno, v.clone());
        }
        let save_res: rusqlite::Result<()> = state.db.with_conn(|c| {
            let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
            tx.execute("DELETE FROM seat_maps WHERE class_id = ?1", params![&class_id])?;
            for (sno, list) in normalized {
                tx.execute(
                    "INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?1, ?2, ?3)",
                    params![&class_id, sno, serde_json::to_string(&list).unwrap()],
                )?;
            }
            tx.commit()
        });
        if save_res.is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "座位表保存失败" }))).into_response();
        }
    }
    Json(json!({ "ok": true })).into_response()
}

async fn list_plans(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<TokenQ>) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let plans: Vec<Value> = state.db.with_conn(|c| {
        let sql = if q.class_id.is_some() {
            "SELECT plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at FROM lesson_plans WHERE class_id = ?1 ORDER BY updated_at DESC"
        } else {
            "SELECT plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at FROM lesson_plans ORDER BY updated_at DESC"
        };
        let mapper = |r: &rusqlite::Row| {
            let uj: String = r.get(3)?;
            let units: Vec<Value> = serde_json::from_str::<Vec<Value>>(&uj).unwrap_or_default().into_iter()
                .map(|u| normalize_lesson_settings(&u).unwrap_or(u)).collect();
            Ok(json!({
                "plan_id": r.get::<_, String>(0)?,
                "class_id": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "units_json": uj,
                "units": units,
                "created_by": r.get::<_, String>(4)?,
                "prep_duration_s": r.get::<_, i64>(5)?,
                "created_at": r.get::<_, String>(6)?,
                "updated_at": r.get::<_, String>(7)?,
            }))
        };
        let mut stmt = match c.prepare(sql) { Ok(s) => s, Err(_) => return vec![] };
        if let Some(ref cid) = q.class_id {
            stmt.query_map(params![cid], mapper).map(|r| r.flatten().collect()).unwrap_or_default()
        } else {
            stmt.query_map([], mapper).map(|r| r.flatten().collect()).unwrap_or_default()
        }
    });
    Json(json!({ "ok": true, "plans": plans })).into_response()
}

async fn save_plan(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let class_id = body.get("class_id").and_then(|v| v.as_str()).unwrap_or("");
    let title = body.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
    let Some(units) = body.get("units").and_then(|v| v.as_array()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请至少选择 1 个单元" }))).into_response();
    };
    if class_id.is_empty() || title.is_empty() || units.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请至少选择 1 个单元" }))).into_response();
    }
    if units.len() > 2 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "一节课最多编排 2 个单元" }))).into_response();
    }
    let target = state.db.with_conn(|c| c.query_row(
        "SELECT archived FROM classes WHERE class_id = ?1", params![class_id], |r| r.get::<_, bool>(0),
    ).optional());
    match target {
        Ok(Some(false)) => {}
        Ok(Some(true)) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response(),
        Ok(None) => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response(),
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "读取班级失败" }))).into_response(),
    }
    if units.len() == 2 && units[0]["unit_id"] == units[1]["unit_id"] {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "同一课堂的两个单元不能重复" }))).into_response();
    }
    let mut normalized = Vec::new();
    let eval_lic = state.db.evaluate_current_license();
    let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
    let auth_packs = state.db.get_authorized_pack_ids();
    for u in units {
        let uid = u.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
        let Some(bundle) = get_unit_bundle(uid) else {
            return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": format!("单元 {uid} 不存在") }))).into_response();
        };
        let pid = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
        if !demo_active && !auth_packs.contains(pid) {
            return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
        }
        let Some(settings) = normalize_lesson_settings(u) else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请检查单元的难度、积木、开放参数和默认值" }))).into_response();
        };
        normalized.push(settings);
        let level = u.get("level").and_then(|v| v.as_i64()).unwrap_or(1);
        let max_p = max_open_params_for_level(level);
        let open_params = u.get("open_params").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if open_params.len() > max_p {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("第 {level} 档最多同时开放 {max_p} 个参数（当前选了 {} 个）", open_params.len()) }))).into_response();
        }
        if let Some(ov_sid) = u.get("override_scene_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            let Some(target_scene) = catalog().scenes_by_id.get(ov_sid) else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("目标场景 {ov_sid} 不存在") }))).into_response();
            };
            let scene_pack_id = target_scene.get("packId").and_then(|v| v.as_str()).unwrap_or("");
            if !demo_active && !scene_pack_id.is_empty() && !auth_packs.contains(scene_pack_id) {
                return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
            }
            let orig_sid = bundle.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
            let orig_scene = get_scene_definition(orig_sid);
            if orig_scene["mode"] != target_scene["mode"] {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "定制场景模式与当前机器人单元不匹配" }))).into_response();
            }
            let mut req_set = HashSet::new();
            if orig_scene["mode"].as_str() != Some("tabletop") {
                req_set.insert("start".to_string());
            }
            for key in ["anchors", "photo_at", "recognize_at", "read_meter_at"] {
                if let Some(arr) = bundle.pointer(&format!("/task/goal/{key}")).and_then(|v| v.as_array()) {
                    for it in arr {
                        if let Some(s) = it.as_str() { req_set.insert(s.to_string()); }
                    }
                }
            }
            if let Some(map) = bundle.pointer("/task/goal/placements").and_then(|v| v.as_object()) {
                for (k, v) in map {
                    req_set.insert(k.clone());
                    if let Some(vs) = v.as_str() { req_set.insert(vs.to_string()); }
                }
            }
            let req_ids: Vec<String> = req_set.into_iter().collect();
            let (ok, missing) = can_switch_unit_to_scene(&req_ids, ov_sid);
            if !ok {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("定制场景缺少点位：{}", missing.join("、")) }))).into_response();
            }
        }
    }

    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let plan_id = body
        .get("plan_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            let mut rnd = [0u8; 2];
            rand::thread_rng().fill_bytes(&mut rnd);
            format!("plan_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd))
        });
    let prep = body.get("prep_duration_s").and_then(|v| v.as_f64()).unwrap_or(120.0).round() as i64;
    let uj = Value::Array(normalized).to_string();
    let result = state.db.with_conn(|c| c.execute(
        "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT(plan_id) DO UPDATE SET title = excluded.title, units_json = excluded.units_json,
           prep_duration_s = excluded.prep_duration_s, updated_at = excluded.updated_at
         WHERE lesson_plans.class_id = excluded.class_id",
        params![&plan_id, class_id, title, &uj, &user.display_name, prep, &now],
    ));
    match result {
        Ok(0) => return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "请用复制计划功能保存到其他班级" }))).into_response(),
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "计划保存失败，请重试" }))).into_response(),
        _ => {}
    }
    Json(json!({ "ok": true, "plan_id": plan_id })).into_response()
}

async fn copy_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(plan_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let target_class_id = body.get("target_class_id").and_then(|v| v.as_str()).unwrap_or("");
    let orig: Option<(String, String)> = state.db.with_conn(|c| {
        c.query_row("SELECT title, units_json FROM lesson_plans WHERE plan_id = ?1", params![&plan_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    });
    let Some((title, units_json)) = orig else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂计划或目标班级不存在" }))).into_response();
    };
    if target_class_id.is_empty() {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂计划或目标班级不存在" }))).into_response();
    }
    let target_cls: Option<i64> = state.db.with_conn(|c| {
        c.query_row("SELECT archived FROM classes WHERE class_id = ?1", params![target_class_id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    match target_cls {
        None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "课堂计划或目标班级不存在" }))).into_response(),
        Some(1) => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "目标班级已归档，无法复制计划" }))).into_response(),
        _ => {}
    }
    let eval_lic = state.db.evaluate_current_license();
    let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
    let auth_packs = state.db.get_authorized_pack_ids();
    let plan_units: Vec<Value> = serde_json::from_str(&units_json).unwrap_or_default();
    for u in &plan_units {
        let uid = u.get("unit_id").and_then(|v| v.as_str()).unwrap_or("");
        if let Some(bundle) = get_unit_bundle(uid) {
            let pid = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
            if !demo_active && !auth_packs.contains(pid) {
                return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
            }
        }
        if let Some(ov_sid) = u.get("override_scene_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            let Some(target_scene) = catalog().scenes_by_id.get(ov_sid) else {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("目标场景 {ov_sid} 不存在") }))).into_response();
            };
            let scene_pack_id = target_scene.get("packId").and_then(|v| v.as_str()).unwrap_or("");
            if !demo_active && !scene_pack_id.is_empty() && !auth_packs.contains(scene_pack_id) {
                return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
            }
        }
    }
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    let new_id = format!("plan_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 30, ?6, ?6)",
            params![&new_id, target_class_id, &title, &units_json, &user.display_name, &now],
        );
    });
    Json(json!({ "ok": true, "plan_id": new_id })).into_response()
}
