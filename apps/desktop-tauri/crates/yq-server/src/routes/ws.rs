use crate::crypto::verify_auth_token;
use crate::db::{FocusState, GuardState};
use crate::state::{AppState, WsClientEntry, WS_CLIENT_CHANNEL_CAPACITY};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use subtle::ConstantTimeEq;
use tokio::sync::mpsc;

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

fn check_claim_match(
    trackers: &crate::state::RuntimeTrackers,
    session_id: &str,
    seat_no: i64,
    provided: Option<&str>,
) -> bool {
    let expected_opt = trackers
        .active_seat_claims
        .get(session_id)
        .and_then(|m| m.get(&seat_no))
        .map(|c| c.claim_token.as_str())
        .filter(|s| !s.is_empty());
    match expected_opt {
        None => true,
        Some(expected) => provided
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some_and(|given| {
                given.len() == expected.len()
                    && bool::from(given.as_bytes().ct_eq(expected.as_bytes()))
            }),
    }
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<WsQuery>,
) -> impl IntoResponse {
    let role = match q.role.as_deref() {
        Some("teacher") => "teacher",
        Some("admin") => "admin",
        Some("showcase") => "showcase",
        Some("agent") => "agent",
        _ => "student",
    }
    .to_string();

    if role == "teacher" || role == "admin" || role == "showcase" {
        let auth_hdr = headers
            .get(axum::http::header::AUTHORIZATION)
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
            ok_role && matches!(row, Some((1, db_tv)) if db_tv == u.tv)
        } else {
            false
        };
        if !allowed {
            return axum::http::StatusCode::UNAUTHORIZED.into_response();
        }
    }

    let seat_capacity = state.db.get_seat_capacity();
    if role == "student" {
        if let Some(sno) = q.seat_no {
            if sno < 1 || sno > seat_capacity {
                return axum::http::StatusCode::FORBIDDEN.into_response();
            }
            if let Some(ref sid) = q.session_id {
                if state
                    .verify_student_claim(sid, sno, q.claim_token.as_deref())
                    .is_err()
                {
                    return axum::http::StatusCode::FORBIDDEN.into_response();
                }
            }
        }
    }

    let mac_address = q.mac.map(|m| m.trim().to_uppercase());
    let mut resolved_seat_no = q.seat_no;
    if role == "agent" && resolved_seat_no.is_none() {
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

    ws.on_upgrade(move |socket| {
        handle_socket(
            socket,
            state,
            role,
            resolved_seat_no,
            q.session_id,
            q.claim_token,
            q.client_version,
            mac_address,
        )
    })
}

