use std::io;
use tokio::process::{Child, Command};

use crate::core::process_tree::configure_process_tree;

/// Own the tree until the supervisor has observed pi's exit. Cleanup also
/// runs if startup fails between spawn and the RPC handshake.
pub(super) struct ChildTree {
    #[cfg(unix)]
    group: nix::unistd::Pid,
    #[cfg(unix)]
    shells: ShellLifetime,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

impl ChildTree {
    pub fn spawn(command: &mut Command) -> io::Result<(Child, Self)> {
        configure_process_tree(command);
        #[cfg(unix)]
        let shells = ShellLifetime::new()?;
        #[cfg(unix)]
        command.env("ATOMIC_PI_SHELL_LIFETIME", &shells.path);
        let child = command.kill_on_drop(true).spawn()?;
        #[cfg(windows)]
        let job = windows_job(&child)?;
        let tree = Self {
            #[cfg(unix)]
            group: nix::unistd::Pid::from_raw(child.id().expect("new child") as i32),
            #[cfg(unix)]
            shells,
            #[cfg(windows)]
            _job: job,
        };
        Ok((child, tree))
    }

    pub fn shell_lifetime_id(&self) -> Option<uuid::Uuid> {
        #[cfg(unix)]
        {
            Some(self.shells.id)
        }
        #[cfg(windows)]
        {
            None
        }
    }
}

#[cfg(unix)]
impl Drop for ChildTree {
    fn drop(&mut self) {
        use nix::sys::signal::{killpg, Signal};
        let _ = killpg(self.group, Signal::SIGKILL);
    }
}

#[cfg(unix)]
struct ShellLifetime {
    id: uuid::Uuid,
    path: std::path::PathBuf,
    _writer: std::fs::File,
}

#[cfg(unix)]
impl ShellLifetime {
    fn new() -> io::Result<Self> {
        use nix::{sys::stat::Mode, unistd::mkfifo};
        let id = uuid::Uuid::new_v4();
        let path = shell_lifetime_path(id);
        mkfifo(&path, Mode::S_IRUSR | Mode::S_IWUSR)?;
        match std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
        {
            Ok(writer) => Ok(Self {
                id,
                path,
                _writer: writer,
            }),
            Err(error) => {
                let _ = std::fs::remove_file(path);
                Err(error)
            }
        }
    }
}

#[cfg(unix)]
pub(super) fn shell_lifetime_path(id: uuid::Uuid) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("atomic-pi-{id}.fifo"))
}

#[cfg(unix)]
impl Drop for ShellLifetime {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

#[cfg(windows)]
fn windows_job(child: &Child) -> io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;

    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // The host owns the only (non-inheritable) job handle. Assign before
    // accepting any RPC commands which can launch tools.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(job.as_raw_handle(), child.raw_handle().expect("new child"))
                == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}
