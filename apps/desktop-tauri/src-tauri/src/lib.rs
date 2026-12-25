mod auto_launch;
mod embedded_server;
mod net_utils;
mod system_guard;
mod watchdog;

use auto_launch::{get_auto_launch_state, set_auto_launch_state, AutoLaunchState};
use embedded_server::{EmbeddedServerManager, HostStatus};
use net_utils::{
    get_cli_arg_value, get_discovery_targets, is_launched_at_login, normalize_http_url,
    select_primary_mac_address,
};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::net::UdpSocket;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use system_guard::{SystemGuardController, SystemGuardStatus};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub fn run_watchdog_cli(args: &[String]) {
    watchdog::run_watchdog_mode(args);
}

const STUDENT_IDENTIFIER: &str = "ai.yuanqee.arena.edu.student";

#[derive(Clone, Copy, PartialEq, Eq)]
enum DesktopEdition {
    Teacher,
    Student,
}

impl DesktopEdition {
    fn for_identifier(identifier: &str) -> Self {
        if identifier == STUDENT_IDENTIFIER {
            Self::Student
        } else {
            Self::Teacher
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Teacher => "teacher",
            Self::Student => "student",
        }
    }

    fn startup_key(self) -> &'static str {
        match self {
            Self::Teacher => "YQArenaOSEdu",
            Self::Student => "YQArenaOSEduStudent",
        }
    }

    fn cache_dir(self, base: &Path) -> PathBuf {
        match self {
            Self::Teacher => base.to_path_buf(),
            Self::Student => base.join("student"),
        }
    }
}

#[derive(Default)]
struct LockFlags {
    classroom_locked: bool,
    black_screen_active: bool,
    black_screen_message: String,
    input_locked_active: bool,
    is_quitting: bool,
    watchdog_boot_guard: bool,
    watchdog_relaunch_count: u32,
    watchdog_child: Option<Child>,
}

fn apply_classroom_lock_flags(lf: &mut LockFlags, locked: bool, confirmed: Option<bool>) -> bool {
    // P1-8: Ignore unconfirmed unlock fired by initial React mount right after a watchdog relaunch
    if !locked && lf.watchdog_boot_guard && confirmed != Some(true) {
        lf.classroom_locked = true;
        return true;
    }
    if locked || confirmed == Some(true) {
        lf.watchdog_boot_guard = false;
    }
    lf.classroom_locked = locked;
    locked
}

fn should_reset_watchdog_relaunch_count(lf: &LockFlags) -> bool {
    !lf.watchdog_boot_guard && !lf.any_lock_active()
}

fn resolve_initial_webview_url(
    configured_client_url: &str,
    allow_external_dev_url: bool,
) -> WebviewUrl {
    // P2-9: Restrict --client-url / YQ_CLIENT_URL external navigation strictly to debug builds
    if allow_external_dev_url && !configured_client_url.is_empty() {
        if let Ok(parsed) = configured_client_url.parse::<Url>() {
            if matches!(parsed.scheme(), "http" | "https") {
                return WebviewUrl::External(parsed);
            }
        }
    }
    WebviewUrl::App("index.html".into())
}

#[cfg(windows)]
fn windows_explorer_exe() -> PathBuf {
    std::env::var_os("SystemRoot")
        .filter(|v| !v.is_empty())
        .map(|root| PathBuf::from(root).join("explorer.exe"))
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows\explorer.exe"))
}

impl LockFlags {
    fn any_lock_active(&self) -> bool {
        self.classroom_locked || self.black_screen_active || self.input_locked_active
    }

    fn is_watchdog_running(&mut self) -> bool {
        if let Some(ref mut ch) = self.watchdog_child {
            if matches!(ch.try_wait(), Ok(None)) {
                return true;
            }
            self.watchdog_child = None;
        }
        false
    }
}

struct DesktopState {
    edition: DesktopEdition,
    user_data_dir: PathBuf,
    exec_path: String,
    is_packaged: bool,
    launched_at_login: bool,
    custom_cache_dir: String,
    configured_server_url: String,
    configured_seat_no: Option<u32>,
    embedded_server: Arc<EmbeddedServerManager>,
    system_guard: Arc<SystemGuardController>,
    locks: Mutex<LockFlags>,
    recent_downloads: Mutex<HashSet<PathBuf>>,
}

impl DesktopState {
    fn lock_file_path(&self) -> PathBuf {
        self.user_data_dir.join("classroom-watchdog-state.json")
    }

