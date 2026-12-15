use super::{
    fastflowlm_models::{owned, read_document, write_document},
    splash_models::safe_path,
};
use crate::core::downloads::{helpers::sidecar_path, models::DownloadItem};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::File,
    os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::fs;
use tokio_util::sync::CancellationToken;

const RECEIPT: &str = ".atomic-draft.json";

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct DraftReceipt {
    schema: u32,
    files: Vec<String>,
}

pub(super) fn draft_lock(directory: &Path) -> PathBuf {
    directory
        .parent()
        .expect("Splash draft directory has a parent")
        .join(".locks")
        .join(directory.file_name().expect("Splash draft key"))
        .with_extension("lock")
}

pub(super) fn job_lock(data: &Path) -> PathBuf {
    data.join("splash/transfers/.draft-references.lock")
}

pub(super) async fn try_lock(path: &Path) -> Result<Option<File>, String> {
    owned(path)?;
    let parent = path.parent().ok_or("Missing Splash lock directory.")?;
    fs::create_dir_all(parent)
        .await
        .map_err(|error| error.to_string())?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .map_err(|error| error.to_string())?;
    // The syscall is nonblocking. Dropping the open file releases the lock.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(Some(file));
    }
    let error = std::io::Error::last_os_error();
    if error.kind() == std::io::ErrorKind::WouldBlock {
        return Ok(None);
    }
    Err(error.to_string())
}

