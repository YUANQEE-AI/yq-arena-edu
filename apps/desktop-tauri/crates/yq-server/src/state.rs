use crate::catalog::{format_error_message_localized, get_scene_definition, get_unit_bundle};
use crate::cloud_control::CloudControlClient;
use crate::crypto::{verify_auth_token, AuthTokenPayload};
use crate::db::classroom::read_session_plan;
use crate::db::metering::MeterWriteError;
use crate::db::{ArenaDb, FocusState, GuardState, OnlineSeatInfo};
use crate::discovery::get_lan_ip_addresses;
use axum::extract::ConnectInfo;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::mpsc::Sender;
use tokio::sync::Notify;

const DASHBOARD_COALESCE_INTERVAL: Duration = Duration::from_millis(100);
pub const WS_CLIENT_CHANNEL_CAPACITY: usize = 64;
const MAX_CLASS_CODE_FAILURE_ENTRIES: usize = 2048;
const CLASS_CODE_STALE_MS: i64 = 5 * 60 * 1000;
pub const MAX_SHOWCASE_HANDOFFS: usize = 256;
pub const SHOWCASE_HANDOFF_TTL_MS: i64 = 60_000;
pub const TELEMETRY_RATE_WINDOW_MS: i64 = 60_000;
pub const TELEMETRY_RATE_MAX_PER_WINDOW: u32 = 60;
pub const MAX_TELEMETRY_RATE_ENTRIES: usize = 2048;

