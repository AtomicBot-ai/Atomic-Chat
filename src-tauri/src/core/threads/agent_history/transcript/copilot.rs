//! Copilot CLI keeps the visible message and its model-facing expansion separately.
use super::{project, records, timestamp, Transcript, Turn, MAX_TEXT};
use crate::core::threads::agent_history::title;
use serde::Deserialize;
use std::{
    fs::File,
    io::{self, Read},
    path::Path,
};

#[derive(Default, Deserialize)]
struct Metadata {
    cwd: Option<String>,
    summary: Option<String>,
}

fn metadata(events: &Path) -> Option<Metadata> {
    let path = events.with_file_name("workspace.yaml");
    let info = path.symlink_metadata().ok()?;
    const LIMIT: u64 = 128 * 1024;
    if !info.is_file() || info.len() > LIMIT {
        return None;
    }
    serde_yaml::from_reader(File::open(path).ok()?.take(LIMIT)).ok()
}

pub(super) fn read(path: &Path, preview: bool, fallback: i64) -> io::Result<Transcript> {
    let meta = metadata(path).unwrap_or_default();
    let mut result = Transcript {
        workspace: meta.cwd.as_deref().and_then(project),
        title: meta.summary.as_deref().map(title),
        turns: Vec::new(),
    };
    let mut bytes = 0;
    records(path, |row| {
        let data = &row["data"];
        if !row["agentId"].is_null() || row["checkpoint"] == true || row["ephemeral"] == true {
            return true;
        }
        let user = match row["type"].as_str() {
            Some("session.start") => {
                if result.workspace.is_none() {
                    result.workspace = data["context"]["cwd"].as_str().and_then(project);
                }
                return true;
            }
            Some("session.title_changed") => {
                result.title = data["title"].as_str().map(title);
                return true;
            }
            Some("user.message") => {
                if data["agentAuthored"] == true
                    || data["isAutopilotContinuation"] == true
                    || data["source"]
                        .as_str()
                        .is_some_and(|s| s.starts_with("skill-") || s.starts_with("agent-"))
                {
                    return true;
                }
                true
            }
            Some("assistant.message") => false,
            _ => return true,
        };
        if preview && (!user || !result.turns.is_empty()) {
            return true;
        }
        if let Some(body) = data["content"].as_str().filter(|s| !s.trim().is_empty()) {
            bytes += body.len();
            result.turns.push(Turn {
                user,
                text: if preview {
                    title(body)
                } else {
                    body.to_owned()
                },
                time: timestamp(row, fallback),
            });
        }
        bytes <= MAX_TEXT
    })?;
    if bytes > MAX_TEXT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(result)
}
