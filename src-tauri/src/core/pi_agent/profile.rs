use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::core::filesystem::atomic_write::atomic_replace;
use crate::core::system::opencode_family::PROVIDER_ID;

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    pub thread_id: String,
    #[serde(default)]
    pub package_ids: Vec<uuid::Uuid>,
    #[serde(skip)]
    pub packages: Vec<super::packages::Installed>,
    pub cwd: PathBuf,
    pub session_file: Option<PathBuf>,
    pub base_url: String,
    pub api_key: Option<String>,
    pub model: String,
    pub context_window: u32,
    pub max_output_tokens: Option<u32>,
    #[serde(default)]
    pub vision: bool,
    #[serde(default)]
    pub plan_mode: bool,
    #[serde(default)]
    pub manual_compaction: bool,
    #[serde(default)]
    pub scheduled: bool,
    #[serde(default)]
    pub disable_skills: bool,
    #[serde(default)]
    pub muted_skills: Vec<String>,
    #[serde(default)]
    pub reasoning: bool,
    #[serde(default)]
    pub local_model: bool,
    pub thinking_level: Option<String>,
    #[serde(default)]
    pub thinking_level_map: std::collections::BTreeMap<String, Option<String>>,
    #[serde(default)]
    pub reasoning_fields: std::collections::BTreeMap<String, Value>,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub assistant_instructions: Option<String>,
    #[serde(default)]
    pub sampling: std::collections::BTreeMap<String, f64>,
    #[serde(skip)]
    pub project_id: Option<String>,
    #[serde(skip)]
    pub secure_project: bool,
    #[serde(default)]
    pub connectors: Vec<super::bridge::Connector>,
    #[serde(skip)]
    pub skills: Vec<super::bridge::Skill>,
}

impl StartRequest {
    fn atomic_deepseek(&self) -> bool {
        let id = self
            .model
            .strip_prefix("AtomicChat/")
            .unwrap_or(&self.model);
        self.local_model
            && self.provider == "atomic-engine"
            && (id.starts_with("DeepSeek-V4.1-Flash-") || id.starts_with("DeepSeek-V4_1-Flash-"))
    }

    pub fn restrict_plan_tools(&mut self) {
        if self.plan_mode {
            self.connectors.retain(|tool| {
                matches!(
                    tool.project_tool,
                    Some(
                        super::project::ProjectTool::ListFiles
                            | super::project::ProjectTool::ReadFile
                    )
                )
            });
        }
    }
}

pub fn profile_dir(data: &Path, thread: &str) -> Result<PathBuf, String> {
    if thread.is_empty()
        || thread.len() > 128
        || !thread
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("Invalid Agent thread identifier".into());
    }
    Ok(data.join("pi-agent").join(format!("thread-{thread}")))
}

fn models(request: &StartRequest) -> Result<Value, String> {
    let url = url::Url::parse(&request.base_url).map_err(|_| "Invalid Agent endpoint")?;
    if !matches!(url.scheme(), "http" | "https")
        || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Agent requires the app's loopback endpoint".into());
    }
    if request.context_window == 0 || request.model.trim().is_empty() {
        return Err("Agent requires a served model with a positive context window".into());
    }
    if request.context_window < 32768 && !request.atomic_deepseek() {
        return Err("Agent requires a served model with at least 32768 context tokens".into());
    }
    // Pi further clamps each request to the room left after the prompt and tools.
    let default_output = if request.local_model { 16_384 } else { 8_192 };
    let max_tokens = request
        .max_output_tokens
        .filter(|limit| *limit > 0)
        .unwrap_or(default_output)
        .min(request.context_window);
    let mut model = json!({
        "id": request.model, "reasoning": request.reasoning,
        "contextWindow": request.context_window, "maxTokens": max_tokens,
        "input": if request.vision { vec!["text","image"] } else { vec!["text"] }
    });
    if !request.thinking_level_map.is_empty() {
        model["thinkingLevelMap"] = json!(request.thinking_level_map);
    }
    if matches!(request.provider.as_str(), "strata" | "atomic-engine") {
        model["compat"] = json!({"supportsDeveloperRole": false, "maxTokensField": "max_tokens"});
    } else if request.local_model {
        model["compat"] = json!({"supportsDeveloperRole": false, "maxTokensField": "max_tokens",
            "supportsUsageInStreaming": true, "thinkingFormat":"chat-template",
            "chatTemplateKwargs":{"enable_thinking":{"$var":"thinking.enabled"}}});
    }
    // Atomic supplies the served provider's native effort fields through the extension.
    if !request.reasoning_fields.is_empty() {
        model["compat"]["supportsReasoningEffort"] = json!(false);
    }
    Ok(
        json!({"providers":{(PROVIDER_ID):{"api":"openai-completions","baseUrl":url.as_str().trim_end_matches('/'),
        "apiKey":"$ATOMIC_PI_API_KEY","models":[model]}}}),
    )
}