    fn ensure_watchdog(&self) {
        if !cfg!(windows) {
            return;
        }
        let mut lf = self.locks.lock().unwrap();
        if lf.is_watchdog_running() || !lf.any_lock_active() {
            return;
        }
        if lf.watchdog_relaunch_count >= watchdog::MAX_WATCHDOG_RELAUNCHES {
            return;
        }
        let lock_file = self.lock_file_path();
        let mut cmd = Command::new(&self.exec_path);
        cmd.arg("--watchdog-mode")
            .arg(format!("--monitor-pid={}", std::process::id()))
            .arg(format!("--lock-file={}", lock_file.to_string_lossy()))
            .arg(format!("--watchdog-relaunch-count={}", lf.watchdog_relaunch_count));
        if !self.configured_server_url.is_empty() {
            cmd.arg(format!("--client-arg=--server-url={}", self.configured_server_url));
        }
        if let Some(seat_no) = self.configured_seat_no {
            cmd.arg(format!("--client-arg=--seat-no={seat_no}"));
        }
        if !self.custom_cache_dir.is_empty() {
            cmd.arg(format!("--client-arg=--cache-dir={}", self.custom_cache_dir));
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(child) = cmd.spawn() {
            lf.watchdog_child = Some(child);
        }
    }

    fn sync_all_layers(&self, app: &AppHandle) {
        let (classroom, black, msg, input) = {
            let mut lf = self.locks.lock().unwrap();
            let res = (
                lf.classroom_locked,
                lf.black_screen_active,
                lf.black_screen_message.clone(),
                lf.input_locked_active,
            );
            if should_reset_watchdog_relaunch_count(&lf) {
                lf.watchdog_relaunch_count = 0;
            }
            res
        };
        let any_hard_lock = classroom || black || input;
        if let Some(win) = app.get_webview_window("main") {
            if any_hard_lock {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_fullscreen(true);
                let _ = win.set_always_on_top(true);
                let _ = win.set_closable(false);
                let _ = win.set_minimizable(false);
                let _ = win.set_focus();
            } else {
                let _ = win.set_always_on_top(false);
                let _ = win.set_fullscreen(false);
                let _ = win.set_closable(true);
                let _ = win.set_minimizable(true);
            }
        }
        if let Err(err) = self.system_guard.set_state(classroom, input, black, &msg) {
            eprintln!("warning: system_guard.set_state failed: {err}");
        }
        watchdog::write_watchdog_lock_file(&self.lock_file_path(), any_hard_lock, false);
        if any_hard_lock {
            self.ensure_watchdog();
        }
    }

    fn guard_status(&self) -> SystemGuardStatus {
        let mut lf = self.locks.lock().unwrap();
        let watchdog_active = lf.is_watchdog_running();
        self.system_guard.get_status(lf.classroom_locked, watchdog_active)
    }
}

async fn probe_http_discovery(base_url: &str, timeout_ms: u64) -> Option<Value> {
    let clean = normalize_http_url(base_url);
    let parsed = reqwest::Url::parse(&clean).ok()?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return None;
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .ok()?;
    let resp = client.get(format!("{clean}/api/v1/discovery")).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    if data["service"].as_str() != Some("yq-arena-os-edu") {
        return None;
    }
    let serial = data.get("server_serial")?.as_str()?;
    let port = parsed.port_or_known_default()?;
    Some(json!({
        "service": "yq-arena-os-edu",
        "url": clean,
        "ips": data.get("lan_ips").cloned().unwrap_or(json!([])),
        "port": port,
        "server_serial": serial,
        "school_name": data.get("school_name"),
        "venue_name": data.get("venue_name"),
        "version": data.get("server_version"),
        "setup_completed": data.get("setup_completed").and_then(|v| v.as_bool()).unwrap_or(false),
        "has_valid_license": data.get("has_valid_license").and_then(|v| v.as_bool()).unwrap_or(false),
        "runtime_mode": data.get("runtime_mode"),
    }))
}

fn udp_discover_sync(timeout_ms: u64) -> Option<(Value, String)> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.set_broadcast(true).ok()?;
    sock.set_read_timeout(Some(Duration::from_millis(250))).ok()?;
    let targets = get_discovery_targets();
    let packet = b"YQ_ARENA_DISCOVER";
    for t in &targets {
        let _ = sock.send_to(packet, format!("{t}:41234"));
    }
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let mut buf = [0u8; 4096];
    while Instant::now() < deadline {
        if let Ok((len, peer)) = sock.recv_from(&mut buf) {
            if let Ok(parsed) = serde_json::from_slice::<Value>(&buf[..len]) {
                if parsed.get("service").and_then(|v| v.as_str()) == Some("yq-arena-os-edu") {
                    return Some((parsed, peer.ip().to_string()));
                }
            }
        }
    }
    None
}

#[tauri::command]
fn yq_get_mac() -> Option<String> {
    select_primary_mac_address()
}

#[tauri::command]
async fn yq_discover_server(state: State<'_, Arc<DesktopState>>) -> Result<Option<Value>, String> {
    if state.embedded_server.is_host() {
        let local_url = format!("http://127.0.0.1:{}", state.embedded_server.port());
        return Ok(probe_http_discovery(&local_url, 1000).await);
    }
    if !state.configured_server_url.is_empty() {
        if let Some(found) = probe_http_discovery(&state.configured_server_url, 1200).await {
            return Ok(Some(found));
        }
    }
    let udp_res = tokio::task::spawn_blocking(|| udp_discover_sync(2200)).await.ok().flatten();
    if let Some((resp, peer_ip)) = udp_res {
        let port = resp.get("port").and_then(|v| v.as_u64()).unwrap_or(8780);
        let mut candidates = Vec::new();
        if peer_ip == "127.0.0.1" {
            candidates.push(format!("http://127.0.0.1:{port}"));
        }
        if let Some(u) = resp.get("url").and_then(|v| v.as_str()) {
            candidates.push(u.to_string());
        }
        if let Some(arr) = resp.get("ips").and_then(|v| v.as_array()) {
            for ip in arr {
                if let Some(s) = ip.as_str() {
                    candidates.push(format!("http://{s}:{port}"));
                }
            }
        }
        candidates.push(format!("http://{peer_ip}:{port}"));
        candidates.push(format!("http://127.0.0.1:{port}"));
        let mut seen = Vec::new();
        for c in candidates {
            if seen.contains(&c) {
                continue;
            }
            seen.push(c.clone());
            if let Some(ok) = probe_http_discovery(&c, 900).await {
                return Ok(Some(ok));
            }
        }
    }
    Ok(probe_http_discovery("http://127.0.0.1:8780", 1200).await)
}