#[derive(Debug, Clone)]
pub struct SeatClaim {
    pub claim_token: String,
    pub client_version: Option<String>,
    pub claimed_at_ms: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct ClassCodeFailure {
    pub count: i64,
    pub locked_until_ms: i64,
    pub last_seen_ms: i64,
}

#[derive(Debug, Clone)]
pub struct ShowcaseHandoffEntry {
    pub token: String,
    pub uid: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct TelemetryRateWindow {
    pub count: u32,
    pub window_start_ms: i64,
}

#[derive(Debug, Clone)]
pub enum WsOutMsg {
    Text(String),
    Close(u16, &'static str),
}

#[derive(Debug, Clone)]
pub struct WsClientEntry {
    pub id: u64,
    pub tx: Sender<WsOutMsg>,
    pub force_close: Arc<Notify>,
    pub role: String,
    pub uid: Option<String>,
    pub token_version: Option<i64>,
    pub seat_no: Option<i64>,
    pub session_id: Option<String>,
    pub claim_token: Option<String>,
    pub client_version: Option<String>,
    pub mac_address: Option<String>,
    pub hostname: Option<String>,
    pub client_platform: Option<String>,
    pub os_guard_active: bool,
}

impl WsClientEntry {
    /// Proactively closes this WebSocket with RFC 6455 code 1008 even if the bounded `mpsc` queue
    /// is completely full (P2-9).
    pub fn close_unauthorized(&self) {
        let _ = self.tx.try_send(WsOutMsg::Close(1008, "Unauthorized"));
        self.force_close.notify_one();
    }
}

#[derive(Debug, Clone, Default)]
pub struct SessionControlState {
    pub focus_locked: bool,
    pub locked_seats: HashSet<i64>,
    pub black_screen: bool,
    pub black_screen_seats: HashSet<i64>,
    pub unblack_screen_seats: HashSet<i64>,
    pub black_screen_message: Option<String>,
    pub black_screen_seat_messages: HashMap<i64, String>,
    pub input_locked: bool,
    pub input_locked_seats: HashSet<i64>,
    pub unlocked_input_seats: HashSet<i64>,
}

#[derive(Debug, Clone)]
pub struct RuntimeTrackers {
    pub next_ws_id: u64,
    pub ws_clients: HashMap<u64, WsClientEntry>,
    pub active_seat_claims: HashMap<String, HashMap<i64, SeatClaim>>,
    pub running_seats_by_session: HashMap<String, HashSet<i64>>,
    pub focus_state_by_session: HashMap<String, HashMap<i64, FocusState>>,
    pub guard_state_by_session: HashMap<String, HashMap<i64, GuardState>>,
    pub session_control_state: HashMap<String, SessionControlState>,
    pub class_code_failures: HashMap<String, ClassCodeFailure>,
    pub conflict_help_last_ms: HashMap<String, i64>,
    pub showcase_handoffs: HashMap<String, ShowcaseHandoffEntry>,
    pub telemetry_rate_limits: HashMap<String, TelemetryRateWindow>,
    pub last_dashboard_push: HashMap<String, Instant>,
    pub pending_dashboard_sessions: HashSet<String>,
}

impl Default for RuntimeTrackers {
    fn default() -> Self {
        Self {
            next_ws_id: 1,
            ws_clients: HashMap::new(),
            active_seat_claims: HashMap::new(),
            running_seats_by_session: HashMap::new(),
            focus_state_by_session: HashMap::new(),
            guard_state_by_session: HashMap::new(),
            session_control_state: HashMap::new(),
            class_code_failures: HashMap::new(),
            conflict_help_last_ms: HashMap::new(),
            showcase_handoffs: HashMap::new(),
            telemetry_rate_limits: HashMap::new(),
            last_dashboard_push: HashMap::new(),
            pending_dashboard_sessions: HashSet::new(),
        }
    }
}

impl RuntimeTrackers {
    pub fn prune_class_code_failures(&mut self, now_ms: i64) {
        self.class_code_failures.retain(|_, f| {
            if f.locked_until_ms > 0 {
                f.locked_until_ms > now_ms
            } else {
                now_ms.saturating_sub(f.last_seen_ms) <= CLASS_CODE_STALE_MS
            }
        });
        while self.class_code_failures.len() >= MAX_CLASS_CODE_FAILURE_ENTRIES {
            let oldest = self
                .class_code_failures
                .iter()
                .min_by_key(|(_, f)| f.last_seen_ms)
                .map(|(k, _)| k.clone());
            match oldest {
                Some(k) => {
                    self.class_code_failures.remove(&k);
                }
                None => break,
            }
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<ArenaDb>,
    pub server_version: Arc<RwLock<String>>,
    pub trackers: Arc<Mutex<RuntimeTrackers>>,
    pub cloud_control: CloudControlClient,
}

fn broadcast_to_students_with(
    trackers: &Arc<Mutex<RuntimeTrackers>>,
    session_id: &str,
    payload: &Value,
    only_seat_no: Option<i64>,
) {
    let raw = serde_json::to_string(payload).unwrap_or_default();
    let event_name = payload.get("event").and_then(|v| v.as_str()).unwrap_or("");
    let is_lifecycle_event = matches!(event_name, "session_started" | "session_ended");
    let mut dead = Vec::new();
    let mut t = trackers.lock().unwrap();
    for (id, c) in &t.ws_clients {
        if c.role != "student" {
            continue;
        }
        // P2-6: Unauthenticated waiting students (session_id == None) may only receive
        // session_started / session_ended lifecycle broadcasts, never classroom/seat commands.
        if !is_lifecycle_event {
            if c.session_id.as_deref() != Some(session_id) {
                continue;
            }
        } else if let Some(ref c_sid) = c.session_id {
            if c_sid != session_id && event_name != "session_started" {
                continue;
            }
        }
        if let Some(target) = only_seat_no {
            if c.seat_no != Some(target) {
                continue;
            }
        }
        match c.tx.try_send(WsOutMsg::Text(raw.clone())) {
            Ok(()) | Err(TrySendError::Full(_)) => {}
            Err(TrySendError::Closed(_)) => dead.push(*id),
        }
    }
    for id in dead {
        t.ws_clients.remove(&id);
    }
}

fn broadcast_to_showcase_and_teachers_with(
    trackers: &Arc<Mutex<RuntimeTrackers>>,
    payload: &Value,
) {
    let raw = serde_json::to_string(payload).unwrap_or_default();
    let mut dead = Vec::new();
    let mut t = trackers.lock().unwrap();
    for (id, c) in &t.ws_clients {
        if c.role == "teacher" || c.role == "showcase" {
            match c.tx.try_send(WsOutMsg::Text(raw.clone())) {
                Ok(()) | Err(TrySendError::Full(_)) => {}
                Err(TrySendError::Closed(_)) => dead.push(*id),
            }
        }
    }
    for id in dead {
        t.ws_clients.remove(&id);
    }
}

fn flush_dashboard_now_with(
    db: &Arc<ArenaDb>,
    trackers: &Arc<Mutex<RuntimeTrackers>>,
    session_id: &str,
) {
    let (online, running, focus_map, guard_map, agent_seats) = {
        let mut t = trackers.lock().unwrap();
        let has_watchers = t
            .ws_clients
            .values()
            .any(|c| c.role == "teacher" || c.role == "showcase");
        if !has_watchers {
            return;
        }
        t.last_dashboard_push.insert(session_id.to_string(), Instant::now());
        let mut online = HashMap::new();
        if let Some(claims) = t.active_seat_claims.get(session_id) {
            for (sno, info) in claims {
                online.insert(
                    *sno,
                    OnlineSeatInfo {
                        client_version: info.client_version.clone(),
                    },
                );
            }
        }
        for c in t.ws_clients.values() {
            if c.role == "student" && c.session_id.as_deref() == Some(session_id) {
                if let Some(sno) = c.seat_no {
                    online.insert(
                        sno,
                        OnlineSeatInfo {
                            client_version: c.client_version.clone(),
                        },
                    );
                }
            }
        }
        let running = t
            .running_seats_by_session
            .get(session_id)
            .cloned()
            .unwrap_or_default();
        let focus = t.focus_state_by_session.get(session_id).cloned();
        let guard = t.guard_state_by_session.get(session_id).cloned();
        let agents: HashSet<i64> = t
            .ws_clients
            .values()
            .filter(|c| c.role == "agent")
            .filter_map(|c| c.seat_no)
            .collect();
        (online, running, focus, guard, agents)
    };

    let Some((seats, help_queue, session, active_unit_id)) = db.build_dashboard(
        session_id,
        &online,
        &running,
        focus_map.as_ref(),
        guard_map.as_ref(),
        Some(&agent_seats),
    ) else {
        return;
    };

    let locked_seats: Value =
        serde_json::from_str(session["locked_seats_json"].as_str().unwrap_or("[]"))
            .unwrap_or(json!([]));
    let black_seats: Value =
        serde_json::from_str(session["black_screen_seats_json"].as_str().unwrap_or("[]"))
            .unwrap_or(json!([]));
    let input_seats: Value =
        serde_json::from_str(session["input_locked_seats_json"].as_str().unwrap_or("[]"))
            .unwrap_or(json!([]));

    let msg = json!({
        "event": "dashboard_refresh",
        "session_id": session_id,
        "seats": seats,
        "help_queue": help_queue,
        "paused": session["paused"].as_bool().unwrap_or(false),
        "focus_locked": session["focus_locked"].as_bool().unwrap_or(false),
        "locked_seats": locked_seats,
        "black_screen": session["black_screen"].as_bool().unwrap_or(false),
        "black_screen_seats": black_seats,
        "input_locked": session["input_locked"].as_bool().unwrap_or(false),
        "input_locked_seats": input_seats,
        "unit_index": session["active_unit_index"].as_i64().unwrap_or(0),
        "active_unit_id": active_unit_id,
        "status": session["status"].as_str().unwrap_or("active"),
    });
    broadcast_to_showcase_and_teachers_with(trackers, &msg);
}

fn broadcast_dashboard_with(
    db: &Arc<ArenaDb>,
    trackers: &Arc<Mutex<RuntimeTrackers>>,
    session_id: &str,
) {
    let should_run_now = {
        let mut t = trackers.lock().unwrap();
        let has_watchers = t
            .ws_clients
            .values()
            .any(|c| c.role == "teacher" || c.role == "showcase");
        if !has_watchers {
            return;
        }
        let now = Instant::now();
        let recent = t
            .last_dashboard_push
            .get(session_id)
            .is_some_and(|prev| now.duration_since(*prev) < DASHBOARD_COALESCE_INTERVAL);
        if recent {
            let newly_scheduled = t.pending_dashboard_sessions.insert(session_id.to_string());
            if newly_scheduled {
                if let Ok(handle) = tokio::runtime::Handle::try_current() {
                    let db_c = db.clone();
                    let tr_c = trackers.clone();
                    let sid = session_id.to_string();
                    handle.spawn(async move {
                        tokio::time::sleep(DASHBOARD_COALESCE_INTERVAL).await;
                        let should_flush = {
                            let mut tr = tr_c.lock().unwrap();
                            tr.pending_dashboard_sessions.remove(&sid)
                        };
                        if should_flush {
                            let _ = tokio::task::spawn_blocking(move || {
                                flush_dashboard_now_with(&db_c, &tr_c, &sid);
                            })
                            .await;
                        }
                    });
                    return;
                }
                t.pending_dashboard_sessions.remove(session_id);
            } else {
                return;
            }
        }
        t.last_dashboard_push.insert(session_id.to_string(), now);
        t.pending_dashboard_sessions.remove(session_id);
        true
    };
    if should_run_now {
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            let db_c = db.clone();
            let tr_c = trackers.clone();
            let sid = session_id.to_string();
            handle.spawn_blocking(move || {
                flush_dashboard_now_with(&db_c, &tr_c, &sid);
            });
        } else {
            flush_dashboard_now_with(db, trackers, session_id);
        }
    }
}

impl AppState {
    pub fn new(db: Arc<ArenaDb>) -> Self {
        let mut initial_trackers = RuntimeTrackers::default();
        for (sid, map) in db.load_active_seat_claims() {
            let entry = initial_trackers.active_seat_claims.entry(sid).or_default();
            for (sno, (claim_token, client_version, claimed_at_ms)) in map {
                entry.insert(
                    sno,
                    SeatClaim {
                        claim_token,
                        client_version,
                        claimed_at_ms,
                    },
                );
            }
        }
        let trackers = Arc::new(Mutex::new(initial_trackers));
        // Use Weak references inside CloudControlClient callbacks to avoid any Arc cycle
        let weak_db_count = Arc::downgrade(&db);
        let weak_tr_count = Arc::downgrade(&trackers);
        let get_online_count = Arc::new(move || -> usize {
            let (Some(db_c), Some(tr_c)) = (weak_db_count.upgrade(), weak_tr_count.upgrade()) else {
                return 0;
            };
            let active_sid: Option<String> = db_c.with_conn(|c| {
                c.query_row(
                    "SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()
                .ok()
                .flatten()
            });
            let Some(sid) = active_sid else { return 0 };
            let t = tr_c.lock().unwrap();
            let mut set = HashSet::new();
            if let Some(claims) = t.active_seat_claims.get(&sid) {
                for sno in claims.keys() {
                    set.insert(*sno);
                }
            }
            for c in t.ws_clients.values() {
                if c.role == "student" && c.session_id.as_deref() == Some(&sid) {
                    if let Some(sno) = c.seat_no {
                        set.insert(sno);
                    }
                }
            }
            set.len()
        });

        let weak_db_lock = Arc::downgrade(&db);
        let weak_tr_lock = Arc::downgrade(&trackers);
        let weak_db_policy = Arc::downgrade(&db);
        let weak_tr_policy = Arc::downgrade(&trackers);
        let weak_tr_revoked = Arc::downgrade(&trackers);

        let cloud_control = CloudControlClient::new(
            db.clone(),
            get_online_count,
            Arc::new(move |reason: String| {
                let (Some(db_l), Some(tr_l)) = (weak_db_lock.upgrade(), weak_tr_lock.upgrade()) else {
                    return;
                };
                let active_sids: Vec<String> = db_l.with_conn(|c| {
                    c.prepare("SELECT session_id FROM sessions WHERE status = 'active'")
                        .and_then(|mut s| {
                            s.query_map([], |r| r.get::<_, String>(0))
                                .map(|x| x.flatten().collect())
                        })
                        .unwrap_or_default()
                });
                for sid in &active_sids {
                    db_l.with_conn(|c| {
                        let _ = c.execute("UPDATE sessions SET paused = 1 WHERE session_id = ?1", params![sid]);
                    });
                    broadcast_to_students_with(
                        &tr_l,
                        sid,
                        &json!({ "event": "pause_all", "session_id": sid, "paused": true }),
                        None,
                    );
                    broadcast_dashboard_with(&db_l, &tr_l, sid);
                }
                db_l.log_audit(
                    "hq_cloud",
                    "system",
                    "cloud_lockdown_broadcast",
                    &format!("总部远程锁定已立即暂停 {} 个进行中课堂：{reason}", active_sids.len()),
                );
            }),
            Arc::new(move || {
                let (Some(db_p), Some(tr_p)) = (weak_db_policy.upgrade(), weak_tr_policy.upgrade()) else {
                    return;
                };
                let active_sids: Vec<String> = db_p.with_conn(|c| {
                    c.prepare("SELECT session_id FROM sessions WHERE status = 'active'")
                        .and_then(|mut s| {
                            s.query_map([], |r| r.get::<_, String>(0))
                                .map(|x| x.flatten().collect())
                        })
                        .unwrap_or_default()
                });
                for sid in &active_sids {
                    broadcast_dashboard_with(&db_p, &tr_p, sid);
                }
            }),
            Arc::new(move |revoked_uids: &[String]| {
                let Some(tr_r) = weak_tr_revoked.upgrade() else {
                    return;
                };
                let mut t = tr_r.lock().unwrap();
                let mut to_remove = Vec::new();
                for (id, c) in &t.ws_clients {
                    if c.uid.as_ref().is_some_and(|u| revoked_uids.iter().any(|r| r == u)) {
                        c.close_unauthorized();
                        to_remove.push(*id);
                    }
                }
                for id in to_remove {
                    t.ws_clients.remove(&id);
                }
                t.showcase_handoffs
                    .retain(|_, h| !revoked_uids.iter().any(|r| r == &h.uid));
            }),
        );

        let server_version = db.cached_server_version.clone();
        Self {
            db,
            server_version,
            trackers,
            cloud_control,
        }
    }

    pub fn build_session_state_sync_event(&self, session_id: &str, seat_no: i64) -> Option<Value> {
        type SessionSyncRow = (String, i64, i64, i64, String, i64, String, i64, String);
        let row: Option<SessionSyncRow> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT status, active_unit_index, paused, focus_locked, locked_seats_json, black_screen, black_screen_seats_json, input_locked, input_locked_seats_json FROM sessions WHERE session_id = ?1",
                params![session_id],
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
        });
        let (
            status,
            active_unit_index,
            paused,
            db_focus_locked,
            locked_j,
            db_black_screen,
            black_j,
            db_input_locked,
            input_j,
        ) = row?;

