// WARNING: These APIs will be deprecated soon due to removing FS API access from frontend.
// It's added to ensure the legacy implementation from frontend still functions before removal.
use super::helpers::resolve_path;
use super::models::{DialogOpenOptions, FileStat};
use crate::core::atomic_core::splash_write::with_splash_write;
use rfd::AsyncFileDialog;
use std::fs;
use tauri::Runtime;

#[tauri::command]
pub async fn rm<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<(), String> {
    if args.is_empty() || args.iter().any(String::is_empty) {
        return Err("rm error: Invalid argument".to_string());
    }

    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app_handle.clone());
    let canonical_data = jan_data_folder.canonicalize().unwrap_or(jan_data_folder);
    let paths = args
        .iter()
        .map(|arg| jan_utils::normalize_path(&resolve_path(app_handle.clone(), arg)))
        .collect::<Vec<_>>();
    with_splash_write(&app_handle, &paths, async {
        let mut validated = Vec::new();
        for path in &paths {
            let canonical_path = path.canonicalize().unwrap_or_else(|_| path.clone());
            if !canonical_path.starts_with(&canonical_data) {
                return Err(format!(
                    "rm error: path {} is not under jan data folder {}",
                    canonical_path.display(),
                    canonical_data.display()
                ));
            }
            let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
            validated.push((path, metadata.is_dir()));
        }
        for (path, directory) in validated {
            if directory {
                log::warn!("rm: recursively removing directory {}", path.display());
                fs::remove_dir_all(path).map_err(|e| e.to_string())?;
            } else {
                log::info!("rm: removing file {}", path.display());
                fs::remove_file(path).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn mkdir<R: Runtime>(app_handle: tauri::AppHandle<R>, args: Vec<String>) -> Result<(), String> {
    if args.is_empty() || args[0].is_empty() {
        return Err("mkdir error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args[0]);
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mv<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<(), String> {
    if args.len() < 2 || args[0].is_empty() || args[1].is_empty() {
        return Err("mv error: Invalid argument - source and destination required".to_string());
    }

    let source = jan_utils::normalize_path(&resolve_path(app_handle.clone(), &args[0]));
    let destination = jan_utils::normalize_path(&resolve_path(app_handle.clone(), &args[1]));
    with_splash_write(&app_handle, &[source.clone(), destination.clone()], async {
        if !source.exists() {
            return Err("mv error: Source path does not exist".to_string());
        }
        fs::rename(&source, &destination).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub fn join_path<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<String, String> {
    if args.is_empty() {
        return Err("join_path error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args[0]);
    let joined_path = args[1..].iter().fold(path, |acc, part| acc.join(part));
    Ok(joined_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn exists_sync<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<bool, String> {
    if args.is_empty() || args[0].is_empty() {
        return Err("exist_sync error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args[0]);
    Ok(path.exists())
}

#[tauri::command]
pub fn file_stat<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: String,
) -> Result<FileStat, String> {
    if args.is_empty() {
        return Err("file_stat error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args);
    let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
    let is_directory = metadata.is_dir();
    let size = if is_directory { 0 } else { metadata.len() };
    let file_stat = FileStat { is_directory, size };
    Ok(file_stat)
}

#[tauri::command]
pub fn read_file_sync<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<String, String> {
    if args.is_empty() || args[0].is_empty() {
        return Err("read_file_sync error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args[0]);
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Upper bound on the bytes a single `read_file_chunk` call returns.
///
/// Every custom-protocol response — the asset protocol and the IPC channel
/// alike — is materialised by WebView2 as one in-memory stream, and bodies
/// past roughly 10 MB fail to arrive in the webview ("Failed to fetch" on a
/// 200 response, #261). Callers page through a file well below that.
const READ_FILE_CHUNK_MAX: u64 = 8 * 1024 * 1024;

/// Read `length` bytes of `path` starting at `offset` and return them as a raw
/// binary IPC response (an `ArrayBuffer` on the JS side, no base64 detour).
/// Returns fewer bytes at end of file; an empty body means `offset` is at or
/// past the end.
#[tauri::command]
pub fn read_file_chunk<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    path: String,
    offset: u64,
    length: u64,
) -> Result<tauri::ipc::Response, String> {
    use std::io::{Read, Seek, SeekFrom};

    if path.is_empty() || length == 0 {
        return Err("read_file_chunk error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &path);
    let mut file = fs::File::open(&path).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if metadata.is_dir() {
        return Err("read_file_chunk error: path is a directory".to_string());
    }

    let to_read = length
        .min(READ_FILE_CHUNK_MAX)
        .min(metadata.len().saturating_sub(offset));
    let mut buf = Vec::with_capacity(to_read as usize);
    if to_read > 0 {
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| e.to_string())?;
        file.take(to_read)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
    }
    Ok(tauri::ipc::Response::new(buf))
}

#[tauri::command]
pub async fn write_file_sync<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<(), String> {
    if args.len() < 2 || args[0].is_empty() || args[1].is_empty() {
        return Err("write_file_sync error: Invalid argument".to_string());
    }

    let path = jan_utils::normalize_path(&resolve_path(app_handle.clone(), &args[0]));
    let content = &args[1];
    with_splash_write(&app_handle, std::slice::from_ref(&path), async {
        fs::write(&path, content).map_err(|e| e.to_string())
    })
    .await
}

/// Returns the current OS user's real home directory (e.g. `/Users/<name>` or
/// `C:\Users\<name>`), NOT the Jan data folder. Used by the local-model scanner
/// to locate other apps' model stores (Ollama / LM Studio / HF cache / Unsloth).
#[tauri::command]
pub fn get_os_home_dir() -> Result<String, String> {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "Could not resolve OS home directory".to_string())
}

/// Environment variables that name where other apps keep their models.
///
/// The renderer cannot read the process environment, and the local-model
/// scanner used to hardcode every store's default location — a user whose
/// `OLLAMA_MODELS` or `HF_HOME` points at a second disk was invisible to it.
/// Only this list is readable: it is the full set of keys the scanner uses,
/// and nothing else about the environment has any business in the webview.
const SCAN_ENV_KEYS: &[&str] = &[
    "OLLAMA_MODELS",
    "HF_HOME",
    "HF_HUB_CACHE",
    "TRANSFORMERS_CACHE",
    "UNSLOTH_STUDIO_HOME",
    "STUDIO_HOME",
    "LLAMA_CACHE",
    "LOCALAPPDATA",
    "APPDATA",
    "XDG_DATA_HOME",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
];

/// Returns the subset of `keys` that are both on the scanner's allow-list and
/// set to a non-empty value. Unknown keys are silently dropped rather than
/// rejected, so an older renderer asking for a key a newer build no longer
/// exposes degrades to "not set".
#[tauri::command]
pub fn get_env_vars(keys: Vec<String>) -> std::collections::HashMap<String, String> {
    keys.into_iter()
        .filter(|key| SCAN_ENV_KEYS.contains(&key.as_str()))
        .filter_map(|key| {
            std::env::var(&key)
                .ok()
                .filter(|value| !value.trim().is_empty())
                .map(|value| (key, value))
        })
        .collect()
}

/// Creates a filesystem link from `link` to an existing `target`, WITHOUT
/// copying data. Used to expose Ollama's content-addressed blobs as runnable
/// `*.gguf` files under `<ollama>/.studio_links/`. Prefers a symlink; falls back
/// to a hard link when symlinks aren't permitted (e.g. Windows without
/// developer mode). Returns "symlink" or "hardlink" to indicate which was used.
/// Parent directories of `link` are created as needed. Never copies blobs —
/// callers should skip the model if this fails.
#[tauri::command]
pub async fn create_symlink<R: Runtime>(
    app: tauri::AppHandle<R>,
    target: String,
    link: String,
) -> Result<String, String> {
    let path = jan_utils::normalize_path(std::path::Path::new(&link));
    with_splash_write(&app, std::slice::from_ref(&path), async {
        replace_link(&target, &path)
    })
    .await
}

fn replace_link(target: &str, link_path: &std::path::Path) -> Result<String, String> {
    use std::path::Path;
    let target_path = Path::new(&target);
    if !target_path.exists() {
        return Err(format!("create_symlink: target does not exist: {target}"));
    }
    if let Some(parent) = link_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Idempotent: drop any stale link before recreating it.
    if fs::symlink_metadata(link_path).is_ok() {
        let _ = fs::remove_file(link_path);
    }

    #[cfg(unix)]
    let symlink_result = std::os::unix::fs::symlink(target_path, link_path);
    #[cfg(windows)]
    let symlink_result = std::os::windows::fs::symlink_file(target_path, link_path);

    match symlink_result {
        Ok(()) => Ok("symlink".to_string()),
        Err(symlink_err) => match fs::hard_link(target_path, link_path) {
            Ok(()) => Ok("hardlink".to_string()),
            Err(hardlink_err) => Err(format!(
                "create_symlink failed (symlink: {symlink_err}; hardlink: {hardlink_err})"
            )),
        },
    }
}

#[tauri::command]
pub fn readdir_sync<R: Runtime>(
    app_handle: tauri::AppHandle<R>,
    args: Vec<String>,
) -> Result<Vec<String>, String> {
    if args.is_empty() || args[0].is_empty() {
        return Err("read_dir_sync error: Invalid argument".to_string());
    }

    let path = resolve_path(app_handle, &args[0]);
    let entries = fs::read_dir(&path).map_err(|e| e.to_string())?;
    let paths: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path().to_string_lossy().to_string())
        .collect();
    Ok(paths)
}

/// Where `write_yaml` and `read_yaml` may go: under the data folder, or under the root the core
/// names for the managed engines' models (`model.yml`; on Windows inside Atomic Chat's WSL
/// distribution).
async fn yaml_path_allowed<R: Runtime>(app: &tauri::AppHandle<R>, path: &std::path::Path) -> bool {
    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app.clone());
    jan_utils::is_within(path, &jan_data_folder)
        || super::model_roots::is_under_core_root(app, path).await
}

#[tauri::command]
pub async fn write_yaml<R: Runtime>(
    app: tauri::AppHandle<R>,
    data: serde_json::Value,
    save_path: &str,
) -> Result<(), String> {
    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app.clone());
    let save_path = jan_utils::normalize_path(&jan_data_folder.join(save_path));
    if !yaml_path_allowed(&app, &save_path).await {
        return Err(format!(
            "Error: save path {} is not under jan_data_folder {}",
            save_path.to_string_lossy(),
            jan_data_folder.to_string_lossy(),
        ));
    }
    with_splash_write(&app, std::slice::from_ref(&save_path), async {
        use std::io::Write;
        let file = fs::File::create(&save_path).map_err(|e| e.to_string())?;
        let mut writer = std::io::BufWriter::new(file);
        serde_yaml::to_writer(&mut writer, &data).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn read_yaml<R: Runtime>(
    app: tauri::AppHandle<R>,
    path: &str,
) -> Result<serde_json::Value, String> {
    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app.clone());
    let path = jan_utils::normalize_path(&jan_data_folder.join(path));
    if !yaml_path_allowed(&app, &path).await {
        return Err(format!(
            "Error: path {} is not under jan_data_folder {}",
            path.to_string_lossy(),
            jan_data_folder.to_string_lossy(),
        ));
    }
    let file = fs::File::open(&path).map_err(|e| e.to_string())?;
    let reader = std::io::BufReader::new(file);
    let data: serde_json::Value = serde_yaml::from_reader(reader).map_err(|e| e.to_string())?;
    Ok(data)
}

#[tauri::command]
pub fn decompress<R: Runtime>(
    app: tauri::AppHandle<R>,
    path: &str,
    output_dir: &str,
) -> Result<(), String> {
    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app.clone());
    let path_buf = jan_utils::normalize_path(&jan_data_folder.join(path));

    let output_dir_buf = jan_utils::normalize_path(&jan_data_folder.join(output_dir));
    if !jan_utils::is_within(&output_dir_buf, &jan_data_folder) {
        return Err(format!(
            "Error: output directory {} is not under jan_data_folder {}",
            output_dir_buf.to_string_lossy(),
            jan_data_folder.to_string_lossy(),
        ));
    }

    // Ensure output directory exists
    fs::create_dir_all(&output_dir_buf).map_err(|e| {
        format!(
            "Failed to create output directory {}: {}",
            output_dir_buf.to_string_lossy(),
            e
        )
    })?;

    // Use short path on Windows to handle paths with spaces
    #[cfg(windows)]
    let file = {
        if let Some(short_path) = jan_utils::path::get_short_path(&path_buf) {
            fs::File::open(&short_path).map_err(|e| e.to_string())?
        } else {
            fs::File::open(&path_buf).map_err(|e| e.to_string())?
        }
    };

    #[cfg(not(windows))]
    let file = fs::File::open(&path_buf).map_err(|e| e.to_string())?;
    if path.ends_with(".tar.gz") {
        let tar = flate2::read::GzDecoder::new(file);
        let mut archive = tar::Archive::new(tar);
        archive.unpack(&output_dir_buf).map_err(|e| e.to_string())?;
    } else if path.ends_with(".zip") {
        let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let outpath = output_dir_buf.join(
                entry
                    .enclosed_name()
                    .ok_or_else(|| "Invalid zip entry path".to_string())?,
            );

            if entry.name().ends_with('/') {
                std::fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
            } else {
                if let Some(parent) = outpath.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut outfile = std::fs::File::create(&outpath).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut outfile).map_err(|e| e.to_string())?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Some(mode) = entry.unix_mode() {
                        let _ = std::fs::set_permissions(
                            &outpath,
                            std::fs::Permissions::from_mode(mode),
                        );
                    }
                }
            }
        }
    } else {
        return Err("Unsupported file format. Only .tar.gz and .zip are supported.".to_string());
    }

    Ok(())
}

#[tauri::command]
pub fn normalize_backend_layout<R: Runtime>(
    app: tauri::AppHandle<R>,
    output_dir: &str,
    exe_name: &str,
) -> Result<(), String> {
    if output_dir.is_empty() || exe_name.is_empty() {
        return Err("normalize_backend_layout error: Invalid argument".to_string());
    }

    let jan_data_folder = crate::core::app::commands::get_jan_data_folder_path(app.clone());
    let output_dir_buf = jan_utils::normalize_path(&jan_data_folder.join(output_dir));
    if !jan_utils::is_within(&output_dir_buf, &jan_data_folder) {
        return Err(format!(
            "Error: output directory {} is not under jan_data_folder {}",
            output_dir_buf.to_string_lossy(),
            jan_data_folder.to_string_lossy(),
        ));
    }

    let build_bin_dir = output_dir_buf.join("build").join("bin");
    let expected_bin = build_bin_dir.join(exe_name);
    if expected_bin.exists() {
        return Ok(());
    }

    let move_entry = |src: &std::path::Path, dst_dir: &std::path::Path| -> Result<(), String> {
        let file_name = src
            .file_name()
            .ok_or_else(|| format!("Invalid backend entry path: {}", src.display()))?;
        let dst = dst_dir.join(file_name);
        if dst.exists() {
            if dst.is_dir() {
                fs::remove_dir_all(&dst).map_err(|e| e.to_string())?;
            } else {
                fs::remove_file(&dst).map_err(|e| e.to_string())?;
            }
        }
        fs::rename(src, &dst).map_err(|e| {
            format!(
                "Failed to move backend entry {} -> {}: {}",
                src.display(),
                dst.display(),
                e
            )
        })
    };

    let flat_bin = output_dir_buf.join(exe_name);
    if flat_bin.exists() {
        fs::create_dir_all(&build_bin_dir).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(&output_dir_buf).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let file_name = path.file_name().and_then(|name| name.to_str());
            if matches!(file_name, Some("build" | "version.txt" | "backend.txt")) {
                continue;
            }
            move_entry(&path, &build_bin_dir)?;
        }
        return Ok(());
    }

    let nested_dir = fs::read_dir(&output_dir_buf)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .find(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("llama-"))
                && path.join(exe_name).exists()
        });

    if let Some(nested_dir) = nested_dir {
        log::info!(
            "Relocating nested backend layout {}/ into build/bin/",
            nested_dir
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("nested")
        );
        fs::create_dir_all(&build_bin_dir).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(&nested_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            move_entry(&entry.path(), &build_bin_dir)?;
        }
        fs::remove_dir_all(&nested_dir).map_err(|e| e.to_string())?;
    }

    if expected_bin.exists() {
        Ok(())
    } else {
        Err(format!(
            "Backend extracted but {} was not found at expected path {}",
            exe_name,
            expected_bin.display()
        ))
    }
}

/// `rfd` turns a picker that failed to open (`IFileDialog::Show` returning an
/// error) into "nothing chosen", which reads exactly like Cancel: a click then
/// seemed to do nothing, with no trace anywhere. Nobody dismisses a dialog
/// faster than it can be drawn, so an empty answer this quick is treated as a
/// failure.
const DIALOG_FAILURE_WINDOW: std::time::Duration = std::time::Duration::from_millis(300);

/// Log one picker call (never its paths) and turn an instantly empty answer
/// into an error; the frontend's dialog service shows it and still hands its
/// caller "nothing chosen".
pub(super) fn dialog_outcome(
    kind: &str,
    elapsed: std::time::Duration,
    chosen: usize,
) -> Result<(), String> {
    let ms = elapsed.as_millis();
    if chosen > 0 {
        log::info!("{kind}: {chosen} chosen after {ms} ms");
        return Ok(());
    }
    if elapsed < DIALOG_FAILURE_WINDOW {
        log::warn!("{kind}: came back empty after {ms} ms, the dialog most likely failed to open");
        return Err("The system file dialog could not be opened".into());
    }
    log::info!("{kind}: cancelled after {ms} ms");
    Ok(())
}

// rfd native file dialog
#[tauri::command]
#[cfg_attr(feature = "e2e", allow(unreachable_code, unused_variables, unused_mut))]
pub async fn open_dialog<R: Runtime>(
    window: tauri::Window<R>,
    options: Option<DialogOpenOptions>,
) -> Result<Option<serde_json::Value>, String> {
    // A native file dialog cannot be driven from a test and would sit on the
    // desktop of whoever runs it; an end-to-end build answers with what the
    // runner queued, or "cancelled" when it queued nothing.
    #[cfg(feature = "e2e")]
    return Ok(crate::core::e2e::take_dialog_answer(
        &crate::core::e2e::data_root(),
    ));

    // Owned by the calling window: on Windows an ownerless picker opens
    // behind the app (it cannot take the foreground from a worker thread), so
    // a click looked like it did nothing while the dialog waited out of sight.
    let mut dialog = AsyncFileDialog::new().set_parent(&window);

    if let Some(opts) = options {
        // Set default path
        if let Some(path) = opts.default_path {
            dialog = dialog.set_directory(&path);
        }

        // Set filters
        if let Some(filters) = opts.filters {
            for filter in filters {
                let extensions: Vec<&str> = filter.extensions.iter().map(|s| s.as_str()).collect();
                dialog = dialog.add_filter(&filter.name, &extensions);
            }
        }

        // Handle directory vs file selection
        if opts.directory == Some(true) {
            let started = std::time::Instant::now();
            let result = dialog.pick_folder().await;
            dialog_outcome(
                "open_dialog (folder)",
                started.elapsed(),
                usize::from(result.is_some()),
            )?;
            return Ok(result.map(|folder| {
                serde_json::Value::String(folder.path().to_string_lossy().to_string())
            }));
        }

        // Handle multiple file selection
        if opts.multiple == Some(true) {
            let started = std::time::Instant::now();
            let result = dialog.pick_files().await;
            dialog_outcome(
                "open_dialog (files)",
                started.elapsed(),
                result.as_ref().map_or(0, Vec::len),
            )?;
            return Ok(result.map(|files| {
                let paths: Vec<String> = files
                    .iter()
                    .map(|f| f.path().to_string_lossy().to_string())
                    .collect();
                serde_json::to_value(paths).unwrap()
            }));
        }
    }

    // Default: single file selection
    let started = std::time::Instant::now();
    let result = dialog.pick_file().await;
    dialog_outcome(
        "open_dialog (file)",
        started.elapsed(),
        usize::from(result.is_some()),
    )?;
    Ok(result.map(|file| serde_json::Value::String(file.path().to_string_lossy().to_string())))
}

#[tauri::command]
#[cfg_attr(feature = "e2e", allow(unreachable_code, unused_variables, unused_mut))]
pub async fn save_dialog<R: Runtime>(
    window: tauri::Window<R>,
    options: Option<DialogOpenOptions>,
) -> Result<Option<String>, String> {
    #[cfg(feature = "e2e")]
    return Ok(
        crate::core::e2e::take_dialog_answer(&crate::core::e2e::data_root())
            .and_then(|answer| answer.as_str().map(str::to_string)),
    );

    // Owned by the calling window, like `open_dialog`.
    let mut dialog = AsyncFileDialog::new().set_parent(&window);

    if let Some(opts) = options {
        // `default_path` may be a bare filename ("file.py") or a full path.
        // For a save dialog the filename portion must go through
        // `set_file_name` — passing it to `set_directory` (as before) made the
        // OS treat "file.py" as a folder and fall back to an "Untitled" name.
        if let Some(path) = opts.default_path {
            let p = std::path::Path::new(&path);
            if let Some(parent) = p.parent() {
                if !parent.as_os_str().is_empty() {
                    dialog = dialog.set_directory(parent);
                }
            }
            if let Some(name) = p.file_name() {
                dialog = dialog.set_file_name(name.to_string_lossy().into_owned());
            }
        }

        // Set filters
        if let Some(filters) = opts.filters {
            for filter in filters {
                let extensions: Vec<&str> = filter.extensions.iter().map(|s| s.as_str()).collect();
                dialog = dialog.add_filter(&filter.name, &extensions);
            }
        }
    }

    let started = std::time::Instant::now();
    let result = dialog.save_file().await;
    dialog_outcome(
        "save_dialog",
        started.elapsed(),
        usize::from(result.is_some()),
    )?;
    Ok(result.map(|file| file.path().to_string_lossy().to_string()))
}
