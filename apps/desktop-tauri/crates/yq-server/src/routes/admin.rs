use crate::catalog::catalog;
use crate::cloud_control::DEFAULT_OFFICIAL_HQ_API_URL;
use crate::crypto::{
    hash_password, verify_signed_course_pack_file, verify_signed_license_file,
    verify_signed_update_pack_file,
};
use crate::discovery::get_lan_ip_addresses;
use crate::exports::{build_diagnostic_zip, build_lab_policy_kit_zip, escape_csv_cell};
use crate::state::{api_error, AppState};
use axum::body::Bytes;
use axum::extract::{Multipart, Path, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration, Utc};
use regex::Regex;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::time::Instant;

static START_TIME: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

pub fn init_start_time() {
    let _ = START_TIME.get_or_init(Instant::now);
}

pub fn routes() -> Router<AppState> {
    init_start_time();
    Router::new()
        .route("/api/v1/admin/license/import", post(import_license))
        .route("/api/v1/admin/cloud-config", get(get_cloud_config).put(put_cloud_config))
        .route("/api/v1/admin/packs/import", post(import_pack))
        .route("/api/v1/admin/teachers", get(list_teachers).post(create_teacher))
        .route("/api/v1/admin/teachers/:uid", patch(update_teacher))
        .route("/api/v1/admin/seats", get(list_seats).put(update_seats))
        .route("/api/v1/admin/lab-policy-kit", get(download_lab_policy_kit))
        .route("/api/v1/admin/lab-claim-mode", post(toggle_lab_claim_mode))
        .route("/api/v1/admin/seats/batch-ip", post(batch_ip_seats))
        .route("/api/v1/admin/seats/export", get(export_seats_csv))
        .route("/api/v1/admin/backups", get(list_backups).post(create_backup))
        .route("/api/v1/admin/backups/:filename/download", get(download_backup))
        .route("/api/v1/admin/master-key/export", get(export_master_key))
        .route("/api/v1/admin/backups/restore", post(restore_backup))
        .route("/api/v1/admin/diagnostics", get(export_diagnostics))
        .route("/api/v1/admin/remote-support", post(toggle_remote_support))
        .route("/api/v1/admin/logs", get(get_logs))
        .route("/api/v1/admin/metrics", get(get_metrics))
        .route("/api/v1/admin/students/:student_no", delete(delete_student))
        .route("/api/v1/admin/students/search", get(search_students))
        .route("/api/v1/telemetry", post(post_telemetry))
        .route("/api/v1/training/jobs", post(training_jobs_stub))
}

#[derive(Deserialize)]
struct AdminQ {
    token: Option<String>,
    server_url: Option<String>,
    download: Option<String>,
    q: Option<String>,
}

async fn read_json_or_multipart(state: &AppState, headers: &HeaderMap, req: Request) -> Result<Value, &'static str> {
    let ctype = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    if ctype.starts_with("multipart/") {
        use axum::extract::FromRequest;
        let mut mp = Multipart::from_request(req, state).await.map_err(|_| "bad_mp")?;
        while let Ok(Some(f)) = mp.next_field().await {
            if let Ok(bytes) = f.bytes().await {
                if !bytes.is_empty() {
                    return serde_json::from_slice(&bytes).map_err(|_| "bad_json");
                }
            }
        }
        return Err("missing_file");
    }
    let bytes: Bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024).await.map_err(|_| "read_err")?;
    serde_json::from_slice(&bytes).map_err(|_| "bad_json")
}

async fn import_license(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let mut raw_json = match read_json_or_multipart(&state, &headers, req).await {
        Ok(v) => v,
        Err("missing_file") => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少文件" }))).into_response(),
        Err(_) => return api_error(StatusCode::BAD_REQUEST, "E401", "staff", &[], None),
    };
    if let Some(fname) = raw_json.get("sample_filename").and_then(|v| v.as_str()) {
        if state.db.production_mode {
            return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "message": "正式商业版请上传元企科技签发的正式离线授权文件" }))).into_response();
        }
        let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("");
        let full = state.db.sample_dir.join(safe);
        match fs::read_to_string(&full).ok().and_then(|s| serde_json::from_str(&s).ok()) {
            Some(loaded) => raw_json = loaded,
            None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "示例授权文件不存在" }))).into_response(),
        }
    }
    let cfg = state.db.get_config();
    let expected_region = std::env::var("YQ_REGION_CODE").unwrap_or_else(|_| "CN".to_string()).trim().to_uppercase();
    let keys = state.db.get_trusted_public_keys();
    let valid = match verify_signed_license_file(&raw_json, &cfg.server_serial, &keys, Some(&expected_region)) {
        Ok(v) => v,
        Err((code, reason)) => {
            state.db.log_audit(&user.username, "admin", "import_license_failed", &format!("{code}: {reason}"));
            return api_error(StatusCode::BAD_REQUEST, code, "staff", &[], Some(json!({ "detail": reason })));
        }
    };
    state.db.apply_verified_license(&valid);
    let p = &valid["payload"];
    state.db.log_audit(
        &user.username,
        "admin",
        "import_license",
        &format!(
            "成功导入授权 {}（{} 席位，{} 个课程包）",
            p["license_id"].as_str().unwrap_or(""),
            p["student_seats"].as_i64().unwrap_or(0),
            p["packs"].as_array().map(|a| a.len()).unwrap_or(0),
        ),
    );
    Json(json!({ "ok": true, "license": p })).into_response()
}

