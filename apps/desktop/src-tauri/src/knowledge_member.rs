//! A live member check precedes every cache hit. The cache is never an offline entitlement.
use std::{fs,io::{Read,Write},path::{Path,PathBuf},sync::Mutex};
use base64::{Engine as _,engine::general_purpose::STANDARD};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use tauri::Manager;
const MAX:usize=2*1024*1024;
const DISK_BUDGET:u64=128*1024*1024;
// Serial decoding bounds native temporary buffers; no raw-asset in-memory cache.
static READER:Mutex<()>=Mutex::new(());
fn digest(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn pin(value:&str)->bool{value.len()==64&&value.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c))}
fn resource(path:&str)->bool{!path.is_empty()&&path.len()<=200&&path.bytes().all(|c|c.is_ascii_alphanumeric()||b"_./-".contains(&c))
 &&path.split('/').all(|s|!s.is_empty()&&s!="."&&s!="..")}
fn regular(path:&Path)->Result<(),String>{
 #[cfg(windows)] use std::os::windows::fs::MetadataExt;
 for part in path.ancestors(){
  match fs::symlink_metadata(part){
   Ok(m)=>{if m.file_type().is_symlink(){return Err("KNOWLEDGE_CACHE_REDIRECT".into());}
      #[cfg(windows)] if m.file_attributes()&0x400!=0{return Err("KNOWLEDGE_CACHE_REDIRECT".into());}},Err(e) if e.kind()==std::io::ErrorKind::NotFound=>(),Err(_)=>return Err("KNOWLEDGE_CACHE_IO".into())
  }
 }
 Ok(())
}
fn bytes_match(bytes:&[u8],meta:&Value)->bool{
 bytes.len()<=MAX&&meta["byteLength"].as_u64()==Some(bytes.len() as u64)&&meta["sha256"].as_str()==Some(digest(bytes).as_str())
}
fn decode_cache(cipher:&[u8],context:&str,release:&str,path:&str,meta:&Value)->Result<Vec<u8>,String>{
 let plain=crate::protected_data::seal(cipher,false,context.as_bytes())?;
 let split=plain.iter().take(4096).position(|b|*b==b'\n').ok_or("KNOWLEDGE_CACHE_INVALID")?;
 let header:Value=serde_json::from_slice(&plain[..split]).map_err(|_|"KNOWLEDGE_CACHE_INVALID")?;
 let bytes=&plain[split+1..];
 if header!=json!({"release":release,"path":path,"sha256":meta["sha256"]})||!bytes_match(bytes,meta){return Err("KNOWLEDGE_CACHE_INVALID".into());}
 Ok(bytes.to_vec())
}
fn encode_cache(bytes:&[u8],context:&str,release:&str,path:&str,meta:&Value)->Result<Vec<u8>,String>{
 let mut value=serde_json::to_vec(&json!({"release":release,"path":path,"sha256":meta["sha256"]})).map_err(|_|"KNOWLEDGE_CACHE_INVALID")?;
 value.push(b'\n');value.extend_from_slice(bytes);
 crate::protected_data::seal(&value,true,context.as_bytes())
}
fn cache_file(root:&Path,context:&str,release:&str,path:&str)->PathBuf{
 root.join("knowledge-member-cache").join(digest(context.as_bytes())).join(release).join(format!("{}.sealed",digest(path.as_bytes())))
}
fn load_cache(file:&Path,context:&str,release:&str,path:&str,meta:&Value)->Result<Option<Vec<u8>>,String>{
 regular(file)?;
 let mut input=match fs::File::open(file){Ok(f)=>f,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),Err(_)=>return Err("KNOWLEDGE_CACHE_IO".into())};
 let size=input.metadata().map_err(|_|"KNOWLEDGE_CACHE_IO")?.len();
 if size>(MAX+16384) as u64{return Err("KNOWLEDGE_CACHE_INVALID".into());}
 let mut bytes=Vec::new();input.take((MAX+16384+1) as u64).read_to_end(&mut bytes).map_err(|_|"KNOWLEDGE_CACHE_IO")?;
 if bytes.len()>MAX+16384{return Err("KNOWLEDGE_CACHE_INVALID".into());}
 decode_cache(&bytes,context,release,path,meta).map(Some)
}
fn save_cache(file:&Path,cipher:&[u8])->Result<(),String>{
 regular(file)?;
 let parent=file.parent().ok_or("KNOWLEDGE_CACHE_IO")?;
 fs::create_dir_all(parent).map_err(|_|"KNOWLEDGE_CACHE_IO")?;regular(file)?;
 let cache_root=file.ancestors().nth(3).ok_or("KNOWLEDGE_CACHE_IO")?;
 let mut total=0u64;let mut visited=0usize;let mut directories=vec![cache_root.to_path_buf()];
 while let Some(directory)=directories.pop(){
  regular(&directory)?;
  for item in fs::read_dir(directory).map_err(|_|"KNOWLEDGE_CACHE_IO")?{
   visited+=1;if visited>4096{return Err("KNOWLEDGE_CACHE_BUDGET".into());}
   let item=item.map_err(|_|"KNOWLEDGE_CACHE_IO")?;regular(&item.path())?;
   let metadata=fs::symlink_metadata(item.path()).map_err(|_|"KNOWLEDGE_CACHE_IO")?;
   if metadata.is_dir(){directories.push(item.path());}else if metadata.is_file(){total=total.saturating_add(metadata.len());}
   else{return Err("KNOWLEDGE_CACHE_IO".into());}
  }
 }
 if total.saturating_add(cipher.len() as u64)>DISK_BUDGET{return Err("KNOWLEDGE_CACHE_BUDGET".into());}
 let mut output=tempfile::NamedTempFile::new_in(parent).map_err(|_|"KNOWLEDGE_CACHE_IO")?;
 output.write_all(cipher).map_err(|_|"KNOWLEDGE_CACHE_IO")?;output.as_file().sync_all().map_err(|_|"KNOWLEDGE_CACHE_IO")?;
 output.persist_noclobber(file).map_err(|_|"KNOWLEDGE_CACHE_IO")?;Ok(())
}
fn read(app:&tauri::AppHandle,release:&str,path:&str)->Result<(Vec<u8>,String),String>{
 if !pin(release)||!resource(path){return Err("KNOWLEDGE_ASSET_REFUSED".into());}
 let _reader=READER.lock().map_err(|_|"KNOWLEDGE_CACHE_BUSY")?;
 let account=app.state::<std::sync::Arc<crate::product_account::AccountAccess>>();
 let (epoch,owner,client)=account.lease()?;
 let base=format!("/api/v2/knowledge/member-assets/{release}");
 // A small authenticated request is mandatory, including warm-cache/offline requests.
 let meta=account.request(&client,reqwest::Method::GET,&format!("{base}/metadata/{path}"),None,&[])?;
 account.with_lease(epoch,&owner,||Ok(()))?;
 let length=meta["byteLength"].as_u64().filter(|n|*n>0&&*n<=MAX as u64).ok_or("KNOWLEDGE_ASSET_INVALID")?;
 if !meta["sha256"].as_str().is_some_and(pin){return Err("KNOWLEDGE_ASSET_INVALID".into());}
 let mime=meta["mime"].as_str().filter(|m|matches!(*m,"text/html"|"text/javascript"|"text/css"|"application/json"|"model/gltf-binary"|"image/webp"|"image/png"|"image/jpeg"|"text/plain"|"font/woff2"|"image/svg+xml")).ok_or("KNOWLEDGE_ASSET_INVALID")?.to_string();
 let profile=crate::loopback_access::Profile::compiled()?;
 let context=format!("YHC MEMBER ASSET v1:{}:{owner}",profile.origin);
 let store=app.state::<crate::LocalStorePath>();
 let root=store.0.parent().ok_or("KNOWLEDGE_CACHE_IO")?;
 let file=cache_file(root,&context,release,path);
 regular(&file)?;
 let mut cached=match load_cache(&file,&context,release,path,&meta){
   Ok(value)=>value,
   Err(error) if matches!(error.as_str(),"KNOWLEDGE_CACHE_INVALID"|"PROTECTED_DATA_INVALID")=>None,
   Err(error)=>return Err(error),
 };
 // Unknown/corrupt entries are preserved. A separately named verified repair can be reused.
 if cached.is_none() && file.parent().is_some_and(Path::is_dir) {
  regular(file.parent().unwrap())?;
  let prefix=format!("{}.repair-",file.file_stem().unwrap().to_string_lossy());
  for (index,item) in fs::read_dir(file.parent().unwrap()).map_err(|_|"KNOWLEDGE_CACHE_IO")?.enumerate(){
   if index>=4096{return Err("KNOWLEDGE_CACHE_BUDGET".into());}
   let candidate=item.map_err(|_|"KNOWLEDGE_CACHE_IO")?.path();
   if candidate.file_name().unwrap().to_string_lossy().starts_with(&prefix) {
    match load_cache(&candidate,&context,release,path,&meta){
     Ok(Some(bytes))=>{cached=Some(bytes);break;},Ok(None)=>(),
     Err(error) if matches!(error.as_str(),"KNOWLEDGE_CACHE_INVALID"|"PROTECTED_DATA_INVALID")=>(),
     Err(error)=>return Err(error),
    }
   }
  }
 }
 let bytes=if let Some(bytes)=cached{bytes}else{
  let value=account.request(&client,reqwest::Method::GET,&format!("{base}/content/{path}"),None,&[])?;
  account.with_lease(epoch,&owner,||Ok(()))?;
  let encoded=value["contentBase64"].as_str().filter(|s|s.len()<=MAX.div_ceil(3)*4).ok_or("KNOWLEDGE_ASSET_INVALID")?;
  let bytes=STANDARD.decode(encoded).map_err(|_|"KNOWLEDGE_ASSET_INVALID")?;
  if bytes.len()!=length as usize||!bytes_match(&bytes,&meta){return Err("KNOWLEDGE_ASSET_INVALID".into());}
  let cipher=encode_cache(&bytes,&context,release,path,&meta)?;
  let target=if file.try_exists().map_err(|_|"KNOWLEDGE_CACHE_IO")? {
    file.with_file_name(format!("{}.repair-{}.sealed",file.file_stem().unwrap().to_string_lossy(),uuid::Uuid::new_v4()))
  } else { file.clone() };
  account.with_lease(epoch,&owner,||save_cache(&target,&cipher))?;bytes
 };
 account.with_lease(epoch,&owner,||Ok((bytes,mime)))
}
pub(crate) fn register(builder:tauri::Builder<tauri::Wry>)->tauri::Builder<tauri::Wry>{
 builder.register_asynchronous_uri_scheme_protocol("knowledge-member",|context,request,responder|{
  let app=context.app_handle().clone();let main=context.webview_label()=="main";
  tauri::async_runtime::spawn_blocking(move||{
   let result=if !main||request.method()!=tauri::http::Method::GET{Err("KNOWLEDGE_ASSET_REFUSED".into())}
    else{request.uri().path().strip_prefix('/').and_then(|p|p.split_once('/')).ok_or("KNOWLEDGE_ASSET_REFUSED".into()).and_then(|(release,path)|read(&app,release,path))};
   let result=result.and_then(|(bytes,mime)|{
    let release=request.uri().path().trim_start_matches('/').split('/').next().ok_or("KNOWLEDGE_ASSET_REFUSED")?;
    crate::knowledge_basic_media::adapt(bytes,&mime,&format!("/{release}/")).map(|bytes|(bytes,mime))
   });
   let response=match result{
    Ok((bytes,mime))=>tauri::http::Response::builder().status(200).header("Content-Type",mime)
      .header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff")
      .header("Content-Security-Policy","default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
      .body(bytes).unwrap(),
    Err(_)=>tauri::http::Response::builder().status(403).header("Cache-Control","no-store").body(b"Member resource unavailable; reconnect and verify membership".to_vec()).unwrap()
   };responder.respond(response);
  });
 })
}
#[tauri::command]
pub async fn begin_member_knowledge_visual(app:tauri::AppHandle,account_epoch:u64)->Result<Value,String>{
 crate::product_account::command(app,move|app,_|{
  let account=app.state::<std::sync::Arc<crate::product_account::AccountAccess>>();
  let (epoch,owner,client)=account.lease()?;if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let value=account.request(&client,reqwest::Method::GET,"/api/v2/knowledge/member-assets",None,&[])?;
  if !value["release"].as_str().is_some_and(pin){return Err("KNOWLEDGE_RELEASE_INVALID".into());}
  account.with_lease(epoch,&owner,||Ok(json!({"baseUrl":format!("http://knowledge-member.localhost/{}/",value["release"].as_str().unwrap()),"validUntilEpochSeconds":value["validUntilEpochSeconds"]})))
 }).await
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn exact_paths_and_release_pins_only(){assert!(resource("assets/storage-cells/cell-internal.glb"));for p in ["../x","/x","a//b","a/%2e","a?x","C:/x"]{assert!(!resource(p));}assert!(!pin(&"Z".repeat(64)));}
 #[cfg(windows)]
 #[test]fn current_user_sealed_cache_is_bound_to_account_release_and_hash(){
  let bytes=b"glTF-synthetic";let meta=json!({"sha256":digest(bytes),"byteLength":bytes.len()});let release="a".repeat(64);
  let cipher=encode_cache(bytes,"member-A",&release,"scene.glb",&meta).unwrap();
  assert!(!cipher.windows(bytes.len()).any(|part|part==bytes));
  assert_eq!(decode_cache(&cipher,"member-A",&release,"scene.glb",&meta).unwrap(),bytes);
  assert!(decode_cache(&cipher,"member-B",&release,"scene.glb",&meta).is_err());
  assert!(decode_cache(&cipher,"member-A",&"b".repeat(64),"scene.glb",&meta).is_err());
  assert!(decode_cache(&cipher,"member-A",&release,"other.glb",&meta).is_err());
 }
}
