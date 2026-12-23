use crate::catalog::{format_error_message, get_scene_definition, get_unit_bundle};
use crate::cloud_control::CloudControlClient;
use crate::crypto::{verify_auth_token, AuthTokenPayload};
use crate::db::{FocusState, GuardState, OnlineSeatInfo};
use crate::db::ArenaDb;
use crate::db::classroom::read_session_plan;
use crate::db::metering::MeterWriteError;
use crate::discovery::get_lan_ip_addresses;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc::UnboundedSender;

const DASHBOARD_COALESCE_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone)]
pub struct SeatClaim {
    pub claim_token: String,
    pub client_version: Option<String>,
    pub claimed_at_ms: i64,
}

#[derive(Debug, Clone)]
pub struct WsClientEntry {
    pub id: u64,
    pub tx: UnboundedSender<String>,
    pub role: String,
    pub seat_no: Option<i64>,
    pub session_id: Option<String>,
    pub client_version: Option<String>,
    pub mac_address: Option<String>,
    pub hostname: Option<String>,
    pub client_platform: Option<String>,
    pub os_guard_active: bool,
}

#[derive(Debug, Clone)]
pub struct RuntimeTrackers {
    pub next_ws_id: u64,
    pub ws_clients: HashMap<u64, WsClientEntry>,
    pub active_seat_claims: HashMap<String, HashMap<i64, SeatClaim>>,
    pub running_seats_by_session: HashMap<String, HashSet<i64>>,
    pub focus_state_by_session: HashMap<String, HashMap<i64, FocusState>>,
    pub guard_state_by_session: HashMap<String, HashMap<i64, GuardState>>,
    pub class_code_failures: HashMap<String, (i64, i64)>,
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
            class_code_failures: HashMap::new(),
            last_dashboard_push: HashMap::new(),
            pending_dashboard_sessions: HashSet::new(),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<ArenaDb>,
    pub trackers: Arc<Mutex<RuntimeTrackers>>,
    pub cloud_control: CloudControlClient,
}

impl AppState {
    pub fn new(db: Arc<ArenaDb>) -> Self {
        let trackers = Arc::new(Mutex::new(RuntimeTrackers::default()));
        let db_for_count = db.clone();
        let trackers_for_count = trackers.clone();
        let get_online_count = Arc::new(move || -> usize {
            let active_sid: Option<String> = db_for_count.with_conn(|c| {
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
            let t = trackers_for_count.lock().unwrap();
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

        let state_ref_lock: Arc<Mutex<Option<AppState>>> = Arc::new(Mutex::new(None));
        let ref_for_lock = state_ref_lock.clone();
        let ref_for_policy = state_ref_lock.clone();

        let cloud_control = CloudControlClient::new(
            db.clone(),
            get_online_count,
            Arc::new(move |reason: String| {
                if let Some(st) = ref_for_lock.lock().unwrap().as_ref() {
                    let active_sids: Vec<String> = st.db.with_conn(|c| {
                        c.prepare("SELECT session_id FROM sessions WHERE status = 'active'")
                            .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                            .unwrap_or_default()
                    });
                    for sid in &active_sids {
                        st.db.with_conn(|c| {
                            let _ = c.execute("UPDATE sessions SET paused = 1 WHERE session_id = ?1", params![sid]);
                        });
                        st.broadcast_to_students(
                            sid,
                            &json!({ "event": "pause_all", "session_id": sid, "paused": true }),
                            None,
                        );
                        st.broadcast_dashboard(sid);
                    }
                    st.db.log_audit(
                        "hq_cloud",
                        "system",
                        "cloud_lockdown_broadcast",
                        &format!("总部远程锁定已立即暂停 {} 个进行中课堂：{reason}", active_sids.len()),
                    );
                }
            }),
            Arc::new(move || {
                if let Some(st) = ref_for_policy.lock().unwrap().as_ref() {
                    let active_sids: Vec<String> = st.db.with_conn(|c| {
                        c.prepare("SELECT session_id FROM sessions WHERE status = 'active'")
                            .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|x| x.flatten().collect()))
                            .unwrap_or_default()
                    });
                    for sid in &active_sids {
                        st.broadcast_dashboard(sid);
                    }
                }
            }),
        );

        let app_state = Self {
            db,
            trackers,
            cloud_control,
        };
        *state_ref_lock.lock().unwrap() = Some(app_state.clone());
        app_state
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
        let raw = serde_json::to_string(payload).unwrap_or_default();
        let event_name = payload.get("event").and_then(|v| v.as_str()).unwrap_or("");
        let mut dead = Vec::new();
        let mut t = self.trackers.lock().unwrap();
        for (id, c) in &t.ws_clients {
            if c.role != "student" {
                continue;
            }
            if let Some(ref c_sid) = c.session_id {
                if c_sid != session_id && event_name != "session_started" {
                    continue;
                }
            }
            if let Some(target) = only_seat_no {
                if c.seat_no != Some(target) {
                    continue;
                }
            }
            if c.tx.send(raw.clone()).is_err() {
                dead.push(*id);
            }
        }
        for id in dead {
            t.ws_clients.remove(&id);
        }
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
            if c.tx.send(raw.clone()).is_err() {
                dead.push(*id);
            }
        }
        for id in dead {
            t.ws_clients.remove(&id);
        }
    }

    pub fn broadcast_to_showcase_and_teachers(&self, payload: &Value) {
        let raw = serde_json::to_string(payload).unwrap_or_default();
        let mut dead = Vec::new();
        let mut t = self.trackers.lock().unwrap();
        for (id, c) in &t.ws_clients {
            if (c.role == "teacher" || c.role == "showcase") && c.tx.send(raw.clone()).is_err() {
                dead.push(*id);
            }
        }
        for id in dead {
            t.ws_clients.remove(&id);
        }
    }

    pub fn broadcast_dashboard(&self, session_id: &str) {
        let should_run_now = {
            let mut t = self.trackers.lock().unwrap();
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
                        let st = self.clone();
                        let sid = session_id.to_string();
                        handle.spawn(async move {
                            tokio::time::sleep(DASHBOARD_COALESCE_INTERVAL).await;
                            let should_flush = {
                                let mut tr = st.trackers.lock().unwrap();
                                tr.pending_dashboard_sessions.remove(&sid)
                            };
                            if should_flush {
                                st.flush_dashboard_now(&sid);
                            }
                        });
                        return;
                    }
                    // Fallback outside Tokio runtime: flush immediately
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
            self.flush_dashboard_now(session_id);
        }
    }

