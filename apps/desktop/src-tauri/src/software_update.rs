//! Signed portable software updates; no business data writes.
use std::{path::PathBuf,sync::{Arc,Mutex,OnceLock},time::{Duration,SystemTime,UNIX_EPOCH}};
use serde::{Serialize,Deserialize};
use serde_json::{json,Value};
use tauri::Manager;
use crate::{site,site_software_update,green_software_update::{self, GreenRelease}, portable::{self,ReleaseMetadata,Artifact}};
const ENDPOINT:&str="http://127.0.0.1:18205/desktop-updates/local-cn/latest.json";

#[derive(Default)]pub(crate) struct ActivityGate(Mutex<(usize,bool)>);
pub(crate) struct Operation<'a>(&'a ActivityGate);
pub(crate) struct Installation<'a>(&'a ActivityGate);
impl ActivityGate {
 fn enter(&self)->Result<Operation<'_>,String>{let mut s=self.0.lock().map_err(|_|"SOFTWARE_BUSY")?;if s.1{return Err("SOFTWARE_INSTALLING".into());}s.0+=1;Ok(Operation(self))}
 fn install(&self)->Result<Installation<'_>,String>{let mut s=self.0.lock().map_err(|_|"SOFTWARE_BUSY")?;if s.1||s.0>0{return Err("SOFTWARE_ACTIVE_OPERATION".into());}s.1=true;Ok(Installation(self))}
}
impl Drop for Operation<'_>{fn drop(&mut self){if let Ok(mut s)=self.0.0.lock(){s.0-=1;}}}
impl Drop for Installation<'_>{fn drop(&mut self){if let Ok(mut s)=self.0.0.lock(){s.1=false;}}}
fn gate()->&'static ActivityGate{static GATE:OnceLock<ActivityGate>=OnceLock::new();GATE.get_or_init(ActivityGate::default)}
pub(crate) fn enter_operation()->Result<Operation<'static>,String>{gate().enter()}
#[derive(Clone,Serialize)]#[serde(rename_all="camelCase")]
pub(crate) struct Candidate {id:String,current_version:String,version:String,notes:String,size_bytes:u64}
struct VerifiedDownload {job:tempfile::TempDir,runtime_changed:bool}
#[derive(Clone,PartialEq)]
enum UpdateRelease { Local(ReleaseMetadata), Green(GreenRelease), Site(site_software_update::Release) }
#[derive(Default)]struct Pending{candidate:Option<Candidate>,release:Option<UpdateRelease>,verified:Option<VerifiedDownload>}
pub(crate) struct GreenApplicationLease { pub(crate) _lease: std::fs::File }
#[derive(Default)]pub(crate) struct SoftwareUpdates {pending:Mutex<Pending>,flight:tauri::async_runtime::Mutex<()>}
#[derive(Serialize,Deserialize)]#[serde(rename_all="camelCase")]
struct CheckState {current_version:String,last_successful_check_ms:Option<u64>}
#[derive(Clone,Serialize)]#[serde(rename_all="camelCase")]
pub(crate) struct Progress {downloaded_bytes:u64,total_bytes:u64}
fn version(app:&tauri::AppHandle)->String{option_env!("YHC_SOFTWARE_RELEASE_VERSION").map(str::to_owned).unwrap_or_else(||app.package_info().version.to_string())}
fn state_path(app:&tauri::AppHandle)->Result<PathBuf,String>{
 Ok(match portable::current_root()?{Some(root)=>root.join("data/software-update-state.json"),None=>app.path().app_local_data_dir().map_err(|_|"SOFTWARE_STATE_PATH_INVALID")?.join("software-update-state.json")})
}
fn require_channel()->Result<(),String>{
 if green_software_update::channel().is_some() || cfg!(windows)&&site::current().is_some() || cfg!(all(windows,target_arch="x86_64",feature="loopback-acceptance"))&&option_env!("YHC_LOOPBACK_ENVIRONMENT")==Some("local")&&option_env!("YHC_DESKTOP_COUNTRY")==Some("CN"){Ok(())}else{Err("SOFTWARE_CHANNEL_REFUSED".into())}
}
fn require_epoch(app:&tauri::AppHandle,epoch:u64)->Result<(),String>{require_channel()?;app.state::<Arc<crate::loopback_access::LoopbackAccess>>().require_software_epoch(epoch)}
fn read_state(app:&tauri::AppHandle)->Result<CheckState,String>{
 let path=state_path(app)?;
 let last=if path.exists(){portable::no_link_chain(&path)?;if portable::no_link(&path)?.len()>4096{return Err("SOFTWARE_STATE_INVALID".into());}let raw:CheckState=serde_json::from_slice(&std::fs::read(&path).map_err(|_|"SOFTWARE_STATE_READ_FAILED")?).map_err(|_|"SOFTWARE_STATE_INVALID")?;raw.last_successful_check_ms}else{None};
 Ok(CheckState{current_version:version(app),last_successful_check_ms:last})
}
fn write_state(app:&tauri::AppHandle,at:u64)->Result<(),String>{
 let path=state_path(app)?;let parent=path.parent().ok_or("SOFTWARE_STATE_PATH_INVALID")?;
 std::fs::create_dir_all(parent).map_err(|_|"SOFTWARE_STATE_WRITE_FAILED")?;portable::no_link_chain(parent)?;
 let bytes=serde_json::to_vec(&CheckState{current_version:version(app),last_successful_check_ms:Some(at)}).map_err(|_|"SOFTWARE_STATE_INVALID")?;
 let mut file=tempfile::NamedTempFile::new_in(parent).map_err(|_|"SOFTWARE_STATE_WRITE_FAILED")?;
 use std::io::Write;file.write_all(&bytes).and_then(|_|file.as_file().sync_all()).map_err(|_|"SOFTWARE_STATE_WRITE_FAILED")?;
 file.persist(path).map_err(|_|"SOFTWARE_STATE_WRITE_FAILED")?;Ok(())
}
fn client()->Result<reqwest::Client,String>{reqwest::Client::builder().no_proxy().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(30)).redirect(reqwest::redirect::Policy::none()).build().map_err(|_|"SOFTWARE_NETWORK_FAILED".into())}
fn green_check_request(http: &reqwest::Client, origin: &str, digest: &str) -> Result<reqwest::RequestBuilder, String> {
    if !portable::valid_hash(digest) {
        return Err("SOFTWARE_RESOURCE_REVISION_MISMATCH".into());
    }
    Ok(http.get(format!("{origin}/latest.json")).header("X-YHCPower-Resource-Manifest", digest))
}
fn root()->Result<PathBuf,String>{portable::current_root()?.ok_or_else(||"SOFTWARE_PORTABLE_LAYOUT_REQUIRED".into())}
fn runtime_id(root:&std::path::Path)->Result<String,String>{Ok(portable::read_manifest(&root.join("runtime/manifest.json"))?.1)}
fn public_key()->Result<&'static str,String>{option_env!("YHC_SOFTWARE_UPDATER_PUBKEY").filter(|s|!s.is_empty()).ok_or_else(||"SOFTWARE_CHANNEL_NOT_CONFIGURED".into())}

