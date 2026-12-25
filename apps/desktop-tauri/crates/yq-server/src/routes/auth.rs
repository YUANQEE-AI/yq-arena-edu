use crate::crypto::{
    create_auth_token, hash_password, verify_password, verify_signed_license_file,
};
use crate::state::{api_error, AppState};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/change-password", post(change_password))
        .route("/api/v1/admin/setup-wizard", post(setup_wizard))
}

type LoginUserRow = (String, String, String, String, String, i64, i64, Option<String>, i64);
type AdminSetupRow = (String, String, String, String, i64, i64, Option<String>, i64);

fn fetch_login_user(state: &AppState, username: &str) -> Option<LoginUserRow> {
    state.db.with_conn(|c| {
        c.query_row(
            "SELECT uid, username, display_name, role, password_hash, active, failed_attempts, locked_until, COALESCE(token_version, 1) FROM users WHERE username = ?1",
            params![username],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            },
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

async fn verify_password_async(password: String, stored_hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .unwrap_or(false)
}

async fn hash_password_async(password: String) -> Result<String, Response> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "message": "密码哈希计算失败" })),
            )
                .into_response()
        })
}

async fn can_authenticate_locally(
    user: &LoginUserRow,
    password: &str,
    want_role: Option<&str>,
    now_ms: i64,
) -> bool {
    let (_, _, _, role, pw_hash, active, _, locked_until, _) = user;
    if *active == 0
        || want_role.is_some_and(|wr| wr != role)
        || remaining_lock_seconds(locked_until.as_deref(), now_ms).is_some()
    {
        return false;
    }
    verify_password_async(password.to_string(), pw_hash.clone()).await
}

struct AuthFailureOutcome {
    locked: bool,
    fails_recorded: i64,
    remaining_attempts: i64,
    retry_after_s: Option<i64>,
}

