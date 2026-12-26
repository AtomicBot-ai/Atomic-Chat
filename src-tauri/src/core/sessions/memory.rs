//! Resource readings are scoped to the core mirror. The webview cannot request arbitrary PIDs.
use std::collections::HashMap;

use super::{mirror::CoreSession, resolver_for};
use crate::core::state::AppState;
use tauri::{AppHandle, Runtime};

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelMemory {
    provider_name: String,
    model_id: String,
    bytes: u64,
    resident_bytes: Option<u64>,
    shared: bool,
}

type Measurements = HashMap<u32, (u64, Option<u64>)>;

#[cfg(target_os = "macos")]
fn measure(pids: &[u32]) -> Measurements {
    use std::mem::MaybeUninit;
    pids.iter()
        .filter_map(|&pid| {
            let mut info = MaybeUninit::<libc::rusage_info_v2>::uninit();
            // SAFETY: the buffer matches RUSAGE_INFO_V2 and is read only after success.
            let usage = unsafe {
                if libc::proc_pid_rusage(
                    pid.try_into().ok()?,
                    libc::RUSAGE_INFO_V2,
                    info.as_mut_ptr().cast(),
                ) != 0
                {
                    return None;
                }
                info.assume_init()
            };
            Some((pid, (usage.ri_phys_footprint, Some(usage.ri_resident_size))))
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn measure(pids: &[u32]) -> Measurements {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let mut system = System::new();
    let ids: Vec<_> = pids.iter().copied().map(Pid::from_u32).collect();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&ids),
        true,
        ProcessRefreshKind::nothing().with_memory(),
    );
    ids.into_iter()
        .filter_map(|pid| Some((pid.as_u32(), (system.process(pid)?.memory(), None))))
        .collect()
}

fn host_pid(session: &CoreSession) -> Option<u32> {
    session
        .pid
        .filter(|&pid| pid != 0 && session.execution.as_deref() != Some("container"))
}

fn readings(
    before: &[CoreSession],
    after: &[CoreSession],
    samples: Measurements,
) -> Vec<ModelMemory> {
    before
        .iter()
        .filter_map(|session| {
            let pid = host_pid(session)?;
            let &(bytes, resident_bytes) = samples.get(&pid)?;
            if bytes == 0 || !after.contains(session) {
                return None;
            }
            Some(ModelMemory {
                provider_name: session.provider.clone(),
                model_id: session.model_id.clone(),
                bytes,
                resident_bytes: resident_bytes.filter(|&value| value > 0),
                shared: before
                    .iter()
                    .any(|other| other != session && host_pid(other) == Some(pid)),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn model_process_memory<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<ModelMemory>, String> {
    let resolver = resolver_for(&app, &state);
    let sessions = resolver.local_sessions();
    let mut pids: Vec<_> = sessions.iter().filter_map(host_pid).collect();
    if pids.is_empty() {
        return Ok(Vec::new());
    }
    pids.sort_unstable();
    pids.dedup();
    tauri::async_runtime::spawn_blocking(move || {
        let samples = measure(&pids);
        readings(&sessions, &resolver.local_sessions(), samples)
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: &str, pid: Option<u32>) -> CoreSession {
        serde_json::from_value(serde_json::json!({"pid": pid, "port": 1, "model_id": id})).unwrap()
    }

    #[test]
    fn only_reports_measured_current_processes_and_labels_shared_totals() {
        let mut container = session("container", Some(7));
        container.execution = Some("container".into());
        let before = vec![
            session("a", Some(7)),
            session("b", Some(7)),
            session("missing", None),
            session("exited", Some(8)),
            session("denied", Some(9)),
            container,
            session("changed", Some(10)),
        ];
        let mut after = before.clone();
        after.last_mut().unwrap().pid = Some(11);
        let samples = HashMap::from([(7, (123, Some(456))), (9, (0, None)), (10, (100, None))]);
        let result = readings(&before, &after, samples);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].model_id, "a");
        assert_eq!(result[1].model_id, "b");
        assert!(result
            .iter()
            .all(|row| row.shared && row.bytes == 123 && row.resident_bytes == Some(456)));
    }
}
