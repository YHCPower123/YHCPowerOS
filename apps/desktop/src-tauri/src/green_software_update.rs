//! Signed executable updates for the flat Windows green distribution.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::portable::{self, Artifact};

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GreenRelease {
    pub environment: String,
    pub version: String,
    pub notes: String,
    pub resource_manifest_sha256: String,
    pub application: Artifact,
}

pub(crate) fn channel() -> Option<(&'static str, &'static str)> {
    if !cfg!(all(windows, target_arch = "x86_64", feature = "product-https"))
        || option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").is_none() {
        return None;
    }
    match option_env!("YHC_PRODUCT_ENVIRONMENT")? {
        "staging" => Some(("staging", "https://staging.example.com/desktop-updates/staging-cn")),
        "production" => Some(("production", "https://yhcpower.com/desktop-updates/production-cn")),
        _ => None,
    }
}

fn validate_for(release: &GreenRelease, current: &str, environment: &str, origin: &str) -> Result<bool, String> {
    let target = semver::Version::parse(&release.version).map_err(|_| "SOFTWARE_VERSION_INVALID")?;
    let current = semver::Version::parse(current).map_err(|_| "SOFTWARE_VERSION_INVALID")?;
    if !target.pre.is_empty() || !target.build.is_empty() {
        return Err("SOFTWARE_VERSION_NOT_NEWER".into());
    }
    let application = &release.application;
    if release.environment != environment || release.notes.len() > 4000
        || application.url != format!("{origin}/assets/{}/YHCPowerOS.exe", release.version)
        || !portable::valid_hash(&application.sha256) || application.size_bytes < 512
        || application.size_bytes > 256 * 1024 * 1024
        || application.signature.is_empty() || application.signature.len() > 4096 {
        return Err("SOFTWARE_ARTIFACT_INVALID".into());
    }
    Ok(target > current)
}

pub(crate) fn validate(release: &GreenRelease, current: &str) -> Result<bool, String> {
    let (environment, origin) = channel().ok_or("SOFTWARE_CHANNEL_REFUSED")?;
    if !portable::valid_hash(&release.resource_manifest_sha256)
        || Some(release.resource_manifest_sha256.as_str()) != option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256") {
        return Err("SOFTWARE_RESOURCE_REVISION_MISMATCH".into());
    }
    validate_for(release, current, environment, origin)
}

/// Select the environment's mirror after validating the canonical release metadata.
pub(crate) fn cdn_application(release: &GreenRelease) -> Option<Artifact> {
    let mirror = match release.environment.as_str() {
        "staging" => "https://download-staging.example.com",
        "production" => "https://download.yhcpower.com",
        _ => return None,
    };
    Some(Artifact {
        url: format!("{mirror}/{}/YHCPowerOS.exe", release.version),
        ..release.application.clone()
    })
}

pub(crate) fn root() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|_| "PORTABLE_ROOT_INVALID")?;
    if exe.file_name().is_none_or(|name| name != "YHCPowerOS.exe") {
        return Err("SOFTWARE_PORTABLE_LAYOUT_REQUIRED".into());
    }
    portable::no_link_chain(&exe)?;
    Ok(exe.parent().ok_or("PORTABLE_ROOT_INVALID")?.to_owned())
}

pub(crate) fn verify(path: &Path, release: &GreenRelease) -> Result<(), String> {
    let key = option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").ok_or("SOFTWARE_CHANNEL_REFUSED")?;
    let artifact = &release.application;
    portable::no_link_chain(path)?;
    if portable::no_link(path)?.len() != artifact.size_bytes || portable::hash_file(path)? != artifact.sha256 {
        return Err("PORTABLE_PACKAGE_HASH_INVALID".into());
    }
    let comment = portable::signature_comment(path, key, &artifact.signature)?;
    let signed = comment.split('\t').find_map(|part| part.strip_prefix("version:")).map(str::trim_start);
    if signed.map(|value| value.strip_prefix('v').unwrap_or(value)) != Some(release.version.as_str()) {
        return Err("SOFTWARE_SIGNED_VERSION_MISMATCH".into());
    }
    Ok(())
}

