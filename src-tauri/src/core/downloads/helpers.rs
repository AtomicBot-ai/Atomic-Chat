use super::disk::{
    check_reported_free_space, disk_err_to_string, ensure_file_fits_file_system, ensure_free_space,
    ensure_path_within_limit, remove_file_best_effort, rename_retrying, required_free_bytes,
};
use super::models::{DownloadEvent, DownloadItem, DownloadStage, ProgressTracker, ProxyConfig};
use super::modelscope::Transport;
use super::segmented;
use super::volume::allocated_bytes;
use crate::core::app::commands::get_jan_data_folder_path;
use futures_util::StreamExt;
use jan_utils::{canonicalize_existing_prefix, normalize_path};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_RANGE, RANGE};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{Emitter, Runtime};
use tokio::fs::File;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;
use url::Url;

// ===== UTILITY FUNCTIONS =====

pub fn err_to_string<E: std::fmt::Display>(e: E) -> String {
    format!("Error: {e}")
}

/// Sidecar path for an in-flight download: `model.gguf` -> `model.gguf.tmp`.
///
/// The extension is appended rather than replaced so two files that differ only
/// by extension keep distinct partials. Shared with the preflight checks, which
/// have to reason about the partial's length and size before it exists.
pub fn sidecar_path(save_path: &Path, ext: &str) -> PathBuf {
    let current = save_path.extension().unwrap_or_default().to_string_lossy();
    let appended = if current.is_empty() {
        ext.to_string()
    } else {
        format!("{current}.{ext}")
    };
    save_path.with_extension(appended)
}

pub(super) const MAX_STREAM_RETRIES: u32 = 5;
#[cfg(not(test))]
const RETRY_BASE_DELAY_MS: u64 = 1_000;
pub(super) const RETRY_RESET_PROGRESS_BYTES: u64 = 1024 * 1024;

/// Timing and sizing of a transfer, in one place so tests can shrink them.
///
/// Field feedback, 2026-09-29: "2 GB shows an hour, then no progress, only a
/// restart helps". Two causes, both measured: the body stream had no read
/// timeout, so a silently dead connection (Wi-Fi switch, sleep, VPN
/// reconnect) waited forever with the retry ladder never firing; and every
/// file came over one connection, which Hugging Face's CDN caps well below
/// the link (1.2–2.1 MB/s on one stream against 5.6 MB/s on eight, same
/// machine, same file).
#[derive(Clone, Debug)]
pub(super) struct TransferTuning {
    /// No byte on an open body for this long: the connection is dead. It is
    /// dropped and reopened from the durable offset with a Range request.
    pub idle_timeout: Duration,
    /// No byte for this long: tell the panel the transfer is stalled, well
    /// before the reconnect, so it stops quoting a speed that is not there.
    pub stall_notice: Duration,
    /// Response headers must arrive this soon after a request is sent. The
    /// connect timeout does not cover a server that accepts and then says
    /// nothing.
    pub response_timeout: Duration,
    /// Least time between two progress events of one task.
    pub progress_interval: Duration,
    /// Files at least this large, from a server that honours ranges, are
    /// fetched over several connections at once.
    pub segmented_min_size: u64,
    /// Neither half of a split segment is ever smaller than this.
    pub min_segment_size: u64,
    /// Connections per file.
    pub max_connections: usize,
    /// How often the segment map of a multi-connection download is saved.
    pub persist_interval: Duration,
    /// A connection of a multi-connection download that brings fewer bytes
    /// than this in a whole `idle_timeout` is treated like a silent one:
    /// dropped and reopened where it stopped.
    ///
    /// QA 2.2.25 (NEW-04): the idle watchdog only fires on total silence, so a
    /// connection that a flaky Wi-Fi left trickling a packet now and then
    /// held the last ~20 MB of a projector for nine minutes; a fresh
    /// connection after a pause fetched them in 15 s.
    pub slow_window_floor: u64,
}

impl Default for TransferTuning {
    fn default() -> Self {
        Self {
            idle_timeout: Duration::from_secs(30),
            stall_notice: Duration::from_secs(10),
            response_timeout: Duration::from_secs(30),
            progress_interval: Duration::from_millis(500),
            segmented_min_size: 64 * 1024 * 1024,
            min_segment_size: 16 * 1024 * 1024,
            max_connections: 8,
            persist_interval: Duration::from_secs(1),
            // About 2 KiB/s per connection: below it, eight connections
            // together move under 17 KiB/s, where a file of this size would
            // take days anyway.
            slow_window_floor: 64 * 1024,
        }
    }
}

/// What the next read of a response body produced.
pub(super) enum NextChunk {
    Chunk(hyper::body::Bytes),
    End,
    /// A transport error, or no byte within `idle_timeout`.
    Failed(String),
    Cancelled,
}

/// Read the next chunk of a body, giving up on a connection that has gone
/// quiet. `on_stall` runs once when nothing has arrived for `stall_notice`.
pub(super) async fn next_chunk_with_watchdog<S>(
    stream: &mut S,
    cancel_token: &CancellationToken,
    tuning: &TransferTuning,
    mut on_stall: impl FnMut(),
) -> NextChunk
where
    S: futures_util::Stream<Item = reqwest::Result<hyper::body::Bytes>> + Unpin,
{
    let started = tokio::time::Instant::now();
    let mut noticed = false;
    loop {
        let deadline = if noticed || tuning.stall_notice >= tuning.idle_timeout {
            started + tuning.idle_timeout
        } else {
            started + tuning.stall_notice
        };
        // `biased`: on a slow link the next chunk is seconds away, and a
        // cancelled download must not keep its file open that long.
        let next = tokio::select! {
            biased;
            _ = cancel_token.cancelled() => return NextChunk::Cancelled,
            next = tokio::time::timeout_at(deadline, stream.next()) => next,
        };
        match next {
            Ok(Some(Ok(chunk))) => return NextChunk::Chunk(chunk),
            Ok(Some(Err(error))) => return NextChunk::Failed(error.to_string()),
            Ok(None) => return NextChunk::End,
            Err(_) if started.elapsed() >= tuning.idle_timeout => {
                // "timed out" is what the web's failure classifier reads as
                // a network fault, which a dead connection is.
                return NextChunk::Failed(format!(
                    "read timed out: no data received for {}s",
                    tuning.idle_timeout.as_secs_f32()
                ));
            }
            Err(_) => {
                noticed = true;
                on_stall();
            }
        }
    }
}

/// Relays `DownloadStage` updates to the task's progress channel.
///
/// ATO — #290: both retry ladders below used to run in complete silence, so a
/// download that could not reach the server looked identical to one that had
/// simply not started yet. The reporter is optional because the preflight
/// helpers are also exercised directly by unit tests, which have no app handle.
#[derive(Clone)]
pub(super) struct StageReporter {
    emit: std::sync::Arc<dyn Fn(DownloadStage) + Send + Sync>,
}

impl StageReporter {
    pub(super) fn new<R: Runtime>(app: tauri::AppHandle<R>, evt_name: String) -> Self {
        Self {
            emit: std::sync::Arc::new(move |stage| {
                if stage.kind == "modelscope" {
                    let _ = app.emit("atomic-modelscope-fallback", &evt_name);
                    return;
                }
                // A stage update carries no byte counts; consumers treat it as
                // a status change so a retry never rewinds the progress bar.
                let _ = app.emit(
                    &evt_name,
                    DownloadEvent {
                        transferred: 0,
                        total: 0,
                        stage: Some(stage),
                    },
                );
            }),
        }
    }

    /// Test seam: the retry ladders take a reporter, not an app handle, so a
    /// unit test can observe what they would have emitted.
    #[cfg(test)]
    pub(super) fn from_fn(emit: impl Fn(DownloadStage) + Send + Sync + 'static) -> Self {
        Self {
            emit: std::sync::Arc::new(emit),
        }
    }

    pub(super) fn report(&self, kind: &'static str, attempt: u32) {
        (self.emit)(DownloadStage {
            kind,
            attempt,
            max_attempts: MAX_STREAM_RETRIES,
        });
    }
}