/// Needs no sign-in: the notice is shown right after the start.
#[tauri::command]
pub(crate) async fn read_update_notice(app: tauri::AppHandle) -> Result<Value, String> {
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>()
        .ok_or("SOFTWARE_CHANNEL_REFUSED")?.inner().clone();
    let mut answer = access.read_update_notice().await?;
    Ok(json!({"currentVersion": version(&app), "notice": answer["notice"].take()}))
}
/// The address is fixed by the build, never given by the page.
#[tauri::command]
pub(crate) fn open_desktop_download_page() -> Result<(), String> {
    let profile = crate::loopback_access::Profile::compiled()?;
    if !cfg!(windows) || !profile.is_product_https() {
        return Err("SOFTWARE_CHANNEL_REFUSED".into());
    }
    std::process::Command::new("explorer.exe").arg(format!("{}/download", profile.origin))
        .spawn().map(|_| ()).map_err(|_| "SOFTWARE_BROWSER_OPEN_FAILED".into())
}
#[tauri::command]
pub(crate) fn read_software_update_state(app:tauri::AppHandle,state:tauri::State<'_,SoftwareUpdates>,session_epoch:u64)->Result<Value,String>{require_epoch(&app,session_epoch)?;
 // What the last update left behind, unless one is waiting for its restart.
 if site::edition()&&state.flight.try_lock().is_ok()&&state.pending.lock().is_ok_and(|p|p.verified.is_none()){if let Ok(folder)=site_updates(&app){site_software_update::clean(&folder);}}
 serde_json::to_value(read_state(&app)?).map_err(|_|"SOFTWARE_STATE_INVALID".into())}
