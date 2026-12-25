use super::read_json_or_multipart;
use crate::cloud_control::{validate_hq_api_url, DEFAULT_OFFICIAL_HQ_API_URL};
use crate::crypto::{
    verify_signed_course_pack_file, verify_signed_license_file, verify_signed_update_pack_file,
};
use crate::state::{api_error, AppState};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::fs;

pub(super) async fn import_license(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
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
        let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let full = state.db.sample_dir.join(&safe);
        let loaded = tokio::task::spawn_blocking(move || {
            fs::read_to_string(&full).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok())
        })
        .await
        .ok()
        .flatten();
        match loaded {
            Some(v) => raw_json = v,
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
    if state.db.apply_verified_license(&valid, None).is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "授权未保存，请稍后重试" }))).into_response();
    }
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

pub(super) async fn apply_license_online(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let (status, resp) = state.cloud_control.submit_license_application(body, &user.username).await;
    (status, Json(resp)).into_response()
}

pub(super) async fn get_license_apply_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
        return r;
    }
    let (status, resp) = state.cloud_control.get_license_application_status().await;
    (status, Json(resp)).into_response()
}

pub(super) async fn get_cloud_config(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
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

pub(super) async fn put_cloud_config(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let current_cfg = state.db.get_cloud_config();
    let sync_enabled = body.get("hq_sync_enabled").and_then(|v| v.as_bool());
    // P0-3: While cloud_locked is active, refuse changing hq_api_url or disabling hq_sync_enabled
    if state.cloud_control.get_state().locked {
        let trying_change_url = body.get("hq_api_url").is_some_and(|raw_val| {
            let incoming = raw_val
                .as_str()
                .map(|s| s.trim().trim_end_matches('/'))
                .unwrap_or("");
            incoming != current_cfg.hq_api_url.as_str()
        });
        let trying_disable_sync = sync_enabled == Some(false);
        if trying_change_url || trying_disable_sync {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "ok": false,
                    "code": "E410",
                    "message": "当前节点处于总部远程锁定状态，禁止修改总部地址或关闭联网同步",
                })),
            )
                .into_response();
        }
    }
    let mut url_patch: Option<Option<String>> = None;
    if let Some(raw_val) = body.get("hq_api_url") {
        if raw_val.is_null() || raw_val.as_str().unwrap_or("").trim().is_empty() {
            url_patch = Some(Some(String::new()));
        } else {
            let raw = raw_val.as_str().unwrap_or("");
            match validate_hq_api_url(raw, state.db.production_mode) {
                Ok(valid_url) => {
                    url_patch = Some(Some(valid_url));
                }
                Err(msg) => {
                    return (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "ok": false, "message": msg })),
                    )
                        .into_response();
                }
            }
        }
    }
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

pub(super) async fn import_pack(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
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
        let safe = std::path::Path::new(fname).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let full = state.db.sample_dir.join(&safe);
        let loaded = tokio::task::spawn_blocking(move || {
            fs::read_to_string(&full).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok())
        })
        .await
        .ok()
        .flatten();
        match loaded {
            Some(v) => raw_json = v,
            None => return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "示例授权文件不存在" }))).into_response(),
        }
    }
    let cfg = state.db.get_config();
    // P0-LIC-2: Course packs and update packs MUST be verified ONLY against the vendor root public key
    let keys = state.db.get_vendor_root_public_keys();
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
        let db_for_bak = state.db.clone();
        let pre_bak = match tokio::task::spawn_blocking(move || db_for_bak.create_encrypted_backup("pre_upgrade"))
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r)
        {
            Ok(v) => v,
            Err(err) => {
                state.db.log_audit(
                    &user.username,
                    "admin",
                    "import_update_failed",
                    &format!("升级前自动加密备份失败，已中止更新包导入：{err}"),
                );
                if err.contains("请勿并发重复操作") {
                    return (
                        StatusCode::CONFLICT,
                        Json(json!({
                            "ok": false,
                            "code": "RESTORE_IN_PROGRESS",
                            "message": format!("升级前自动加密备份失败，已中止更新包导入：{err}"),
                        })),
                    )
                        .into_response();
                }
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({
                        "ok": false,
                        "message": format!("升级前自动加密备份失败，已中止更新包导入：{err}"),
                    })),
                )
                    .into_response();
            }
        };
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
            state.db.set_cached_server_version(&prev_ver);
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
        state.db.set_cached_server_version(next_ver);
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

