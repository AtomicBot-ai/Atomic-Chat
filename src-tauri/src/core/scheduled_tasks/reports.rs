//! Keep report bodies out of the scheduler's regular polling and IPC payloads.
use super::{read_text, write_atomically, Book, Scheduler};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tauri::State;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialReport {
    pub thread_id: String,
    pub completed: i64,
    pub report: Report,
}

#[derive(Serialize, Deserialize)]
pub struct Report {
    text: String,
    files: Vec<Document>,
}

#[derive(Serialize, Deserialize)]
struct Document {
    name: String,
    content: String,
}

pub(super) type Snapshot = (String, Report);

fn report_path(book: &Path, run_id: &str) -> Result<PathBuf, String> {
    let id = Uuid::parse_str(run_id).map_err(|_| "Invalid report ID")?;
    Ok(book
        .with_file_name("scheduled-reports")
        .join(format!("{id}.json")))
}

impl Book {
    fn report_ids(&self) -> impl Iterator<Item = &str> {
        self.tasks
            .iter()
            .flat_map(|t| &t.runs)
            .filter(|r| r.has_report)
            .map(|r| r.id.as_str())
    }

    pub(super) fn expired_reports(&self, next: &Self) -> Vec<String> {
        let retained: HashSet<_> = next.report_ids().collect();
        self.report_ids()
            .filter(|id| !retained.contains(id))
            .map(String::from)
            .collect()
    }

