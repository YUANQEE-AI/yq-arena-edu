use crate::net_utils::get_cli_arg_value;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

pub const MAX_WATCHDOG_RELAUNCHES: u32 = 8;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchdogState {
    pub pid: u32,
    pub locked: bool,
    pub graceful_quit: bool,
    pub updated_at: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum WatchdogAction {
    Wait,
    Relaunch,
    ExitNoState,
    ExitGraceful,
    ExitUnlocked,
    ExitLimit,
}

pub fn evaluate_watchdog_action(
    pid_alive: bool,
    state: Option<&WatchdogState>,
    relaunch_count: u32,
    max_relaunches: u32,
) -> WatchdogAction {
    let Some(st) = state else {
        return WatchdogAction::ExitNoState;
    };
    if st.graceful_quit {
        return WatchdogAction::ExitGraceful;
    }
    if !st.locked {
        return WatchdogAction::ExitUnlocked;
    }
    if pid_alive {
        return WatchdogAction::Wait;
    }
    if relaunch_count >= max_relaunches {
        return WatchdogAction::ExitLimit;
    }
    WatchdogAction::Relaunch
}

pub fn write_watchdog_lock_file(lock_file: &Path, locked: bool, graceful_quit: bool) {
    if let Some(parent) = lock_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let st = WatchdogState {
        pid: std::process::id(),
        locked: !graceful_quit && locked,
        graceful_quit,
        updated_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    };
    if let Ok(json) = serde_json::to_string(&st) {
        let _ = fs::write(lock_file, json);
    }
}

#[cfg(windows)]
fn is_process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    if pid == 0 {
        return false;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);
        ok != 0 && exit_code == STILL_ACTIVE as u32
    }
}

#[cfg(not(windows))]
fn is_process_alive(_pid: u32) -> bool {
    false
}

pub fn is_allowed_watchdog_client_arg(arg: &str) -> bool {
    if arg.is_empty() || arg.chars().any(|c| c.is_control()) {
        return false;
    }
    if arg == "--watchdog-relaunched" || arg == "--autostart" {
        return true;
    }
    if let Some(cnt) = arg.strip_prefix("--watchdog-relaunch-count=") {
        return cnt
            .parse::<u32>()
            .ok()
            .is_some_and(|n| n <= MAX_WATCHDOG_RELAUNCHES);
    }
    if let Some(url) = arg.strip_prefix("--server-url=") {
        let trimmed = url.trim();
        return (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
            && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control());
    }
    if let Some(seat) = arg.strip_prefix("--seat-no=") {
        return seat.parse::<u32>().ok().is_some_and(|n| n > 0);
    }
    if let Some(cache_dir) = arg.strip_prefix("--cache-dir=") {
        return !cache_dir.trim().is_empty();
    }
    false
}

pub fn filter_allowed_watchdog_client_args(args: &[String]) -> Vec<String> {
    args.iter()
        .filter_map(|a| a.strip_prefix("--client-arg="))
        .filter(|val| is_allowed_watchdog_client_arg(val))
        .map(|s| s.to_string())
        .collect()
}

pub fn parse_watchdog_relaunch_count(args: &[String]) -> u32 {
    let direct = get_cli_arg_value(args, "--watchdog-relaunch-count=")
        .trim()
        .parse::<u32>()
        .ok();
    let via_client_arg = args
        .iter()
        .filter_map(|a| a.strip_prefix("--client-arg=--watchdog-relaunch-count="))
        .filter_map(|v| v.trim().parse::<u32>().ok())
        .max();
    direct.unwrap_or(0).max(via_client_arg.unwrap_or(0))
}

pub fn build_watchdog_relaunch_args(client_args: &[String], next_count: u32) -> Vec<String> {
    let mut out: Vec<String> = client_args
        .iter()
        .filter(|a| {
            *a != "--watchdog-relaunched" && !a.starts_with("--watchdog-relaunch-count=")
        })
        .cloned()
        .collect();
    out.push("--watchdog-relaunched".to_string());
    out.push(format!("--watchdog-relaunch-count={next_count}"));
    out
}

