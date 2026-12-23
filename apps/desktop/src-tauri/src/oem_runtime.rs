use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tempfile::{NamedTempFile, tempdir_in};
use uuid::Uuid;

use crate::loopback_credential_store::{CredentialVault, WindowsVault};
use crate::{
    oem_portable::{self, BrandDraft, ShortcutOutcome},
    portable,
    product_account::AccountAccess,
};

const PREFIX: &str = "/api/v2/account/oem";
const LOCAL: &str = "OEM_LOCAL_FILE_FAILED";
const INVALID: &str = "OEM_BRAND_SIGNATURE_INVALID";
const NO_INSTALLER: &str = "OEM_INSTALLER_UNAVAILABLE";
const STARTER: &str = "双击绿色安装.exe";
const PROGRAM: &str = "程序压缩包.zip";
const README: &str = "安装前阅读.txt";
const RELEASE_README: &[u8] = include_bytes!("../../../../scripts/release/安装前阅读.txt");
const MAX_ENVELOPE: u64 = 8 * 1024 * 1024;
const MAX_DESKTOP: u64 = 256 * 1024 * 1024;
const MAX_PROGRAM: u64 = 2 * 1024 * 1024 * 1024;
const MAX_OFFLINE_SECONDS: u64 = 24 * 60 * 60;
static MUTATION: Mutex<()> = Mutex::new(());
static WINDOW_BRAND: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    descriptor: String,
    signature: String,
    logo: String,
    installer_signature: Option<String>,
    program_sha256: Option<String>,
    version: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RuntimeBrand {
    schema_version: u32,
    purpose: String,
    environment: String,
    user_id: Uuid,
    edition: String,
    organization_id: Uuid,
    display_name: String,
    logo_sha256: String,
    issued_at: u64,
    valid_until: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InstallerBrand {
    schema_version: u32,
    organization_id: Uuid,
    environment: String,
    display_name: String,
    logo_sha256: String,
    installer_sha256: String,
    installer_signature_sha256: String,
}

struct Cache {
    envelope: Envelope,
    receipt: LocalReceipt,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LocalReceipt {
    signature_digest: String,
    local_at_receipt: u64,
    tick_at_receipt: u64,
}

fn verify_envelope(envelope: &Envelope) -> Result<(Vec<u8>, Vec<u8>, Vec<u8>), String> {
    let key = option_env!("YHC_OEM_PUBLIC_KEY_DER").ok_or("OEM_BRAND_SIGNING_UNAVAILABLE")?;
    if envelope.descriptor.len() > 12 * 1024
        || envelope.signature.len() > 1024
        || envelope.logo.len() > 4 * (4usize * 1024 * 1024).div_ceil(3)
    {
        return Err(INVALID.into());
    }
    let decode = |value: &str| STANDARD.decode(value).map_err(|_| INVALID.to_owned());
    let descriptor = decode(&envelope.descriptor)?;
    let signature = decode(&envelope.signature)?;
    ring::signature::UnparsedPublicKey::new(
        &ring::signature::RSA_PKCS1_2048_8192_SHA256,
        decode(key)?,
    )
    .verify(&descriptor, &signature)
    .map_err(|_| INVALID)?;
    Ok((descriptor, signature, decode(&envelope.logo)?))
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn environment() -> Result<&'static str, String> {
    option_env!("YHC_PRODUCT_ENVIRONMENT").ok_or_else(|| "SOFTWARE_CHANNEL_REFUSED".into())
}

fn local_clock() -> Result<(u64, u64), String> {
    let wall = crate::weather_authorization::now()?;
    let tick = unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() };
    Ok((wall, tick))
}

fn elapsed_at(wall: u64, tick: u64, saved_wall: u64, saved_tick: u64) -> Option<u64> {
    let wall_elapsed = wall.checked_sub(saved_wall)?;
    let tick_elapsed = tick.checked_sub(saved_tick)? / 1000;
    (wall_elapsed.abs_diff(tick_elapsed) <= 120).then_some(wall_elapsed.max(tick_elapsed))
}

impl Cache {
    fn new(envelope: Envelope, (local_at_receipt, tick_at_receipt): (u64, u64)) -> Self {
        let receipt = LocalReceipt {
            signature_digest: sha(envelope.signature.as_bytes()),
            local_at_receipt,
            tick_at_receipt,
        };
        Self { envelope, receipt }
    }

    fn active(&self, owner: &str) -> Result<RuntimeBrand, String> {
        let (descriptor, _, logo) = verify_envelope(&self.envelope)?;
        let signed: RuntimeBrand = serde_json::from_slice(&descriptor).map_err(|_| INVALID)?;
        if signed.schema_version != 1
            || signed.purpose != "DESKTOP_OEM_BRAND"
            || signed.environment != environment()?
            || signed.user_id.to_string() != owner
            || signed.organization_id.is_nil()
            || signed.logo_sha256 != sha(&logo)
            || signed.display_name.trim().is_empty()
        {
            return Err(INVALID.into());
        }
        match (signed.edition.as_str(), signed.valid_until) {
            ("PERSONAL" | "TEAM", None) => (),
            ("PERSONAL_MONTHLY", Some(valid_until)) => {
                let (wall, tick) = local_clock()?;
                let estimated = elapsed_at(
                    wall,
                    tick,
                    self.receipt.local_at_receipt,
                    self.receipt.tick_at_receipt,
                )
                .and_then(|elapsed| signed.issued_at.checked_add(elapsed))
                .ok_or("OEM_BRAND_CLOCK_UNVERIFIED")?;
                if valid_until <= estimated
                    || valid_until > signed.issued_at.saturating_add(MAX_OFFLINE_SECONDS)
                {
                    return Err(INVALID.into());
                }
            }
            _ => return Err(INVALID.into()),
        }
        Ok(signed)
    }
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|_| LOCAL.into())
}