#[derive(Debug)]
pub(super) enum DownloadRequestError {
    Retryable(String),
    Unavailable(String),
    RestartRequired(String),
    Fatal(String),
}

impl std::fmt::Display for DownloadRequestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Retryable(message)
            | Self::Unavailable(message)
            | Self::RestartRequired(message)
            | Self::Fatal(message) => f.write_str(message),
        }
    }
}

pub(super) fn retry_delay(retry_count: u32) -> Duration {
    #[cfg(test)]
    {
        let _ = retry_count;
        Duration::from_millis(1)
    }
    #[cfg(not(test))]
    {
        Duration::from_millis(RETRY_BASE_DELAY_MS * (1u64 << retry_count.min(6)))
    }
}

pub(super) async fn wait_for_retry(
    delay: Duration,
    cancel_token: &CancellationToken,
) -> Result<(), String> {
    tokio::select! {
        _ = tokio::time::sleep(delay) => Ok(()),
        _ = cancel_token.cancelled() => Err("Download cancelled".to_string()),
    }
}

/// One writer per save path, process-wide.
///
/// Cancelling a task only asks its files to stop; the command returns, and a
/// resume can start, before they have. A field log shows the result: a pause
/// and resume in the same second, the old VAE stream still alive eight seconds
/// later, its late `File::create` truncating the partial the new task was
/// already writing — a file of the right size whose hash then failed after a
/// two-hour download. The same overlap happens between two task ids that share
/// a file (diffusion side files). Task ids cannot see either case; paths can.
static PATH_WRITERS: std::sync::OnceLock<
    std::sync::Mutex<HashMap<PathBuf, std::sync::Arc<tokio::sync::Mutex<()>>>>,
> = std::sync::OnceLock::new();

/// Wait until nothing else is writing `save_path` (or its sidecars), then hold
/// it until the guard drops. Gives up when the task is cancelled meanwhile.
async fn lock_path_for_writing(
    save_path: &Path,
    cancel_token: &CancellationToken,
) -> Result<tokio::sync::OwnedMutexGuard<()>, String> {
    let lock = {
        let mut writers = PATH_WRITERS
            .get_or_init(Default::default)
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        // Entries nobody holds or waits on; the map would otherwise keep one
        // per file ever downloaded.
        writers.retain(|_, lock| std::sync::Arc::strong_count(lock) > 1);
        writers.entry(save_path.to_path_buf()).or_default().clone()
    };
    tokio::select! {
        biased;
        guard = lock.lock_owned() => Ok(guard),
        _ = cancel_token.cancelled() => Err("Download cancelled".to_string()),
    }
}

pub(super) fn expected_download_size(item: &DownloadItem, response_size: u64) -> u64 {
    item.size.filter(|size| *size > 0).unwrap_or(response_size)
}

/// What one file of a download task ended as.
pub(super) struct FinishedFile {
    pub path: PathBuf,
    /// Already checked against the item's size and hash on the way in, so the
    /// validation pass after the transfers need not read it again.
    pub verified: bool,
}

impl FinishedFile {
    fn downloaded(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            verified: false,
        }
    }
}

/// Whether `save_path` already holds the finished file `item` describes.
///
/// QA 2.2.25 (NEW-04): one task fetches all files of a model (model, mmproj,
/// shards) at once, and a pause cancels the whole task. A file that had
/// finished — renamed into place, its hash checked — leaves no partial behind,
/// and a resume only ever looked at partials: the 2.4 GB model of a
/// model+mmproj pair came again from byte 0 to finish a 20 MB projector tail,
/// and the bar fell from 99% to 26%.
///
/// A finished copy counts when it has the expected size and, for an item that
/// names a hash, that hash. Without a hash the size is all there is to go on,
/// so then it counts only on a resume, and only with no partial of the path
/// waiting: a `.tmp` next to a finished copy means a fetch over it was under
/// way, which is never an accident.
pub(super) async fn finished_copy_on_disk(
    item: &DownloadItem,
    save_path: &Path,
    expected_size: u64,
    resume: bool,
    cancel_token: &CancellationToken,
) -> Result<bool, String> {
    if expected_size == 0 {
        return Ok(false);
    }
    let full_size = tokio::fs::metadata(save_path)
        .await
        .is_ok_and(|meta| meta.is_file() && meta.len() == expected_size);
    if !full_size {
        return Ok(false);
    }
    let Some(expected_sha256) = &item.sha256 else {
        // HF's small Git files often have no SHA-256. A previous file at
        // this path is not evidence that it came from the selected commit.
        if item.url.starts_with("https://huggingface.co/") || item.url.starts_with("https://hf.co/")
        {
            return Ok(false);
        }
        return Ok(resume && !sidecar_path(save_path, "tmp").exists());
    };
    log::info!(
        "Checking the hash of the finished copy of '{}' already on disk",
        item.url
    );
    match jan_utils::crypto::compute_file_sha256_with_cancellation(save_path, cancel_token).await {
        Ok(computed) if computed == *expected_sha256 => Ok(true),
        Ok(_) => {
            log::warn!(
                "The copy of '{}' on disk does not match its hash; downloading it again",
                item.url
            );
            Ok(false)
        }
        Err(_) if cancel_token.is_cancelled() => Err("Download cancelled".to_string()),
        Err(error) => {
            log::warn!(
                "Could not check the copy of '{}' on disk ({error}); downloading it again",
                item.url
            );
            Ok(false)
        }
    }
}

/// Bytes of `item` a resume starts with: what the partial saved for this very
/// file holds, else a finished copy at its full size.
///
/// The free-space check and the task's first progress event both read it, so
/// neither counts bytes the resume is about to fetch again (a partial saved
/// under another identity, or larger than the file) nor forgets a file that
/// is already complete. A finished copy whose hash is still to be checked is
/// counted; it falls back to zero only in the rare case that it fails.
pub(super) fn bytes_kept_on_resume(
    item: &DownloadItem,
    save_path: &Path,
    expected_size: u64,
) -> u64 {
    if sidecar_path(save_path, "tmp").exists() {
        let same_file = std::fs::read_to_string(sidecar_path(save_path, "url"))
            .is_ok_and(|saved| saved == item.resume_identity());
        let kept = segmented::downloaded_bytes_on_disk(save_path);
        return if !same_file || (expected_size > 0 && kept > expected_size) {
            0
        } else {
            kept
        };
    }
    let unverifiable_hf = item.sha256.is_none()
        && (item.url.starts_with("https://huggingface.co/")
            || item.url.starts_with("https://hf.co/"));
    let finished = !unverifiable_hf
        && expected_size > 0
        && std::fs::metadata(save_path)
            .is_ok_and(|meta| meta.is_file() && meta.len() == expected_size);
    if finished {
        expected_size
    } else {
        0
    }
}

/// Bytes of the volume the download of this file already holds, for the
/// free-space check: `kept` (what a resume keeps, [`bytes_kept_on_resume`]),
/// or all the space its `.tmp` occupies when that is more.
///
/// A `.tmp` is reused or truncated before a single new byte is written, so the
/// space it takes is space this download gets back. That matters for a
/// multi-connection partial: it is created at full size, which NTFS allocates
/// at once, so a resume at 10% of a 20 GB file on a drive with 5 GB free fits —
/// and was refused as `disk_full` while only its written bytes were counted.
pub(super) fn bytes_held_on_disk(save_path: &Path, kept: u64, expected_size: u64) -> u64 {
    let held = allocated_bytes(&sidecar_path(save_path, "tmp")).map_or(kept, |tmp| tmp.max(kept));
    if expected_size > 0 {
        held.min(expected_size)
    } else {
        held
    }
}

