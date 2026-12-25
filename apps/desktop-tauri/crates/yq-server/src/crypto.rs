use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL};
use base64::Engine;
use chrono::{DateTime, Utc};
use ed25519_dalek::pkcs8::DecodePublicKey;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use hmac::{Hmac, Mac};
use rand::RngCore;
use scrypt::{scrypt, Params};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => if *b { "true" } else { "false" }.to_string(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else if let Some(f) = n.as_f64() {
                if f.is_finite() && f.fract() == 0.0 && f.abs() < 9_007_199_254_740_991.0 {
                    format!("{}", f as i64)
                } else {
                    n.to_string()
                }
            } else {
                n.to_string()
            }
        }
        Value::String(s) => serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string()),
        Value::Array(arr) => {
            let items: Vec<String> = arr.iter().map(canonical_json).collect();
            format!("[{}]", items.join(","))
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let pairs: Vec<String> = keys
                .into_iter()
                .map(|k| {
                    let ks = serde_json::to_string(k).unwrap_or_else(|_| "\"\"".to_string());
                    format!("{ks}:{}", canonical_json(&map[k]))
                })
                .collect();
            format!("{{{}}}", pairs.join(","))
        }
    }
}

pub fn compare_semver(a: &str, b: &str) -> i32 {
    let parse = |s: &str| -> [i64; 3] {
        let parts: Vec<i64> = s
            .split('.')
            .take(3)
            .map(|p| p.parse::<i64>().unwrap_or(0))
            .collect();
        [
            parts.first().copied().unwrap_or(0),
            parts.get(1).copied().unwrap_or(0),
            parts.get(2).copied().unwrap_or(0),
        ]
    };
    let pa = parse(a);
    let pb = parse(b);
    for i in 0..3 {
        if pa[i] != pb[i] {
            return if pa[i] > pb[i] { 1 } else { -1 };
        }
    }
    0
}

pub fn pseudonymize_student_key(raw: &str, master_key_hex: &str) -> String {
    let clean = raw.trim();
    if clean.is_empty() || clean.starts_with("SEAT-") || clean.starts_with("stu_") {
        return clean.to_string();
    }
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(master_key_hex.as_bytes()).expect("valid HMAC key");
    mac.update(format!("yq-meter-stu-v1:{clean}").as_bytes());
    let digest = hex::encode(mac.finalize().into_bytes());
    format!("stu_{}", &digest[..12])
}

pub fn verify_canonical(data: &Value, signature_b64: &str, public_key_pem: &str) -> bool {
    let Ok(vk) = VerifyingKey::from_public_key_pem(public_key_pem.trim()) else {
        return false;
    };
    let Ok(sig_bytes) = B64.decode(signature_b64.trim()) else {
        return false;
    };
    let Ok(sig) = Signature::from_slice(&sig_bytes) else {
        return false;
    };
    let payload_bytes = canonical_json(data).into_bytes();
    vk.verify(&payload_bytes, &sig).is_ok()
}

pub fn verify_with_any_key(data: &Value, signature_b64: &str, public_keys: &[String]) -> bool {
    for key in public_keys {
        if key.contains("BEGIN PUBLIC KEY") && verify_canonical(data, signature_b64, key) {
            return true;
        }
    }
    false
}

/// Verify an Ed25519 delegation signature issued by the embedded vendor root key
/// authorizing an HQ public key PEM (accepts either raw UTF-8 PEM bytes or canonical JSON
/// `{ "hq_public_key_pem": <trimmed pem> }`).
pub fn verify_hq_public_key_delegation(
    hq_pub_pem: &str,
    signature_b64: &str,
    vendor_root_key_pem: &str,
) -> bool {
    let trimmed = hq_pub_pem.trim();
    if !trimmed.contains("BEGIN PUBLIC KEY") || signature_b64.trim().is_empty() {
        return false;
    }
    let wrapped = json!({ "hq_public_key_pem": trimmed });
    if verify_canonical(&wrapped, signature_b64, vendor_root_key_pem) {
        return true;
    }
    let Ok(vk) = VerifyingKey::from_public_key_pem(vendor_root_key_pem.trim()) else {
        return false;
    };
    let Ok(sig_bytes) = B64.decode(signature_b64.trim()) else {
        return false;
    };
    let Ok(sig) = Signature::from_slice(&sig_bytes) else {
        return false;
    };
    vk.verify(trimmed.as_bytes(), &sig).is_ok()
}

