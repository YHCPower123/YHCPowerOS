//! Local profile filesystem ownership; no account or authentication logic.
#[cfg(windows)]
pub struct Session {
    pub database: std::path::PathBuf,
    pub webview: std::path::PathBuf,
    // Windows opens exclude FILE_SHARE_DELETE: keep ancestors, roots, marker
    // and DB handles alive until app shutdown. Never auto-delete a session.
    _handles: Vec<std::fs::File>,
}

#[cfg(windows)]
pub fn validate_session_path(path: &std::path::Path) -> Result<(), String> {
    use std::path::{Component, Prefix};
    let mut components = path.components();
    if !matches!(components.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
        || components.next() != Some(Component::RootDir)
    { return Err("ACCEPTANCE_ABSOLUTE_DRIVE_PATH_REQUIRED".into()); }
    let remaining: Vec<_> = components.collect();
    if remaining.is_empty() || remaining.iter().any(|part| !matches!(part, Component::Normal(_))) {
        return Err("ACCEPTANCE_PATH_COMPONENT_REFUSED".into());
    }
    Ok(())
}

#[cfg(windows)]
impl Session {
    #[cfg(any(test,feature="local-persistent-ui"))]
    pub fn open_product_profile(path: &std::path::Path) -> Result<Self,String> {
        Self::open_profile_mode(path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local PERSISTENT UI SESSION v1\n",Some("product-v1"))
    }
    pub fn open(path: &std::path::Path) -> Result<Self, String> {
        Self::open_profile(path,"SYNTHETIC-ACCEPTANCE.marker",b"YHC RESIDENTIAL ACCEPTANCE SESSION v1\n")
    }
    pub fn open_profile(path: &std::path::Path, marker_name:&str, expected_marker:&[u8]) -> Result<Self, String> {
        Self::open_profile_mode(path,marker_name,expected_marker,None)
    }
    // This opt-in applies only to daily development on the local service.
    // Never adopt a UUID browser directory from an earlier run.
    #[cfg(any(test, feature="local-daily-designs"))]
    pub fn open_daily_profile(path: &std::path::Path) -> Result<Self, String> {
        Self::open_profile_mode(path, "LOOPBACK-ACCEPTANCE.marker",
            b"YHC LOOPBACK local SESSION v1\n", Some("daily-designs-v1"))
    }
    fn open_profile_mode(path: &std::path::Path, marker_name:&str, expected_marker:&[u8], persistent:Option<&str>) -> Result<Self, String> {
        use std::fs::{File, OpenOptions};
        use std::io::{Read, Write};
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        use std::path::{Component, Path, PathBuf};
        const REPARSE: u32 = 0x400;
        const OPEN_REPARSE: u32 = 0x0020_0000;
        const BACKUP_SEMANTICS: u32 = 0x0200_0000;


        fn lock_directory(path: &Path) -> Result<File, String> {
            let handle = OpenOptions::new().read(true).share_mode(3)
                .custom_flags(OPEN_REPARSE | BACKUP_SEMANTICS).open(path)
                .map_err(|error| format!("ACCEPTANCE_DIRECTORY_OPEN_FAILED: {error}"))?;
            let meta = handle.metadata().map_err(|error| error.to_string())?;
            if !meta.is_dir() || meta.file_attributes() & REPARSE != 0 {
                return Err("ACCEPTANCE_REPARSE_OR_NON_DIRECTORY".into());
            }
            Ok(handle)
        }

        fn lock_file(path: &Path, create: bool, exclusive: bool) -> Result<File, String> {
            let mut options = OpenOptions::new();
            options.read(true).write(create).share_mode(if exclusive { 0 } else { 3 })
                .custom_flags(OPEN_REPARSE);
            if create { options.create_new(true); }
            let handle = options.open(path)
                .map_err(|error| format!("ACCEPTANCE_FILE_OPEN_FAILED: {error}"))?;
            let meta = handle.metadata().map_err(|error| error.to_string())?;
            if !meta.is_file() || meta.file_attributes() & REPARSE != 0 || file_link_count(&handle)? != 1 {
                return Err("ACCEPTANCE_REPARSE_OR_LINKED_FILE".into());
            }
            Ok(handle)
        }

        // Require an ordinary absolute drive path. Reject aliases before any
        // filesystem side effect; actual identity protection is by handles.
        validate_session_path(path)?;
        let parent = path.parent().ok_or("ACCEPTANCE_SESSION_PARENT_REQUIRED")?;
        let mut handles = Vec::new();
        let mut ancestor = PathBuf::new();
        for part in parent.components() {
            ancestor.push(part.as_os_str());
            if matches!(part, Component::RootDir | Component::Normal(_)) {
                handles.push(lock_directory(&ancestor)?);
            }
        }
        let created = match std::fs::create_dir(path) {
            Ok(()) => true,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => false,
            Err(error) => return Err(format!("ACCEPTANCE_SESSION_CREATE_FAILED: {error}")),
        };
        handles.push(lock_directory(path)?);
        let mut marker = lock_file(&path.join(marker_name), created, true)?;
        if created {
            marker.write_all(expected_marker).map_err(|error| error.to_string())?;
            marker.sync_all().map_err(|error| error.to_string())?;
        } else {
            let mut bytes = Vec::new();
            (&mut marker).take(128).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
            if bytes != expected_marker { return Err("ACCEPTANCE_SESSION_MARKER_INVALID".into()); }
        }
        handles.push(marker);
        let webview_root = path.join("webview");
        if created {
            std::fs::create_dir(&webview_root).map_err(|error| error.to_string())?;
        }
        handles.push(lock_directory(&webview_root)?);
        let database = path.join("desktop-local.sqlite3");
        handles.push(lock_file(&database, created, false)?);
        // An interrupted session with sidecars needs explicit investigation.
        // Do not adopt/delete them or lock them against SQLite's own cleanup.
        for suffix in ["-wal", "-shm", "-journal"] {
            let sidecar = path.join(format!("desktop-local.sqlite3{suffix}"));
            match std::fs::symlink_metadata(&sidecar) {
                Ok(_) => return Err("ACCEPTANCE_EXISTING_SIDECAR_REFUSED".into()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(error) => return Err(error.to_string()),
            }
        }
        let webview = if let Some(leaf) = persistent {
            // A new, separately marked LOCAL candidate only. Never adopt one
            // of the historical random browser folders or copy browser data.
            let browser=webview_root.join(leaf);
            // The daily SQLite directory may predate persistent designs. Only
            // initialize the new leaf when it AND the external seal are absent.
            // A partial setup, orphan, or changed directory fails closed.
            let mut seal = None;
            let created = if leaf == "daily-designs-v1" {
                let anchor = path.join("DAILY-DESIGNS.identity");
                let exists = |p: &Path| match std::fs::symlink_metadata(p) {
                    Ok(_) => Ok(true),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
                    Err(_) => Err("LOCAL_PRODUCT_PROFILE_UNAVAILABLE"),
                };
                let init = match (exists(&anchor)?, exists(&browser)?) {
                    (false, false) => true,
                    (true, true) => false,
                    _ => return Err("LOCAL_PRODUCT_PROFILE_IDENTITY_INVALID".into()),
                };
                seal = Some(lock_file(&anchor, init, true)?);
                init
            } else { created };
            // Existing SQLite must never silently adopt an empty replacement
            // browser. An interrupted first setup requires investigation too.
            if created{std::fs::create_dir(&browser).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;}
            let browser_pin=lock_directory(&browser)?;let physical=file_information(&browser_pin)?;
            let identity=format!("YHC LOCAL PRODUCT WEBVIEW v1\n{}\n{:08x}:{:08x}{:08x}\n",browser.canonicalize().map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?.display(),physical[7],physical[11],physical[12]);
            handles.push(browser_pin);
            if identity.len()>4096{return Err("LOCAL_PRODUCT_PROFILE_IDENTITY_INVALID".into());}
            let mut marker=lock_file(&browser.join("PRODUCT-WEBVIEW.marker"),created,true)?;
            if created{marker.write_all(identity.as_bytes()).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;marker.sync_all().map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;}
            else{let mut actual=Vec::new();(&mut marker).take(4097).read_to_end(&mut actual).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;if actual!=identity.as_bytes(){return Err("LOCAL_PRODUCT_PROFILE_IDENTITY_INVALID".into());}}
            handles.push(marker);
            if let Some(mut anchor) = seal {
                if created {
                    anchor.write_all(identity.as_bytes()).map_err(|e| e.to_string())?;
                    anchor.sync_all().map_err(|e| e.to_string())?;
                } else {
                    let mut actual = Vec::new();
                    (&mut anchor).take(4097).read_to_end(&mut actual).map_err(|e| e.to_string())?;
                    if actual != identity.as_bytes() {
                        return Err("LOCAL_PRODUCT_PROFILE_IDENTITY_INVALID".into());
                    }
                }
                handles.push(anchor);
            }
            // Inspect metadata only, never credentials or browser values. An
            // undeletable owned child prevents in-place junction conversion;
            // normal browser child-file publication still needs WRITE sharing.
            let mut pending=vec![(browser.clone(),0usize)];let mut count=0usize;
            while let Some((folder,depth))=pending.pop(){
                if depth>48{return Err("LOCAL_PRODUCT_PROFILE_LIMIT".into());}
                let pin=OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE|BACKUP_SEMANTICS).open(&folder).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;
                let info=pin.metadata().map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;
                if !info.is_dir()||info.file_attributes()&REPARSE!=0{return Err("LOCAL_PRODUCT_PROFILE_REDIRECT".into());}
                let guard_path=folder.join(format!(".yhc-product-directory-guard-{}",uuid::Uuid::new_v4()));
                let guard=OpenOptions::new().create_new(true).read(true).write(true)
                    .access_mode(0xc0010000).share_mode(1).custom_flags(0x04000000)
                    .open(&guard_path).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;
                handles.push(lock_directory(&folder)?);handles.push(guard);drop(pin);
                for item in std::fs::read_dir(&folder).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?{
                    count+=1;if count>20000{return Err("LOCAL_PRODUCT_PROFILE_LIMIT".into());}
                    let item=item.map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;let child=item.path();
                    let info=std::fs::symlink_metadata(&child).map_err(|_|"LOCAL_PRODUCT_PROFILE_UNAVAILABLE")?;
                    if info.file_attributes()&REPARSE!=0||info.file_type().is_symlink(){return Err("LOCAL_PRODUCT_PROFILE_REDIRECT".into());}
                    if info.is_dir(){pending.push((child,depth+1));}
                    else if child!=browser.join("PRODUCT-WEBVIEW.marker")&&child!=guard_path{drop(lock_file(&child,false,false)?);}
                }
            }
            browser
        }else{
            // The original acceptance path remains fresh on every launch.
            let browser=webview_root.join(uuid::Uuid::new_v4().to_string());
            std::fs::create_dir(&browser).map_err(|error| error.to_string())?;
            handles.push(lock_directory(&browser)?);browser
        };
        Ok(Self { database, webview, _handles: handles })
    }
}

#[cfg(windows)]
fn file_link_count(file: &std::fs::File) -> Result<u32, String> {
    Ok(file_information(file)?[10])
}
#[cfg(windows)]
fn file_information(file: &std::fs::File) -> Result<[u32;13], String> {
    use std::os::windows::io::AsRawHandle;
    // BY_HANDLE_FILE_INFORMATION consists of thirteen DWORDs (FILETIME is
    // two DWORDs); number_of_links in std is still unstable. No new crate.
    #[repr(C)]
    struct FileInformation { words: [u32; 13] }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(handle: *mut std::ffi::c_void, info: *mut FileInformation) -> i32;
    }
    let mut information = FileInformation { words: [0; 13] };
    // SAFETY: live File owns the handle; correctly sized/aligned repr(C)
    // output stays valid for the synchronous Windows call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } == 0 {
        return Err(format!("ACCEPTANCE_FILE_IDENTITY_FAILED: {}", std::io::Error::last_os_error()));
    }
    Ok(information.words)
}