pub fn saved_context_window(bytes: &[u8]) -> Option<Value> {
    let profile: Value = serde_json::from_slice(bytes).ok()?;
    let model = &profile["providers"][PROVIDER_ID]["models"][0];
    let capacity = model["contextWindow"].as_u64().filter(|n| *n > 0)?;
    Some(
        json!({"type":"atomic_context_window","modelId":model["id"].as_str()?,"contextWindow":capacity}),
    )
}

pub const EXTENSION: &str = include_str!("extension/atomic-approval.ts");

pub fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = std::fs::write(&tmp, bytes).and_then(|()| atomic_replace(&tmp, path));
    if result.is_err() {
        let _ = std::fs::remove_file(tmp);
    }
    result.map_err(|e| e.to_string())
}

// Opening a temporary duplex descriptor prevents the read-only open from
// hanging if the host exits during launch. Only the host retains a writer.
pub(super) const SHELL_PREFIX: &str = r#"[ -p "$ATOMIC_PI_SHELL_LIFETIME" ] || exit 1
exec 8<>"$ATOMIC_PI_SHELL_LIFETIME" && exec 7<"$ATOMIC_PI_SHELL_LIFETIME" || exit 1
exec 8>&-
/bin/sh "$PI_CODING_AGENT_DIR/shell-guard.sh" "$$" </dev/null >/dev/null 2>&1 &
exec 7<&-"#;

pub(super) fn saved_session(
    sessions: &Path,
    file: Option<&Path>,
) -> Result<Option<PathBuf>, String> {
    Ok(match file {
        None => None,
        Some(file) => {
            let root = sessions.canonicalize().map_err(|e| e.to_string())?;
            if file.extension().and_then(|ext| ext.to_str()) != Some("jsonl")
                || file.parent().and_then(|p| p.canonicalize().ok()).as_ref() != Some(&root)
            {
                return Err("Saved pi session belongs to another thread".into());
            }
            match std::fs::symlink_metadata(file) {
                // pi first flushes the session when the assistant replies. A process may
                // have exited before that point, leaving an unused path in thread metadata.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Ok(meta) if meta.is_file() => Some(file.canonicalize().map_err(|e| e.to_string())?),
                _ => return Err("Saved pi session is unavailable".into()),
            }
        }
    })
}

