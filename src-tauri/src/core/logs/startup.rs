use std::path::Path;
use tauri::{AppHandle, Runtime};
use tauri_plugin_log::{Builder, Target, TargetKind};

fn builder(log_dir: Option<&Path>) -> Builder {
    // The plugin's defaults are 40 KB per file with
    // `RotationStrategy::KeepOne`, and `KeepOne` does not archive
    // anything — it `remove_file`s `app.log` and starts over. At
    // `Debug` (where `reqwest` / `hyper` alone produce a line per
    // connection) that budget is spent in minutes, so a bug report
    // filed even shortly after an incident carried none of it, and the
    // file appeared to erase itself while the app was still running.
    // 10 MB across 5 generations covers a long session, and the noisy
    // HTTP crates are dropped to `warn` so app-level events aren't
    // pushed out by transport chatter.
    const LOG_MAX_FILE_SIZE: u128 = 10 * 1024 * 1024;
    const LOG_GENERATIONS: usize = 5;
    let log_builder = Builder::default();
    // UTC set explicitly, not inherited from the plugin's default: the time format is
    // shared with the core's `core.log`, and the Logs window merges the two files by it.
    // The line format is set after `timezone_strategy`, which installs a format of its
    // own with the level and target columns swapped. Mobile keeps the plugin's own.
    #[cfg(desktop)]
    let log_builder = log_builder
        .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseUtc)
        .format(|out, message, record| {
            out.finish(format_args!(
                "{}{message}",
                super::line_header(chrono::Utc::now(), record.target(), record.level())
            ))
        });
    let log_builder = log_builder
        .level(log::LevelFilter::Debug)
        .level_for("reqwest", log::LevelFilter::Warn)
        .level_for("hyper", log::LevelFilter::Warn)
        .level_for("hyper_util", log::LevelFilter::Warn)
        .level_for("rustls", log::LevelFilter::Warn)
        .level_for("h2", log::LevelFilter::Warn)
        .max_file_size(LOG_MAX_FILE_SIZE)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(
            LOG_GENERATIONS,
        ))
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::Webview),
        ]);

    match log_dir {
        Some(dir) => log_builder.target(Target::new(TargetKind::Folder {
            path: dir.to_owned(),
            file_name: Some("app".into()),
        })),
        None => log_builder,
    }
}

#[cfg(desktop)]
struct DesktopLogger<R: Runtime> {
    plugin: tauri::plugin::TauriPlugin<R>,
    max_level: log::LevelFilter,
    logger: Box<dyn log::Log>,
    file_path: Option<std::path::PathBuf>,
}

#[cfg(desktop)]
fn desktop_logger<R: Runtime>(
    app: &AppHandle<R>,
    dir: &Path,
) -> Result<DesktopLogger<R>, tauri_plugin_log::Error> {
    let path = dir.join("app.log");
    let (parts, file_path) = match builder(Some(dir)).split(app) {
        Ok(parts) => (parts, Some(path)),
        Err(tauri_plugin_log::Error::Io(error)) => {
            eprintln!("Cannot initialize file logging at {}: {error}. Continuing with stdout and webview logging.", path.display());
            (builder(None).split(app)?, None)
        }
        Err(error) => return Err(error),
    };
    let (plugin, max_level, logger) = parts;
    Ok(DesktopLogger {
        plugin,
        max_level,
        logger,
        file_path,
    })
}

pub(crate) fn setup<R: Runtime>(
    app: &AppHandle<R>,
    log_dir: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(desktop)]
    {
        let desktop = desktop_logger(app, log_dir)?;
        let _ = log::set_boxed_logger(crate::core::telemetry::wrap_logger(desktop.logger));
        log::set_max_level(desktop.max_level);
        app.plugin(desktop.plugin)?;
        if let Some(path) = desktop.file_path {
            crate::core::telemetry::set_log_path(path);
        }
    }
    #[cfg(mobile)]
    app.plugin(builder(Some(log_dir)).build())?;
    Ok(())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use std::fs;

    #[cfg(unix)]
    #[test]
    fn permission_denied_on_an_existing_log_preserves_it() {
        use std::os::unix::fs::PermissionsExt;

        let data = tempfile::tempdir().unwrap();
        let file = data.path().join("app.log");
        fs::write(&file, "previous session").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o400)).unwrap();
        match fs::OpenOptions::new().append(true).open(&file) {
            Ok(_) => return, // A privileged runner can write a read-only file.
            Err(error) => assert_eq!(error.kind(), std::io::ErrorKind::PermissionDenied),
        }

        let app = tauri::test::mock_app();
        let fallback = desktop_logger(app.handle(), data.path()).unwrap();
        assert!(fallback.file_path.is_none());
        assert_eq!(fs::read_to_string(file).unwrap(), "previous session");
    }

    #[test]
    fn unavailable_log_file_allows_startup_and_a_later_launch_retries_it() {
        let app = tauri::test::mock_app();
        let data = tempfile::tempdir().unwrap();
        let dir = data.path().join("logs");
        let file = dir.join("app.log");
        // Even a privileged test runner cannot open a directory for append.
        fs::create_dir_all(&file).unwrap();
        let fallback = desktop_logger(app.handle(), &dir).unwrap();
        assert!(fallback.file_path.is_none());
        app.handle().plugin(fallback.plugin).unwrap();

        fs::remove_dir(&file).unwrap();
        let restored = desktop_logger(app.handle(), &dir).unwrap();
        assert_eq!(restored.file_path.as_deref(), Some(file.as_path()));
        assert!(file.is_file());
    }
}
