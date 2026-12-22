use crate::crypto::{verify_signed_license_file, verify_signed_teacher_roster};
use crate::db::{CommandAck, PersistedCloudPolicy};
use crate::db::ArenaDb;
use chrono::Utc;
use hmac::{Hmac, Mac};
use rand::RngCore;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type HmacSha256 = Hmac<Sha256>;

pub const DEFAULT_OFFICIAL_HQ_API_URL: &str = "https://edu.arena.yuanqee.cn/master/api/v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPolicyState {
    pub hq_connected: bool,
    pub registered: bool,
    pub locked: bool,
    pub lock_reason: Option<String>,
    pub announcement: Option<String>,
    pub synced_at: Option<String>,
    pub last_command_ack: Option<CommandAck>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudConfigSummary {
    pub hq_api_url: String,
    pub hq_sync_enabled: bool,
    pub has_device_secret: bool,
    pub device_secret_hint: Option<String>,
    pub has_hq_public_key: bool,
    pub source: String,
}

#[derive(Clone)]
pub struct CloudControlClient {
    db: Arc<ArenaDb>,
    client: Client,
    state: Arc<Mutex<CloudPolicyState>>,
    login_sync_cooldown_until: Arc<Mutex<Option<Instant>>>,
    login_sync_lock: Arc<tokio::sync::Mutex<()>>,
    get_online_seats: Arc<dyn Fn() -> usize + Send + Sync>,
    on_lockdown_activated: Arc<dyn Fn(String) + Send + Sync>,
    on_policy_changed: Arc<dyn Fn() + Send + Sync>,
}

