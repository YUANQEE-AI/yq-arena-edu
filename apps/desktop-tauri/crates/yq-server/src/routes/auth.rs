use crate::crypto::{create_auth_token, hash_password, verify_auth_token, verify_password, verify_signed_license_file};
use crate::state::{api_error, AppState};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/change-password", post(change_password))
        .route("/api/v1/admin/setup-wizard", post(setup_wizard))
}

type LoginUserRow = (String, String, String, String, String, i64, i64, Option<String>);
type AdminSetupRow = (String, String, String, String, i64, i64, Option<String>);

fn fetch_login_user(state: &AppState, username: &str) -> Option<LoginUserRow> {
    state.db.with_conn(|c| {
        c.query_row(
            "SELECT uid, username, display_name, role, password_hash, active, failed_attempts, locked_until FROM users WHERE username = ?1",
            params![username],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
        )
        .optional()
        .ok()
        .flatten()
    })
}

fn remaining_lock_seconds(locked_until: Option<&str>, now_ms: i64) -> Option<i64> {
    let lu = locked_until?;
    let dt = DateTime::parse_from_rfc3339(lu).ok()?;
    if dt.timestamp_millis() > now_ms {
        Some(((dt.timestamp_millis() - now_ms) as f64 / 1000.0).ceil() as i64)
    } else {
        None
    }
}

fn can_authenticate_locally(
    user: &LoginUserRow,
    password: &str,
    want_role: Option<&str>,
    now_ms: i64,
) -> bool {
    let (_, _, _, role, pw_hash, active, _, locked_until) = user;
    *active != 0
        && want_role.is_none_or(|wr| wr == role)
        && remaining_lock_seconds(locked_until.as_deref(), now_ms).is_none()
        && verify_password(password, pw_hash)
}

fn issue_login_success(
    state: &AppState,
    uid: &str,
    uname: &str,
    role: &str,
    display_name: &str,
) -> Response {
    state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?1",
            params![uid],
        );
    });
    let cfg = state.db.get_config();
    let token = create_auth_token(uid, uname, role, display_name, &cfg.token_secret_hex, 43_200);
    state.db.log_audit(uname, role, "login_success", &format!("{display_name} 登录成功"));
    Json(json!({
        "ok": true,
        "token": token,
        "user": {
            "uid": uid,
            "username": uname,
            "role": role,
            "display_name": display_name,
        },
        "setup_completed": cfg.setup_completed,
        "has_valid_license": state.db.get_current_license().is_some(),
    }))
    .into_response()
}

async fn login(State(state): State<AppState>, Json(body): Json<Value>) -> Response {
    let username = body.get("username").and_then(|v| v.as_str()).unwrap_or("").trim();
    let password = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let want_role = body.get("role").and_then(|v| v.as_str());

    let mut user = fetch_login_user(&state, username);
    let now_ms = Utc::now().timestamp_millis();
    if let Some(ref u) = user {
        if can_authenticate_locally(u, password, want_role, now_ms) {
            return issue_login_success(&state, &u.0, &u.1, &u.3, &u.2);
        }
    }

    let can_sync_hq_teacher = !username.is_empty()
        && !password.is_empty()
        && want_role != Some("admin")
        && user.as_ref().is_none_or(|u| u.3 == "teacher")
        && state.cloud_control.is_configured();
    if can_sync_hq_teacher && state.cloud_control.sync_for_teacher_login().await {
        user = fetch_login_user(&state, username);
        let now_ms2 = Utc::now().timestamp_millis();
        if let Some(ref u) = user {
            if can_authenticate_locally(u, password, want_role, now_ms2) {
                return issue_login_success(&state, &u.0, &u.1, &u.3, &u.2);
            }
        }
    }

    let Some((uid, _uname, _display_name, role, _pw_hash, active, failed_attempts, locked_until)) = user else {
        return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
    };
    if active == 0 || want_role.is_some_and(|wr| wr != role) {
        return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
    }

    if let Some(retry_s) = remaining_lock_seconds(locked_until.as_deref(), Utc::now().timestamp_millis()) {
        return api_error(
            StatusCode::LOCKED,
            "E107",
            "staff",
            &[],
            Some(json!({ "locked": true, "retry_after_s": retry_s })),
        );
    }

    let fails = failed_attempts + 1;
    let lock_at = if fails >= 5 {
        Some((Utc::now() + Duration::minutes(5)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
    } else {
        None
    };
    state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE uid = ?3",
            params![if fails >= 5 { 0 } else { fails }, lock_at.as_deref(), &uid],
        );
    });
    let reason = if fails >= 5 {
        "连续输错 5 次锁定 5 分钟".to_string()
    } else {
        format!("密码错误（第 {fails} 次）")
    };
    state.db.log_audit(username, &role, "login_failed", &reason);
    api_error(
        if lock_at.is_some() { StatusCode::LOCKED } else { StatusCode::UNAUTHORIZED },
        "E107",
        "staff",
        &[],
        Some(json!({ "locked": lock_at.is_some(), "remaining_attempts": (5 - fails).max(0) })),
    )
}

