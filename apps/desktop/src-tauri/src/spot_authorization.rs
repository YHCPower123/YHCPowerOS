//! Native-only offline READ receipt. No credential material is persisted.
use serde_json::{json,Value};
use std::{fs,path::Path,time::{SystemTime,UNIX_EPOCH}};
pub fn now()->Result<u64,String>{SystemTime::now().duration_since(UNIX_EPOCH).map(|v|v.as_secs()).map_err(|_|"SPOT_CLOCK_INVALID".into())}
pub fn validate(receipt:&Value,country:&str,at:u64,profile:crate::loopback_access::Profile)->Result<(),String>{
 if receipt["contractVersion"]!="1.0.0"||receipt["environment"]!=profile.environment||receipt["origin"]!=profile.origin||!profile.valid_receipt_credential(receipt)||receipt["clientId"]!=profile.client||receipt["featureCode"]!="REALTIME_TARIFF"||receipt["operation"]!="READ"||receipt["countryCode"]!=country||!matches!(country,"CN"|"VN")||receipt["scope"]!=json!({"scopeType":"GLOBAL","ownerOemId":null}){return Err("SPOT_AUTHORIZATION_SCOPE_INVALID".into());}
 uuid::Uuid::parse_str(receipt["subjectId"].as_str().ok_or("SPOT_AUTHORIZATION_SUBJECT_INVALID")?).map_err(|_|"SPOT_AUTHORIZATION_SUBJECT_INVALID")?;
 let issued=receipt["issuedAtEpochSeconds"].as_u64().ok_or("SPOT_AUTHORIZATION_EXPIRY_INVALID")?;let expires=receipt["expiresAtEpochSeconds"].as_u64().ok_or("SPOT_AUTHORIZATION_EXPIRY_INVALID")?;
 if !profile.valid_receipt_at(receipt,issued,expires,at){return Err("SPOT_AUTHORIZATION_EXPIRED".into());}Ok(())
}
fn path(root:&Path,country:&str)->Result<std::path::PathBuf,String>{if !matches!(country,"CN"|"VN"){return Err("SPOT_AUTHORIZATION_SCOPE_INVALID".into());}Ok(root.join(format!("spot-authorization-{country}.dpapi")))}
pub fn revoke(root:&Path)->Result<(),String>{for country in ["CN","VN"]{let p=path(root,country)?;if p.exists(){fs::remove_file(p).map_err(|_|"SPOT_AUTHORIZATION_REVOKE_FAILED")?;}}Ok(())}
pub fn revoke_country(root:&Path,country:&str)->Result<(),String>{let p=path(root,country)?;if p.exists(){fs::remove_file(p).map_err(|_|"SPOT_AUTHORIZATION_REVOKE_FAILED")?;}Ok(())}
pub fn store(root:&Path,country:&str,receipt:&Value,epoch:u64,profile:crate::loopback_access::Profile)->Result<(),String>{let at=now()?;validate(receipt,country,at,profile)?;fs::create_dir_all(root).map_err(|_|"SPOT_AUTHORIZATION_WRITE_FAILED")?;write_sealed(&path(root,country)?,&json!({"receipt":receipt,"lastSeenEpochSeconds":at,"authorizationEpoch":epoch}))}
pub fn read(root:&Path,country:&str,profile:crate::loopback_access::Profile)->Result<(Value,u64),String>{
 let p=path(root,country)?;let bytes=fs::read(&p).map_err(|_|"SPOT_AUTHORIZATION_REQUIRED")?;if bytes.len()>8192{return Err("SPOT_AUTHORIZATION_INVALID".into());}
 let raw=seal(&bytes,false)?;let value:Value=serde_json::from_slice(&raw).map_err(|_|"SPOT_AUTHORIZATION_INVALID")?;let at=now()?;
 if value["lastSeenEpochSeconds"].as_u64().is_none_or(|last|at<last){return Err("SPOT_CLOCK_ROLLBACK".into());}validate(&value["receipt"],country,at,profile)?;let epoch=value["authorizationEpoch"].as_u64().ok_or("SPOT_AUTHORIZATION_EPOCH_INVALID")?;write_sealed(&p,&json!({"receipt":value["receipt"],"lastSeenEpochSeconds":at,"authorizationEpoch":epoch}))?;Ok((value["receipt"].clone(),epoch))
}
#[cfg(test)]
pub(crate) fn seal_fixture_receipt(root:&Path,country:&str,receipt:&Value,epoch:u64)->Result<(),String>{
 fs::create_dir_all(root).map_err(|_|"SPOT_AUTHORIZATION_WRITE_FAILED")?;
 write_sealed(&path(root,country)?,&json!({"receipt":receipt,"lastSeenEpochSeconds":now()?,"authorizationEpoch":epoch}))
}
fn write_sealed(path:&Path,value:&Value)->Result<(),String>{let bytes=seal(value.to_string().as_bytes(),true)?;let temporary=path.with_extension(format!("{}.part",uuid::Uuid::new_v4()));fs::write(&temporary,bytes).map_err(|_|"SPOT_AUTHORIZATION_WRITE_FAILED")?;
 // Windows ReplaceFileW is atomic for an existing grant; rename for a first grant.
 let outcome=replace_file(&temporary,path);if temporary.exists(){let _=fs::remove_file(&temporary);}outcome
}
#[cfg(windows)]
fn replace_file(source:&Path,target:&Path)->Result<(),String>{use std::os::windows::ffi::OsStrExt;let s=source.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();let t=target.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();#[link(name="kernel32")] unsafe extern "system"{fn MoveFileExW(old:*const u16,new:*const u16,flags:u32)->i32;}if unsafe{MoveFileExW(s.as_ptr(),t.as_ptr(),1|8)}==0{Err("SPOT_AUTHORIZATION_WRITE_FAILED".into())}else{Ok(())}}
#[cfg(not(windows))]
fn replace_file(source:&Path,target:&Path)->Result<(),String>{fs::rename(source,target).map_err(|_|"SPOT_AUTHORIZATION_WRITE_FAILED".into())}
#[cfg(windows)]
fn seal(bytes:&[u8],protect:bool)->Result<Vec<u8>,String>{
 use std::ffi::c_void;
 #[repr(C)] struct Blob{size:u32,data:*mut u8}
 #[link(name="crypt32")] unsafe extern "system"{fn CryptProtectData(input:*const Blob,description:*const u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;fn CryptUnprotectData(input:*const Blob,description:*mut *mut u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;}
 #[link(name="kernel32")] unsafe extern "system"{fn LocalFree(memory:*mut c_void)->*mut c_void;}
 let input=Blob{size:bytes.len().try_into().map_err(|_|"SPOT_AUTHORIZATION_INVALID")?,data:bytes.as_ptr() as *mut u8};let entropy_bytes=b"YHCPowerOS LOCAL SPOT READ v1";let entropy=Blob{size:entropy_bytes.len() as u32,data:entropy_bytes.as_ptr() as *mut u8};let mut output=Blob{size:0,data:std::ptr::null_mut()};
 // SAFETY: bounded live input/entropy slices and correctly laid out Blob outputs;
 // DPAPI allocates output with LocalAlloc; it is copied and always LocalFree'd.
 let result=unsafe{if protect{CryptProtectData(&input,std::ptr::null(),&entropy,std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)}else{CryptUnprotectData(&input,std::ptr::null_mut(),&entropy,std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)}};
 if result==0{return Err("SPOT_AUTHORIZATION_SEAL_INVALID".into());}
 let decoded=unsafe{std::slice::from_raw_parts(output.data,output.size as usize).to_vec()};unsafe{LocalFree(output.data as *mut c_void)};Ok(decoded)
}
#[cfg(not(windows))] fn seal(_bytes:&[u8],_protect:bool)->Result<Vec<u8>,String>{Err("SPOT_OFFLINE_WINDOWS_REQUIRED".into())}
#[cfg(test)] mod tests{use super::*;
 fn local()->crate::loopback_access::Profile{crate::loopback_access::Profile::named("local").unwrap()}
 fn receipt()->Value{json!({"contractVersion":"1.0.0","environment":"local","origin":"http://127.0.0.1:18205","credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"REALTIME_TARIFF","operation":"READ","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":100,"expiresAtEpochSeconds":604900})}
 #[test] fn spot_receipt_expiry_scope_and_operation_are_exact(){let original=receipt();assert!(validate(&original,"CN",100,local()).is_ok());assert!(validate(&original,"CN",604899,local()).is_ok());assert!(validate(&original,"CN",604900,local()).is_err());assert!(validate(&original,"CN",99,local()).is_err());assert!(validate(&original,"VN",200,local()).is_err());for key in ["subjectId","credentialId","operation","origin","environment"]{let mut value=original.clone();value[key]=json!("unexpected");assert!(validate(&value,"CN",200,local()).is_err());}}
 #[cfg(windows)] #[test] fn spot_receipt_dpapi_tamper_fails_without_persisting_secret(){let raw=receipt().to_string();let mut bytes=seal(raw.as_bytes(),true).unwrap();assert_eq!(seal(&bytes,false).unwrap(),raw.as_bytes());assert!(!String::from_utf8_lossy(&bytes).contains("subjectId"));let middle=bytes.len()/2;bytes[middle]^=1;assert!(seal(&bytes,false).is_err());}
}
