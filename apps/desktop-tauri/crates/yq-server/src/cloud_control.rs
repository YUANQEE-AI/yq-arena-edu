use crate::crypto::{
    verify_hq_public_key_delegation, verify_signed_license_file, verify_signed_teacher_roster,
    verify_with_any_key,
};
use crate::db::ArenaDb;
use crate::db::{CommandAck, PersistedCloudPolicy};
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use rand::RngCore;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::redirect::Policy as RedirectPolicy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::error::Error as StdError;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use url::{Host, Url};

type HmacSha256 = Hmac<Sha256>;

pub const DEFAULT_OFFICIAL_HQ_HOST: &str = "edu.arena.yuanqee.cn";
pub const DEFAULT_OFFICIAL_HQ_API_URL: &str = "https://edu.arena.yuanqee.cn/master/api/v1";

/// P0-4: Environment overrides for insecure/custom HQ hosts are strictly restricted to
/// debug & test builds; packaged release binaries always pin the official HQ domain.
fn allow_insecure_hq_url_env() -> bool {
    cfg!(any(debug_assertions, test))
        && std::env::var("YQ_ALLOW_INSECURE_HQ_URL").as_deref() == Ok("1")
}

pub fn allowed_hq_hosts() -> Vec<String> {
    let mut hosts = vec![DEFAULT_OFFICIAL_HQ_HOST.to_string()];
    if cfg!(any(debug_assertions, test)) {
        if let Ok(extra) = std::env::var("YQ_ALLOWED_HQ_HOSTS") {
            for item in extra.split(',') {
                let clean = item.trim().trim_end_matches('.').to_ascii_lowercase();
                if !clean.is_empty() && !hosts.iter().any(|h| h == &clean) {
                    hosts.push(clean);
                }
            }
        }
    }
    hosts
}

pub fn is_allowed_official_hq_host(parsed: &Url) -> bool {
    match parsed.host() {
        Some(Host::Domain(raw)) => {
            let d = raw.trim_end_matches('.').to_ascii_lowercase();
            allowed_hq_hosts().iter().any(|h| h == &d)
        }
        _ => false,
    }
}

pub fn is_restricted_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 0 // 0.0.0.0/8
        || o[0] >= 224 // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || (o[0] == 100 && (64..=127).contains(&o[1])) // 100.64.0.0/10 CGNAT
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // 198.18.0.0/15 benchmark
}

pub fn is_restricted_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_restricted_ipv4(v4);
    }
    let s = ip.segments();
    // IPv4-compatible ::/96 (includes :: and ::1 and ::a.b.c.d)
    if s[0] == 0 && s[1] == 0 && s[2] == 0 && s[3] == 0 && s[4] == 0 && s[5] == 0 {
        return true;
    }
    // IPv4-translated ::ffff:0:0:0/96 (RFC 2765)
    if s[0] == 0 && s[1] == 0 && s[2] == 0 && s[3] == 0 && s[4] == 0xffff && s[5] == 0 {
        return true;
    }
    // NAT64 well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48
    if s[0] == 0x0064
        && s[1] == 0xff9b
        && ((s[2] == 0 && s[3] == 0 && s[4] == 0 && s[5] == 0) || s[2] == 0x0001)
    {
        return true;
    }
    // 6to4 2002::/16
    if s[0] == 0x2002 {
        return true;
    }
    // Discard-Only 100::/64
    if s[0] == 0x0100 && s[1] == 0 && s[2] == 0 && s[3] == 0 {
        return true;
    }
    let seg0 = s[0];
    let is_ula = (seg0 & 0xfe00) == 0xfc00; // fc00::/7
    let is_link_local = (seg0 & 0xffc0) == 0xfe80; // fe80::/10
    let is_site_local = (seg0 & 0xffc0) == 0xfec0; // fec0::/10
    let is_multicast = (seg0 & 0xff00) == 0xff00; // ff00::/8
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_ula
        || is_link_local
        || is_site_local
        || is_multicast
}

pub fn is_restricted_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_restricted_ipv4(v4),
        IpAddr::V6(v6) => is_restricted_ipv6(v6),
    }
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
                return is_restricted_ip(ip);
            }
            false
        }
    }
}