async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher", "admin"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let old_pw = body.get("old_password").and_then(|v| v.as_str()).unwrap_or("");
    let new_pw = body.get("new_password").and_then(|v| v.as_str()).unwrap_or("");
    if old_pw.is_empty() || new_pw.len() < 6 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "新密码至少 6 位" }))).into_response();
    }
    let stored: Option<String> = state.db.with_conn(|c| {
        c.query_row("SELECT password_hash FROM users WHERE uid = ?1", params![&user.uid], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    });
    if !stored.is_some_and(|h| verify_password(old_pw, &h)) {
        return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE users SET password_hash = ?1, updated_at = ?2 WHERE uid = ?3",
            params![hash_password(new_pw), &now, &user.uid],
        );
    });
    state.db.log_audit(&user.username, &user.role, "change_password", "修改本人登录密码");
    Json(json!({ "ok": true })).into_response()
}

async fn setup_wizard(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let cfg = state.db.get_config();
    let admin_row: Option<AdminSetupRow> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT uid, username, display_name, password_hash, active, failed_attempts, locked_until FROM users WHERE role = 'admin' LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((uid, uname, display_name, pw_hash, active, failed_attempts, locked_until)) = admin_row else {
        return api_error(StatusCode::FORBIDDEN, "E107", "staff", &[], None);
    };
    if active == 0 {
        return api_error(StatusCode::FORBIDDEN, "E107", "staff", &[], None);
    }

    if cfg.setup_completed {
        let raw_tok = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|h| h.strip_prefix("Bearer "))
            .unwrap_or("");
        let caller = if raw_tok.is_empty() {
            None
        } else {
            verify_auth_token(raw_tok, &cfg.token_secret_hex)
        };
        if !caller.is_some_and(|c| c.role == "admin") {
            if let Some(ref lu) = locked_until {
                if let Ok(dt) = DateTime::parse_from_rfc3339(lu) {
                    let now_ms = Utc::now().timestamp_millis();
                    if dt.timestamp_millis() > now_ms {
                        let retry_after = ((dt.timestamp_millis() - now_ms) as f64 / 1000.0).ceil() as i64;
                        return (
                            StatusCode::LOCKED,
                            Json(json!({
                                "ok": false,
                                "code": "E107",
                                "message": format!("账号已临时锁定，请 {retry_after} 秒后重试"),
                                "retry_after_s": retry_after,
                            })),
                        )
                            .into_response();
                    }
                }
            }
        }
    }

    let initial_pw = body.get("initial_password").and_then(|v| v.as_str()).unwrap_or("");
    if initial_pw.is_empty() || !verify_password(initial_pw, &pw_hash) {
        let fails = failed_attempts + 1;
        let lock_at = if fails >= 5 {
            Some((Utc::now() + Duration::minutes(5)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        } else {
            None
        };
        state.db.with_conn(|c| {
            let _ = c.execute(
                "UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE uid = ?3",
                params![if fails >= 5 { 0 } else { fails }, lock_at.as_deref(), &uid],
            );
        });
        return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
    }

    state.db.with_conn(|c| {
        let _ = c.execute("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?1", params![&uid]);
    });

    let school_name = body.get("school_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    let venue_name = body.get("venue_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if school_name.is_empty() || venue_name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请填写学校名称与教学场地" }))).into_response();
    }

    let new_pass = body.get("new_admin_password").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
    if state.db.production_mode && !cfg.setup_completed {
        if new_pass.is_none_or(|p| p.len() < 8) {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "正式版首次初始化请设置至少 8 位管理员新密码" }))).into_response();
        }
        if new_pass == Some(initial_pw) {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "管理员新密码不能与出厂一次性初始密码相同" }))).into_response();
        }
    } else if new_pass.is_some_and(|p| p.len() < 6) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "管理员新密码至少 6 位" }))).into_response();
    }

    if let Some(lic_json) = body.get("license_json").filter(|v| !v.is_null()) {
        let expected_region = std::env::var("YQ_REGION_CODE").unwrap_or_else(|_| "CN".to_string()).trim().to_uppercase();
        let keys = state.db.get_trusted_public_keys();
        match verify_signed_license_file(lic_json, &cfg.server_serial, &keys, Some(&expected_region)) {
            Err((code, reason)) => {
                return api_error(StatusCode::BAD_REQUEST, code, "staff", &[], Some(json!({ "detail": reason })));
            }
            Ok(valid) => {
                if state.db.apply_verified_license(&valid, None).is_err() {
                    return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "授权未保存，请稍后重试" }))).into_response();
                }
            }
        }
    }

    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let net_addr = body
        .get("network_address")
        .and_then(|v| v.as_str())
        .unwrap_or(&cfg.network_address)
        .trim();
    state.db.with_conn(|c| {
        if let Some(p) = new_pass {
            let _ = c.execute(
                "UPDATE users SET password_hash = ?1, updated_at = ?2 WHERE uid = ?3",
                params![hash_password(p), &now, &uid],
            );
        }
        let _ = c.execute(
            "UPDATE server_config SET school_name = ?1, venue_name = ?2, network_address = ?3, setup_completed = 1, initial_admin_otp = NULL WHERE id = 1",
            params![school_name, venue_name, net_addr],
        );
    });
    state.db.clear_first_run_password_file();
    state.db.log_audit("admin", "admin", "setup_wizard", &format!("完成首次设置向导：{school_name} · {venue_name}"));
    let token = create_auth_token(&uid, &uname, "admin", &display_name, &cfg.token_secret_hex, 43_200);
    let fp: String = cfg.master_key_hex.chars().take(12).collect();
    Json(json!({
        "ok": true,
        "token": token,
        "setup_completed": true,
        "has_valid_license": state.db.get_current_license().is_some(),
        "master_key_fingerprint": format!("{fp}…"),
    }))
    .into_response()
}

