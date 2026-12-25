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
use tempfile::NamedTempFile;
use uuid::Uuid;

use crate::loopback_credential_store::{CredentialVault, WindowsVault};
use crate::{
    oem_portable::{self, BrandDraft, ShortcutOutcome},
    oem_source,
    portable,
    product_account::AccountAccess,
};

pub(crate) const PREFIX: &str = "/api/v2/account/oem";
pub(crate) const LOCAL: &str = "OEM_LOCAL_FILE_FAILED";
pub(crate) const INVALID: &str = "OEM_BRAND_SIGNATURE_INVALID";
const MAX_ENVELOPE: u64 = 8 * 1024 * 1024;
const MAX_OFFLINE_SECONDS: u64 = 24 * 60 * 60;
static MUTATION: Mutex<()> = Mutex::new(());
static WINDOW_BRAND: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Envelope {
    descriptor: String,
    signature: String,
    logo: String,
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

pub(crate) fn verify_envelope(envelope: &Envelope) -> Result<(Vec<u8>, Vec<u8>, Vec<u8>), String> {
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

pub(crate) fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) fn environment() -> Result<&'static str, String> {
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

    /// A brand that the server signed for this account. Saved copies are also bound to this
    /// installation by `read_cache`. Says nothing about whether the benefit still runs.
    fn known(&self, owner: &str) -> Result<RuntimeBrand, String> {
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
        Ok(signed)
    }

    /// `known`, and the benefit runs now.
    fn active(&self, owner: &str) -> Result<RuntimeBrand, String> {
        let signed = self.known(owner)?;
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

pub(crate) fn lease(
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

pub(crate) fn save_brand(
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

fn account_view(signed: &RuntimeBrand, envelope: &Envelope) -> Value {
    json!({"name": signed.display_name, "logoUrl": format!("data:image/png;base64,{}", envelope.logo)})
}

fn view_icon(view: &Value) -> Option<tauri::image::Image<'static>> {
    let encoded = view["logoUrl"].as_str()?.strip_prefix("data:image/png;base64,")?;
    tauri::image::Image::from_bytes(&STANDARD.decode(encoded).ok()?).ok()
}

/// What the first window shows from its first moment, without asking the server: the last brand
/// confirmed for the account of this computer, else that of the package, else null (源和储).
pub(crate) fn start_view(app: &AppHandle, db: &rusqlite::Connection) -> Value {
    let account = || {
        option_env!("YHC_OEM_PUBLIC_KEY_DER")?;
        crate::green_software_update::root().ok()?;
        let access = app.state::<Arc<AccountAccess>>();
        let owner = access.with_brand_owner(db, access.epoch().ok()?, |owner| Ok(owner.to_owned())).ok()?;
        let cache = Installation::get(app).ok()?.read_cache()?;
        let signed = cache.known(&owner).ok()?;
        Some(account_view(&signed, &cache.envelope))
    };
    account().unwrap_or_else(|| oem_source::view(app))
}

/// Title and icon that go with a view; none for 源和储.
pub(crate) fn window_identity(view: &Value, title: &str) -> Option<(String, Option<tauri::image::Image<'static>>)> {
    let product = title.strip_prefix("源和储 · ").unwrap_or(title);
    Some((format!("{} · {product}", view["name"].as_str()?), view_icon(view)))
}

fn apply_window(
    app: &AppHandle,
    brand: Option<(&RuntimeBrand, &Envelope)>,
) -> Result<Value, String> {
    let view = if let Some((signed, envelope)) = brand {
        account_view(signed, envelope)
    } else {
        oem_source::view(app)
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
            let icon = view_icon(&view).or_else(|| app.default_window_icon().cloned());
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
        return Ok(oem_source::view(app));
    }
    let _guard = MUTATION.lock().map_err(|_| LOCAL)?;
    let access = app.state::<Arc<AccountAccess>>();
    let install = Installation::get(app)?;
    let db = crate::working_draft::open_initialized_database(database)?;
    let owner = access.with_brand_owner(&db, epoch, |owner| Ok(owner.to_owned()))?;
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
    access.with_brand_owner(&db, epoch, |current_owner| {
        if current_owner != owner {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        // Only an answer of the server ends a brand. Without one the last known brand stays,
        // as for a package brand; it is a name and a logo and grants the account nothing.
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
            .and_then(|cache| cache.known(&owner).ok().map(|signed| (cache, signed)))
        {
            return apply_window(app, Some((&signed, &cache.envelope)));
        }
        if owner == "LOCAL" {
            let _ = install.clear_cache();
        }
        // Without an account brand the package's own brand is shown while its benefit is
        // active. The shortcut of the package follows that benefit in `oem_source`.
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
