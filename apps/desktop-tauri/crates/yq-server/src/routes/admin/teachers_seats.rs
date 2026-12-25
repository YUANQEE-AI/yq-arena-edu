use super::AdminQ;
use crate::catalog::catalog;
use crate::crypto::hash_password;
use crate::discovery::get_lan_ip_addresses;
use crate::exports::{build_lab_policy_kit_zip, escape_csv_cell, validate_lab_server_url};
use crate::state::{api_error, content_disposition_attachment, AppState};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use rand::RngCore;
use regex::Regex;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::sync::OnceLock;

pub(super) async fn list_teachers(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin"]) {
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

pub(super) async fn create_teacher(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let uname = body.get("username").and_then(|v| v.as_str()).unwrap_or("").trim();
    let dname = body.get("display_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    let pw = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    if uname.is_empty() || dname.is_empty() || pw.len() < 6 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请填写账号、姓名与至少 6 位密码" }))).into_response();
    }
    let max_acc = state
        .db
        .get_current_license()
        .and_then(|l| l.pointer("/payload/teacher_accounts").and_then(|v| v.as_i64()))
        .unwrap_or(1);

    let pw_owned = pw.to_string();
    let pw_hash = match tokio::task::spawn_blocking(move || hash_password(&pw_owned)).await {
        Ok(h) => h,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "message": "密码哈希计算失败" })),
            )
                .into_response();
        }
    };
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut rnd = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut rnd);
    let uid = format!("usr_t_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));

    enum CreateTeacherErr {
        QuotaExceeded,
        DuplicateUsername,
        Storage(String),
    }

    let insert_res: Result<(), CreateTeacherErr> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)
            .map_err(|e| CreateTeacherErr::Storage(e.to_string()))?;
        let active_cnt: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM users WHERE role = 'teacher' AND active = 1",
                [],
                |r| r.get(0),
            )
            .map_err(|e| CreateTeacherErr::Storage(e.to_string()))?;
        if active_cnt >= max_acc {
            return Err(CreateTeacherErr::QuotaExceeded);
        }
        let dup: bool = tx
            .query_row("SELECT 1 FROM users WHERE username = ?1", params![uname], |r| r.get::<_, i64>(0))
            .optional()
            .map_err(|e| CreateTeacherErr::Storage(e.to_string()))?
            .is_some();
        if dup {
            return Err(CreateTeacherErr::DuplicateUsername);
        }
        tx.execute(
            "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?1, ?2, ?3, 'teacher', ?4, 1, ?5, ?5)",
            params![&uid, uname, dname, &pw_hash, &now],
        )
        .map_err(|e| {
            if matches!(e, rusqlite::Error::SqliteFailure(ref f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation) {
                CreateTeacherErr::DuplicateUsername
            } else {
                CreateTeacherErr::Storage(e.to_string())
            }
        })?;
        tx.commit().map_err(|e| CreateTeacherErr::Storage(e.to_string()))
    });

    match insert_res {
        Ok(()) => {
            state.db.log_audit(&user.username, "admin", "create_teacher", &format!("创建教师账号：{uname}"));
            Json(json!({ "ok": true, "uid": uid })).into_response()
        }
        Err(CreateTeacherErr::QuotaExceeded) => api_error(StatusCode::FORBIDDEN, "E108", "staff", &[], None),
        Err(CreateTeacherErr::DuplicateUsername) => {
            (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "该登录账号已存在" }))).into_response()
        }
        Err(CreateTeacherErr::Storage(msg)) => {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": format!("创建教师账号失败：{msg}") }))).into_response()
        }
    }
}

