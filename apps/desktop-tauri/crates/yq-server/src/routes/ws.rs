use crate::crypto::verify_auth_token;
use crate::db::{FocusState, GuardState};
use crate::state::{
    extract_client_ip, is_trusted_proxy_peer, is_trusted_proxy_peer_with_config,
    normalize_client_ip, AppState, WsClientEntry, WsOutMsg, WS_CLIENT_CHANNEL_CAPACITY,
};
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use std::borrow::Cow;
use std::net::SocketAddr;
use std::sync::Arc;
use subtle::ConstantTimeEq;
use tokio::sync::{mpsc, oneshot, Notify};
use url::Url;

#[derive(Debug, Deserialize)]
struct WsQuery {
    role: Option<String>,
    token: Option<String>,
    claim_token: Option<String>,
    seat_no: Option<i64>,
    session_id: Option<String>,
    client_version: Option<String>,
    mac: Option<String>,
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/ws", get(ws_handler))
}

/// P0-1: Checks whether a browser WebSocket `Origin` header is strictly same-origin with the
/// request's effective `Host` (`X-Forwarded-Host` is consulted ONLY when `YQ_TRUST_PROXY=1` and
/// the peer socket IP is inside `YQ_TRUSTED_PROXIES`).
pub fn is_same_origin_ws_with_config(
    origin: &HeaderValue,
    headers: &HeaderMap,
    peer_addr: Option<SocketAddr>,
    trust_proxy: bool,
    trusted_proxies_csv: Option<&str>,
) -> bool {
    let Ok(raw_origin) = origin.to_str() else {
        return false;
    };
    let trimmed_origin = raw_origin.trim();
    if trimmed_origin.is_empty() {
        return false;
    }
    let Ok(origin_url) = Url::parse(trimmed_origin) else {
        return false;
    };
    if !matches!(origin_url.scheme(), "http" | "https") {
        return false;
    }
    let Some(origin_host) = origin_url.host_str() else {
        return false;
    };

    let trusted_proxy =
        is_trusted_proxy_peer_with_config(peer_addr, trust_proxy, trusted_proxies_csv);
    let raw_host = if trusted_proxy {
        headers
            .get_all("x-forwarded-host")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|s| s.split(','))
            .map(str::trim)
            .rfind(|seg| !seg.is_empty())
            .or_else(|| {
                headers
                    .get(header::HOST)
                    .and_then(|v| v.to_str().ok())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
    } else {
        headers
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let Some(effective_host) = raw_host else {
        return false;
    };
    if effective_host.contains('/')
        || effective_host.contains('@')
        || effective_host.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let Ok(host_url) = Url::parse(&format!("{}://{effective_host}", origin_url.scheme())) else {
        return false;
    };
    if !host_url.username().is_empty()
        || host_url.password().is_some()
        || host_url.path() != "/"
        || host_url.query().is_some()
        || host_url.fragment().is_some()
    {
        return false;
    }
    let Some(req_host) = host_url.host_str() else {
        return false;
    };
    origin_host.eq_ignore_ascii_case(req_host)
        && origin_url.port_or_known_default() == host_url.port_or_known_default()
}

pub fn is_same_origin_ws(
    origin: &HeaderValue,
    headers: &HeaderMap,
    peer_addr: Option<SocketAddr>,
) -> bool {
    let trusted = is_trusted_proxy_peer(peer_addr);
    let proxies_env = if trusted {
        std::env::var("YQ_TRUSTED_PROXIES").ok()
    } else {
        None
    };
    is_same_origin_ws_with_config(origin, headers, peer_addr, trusted, proxies_env.as_deref())
}

/// Fail-closed check: returns true ONLY when a persisted/active claim exists for
/// `(session_id, seat_no)` AND `provided` matches it in constant time.
fn check_claim_match(state: &AppState, session_id: &str, seat_no: i64, provided: Option<&str>) -> bool {
    let Some(expected) = state.get_seat_claim_token(session_id, seat_no) else {
        return false;
    };
    provided
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some_and(|given| {
            given.len() == expected.len() && bool::from(given.as_bytes().ct_eq(expected.as_bytes()))
        })
}

async fn reject_with_close_1008(mut socket: WebSocket) {
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code: 1008,
            reason: Cow::Borrowed("Unauthorized"),
        })))
        .await;
    let _ = socket.close().await;
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: Option<ConnectInfo<SocketAddr>>,
    Query(q): Query<WsQuery>,
) -> impl IntoResponse {
    // P0-1 / P0-7: Allow WebSocket upgrade when Origin is absent/empty, matches effective Host
    // (same-origin), or matches the CORS allowlist. Reject cross-site origins with 403.
    if let Some(origin) = headers.get(header::ORIGIN) {
        let is_empty = origin.to_str().is_ok_and(|s| s.trim().is_empty());
        if !is_empty
            && !is_same_origin_ws(origin, &headers, addr.as_ref().map(|c| c.0))
            && !crate::is_allowed_cors_origin(origin)
        {
            return StatusCode::FORBIDDEN.into_response();
        }
    }

    let role = match q.role.as_deref() {
        Some("teacher") => "teacher",
        Some("admin") => "admin",
        Some("showcase") => "showcase",
        Some("agent") => "agent",
        _ => "student",
    }
    .to_string();

    let mut auth_uid: Option<String> = None;
    let mut auth_tv: Option<i64> = None;

    if role == "teacher" || role == "admin" || role == "showcase" {
        let auth_hdr = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|h| h.strip_prefix("Bearer "));
        let raw_tok = q.token.as_deref().or(auth_hdr).unwrap_or("");
        let secret = state.db.get_config().token_secret_hex;
        let verified = if raw_tok.is_empty() {
            None
        } else {
            verify_auth_token(raw_tok, &secret)
        };
        let allowed = if let Some(ref u) = verified {
            let row: Option<(i64, i64)> = state.db.with_conn(|c| {
                c.query_row(
                    "SELECT active, COALESCE(token_version, 1) FROM users WHERE uid = ?1 AND role = ?2",
                    params![&u.uid, &u.role],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .ok()
                .flatten()
            });
            // P1-3 (SV-11): Showcase live dashboard carries student PII & programs; restrict strictly to teacher
            let ok_role = if role == "showcase" {
                u.role == "teacher"
            } else {
                u.role == role
            };
            if ok_role && matches!(row, Some((1, db_tv)) if db_tv == u.tv) {
                auth_uid = Some(u.uid.clone());
                auth_tv = Some(u.tv);
                true
            } else {
                false
            }
        } else {
            false
        };
        if !allowed {
            return ws.on_upgrade(reject_with_close_1008).into_response();
        }
    }

    let seat_capacity = state.db.get_seat_capacity();
    let mac_address = q.mac.map(|m| m.trim().to_uppercase());
    let mut resolved_seat_no = q.seat_no;
    let resolved_session_id = q
        .session_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut resolved_claim_token = q
        .claim_token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut agent_pinned_seat: Option<i64> = None;

    if role == "student" {
        // Waiting student may connect with ?role=student (or ?role=student&seat_no=N before class starts)
        // to receive only session_started / session_ended lifecycle events, without binding a seat_no.
        // Passing session_id without valid seat_no + claim_token is rejected immediately with Close(1008).
        match (resolved_seat_no, resolved_session_id.as_deref()) {
            (Some(sno), Some(sid)) => {
                if sno < 1
                    || sno > seat_capacity
                    || !check_claim_match(&state, sid, sno, resolved_claim_token.as_deref())
                {
                    return ws.on_upgrade(reject_with_close_1008).into_response();
                }
            }
            (Some(sno), None) => {
                if sno < 1 || sno > seat_capacity {
                    return ws.on_upgrade(reject_with_close_1008).into_response();
                }
                resolved_seat_no = None;
                resolved_claim_token = None;
            }
            (None, Some(_)) => {
                return ws.on_upgrade(reject_with_close_1008).into_response();
            }
            (None, None) => {
                resolved_claim_token = None;
            }
        }
    }

    if role == "agent" {
        let peer_ip = normalize_client_ip(Some(&extract_client_ip(&headers, addr.as_ref())));
        let is_loopback = peer_ip == "127.0.0.1" || peer_ip == "::1";
        let reg_seat_by_ip: Option<i64> = if !peer_ip.is_empty() && !is_loopback {
            state.db.with_conn(|c| {
                c.query_row(
                    "SELECT seat_no FROM seat_registry WHERE ip_address = ?1",
                    params![&peer_ip],
                    |r| r.get(0),
                )
                .optional()
                .ok()
                .flatten()
            })
        } else {
            None
        };
        if !is_loopback && reg_seat_by_ip.is_none() {
            return StatusCode::FORBIDDEN.into_response();
        }
        if let Some(reg_sno) = reg_seat_by_ip {
            // P2-8: Reject cross-seat agent spoofing when requested seat_no differs from peer IP registration
            if let Some(req_sno) = resolved_seat_no {
                if req_sno != reg_sno {
                    return StatusCode::FORBIDDEN.into_response();
                }
            }
            agent_pinned_seat = Some(reg_sno);
            resolved_seat_no = Some(reg_sno);
        } else {
            if let Some(sno) = resolved_seat_no {
                if sno < 1 || sno > seat_capacity {
                    return StatusCode::FORBIDDEN.into_response();
                }
            }
            if resolved_seat_no.is_none() {
                if let Some(ref mac) = mac_address {
                    resolved_seat_no = state.db.with_conn(|c| {
                        c.query_row(
                            "SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?1",
                            params![mac],
                            |r| r.get(0),
                        )
                        .optional()
                        .ok()
                        .flatten()
                    });
                }
            }
        }
        if let Some(sno) = resolved_seat_no {
            if sno < 1 || sno > seat_capacity {
                resolved_seat_no = None;
            }
        }
    }

    ws.on_upgrade(move |socket| {
        handle_socket(
            socket,
            state,
            role,
            auth_uid,
            auth_tv,
            resolved_seat_no,
            agent_pinned_seat,
            resolved_session_id,
            resolved_claim_token,
            q.client_version,
            mac_address,
        )
    })
    .into_response()
}

