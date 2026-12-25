use super::super::utils::get_data_dir;
use super::*;
use crate::core::threads::file_store::{list_messages, list_threads};
use tempfile::tempdir;

const ID: &str = "01234567-89ab-cdef-8123-456789abcdef";
const OTHER: &str = "11111111-2222-3333-4444-555555555555";

#[test]
fn agent_roots_follow_the_user_profile_and_session_overrides() {
    let home = Path::new("profile");
    assert_eq!(pi_sessions(home, |_| None), home.join(".pi/agent/sessions"));
    assert_eq!(
        copilot_sessions(home, |_| None),
        home.join(".copilot/session-state")
    );
    assert_eq!(
        pi_sessions(home, |key| (key == "PI_CODING_AGENT_DIR")
            .then(|| "~/pi".into())),
        home.join("pi/sessions")
    );
    assert_eq!(
        pi_sessions(home, |key| Some(format!("~/{key}"))),
        home.join("PI_CODING_AGENT_SESSION_DIR")
    );
    assert_eq!(
        copilot_sessions(home, |key| Some(format!("~/{key}"))),
        home.join("COPILOT_HOME/session-state")
    );
}

#[test]
fn pi_and_copilot_share_a_project_but_have_separate_resumable_chats() {
    let pi = tempdir().unwrap();
    let copilot = tempdir().unwrap();
    let data = tempdir().unwrap();
    fixture(
        &pi.path().join("--C-Work-Test--"),
        &format!("2026-10-10T09-00-00-000Z_{ID}"),
        &[
            json!({"type":"session","version":3,"id":ID,"cwd":r"\\?\C:\Work\Тест"}),
            json!({"type":"message","id":"a","parentId":null,"message":{"role":"user","content":"Question","timestamp":1234567890000_i64}}),
            json!({"type":"message","id":"b","parentId":"a","message":{"role":"assistant","content":"private discarded branch"}}),
            json!({"type":"message","id":"c","parentId":"a","message":{"role":"toolResult","content":"private command"}}),
            json!({"type":"message","id":"d","parentId":"c","message":{"role":"assistant","content":[
                {"type":"thinking","thinking":"private thought"},
                {"type":"text","text":"Reply"},
                {"type":"toolCall","arguments":"private args"}
            ]}}),
            json!({"type":"session_info","id":"e","parentId":"d","name":"Pi title"}),
        ],
    );
    let dir = copilot.path().join(ID);
    let events = fixture(
        &dir,
        "events",
        &[
            json!({"type":"session.start","data":{"context":{"cwd":"c:/work/тест"}}}),
            json!({"type":"user.message","data":{"source":"skill-test","content":"private skill"}}),
            json!({"type":"user.message","timestamp":"2009-02-13T23:31:30Z","data":{"content":"Question","transformedContent":"private model input"}}),
            json!({"type":"assistant.message_delta","data":{"deltaContent":"private fragment"}}),
            json!({"type":"assistant.message","agentId":"sub","data":{"content":"private subagent"}}),
            json!({"type":"assistant.message","data":{"content":"Reply","reasoningText":"private reasoning"}}),
            json!({"type":"user.message","checkpoint":true,"data":{"content":"private replay"}}),
            json!({"type":"session.title_changed","data":{"title":"Copilot title"}}),
        ],
    );
    let original = fs::read(&events).unwrap();
    fixture(
        &dir.join("subagents").join(OTHER),
        "events",
        &[json!({"type":"user.message","data":{"content":"private"}})],
    );
    fixture(
        &dir,
        "other",
        &[json!({"type":"user.message","data":{"content":"private"}})],
    );
    let mut keys = HashSet::new();
    for (source, root, prefix, name) in [
        (Source::Pi, pi.path(), "pi", "Pi title"),
        (Source::Copilot, copilot.path(), "copilot", "Copilot title"),
    ] {
        let mut listing = list(source, root, data.path()).unwrap();
        assert_eq!((listing.failed, listing.chats.len()), (0, 1));
        let chat = listing.chats.pop().unwrap();
        assert_eq!(chat.title, name);
        assert_eq!(chat.id, format!("agent-{prefix}-{ID}"));
        assert!(!chat.imported);
        keys.insert(chat.workspace.unwrap().key);
        let project = Project {
            id: "folder".into(),
            name: "Test".into(),
            updated_at: 1,
            workspace_path: None,
        };
        let result = import(
            source,
            root,
            data.path(),
            vec![chat.id.clone()],
            HashMap::from([(chat.id.clone(), project)]),
        )
        .unwrap();
        let thread = &result.threads[0];
        assert_eq!(thread["title"], name);
        assert_eq!(thread["metadata"]["importedFrom"], prefix);
        assert_eq!(thread["metadata"]["kind"], "agent");
        assert_eq!(thread["metadata"]["project"]["id"], "folder");
        assert_eq!(thread["metadata"]["agent"]["cwd"], "");
        let session =
            fs::read_to_string(thread["metadata"]["agent"]["sessionFile"].as_str().unwrap())
                .unwrap();
        assert_eq!(session.lines().count(), 3);
        assert!(!session.contains("private"));
        let rows = list_messages(data.path(), &chat.id).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["created_at"], 1234567890000_i64);
        assert_eq!(rows[0]["content"][0]["text"]["value"], "Question");
        assert_eq!(rows[1]["content"][0]["text"]["value"], "Reply");
        assert_eq!(
            import(source, root, data.path(), vec![chat.id], HashMap::new())
                .unwrap()
                .skipped,
            1
        );
    }
    assert_eq!(keys.len(), 1);
    assert_eq!(fs::read(events).unwrap(), original);
}

