//! Private portable layout contract; never owns project/catalog/database truth.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, io::Read, path::{Path, PathBuf}};

pub const PRODUCT_ID: &str = "com.yhcpoweros.rebuild.loopback.local";
pub const MAX_FILES: usize = 30_000;
pub const MAX_EXPANDED_BYTES: u64 = 8 * 1024 * 1024 * 1024;
pub const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_ARCHIVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub const UPDATE_ORIGIN: &str = "http://127.0.0.1:18205/desktop-updates/local-cn";
pub const STARTUP_PROTOCOL:u32=1;
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Artifact {pub signature:String,pub size_bytes:u64,pub sha256:String,pub url:String}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct RuntimeArtifact {pub id:String,pub signature:String,pub size_bytes:u64,pub sha256:String,pub url:String}
impl RuntimeArtifact {pub fn artifact(&self)->Artifact{Artifact{signature:self.signature.clone(),size_bytes:self.size_bytes,sha256:self.sha256.clone(),url:self.url.clone()}}}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ReleaseMetadata {pub format_version:u32,pub startup_protocol:u32,pub product_id:String,pub environment:String,pub edition:String,pub architecture:String,pub version:String,pub notes:String,pub application:Artifact,pub runtime:RuntimeArtifact}
impl ReleaseMetadata {pub fn download_size(&self,current_runtime:&str)->u64{self.application.size_bytes+if current_runtime==self.runtime.id{0}else{self.runtime.size_bytes}}}
pub fn validate_release(release:&ReleaseMetadata,current:&str)->Result<bool,String>{
    if release.format_version!=1||release.startup_protocol!=STARTUP_PROTOCOL||release.product_id!=PRODUCT_ID||release.environment!="local"||release.edition!="cn"||release.architecture!="x86_64"{return Err("SOFTWARE_SCOPE_INVALID".into());}
    let version=semver::Version::parse(&release.version).map_err(|_|"SOFTWARE_VERSION_INVALID")?;
    let old=semver::Version::parse(current).map_err(|_|"SOFTWARE_VERSION_INVALID")?;
    if version<old||!version.pre.is_empty()||!version.build.is_empty(){return Err("SOFTWARE_VERSION_NOT_NEWER".into());}
    if release.notes.len()>4000||!valid_hash(&release.runtime.id){return Err("SOFTWARE_METADATA_INVALID".into());}
    for (artifact,url) in [(&release.application,format!("{UPDATE_ORIGIN}/assets/{}/application.zip",release.version)),(&release.runtime.artifact(),format!("{UPDATE_ORIGIN}/runtime/{}/runtime.zip",release.runtime.id))] {
        if artifact.url!=url||artifact.signature.is_empty()||artifact.signature.len()>4096||artifact.size_bytes==0||artifact.size_bytes>MAX_ARCHIVE_BYTES||!valid_hash(&artifact.sha256){return Err("SOFTWARE_ARTIFACT_INVALID".into());}
    }
    Ok(version>old)
}

