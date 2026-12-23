//! Independent, window-owned ephemeral analysis. No project receipts or writers.
use serde_json::{json,Value};
use std::{collections::BTreeMap,path::Path,sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering}}};
use crate::{coupled_resident::{Host,Seat},formal_runtime};
fn invalid()->String{"OPTIMIZATION_REQUEST_INVALID".into()}
fn fields(v:&Value,names:&[&str])->bool{v.as_object().is_some_and(|m|m.len()==names.len()&&names.iter().all(|n|m.contains_key(*n)))}
pub(crate) fn validate(action:&str,p:&Value)->Result<(),String>{
 let names=match action{"open"=>vec!["countryCode","pluginReleaseId","pluginSha256"],"dispose"=>vec!["sessionId"],"physical"=>vec!["sessionId","generation","request"],"finance"=>{let mut n=vec!["sessionId","generation","request"];if let Some(b)=p.get("financialBinding"){crate::financial_capability::validate_binding_shape(b)?;n.push("financialBinding");}n},_=>return Err(invalid())};
 if !fields(p,&names){return Err(invalid());}
 if action=="open"{if p["pluginReleaseId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||p["pluginSha256"].as_str().is_none_or(|s|s.len()!=64||!s.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c))){return Err(invalid());}let c=p["countryCode"].as_str().ok_or_else(invalid)?;if c.len()!=2||!c.bytes().all(|b|b.is_ascii_uppercase()){return Err(invalid());}}
 else{if p["sessionId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()){return Err(invalid());}if action!="dispose"&&p["generation"].as_u64().is_none_or(|g|g==0||g>1024){return Err(invalid());}}
 Ok(())
}
pub(crate) struct Session{pub(crate) id:String,pub(crate) country:String,pub(crate) ticket:u64,pub(crate) plugin_release:String,pub(crate) plugin_sha:String,host:Seat,epoch:AtomicU64,closed:AtomicBool,physical_count:AtomicU64}
impl Session{
 pub(crate) fn current(&self,g:u64)->Result<(),String>{if self.closed.load(Ordering::Acquire)||self.epoch.load(Ordering::Acquire)!=g{Err("OPTIMIZATION_CANCELLED".into())}else{Ok(())}}
 pub(crate) fn execute(&self,action:&str,p:&Value)->Result<Value,String>{
  let g=p["generation"].as_u64().ok_or_else(invalid)?;let old=self.epoch.load(Ordering::Acquire);if g<=old||self.epoch.compare_exchange(old,g,Ordering::AcqRel,Ordering::Acquire).is_err(){return Err("OPTIMIZATION_CANCELLED".into());}self.current(g)?;
  if action=="physical"&&self.physical_count.fetch_add(1,Ordering::AcqRel)>=49{return Err("OPTIMIZATION_POINT_LIMIT".into());}
  let v=self.host.call(g,action,json!({"raw":p["request"]}))?;self.current(g)?;Ok(v)
 }
 fn stop(&self){self.closed.store(true,Ordering::Release);self.host.stop();}
}
#[derive(Default)]pub(crate) struct AnalysisJobs{sessions:Mutex<BTreeMap<String,Arc<Session>>>}
impl AnalysisJobs{
 pub(crate) fn open(&self,resources:&Path,owner:&str,country:&str,ticket:u64,plugin_release:&str,plugin_sha:&str)->Result<Value,String>{
  // Validates the fixed package and DLL source identity before spawning.
  let manifest=formal_runtime::resident_runtime_manifest(resources)?;let _=manifest;
  let host=Host::spawn(resources,"optimization")?;let session=Arc::new(Session{id:uuid::Uuid::new_v4().to_string(),country:country.into(),ticket,plugin_release:plugin_release.into(),plugin_sha:plugin_sha.into(),host,epoch:AtomicU64::new(0),closed:AtomicBool::new(false),physical_count:AtomicU64::new(0)});
  let mut sessions=self.sessions.lock().map_err(|_|invalid())?;if let Some(old)=sessions.insert(owner.into(),session.clone()){old.stop();}Ok(json!({"sessionId":session.id}))
 }
 pub(crate) fn get(&self,owner:&str,id:&str)->Result<Arc<Session>,String>{self.sessions.lock().map_err(|_|invalid())?.get(owner).filter(|s|s.id==id&&!s.closed.load(Ordering::Acquire)).cloned().ok_or_else(||"OPTIMIZATION_SESSION_INVALID".into())}
 pub(crate) fn dispose(&self,owner:&str,id:&str)->Result<Value,String>{let s=self.get(owner,id)?;s.stop();let mut sessions=self.sessions.lock().map_err(|_|invalid())?;if sessions.get(owner).is_some_and(|v|v.id==id){sessions.remove(owner);}Ok(json!({"disposed":true}))}
 pub(crate) fn cancel(&self,owner:&str){if let Ok(mut sessions)=self.sessions.lock(){if let Some(s)=sessions.remove(owner){s.stop();}}}
 pub(crate) fn cancel_all(&self){if let Ok(mut sessions)=self.sessions.lock(){for(_,s)in std::mem::take(&mut *sessions){s.stop();}}}
}
impl Drop for AnalysisJobs{fn drop(&mut self){self.cancel_all();}}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn strict_actions_and_ownership(){let id=uuid::Uuid::new_v4().to_string();assert!(validate("open",&json!({"countryCode":"CN","pluginReleaseId":id,"pluginSha256":"a".repeat(64)})).is_ok());assert!(validate("open",&json!({"countryCode":"CN","path":"other"})).is_err());assert!(validate("physical",&json!({"sessionId":id,"generation":1,"request":{}})).is_ok());assert!(validate("physical",&json!({"sessionId":id,"generation":0,"request":{}})).is_err());let jobs=AnalysisJobs::default();assert!(jobs.get("other",&id).is_err());assert!(jobs.dispose("other",&id).is_err());}
}