#[tauri::command]
pub(crate) async fn check_software_updates(app:tauri::AppHandle,state:tauri::State<'_,SoftwareUpdates>,session_epoch:u64)->Result<Value,String>{
 require_epoch(&app,session_epoch)?;let _flight=state.flight.try_lock().map_err(|_|"SOFTWARE_BUSY")?;
 if let Some(site)=site::current(){return check_site(&app,&state,session_epoch,site.origin).await;}
 public_key()?;
 let green=green_software_update::channel();
 let http=client()?;
 let request=match green {
    Some((_,origin))=>green_check_request(&http,origin,option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256").unwrap_or_default())?,
    None=>http.get(ENDPOINT),
 };
 let response=request.timeout(Duration::from_secs(20)).send().await.map_err(|_|"SOFTWARE_CHECK_FAILED")?;
 let current=version(&app);
 if green.is_some()&&response.status()==reqwest::StatusCode::NO_CONTENT{
  return finish_check(&app,&state,session_epoch,current,None,None);
 }
 if response.status()!=reqwest::StatusCode::OK{return Err("SOFTWARE_CHECK_FAILED".into());}
 let mut response=response;
 if response.content_length().is_some_and(|n|n>65536){return Err("SOFTWARE_METADATA_TOO_LARGE".into());}
 let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"SOFTWARE_CHECK_FAILED")?{require_epoch(&app,session_epoch)?;if bytes.len()+chunk.len()>65536{return Err("SOFTWARE_METADATA_TOO_LARGE".into());}bytes.extend_from_slice(&chunk);}
 let (release,newer,target,notes,size)=if green.is_some(){
  let release:GreenRelease=serde_json::from_slice(&bytes).map_err(|_|"SOFTWARE_METADATA_INVALID")?;
  let (newer,target,notes,size)=(green_software_update::validate(&release,&current)?,release.version.clone(),release.notes.clone(),release.application.size_bytes);
  (UpdateRelease::Green(release),newer,target,notes,size)
 }else{
  let release:ReleaseMetadata=serde_json::from_slice(&bytes).map_err(|_|"SOFTWARE_METADATA_INVALID")?;
  let (newer,target,notes,size)=(portable::validate_release(&release,&current)?,release.version.clone(),release.notes.clone(),release.download_size(&runtime_id(&root()?)?));
  (UpdateRelease::Local(release),newer,target,notes,size)
 };
 let candidate=if newer{
  let pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
  let id=pending.candidate.as_ref().filter(|_|pending.release.as_ref()==Some(&release)).map(|c|c.id.clone()).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
  Some(Candidate{id,current_version:current.clone(),version:target,notes,size_bytes:size})
 }else{None};
 finish_check(&app,&state,session_epoch,current,candidate,Some(release))
}
fn site_updates(app:&tauri::AppHandle)->Result<PathBuf,String>{
 site_software_update::updates_folder(&app.path().app_local_data_dir().map_err(|_|"SOFTWARE_STAGE_UNAVAILABLE")?)
}
async fn check_site(app:&tauri::AppHandle,state:&SoftwareUpdates,session_epoch:u64,origin:&str)->Result<Value,String>{
 let mut response=client()?.get(format!("{origin}{}{}",site_software_update::PATH,site_software_update::FORM)).timeout(Duration::from_secs(20)).send().await.map_err(|_|"SOFTWARE_CHECK_FAILED")?;
 let current=version(app);
 // A website that does not hand out installers this way yet.
 if response.status()==reqwest::StatusCode::NOT_FOUND{return finish_check(app,state,session_epoch,current,None,None);}
 if response.status()!=reqwest::StatusCode::OK{return Err("SOFTWARE_CHECK_FAILED".into());}
 let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"SOFTWARE_CHECK_FAILED")?{if bytes.len()+chunk.len()>site_software_update::LIST_LIMIT{return Err("SOFTWARE_METADATA_TOO_LARGE".into());}bytes.extend_from_slice(&chunk);}
 let release:site_software_update::Release=serde_json::from_slice(&bytes).map_err(|_|"SOFTWARE_METADATA_INVALID")?;
 let Some(target)=release.newer(&current)? else{return finish_check(app,state,session_epoch,current,None,None);};
 let held={let pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;pending.candidate.clone().filter(|_|pending.release.as_ref()==Some(&UpdateRelease::Site(release.clone())))};
 let candidate=match held{Some(candidate)=>candidate,None=>{
  let (listed,root)=(release.clone(),green_software_update::root()?);
  let size=tauri::async_runtime::spawn_blocking(move||site_software_update::Plan::new(listed,&root,true).map(|plan|plan.download_size())).await.map_err(|_|"SOFTWARE_CHECK_FAILED")??;
  Candidate{id:uuid::Uuid::new_v4().to_string(),current_version:current.clone(),version:target,notes:String::new(),size_bytes:size}
 }};
 finish_check(app,state,session_epoch,current,Some(candidate),Some(UpdateRelease::Site(release)))
}
async fn download_site(app:&tauri::AppHandle,epoch:u64,release:site_software_update::Release,progress:&tauri::ipc::Channel<Progress>)->Result<tempfile::TempDir,String>{
 // A difference that does not fit costs one more download, never the update.
 match download_site_files(app,epoch,release.clone(),progress,true).await{
  Err(error) if error=="SOFTWARE_PATCH_REFUSED"=>download_site_files(app,epoch,release,progress,false).await,
  result=>result,
 }
}
async fn download_site_files(app:&tauri::AppHandle,epoch:u64,release:site_software_update::Release,progress:&tauri::ipc::Channel<Progress>,patches:bool)->Result<tempfile::TempDir,String>{
 let origin=site::current().ok_or("SOFTWARE_CHANNEL_REFUSED")?.origin;
 let (updates,root)=(site_updates(app)?,green_software_update::root()?);
 site_software_update::clean(&updates);
 let plan=tauri::async_runtime::spawn_blocking(move||site_software_update::Plan::new(release,&root,patches)).await.map_err(|_|"SOFTWARE_VERIFY_FAILED")??;
 plan.check_space(&updates)?;
 let job=tempfile::Builder::new().prefix("job-").tempdir_in(&updates).map_err(|_|"SOFTWARE_STAGE_UNAVAILABLE")?;
 let (mut received,total)=(0u64,plan.download_size());
 for artifact in plan.downloads(origin){download_artifact(app,epoch,&artifact,&job.path().join(&artifact.sha256),&mut received,total,progress).await?;}
 tauri::async_runtime::spawn_blocking(move||match plan.assemble(job.path()){
  Err(_) if plan.uses_patches()=>Err("SOFTWARE_PATCH_REFUSED".into()),
  result=>result.map(|_|job),
 }).await.map_err(|_|"SOFTWARE_VERIFY_FAILED")?
}
fn finish_check(app:&tauri::AppHandle,state:&SoftwareUpdates,session_epoch:u64,current:String,candidate:Option<Candidate>,release:Option<UpdateRelease>)->Result<Value,String>{
 require_epoch(&app,session_epoch)?;
 let at=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"SOFTWARE_CLOCK_INVALID")?.as_millis() as u64;write_state(&app,at)?;
 let mut pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
 if pending.candidate.as_ref().map(|c|&c.id)!=candidate.as_ref().map(|c|&c.id){pending.verified=None;}
 pending.candidate=candidate.clone();pending.release=release;
 Ok(json!({"currentVersion":current,"candidate":candidate,"checkedAtMs":at}))
}
async fn download_artifact(app:&tauri::AppHandle,epoch:u64,artifact:&Artifact,path:&std::path::Path,received:&mut u64,total:u64,progress:&tauri::ipc::Channel<Progress>)->Result<(),String>{
 let mut file=std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|_|"SOFTWARE_DOWNLOAD_WRITE_FAILED")?;
 let starting_progress=*received;
 fetch(artifact,&mut file,0,&mut |size|{
  require_epoch(app,epoch)?;
  let _=progress.send(Progress{downloaded_bytes:starting_progress+size,total_bytes:total});
  Ok(())
 }).await?;
 require_epoch(app,epoch)?;
 *received=starting_progress+artifact.size_bytes;
 Ok(())
}
/// Fetches the rest of a file behind its first `size` bytes. A broken line is taken up again as long as something arrives.
/// The website may send the program on to its CDN once; when that does not answer or has not the
/// right file, the website itself is asked.
pub(crate) async fn fetch(artifact:&Artifact,file:&mut std::fs::File,mut size:u64,progress:&mut (dyn FnMut(u64)->Result<(),String>+Send))->Result<(),String>{
 use std::io::{Seek,SeekFrom,Write};
 const TRIES:u32=3;
 let site=artifact.url.ends_with(site_software_update::FORM);
 let (http,mut tries,mut direct)=(client()?,0,false);
 while size<artifact.size_bytes&&tries<TRIES{
  progress(size)?;
  let (before,url)=(size,if direct{format!("{}&direct=true",artifact.url)}else{artifact.url.clone()});
  tries+=1;
  let ask=|url:&str|{let request=http.get(url).timeout(Duration::from_secs(900));if size>0{request.header(reqwest::header::RANGE,format!("bytes={size}-"))}else{request}};
  let Ok(mut response)=ask(&url).send().await else{continue};
  let mut copy=false;
  if site&&!direct&&response.status()==reqwest::StatusCode::FOUND{
   let target=response.headers().get(reqwest::header::LOCATION).and_then(|value|value.to_str().ok()).filter(|value|value.starts_with("https://")||cfg!(test)&&value.starts_with("http://127.0.0.1:")).map(str::to_owned);
   let answer=match target{Some(target)=>ask(&target).send().await.ok().filter(|answer|answer.status().is_success()),None=>None};
   let Some(answer)=answer else{direct=true;tries-=1;continue};
   response=answer;copy=true;
  }
  if response.status()==reqwest::StatusCode::TOO_MANY_REQUESTS{return Err("SOFTWARE_DOWNLOAD_LIMIT".into());}
  if !response.status().is_success(){return Err("SOFTWARE_DOWNLOAD_FAILED".into());}
  let offset=match download_offset(response.status(),response.headers(),size,artifact.size_bytes){
   Err(_) if copy=>{direct=true;tries-=1;continue}
   offset=>offset?,
  };
  if offset!=size{file.set_len(offset).map_err(|_|"SOFTWARE_DOWNLOAD_WRITE_FAILED")?;size=offset;}
  file.seek(SeekFrom::Start(size)).map_err(|_|"SOFTWARE_DOWNLOAD_WRITE_FAILED")?;
  while let Ok(Some(chunk))=response.chunk().await{
   size=size.checked_add(chunk.len() as u64).filter(|n|*n<=artifact.size_bytes).ok_or("SOFTWARE_PACKAGE_SIZE_INVALID")?;
   file.write_all(&chunk).map_err(|_|"SOFTWARE_DOWNLOAD_WRITE_FAILED")?;
   progress(size)?;
  }
  if size>before{tries=0;}else if copy{direct=true;tries=0;}
 }
 if size!=artifact.size_bytes{return Err("SOFTWARE_DOWNLOAD_INCOMPLETE".into());}
 file.sync_all().map_err(|_|"SOFTWARE_DOWNLOAD_WRITE_FAILED".into())
}
fn download_offset(status:reqwest::StatusCode,headers:&reqwest::header::HeaderMap,size:u64,total:u64)->Result<u64,String>{
 let offset=match status{
  reqwest::StatusCode::OK=>0,
  reqwest::StatusCode::PARTIAL_CONTENT if size>0&&size<total=>{
   let expected=format!("bytes {size}-{}/{total}",total-1);
   if headers.get(reqwest::header::CONTENT_RANGE).and_then(|value|value.to_str().ok())!=Some(expected.as_str()){
    return Err("SOFTWARE_PACKAGE_RANGE_INVALID".into());
   }
   size
  },
  _=>return Err("SOFTWARE_PACKAGE_RANGE_INVALID".into()),
 };
 if let Some(length)=headers.get(reqwest::header::CONTENT_LENGTH){
  if length.to_str().ok().and_then(|value|value.parse::<u64>().ok())!=Some(total-offset){return Err("SOFTWARE_PACKAGE_SIZE_INVALID".into());}
 }
 Ok(offset)
}