        let (unit_id, work_status, work_saved_at, help_active, ended_at, revision_note) = self.db.with_conn(|c| {
            c.query_row(
                "WITH current AS (
                   SELECT s.session_id, s.ended_at,
                     json_extract(COALESCE(s.plan_units_snapshot_json, p.units_json), '$[' || s.active_unit_index || '].unit_id') AS uid
                   FROM sessions s LEFT JOIN lesson_plans p ON s.plan_id = p.plan_id WHERE s.session_id = ?1
                 )
                 SELECT uid, w.status, w.saved_at, EXISTS(
                   SELECT 1 FROM help_records WHERE session_id = ?1 AND seat_no = ?2 AND status = 'open'
                 ), ended_at, w.revision_note FROM current LEFT JOIN works w ON w.session_id = current.session_id AND w.seat_no = ?2 AND w.unit_id = uid",
                params![session_id, seat_no],
                |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?,
                        r.get::<_, bool>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?)),
            ).unwrap_or_default()
        });
        let is_active = status == "active";
        let locked_seats: Vec<i64> = serde_json::from_str(&locked_j).unwrap_or_default();
        let black_seats: Vec<i64> = serde_json::from_str(&black_j).unwrap_or_default();
        let input_seats: Vec<i64> = serde_json::from_str(&input_j).unwrap_or_default();

        let ctrl_opt = self
            .trackers
            .lock()
            .unwrap()
            .session_control_state
            .get(session_id)
            .cloned();

        let focus_locked = is_active
            && (db_focus_locked != 0 || ctrl_opt.as_ref().is_some_and(|c| c.focus_locked));
        let seat_locked = is_active
            && (locked_seats.contains(&seat_no)
                || ctrl_opt
                    .as_ref()
                    .is_some_and(|c| c.locked_seats.contains(&seat_no)));
        let seat_black = black_seats.contains(&seat_no)
            || ctrl_opt
                .as_ref()
                .is_some_and(|c| c.black_screen_seats.contains(&seat_no));
        let seat_unblack = ctrl_opt
            .as_ref()
            .is_some_and(|c| c.unblack_screen_seats.contains(&seat_no));
        let all_black =
            db_black_screen != 0 || ctrl_opt.as_ref().is_some_and(|c| c.black_screen);
        let black_screen = is_active && ((all_black && !seat_unblack) || seat_black);
        let black_screen_message = if black_screen {
            ctrl_opt
                .as_ref()
                .and_then(|c| {
                    c.black_screen_seat_messages
                        .get(&seat_no)
                        .cloned()
                        .or_else(|| c.black_screen_message.clone())
                })
                .or_else(|| {
                    Some(if seat_black && !all_black {
                        "请抬头看老师 · 教师已单独肃静黑屏".to_string()
                    } else {
                        "请抬头看老师 · 课堂肃静模式".to_string()
                    })
                })
        } else {
            None
        };
        let seat_unlocked_input = ctrl_opt
            .as_ref()
            .is_some_and(|c| c.unlocked_input_seats.contains(&seat_no));
        let all_input_locked =
            db_input_locked != 0 || ctrl_opt.as_ref().is_some_and(|c| c.input_locked);
        let input_locked = is_active
            && ((all_input_locked && !seat_unlocked_input)
                || input_seats.contains(&seat_no)
                || ctrl_opt
                    .as_ref()
                    .is_some_and(|c| c.input_locked_seats.contains(&seat_no)));

