use crate::portable::*;
use serde_json::json;
use std::fs;

#[test]
fn portable_paths_are_relative_unique_windows_safe() {
    for path in ["app/yhcpower-desktop-rebuild.exe", "runtime/webview2/msedgewebview2.exe"] {
        assert!(safe_member(path).is_ok());
    }
    for path in ["../app/a", "/app/a", "C:/app/a", "app\\a", "app/a:stream", "app/CON.txt", "app/a.", "app/a ", "app//a"] {
        assert!(safe_member(path).is_err(), "{path}");
    }
}

#[test]
fn portable_legacy_scene_distribution_prefixes_and_exact_staging_stay_strict() {
    use zip::{ZipWriter,write::SimpleFileOptions};use std::io::{Cursor,Write};
    use sha2::{Digest,Sha256};
    let payload=b"TEST professional module bytes";
    let digest=format!("{:x}",Sha256::digest(payload));
    let make=|paths:&[&str]|->Manifest{serde_json::from_value(json!({
        "formatVersion":1,"startupProtocol":1,"productId":PRODUCT_ID,"environment":"local","edition":"cn",
        "architecture":"x86_64","kind":"runtime","version":"1.0.0","runtimeId":null,
        "files":paths.iter().map(|path|json!({"path":path,"sizeBytes":payload.len(),"sha256":digest})).collect::<Vec<_>>()
    })).unwrap()};
    // Characterize the unmodified legacy validator, not a new prefix allowance.
    for path in ["runtime/load-engine/yhc_storage/__init__.py","runtime/load-engine/yhc_pv/core.py",
                 "runtime/storage-runtime/manifest.json","runtime/pv-runtime/manifest.json"] {
        assert_eq!(validate_manifest(&make(&[path]),"runtime",None).unwrap_err(),"PORTABLE_RESOURCE_REFUSED");
    }
    let paths=["runtime/load-engine/yhc_load/yhc_storage/__init__.py","runtime/load-engine/yhc_load/yhc_pv/core.py",
               "runtime/load-runtime/storage-runtime/manifest.json","runtime/load-runtime/pv-runtime/manifest.json"];
    let manifest=make(&paths);validate_manifest(&manifest,"runtime",None).unwrap();
    let mut writer=ZipWriter::new(Cursor::new(Vec::new()));
    writer.start_file("runtime/manifest.json",SimpleFileOptions::default()).unwrap();
    writer.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
    for path in paths{writer.start_file(path,SimpleFileOptions::default()).unwrap();writer.write_all(payload).unwrap();}
    let root=tempfile::tempdir().unwrap();let zip=root.path().join("TEST-runtime.zip");
    fs::write(&zip,writer.finish().unwrap().into_inner()).unwrap();
    let stage=root.path().join("stage");let extracted=extract_verified_zip(&zip,&stage,"runtime",None).unwrap();
    validate_tree(&stage,&extracted,"runtime",None).unwrap();
    let target=stage.join(paths[0]);fs::write(&target,b"TEST altered").unwrap();
    assert_eq!(validate_tree(&stage,&extracted,"runtime",None).unwrap_err(),"PORTABLE_FILE_HASH_MISMATCH");
    fs::write(&target,payload).unwrap();
    fs::write(stage.join("runtime/load-engine/yhc_load/unlisted.py"),b"TEST unlisted").unwrap();
    assert_eq!(validate_tree(&stage,&extracted,"runtime",None).unwrap_err(),"PORTABLE_FILE_SET_MISMATCH");
    for path in ["runtime/load-engine/yhc_load/yhc_storage/private.key","runtime/load-engine/yhc_load/yhc_pv/cache.pyc",
                 "runtime/load-runtime/storage-runtime/data.sqlite3","runtime/load-engine/yhc_load/yhc_pv/../other.py"] {
        assert!(validate_manifest(&make(&[path]),"runtime",None).is_err());
    }
}

#[test]
fn portable_manifest_scope_hash_and_exact_file_set() {
    let root = tempfile::tempdir().unwrap();
    fs::create_dir(root.path().join("app")).unwrap();
    fs::write(root.path().join("app/yhcpower-desktop-rebuild.exe"), b"test").unwrap();
    let value = json!({"formatVersion":1,"startupProtocol":1,"productId":PRODUCT_ID,"environment":"local","edition":"cn","architecture":"x86_64","kind":"app","version":"0.1.1","runtimeId":"a".repeat(64),"files":[{"path":"app/yhcpower-desktop-rebuild.exe","sizeBytes":4,"sha256":hash_file(&root.path().join("app/yhcpower-desktop-rebuild.exe")).unwrap()}]});
    let manifest: Manifest = serde_json::from_value(value.clone()).unwrap();
    validate_tree(root.path(), &manifest, "app", Some("0.1.1")).unwrap();
    fs::write(root.path().join("app/extra.exe"), b"extra").unwrap();
    assert!(validate_tree(root.path(), &manifest, "app", Some("0.1.1")).is_err());
    fs::remove_file(root.path().join("app/extra.exe")).unwrap();
    fs::write(root.path().join("app/yhcpower-desktop-rebuild.exe"), b"evil").unwrap();
    assert!(validate_tree(root.path(), &manifest, "app", Some("0.1.1")).is_err());
    for (field, wrong) in [("environment","staging"),("productId","other"),("edition","vn"),("architecture","arm64")] {
        let mut changed=value.clone();changed[field]=json!(wrong);
        assert!(validate_manifest(&serde_json::from_value(changed).unwrap(), "app", Some("0.1.1")).is_err());
    }
}