/// Optional demo-mode helper: reads an existing vendor public key from disk if present.
/// Production builds NEVER store or generate private keys.
pub fn load_public_key_or_embedded(public_key_path: &Path, embedded: &str) -> String {
    if let Ok(ext) = std::env::var("YQ_VENDOR_PUBLIC_KEY_PATH") {
        let trimmed = ext.trim();
        if !trimmed.is_empty() {
            if let Ok(pem) = fs::read_to_string(trimmed) {
                if pem.contains("BEGIN PUBLIC KEY") {
                    return pem;
                }
            }
        }
    }
    if let Ok(pem) = fs::read_to_string(public_key_path) {
        if pem.contains("BEGIN PUBLIC KEY") {
            return pem;
        }
    }
    embedded.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseEvaluation {
    pub license_type: String,
    pub sku: String,
    pub expire_at: Option<String>,
    pub expired: bool,
    pub days_until_expiry: Option<i64>,
    pub reminder_threshold_days: Option<i64>,
    pub expiring_soon: bool,
    pub can_start_session: bool,
    pub read_only_archive: bool,
    pub watermark_text: Option<String>,
    pub meter_enabled: bool,
    pub country_code: String,
    pub locale: String,
    pub service_expired: bool,
}

pub fn verify_signed_license_file(
    raw: &Value,
    expected_serial: &str,
    public_keys: &[String],
    expected_country_code: Option<&str>,
) -> Result<Value, (&'static str, String)> {
    let Some(obj) = raw.as_object() else {
        return Err(("E401", "离线授权文件格式不正确".to_string()));
    };
    let fmt = obj.get("format").and_then(|v| v.as_str()).unwrap_or("");
    if fmt != "yq-license-v1" && fmt != "yq-license-v2" {
        return Err(("E401", "离线授权文件格式不正确".to_string()));
    }
    let Some(payload) = obj.get("payload") else {
        return Err(("E401", "离线授权文件格式不正确".to_string()));
    };
    let Some(sig) = obj.get("signature").and_then(|v| v.as_str()) else {
        return Err(("E401", "离线授权文件格式不正确".to_string()));
    };
    if !payload.is_object()
        || payload.get("license_id").and_then(|v| v.as_str()).is_none()
        || payload.get("server_serial").and_then(|v| v.as_str()).is_none()
        || payload.get("school_name").and_then(|v| v.as_str()).is_none()
    {
        return Err(("E401", "离线授权文件格式不正确".to_string()));
    }

    if !verify_with_any_key(payload, sig, public_keys) {
        return Err((
            "E401",
            "硬件绑定加密授权校验未通过，文件可能已损坏或被修改".to_string(),
        ));
    }

    let serial = payload["server_serial"].as_str().unwrap_or("");
    if serial != expected_serial {
        return Err((
            "E401",
            format!("服务器序列号不符（文件绑定 {serial}，本机为 {expected_serial}）"),
        ));
    }

    if let Some(locale_val) = payload.get("locale").filter(|v| !v.is_null()) {
        match locale_val.as_str() {
            Some(loc) if crate::catalog::is_supported_locale(loc) => {}
            _ => {
                return Err(("E401", "离线授权文件语言配置不受支持（仅支持 zh-CN / zh-TW / pt-PT / en-US）".to_string()));
            }
        }
    }

    if let (Some(exp_cc), Some(file_cc)) = (
        expected_country_code,
        payload.get("country_code").and_then(|v| v.as_str()),
    ) {
        if !exp_cc.is_empty() && !file_cc.is_empty() && !file_cc.eq_ignore_ascii_case(exp_cc) {
            return Err((
                "E409",
                format!("离线授权文件绑定区域为 {file_cc}，与本机区域 {exp_cc} 不符"),
            ));
        }
    }

    Ok(raw.clone())
}

pub fn verify_signed_voucher_file(
    raw: &Value,
    expected_serial: &str,
    public_keys: &[String],
) -> Result<Value, (&'static str, String)> {
    let Some(obj) = raw.as_object() else {
        return Err(("E407", "离线点卡充值包格式不正确".to_string()));
    };
    if obj.get("format").and_then(|v| v.as_str()) != Some("yq-voucher-v1") {
        return Err(("E407", "离线点卡充值包格式不正确".to_string()));
    }
    let Some(payload) = obj.get("payload") else {
        return Err(("E407", "离线点卡充值包格式不正确".to_string()));
    };
    let Some(sig) = obj.get("signature").and_then(|v| v.as_str()) else {
        return Err(("E407", "离线点卡充值包格式不正确".to_string()));
    };
    if payload.get("voucher_id").and_then(|v| v.as_str()).is_none()
        || payload.get("points").and_then(|v| v.as_i64()).unwrap_or(0) <= 0
    {
        return Err(("E407", "离线点卡充值包格式不正确".to_string()));
    }
    if !verify_with_any_key(payload, sig, public_keys) {
        return Err((
            "E407",
            "离线点卡签名校验未通过，文件可能已损坏或被修改".to_string(),
        ));
    }
    let serial = payload.get("server_serial").and_then(|v| v.as_str()).unwrap_or("");
    if serial != expected_serial {
        return Err((
            "E407",
            format!("点卡绑定的服务器序列号（{serial}）与本机（{expected_serial}）不符"),
        ));
    }
    Ok(raw.clone())
}

pub fn verify_signed_course_pack_file(
    raw: &Value,
    current_runtime_version: &str,
    public_keys: &[String],
) -> Result<Value, (&'static str, String)> {
    let Some(obj) = raw.as_object() else {
        return Err(("E401", "课程包格式不正确".to_string()));
    };
    if obj.get("format").and_then(|v| v.as_str()) != Some("yq-course-pack-v1") {
        return Err(("E401", "课程包格式不正确".to_string()));
    }
    let Some(manifest) = obj.get("manifest") else {
        return Err(("E401", "课程包格式不正确".to_string()));
    };
    let Some(sig) = obj.get("signature").and_then(|v| v.as_str()) else {
        return Err(("E401", "课程包格式不正确".to_string()));
    };
    let body = if let Some(units) = obj.get("units") {
        json!({ "manifest": manifest, "units": units })
    } else {
        json!({ "manifest": manifest })
    };
    if !verify_with_any_key(&body, sig, public_keys) {
        return Err(("E401", "课程包签名校验失败".to_string()));
    }
    let min_rt = manifest
        .get("min_runtime_version")
        .and_then(|v| v.as_str())
        .unwrap_or("1.0.0");
    if compare_semver(current_runtime_version, min_rt) < 0 {
        return Err((
            "E302",
            format!("需要运行环境 {min_rt} 及以上（当前 {current_runtime_version}）"),
        ));
    }
    Ok(raw.clone())
}

pub fn verify_signed_update_pack_file(
    raw: &Value,
    current_server_version: &str,
    license_payload: Option<&Value>,
    public_keys: &[String],
) -> Result<Value, (&'static str, String)> {
    let Some(obj) = raw.as_object() else {
        return Err(("E401", "更新包格式不正确".to_string()));
    };
    if obj.get("format").and_then(|v| v.as_str()) != Some("yq-update-pack-v1") {
        return Err(("E401", "更新包格式不正确".to_string()));
    }
    let Some(payload) = obj.get("payload") else {
        return Err(("E401", "更新包格式不正确".to_string()));
    };
    let Some(sig) = obj.get("signature").and_then(|v| v.as_str()) else {
        return Err(("E401", "更新包格式不正确".to_string()));
    };
    if !verify_with_any_key(payload, sig, public_keys) {
        return Err(("E401", "更新包签名校验失败".to_string()));
    }
    let min_sv = payload
        .get("min_server_version")
        .and_then(|v| v.as_str())
        .unwrap_or("1.0.0");
    if compare_semver(current_server_version, min_sv) < 0 {
        return Err((
            "E302",
            format!("需要服务端版本 {min_sv} 及以上（当前 {current_server_version}）"),
        ));
    }
    let Some(lic) = license_payload else {
        return Err(("E109", "请先导入有效授权文件".to_string()));
    };
    let published_at = payload.get("published_at").and_then(|v| v.as_str()).unwrap_or("");
    let service_end = lic
        .get("service_until")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| lic.get("service_end_date").and_then(|v| v.as_str()))
        .unwrap_or("");
    if !service_end.is_empty() && published_at > service_end {
        return Err((
            "E403",
            format!("更新包发布日期（{published_at}）晚于年度服务截止日（{service_end}）"),
        ));
    }
    Ok(raw.clone())
}

