//! The brand of the OEM package that this copy was installed from.
//!
//! The launcher leaves the signed description, the logo and a record of the
//! installation in `installation-source`. They choose only the name and logo that
//! are shown without an account brand; they never grant an account anything.
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tempfile::NamedTempFile;
use uuid::Uuid;

use crate::{oem_portable::PackageShortcut, portable};

pub(crate) const FOLDER: &str = "installation-source";
const DESCRIPTOR: &str = "oem-brand.json";
const SIGNATURE: &str = "oem-brand.sig";
const LOGO: &str = "oem-logo.png";
/// The brand of an OEM package, which an update of the site edition carries on.
pub(crate) const BRAND: [&str; 3] = [DESCRIPTOR, SIGNATURE, LOGO];
const INSTALLATION: &str = "installation.dat";
/// The same words are in `OemDesktopPackage.cs`.
const PURPOSE: &[u8] = b"YHCPowerOS:installation-source:v1";
const STATE: &str = "source-brand.json";
const CHECK_AGAIN: Duration = Duration::from_secs(30 * 60);
const RETRY: Duration = Duration::from_secs(5 * 60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Source {
    pub organization: Uuid,
    name: String,
    logo: Vec<u8>,
    digest: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Descriptor {
    pub schema_version: u32,
    pub organization_id: Uuid,
    pub environment: String,
    pub display_name: String,
    pub logo_sha256: String,
    pub installer_sha256: String,
    pub installer_signature_sha256: String,
}

/// The last answer of the server about this package. Without one the brand is shown.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct State {
    package: String,
    active: bool,
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn read_file(folder: &Path, name: &str, limit: u64) -> Option<Vec<u8>> {
    let path = folder.join(name);
    portable::no_link_chain(&path).ok()?;
    let metadata = portable::no_link(&path).ok()?;
    if !metadata.is_file() || !(1..=limit).contains(&metadata.len()) {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path).ok()?.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= limit).then_some(bytes)
}

/// Anything missing, changed, signed by someone else or copied from another
/// installation gives no brand at all.
fn read(exe: &Path, public_key: &[u8], environment: &str) -> Option<Source> {
    let folder = exe.parent()?.join(FOLDER);
    let descriptor = read_file(&folder, DESCRIPTOR, 4096)?;
    let signature = read_file(&folder, SIGNATURE, 512)?;
    ring::signature::UnparsedPublicKey::new(&ring::signature::RSA_PKCS1_2048_8192_SHA256, public_key)
        .verify(&descriptor, &signature)
        .ok()?;
    let signed: Descriptor = serde_json::from_slice(&descriptor).ok()?;
    let digest = sha(&descriptor);
    let record = read_file(&folder, INSTALLATION, 64 * 1024)?;
    let record = String::from_utf8(crate::protected_data::seal(&record, false, PURPOSE).ok()?).ok()?;
    let (package, installed) = record.split_once('\n')?;
    if package != digest || fs::canonicalize(installed).ok()? != fs::canonicalize(exe).ok()? {
        return None;
    }
    let logo = read_file(&folder, LOGO, 4 * 1024 * 1024)?;
    let name = signed.display_name;
    let valid = signed.schema_version == 1
        && !signed.organization_id.is_nil()
        && signed.environment == environment
        && signed.logo_sha256 == sha(&logo)
        && logo.starts_with(b"\x89PNG\r\n\x1a\n")
        && !name.trim().is_empty()
        && name.trim() == name
        && name.encode_utf16().count() <= 80
        && !name.chars().any(char::is_control);
    valid.then_some(Source { organization: signed.organization_id, name, logo, digest })
}

fn last_state(path: &Path, source: &Source) -> bool {
    path.parent()
        .and_then(|folder| read_file(folder, STATE, 1024))
        .and_then(|bytes| serde_json::from_slice::<State>(&bytes).ok())
        .filter(|state| state.package == source.digest)
        .is_none_or(|state| state.active)
}

fn save_state(path: &Path, source: &Source, active: bool) -> Option<()> {
    let folder = path.parent()?;
    fs::create_dir_all(folder).ok()?;
    portable::no_link_chain(folder).ok()?;
    let mut temp = NamedTempFile::new_in(folder).ok()?;
    let state = State { package: source.digest.clone(), active };
    temp.write_all(&serde_json::to_vec(&state).ok()?).ok()?;
    temp.persist(path).ok()?;
    Some(())
}

/// Only a clear answer changes what is shown. No network and any server error keep the last state.
fn after_check(shown: bool, answer: &Result<Value, String>) -> (bool, Duration) {
    match answer.as_ref().ok().and_then(|value| value["active"].as_bool()) {
        Some(active) => (active, CHECK_AGAIN),
        None => (shown, RETRY),
    }
}

/// The files cannot change while the program runs, so they are checked once.
fn source() -> Option<&'static Source> {
    static SOURCE: OnceLock<Option<Source>> = OnceLock::new();
    SOURCE
        .get_or_init(|| {
            let key = STANDARD.decode(crate::site::brand_key()?).ok()?;
            crate::green_software_update::root().ok()?;
            read(&std::env::current_exe().ok()?, &key, crate::site::environment()?)
        })
        .as_ref()
}