fn draft_path(app: &AppHandle, owner: &str, organization: Uuid) -> Result<PathBuf, String> {
    let owner = Uuid::parse_str(owner).map_err(|_| INVALID)?;
    Ok(data_dir(app)?
        .join("oem-brands")
        .join(format!("{owner}-{organization}.json")))
}

struct Installation {
    exe: PathBuf,
    state: PathBuf,
    receipt_key: String,
}

impl Installation {
    fn get(app: &AppHandle) -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|_| LOCAL)?;
        portable::no_link_chain(&exe)?;
        let install_id = sha(exe.to_string_lossy().to_lowercase().as_bytes());
        let state = data_dir(app)?.join("oem-installations").join(&install_id);
        let receipt_key = format!("YHCPowerOS:Desktop:OEM:v1:{}:{install_id}", environment()?);
        Ok(Self {
            exe,
            state,
            receipt_key,
        })
    }

    fn cache_file(&self) -> PathBuf {
        self.state.join("active-brand.json")
    }

    fn read_cache(&self) -> Option<Cache> {
        let path = self.cache_file();
        portable::no_link_chain(&path).ok()?;
        let file = File::open(path).ok()?;
        if file.metadata().ok()?.len() > MAX_ENVELOPE {
            return None;
        }
        let envelope: Envelope = serde_json::from_reader(file.take(MAX_ENVELOPE)).ok()?;
        let receipt: LocalReceipt =
            serde_json::from_slice(&WindowsVault.read(&self.receipt_key).ok()??).ok()?;
        (receipt.signature_digest == sha(envelope.signature.as_bytes()))
            .then_some(Cache { envelope, receipt })
    }

    fn save_cache(&self, cache: &Cache) -> Result<(), String> {
        fs::create_dir_all(&self.state).map_err(|_| LOCAL)?;
        portable::no_link_chain(&self.state)?;
        let mut temp = NamedTempFile::new_in(&self.state).map_err(|_| LOCAL)?;
        serde_json::to_writer(&mut temp, &cache.envelope).map_err(|_| LOCAL)?;
        temp.persist(self.cache_file()).map_err(|_| LOCAL)?;
        let receipt = serde_json::to_vec(&cache.receipt).map_err(|_| LOCAL)?;
        WindowsVault.write(&self.receipt_key, &receipt)
    }

    fn clear_cache(&self) -> Result<(), String> {
        WindowsVault.delete(&self.receipt_key)?;
        match fs::remove_file(self.cache_file()) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(LOCAL.into()),
        }
    }

    fn icon(&self, signed: &RuntimeBrand, envelope: &Envelope) -> Result<PathBuf, String> {
        let icon = self.state.join(format!("{}.ico", signed.logo_sha256));
        if icon.exists() {
            portable::no_link_chain(&icon)?;
            return Ok(icon);
        }
        let draft: BrandDraft = serde_json::from_value(json!({
            "displayName": signed.display_name, "logoBase64": envelope.logo,
        }))
        .map_err(|_| INVALID)?;
        let (_, _, bytes) = draft.prepare(environment()? == "staging")?;
        fs::create_dir_all(&self.state).map_err(|_| LOCAL)?;
        portable::no_link_chain(&self.state)?;
        let mut temp = NamedTempFile::new_in(&self.state).map_err(|_| LOCAL)?;
        temp.write_all(&bytes).map_err(|_| LOCAL)?;
        temp.persist_noclobber(&icon).map_err(|_| LOCAL)?;
        Ok(icon)
    }
}

