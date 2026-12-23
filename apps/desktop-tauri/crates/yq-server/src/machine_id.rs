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

fn fallback_hardware_fingerprint(data_dir: &Path) -> String {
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

    let seed_file = data_dir.join(".machine_seed");
    if let Ok(existing) = fs::read_to_string(&seed_file) {
        let trimmed = existing.trim();
        if trimmed.len() >= 16 {
            return format!("seed:{trimmed}");
        }
    }
    let _ = fs::create_dir_all(data_dir);
    let mut rnd = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut rnd);
    let generated = hex::encode(rnd);
    let _ = fs::write(&seed_file, &generated);
    format!("seed:{generated}")
}

pub fn get_machine_server_serial(data_dir: &Path, production_mode: bool) -> String {
    if !production_mode {
        if let Ok(ov) = std::env::var("YQ_SERVER_SERIAL") {
            let trimmed = ov.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }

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

    derive_server_serial(&fallback_hardware_fingerprint(data_dir))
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