/// The OEM organization of this copy's package; a new account made here belongs to its OEM user.
pub(crate) fn organization() -> Option<Uuid> {
    source().map(|source| source.organization)
}

/// Short on purpose: the shortcut's record has a long name, and Windows refuses to move a file
/// to a path of more than 259 characters.
fn state_folder(data: &Path, exe: &Path) -> PathBuf {
    let id = sha(exe.to_string_lossy().to_lowercase().as_bytes());
    data.join("oem-package").join(&id[..16])
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    let data = app.path().app_local_data_dir().ok()?;
    Some(state_folder(&data, &std::env::current_exe().ok()?).join(STATE))
}

static SHOWN: Mutex<Option<bool>> = Mutex::new(None);

fn shown(app: &AppHandle, source: &Source) -> bool {
    let Ok(mut shown) = SHOWN.lock() else { return false };
    *shown.get_or_insert_with(|| state_path(app).is_none_or(|path| last_state(&path, source)))
}

/// What to show without an account brand; null means 源和储.
pub(crate) fn view(app: &AppHandle) -> Value {
    match source().filter(|source| shown(app, source)) {
        Some(source) => json!({
            "name": source.name,
            "logoUrl": format!("data:image/png;base64,{}", STANDARD.encode(&source.logo)),
        }),
        None if crate::site::edition() => crate::site::current().map_or(Value::Null, crate::site::Site::brand),
        None => portable::read_packaged_brand().unwrap_or(Value::Null),
    }
}

#[tauri::command]
pub(crate) fn read_desktop_brand(app: AppHandle) -> Value {
    view(&app)
}

/// The shortcut that the package created shows the same brand as the program. The names are
/// those that the launcher uses (`StandardPortableDesktop.cs`).
fn follow_shortcut(app: &AppHandle, source: &Source, active: bool) -> Option<()> {
    let exe = std::env::current_exe().ok()?;
    let desktop = app.path().desktop_dir().ok()?;
    let state = state_path(app)?;
    let state = state.parent()?;
    fs::create_dir_all(state).ok()?;
    // The installer of the site edition adds nothing to a name.
    let edition = if !crate::site::edition() && option_env!("YHC_PRODUCT_ENVIRONMENT") == Some("staging") { " 测试版" } else { "" };
    PackageShortcut {
        executable: &exe,
        desktop: &desktop,
        state_dir: state,
        brand_name: &format!("{}{edition}", source.name),
        brand_icon: &exe.parent()?.join(FOLDER).join("icon.ico"),
        standard_name: &crate::site::current().map_or_else(|| format!("源和储 YHCPowerOS{edition}"), |site| site.name.clone()),
    }
    .follow(active)
    .ok()
}