async fn get_cloud_config(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let cfg = state.db.get_config();
    let mut sum = serde_json::to_value(state.cloud_control.get_config_summary()).unwrap_or(json!({}));
    if let Some(m) = sum.as_object_mut() {
        m.insert("ok".to_string(), json!(true));
        m.insert("default_hq_api_url".to_string(), json!(DEFAULT_OFFICIAL_HQ_API_URL));
        m.insert("server_serial".to_string(), json!(cfg.server_serial));
        m.insert("cloud_policy".to_string(), serde_json::to_value(state.cloud_control.get_state()).unwrap_or(json!({})));
    }
    Json(sum).into_response()
}

async fn put_cloud_config(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let mut url_patch: Option<Option<String>> = None;
    if let Some(raw_val) = body.get("hq_api_url") {
        if raw_val.is_null() || raw_val.as_str().unwrap_or("").trim().is_empty() {
            url_patch = Some(Some(String::new()));
        } else {
            let raw = raw_val.as_str().unwrap_or("").trim().trim_end_matches('/');
            let re = Regex::new(r"(?i)^https?://[^\s/]+").unwrap();
            if !re.is_match(raw) {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "message": "官网总部总控地址格式不正确，请以 http:// 或 https:// 开头" })),
                )
                    .into_response();
            }
            url_patch = Some(Some(raw.to_string()));
        }
    }
    let sync_enabled = body.get("hq_sync_enabled").and_then(|v| v.as_bool());
    let clear_secret = body.get("clear_secret").and_then(|v| v.as_bool()).unwrap_or(false);
    let device_secret = body.get("hq_device_secret").and_then(|v| v.as_str());
    state.db.update_cloud_config(
        url_patch.as_ref().map(|o| o.as_deref()),
        sync_enabled,
        device_secret,
        clear_secret,
        None,
    );
    let summary = state.cloud_control.get_config_summary();
    let sec_note = if clear_secret {
        "已清除"
    } else if device_secret.is_some_and(|s| !s.trim().is_empty()) {
        "已更新"
    } else if summary.has_device_secret {
        "保持"
    } else {
        "未配置"
    };
    state.db.log_audit(
        &user.username,
        "admin",
        "update_cloud_config",
        &format!(
            "更新官网云控配置（启用：{}，地址：{}，密钥：{sec_note}）",
            if summary.hq_sync_enabled { "是" } else { "否" },
            if summary.hq_api_url.is_empty() { "未配置" } else { &summary.hq_api_url }
        ),
    );
    let sync_result = if body.get("sync_now").and_then(|v| v.as_bool()).unwrap_or(false) {
        state.cloud_control.sync_with_hq(false, Some(&user.username), Some("admin")).await
    } else {
        Value::Null
    };
    let mut out = serde_json::to_value(state.cloud_control.get_config_summary()).unwrap_or(json!({}));
    if let Some(m) = out.as_object_mut() {
        m.insert("ok".to_string(), json!(true));
        m.insert("default_hq_api_url".to_string(), json!(DEFAULT_OFFICIAL_HQ_API_URL));
        m.insert("cloud_policy".to_string(), serde_json::to_value(state.cloud_control.get_state()).unwrap_or(json!({})));
        m.insert("sync_result".to_string(), sync_result);
    }
    Json(out).into_response()
}

