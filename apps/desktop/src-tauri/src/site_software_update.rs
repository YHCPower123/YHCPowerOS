//! Updates of the site edition. The website packs one installer (`desktop_package.py`); an installed copy fetches only
//! the files that it does not have, puts a complete package together and starts the new installer, which waits for this
//! program to end, checks every file, replaces the program folder at once and starts it again. Projects, sign-in,
//! base data and settings are elsewhere or kept by the installer. The website has no signing key of its own: what
//! arrives is trusted like the installer that the user downloads from the same address.
use std::{collections::HashMap, fs, io::{Read, Write}, path::{Path, PathBuf}};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::portable::{self, Artifact};

pub(crate) const PATH: &str = "/api/v2/desktop-update";
pub(crate) const LIST_LIMIT: usize = 1024 * 1024;
const PACKAGE_LIMIT: u64 = 1024 * 1024 * 1024;
const INSTALLER: &str = "installer.exe";
const MANIFEST: &str = "SHA256SUMS.txt";
/// The name that the installer looks for beside itself (`StandardPortablePayload.cs`).
const ARCHIVE: &str = "程序压缩包.zip";

#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Release {
    pub version: Option<String>,
    files: Vec<PackageFile>,
}

#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PackageFile {
    name: String,
    sha256: String,
    size_bytes: u64,
    packed_bytes: u64,
    /// Deflate without a header, as in the package.
    packed: bool,
}

/// Where the parts of the new package come from.
pub(crate) struct Plan {
    release: Release,
    root: PathBuf,
    /// Files of this copy that the new version keeps, by their content.
    kept: HashMap<String, PathBuf>,
}

impl Release {
    /// Some(version) when the website offers a newer program than this one.
    pub(crate) fn newer(&self, current: &str) -> Result<Option<String>, String> {
        let Some(version) = &self.version else { return Ok(None) };
        let parse = |value: &str| semver::Version::parse(value).map_err(|_| "SOFTWARE_VERSION_INVALID".to_owned());
        let (target, current) = (parse(version)?, parse(current)?);
        let mut names = std::collections::HashSet::new();
        let valid = self.files.iter().all(|file| portable::valid_hash(&file.sha256) && names.insert(file.name.as_str())
                && file.packed_bytes > 0 && !file.name.contains(['\\', ':']) && !file.name.starts_with('/')
                && file.name.split('/').all(|part| !part.is_empty() && part != "." && part != ".."))
            && self.files.iter().try_fold(0u64, |sum, file| sum.checked_add(file.size_bytes.max(file.packed_bytes))).is_some_and(|sum| sum <= PACKAGE_LIMIT)
            && [INSTALLER, MANIFEST, "YHCPowerOS.exe"].iter().all(|name| names.contains(name));
        if !valid || !target.pre.is_empty() || !target.build.is_empty() {
            return Err("SOFTWARE_METADATA_INVALID".into());
        }
        Ok((target > current).then(|| version.clone()))
    }
}

impl Plan {
    /// Reads the files of this copy: a damaged one is fetched again.
    pub(crate) fn new(release: Release, root: &Path) -> Result<Self, String> {
        let listed = fs::read_to_string(root.join(MANIFEST)).map_err(|_| "SOFTWARE_PORTABLE_LAYOUT_REQUIRED")?;
        let here: HashMap<&str, &str> = listed.lines().filter_map(|line| {
            let mut parts = line.split('\t');
            let sha = parts.next()?;
            parts.next()?;
            Some((sha, parts.next()?))
        }).collect();
        let kept = release.files.iter().filter_map(|file| {
            let path = root.join(here.get(file.sha256.as_str())?);
            portable::no_link_chain(&path).ok()?;
            (portable::hash_file(&path).ok()? == file.sha256).then(|| (file.sha256.clone(), path))
        }).collect();
        Ok(Self { release, root: root.to_owned(), kept })
    }

    fn missing(&self) -> impl Iterator<Item = &PackageFile> {
        let mut seen = std::collections::HashSet::new();
        self.release.files.iter().filter(move |file| !self.kept.contains_key(&file.sha256) && seen.insert(&file.sha256))
    }

    pub(crate) fn download_size(&self) -> u64 {
        self.missing().map(|file| file.packed_bytes).sum()
    }

