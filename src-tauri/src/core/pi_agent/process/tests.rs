use super::*;
use std::{io::BufRead, process::Stdio};
use tokio::io::AsyncBufReadExt;

// Run only this test in a child test harness so the process tree fixture
// uses the same executable on Unix and Windows.
#[test]
fn child_fixture() {
    let Ok(role) = std::env::var("ATOMIC_PI_TEST_CHILD") else {
        return;
    };
    match role.as_str() {
        "parent" => {
            let mut line = String::new();
            std::io::stdin().lock().read_line(&mut line).unwrap();
            // This fixture exits first to exercise cleanup of its surviving child.
            #[expect(clippy::zombie_processes)]
            let _worker = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "core::pi_agent::process::tests::child_fixture",
                    "--nocapture",
                ])
                .env("ATOMIC_PI_TEST_CHILD", "worker")
                .spawn()
                .unwrap();
            println!("spawned worker");
        }
        "worker" => std::thread::sleep(Duration::from_secs(12)),
        "stalled" => {
            eprintln!("stdin is open");
            std::thread::sleep(Duration::from_secs(12));
        }
        _ => panic!("unexpected fixture role"),
    }
}

fn fixture(role: &str) -> (Child, ChildTree) {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args([
        "--exact",
        "core::pi_agent::process::tests::child_fixture",
        "--nocapture",
    ])
    .env("ATOMIC_PI_TEST_CHILD", role)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped());
    if role == "stalled" {
        cmd.stderr(Stdio::piped());
    }
    ChildTree::spawn(&mut cmd).unwrap()
}

#[tokio::test]
async fn parent_exit_and_graceful_stop_close_descendant_pipes() {
    for stop in [false, true] {
        let (mut child, tree) = fixture("parent");
        let mut stdout = child.stdout.take().unwrap();
        let stdin = tokio::sync::Mutex::new(child.stdin.take());
        let (shutdown, mut stopping) = watch::channel(false);
        if stop {
            shutdown.send(true).unwrap();
        } else {
            stdin
                .lock()
                .await
                .as_mut()
                .unwrap()
                .write_all(b"run\n")
                .await
                .unwrap();
        }
        let status = supervise(&mut child, &stdin, &mut stopping, tree)
            .await
            .unwrap();
        assert!(status.success());
        let mut output = String::new();
        tokio::time::timeout(Duration::from_secs(3), stdout.read_to_string(&mut output))
            .await
            .expect("descendant kept stdout open")
            .unwrap();
        assert!(output.contains("spawned worker"), "{output}");
    }
}

#[tokio::test]
async fn stop_interrupts_a_writer_on_a_full_pipe() {
    let (mut child, tree) = fixture("stalled");
    let mut ready = BufReader::new(child.stderr.take().unwrap()).lines();
    let line = tokio::time::timeout(Duration::from_secs(10), ready.next_line())
        .await
        .expect("stalled fixture did not start")
        .unwrap();
    assert_eq!(line.as_deref(), Some("stdin is open"));
    let stdin = tokio::sync::Mutex::new(child.stdin.take());
    let mut writer = stdin.lock().await;
    let (shutdown, mut stopping) = watch::channel(false);
    let (write, status) = tokio::time::timeout(Duration::from_secs(5), async {
        // Fill any OS pipe capacity. Poll the writer before requesting shutdown.
        let mut input = tokio::io::repeat(0);
        tokio::join!(
            biased;
            tokio::io::copy(&mut input, writer.as_mut().unwrap()),
            async {
                shutdown.send(true).unwrap();
                supervise(&mut child, &stdin, &mut stopping, tree).await
            }
        )
    })
    .await
    .expect("full stdin blocked shutdown");
    // Closing a Windows job can report exit code zero. The stalled fixture
    // sleeps for 12 seconds, so collecting its status within five proves it stopped.
    status.expect("supervisor did not collect the child exit status");
    write.expect_err("writer should be released when the child stops reading");
}

#[cfg(unix)]
#[tokio::test]
async fn session_exit_stops_a_detached_bash_group_after_its_shell_exits() {
    let dir = tempfile::tempdir().unwrap();
    let mut owner = Command::new("/bin/sh");
    owner.args(["-c", "read line"]).stdin(Stdio::piped());
    let (mut child, tree) = ChildTree::spawn(&mut owner).unwrap();
    std::fs::write(
        dir.path().join("shell-guard.sh"),
        include_bytes!("../shell-guard.sh"),
    )
    .unwrap();
    let mut shell = Command::new("/bin/sh");
    shell
        .args([
            "-c",
            &format!("{}\nsleep 12 & echo ready", profile::SHELL_PREFIX),
        ])
        .env(
            "ATOMIC_PI_SHELL_LIFETIME",
            super::super::child_tree::shell_lifetime_path(tree.shell_lifetime_id().unwrap()),
        )
        .env("PI_CODING_AGENT_DIR", dir.path())
        .stdout(Stdio::piped());
    crate::core::process_tree::configure_process_tree(&mut shell);
    let mut shell = shell.spawn().unwrap();
    let mut output = BufReader::new(shell.stdout.take().unwrap()).lines();
    assert_eq!(output.next_line().await.unwrap().as_deref(), Some("ready"));
    assert!(shell.wait().await.unwrap().success());
    assert!(
        tokio::time::timeout(Duration::from_millis(100), output.next_line())
            .await
            .is_err()
    );
    let stdin = tokio::sync::Mutex::new(child.stdin.take());
    let (shutdown, mut stopping) = watch::channel(false);
    shutdown.send(true).unwrap();
    supervise(&mut child, &stdin, &mut stopping, tree)
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(Duration::from_secs(3), output.next_line())
            .await
            .expect("detached command kept stdout open")
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
async fn closing_rpc_releases_pending_calls_before_process_cleanup() {
    let (mut child, tree) = fixture("stalled");
    let (shutdown, mut stopping) = watch::channel(false);
    let (_finished_tx, finished) = watch::channel(false);
    let lifetime = CancellationToken::new();
    let session = Arc::new(Session {
        request: serde_json::from_value(json!({
            "threadId":"fixture","cwd":".","baseUrl":"http://localhost","model":"fixture","contextWindow":32768
        })).unwrap(),
        dispatch: None,
        connector_turn: Mutex::new(lifetime.child_token()),
        lifetime,
        connector_tasks: TaskTracker::new(),
        info: Mutex::new(Value::Null),
        channel: Mutex::new(Channel::new(|_| Ok(()))),
        stdin: tokio::sync::Mutex::new(child.stdin.take()),
        pending: Mutex::new(HashMap::new()),
        snapshot_gate: Default::default(),
        activity: Mutex::new(Activity { streaming: true, approvals: HashMap::new(), queue: None, last_used: Instant::now() }),
        shutdown, finished,
    });
    let polling = session.clone();
    let pending = tokio::spawn(async move {
        polling
            .call(json!({"type":"get_state"}), Duration::from_secs(30))
            .await
    });
    while session.pending.lock().unwrap().is_empty() {
        tokio::task::yield_now().await;
    }
    session.close_channel("fixture EOF");
    assert!(session.exited());
    let result = tokio::time::timeout(Duration::from_secs(1), pending)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result.unwrap_err(), "Agent session is closed");
    assert!(session.pending.lock().unwrap().is_empty());
    assert!(session
        .call(json!({"type":"prompt"}), Duration::from_secs(30))
        .await
        .is_err());
    supervise(&mut child, &session.stdin, &mut stopping, tree).await;
}