pub(super) async fn update_teacher(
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
    let reset_pw = body.get("reset_password").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    if let Some(pw) = reset_pw {
        if pw.len() < 6 {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "密码至少 6 位" }))).into_response();
        }
    }
    let hashed_pw = match reset_pw {
        Some(pw) => {
            let pw_owned = pw.to_string();
            match tokio::task::spawn_blocking(move || hash_password(&pw_owned)).await {
                Ok(h) => Some(h),
                Err(_) => {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "ok": false, "message": "密码哈希计算失败" })),
                    )
                        .into_response();
                }
            }
        }
        None => None,
    };
    let max_acc = state
        .db
        .get_current_license()
        .and_then(|l| l.pointer("/payload/teacher_accounts").and_then(|v| v.as_i64()))
        .unwrap_or(1);
    let active_patch = body.get("active").and_then(|v| v.as_bool());
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

    let update_res: Result<bool, &'static str> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate).map_err(|_| "db")?;
        if active_patch == Some(true) {
            let active_cnt: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM users WHERE role = 'teacher' AND active = 1 AND uid != ?1",
                    params![&uid],
                    |r| r.get(0),
                )
                .map_err(|_| "db")?;
            if active_cnt >= max_acc {
                return Err("quota");
            }
        }
        let mut should_disconnect = false;
        if let Some(active) = active_patch {
            let bump_tv = if !active { 1i64 } else { 0i64 };
            tx.execute(
                "UPDATE users SET active = ?1, token_version = COALESCE(token_version, 1) + ?2, updated_at = ?3 WHERE uid = ?4 AND role = 'teacher'",
                params![if active { 1 } else { 0 }, bump_tv, &now, &uid],
            )
            .map_err(|_| "db")?;
            if !active {
                should_disconnect = true;
            }
        }
        if let Some(ref pw_hash) = hashed_pw {
            tx.execute(
                "UPDATE users SET password_hash = ?1, failed_attempts = 0, locked_until = NULL, token_version = COALESCE(token_version, 1) + 1, updated_at = ?2 WHERE uid = ?3 AND role = 'teacher'",
                params![pw_hash, &now, &uid],
            )
            .map_err(|_| "db")?;
            should_disconnect = true;
        }
        tx.commit().map_err(|_| "db")?;
        Ok(should_disconnect)
    });

    match update_res {
        Ok(should_disconnect) => {
            if should_disconnect {
                state.disconnect_ws_by_uid(&uid, None);
            }
            state.db.log_audit(&user.username, "admin", "update_teacher", &format!("更新教师账号 {uid}"));
            Json(json!({ "ok": true })).into_response()
        }
        Err("quota") => api_error(StatusCode::FORBIDDEN, "E108", "staff", &[], None),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "更新教师账号失败" }))).into_response(),
    }
}

pub(super) async fn list_seats(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["admin", "teacher"]) {
        return r;
    }
    let cfg = state.db.get_config();
    let expected_client_ver = cfg.client_version.clone();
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
                    let cv: Option<String> = r.get(7)?;
                    let mismatch = cv
                        .as_deref()
                        .map(str::trim)
                        .is_some_and(|v| !v.is_empty() && v != expected_client_ver);
                    let src = bs.unwrap_or_else(|| if ip.is_some() { "ip" } else if mac.is_some() { "mac" } else { "browser" }.to_string());
                    Ok(json!({
                        "seat_no": sno,
                        "mac_address": mac,
                        "ip_address": ip,
                        "device_token": if dt.is_some() { json!("已绑定浏览器") } else { Value::Null },
                        "binding_source": src,
                        "label": r.get::<_, Option<String>>(5)?,
                        "last_seen_at": r.get::<_, Option<String>>(6)?,
                        "client_version": cv,
                        "cache_synced": r.get::<_, i64>(8)? != 0,
                        "agent_online": online_agents.contains(&sno),
                        "version_mismatch": mismatch,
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

pub(super) async fn download_lab_policy_kit(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
    let user = match state.require_role(&headers, q.token.as_deref(), &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let cfg = state.db.get_config();
    let lan_ips = get_lan_ip_addresses();
    let raw_default_url = q
        .server_url
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| if !cfg.network_address.contains("127.0.0.1") && !cfg.network_address.is_empty() { Some(cfg.network_address.clone()) } else { None })
        .unwrap_or_else(|| format!("http://{}:8780", lan_ips.first().map(|s| s.as_str()).unwrap_or("127.0.0.1")));

    let default_url = match validate_lab_server_url(&raw_default_url) {
        Ok(valid) => valid,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "message": msg })),
            )
                .into_response();
        }
    };

    let mut files = HashMap::new();
    let expected: [(&str, &str); 5] = [
        ("apply-lab-policy.ps1", include_str!("../../../../../../../deploy/windows/apply-lab-policy.ps1")),
        ("revert-lab-policy.ps1", include_str!("../../../../../../../deploy/windows/revert-lab-policy.ps1")),
        ("verify-lab-policy.ps1", include_str!("../../../../../../../deploy/windows/verify-lab-policy.ps1")),
        ("kiosk-shell-launcher.xml", include_str!("../../../../../../../deploy/windows/kiosk-shell-launcher.xml")),
        ("README.md", include_str!("../../../../../../../deploy/windows/README.md")),
    ];
    // P0-CMD-4: In production mode, always prefer compiled-in scripts over relative CWD files
    if !state.db.production_mode {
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
    }
    for (fname, embedded) in expected {
        files.entry(fname.to_string()).or_insert_with(|| embedded.to_string());
    }
    let url_for_zip = default_url.clone();
    let school_for_zip = cfg.school_name.clone();
    let venue_for_zip = cfg.venue_name.clone();
    let zip_res = tokio::task::spawn_blocking(move || {
        build_lab_policy_kit_zip(&url_for_zip, &school_for_zip, &venue_for_zip, &files)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match zip_res {
        Ok(buf) => {
            state.db.log_audit(&user.username, &user.role, "download_lab_policy_kit", &format!("下载 Windows 机房系统级策略部署包（服务器地址 {default_url}）"));
            let mut h = HeaderMap::new();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/zip"));
            h.insert(
                header::CONTENT_DISPOSITION,
                content_disposition_attachment("YQ-Arena-OS-Windows-Lab-Policy-Kit.zip"),
            );
            (h, buf).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": e }))).into_response(),
    }
}

pub(super) async fn toggle_lab_claim_mode(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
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

pub(super) async fn batch_ip_seats(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let user = match state.require_role(&headers, None, &["admin", "teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let prefix = body.get("ip_prefix").and_then(|v| v.as_str()).unwrap_or("192.168.10.").trim();
    let start_host = body.get("start_host").and_then(|v| v.as_i64()).unwrap_or(101);
    let count = body.get("count").and_then(|v| v.as_i64()).unwrap_or_else(|| state.db.get_seat_capacity());
    static IP_PREFIX_RE: OnceLock<Regex> = OnceLock::new();
    let re = IP_PREFIX_RE.get_or_init(|| Regex::new(r"^(\d{1,3}\.){3}$").unwrap());
    let octets_valid = re.is_match(prefix)
        && prefix
            .trim_end_matches('.')
            .split('.')
            .all(|seg| seg.parse::<u8>().is_ok());
    if !octets_valid {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "网段前缀格式应如 192.168.10. 且每段不超过 255" }))).into_response();
    }
    let max_s = catalog().max_student_seats;
    if !(1..=250).contains(&start_host) || count < 1 || count > max_s || start_host + count - 1 > 254 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": format!("起始主机号与座位数量超出 IPv4 网段范围（最多 {max_s} 席）") }))).into_response();
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let cv = state.db.get_config().client_version;
    let res: rusqlite::Result<()> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        for i in 1..=count {
            tx.execute(
                "INSERT INTO seat_registry (seat_no, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?1, ?2, 'ip', ?3, ?4, ?5, 1) ON CONFLICT(seat_no) DO UPDATE SET ip_address = excluded.ip_address, binding_source = 'ip', last_seen_at = excluded.last_seen_at",
                params![i, format!("{prefix}{}", start_host + i - 1), format!("{i:02} 号机位"), &now, &cv],
            )?;
        }
        tx.commit()
    });
    if res.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "批量生成 IP 机位失败，请稍后重试" }))).into_response();
    }
    let range = format!("{prefix}{start_host} ~ {prefix}{}", start_host + count - 1);
    state.db.log_audit(&user.username, &user.role, "batch_ip_seats", &format!("一键按固定 IP 段生成 1–{count} 号机位（{range}）"));
    Json(json!({ "ok": true, "count": count, "range": range })).into_response()
}