#[test]
fn copilot_reads_optional_workspace_metadata_without_requiring_it() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let dir = root.path().join(ID);
    fixture(
        &dir,
        "events",
        &[json!({"type":"user.message","data":{"content":"First"}})],
    );
    let path = dir.join("workspace.yaml");
    fs::write(&path, "cwd: 'C:\\Dev\\Example'\nsummary: Review code\n").unwrap();
    let preview = || {
        list(Source::Copilot, root.path(), data.path())
            .unwrap()
            .chats
            .pop()
            .unwrap()
    };
    assert_eq!(preview().workspace.unwrap().name, "Example");
    assert_eq!(preview().title, "Review code");
    fs::write(path, "cwd: [").unwrap();
    assert_eq!(preview().title, "First");
    assert!(preview().workspace.is_none());
}

#[test]
fn pi_custom_ids_and_linear_sessions_keep_only_the_selected_root() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    fixture(
        root.path(),
        "2026-12-22T11-00-00Z_custom_name",
        &[
            json!({"type":"session","version":3,"id":"custom_name"}),
            json!({"type":"message","id":"a","parentId":null,"message":{"role":"user","content":"Discard"}}),
            json!({"type":"message","id":"b","parentId":null,"message":{"role":"user","content":[{"type":"text","text":"New root"}]}}),
        ],
    );
    let chat = list(Source::Pi, root.path(), data.path())
        .unwrap()
        .chats
        .pop()
        .unwrap();
    assert_eq!(chat.title, "New root");
    assert!(!chat.id.contains("custom_name"));
    let file = fixture(
        root.path(),
        "old",
        &[
            json!({"type":"session","version":1,"id":ID}),
            json!({"type":"message","message":{"role":"user","content":"One"}}),
            json!({"type":"message","message":{"role":"assistant","content":"Two"}}),
        ],
    );
    assert_eq!(
        transcript::read(Source::Pi, &file, false, 0)
            .unwrap()
            .turns
            .len(),
        2
    );
}

fn fixture(dir: &Path, stem: &str, rows: &[Value]) -> PathBuf {
    fs::create_dir_all(dir).unwrap();
    let path = dir.join(format!("{stem}.jsonl"));
    write_messages_to_file(rows, &path).unwrap();
    path
}

