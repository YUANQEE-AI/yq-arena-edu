use regex::Regex;
use serde_json::json;
use socket2::{Domain, Protocol, Socket, Type};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, OnceLock};
use tokio::net::UdpSocket;
use tokio::sync::oneshot;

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

pub fn is_link_local_or_benchmark_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    (o[0] == 169 && o[1] == 254) || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
}

pub fn get_lan_ip_addresses() -> Vec<String> {
    let re = virtual_iface_regex();
    let mut candidates: Vec<(String, i32)> = Vec::new();
    if let Ok(adapters) = ipconfig::get_adapters() {
        for adapter in adapters {
            let name = format!("{} {}", adapter.friendly_name(), adapter.description());
            let is_virtual = re.is_match(&name);
            let has_mac = adapter
                .physical_address()
                .is_some_and(|b| b.len() == 6 && b.iter().any(|&x| x != 0));
            for ip in adapter.ip_addresses() {
                if let IpAddr::V4(v4) = ip {
                    if v4.is_loopback() || v4.is_unspecified() {
                        continue;
                    }
                    let mut score = 0;
                    if is_private_lan_ipv4(*v4) {
                        score += 100;
                    }
                    if !is_link_local_or_benchmark_ipv4(*v4) {
                        score += 40;
                    }
                    if !is_virtual {
                        score += 50;
                    }
                    if has_mac {
                        score += 20;
                    }
                    candidates.push((v4.to_string(), score));
                }
            }
        }
    }
    candidates.sort_by_key(|a| std::cmp::Reverse(a.1));
    let mut out = Vec::new();
    for (ip, _) in candidates {
        if !out.contains(&ip) {
            out.push(ip);
        }
    }
    if out.is_empty() {
        out.push("127.0.0.1".to_string());
    }
    out
}

pub struct DiscoveryServerInfo {
    pub server_serial: String,
    pub school_name: String,
    pub venue_name: String,
    pub version: String,
    pub setup_completed: bool,
}

pub fn start_lan_discovery_responder(
    http_port: u16,
    udp_port: u16,
    get_info: Arc<dyn Fn() -> DiscoveryServerInfo + Send + Sync>,
) -> oneshot::Sender<()> {
    let (tx, mut rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let Ok(sock) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) else {
            return;
        };
        let _ = sock.set_reuse_address(true);
        let _ = sock.set_nonblocking(true);
        let addr = SocketAddr::from(([0, 0, 0, 0], udp_port));
        if sock.bind(&addr.into()).is_err() {
            return;
        }
        let Ok(udp) = UdpSocket::from_std(sock.into()) else {
            return;
        };
        let mut buf = [0u8; 2048];
        loop {
            tokio::select! {
                _ = &mut rx => break,
                res = udp.recv_from(&mut buf) => {
                    if let Ok((len, peer)) = res {
                        let text = String::from_utf8_lossy(&buf[..len]);
                        if text.trim() != "YQ_ARENA_DISCOVER" {
                            continue;
                        }
                        let info = get_info();
                        let ips = get_lan_ip_addresses();
                        let url = format!("http://{}:{http_port}", ips[0]);
                        let reply = json!({
                            "service": "yq-arena-os-edu",
                            "url": url,
                            "ips": ips,
                            "port": http_port,
                            "server_serial": info.server_serial,
                            "school_name": info.school_name,
                            "venue_name": info.venue_name,
                            "version": info.version,
                            "setup_completed": info.setup_completed,
                        });
                        let bytes = serde_json::to_vec(&reply).unwrap_or_default();
                        let _ = udp.send_to(&bytes, peer).await;
                    }
                }
            }
        }
    });
    tx
}
