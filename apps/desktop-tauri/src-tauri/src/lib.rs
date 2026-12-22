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
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use system_guard::{SystemGuardController, SystemGuardStatus};
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub fn run_watchdog_cli(args: &[String]) {
    watchdog::run_watchdog_mode(args);
}

#[derive(Default)]
struct LockFlags {
    classroom_locked: bool,
    black_screen_active: bool,
    black_screen_message: String,
    input_locked_active: bool,
    is_quitting: bool,
    watchdog_spawned: bool,
}

struct DesktopState {
    user_data_dir: PathBuf,
    exec_path: String,
    is_packaged: bool,
    launched_at_login: bool,
    custom_cache_dir: String,
    configured_server_url: String,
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
        if lf.watchdog_spawned || !(lf.classroom_locked || lf.black_screen_active || lf.input_locked_active) {
            return;
        }
        let lock_file = self.lock_file_path();
        let mut cmd = Command::new(&self.exec_path);
        cmd.arg("--watchdog-mode")
            .arg(format!("--monitor-pid={}", std::process::id()))
            .arg(format!("--lock-file={}", lock_file.to_string_lossy()))
            .arg(format!("--client-exec={}", self.exec_path));
        if !self.configured_server_url.is_empty() {
            cmd.arg(format!("--client-arg=--server-url={}", self.configured_server_url));
        }
        if !self.custom_cache_dir.is_empty() {
            cmd.arg(format!("--client-arg=--cache-dir={}", self.custom_cache_dir));
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if cmd.spawn().is_ok() {
            lf.watchdog_spawned = true;
        }
    }