fn validate_content_range(
    response: &reqwest::Response,
    requested_start: u64,
    expected_size: u64,
) -> Result<(), DownloadRequestError> {
    let value = response
        .headers()
        .get(CONTENT_RANGE)
        .ok_or_else(|| {
            DownloadRequestError::RestartRequired(
                "Resume response is missing the Content-Range header".to_string(),
            )
        })?
        .to_str()
        .map_err(|error| {
            DownloadRequestError::RestartRequired(format!(
                "Resume response has an invalid Content-Range header: {error}"
            ))
        })?;

    let range = value.strip_prefix("bytes ").ok_or_else(|| {
        DownloadRequestError::RestartRequired(format!(
            "Resume response has an unsupported Content-Range value: {value}"
        ))
    })?;
    let (bounds, total) = range.split_once('/').ok_or_else(|| {
        DownloadRequestError::RestartRequired(format!(
            "Resume response has an invalid Content-Range value: {value}"
        ))
    })?;
    let (start, end) = bounds.split_once('-').ok_or_else(|| {
        DownloadRequestError::RestartRequired(format!(
            "Resume response has an invalid Content-Range value: {value}"
        ))
    })?;
    let start = start.parse::<u64>().map_err(|error| {
        DownloadRequestError::RestartRequired(format!(
            "Resume response has an invalid Content-Range start: {error}"
        ))
    })?;
    let end = end.parse::<u64>().map_err(|error| {
        DownloadRequestError::RestartRequired(format!(
            "Resume response has an invalid Content-Range end: {error}"
        ))
    })?;

    if start != requested_start || end < start {
        return Err(DownloadRequestError::RestartRequired(format!(
            "Resume response range does not match the requested offset: requested {requested_start}, got {value}"
        )));
    }

    if total != "*" {
        let total = total.parse::<u64>().map_err(|error| {
            DownloadRequestError::RestartRequired(format!(
                "Resume response has an invalid Content-Range total: {error}"
            ))
        })?;
        if end >= total {
            return Err(DownloadRequestError::RestartRequired(format!(
                "Resume response range exceeds its declared total: {value}"
            )));
        }
        if expected_size > 0 && total != expected_size {
            return Err(remote_size_changed(expected_size, total));
        }
    }

    Ok(())
}

fn remote_size_changed(expected: u64, actual: u64) -> DownloadRequestError {
    DownloadRequestError::Fatal(format!(
        "Remote file changed: expected {expected} bytes, server reports {actual} bytes. \
         Partial download was kept. Refresh the model catalog and retry."
    ))
}

fn validate_full_response_size(
    response: &reqwest::Response,
    expected_size: u64,
) -> Result<(), DownloadRequestError> {
    if let Some(actual) = response.content_length() {
        if expected_size > 0 && actual != expected_size {
            return Err(remote_size_changed(expected_size, actual));
        }
    }
    Ok(())
}

// ===== VALIDATION FUNCTIONS =====

/// Validates a downloaded file against expected hash and size
async fn validate_downloaded_file(
    item: &DownloadItem,
    save_path: &Path,
    app: &tauri::AppHandle<impl Runtime>,
    cancel_token: &CancellationToken,
    emit_event: bool,
) -> Result<(), String> {
    // Skip validation if no verification data is provided
    if item.sha256.is_none() && item.size.is_none() {
        log::debug!(
            "No validation data provided for {}, skipping validation",
            item.url
        );
        return Ok(());
    }

    // Use model_id from item if available, otherwise extract from save path
    // Path structure: llamacpp/models/{modelId}/model.gguf or llamacpp/models/{modelId}/mmproj.gguf
    let model_id = item
        .model_id
        .as_ref()
        .map(|s| s.as_str())
        .unwrap_or_else(|| {
            save_path
                .parent() // get parent directory (modelId folder)
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
        });

    if emit_event {
        app.emit(
            "onModelValidationStarted",
            serde_json::json!({
                "modelId": model_id,
                "downloadType": "Model",
            }),
        )
        .unwrap();
        log::info!("Starting validation for model: {model_id}");
    }

    // Validate size if provided (fast check first)
    if let Some(expected_size) = &item.size {
        log::info!("Starting size verification for {}", item.url);

        match tokio::fs::metadata(save_path).await {
            Ok(metadata) => {
                let actual_size = metadata.len();

                if actual_size != *expected_size {
                    log::error!(
                        "Size verification failed for {}. Expected: {} bytes, Actual: {} bytes",
                        item.url,
                        expected_size,
                        actual_size
                    );
                    return Err(format!(
                        "Size verification failed. Expected {expected_size} bytes but got {actual_size} bytes."
                    ));
                }

                log::info!(
                    "Size verification successful for {} ({} bytes)",
                    item.url,
                    actual_size
                );
            }
            Err(e) => {
                log::error!(
                    "Failed to get file metadata for {}: {}",
                    save_path.display(),
                    e
                );
                return Err(format!("Failed to verify file size: {e}"));
            }
        }
    }

    // Check for cancellation before expensive hash computation
    if cancel_token.is_cancelled() {
        log::info!("Validation cancelled for {}", item.url);
        return Err("Validation cancelled".to_string());
    }

    // Validate hash if provided (expensive check second)
    if let Some(expected_sha256) = &item.sha256 {
        log::info!("Starting Hash verification for {}", item.url);

        match jan_utils::crypto::compute_file_sha256_with_cancellation(save_path, cancel_token)
            .await
        {
            Ok(computed_sha256) => {
                if computed_sha256 != *expected_sha256 {
                    log::error!(
                        "Hash verification failed for {}. Expected: {}, Computed: {}",
                        item.url,
                        expected_sha256,
                        computed_sha256
                    );

                    return Err("Hash verification failed. The downloaded file is corrupted or has been tampered with.".to_string());
                }

                log::info!("Hash verification successful for {}", item.url);
            }
            Err(e) => {
                log::error!(
                    "Failed to compute SHA256 for {}: {}",
                    save_path.display(),
                    e
                );
                return Err(format!("Failed to verify file integrity: {e}"));
            }
        }
    }

    log::info!("All validations passed for {}", item.url);
    Ok(())
}

pub fn validate_proxy_config(config: &ProxyConfig) -> Result<(), String> {
    // Validate proxy URL format
    if let Err(e) = Url::parse(&config.url) {
        return Err(format!("Invalid proxy URL '{}': {e}", config.url));
    }

    // Check if proxy URL has valid scheme
    let url = Url::parse(&config.url).unwrap(); // Safe to unwrap as we just validated it
    match url.scheme() {
        "http" | "https" | "socks4" | "socks5" => {}
        scheme => return Err(format!("Unsupported proxy scheme: {scheme}")),
    }

    // Validate authentication credentials
    if config.username.is_some() && config.password.is_none() {
        return Err("Username provided without password".to_string());
    }

    if config.password.is_some() && config.username.is_none() {
        return Err("Password provided without username".to_string());
    }

    // Validate no_proxy entries
    if let Some(no_proxy) = &config.no_proxy {
        for entry in no_proxy {
            if entry.is_empty() {
                return Err("Empty no_proxy entry".to_string());
            }
            // Basic validation for wildcard patterns
            if entry.starts_with("*.") && entry.len() < 3 {
                return Err(format!("Invalid wildcard pattern: {entry}"));
            }
        }
    }

    // SSL verification settings are all optional booleans, no validation needed

    Ok(())
}

pub fn create_proxy_from_config(config: &ProxyConfig) -> Result<reqwest::Proxy, String> {
    // Validate the configuration first
    validate_proxy_config(config)?;

    let mut proxy = reqwest::Proxy::all(&config.url).map_err(err_to_string)?;

    // Add authentication if provided
    if let (Some(username), Some(password)) = (&config.username, &config.password) {
        proxy = proxy.basic_auth(username, password);
    }

    Ok(proxy)
}

pub fn should_bypass_proxy(url: &str, no_proxy: &[String]) -> bool {
    if no_proxy.is_empty() {
        return false;
    }

    // Parse the URL to get the host
    let parsed_url = match Url::parse(url) {
        Ok(u) => u,
        Err(_) => return false,
    };

    let host = match parsed_url.host_str() {
        Some(h) => h,
        None => return false,
    };

    // Check if host matches any no_proxy entry
    for entry in no_proxy {
        if entry == "*" {
            return true;
        }

        // Simple wildcard matching
        if let Some(domain) = entry.strip_prefix("*.") {
            if host.ends_with(domain) {
                return true;
            }
        } else if host == entry {
            return true;
        }
    }

    false
}

pub fn _get_client_for_item(
    item: &DownloadItem,
    header_map: &HeaderMap,
) -> Result<reqwest::Client, String> {
    build_client_for_item(item, header_map, false)
}