pub(super) async fn update_seats(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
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
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        for it in &items {
            let sno = it["seat_no"].as_i64().unwrap();
            let mac = it.get("mac_address").and_then(|v| v.as_str()).map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty());
            let ip = it.get("ip_address").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let src = if ip.is_some() { "ip" } else if mac.is_some() { "mac" } else { "browser" };
            let explicit_label = it.get("label").and_then(|v| v.as_str()).map(|s| s.trim().to_string());
            let label = explicit_label.clone().unwrap_or_else(|| format!("{sno:02} 号机位"));
            tx.execute(
                "INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1) ON CONFLICT(seat_no) DO UPDATE SET mac_address = COALESCE(excluded.mac_address, seat_registry.mac_address), ip_address = excluded.ip_address, binding_source = excluded.binding_source, label = COALESCE(?8, seat_registry.label)",
                params![sno, mac.as_deref(), ip.as_deref(), src, &label, &now, &cv, explicit_label.as_deref()],
            )?;
            if clear_tok {
                tx.execute("UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?1", params![sno])?;
            }
        }
        tx.commit()
    });
    if res.is_err() {
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "message": "网卡地址或 IP 已被其他机位登记" }))).into_response();
    }
    state.db.log_audit(&user.username, &user.role, "update_seat_registry", &format!("更新 {} 条机位 IP/MAC 登记", items.len()));
    Json(json!({ "ok": true })).into_response()
}

pub(super) async fn export_seats_csv(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQ>) -> Response {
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
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
    h.insert(
        header::CONTENT_DISPOSITION,
        content_disposition_attachment("seat_registry.csv"),
    );
    (h, format!("\u{FEFF}{}", lines.join("\r\n")).into_bytes()).into_response()
}

