//! Makes the package that a user hands to their own customers. Everything comes from the program
//! installed on this computer; the server only checks the benefit and signs the brand description.
//!
//! What may go into a package is settled by a chain that starts with our signature: the installer
//! kept by the installation (`installation-kit`) is signed, it carries the hash of the release's
//! file list, and that list has the hash of every program file. Nothing else is read, so projects,
//! settings, sign-in state and the brand files of this installation cannot get in.
//!
//! The site edition has no signature of ours: the website signs brands only for installers that it made itself. Its
//! base data (`site-data`) goes into the package as well, with a list of its own.
use std::{
    fs::{self, File},
    io::{self, Read, Seek, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::Method;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tempfile::NamedTempFile;
use uuid::Uuid;
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::{
    oem_runtime::{Envelope, INVALID, LOCAL, PREFIX, environment, lease, save_brand, sha, verify_envelope},
    oem_source, portable,
};

const STARTER: &str = "双击绿色安装.exe";
const PROGRAM: &str = "程序压缩包.zip";
const README: &str = "安装前阅读.txt";
const RELEASE_README: &[u8] = include_bytes!("../../../../scripts/release/安装前阅读.txt");
const SITE_README: &[u8] = include_bytes!("../../../../scripts/release/站点安装前阅读.txt");
const APP: &str = "YHCPowerOS.exe";
const FILE_LIST: &str = "SHA256SUMS.txt";
const KIT: &str = "installation-kit";
/// The same names are in `StandardPortablePayload.cs`.
const SITE_DATA: &str = "site-data";
const SITE_DATA_LIST: &str = ".oem/data.txt";
const MAX_INSTALLER: u64 = 2 * 1024 * 1024;
const MAX_FILE_LIST: u64 = 32 * 1024 * 1024;
const UNFINISHED: &str = ".yhcpower-package-";

const NO_KIT: &str = "OEM_PACKAGE_KIT_MISSING";
const CHANGED: &str = "OEM_PROGRAM_FILES_CHANGED";
const DISK_FULL: &str = "OEM_DISK_FULL";
const CANCELLED: &str = "OEM_PACKAGE_CANCELLED";

static RUNNING: Mutex<()> = Mutex::new(());
static CANCEL: AtomicBool = AtomicBool::new(false);
/// The only path the account page may open afterwards.
static LAST_PACKAGE: Mutex<Option<PathBuf>> = Mutex::new(None);

struct ReleaseFile {
    name: String,
    size: u64,
    sha256: String,
}

struct Release {
    installer: Vec<u8>,
    /// None in the site edition.
    signature: Option<Vec<u8>>,
    list: Vec<u8>,
    files: Vec<ReleaseFile>,
    /// Without a checksum: the list for these is made while they are packed.
    data: Vec<(String, u64)>,
}

fn read_small(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path).ok()?.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (!bytes.is_empty() && bytes.len() as u64 <= limit).then_some(bytes)
}

fn read_list(list: &[u8]) -> Option<Vec<ReleaseFile>> {
    let files = std::str::from_utf8(list).ok()?.lines().map(|line| {
        let mut parts = line.split('\t');
        let (sha256, size, name) = (parts.next()?, parts.next()?.parse().ok()?, parts.next()?);
        let plain = |part: &str| !part.is_empty() && part != "." && part != ".." && !part.contains(['\\', ':']);
        (parts.next().is_none() && portable::valid_hash(sha256) && name.split('/').all(plain))
            .then(|| ReleaseFile { name: name.into(), size, sha256: sha256.into() })
    }).collect::<Option<Vec<_>>>()?;
    files.iter().any(|file| file.name == APP).then_some(files)
}

fn site_data(root: &Path, folder: &str, files: &mut Vec<(String, u64)>) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(root.join(folder)) else { return Ok(()) };
    for entry in entries {
        let entry = entry.map_err(|_| CHANGED)?;
        let name = format!("{folder}/{}", entry.file_name().to_str().ok_or(CHANGED)?);
        let metadata = portable::no_link(&entry.path())?;
        if metadata.is_dir() { site_data(root, &name, files)? } else { files.push((name, metadata.len())) }
    }
    Ok(())
}

