use crate::catalog::{catalog, format_error_message};
use crate::state::{extract_client_ip, normalize_client_ip, AppState};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use rand::RngCore;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::SocketAddr;
use subtle::ConstantTimeEq;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/discovery", get(get_discovery))
        .route("/api/v1/demo/school", post(switch_demo_school))
        .route("/api/v1/client/version", get(client_version))
        .route("/api/v1/seats/identify", post(seats_identify))
        .route("/api/v1/seats/claim", post(seats_claim))
}

async fn get_discovery(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Json<Value> {
    let is_staff = state
        .require_role(&headers, None, &["teacher", "admin"])
        .is_ok();
    Json(state.build_discovery_payload(is_staff))
}

async fn switch_demo_school(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if state.db.production_mode {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "ok": false,
                "code": "DEMO_DISABLED",
                "message": "正式商业版不支持测试学校切换，请通过正版授权文件更新学校信息",
            })),
        )
            .into_response();
    }
    let requested = body
        .get("school_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let opts = &catalog().demo_school_options;
    if !opts.iter().any(|s| s == requested) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "code": "INVALID_DEMO_SCHOOL",
                "message": format!("仅支持切换至预设测试学校：{}", opts.join(" / ")),
            })),
        )
            .into_response();
    }
    state.db.switch_demo_school(requested, true);
    let is_staff = state.require_role(&headers, None, &["teacher", "admin"]).is_ok();
    Json(state.build_discovery_payload(is_staff)).into_response()
}

#[derive(Deserialize)]
struct VersionQuery {
    version: Option<String>,
}

async fn client_version(State(state): State<AppState>, Query(q): Query<VersionQuery>) -> Json<Value> {
    let cfg = state.db.get_config();
    let client_ver = q.version.unwrap_or_else(|| catalog().app_version.clone());
    let compatible = client_ver == cfg.client_version;
    Json(json!({
        "ok": true,
        "server_client_version": cfg.client_version,
        "reported_version": client_ver,
        "compatible": compatible,
        "code": if compatible { Value::Null } else { Value::String("E501".to_string()) },
        "student_message": if compatible { Value::Null } else { Value::String(format_error_message("E501", "student", &[])) },
        "staff_message": if compatible { Value::Null } else { Value::String(format_error_message("E501", "staff", &[])) },
        "installer_filename": format!("YQ-Arena-OS-Edu-Setup-{}-x64.exe", cfg.client_version),
        "silent_install_cmd": format!("YQ-Arena-OS-Edu-Setup-{}-x64.exe /S /CACHE_DIR=D:\\YQArenaCache", cfg.client_version),
    }))
}

async fn seats_identify(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<Value>,
) -> Json<Value> {
    let cfg = state.db.get_config();
    let body_ip = if !state.db.production_mode {
        body.get("ip_address").and_then(|v| v.as_str())
    } else {
        None
    };
    let peer_ip = extract_client_ip(&headers, addr.as_ref());
    let client_ip = match body_ip {
        Some(ip) => normalize_client_ip(Some(ip)),
        None => peer_ip.clone(),
    };
    let verified_peer_ip = body_ip.is_none();

    let mut seat_row: Option<(i64, bool, Option<String>)> = None;
    let mut matched_by: Option<&'static str> = None;

    if !client_ip.is_empty() && client_ip != "127.0.0.1" {
        seat_row = state.db.with_conn(|c| {
            c.query_row(
                "SELECT seat_no, cache_synced, client_version FROM seat_registry WHERE ip_address = ?1",
                params![&client_ip],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten()
        });
        if seat_row.is_some() {
            matched_by = Some("ip");
        }
    }
    if seat_row.is_none() {
        if let Some(tok) = body
            .get("device_token")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            let candidates: Vec<(i64, String, bool, Option<String>)> = state.db.with_conn(|c| {
                c.prepare("SELECT seat_no, device_token, cache_synced, client_version FROM seat_registry WHERE device_token IS NOT NULL AND device_token != ''")
                    .and_then(|mut s| {
                        s.query_map([], |r| {
                            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, Option<String>>(3)?))
                        })
                        .map(|rows| rows.flatten().collect())
                    })
                    .unwrap_or_default()
            });
            for (sno, stored_tok, cache_synced, cv) in candidates {
                let stored_trim = stored_tok.trim();
                if tok.len() == stored_trim.len()
                    && bool::from(tok.as_bytes().ct_eq(stored_trim.as_bytes()))
                {
                    seat_row = Some((sno, cache_synced, cv));
                    matched_by = Some("browser");
                    break;
                }
            }
        }
    }
    if seat_row.is_none() {
        if let Some(mac) = body
            .get("mac_address")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            seat_row = state.db.with_conn(|c| {
                c.query_row(
                    "SELECT seat_no, cache_synced, client_version FROM seat_registry WHERE UPPER(mac_address) = UPPER(?1)",
                    params![mac],
                    |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0, r.get(2)?)),
                )
                .optional()
                .ok()
                .flatten()
            });
            if seat_row.is_some() {
                matched_by = Some("mac");
            }
        }
    }

    let active_ses: Option<(String, String, i64)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT session_id, class_id, active_unit_index FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let occupied_seats: Vec<i64> = if let Some((ref sid, _, _)) = active_ses {
        let mut v: Vec<i64> = state.get_online_seats_map(sid).keys().copied().collect();
        v.sort();
        v
    } else {
        vec![]
    };

    let Some((sno, cache_synced, stored_client_ver)) = seat_row else {
        return Json(json!({
            "ok": true,
            "registered": false,
            "seat_no": null,
            "matched_by": null,
            "client_ip": client_ip,
            "lab_seat_claim_mode": cfg.lab_seat_claim_mode,
            "seat_capacity": state.db.get_seat_capacity(),
            "occupied_seats": occupied_seats,
            "active_session_id": active_ses.map(|s| s.0),
        }));
    };

    // Only update seat_registry.client_version when matched by verified peer IP or server-issued device_token
    let can_update_version = (matched_by == Some("ip") && verified_peer_ip) || matched_by == Some("browser");
    let reported_ver = body
        .get("client_version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 32);
    if can_update_version {
        if let Some(cv) = reported_ver {
            let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            state.db.with_conn(|c| {
                let _ = c.execute(
                    "UPDATE seat_registry SET client_version = ?1, last_seen_at = ?2 WHERE seat_no = ?3",
                    params![cv, &now, sno],
                );
            });
        }
    }
    let effective_ver = reported_ver
        .or(stored_client_ver.as_deref().map(str::trim).filter(|s| !s.is_empty()));
    let version_mismatch = effective_ver.is_some_and(|v| v != cfg.client_version);

    let preview = if let Some((sid, cid, uidx)) = active_ses {
        let (_, display_names, display_mode, is_batch) = state.get_effective_seat_students(&sid, sno);
        let class_name: String = state.db.with_conn(|c| {
            c.query_row("SELECT name FROM classes WHERE class_id = ?1", params![&cid], |r| r.get(0))
                .unwrap_or_default()
        });
        state.build_unit_context_for_session(&sid, uidx).map(|(plan, _, _, _, _, task, _)| {
            json!({
                "session_id": sid,
                "class_name": class_name,
                "plan_title": plan["title"],
                "unit_id": task["unit_id"],
                "unit_title": task["title"],
                "display_names": display_names,
                "display_mode": display_mode,
                "has_students": !display_names.is_empty() || is_batch,
            })
        })
    } else {
        None
    };

    Json(json!({
        "ok": true,
        "registered": true,
        "seat_no": sno,
        "matched_by": matched_by,
        "client_ip": client_ip,
        "lab_seat_claim_mode": cfg.lab_seat_claim_mode,
        "seat_capacity": state.db.get_seat_capacity(),
        "occupied_seats": occupied_seats,
        "cache_synced": cache_synced,
        "version_mismatch": version_mismatch,
        "active_session": preview,
    }))
}

