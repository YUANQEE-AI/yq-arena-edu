use regex::Regex;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::OnceLock;

pub const AUTO_LAUNCH_REG_NAME: &str = "YQArenaOSEdu";
pub const AUTO_LAUNCH_FLAG: &str = "--autostart";

fn virtual_iface_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)clash|flclash|mihomo|meta|wintun|tun\b|tap\b|vethernet|wsl|docker|vmware|virtualbox|vbox|tailscale|zerotier|wireguard|wg\d|utun|loopback|hamachi|npcap|hyper-v",
        )
        .unwrap()
    })
}

pub fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 10 || (o[0] == 192 && o[1] == 168) || (o[0] == 172 && (16..=31).contains(&o[1]))
}

pub fn normalize_http_url(raw: &str) -> String {
    let clean = raw.trim().trim_end_matches('/');
    if clean.is_empty() {
        return String::new();
    }
    if clean.starts_with("http://") || clean.starts_with("https://") {
        clean.to_string()
    } else {
        format!("http://{clean}")
    }
}

pub fn select_primary_mac_address() -> Option<String> {
    let re = virtual_iface_regex();
    let adapters = ipconfig::get_adapters().ok()?;
    let mut candidates: Vec<(String, i32)> = Vec::new();
    for adapter in adapters {
        let name = format!("{} {}", adapter.friendly_name(), adapter.description());
        let is_virtual = re.is_match(&name);
        let Some(mac_bytes) = adapter.physical_address() else {
            continue;
        };
        if mac_bytes.len() != 6 || mac_bytes.iter().all(|&b| b == 0) {
            continue;
        }
        let mac = mac_bytes
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join(":");
        let mut score = if !is_virtual { 100 } else { 0 };
        if adapter.ip_addresses().iter().any(|ip| match ip {
            IpAddr::V4(v4) => is_private_lan_ipv4(*v4),
            _ => false,
        }) {
            score += 50;
        }
        candidates.push((mac, score));
    }
    candidates.sort_by_key(|a| std::cmp::Reverse(a.1));
    candidates.first().map(|(m, _)| m.clone())
}

pub fn get_discovery_targets() -> Vec<String> {
    let re = virtual_iface_regex();
    let mut targets = vec!["127.0.0.1".to_string()];
    if let Ok(adapters) = ipconfig::get_adapters() {
        for adapter in adapters {
            let name = format!("{} {}", adapter.friendly_name(), adapter.description());
            if re.is_match(&name) {
                continue;
            }
            for prefix in adapter.prefixes() {
                if let (IpAddr::V4(v4), prefix_len) = (prefix.0, prefix.1) {
                    if !is_private_lan_ipv4(v4) || prefix_len == 0 || prefix_len > 31 {
                        continue;
                    }
                    let ip_u32 = u32::from(v4);
                    let mask_u32 = (!0u32) << (32 - prefix_len);
                    let bcast = Ipv4Addr::from(ip_u32 | !mask_u32);
                    if bcast != v4 {
                        let s = bcast.to_string();
                        if !targets.contains(&s) {
                            targets.push(s);
                        }
                    }
                }
            }
        }
    }
    let global = "255.255.255.255".to_string();
    if !targets.contains(&global) {
        targets.push(global);
    }
    targets
}

pub fn is_launched_at_login(args: &[String]) -> bool {
    args.iter().any(|a| a == AUTO_LAUNCH_FLAG)
}

pub fn get_cli_arg_value(args: &[String], prefix: &str) -> String {
    args.iter()
        .find_map(|a| a.strip_prefix(prefix).map(|s| s.to_string()))
        .unwrap_or_default()
}

pub fn get_preferred_lan_ip() -> String {
    yq_server::discovery::get_lan_ip_addresses()
        .into_iter()
        .next()
        .unwrap_or_else(|| "127.0.0.1".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_url_cases() {
        assert_eq!(normalize_http_url(""), "");
        assert_eq!(normalize_http_url("192.168.1.5:8780/"), "http://192.168.1.5:8780");
        assert_eq!(normalize_http_url("https://edu.example.com///"), "https://edu.example.com");
    }

    #[test]
    fn launched_at_login_flag() {
        assert!(is_launched_at_login(&["app.exe".into(), "--autostart".into()]));
        assert!(!is_launched_at_login(&["app.exe".into()]));
    }
}