/// Asks whether the package's benefit is active. A standard installation asks nothing.
pub(crate) fn start_checks(app: &AppHandle) {
    let Some(source) = source() else { return };
    let app = app.clone();
    let _ = std::thread::Builder::new().name("package-brand-check".into()).spawn(move || {
        loop {
            let before = shown(&app, source);
            let answer = app
                .state::<std::sync::Arc<crate::product_account::AccountAccess>>()
                .oem_package_status(source.organization);
            let (active, wait) = after_check(before, &answer);
            if active != before {
                if let Some(path) = state_path(&app) {
                    let _ = save_state(&path, source, active);
                }
                if let Ok(mut shown) = SHOWN.lock() {
                    *shown = Some(active);
                }
            }
            let _ = follow_shortcut(&app, source, active);
            std::thread::sleep(wait);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::ffi::OsStrExt;

    // Signed once with a key that was thrown away.
    const FIXTURE: &str = include_str!("../tests/fixtures/oem-source.json");

    struct Installed {
        root: tempfile::TempDir,
        key: Vec<u8>,
        exe: PathBuf,
    }

    fn bytes(name: &str) -> Vec<u8> {
        let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
        STANDARD.decode(fixture[name].as_str().unwrap()).unwrap()
    }

    fn record(folder: &Path, descriptor: &[u8], exe: &Path) {
        let text = format!("{}\n{}", sha(descriptor), exe.display());
        let sealed = crate::protected_data::seal(text.as_bytes(), true, PURPOSE).unwrap();
        fs::write(folder.join(INSTALLATION), sealed).unwrap();
    }

    fn install() -> Installed {
        let root = tempfile::tempdir().unwrap();
        let exe = root.path().join("YHCPowerOS.exe");
        fs::write(&exe, "program").unwrap();
        let folder = root.path().join(FOLDER);
        fs::create_dir(&folder).unwrap();
        for (file, field) in [(DESCRIPTOR, "descriptor"), (SIGNATURE, "signature"), (LOGO, "logo")] {
            fs::write(folder.join(file), bytes(field)).unwrap();
        }
        record(&folder, &bytes("descriptor"), &exe);
        Installed { root, key: bytes("publicKey"), exe }
    }

    impl Installed {
        fn read(&self) -> Option<Source> {
            read(&self.exe, &self.key, "staging")
        }
        fn file(&self, name: &str) -> PathBuf {
            self.root.path().join(FOLDER).join(name)
        }
    }

    #[test]
    fn the_shortcut_record_fits_the_windows_path_limit() {
        // The longest Windows user name and the longest name of our data folder.
        let data = Path::new(r"C:\Users").join("用".repeat(20))
            .join(r"AppData\Local\com.yhcpoweros.product.staging.installer-trial-18490");
        let record = format!("oem-shortcut-{}.json", "0".repeat(64));
        let path = state_folder(&data, Path::new(r"C:\YHCPowerOS.exe")).join(record);
        assert!(path.as_os_str().encode_wide().count() < 240);
    }

    #[test]
    fn a_signed_package_gives_its_name_and_logo() {
        let installed = install();
        let source = installed.read().unwrap();
        assert_eq!(source.name, "样品能源");
        assert_eq!(source.logo, bytes("logo"));
        assert!(read(&installed.exe, &installed.key, "production").is_none());
    }

    #[test]
    fn a_standard_installation_has_no_package_brand() {
        let installed = install();
        fs::remove_dir_all(installed.root.path().join(FOLDER)).unwrap();
        assert!(installed.read().is_none());
        // Earlier packages left only the shortcut icon.
        fs::create_dir(installed.root.path().join(FOLDER)).unwrap();
        fs::write(installed.file("icon.ico"), "icon").unwrap();
        assert!(installed.read().is_none());
    }

    #[test]
    fn changed_missing_or_foreign_files_give_no_brand() {
        for name in [DESCRIPTOR, SIGNATURE, LOGO, INSTALLATION] {
            let installed = install();
            let mut body = fs::read(installed.file(name)).unwrap();
            let middle = body.len() / 2;
            body[middle] ^= 1;
            fs::write(installed.file(name), body).unwrap();
            assert!(installed.read().is_none(), "changed {name}");
            fs::remove_file(installed.file(name)).unwrap();
            assert!(installed.read().is_none(), "missing {name}");
        }
        let installed = install();
        fs::write(installed.file(SIGNATURE), bytes("foreignSignature")).unwrap();
        assert!(installed.read().is_none(), "signed with another key");
    }

    #[test]
    fn brand_files_copied_to_another_installation_give_no_brand() {
        let (first, second) = (install(), install());
        fs::copy(first.file(INSTALLATION), second.file(INSTALLATION)).unwrap();
        assert!(second.read().is_none());
        assert!(first.read().is_some());
        // A record of another package does not fit either.
        record(&first.root.path().join(FOLDER), b"another package", &first.exe);
        assert!(first.read().is_none());
    }

    #[test]
    fn only_a_clear_answer_changes_the_brand_and_the_last_one_is_kept() {
        let source = install().read().unwrap();
        let data = tempfile::tempdir().unwrap();
        let path = data.path().join("installation").join(STATE);
        assert!(last_state(&path, &source), "shown from the first start");
        let active = Ok(json!({"active": true}));
        let expired = Ok(json!({"active": false}));
        let unclear = [
            Err("ACCOUNT_NETWORK_FAILED".to_owned()),
            Err("ACCOUNT_ATTEMPTS_LIMITED".to_owned()),
            Err("ACCOUNT_SERVICE_UNAVAILABLE".to_owned()),
            Ok(Value::Null),
            Ok(json!({"active": "no"})),
        ];
        // First start, expiry, renewal: after each, an unclear answer and a restart change nothing.
        for (answer, expected) in [(&active, true), (&expired, false), (&active, true)] {
            let (now, wait) = after_check(last_state(&path, &source), answer);
            assert_eq!((now, wait), (expected, CHECK_AGAIN));
            save_state(&path, &source, now).unwrap();
            for answer in &unclear {
                assert_eq!(after_check(last_state(&path, &source), answer), (expected, RETRY));
            }
        }
        save_state(&path, &source, false).unwrap();
        let other = Source { digest: "another package".into(), ..source };
        assert!(last_state(&path, &other), "the state belongs to one package");
    }
}