#[tauri::command]
async fn yq_probe_school_server(url: String) -> Option<Value> {
    probe_http_discovery(&url, 1800).await
}

#[tauri::command]
fn yq_get_cache_dir(state: State<'_, Arc<DesktopState>>) -> String {
    state.user_data_dir.to_string_lossy().to_string()
}

#[tauri::command]
fn yq_get_auto_launch(state: State<'_, Arc<DesktopState>>) -> AutoLaunchState {
    get_auto_launch_state(state.edition.startup_key(), &state.exec_path, state.is_packaged, state.launched_at_login)
}

#[tauri::command]
fn yq_set_auto_launch(state: State<'_, Arc<DesktopState>>, enabled: bool) -> AutoLaunchState {
    set_auto_launch_state(
        state.edition.startup_key(),
        enabled,
        &state.exec_path,
        state.is_packaged,
        state.launched_at_login,
        &state.custom_cache_dir,
        &state.configured_server_url,
        state.configured_seat_no,
    )
}

#[tauri::command]
async fn yq_get_host_status(state: State<'_, Arc<DesktopState>>) -> Result<HostStatus, String> {
    if state.edition == DesktopEdition::Student {
        return Err("学生端不允许访问内置服务端状态".to_string());
    }
    Ok(state.embedded_server.get_status().await)
}

#[tauri::command]
fn yq_set_classroom_lock(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    locked: bool,
    confirmed: Option<bool>,
) -> Result<Value, String> {
    if state.edition == DesktopEdition::Teacher {
        return Err("教师端不允许执行学生机锁堂指令".to_string());
    }
    let effective_locked = {
        let mut lf = state.locks.lock().unwrap();
        apply_classroom_lock_flags(&mut lf, locked, confirmed)
    };
    state.sync_all_layers(&app);
    let _ = app.emit("yq:classroom-lock-changed", effective_locked);
    Ok(json!({ "locked": effective_locked, "guard": state.guard_status() }))
}

#[tauri::command]
fn yq_set_black_screen(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    enabled: bool,
    message: Option<String>,
) -> Result<Value, String> {
    if state.edition == DesktopEdition::Teacher {
        return Err("教师端不允许执行学生机肃静黑屏指令".to_string());
    }
    {
        let mut lf = state.locks.lock().unwrap();
        lf.black_screen_active = enabled;
        lf.black_screen_message = message.unwrap_or_default();
    }
    state.sync_all_layers(&app);
    Ok(json!({ "enabled": enabled, "guard": state.guard_status() }))
}

#[tauri::command]
fn yq_set_input_lock(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    locked: bool,
) -> Result<Value, String> {
    if state.edition == DesktopEdition::Teacher {
        return Err("教师端不允许执行学生机键鼠锁定指令".to_string());
    }
    state.locks.lock().unwrap().input_locked_active = locked;
    state.sync_all_layers(&app);
    Ok(json!({ "locked": locked, "guard": state.guard_status() }))
}

#[tauri::command]
fn yq_execute_power_action(
    state: State<'_, Arc<DesktopState>>,
    mode: String,
    delay_s: Option<i64>,
) -> Result<Value, String> {
    if state.edition == DesktopEdition::Teacher {
        return Err("教师端不允许执行本机电源控制指令".to_string());
    }
    Ok(state.system_guard.execute_power(&mode, delay_s.unwrap_or(10)))
}

#[tauri::command]
fn yq_get_system_guard_status(state: State<'_, Arc<DesktopState>>) -> SystemGuardStatus {
    state.guard_status()
}

#[tauri::command]
fn yq_recall_window(app: AppHandle, state: State<'_, Arc<DesktopState>>) -> Value {
    let Some(win) = app.get_webview_window("main") else {
        return json!({ "ok": false });
    };
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    let any_locked = state.locks.lock().unwrap().any_lock_active();
    if !any_locked {
        let _ = win.set_always_on_top(true);
        let win_clone = win.clone();
        let st_clone = state.inner().clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600));
            if !st_clone.locks.lock().unwrap().any_lock_active() {
                let _ = win_clone.set_always_on_top(false);
            }
        });
    }
    json!({ "ok": true })
}

