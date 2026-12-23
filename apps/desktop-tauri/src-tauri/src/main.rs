#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|a| a == "--watchdog-mode") {
        yq_arena_desktop_lib::run_watchdog_cli(&args);
        return;
    }

    yq_arena_desktop_lib::run(args);
}