pub fn check_space(root:&Path,needed:u64)->Result<(),String>{
    no_link_chain(root)?;
    #[cfg(windows)] {
        use std::os::windows::ffi::OsStrExt;
        let name:Vec<u16>=root.as_os_str().encode_wide().chain(Some(0)).collect();let mut available=0u64;
        if unsafe{windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(name.as_ptr(),&mut available,std::ptr::null_mut(),std::ptr::null_mut())}==0{return Err("PORTABLE_SPACE_CHECK_FAILED".into());}
        if available<needed.saturating_add(32*1024*1024){return Err("PORTABLE_NOT_ENOUGH_SPACE".into());}
    }
    #[cfg(not(windows))] {let _=needed;return Err("PORTABLE_WINDOWS_REQUIRED".into());}
    #[allow(unreachable_code)] Ok(())
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct ManifestFile { pub path: String, pub size_bytes: u64, pub sha256: String }
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub format_version: u32, pub startup_protocol:u32, pub product_id: String, pub environment: String,
    pub edition: String, pub architecture: String, pub kind: String,
    pub version: String, pub runtime_id: Option<String>, pub files: Vec<ManifestFile>,
}
pub fn digest(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }
pub fn valid_hash(value: &str) -> bool { value.len()==64 && value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)) }
pub fn safe_member(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len()>1024 || value.contains(['\\', ':']) { return Err("PORTABLE_PATH_INVALID".into()); }
    for part in value.split('/') {
        let base=part.split('.').next().unwrap_or("").to_ascii_uppercase();
        if part.is_empty() || matches!(part,"."|"..") || part.ends_with([' ','.'])
            || part.chars().any(|c|c.is_control()||"<>\"|?*".contains(c))
            || matches!(base.as_str(),"CON"|"PRN"|"AUX"|"NUL"|"CONIN$"|"CONOUT$")
            || (base.len()==4 && (base.starts_with("COM")||base.starts_with("LPT")) && matches!(base.as_bytes()[3],b'1'..=b'9')) {
            return Err("PORTABLE_PATH_INVALID".into());
        }
    }
    Ok(())
}
pub fn no_link(path: &Path) -> Result<fs::Metadata, String> {
    let metadata=fs::symlink_metadata(path).map_err(|_|"PORTABLE_PATH_UNAVAILABLE")?;
    if metadata.file_type().is_symlink() { return Err("PORTABLE_LINK_REFUSED".into()); }
    #[cfg(windows)] { use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 { return Err("PORTABLE_REPARSE_REFUSED".into()); }
    }
    Ok(metadata)
}
pub fn no_link_chain(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() { no_link(ancestor)?; }
    Ok(())
}
pub fn hash_file(path: &Path) -> Result<String, String> {
    if !no_link(path)?.is_file() { return Err("PORTABLE_FILE_INVALID".into()); }
    let mut file=fs::File::open(path).map_err(|_|"PORTABLE_FILE_READ_FAILED")?;
    let mut hash=Sha256::new();let mut buffer=[0u8;65536];
    loop { let n=file.read(&mut buffer).map_err(|_|"PORTABLE_FILE_READ_FAILED")?;if n==0{break;}hash.update(&buffer[..n]); }
    Ok(format!("{:x}",hash.finalize()))
}
pub fn read_manifest(path: &Path) -> Result<(Manifest, String), String> {
    if no_link(path)?.len()>MAX_MANIFEST_BYTES { return Err("PORTABLE_MANIFEST_TOO_LARGE".into()); }
    let bytes=fs::read(path).map_err(|_|"PORTABLE_MANIFEST_READ_FAILED")?;
    Ok((serde_json::from_slice(&bytes).map_err(|_|"PORTABLE_MANIFEST_INVALID")?,digest(&bytes)))
}
pub fn validate_manifest(manifest: &Manifest, kind: &str, version: Option<&str>) -> Result<(), String> {
    if manifest.format_version!=1 || manifest.startup_protocol!=STARTUP_PROTOCOL || manifest.product_id!=PRODUCT_ID || manifest.environment!="local"
        || manifest.edition!="cn" || manifest.architecture!="x86_64" || manifest.kind!=kind || !matches!(kind,"app"|"runtime") {
        return Err("PORTABLE_SCOPE_INVALID".into());
    }
    let parsed=semver::Version::parse(&manifest.version).map_err(|_|"PORTABLE_VERSION_INVALID")?;
    if !parsed.pre.is_empty()||!parsed.build.is_empty()||version.is_some_and(|v|v!=manifest.version) { return Err("PORTABLE_VERSION_INVALID".into()); }
    if (kind=="app" && !manifest.runtime_id.as_deref().is_some_and(valid_hash)) || (kind=="runtime" && manifest.runtime_id.is_some()) {
        return Err("PORTABLE_RUNTIME_ID_INVALID".into());
    }
    if manifest.files.is_empty()||manifest.files.len()>MAX_FILES{return Err("PORTABLE_FILE_LIMIT".into());}
    let mut names=BTreeSet::new();let mut total=0u64;
    for file in &manifest.files {
        safe_member(&file.path)?;
        if !file.path.starts_with(&format!("{kind}/")) || file.path==format!("{kind}/manifest.json") || !valid_hash(&file.sha256)
            || !names.insert(file.path.to_lowercase()) { return Err("PORTABLE_FILE_MANIFEST_INVALID".into()); }
        let relative=file.path.strip_prefix(&format!("{kind}/")).ok_or("PORTABLE_FILE_MANIFEST_INVALID")?;
        let lower=relative.to_lowercase();
        if (kind=="app" && !matches!(relative,"yhcpower-desktop-rebuild.exe"|"portable-update-worker.exe")
            && !relative.strip_prefix("resources/spot-price/").is_some_and(|n|!n.contains('/')&&n.bytes().all(|b|b.is_ascii_alphanumeric()||b"_.-".contains(&b))))
            || (kind=="runtime" && (!["webview2/","load-runtime/","load-engine/yhc_load/"].iter().any(|p|relative.starts_with(p))
                || lower.ends_with(".sqlite3")||lower.ends_with(".db")||lower.ends_with(".key")||lower.ends_with(".pyc")||lower.contains("__pycache__"))) {
            return Err("PORTABLE_RESOURCE_REFUSED".into());
        }
        total=total.checked_add(file.size_bytes).filter(|n|*n<=MAX_EXPANDED_BYTES).ok_or("PORTABLE_FILE_LIMIT")?;
    }
    Ok(())
}
fn tree_files(root: &Path, directory: &Path, found: &mut BTreeSet<String>) -> Result<(), String> {
    if !no_link(directory)?.is_dir(){return Err("PORTABLE_DIRECTORY_INVALID".into());}
    for entry in fs::read_dir(directory).map_err(|_|"PORTABLE_DIRECTORY_READ_FAILED")? {
        let path=entry.map_err(|_|"PORTABLE_DIRECTORY_READ_FAILED")?.path();let meta=no_link(&path)?;
        if meta.is_dir(){tree_files(root,&path,found)?;} else if meta.is_file(){
            let relative=path.strip_prefix(root).map_err(|_|"PORTABLE_PATH_INVALID")?.to_str().ok_or("PORTABLE_PATH_INVALID")?.replace('\\',"/");
            safe_member(&relative)?;if !found.insert(relative.to_lowercase())||found.len()>MAX_FILES+1{return Err("PORTABLE_FILE_LIMIT".into());}
        }else{return Err("PORTABLE_FILE_INVALID".into());}
    }
    Ok(())
}
pub fn validate_tree(root: &Path, manifest: &Manifest, kind: &str, version: Option<&str>) -> Result<(), String> {
    validate_component(&root.join(kind),manifest,kind,version)
}
fn validate_component(directory:&Path,manifest:&Manifest,kind:&str,version:Option<&str>)->Result<(),String>{
    no_link_chain(directory)?;validate_manifest(manifest,kind,version)?;
    let mut actual=BTreeSet::new();tree_files(directory,directory,&mut actual)?;actual.remove("manifest.json");
    let prefix=format!("{kind}/");
    let expected: BTreeSet<_>=manifest.files.iter().map(|f|f.path.strip_prefix(&prefix).unwrap_or("").to_lowercase()).collect();
    if expected!=actual{return Err("PORTABLE_FILE_SET_MISMATCH".into());}
    for file in &manifest.files {
        let path=directory.join(file.path.strip_prefix(&prefix).ok_or("PORTABLE_PATH_INVALID")?);if no_link(&path)?.len()!=file.size_bytes||hash_file(&path)?!=file.sha256{return Err("PORTABLE_FILE_HASH_MISMATCH".into());}
    }
    Ok(())
}
#[derive(Deserialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
struct Profile {environment:String,edition:String,session_directory:PathBuf}
pub fn session_directory(root: &Path) -> Result<PathBuf, String> {
    let path=root.join("data/local-profile.json");no_link_chain(&path)?;
    if no_link(&path)?.len()>4096{return Err("PORTABLE_PROFILE_INVALID".into());}
    let profile:Profile=serde_json::from_slice(&fs::read(path).map_err(|_|"PORTABLE_PROFILE_INVALID")?).map_err(|_|"PORTABLE_PROFILE_INVALID")?;
    if profile.environment!="local"||profile.edition!="cn"||!profile.session_directory.is_absolute(){return Err("PORTABLE_PROFILE_INVALID".into());}
    Ok(profile.session_directory)
}
pub fn root_for_executable(exe: &Path) -> Result<Option<PathBuf>, String> {
    let app=exe.parent().ok_or("PORTABLE_ROOT_INVALID")?;
    if app.file_name().is_none_or(|n|n!="app") { return Ok(None); }
    let root=app.parent().ok_or("PORTABLE_ROOT_INVALID")?.to_path_buf();
    no_link_chain(&root)?;
    if !app.join("manifest.json").exists(){return Err("PORTABLE_MANIFEST_REQUIRED".into());}
    Ok(Some(root))
}
pub fn current_root() -> Result<Option<PathBuf>, String> { root_for_executable(&std::env::current_exe().map_err(|_|"PORTABLE_ROOT_INVALID")?) }
pub fn verify_layout(root: &Path, version: &str) -> Result<Manifest,String> {
    let (app,_)=read_manifest(&root.join("app/manifest.json"))?;validate_tree(root,&app,"app",Some(version))?;
    let (runtime,id)=read_manifest(&root.join("runtime/manifest.json"))?;
    if app.runtime_id.as_deref()!=Some(&id){return Err("PORTABLE_RUNTIME_MISMATCH".into());}
    validate_tree(root,&runtime,"runtime",None)?;
    for path in ["app/yhcpower-desktop-rebuild.exe","app/portable-update-worker.exe","runtime/webview2/msedgewebview2.exe","runtime/load-runtime/python.exe","runtime/load-runtime/manifest.json","runtime/load-engine/yhc_load/__init__.py"] {
        if !no_link(&root.join(path))?.is_file(){return Err("PORTABLE_RESOURCE_REQUIRED".into());}
    }
    Ok(app)
}
pub fn runtime_path(resource_dir: &Path, relative: &str) -> Result<PathBuf,String> {
    safe_member(relative)?;
    Ok(match current_root()? {Some(root)=>root.join("runtime").join(relative),None=>resource_dir.join("resources").join(relative)})
}
#[derive(Clone, Deserialize, Serialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Brand {
    pub name: String,
    pub logo: Option<String>,
    pub icon: Option<String>,
    pub test_brand: bool,
    #[serde(default)]
    pub create_shortcut: bool,
}
pub fn read_brand(root: &Path) -> Result<Brand,String> {
    let path=root.join("brand/config.json");no_link_chain(&path)?;
    if no_link(&path)?.len()>4096{return Err("PORTABLE_BRAND_INVALID".into());}
    let brand:Brand=serde_json::from_slice(&fs::read(path).map_err(|_|"PORTABLE_BRAND_INVALID")?).map_err(|_|"PORTABLE_BRAND_INVALID")?;
    if brand.name.trim().is_empty()||brand.name.chars().count()>80||brand.name.chars().any(char::is_control)
        || brand.logo.as_deref().is_some_and(|p|p!="logo.png") || brand.icon.as_deref().is_some_and(|p|p!="icon.ico") {return Err("PORTABLE_BRAND_INVALID".into());}
    for path in [brand.logo.as_ref(),brand.icon.as_ref()].into_iter().flatten(){
        let path=root.join("brand").join(path);no_link_chain(&path)?;let meta=no_link(&path)?;
        if !meta.is_file()||meta.len()>4*1024*1024{return Err("PORTABLE_BRAND_INVALID".into());}
    }
    Ok(brand)
}

#[tauri::command]
pub fn read_desktop_brand() -> Result<serde_json::Value,String> {
    desktop_brand_for_executable(&std::env::current_exe().map_err(|_|"PORTABLE_ROOT_INVALID")?)
}

pub(crate) fn desktop_brand_source(exe:&Path) -> Result<Option<(PathBuf, Brand)>,String> {
    let root=if exe.file_name().is_some_and(|name|name=="YHCPowerOS.exe"){
        let folder=exe.parent().ok_or("PORTABLE_ROOT_INVALID")?;
        if !folder.join("brand/config.json").try_exists().map_err(|_|"PORTABLE_BRAND_INVALID")? {
            return Ok(None);
        }
        no_link_chain(exe)?;
        folder.to_path_buf()
    }else{
        let Some(root)=root_for_executable(exe)? else{return Ok(None);};
        root
    };
    // Package-provided presentation only. Account access never reads these files.
    let brand=read_brand(&root)?;
    Ok(Some((root,brand)))
}

fn desktop_brand_for_executable(exe:&Path) -> Result<serde_json::Value,String> {
    use base64::Engine;
    let Some((root,brand))=desktop_brand_source(exe)? else{return Ok(serde_json::Value::Null);};
    let logo=brand.logo.as_ref().map(|p|fs::read(root.join("brand").join(p)).map(|b|format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(b))).map_err(|_|"PORTABLE_BRAND_INVALID")).transpose()?;
    Ok(serde_json::json!({"name":brand.name,"logoUrl":logo}))
}

pub(crate) fn desktop_window_brand(exe:&Path,default_title:&str) -> Result<Option<(String,Option<tauri::image::Image<'static>>)>,String> {
    let Some((root,brand))=desktop_brand_source(exe)? else{return Ok(None);};
    let product_title=default_title.strip_prefix("源和储 · ").unwrap_or(default_title);
    let title=format!("{} · {product_title}",brand.name.trim());
    let icon=[brand.logo,brand.icon].into_iter().flatten().find_map(|file| {
        tauri::image::Image::from_path(root.join("brand").join(file)).ok()
    });
    Ok(Some((title,icon)))
}

#[cfg(test)]
mod desktop_brand_tests {
    use super::*;

