//! Source acquisition and first-generation publication for pinned Splash plans.
use super::{
    commands::AtomicCoreClient,
    fastflowlm_models::{owned, read_document, write_document},
    host_step::{claim, is_claimed},
    splash_drafts::{draft_pool, ProgressSink},
    splash_write::SplashWrite,
};
use crate::core::downloads::{
    helpers::{_download_files_internal, sidecar_path},
    models::{DownloadItem, HuggingFaceAuthorization, ProxyConfig},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Listener, Runtime, State};
use tokio::{fs, io::AsyncWriteExt};
use tokio_util::sync::CancellationToken;

#[cfg(target_os = "macos")]
use super::splash_draft_cache as draft_cache;

pub mod removal;

const ROOT: &str = "/models/splash";

#[derive(Clone, Copy, PartialEq)]
enum Stop {
    Pause,
    Cancel,
}

struct Control {
    phase: &'static str,
    stop: Option<Stop>,
}

struct Run {
    state: Mutex<Control>,
    token: CancellationToken,
}

impl Run {
    fn advance(&self, phase: &'static str) -> Result<(), String> {
        let mut state = self.state.lock().unwrap();
        if state.stop.is_some() {
            return Err("Splash job stopped.".into());
        }
        state.phase = phase;
        Ok(())
    }

    fn stop(&self, mode: Stop) -> Result<(), String> {
        let mut state = self.state.lock().unwrap();
        if state.phase == "publishing" || (mode == Stop::Pause && state.phase != "transferring") {
            return Err("This phase of Splash installation cannot be interrupted.".into());
        }
        if mode == Stop::Cancel || state.stop.is_none() {
            state.stop = Some(mode);
        }
        self.token.cancel();
        Ok(())
    }

    fn stopped(&self) -> Option<Stop> {
        self.state.lock().unwrap().stop
    }
}

fn runs() -> &'static Mutex<HashMap<String, Arc<Run>>> {
    static RUNS: OnceLock<Mutex<HashMap<String, Arc<Run>>>> = OnceLock::new();
    RUNS.get_or_init(|| Mutex::new(HashMap::new()))
}

struct RunRegistration(String);

