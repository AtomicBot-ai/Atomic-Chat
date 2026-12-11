//! Copy only the ancestry of Pi's current leaf. Publish thread.json last so
//! listing threads never exposes a clone with a partially written history.
use super::profile::{profile_dir, saved_session, write_file};
use crate::core::{
    chat_exec::workdir::chat_workdir,
    threads::{
        helpers::write_messages_to_file,
        utils::{get_messages_path, get_thread_dir, get_thread_metadata_path},
    },
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::BufReader,
    path::{Path, PathBuf},
};

pub(super) const WAIT: &str = "pi_clone_wait";

pub(super) struct Snapshot {
    thread: Value,
    header: Value,
    entries: Vec<Value>,
}

impl Snapshot {
    pub(super) fn session_id(&self) -> &Value {
        &self.header["id"]
    }

    fn revision(&self) -> Value {
        json!([self.header["id"], self.entries.last().map(|e| &e["id"])])
    }

    pub(super) fn preview(self) -> Value {
        let mut result = json!({"revision":self.revision()});
        result["entries"] = Value::Array(self.entries);
        result
    }
}

fn source(data: &Path, id: &str) -> Result<(Value, PathBuf), String> {
    let dir = profile_dir(data, id)?;
    let thread: Value = serde_json::from_slice(
        &fs::read(get_thread_metadata_path(data, id)).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    if thread.pointer("/metadata/kind").and_then(Value::as_str) != Some("agent") {
        return Err("Expected an agent task".into());
    }
    let file = thread
        .pointer("/metadata/agent/sessionFile")
        .and_then(Value::as_str)
        .map(Path::new)
        .ok_or(WAIT)?;
    let file = saved_session(&dir.join("sessions"), Some(file))?.ok_or(WAIT)?;
    Ok((thread, file))
}

pub(super) fn load(data: &Path, id: &str) -> Result<Snapshot, String> {
    let (thread, file) = source(data, id)?;
    let reader = BufReader::new(fs::File::open(file).map_err(|e| e.to_string())?);
    let mut records = serde_json::Deserializer::from_reader(reader)
        .into_iter::<Value>()
        .map(|r| r.map_err(|e| e.to_string()));
    let header = records.next().ok_or(WAIT)??;
    if header["type"] != "session" || !header["id"].is_string() {
        return Err("Invalid Pi session header".into());
    }
    Ok(Snapshot {
        thread,
        header,
        entries: records.collect::<Result<_, _>>()?,
    })
}

impl Snapshot {
    pub(super) fn last_id(&self) -> Result<&str, String> {
        self.entries
            .last()
            .and_then(|e| e["id"].as_str())
            .ok_or_else(|| WAIT.into())
    }

    pub(super) fn branch(mut self, leaf: String) -> Result<Self, String> {
        let mut by_id = HashMap::new();
        for entry in self.entries {
            let key = entry["id"]
                .as_str()
                .ok_or("Missing Pi entry ID")?
                .to_owned();
            if by_id.insert(key, entry).is_some() {
                return Err("Duplicate Pi entry ID".into());
            }
        }
        let mut leaf = Some(leaf);
        let mut entries = Vec::new();
        while let Some(id) = leaf {
            let entry = by_id.remove(&id).ok_or("Broken Pi session ancestry")?;
            leaf = entry["parentId"].as_str().map(str::to_owned);
            entries.push(entry);
        }
        entries.reverse();
        let last_message = entries.iter().rev().find(|e| {
            e["type"] == "message"
                && matches!(
                    e["message"]["role"].as_str(),
                    Some("user" | "assistant" | "toolResult")
                )
        });
        if !last_message.is_some_and(|e| {
            e["message"]["role"] == "assistant"
                && !matches!(
                    e["message"]["stopReason"].as_str(),
                    Some("pending" | "toolUse")
                )
        }) {
            return Err(WAIT.into());
        }
        self.entries = entries;
        Ok(self)
    }
}

pub(super) fn publish(
    data: &Path,
    snapshot: Snapshot,
    revision: Value,
    title: String,
    mut messages: Vec<Value>,
) -> Result<Value, String> {
    if snapshot.revision() != revision {
        return Err(WAIT.into());
    }
    let expected = snapshot
        .entries
        .iter()
        .filter(|e| {
            e["type"] == "message"
                && matches!(e["message"]["role"].as_str(), Some("assistant" | "user"))
        })
        .map(|e| &e["id"]);
    if !expected.eq(messages.iter().map(|m| &m["id"])) {
        return Err("Incomplete clone history".into());
    }

    let id = uuid::Uuid::new_v4().to_string();
    let session_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now();
    let profile = profile_dir(data, &id)?;
    let thread_dir = get_thread_dir(data, &id);
    let sessions = profile.join("sessions");
    let file = sessions.join(format!("{session_id}.jsonl"));
    let source = &snapshot.thread;
    let cwd = source["metadata"]["agent"]["cwd"].as_str().unwrap_or("");
    let mut header = snapshot.header;
    header["id"] = json!(session_id);
    header["timestamp"] = json!(now.to_rfc3339());
    header["cwd"] = if cwd.is_empty() {
        json!(chat_workdir(data, &id)?)
    } else {
        json!(cwd)
    };
    header.as_object_mut().unwrap().remove("parentSession");
    let mut transcript = vec![header];
    transcript.extend(snapshot.entries);
    let mut metadata = json!({"kind":"agent","agent":{"cwd":cwd,"sessionFile": file}});
    for key in ["project", "agentAssistantOverride", "piContext"] {
        if let Some(value) = source["metadata"].get(key) {
            metadata[key] = value.clone();
        }
    }
    let updated = now.timestamp_millis() as f64 / 1000.0;
    let thread = json!({"id":id,"object":"thread","title":title,"updated":updated,"created":updated,"assistants":source["assistants"],"metadata":metadata});
    for message in &mut messages {
        message["thread_id"] = json!(id);
    }

    fs::create_dir(&thread_dir).map_err(|e| e.to_string())?;
    if let Err(e) = fs::create_dir(&profile) {
        let _ = fs::remove_dir(&thread_dir);
        return Err(e.to_string());
    }
    let result = (|| {
        fs::create_dir(&sessions).map_err(|e| e.to_string())?;
        write_messages_to_file(&transcript, &file)?;
        write_messages_to_file(&messages, &get_messages_path(data, &id))?;
        write_file(
            &get_thread_metadata_path(data, &id),
            &serde_json::to_vec(&thread).map_err(|e| e.to_string())?,
        )
    })();
    if let Err(e) = result {
        let _ = fs::remove_dir_all(&profile);
        let _ = fs::remove_dir_all(&thread_dir);
        return Err(e);
    }
    Ok(thread)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::threads::file_store::{list_messages, list_threads};
    use tempfile::TempDir;

    fn read(data: &Path, id: &str) -> Result<Snapshot, String> {
        let session = load(data, id)?;
        let leaf = session.last_id()?.to_owned();
        session.branch(leaf)
    }

    fn fixture(cwd: &str) -> (TempDir, PathBuf) {
        let root = TempDir::new().unwrap();
        let data = root.path();
        let sessions = profile_dir(data, "source").unwrap().join("sessions");
        fs::create_dir_all(&sessions).unwrap();
        let file = sessions.join("original.jsonl");
        write_messages_to_file(&[
            json!({"type":"session","version":3,"id":"original","cwd":"/original"}),
            json!({"type":"message","id":"u","parentId":null,"message":{"role":"user"}}),
            json!({"type":"message","id":"discard","parentId":"u","message":{"role":"assistant"}}),
            json!({"type":"message","id":"call","parentId":"u","message":{"role":"assistant","stopReason":"toolUse"}}),
            json!({"type":"message","id":"tool","parentId":"call","message":{"role":"toolResult","content":"readme"}}),
            json!({"type":"compaction","id":"compact","parentId":"tool","summary":"findings","firstKeptEntryId":"call"}),
            json!({"type":"message","id":"answer","parentId":"compact","message":{"role":"assistant","stopReason":"stop"}}),
        ],&file).unwrap();
        fs::create_dir_all(get_thread_dir(data, "source")).unwrap();
        let source = json!({"id":"source","title":"Research","metadata":{"kind":"agent","agent":{"cwd":cwd,"sessionFile":file},"project":{"id":"project"},"is_favorite":true,"piAllowed":["shell"]}});
        fs::write(get_thread_metadata_path(data, "source"), source.to_string()).unwrap();
        (root, file)
    }

    fn rows() -> Vec<Value> {
        ["u", "call", "answer"]
            .into_iter()
            .map(|id| json!({"id":id,"thread_id":"source"}))
            .collect()
    }

    #[test]
    fn honors_a_live_leaf_that_precedes_the_last_record() {
        let (root, _) = fixture("");
        let snapshot = load(root.path(), "source")
            .unwrap()
            .branch("discard".into())
            .unwrap();
        assert_eq!(snapshot.entries.len(), 2);
        assert_eq!(snapshot.revision(), json!(["original", "discard"]));
    }

    #[test]
    fn reopens_only_the_active_branch_and_keeps_each_copy_independent() {
        for cwd in ["", "/chosen"] {
            let (root, original_file) = fixture(cwd);
            let data = root.path();
            let original = fs::read(&original_file).unwrap();
            let snapshot = read(data, "source").unwrap();
            let revision = snapshot.revision();
            let copy = publish(data, snapshot, revision, "Copy".into(), rows()).unwrap();
            let id = copy["id"].as_str().unwrap();
            let reopened = read(data, id).unwrap();
            assert_ne!(reopened.header["id"], "original");
            assert_eq!(
                reopened.header["cwd"],
                if cwd.is_empty() {
                    json!(chat_workdir(data, id).unwrap())
                } else {
                    json!(cwd)
                }
            );
            assert_eq!(
                reopened
                    .entries
                    .iter()
                    .map(|e| e["id"].as_str().unwrap())
                    .collect::<Vec<_>>(),
                ["u", "call", "tool", "compact", "answer"]
            );
            assert_eq!(reopened.entries[3]["firstKeptEntryId"], "call");
            assert_eq!(copy["metadata"]["project"]["id"], "project");
            assert!(copy["metadata"].get("is_favorite").is_none());
            assert!(copy["metadata"].get("piAllowed").is_none());
            let messages = list_messages(data, id).unwrap();
            assert_eq!(messages.len(), 3);
            assert!(messages.iter().all(|m| m["thread_id"] == id));
            let clone_file = copy["metadata"]["agent"]["sessionFile"].as_str().unwrap();
            let mut records = vec![reopened.header];
            records.extend(reopened.entries);
            records.push(json!({"type":"message","id":"next","parentId":"answer","message":{"role":"assistant"}}));
            write_messages_to_file(&records, Path::new(clone_file)).unwrap();
            assert_eq!(fs::read(&original_file).unwrap(), original);
            fs::remove_dir_all(profile_dir(data, "source").unwrap()).unwrap();
            assert_eq!(
                read(data, id).unwrap().entries.last().unwrap()["id"],
                "next"
            );
        }
    }

    #[test]
    fn refuses_a_new_turn_a_stale_leaf_and_incomplete_ui_rows_before_publishing() {
        let (root, file) = fixture("");
        let data = root.path();
        let snapshot = read(data, "source").unwrap();
        let revision = snapshot.revision();
        assert!(publish(data, snapshot, revision.clone(), "Copy".into(), vec![]).is_err());
        use std::io::Write;
        let mut out = fs::OpenOptions::new().append(true).open(file).unwrap();
        writeln!(
            out,
            "{}",
            json!({"type":"message","id":"next","parentId":"answer","message":{"role":"user"}})
        )
        .unwrap();
        assert_eq!(read(data, "source").err().unwrap(), WAIT);
        writeln!(
            out,
            "{}",
            json!({"type":"message","id":"done","parentId":"next","message":{"role":"assistant"}})
        )
        .unwrap();
        assert_eq!(
            publish(
                data,
                read(data, "source").unwrap(),
                revision,
                "Copy".into(),
                rows()
            )
            .unwrap_err(),
            WAIT
        );
        assert_eq!(list_threads(data).unwrap().len(), 1);
    }

    #[test]
    fn failed_filesystem_write_leaves_no_visible_copy_or_new_session() {
        let (root, _) = fixture("");
        let data = root.path();
        let snapshot = read(data, "source").unwrap();
        let revision = snapshot.revision();
        // An unavailable profile root fails after the thread directory is reserved.
        fs::rename(data.join("pi-agent"), data.join("unmounted")).unwrap();
        assert!(publish(data, snapshot, revision, "Copy".into(), rows()).is_err());
        assert_eq!(fs::read_dir(data.join("threads")).unwrap().count(), 1);
        assert_eq!(list_threads(data).unwrap().len(), 1);
    }
}