fn lease(
    app: &AppHandle,
    expected: u64,
) -> Result<(Arc<AccountAccess>, String, reqwest::Client), String> {
    let access = app.state::<Arc<AccountAccess>>().inner().clone();
    let (epoch, owner, client) = access.lease()?;
    if epoch != expected {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    Ok((access, owner, client))
}

pub(crate) fn read_brand(app: &AppHandle, epoch: u64, organization: Uuid) -> Result<Value, String> {
    let (access, owner, client) = lease(app, epoch)?;
    let remote = access.request(
        &client,
        Method::GET,
        &format!("{PREFIX}/{organization}/brand"),
        None,
        &[],
    )?;
    access.with_lease(epoch, &owner, || {
        if remote["displayName"].is_string() && remote["logoBase64"].is_string() {
            return Ok(
                json!({"displayName": remote["displayName"], "logoBase64":remote["logoBase64"]}),
            );
        }
        let local = oem_portable::read_draft(&draft_path(app, &owner, organization)?)?;
        serde_json::to_value(local).map_err(|_| LOCAL.into())
    })
}

fn save_brand(
    access: &AccountAccess,
    client: &reqwest::Client,
    organization: Uuid,
    brand: Value,
) -> Result<(), String> {
    let draft: BrandDraft =
        serde_json::from_value(brand.clone()).map_err(|_| "OEM_BRAND_INVALID")?;
    draft.prepare(environment()? == "staging")?;
    access.request(
        client,
        Method::PUT,
        &format!("{PREFIX}/{organization}/brand"),
        Some(&brand),
        &[],
    )?;
    Ok(())
}

fn apply_window(
    app: &AppHandle,
    brand: Option<(&RuntimeBrand, &Envelope)>,
) -> Result<Value, String> {
    let view = if let Some((signed, envelope)) = brand {
        json!({"name": signed.display_name, "logoUrl": format!("data:image/png;base64,{}", envelope.logo)})
    } else {
        portable::read_desktop_brand().unwrap_or(Value::Null)
    };
    if let Some(window) = app.get_webview_window("main") {
        let fallback_title = if environment().as_deref() == Ok("staging") {
            "源和储 · YHCPowerOS 测试版"
        } else {
            "源和储 · YHCPowerOS"
        };
        let product = fallback_title.trim_start_matches("源和储 · ");
        let title = view["name"].as_str().map_or_else(
            || fallback_title.to_owned(),
            |name| format!("{name} · {product}"),
        );
        let logo_key = brand
            .map(|(signed, _)| signed.logo_sha256.clone())
            .or_else(|| view["logoUrl"].as_str().map(|value| sha(value.as_bytes())));
        let identity = (title, logo_key);
        let mut applied = WINDOW_BRAND.lock().map_err(|_| LOCAL)?;
        if applied.as_ref() != Some(&identity) {
            window.set_title(&identity.0).map_err(|_| LOCAL)?;
            let icon = view["logoUrl"]
                .as_str()
                .and_then(|data| data.strip_prefix("data:image/png;base64,"))
                .and_then(|encoded| STANDARD.decode(encoded).ok())
                .and_then(|logo| tauri::image::Image::from_bytes(&logo).ok())
                .or_else(|| app.default_window_icon().cloned());
            if let Some(icon) = icon {
                window.set_icon(icon).map_err(|_| LOCAL)?;
            }
            *applied = Some(identity);
        }
    }
    Ok(view)
}

fn current(access: &AccountAccess, client: &reqwest::Client) -> Result<Option<Cache>, String> {
    let sent_at = local_clock()?;
    let response = access.request(
        client,
        Method::GET,
        &format!("{PREFIX}/current-brand"),
        None,
        &[],
    )?;
    if response.is_null() {
        return Ok(None);
    }
    Ok(Some(Cache::new(
        serde_json::from_value(response).map_err(|_| INVALID)?,
        sent_at,
    )))
}

pub(crate) fn refresh(
    app: &AppHandle,
    database: &Path,
    epoch: u64,
    online: bool,
) -> Result<Value, String> {
    if option_env!("YHC_OEM_PUBLIC_KEY_DER").is_none()
        || crate::green_software_update::root().is_err()
    {
        return portable::read_desktop_brand();
    }
    let _guard = MUTATION.lock().map_err(|_| LOCAL)?;
    let access = app.state::<Arc<AccountAccess>>();
    let install = Installation::get(app)?;
    let db = crate::working_draft::open_initialized_database(database)?;
    let owner = access.with_owner(&db, epoch, |owner| Ok(owner.to_owned()))?;
    let remote = if online {
        match access.lease() {
            Ok((current_epoch, current_owner, client))
                if current_epoch == epoch && current_owner == owner =>
            {
                match current(&access, &client) {
                    Ok(value) => Some(value),
                    Err(error)
                        if error == "ACCOUNT_NETWORK_FAILED"
                            || error == "OEM_BRAND_SIGNING_UNAVAILABLE" =>
                    {
                        None
                    }
                    Err(_) => Some(None),
                }
            }
            _ => None,
        }
    } else {
        None
    };
    access.with_owner(&db, epoch, |current_owner| {
        if current_owner != owner {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        let cached = match remote {
            Some(Some(cache)) if cache.active(&owner).is_ok() => {
                let _ = install.save_cache(&cache);
                Some(cache)
            }
            Some(_) => {
                let _ = install.clear_cache();
                None
            }
            None => install.read_cache(),
        };
        if let Some((cache, signed)) = cached
            .as_ref()
            .and_then(|cache| cache.active(&owner).ok().map(|signed| (cache, signed)))
        {
            return apply_window(app, Some((&signed, &cache.envelope)));
        }
        if owner == "LOCAL" {
            let _ = install.clear_cache();
        }
        // Installation-source shortcut artwork is permanent. Account expiry,
        // logout and account switches only change the running application's brand.
        apply_window(app, None)
    })
}

pub(crate) fn start_expiry_checks(app: &AppHandle) {
    if option_env!("YHC_OEM_PUBLIC_KEY_DER").is_none()
        || crate::green_software_update::root().is_err()
    {
        return;
    }
    let app = app.clone();
    let store = app.state::<crate::LocalStorePath>().0.clone();
    let _ = std::thread::Builder::new()
        .name("desktop-brand-expiry".into())
        .spawn(move || {
            let mut last = None;
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let Ok(_operation) = crate::software_update::enter_operation() else {
                    continue;
                };
                let Ok(epoch) = app.state::<Arc<AccountAccess>>().epoch() else {
                    continue;
                };
                if let Ok(brand) = refresh(&app, &store, epoch, false) {
                    let state = (epoch, brand);
                    if last.as_ref() != Some(&state) {
                        let _ = app.emit(
                            "product-desktop-brand",
                            json!({"epoch": state.0, "brand": state.1}),
                        );
                        last = Some(state);
                    }
                }
            }
        });
}

pub(crate) fn deploy(
    app: &AppHandle,
    epoch: u64,
    organization: Uuid,
    brand: Value,
    selected: Option<&Path>,
) -> Result<Value, String> {
    crate::green_software_update::root()?;
    let _guard = MUTATION.lock().map_err(|_| LOCAL)?;
    let (access, owner, client) = lease(app, epoch)?;
    save_brand(&access, &client, organization, brand)?;
    let cache = current(&access, &client)?.ok_or("OEM_ORGANIZATION_NOT_FOUND")?;
    let signed = cache.active(&owner)?;
    if signed.organization_id != organization {
        return Err("OEM_ORGANIZATION_NOT_FOUND".into());
    }
    let install = Installation::get(app)?;
    let desktop = app.path().desktop_dir().map_err(|_| LOCAL)?;
    access.with_lease(epoch, &owner, || {
        let icon = install.icon(&signed, &cache.envelope)?;
        match oem_portable::deploy_shortcut(
            &install.exe,
            &desktop,
            &install.state,
            &signed.display_name,
            &icon,
            selected,
            false,
        )? {
            ShortcutOutcome::Choices(shortcuts) => {
                Ok(json!({"deployed":false,"shortcuts":shortcuts}))
            }
            ShortcutOutcome::Deployed(path) => {
                install.save_cache(&cache)?;
                apply_window(app, Some((&signed, &cache.envelope)))?;
                Ok(json!({"deployed":true,"path":path}))
            }
            ShortcutOutcome::Unchanged => Ok(json!({"deployed":false})),
        }
    })
}

fn fetch_asset(
    client: &reqwest::Client,
    organization: Uuid,
    asset: &str,
    target: &Path,
    max: u64,
) -> Result<(), String> {
    let profile = crate::loopback_access::Profile::compiled()?;
    if !profile.is_product_https() {
        return Err("SOFTWARE_CHANNEL_REFUSED".into());
    }
    let url = format!("{}{PREFIX}/{organization}/{asset}", profile.origin);
    tauri::async_runtime::block_on(async {
        let mut response = client
            .get(url)
            .timeout(Duration::from_secs(900))
            .send()
            .await
            .map_err(|_| "ACCOUNT_NETWORK_FAILED")?;
        let expected = response
            .content_length()
            .filter(|size| (512..=max).contains(size))
            .ok_or(NO_INSTALLER)?;
        if !response.status().is_success() {
            return Err(NO_INSTALLER.into());
        }
        let mut file = File::create(target).map_err(|_| LOCAL)?;
        let mut size = 0u64;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "ACCOUNT_NETWORK_FAILED")?
        {
            size = size.saturating_add(chunk.len() as u64);
            if size > expected {
                return Err(NO_INSTALLER.into());
            }
            file.write_all(&chunk).map_err(|_| LOCAL)?;
        }
        if size != expected {
            return Err(NO_INSTALLER.into());
        }
        file.sync_all().map_err(|_| LOCAL.into())
    })
}