pub(super) async fn lock(path: &Path, stop: &CancellationToken) -> Result<File, String> {
    loop {
        if stop.is_cancelled() {
            return Err("Splash draft operation stopped.".into());
        }
        if let Some(file) = try_lock(path).await? {
            return Ok(file);
        }
        tokio::select! {
            _ = stop.cancelled() => return Err("Splash draft operation stopped.".into()),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    }
}

/// The caller holds the writer lock. Earlier downloads can be adopted after all
/// their bytes have passed the downloader's checks and the old lock proves origin.
pub(super) async fn save_receipt(
    directory: &Path,
    items: &[DownloadItem],
    verified: bool,
) -> Result<(), String> {
    owned(directory)?;
    let mut files = items
        .iter()
        .map(|item| {
            Path::new(&item.save_path)
                .strip_prefix(directory)
                .ok()
                .and_then(Path::to_str)
                .filter(|file| safe_path(file))
                .map(str::to_owned)
                .ok_or("Invalid Splash draft file path.")
        })
        .collect::<Result<Vec<_>, _>>()?;
    files.sort();
    files.dedup();
    let expected = DraftReceipt { schema: 1, files };
    let receipt_path = directory.join(RECEIPT);
    let created = match fs::create_dir(directory).await {
        Ok(()) => true,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => false,
        Err(error) => return Err(error.to_string()),
    };
    if let Some(value) = read_document(&receipt_path).await? {
        let actual: DraftReceipt =
            serde_json::from_value(value).map_err(|error| error.to_string())?;
        if actual != expected {
            return Err("The shared Splash draft has a different ownership record.".into());
        }
        return Ok(());
    }
    let legacy = directory.join(".transfer.lock");
    let may_adopt = verified
        && fs::symlink_metadata(legacy)
            .await
            .is_ok_and(|info| info.is_file())
        && only_owned_entries(directory, &expected).await?;
    if created || may_adopt {
        write_document(
            &receipt_path,
            &serde_json::to_value(expected).map_err(|error| error.to_string())?,
        )
        .await?;
    }
    Ok(())
}

pub(super) async fn removable(directory: &Path) -> Result<bool, String> {
    let Some(receipt) = load_receipt(directory).await? else {
        return Ok(false);
    };
    only_owned_entries(directory, &receipt).await
}

async fn load_receipt(directory: &Path) -> Result<Option<DraftReceipt>, String> {
    owned(directory)?;
    let Some(value) = read_document(&directory.join(RECEIPT)).await? else {
        return Ok(None);
    };
    let receipt: DraftReceipt = serde_json::from_value(value).map_err(|error| error.to_string())?;
    if receipt.schema != 1
        || receipt.files.is_empty()
        || receipt.files.len() > 4096
        || !receipt.files.iter().all(|file| safe_path(file))
    {
        return Ok(None);
    }
    Ok(Some(receipt))
}

fn owned_entries(receipt: &DraftReceipt) -> (HashSet<PathBuf>, HashSet<PathBuf>) {
    let mut files = HashSet::from([PathBuf::from(RECEIPT), PathBuf::from(".transfer.lock")]);
    let mut parents = HashSet::new();
    for relative in &receipt.files {
        let path = PathBuf::from(relative);
        for parent in path
            .ancestors()
            .skip(1)
            .filter(|path| !path.as_os_str().is_empty())
        {
            parents.insert(parent.to_owned());
        }
        for suffix in ["tmp", "url", "parts", "parts.new"] {
            files.insert(sidecar_path(&path, suffix));
        }
        files.insert(path);
    }
    (files, parents)
}

async fn only_owned_entries(directory: &Path, receipt: &DraftReceipt) -> Result<bool, String> {
    let (files, parents) = owned_entries(receipt);
    let mut folders = vec![directory.to_owned()];
    while let Some(folder) = folders.pop() {
        let mut entries = fs::read_dir(folder)
            .await
            .map_err(|error| error.to_string())?;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|error| error.to_string())?
        {
            let path = entry.path();
            let relative = path
                .strip_prefix(directory)
                .map_err(|error| error.to_string())?;
            let kind = entry.file_type().await.map_err(|error| error.to_string())?;
            if kind.is_dir() && parents.contains(relative) {
                folders.push(path);
            } else if !kind.is_file() || !files.contains(relative) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

pub(super) async fn remove_owned(directory: &Path) -> Result<bool, String> {
    let Some(receipt) = load_receipt(directory).await? else {
        return Ok(false);
    };
    if !only_owned_entries(directory, &receipt).await? {
        return Ok(false);
    }
    let (files, parents) = owned_entries(&receipt);
    let mut parents = parents.into_iter().collect::<Vec<_>>();
    parents.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
    for path in files.into_iter().filter(|path| path.as_os_str() != RECEIPT) {
        let file = directory.join(path);
        owned(&file)?;
        ignore_missing(fs::remove_file(file).await)?;
    }
    for path in parents {
        let folder = directory.join(path);
        owned(&folder)?;
        ignore_missing(fs::remove_dir(folder).await)?;
    }
    ignore_missing(fs::remove_file(directory.join(RECEIPT)).await)?;
    ignore_missing(fs::remove_dir(directory).await)?;
    Ok(true)
}

fn ignore_missing(result: std::io::Result<()>) -> Result<(), String> {
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn splash_draft_cleanup_only_removes_files_named_in_an_owned_receipt() {
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path().canonicalize().unwrap();
        let directory = root.join("auxiliary").join("a".repeat(64));
        let locked = try_lock(&draft_lock(&directory)).await.unwrap().unwrap();
        let target = directory.join("shards").join("model.safetensors");
        let items = [DownloadItem {
            url: "https://fixture.invalid/model".into(),
            save_path: target.to_str().unwrap().into(),
            proxy: None,
            sha256: Some("b".repeat(64)),
            size: Some(5),
            model_id: None,
            resume_key: None,
            modelscope: None,
            hf_authorization: None,
        }];
        save_receipt(&directory, &items, false).await.unwrap();
        fs::create_dir(target.parent().unwrap()).await.unwrap();
        fs::write(sidecar_path(&target, "tmp"), b"bytes")
            .await
            .unwrap();
        let external = root.join("user-weights");
        fs::write(&external, b"user").await.unwrap();
        let unknown = directory.join("other");
        std::os::unix::fs::symlink(&external, &unknown).unwrap();
        assert!(!remove_owned(&directory).await.unwrap());
        assert_eq!(
            fs::read(sidecar_path(&target, "tmp")).await.unwrap(),
            b"bytes"
        );
        fs::remove_file(unknown).await.unwrap();
        assert!(remove_owned(&directory).await.unwrap());
        assert_eq!(fs::read(external).await.unwrap(), b"user");
        assert!(try_lock(&draft_lock(&directory)).await.unwrap().is_none());
        drop(locked);
    }
}
