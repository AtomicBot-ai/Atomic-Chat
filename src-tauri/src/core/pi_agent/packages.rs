//! An installed version is immutable. Sessions keep using their old directory
//! when the registry switches to a new version or a package is removed.
use super::{binary, profile::write_file};
use crate::core::app::commands::get_jan_data_folder_path;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Runtime};
use uuid::Uuid;

static MUTATIONS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
type Registry = BTreeMap<String, Installed>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub id: Uuid,
    pub version: String,
    pub directory: Uuid,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_source: Option<PathBuf>,
    pub description: String,
    pub extensions: bool,
    pub themes: bool,
    pub prompts: Vec<PathBuf>,
    pub skills: Vec<PathBuf>,
}

fn read(root: &Path) -> Result<Registry, String> {
    match fs::read(root.join("installed.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Registry::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn save(root: &Path, registry: &Registry) -> Result<(), String> {
    write_file(
        &root.join("installed.json"),
        &serde_json::to_vec(registry).map_err(|e| e.to_string())?,
    )
}

fn check_spec(name: &str, version: &str) -> Result<(), String> {
    let name_pattern =
        regex::Regex::new(r"^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$").unwrap();
    let version_pattern =
        regex::Regex::new(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
            .unwrap();
    if name.len() > 214
        || version.len() > 128
        || !name_pattern.is_match(name)
        || !version_pattern.is_match(version)
    {
        return Err("Expected an npm package name and an exact version".into());
    }
    Ok(())
}

impl Installed {
    fn path(&self, root: &Path) -> PathBuf {
        root.join(self.directory.to_string())
            .join("npm/node_modules")
            .join(&self.name)
    }
}

// Only markdown files below the package root can enter restricted sessions.
// Directory traversal never follows symlinks, including cycles in dependencies.
fn markdown(
    root: &Path,
    path: &Path,
    skills: bool,
    files: &mut BTreeSet<PathBuf>,
) -> Result<(), String> {
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    if path.is_symlink() || !canonical.starts_with(root) {
        return Ok(());
    }
    if path.is_dir() {
        for entry in path.read_dir().map_err(|e| e.to_string())? {
            let item = entry.map_err(|e| e.to_string())?;
            if !item.file_name().to_string_lossy().starts_with('.')
                && item.file_name() != "node_modules"
            {
                markdown(root, &item.path(), skills, files)?;
            }
        }
    } else if path.extension().is_some_and(|e| e == "md")
        && (!skills || path.file_name().is_some_and(|n| n == "SKILL.md"))
    {
        files.insert(
            canonical
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_owned(),
        );
    }
    Ok(())
}

fn inspect(root: &Path, pkg: &mut Installed) -> Result<(), String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let manifest: Value =
        serde_json::from_slice(&fs::read(root.join("package.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    if manifest["name"] != pkg.name
        || manifest["version"] != pkg.version
        || (pkg.local_source.is_none()
            && !["extensions", "skills", "prompts", "themes"]
                .iter()
                .any(|key| manifest["pi"][*key].is_array())
            && !manifest["keywords"]
                .as_array()
                .is_some_and(|keys| keys.iter().any(|k| k == "pi-package")))
    {
        return Err("The installed manifest does not match the selected Pi package".into());
    }
    pkg.description = manifest["description"].as_str().unwrap_or("").into();
    let glob_root = root.to_string_lossy();
    // glob treats the question mark in a Windows verbatim prefix as a wildcard.
    #[cfg(windows)]
    let glob_root = if let Some(share) = glob_root.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{share}")
    } else {
        glob_root.trim_start_matches(r"\\?\").to_owned()
    };
    let glob_root = glob::Pattern::escape(&glob_root);
    let pi = &manifest["pi"];
    let kinds = ["extensions", "themes", "prompts", "skills"];
    let explicit = kinds.iter().any(|kind| pi.get(kind).is_some());
    for kind in kinds {
        let patterns: Vec<&str> = match pi.get(kind) {
            Some(value) => value
                .as_array()
                .ok_or("Invalid Pi manifest")?
                .iter()
                .map(|p| p.as_str().ok_or("Invalid Pi resource path"))
                .collect::<Result<_, _>>()?,
            None if explicit => vec![],
            None => vec![kind],
        };
        let mut files = BTreeSet::new();
        let mut omitted = BTreeSet::new();
        for pattern in patterns {
            let (exclude, pattern) = pattern
                .strip_prefix('!')
                .map_or((false, pattern), |p| (true, p));
            if Path::new(pattern)
                .components()
                .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
            {
                return Err("A Pi resource is outside its package".into());
            }
            let full = format!("{glob_root}/{pattern}");
            for path in glob::glob(&full).map_err(|e| e.to_string())? {
                let p = path.map_err(|e| e.to_string())?;
                if !p.canonicalize().is_ok_and(|p| p.starts_with(&root)) {
                    return Err("A Pi resource points outside its package".into());
                }
                if kind == "prompts" || kind == "skills" {
                    markdown(
                        &root,
                        &p,
                        kind == "skills",
                        if exclude { &mut omitted } else { &mut files },
                    )?;
                } else if !exclude {
                    if kind == "extensions" {
                        pkg.extensions = true;
                    } else {
                        pkg.themes = true;
                    }
                }
            }
        }
        let paths = files.difference(&omitted).cloned().collect();
        match kind {
            "prompts" => pkg.prompts = paths,
            "skills" => pkg.skills = paths,
            _ => (),
        }
    }
    if !pkg.extensions && pkg.prompts.is_empty() && pkg.skills.is_empty() {
        return Err(if pkg.themes {
            "Terminal themes are unavailable in Atomic Chat"
        } else {
            "No compatible Pi resources were found"
        }
        .into());
    }
    Ok(())
}

pub fn selected(data: &Path, ids: &[Uuid]) -> Result<Vec<Installed>, String> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(read(&data.join("pi-packages"))?
        .into_values()
        .filter(|p| ids.contains(&p.id))
        .collect())
}

pub fn add_arguments(
    command: &mut tokio::process::Command,
    root: &Path,
    packages: &[Installed],
    restricted: bool,
) {
    for pkg in packages {
        let dir = pkg.path(root);
        if pkg.extensions && !restricted {
            command.arg("-e").arg(dir);
        } else {
            for path in &pkg.prompts {
                command.arg("--prompt-template").arg(dir.join(path));
            }
            for path in &pkg.skills {
                command.arg("--skill").arg(dir.join(path));
            }
        }
    }
}

struct Stage(PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

async fn prune(root: &Path, registry: &Registry, sessions: &super::PiAgentState) {
    let sessions = sessions.0.lock().await;
    let retained: BTreeSet<_> = registry
        .values()
        .chain(sessions.values().flat_map(|s| &s.request.packages))
        .map(|p| p.directory)
        .collect();
    if let Ok(entries) = root.read_dir() {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if let Some(id) = name.to_str().and_then(|n| Uuid::parse_str(n).ok()) {
                if !retained.contains(&id) {
                    let _ = fs::remove_dir_all(entry.path());
                }
            }
        }
    }
}

#[tauri::command]
pub async fn pi_packages_list<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, super::PiAgentState>,
) -> Result<Vec<Installed>, String> {
    let root = get_jan_data_folder_path(app).join("pi-packages");
    let guard = MUTATIONS.try_lock().ok();
    let registry = read(&root)?;
    if guard.is_some() {
        prune(&root, &registry, &state).await;
    }
    Ok(registry.into_values().collect())
}

#[tauri::command]
pub async fn pi_packages_install<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, super::PiAgentState>,
    name: String,
    version: String,
) -> Result<Installed, String> {
    let root = get_jan_data_folder_path(app.clone()).join("pi-packages");
    let bin = binary(&app).ok_or("The bundled Pi agent is unavailable")?;
    let mut command = tokio::process::Command::new(bin);
    crate::core::system::commands::apply_login_path(command.as_std_mut());
    crate::core::system::commands::apply_runtime_path(command.as_std_mut());
    let bun = crate::core::chat_exec::commands::package_bun(&app);
    let _lock = MUTATIONS.lock().await;
    let pkg = install(&root, command, bun, name, version).await?;
    prune(&root, &read(&root)?, &state).await;
    Ok(pkg)
}

fn set_install_dir(command: &mut tokio::process::Command, dir: &Path, windows: bool) {
    // Pi appends "npm" to PI_CODING_AGENT_DIR for Bun's --cwd. Bun fails to
    // link packages when that argument carries a Windows verbatim prefix.
    let plain = if windows {
        dir.to_str()
            .map(crate::core::system::windows_path::strip_verbatim_prefix)
            // Other namespaces such as \\?\Volume{...} have no plain equivalent.
            .filter(|path| path.starts_with(r"\\") || path.get(1..3) == Some(r":\"))
    } else {
        None
    };
    let dir = plain.as_deref().map(Path::new).unwrap_or(dir);
    command.current_dir(dir).env("PI_CODING_AGENT_DIR", dir);
}

async fn install(
    root: &Path,
    mut command: tokio::process::Command,
    bun: Option<PathBuf>,
    name: String,
    version: String,
) -> Result<Installed, String> {
    check_spec(&name, &version)?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let registry = read(&root)?;
    if registry
        .get(&name)
        .is_some_and(|p| p.local_source.is_some())
    {
        return Err("A local package with this name is already installed".into());
    }
    if let Some(record) = registry.get(&name).filter(|r| r.version == version) {
        return Ok(record.clone());
    }
    let stage = Stage(root.join(format!("staging-{}", Uuid::new_v4())));
    fs::create_dir(&stage.0).map_err(|e| e.to_string())?;
    let agent_dir = stage.0.canonicalize().map_err(|e| e.to_string())?;
    if let Some(bun) = bun {
        write_file(
            &agent_dir.join("settings.json"),
            &serde_json::to_vec(&json!({"npmCommand":[bun,"--ignore-scripts"]}))
                .map_err(|e| e.to_string())?,
        )?;
    }
    set_install_dir(&mut command, &agent_dir, cfg!(windows));
    command
        .env("npm_config_ignore_scripts", "true")
        .env("PI_SKIP_VERSION_CHECK", "1")
        .args(["install", &format!("npm:{name}@{version}")])
        .kill_on_drop(true);
    let output = tokio::time::timeout(std::time::Duration::from_secs(300), command.output())
        .await
        .map_err(|_| "Pi package installation timed out")?
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "Pi could not install {name}@{version}: {}",
            String::from_utf8_lossy(&output.stderr)
                .chars()
                .take(1000)
                .collect::<String>()
        ));
    }
    publish(root, stage, registry, name, version, None)
}

fn publish(
    root: &Path,
    stage: Stage,
    mut registry: Registry,
    name: String,
    version: String,
    local_source: Option<PathBuf>,
) -> Result<Installed, String> {
    let mut pkg = Installed {
        id: registry.get(&name).map_or_else(Uuid::new_v4, |p| p.id),
        directory: Uuid::new_v4(),
        name: name.clone(),
        local_source,
        version,
        description: String::new(),
        extensions: false,
        themes: false,
        prompts: vec![],
        skills: vec![],
    };
    inspect(&stage.0.join("npm/node_modules").join(&name), &mut pkg)?;
    let dest = root.join(pkg.directory.to_string());
    fs::rename(&stage.0, &dest).map_err(|e| e.to_string())?;
    registry.insert(name, pkg.clone());
    if let Err(e) = save(&root, &registry) {
        let _ = fs::remove_dir_all(dest);
        return Err(e);
    }
    Ok(pkg)
}

fn copy_package(source: &Path, destination: &Path) -> std::io::Result<()> {
    fs::create_dir_all(destination)?;
    for entry in source.read_dir()? {
        let entry = entry?;
        let name = entry.file_name();
        if name == ".git" || name == ".bin" {
            continue;
        }
        let target = destination.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_package(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        } else {
            return Err(std::io::Error::other(format!(
                "Expected a regular file or directory at {}",
                entry.path().display()
            )));
        }
    }
    Ok(())
}

fn import_folder(root: &Path, source: &Path) -> Result<Installed, String> {
    let source = source.canonicalize().map_err(|e| e.to_string())?;
    let manifest: Value = serde_json::from_slice(
        &fs::read(source.join("package.json"))
            .map_err(|e| format!("Cannot read package.json: {e}"))?,
    )
    .map_err(|e| format!("Invalid package.json: {e}"))?;
    let name = manifest["name"].as_str().ok_or("Missing package name")?;
    let version = manifest["version"]
        .as_str()
        .ok_or("Missing package version")?;
    check_spec(name, version)?;
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if root.starts_with(&source) || source.starts_with(&root) {
        return Err("Choose a package folder outside the package registry".into());
    }
    let registry = read(&root)?;
    if registry
        .get(name)
        .is_some_and(|p| p.local_source.as_ref() != Some(&source))
    {
        return Err("A package with this name is already installed from a different source".into());
    }
    let stage = Stage(root.join(format!("staging-{}", Uuid::new_v4())));
    copy_package(&source, &stage.0.join("npm/node_modules").join(name))
        .map_err(|e| e.to_string())?;
    publish(
        &root,
        stage,
        registry,
        name.into(),
        version.into(),
        Some(source),
    )
}

#[tauri::command]
pub async fn pi_packages_import_folder<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, super::PiAgentState>,
    path: PathBuf,
) -> Result<Installed, String> {
    let root = get_jan_data_folder_path(app).join("pi-packages");
    let registry_root = root.clone();
    let _lock = MUTATIONS.lock().await;
    let pkg = tokio::task::spawn_blocking(move || import_folder(&registry_root, &path))
        .await
        .map_err(|e| e.to_string())??;
    prune(&root, &read(&root)?, &state).await;
    Ok(pkg)
}