#[test]
fn codex_imports_visible_turns_once_and_leaves_existing_threads_alone() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let dir = root.path().join("sessions/2026/10/22");
    let file = fixture(
        &dir,
        &format!("rollout-date-{ID}"),
        &[
            json!({"type":"session_meta","payload":{"source":"vscode","base_instructions":"private"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for the repo"}]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Question"}]}}),
            json!({"type":"event_msg","timestamp":"2026-01-01T00:00:00Z","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"Question"}]}}}),
            json!({"type":"response_item","payload":{"type":"reasoning","text":"private"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","command":"private"}}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Answer"}]}}),
            json!({"type":"event_msg","timestamp":"2026-01-01T00:00:01Z","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"Answer"}]}}}),
        ],
    );
    fixture(
        &dir,
        &format!("rollout-date-{OTHER}"),
        &[
            json!({"type":"session_meta","payload":{"source":{"subagent":{}}}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"private"}}),
        ],
    );
    fixture(
        root.path(),
        "session_index",
        &[json!({"id":ID,"thread_name":"Renamed chat"})],
    );
    let original = fs::read(&file).unwrap();
    let preview = || list(Source::Codex, root.path(), data.path()).unwrap().chats;
    let chats = preview();
    assert_eq!(chats.len(), 1);
    assert_eq!(chats[0].title, "Renamed chat");
    assert!(!chats[0].imported);
    assert!(!get_data_dir(data.path()).exists());
    let id = &chats[0].id;
    assert_eq!(id, &format!("agent-codex-{ID}"));
    let run = || {
        import(
            Source::Codex,
            root.path(),
            data.path(),
            vec![id.clone()],
            HashMap::new(),
        )
        .unwrap()
    };
    assert_eq!(run().threads.len(), 1);
    let thread = &list_threads(data.path()).unwrap()[0];
    assert_eq!(thread["metadata"]["kind"], "agent");
    assert!(!get_thread_dir(data.path(), &format!("codex-{ID}")).exists());
    assert_eq!(thread["created"], 1767225600);
    assert_eq!(thread["updated"], 1767225601);
    assert_eq!(thread["title"], "Renamed chat");
    let messages = list_messages(data.path(), id).unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0]["content"][0]["text"]["value"], "Question");
    assert_eq!(messages[1]["content"][0]["text"]["value"], "Answer");
    assert_eq!(messages[1]["created_at"], 1767225601000_i64);
    assert_eq!(messages[1]["thread_id"], *id);
    assert_eq!(messages[1]["role"], "assistant");
    assert!(preview()[0].imported);
    assert_eq!(run().skipped, 1);
    assert_eq!(list_messages(data.path(), id).unwrap(), messages);
    assert_eq!(fs::read(&file).unwrap(), original);
}

#[test]
fn imports_only_into_agent_and_preserves_a_legacy_chat() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let file = fixture(
        &root.path().join("project"),
        ID,
        &[
            json!({"type":"user","cwd":"/private-source","message":{"role":"user","content":"First"}}),
            json!({"type":"assistant","message":{"role":"assistant","content":[
                {"type":"tool_use","input":"private-tool"},
                {"type":"text","text":"Reply"}
            ]}}),
        ],
    );
    let original = fs::read(&file).unwrap();
    let preview = || {
        list(Source::Claude, root.path(), data.path())
            .unwrap()
            .chats
            .pop()
            .unwrap()
    };
    let run =
        |ids, projects| import(Source::Claude, root.path(), data.path(), ids, projects).unwrap();
    let legacy = format!("claude-{ID}");
    let legacy_dir = get_thread_dir(data.path(), &legacy);
    fs::create_dir_all(&legacy_dir).unwrap();
    let legacy_file = get_thread_metadata_path(data.path(), &legacy);
    let edited = json!({"id":legacy,"title":"Edited locally","metadata":{"importedFrom":"claude"}});
    write_json(&legacy_file, &edited, true).unwrap();
    let chat = preview();
    assert!(!chat.imported);
    let task = chat.id;
    assert_eq!(task, format!("agent-claude-{ID}"));
    let report = run(vec![legacy, task.clone(), task.clone()], HashMap::new());
    assert_eq!(
        (report.failed, report.skipped, report.threads.len()),
        (1, 1, 1)
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(legacy_file).unwrap()).unwrap(),
        edited
    );
    let metadata = &report.threads[0]["metadata"];
    assert_eq!(metadata["kind"], "agent");
    assert_eq!(metadata["agent"]["cwd"], "");
    assert!(metadata.get("piAllowed").is_none());
    let session = Path::new(metadata["agent"]["sessionFile"].as_str().unwrap());
    let jsonl = fs::read_to_string(session).unwrap();
    let entries: Vec<Value> = jsonl
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let rows = list_messages(data.path(), &task).unwrap();
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[0]["type"], "session");
    assert_eq!(entries[0]["version"], 3);
    assert_eq!(
        Path::new(entries[0]["cwd"].as_str().unwrap()),
        data.path().join("agent-workspace").join("chat").join(&task)
    );
    assert!(!jsonl.contains("private-"));
    assert!(entries[1]["parentId"].is_null());
    assert_eq!(entries[2]["parentId"], entries[1]["id"]);
    for (entry, row) in entries[1..].iter().zip(&rows) {
        assert_eq!(entry["id"], row["id"]);
        assert_eq!(entry["message"]["timestamp"], row["created_at"]);
        assert_eq!(entry["message"]["role"], row["role"]);
        assert_eq!(
            entry["message"]["content"][0]["text"],
            row["content"][0]["text"]["value"]
        );
    }
    assert!(preview().imported);
    let project = Project {
        id: "folder".into(),
        name: "Work".into(),
        updated_at: 1,
        workspace_path: None,
    };
    let result = run(vec![task.clone()], HashMap::from([(task.clone(), project)]));
    assert_eq!(result.organized, [task]);
    assert_eq!(fs::read_to_string(session).unwrap(), jsonl);
    assert_eq!(fs::read(file).unwrap(), original);
}

