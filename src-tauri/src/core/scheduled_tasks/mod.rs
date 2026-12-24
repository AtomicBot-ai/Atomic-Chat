//! One deadline owner per desktop profile. A webview requests a durable claim before
//! submitting to the shared Pi host. Never replay a claim after an ambiguous exit.
pub mod calendar;
pub mod reports;
use super::system::agent_files::{read_text, write_atomically};
use calendar::Schedule;
use chrono::Utc;
use reports::{InitialReport, Report, Snapshot};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::Mutex;
use uuid::Uuid;

const WEEK: i64 = 7 * 86_400_000;
const CHANGED: &str = "scheduled-tasks-changed";
fn id() -> String {
    Uuid::new_v4().to_string()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    title: String,
    prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    approved_plan: Option<String>,
    schedule: Schedule,
    model: String,
    provider: String,
    project_id: Option<String>,
    cwd: String,
    effort: Option<String>,
    auto: bool,
    new_chat: bool,
    notify: Notification,
    #[serde(default)]
    tools: bool,
    #[serde(default)]
    skills: bool,
    #[serde(default)]
    muted_skills: Vec<String>,
    #[serde(default)]
    muted_servers: Vec<String>,
    #[serde(default)]
    disabled_tools: Vec<String>,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Notification {
    All,
    Errors,
    Off,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    revision: u64,
    draft: Draft,
    paused: bool,
    next: Option<i64>,
    thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_result: Option<TaskResult>,
    runs: Vec<Run>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum TaskResult {
    Counter { value: i64 },
    Text { value: String },
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Queued,
    Running,
    Waiting,
    Completed,
    Failed,
    Interrupted,
    Missed,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    id: String,
    due: i64,
    manual: bool,
    status: Status,
    thread_id: Option<String>,
    error: Option<String>,
    finished: Option<i64>,
    #[serde(default)]
    original: bool,
    #[serde(default)]
    has_report: bool,
    #[serde(default)]
    folder_unavailable: bool,
}
impl Run {
    fn active(&self) -> bool {
        matches!(self.status, Status::Running | Status::Waiting)
    }
    fn pending(&self) -> bool {
        self.active() || self.status == Status::Queued
    }
}

impl Task {
    fn enqueue(&mut self, due: i64, manual: bool, status: Status) {
        self.runs.insert(
            0,
            Run {
                id: id(),
                due,
                manual,
                status,
                thread_id: None,
                error: None,
                finished: None,
                original: false,
                has_report: false,
                folder_unavailable: false,
            },
        );
        self.runs.truncate(100);
    }
    fn recover(&mut self, now: i64) -> Result<bool, String> {
        let expired = self
            .runs
            .first()
            .is_some_and(|r| r.status == Status::Queued && !r.manual && r.due < now - WEEK);
        if expired {
            self.runs[0].status = Status::Missed;
        }
        Ok(self.tick(now)? || expired)
    }
    fn tick(&mut self, now: i64) -> Result<bool, String> {
        let Some(mut due) = self.next.filter(|at| *at <= now && !self.paused) else {
            return Ok(false);
        };
        if self
            .runs
            .iter()
            .any(|r| r.active() || (r.manual && r.pending()))
        {
            return Ok(false);
        }
        // Replace an unclaimed occurrence after sleep rather than dispatching both.
        if self
            .runs
            .first()
            .is_some_and(|r| r.status == Status::Queued)
        {
            self.runs.remove(0);
        }
        let cutoff = now - WEEK;
        // Bound recovery work even if the machine has been off for years.
        if due < cutoff {
            self.next = self.draft.schedule.next(cutoff - 1)?;
            match self.next {
                Some(at) if at <= now => due = at,
                _ => {
                    self.enqueue(due, false, Status::Missed);
                    return Ok(true);
                }
            }
        }
        loop {
            self.next = self.draft.schedule.next(due)?;
            match self.next {
                Some(at) if at <= now => due = at,
                _ => break,
            }
        }
        self.enqueue(due, false, Status::Queued);
        Ok(true)
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Book {
    version: u8,
    tasks: Vec<Task>,
    // Track confirmed chat proposals even after deletion so a replay cannot recreate them.
    receipts: std::collections::BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Save {
        task_id: Option<String>,
        revision: Option<u64>,
        draft: Box<Draft>,
        reset_thread: Option<bool>,
        initial_report: Option<InitialReport>,
        expected_next: Option<i64>,
        receipt: Option<String>,
    },
    Pause {
        task_id: String,
        revision: u64,
        paused: bool,
        receipt: Option<String>,
    },
    Delete {
        task_id: String,
        revision: u64,
    },
    Run {
        task_id: String,
    },
    RetryFolder {
        task_id: String,
        revision: u64,
        run_id: String,
        cwd: String,
    },
    Claim {
        run_id: String,
    },
    Progress {
        run_id: String,
        status: Status,
        thread_id: Option<String>,
        error: Option<String>,
        result: Option<TaskResult>,
        report: Option<Report>,
        #[serde(default)]
        folder_unavailable: bool,
    },
}

impl Book {
    fn load(path: &std::path::Path) -> Result<Self, String> {
        let Some(raw) = read_text(path)? else {
            return Ok(Self {
                version: 1,
                tasks: vec![],
                receipts: Default::default(),
            });
        };
        let mut book: Self = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if book.version != 1 {
            return Err("Unsupported schedule version".into());
        }
        let mut dirty = false;
        for run in book
            .tasks
            .iter_mut()
            .flat_map(|t| t.runs.iter_mut())
            .filter(|r| r.active())
        {
            run.status = Status::Interrupted;
            run.finished = Some(Utc::now().timestamp_millis());
            dirty = true;
        }
        if dirty {
            book.persist(path)?
        }
        Ok(book)
    }
    fn persist(&self, path: &std::path::Path) -> Result<(), String> {
        write_atomically(
            path,
            &serde_json::to_string(self).map_err(|e| e.to_string())?,
            true,
        )
    }
    fn task(&mut self, task_id: &str, rev: Option<u64>) -> Result<&mut Task, String> {
        self.tasks
            .iter_mut()
            .find(|t| t.id == task_id && (rev.is_none() || rev == Some(t.revision)))
            .ok_or_else(|| "This task has changed. Reopen it and try again.".into())
    }
    fn apply(&mut self, change: Change, now: i64) -> Result<Option<Snapshot>, String> {
        let mut snapshot = None;
        let receipt = match &change {
            Change::Save { receipt, .. } | Change::Pause { receipt, .. } => receipt.clone(),
            _ => None,
        };
        if receipt
            .as_ref()
            .is_some_and(|r| self.receipts.contains_key(r))
        {
            return Err("This proposal has already been applied".into());
        }
        let target = match change {
            Change::Save {
                task_id,
                revision,
                draft,
                reset_thread,
                initial_report,
                expected_next,
                ..
            } => {
                let mut draft = *draft;
                if [&draft.title, &draft.prompt, &draft.model, &draft.provider]
                    .iter()
                    .any(|s| s.trim().is_empty())
                {
                    return Err("Title, instructions and model are required".into());
                }
                let next = draft.schedule.next(now)?.ok_or("Choose a future time")?;
                if expected_next.is_some_and(|expected| next != expected) {
                    return Err("The next run changed. Review the schedule again.".into());
                }
                if let Some(key) = task_id {
                    let t = self.task(&key, Some(revision.ok_or("Missing revision")?))?;
                    if t.runs.iter().any(Run::pending) {
                        return Err("Task is busy".into());
                    }
                    if reset_thread == Some(true)
                        || t.draft.new_chat != draft.new_chat
                        || t.draft.auto != draft.auto
                        || t.draft.project_id != draft.project_id
                        || t.draft.cwd != draft.cwd
                    {
                        t.thread_id = None;
                        t.last_result = None;
                    }
                    if t.draft.prompt != draft.prompt {
                        draft.approved_plan = None;
                        t.thread_id = None;
                        t.last_result = None;
                    }
                    t.draft = draft;
                    t.next = (!t.paused).then_some(next);
                    t.revision += 1;
                    key
                } else {
                    let key = id();
                    let mut task = Task {
                        id: key.clone(),
                        revision: 1,
                        draft,
                        next: Some(next),
                        paused: false,
                        thread_id: None,
                        last_result: None,
                        runs: vec![],
                    };
                    if let Some(source) = initial_report {
                        task.enqueue(source.completed, false, Status::Completed);
                        let run = &mut task.runs[0];
                        run.original = true;
                        run.finished = Some(source.completed);
                        run.thread_id = Some(source.thread_id);
                        run.has_report = true;
                        snapshot = Some((run.id.clone(), source.report));
                    }
                    self.tasks.push(task);
                    key
                }
            }
            Change::Delete { task_id, revision } => {
                if self
                    .task(&task_id, Some(revision))?
                    .runs
                    .iter()
                    .any(Run::active)
                {
                    return Err("Task is running".into());
                }
                self.tasks.retain(|t| t.id != task_id);
                task_id
            }
            Change::Pause {
                task_id,
                revision,
                paused,
                ..
            } => {
                let t = self.task(&task_id, Some(revision))?;
                t.paused = paused;
                t.runs.retain(|r| r.status != Status::Queued);
                t.next = if paused {
                    None
                } else {
                    Some(t.draft.schedule.next(now)?.ok_or("Choose a future time")?)
                };
                t.revision += 1;
                task_id
            }
            Change::Run { task_id } => {
                let t = self.task(&task_id, None)?;
                if t.runs.iter().any(Run::pending) {
                    return Err("Task is busy".into());
                }
                t.enqueue(now, true, Status::Queued);
                task_id
            }
            Change::RetryFolder {
                task_id,
                revision,
                run_id,
                cwd,
            } => {
                let t = self.task(&task_id, Some(revision))?;
                if cwd.trim().is_empty()
                    || !t.runs.first().is_some_and(|r| {
                        r.id == run_id && r.status == Status::Failed && r.folder_unavailable
                    })
                {
                    return Err("Reopen the failed task to retry.".into());
                }
                if t.draft.cwd != cwd {
                    t.draft.cwd = cwd;
                    t.thread_id = None;
                    t.last_result = None;
                }
                t.revision += 1;
                t.enqueue(now, true, Status::Queued);
                task_id
            }
            Change::Claim { run_id } => {
                if self.tasks.iter().flat_map(|t| &t.runs).any(Run::active) {
                    return Err("Queue is busy".into());
                }
                let run = self
                    .tasks
                    .iter_mut()
                    .flat_map(|t| &mut t.runs)
                    .find(|r| r.id == run_id && r.status == Status::Queued)
                    .ok_or("Run is no longer queued")?;
                run.status = Status::Running;
                return Ok(None);
            }
            Change::Progress {
                run_id,
                status,
                thread_id,
                error,
                result,
                report,
                folder_unavailable,
            } => {
                if !matches!(
                    status,
                    Status::Waiting
                        | Status::Running
                        | Status::Failed
                        | Status::Completed
                        | Status::Interrupted
                ) {
                    return Err("Invalid run status".into());
                }
                for t in &mut self.tasks {
                    if let Some(r) = t.runs.iter_mut().find(|r| r.id == run_id && r.active()) {
                        if let Some(thread) = thread_id {
                            if !t.draft.new_chat {
                                t.thread_id = Some(thread.clone());
                            }
                            r.thread_id = Some(thread);
                        }
                        r.status = status;
                        r.error = error;
                        r.folder_unavailable = status == Status::Failed && folder_unavailable;
                        // Commit state alongside completion. A failed, interrupted or
                        // duplicate run must never advance the previous checkpoint.
                        if status == Status::Completed {
                            if let Some(report) = report {
                                r.has_report = true;
                                snapshot = Some((run_id, report));
                            }
                            t.last_result = match result {
                                Some(TaskResult::Text { value }) if !t.draft.new_chat => {
                                    Some(TaskResult::Text {
                                        value: value.chars().take(2048).collect(),
                                    })
                                }
                                Some(counter @ TaskResult::Counter { .. }) => Some(counter),
                                _ => None,
                            };
                        }
                        if !r.active() {
                            r.finished = Some(now);
                        }
                        return Ok(snapshot);
                    }
                }
                return Err("Run is not active".into());
            }
        };
        if let Some(r) = receipt {
            self.receipts.insert(r, target);
        }
        Ok(snapshot)
    }
}

pub struct Scheduler {
    path: PathBuf,
    book: Mutex<Result<Book, String>>,
    pub keep_alive: std::sync::atomic::AtomicBool,
}

impl Scheduler {
    fn background(book: &Book) -> bool {
        book.tasks
            .iter()
            .any(|t| t.next.is_some() || t.runs.iter().any(Run::pending))
    }
    async fn update<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        change: Option<Change>,
    ) -> Result<Book, String> {
        let mut guard = self.book.lock().await;
        let book = guard.as_mut().map_err(|e| e.clone())?;
        let mut updated = book.clone();
        let now = Utc::now().timestamp_millis();
        let mut snapshot = None;
        let dirty = if let Some(c) = change {
            snapshot = updated.apply(c, now)?;
            true
        } else {
            let mut changed = false;
            for t in &mut updated.tasks {
                changed |= t.recover(now)?;
            }
            changed
        };
        if dirty {
            let path = self.path.clone();
            let expired = book.expired_reports(&updated);
            updated = tauri::async_runtime::spawn_blocking(move || {
                updated.commit(&path, snapshot, expired).map(|_| updated)
            })
            .await
            .map_err(|e| e.to_string())??;
            self.keep_alive.store(
                Self::background(&updated),
                std::sync::atomic::Ordering::Release,
            );
            *book = updated;
            let _ = app.emit(CHANGED, ());
        }
        Ok(book.clone())
    }
}

#[tauri::command]
pub async fn scheduled_tasks<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Scheduler>,
    change: Option<Change>,
) -> Result<Book, String> {
    if change.is_none() {
        return state.book.lock().await.clone();
    }
    state.update(&app, change).await
}

pub fn setup<R: Runtime>(app: &AppHandle<R>, data: &std::path::Path) {
    let path = data.join("pi-agent").join("scheduled-tasks.json");
    let book = Book::load(&path);
    let active = book.as_ref().is_ok_and(Scheduler::background);
    app.manage(Scheduler {
        path,
        book: Mutex::new(book),
        keep_alive: active.into(),
    });
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let state = handle.state::<Scheduler>();
            if state.keep_alive.load(std::sync::atomic::Ordering::Acquire) {
                match state.update(&handle, None).await {
                    Ok(book) if book.tasks.iter().any(|t| t.runs.iter().any(Run::pending)) => {
                        let _ = handle.emit("scheduled-tasks-ready", ());
                    }
                    Err(e) => log::warn!("Schedule tick failed: {e}"),
                    _ => {}
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const DAY: i64 = 86_400_000;
    fn create(freq: &str) -> Change {
        serde_json::from_value(json!({
            "kind":"save","receipt":"card",
            "draft":{"title":"Report","prompt":"Summarize","provider":"mlx","model":"tiny",
            "schedule":{"frequency":freq,"interval":1,"date":"1970-01-02","time":"00:00","zone":"UTC","weekdays":[]},
            "newChat":false,"auto":true,"cwd":"","notify":"all","tools":true,"skills":true}
        })).unwrap()
    }
    fn fixture(freq: &str) -> Book {
        let mut book = Book {
            version: 1,
            tasks: vec![],
            receipts: Default::default(),
        };
        book.apply(create(freq), 0).unwrap();
        book
    }
    #[test]
    fn only_latest_slot_is_claimable_after_sleep() {
        let mut b = fixture("daily");
        assert!(b.apply(create("daily"), 0).is_err());
        let t = &mut b.tasks[0];
        assert!(!t.tick(DAY - 1).unwrap());
        t.tick(DAY).unwrap();
        let stale = t.runs[0].id.clone();
        t.tick(32 * DAY).unwrap();
        assert_eq!(t.next, Some(33 * DAY));
        assert_eq!(t.runs.len(), 1);
        assert_eq!(t.runs[0].due, 32 * DAY);
        let run_id = t.runs[0].id.clone();
        assert!(b.apply(Change::Claim { run_id: stale }, 32 * DAY).is_err());
        b.apply(
            Change::Claim {
                run_id: run_id.clone(),
            },
            32 * DAY,
        )
        .unwrap();
        assert!(b.apply(Change::Claim { run_id }, 32 * DAY).is_err());
        assert!(!b.tasks[0].tick(33 * DAY).unwrap());
    }
    #[test]
    fn one_shot_respects_exact_seven_day_window() {
        for (now, status) in [
            (DAY + WEEK, Status::Queued),
            (DAY + WEEK + 1, Status::Missed),
        ] {
            let mut b = fixture("once");
            let t = &mut b.tasks[0];
            t.recover(now).unwrap();
            assert_eq!(t.runs[0].status, status);
            assert_eq!(t.next, None);
            assert!(!t.recover(now).unwrap());
        }
    }
    #[test]
    fn pause_discards_queue_and_resume_never_replays_paused_time() {
        let mut b = fixture("hourly");
        let task_id = b.tasks[0].id.clone();
        b.tasks[0].tick(DAY).unwrap();
        let pause = |revision, paused| Change::Pause {
            task_id: task_id.clone(),
            revision,
            paused,
            receipt: None,
        };
        b.apply(pause(1, true), DAY).unwrap();
        assert!(b.tasks[0].runs.is_empty());
        assert!(b.apply(pause(1, false), DAY).is_err());
        b.apply(pause(2, false), 2 * DAY).unwrap();
        assert_eq!(b.tasks[0].next, Some(2 * DAY + 3_600_000));
        b.apply(Change::Run { task_id }, 2 * DAY).unwrap();
        assert_eq!(b.tasks[0].next, Some(2 * DAY + 3_600_000));
    }
    #[test]
    fn only_a_successful_claim_advances_the_durable_result() {
        let mut book = fixture("hourly");
        let id = book.tasks[0].id.clone();
        let finish = |book: &mut Book, status, value| {
            book.apply(
                Change::Run {
                    task_id: id.clone(),
                },
                DAY,
            )
            .unwrap();
            let run_id = book.tasks[0].runs[0].id.clone();
            book.apply(
                Change::Claim {
                    run_id: run_id.clone(),
                },
                DAY,
            )
            .unwrap();
            let progress = || Change::Progress {
                run_id: run_id.clone(),
                status,
                thread_id: Some("thread".into()),
                error: None,
                result: Some(TaskResult::Counter { value }),
                report: None,
                folder_unavailable: false,
            };
            book.apply(progress(), DAY).unwrap();
            assert!(book.apply(progress(), DAY).is_err());
        };
        finish(&mut book, Status::Completed, 200);
        finish(&mut book, Status::Failed, 300);
        finish(&mut book, Status::Interrupted, 400);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.json");
        book.persist(&path).unwrap();
        let mut saved = Book::load(&path).unwrap();
        let expected = Some(TaskResult::Counter { value: 200 });
        assert_eq!(saved.tasks[0].last_result, expected);
        let mut draft = saved.tasks[0].draft.clone();
        let edit = |draft, revision| Change::Save {
            task_id: Some(id.clone()),
            revision: Some(revision),
            draft: Box::new(draft),
            reset_thread: None,
            initial_report: None,
            expected_next: None,
            receipt: None,
        };
        draft.title = "Renamed".into();
        saved.apply(edit(draft.clone(), 1), DAY).unwrap();
        assert_eq!(saved.tasks[0].last_result, expected);
        draft.prompt = "New instructions".into();
        saved.apply(edit(draft, 2), DAY).unwrap();
        assert_eq!(saved.tasks[0].last_result, None);
    }

    #[test]
    fn crash_recovery_keeps_thread_and_never_resubmits_claimed_prompt() {
        let mut b = fixture("once");
        b.tasks[0].tick(DAY).unwrap();
        let run_id = b.tasks[0].runs[0].id.clone();
        b.apply(
            Change::Claim {
                run_id: run_id.clone(),
            },
            DAY,
        )
        .unwrap();
        b.apply(
            Change::Progress {
                run_id,
                status: Status::Waiting,
                thread_id: Some("thread".into()),
                error: None,
                result: None,
                report: None,
                folder_unavailable: false,
            },
            DAY,
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.json");
        b.persist(&path).unwrap();
        let saved = Book::load(&path).unwrap();
        assert_eq!(saved.tasks[0].runs[0].status, Status::Interrupted);
        assert_eq!(saved.tasks[0].thread_id.as_deref(), Some("thread"));
        assert!(!Scheduler::background(&saved));
        std::fs::write(&path, "{").unwrap();
        assert!(Book::load(&path).is_err());
    }
}
