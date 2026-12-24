use super::{
    process,
    profile::{profile_dir, StartRequest},
};
use hyper::{
    service::{make_service_fn, service_fn},
    Body, Request, Response, Server,
};
use serde_json::{json, Value};
use std::{convert::Infallible, path::Path, time::Duration};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

async fn completion(request: Request<Body>) -> Result<Response<Body>, Infallible> {
    assert_eq!(request.uri().path(), "/custom/chat/completions");
    assert_eq!(request.headers()["authorization"], "Bearer fixture");
    let body = hyper::body::to_bytes(request.into_body()).await.unwrap();
    let chat: Value = serde_json::from_slice(&body).unwrap();
    if chat["model"] == "second" {
        assert!(
            chat.get("chat_template_kwargs").is_none(),
            "Strata uses its OpenAI transport"
        );
        assert!(chat["tools"]
            .as_array()
            .is_some_and(|tools| tools.iter().any(|tool| tool["function"]["name"] == "write")));
    }
    if let Some(model @ ("cut" | "cut-recover" | "limited" | "recover" | "empty")) =
        chat["model"].as_str()
    {
        assert_eq!(chat["max_tokens"], 16384);
        let continuation = chat["messages"].as_array().unwrap().last().unwrap()["content"]
            .to_string()
            .contains("Continue from the partial response");
        if continuation {
            assert!(
                chat["messages"].to_string().contains("Partial reasoning"),
                "the next request must receive the partial work"
            );
        }
        let delta = if model == "empty" {
            json!({})
        } else {
            json!({"reasoning_content":"Partial reasoning"})
        };
        let chunk =
            json!({"id":"local","choices":[{"index":0,"delta":delta,"finish_reason":null}]});
        let mut stream = format!("data: {chunk}\n\n");
        let recovered = continuation && matches!(model, "recover" | "cut-recover");
        if matches!(model, "limited" | "recover") || recovered {
            let reason = if recovered { "stop" } else { "length" };
            let delta = if recovered {
                json!({"content":"Finished"})
            } else {
                json!({})
            };
            let end = json!({"choices":[{"index":0,"delta":delta,"finish_reason":reason}]});
            stream.push_str(&format!("data: {end}\n\ndata: [DONE]\n\n"));
        }
        return Ok(Response::builder()
            .header("content-type", "text/event-stream")
            .body(Body::from(stream))
            .unwrap());
    }
    let messages = chat["messages"].as_array().unwrap();
    let last_message = messages.last().unwrap();
    let finished = last_message["role"] == "tool";
    let planning = chat["model"] == "planning";
    let plan_retry = planning
        && last_message["content"]
            .to_string()
            .contains("Planning is read-only");
    if planning {
        let prompt = messages.first().unwrap()["content"].to_string();
        assert!(
            prompt.contains("planning assistant"),
            "missing planning role"
        );
        assert!(prompt.contains("<proposed_plan>"), "missing plan format");
        let names: std::collections::BTreeSet<_> = chat["tools"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tool| tool["function"]["name"].as_str())
            .collect();
        if plan_retry {
            assert!(names.is_empty(), "the recovery request must be text-only");
        } else {
            assert_eq!(names, ["ask_user", "read", "find", "grep", "ls"].into());
        }
    }
    let (delta, reason) = if chat["model"] == "summary-fixture" {
        let content = &last_message["content"];
        let text = match content.as_str().or_else(|| content[0]["text"].as_str()) {
            Some("First fixture request") => "First fixture reply",
            Some("Latest fixture request") => "Latest fixture reply",
            Some("Continue fixture") => {
                let context = messages[..messages.len() - 1]
                    .iter()
                    .map(|message| message["content"].to_string())
                    .collect::<String>();
                assert!(context.contains("Saved fixture summary"));
                assert!(context.contains("Latest fixture reply"));
                assert!(!context.contains("First fixture request"));
                "Resumed fixture"
            }
            _ => "Saved fixture summary",
        };
        (json!({"role":"assistant","content":text}), "stop")
    } else if planning
        && !finished
        && last_message["content"]
            .to_string()
            .contains("Choose the platform")
    {
        (
            json!({"role":"assistant","tool_calls":[{"index":0,"id":"platform-choice","type":"function","function":{
                "name":"ask_user","arguments":json!({"questions":[{"question":"Which platform?", "options":["Desktop","Browser"]}]}).to_string()
            }}]}),
            "tool_calls",
        )
    } else if plan_retry || (planning && finished) {
        (
            json!({"role":"assistant","content":"<proposed_plan>\nReview the marker.\n</proposed_plan>"}),
            "stop",
        )
    } else if finished {
        (json!({"role":"assistant","content":"Finished"}), "stop")
    } else {
        (
            json!({"role":"assistant","tool_calls":[{"index":0,"id":"call-one","type":"function","function":{"name":"write","arguments":r#"{"path":"marker","content":"approved"}"#}}]}),
            if planning { "length" } else { "tool_calls" },
        )
    };
    let mut stream = String::new();
    for (delta, end) in [(delta, Value::Null), (json!({}), json!(reason))] {
        let chunk = json!({"id":"local","object":"chat.completion.chunk","created":1,"model":chat["model"],
            "choices":[{"index":0,"delta":delta,"finish_reason":end}]});
        stream.push_str(&format!("data: {chunk}\n\n"));
    }
    stream.push_str("data: [DONE]\n\n");
    Ok(Response::builder()
        .header("content-type", "text/event-stream")
        .body(Body::from(stream))
        .unwrap())
}

fn channel() -> (Channel<Value>, UnboundedReceiver<Value>) {
    let (sender, receiver) = unbounded_channel();
    (
        Channel::new(move |body| {
            if let InvokeResponseBody::Json(text) = body {
                let _ = sender.send(serde_json::from_str(&text).unwrap());
            }
            Ok(())
        }),
        receiver,
    )
}

async fn next(events: &mut UnboundedReceiver<Value>, kind: &str) -> Value {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let item = events.recv().await.expect("live pi channel");
            assert_ne!(item["type"], "exit", "{item}");
            if item["type"] == kind {
                return item;
            }
        }
    })
    .await
    .expect("expected RPC event")
}

#[tokio::test]
#[ignore = "requires the bundled Pi distribution and a loopback fixture server"]
async fn shipped_pi_compacts_a_short_task_and_resumes_with_the_summary() {
    let scratch = tempfile::tempdir().unwrap();
    let dir = profile_dir(scratch.path(), "fixture").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = Server::from_tcp(listener)
        .unwrap()
        .serve(make_service_fn(|_| async {
            Ok::<_, Infallible>(service_fn(completion))
        }));
    let http = tokio::spawn(server);
    let binary = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources/pi")
        .join(if cfg!(windows) { "pi.exe" } else { "pi" });
    let mut req: StartRequest = serde_json::from_value(json!({
        "threadId":"fixture","cwd":scratch.path(),"model":"summary-fixture",
        "baseUrl":format!("http://{address}/custom"),"localModel":true,
        "apiKey":"fixture","contextWindow":32768
    }))
    .unwrap();
    let timeout = Duration::from_secs(10);
    let (sink, mut events) = channel();
    let session = process::launch(binary.clone(), dir.clone(), req.clone(), sink, None)
        .await
        .unwrap();
    for message in ["First fixture request", "Latest fixture request"] {
        session
            .call(json!({"type":"prompt","message":message}), timeout)
            .await
            .unwrap();
        next(&mut events, "agent_settled").await;
    }
    req.session_file = Some(
        session.info.lock().unwrap()["sessionFile"]
            .as_str()
            .unwrap()
            .into(),
    );
    session.stop().await;

    req.manual_compaction = true;
    let (sink, _events) = channel();
    let manual = process::launch(binary.clone(), dir.clone(), req.clone(), sink, None)
        .await
        .unwrap();
    let result = manual
        .call(json!({"type":"compact"}), timeout)
        .await
        .unwrap();
    assert!(result["tokensBefore"].as_u64().unwrap() < 20_000);
    assert!(result["summary"]
        .as_str()
        .unwrap()
        .contains("Saved fixture summary"));
    manual.stop().await;

    req.manual_compaction = false;
    let (sink, mut events) = channel();
    let resumed = process::launch(binary, dir, req, sink, None).await.unwrap();
    resumed
        .call(
            json!({"type":"prompt","message":"Continue fixture"}),
            timeout,
        )
        .await
        .unwrap();
    next(&mut events, "agent_settled").await;
    let entries = resumed
        .call(json!({"type":"get_entries"}), timeout)
        .await
        .unwrap();
    let transcript = entries["entries"].as_array().unwrap();
    assert!(transcript.iter().any(|e| e["type"] == "compaction"));
    let reply = transcript
        .iter()
        .rev()
        .find(|e| e["message"]["role"] == "assistant")
        .unwrap();
    assert!(
        reply["message"]["content"]
            .to_string()
            .contains("Resumed fixture"),
        "{reply}"
    );
    resumed.stop().await;
    http.abort();
}

#[tokio::test]
#[ignore = "requires the downloaded standalone pi distribution"]
async fn shipped_pi_replays_approval_and_resumes_after_model_change() {
    let scratch = tempfile::tempdir().unwrap();
    let dir = profile_dir(scratch.path(), "fixture").unwrap();
    let workspace = scratch.path().join("work");
    std::fs::create_dir(&workspace).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = Server::from_tcp(listener)
        .unwrap()
        .serve(make_service_fn(|_| async {
            Ok::<_, Infallible>(service_fn(completion))
        }));
    let http = tokio::spawn(server);
    let binary = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources/pi")
        .join(if cfg!(windows) { "pi.exe" } else { "pi" });
    let mut req: StartRequest=serde_json::from_value(json!({"threadId":"fixture","cwd":workspace,"baseUrl":format!("http://{address}/custom"),"model":"first","localModel":true,"apiKey":"fixture","contextWindow":32768})).unwrap();
    let (sink, mut events) = channel();
    let session = process::launch(binary.clone(), dir.clone(), req.clone(), sink, None)
        .await
        .unwrap();
    let timeout = Duration::from_secs(10);
    let session_file = session.info.lock().unwrap()["sessionFile"]
        .as_str()
        .unwrap()
        .to_owned();
    let (a, b) = tokio::join!(
        session.call(json!({"type":"get_state"}), timeout),
        session.call(json!({"type":"get_commands"}), timeout)
    );
    assert_eq!(a.unwrap()["model"]["id"], "first");
    assert!(b.unwrap()["commands"].is_array());
    session
        .call(
            json!({"type":"prompt","message":"Write the marker"}),
            timeout,
        )
        .await
        .unwrap();
    let approval = next(&mut events, "extension_ui_request").await;
    assert_eq!(approval["method"], "select");
    assert!(session.idle_for().is_none());
    let (fresh, mut events) = channel();
    session.reconnect(fresh);
    assert_eq!(
        next(&mut events, "extension_ui_request").await["id"],
        approval["id"]
    );
    assert!(!workspace.join("marker").exists());
    session
        .respond(json!({"type":"extension_ui_response","id":approval["id"],"value":"Deny"}))
        .await
        .unwrap();
    assert_eq!(
        next(&mut events, "tool_execution_end").await["isError"],
        true
    );
    next(&mut events, "agent_settled").await;
    assert!(!workspace.join("marker").exists());
    session.stop().await;
    req.model = "second".into();
    req.provider = "strata".into();
    req.session_file = Some(session_file.clone().into());
    let mut planning = req.clone();
    planning.model = "planning".into();
    planning.plan_mode = true;
    let (sink, mut events) = channel();
    let planner = process::launch(binary.clone(), dir.clone(), planning, sink, None)
        .await
        .unwrap();
    planner
        .call(
            json!({"type":"prompt","message":"Plan the marker change"}),
            timeout,
        )
        .await
        .unwrap();
    next(&mut events, "agent_settled").await;
    assert!(!workspace.join("marker").exists());
    let history = planner
        .call(json!({"type":"get_entries"}), timeout)
        .await
        .unwrap();
    assert!(
        history["entries"].as_array().unwrap().iter().any(|entry| {
            entry["type"] == "custom_message" && entry["customType"] == "atomic-plan-as-text"
        }),
        "an unavailable write must be followed by the plan recovery request"
    );
    let last = &history["entries"]
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .find(|e| e["message"]["role"] == "assistant")
        .unwrap()["message"];
    assert_eq!(last["atomicPlanning"], true);
    assert!(last["content"].to_string().contains("Review the marker."));
    planner
        .call(
            json!({"type":"prompt","message":"Choose the platform"}),
            timeout,
        )
        .await
        .unwrap();
    let question = next(&mut events, "extension_ui_request").await;
    assert_eq!(question["title"], "atomic-chat-questions-v1");
    assert_eq!(question["method"], "input");
    let answers =
        json!([{"question":"Which platform?", "status":"answered", "answers":["Browser"]}]);
    planner
        .respond(
            json!({"type":"extension_ui_response","id":question["id"],"value":answers.to_string()}),
        )
        .await
        .unwrap();
    let result = next(&mut events, "tool_execution_end").await;
    assert_eq!(result["isError"], false);
    assert_eq!(
        serde_json::from_str::<Value>(result["result"]["content"][0]["text"].as_str().unwrap())
            .unwrap(),
        answers
    );
    next(&mut events, "agent_settled").await;
    planner.stop().await;
    let (fresh, mut events) = channel();
    let resumed = process::launch(binary.clone(), dir.clone(), req, fresh, None)
        .await
        .unwrap();
    assert_eq!(resumed.info.lock().unwrap()["sessionFile"], session_file);
    let entries = resumed
        .call(json!({"type":"get_entries"}), timeout)
        .await
        .unwrap();
    assert!(entries["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["message"]["role"] == "toolResult" && e["message"]["isError"] == true));
    resumed
        .call(json!({"type":"prompt","message":"Write it now"}), timeout)
        .await
        .unwrap();
    let approval = next(&mut events, "extension_ui_request").await;
    resumed
        .respond(json!({"type":"extension_ui_response","id":approval["id"],"value":"Allow"}))
        .await
        .unwrap();
    next(&mut events, "agent_settled").await;
    assert_eq!(
        std::fs::read_to_string(workspace.join("marker")).unwrap(),
        "approved"
    );
    resumed
        .call(
            json!({"type":"prompt","message":"Hold for approval"}),
            timeout,
        )
        .await
        .unwrap();
    next(&mut events, "extension_ui_request").await;
    resumed
        .call(json!({"type":"abort"}), timeout)
        .await
        .unwrap();
    next(&mut events, "agent_settled").await;
    assert!(resumed.idle_for().is_some());
    // Startup reaping verifies both the kernel start time and the executable before
    // terminating a child left behind by a previous instance of Atomic Chat.
    super::journal::reap(scratch.path(), &binary);
    tokio::time::timeout(timeout, async {
        while let Some(event) = events.recv().await {
            if event["type"] == "exit" {
                return;
            }
        }
        panic!("missing exit after orphan reaping");
    })
    .await
    .expect("orphaned group stopped");
    resumed.stop().await;
    assert!(!dir.join("process.json").exists());
    http.abort();
}

#[tokio::test]
#[ignore = "requires the bundled Pi distribution and a loopback fixture server"]
async fn shipped_pi_distinguishes_length_from_an_interrupted_reasoning_stream() {
    let scratch = tempfile::tempdir().unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = Server::from_tcp(listener)
        .unwrap()
        .serve(make_service_fn(|_| async {
            Ok::<_, Infallible>(service_fn(completion))
        }));
    let http = tokio::spawn(server);
    let binary = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources/pi")
        .join(if cfg!(windows) { "pi.exe" } else { "pi" });
    for (model, expected) in [
        ("limited", "length"),
        ("recover", "length"),
        ("cut", "error"),
        ("cut-recover", "error"),
        ("empty", "error"),
    ] {
        let req: StartRequest =
            serde_json::from_value(json!({"threadId":model,"cwd":scratch.path(),
            "baseUrl":format!("http://{address}/custom"),"model":model,"localModel":true,
            "apiKey":"fixture","contextWindow":65536,"reasoning":true}))
            .unwrap();
        let (sink, mut events) = channel();
        let session = process::launch(binary.clone(), scratch.path().join(model), req, sink, None)
            .await
            .unwrap();
        session
            .call(
                json!({"type":"prompt","message":"Think"}),
                Duration::from_secs(10),
            )
            .await
            .unwrap();
        let message = loop {
            let event = next(&mut events, "message_end").await;
            if event["message"]["role"] == "assistant" {
                break event["message"].clone();
            }
        };
        assert_eq!(message["stopReason"], expected, "{message}");
        if expected == "error" {
            assert_eq!(message["atomicLimits"]["outputLimit"], 16384);
        }
        next(&mut events, "agent_settled").await;
        let history = session
            .call(json!({"type":"get_entries"}), Duration::from_secs(10))
            .await
            .unwrap();
        let replies: Vec<_> = history["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| &entry["message"])
            .filter(|message| message["role"] == "assistant")
            .collect();
        if model == "empty" {
            assert_eq!(replies.len(), 1);
        } else {
            assert_eq!(
                replies.len(),
                2,
                "one bounded continuation for {model}: {history}"
            );
            assert_eq!(replies[0]["atomicContinue"], true);
            assert!(replies[1].get("atomicContinue").is_none());
            assert_eq!(
                replies[1]["stopReason"],
                if model.ends_with("recover") {
                    "stop"
                } else {
                    expected
                }
            );
        }
        assert_eq!(replies[0]["stopReason"], expected);
        assert_eq!(
            replies[0]["content"]
                .to_string()
                .contains("Partial reasoning"),
            model != "empty"
        );
        session.stop().await;
    }
    http.abort();
}