    /// The package is kept once beside the installer and once more while it is unpacked next to the program.
    pub(crate) fn check_space(&self, folder: &Path) -> Result<(), String> {
        let size: u64 = self.release.files.iter().map(|file| file.size_bytes).sum();
        portable::check_space(folder, size + self.download_size())?;
        portable::check_space(&self.root, size)
    }

    pub(crate) fn downloads(&self, origin: &str) -> Vec<Artifact> {
        self.missing().map(|file| Artifact {
            url: format!("{origin}{PATH}/{}", file.sha256),
            size_bytes: file.packed_bytes, sha256: file.sha256.clone(), signature: String::new(),
        }).collect()
    }

    /// Installer and package in `job`, from this copy and the downloads there. Every file is compared with the list.
    pub(crate) fn assemble(&self, job: &Path) -> Result<(), String> {
        const WRITE: &str = "SOFTWARE_DOWNLOAD_WRITE_FAILED";
        let archive = fs::OpenOptions::new().write(true).create_new(true).open(job.join(ARCHIVE)).map_err(|_| WRITE)?;
        let mut archive = zip::ZipWriter::new(archive);
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for file in &self.release.files {
            let mut input: Box<dyn Read> = if let Some(path) = self.kept.get(&file.sha256) {
                Box::new(fs::File::open(path).map_err(|_| "SOFTWARE_VERIFY_FAILED")?)
            } else {
                let source = fs::File::open(job.join(&file.sha256)).map_err(|_| "SOFTWARE_VERIFY_FAILED")?;
                if file.packed { Box::new(flate2::read::DeflateDecoder::new(source)) } else { Box::new(source) }
            };
            if file.name == INSTALLER {
                let mut output = fs::OpenOptions::new().write(true).create_new(true).open(job.join(INSTALLER)).map_err(|_| WRITE)?;
                copy_verified(&mut input, &mut output, file)?;
                output.sync_all().map_err(|_| WRITE)?;
            } else {
                archive.start_file(file.name.as_str(), stored).map_err(|_| WRITE)?;
                copy_verified(&mut input, &mut archive, file)?;
            }
        }
        // An OEM package keeps its own name and logo.
        for name in crate::oem_source::BRAND {
            if let Ok(content) = fs::read(self.root.join(crate::oem_source::FOLDER).join(name)) {
                archive.start_file(format!(".oem/{name}"), stored).map_err(|_| WRITE)?;
                archive.write_all(&content).map_err(|_| WRITE)?;
            }
        }
        archive.finish().and_then(|file| Ok(file.sync_all()?)).map_err(|_| WRITE)?;
        for file in self.missing() {
            let _ = fs::remove_file(job.join(&file.sha256));
        }
        Ok(())
    }
}

fn copy_verified(input: &mut dyn Read, output: &mut dyn Write, file: &PackageFile) -> Result<(), String> {
    let (mut hash, mut size, mut buffer) = (Sha256::new(), 0u64, vec![0; 256 * 1024]);
    loop {
        let read = input.read(&mut buffer).map_err(|_| "SOFTWARE_VERIFY_FAILED")?;
        if read == 0 { break }
        size += read as u64;
        if size > file.size_bytes { return Err("SOFTWARE_VERIFY_FAILED".into()) }
        hash.update(&buffer[..read]);
        output.write_all(&buffer[..read]).map_err(|_| "SOFTWARE_DOWNLOAD_WRITE_FAILED")?;
    }
    if size != file.size_bytes || format!("{:x}", hash.finalize()) != file.sha256 {
        return Err("SOFTWARE_VERIFY_FAILED".into());
    }
    Ok(())
}

/// Not in the program folder: the installer replaces that one while it runs from here.
pub(crate) fn updates_folder(data: &Path) -> Result<PathBuf, String> {
    let folder = data.join("software-update");
    fs::create_dir_all(&folder).map_err(|_| "SOFTWARE_STAGE_UNAVAILABLE")?;
    portable::no_link_chain(&folder)?;
    Ok(folder)
}

