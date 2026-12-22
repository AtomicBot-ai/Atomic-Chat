//! Desktop-only, opt-in snapshots of local Codex and Claude Code conversations.
mod transcript;

use super::{
    helpers::write_messages_to_file,
    utils::{ensure_data_dirs, get_messages_path, get_thread_dir, get_thread_metadata_path},
};
use crate::core::{
    app::commands::get_jan_data_folder_path,
    system::{
        agent_files::write_json, claude_config::resolve_claude_settings_path,
        codex_config::resolve_codex_home,
    },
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
}

impl Source {
    fn root(self) -> Result<PathBuf, String> {
        match self {
            Self::Codex => resolve_codex_home(),
            Self::Claude => resolve_claude_settings_path().map(|p| p.with_file_name("projects")),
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
    skipped: usize,
    failed: usize,
}

#[derive(Deserialize, Serialize)]
pub struct Project {
    id: String,
    name: String,
    updated_at: u64,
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
            } else if kind.is_file() {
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
) -> Result<Option<Value>, String> {
    let dir = get_thread_dir(data, id);
    let turns = transcript::read(source, &session.path, false, session.updated)
        .map_err(|e| e.to_string())?
        .turns;
    let first = turns
        .iter()
        .find(|t| t.user)
        .ok_or("Missing user message")?;
    let name = session
        .title
        .clone()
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
        let file = crate::core::pi_agent::imported_session::create(data, id, &messages)?;
        thread["metadata"]["agent"] = json!({"cwd":"", "sessionFile": file});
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

// Organizing a previous snapshot only changes its project. Never replay a
// transcript over local edits or move a chat that already has a project.
fn organize(source: Source, data: &Path, id: &str, project: &Project) -> Result<bool, String> {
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
        || !thread["metadata"]["project"].is_null()
    {
        return Ok(false);
    }
    thread["metadata"]["project"] = json!(project);
    write_json(&path, &thread, true)?;
    Ok(true)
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
        if get_thread_dir(data, &id).exists() {
            match project.map(|p| organize(source, data, &id, p)) {
                Some(Ok(true)) => report.organized.push(id),
                Some(Err(_)) => report.failed += 1,
                _ => report.skipped += 1,
            }
            continue;
        }
        match publish(source, data, &id, session, project) {
            Ok(Some(thread)) => report.threads.push(thread),
            Ok(None) => report.skipped += 1,
            Err(_) => report.failed += 1,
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
