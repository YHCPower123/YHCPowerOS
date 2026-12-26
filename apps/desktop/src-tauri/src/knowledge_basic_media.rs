//! Login media is compiled outside the public WebView asset tree.
use std::{io::{Cursor,Read},sync::{Mutex,OnceLock}};
use serde_json::Value;
use sha2::{Digest,Sha256};
use tauri::Manager;
// One allocation across codegen units: a const duplicated the full media ZIP in
// release builds and exceeded the previous client's online-update size limit.
static PACK:&[u8]=include_bytes!(concat!(env!("OUT_DIR"),"/knowledge-basic-media.zip"));
const MAX:usize=3*1024*1024;
static READER:Mutex<()>=Mutex::new(());
static MANIFEST:OnceLock<Result<Value,String>>=OnceLock::new();
fn hash(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn lite_asset(app:&tauri::AppHandle,path:&str)->Result<(Vec<u8>,String),String>{
 // The website's own files are checked by the installer, or when they are fetched; the list below knows the program's.
 if let Some(bytes)=crate::site_content::read(&format!("web/{path}")){
  let mime=match path.rsplit('.').next().unwrap_or(""){"glb"|"glbz"=>"model/gltf-binary","webp"=>"image/webp","png"=>"image/png",_=>"image/jpeg"};
  return Ok((bytes,mime.into()));
 }
 let policy:Value=serde_json::from_str(include_str!("../../frontend/knowledge-member-tiers.json")).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
 let relative=path.strip_prefix("visual-v62/").ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let expected=&policy["files"][relative];
 if expected["tier"]!="LITE"||!expected["byteLength"].as_u64().is_some_and(|n|n<=2*1024*1024){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
 let resolver=app.asset_resolver();let asset=resolver.get(path.to_string()).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let matches=|bytes:&[u8]|expected["byteLength"].as_u64()==Some(bytes.len()as u64)&&expected["sha256"].as_str()==Some(hash(bytes).as_str());
 // get() can fall back to index.html and can insert CSP nonces. Never accept
 // either as a different declared file; raw iteration preserves approved bytes.
 let bytes=if matches(&asset.bytes){asset.bytes}else{
  let bytes=resolver.iter().find(|(key,_)|key.trim_start_matches('/')==path).map(|(_,bytes)|bytes.into_owned()).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
  if !matches(&bytes){return Err("KNOWLEDGE_MEDIA_INVALID".into());}bytes
 };
 Ok((bytes,asset.mime_type))
}
fn safe(path:&str)->bool{!path.is_empty()&&path.len()<=200&&path.bytes().all(|c|c.is_ascii_alphanumeric()||b"_./-".contains(&c))&&path.split('/').all(|p|!p.is_empty()&&p!="."&&p!="..")}
fn manifest()->Result<&'static Value,String>{
 MANIFEST.get_or_init(||{
  let mut archive=zip::ZipArchive::new(Cursor::new(PACK)).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
  let mut bytes=Vec::new();archive.by_name("manifest.json").map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?.take(1024*1024+1).read_to_end(&mut bytes).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
  if bytes.len()>1024*1024{return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  let value:Value=serde_json::from_slice(&bytes).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
  let basic=crate::knowledge_bundle::basic()?.ok_or("KNOWLEDGE_MEDIA_INVALID")?;
  if value["schemaVersion"]!=1||value["basicSha256"].as_str()!=crate::knowledge_bundle::source_sha().as_deref(){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  let files=value["files"].as_object().filter(|m|m.len()<=512).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
  if archive.len()!=files.len()+1{return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  let mut total=0u64;let mut names=std::collections::HashSet::new();
  for name in archive.file_names(){if !names.insert(name.to_string())||name!="manifest.json"&&!name.strip_prefix("media/").is_some_and(|p|files.contains_key(p)){return Err("KNOWLEDGE_MEDIA_INVALID".into());}}
  for (name,file) in files{
   if !safe(name)||!file["byteLength"].as_u64().is_some_and(|n|n>0&&n<=MAX as u64){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
   total+=file["byteLength"].as_u64().unwrap();if total>80*1024*1024{return Err("KNOWLEDGE_MEDIA_INVALID".into());}
   let entry=archive.by_name(&format!("media/{name}")).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
   if entry.size()!=file["byteLength"].as_u64().unwrap(){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  }
  for (id,binding) in value["bindings"].as_object().ok_or("KNOWLEDGE_MEDIA_INVALID")?{
   let card=basic["cards"].as_array().unwrap().iter().find(|c|c["id"]==id.as_str()&&c["version"]==binding["version"]).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
   if !matches!(card["visibility"].as_str().unwrap_or("LOGIN"),"GUEST"|"LOGIN"){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
   for key in ["image","demo"]{if let Some(name)=binding[key].as_str(){let path=if key=="demo"{&card["reader"]["demo"]["path"]}else{&card["reader"]["image"]};if path.as_str().and_then(|p|p.strip_prefix("/knowledge-v2/"))!=Some(name){return Err("KNOWLEDGE_MEDIA_INVALID".into());}}}
  }
  Ok(value)
 }).as_ref().map_err(Clone::clone)
}
fn current_card(snapshot:&Value,id:&str,version:u64)->Result<Value,String>{
 snapshot["cards"].as_array().and_then(|cards|cards.iter().find(|c|c["id"]==id&&c["version"].as_u64()==Some(version)
  &&c["canRead"]!=false&&matches!(c["visibility"].as_str().unwrap_or("LOGIN"),"GUEST"|"LOGIN"))).cloned().ok_or("KNOWLEDGE_IMAGE_AUTHORIZATION_REQUIRED".into())
}
pub(crate) fn declared_demo_media(snapshot:&Value,id:&str,version:u64,relative:&str)->Result<String,String>{
 if !safe(relative){return Err("KNOWLEDGE_MEDIA_INVALID".into());}let card=current_card(snapshot,id,version)?;
 let demo=card["reader"]["demo"]["path"].as_str().and_then(|p|p.strip_prefix("/knowledge-v2/")).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 match relative{_ if relative==demo=>Ok("text/html".into()),"runtime/runtime.js"=>Ok("text/javascript".into()),"runtime/runtime.css"=>Ok("text/css".into()),_=>Err("KNOWLEDGE_MEDIA_INVALID".into())}
}
fn bound(card:&Value)->Result<&'static Value,String>{
 let m=manifest()?;let id=card["id"].as_str().ok_or("KNOWLEDGE_MEDIA_INVALID")?;let row=&m["bindings"][id];
 if row["version"]!=card["version"]{return Err("KNOWLEDGE_MEDIA_VERSION_MISMATCH".into());}
 let basic=crate::knowledge_bundle::basic()?.ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let expected=current_card(&basic,id,card["version"].as_u64().ok_or("KNOWLEDGE_MEDIA_INVALID")?)?;
 let fingerprint=|card:&Value|crate::knowledge_bundle_contract::projection_fingerprint(&serde_json::json!({"cards":[card],"retrieval":[]}));
 if fingerprint(card)?!=fingerprint(&expected)?{return Err("KNOWLEDGE_MEDIA_VERSION_MISMATCH".into());}Ok(row)
}
fn data(path:&str)->Result<Option<(Vec<u8>,String)>,String>{
 if PACK.is_empty(){return Ok(None);}let m=manifest()?;let Some(meta)=m["files"].get(path)else{return Ok(None)};
 let mut archive=zip::ZipArchive::new(Cursor::new(PACK)).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
 let mut bytes=Vec::new();archive.by_name(&format!("media/{path}")).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?.take((MAX+1) as u64).read_to_end(&mut bytes).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
 if bytes.len()>MAX||meta["byteLength"].as_u64()!=Some(bytes.len()as u64)||meta["sha256"].as_str()!=Some(hash(&bytes).as_str()){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
 Ok(Some((bytes,meta["mime"].as_str().ok_or("KNOWLEDGE_MEDIA_INVALID")?.to_string())))
}
pub(crate) fn image(snapshot:&Value,id:&str,version:u64,path:&str)->Result<Option<Vec<u8>>,String>{
 if PACK.is_empty(){return Ok(None);}let _reader=READER.lock().map_err(|_|"KNOWLEDGE_MEDIA_BUSY")?;
 let card=current_card(snapshot,id,version)?;
 let binding=match bound(&card){Ok(v)=>v,Err(error)if error=="KNOWLEDGE_MEDIA_VERSION_MISMATCH"=>return Ok(None),Err(error)=>return Err(error)};
 let Some(relative)=path.strip_prefix("/knowledge-v2/")else{return Ok(None)};
 if binding["image"].as_str()!=Some(relative)||card["reader"]["image"].as_str()!=Some(path){return Ok(None);}
 data(relative).and_then(|v|v.map(|(bytes,mime)|if mime=="image/jpeg"&&bytes.starts_with(b"\xff\xd8\xff"){Ok(bytes)}else{Err("KNOWLEDGE_MEDIA_INVALID".into())}).transpose())
}
pub(crate) fn adapt(bytes:Vec<u8>,mime:&str,prefix:&str)->Result<Vec<u8>,String>{
 if matches!(mime,"text/html"|"text/javascript"|"application/javascript"|"text/css"){
  let text=String::from_utf8(bytes).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
  let result=text.replace("/visual-v62/",prefix);
  if result.len()>MAX+1024*1024{return Err("KNOWLEDGE_MEDIA_INVALID".into());}Ok(result.into_bytes())
 }else{Ok(bytes)}
}
fn deliver(app:&tauri::AppHandle,path:&str)->Result<(Vec<u8>,String),String>{
 let _reader=READER.lock().map_err(|_|"KNOWLEDGE_MEDIA_BUSY")?;
 if path.len()>400{return Err("KNOWLEDGE_MEDIA_INVALID".into());}
 let mut split=path.trim_start_matches('/').splitn(2,'/');let scope=split.next().unwrap_or("");let tail=split.next().ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let (member_epoch,tail)=if scope=="member"{let(epoch,rest)=tail.split_once('/').ok_or("KNOWLEDGE_MEDIA_INVALID")?;(Some(epoch.parse::<u64>().map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?),rest)}else if scope=="reader"{(None,tail)}else{return Err("KNOWLEDGE_MEDIA_INVALID".into());};
 let mut parts=tail.splitn(3,'/');let id=parts.next().filter(|id|!id.is_empty()&&id.len()<=64&&id.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-')).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let version=parts.next().and_then(|v|v.parse::<u64>().ok()).filter(|v|*v>0&&*v<9_007_199_254_740_991).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let relative=parts.next().filter(|p|safe(p)).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 if let Some(epoch)=member_epoch{
  let remote=crate::product_account::member_demo_media(app,epoch,id,version,relative)?;
  let (bytes,mime)=if relative.starts_with("visual-v62/"){
   let asset=lite_asset(app,relative)?;crate::product_account::member_demo_media(app,epoch,id,version,relative)?;asset
  }else{remote.ok_or("KNOWLEDGE_MEDIA_INVALID")?};
  return Ok((adapt(bytes,&mime,&format!("/member/{epoch}/{id}/{version}/visual-v62/"))?,mime));
 }
 let access=app.state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>();let generation=access.knowledge_generation();
 let store=app.state::<crate::LocalStorePath>();
 let snapshot=tauri::async_runtime::block_on(access.read_platform_knowledge(&store.0,false))?.ok_or("KNOWLEDGE_AUTHORIZATION_REQUIRED")?;
 let card=current_card(&snapshot,id,version)?;
 let demo=card["reader"]["demo"]["path"].as_str().and_then(|p|p.strip_prefix("/knowledge-v2/")).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 let (bytes,mime)=if relative.starts_with("visual-v62/"){lite_asset(app,relative)?}else{
  declared_demo_media(&snapshot,id,version,relative)?;
  let local=if PACK.is_empty(){None}else{match bound(&card){
   Ok(binding)if binding["demo"].as_str()==Some(demo)=>data(relative)?,
   Ok(_)=>None,Err(error)if error=="KNOWLEDGE_MEDIA_VERSION_MISMATCH"=>None,Err(error)=>return Err(error)
  }};
  let local=local.or_else(||{let mime=declared_demo_media(&snapshot,id,version,relative).ok()?;Some((crate::site_content::read(&format!("knowledge-v2/{relative}"))?,mime))});
  if let Some(value)=local{value}else{tauri::async_runtime::block_on(access.read_declared_knowledge_media(&store.0,id,version,relative))?}
 };
 let confirmed=tauri::async_runtime::block_on(access.read_platform_knowledge(&store.0,false))?.ok_or("KNOWLEDGE_AUTHORIZATION_REQUIRED")?;
 let next=current_card(&confirmed,id,version)?;
 if next["reader"]["demo"]["path"]!=card["reader"]["demo"]["path"]||generation!=access.knowledge_generation(){return Err("LOOPBACK_STALE_OPERATION".into());}
 Ok((adapt(bytes,&mime,&format!("/reader/{id}/{version}/visual-v62/"))?,mime))
}
pub(crate) fn register(builder:tauri::Builder<tauri::Wry>)->tauri::Builder<tauri::Wry>{
 builder.register_asynchronous_uri_scheme_protocol("knowledge-basic",|context,request,responder|{
  let app=context.app_handle().clone();let allowed=context.webview_label()=="main"&&request.method()==tauri::http::Method::GET;
  let origin=request.headers().get("origin").and_then(|v|v.to_str().ok()).map(str::to_string);
  let destination=request.headers().get("sec-fetch-dest").and_then(|v|v.to_str().ok()).unwrap_or("").to_string();
  let mode=request.headers().get("sec-fetch-mode").and_then(|v|v.to_str().ok()).unwrap_or("").to_string();
  tauri::async_runtime::spawn_blocking(move||{
   let result=if allowed{deliver(&app,request.uri().path())}else{Err("KNOWLEDGE_MEDIA_INVALID".into())};
   let mut cors=false;
   let mut response=match result{
    Ok((bytes,mime)) if transport_policy(&mime,&destination,&mode,origin.as_deref()).0=>{cors=transport_policy(&mime,&destination,&mode,origin.as_deref()).1;tauri::http::Response::builder().status(200).header("Content-Type",mime)
     .header("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' http://knowledge-basic.localhost; style-src 'unsafe-inline' http://knowledge-basic.localhost; img-src data: blob: http://knowledge-basic.localhost; connect-src http://knowledge-basic.localhost; frame-src http://knowledge-basic.localhost; object-src 'none'; base-uri 'none'; form-action 'none'").body(bytes).unwrap()},
    _=>tauri::http::Response::builder().status(403).body(b"Knowledge authorization or matching bundled media unavailable".to_vec()).unwrap()
   };
   response.headers_mut().insert("Cache-Control", "private, no-store".parse().unwrap());response.headers_mut().insert("X-Content-Type-Options","nosniff".parse().unwrap());
   if cors{response.headers_mut().insert("Access-Control-Allow-Origin","null".parse().unwrap());}
   responder.respond(response);
  });
 })
}
fn transport_policy(mime:&str,dest:&str,mode:&str,origin:Option<&str>)->(bool,bool){
 if mime=="text/html"{return (origin.is_none()&&(matches!(dest,"iframe"|"frame"|"document")||dest.is_empty()&&(mode.is_empty()||mode=="navigate")),false);}
 let dependency=matches!((dest,mime),("script","text/javascript"|"application/javascript")|("style","text/css")|("image","image/jpeg"|"image/png"|"image/webp"|"image/svg+xml")|("font","font/woff2")|("empty","model/gltf-binary"|"application/json"|"application/octet-stream"));
 (origin.is_none()||dependency,origin==Some("null")&&dependency)
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn knowledge_private_html_is_navigation_only_and_never_cors_readable(){assert_eq!(transport_policy("text/html","iframe","navigate",None),(true,false));assert_eq!(transport_policy("text/html","empty","cors",Some("null")),(false,false));assert_eq!(transport_policy("text/javascript","script","cors",Some("null")),(true,true));assert_eq!(transport_policy("text/javascript","empty","cors",Some("null")),(false,false));}
 #[test]fn basic_media_transport_changes_only_root_resource_urls(){let bytes=b"const power=125; const path='/visual-v62/storage.html?asset=cabinet';".to_vec();let adapted=String::from_utf8(adapt(bytes,"text/javascript","/reader/ES-GUIDE/1/visual-v62/").unwrap()).unwrap();assert!(adapted.contains("power=125"));assert!(adapted.contains("/reader/ES-GUIDE/1/visual-v62/storage.html?asset=cabinet"));assert_eq!(adapt(vec![0,1,2],"model/gltf-binary","/reader/X/1/").unwrap(),vec![0,1,2]);}
 #[test]
 #[ignore="requires the approved R81 private media pack"]
 fn knowledge_basic_media_exact_release_binds_id_version_and_excludes_member(){
  let basic=crate::knowledge_bundle::basic().unwrap().unwrap();let m=manifest().unwrap();assert_eq!(m["files"].as_object().unwrap().len(),166);
  let (id,binding)=m["bindings"].as_object().unwrap().iter().find(|(_,v)|v["image"].as_str().is_some_and(|p|m["files"].get(p).is_some())).unwrap();
  let version=binding["version"].as_u64().unwrap();let path=format!("/knowledge-v2/{}",binding["image"].as_str().unwrap());assert!(image(&basic,id,version,&path).unwrap().is_some());
  let mut locked=basic.clone();let card=locked["cards"].as_array_mut().unwrap().iter_mut().find(|c|c["id"]==id.as_str()).unwrap();card["canRead"]=Value::Bool(false);
  assert!(image(&locked,id,version,&path).is_err());assert!(image(&basic,id,version+1,&path).is_err());
 }
}