async fn import_pack(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let mut raw_json = match read_json_or_multipart(&state, &headers, req).await {
        Ok(v) => v,
        Err("missing_file") => return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少文件" }))).into_response(),
        Err(_) => return api_error(StatusCode::BAD_REQUEST, "E401", "staff", &[], None),
    };
    if let Some(fname) = raw_json.get("sample_filename").and_then(|v| v.as_str()) {
        if state.db.production_mode {
            return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "message": "正式商业版请上传正版离线课程包或更新包文件" }))).into_response();
        }
        let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("");
        let full = state.db.sample_dir.join(safe);
        match fs::read_to_string(&full).ok().and_then(|s| serde_json::from_str(&s).ok()) {
            Some(loaded) => raw_json = loaded,
            None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "示例授权文件不存在" }))).into_response(),
        }
    }
    let cfg = state.db.get_config();
    let keys = state.db.get_trusted_public_keys();
    let fmt = raw_json.get("format").and_then(|v| v.as_str()).unwrap_or("");

    if fmt == "yq-update-pack-v1" {
        let lic = state.db.get_current_license();
        let lic_p = lic.as_ref().and_then(|l| l.get("payload"));
        let valid = match verify_signed_update_pack_file(&raw_json, &cfg.server_version, lic_p, &keys) {
            Ok(v) => v,
            Err((code, reason)) => {
                state.db.log_audit(&user.username, "admin", "import_update_failed", &format!("{code}: {reason}"));
                return api_error(StatusCode::BAD_REQUEST, code, "staff", &[], Some(json!({ "detail": reason })));
            }
        };
        let pre_bak = state.db.create_encrypted_backup("pre_upgrade").unwrap_or(json!({}));
        let bak_name = pre_bak["filename"].as_str().unwrap_or("").to_string();
        let prev_ver = cfg.server_version.clone();
        let prev_cv = cfg.client_version.clone();
        let prev_cur = cfg.curriculum_version_label.clone();
        let p = &valid["payload"];
        if p.get("simulate_failure").and_then(|v| v.as_bool()).unwrap_or(false) {
            state.db.with_conn(|c| {
                let _ = c.execute(
                    "UPDATE server_config SET server_version = ?1, client_version = ?2, curriculum_version_label = ?3 WHERE id = 1",
                    params![&prev_ver, &prev_cv, &prev_cur],
                );
            });
            state.db.log_audit(&user.username, "admin", "upgrade_rollback", &format!("升级失败已自动回滚至 {prev_ver}（E404）"));
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "E404",
                "staff",
                &[],
                Some(json!({ "rolled_back_to": prev_ver, "backup_filename": bak_name })),
            );
        }
        let next_ver = p["version"].as_str().unwrap_or(&prev_ver);
        let next_cv = p["client_version"].as_str().unwrap_or(&prev_cv);
        let next_cur = p["curriculum_version_label"].as_str().unwrap_or(&prev_cur);
        state.db.with_conn(|c| {
            let _ = c.execute(
                "UPDATE server_config SET server_version = ?1, client_version = ?2, curriculum_version_label = ?3 WHERE id = 1",
                params![next_ver, next_cv, next_cur],
            );
        });
        let active_running: bool = state.db.with_conn(|c| {
            c.query_row("SELECT 1 FROM sessions WHERE status = 'active' LIMIT 1", [], |r| r.get::<_, i64>(0))
                .optional()
                .ok()
                .flatten()
                .is_some()
        });
        state.db.log_audit(&user.username, "admin", "import_update", &format!("成功升级至 {next_ver}（已先备份 {bak_name}）"));
        return Json(json!({
            "ok": true,
            "kind": "update",
            "update": p,
            "backup_filename": bak_name,
            "deferred_until_class_end": active_running,
        }))
        .into_response();
    }

    let valid = match verify_signed_course_pack_file(&raw_json, &cfg.runtime_version, &keys) {
        Ok(v) => v,
        Err((code, reason)) => {
            state.db.log_audit(&user.username, "admin", "import_pack_failed", &format!("{code}: {reason}"));
            return api_error(StatusCode::BAD_REQUEST, code, "staff", &[], Some(json!({ "detail": reason })));
        }
    };
    let m = &valid["manifest"];
    let pid = m["pack_id"].as_str().unwrap_or("");
    let ver = m["version"].as_str().unwrap_or("");
    let name = m["name"].as_str().unwrap_or(pid);
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(pack_id) DO UPDATE SET version = excluded.version, manifest_json = excluded.manifest_json, imported_at = excluded.imported_at",
            params![pid, ver, m.to_string(), &now],
        );
    });
    let is_auth = state.db.get_authorized_pack_ids().contains(pid);
    state.db.log_audit(&user.username, "admin", "import_pack", &format!("导入课程包 {name} ({ver})，授权状态：{}", if is_auth { "已开通" } else { "待导入授权" }));
    Json(json!({
        "ok": true,
        "kind": "course_pack",
        "manifest": m,
        "authorized": is_auth,
        "note": if is_auth { "课程包已开通，教师端立即可选用。" } else { "课程包文件已导入，但当前学校授权尚未开通此包，导入对应授权后即可解锁使用。" },
    }))
    .into_response()
}

async fn list_teachers(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin"]) {
        return r;
    }
    let teachers: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT uid, username, display_name, active, failed_attempts, locked_until, created_at, updated_at FROM users WHERE role = 'teacher' ORDER BY created_at ASC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "uid": r.get::<_, String>(0)?, "username": r.get::<_, String>(1)?, "display_name": r.get::<_, String>(2)?,
                        "active": r.get::<_, i64>(3)?, "failed_attempts": r.get::<_, i64>(4)?, "locked_until": r.get::<_, Option<String>>(5)?,
                        "created_at": r.get::<_, String>(6)?, "updated_at": r.get::<_, String>(7)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    let max_acc = state
        .db
        .get_current_license()
        .and_then(|l| l.pointer("/payload/teacher_accounts").and_then(|v| v.as_i64()))
        .unwrap_or(1);
    Json(json!({ "ok": true, "teachers": teachers, "max_accounts": max_acc })).into_response()
}