fn check_program(path: &Path, directory: &Path, installed: &Path) -> Result<(), String> {
    let mut archive =
        zip::ZipArchive::new(File::open(path).map_err(|_| LOCAL)?).map_err(|_| INVALID)?;
    if archive
        .file_names()
        .any(|name| name.to_ascii_lowercase().starts_with(".oem/"))
    {
        return Err(INVALID.into());
    }
    let mut executable = NamedTempFile::new_in(directory).map_err(|_| LOCAL)?;
    let mut member = archive.by_name("YHCPowerOS.exe").map_err(|_| INVALID)?;
    let size = member.size();
    if !(512..=MAX_DESKTOP).contains(&size)
        || std::io::copy(&mut (&mut member).take(size + 1), &mut executable).map_err(|_| INVALID)?
            != size
    {
        return Err(INVALID.into());
    }
    drop(member);
    if portable::hash_file(executable.path())? != portable::hash_file(installed)? {
        return Err("SOFTWARE_RESOURCE_REVISION_MISMATCH".into());
    }
    let mut signature = String::new();
    archive
        .by_name("YHCPowerOS.exe.minisig")
        .map_err(|_| INVALID)?
        .take(4097)
        .read_to_string(&mut signature)
        .map_err(|_| INVALID)?;
    if signature.len() > 4096 {
        return Err(INVALID.into());
    }
    let key = option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").ok_or("SOFTWARE_CHANNEL_REFUSED")?;
    portable::verify_signature(executable.path(), key, &STANDARD.encode(signature))?;
    Ok(())
}

