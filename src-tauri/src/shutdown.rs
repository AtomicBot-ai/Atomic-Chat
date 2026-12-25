use crate::core::{mcp::helpers::background_cleanup_mcp_servers, state::AppState};
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::OnceCell;

#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(desktop)]
pub mod window;

#[derive(Default)]
struct Shutdown {
    #[cfg(desktop)]
    announced: std::sync::atomic::AtomicBool,
    cleanup: OnceCell<()>,
}

static SHUTDOWN: Shutdown = Shutdown {
    #[cfg(desktop)]
    announced: std::sync::atomic::AtomicBool::new(false),
    cleanup: OnceCell::const_new(),
};

pub fn completed() -> bool {
    SHUTDOWN.cleanup.initialized()
}

pub async fn cleanup<R: Runtime>(app: &AppHandle<R>) {
    SHUTDOWN
        .cleanup
        .get_or_init(|| async {
            #[cfg(desktop)]
            {
                use crate::core::{atomic_core, pi_agent};

                log::info!("Stopping pi sessions before exit");
                pi_agent::kill_all(&app.state::<pi_agent::PiAgentState>()).await;
                log::info!("Stopping app-owned core before exit");
                atomic_core::commands::shutdown(app).await;
            }

            let state = app.state::<AppState>();
            if state.background_cleanup_handle.lock().await.is_some() {
                return;
            }
            #[cfg(mobile)]
            if let Err(e) =
                crate::core::server::proxy::stop_server(state.server_handle.clone()).await
            {
                log::warn!("Local API Server shutdown failed: {e}");
            }

            log::info!("Stopping MCP servers before exit");
            let cleanup = background_cleanup_mcp_servers(app, &state);
            if tokio::time::timeout(std::time::Duration::from_secs(10), cleanup)
                .await
                .is_err()
            {
                log::warn!("MCP cleanup timed out after 10 seconds");
            }
            log::info!("App cleanup completed");
        })
        .await;
}

#[cfg(desktop)]
impl Shutdown {
    // All ordinary requests stay vetoed until cleanup publishes completion. Only the
    // first request starts work. Tauri makes restart requests non-vetoable.
    fn defer(&self, code: Option<i32>, start: impl FnOnce()) -> bool {
        if code == Some(tauri::RESTART_EXIT_CODE) || self.cleanup.initialized() {
            return false;
        }
        if !self
            .announced
            .swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            start();
        }
        true
    }
}

#[cfg(desktop)]
pub fn quit_started() -> bool {
    SHUTDOWN.announced.load(std::sync::atomic::Ordering::SeqCst)
}

#[cfg(desktop)]
fn announce<R: Runtime>(app: &AppHandle<R>) {
    use tauri::Emitter;

    crate::core::atomic_core::commands::begin_shutdown(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("app-shutting-down", ());
        let _ = window.hide();
    }
}

#[cfg(desktop)]
pub fn announce_fallback<R: Runtime>(app: &AppHandle<R>) {
    if !SHUTDOWN
        .announced
        .swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        announce(app);
    }
}

#[cfg(desktop)]
pub fn defer_exit<R: Runtime>(app: &AppHandle<R>, code: Option<i32>) -> bool {
    SHUTDOWN.defer(code, || {
        announce(app);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            // Give the webview time to flush the analytics queue.
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            cleanup(&app).await;
            let code = code.unwrap_or(0);
            #[cfg(target_os = "macos")]
            macos::finish(code);
            #[cfg(not(target_os = "macos"))]
            app.exit(code);
        });
    })
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn repeated_quits_wait_for_the_original_cleanup() {
        let state = Shutdown::default();
        let mut starts = 0;
        assert!(!state.defer(Some(tauri::RESTART_EXIT_CODE), || starts += 1));
        assert!(state.defer(None, || starts += 1));
        let (done, pending) = tokio::sync::oneshot::channel::<()>();
        let mut cleanup = Box::pin(
            state
                .cleanup
                .get_or_init(|| async { pending.await.unwrap() }),
        );
        assert!(futures::poll!(&mut cleanup).is_pending());
        assert!(state.defer(Some(0), || starts += 1));
        assert_eq!(starts, 1);
        done.send(()).unwrap();
        cleanup.await;
        assert!(!state.defer(Some(0), || starts += 1));
        assert_eq!(starts, 1);
    }
}
