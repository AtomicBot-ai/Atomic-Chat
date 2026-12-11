//! Bounded source verification outside the curated Splash catalogue.
use super::{
    fastflowlm_models::owned,
    splash_models::{hex, pinned_url, safe_path},
};
use crate::core::downloads::{
    helpers::{create_proxy_from_config, should_bypass_proxy},
    models::ProxyConfig,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    header::{
        HeaderMap, ACCEPT_ENCODING, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, ETAG,
        LOCATION, RANGE,
    },
    Client, Response, StatusCode, Url,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::PathBuf, sync::LazyLock, time::Duration};
use tokio::{fs, io::AsyncReadExt};

const HEADER_BYTES: usize = 24;
const MAX_SHARDS: usize = 64;
const SOURCE_ERROR: &str =
    "Hugging Face could not verify this Splash file. Import local files instead.";

const MAX_METADATA: u64 = 32 * 1024 * 1024;
const MAX_TENSOR_HEADER: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SnapshotKind {
    Gguf,
    Safetensors,
    Json,
    Auxiliary,
}

#[derive(Deserialize)]
pub struct SnapshotFile {
    repo: String,
    revision: String,
    path: String,
    size: u64,
    sha256: Option<String>,
    git_oid: Option<String>,
    kind: SnapshotKind,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "source", content = "oid")]
enum ObjectPin {
    #[serde(rename = "hf-lfs")]
    Published(String),
    #[serde(rename = "hf-lfs-etag")]
    Linked(String),
    #[serde(rename = "hf-git-blob")]
    Git(String),
}

#[derive(Serialize)]
pub struct SnapshotProbe {
    #[serde(flatten)]
    object: ObjectPin,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<String>,
}

fn object_pin(headers: &HeaderMap, file: &SnapshotFile) -> Option<ObjectPin> {
    let commit = headers.get("x-repo-commit")?.to_str().ok()?;
    if commit != file.revision {
        return None;
    }
    let linked = headers.get("x-linked-etag");
    let tag = linked.or_else(|| headers.get(ETAG))?.to_str().ok()?;
    let oid = tag
        .strip_prefix('"')
        .and_then(|value| value.strip_suffix('"'))
        .unwrap_or(tag);
    if let Some(expected) = &file.sha256 {
        return (hex(expected, 64) && oid == expected)
            .then(|| ObjectPin::Published(oid.to_owned()));
    }
    if hex(oid, 64) {
        return Some(ObjectPin::Linked(oid.to_owned()));
    }
    (hex(oid, 40) && file.git_oid.as_deref() == Some(oid)).then(|| ObjectPin::Git(oid.to_owned()))
}

fn permitted_redirect(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            host == "huggingface.co"
                || host.ends_with(".huggingface.co")
                || host == "hf.co"
                || host.ends_with(".hf.co")
        })
}

