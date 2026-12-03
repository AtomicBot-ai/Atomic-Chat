use serde::Deserialize;
use std::{collections::HashMap, io::Read};

// Only deserialize the fields needed for the indicator. Session entries can
// include large tool results and images.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    parent_id: Option<String>,
    message: Option<Message>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    role: String,
    model: Option<String>,
    usage: Option<Usage>,
    stop_reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    total_tokens: Option<u64>,
}

pub(super) fn saved_tokens(reader: impl Read, model: &str) -> Option<u64> {
    let entries = serde_json::Deserializer::from_reader(reader).into_iter::<Entry>();
    let mut measurements = HashMap::new();
    let mut latest = None;
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) if error.is_eof() => break, // Incomplete final write.
            Err(_) => return None,
        };
        if entry.kind == "session" {
            continue;
        }
        // A branch inherits the last measurement of its parent, which need
        // not be the preceding line in the file.
        let inherited = entry
            .parent_id
            .and_then(|id| measurements.get(&id).copied());
        latest = match (entry.kind.as_str(), entry.message) {
            ("compaction" | "model_change" | "branch_summary" | "context_edit", _) => None,
            ("message", Some(m)) if m.role == "assistant" && m.model.as_deref() != Some(model) => {
                None
            }
            ("message", Some(m))
                if m.role == "assistant"
                    && !matches!(
                        m.stop_reason.as_deref(),
                        Some("error" | "aborted" | "pending")
                    ) =>
            {
                m.usage
                    .and_then(|u| u.total_tokens)
                    .filter(|n| *n > 0)
                    .or(inherited)
            }
            _ => inherited,
        };
        if let Some(tokens) = latest {
            measurements.insert(entry.id, tokens);
        }
    }
    latest
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_usage_from_the_active_branch_for_the_profile_model() {
        let history = concat!(
            r#"{"type":"session","version":3,"id":"session"}"#,
            "\n",
            r#"{"type":"message","id":"a","parentId":null,"message":{"role":"assistant","model":"m","usage":{"totalTokens":123}}}"#,
            "\n",
            r#"{"type":"message","id":"b","parentId":"a","message":{"role":"assistant","model":"m","usage":{"totalTokens":456}}}"#,
            "\n",
            r#"{"type":"message","id":"c","parentId":"a","message":{"role":"toolResult","content":"done"}}"#,
            "\n",
        );
        assert_eq!(saved_tokens(history.as_bytes(), "m"), Some(123));
        assert_eq!(saved_tokens(history.as_bytes(), "other"), None);
        for kind in [
            "compaction",
            "model_change",
            "context_edit",
            "branch_summary",
        ] {
            let history = format!(r#"{history}{{"type":"{kind}","id":"d","parentId":"c"}}"#);
            assert_eq!(saved_tokens(history.as_bytes(), "m"), None);
        }
    }
}