pub fn evaluate_license_status(license: Option<&Value>, now: DateTime<Utc>) -> LicenseEvaluation {
    let Some(lic) = license else {
        return LicenseEvaluation {
            license_type: "perpetual".to_string(),
            sku: "UNLICENSED".to_string(),
            expire_at: None,
            expired: false,
            days_until_expiry: None,
            reminder_threshold_days: None,
            expiring_soon: false,
            can_start_session: false,
            read_only_archive: true,
            watermark_text: None,
            meter_enabled: false,
            country_code: "CN".to_string(),
            locale: "zh-CN".to_string(),
            service_expired: false,
        };
    };

    let license_type = lic
        .get("license_type")
        .and_then(|v| v.as_str())
        .unwrap_or("perpetual")
        .to_string();
    let default_sku = match license_type.as_str() {
        "subscription" => "EDU-S1",
        "metered" => "EDU-Y1",
        "demo" => "DEMO-KIT",
        _ => "EDU-H1",
    };
    let sku = lic
        .get("sku")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(default_sku)
        .to_string();

    let today_str = now.format("%Y-%m-%d").to_string();
    let service_end = lic
        .get("service_until")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| lic.get("service_end_date").and_then(|v| v.as_str()))
        .unwrap_or("");
    let service_expired = !service_end.is_empty() && today_str.as_str() > service_end;

    let enforces_expiry = license_type == "subscription" || license_type == "demo";
    let raw_expire = lic
        .get("expire_at")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or(if enforces_expiry && !service_end.is_empty() { Some(service_end) } else { None });
    let expire_date_only = raw_expire.map(|s| s.chars().take(10).collect::<String>());

    let mut expired = false;
    let mut days_until_expiry = None;
    if enforces_expiry {
        if let Some(ref d) = expire_date_only {
            let eod_str = format!("{d}T23:59:59.999Z");
            if let Ok(eod) = DateTime::parse_from_rfc3339(&eod_str) {
                let diff_ms = eod.timestamp_millis() - now.timestamp_millis();
                expired = diff_ms < 0;
                days_until_expiry = Some(((diff_ms as f64) / 86_400_000.0).ceil() as i64);
            }
        }
    }

    let reminder_threshold = match license_type.as_str() {
        "demo" => Some(15),
        "subscription" => Some(30),
        _ => None,
    };
    let expiring_soon = !expired
        && days_until_expiry
            .zip(reminder_threshold)
            .is_some_and(|(d, th)| d <= th);

    let school_name = lic.get("school_name").and_then(|v| v.as_str()).unwrap_or("");
    let watermark_text = if license_type == "demo" {
        Some(
            lic.get("watermark_text")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("演示专用 · {school_name} 授权演示")),
        )
    } else {
        None
    };

    let meter_enabled = license_type == "metered"
        || lic.get("meter_enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    let country_code = lic
        .get("country_code")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("CN")
        .to_string();
    let locale = lic
        .get("locale")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(crate::catalog::normalize_locale)
        .unwrap_or("zh-CN")
        .to_string();

    LicenseEvaluation {
        license_type,
        sku,
        expire_at: expire_date_only,
        expired,
        days_until_expiry,
        reminder_threshold_days: reminder_threshold,
        expiring_soon,
        can_start_session: !expired,
        read_only_archive: expired,
        watermark_text,
        meter_enabled,
        country_code,
        locale,
        service_expired,
    }
}

