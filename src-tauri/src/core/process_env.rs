//! Environment cleanup for host executables spawned by the packaged app.
//!
//! AppRun injects library and plugin paths so Atomic Chat can load files from
//! its AppImage. Those paths are correct for the app and inference sidecars
//! deliberately launched inside its runtime, but not for host executables such
//! as `curl`, terminal emulators, or MCP servers: they can otherwise combine
//! Fedora's binaries with Ubuntu's bundled OpenSSL. Call these helpers only at
//! boundaries that intentionally launch a host executable.

#[cfg(any(target_os = "linux", test))]
pub(crate) const APPIMAGE_RUNTIME_ENV_VARS: &[&str] = &[
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "GDK_PIXBUF_MODULE_FILE",
    "GDK_PIXBUF_MODULEDIR",
    "GIO_EXTRA_MODULES",
    "GIO_MODULE_DIR",
    "GSETTINGS_SCHEMA_DIR",
    "GST_PLUGIN_PATH_1_0",
    "GST_PLUGIN_SCANNER",
    "GST_PLUGIN_SCANNER_1_0",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PTP_HELPER_1_0",
    "GST_REGISTRY_1_0",
    "GST_REGISTRY_REUSE_PLUGIN_SCANNER",
    "GTK_DATA_PREFIX",
    "GTK_EXE_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GTK_PATH",
    "PERLLIB",
    "PYTHONHOME",
    "PYTHONPATH",
    "QT_PLUGIN_PATH",
];

#[cfg(target_os = "linux")]
pub(crate) fn appimage_runtime_active() -> bool {
    std::env::var_os("APPIMAGE").is_some() || std::env::var_os("APPDIR").is_some()
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn strip_appimage_std_command(command: &mut std::process::Command) {
    for variable in APPIMAGE_RUNTIME_ENV_VARS {
        command.env_remove(variable);
    }
}

pub(crate) fn sanitize_std_command(command: &mut std::process::Command) {
    #[cfg(target_os = "linux")]
    if appimage_runtime_active() {
        strip_appimage_std_command(command);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = command;
}

/// `PATH` without the entries inside the mounted AppImage. AppRun puts
/// `$APPDIR/usr/bin` first, and that folder can hold its own `xdg-open`.
#[cfg(any(target_os = "linux", test))]
fn path_outside_appdir(
    path: &std::ffi::OsStr,
    appdir: &std::path::Path,
) -> Option<std::ffi::OsString> {
    let entries = std::env::split_paths(path).filter(|entry| !entry.starts_with(appdir));
    std::env::join_paths(entries).ok()
}

#[cfg(any(target_os = "linux", test))]
fn apply_host_environment(
    command: &mut std::process::Command,
    path: Option<&std::ffi::OsStr>,
    appdir: Option<&std::path::Path>,
) {
    strip_appimage_std_command(command);
    if let (Some(path), Some(appdir)) = (path, appdir) {
        if let Some(path) = path_outside_appdir(path, appdir) {
            command.env("PATH", path);
        }
    }
}

/// Like [`sanitize_std_command`], and also resolves the program itself from the
/// host's `PATH`. For desktop launchers such as `xdg-open`, where the copy in
/// the AppImage must not stand in for the host's.
pub(crate) fn use_host_environment(command: &mut std::process::Command) {
    #[cfg(target_os = "linux")]
    if appimage_runtime_active() {
        let appdir = std::env::var_os("APPDIR").filter(|dir| !dir.is_empty());
        apply_host_environment(
            command,
            std::env::var_os("PATH").as_deref(),
            appdir.as_deref().map(std::path::Path::new),
        );
    }
    #[cfg(not(target_os = "linux"))]
    let _ = command;
}

#[cfg(any(target_os = "linux", test))]
fn strip_appimage_tokio_command(command: &mut tokio::process::Command) {
    for variable in APPIMAGE_RUNTIME_ENV_VARS {
        command.env_remove(variable);
    }
}

pub(crate) fn sanitize_tokio_command(command: &mut tokio::process::Command) {
    #[cfg(target_os = "linux")]
    if appimage_runtime_active() {
        strip_appimage_tokio_command(command);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = command;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn removed_std_keys(command: &std::process::Command) -> Vec<std::ffi::OsString> {
        command
            .get_envs()
            .filter_map(|(key, value)| value.is_none().then(|| key.to_os_string()))
            .collect()
    }

    fn assert_runtime_keys_removed(command: &std::process::Command) {
        let removed = removed_std_keys(command);
        for variable in APPIMAGE_RUNTIME_ENV_VARS {
            assert!(
                removed.iter().any(|key| key == variable),
                "{variable} must be removed"
            );
        }
        for variable in ["HOME", "PATH", "XDG_DATA_DIRS"] {
            assert!(
                !removed.iter().any(|key| key == variable),
                "{variable} must be preserved"
            );
        }
    }

    #[test]
    fn sanitizes_std_commands() {
        let mut command = std::process::Command::new("curl");
        strip_appimage_std_command(&mut command);
        assert_runtime_keys_removed(&command);
    }

    #[test]
    fn sanitizes_tokio_commands() {
        let mut command = tokio::process::Command::new("curl");
        strip_appimage_tokio_command(&mut command);
        assert_runtime_keys_removed(command.as_std());
    }

    /// Issue #488: `xdg-open` was found inside the AppImage and ran against
    /// its libraries, so links did nothing.
    #[cfg(unix)]
    #[test]
    fn desktop_launchers_run_from_the_host_with_the_host_environment() {
        use std::os::unix::fs::PermissionsExt;

        let root = tempfile::tempdir().unwrap();
        let appdir = root.path().join("AppDir");
        let host_bin = root.path().join("host");
        for (dir, origin) in [
            (appdir.join("usr/bin"), "bundle"),
            (host_bin.clone(), "host"),
        ] {
            std::fs::create_dir_all(&dir).unwrap();
            let launcher = dir.join("atomic-test-open");
            let body = format!("#!/bin/sh\necho \"{origin} [$LD_LIBRARY_PATH] $1\"\n");
            std::fs::write(&launcher, body).unwrap();
            std::fs::set_permissions(&launcher, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = std::env::join_paths([appdir.join("usr/bin"), host_bin]).unwrap();
        let launcher = || {
            let mut command = std::process::Command::new("atomic-test-open");
            command
                .arg("https://example.com")
                .env("PATH", &path)
                .env("LD_LIBRARY_PATH", appdir.join("usr/lib"));
            command
        };
        let run = |mut command: std::process::Command| {
            String::from_utf8(command.output().unwrap().stdout).unwrap()
        };

        let inherited = run(launcher());
        assert!(inherited.starts_with("bundle ["), "{inherited}");
        assert!(inherited.contains("AppDir/usr/lib"), "{inherited}");

        let mut command = launcher();
        apply_host_environment(&mut command, Some(&path), Some(&appdir));
        assert_eq!(run(command), "host [] https://example.com\n");
    }
}