/// Finished or abandoned updates. What is still in use stays until the next time.
pub(crate) fn clean(folder: &Path) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with("job-") {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

pub(crate) fn installer_command(job: &Path, root: &Path) -> std::process::Command {
    let mut command = std::process::Command::new(job.join(INSTALLER));
    command.arg("--upgrade").arg(root).arg(std::process::id().to_string()).current_dir(job);
    command.env_remove("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sha(bytes: &[u8]) -> String {
        format!("{:x}", Sha256::digest(bytes))
    }

    fn deflate(bytes: &[u8]) -> Vec<u8> {
        let mut output = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        output.write_all(bytes).unwrap();
        output.finish().unwrap()
    }

    fn release(files: &[(&str, &[u8])]) -> Release {
        Release { version: Some("1.3.0".into()), files: files.iter().map(|(name, bytes)| PackageFile {
            name: (*name).into(), sha256: sha(bytes), size_bytes: bytes.len() as u64, packed_bytes: deflate(bytes).len() as u64, packed: true,
        }).collect() }
    }

    #[test]
    fn only_new_files_are_fetched_and_the_package_is_complete() {
        let (root, job) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::create_dir(root.path().join("resources")).unwrap();
        for (name, bytes) in [("YHCPowerOS.exe", &b"old program"[..]), ("resources/same.bin", b"same"), ("resources/damaged.bin", b"changed on disk")] {
            fs::write(root.path().join(name), bytes).unwrap();
        }
        fs::write(root.path().join(MANIFEST), format!("{}\t11\tYHCPowerOS.exe\r\n{}\t4\tresources/same.bin\r\n{}\t4\tresources/damaged.bin\r\n",
            sha(b"old program"), sha(b"same"), sha(b"good"))).unwrap();
        let files: [(&str, &[u8]); 5] = [(INSTALLER, b"installer"), ("YHCPowerOS.exe", b"new program"), ("resources/same.bin", b"same"),
            ("resources/damaged.bin", b"good"), (MANIFEST, b"list")];
        let release = release(&files);
        assert_eq!(release.newer("1.2.9").unwrap().as_deref(), Some("1.3.0"));
        assert_eq!(release.newer("1.3.0").unwrap(), None);
        let plan = Plan::new(release, root.path()).unwrap();
        let wanted: Vec<_> = plan.downloads("https://a.example").iter().map(|artifact| artifact.sha256.clone()).collect();
        assert_eq!(wanted, [sha(b"installer"), sha(b"new program"), sha(b"good"), sha(b"list")]);
        for (_, bytes) in files.iter().filter(|(_, bytes)| wanted.contains(&sha(bytes))) {
            fs::write(job.path().join(sha(bytes)), deflate(bytes)).unwrap();
        }
        plan.assemble(job.path()).unwrap();
        assert_eq!(fs::read(job.path().join(INSTALLER)).unwrap(), b"installer");
        let mut archive = zip::ZipArchive::new(fs::File::open(job.path().join(ARCHIVE)).unwrap()).unwrap();
        assert_eq!(archive.len(), 4);
        for (name, bytes) in &files[1..] {
            let mut content = Vec::new();
            archive.by_name(name).unwrap().read_to_end(&mut content).unwrap();
            assert_eq!(&content, bytes);
        }
        assert_eq!(fs::read_dir(job.path()).unwrap().count(), 2);
    }

    #[test]
    fn wrong_content_and_wrong_lists_are_refused() {
        let (root, job) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::write(root.path().join(MANIFEST), "").unwrap();
        let files: [(&str, &[u8]); 3] = [(INSTALLER, b"installer"), ("YHCPowerOS.exe", b"program"), (MANIFEST, b"list")];
        let plan = Plan::new(release(&files), root.path()).unwrap();
        for (_, bytes) in &files {
            fs::write(job.path().join(sha(bytes)), deflate(b"other")).unwrap();
        }
        assert_eq!(plan.assemble(job.path()).unwrap_err(), "SOFTWARE_VERIFY_FAILED");
        for name in ["../x", "/x", "a//b", "a\\b", "c:x", "."] {
            assert!(release(&[files[0], files[1], files[2], (name, b"x")]).newer("1.0.0").is_err(), "{name}");
        }
        assert!(release(&files[..2]).newer("1.0.0").is_err());
        assert_eq!(Release { version: None, files: Vec::new() }.newer("1.0.0").unwrap(), None);
    }
}