        Some(json!({
            "event": "session_state_sync",
            "payload": {
                "session_id": session_id,
                "status": status,
                "active_unit_index": active_unit_index,
                "active_unit_id": unit_id,
                "work_status": work_status,
                "work_saved_at": work_saved_at,
                "revision_note": revision_note,
                "help_active": is_active && help_active,
                "ended_at": ended_at,
                "paused": is_active && paused != 0,
                "focus_locked": focus_locked,
                "seat_locked": seat_locked,
                "black_screen": black_screen,
                "black_screen_message": black_screen_message,
                "input_locked": input_locked,
            }
        }))
    }

    pub fn set_seat_claim(
        &self,
        session_id: &str,
        seat_no: i64,
        claim_token: &str,
        client_version: Option<String>,
        claimed_at_iso: &str,
        claimed_at_ms: i64,
    ) {
        self.db.upsert_seat_claim(
            session_id,
            seat_no,
            claim_token,
            client_version.as_deref(),
            claimed_at_iso,
        );
        let mut t = self.trackers.lock().unwrap();
        let claims = t
            .active_seat_claims
            .entry(session_id.to_string())
            .or_default();
        claims.insert(
            seat_no,
            SeatClaim {
                claim_token: claim_token.to_string(),
                client_version,
                claimed_at_ms,
            },
        );
    }

    pub fn remove_seat_claim(&self, session_id: &str, seat_no: i64) {
        self.db.delete_seat_claim(session_id, seat_no);
        let mut t = self.trackers.lock().unwrap();
        if let Some(m) = t.active_seat_claims.get_mut(session_id) {
            m.remove(&seat_no);
        }
        if let Some(s) = t.running_seats_by_session.get_mut(session_id) {
            s.remove(&seat_no);
        }
    }

    /// Looks up the active/grace-period `claim_token` for `(session_id, seat_no)`, hydrating from
    /// SQLite if missing from memory. Returns `None` when unclaimed or expired (>24h post-session).
    pub fn get_seat_claim_token(&self, session_id: &str, seat_no: i64) -> Option<String> {
        {
            let t = self.trackers.lock().unwrap();
            if let Some(tok) = t
                .active_seat_claims
                .get(session_id)
                .and_then(|m| m.get(&seat_no))
                .map(|c| c.claim_token.clone())
                .filter(|tok| !tok.is_empty())
            {
                return Some(tok);
            }
        }
        let (tok, cv, claimed_at_ms, is_active) =
            self.db.get_persisted_seat_claim(session_id, seat_no)?;
        if is_active {
            let mut t = self.trackers.lock().unwrap();
            t.active_seat_claims
                .entry(session_id.to_string())
                .or_default()
                .insert(
                    seat_no,
                    SeatClaim {
                        claim_token: tok.clone(),
                        client_version: cv,
                        claimed_at_ms,
                    },
                );
        }
        Some(tok)
    }

    pub fn disconnect_ws_by_uid(&self, uid: &str, except_token_version: Option<i64>) {
        let mut t = self.trackers.lock().unwrap();
        let mut to_remove = Vec::new();
        for (id, c) in &t.ws_clients {
            if c.uid.as_deref() == Some(uid) {
                if except_token_version.is_some() && c.token_version == except_token_version {
                    continue;
                }
                c.close_unauthorized();
                to_remove.push(*id);
            }
        }
        for id in to_remove {
            t.ws_clients.remove(&id);
        }
        t.showcase_handoffs.retain(|_, h| h.uid != uid);
    }

    pub fn disconnect_ws_by_seat_claim(
        &self,
        session_id: &str,
        seat_no: i64,
        except_claim_token: Option<&str>,
    ) {
        let mut t = self.trackers.lock().unwrap();
        let mut to_remove = Vec::new();
        for (id, c) in &t.ws_clients {
            if c.role == "student"
                && c.session_id.as_deref() == Some(session_id)
                && c.seat_no == Some(seat_no)
            {
                let matches_new = except_claim_token.is_some_and(|keep| {
                    c.claim_token.as_deref().is_some_and(|cur| {
                        cur.len() == keep.len() && bool::from(cur.as_bytes().ct_eq(keep.as_bytes()))
                    })
                });
                if matches_new {
                    continue;
                }
                c.close_unauthorized();
                to_remove.push(*id);
            }
        }
        for id in to_remove {
            t.ws_clients.remove(&id);
        }
    }

    pub fn disconnect_all_ws(&self) {
        let mut t = self.trackers.lock().unwrap();
        for c in t.ws_clients.values() {
            c.close_unauthorized();
        }
        t.ws_clients.clear();
    }

    pub fn clear_session_trackers(&self, session_id: &str) {
        {
            let mut t = self.trackers.lock().unwrap();
            t.active_seat_claims.remove(session_id);
            t.running_seats_by_session.remove(session_id);
            t.focus_state_by_session.remove(session_id);
            t.guard_state_by_session.remove(session_id);
            t.session_control_state.remove(session_id);
            t.class_code_failures.clear();
            t.last_dashboard_push.remove(session_id);
            t.pending_dashboard_sessions.remove(session_id);
        }
        // Preserve this session's persisted seat_claims for 24h post-session offline sync;
        // only prune claims belonging to sessions that ended >24h ago.
        self.db.prune_expired_seat_claims();
    }

    pub fn clear_all_trackers(&self) {
        let restored = self.db.load_active_seat_claims();
        let mut t = self.trackers.lock().unwrap();
        t.active_seat_claims.clear();
        for (sid, map) in restored {
            let entry = t.active_seat_claims.entry(sid).or_default();
            for (sno, (claim_token, client_version, claimed_at_ms)) in map {
                entry.insert(
                    sno,
                    SeatClaim {
                        claim_token,
                        client_version,
                        claimed_at_ms,
                    },
                );
            }
        }
        t.running_seats_by_session.clear();
        t.focus_state_by_session.clear();
        t.guard_state_by_session.clear();
        t.session_control_state.clear();
        t.class_code_failures.clear();
        t.conflict_help_last_ms.clear();
        t.showcase_handoffs.clear();
        t.telemetry_rate_limits.clear();
        t.last_dashboard_push.clear();
        t.pending_dashboard_sessions.clear();
    }