#[test]
fn archived_codex_supports_legacy_events_and_model_only_transcripts() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let dir = root.path().join("archived_sessions");
    fixture(
        &dir,
        &format!("rollout-{ID}"),
        &[
            json!({"type":"event_msg","payload":{"type":"user_message","message":"Repeat"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"Repeat"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"Done"}}),
        ],
    );
    fixture(
        &dir,
        &format!("rollout-{OTHER}"),
        &[
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>private"}]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Hello"}]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Hi"}]}}),
        ],
    );
    let report = import(
        Source::Codex,
        root.path(),
        data.path(),
        vec![format!("agent-codex-{ID}"), format!("agent-codex-{OTHER}")],
        HashMap::new(),
    )
    .unwrap();
    assert_eq!(report.threads.len(), 2);
    assert_eq!(report.threads[1]["title"], "Hello");
    assert_eq!(
        list_messages(data.path(), &format!("agent-codex-{ID}"))
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        list_messages(data.path(), &format!("agent-codex-{OTHER}"))
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn claude_ignores_nested_agents_tools_and_instructions_and_isolates_failures() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let dir = root.path().join("project");
    let user = json!({"type":"user","message":{"role":"user","content":"First\n question"}});
    fixture(
        &dir.join("session/subagents"),
        OTHER,
        std::slice::from_ref(&user),
    );
    fixture(
        &dir,
        ID,
        &[
            json!({"type":"user","isMeta":true,"message":{"role":"user","content":"private"}}),
            user.clone(),
            json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"thinking","thinking":"private"},{"type":"tool_use","input":"private"},{"type":"text","text":"Answer"}]}}),
            json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"private"}]}}),
            json!({"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":"private"}}),
        ],
    );
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        dir.join(format!("{ID}.jsonl")),
        dir.join(format!("{OTHER}.jsonl")),
    )
    .unwrap();
    let chats = list(Source::Claude, root.path(), data.path())
        .unwrap()
        .chats;
    assert_eq!(chats.len(), 1);
    assert_eq!(chats[0].title, "First question");
    let broken = fixture(&root.path().join("broken"), OTHER, &[user]);
    fs::write(
        &broken,
        format!("{}{{", fs::read_to_string(&broken).unwrap()),
    )
    .unwrap();
    let id = &chats[0].id;
    let report = import(
        Source::Claude,
        root.path(),
        data.path(),
        vec![
            format!("agent-claude-{OTHER}"),
            "../invalid".into(),
            id.clone(),
        ],
        HashMap::new(),
    )
    .unwrap();
    assert_eq!((report.threads.len(), report.failed), (1, 2));
    assert_eq!(list_threads(data.path()).unwrap().len(), 1);
    let messages = list_messages(data.path(), id).unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[1]["content"][0]["text"]["value"], "Answer");
    assert!(!format!("{messages:?}").contains("private"));
}

#[test]
fn resuming_with_a_new_codex_version_keeps_prior_turns() {
    let root = tempdir().unwrap();
    let file = fixture(
        root.path(),
        "session",
        &[
            json!({"type":"event_msg","payload":{"type":"task_started"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"Earlier"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"First reply"}}),
            json!({"type":"event_msg","payload":{"type":"task_started"}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"Later"}]}}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"Last reply"}]}}}),
        ],
    );
    let turns = transcript::read(Source::Codex, &file, false, 0)
        .unwrap()
        .turns;
    assert_eq!(
        turns.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(),
        ["Earlier", "First reply", "Later", "Last reply"]
    );
}