async fn create_teacher(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let max_acc = state
        .db
        .get_current_license()
        .and_then(|l| l.pointer("/payload/teacher_accounts").and_then(|v| v.as_i64()))
        .unwrap_or(1);
    let active_cnt: i64 = state.db.with_conn(|c| {
        c.query_row("SELECT COUNT(*) FROM users WHERE role = 'teacher' AND active = 1", [], |r| r.get(0)).unwrap_or(0)
    });
    if active_cnt >= max_acc {
        return api_error(StatusCode::FORBIDDEN, "E108", "staff", &[], None);
    }
    let uname = body.get("username").and_then(|v| v.as_str()).unwrap_or("").trim();
    let dname = body.get("display_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    let pw = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    if uname.is_empty() || dname.is_empty() || pw.len() < 6 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请填写账号、姓名与至少 6 位密码" }))).into_response();
    }
    let dup: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM users WHERE username = ?1", params![uname], |r| r.get::<_, i64>(0)).optional().ok().flatten().is_some()
    });
    if dup {
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "该登录账号已存在" }))).into_response();
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let uid = format!("usr_t_{}", Utc::now().timestamp_millis());
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?1, ?2, ?3, 'teacher', ?4, 1, ?5, ?5)",
            params![&uid, uname, dname, hash_password(pw), &now],
        );
    });
    state.db.log_audit(&user.username, "admin", "create_teacher", &format!("创建教师账号：{uname}"));
    Json(json!({ "ok": true, "uid": uid })).into_response()
}

async fn update_teacher(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(uid): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let exists: bool = state.db.with_conn(|c| {
        c.query_row("SELECT 1 FROM users WHERE uid = ?1 AND role = 'teacher'", params![&uid], |r| r.get::<_, i64>(0)).optional().ok().flatten().is_some()
    });
    if !exists {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "教师账号不存在" }))).into_response();
    }
    if body.get("active").and_then(|v| v.as_bool()) == Some(true) {
        let max_acc = state
            .db
            .get_current_license()
            .and_then(|l| l.pointer("/payload/teacher_accounts").and_then(|v| v.as_i64()))
            .unwrap_or(1);
        let active_cnt: i64 = state.db.with_conn(|c| {
            c.query_row("SELECT COUNT(*) FROM users WHERE role = 'teacher' AND active = 1 AND uid != ?1", params![&uid], |r| r.get(0)).unwrap_or(0)
        });
        if active_cnt >= max_acc {
            return api_error(StatusCode::FORBIDDEN, "E108", "staff", &[], None);
        }
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if let Some(active) = body.get("active").and_then(|v| v.as_bool()) {
        state.db.with_conn(|c| {
            let _ = c.execute("UPDATE users SET active = ?1, updated_at = ?2 WHERE uid = ?3 AND role = 'teacher'", params![if active { 1 } else { 0 }, &now, &uid]);
        });
    }
    if let Some(pw) = body.get("reset_password").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if pw.len() < 6 {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "密码至少 6 位" }))).into_response();
        }
        state.db.with_conn(|c| {
            let _ = c.execute(
                "UPDATE users SET password_hash = ?1, failed_attempts = 0, locked_until = NULL, updated_at = ?2 WHERE uid = ?3 AND role = 'teacher'",
                params![hash_password(pw), &now, &uid],
            );
        });
    }
    state.db.log_audit(&user.username, "admin", "update_teacher", &format!("更新教师账号 {uid}"));
    Json(json!({ "ok": true })).into_response()
}

