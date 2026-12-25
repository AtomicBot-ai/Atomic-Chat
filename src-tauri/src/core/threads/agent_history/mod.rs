//! Desktop-only, opt-in snapshots of local agent conversations.
mod transcript;

use super::{
    helpers::write_messages_to_file,
    utils::{ensure_data_dirs, get_messages_path, get_thread_dir, get_thread_metadata_path},
};
use crate::core::{
    app::commands::get_jan_data_folder_path,
    system::{
        agent_files::write_json,
        agent_user_env::{agent_env_var, expand_home},
        claude_config::resolve_claude_settings_path,
        codex_config::resolve_codex_home,
        commands::agent_home_dir,
    },
    workspace_files::{workspace_root, AgentWorkspaceRoot},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Codex,
    Claude,
    Pi,
    Copilot,
}

fn pi_sessions(home: &Path, env: impl Fn(&str) -> Option<String>) -> PathBuf {
    if let Some(dir) = env("PI_CODING_AGENT_SESSION_DIR") {
        return expand_home(&dir, home);
    }
    env("PI_CODING_AGENT_DIR")
        .map(|dir| expand_home(&dir, home))
        .unwrap_or_else(|| home.join(".pi/agent"))
        .join("sessions")
}

fn copilot_sessions(home: &Path, env: impl Fn(&str) -> Option<String>) -> PathBuf {
    env("COPILOT_HOME")
        .map(|dir| expand_home(&dir, home))
        .unwrap_or_else(|| home.join(".copilot"))
        .join("session-state")
}

impl Source {
    fn root(self) -> Result<PathBuf, String> {
        match self {
            Self::Codex => resolve_codex_home(),
            Self::Claude => resolve_claude_settings_path().map(|p| p.with_file_name("projects")),
            Self::Pi => Ok(pi_sessions(Path::new(&agent_home_dir()?), agent_env_var)),
            Self::Copilot => Ok(copilot_sessions(
                Path::new(&agent_home_dir()?),
                agent_env_var,
            )),
        }
    }

    fn key(self, path: &Path) -> Option<String> {
        if path.extension()? != "jsonl" {
            return None;
        }
        let stem = path.file_stem()?.to_str()?;
        let (prefix, id) = match self {
            Self::Codex if !stem.starts_with("rollout-") => return None,
            Self::Codex => ("codex", stem.get(stem.len().checked_sub(36)?..)?),
            Self::Claude => ("claude", stem),
            Self::Pi => {
                let (_, id) = stem.split_once('_')?;
                if id.is_empty() {
                    return None;
                }
                // Pi also accepts user-defined IDs. Never put their text in a path.
                if Uuid::parse_str(id).is_err() {
                    use sha2::{Digest, Sha256};
                    return Some(format!(
                        "agent-pi-{}",
                        hex::encode(&Sha256::digest(id)[..16])
                    ));
                }
                ("pi", id)
            }
            Self::Copilot if stem == "events" => ("copilot", path.parent()?.file_name()?.to_str()?),
            Self::Copilot => return None,
        };
        let uuid = Uuid::parse_str(id).ok()?;
        Some(format!("agent-{prefix}-{uuid}"))
    }
}

#[derive(Serialize)]
pub struct Preview {
    id: String,
    title: String,
    updated: i64,
    imported: bool,
    workspace: Option<transcript::Workspace>,
}

#[derive(Default, Serialize)]
pub struct Listing {
    chats: Vec<Preview>,
    failed: usize,
}

#[derive(Default, Serialize)]
pub struct Report {
    threads: Vec<Value>,
    organized: Vec<String>,
    linked: HashMap<String, AgentWorkspaceRoot>,
    unavailable: usize,
    skipped: usize,
    failed: usize,
}

#[derive(Deserialize, Serialize)]
pub struct Project {
    id: String,
    name: String,
    updated_at: u64,
    // Consent applies only to the exact path shown for this import.
    #[serde(default, rename = "workspacePath", skip_serializing)]
    workspace_path: Option<String>,
}

struct Session {
    path: PathBuf,
    updated: i64,
    title: Option<String>,
}

fn title(s: &str) -> String {
    s.chars()
        .take(400)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(100)
        .collect()
}