    pub(super) fn commit(
        &mut self,
        path: &Path,
        snapshot: Option<Snapshot>,
        expired: Vec<String>,
    ) -> Result<(), String> {
        // Write the immutable body before publishing its run. Prune only after
        // the new book is durable, so a failed update preserves the old history.
        if let Some((id, report)) = snapshot {
            let body = serde_json::to_string(&report).map_err(|e| e.to_string())?;
            if let Err(error) = write_atomically(&report_path(path, &id)?, &body, true) {
                // A failed creation can be retried. A completed run may have
                // already changed files and must still release its claim.
                let Some(run) = self
                    .tasks
                    .iter_mut()
                    .flat_map(|t| &mut t.runs)
                    .find(|r| r.id == id && !r.original)
                else {
                    return Err(error);
                };
                run.has_report = false;
                run.error = Some(format!("Could not archive this report: {error}"));
            }
        }
        self.persist(path)?;
        for id in expired {
            if let Ok(file) = report_path(path, &id) {
                let _ = std::fs::remove_file(file);
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn scheduled_report(
    state: State<'_, Scheduler>,
    run_id: String,
) -> Result<Report, String> {
    let found = state
        .book
        .lock()
        .await
        .as_ref()
        .map_err(Clone::clone)?
        .report_ids()
        .any(|id| id == run_id);
    if !found {
        return Err("Report no longer available".into());
    }
    let path = report_path(&state.path, &run_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let body = read_text(&path)?.ok_or("Missing report")?;
        serde_json::from_str(&body).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::scheduled_tasks::{Change, Status};
    use serde_json::json;

    const DAY: i64 = 86_400_000;

    fn change(input: serde_json::Value) -> Change {
        serde_json::from_value(input).unwrap()
    }

    fn source(next: i64) -> Change {
        change(json!({
            "kind":"save","expectedNext":next,
            "draft":{"title":"Report","prompt":"Summarize","approvedPlan":"Read notes",
            "model":"ml","provider":"mlx","cwd":"/project","auto":false,"newChat":true,
            "notify":"off","schedule":{"frequency":"once","time":"00:00","date":"1970-01-02","zone":"UTC","interval":1,"weekdays":[]}},
            "initialReport":{"completed":0,"threadId":"source","report":{"text":"First",
            "files":[{"name":"report.md","content":"Original document"}]}}
        }))
    }

    #[test]
    fn original_and_new_versions_survive_pause_and_reload_until_deletion() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.json");
        let mut book = Book::load(&path).unwrap();
        assert!(book.apply(source(DAY + 1), 0).is_err());
        let snapshot = book.apply(source(DAY), 0).unwrap();
        book.commit(&path, snapshot, vec![]).unwrap();
        let task = &mut book.tasks[0];
        let id = task.id.clone();
        let original = report_path(&path, &task.runs[0].id).unwrap();
        assert!(task.runs[0].original);
        assert!(task.thread_id.is_none());
        assert!(task.last_result.is_none());
        task.tick(DAY).unwrap();
        let run = task.runs[0].id.clone();
        let latest = report_path(&path, &run).unwrap();
        book.apply(change(json!({"kind":"claim","runId":run})), DAY)
            .unwrap();
        let finish = || {
            change(json!({"kind":"progress","runId":run,"status":"completed",
            "report":{"text":"Second","files":[{"name":"report.md","content":"Updated document"}]}}))
        };
        let snapshot = book.apply(finish(), DAY).unwrap();
        assert!(book.apply(finish(), DAY).is_err());
        book.commit(&path, snapshot, vec![]).unwrap();
        book.apply(
            change(json!({"kind":"pause","taskId":id,"revision":1,"paused":true})),
            DAY,
        )
        .unwrap();
        book.persist(&path).unwrap();
        let saved = Book::load(&path).unwrap();
        assert_eq!(saved.report_ids().count(), 2);
        assert!(saved.tasks[0].last_result.is_none());
        assert!(read_text(&original)
            .unwrap()
            .unwrap()
            .contains("Original document"));
        assert!(read_text(&latest)
            .unwrap()
            .unwrap()
            .contains("Updated document"));
        assert!(!read_text(&path)
            .unwrap()
            .unwrap()
            .contains("Updated document"));
        book.apply(
            change(json!({"kind":"delete","taskId":id,"revision":2})),
            DAY,
        )
        .unwrap();
        book.commit(&path, None, saved.expired_reports(&book))
            .unwrap();
        assert!(!latest.exists() && !original.exists());
    }

    #[test]
    fn an_unwritable_archive_cannot_keep_a_finished_run_claimed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.json");
        std::fs::write(dir.path().join("scheduled-reports"), "blocked").unwrap();
        let mut book = Book::load(&path).unwrap();
        let mut create = source(DAY);
        if let Change::Save { initial_report, .. } = &mut create {
            *initial_report = None;
        }
        book.apply(create, 0).unwrap();
        let task = &mut book.tasks[0];
        task.tick(DAY).unwrap();
        let run = task.runs[0].id.clone();
        book.apply(change(json!({"kind":"claim","runId":run})), DAY)
            .unwrap();
        let snapshot = book
            .apply(
                change(json!({"kind":"progress","runId":run,"status":"completed",
            "report":{"text":"Finished","files":[]}})),
                DAY,
            )
            .unwrap();
        book.commit(&path, snapshot, vec![]).unwrap();
        let saved = Book::load(&path).unwrap();
        let finished = &saved.tasks[0].runs[0];
        assert_eq!(finished.status, Status::Completed);
        assert!(finished.error.is_some());
        assert!(!finished.has_report);
    }

    #[test]
    fn folder_retry_queues_a_single_manual_run_even_after_a_one_off_deadline() {
        let dir = tempfile::tempdir().unwrap();
        let mut book = Book::load(&dir.path().join("tasks.json")).unwrap();
        book.apply(source(DAY), 0).unwrap();
        let task = &mut book.tasks[0];
        task.tick(DAY).unwrap();
        let id = task.id.clone();
        let run = task.runs[0].id.clone();
        book.apply(change(json!({"kind":"claim","runId":run})), DAY)
            .unwrap();
        assert!(book
            .apply(
                change(json!({"kind":"progress","runId":run,"status":"failed",
            "folderUnavailable":true,"report":{"text":"Partial","files":[]}})),
                DAY
            )
            .unwrap()
            .is_none());
        let retry = || {
            change(
                json!({"kind":"retryFolder","taskId":id,"revision":1,"runId":run,"cwd":"/other"}),
            )
        };
        book.apply(retry(), DAY).unwrap();
        assert!(book.apply(retry(), DAY).is_err());
        let task = &book.tasks[0];
        assert_eq!(task.draft.cwd, "/other");
        assert_eq!(task.next, None);
        assert!(task.runs[0].manual);
        assert_eq!(task.runs[0].status, Status::Queued);
        assert_eq!(task.runs.len(), 3);
        assert!(!task.runs[1].has_report);
        assert!(task.runs[2].has_report);
    }
}