impl CloudControlClient {
    pub fn new(
        db: Arc<ArenaDb>,
        get_online_seats: Arc<dyn Fn() -> usize + Send + Sync>,
        on_lockdown_activated: Arc<dyn Fn(String) + Send + Sync>,
        on_policy_changed: Arc<dyn Fn() + Send + Sync>,
    ) -> Self {
        let p = db.get_persisted_cloud_policy();
        let initial = CloudPolicyState {
            hq_connected: false,
            registered: p.registered,
            locked: p.locked,
            lock_reason: p.lock_reason,
            announcement: p.announcement,
            synced_at: p.synced_at,
            last_command_ack: p.last_command_ack,
        };
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            db,
            client,
            state: Arc::new(Mutex::new(initial)),
            login_sync_cooldown_until: Arc::new(Mutex::new(None)),
            login_sync_lock: Arc::new(tokio::sync::Mutex::new(())),
            get_online_seats,
            on_lockdown_activated,
            on_policy_changed,
        }
    }

    pub fn get_state(&self) -> CloudPolicyState {
        self.state.lock().unwrap().clone()
    }

    pub fn get_config_summary(&self) -> CloudConfigSummary {
        let cfg = self.db.get_cloud_config();
        CloudConfigSummary {
            hq_api_url: cfg.hq_api_url,
            hq_sync_enabled: cfg.hq_sync_enabled,
            has_device_secret: cfg.has_device_secret,
            device_secret_hint: cfg.device_secret_hint,
            has_hq_public_key: cfg.has_hq_public_key,
            source: cfg.source,
        }
    }

    pub fn is_configured(&self) -> bool {
        let cfg = self.db.get_cloud_config();
        cfg.hq_sync_enabled && !cfg.hq_api_url.is_empty()
    }

    fn persist_state(&self, s: &CloudPolicyState) {
        self.db.save_persisted_cloud_policy(&PersistedCloudPolicy {
            registered: s.registered,
            locked: s.locked,
            lock_reason: s.lock_reason.clone(),
            announcement: s.announcement.clone(),
            synced_at: s.synced_at.clone(),
            last_command_ack: s.last_command_ack.clone(),
        });
    }

    pub fn build_signed_headers(
        method: &str,
        api_path: &str,
        server_serial: &str,
        secret: Option<&str>,
    ) -> Vec<(String, String)> {
        let mut headers = vec![("Content-Type".to_string(), "application/json".to_string())];
        if let Some(sec) = secret {
            if !sec.is_empty() {
                let ts = Utc::now().timestamp().to_string();
                let mut nonce_bytes = [0u8; 12];
                rand::thread_rng().fill_bytes(&mut nonce_bytes);
                let nonce = hex::encode(nonce_bytes);
                let canonical = format!(
                    "{}\n{}\n{}\n{}\n{}",
                    method.to_uppercase(),
                    api_path,
                    ts,
                    nonce,
                    server_serial.to_uppercase()
                );
                let mut mac = HmacSha256::new_from_slice(sec.as_bytes()).expect("valid hmac key");
                mac.update(canonical.as_bytes());
                let sig = hex::encode(mac.finalize().into_bytes());
                headers.push(("X-YQ-Timestamp".to_string(), ts));
                headers.push(("X-YQ-Nonce".to_string(), nonce));
                headers.push(("X-YQ-Signature".to_string(), sig));
            }
        }
        headers
    }

    async fn ack_remote_command(&self, ack: RemoteCommandAck<'_>) {
        let encoded_id = url_encode_segment(ack.command_id);
        let api_path = format!("/api/v1/online/commands/{encoded_id}/ack");
        let url = format!("{}/online/commands/{encoded_id}/ack", ack.hq_base);
        let mut req = self.client.post(&url).timeout(ack.timeout);
        for (k, v) in Self::build_signed_headers("POST", &api_path, ack.server_serial, ack.secret) {
            req = req.header(&k, &v);
        }
        let _ = req
            .json(&json!({
                "server_serial": ack.server_serial,
                "status": ack.status,
                "message": ack.message,
            }))
            .send()
            .await;
    }

    pub async fn sync_with_hq(&self, silent: bool, actor: Option<&str>, role: Option<&str>) -> Value {
        self.sync_with_hq_timeout(silent, actor, role, Duration::from_secs(5))
            .await
    }

    pub async fn sync_for_teacher_login(&self) -> bool {
        if !self.is_configured() {
            return false;
        }
        {
            let cd = self.login_sync_cooldown_until.lock().unwrap();
            if cd.is_some_and(|until| Instant::now() < until) {
                return false;
            }
        }
        let timed = tokio::time::timeout(Duration::from_secs(3), async {
            let _guard = self.login_sync_lock.lock().await;
            {
                let cd = self.login_sync_cooldown_until.lock().unwrap();
                if cd.is_some_and(|until| Instant::now() < until) {
                    return false;
                }
            }
            let res = self
                .sync_with_hq_timeout(true, None, None, Duration::from_secs(3))
                .await;
            let connected = res
                .get("hq_connected")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let changed = res
                .get("teachers_changed")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let mut cd = self.login_sync_cooldown_until.lock().unwrap();
            *cd = if !connected {
                Some(Instant::now() + Duration::from_secs(10))
            } else if changed == 0 {
                Some(Instant::now() + Duration::from_secs(3))
            } else {
                None
            };
            true
        })
        .await;

        match timed {
            Ok(ran) => ran,
            Err(_) => {
                let mut cd = self.login_sync_cooldown_until.lock().unwrap();
                *cd = Some(Instant::now() + Duration::from_secs(10));
                true
            }
        }
    }

    async fn sync_with_hq_timeout(
        &self,
        silent: bool,
        actor: Option<&str>,
        role: Option<&str>,
        timeout: Duration,
    ) -> Value {
        let conn = self.db.get_cloud_config();
        let mut executed: Vec<Value> = Vec::new();
        let now_fallback = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        if !conn.hq_sync_enabled {
            let snapshot = {
                let mut st = self.state.lock().unwrap();
                st.hq_connected = false;
                st.clone()
            };
            return json!({
                "ok": true,
                "hq_connected": false,
                "registered": snapshot.registered,
                "synced_at": now_fallback,
                "message": "当前处于纯离线模式，已关闭联网同步总部（继续使用本机缓存授权）",
                "executed_commands": executed,
                "license_updated": false,
                "teachers_changed": 0,
                "cloud_policy": snapshot,
                "hq_data": null,
            });
        }
        if conn.hq_api_url.is_empty() {
            let snapshot = {
                let mut st = self.state.lock().unwrap();
                st.hq_connected = false;
                st.clone()
            };
            return json!({
                "ok": true,
                "hq_connected": false,
                "registered": snapshot.registered,
                "synced_at": now_fallback,
                "message": "尚未配置官网总部总控端地址，当前使用本机离线授权",
                "executed_commands": executed,
                "license_updated": false,
                "teachers_changed": 0,
                "cloud_policy": snapshot,
                "hq_data": null,
            });
        }

        let cfg = self.db.get_config();
        let hq_base = conn.hq_api_url.trim_end_matches('/').to_string();
        let online_seats = (self.get_online_seats)();
        let was_locked = self.state.lock().unwrap().locked;
        let mut license_updated = false;
        let mut teachers_synced_by_cmd = false;
        let mut teachers_changed: usize = 0;

        let mut req = self
            .client
            .post(format!("{hq_base}/online/heartbeat"))
            .timeout(timeout);
        for (k, v) in Self::build_signed_headers(
            "POST",
            "/api/v1/online/heartbeat",
            &cfg.server_serial,
            conn.device_secret_plain.as_deref(),
        ) {
            req = req.header(&k, &v);
        }

        let resp_res = req
            .json(&json!({
                "server_serial": cfg.server_serial,
                "client_version": cfg.client_version,
                "online_seats": online_seats,
                "school_name": cfg.school_name,
                "silent": silent,
            }))
            .send()
            .await;

        let Ok(resp) = resp_res else {
            let snapshot = {
                let mut st = self.state.lock().unwrap();
                st.hq_connected = false;
                st.clone()
            };
            return json!({
                "ok": true,
                "hq_connected": false,
                "registered": snapshot.registered,
                "synced_at": now_fallback,
                "message": "暂未连接到总部授权中心，当前继续沿用本机缓存授权",
                "executed_commands": executed,
                "license_updated": false,
                "teachers_changed": 0,
                "cloud_policy": snapshot,
                "hq_data": null,
            });
        };

        let status_ok = resp.status().is_success();
        let Ok(data) = resp.json::<Value>().await else {
            let snapshot = {
                let mut st = self.state.lock().unwrap();
                st.hq_connected = false;
                st.clone()
            };
            return json!({
                "ok": true,
                "hq_connected": false,
                "registered": snapshot.registered,
                "synced_at": now_fallback,
                "message": "暂未连接到总部授权中心，当前继续沿用本机缓存授权",
                "executed_commands": executed,
                "license_updated": false,
                "teachers_changed": 0,
                "cloud_policy": snapshot,
                "hq_data": null,
            });
        };

        let synced_at = data
            .get("synced_at")
            .and_then(|v| v.as_str())
            .unwrap_or(&now_fallback)
            .to_string();

        if !status_ok || data.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let snapshot = {
                let mut st = self.state.lock().unwrap();
                st.hq_connected = true;
                st.registered = data.get("registered").and_then(|v| v.as_bool()).unwrap_or(false);
                st.synced_at = Some(synced_at.clone());
                st.clone()
            };
            self.persist_state(&snapshot);
            let msg = data
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("总部授权中心未找到本机序列号档案");
            return json!({
                "ok": true,
                "hq_connected": true,
                "registered": snapshot.registered,
                "synced_at": synced_at,
                "message": msg,
                "executed_commands": executed,
                "license_updated": false,
                "teachers_changed": 0,
                "cloud_policy": snapshot,
                "hq_data": data,
            });
        }

        if let Some(hq_pub) = data.get("hq_public_key_pem").and_then(|v| v.as_str()) {
            if hq_pub.contains("BEGIN PUBLIC KEY") {
                self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
            }
        }

        {
            let mut st = self.state.lock().unwrap();
            let policy = data.get("cloud_policy");
            st.hq_connected = true;
            st.registered = true;
            st.locked = policy
                .and_then(|p| p.get("locked").and_then(|v| v.as_bool()))
                .or_else(|| data.get("org_suspended").and_then(|v| v.as_bool()))
                .unwrap_or(false);
            st.lock_reason = policy
                .and_then(|p| p.get("lock_reason").and_then(|v| v.as_str()))
                .map(|s| s.to_string());
            st.announcement = policy
                .and_then(|p| p.get("announcement").and_then(|v| v.as_str()))
                .map(|s| s.to_string());
            st.synced_at = Some(synced_at.clone());
        }

        let expected_region = std::env::var("YQ_REGION_CODE")
            .unwrap_or_else(|_| "CN".to_string())
            .trim()
            .to_uppercase();

        let pending_commands = data
            .get("pending_commands")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        for cmd in pending_commands {
            let cmd_id = cmd.get("command_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let cmd_type = cmd.get("command_type").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let payload = cmd.get("payload");
            let mut ack_status = "acked";
            let mut ack_msg = "校端节点已执行总部控制指令".to_string();

            match cmd_type.as_str() {
                "SET_LOCKDOWN" => {
                    let reason = payload
                        .and_then(|p| p.get("reason").and_then(|v| v.as_str()))
                        .unwrap_or("总部已远程暂停本校服务")
                        .to_string();
                    let mut st = self.state.lock().unwrap();
                    st.locked = true;
                    st.lock_reason = Some(reason.clone());
                    ack_msg = format!("校端已立即生效远程锁定：{reason}");
                }
                "RELEASE_LOCKDOWN" => {
                    let mut st = self.state.lock().unwrap();
                    st.locked = false;
                    st.lock_reason = None;
                    ack_msg = "校端已解除远程锁定，恢复正常开课".to_string();
                }
                "PUSH_ANNOUNCEMENT" => {
                    let msg = payload
                        .and_then(|p| p.get("message").and_then(|v| v.as_str()))
                        .unwrap_or("")
                        .to_string();
                    let mut st = self.state.lock().unwrap();
                    st.announcement = Some(msg.clone());
                    let preview: String = msg.chars().take(48).collect();
                    ack_msg = format!("校端已发布总部公告：{preview}");
                }
                "CLEAR_ANNOUNCEMENT" => {
                    let mut st = self.state.lock().unwrap();
                    st.announcement = None;
                    ack_msg = "校端已清除总部公告横幅".to_string();
                }
                "PUSH_LICENSE" => {
                    let raw_signed = payload.and_then(|p| p.get("signed_license_json"));
                    let parsed_opt: Option<Value> = match raw_signed {
                        Some(Value::String(s)) => serde_json::from_str(s).ok(),
                        Some(v) if v.is_object() => Some(v.clone()),
                        _ => None,
                    };
                    match parsed_opt {
                        None => {
                            ack_status = "failed";
                            ack_msg = "总部推发的授权数据缺少有效的 signed_license_json 内容".to_string();
                        }
                        Some(parsed_lic) => {
                            let keys = self.db.get_trusted_public_keys();
                            match verify_signed_license_file(
                                &parsed_lic,
                                &cfg.server_serial,
                                &keys,
                                Some(&expected_region),
                            ) {
                                Err((code, reason)) => {
                                    ack_status = "failed";
                                    ack_msg = format!("授权验签拒绝（{code}）：{reason}");
                                }
                                Ok(valid) => {
                                    self.db.apply_verified_license(&valid);
                                    license_updated = true;
                                    let p = &valid["payload"];
                                    let lid = p["license_id"].as_str().unwrap_or("");
                                    let seats = p["student_seats"].as_i64().unwrap_or(0);
                                    let pack_len = p["packs"].as_array().map(|a| a.len()).unwrap_or(0);
                                    ack_msg = format!("校端已验签并激活授权 {lid}（{seats} 席位，{pack_len} 个课程包）");
                                }
                            }
                        }
                    }
                }
                "PUSH_PACK_SYNC" => {
                    ack_msg = "校端已完成课程包授权清单核对与刷新".to_string();
                }
                "SYNC_TEACHERS" => {
                    let raw_roster = payload.and_then(|p| p.get("signed_teacher_roster"));
                    match raw_roster {
                        None => {
                            ack_status = "failed";
                            ack_msg = "总部教师同步指令缺少 signed_teacher_roster".to_string();
                        }
                        Some(roster) => {
                            let keys = self.db.get_trusted_public_keys();
                            match verify_signed_teacher_roster(roster, &cfg.server_serial, &keys) {
                                Err((code, reason)) => {
                                    ack_status = "failed";
                                    ack_msg = format!("教师名单验签拒绝（{code}）：{reason}");
                                }
                                Ok(valid_payload) => {
                                    let list = valid_payload
                                        .get("teachers")
                                        .and_then(|v| v.as_array())
                                        .cloned()
                                        .unwrap_or_default();
                                    let (changed, total) = self.db.sync_hq_teachers(&list);
                                    teachers_changed += changed;
                                    teachers_synced_by_cmd = true;
                                    ack_msg = format!("校端已同步总部教师账号（共 {total} 位，变更 {changed} 位）");
                                }
                            }
                        }
                    }
                }
                "FORCE_HEARTBEAT" => {
                    ack_msg = format!("校端健康巡检回执：版本 v{}，当前在线 {online_seats} 席", cfg.server_version);
                }
                _ => {}
            }

            self.ack_remote_command(RemoteCommandAck {
                hq_base: &hq_base,
                server_serial: &cfg.server_serial,
                secret: conn.device_secret_plain.as_deref(),
                command_id: &cmd_id,
                status: ack_status,
                message: &ack_msg,
                timeout: timeout.min(Duration::from_secs(4)),
            })
            .await;

            let acked_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            {
                let mut st = self.state.lock().unwrap();
                st.last_command_ack = Some(CommandAck {
                    command_id: cmd_id.clone(),
                    command_type: cmd_type.clone(),
                    acked_at,
                    message: ack_msg.clone(),
                });
            }
            executed.push(json!({
                "command_id": cmd_id,
                "command_type": cmd_type,
                "status": ack_status,
                "message": ack_msg,
            }));
            self.db.log_audit(
                "hq_cloud",
                "system",
                &format!("cloud_cmd_{}", cmd_type.to_lowercase()),
                &format!("{cmd_id}: {ack_msg}"),
            );
        }

        let snapshot = self.get_state();
        self.persist_state(&snapshot);

        // Fallback: if HQ returned current_signed_license_json and local host lacks it or differs, verify & activate automatically
        if !license_updated {
            if let Some(raw_current) = data.get("current_signed_license_json") {
                let parsed_opt: Option<Value> = match raw_current {
                    Value::String(s) => serde_json::from_str(s).ok(),
                    v if v.is_object() => Some(v.clone()),
                    _ => None,
                };
                if let Some(parsed_lic) = parsed_opt {
                    let incoming_id = parsed_lic
                        .pointer("/payload/license_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let local_lic = self.db.get_current_license();
                    let local_id = local_lic
                        .as_ref()
                        .and_then(|l| l.pointer("/payload/license_id"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let local_is_demo_seed = local_lic
                        .as_ref()
                        .and_then(|l| l.get("signature"))
                        .and_then(|v| v.as_str())
                        == Some("DEMO_LOCAL_SEED");
                    if !incoming_id.is_empty() && (local_lic.is_none() || local_is_demo_seed || local_id != incoming_id) {
                        let keys = self.db.get_trusted_public_keys();
                        if let Ok(valid) = verify_signed_license_file(
                            &parsed_lic,
                            &cfg.server_serial,
                            &keys,
                            Some(&expected_region),
                        ) {
                            self.db.apply_verified_license(&valid);
                            license_updated = true;
                            let p = &valid["payload"];
                            let lid = p["license_id"].as_str().unwrap_or("");
                            let seats = p["student_seats"].as_i64().unwrap_or(0);
                            let pack_len = p["packs"].as_array().map(|a| a.len()).unwrap_or(0);
                            self.db.log_audit(
                                "hq_cloud",
                                "system",
                                "cloud_sync_auto_license",
                                &format!("联网同步自动验签并激活授权 {lid}（{seats} 席位，{pack_len} 个课程包）"),
                            );
                        }
                    }
                }
            }
        }

        if !teachers_synced_by_cmd {
            if let Some(roster) = data.get("signed_teacher_roster") {
                let keys = self.db.get_trusted_public_keys();
                if let Ok(valid_payload) = verify_signed_teacher_roster(roster, &cfg.server_serial, &keys) {
                    let list = valid_payload
                        .get("teachers")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let (changed, total) = self.db.sync_hq_teachers(&list);
                    teachers_changed += changed;
                    if changed > 0 {
                        self.db.log_audit(
                            "hq_cloud",
                            "system",
                            "cloud_sync_teachers",
                            &format!("自动同步总部教师账号（共 {total} 位，变更 {changed} 位）"),
                        );
                    }
                }
            }
        }

        if snapshot.locked && !was_locked {
            (self.on_lockdown_activated)(
                snapshot
                    .lock_reason
                    .clone()
                    .unwrap_or_else(|| "总部已远程暂停本校服务".to_string()),
            );
        }
        (self.on_policy_changed)();

        if !silent {
            if let (Some(a), Some(r)) = (actor, role) {
                let eff_status = data
                    .pointer("/license_eval/effective_status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("active");
                let extra_lic = if license_updated { "，已自动激活新授权" } else { "" };
                let extra_cmd = if !executed.is_empty() {
                    format!("，执行 {} 条云控指令", executed.len())
                } else {
                    String::new()
                };
                self.db.log_audit(
                    a,
                    r,
                    "sync_online_license",
                    &format!("联网同步总部授权成功（序列号 {}，状态 {eff_status}{extra_lic}{extra_cmd}）", cfg.server_serial),
                );
            }
        }

        let summary_msg = if license_updated {
            format!("已成功同步总部并自动激活最新授权（共执行 {} 条指令）", executed.len())
        } else if !executed.is_empty() {
            format!("已成功同步总部授权，并执行 {} 条云端控制指令", executed.len())
        } else {
            "已成功联网同步总部授权状态".to_string()
        };

        json!({
            "ok": true,
            "hq_connected": true,
            "registered": true,
            "synced_at": synced_at,
            "message": summary_msg,
            "executed_commands": executed,
            "license_updated": license_updated,
            "teachers_changed": teachers_changed,
            "cloud_policy": snapshot,
            "hq_data": data,
        })
    }

    fn effective_hq_base_url(&self) -> String {
        let cfg = self.db.get_cloud_config();
        if cfg.hq_api_url.trim().is_empty() {
            DEFAULT_OFFICIAL_HQ_API_URL.to_string()
        } else {
            cfg.hq_api_url.trim().trim_end_matches('/').to_string()
        }
    }

    pub async fn submit_license_application(
        &self,
        body: Value,
        actor: &str,
    ) -> (axum::http::StatusCode, Value) {
        let cfg = self.db.get_config();
        let hq_base = self.effective_hq_base_url();
        let pick_str = |k: &str, fallback: &str| -> String {
            body.get(k)
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback)
                .to_string()
        };
        let school_name = pick_str("school_name", &cfg.school_name);
        if school_name.is_empty() || school_name == "未设置学校" {
            return (
                axum::http::StatusCode::BAD_REQUEST,
                json!({ "ok": false, "message": "请填写有效的学校或单位名称" }),
            );
        }
        let venue_name = pick_str("venue_name", &cfg.venue_name);
        let region = pick_str("region", "中国大陆");
        let org_type = pick_str("org_type", "primary_school");
        let country_code = std::env::var("YQ_REGION_CODE")
            .unwrap_or_else(|_| "CN".to_string())
            .trim()
            .to_uppercase();
        let req_packs = body
            .get("requested_packs")
            .and_then(|v| v.as_array())
            .cloned()
            .filter(|a| !a.is_empty())
            .unwrap_or_else(|| vec![json!("base_v2")]);

        let payload = json!({
            "server_serial": cfg.server_serial,
            "school_name": school_name,
            "venue_name": if venue_name == "未设置场地" { "信息科技教室 1".to_string() } else { venue_name },
            "org_type": org_type,
            "region": region,
            "country_code": country_code,
            "contact_name": pick_str("contact_name", ""),
            "contact_phone": pick_str("contact_phone", ""),
            "requested_license_type": pick_str("requested_license_type", "perpetual"),
            "requested_seats": body.get("requested_seats").and_then(|v| v.as_i64()).unwrap_or(45).clamp(10, 500),
            "requested_teachers": body.get("requested_teachers").and_then(|v| v.as_i64()).unwrap_or(5).clamp(1, 100),
            "requested_packs": req_packs,
            "client_version": cfg.client_version,
            "note": pick_str("note", ""),
        });

        let url = format!("{hq_base}/online/license-apply");
        let resp_res = self
            .client
            .post(&url)
            .timeout(Duration::from_secs(8))
            .json(&payload)
            .send()
            .await;

        let resp = match resp_res {
            Ok(r) => r,
            Err(err) => {
                return (
                    axum::http::StatusCode::BAD_GATEWAY,
                    json!({ "ok": false, "message": format!("无法连接总管理后台（{hq_base}）：{err}") }),
                );
            }
        };
        let status_code = resp.status();
        let data = resp.json::<Value>().await.unwrap_or_else(|_| json!({ "ok": false, "message": "总管理后台返回格式异常" }));
        if !status_code.is_success() || data.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let msg = data.get("message").and_then(|v| v.as_str()).unwrap_or("提交许可申请失败");
            let axum_status = axum::http::StatusCode::from_u16(status_code.as_u16())
                .unwrap_or(axum::http::StatusCode::BAD_GATEWAY);
            return (axum_status, json!({ "ok": false, "message": msg, "hq_data": data }));
        }
        let app_id = data.get("application_id").and_then(|v| v.as_str()).unwrap_or("");
        self.db.log_audit(
            actor,
            "admin",
            "apply_license_online",
            &format!("凭序列号 {} 向总管理后台提交许可申请 {app_id}", cfg.server_serial),
        );
        (axum::http::StatusCode::OK, data)
    }

    pub async fn get_license_application_status(&self) -> (axum::http::StatusCode, Value) {
        let cfg = self.db.get_config();
        let hq_base = self.effective_hq_base_url();
        let encoded_serial = url_encode_segment(&cfg.server_serial);
        let url = format!("{hq_base}/online/license-apply/status?server_serial={encoded_serial}");
        let resp_res = self
            .client
            .get(&url)
            .timeout(Duration::from_secs(6))
            .send()
            .await;

        let resp = match resp_res {
            Ok(r) => r,
            Err(_) => {
                return (
                    axum::http::StatusCode::OK,
                    json!({
                        "ok": true,
                        "hq_reachable": false,
                        "server_serial": cfg.server_serial,
                        "status": "unknown",
                        "message": "暂未连接到总管理后台，请确认网络或地址配置",
                    }),
                );
            }
        };
        let status_ok = resp.status().is_success();
        let mut data = resp.json::<Value>().await.unwrap_or_else(|_| json!({ "ok": false, "status": "unknown" }));
        if !status_ok {
            return (
                axum::http::StatusCode::OK,
                json!({
                    "ok": true,
                    "hq_reachable": false,
                    "server_serial": cfg.server_serial,
                    "status": "unknown",
                    "message": data.get("message").and_then(|v| v.as_str()).unwrap_or("查询总管理后台申请状态失败"),
                }),
            );
        }
        if let Some(m) = data.as_object_mut() {
            m.insert("hq_reachable".to_string(), json!(true));
        }
        (axum::http::StatusCode::OK, data)
    }
}

struct RemoteCommandAck<'a> {
    hq_base: &'a str,
    server_serial: &'a str,
    secret: Option<&'a str>,
    command_id: &'a str,
    status: &'a str,
    message: &'a str,
    timeout: Duration,
}

fn url_encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