async fn list_seats(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let cfg = state.db.get_config();
    let mut online_agents: Vec<i64> = state.get_online_agent_seats().into_iter().collect();
    online_agents.sort();
    let seats: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT seat_no, mac_address, ip_address, device_token, binding_source, label, last_seen_at, client_version, cache_synced FROM seat_registry ORDER BY seat_no ASC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    let sno: i64 = r.get(0)?;
                    let mac: Option<String> = r.get(1)?;
                    let ip: Option<String> = r.get(2)?;
                    let dt: Option<String> = r.get(3)?;
                    let bs: Option<String> = r.get(4)?;
                    let src = bs.unwrap_or_else(|| if ip.is_some() { "ip" } else if mac.is_some() { "mac" } else { "browser" }.to_string());
                    Ok(json!({
                        "seat_no": sno,
                        "mac_address": mac,
                        "ip_address": ip,
                        "device_token": if dt.is_some() { json!("已绑定浏览器") } else { Value::Null },
                        "binding_source": src,
                        "label": r.get::<_, Option<String>>(5)?,
                        "last_seen_at": r.get::<_, Option<String>>(6)?,
                        "client_version": r.get::<_, Option<String>>(7)?,
                        "cache_synced": r.get::<_, i64>(8)? != 0,
                        "agent_online": online_agents.contains(&sno),
                        "version_mismatch": false,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    Json(json!({
        "ok": true,
        "server_client_version": cfg.client_version,
        "seat_capacity": state.db.get_seat_capacity(),
        "lab_seat_claim_mode": cfg.lab_seat_claim_mode,
        "online_agents_count": online_agents.len(),
        "online_agent_seats": online_agents,
        "seats": seats,
    }))
    .into_response()
}

async fn download_lab_policy_kit(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    let lan_ips = get_lan_ip_addresses();
    let default_url = q
        .server_url
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| if !cfg.network_address.contains("127.0.0.1") && !cfg.network_address.is_empty() { Some(cfg.network_address.clone()) } else { None })
        .unwrap_or_else(|| format!("http://{}:8780", lan_ips.first().map(|s| s.as_str()).unwrap_or("127.0.0.1")));

    let mut files = HashMap::new();
    let expected: [(&str, &str); 5] = [
        ("apply-lab-policy.ps1", include_str!("../../../../../../deploy/windows/apply-lab-policy.ps1")),
        ("revert-lab-policy.ps1", include_str!("../../../../../../deploy/windows/revert-lab-policy.ps1")),
        ("verify-lab-policy.ps1", include_str!("../../../../../../deploy/windows/verify-lab-policy.ps1")),
        ("kiosk-shell-launcher.xml", include_str!("../../../../../../deploy/windows/kiosk-shell-launcher.xml")),
        ("README.md", include_str!("../../../../../../deploy/windows/README.md")),
    ];
    for dir in ["deploy/windows", "../../deploy/windows", "../../../deploy/windows"] {
        let p = std::path::Path::new(dir);
        if p.exists() {
            for (fname, _) in expected {
                if let Ok(content) = fs::read_to_string(p.join(fname)) {
                    files.insert(fname.to_string(), content);
                }
            }
            break;
        }
    }
    for (fname, embedded) in expected {
        files.entry(fname.to_string()).or_insert_with(|| embedded.to_string());
    }
    match build_lab_policy_kit_zip(&default_url, &cfg.school_name, &cfg.venue_name, &files) {
        Ok(buf) => {
            state.db.log_audit(&user.username, &user.role, "download_lab_policy_kit", &format!("下载 Windows 机房系统级策略部署包（服务器地址 {default_url}）"));
            let mut h = HeaderMap::new();
            h.insert(header::CONTENT_TYPE, "application/zip".parse().unwrap());
            h.insert(header::CONTENT_DISPOSITION, r#"attachment; filename="YQ-Arena-OS-Windows-Lab-Policy-Kit.zip""#.parse().unwrap());
            (h, buf).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

async fn toggle_lab_claim_mode(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let enabled = body.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    state.db.with_conn(|c| {
        let _ = c.execute("UPDATE server_config SET lab_seat_claim_mode = ?1 WHERE id = 1", params![if enabled { 1 } else { 0 }]);
    });
    state.db.log_audit(&user.username, &user.role, "toggle_lab_claim_mode", &format!("{}机房浏览器认座模式", if enabled { "开启" } else { "关闭" }));
    Json(json!({ "ok": true, "lab_seat_claim_mode": enabled })).into_response()
}

async fn batch_ip_seats(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let prefix = body.get("ip_prefix").and_then(|v| v.as_str()).unwrap_or("192.168.10.").trim();
    let start_host = body.get("start_host").and_then(|v| v.as_i64()).unwrap_or(101);
    let count = body.get("count").and_then(|v| v.as_i64()).unwrap_or_else(|| state.db.get_seat_capacity());
    let re = Regex::new(r"^(\d{1,3}\.){3}$").unwrap();
    if !re.is_match(prefix) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "网段前缀格式应如 192.168.10." }))).into_response();
    }
    let max_s = catalog().max_student_seats;
    if !(1..=250).contains(&start_host) || count < 1 || count > max_s || start_host + count - 1 > 254 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("起始主机号与座位数量超出 IPv4 网段范围（最多 {max_s} 席）") }))).into_response();
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let cv = state.db.get_config().client_version;
    state.db.with_conn(|c| {
        for i in 1..=count {
            let _ = c.execute(
                "INSERT INTO seat_registry (seat_no, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?1, ?2, 'ip', ?3, ?4, ?5, 1) ON CONFLICT(seat_no) DO UPDATE SET ip_address = excluded.ip_address, binding_source = 'ip', last_seen_at = excluded.last_seen_at",
                params![i, format!("{prefix}{}", start_host + i - 1), format!("{i:02} 号机位"), &now, &cv],
            );
        }
    });
    let range = format!("{prefix}{start_host} ~ {prefix}{}", start_host + count - 1);
    state.db.log_audit(&user.username, &user.role, "batch_ip_seats", &format!("一键按固定 IP 段生成 1–{count} 号机位（{range}）"));
    Json(json!({ "ok": true, "count": count, "range": range })).into_response()
}

async fn update_seats(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let items: Vec<Value> = if let Some(b) = body.get("batch").and_then(|v| v.as_array()) {
        b.clone()
    } else if body.get("seat_no").is_some() {
        vec![body.clone()]
    } else {
        vec![]
    };
    if items.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请提供有效的机位登记信息" }))).into_response();
    }
    let max_s = catalog().max_student_seats;
    for it in &items {
        let sno = it.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
        if sno < 1 || sno > max_s {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("无效座位号：{sno}（应为 1–{max_s} 整数）") }))).into_response();
        }
    }
    let clear_tok = body.get("clear_browser_token").and_then(|v| v.as_bool()).unwrap_or(false);
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let cv = state.db.get_config().client_version;
    let res: Result<(), rusqlite::Error> = state.db.with_conn(|c| {
        for it in &items {
            let sno = it["seat_no"].as_i64().unwrap();
            let mac = it.get("mac_address").and_then(|v| v.as_str()).map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty());
            let ip = it.get("ip_address").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let src = if ip.is_some() { "ip" } else if mac.is_some() { "mac" } else { "browser" };
            let explicit_label = it.get("label").and_then(|v| v.as_str()).map(|s| s.trim().to_string());
            let label = explicit_label.clone().unwrap_or_else(|| format!("{sno:02} 号机位"));
            c.execute(
                "INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1) ON CONFLICT(seat_no) DO UPDATE SET mac_address = COALESCE(excluded.mac_address, seat_registry.mac_address), ip_address = excluded.ip_address, binding_source = excluded.binding_source, label = COALESCE(?8, seat_registry.label)",
                params![sno, mac.as_deref(), ip.as_deref(), src, &label, &now, &cv, explicit_label.as_deref()],
            )?;
            if clear_tok {
                let _ = c.execute("UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?1", params![sno]);
            }
        }
        Ok(())
    });
    if res.is_err() {
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "网卡地址或 IP 已被其他机位登记" }))).into_response();
    }
    state.db.log_audit(&user.username, &user.role, "update_seat_registry", &format!("更新 {} 条机位 IP/MAC 登记", items.len()));
    Json(json!({ "ok": true })).into_response()
}