    fn flush_dashboard_now(&self, session_id: &str) {
        let (online, running, focus_map, guard_map, agent_seats) = {
            let mut t = self.trackers.lock().unwrap();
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

        let Some((seats, help_queue, session, active_unit_id)) = self.db.build_dashboard(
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
        self.broadcast_to_showcase_and_teachers(&msg);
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
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "code": "E107", "message": "无权执行此操作" })),
            )
                .into_response());
        };
        if !roles.contains(&user.role.as_str()) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "code": "E107", "message": "无权执行此操作" })),
            )
                .into_response());
        }
        let active: Option<i64> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT active FROM users WHERE uid = ?1 AND role = ?2",
                params![&user.uid, &user.role],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
        });
        if active != Some(1) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "code": "E107", "message": "账号已停用或不存在，请重新登录" })),
            )
                .into_response());
        }
        Ok(user)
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
        let unit_cfg = plan_units[idx].clone();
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

    pub fn build_discovery_payload(&self) -> Value {
        let cfg = self.db.get_config();
        let lic = self.db.get_current_license();
        let eval_lic = self.db.evaluate_current_license();
        let active_ses: Option<Value> = self.db.with_conn(|c| {
            c.query_row(
                "SELECT session_id, class_id, class_code, active_unit_index, paused, started_at, billing_mode FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
                [],
                |r| {
                    Ok(json!({
                        "session_id": r.get::<_, String>(0)?,
                        "class_id": r.get::<_, String>(1)?,
                        "class_code": r.get::<_, String>(2)?,
                        "active_unit_index": r.get::<_, i64>(3)?,
                        "paused": r.get::<_, i64>(4)?,
                        "started_at": r.get::<_, String>(5)?,
                        "billing_mode": r.get::<_, Option<String>>(6)?,
                    }))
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
            "occupied_seats": occupied_seats,
            "active_session": active_ses,
            "cloud_policy": self.cloud_control.get_state(),
        });
        if !self.db.production_mode {
            payload.as_object_mut().unwrap().insert(
                "demo_schools".to_string(),
                json!(crate::catalog::catalog().demo_school_options),
            );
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
    let mut obj = serde_json::Map::new();
    obj.insert("ok".to_string(), Value::Bool(false));
    obj.insert("code".to_string(), Value::String(code.to_string()));
    obj.insert(
        "message".to_string(),
        Value::String(format_error_message(code, audience, vars)),
    );
    if let Some(Value::Object(m)) = extra {
        for (k, v) in m {
            obj.insert(k, v);
        }
    }
    (status, Json(Value::Object(obj))).into_response()
}
