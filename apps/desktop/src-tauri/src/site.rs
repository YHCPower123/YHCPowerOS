//! The site edition: one program for every self-hosted website.
//!
//! Its installer leaves `site.json` and `logo.png` in `installation-source`. They come from the
//! website that made the package and say which website this copy belongs to. Every website has its
//! own data folder and sign-in on the computer. All other builds have their address compiled in.
use std::{fs, path::{Path, PathBuf}, sync::OnceLock};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const FOLDER: &str = "installation-source";
/// Also searched for by `InstalledCopy.cs`.
const IDENTIFIER: &str = "com.yhcpoweros.product.site";

pub(crate) struct Site {
    pub environment: &'static str,
    pub origin: &'static str,
    pub identifier: &'static str,
    pub vault_key: &'static str,
    pub name: String,
    logo: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Description {
    schema_version: u32,
    origin: String,
    environment: String,
    name: String,
}

pub(crate) const fn edition() -> bool {
    option_env!("YHC_DESKTOP_SITE").is_some()
}

/// The website of this copy; None in the other builds, and when the files are missing or wrong.
pub(crate) fn current() -> Option<&'static Site> {
    static SITE: OnceLock<Option<Site>> = OnceLock::new();
    if !edition() {
        return None;
    }
    SITE.get_or_init(|| read(&std::env::current_exe().ok()?.parent()?.join(FOLDER))).as_ref()
}

/// Base data (`catalog`) and example curves (`energy-sample`) that the website put into this copy.
/// The installer has compared every file with the list in the package.
pub(crate) fn data(kind: &str) -> Option<PathBuf> {
    current()?;
    let folder = std::env::current_exe().ok()?.parent()?.join("site-data").join(kind);
    (folder.is_dir() && crate::portable::no_link_chain(&folder).is_ok()).then_some(folder)
}

pub(crate) fn environment() -> Option<&'static str> {
    if edition() { current().map(|site| site.environment) } else { option_env!("YHC_PRODUCT_ENVIRONMENT") }
}

fn valid_origin(origin: &str) -> bool {
    reqwest::Url::parse(origin).is_ok_and(|url| {
        url.scheme() == "https" && url.host_str().is_some() && url.origin().ascii_serialization() == origin
    })
}

fn read(folder: &Path) -> Option<Site> {
    let file = |name: &str, limit: u64| {
        let path = folder.join(name);
        crate::portable::no_link_chain(&path).ok()?;
        let size = crate::portable::no_link(&path).ok()?.len();
        (1..=limit).contains(&size).then(|| fs::read(path).ok())?
    };
    let site: Description = serde_json::from_slice(&file("site.json", 4096)?).ok()?;
    let environment = match site.environment.as_str() {
        "staging" => "staging",
        "production" => "production",
        _ => return None,
    };
    let name_fits = site.name.trim() == site.name
        && (1..=40).contains(&site.name.chars().count())
        && !site.name.chars().any(char::is_control);
    if site.schema_version != 1 || !valid_origin(&site.origin) || !name_fits {
        return None;
    }
    let id = format!("{:x}", Sha256::digest(site.origin.as_bytes()))[..16].to_owned();
    Some(Site {
        environment,
        identifier: format!("{IDENTIFIER}.{id}").leak(),
        vault_key: format!("YHCPowerOS:Desktop:WeChat:v1:product:site:{id}").leak(),
        origin: site.origin.leak(),
        name: site.name,
        logo: file("logo.png", 4 * 1024 * 1024).filter(|logo| logo.starts_with(b"\x89PNG\r\n\x1a\n")),
    })
}

/// The program was started from an incomplete folder: there is no window yet that could say so.
#[cfg_attr(not(feature = "product-https"), allow(dead_code))]
pub(crate) fn explain_missing_files() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
        let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (text, title) = (wide("软件文件不完整，不能启动。请到您的网站重新下载安装包，再安装一次。"), wide("无法启动"));
        unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONERROR) };
    }
}

impl Site {
    /// In the form of `oem_source::view`.
    pub(crate) fn brand(&self) -> serde_json::Value {
        let logo = self.logo.as_ref().map(|logo| format!("data:image/png;base64,{}", STANDARD.encode(logo)));
        serde_json::json!({"name": self.name, "logoUrl": logo})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn description() -> Value {
        json!({"schemaVersion": 1, "origin": "https://energy.example.com", "environment": "production", "name": "样品能源"})
    }

    fn installed(description: &Value, logo: &[u8]) -> Option<Site> {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("site.json"), description.to_string()).unwrap();
        fs::write(folder.path().join("logo.png"), logo).unwrap();
        read(folder.path())
    }

    #[test]
    fn a_site_package_gives_its_address_name_and_logo() {
        let site = installed(&description(), b"\x89PNG\r\n\x1a\nlogo").unwrap();
        assert_eq!((site.origin, site.environment), ("https://energy.example.com", "production"));
        assert_eq!(site.brand()["name"], "样品能源");
        assert!(site.brand()["logoUrl"].as_str().unwrap().starts_with("data:image/png;base64,iVBOR"));
        // A picture that cannot be shown does not stop the program.
        assert!(installed(&description(), b"<svg/>").unwrap().brand()["logoUrl"].is_null());
    }

    #[test]
    fn every_site_has_its_own_data_folder_and_sign_in() {
        let mut other = description();
        other["origin"] = json!("https://energy.example.com:8443");
        let (one, two) = (installed(&description(), b"x").unwrap(), installed(&other, b"x").unwrap());
        assert_ne!(one.identifier, two.identifier);
        assert_ne!(one.vault_key, two.vault_key);
        assert!(one.identifier.starts_with("com.yhcpoweros.product.site."));
    }

    #[test]
    fn a_wrong_description_gives_no_site() {
        for (field, value) in [
            ("schemaVersion", json!(2)), ("environment", json!("local")), ("name", json!("")), ("name", json!(" 空格")), ("name", json!("换\n行")),
            ("origin", json!("http://energy.example.com")), ("origin", json!("https://energy.example.com/")),
            ("origin", json!("https://a@energy.example.com")), ("origin", json!("https://Energy.example.com")), ("extra", json!(1)),
        ] {
            let mut wrong = description();
            wrong[field] = value;
            assert!(installed(&wrong, b"x").is_none(), "{wrong}");
        }
        assert!(read(Path::new("missing")).is_none());
    }
}
