//! The desktop half of removing a model whose files are shared with Splash.
use super::{
    data_dir, hex, owned, owner_dir, post, read_document, relay, text, write_document, ROOT,
};
use super::{AtomicCoreClient, Path, PathBuf, Sha256, State, Value};
use crate::core::atomic_core::host_step::claim;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Digest;
use tokio::fs;
use uuid::Uuid;

#[derive(Deserialize, Serialize)]
pub struct RemovalPreview {
    source_version: String,
    maintenance: Value,
}

#[derive(Deserialize, Serialize)]
struct Removal {
    owner: Value,
    source_version: String,
    operation: String,
    permit: String,
}

fn io(error: std::io::Error) -> String {
    error.to_string()
}

fn source_dir(data: &Path, owner: &Value) -> Result<PathBuf, String> {
    if !matches!(
        text(owner, "provider")?,
        "llamacpp" | "llamacpp-upstream" | "atomic-prism" | "mlx" | "splash"
    ) {
        return Err("This provider manages its own model removal.".into());
    }
    let dir = owner_dir(data, owner)?;
    owned(&dir)?;
    Ok(dir)
}

fn journal_root(data: &Path) -> PathBuf {
    data.join("splash/removals")
}

fn journal_path(data: &Path, dir: &Path) -> PathBuf {
    let identity = dir.to_string_lossy();
    let hash = Sha256::digest(identity.as_bytes());
    journal_root(data).join(format!("{hash:x}.json"))
}

fn parked_dir(data: &Path, owner: &Value, operation: &str) -> Result<PathBuf, String> {
    let registry = text(owner, "provider")?;
    let registry = match registry {
        "llamacpp-upstream" | "atomic-prism" => "llamacpp",
        provider => provider,
    };
    let dir = data
        .join(registry)
        .join(format!(".atomic-splash-removed-{operation}"));
    owned(&dir)?;
    Ok(dir)
}