#[cfg(test)]
mod tests {
    use crate::crypto::{canonical_json, pbkdf2_hmac_sha256};
    use crate::{start_server, ServerOptions};
    use axum::extract::State;
    use axum::routing::post;
    use axum::{Json, Router};
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use ed25519_dalek::pkcs8::EncodePublicKey;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::{json, Value};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use tokio::net::TcpListener;
    use tokio::sync::oneshot;

    #[derive(Clone)]
    struct MockHqState {
        hb_count: Arc<AtomicUsize>,
        roster: Arc<Mutex<Option<Value>>>,
    }

    fn make_pbkdf2_hash(password: &str, salt: &[u8]) -> String {
        let dk = pbkdf2_hmac_sha256(password.as_bytes(), salt, 120_000, 32);
        format!("pbkdf2$120000${}${}", B64.encode(salt), B64.encode(&dk))
    }

    fn sign_roster(sk: &SigningKey, serial: &str, password_hash: &str) -> Value {
        let payload = json!({
            "org_id": "org_test",
            "server_serial": serial,
            "synced_at": "2026-12-22T06:00:00Z",
            "teachers": [{
                "uid": "t_instant_1",
                "username": "instant_teacher",
                "display_name": "即时同步教师",
                "password_hash": password_hash,
                "active": true
            }]
        });
        let sig = B64.encode(sk.sign(canonical_json(&payload).as_bytes()).to_bytes());
        json!({
            "format": "yq-teacher-roster-v1",
            "payload": payload,
            "signature": sig
        })
    }

    async fn mock_heartbeat(State(st): State<MockHqState>, Json(_body): Json<Value>) -> Json<Value> {
        st.hb_count.fetch_add(1, Ordering::SeqCst);
        let roster = st.roster.lock().unwrap().clone();
        Json(json!({
            "ok": true,
            "registered": true,
            "synced_at": "2026-12-22T06:00:00Z",
            "signed_teacher_roster": roster
        }))
    }

