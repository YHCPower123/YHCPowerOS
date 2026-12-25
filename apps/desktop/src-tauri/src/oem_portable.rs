use std::{
    fs::{self, File, OpenOptions},
    io::{self, Cursor, Write},
    os::windows::{ffi::{OsStrExt, OsStringExt}, fs::OpenOptionsExt},
    path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader, ImageEncoder, codecs::ico::IcoEncoder};
use serde::{Deserialize, Serialize};
use tempfile::{NamedTempFile, TempPath};
use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, STGM_READ},
        UI::Shell::{IShellLinkW, SHCNE_RENAMEITEM, SHCNE_UPDATEITEM, SHCNF_PATHW, SHChangeNotify, ShellLink},
    },
    core::{Interface, PCWSTR},
};
use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, MoveFileExW};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::portable::{self, Brand};

const APP: &str = "YHCPowerOS.exe";
const MAX_LOGO: usize = 4 * 1024 * 1024;
const MAX_DRAFT: u64 = (4 * MAX_LOGO.div_ceil(3) + 1024) as u64;
const RESOURCES: &[&str] = &["first-release", "load-engine", "load-runtime", "spot-price"];
const FILE_ERROR: &str = "OEM_LOCAL_FILE_FAILED";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BrandDraft {
    display_name: String,
    logo_base64: String,
}

impl BrandDraft {
    pub(crate) fn prepare(&self, test_brand: bool) -> Result<(Brand, Vec<u8>, Vec<u8>), String> {
        let name = self.display_name.trim();
        if !(1..=80).contains(&name.encode_utf16().count()) || name.chars().any(char::is_control) {
            return Err("OEM_BRAND_NAME_INVALID".into());
        }
        if self.logo_base64.len() > 4 * MAX_LOGO.div_ceil(3) {
            return Err("OEM_LOGO_INVALID".into());
        }
        let png = STANDARD.decode(&self.logo_base64).map_err(|_| "OEM_LOGO_INVALID")?;
        if png.len() > MAX_LOGO || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("OEM_LOGO_INVALID".into());
        }
        let reader = || ImageReader::with_format(Cursor::new(&png), ImageFormat::Png);
        let (w, h) = reader().into_dimensions().map_err(|_| "OEM_LOGO_INVALID")?;
        if !(1..=1024).contains(&w) || !(1..=1024).contains(&h) {
            return Err("OEM_LOGO_INVALID".into());
        }
        let image = reader().decode().map_err(|_| "OEM_LOGO_INVALID")?;
        let thumb = image.thumbnail(256, 256).into_rgba8();
        let mut icon = Vec::new();
        IcoEncoder::new(&mut icon)
            .write_image(thumb.as_raw(), thumb.width(), thumb.height(), image::ExtendedColorType::Rgba8)
            .map_err(|_| "OEM_LOGO_INVALID")?;
        Ok((Brand {
            name: name.into(), logo: Some("logo.png".into()), icon: Some("icon.ico".into()),
            test_brand, create_shortcut: true,
        }, png, icon))
    }
}

pub(crate) fn read_draft(path: &Path) -> Result<Option<BrandDraft>, String> {
    if !path.try_exists().map_err(|_| FILE_ERROR)? {
        return Ok(None);
    }
    portable::no_link_chain(path)?;
    if portable::no_link(path)?.len() > MAX_DRAFT {
        return Err(FILE_ERROR.into());
    }
    serde_json::from_slice(&fs::read(path).map_err(|_| FILE_ERROR)?)
        .map(Some).map_err(|_| FILE_ERROR.into())
}

pub(crate) fn save_draft(path: &Path, draft: &BrandDraft) -> Result<(), String> {
    let directory = path.parent().ok_or(FILE_ERROR)?;
    fs::create_dir_all(directory).map_err(|_| FILE_ERROR)?;
    portable::no_link_chain(directory)?;
    let mut temporary = NamedTempFile::new_in(directory).map_err(|_| FILE_ERROR)?;
    serde_json::to_writer(&mut temporary, draft).map_err(|_| FILE_ERROR)?;
    temporary.persist(path).map_err(|_| FILE_ERROR)?;
    Ok(())
}

pub(crate) fn build_zip(root: &Path, destination: &Path, draft: &BrandDraft, test_brand: bool) -> Result<TempPath, String> {
    let (brand, png, icon) = draft.prepare(test_brand)?;
    portable::no_link_chain(root)?;
    let temporary = NamedTempFile::new_in(destination).map_err(|_| FILE_ERROR)?;
    let mut zip = ZipWriter::new(temporary);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated).compression_level(Some(1));
    let executable = root.join(APP);
    append(&mut zip, root, &executable, options)?;
    let signature = root.join("YHCPowerOS.exe.minisig");
    if let Some(key) = option_env!("YHC_SOFTWARE_UPDATER_PUBKEY") {
        if portable::no_link(&signature).is_ok_and(|file| file.is_file() && file.len() <= 4096) {
            let bytes = fs::read(&signature).map_err(|_| FILE_ERROR)?;
            if portable::verify_signature(&executable, key, &STANDARD.encode(bytes)).is_ok() {
                append(&mut zip, root, &signature, options)?;
            }
        }
    }
    portable::no_link(&root.join("resources"))?;
    for folder in RESOURCES {
        append(&mut zip, root, &root.join("resources").join(folder), options)?;
    }
    let json = serde_json::to_vec(&brand).map_err(|_| FILE_ERROR)?;
    for (name, bytes) in [("config.json", json), ("logo.png", png), ("icon.ico", icon)] {
        zip.start_file(format!("brand/{name}"), options).map_err(|_| FILE_ERROR)?;
        zip.write_all(&bytes).map_err(|_| FILE_ERROR)?;
    }
    let file = zip.finish().map_err(|_| FILE_ERROR)?;
    file.as_file().sync_all().map_err(|_| FILE_ERROR)?;
    Ok(file.into_temp_path())
}

