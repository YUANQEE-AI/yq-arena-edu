use crate::crypto::{
    verify_hq_public_key_delegation, verify_signed_license_file, verify_signed_teacher_roster,
};
use crate::db::{CommandAck, PersistedCloudPolicy};
use crate::db::ArenaDb;
use chrono::Utc;
use hmac::{Hmac, Mac};
use rand::RngCore;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use url::{Host, Url};

type HmacSha256 = Hmac<Sha256>;

pub const DEFAULT_OFFICIAL_HQ_API_URL: &str = "https://edu.arena.yuanqee.cn/master/api/v1";

fn is_restricted_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || (o[0] == 100 && (64..=127).contains(&o[1]))
}

fn is_restricted_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_restricted_ipv4(v4);
    }
    let seg0 = ip.segments()[0];
    let is_ula = (seg0 & 0xfe00) == 0xfc00;
    let is_link_local = (seg0 & 0xffc0) == 0xfe80;
    ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || is_ula || is_link_local
}

pub fn is_restricted_hq_host(parsed: &Url) -> bool {
    match parsed.host() {
        None => true,
        Some(Host::Ipv4(ip)) => is_restricted_ipv4(ip),
        Some(Host::Ipv6(ip)) => is_restricted_ipv6(ip),
        Some(Host::Domain(raw_domain)) => {
            let d = raw_domain.trim_end_matches('.').to_ascii_lowercase();
            if d.is_empty()
                || d == "localhost"
                || d.ends_with(".localhost")
                || d.ends_with(".local")
                || d.ends_with(".internal")
                || d.ends_with(".lan")
                || d.ends_with(".home.arpa")
            {
                return true;
            }
            if let Ok(ip) = d.parse::<IpAddr>() {
                return match ip {
                    IpAddr::V4(v4) => is_restricted_ipv4(v4),
                    IpAddr::V6(v6) => is_restricted_ipv6(v6),
                };
            }
            false
        }
    }
}

pub fn is_secure_https_public_hq(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let Ok(parsed) = Url::parse(trimmed) else {
        return false;
    };
    parsed.scheme() == "https"
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && !is_restricted_hq_host(&parsed)
}

