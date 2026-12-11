use serde_json::Value;
use std::{
    collections::HashMap,
    future::Future,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

pub(super) type ProgressSink = Arc<dyn Fn(&Value) + Send + Sync>;
type Outcome = Result<(), String>;

struct Demand {
    job: String,
    report: ProgressSink,
}

#[derive(Default)]
struct TransferState {
    demand: Vec<Demand>,
    progress: Option<Value>,
}

pub(super) struct DraftWriter {
    pub(super) stop: CancellationToken,
    outcome: watch::Sender<Option<Outcome>>,
    state: Mutex<TransferState>,
}

impl DraftWriter {
    pub(super) fn report(&self, progress: Value) {
        let report = {
            let mut state = self.state.lock().unwrap();
            if progress.get("stage").is_none() {
                state.progress = Some(progress.clone());
            }
            state.demand.first().map(|demand| demand.report.clone())
        };
        if let Some(report) = report {
            report(&progress);
        }
    }

    async fn wait(&self) -> Outcome {
        let mut outcome = self.outcome.subscribe();
        let result = outcome
            .wait_for(Option::is_some)
            .await
            .map_err(|error| error.to_string())?
            .clone()
            .expect("ready draft outcome");
        result
    }
}

pub(super) struct DraftSubscription {
    transfer: Arc<DraftWriter>,
    job: String,
}

impl DraftSubscription {
    pub(super) fn reports_bytes(&self) -> bool {
        self.transfer
            .state
            .lock()
            .unwrap()
            .demand
            .first()
            .is_some_and(|entry| entry.job == self.job)
    }

    pub(super) async fn wait(self, stop: &CancellationToken) -> Outcome {
        tokio::select! {
            biased;
            _ = stop.cancelled() => Err("Splash draft subscription stopped.".into()),
            outcome = self.transfer.wait() => outcome,
        }
    }
}

impl Drop for DraftSubscription {
    fn drop(&mut self) {
        let next = {
            let mut state = self.transfer.state.lock().unwrap();
            let was_first = state
                .demand
                .first()
                .is_some_and(|entry| entry.job == self.job);
            state.demand.retain(|entry| entry.job != self.job);
            if state.demand.is_empty() {
                self.transfer.stop.cancel();
                return;
            }
            if !was_first {
                return;
            }
            state
                .progress
                .clone()
                .map(|progress| (state.demand[0].report.clone(), progress))
        };
        if let Some((report, progress)) = next {
            report(&progress);
        }
    }
}

#[derive(Default)]
pub(super) struct DraftPool {
    entries: Mutex<HashMap<PathBuf, Arc<DraftWriter>>>,
}

pub(super) fn draft_pool() -> &'static Arc<DraftPool> {
    static POOL: OnceLock<Arc<DraftPool>> = OnceLock::new();
    POOL.get_or_init(Arc::default)
}