/// The client for one download item. `http1_only` is for the segments of a
/// multi-connection download: HTTP/2 would multiplex them over one TCP
/// connection, and the per-connection cap is exactly what they are there to
/// get around.
pub(super) fn headers_for_item(item: &DownloadItem, headers: &HeaderMap) -> Result<HeaderMap, String> {
    let mut scoped = headers.clone();
    if let Some(authorization) = &item.hf_authorization {
        let allowed = Url::parse(&item.url).is_ok_and(|url| url.scheme() == "https" && url.port_or_known_default() == Some(443) && matches!(url.host_str(), Some("huggingface.co" | "hf.co")));
        if allowed {
            let mut value = HeaderValue::from_str(&authorization.0).map_err(|_| "Invalid Hugging Face authorization header.".to_string())?;
            value.set_sensitive(true);
            scoped.insert(reqwest::header::AUTHORIZATION, value);
        }
    }
    Ok(scoped)
}

pub(super) fn build_client_for_item(
    item: &DownloadItem,
    header_map: &HeaderMap,
    http1_only: bool,
) -> Result<reqwest::Client, String> {
    let mut client_builder = reqwest::Client::builder()
        // ATO-233: a missing or renamed ggml-org release asset can leave the
        // HEAD request in helpers.rs hanging indefinitely (the CDN accepts the
        // TCP connection but never sends a response).  A 30-second connect
        // timeout caps that worst-case wait so a stale manifest tag fails fast
        // instead of blocking model load forever.
        .connect_timeout(Duration::from_secs(30))
        .http2_keep_alive_timeout(Duration::from_secs(15))
        // Lets the OS notice a peer that vanished without a FIN (a NAT that
        // dropped the mapping, a laptop that slept); the body watchdog in
        // `next_chunk_with_watchdog` is what bounds the wait in practice.
        .tcp_keepalive(Duration::from_secs(30))
        .default_headers(headers_for_item(item, header_map)?);
    if http1_only {
        client_builder = client_builder.http1_only();
    }

    // Add proxy configuration if provided
    if let Some(proxy_config) = &item.proxy {
        // Handle SSL verification settings
        if proxy_config.ignore_ssl.unwrap_or(false) {
            client_builder = client_builder.danger_accept_invalid_certs(true);
            log::info!("SSL certificate verification disabled for URL {}", item.url);
        }

        // Note: reqwest doesn't have fine-grained SSL verification controls
        // for verify_proxy_ssl, verify_proxy_host_ssl, verify_peer_ssl, verify_host_ssl
        // These settings are handled by the underlying TLS implementation

        // Check if this URL should bypass proxy
        let no_proxy = proxy_config.no_proxy.as_deref().unwrap_or(&[]);
        if !should_bypass_proxy(&item.url, no_proxy) {
            let proxy = create_proxy_from_config(proxy_config)?;
            client_builder = client_builder.proxy(proxy);
            log::info!("Using proxy {} for URL {}", proxy_config.url, item.url);
        } else {
            log::info!("Bypassing proxy for URL {}", item.url);
        }
    }

    client_builder.build().map_err(err_to_string)
}

pub fn _convert_headers(
    headers: &HashMap<String, String>,
) -> Result<HeaderMap, Box<dyn std::error::Error>> {
    let mut header_map = HeaderMap::new();
    for (k, v) in headers {
        let key = HeaderName::from_bytes(k.as_bytes())?;
        let value = HeaderValue::from_str(v)?;
        header_map.insert(key, value);
    }
    Ok(header_map)
}

async fn head_file_size(client: &reqwest::Client, url: &str) -> Result<u64, DownloadRequestError> {
    // ATO-233: 30-second per-request timeout so a slow or unresponsive CDN
    // endpoint (e.g. a 404 redirect chain) fails fast rather than hanging.
    let resp = client
        .head(url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| DownloadRequestError::Retryable(error.to_string()))?;
    let status = resp.status();
    if !status.is_success() {
        let message = format!("Failed to get file size: HTTP status {status}");
        if status == reqwest::StatusCode::REQUEST_TIMEOUT
            || status == reqwest::StatusCode::TOO_MANY_REQUESTS
            || status.is_server_error()
        {
            return Err(DownloadRequestError::Retryable(message));
        }
        return Err(DownloadRequestError::Fatal(message));
    }
    // this is buggy, always return 0 for HEAD request
    // Ok(resp.content_length().unwrap_or(0))

    Ok(resp
        .headers()
        .get("content-length")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0))
}