#[allow(clippy::too_many_arguments)]
async fn handle_socket(
    socket: WebSocket,
    state: AppState,
    role: String,
    uid: Option<String>,
    token_version: Option<i64>,
    seat_no: Option<i64>,
    agent_pinned_seat: Option<i64>,
    session_id: Option<String>,
    claim_token: Option<String>,
    client_version: Option<String>,
    mac_address: Option<String>,
) {
    let (mut sender, mut receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<WsOutMsg>(WS_CLIENT_CHANNEL_CAPACITY);
    let force_close = Arc::new(Notify::new());
    let force_close_send = force_close.clone();
    let (closed_tx, mut closed_rx) = oneshot::channel::<()>();

    let ws_id = {
        let mut t = state.trackers.lock().unwrap();
        let id = t.next_ws_id;
        t.next_ws_id += 1;
        t.ws_clients.insert(
            id,
            WsClientEntry {
                id,
                tx: tx.clone(),
                force_close: force_close.clone(),
                role: role.clone(),
                uid,
                token_version,
                seat_no,
                session_id: session_id.clone(),
                claim_token,
                client_version,
                mac_address,
                hostname: None,
                client_platform: None,
                os_guard_active: false,
            },
        );
        id
    };

    if role == "student" {
        if let (Some(sid), Some(sno)) = (&session_id, seat_no) {
            if let Some(sync_ev) = state.build_session_state_sync_event(sid, sno) {
                if let Ok(raw) = serde_json::to_string(&sync_ev) {
                    let _ = tx.try_send(WsOutMsg::Text(raw));
                }
            }
            state.broadcast_dashboard(sid);
        }
    } else if role == "agent" && seat_no.is_some() {
        if let Some(sid) = get_latest_active_session(&state) {
            state.broadcast_dashboard(&sid);
        }
    }

    let mut send_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                _ = force_close_send.notified() => {
                    let _ = sender
                        .send(Message::Close(Some(CloseFrame {
                            code: 1008,
                            reason: Cow::Borrowed("Unauthorized"),
                        })))
                        .await;
                    let _ = sender.close().await;
                    break;
                }
                maybe_out = rx.recv() => {
                    let Some(out) = maybe_out else {
                        break;
                    };
                    match out {
                        WsOutMsg::Text(text) => {
                            if sender.send(Message::Text(text)).await.is_err() {
                                break;
                            }
                        }
                        WsOutMsg::Close(code, reason) => {
                            let _ = sender
                                .send(Message::Close(Some(CloseFrame {
                                    code,
                                    reason: Cow::Borrowed(reason),
                                })))
                                .await;
                            let _ = sender.close().await;
                            break;
                        }
                    }
                }
            }
        }
        let _ = closed_tx.send(());
    });

    let mut force_close_unauthorized = false;

    loop {
        let next_frame = tokio::select! {
            _ = &mut closed_rx => break,
            frame = receiver.next() => frame,
        };
        let Some(Ok(frame)) = next_frame else {
            break;
        };
        let text = match frame {
            Message::Text(s) => s,
            Message::Close(_) => break,
            _ => continue,
        };
        let Ok(msg) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        let msg_type = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match msg_type {
            "register" if role == "student" => {
                let cap = state.db.get_seat_capacity();
                let cur_entry_meta = {
                    let t = state.trackers.lock().unwrap();
                    t.ws_clients.get(&ws_id).map(|e| {
                        (
                            e.session_id.clone(),
                            e.seat_no,
                            e.claim_token.clone(),
                        )
                    })
                };
                let Some((cur_sid, cur_sno, cur_tok)) = cur_entry_meta else {
                    break;
                };
                let next_sno = msg.get("seat_no").and_then(|v| v.as_i64()).or(cur_sno);
                let next_sid = msg
                    .get("session_id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or(cur_sid);
                let next_tok = msg
                    .get("claim_token")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or(cur_tok);

                // P2-6: Require BOTH session_id and valid claim_token to bind a seat_no;
                // never bind seat_no without an authenticated session claim.
                let (eff_sid, eff_sno, eff_tok) = match (next_sid.as_deref(), next_sno) {
                    (Some(sid), Some(sno)) => {
                        if sno < 1 || sno > cap || !check_claim_match(&state, sid, sno, next_tok.as_deref()) {
                            force_close_unauthorized = true;
                            break;
                        }
                        (Some(sid.to_string()), Some(sno), next_tok)
                    }
                    (Some(_), None) => {
                        force_close_unauthorized = true;
                        break;
                    }
                    (None, _) => (None, None, None),
                };

                let notify_target = {
                    let mut t = state.trackers.lock().unwrap();
                    let mut guard_update = None;
                    let mut target_opt = None;
                    if let Some(entry) = t.ws_clients.get_mut(&ws_id) {
                        entry.seat_no = eff_sno;
                        entry.session_id = eff_sid;
                        entry.claim_token = eff_tok;
                        if let Some(cv) = msg.get("client_version").and_then(|v| v.as_str()) {
                            entry.client_version = Some(cv.to_string());
                        }
                        let plat = msg.get("client_platform").and_then(|v| v.as_str());
                        if matches!(plat, Some("desktop") | Some("web")) {
                            entry.client_platform = plat.map(|s| s.to_string());
                        }
                        let osg = msg.get("os_guard_active").and_then(|v| v.as_bool());
                        if let Some(b) = osg {
                            entry.os_guard_active = b;
                        }
                        if entry.client_platform.is_some() || osg.is_some() {
                            if let (Some(sid), Some(sno)) = (&entry.session_id, entry.seat_no) {
                                guard_update = Some((
                                    sid.clone(),
                                    sno,
                                    osg,
                                    entry.client_platform.clone(),
                                ));
                            }
                        }
                        if let (Some(ref sid), Some(sno)) = (&entry.session_id, entry.seat_no) {
                            target_opt = Some((sid.clone(), sno));
                        }
                    }
                    if let Some((sid, sno, osg, plat)) = guard_update {
                        let gmap = t.guard_state_by_session.entry(sid).or_default();
                        let prev = gmap.get(&sno).cloned().unwrap_or(GuardState {
                            os_guard_active: false,
                            client_platform: None,
                        });
                        gmap.insert(
                            sno,
                            GuardState {
                                os_guard_active: osg.unwrap_or(prev.os_guard_active),
                                client_platform: plat.or(prev.client_platform),
                            },
                        );
                    }
                    target_opt
                };
                if let Some((sid, sno)) = notify_target {
                    if let Some(sync_ev) = state.build_session_state_sync_event(&sid, sno) {
                        if let Ok(raw) = serde_json::to_string(&sync_ev) {
                            let _ = tx.try_send(WsOutMsg::Text(raw));
                        }
                    }
                    state.broadcast_dashboard(&sid);
                }
            }
            "agent_register" if role == "agent" => {
                let cap = state.db.get_seat_capacity();
                let mut lookup_mac = None;
                let needs_seat = {
                    let mut t = state.trackers.lock().unwrap();
                    if let Some(entry) = t.ws_clients.get_mut(&ws_id) {
                        if let Some(pinned) = agent_pinned_seat {
                            entry.seat_no = Some(pinned);
                        } else if let Some(sno) = msg.get("seat_no").and_then(|v| v.as_i64()) {
                            if sno >= 1 && sno <= cap {
                                entry.seat_no = Some(sno);
                            }
                        }
                        if let Some(mac) = msg.get("mac_address").and_then(|v| v.as_str()) {
                            entry.mac_address = Some(mac.trim().to_uppercase());
                        }
                        if let Some(hn) = msg.get("hostname").and_then(|v| v.as_str()) {
                            entry.hostname = Some(hn.chars().take(128).collect());
                        }
                        if entry.seat_no.is_none() && agent_pinned_seat.is_none() {
                            lookup_mac = entry.mac_address.clone();
                        }
                    }
                    lookup_mac
                };
                if let Some(mac) = needs_seat {
                    let found: Option<i64> = state.db.with_conn(|c| {
                        c.query_row(
                            "SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?1",
                            params![mac],
                            |r| r.get(0),
                        )
                        .optional()
                        .ok()
                        .flatten()
                    });
                    if let Some(sno) = found.filter(|&n| n >= 1 && n <= cap) {
                        if let Some(entry) = state.trackers.lock().unwrap().ws_clients.get_mut(&ws_id) {
                            entry.seat_no = Some(sno);
                        }
                    }
                }
                if let Some(sid) = get_latest_active_session(&state) {
                    state.broadcast_dashboard(&sid);
                }
            }
            "guard_state" if role == "student" => {
                let ids = {
                    let t = state.trackers.lock().unwrap();
                    t.ws_clients
                        .get(&ws_id)
                        .and_then(|e| Some((e.session_id.clone()?, e.seat_no?, e.claim_token.clone())))
                };
                let Some((sid, sno, tok)) = ids else {
                    continue;
                };
                if !check_claim_match(&state, &sid, sno, tok.as_deref()) {
                    force_close_unauthorized = true;
                    break;
                }
                {
                    let mut t = state.trackers.lock().unwrap();
                    let gmap = t.guard_state_by_session.entry(sid.clone()).or_default();
                    let prev = gmap.get(&sno).cloned().unwrap_or(GuardState {
                        os_guard_active: false,
                        client_platform: None,
                    });
                    let next_plat = match msg.get("client_platform").and_then(|v| v.as_str()) {
                        Some("desktop") => Some("desktop".to_string()),
                        Some("web") => Some("web".to_string()),
                        _ => prev.client_platform,
                    };
                    let next_osg = msg
                        .get("os_guard_active")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(prev.os_guard_active);
                    gmap.insert(
                        sno,
                        GuardState {
                            os_guard_active: next_osg,
                            client_platform: next_plat,
                        },
                    );
                }
                state.broadcast_dashboard(&sid);
            }
            "running_state" if role == "student" => {
                let ids = {
                    let t = state.trackers.lock().unwrap();
                    t.ws_clients
                        .get(&ws_id)
                        .and_then(|e| Some((e.session_id.clone()?, e.seat_no?, e.claim_token.clone())))
                };
                let Some((sid, sno, tok)) = ids else {
                    continue;
                };
                if !check_claim_match(&state, &sid, sno, tok.as_deref()) {
                    force_close_unauthorized = true;
                    break;
                }
                {
                    let mut t = state.trackers.lock().unwrap();
                    let set = t.running_seats_by_session.entry(sid.clone()).or_default();
                    if msg.get("running").and_then(|v| v.as_bool()).unwrap_or(false) {
                        set.insert(sno);
                    } else {
                        set.remove(&sno);
                    }
                }
                state.broadcast_dashboard(&sid);
            }
            "focus_state" if role == "student" => {
                let ids = {
                    let t = state.trackers.lock().unwrap();
                    t.ws_clients
                        .get(&ws_id)
                        .and_then(|e| Some((e.session_id.clone()?, e.seat_no?, e.claim_token.clone())))
                };
                let Some((sid, sno, tok)) = ids else {
                    continue;
                };
                if !check_claim_match(&state, &sid, sno, tok.as_deref()) {
                    force_close_unauthorized = true;
                    break;
                }
                {
                    let mut t = state.trackers.lock().unwrap();
                    let fmap = t.focus_state_by_session.entry(sid.clone()).or_default();
                    let prev = fmap.get(&sno).cloned().unwrap_or(FocusState {
                        focused: true,
                        away_count: 0,
                    });
                    let next_focused = msg.get("focused").and_then(|v| v.as_bool()).unwrap_or(false);
                    let next_away = if !next_focused && prev.focused {
                        prev.away_count + 1
                    } else {
                        prev.away_count
                    };
                    fmap.insert(
                        sno,
                        FocusState {
                            focused: next_focused,
                            away_count: next_away,
                        },
                    );
                }
                state.broadcast_dashboard(&sid);
            }
            // Forbid role=agent (or any non-student role) from forging student state frames
            "register" | "guard_state" | "running_state" | "focus_state" => {
                force_close_unauthorized = true;
                break;
            }
            _ => {}
        }
    }

    if force_close_unauthorized {
        // Store the notify permit BEFORE dropping tx clones so biased select! always sends Close(1008)
        force_close.notify_one();
    }

    let removed_meta = {
        let mut t = state.trackers.lock().unwrap();
        let entry = t.ws_clients.remove(&ws_id);
        entry.map(|e| {
            if e.role == "student" {
                if let (Some(ref sid), Some(sno)) = (&e.session_id, e.seat_no) {
                    // P2-6: Do not clear running state if a newer live student WS already owns (sid, sno)
                    let has_another_live_owner = t.ws_clients.values().any(|o| {
                        o.role == "student"
                            && o.session_id.as_deref() == Some(sid.as_str())
                            && o.seat_no == Some(sno)
                    });
                    if !has_another_live_owner {
                        if let Some(set) = t.running_seats_by_session.get_mut(sid) {
                            set.remove(&sno);
                        }
                    }
                }
            }
            (e.role, e.session_id, e.seat_no)
        })
    };

    drop(tx);
    if tokio::time::timeout(std::time::Duration::from_millis(500), &mut send_task)
        .await
        .is_err()
    {
        send_task.abort();
    }

    if let Some((e_role, e_sid, e_sno)) = removed_meta {
        if e_role == "student" {
            if let (Some(sid), Some(_)) = (e_sid, e_sno) {
                state.broadcast_dashboard(&sid);
            }
        } else if e_role == "agent" && e_sno.is_some() {
            if let Some(sid) = get_latest_active_session(&state) {
                state.broadcast_dashboard(&sid);
            }
        }
    }
}

fn get_latest_active_session(state: &AppState) -> Option<String> {
    state.db.with_conn(|c| {
        c.query_row(
            "SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
    })
}