#[test]
fn portable_profile_never_creates_or_copies_a_database() {
    let root=tempfile::tempdir().unwrap();fs::create_dir(root.path().join("data")).unwrap();
    fs::write(root.path().join("data/local-profile.json"), br#"{"environment":"local","edition":"cn","sessionDirectory":"E:/existing/session-cn"}"#).unwrap();
    assert_eq!(session_directory(root.path()).unwrap(), std::path::PathBuf::from("E:/existing/session-cn"));
    assert!(!root.path().join("data/desktop-local.sqlite3").exists());
    fs::write(root.path().join("data/local-profile.json"), br#"{"environment":"staging","edition":"cn","sessionDirectory":"../other"}"#).unwrap();
    assert!(session_directory(root.path()).is_err());
}

#[test]
fn portable_zip_refuses_traversal_links_and_outside_boundary_before_writes() {
    use zip::{ZipWriter,write::SimpleFileOptions};use std::io::{Cursor,Write};
    for name in ["../escape", "app/CON.txt", "brand/config.json", "app/a:stream"] {
        let mut archive=ZipWriter::new(Cursor::new(Vec::new()));
        archive.start_file(name,SimpleFileOptions::default()).unwrap();archive.write_all(b"bad").unwrap();
        let bytes=archive.finish().unwrap().into_inner();let root=tempfile::tempdir().unwrap();
        let zip=root.path().join("bad.zip");fs::write(&zip,bytes).unwrap();
        assert!(extract_verified_zip(&zip,&root.path().join("stage"),"app",Some("0.1.2")).is_err());
        assert!(!root.path().join("stage").exists());
    }
}

#[test]
fn portable_bad_signature_never_extracts_or_accepts_corruption() {
    let root=tempfile::tempdir().unwrap();let file=root.path().join("bad.zip");fs::write(&file,b"not signed").unwrap();
    assert!(verify_signature(&file,"invalid-key","invalid-signature").is_err());
}

#[test]
fn portable_mature_stream_signature_accepts_known_fixture_and_refuses_one_byte_change() {
 use base64::Engine;
 let encode=|v:&str|base64::engine::general_purpose::STANDARD.encode(v);
 // Public fixture from minisign-verify 0.2.5, not a project private key.
 let key=encode("untrusted comment: minisign public key E7620F1842B4E81F\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3");
 let signature=encode("untrusted comment: signature from minisign secret key\nRUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\ntrusted comment: timestamp:1556193335\tfile:test\ny/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==");
 let root=tempfile::tempdir().unwrap();let path=root.path().join("signed.bin");fs::write(&path,b"test").unwrap();
 verify_signature(&path,&key,&signature).unwrap();fs::write(&path,b"Test").unwrap();assert!(verify_signature(&path,&key,&signature).is_err());
}

#[test]
fn portable_update_metadata_has_exact_channel_and_no_runtime_redownload() {
    let value=json!({"formatVersion":1,"startupProtocol":1,"version":"0.1.2","notes":"更新","productId":PRODUCT_ID,"environment":"local","edition":"cn","architecture":"x86_64",
        "application":{"signature":"signed","sizeBytes":1234,"sha256":"a".repeat(64),"url":"http://127.0.0.1:18205/desktop-updates/local-cn/assets/0.1.2/application.zip"},
        "runtime":{"id":"b".repeat(64),"signature":"signed","sizeBytes":456,"sha256":"c".repeat(64),"url":format!("http://127.0.0.1:18205/desktop-updates/local-cn/runtime/{}/runtime.zip","b".repeat(64))}});
    let release:ReleaseMetadata=serde_json::from_value(value.clone()).unwrap();
    assert!(validate_release(&release,"0.1.1").unwrap());
    assert!(!validate_release(&release,"0.1.2").unwrap());
    assert!(validate_release(&release,"0.1.3").is_err());
    let mut incompatible=release.clone();incompatible.startup_protocol=2;assert!(validate_release(&incompatible,"0.1.1").is_err());
    assert_eq!(release.download_size(&"b".repeat(64)),1234);
    assert_eq!(release.download_size(&"d".repeat(64)),1690);
    for(field,wrong)in [("environment","staging"),("edition","vn"),("productId","other")]{
        let mut v=value.clone();v[field]=json!(wrong);assert!(validate_release(&serde_json::from_value(v).unwrap(),"0.1.1").is_err());
    }
    for url in ["http://evil.test/a.zip","http://127.0.0.1:18205/desktop-updates/local-cn/assets/0.1.2/application.zip?x=1"] {
        let mut v=value.clone();v["application"]["url"]=json!(url);assert!(validate_release(&serde_json::from_value(v).unwrap(),"0.1.1").is_err());
    }
}

#[test]
fn portable_switch_restores_prior_pair_at_every_partial_failure() {
 for failure in ["backup-app","backup-runtime","install-app","install-runtime","verify"] {
  let root=tempfile::tempdir().unwrap();let job=root.path().join("job");fs::create_dir(&job).unwrap();
  for (path,content) in [("app/value",b"old-app".as_slice()),("runtime/value",b"old-runtime"),("job/application-stage/app/value",b"new-app"),("job/runtime-stage/runtime/value",b"new-runtime"),("brand/config.json",b"brand"),("data/working.sqlite3",b"protected")] {
   let target=root.path().join(path);fs::create_dir_all(target.parent().unwrap()).unwrap();fs::write(target,content).unwrap();
  }
  let result=switch_directories(root.path(),&job,true,|step|if step==failure{Err("INJECTED".into())}else{Ok(())},||Ok(()));
  assert!(result.is_err());
  assert_eq!(fs::read(root.path().join("app/value")).unwrap(),b"old-app");
  assert_eq!(fs::read(root.path().join("runtime/value")).unwrap(),b"old-runtime");
  assert_eq!(fs::read(root.path().join("brand/config.json")).unwrap(),b"brand");
  assert_eq!(fs::read(root.path().join("data/working.sqlite3")).unwrap(),b"protected");
 }
}

fn fixture_pair(root:&std::path::Path,version:&str,resource:&str){
 let mut runtime_files=Vec::new();
 for relative in ["webview2/msedgewebview2.exe","load-runtime/python.exe","load-runtime/manifest.json","load-engine/yhc_load/__init__.py"] {
  let path=root.join("runtime").join(relative);fs::create_dir_all(path.parent().unwrap()).unwrap();fs::write(&path,resource).unwrap();
  runtime_files.push(ManifestFile{path:format!("runtime/{relative}"),size_bytes:resource.len()as u64,sha256:hash_file(&path).unwrap()});
 }
 let mut manifest=Manifest{format_version:1,startup_protocol:1,product_id:PRODUCT_ID.into(),environment:"local".into(),edition:"cn".into(),architecture:"x86_64".into(),kind:"runtime".into(),version:"1.0.0".into(),runtime_id:None,files:runtime_files};
 let bytes=serde_json::to_vec(&manifest).unwrap();let runtime_id=digest(&bytes);fs::write(root.join("runtime/manifest.json"),bytes).unwrap();
 manifest.kind="app".into();manifest.version=version.into();manifest.runtime_id=Some(runtime_id);manifest.files.clear();
 for relative in ["yhcpower-desktop-rebuild.exe","portable-update-worker.exe"]{
  let path=root.join("app").join(relative);fs::create_dir_all(path.parent().unwrap()).unwrap();fs::write(&path,version).unwrap();
  manifest.files.push(ManifestFile{path:format!("app/{relative}"),size_bytes:version.len()as u64,sha256:hash_file(&path).unwrap()});
 }
 fs::write(root.join("app/manifest.json"),serde_json::to_vec(&manifest).unwrap()).unwrap();
}
#[cfg(windows)] #[test]
fn portable_unlocked_check_does_not_block_app_and_runtime_directory_switch(){
 // Returning retained old-payload handles from the readiness check must fail
 // this real Windows rename, even when FILE_SHARE_DELETE was granted.
 for changed in [false,true] {
  let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
  let job=root.path().join(".updates/job-unlocked");fs::create_dir_all(&job).unwrap();
  fixture_pair(&job.join("application-stage"),"0.1.2",if changed{"new-runtime"}else{"old-runtime"});
  fs::create_dir(job.join("runtime-stage")).unwrap();
  fs::rename(job.join("application-stage/runtime"),job.join("runtime-stage/runtime")).unwrap();
  let current=verify_layout(root.path(),"0.1.1").unwrap();
  let(runtime,_)=read_manifest(&root.path().join("runtime/manifest.json")).unwrap();
  let _ready=wait_unlocked(root.path(),&current,changed.then_some(&runtime)).unwrap();
  switch_directories(root.path(),&job,changed,|_|Ok(()),||verify_layout(root.path(),"0.1.2").map(|_|())).unwrap();
  assert_eq!(fs::read(root.path().join("app/yhcpower-desktop-rebuild.exe")).unwrap(),b"0.1.2");
  assert_eq!(fs::read(root.path().join("runtime/load-runtime/python.exe")).unwrap(),if changed{b"new-runtime".as_slice()}else{b"old-runtime".as_slice()});
  assert_eq!(fs::read(job.join("previous-app/yhcpower-desktop-rebuild.exe")).unwrap(),b"0.1.1");
 }
}
#[cfg(windows)] #[test]
fn portable_boot_worker_unknown_child_state_never_rolls_back_the_pair(){
 for ack in [Ok(false),Err("PORTABLE_BOOT_INVALID".into())]{
  let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","runtime");
  let job=root.path().join(".updates/job-unknown-child");fs::create_dir_all(&job).unwrap();fixture_pair(&job.join("application-stage"),"0.1.2","runtime");
  let error=switch_directories(root.path(),&job,false,|_|Ok(()),||worker_boot_observation(ack,||Err(std::io::Error::from_raw_os_error(6))).map(|_|())).unwrap_err();
  assert_eq!(fs::read(root.path().join("app/yhcpower-desktop-rebuild.exe")).unwrap(),b"0.1.2");
  assert_eq!(fs::read(job.join("previous-app/yhcpower-desktop-rebuild.exe")).unwrap(),b"0.1.1");
  assert!(error.starts_with("PORTABLE_RECOVERY_REQUIRED:"));assert!(error.contains("worker-child-status:os=Some(6)"));println!("unknown_child_diagnostic={error}");
  // The existing recovery entry converges only after no process owns the pair.
  let record=RecoveryRecord{protocol_version:1,job:"job-unknown-child".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:false,committed:false};
  recover_previous(root.path(),&record).unwrap();recover_previous(root.path(),&record).unwrap();verify_layout(root.path(),"0.1.1").unwrap();
 }
}
#[cfg(windows)] #[test]
fn portable_boot_launcher_spawn_failure_keeps_published_request_job(){
 let root=tempfile::tempdir().unwrap();let updates=root.path().join(".updates");fs::create_dir(&updates).unwrap();
 let job=tempfile::Builder::new().prefix("job-launch-").tempdir_in(&updates).unwrap();let job_path=job.path().to_owned();let request=updates.join("boot-request.json");fs::write(&request,b"published request").unwrap();
 let error=launcher_boot_after_request(root.path(),job,&request,"0.1.5",false,||std::process::Command::new(root.path().join("missing.exe")).spawn(),|child|child.try_wait()).unwrap_err();
 assert!(job_path.is_dir());assert_eq!(fs::read(&request).unwrap(),b"published request");
 let result:serde_json::Value=serde_json::from_slice(&fs::read(job_path.join("result.json")).unwrap()).unwrap();assert_eq!(result,json!({"version":"0.1.5","success":false,"error":error}));
 assert!(error.starts_with("PORTABLE_LAUNCH_FAILED:launcher-spawn:os=Some(2)"));println!("spawn_diagnostic={error}");
}
#[cfg(windows)] #[test]
fn portable_boot_launcher_unknown_status_keeps_job_available_to_the_ack_writer(){
 let root=tempfile::tempdir().unwrap();let updates=root.path().join(".updates");fs::create_dir(&updates).unwrap();
 let job=tempfile::Builder::new().prefix("job-launch-").tempdir_in(&updates).unwrap();let job_path=job.path().to_owned();let request=updates.join("boot-request.json");fs::write(&request,b"published request").unwrap();
 let error=launcher_boot_after_request(root.path(),job,&request,"0.1.5",false,||{use std::os::windows::process::CommandExt;std::process::Command::new(std::env::var_os("ComSpec").unwrap()).args(["/d","/c","exit","0"]).creation_flags(0x08000000).spawn()},|child|{child.wait().unwrap();Err(std::io::Error::from_raw_os_error(6))}).unwrap_err();
 assert!(job_path.is_dir());fs::write(job_path.join("boot-ready.json"),b"late ack").unwrap();assert_eq!(fs::read(&request).unwrap(),b"published request");
 let result:serde_json::Value=serde_json::from_slice(&fs::read(job_path.join("result.json")).unwrap()).unwrap();assert_eq!(result["success"],false);assert_eq!(result["error"],error);
 assert!(error.starts_with("PORTABLE_LAUNCH_FAILED:launcher-child-status:os=Some(6)"));println!("launcher_status_diagnostic={error}");
}
#[cfg(windows)] #[test]
fn portable_boot_launcher_early_child_exit_preserves_the_published_job(){
 let root=tempfile::tempdir().unwrap();let updates=root.path().join(".updates");fs::create_dir(&updates).unwrap();
 let job=tempfile::Builder::new().prefix("job-launch-").tempdir_in(&updates).unwrap();let job_path=job.path().to_owned();let request=updates.join("boot-request.json");fs::write(&request,b"published request").unwrap();
 let error=launcher_boot_after_request(root.path(),job,&request,"0.1.5",false,||{use std::os::windows::process::CommandExt;std::process::Command::new(std::env::var_os("ComSpec").unwrap()).args(["/d","/c","exit","7"]).creation_flags(0x08000000).spawn()},|child|child.wait().map(Some)).unwrap_err();
 assert!(job_path.is_dir());assert_eq!(fs::read(&request).unwrap(),b"published request");
 let result:serde_json::Value=serde_json::from_slice(&fs::read(job_path.join("result.json")).unwrap()).unwrap();assert_eq!(result["success"],false);assert_eq!(result["error"],error);
 assert!(error.starts_with("PORTABLE_LAUNCH_FAILED:launcher-child-exit:"));assert!(error.contains('7'));println!("exit_diagnostic={error}");
}
#[cfg(windows)] #[test]
fn portable_boot_worker_live_child_keeps_pair_and_confirmed_exit_allows_rollback(){
 use std::os::windows::process::CommandExt;
 for exited in [false,true]{
  let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","runtime");let job=root.path().join(".updates/job-child-state");fs::create_dir_all(&job).unwrap();fixture_pair(&job.join("application-stage"),"0.1.2","runtime");
  let mut command=std::process::Command::new(std::env::var_os("ComSpec").unwrap());command.creation_flags(0x08000000).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
  if exited{command.args(["/d","/c","exit","7"]);}else{command.args(["/d","/q"]).stdin(std::process::Stdio::piped());}
  let mut child=command.spawn().unwrap();if exited{child.wait().unwrap();}
  let error=switch_directories(root.path(),&job,false,|_|Ok(()),||worker_boot_observation(Err("PORTABLE_BOOT_INVALID".into()),||child.try_wait()).map(|_|())).unwrap_err();
  drop(child.stdin.take());child.wait().unwrap();
  if exited{assert_eq!(error,"PORTABLE_BOOT_INVALID");verify_layout(root.path(),"0.1.1").unwrap();assert!(!job.join("previous-app").exists());}
  else{assert_eq!(error,"PORTABLE_RECOVERY_REQUIRED:PORTABLE_BOOT_INVALID");verify_layout(root.path(),"0.1.2").unwrap();assert!(job.join("previous-app").is_dir());}
 }
 assert!(worker_boot_observation(Ok(true),||panic!("matched boot must not query status")).unwrap());
}
#[cfg(windows)] #[test]
fn portable_boot_launcher_matching_ack_completes_normal_cleanup(){
 use std::os::windows::process::CommandExt;
 let root=tempfile::tempdir().unwrap();let updates=root.path().join(".updates");fs::create_dir(&updates).unwrap();
 let job=tempfile::Builder::new().prefix("job-launch-").tempdir_in(&updates).unwrap();let job_path=job.path().to_owned();let request=updates.join("boot-request.json");fs::write(&request,b"published request").unwrap();fs::write(updates.join("pending.json"),b"pending").unwrap();
 launcher_boot_after_request(root.path(),job,&request,"0.1.5",true,||{let mut child=std::process::Command::new(std::env::var_os("ComSpec").unwrap()).args(["/d","/c","exit","0"]).creation_flags(0x08000000).spawn()?;fs::write(job_path.join("boot-ready.json"),serde_json::to_vec(&json!({"pid":child.id(),"version":"0.1.5"})).unwrap())?;child.wait()?;Ok(child)},|_|panic!("matched boot must complete without a status query")).unwrap();
 assert!(!job_path.exists());assert!(!request.exists());assert!(!updates.join("pending.json").exists());
}
#[cfg(windows)] #[test]
fn portable_boot_publication_refusal_keeps_old_ack_intact_then_publishes_after_normal_release(){
 use std::os::windows::fs::OpenOptionsExt;use std::io::Read;
 let root=tempfile::tempdir().unwrap();let job=root.path().join(".updates/job-boot-publication");fs::create_dir_all(&job).unwrap();
 fs::write(root.path().join(".updates/boot-request.json"),br#"{"job":"job-boot-publication","version":"0.1.7"}"#).unwrap();
 let ack=job.join("boot-ready.json");let old=br#"{"pid":1,"version":"0.1.7"}"#;
 fs::write(&ack,old).unwrap();
 let mut held=fs::OpenOptions::new().read(true).share_mode(3).open(&ack).unwrap();
 // The old in-place writer can mutate this open record. A refused atomic
 // replacement must instead leave the complete prior bytes untouched.
 let error=report_boot(root.path(),"0.1.7").unwrap_err();println!("atomic_publication_refusal={error}");
 assert_eq!(fs::read(&ack).unwrap(),old);
 let mut original=Vec::new();held.read_to_end(&mut original).unwrap();assert_eq!(original,old);drop(held);
 report_boot(root.path(),"0.1.7").unwrap();
 let published:serde_json::Value=serde_json::from_slice(&fs::read(&ack).unwrap()).unwrap();
 assert_eq!(published,json!({"pid":std::process::id(),"version":"0.1.7"}));
 assert!(read_boot_ready(&ack,std::process::id(),"0.1.7").unwrap());
}
#[cfg(windows)] #[test]
fn portable_boot_cleanup_refuses_locked_pending_and_preserves_request(){
 use std::os::windows::fs::OpenOptionsExt;
 let root=tempfile::tempdir().unwrap();let updates=root.path().join(".updates");fs::create_dir(&updates).unwrap();
 let pending=updates.join("pending.json");let request=updates.join("boot-request.json");
 fs::write(&pending,b"existing recovery record").unwrap();fs::write(&request,b"matching boot request").unwrap();
 let held=fs::OpenOptions::new().read(true).share_mode(1).open(&pending).unwrap();
 let error=fs::remove_file(&pending).unwrap_err();println!("pending_delete_probe raw_os_error={:?} kind={:?}",error.raw_os_error(),error.kind());
 let diagnostic=complete_launch_boot(root.path(),&request,true).unwrap_err();println!("cleanup_diagnostic={diagnostic}");assert!(diagnostic.starts_with("PORTABLE_BOOT_CLEANUP_FAILED:pending.json:os=Some(32)"));
 assert_eq!(fs::read(&pending).unwrap(),b"existing recovery record");assert_eq!(fs::read(&request).unwrap(),b"matching boot request");
 drop(held);complete_launch_boot(root.path(),&request,true).unwrap();assert!(!pending.exists());assert!(!request.exists());complete_launch_boot(root.path(),&request,true).unwrap();
}
#[cfg(windows)] #[test]
fn portable_boot_read_refuses_existing_unreadable_ack_without_treating_it_as_absent(){
 use std::os::windows::fs::OpenOptionsExt;
 let root=tempfile::tempdir().unwrap();let ack=root.path().join("boot-ready.json");fs::write(&ack,br#"{"pid":42,"version":"0.1.7"}"#).unwrap();
 let held=fs::OpenOptions::new().read(true).share_mode(0).open(&ack).unwrap();
 let error=fs::read(&ack).unwrap_err();println!("ack_read_probe raw_os_error={:?} kind={:?}",error.raw_os_error(),error.kind());
 let diagnostic=read_boot_ready(&ack,42,"0.1.7").unwrap_err();println!("read_diagnostic={diagnostic}");assert!(diagnostic.starts_with("PORTABLE_BOOT_READ_FAILED:boot-ready.json:os=Some(32)"));drop(held);
 assert!(!read_boot_ready(&root.path().join("missing.json"),42,"0.1.7").unwrap());
 for(pid,version,want)in [(43,"0.1.7",false),(42,"0.1.8",false),(42,"0.1.7",true)]{assert_eq!(read_boot_ready(&ack,pid,version).unwrap(),want);}
 fs::write(&ack,b"{\"pid\":").unwrap();assert!(read_boot_ready(&ack,42,"0.1.7").is_err());
}
#[test]
fn portable_boot_live_update_failure_preserves_current_and_previous_pair_for_recovery(){
 let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","runtime");
 let job=root.path().join(".updates/job-live-boot");fs::create_dir_all(&job).unwrap();fixture_pair(&job.join("application-stage"),"0.1.2","runtime");
 let diagnostic="PORTABLE_RECOVERY_REQUIRED:PORTABLE_BOOT_CLEANUP_FAILED:boot-request.json:os=Some(32)";
 assert_eq!(switch_directories(root.path(),&job,false,|_|Ok(()),||Err(diagnostic.into())).unwrap_err(),diagnostic);
 verify_layout(root.path(),"0.1.2").unwrap();
 assert_eq!(fs::read(job.join("previous-app/yhcpower-desktop-rebuild.exe")).unwrap(),b"0.1.1");
}
#[cfg(windows)] #[test]
fn portable_unlocked_check_refuses_busy_files_without_moving_the_pair(){
 use std::os::windows::fs::OpenOptionsExt;
 let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
 let current=verify_layout(root.path(),"0.1.1").unwrap();
 let occupied=fs::OpenOptions::new().read(true).share_mode(1).open(root.path().join("app/yhcpower-desktop-rebuild.exe")).unwrap();
 let started=std::time::Instant::now();
 assert_eq!(wait_unlocked(root.path(),&current,None).unwrap_err(),"PORTABLE_CHILD_FILES_BUSY");
 assert!(started.elapsed()>=std::time::Duration::from_secs(60));
 assert!(started.elapsed()<std::time::Duration::from_secs(75));
 verify_layout(root.path(),"0.1.1").unwrap();drop(occupied);
}
#[cfg(windows)] #[test]
fn portable_external_occupancy_after_ready_refuses_switch_and_keeps_recoverable_old_pair(){
 use std::os::windows::fs::OpenOptionsExt;
 let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
 let job=root.path().join(".updates/job-late-occupancy");fs::create_dir_all(&job).unwrap();
 fixture_pair(&job.join("application-stage"),"0.1.2","old-runtime");
 let current=verify_layout(root.path(),"0.1.1").unwrap();
 wait_unlocked(root.path(),&current,None).unwrap();
 let occupied=fs::OpenOptions::new().read(true).share_mode(1).open(root.path().join("app/yhcpower-desktop-rebuild.exe")).unwrap();
 assert_eq!(switch_directories(root.path(),&job,false,|_|Ok(()),||Ok(())).unwrap_err(),"PORTABLE_RENAME_FAILED");
 verify_layout(root.path(),"0.1.1").unwrap();
 assert!(job.join("application-stage/app/manifest.json").exists());
 assert!(!job.join("previous-app").exists());drop(occupied);
 let record=RecoveryRecord{protocol_version:1,job:"job-late-occupancy".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:false,committed:false};
 recover_previous(root.path(),&record).unwrap();recover_previous(root.path(),&record).unwrap();
 verify_layout(root.path(),"0.1.1").unwrap();
}
#[test]
fn portable_original_entry_recovers_interrupted_pair_idempotently_without_user_data_changes(){
 for stage in 1..=4 {
  let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
  let job=root.path().join(".updates/job-fixture");fs::create_dir_all(&job).unwrap();
  fixture_pair(&job.join("next"),"0.1.2","new-runtime");
  for(path,bytes)in [("brand/config.json",b"brand".as_slice()),("data/project.sqlite3",b"existing-database")]{let p=root.path().join(path);fs::create_dir_all(p.parent().unwrap()).unwrap();fs::write(p,bytes).unwrap();}
  fs::rename(root.path().join("app"),job.join("previous-app")).unwrap();
  if stage>=2{fs::rename(root.path().join("runtime"),job.join("previous-runtime")).unwrap();}
  if stage>=3{fs::rename(job.join("next/app"),root.path().join("app")).unwrap();}
  if stage>=4{fs::rename(job.join("next/runtime"),root.path().join("runtime")).unwrap();}
  let record=RecoveryRecord{protocol_version:1,job:"job-fixture".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:true,committed:false};
  recover_previous(root.path(),&record).unwrap();recover_previous(root.path(),&record).unwrap();verify_layout(root.path(),"0.1.1").unwrap();
  assert_eq!(fs::read(root.path().join("data/project.sqlite3")).unwrap(),b"existing-database");assert_eq!(fs::read(root.path().join("brand/config.json")).unwrap(),b"brand");
 }
}
#[cfg(windows)] #[test]
fn portable_double_launch_and_worker_lock_cannot_open_a_second_writer(){
 let root=tempfile::tempdir().unwrap();let app=application_lease(root.path()).unwrap();assert!(application_lease(root.path()).is_err());
 let worker=worker_lease(root.path()).unwrap();assert!(worker_lease(root.path()).is_err());drop(worker);drop(app);
 assert!(application_lease(root.path()).is_ok());assert!(worker_lease(root.path()).is_ok());
}

#[test]
fn portable_prunes_only_owned_previous_assets_and_refuses_unknown_files(){
 let root=tempfile::tempdir().unwrap();let job=root.path().join(".updates/job-previous");fs::create_dir_all(&job).unwrap();
 fixture_pair(&job.join("fixture"),"0.1.1","old-runtime");
 fs::rename(job.join("fixture/app"),job.join("previous-app")).unwrap();fs::rename(job.join("fixture/runtime"),job.join("previous-runtime")).unwrap();fs::remove_dir(job.join("fixture")).unwrap();
 fs::write(job.join("result.json"),br#"{"version":"0.1.2","success":true,"error":null}"#).unwrap();
 let record=RecoveryRecord{protocol_version:1,job:"job-previous".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:true,committed:true};
 fs::write(job.join("unknown-user.sqlite3"),b"must preserve").unwrap();
 assert!(prune_previous_job(root.path(),&record).is_err());assert!(job.join("unknown-user.sqlite3").exists());assert!(job.join("previous-app/manifest.json").exists());
 fs::remove_file(job.join("unknown-user.sqlite3")).unwrap();prune_previous_job(root.path(),&record).unwrap();assert!(!job.exists());
}

#[test] #[ignore="requires explicit local signing-tool fixture, no private key in tests"]
fn portable_official_cli_signature_and_corruption(){
 let root=std::path::PathBuf::from(std::env::var_os("U40_SIGNING_FIXTURE_ROOT").expect("explicit fixture root"));
 let key=fs::read_to_string(root.join("u40-signature-public-key.txt")).unwrap();let signature=fs::read_to_string(root.join("u40-signature-fixture.txt.sig")).unwrap();
 let file=root.join("u40-signature-fixture.txt");verify_signature(&file,key.trim(),signature.trim()).unwrap();
 let altered=tempfile::tempdir().unwrap();let mut bytes=fs::read(file).unwrap();bytes[0]^=1;let path=altered.path().join("altered.txt");fs::write(&path,bytes).unwrap();
 assert!(verify_signature(&path,key.trim(),signature.trim()).is_err());
}

fn retirement_fixture(root:&std::path::Path)->(std::path::PathBuf,RecoveryRecord){
 let job=root.join(".updates/job-retire-review");fs::create_dir_all(&job).unwrap();
 fixture_pair(&job.join("application-stage"),"0.1.2","runtime");
 fs::rename(job.join("application-stage/runtime"),job.join("runtime-stage-tmp")).unwrap();
 fs::create_dir(job.join("runtime-stage")).unwrap();fs::rename(job.join("runtime-stage-tmp"),job.join("runtime-stage/runtime")).unwrap();
 fs::write(job.join("result.json"),br#"{"version":"0.1.2","success":true,"error":null}"#).unwrap();
 (job,RecoveryRecord{protocol_version:1,job:"job-retire-review".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:true,committed:true})
}
#[test]
fn portable_retirement_preserves_unknown_stage_siblings(){
 for wrapper in ["application-stage","runtime-stage"]{
  let root=tempfile::tempdir().unwrap();let(job,record)=retirement_fixture(root.path());
  let unknown=job.join(wrapper).join("user.sqlite3");fs::write(&unknown,b"personal bytes").unwrap();
  assert!(prune_previous_job(root.path(),&record).is_err(),"must refuse {wrapper} unknown asset");
  assert_eq!(fs::read(unknown).unwrap(),b"personal bytes");
 }
}
#[test]
fn portable_retirement_resumes_after_owned_payload_was_partially_removed(){
 let root=tempfile::tempdir().unwrap();let(job,record)=retirement_fixture(root.path());
 fs::remove_file(job.join("application-stage/app/yhcpower-desktop-rebuild.exe")).unwrap();
 prune_previous_job(root.path(),&record).unwrap();assert!(!job.exists());
 prune_previous_job(root.path(),&record).unwrap();
}
#[test]
fn portable_retirement_resumes_after_job_removed_before_record_cleanup(){
 let root=tempfile::tempdir().unwrap();let(job,record)=retirement_fixture(root.path());
 prune_previous_job(root.path(),&record).unwrap();assert!(!job.exists());
 prune_previous_job(root.path(),&record).unwrap();
}

fn fixture_archive(directory:&std::path::Path,kind:&str,archive:&std::path::Path){
 use zip::{ZipWriter,write::SimpleFileOptions};use std::io::Write;
 let(manifest,_)=read_manifest(&directory.join(kind).join("manifest.json")).unwrap();
 let mut zip=ZipWriter::new(fs::File::create(archive).unwrap());
 for path in std::iter::once(format!("{kind}/manifest.json")).chain(manifest.files.iter().map(|f|f.path.clone())){
  zip.start_file(&path,SimpleFileOptions::default()).unwrap();zip.write_all(&fs::read(directory.join(path)).unwrap()).unwrap();
 }
 zip.finish().unwrap();
}
#[cfg(windows)] #[test]
fn portable_signed_binding_rejects_payload_and_manifest_changes_during_wait(){
 for kind in ["app","runtime"]{
  let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
  let(job,_)=retirement_fixture(root.path());
  let app_zip=job.join("application.zip");let runtime_zip=job.join("runtime.zip");
  fixture_archive(&job.join("application-stage"),"app",&app_zip);fixture_archive(&job.join("runtime-stage"),"runtime",&runtime_zip);
  let(_,runtime_id)=read_manifest(&job.join("runtime-stage/runtime/manifest.json")).unwrap();
  validate_staged_archive(&app_zip,&job.join("application-stage"),"app",Some("0.1.2")).unwrap();
  validate_staged_archive(&runtime_zip,&job.join("runtime-stage"),"runtime",None).unwrap();
  let result=switch_directories(root.path(),&job,true,|step|{
   if step=="backup-app"{
    let component=job.join(if kind=="app"{"application-stage/app"}else{"runtime-stage/runtime"});
    let(mut altered,_)=read_manifest(&component.join("manifest.json")).unwrap();let prefix=format!("{kind}/");
    let file=&mut altered.files[0];let target=component.join(file.path.strip_prefix(&prefix).unwrap());
    fs::write(&target,b"tampered").unwrap();file.size_bytes=8;file.sha256=hash_file(&target).unwrap();
    let bytes=serde_json::to_vec(&altered).unwrap();fs::write(component.join("manifest.json"),&bytes).unwrap();
    if kind=="runtime"{let path=job.join("application-stage/app/manifest.json");let(mut app,_)=read_manifest(&path).unwrap();app.runtime_id=Some(digest(&bytes));fs::write(path,serde_json::to_vec(&app).unwrap()).unwrap();}
   }Ok(())
  },||pin_update_layout(root.path(),&app_zip,Some(&runtime_zip),"0.1.2",&runtime_id).map(|_|()));
  assert!(result.is_err(),"must not execute unsigned changed {kind} bytes");
  verify_layout(root.path(),"0.1.1").unwrap();
 }
}

#[cfg(windows)] #[test]
fn portable_execution_pins_protect_trusted_bytes_until_boot_without_locking_data(){
 let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.2","runtime");
 let zip=root.path().join("application.zip");fixture_archive(root.path(),"app",&zip);
 let(_,runtime_id)=read_manifest(&root.path().join("runtime/manifest.json")).unwrap();
 fs::create_dir(root.path().join("data")).unwrap();fs::write(root.path().join("data/test-draft.json"),b"before").unwrap();
 let pins=pin_update_layout(root.path(),&zip,None,"0.1.2",&runtime_id).unwrap();
 for file in ["app/yhcpower-desktop-rebuild.exe","app/manifest.json","runtime/webview2/msedgewebview2.exe","runtime/manifest.json"]{
  assert!(fs::write(root.path().join(file),b"changed").is_err(),"write must be denied: {file}");
  assert!(fs::remove_file(root.path().join(file)).is_err(),"replacement must be denied: {file}");
 }
 assert!(fs::rename(root.path().join("app"),root.path().join("other-app")).is_err());
 fs::write(root.path().join("data/test-draft.json"),b"after").unwrap();
 assert_eq!(fs::read(root.path().join("data/test-draft.json")).unwrap(),b"after");
 drop(pins);fs::write(root.path().join("app/yhcpower-desktop-rebuild.exe"),b"after guard release").unwrap();
}
#[test]
fn portable_retirement_keeps_unknown_empty_nested_directories(){
 let root=tempfile::tempdir().unwrap();let(job,record)=retirement_fixture(root.path());
 let unknown=job.join("application-stage/app/personal-folder");fs::create_dir(&unknown).unwrap();
 assert!(prune_previous_job(root.path(),&record).is_err());assert!(unknown.is_dir());
 assert!(job.join("application-stage/app/yhcpower-desktop-rebuild.exe").is_file());
}
#[test]
fn portable_retirement_resumes_after_manifest_and_completion_marker_windows(){
 for empty_job in [false,true]{
  let root=tempfile::tempdir().unwrap();let job=root.path().join(".updates/job-empty-window");fs::create_dir_all(&job).unwrap();
  if !empty_job{fs::create_dir_all(job.join("application-stage/app")).unwrap();fs::write(job.join("result.json"),br#"{"version":"0.1.2","success":true}"#).unwrap();}
  let record=RecoveryRecord{protocol_version:1,job:"job-empty-window".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:false,committed:true};
  prune_previous_job(root.path(),&record).unwrap();prune_previous_job(root.path(),&record).unwrap();assert!(!job.exists());
 }
}

#[test]
fn portable_recovery_can_resume_after_its_own_app_restore_was_interrupted(){
 let root=tempfile::tempdir().unwrap();fixture_pair(root.path(),"0.1.1","old-runtime");
 let job=root.path().join(".updates/job-recovery");fs::create_dir_all(&job).unwrap();
 fixture_pair(&job.join("next"),"0.1.2","new-runtime");
 fs::rename(root.path().join("runtime"),job.join("previous-runtime")).unwrap();
 fs::rename(job.join("next/runtime"),root.path().join("runtime")).unwrap();
 let record=RecoveryRecord{protocol_version:1,job:"job-recovery".into(),current_version:"0.1.1".into(),target_version:"0.1.2".into(),runtime_changed:true,committed:false};
 recover_previous(root.path(),&record).unwrap();verify_layout(root.path(),"0.1.1").unwrap();
}

#[test] #[ignore="requires an explicitly built signed portable release, no production entry changes"]
fn portable_actual_release_signatures_and_extracted_pair(){
 let directory=std::path::PathBuf::from(std::env::var_os("U40_PORTABLE_RELEASE_ROOT").expect("explicit release root"));
 let key=fs::read_to_string(std::env::var_os("U40_PUBLIC_KEY_FILE").expect("explicit public key path")).unwrap();
 let release:ReleaseMetadata=serde_json::from_slice(&fs::read(directory.join("metadata.json")).unwrap()).unwrap();
 validate_release(&release,"0.1.0").unwrap();
 let extracted=tempfile::Builder::new().prefix("u40-verified-release-").tempdir_in(directory.parent().unwrap()).unwrap();
 let application=directory.join("application.zip");
 let _app=hold_verified_artifact(&application,&release.application,key.trim()).unwrap();
 let app=extract_verified_zip(&application,&extracted.path().join("app-stage"),"app",Some(&release.version)).unwrap();
 assert_eq!(app.runtime_id.as_deref(),Some(release.runtime.id.as_str()));
 let runtime=directory.join("runtime.zip");
 let _runtime=hold_verified_artifact(&runtime,&release.runtime.artifact(),key.trim()).unwrap();
 extract_verified_zip(&runtime,&extracted.path().join("runtime-stage"),"runtime",None).unwrap();
 fs::rename(extracted.path().join("app-stage/app"),extracted.path().join("app")).unwrap();
 fs::rename(extracted.path().join("runtime-stage/runtime"),extracted.path().join("runtime")).unwrap();
 verify_layout(extracted.path(),&release.version).unwrap();
 let evidence:serde_json::Value=serde_json::from_slice(&fs::read(directory.join("release-evidence.json")).unwrap()).unwrap();
 let full=directory.join("源和储-免安装.zip");
 assert_eq!(hash_file(&full).unwrap(),evidence["fullSha256"].as_str().unwrap());
 verify_signature(&full,key.trim(),evidence["fullSignature"].as_str().unwrap()).unwrap();
 // Read every shipped ZIP entry without executing or writing it. Reject extra
 // assets and compare its exact uncompressed bytes to the reviewed layout.
 let mut zip=zip::ZipArchive::new(fs::File::open(full).unwrap()).unwrap();
 let mut names=std::collections::BTreeSet::new();let mut total=0u64;
 use std::io::Read;use sha2::Digest;
 for index in 0..zip.len(){
  let mut entry=zip.by_index(index).unwrap();
  let name=entry.name().trim_end_matches('/').to_string();safe_member(&name).unwrap();
  if entry.is_dir(){continue;}
  assert!(names.insert(name.clone()));total+=entry.size();assert!(total<=MAX_EXPANDED_BYTES);
  let original=directory.join("portable").join(&name);assert!(no_link(&original).unwrap().is_file());
  assert_eq!(entry.size(),fs::metadata(&original).unwrap().len());
  let mut hash=sha2::Sha256::new();let mut buffer=[0u8;65536];
  loop{let n=entry.read(&mut buffer).unwrap();if n==0{break;}hash.update(&buffer[..n]);}
  assert_eq!(format!("{:x}",hash.finalize()),hash_file(&original).unwrap(),"{name}");
 }
 assert!(names.contains("启动源和储.cmd"));assert!(names.contains("brand/config.json"));assert!(names.contains("data/local-profile.json"));
 assert!(!names.iter().any(|n|n.ends_with(".sqlite3")||n.ends_with(".key")));
 assert_eq!(session_directory(&directory.join("portable")).unwrap(),std::path::PathBuf::from("C:/example/desktop-business-2a3f64-20261005/loopback-session-cn"));
}

#[test] #[ignore="explicit local release timing diagnostic only"]
fn portable_actual_startup_validation_timing(){
 let directory=std::path::PathBuf::from(std::env::var_os("U40_PORTABLE_RELEASE_ROOT").expect("explicit release root"));
 let (app,_)=read_manifest(&directory.join("portable/app/manifest.json")).unwrap();
 let started=std::time::Instant::now();verify_layout(&directory.join("portable"),&app.version).unwrap();
 println!("actual_full_layout_validation_ms={}",started.elapsed().as_millis());
 // Local diagnostic budget, ignored in ordinary CI: leave most of the fixed
 // boot-ack interval for WebView/window startup instead of debug crypto loops.
 assert!(started.elapsed()<std::time::Duration::from_secs(5),"local startup verification exceeds its five-second diagnostic budget");
}