async fn head_file_size_with_retry(
    client: &reqwest::Client,
    url: &str,
    cancel_token: &CancellationToken,
    stage: Option<&StageReporter>,
) -> Result<u64, DownloadRequestError> {
    let mut retry_count = 0;
    if let Some(stage) = stage {
        stage.report(DownloadStage::CONNECTING, 0);
    }
    loop {
        match head_file_size(client, url).await {
            Ok(size) => return Ok(size),
            Err(DownloadRequestError::Retryable(error)) if retry_count < MAX_STREAM_RETRIES => {
                if cancel_token.is_cancelled() {
                    return Err(DownloadRequestError::Fatal(
                        "Download cancelled".to_string(),
                    ));
                }
                let delay = retry_delay(retry_count);
                log::warn!(
                    "Preflight HEAD for '{}' failed: {}. Retry {}/{} after {}ms",
                    url,
                    error,
                    retry_count + 1,
                    MAX_STREAM_RETRIES,
                    delay.as_millis()
                );
                if let Some(stage) = stage {
                    stage.report(DownloadStage::RETRYING, retry_count + 1);
                }
                wait_for_retry(delay, cancel_token)
                    .await
                    .map_err(DownloadRequestError::Fatal)?;
                retry_count += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

/// Resolves the expected size of a download before it starts.
///
/// ATO-302: the catalog size is preferred over a preflight HEAD request, and a
/// HEAD failure is never fatal — the GET path has its own retry policy and
/// surfaces the real error if the URL is actually unreachable. Only a
/// cancellation aborts the preflight.
pub(super) async fn preflight_file_size(
    client: &reqwest::Client,
    item: &DownloadItem,
    cancel_token: &CancellationToken,
    stage: Option<&StageReporter>,
) -> Result<u64, String> {
    if cancel_token.is_cancelled() {
        return Err("Download cancelled".to_string());
    }
    if let Some(size) = item.size.filter(|size| *size > 0) {
        return Ok(size);
    }
    match head_file_size_with_retry(client, &item.url, cancel_token, stage).await {
        Ok(size) => Ok(size),
        Err(error) => {
            if cancel_token.is_cancelled() {
                return Err("Download cancelled".to_string());
            }
            log::warn!(
                "Preflight HEAD for '{}' failed: {}. Continuing with unknown size",
                item.url,
                error
            );
            Ok(0)
        }
    }
}

// ===== MAIN DOWNLOAD FUNCTIONS =====

// Context passed to `download_single_file` to reduce the number of arguments
pub(super) struct DownloadCtx {
    pub header_map: HeaderMap,
    pub resume: bool,
    pub cancel_token: CancellationToken,
    pub evt_name: String,
    pub progress_tracker: ProgressTracker,
    pub tuning: TransferTuning,
}

/// Downloads multiple files in parallel with individual progress tracking
pub async fn _download_files_internal(
    app: tauri::AppHandle<impl Runtime>,
    items: &[DownloadItem],
    headers: &HashMap<String, String>,
    task_id: &str,
    resume: bool,
    cancel_token: CancellationToken,
) -> Result<(), String> {
    log::info!("Start download task: {task_id}");
    let cancel_token = cancel_token.child_token();

    let header_map = _convert_headers(headers).map_err(err_to_string)?;

    let evt_name = format!("download-{task_id}");
    // Built before the preflight loop on purpose: that loop is where a
    // download against an unreachable host spends its first silent minute.
    let stage_reporter = StageReporter::new(app.clone(), evt_name.clone());

    // A projector in another repository belongs to the same selection.
    let excluded = super::modelscope::excluded(task_id)
        || items.iter().any(|item| {
            super::modelscope::excluded(&item.url)
                || item
                    .model_id
                    .as_deref()
                    .is_some_and(super::modelscope::excluded)
        });
    let mut file_sizes: HashMap<String, u64> = HashMap::new();
    for item in items.iter() {
        let client = _get_client_for_item(item, &header_map).map_err(err_to_string)?;
        let size = preflight_file_size(&client, item, &cancel_token, Some(&stage_reporter)).await?;
        file_sizes.insert(item.url.clone(), size);
    }

    let total_size: u64 = file_sizes.values().sum();
    log::info!("Total download size: {total_size}");

    // Create progress tracker
    let progress_tracker = ProgressTracker::new(items, file_sizes.clone());

    // save file under Jan data folder — or under the root the core names for the managed engines'
    // models (TensorRT-LLM, vLLM), which on Windows is Atomic Chat's WSL distribution (change
    // `add-tensorrt-llm-windows`; one store, change `add-vllm-runtime`).
    let jan_data_folder = get_jan_data_folder_path(app.clone());
    let save_paths: Vec<PathBuf> = items
        .iter()
        .map(|item| normalize_path(&jan_data_folder.join(&item.save_path)))
        .collect();
    // Compare the paths as the filesystem sees them, not as they were spelled. On atomic Fedora
    // variants `/home` is a symlink to `/var/home`, so a target inside the data folder reached
    // under the other name looked like an escape attempt and blocked the download.
    let resolved_data_folder = canonicalize_existing_prefix(&jan_data_folder);
    let in_data_folder: Vec<bool> = save_paths
        .iter()
        .map(|path| canonicalize_existing_prefix(path).starts_with(&resolved_data_folder))
        .collect();
    // Asked only for a download that leaves the data folder, and asked now: the free space there
    // is the core's to measure (the volume list cannot see into the WSL guest).
    let core_location = if in_data_folder.iter().all(|inside| *inside) {
        None
    } else {
        crate::core::filesystem::model_roots::fetch(&app).await
    };
    for ((item, save_path), inside_data) in items.iter().zip(&save_paths).zip(&in_data_folder) {
        let inside = *inside_data
            || core_location.as_ref().is_some_and(|location| {
                crate::core::filesystem::model_roots::within(save_path, &location.root)
            });
        if !inside {
            return Err(format!(
                "Path {} is outside of Jan data folder {}",
                jan_data_folder.join(&item.save_path).display(),
                jan_data_folder.display()
            ));
        }
    }

    // ATO-467: `disk_io` is the largest failure cause, and two of its subcauses
    // are knowable before the first byte is fetched — the volume cannot hold
    // the download, and the save path overflows the Windows limit. Checking
    // them here turns a write error at 80% of a 20 GB transfer into an upfront
    // message that names the actual problem.
    // A third is knowable too: a file larger than its drive's file system can
    // store at all (FAT32), which used to surface as `disk_full` on a drive
    // with room to spare.
    let mut already_downloaded = Vec::new();
    let mut held_on_disk = Vec::new();
    for (item, save_path) in items.iter().zip(&save_paths) {
        ensure_path_within_limit(save_path)?;
        let size = expected_download_size(item, file_sizes.get(&item.url).copied().unwrap_or(0));
        ensure_file_fits_file_system(save_path, size)?;
        let kept = if resume {
            let kept = bytes_kept_on_resume(item, save_path, size);
            already_downloaded.push(kept);
            kept
        } else {
            0
        };
        held_on_disk.push(bytes_held_on_disk(save_path, kept, size));
    }
    let required = required_free_bytes(total_size, &held_on_disk);
    match &core_location {
        Some(location) => check_reported_free_space(location.free_bytes, required)?,
        // The destination's own volume, asked directly: a model folder can sit
        // on another drive than the data folder (a junction, a mounted folder).
        None => ensure_free_space(save_paths.first().unwrap_or(&jan_data_folder), required)?,
    }

    // A resume starts from everything it keeps, for every file at once. Each
    // file used to report only when its own transfer began, so the first
    // events of a resumed task summed one file's bytes and zero for the rest:
    // the bar dropped below where the pause had left it, then climbed back.
    if resume && total_size > 0 {
        for (index, kept) in already_downloaded.iter().enumerate() {
            progress_tracker
                .update_progress(&format!("{task_id}-{index}"), *kept)
                .await;
        }
        let (transferred, total) = progress_tracker.get_total_progress().await;
        let _ = app.emit(
            &evt_name,
            DownloadEvent {
                transferred,
                total,
                stage: None,
            },
        );
    }

    // Collect download tasks for parallel execution
    let mut download_tasks = Vec::new();

    for (index, (item, save_path)) in items.iter().zip(save_paths).enumerate() {
        // Spawn download task for each file
        let mut item_clone = item.clone();
        if excluded {
            item_clone.modelscope = None;
        }
        let app_clone = app.clone();
        let file_id = format!("{task_id}-{index}");
        let file_size = file_sizes.get(&item.url).copied().unwrap_or(0);

        let ctx = DownloadCtx {
            header_map: header_map.clone(),
            resume,
            cancel_token: cancel_token.clone(),
            evt_name: evt_name.clone(),
            progress_tracker: progress_tracker.clone(),
            tuning: TransferTuning::default(),
        };

        let task = tokio::spawn(async move {
            download_single_file(app_clone, &item_clone, &save_path, file_id, file_size, ctx).await
        });

        download_tasks.push(task);
    }

    // Wait for all downloads to complete
    let mut validation_tasks = Vec::new();
    let mut failure = None;
    for (task, item) in download_tasks.into_iter().zip(items.iter()) {
        let result = task
            .await
            .unwrap_or_else(|error| Err(format!("Task join error: {error}")));

        match result {
            // A finished copy found on disk was checked on the way in.
            Ok(finished) if finished.verified => {}
            Ok(FinishedFile {
                path: downloaded_path,
                ..
            }) => {
                // Spawn validation task in parallel
                let item_clone = item.clone();
                let app_clone = app.clone();
                let path_clone = downloaded_path.clone();
                let cancel_token_clone = cancel_token.clone();
                let validation_task = tokio::spawn(async move {
                    validate_downloaded_file(
                        &item_clone,
                        &path_clone,
                        &app_clone,
                        &cancel_token_clone,
                        false,
                    )
                    .await
                });
                validation_tasks.push((validation_task, downloaded_path, item.clone()));
            }
            Err(error) => {
                failure.get_or_insert(error);
                cancel_token.cancel();
            }
        }
    }

    let model_id = items
        .iter()
        .find_map(|item| item.model_id.as_ref())
        .map(|s| s.as_str())
        .or_else(|| {
            items.first().and_then(|item| {
                std::path::Path::new(&item.save_path)
                    .parent()
                    .and_then(|p| p.file_name())
                    .and_then(|n| n.to_str())
            })
        })
        .unwrap_or("unknown");

    if !validation_tasks.is_empty()
        && items
            .iter()
            .any(|item| item.sha256.is_some() || item.size.is_some())
    {
        let _ = app.emit(
            "onModelValidationStarted",
            serde_json::json!({
                "modelId": model_id,
                "downloadType": "Model",
            }),
        );
        log::info!("Starting validation for model: {model_id}");
    }

    // Wait for all validations to complete
    for (validation_task, save_path, _item) in validation_tasks {
        let validation_result = validation_task
            .await
            .unwrap_or_else(|error| Err(format!("Validation task join error: {error}")));

        if let Err(validation_error) = validation_result {
            if cancel_token.is_cancelled() {
                failure.get_or_insert(validation_error);
                continue;
            }
            // Clean up the file if validation fails. Logged at warn: this is a
            // deletion of user data (several GB of it, for a model file), and
            // when a report says "the app removed my model" this line is what
            // says whether the downloader did it, and to which file.
            log::warn!(
                "Validation failed ({validation_error}); removing {}",
                save_path.display()
            );
            remove_file_best_effort(&save_path).await;

            // Try to clean up the parent directory if it's empty. `remove_dir`
            // (not `remove_dir_all`) is load-bearing: the directory is shared
            // with the model's mmproj, drafts and sibling shards, and it must
            // survive whenever any of them are still there.
            if let Some(parent) = save_path.parent() {
                let _ = tokio::fs::remove_dir(parent).await;
            }

            failure.get_or_insert(validation_error);
            cancel_token.cancel();
        }
    }
    if let Some(error) = failure {
        return Err(error);
    }

    // Emit final progress
    let (transferred, total) = progress_tracker.get_total_progress().await;
    let final_evt = DownloadEvent {
        transferred,
        total,
        stage: None,
    };
    app.emit(&evt_name, final_evt).unwrap();
    Ok(())
}

/// Downloads a single file without blocking other downloads
async fn download_single_file(
    app: tauri::AppHandle<impl Runtime>,
    item: &DownloadItem,
    save_path: &std::path::Path,
    file_id: String,
    file_size: u64,
    ctx: DownloadCtx,
) -> Result<FinishedFile, String> {
    let DownloadCtx {
        header_map,
        resume,
        cancel_token,
        evt_name,
        progress_tracker,
        tuning,
    } = ctx;
    let keep_partial_on_cancel = true;
    // Before anything reads the partial's state: a predecessor that is still
    // winding down would change it under us.
    let _writer_guard = lock_path_for_writing(save_path, &cancel_token).await?;
    // Create parent directories if they don't exist
    if let Some(parent) = save_path.parent() {
        if !parent.exists() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| disk_err_to_string(&error))?;
        }
    }

    let expected_size = expected_download_size(item, file_size);
    if finished_copy_on_disk(item, save_path, expected_size, resume, &cancel_token).await? {
        // Partials left from a fetch over it hold nothing it lacks.
        for ext in ["tmp", "url", segmented::PARTS_EXT, "parts.new"] {
            remove_file_best_effort(&sidecar_path(save_path, ext)).await;
        }
        progress_tracker
            .update_progress(&file_id, expected_size)
            .await;
        let (transferred, total) = progress_tracker.get_total_progress().await;
        let _ = app.emit(
            &evt_name,
            DownloadEvent {
                transferred,
                total,
                stage: None,
            },
        );
        log::info!(
            "'{}' is already complete on disk ({expected_size} bytes); not downloading it again",
            item.url
        );
        return Ok(FinishedFile {
            path: save_path.to_path_buf(),
            verified: true,
        });
    }

    let stage_reporter = StageReporter::new(app.clone(), evt_name.clone());

    let tmp_save_path = sidecar_path(save_path, "tmp");
    let url_save_path = sidecar_path(save_path, "url");

    let mut should_resume = resume
        && tmp_save_path.exists()
        && tokio::fs::read_to_string(&url_save_path)
            .await
            .map(|saved| saved == item.resume_identity()) // the same file, by key or URL
            .unwrap_or(false);

    // Decode URL for better readability in logs
    let decoded_url = url::Url::parse(&item.url)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| item.url.clone());
    log::info!("Started downloading: {decoded_url}");
    let client = Transport::new(item, &header_map, false, &stage_reporter)?;
    let mut download_delta = 0u64;
    let mut initial_progress = 0u64;

    if segmented::eligible(expected_size, &tuning) {
        let outcome = segmented::download(segmented::FileJob {
            app: &app,
            item,
            save_path,
            file_id: &file_id,
            size: expected_size,
            resume: should_resume,
            header_map: &header_map,
            cancel_token: &cancel_token,
            evt_name: &evt_name,
            progress_tracker: &progress_tracker,
            tuning: &tuning,
            stage: &stage_reporter,
        })
        .await?;
        match outcome {
            segmented::SegmentedOutcome::Done => return Ok(FinishedFile::downloaded(save_path)),
            segmented::SegmentedOutcome::Declined(reason) => {
                log::info!(
                    "Downloading '{}' over one connection from byte 0: {reason}",
                    item.url
                );
                should_resume = false;
            }
            segmented::SegmentedOutcome::SingleStream => {}
        }
    }

    let (resp, _actual_url) = if should_resume {
        let downloaded_size = tmp_save_path
            .metadata()
            .map_err(|error| disk_err_to_string(&error))?
            .len();
        if expected_size > 0 && downloaded_size == expected_size {
            progress_tracker
                .update_progress(&file_id, downloaded_size)
                .await;
            rename_retrying(&tmp_save_path, save_path)
                .await
                .map_err(|error| disk_err_to_string(&error))?;
            remove_file_best_effort(&url_save_path).await;
            log::info!("Completed download was already present for '{}'", item.url);
            return Ok(FinishedFile::downloaded(save_path));
        }
        if expected_size > 0 && downloaded_size > expected_size {
            log::warn!(
                "Partial file for '{}' is larger than expected ({} > {}); restarting",
                item.url,
                downloaded_size,
                expected_size
            );
            should_resume = false;
            let resp = request_download_response_with_retry(
                &client,
                &item.url,
                0,
                None,
                expected_size,
                tuning.response_timeout,
                &cancel_token,
                Some(&stage_reporter),
            )
            .await
            .map_err(|error| error.to_string())?;
            (resp, item.url.clone())
        } else {
            match request_download_response_with_retry(
                &client,
                &item.url,
                downloaded_size,
                None,
                expected_size,
                tuning.response_timeout,
                &cancel_token,
                Some(&stage_reporter),
            )
            .await
            {
                Ok(resp) => {
                    log::info!(
                        "Resume download: {}, already downloaded {} bytes",
                        item.url,
                        downloaded_size
                    );
                    initial_progress = downloaded_size;

                    // Initialize progress for resumed download
                    progress_tracker
                        .update_progress(&file_id, downloaded_size)
                        .await;

                    // Emit initial combined progress
                    let (combined_transferred, combined_total) =
                        progress_tracker.get_total_progress().await;
                    let evt = DownloadEvent {
                        transferred: combined_transferred,
                        total: combined_total,
                        stage: None,
                    };
                    app.emit(&evt_name, evt).unwrap();

                    (resp, item.url.clone())
                }
                Err(DownloadRequestError::RestartRequired(error)) => {
                    log::warn!("Resume is unavailable for '{}': {error}", item.url);
                    let resp = request_download_response_with_retry(
                        &client,
                        &item.url,
                        0,
                        None,
                        expected_size,
                        tuning.response_timeout,
                        &cancel_token,
                        Some(&stage_reporter),
                    )
                    .await
                    .map_err(|request_error| request_error.to_string())?;
                    should_resume = false;
                    (resp, item.url.clone())
                }
                Err(error) => return Err(error.to_string()),
            }
        }
    } else {
        let resp = request_download_response_with_retry(
            &client,
            &item.url,
            0,
            None,
            expected_size,
            tuning.response_timeout,
            &cancel_token,
            Some(&stage_reporter),
        )
        .await
        .map_err(|error| error.to_string())?;
        (resp, item.url.clone())
    };

    let mut stream = resp.bytes_stream();

    // The response can take long enough to arrive that the task was cancelled
    // meanwhile; creating the file now would truncate a partial worth keeping.
    if cancel_token.is_cancelled() {
        log::info!("Download cancelled: {}", item.url);
        return Err("Download cancelled".to_string());
    }

    let file = if should_resume {
        // resume download, append to existing file
        tokio::fs::OpenOptions::new()
            .write(true)
            .append(true)
            .open(&tmp_save_path)
            .await
            .map_err(|error| disk_err_to_string(&error))?
    } else {
        // start new download, create a new file
        File::create(&tmp_save_path)
            .await
            .map_err(|error| disk_err_to_string(&error))?
    };
    // Publish the identity only after accepting the response and opening
    // its file. An early failure must not relabel another URL's partial.
    tokio::fs::write(&url_save_path, item.resume_identity())
        .await
        .map_err(|error| disk_err_to_string(&error))?;
    let mut writer = tokio::io::BufWriter::new(file);
    let mut total_transferred = initial_progress;
    let mut retry_count = 0u32;
    let mut progress_since_retry_reset = 0u64;
    let mut progress_clock = std::time::Instant::now();

    // write chunk to file
    loop {
        // Raced with the token: on a slow link the next chunk is seconds away,
        // and until it arrived a cancelled download kept the file open. Raced
        // with a watchdog too: a connection that died without a FIN never
        // yields another chunk or an error, and waited here forever.
        let next = next_chunk_with_watchdog(&mut stream, &cancel_token, &tuning, || {
            stage_reporter.report(DownloadStage::STALLED, 0)
        })
        .await;
        let stream_error = match next {
            NextChunk::Cancelled => {
                // Lands the buffered tail and any write still in flight, so the
                // partial's length is final before the path lock is released.
                let _ = writer.flush().await;
                log::info!("Download cancelled: {}", item.url);
                return Err("Download cancelled".to_string());
            }
            NextChunk::End if expected_size > 0 && total_transferred < expected_size => Some(
                format!("stream ended after {total_transferred} of {expected_size} bytes"),
            ),
            NextChunk::End => break,
            NextChunk::Chunk(chunk) => {
                if cancel_token.is_cancelled() {
                    if !keep_partial_on_cancel && !should_resume {
                        tokio::fs::remove_dir_all(&save_path.parent().unwrap())
                            .await
                            .ok();
                    }
                    log::info!("Download cancelled: {}", item.url);
                    return Err("Download cancelled".to_string());
                }

                writer
                    .write_all(&chunk)
                    .await
                    .map_err(|error| disk_err_to_string(&error))?;
                download_delta += chunk.len() as u64;
                total_transferred += chunk.len() as u64;
                progress_since_retry_reset += chunk.len() as u64;
                if progress_since_retry_reset >= RETRY_RESET_PROGRESS_BYTES {
                    retry_count = 0;
                    progress_since_retry_reset = 0;
                }

                if download_delta > 0 && progress_clock.elapsed() >= tuning.progress_interval {
                    progress_tracker
                        .update_progress(&file_id, total_transferred)
                        .await;
                    progress_clock = std::time::Instant::now();
                    download_delta = 0u64;

                    if progress_tracker.claim_emit(tuning.progress_interval) {
                        let (combined_transferred, combined_total) =
                            progress_tracker.get_total_progress().await;
                        let evt = DownloadEvent {
                            transferred: combined_transferred,
                            total: combined_total,
                            stage: None,
                        };
                        app.emit(&evt_name, evt).unwrap();
                    }
                }
                None
            }
            NextChunk::Failed(error) => Some(error),
        };

        if let Some(stream_error) = stream_error {
            // A buffered write only reaches the filesystem here, so a full disk
            // usually surfaces at this flush rather than at `write_all` — it
            // has to carry the subcause tag too.
            writer.flush().await.map_err(|error| {
                let tagged = disk_err_to_string(&error);
                format!(
                    "{tagged} (failed to flush partial download before retrying '{}')",
                    item.url
                )
            })?;
            let durable_offset = tokio::fs::metadata(&tmp_save_path)
                .await
                .map_err(|error| disk_err_to_string(&error))?
                .len();
            if durable_offset != total_transferred {
                return Err(format!(
                    "Partial download size mismatch for '{}': tracked {total_transferred} bytes but persisted {durable_offset} bytes",
                    item.url
                ));
            }

            loop {
                if retry_count >= MAX_STREAM_RETRIES {
                    return Err(format!(
                        "Download failed after {MAX_STREAM_RETRIES} retries at byte {durable_offset}: {stream_error}"
                    ));
                }
                if cancel_token.is_cancelled() {
                    return Err("Download cancelled".to_string());
                }
                let delay = retry_delay(retry_count);
                log::warn!(
                    "Stream error at byte {} for '{}': {}. \
                     Retry {}/{} after {}ms",
                    durable_offset,
                    item.url,
                    stream_error,
                    retry_count + 1,
                    MAX_STREAM_RETRIES,
                    delay.as_millis()
                );
                // The reconnect ladder used to run silently; the row said
                // "stalled" at best while it waited through the backoff.
                stage_reporter.report(DownloadStage::RETRYING, retry_count + 1);
                wait_for_retry(delay, &cancel_token).await?;
                retry_count += 1;

                let reconnect = |offset| {
                    let request = client.get(
                        &item.url,
                        offset,
                        None,
                        expected_size,
                        tuning.response_timeout,
                        retry_count,
                    );
                    let cancel = &cancel_token;
                    async move {
                        tokio::select! {
                            biased;
                            _ = cancel.cancelled() => Err(DownloadRequestError::Fatal("Download cancelled".into())),
                            result = request => result,
                        }
                    }
                };
                match reconnect(durable_offset).await {
                    Ok(response) => {
                        stream = response.bytes_stream();
                        break;
                    }
                    Err(DownloadRequestError::RestartRequired(range_error)) => {
                        match reconnect(0).await {
                            Ok(response) => {
                                let new_file = File::create(&tmp_save_path)
                                    .await
                                    .map_err(|error| disk_err_to_string(&error))?;
                                writer = tokio::io::BufWriter::new(new_file);
                                progress_tracker.update_progress(&file_id, 0).await;
                                total_transferred = 0;
                                download_delta = 0;
                                progress_since_retry_reset = 0;
                                stream = response.bytes_stream();
                                should_resume = false;
                                log::warn!(
                                    "Server cannot resume '{}' ({}); restarted from byte 0",
                                    item.url,
                                    range_error
                                );
                                break;
                            }
                            Err(DownloadRequestError::Retryable(error)) => {
                                log::warn!(
                                    "Full-download reconnect for '{}' failed: {}",
                                    item.url,
                                    error
                                );
                            }
                            Err(error) => return Err(error.to_string()),
                        }
                    }
                    Err(DownloadRequestError::Retryable(error)) => {
                        log::warn!(
                            "Range reconnect at byte {} for '{}' failed: {}",
                            durable_offset,
                            item.url,
                            error
                        );
                    }
                    Err(error) => return Err(error.to_string()),
                }
            }
        }
    }

    writer
        .flush()
        .await
        .map_err(|error| disk_err_to_string(&error))?;
    let persisted_size = tokio::fs::metadata(&tmp_save_path)
        .await
        .map_err(|error| disk_err_to_string(&error))?
        .len();
    if persisted_size != total_transferred {
        return Err(format!(
            "Downloaded file size mismatch for '{}': tracked {total_transferred} bytes but persisted {persisted_size} bytes",
            item.url
        ));
    }
    if expected_size > 0 && persisted_size != expected_size {
        return Err(format!(
            "Incomplete download for '{}': expected {expected_size} bytes but received {persisted_size} bytes; partial file was kept for resume",
            item.url
        ));
    }

    // Our own handle goes before the rename, so the retry below only ever
    // waits on other processes.
    drop(writer);

    // Final progress update for this file
    progress_tracker
        .update_progress(&file_id, total_transferred)
        .await;

    // Emit final combined progress
    let (combined_transferred, combined_total) = progress_tracker.get_total_progress().await;
    let evt = DownloadEvent {
        transferred: combined_transferred,
        total: combined_total,
        stage: None,
    };
    app.emit(&evt_name, evt).unwrap();

    // Rename the tmp file to the final file. On Windows the scanner, indexer or
    // sync client that opens a just-finished file makes this fail for seconds,
    // so it is retried; the `.url` sidecar left behind by a failed delete is
    // harmless once the file has its final name, so that is only logged.
    rename_retrying(&tmp_save_path, save_path)
        .await
        .map_err(|error| disk_err_to_string(&error))?;
    remove_file_best_effort(&url_save_path).await;

    // Decode URL for better readability in logs
    let decoded_url = url::Url::parse(&item.url)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| item.url.clone());
    log::info!("Finished downloading: {decoded_url}");
    Ok(FinishedFile::downloaded(save_path))
}