#[tauri::command]
fn yq_window_minimize(app: AppHandle, state: State<'_, Arc<DesktopState>>) -> Value {
    let locked = {
        let lf = state.locks.lock().unwrap();
        (lf.classroom_locked || lf.black_screen_active || lf.input_locked_active) && !lf.is_quitting
    };
    if locked {
        return json!({ "ok": false, "blocked": true });
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
    json!({ "ok": true })
}

#[tauri::command]
fn yq_window_toggle_maximize(app: AppHandle, state: State<'_, Arc<DesktopState>>) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
    if state.locks.lock().unwrap().any_lock_active() {
        return win.is_maximized().unwrap_or(false);
    }
    let currently_max = win.is_maximized().unwrap_or(false);
    if currently_max {
        let _ = win.unmaximize();
    } else {
        let _ = win.maximize();
    }
    win.is_maximized().unwrap_or(!currently_max)
}

#[tauri::command]
fn yq_window_is_maximized(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn yq_window_close(app: AppHandle, state: State<'_, Arc<DesktopState>>) -> Value {
    let locked = {
        let lf = state.locks.lock().unwrap();
        (lf.classroom_locked || lf.black_screen_active || lf.input_locked_active) && !lf.is_quitting
    };
    if locked {
        return json!({ "ok": false, "blocked": true });
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
    json!({ "ok": true })
}

fn is_safe_reveal_path(
    candidate: &Path,
    download_dir: Option<&Path>,
    allowed: &HashSet<PathBuf>,
) -> bool {
    let raw = candidate.to_string_lossy();
    if raw.trim().is_empty()
        || raw.contains('"')
        || raw.contains('\r')
        || raw.contains('\n')
        || raw.contains('\0')
    {
        return false;
    }
    if !candidate.is_absolute() {
        return false;
    }
    if candidate.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    let Ok(canon_candidate) = std::fs::canonicalize(candidate) else {
        return false;
    };
    let canon_dl = download_dir.and_then(|dl| std::fs::canonicalize(dl).ok());
    if canon_dl.as_ref().is_some_and(|dl| canon_candidate.starts_with(dl)) {
        return true;
    }
    allowed
        .iter()
        .filter_map(|p| std::fs::canonicalize(p).ok())
        .any(|p| p == canon_candidate)
}

fn strip_windows_verbatim_prefix(p: &Path) -> PathBuf {
    let raw = p.to_string_lossy();
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

#[tauri::command]
fn yq_reveal_in_folder(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    path: String,
) -> Value {
    if state.locks.lock().unwrap().any_lock_active() {
        return json!({ "ok": false, "blocked": true, "message": "课堂锁定期间不允许打开系统文件夹" });
    }
    let raw = path.trim();
    if raw.is_empty() {
        return json!({ "ok": false, "message": "路径为空" });
    }
    let candidate = PathBuf::from(raw);
    let dl_dir = app.path().download_dir().ok();
    let target = {
        let allowed = state.recent_downloads.lock().unwrap();
        if candidate.exists() && is_safe_reveal_path(&candidate, dl_dir.as_deref(), &allowed) {
            match std::fs::canonicalize(&candidate) {
                Ok(c) => c,
                Err(_) => return json!({ "ok": false, "message": "不允许访问该路径" }),
            }
        } else if let Some(parent) = candidate.parent() {
            if parent.exists() && is_safe_reveal_path(parent, dl_dir.as_deref(), &allowed) {
                match std::fs::canonicalize(parent) {
                    Ok(c) => c,
                    Err(_) => return json!({ "ok": false, "message": "文件不存在或已被移动" }),
                }
            } else {
                return json!({ "ok": false, "message": "不允许访问该路径" });
            }
        } else {
            return json!({ "ok": false, "message": "不允许访问该路径" });
        }
    };

    #[cfg(windows)]
    let ok = {
        use std::os::windows::process::CommandExt;
        let display_target = strip_windows_verbatim_prefix(&target);
        let mut cmd = Command::new(windows_explorer_exe());
        if target.is_file() {
            cmd.raw_arg(format!("/select,\"{}\"", display_target.to_string_lossy()));
        } else {
            cmd.arg(&display_target);
        }
        cmd.spawn().is_ok()
    };

    #[cfg(target_os = "macos")]
    let ok = Command::new("open").arg("-R").arg(&target).spawn().is_ok();

    #[cfg(all(unix, not(target_os = "macos")))]
    let ok = {
        let dir = if target.is_file() {
            target.parent().unwrap_or(&target)
        } else {
            &target
        };
        Command::new("xdg-open").arg(dir).spawn().is_ok()
    };

    json!({ "ok": ok })
}

#[tauri::command]
fn yq_window_start_dragging(app: AppHandle, state: State<'_, Arc<DesktopState>>) -> Value {
    if state.locks.lock().unwrap().any_lock_active() {
        return json!({ "ok": false, "blocked": true });
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.start_dragging();
    }
    json!({ "ok": true })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NewWindowAction {
    InAppPopup,
    ExternalBrowser,
    Deny,
}

fn classify_new_window_url(
    url: &Url,
    local_port: u16,
    configured_server_url: Option<&Url>,
    allow_external_browser: bool,
) -> NewWindowAction {
    let raw = url.as_str();
    if raw.chars().any(|c| c.is_control()) {
        return NewWindowAction::Deny;
    }
    if url.scheme() == "about" && url.path().eq_ignore_ascii_case("blank") {
        return NewWindowAction::InAppPopup;
    }
    if url.scheme() == "tauri" {
        return NewWindowAction::InAppPopup;
    }
    if !matches!(url.scheme(), "http" | "https") {
        return NewWindowAction::Deny;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    if host == "tauri.localhost" || host.ends_with(".tauri.localhost") {
        return NewWindowAction::InAppPopup;
    }
    let port = url.port_or_known_default();
    if (host == "127.0.0.1" || host == "localhost") && port == Some(local_port) {
        return NewWindowAction::InAppPopup;
    }
    if let Some(cfg_url) = configured_server_url {
        let cfg_host = cfg_url.host_str().unwrap_or("").to_ascii_lowercase();
        if !cfg_host.is_empty()
            && url.scheme() == cfg_url.scheme()
            && host == cfg_host
            && port == cfg_url.port_or_known_default()
        {
            return NewWindowAction::InAppPopup;
        }
    }
    if allow_external_browser {
        NewWindowAction::ExternalBrowser
    } else {
        NewWindowAction::Deny
    }
}

fn open_in_system_browser(url: &Url) {
    if !matches!(url.scheme(), "http" | "https") || url.as_str().chars().any(|c| c.is_control()) {
        return;
    }
    #[cfg(windows)]
    {
        let _ = Command::new(windows_explorer_exe()).arg(url.as_str()).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url.as_str()).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url.as_str()).spawn();
    }
}

pub fn run(args: Vec<String>) {
    let context = tauri::generate_context!();
    let edition = DesktopEdition::for_identifier(&context.config().identifier);
    let configured_server_url = normalize_http_url(&{
        let a = get_cli_arg_value(&args, "--server-url=");
        if !a.is_empty() { a } else { std::env::var("YQ_SERVER_URL").unwrap_or_default() }
    });
    let configured_client_url = normalize_http_url(&{
        let a = get_cli_arg_value(&args, "--client-url=");
        if !a.is_empty() { a } else { std::env::var("YQ_CLIENT_URL").unwrap_or_default() }
    });
    let configured_seat_no: Option<u32> = {
        let a = get_cli_arg_value(&args, "--seat-no=");
        let raw = if !a.is_empty() { a } else { std::env::var("YQ_SEAT_NO").unwrap_or_default() };
        raw.trim().parse::<u32>().ok().filter(|n| *n > 0)
    };
    let custom_cache_dir = {
        let a = get_cli_arg_value(&args, "--cache-dir=");
        if !a.is_empty() { a } else { std::env::var("YQ_CACHE_DIR").unwrap_or_default() }
    };
    let cache_override = (!custom_cache_dir.trim().is_empty())
        .then(|| edition.cache_dir(Path::new(custom_cache_dir.trim())));
    let webview_cache = cache_override.clone().or_else(|| {
        (edition == DesktopEdition::Student)
            .then(|| std::env::var_os("WEBVIEW2_USER_DATA_FOLDER"))
            .flatten()
            .map(|base| edition.cache_dir(&PathBuf::from(base)))
    });
    if let Some(path) = webview_cache {
        if std::fs::create_dir_all(&path).is_ok() {
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", path);
        }
    }
    let cli_data_dir = get_cli_arg_value(&args, "--data-dir=");
    let demo_flag = args.iter().any(|a| a == "--demo");
    let launched_at_login = is_launched_at_login(&args);
    let watchdog_relaunched = args.iter().any(|a| a == "--watchdog-relaunched");
    let watchdog_relaunch_count = watchdog::parse_watchdog_relaunch_count(&args);
    let port: u16 = std::env::var("PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(8780);
    let exec_path = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let is_packaged = !cfg!(debug_assertions);

    let app_handle_holder: Arc<Mutex<Option<AppHandle>>> = Arc::new(Mutex::new(None));
    let state_holder: Arc<Mutex<Option<Arc<DesktopState>>>> = Arc::new(Mutex::new(None));
    let guard_state_weak: Arc<Mutex<Weak<DesktopState>>> = Arc::new(Mutex::new(Weak::new()));

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .setup({
            let app_holder = app_handle_holder.clone();
            let st_holder = state_holder.clone();
            let st_weak_holder = guard_state_weak.clone();
            move |app| {
                let handle = app.handle().clone();
                *app_holder.lock().unwrap() = Some(handle.clone());

                let user_data_dir = cache_override.clone().unwrap_or_else(|| {
                    app.path()
                        .app_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir().join("yq-arena-edu").join(edition.as_str()))
                });
                let _ = std::fs::create_dir_all(&user_data_dir);

                let resource_dir = app.path().resource_dir().ok();
                let guard_app = handle.clone();
                let guard_weak = st_weak_holder.clone();
                let system_guard = Arc::new(SystemGuardController::new(
                    resource_dir.as_ref(),
                    Arc::new(move |ev: Value| {
                        if ev.get("event").and_then(|v| v.as_str()) == Some("emergency_unlock") {
                            let st_opt = guard_weak.lock().unwrap().upgrade();
                            if let Some(st) = st_opt {
                                let quitting = {
                                    let mut lf = st.locks.lock().unwrap();
                                    lf.classroom_locked = false;
                                    lf.black_screen_active = false;
                                    lf.input_locked_active = false;
                                    lf.watchdog_boot_guard = false;
                                    lf.is_quitting
                                };
                                if !quitting {
                                    st.sync_all_layers(&guard_app);
                                }
                            }
                            let _ = guard_app.emit("yq:classroom-lock-changed", false);
                        }
                        let _ = guard_app.emit("yq:system-guard-event", ev);
                    }),
                ));

                let asset_handle = handle.clone();
                let asset_resolver: yq_server::EmbeddedAssetFn = Arc::new(move |rel_path: &str| {
                    let asset = asset_handle.asset_resolver().get(rel_path.to_string())?;
                    Some((asset.bytes.to_vec(), asset.mime_type))
                });

                let embedded_server = Arc::new(EmbeddedServerManager::new(
                    user_data_dir.clone(),
                    edition == DesktopEdition::Teacher,
                    &cli_data_dir,
                    demo_flag,
                    port,
                    Some(asset_resolver),
                ));

                // Start embedded Rust server before showing main window (host mode)
                tauri::async_runtime::block_on(async {
                    let _ = embedded_server.start_if_host().await;
                });

                let desktop_state = Arc::new(DesktopState {
                    edition,
                    user_data_dir,
                    exec_path: exec_path.clone(),
                    is_packaged,
                    launched_at_login,
                    custom_cache_dir: custom_cache_dir.clone(),
                    configured_server_url: configured_server_url.clone(),
                    configured_seat_no,
                    embedded_server,
                    system_guard,
                    locks: Mutex::new(LockFlags::default()),
                    recent_downloads: Mutex::new(HashSet::new()),
                });
                // P1-8 / P1-12 / P2-13: Preserve classroom lockdown, boot guard, and relaunch counter when relaunched by watchdog in Student edition
                let reengage_watchdog_lock = edition == DesktopEdition::Student && watchdog_relaunched;
                if reengage_watchdog_lock {
                    {
                        let mut lf = desktop_state.locks.lock().unwrap();
                        lf.classroom_locked = true;
                        lf.watchdog_boot_guard = true;
                        lf.watchdog_relaunch_count = watchdog_relaunch_count;
                    }
                    watchdog::write_watchdog_lock_file(&desktop_state.lock_file_path(), true, false);
                } else {
                    // Reset any stale classroom-watchdog-state.json left by a prior crash on startup
                    watchdog::write_watchdog_lock_file(&desktop_state.lock_file_path(), false, false);
                }

                *st_weak_holder.lock().unwrap() = Arc::downgrade(&desktop_state);
                *st_holder.lock().unwrap() = Some(desktop_state.clone());
                app.manage(desktop_state.clone());

                let boot_json = json!({
                    "isPackaged": is_packaged,
                    "launchedAtLogin": launched_at_login,
                    "watchdogRelaunched": watchdog_relaunched,
                    "configuredSeatNo": configured_seat_no,
                    "platform": "win32",
                    "edition": edition.as_str(),
                    "defaultServerUrl": if edition == DesktopEdition::Teacher {
                        format!("http://127.0.0.1:{port}")
                    } else {
                        configured_server_url.clone()
                    },
                });
                let init_js = format!("window.__YQ_TAURI_BOOT__ = {boot_json};");

                let url = resolve_initial_webview_url(&configured_client_url, cfg!(debug_assertions));

                let parsed_configured_server = (!configured_server_url.is_empty())
                    .then(|| configured_server_url.parse::<Url>().ok())
                    .flatten();

                let dl_handle = handle.clone();
                let dl_state = desktop_state.clone();
                let popup_handle = handle.clone();
                let popup_state = desktop_state.clone();
                let popup_seq = Arc::new(AtomicU64::new(1));
                let win = WebviewWindowBuilder::new(app, "main", url)
                    .title(app.config().product_name.as_deref().unwrap_or("YQ Arena"))
                    .inner_size(1366.0, 820.0)
                    .min_inner_size(1024.0, 680.0)
                    .decorations(false)
                    .shadow(true)
                    .center()
                    .background_color(tauri::window::Color(243, 246, 250, 255))
                    .initialization_script(&init_js)
                    .on_new_window(move |target_url, features| {
                        let locked = popup_state.locks.lock().unwrap().any_lock_active();
                        if locked && popup_state.edition == DesktopEdition::Student {
                            return NewWindowResponse::Deny;
                        }
                        let allow_external = popup_state.edition == DesktopEdition::Teacher && !locked;
                        match classify_new_window_url(
                            &target_url,
                            port,
                            parsed_configured_server.as_ref(),
                            allow_external,
                        ) {
                            NewWindowAction::InAppPopup => {
                                let seq = popup_seq.fetch_add(1, Ordering::Relaxed);
                                let label = format!("yq-popup-{seq}");
                                let blank: Url = "about:blank".parse().expect("valid about:blank");
                                let builder = WebviewWindowBuilder::new(
                                    &popup_handle,
                                    label,
                                    WebviewUrl::External(blank),
                                )
                                .title("YQ Arena")
                                .inner_size(1200.0, 820.0)
                                .min_inner_size(760.0, 540.0)
                                .decorations(true)
                                .window_features(features)
                                .on_new_window(|_, _| NewWindowResponse::Deny)
                                .on_document_title_changed(|w, title| {
                                    if !title.trim().is_empty() {
                                        let _ = w.set_title(&title);
                                    }
                                });
                                match builder.build() {
                                    Ok(window) => NewWindowResponse::Create { window },
                                    Err(_) => NewWindowResponse::Deny,
                                }
                            }
                            NewWindowAction::ExternalBrowser => {
                                open_in_system_browser(&target_url);
                                NewWindowResponse::Deny
                            }
                            NewWindowAction::Deny => NewWindowResponse::Deny,
                        }
                    })
                    .on_download(move |_webview, event| {
                        match event {
                            DownloadEvent::Requested { destination, .. } => {
                                let file_name = destination
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .unwrap_or("下载文件")
                                    .to_string();
                                let _ = dl_handle.emit(
                                    "yq:download-event",
                                    json!({
                                        "phase": "started",
                                        "fileName": file_name,
                                        "path": destination.to_string_lossy().to_string(),
                                    }),
                                );
                            }
                            DownloadEvent::Finished { path, success, .. } => {
                                let path_str = path.as_ref().map(|p| p.to_string_lossy().to_string());
                                let file_name = path
                                    .as_ref()
                                    .and_then(|p| p.file_name())
                                    .and_then(|n| n.to_str())
                                    .unwrap_or("文件")
                                    .to_string();
                                if success {
                                    if let Some(ref p) = path {
                                        let mut set = dl_state.recent_downloads.lock().unwrap();
                                        if set.len() > 200 {
                                            set.clear();
                                        }
                                        set.insert(p.clone());
                                    }
                                }
                                let _ = dl_handle.emit(
                                    "yq:download-event",
                                    json!({
                                        "phase": "finished",
                                        "success": success,
                                        "fileName": file_name,
                                        "path": path_str,
                                    }),
                                );
                            }
                            _ => {}
                        }
                        true
                    })
                    .build()?;

                let win_handle = handle.clone();
                let win_st = desktop_state.clone();
                win.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        let lf = win_st.locks.lock().unwrap();
                        if (lf.classroom_locked || lf.black_screen_active || lf.input_locked_active) && !lf.is_quitting {
                            api.prevent_close();
                            if let Some(w) = win_handle.get_webview_window("main") {
                                let _ = w.unminimize();
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                    }
                    WindowEvent::Focused(focused) => {
                        let _ = win_handle.emit("yq:window-focus", *focused);
                        if !focused {
                            let locked = {
                                let lf = win_st.locks.lock().unwrap();
                                (lf.classroom_locked || lf.black_screen_active || lf.input_locked_active) && !lf.is_quitting
                            };
                            if locked {
                                let wh = win_handle.clone();
                                std::thread::spawn(move || {
                                    std::thread::sleep(Duration::from_millis(150));
                                    if let Some(w) = wh.get_webview_window("main") {
                                        let _ = w.show();
                                        let _ = w.set_focus();
                                    }
                                });
                            }
                        }
                    }
                    WindowEvent::Resized(_) => {
                        if let Some(w) = win_handle.get_webview_window("main") {
                            let is_max = w.is_maximized().unwrap_or(false);
                            let _ = win_handle.emit("yq:window-maximized", is_max);
                        }
                    }
                    _ => {}
                });

                if reengage_watchdog_lock {
                    desktop_state.sync_all_layers(&handle);
                }

                Ok(())
            }
        })
        .invoke_handler(tauri::generate_handler![
            yq_get_mac,
            yq_discover_server,
            yq_probe_school_server,
            yq_get_cache_dir,
            yq_get_auto_launch,
            yq_set_auto_launch,
            yq_get_host_status,
            yq_set_classroom_lock,
            yq_set_black_screen,
            yq_set_input_lock,
            yq_execute_power_action,
            yq_get_system_guard_status,
            yq_recall_window,
            yq_window_minimize,
            yq_window_toggle_maximize,
            yq_window_is_maximized,
            yq_window_close,
            yq_window_start_dragging,
            yq_reveal_in_folder,
        ]);

    let app = builder
        .build(context)
        .expect("error while building Tauri application");

    let exit_st = state_holder.clone();
    app.run(move |_handle, event| {
        if let RunEvent::Exit = event {
            let st_opt = exit_st.lock().unwrap().take();
            if let Some(st) = st_opt {
                {
                    let mut lf = st.locks.lock().unwrap();
                    lf.is_quitting = true;
                    lf.classroom_locked = false;
                    lf.black_screen_active = false;
                    lf.input_locked_active = false;
                }
                watchdog::write_watchdog_lock_file(&st.lock_file_path(), false, true);
                st.system_guard.stop();
                st.embedded_server.stop();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        apply_classroom_lock_flags, classify_new_window_url, is_safe_reveal_path,
        resolve_initial_webview_url, should_reset_watchdog_relaunch_count,
        strip_windows_verbatim_prefix, LockFlags, NewWindowAction,
    };
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};
    use tauri::{Url, WebviewUrl};

    #[test]
    fn watchdog_boot_guard_blocks_unconfirmed_initial_unlock_and_preserves_relaunch_count() {
        let mut lf = LockFlags {
            classroom_locked: true,
            watchdog_boot_guard: true,
            watchdog_relaunch_count: 3,
            ..Default::default()
        };

        // Initial React mount fires setClassroomLock(false) without confirmed=true -> ignored!
        assert!(apply_classroom_lock_flags(&mut lf, false, None));
        assert!(lf.classroom_locked);
        assert!(lf.watchdog_boot_guard);
        assert!(!should_reset_watchdog_relaunch_count(&lf));
        assert_eq!(lf.watchdog_relaunch_count, 3);

        // Explicit confirmed=false is also ignored while boot guard is active
        assert!(apply_classroom_lock_flags(&mut lf, false, Some(false)));
        assert!(lf.classroom_locked);
        assert!(lf.watchdog_boot_guard);
        assert_eq!(lf.watchdog_relaunch_count, 3);

        // Reconnect confirming active lock clears boot guard while keeping lock & relaunch count
        assert!(apply_classroom_lock_flags(&mut lf, true, None));
        assert!(lf.classroom_locked);
        assert!(!lf.watchdog_boot_guard);
        assert!(!should_reset_watchdog_relaunch_count(&lf));
        assert_eq!(lf.watchdog_relaunch_count, 3);

        // Once boot guard is cleared, genuine teacher unlock succeeds and allows count reset
        assert!(!apply_classroom_lock_flags(&mut lf, false, None));
        assert!(!lf.classroom_locked);
        assert!(should_reset_watchdog_relaunch_count(&lf));

        // Confirmed unlock directly from boot guard clears guard and allows count reset
        let mut lf2 = LockFlags {
            classroom_locked: true,
            watchdog_boot_guard: true,
            watchdog_relaunch_count: 5,
            ..Default::default()
        };
        assert!(!apply_classroom_lock_flags(&mut lf2, false, Some(true)));
        assert!(!lf2.classroom_locked);
        assert!(!lf2.watchdog_boot_guard);
        assert!(should_reset_watchdog_relaunch_count(&lf2));
    }

    #[test]
    fn release_build_ignores_external_client_url_override() {
        match resolve_initial_webview_url("https://evil.example.com/phish", false) {
            WebviewUrl::App(p) => assert_eq!(p, PathBuf::from("index.html")),
            other => panic!("expected App(index.html) in release mode, got {other:?}"),
        }
        match resolve_initial_webview_url("http://127.0.0.1:5173", true) {
            WebviewUrl::External(u) => assert_eq!(u.as_str(), "http://127.0.0.1:5173/"),
            other => panic!("expected External url in debug mode, got {other:?}"),
        }
        match resolve_initial_webview_url("file:///C:/evil.html", true) {
            WebviewUrl::App(p) => assert_eq!(p, PathBuf::from("index.html")),
            other => panic!("non-http(s) url must fall back to App(index.html), got {other:?}"),
        }
    }

    #[test]
    fn strip_windows_verbatim_prefix_handles_local_and_unc() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\C:\Users\Lab\Downloads\kit.zip")),
            PathBuf::from(r"C:\Users\Lab\Downloads\kit.zip")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\server\share\kit.zip")),
            PathBuf::from(r"\\server\share\kit.zip")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"C:\Users\Lab\Downloads\kit.zip")),
            PathBuf::from(r"C:\Users\Lab\Downloads\kit.zip")
        );
    }

    #[test]
    fn new_window_classification_handles_showcase_print_and_external_links() {
        let lan_srv = Url::parse("http://192.168.10.20:8780").unwrap();
        assert_eq!(
            classify_new_window_url(&Url::parse("about:blank").unwrap(), 8780, Some(&lan_srv), false),
            NewWindowAction::InAppPopup
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("http://127.0.0.1:8780/showcase#/showcase?st=tok").unwrap(), 8780, None, false),
            NewWindowAction::InAppPopup
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("http://192.168.10.20:8780/api/v1/exports/portfolio/01").unwrap(), 8780, Some(&lan_srv), false),
            NewWindowAction::InAppPopup
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("http://tauri.localhost/showcase").unwrap(), 8780, None, false),
            NewWindowAction::InAppPopup
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("https://edu.arena.yuanqee.cn/master/").unwrap(), 8780, Some(&lan_srv), true),
            NewWindowAction::ExternalBrowser
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("https://edu.arena.yuanqee.cn/master/").unwrap(), 8780, Some(&lan_srv), false),
            NewWindowAction::Deny
        );
        assert_eq!(
            classify_new_window_url(&Url::parse("file:///C:/Windows/System32/cmd.exe").unwrap(), 8780, None, true),
            NewWindowAction::Deny
        );
    }

    #[test]
    fn reveal_path_validation() {
        let base = std::env::temp_dir().join(format!("yq-reveal-test-{}", std::process::id()));
        let dl_dir = base.join("dl");
        let other_dir = base.join("other");
        let _ = std::fs::create_dir_all(&dl_dir);
        let _ = std::fs::create_dir_all(&other_dir);
        let dl_file = dl_dir.join("YQ-Arena-OS-Windows-Lab-Policy-Kit.zip");
        let allowed_file = other_dir.join("kit.zip");
        std::fs::write(&dl_file, b"ok").unwrap();
        std::fs::write(&allowed_file, b"ok").unwrap();

        let mut allowed = HashSet::new();
        allowed.insert(allowed_file.clone());

        assert!(is_safe_reveal_path(&allowed_file, Some(&dl_dir), &allowed));
        assert!(is_safe_reveal_path(&dl_file, Some(&dl_dir), &allowed));
        assert!(!is_safe_reveal_path(Path::new("relative/kit.zip"), Some(&dl_dir), &allowed));
        assert!(!is_safe_reveal_path(
            &dl_dir.join("..").join("other").join("kit.zip"),
            Some(&dl_dir),
            &allowed
        ));
        assert!(!is_safe_reveal_path(
            &PathBuf::from(format!("{}bad\"name.zip", dl_dir.to_string_lossy())),
            Some(&dl_dir),
            &allowed
        ));
        assert!(!is_safe_reveal_path(
            &PathBuf::from(format!("{}bad\nname.zip", dl_dir.to_string_lossy())),
            Some(&dl_dir),
            &allowed
        ));
        let sys_path = if cfg!(windows) {
            Path::new(r"C:\Windows\System32\cmd.exe")
        } else {
            Path::new("/etc/passwd")
        };
        assert!(!is_safe_reveal_path(sys_path, Some(&dl_dir), &allowed));

        let _ = std::fs::remove_dir_all(&base);
    }
}
