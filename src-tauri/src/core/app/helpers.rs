use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
};

#[cfg(unix)]
type FileId = (u64, u64);

#[cfg(unix)]
fn hard_link_id(path: &Path) -> io::Result<Option<FileId>> {
    use std::os::unix::fs::MetadataExt;
    let info = fs::metadata(path)?;
    Ok((info.nlink() > 1).then(|| (info.dev(), info.ino())))
}

#[cfg(windows)]
type FileId = (u64, [u8; 16]);

#[cfg(windows)]
fn hard_link_id(path: &Path) -> io::Result<Option<FileId>> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileIdInfo, FileStandardInfo, GetFileInformationByHandleEx, FILE_ID_INFO,
        FILE_STANDARD_INFO,
    };

    let file = fs::File::open(path)?;
    let mut info = FILE_STANDARD_INFO::default();
    // SAFETY: the handle stays open and each writable buffer matches its information class.
    unsafe {
        if GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileStandardInfo,
            std::ptr::addr_of_mut!(info).cast(),
            std::mem::size_of_val(&info) as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        if info.NumberOfLinks < 2 {
            return Ok(None);
        }
        // ReFS uses a 128-bit file ID. A truncated file index can join unrelated files.
        let mut id = FILE_ID_INFO::default();
        if GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileIdInfo,
            std::ptr::addr_of_mut!(id).cast(),
            std::mem::size_of_val(&id) as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(Some((id.VolumeSerialNumber, id.FileId.Identifier)))
    }
}

fn check_destination(path: &Path, directory: bool) -> io::Result<()> {
    let info = match fs::symlink_metadata(path) {
        Ok(info) => info,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    #[cfg(windows)]
    let redirected = {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    };
    #[cfg(unix)]
    let redirected = info.is_symlink();
    if redirected || (directory && !info.is_dir()) || (!directory && !info.is_file()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("Unsafe data folder destination: {path:?}"),
        ));
    }
    Ok(())
}

/// A pre-existing destination can itself be a hard link into the old data folder or
/// to an unrelated file. Publish a fresh entry instead of truncating that inode.
fn copy_file(
    src: &Path,
    dst: &Path,
    first: Option<&Path>,
    before_publish: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let temp = dst.with_file_name(format!(".atomic-copy-{}", uuid::Uuid::new_v4()));
    let copied = if let Some(first) = first {
        // A second independent copy would make the relocated Muse weights unusable.
        fs::hard_link(first, &temp).map_err(|e| {
            io::Error::new(
                e.kind(),
                format!("Cannot preserve hard link at {dst:?}: {e}"),
            )
        })?;
        Ok(())
    } else {
        fs::copy(src, &temp).map(|_| ())
    };
    if let Err(e) = copied
        .and_then(|_| before_publish())
        .and_then(|_| fs::rename(&temp, dst))
    {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    Ok(())
}

const MUSE_NAMES: [&str; 3] = [
    "Muse-Glimmer-1.5-30B-IQ4_XS.gguf",
    "Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS.gguf",
    ".atomic-muse-repeat/Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS.gguf",
];

// A Muse alias is owned only while it names the same regular file as model.gguf.
// An independent file, even one containing the same bytes, must never be replaced.
fn muse_link_id(dir: &Path, name: &str) -> io::Result<Option<FileId>> {
    let alias = dir.join(name);
    if let Some(parent) = alias.parent().filter(|p| *p != dir) {
        check_destination(parent, true)?;
    }
    check_destination(&alias, false)?;
    if !alias.try_exists()? {
        return Ok(None);
    }
    let model = dir.join("model.gguf");
    check_destination(&model, false)?;
    if model.try_exists()? {
        if let Some(id) = hard_link_id(&model)? {
            if hard_link_id(&alias)? == Some(id) {
                return Ok(Some(id));
            }
        }
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("Conflicting Muse weights at {alias:?}. Check the model or choose an empty data folder."),
    ))
}

#[derive(PartialEq)]
struct MuseAlias {
    name: &'static str,
    incoming: Option<FileId>,
    old: Option<FileId>,
}

impl MuseAlias {
    fn inspect(src: &Path, dst: &Path, name: &'static str) -> io::Result<Self> {
        Ok(Self {
            name,
            incoming: muse_link_id(src, name)?,
            old: muse_link_id(dst, name)?,
        })
    }

