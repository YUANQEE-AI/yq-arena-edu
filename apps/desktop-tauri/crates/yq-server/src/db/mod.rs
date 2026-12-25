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
use std::sync::{Arc, Mutex, RwLock};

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
    pub default_hq_api_url: Option<String>,
}

pub struct ArenaDb {
    pub conn: Mutex<Connection>,
    pub restore_lock: Mutex<()>,
    pub cached_server_version: Arc<RwLock<String>>,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub backup_dir: PathBuf,
    pub sample_dir: PathBuf,
    pub public_key_path: PathBuf,
    pub first_run_password_file: PathBuf,
    pub meter_guard_path: PathBuf,
    pub production_mode: bool,
    pub public_key_pem: String,
    pub default_hq_api_url: Option<String>,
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
        // P0-RUST-1: Production builds MUST strictly pin the compiled-in embedded vendor root
        // public key and NEVER load overrides from YQ_VENDOR_PUBLIC_KEY_PATH or writable data_dir.
        let public_key_pem = if opts.production_mode {
            embedded.clone()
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
            restore_lock: Mutex::new(()),
            cached_server_version: Arc::new(RwLock::new(catalog().app_version.clone())),
            data_dir,
            db_path,
            backup_dir,
            sample_dir,
            public_key_path,
            first_run_password_file,
            meter_guard_path,
            production_mode: opts.production_mode,
            public_key_pem,
            default_hq_api_url: opts.default_hq_api_url,
        };

        let cfg_count: i64 = {
            let c = db.conn.lock().unwrap();
            c.query_row("SELECT COUNT(*) FROM server_config", [], |r| r.get(0))
                .unwrap_or(0)
        };

        if is_new || cfg_count == 0 {
            let serial = if db.production_mode {
                get_machine_server_serial(&db.data_dir, true)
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

        db.refresh_server_version();

        // P2-11: Run startup monotonic clock & guard-file check for subscription / demo / metered licenses
        let startup_eval = db.evaluate_current_license();
        if startup_eval.meter_enabled
            || matches!(startup_eval.license_type.as_str(), "subscription" | "demo")
            || db.meter_guard_path.exists()
        {
            let _ = db.check_and_touch_monotonic_clock(chrono::Utc::now());
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::pkcs8::EncodePublicKey;
    use ed25519_dalek::SigningKey;

    #[test]
    fn production_mode_pins_embedded_vendor_root_key_ignoring_disk_and_options() {
        let tmp = std::env::temp_dir().join(format!("yq-prod-key-pin-{}", rand::random::<u64>()));
        fs::create_dir_all(&tmp).unwrap();
        let rogue_sk = SigningKey::from_bytes(&[77u8; 32]);
        let rogue_pem = rogue_sk
            .verifying_key()
            .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
            .unwrap();
        fs::write(tmp.join("yq_vendor_public.pem"), &rogue_pem).unwrap();

        let db = ArenaDb::open(ArenaDbOptions {
            data_dir: tmp.clone(),
            backup_dir: None,
            fresh_install: true,
            production_mode: true,
            vendor_public_key_pem: Some(rogue_pem.clone()),
            server_serial: Some("SPOOF-SERIAL".to_string()),
            default_hq_api_url: None,
        })
        .unwrap();

        assert_eq!(db.public_key_pem, catalog().embedded_vendor_public_key_pem);
        assert_ne!(db.public_key_pem, rogue_pem);
        assert_ne!(db.get_config().server_serial, "SPOOF-SERIAL");

        drop(db);
        let _ = fs::remove_dir_all(&tmp);
    }
}