pub(crate) fn package(
    app: &AppHandle,
    epoch: u64,
    organization: Uuid,
    brand: Value,
    destination: &Path,
) -> Result<Value, String> {
    let root = crate::green_software_update::root()?;
    if !destination.is_absolute() || !destination.is_dir() {
        return Err(LOCAL.into());
    }
    portable::no_link_chain(destination)?;
    let (access, owner, client) = lease(app, epoch)?;
    save_brand(&access, &client, organization, brand)?;
    let response = access.request(
        &client,
        Method::GET,
        &format!("{PREFIX}/{organization}/package"),
        None,
        &[],
    )?;
    let envelope: Envelope = serde_json::from_value(response).map_err(|_| INVALID)?;
    let version = option_env!("YHC_SOFTWARE_RELEASE_VERSION").ok_or(NO_INSTALLER)?;
    if envelope.version.as_deref() != Some(version) {
        return Err("OEM_INSTALLER_VERSION_MISMATCH".into());
    }
    let (descriptor, signature, logo) = verify_envelope(&envelope)?;
    let signed: InstallerBrand = serde_json::from_slice(&descriptor).map_err(|_| INVALID)?;
    let installer_signature = envelope
        .installer_signature
        .as_ref()
        .filter(|value| value.len() <= 5500)
        .ok_or(INVALID)?;
    let installer_signature = STANDARD.decode(installer_signature).map_err(|_| INVALID)?;
    if signed.schema_version != 1
        || signed.environment != environment()?
        || signed.organization_id != organization
        || signed.display_name.trim().is_empty()
        || signed.logo_sha256 != sha(&logo)
        || signed.installer_signature_sha256 != sha(&installer_signature)
    {
        return Err(INVALID.into());
    }

    let stage = tempdir_in(destination).map_err(|_| LOCAL)?;
    let installer = stage.path().join(STARTER);
    let program = stage.path().join(PROGRAM);
    fetch_asset(&client, organization, "installer", &installer, MAX_DESKTOP)?;
    fetch_asset(&client, organization, "program", &program, MAX_PROGRAM)?;
    if portable::hash_file(&installer)? != signed.installer_sha256
        || envelope.program_sha256.as_deref() != Some(portable::hash_file(&program)?.as_str())
    {
        return Err(INVALID.into());
    }
    check_program(&program, stage.path(), &root.join("YHCPowerOS.exe"))?;
    let mut zip = zip::ZipWriter::new_append(
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&program)
            .map_err(|_| LOCAL)?,
    )
    .map_err(|_| INVALID)?;
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, contents) in [
        (".oem/oem-brand.json", descriptor),
        (".oem/oem-brand.sig", signature),
        (".oem/oem-logo.png", logo),
        (".oem/installer.minisig", installer_signature),
    ] {
        zip.start_file(name, options).map_err(|_| LOCAL)?;
        zip.write_all(&contents).map_err(|_| LOCAL)?;
    }
    zip.finish()
        .map_err(|_| LOCAL)?
        .sync_all()
        .map_err(|_| LOCAL)?;
    fs::write(stage.path().join(README), RELEASE_README).map_err(|_| LOCAL)?;
    access.request(
        &client,
        Method::GET,
        &format!("{PREFIX}/{organization}/brand"),
        None,
        &[],
    )?;
    let output = destination.join(format!(
        "OEM-绿色安装-{version}-{}",
        Uuid::new_v4().simple()
    ));
    access.with_lease(epoch, &owner, || {
        fs::rename(stage.path(), &output).map_err(|_| LOCAL)?;
        Ok(json!({"path": output}))
    })
}