/// Atomically increments `failed_attempts` and evaluates the 5-attempt lockout inside a
/// `BEGIN IMMEDIATE` transaction so concurrent `scrypt` verifications cannot bypass lockout.
fn record_auth_failure_atomic(state: &AppState, uid: &str) -> AuthFailureOutcome {
    state.db.with_conn(|c| {
        let now_dt = Utc::now();
        let now_ms = now_dt.timestamp_millis();
        let Ok(tx) = Transaction::new_unchecked(c, TransactionBehavior::Immediate) else {
            return AuthFailureOutcome {
                locked: false,
                fails_recorded: 1,
                remaining_attempts: 4,
                retry_after_s: None,
            };
        };
        let row: Option<(i64, Option<String>)> = tx
            .query_row(
                "SELECT failed_attempts, locked_until FROM users WHERE uid = ?1",
                params![uid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten();
        let Some((cur_fails, cur_locked_until)) = row else {
            return AuthFailureOutcome {
                locked: false,
                fails_recorded: 1,
                remaining_attempts: 4,
                retry_after_s: None,
            };
        };
        if let Some(retry_s) = remaining_lock_seconds(cur_locked_until.as_deref(), now_ms) {
            let _ = tx.commit();
            return AuthFailureOutcome {
                locked: true,
                fails_recorded: 5,
                remaining_attempts: 0,
                retry_after_s: Some(retry_s),
            };
        }
        let fails = cur_fails + 1;
        let lock_at = if fails >= 5 {
            Some((now_dt + Duration::minutes(5)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        } else {
            None
        };
        let _ = tx.execute(
            "UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE uid = ?3",
            params![if fails >= 5 { 0 } else { fails }, lock_at.as_deref(), uid],
        );
        let _ = tx.commit();
        AuthFailureOutcome {
            locked: lock_at.is_some(),
            fails_recorded: fails,
            remaining_attempts: (5 - fails).max(0),
            retry_after_s: if lock_at.is_some() { Some(300) } else { None },
        }
    })
}

fn issue_login_success(
    state: &AppState,
    uid: &str,
    uname: &str,
    role: &str,
    display_name: &str,
) -> Response {
    let now_ms = Utc::now().timestamp_millis();
    let fresh_state: Result<i64, Option<i64>> = state.db.with_conn(|c| {
        let Ok(tx) = Transaction::new_unchecked(c, TransactionBehavior::Immediate) else {
            return Err(None);
        };
        let row: Option<(i64, Option<String>, i64)> = tx
            .query_row(
                "SELECT active, locked_until, COALESCE(token_version, 1) FROM users WHERE uid = ?1 AND role = ?2",
                params![uid, role],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten();
        let Some((active, locked_until, tv)) = row else {
            return Err(None);
        };
        if active == 0 {
            return Err(None);
        }
        if let Some(retry_s) = remaining_lock_seconds(locked_until.as_deref(), now_ms) {
            return Err(Some(retry_s));
        }
        let _ = tx.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?1",
            params![uid],
        );
        let _ = tx.commit();
        Ok(tv)
    });
    let token_version = match fresh_state {
        Ok(tv) => tv,
        Err(Some(retry_s)) => {
            return api_error(
                StatusCode::LOCKED,
                "E107",
                "staff",
                &[],
                Some(json!({ "locked": true, "remaining_attempts": 0, "retry_after_s": retry_s })),
            );
        }
        Err(None) => return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None),
    };
    let cfg = state.db.get_config();
    let token = create_auth_token(
        uid,
        uname,
        role,
        display_name,
        token_version,
        &cfg.token_secret_hex,
        43_200,
    );
    state
        .db
        .log_audit(uname, role, "login_success", &format!("{display_name} 登录成功"));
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
        if can_authenticate_locally(u, password, want_role, now_ms).await {
            return issue_login_success(&state, &u.0, &u.1, &u.3, &u.2);
        }
    }

    let local_user_locked = user
        .as_ref()
        .is_some_and(|u| remaining_lock_seconds(u.7.as_deref(), now_ms).is_some());
    let can_sync_hq_teacher = !username.is_empty()
        && !password.is_empty()
        && want_role != Some("admin")
        && !local_user_locked
        && user.as_ref().is_none_or(|u| u.3 == "teacher")
        && state.cloud_control.is_configured();
    if can_sync_hq_teacher && state.cloud_control.sync_for_teacher_login().await {
        user = fetch_login_user(&state, username);
        let now_ms2 = Utc::now().timestamp_millis();
        if let Some(ref u) = user {
            if can_authenticate_locally(u, password, want_role, now_ms2).await {
                return issue_login_success(&state, &u.0, &u.1, &u.3, &u.2);
            }
        }
    }

    let Some((uid, _uname, _display_name, role, _pw_hash, active, _failed_attempts, locked_until, _tv)) = user else {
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
            Some(json!({ "locked": true, "remaining_attempts": 0, "retry_after_s": retry_s })),
        );
    }

    let outcome = record_auth_failure_atomic(&state, &uid);
    let reason = if outcome.locked {
        "连续输错 5 次锁定 5 分钟".to_string()
    } else {
        format!("密码错误（第 {} 次）", outcome.fails_recorded)
    };
    state.db.log_audit(username, &role, "login_failed", &reason);
    let mut extra = json!({
        "locked": outcome.locked,
        "remaining_attempts": outcome.remaining_attempts,
    });
    if let Some(rs) = outcome.retry_after_s {
        extra.as_object_mut().unwrap().insert("retry_after_s".to_string(), json!(rs));
    }
    api_error(
        if outcome.locked { StatusCode::LOCKED } else { StatusCode::UNAUTHORIZED },
        "E107",
        "staff",
        &[],
        Some(extra),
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
    let stored_row: Option<(String, Option<String>)> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT password_hash, locked_until FROM users WHERE uid = ?1",
            params![&user.uid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((stored_hash, locked_until)) = stored_row else {
        return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
    };
    if let Some(retry_s) = remaining_lock_seconds(locked_until.as_deref(), Utc::now().timestamp_millis()) {
        return api_error(
            StatusCode::LOCKED,
            "E107",
            "staff",
            &[],
            Some(json!({ "locked": true, "remaining_attempts": 0, "retry_after_s": retry_s })),
        );
    }
    if !verify_password_async(old_pw.to_string(), stored_hash).await {
        let outcome = record_auth_failure_atomic(&state, &user.uid);
        let reason = if outcome.locked {
            "修改密码连续输错 5 次当前密码，锁定 5 分钟".to_string()
        } else {
            format!("修改密码当前密码错误（第 {} 次）", outcome.fails_recorded)
        };
        state
            .db
            .log_audit(&user.username, &user.role, "change_password_failed", &reason);
        if outcome.locked {
            return api_error(
                StatusCode::LOCKED,
                "E107",
                "staff",
                &[],
                Some(json!({
                    "locked": true,
                    "remaining_attempts": 0,
                    "retry_after_s": outcome.retry_after_s.unwrap_or(300),
                })),
            );
        }
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "code": "INVALID_CURRENT_PASSWORD",
                "message": "当前密码不正确",
                "locked": false,
                "remaining_attempts": outcome.remaining_attempts,
            })),
        )
            .into_response();
    }
    let new_hash = match hash_password_async(new_pw.to_string()).await {
        Ok(h) => h,
        Err(r) => return r,
    };
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let next_tv: i64 = state.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE users SET password_hash = ?1, failed_attempts = 0, locked_until = NULL, token_version = COALESCE(token_version, 1) + 1, updated_at = ?2 WHERE uid = ?3",
            params![&new_hash, &now, &user.uid],
        );
        c.query_row(
            "SELECT COALESCE(token_version, 1) FROM users WHERE uid = ?1",
            params![&user.uid],
            |r| r.get(0),
        )
        .unwrap_or(user.tv + 1)
    });
    let cfg = state.db.get_config();
    let fresh_token = create_auth_token(
        &user.uid,
        &user.username,
        &user.role,
        &user.display_name,
        next_tv,
        &cfg.token_secret_hex,
        43_200,
    );
    state.disconnect_ws_by_uid(&user.uid, Some(next_tv));
    state.db.log_audit(&user.username, &user.role, "change_password", "修改本人登录密码（旧令牌已吊销）");
    Json(json!({ "ok": true, "token": fresh_token })).into_response()
}