pub fn hash_voucher_id(voucher_id: &str) -> String {
    let mut h = Sha256::new();
    h.update(voucher_id.trim().as_bytes());
    hex::encode(h.finalize())
}

pub fn compute_meter_ledger_hash(prev_hash: &str, entry: &Value, secret_hex: &str) -> String {
    let key = hex::decode(secret_hex).unwrap_or_default();
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&key).expect("valid hmac key");
    mac.update(format!("{prev_hash}|{}", canonical_json(entry)).as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub fn sign_meter_guard_state(state: &Value, secret_hex: &str) -> String {
    let key = hex::decode(secret_hex).unwrap_or_default();
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&key).expect("valid hmac key");
    mac.update(canonical_json(state).as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// Node-compatible scrypt password hash: `scrypt$16384$8$1$<salt_hex>$<derived_hex>`.
/// Note: Node.js passes the UTF-8 bytes of `salt_hex` directly as the scrypt salt.
pub fn hash_password(password: &str) -> String {
    let mut salt_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt_bytes);
    let salt_hex = hex::encode(salt_bytes);
    let params = Params::new(14, 8, 1, 64).expect("valid scrypt params");
    let mut out = [0u8; 64];
    scrypt(password.as_bytes(), salt_hex.as_bytes(), &params, &mut out)
        .expect("scrypt derivation failed");
    format!("scrypt$16384$8$1${salt_hex}${}", hex::encode(out))
}

pub fn verify_password(password: &str, stored: &str) -> bool {
    let parts: Vec<&str> = stored.split('$').collect();
    if parts.len() == 4 && parts[0] == "pbkdf2" {
        return verify_pbkdf2_sha256(password, parts[1], parts[2], parts[3]);
    }
    if parts.len() != 6 || parts[0] != "scrypt" {
        return false;
    }
    let Ok(n) = parts[1].parse::<u64>() else {
        return false;
    };
    let Ok(r) = parts[2].parse::<u32>() else {
        return false;
    };
    let Ok(p) = parts[3].parse::<u32>() else {
        return false;
    };
    if n == 0 || !n.is_power_of_two() || r == 0 || p == 0 {
        return false;
    }
    let log_n = n.trailing_zeros() as u8;
    let salt_utf8 = parts[4].as_bytes();
    let Ok(expected) = hex::decode(parts[5]) else {
        return false;
    };
    let Ok(params) = Params::new(log_n, r, p, expected.len()) else {
        return false;
    };
    let mut derived = vec![0u8; expected.len()];
    if scrypt(password.as_bytes(), salt_utf8, &params, &mut derived).is_err() {
        return false;
    }
    derived.ct_eq(&expected).into()
}

fn verify_pbkdf2_sha256(password: &str, iter_str: &str, salt_b64: &str, hash_b64: &str) -> bool {
    let Ok(iterations) = iter_str.parse::<u32>() else {
        return false;
    };
    if iterations == 0 || iterations > 1_000_000 {
        return false;
    }
    let Ok(salt) = B64.decode(salt_b64.trim()) else {
        return false;
    };
    let Ok(expected) = B64.decode(hash_b64.trim()) else {
        return false;
    };
    if salt.is_empty() || expected.is_empty() {
        return false;
    }
    let dk = pbkdf2_hmac_sha256(password.as_bytes(), &salt, iterations, expected.len());
    dk.ct_eq(&expected).into()
}

pub(crate) fn pbkdf2_hmac_sha256(password: &[u8], salt: &[u8], iterations: u32, dk_len: usize) -> Vec<u8> {
    let h_len = 32usize;
    let blocks = dk_len.div_ceil(h_len);
    let base_mac = <HmacSha256 as Mac>::new_from_slice(password).expect("valid hmac key");
    let mut out = Vec::with_capacity(blocks * h_len);
    for block_idx in 1..=(blocks as u32) {
        let mut mac = base_mac.clone();
        mac.update(salt);
        mac.update(&block_idx.to_be_bytes());
        let mut u: [u8; 32] = mac.finalize().into_bytes().into();
        let mut t = u;
        for _ in 1..iterations {
            let mut m = base_mac.clone();
            m.update(&u);
            u = m.finalize().into_bytes().into();
            for i in 0..32 {
                t[i] ^= u[i];
            }
        }
        out.extend_from_slice(&t);
    }
    out.truncate(dk_len);
    out
}

pub fn verify_signed_teacher_roster(
    raw: &Value,
    expected_serial: &str,
    public_keys: &[String],
) -> Result<Value, (&'static str, String)> {
    let fmt = raw.get("format").and_then(|v| v.as_str()).unwrap_or("");
    if fmt != "yq-teacher-roster-v1" {
        return Err(("E401", "教师同步清单格式无效".to_string()));
    }
    let Some(payload) = raw.get("payload").filter(|v| v.is_object()) else {
        return Err(("E401", "教师同步清单缺少 payload".to_string()));
    };
    let sig = raw.get("signature").and_then(|v| v.as_str()).unwrap_or("");
    if sig.is_empty() || !verify_with_any_key(payload, sig, public_keys) {
        return Err(("E401", "教师同步清单数字签名校验失败".to_string()));
    }
    let target_serial = payload
        .get("server_serial")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_uppercase();
    if target_serial.is_empty() || target_serial != expected_serial.trim().to_uppercase() {
        return Err(("E401", format!("教师同步清单序列号不匹配（期望 {expected_serial}，实际 {target_serial}）")));
    }
    Ok(payload.clone())
}

pub fn generate_master_key_hex() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Node-compatible AES-256-GCM layout: `b"YQBK"(4) || iv(12) || tag(16) || ciphertext(N)`
pub fn encrypt_buffer(plain: &[u8], key_hex: &str) -> Result<Vec<u8>, String> {
    let key_bytes = hex::decode(key_hex).map_err(|e| format!("invalid key hex: {e}"))?;
    if key_bytes.len() != 32 {
        return Err("master key must be 32 bytes".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(&key_bytes).map_err(|e| e.to_string())?;
    let mut iv = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut iv);
    let ct_and_tag = cipher
        .encrypt(Nonce::from_slice(&iv), plain)
        .map_err(|_| "AES-GCM encrypt failed".to_string())?;
    if ct_and_tag.len() < 16 {
        return Err("invalid GCM output".to_string());
    }
    let split = ct_and_tag.len() - 16;
    let ct = &ct_and_tag[..split];
    let tag = &ct_and_tag[split..];
    let mut out = Vec::with_capacity(4 + 12 + 16 + ct.len());
    out.extend_from_slice(b"YQBK");
    out.extend_from_slice(&iv);
    out.extend_from_slice(tag);
    out.extend_from_slice(ct);
    Ok(out)
}

pub fn decrypt_buffer(blob: &[u8], key_hex: &str) -> Result<Vec<u8>, String> {
    if blob.len() < 32 || &blob[..4] != b"YQBK" {
        return Err("无效的加密数据格式".to_string());
    }
    let key_bytes = hex::decode(key_hex).map_err(|e| format!("invalid key hex: {e}"))?;
    if key_bytes.len() != 32 {
        return Err("密钥长度无效".to_string());
    }
    let iv = &blob[4..16];
    let tag = &blob[16..32];
    let ct = &blob[32..];
    let mut ct_and_tag = Vec::with_capacity(ct.len() + 16);
    ct_and_tag.extend_from_slice(ct);
    ct_and_tag.extend_from_slice(tag);
    let cipher = Aes256Gcm::new_from_slice(&key_bytes).map_err(|e| e.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(iv), ct_and_tag.as_slice())
        .map_err(|_| "密钥不匹配或密文已损坏".to_string())
}

pub fn encrypt_string(text: &str, key_hex: &str) -> Result<String, String> {
    Ok(B64.encode(encrypt_buffer(text.as_bytes(), key_hex)?))
}

pub fn decrypt_string(b64: &str, key_hex: &str) -> Result<String, String> {
    let raw = B64.decode(b64.trim()).map_err(|e| e.to_string())?;
    let plain = decrypt_buffer(&raw, key_hex)?;
    String::from_utf8(plain).map_err(|e| e.to_string())
}

fn default_token_version() -> i64 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthTokenPayload {
    pub uid: String,
    pub username: String,
    pub role: String,
    #[serde(rename = "displayName")]
    pub display_name: String,
    #[serde(default = "default_token_version")]
    pub tv: i64,
    pub exp: i64,
}

pub fn create_auth_token(
    uid: &str,
    username: &str,
    role: &str,
    display_name: &str,
    token_version: i64,
    secret_hex: &str,
    ttl_sec: i64,
) -> String {
    let full = AuthTokenPayload {
        uid: uid.to_string(),
        username: username.to_string(),
        role: role.to_string(),
        display_name: display_name.to_string(),
        tv: token_version,
        exp: Utc::now().timestamp() + ttl_sec,
    };
    let body = B64URL.encode(serde_json::to_vec(&full).unwrap_or_default());
    let key = hex::decode(secret_hex).unwrap_or_default();
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&key).expect("valid hmac key");
    mac.update(body.as_bytes());
    let sig = B64URL.encode(mac.finalize().into_bytes());
    format!("{body}.{sig}")
}

pub fn verify_auth_token(token: &str, secret_hex: &str) -> Option<AuthTokenPayload> {
    let mut parts = token.split('.');
    let body = parts.next()?;
    let sig = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let key = hex::decode(secret_hex).ok()?;
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&key).ok()?;
    mac.update(body.as_bytes());
    let expected = B64URL.encode(mac.finalize().into_bytes());
    if sig.len() != expected.len() || !bool::from(sig.as_bytes().ct_eq(expected.as_bytes())) {
        return None;
    }
    let decoded = B64URL.decode(body).ok()?;
    let parsed: AuthTokenPayload = serde_json::from_slice(&decoded).ok()?;
    if parsed.exp < Utc::now().timestamp() {
        return None;
    }
    Some(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::pkcs8::EncodePublicKey;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn canonical_json_sorts_keys_and_formats_ints() {
        let val = json!({"z": 1, "a": {"d": true, "b": 2.0, "c": [3, null, "x"]}});
        assert_eq!(
            canonical_json(&val),
            r#"{"a":{"b":2,"c":[3,null,"x"],"d":true},"z":1}"#
        );
    }

    #[test]
    fn scrypt_hash_and_verify_roundtrip() {
        let h = hash_password("teacher123");
        assert!(h.starts_with("scrypt$16384$8$1$"));
        assert!(verify_password("teacher123", &h));
        assert!(!verify_password("wrong", &h));
    }

    #[test]
    fn aes_gcm_yqbk_roundtrip_and_layout() {
        let key = generate_master_key_hex();
        let enc = encrypt_buffer(b"hello world", &key).unwrap();
        assert_eq!(&enc[..4], b"YQBK");
        assert_eq!(enc.len(), 4 + 12 + 16 + 11);
        let dec = decrypt_buffer(&enc, &key).unwrap();
        assert_eq!(dec, b"hello world");
        let wrong_key = generate_master_key_hex();
        assert!(decrypt_buffer(&enc, &wrong_key).is_err());
    }

    #[test]
    fn ed25519_canonical_verify() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let vk = sk.verifying_key();
        let pem = vk.to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF).unwrap();
        let payload = json!({"b": 2, "a": "ok"});
        let sig = sk.sign(canonical_json(&payload).as_bytes());
        let b64 = B64.encode(sig.to_bytes());
        assert!(verify_canonical(&payload, &b64, &pem));
        let tampered = json!({"b": 3, "a": "ok"});
        assert!(!verify_canonical(&tampered, &b64, &pem));
    }

    #[test]
    fn auth_token_roundtrip() {
        let secret = generate_master_key_hex();
        let tok = create_auth_token("u1", "teacher", "teacher", "陈老师", 3, &secret, 600);
        let parsed = verify_auth_token(&tok, &secret).unwrap();
        assert_eq!(parsed.username, "teacher");
        assert_eq!(parsed.tv, 3);
        assert!(verify_auth_token(&tok, &generate_master_key_hex()).is_none());
    }

    #[test]
    fn license_verifies_all_four_locales_and_rejects_invalid() {
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        let pem = sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        for loc in ["zh-CN", "zh-TW", "pt-PT", "en-US"] {
            let payload = json!({
                "license_id": "LIC-LOC-1",
                "server_serial": "YQSRV-0001-0002",
                "school_name": "Test School",
                "locale": loc,
            });
            let sig = B64.encode(sk.sign(canonical_json(&payload).as_bytes()).to_bytes());
            let raw = json!({ "format": "yq-license-v2", "payload": payload, "signature": sig });
            let ok = verify_signed_license_file(&raw, "YQSRV-0001-0002", std::slice::from_ref(&pem), None).unwrap();
            let eval = evaluate_license_status(Some(&ok["payload"]), Utc::now());
            assert_eq!(eval.locale, loc);
        }
        let bad_payload = json!({
            "license_id": "LIC-LOC-BAD",
            "server_serial": "YQSRV-0001-0002",
            "school_name": "Test School",
            "locale": "fr-FR",
        });
        let bad_sig = B64.encode(sk.sign(canonical_json(&bad_payload).as_bytes()).to_bytes());
        let bad_raw = json!({ "format": "yq-license-v2", "payload": bad_payload, "signature": bad_sig });
        assert!(verify_signed_license_file(&bad_raw, "YQSRV-0001-0002", &[pem], None).is_err());
    }

    #[test]
    fn hq_public_key_delegation_verification() {
        let root_sk = SigningKey::from_bytes(&[21u8; 32]);
        let root_pem = root_sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        let hq_sk = SigningKey::from_bytes(&[22u8; 32]);
        let hq_pem = hq_sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        let raw_sig = B64.encode(root_sk.sign(hq_pem.trim().as_bytes()).to_bytes());
        assert!(verify_hq_public_key_delegation(&hq_pem, &raw_sig, &root_pem));
        let wrapped = json!({ "hq_public_key_pem": hq_pem.trim() });
        let wrapped_sig = B64.encode(root_sk.sign(canonical_json(&wrapped).as_bytes()).to_bytes());
        assert!(verify_hq_public_key_delegation(&hq_pem, &wrapped_sig, &root_pem));
        let rogue_sig = B64.encode(hq_sk.sign(hq_pem.trim().as_bytes()).to_bytes());
        assert!(!verify_hq_public_key_delegation(&hq_pem, &rogue_sig, &root_pem));
    }

    #[test]
    fn pbkdf2_sha256_verify_and_signed_teacher_roster() {
        // RFC 7914 / standard PBKDF2-HMAC-SHA256 vector ("password", "salt", iter=2)
        let salt = b"salt";
        let dk = pbkdf2_hmac_sha256(b"password", salt, 2, 32);
        let stored = format!("pbkdf2$2${}${}", B64.encode(salt), B64.encode(&dk));
        assert!(verify_password("password", &stored));
        assert!(!verify_password("wrong", &stored));
        assert!(!verify_password("password", "pbkdf2$0$c2FsdA==$AAAA"));

        let sk = SigningKey::from_bytes(&[9u8; 32]);
        let pem = sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        let payload = json!({
            "org_id": "org_1",
            "server_serial": "YQSRV-6460-2450",
            "synced_at": "2026-12-22T00:00:00Z",
            "teachers": [{ "uid": "t_1", "username": "teacher", "display_name": "陈老师", "password_hash": stored, "active": true }]
        });
        let sig = B64.encode(sk.sign(canonical_json(&payload).as_bytes()).to_bytes());
        let roster = json!({ "format": "yq-teacher-roster-v1", "payload": payload, "signature": sig });
        assert!(verify_signed_teacher_roster(&roster, "YQSRV-6460-2450", std::slice::from_ref(&pem)).is_ok());
        assert!(verify_signed_teacher_roster(&roster, "YQSRV-OTHER-0001", &[pem]).is_err());
    }
}
