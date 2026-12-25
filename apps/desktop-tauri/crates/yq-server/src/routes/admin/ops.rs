use super::{AdminQ, START_TIME};
use crate::db::backup::{is_valid_backup_filename, BackupRestoreError};
use crate::exports::build_diagnostic_zip;
use crate::state::{
    api_error, content_disposition_attachment, extract_client_ip, AppState, TelemetryRateWindow,
    MAX_TELEMETRY_RATE_ENTRIES, TELEMETRY_RATE_MAX_PER_WINDOW, TELEMETRY_RATE_WINDOW_MS,
};
use axum::body::Bytes;
use axum::extract::{ConnectInfo, Multipart, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration, Utc};
use rusqlite::params;
use serde_json::{json, Value};
use std::fs;
use std::net::SocketAddr;

pub(super) async fn list_backups(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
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

pub(super) async fn create_backup(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let db = state.db.clone();
    let res = tokio::task::spawn_blocking(move || db.create_encrypted_backup("manual"))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(b) => {
            state.db.log_audit(&user.username, &user.role, "create_backup", &format!("手动创建加密备份 {}", b["filename"].as_str().unwrap_or("")));
            Json(json!({ "ok": true, "backup": b })).into_response()
        }
        Err(e) if e.contains("请勿并发重复操作") => (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "code": "RESTORE_IN_PROGRESS", "message": e })),
        )
            .into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

pub(super) async fn download_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(filename): Path<String>,
    Query(q): Query<AdminQ>,
) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    if !is_valid_backup_filename(&filename) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "仅允许下载有效的 .yqbak 加密备份文件" }))).into_response();
    }
    let full = state.db.backup_dir().join(&filename);
    let bytes_res = tokio::task::spawn_blocking(move || fs::read(&full)).await;
    let Ok(Ok(bytes)) = bytes_res else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "备份文件不存在" }))).into_response();
    };
    state.db.log_audit(&user.username, &user.role, "export_backup", &format!("导出加密备份至 U 盘：{filename}"));
    let mut h = HeaderMap::new();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    h.insert(header::CONTENT_DISPOSITION, content_disposition_attachment(&filename));
    (h, bytes).into_response()
}

pub(super) async fn export_master_key(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin"]) {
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
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    h.insert(
        header::CONTENT_DISPOSITION,
        content_disposition_attachment(&format!("yq_master_key_{}.json", cfg.server_serial)),
    );
    (h, payload).into_response()
}

pub(super) async fn restore_backup(State(state): State<AppState>, headers: HeaderMap, req: Request) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    // P0-3: Reject backup restore with 403 E410 while HQ cloud lockdown is active
    let cloud = state.cloud_control.get_state();
    if cloud.locked {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "ok": false,
                "code": "E410",
                "message": cloud.lock_reason.unwrap_or_else(|| "当前节点处于总部远程锁定状态，禁止执行备份恢复".to_string()),
            })),
        )
            .into_response();
    }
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
            if !is_valid_backup_filename(fname) {
                return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的备份文件名" }))).into_response();
            }
            let full = state.db.backup_dir().join(fname);
            blob = tokio::task::spawn_blocking(move || fs::read(full))
                .await
                .ok()
                .and_then(|r| r.ok());
        } else if let Some(b64) = b.get("base64").and_then(|v| v.as_str()) {
            blob = B64.decode(b64).ok();
        }
    }
    let Some(data) = blob else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请提供 .yqbak 加密备份文件" }))).into_response();
    };
    let db = state.db.clone();
    let restore_res = tokio::task::spawn_blocking(move || {
        db.restore_from_encrypted_backup(&data, key_hex.as_deref())
    })
    .await
    .map_err(|e| BackupRestoreError::Invalid(e.to_string()))
    .and_then(|r| r);
    match restore_res {
        Ok(()) => {}
        Err(BackupRestoreError::InProgress) => {
            return (
                StatusCode::CONFLICT,
                Json(json!({
                    "ok": false,
                    "code": "RESTORE_IN_PROGRESS",
                    "message": "正在执行加密备份恢复，请勿并发重复操作",
                })),
            )
                .into_response();
        }
        Err(BackupRestoreError::CloudLocked(msg)) => {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "code": "E410", "message": msg })),
            )
                .into_response();
        }
        Err(BackupRestoreError::SecurityViolation(msg)) => {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "code": "E408", "message": msg })),
            )
                .into_response();
        }
        Err(BackupRestoreError::Invalid(msg)) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "message": format!("恢复失败：{msg}") })),
            )
                .into_response();
        }
    }
    state.disconnect_all_ws();
    state.clear_all_trackers();
    state.cloud_control.reload_from_db_async().await;
    state.db.log_audit(&user.username, &user.role, "restore_backup", "从加密备份成功恢复数据库");
    Json(json!({ "ok": true, "message": "数据库已成功恢复" })).into_response()
}