    fn changed(&self) -> io::Error {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("Muse link changed during relocation: {}", self.name),
        )
    }
}

// Staging can take minutes. Verify the whole group before touching any old name,
// then detach only proven aliases while the old model still has its own name.
// An interruption leaves missing aliases, never links to the previous model.
fn detach_muse_aliases(src: &Path, dst: &Path, aliases: &[MuseAlias]) -> io::Result<()> {
    check_destination(dst, true)?;
    check_destination(&dst.join("model.gguf"), false)?;
    for alias in aliases {
        if MuseAlias::inspect(src, dst, alias.name)? != *alias {
            return Err(alias.changed());
        }
    }
    for alias in aliases.iter().filter(|a| a.old.is_some()) {
        if muse_link_id(dst, alias.name)? != alias.old {
            return Err(alias.changed());
        }
        fs::remove_file(dst.join(alias.name))?;
    }
    Ok(())
}

fn publish_muse_aliases(dst: &Path, aliases: &[MuseAlias]) -> io::Result<()> {
    for alias in aliases
        .iter()
        .filter(|a| a.incoming.is_some() || a.old.is_some())
    {
        let path = dst.join(alias.name);
        let parent = path.parent().unwrap();
        check_destination(parent, true)?;
        fs::create_dir_all(parent)?;
        // An entry created after the last check wins. Never rename over it.
        fs::hard_link(dst.join("model.gguf"), path)?;
    }
    Ok(())
}

/// Recursively copy a directory from src to dst. `exclude_dirs` are entry names left out at every
/// depth; `exclude_paths` are entries named by their path relative to `src`, for a name that must
/// stay behind in one place only.
pub fn copy_dir_recursive_except(
    src: &Path,
    dst: &Path,
    exclude_dirs: &[&str],
    exclude_paths: &[&Path],
) -> Result<(), io::Error> {
    check_destination(dst, true)?;
    fs::create_dir_all(dst)?;
    let src = fs::canonicalize(src)?;
    let dst = fs::canonicalize(dst)?;
    if dst.starts_with(&src) || src.starts_with(&dst) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "The old and new data folders must not overlap.",
        ));
    }
    // Check overlapping subtrees before writing anything. The copy pass rechecks
    // each group after staging and publishes the model before any of its aliases.
    copy_dir_level(
        &src,
        &dst,
        Path::new(""),
        exclude_dirs,
        exclude_paths,
        None,
        &[],
    )?;
    copy_dir_level(
        &src,
        &dst,
        Path::new(""),
        exclude_dirs,
        exclude_paths,
        Some(&mut HashMap::new()),
        &[],
    )
}