    fn sync_all_layers(&self, app: &AppHandle) {
        let (classroom, black, msg, input) = {
            let lf = self.locks.lock().unwrap();
            (lf.classroom_locked, lf.black_screen_active, lf.black_screen_message.clone(), lf.input_locked_active)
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
        self.system_guard.set_state(classroom, input, black, &msg);
        watchdog::write_watchdog_lock_file(&self.lock_file_path(), any_hard_lock, false);
        if any_hard_lock {
            self.ensure_watchdog();
        }
    }

    fn guard_status(&self) -> SystemGuardStatus {
        let lf = self.locks.lock().unwrap();
        self.system_guard.get_status(lf.classroom_locked, lf.watchdog_spawned)
    }
}

async fn probe_http_discovery(base_url: &str, timeout_ms: u64) -> Option<Value> {
    let clean = normalize_http_url(base_url);
    if clean.is_empty() {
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
    let serial = data.get("server_serial")?.as_str()?;
    let port: u16 = reqwest::Url::parse(&clean).ok().and_then(|u| u.port()).unwrap_or(80);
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
    if state.embedded_server.get_mode() == "host" {
        let local_url = format!("http://127.0.0.1:{}", state.embedded_server.port());
        if let Some(found) = probe_http_discovery(&local_url, 1000).await {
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
        return Ok(Some(resp));
    }
    let mut fallbacks = Vec::new();
    if !state.configured_server_url.is_empty() {
        fallbacks.push(state.configured_server_url.clone());
    }
    fallbacks.push("http://127.0.0.1:8780".to_string());
    for f in fallbacks {
        if let Some(ok) = probe_http_discovery(&f, 1200).await {
            return Ok(Some(ok));
        }
    }
    Ok(None)
}

#[tauri::command]
fn yq_get_cache_dir(state: State<'_, Arc<DesktopState>>) -> String {
    state.user_data_dir.to_string_lossy().to_string()
}

#[tauri::command]
fn yq_get_auto_launch(state: State<'_, Arc<DesktopState>>) -> AutoLaunchState {
    get_auto_launch_state(&state.exec_path, state.is_packaged, state.launched_at_login)
}

#[tauri::command]
fn yq_set_auto_launch(state: State<'_, Arc<DesktopState>>, enabled: bool) -> AutoLaunchState {
    set_auto_launch_state(
        enabled,
        &state.exec_path,
        state.is_packaged,
        state.launched_at_login,
        &state.custom_cache_dir,
        &state.configured_server_url,
    )
}

#[tauri::command]
async fn yq_get_host_status(state: State<'_, Arc<DesktopState>>) -> Result<HostStatus, String> {
    Ok(state.embedded_server.get_status().await)
}

#[tauri::command]
async fn yq_set_deployment_mode(
    state: State<'_, Arc<DesktopState>>,
    mode: String,
) -> Result<HostStatus, String> {
    Ok(state.embedded_server.set_deployment_mode(&mode).await)
}

#[tauri::command]
fn yq_set_classroom_lock(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    locked: bool,
) -> Value {
    state.locks.lock().unwrap().classroom_locked = locked;
    state.sync_all_layers(&app);
    let _ = app.emit("yq:classroom-lock-changed", locked);
    json!({ "locked": locked, "guard": state.guard_status() })
}

#[tauri::command]
fn yq_set_black_screen(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    enabled: bool,
    message: Option<String>,
) -> Value {
    {
        let mut lf = state.locks.lock().unwrap();
        lf.black_screen_active = enabled;
        lf.black_screen_message = message.unwrap_or_default();
    }
    state.sync_all_layers(&app);
    json!({ "enabled": enabled, "guard": state.guard_status() })
}

#[tauri::command]
fn yq_set_input_lock(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    locked: bool,
) -> Value {
    state.locks.lock().unwrap().input_locked_active = locked;
    state.sync_all_layers(&app);
    json!({ "locked": locked, "guard": state.guard_status() })
}

#[tauri::command]
fn yq_execute_power_action(
    state: State<'_, Arc<DesktopState>>,
    mode: String,
    delay_s: Option<i64>,
) -> Value {
    state.system_guard.execute_power(&mode, delay_s.unwrap_or(10))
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
    let locked = state.locks.lock().unwrap().classroom_locked;
    if !locked {
        let _ = win.set_always_on_top(true);
        let win_clone = win.clone();
        let st_clone = state.inner().clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600));
            if !st_clone.locks.lock().unwrap().classroom_locked {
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
fn yq_window_toggle_maximize(app: AppHandle) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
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
    allowed.contains(candidate) || download_dir.is_some_and(|dl| candidate.starts_with(dl))
}

#[tauri::command]
fn yq_reveal_in_folder(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    path: String,
) -> Value {
    let raw = path.trim();
    if raw.is_empty() {
        return json!({ "ok": false, "message": "路径为空" });
    }
    let candidate = PathBuf::from(raw);
    let dl_dir = app.path().download_dir().ok();
    let target = {
        let allowed = state.recent_downloads.lock().unwrap();
        if !is_safe_reveal_path(&candidate, dl_dir.as_deref(), &allowed) {
            return json!({ "ok": false, "message": "不允许访问该路径" });
        }
        if candidate.exists() {
            candidate
        } else if let Some(parent) = candidate.parent() {
            if parent.exists() && is_safe_reveal_path(parent, dl_dir.as_deref(), &allowed) {
                parent.to_path_buf()
            } else {
                return json!({ "ok": false, "message": "文件不存在或已被移动" });
            }
        } else {
            return json!({ "ok": false, "message": "文件不存在或已被移动" });
        }
    };

    #[cfg(windows)]
    let ok = {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("explorer.exe");
        if target.is_file() {
            cmd.raw_arg(format!("/select,\"{}\"", target.to_string_lossy()));
        } else {
            cmd.arg(&target);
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
fn yq_window_start_dragging(app: AppHandle) -> Value {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.start_dragging();
    }
    json!({ "ok": true })
}

pub fn run(args: Vec<String>) {
    let configured_server_url = normalize_http_url(&{
        let a = get_cli_arg_value(&args, "--server-url=");
        if !a.is_empty() { a } else { std::env::var("YQ_SERVER_URL").unwrap_or_default() }
    });
    let configured_client_url = normalize_http_url(&{
        let a = get_cli_arg_value(&args, "--client-url=");
        if !a.is_empty() { a } else { std::env::var("YQ_CLIENT_URL").unwrap_or_default() }
    });
    let custom_cache_dir = {
        let a = get_cli_arg_value(&args, "--cache-dir=");
        if !a.is_empty() { a } else { std::env::var("YQ_CACHE_DIR").unwrap_or_default() }
    };
    let cli_mode = get_cli_arg_value(&args, "--mode=");
    let cli_data_dir = get_cli_arg_value(&args, "--data-dir=");
    let demo_flag = args.iter().any(|a| a == "--demo");
    let launched_at_login = is_launched_at_login(&args);
    let port: u16 = std::env::var("PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(8780);
    let exec_path = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let is_packaged = !cfg!(debug_assertions);

    let app_handle_holder: Arc<Mutex<Option<AppHandle>>> = Arc::new(Mutex::new(None));
    let state_holder: Arc<Mutex<Option<Arc<DesktopState>>>> = Arc::new(Mutex::new(None));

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
            move |app| {
                let handle = app.handle().clone();
                *app_holder.lock().unwrap() = Some(handle.clone());

                let user_data_dir = if !custom_cache_dir.is_empty() {
                    PathBuf::from(&custom_cache_dir)
                } else {
                    app.path()
                        .app_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir().join("yq-arena-edu"))
                };
                let _ = std::fs::create_dir_all(&user_data_dir);

                let resource_dir = app.path().resource_dir().ok();
                let guard_app = handle.clone();
                let guard_st_holder = st_holder.clone();
                let system_guard = Arc::new(SystemGuardController::new(
                    resource_dir.as_ref(),
                    Arc::new(move |ev: Value| {
                        if ev.get("event").and_then(|v| v.as_str()) == Some("emergency_unlock") {
                            if let Some(st) = guard_st_holder.lock().unwrap().as_ref() {
                                {
                                    let mut lf = st.locks.lock().unwrap();
                                    lf.classroom_locked = false;
                                    lf.black_screen_active = false;
                                    lf.input_locked_active = false;
                                }
                                st.sync_all_layers(&guard_app);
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
                    &cli_mode,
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
                    user_data_dir,
                    exec_path: exec_path.clone(),
                    is_packaged,
                    launched_at_login,
                    custom_cache_dir: custom_cache_dir.clone(),
                    configured_server_url: configured_server_url.clone(),
                    embedded_server,
                    system_guard,
                    locks: Mutex::new(LockFlags::default()),
                    recent_downloads: Mutex::new(HashSet::new()),
                });
                *st_holder.lock().unwrap() = Some(desktop_state.clone());
                app.manage(desktop_state.clone());

                let boot_json = json!({
                    "isPackaged": is_packaged,
                    "launchedAtLogin": launched_at_login,
                    "platform": "win32",
                    "defaultServerUrl": configured_server_url,
                });
                let init_js = format!("window.__YQ_TAURI_BOOT__ = {boot_json};");

                let url = if !configured_client_url.is_empty() {
                    WebviewUrl::External(configured_client_url.parse().expect("valid client URL"))
                } else {
                    WebviewUrl::App("index.html".into())
                };

                let dl_handle = handle.clone();
                let dl_state = desktop_state.clone();
                let win = WebviewWindowBuilder::new(app, "main", url)
                    .title("YQ Arena 具身智能教育实训平台")
                    .inner_size(1366.0, 820.0)
                    .min_inner_size(1024.0, 680.0)
                    .decorations(false)
                    .shadow(true)
                    .center()
                    .background_color(tauri::window::Color(243, 246, 250, 255))
                    .initialization_script(&init_js)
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

                Ok(())
            }
        })
        .invoke_handler(tauri::generate_handler![
            yq_get_mac,
            yq_discover_server,
            yq_get_cache_dir,
            yq_get_auto_launch,
            yq_set_auto_launch,
            yq_get_host_status,
            yq_set_deployment_mode,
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
        .build(tauri::generate_context!())
        .expect("error while building Tauri application");

    let exit_st = state_holder.clone();
    app.run(move |_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(st) = exit_st.lock().unwrap().as_ref() {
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
    use super::is_safe_reveal_path;
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};

    #[test]
    fn reveal_path_validation() {
        let dl_dir = std::env::temp_dir().join("yq-reveal-dl");
        let allowed_file = std::env::temp_dir().join("yq-reveal-other").join("kit.zip");
        let mut allowed = HashSet::new();
        allowed.insert(allowed_file.clone());

        assert!(is_safe_reveal_path(&allowed_file, Some(&dl_dir), &allowed));
        assert!(is_safe_reveal_path(
            &dl_dir.join("YQ-Arena-OS-Windows-Lab-Policy-Kit.zip"),
            Some(&dl_dir),
            &allowed
        ));
        assert!(!is_safe_reveal_path(Path::new("relative/kit.zip"), Some(&dl_dir), &allowed));
        assert!(!is_safe_reveal_path(
            &dl_dir.join("..").join("escape.zip"),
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
    }
}
