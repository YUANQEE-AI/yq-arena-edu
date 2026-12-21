use crate::net_utils::get_preferred_lan_ip;
use regex::Regex;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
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
    user_data_dir: PathBuf,
    config_file: PathBuf,
    data_dir: PathBuf,
    static_client_dir: Option<PathBuf>,
    embedded_asset_resolver: Option<EmbeddedAssetFn>,
    port: u16,
    demo_mode: bool,
    inner: Mutex<InnerState>,
}

struct InnerState {
    mode: String,
    running: Option<RunningServer>,
    last_error: Option<String>,
}

fn read_mode_from_json(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    match val.get("mode").and_then(|v| v.as_str()) {
        Some("client") => Some("client".to_string()),
        Some("host") => Some("host".to_string()),
        _ => None,
    }
}

pub fn extract_first_run_otp(data_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(data_dir.join("FIRST_RUN_SETUP_PASSWORD.txt")).ok()?;
    let re = Regex::new(r"(?i)一次性初始密码[：:]\s*([A-Z0-9-]+)").ok()?;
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
        cli_mode: &str,
        cli_data_dir: &str,
        demo_flag: bool,
        port: u16,
        embedded_asset_resolver: Option<EmbeddedAssetFn>,
    ) -> Self {
        let config_file = user_data_dir.join("desktop-config.json");
        let data_dir = if !cli_data_dir.is_empty() {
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

        let installer_mode = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("deployment-mode.json")))
            .and_then(|p| read_mode_from_json(&p));

        let env_mode = std::env::var("YQ_DESKTOP_MODE").ok();
        let saved_mode = read_mode_from_json(&config_file);

        let mode = if cli_mode == "client" || cli_mode == "host" {
            cli_mode.to_string()
        } else if matches!(env_mode.as_deref(), Some("client") | Some("host")) {
            env_mode.unwrap()
        } else if let Some(m) = saved_mode {
            m
        } else if let Some(m) = installer_mode {
            m
        } else {
            "host".to_string()
        };

        let demo_mode = demo_flag || std::env::var("YQ_MODE").as_deref() == Ok("demo");

        let static_client_dir = [
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("client-dist"))),
            Some(PathBuf::from("apps/client/dist")),
            Some(PathBuf::from("../../client/dist")),
        ]
        .into_iter()
        .flatten()
        .find(|p| p.join("index.html").exists());

        Self {
            user_data_dir,
            config_file,
            data_dir,
            static_client_dir,
            embedded_asset_resolver,
            port,
            demo_mode,
            inner: Mutex::new(InnerState {
                mode,
                running: None,
                last_error: None,
            }),
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn get_mode(&self) -> String {
        self.inner.lock().unwrap().mode.clone()
    }

    pub fn stop(&self) {
        let srv = self.inner.lock().unwrap().running.take();
        if let Some(s) = srv {
            s.shutdown();
        }
    }

    pub async fn start_if_host(&self) -> HostStatus {
        let mode = self.get_mode();
        if mode != "host" {
            return self.get_status().await;
        }
        let local_url = format!("http://127.0.0.1:{}", self.port);
        // Reuse already running server (e.g. dev mode pnpm dev on 8780)
        if check_server_health(&local_url, 700).await {
            return self.get_status().await;
        }
        if self.inner.lock().unwrap().running.is_some() {
            return self.get_status().await;
        }

        // Default official HQ API URL (overridable in UI via SQLite server_config)
        if std::env::var("YQ_HQ_API_URL").unwrap_or_default().trim().is_empty() {
            std::env::set_var("YQ_HQ_API_URL", "https://edu.arena.yuanqee.cn/master/api/v1");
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
        let (mode, managed, last_error) = {
            let g = self.inner.lock().unwrap();
            (g.mode.clone(), g.running.is_some(), g.last_error.clone())
        };
        let running = if mode == "host" {
            managed || check_server_health(&local_url, 500).await
        } else {
            false
        };
        let lan_ip = get_preferred_lan_ip();
        HostStatus {
            mode: mode.clone(),
            bundled_server_available: true,
            running,
            managed_by_us: managed,
            port: self.port,
            local_url,
            lan_url: format!("http://{lan_ip}:{}", self.port),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            first_run_otp: if mode == "host" {
                extract_first_run_otp(&self.data_dir)
            } else {
                None
            },
            last_error,
        }
    }

    pub async fn set_deployment_mode(&self, next_mode: &str) -> HostStatus {
        let normalized = if next_mode == "client" { "client" } else { "host" };
        {
            let mut g = self.inner.lock().unwrap();
            g.mode = normalized.to_string();
        }
        let _ = fs::create_dir_all(&self.user_data_dir);
        let mut prev = fs::read_to_string(&self.config_file)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .unwrap_or_else(|| json!({}));
        if let Some(m) = prev.as_object_mut() {
            m.insert("mode".to_string(), json!(normalized));
        }
        let _ = fs::write(&self.config_file, serde_json::to_string_pretty(&prev).unwrap_or_default());

        if normalized == "client" {
            self.stop();
            self.get_status().await
        } else {
            self.start_if_host().await
        }
    }
}