#[cfg(test)]
pub(super) async fn download_single_file_for_test(
    app: tauri::AppHandle<tauri::test::MockRuntime>,
    item: &DownloadItem,
    save_path: &Path,
    expected_size: u64,
) -> Result<std::path::PathBuf, String> {
    download_single_file_with_token_for_test(
        app,
        item,
        save_path,
        expected_size,
        false,
        CancellationToken::new(),
    )
    .await
}

#[cfg(test)]
pub(super) async fn download_single_file_with_token_for_test(
    app: tauri::AppHandle<tauri::test::MockRuntime>,
    item: &DownloadItem,
    save_path: &Path,
    expected_size: u64,
    resume: bool,
    cancel_token: CancellationToken,
) -> Result<std::path::PathBuf, String> {
    download_single_file_with_tuning_for_test(
        app,
        item,
        save_path,
        expected_size,
        resume,
        cancel_token,
        TransferTuning::default(),
    )
    .await
}

#[cfg(test)]
pub(super) async fn download_single_file_with_tuning_for_test(
    app: tauri::AppHandle<tauri::test::MockRuntime>,
    item: &DownloadItem,
    save_path: &Path,
    expected_size: u64,
    resume: bool,
    cancel_token: CancellationToken,
    tuning: TransferTuning,
) -> Result<std::path::PathBuf, String> {
    let file_id = "test-download".to_string();
    let mut sizes = HashMap::new();
    sizes.insert(file_id.clone(), expected_size);
    let ctx = DownloadCtx {
        header_map: HeaderMap::new(),
        resume,
        cancel_token,
        evt_name: "test-download-progress".to_string(),
        progress_tracker: ProgressTracker::new(std::slice::from_ref(item), sizes),
        tuning,
    };
    download_single_file(app, item, save_path, file_id, expected_size, ctx)
        .await
        .map(|finished| finished.path)
}