impl DraftPool {
    pub(super) async fn subscribe<F, Fut>(
        self: &Arc<Self>,
        key: PathBuf,
        job: String,
        stop: &CancellationToken,
        report: ProgressSink,
        download: F,
    ) -> Result<DraftSubscription, String>
    where
        F: FnOnce(Arc<DraftWriter>) -> Fut,
        Fut: Future<Output = Outcome> + Send + 'static,
    {
        loop {
            if stop.is_cancelled() {
                return Err("Splash draft subscription stopped.".into());
            }
            let draining = {
                let mut entries = self.entries.lock().unwrap();
                match entries.get(&key) {
                    Some(transfer) => {
                        let mut state = transfer.state.lock().unwrap();
                        if !transfer.stop.is_cancelled() {
                            state.demand.push(Demand {
                                job: job.clone(),
                                report,
                            });
                            return Ok(DraftSubscription {
                                transfer: transfer.clone(),
                                job,
                            });
                        }
                        transfer.clone()
                    }
                    None => {
                        let (outcome, _) = watch::channel(None);
                        let transfer = Arc::new(DraftWriter {
                            stop: CancellationToken::new(),
                            outcome,
                            state: Mutex::new(TransferState {
                                demand: vec![Demand {
                                    job: job.clone(),
                                    report,
                                }],
                                progress: None,
                            }),
                        });
                        entries.insert(key.clone(), transfer.clone());
                        let pool = self.clone();
                        let writer = transfer.clone();
                        let worker = tokio::spawn(download(writer.clone()));
                        tokio::spawn(async move {
                            let result =
                                worker.await.unwrap_or_else(|error| Err(error.to_string()));
                            pool.entries.lock().unwrap().remove(&key);
                            writer.outcome.send_replace(Some(result));
                        });
                        return Ok(DraftSubscription { transfer, job });
                    }
                }
            };
            // The final consumer cancelled the old transfer. Its network and validation workers
            // must exit before a new writer can reopen the same partial files.
            tokio::select! {
                biased;
                _ = stop.cancelled() => return Err("Splash draft subscription stopped.".into()),
                _ = draining.wait() => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::sync::Notify;

    fn no_progress() -> ProgressSink {
        Arc::new(|_| {})
    }

    #[tokio::test]
    async fn cancelling_one_and_pausing_another_leave_the_shared_writer_running() {
        let pool = Arc::new(DraftPool::default());
        let dir = tempfile::tempdir().unwrap();
        let key = dir.path().to_path_buf();
        let writer_ready = Arc::new(Notify::new());
        let continue_write = Arc::new(Notify::new());
        let observations = Arc::new(Mutex::new(Vec::new()));
        let active = Arc::new(AtomicUsize::new(0));
        let user_cancel = CancellationToken::new();
        let user_pause = CancellationToken::new();
        let third_token = CancellationToken::new();

        let first = pool
            .subscribe(
                key.clone(),
                "cancelled".into(),
                &user_cancel,
                no_progress(),
                {
                    let ready = writer_ready.clone();
                    let finish = continue_write.clone();
                    let counter = active.clone();
                    let file = key.join("draft.partial");
                    move |writer| async move {
                        counter.fetch_add(1, Ordering::SeqCst);
                        tokio::fs::write(&file, b"partial").await.unwrap();
                        writer.report(json!({ "transferred": 7, "total": 8 }));
                        ready.notify_one();
                        tokio::select! {
                            _ = writer.stop.cancelled() => return Err("writer cancelled".into()),
                            _ = finish.notified() => {}
                        }
                        tokio::fs::write(&file, b"complete").await.unwrap();
                        writer.report(json!({ "transferred": 8, "total": 8 }));
                        Ok(())
                    }
                },
            )
            .await
            .unwrap();
        writer_ready.notified().await;
        let second = pool
            .subscribe(
                key.clone(),
                "paused".into(),
                &user_pause,
                no_progress(),
                |_| async { panic!("a second writer must not run") },
            )
            .await
            .unwrap();
        let third = pool
            .subscribe(
                key.clone(),
                "remaining".into(),
                &third_token,
                {
                    let observations = observations.clone();
                    Arc::new(move |progress| {
                        observations
                            .lock()
                            .unwrap()
                            .push(progress["transferred"].as_u64().unwrap());
                    })
                },
                |_| async { panic!("a third writer must not run") },
            )
            .await
            .unwrap();
        assert!(first.reports_bytes());
        assert!(!third.reports_bytes());
        user_cancel.cancel();
        assert!(first.wait(&user_cancel).await.is_err());
        assert!(second.reports_bytes());
        user_pause.cancel();
        assert!(second.wait(&user_pause).await.is_err());
        assert!(third.reports_bytes());
        assert_eq!(*observations.lock().unwrap(), vec![7]);
        assert_eq!(
            tokio::fs::read(key.join("draft.partial")).await.unwrap(),
            b"partial"
        );

        continue_write.notify_one();
        third.wait(&third_token).await.unwrap();
        assert_eq!(active.load(Ordering::SeqCst), 1);
        assert_eq!(*observations.lock().unwrap(), vec![7, 8]);
        assert_eq!(
            tokio::fs::read(key.join("draft.partial")).await.unwrap(),
            b"complete"
        );
    }

    #[tokio::test]
    async fn last_pause_cancels_the_writer_and_resume_waits_for_it_to_drain() {
        let pool = Arc::new(DraftPool::default());
        let dir = tempfile::tempdir().unwrap();
        let key = dir.path().to_path_buf();
        let old_stop = CancellationToken::new();
        let worker_saw_stop = Arc::new(Notify::new());
        let worker_can_exit = Arc::new(Notify::new());
        let first = pool
            .subscribe(key.clone(), "first".into(), &old_stop, no_progress(), {
                let saw_stop = worker_saw_stop.clone();
                let can_exit = worker_can_exit.clone();
                let file = key.join("draft.partial");
                move |writer| async move {
                    tokio::fs::write(file, b"partial").await.unwrap();
                    writer.stop.cancelled().await;
                    saw_stop.notify_one();
                    can_exit.notified().await;
                    Err("drained".into())
                }
            })
            .await
            .unwrap();
        old_stop.cancel();
        assert!(first.wait(&old_stop).await.is_err());
        worker_saw_stop.notified().await;

        let resume_stop = CancellationToken::new();
        let resume = pool.subscribe(
            key.clone(),
            "resumed".into(),
            &resume_stop,
            no_progress(),
            move |_| async move {
                let path = key.join("draft.partial");
                assert_eq!(tokio::fs::read(&path).await.unwrap(), b"partial");
                tokio::fs::write(path, b"complete").await.unwrap();
                Ok(())
            },
        );
        tokio::pin!(resume);
        assert!(futures::poll!(&mut resume).is_pending());
        worker_can_exit.notify_one();
        resume.await.unwrap().wait(&resume_stop).await.unwrap();
    }
}