    #[tokio::test]
    async fn instant_hq_sync_on_teacher_login_miss() {
        let serial = "YQSRV-TEST-AUTH";
        let sk = SigningKey::from_bytes(&[42u8; 32]);
        let pub_pem = sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();

        let hash_v1 = make_pbkdf2_hash("pass_v1", b"salt_v1_01234567");
        let hash_v2 = make_pbkdf2_hash("pass_v2", b"salt_v2_89abcdef");

        let mock_state = MockHqState {
            hb_count: Arc::new(AtomicUsize::new(0)),
            roster: Arc::new(Mutex::new(Some(sign_roster(&sk, serial, &hash_v1)))),
        };
        let mock_router = Router::new()
            .route("/master/api/v1/online/heartbeat", post(mock_heartbeat))
            .with_state(mock_state.clone());
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let (mock_tx, mock_rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_router)
                .with_graceful_shutdown(async move {
                    let _ = mock_rx.await;
                })
                .await;
        });

        let tmp = std::env::temp_dir().join(format!("yq-auth-sync-test-{}", rand::random::<u64>()));
        let srv = start_server(ServerOptions {
            host: "127.0.0.1".to_string(),
            port: 0,
            udp_port: 0,
            enable_udp_discovery: false,
            enable_cloud_timer: false,
            data_dir: tmp.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: Some(pub_pem.clone()),
            server_serial: Some(serial.to_string()),
            static_client_dir: None,
            embedded_asset_resolver: None,
        })
        .await
        .unwrap();

        let mock_url = format!("http://{mock_addr}/master/api/v1");
        srv.db
            .update_cloud_config(Some(Some(&mock_url)), Some(true), None, false, Some(Some(&pub_pem)));

        let client = reqwest::Client::new();
        let login_url = format!("http://{}/api/v1/auth/login", srv.local_addr);

        // 1. Admin wrong password must NEVER trigger HQ sync (even with no cooldown active)
        let r_admin = client
            .post(&login_url)
            .json(&json!({ "username": "admin", "password": "wrong", "role": "admin" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r_admin.status(), reqwest::StatusCode::UNAUTHORIZED);
        assert_eq!(mock_state.hb_count.load(Ordering::SeqCst), 0);

        // 2. Brand-new HQ teacher logs in on first attempt (auto-synced on miss)
        let r1 = client
            .post(&login_url)
            .json(&json!({ "username": "instant_teacher", "password": "pass_v1", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r1.status(), reqwest::StatusCode::OK);
        assert_eq!(mock_state.hb_count.load(Ordering::SeqCst), 1);

        // 3. Rotate password on HQ and verify immediate login with zero login_failed audit rows
        *mock_state.roster.lock().unwrap() = Some(sign_roster(&sk, serial, &hash_v2));
        let r2 = client
            .post(&login_url)
            .json(&json!({ "username": "instant_teacher", "password": "pass_v2", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r2.status(), reqwest::StatusCode::OK);
        assert_eq!(mock_state.hb_count.load(Ordering::SeqCst), 2);
        let fail_cnt: i64 = srv.db.with_conn(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE actor = 'instant_teacher' AND action = 'login_failed'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(-1)
        });
        assert_eq!(fail_cnt, 0);

        // 4. Wrong password triggers sync once, then second rapid wrong password hits 3s cooldown
        let rw1 = client
            .post(&login_url)
            .json(&json!({ "username": "instant_teacher", "password": "wrong_1", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(rw1.status(), reqwest::StatusCode::UNAUTHORIZED);
        assert_eq!(mock_state.hb_count.load(Ordering::SeqCst), 3);

        let rw2 = client
            .post(&login_url)
            .json(&json!({ "username": "instant_teacher", "password": "wrong_2", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(rw2.status(), reqwest::StatusCode::UNAUTHORIZED);
        assert_eq!(mock_state.hb_count.load(Ordering::SeqCst), 3);

        // 5. Shut down mock HQ — cached valid login still succeeds, and unreachable HQ fails cleanly
        let _ = mock_tx.send(());
        let r_cached = client
            .post(&login_url)
            .json(&json!({ "username": "instant_teacher", "password": "pass_v2", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r_cached.status(), reqwest::StatusCode::OK);

        // Fresh server instance pointing at the now-closed mock HQ port (no cooldown)
        let tmp_off = std::env::temp_dir().join(format!("yq-auth-sync-off-{}", rand::random::<u64>()));
        let srv_off = start_server(ServerOptions {
            host: "127.0.0.1".to_string(),
            port: 0,
            udp_port: 0,
            enable_udp_discovery: false,
            enable_cloud_timer: false,
            data_dir: tmp_off.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: Some(pub_pem.clone()),
            server_serial: Some(serial.to_string()),
            static_client_dir: None,
            embedded_asset_resolver: None,
        })
        .await
        .unwrap();
        srv_off
            .db
            .update_cloud_config(Some(Some(&mock_url)), Some(true), None, false, Some(Some(&pub_pem)));
        let r_off = client
            .post(format!("http://{}/api/v1/auth/login", srv_off.local_addr))
            .json(&json!({ "username": "unknown_teacher", "password": "any", "role": "teacher" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r_off.status(), reqwest::StatusCode::UNAUTHORIZED);

        srv.shutdown();
        srv_off.shutdown();
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::remove_dir_all(&tmp_off);
    }
}
