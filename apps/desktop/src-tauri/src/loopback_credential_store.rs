//! Native-only remembered login material. Never a grant or offline permission.
use crate::loopback_access::Profile;
use serde::{Deserialize,Serialize};
use std::sync::Arc;

pub(crate) trait CredentialVault:Send+Sync {
 fn read(&self,target:&str)->Result<Option<Vec<u8>>,String>;
 fn write(&self,target:&str,bytes:&[u8])->Result<(),String>;
 fn delete(&self,target:&str)->Result<(),String>;
}
pub(crate) fn target(profile:Profile)->String {
 format!("YHCPowerOS:Desktop:Loopback:v1:{}:{}:{}:{}",profile.environment,profile.origin,profile.client,profile.credential)
}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
pub(crate) struct SavedCredential {
 contract_version:u8,environment:String,origin:String,client_id:String,credential_id:String,
 saved_at:u64,pub(crate) expires_at:u64,pub(crate) secret:String,
}
impl SavedCredential {
 pub(crate) fn encode(profile:Profile,secret:&str,expires_at:u64,at:u64)->Result<Vec<u8>,String>{
  let value=Self{contract_version:1,environment:profile.environment.into(),origin:profile.origin.into(),
   client_id:profile.client.into(),credential_id:profile.credential.into(),saved_at:at,expires_at,secret:secret.into()};
  value.validate(profile,at)?;serde_json::to_vec(&value).map_err(|_|"CREDENTIAL_INVALID".into())
 }
 fn validate(&self,profile:Profile,at:u64)->Result<(),String>{
  if self.contract_version!=1||self.environment!=profile.environment||self.origin!=profile.origin
   ||self.client_id!=profile.client||self.credential_id!=profile.credential
   ||self.secret.len()!=43||!self.secret.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')
   ||self.expires_at<=self.saved_at||at<self.saved_at{return Err("CREDENTIAL_INVALID".into());}
  if at>=self.expires_at{return Err("CREDENTIAL_EXPIRED".into());}Ok(())
 }
}
pub(crate) fn read_valid(vault:&dyn CredentialVault,profile:Profile,at:u64)->Result<Option<SavedCredential>,String>{
 let Some(bytes)=vault.read(&target(profile))? else{return Ok(None)};
 if bytes.len()>2560{return Err("CREDENTIAL_INVALID".into());}
 let value:SavedCredential=serde_json::from_slice(&bytes).map_err(|_|"CREDENTIAL_INVALID")?;
 value.validate(profile,at)?;Ok(Some(value))
}
#[cfg(windows)]
pub(crate) struct WindowsVault;
#[cfg(windows)]
impl CredentialVault for WindowsVault {
 fn read(&self,target:&str)->Result<Option<Vec<u8>>,String>{
  use windows_sys::Win32::{Foundation::{GetLastError,ERROR_NOT_FOUND},Security::Credentials::{CredReadW,CredFree,CREDENTIALW,CRED_TYPE_GENERIC}};
  let name=wide(target)?;let mut record:*mut CREDENTIALW=std::ptr::null_mut();
  // Win32 owns this allocation. Bound the copy and always release it.
  unsafe {
   if CredReadW(name.as_ptr(),CRED_TYPE_GENERIC,0,&mut record)==0 {
    return if GetLastError()==ERROR_NOT_FOUND{Ok(None)}else{Err("CREDENTIAL_READ_FAILED".into())};
   }
   if record.is_null(){return Err("CREDENTIAL_READ_FAILED".into());}
   let value=&*record;
   let bytes=if value.Type!=CRED_TYPE_GENERIC||value.CredentialBlobSize>2560
    ||value.CredentialBlobSize==0||value.CredentialBlob.is_null(){Err("CREDENTIAL_INVALID".into())}
    else{Ok(Some(std::slice::from_raw_parts(value.CredentialBlob,value.CredentialBlobSize as usize).to_vec()))};
   CredFree(record.cast());bytes
  }
 }
 fn write(&self,target:&str,bytes:&[u8])->Result<(),String>{
  use windows_sys::Win32::Security::Credentials::{CredWriteW,CREDENTIALW,CRED_TYPE_GENERIC,CRED_PERSIST_LOCAL_MACHINE};
  if bytes.is_empty()||bytes.len()>2560{return Err("CREDENTIAL_INVALID".into());}
  let mut name=wide(target)?;let mut value:CREDENTIALW=unsafe{std::mem::zeroed()};
  value.Type=CRED_TYPE_GENERIC;value.TargetName=name.as_mut_ptr();value.Persist=CRED_PERSIST_LOCAL_MACHINE;
  value.CredentialBlobSize=bytes.len() as u32;value.CredentialBlob=bytes.as_ptr().cast_mut();
  if unsafe{CredWriteW(&value,0)}==0{return Err("CREDENTIAL_WRITE_FAILED".into());}Ok(())
 }
 fn delete(&self,target:&str)->Result<(),String>{
  use windows_sys::Win32::{Foundation::{GetLastError,ERROR_NOT_FOUND},Security::Credentials::{CredDeleteW,CRED_TYPE_GENERIC}};
  let name=wide(target)?;
  if unsafe{CredDeleteW(name.as_ptr(),CRED_TYPE_GENERIC,0)}==0&&unsafe{GetLastError()}!=ERROR_NOT_FOUND{return Err("CREDENTIAL_DELETE_FAILED".into());}Ok(())
 }
}
#[cfg(windows)]
fn wide(value:&str)->Result<Vec<u16>,String>{
 if value.is_empty()||value.contains('\0'){return Err("CREDENTIAL_INVALID".into());}
 Ok(value.encode_utf16().chain(std::iter::once(0)).collect())
}
#[cfg(all(not(test),windows))]
pub(crate) fn platform_vault()->Arc<dyn CredentialVault>{Arc::new(WindowsVault)}
#[cfg(all(not(test),not(windows)))]
pub(crate) fn platform_vault()->Arc<dyn CredentialVault>{
 struct Unsupported;
 impl CredentialVault for Unsupported {
  fn read(&self,_:&str)->Result<Option<Vec<u8>>,String>{Err("CREDENTIAL_WINDOWS_REQUIRED".into())}
  fn write(&self,_:&str,_:&[u8])->Result<(),String>{Err("CREDENTIAL_WINDOWS_REQUIRED".into())}
  fn delete(&self,_:&str)->Result<(),String>{Err("CREDENTIAL_WINDOWS_REQUIRED".into())}
 }
 Arc::new(Unsupported)
}
// Unit/network fixtures never access a real user's login. Only the OS adapter
// is replaced; the actual connection and authorization workflow remains real.
#[cfg(test)]
pub(crate) fn platform_vault()->Arc<dyn CredentialVault>{Arc::new(tests::MemoryVault::default())}
#[cfg(test)]
pub(crate) mod tests {
 use super::*;
 use std::{collections::HashMap,sync::Mutex};
 #[derive(Default)]pub(crate) struct MemoryVault {values:Mutex<HashMap<String,Vec<u8>>>}
 impl CredentialVault for MemoryVault {
  fn read(&self,key:&str)->Result<Option<Vec<u8>>,String>{Ok(self.values.lock().unwrap().get(key).cloned())}
  fn write(&self,key:&str,value:&[u8])->Result<(),String>{self.values.lock().unwrap().insert(key.into(),value.to_vec());Ok(())}
  fn delete(&self,key:&str)->Result<(),String>{self.values.lock().unwrap().remove(key);Ok(())}
 }
 #[test] fn saved_material_binds_every_profile_atom_and_keeps_the_server_expiry(){
  let profile=Profile::named("local").unwrap();let vault=MemoryVault::default();
  let bytes=SavedCredential::encode(profile,&"S".repeat(43),200,100).unwrap();vault.write(&target(profile),&bytes).unwrap();
  let value=read_valid(&vault,profile,199).unwrap().unwrap();assert_eq!(value.expires_at,200);
  assert!(read_valid(&vault,profile,200).err().unwrap().contains("EXPIRED"));assert!(read_valid(&vault,profile,99).err().unwrap().contains("INVALID"));
  for field in ["environment","origin","clientId","credentialId","contractVersion","secret"] {
   let mut broken:serde_json::Value=serde_json::from_slice(&bytes).unwrap();broken[field]=serde_json::json!("wrong");
   vault.write(&target(profile),&serde_json::to_vec(&broken).unwrap()).unwrap();assert!(read_valid(&vault,profile,150).is_err(),"{field}");
  }
 }
 #[test] fn namespaces_never_cross_environment_and_unparseable_material_is_not_a_grant(){
  let local=Profile::named("local").unwrap();let staging=Profile::named("staging").unwrap();let vault=MemoryVault::default();
  vault.write(&target(local),&SavedCredential::encode(local,&"S".repeat(43),200,100).unwrap()).unwrap();
  assert_ne!(target(local),target(staging));assert!(read_valid(&vault,staging,150).unwrap().is_none());
  vault.write(&target(local),b"{invalid").unwrap();assert!(read_valid(&vault,local,150).is_err());
  vault.write(&target(local),&vec![0;2561]).unwrap();assert!(read_valid(&vault,local,150).is_err());
  vault.delete(&target(local)).unwrap();assert!(read_valid(&vault,local,150).unwrap().is_none());
 }
 #[cfg(windows)]
 #[test] fn windows_vault_roundtrip_uses_only_a_unique_synthetic_target(){
  struct Cleanup(String);impl Drop for Cleanup{fn drop(&mut self){let _=WindowsVault.delete(&self.0);}}
  let key=format!("YHCPowerOS:SYNTHETIC:credential-test:{}",uuid::Uuid::new_v4());let _cleanup=Cleanup(key.clone());
  let vault=WindowsVault;assert!(vault.read(&key).unwrap().is_none());vault.write(&key,b"SYNTHETIC_ONLY_NOT_A_REAL_CREDENTIAL").unwrap();
  assert_eq!(vault.read(&key).unwrap().unwrap(),b"SYNTHETIC_ONLY_NOT_A_REAL_CREDENTIAL");vault.delete(&key).unwrap();assert!(vault.read(&key).unwrap().is_none());
 }
}