pub fn is_secure_https_official_hq(raw: &str) -> bool {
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
        && parsed.query().is_none()
        && parsed.fragment().is_none()
        && !is_restricted_hq_host(&parsed)
        && is_allowed_official_hq_host(&parsed)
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
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("官网总部总控地址不允许包含查询参数或片段".to_string());
    }
    if parsed.host().is_none() {
        return Err("官网总部总控地址缺少有效主机名".to_string());
    }
    let allow_insecure = allow_insecure_hq_url_env();
    if production_mode && !allow_insecure {
        if parsed.scheme() != "https" {
            return Err("正式商业版要求官网总部总控地址使用 https:// 加密协议".to_string());
        }
        if is_restricted_hq_host(&parsed) {
            return Err("正式商业版禁止将总部总控地址指向本机回环或内网保留地址".to_string());
        }
        if !is_allowed_official_hq_host(&parsed) {
            return Err("正式商业版仅允许连接官方授权的总部总控域名".to_string());
        }
    }
    Ok(trimmed.to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HqKeyPinDecision {
    Unchanged,
    PinInitial,
    RotateSigned,
    RejectInitialUntrusted,
    RejectUnsignedRotation,
}

pub fn evaluate_hq_key_pin_decision(
    production_mode: bool,
    allow_insecure: bool,
    existing_pin: Option<&str>,
    incoming_pub: &str,
    has_valid_vendor_sig: bool,
    is_official_https_hq: bool,
) -> HqKeyPinDecision {
    if existing_pin == Some(incoming_pub) {
        return HqKeyPinDecision::Unchanged;
    }
    if !production_mode {
        return if existing_pin.is_some() {
            HqKeyPinDecision::RotateSigned
        } else {
            HqKeyPinDecision::PinInitial
        };
    }
    if existing_pin.is_some() {
        // Key rotation in production_mode ALWAYS requires valid vendor root signature,
        // even when YQ_ALLOW_INSECURE_HQ_URL=1.
        if has_valid_vendor_sig {
            HqKeyPinDecision::RotateSigned
        } else {
            HqKeyPinDecision::RejectUnsignedRotation
        }
    } else if !allow_insecure && !has_valid_vendor_sig && !is_official_https_hq {
        HqKeyPinDecision::RejectInitialUntrusted
    } else {
        HqKeyPinDecision::PinInitial
    }
}

pub fn verify_signed_cloud_policy(
    policy: &Value,
    sig: &str,
    expected_serial: &str,
    public_keys: &[String],
    last_signed_at: Option<&str>,
) -> Result<String, &'static str> {
    if !policy.is_object() || sig.trim().is_empty() {
        return Err("missing_policy_signature");
    }
    if policy.get("locked").and_then(|v| v.as_bool()).is_none() {
        return Err("missing_policy_locked_bool");
    }
    if !verify_with_any_key(policy, sig, public_keys) {
        return Err("invalid_policy_signature");
    }
    let policy_serial = policy
        .get("server_serial")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if policy_serial.is_empty() || !policy_serial.eq_ignore_ascii_case(expected_serial.trim()) {
        return Err("policy_serial_mismatch");
    }
    let synced_at = policy
        .get("synced_at")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("missing_policy_synced_at")?;
    let cur_dt = DateTime::parse_from_rfc3339(synced_at).map_err(|_| "invalid_policy_synced_at")?;
    if let Some(prev) = last_signed_at.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(prev_dt) = DateTime::parse_from_rfc3339(prev) {
            if cur_dt.timestamp_millis() < prev_dt.timestamp_millis() {
                return Err("non_monotonic_policy_synced_at");
            }
        } else if synced_at < prev {
            return Err("non_monotonic_policy_synced_at");
        }
    }
    Ok(synced_at.to_string())
}

/// P2-8: Custom DNS resolver plugged into a shared `reqwest::Client` so HTTP/2 & TLS connection
/// pooling and multi-A / dual-stack failover are preserved while blocking DNS rebinding to
/// loopback/private/reserved IPs in production mode.
pub struct PublicIpValidatingResolver {
    production_mode: bool,
}

impl PublicIpValidatingResolver {
    pub fn new(production_mode: bool) -> Self {
        Self { production_mode }
    }

    pub async fn resolve_host_validated(
        host: &str,
        enforce_public: bool,
    ) -> Result<Vec<SocketAddr>, String> {
        let lookup = tokio::time::timeout(
            Duration::from_secs(4),
            tokio::net::lookup_host((host, 0)),
        )
        .await
        .map_err(|_| "解析总部服务器域名超时".to_string())?
        .map_err(|_| "无法解析总部服务器域名".to_string())?;
        let addrs: Vec<SocketAddr> = lookup.collect();
        if addrs.is_empty() {
            return Err("总部服务器域名未解析到任何可用地址".to_string());
        }
        if enforce_public {
            for addr in &addrs {
                if is_restricted_ip(addr.ip()) {
                    return Err(format!(
                        "正式商业版已拦截指向回环或内网保留 IP 的 DNS 解析结果（{}）",
                        addr.ip()
                    ));
                }
            }
        }
        Ok(addrs)
    }
}

impl Resolve for PublicIpValidatingResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        let enforce_public = self.production_mode && !allow_insecure_hq_url_env();
        Box::pin(async move {
            let addrs = Self::resolve_host_validated(&host, enforce_public)
                .await
                .map_err(|msg| -> Box<dyn StdError + Send + Sync> { msg.into() })?;
            let iter: Addrs = Box::new(addrs.into_iter());
            Ok(iter)
        })
    }
}

