//! Pictures, 3D files and lessons of the website (`desktop_content.py`). The public program has none of them.
//!
//! The pages keep their addresses (`/models3d/…`, `/visual-v62/…`): `Overlay` answers them with what was fetched from
//! the website since the installation, then with what the installer brought, then with the program's own files.
//! `keep_current` compares both with the website after the sign-in and fetches what is new or different.
use std::{borrow::Cow, collections::{HashMap, HashSet}, fs, path::{Path, PathBuf}, sync::{Arc, OnceLock}, time::Duration};

use serde::Deserialize;
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager, utils::assets::{AssetKey, AssetsIter, CspHash}};

use crate::loopback_access::LoopbackAccess;

pub(crate) const PATH: &str = "/api/v2/desktop-content";
/// Told to the pages when files have arrived.
const CHANGED: &str = "site-content-changed";
const FILE_LIMIT: u64 = 32 * 1024 * 1024;
/// The same limits as on the website.
const BATCH_FILES: usize = 200;
const BATCH_BYTES: u64 = 16 << 20;
static FETCHED: OnceLock<PathBuf> = OnceLock::new();

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Listed {
    name: String,
    pub sha256: String,
    pub size_bytes: u64,
}

/// Only pictures, models and lessons: pages and scripts come with the program.
fn valid(name: &str) -> bool {
    let parts: Vec<_> = name.split('/').collect();
    let safe = name.len() <= 240 && parts.iter().all(|part| {
        !part.is_empty() && !part.starts_with('.') && !part.ends_with('.') && part.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    });
    let kind = name.rsplit_once('.').map_or("", |(_, kind)| kind);
    safe && match parts[0] {
        "web" => parts.len() > 2 && matches!(parts[1], "models3d" | "visual-v62") && matches!(kind, "glb" | "glbz" | "png" | "webp" | "jpg"),
        "knowledge-v2" => matches!(kind, "jpg" | "png" | "webp" | "html") || matches!(name, "knowledge-v2/runtime/runtime.js" | "knowledge-v2/runtime/runtime.css"),
        "models-3d" => parts.len() == 3 && parts[1] == "files" && parts[2].len() == 32 && parts[2].bytes().all(|c| c.is_ascii_hexdigit()),
        _ => false,
    }
}

fn installed() -> Option<&'static Path> {
    static INSTALLED: OnceLock<Option<PathBuf>> = OnceLock::new();
    INSTALLED.get_or_init(|| crate::site::data("content")).as_deref()
}

fn read_below(root: &Path, name: &str) -> Option<Vec<u8>> {
    let path = root.join(name);
    let size = fs::symlink_metadata(&path).ok().filter(|info| info.is_file())?.len();
    (size <= FILE_LIMIT).then(|| fs::read(path).ok())?
}

pub(crate) fn read(name: &str) -> Option<Vec<u8>> {
    if !crate::site::edition() || !valid(name) {
        return None;
    }
    FETCHED.get().and_then(|root| read_below(root, name)).or_else(|| read_below(installed()?, name))
}

/// What only the installer brings: the free articles, and what the 3D library had published.
pub(crate) fn installed_file(name: &str) -> Option<Vec<u8>> {
    if !crate::site::edition() { return None }
    read_below(installed()?, name)
}

pub(crate) struct Overlay(Box<dyn tauri::Assets<tauri::Wry>>);

impl Overlay {
    pub(crate) fn install(context: &mut tauri::Context<tauri::Wry>) {
        struct Nothing;
        impl tauri::Assets<tauri::Wry> for Nothing {
            fn get(&self, _: &AssetKey) -> Option<Cow<'_, [u8]>> { None }
            fn iter(&self) -> Box<AssetsIter<'_>> { Box::new(std::iter::empty()) }
            fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> { Box::new(std::iter::empty()) }
        }
        let program = context.set_assets(Box::new(Nothing));
        context.set_assets(Box::new(Overlay(program)));
    }
}

impl tauri::Assets<tauri::Wry> for Overlay {
    fn setup(&self, app: &tauri::App<tauri::Wry>) { self.0.setup(app) }
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        read(&format!("web{}", key.as_ref())).map(Cow::Owned).or_else(|| self.0.get(key))
    }
    fn iter(&self) -> Box<AssetsIter<'_>> { self.0.iter() }
    fn csp_hashes(&self, path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> { self.0.csp_hashes(path) }
}

fn digest(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }

/// The files to fetch. A copy that was installed without data gets the articles' files when they are opened.
fn missing(listed: &[Listed], fetched: &Path, installed: Option<&Path>, lessons: bool) -> Result<Vec<Listed>, String> {
    let mut names = HashSet::new();
    if listed.iter().any(|file| !valid(&file.name) || !crate::portable::valid_hash(&file.sha256) || file.size_bytes > FILE_LIMIT || !names.insert(file.name.as_str())) {
        return Err("SITE_CONTENT_INVALID".into());
    }
    let same = |root: &Path, file: &Listed| {
        fs::metadata(root.join(&file.name)).is_ok_and(|info| info.len() == file.size_bytes)
            && read_below(root, &file.name).is_some_and(|bytes| digest(&bytes) == file.sha256)
    };
    Ok(listed.iter().filter(|file| lessons || !file.name.starts_with("knowledge-v2/")).filter(|file| {
        // A fetched file goes before the installed one, so an old one must not stay in its way.
        if fetched.join(&file.name).exists() { !same(fetched, file) } else { !installed.is_some_and(|root| same(root, file)) }
    }).cloned().collect())
}

