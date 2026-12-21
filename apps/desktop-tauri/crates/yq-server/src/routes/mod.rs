pub mod admin;
pub mod auth;
pub mod classes_plans;
pub mod curriculum_resources;
pub mod discovery_seats;
pub mod records_exports;
pub mod sessions_showcase;
pub mod student;
pub mod ws;

use crate::state::AppState;
use axum::Router;

pub fn register_all_routes(router: Router<AppState>) -> Router<AppState> {
    router
        .merge(ws::routes())
        .merge(discovery_seats::routes())
        .merge(auth::routes())
        .merge(student::routes())
        .merge(curriculum_resources::routes())
        .merge(classes_plans::routes())
        .merge(sessions_showcase::routes())
        .merge(records_exports::routes())
        .merge(admin::routes())
}
