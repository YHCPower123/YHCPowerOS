//! Read only the image declared by a cached article; transport stays on the compiled platform origin.
use serde_json::Value;
pub(crate) const MAX_IMAGE:usize=1024*1024;
const INVALID:&str="KNOWLEDGE_IMAGE_INVALID";
pub(crate) fn declared(snapshot:&Value,id:&str,version:u64,size:&str)->Result<(String,bool),String>{
 let field=match size{"thumbs"=>"thumbnail","covers"=>"image",_=>return Err(INVALID.into())};
 let card=snapshot["cards"].as_array().and_then(|rows|rows.iter().find(|row|row["id"]==id&&row["version"].as_u64()==Some(version))).ok_or(INVALID)?;
 if size=="covers"&&(card["canRead"]!=true||!matches!(card["visibility"].as_str(),Some("GUEST"|"LOGIN"))){return Err("KNOWLEDGE_IMAGE_AUTHORIZATION_REQUIRED".into());}
 let path=card["reader"][field].as_str().ok_or(INVALID)?;
 let prefix=format!("/knowledge-v2/assets/{size}/");
 let stem=path.strip_prefix(&prefix).and_then(|name|name.strip_suffix("-landscape.jpg")).ok_or(INVALID)?;
 if path.len()>240||stem.is_empty()||!stem.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'-'){return Err(INVALID.into());}
 Ok((path.into(),size=="thumbs"||card["visibility"]=="GUEST"))
}
pub(crate) async fn fetch(request:reqwest::RequestBuilder)->Result<Vec<u8>,String>{
 let mut response=request.send().await.map_err(|_|"KNOWLEDGE_IMAGE_FETCH_FAILED")?;
 if response.status()!=200{return Err(format!("LOOPBACK_HTTP_{}",response.status().as_u16()));}
 if !response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).is_some_and(|v|v.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("image/jpeg"))
  ||response.content_length().is_some_and(|n|n>MAX_IMAGE as u64){return Err(INVALID.into());}
 let mut bytes=Vec::new();
 while let Some(chunk)=response.chunk().await.map_err(|_|"KNOWLEDGE_IMAGE_FETCH_FAILED")?{
  if chunk.len()>MAX_IMAGE-bytes.len(){return Err(INVALID.into());}bytes.extend_from_slice(&chunk);
 }
 if bytes.len()<4||!bytes.starts_with(&[255,216,255])||!bytes.ends_with(&[255,217]){return Err(INVALID.into());}
 Ok(bytes)
}
#[cfg(test)]mod tests{
 use super::*;use serde_json::json;use std::{io::{Read,Write},net::TcpListener};
 fn article()->Value{json!({"cards":[{"id":"ES-GUIDE","version":1,"visibility":"LOGIN","canRead":true,"reader":{"thumbnail":"/knowledge-v2/assets/thumbs/es-guide-landscape.jpg","image":"/knowledge-v2/assets/covers/es-guide-landscape.jpg"}}]})}
 #[test]fn rejects_undeclared_versions_paths_and_unreadable_covers(){let mut s=article();assert!(declared(&s,"ES-GUIDE",2,"covers").is_err());assert!(declared(&s,"OTHER",1,"covers").is_err());assert!(declared(&s,"ES-GUIDE",1,"runtime").is_err());s["cards"][0]["canRead"]=json!(false);assert!(declared(&s,"ES-GUIDE",1,"covers").is_err());assert!(declared(&s,"ES-GUIDE",1,"thumbs").unwrap().1);s["cards"][0]["canRead"]=json!(true);for path in ["https://example.com/a.jpg","/knowledge-v2/assets/covers/../secret-landscape.jpg","/knowledge-v2/assets/covers/es-guide-landscape.jpg?token=x"]{s["cards"][0]["reader"]["image"]=json!(path);assert!(declared(&s,"ES-GUIDE",1,"covers").is_err());}}
 #[test]fn does_not_treat_signin_as_oem_cover_entitlement(){let mut s=article();s["cards"][0]["visibility"]=json!("OEM");assert!(declared(&s,"ES-GUIDE",1,"covers").is_err());}
 #[test]fn separates_public_thumbnails_from_authenticated_covers(){assert!(declared(&article(),"ES-GUIDE",1,"thumbs").unwrap().1);assert!(!declared(&article(),"ES-GUIDE",1,"covers").unwrap().1);}
 fn response(status:&str,mime:&str,body:&[u8],length:usize)->Result<Vec<u8>,String>{let listener=TcpListener::bind("127.0.0.1:0").unwrap();let addr=listener.local_addr().unwrap();let raw=format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n").into_bytes();let body=body.to_vec();let handle=std::thread::spawn(move||{let(mut socket,_)=listener.accept().unwrap();let mut request=[0;4096];let _=socket.read(&mut request);let _=socket.write_all(&raw);let _=socket.write_all(&body);});let result=tauri::async_runtime::block_on(fetch(reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().unwrap().get(format!("http://{addr}/image"))));handle.join().unwrap();result}
 #[test]fn rejects_the_observed_200_html_fallback(){assert_eq!(response("200 OK","text/html",b"<html/>",7).unwrap_err(),INVALID);}
 #[test]fn reads_only_bounded_jpeg_and_rejects_denials_redirects_and_forged_mime(){let jpeg=[255,216,255,224,255,217];assert_eq!(response("200 OK","image/jpeg",&jpeg,jpeg.len()).unwrap(),jpeg);assert!(response("200 OK","image/jpeg",b"<html/>",7).is_err());assert!(response("200 OK","image/jpeg",&jpeg,MAX_IMAGE+1).is_err());assert_eq!(response("401 Unauthorized","image/jpeg",&jpeg,jpeg.len()).unwrap_err(),"LOOPBACK_HTTP_401");assert_eq!(response("302 Found","image/jpeg",&jpeg,jpeg.len()).unwrap_err(),"LOOPBACK_HTTP_302");}
}
