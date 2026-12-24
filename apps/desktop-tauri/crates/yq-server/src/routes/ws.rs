use crate::crypto::verify_auth_token;
use crate::db::{FocusState, GuardState};
use crate::state::{
    extract_client_ip, normalize_client_ip, AppState, WsClientEntry, WsOutMsg,
    WS_CLIENT_CHANNEL_CAPACITY,
};
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use std::borrow::Cow;
use std::net::SocketAddr;
use subtle::ConstantTimeEq;
use tokio::sync::{mpsc, oneshot};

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
    // P0-7: Validate Origin header against CORS allowlist on WebSocket upgrade to prevent CSWSH
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !crate::is_allowed_cors_origin(origin) {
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
            let ok_role = if role == "showcase" {
                u.role == "teacher" || u.role == "admin"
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
    if role == "student" {
        if let Some(sno) = q.seat_no {
            if sno < 1 || sno > seat_capacity {
                return ws.on_upgrade(reject_with_close_1008).into_response();
            }
            if let Some(ref sid) = q.session_id {
                if !check_claim_match(&state, sid, sno, q.claim_token.as_deref()) {
                    return ws.on_upgrade(reject_with_close_1008).into_response();
                }
            }
        }
    }

    let mac_address = q.mac.map(|m| m.trim().to_uppercase());
    let mut resolved_seat_no = q.seat_no;
    let mut agent_pinned_seat: Option<i64> = None;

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
            q.session_id,
            q.claim_token.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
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
        if let (Some(sid), Some(_)) = (&session_id, seat_no) {
            state.broadcast_dashboard(sid);
        }
    } else if role == "agent" && seat_no.is_some() {
        if let Some(sid) = get_latest_active_session(&state) {
            state.broadcast_dashboard(&sid);
        }
    }

    let send_task = tokio::spawn(async move {
        while let Some(out) = rx.recv().await {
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
                    .map(|s| s.to_string())
                    .or(cur_sid);
                let next_tok = msg
                    .get("claim_token")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or(cur_tok);

                let authorized = match (next_sid.as_deref(), next_sno) {
                    (Some(sid), Some(sno)) => {
                        sno >= 1 && sno <= cap && check_claim_match(&state, sid, sno, next_tok.as_deref())
                    }
                    (None, Some(sno)) => sno >= 1 && sno <= cap,
                    _ => true,
                };

                if !authorized {
                    force_close_unauthorized = true;
                    break;
                }

                let notify_sid = {
                    let mut t = state.trackers.lock().unwrap();
                    let mut guard_update = None;
                    let mut sid_opt = None;
                    if let Some(entry) = t.ws_clients.get_mut(&ws_id) {
                        entry.seat_no = next_sno;
                        entry.session_id = next_sid;
                        entry.claim_token = next_tok;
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
                        sid_opt = entry.session_id.clone();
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
                    sid_opt
                };
                if let Some(sid) = notify_sid {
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
                            entry.hostname = Some(hn.to_string());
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
        let _ = tx.send(WsOutMsg::Close(1008, "Unauthorized")).await;
        let _ = tokio::time::timeout(std::time::Duration::from_millis(500), send_task).await;
    } else {
        drop(tx);
        let _ = tokio::time::timeout(std::time::Duration::from_millis(500), send_task).await;
    }

    let removed = {
        let mut t = state.trackers.lock().unwrap();
        let entry = t.ws_clients.remove(&ws_id);
        if let Some(ref e) = entry {
            if e.role == "student" {
                if let (Some(ref sid), Some(sno)) = (&e.session_id, e.seat_no) {
                    if let Some(set) = t.running_seats_by_session.get_mut(sid) {
                        set.remove(&sno);
                    }
                }
            }
        }
        entry
    };

    if let Some(e) = removed {
        if e.role == "student" {
            if let (Some(sid), Some(_)) = (e.session_id, e.seat_no) {
                state.broadcast_dashboard(&sid);
            }
        } else if e.role == "agent" && e.seat_no.is_some() {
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