    /// Fail-closed verification of a student's `claim_token` for `(session_id, seat_no)`.
    /// Rejects with `403 E102` when no claim exists, when expired (>24h post-session),
    /// or when the provided token does not match in constant time.
    pub fn verify_student_claim(
        &self,
        session_id: &str,
        seat_no: i64,
        provided_token: Option<&str>,
    ) -> Result<(), Response> {
        let Some(expected) = self.get_seat_claim_token(session_id, seat_no) else {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "ok": false,
                    "code": "E102",
                    "message": "座位会话凭证无效或尚未入座，请先验证入座",
                })),
            )
                .into_response());
        };
        let ok = provided_token
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some_and(|given| {
                given.len() == expected.len()
                    && bool::from(given.as_bytes().ct_eq(expected.as_bytes()))
            });
        if !ok {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "ok": false,
                    "code": "E102",
                    "message": "座位会话凭证无效或已被其他设备接管，请重新入座",
                })),
            )
                .into_response());
        }
        Ok(())
    }

    pub fn get_online_agent_seats(&self) -> HashSet<i64> {
        let t = self.trackers.lock().unwrap();
        t.ws_clients
            .values()
            .filter(|c| c.role == "agent")
            .filter_map(|c| c.seat_no)
            .collect()
    }

    pub fn get_online_seats_map(&self, session_id: &str) -> HashMap<i64, OnlineSeatInfo> {
        let t = self.trackers.lock().unwrap();
        let mut out = HashMap::new();
        if let Some(claims) = t.active_seat_claims.get(session_id) {
            for (sno, info) in claims {
                out.insert(
                    *sno,
                    OnlineSeatInfo {
                        client_version: info.client_version.clone(),
                    },
                );
            }
        }
        for c in t.ws_clients.values() {
            if c.role == "student" && c.session_id.as_deref() == Some(session_id) {
                if let Some(sno) = c.seat_no {
                    out.insert(
                        sno,
                        OnlineSeatInfo {
                            client_version: c.client_version.clone(),
                        },
                    );
                }
            }
        }
        out
    }

    pub fn broadcast_to_students(&self, session_id: &str, payload: &Value, only_seat_no: Option<i64>) {
        broadcast_to_students_with(&self.trackers, session_id, payload, only_seat_no);
    }

    pub fn broadcast_to_agents(&self, payload: &Value, only_seat_no: Option<i64>) {
        let raw = serde_json::to_string(payload).unwrap_or_default();
        let mut dead = Vec::new();
        let mut t = self.trackers.lock().unwrap();
        for (id, c) in &t.ws_clients {
            if c.role != "agent" {
                continue;
            }
            if let Some(target) = only_seat_no {
                if c.seat_no != Some(target) {
                    continue;
                }
            }
            match c.tx.try_send(WsOutMsg::Text(raw.clone())) {
                Ok(()) | Err(TrySendError::Full(_)) => {}
                Err(TrySendError::Closed(_)) => dead.push(*id),
            }
        }
        for id in dead {
            t.ws_clients.remove(&id);
        }
    }

    pub fn broadcast_to_showcase_and_teachers(&self, payload: &Value) {
        broadcast_to_showcase_and_teachers_with(&self.trackers, payload);
    }

    pub fn broadcast_dashboard(&self, session_id: &str) {
        broadcast_dashboard_with(&self.db, &self.trackers, session_id);
    }

    pub fn require_role(
        &self,
        headers: &HeaderMap,
        query_token: Option<&str>,
        roles: &[&str],
    ) -> Result<AuthTokenPayload, Response> {
        let auth_hdr = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok());
        let raw_tok = auth_hdr
            .and_then(|h| h.strip_prefix("Bearer "))
            .or(query_token)
            .unwrap_or("");
        if raw_tok.is_empty() {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "code": "E107", "message": "请先登录" })),
            )
                .into_response());
        }
        let secret = self.db.get_config().token_secret_hex;
        let Some(user) = verify_auth_token(raw_tok, &secret) else {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "code": "E107", "message": "登录已失效，请重新登录" })),
            )
                .into_response());
        };
        let row: Option<(i64, i64)> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT active, COALESCE(token_version, 1) FROM users WHERE uid = ?1 AND role = ?2",
                params![&user.uid, &user.role],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()
        });
        match row {
            Some((1, db_tv)) if db_tv == user.tv => {
                if !roles.contains(&user.role.as_str()) {
                    return Err((
                        StatusCode::FORBIDDEN,
                        Json(json!({ "ok": false, "code": "E107", "message": "无权执行此操作" })),
                    )
                        .into_response());
                }
                Ok(user)
            }
            _ => Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "code": "E107", "message": "账号已停用、密码已变更或凭证已失效，请重新登录" })),
            )
                .into_response()),
        }
    }

    pub fn get_effective_seat_students(
        &self,
        session_id: &str,
        seat_no: i64,
    ) -> (Vec<String>, Vec<String>, String, bool) {
        let ses: Option<(String, String, String)> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT class_id, temp_seating_json, absent_nos_json FROM sessions WHERE session_id = ?1",
                params![session_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten()
        });
        let Some((class_id, temp_j, abs_j)) = ses else {
            return (vec![], vec![], "name".to_string(), false);
        };
        let (display_mode, is_batch): (String, bool) = self.db.with_conn(|c| {
            c.query_row(
                "SELECT display_mode, is_batch FROM classes WHERE class_id = ?1",
                params![&class_id],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
            )
            .unwrap_or(("name".to_string(), false))
        });
        if is_batch {
            let suffix: String = session_id.chars().rev().take(4).collect::<String>().chars().rev().collect();
            return (
                vec![format!("BATCH-{suffix}-{seat_no:02}")],
                vec![format!("研学 {seat_no:02} 号")],
                "name".to_string(),
                true,
            );
        }
        let temp: HashMap<String, Vec<String>> = serde_json::from_str(&temp_j).unwrap_or_default();
        let absent: HashSet<String> = serde_json::from_str::<Vec<String>>(&abs_j)
            .unwrap_or_default()
            .into_iter()
            .collect();
        let nos = match temp.get(&seat_no.to_string()) {
            Some(v) => v.clone(),
            None => self.db.with_conn(|c| {
                c.query_row(
                    "SELECT student_nos_json FROM seat_maps WHERE class_id = ?1 AND seat_no = ?2",
                    params![&class_id, seat_no],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .ok()
                .flatten()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
            }),
        };
        let present: Vec<String> = nos
            .into_iter()
            .filter(|n| !absent.contains(n))
            .take(2)
            .collect();
        let display_names = if display_mode == "student_no" || present.is_empty() {
            present.clone()
        } else {
            let name_map = self.db.get_student_name_map_for_nos(&present);
            present
                .iter()
                .map(|n| name_map.get(n).cloned().unwrap_or_else(|| n.clone()))
                .collect()
        };
        (present, display_names, display_mode, false)
    }

    pub fn build_unit_context_for_session(
        &self,
        session_id: &str,
        active_unit_index: i64,
    ) -> Option<SessionUnitContext> {
        let (plan_id, title, units_json) = self.db.with_conn(|c| read_session_plan(c, session_id)).ok()?;
        let plan_units: Vec<Value> = serde_json::from_str(&units_json).unwrap_or_default();
        if plan_units.is_empty() {
            return None;
        }
        let idx = (active_unit_index.max(0) as usize).min(plan_units.len() - 1);
        let unit_cfg = crate::catalog::normalize_lesson_settings(&plan_units[idx]).unwrap_or_else(|| plan_units[idx].clone());
        let unit_id = unit_cfg["unit_id"].as_str()?;
        let bundle = get_unit_bundle(unit_id)?;
        let default_scene_id = bundle.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("SCN-XIAOQU-01");
        let effective_scene_id = unit_cfg
            .get("override_scene_id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(default_scene_id);
        let scene = get_scene_definition(effective_scene_id);
        let mut task = bundle["task"].clone();
        if let Some(scene_obj) = task.get_mut("scene").and_then(|v| v.as_object_mut()) {
            scene_obj.insert("scene_id".to_string(), Value::String(effective_scene_id.to_string()));
            // P1-10: When overriding scene (e.g. SCN-CAMPUS-CUSTOM-01), preserve custom scene anchor labels
            if effective_scene_id != default_scene_id {
                if let (Some(task_anchors), Some(scene_anchors)) = (
                    scene_obj.get_mut("anchors").and_then(|v| v.as_array_mut()),
                    scene.get("defaultAnchors").and_then(|v| v.as_object()),
                ) {
                    for anchor in task_anchors.iter_mut() {
                        let Some(a_obj) = anchor.as_object_mut() else { continue };
                        let Some(aid) = a_obj.get("id").and_then(|v| v.as_str()).map(str::to_string) else { continue };
                        let Some(custom) = scene_anchors.get(&aid).and_then(|v| v.as_object()) else { continue };
                        if let Some(lbl) = custom.get("label").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            a_obj.insert("label".to_string(), Value::String(lbl.to_string()));
                        }
                        if let Some(st) = custom.get("signText").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            a_obj.insert("signText".to_string(), Value::String(st.to_string()));
                        }
                        if let Some(mv) = custom.get("meterValue").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            a_obj.insert("meterValue".to_string(), Value::String(mv.to_string()));
                        }
                    }
                }
            }
        }
        if let Some(allowed) = unit_cfg.get("allowed_blocks").and_then(|v| v.as_array()) {
            if !allowed.is_empty() {
                if let Some(blocks_obj) = task.get_mut("blocks").and_then(|v| v.as_object_mut()) {
                    blocks_obj.insert("whitelist".to_string(), Value::Array(allowed.clone()));
                }
            }
        }
        if let Some(open_params) = unit_cfg.get("open_params") {
            if let Some(task_obj) = task.as_object_mut() {
                task_obj.insert("params".to_string(), open_params.clone());
            }
        }
        let plan_obj = json!({ "plan_id": plan_id, "title": title, "units_json": units_json });
        Some((plan_obj, plan_units, idx, unit_cfg, bundle, task, scene))
    }

    pub fn build_discovery_payload(&self, include_class_code: bool) -> Value {
        let autofill = std::env::var("YQ_PUBLIC_DEMO_AUTOFILL").as_deref() == Ok("1");
        self.build_discovery_payload_with_autofill(include_class_code, autofill)
    }

    pub(crate) fn build_discovery_payload_with_autofill(
        &self,
        include_class_code: bool,
        public_demo_autofill: bool,
    ) -> Value {
        let cfg = self.db.get_config();
        let lic = self.db.get_current_license();
        let eval_lic = self.db.evaluate_current_license();
        let mut active_class_code: Option<String> = None;
        let active_ses: Option<Value> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT session_id, class_id, class_code, active_unit_index, paused, started_at, billing_mode FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
                [],
                |r| {
                    let mut obj = serde_json::Map::new();
                    obj.insert("session_id".to_string(), json!(r.get::<_, String>(0)?));
                    obj.insert("class_id".to_string(), json!(r.get::<_, String>(1)?));
                    let code: String = r.get(2)?;
                    obj.insert("has_class_code".to_string(), json!(!code.is_empty()));
                    if !code.is_empty() {
                        active_class_code = Some(code.clone());
                    }
                    if include_class_code {
                        obj.insert("class_code".to_string(), json!(code));
                    }
                    obj.insert("active_unit_index".to_string(), json!(r.get::<_, i64>(3)?));
                    obj.insert("paused".to_string(), json!(r.get::<_, i64>(4)?));
                    obj.insert("started_at".to_string(), json!(r.get::<_, String>(5)?));
                    obj.insert("billing_mode".to_string(), json!(r.get::<_, Option<String>>(6)?));
                    Ok(Value::Object(obj))
                },
            )
            .optional()
            .ok()
            .flatten()
        });
        let occupied_seats: Vec<i64> = if let Some(ref s) = active_ses {
            let sid = s["session_id"].as_str().unwrap_or("");
            let mut list: Vec<i64> = self.get_online_seats_map(sid).keys().copied().collect();
            list.sort();
            list
        } else {
            vec![]
        };
        let meter_state = if eval_lic.meter_enabled {
            Some(self.db.get_meter_state())
        } else {
            None
        };
        let mut payload = json!({
            "ok": true,
            "service": "yq-arena-os-edu",
            "product_name": "YQ Arena 具身智能教育实训平台",
            "runtime_mode": if self.db.production_mode { "production" } else { "demo" },
            "server_serial": cfg.server_serial,
            "school_name": cfg.school_name,
            "venue_name": cfg.venue_name,
            "network_address": cfg.network_address,
            "lan_ips": get_lan_ip_addresses(),
            "server_version": cfg.server_version,
            "runtime_version": cfg.runtime_version,
            "client_version": cfg.client_version,
            "curriculum_version_label": cfg.curriculum_version_label,
            "setup_completed": cfg.setup_completed,
            "has_valid_license": lic.is_some(),
            "seat_capacity": self.db.get_seat_capacity(),
            "lab_seat_claim_mode": cfg.lab_seat_claim_mode,
            "license_type": eval_lic.license_type,
            "sku": eval_lic.sku,
            "expire_at": eval_lic.expire_at,
            "license_expired": eval_lic.expired,
            "days_until_expiry": eval_lic.days_until_expiry,
            "expiring_soon": eval_lic.expiring_soon,
            "watermark_text": eval_lic.watermark_text,
            "meter_enabled": eval_lic.meter_enabled,
            "meter_balance": meter_state.as_ref().and_then(|m| m["balance"].as_i64()),
            "meter_security_locked": meter_state.as_ref().and_then(|m| m["security_locked"].as_bool()).unwrap_or(false),
            "country_code": eval_lic.country_code,
            "locale": eval_lic.locale,
            "default_locale": cfg.default_locale,
            "occupied_seats": occupied_seats,
            "active_session": active_ses,
            "cloud_policy": self.cloud_control.get_state(),
        });
        if !self.db.production_mode {
            let map = payload.as_object_mut().unwrap();
            map.insert(
                "demo_schools".to_string(),
                json!(crate::catalog::catalog().demo_school_options),
            );
            if public_demo_autofill {
                let teacher_user = std::env::var("YQ_DEMO_TEACHER_USER")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "teacher".to_string());
                let teacher_pass = std::env::var("YQ_DEMO_TEACHER_PASSWORD")
                    .ok()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "teacher123".to_string());
                let admin_user = std::env::var("YQ_DEMO_ADMIN_USER")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "admin".to_string());
                let admin_pass = std::env::var("YQ_DEMO_ADMIN_PASSWORD")
                    .ok()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "admin123".to_string());
                map.insert(
                    "demo_quick_login".to_string(),
                    json!({
                        "enabled": true,
                        "teacher": { "username": teacher_user, "password": teacher_pass },
                        "admin": { "username": admin_user, "password": admin_pass },
                        "student_class_code": active_class_code,
                        "student_seat_no": 7,
                    }),
                );
            }
        }
        payload
    }
}