fn copy_dir_level(
    src: &Path,
    dst: &Path,
    relative: &Path,
    exclude_dirs: &[&str],
    exclude_paths: &[&Path],
    mut links: Option<&mut HashMap<FileId, PathBuf>>,
    parent_aliases: &[PathBuf],
) -> Result<(), io::Error> {
    let excluded = |path: &Path| {
        path.ancestors()
            .take_while(|p| !p.as_os_str().is_empty())
            .any(|part| {
                part.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| exclude_dirs.contains(&n))
                    || exclude_paths.contains(&relative.join(part).as_path())
            })
    };
    // Reserve all native names before read_dir can yield an alias ahead of the
    // model. Pass the repeat name to the child without skipping its other files.
    let mut aliases = Vec::new();
    let mut reserved = Vec::new();
    let has_model = !excluded(Path::new("model.gguf"))
        && match fs::metadata(src.join("model.gguf")) {
            Ok(info) => info.is_file(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => return Err(e),
        };
    if has_model {
        for name in MUSE_NAMES {
            if !excluded(Path::new(name)) {
                aliases.push(MuseAlias::inspect(src, dst, name)?);
                reserved.push(src.join(name));
            }
        }
    }
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        let relative_path = relative.join(entry.file_name());

        if excluded(Path::new(&entry.file_name()))
            || reserved.contains(&src_path)
            || parent_aliases.contains(&src_path)
        {
            continue;
        }

        let file_type = entry.file_type()?;
        let is_dir = file_type.is_dir() || (file_type.is_symlink() && src_path.is_dir());

        if is_dir {
            check_destination(&dst_path, true)?;
            if links.is_some() {
                fs::create_dir_all(&dst_path)?;
            } else if !dst_path.try_exists()? {
                continue;
            }
            copy_dir_level(
                &src_path,
                &dst_path,
                &relative_path,
                exclude_dirs,
                exclude_paths,
                links.as_deref_mut(),
                &reserved,
            )?;
        } else if file_type.is_file() || file_type.is_symlink() {
            check_destination(&dst_path, false)?;
            let model = has_model && entry.file_name() == "model.gguf";
            let Some(links) = links.as_deref_mut() else {
                continue;
            };
            // Preserve the existing dereference behavior for symbolic links. Only actual
            // file entries participate in the hard-link group, across all subdirectories.
            let id = if file_type.is_file() {
                hard_link_id(&src_path)?
            } else {
                None
            };
            let first = id.and_then(|id| links.get(&id)).map(PathBuf::as_path);
            copy_file(&src_path, &dst_path, first, || {
                if model {
                    detach_muse_aliases(src, dst, &aliases)?;
                }
                Ok(())
            })?;
            if model {
                publish_muse_aliases(dst, &aliases)?;
            }
            if let Some(id) = id {
                links.entry(id).or_insert(dst_path);
            }
        } else {
            log::debug!("Skipping non-regular file: {src_path:?}");
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn relocation_back_to_old_folder_relinks_muse_after_reinstall() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path().join("llamacpp/models/muse");
        let dst = to.path().join("llamacpp/models/muse");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(dst.join(".atomic-muse-repeat")).unwrap();
        let cuda = "Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS.gguf";
        let old = dst.join("model.gguf");
        fs::write(&old, b"old").unwrap();
        let aliases = [dst.join(cuda), dst.join(".atomic-muse-repeat").join(cuda)];
        for alias in &aliases {
            fs::hard_link(&old, alias).unwrap();
        }
        let outside = to.path().join("unrelated");
        fs::hard_link(&old, &outside).unwrap();
        fs::write(src.join("model.gguf"), b"new").unwrap();

        copy_dir_recursive_except(from.path(), to.path(), &[], &[]).unwrap();

        assert_eq!(fs::read(&old).unwrap(), b"new");
        fs::write(&old, b"changed").unwrap();
        for alias in aliases {
            assert_eq!(fs::read(alias).unwrap(), b"changed");
        }
        assert_eq!(fs::read(outside).unwrap(), b"old");
        assert_eq!(fs::read(src.join("model.gguf")).unwrap(), b"new");
    }

    #[test]
    fn relocation_back_to_old_folder_rechecks_after_staging_weights() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path();
        let dst = to.path();
        let model = dst.join("model.gguf");
        let alias = dst.join("Muse-Glimmer-1.5-30B-IQ4_XS.gguf");
        fs::write(src.join("model.gguf"), b"new").unwrap();
        fs::write(&model, b"old").unwrap();
        fs::hard_link(&model, &alias).unwrap();
        fs::hard_link(src.join("model.gguf"), src.join(MUSE_NAMES[0])).unwrap();
        let aliases = [MuseAlias::inspect(src, dst, MUSE_NAMES[0]).unwrap()];

        let err = copy_file(&src.join("model.gguf"), &model, None, || {
            fs::rename(&alias, dst.join("saved"))?;
            fs::write(&alias, b"replacement")?;
            detach_muse_aliases(src, dst, &aliases)
        })
        .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(fs::read(model).unwrap(), b"old");
        assert_eq!(fs::read(alias).unwrap(), b"replacement");
        assert_eq!(fs::read_dir(dst).unwrap().count(), 3);
    }

    #[test]
    fn relocation_back_to_old_folder_can_retry_interrupted_muse_publication() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path();
        let dst = to.path();
        for (dir, bytes) in [(src, b"new"), (dst, b"old")] {
            fs::create_dir(dir.join(".atomic-muse-repeat")).unwrap();
            fs::write(dir.join("model.gguf"), bytes).unwrap();
            for name in MUSE_NAMES {
                fs::hard_link(dir.join("model.gguf"), dir.join(name)).unwrap();
            }
        }
        let sibling = ".atomic-muse-repeat/other";
        fs::write(src.join(sibling), b"keep").unwrap();
        let aliases = MUSE_NAMES.map(|name| MuseAlias::inspect(src, dst, name).unwrap());
        copy_file(
            &src.join("model.gguf"),
            &dst.join("model.gguf"),
            None,
            || detach_muse_aliases(src, dst, &aliases),
        )
        .unwrap();

        // Simulate interruption between the model rename and link publication.
        assert_eq!(fs::read(dst.join("model.gguf")).unwrap(), b"new");
        for name in MUSE_NAMES {
            assert!(!dst.join(name).exists());
        }
        copy_dir_recursive_except(src, dst, &[], &[]).unwrap();
        fs::write(dst.join("model.gguf"), b"changed").unwrap();
        for name in MUSE_NAMES {
            assert_eq!(fs::read(dst.join(name)).unwrap(), b"changed");
            assert_eq!(fs::read(src.join(name)).unwrap(), b"new");
        }
        assert_eq!(fs::read(dst.join(sibling)).unwrap(), b"keep");
    }

    #[test]
    fn relocation_back_to_old_folder_refuses_a_late_muse_collision() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path();
        let dst = to.path();
        let name = MUSE_NAMES[0];
        fs::write(src.join("model.gguf"), b"new").unwrap();
        fs::hard_link(src.join("model.gguf"), src.join(name)).unwrap();
        let aliases = [MuseAlias::inspect(src, dst, name).unwrap()];
        copy_file(
            &src.join("model.gguf"),
            &dst.join("model.gguf"),
            None,
            || detach_muse_aliases(src, dst, &aliases),
        )
        .unwrap();
        fs::write(dst.join(name), b"replacement").unwrap();
        assert!(publish_muse_aliases(dst, &aliases).is_err());
        assert_eq!(fs::read(dst.join(name)).unwrap(), b"replacement");
        assert_eq!(fs::read(dst.join("model.gguf")).unwrap(), b"new");
    }

    #[test]
    fn relocation_back_to_old_folder_respects_muse_exclusions() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path();
        let dst = to.path();
        fs::create_dir(src.join(".atomic-muse-repeat")).unwrap();
        fs::write(src.join("model.gguf"), b"new").unwrap();
        for name in MUSE_NAMES {
            fs::hard_link(src.join("model.gguf"), src.join(name)).unwrap();
        }
        copy_dir_recursive_except(
            src,
            dst,
            &[".atomic-muse-repeat"],
            &[Path::new(MUSE_NAMES[0])],
        )
        .unwrap();
        assert!(!dst.join(".atomic-muse-repeat").exists());
        assert!(!dst.join(MUSE_NAMES[0]).exists());
        assert_eq!(fs::read(dst.join(MUSE_NAMES[1])).unwrap(), b"new");
    }

    #[test]
    fn relocation_back_to_old_folder_accepts_matching_muse_pairs_on_both_sides() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let name = "Muse-Glimmer-1.5-30B-IQ4_XS.gguf";
        for (dir, bytes) in [(from.path(), b"new"), (to.path(), b"old")] {
            fs::write(dir.join("model.gguf"), bytes).unwrap();
            fs::hard_link(dir.join("model.gguf"), dir.join(name)).unwrap();
        }

        copy_dir_recursive_except(from.path(), to.path(), &[], &[]).unwrap();

        assert_eq!(fs::read(to.path().join(name)).unwrap(), b"new");
        fs::write(to.path().join("model.gguf"), b"changed").unwrap();
        assert_eq!(fs::read(to.path().join(name)).unwrap(), b"changed");
        assert_eq!(fs::read(from.path().join(name)).unwrap(), b"new");
    }

    #[test]
    fn relocation_back_to_old_folder_refuses_an_unrelated_muse_name_before_writing() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path().join("models/muse");
        let dst = to.path().join("models/muse");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(from.path().join("settings.json"), b"new").unwrap();
        fs::write(src.join("model.gguf"), b"new").unwrap();
        fs::write(dst.join("model.gguf"), b"old").unwrap();
        let alias = dst.join("Muse-Glimmer-1.5-30B-IQ4_XS.gguf");
        fs::write(&alias, b"old").unwrap();

        let err = copy_dir_recursive_except(from.path(), to.path(), &[], &[]).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        assert!(!to.path().join("settings.json").exists());
        assert_eq!(fs::read(dst.join("model.gguf")).unwrap(), b"old");
        assert_eq!(fs::read(alias).unwrap(), b"old");
    }

    #[test]
    fn relocation_preserves_included_links_across_directories_without_sharing_source_files() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path();
        let dst = to.path();
        fs::create_dir(src.join("models")).unwrap();
        fs::create_dir(src.join("cache")).unwrap();
        fs::create_dir(src.join("excluded")).unwrap();
        let original = src.join("models/model.gguf");
        fs::write(&original, b"weights").unwrap();
        for name in ["models/muse.gguf", "cache/draft", "excluded/file", "skip"] {
            fs::hard_link(&original, src.join(name)).unwrap();
        }
        fs::write(src.join("independent"), b"weights").unwrap();
        fs::hard_link(&original, dst.join("independent")).unwrap();

        copy_dir_recursive_except(src, dst, &["excluded"], &[Path::new("skip")]).unwrap();

        assert!(!dst.join("excluded").exists());
        assert!(!dst.join("skip").exists());
        let relocated = dst.join("models/model.gguf");
        assert_eq!(fs::read(&relocated).unwrap(), b"weights");
        fs::write(relocated, b"new").unwrap();
        assert_eq!(fs::read(dst.join("models/muse.gguf")).unwrap(), b"new");
        assert_eq!(fs::read(dst.join("cache/draft")).unwrap(), b"new");
        assert_eq!(fs::read(dst.join("independent")).unwrap(), b"weights");
        fs::write(dst.join("independent"), b"changed").unwrap();
        assert_eq!(fs::read(original).unwrap(), b"weights");
    }

    #[cfg(unix)]
    #[test]
    fn relocation_rejects_redirected_destination_directories() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let outside = tempdir().unwrap();
        fs::create_dir(from.path().join("models")).unwrap();
        fs::write(from.path().join("models/model.gguf"), b"weights").unwrap();
        std::os::unix::fs::symlink(outside.path(), to.path().join("models")).unwrap();
        let err = copy_dir_recursive_except(from.path(), to.path(), &[], &[]).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        assert!(!outside.path().join("model.gguf").exists());
    }

    #[test]
    fn relocation_does_not_fall_back_to_an_independent_copy_when_linking_fails() {
        let dir = tempdir().unwrap();
        let source = dir.path().join("source");
        let target = dir.path().join("target");
        fs::write(&source, b"new").unwrap();
        fs::write(&target, b"original").unwrap();
        let missing = dir.path().join("missing");
        let err = copy_file(&source, &target, Some(&missing), || Ok(())).unwrap_err();
        assert!(err.to_string().contains("Cannot preserve hard link"));
        assert_eq!(fs::read(target).unwrap(), b"original");
    }

    #[test]
    fn a_path_exclusion_leaves_out_that_entry_and_not_its_namesakes() {
        let from = tempdir().unwrap();
        let to = tempdir().unwrap();
        let src = from.path().to_path_buf();
        fs::create_dir_all(src.join("atomic-core/model-claims")).unwrap();
        fs::create_dir_all(src.join("threads/t1")).unwrap();
        fs::write(src.join("atomic-core/instance.lock"), "{}").unwrap();
        fs::write(src.join("atomic-core/settings.json"), "{}").unwrap();
        fs::write(src.join("atomic-core/model-claims/m.json"), "{}").unwrap();
        fs::write(src.join("threads/t1/instance.lock"), "user data").unwrap();

        copy_dir_recursive_except(
            &src,
            to.path(),
            &[],
            &[
                Path::new("atomic-core/instance.lock"),
                Path::new("atomic-core/model-claims"),
            ],
        )
        .unwrap();

        assert!(!to.path().join("atomic-core/instance.lock").exists());
        assert!(!to.path().join("atomic-core/model-claims").exists());
        assert!(to.path().join("atomic-core/settings.json").exists());
        assert!(to.path().join("threads/t1/instance.lock").exists());
    }
}