// Only walk the agents' known layouts, never a path supplied by the renderer.
// In particular, Claude's nested subagents/ directories are out of scope.
fn discover(source: Source, root: &Path) -> io::Result<HashMap<String, Session>> {
    fn visit(
        source: Source,
        dir: &Path,
        depth: usize,
        files: &mut HashMap<String, Session>,
    ) -> io::Result<()> {
        match fs::symlink_metadata(dir) {
            Ok(meta) if !meta.is_dir() => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
            _ => {}
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() && depth > 0 {
                visit(source, &path, depth - 1, files)?;
            } else if kind.is_file() && (source != Source::Copilot || depth == 0) {
                let Some(id) = source.key(&path) else {
                    continue;
                };
                let updated = entry
                    .metadata()?
                    .modified()?
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as i64;
                files.entry(id).or_insert(Session {
                    path,
                    updated,
                    title: None,
                });
            }
        }
        Ok(())
    }
    let mut files = HashMap::new();
    if source == Source::Codex {
        visit(source, &root.join("sessions"), 3, &mut files)?;
        visit(source, &root.join("archived_sessions"), 0, &mut files)?;
        let index = root.join("session_index.jsonl");
        if index.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
            // The optional title index can be missing or mid-append.
            let _ = transcript::records(&index, |row| {
                if let (Some(id), Some(name)) = (row["id"].as_str(), row["thread_name"].as_str()) {
                    if let Some(session) = files.get_mut(&format!("agent-codex-{id}")) {
                        session.title = Some(title(name));
                    }
                }
                true
            });
        }
    } else {
        visit(source, root, 1, &mut files)?;
    }
    Ok(files)
}

fn list(source: Source, root: &Path, data: &Path) -> io::Result<Listing> {
    let mut listing = Listing::default();
    for (id, session) in discover(source, root)? {
        match transcript::read(source, &session.path, true, session.updated) {
            Ok(snapshot) => {
                let Some(first) = snapshot.turns.first() else {
                    continue;
                };
                listing.chats.push(Preview {
                    imported: get_thread_dir(data, &id).exists(),
                    id,
                    workspace: snapshot.workspace,
                    title: session
                        .title
                        .or(snapshot.title)
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| title(&first.text)),
                    updated: session.updated,
                });
            }
            Err(_) => listing.failed += 1,
        }
    }
    listing
        .chats
        .sort_by_key(|chat| std::cmp::Reverse(chat.updated));
    Ok(listing)
}

fn publish(
    source: Source,
    data: &Path,
    id: &str,
    session: &Session,
    project: Option<&Project>,
    snapshot: transcript::Transcript,
    workspace: Option<&AgentWorkspaceRoot>,
) -> Result<Option<Value>, String> {
    let dir = get_thread_dir(data, id);
    let turns = snapshot.turns;
    let first = turns
        .iter()
        .find(|t| t.user)
        .ok_or("Missing user message")?;
    let name = session
        .title
        .clone()
        .or(snapshot.title)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| title(&first.text));
    let mut thread = json!({
        "id":id, "object":"thread", "title":name, "assistants":[],
        "created":first.time / 1000, "updated":turns.last().unwrap().time / 1000,
        "metadata":{"kind":"agent","importedFrom":source}
    });
    if let Some(project) = project {
        thread["metadata"]["project"] = json!(project);
    }
    let messages: Vec<_> = turns
        .into_iter()
        .map(|turn| {
            json!({
                "object":"thread.message", "thread_id":id, "id":Uuid::new_v4().to_string(),
                "role": if turn.user {"user"} else {"assistant"}, "status":"ready",
                "created_at":turn.time, "completed_at":turn.time,
                "content":[{"type":"text","text":{"value":turn.text,"annotations":[]}}]
            })
        })
        .collect();

    // Claim the source UUID exclusively. Publish thread.json only after the
    // complete transcript is on disk, so a failed import stays invisible.
    ensure_data_dirs(data)?;
    #[cfg(unix)]
    let created = {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(&dir)
    };
    #[cfg(not(unix))]
    let created = fs::create_dir(&dir);
    match created {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    let path = get_messages_path(data, id);
    let result = (|| {
        write_messages_to_file(&messages, &path)?;
        let cwd = workspace.map(|root| root.path.as_str());
        let file = crate::core::pi_agent::imported_session::create(
            data,
            id,
            &messages,
            cwd.map(Path::new),
        )?;
        thread["metadata"]["agent"] = json!({"cwd":cwd.unwrap_or_default(), "sessionFile": file});
        write_json(&get_thread_metadata_path(data, id), &thread, true).inspect_err(|_| {
            let _ = fs::remove_file(file);
        })
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(path);
        let _ = fs::remove_dir(dir);
        return Err(e);
    }
    Ok(Some(thread))
}

// Do not replay a transcript, move a filed chat, or replace a chosen folder.
fn organize(
    source: Source,
    data: &Path,
    id: &str,
    project: &Project,
    workspace: Option<&AgentWorkspaceRoot>,
) -> Result<bool, String> {
    let path = get_thread_metadata_path(data, id);
    if !get_thread_dir(data, id)
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir())
        || !path.symlink_metadata().is_ok_and(|m| m.is_file())
    {
        return Ok(false);
    }
    let mut thread: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if thread["id"] != id
        || thread["metadata"]["importedFrom"] != json!(source)
        || thread["metadata"]["kind"] != "agent"
        || !thread["metadata"]["scheduledTaskId"].is_null()
    {
        return Ok(false);
    }
    let metadata = &mut thread["metadata"];
    if metadata["project"].is_null() {
        metadata["project"] = json!(project);
    } else if metadata["project"]["id"] != project.id || workspace.is_none() {
        return Ok(false);
    }
    if let Some(root) = workspace {
        if metadata["agent"]["cwd"] != "" {
            return Ok(false);
        }
        metadata["agent"]["cwd"] = json!(root.path);
        metadata["piAllowed"] = json!([]);
    }
    write_json(&path, &thread, true)?;
    Ok(true)
}