fn append(zip: &mut ZipWriter<NamedTempFile>, root: &Path, path: &Path, options: SimpleFileOptions) -> Result<(), String> {
    let metadata = portable::no_link(path)?;
    if metadata.is_dir() {
        let mut entries = fs::read_dir(path).map_err(|_| FILE_ERROR)?
            .map(|entry| entry.map(|entry| entry.path())).collect::<io::Result<Vec<_>>>().map_err(|_| FILE_ERROR)?;
        entries.sort();
        for entry in entries {
            if !matches!(entry.file_name().and_then(|name| name.to_str()), Some("__pycache__" | "Thumbs.db" | "desktop.ini")) {
                append(zip, root, &entry, options)?;
            }
        }
    } else if metadata.is_file() {
        let name = path.strip_prefix(root).ok().and_then(Path::to_str).ok_or(FILE_ERROR)?.replace('\\', "/");
        portable::safe_member(&name)?;
        zip.start_file(name, options).map_err(|_| FILE_ERROR)?;
        io::copy(&mut File::open(path).map_err(|_| FILE_ERROR)?, zip).map_err(|_| FILE_ERROR)?;
    } else {
        return Err(FILE_ERROR.into());
    }
    Ok(())
}

pub(crate) fn create_first_launch_shortcut(root: &Path, desktop: &Path) -> Result<(), String> {
    if !root.join("brand/config.json").try_exists().map_err(|_| FILE_ERROR)? {
        return Ok(());
    }
    let brand = portable::read_brand(root)?;
    if !brand.create_shortcut {
        return Ok(());
    }
    let marker = root.join(".updates/oem-shortcut-created");
    let executable = root.join(APP);
    // An extracted copy moved to a new path needs a shortcut for that path.
    let location = executable.to_str().ok_or(FILE_ERROR)?;
    if marker.exists() {
        portable::no_link_chain(&marker)?;
        if portable::no_link(&marker)?.len() <= 4096 && fs::read_to_string(&marker).ok().as_deref() == Some(location) {
            return Ok(());
        }
    }
    let icon = brand.icon.ok_or("OEM_LOGO_INVALID")?;
    let updates = marker.parent().ok_or(FILE_ERROR)?;
    portable::no_link_chain(updates)?;
    let mut record = NamedTempFile::new_in(updates).map_err(|_| FILE_ERROR)?;
    record.write_all(location.as_bytes()).map_err(|_| FILE_ERROR)?;
    let name: String = brand.name.chars().map(|ch| if "\\/:<>\"|?*".contains(ch) { '_' } else { ch }).collect();
    let edition = if brand.test_brand { " 测试版" } else { "" };
    let stem = format!("{} YHCPowerOS{edition}", name.trim());
    let mut base = stem.clone();
    if portable::safe_member(&format!("{base}.lnk")).is_err() {
        base = format!("OEM {stem}");
    }
    portable::safe_member(&format!("{base}.lnk"))?;
    // Save inside a private sibling folder before moving into the desktop without replacing anything.
    let dir = tempfile::tempdir_in(desktop).map_err(|_| FILE_ERROR)?;
    let file = dir.path().join("brand.lnk");
    write_shortcut(&file, &executable, &root.join("brand").join(icon)).map_err(|_| FILE_ERROR)?;
    let mut temporary = TempPath::try_from_path(file).map_err(|_| FILE_ERROR)?;
    for attempt in 1..=100 {
        let name = if attempt == 1 { format!("{base}.lnk") } else { format!("{base} ({attempt}).lnk") };
        match temporary.persist_noclobber(desktop.join(name)) {
            Ok(()) => {
                record.persist(marker).map_err(|_| FILE_ERROR)?;
                return Ok(());
            }
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => temporary = error.path,
            Err(_) => return Err(FILE_ERROR.into()),
        }
    }
    Err(FILE_ERROR.into())
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ShortcutOutcome {
    Deployed(PathBuf),
    Choices(Vec<PathBuf>),
    Unchanged,
}

#[derive(Deserialize, Serialize)]
struct ShortcutRecord {
    path: PathBuf,
    previous: Option<(PathBuf, String)>,
}

pub(crate) fn deploy_shortcut(
    executable: &Path,
    desktop: &Path,
    state_dir: &Path,
    brand_name: &str,
    icon: &Path,
    selected: Option<&Path>,
    automatic: bool,
) -> Result<ShortcutOutcome, String> {
    change_shortcut(executable, desktop, state_dir, brand_name, icon, selected, automatic, false)
}

#[cfg(test)]
pub(crate) fn restore_shortcut(
    executable: &Path,
    desktop: &Path,
    state_dir: &Path,
    brand_name: &str,
    icon: &Path,
) -> Result<ShortcutOutcome, String> {
    if !state_dir.is_dir() {
        return Ok(ShortcutOutcome::Unchanged);
    }
    change_shortcut(executable, desktop, state_dir, brand_name, icon, None, true, true)
}

/// Name and icon of the desktop shortcut that the OEM package created.
pub(crate) struct PackageShortcut<'a> {
    pub executable: &'a Path,
    pub desktop: &'a Path,
    /// Only for this shortcut; the deployed account brand has its own record.
    pub state_dir: &'a Path,
    pub brand_name: &'a str,
    pub brand_icon: &'a Path,
    pub standard_name: &'a str,
}

