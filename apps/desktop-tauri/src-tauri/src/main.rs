#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|a| a == "--watchdog-mode") {
        yq_arena_desktop_lib::run_watchdog_cli(&args);
        return;
    }

    // Redirect WebView2 user data outside 机房还原卡 protected system partition if requested
    let cache_dir = args
        .iter()
        .find_map(|a| a.strip_prefix("--cache-dir=").map(|s| s.to_string()))
        .or_else(|| std::env::var("YQ_CACHE_DIR").ok())
        .unwrap_or_default();
    if !cache_dir.trim().is_empty() {
        let path = std::path::PathBuf::from(cache_dir.trim());
        if std::fs::create_dir_all(&path).is_ok() {
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &path);
        }
    }

    yq_arena_desktop_lib::run(args);
}