    #[test]
    fn installed_green_brand_uses_the_existing_cosmetic_view() {
        let temp=tempfile::tempdir().unwrap();
        let exe=temp.path().join("YHCPowerOS.exe");
        fs::write(&exe,b"synthetic executable").unwrap();
        assert_eq!(desktop_brand_for_executable(&exe).unwrap(),serde_json::Value::Null);
        let default_title="源和储 · YHCPowerOS 测试版";
        assert!(desktop_window_brand(&exe,default_title).unwrap().is_none());
        let brand=temp.path().join("brand");
        fs::create_dir(&brand).unwrap();
        fs::write(brand.join("logo.png"),b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(brand.join("icon.ico"),include_bytes!("../icons/icon.ico")).unwrap();
        fs::write(
            brand.join("config.json"),
            serde_json::to_vec(&Brand{name:"衡阳测试团队".into(),logo:Some("logo.png".into()),icon:Some("icon.ico".into()),test_brand:true,create_shortcut:false}).unwrap(),
        ).unwrap();
        assert_eq!(desktop_brand_for_executable(&exe).unwrap(),
            serde_json::json!({"name":"衡阳测试团队","logoUrl":"data:image/png;base64,iVBORw0KGgo="}));
        let (title,icon)=desktop_window_brand(&exe,default_title).unwrap().unwrap();
        assert_eq!(title,"衡阳测试团队 · YHCPowerOS 测试版");
        assert!(icon.is_some());
        fs::write(brand.join("config.json"),br#"{"name":"Test","logo":"../logo.png","testBrand":false}"#).unwrap();
        assert_eq!(desktop_brand_for_executable(&exe).unwrap_err(),"PORTABLE_BRAND_INVALID");
    }
}

pub fn verify_signature(path: &Path, key: &str, signature: &str) -> Result<(),String> {
    signature_comment(path, key, signature).map(|_| ())
}

pub(crate) fn signature_comment(path: &Path, key: &str, signature: &str) -> Result<String,String> {
    use base64::{Engine,engine::general_purpose::STANDARD};
    let decode=|value:&str|->Result<String,String>{
        String::from_utf8(STANDARD.decode(value).map_err(|_|"PORTABLE_SIGNATURE_INVALID")?).map_err(|_|"PORTABLE_SIGNATURE_INVALID".into())
    };
    let key=minisign_verify::PublicKey::decode(&decode(key)?).map_err(|_|"PORTABLE_SIGNATURE_INVALID")?;
    let signature=minisign_verify::Signature::decode(&decode(signature)?).map_err(|_|"PORTABLE_SIGNATURE_INVALID")?;
    let mut verifier=key.verify_stream(&signature).map_err(|_|"PORTABLE_SIGNATURE_INVALID")?;
    let mut file=fs::File::open(path).map_err(|_|"PORTABLE_ARCHIVE_UNAVAILABLE")?;let mut buffer=[0u8;65536];
    loop{let n=file.read(&mut buffer).map_err(|_|"PORTABLE_ARCHIVE_UNAVAILABLE")?;if n==0{break;}verifier.update(&buffer[..n]);}
    verifier.finalize().map_err(|_|"PORTABLE_SIGNATURE_INVALID")?;
    Ok(signature.trusted_comment().to_owned())
}

fn hold_checked_artifact(path:&Path,artifact:&Artifact)->Result<fs::File,String>{
    no_link_chain(path)?;
    let mut options=fs::OpenOptions::new();options.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;options.share_mode(1);}
    let handle=options.open(path).map_err(|_|"PORTABLE_ARCHIVE_BUSY")?;
    if handle.metadata().map_err(|_|"PORTABLE_ARCHIVE_UNAVAILABLE")?.len()!=artifact.size_bytes||hash_file(path)?!=artifact.sha256{return Err("PORTABLE_PACKAGE_HASH_INVALID".into());}
    Ok(handle)
}

pub fn hold_verified_artifact(path:&Path,artifact:&Artifact,key:&str)->Result<fs::File,String>{
    let handle=hold_checked_artifact(path,artifact)?;
    verify_signature(path,key,&artifact.signature)?;
    Ok(handle)
}
fn archive_manifest(archive:&Path,kind:&str,version:Option<&str>)->Result<(Manifest,String),String>{
    let mut zip=zip::ZipArchive::new(fs::File::open(archive).map_err(|_|"PORTABLE_ARCHIVE_UNAVAILABLE")?).map_err(|_|"PORTABLE_ZIP_INVALID")?;
    let mut member=zip.by_name(&format!("{kind}/manifest.json")).map_err(|_|"PORTABLE_MANIFEST_REQUIRED")?;
    if member.size()>MAX_MANIFEST_BYTES{return Err("PORTABLE_MANIFEST_TOO_LARGE".into());}
    let mut bytes=Vec::new();member.by_ref().take(MAX_MANIFEST_BYTES+1).read_to_end(&mut bytes).map_err(|_|"PORTABLE_ZIP_INVALID")?;
    if bytes.len()as u64>MAX_MANIFEST_BYTES{return Err("PORTABLE_MANIFEST_TOO_LARGE".into());}
    let manifest:Manifest=serde_json::from_slice(&bytes).map_err(|_|"PORTABLE_MANIFEST_INVALID")?;
    validate_manifest(&manifest,kind,version)?;Ok((manifest,digest(&bytes)))
}
pub fn validate_staged_archive(archive:&Path,stage:&Path,kind:&str,version:Option<&str>)->Result<Manifest,String>{
    let (manifest,signed_id)=archive_manifest(archive,kind,version)?;
    let (_,id)=read_manifest(&stage.join(kind).join("manifest.json"))?;
    if id!=signed_id{return Err("PORTABLE_STAGE_SIGNATURE_MISMATCH".into());}
    validate_tree(stage,&manifest,kind,version)?;Ok(manifest)
}
#[cfg(windows)]
fn pin_tree(path:&Path,pins:&mut Vec<fs::File>)->Result<(),String>{
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS,FILE_FLAG_OPEN_REPARSE_POINT};
    no_link_chain(path)?;
    // Deny writes and deletion/replacement. Directory handles pin each name in
    // the path; OPEN_REPARSE_POINT never follows a raced link on open.
    let file=fs::OpenOptions::new().read(true).share_mode(1).custom_flags(FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT).open(path).map_err(|_|"PORTABLE_EXECUTION_FILES_BUSY")?;
    use std::os::windows::fs::MetadataExt;
    let metadata=file.metadata().map_err(|_|"PORTABLE_FILE_INVALID")?;
    if metadata.file_attributes()&0x400!=0{return Err("PORTABLE_REPARSE_REFUSED".into());}
    let directory=metadata.is_dir();if !directory&&!metadata.is_file(){return Err("PORTABLE_FILE_INVALID".into());}
    pins.push(file);no_link_chain(path)?;
    if directory{for entry in fs::read_dir(path).map_err(|_|"PORTABLE_DIRECTORY_READ_FAILED")?{pin_tree(&entry.map_err(|_|"PORTABLE_DIRECTORY_READ_FAILED")?.path(),pins)?;}}
    if pins.len()>MAX_FILES*2+2{return Err("PORTABLE_FILE_LIMIT".into());}Ok(())
}
#[cfg(windows)]
pub fn pin_update_layout(root:&Path,app_archive:&Path,runtime_archive:Option<&Path>,version:&str,runtime_id:&str)->Result<Vec<fs::File>,String>{
    // Caller retains verified archive handles. Trust comes from their signed
    // bytes, not from the mutable stage/root manifests. Acquire protection only
    // after rename, before checking/launching; any intervening mutation rejects
    // and switch_directories restores the old pair before execution.
    let (app,app_id)=archive_manifest(app_archive,"app",Some(version))?;
    let (runtime,id)=match runtime_archive{Some(path)=>archive_manifest(path,"runtime",None)?,None=>read_manifest(&root.join("runtime/manifest.json"))?};
    if id!=runtime_id||app.runtime_id.as_deref()!=Some(runtime_id){return Err("PORTABLE_RUNTIME_MISMATCH".into());}
    let mut pins=vec![];
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS,FILE_FLAG_OPEN_REPARSE_POINT};
    no_link_chain(root)?;
    let root_pin=fs::OpenOptions::new().read(true).share_mode(1).custom_flags(FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT).open(root).map_err(|_|"PORTABLE_EXECUTION_FILES_BUSY")?;
    pins.push(root_pin);no_link_chain(root)?;
    pin_tree(&root.join("app"),&mut pins)?;pin_tree(&root.join("runtime"),&mut pins)?;
    if hash_file(&root.join("app/manifest.json"))?!=app_id||hash_file(&root.join("runtime/manifest.json"))?!=runtime_id{return Err("PORTABLE_STAGE_SIGNATURE_MISMATCH".into());}
    validate_tree(root,&app,"app",Some(version))?;validate_tree(root,&runtime,"runtime",None)?;
    verify_layout(root,version)?;Ok(pins)
}