impl PackageShortcut<'_> {
    /// Follows the package's benefit: 源和储 after expiry, the brand again after renewal.
    ///
    /// The package's own shortcut is the one that shows the package's icon, or the one recorded
    /// here when it was changed. Any other shortcut stays as it is, a deleted one is not made
    /// again, and a name chosen by the user is kept.
    pub(crate) fn follow(&self, active: bool) -> Result<(), String> {
        let record = self.state_dir.join("package-shortcut.json");
        let _apartment = ComApartment::new().map_err(|_| FILE_ERROR)?;
        let installation = self.executable.canonicalize().map_err(|_| FILE_ERROR)?;
        let own = |path: &Path, icon: &Path| {
            portable::no_link(path).is_ok_and(|file| file.is_file())
                && load_link(path).is_ok_and(|link| {
                    link_target(&link).as_ref() == Some(&installation) && link_uses_icon(&link, icon)
                })
        };
        let changed = if record.try_exists().map_err(|_| FILE_ERROR)? {
            let metadata = portable::no_link(&record)?;
            if !metadata.is_file() || metadata.len() > 4096 {
                return Err(FILE_ERROR.into());
            }
            serde_json::from_slice::<PathBuf>(&fs::read(&record).map_err(|_| FILE_ERROR)?)
                .ok()
                .filter(|path| path.parent() == Some(self.desktop) && own(path, self.executable))
        } else if active {
            return Ok(());
        } else {
            None
        };
        if active {
            if let Some(path) = changed {
                self.change(&path, self.standard_name, self.brand_name, self.brand_icon)?;
            }
            return fs::remove_file(&record).map_err(|_| FILE_ERROR.into());
        }
        if changed.is_some() {
            return Ok(());
        }
        let mut found: Vec<PathBuf> = fs::read_dir(self.desktop).map_err(|_| FILE_ERROR)?
            .filter_map(|entry| entry.ok().map(|entry| entry.path()))
            .filter(|path| path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lnk")))
            .filter(|path| own(path, self.brand_icon))
            .collect();
        found.sort();
        // A copy that the user made has the same icon; the original has the name that was installed.
        let Some(path) = found.iter().find(|path| named(path, self.brand_name))
            .or_else(|| (found.len() == 1).then(|| &found[0])) else { return Ok(()) };
        let path = self.change(path, self.brand_name, self.standard_name, self.executable)?;
        let mut temporary = NamedTempFile::new_in(self.state_dir).map_err(|_| FILE_ERROR)?;
        serde_json::to_writer(&mut temporary, &path).map_err(|_| FILE_ERROR)?;
        temporary.persist(&record).map_err(|_| FILE_ERROR)?;
        Ok(())
    }

    fn change(&self, path: &Path, from: &str, to: &str, icon: &Path) -> Result<PathBuf, String> {
        let current = path.file_stem().and_then(|stem| stem.to_str()).ok_or(FILE_ERROR)?;
        let name = if named(path, from) { to } else { current };
        match change_shortcut(self.executable, self.desktop, self.state_dir, name, icon, Some(path), false, false)? {
            ShortcutOutcome::Deployed(path) => Ok(path),
            _ => Err(FILE_ERROR.into()),
        }
    }
}

/// Whether a shortcut has this name, or this name with the number added when it was taken.
fn named(path: &Path, name: &str) -> bool {
    let name = shortcut_stem(name);
    path.file_stem().and_then(|stem| stem.to_str()).and_then(|stem| stem.strip_prefix(name.as_str()))
        .is_some_and(|rest| rest.is_empty() || rest.strip_prefix(" (").and_then(|rest| rest.strip_suffix(')'))
            .is_some_and(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())))
}

fn shortcut_stem(name: &str) -> String {
    name.chars()
        .map(|ch| if ch.is_control() || "\\/:<>\"|?*".contains(ch) { '_' } else { ch })
        .collect::<String>().trim().trim_end_matches([' ', '.']).into()
}

