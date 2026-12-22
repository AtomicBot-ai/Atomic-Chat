//! Hand URLs to the desktop's own launcher (`xdg-open`, then `gio open`).
//!
//! `tauri-plugin-opener` spawns the launcher with the app's environment and
//! discards its output. In the AppImage that environment points library and
//! plugin paths at the bundle, and AppRun may put a bundled `xdg-open` first on
//! `PATH`, so the launcher or the browser behind it can fail while the plugin
//! still reports success: a click that does nothing and logs nothing. Inside
//! the AppImage we start the launcher ourselves with the host environment;
//! everywhere else the plugin does the work, as before.

use url::Url;

/// The schemes the opener plugin allows by default.
const ALLOWED_SCHEMES: &[&str] = &["http", "https", "mailto", "tel"];

/// Open a URL in the user's default application, from Rust.
///
/// `Ok` means a launcher started, not that a browser window appeared.
pub(crate) fn open_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if crate::core::process_env::appimage_runtime_active() {
        let launchers = [
            launcher("xdg-open", &[url]),
            launcher("gio", &["open", url]),
        ];
        return spawn_first_available(launchers);
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// The webview's way to `open_url`. Limited to the schemes the opener plugin's
/// own command accepts, because message links are model-written.
#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| format!("Not a valid URL: {e}"))?;
    if !ALLOWED_SCHEMES.contains(&parsed.scheme()) {
        return Err(format!("Refusing to open a {}: link", parsed.scheme()));
    }
    // The parsed form always starts with its scheme, so it cannot be read as a
    // launcher option.
    open_url(parsed.as_str())
}

#[cfg(target_os = "linux")]
fn launcher(program: &str, args: &[&str]) -> std::process::Command {
    let mut command = std::process::Command::new(program);
    command.args(args);
    crate::core::process_env::use_host_environment(&mut command);
    command
}

/// Start the first launcher that is installed, without waiting for it: some
/// `xdg-open` back ends run until the browser exits.
#[cfg(target_os = "linux")]
fn spawn_first_available(
    launchers: impl IntoIterator<Item = std::process::Command>,
) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;

    for mut command in launchers {
        let program = command.get_program().to_string_lossy().into_owned();
        // Its own process group, so a Ctrl+C in the terminal that started the
        // app does not reach the browser.
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{program} could not start: {e}")),
        };
        // Reap it, and leave a trace when it fails. Never log the URL: sign-in
        // links carry one-time codes.
        std::thread::spawn(move || match child.wait() {
            Ok(status) if !status.success() => {
                log::warn!("{program} could not open a link: {status}")
            }
            Ok(_) => {}
            Err(e) => log::warn!("Lost track of {program}: {e}"),
        });
        return Ok(());
    }
    Err("Neither xdg-open nor gio is installed".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn refuses_schemes_the_opener_plugin_would_refuse() {
        for url in ["file:///etc/passwd", "javascript:alert(1)", "smb://host/x"] {
            let error = open_external_url(url.into()).await.unwrap_err();
            assert!(error.starts_with("Refusing to open"), "{url}: {error}");
        }
        for url in ["", "--help", "/etc/passwd"] {
            let error = open_external_url(url.into()).await.unwrap_err();
            assert!(error.starts_with("Not a valid URL"), "{url}: {error}");
        }
    }

    #[cfg(target_os = "linux")]
    mod linux {
        use super::*;
        use std::os::unix::fs::PermissionsExt;
        use std::path::Path;
        use std::process::Command;
        use std::time::{Duration, Instant};

        fn script(path: &Path, body: &str) {
            std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        fn read_when_written(path: &Path) -> String {
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                match std::fs::read_to_string(path) {
                    Ok(text) if text.ends_with('\n') => return text,
                    _ if Instant::now() > deadline => panic!("the launcher never ran"),
                    _ => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        }

        #[test]
        fn falls_back_when_the_first_launcher_is_missing() {
            let dir = tempfile::tempdir().unwrap();
            let seen = dir.path().join("seen");
            let second = dir.path().join("second");
            script(&second, &format!("echo \"$1\" > '{}'", seen.display()));

            let mut fallback = Command::new(&second);
            fallback.arg("https://example.com/a?b=1&c=2");
            spawn_first_available([Command::new(dir.path().join("missing")), fallback]).unwrap();

            assert_eq!(read_when_written(&seen), "https://example.com/a?b=1&c=2\n");
        }

        #[test]
        fn reports_when_no_launcher_is_installed() {
            let dir = tempfile::tempdir().unwrap();
            let error =
                spawn_first_available([Command::new(dir.path().join("missing"))]).unwrap_err();
            assert!(error.contains("xdg-open"), "{error}");
        }
    }
}