/// What this installation may pack, after checking our signature. Without a key the website checks the installer.
fn read_release(root: &Path, key: Option<&str>) -> Result<Release, String> {
    let kit = root.join(KIT);
    let path = kit.join("installer.exe");
    let installer = read_small(&path, MAX_INSTALLER).ok_or(NO_KIT)?;
    let list = read_small(&root.join(FILE_LIST), MAX_FILE_LIST).ok_or(CHANGED)?;
    let (mut signature, mut data) = (None, Vec::new());
    if let Some(key) = key {
        let bytes = read_small(&kit.join("installer.exe.minisig"), 4096).ok_or(NO_KIT)?;
        portable::verify_signature(&path, key, &STANDARD.encode(&bytes)).map_err(|_| CHANGED)?;
        signature = Some(bytes);
    } else {
        site_data(root, SITE_DATA, &mut data)?;
        data.sort();
    }
    // The installer refuses a package with another list, so it holds the hash of the right one.
    let expected = sha(&list);
    if !installer.windows(expected.len()).any(|part| part == expected.as_bytes()) {
        return Err(CHANGED.into());
    }
    let files = read_list(&list).ok_or(CHANGED)?;
    Ok(Release { installer, signature, list, files, data })
}

fn write_error(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => DISK_FULL,
        _ => LOCAL,
    }.into()
}

fn zip_error(error: zip::result::ZipError) -> String {
    match error {
        zip::result::ZipError::Io(error) => write_error(&error),
        _ => LOCAL.into(),
    }
}

/// Writes one archive with one folder holding the three files, so unpacking keeps them together.
/// The program archive is written straight into it, which needs no second copy on the disk. Each
/// file is checked against the list while it is read, so what is packed is what was checked.
fn write_package<W: Write + Seek>(
    output: W,
    root: &Path,
    release: &Release,
    brand: &[(&str, &[u8])],
    folder: &str,
    progress: &mut dyn FnMut(u64),
    cancelled: &dyn Fn() -> bool,
) -> Result<W, String> {
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let packed = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut outer = ZipWriter::new(output);
    outer.start_file(format!("{folder}/{PROGRAM}"), stored).map_err(zip_error)?;
    let mut inner = ZipWriter::new_stream(&mut outer);
    let mut buffer = vec![0u8; 256 * 1024];
    let mut data_list = String::new();
    let program = release.files.iter().map(|file| (file.name.as_str(), file.size, Some(&file.sha256)));
    for (name, expected, sha256) in program.chain(release.data.iter().map(|(name, size)| (name.as_str(), *size, None))) {
        let ready = [".gz", ".zip", ".png", ".jpg", ".webp", ".glbz"].iter().any(|end| name.ends_with(end));
        inner.start_file(name, if ready { stored } else { packed }).map_err(zip_error)?;
        let mut input = File::open(root.join(name.replace('/', "\\"))).map_err(|_| CHANGED)?;
        let (mut hash, mut size) = (Sha256::new(), 0u64);
        loop {
            if cancelled() {
                return Err(CANCELLED.into());
            }
            let read = input.read(&mut buffer).map_err(|_| CHANGED)?;
            if read == 0 {
                break;
            }
            size += read as u64;
            if size > expected {
                return Err(CHANGED.into());
            }
            hash.update(&buffer[..read]);
            inner.write_all(&buffer[..read]).map_err(|error| write_error(&error))?;
            progress(read as u64);
        }
        let found = format!("{:x}", hash.finalize());
        if size != expected || sha256.is_some_and(|sha256| *sha256 != found) {
            return Err(CHANGED.into());
        }
        if sha256.is_none() {
            data_list += &format!("{found}\t{size}\t{name}\r\n");
        }
    }
    let list = [(FILE_LIST, release.list.as_slice())];
    let signature = release.signature.as_ref().map(|signature| (".oem/installer.minisig", signature.as_slice()));
    let data = (!data_list.is_empty()).then_some((SITE_DATA_LIST, data_list.as_bytes()));
    for (name, contents) in list.iter().chain(brand).chain(&signature).chain(&data) {
        inner.start_file(*name, packed).map_err(zip_error)?;
        inner.write_all(contents).map_err(|error| write_error(&error))?;
    }
    inner.finish().map_err(zip_error)?;
    let readme = if release.signature.is_some() { RELEASE_README } else { SITE_README };
    for (name, contents) in [(STARTER, release.installer.as_slice()), (README, readme)] {
        outer.start_file(format!("{folder}/{name}"), stored).map_err(zip_error)?;
        outer.write_all(contents).map_err(|error| write_error(&error))?;
    }
    outer.finish().map_err(zip_error)
}