async fn seats_claim(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<Value>,
) -> Response {
    let cfg = state.db.get_config();
    if !cfg.lab_seat_claim_mode {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "message": "教师或管理员尚未开启「机房认座模式」" })),
        )
            .into_response();
    }
    let cap = state.db.get_seat_capacity();
    let seat_no = body.get("seat_no").and_then(|v| v.as_i64()).unwrap_or(0);
    if seat_no < 1 || seat_no > cap {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "message": format!("请选择有效座位号（1–{cap}）") })),
        )
            .into_response();
    }
    // Always generate a high-entropy server-side random device_token (never trust client-chosen tokens)
    let mut rnd = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut rnd);
    let token = format!("dev_{}", hex::encode(rnd));
    let prev_device_token = body
        .get("device_token")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let client_ip = extract_client_ip(&headers, addr.as_ref());
    let ip_opt = if !client_ip.is_empty() && client_ip != "127.0.0.1" {
        Some(client_ip)
    } else {
        None
    };
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

    let save_res: rusqlite::Result<()> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        if let Some(old_tok) = prev_device_token {
            // P3: Constant-time comparison when clearing previous device_token binding
            let matching_seats: Vec<i64> = {
                let mut stmt = tx.prepare(
                    "SELECT seat_no, device_token FROM seat_registry WHERE device_token IS NOT NULL AND device_token != ''",
                )?;
                let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
                let mut matched = Vec::new();
                for row in rows.flatten() {
                    let stored = row.1.trim();
                    if old_tok.len() == stored.len()
                        && bool::from(old_tok.as_bytes().ct_eq(stored.as_bytes()))
                    {
                        matched.push(row.0);
                    }
                }
                matched
            };
            for old_seat in matching_seats {
                tx.execute(
                    "UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?1",
                    params![old_seat],
                )?;
            }
        }
        tx.execute(
            r#"INSERT INTO seat_registry (seat_no, ip_address, device_token, binding_source, label, last_seen_at, client_version, cache_synced)
               VALUES (?1, ?2, ?3, 'browser', ?4, ?5, ?6, 1)
               ON CONFLICT(seat_no) DO UPDATE SET
                 device_token = excluded.device_token,
                 binding_source = 'browser',
                 last_seen_at = excluded.last_seen_at"#,
            params![seat_no, ip_opt, &token, format!("{seat_no:02} 号机位"), &now, &cfg.client_version],
        )?;
        tx.commit()
    });
    if save_res.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "message": "机位认座保存失败，请稍后重试" })),
        )
            .into_response();
    }
    state.db.log_audit(
        &format!("seat-{seat_no}"),
        "student",
        "browser_seat_claim",
        &format!("机房认座模式绑定 {seat_no:02} 号机位"),
    );
    Json(json!({ "ok": true, "seat_no": seat_no, "device_token": token, "binding_source": "browser" })).into_response()
}