async fn marker_version(dir: &Path) -> Result<String, String> {
    let marker = dir.join("model.yml");
    owned(&marker)?;
    let meta = fs::symlink_metadata(&marker).await.map_err(io)?;
    if !meta.is_file() || meta.len() > 64 * 1024 {
        return Err("The Splash source registry is missing, redirected, or too large.".into());
    }
    let bytes = fs::read(&marker).await.map_err(io)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

async fn check_move(source: &Path, parked: &Path) -> Result<(), String> {
    if fs::try_exists(parked).await.map_err(io)? {
        return Err("The Splash removal directory already exists.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let parent = parked.parent().ok_or("Missing Splash registry root.")?;
        if fs::metadata(source).await.map_err(io)?.dev()
            != fs::metadata(parent).await.map_err(io)?.dev()
        {
            return Err("Splash cannot safely remove a model on another volume.".into());
        }
    }
    #[cfg(not(unix))]
    let _ = source;
    Ok(())
}

async fn move_source(source: &Path, parked: &Path, version: &str) -> Result<(), String> {
    owned(source)?;
    owned(parked)?;
    if fs::try_exists(parked).await.map_err(io)? {
        if fs::try_exists(source).await.map_err(io)? || marker_version(parked).await? != version {
            return Err("The Splash source changed while finishing removal.".into());
        }
    } else {
        if marker_version(source).await? != version {
            return Err("The Splash source changed while finishing removal.".into());
        }
        check_move(source, parked).await?;
        fs::rename(source, parked).await.map_err(io)?;
    }
    #[cfg(unix)]
    for dir in [source, parked] {
        let parent = dir.parent().ok_or("Missing Splash removal parent.")?;
        fs::File::open(parent)
            .await
            .map_err(io)?
            .sync_all()
            .await
            .map_err(io)?;
    }
    Ok(())
}

async fn cleanup(path: &Path, is_dir: bool) -> Result<(), String> {
    owned(path)?;
    let result = if is_dir {
        fs::remove_dir_all(path).await
    } else {
        fs::remove_file(path).await
    };
    match result {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result.map_err(io),
    }
}

fn operation_path(operation: &str) -> String {
    format!("{ROOT}/maintenance/{operation}")
}

async fn finish(
    client: &AtomicCoreClient,
    data: &Path,
    journal: &Path,
    removal: &Removal,
    mut status: Value,
) -> Result<bool, String> {
    let source = source_dir(data, &removal.owner)?;
    let parked = parked_dir(data, &removal.owner, &removal.operation)?;
    let path = operation_path(&removal.operation);
    if status["phase"] == "authorized" {
        status = post(
            client,
            &format!("{path}/decide"),
            json!({
                "permit": removal.permit, "ready": false,
            }),
        )
        .await?;
    }
    let committed = status["decision"] == "commit";
    match status["phase"].as_str() {
        Some("awaiting-confirmation") => {
            post(client, &format!("{path}/cancel"), json!({})).await?;
        }
        Some("finished") => {}
        Some("decided") => {
            if committed {
                move_source(&source, &parked, &removal.source_version).await?;
            }
            post(
                client,
                &format!("{path}/finish"),
                json!({
                    "permit": removal.permit, "executor_pid": std::process::id(),
                }),
            )
            .await?;
        }
        _ => return Err("Splash is still stopping readers for this model.".into()),
    }
    if committed {
        if let Err(error) = cleanup(&parked, true).await {
            log::warn!("Splash will retry reclaiming the removed model files: {error}");
            return Ok(true);
        }
    }
    cleanup(journal, false).await?;
    Ok(committed)
}

async fn recover_one(
    client: &AtomicCoreClient,
    data: &Path,
    journal: &Path,
) -> Result<bool, String> {
    let Some(document) = read_document(journal).await? else {
        return Ok(false);
    };
    let removal: Removal = serde_json::from_value(document).map_err(|error| error.to_string())?;
    if journal_path(data, &source_dir(data, &removal.owner)?) != journal
        || !hex(&removal.source_version, 64)
        || Uuid::parse_str(&removal.operation).is_err()
    {
        return Err("Invalid Splash removal journal.".into());
    }
    let status = relay(client, "GET", &operation_path(&removal.operation), None).await?;
    if status["action"] != "remove" || status["owner"] != removal.owner {
        return Err("Splash removal journal and maintenance operation disagree.".into());
    }
    finish(client, data, journal, &removal, status).await
}

pub(super) async fn recover(client: &AtomicCoreClient, data: &Path) -> Result<bool, String> {
    let root = journal_root(data);
    owned(&root)?;
    let mut entries = match fs::read_dir(root).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(io(error)),
    };
    let mut committed = false;
    while let Some(entry) = entries.next_entry().await.map_err(io)? {
        let path = entry.path();
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let Some(_claim) = claim(&path.to_string_lossy()) else {
            continue;
        };
        match recover_one(client, data, &path).await {
            Ok(true) => committed |= !fs::try_exists(&path).await.map_err(io)?,
            Ok(false) => {}
            Err(error) => log::warn!("Could not recover Splash source removal: {error}"),
        }
    }
    Ok(committed)
}

#[tauri::command]
pub async fn atomic_splash_preview_source_removal(
    client: State<'_, AtomicCoreClient>,
    owner: Value,
) -> Result<RemovalPreview, String> {
    let data = data_dir(&client)?;
    let source = source_dir(&data, &owner)?;
    let source_version = marker_version(&source).await?;
    let maintenance = post(
        &client,
        &format!("{ROOT}/maintenance"),
        json!({
            "action": "remove", "request_id": Uuid::new_v4().to_string(), "owner": owner,
            "expected_version": source_version,
        }),
    )
    .await?;
    Ok(RemovalPreview {
        source_version,
        maintenance,
    })
}

#[tauri::command]
pub async fn atomic_splash_remove_source(
    client: State<'_, AtomicCoreClient>,
    preview: RemovalPreview,
) -> Result<(), String> {
    let data = data_dir(&client)?;
    let owner = &preview.maintenance["owner"];
    let source = source_dir(&data, owner)?;
    let journal = journal_path(&data, &source);
    let _claim = claim(&journal.to_string_lossy()).ok_or("Splash removal is already running.")?;
    let recovered = recover_one(&client, &data, &journal).await?;
    let operation = Uuid::parse_str(text(&preview.maintenance, "operation_id")?)
        .map_err(|_| "Invalid Splash removal operation ID.")?
        .to_string();
    let path = operation_path(&operation);
    let status = relay(&client, "GET", &path, None).await?;
    if recovered
        && status["phase"] == "finished"
        && status["decision"] == "commit"
        && status["action"] == "remove"
        && status["owner"] == *owner
        && !fs::try_exists(source.join("model.yml")).await.map_err(io)?
    {
        return Ok(());
    }
    if fs::try_exists(&journal).await.map_err(io)? {
        return Err("Splash is still reclaiming files from a previous removal.".into());
    }
    if status != preview.maintenance
        || status["action"] != "remove"
        || status["phase"] != "awaiting-confirmation"
        || marker_version(&source).await? != preview.source_version
    {
        return Err(
            "The model or its Splash variants changed. Reopen the deletion dialog to review them."
                .into(),
        );
    }
    check_move(&source, &parked_dir(&data, owner, &operation)?).await?;
    let removal = Removal {
        owner: owner.clone(),
        source_version: preview.source_version,
        operation,
        permit: Uuid::new_v4().to_string(),
    };
    write_document(
        &journal,
        &serde_json::to_value(&removal).map_err(|error| error.to_string())?,
    )
    .await?;
    #[cfg(unix)]
    fs::File::open(journal_root(&data))
        .await
        .map_err(io)?
        .sync_all()
        .await
        .map_err(io)?;

    let result = async {
        let confirmed = post(&client, &format!("{path}/confirm"), json!({
            "revision": status["revision"], "dependencies": status["dependencies"],
            "executor_pid": std::process::id(), "permit": removal.permit,
        })).await?;
        if confirmed["phase"] != "authorized" || confirmed["permit"] != json!(removal.permit) {
            return Err("The model or its Splash variants changed. Reopen the deletion dialog to review them.".into());
        }
        post(&client, &format!("{path}/decide"), json!({
            "permit": removal.permit, "ready": true,
        })).await
    }.await;
    let status = match result {
        Ok(status) => status,
        Err(error) => {
            // If a reply was lost, replay only the decision Core actually recorded.
            return match recover_one(&client, &data, &journal).await {
                Ok(true) => Ok(()),
                Ok(false) => Err(error),
                Err(recovery) => {
                    log::warn!("Splash source removal needs recovery: {recovery}");
                    Err(error)
                }
            };
        }
    };
    if !finish(&client, &data, &journal, &removal, status).await? {
        return Err("Splash rolled back the removal. Reopen the deletion dialog to retry.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn splash_source_removal_moves_only_the_owner_and_replays_without_touching_a_reinstall() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().canonicalize().unwrap();
        let owner = json!({"provider": "atomic-prism", "model_id": "models-org/fixture"});
        let source = source_dir(&data, &owner).unwrap();
        fs::create_dir_all(&source).await.unwrap();
        fs::write(source.join("model.yml"), "name: example\n")
            .await
            .unwrap();
        let other = data.join("shared-draft.bin");
        fs::write(&other, "shared").await.unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&other, source.join("linked-draft")).unwrap();

        let parked = parked_dir(&data, &owner, &Uuid::new_v4().to_string()).unwrap();
        let version = marker_version(&source).await.unwrap();
        assert!(move_source(&source, &parked, "wrong-version")
            .await
            .is_err());
        assert!(source.join("model.yml").is_file());
        move_source(&source, &parked, &version).await.unwrap();
        move_source(&source, &parked, &version).await.unwrap();
        assert!(!source.exists());
        assert!(!parked.starts_with(data.join("llamacpp/models")));

        fs::create_dir_all(&source).await.unwrap();
        fs::write(source.join("model.yml"), "name: reinstalled\n")
            .await
            .unwrap();
        cleanup(&parked, true).await.unwrap();
        assert!(source.join("model.yml").is_file());
        assert_eq!(fs::read_to_string(other).await.unwrap(), "shared");
    }
}