pub type SessionUnitContext = (Value, Vec<Value>, usize, Value, &'static Value, Value, &'static Value);

pub fn normalize_client_ip(raw: Option<&str>) -> String {
    let Some(r) = raw else { return String::new() };
    let first = r.split(',').next().unwrap_or("").trim();
    if let Some(rest) = first.strip_prefix("::ffff:") {
        rest.to_string()
    } else if first == "::1" {
        "127.0.0.1".to_string()
    } else {
        first.to_string()
    }
}

fn canonicalize_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        },
        v4 => v4,
    }
}

fn parse_ip_token(raw: &str) -> Option<IpAddr> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        return Some(canonicalize_ip(ip));
    }
    if let Ok(sa) = trimmed.parse::<SocketAddr>() {
        return Some(canonicalize_ip(sa.ip()));
    }
    if let Some(inner) = trimmed.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        if let Ok(ip) = inner.parse::<IpAddr>() {
            return Some(canonicalize_ip(ip));
        }
    }
    None
}

fn parse_trusted_proxy_entries(csv: Option<&str>) -> Vec<(IpAddr, u8)> {
    let raw = csv.map(str::trim).filter(|s| !s.is_empty());
    let source = raw.unwrap_or("127.0.0.1,::1");
    let mut out = Vec::new();
    for item in source.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        if let Some((ip_part, prefix_part)) = item.split_once('/') {
            let Ok(raw_ip) = ip_part.trim().parse::<IpAddr>() else {
                continue;
            };
            let Ok(prefix) = prefix_part.trim().parse::<u8>() else {
                continue;
            };
            match raw_ip {
                IpAddr::V4(v4) if prefix <= 32 => out.push((IpAddr::V4(v4), prefix)),
                IpAddr::V6(v6) if prefix <= 128 => {
                    if let Some(v4) = v6.to_ipv4_mapped() {
                        if prefix >= 96 {
                            out.push((IpAddr::V4(v4), prefix - 96));
                        }
                    } else {
                        out.push((IpAddr::V6(v6), prefix));
                    }
                }
                _ => {}
            }
        } else if let Some(ip) = parse_ip_token(item) {
            let max_prefix = match ip {
                IpAddr::V4(_) => 32,
                IpAddr::V6(_) => 128,
            };
            out.push((ip, max_prefix));
        }
    }
    if out.is_empty() {
        out.push((IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 32));
        out.push((IpAddr::V6(std::net::Ipv6Addr::LOCALHOST), 128));
    }
    out
}