async fn export_seats_csv(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let lines: Vec<String> = state.db.with_conn(|c| {
        let mut out = vec!["座位号,固定内网IP,认座方式,网卡MAC地址(可选),备注,版本".to_string()];
        if let Ok(mut stmt) = c.prepare("SELECT seat_no, ip_address, binding_source, mac_address, label, client_version FROM seat_registry ORDER BY seat_no ASC") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok([
                    r.get::<_, i64>(0)?.to_string(),
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "ip".to_string()),
                    r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                ])
            }) {
                for cols in rows.flatten() {
                    out.push(cols.iter().map(|s| escape_csv_cell(s)).collect::<Vec<_>>().join(","));
                }
            }
        }
        out
    });
    let mut h = HeaderMap::new();
    h.insert(header::CONTENT_TYPE, "text/csv; charset=utf-8".parse().unwrap());
    h.insert(header::CONTENT_DISPOSITION, r#"attachment; filename="seat_registry.csv""#.parse().unwrap());
    (h, format!("\u{FEFF}{}", lines.join("\r\n")).into_bytes()).into_response()
}

async fn list_backups(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let backups: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT backup_id, filename, size_bytes, kind, status, created_at FROM backups ORDER BY created_at DESC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "backup_id": r.get::<_, String>(0)?, "filename": r.get::<_, String>(1)?,
                        "size_bytes": r.get::<_, i64>(2)?, "kind": r.get::<_, String>(3)?,
                        "status": r.get::<_, String>(4)?, "created_at": r.get::<_, String>(5)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    Json(json!({ "ok": true, "backups": backups, "retention_days": 30 })).into_response()
}

async fn create_backup(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    match state.db.create_encrypted_backup("manual") {
        Ok(b) => {
            state.db.log_audit(&user.username, &user.role, "create_backup", &format!("手动创建加密备份 {}", b["filename"].as_str().unwrap_or("")));
            Json(json!({ "ok": true, "backup": b })).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

async fn download_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(filename): Path<String>,
    Query(q): Query<AdminQ>,
) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let safe = std::path::Path::new(&filename).file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !safe.ends_with(".yqbak") || safe.starts_with('.') {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "仅允许下载 .yqbak 加密备份文件" }))).into_response();
    }
    let full = state.db.backup_dir().join(safe);
    let Ok(bytes) = fs::read(&full) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "备份文件不存在" }))).into_response();
    };
    state.db.log_audit(&user.username, &user.role, "export_backup", &format!("导出加密备份至 U 盘：{safe}"));
    let mut h = HeaderMap::new();
    h.insert(header::CONTENT_TYPE, "application/octet-stream".parse().unwrap());
    h.insert(header::CONTENT_DISPOSITION, format!(r#"attachment; filename="{safe}""#).parse().unwrap());
    (h, bytes).into_response()
}

async fn export_master_key(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    state.db.log_audit(&user.username, &user.role, "export_master_key", "导出数据库加密主密钥备份");
    let payload = serde_json::to_string_pretty(&json!({
        "format": "yq-master-key-v1",
        "server_serial": cfg.server_serial,
        "exported_at": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        "master_key_hex": cfg.master_key_hex,
        "warning": "请妥善保存在离线 U 盘或保险柜中，换机恢复加密备份时必须使用此密钥。",
    }))
    .unwrap_or_default();
    let mut h = HeaderMap::new();
    h.insert(header::CONTENT_TYPE, "application/json; charset=utf-8".parse().unwrap());
    h.insert(header::CONTENT_DISPOSITION, format!(r#"attachment; filename="yq_master_key_{}.json""#, cfg.server_serial).parse().unwrap());
    (h, payload).into_response()
}

async fn restore_backup(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let ctype = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    let mut blob: Option<Vec<u8>> = None;
    let mut key_hex: Option<String> = None;

    if ctype.starts_with("multipart/") {
        use axum::extract::FromRequest;
        let Ok(mut mp) = Multipart::from_request(req, &state).await else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的上传数据" }))).into_response();
        };
        while let Ok(Some(f)) = mp.next_field().await {
            let name = f.name().unwrap_or("").to_string();
            let is_file = f.file_name().is_some();
            if is_file {
                if let Ok(bytes) = f.bytes().await {
                    blob = Some(bytes.to_vec());
                }
            } else if name == "master_key_hex" {
                if let Ok(txt) = f.text().await {
                    let t = txt.trim();
                    if !t.is_empty() {
                        key_hex = Some(t.to_string());
                    }
                }
            }
        }
    } else {
        let Ok(bytes): Result<Bytes, _> = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024).await else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "读取请求体失败" }))).into_response();
        };
        let b: Value = serde_json::from_slice(&bytes).unwrap_or(json!({}));
        key_hex = b.get("master_key_hex").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        if let Some(fname) = b.get("filename").and_then(|v| v.as_str()) {
            let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("");
            blob = fs::read(state.db.backup_dir().join(safe)).ok();
        } else if let Some(b64) = b.get("base64").and_then(|v| v.as_str()) {
            blob = B64.decode(b64).ok();
        }
    }
    let Some(data) = blob else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请提供 .yqbak 加密备份文件" }))).into_response();
    };
    if let Err(e) = state.db.restore_from_encrypted_backup(&data, key_hex.as_deref()) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("恢复失败：{e}") }))).into_response();
    }
    {
        let mut t = state.trackers.lock().unwrap();
        t.active_seat_claims.clear();
        t.running_seats_by_session.clear();
    }
    state.db.log_audit(&user.username, &user.role, "restore_backup", "从加密备份成功恢复数据库");
    Json(json!({ "ok": true, "message": "数据库已成功恢复" })).into_response()
}