fn change_shortcut(
    executable: &Path,
    desktop: &Path,
    state_dir: &Path,
    brand_name: &str,
    icon: &Path,
    selected: Option<&Path>,
    automatic: bool,
    managed_only: bool,
) -> Result<ShortcutOutcome, String> {
    // Runtime entitlement refresh must never rename or rewrite installation links.
    // Only the existing explicit deploy action may enter the shell mutation path.
    if automatic {
        return Ok(ShortcutOutcome::Unchanged);
    }
    let installation = executable.canonicalize().map_err(|_| FILE_ERROR)?;
    let executable_key: Vec<u8> = installation.as_os_str().encode_wide().flat_map(u16::to_le_bytes).collect();
    let key = portable::digest(&executable_key);
    fs::create_dir_all(state_dir).map_err(|_| FILE_ERROR)?;
    portable::no_link_chain(state_dir)?;
    let lock = state_dir.join(format!("oem-shortcut-{key}.lock"));
    // Serialize deployment and background refresh for the same installation.
    let _lock = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .share_mode(0).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(lock).map_err(|_| FILE_ERROR)?;
    let marker = state_dir.join(format!("oem-shortcut-{key}.json"));
    let managed: Option<ShortcutRecord> = if marker.try_exists().map_err(|_| FILE_ERROR)? {
        let metadata = portable::no_link(&marker)?;
        if !metadata.is_file() || metadata.len() > 4096 {
            return Err(FILE_ERROR.into());
        }
        serde_json::from_slice(&fs::read(&marker).map_err(|_| FILE_ERROR)?).map_err(|_| FILE_ERROR)?
    } else {
        None
    };

    let _apartment = ComApartment::new().map_err(|_| FILE_ERROR)?;
    let mut matches = Vec::new();
    for entry in fs::read_dir(desktop).map_err(|_| FILE_ERROR)? {
        let path = entry.map_err(|_| FILE_ERROR)?.path();
        if path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
            && portable::no_link(&path).is_ok_and(|metadata| metadata.is_file())
            && load_link(&path).ok().and_then(|link| link_target(&link)).as_ref() == Some(&installation)
        {
            matches.push(path);
        }
    }
    matches.sort();
    let tracked = managed.as_ref().and_then(|record| {
        matches.iter().find(|path| **path == record.path).or_else(|| {
            let (previous, hash) = record.previous.as_ref()?;
            matches.iter().find(|path| **path == *previous && portable::hash_file(path).as_ref() == Ok(hash))
        })
    });
    if managed_only && tracked.is_none() {
        return Ok(ShortcutOutcome::Unchanged);
    }
    let original = if let Some(selected) = selected {
        Some(matches.iter().find(|path| path.as_path() == selected).ok_or("OEM_SHORTCUT_SELECTION_INVALID")?)
    } else if tracked.is_some() {
        tracked
    } else {
        match matches.as_slice() {
            [unique] => Some(unique),
            _ if automatic => return Ok(ShortcutOutcome::Unchanged),
            [] => None,
            _ => return Ok(ShortcutOutcome::Choices(matches)),
        }
    };

    if !portable::no_link(icon)?.is_file() {
        return Err(FILE_ERROR.into());
    }
    let mut stem = shortcut_stem(brand_name);
    if stem.is_empty() {
        return Err("OEM_BRAND_NAME_INVALID".into());
    }
    if portable::safe_member(&format!("{stem}.lnk")).is_err() {
        stem = format!("OEM {stem}");
    }
    portable::safe_member(&format!("{stem}.lnk"))?;

    let source = original.map(|path| -> Result<_, String> {
        let bytes = portable::hash_file(path)?;
        let link = load_link(path).map_err(|_| FILE_ERROR)?;
        if link_target(&link).as_ref() != Some(&installation) {
            return Err("OEM_SHORTCUT_SELECTION_INVALID".into());
        }
        Ok((path, bytes, link))
    }).transpose()?;
    let current_icon = source.as_ref().is_some_and(|(_, _, link)| link_uses_icon(link, icon));
    let original_location = original.map(fs::canonicalize).transpose().map_err(|_| FILE_ERROR)?;
    let mut managed_path = managed.map(|record| record.path);
    for attempt in 1..=100 {
        let name = if attempt == 1 { format!("{stem}.lnk") } else { format!("{stem} ({attempt}).lnk") };
        let destination = desktop.join(name);
        let same_path = original.is_some_and(|path| *path == destination);
        if !same_path && destination.try_exists().map_err(|_| FILE_ERROR)?
            && !original_location.as_ref().is_some_and(|path| destination.canonicalize().as_ref().is_ok_and(|location| location == path))
        {
            continue;
        }
        let replacement = if !same_path || !current_icon {
            let temporary_dir = tempfile::tempdir_in(desktop).map_err(|_| FILE_ERROR)?;
            let staged = temporary_dir.path().join("replacement.lnk");
            if let Some((_, _, link)) = &source {
                // Saving a copy of the selected shell link retains its original launch properties.
                unsafe {
                    link.SetIconLocation(PCWSTR(wide(icon).as_ptr()), 0).map_err(|_| FILE_ERROR)?;
                    link.cast::<IPersistFile>().map_err(|_| FILE_ERROR)?
                        .Save(PCWSTR(wide(&staged).as_ptr()), false).map_err(|_| FILE_ERROR)?;
                }
            } else {
                write_shortcut(&staged, executable, icon).map_err(|_| FILE_ERROR)?;
            }
            let staged_link = load_link(&staged).map_err(|_| FILE_ERROR)?;
            if link_target(&staged_link).as_ref() != Some(&installation) || !link_uses_icon(&staged_link, icon) {
                return Err(FILE_ERROR.into());
            }
            if let Some((old, fingerprint, _)) = &source {
                if portable::hash_file(old)? != *fingerprint {
                    return Err("OEM_SHORTCUT_SELECTION_INVALID".into());
                }
            }
            Some((temporary_dir, staged))
        } else {
            None
        };
        if managed_path.as_ref() != Some(&destination) {
            // Record the move before touching the Desktop. If interrupted, either path
            // can be recovered while the old filename still requires its original bytes.
            let previous = source.as_ref().filter(|_| !same_path)
                .map(|(path, fingerprint, _)| ((*path).clone(), fingerprint.clone()));
            let record = ShortcutRecord { path: destination.clone(), previous };
            let mut temporary = NamedTempFile::new_in(state_dir).map_err(|_| FILE_ERROR)?;
            serde_json::to_writer(&mut temporary, &record).map_err(|_| FILE_ERROR)?;
            temporary.as_file().sync_all().map_err(|_| FILE_ERROR)?;
            temporary.persist(&marker).map_err(|_| FILE_ERROR)?;
            managed_path = Some(destination.clone());
        }
        if let Some((_temporary_dir, staged)) = replacement {
            if let Some((old, fingerprint, _)) = &source {
                if portable::hash_file(old)? != *fingerprint {
                    return Err("OEM_SHORTCUT_SELECTION_INVALID".into());
                }
                if !same_path {
                    match move_without_replacing(old, &destination) {
                        Ok(()) => (),
                        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                        Err(_) => return Err(FILE_ERROR.into()),
                    }
                    if portable::hash_file(&destination)? != *fingerprint {
                        return Err("OEM_SHORTCUT_SELECTION_INVALID".into());
                    }
                }
                if fs::rename(&staged, &destination).is_err() {
                    if !same_path {
                        let _ = move_without_replacing(&destination, old);
                    }
                    return Err(FILE_ERROR.into());
                }
            } else {
                match move_without_replacing(&staged, &destination) {
                    Ok(()) => (),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(_) => return Err(FILE_ERROR.into()),
                }
            }
            let new_path = wide(&destination);
            unsafe {
                if let Some(old) = original.filter(|_| !same_path) {
                    let old_path = wide(old);
                    SHChangeNotify(SHCNE_RENAMEITEM, SHCNF_PATHW, Some(old_path.as_ptr().cast()), Some(new_path.as_ptr().cast()));
                }
                SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW, Some(new_path.as_ptr().cast()), None);
            }
        }
        return Ok(ShortcutOutcome::Deployed(destination));
    }
    Err(FILE_ERROR.into())
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