async fn setup_wizard(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let cfg = state.db.get_config();
    // Once initial setup is completed, require a valid admin Bearer token
    if cfg.setup_completed {
        if let Err(r) = state.require_role(&headers, None, &["admin"]) {
            return r;
        }
    }

    let admin_row: Option<AdminSetupRow> = state.db.with_conn(|c| {
        c.query_row(
            "SELECT uid, username, display_name, password_hash, active, failed_attempts, locked_until, COALESCE(token_version, 1) FROM users WHERE role = 'admin' LIMIT 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                ))
            },
        )
        .optional()
        .ok()
        .flatten()
    });
    let Some((uid, uname, display_name, pw_hash, active, _failed_attempts, locked_until, _initial_tv)) = admin_row else {
        return api_error(StatusCode::FORBIDDEN, "E107", "staff", &[], None);
    };
    if active == 0 {
        return api_error(StatusCode::FORBIDDEN, "E107", "staff", &[], None);
    }

    // Unconditionally enforce lockout (both pre-setup and post-setup) to stop OTP/password brute-force
    if let Some(retry_after) = remaining_lock_seconds(locked_until.as_deref(), Utc::now().timestamp_millis()) {
        return api_error(
            StatusCode::LOCKED,
            "E107",
            "staff",
            &[],
            Some(json!({ "locked": true, "remaining_attempts": 0, "retry_after_s": retry_after })),
        );
    }

    let initial_pw = body.get("initial_password").and_then(|v| v.as_str()).unwrap_or("");
    if initial_pw.is_empty() || !verify_password_async(initial_pw.to_string(), pw_hash).await {
        let outcome = record_auth_failure_atomic(&state, &uid);
        let reason = if outcome.locked {
            "初始化向导连续输错 5 次管理员密码，锁定 5 分钟".to_string()
        } else {
            format!("初始化向导管理员密码错误（第 {} 次）", outcome.fails_recorded)
        };
        state.db.log_audit(&uname, "admin", "setup_wizard_failed", &reason);
        // P1-5: When setup_completed is already true (caller already authenticated via Bearer token),
        // return 400 INVALID_CURRENT_PASSWORD on wrong current password instead of 401 so clients do not force-logout.
        if cfg.setup_completed && !outcome.locked {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "ok": false,
                    "code": "INVALID_CURRENT_PASSWORD",
                    "message": "当前管理员密码不正确",
                    "locked": false,
                    "remaining_attempts": outcome.remaining_attempts,
                })),
            )
                .into_response();
        }
        let mut extra = json!({
            "locked": outcome.locked,
            "remaining_attempts": outcome.remaining_attempts,
        });
        if let Some(rs) = outcome.retry_after_s {
            extra.as_object_mut().unwrap().insert("retry_after_s".to_string(), json!(rs));
        }
        return api_error(
            if outcome.locked { StatusCode::LOCKED } else { StatusCode::UNAUTHORIZED },
            "E107",
            "staff",
            &[],
            Some(extra),
        );
    }

    // P3: Re-check active, locked_until, and setup_completed inside BEGIN IMMEDIATE after async scrypt verification
    enum SetupPostVerifyErr {
        Locked(i64),
        SetupAlreadyCompleted,
        Forbidden,
    }
    let was_setup_completed = cfg.setup_completed;
    let post_verify_check: Result<i64, SetupPostVerifyErr> = state.db.with_conn(|c| {
        let now_ms = Utc::now().timestamp_millis();
        let Ok(tx) = Transaction::new_unchecked(c, TransactionBehavior::Immediate) else {
            return Err(SetupPostVerifyErr::Forbidden);
        };
        let cur_setup_completed: i64 = tx
            .query_row(
                "SELECT setup_completed FROM server_config WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if !was_setup_completed && cur_setup_completed != 0 {
            return Err(SetupPostVerifyErr::SetupAlreadyCompleted);
        }
        let row: Option<(i64, Option<String>, i64)> = tx
            .query_row(
                "SELECT active, locked_until, COALESCE(token_version, 1) FROM users WHERE uid = ?1 AND role = 'admin'",
                params![&uid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten();
        let Some((cur_active, cur_locked_until, cur_tv)) = row else {
            return Err(SetupPostVerifyErr::Forbidden);
        };
        if cur_active == 0 {
            return Err(SetupPostVerifyErr::Forbidden);
        }
        if let Some(retry_s) = remaining_lock_seconds(cur_locked_until.as_deref(), now_ms) {
            return Err(SetupPostVerifyErr::Locked(retry_s));
        }
        let _ = tx.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?1",
            params![&uid],
        );
        let _ = tx.commit();
        Ok(cur_tv)
    });
    let mut token_version = match post_verify_check {
        Ok(cur_tv) => cur_tv,
        Err(SetupPostVerifyErr::Locked(retry_s)) => {
            return api_error(
                StatusCode::LOCKED,
                "E107",
                "staff",
                &[],
                Some(json!({ "locked": true, "remaining_attempts": 0, "retry_after_s": retry_s })),
            );
        }
        Err(SetupPostVerifyErr::SetupAlreadyCompleted) => {
            return api_error(StatusCode::UNAUTHORIZED, "E107", "staff", &[], None);
        }
        Err(SetupPostVerifyErr::Forbidden) => {
            return api_error(StatusCode::FORBIDDEN, "E107", "staff", &[], None);
        }
    };

    let school_name = body.get("school_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    let venue_name = body.get("venue_name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if school_name.is_empty() || venue_name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请填写学校名称与教学场地" }))).into_response();
    }

    let new_pass = body
        .get("new_admin_password")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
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
        let expected_region = std::env::var("YQ_REGION_CODE")
            .unwrap_or_else(|_| "CN".to_string())
            .trim()
            .to_uppercase();
        // P0-LIC-2: setup-wizard licenses MUST be verified ONLY against the compiled-in vendor root key
        let root_keys = state.db.get_vendor_root_public_keys();
        match verify_signed_license_file(lic_json, &cfg.server_serial, &root_keys, Some(&expected_region)) {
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

    let hashed_new_pass = match new_pass {
        Some(p) => match hash_password_async(p.to_string()).await {
            Ok(h) => Some(h),
            Err(r) => return r,
        },
        None => None,
    };

    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let net_addr = body
        .get("network_address")
        .and_then(|v| v.as_str())
        .unwrap_or(&cfg.network_address)
        .trim();
    state.db.with_conn(|c| {
        if let Some(ref hashed) = hashed_new_pass {
            let _ = c.execute(
                "UPDATE users SET password_hash = ?1, token_version = COALESCE(token_version, 1) + 1, updated_at = ?2 WHERE uid = ?3",
                params![hashed, &now, &uid],
            );
            token_version = c
                .query_row(
                    "SELECT COALESCE(token_version, 1) FROM users WHERE uid = ?1",
                    params![&uid],
                    |r| r.get(0),
                )
                .unwrap_or(token_version + 1);
        }
        let _ = c.execute(
            "UPDATE server_config SET school_name = ?1, venue_name = ?2, network_address = ?3, setup_completed = 1, initial_admin_otp = NULL WHERE id = 1",
            params![school_name, venue_name, net_addr],
        );
    });
    if hashed_new_pass.is_some() {
        state.disconnect_ws_by_uid(&uid, Some(token_version));
    }
    state.db.clear_first_run_password_file();
    state.db.log_audit(
        "admin",
        "admin",
        "setup_wizard",
        &format!("完成首次设置向导：{school_name} · {venue_name}"),
    );
    let token = create_auth_token(
        &uid,
        &uname,
        "admin",
        &display_name,
        token_version,
        &cfg.token_secret_hex,
        43_200,
    );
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
            default_hq_api_url: None,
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
            default_hq_api_url: None,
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