async fn export_diagnostics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    let lic = state.db.get_current_license();
    let lic_sum = lic.as_ref().and_then(|l| l.get("payload")).map(|p| {
        let packs: Vec<Value> = p["packs"]
            .as_array()
            .map(|a| a.iter().map(|x| x["pack_id"].clone()).collect())
            .unwrap_or_default();
        json!({
            "license_id": p["license_id"],
            "tier": p["tier"],
            "student_seats": p["student_seats"],
            "teacher_accounts": p["teacher_accounts"],
            "packs": packs,
            "service_end_date": p["service_end_date"],
        })
    }).unwrap_or(Value::Null);
    let logs: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT id, actor, role, action, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 500")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?, "actor": r.get::<_, String>(1)?, "role": r.get::<_, String>(2)?,
                        "action": r.get::<_, String>(3)?, "detail": r.get::<_, String>(4)?, "created_at": r.get::<_, String>(5)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    let seats: Vec<Value> = state.db.with_conn(|c| {
        c.prepare("SELECT seat_no, mac_address, client_version FROM seat_registry ORDER BY seat_no ASC")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "seat_no": r.get::<_, i64>(0)?, "mac_address": r.get::<_, Option<String>>(1)?, "client_version": r.get::<_, Option<String>>(2)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    });
    let uptime_s = START_TIME.get().map(|t| t.elapsed().as_secs()).unwrap_or(0);
    let server_info = json!({
        "server_serial": cfg.server_serial,
        "server_version": cfg.server_version,
        "runtime_version": cfg.runtime_version,
        "client_version": cfg.client_version,
        "curriculum_version_label": cfg.curriculum_version_label,
        "venue_name": cfg.venue_name,
        "runtime_engine": "rust-axum",
        "platform": std::env::consts::OS,
        "uptime_s": uptime_s,
    });
    let metrics = state.db.compute_anonymized_metrics();
    let forbidden = state.db.get_all_student_sensitive_strings();
    match build_diagnostic_zip(&server_info, &lic_sum, &metrics, &Value::Array(logs), &Value::Array(seats), &forbidden) {
        Ok(zip) => {
            state.db.log_audit(&user.username, &user.role, "export_diagnostics", "导出脱敏诊断包 (.zip)");
            let mut h = HeaderMap::new();
            h.insert(header::CONTENT_TYPE, "application/zip".parse().unwrap());
            h.insert(header::CONTENT_DISPOSITION, format!(r#"attachment; filename="yq_diagnostics_{}.zip""#, cfg.server_serial).parse().unwrap());
            (h, zip).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

async fn toggle_remote_support(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let enabled = body.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if enabled {
        let today = &now[..10];
        if let Some(lic) = state.db.get_current_license() {
            let service_end = lic.pointer("/payload/service_end_date").and_then(|v| v.as_str()).unwrap_or("");
            if !service_end.is_empty() && service_end < today {
                return api_error(StatusCode::FORBIDDEN, "E403", "staff", &[], None);
            }
        }
    }
    let hours = body.get("duration_hours").and_then(|v| v.as_f64()).filter(|n| n.is_finite()).unwrap_or(2.0).clamp(1.0, 24.0);
    let expires_at = if enabled {
        Some((Utc::now() + Duration::seconds((hours * 3600.0) as i64)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
    } else {
        None
    };
    let purpose = if enabled {
        Some(
            body.get("purpose")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("经学校书面/口头同意的故障排查")
                .to_string(),
        )
    } else {
        None
    };
    state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE server_config SET remote_support_enabled = ?1, remote_support_expires_at = ?2, remote_support_purpose = ?3 WHERE id = 1",
            params![if enabled { 1 } else { 0 }, expires_at.as_deref(), purpose.as_deref()],
        );
        let _ = c.execute(
            "INSERT INTO remote_support_logs (action, actor, purpose, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![if enabled { "enable" } else { "disable" }, &user.username, purpose.as_deref(), expires_at.as_deref(), &now],
        );
    });
    state.db.log_audit(
        &user.username,
        &user.role,
        "remote_support",
        &if enabled {
            format!("临时开启远程支持 {hours} 小时（{}）", purpose.as_deref().unwrap_or(""))
        } else {
            "关闭远程支持通道".to_string()
        },
    );
    Json(json!({ "ok": true, "enabled": enabled, "expires_at": expires_at, "purpose": purpose })).into_response()
}

async fn get_logs(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let (audit_logs, remote_logs) = state.db.with_conn(|c| {
        let a: Vec<Value> = c
            .prepare("SELECT id, actor, role, action, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 200")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?, "actor": r.get::<_, String>(1)?, "role": r.get::<_, String>(2)?,
                        "action": r.get::<_, String>(3)?, "detail": r.get::<_, String>(4)?, "created_at": r.get::<_, String>(5)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        let rl: Vec<Value> = c
            .prepare("SELECT id, action, actor, purpose, expires_at, created_at FROM remote_support_logs ORDER BY id DESC LIMIT 50")
            .and_then(|mut s| {
                s.query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?, "action": r.get::<_, String>(1)?, "actor": r.get::<_, String>(2)?,
                        "purpose": r.get::<_, Option<String>>(3)?, "expires_at": r.get::<_, Option<String>>(4)?,
                        "created_at": r.get::<_, String>(5)?,
                    }))
                })
                .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default();
        (a, rl)
    });
    Json(json!({ "ok": true, "retention_months": 6, "audit_logs": audit_logs, "remote_support_logs": remote_logs })).into_response()
}