fn package_name(brand: &str, version: &str) -> String {
    let brand: String = brand
        .trim()
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .take(40)
        .collect();
    format!("{}-绿色安装-{version}", brand.trim_end_matches(['.', ' ']))
}

/// Existing archives are kept; a repeated package gets the next number.
fn keep_archive(mut archive: NamedTempFile, destination: &Path, name: &str) -> Result<PathBuf, String> {
    for number in 1..=100 {
        let suffix = if number == 1 { String::new() } else { format!(" ({number})") };
        let output = destination.join(format!("{name}{suffix}.zip"));
        match archive.persist_noclobber(&output) {
            Ok(_) => return Ok(output),
            Err(error) if output.exists() => archive = error.file,
            Err(_) => return Err(LOCAL.into()),
        }
    }
    Err(LOCAL.into())
}

/// A file that a killed program could not remove itself.
fn remove_unfinished(destination: &Path) {
    for entry in fs::read_dir(destination).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(UNFINISHED) && name.ends_with(".tmp") && entry.file_type().is_ok_and(|kind| kind.is_file()) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub(crate) fn package(
    app: &AppHandle,
    epoch: u64,
    organization: Uuid,
    brand: Value,
    destination: &Path,
) -> Result<Value, String> {
    let _running = RUNNING.try_lock().map_err(|_| "OEM_PACKAGE_RUNNING")?;
    CANCEL.store(false, Ordering::SeqCst);
    let cancelled = || CANCEL.load(Ordering::SeqCst);
    let report = |step: &str, percent: u64| {
        let _ = app.emit("product-oem-package", json!({"step": step, "percent": percent}));
    };
    report("CHECKING", 0);
    let root = crate::green_software_update::root()?;
    if !destination.is_absolute() || !destination.is_dir() {
        return Err(LOCAL.into());
    }
    portable::no_link_chain(destination)?;
    let key = if crate::site::edition() { None } else {
        Some(option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").or(option_env!("YHC_OEM_PROGRAM_PUBKEY")).ok_or("SOFTWARE_CHANNEL_REFUSED")?)
    };
    let version = option_env!("YHC_SOFTWARE_RELEASE_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"));
    let release = read_release(&root, key)?;

    let (access, owner, client) = lease(app, epoch)?;
    save_brand(&access, &client, organization, brand)?;
    let response = access.request(
        &client,
        Method::POST,
        &format!("{PREFIX}/{organization}/package"),
        Some(&json!({
            "installer": STANDARD.encode(&release.installer),
            "installerSignature": STANDARD.encode(release.signature.as_deref().unwrap_or_default()),
        })),
        &[],
    )?;
    let envelope: Envelope = serde_json::from_value(response).map_err(|_| INVALID)?;
    let (descriptor, signature, logo) = verify_envelope(&envelope)?;
    let signed: oem_source::Descriptor = serde_json::from_slice(&descriptor).map_err(|_| INVALID)?;
    if signed.schema_version != 1
        || signed.environment != environment()?
        || signed.organization_id != organization
        || signed.display_name.trim().is_empty()
        || signed.logo_sha256 != sha(&logo)
        || signed.installer_sha256 != sha(&release.installer)
        || signed.installer_signature_sha256 != sha(release.signature.as_deref().unwrap_or_default())
    {
        return Err(INVALID.into());
    }
    if cancelled() {
        return Err(CANCELLED.into());
    }

    report("PACKING", 0);
    remove_unfinished(destination);
    let name = package_name(&signed.display_name, version);
    let archive = tempfile::Builder::new().prefix(UNFINISHED).suffix(".tmp").tempfile_in(destination)
        .map_err(|error| write_error(&error))?;
    let total = release.files.iter().map(|file| file.size).chain(release.data.iter().map(|(_, size)| *size)).sum::<u64>().max(1);
    let mut brand = vec![(".oem/oem-brand.json", descriptor), (".oem/oem-brand.sig", signature), (".oem/oem-logo.png", logo)];
    if crate::site::edition() {
        for (name, file) in [(".oem/site.json", "site.json"), (".oem/logo.png", "logo.png")] {
            brand.push((name, read_small(&root.join(oem_source::FOLDER).join(file), 4 * 1024 * 1024).ok_or(CHANGED)?));
        }
    }
    let (mut done, mut shown) = (0u64, 0u64);
    let archive = write_package(
        archive,
        &root,
        &release,
        &brand.iter().map(|(name, contents)| (*name, contents.as_slice())).collect::<Vec<_>>(),
        &name,
        &mut |bytes| {
            done += bytes;
            let percent = (done * 100 / total).min(99);
            if percent > shown {
                shown = percent;
                report("PACKING", percent);
            }
        },
        &cancelled,
    )?;
    archive.as_file().sync_all().map_err(|error| write_error(&error))?;
    access.with_lease(epoch, &owner, || {
        if cancelled() {
            return Err(CANCELLED.into());
        }
        let output = keep_archive(archive, destination, &name)?;
        *LAST_PACKAGE.lock().map_err(|_| LOCAL)? = Some(output.clone());
        Ok(json!({"path": output}))
    })
}

pub(crate) fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Closing the program stops a package and gives it a moment to remove its unfinished file.
pub(crate) fn stop() {
    cancel();
    for _ in 0..50 {
        if !matches!(RUNNING.try_lock(), Err(std::sync::TryLockError::WouldBlock)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

pub(crate) fn open_directory(path: &Path) -> Result<(), String> {
    if LAST_PACKAGE.lock().map_err(|_| LOCAL)?.as_deref() != Some(path) {
        return Err(LOCAL.into());
    }
    portable::no_link_chain(path)?;
    if !portable::no_link(path)?.is_file() {
        return Err(LOCAL.into());
    }
    // Opens the folder with the new archive selected.
    use std::os::windows::process::CommandExt;
    std::process::Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path.display()))
        .spawn()
        .map_err(|_| LOCAL)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    // Signed once by scripts/release/test-signature.mjs with a key that was thrown away.
    const FIXTURE: &str = include_str!("../tests/fixtures/oem-package.json");

    fn fixture(name: &str) -> String {
        serde_json::from_str::<Value>(FIXTURE).unwrap()[name].as_str().unwrap().to_owned()
    }

    /// An installation with the files of the fixture, and files that a user's work leaves next to them.
    fn install() -> (tempfile::TempDir, String) {
        let root = tempfile::tempdir().unwrap();
        let put = |name: &str, body: &[u8]| {
            let path = root.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, body).unwrap();
        };
        put(APP, b"program");
        put("YHCPowerOS.exe.minisig", b"signature");
        put("resources/data/weather.json.gz", &[7; 300_000]);
        put(FILE_LIST, fixture("list").as_bytes());
        put("installation-kit/installer.exe", fixture("installer").as_bytes());
        put("installation-kit/installer.exe.minisig", fixture("signature").as_bytes());
        put("installation-source/oem-brand.json", b"brand of the account this copy came from");
        put("resources/projects.sqlite3", b"private project");
        (root, fixture("key"))
    }

    const BRAND: &[(&str, &[u8])] = &[(".oem/oem-brand.json", b"descriptor"), (".oem/oem-brand.sig", b"signed"), (".oem/oem-logo.png", b"logo")];

    fn write(root: &Path, release: &Release) -> Result<Vec<u8>, String> {
        write_package(Cursor::new(Vec::new()), root, release, BRAND, "样品", &mut |_| {}, &|| false).map(Cursor::into_inner)
    }

    #[test]
    fn a_package_holds_the_release_and_the_brand_and_nothing_of_the_user() {
        let (root, key) = install();
        let release = read_release(root.path(), Some(&key)).unwrap();
        let mut seen = 0;
        let bytes = write_package(Cursor::new(Vec::new()), root.path(), &release, BRAND, "样品", &mut |size| seen += size, &|| false)
            .unwrap().into_inner();
        assert_eq!(seen, release.files.iter().map(|file| file.size).sum::<u64>());
        let mut outer = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut names: Vec<_> = outer.file_names().map(str::to_owned).collect();
        names.sort();
        let mut expected = [STARTER, PROGRAM, README].map(|name| format!("样品/{name}"));
        expected.sort();
        assert_eq!(names, expected);
        let mut read = |name: &str| {
            let mut body = Vec::new();
            outer.by_name(&format!("样品/{name}")).unwrap().read_to_end(&mut body).unwrap();
            body
        };
        assert_eq!(read(STARTER), fixture("installer").as_bytes());
        assert_eq!(read(README), RELEASE_README);
        let mut inner = zip::ZipArchive::new(Cursor::new(read(PROGRAM))).unwrap();
        let mut names: Vec<_> = inner.file_names().map(str::to_owned).collect();
        names.sort();
        assert_eq!(names, [
            ".oem/installer.minisig", ".oem/oem-brand.json", ".oem/oem-brand.sig", ".oem/oem-logo.png",
            FILE_LIST, APP, "YHCPowerOS.exe.minisig", "resources/data/weather.json.gz",
        ]);
        for (name, body) in [(APP, b"program".to_vec()), (".oem/oem-brand.json", b"descriptor".to_vec()),
            (".oem/installer.minisig", fixture("signature").into_bytes()), ("resources/data/weather.json.gz", vec![7; 300_000])] {
            let mut found = Vec::new();
            inner.by_name(name).unwrap().read_to_end(&mut found).unwrap();
            assert_eq!(found, body, "{name}");
        }
    }

    #[test]
    fn a_package_of_the_site_edition_carries_its_data_with_a_list() {
        let (root, _) = install();
        fs::remove_file(root.path().join("installation-kit/installer.exe.minisig")).unwrap();
        for (name, body) in [("site-data/catalog/a.json", &b"prices"[..]), ("site-data/projects/b.sqlite3", b"examples")] {
            fs::create_dir_all(root.path().join(name).parent().unwrap()).unwrap();
            fs::write(root.path().join(name), body).unwrap();
        }
        let release = read_release(root.path(), None).unwrap();
        let mut outer = zip::ZipArchive::new(Cursor::new(write(root.path(), &release).unwrap())).unwrap();
        let mut bytes = Vec::new();
        outer.by_name(&format!("样品/{PROGRAM}")).unwrap().read_to_end(&mut bytes).unwrap();
        let mut inner = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert!(inner.by_name(".oem/installer.minisig").is_err() && inner.by_name("site-data/catalog/a.json").is_ok());
        let mut list = String::new();
        inner.by_name(SITE_DATA_LIST).unwrap().read_to_string(&mut list).unwrap();
        assert_eq!(list, format!("{}\t6\tsite-data/catalog/a.json\r\n{}\t8\tsite-data/projects/b.sqlite3\r\n", sha(b"prices"), sha(b"examples")));
    }

    #[test]
    fn changed_or_missing_program_files_are_refused() {
        let refuse = |change: &dyn Fn(&Path), expected: &str| {
            let (root, key) = install();
            change(root.path());
            let result = read_release(root.path(), Some(&key)).and_then(|release| write(root.path(), &release).map(|_| ()));
            assert_eq!(result.unwrap_err(), expected);
        };
        refuse(&|root| fs::write(root.join(APP), b"altered").unwrap(), CHANGED);
        refuse(&|root| fs::write(root.join(APP), b"program and more").unwrap(), CHANGED);
        refuse(&|root| fs::remove_file(root.join("resources/data/weather.json.gz")).unwrap(), CHANGED);
        refuse(&|root| fs::remove_file(root.join(FILE_LIST)).unwrap(), CHANGED);
        refuse(&|root| {
            let other = sha(b"altered");
            let list = fixture("list").replacen(&sha(b"program"), &other, 1);
            fs::write(root.join(FILE_LIST), list).unwrap();
            fs::write(root.join(APP), b"altered").unwrap();
        }, CHANGED);
        refuse(&|root| fs::write(root.join("installation-kit/installer.exe"), fixture("installer") + "x").unwrap(), CHANGED);
        refuse(&|root| fs::write(root.join("installation-kit/installer.exe.minisig"), "none").unwrap(), CHANGED);
        // Installed by an earlier version, which kept nothing.
        refuse(&|root| fs::remove_dir_all(root.join(KIT)).unwrap(), NO_KIT);
    }

    #[test]
    fn a_list_cannot_name_files_outside_the_program() {
        let line = |name: &str| format!("{}\t7\t{APP}\n{0}\t7\t{name}\n", sha(b"program"));
        assert!(read_list(line("resources/a.txt").as_bytes()).is_some());
        for name in ["../a.txt", "/a.txt", "C:/a.txt", "resources\\..\\a.txt", "a//b", ""] {
            assert!(read_list(line(name).as_bytes()).is_none(), "{name}");
        }
    }

    /// A disk with room for `left` more bytes.
    struct SmallDisk { file: NamedTempFile, left: usize }
    impl Write for SmallDisk {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if self.left == 0 { return Err(io::Error::from_raw_os_error(112)); }
            let size = bytes.len().min(self.left);
            self.left -= size;
            self.file.write(&bytes[..size])
        }
        fn flush(&mut self) -> io::Result<()> { self.file.flush() }
    }
    impl Seek for SmallDisk {
        fn seek(&mut self, position: io::SeekFrom) -> io::Result<u64> { self.file.seek(position) }
    }

    #[test]
    fn a_full_disk_or_a_cancelled_run_leaves_no_file() {
        let (root, key) = install();
        let release = read_release(root.path(), Some(&key)).unwrap();
        let destination = tempfile::tempdir().unwrap();
        let file = || tempfile::Builder::new().prefix(UNFINISHED).suffix(".tmp").tempfile_in(destination.path()).unwrap();
        let empty = || fs::read_dir(destination.path()).unwrap().next().is_none();
        for left in [0, 10, 1000, 200_000] {
            let result = write_package(SmallDisk { file: file(), left }, root.path(), &release, BRAND, "样品", &mut |_| {}, &|| false);
            assert_eq!(result.err().unwrap(), DISK_FULL, "{left}");
            assert!(empty());
        }
        let asked = std::cell::Cell::new(0);
        let cancelled = || { asked.set(asked.get() + 1); asked.get() > 4 };
        let result = write_package(file(), root.path(), &release, BRAND, "样品", &mut |_| {}, &cancelled);
        assert_eq!(result.err().unwrap(), CANCELLED);
        assert!(empty());
        // Left by a program that was killed; other files stay.
        fs::write(destination.path().join(format!("{UNFINISHED}abc.tmp")), "x").unwrap();
        fs::write(destination.path().join("mine.tmp"), "x").unwrap();
        remove_unfinished(destination.path());
        assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_repeated_package_never_replaces_an_earlier_one() {
        let destination = tempfile::tempdir().unwrap();
        let name = package_name(" 衡阳/能源. ", "0.1.90");
        assert_eq!(name, "衡阳_能源-绿色安装-0.1.90");
        for (body, output) in [("one", format!("{name}.zip")), ("two", format!("{name} (2).zip"))] {
            let mut archive = NamedTempFile::new_in(destination.path()).unwrap();
            archive.write_all(body.as_bytes()).unwrap();
            assert_eq!(keep_archive(archive, destination.path(), &name).unwrap(), destination.path().join(output));
        }
        assert_eq!(fs::read_to_string(destination.path().join(format!("{name}.zip"))).unwrap(), "one");
    }
}
