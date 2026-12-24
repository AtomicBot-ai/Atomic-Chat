//! Project local JSONL records onto visible text. Never carry over tool payloads,
//! model instructions, hidden reasoning, file references or runtime permissions.
mod copilot;
mod pi;

use super::Source;
use crate::core::system::windows_path::strip_verbatim_prefix;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, Read},
    path::Path,
};

const MAX_TEXT: usize = 64 * 1024 * 1024;

#[derive(Serialize)]
pub(super) struct Workspace {
    pub key: String,
    pub name: String,
    pub path: String,
}

// Treat paths as labels only. Import never probes the directory or grants access.
fn workspace(source: Source, row: &Value) -> Option<Workspace> {
    let path = match source {
        Source::Codex if row["type"] == "session_meta" => {
            let meta = &row["payload"];
            let roots = meta["runtime_workspace_roots"].as_array();
            match roots.map(Vec::as_slice) {
                Some([root]) => root.as_str().or_else(|| meta["cwd"].as_str())?,
                _ => meta["cwd"].as_str()?,
            }
        }
        Source::Claude if matches!(row["type"].as_str(), Some("user" | "assistant")) => {
            row["cwd"].as_str()?
        }
        _ => return None,
    };
    project(path)
}

fn project(path: &str) -> Option<Workspace> {
    if path.chars().any(char::is_control) {
        return None;
    }
    let home = dirs::home_dir();
    if cfg!(windows) || path.starts_with(r"\\") || path.as_bytes().get(1) == Some(&b':') {
        return windows_workspace(path, home.as_deref().and_then(Path::to_str));
    }
    let path = Path::new(path);
    if !path.is_absolute()
        || home.as_deref() == Some(path)
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return None;
    }
    let name = path.file_name()?.to_str()?.trim();
    if name.is_empty() {
        return None;
    }
    let normalized = path.components().collect::<std::path::PathBuf>();
    let path = normalized.to_str()?.to_owned();
    Some(Workspace {
        key: hex::encode(Sha256::digest(path.as_bytes())),
        name: name.to_owned(),
        path,
    })
}

// Codex can record a verbatim Windows path while Claude uses a different
// drive-letter case or slash style. Preserve the display spelling in preview.
pub(super) fn windows_workspace(raw: &str, home: Option<&str>) -> Option<Workspace> {
    fn normalize(raw: &str) -> Option<String> {
        let path = strip_verbatim_prefix(&raw.replace('/', "\\"));
        if path.starts_with(r"\\.\") {
            return None;
        }
        let (prefix, rest, root_depth) = if let Some(share) = path.strip_prefix(r"\\") {
            (r"\\", share, 2)
        } else {
            let (drive, rest) = path.split_once('\\')?;
            if !matches!(drive.as_bytes(), [b'a'..=b'z' | b'A'..=b'Z', b':']) {
                return None;
            }
            (&path[..3], rest, 0)
        };
        let parts: Vec<_> = rest
            .split('\\')
            .filter(|s| !s.is_empty() && *s != ".")
            .collect();
        if parts.len() <= root_depth || parts.iter().any(|s| *s == ".." || s.contains([':', '?'])) {
            return None;
        }
        Some(format!("{prefix}{}", parts.join("\\")))
    }
    let path = normalize(raw)?;
    let name = path.rsplit('\\').next()?.trim().to_owned();
    let key = path.to_lowercase();
    if name.is_empty()
        || home
            .and_then(normalize)
            .is_some_and(|p| p.to_lowercase() == key)
    {
        return None;
    }
    Some(Workspace {
        key: hex::encode(Sha256::digest(key.as_bytes())),
        name,
        path,
    })
}

#[derive(Default)]
pub(super) struct Transcript {
    pub title: Option<String>,
    pub workspace: Option<Workspace>,
    pub turns: Vec<Turn>,
}

pub(super) struct Turn {
    pub user: bool,
    pub text: String,
    pub time: i64,
}

fn timestamp(row: &Value, fallback: i64) -> i64 {
    row["timestamp"]
        .as_str()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|t| t.timestamp_millis())
        .unwrap_or(fallback)
}

pub(super) fn records(path: &Path, mut visit: impl FnMut(&Value) -> bool) -> io::Result<()> {
    let mut reader = BufReader::new(File::open(path)?);
    let mut line = Vec::new();
    loop {
        line.clear();
        // Keep a corrupt line or a large embedded asset from exhausting memory.
        const LIMIT: u64 = 32 * 1024 * 1024;
        let size = reader.by_ref().take(LIMIT).read_until(b'\n', &mut line)?;
        if size == 0 {
            break;
        }
        if size as u64 == LIMIT {
            return Err(io::ErrorKind::InvalidData.into());
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        // Windows text tools may write a UTF-8 byte order mark.
        let record = serde_json::from_slice(line.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&line))?;
        if !visit(&record) {
            break;
        }
    }
    Ok(())
}