#[test]
fn projects_match_by_working_folder_across_agents_without_opening_the_folder() {
    let source = tempdir().unwrap();
    let data = tempdir().unwrap();
    let repo = source.path().join("work").join("api");
    fixture(
        &source.path().join("sessions"),
        &format!("rollout-{ID}"),
        &[
            json!({"type":"session_meta","payload":{"cwd":repo.join("src"), "runtime_workspace_roots":[repo]}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"First"}}),
        ],
    );
    let dir = source.path().join("projects");
    for (id, cwd) in [
        (ID, repo.clone()),
        (OTHER, source.path().join("other").join("api")),
    ] {
        fixture(
            &dir.join("project"),
            id,
            &[json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"Another chat"}})],
        );
    }
    let codex = list(Source::Codex, source.path(), data.path()).unwrap();
    let claude = list(Source::Claude, &dir, data.path()).unwrap();
    let workspace = codex.chats[0].workspace.as_ref().unwrap();
    assert_eq!(workspace.name, "api");
    assert_eq!(claude.chats.len(), 2);
    for chat in &claude.chats {
        let other = chat.workspace.as_ref().unwrap();
        assert_eq!(workspace.name, other.name);
        assert_eq!(
            workspace.key == other.key,
            chat.id == format!("agent-claude-{ID}")
        );
    }
    assert!(!repo.exists());
}

#[test]
fn windows_agent_histories_share_a_project_across_path_spellings() {
    let profile = tempdir().unwrap();
    let data = tempdir().unwrap();
    let codex = profile.path().join(".codex");
    let claude = profile.path().join(".claude/projects");
    let file = fixture(
        &codex.join("sessions/2026/12/22"),
        &format!("rollout-date-{ID}"),
        &[
            json!({"type":"session_meta","payload":{"cwd":r"\\?\C:\Users\Миша\My Project"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"First"}}),
        ],
    );
    let jsonl = fs::read_to_string(&file).unwrap().replace('\n', "\r\n");
    fs::write(file, format!("\u{feff}{jsonl}")).unwrap();
    fixture(
        &claude.join("C--Users-Миша-My-Project"),
        ID,
        &[
            json!({"type":"user","cwd":"c:/users/миша/my project/","message":{"role":"user","content":"Second"}}),
        ],
    );
    let mut keys = Vec::new();
    for (source, root) in [(Source::Codex, codex), (Source::Claude, claude)] {
        let mut listing = list(source, &root, data.path()).unwrap();
        let chat = listing.chats.pop().unwrap();
        let folder = chat.workspace.unwrap();
        assert_eq!(folder.name.to_lowercase(), "my project");
        assert_eq!(folder.path.to_lowercase(), r"c:\users\миша\my project");
        keys.push(folder.key);
        let result = import(
            source,
            &root,
            data.path(),
            vec![chat.id.clone()],
            HashMap::new(),
        )
        .unwrap();
        assert_eq!(result.threads.len(), 1);
        let messages = list_messages(data.path(), &chat.id).unwrap();
        assert_eq!(messages[0]["content"][0]["text"]["value"], chat.title);
    }
    assert_eq!(keys[0], keys[1]);
}

#[test]
fn windows_projects_exclude_roots_home_and_relative_paths() {
    let folder = |raw| transcript::windows_workspace(raw, Some(r"C:\Users\Alex"));
    for path in [
        r"C:\",
        r"\\server\share",
        r"\\?\C:\users\ALEX\",
        r"C:relative",
        r"C:\work\..\other",
        r"\work",
        r"\\.\pipe\test\folder",
    ] {
        assert!(folder(path).is_none(), "{path}");
    }
    let network = folder(r"\\?\UNC\Server\Share\Project").unwrap();
    assert_eq!(network.key, folder(r"\\server\share\project").unwrap().key);
    assert_ne!(network.key, folder(r"\\server\other\project").unwrap().key);
}