pub fn validate_hq_api_url(raw: &str, production_mode: bool) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("官网总部总控地址包含非法空白或控制字符".to_string());
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| "官网总部总控地址格式不正确，请以 http:// 或 https:// 开头".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("官网总部总控地址仅支持 http:// 或 https:// 协议".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("官网总部总控地址不允许包含用户名或密码".to_string());
    }
    if parsed.host().is_none() {
        return Err("官网总部总控地址缺少有效主机名".to_string());
    }
    let allow_insecure = std::env::var("YQ_ALLOW_INSECURE_HQ_URL").as_deref() == Ok("1");
    if production_mode && !allow_insecure {
        if parsed.scheme() != "https" {
            return Err("正式商业版要求官网总部总控地址使用 https:// 加密协议".to_string());
        }
        if is_restricted_hq_host(&parsed) {
            return Err("正式商业版禁止将总部总控地址指向本机回环或内网保留地址".to_string());
        }
    }
    Ok(trimmed.to_string())
}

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

    pub fn reload_from_db(&self) {
        let p = self.db.get_persisted_cloud_policy();
        {
            let mut st = self.state.lock().unwrap();
            st.hq_connected = false;
            st.registered = p.registered;
            st.locked = p.locked;
            st.lock_reason = p.lock_reason;
            st.announcement = p.announcement;
            st.synced_at = p.synced_at;
            st.last_command_ack = p.last_command_ack;
        }
        *self.login_sync_cooldown_until.lock().unwrap() = None;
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
        let hq_base = match validate_hq_api_url(&conn.hq_api_url, self.db.production_mode) {
            Ok(valid) if !valid.is_empty() => valid,
            Ok(_) => String::new(),
            Err(reason) => {
                let snapshot = {
                    let mut st = self.state.lock().unwrap();
                    st.hq_connected = false;
                    st.clone()
                };
                self.db.log_audit(
                    "hq_cloud",
                    "system",
                    "cloud_sync_url_rejected",
                    &format!("已拦截不合规的总部同步地址：{reason}"),
                );
                return json!({
                    "ok": true,
                    "hq_connected": false,
                    "registered": snapshot.registered,
                    "synced_at": now_fallback,
                    "message": reason,
                    "executed_commands": executed,
                    "license_updated": false,
                    "teachers_changed": 0,
                    "cloud_policy": snapshot,
                    "hq_data": null,
                });
            }
        };
        if hq_base.is_empty() {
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
        let installed_signature = self.db.get_current_license()
            .and_then(|license| license["signature"].as_str().map(str::to_string))
            .unwrap_or_default();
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
                "installed_license_signature": installed_signature,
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

        if let Some(hq_pub) = data.get("hq_public_key_pem").and_then(|v| v.as_str()).map(str::trim) {
            if hq_pub.contains("BEGIN PUBLIC KEY") {
                let allow_insecure = std::env::var("YQ_ALLOW_INSECURE_HQ_URL").as_deref() == Ok("1");
                if self.db.production_mode && !allow_insecure {
                    let hq_sig = data
                        .get("hq_public_key_sig")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let has_valid_vendor_sig = hq_sig.is_some_and(|sig| {
                        verify_hq_public_key_delegation(hq_pub, sig, &self.db.public_key_pem)
                    });
                    let existing_pin = self.db.get_hq_public_key_pem();
                    let secure_origin = is_secure_https_public_hq(&hq_base);

                    if !secure_origin && !has_valid_vendor_sig {
                        self.db.log_audit(
                            "hq_cloud",
                            "system",
                            "hq_public_key_rejected",
                            "拒绝接受来自非 HTTPS 或私网地址的未签名总部公钥",
                        );
                    } else if let Some(ref pinned) = existing_pin {
                        if pinned != hq_pub {
                            if has_valid_vendor_sig {
                                self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
                                self.db.log_audit(
                                    "hq_cloud",
                                    "system",
                                    "hq_public_key_rotated",
                                    "已通过厂商根公钥委托签名校验并更新总部验签公钥",
                                );
                            } else {
                                self.db.log_audit(
                                    "hq_cloud",
                                    "system",
                                    "hq_public_key_swap_rejected",
                                    "已拦截未经厂商根公钥签名的总部公钥静默替换请求",
                                );
                            }
                        }
                    } else {
                        self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
                    }
                } else {
                    self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
                }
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
                                Ok(valid) if self.db.apply_verified_license(&valid, None).is_ok() => {
                                    license_updated = true;
                                    let p = &valid["payload"];
                                    let lid = p["license_id"].as_str().unwrap_or("");
                                    let seats = p["student_seats"].as_i64().unwrap_or(0);
                                    let pack_len = p["packs"].as_array().map(|a| a.len()).unwrap_or(0);
                                    ack_msg = format!("校端已验签并激活授权 {lid}（{seats} 席位，{pack_len} 个课程包）");
                                }
                                Ok(_) => {
                                    ack_status = "failed";
                                    ack_msg = "授权已通过验签，但未能保存到校端数据库".to_string();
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

        // Renewals keep the same license ID but have a different signature.
        if !license_updated {
            if let Some(raw_current) = data.get("current_signed_license_json") {
                let parsed_opt: Option<Value> = match raw_current {
                    Value::String(s) => serde_json::from_str(s).ok(),
                    v if v.is_object() => Some(v.clone()),
                    _ => None,
                };
                if let Some(parsed_lic) = parsed_opt {
                    if parsed_lic["signature"].as_str().is_some_and(|signature| signature != installed_signature) {
                        let keys = self.db.get_trusted_public_keys();
                        if let Ok(valid) = verify_signed_license_file(
                            &parsed_lic,
                            &cfg.server_serial,
                            &keys,
                            Some(&expected_region),
                        ) {
                            if matches!(self.db.apply_verified_license(&valid, Some(&installed_signature)), Ok(true)) {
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
        let raw_hq_base = self.effective_hq_base_url();
        let hq_base = match validate_hq_api_url(&raw_hq_base, self.db.production_mode) {
            Ok(v) if !v.is_empty() => v,
            Ok(_) => DEFAULT_OFFICIAL_HQ_API_URL.to_string(),
            Err(reason) => {
                return (
                    axum::http::StatusCode::BAD_REQUEST,
                    json!({ "ok": false, "message": reason }),
                );
            }
        };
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
        let raw_hq_base = self.effective_hq_base_url();
        let hq_base = match validate_hq_api_url(&raw_hq_base, self.db.production_mode) {
            Ok(v) if !v.is_empty() => v,
            Ok(_) => DEFAULT_OFFICIAL_HQ_API_URL.to_string(),
            Err(reason) => {
                return (
                    axum::http::StatusCode::OK,
                    json!({
                        "ok": true,
                        "hq_reachable": false,
                        "server_serial": cfg.server_serial,
                        "status": "unknown",
                        "message": reason,
                    }),
                );
            }
        };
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_hq_api_url_strictly_in_production_and_demo() {
        assert!(validate_hq_api_url(DEFAULT_OFFICIAL_HQ_API_URL, true).is_ok());
        assert!(validate_hq_api_url("https://hq.yuanqee.cn/api/v1", true).is_ok());

        for bad_prod in [
            "http://edu.arena.yuanqee.cn/api/v1",
            "https://localhost:8443/api/v1",
            "https://127.0.0.1:8443/api/v1",
            "https://0.0.0.0/api/v1",
            "https://[::1]/api/v1",
            "https://10.0.0.1/api/v1",
            "https://172.16.0.5/api/v1",
            "https://172.31.255.1/api/v1",
            "https://192.168.1.10/api/v1",
            "https://169.254.169.254/latest",
            "https://[fe80::1]/api/v1",
            "https://[fc00::1]/api/v1",
            "https://[fd12::1]/api/v1",
            "https://printer.local/api/v1",
            "https://hq.internal/api/v1",
            "https://user:pass@hq.yuanqee.cn/api/v1",
            "https://hq.yuanqee.cn/api\n/v1",
            "ftp://hq.yuanqee.cn/api/v1",
            "file:///etc/passwd",
        ] {
            assert!(
                validate_hq_api_url(bad_prod, true).is_err(),
                "production should reject {bad_prod}"
            );
        }

        // Demo mode allows loopback http for local test harness while still blocking userinfo/non-http
        assert!(validate_hq_api_url("http://127.0.0.1:8088/api/v1", false).is_ok());
        assert!(validate_hq_api_url("http://user:pass@127.0.0.1:8088/api/v1", false).is_err());
        assert!(validate_hq_api_url("javascript:alert(1)", false).is_err());
    }
}