fn extract_dns_policy_rejection(err: &reqwest::Error) -> Option<String> {
    let mut cur: Option<&(dyn StdError + 'static)> = Some(err);
    while let Some(e) = cur {
        let msg = e.to_string();
        if msg.contains("正式商业版已拦截") {
            return Some(msg);
        }
        cur = e.source();
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPolicyState {
    pub hq_connected: bool,
    pub registered: bool,
    pub locked: bool,
    pub lock_reason: Option<String>,
    pub announcement: Option<String>,
    #[serde(default)]
    pub renewal_alert: Option<Value>,
    pub synced_at: Option<String>,
    pub last_command_ack: Option<CommandAck>,
    #[serde(default)]
    pub roster_requires_hmac: bool,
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

pub type OnTeachersRevokedFn = Arc<dyn Fn(&[String]) + Send + Sync>;

struct CloudRuntimeState {
    policy: CloudPolicyState,
    last_signed_policy_at: Option<String>,
    reload_epoch: u64,
}

fn advance_last_signed_ts(slot: &mut Option<String>, candidate_ts: &str) {
    let candidate = candidate_ts.trim();
    let Ok(cand_dt) = DateTime::parse_from_rfc3339(candidate) else {
        return;
    };
    let should_advance = match slot
        .as_deref()
        .and_then(|prev| DateTime::parse_from_rfc3339(prev.trim()).ok())
    {
        Some(prev_dt) => cand_dt.timestamp_millis() > prev_dt.timestamp_millis(),
        None => true,
    };
    if should_advance {
        *slot = Some(candidate.to_string());
    }
}

#[derive(Clone)]
pub struct CloudControlClient {
    db: Arc<ArenaDb>,
    client: Client,
    state: Arc<Mutex<CloudRuntimeState>>,
    sync_lock: Arc<tokio::sync::Mutex<()>>,
    login_sync_cooldown_until: Arc<Mutex<Option<Instant>>>,
    login_sync_lock: Arc<tokio::sync::Mutex<()>>,
    get_online_seats: Arc<dyn Fn() -> usize + Send + Sync>,
    on_lockdown_activated: Arc<dyn Fn(String) + Send + Sync>,
    on_policy_changed: Arc<dyn Fn() + Send + Sync>,
    on_teachers_revoked: OnTeachersRevokedFn,
}

impl CloudControlClient {
    pub fn new(
        db: Arc<ArenaDb>,
        get_online_seats: Arc<dyn Fn() -> usize + Send + Sync>,
        on_lockdown_activated: Arc<dyn Fn(String) + Send + Sync>,
        on_policy_changed: Arc<dyn Fn() + Send + Sync>,
        on_teachers_revoked: OnTeachersRevokedFn,
    ) -> Self {
        let p = db.get_persisted_cloud_policy();
        let initial = CloudPolicyState {
            hq_connected: false,
            registered: p.registered,
            locked: p.locked,
            lock_reason: p.lock_reason,
            announcement: p.announcement,
            renewal_alert: None,
            synced_at: p.synced_at,
            last_command_ack: p.last_command_ack,
            roster_requires_hmac: false,
        };
        let resolver = Arc::new(PublicIpValidatingResolver::new(db.production_mode));
        let client = Client::builder()
            .redirect(RedirectPolicy::none())
            .timeout(Duration::from_secs(10))
            .dns_resolver(resolver)
            .build()
            .expect("failed to build hardened CloudControlClient HTTP client");
        Self {
            db,
            client,
            state: Arc::new(Mutex::new(CloudRuntimeState {
                policy: initial,
                last_signed_policy_at: p.last_signed_policy_at,
                reload_epoch: 0,
            })),
            sync_lock: Arc::new(tokio::sync::Mutex::new(())),
            login_sync_cooldown_until: Arc::new(Mutex::new(None)),
            login_sync_lock: Arc::new(tokio::sync::Mutex::new(())),
            get_online_seats,
            on_lockdown_activated,
            on_policy_changed,
            on_teachers_revoked,
        }
    }

    pub fn get_state(&self) -> CloudPolicyState {
        self.state.lock().unwrap().policy.clone()
    }

    pub fn reload_from_db(&self) {
        let p = self.db.get_persisted_cloud_policy();
        {
            let mut rt = self.state.lock().unwrap();
            rt.reload_epoch = rt.reload_epoch.wrapping_add(1);
            rt.policy.hq_connected = false;
            rt.policy.registered = p.registered;
            rt.policy.locked = p.locked;
            rt.policy.lock_reason = p.lock_reason;
            rt.policy.announcement = p.announcement;
            rt.policy.renewal_alert = None;
            rt.policy.synced_at = p.synced_at;
            rt.policy.last_command_ack = p.last_command_ack;
            rt.policy.roster_requires_hmac = false;
            rt.last_signed_policy_at = p.last_signed_policy_at;
        }
        *self.login_sync_cooldown_until.lock().unwrap() = None;
    }

    pub async fn reload_from_db_async(&self) {
        let _sync_guard = self.sync_lock.lock().await;
        self.reload_from_db();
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

    fn persist_state(&self, s: &CloudPolicyState, last_signed: Option<String>) {
        self.db.save_persisted_cloud_policy(&PersistedCloudPolicy {
            registered: s.registered,
            locked: s.locked,
            lock_reason: s.lock_reason.clone(),
            announcement: s.announcement.clone(),
            synced_at: s.synced_at.clone(),
            last_signed_policy_at: last_signed,
            last_command_ack: s.last_command_ack.clone(),
        });
    }

    pub fn build_signed_headers(
        method: &str,
        api_path: &str,
        server_serial: &str,
        secret: Option<&str>,
        body_bytes: &[u8],
    ) -> Vec<(String, String)> {
        let mut headers = vec![("Content-Type".to_string(), "application/json".to_string())];
        if let Some(sec) = secret {
            if !sec.is_empty() {
                let ts = Utc::now().timestamp().to_string();
                let mut nonce_bytes = [0u8; 12];
                rand::thread_rng().fill_bytes(&mut nonce_bytes);
                let nonce = hex::encode(nonce_bytes);
                let body_sha256 = hex::encode(Sha256::digest(body_bytes));
                let canonical = format!(
                    "{}\n{}\n{}\n{}\n{}\n{}",
                    method.to_uppercase(),
                    api_path,
                    ts,
                    nonce,
                    server_serial.to_uppercase(),
                    body_sha256
                );
                let mut mac = HmacSha256::new_from_slice(sec.as_bytes()).expect("valid hmac key");
                mac.update(canonical.as_bytes());
                let sig = hex::encode(mac.finalize().into_bytes());
                headers.push(("X-YQ-Timestamp".to_string(), ts));
                headers.push(("X-YQ-Nonce".to_string(), nonce));
                headers.push(("X-YQ-Body-SHA256".to_string(), body_sha256));
                headers.push(("X-YQ-Signature".to_string(), sig));
            }
        }
        headers
    }

    async fn ack_remote_command(&self, client: &Client, ack: RemoteCommandAck<'_>) {
        let encoded_id = url_encode_segment(ack.command_id);
        let api_path = format!("/api/v1/online/commands/{encoded_id}/ack");
        let url = format!("{}/online/commands/{encoded_id}/ack", ack.hq_base);
        let body_str = serde_json::to_string(&json!({
            "server_serial": ack.server_serial,
            "status": ack.status,
            "message": ack.message,
        }))
        .unwrap_or_else(|_| "{}".to_string());
        let mut req = client.post(&url).timeout(ack.timeout);
        for (k, v) in Self::build_signed_headers(
            "POST",
            &api_path,
            ack.server_serial,
            ack.secret,
            body_str.as_bytes(),
        ) {
            req = req.header(&k, &v);
        }
        let _ = req.body(body_str).send().await;
    }

    pub async fn report_meter_consume(
        &self,
        points: i64,
        batch_id: &str,
        billing_mode: &str,
        detail: &str,
    ) -> Result<Value, String> {
        let conn = self.db.get_cloud_config();
        if !conn.hq_sync_enabled || conn.hq_api_url.is_empty() {
            return Err("未启用联网同步".to_string());
        }
        let hq_base = validate_hq_api_url(&conn.hq_api_url, self.db.production_mode)?;
        if hq_base.is_empty() {
            return Err("未配置总部地址".to_string());
        }
        let timeout = Duration::from_secs(6);
        let cfg = self.db.get_config();
        let body_str = serde_json::to_string(&json!({
            "server_serial": cfg.server_serial,
            "points": points,
            "batch_id": batch_id,
            "billing_mode": billing_mode,
            "detail": detail,
        }))
        .unwrap_or_else(|_| "{}".to_string());
        let mut req = self
            .client
            .post(format!("{hq_base}/online/meter-consume"))
            .timeout(timeout);
        for (k, v) in Self::build_signed_headers(
            "POST",
            "/api/v1/online/meter-consume",
            &cfg.server_serial,
            conn.device_secret_plain.as_deref(),
            body_str.as_bytes(),
        ) {
            req = req.header(&k, &v);
        }
        let resp = req
            .body(body_str)
            .send()
            .await
            .map_err(|e| {
                extract_dns_policy_rejection(&e).unwrap_or_else(|| format!("上报计次核销失败：{e}"))
            })?;
        resp.json::<Value>()
            .await
            .map_err(|e| format!("解析计次核销响应失败：{e}"))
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
        // P1-4: Serialize all HQ heartbeat / sync calls so older responses can never race newer lockdowns or duplicate command ACKs
        let _sync_guard = self.sync_lock.lock().await;
        let start_epoch = self.state.lock().unwrap().reload_epoch;

        let conn = self.db.get_cloud_config();
        let mut executed: Vec<Value> = Vec::new();
        let now_fallback = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        if !conn.hq_sync_enabled {
            let snapshot = {
                let mut rt = self.state.lock().unwrap();
                rt.policy.hq_connected = false;
                rt.policy.clone()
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
                let mut rt = self.state.lock().unwrap();
                rt.policy.hq_connected = false;
                rt.policy.clone()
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
                    let mut rt = self.state.lock().unwrap();
                    rt.policy.hq_connected = false;
                    rt.policy.clone()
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
                let mut rt = self.state.lock().unwrap();
                rt.policy.hq_connected = false;
                rt.policy.clone()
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
        let was_locked = self.state.lock().unwrap().policy.locked;
        let mut license_updated = false;
        let mut teachers_synced_by_cmd = false;
        let mut teachers_changed: usize = 0;

        let hb_body_str = serde_json::to_string(&json!({
            "server_serial": cfg.server_serial,
            "client_version": cfg.client_version,
            "online_seats": online_seats,
            "school_name": cfg.school_name,
            "silent": silent,
            "installed_license_signature": installed_signature,
        }))
        .unwrap_or_else(|_| "{}".to_string());

        let mut req = self
            .client
            .post(format!("{hq_base}/online/heartbeat"))
            .timeout(timeout);
        for (k, v) in Self::build_signed_headers(
            "POST",
            "/api/v1/online/heartbeat",
            &cfg.server_serial,
            conn.device_secret_plain.as_deref(),
            hb_body_str.as_bytes(),
        ) {
            req = req.header(&k, &v);
        }

        let resp_res = req.body(hb_body_str).send().await;

        let resp = match resp_res {
            Ok(r) => r,
            Err(err) => {
                let snapshot = {
                    let mut rt = self.state.lock().unwrap();
                    rt.policy.hq_connected = false;
                    rt.policy.clone()
                };
                if let Some(reason) = extract_dns_policy_rejection(&err) {
                    self.db.log_audit(
                        "hq_cloud",
                        "system",
                        "cloud_sync_dns_rejected",
                        &format!("已拦截不安全的总部连接：{reason}"),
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
            }
        };

        let status_ok = resp.status().is_success();
        let Ok(data) = resp.json::<Value>().await else {
            let snapshot = {
                let mut rt = self.state.lock().unwrap();
                rt.policy.hq_connected = false;
                rt.policy.clone()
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

        // Guard against a synchronous reload_from_db() (e.g., backup restore) having occurred during the network roundtrip
        {
            let rt = self.state.lock().unwrap();
            if rt.reload_epoch != start_epoch {
                let snapshot = rt.policy.clone();
                return json!({
                    "ok": true,
                    "hq_connected": snapshot.hq_connected,
                    "registered": snapshot.registered,
                    "synced_at": now_fallback,
                    "message": "本机状态已重载，已放弃过期的云端同步响应",
                    "executed_commands": executed,
                    "license_updated": false,
                    "teachers_changed": 0,
                    "cloud_policy": snapshot,
                    "hq_data": null,
                });
            }
        }

        let synced_at = data
            .get("synced_at")
            .and_then(|v| v.as_str())
            .unwrap_or(&now_fallback)
            .to_string();

        if !status_ok || data.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let (snapshot, last_signed) = {
                let mut rt = self.state.lock().unwrap();
                rt.policy.hq_connected = true;
                // P3: Only update `registered` when HQ explicitly returned a boolean `registered` field
                if let Some(reg) = data.get("registered").and_then(|v| v.as_bool()) {
                    rt.policy.registered = reg;
                }
                rt.policy.synced_at = Some(synced_at.clone());
                (rt.policy.clone(), rt.last_signed_policy_at.clone())
            };
            self.persist_state(&snapshot, last_signed);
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

        let allow_insecure = allow_insecure_hq_url_env();

        if let Some(hq_pub) = data.get("hq_public_key_pem").and_then(|v| v.as_str()).map(str::trim) {
            if hq_pub.contains("BEGIN PUBLIC KEY") {
                let hq_sig = data
                    .get("hq_public_key_sig")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let has_valid_vendor_sig = hq_sig.is_some_and(|sig| {
                    verify_hq_public_key_delegation(hq_pub, sig, &self.db.public_key_pem)
                });
                let existing_pin = self.db.get_hq_public_key_pem();
                match evaluate_hq_key_pin_decision(
                    self.db.production_mode,
                    allow_insecure,
                    existing_pin.as_deref(),
                    hq_pub,
                    has_valid_vendor_sig,
                    is_secure_https_official_hq(&hq_base),
                ) {
                    HqKeyPinDecision::Unchanged => {}
                    HqKeyPinDecision::PinInitial => {
                        self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
                    }
                    HqKeyPinDecision::RotateSigned => {
                        self.db.update_cloud_config(None, None, None, false, Some(Some(hq_pub)));
                        if self.db.production_mode {
                            self.db.log_audit(
                                "hq_cloud",
                                "system",
                                "hq_public_key_rotated",
                                "已通过厂商根公钥委托签名校验并更新总部验签公钥",
                            );
                        }
                    }
                    HqKeyPinDecision::RejectUnsignedRotation => {
                        self.db.log_audit(
                            "hq_cloud",
                            "system",
                            "hq_public_key_swap_rejected",
                            "已拦截未经厂商根公钥签名的总部公钥静默替换请求",
                        );
                    }
                    HqKeyPinDecision::RejectInitialUntrusted => {
                        self.db.log_audit(
                            "hq_cloud",
                            "system",
                            "hq_public_key_rejected",
                            "拒绝首次固定来自非官方 HTTPS 域名且未经厂商根公钥签名的总部公钥",
                        );
                    }
                }
            }
        }

        let enforce_signed_unlock = self.db.production_mode && !allow_insecure;
        let policy_val = data.get("cloud_policy");
        let policy_sig = data
            .get("cloud_policy_sig")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let trusted_keys = self.db.get_trusted_public_keys();
        let incoming_locked = policy_val
            .and_then(|p| p.get("locked").and_then(|v| v.as_bool()))
            .or_else(|| data.get("org_suspended").and_then(|v| v.as_bool()))
            .unwrap_or(false);
        let has_signed_roster = data
            .get("signed_teacher_roster")
            .is_some_and(|v| !v.is_null());
        let device_auth_verified = data
            .get("device_auth_verified")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let roster_requires_hmac = if has_signed_roster || device_auth_verified {
            false
        } else {
            data.get("roster_requires_hmac")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        };

        // P1-4: Hold a single lock across monotonic `last_signed_policy_at` verification, advance, and `policy.locked` mutation
        let (signed_policy_valid, signed_policy_allows_unlock, rejected_unsigned_unlock) = {
            let mut rt = self.state.lock().unwrap();
            let verified_policy_synced_at = policy_val.and_then(|pol| {
                verify_signed_cloud_policy(
                    pol,
                    policy_sig,
                    &cfg.server_serial,
                    &trusted_keys,
                    rt.last_signed_policy_at.as_deref(),
                )
                .ok()
            });
            let sp_valid = verified_policy_synced_at.is_some();
            if let Some(ref next_signed_ts) = verified_policy_synced_at {
                advance_last_signed_ts(&mut rt.last_signed_policy_at, next_signed_ts);
            }
            let sp_allows_unlock = sp_valid
                && policy_val
                    .and_then(|p| p.get("locked").and_then(|v| v.as_bool()))
                    == Some(false);

            let mut rejected_unlock = false;
            rt.policy.hq_connected = true;
            rt.policy.registered = true;
            rt.policy.roster_requires_hmac = roster_requires_hmac;
            if rt.policy.locked && !incoming_locked && enforce_signed_unlock && !sp_allows_unlock {
                // Keep lockdown engaged when unlock policy lacks valid Ed25519 signature, serial match, or monotonic timestamp
                rejected_unlock = true;
            } else {
                rt.policy.locked = incoming_locked;
                rt.policy.lock_reason = if incoming_locked {
                    policy_val
                        .and_then(|p| p.get("lock_reason").and_then(|v| v.as_str()))
                        .map(|s| s.to_string())
                        .or_else(|| rt.policy.lock_reason.clone())
                } else {
                    None
                };
            }
            rt.policy.announcement = policy_val
                .and_then(|p| p.get("announcement").and_then(|v| v.as_str()))
                .map(|s| s.to_string());
            rt.policy.renewal_alert = policy_val
                .and_then(|p| p.get("renewal_alert"))
                .or_else(|| data.get("renewal_alert"))
                .filter(|v| v.is_object())
                .cloned();
            rt.policy.synced_at = Some(synced_at.clone());
            // P2-7: Never trust an untrusted/unsigned response's synced_at to poison last_signed_policy_at;
            // advance at most to local Utc::now() when locking without a verified Ed25519 policy signature.
            if incoming_locked && !sp_valid {
                advance_last_signed_ts(&mut rt.last_signed_policy_at, &now_fallback);
            }
            (sp_valid, sp_allows_unlock, rejected_unlock)
        };
        if rejected_unsigned_unlock {
            self.db.log_audit(
                "hq_cloud",
                "system",
                "cloud_unlock_rejected",
                "生产模式已拦截未携带有效签名、序列号不匹配或时间戳回退的解锁策略",
            );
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
                    {
                        let mut rt = self.state.lock().unwrap();
                        rt.policy.locked = true;
                        rt.policy.lock_reason = Some(reason.clone());
                        // P2-7: Only use verified signed policy timestamp (already applied above);
                        // otherwise advance at most to local Utc::now().
                        if !signed_policy_valid {
                            let local_now =
                                Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                            advance_last_signed_ts(&mut rt.last_signed_policy_at, &local_now);
                        }
                    }
                    ack_msg = format!("校端已立即生效远程锁定：{reason}");
                }
                "RELEASE_LOCKDOWN" => {
                    let keys = self.db.get_trusted_public_keys();
                    let mut rt = self.state.lock().unwrap();
                    let currently_locked = rt.policy.locked;
                    let cmd_signed_unlock = payload
                        .and_then(|p| {
                            let cp = p.get("cloud_policy")?;
                            let sig = p.get("cloud_policy_sig").and_then(|v| v.as_str())?;
                            let next_ts = verify_signed_cloud_policy(
                                cp,
                                sig,
                                &cfg.server_serial,
                                &keys,
                                rt.last_signed_policy_at.as_deref(),
                            )
                            .ok()?;
                            if cp.get("locked").and_then(|v| v.as_bool()) == Some(false) {
                                advance_last_signed_ts(&mut rt.last_signed_policy_at, &next_ts);
                                Some(true)
                            } else {
                                None
                            }
                        })
                        .unwrap_or(false);
                    if currently_locked
                        && enforce_signed_unlock
                        && !signed_policy_allows_unlock
                        && !cmd_signed_unlock
                    {
                        ack_status = "failed";
                        ack_msg = "生产模式拒绝未携带有效签名的解除远程锁定指令".to_string();
                    } else {
                        rt.policy.locked = false;
                        rt.policy.lock_reason = None;
                        ack_msg = "校端已解除远程锁定，恢复正常开课".to_string();
                    }
                }
                "PUSH_ANNOUNCEMENT" => {
                    let msg = payload
                        .and_then(|p| p.get("message").and_then(|v| v.as_str()))
                        .unwrap_or("")
                        .to_string();
                    let mut rt = self.state.lock().unwrap();
                    rt.policy.announcement = Some(msg.clone());
                    let preview: String = msg.chars().take(48).collect();
                    ack_msg = format!("校端已发布总部公告：{preview}");
                }
                "CLEAR_ANNOUNCEMENT" => {
                    let mut rt = self.state.lock().unwrap();
                    rt.policy.announcement = None;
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
                                    let (changed, total, revoked_uids) = self.db.sync_hq_teachers(&list);
                                    if !revoked_uids.is_empty() {
                                        (self.on_teachers_revoked)(&revoked_uids);
                                    }
                                    teachers_changed += changed;
                                    teachers_synced_by_cmd = true;
                                    self.state.lock().unwrap().policy.roster_requires_hmac = false;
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

            self.ack_remote_command(
                &self.client,
                RemoteCommandAck {
                    hq_base: &hq_base,
                    server_serial: &cfg.server_serial,
                    secret: conn.device_secret_plain.as_deref(),
                    command_id: &cmd_id,
                    status: ack_status,
                    message: &ack_msg,
                    timeout: timeout.min(Duration::from_secs(4)),
                },
            )
            .await;

            let acked_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            {
                let mut rt = self.state.lock().unwrap();
                rt.policy.last_command_ack = Some(CommandAck {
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

        let (snapshot, last_signed) = {
            let rt = self.state.lock().unwrap();
            (rt.policy.clone(), rt.last_signed_policy_at.clone())
        };
        self.persist_state(&snapshot, last_signed);

        // P2-9: Durable idempotent reconciliation of local EDU-Y1 meter consumption to HQ
        if self.db.evaluate_current_license().meter_enabled
            && self.state.lock().unwrap().reload_epoch == start_epoch
        {
            let last_synced_id: i64 = self.db.with_conn(|c| {
                c.query_row(
                    "SELECT detail FROM audit_logs WHERE action = 'cloud_meter_reconciled' ORDER BY id DESC LIMIT 1",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|d| d.strip_prefix("last_id:").and_then(|n| n.trim().parse::<i64>().ok()))
                .unwrap_or(0)
            });
            let unsynced = self.db.get_unsynced_meter_deductions(last_synced_id, 20);
            for (ledger_id, points, billing_mode, detail) in unsynced {
                if self.state.lock().unwrap().reload_epoch != start_epoch {
                    break;
                }
                let batch_id = format!("ledger_{ledger_id}");
                match self
                    .report_meter_consume(points, &batch_id, &billing_mode, &detail)
                    .await
                {
                    Ok(res)
                        if res.get("ok").and_then(|v| v.as_bool()) == Some(true)
                            || res.get("idempotent").and_then(|v| v.as_bool()) == Some(true) =>
                    {
                        self.db.log_audit(
                            "hq_cloud",
                            "system",
                            "cloud_meter_reconciled",
                            &format!("last_id:{ledger_id}"),
                        );
                    }
                    _ => break,
                }
            }
        }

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
                    let (changed, total, revoked_uids) = self.db.sync_hq_teachers(&list);
                    if !revoked_uids.is_empty() {
                        (self.on_teachers_revoked)(&revoked_uids);
                    }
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

        let tenant_code = pick_str("tenant_code", "");
        let mut payload = json!({
            "server_serial": cfg.server_serial,
            "school_name": school_name,
            "venue_name": if venue_name == "未设置场地" { "信息科技教室 1".to_string() } else { venue_name },
            "org_type": org_type,
            "region": region,
            "country_code": country_code,
            "contact_name": pick_str("contact_name", ""),
            "contact_phone": pick_str("contact_phone", ""),
            "requested_license_type": pick_str("requested_license_type", "perpetual"),
            "requested_seats": body.get("requested_seats").and_then(|v| v.as_i64()).unwrap_or(45).clamp(10, 200),
            "requested_teachers": body.get("requested_teachers").and_then(|v| v.as_i64()).unwrap_or(5).clamp(1, 50),
            "requested_packs": req_packs,
            "client_version": cfg.client_version,
            "note": pick_str("note", ""),
        });
        if !tenant_code.is_empty() {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("tenant_code".to_string(), json!(tenant_code));
            }
        }

        let url = format!("{hq_base}/online/license-apply");
        let timeout = Duration::from_secs(8);
        let resp_res = self
            .client
            .post(&url)
            .timeout(timeout)
            .json(&payload)
            .send()
            .await;

        let resp = match resp_res {
            Ok(r) => r,
            Err(err) => {
                if let Some(reason) = extract_dns_policy_rejection(&err) {
                    return (
                        axum::http::StatusCode::BAD_REQUEST,
                        json!({ "ok": false, "message": reason }),
                    );
                }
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
        let timeout = Duration::from_secs(6);
        let resp_res = self
            .client
            .get(&url)
            .timeout(timeout)
            .send()
            .await;

        let resp = match resp_res {
            Ok(r) => r,
            Err(err) => {
                let msg = extract_dns_policy_rejection(&err)
                    .unwrap_or_else(|| "暂未连接到总管理后台，请确认网络或地址配置".to_string());
                return (
                    axum::http::StatusCode::OK,
                    json!({
                        "ok": true,
                        "hq_reachable": false,
                        "server_serial": cfg.server_serial,
                        "status": "unknown",
                        "message": msg,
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
    use crate::crypto::canonical_json;
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use ed25519_dalek::pkcs8::EncodePublicKey;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn validates_hq_api_url_strictly_in_production_and_demo() {
        assert!(validate_hq_api_url(DEFAULT_OFFICIAL_HQ_API_URL, true).is_ok());

        for bad_prod in [
            "https://evil.example.com/api/v1",
            "https://edu.arena.yuanqee.cn/api/v1?foo=bar",
            "https://edu.arena.yuanqee.cn/api/v1#frag",
            "http://edu.arena.yuanqee.cn/api/v1",
            "https://localhost:8443/api/v1",
            "https://127.0.0.1:8443/api/v1",
            "https://0.0.0.0/api/v1",
            "https://0.1.2.3/api/v1",
            "https://100.64.0.1/api/v1",
            "https://198.18.0.1/api/v1",
            "https://224.0.0.1/api/v1",
            "https://240.0.0.1/api/v1",
            "https://[::1]/api/v1",
            "https://[::127.0.0.1]/api/v1",
            "https://[::ffff:0:127.0.0.1]/api/v1",
            "https://[64:ff9b::127.0.0.1]/api/v1",
            "https://[2002:7f00:1::1]/api/v1",
            "https://[fec0::1]/api/v1",
            "https://[ff02::1]/api/v1",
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
            "https://user:pass@edu.arena.yuanqee.cn/api/v1",
            "https://edu.arena.yuanqee.cn/api\n/v1",
            "ftp://edu.arena.yuanqee.cn/api/v1",
            "file:///etc/passwd",
        ] {
            assert!(
                validate_hq_api_url(bad_prod, true).is_err(),
                "production should reject {bad_prod}"
            );
        }

        // Demo mode allows loopback http for local test harness while still blocking userinfo/query/fragment/non-http
        assert!(validate_hq_api_url("http://127.0.0.1:8088/api/v1", false).is_ok());
        assert!(validate_hq_api_url("http://127.0.0.1:8088/api/v1?x=1", false).is_err());
        assert!(validate_hq_api_url("http://127.0.0.1:8088/api/v1#h", false).is_err());
        assert!(validate_hq_api_url("http://user:pass@127.0.0.1:8088/api/v1", false).is_err());
        assert!(validate_hq_api_url("javascript:alert(1)", false).is_err());
    }

    #[test]
    fn signed_headers_include_body_sha256_in_header_and_hmac_canonical() {
        let body = br#"{"server_serial":"YQSRV-1","points":1}"#;
        let headers = CloudControlClient::build_signed_headers(
            "POST",
            "/api/v1/online/meter-consume",
            "yqsrv-1",
            Some("test-secret-123"),
            body,
        );
        let find = |name: &str| {
            headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.clone())
        };
        let ts = find("X-YQ-Timestamp").expect("timestamp");
        let nonce = find("X-YQ-Nonce").expect("nonce");
        let body_sha = find("X-YQ-Body-SHA256").expect("body sha256");
        let sig = find("X-YQ-Signature").expect("signature");

        let expected_sha = hex::encode(Sha256::digest(body));
        assert_eq!(body_sha, expected_sha);

        let canonical = format!(
            "POST\n/api/v1/online/meter-consume\n{ts}\n{nonce}\nYQSRV-1\n{expected_sha}"
        );
        let mut mac = HmacSha256::new_from_slice(b"test-secret-123").unwrap();
        mac.update(canonical.as_bytes());
        let expected_sig = hex::encode(mac.finalize().into_bytes());
        assert_eq!(sig, expected_sig);
    }

    #[test]
    fn verifies_signed_cloud_policy_serial_and_monotonic_synced_at() {
        let sk = SigningKey::from_bytes(&[91u8; 32]);
        let pub_pem = sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        let keys = vec![pub_pem];

        let policy1 = json!({
            "server_serial": "YQSRV-TEST-01",
            "locked": false,
            "lock_reason": null,
            "announcement": null,
            "synced_at": "2026-12-24T10:00:00.000Z"
        });
        let sig1 = B64.encode(sk.sign(canonical_json(&policy1).as_bytes()).to_bytes());
        assert!(verify_signed_cloud_policy(&policy1, &sig1, "yqsrv-test-01", &keys, None).is_ok());
        // Reject wrong serial
        assert!(verify_signed_cloud_policy(&policy1, &sig1, "YQSRV-OTHER", &keys, None).is_err());
        // Reject stale timestamp replay
        assert!(verify_signed_cloud_policy(
            &policy1,
            &sig1,
            "YQSRV-TEST-01",
            &keys,
            Some("2026-12-24T10:00:01.000Z")
        )
        .is_err());
        // Allow same or newer monotonic timestamp
        assert!(verify_signed_cloud_policy(
            &policy1,
            &sig1,
            "YQSRV-TEST-01",
            &keys,
            Some("2026-12-24T10:00:00.000Z")
        )
        .is_ok());
    }

    #[test]
    fn production_hq_key_pinning_and_rotation_matrix() {
        // Rotation ALWAYS requires valid vendor root sig, even when allow_insecure == true
        assert_eq!(
            evaluate_hq_key_pin_decision(true, true, Some("KEY_A"), "KEY_B", false, true),
            HqKeyPinDecision::RejectUnsignedRotation
        );
        assert_eq!(
            evaluate_hq_key_pin_decision(true, false, Some("KEY_A"), "KEY_B", false, true),
            HqKeyPinDecision::RejectUnsignedRotation
        );
        assert_eq!(
            evaluate_hq_key_pin_decision(true, true, Some("KEY_A"), "KEY_B", true, false),
            HqKeyPinDecision::RotateSigned
        );
        // Initial pinning when !allow_insecure requires valid sig OR official HTTPS HQ host
        assert_eq!(
            evaluate_hq_key_pin_decision(true, false, None, "KEY_A", false, false),
            HqKeyPinDecision::RejectInitialUntrusted
        );
        assert_eq!(
            evaluate_hq_key_pin_decision(true, false, None, "KEY_A", false, true),
            HqKeyPinDecision::PinInitial
        );
        assert_eq!(
            evaluate_hq_key_pin_decision(true, false, None, "KEY_A", true, false),
            HqKeyPinDecision::PinInitial
        );
        assert_eq!(
            evaluate_hq_key_pin_decision(true, false, Some("KEY_A"), "KEY_A", false, false),
            HqKeyPinDecision::Unchanged
        );
    }
}