pub(super) async fn export_diagnostics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let db = state.db.clone();
    let serial_for_name = db.get_config().server_serial;
    let build_res = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let cfg = db.get_config();
        let lic = db.get_current_license();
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
        let logs: Vec<Value> = db.with_conn(|c| {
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
        let seats: Vec<Value> = db.with_conn(|c| {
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
        let metrics = db.compute_anonymized_metrics();
        let forbidden = db.get_all_student_sensitive_strings();
        build_diagnostic_zip(&server_info, &lic_sum, &metrics, &Value::Array(logs), &Value::Array(seats), &forbidden)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match build_res {
        Ok(zip) => {
            state.db.log_audit(&user.username, &user.role, "export_diagnostics", "导出脱敏诊断包 (.zip)");
            let mut h = HeaderMap::new();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/zip"));
            h.insert(
                header::CONTENT_DISPOSITION,
                content_disposition_attachment(&format!("yq_diagnostics_{serial_for_name}.zip")),
            );
            (h, zip).into_response()
        }
        Err(e) if e.contains("请勿并发重复操作") => (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "code": "RESTORE_IN_PROGRESS", "message": e })),
        )
            .into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

pub(super) async fn toggle_remote_support(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let enabled = body.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if enabled {
        let today = &now[..10];
        let Some(lic) = state.db.get_current_license() else {
            return api_error(StatusCode::FORBIDDEN, "E109", "staff", &[], None);
        };
        let service_end = lic
            .pointer("/payload/service_until")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .or_else(|| lic.pointer("/payload/service_end_date").and_then(|v| v.as_str()))
            .unwrap_or("");
        if !service_end.is_empty() && service_end < today {
            return api_error(StatusCode::FORBIDDEN, "E403", "staff", &[], None);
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

pub(super) async fn get_logs(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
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

pub(super) async fn get_metrics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let query_tok = if q.download.as_deref() == Some("1") {
        q.token.as_deref()
    } else {
        None
    };
    let user = match state.require_role(&headers, query_tok, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let db = state.db.clone();
    let Ok(data) = tokio::task::spawn_blocking(move || db.compute_anonymized_metrics()).await else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "message": "指标计算失败" })),
        )
            .into_response();
    };
    if q.download.as_deref() == Some("1") {
        state.db.log_audit(&user.username, &user.role, "export_metrics", "导出脱敏运行与教学指标 JSON");
        let mut h = HeaderMap::new();
        h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
        h.insert(
            header::CONTENT_DISPOSITION,
            content_disposition_attachment("yq_metrics_anonymized.json"),
        );
        return (h, serde_json::to_string_pretty(&data).unwrap_or_default()).into_response();
    }
    Json(json!({ "ok": true, "metrics": data })).into_response()
}

pub(super) async fn delete_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(student_no): Path<String>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin"]) {
        return r;
    }
    let db = state.db.clone();
    let st_no = student_no.trim().to_string();
    let Ok((deleted, r_runs, r_works, r_evals, r_helps)) =
        tokio::task::spawn_blocking(move || db.delete_student_completely(&st_no)).await
    else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "message": "删除学生数据失败" })),
        )
            .into_response();
    };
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

pub(super) async fn search_students(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
        return r;
    }
    let kw = q.q.unwrap_or_default().trim().to_string();
    let db = state.db.clone();
    let list = tokio::task::spawn_blocking(move || -> Vec<Value> {
        let rows: Vec<(String, String, String, String, String)> = db.with_conn(|c| {
            c.prepare("SELECT s.student_no, s.name_enc, s.class_id, c.name, c.semester FROM students s JOIN classes c ON s.class_id = c.class_id ORDER BY s.student_no ASC")
                .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map(|x| x.flatten().collect()))
                .unwrap_or_default()
        });
        rows.into_iter()
            .map(|(no, enc, cid, cname, sem)| {
                let name = db.decrypt_student_name(&enc);
                (no, name, cid, cname, sem)
            })
            .filter(|(no, name, _, cname, _)| kw.is_empty() || no.contains(&kw) || name.contains(&kw) || cname.contains(&kw))
            .map(|(no, name, cid, cname, sem)| json!({ "student_no": no, "name": name, "class_id": cid, "class_name": cname, "semester": sem }))
            .collect()
    })
    .await
    .unwrap_or_default();
    Json(json!({ "ok": true, "students": list })).into_response()
}

