pub mod backup;
pub mod classroom;
pub mod config_license;
pub mod metering;
pub mod schema;
pub mod seed;

pub use classroom::SeatQuizUpsert;
pub use config_license::{
    CloudConfig, CommandAck, FocusState, GuardState, OnlineSeatInfo, PersistedCloudPolicy,
};

use crate::catalog::catalog;
use crate::crypto::{generate_master_key_hex, load_public_key_or_embedded};
use crate::machine_id::get_machine_server_serial;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const DEFAULT_SERVER_SERIAL: &str = "YQSRV-24A7-0091";
pub const DEFAULT_DEMO_SCHOOL: &str = "香洲区暨大未来小学";
const LEGACY_DEMO_SCHOOL: &str = "香洲实验小学";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfigRow {
    pub server_serial: String,
    pub school_name: String,
    pub venue_name: String,
    pub network_address: String,
    pub setup_completed: bool,
    pub server_version: String,
    pub runtime_version: String,
    pub client_version: String,
    pub curriculum_version_label: String,
    pub master_key_hex: String,
    pub token_secret_hex: String,
    pub remote_support_enabled: bool,
    pub remote_support_expires_at: Option<String>,
    pub remote_support_purpose: Option<String>,
    pub initial_admin_otp: Option<String>,
    pub last_backup_at: Option<String>,
    pub last_backup_status: Option<String>,
    pub lab_seat_claim_mode: bool,
    pub last_monotonic_ts: Option<String>,
    pub meter_security_locked: bool,
    pub meter_security_reason: Option<String>,
    pub default_locale: String,
}

#[derive(Debug, Clone)]
pub struct ArenaDbOptions {
    pub data_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub fresh_install: bool,
    pub production_mode: bool,
    pub vendor_public_key_pem: Option<String>,
    pub server_serial: Option<String>,
}

pub struct ArenaDb {
    pub conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub backup_dir: PathBuf,
    pub sample_dir: PathBuf,
    pub public_key_path: PathBuf,
    pub first_run_password_file: PathBuf,
    pub meter_guard_path: PathBuf,
    pub production_mode: bool,
    pub public_key_pem: String,
}

impl ArenaDb {
    pub fn open(opts: ArenaDbOptions) -> Result<Self, String> {
        let data_dir = opts.data_dir;
        let db_path = data_dir.join("arena_edu.sqlite");
        let backup_dir = opts.backup_dir.unwrap_or_else(|| data_dir.join("backups"));
        let sample_dir = data_dir.join("sample-packages");
        let public_key_path = data_dir.join("yq_vendor_public.pem");
        let first_run_password_file = data_dir.join("FIRST_RUN_SETUP_PASSWORD.txt");
        let meter_guard_path = data_dir.join(".meter_guard.json");

        fs::create_dir_all(&data_dir).map_err(|e| format!("create data_dir failed: {e}"))?;
        fs::create_dir_all(&backup_dir).map_err(|e| format!("create backup_dir failed: {e}"))?;

        let embedded = &catalog().embedded_vendor_public_key_pem;
        let public_key_pem = if opts.production_mode {
            opts.vendor_public_key_pem
                .unwrap_or_else(|| load_public_key_or_embedded(&public_key_path, embedded))
        } else {
            let _ = fs::create_dir_all(&sample_dir);
            opts.vendor_public_key_pem
                .unwrap_or_else(|| load_public_key_or_embedded(&public_key_path, embedded))
        };

        let is_new = !db_path.exists();
        let conn = Connection::open(&db_path).map_err(|e| format!("open sqlite failed: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA temp_store = MEMORY;
             PRAGMA cache_size = -16000;
             PRAGMA mmap_size = 67108864;",
        )
        .map_err(|e| format!("sqlite pragma failed: {e}"))?;

        schema::init_schema(&conn).map_err(|e| format!("init schema failed: {e}"))?;

        let db = Self {
            conn: Mutex::new(conn),
            data_dir,
            db_path,
            backup_dir,
            sample_dir,
            public_key_path,
            first_run_password_file,
            meter_guard_path,
            production_mode: opts.production_mode,
            public_key_pem,
        };

        let cfg_count: i64 = {
            let c = db.conn.lock().unwrap();
            c.query_row("SELECT COUNT(*) FROM server_config", [], |r| r.get(0))
                .unwrap_or(0)
        };

        if is_new || cfg_count == 0 {
            let serial = if db.production_mode {
                opts.server_serial
                    .unwrap_or_else(|| get_machine_server_serial(&db.data_dir))
            } else {
                opts.server_serial
                    .unwrap_or_else(|| DEFAULT_SERVER_SERIAL.to_string())
            };
            let fresh = if db.production_mode {
                true
            } else {
                opts.fresh_install
            };
            db.bootstrap(fresh, &serial)?;
        } else if !db.production_mode && db.get_config().school_name == LEGACY_DEMO_SCHOOL {
            let _ = db.switch_demo_school(DEFAULT_DEMO_SCHOOL, false);
        }

        // Ensure master_key / token_secret exist even for migrated DBs
        let _ = generate_master_key_hex();
        Ok(db)
    }

    pub fn clear_first_run_password_file(&self) {
        let _ = fs::remove_file(&self.first_run_password_file);
    }

    pub fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
        let guard = self.conn.lock().unwrap();
        f(&guard)
    }

    pub fn backup_dir(&self) -> &Path {
        &self.backup_dir
    }
}
