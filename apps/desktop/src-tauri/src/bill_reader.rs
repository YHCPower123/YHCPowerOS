//! What recognises electricity bills. It is larger than the whole program and many never use it, so the site edition
//! fetches it from the website the first time, or the installer brings it. The program knows its checksum
//! (`build-site-desktop.py`). Copies from before 0.2.37 keep the one they have (`InstalledCopy.cs`).
use std::{fs, path::{Path, PathBuf}};

use tauri::{Emitter, Manager};

use crate::{portable::{self, Artifact}, site, site_software_update::{FORM, PATH}, software_update};

const NAME: &str = "bill-reader.zip";
const PROGRESS: &str = "bill-reader-progress";
const MISSING: &str = "BILL_ZIP_READER_UNAVAILABLE";
const FAILED: &str = "BILL_ZIP_READER_DOWNLOAD";

struct Wanted {
    sha256: String,
    size: u64,
}

fn wanted(resources: &Path) -> Option<Wanted> {
    let text = fs::read_to_string(portable::runtime_path(resources, "bill-reader/bill-reader.txt").ok()?).ok()?;
    let (sha256, size) = text.trim_end().split_once('\t')?;
    Some(Wanted { sha256: sha256.into(), size: size.parse().ok()? }).filter(|wanted| portable::valid_hash(&wanted.sha256))
}

fn complete(path: &Path, wanted: &Wanted) -> bool {
    fs::symlink_metadata(path).is_ok_and(|info| info.is_file() && info.len() == wanted.size)
        && portable::no_link_chain(path).is_ok() && portable::hash_file(path).is_ok_and(|sha256| sha256 == wanted.sha256)
}

/// Kept from an older copy, brought by the installer, or fetched before.
fn found(resources: &Path, fetched: &Path, wanted: &Wanted) -> Option<PathBuf> {
    [portable::runtime_path(resources, "bill-reader/bill-reader.zip").ok(), site::data("components").map(|folder| folder.join(NAME)), Some(fetched.join(NAME))]
        .into_iter().flatten().find(|path| complete(path, wanted))
}

/// The reader for this program, fetched when it is not here yet. A download that was cut off goes on where it stopped.
pub(crate) async fn ready(app: &tauri::AppHandle, resources: &Path) -> Result<Option<PathBuf>, String> {
    static FLIGHT: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
    if !site::edition() { return Ok(None) }
    let _flight = FLIGHT.lock().await;
    let folder = app.path().app_local_data_dir().map_err(|_| MISSING)?.join("components");
    let (resources, place) = (resources.to_owned(), folder.clone());
    let (wanted, path) = tauri::async_runtime::spawn_blocking(move || {
        let wanted = wanted(&resources).ok_or(MISSING)?;
        let path = found(&resources, &place, &wanted);
        Ok::<_, String>((wanted, path))
    }).await.map_err(|_| MISSING)??;
    if path.is_some() { return Ok(path) }
    let origin = site::current().ok_or(MISSING)?.origin;
    fs::create_dir_all(&folder).map_err(|_| FAILED)?;
    portable::no_link_chain(&folder)?;
    let part = folder.join(format!("{}.part", wanted.sha256));
    let start = fs::symlink_metadata(&part).ok().filter(|info| info.is_file() && info.len() < wanted.size).map_or(0, |info| info.len());
    if start == 0 { let _ = fs::remove_file(&part); }
    portable::check_space(&folder, wanted.size - start).map_err(|_| "BILL_ZIP_READER_SPACE")?;
    let mut file = fs::OpenOptions::new().write(true).create(true).truncate(false).open(&part).map_err(|_| FAILED)?;
    let artifact = Artifact { url: format!("{origin}{PATH}/{}{FORM}", wanted.sha256), size_bytes: wanted.size, sha256: wanted.sha256.clone(), signature: String::new() };
    let mut told = None;
    software_update::fetch(&artifact, &mut file, start, &mut |size| {
        let percent = size * 100 / wanted.size;
        if told.replace(percent) != Some(percent) {
            let _ = app.emit(PROGRESS, serde_json::json!({ "percent": percent, "sizeBytes": wanted.size }));
        }
        Ok(())
    }).await.map_err(|error| if error == "SOFTWARE_DOWNLOAD_LIMIT" { "BILL_ZIP_READER_LIMIT" } else { FAILED })?;
    drop(file);
    tauri::async_runtime::spawn_blocking(move || {
        if !complete(&part, &wanted) {
            let _ = fs::remove_file(&part);
            return Err(FAILED.into());
        }
        let target = folder.join(NAME);
        fs::rename(&part, &target).map_err(|_| FAILED)?;
        // What an earlier version had begun to fetch.
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            if entry.path().extension().is_some_and(|kind| kind == "part") { let _ = fs::remove_file(entry.path()); }
        }
        Ok(Some(target))
    }).await.map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn only_a_complete_reader_counts() {
        let folder = tempfile::tempdir().unwrap();
        let wanted = Wanted { sha256: format!("{:x}", Sha256::digest(b"reader")), size: 6 };
        let path = folder.path().join(NAME);
        assert!(!complete(&path, &wanted));
        for (content, expected) in [(b"reade".as_slice(), false), (b"readex", false), (b"reader", true)] {
            fs::write(&path, content).unwrap();
            assert_eq!(complete(&path, &wanted), expected);
        }
    }
}