#[test]
fn import_assigns_projects_and_can_organize_an_existing_unfiled_snapshot_once() {
    let root = tempdir().unwrap();
    let data = tempdir().unwrap();
    let project = |name: &str| Project {
        id: "folder".into(),
        name: name.into(),
        updated_at: 123,
        workspace_path: None,
    };
    let old = format!("agent-claude-{ID}");
    let new = format!("agent-claude-{OTHER}");
    for id in [ID, OTHER] {
        fixture(
            &root.path().join("project"),
            id,
            &[json!({"type":"user","cwd":root.path(),"message":{"role":"user","content":"Hello"}})],
        );
    }
    let run =
        |ids, projects| import(Source::Claude, root.path(), data.path(), ids, projects).unwrap();
    run(vec![old.clone()], HashMap::new());
    let path = get_thread_metadata_path(data.path(), &old);
    let mut existing = list_threads(data.path()).unwrap().remove(0);
    existing["title"] = json!("Edited locally");
    existing["metadata"]["is_favorite"] = json!(true);
    write_json(&path, &existing, true).unwrap();
    let messages = list_messages(data.path(), &old).unwrap();
    let report = run(
        vec![old.clone(), new.clone()],
        HashMap::from([
            (old.clone(), project("Work")),
            (new.clone(), project("Work")),
        ]),
    );
    assert_eq!(report.organized, std::slice::from_ref(&old));
    assert_eq!(report.threads.len(), 1);
    let destination = json!(project("Work"));
    assert_eq!(report.threads[0]["metadata"]["project"], destination);
    assert_eq!(report.threads[0]["metadata"]["agent"]["cwd"], "");
    assert!(!report.threads[0]
        .to_string()
        .contains(&json!(root.path()).to_string()));
    assert_eq!(
        run(
            vec![old.clone()],
            HashMap::from([(old.clone(), project("Other"))])
        )
        .skipped,
        1
    );
    existing["metadata"]["project"] = destination;
    let saved: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    assert_eq!(saved, existing);
    assert_eq!(list_messages(data.path(), &old).unwrap(), messages);
}

#[test]
fn missing_and_unsafe_working_directories_do_not_create_projects() {
    let root = tempdir().unwrap();
    let mut paths = vec![
        Value::Null,
        json!("relative/path"),
        json!(root.path().join("../outside")),
    ];
    if let Some(home) = dirs::home_dir() {
        paths.push(json!(home));
    }
    for cwd in paths {
        let path = fixture(
            root.path(),
            "chat",
            &[
                json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"Still import me"}}),
            ],
        );
        let snapshot = transcript::read(Source::Claude, &path, true, 0).unwrap();
        assert!(snapshot.workspace.is_none());
        assert_eq!(snapshot.turns.len(), 1);
    }
}

fn destination(path: Option<String>) -> Project {
    serde_json::from_value(json!({
        "id":"folder", "name":"Work", "updated_at":1, "workspacePath":path
    }))
    .unwrap()
}

#[test]
fn confirmed_codex_root_is_used_by_the_chat_and_its_resumable_session() {
    let source = tempdir().unwrap();
    let data = tempdir().unwrap();
    let repo = source.path().canonicalize().unwrap().join("Work project");
    fs::create_dir(&repo).unwrap();
    fixture(
        &source.path().join("sessions"),
        &format!("rollout-{ID}"),
        &[
            json!({"type":"session_meta","payload":{"cwd":repo.join("src"), "runtime_workspace_roots":[repo]}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"First"}}),
        ],
    );
    let chat = list(Source::Codex, source.path(), data.path())
        .unwrap()
        .chats
        .pop()
        .unwrap();
    let id = chat.id;
    let project = destination(Some(chat.workspace.unwrap().path));
    let report = import(
        Source::Codex,
        source.path(),
        data.path(),
        vec![id.clone()],
        HashMap::from([(id.clone(), project)]),
    )
    .unwrap();
    let metadata = &report.threads[0]["metadata"];
    assert_eq!(report.linked[&id], workspace_root(&repo));
    assert_eq!(metadata["agent"]["cwd"], json!(repo));
    assert!(metadata["project"].get("workspacePath").is_none());
    let session = fs::read_to_string(metadata["agent"]["sessionFile"].as_str().unwrap()).unwrap();
    let header: Value = serde_json::from_str(session.lines().next().unwrap()).unwrap();
    assert_eq!(header["cwd"], json!(repo));
    assert_eq!(fs::read_dir(repo).unwrap().count(), 0);
}