async fn get_metrics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let data = state.db.compute_anonymized_metrics();
    if q.download.as_deref() == Some("1") {
        state.db.log_audit(&user.username, &user.role, "export_metrics", "导出脱敏运行与教学指标 JSON");
        let mut h = HeaderMap::new();
        h.insert(header::CONTENT_TYPE, "application/json; charset=utf-8".parse().unwrap());
        h.insert(header::CONTENT_DISPOSITION, r#"attachment; filename="yq_metrics_anonymized.json""#.parse().unwrap());
        return (h, serde_json::to_string_pretty(&data).unwrap_or_default()).into_response();
    }
    Json(json!({ "ok": true, "metrics": data })).into_response()
}

async fn delete_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(student_no): Path<String>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
        return r;
    }
    let (deleted, r_runs, r_works, r_evals, r_helps) = state.db.delete_student_completely(student_no.trim());
    if !deleted {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "未找到该学号对应的学生记录" }))).into_response();
    }
    Json(json!({
        "ok": true,
        "deleted": true,
        "removedRuns": r_runs,
        "removedWorks": r_works,
        "removedEvals": r_evals,
        "removedHelps": r_helps,
        "backup_note": "数据库中已无该学号及关联作品、记录与档案；本机加密备份中的副本将随 30 天保留期滚动删除。",
    }))
    .into_response()
}

async fn search_students(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        return r;
    }
    let kw = q.q.unwrap_or_default().trim().to_string();
    let rows: Vec<(String, String, String, String, String)> = state.db.with_conn(|c| {
        c.prepare("SELECT s.student_no, s.name_enc, s.class_id, c.name, c.semester FROM students s JOIN classes c ON s.class_id = c.class_id ORDER BY s.student_no ASC")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map(|x| x.flatten().collect()))
            .unwrap_or_default()
    });
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(no, enc, cid, cname, sem)| {
            let name = state.db.decrypt_student_name(&enc);
            (no, name, cid, cname, sem)
        })
        .filter(|(no, name, _, cname, _)| kw.is_empty() || no.contains(&kw) || name.contains(&kw) || cname.contains(&kw))
        .map(|(no, name, cid, cname, sem)| json!({ "student_no": no, "name": name, "class_id": cid, "class_name": cname, "semester": sem }))
        .collect();
    Json(json!({ "ok": true, "students": list })).into_response()
}

async fn post_telemetry(State(state): State<AppState>, Json(body): Json<Value>) -> Json<Value> {
    if let Some(ev) = body.get("event_type").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        state.db.with_conn(|c| {
            let _ = c.execute(
                "INSERT INTO telemetry_events (seat_no, event_type, value_num, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    body.get("seat_no").and_then(|v| v.as_i64()),
                    ev,
                    body.get("value_num").and_then(|v| v.as_f64()),
                    body.get("detail").and_then(|v| v.as_str()),
                    &now,
                ],
            );
        });
    }
    Json(json!({ "ok": true }))
}

async fn training_jobs_stub() -> Response {
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(json!({
            "ok": false,
            "code": "PHASE2_RESERVED",
            "interface": "IF-31",
            "message": "训练任务队列为二期（职教实训室/高校实验室训练服务器）预留接口，一期暂未实现。",
            "schema_valid": false,
        })),
    )
        .into_response()
}
