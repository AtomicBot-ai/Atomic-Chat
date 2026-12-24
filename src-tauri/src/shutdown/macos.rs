//! AppKit can terminate directly from the Dock without sending Tauri an ExitRequested event.
use std::sync::OnceLock;
use tauri::AppHandle;

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn atomic_install_quit_handler(request: extern "C" fn() -> i32) -> bool;
    fn atomic_finish_quit(code: i32, exit: extern "C" fn(i32));
}

pub fn install(app: &AppHandle) {
    APP.get_or_init(|| app.clone());
    // Setup runs on the main thread after Tao has installed its application delegate.
    if !unsafe { atomic_install_quit_handler(request) } {
        log::warn!("Could not install the macOS quit handler");
    }
}

extern "C" fn request() -> i32 {
    let app = APP.get().expect("quit handler installed");
    // Cancel AppKit's termination loop while the webview asks the question.
    // On approval the regular Tauri shutdown path starts a fresh exit.
    if super::window::prompt(app, None) {
        return -1;
    }
    i32::from(super::defer_exit(app, None))
}

pub fn finish(code: i32) {
    // The shim replies on the AppKit run loop, including while a native quit is pending.
    unsafe { atomic_finish_quit(code, exit) }
}

extern "C" fn exit(code: i32) {
    APP.get().expect("quit handler installed").exit(code);
}

#[cfg(test)]
mod tests {
    use std::{path::Path, process::Command};

    #[test]
    fn native_quit_replies_in_modal_mode_and_preserves_a_tauri_exit_code() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/shutdown");
        let dir = tempfile::tempdir().unwrap();
        let executable = dir.path().join("termination-fixture");
        let compile = Command::new("xcrun")
            .args([
                "clang",
                "-fobjc-arc",
                "-fblocks",
                "-framework",
                "AppKit",
                "-framework",
                "CoreFoundation",
            ])
            .arg(source.join("tests/termination.m"))
            .arg("-o")
            .arg(&executable)
            .status()
            .unwrap();
        assert!(compile.success());
        assert!(Command::new(executable).status().unwrap().success());
    }
}