async fn download_verified_cdn(
    app: &tauri::AppHandle,
    epoch: u64,
    release: &GreenRelease,
    path: &std::path::Path,
    progress: &tauri::ipc::Channel<Progress>,
) -> Result<(), String> {
    let artifact = green_software_update::cdn_application(release).ok_or("SOFTWARE_CHANNEL_REFUSED")?;
    let mut received = 0;
    download_artifact(app, epoch, &artifact, path, &mut received, artifact.size_bytes, progress)
        .await
        .map_err(|error| match error.as_str() {
            "SOFTWARE_DOWNLOAD_FAILED" | "SOFTWARE_DOWNLOAD_INCOMPLETE" => "SOFTWARE_CDN_DOWNLOAD_FAILED".into(),
            _ => error,
        })?;
    let path = path.to_owned();
    let release = release.clone();
    tauri::async_runtime::spawn_blocking(move || green_software_update::verify(&path, &release))
        .await
        .map_err(|_| "SOFTWARE_VERIFY_FAILED")?
}

#[tauri::command]
pub(crate) async fn download_software_update(app:tauri::AppHandle,state:tauri::State<'_,SoftwareUpdates>,candidate_id:String,session_epoch:u64,on_progress:tauri::ipc::Channel<Progress>)->Result<(),String>{
 require_epoch(&app,session_epoch)?;let _flight=state.flight.try_lock().map_err(|_|"SOFTWARE_BUSY")?;
 let(release,candidate)={let pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;let c=pending.candidate.as_ref().filter(|c|c.id==candidate_id).ok_or("SOFTWARE_CANDIDATE_STALE")?;(pending.release.clone().ok_or("SOFTWARE_CANDIDATE_STALE")?,c.clone())};
 let release=match release {
  UpdateRelease::Local(release)=>release,
  UpdateRelease::Site(release)=>{
   let job=download_site(&app,session_epoch,release,&on_progress).await?;
   require_epoch(&app,session_epoch)?;let mut pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
   if pending.candidate.as_ref().map(|c|&c.id)!=Some(&candidate_id){return Err("SOFTWARE_CANDIDATE_STALE".into());}
   pending.verified=Some(VerifiedDownload{job,runtime_changed:false});return Ok(());
  }
  UpdateRelease::Green(release)=>{
   let root=green_software_update::root()?;
   portable::check_space(&root,candidate.size_bytes.saturating_mul(2))?;
   let updates=portable::updates_directory(&root)?;
   let job=tempfile::Builder::new().prefix(&format!("job-{}",uuid::Uuid::new_v4())).rand_bytes(0).tempdir_in(updates).map_err(|_|"SOFTWARE_STAGE_UNAVAILABLE")?;
   let next = job.path().join("next.exe");
   download_verified_cdn(&app, session_epoch, &release, &next, &on_progress).await?;
   require_epoch(&app,session_epoch)?;
   let mut pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
   if pending.candidate.as_ref().map(|c|&c.id)!=Some(&candidate_id){return Err("SOFTWARE_CANDIDATE_STALE".into());}
   pending.verified=Some(VerifiedDownload{job,runtime_changed:false});
   return Ok(());
  }
 };
 let root=root()?;let runtime_changed=runtime_id(&root)?!=release.runtime.id;
 portable::check_space(&root,candidate.size_bytes)?;
 let updates=root.join(".updates");if !updates.exists(){std::fs::create_dir(&updates).map_err(|_|"SOFTWARE_STAGE_UNAVAILABLE")?;}portable::no_link_chain(&updates)?;
 let job=tempfile::Builder::new().prefix("job-").tempdir_in(&updates).map_err(|_|"SOFTWARE_STAGE_UNAVAILABLE")?;let mut received=0u64;
 download_artifact(&app,session_epoch,&release.application,&job.path().join("application.zip"),&mut received,candidate.size_bytes,&on_progress).await?;
 if runtime_changed{download_artifact(&app,session_epoch,&release.runtime.artifact(),&job.path().join("runtime.zip"),&mut received,candidate.size_bytes,&on_progress).await?;}
 require_epoch(&app,session_epoch)?;let key=public_key()?.to_owned();let verified_release=release.clone();
 let job=tauri::async_runtime::spawn_blocking(move||->Result<tempfile::TempDir,String>{
  let app=job.path().join("application.zip");let _app_archive=portable::hold_verified_artifact(&app,&verified_release.application,&key)?;
  let manifest=portable::extract_verified_zip(&app,&job.path().join("application-stage"),"app",Some(&verified_release.version))?;
  if manifest.runtime_id.as_deref()!=Some(&verified_release.runtime.id){return Err("SOFTWARE_RUNTIME_MISMATCH".into());}
  if runtime_changed{
   let runtime=job.path().join("runtime.zip");let _runtime_archive=portable::hold_verified_artifact(&runtime,&verified_release.runtime.artifact(),&key)?;
   portable::extract_verified_zip(&runtime,&job.path().join("runtime-stage"),"runtime",None)?;
   if portable::read_manifest(&job.path().join("runtime-stage/runtime/manifest.json"))?.1!=verified_release.runtime.id{return Err("SOFTWARE_RUNTIME_MISMATCH".into());}
  }
  Ok(job)
 }).await.map_err(|_|"SOFTWARE_VERIFY_FAILED")??;
 require_epoch(&app,session_epoch)?;let mut pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
 if pending.candidate.as_ref().map(|c|&c.id)!=Some(&candidate_id){return Err("SOFTWARE_CANDIDATE_STALE".into());}
 pending.verified=Some(VerifiedDownload{job,runtime_changed});Ok(())
}
// Keep the launch construction at one boundary so tests exercise the actual Worker Command.
fn worker_command(worker:&std::path::Path,request:&std::path::Path,job:&std::path::Path)->std::process::Command{
 let mut command=std::process::Command::new(worker);command.arg(request).current_dir(job).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
 // The verified FixedRuntime was set internally by Tauri in this running app.
 // Do not propagate that one key to the Worker; preserve rejection of other overrides.
 command.env_remove("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
 #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
 command
}
#[tauri::command]
pub(crate) fn install_software_update(app:tauri::AppHandle,state:tauri::State<'_,SoftwareUpdates>,store:tauri::State<'_,crate::LocalStorePath>,candidate_id:String,session_epoch:u64)->Result<(),String>{
 require_epoch(&app,session_epoch)?;let _flight=state.flight.try_lock().map_err(|_|"SOFTWARE_BUSY")?;let install=gate().install()?;
 let (release,verified)={let mut pending=state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?;
  if pending.candidate.as_ref().map(|c|&c.id)!=Some(&candidate_id){return Err("SOFTWARE_CANDIDATE_STALE".into());}
  (pending.release.clone().ok_or("SOFTWARE_CANDIDATE_STALE")?,pending.verified.take().ok_or("SOFTWARE_VERIFIED_DOWNLOAD_REQUIRED")?)
 };
 let result=(||->Result<(),String>{
  let db=rusqlite::Connection::open_with_flags(&store.0,rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|_|"SOFTWARE_DATABASE_BUSY")?;
  db.busy_timeout(Duration::ZERO).map_err(|_|"SOFTWARE_DATABASE_BUSY")?;db.execute_batch("BEGIN IMMEDIATE").map_err(|_|"SOFTWARE_DATABASE_BUSY")?;
  db.execute_batch("ROLLBACK").map_err(|_|"SOFTWARE_DATABASE_BUSY")?;drop(db);
  if let UpdateRelease::Site(_)=&release{
   let mut child=site_software_update::installer_command(verified.job.path(),&green_software_update::root()?).spawn().map_err(|_|"SOFTWARE_WORKER_UNAVAILABLE")?;
   // It checks its package first and says so itself when something is wrong; then this program stays open.
   std::thread::sleep(Duration::from_secs(1));
   return if child.try_wait().map_err(|_|"SOFTWARE_WORKER_UNAVAILABLE")?.is_some(){Err("SOFTWARE_WORKER_FAILED".into())}else{Ok(())};
  }
  let (worker,copied)=match &release{
   UpdateRelease::Site(_)=>unreachable!(),
   UpdateRelease::Local(_)=>(root()?.join("app/portable-update-worker.exe"),verified.job.path().join("worker.exe")),
   UpdateRelease::Green(_)=>(green_software_update::root()?.join("YHCPowerOS.exe"),verified.job.path().join("green-worker.exe")),
  };
  if copied.exists(){portable::no_link(&copied)?;std::fs::remove_file(&copied).map_err(|_|"SOFTWARE_WORKER_BUSY")?;}
  std::fs::copy(&worker,&copied).map_err(|_|"SOFTWARE_WORKER_UNAVAILABLE")?;
  if portable::hash_file(&copied)?!=portable::hash_file(&worker)?{return Err("SOFTWARE_WORKER_INVALID".into());}
  let request_path=verified.job.path().join("request.json");
  let request=match release{
   UpdateRelease::Site(_)=>unreachable!(),
   UpdateRelease::Local(release)=>serde_json::to_vec(&portable::ApplyRequest{parent_pid:std::process::id(),current_version:version(&app),release,runtime_changed:verified.runtime_changed}),
   UpdateRelease::Green(release)=>serde_json::to_vec(&json!({"parentPid":std::process::id(),"currentVersion":version(&app),"release":release})),
  }.map_err(|_|"SOFTWARE_REQUEST_INVALID")?;
  std::fs::write(&request_path,request).map_err(|_|"SOFTWARE_REQUEST_INVALID")?;
  let ready=verified.job.path().join("ready.json");if ready.exists(){std::fs::remove_file(&ready).map_err(|_|"SOFTWARE_WORKER_BUSY")?;}
  let mut command=if green_software_update::channel().is_some(){
   worker_command(&copied,std::path::Path::new("--green-update-worker"),verified.job.path())
  }else{worker_command(&copied,&request_path,verified.job.path())};
  let mut child=command.spawn().map_err(|_|"SOFTWARE_WORKER_UNAVAILABLE")?;let until=std::time::Instant::now()+Duration::from_secs(3);
  while std::time::Instant::now()<until{
   if let Ok(bytes)=std::fs::read(&ready){let value:Value=serde_json::from_slice(&bytes).map_err(|_|"SOFTWARE_WORKER_INVALID")?;if value["pid"]==child.id(){return Ok(());}}
   if child.try_wait().map_err(|_|"SOFTWARE_WORKER_UNAVAILABLE")?.is_some(){return Err("SOFTWARE_WORKER_FAILED".into());}
   std::thread::sleep(Duration::from_millis(25));
  }
  Err("SOFTWARE_WORKER_NOT_READY".into())
 })();
 if let Err(error)=result{state.pending.lock().map_err(|_|"SOFTWARE_BUSY")?.verified=Some(verified);return Err(error);}
 // Worker has an actual parent process handle. Preserve its verified job and
 // close normally; it must wait for process/child file locks before switching.
 let _job=verified.job.keep();std::mem::forget(install);app.exit(0);Ok(())
}

#[cfg(test)]mod tests{
 use super::*;
 #[test]
 fn green_check_requests_the_exact_resource_manifest() {
    let http = reqwest::Client::new();
    let digest = "a".repeat(64);
    let origin = "https://staging.example.com/desktop-updates/staging-cn";
    let request = green_check_request(&http, origin, &digest).unwrap().build().unwrap();
    assert_eq!(request.url().as_str(), format!("{origin}/latest.json"));
    assert_eq!(request.headers()["X-YHCPower-Resource-Manifest"], digest);
    assert!(green_check_request(&http, origin, "invalid").is_err());
 }
 #[test]fn download_resume_checks_exact_range_and_full_restart(){
  use reqwest::{header::{HeaderMap,CONTENT_LENGTH,CONTENT_RANGE},StatusCode};
  let mut headers=HeaderMap::new();
  headers.insert(CONTENT_LENGTH,"60".parse().unwrap());
  headers.insert(CONTENT_RANGE,"bytes 40-99/100".parse().unwrap());
  assert_eq!(download_offset(StatusCode::PARTIAL_CONTENT,&headers,40,100).unwrap(),40);
  assert!(download_offset(StatusCode::PARTIAL_CONTENT,&headers,39,100).is_err());
  assert!(download_offset(StatusCode::PARTIAL_CONTENT,&headers,40,101).is_err());
  assert!(download_offset(StatusCode::OK,&headers,40,100).is_err());
  headers.insert(CONTENT_LENGTH,"100".parse().unwrap());
  assert_eq!(download_offset(StatusCode::OK,&headers,40,100).unwrap(),0);
 }
 #[test]fn a_download_goes_around_a_silent_cdn_and_takes_up_a_broken_line(){
  use std::io::{BufRead,BufReader,Write};
  let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
  let origin=format!("http://{}",server.local_addr().unwrap());
  let answers=[
   "HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1:1/file\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
   "HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n0123",
   "HTTP/1.1 206 Partial Content\r\nContent-Length: 6\r\nContent-Range: bytes 4-9/10\r\nConnection: close\r\n\r\n456789",
   "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
  ];
  let asked=std::thread::spawn(move||answers.map(|answer|{
   let (mut stream,_)=server.accept().unwrap();
   let lines:Vec<_>=BufReader::new(stream.try_clone().unwrap()).lines().map(Result::unwrap).take_while(|line|!line.is_empty()).collect();
   stream.write_all(answer.as_bytes()).unwrap();
   let range=lines.iter().find(|line|line.to_ascii_lowercase().starts_with("range:")).map(|line|line.to_ascii_lowercase());
   (lines[0].clone(),range)
  }));
  let artifact=Artifact{url:format!("{origin}/file{}",site_software_update::FORM),size_bytes:10,sha256:String::new(),signature:String::new()};
  let folder=tempfile::tempdir().unwrap();
  let path=folder.path().join("file");
  let mut file=std::fs::File::create(&path).unwrap();
  let mut seen=0;
  tauri::async_runtime::block_on(fetch(&artifact,&mut file,0,&mut |size|{seen=size;Ok(())})).unwrap();
  assert_eq!((std::fs::read(&path).unwrap(),seen),(b"0123456789".to_vec(),10));
  let refused=tauri::async_runtime::block_on(fetch(&artifact,&mut file,9,&mut |_|Ok(())));
  assert_eq!(refused.unwrap_err(),"SOFTWARE_DOWNLOAD_LIMIT");
  let asked=asked.join().unwrap();
  assert_eq!(asked.each_ref().map(|(line,_)|line.as_str()),["GET /file?form=2 HTTP/1.1","GET /file?form=2&direct=true HTTP/1.1","GET /file?form=2&direct=true HTTP/1.1","GET /file?form=2 HTTP/1.1"]);
  assert_eq!(asked.map(|(_,range)|range),[None,None,Some("range: bytes=4-".into()),Some("range: bytes=9-".into())]);
 }
 #[test]fn installation_excludes_active_native_operations_and_resets_after_failure(){let gate=ActivityGate::default();let active=gate.enter().unwrap();assert!(gate.install().is_err());drop(active);let install=gate.install().unwrap();assert!(gate.enter().is_err());drop(install);assert!(gate.enter().is_ok());}
 #[test]fn a_download_goes_around_a_wrong_copy_in_the_bucket(){
  use std::io::{BufRead,BufReader,Write};
  // Empty as on 2026-12-29, a wrong length, and a line that breaks before anything arrived.
  for copy in ["HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n","HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n0123","HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n"]{
   let server=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
   let origin=format!("http://{}",server.local_addr().unwrap());
   let answers=[format!("HTTP/1.1 302 Found\r\nLocation: {origin}/copy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"),copy.to_owned(),"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n0123456789".to_owned()];
   let asked=std::thread::spawn(move||answers.map(|answer|{
    let (mut stream,_)=server.accept().unwrap();
    let lines:Vec<_>=BufReader::new(stream.try_clone().unwrap()).lines().map(Result::unwrap).take_while(|line|!line.is_empty()).collect();
    stream.write_all(answer.as_bytes()).unwrap();
    lines[0].clone()
   }));
   let artifact=Artifact{url:format!("{origin}/file{}",site_software_update::FORM),size_bytes:10,sha256:String::new(),signature:String::new()};
   let folder=tempfile::tempdir().unwrap();let path=folder.path().join("file");
   let mut file=std::fs::File::create(&path).unwrap();
   tauri::async_runtime::block_on(fetch(&artifact,&mut file,0,&mut |_|Ok(()))).unwrap();
   assert_eq!(std::fs::read(&path).unwrap(),b"0123456789");
   assert_eq!(asked.join().unwrap(),["GET /file?form=2 HTTP/1.1","GET /copy HTTP/1.1","GET /file?form=2&direct=true HTTP/1.1"]);
  }
 }
 #[cfg(windows)]
 #[test]fn worker_command_removes_only_the_internal_fixed_runtime_key(){
  let c=worker_command(std::path::Path::new("worker.exe"),std::path::Path::new("request.json"),std::path::Path::new("job"));
  let env:Vec<_>=c.get_envs().collect();
  assert_eq!(env.len(),1);assert!(env[0].0.to_string_lossy().eq_ignore_ascii_case("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER"));assert!(env[0].1.is_none());
  assert_eq!(c.get_program(),"worker.exe");assert_eq!(c.get_args().collect::<Vec<_>>(),vec![std::ffi::OsStr::new("request.json")]);assert_eq!(c.get_current_dir(),Some(std::path::Path::new("job")));
 }
 #[cfg(windows)]
 #[test]fn worker_command_preserves_other_overrides_in_real_child_environment(){
  const MARKER:&str="YHC_U40_WORKER_ENV_TEST";
  if std::env::var_os(MARKER).is_some(){
   let job=tempfile::tempdir().unwrap();
   let mut c=worker_command(std::path::Path::new("powershell.exe"),std::path::Path::new("-NoProfile"),job.path());
   c.stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
   c.args(["-Command","Write-Output ([bool](Test-Path Env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER)); Write-Output $env:WEBVIEW2_USER_DATA_FOLDER; Write-Output $env:YHC_U40_KEEP"]);
   let output=c.output().unwrap();assert!(output.status.success());
   assert_eq!(String::from_utf8(output.stdout).unwrap().replace("\r","").trim(),"False\nmust-still-refuse\nmust-keep");
   #[cfg(any(feature="acceptance-debug",feature="loopback-acceptance"))]
   assert!(crate::acceptance::check_environment_keys(["WEBVIEW2_USER_DATA_FOLDER"]).is_err());
   return;
  }
  for key in ["WEBVIEW2_BROWSER_EXECUTABLE_FOLDER","webview2_browser_executable_folder","WebView2_Browser_Executable_Folder"]{
   let output=std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact","software_update::tests::worker_command_preserves_other_overrides_in_real_child_environment","--nocapture"]).env(MARKER,"1").env(key,"ignored-fixed-runtime").env("WEBVIEW2_USER_DATA_FOLDER","must-still-refuse").env("YHC_U40_KEEP","must-keep").output().unwrap();
   assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stdout));
  }
 }
}
