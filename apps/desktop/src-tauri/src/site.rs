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
const OFFICIAL: &str = "https://yhcpower.com";

pub(crate) struct Site {
    pub environment: &'static str,
    pub origin: &'static str,
    pub identifier: &'static str,
    pub vault_key: &'static str,
    pub name: String,
    /// Public half of the key that this website signs OEM brands with.
    brand_key: Option<&'static str>,
    logo: Option<Vec<u8>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Description {
    schema_version: u32,
    origin: String,
    environment: String,
    name: String,
    #[serde(default)]
    brand_key: Option<String>,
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

/// Base data (`catalog`), example curves (`energy-sample`) and example projects (`projects`) that the website put into this copy.
/// The installer has compared every file with the list in the package.
pub(crate) fn data(kind: &str) -> Option<PathBuf> {
    current()?;
    let folder = std::env::current_exe().ok()?.parent()?.join("site-data").join(kind);
    (folder.is_dir() && crate::portable::no_link_chain(&folder).is_ok()).then_some(folder)
}

/// Checks the names and logos of OEM accounts and packages; None when the website has no such key.
pub(crate) fn brand_key() -> Option<&'static str> {
    if edition() { current()?.brand_key } else { option_env!("YHC_OEM_PUBLIC_KEY_DER") }
}

pub(crate) fn environment() -> Option<&'static str> {
    if edition() { current().map(|site| site.environment) } else { option_env!("YHC_PRODUCT_ENVIRONMENT") }
}

/// The first start in the folder of the earlier installers. Everybody registers again on our new website, so a project
/// that was also in the cloud would stay hidden behind an account that is gone: it becomes a project of this computer.
/// The database as it was stays beside it.
pub(crate) fn take_over(folder: &Path, database: &Path) -> Result<(), String> {
    let done = folder.join("site-edition");
    if current().is_none_or(|site| site.origin != OFFICIAL) || done.exists() {
        return Ok(());
    }
    adopt(database)?;
    fs::write(done, env!("CARGO_PKG_VERSION")).map_err(|error| error.to_string())
}

fn adopt(database: &Path) -> Result<(), String> {
    if !database.is_file() {
        return Ok(());
    }
    let copy = database.with_file_name("desktop-local.before-0.2.sqlite3");
    let unfinished = copy.with_extension("new");
    let db = crate::working_draft::open_database(database)?;
    if !copy.exists() {
        let _ = fs::remove_file(&unfinished);
        db.execute("VACUUM INTO ?1", [unfinished.to_str().ok_or("LOCAL_PROJECT_BACKUP_FAILED")?]).map_err(|error| error.to_string())?;
        fs::rename(&unfinished, &copy).map_err(|error| error.to_string())?;
    }
    db.execute("DELETE FROM project_cloud_owner", []).map(|_| ()).map_err(|error| error.to_string())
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
    // Our own website handed out other installers before. Their users keep the projects on their computers.
    let (identifier, vault_key) = if site.origin == OFFICIAL && environment == "production" {
        ("com.yhcpoweros.product.production", "YHCPowerOS:Desktop:WeChat:v1:product:production")
    } else {
        (&*format!("{IDENTIFIER}.{id}").leak(), &*format!("YHCPowerOS:Desktop:WeChat:v1:product:site:{id}").leak())
    };
    Some(Site {
        environment,
        identifier,
        vault_key,
        origin: site.origin.leak(),
        name: site.name,
        brand_key: site.brand_key.map(|key| &*key.leak()),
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
        // Projects made with the earlier installers of our own website stay visible; its test edition is another program.
        other["origin"] = json!(OFFICIAL);
        let own = installed(&other, b"x").unwrap();
        assert_eq!(own.identifier, "com.yhcpoweros.product.production");
        assert_eq!(own.vault_key, "YHCPowerOS:Desktop:WeChat:v1:product:production");
        other["environment"] = json!("staging");
        assert!(installed(&other, b"x").unwrap().identifier.starts_with("com.yhcpoweros.product.site."));
    }

    #[test]
    fn projects_of_the_earlier_program_become_local_and_a_copy_stays() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("desktop-local.sqlite3");
        adopt(&path).unwrap(); // a new computer
        assert!(!path.exists());
        let db = crate::working_draft::open_database(&path).unwrap();
        let (project, owner) = (uuid::Uuid::new_v4().to_string(), uuid::Uuid::new_v4().to_string());
        db.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE','2026-11-13T14:39:17.795Z')", [&project]).unwrap();
        db.execute("INSERT INTO project_cloud_owner(project_id,owner_user_id,package_sha256) VALUES(?1,?2,?3)", [&project, &owner, &"a".repeat(64)]).unwrap();
        assert!(crate::cloud_project::cloud_project_access(&db, &project, Some("another")).is_err());
        adopt(&path).unwrap();
        assert!(crate::cloud_project::cloud_project_access(&db, &project, Some("another")).is_ok());
        let copy = rusqlite::Connection::open(folder.path().join("desktop-local.before-0.2.sqlite3")).unwrap();
        assert_eq!(copy.query_row("SELECT owner_user_id FROM project_cloud_owner", [], |row| row.get::<_, String>(0)).unwrap(), owner);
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