#[tauri::command]
pub async fn pi_packages_remove<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, super::PiAgentState>,
    id: Uuid,
) -> Result<(), String> {
    let _lock = MUTATIONS.lock().await;
    let root = get_jan_data_folder_path(app).join("pi-packages");
    let mut registry = read(&root)?;
    registry.retain(|_, record| record.id != id);
    save(&root, &registry)?;
    prune(&root, &registry, &state).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record() -> Installed {
        Installed {
            id: Uuid::new_v4(),
            directory: Uuid::new_v4(),
            name: "@test/pi-pack".into(),
            local_source: None,
            version: "1.0.0".into(),
            description: String::new(),
            extensions: false,
            themes: false,
            prompts: vec![],
            skills: vec![],
        }
    }

    #[test]
    fn exact_public_npm_specs_only() {
        assert!(check_spec("@example/reviewer", "1.2.3-beta.1").is_ok());
        for (name, version) in [
            ("../pkg", "1.0.0"),
            ("pkg", "latest"),
            ("git:repo", "1.0.0"),
            ("-g", "1.0.0"),
        ] {
            assert!(check_spec(name, version).is_err());
        }
    }

    #[test]
    fn pi_install_uses_plain_windows_paths_for_bun() {
        for (input, expected) in [
            (
                r"\\?\C:\Atomic Chat\pi-packages\staging-1",
                r"C:\Atomic Chat\pi-packages\staging-1",
            ),
            (
                r"\\?\UNC\server\share\staging-2",
                r"\\server\share\staging-2",
            ),
            (r"C:\Atomic Chat\staging-3", r"C:\Atomic Chat\staging-3"),
            (r"\\?\Volume{abc}\staging-4", r"\\?\Volume{abc}\staging-4"),
        ] {
            let mut command = tokio::process::Command::new("pi.exe");
            set_install_dir(&mut command, Path::new(input), true);
            let command = command.as_std();
            assert_eq!(command.get_current_dir(), Some(Path::new(expected)));
            let agent_dir = command
                .get_envs()
                .find(|(key, _)| *key == "PI_CODING_AGENT_DIR")
                .and_then(|(_, value)| value);
            assert_eq!(agent_dir, Some(std::ffi::OsStr::new(expected)));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn staged_install_checks_identity_and_rolls_back_a_failed_update() {
        let temp = tempfile::tempdir().unwrap();
        let package_root = temp.path().join("packages");
        let fixture = temp.path().join("fixture.sh");
        fs::write(
            &fixture,
            r#"set -eu
test "$1" = install
test "$npm_config_ignore_scripts" = true
test "$2" = npm:@test/pi-pack@1.0.0
root="$PI_CODING_AGENT_DIR/npm/node_modules/@test/pi-pack"
mkdir -p "$root/prompts"
echo '{"name":"@test/pi-pack","version":"1.0.0","keywords":["pi-package"]}' > "$root/package.json"
echo review > "$root/prompts/review.md"
"#,
        )
        .unwrap();
        let command = || {
            let mut cmd = tokio::process::Command::new("/bin/sh");
            cmd.arg(&fixture);
            cmd
        };
        let name = "@test/pi-pack".to_owned();
        let first = install(&package_root, command(), None, name.clone(), "1.0.0".into())
            .await
            .unwrap();
        assert_eq!(first.prompts, vec![PathBuf::from("prompts/review.md")]);
        assert!(
            install(&package_root, command(), None, name.clone(), "2.0.0".into())
                .await
                .is_err()
        );
        assert_eq!(read(&package_root).unwrap()[&name], first);
        assert!(first
            .path(&package_root)
            .join("prompts/review.md")
            .is_file());
        assert_eq!(package_root.read_dir().unwrap().count(), 2);
    }

    #[test]
    fn imports_unpublished_folder_as_an_immutable_version() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("registry");
        let source = temp.path().join("my-reviewer");
        fs::create_dir_all(source.join("prompts")).unwrap();
        fs::write(
            source.join("package.json"),
            r#"{"name":"my-reviewer","version":"1.0.0"}"#,
        )
        .unwrap();
        let prompt = source.join("prompts/review.md");
        fs::write(&prompt, "first").unwrap();
        let first = import_folder(&root, &source).unwrap();
        fs::write(&prompt, "second").unwrap();
        let second = import_folder(&root, &source).unwrap();
        assert_eq!(first.id, second.id);
        assert_ne!(first.directory, second.directory);
        assert_eq!(
            fs::read_to_string(first.path(&root).join("prompts/review.md")).unwrap(),
            "first"
        );
        assert_eq!(second.prompts, vec![PathBuf::from("prompts/review.md")]);
        assert_eq!(second.local_source, Some(source.canonicalize().unwrap()));
        fs::remove_file(prompt).unwrap();
        assert!(import_folder(&root, &source).is_err());
        assert_eq!(read(&root).unwrap()[&first.name], second);
    }

    #[test]
    fn mixed_package_only_passes_markdown_to_restricted_sessions() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let root = data.join("pi-packages");
        let mut pkg = record();
        let dir = pkg.path(&root);
        fs::create_dir_all(dir.join("prompts")).unwrap();
        fs::write(dir.join("package.json"),serde_json::to_vec(&json!({"name":pkg.name,"version":pkg.version,"keywords":["pi-package"],"pi":{"extensions":["index.ts"],"prompts":["prompts/*.md","!prompts/skip.md"]}})).unwrap()).unwrap();
        for path in ["index.ts", "prompts/review.md", "prompts/skip.md"] {
            fs::write(dir.join(path), "fixture").unwrap();
        }
        inspect(&dir, &mut pkg).unwrap();
        assert!(pkg.extensions);
        assert_eq!(pkg.prompts, vec![PathBuf::from("prompts/review.md")]);
        let mut registry = Registry::new();
        registry.insert(pkg.name.clone(), pkg.clone());
        save(&root, &registry).unwrap();
        assert_eq!(selected(data, &[pkg.id]).unwrap(), vec![pkg.clone()]);
        assert!(selected(data, &[Uuid::new_v4()]).unwrap().is_empty());
        for restricted in [true, false] {
            let mut command = tokio::process::Command::new("fixture");
            add_arguments(&mut command, &root, std::slice::from_ref(&pkg), restricted);
            let args: Vec<_> = command.as_std().get_args().collect();
            let (expected_flag, expected_path) = if restricted {
                ("--prompt-template", dir.join("prompts").join("review.md"))
            } else {
                ("-e", dir.clone())
            };
            assert_eq!(args.len(), 2);
            assert_eq!(args[0], expected_flag);
            assert_eq!(Path::new(args[1]), expected_path);
        }
        fs::write(dir.join("package.json"), "{}").unwrap();
        assert!(inspect(&dir, &mut pkg).is_err());
        assert_eq!(read(&root).unwrap(), registry);
    }
}