impl Drop for RunRegistration {
    fn drop(&mut self) {
        runs().lock().unwrap().remove(&self.0);
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Source {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    public: Option<bool>,
    repo: String,
    revision: String,
    path: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
enum Sha256Source {
    #[serde(rename = "hf-lfs")]
    HuggingFaceLfs,
    #[serde(rename = "hf-lfs-etag")]
    HuggingFaceEtag,
    #[serde(rename = "hf-git-blob")]
    HuggingFaceGitBlob,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct FilePin {
    group: String,
    role: String,
    relative_path: String,
    size: u64,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sha256_source: Option<Sha256Source>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source_oid: Option<String>,
    source: Option<Source>,
    local_path: Option<PathBuf>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SplashPlan {
    descriptor: Value,
    files: Vec<FilePin>,
    name: String,
    #[serde(default)]
    replace_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rebind_from: Option<String>,
}

#[derive(Deserialize)]
pub struct ReplacementConfirmation {
    revision: u64,
    dependencies: Vec<Value>,
}

#[derive(Deserialize, Serialize)]
struct DependentPreparation {
    descriptor: Value,
    request_id: String,
    fingerprint: Option<String>,
    operation_id: Option<String>,
}

impl DependentPreparation {
    fn new(descriptor: Value) -> Self {
        Self {
            descriptor,
            request_id: format!("splash-dependent-{}", uuid::Uuid::new_v4()),
            fingerprint: None,
            operation_id: None,
        }
    }
}

#[derive(Deserialize, Serialize)]
struct RegistryUpdate {
    owner: Value,
    expected_version: String,
    model_yml: String,
}

#[derive(Deserialize)]
struct ReplacementPlan {
    descriptors: Vec<Value>,
    registries: Vec<ReplacementRegistry>,
}

#[derive(Deserialize)]
struct ReplacementRegistry {
    owner: Value,
    expected_version: String,
}

#[derive(Deserialize, Serialize)]
struct Job {
    id: String,
    plan: SplashPlan,
    phase: String,
    #[serde(default)]
    attempt: u32,
    #[serde(default)]
    reservation_attempt: u32,
    #[serde(default)]
    draft_key: Option<String>,
    reservation: Option<String>,
    preparation: Option<String>,
    #[serde(default)]
    prepare_request: Option<Value>,
    #[serde(default)]
    retain_downloads: bool,
    #[serde(default)]
    dependents: Option<Vec<DependentPreparation>>,
    #[serde(default)]
    registry_updates: Option<Vec<RegistryUpdate>>,
    permit: Option<String>,
    marker: Option<String>,
    #[serde(default)]
    preview: Option<Value>,
    error: Option<String>,
}

impl Job {
    fn record_preparation(&mut self, descriptor: Value, fingerprint: &str, candidate: bool) {
        let mut request = json!({
            "request_id": format!("{}-prepare-{}", self.id, self.attempt),
            "expected_fingerprint": fingerprint,
            "descriptor": descriptor,
            "disposition": if candidate { "candidate" } else { "binding" },
        });
        if let Some(previous) = &self.plan.rebind_from {
            request["rebind_from"] = json!(previous);
        }
        self.prepare_request = Some(request);
    }

    fn needs_acquisition(&self) -> bool {
        self.preparation.is_none() && self.prepare_request.is_none()
    }

    fn restart_preparation(&mut self) -> Result<(), String> {
        self.attempt = self
            .attempt
            .checked_add(1)
            .ok_or("Too many Splash preparation attempts.")?;
        self.preparation = None;
        if self.retain_downloads {
            if let Some(request) = &mut self.prepare_request {
                request["request_id"] = json!(format!("{}-prepare-{}", self.id, self.attempt));
            }
        } else {
            self.prepare_request = None;
        }
        self.retain_downloads = false;
        Ok(())
    }

    fn can_retain_downloads(&self) -> bool {
        self.phase == "preparing" && self.prepare_request.is_some()
    }
}

impl Job {
    fn summary(&self) -> Value {
        let source_repo = self
            .plan
            .files
            .iter()
            .filter(|file| file.group == "target" && file.role == "weight")
            .find_map(|file| file.source.as_ref().map(|source| source.repo.as_str()));
        json!({
            "id": self.id, "name": self.plan.name,
            "model_id": self.plan.descriptor["model_id"],
            "variant_id": self.plan.descriptor["variant_id"],
            "owner": self.plan.descriptor["owner"],
            "draft_key": self.draft_key,
            "phase": self.phase, "error": self.error,
            "preview": self.preview,
            "retain_downloads": self.retain_downloads,
            "display": {
                "source_repo": source_repo,
                "quant": self.plan.descriptor["quant"],
                "loop": self.plan.files.iter().any(|file| file.group == "adapter"),
                "fingerprint": self.prepare_request.as_ref().and_then(|request| request.get("expected_fingerprint")),
            },
            "running": !matches!(self.phase.as_str(), "installed" | "paused" | "failed" | "cancelled" | "awaiting-confirmation") &&
                is_claimed(&format!("atomic-splash-job:{}", self.id)),
        })
    }
}

pub(super) fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && path.split('/').all(|segment| {
            !segment.is_empty()
                && !segment.starts_with('.')
                && !segment.ends_with(['.', ' '])
                && !segment.eq_ignore_ascii_case("model.yml")
                && !segment.chars().any(|ch| {
                    ch.is_control() || matches!(ch, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                })
        })
}

pub(super) fn hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(super) fn pinned_url(repo: &str, revision: &str, name: &str) -> Result<String, String> {
    if repo.split('/').count() != 2
        || !repo.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && part
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || b"_.-".contains(&ch))
        })
        || !hex(revision, 40)
        || !safe_path(name)
    {
        return Err("Splash requires a pinned Hugging Face repository and file.".into());
    }
    let mut url =
        reqwest::Url::parse("https://huggingface.co/").expect("valid Hugging Face origin");
    url.path_segments_mut()
        .expect("hierarchical Hugging Face origin")
        .clear()
        .extend(repo.split('/'))
        .extend(["resolve", revision])
        .extend(name.split('/'));
    Ok(url.into())
}

fn validate_plan(plan: &SplashPlan) -> Result<(), String> {
    if !plan.descriptor.is_object()
        || plan.descriptor.get("files").is_some()
        || plan.descriptor.get("reservation_id").is_some()
        || plan.name.trim().is_empty()
        || plan.name.len() > 512
        || plan.files.is_empty()
        || plan.files.len() > 4096
    {
        return Err("Invalid Splash source plan.".into());
    }
    let mut paths = HashSet::new();
    for file in &plan.files {
        let target = match file.group.as_str() {
            "target" | "vision" => "target",
            "draft" => "draft",
            "adapter" => "adapter",
            _ => return Err("Unknown Splash file group.".into()),
        };
        if !safe_path(&file.relative_path)
            || !paths.insert((target, file.relative_path.to_lowercase()))
            || !hex(&file.sha256, 64)
            || file.size == 0
            || file.source.is_some() == file.local_path.is_some()
            || (file.sha256_source.is_some() && file.source.is_none())
        {
            return Err("Invalid, duplicate or unverified Splash file.".into());
        }
        let valid_proof = match (&file.sha256_source, file.source_oid.as_deref()) {
            (None | Some(Sha256Source::HuggingFaceLfs), None) => true,
            (Some(Sha256Source::HuggingFaceLfs | Sha256Source::HuggingFaceEtag), Some(oid)) => {
                oid == file.sha256
            }
            (Some(Sha256Source::HuggingFaceGitBlob), Some(oid)) => hex(oid, 40),
            _ => false,
        };
        if !valid_proof {
            return Err("Invalid Splash source object identity.".into());
        }
        if let Some(source) = &file.source {
            pinned_url(&source.repo, &source.revision, &source.path)?;
        }
        if file
            .local_path
            .as_ref()
            .is_some_and(|path| !path.is_absolute())
        {
            return Err("Splash local files need absolute paths.".into());
        }
    }
    if plan.rebind_from.as_deref().is_some_and(|fingerprint| {
        !hex(fingerprint, 64)
            || plan.replace_version.is_some()
            || plan.descriptor["owner"]["provider"] != "external"
            || plan.files.iter().any(|file| file.local_path.is_none())
    }) {
        return Err("Splash recovery needs the exact external binding and local files.".into());
    }
    if plan
        .replace_version
        .as_deref()
        .is_some_and(|version| !hex(version, 64) || !needs_owner(plan))
    {
        return Err("Splash replacement needs a registered version and new target files.".into());
    }
    Ok(())
}

fn descriptor(plan: &SplashPlan, reservation: Option<&str>, resolved: &[Option<PathBuf>]) -> Value {
    let mut result = plan.descriptor.clone();
    if let Some(id) = reservation {
        result["reservation_id"] = json!(id);
    }
    result["files"] = Value::Array(
        plan.files
            .iter()
            .zip(resolved)
            .map(|(file, path)| {
                let mut value = json!({
                    "group": file.group, "role": file.role, "relative_path": file.relative_path,
                    "size": file.size, "sha256": file.sha256,
                });
                if let Some(path) = path {
                    value["local_path"] = json!(path);
                }
                value
            })
            .collect(),
    );
    result
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key]
        .as_str()
        .ok_or_else(|| format!("Missing Splash {key}."))
}

async fn relay(
    client: &AtomicCoreClient,
    method: &str,
    path: &str,
    data: Option<Value>,
) -> Result<Value, String> {
    client
        .call(method, path, data)
        .await
        .map_err(|error| format!("{}: {}", error.code, error.message))
}

async fn post(client: &AtomicCoreClient, path: &str, data: Value) -> Result<Value, String> {
    relay(client, "POST", path, Some(data)).await
}

fn data_dir(client: &AtomicCoreClient) -> Result<PathBuf, String> {
    client
        .supervisor()
        .data_folder()
        .canonicalize()
        .map_err(|error| error.to_string())
}

fn job_path(data: &Path, id: &str) -> Result<PathBuf, String> {
    if uuid::Uuid::parse_str(id)
        .ok()
        .map(|uuid| uuid.to_string())
        .as_deref()
        != Some(id)
    {
        return Err("Invalid Splash job identity.".into());
    }
    let path = data.join("splash/transfers").join(id).join("job.json");
    owned(&path)?;
    Ok(path)
}

async fn save<R: Runtime>(app: &AppHandle<R>, path: &Path, job: &Job) -> Result<(), String> {
    write_document(
        path,
        &serde_json::to_value(job).map_err(|error| error.to_string())?,
    )
    .await?;
    let _ = app.emit("atomic-splash-job-changed", job.summary());
    Ok(())
}

fn owner_dir(data: &Path, owner: &Value) -> Result<PathBuf, String> {
    let model_id = text(owner, "model_id")?;
    let models = match text(owner, "provider")? {
        "llamacpp" | "llamacpp-upstream" | "atomic-prism" => "llamacpp/models",
        "mlx" => "mlx/models",
        "strata" => "strata/models",
        "splash" => "splash/models",
        _ => return Err("Splash cannot reserve a folder for this owner.".into()),
    };
    if !safe_path(model_id) {
        return Err("Invalid Splash model ID.".into());
    }
    Ok(data.join(models).join(model_id))
}

fn reserved_dir(data: &Path, plan: &SplashPlan, reservation: &Value) -> Result<PathBuf, String> {
    let id = text(reservation, "operation_id")?;
    uuid::Uuid::parse_str(id).map_err(|_| "Invalid Splash reservation ID.")?;
    let generation =
        owner_dir(data, &plan.descriptor["owner"])?.join(format!(".atomic-splash-{id}"));
    if generation != Path::new(text(reservation, "generation_path")?) {
        return Err("The Splash reservation is outside its expected owner directory.".into());
    }
    owned(&generation)?;
    Ok(generation)
}

fn rolled_back_generation(
    data: &Path,
    plan: &SplashPlan,
    reservation: &Value,
) -> Result<PathBuf, String> {
    if reservation["phase"] != "finished" || reservation["decision"] != "rollback" {
        return Err("Splash cleanup requires a finished rollback.".into());
    }
    reserved_dir(data, plan, reservation)
}

async fn remove_generation_downloads(generation: &Path, plan: &SplashPlan) -> Result<(), String> {
    for file in &plan.files {
        if file.source.is_none() || !matches!(file.group.as_str(), "target" | "vision") {
            continue;
        }
        if !safe_path(&file.relative_path) {
            return Err("Invalid Splash cleanup path.".into());
        }
        let weight = generation.join(&file.relative_path);
        for path in ["tmp", "url", "parts", "parts.new"]
            .map(|ext| sidecar_path(&weight, ext))
            .into_iter()
            .chain(std::iter::once(weight))
        {
            owned(&path)?;
            match fs::symlink_metadata(&path).await {
                Ok(meta) if meta.is_file() => {
                    fs::remove_file(path)
                        .await
                        .map_err(|error| error.to_string())?;
                }
                Ok(_) => return Err("Splash cleanup expected a regular file.".into()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
        }
    }
    Ok(())
}

async fn cleanup_generation(
    client: &AtomicCoreClient,
    data: &Path,
    plan: &SplashPlan,
    reservation: &Value,
) -> Result<(), String> {
    let generation = rolled_back_generation(data, plan, reservation)?;
    if !fs::try_exists(&generation)
        .await
        .map_err(|error| error.to_string())?
    {
        return Ok(());
    }
    let lease = SplashWrite::begin(client, std::slice::from_ref(&generation))
        .await?
        .ok_or("Missing Splash cleanup lease.")?;
    let result = remove_generation_downloads(&generation, plan).await;
    SplashWrite::complete(Some(lease), result).await
}

async fn publish_marker(
    marker: &Path,
    staged: &Path,
    bytes: &[u8],
    replace_version: Option<&str>,
) -> Result<(), String> {
    owned(marker)?;
    owned(staged)?;
    let parent = marker.parent().ok_or("Missing Splash marker directory.")?;
    match fs::read(marker).await {
        Ok(existing) if existing == bytes => {
            return fs::File::open(parent)
                .await
                .map_err(|error| error.to_string())?
                .sync_all()
                .await
                .map_err(|error| error.to_string());
        }
        Ok(existing)
            if replace_version
                .is_some_and(|version| format!("{:x}", Sha256::digest(&existing)) == version) => {}
        Ok(_) => return Err("The model registry changed while publishing Splash.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && replace_version.is_none() => {
        }
        Err(error) => return Err(error.to_string()),
    }
    let scratch = staged.with_file_name(format!(
        ".atomic-splash-marker-{}.new",
        uuid::Uuid::new_v4()
    ));
    let result = async {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&scratch)
            .await?;
        file.write_all(bytes).await?;
        file.sync_all().await?;
        drop(file);
        if replace_version.is_some() {
            fs::rename(&scratch, marker).await?;
        } else {
            // Linking publishes the complete record and refuses an occupied name.
            fs::hard_link(&scratch, marker).await?;
        }
        fs::File::open(parent).await?.sync_all().await
    }
    .await;
    let _ = fs::remove_file(scratch).await;
    result.map_err(|error| error.to_string())
}

fn local_inputs(plan: &SplashPlan) -> Vec<Option<PathBuf>> {
    plan.files
        .iter()
        .map(|file| file.local_path.clone())
        .collect()
}

fn needs_owner(plan: &SplashPlan) -> bool {
    plan.files
        .iter()
        .any(|file| matches!(file.group.as_str(), "target" | "vision") && file.source.is_some())
}

fn draft_key(check: &Value) -> Result<&str, String> {
    let key = text(check, "draft_key")?;
    if !hex(key, 64) {
        return Err("Core returned an invalid Splash draft key.".into());
    }
    Ok(key)
}

#[derive(Default)]
struct JobBytes {
    private: (u64, u64),
    draft: (u64, u64),
    draft_key: Option<String>,
}

impl JobBytes {
    fn progress(&self) -> Value {
        let mut progress = json!({
            "transferred": self.private.0.saturating_add(self.draft.0),
            "total": self.private.1.saturating_add(self.draft.1),
        });
        if let Some(key) = &self.draft_key {
            progress["sharedDraft"] = json!({
                "key": key, "current": self.draft.0, "total": self.draft.1,
            });
        }
        progress
    }
}

fn report_download<R: Runtime>(
    app: &AppHandle<R>,
    event: &str,
    bytes: &Mutex<JobBytes>,
    draft: bool,
    progress: &Value,
) {
    if progress.get("stage").is_some() {
        let _ = app.emit(event, progress);
        return;
    }
    let mut received = bytes.lock().unwrap();
    let group = if draft {
        &mut received.draft
    } else {
        &mut received.private
    };
    group.0 = group
        .0
        .max(progress["transferred"].as_u64().unwrap_or_default());
    group.1 = group.1.max(progress["total"].as_u64().unwrap_or_default());
    let _ = app.emit(event, received.progress());
}

async fn download_group<R: Runtime>(
    app: AppHandle<R>,
    task: &str,
    items: &[DownloadItem],
    stop: CancellationToken,
    report: impl Fn(Value) + Send + Sync + 'static,
) -> Result<(), String> {
    if items.is_empty() {
        return Ok(());
    }
    let listener = app.listen_any(format!("download-{task}"), move |event| {
        if let Ok(progress) = serde_json::from_str(event.payload()) {
            report(progress);
        }
    });
    let outcome =
        _download_files_internal(app.clone(), items, &HashMap::new(), task, true, stop).await;
    app.unlisten(listener);
    outcome
}

async fn keep_pinned_legacy_draft_resume(items: &mut [DownloadItem]) {
    for item in items {
        let identity = sidecar_path(Path::new(&item.save_path), "url");
        if fs::read_to_string(identity)
            .await
            .is_ok_and(|saved| saved == item.url)
        {
            // Earlier Splash jobs persisted the pinned URL in both resume sidecars.
            item.resume_key = None;
        }
    }
}

#[cfg(target_os = "macos")]
async fn hold_draft_directory(
    directory: &Path,
    stop: &CancellationToken,
) -> Result<std::fs::File, String> {
    draft_cache::lock(&draft_cache::draft_lock(directory), stop).await
}

async fn acquire_files<R: Runtime>(
    app: &AppHandle<R>,
    path: &Path,
    data: &Path,
    job: &Job,
    generation: Option<&Path>,
    token: Option<&str>,
    proxy: Option<ProxyConfig>,
    run: &Run,
) -> Result<Vec<Option<PathBuf>>, String> {
    let task = format!("splash-{}", job.id);
    let draft_directory = job
        .draft_key
        .as_ref()
        .map(|key| data.join("splash/auxiliary").join(key));
    let mut resolved = local_inputs(&job.plan);
    let mut items = Vec::new();
    let mut draft_items = Vec::new();
    let public = job
        .plan
        .files
        .iter()
        .filter_map(|file| file.source.as_ref())
        .all(|source| {
            source.public == Some(true)
                && !crate::core::downloads::modelscope::excluded(&source.repo)
        });
    for (index, file) in job.plan.files.iter().enumerate() {
        let Some(source) = &file.source else { continue };
        let save_path = match file.group.as_str() {
            "target" | "vision" => generation
                .ok_or("A downloaded Splash model needs a reserved owner.")?
                .to_owned(),
            "draft" => draft_directory
                .clone()
                .ok_or("Missing Splash draft identity.")?,
            "adapter" => path
                .parent()
                .ok_or("Missing Splash job directory.")?
                .join("adapter"),
            _ => return Err("Unknown Splash file group.".into()),
        }
        .join(&file.relative_path);
        owned(&save_path)?;
        let mut item = DownloadItem {
            url: pinned_url(&source.repo, &source.revision, &source.path)?,
            save_path: save_path
                .to_str()
                .ok_or("Splash needs a UTF-8 data directory.")?
                .to_owned(),
            proxy: proxy.clone(),
            sha256: Some(file.sha256.clone()),
            size: Some(file.size),
            model_id: Some(task.clone()),
            resume_key: None,
            modelscope: public.then(|| "auto".into()),
            hf_authorization: token
                .filter(|value| !value.is_empty())
                .map(|value| HuggingFaceAuthorization(format!("Bearer {value}"))),
        };
        if file.sha256_source.is_some() {
            item.resume_key = Some(format!("{}:{}:{}", item.url, file.size, file.sha256));
        }
        if file.group == "draft" {
            item.resume_key = job
                .draft_key
                .as_ref()
                .map(|key| format!("{key}:{}", file.sha256));
            item.model_id = None;
            draft_items.push(item);
        } else {
            items.push(item);
        }
        resolved[index] = Some(save_path);
    }
    let bytes = Arc::new(Mutex::new(JobBytes {
        draft_key: job.draft_key.clone(),
        ..JobBytes::default()
    }));
    let event = format!("download-{task}");
    let stop = run.token.child_token();
    let draft = if draft_items.is_empty() {
        None
    } else {
        let worker_app = app.clone();
        let report_app = app.clone();
        let report_event = event.clone();
        let report_bytes = bytes.clone();
        let report: ProgressSink = Arc::new(move |progress| {
            report_download(&report_app, &report_event, &report_bytes, true, progress);
        });
        let directory = draft_directory.ok_or("Missing Splash draft directory.")?;
        #[cfg(target_os = "macos")]
        let write_directory = directory.clone();
        Some(
            draft_pool()
                .subscribe(
                    directory,
                    job.id.clone(),
                    &stop,
                    report,
                    move |writer| async move {
                        let task = format!("splash-draft-{}", uuid::Uuid::new_v4());
                        let stop = writer.stop.clone();
                        #[cfg(target_os = "macos")]
                        let _lock = hold_draft_directory(&write_directory, &stop).await?;
                        #[cfg(target_os = "macos")]
                        draft_cache::save_receipt(&write_directory, &draft_items, false).await?;
                        keep_pinned_legacy_draft_resume(&mut draft_items).await;
                        let result = download_group(
                            worker_app.clone(),
                            &task,
                            &draft_items,
                            stop.clone(),
                            move |progress| {
                                writer.report(progress);
                            },
                        )
                        .await;
                        #[cfg(target_os = "macos")]
                        if stop.is_cancelled() {
                            drop(_lock);
                            let _ = worker_app.emit("atomic-splash-draft-idle", ());
                            return result;
                        }
                        result?;
                        #[cfg(target_os = "macos")]
                        draft_cache::save_receipt(&write_directory, &draft_items, true).await?;
                        Ok(())
                    },
                )
                .await?,
        )
    };
    let report_app = app.clone();
    let report_event = event.clone();
    let private_task = format!("{task}-private");
    let shared_wait = draft.as_ref().is_some_and(|draft| !draft.reports_bytes());
    let private = async {
        let result = download_group(
            app.clone(),
            &private_task,
            &items,
            stop.clone(),
            move |progress| {
                report_download(&report_app, &report_event, &bytes, false, &progress);
            },
        )
        .await;
        if result.is_err() {
            stop.cancel();
        } else if shared_wait {
            let _ = app.emit(
                &event,
                json!({
                    "stage": { "kind": "splash-shared-draft", "attempt": 0, "maxAttempts": 0 },
                }),
            );
        }
        result
    };
    let shared = async {
        match draft {
            Some(draft) => draft.wait(&stop).await,
            None => Ok(()),
        }
    };
    let (private, shared) = tokio::join!(private, shared);
    private?;
    shared?;
    Ok(resolved)
}

fn marker_for(
    plan: &SplashPlan,
    resolved: &[Option<PathBuf>],
    mut record: Value,
) -> Result<String, String> {
    let get = |group: &str, role: &str| {
        plan.files.iter().zip(resolved).find_map(|(file, path)| {
            (file.group == group && file.role == role)
                .then_some(path.as_ref())
                .flatten()
        })
    };
    let weight = get("target", "weight").ok_or("No primary Splash weight in this plan.")?;
    record["name"] = json!(plan.name);
    record["model_path"] = json!(weight);
    if plan.descriptor["owner"]["provider"] == "atomic-prism" {
        record["atomic_runtime"] = json!({ "provider": "atomic-prism" });
    }
    if let Some(projector) = get("vision", "projector") {
        record["mmproj_path"] = json!(projector);
    } else if let Some(record) = record.as_object_mut() {
        record.remove("mmproj_path");
    }
    let size = plan
        .files
        .iter()
        .filter(|file| matches!(file.group.as_str(), "target" | "vision"))
        .try_fold(0u64, |total, file| total.checked_add(file.size))
        .ok_or("Splash model size overflow.")?;
    record["size_bytes"] = json!(size);
    record["model_size_bytes"] = json!(size);
    Ok(record.to_string())
}

async fn stage_registry_updates(
    data: &Path,
    registries: Vec<ReplacementRegistry>,
    primary: &str,
) -> Result<Vec<RegistryUpdate>, String> {
    let primary: Value = serde_json::from_str(primary).map_err(|error| error.to_string())?;
    let mut updates = Vec::with_capacity(registries.len());
    for registry in registries {
        let marker = owner_dir(data, &registry.owner)?.join("model.yml");
        owned(&marker)?;
        let bytes = fs::read(&marker).await.map_err(|error| error.to_string())?;
        if format!("{:x}", Sha256::digest(&bytes)) != registry.expected_version {
            return Err("A secondary model registry changed while preparing Splash.".into());
        }
        let mut record: Value =
            serde_yaml::from_slice(&bytes).map_err(|error| error.to_string())?;
        let fields = record
            .as_object_mut()
            .ok_or("Invalid secondary Splash registry record.")?;
        for key in [
            "model_path",
            "mmproj_path",
            "size_bytes",
            "model_size_bytes",
        ] {
            if let Some(value) = primary.get(key) {
                fields.insert(key.into(), value.clone());
            } else {
                fields.remove(key);
            }
        }
        updates.push(RegistryUpdate {
            owner: registry.owner,
            expected_version: registry.expected_version,
            model_yml: record.to_string(),
        });
    }
    Ok(updates)
}

async fn publish_registry_updates(data: &Path, updates: &[RegistryUpdate]) -> Result<(), String> {
    for update in updates {
        let owner = owner_dir(data, &update.owner)?;
        publish_marker(
            &owner.join("model.yml"),
            &owner.join(".splash-model.new"),
            update.model_yml.as_bytes(),
            Some(&update.expected_version),
        )
        .await?;
    }
    Ok(())
}

fn ensure_compatible(check: &Value) -> Result<(), String> {
    if check["compatibility"] == "incompatible" {
        return Err(check["reasons"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(" "));
    }
    if check["disk"]["volumes"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|volume| volume["shortfall_bytes"].as_u64().unwrap_or(0) > 0)
    {
        return Err("There is insufficient free space for this Splash installation.".into());
    }
    Ok(())
}

async fn wait_for_preparation(
    client: &AtomicCoreClient,
    id: &str,
    run: &Run,
) -> Result<Value, String> {
    let path = format!("{ROOT}/operations/{id}");
    tokio::time::timeout(Duration::from_secs(30 * 60), async {
        loop {
            let operation = relay(client, "GET", &path, None).await?;
            if !matches!(text(&operation, "phase")?, "verifying" | "preparing") {
                return Ok(operation);
            }
            tokio::select! {
                _ = run.token.cancelled() => return post(client, &format!("{path}/cancel"), json!({})).await,
                _ = tokio::time::sleep(Duration::from_millis(300)) => {}
            }
        }
    })
    .await
    .map_err(|_| "Splash is still preparing files. Resume to check its progress.".to_owned())?
}

async fn prepare_dependents<R: Runtime>(
    app: &AppHandle<R>,
    client: &AtomicCoreClient,
    path: &Path,
    job: &mut Job,
    data: &Path,
    maintenance: &str,
    run: &Run,
) -> Result<(), String> {
    if job.registry_updates.is_none() || job.dependents.is_none() {
        let response = post(
            client,
            &format!("{maintenance}/plan-replacement"),
            json!({ "candidate_operation_id": job.preparation, "include_registries": true }),
        )
        .await?;
        let plan: ReplacementPlan =
            serde_json::from_value(response).map_err(|error| error.to_string())?;
        let primary = job
            .marker
            .as_deref()
            .ok_or("Missing prepared Splash registry record.")?;
        job.registry_updates = Some(stage_registry_updates(data, plan.registries, primary).await?);
        if let Some(persisted) = &job.dependents {
            if !persisted
                .iter()
                .map(|member| &member.descriptor)
                .eq(&plan.descriptors)
            {
                return Err("The previously prepared Splash dependencies changed.".into());
            }
        } else {
            job.dependents = Some(
                plan.descriptors
                    .into_iter()
                    .map(DependentPreparation::new)
                    .collect(),
            );
        }
        save(app, path, job).await?;
    }
    let count = job.dependents.as_ref().map_or(0, Vec::len);
    if count > 0 && job.phase != "preparing" {
        run.advance("preparing")?;
        job.phase = "preparing".into();
        save(app, path, job).await?;
    }
    for index in 0..count {
        run.advance("preparing")?;
        let dependent = &mut job.dependents.as_mut().unwrap()[index];
        if let Some(id) = &dependent.operation_id {
            let current = relay(client, "GET", &format!("{ROOT}/operations/{id}"), None).await?;
            if matches!(current["phase"].as_str(), Some("failed" | "cancelled")) {
                *dependent = DependentPreparation::new(dependent.descriptor.clone());
                save(app, path, job).await?;
            }
        }
        let dependent = &mut job.dependents.as_mut().unwrap()[index];
        if dependent.fingerprint.is_none() {
            let check = post(
                client,
                &format!("{ROOT}/check"),
                json!({ "descriptor": dependent.descriptor }),
            )
            .await?;
            ensure_compatible(&check)?;
            dependent.fingerprint = Some(text(&check, "fingerprint")?.to_owned());
            save(app, path, job).await?;
        }
        let dependent = &mut job.dependents.as_mut().unwrap()[index];
        if dependent.operation_id.is_none() {
            let operation = post(
                client,
                &format!("{ROOT}/prepare"),
                json!({
                    "request_id": dependent.request_id,
                    "expected_fingerprint": dependent.fingerprint,
                    "descriptor": dependent.descriptor,
                    "disposition": "candidate",
                }),
            )
            .await?;
            dependent.operation_id = Some(text(&operation, "operation_id")?.to_owned());
            save(app, path, job).await?;
        }
        let id = job.dependents.as_ref().unwrap()[index]
            .operation_id
            .as_deref()
            .ok_or("Missing dependent Splash preparation.")?;
        let operation = wait_for_preparation(client, id, run).await?;
        if operation["phase"] != "prepared-candidate" {
            return Err(operation["error"]["message"]
                .as_str()
                .unwrap_or("Splash could not prepare an affected variant.")
                .into());
        }
    }
    Ok(())
}

fn staged_publication(job: &Job) -> Result<Value, String> {
    let mut payload = json!({
        "candidate_operation_id": job.preparation.as_deref().ok_or("Missing Splash preparation.")?,
        "model_yml": job.marker.as_deref().ok_or("Missing prepared Splash registry record.")?,
    });
    if let Some(dependents) = job
        .dependents
        .as_ref()
        .filter(|entries| !entries.is_empty())
    {
        let ids = dependents
            .iter()
            .map(|member| {
                member
                    .operation_id
                    .as_deref()
                    .ok_or("Missing dependent Splash preparation.")
            })
            .collect::<Result<Vec<_>, _>>()?;
        payload["additional_candidate_operation_ids"] = json!(ids);
    }
    if let Some(updates) = job
        .registry_updates
        .as_ref()
        .filter(|updates| !updates.is_empty())
    {
        payload["secondary_registry_updates"] = json!(updates);
    }
    Ok(payload)
}

async fn finish_publication<R: Runtime>(
    app: &AppHandle<R>,
    client: &AtomicCoreClient,
    path: &Path,
    job: &mut Job,
    generation: &Path,
    data: &Path,
    confirmation: Option<&ReplacementConfirmation>,
    run: &Run,
) -> Result<bool, String> {
    let reservation = job
        .reservation
        .as_deref()
        .ok_or("Missing Splash reservation.")?;
    let maintenance = format!("{ROOT}/maintenance/{reservation}");
    let mut status = relay(client, "GET", &maintenance, None).await?;
    if status["phase"] == "finished" && status["decision"] == "commit" {
        return Ok(true);
    }
    if status["phase"] == "reserved" && job.plan.replace_version.is_some() {
        prepare_dependents(app, client, path, job, data, &maintenance, run).await?;
    }
    if matches!(
        status["phase"].as_str(),
        Some("reserved" | "awaiting-confirmation")
    ) {
        let stage = post(
            client,
            &format!("{maintenance}/stage"),
            staged_publication(job)?,
        )
        .await?;
        if job.plan.replace_version.is_some()
            && !confirmation.is_some_and(|approved| {
                stage["revision"].as_u64() == Some(approved.revision)
                    && stage["dependencies"].as_array() == Some(&approved.dependencies)
            })
        {
            run.advance("awaiting-confirmation")?;
            job.phase = "awaiting-confirmation".into();
            job.preview = Some(stage);
            return Ok(false);
        }
        run.advance("publishing")?;
        job.phase = "publishing".into();
        job.preview = None;
        if job.permit.is_none() {
            job.permit = Some(uuid::Uuid::new_v4().to_string());
        }
        save(app, path, job).await?;
        let response = post(
            client,
            &format!("{maintenance}/confirm"),
            json!({
                "revision": stage["revision"], "dependencies": stage["dependencies"],
                "executor_pid": std::process::id(), "permit": job.permit,
            }),
        )
        .await;
        if response.is_err() && job.plan.replace_version.is_some() {
            if let Ok(current) = relay(client, "GET", &maintenance, None).await {
                if current["phase"] == "awaiting-confirmation" {
                    job.preview = Some(current);
                    job.permit = None;
                }
            }
        }
        let confirmed = response?;
        if confirmed["phase"] != "authorized" {
            if job.plan.replace_version.is_some() && confirmed["phase"] == "awaiting-confirmation" {
                job.phase = "awaiting-confirmation".into();
                job.preview = Some(confirmed);
                job.permit = None;
                return Ok(false);
            }
            return Err(
                "The Splash reservation changed during confirmation. Resume to retry.".into(),
            );
        }
        status = confirmed;
    }
    if status["phase"] == "authorized" {
        run.advance("publishing")?;
        status = post(
            client,
            &format!("{maintenance}/decide"),
            json!({
                "permit": job.permit, "ready": true,
            }),
        )
        .await?;
    }
    let decision = text(&status, "decision")?;
    if decision == "commit" {
        let marker = job
            .marker
            .as_deref()
            .ok_or("Missing prepared Splash registry record.")?;
        let owner = generation
            .parent()
            .ok_or("Missing Splash owner directory.")?;
        publish_marker(
            &owner.join("model.yml"),
            &owner.join(".splash-model.new"),
            marker.as_bytes(),
            job.plan.replace_version.as_deref(),
        )
        .await?;
        publish_registry_updates(data, job.registry_updates.as_deref().unwrap_or_default()).await?;
    }
    if status["phase"] != "finished" {
        post(
            client,
            &format!("{maintenance}/finish"),
            json!({
                "permit": job.permit, "executor_pid": std::process::id(),
            }),
        )
        .await?;
    }
    if decision != "commit" {
        return Err("Core rolled back the Splash generation before it was published.".into());
    }
    Ok(true)
}

async fn submit_preparation<R: Runtime>(
    app: &AppHandle<R>,
    client: &AtomicCoreClient,
    path: &Path,
    job: &mut Job,
    run: &Run,
) -> Result<(), String> {
    let request = job
        .prepare_request
        .clone()
        .ok_or("Missing saved Splash preparation request.")?;
    run.advance("preparing")?;
    job.phase = "preparing".into();
    save(app, path, job).await?;
    let prepared = post(client, &format!("{ROOT}/prepare"), request).await?;
    job.preparation = Some(text(&prepared, "operation_id")?.to_owned());
    save(app, path, job).await
}

async fn install<R: Runtime>(
    app: &AppHandle<R>,
    client: &AtomicCoreClient,
    path: &Path,
    data: &Path,
    job: &mut Job,
    token: Option<&str>,
    proxy: Option<ProxyConfig>,
    run: &Run,
    confirmation: Option<&ReplacementConfirmation>,
) -> Result<bool, String> {
    let looks = local_inputs(&job.plan);
    let mut generation = None;
    if let Some(id) = &job.reservation {
        let maintenance = format!("{ROOT}/maintenance/{id}");
        let mut reservation = relay(client, "GET", &maintenance, None).await?;
        if reservation["decision"] == "rollback" {
            if reservation["phase"] != "finished" {
                reservation = post(
                    client,
                    &format!("{maintenance}/finish"),
                    json!({
                        "permit": job.permit, "executor_pid": std::process::id(),
                    }),
                )
                .await?;
            }
            if let Err(error) = cleanup_generation(client, data, &job.plan, &reservation).await {
                log::warn!("Could not clean a rolled back Splash download: {error}");
            }
            job.reservation_attempt = job
                .reservation_attempt
                .checked_add(1)
                .ok_or("Too many Splash reservation attempts.")?;
            job.attempt = job
                .attempt
                .checked_add(1)
                .ok_or("Too many Splash preparation attempts.")?;
            job.reservation = None;
            job.preparation = None;
            job.prepare_request = None;
            job.retain_downloads = false;
            job.dependents = None;
            job.registry_updates = None;
            job.permit = None;
            job.marker = None;
            job.preview = None;
            save(app, path, job).await?;
        } else {
            generation = Some(reserved_dir(data, &job.plan, &reservation)?);
        }
    }
    if generation.is_none() && needs_owner(&job.plan) {
        if looks.iter().zip(&job.plan.files).any(|(path, file)| {
            path.is_some() && matches!(file.group.as_str(), "target" | "vision")
        }) {
            return Err(
                "A first Splash generation cannot mix owned and external target paths.".into(),
            );
        }
        let mut request = json!({
            "request_id": format!("{}-reserve-{}", job.id, job.reservation_attempt),
            "action": "install", "owner": job.plan.descriptor["owner"],
        });
        if let Some(version) = &job.plan.replace_version {
            request["action"] = json!("replace");
            request["expected_version"] = json!(version);
        }
        let reservation = post(client, &format!("{ROOT}/maintenance"), request).await?;
        generation = Some(reserved_dir(data, &job.plan, &reservation)?);
        job.reservation = Some(text(&reservation, "operation_id")?.to_owned());
        save(app, path, job).await?;
        if job.plan.replace_version.is_some()
            && reservation["dependencies"]
                .as_array()
                .is_some_and(|bindings| {
                    !bindings.is_empty()
                        && !bindings.iter().any(|binding| {
                            ["owner", "model_id", "variant_id"]
                                .iter()
                                .all(|field| binding[field] == job.plan.descriptor[field])
                        })
                })
        {
            release_reservation(client, data, job).await?;
            return Err(
                "The selected Splash variant is not the registered source for this replacement."
                    .into(),
            );
        }
    }

    if job.preparation.is_none() && job.prepare_request.is_some() {
        submit_preparation(app, client, path, job, run).await?;
    }
    if let Some(id) = job.preparation.clone() {
        let state = relay(client, "GET", &format!("{ROOT}/operations/{id}"), None).await?;
        if matches!(state["phase"].as_str(), Some("failed" | "cancelled")) && job.permit.is_none() {
            job.restart_preparation()?;
            save(app, path, job).await?;
        }
    }
    if job.needs_acquisition() {
        let preliminary = post(
            client,
            &format!("{ROOT}/check"),
            json!({ "descriptor": descriptor(&job.plan, job.reservation.as_deref(), &looks) }),
        )
        .await?;
        ensure_compatible(&preliminary)?;
        if job
            .plan
            .files
            .iter()
            .any(|file| file.group == "draft" && file.source.is_some())
        {
            let key = draft_key(&preliminary)?;
            if job.draft_key.as_deref().is_some_and(|saved| saved != key) {
                return Err("The pinned Splash draft identity changed.".into());
            }
            job.draft_key = Some(key.to_owned());
        }
        if job.plan.files.iter().any(|file| file.source.is_some()) {
            run.advance("transferring")?;
            job.phase = "transferring".into();
            save(app, path, job).await?;
        }
        let resolved = acquire_files(
            app,
            path,
            data,
            job,
            generation.as_deref(),
            token,
            proxy,
            run,
        )
        .await?;
        let descriptor = descriptor(&job.plan, job.reservation.as_deref(), &resolved);
        let ready = post(
            client,
            &format!("{ROOT}/check"),
            json!({ "descriptor": descriptor }),
        )
        .await?;
        ensure_compatible(&ready)?;
        let fingerprint = text(&ready, "fingerprint")?;
        if let Some(generation) = &generation {
            let mut record = json!({});
            if let Some(version) = &job.plan.replace_version {
                let marker = generation
                    .parent()
                    .ok_or("Missing Splash owner directory.")?
                    .join("model.yml");
                owned(&marker)?;
                let previous = fs::read(&marker).await.map_err(|error| error.to_string())?;
                if format!("{:x}", Sha256::digest(&previous)) != *version {
                    return Err("The model registry changed while preparing Splash.".into());
                }
                record = serde_yaml::from_slice(&previous).map_err(|error| error.to_string())?;
                if !record.is_object() {
                    return Err("Invalid legacy Splash model record.".into());
                }
            }
            job.marker = Some(marker_for(&job.plan, &resolved, record)?);
        }
        job.record_preparation(descriptor, fingerprint, generation.is_some());
    }
    if job.preparation.is_none() {
        submit_preparation(app, client, path, job, run).await?;
    }
    let prepared = wait_for_preparation(
        client,
        job.preparation
            .as_deref()
            .ok_or("Missing Splash operation.")?,
        run,
    )
    .await?;
    match (text(&prepared, "phase")?, generation.as_deref()) {
        ("prepared-candidate" | "installed", Some(generation)) => {
            finish_publication(app, client, path, job, generation, data, confirmation, run).await
        }
        ("installed", None) => Ok(true),
        ("cancelled", _) => Err("CANCELLED: Splash preparation was cancelled.".into()),
        _ => Err(prepared["error"]["message"]
            .as_str()
            .unwrap_or("Splash could not prepare these sources.")
            .into()),
    }
}

async fn release_reservation(
    client: &AtomicCoreClient,
    data: &Path,
    job: &Job,
) -> Result<(), String> {
    if let Some(reservation) = &job.reservation {
        let rolled_back = post(
            client,
            &format!("{ROOT}/maintenance/{reservation}/cancel"),
            json!({}),
        )
        .await?;
        if let Err(error) = cleanup_generation(client, data, &job.plan, &rolled_back).await {
            log::warn!("Could not clean a cancelled Splash download: {error}");
        }
    }
    Ok(())
}

async fn cancel_installation(
    client: &AtomicCoreClient,
    data: &Path,
    job: &Job,
    retain_downloads: bool,
) -> Result<bool, String> {
    let mut ids = job.preparation.iter().cloned().collect::<Vec<_>>();
    let mut requests = Vec::new();
    if job.preparation.is_none() {
        if let Some(request) = &job.prepare_request {
            requests.push(text(request, "request_id")?.to_owned());
        } else if job.marker.is_some() {
            requests.push(format!("{}-prepare-{}", job.id, job.attempt));
        }
    }
    for dependent in job.dependents.iter().flatten() {
        if let Some(id) = &dependent.operation_id {
            ids.push(id.clone());
        } else if dependent.fingerprint.is_some() {
            requests.push(dependent.request_id.clone());
        }
    }
    if !requests.is_empty() {
        let snapshot = relay(client, "GET", "/snapshot", None).await?;
        for operation in snapshot["splash_operations"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if requests
                .iter()
                .any(|id| operation["request_id"] == id.as_str())
            {
                ids.push(text(operation, "operation_id")?.to_owned());
            }
        }
    }
    for id in ids {
        let operation = post(client, &format!("{ROOT}/operations/{id}/cancel"), json!({})).await?;
        if operation["phase"] == "installed" {
            return Ok(false);
        }
    }
    if !retain_downloads {
        release_reservation(client, data, job).await?;
    }
    Ok(true)
}

#[tauri::command]
pub fn atomic_splash_pause(job_id: String) -> Result<(), String> {
    let run = runs()
        .lock()
        .unwrap()
        .get(&job_id)
        .cloned()
        .ok_or("This Splash transfer is no longer active.")?;
    run.stop(Stop::Pause)
}

#[tauri::command]
pub async fn atomic_splash_cancel<R: Runtime>(
    app: AppHandle<R>,
    client: State<'_, AtomicCoreClient>,
    job_id: String,
) -> Result<(), String> {
    let run = runs().lock().unwrap().get(&job_id).cloned();
    if let Some(run) = run {
        return run.stop(Stop::Cancel);
    }
    let data = data_dir(&client)?;
    let path = job_path(&data, &job_id)?;
    let _claim = claim(&format!("atomic-splash-job:{job_id}"))
        .ok_or("This Splash job is already running.")?;
    let mut job: Job = serde_json::from_value(
        read_document(&path)
            .await?
            .ok_or("Splash job is missing.")?,
    )
    .map_err(|error| error.to_string())?;
    if job.permit.is_some() || matches!(job.phase.as_str(), "installed" | "publishing") {
        return Err("This Splash install is already published or is being committed.".into());
    }
    let retain_downloads = job.can_retain_downloads();
    let cancelled = cancel_installation(&client, &data, &job, retain_downloads).await?;
    job.phase = if cancelled { "cancelled" } else { "installed" }.into();
    job.retain_downloads = cancelled && retain_downloads;
    job.preview = None;
    job.error = None;
    save(&app, &path, &job).await?;
    if cancelled {
        Ok(())
    } else {
        Err("This Splash install is already published.".into())
    }
}

#[tauri::command]
pub async fn atomic_splash_acquire<R: Runtime>(
    app: AppHandle<R>,
    client: State<'_, AtomicCoreClient>,
    job_id: String,
    plan: Option<SplashPlan>,
    token: Option<String>,
    proxy: Option<ProxyConfig>,
    confirmation: Option<ReplacementConfirmation>,
) -> Result<Value, String> {
    let data = data_dir(&client)?;
    let path = job_path(&data, &job_id)?;
    let _job = claim(&format!("atomic-splash-job:{job_id}"))
        .ok_or("This Splash job is already running.")?;
    #[cfg(target_os = "macos")]
    let references =
        draft_cache::lock(&draft_cache::job_lock(&data), &CancellationToken::new()).await?;
    let mut job = match read_document(&path).await? {
        Some(value) => {
            let job: Job = serde_json::from_value(value).map_err(|error| error.to_string())?;
            if job.id != job_id || plan.as_ref().is_some_and(|plan| plan != &job.plan) {
                return Err("The Splash job ID already has a different pinned plan.".into());
            }
            job
        }
        None => Job {
            id: job_id,
            plan: plan.ok_or("Missing Splash installation plan.")?,
            phase: "queued".into(),
            attempt: 0,
            reservation_attempt: 0,
            draft_key: None,
            reservation: None,
            preparation: None,
            prepare_request: None,
            retain_downloads: false,
            dependents: None,
            registry_updates: None,
            permit: None,
            marker: None,
            preview: None,
            error: None,
        },
    };
    validate_plan(&job.plan)?;
    if job.phase == "installed" {
        return Ok(job.summary());
    }
    if job.phase == "cancelled" {
        if !job.retain_downloads
            && job.preparation.is_none()
            && job.prepare_request.is_some()
            && job.reservation.is_none()
        {
            job.attempt = job
                .attempt
                .checked_add(1)
                .ok_or("Too many Splash preparation attempts.")?;
            job.prepare_request = None;
        }
        job.phase = "queued".into();
    }
    let phase = if job.permit.is_some() || job.phase == "publishing" {
        "publishing"
    } else {
        "queued"
    };
    let run = Arc::new(Run {
        state: Mutex::new(Control { phase, stop: None }),
        token: CancellationToken::new(),
    });
    runs().lock().unwrap().insert(job.id.clone(), run.clone());
    let _registration = RunRegistration(job.id.clone());
    job.error = None;
    save(&app, &path, &job).await?;
    #[cfg(target_os = "macos")]
    drop(references);
    let result = install(
        &app,
        &client,
        &path,
        &data,
        &mut job,
        token.as_deref(),
        proxy,
        &run,
        confirmation.as_ref(),
    )
    .await;
    match &result {
        Ok(true) => {
            job.phase = "installed".into();
            job.retain_downloads = false;
            job.preview = None;
        }
        Ok(false) => {}
        Err(_) if run.stopped() == Some(Stop::Pause) => job.phase = "paused".into(),
        Err(_) if run.stopped() == Some(Stop::Cancel) => {
            let retain_downloads = job.can_retain_downloads();
            match cancel_installation(&client, &data, &job, retain_downloads).await {
                Ok(cancelled) => {
                    job.phase = if cancelled { "cancelled" } else { "installed" }.into();
                    job.retain_downloads = cancelled && retain_downloads;
                    job.preview = None;
                }
                Err(error) => {
                    job.phase = "failed".into();
                    job.error = Some(error);
                }
            }
        }
        Err(error) => {
            job.phase = "failed".into();
            job.error = Some(error.clone());
        }
    }
    save(&app, &path, &job).await?;
    if job.phase == "installed" {
        return Ok(job.summary());
    }
    result.map(|_| job.summary())
}

#[tauri::command]
pub async fn atomic_splash_jobs<R: Runtime>(
    app: AppHandle<R>,
    client: State<'_, AtomicCoreClient>,
) -> Result<Vec<Value>, String> {
    let data = data_dir(&client)?;
    match removal::recover(&client, &data).await {
        Ok(true) => {
            let _ = app.emit("atomic-splash-source-removal-recovered", ());
        }
        Ok(false) => {}
        Err(error) => log::warn!("Could not read Splash source removal journals: {error}"),
    }
    Ok(read_jobs(&data).await?.iter().map(Job::summary).collect())
}

#[tauri::command]
pub async fn atomic_splash_job_plan(
    client: State<'_, AtomicCoreClient>,
    job_id: String,
) -> Result<SplashPlan, String> {
    let path = job_path(&data_dir(&client)?, &job_id)?;
    let document = read_document(&path).await?.ok_or("Splash job not found.")?;
    let job: Job = serde_json::from_value(document).map_err(|error| error.to_string())?;
    if job.id != job_id {
        return Err("The Splash job journal has a different identity.".into());
    }
    validate_plan(&job.plan)?;
    Ok(job.plan)
}

async fn read_jobs(data: &Path) -> Result<Vec<Job>, String> {
    let root = data.join("splash/transfers");
    owned(&root)?;
    let mut entries = match fs::read_dir(root).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut rows = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|error| error.to_string())?
    {
        let id = entry.file_name();
        let Some(id) = id.to_str() else { continue };
        if !uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id) {
            continue;
        }
        let path = job_path(data, id)?;
        let Some(value) = read_document(&path).await? else {
            continue;
        };
        let job: Job = serde_json::from_value(value).map_err(|error| error.to_string())?;
        rows.push(job);
    }
    Ok(rows)
}

#[cfg(target_os = "macos")]
fn pinned_draft_key(plan: &SplashPlan) -> Option<String> {
    let mut pins = plan
        .files
        .iter()
        .filter(|file| file.group == "draft")
        .map(|file| json!([file.role, file.relative_path, file.size, file.sha256]).to_string())
        .collect::<Vec<_>>();
    if pins.is_empty() {
        return None;
    }
    pins.sort_by(|left, right| left.encode_utf16().cmp(right.encode_utf16()));
    Some(format!("{:x}", Sha256::digest(json!(pins).to_string())))
}

#[cfg(target_os = "macos")]
fn job_needs_draft(job: &Job, key: &str, directory: &Path) -> bool {
    if job.phase == "installed" || (job.phase == "cancelled" && !job.retain_downloads) {
        return false;
    }
    let job_key = job
        .draft_key
        .clone()
        .or_else(|| pinned_draft_key(&job.plan));
    if job_key.as_deref() == Some(key) {
        return true;
    }
    let same_directory =
        |path: &Path| jan_utils::canonicalize_existing_prefix(path).starts_with(directory);
    job.plan
        .files
        .iter()
        .filter_map(|file| file.local_path.as_deref())
        .any(same_directory)
        || job.dependents.iter().flatten().any(|dependent| {
            dependent.descriptor["files"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|file| {
                    file["local_path"]
                        .as_str()
                        .is_some_and(|path| same_directory(Path::new(path)))
                })
        })
}

#[tauri::command]
pub async fn atomic_splash_cleanup_drafts(
    client: State<'_, AtomicCoreClient>,
) -> Result<usize, String> {
    #[cfg(not(target_os = "macos"))]
    return Ok(0);
    #[cfg(target_os = "macos")]
    {
        let data = data_dir(&client)?;
        let root = data.join("splash/auxiliary");
        owned(&root)?;
        let mut entries = match fs::read_dir(root).await {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(error) => return Err(error.to_string()),
        };
        let _references =
            draft_cache::lock(&draft_cache::job_lock(&data), &CancellationToken::new()).await?;
        let jobs = read_jobs(&data).await?;
        let mut removed = 0;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|error| error.to_string())?
        {
            let key = entry.file_name();
            let Some(key) = key.to_str().filter(|key| hex(key, 64)) else {
                continue;
            };
            let directory = entry.path();
            if !entry
                .file_type()
                .await
                .map_err(|error| error.to_string())?
                .is_dir()
                || jobs.iter().any(|job| job_needs_draft(job, key, &directory))
            {
                continue;
            }
            match collect_draft(&client, key, &directory).await {
                Ok(true) => removed += 1,
                Ok(false) => {}
                Err(error) => log::warn!("Could not collect a shared Splash draft: {error}"),
            }
        }
        Ok(removed)
    }
}

