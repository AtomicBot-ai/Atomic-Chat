//! Seed a resumable Pi v3 branch from the same visible rows as the chat store.
use super::profile::profile_dir;
use crate::core::chat_exec::workdir::chat_workdir;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
};

pub(crate) fn create(
    data: &Path,
    id: &str,
    rows: &[Value],
    working_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    let cwd = match working_dir {
        Some(path) => path.to_path_buf(),
        None => chat_workdir(data, id)?,
    };
    let sessions = profile_dir(data, id)?.join("sessions");
    let session = uuid::Uuid::new_v4().to_string();
    let path = sessions.join(format!("{session}.jsonl"));
    fs::create_dir_all(&sessions).map_err(|e| e.to_string())?;
    let file = fs::File::create_new(&path).map_err(|e| e.to_string())?;
    let write = || -> std::io::Result<()> {
        let mut writer = BufWriter::new(file);
        let header = json!({
            "type":"session", "version":3, "id":session,
            "timestamp":chrono::Utc::now().to_rfc3339(), "cwd":cwd,
        });
        writeln!(writer, "{header}")?;
        let mut parent = &Value::Null;
        for row in rows {
            let time = row["created_at"]
                .as_i64()
                .and_then(chrono::DateTime::from_timestamp_millis)
                .ok_or(std::io::ErrorKind::InvalidData)?;
            let text = &row["content"][0]["text"]["value"];
            let mut message = json!({
                "role":row["role"], "timestamp":row["created_at"],
                "content":[{"type":"text","text":text}],
            });
            if row["role"] == "assistant" {
                // Pi requires usage even when the source has no accounting.
                message["api"] = json!("openai-completions");
                message["provider"] = json!("imported");
                message["model"] = json!("unknown");
                message["stopReason"] = json!("stop");
                message["usage"] = json!({
                    "input":0, "output":0, "cacheRead":0, "cacheWrite":0, "totalTokens":0,
                    "cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}
                });
            }
            let entry = json!({
                "type":"message", "id":row["id"], "parentId":parent,
                "timestamp":time.to_rfc3339(), "message":message,
            });
            writeln!(writer, "{entry}")?;
            parent = &row["id"];
        }
        writer.flush()
    };
    if let Err(e) = write() {
        let _ = fs::remove_file(&path);
        return Err(e.to_string());
    }
    Ok(path)
}