#[allow(clippy::too_many_arguments)]
async fn handle_socket(
    socket: WebSocket,
    state: AppState,
    role: String,
    seat_no: Option<i64>,
    session_id: Option<String>,
    claim_token: Option<String>,
    client_version: Option<String>,
    mac_address: Option<String>,
) {
    let (mut sender, mut receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<String>(WS_CLIENT_CHANNEL_CAPACITY);

    let ws_id = {
        let mut t = state.trackers.lock().unwrap();
        let id = t.next_ws_id;
        t.next_ws_id += 1;
        t.ws_clients.insert(
            id,
            WsClientEntry {
                id,
                tx,
                role: role.clone(),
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
        while let Some(text) = rx.recv().await {
            if sender.send(Message::Text(text)).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(frame)) = receiver.next().await {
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
            "register" => {
                let cap = state.db.get_seat_capacity();
                let notify_sid = {
                    let mut t = state.trackers.lock().unwrap();
                    let cur_entry_meta = t.ws_clients.get(&ws_id).map(|e| {
                        (
                            e.role.clone(),
                            e.session_id.clone(),
                            e.seat_no,
                            e.claim_token.clone(),
                        )
                    });
                    let mut sid_opt = None;
                    let mut guard_update = None;
                    if let Some((e_role, cur_sid, cur_sno, cur_tok)) = cur_entry_meta {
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

                        let authorized = if e_role == "student" {
                            if let Some(sno) = next_sno {
                                if sno < 1 || sno > cap {
                                    false
                                } else if let Some(ref sid) = next_sid {
                                    check_claim_match(&t, sid, sno, next_tok.as_deref())
                                } else {
                                    true
                                }
                            } else {
                                true
                            }
                        } else {
                            true
                        };

                        if authorized {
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
                    sid_opt
                };
                if let Some(sid) = notify_sid {
                    state.broadcast_dashboard(&sid);
                }
            }
            "agent_register" if role == "agent" => {
                let mut lookup_mac = None;
                let needs_seat = {
                    let mut t = state.trackers.lock().unwrap();
                    if let Some(entry) = t.ws_clients.get_mut(&ws_id) {
                        if let Some(sno) = msg.get("seat_no").and_then(|v| v.as_i64()) {
                            if sno > 0 {
                                entry.seat_no = Some(sno);
                            }
                        }
                        if let Some(mac) = msg.get("mac_address").and_then(|v| v.as_str()) {
                            entry.mac_address = Some(mac.trim().to_uppercase());
                        }
                        if let Some(hn) = msg.get("hostname").and_then(|v| v.as_str()) {
                            entry.hostname = Some(hn.to_string());
                        }
                        if entry.seat_no.is_none() {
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
                    if let Some(sno) = found {
                        if let Some(entry) = state.trackers.lock().unwrap().ws_clients.get_mut(&ws_id) {
                            entry.seat_no = Some(sno);
                        }
                    }
                }
                if let Some(sid) = get_latest_active_session(&state) {
                    state.broadcast_dashboard(&sid);
                }
            }
            "guard_state" => {
                let notify = {
                    let mut t = state.trackers.lock().unwrap();
                    let ids = t.ws_clients.get(&ws_id).and_then(|e| {
                        let sid = e.session_id.clone()?;
                        let sno = e.seat_no?;
                        if e.role == "student" && !check_claim_match(&t, &sid, sno, e.claim_token.as_deref()) {
                            return None;
                        }
                        Some((sid, sno))
                    });
                    if let Some((sid, sno)) = ids {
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
                        Some(sid)
                    } else {
                        None
                    }
                };
                if let Some(sid) = notify {
                    state.broadcast_dashboard(&sid);
                }
            }
            "running_state" => {
                let notify = {
                    let mut t = state.trackers.lock().unwrap();
                    let ids = t.ws_clients.get(&ws_id).and_then(|e| {
                        let sid = e.session_id.clone()?;
                        let sno = e.seat_no?;
                        if e.role == "student" && !check_claim_match(&t, &sid, sno, e.claim_token.as_deref()) {
                            return None;
                        }
                        Some((sid, sno))
                    });
                    if let Some((sid, sno)) = ids {
                        let set = t.running_seats_by_session.entry(sid.clone()).or_default();
                        if msg.get("running").and_then(|v| v.as_bool()).unwrap_or(false) {
                            set.insert(sno);
                        } else {
                            set.remove(&sno);
                        }
                        Some(sid)
                    } else {
                        None
                    }
                };
                if let Some(sid) = notify {
                    state.broadcast_dashboard(&sid);
                }
            }
            "focus_state" => {
                let notify = {
                    let mut t = state.trackers.lock().unwrap();
                    let ids = t.ws_clients.get(&ws_id).and_then(|e| {
                        let sid = e.session_id.clone()?;
                        let sno = e.seat_no?;
                        if e.role == "student" && !check_claim_match(&t, &sid, sno, e.claim_token.as_deref()) {
                            return None;
                        }
                        Some((sid, sno))
                    });
                    if let Some((sid, sno)) = ids {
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
                        Some(sid)
                    } else {
                        None
                    }
                };
                if let Some(sid) = notify {
                    state.broadcast_dashboard(&sid);
                }
            }
            _ => {}
        }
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

    send_task.abort();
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