pub fn prepare(dir: &Path, request: &StartRequest, shell: &str) -> Result<Option<PathBuf>, String> {
    let config = models(request)?;
    let sessions = dir.join("sessions");
    std::fs::create_dir_all(&sessions).map_err(|e| e.to_string())?;
    let resume = saved_session(&sessions, request.session_file.as_deref())?;
    // A resumed Pi transcript may restore the preceding turn's declared tools.
    // Apply the host's current selection both at startup and after session restore.
    let mut tools = vec![String::from("ask_user")];
    if !request.plan_mode && !request.scheduled {
        tools.push("schedule_task".into());
    }
    if !request.secure_project {
        let builtin = if request.plan_mode {
            vec!["read", "ls", "find", "grep"]
        } else {
            vec!["read", shell, "edit", "write", "ls"]
        };
        tools.extend(builtin.into_iter().map(str::to_owned));
    }
    tools.extend(
        request
            .connectors
            .iter()
            .map(super::bridge::Connector::alias),
    );
    let mut settings = json!({"defaultProvider":PROVIDER_ID,"defaultModel":request.model,
        "defaultTools":tools,"defaultProjectTrust":"never"});
    if request.manual_compaction {
        // Pi cuts at message boundaries. Keep the latest reply intact even
        // for short tasks. The next normal start restores automatic defaults.
        settings["compaction"] = json!({"keepRecentTokens": 1});
    }
    if cfg!(unix) && !request.secure_project {
        write_file(
            &dir.join("shell-guard.sh"),
            include_bytes!("shell-guard.sh"),
        )?;
        settings["shellCommandPrefix"] = SHELL_PREFIX.into();
    }
    let mut catalog = super::bridge::catalog(&request.skills, &request.connectors);
    catalog["assistantInstructions"] = json!(request.assistant_instructions);
    if request.local_model {
        let sampling: serde_json::Map<_, _> = request
            .sampling
            .iter()
            .filter(|(key, _)| {
                matches!(
                    key.as_str(),
                    "temperature"
                        | "top_p"
                        | "top_k"
                        | "min_p"
                        | "frequency_penalty"
                        | "presence_penalty"
                        | "repeat_penalty"
                )
            })
            .map(|(key, value)| (key.clone(), json!(value)))
            .collect();
        catalog["sampling"] = Value::Object(sampling);
    }
    catalog["reasoningFields"] = json!(request.reasoning_fields);
    if !request.plan_mode && !request.secure_project {
        catalog["packageDirectories"] = json!(request.packages.iter().filter(|p| p.extensions).map(|p| p.directory).collect::<Vec<_>>());
    }
    catalog["activeTools"] = json!(tools);
    catalog["planMode"] = json!(request.plan_mode);
    catalog["scheduled"] = json!(request.scheduled);
    catalog["secureProject"] = json!(request.secure_project);
    write_file(
        &dir.join("integrations.json"),
        &serde_json::to_vec(&catalog).map_err(|e| e.to_string())?,
    )?;
    write_file(&dir.join("models.json"), config.to_string().as_bytes())?;
    write_file(&dir.join("settings.json"), settings.to_string().as_bytes())?;
    write_file(
        &dir.join("questions.ts"),
        include_bytes!("extension/questions.ts"),
    )?;
    write_file(
        &dir.join("schedule.ts"),
        include_bytes!("extension/schedule.ts"),
    )?;
    write_file(&dir.join("atomic-approval.ts"), EXTENSION.as_bytes())?;
    Ok(resume)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_profiles_expose_only_the_saved_model_and_window() {
        let config = models(&request()).unwrap();
        assert_eq!(
            saved_context_window(&serde_json::to_vec(&config).unwrap()).unwrap(),
            json!({"type":"atomic_context_window","modelId":"tiny","contextWindow":32768})
        );
        assert_eq!(saved_context_window(b"{}"), None);
    }
    fn request() -> StartRequest {
        serde_json::from_value(json!({"threadId":"a","cwd":".","baseUrl":"http://127.0.0.1:1337/v1",
            "apiKey":"fixture","model":"tiny","contextWindow":32768,"vision":true,"localModel":true})).unwrap()
    }
    #[test]
    fn model_profile_keeps_credentials_in_the_environment() {
        let value = models(&request()).unwrap();
        let provider = &value["providers"]["atomic"];
        assert_eq!(provider["apiKey"], "$ATOMIC_PI_API_KEY");
        assert!(!value.to_string().contains("fixture"));
        assert_eq!(provider["models"][0]["input"], json!(["text", "image"]));
        assert_eq!(provider["models"][0]["maxTokens"], 16_384);
        let mut custom = request();
        custom.max_output_tokens = Some(28_000);
        assert_eq!(
            models(&custom).unwrap()["providers"][PROVIDER_ID]["models"][0]["maxTokens"],
            28_000
        );
        custom.max_output_tokens = Some(64_000);
        assert_eq!(
            models(&custom).unwrap()["providers"][PROVIDER_ID]["models"][0]["maxTokens"],
            32_768
        );
        let mut invalid = request();
        invalid.base_url = "https://example.com/v1".into();
        assert!(models(&invalid).is_err());
    }
    #[test]
    fn profile_keeps_the_model_effort_scale_and_provider_fields() {
        let dir = tempfile::tempdir().unwrap();
        let mut request = request();
        request.reasoning = true;
        request.thinking_level_map = [
            ("max".into(), Some("high".into())),
            ("minimal".into(), None),
        ]
        .into();
        request.reasoning_fields =
            [("medium".into(), json!({"reasoning_budget_tokens": 1024}))].into();
        prepare(dir.path(), &request, "bash").unwrap();
        let read = |name| {
            serde_json::from_slice::<Value>(&std::fs::read(dir.path().join(name)).unwrap()).unwrap()
        };
        assert_eq!(
            read("models.json")["providers"]["atomic"]["models"][0]["thinkingLevelMap"],
            json!({"max":"high","minimal":null})
        );
        assert_eq!(
            read("integrations.json")["reasoningFields"]["medium"]["reasoning_budget_tokens"],
            1024
        );
    }
    #[test]
    fn an_unflushed_session_may_restart_only_inside_its_own_profile() {
        let scratch = tempfile::tempdir().unwrap();
        let dir = profile_dir(scratch.path(), "first").unwrap();
        let mut request = request();
        prepare(&dir, &request, "bash").unwrap();
        request.session_file = Some(dir.join("sessions/unflushed.jsonl"));
        assert_eq!(prepare(&dir, &request, "bash").unwrap(), None);
        request.session_file = Some(scratch.path().join("unflushed.jsonl"));
        assert!(prepare(&dir, &request, "bash").is_err());
    }

    #[test]
    fn manual_compaction_does_not_change_automatic_retention() {
        let dir = tempfile::tempdir().unwrap();
        let mut manual = request();
        manual.manual_compaction = true;
        assert!(manual != request());
        let settings = || -> Value {
            serde_json::from_slice(&std::fs::read(dir.path().join("settings.json")).unwrap())
                .unwrap()
        };
        prepare(dir.path(), &manual, "bash").unwrap();
        assert_eq!(settings()["compaction"], json!({"keepRecentTokens": 1}));
        prepare(dir.path(), &request(), "bash").unwrap();
        assert!(settings().get("compaction").is_none());
    }

    #[test]
    fn ordinary_tasks_offer_workspace_tools_and_registered_connectors() {
        let dir = tempfile::tempdir().unwrap();
        let mut request = request();
        request.connectors = super::super::project::tools(false);
        for shell in ["bash", "powershell"] {
            let expected = json!([
                "ask_user",
                "schedule_task",
                "read",
                shell,
                "edit",
                "write",
                "ls",
                "atomic_project_list_files",
                "atomic_project_read_file"
            ]);
            prepare(dir.path(), &request, shell).unwrap();
            let read = |name| -> Value {
                serde_json::from_slice(&std::fs::read(dir.path().join(name)).unwrap()).unwrap()
            };
            assert_eq!(read("settings.json")["defaultTools"], expected);
            let catalog = read("integrations.json");
            let tools = catalog["tools"].as_array().unwrap();
            assert!(!tools.is_empty());
            assert_eq!(tools.len(), request.connectors.len());
        }
    }

    #[test]
    fn scheduled_sessions_cannot_propose_recursive_schedules() {
        let dir = tempfile::tempdir().unwrap();
        let mut req = request();
        req.scheduled = true;
        prepare(dir.path(), &req, "bash").unwrap();
        let catalog: Value = serde_json::from_slice(
            &std::fs::read(dir.path().join("integrations.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(catalog["scheduled"], true);
        for (file, key) in [
            ("settings.json", "defaultTools"),
            ("integrations.json", "activeTools"),
        ] {
            let config: Value =
                serde_json::from_slice(&std::fs::read(dir.path().join(file)).unwrap()).unwrap();
            let tools = config[key].as_array().unwrap();
            assert!(tools.contains(&json!("ask_user")));
            assert!(!tools.contains(&json!("schedule_task")));
        }
    }

    #[test]
    fn planning_catalog_only_includes_trusted_readers() {
        let scratch = tempfile::tempdir().unwrap();
        for secure in [false, true] {
            let mut request = request();
            request.plan_mode = true;
            request.secure_project = secure;
            request.connectors = super::super::project::tools(true);
            let mut external = request.connectors[0].clone();
            external.project_tool = None;
            request.connectors.push(external);
            request.restrict_plan_tools();
            prepare(scratch.path(), &request, "powershell").unwrap();
            let read = |name| -> Value {
                serde_json::from_slice(&std::fs::read(scratch.path().join(name)).unwrap()).unwrap()
            };
            let mut expected = vec!["ask_user"];
            if !secure {
                expected.extend(["read", "ls", "find", "grep"]);
            }
            expected.extend(["atomic_project_list_files", "atomic_project_read_file"]);
            assert_eq!(read("settings.json")["defaultTools"], json!(expected));
            let catalog = read("integrations.json");
            assert_eq!(catalog["activeTools"], json!(expected));
            assert_eq!(catalog["planMode"], true);
            assert_eq!(catalog["tools"].as_array().unwrap().len(), 2);
        }
    }

    #[test]
    fn secure_tasks_offer_only_host_tools_and_the_project_assistant() {
        let scratch = tempfile::tempdir().unwrap();
        let mut request = request();
        request.secure_project = true;
        request.connectors = super::super::project::tools(true);
        request.assistant_instructions = Some("Review project files".into());
        prepare(scratch.path(), &request, "bash").unwrap();
        let read = |name: &str| {
            serde_json::from_slice::<Value>(&std::fs::read(scratch.path().join(name)).unwrap())
                .unwrap()
        };
        assert_eq!(
            read("settings.json")["defaultTools"],
            json!([
                "ask_user",
                "schedule_task",
                "atomic_project_list_files",
                "atomic_project_read_file",
                "atomic_project_run_command"
            ])
        );
        let integrations = read("integrations.json");
        assert_eq!(integrations["secureProject"], true);
        assert_eq!(
            integrations["assistantInstructions"],
            "Review project files"
        );
    }

    #[test]
    fn deepseek_preserves_the_served_window_and_sampler_for_each_request() {
        let scratch = tempfile::tempdir().unwrap();
        let mut r = request();
        r.model = "AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ2_XXS".into();
        r.provider = "atomic-engine".into();
        r.context_window = 8192;
        r.sampling.insert("temperature".into(), 0.0);
        prepare(scratch.path(), &r, "bash").unwrap();
        let catalog: Value = serde_json::from_slice(
            &std::fs::read(scratch.path().join("integrations.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(catalog["sampling"], json!({"temperature":0.0}));
        assert_eq!(
            models(&r).unwrap()["providers"][PROVIDER_ID]["models"][0]["contextWindow"],
            8192
        );
        r.provider = "strata".into();
        assert!(models(&r).is_err());
    }

    #[test]
    fn only_local_model_requests_receive_the_sampling_controls() {
        let scratch = tempfile::tempdir().unwrap();
        let mut request = request();
        request.sampling = [
            ("temperature".into(), 0.0),
            ("top_k".into(), 40.0),
            ("stream".into(), 0.0),
        ]
        .into();
        let catalog = |r: &StartRequest| {
            prepare(scratch.path(), r, "bash").unwrap();
            serde_json::from_slice::<Value>(
                &std::fs::read(scratch.path().join("integrations.json")).unwrap(),
            )
            .unwrap()
        };
        for provider in ["llamacpp-upstream", "mlx", "strata"] {
            request.provider = provider.into();
            assert_eq!(
                catalog(&request)["sampling"],
                json!({"temperature":0.0,"top_k":40.0})
            );
        }
        request.local_model = false;
        assert!(catalog(&request).get("sampling").is_none());
    }

    #[test]
    fn thread_profiles_are_bounded_to_the_data_folder() {
        assert!(profile_dir(Path::new("data"), "../etc").is_err());
        assert_ne!(
            profile_dir(Path::new("data"), "a").unwrap(),
            profile_dir(Path::new("data"), "b").unwrap()
        );
    }
}