async fn read_range(
    mut response: Response,
    size: u64,
    start: u64,
    len: u64,
) -> Result<Vec<u8>, String> {
    let range = format!("bytes {start}-{}/{size}", start + len - 1);
    let headers = response.headers();
    if response.status() != StatusCode::PARTIAL_CONTENT
        || headers
            .get(CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            != Some(range.as_str())
        || headers.get(CONTENT_LENGTH).is_some_and(|value| {
            value
                .to_str()
                .ok()
                .and_then(|value| value.parse::<u64>().ok())
                != Some(len)
        })
        || headers
            .get(CONTENT_ENCODING)
            .is_some_and(|value| value != "identity")
    {
        return Err("The repository did not return the exact bounded Splash file range.".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| SOURCE_ERROR)? {
        if chunk.len() as u64 > len - bytes.len() as u64 {
            return Err("The Splash file range exceeded its declared length.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() as u64 != len {
        return Err("The Splash file range was truncated.".into());
    }
    Ok(bytes)
}

fn validate_prefix(prefix: &[u8]) -> Result<(), String> {
    if prefix.len() != HEADER_BYTES
        || !prefix.starts_with(b"GGUF")
        || !matches!(u32::from_le_bytes(prefix[4..8].try_into().unwrap()), 2 | 3)
        || prefix[8..16] == [0; 8]
    {
        return Err("The selected source has an invalid GGUF header.".into());
    }
    Ok(())
}

fn range_request(
    client: &Client,
    url: Url,
    token: Option<&str>,
    hop: usize,
    start: u64,
    len: u64,
) -> reqwest::RequestBuilder {
    let request = client
        .get(url)
        .header(RANGE, format!("bytes={start}-{}", start + len - 1))
        .header(ACCEPT_ENCODING, "identity");
    match token.filter(|_| hop == 0) {
        Some(token) => request.bearer_auth(token),
        None => request,
    }
}

async fn request_range(
    client: &Client,
    pinned: &Url,
    file: &SnapshotFile,
    token: Option<&str>,
    start: u64,
    len: u64,
) -> Result<(ObjectPin, Vec<u8>), String> {
    if len == 0 || len > MAX_METADATA || start.checked_add(len).is_none_or(|end| end > file.size) {
        return Err("The Splash file range exceeds its verification limit.".into());
    }
    let mut url = pinned.clone();
    let mut object = None;
    for hop in 0..=4 {
        let response = range_request(client, url.clone(), token, hop, start, len)
            .send()
            .await
            .map_err(|_| SOURCE_ERROR)?;
        if hop == 0 {
            object = Some(object_pin(response.headers(), file).ok_or(SOURCE_ERROR)?);
        }
        if !response.status().is_redirection() {
            return Ok((
                object.ok_or(SOURCE_ERROR)?,
                read_range(response, file.size, start, len).await?,
            ));
        }
        url = response
            .headers()
            .get(LOCATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|location| url.join(location).ok())
            .filter(permitted_redirect)
            .ok_or(SOURCE_ERROR)?;
    }
    Err(SOURCE_ERROR.into())
}

fn tensor_header_length(prefix: &[u8], size: u64) -> Result<u64, String> {
    let length = u64::from_le_bytes(
        prefix
            .try_into()
            .map_err(|_| "Invalid safetensors prefix.")?,
    );
    if !(2..=MAX_TENSOR_HEADER).contains(&length) || length >= size.saturating_sub(8) {
        return Err("The safetensors header has an invalid or unsupported length.".into());
    }
    Ok(length)
}

fn validate_tensor_header(bytes: &[u8], data_size: u64) -> Result<(), String> {
    let header: serde_json::Map<String, serde_json::Value> =
        serde_json::from_slice(bytes).map_err(|_| "Invalid safetensors header.")?;
    let tensors = header
        .iter()
        .filter(|(name, _)| name.as_str() != "__metadata__");
    if tensors.clone().next().is_none() || !tensors.into_iter().all(|(_, tensor)| {
        let Some(offsets) = tensor.get("data_offsets").and_then(|value| value.as_array()) else {
            return false;
        };
        matches!(offsets.as_slice(), [start, end] if
            matches!((start.as_u64(), end.as_u64()), (Some(start), Some(end)) if start <= end && end <= data_size))
            && tensor.get("dtype").is_some_and(|field| field.is_string())
            && tensor.get("shape").is_some_and(|field| field.is_array())
    }) {
        return Err("The safetensors header has invalid tensor offsets.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn atomic_splash_probe_snapshot_file(
    file: SnapshotFile,
    token: Option<String>,
    proxy: Option<ProxyConfig>,
) -> Result<SnapshotProbe, String> {
    let pinned = Url::parse(&pinned_url(&file.repo, &file.revision, &file.path)?)
        .map_err(|_| SOURCE_ERROR)?;
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30));
    if let Some(proxy) = proxy {
        if !should_bypass_proxy(pinned.as_str(), proxy.no_proxy.as_deref().unwrap_or(&[])) {
            builder = builder.proxy(create_proxy_from_config(&proxy)?);
        }
    }
    let client = builder.build().map_err(|_| SOURCE_ERROR)?;
    let range = |start, len| request_range(&client, &pinned, &file, token.as_deref(), start, len);
    let first = match file.kind {
        SnapshotKind::Gguf => HEADER_BYTES as u64,
        SnapshotKind::Safetensors => 8,
        SnapshotKind::Json => file.size,
        SnapshotKind::Auxiliary => 1,
    };
    let (object, prefix) = range(0, first).await?;
    let needs_complete =
        matches!(object, ObjectPin::Git(_)) || matches!(file.kind, SnapshotKind::Json);
    let full = if needs_complete && first != file.size {
        let (current, bytes) = range(0, file.size).await?;
        if current != object {
            return Err(SOURCE_ERROR.into());
        }
        Some(bytes)
    } else {
        None
    };
    match file.kind {
        SnapshotKind::Gguf => validate_prefix(&prefix)?,
        SnapshotKind::Safetensors => {
            let length = tensor_header_length(&prefix, file.size)?;
            let header = if let Some(bytes) = &full {
                bytes[8..8 + length as usize].to_vec()
            } else {
                let (current, bytes) = range(8, length).await?;
                if current != object {
                    return Err(SOURCE_ERROR.into());
                }
                bytes
            };
            validate_tensor_header(&header, file.size - 8 - length)?;
        }
        SnapshotKind::Json | SnapshotKind::Auxiliary => {}
    }
    Ok(SnapshotProbe {
        object,
        bytes: needs_complete.then(|| STANDARD.encode(full.as_deref().unwrap_or(&prefix))),
    })
}

#[derive(Serialize)]
pub struct LocalWeight {
    path: String,
    size: u64,
    sha256: String,
}

fn local_weight_paths(first: String) -> Result<Vec<String>, String> {
    static SHARD: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^(.+)-(\d{5})-of-(\d{5})\.gguf$").expect("valid shard pattern")
    });
    if !safe_path(&first)
        || !first.ends_with(".gguf")
        || first.to_ascii_lowercase().contains("ptq1_0")
    {
        return Err("Select a supported Splash GGUF file.".into());
    }
    let Some(parts) = SHARD.captures(&first) else {
        return Ok(vec![first]);
    };
    let count = parts[3].parse::<usize>().unwrap_or_default();
    if &parts[2] != "00001" || !(2..=MAX_SHARDS).contains(&count) {
        return Err("Select the first file of a complete split GGUF.".into());
    }
    Ok((1..=count)
        .map(|index| format!("{}-{index:05}-of-{count:05}.gguf", &parts[1]))
        .collect())
}

#[derive(Serialize)]
pub struct LocalSnapshot {
    folder: PathBuf,
    files: Vec<LocalWeight>,
}

async fn local_folder(folder: PathBuf) -> Result<PathBuf, String> {
    if !folder.is_absolute() {
        return Err("Choose an absolute Splash model folder.".into());
    }
    fs::canonicalize(folder)
        .await
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
pub struct LocalFileProbe {
    #[serde(flatten)]
    file: LocalWeight,
    #[serde(skip_serializing_if = "Option::is_none")]
    metadata: Option<serde_json::Value>,
}

async fn inspect_local_file(
    folder: &std::path::Path,
    path: String,
    kind: SnapshotKind,
    buffer: &mut [u8],
) -> Result<LocalFileProbe, String> {
    if !safe_path(&path) {
        return Err("The Splash file is outside the chosen folder.".into());
    }
    let local = folder.join(&path);
    owned(&local)?;
    let metadata = fs::symlink_metadata(&local)
        .await
        .map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err("Choose a folder containing regular, nonempty checkpoint files.".into());
    }
    let mut file = fs::File::open(&local)
        .await
        .map_err(|error| error.to_string())?;
    let mut hash = Sha256::new();
    let mut size = 0u64;
    let mut verified_metadata = None;
    match kind {
        SnapshotKind::Gguf => {
            let mut prefix = [0; HEADER_BYTES];
            file.read_exact(&mut prefix)
                .await
                .map_err(|error| error.to_string())?;
            validate_prefix(&prefix)?;
            hash.update(prefix);
            size = HEADER_BYTES as u64;
        }
        SnapshotKind::Safetensors => {
            let mut prefix = [0; 8];
            file.read_exact(&mut prefix)
                .await
                .map_err(|error| error.to_string())?;
            let length = tensor_header_length(&prefix, metadata.len())?;
            let mut header = vec![0; length as usize];
            file.read_exact(&mut header)
                .await
                .map_err(|error| error.to_string())?;
            validate_tensor_header(&header, metadata.len() - 8 - length)?;
            hash.update(prefix);
            hash.update(header);
            size = 8 + length;
        }
        SnapshotKind::Json => {
            if metadata.len() > MAX_METADATA {
                return Err(
                    "The local Splash metadata file exceeds its verification limit.".into(),
                );
            }
            let mut bytes = vec![0; metadata.len() as usize];
            file.read_exact(&mut bytes)
                .await
                .map_err(|error| error.to_string())?;
            verified_metadata =
                Some(serde_json::from_slice(&bytes).map_err(|_| "Invalid Splash metadata.")?);
            size = metadata.len();
            hash.update(bytes);
        }
        SnapshotKind::Auxiliary => {}
    }
    loop {
        let count = file.read(buffer).await.map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        size += count as u64;
        if size > metadata.len() {
            return Err("The source changed while verifying the local Splash files.".into());
        }
        hash.update(&buffer[..count]);
    }
    if size != metadata.len()
        || fs::symlink_metadata(&local)
            .await
            .map_err(|error| error.to_string())?
            .modified()
            .ok()
            != metadata.modified().ok()
    {
        return Err("The source changed while verifying the local Splash files.".into());
    }
    Ok(LocalFileProbe {
        file: LocalWeight {
            path,
            size,
            sha256: format!("{:x}", hash.finalize()),
        },
        metadata: verified_metadata,
    })
}

#[tauri::command]
pub async fn atomic_splash_probe_local_weights(
    folder: PathBuf,
    first: String,
) -> Result<LocalSnapshot, String> {
    let folder = local_folder(folder).await?;
    let paths = local_weight_paths(first)?;
    let mut files = Vec::with_capacity(paths.len());
    let mut buffer = vec![0; 1024 * 1024];
    for path in paths {
        files.push(
            inspect_local_file(&folder, path, SnapshotKind::Gguf, &mut buffer)
                .await?
                .file,
        );
    }
    Ok(LocalSnapshot { folder, files })
}

#[derive(Serialize)]
pub struct LocalCheckpoint {
    folder: PathBuf,
    paths: Vec<String>,
}

#[tauri::command]
pub async fn atomic_splash_list_local_checkpoint(
    folder: PathBuf,
) -> Result<LocalCheckpoint, String> {
    let folder = local_folder(folder).await?;
    let mut paths = Vec::new();
    let mut folders = vec![folder.clone()];
    let mut entries = 0;
    while let Some(directory) = folders.pop() {
        owned(&directory)?;
        let mut children = fs::read_dir(&directory)
            .await
            .map_err(|error| error.to_string())?;
        while let Some(child) = children
            .next_entry()
            .await
            .map_err(|error| error.to_string())?
        {
            entries += 1;
            if entries > 4096 {
                return Err("Choose the folder containing this Splash checkpoint.".into());
            }
            let path = child.path();
            let relative = path
                .strip_prefix(&folder)
                .ok()
                .and_then(|path| path.to_str())
                .map(|path| path.replace(std::path::MAIN_SEPARATOR, "/"));
            let Some(relative) = relative.filter(|path| safe_path(path)) else {
                continue;
            };
            let kind = child.file_type().await.map_err(|error| error.to_string())?;
            if kind.is_file() {
                paths.push(relative);
            } else if kind.is_dir() {
                folders.push(path);
            }
        }
    }
    Ok(LocalCheckpoint { folder, paths })
}

#[tauri::command]
pub async fn atomic_splash_probe_local_checkpoint_file(
    folder: PathBuf,
    path: String,
    kind: SnapshotKind,
) -> Result<LocalFileProbe, String> {
    let folder = local_folder(folder).await?;
    inspect_local_file(&folder, path, kind, &mut vec![0; 1024 * 1024]).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;
    use reqwest::Body;
    use std::task::Poll;

    #[tokio::test]
    async fn splash_snapshot_requires_the_exact_range_before_reading_any_body() {
        let never_read = Body::wrap_stream(stream::poll_fn(
            |_| -> Poll<Option<Result<Vec<u8>, std::io::Error>>> {
                panic!("a rejected response must not be read")
            },
        ));
        let response: Response = hyper::Response::builder()
            .status(200)
            .body(never_read)
            .unwrap()
            .into();
        assert!(read_range(response, 1000, 0, HEADER_BYTES as u64)
            .await
            .is_err());
        let mut header = b"GGUF".to_vec();
        header.extend(3u32.to_le_bytes());
        header.extend(1u64.to_le_bytes());
        header.extend(0u64.to_le_bytes());
        let reply = |body: Vec<u8>, range: &str| -> Response {
            hyper::Response::builder()
                .status(206)
                .header(CONTENT_RANGE, range)
                .body(Body::from(body))
                .unwrap()
                .into()
        };
        assert!(read_range(
            reply(header.clone(), "bytes 0-23/1000"),
            1000,
            0,
            HEADER_BYTES as u64
        )
        .await
        .is_ok());
        assert!(read_range(
            reply(header.clone(), "bytes 0-23/2000"),
            1000,
            0,
            HEADER_BYTES as u64
        )
        .await
        .is_err());
        header.push(0);
        assert!(read_range(
            reply(header, "bytes 0-23/1000"),
            1000,
            0,
            HEADER_BYTES as u64
        )
        .await
        .is_err());
    }

    #[tokio::test]
    async fn splash_local_import_hashes_only_the_complete_selected_shards() {
        let directory = tempfile::tempdir().unwrap();
        let folder = directory.path();
        let first = "weights/model-00001-of-00002.gguf";
        let second = "weights/model-00002-of-00002.gguf";
        fs::create_dir(folder.join("weights")).await.unwrap();
        let mut header = b"GGUF".to_vec();
        header.extend(3u32.to_le_bytes());
        header.extend(1u64.to_le_bytes());
        header.extend(0u64.to_le_bytes());
        fs::write(folder.join(first), &header).await.unwrap();
        assert!(
            atomic_splash_probe_local_weights(folder.to_owned(), first.into())
                .await
                .is_err()
        );
        fs::write(folder.join(second), &header).await.unwrap();
        fs::write(folder.join("weights/unrelated.gguf"), b"keep")
            .await
            .unwrap();
        let verified = atomic_splash_probe_local_weights(folder.to_owned(), first.into())
            .await
            .unwrap()
            .files;
        assert_eq!(
            verified
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            [first, second]
        );
        assert_eq!(verified[1].sha256, format!("{:x}", Sha256::digest(header)));
        assert!(
            atomic_splash_probe_local_weights(folder.to_owned(), "../outside.gguf".into())
                .await
                .is_err()
        );
        assert_eq!(
            fs::read(folder.join("weights/unrelated.gguf"))
                .await
                .unwrap(),
            b"keep"
        );
    }

    #[tokio::test]
    async fn splash_local_checkpoint_validates_config_and_tensor_offsets_before_pinning_bytes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let config = br#"{"model_type":"qwen"}"#;
        fs::write(root.join("config.json"), config).await.unwrap();
        fs::create_dir(root.join("tokenizer-compat")).await.unwrap();
        fs::write(root.join("tokenizer-compat/tokenizer.json"), b"{}")
            .await
            .unwrap();
        let header = br#"{"tensor":{"dtype":"F16","shape":[2],"data_offsets":[0,4]}}"#;
        let mut shard = (header.len() as u64).to_le_bytes().to_vec();
        shard.extend_from_slice(header);
        shard.extend_from_slice(&[0; 4]);
        fs::write(root.join("model.safetensors"), &shard)
            .await
            .unwrap();
        let listed = atomic_splash_list_local_checkpoint(root.to_owned())
            .await
            .unwrap();
        assert!(listed
            .paths
            .iter()
            .any(|path| path == "tokenizer-compat/tokenizer.json"));
        let verify = |path: &str, kind| {
            atomic_splash_probe_local_checkpoint_file(listed.folder.clone(), path.to_owned(), kind)
        };
        let config = verify("config.json", SnapshotKind::Json).await.unwrap();
        assert_eq!(config.metadata.unwrap()["model_type"], "qwen");
        let verified = verify("model.safetensors", SnapshotKind::Safetensors)
            .await
            .unwrap();
        assert_eq!(
            verified.file.sha256,
            format!("{:x}", Sha256::digest(&shard))
        );
        shard.pop();
        fs::write(root.join("model.safetensors"), shard)
            .await
            .unwrap();
        assert!(verify("model.safetensors", SnapshotKind::Safetensors)
            .await
            .is_err());
        assert!(verify("../outside.safetensors", SnapshotKind::Safetensors)
            .await
            .is_err());
    }

    #[test]
    fn splash_snapshot_bounds_and_validates_safetensors_headers() {
        let header = br#"{"tensor":{"dtype":"F16","shape":[2],"data_offsets":[0,4]}}"#;
        assert_eq!(
            tensor_header_length(
                &(header.len() as u64).to_le_bytes(),
                header.len() as u64 + 12
            )
            .unwrap(),
            header.len() as u64
        );
        assert!(tensor_header_length(
            &(MAX_TENSOR_HEADER + 1).to_le_bytes(),
            MAX_TENSOR_HEADER * 2
        )
        .is_err());
        assert!(validate_tensor_header(header, 4).is_ok());
        assert!(validate_tensor_header(header, 3).is_err());
        assert!(validate_tensor_header(br#"{"__metadata__":{}}"#, 4).is_err());
    }

    #[test]
    fn splash_snapshot_scopes_bearer_to_the_initial_pinned_range() {
        let client = Client::builder().no_proxy().build().unwrap();
        let initial = range_request(
            &client,
            Url::parse("https://huggingface.co/owner/fixture/resolve/commit/model").unwrap(),
            Some("fixture-secret"),
            0,
            8,
            24,
        )
        .build()
        .unwrap();
        let redirected = range_request(
            &client,
            Url::parse("https://cdn-lfs.huggingface.co/fixture").unwrap(),
            Some("fixture-secret"),
            1,
            8,
            24,
        )
        .build()
        .unwrap();
        assert_eq!(
            initial.headers()[reqwest::header::AUTHORIZATION],
            "Bearer fixture-secret"
        );
        assert!(!redirected
            .headers()
            .contains_key(reqwest::header::AUTHORIZATION));
        assert_eq!(redirected.headers()[RANGE], "bytes=8-31");
    }

    #[test]
    fn splash_snapshot_picks_the_linked_object_for_the_immutable_revision() {
        let mut file = SnapshotFile {
            repo: "owner/model".into(),
            revision: "a".repeat(40),
            path: "weight.gguf".into(),
            size: 1000,
            sha256: Some("b".repeat(64)),
            git_oid: None,
            kind: SnapshotKind::Gguf,
        };
        let mut headers = HeaderMap::new();
        headers.insert("x-repo-commit", file.revision.parse().unwrap());
        headers.insert(
            "x-linked-etag",
            format!("\"{}\"", file.sha256.as_deref().unwrap())
                .parse()
                .unwrap(),
        );
        assert_eq!(
            object_pin(&headers, &file),
            file.sha256.clone().map(ObjectPin::Published)
        );
        file.sha256 = None;
        assert_eq!(
            object_pin(&headers, &file),
            Some(ObjectPin::Linked("b".repeat(64)))
        );
        headers.insert("x-repo-commit", "main".parse().unwrap());
        assert!(object_pin(&headers, &file).is_none());
        headers.insert("x-repo-commit", file.revision.parse().unwrap());
        headers.insert("x-linked-etag", "another-object".parse().unwrap());
        assert!(object_pin(&headers, &file).is_none());
        headers.remove("x-linked-etag");
        file.git_oid = Some("c".repeat(40));
        headers.insert(
            ETAG,
            format!("\"{}\"", file.git_oid.as_deref().unwrap())
                .parse()
                .unwrap(),
        );
        assert_eq!(
            object_pin(&headers, &file),
            file.git_oid.clone().map(ObjectPin::Git)
        );
        headers.insert(
            ETAG,
            format!("W/\"{}\"", file.git_oid.as_deref().unwrap())
                .parse()
                .unwrap(),
        );
        assert!(object_pin(&headers, &file).is_none());
        assert!(permitted_redirect(
            &Url::parse("https://cdn-lfs.huggingface.co/model").unwrap()
        ));
        assert!(!permitted_redirect(
            &Url::parse("https://hf.co.example.test/model").unwrap()
        ));
        assert!(!permitted_redirect(
            &Url::parse("http://hf.co/model").unwrap()
        ));
    }
}