fn text(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.to_owned();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|block| match block["type"].as_str()? {
            "text" | "Text" | "input_text" | "output_text" => block["text"].as_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// Codex records the same message as model input/output and a UI event.
// Prefer the UI stream when present, including repeated identical prompts.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Stream {
    Model,
    Legacy,
    Visible,
}

fn codex(row: &Value) -> Option<(Stream, bool, String)> {
    let p = &row["payload"];
    let (stream, user, content) = match (row["type"].as_str()?, p["type"].as_str()?) {
        ("event_msg", "item_completed") => {
            let item = &p["item"];
            let user = match item["type"].as_str()? {
                "UserMessage" => true,
                "AgentMessage" => false,
                _ => return None,
            };
            (Stream::Visible, user, text(&item["content"]))
        }
        ("event_msg", kind @ ("user_message" | "agent_message")) => (
            Stream::Legacy,
            kind == "user_message",
            p["message"].as_str()?.to_owned(),
        ),
        ("response_item", "message") => {
            let user = match p["role"].as_str()? {
                "user" => true,
                "assistant" => false,
                _ => return None,
            };
            (Stream::Model, user, text(&p["content"]))
        }
        _ => return None,
    };
    if user
        && [
            "# AGENTS.md instructions",
            "<environment_context>",
            "<turn_aborted>",
            "<user_instructions>",
            "<subagent_notification>",
            "<permissions instructions>",
            "<collaboration_mode>",
            "<skills_instructions>",
        ]
        .iter()
        .any(|tag| content.trim_start().starts_with(tag))
    {
        return None;
    }
    Some((stream, user, content))
}

fn claude(row: &Value) -> Option<(Stream, bool, String)> {
    let kind = row["type"].as_str()?;
    if !matches!(kind, "user" | "assistant")
        || row["message"]["role"] != kind
        || row["isSidechain"] == true
        || row["isMeta"] == true
        || row["isCompactSummary"] == true
        || row["isApiErrorMessage"] == true
    {
        return None;
    }
    let content = text(&row["message"]["content"]);
    if kind == "user"
        && [
            "<local-command-",
            "<command-name>",
            "<task-notification>",
            "<system-reminder>",
            "[Request interrupted by user",
        ]
        .iter()
        .any(|tag| content.trim_start().starts_with(tag))
    {
        return None;
    }
    Some((Stream::Visible, kind == "user", content))
}

pub(super) fn read(
    source: Source,
    path: &Path,
    preview: bool,
    fallback: i64,
) -> io::Result<Transcript> {
    let message = match source {
        Source::Pi => return pi::read(path, preview, fallback),
        Source::Copilot => return copilot::read(path, preview, fallback),
        Source::Codex => codex,
        Source::Claude => claude,
    };
    let mut group = None;
    let mut turns = Vec::new();
    // A resumed session may span Codex versions. Select the stream per task
    // and role so a new event format cannot hide older messages.
    let mut best = vec![[Stream::Model; 2]];
    let mut bytes = 0;
    records(path, |row| {
        let p = &row["payload"];
        if source == Source::Codex
            && row["type"] == "session_meta"
            && (p["source"].get("subagent").is_some()
                || matches!(
                    p["thread_source"].as_str(),
                    Some("subagent" | "guardian_review" | "automation")
                ))
        {
            turns.clear();
            return false;
        }
        if source == Source::Codex && row["type"] == "event_msg" && p["type"] == "task_started" {
            best.push([Stream::Model; 2]);
        }
        if preview && group.is_none() {
            group = workspace(source, row);
        }
        let Some((stream, user, body)) = message(row) else {
            return true;
        };
        if body.trim().is_empty() || (preview && !user) {
            return true;
        }
        let task = best.len() - 1;
        let preferred = &mut best[task][user as usize];
        if stream < *preferred {
            return true;
        }
        *preferred = stream;
        bytes += body.len();
        let time = timestamp(row, fallback);
        turns.push((
            task,
            stream,
            Turn {
                user,
                text: body,
                time,
            },
        ));
        !preview && bytes <= MAX_TEXT
    })?;
    if bytes > MAX_TEXT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let turns = turns
        .into_iter()
        .filter_map(|(task, stream, turn)| {
            (stream == best[task][turn.user as usize]).then_some(turn)
        })
        .collect();
    Ok(Transcript {
        title: None,
        workspace: group,
        turns,
    })
}
