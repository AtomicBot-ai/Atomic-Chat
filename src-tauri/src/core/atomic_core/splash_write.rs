use super::{
    client::{CONTROL_API_PREFIX, CoreError},
    commands::AtomicCoreClient,
};
use serde_json::json;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

const LEASE: &str = "/models/splash/legacy-write";
const FINISH: &str = "/models/splash/legacy-write/finish";

fn missing_lease_route(error: &CoreError) -> bool {
    matches!(error.code.as_str(), "NOT_FOUND" | "HTTP_404")
        || (error.code == "INVALID_ARGUMENT"
            && error.message == format!("No such control route: {CONTROL_API_PREFIX}{LEASE}"))
}

pub(crate) struct SplashWrite<'a> {
    client: &'a AtomicCoreClient,
    identity: serde_json::Value,
}

impl<'a> SplashWrite<'a> {
    pub(crate) async fn begin(
        client: &'a AtomicCoreClient,
        paths: &[PathBuf],
    ) -> Result<Option<Self>, String> {
        if !cfg!(target_os = "macos") || paths.is_empty() {
            return Ok(None);
        }
        let paths = paths
            .iter()
            .map(|path| {
                std::path::absolute(path)
                    .map(|path| jan_utils::normalize_path(&path))
                    .map_err(|error| error.to_string())
            })
            .collect::<Result<Vec<_>, _>>()?;
        let identity = json!({ "id": uuid::Uuid::new_v4(), "pid": std::process::id() });
        let mut request = identity.clone();
        request["paths"] = json!(paths);
        let result = client.call("POST", LEASE, Some(request)).await;
        match result {
            Ok(_) => Ok(Some(Self { client, identity })),
            Err(error) if missing_lease_route(&error) => {
                let root = client.supervisor().data_folder().join("atomic-core/splash");
                if saved_splash_state(&root).await? {
                    return Err("Update Atomic Chat before changing files used by Splash.".into());
                }
                Ok(None)
            }
            Err(error) => {
                // A lost response may have installed the lease even though the mutation never ran.
                if error.timed_out || error.code == "CORE_NOT_RUNNING" {
                    let _ = client.call("POST", FINISH, Some(identity)).await;
                }
                Err(error.message)
            }
        }
    }

    async fn release(&self) -> Result<(), String> {
        self.client
            .call("POST", FINISH, Some(self.identity.clone()))
            .await
            .map(|_| ())
            .map_err(|error| error.message)
    }

    pub(crate) async fn complete<T>(
        lease: Option<Self>,
        result: Result<T, String>,
    ) -> Result<T, String> {
        if let Some(lease) = lease {
            if lease.release().await.is_err() {
                if let Err(error) = lease.release().await {
                    log::warn!("Could not release the Splash filesystem writer: {error}");
                }
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn splash_legacy_route_fallback_requires_the_old_core_response_and_an_unused_profile() {
        let absent = CoreError::new(
            "INVALID_ARGUMENT",
            format!("No such control route: {CONTROL_API_PREFIX}{LEASE}"),
            None,
        );
        assert!(missing_lease_route(&absent));
        assert!(!missing_lease_route(&CoreError::new(
            "INVALID_ARGUMENT",
            "Invalid request",
            None
        )));
        assert!(!missing_lease_route(&CoreError::new(
            "BACKEND_IN_USE",
            "Source in use",
            None
        )));
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("splash");
        assert!(!saved_splash_state(&root).await.unwrap());
        tokio::fs::create_dir_all(&root).await.unwrap();
        tokio::fs::write(root.join("maintenance.json"), "[]")
            .await
            .unwrap();
        assert!(saved_splash_state(&root).await.unwrap());
    }
}

async fn saved_splash_state(root: &Path) -> Result<bool, String> {
    for path in [root.join("operations.json"), root.join("maintenance.json")] {
        if tokio::fs::try_exists(path)
            .await
            .map_err(|error| error.to_string())?
        {
            return Ok(true);
        }
    }
    let mut entries = match tokio::fs::read_dir(root.join("legacy-writes")).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.to_string()),
    };
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|error| error.to_string())?
    {
        if entry.path().extension().is_some_and(|ext| ext == "json") {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) async fn with_splash_write<R, T, F>(
    app: &AppHandle<R>,
    paths: &[PathBuf],
    action: F,
) -> Result<T, String>
where
    R: Runtime,
    F: std::future::Future<Output = Result<T, String>>,
{
    let client = app.try_state::<AtomicCoreClient>();
    let lease = match &client {
        Some(client) => SplashWrite::begin(client, paths).await?,
        None => None,
    };
    SplashWrite::complete(lease, action.await).await
}