#[cfg(test)]
pub(super) async fn validate_downloaded_file_for_test(
    item: &DownloadItem,
    save_path: &Path,
    app: &tauri::AppHandle<tauri::test::MockRuntime>,
) -> Result<(), String> {
    validate_downloaded_file(item, save_path, app, &CancellationToken::new(), false).await
}

// ===== HTTP CLIENT HELPER FUNCTIONS =====

/// Downloads from the original URL directly
pub async fn _get_maybe_resume_with_fallback(
    client: &reqwest::Client,
    url: &str,
    start_bytes: u64,
) -> Result<(reqwest::Response, String), String> {
    log::info!("Downloading from original URL: {}", url);
    let resp = request_download_response(
        client,
        url,
        start_bytes,
        None,
        0,
        TransferTuning::default().response_timeout,
    )
    .await
    .map_err(|error| error.to_string())?;
    Ok((resp, url.to_string()))
}

/// Send a request and wait for its response headers, at most `timeout`.
async fn send_with_timeout(
    request: reqwest::RequestBuilder,
    timeout: Duration,
) -> Result<reqwest::Response, DownloadRequestError> {
    match tokio::time::timeout(timeout, request.send()).await {
        Ok(result) => result.map_err(|error| DownloadRequestError::Retryable(error.to_string())),
        Err(_) => Err(DownloadRequestError::Retryable(format!(
            "request timed out: no response within {}s",
            timeout.as_secs_f32()
        ))),
    }
}