fn batches(files: &[Listed]) -> Vec<Vec<Listed>> {
    let mut result: Vec<Vec<Listed>> = Vec::new();
    let (mut size, mut seen) = (0, HashSet::new());
    for file in files.iter().filter(|file| seen.insert(file.sha256.as_str())) {
        if result.last().is_none_or(|batch| batch.len() == BATCH_FILES || size + file.size_bytes > BATCH_BYTES) {
            result.push(Vec::new());
            size = 0;
        }
        size += file.size_bytes;
        result.last_mut().unwrap().push(file.clone());
    }
    result
}

fn save(root: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    let path = root.join(name);
    fs::create_dir_all(path.parent().unwrap())?;
    let temporary = path.with_extension("new");
    fs::write(&temporary, bytes)?;
    fs::rename(temporary, path)
}

/// Keeps every file of an answer that is right; the names that share a content are written each.
fn unpack(root: &Path, batch: &[Listed], wanted: &HashMap<String, Vec<String>>, answer: &[u8]) -> Result<(), String> {
    let mut rest = answer;
    for file in batch {
        let (bytes, next) = rest.split_at_checked(file.size_bytes as usize).ok_or("SITE_CONTENT_INVALID")?;
        if digest(bytes) != file.sha256 { return Err("SITE_CONTENT_INVALID".into()) }
        for name in &wanted[&file.sha256] {
            save(root, name, bytes).map_err(|_| "SITE_CONTENT_WRITE_FAILED")?;
        }
        rest = next;
    }
    if rest.is_empty() { Ok(()) } else { Err("SITE_CONTENT_INVALID".into()) }
}

/// Files that the website no longer has.
fn clean(root: &Path, folder: &Path, listed: &HashSet<&str>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            clean(root, &path, listed);
        } else if let Some(name) = path.strip_prefix(root).ok().and_then(Path::to_str) {
            if !listed.contains(name.replace('\\', "/").as_str()) { let _ = fs::remove_file(&path); }
        }
    }
}

async fn update(access: &LoopbackAccess, root: &Path) -> Result<bool, String> {
    let listed = access.site_content_list().await?;
    let lessons = crate::site::data("catalog").is_some();
    let (files, folder) = (listed.clone(), root.to_owned());
    let files = tauri::async_runtime::spawn_blocking(move || missing(&files, &folder, installed(), lessons)).await.map_err(|_| "SITE_CONTENT_FAILED")??;
    let mut wanted: HashMap<String, Vec<String>> = HashMap::new();
    for file in &files { wanted.entry(file.sha256.clone()).or_default().push(file.name.clone()); }
    if let Some(space) = files.iter().map(|file| file.size_bytes).reduce(|a, b| a + b) {
        crate::portable::check_space(root, space)?;
    }
    for batch in batches(&files) {
        let answer = access.site_content_files(&batch).await?;
        unpack(root, &batch, &wanted, &answer)?;
    }
    clean(root, root, &listed.iter().map(|file| file.name.as_str()).collect());
    Ok(!files.is_empty())
}

