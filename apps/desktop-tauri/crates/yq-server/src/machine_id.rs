use rand::RngCore;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

const SERIAL_SALT: &str = "yq-arena-os-edu-machine-serial-v1";

pub fn derive_server_serial(fingerprint: &str) -> String {
    let clean = fingerprint.trim().to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(format!("{SERIAL_SALT}:{clean}").as_bytes());
    let digest = hex::encode_upper(hasher.finalize());
    format!("YQSRV-{}-{}", &digest[0..4], &digest[4..8])
}

#[cfg(windows)]
fn read_windows_machine_guid() -> Option<String> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let key = hklm
        .open_subkey(r"SOFTWARE\Microsoft\Cryptography")
        .ok()?;
    let val: String = key.get_value("MachineGuid").ok()?;
    let trimmed = val.trim();
    if trimmed.len() >= 16 {
        Some(trimmed.to_string())
    } else {
        None
    }
}

#[cfg(not(windows))]
fn read_windows_machine_guid() -> Option<String> {
    None
}

#[cfg(not(windows))]
fn read_unix_machine_id() -> Option<String> {
    for p in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(s) = fs::read_to_string(p) {
            let trimmed = s.trim();
            if trimmed.len() >= 16 {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub fn is_running_in_container() -> bool {
    Path::new("/.dockerenv").exists()
        || Path::new("/run/.containerenv").exists()
        || std::env::var("KUBERNETES_SERVICE_HOST")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
}

fn read_existing_persisted_seed(data_dir: &Path) -> Option<String> {
    let seed_file = data_dir.join(".machine_seed");
    let existing = fs::read_to_string(&seed_file).ok()?;
    let trimmed = existing.trim();
    if trimmed.len() >= 16 {
        Some(format!("seed:{trimmed}"))
    } else {
        None
    }
}

fn read_or_create_persisted_seed(data_dir: &Path) -> String {
    if let Some(existing) = read_existing_persisted_seed(data_dir) {
        return existing;
    }
    let seed_file = data_dir.join(".machine_seed");
    let _ = fs::create_dir_all(data_dir);
    let mut rnd = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut rnd);
    let generated = hex::encode(rnd);
    let _ = fs::write(&seed_file, &generated);
    format!("seed:{generated}")
}

fn fallback_hardware_fingerprint(data_dir: &Path, in_container: bool) -> String {
    // Prefer an existing persisted .machine_seed to prevent drift across container rebuilds
    if let Some(existing) = read_existing_persisted_seed(data_dir) {
        return existing;
    }
    if in_container {
        return read_or_create_persisted_seed(data_dir);
    }
    if let Ok(adapters) = ipconfig::get_adapters() {
        let mut macs: Vec<String> = adapters
            .into_iter()
            .filter_map(|a| {
                let bytes = a.physical_address()?;
                if bytes.len() == 6 && bytes.iter().any(|&b| b != 0) {
                    Some(
                        bytes
                            .iter()
                            .map(|b| format!("{b:02X}"))
                            .collect::<Vec<_>>()
                            .join(":"),
                    )
                } else {
                    None
                }
            })
            .collect();
        if !macs.is_empty() {
            macs.sort();
            let host = std::env::var("COMPUTERNAME")
                .or_else(|_| std::env::var("HOSTNAME"))
                .unwrap_or_else(|_| "host".to_string());
            return format!("mac:{}:{host}", macs[0]);
        }
    }

    read_or_create_persisted_seed(data_dir)
}

pub fn get_machine_server_serial_with_container(
    data_dir: &Path,
    production_mode: bool,
    in_container: bool,
) -> String {
    if !production_mode {
        if let Ok(ov) = std::env::var("YQ_SERVER_SERIAL") {
            let trimmed = ov.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }

    if in_container {
        return derive_server_serial(&fallback_hardware_fingerprint(data_dir, true));
    }

    // P1-4: On bare-metal machines, always bind to OS hardware identity first so copying a
    // user-writable `.machine_seed` file across physical PCs cannot clone a single license.
    #[cfg(windows)]
    {
        if let Some(guid) = read_windows_machine_guid() {
            return derive_server_serial(&format!("win32:{guid}"));
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(id) = read_unix_machine_id() {
            return derive_server_serial(&format!("linux:{id}"));
        }
    }

    derive_server_serial(&fallback_hardware_fingerprint(data_dir, false))
}

pub fn get_machine_server_serial(data_dir: &Path, production_mode: bool) -> String {
    get_machine_server_serial_with_container(data_dir, production_mode, is_running_in_container())
}

pub fn generate_one_time_setup_password() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
    let raw: String = bytes
        .iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
        .collect();
    format!("YQ-{}-{}", &raw[0..4], &raw[4..8])
}
