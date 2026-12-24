//! Only the main webview owns the desktop session. A pending question must
//! leave the core, tabs and shutdown latch untouched until the user accepts.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

static CONFIRM: AtomicBool = AtomicBool::new(false);
static ASKED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_quit_confirmation(window: WebviewWindow, enabled: bool) {
    if window.label() == "main" {
        CONFIRM.store(enabled, Ordering::Release);
    }
}

fn should_prompt(code: Option<i32>, enabled: bool, shutting_down: bool) -> bool {
    matches!(code, None | Some(0)) && enabled && !shutting_down
}

pub fn prompt(app: &AppHandle, code: Option<i32>) -> bool {
    if !should_prompt(code, CONFIRM.load(Ordering::Acquire), super::quit_started()) {
        return false;
    }
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    ASKED.store(true, Ordering::Release);
    if let Err(error) = window.emit("atomic-confirm-quit", ()) {
        log::warn!("Could not ask for quit confirmation: {error}");
        ASKED.store(false, Ordering::Release);
    }
    true
}

#[tauri::command]
pub fn answer_quit_confirmation(app: AppHandle, window: WebviewWindow, quit: bool) {
    if window.label() == "main" && ASKED.swap(false, Ordering::AcqRel) && quit {
        super::defer_exit(&app, Some(0));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_ordinary_first_quits_can_ask() {
        assert!(should_prompt(None, true, false));
        assert!(should_prompt(Some(0), true, false));
        assert!(!should_prompt(Some(0), false, false));
        assert!(!should_prompt(Some(0), true, true));
        assert!(!should_prompt(Some(tauri::RESTART_EXIT_CODE), true, false));
        assert!(!should_prompt(Some(1), true, false));
    }
}