pub(crate) async fn select_directory(window: WebviewWindow) -> Result<Option<PathBuf>, String> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows::{
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
                CoTaskMemFree, CoUninitialize,
            },
            UI::Shell::{
                FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS,
                FileOpenDialog, IFileOpenDialog, SIGDN_FILESYSPATH,
            },
        },
        core::{HRESULT, w},
    };
    struct Com;
    impl Drop for Com {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    let owner = window.clone();
    let (send, mut receive) = tauri::async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            let pick = |handle| -> windows::core::Result<Option<PathBuf>> {
                unsafe {
                    CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
                    let _com = Com;
                    let dialog: IFileOpenDialog =
                        CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                    dialog.SetOptions(
                        dialog.GetOptions()?
                            | FOS_FORCEFILESYSTEM
                            | FOS_NOCHANGEDIR
                            | FOS_PATHMUSTEXIST
                            | FOS_PICKFOLDERS,
                    )?;
                    dialog.SetTitle(w!("选择专属安装包保存位置"))?;
                    match dialog.Show(Some(handle)) {
                        Ok(()) => (),
                        Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => {
                            return Ok(None);
                        }
                        Err(error) => return Err(error),
                    }
                    let selected = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
                    let path = PathBuf::from(OsString::from_wide(selected.as_wide()));
                    CoTaskMemFree(Some(selected.0.cast()));
                    Ok(Some(path))
                }
            };
            let selection = owner
                .hwnd()
                .map_err(|_| LOCAL.to_owned())
                .and_then(|handle| pick(handle).map_err(|_| LOCAL.to_owned()));
            let _ = send.try_send(selection);
        })
        .map_err(|_| LOCAL)?;
    receive.recv().await.ok_or(LOCAL.to_owned())?
}

pub(crate) fn open_directory(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("OEM-绿色安装-"))
    {
        return Err(LOCAL.into());
    }
    portable::no_link_chain(path)?;
    for file in [STARTER, PROGRAM, README] {
        let candidate = path.join(file);
        if !portable::no_link(&candidate)?.is_file() {
            return Err(LOCAL.into());
        }
    }
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map_err(|_| LOCAL)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_brand_clock_requires_a_consistent_wall_and_monotonic_time() {
        assert_eq!(elapsed_at(3600, 7_210_000, 3000, 6_610_000), Some(600));
        assert_eq!(elapsed_at(3601, 7_210_000, 3000, 6_610_000), Some(601));
        assert_eq!(elapsed_at(2999, 7_210_000, 3000, 6_610_000), None);
        assert_eq!(elapsed_at(3600, 3000, 3000, 6_610_000), None);
        assert_eq!(elapsed_at(3600, 7_700_000, 3000, 6_610_000), None);
    }
}
