use serde::Serialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::io::AsRawHandle;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
struct GuardJobObject(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
unsafe impl Send for GuardJobObject {}
#[cfg(windows)]
unsafe impl Sync for GuardJobObject {}

#[cfg(windows)]
impl GuardJobObject {
    fn create_kill_on_close() -> Option<Self> {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                CloseHandle(job);
                return None;
            }
            Some(Self(job))
        }
    }

    fn assign(&self, child: &Child) -> bool {
        use windows_sys::Win32::Foundation::HANDLE;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        unsafe {
            let proc_handle = child.as_raw_handle() as HANDLE;
            let ok = AssignProcessToJobObject(self.0, proc_handle);
            if ok == 0 {
                eprintln!("warning: AssignProcessToJobObject failed for yq-system-guard child");
                return false;
            }
            true
        }
    }
}

#[cfg(windows)]
impl Drop for GuardJobObject {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        unsafe {
            if !self.0.is_null() {
                CloseHandle(self.0);
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyStatus {
    pub supported: bool,
    pub task_mgr_disabled: bool,
    pub win_keys_disabled: bool,
    pub kiosk_policy_active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemGuardStatus {
    pub supported: bool,
    pub native_helper_available: bool,
    pub helper_running: bool,
    pub keys_locked: bool,
    pub input_locked: bool,
    pub black_screen: bool,
    pub kb_hook_active: bool,
    pub mouse_hook_active: bool,
    pub elevated: bool,
    pub monitors: i64,
    pub policy: PolicyStatus,
    pub classroom_locked: bool,
    pub watchdog_active: bool,
}

#[derive(Default)]
struct GuardInner {
    generation: u64,
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    keys_locked: bool,
    input_locked: bool,
    black_screen: bool,
    message: String,
    kb_hook: bool,
    mouse_hook: bool,
    elevated: bool,
    monitors: i64,
}

pub struct SystemGuardController {
    exe_path: Option<PathBuf>,
    #[cfg(windows)]
    job: Option<GuardJobObject>,
    inner: Arc<Mutex<GuardInner>>,
    on_event: Arc<dyn Fn(Value) + Send + Sync>,
}

pub fn resolve_native_guard_path(resource_dir: Option<&PathBuf>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(rd) = resource_dir {
        candidates.push(rd.join("resources").join("native").join("yq-system-guard.exe"));
        candidates.push(rd.join("native").join("yq-system-guard.exe"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("native").join("yq-system-guard.exe"));
            candidates.push(dir.join("native").join("yq-system-guard.exe"));
        }
    }
    if cfg!(debug_assertions) {
        candidates.push(PathBuf::from("apps/desktop-tauri/src-tauri/resources/native/yq-system-guard.exe"));
    }
    candidates.into_iter().find(|p| p.exists())
}

#[cfg(windows)]
fn query_reg_dword(hive: winreg::HKEY, subkey: &str, value_name: &str) -> Option<u32> {
    use winreg::RegKey;
    RegKey::predef(hive).open_subkey(subkey).ok()?.get_value(value_name).ok()
}

pub fn detect_windows_policy_status() -> PolicyStatus {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        let tm_hkcu = query_reg_dword(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Policies\System", "DisableTaskMgr");
        let tm_hklm = query_reg_dword(HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Policies\System", "DisableTaskMgr");
        let wk_hkcu = query_reg_dword(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoWinKeys");
        let wk_hklm = query_reg_dword(HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoWinKeys");
        let task_mgr_disabled = tm_hkcu == Some(1) || tm_hklm == Some(1);
        let win_keys_disabled = wk_hkcu == Some(1) || wk_hklm == Some(1);
        PolicyStatus {
            supported: true,
            task_mgr_disabled,
            win_keys_disabled,
            kiosk_policy_active: task_mgr_disabled || win_keys_disabled,
        }
    }
    #[cfg(not(windows))]
    {
        PolicyStatus {
            supported: false,
            task_mgr_disabled: false,
            win_keys_disabled: false,
            kiosk_policy_active: false,
        }
    }
}

impl SystemGuardController {
    pub fn new(resource_dir: Option<&PathBuf>, on_event: Arc<dyn Fn(Value) + Send + Sync>) -> Self {
        Self {
            exe_path: if cfg!(windows) { resolve_native_guard_path(resource_dir) } else { None },
            #[cfg(windows)]
            job: GuardJobObject::create_kill_on_close(),
            inner: Arc::new(Mutex::new(GuardInner { monitors: 1, ..Default::default() })),
            on_event,
        }
    }

    fn ensure_running(&self) -> bool {
        let Some(ref exe) = self.exe_path else { return false };
        let mut g = self.inner.lock().unwrap();
        if let Some(ref mut ch) = g.child {
            if matches!(ch.try_wait(), Ok(None)) {
                return true;
            }
            g.child = None;
            g.stdin = None;
        }
        let mut cmd = Command::new(exe);
        cmd.arg(format!("--parent-pid={}", std::process::id()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let Ok(mut child) = cmd.spawn() else {
            return false;
        };
        #[cfg(windows)]
        if let Some(ref job) = self.job {
            let _ = job.assign(&child);
        }
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        g.generation = g.generation.wrapping_add(1);
        let generation = g.generation;
        g.child = Some(child);
        g.stdin = stdin;
        drop(g);

        if let Some(out) = stdout {
            let inner = self.inner.clone();
            let cb = self.on_event.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    if line.trim().is_empty() {
                        continue;
                    }
                    if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                        let is_current = {
                            let mut st = inner.lock().unwrap();
                            if st.generation != generation {
                                false
                            } else {
                                if let Some(v) = msg.get("keys_locked").and_then(|x| x.as_bool()) { st.keys_locked = v; }
                                if let Some(v) = msg.get("input_locked").and_then(|x| x.as_bool()) { st.input_locked = v; }
                                if let Some(v) = msg.get("black_screen").and_then(|x| x.as_bool()) { st.black_screen = v; }
                                if let Some(v) = msg.get("kb_hook").and_then(|x| x.as_bool()) { st.kb_hook = v; }
                                if let Some(v) = msg.get("mouse_hook").and_then(|x| x.as_bool()) { st.mouse_hook = v; }
                                if let Some(v) = msg.get("elevated").and_then(|x| x.as_bool()) { st.elevated = v; }
                                if let Some(v) = msg.get("monitors").and_then(|x| x.as_i64()) { st.monitors = v; }
                                true
                            }
                        };
                        if is_current {
                            cb(msg);
                        }
                    }
                }
                let mut st = inner.lock().unwrap();
                if st.generation == generation {
                    st.kb_hook = false;
                    st.mouse_hook = false;
                    st.child = None;
                    st.stdin = None;
                }
            });
        }
        true
    }

    fn send_cmd(&self, cmd: &Value) -> bool {
        if !self.ensure_running() {
            return false;
        }
        let mut g = self.inner.lock().unwrap();
        let Some(ref mut stdin) = g.stdin else { return false };
        let line = format!("{cmd}\n");
        stdin.write_all(line.as_bytes()).is_ok() && stdin.flush().is_ok()
    }

    pub fn set_state(&self, keys_locked: bool, input_locked: bool, black_screen: bool, message: &str) -> Result<(), String> {
        let should_send = {
            let g = self.inner.lock().unwrap();
            keys_locked || input_locked || black_screen || g.child.is_some()
        };
        if should_send {
            let payload = json!({
                "cmd": "set_state",
                "lock_keys": keys_locked,
                "input_locked": input_locked,
                "black_screen": black_screen,
                "message": message,
            });
            if !self.send_cmd(&payload) {
                eprintln!("error: failed to send set_state command to yq-system-guard helper");
                return Err("无法向 Windows 底层守护进程下发锁定状态".to_string());
            }
        }
        let mut g = self.inner.lock().unwrap();
        g.keys_locked = keys_locked;
        g.input_locked = input_locked;
        g.black_screen = black_screen;
        g.message = message.to_string();
        Ok(())
    }

    pub fn execute_power(&self, mode: &str, delay_s: i64) -> Value {
        if !matches!(mode, "reboot" | "shutdown" | "cancel") {
            return json!({ "ok": false, "error": "unsupported_power_mode" });
        }
        let clamped = delay_s.clamp(5, 300);
        let ok = self.send_cmd(&json!({ "cmd": "power", "mode": mode, "delay_s": clamped }));
        json!({ "ok": ok, "mode": mode, "delay_s": clamped, "dry_run": false })
    }

    pub fn get_status(&self, classroom_locked: bool, watchdog_active: bool) -> SystemGuardStatus {
        let mut g = self.inner.lock().unwrap();
        let helper_running = g.child.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None)));
        SystemGuardStatus {
            supported: cfg!(windows),
            native_helper_available: self.exe_path.is_some(),
            helper_running,
            keys_locked: g.keys_locked,
            input_locked: g.input_locked,
            black_screen: g.black_screen,
            kb_hook_active: g.kb_hook,
            mouse_hook_active: g.mouse_hook,
            elevated: g.elevated,
            monitors: g.monitors,
            policy: detect_windows_policy_status(),
            classroom_locked,
            watchdog_active,
        }
    }

    pub fn stop(&self) {
        let (stdin_opt, child_opt) = {
            let mut g = self.inner.lock().unwrap();
            g.generation = g.generation.wrapping_add(1);
            g.keys_locked = false;
            g.input_locked = false;
            g.black_screen = false;
            g.kb_hook = false;
            g.mouse_hook = false;
            (g.stdin.take(), g.child.take())
        };
        if let Some(mut stdin) = stdin_opt {
            let _ = stdin.write_all(b"{\"cmd\":\"quit\"}\n");
            let _ = stdin.flush();
            drop(stdin);
        }
        if let Some(mut child) = child_opt {
            let deadline = Instant::now() + Duration::from_millis(450);
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) if Instant::now() < deadline => {
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    _ => break,
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