#[test]
fn claude_can_link_a_filed_chat_once_without_replaying_messages_or_approvals() {
    let source = tempdir().unwrap();
    let data = tempdir().unwrap();
    let repo = source.path().canonicalize().unwrap().join("repo");
    fs::create_dir(&repo).unwrap();
    fixture(
        &source.path().join("project"),
        ID,
        &[json!({"type":"user","cwd":repo,"message":{"role":"user","content":"First"}})],
    );
    let id = format!("agent-claude-{ID}");
    let run = |path| {
        import(
            Source::Claude,
            source.path(),
            data.path(),
            vec![id.clone()],
            HashMap::from([(id.clone(), destination(path))]),
        )
        .unwrap()
    };
    let mut existing = run(None).threads.remove(0);
    let path = get_thread_metadata_path(data.path(), &id);
    existing["title"] = json!("Edited locally");
    existing["metadata"]["piAllowed"] = json!(["old permission"]);
    write_json(&path, &existing, true).unwrap();
    let session = existing["metadata"]["agent"]["sessionFile"]
        .as_str()
        .unwrap()
        .to_owned();
    let original = fs::read(&session).unwrap();
    let confirmed = transcript::project(repo.to_str().unwrap()).unwrap().path;
    let report = run(Some(confirmed.clone()));
    assert_eq!(report.organized, std::slice::from_ref(&id));
    assert_eq!(report.linked[&id], workspace_root(&repo));
    existing["metadata"]["agent"]["cwd"] = json!(repo);
    existing["metadata"]["piAllowed"] = json!([]);
    assert_eq!(list_threads(data.path()).unwrap(), [existing.clone()]);
    assert_eq!(fs::read(session).unwrap(), original);
    existing["metadata"]["agent"]["cwd"] = json!("manually selected");
    write_json(&path, &existing, true).unwrap();
    assert_eq!(run(Some(confirmed)).skipped, 1);
    assert_eq!(list_threads(data.path()).unwrap(), [existing]);
}

#[test]
fn missing_and_changed_directories_fall_back_without_creating_or_linking_folders() {
    let source = tempdir().unwrap();
    let data = tempdir().unwrap();
    let root = source.path().canonicalize().unwrap();
    let missing = root.join("missing");
    let mut projects = HashMap::new();
    for (id, cwd) in [(ID, &missing), (OTHER, &root)] {
        fixture(
            &root.join("project"),
            id,
            &[json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"First"}})],
        );
        let path = transcript::project(missing.to_str().unwrap()).unwrap().path;
        projects.insert(format!("agent-claude-{id}"), destination(Some(path)));
    }
    let report = import(
        Source::Claude,
        &root,
        data.path(),
        projects.keys().cloned().collect(),
        projects,
    )
    .unwrap();
    assert_eq!(report.unavailable, 2);
    assert!(report.linked.is_empty());
    assert_eq!(report.threads.len(), 2);
    for thread in report.threads {
        assert_eq!(thread["metadata"]["agent"]["cwd"], "");
    }
    assert!(!missing.exists());
}

#[cfg(unix)]
#[test]
fn an_alias_cannot_grant_access_to_another_directory() {
    let source = tempdir().unwrap();
    let alias = source.path().canonicalize().unwrap().join("alias");
    std::os::unix::fs::symlink(source.path(), &alias).unwrap();
    assert!(confirmed_root(&transcript::project(alias.to_str().unwrap()).unwrap()).is_none());
}

#[test]
fn confirmed_folder_cannot_override_a_secure_project() {
    let source = tempdir().unwrap();
    let data = tempdir().unwrap();
    let repo = source.path().canonicalize().unwrap();
    fixture(
        &repo.join("project"),
        ID,
        &[json!({"type":"user","cwd":repo,"message":{"role":"user","content":"First"}})],
    );
    fs::write(
        data.path().join("secure-environments.json"),
        json!({"version":1,"projects":{"folder":{"folders":[]}}}).to_string(),
    )
    .unwrap();
    let chat = list(Source::Claude, &repo, data.path())
        .unwrap()
        .chats
        .pop()
        .unwrap();
    let project = destination(Some(chat.workspace.unwrap().path));
    let report = import(
        Source::Claude,
        &repo,
        data.path(),
        vec![chat.id.clone()],
        HashMap::from([(chat.id, project)]),
    )
    .unwrap();
    assert_eq!(report.threads[0]["metadata"]["agent"]["cwd"], "");
    assert_eq!(report.unavailable, 1);
    assert!(report.linked.is_empty());
}
