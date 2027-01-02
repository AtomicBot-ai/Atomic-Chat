//! Check the configured Windows profile before starting services that write to it.
//! A disconnected drive should be reconnectable without switching profiles.
use std::{fs, io, path::Path};

fn check_store(folder: &Path) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let store = folder.join("store.json");
    match fs::OpenOptions::new().read(true).write(true).open(store) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            // Do not create an empty JSON file or truncate an existing store.
            let probe = folder.join(format!(".atomic-write-{}", uuid::Uuid::new_v4()));
            drop(fs::File::create_new(&probe)?);
            fs::remove_file(probe)
        }
        Err(error) => Err(error),
    }
}

pub(crate) fn prepare_profile(folder: &Path, mut retry: impl FnMut(&io::Error) -> bool) -> bool {
    while let Err(error) = check_store(folder) {
        if !retry(&error) {
            return false;
        }
    }
    true
}

#[cfg(windows)]
pub(crate) fn retry_profile(folder: &Path, error: &dyn std::fmt::Display) -> bool {
    use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
    let answer = MessageDialog::new()
        .set_level(MessageLevel::Error)
        .set_title("Atomic Chat cannot access its data folder")
        .set_description(format!(
            "{}\n\n{error}\n\nReconnect the drive or restore write access, then try again.",
            folder.display()
        ))
        .set_buttons(MessageButtons::OkCancelCustom(
            "Retry".into(),
            "Quit".into(),
        ))
        .show();
    answer == MessageDialogResult::Ok || answer == MessageDialogResult::Custom("Retry".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_launch_creates_the_folder_without_leaving_an_empty_store() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("new/profile");
        assert!(prepare_profile(&data, |_| panic!("unexpected failure")));
        assert_eq!(fs::read_dir(data).unwrap().count(), 0);
    }

    #[test]
    fn unavailable_drive_can_be_retried_or_cancelled_without_changing_profiles() {
        let root = tempfile::tempdir().unwrap();
        let drive = root.path().join("drive");
        let data = drive.join("profile");
        fs::write(&drive, "blocked").unwrap();
        assert!(!prepare_profile(&data, |_| false));
        assert_eq!(fs::read_to_string(&drive).unwrap(), "blocked");

        let store = data.join("store.json");
        assert!(prepare_profile(&data, |_| {
            fs::remove_file(&drive).unwrap();
            fs::create_dir_all(&data).unwrap();
            fs::write(&store, r#"{"version":"2.7.3"}"#).unwrap();
            true
        }));
        assert_eq!(fs::read_to_string(store).unwrap(), r#"{"version":"2.7.3"}"#);
    }

    #[test]
    fn a_directory_in_place_of_the_store_blocks_startup() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("store.json")).unwrap();
        assert!(!prepare_profile(root.path(), |_| false));
    }
}