fn ip_matches_trusted(ip: IpAddr, trusted: &[(IpAddr, u8)]) -> bool {
    let canon = canonicalize_ip(ip);
    for &(net, prefix) in trusted {
        match (canon, net) {
            (IpAddr::V4(a), IpAddr::V4(b)) => {
                if prefix == 0 {
                    return true;
                }
                let mask = !0u32 << (32 - prefix);
                if (u32::from(a) & mask) == (u32::from(b) & mask) {
                    return true;
                }
            }
            (IpAddr::V6(a), IpAddr::V6(b)) => {
                if prefix == 0 {
                    return true;
                }
                let mask = !0u128 << (128 - prefix);
                if (u128::from(a) & mask) == (u128::from(b) & mask) {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

pub fn is_trusted_proxy_peer_with_config(
    peer_addr: Option<SocketAddr>,
    trust_proxy: bool,
    trusted_proxies_csv: Option<&str>,
) -> bool {
    if !trust_proxy {
        return false;
    }
    let Some(sa) = peer_addr else {
        return false;
    };
    let trusted = parse_trusted_proxy_entries(trusted_proxies_csv);
    ip_matches_trusted(sa.ip(), &trusted)
}

pub fn is_trusted_proxy_peer(peer_addr: Option<SocketAddr>) -> bool {
    let trust_proxy = std::env::var("YQ_TRUST_PROXY").as_deref() == Ok("1");
    if !trust_proxy {
        return false;
    }
    let proxies_env = std::env::var("YQ_TRUSTED_PROXIES").ok();
    is_trusted_proxy_peer_with_config(peer_addr, true, proxies_env.as_deref())
}

pub fn extract_client_ip_with_config(
    headers: &HeaderMap,
    peer_addr: Option<SocketAddr>,
    trust_proxy: bool,
    trusted_proxies_csv: Option<&str>,
) -> String {
    let Some(sa) = peer_addr else {
        return String::new();
    };
    let peer_ip = canonicalize_ip(sa.ip());
    if trust_proxy {
        let trusted = parse_trusted_proxy_entries(trusted_proxies_csv);
        if ip_matches_trusted(peer_ip, &trusted) {
            let hops: Vec<&str> = headers
                .get_all("x-forwarded-for")
                .iter()
                .filter_map(|v| v.to_str().ok())
                .flat_map(|s| s.split(','))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect();
            if !hops.is_empty() {
                let mut last_valid: Option<IpAddr> = None;
                for hop in hops.iter().rev() {
                    let Some(hop_ip) = parse_ip_token(hop) else {
                        break;
                    };
                    last_valid = Some(hop_ip);
                    if !ip_matches_trusted(hop_ip, &trusted) {
                        return normalize_client_ip(Some(&hop_ip.to_string()));
                    }
                }
                if let Some(ip) = last_valid {
                    return normalize_client_ip(Some(&ip.to_string()));
                }
            }
        }
    }
    normalize_client_ip(Some(&peer_ip.to_string()))
}

pub fn extract_client_ip(headers: &HeaderMap, addr: Option<&ConnectInfo<SocketAddr>>) -> String {
    let trust_proxy = std::env::var("YQ_TRUST_PROXY").as_deref() == Ok("1");
    let proxies_env = if trust_proxy {
        std::env::var("YQ_TRUSTED_PROXIES").ok()
    } else {
        None
    };
    extract_client_ip_with_config(
        headers,
        addr.map(|c| c.0),
        trust_proxy,
        proxies_env.as_deref(),
    )
}

fn percent_encode_rfc5987(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Safe Content-Disposition header builder that never panics under `panic = "abort"`.
/// Provides an ASCII fallback `filename="..."` plus RFC 5987 `filename*=UTF-8''...`.
pub fn content_disposition_attachment(filename: &str) -> HeaderValue {
    let cleaned: String = filename
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '"' | '\\' | '/' | ';'))
        .collect();
    let ascii_fallback: String = cleaned
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let ascii_safe = if ascii_fallback.trim_matches(['_', '.']).is_empty() {
        "download".to_string()
    } else {
        ascii_fallback
    };
    let utf8_name = if cleaned.is_empty() {
        ascii_safe.as_str()
    } else {
        cleaned.as_str()
    };
    let encoded = percent_encode_rfc5987(utf8_name);
    let raw = format!("attachment; filename=\"{ascii_safe}\"; filename*=UTF-8''{encoded}");
    HeaderValue::from_str(&raw)
        .unwrap_or_else(|_| HeaderValue::from_static("attachment; filename=\"download\""))
}

pub fn meter_write_error(error: MeterWriteError, audience: &str) -> Response {
    match error {
        MeterWriteError::Rejected(code, detail) => {
            let status = if code == "E407" { StatusCode::CONFLICT } else { StatusCode::FORBIDDEN };
            api_error(status, code, audience, &[], Some(json!({ "detail": detail })))
        }
        MeterWriteError::Storage(error) => {
            eprintln!("Metering write failed: {error}");
            (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "课时或点数未保存，请稍后重试" }))).into_response()
        }
    }
}

pub fn api_error(
    status: StatusCode,
    code: &str,
    audience: &str,
    vars: &[(&str, String)],
    extra: Option<Value>,
) -> Response {
    api_error_locale(status, code, audience, vars, extra, "zh-CN")
}

pub fn api_error_locale(
    status: StatusCode,
    code: &str,
    audience: &str,
    vars: &[(&str, String)],
    extra: Option<Value>,
    locale: &str,
) -> Response {
    let mut obj = serde_json::Map::new();
    obj.insert("ok".to_string(), Value::Bool(false));
    obj.insert("code".to_string(), Value::String(code.to_string()));
    obj.insert(
        "message".to_string(),
        Value::String(format_error_message_localized(code, audience, vars, locale)),
    );
    if let Some(Value::Object(m)) = extra {
        for (k, v) in m {
            obj.insert(k, v);
        }
    }
    (status, Json(Value::Object(obj))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::ArenaDbOptions;

    #[test]
    fn content_disposition_handles_non_ascii_and_control_chars_without_panicking() {
        let hv1 = content_disposition_attachment("三年级成绩单\r\n\";evil.xlsx");
        let s1 = hv1.to_str().unwrap();
        assert!(s1.starts_with("attachment; filename=\""));
        assert!(s1.contains("filename*=UTF-8''"));
        assert!(!s1.contains('\r') && !s1.contains('\n'));

        let hv2 = content_disposition_attachment("");
        assert!(hv2.to_str().unwrap().contains("filename=\"download\""));

        let hv3 = content_disposition_attachment("grades_cls_3_2.csv");
        assert!(hv3.to_str().unwrap().contains("filename=\"grades_cls_3_2.csv\""));
    }

    #[test]
    fn app_state_has_no_arc_reference_cycle() {
        let tmp = std::env::temp_dir().join(format!("yq-cycle-test-{}", rand::random::<u64>()));
        let db = Arc::new(
            ArenaDb::open(ArenaDbOptions {
                data_dir: tmp.clone(),
                backup_dir: None,
                fresh_install: false,
                production_mode: false,
                vendor_public_key_pem: None,
                server_serial: None,
                default_hq_api_url: None,
            })
            .unwrap(),
        );
        let weak_db = Arc::downgrade(&db);
        let state = AppState::new(db);
        let weak_tr = Arc::downgrade(&state.trackers);
        drop(state);
        assert!(weak_db.upgrade().is_none(), "ArenaDb leaked via Arc cycle");
        assert!(weak_tr.upgrade().is_none(), "RuntimeTrackers leaked via Arc cycle");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn demo_quick_login_strictly_isolated_in_production_mode() {
        let tmp_prod = std::env::temp_dir().join(format!("yq-dql-prod-{}", rand::random::<u64>()));
        let prod_db = Arc::new(
            ArenaDb::open(ArenaDbOptions {
                data_dir: tmp_prod.clone(),
                backup_dir: None,
                fresh_install: true,
                production_mode: true,
                vendor_public_key_pem: None,
                server_serial: None,
                default_hq_api_url: None,
            })
            .unwrap(),
        );
        let prod_state = AppState::new(prod_db);
        let prod_payload = prod_state.build_discovery_payload_with_autofill(false, true);
        assert_eq!(prod_payload["runtime_mode"], "production");
        assert!(
            prod_payload.get("demo_quick_login").is_none(),
            "production mode must NEVER expose demo_quick_login even when YQ_PUBLIC_DEMO_AUTOFILL=1"
        );
        assert!(
            prod_payload.get("demo_schools").is_none(),
            "production mode must NEVER expose demo_schools"
        );
        drop(prod_state);
        let _ = std::fs::remove_dir_all(&tmp_prod);

        let tmp_demo = std::env::temp_dir().join(format!("yq-dql-demo-{}", rand::random::<u64>()));
        let demo_db = Arc::new(
            ArenaDb::open(ArenaDbOptions {
                data_dir: tmp_demo.clone(),
                backup_dir: None,
                fresh_install: false,
                production_mode: false,
                vendor_public_key_pem: None,
                server_serial: None,
                default_hq_api_url: None,
            })
            .unwrap(),
        );
        let demo_state = AppState::new(demo_db);
        let demo_off = demo_state.build_discovery_payload_with_autofill(false, false);
        assert_eq!(demo_off["runtime_mode"], "demo");
        assert!(demo_off.get("demo_quick_login").is_none());

        let demo_on = demo_state.build_discovery_payload_with_autofill(false, true);
        assert_eq!(demo_on["demo_quick_login"]["enabled"], true);
        assert!(demo_on["demo_quick_login"]["teacher"]["username"].is_string());
        assert!(demo_on["demo_quick_login"]["admin"]["username"].is_string());
        drop(demo_state);
        let _ = std::fs::remove_dir_all(&tmp_demo);
    }

    #[test]
    fn extract_client_ip_walks_xff_right_to_left_and_enforces_trusted_proxies_cidr() {
        let mut h = HeaderMap::new();
        h.insert(
            "x-forwarded-for",
            HeaderValue::from_static("192.168.10.5, 203.0.113.7, 10.0.0.5"),
        );

        // Trust proxy disabled -> always peer IP
        let loopback: SocketAddr = "127.0.0.1:54321".parse().unwrap();
        assert_eq!(
            extract_client_ip_with_config(&h, Some(loopback), false, None),
            "127.0.0.1"
        );

        // Untrusted LAN peer cannot spoof XFF even when YQ_TRUST_PROXY=1
        let untrusted_peer: SocketAddr = "192.168.10.99:54321".parse().unwrap();
        assert_eq!(
            extract_client_ip_with_config(&h, Some(untrusted_peer), true, Some("127.0.0.1,::1,10.0.0.0/8")),
            "192.168.10.99"
        );

        // Trusted proxy chain (127.0.0.1 -> 10.0.0.5) returns rightmost untrusted hop (203.0.113.7),
        // ignoring attacker-spoofed leftmost 192.168.10.5!
        assert_eq!(
            extract_client_ip_with_config(&h, Some(loopback), true, Some("127.0.0.1,::1,10.0.0.0/8")),
            "203.0.113.7"
        );

        // Single trusted proxy (default 127.0.0.1,::1) treats 10.0.0.5 as untrusted client hop
        assert_eq!(
            extract_client_ip_with_config(&h, Some(loopback), true, None),
            "10.0.0.5"
        );

        // IPv6 CIDR matching
        let mut h_v6 = HeaderMap::new();
        h_v6.insert(
            "x-forwarded-for",
            HeaderValue::from_static("127.0.0.1, 198.51.100.42, fd00::5"),
        );
        let proxy_v6: SocketAddr = "[fd00::1]:443".parse().unwrap();
        assert_eq!(
            extract_client_ip_with_config(&h_v6, Some(proxy_v6), true, Some("fd00::/8")),
            "198.51.100.42"
        );
    }
}