#[cfg(all(test,windows))]
mod local_product_profile_tests {
 use super::Session;
 #[test]
 fn local_product_profile_keeps_only_its_new_marked_browser_and_preserves_fresh_default(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let session=Session::open_product_profile(&path).unwrap();let browser=session.webview.clone();
  assert_eq!(browser,path.join("webview/product-v1"));
  std::fs::write(browser.join("synthetic-media-sentinel"),b"approved synthetic media").unwrap();
  assert!(Session::open_product_profile(&path).is_err(),"exclusive session lease");drop(session);
  let reopened=Session::open_product_profile(&path).unwrap();
  assert_eq!(reopened.webview,browser);assert_eq!(std::fs::read(browser.join("synthetic-media-sentinel")).unwrap(),b"approved synthetic media");drop(reopened);
  assert!(Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local SESSION v1\n").is_err(),"ordinary profile must not adopt the explicit persistent candidate");
  let fresh=root.path().join("fresh");let a=Session::open(&fresh).unwrap();let old=a.webview.clone();drop(a);
  let b=Session::open(&fresh).unwrap();assert_ne!(b.webview,old);
 }
 #[test]
 fn local_product_profile_rejects_unknown_moved_and_linked_browser_content(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let a=Session::open_product_profile(&path).unwrap();let browser=a.webview.clone();drop(a);
  let marker=browser.join("PRODUCT-WEBVIEW.marker");let original=std::fs::read(&marker).unwrap();
  std::fs::write(&marker,b"unknown profile").unwrap();assert!(Session::open_product_profile(&path).is_err());
  std::fs::write(&marker,&original).unwrap();
  let moved=root.path().join("moved");std::fs::rename(&path,&moved).unwrap();assert!(Session::open_product_profile(&moved).is_err());std::fs::rename(&moved,&path).unwrap();
  let outside=root.path().join("outside-sentinel");std::fs::write(&outside,b"preserve").unwrap();let linked=browser.join("linked");std::fs::hard_link(&outside,&linked).unwrap();
  assert!(Session::open_product_profile(&path).is_err());assert_eq!(std::fs::read(&outside).unwrap(),b"preserve");std::fs::remove_file(&linked).unwrap();
  std::fs::remove_file(&marker).unwrap();assert!(Session::open_product_profile(&path).is_err());assert!(!marker.exists(),"never create provenance for an unknown existing browser");
 }
 #[test]
 fn local_product_profile_pins_existing_directories_but_allows_ordinary_child_publication(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let a=Session::open_product_profile(&path).unwrap();let browser=a.webview.clone();drop(a);
  let child=browser.join("existing-child");std::fs::create_dir(&child).unwrap();
  let a=Session::open_product_profile(&path).unwrap();
  assert!(std::fs::rename(&child,browser.join("renamed")).is_err());
  let guard=std::fs::read_dir(&child).unwrap().next().unwrap().unwrap().path();
  assert!(std::fs::remove_file(&guard).is_err(),"an existing directory remains nonempty so it cannot become a junction");
  std::fs::write(child.join("ordinary"),b"normal browser write").unwrap();std::fs::rename(child.join("ordinary"),child.join("published")).unwrap();
  drop(a);assert_eq!(std::fs::read(child.join("published")).unwrap(),b"normal browser write");
 }

 #[test]
 fn local_product_profile_rejects_a_redirected_existing_browser_descendant(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let a=Session::open_product_profile(&path).unwrap();let browser=a.webview.clone();drop(a);
  let target=root.path().join("owned-outside-browser");std::fs::create_dir(&target).unwrap();std::fs::write(target.join("sentinel"),b"preserve synthetic target").unwrap();
  let link=browser.join("redirected");
  assert!(target.canonicalize().unwrap().starts_with(root.path().canonicalize().unwrap()));
  let output=std::process::Command::new("cmd.exe").args(["/c","mklink","/J"]).arg(&link).arg(&target).output().unwrap();
  assert!(output.status.success(),"ordinary owned fixture junction creation failed; not a pass");
  assert!(Session::open_product_profile(&path).is_err());
  std::fs::remove_dir(&link).unwrap();assert_eq!(std::fs::read(target.join("sentinel")).unwrap(),b"preserve synthetic target");
 }

 #[test]
 fn local_product_profile_never_recreates_a_missing_initialized_browser(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let a=Session::open_product_profile(&path).unwrap();let browser=a.webview.clone();drop(a);
  std::fs::write(browser.join("synthetic-sentinel"),b"preserve previous browser").unwrap();
  let moved=root.path().join("preserved-browser");std::fs::rename(&browser,&moved).unwrap();
  assert!(Session::open_product_profile(&path).is_err(),"old SQLite must never silently start with empty browser data");
  assert!(!browser.exists());assert_eq!(std::fs::read(moved.join("synthetic-sentinel")).unwrap(),b"preserve previous browser");
 }

 #[test]
 fn local_product_profile_rejects_a_different_physical_browser_with_copied_marker(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("candidate");
  let a=Session::open_product_profile(&path).unwrap();let browser=a.webview.clone();drop(a);
  let originalMarker=std::fs::read(browser.join("PRODUCT-WEBVIEW.marker")).unwrap();
  let moved=root.path().join("preserved-browser");std::fs::rename(&browser,&moved).unwrap();
  std::fs::create_dir(&browser).unwrap();std::fs::write(browser.join("PRODUCT-WEBVIEW.marker"),originalMarker).unwrap();
  assert!(Session::open_product_profile(&path).is_err(),"path text alone is not the original physical browser identity");
  assert!(moved.join("PRODUCT-WEBVIEW.marker").is_file());
 }

}

#[cfg(all(test,windows))]
mod daily_design_tests {
    use super::Session;
    fn original(path: &std::path::Path) -> Session {
        Session::open_profile(path, "LOOPBACK-ACCEPTANCE.marker", b"YHC LOOPBACK local SESSION v1\n").unwrap()
    }
    #[test]
    fn daily_scene_survives_upgrade_restart_and_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("daily");
        let old = original(&path);
        let legacy = old.webview.clone();
        std::fs::write(&old.database, b"existing-projects").unwrap();
        drop(old);
        let first = Session::open_daily_profile(&path).unwrap();
        assert_ne!(first.webview, legacy);
        assert_eq!(std::fs::read(&first.database).unwrap(), b"existing-projects");
        let saved = first.webview.clone();
        std::fs::write(saved.join("synthetic-scene"), b"design-83").unwrap();
        assert!(Session::open_daily_profile(&path).is_err());
        drop(first);
        for _ in 0..2 {
            let read = Session::open_daily_profile(&path).unwrap();
            assert_eq!(read.webview, saved);
            assert_eq!(std::fs::read(read.webview.join("synthetic-scene")).unwrap(), b"design-83");
        }
        assert!(legacy.is_dir());
        assert_ne!(original(&path).webview, saved);
        std::fs::rename(&saved, path.join("aside")).unwrap();
        assert!(Session::open_daily_profile(&path).is_err());
        assert!(!saved.exists());
    }
    #[test]
    fn daily_refuses_other_scopes_and_unmarked_browser() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("other");
        drop(Session::open(&path).unwrap());
        assert!(Session::open_daily_profile(&path).is_err());
        let path = dir.path().join("daily");
        drop(original(&path));
        std::fs::create_dir(path.join("webview/daily-designs-v1")).unwrap();
        assert!(Session::open_daily_profile(&path).is_err());
        assert!(!path.join("DAILY-DESIGNS.identity").exists());
    }
}
