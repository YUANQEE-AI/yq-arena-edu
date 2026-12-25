use std::path::PathBuf;
use yq_server::{start_server, ServerOptions};

#[tokio::main]
async fn main() {
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8780);
    let udp_port: u16 = std::env::var("YQ_UDP_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(41234);
    let enable_udp = std::env::var("YQ_DISABLE_UDP").map(|v| v != "1").unwrap_or(true);
    let enable_cloud = std::env::var("YQ_DISABLE_CLOUD_TIMER")
        .map(|v| v != "1")
        .unwrap_or(true);
    let mode = std::env::var("YQ_MODE").unwrap_or_else(|_| "production".to_string());
    // P0-3: Release standalone binaries always run in production_mode.
    let production_mode = if cfg!(debug_assertions) {
        mode != "demo"
    } else {
        true
    };
    let fresh_install = std::env::var("YQ_FRESH").map(|v| v == "1").unwrap_or(false);
    let data_dir = PathBuf::from(
        std::env::var("YQ_DATA_DIR").unwrap_or_else(|_| "./data/server-rust".to_string()),
    );
    let backup_dir = std::env::var("YQ_BACKUP_DIR").ok().map(PathBuf::from);
    let server_serial = if production_mode {
        None
    } else {
        std::env::var("YQ_SERVER_SERIAL")
            .ok()
            .filter(|s| !s.trim().is_empty())
    };
    let static_client_dir = std::env::var("YQ_STATIC_CLIENT_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);

    let srv = match start_server(ServerOptions {
        host: host.clone(),
        port,
        udp_port,
        enable_udp_discovery: enable_udp,
        enable_cloud_timer: enable_cloud,
        data_dir,
        backup_dir,
        fresh_install,
        production_mode,
        vendor_public_key_pem: None,
        server_serial,
        default_hq_api_url: None,
        static_client_dir,
        embedded_asset_resolver: None,
    })
    .await
    {
        Ok(s) => s,
        Err(e) => {
            eprintln!("yq-server failed to start: {e}");
            std::process::exit(1);
        }
    };

    println!(
        "YQ_SERVER_LISTENING=http://{}:{} mode={} serial={}",
        host,
        srv.local_addr.port(),
        if production_mode { "production" } else { "demo" },
        srv.db.get_config().server_serial
    );

    let _ = tokio::signal::ctrl_c().await;
    srv.shutdown();
}
