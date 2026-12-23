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

fn quote_win_arg(arg: &str) -> String {
    if arg.is_empty() {
        return "\"\"".to_string();
    }
    if arg.contains(char::is_whitespace) || arg.contains('"') {
        format!("\"{}\"", arg.replace('"', "\\\""))
    } else {
        arg.to_string()
    }
}

pub fn format_windows_auto_launch_command(
    exec_path: &str,
    cache_dir: &str,
    server_url: &str,
) -> String {
    let mut parts = vec![
        format!("\"{}\"", exec_path.replace('"', "")),
        AUTO_LAUNCH_FLAG.to_string(),
    ];
    if !cache_dir.is_empty() {
        parts.push(quote_win_arg(&format!("--cache-dir={cache_dir}")));
    }
    if !server_url.is_empty() {
        parts.push(quote_win_arg(&format!("--server-url={server_url}")));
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

pub fn set_auto_launch_state(
    registry_name: &str,
    enabled: bool,
    exec_path: &str,
    is_packaged: bool,
    launched_at_login: bool,
    cache_dir: &str,
    server_url: &str,
) -> AutoLaunchState {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if enabled {
            if let Ok((key, _)) = hkcu.create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") {
                let cmd = format_windows_auto_launch_command(exec_path, cache_dir, server_url);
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
    let _ = (enabled, cache_dir, server_url);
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
                ""
            ),
            r#""C:\Program Files\YQ Arena\yq-arena-desktop.exe" --autostart"#
        );
        assert_eq!(
            format_windows_auto_launch_command(
                r"C:\Program Files\YQ Arena\yq-arena-desktop.exe",
                r"D:\YQ Cache",
                "http://192.168.1.100:8780"
            ),
            r#""C:\Program Files\YQ Arena\yq-arena-desktop.exe" --autostart "--cache-dir=D:\YQ Cache" --server-url=http://192.168.1.100:8780"#
        );
    }
}