/// Quiet: nothing here may disturb the work. What is missing is said by the page that needs it.
pub(crate) fn keep_current(app: &tauri::AppHandle, data: &Path, access: Arc<LoopbackAccess>) {
    let root = data.join("site-content");
    if !crate::site::edition() || fs::create_dir_all(&root).is_err() || crate::portable::no_link_chain(&root).is_err() || FETCHED.set(root.clone()).is_err() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            // The first pages come first. Before the sign-in there is nothing to ask for.
            tokio::time::sleep(Duration::from_secs(15)).await;
            if access.project_session().is_err() { continue }
            match update(&access, &root).await {
                Ok(changed) => {
                    if changed { let _ = app.emit(CHANGED, ()); }
                    tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
                }
                Err(error) => {
                    eprintln!("site content: {error}");
                    tokio::time::sleep(Duration::from_secs(5 * 60)).await;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listed(name: &str, content: &[u8]) -> Listed {
        Listed { name: name.into(), sha256: digest(content), size_bytes: content.len() as u64 }
    }

    #[test]
    fn only_pictures_models_and_lessons_are_taken() {
        for name in ["web/models3d/files/a1.glbz", "web/visual-v62/assets/chain/cell.glb", "web/visual-v62/previews/typical-house.webp",
            "knowledge-v2/assets/covers/pv-01-landscape.jpg", "knowledge-v2/demos/01-pv.html", "knowledge-v2/runtime/runtime.js",
            "models-3d/files/0123456789abcdef0123456789abcdef"] {
            assert!(valid(name), "{name}");
        }
        for name in ["web/index.html", "web/visual-v62/scene.js", "web/visual-v62/../index.html", "web/assets/a.png", "web//models3d/a.png", "interior/a.glbz",
            "knowledge-v2/runtime/other.js", "models-3d/files/x", "models-3d/current.json", "web\\models3d\\a.png", "/web/models3d/a.png", "C:/web/models3d/a.png"] {
            assert!(!valid(name), "{name}");
        }
    }

    #[test]
    fn new_and_changed_files_are_fetched_and_old_ones_removed() {
        let (fetched, installed) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (one, two, old) = ("web/models3d/thumbs/one.webp", "web/models3d/thumbs/two.webp", "web/models3d/thumbs/old.webp");
        save(installed.path(), one, b"one").unwrap();
        save(installed.path(), two, b"before").unwrap();
        save(fetched.path(), old, b"old").unwrap();
        let list = [listed(one, b"one"), listed(two, b"after"), listed("web/models3d/thumbs/same.webp", b"after"), listed("knowledge-v2/assets/thumbs/a.jpg", b"picture")];
        let names = |files: Vec<Listed>| files.into_iter().map(|file| file.name).collect::<Vec<_>>();
        let files = missing(&list, fetched.path(), Some(installed.path()), false).unwrap();
        assert_eq!(names(files.clone()), [two, "web/models3d/thumbs/same.webp"]);
        assert_eq!(missing(&list, fetched.path(), Some(installed.path()), true).unwrap().len(), 3);

        let batch = batches(&files);
        assert_eq!((batch.len(), batch[0].len()), (1, 1)); // one content, two names
        let wanted = HashMap::from([(digest(b"after"), names(files))]);
        assert!(unpack(fetched.path(), &batch[0], &wanted, b"other").is_err());
        assert!(unpack(fetched.path(), &batch[0], &wanted, b"afterwards").is_err());
        unpack(fetched.path(), &batch[0], &wanted, b"after").unwrap();
        assert!(missing(&list, fetched.path(), Some(installed.path()), false).unwrap().is_empty());
        clean(fetched.path(), fetched.path(), &list.iter().map(|file| file.name.as_str()).collect());
        assert!(read_below(fetched.path(), two).is_some() && read_below(fetched.path(), old).is_none());

        // The website went back to the installed file: the fetched one must not stay in front of it.
        assert_eq!(names(missing(&[listed(two, b"before")], fetched.path(), Some(installed.path()), false).unwrap()), [two]);
        assert!(missing(&[listed("web/index.html", b"x")], fetched.path(), None, false).is_err());
    }

    #[test]
    fn the_pages_get_the_files_of_the_website_first() {
        if !crate::site::edition() { return }
        struct Program;
        impl tauri::Assets<tauri::Wry> for Program {
            fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> { key.as_ref().ends_with("own.webp").then(|| b"own".as_slice().into()) }
            fn iter(&self) -> Box<AssetsIter<'_>> { Box::new(std::iter::empty()) }
            fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> { Box::new(std::iter::empty()) }
        }
        let folder = tempfile::tempdir().unwrap();
        save(folder.path(), "web/models3d/thumbs/one.webp", b"one").unwrap();
        save(folder.path(), "web/index.html", b"other").unwrap();
        FETCHED.set(folder.path().to_owned()).unwrap();
        let pages = Overlay(Box::new(Program));
        let get = |path: &str| tauri::Assets::get(&pages, &path.into()).map(|bytes| bytes.into_owned());
        assert_eq!(get("models3d/thumbs/one.webp").unwrap(), b"one");
        assert_eq!(get("models3d/thumbs/own.webp").unwrap(), b"own");
        assert!(get("index.html").is_none() && get("models3d/thumbs/none.webp").is_none());
    }

    #[test]
    #[ignore = "needs a copy of an installed site edition beside the test program"]
    fn the_content_of_a_real_package_is_read() {
        let basic = crate::knowledge_bundle::basic().unwrap().expect("free articles");
        let cards = basic["cards"].as_array().unwrap();
        let pictures = cards.iter().filter_map(|card| card["reader"]["thumbnail"].as_str()).filter(|name| read(&name[1..]).is_some()).count();
        let models = fs::read_dir(installed().unwrap().join("web/models3d/files")).unwrap().flatten()
            .filter(|entry| read(&format!("web/models3d/files/{}", entry.file_name().to_string_lossy())).is_some()).count();
        println!("{} articles, {pictures} pictures, {models} models", cards.len());
        assert!(!cards.is_empty() && pictures > 0 && models > 0);
    }

    #[test]
    fn requests_stay_within_the_limits_of_the_website() {
        let files: Vec<_> = (0..450).map(|index| listed(&format!("web/models3d/files/{index}.glbz"), format!("{index}").as_bytes())).collect();
        assert_eq!(batches(&files).iter().map(Vec::len).collect::<Vec<_>>(), [200, 200, 50]);
        let big: Vec<_> = (0..3).map(|index| Listed { size_bytes: 10 << 20, ..files[index].clone() }).collect();
        assert_eq!(batches(&big).len(), 3);
    }
}