#[cfg(target_os = "macos")]
async fn collect_draft(
    client: &AtomicCoreClient,
    key: &str,
    directory: &Path,
) -> Result<bool, String> {
    let Some(_writer) = draft_cache::try_lock(&draft_cache::draft_lock(directory)).await? else {
        return Ok(false);
    };
    if !draft_cache::removable(directory).await? {
        return Ok(false);
    }
    let legacy = directory.join(".transfer.lock");
    let _legacy_writer = if fs::try_exists(&legacy)
        .await
        .map_err(|error| error.to_string())?
    {
        let Some(lock) = draft_cache::try_lock(&legacy).await? else {
            return Ok(false);
        };
        Some(lock)
    } else {
        None
    };
    let lease = json!({ "id": uuid::Uuid::new_v4(), "pid": std::process::id() });
    let mut request = lease.clone();
    request["draft_key"] = json!(key);
    match client
        .call("POST", "/models/splash/draft-cleanup", Some(request))
        .await
    {
        Ok(_) => {}
        Err(error) if error.code == "BACKEND_IN_USE" => return Ok(false),
        Err(error) => {
            if error.timed_out || error.code == "CORE_NOT_RUNNING" {
                let _ = post(client, "/models/splash/legacy-write/finish", lease).await;
            }
            return Err(error.message);
        }
    }
    let result = draft_cache::remove_owned(directory).await;
    if post(client, "/models/splash/legacy-write/finish", lease.clone())
        .await
        .is_err()
    {
        post(client, "/models/splash/legacy-write/finish", lease).await?;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splash_progress_identifies_the_shared_part_of_the_transfer() {
        let progress = JobBytes {
            private: (20, 40),
            draft: (30, 60),
            draft_key: Some("common".into()),
        }
        .progress();
        assert_eq!(
            progress,
            json!({
                "transferred": 50, "total": 100,
                "sharedDraft": { "key": "common", "current": 30, "total": 60 },
            })
        );
    }

    #[tokio::test]
    async fn splash_rollback_cleans_only_downloads_in_its_reserved_generation() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().canonicalize().unwrap();
        let owner = json!({ "provider": "splash", "model_id": "fixture", "variant_id": "q4" });
        let id = uuid::Uuid::new_v4().to_string();
        let directory = owner_dir(&data, &owner).unwrap();
        let generation = directory.join(format!(".atomic-splash-{id}"));
        let plan: SplashPlan = serde_json::from_value(json!({
            "name": "Fixture", "descriptor": { "owner": owner },
            "files": [{
                "group": "target", "role": "weight", "relative_path": "model.gguf",
                "size": 5, "sha256": "b".repeat(64), "source": {
                    "repo": "owner/fixture", "revision": "c".repeat(40), "path": "model.gguf"
                }
            }]
        }))
        .unwrap();
        let mut reservation = json!({
            "operation_id": id, "generation_path": generation, "phase": "finished", "decision": "commit"
        });
        let current = directory.join("model.gguf");
        let weight = generation.join("model.gguf");
        let partial = sidecar_path(&weight, "tmp");
        let unknown = generation.join("other.gguf");
        fs::create_dir_all(&generation).await.unwrap();
        for path in [&current, &weight, &partial, &unknown] {
            fs::write(path, b"bytes").await.unwrap();
        }
        assert!(rolled_back_generation(&data, &plan, &reservation).is_err());
        reservation["decision"] = json!("rollback");
        assert_eq!(
            rolled_back_generation(&data, &plan, &reservation).unwrap(),
            generation
        );
        remove_generation_downloads(&generation, &plan)
            .await
            .unwrap();
        remove_generation_downloads(&generation, &plan)
            .await
            .unwrap();
        assert!(!weight.exists());
        assert!(!partial.exists());
        assert!(current.exists());
        assert!(unknown.exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn splash_draft_cleanup_recovers_a_paused_job_before_it_saved_the_draft_key() {
        let mut job: Job = serde_json::from_value(json!({
            "id": "job", "phase": "paused",
            "plan": {
                "name": "Fixture", "descriptor": {}, "files": [{
                    "group": "draft", "role": "weight", "relative_path": "model.safetensors",
                    "size": 5, "sha256": "b".repeat(64), "source": {
                        "repo": "owner/draft", "revision": "c".repeat(40), "path": "model.safetensors"
                    }
                }]
            }
        })).unwrap();
        let directory = Path::new("/fixture/splash/auxiliary/key");
        let key = pinned_draft_key(&job.plan).unwrap();
        assert!(job.draft_key.is_none());
        assert!(job_needs_draft(&job, &key, directory));
        assert!(!job_needs_draft(&job, &"a".repeat(64), directory));
        job.phase = "cancelled".into();
        assert!(!job_needs_draft(&job, &key, directory));
    }

    #[test]
    fn splash_job_summary_identifies_the_installed_package_without_local_paths() {
        let fingerprint = "a".repeat(64);
        let job: Job = serde_json::from_value(json!({
            "id": "job", "phase": "installed",
            "plan": {
                "name": "Inkling 2 Mini", "descriptor": { "quant": "IQ3_S" },
                "files": [
                    {
                        "group": "target", "role": "weight", "relative_path": "model.gguf",
                        "size": 5, "sha256": "b".repeat(64), "source": {
                            "repo": "owner/Inkling-2-Mini-GGUF", "revision": "c".repeat(40),
                            "path": "model.gguf"
                        }
                    },
                    {
                        "group": "adapter", "role": "weight", "relative_path": "adapter.safetensors",
                        "size": 5, "sha256": "d".repeat(64), "local_path": "/fixture/adapter.safetensors"
                    }
                ]
            },
            "prepare_request": { "expected_fingerprint": fingerprint }
        }))
        .unwrap();
        assert_eq!(job.summary()["display"], json!({
            "source_repo": "owner/Inkling-2-Mini-GGUF", "quant": "IQ3_S",
            "loop": true, "fingerprint": fingerprint,
        }));
    }

    #[test]
    fn splash_replays_the_saved_preparation_after_losing_its_first_response() {
        let previous = "a".repeat(64);
        let mut job: Job = serde_json::from_value(json!({
            "id": "job", "phase": "transferring", "attempt": 2,
            "plan": {
                "name": "Fixture", "descriptor": {}, "files": [],
                "rebind_from": previous,
            }
        }))
        .unwrap();
        assert!(job.needs_acquisition());
        let descriptor =
            json!({ "model_id": "fixed", "files": [{"local_path": "/new/model.gguf"}] });
        job.record_preparation(descriptor.clone(), &"b".repeat(64), false);
        let mut restored: Job = serde_json::from_value(serde_json::to_value(job).unwrap()).unwrap();
        assert!(!restored.needs_acquisition());
        assert_eq!(
            restored.prepare_request,
            Some(json!({
                "request_id": "job-prepare-2", "expected_fingerprint": "b".repeat(64),
                "descriptor": descriptor, "disposition": "binding", "rebind_from": previous,
            }))
        );
        assert!(restored.preparation.is_none());
        restored.phase = "preparing".into();
        assert!(restored.can_retain_downloads());
        restored.retain_downloads = true;
        restored.restart_preparation().unwrap();
        assert!(!restored.needs_acquisition());
        assert_eq!(
            restored.prepare_request.as_ref().unwrap()["request_id"],
            "job-prepare-3"
        );
        assert_eq!(
            restored.prepare_request.as_ref().unwrap()["descriptor"],
            descriptor
        );
    }

    #[test]
    fn splash_group_stage_requires_operations_for_every_journaled_variant() {
        let saved = json!({
            "id": "job", "phase": "preparing",
            "plan": { "name": "Fixture", "descriptor": {}, "files": [] },
            "preparation": "primary", "marker": "model_path: candidate",
        });
        let original: Job = serde_json::from_value(saved).unwrap();
        assert_eq!(
            staged_publication(&original).unwrap(),
            json!({
                "candidate_operation_id": "primary", "model_yml": "model_path: candidate",
            })
        );
        let mut job = original;
        let mut dependent = DependentPreparation::new(json!({ "variant_id": "other" }));
        let request_id = dependent.request_id.clone();
        dependent.fingerprint = Some("verified-sources".to_owned());
        job.dependents = Some(vec![dependent]);
        let mut recovered: Job =
            serde_json::from_value(serde_json::to_value(job).unwrap()).unwrap();
        assert!(staged_publication(&recovered).is_err());
        let dependent = &mut recovered.dependents.as_mut().unwrap()[0];
        assert_eq!(dependent.request_id, request_id);
        assert_eq!(dependent.fingerprint.as_deref(), Some("verified-sources"));
        dependent.operation_id = Some("dependent-operation".to_owned());
        assert_eq!(
            staged_publication(&recovered).unwrap(),
            json!({
                "candidate_operation_id": "primary", "model_yml": "model_path: candidate",
                "additional_candidate_operation_ids": ["dependent-operation"],
            })
        );
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn splash_draft_directory_blocks_a_second_file_writer_and_keeps_partials() {
        let workspace = tempfile::tempdir().unwrap();
        let directory = workspace.path().canonicalize().unwrap().join("draft");
        let running = CancellationToken::new();
        let first = hold_draft_directory(&directory, &running).await.unwrap();
        fs::create_dir(&directory).await.unwrap();
        let partial = directory.join("draft.tmp");
        fs::write(&partial, "partial").await.unwrap();
        let waiting = CancellationToken::new();
        let second = hold_draft_directory(&directory, &waiting);
        tokio::pin!(second);
        assert!(futures::poll!(&mut second).is_pending());
        waiting.cancel();
        assert!(second.await.is_err());
        drop(first);
        let _after_restart = hold_draft_directory(&directory, &running).await.unwrap();
        assert_eq!(fs::read(partial).await.unwrap(), b"partial");

        let file = directory.join("draft");
        let url = pinned_url("owner/repo", &"a".repeat(40), "draft").unwrap();
        let mut items = [DownloadItem {
            url: url.clone(),
            save_path: file.to_str().unwrap().into(),
            proxy: None,
            sha256: Some("b".repeat(64)),
            size: Some(8),
            model_id: None,
            resume_key: Some("draft-key".into()),
            modelscope: None,
            hf_authorization: None,
        }];
        fs::write(sidecar_path(&file, "url"), url).await.unwrap();
        keep_pinned_legacy_draft_resume(&mut items).await;
        assert!(items[0].resume_key.is_none());
    }

    #[test]
    fn splash_pause_stops_transfers_and_cancel_cannot_interrupt_publication() {
        let run = Run {
            state: Mutex::new(Control {
                phase: "queued",
                stop: None,
            }),
            token: CancellationToken::new(),
        };
        assert!(run.stop(Stop::Pause).is_err());
        run.advance("transferring").unwrap();
        run.stop(Stop::Pause).unwrap();
        assert!(run.token.is_cancelled());
        assert!(run.advance("preparing").is_err());

        let publishing = Run {
            state: Mutex::new(Control {
                phase: "publishing",
                stop: None,
            }),
            token: CancellationToken::new(),
        };
        assert!(publishing.stop(Stop::Cancel).is_err());
        assert!(!publishing.token.is_cancelled());
    }

    #[test]
    fn splash_pin_retains_the_exact_revision_and_encodes_remote_segments() {
        let revision = "a".repeat(40);
        let url = pinned_url("owner/Repo", &revision, "weights/model name.gguf").unwrap();
        assert_eq!(
            url,
            format!(
                "https://huggingface.co/owner/Repo/resolve/{revision}/weights/model%20name.gguf"
            )
        );
        assert!(pinned_url("owner/Repo", "main", "weights/model.gguf").is_err());
        assert!(pinned_url("owner/Repo", &revision, "../model.gguf").is_err());
    }

    #[tokio::test]
    async fn splash_publication_is_idempotent_and_preserves_a_different_registry_record() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        let marker = dir.join("model.yml");
        let staged = dir.join(".splash-model.new");
        let candidate = b"model_path: candidate.gguf\n";
        publish_marker(&marker, &staged, candidate, None)
            .await
            .unwrap();
        publish_marker(&marker, &staged, candidate, None)
            .await
            .unwrap();
        assert!(
            publish_marker(&marker, &staged, b"model_path: other.gguf\n", None)
                .await
                .is_err()
        );
        assert_eq!(tokio::fs::read(marker).await.unwrap(), candidate);
    }

    #[tokio::test]
    async fn splash_secondary_registries_resume_after_a_partial_publication() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().canonicalize().unwrap();
        let first =
            json!({ "provider": "llamacpp-upstream", "model_id": "first", "variant_id": "q4" });
        let second = json!({ "provider": "splash", "model_id": "second", "variant_id": "q4" });
        let first_marker = owner_dir(&data, &first).unwrap().join("model.yml");
        let second_marker = owner_dir(&data, &second).unwrap().join("model.yml");
        let before = b"model_path: before.gguf\nname: Fixture\nmetadata: {favorite: true}\n";
        let approve = || {
            [&first, &second]
                .into_iter()
                .map(|owner| ReplacementRegistry {
                    owner: owner.clone(),
                    expected_version: format!("{:x}", Sha256::digest(before)),
                })
                .collect()
        };
        for marker in [&first_marker, &second_marker] {
            fs::create_dir_all(marker.parent().unwrap()).await.unwrap();
            fs::write(marker, before).await.unwrap();
        }
        let primary = json!({ "model_path": "new.gguf", "model_size_bytes": 4 }).to_string();
        let updates = stage_registry_updates(&data, approve(), &primary)
            .await
            .unwrap();
        assert_eq!(fs::read(&first_marker).await.unwrap(), before);
        assert_eq!(fs::read(&second_marker).await.unwrap(), before);
        publish_registry_updates(&data, &updates[..1])
            .await
            .unwrap();
        fs::write(&second_marker, "unexpected change")
            .await
            .unwrap();
        let recovered: Vec<RegistryUpdate> =
            serde_json::from_slice(&serde_json::to_vec(&updates).unwrap()).unwrap();
        assert!(publish_registry_updates(&data, &recovered).await.is_err());
        assert_eq!(
            fs::read_to_string(&second_marker).await.unwrap(),
            "unexpected change"
        );
        fs::write(&second_marker, before).await.unwrap();
        publish_registry_updates(&data, &recovered).await.unwrap();
        for marker in [&first_marker, &second_marker] {
            let published: Value =
                serde_yaml::from_slice(&fs::read(marker).await.unwrap()).unwrap();
            assert_eq!(
                published,
                json!({
                    "model_path": "new.gguf", "name": "Fixture", "metadata": { "favorite": true },
                    "model_size_bytes": 4,
                })
            );
        }
    }

    #[tokio::test]
    async fn splash_replacement_replays_a_committed_record_and_refuses_a_changed_base() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        let marker = dir.join("model.yml");
        let staged = dir.join(".splash-model.new");
        let old = b"model_path: before.gguf\n";
        let new = b"model_path: after.gguf\n";
        let version = format!("{:x}", Sha256::digest(old));
        fs::write(&marker, b"model_path: changed.gguf\n")
            .await
            .unwrap();
        assert!(publish_marker(&marker, &staged, new, Some(&version))
            .await
            .is_err());
        assert_eq!(
            fs::read(&marker).await.unwrap(),
            b"model_path: changed.gguf\n"
        );
        fs::write(&marker, old).await.unwrap();
        publish_marker(&marker, &staged, new, Some(&version))
            .await
            .unwrap();
        publish_marker(&marker, &staged, new, Some(&version))
            .await
            .unwrap();
        assert_eq!(fs::read(&marker).await.unwrap(), new);
    }
}
