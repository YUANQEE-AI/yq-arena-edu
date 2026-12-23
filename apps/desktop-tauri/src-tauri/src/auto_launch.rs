use crate::net_utils::AUTO_LAUNCH_FLAG;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoLaunchState {
    pub supported: bool,
    pub open_at_login: bool,
    pub launched_at_login: bool,
    pub is_packaged: bool,
    pub registry_name: String,
    pub executable_path: String,
    pub command_line: Option<String>,
}

/// Quotes a Windows command-line argument according to Win32 `CommandLineToArgvW` rules,
/// properly doubling backslashes preceding double quotes and trailing backslashes before
/// the closing quote.
fn quote_win_arg(arg: &str) -> String {
    if arg.is_empty() {
        return "\"\"".to_string();
    }
    if !arg.chars().any(|c| c.is_whitespace() || c == '"') {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes: usize = 0;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

pub fn format_windows_auto_launch_command(
    exec_path: &str,
    cache_dir: &str,
    server_url: &str,
    seat_no: Option<u32>,
) -> String {
    let clean_exec = exec_path.replace('"', "");
    let exec_quoted = if clean_exec.is_empty() {
        "\"\"".to_string()
    } else if clean_exec.ends_with('\\') || clean_exec.chars().any(|c| c.is_whitespace()) {
        quote_win_arg(&clean_exec)
    } else {
        format!("\"{clean_exec}\"")
    };
    let mut parts = vec![exec_quoted, AUTO_LAUNCH_FLAG.to_string()];
    if !cache_dir.is_empty() {
        parts.push(quote_win_arg(&format!("--cache-dir={cache_dir}")));
    }
    if !server_url.is_empty() {
        parts.push(quote_win_arg(&format!("--server-url={server_url}")));
    }
    if let Some(sno) = seat_no.filter(|n| *n > 0) {
        parts.push(format!("--seat-no={sno}"));
    }
    parts.join(" ")
}

#[cfg(windows)]
fn query_run_entry(registry_name: &str) -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .ok()?;
    key.get_value(registry_name).ok()
}

#[cfg(windows)]
fn is_disabled_by_taskmgr(registry_name: &str) -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run") else {
        return false;
    };
    let Ok(val) = key.get_raw_value(registry_name) else {
        return false;
    };
    val.bytes.first().is_some_and(|b| (b & 0x01) == 1)
}

pub fn get_auto_launch_state(
    registry_name: &str,
    exec_path: &str,
    is_packaged: bool,
    launched_at_login: bool,
) -> AutoLaunchState {
    #[cfg(windows)]
    {
        let value = query_run_entry(registry_name);
        let disabled = value.as_ref().is_some_and(|_| is_disabled_by_taskmgr(registry_name));
        AutoLaunchState {
            supported: true,
            open_at_login: value.is_some() && !disabled,
            launched_at_login,
            is_packaged,
            registry_name: registry_name.to_string(),
            executable_path: exec_path.to_string(),
            command_line: value,
        }
    }
    #[cfg(not(windows))]
    {
        AutoLaunchState {
            supported: false,
            open_at_login: false,
            launched_at_login,
            is_packaged,
            registry_name: registry_name.to_string(),
            executable_path: exec_path.to_string(),
            command_line: None,
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn set_auto_launch_state(
    registry_name: &str,
    enabled: bool,
    exec_path: &str,
    is_packaged: bool,
    launched_at_login: bool,
    cache_dir: &str,
    server_url: &str,
    seat_no: Option<u32>,
) -> AutoLaunchState {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if enabled {
            if let Ok((key, _)) = hkcu.create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") {
                let cmd = format_windows_auto_launch_command(exec_path, cache_dir, server_url, seat_no);
                let _ = key.set_value(registry_name, &cmd);
            }
            if let Ok(key) = hkcu.open_subkey_with_flags(
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
                winreg::enums::KEY_SET_VALUE,
            ) {
                let _ = key.delete_value(registry_name);
            }
        } else if let Ok(key) = hkcu.open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            winreg::enums::KEY_SET_VALUE,
        ) {
            let _ = key.delete_value(registry_name);
        }
    }
    #[cfg(not(windows))]
    let _ = (enabled, cache_dir, server_url, seat_no);
    get_auto_launch_state(registry_name, exec_path, is_packaged, launched_at_login)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_windows_auto_launch_command() {
        assert_eq!(
            format_windows_auto_launch_command(
                r"C:\Program Files\YQ Arena\yq-arena-desktop.exe",
                "",
                "",
                None,
            ),
            r#""C:\Program Files\YQ Arena\yq-arena-desktop.exe" --autostart"#
        );
        assert_eq!(
            format_windows_auto_launch_command(
                r"C:\Program Files\YQ Arena\yq-arena-desktop.exe",
                r"D:\YQ Cache\",
                "http://192.168.1.100:8780",
                Some(12),
            ),
            r#""C:\Program Files\YQ Arena\yq-arena-desktop.exe" --autostart "--cache-dir=D:\YQ Cache\\" --server-url=http://192.168.1.100:8780 --seat-no=12"#
        );
    }
}