#[cfg(windows)]
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GreenRequest {
    pub parent_pid: u32,
    pub current_version: String,
    pub release: GreenRelease,
}

#[cfg(windows)]
pub(crate) fn run_worker() -> Result<(), String> {
    use serde_json::json;
    use std::{fs, time::{Duration, Instant}};
    let worker = std::env::current_exe().map_err(|_| "PORTABLE_JOB_INVALID")?;
    portable::no_link_chain(&worker)?;
    let job = worker.parent().ok_or("PORTABLE_JOB_INVALID")?;
    let updates = job.parent().ok_or("PORTABLE_JOB_INVALID")?;
    let root = updates.parent().ok_or("PORTABLE_JOB_INVALID")?;
    let name = job.file_name().and_then(|name| name.to_str()).ok_or("PORTABLE_JOB_INVALID")?;
    if worker.file_name().is_none_or(|name| name != "green-worker.exe")
        || updates.file_name().is_none_or(|name| name != ".updates")
        || name.strip_prefix("job-").is_none_or(|id| uuid::Uuid::parse_str(id).map_or(true, |id| format!("job-{id}") != name)) {
        return Err("PORTABLE_JOB_INVALID".into());
    }
    let _worker_lease = portable::worker_lease(root)?;
    let request = job.join("request.json");
    let original = root.join("YHCPowerOS.exe");
    let payload = job.join("next.exe");
    portable::no_link_chain(&request)?;
    if portable::no_link(&request)?.len() > 65536 || job.join("previous.exe").exists()
        || updates.join("boot-request.json").exists() {
        return Err("PORTABLE_REQUEST_INVALID".into());
    }
    let request: GreenRequest = serde_json::from_slice(&fs::read(request).map_err(|_| "PORTABLE_REQUEST_INVALID")?)
        .map_err(|_| "PORTABLE_REQUEST_INVALID")?;
    if option_env!("YHC_SOFTWARE_RELEASE_VERSION") != Some(request.current_version.as_str())
        || !validate(&request.release, &request.current_version)?
        || portable::hash_file(&worker)? != portable::hash_file(&original)? {
        return Err("PORTABLE_REQUEST_INVALID".into());
    }
    let parent = portable::ParentHandle::open(request.parent_pid, &original)?;
    write_new(&job.join("ready.json"), &json!({"pid":std::process::id()}))?;
    parent.wait()?;
    drop(parent);

    let previous = job.join("previous.exe");
    let boot = updates.join("boot-request.json");
    let result = (|| -> Result<(), String> {
        let _lease = portable::application_lease(root)?;
        verify(&payload, &request.release)?;
        write_new(&boot, &json!({"job":name,"version":request.release.version}))?;
        replace(&original, &payload, Some(&previous))?;
        drop(_lease);
        let mut child = start(&original, root)?;
        let deadline = Instant::now() + Duration::from_secs(180);
        loop {
            let ready = portable::read_boot_ready(&job.join("boot-ready.json"), child.id(), &request.release.version);
            if portable::worker_boot_observation(ready, || child.try_wait())? {
                fs::remove_file(&boot).map_err(|_| "PORTABLE_BOOT_CLEANUP_FAILED")?;
                return Ok(());
            }
            if Instant::now() >= deadline { return Err("PORTABLE_RECOVERY_REQUIRED".into()); }
            std::thread::sleep(Duration::from_millis(100));
        }
    })();
    if result.is_err() {
        // A booted process still owns the application lease. Keep the backup
        // intact until that process exits and recovery can safely obtain it.
        if let Ok(lease) = portable::application_lease(root) {
            let restored = if previous.exists() && original.exists() {
                replace(&original, &previous, None).is_ok()
            } else if previous.exists() {
                portable::no_link_chain(&previous).is_ok() && fs::rename(&previous, &original).is_ok()
            } else {
                original.exists()
            };
            if restored {
                if boot.exists() { let _ = fs::remove_file(&boot); }
                drop(lease);
                let _ = start(&original, root);
            }
        }
    }
    write_new(&job.join("result.json"), &json!({"version":request.release.version,"success":result.is_ok(),"error":result.as_ref().err()}))?;
    result
}

