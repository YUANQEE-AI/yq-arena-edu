mod license_cloud;
mod ops;
mod teachers_seats;

use crate::state::AppState;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Multipart, Request};
use axum::http::{header, HeaderMap};
use axum::routing::{delete, get, patch, post};
use axum::Router;
use serde::Deserialize;
use serde_json::Value;
use std::time::Instant;

pub(super) static START_TIME: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

pub fn init_start_time() {
    let _ = START_TIME.get_or_init(Instant::now);
}

pub fn routes() -> Router<AppState> {
    init_start_time();
    Router::new()
        .route("/api/v1/admin/license/import", post(license_cloud::import_license))
        .route("/api/v1/admin/license/apply-online", post(license_cloud::apply_license_online))
        .route("/api/v1/admin/license/apply-status", get(license_cloud::get_license_apply_status))
        .route("/api/v1/admin/cloud-config", get(license_cloud::get_cloud_config).put(license_cloud::put_cloud_config))
        .route("/api/v1/admin/packs/import", post(license_cloud::import_pack))
        .route("/api/v1/admin/teachers", get(teachers_seats::list_teachers).post(teachers_seats::create_teacher))
        .route("/api/v1/admin/teachers/:uid", patch(teachers_seats::update_teacher))
        .route("/api/v1/admin/seats", get(teachers_seats::list_seats).put(teachers_seats::update_seats))
        .route("/api/v1/admin/lab-policy-kit", get(teachers_seats::download_lab_policy_kit))
        .route("/api/v1/admin/lab-claim-mode", post(teachers_seats::toggle_lab_claim_mode))
        .route("/api/v1/admin/seats/batch-ip", post(teachers_seats::batch_ip_seats))
        .route("/api/v1/admin/seats/export", get(teachers_seats::export_seats_csv))
        .route("/api/v1/admin/backups", get(ops::list_backups).post(ops::create_backup))
        .route("/api/v1/admin/backups/:filename/download", get(ops::download_backup))
        .route("/api/v1/admin/master-key/export", get(ops::export_master_key))
        .route("/api/v1/admin/backups/restore", post(ops::restore_backup))
        .route("/api/v1/admin/diagnostics", get(ops::export_diagnostics))
        .route("/api/v1/admin/remote-support", post(ops::toggle_remote_support))
        .route("/api/v1/admin/logs", get(ops::get_logs))
        .route("/api/v1/admin/metrics", get(ops::get_metrics))
        .route("/api/v1/admin/students/:student_no", delete(ops::delete_student))
        .route("/api/v1/admin/students/search", get(ops::search_students))
        .route(
            "/api/v1/telemetry",
            post(ops::post_telemetry).layer(DefaultBodyLimit::max(4096)),
        )
        .route("/api/v1/training/jobs", post(ops::training_jobs_stub))
}

#[derive(Deserialize)]
pub(super) struct AdminQ {
    pub(super) token: Option<String>,
    pub(super) server_url: Option<String>,
    pub(super) download: Option<String>,
    pub(super) q: Option<String>,
}

pub(super) async fn read_json_or_multipart(state: &AppState, headers: &HeaderMap, req: Request) -> Result<Value, &'static str> {
    let ctype = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    if ctype.starts_with("multipart/") {
        use axum::extract::FromRequest;
        let mut mp = Multipart::from_request(req, state).await.map_err(|_| "bad_mp")?;
        while let Ok(Some(f)) = mp.next_field().await {
            if let Ok(bytes) = f.bytes().await {
                if !bytes.is_empty() {
                    return serde_json::from_slice(&bytes).map_err(|_| "bad_json");
                }
            }
        }
        return Err("missing_file");
    }
    let bytes: Bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024).await.map_err(|_| "read_err")?;
    serde_json::from_slice(&bytes).map_err(|_| "bad_json")
}