// Only call after signature verification. The worker verifies again before switch.
pub fn extract_verified_zip(archive: &Path, destination: &Path, kind: &str, version: Option<&str>) -> Result<Manifest,String> {
    use std::io::Write;
    if destination.exists()||!matches!(kind,"app"|"runtime"){return Err("PORTABLE_STAGE_INVALID".into());}
    let parent=destination.parent().ok_or("PORTABLE_STAGE_INVALID")?;no_link_chain(parent)?;
    let mut zip=zip::ZipArchive::new(fs::File::open(archive).map_err(|_|"PORTABLE_ARCHIVE_UNAVAILABLE")?).map_err(|_|"PORTABLE_ZIP_INVALID")?;
    if zip.len()>MAX_FILES*2+1{return Err("PORTABLE_FILE_LIMIT".into());}
    let mut names=BTreeSet::new();let mut files=BTreeSet::new();let mut total=0u64;let mut manifest=None;
    // Validate *all* paths, attributes and expansion bounds before creating a stage.
    for i in 0..zip.len(){
        let mut entry=zip.by_index(i).map_err(|_|"PORTABLE_ZIP_INVALID")?;
        let name=entry.name().trim_end_matches('/').to_owned();safe_member(&name)?;
        if (name!=kind&&!name.starts_with(&format!("{kind}/"))) || !names.insert(name.to_lowercase())
            || entry.encrypted()||entry.is_symlink()||entry.unix_mode().is_some_and(|m|!matches!((m>>12)&15,0|4|8)) {return Err("PORTABLE_ZIP_BOUNDARY_INVALID".into());}
        if entry.is_dir(){continue;}
        if name==kind{return Err("PORTABLE_ZIP_BOUNDARY_INVALID".into());}
        files.insert(name.to_lowercase());
        total=total.checked_add(entry.size()).filter(|n|*n<=MAX_EXPANDED_BYTES).ok_or("PORTABLE_FILE_LIMIT")?;
        if name==format!("{kind}/manifest.json") {
            if entry.size()>MAX_MANIFEST_BYTES{return Err("PORTABLE_MANIFEST_TOO_LARGE".into());}
            let mut bytes=Vec::new();entry.by_ref().take(MAX_MANIFEST_BYTES+1).read_to_end(&mut bytes).map_err(|_|"PORTABLE_ZIP_INVALID")?;
            if bytes.len() as u64>MAX_MANIFEST_BYTES{return Err("PORTABLE_MANIFEST_TOO_LARGE".into());}
            manifest=Some(serde_json::from_slice::<Manifest>(&bytes).map_err(|_|"PORTABLE_MANIFEST_INVALID")?);
        }
    }
    let manifest=manifest.ok_or("PORTABLE_MANIFEST_REQUIRED")?;validate_manifest(&manifest,kind,version)?;
    let mut expected: BTreeSet<_>=manifest.files.iter().map(|f|f.path.to_lowercase()).collect();expected.insert(format!("{kind}/manifest.json"));
    if files!=expected{return Err("PORTABLE_FILE_SET_MISMATCH".into());}
    check_space(parent,total)?;
    let stage=tempfile::Builder::new().prefix("extract-").tempdir_in(parent).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;
    let mut written=0u64;let mut buffer=[0u8;65536];
    for i in 0..zip.len(){
        let mut entry=zip.by_index(i).map_err(|_|"PORTABLE_ZIP_INVALID")?;let path=stage.path().join(entry.name());
        if entry.is_dir(){fs::create_dir_all(&path).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;continue;}
        fs::create_dir_all(path.parent().ok_or("PORTABLE_PATH_INVALID")?).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;
        let mut output=fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;let mut length=0u64;
        loop{let n=entry.read(&mut buffer).map_err(|_|"PORTABLE_ZIP_INVALID")?;if n==0{break;}
            length=length.checked_add(n as u64).filter(|n|*n<=entry.size()).ok_or("PORTABLE_FILE_LIMIT")?;
            written=written.checked_add(n as u64).filter(|n|*n<=MAX_EXPANDED_BYTES).ok_or("PORTABLE_FILE_LIMIT")?;
            output.write_all(&buffer[..n]).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;
        }
        if length!=entry.size(){return Err("PORTABLE_FILE_SIZE_MISMATCH".into());}output.sync_all().map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;
    }
    validate_tree(stage.path(),&manifest,kind,version)?;drop(zip);
    fs::rename(stage.path(),destination).map_err(|_|"PORTABLE_STAGE_UNAVAILABLE")?;
    Ok(manifest)
}