pub fn run_watchdog_mode(args: &[String]) {
    let target_pid: u32 = get_cli_arg_value(args, "--monitor-pid=").parse().unwrap_or(0);
    let lock_file = get_cli_arg_value(args, "--lock-file=");
    // P2-6: Always relaunch our own signed executable; ignore any untrusted --client-exec= argument
    let Ok(self_exe) = std::env::current_exe() else {
        return;
    };
    let client_args = filter_allowed_watchdog_client_args(args);
    if target_pid == 0 || lock_file.is_empty() {
        return;
    }
    let mut relaunch_count = parse_watchdog_relaunch_count(args);
    loop {
        std::thread::sleep(Duration::from_millis(1500));
        let state = fs::read_to_string(&lock_file)
            .ok()
            .and_then(|s| serde_json::from_str::<WatchdogState>(&s).ok());
        let alive = is_process_alive(target_pid);
        match evaluate_watchdog_action(alive, state.as_ref(), relaunch_count, MAX_WATCHDOG_RELAUNCHES) {
            WatchdogAction::Wait => continue,
            WatchdogAction::Relaunch => {
                relaunch_count += 1;
                let mut cmd = Command::new(&self_exe);
                for a in build_watchdog_relaunch_args(&client_args, relaunch_count) {
                    cmd.arg(a);
                }
                cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
                if let Ok(child) = cmd.spawn() {
                    let new_pid = child.id();
                    if let Some(mut st) = state {
                        st.pid = new_pid;
                        st.updated_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                        if let Ok(j) = serde_json::to_string(&st) {
                            let _ = fs::write(&lock_file, j);
                        }
                    }
                    // P2-13: Exit cleanly right after spawning the replacement Student process so
                    // the replacement spawns exactly one tracked watchdog_child (no duplicate watchdog storms).
                    break;
                }
            }
            _ => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watchdog_state_machine() {
        let locked = WatchdogState { pid: 1, locked: true, graceful_quit: false, updated_at: "".into() };
        let graceful = WatchdogState { pid: 1, locked: true, graceful_quit: true, updated_at: "".into() };
        let unlocked = WatchdogState { pid: 1, locked: false, graceful_quit: false, updated_at: "".into() };
        assert_eq!(evaluate_watchdog_action(true, Some(&locked), 0, 8), WatchdogAction::Wait);
        assert_eq!(evaluate_watchdog_action(false, Some(&locked), 0, 8), WatchdogAction::Relaunch);
        assert_eq!(evaluate_watchdog_action(false, Some(&graceful), 0, 8), WatchdogAction::ExitGraceful);
        assert_eq!(evaluate_watchdog_action(false, Some(&unlocked), 0, 8), WatchdogAction::ExitUnlocked);
        assert_eq!(evaluate_watchdog_action(false, Some(&locked), 8, 8), WatchdogAction::ExitLimit);
        assert_eq!(evaluate_watchdog_action(false, None, 0, 8), WatchdogAction::ExitNoState);
    }

    #[test]
    fn watchdog_client_arg_allowlist_blocks_untrusted_flags() {
        let raw_args = vec![
            "--watchdog-mode".to_string(),
            "--client-exec=C:\\Windows\\System32\\cmd.exe".to_string(),
            "--client-arg=--server-url=http://192.168.1.10:8780".to_string(),
            "--client-arg=--seat-no=12".to_string(),
            "--client-arg=--cache-dir=D:\\YQArenaCache".to_string(),
            "--client-arg=--watchdog-relaunched".to_string(),
            "--client-arg=--watchdog-relaunch-count=3".to_string(),
            "--client-arg=--watchdog-relaunch-count=99".to_string(),
            "--client-arg=--watchdog-relaunch-count=abc".to_string(),
            "--client-arg=--autostart".to_string(),
            "--client-arg=--client-url=https://evil.example.com".to_string(),
            "--client-arg=--data-dir=C:\\Temp".to_string(),
            "--client-arg=--demo".to_string(),
            "--client-arg=--seat-no=0".to_string(),
            "--client-arg=--server-url=file:///C:/evil.html".to_string(),
            "--client-arg=--cache-dir=D:\\bad\ncmd".to_string(),
        ];
        let filtered = filter_allowed_watchdog_client_args(&raw_args);
        assert_eq!(
            filtered,
            vec![
                "--server-url=http://192.168.1.10:8780",
                "--seat-no=12",
                "--cache-dir=D:\\YQArenaCache",
                "--watchdog-relaunched",
                "--watchdog-relaunch-count=3",
                "--autostart",
            ]
        );
    }

    #[test]
    fn watchdog_relaunch_count_handoff_preserves_cap_and_deduplicates_args() {
        let args = vec![
            "app.exe".to_string(),
            "--watchdog-mode".to_string(),
            "--watchdog-relaunch-count=4".to_string(),
        ];
        assert_eq!(parse_watchdog_relaunch_count(&args), 4);
        assert_eq!(
            parse_watchdog_relaunch_count(&["app.exe".to_string(), "--watchdog-relaunch-count=bad".to_string()]),
            0
        );

        let client_args = vec![
            "--server-url=http://192.168.1.10:8780".to_string(),
            "--watchdog-relaunched".to_string(),
            "--watchdog-relaunch-count=4".to_string(),
        ];
        let next = build_watchdog_relaunch_args(&client_args, 5);
        assert_eq!(
            next,
            vec![
                "--server-url=http://192.168.1.10:8780",
                "--watchdog-relaunched",
                "--watchdog-relaunch-count=5",
            ]
        );

        let locked = WatchdogState { pid: 1, locked: true, graceful_quit: false, updated_at: "".into() };
        assert_eq!(
            evaluate_watchdog_action(false, Some(&locked), 7, MAX_WATCHDOG_RELAUNCHES),
            WatchdogAction::Relaunch
        );
        assert_eq!(
            evaluate_watchdog_action(false, Some(&locked), 8, MAX_WATCHDOG_RELAUNCHES),
            WatchdogAction::ExitLimit
        );
    }
}