fn http_failure(status: reqwest::StatusCode, body: &str, action: &str) -> DownloadRequestError {
    let message = format!("{action}: HTTP status {status}, {body}");
    let reason = body.to_ascii_lowercase();
    let restricted = [
        "gated",
        "private repo",
        "access to model",
        "authenticated",
        "access request",
        "access token",
        "not authorized",
        "authorized list",
    ]
    .iter()
    .any(|term| reason.contains(term));
    if matches!(status.as_u16(), 403 | 451) && !restricted {
        return DownloadRequestError::Unavailable(message);
    }
    DownloadRequestError::Fatal(message)
}

/// Request `url` from `start_bytes`, up to and including `end_inclusive` when
/// given. Anything but a plain GET from byte 0 is a Range request and must be
/// answered with a matching 206.
pub(super) async fn request_download_response(
    client: &reqwest::Client,
    url: &str,
    start_bytes: u64,
    end_inclusive: Option<u64>,
    expected_size: u64,
    response_timeout: Duration,
) -> Result<reqwest::Response, DownloadRequestError> {
    if start_bytes > 0 || end_inclusive.is_some() {
        let range = match end_inclusive {
            Some(end) => format!("bytes={start_bytes}-{end}"),
            None => format!("bytes={start_bytes}-"),
        };
        let resp =
            send_with_timeout(client.get(url).header(RANGE, range), response_timeout).await?;
        match resp.status() {
            reqwest::StatusCode::PARTIAL_CONTENT => {
                validate_content_range(&resp, start_bytes, expected_size)?;
                Ok(resp)
            }
            reqwest::StatusCode::OK => {
                validate_full_response_size(&resp, expected_size)?;
                let status = resp.status();
                Err(DownloadRequestError::RestartRequired(format!(
                    "Server did not accept resume offset {start_bytes}: HTTP status {status}"
                )))
            }
            reqwest::StatusCode::RANGE_NOT_SATISFIABLE => {
                // A complete replacement file can end before the catalog's
                // old size. Retrying from zero would discard it and repeat
                // forever; leave the partial intact for an explicit retry.
                Err(DownloadRequestError::Fatal(format!(
                    "Server rejected the saved download offset {start_bytes}: HTTP 416. \
                     Partial download was kept. Refresh the model catalog and retry."
                )))
            }
            status
                if status == reqwest::StatusCode::REQUEST_TIMEOUT
                    || status == reqwest::StatusCode::TOO_MANY_REQUESTS
                    || status.is_server_error() =>
            {
                Err(DownloadRequestError::Retryable(format!(
                    "Resume request failed with HTTP status {status}"
                )))
            }
            status => {
                let body = resp.text().await.unwrap_or_default();
                // A multi-connection download asks for ranges from byte 0 too;
                // only a request past it resumes anything.
                let action = if start_bytes > 0 {
                    "Failed to resume download"
                } else {
                    "Failed to download"
                };
                Err(http_failure(status, &body, action))
            }
        }
    } else {
        let resp = send_with_timeout(client.get(url), response_timeout).await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            let message = format!("Failed to download: HTTP status {status}, {body}");
            if status == reqwest::StatusCode::REQUEST_TIMEOUT
                || status == reqwest::StatusCode::TOO_MANY_REQUESTS
                || status.is_server_error()
            {
                return Err(DownloadRequestError::Retryable(message));
            }
            return Err(http_failure(status, &body, "Failed to download"));
        }
        if resp.status() == reqwest::StatusCode::PARTIAL_CONTENT {
            validate_content_range(&resp, 0, expected_size)?;
        } else {
            validate_full_response_size(&resp, expected_size)?;
        }
        Ok(resp)
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn request_download_response_with_retry(
    client: &Transport,
    url: &str,
    start_bytes: u64,
    end_inclusive: Option<u64>,
    expected_size: u64,
    response_timeout: Duration,
    cancel_token: &CancellationToken,
    stage: Option<&StageReporter>,
) -> Result<reqwest::Response, DownloadRequestError> {
    let mut retry_count = 0;
    loop {
        let response = tokio::select! {
            biased;
            _ = cancel_token.cancelled() => {
                return Err(DownloadRequestError::Fatal("Download cancelled".to_string()));
            }
            response = client.get(
                url,
                start_bytes,
                end_inclusive,
                expected_size,
                response_timeout,
                retry_count,
            ) => response,
        };
        match response {
            Ok(response) => return Ok(response),
            Err(DownloadRequestError::Retryable(error)) if retry_count < MAX_STREAM_RETRIES => {
                if cancel_token.is_cancelled() {
                    return Err(DownloadRequestError::Fatal(
                        "Download cancelled".to_string(),
                    ));
                }
                let delay = retry_delay(retry_count);
                log::warn!(
                    "Download request for '{}' failed: {}. Retry {}/{} after {}ms",
                    url,
                    error,
                    retry_count + 1,
                    MAX_STREAM_RETRIES,
                    delay.as_millis()
                );
                if let Some(stage) = stage {
                    stage.report(DownloadStage::RETRYING, retry_count + 1);
                }
                wait_for_retry(delay, cancel_token)
                    .await
                    .map_err(DownloadRequestError::Fatal)?;
                retry_count += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

pub async fn _get_maybe_resume(
    client: &reqwest::Client,
    url: &str,
    start_bytes: u64,
) -> Result<reqwest::Response, String> {
    request_download_response(
        client,
        url,
        start_bytes,
        None,
        0,
        TransferTuning::default().response_timeout,
    )
    .await
    .map_err(|error| error.to_string())
}
