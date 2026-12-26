//! Pi stores a tree in append order. Resume follows the last entry's ancestors.
use super::{project, records, text, timestamp, Transcript, Turn, MAX_TEXT};
use crate::core::threads::agent_history::title;
use serde_json::Value;
use std::{collections::HashMap, io, path::Path};

struct Entry {
    parent: Option<usize>,
    turn: Option<Turn>,
}

fn message(row: &Value, preview: bool, fallback: i64) -> Option<Turn> {
    if row["type"] != "message" {
        return None;
    }
    let msg = &row["message"];
    let user = match msg["role"].as_str()? {
        "user" => true,
        "assistant" if !preview => false,
        _ => return None,
    };
    let body = text(&msg["content"]);
    if body.trim().is_empty() {
        return None;
    }
    Some(Turn {
        user,
        text: if preview { title(&body) } else { body },
        time: msg["timestamp"]
            .as_i64()
            .unwrap_or_else(|| timestamp(row, fallback)),
    })
}

pub(super) fn read(path: &Path, preview: bool, fallback: i64) -> io::Result<Transcript> {
    let mut result = Transcript::default();
    let mut entries = Vec::new();
    let mut indices = HashMap::new();
    let mut bytes = 0;
    let mut header = false;
    records(path, |row| {
        if !header {
            header = row["type"] == "session";
            result.workspace = row["cwd"].as_str().and_then(project);
            return header;
        }
        if row["type"] == "session_info" {
            result.title = row["name"].as_str().map(title);
        }
        // Even tool and system records can be links in the active branch.
        // Resolve links only to earlier indices so a cycle cannot be followed.
        let parent = match row.get("parentId") {
            None => entries.len().checked_sub(1), // linear Pi v1
            Some(value) => value.as_str().and_then(|id| indices.get(id).copied()),
        };
        let turn = message(row, preview, fallback);
        if let Some(turn) = &turn {
            bytes += turn.text.len();
        }
        if let Some(id) = row["id"].as_str() {
            bytes += id.len();
            indices.insert(id.to_owned(), entries.len());
        }
        bytes += std::mem::size_of::<Entry>();
        entries.push(Entry { parent, turn });
        bytes <= MAX_TEXT
    })?;
    if !header || bytes > MAX_TEXT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut current = entries.len().checked_sub(1);
    while let Some(index) = current {
        let entry = &mut entries[index];
        if let Some(turn) = entry.turn.take() {
            result.turns.push(turn);
        }
        current = entry.parent;
    }
    result.turns.reverse();
    if preview {
        result.turns.truncate(1);
    }
    Ok(result)
}
