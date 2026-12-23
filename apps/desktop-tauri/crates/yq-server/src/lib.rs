pub mod catalog;
pub mod cloud_control;
pub mod crypto;
pub mod db;
pub mod discovery;
pub mod exports;
pub mod machine_id;
pub mod routes;
pub mod state;

use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::Router;
use db::{ArenaDb, ArenaDbOptions};
use discovery::{start_lan_discovery_responder, DiscoveryServerInfo};
use serde_json::json;
use state::AppState;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{AllowHeaders, AllowOrigin, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};

pub type EmbeddedAssetFn = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

#[derive(Clone)]
pub struct ServerOptions {
    pub host: String,
    pub port: u16,
    pub udp_port: u16,
    pub enable_udp_discovery: bool,
    pub enable_cloud_timer: bool,
    pub data_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub fresh_install: bool,
    pub production_mode: bool,
    pub vendor_public_key_pem: Option<String>,
    pub server_serial: Option<String>,
    pub static_client_dir: Option<PathBuf>,
    pub embedded_asset_resolver: Option<EmbeddedAssetFn>,
}

pub struct RunningServer {
    pub local_addr: SocketAddr,
    pub db: Arc<ArenaDb>,
    http_shutdown: Option<oneshot::Sender<()>>,
    udp_shutdown: Option<oneshot::Sender<()>>,
    cloud_shutdown: Option<oneshot::Sender<()>>,
}

impl RunningServer {
    pub fn shutdown(mut self) {
        if let Some(tx) = self.http_shutdown.take() {
            let _ = tx.send(());
        }
        if let Some(tx) = self.udp_shutdown.take() {
            let _ = tx.send(());
        }
        if let Some(tx) = self.cloud_shutdown.take() {
            let _ = tx.send(());
        }
    }
}

pub fn build_router(
    state: AppState,
    static_client_dir: Option<PathBuf>,
    embedded_asset_resolver: Option<EmbeddedAssetFn>,
) -> Router {
    let app_version_hdr = HeaderValue::from_str(&state.db.get_config().server_version).ok();
    let app_ver_mw = move |req: Request<axum::body::Body>, next: Next| {
        let ver_hdr = app_version_hdr.clone();
        async move {
            let mut resp: Response = next.run(req).await;
            if let Some(hv) = ver_hdr {
                resp.headers_mut().insert("x-app-version", hv);
            }
            resp
        }
    };

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::mirror_request())
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(AllowHeaders::mirror_request());

    let mut router = routes::register_all_routes(Router::new())
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(CompressionLayer::new())
        .layer(cors)
        .layer(middleware::from_fn(app_ver_mw))
        .with_state(state);

    let has_static_dir = static_client_dir
        .as_ref()
        .is_some_and(|dir| dir.join("index.html").exists());
    if has_static_dir {
        let dir = static_client_dir.unwrap();
        let index = dir.join("index.html");
        let serve = ServeDir::new(&dir)
            .precompressed_gzip()
            .fallback(ServeFile::new(index));
        router = router.fallback_service(serve);
    } else if let Some(resolver) = embedded_asset_resolver {
        router = router.fallback(move |req: Request<axum::body::Body>| {
            let resolver = resolver.clone();
            async move {
                let raw_path = req.uri().path();
                if raw_path == "/api" || raw_path.starts_with("/api/") {
                    return api_not_found().await.into_response();
                }
                let trimmed = raw_path.trim_start_matches('/');
                let rel_path = if trimmed.is_empty() { "index.html" } else { trimmed };
                let (resolved_path, hit) = match resolver(rel_path) {
                    Some(v) => (rel_path, Some(v)),
                    None => {
                        let last_seg = rel_path.rsplit('/').next().unwrap_or(rel_path);
                        if !last_seg.contains('.') {
                            ("index.html", resolver("index.html"))
                        } else {
                            (rel_path, None)
                        }
                    }
                };
                if let Some((bytes, mime)) = hit {
                    let cache_ctrl = if resolved_path == "index.html" {
                        "no-cache, no-store, must-revalidate"
                    } else if resolved_path.starts_with("assets/") {
                        "public, max-age=31536000, immutable"
                    } else {
                        "public, max-age=3600"
                    };
                    (
                        StatusCode::OK,
                        [
                            (axum::http::header::CONTENT_TYPE, mime),
                            (axum::http::header::CACHE_CONTROL, cache_ctrl.to_string()),
                        ],
                        bytes,
                    )
                        .into_response()
                } else {
                    StatusCode::NOT_FOUND.into_response()
                }
            }
        });
    } else {
        router = router.fallback(api_not_found);
    }

    router
}

async fn api_not_found() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        axum::Json(json!({ "ok": false, "message": "接口不存在" })),
    )
}

pub async fn start_server(opts: ServerOptions) -> Result<RunningServer, String> {
    let db = Arc::new(ArenaDb::open(ArenaDbOptions {
        data_dir: opts.data_dir,
        backup_dir: opts.backup_dir,
        fresh_install: opts.fresh_install,
        production_mode: opts.production_mode,
        vendor_public_key_pem: opts.vendor_public_key_pem,
        server_serial: opts.server_serial,
    })?);
    let state = AppState::new(db.clone());
    let router = build_router(
        state.clone(),
        opts.static_client_dir,
        opts.embedded_asset_resolver,
    );

    let bind_addr = format!("{}:{}", opts.host, opts.port);
    let listener = TcpListener::bind(&bind_addr)
        .await
        .map_err(|e| format!("bind {bind_addr} failed: {e}"))?;
    let local_addr = listener.local_addr().map_err(|e| e.to_string())?;

    let (http_tx, http_rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = http_rx.await;
        })
        .await;
    });

    let udp_shutdown = if opts.enable_udp_discovery {
        let db_udp = db.clone();
        Some(start_lan_discovery_responder(
            local_addr.port(),
            opts.udp_port,
            Arc::new(move || {
                let c = db_udp.get_config();
                DiscoveryServerInfo {
                    server_serial: c.server_serial,
                    school_name: c.school_name,
                    venue_name: c.venue_name,
                    version: c.server_version,
                    setup_completed: c.setup_completed,
                }
            }),
        ))
    } else {
        None
    };

    let cloud_shutdown = if opts.enable_cloud_timer {
        let cc = state.cloud_control.clone();
        let (tx, mut rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            if cc.is_configured() {
                let _ = cc.sync_with_hq(true, None, None).await;
            }
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(20));
            interval.tick().await;
            loop {
                tokio::select! {
                    _ = &mut rx => break,
                    _ = interval.tick() => {
                        if cc.is_configured() {
                            let _ = cc.sync_with_hq(true, None, None).await;
                        }
                    }
                }
            }
        });
        Some(tx)
    } else {
        None
    };

    Ok(RunningServer {
        local_addr,
        db,
        http_shutdown: Some(http_tx),
        udp_shutdown,
        cloud_shutdown,
    })
}
