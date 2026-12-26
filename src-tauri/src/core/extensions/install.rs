use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, ErrorKind};
use std::path::{Component, Path};
use tar::Archive;

fn relative(path: &Path) -> bool {
    !path.as_os_str().is_empty()
        && path
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

fn entry_exists(path: &Path) -> bool {
    path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0)
}

// A profile move copies extensions.json verbatim. An old absolute URL can
// still exist, but must never load code from the previous profile.
pub(super) fn usable(root: &Path, entry: &Value) -> bool {
    let (Some(name), Some(url)) = (entry["name"].as_str(), entry["url"].as_str()) else {
        return false;
    };
    let path = Path::new(url);
    relative(Path::new(name))
        && path.strip_prefix(root.join(name)).is_ok_and(relative)
        && entry_exists(path)
}

fn complete(root: &Path, count: usize) -> bool {
    let Ok(data) = fs::read(root.join("extensions.json")) else {
        return false;
    };
    let Ok(entries) = serde_json::from_slice::<Vec<Value>>(&data) else {
        return false;
    };
    let mut names = HashSet::new();
    entries.len() == count
        && entries
            .iter()
            .all(|e| usable(root, e) && names.insert(e["name"].as_str()))
}

pub(crate) fn install(root: &Path, bundles: &Path, force: bool) -> io::Result<()> {
    let mut packages = Vec::new();
    for entry in fs::read_dir(bundles)? {
        let path = entry?.path();
        if path.extension().is_some_and(|ext| ext == "tgz") {
            packages.push(path);
        }
    }
    if packages.is_empty() {
        return Err(io::Error::new(ErrorKind::NotFound, "No bundled extensions"));
    }
    if !force && complete(root, packages.len()) {
        return Ok(());
    }

    // Extract beside the live directory. An interrupted or corrupt archive
    // must not leave the webview with a half-written installation.
    let id = uuid::Uuid::new_v4();
    let staging = root.with_file_name(format!(".extensions-{id}"));
    let previous = root.with_file_name(format!(".extensions-old-{id}"));
    fs::create_dir_all(
        root.parent()
            .ok_or_else(|| io::Error::other("Missing data folder"))?,
    )?;
    fs::create_dir(&staging)?;
    let result = (|| {
        let entries = packages
            .iter()
            .map(|path| unpack(path, &staging, root))
            .collect::<io::Result<Vec<_>>>()?;
        fs::write(
            staging.join("extensions.json"),
            serde_json::to_vec_pretty(&entries)?,
        )?;
        let replace = root.try_exists()?;
        if replace {
            fs::rename(root, &previous)?;
        }
        if let Err(error) = fs::rename(&staging, root) {
            if replace {
                fs::rename(&previous, root)?;
            }
            return Err(error);
        }
        if replace {
            if let Err(error) = fs::remove_dir_all(&previous) {
                log::warn!("Could not clean up previous extensions: {error}");
            }
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

fn unpack(path: &Path, staging: &Path, root: &Path) -> io::Result<Value> {
    let open = || File::open(path).map(|file| Archive::new(GzDecoder::new(file)));
    let manifest = crate::core::setup::extract_extension_manifest(&mut open()?)
        .map_err(io::Error::other)?
        .ok_or_else(|| io::Error::other("Missing extension package.json"))?;
    let name = manifest["name"]
        .as_str()
        .ok_or_else(|| io::Error::other("Missing extension name"))?;
    let main = manifest["main"].as_str().unwrap_or("index.js");
    if !relative(Path::new(name)) || !relative(Path::new(main)) {
        return Err(io::Error::other("Invalid extension path"));
    }
    let dir = staging.join(name);
    if dir.exists() {
        return Err(io::Error::other(format!("Duplicate extension {name}")));
    }
    for entry in open()?.entries()? {
        let mut entry = entry?;
        let file = entry.path()?;
        let Ok(subpath) = file.strip_prefix("package") else {
            continue;
        };
        // The webview imports self-contained bundles. npm's build-time
        // dependencies can exceed the Windows path limit during extraction.
        if subpath.starts_with("node_modules") || entry.header().entry_type().is_dir() {
            continue;
        }
        if !relative(subpath) || !entry.header().entry_type().is_file() {
            return Err(io::Error::other("Invalid extension archive entry"));
        }
        let target = dir.join(subpath);
        fs::create_dir_all(target.parent().unwrap())?;
        entry.unpack(target)?;
    }
    if !entry_exists(&dir.join(main)) {
        return Err(io::Error::other(format!("Missing entry point for {name}")));
    }
    let origin = root.join(name);
    Ok(json!({
        "url": origin.join(main).to_string_lossy(),
        "name": name,
        "origin": origin.to_string_lossy(),
        "active": true,
        "description": manifest["description"].as_str().unwrap_or_default(),
        "version": manifest["version"].as_str().unwrap_or_default(),
        "productName": manifest["productName"].as_str().unwrap_or_default(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};

    const MAIN: &str = "@atomic-chat/test-extension/dist/index.js";

    fn package(bundles: &Path, script: &[u8]) {
        fs::create_dir_all(bundles).unwrap();
        let file = File::create(bundles.join("test.tgz")).unwrap();
        let mut archive = tar::Builder::new(GzEncoder::new(file, Compression::fast()));
        let manifest = br#"{"name":"@atomic-chat/test-extension","main":"dist/index.js"}"#;
        for (file, bytes) in [
            ("package/package.json", manifest.as_slice()),
            ("package/node_modules/rxjs/map.js", b"unused".as_slice()),
            ("package/dist/index.js", script),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            archive.append_data(&mut header, file, bytes).unwrap();
        }
        archive.into_inner().unwrap().finish().unwrap();
    }

    #[test]
    fn repairs_missing_or_empty_files_and_invalid_indexes_on_the_same_version() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("extensions");
        let bundles = temp.path().join("bundles");
        package(&bundles, b"export default 1");
        install(&root, &bundles, false).unwrap();
        assert!(!root
            .join("@atomic-chat/test-extension/node_modules")
            .exists());
        let main = root.join(MAIN);
        let index = root.join("extensions.json");
        for damaged in [&main, &index] {
            fs::remove_file(damaged).unwrap();
            install(&root, &bundles, false).unwrap();
            assert!(complete(&root, 1));
            fs::write(damaged, "").unwrap();
            install(&root, &bundles, false).unwrap();
            assert!(complete(&root, 1));
        }
        assert_eq!(fs::read(main).unwrap(), b"export default 1");
    }

    #[test]
    fn a_moved_profile_does_not_load_code_from_the_original_folder() {
        let temp = tempfile::tempdir().unwrap();
        let old = temp.path().join("original/extensions");
        let new = temp.path().join("moved/extensions");
        let bundles = temp.path().join("bundles");
        package(&bundles, b"original");
        install(&old, &bundles, false).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::copy(old.join("extensions.json"), new.join("extensions.json")).unwrap();
        assert!(!complete(&new, 1));
        package(&bundles, b"current");
        install(&new, &bundles, false).unwrap();
        assert!(complete(&new, 1));
        assert_eq!(fs::read(new.join(MAIN)).unwrap(), b"current");
        assert_eq!(fs::read(old.join(MAIN)).unwrap(), b"original");
    }

    #[test]
    fn a_failed_upgrade_preserves_the_working_copy_and_can_be_retried() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("extensions");
        let bundles = temp.path().join("bundles");
        package(&bundles, b"old");
        install(&root, &bundles, false).unwrap();
        package(&bundles, b"");
        install(&root, &bundles, false).unwrap();
        assert!(install(&root, &bundles, true).is_err());
        assert_eq!(fs::read(root.join(MAIN)).unwrap(), b"old");
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 2);
        package(&bundles, b"new");
        install(&root, &bundles, true).unwrap();
        assert_eq!(fs::read(root.join(MAIN)).unwrap(), b"new");
        assert!(complete(&root, 1));
    }
}