// Only open a confirmed local directory. Reject redirects, including aliases
// to the home directory or a volume root, and never create a missing folder.
fn confirmed_root(workspace: &transcript::Workspace) -> Option<AgentWorkspaceRoot> {
    let path = Path::new(&workspace.path);
    if !path.is_absolute() || workspace.path.starts_with(r"\\") {
        return None;
    }
    let canonical = path.canonicalize().ok()?;
    let resolved = transcript::project(canonical.to_str()?)?;
    if resolved.key != workspace.key {
        return None;
    }
    fs::read_dir(&canonical).ok()?;
    Some(workspace_root(&canonical))
}

fn import(
    source: Source,
    root: &Path,
    data: &Path,
    ids: Vec<String>,
    projects: HashMap<String, Project>,
) -> io::Result<Report> {
    let files = discover(source, root)?;
    let mut seen = HashSet::new();
    let mut report = Report::default();
    let mut roots = HashMap::new();
    let policies = std::cell::OnceCell::new();
    for id in ids {
        let Some(session) = files.get(&id) else {
            report.failed += 1;
            continue;
        };
        if !seen.insert(id.clone()) {
            report.skipped += 1;
            continue;
        }
        let project = projects.get(&id);
        let existing = get_thread_dir(data, &id).exists();
        let requested = project.filter(|p| {
            p.workspace_path.is_some() && matches!(source, Source::Codex | Source::Claude)
        });
        let snapshot = if !existing || requested.is_some() {
            match transcript::read(source, &session.path, existing, session.updated) {
                Ok(snapshot) => snapshot,
                Err(_) => {
                    report.failed += 1;
                    continue;
                }
            }
        } else {
            transcript::Transcript::default()
        };
        let workspace = requested.and_then(|p| {
            let folder = snapshot.workspace.as_ref()?;
            let secure = policies
                .get_or_init(|| crate::core::secure_env::load_all(data))
                .as_ref()
                .ok()?;
            if p.workspace_path.as_ref() != Some(&folder.path) || secure.contains_key(&p.id) {
                return None;
            }
            roots
                .entry(folder.path.clone())
                .or_insert_with(|| confirmed_root(folder))
                .as_ref()
        });
        if requested.is_some() && workspace.is_none() {
            report.unavailable += 1;
        }
        if existing {
            match project.map(|p| organize(source, data, &id, p, workspace)) {
                Some(Ok(true)) => report.organized.push(id.clone()),
                Some(Err(_)) => {
                    report.failed += 1;
                    continue;
                }
                _ => {
                    report.skipped += 1;
                    continue;
                }
            }
        } else {
            match publish(source, data, &id, session, project, snapshot, workspace) {
                Ok(Some(thread)) => report.threads.push(thread),
                Ok(None) => {
                    report.skipped += 1;
                    continue;
                }
                Err(_) => {
                    report.failed += 1;
                    continue;
                }
            }
        }
        if let Some(root) = workspace {
            report.linked.insert(id, root.clone());
        }
    }
    Ok(report)
}

#[tauri::command]
pub async fn list_agent_chats<R: tauri::Runtime>(
    app_handle: tauri::AppHandle<R>,
    source: Source,
) -> Result<Listing, String> {
    let data = get_jan_data_folder_path(app_handle);
    tauri::async_runtime::spawn_blocking(move || {
        list(source, &source.root()?, &data).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_agent_chats<R: tauri::Runtime>(
    app_handle: tauri::AppHandle<R>,
    source: Source,
    ids: Vec<String>,
    projects: Option<HashMap<String, Project>>,
) -> Result<Report, String> {
    let data = get_jan_data_folder_path(app_handle);
    tauri::async_runtime::spawn_blocking(move || {
        import(
            source,
            &source.root()?,
            &data,
            ids,
            projects.unwrap_or_default(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