#[derive(Deserialize, Serialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ApplyRequest {pub parent_pid:u32,pub current_version:String,pub release:ReleaseMetadata,pub runtime_changed:bool}
fn safe_rename(from:&Path,to:&Path)->Result<(),String>{
    no_link_chain(from)?;no_link_chain(to.parent().ok_or("PORTABLE_PATH_INVALID")?)?;
    if to.exists(){return Err("PORTABLE_TARGET_EXISTS".into());}
    fs::rename(from,to).map_err(|_|"PORTABLE_RENAME_FAILED".into())
}
pub fn switch_directories(root:&Path,job:&Path,changed:bool,mut before:impl FnMut(&str)->Result<(),String>,verify:impl FnOnce()->Result<(),String>)->Result<(),String>{
    let mut old_app=false;let mut old_runtime=false;let mut new_app=false;let mut new_runtime=false;
    let attempt=(||{
        before("backup-app")?;safe_rename(&root.join("app"),&job.join("previous-app"))?;old_app=true;
        if changed{before("backup-runtime")?;safe_rename(&root.join("runtime"),&job.join("previous-runtime"))?;old_runtime=true;}
        before("install-app")?;safe_rename(&job.join("application-stage/app"),&root.join("app"))?;new_app=true;
        if changed{before("install-runtime")?;safe_rename(&job.join("runtime-stage/runtime"),&root.join("runtime"))?;new_runtime=true;}
        before("verify")?;verify()
    })();
    if let Err(error)=attempt{
        if error=="PORTABLE_BOOT_NOT_CONFIRMED"{return Err("PORTABLE_RECOVERY_REQUIRED".into());}
        if error.starts_with("PORTABLE_RECOVERY_REQUIRED:"){return Err(error);}
        // Reverse only moves made by this transaction; never remove user files.
        let restore=(||{
            if new_runtime{safe_rename(&root.join("runtime"),&job.join("runtime-stage/runtime"))?;}
            if new_app{safe_rename(&root.join("app"),&job.join("application-stage/app"))?;}
            if old_runtime{safe_rename(&job.join("previous-runtime"),&root.join("runtime"))?;}
            if old_app{safe_rename(&job.join("previous-app"),&root.join("app"))?;}
            Ok::<_,String>(())
        })();
        return if restore.is_ok(){Err(error)}else{Err("PORTABLE_RECOVERY_REQUIRED".into())};
    }
    Ok(())
}
fn job_name(name:&str)->bool{name.starts_with("job-")&&name.len()>4&&name.len()<=80&&name.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')}
#[derive(Deserialize,Serialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
struct BootRequest {job:String,version:String}
pub(crate) fn read_boot_ready(path:&Path,pid:u32,version:&str)->Result<bool,String>{
    let bytes=match fs::read(path){Ok(bytes)=>bytes,Err(error)if error.kind()==std::io::ErrorKind::NotFound=>return Ok(false),Err(error)=>return Err(boot_io_error("PORTABLE_BOOT_READ_FAILED","boot-ready.json",&error))};
    let ready:serde_json::Value=serde_json::from_slice(&bytes).map_err(|_|"PORTABLE_BOOT_INVALID")?;
    Ok(ready["pid"]==pid&&ready["version"]==version)
}
fn boot_io_error(code:&str,phase:&str,error:&std::io::Error)->String{format!("{code}:{phase}:os={:?}: {error}",error.raw_os_error())}
fn remove_boot_record(path:&Path,phase:&str)->Result<(),String>{
    match fs::remove_file(path){Ok(())=>Ok(()),Err(error)if error.kind()==std::io::ErrorKind::NotFound=>Ok(()),Err(error)=>Err(boot_io_error("PORTABLE_BOOT_CLEANUP_FAILED",phase,&error))}
}
pub(crate) fn complete_launch_boot(root:&Path,boot_path:&Path,pending:bool)->Result<(),String>{
    // A denied pending removal must not erase its matching boot request.
    if pending{remove_boot_record(&root.join(".updates/pending.json"),"pending.json")?;}
    remove_boot_record(boot_path,"boot-request.json")
}
#[derive(Clone,Deserialize,Serialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct RecoveryRecord {pub protocol_version:u32,pub job:String,pub current_version:String,pub target_version:String,pub runtime_changed:bool,pub committed:bool}
fn recovery_job(root:&Path,record:&RecoveryRecord)->Result<PathBuf,String>{
    if record.protocol_version!=STARTUP_PROTOCOL||!job_name(&record.job){return Err("PORTABLE_RECOVERY_RECORD_INVALID".into());}
    let current=semver::Version::parse(&record.current_version).map_err(|_|"PORTABLE_RECOVERY_RECORD_INVALID")?;
    let target=semver::Version::parse(&record.target_version).map_err(|_|"PORTABLE_RECOVERY_RECORD_INVALID")?;
    if target<=current||!current.pre.is_empty()||!current.build.is_empty()||!target.pre.is_empty()||!target.build.is_empty(){return Err("PORTABLE_RECOVERY_RECORD_INVALID".into());}
    let updates=root.join(".updates");no_link_chain(&updates)?;
    let job=updates.join(&record.job);if job.try_exists().map_err(|_|"PORTABLE_PATH_UNAVAILABLE")?{no_link_chain(&job)?;}Ok(job)
}
fn read_recovery(root:&Path,name:&str)->Result<Option<RecoveryRecord>,String>{
    let path=root.join(".updates").join(name);if !path.exists(){return Ok(None);}no_link_chain(&path)?;
    if no_link(&path)?.len()>4096{return Err("PORTABLE_RECOVERY_RECORD_INVALID".into());}
    let record:RecoveryRecord=serde_json::from_slice(&fs::read(path).map_err(|_|"PORTABLE_RECOVERY_RECORD_INVALID")?).map_err(|_|"PORTABLE_RECOVERY_RECORD_INVALID")?;
    recovery_job(root,&record)?;Ok(Some(record))
}
fn persist_recovery(root:&Path,name:&str,record:&RecoveryRecord)->Result<(),String>{
    use std::io::Write;
    recovery_job(root,record)?;let updates=root.join(".updates");let path=updates.join(name);
    if path.exists(){no_link_chain(&path)?;}
    let mut file=tempfile::NamedTempFile::new_in(&updates).map_err(|_|"PORTABLE_RECOVERY_RECORD_WRITE_FAILED")?;
    file.write_all(&serde_json::to_vec(record).map_err(|_|"PORTABLE_RECOVERY_RECORD_INVALID")?).and_then(|_|file.as_file().sync_all()).map_err(|_|"PORTABLE_RECOVERY_RECORD_WRITE_FAILED")?;
    file.persist(path).map_err(|_|"PORTABLE_RECOVERY_RECORD_WRITE_FAILED")?;Ok(())
}
pub fn recover_previous(root:&Path,record:&RecoveryRecord)->Result<(),String>{
    let job=recovery_job(root,record)?;
    if verify_layout(root,&record.current_version).is_ok(){return Ok(());}
    let backup_app=job.join("previous-app");let old_app=if backup_app.exists(){backup_app.clone()}else{root.join("app")};
    let (app,_)=read_manifest(&old_app.join("manifest.json"))?;validate_component(&old_app,&app,"app",Some(&record.current_version))?;
    let old_runtime=job.join("previous-runtime");let runtime_source=if old_runtime.exists(){old_runtime.clone()}else{root.join("runtime")};
    let (runtime,id)=read_manifest(&runtime_source.join("manifest.json"))?;
    if app.runtime_id.as_deref()!=Some(&id){return Err("PORTABLE_RECOVERY_PAIR_INVALID".into());}
    validate_component(&runtime_source,&runtime,"runtime",None)?;
    // If interrupted again, each prior asset stays at one of these fixed
    // positions. Re-entry validates the pair first and converges idempotently.
    if backup_app.exists()&&root.join("app").exists(){safe_rename(&root.join("app"),&job.join("recovery-current-app"))?;}
    if old_runtime.exists()&&root.join("runtime").exists(){safe_rename(&root.join("runtime"),&job.join("recovery-current-runtime"))?;}
    if backup_app.exists(){safe_rename(&backup_app,&root.join("app"))?;}
    if old_runtime.exists(){safe_rename(&old_runtime,&root.join("runtime"))?;}
    verify_layout(root,&record.current_version)?;Ok(())
}
struct RetirementComponent{directory:PathBuf,payload:Vec<PathBuf>,directories:Vec<PathBuf>,manifest:bool}
fn retirement_component(directory:&Path,kind:&str,version:Option<&str>)->Result<RetirementComponent,String>{
    no_link_chain(directory)?;
    let manifest_path=directory.join("manifest.json");
    if !manifest_path.try_exists().map_err(|_|"PORTABLE_RETENTION_INVALID")?{
        // Manifest is removed only after payload and every child directory.
        if fs::read_dir(directory).map_err(|_|"PORTABLE_RETENTION_INVALID")?.next().is_some(){return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into());}
        return Ok(RetirementComponent{directory:directory.into(),payload:vec![],directories:vec![],manifest:false});
    }
    let (manifest,_)=read_manifest(&manifest_path)?;validate_manifest(&manifest,kind,version)?;
    let prefix=format!("{kind}/");let mut allowed_dirs=BTreeSet::new();
    for file in &manifest.files{
        let relative=Path::new(file.path.strip_prefix(&prefix).ok_or("PORTABLE_RETENTION_INVALID")?);
        for ancestor in relative.ancestors().skip(1){allowed_dirs.insert(ancestor.to_string_lossy().replace('\\',"/").to_lowercase());}
    }
    fn inventory(base:&Path,path:&Path,allowed:&BTreeSet<String>,directories:&mut Vec<PathBuf>,files:&mut Vec<PathBuf>)->Result<(),String>{
        for entry in fs::read_dir(path).map_err(|_|"PORTABLE_RETENTION_INVALID")?{
            let entry=entry.map_err(|_|"PORTABLE_RETENTION_INVALID")?.path();let meta=no_link(&entry)?;
            if meta.is_dir(){
                let relative=entry.strip_prefix(base).map_err(|_|"PORTABLE_RETENTION_INVALID")?.to_string_lossy().replace('\\',"/").to_lowercase();
                if !allowed.contains(&relative){return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into());}
                inventory(base,&entry,allowed,directories,files)?;directories.push(entry);
            }else if meta.is_file(){if entry!=base.join("manifest.json"){files.push(entry);}}
            else{return Err("PORTABLE_RETENTION_INVALID".into());}
        }Ok(())
    }
    let mut directories=vec![];let mut payload=vec![];inventory(directory,directory,&allowed_dirs,&mut directories,&mut payload)?;
    // A previous cleanup may have deleted a subset. Validate every remaining
    // byte against the retained manifest, never infer ownership from a prefix.
    for path in &payload{
        let relative=path.strip_prefix(directory).map_err(|_|"PORTABLE_RETENTION_INVALID")?.to_string_lossy().replace('\\',"/");
        let file=manifest.files.iter().find(|f|f.path.strip_prefix(&prefix).is_some_and(|r|r.eq_ignore_ascii_case(&relative))).ok_or("PORTABLE_RETENTION_UNKNOWN_ASSET")?;
        if no_link(path)?.len()!=file.size_bytes||hash_file(path)?!=file.sha256{return Err("PORTABLE_FILE_HASH_MISMATCH".into());}
    }
    Ok(RetirementComponent{directory:directory.into(),payload,directories,manifest:true})
}
pub fn prune_previous_job(root:&Path,record:&RecoveryRecord)->Result<(),String>{
    if !record.committed{return Err("PORTABLE_RETENTION_UNCOMMITTED".into());}
    let job=recovery_job(root,record)?;
    if !job.try_exists().map_err(|_|"PORTABLE_RETENTION_INVALID")?{return Ok(());}
    // result.json is the last file removed. Empty/missing job is already done.
    if fs::read_dir(&job).map_err(|_|"PORTABLE_RETENTION_INVALID")?.next().is_none(){return fs::remove_dir(&job).map_err(|_|"PORTABLE_RETENTION_BUSY".into());}
    let result_path=job.join("result.json");no_link_chain(&result_path)?;
    if no_link(&result_path)?.len()>4096{return Err("PORTABLE_RETENTION_INVALID".into());}
    let result:serde_json::Value=serde_json::from_slice(&fs::read(result_path).map_err(|_|"PORTABLE_RETENTION_INVALID")?).map_err(|_|"PORTABLE_RETENTION_INVALID")?;
    if result["success"]!=true||result["version"]!=record.target_version{return Err("PORTABLE_RETENTION_INVALID".into());}
    // Fully inventory before removal; unknown assets are preserved, not guessed.
    let mut components=vec![];let mut wrappers=vec![];let mut files=vec![];
    for entry in fs::read_dir(&job).map_err(|_|"PORTABLE_RETENTION_INVALID")?{
        let path=entry.map_err(|_|"PORTABLE_RETENTION_INVALID")?.path();let meta=no_link(&path)?;
        let name=path.file_name().and_then(|n|n.to_str()).ok_or("PORTABLE_RETENTION_INVALID")?;
        if meta.is_file(){
            if !matches!(name,"application.zip"|"runtime.zip"|"worker.exe"|"request.json"|"ready.json"|"boot-ready.json"|"result.json"){return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into());}
            if name!="result.json"{files.push(path);}
        }else if meta.is_dir(){
            let (directory,kind,version)=match name {
                "previous-app"=>(path.clone(),"app",Some(record.current_version.as_str())),
                "previous-runtime"=>(path.clone(),"runtime",None),
                "application-stage"=>(path.join("app"),"app",Some(record.target_version.as_str())),
                "runtime-stage"=>(path.join("runtime"),"runtime",None),
                _=>return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into()),
            };
            if matches!(name,"application-stage"|"runtime-stage"){
                for sibling in fs::read_dir(&path).map_err(|_|"PORTABLE_RETENTION_INVALID")?{
                    let sibling=sibling.map_err(|_|"PORTABLE_RETENTION_INVALID")?.path();
                    if sibling!=directory{return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into());}
                }
                wrappers.push(path.clone());
            }
            if !directory.try_exists().map_err(|_|"PORTABLE_RETENTION_INVALID")?{continue;}
            components.push(retirement_component(&directory,kind,version)?);
        }else{return Err("PORTABLE_RETENTION_INVALID".into());}
    }
    // Exact derived target under this package .updates; no brand/data/DB path.
    let target=job.canonicalize().map_err(|_|"PORTABLE_RETENTION_INVALID")?;
    let boundary=root.join(".updates").canonicalize().map_err(|_|"PORTABLE_RETENTION_INVALID")?;
    if target.parent()!=Some(boundary.as_path()){return Err("PORTABLE_RETENTION_INVALID".into());}
    no_link_chain(&target)?;
    // No recursive delete: unknown additions remain and non-empty directories
    // refuse removal. Keep each manifest until its payload and children vanish.
    for component in components{
        for file in component.payload{no_link_chain(&file)?;fs::remove_file(file).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
        for directory in component.directories{no_link_chain(&directory)?;fs::remove_dir(directory).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
        if component.manifest{fs::remove_file(component.directory.join("manifest.json")).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
        fs::remove_dir(component.directory).map_err(|_|"PORTABLE_RETENTION_BUSY")?;
    }
    for directory in wrappers{no_link_chain(&directory)?;fs::remove_dir(directory).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
    for file in files{no_link_chain(&file)?;fs::remove_file(file).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
    // Never remove the completion marker if an unknown asset appeared meanwhile.
    let remaining:Vec<_>=fs::read_dir(&target).map_err(|_|"PORTABLE_RETENTION_BUSY")?.collect::<Result<Vec<_>,_>>().map_err(|_|"PORTABLE_RETENTION_BUSY")?;
    if remaining.len()!=1||remaining[0].path()!=target.join("result.json"){return Err("PORTABLE_RETENTION_UNKNOWN_ASSET".into());}
    fs::remove_file(target.join("result.json")).map_err(|_|"PORTABLE_RETENTION_BUSY")?;
    fs::remove_dir(target).map_err(|_|"PORTABLE_RETENTION_BUSY".into())
}
pub fn report_boot(root:&Path,version:&str)->Result<(),String>{
    let path=root.join(".updates/boot-request.json");if !path.exists(){return Ok(());}no_link_chain(&path)?;
    if no_link(&path)?.len()>4096{return Err("PORTABLE_BOOT_INVALID".into());}
    let boot:BootRequest=serde_json::from_slice(&fs::read(path).map_err(|_|"PORTABLE_BOOT_INVALID")?).map_err(|_|"PORTABLE_BOOT_INVALID")?;
    if boot.version!=version{return Ok(());}if !job_name(&boot.job){return Err("PORTABLE_BOOT_INVALID".into());}
    let job=root.join(".updates").join(&boot.job);no_link_chain(&job)?;
    let ready=job.join("boot-ready.json");if ready.exists(){no_link_chain(&ready)?;}
    let bytes=serde_json::to_vec(&serde_json::json!({"pid":std::process::id(),"version":version})).map_err(|_|"PORTABLE_BOOT_INVALID")?;
    // Publish complete JSON by one replacement; a denied replacement leaves
    // prior bytes intact and is reported, never retried or edited in place.
    use std::io::Write;
    let mut file=tempfile::NamedTempFile::new_in(&job).map_err(|error|boot_io_error("PORTABLE_BOOT_PUBLISH_FAILED","create-ready",&error))?;
    file.write_all(&bytes).and_then(|_|file.as_file().sync_all()).map_err(|error|boot_io_error("PORTABLE_BOOT_PUBLISH_FAILED","write-ready",&error))?;
    file.persist(&ready).map_err(|error|boot_io_error("PORTABLE_BOOT_PUBLISH_FAILED","publish-ready",&error.error))?;Ok(())
}

#[cfg(windows)]
pub(crate) struct ParentHandle(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl Drop for ParentHandle{fn drop(&mut self){unsafe{windows_sys::Win32::Foundation::CloseHandle(self.0);}}}
#[cfg(windows)]
impl ParentHandle{
    pub(crate) fn open(pid:u32,expected:&Path)->Result<Self,String>{
        use windows_sys::Win32::{Storage::FileSystem::SYNCHRONIZE,System::Threading::{OpenProcess,PROCESS_QUERY_LIMITED_INFORMATION,QueryFullProcessImageNameW}};
        use std::os::windows::ffi::OsStringExt;
        let handle=Self(unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,0,pid)});
        if handle.0.is_null(){return Err("PORTABLE_PARENT_UNAVAILABLE".into());}
        let mut name=vec![0u16;32768];let mut size=name.len()as u32;
        if unsafe{QueryFullProcessImageNameW(handle.0,0,name.as_mut_ptr(),&mut size)}==0{return Err("PORTABLE_PARENT_UNAVAILABLE".into());}
        let actual=PathBuf::from(std::ffi::OsString::from_wide(&name[..size as usize]));
        if actual.canonicalize().map_err(|_|"PORTABLE_PARENT_UNAVAILABLE")?!=expected.canonicalize().map_err(|_|"PORTABLE_PARENT_UNAVAILABLE")?{return Err("PORTABLE_PARENT_INVALID".into());}
        Ok(handle)
    }
    pub(crate) fn wait(&self)->Result<(),String>{
        if unsafe{windows_sys::Win32::System::Threading::WaitForSingleObject(self.0,60000)}!=windows_sys::Win32::Foundation::WAIT_OBJECT_0{return Err("PORTABLE_PARENT_STILL_RUNNING".into());}Ok(())
    }
}
#[cfg(windows)]
fn writable_lease(path:&Path)->Result<fs::File,String>{
    use std::os::windows::fs::OpenOptionsExt;
    if path.exists(){no_link_chain(path)?;}
    fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).share_mode(0).open(path).map_err(|_|"PORTABLE_UPDATE_BUSY".into())
}
pub fn updates_directory(root:&Path)->Result<PathBuf,String>{
    no_link_chain(root)?;let path=root.join(".updates");if !path.exists(){fs::create_dir(&path).map_err(|_|"PORTABLE_UPDATE_UNAVAILABLE")?;}no_link_chain(&path)?;Ok(path)
}
#[cfg(windows)] pub fn application_lease(root:&Path)->Result<fs::File,String>{
    use std::os::windows::fs::OpenOptionsExt;
    let path=updates_directory(root)?.join("app.lock");if path.exists(){no_link_chain(&path)?;}
    fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).share_mode(0).open(path).map_err(|e|if matches!(e.raw_os_error(),Some(32|33)){"PORTABLE_APPLICATION_RUNNING".into()}else{"PORTABLE_APPLICATION_LOCK_FAILED".into()})
}
#[cfg(windows)] pub fn worker_lease(root:&Path)->Result<fs::File,String>{writable_lease(&updates_directory(root)?.join("worker.lock"))}
#[derive(Deserialize)] #[serde(rename_all="camelCase",deny_unknown_fields)]
struct LaunchProtocol{protocol_version:u32,product_id:String,environment:String,edition:String,architecture:String,launcher_sha256:String}
#[cfg(windows)] pub fn launch_portable()->Result<(),String>{
    if option_env!("YHC_SOFTWARE_RELEASE")!=Some("local-cn"){return Err("PORTABLE_LAUNCH_CHANNEL_REFUSED".into());}
    let exe=std::env::current_exe().map_err(|_|"PORTABLE_ROOT_INVALID")?;
    if exe.file_name().is_none_or(|n|n!="portable-launcher.exe"){return Err("PORTABLE_LAUNCH_PATH_INVALID".into());}
    let root=exe.parent().ok_or("PORTABLE_ROOT_INVALID")?;no_link_chain(&exe)?;
    let path=root.join("launch-protocol.json");no_link_chain(&path)?;
    if no_link(&path)?.len()>4096{return Err("PORTABLE_LAUNCH_PROTOCOL_INVALID".into());}
    let protocol:LaunchProtocol=serde_json::from_slice(&fs::read(path).map_err(|_|"PORTABLE_LAUNCH_PROTOCOL_INVALID")?).map_err(|_|"PORTABLE_LAUNCH_PROTOCOL_INVALID")?;
    if protocol.protocol_version!=STARTUP_PROTOCOL||protocol.product_id!=PRODUCT_ID||protocol.environment!="local"||protocol.edition!="cn"||protocol.architecture!="x86_64"||hash_file(&exe)?!=protocol.launcher_sha256{return Err("PORTABLE_LAUNCH_PROTOCOL_INVALID".into());}
    let _worker=worker_lease(root)?;
    let app=match application_lease(root){Ok(file)=>file,Err(error)if error=="PORTABLE_APPLICATION_RUNNING"=>return Ok(()),Err(error)=>return Err(error)};
    let pending=read_recovery(root,"pending.json")?;
    if let Some(record)=&pending{if !record.committed{recover_previous(root,record)?;}}
    let (manifest,_)=read_manifest(&root.join("app/manifest.json"))?;verify_layout(root,&manifest.version)?;
    let updates=updates_directory(root)?;
    let job=tempfile::Builder::new().prefix("job-launch-").tempdir_in(&updates).map_err(|_|"PORTABLE_LAUNCH_FAILED")?;
    let boot=BootRequest{job:job.path().file_name().and_then(|n|n.to_str()).ok_or("PORTABLE_JOB_INVALID")?.into(),version:manifest.version};
    let boot_path=updates.join("boot-request.json");if boot_path.exists(){no_link_chain(&boot_path)?;}
    fs::write(&boot_path,serde_json::to_vec(&boot).map_err(|_|"PORTABLE_BOOT_INVALID")?).map_err(|_|"PORTABLE_BOOT_INVALID")?;
    drop(app);launcher_boot_after_request(root,job,&boot_path,&boot.version,pending.is_some(),||spawn_main(root),|child|child.try_wait())
}
#[cfg(windows)]
pub(crate) fn launcher_boot_after_request(root:&Path,job:tempfile::TempDir,boot_path:&Path,version:&str,pending:bool,spawn:impl FnOnce()->std::io::Result<std::process::Child>,mut check:impl FnMut(&mut std::process::Child)->std::io::Result<Option<std::process::ExitStatus>>)->Result<(),String>{
    let result=(||{
        let mut child=spawn().map_err(|error|boot_io_error("PORTABLE_LAUNCH_FAILED","launcher-spawn",&error))?;let until=std::time::Instant::now()+std::time::Duration::from_secs(30);
        loop{
            if read_boot_ready(&job.path().join("boot-ready.json"),child.id(),version)?{
                complete_launch_boot(root,boot_path,pending)?;return Ok(());
            }
            if let Some(status)=check(&mut child).map_err(|error|boot_io_error("PORTABLE_LAUNCH_FAILED","launcher-child-status",&error))?{
                return Err(format!("PORTABLE_LAUNCH_FAILED:launcher-child-exit:{status}"));
            }
            if std::time::Instant::now()>=until{return Err("PORTABLE_BOOT_NOT_CONFIRMED".into());}
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    })();
    if let Err(error)=&result{
        // boot-request is already visible: every failure must leave the job
        // available to a possibly live producer, with the existing result shape.
        let kept=job.keep();
        let bytes=serde_json::to_vec(&serde_json::json!({"version":version,"success":false,"error":error})).map_err(|_|"PORTABLE_RESULT_INVALID")?;
        if let Err(write_error)=fs::write(kept.join("result.json"),bytes){return Err(format!("{error};{}",boot_io_error("PORTABLE_LAUNCH_DIAGNOSTIC_FAILED","launcher-result",&write_error)));}
    }
    result
}

#[cfg(all(test,windows))]
mod worker_version_tests {
    use super::*;

    // Entirely task-local files; no real program, project or runtime is touched.
    fn installed_pair(root:&Path) -> String {
        let runtime_files=["webview2/msedgewebview2.exe","load-runtime/python.exe","load-runtime/manifest.json","load-engine/yhc_load/__init__.py"]
            .into_iter().map(|relative| {
                let path=root.join("runtime").join(relative);
                fs::create_dir_all(path.parent().unwrap()).unwrap();fs::write(&path,b"test-runtime").unwrap();
                ManifestFile{path:format!("runtime/{relative}"),size_bytes:12,sha256:hash_file(&path).unwrap()}
            }).collect();
        let runtime=Manifest{format_version:1,startup_protocol:1,product_id:PRODUCT_ID.into(),environment:"local".into(),edition:"cn".into(),architecture:"x86_64".into(),kind:"runtime".into(),version:"1.0.0".into(),runtime_id:None,files:runtime_files};
        let bytes=serde_json::to_vec(&runtime).unwrap();let id=digest(&bytes);
        fs::write(root.join("runtime/manifest.json"),bytes).unwrap();
        let app_files=["yhcpower-desktop-rebuild.exe","portable-update-worker.exe"].into_iter().map(|name| {
            let path=root.join("app").join(name);fs::create_dir_all(path.parent().unwrap()).unwrap();fs::write(&path,b"test-app").unwrap();
            ManifestFile{path:format!("app/{name}"),size_bytes:8,sha256:hash_file(&path).unwrap()}
        }).collect();
        let app=Manifest{kind:"app".into(),version:"0.1.17".into(),runtime_id:Some(id.clone()),files:app_files,..runtime};
        fs::write(root.join("app/manifest.json"),serde_json::to_vec(&app).unwrap()).unwrap();id
    }
    fn request(root:&Path,current:&str,target:&str)->PathBuf {
        let id=installed_pair(root);let job=root.join(".updates/job-test-version");fs::create_dir_all(&job).unwrap();
        let release=ReleaseMetadata{format_version:1,startup_protocol:1,product_id:PRODUCT_ID.into(),environment:"local".into(),edition:"cn".into(),architecture:"x86_64".into(),version:target.into(),notes:String::new(),
            application:Artifact{signature:"test-not-used-before-parent-validation".into(),size_bytes:1,sha256:"a".repeat(64),url:format!("{UPDATE_ORIGIN}/assets/{target}/application.zip")},
            runtime:RuntimeArtifact{id:id.clone(),signature:"test-not-used-before-parent-validation".into(),size_bytes:1,sha256:"b".repeat(64),url:format!("{UPDATE_ORIGIN}/runtime/{id}/runtime.zip")}};
        let value=ApplyRequest{parent_pid:std::process::id(),current_version:current.into(),release,runtime_changed:false};
        let path=job.join("request.json");fs::write(&path,serde_json::to_vec(&value).unwrap()).unwrap();path
    }
    #[test]
    fn pre_ready_worker_build_version_does_not_replace_verified_installed_version() {
        assert_eq!(option_env!("YHC_SOFTWARE_RELEASE"),Some("local-cn"),"test must compile the real LOCAL worker");
        assert_eq!(option_env!("YHC_SOFTWARE_RELEASE_VERSION"),Some("0.1.16"),"regression must reproduce older worker/newer installed app");
        let root=tempfile::tempdir().unwrap();let path=request(root.path(),"0.1.17","0.1.19");
        // The test process is not the fixture's desktop exe: reaching this error
        // proves installed017 was accepted despite worker016, without executing it.
        assert_eq!(run_worker(&path).unwrap_err(),"PORTABLE_PARENT_INVALID");
        assert!(!path.parent().unwrap().join("ready.json").exists());
    }
    #[test]
    fn pre_ready_worker_rejects_request_that_lies_about_installed_version() {
        let root=tempfile::tempdir().unwrap();let path=request(root.path(),"0.1.16","0.1.19");
        assert_eq!(run_worker(&path).unwrap_err(),"PORTABLE_VERSION_INVALID");
        assert!(!path.parent().unwrap().join("ready.json").exists());
    }
    #[test]
    fn pre_ready_worker_rejects_invalid_installed_manifest_scope() {
        let root=tempfile::tempdir().unwrap();let path=request(root.path(),"0.1.17","0.1.19");
        let manifest=root.path().join("app/manifest.json");
        let mut value:serde_json::Value=serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();value["environment"]=serde_json::json!("staging");fs::write(&manifest,serde_json::to_vec(&value).unwrap()).unwrap();
        assert_eq!(run_worker(&path).unwrap_err(),"PORTABLE_SCOPE_INVALID");
        assert!(!path.parent().unwrap().join("ready.json").exists());
    }
    #[test]
    fn pre_ready_worker_deferred_full_layout_validation_still_rejects_tampered_files() {
        for relative in ["app/yhcpower-desktop-rebuild.exe","runtime/webview2/msedgewebview2.exe"] {
            let root=tempfile::tempdir().unwrap();installed_pair(root.path());
            verify_layout(root.path(),"0.1.17").unwrap();
            fs::write(root.path().join(relative),b"tampered").unwrap();
            assert_eq!(verify_layout(root.path(),"0.1.17").unwrap_err(),"PORTABLE_FILE_HASH_MISMATCH");
        }
    }
    #[test]
    fn pre_ready_worker_preserves_same_version_downgrade_and_scope_rejection() {
        for(target,want)in [("0.1.17","PORTABLE_REQUEST_INVALID"),("0.1.16","SOFTWARE_VERSION_NOT_NEWER")] {
            let root=tempfile::tempdir().unwrap();let path=request(root.path(),"0.1.17",target);
            assert_eq!(run_worker(&path).unwrap_err(),want);
            assert!(!path.parent().unwrap().join("ready.json").exists());
        }
        let root=tempfile::tempdir().unwrap();let path=request(root.path(),"0.1.17","0.1.19");
        let mut value:serde_json::Value=serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();value["release"]["environment"]=serde_json::json!("staging");fs::write(&path,serde_json::to_vec(&value).unwrap()).unwrap();
        assert_eq!(run_worker(&path).unwrap_err(),"SOFTWARE_SCOPE_INVALID");
        assert!(!path.parent().unwrap().join("ready.json").exists());
    }
}
#[cfg(windows)]
pub(crate) fn wait_unlocked(root:&Path,app:&Manifest,runtime:Option<&Manifest>)->Result<(),String>{
    use std::os::windows::fs::OpenOptionsExt;
    let until=std::time::Instant::now()+std::time::Duration::from_secs(60);
    loop{
        let files=app.files.iter().chain(runtime.into_iter().flat_map(|m|m.files.iter()));let mut handles=Vec::new();let mut locked=false;
        for entry in files{
            let path=root.join(&entry.path);no_link_chain(&path)?;
            // Probe old-payload occupancy only. Windows can refuse directory
            // rename even with FILE_SHARE_DELETE, so release before switching.
            match fs::OpenOptions::new().read(true).share_mode(4).open(path){Ok(file)=>handles.push(file),Err(_)=>{locked=true;break;}}
        }
        if !locked{drop(handles);return Ok(());}drop(handles);
        if std::time::Instant::now()>=until{return Err("PORTABLE_CHILD_FILES_BUSY".into());}
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}
#[cfg(windows)]
fn launch_main(root:&Path)->Result<std::process::Child,String>{
    spawn_main(root).map_err(|_|"PORTABLE_RESTART_FAILED".into())
}
#[cfg(windows)]
fn spawn_main(root:&Path)->std::io::Result<std::process::Child>{
    use std::os::windows::process::CommandExt;
    std::process::Command::new(root.join("app/yhcpower-desktop-rebuild.exe")).current_dir(root).creation_flags(0x08000000).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn()
}
#[cfg(windows)]
pub(crate) fn worker_boot_observation(ack:Result<bool,String>,check:impl FnOnce()->std::io::Result<Option<std::process::ExitStatus>>)->Result<bool,String>{
    if matches!(ack,Ok(true)){return Ok(true);}
    match check(){
        Err(error)=>{
            let diagnostic=boot_io_error("PORTABLE_RESTART_FAILED","worker-child-status",&error);
            Err(format!("PORTABLE_RECOVERY_REQUIRED:{diagnostic}{}",ack.err().map(|ack|format!(";ack={ack}")).unwrap_or_default()))
        }
        Ok(None)=>ack.map_err(|error|format!("PORTABLE_RECOVERY_REQUIRED:{error}")),
        Ok(Some(status))=>Err(ack.err().unwrap_or_else(||format!("PORTABLE_RESTART_FAILED:worker-child-exit:{status}"))),
    }
}
#[cfg(windows)]
pub fn run_worker(request_path:&Path)->Result<(),String>{
    if option_env!("YHC_SOFTWARE_RELEASE")!=Some("local-cn"){return Err("PORTABLE_WORKER_CHANNEL_REFUSED".into());}
    let job=request_path.parent().ok_or("PORTABLE_JOB_INVALID")?;let updates=job.parent().ok_or("PORTABLE_JOB_INVALID")?;
    let root=updates.parent().ok_or("PORTABLE_JOB_INVALID")?;
    if updates.file_name().is_none_or(|n|n!=".updates")||request_path.file_name().is_none_or(|n|n!="request.json")
        || !job.file_name().and_then(|n|n.to_str()).is_some_and(job_name){return Err("PORTABLE_JOB_INVALID".into());}
    no_link_chain(request_path)?;let _lease=worker_lease(root)?;
    if let Some(retired)=read_recovery(root,"retired.json")?{prune_previous_job(root,&retired)?;fs::remove_file(updates.join("retired.json")).map_err(|_|"PORTABLE_RETENTION_BUSY")?;}
    if read_recovery(root,"pending.json")?.is_some_and(|record|!record.committed){return Err("PORTABLE_RECOVERY_REQUIRED".into());}
    if no_link(request_path)?.len()>65536{return Err("PORTABLE_REQUEST_INVALID".into());}
    let request:ApplyRequest=serde_json::from_slice(&fs::read(request_path).map_err(|_|"PORTABLE_REQUEST_INVALID")?).map_err(|_|"PORTABLE_REQUEST_INVALID")?;
    // A reused Worker is not the installed application version. Check its
    // manifest identity before readiness; retain full content validation below,
    // after parent exit, outside the caller's three-second ready handshake.
    let manifest_path=root.join("app/manifest.json");no_link_chain(&manifest_path)?;
    let (installed,_)=read_manifest(&manifest_path)?;
    validate_manifest(&installed,"app",Some(&request.current_version))?;
    if !validate_release(&request.release,&request.current_version)?{return Err("PORTABLE_REQUEST_INVALID".into());}
    let parent=ParentHandle::open(request.parent_pid,&root.join("app/yhcpower-desktop-rebuild.exe"))?;
    fs::write(job.join("ready.json"),serde_json::to_vec(&serde_json::json!({"pid":std::process::id()})).map_err(|_|"PORTABLE_REQUEST_INVALID")?).map_err(|_|"PORTABLE_JOB_INVALID")?;
    parent.wait()?;drop(parent);
    let result=(||{
        let _app_lease=application_lease(root)?;
        let current=verify_layout(root,&request.current_version)?;let (runtime,runtime_id)=read_manifest(&root.join("runtime/manifest.json"))?;
        if request.runtime_changed!=(runtime_id!=request.release.runtime.id){return Err("PORTABLE_RUNTIME_MISMATCH".into());}
        let key=option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").ok_or("PORTABLE_KEY_REQUIRED")?;
        let app_archive=job.join("application.zip");
        let _archive=hold_verified_artifact(&app_archive,&request.release.application,key)?;
        let app=validate_staged_archive(&app_archive,&job.join("application-stage"),"app",Some(&request.release.version))?;
        if app.runtime_id.as_deref()!=Some(&request.release.runtime.id){return Err("PORTABLE_RUNTIME_MISMATCH".into());}
        let runtime_archive=job.join("runtime.zip");let mut runtime_archive_handle=None;
        if request.runtime_changed{
            let expected=request.release.runtime.artifact();
            runtime_archive_handle=Some(hold_verified_artifact(&runtime_archive,&expected,key)?);
            let (_,id)=read_manifest(&job.join("runtime-stage/runtime/manifest.json"))?;
            if id!=request.release.runtime.id{return Err("PORTABLE_RUNTIME_MISMATCH".into());}
            validate_staged_archive(&runtime_archive,&job.join("runtime-stage"),"runtime",None)?;
        }
        wait_unlocked(root,&current,request.runtime_changed.then_some(&runtime))?;
        let previous=read_recovery(root,"recovery.json")?;
        let mut recovery=RecoveryRecord{protocol_version:STARTUP_PROTOCOL,job:job.file_name().and_then(|n|n.to_str()).ok_or("PORTABLE_JOB_INVALID")?.into(),current_version:request.current_version.clone(),target_version:request.release.version.clone(),runtime_changed:request.runtime_changed,committed:false};
        persist_recovery(root,"pending.json",&recovery)?;
        drop(_app_lease);
        switch_directories(root,job,request.runtime_changed,|_|Ok(()),||{
        let _execution_pins=pin_update_layout(root,&app_archive,request.runtime_changed.then_some(runtime_archive.as_path()),&request.release.version,&request.release.runtime.id)?;
        let boot_path=updates.join("boot-request.json");
        if boot_path.exists(){no_link_chain(&boot_path)?;}
        fs::write(&boot_path,serde_json::to_vec(&BootRequest{job:job.file_name().and_then(|n|n.to_str()).ok_or("PORTABLE_JOB_INVALID")?.into(),version:request.release.version.clone()}).map_err(|_|"PORTABLE_BOOT_INVALID")?).map_err(|_|"PORTABLE_BOOT_INVALID")?;
        let mut child=launch_main(root)?;let until=std::time::Instant::now()+std::time::Duration::from_secs(30);
        loop{
            let ready=worker_boot_observation(read_boot_ready(&job.join("boot-ready.json"),child.id(),&request.release.version),||child.try_wait())?;
            if ready{remove_boot_record(&boot_path,"boot-request.json").map_err(|error|format!("PORTABLE_RECOVERY_REQUIRED:{error}"))?;break;}
            if std::time::Instant::now()>=until{return Err("PORTABLE_BOOT_NOT_CONFIRMED".into());}
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        Ok::<_,String>(())
        })?;
        recovery.committed=true;persist_recovery(root,"recovery.json",&recovery)?;persist_recovery(root,"pending.json",&recovery)?;
        remove_boot_record(&updates.join("pending.json"),"pending.json")?;
        if let Some(previous)=previous{if previous.job!=recovery.job{
            if prune_previous_job(root,&previous).is_err(){persist_recovery(root,"retired.json",&previous)?;}
        }}
        drop(runtime_archive_handle);Ok::<_,String>(())
    })();
    fs::write(job.join("result.json"),serde_json::to_vec(&serde_json::json!({"version":request.release.version,"success":result.is_ok(),"error":result.as_ref().err()})).map_err(|_|"PORTABLE_RESULT_INVALID")?).map_err(|_|"PORTABLE_RESULT_INVALID")?;
    // A failure before switch always leaves/reconstructs the old pair. If a new
    // process is still live, never kill or move its files: preserve prior assets
    // for explicit recovery rather than overwriting a running application.
    if result.is_err()&&!job.join("previous-app").exists(){let _=launch_main(root);}
    result
}