#[cfg(windows)]
fn write_new(path: &Path, value: &serde_json::Value) -> Result<(), String> {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().create_new(true).write(true).open(path).map_err(|_| "PORTABLE_JOB_INVALID")?;
    serde_json::to_writer(&mut f, value).map_err(|_| "PORTABLE_JOB_INVALID")?;
    f.flush().and_then(|_| f.sync_all()).map_err(|_| "PORTABLE_JOB_INVALID".into())
}

#[cfg(windows)]
fn replace(current: &Path, next: &Path, backup: Option<&Path>) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    for path in [current, next] { portable::no_link_chain(path)?; }
    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let current = wide(current);
    let next = wide(next);
    let backup = backup.map(wide);
    let ok = unsafe { windows_sys::Win32::Storage::FileSystem::ReplaceFileW(
        current.as_ptr(), next.as_ptr(), backup.as_ref().map_or(std::ptr::null(), |p| p.as_ptr()), 0,
        std::ptr::null(), std::ptr::null(),
    ) };
    if ok == 0 { return Err("PORTABLE_REPLACE_FAILED".into()); }
    Ok(())
}

#[cfg(windows)]
fn start(exe: &Path, root: &Path) -> Result<std::process::Child, String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new(exe).current_dir(root).creation_flags(0x08000000)
        .spawn().map_err(|_| "PORTABLE_RESTART_FAILED".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn download_mirrors_are_bound_to_the_release_environment() {
        let origin = "https://staging.example.com/desktop-updates/staging-cn";
        let mut release = GreenRelease {
            environment: "staging".into(), version: "0.1.19".into(), notes: String::new(),
            resource_manifest_sha256: "b".repeat(64),
            application: Artifact { signature: "signature".into(), size_bytes: 1024,
                sha256: "a".repeat(64), url: format!("{origin}/assets/0.1.19/YHCPowerOS.exe") },
        };
        let mirror = cdn_application(&release).unwrap();
        assert_eq!(mirror.url, "https://download-staging.example.com/0.1.19/YHCPowerOS.exe");
        assert_eq!(mirror.sha256, release.application.sha256);
        assert_eq!(mirror.signature, release.application.signature);
        assert_eq!(mirror.size_bytes, release.application.size_bytes);
        release.environment = "production".into();
        let mirror = cdn_application(&release).unwrap();
        assert_eq!(mirror.url, "https://download.yhcpower.com/0.1.19/YHCPowerOS.exe");
        assert_eq!(mirror.sha256, release.application.sha256);
        assert_eq!(mirror.signature, release.application.signature);
        assert_eq!(mirror.size_bytes, release.application.size_bytes);
        release.environment = "local".into();
        assert!(cdn_application(&release).is_none());
    }

    #[test]
    fn green_update_metadata_offers_only_newer_releases_in_the_same_environment() {
        let origin = "https://staging.example.com/desktop-updates/staging-cn";
        let mut r = GreenRelease { environment: "staging".into(), version: "0.1.2".into(), notes: String::new(),
            resource_manifest_sha256: option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256").unwrap_or("").into(),
            application: Artifact { signature: "signature".into(), size_bytes: 1024, sha256: "a".repeat(64),
                url: format!("{origin}/assets/0.1.2/YHCPowerOS.exe") } };
        assert!(validate_for(&r, "0.1.1", "staging", origin).unwrap());
        assert!(!validate_for(&r, "0.1.2", "staging", origin).unwrap());
        assert!(!validate_for(&r, "0.1.3", "staging", origin).unwrap());
        assert!(validate_for(&r, "0.1.3", "production", origin).is_err());
        assert!(validate_for(&r, "0.1.1", "production", origin).is_err());
        r.application.url.push_str("?redirect=1");
        assert!(validate_for(&r, "0.1.1", "staging", origin).is_err());
    }
}
