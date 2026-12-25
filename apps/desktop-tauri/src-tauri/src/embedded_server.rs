use crate::net_utils::get_preferred_lan_ip;
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use yq_server::cloud_control::DEFAULT_OFFICIAL_HQ_API_URL;
use yq_server::{start_server, EmbeddedAssetFn, RunningServer, ServerOptions};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    pub mode: String,
    pub bundled_server_available: bool,
    pub running: bool,
    pub managed_by_us: bool,
    pub port: u16,
    pub local_url: String,
    pub lan_url: String,
    pub data_dir: String,
    pub first_run_otp: Option<String>,
    pub last_error: Option<String>,
}

pub struct EmbeddedServerManager {
    is_host: bool,
    data_dir: PathBuf,
    static_client_dir: Option<PathBuf>,
    embedded_asset_resolver: Option<EmbeddedAssetFn>,
    port: u16,
    demo_mode: bool,
    inner: Mutex<InnerState>,
}

struct InnerState {
    running: Option<RunningServer>,
    last_error: Option<String>,
}

pub fn extract_first_run_otp(data_dir: &Path) -> Option<String> {
    static OTP_RE: OnceLock<Regex> = OnceLock::new();
    let text = fs::read_to_string(data_dir.join("FIRST_RUN_SETUP_PASSWORD.txt")).ok()?;
    let re = OTP_RE.get_or_init(|| Regex::new(r"(?i)一次性初始密码[：:]\s*([A-Z0-9-]+)").unwrap());
    re.captures(&text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
}

async fn check_server_health(base_url: &str, timeout_ms: u64) -> bool {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    let Ok(resp) = client.get(format!("{base_url}/api/v1/discovery")).send().await else {
        return false;
    };
    if !resp.status().is_success() {
        return false;
    }
    resp.json::<serde_json::Value>()
        .await
        .is_ok_and(|v| v.get("service").and_then(|s| s.as_str()) == Some("yq-arena-os-edu"))
}

impl EmbeddedServerManager {
    pub fn new(
        user_data_dir: PathBuf,
        is_host: bool,
        cli_data_dir: &str,
        demo_flag: bool,
        port: u16,
        embedded_asset_resolver: Option<EmbeddedAssetFn>,
    ) -> Self {
        let data_dir = if !is_host {
            user_data_dir.clone()
        } else if !cli_data_dir.is_empty() {
            PathBuf::from(cli_data_dir)
        } else if let Ok(env_dd) = std::env::var("YQ_DATA_DIR") {
            if !env_dd.trim().is_empty() {
                PathBuf::from(env_dd)
            } else {
                user_data_dir.join("server-data")
            }
        } else {
            user_data_dir.join("server-data")
        };

        // P0-3: Disable --demo and YQ_MODE=demo in release builds so packaged installers cannot
        // bypass commercial license verification or vendor root key pinning.
        let demo_mode =
            cfg!(debug_assertions) && (demo_flag || std::env::var("YQ_MODE").as_deref() == Ok("demo"));

        // Packaged release builds must never pick up untrusted relative CWD client-dist folders;
        // only allow exe-adjacent client-dist in release (with Tauri embedded assets as primary).
        let mut static_candidates = vec![std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("client-dist")))];
        if cfg!(debug_assertions) {
            static_candidates.push(Some(PathBuf::from("apps/client/dist")));
            static_candidates.push(Some(PathBuf::from("../../client/dist")));
        }
        let static_client_dir = static_candidates
            .into_iter()
            .flatten()
            .find(|p| p.join("index.html").exists());

        Self {
            is_host,
            data_dir,
            static_client_dir,
            embedded_asset_resolver,
            port,
            demo_mode,
            inner: Mutex::new(InnerState {
                running: None,
                last_error: None,
            }),
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn is_host(&self) -> bool {
        self.is_host
    }

    pub fn stop(&self) {
        let srv = self.inner.lock().unwrap().running.take();
        if let Some(s) = srv {
            s.shutdown();
        }
    }

    pub async fn start_if_host(&self) -> HostStatus {
        if !self.is_host {
            return self.get_status().await;
        }
        let local_url = format!("http://127.0.0.1:{}", self.port);
        // Reuse already running server (e.g. dev mode bun run dev on 8780)
        if check_server_health(&local_url, 700).await {
            return self.get_status().await;
        }
        if self.inner.lock().unwrap().running.is_some() {
            return self.get_status().await;
        }

        let _ = fs::create_dir_all(&self.data_dir);
        let res = start_server(ServerOptions {
            host: "0.0.0.0".to_string(),
            port: self.port,
            udp_port: 41234,
            enable_udp_discovery: true,
            enable_cloud_timer: true,
            data_dir: self.data_dir.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: !self.demo_mode,
            vendor_public_key_pem: None,
            server_serial: None,
            default_hq_api_url: Some(DEFAULT_OFFICIAL_HQ_API_URL.to_string()),
            static_client_dir: self.static_client_dir.clone(),
            embedded_asset_resolver: self.embedded_asset_resolver.clone(),
        })
        .await;

        {
            let mut g = self.inner.lock().unwrap();
            match res {
                Ok(srv) => {
                    g.running = Some(srv);
                    g.last_error = None;
                }
                Err(e) => {
                    g.last_error = Some(e);
                }
            }
        }
        self.get_status().await
    }

    pub async fn get_status(&self) -> HostStatus {
        let local_url = format!("http://127.0.0.1:{}", self.port);
        let (managed, last_error) = {
            let g = self.inner.lock().unwrap();
            (g.running.is_some(), g.last_error.clone())
        };
        let running = if self.is_host {
            managed || check_server_health(&local_url, 500).await
        } else {
            false
        };
        let lan_ip = get_preferred_lan_ip();
        HostStatus {
            mode: if self.is_host { "host" } else { "client" }.to_string(),
            bundled_server_available: self.is_host,
            running,
            managed_by_us: managed,
            port: self.port,
            local_url,
            lan_url: format!("http://{lan_ip}:{}", self.port),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            first_run_otp: if self.is_host {
                extract_first_run_otp(&self.data_dir)
            } else {
                None
            },
            last_error,
        }
    }

}