struct ComApartment;

impl ComApartment {
    fn new() -> windows::core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
        Ok(Self)
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn load_link(path: &Path) -> windows::core::Result<IShellLinkW> {
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.cast::<IPersistFile>()?.Load(PCWSTR(wide(path).as_ptr()), STGM_READ)?;
        Ok(link)
    }
}

fn link_target(link: &IShellLinkW) -> Option<PathBuf> {
    let mut target = vec![0; 32768];
    unsafe { link.GetPath(&mut target, std::ptr::null_mut(), 0).ok()? };
    let end = target.iter().position(|&unit| unit == 0)?;
    let path = PathBuf::from(std::ffi::OsString::from_wide(&target[..end]));
    if !path.is_absolute() {
        return None;
    }
    path.canonicalize().ok()
}

fn link_uses_icon(link: &IShellLinkW, icon: &Path) -> bool {
    let mut current = vec![0; 32768];
    let mut index = -1;
    if unsafe { link.GetIconLocation(&mut current, &mut index) }.is_err() || index != 0 {
        return false;
    }
    let end = current.iter().position(|&unit| unit == 0);
    end.is_some_and(|end| current[..end].iter().copied().eq(icon.as_os_str().encode_wide()))
}

fn move_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    let from = wide(from);
    let to = wide(to);
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn write_shortcut(file: &Path, executable: &Path, icon: &Path) -> windows::core::Result<()> {
    let target = wide(executable);
    let root = wide(executable.parent().expect("portable executable has a parent"));
    let icon = wide(icon);
    let file = wide(file);
    let _apartment = ComApartment::new()?;
    unsafe {
        let shortcut: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        shortcut.SetPath(PCWSTR(target.as_ptr()))?;
        shortcut.SetWorkingDirectory(PCWSTR(root.as_ptr()))?;
        shortcut.SetIconLocation(PCWSTR(icon.as_ptr()), 0)?;
        shortcut.cast::<IPersistFile>()?.Save(PCWSTR(file.as_ptr()), true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn redeploys_unique_link_with_its_arguments_and_working_directory() {
        let fixture = ShortcutFixture::new();
        let original = fixture.desktop.join("旧入口.lnk");
        let other = fixture.desktop.join("衡阳验收.lnk");
        let other_program = fixture.desktop.join("Other.exe");
        fs::write(&other_program, b"another executable").unwrap();
        write_shortcut(&other, &other_program, &other_program).unwrap();
        let other_bytes = fs::read(&other).unwrap();
        fixture.link(&original);
        let deployed = fixture.desktop.join("衡阳验收 (2).lnk");

        assert_eq!(
            fixture.deploy("衡阳验收", None, false).unwrap(),
            ShortcutOutcome::Deployed(deployed.clone())
        );
        assert!(!original.exists());
        assert_eq!(fs::read(&other).unwrap(), other_bytes);
        fixture.assert_link(&deployed);
        assert_eq!(
            fixture.deploy("衡阳验收", None, false).unwrap(),
            ShortcutOutcome::Deployed(deployed.clone())
        );
        assert_eq!(fixture.links().len(), 2);

        let deployed_bytes = fs::read(&deployed).unwrap();
        assert_eq!(
            restore_shortcut(&fixture.program, &fixture.desktop, &fixture.state, "源和储",
                &fixture.program).unwrap(),
            ShortcutOutcome::Unchanged
        );
        assert_eq!(fs::read(&deployed).unwrap(), deployed_bytes);
        fixture.assert_link(&deployed);
        assert_eq!(fixture.links().len(), 2);
    }

    #[test]
    fn expiry_leaves_a_shortcut_no_brand_deployment_has_managed() {
        let fixture = ShortcutFixture::new();
        let alias = fixture.desktop.join("我的工作台.lnk");
        fixture.link(&alias);
        let before = fs::read(&alias).unwrap();
        assert_eq!(
            restore_shortcut(&fixture.program, &fixture.desktop, &fixture.state, "源和储",
                &fixture.program).unwrap(),
            ShortcutOutcome::Unchanged
        );
        assert_eq!(fs::read(&alias).unwrap(), before);
    }

    #[test]
    fn waits_for_explicit_selection_then_reuses_the_link_among_multiple_matches() {
        let fixture = ShortcutFixture::new();
        let first = fixture.desktop.join("First.lnk");
        let second = fixture.desktop.join("Second.lnk");
        fixture.link(&first);
        fixture.link(&second);
        let first_bytes = fs::read(&first).unwrap();
        let second_bytes = fs::read(&second).unwrap();
        assert_eq!(
            fixture.deploy("源和储", None, true).unwrap(),
            ShortcutOutcome::Unchanged
        );
        assert_eq!(
            fixture.deploy("衡阳验收", None, false).unwrap(),
            ShortcutOutcome::Choices(vec![first.clone(), second.clone()])
        );
        assert_eq!(fs::read(&first).unwrap(), first_bytes);
        assert_eq!(fs::read(&second).unwrap(), second_bytes);
        let outside = fixture.work.path().join("Outside.lnk");
        fixture.link(&outside);
        assert!(fixture.deploy("衡阳验收", Some(&outside), false).is_err());

        let deployed = fixture.desktop.join("衡阳验收.lnk");
        assert_eq!(
            fixture.deploy("衡阳验收", Some(&second), false).unwrap(),
            ShortcutOutcome::Deployed(deployed.clone())
        );
        assert!(!second.exists());
        assert_eq!(fs::read(&first).unwrap(), first_bytes);
        let deployed_bytes = fs::read(&deployed).unwrap();
        assert_eq!(
            fixture.deploy("源和储", None, true).unwrap(),
            ShortcutOutcome::Unchanged
        );
        assert_eq!(fs::read(&deployed).unwrap(), deployed_bytes);
        assert_eq!(fs::read(&first).unwrap(), first_bytes);
        fixture.assert_link(&deployed);
    }

    #[test]
    fn creates_only_on_explicit_deploy_when_there_is_no_match() {
        let fixture = ShortcutFixture::new();
        let invalid = fixture.desktop.join("源和储.lnk");
        fs::write(&invalid, b"unrelated entry").unwrap();
        assert_eq!(fixture.deploy("源和储", None, true).unwrap(), ShortcutOutcome::Unchanged);
        let created = fixture.desktop.join("源和储 (2).lnk");
        assert_eq!(
            fixture.deploy("源和储", None, false).unwrap(),
            ShortcutOutcome::Deployed(created.clone())
        );
        assert_eq!(fs::read(&invalid).unwrap(), b"unrelated entry");
        assert!(created.is_file());
    }

    #[test]
    fn applies_a_case_only_brand_change_to_the_same_shortcut() {
        let fixture = ShortcutFixture::new();
        assert_eq!(
            fixture.deploy("acme", None, false).unwrap(),
            ShortcutOutcome::Deployed(fixture.desktop.join("acme.lnk"))
        );
        let capitalized = fixture.desktop.join("Acme.lnk");
        assert_eq!(
            fixture.deploy("Acme", None, false).unwrap(),
            ShortcutOutcome::Deployed(capitalized.clone())
        );
        assert_eq!(fixture.links(), vec![capitalized]);
    }

    #[test]
    fn leaves_the_original_link_when_staging_fails() {
        let fixture = ShortcutFixture::new();
        let original = fixture.desktop.join("源和储.lnk");
        fixture.link(&original);
        let original_bytes = fs::read(&original).unwrap();
        fs::remove_file(&fixture.icon).unwrap();
        assert!(fixture.deploy("衡阳验收", None, false).is_err());
        assert_eq!(fs::read(&original).unwrap(), original_bytes);
        assert_eq!(fixture.links(), vec![original]);
    }

    #[test]
    fn leaves_the_original_link_when_its_managed_record_cannot_be_written() {
        let fixture = ShortcutFixture::new();
        let ShortcutOutcome::Deployed(original) = fixture.deploy("源和储", None, false).unwrap() else {
            panic!("expected the shortcut to be created");
        };
        let marker = fs::read_dir(&fixture.state).unwrap().map(|entry| entry.unwrap().path())
            .find(|path| path.extension().is_some_and(|extension| extension == "json")).unwrap();
        let original_permissions = fs::metadata(&marker).unwrap().permissions();
        let mut read_only = original_permissions.clone();
        read_only.set_readonly(true);
        fs::set_permissions(&marker, read_only).unwrap();
        let original_bytes = fs::read(&original).unwrap();

        let deployment = fixture.deploy("衡阳验收", None, false);

        fs::set_permissions(&marker, original_permissions).unwrap();
        assert!(deployment.is_err());
        assert_eq!(fs::read(&original).unwrap(), original_bytes);
        assert_eq!(fixture.links(), vec![original]);
    }

    #[test]
    fn ignores_a_managed_name_reused_by_a_different_installation() {
        let fixture = ShortcutFixture::new();
        let first = fixture.desktop.join("First.lnk");
        let second = fixture.desktop.join("Second.lnk");
        fixture.link(&first);
        fixture.link(&second);
        let ShortcutOutcome::Deployed(owned) = fixture.deploy("衡阳验收", Some(&second), false).unwrap() else {
            panic!("expected the selected shortcut to be deployed");
        };

        let other_program = fixture.work.path().join(APP);
        fs::write(&other_program, b"separate installation").unwrap();
        write_shortcut(&owned, &other_program, &other_program).unwrap();
        let foreign_bytes = fs::read(&owned).unwrap();
        fixture.link(&second);

        assert_eq!(fixture.deploy("源和储", None, true).unwrap(), ShortcutOutcome::Unchanged);
        assert_eq!(fs::read(&owned).unwrap(), foreign_bytes);
    }

    struct ShortcutFixture {
        work: tempfile::TempDir,
        program: PathBuf,
        desktop: PathBuf,
        working_directory: PathBuf,
        state: PathBuf,
        icon: PathBuf,
    }

    impl ShortcutFixture {
        const ARGUMENTS: &str = "--project \"本地 项目\"";

        fn new() -> Self {
            let work = tempfile::tempdir().unwrap();
            let install = work.path().join("安装 目录");
            let desktop = work.path().join("桌面");
            let working_directory = work.path().join("项目 目录");
            for directory in [&install, &desktop, &working_directory] {
                fs::create_dir(directory).unwrap();
            }
            let program = install.join(APP);
            let icon = install.join("brand.ico");
            fs::write(&program, b"test executable").unwrap();
            fs::write(&icon, b"test icon path").unwrap();
            let state = work.path().join("state");
            Self { work, program, desktop, working_directory, state, icon }
        }

        fn link(&self, path: &Path) {
            let _apartment = ComApartment::new().unwrap();
            unsafe {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
                link.SetPath(PCWSTR(wide(&self.program).as_ptr())).unwrap();
                link.SetWorkingDirectory(PCWSTR(wide(&self.working_directory).as_ptr())).unwrap();
                link.SetArguments(PCWSTR(wide(Path::new(Self::ARGUMENTS)).as_ptr())).unwrap();
                link.SetIconLocation(PCWSTR(wide(&self.program).as_ptr()), 0).unwrap();
                link.cast::<IPersistFile>().unwrap().Save(PCWSTR(wide(path).as_ptr()), true).unwrap();
            }
        }

        fn assert_link(&self, path: &Path) {
            let _apartment = ComApartment::new().unwrap();
            let link = load_link(path).unwrap();
            let mut work = [0u16; 1024];
            let mut args = [0u16; 1024];
            let mut icon = [0u16; 1024];
            let mut icon_index = -1;
            unsafe {
                link.GetWorkingDirectory(&mut work).unwrap();
                link.GetArguments(&mut args).unwrap();
                link.GetIconLocation(&mut icon, &mut icon_index).unwrap();
            }
            let decode = |buffer: &[u16]| String::from_utf16_lossy(buffer.split(|&unit| unit == 0).next().unwrap());
            assert_eq!(link_target(&link).unwrap(), self.program.canonicalize().unwrap());
            assert_eq!(PathBuf::from(decode(&work)), self.working_directory);
            assert_eq!(decode(&args), Self::ARGUMENTS);
            let expected_icon = if path.file_stem().unwrap() == "源和储" { &self.program } else { &self.icon };
            assert_eq!(PathBuf::from(decode(&icon)), *expected_icon);
            assert_eq!(icon_index, 0);
        }

        fn deploy(&self, name: &str, selected: Option<&Path>, automatic: bool) -> Result<ShortcutOutcome, String> {
            let icon = if name == "源和储" { &self.program } else { &self.icon };
            deploy_shortcut(&self.program, &self.desktop, &self.state, name, icon, selected, automatic)
        }

        fn package(&self) -> PackageShortcut<'_> {
            PackageShortcut {
                executable: &self.program, desktop: &self.desktop, state_dir: &self.state,
                brand_name: "样品能源 测试版", brand_icon: &self.icon, standard_name: "源和储 YHCPowerOS 测试版",
            }
        }

        fn links(&self) -> Vec<PathBuf> {
            fs::read_dir(&self.desktop).unwrap().map(|entry| entry.unwrap().path())
                .filter(|path| path.extension().is_some_and(|extension| extension == "lnk")).collect()
        }
    }

    #[test]
    fn package_shortcut_follows_expiry_and_renewal() {
        let fixture = ShortcutFixture::new();
        let branded = fixture.desktop.join("样品能源 测试版.lnk");
        let taken = fixture.desktop.join("源和储 YHCPowerOS 测试版.lnk");
        let other = fixture.work.path().join("Other.exe");
        fs::write(&other, b"another executable").unwrap();
        write_shortcut(&taken, &other, &other).unwrap();
        let foreign = fs::read(&taken).unwrap();
        // The user's own link to this program without the package's icon is not ours.
        let own_link = fixture.desktop.join("我的入口.lnk");
        write_shortcut(&own_link, &fixture.program, &fixture.program).unwrap();
        let own_bytes = fs::read(&own_link).unwrap();
        write_shortcut(&branded, &fixture.program, &fixture.icon).unwrap();
        fs::create_dir(&fixture.state).unwrap();
        let shows = |path: &Path, icon: &Path| {
            let _apartment = ComApartment::new().unwrap();
            link_uses_icon(&load_link(path).unwrap(), icon)
        };

        fixture.package().follow(true).unwrap();
        assert!(shows(&branded, &fixture.icon));
        let standard = fixture.desktop.join("源和储 YHCPowerOS 测试版 (2).lnk");
        for _ in 0..2 {
            fixture.package().follow(false).unwrap();
            assert!(!branded.exists() && shows(&standard, &fixture.program));
            assert_eq!(fixture.links().len(), 3);
        }
        for _ in 0..2 {
            fixture.package().follow(true).unwrap();
            assert!(!standard.exists() && shows(&branded, &fixture.icon));
            assert_eq!(fixture.links().len(), 3);
        }
        assert_eq!(fs::read(&taken).unwrap(), foreign);
        assert_eq!(fs::read(&own_link).unwrap(), own_bytes);

        // A name chosen by the user stays; only the icon follows.
        let renamed = fixture.desktop.join("办公室电脑.lnk");
        fs::rename(&branded, &renamed).unwrap();
        fixture.package().follow(false).unwrap();
        assert!(shows(&renamed, &fixture.program));
        fixture.package().follow(true).unwrap();
        assert!(shows(&renamed, &fixture.icon));

        // Deleted in either state: nothing is made again.
        fixture.package().follow(false).unwrap();
        fs::remove_file(&renamed).unwrap();
        for active in [false, true, false] {
            fixture.package().follow(active).unwrap();
            assert_eq!(fixture.links().len(), 2);
        }
        assert_eq!(fs::read(&own_link).unwrap(), own_bytes);
    }

    #[test]
    fn packages_local_brand_and_builds_one_shortcut_for_the_extracted_path() {
        let work = tempfile::tempdir().unwrap();
        let root = work.path().join("source");
        fs::create_dir(&root).unwrap();
        let program = b"unchanged program bytes";
        fs::write(root.join(APP), program).unwrap();
        fs::write(root.join("desktop-local.sqlite3"), b"private project").unwrap();
        for name in RESOURCES {
            let directory = root.join("resources").join(name);
            fs::create_dir_all(&directory).unwrap();
            fs::write(directory.join("shipped.dat"), b"runtime").unwrap();
        }
        let mut logo = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(8, 8, image::Rgba([230, 100, 40, 255])))
            .write_to(&mut logo, ImageFormat::Png).unwrap();
        let draft = BrandDraft { display_name: "衡阳验收".into(), logo_base64: STANDARD.encode(logo.get_ref()) };
        let path = build_zip(&root, work.path(), &draft, true).unwrap();
        let mut zip = zip::ZipArchive::new(File::open(&path).unwrap()).unwrap();
        let mut app = Vec::new();
        zip.by_name(APP).unwrap().read_to_end(&mut app).unwrap();
        assert_eq!(app, program);
        assert!(zip.by_name("desktop-local.sqlite3").is_err());
        assert!(zip.by_name("YHCPowerOS-Setup.exe").is_err());
        for name in RESOURCES {
            assert!(zip.by_name(&format!("resources/{name}/shipped.dat")).is_ok());
        }
        let extracted = work.path().join("解压后目录");
        zip.extract(&extracted).unwrap();
        assert_eq!(fs::read(extracted.join("brand/logo.png")).unwrap(), *logo.get_ref());
        fs::create_dir(extracted.join(".updates")).unwrap();
        let desktop = work.path().join("desktop");
        fs::create_dir(&desktop).unwrap();
        let existing = desktop.join("衡阳验收 YHCPowerOS 测试版.lnk");
        fs::write(&existing, b"existing shortcut").unwrap();
        create_first_launch_shortcut(&extracted, &desktop).unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"existing shortcut");
        assert!(desktop.join("衡阳验收 YHCPowerOS 测试版 (2).lnk").exists());
        create_first_launch_shortcut(&extracted, &desktop).unwrap();
        assert_eq!(fs::read_dir(&desktop).unwrap().count(), 2);
        assert_eq!(fs::read_to_string(extracted.join(".updates/oem-shortcut-created")).unwrap(),
            extracted.join(APP).to_str().unwrap());
    }

    #[test]
    fn rejects_invalid_png() {
        let draft = BrandDraft { display_name: "衡阳验收".into(), logo_base64: STANDARD.encode(b"not PNG") };
        assert_eq!(draft.prepare(true).err().as_deref(), Some("OEM_LOGO_INVALID"));
    }
}