const MAX_TELEMETRY_ROWS: i64 = 10_000;

pub(super) async fn post_telemetry(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<Value>,
) -> Response {
    // P2-12: Bounded per-IP rate limit (60 req / 60s, max 2048 IPs)
    {
        let client_ip = extract_client_ip(&headers, addr.as_ref());
        let rate_key = if client_ip.is_empty() {
            "unknown".to_string()
        } else {
            client_ip
        };
        let now_ms = Utc::now().timestamp_millis();
        let mut t = state.trackers.lock().unwrap();
        t.telemetry_rate_limits
            .retain(|_, w| now_ms.saturating_sub(w.window_start_ms) < TELEMETRY_RATE_WINDOW_MS);
        if !t.telemetry_rate_limits.contains_key(&rate_key) {
            while t.telemetry_rate_limits.len() >= MAX_TELEMETRY_RATE_ENTRIES {
                let oldest = t
                    .telemetry_rate_limits
                    .iter()
                    .min_by_key(|(_, w)| w.window_start_ms)
                    .map(|(k, _)| k.clone());
                match oldest {
                    Some(k) => {
                        t.telemetry_rate_limits.remove(&k);
                    }
                    None => break,
                }
            }
        }
        let entry = t
            .telemetry_rate_limits
            .entry(rate_key)
            .or_insert(TelemetryRateWindow {
                count: 0,
                window_start_ms: now_ms,
            });
        if now_ms.saturating_sub(entry.window_start_ms) >= TELEMETRY_RATE_WINDOW_MS {
            entry.count = 0;
            entry.window_start_ms = now_ms;
        }
        if entry.count >= TELEMETRY_RATE_MAX_PER_WINDOW {
            let remaining_ms =
                TELEMETRY_RATE_WINDOW_MS - now_ms.saturating_sub(entry.window_start_ms);
            let retry_s = ((remaining_ms as f64) / 1000.0).ceil().max(1.0) as i64;
            return (
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({
                    "ok": false,
                    "code": "E106",
                    "message": format!("遥测上报过于频繁，请 {retry_s} 秒后再试"),
                    "retry_after_s": retry_s,
                })),
            )
                .into_response();
        }
        entry.count += 1;
    }

    let Some(obj) = body.as_object() else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "无效的遥测载荷" }))).into_response();
    };
    let Some(ev_raw) = obj.get("event_type").and_then(|v| v.as_str()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "缺少 event_type 字段" }))).into_response();
    };
    let ev = ev_raw.trim();
    if ev.is_empty()
        || ev.len() > 64
        || !ev
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "message": "event_type 格式不合法（仅允许 1–64 位 ASCII [a-zA-Z0-9._:-]）" })),
        )
            .into_response();
    }

    let seat_capacity = state.db.get_seat_capacity();
    let seat_no = match obj.get("seat_no") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_i64() {
            Some(n) if n >= 1 && n <= seat_capacity => Some(n),
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "message": format!("seat_no 超出合法范围（1–{seat_capacity}）") })),
                )
                    .into_response();
            }
        },
    };

    let value_num = match obj.get("value_num") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_f64() {
            Some(n) if n.is_finite() => Some(n),
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "message": "value_num 必须为有限数值" })),
                )
                    .into_response();
            }
        },
    };

    let detail = match obj.get("detail") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_str() {
            Some(s) if s.chars().count() <= 512 => Some(s),
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "message": "detail 必须为不超过 512 字符的字符串" })),
                )
                    .into_response();
            }
        },
    };

    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "INSERT INTO telemetry_events (seat_no, event_type, value_num, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![seat_no, ev, value_num, detail, &now],
        );
        let _ = c.execute(
            "DELETE FROM telemetry_events WHERE id <= (SELECT id FROM telemetry_events ORDER BY id DESC LIMIT 1 OFFSET ?1)",
            params![MAX_TELEMETRY_ROWS],
        );
    });
    Json(json!({ "ok": true })).into_response()
}

pub(super) async fn training_jobs_stub() -> Response {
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

