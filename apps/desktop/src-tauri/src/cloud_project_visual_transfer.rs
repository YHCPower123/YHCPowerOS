//! Existing H5 scene wire, retained separately from immutable engine results.
use super::*;
const MAX_WIRE:usize=48*1024*1024;
const MAX_MEDIA:usize=32*1024*1024;
const BAD:&str="TEMPORARY_VISUAL_INVALID";
pub(super) fn validate(design:&Value)->Result<(),String>{
 let scene=&design["draft"]["scene"];
 let known=match scene["schema"].as_str(){
  Some("yhc.site.v1")=>scene.get("visualIndex").is_none(),
  Some("yhc.site.v2")=>scene["visualIndex"].as_array().is_some_and(|items|(1..=501).contains(&items.len())),
  _=>false,
 };
 if design["version"]!=1||design["draft"]["schema"]!="yhc.site.canvas.v1"||!known||!design["capacity"].is_object(){return Err(BAD.into());}
 fn visit(value:&Value,depth:usize,nodes:&mut usize,wire:&mut usize,media:&mut usize)->Result<(),String>{
  *nodes+=1;*wire=wire.saturating_add(16);if depth>64||*nodes>200000||*wire>MAX_WIRE{return Err(BAD.into());}
  match value{
   Value::String(s)=>{*wire=wire.saturating_add(s.len());if *wire>MAX_WIRE{return Err(BAD.into());}},
   Value::Array(values)=>for v in values{visit(v,depth+1,nodes,wire,media)?;},
   Value::Object(values)=>{
    if let Some(blob)=values.get("$blob"){
     if values.keys().any(|k|!matches!(k.as_str(),"$blob"|"name")){return Err(BAD.into());}
     let blob=blob.as_str().ok_or(BAD)?;let (kind,data)=blob.split_once(";base64,").ok_or(BAD)?;
     if !matches!(kind,"data:image/png"|"data:image/jpeg"|"data:image/webp"|"data:model/gltf-binary"|"data:application/octet-stream")||data.is_empty()||data.len()%4!=0||data.len()>MAX_MEDIA.div_ceil(3)*4{return Err(BAD.into());}
     let estimate=data.len()/4*3-data.bytes().rev().take_while(|b|*b==b'=').count().min(2);
     *media=media.saturating_add(estimate);if *media>MAX_MEDIA{return Err("TEMPORARY_VISUAL_MEMORY_BUDGET".into());}
     let bytes=STANDARD.decode(data).map_err(|_|BAD)?;if bytes.len()!=estimate||STANDARD.encode(bytes)!=data{return Err(BAD.into());}
     if let Some(name)=values.get("name"){let name=name.as_str().ok_or(BAD)?;if name.trim().is_empty()||name.chars().count()>255||name.chars().any(|c|c.is_control()||matches!(c,'/'|'\\')){return Err(BAD.into());}}
    }
    for(k,v)in values{*wire=wire.saturating_add(k.len());visit(v,depth+1,nodes,wire,media)?;}
   },_=>()
  }Ok(())
 }
 visit(design,0,&mut 0,&mut 0,&mut 0)
}
fn file(path:&Path,owner:&str,version:&str,revision:&str)->Result<std::path::PathBuf,String>{
 if !portable::valid_hash(revision){return Err(BAD.into());}
 let package=temporary_package_path(path,owner,version)?;
 Ok(package.parent().ok_or(BAD)?.join(format!("{version}-{revision}.visual.sealed")))
}
fn context(path:&Path,owner:&str,project:&str,version:&str,package:&str,revision:&str)->Result<Vec<u8>,String>{
 for id in [owner,project,version]{if Uuid::parse_str(id).map(|v|v.to_string()).ok().as_deref()!=Some(id){return Err(BAD.into());}}
 if !portable::valid_hash(package)||!portable::valid_hash(revision){return Err(BAD.into());}
 Ok(format!("YHC RELAY COMPLETE VISUAL V1:{}:{owner}:{project}:{version}:{package}:{revision}",path.display()).into_bytes())
}
pub(super) fn verify_visual(path:&Path,owner:&str,project:&str,version:&str,package:&str,revision:&str,actual:&Value)->Result<(),String>{
 validate(actual)?;let context=context(path,owner,project,version,package,revision)?;
 let bytes=transfer::regular_bytes(&file(path,owner,version,revision)?,(MAX_WIRE+1024*1024)as u64)?;
 let plain=crate::protected_data::seal(&bytes,false,&context)?;
 if plain.len()>MAX_WIRE{return Err(BAD.into());}
 let expected:Value=serde_json::from_slice(&plain).map_err(|_|BAD)?;validate(&expected)?;
 if expected!=*actual{return Err("TEMPORARY_LOCAL_VISUAL_CONFLICT".into());}Ok(())
}
pub(super) fn retain_visual(path:&Path,owner:&str,project:&str,version:&str,package:&str,revision:&str,design:&Value)->Result<(),String>{
 let _serial=TEMPORARY_STORAGE_LOCK.lock().map_err(|_|"TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?;
 validate(design)?;let context=context(path,owner,project,version,package,revision)?;
 let file=file(path,owner,version,revision)?;let folder=file.parent().ok_or(BAD)?;
 let _directory=transfer::directory_guard::DirectoryGuard::ensure(folder)?;
 if file.exists(){return verify_visual(path,owner,project,version,package,revision,design);}
 let bytes=serde_json::to_vec(design).map_err(|_|BAD)?;if bytes.len()>MAX_WIRE{return Err(BAD.into());}
 let cipher=crate::protected_data::seal(&bytes,true,&context)?;
 temporary_storage_budget(folder,cipher.len()as u64)?;
 let mut stage=NamedTempFile::new_in(folder).map_err(file_error)?;stage.write_all(&cipher).map_err(file_error)?;stage.as_file().sync_all().map_err(file_error)?;
 match stage.persist_noclobber(&file){Ok(_)=>(),Err(error)if error.error.kind()==std::io::ErrorKind::AlreadyExists=>(),Err(error)=>return Err(file_error(error))}
 verify_visual(path,owner,project,version,package,revision,design)
}
pub(super) fn head(state:&Value,project:&str,version:&str,digest:&str)->Result<Option<String>,String>{
 let entry=state["temporaryProjects"].as_array().and_then(|rows|rows.iter().find(|row|row["projectId"]==project&&row["versionId"]==version&&row["sha256"]==digest&&matches!(row["status"].as_str(),Some("ACTIVE"|"ACKED")))).ok_or("TEMPORARY_SAVED_VERSION_CHANGED")?;
 if entry["visualSha256"].is_null(){return Ok(None);}
 Ok(Some(entry["visualSha256"].as_str().filter(|v|portable::valid_hash(v)).ok_or(BAD)?.into()))
}
#[tauri::command]
pub(crate) async fn receive_temporary_cloud_visual(app:tauri::AppHandle,account_epoch:u64,project_id:String,version_id:String,sha256:String,visual_sha256:String)->Result<Value,String>{
 product_account::command(app,move|app,path|{
  let access=app.state::<Arc<product_account::AccountAccess>>();let(epoch,owner,client)=access.lease()?;if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  context(&path,&owner,&project_id,&version_id,&sha256,&visual_sha256)?;
  let state=cloud_request(client.clone(),None)?;
  if head(&state,&project_id,&version_id,&sha256)?.as_deref()!=Some(visual_sha256.as_str()){return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
  verify_temporary_reopen(&path,&owner,&project_id,&version_id,&sha256)?;
  let wire:Value=tauri::async_runtime::block_on(async{
   let mut response=client.get(format!("{}{PATH}/{project_id}/visual-design",Profile::compiled()?.origin)).timeout(std::time::Duration::from_secs(30)).send().await.map_err(|_|"CLOUD_PROJECT_NETWORK_FAILED")?;
   if !response.status().is_success(){return Err("TEMPORARY_VISUAL_UNAVAILABLE".to_owned());}
   let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|BAD)?{if bytes.len()+chunk.len()>MAX_WIRE+65536{return Err(BAD.into());}bytes.extend_from_slice(&chunk);}
   serde_json::from_slice(&bytes).map_err(|_|BAD.to_string())
  })?;
  if wire["revision"]!=visual_sha256{return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}let design=wire["design"].clone();validate(&design)?;
  access.with_lease(epoch,&owner,||retain_visual(&path,&owner,&project_id,&version_id,&sha256,&visual_sha256,&design))?;
  Ok(design)
 }).await
}
#[cfg(test)]
mod tests{
 use super::*;
 fn scene()->Value{json!({"version":1,"draft":{"schema":"yhc.site.canvas.v1","scene":{"schema":"yhc.site.v1","buildings":[]}},"capacity":{},"outputs":{"png":{"$blob":"data:image/png;base64,YWJj"},"glb":{"$blob":"data:model/gltf-binary;base64,Z2xi"}}})}
 #[test]
 fn published_visual_transfer_keeps_complete_media_and_binds_the_exact_project_version(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("desktop.sqlite3");
  let owner=Uuid::new_v4().to_string();let project=Uuid::new_v4().to_string();let version=Uuid::new_v4().to_string();
  let package="a".repeat(64);let revision="b".repeat(64);let design=scene();
  retain_visual(&path,&owner,&project,&version,&package,&revision,&design).unwrap();
  verify_visual(&path,&owner,&project,&version,&package,&revision,&design).unwrap();
  let mut edited=design.clone();edited["outputs"]["png"]["$blob"]=json!("data:image/png;base64,ZWRpdA==");
  assert!(verify_visual(&path,&owner,&project,&version,&package,&revision,&edited).is_err());
  assert!(verify_visual(&path,&owner,&Uuid::new_v4().to_string(),&version,&package,&revision,&design).is_err());
  assert!(verify_visual(&path,&owner,&project,&Uuid::new_v4().to_string(),&package,&revision,&design).is_err());
  retain_visual(&path,&owner,&project,&version,&package,&revision,&design).unwrap();
  assert!(retain_visual(&path,&owner,&project,&version,&package,&revision,&edited).is_err());
 }
 #[test]
 fn published_visual_transfer_rejects_external_media_and_total_budget_overflow(){
  let mut design=scene();validate(&design).unwrap();
  design["outputs"]["png"]["$blob"]=json!("https://outside.invalid/image.png");assert!(validate(&design).is_err());
  design["outputs"]["png"]["$blob"]=json!(format!("data:image/png;base64,{}","A".repeat(45*1024*1024)));assert!(validate(&design).is_err());
 }
 #[test]
 fn published_visual_transfer_shares_the_total_storage_budget_and_preserves_existing_objects(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("desktop.sqlite3");let owner=Uuid::new_v4().to_string();let project=Uuid::new_v4().to_string();let version=Uuid::new_v4().to_string();
  let folder=temporary_package_path(&path,&owner,&version).unwrap().parent().unwrap().to_path_buf();std::fs::create_dir_all(&folder).unwrap();
  for n in 0..512{std::fs::write(folder.join(format!("unknown-{n}")),b"preserve").unwrap();}
  assert_eq!(retain_visual(&path,&owner,&project,&version,&"a".repeat(64),&"b".repeat(64),&scene()).unwrap_err(),"TEMPORARY_LOCAL_STORAGE_BUDGET");
  assert_eq!(std::fs::read(folder.join("unknown-0")).unwrap(),b"preserve");
  assert_eq!(std::fs::read_dir(folder).unwrap().count(),512);
 }
}
