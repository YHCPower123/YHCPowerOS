//! Process-local receipts. This module never runs calculations or writes a database.

/// Metadata from an already-qualified, freshly read archive. No receipt registry
/// is mutated: existing report/input capabilities remain owned by their caller.
pub(crate) fn current_saved_receipt(opened:&serde_json::Value)->Result<serde_json::Value,String>{
 let a=&opened["archive"];let d=&opened["draft"];
 if a.is_null()||a["draftRevision"]!=d["revision"]||a["content"]!=d["content"]{return Ok(serde_json::Value::Null);}
 Ok(serde_json::json!({"projectVersionId":a["projectVersionId"],"draftRevision":a["draftRevision"],
  "archiveSha256":opened["archiveSha256"],"inputFingerprint":a["inputFingerprint"]}))
}

#[cfg(test)]
mod owned_saved_view_tests{
 use super::*;
 #[test]fn local_mcp_receipt_metadata_keeps_existing_read_capabilities_and_rejects_old_input(){
  let project=uuid::Uuid::new_v4().to_string();let hash="a".repeat(64);
  let mut records=ProjectCalculationReceipts::default();let token=records.begin_open("main");
  let mut opened=json!({"draft":{"projectId":project,"revision":7,"content":{"synthetic":true}},
   "archive":{"projectVersionId":uuid::Uuid::new_v4().to_string(),"draftRevision":7,"content":{"synthetic":true},"inputFingerprint":hash},"archiveSha256":hash});
  records.opened.insert("main".into(),SavedOpen{token:token.clone(),opened:std::sync::Arc::new(opened.clone()),draft_source:None});
  let result=current_saved_receipt(&opened).unwrap();assert_eq!(result["archiveSha256"],hash);assert!(result.get("readToken").is_none());
  assert!(records.opened_read("main",&project,&token).is_ok());
  opened["draft"]["revision"]=json!(8);assert!(current_saved_receipt(&opened).unwrap().is_null());
  opened["draft"]["revision"]=json!(7);opened["draft"]["content"]["synthetic"]=json!(false);assert!(current_saved_receipt(&opened).unwrap().is_null());
  assert!(records.opened_read("main",&project,&token).is_ok());
 }
 #[test]fn prewarm_binding_keeps_same_saved_input_readable_until_explicit_release(){
  let project=uuid::Uuid::new_v4().to_string();let fingerprint="a".repeat(64);
  let mut receipts=ProjectCalculationReceipts::default();let read=receipts.begin_open("main");
  let opened=std::sync::Arc::new(json!({"draft":{"projectId":project,"revision":7},"archive":{"inputFingerprint":fingerprint}}));
  receipts.opened.insert("main".into(),SavedOpen{token:read.clone(),opened,draft_source:None});
  let binding=receipts.begin("main",&project,7,&fingerprint).unwrap();
  assert!(receipts.owned_saved_read("main",&project,&read).is_ok(),"Read-only prewarm must not cancel saved report restoration");
  assert!(receipts.check("main",&binding,&project,7,&fingerprint).is_ok());
  assert!(receipts.owned_saved_read("other-owner",&project,&read).is_err());
  receipts.release_opened("main",&project,&read).unwrap();
  assert!(receipts.owned_saved_read("main",&project,&read).is_err());
 }
 #[test]fn changed_input_or_project_binding_retires_saved_reads(){
  for change in ["revision","fingerprint","project"]{
   let project=uuid::Uuid::new_v4().to_string();let fingerprint="a".repeat(64);
   let mut receipts=ProjectCalculationReceipts::default();let read=receipts.begin_open("main");
   let opened=std::sync::Arc::new(json!({"draft":{"projectId":project,"revision":7},"archive":{"inputFingerprint":fingerprint}}));
   receipts.opened.insert("main".into(),SavedOpen{token:read.clone(),opened,draft_source:None});
   let next_project=if change=="project"{uuid::Uuid::new_v4().to_string()}else{project.clone()};
   receipts.begin("main",&next_project,if change=="revision"{8}else{7},&if change=="fingerprint"{"b".repeat(64)}else{fingerprint}).unwrap();
   assert!(receipts.owned_saved_read("main",&project,&read).is_err(),"{change}");
  }
 }
 #[test]fn prewarm_binding_keeps_qualified_compact_header_readable(){
  let project=uuid::Uuid::new_v4().to_string();let fingerprint="a".repeat(64);
  let mut receipts=ProjectCalculationReceipts::default();let read=receipts.begin_open("main");
  // open_project_metrics_owned keeps the fingerprint in the qualified
  // projection; its compact archive header deliberately has no such field.
  let opened=std::sync::Arc::new(json!({"draft":{"projectId":project,"revision":7},"archive":{"projectVersionId":"version","draftRevision":7},"_fastRead":{"projection":{"inputFingerprint":fingerprint}}}));
  receipts.opened.insert("main".into(),SavedOpen{token:read.clone(),opened,draft_source:None});
  receipts.begin("main",&project,7,&fingerprint).unwrap();
  assert!(receipts.owned_saved_read("main",&project,&read).is_ok(),"Qualified compact headers must survive same-input prewarm too");
  receipts.begin("main",&project,7,&"b".repeat(64)).unwrap();
  assert!(receipts.owned_saved_read("main",&project,&read).is_err());
 }
 #[test]fn coupled_read_acceleration_source_proof_preserves_revision_and_semantic_checks(){
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let other=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let content:crate::working_draft::DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"Owned opening proof","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":crate::project_coupling::empty_workspace("2026-11")})).unwrap();
  for p in [&project,&other]{crate::working_draft::save_working_draft(&mut db,&p.project_id,None,&content).unwrap();}
  let opened=crate::project_coupling::open_project(&db,&project.project_id).unwrap();
  let checked=crate::working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();
  let mut receipts=ProjectCalculationReceipts::default();let token=receipts.begin_open("main");
  let mut prepared=ProjectCalculationReceipts::prepare_opened(&token,opened.clone()).unwrap();
  let foreign=crate::working_draft::open_checked_working_draft(&db,&other.project_id).unwrap().unwrap();
  assert_eq!(prepared.bind_draft_source(&foreign).unwrap_err(),"PROJECT_SAVED_READ_STALE");
  prepared.bind_draft_source(&checked).unwrap();assert!(prepared.draft_source().is_some(),"Native validated source should retain its private proof");
  crate::project_coupling::verify_opened_source_checked(&db,prepared.source(),prepared.draft_source()).unwrap();
  receipts.publish_opened("main",&token,prepared).unwrap();
  assert!(receipts.opened_draft_source("main",&other.project_id,&token).is_err());
  let source=receipts.opened_draft_source("main",&project.project_id,&token).unwrap().unwrap();
  // A serialization-only change must retain the legacy semantic comparison.
  db.execute("UPDATE project_working_draft SET draft_json=' ' || draft_json WHERE project_id=?1",[&project.project_id]).unwrap();
  crate::project_coupling::verify_opened_source_checked(&db,&opened,Some(&source)).unwrap();
  let mut changed=serde_json::to_value(&content).unwrap();changed["projectName"]=json!("New revision");
  let changed=serde_json::from_value(changed).unwrap();
  crate::working_draft::save_working_draft(&mut db,&project.project_id,Some(checked.draft().revision),&changed).unwrap();
  assert_eq!(crate::project_coupling::verify_opened_source_checked(&db,&opened,Some(&source)).unwrap_err(),"PROJECT_SAVED_READ_STALE");
  receipts.begin_open("main");assert!(receipts.opened_draft_source("main",&project.project_id,&token).is_err());
 }
 #[test]fn qualified_fast_view_moves_full_input_once_and_retains_only_original_source_headers(){
  let draft=json!({"projectId":"project","revision":7,"savedAt":"time","content":{"large":[1,2,3],"unchanged":"value"}});
  let mut opened=json!({"draft":draft,"archive":{"projectVersionId":"version"},"archiveSha256":"original","_fastRead":{"draftBodySha256":"sha","projection":{}}});
  let view=split_checked_saved_view(&mut opened,json!({"result":"metrics"})).unwrap();
  assert_eq!(view["draft"],draft);assert_eq!(view["saved"],json!({"result":"metrics"}));
  assert_eq!(opened["draft"],json!({"projectId":"project","revision":7,"savedAt":"time"}));
  assert_eq!(opened["archiveSha256"],"original");assert_eq!(opened["_fastRead"]["draftBodySha256"],"sha");
  assert!(split_checked_saved_view(&mut json!({}),Value::Null).is_err());
 }
}

use std::collections::BTreeMap;
use serde::{Deserialize,Serialize};
use serde_json::{Value,json};

#[derive(Clone,Debug,Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct CalculationPair {pub physical_request_id:String,pub finance_request_id:String}
#[derive(Clone,Debug,Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct CalculationSelection {pub actual:CalculationPair,pub baselines:BTreeMap<String,CalculationPair>}

#[derive(Default)]
pub(crate) struct ProjectCalculationReceipts { owners:BTreeMap<String,Binding>,saved:BTreeMap<String,SavedFirst>,opening:BTreeMap<String,String>,opened:BTreeMap<String,SavedOpen>,digests:QualifiedRecordDigests }
/// Canonical digest of a process-owned qualified immutable record. Weak owners
/// prevent a digest from surviving the exact record it certifies.
#[derive(Default)]
struct QualifiedRecordDigests(std::sync::Mutex<BTreeMap<String,(std::sync::Weak<Value>,Value)>>);
impl QualifiedRecordDigests{
 fn read(&self,id:&str,record:&std::sync::Arc<Value>)->Result<Value,String>{
  let mut entries=self.0.lock().map_err(|_|"KEY_METRICS_INVALID")?;
  if let Some((owner,value))=entries.get(id){if owner.upgrade().is_some_and(|v|std::sync::Arc::ptr_eq(&v,record)){return Ok(value.clone());}}
  let value=json!({"recordSha256":crate::portable::digest(&serde_json::to_vec(record.as_ref()).map_err(|_|"KEY_METRICS_INVALID")?),"runtimeSha256":crate::portable::digest(&serde_json::to_vec(&record["runtimeManifest"]).map_err(|_|"KEY_METRICS_INVALID")?)});
  entries.retain(|_,(owner,_)|owner.strong_count()>0);entries.insert(id.into(),(std::sync::Arc::downgrade(record),value.clone()));Ok(value)
 }
}
#[cfg(test)]mod qualified_digest_tests{
 use super::*;
 #[test]fn identical_record_owner_reuses_exact_hash_but_replacement_cannot_reuse_it(){
  let cache=QualifiedRecordDigests::default();let first=std::sync::Arc::new(json!({"runtimeManifest":{"sha":"original"},"result":{"numbers":[1.0,-0.0,"中文",null]}}));
  let expected=json!({"recordSha256":crate::portable::digest(&serde_json::to_vec(first.as_ref()).unwrap()),"runtimeSha256":crate::portable::digest(&serde_json::to_vec(&first["runtimeManifest"]).unwrap())});
  assert_eq!(cache.read("same",&first).unwrap(),expected);assert_eq!(cache.read("same",&first).unwrap(),expected);
  let changed=std::sync::Arc::new(json!({"runtimeManifest":{"sha":"changed"},"result":{}}));assert_ne!(cache.read("same",&changed).unwrap(),expected);
  assert_eq!(cache.0.lock().unwrap().len(),1);drop(changed);let other=std::sync::Arc::new(json!({}));cache.read("other",&other).unwrap();assert_eq!(cache.0.lock().unwrap().len(),1);
 }
}
struct SavedFirst{project:String,revision:i64,archive_sha:String,record:std::sync::Arc<Value>}
struct Binding { token:String,project:String,revision:i64,fingerprint:String,records:BTreeMap<String,std::sync::Arc<Value>>,display:BTreeMap<String,Value> }
struct SavedOpen{token:String,opened:std::sync::Arc<Value>,draft_source:Option<crate::working_draft::StoredDraftHeader>}
pub(crate) struct PreparedSavedOpen{view:Value,opened:std::sync::Arc<Value>,seed:Option<SavedFirst>,draft_source:Option<crate::working_draft::StoredDraftHeader>}
/// Only a current process-local read receipt can construct this immutable view.
/// It reuses the already retained archive, never a caller-provided trusted flag.
pub(crate) struct OwnedSavedRead{opened:std::sync::Arc<Value>,draft_source:Option<crate::working_draft::StoredDraftHeader>}
impl OwnedSavedRead{
 pub(crate) fn source(&self)->&Value{&self.opened}
 pub(crate) fn draft_source(&self)->Option<&crate::working_draft::StoredDraftHeader>{self.draft_source.as_ref()}
 pub(crate) fn retains_archive(&self)->bool{self.opened.get("_fastRead").is_none()&&self.opened["archive"]["calculation"]["records"].is_object()}
 pub(crate) fn qualified_record(&self,id:&str)->bool{
  // prepare_opened checked these two complete records before publishing this
  // exact Arc. Independent records still take their original full validator.
  self.retains_archive()&&["physicalRequestId","financeRequestId"].iter().any(|key|self.opened["archive"]["calculation"]["selection"]["actual"][*key].as_str()==Some(id))
 }
}
impl PreparedSavedOpen{
 pub(crate) fn source(&self)->&Value{&self.opened}
 pub(crate) fn draft_content(&self)->&Value{&self.view["draft"]["content"]}
 pub(crate) fn draft_source(&self)->Option<&crate::working_draft::StoredDraftHeader>{self.draft_source.as_ref()}
 pub(crate) fn bind_draft_source(&mut self,checked:&crate::working_draft::CheckedWorkingDraft)->Result<(),String>{
  if self.opened.get("_fastRead").is_some(){return Ok(());}
  if serde_json::to_value(checked.draft()).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?!=self.view["draft"]{return Err("PROJECT_SAVED_READ_STALE".into());}
  self.draft_source=Some(checked.header().clone());
  Ok(())
 }
}
fn check_saved_archive_headers(a:&Value)->Result<(),String>{
 let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();let fields=|v:&Value,names:&[&str]|v.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|k|o.contains_key(*k)));
 if !fields(a,&["schemaVersion","projectId","projectVersionId","draftRevision","content","inputFingerprint","calculation","createdAt"])||a["schemaVersion"]!=1
  ||a["projectVersionId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||a["inputFingerprint"].as_str().is_none_or(|s|!crate::portable::valid_hash(s))||!a["createdAt"].is_string(){return Err(bad());}
 let c=&a["calculation"];let s=&c["selection"];if !fields(c,&["selection","records"])||!c["records"].is_object()||!fields(s,&["actual","baselines"]){return Err(bad());}
 let baselines=s["baselines"].as_object().ok_or_else(bad)?;
 for pair in std::iter::once(&s["actual"]).chain(baselines.values()){
  if !fields(pair,&["physicalRequestId","financeRequestId"]){return Err(bad());}
  for(key,op)in[("physicalRequestId","COUPLED_FORMAL_FIRST_YEAR_V1"),("financeRequestId","MODEL_FINANCIAL_STATEMENTS_V1")]{
   let id=pair[key].as_str().filter(|s|uuid::Uuid::parse_str(s).is_ok()).ok_or_else(bad)?;let r=&c["records"][id];
   if !fields(r,&["operation","request","boundRequest","result","runtimeManifest"])||r["operation"]!=op||["request","boundRequest","result","runtimeManifest"].iter().any(|k|!r[*k].is_object())||r["result"]["requestId"]!=id{return Err(bad());}
  }
 }Ok(())
}
fn saved_record(value:&Value)->&Value{
 if value.get("archive").is_some(){let id=value["archive"]["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().unwrap();&value["archive"]["calculation"]["records"][id]}else{value}
}
fn split_checked_saved_view(opened:&mut Value,saved:Value)->Result<Value,String>{
 let draft=opened.get_mut("draft").filter(|v|v.is_object()).ok_or("PROJECT_ARCHIVE_CORRUPT")?.take();
 opened["draft"]=json!({"projectId":draft["projectId"],"revision":draft["revision"],"savedAt":draft["savedAt"]});
 Ok(Value::Object(serde_json::Map::from_iter([("draft".into(),draft),("saved".into(),saved)])))
}

// Four already-calculated values per renewable independent run. This bounded
// display DTO never changes the formal result, kernel envelope or hash recipe.
const BASELINE_CARD_KEYS:[&str;4]=["projectIrr","equityIrr","projectNpv","projectDynamicPayback"];
fn validate_baseline_cards(value:&Value,models:&[String])->Result<(),String>{
 let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();let all=value.as_object().ok_or_else(bad)?;
 for (model,metrics)in all{
  if !matches!(model.as_str(),"PV"|"WIND")||!models.contains(model){return Err(bad());}
  let m=metrics.as_object().ok_or_else(bad)?;if m.len()!=4||BASELINE_CARD_KEYS.iter().any(|k|!m.contains_key(*k)){return Err(bad());}
  for(key,v)in m{
   if v.as_object().is_none_or(|o|o.len()!=2||!o.contains_key("value")||!o.contains_key("status")){return Err(bad());}
   match v["status"].as_str(){
    Some("COMPLETE")=>{let text=v["value"].as_str().ok_or_else(bad)?;let unsigned=text.strip_prefix('-').unwrap_or(text);let parts=unsigned.split('.').collect::<Vec<_>>();if text.len()>200||parts.len()>2||parts.iter().any(|p|p.is_empty()||!p.bytes().all(|b|b.is_ascii_digit())){return Err(bad());}},
    Some("NO_IRR"|"MULTIPLE_OR_AMBIGUOUS_IRR")if key.ends_with("Irr")&&v["value"].is_null()=>{},
    Some("MISSING"|"NOT_APPLICABLE"|"NOT_RECOVERED_WITHIN_HORIZON")if v["value"].is_null()=>{},
    _=>return Err(bad())
   }
  }
 }Ok(())
}
fn independent_card_metrics<'a>(selection:&CalculationSelection,get:impl Fn(&str)->Option<&'a Value>,actual:&Value)->Result<Value,String>{
 let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();let mut out=serde_json::Map::new();
 for(model,pair)in &selection.baselines{
  if !matches!(model.as_str(),"PV"|"WIND"){continue;}
  let p=get(&pair.physical_request_id).ok_or_else(bad)?;let f=get(&pair.finance_request_id).ok_or_else(bad)?;let physical=&p["result"];let finance=&f["result"];
  if p["operation"]!="COUPLED_FORMAL_FIRST_YEAR_V1"||f["operation"]!="MODEL_FINANCIAL_STATEMENTS_V1"||physical["requestId"]!=pair.physical_request_id||finance["requestId"]!=pair.finance_request_id
   ||physical["models"].as_array().is_none_or(|m|m.len()!=1||m[0]["modelCode"]!=model.as_str())||finance["context"]!=physical["context"]||finance["context"]!=actual["context"]
   ||finance["evaluation"]!=actual["evaluation"]||f["request"]["payload"]["evaluation"]!=actual["evaluation"]||finance["runIdentity"]!=json!({"runId":physical["runId"],"inputSha256":physical["inputSha256"]}){return Err(bad());}
  let views=finance["views"].as_array().ok_or_else(bad)?;let mut scoped=views.iter().filter(|v|v["scopeCode"]==model.as_str());let view=scoped.next().ok_or_else(bad)?;if scoped.next().is_some(){return Err(bad());}
  out.insert(model.clone(),Value::Object(BASELINE_CARD_KEYS.into_iter().map(|k|(k.into(),view["metrics"][k].clone())).collect()));
 }
 let result=Value::Object(out);validate_baseline_cards(&result,&selection.baselines.keys().cloned().collect::<Vec<_>>())?;Ok(result)
}
fn verify_financial_record_binding(input:&Value,record:&Value)->Result<(),String>{
 if let Some(adoption)=input.get("financial"){
  let mut expected=adoption["binding"].clone();let mut actual=record["request"]["financialBinding"].clone();
  crate::financial_capability::validate_binding_shape(&expected)?;crate::financial_capability::validate_binding_shape(&actual)?;
  // Runtime can be rebound to a compatible installed build. Every country-rule
  // and adoption identity must still be the one explicitly owned by the project.
  expected.as_object_mut().unwrap().remove("runtimeIdentity");actual.as_object_mut().unwrap().remove("runtimeIdentity");
  if expected!=actual{return Err("PROJECT_FINANCIAL_BINDING_MISMATCH".into());}
 }Ok(())
}
impl ProjectCalculationReceipts {
 pub(crate) fn begin_open(&mut self,owner:&str)->String{
  let token=uuid::Uuid::new_v4().to_string();self.opened.remove(owner);self.saved.remove(owner);self.opening.insert(owner.into(),token.clone());token
 }
 pub(crate) fn opening_current(&self,owner:&str,token:&str)->Result<(),String>{if self.opening.get(owner).is_some_and(|v|v==token){Ok(())}else{Err("PROJECT_SAVED_READ_STALE".into())}}
 /// Qualification is performed outside the process-wide receipt mutex.
 pub(crate) fn prepare_opened(token:&str,mut opened:Value)->Result<PreparedSavedOpen,String>{
  let started=std::time::Instant::now();let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();
  let project=opened["draft"]["projectId"].as_str().filter(|v|uuid::Uuid::parse_str(v).is_ok()).ok_or_else(bad)?.to_owned();
  let revision=opened["draft"]["revision"].as_i64().filter(|n|*n>0).ok_or_else(bad)?;
  if let Some(fast)=opened.get("_fastRead"){
   let projection=&fast["projection"];let r=&projection["result"];
   if fast["draftLogicalSha256"].as_str().is_some_and(|sha|crate::portable::valid_hash(sha)&&projection["inputFingerprint"]!=sha){
    // The input was edited after this calculation. No saved figure is shown for it.
    if projection["projectId"]!=project||projection["projectVersionId"]!=opened["archive"]["projectVersionId"]||projection["draftRevision"]!=opened["archive"]["draftRevision"]||opened["archiveSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err(bad());}
    let saved=json!({"readToken":token,"projectVersionId":projection["projectVersionId"],"draftRevision":projection["draftRevision"],"inputFingerprint":projection["inputFingerprint"],"archiveSha256":opened["archiveSha256"],"matchesInput":false,"result":null});
    let view=split_checked_saved_view(&mut opened,saved)?;return Ok(PreparedSavedOpen{view,opened:std::sync::Arc::new(opened),seed:None,draft_source:None});
   }
   validate_saved_display(projection,&opened["draft"]["content"])?;
   if fast.get("draftLogicalSha256").unwrap_or(&fast["draftBodySha256"])!=&projection["inputFingerprint"]||projection["projectId"]!=project||projection["projectVersionId"]!=opened["archive"]["projectVersionId"]||projection["draftRevision"]!=opened["archive"]["draftRevision"]||opened["archiveSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err(bad());}
   let saved=json!({"readToken":token,"projectVersionId":projection["projectVersionId"],"draftRevision":projection["draftRevision"],"inputFingerprint":projection["inputFingerprint"],"archiveSha256":opened["archiveSha256"],"matchesInput":true,"result":r});
    let view=split_checked_saved_view(&mut opened,saved)?;return Ok(PreparedSavedOpen{view,opened:std::sync::Arc::new(opened),seed:None,draft_source:None});
  }
  let mut saved=Value::Null;let mut seed_meta=None;
  if !opened["archive"].is_null(){
   let a=&opened["archive"];check_saved_archive_headers(a)?;let sha=opened["archiveSha256"].as_str().filter(|s|crate::portable::valid_hash(s)).ok_or_else(bad)?;
   if a["projectId"]!=project||a["draftRevision"].as_i64().is_none_or(|n|n<1||n>revision){return Err(bad());}
   let calc=&a["calculation"];let pair=&calc["selection"]["actual"];
   let pi=pair["physicalRequestId"].as_str().ok_or_else(bad)?;let fi=pair["financeRequestId"].as_str().ok_or_else(bad)?;
   let p=&calc["records"][pi];let f=&calc["records"][fi];
   for checked in crate::project_archive_codec::parallel(&[p,f],|record|crate::formal_runtime::validate_saved_resident_record(record).map_err(|_|bad())){checked?;}
   let physical=&p["result"];let finance=&f["result"];
   if p["operation"]!="COUPLED_FORMAL_FIRST_YEAR_V1"||f["operation"]!="MODEL_FINANCIAL_STATEMENTS_V1"||physical["requestId"]!=pi||finance["requestId"]!=fi
    ||finance["runIdentity"]["runId"]!=physical["runId"]||finance["runIdentity"]["inputSha256"]!=physical["inputSha256"]||finance["context"]!=physical["context"]
    ||physical["context"]["countryCode"]!=a["content"]["countryCode"]||physical["context"]["projectType"]!=a["content"]["couplingWorkspace"]["input"]["common"]["projectType"]{return Err(bad());}
   let mut models=physical["models"].as_array().ok_or_else(bad)?.iter().map(|m|m["modelCode"].as_str().map(str::to_owned).ok_or_else(bad)).collect::<Result<Vec<_>,_>>()?;models.sort();
   let mut selected=a["content"]["couplingWorkspace"]["input"]["models"].as_array().ok_or_else(bad)?.iter().map(|m|m.as_str().map(str::to_owned).ok_or_else(bad)).collect::<Result<Vec<_>,_>>()?;selected.sort();
   if models!=selected||calc["selection"]["baselines"].as_object().ok_or_else(bad)?.keys().cloned().collect::<Vec<_>>()!=selected{return Err(bad());}
   let matches=opened["draft"]["content"]==a["content"];
   let result=if matches{
    let views=finance["views"].as_array().ok_or_else(bad)?;let combined=views.iter().find(|v|v["scopeCode"]=="COMBINED").ok_or_else(bad)?;
    let mut result=json!({"requestId":finance["requestId"],"context":finance["context"],"runIdentity":finance["runIdentity"],"ledgerId":finance["ledgerId"],"evaluationIdentity":finance["evaluationIdentity"],"evaluation":finance["evaluation"],"metrics":combined["metrics"]});
    let selection:CalculationSelection=serde_json::from_value(calc["selection"].clone()).map_err(|_|bad())?;
    result["baselineMetrics"]=independent_card_metrics(&selection,|id|calc["records"].get(id),finance)?;result
   }else{Value::Null};
   saved=json!({"readToken":token,"projectVersionId":a["projectVersionId"],"draftRevision":a["draftRevision"],"inputFingerprint":a["inputFingerprint"],"archiveSha256":sha,"matchesInput":matches,"result":result});
   if matches!(physical["contractVersion"].as_str(),Some("1.1.0"|"1.2.0")){seed_meta=Some((a["draftRevision"].as_i64().unwrap(),sha.to_owned()));}
  }
  let view=json!({"draft":opened["draft"],"saved":saved});let opened=std::sync::Arc::new(opened);
  let seed=seed_meta.map(|(revision,archive_sha)|SavedFirst{project,revision,archive_sha,record:opened.clone()});
  crate::coupled_resident::trace_timing("saved_qualification",0,"METRICS",json!({"wallMs":started.elapsed().as_secs_f64()*1000.}));
  Ok(PreparedSavedOpen{view,opened,seed,draft_source:None})
 }
 pub(crate) fn publish_opened(&mut self,owner:&str,token:&str,prepared:PreparedSavedOpen)->Result<Value,String>{
  self.opening_current(owner,token)?;let PreparedSavedOpen{view,opened,seed,draft_source}=prepared;
  if let Some(seed)=seed{self.saved.insert(owner.into(),seed);}
  self.opened.insert(owner.into(),SavedOpen{token:token.into(),opened,draft_source});Ok(view)
 }
 pub(crate) fn opened_read(&self,owner:&str,project:&str,token:&str)->Result<std::sync::Arc<Value>,String>{
  self.opening_current(owner,token)?;
  self.opened.get(owner).filter(|v|v.token==token&&v.opened["draft"]["projectId"]==project).map(|v|v.opened.clone()).ok_or("PROJECT_SAVED_READ_STALE".into())
 }
 pub(crate) fn opened_draft_source(&self,owner:&str,project:&str,token:&str)->Result<Option<crate::working_draft::StoredDraftHeader>,String>{
  self.opened_read(owner,project,token)?;Ok(self.opened.get(owner).ok_or("PROJECT_SAVED_READ_STALE")?.draft_source.clone())
 }
 pub(crate) fn owned_saved_read(&self,owner:&str,project:&str,token:&str)->Result<OwnedSavedRead,String>{
  let opened=self.opened_read(owner,project,token)?;let draft_source=self.opened_draft_source(owner,project,token)?;Ok(OwnedSavedRead{opened,draft_source})
 }
 pub(crate) fn release_opened(&mut self,owner:&str,project:&str,token:&str)->Result<(),String>{
  self.opened_read(owner,project,token)?;self.opened.remove(owner);self.opening.remove(owner);Ok(())
 }

    pub(crate) fn register_opened_first(&mut self,owner:&str,opened:&Value)->Result<(),String>{
        self.saved.remove(owner);let a=&opened["archive"];if a.is_null(){return Ok(());}
        let project=opened["draft"]["projectId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;let revision=a["draftRevision"].as_i64().filter(|n|*n>0).ok_or("PROJECT_ARCHIVE_CORRUPT")?;
        let sha=opened["archiveSha256"].as_str().filter(|s|crate::portable::valid_hash(s)).ok_or("PROJECT_ARCHIVE_CORRUPT")?;
        if a["projectId"]!=project||opened["draft"]["revision"].as_i64().is_none_or(|n|n<revision){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
        let id=a["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;let r=&a["calculation"]["records"][id];
        if !matches!(r["result"]["contractVersion"].as_str(),Some("1.1.0"|"1.2.0")){return Ok(());}
        crate::formal_runtime::validate_saved_resident_record(r).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?;
        self.saved.insert(owner.into(),SavedFirst{project:project.into(),revision,archive_sha:sha.into(),record:std::sync::Arc::new(r.clone())});Ok(())
    }
    pub(crate) fn saved_first(&self,owner:&str,project:&str,current:&Value)->Result<Option<Value>,String>{
        let Some(saved)=self.saved.get(owner).filter(|s|s.project==project&&s.revision>0&&crate::portable::valid_hash(&s.archive_sha))else{return Ok(None);};
        let record=saved_record(&saved.record);let old=&record["boundRequest"]["payload"];if !crate::formal_runtime::same_saved_first_sources(old,current)?{return Ok(None);}
        let Some(pv)=old["models"].as_array().and_then(|a|a.iter().find(|r|r["modelCode"]=="PV"))else{return Ok(None);};let r=&record["result"];
        let Some(model)=r["models"].as_array().and_then(|a|a.iter().find(|r|r["modelCode"]=="PV"))else{return Ok(None);};
        let flows=r["sourceFlows"].as_array().ok_or("PROJECT_ARCHIVE_CORRUPT")?.iter().filter(|r|r["source"]=="PV").cloned().collect::<Vec<_>>();
        Ok(Some(json!({"installedCapacityKw":pv["input"]["installedCapacityKw"],"result":{"models":[model],"sourceFlows":flows}})))
    }
    pub(crate) fn active(&self,owner:&str,token:&str)->Result<(),String>{
        if !token.is_empty()&&self.owners.get(owner).is_some_and(|b|b.token==token){Ok(())}else{Err("PROJECT_RUN_STALE".into())}
    }
    /// Preparing an environment captures no result, so it may outlive one saved
    /// input of the same project. Every calculation still needs its exact run.
    pub(crate) fn project_active(&self,owner:&str,project:&str)->Result<(),String>{
        if self.owners.get(owner).is_some_and(|b|b.project==project){Ok(())}else{Err("PROJECT_RUN_STALE".into())}
    }
    pub(crate) fn project_for(&self,owner:&str,token:&str)->Result<String,String>{self.active(owner,token)?;Ok(self.owners[owner].project.clone())}
    pub(crate) fn capture(&mut self,owner:&str,token:&str,checked:crate::formal_runtime::CheckedProjectCalculation)->Result<(),String>{
        self.active(owner,token)?;let display=checked.display().cloned();let record=checked.into_shared_record();
        let id=record["request"]["requestId"].as_str().ok_or("PROJECT_RUN_RECORD_REQUIRED")?.to_owned();
        let binding=self.owners.get_mut(owner).ok_or("PROJECT_RUN_STALE")?;
        if let Some(existing)=binding.records.get(&id){if existing!=&record{return Err("PROJECT_RUN_RECORD_CONFLICT".into());}return Ok(());}
        if record["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"{
            let models=|value:&Value|{let mut codes=value["result"]["models"].as_array().into_iter().flatten().filter_map(|m|m["modelCode"].as_str()).collect::<Vec<_>>();codes.sort();codes.join("|")};
            let key=models(&record);binding.records.retain(|_,r|r["operation"]!="COUPLED_FORMAL_FIRST_YEAR_V1"||models(r)!=key);
        }
        if let Some(display)=display{binding.display.insert(id.clone(),display);}
        binding.records.insert(id,record);binding.display.retain(|id,_|binding.records.contains_key(id));Ok(())
    }
    pub(crate) fn begin(&mut self,owner:&str,project:&str,revision:i64,fingerprint:&str)->Result<String,String>{
        if owner.is_empty()||uuid::Uuid::parse_str(project).is_err()||revision<1||!crate::portable::valid_hash(fingerprint){return Err("PROJECT_RUN_INVALID".into());}
        let token=uuid::Uuid::new_v4().to_string();
        // Read-only preparation shares this exact saved input with report reads.
        // Retire reads on a changed input/project, or explicit release/new open.
        let same_saved_input=self.opened.get(owner).is_some_and(|v|{
            let saved_fingerprint=v.opened.pointer("/_fastRead/projection/inputFingerprint").unwrap_or(&v.opened["archive"]["inputFingerprint"]);
            v.opened["draft"]["projectId"]==project&&v.opened["draft"]["revision"]==revision&&saved_fingerprint==fingerprint
        });
        if !same_saved_input{self.opened.remove(owner);self.opening.remove(owner);}
        let prior=self.owners.remove(owner).filter(|b|b.project==project);let (records,display)=prior.map(|mut b|{b.records.retain(|_,v|v["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1");b.display.retain(|id,_|b.records.contains_key(id));(b.records,b.display)}).unwrap_or_default();
        self.owners.insert(owner.into(),Binding{token:token.clone(),project:project.into(),revision,fingerprint:fingerprint.into(),records,display});
        Ok(token)
    }
    pub(crate) fn check(&self,owner:&str,token:&str,project:&str,revision:i64,fingerprint:&str)->Result<(),String>{
        if self.owners.get(owner).is_some_and(|b|b.token==token&&b.project==project&&b.revision==revision&&b.fingerprint==fingerprint){Ok(())}
        else{Err("PROJECT_RUN_STALE".into())}
    }
    pub(crate) fn cancel(&mut self,owner:&str){self.owners.remove(owner);self.saved.remove(owner);self.opened.remove(owner);self.opening.remove(owner);}
    pub(crate) fn consume(&mut self,owner:&str){if let Some(b)=self.owners.get_mut(owner){b.token.clear();b.records.retain(|_,v|v["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1");b.display.retain(|id,_|b.records.contains_key(id));}}
    #[cfg(test)]
    pub(crate) fn seed_records(&mut self,owner:&str,records:&Value){self.owners.get_mut(owner).unwrap().records=records.as_object().unwrap().iter().map(|(id,r)|(id.clone(),std::sync::Arc::new(r.clone()))).collect();}
    #[cfg(test)]
    pub(crate) fn seed_storage_test_records(&mut self,owner:&str){self.owners.get_mut(owner).unwrap().records=tests::records();}
    pub(crate) fn display_projection(&self,owner:&str,token:&str,selection:&CalculationSelection)->Result<Option<Value>,String>{
        self.active(owner,token)?;let b=&self.owners[owner];let pair=&selection.actual;
        let (Some(p),Some(f))=(b.display.get(&pair.physical_request_id),b.display.get(&pair.finance_request_id))else{return Ok(None);};
        crate::formal_runtime::validate_key_metrics(p)?;let physical=&b.records[&pair.physical_request_id]["result"];
        let identity=json!({"runId":physical["runId"],"inputSha256":physical["inputSha256"]});
        if f["runIdentity"]!=identity{return Err("KEY_METRICS_INVALID".into());}
        let mut values=p["physical"].as_object().ok_or("KEY_METRICS_INVALID")?.clone();values.insert("totalInvestmentCny".into(),f["initialInvestment"].clone());
        for k in ["projectIrr","equityIrr","projectNpv","projectDynamicPayback"]{values.insert(k.into(),f["metrics"][k].clone());}
        let summary=json!({"kind":"COUPLED_KEY_METRICS_V1","physicalIdentity":identity,"physicalGeneration":p["identity"]["generation"],"adoptionSha256":p["identity"]["adoptionSha256"],"financialIdentity":{"requestId":f["requestId"],"ledgerId":f["ledgerId"],"evaluationIdentity":f["evaluationIdentity"]},"values":values,"comparisons":p["comparisons"]});
        let record=&b.records[&pair.finance_request_id]["result"];
        let mut financial=json!({"requestId":record["requestId"],"context":record["context"],"runIdentity":record["runIdentity"],"ledgerId":record["ledgerId"],"evaluationIdentity":record["evaluationIdentity"],"evaluation":record["evaluation"],"metrics":f["metrics"],"keyMetrics":summary});
        financial["baselineMetrics"]=independent_card_metrics(selection,|id|b.records.get(id).map(|r|r.as_ref()),record)?;
        let records=b.records.iter().filter(|(id,_)|**id==pair.physical_request_id||**id==pair.finance_request_id||selection.baselines.values().any(|p|&p.physical_request_id==*id||&p.finance_request_id==*id)).map(|(id,r)|Ok((id.clone(),self.digests.read(id,r)?))).collect::<Result<BTreeMap<_,_>,String>>()?;
        Ok(Some(json!({"financial":financial,"records":records})))
    }
    #[cfg(test)]
    pub(crate) fn select(&self,owner:&str,token:&str,content:&Value,selection:&CalculationSelection)->Result<Value,String>{
        let records=self.select_records(owner,token,content,selection)?;Ok(json!({"selection":selection,"records":records}))
    }
    /// The checked records stay shared with this receipt; a save only refers to them.
    pub(crate) fn select_records(&self,owner:&str,token:&str,content:&Value,selection:&CalculationSelection)->Result<BTreeMap<String,std::sync::Arc<Value>>,String>{
        let bad=||"PROJECT_RUN_RECORD_REQUIRED".to_owned();
        let binding=self.owners.get(owner).filter(|b|b.token==token).ok_or_else(bad)?;
        let input=&content["couplingWorkspace"]["input"];
        let mut expected=input["models"].as_array().ok_or_else(bad)?.iter().map(|v|v.as_str().map(str::to_owned).ok_or_else(bad)).collect::<Result<Vec<_>,_>>()?;expected.sort();
        if expected.is_empty()||selection.baselines.keys().cloned().collect::<Vec<_>>()!=expected{return Err(bad());}
        let mut records=BTreeMap::new();
        let mut pair=|pair:&CalculationPair,models:&[String]|->Result<(),String>{
            let physical=binding.records.get(&pair.physical_request_id).ok_or_else(bad)?;
            let finance=binding.records.get(&pair.finance_request_id).ok_or_else(bad)?;
            let p=&physical["result"];let f=&finance["result"];let request=&finance["request"]["payload"];verify_financial_record_binding(input,finance)?;
            let mut actual=p["models"].as_array().ok_or_else(bad)?.iter().map(|m|m["modelCode"].as_str().map(str::to_owned).ok_or_else(bad)).collect::<Result<Vec<_>,_>>()?;actual.sort();
            let identity=json!({"runId":p["runId"],"inputSha256":p["inputSha256"]});
            if physical["operation"]!="COUPLED_FORMAL_FIRST_YEAR_V1"||finance["operation"]!="MODEL_FINANCIAL_STATEMENTS_V1"
                ||p["requestId"]!=pair.physical_request_id||f["requestId"]!=pair.finance_request_id||actual!=models
                ||p["context"]["scope"]!="TOOL"||p["context"]["countryCode"]!=content["countryCode"]||p["context"]["projectType"]!=input["common"]["projectType"]
                ||p["context"]!=f["context"]||p["context"]!=request["context"]||p["context"]!=physical["request"]["payload"]["context"]
                ||f["runIdentity"]!=identity||request["runIdentity"]!=identity||request["evaluation"]!=input["evaluation"] {return Err(bad());}
            records.insert(pair.physical_request_id.clone(),physical.clone());records.insert(pair.finance_request_id.clone(),finance.clone());Ok(())
        };
        pair(&selection.actual,&expected)?;
        for (model,selected) in &selection.baselines {pair(selected,std::slice::from_ref(model))?;}
        Ok(records)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PROJECT:&str="10000000-0000-4000-8000-000000000001";
    fn fingerprint()->String{"a".repeat(64)}
    #[test]
    fn project_receipt_owner_project_revision_and_input_are_bound(){
        let mut state=ProjectCalculationReceipts::default();let hash=fingerprint();
        let token=state.begin("main",PROJECT,1,&hash).unwrap();
        assert!(state.check("main",&token,PROJECT,1,&hash).is_ok());
        for (owner,project,revision,hash) in [("other",PROJECT,1,hash.clone()),("main","20000000-0000-4000-8000-000000000002",1,hash.clone()),("main",PROJECT,2,hash.clone()),("main",PROJECT,1,"b".repeat(64))]{
            assert!(state.check(owner,&token,project,revision,&hash).is_err());
        }
    }
    #[test]
    fn project_receipt_new_generation_and_cancel_reject_late_results(){
        let mut state=ProjectCalculationReceipts::default();let hash=fingerprint();
        let first=state.begin("main",PROJECT,1,&hash).unwrap();
        let second=state.begin("main",PROJECT,1,&hash).unwrap();
        assert_ne!(first,second);assert!(state.check("main",&first,PROJECT,1,&hash).is_err());
        state.cancel("main");assert!(state.check("main",&second,PROJECT,1,&hash).is_err());
    }
    #[test]
    fn project_receipt_invalid_binding_is_never_accepted(){
        let mut state=ProjectCalculationReceipts::default();
        for (project,revision,hash) in [("",1,fingerprint()),(PROJECT,0,fingerprint()),(PROJECT,1,"a".into())]{assert!(state.begin("main",project,revision,&hash).is_err());}
    }
    #[test]
    fn saved_first_reference_is_native_owned_and_bound_to_opened_project_and_source(){
        let mut receipts=ProjectCalculationReceipts::default();
        let request=json!({"contractVersion":"1.1.0","requestId":"old","context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":"old-session"},"overrides":{"operatingYears":25},"models":[{"modelCode":"PV","input":{"installedCapacityKw":"230","requestId":"old","context":{"sessionId":"old-session"},"projection":{"operatingYears":25}}}],"numericPolicy":crate::coupled_resident::numeric_policy()});
        let mut now=request.clone();now["contractVersion"]="1.2.0".into();now["requestId"]="new".into();now["models"][0]["input"]["installedCapacityKw"]="210".into();now["statisticalBasis"]=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null});
        assert!(crate::formal_runtime::same_saved_first_sources(&request,&now).unwrap());
        now["models"][0]["input"]["radiation"]=json!({"ghi":["changed"]});assert!(!crate::formal_runtime::same_saved_first_sources(&request,&now).unwrap());
        assert!(receipts.saved_first("main",PROJECT,&now).unwrap().is_none());
        // Only the checked Native archive reader can populate this private map.
        receipts.saved.insert("main".into(),SavedFirst{project:PROJECT.into(),revision:1,archive_sha:"a".repeat(64),record:std::sync::Arc::new(json!({"boundRequest":{"payload":request},"result":{"models":[{"modelCode":"PV","physical":{"missingIndexes":[]}}],"sourceFlows":[]}}))});
        let old=receipts.saved["main"].record["boundRequest"]["payload"].clone();
        assert!(receipts.saved_first("main",PROJECT,&old).unwrap().is_some());
        assert!(receipts.saved_first("other",PROJECT,&old).unwrap().is_none());
        assert!(receipts.saved_first("main","20000000-0000-4000-8000-000000000002",&old).unwrap().is_none());
        receipts.cancel("main");assert!(receipts.saved_first("main",PROJECT,&old).unwrap().is_none());
    }
    #[test]
    fn v12_registers_only_checked_saved_actual_first_without_running_models_or_writing_data(){
        let Ok(path)=std::env::var("YHC_V12_OPENED")else{return;};let opened:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();let mut state=ProjectCalculationReceipts::default();
        state.register_opened_first("v12-saved-window",&opened).unwrap();let saved=state.saved.get("v12-saved-window").expect("real original checked record must be reusable");let project=saved.project.clone();
        let mut current=saved_record(&saved.record)["boundRequest"]["payload"].clone();current["contractVersion"]="1.2.0".into();current["statisticalBasis"]=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null});
        assert!(state.saved_first("v12-saved-window",&project,&current).unwrap().is_some());
        let mut bad=opened.clone();let physical_id=bad["archive"]["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().unwrap().to_owned();bad["archive"]["calculation"]["records"][physical_id]["result"]["inputSha256"]="0".repeat(64).into();
        assert!(state.register_opened_first("invalid",&bad).is_err());assert!(!state.saved.contains_key("invalid"));
    }
    // Synthetic binding-only records. These are inserted into private test state;
    // production records can only come from the fixed checked Native operation.
    pub(super) fn records()->BTreeMap<String,std::sync::Arc<Value>>{
        let context=json!({"scope":"TOOL","sessionId":"s","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL"});
        let physical=json!({"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","request":{"payload":{"context":context,"models":[{"modelCode":"PV"}]}},"result":{"requestId":"p","runId":"run","inputSha256":"hash","context":context,"models":[{"modelCode":"PV"}]}});
        let finance=json!({"operation":"MODEL_FINANCIAL_STATEMENTS_V1","request":{"payload":{"context":context,"runIdentity":{"runId":"run","inputSha256":"hash"},"evaluation":{"operatingYears":25,"discountRate":"0.06"}}},"result":{"requestId":"f","context":context,"runIdentity":{"runId":"run","inputSha256":"hash"}}});
        BTreeMap::from([("p".into(),std::sync::Arc::new(physical)),("f".into(),std::sync::Arc::new(finance))])
    }
    fn content()->Value{json!({"countryCode":"CN","couplingWorkspace":{"input":{"models":["PV"],"common":{"projectType":"COMMERCIAL_INDUSTRIAL"},"evaluation":{"operatingYears":25,"discountRate":"0.06"}}}})}
    fn selection()->CalculationSelection{let pair=CalculationPair{physical_request_id:"p".into(),finance_request_id:"f".into()};CalculationSelection{actual:pair.clone(),baselines:BTreeMap::from([("PV".into(),pair)])}}
    #[test]
    fn project_receipt_requires_checked_records_and_complete_matching_model_pairs(){
        let mut state=ProjectCalculationReceipts::default();let token=state.begin("main",PROJECT,1,&fingerprint()).unwrap();
        assert!(state.select("main",&token,&content(),&selection()).is_err());
        state.owners.get_mut("main").unwrap().records=records();
        assert_eq!(state.select("main",&token,&content(),&selection()).unwrap()["records"].as_object().unwrap().len(),2);
        let mut changed=content();changed["couplingWorkspace"]["input"]["evaluation"]["discountRate"]=json!("0.08");
        assert!(state.select("main",&token,&changed,&selection()).is_err());
        let mut wrong=selection();wrong.baselines.clear();assert!(state.select("main",&token,&content(),&wrong).is_err());
        std::sync::Arc::make_mut(state.owners.get_mut("main").unwrap().records.get_mut("f").unwrap())["result"]["runIdentity"]["runId"]=json!("another");
        assert!(state.select("main",&token,&content(),&selection()).is_err());
    }
    #[test]
    fn project_receipt_financial_rerun_retains_only_same_project_physics(){
        let mut state=ProjectCalculationReceipts::default();state.begin("main",PROJECT,1,&fingerprint()).unwrap();
        state.owners.get_mut("main").unwrap().records=records();
        state.begin("main",PROJECT,2,&fingerprint()).unwrap();
        assert!(state.owners["main"].records.contains_key("p"));assert!(!state.owners["main"].records.contains_key("f"));
        state.begin("main","20000000-0000-4000-8000-000000000002",1,&fingerprint()).unwrap();assert!(state.owners["main"].records.is_empty());
    }
}

#[cfg(test)]
mod saved_projection_tests{
 use super::*;
 fn fixture()->Option<Value>{std::env::var("YHC_V12_OPENED").ok().map(|p|serde_json::from_slice(&std::fs::read(p).unwrap()).unwrap())}
 #[test]
 fn saved_projection_is_original_metrics_and_native_owned_complete_read(){
  let Some(opened)=fixture()else{return;};let project=opened["draft"]["projectId"].as_str().unwrap().to_owned();let mut state=ProjectCalculationReceipts::default();
  let token=state.begin_open("projection-owner");let started=std::time::Instant::now();let prepared=ProjectCalculationReceipts::prepare_opened(&token,opened.clone()).unwrap();
  let view=state.publish_opened("projection-owner",&token,prepared).unwrap();let elapsed=started.elapsed().as_secs_f64();
  let pair=&opened["archive"]["calculation"]["selection"]["actual"];let record=&opened["archive"]["calculation"]["records"][pair["financeRequestId"].as_str().unwrap()];
  let combined=record["result"]["views"].as_array().unwrap().iter().find(|v|v["scopeCode"]=="COMBINED").unwrap();
  assert_eq!(view["saved"]["result"]["metrics"],combined["metrics"]);assert_eq!(view["saved"]["result"]["evaluationIdentity"],record["result"]["evaluationIdentity"]);
  assert_eq!(view["saved"]["matchesInput"],true);assert!(view.get("archive").is_none());
  let first=state.opened_read("projection-owner",&project,&token).unwrap();let second=state.opened_read("projection-owner",&project,&token).unwrap();assert!(std::sync::Arc::ptr_eq(&first,&second));assert_eq!(*first,opened);
  for(owner,p,t)in[("other",project.as_str(),token.as_str()),("projection-owner","wrong",token.as_str()),("projection-owner",project.as_str(),"wrong")]{assert!(state.opened_read(owner,p,t).is_err());}
  state.release_opened("projection-owner",&project,&token).unwrap();assert!(state.opened_read("projection-owner",&project,&token).is_err());
  println!("SAVED_PROJECTION_QUALIFIED seconds={elapsed} response_bytes={} original_bytes={}",serde_json::to_vec(&view).unwrap().len(),serde_json::to_vec(&opened).unwrap().len());
 }
 #[test]
 fn saved_projection_rejects_late_open_and_corrupt_physical_or_financial_identity(){
  let Some(opened)=fixture()else{return;};let mut state=ProjectCalculationReceipts::default();let token=state.begin_open("main");
  let first=ProjectCalculationReceipts::prepare_opened(&token,opened.clone()).unwrap();state.begin_open("main");assert!(state.publish_opened("main",&token,first).is_err());
  let selection=&opened["archive"]["calculation"]["selection"]["actual"];
  for role in ["physicalRequestId","financeRequestId"]{
   let mut bad=opened.clone();let id=selection[role].as_str().unwrap();bad["archive"]["calculation"]["records"][id]["result"]["requestId"]="00000000-0000-4000-8000-000000000000".into();
   assert!(ProjectCalculationReceipts::prepare_opened(&token,bad).is_err());
  }
 }
}

#[cfg(test)]
mod saved_header_tests{
 use super::*;
 #[test]
 fn saved_projection_preserves_original_complete_archive_header_refusals(){
  let Ok(path)=std::env::var("YHC_V12_OPENED")else{return;};let opened:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();let a=&opened["archive"];check_saved_archive_headers(a).unwrap();
  let mut bad=a.clone();bad["unknown"]=true.into();assert!(check_saved_archive_headers(&bad).is_err());
  let mut bad=a.clone();bad["calculation"]["selection"]["unknown"]=true.into();assert!(check_saved_archive_headers(&bad).is_err());
  let id=a["calculation"]["selection"]["baselines"]["PV"]["physicalRequestId"].as_str().unwrap();let mut bad=a.clone();bad["calculation"]["records"][id]["result"]["requestId"]="wrong".into();assert!(check_saved_archive_headers(&bad).is_err());
 }
}

fn validate_saved_display(p:&Value,content:&Value)->Result<(),String>{
 let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();let exact=|v:&Value,keys:&[&str]|v.as_object().is_some_and(|o|o.len()==keys.len()&&keys.iter().all(|k|o.contains_key(*k)));
 let r=&p["result"];let mut result_keys=vec!["requestId","context","runIdentity","ledgerId","evaluationIdentity","evaluation","metrics","keyMetrics"];if r.get("baselineMetrics").is_some(){result_keys.push("baselineMetrics");}if !exact(r,&result_keys){return Err(bad());}
 if r["context"]["countryCode"]!=content["countryCode"]||r["context"]["projectType"]!=content["couplingWorkspace"]["input"]["common"]["projectType"]||r["evaluation"]!=content["couplingWorkspace"]["input"]["evaluation"]{return Err(bad());}
 if !exact(&r["context"],&["scope","countryCode","projectType","sessionId"])||r["context"]["scope"]!="TOOL"||[&r["requestId"],&r["context"]["sessionId"]].iter().any(|v|v.as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()))||[&r["ledgerId"],&r["evaluationIdentity"]].iter().any(|v|v.as_str().is_none_or(|s|!crate::portable::valid_hash(s))){return Err(bad());}
 if !exact(&r["metrics"],&["projectIrr","equityIrr","projectPayback","equityPayback","projectNpv","equityNpv","projectDynamicPayback","equityDynamicPayback"]){return Err(bad());}
 for (key,m)in r["metrics"].as_object().ok_or_else(bad)?{if !exact(m,&["value","status"]){return Err(bad());}match m["status"].as_str(){Some("COMPLETE")=>{let text=m["value"].as_str().ok_or_else(bad)?;if text.len()>200||text.parse::<f64>().is_err()||text.bytes().any(|b|!b.is_ascii_digit()&&b!=b'.'&&b!=b'-'){return Err(bad());}},Some("NO_IRR"|"MULTIPLE_OR_AMBIGUOUS_IRR")if key.ends_with("Irr")&&m["value"].is_null()=>{},Some("MISSING"|"NOT_APPLICABLE"|"NOT_RECOVERED_WITHIN_HORIZON")if m["value"].is_null()=>{},_=>return Err(bad())}}
 let s=&r["keyMetrics"];if !exact(s,&["kind","physicalIdentity","physicalGeneration","adoptionSha256","financialIdentity","values","comparisons"])||s["kind"]!="COUPLED_KEY_METRICS_V1"||s["physicalIdentity"]!=r["runIdentity"]||s["financialIdentity"]!=json!({"requestId":r["requestId"],"ledgerId":r["ledgerId"],"evaluationIdentity":r["evaluationIdentity"]}){return Err(bad());}
 let values=&s["values"];let names=["totalInvestmentCny","firstGenerationKwh","pvConsumptionRatio","dailyCycles","storageChargeKwh","storageDischargeKwh","confidenceRatio","projectIrr","equityIrr","projectNpv","projectDynamicPayback"];
 if !exact(values,&names){return Err(bad());}
 let physical=["firstGenerationKwh","pvConsumptionRatio","dailyCycles","storageChargeKwh","storageDischargeKwh","confidenceRatio"].into_iter().map(|k|(k,values[k].clone())).collect::<BTreeMap<_,_>>();
 crate::formal_runtime::validate_key_metrics(&json!({"identity":{"requestId":s["physicalIdentity"]["runId"],"inputSha256":s["physicalIdentity"]["inputSha256"],"generation":s["physicalGeneration"],"adoptionSha256":s["adoptionSha256"],"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP"},"physical":physical,"comparisons":s["comparisons"]}))?;
 for k in ["projectIrr","equityIrr","projectNpv","projectDynamicPayback"]{if values[k]!=r["metrics"][k]{return Err(bad());}}
 let initial=&values["totalInvestmentCny"];if !exact(initial,&["value","status"])||!matches!(initial["status"].as_str(),Some("COMPLETE"|"MISSING"))||initial["status"]=="MISSING"&&!initial["value"].is_null()||initial["status"]=="COMPLETE"&&initial["value"].as_str().is_none_or(|s|s.len()>100||s.is_empty()||s.bytes().any(|b|!b.is_ascii_digit()&&b!=b'.')||s.parse::<f64>().is_err()){return Err(bad());}
 let selection:&Value=&p["selection"];if !exact(selection,&["actual","baselines"]){return Err(bad());}let base=selection["baselines"].as_object().ok_or_else(bad)?;
 let mut models=content["couplingWorkspace"]["input"]["models"].as_array().ok_or_else(bad)?.iter().map(|m|m.as_str().map(str::to_owned).ok_or_else(bad)).collect::<Result<Vec<_>,_>>()?;models.sort();if base.keys().cloned().collect::<Vec<_>>()!=models{return Err(bad());}
 if let Some(aux)=r.get("baselineMetrics"){validate_baseline_cards(aux,&models)?;}
 let records=p["records"].as_object().ok_or_else(bad)?;let mut ids=std::collections::BTreeSet::new();
 for pair in std::iter::once(&selection["actual"]).chain(base.values()){
  if !exact(pair,&["physicalRequestId","financeRequestId"]){return Err(bad());}
  for key in ["physicalRequestId","financeRequestId"]{let id=pair[key].as_str().filter(|s|uuid::Uuid::parse_str(s).is_ok()).ok_or_else(bad)?;let record=records.get(id).ok_or_else(bad)?;if !exact(record,&["recordSha256","runtimeSha256"])||["recordSha256","runtimeSha256"].iter().any(|k|record[*k].as_str().is_none_or(|s|!crate::portable::valid_hash(s))){return Err(bad());}ids.insert(id);}
 }
 if ids.len()!=records.len()||r["requestId"]!=selection["actual"]["financeRequestId"]||r["runIdentity"]["runId"]!=selection["actual"]["physicalRequestId"]{return Err(bad());}Ok(())
}
pub(crate) fn verify_complete_display(p:&Value,archive:&Value)->Result<(),String>{
 validate_saved_display(p,&archive["content"])?;let bad=||"PROJECT_ARCHIVE_CORRUPT".to_owned();
 for k in ["projectId","projectVersionId","draftRevision","inputFingerprint"]{if p[k]!=archive[k]{return Err(bad());}}
 if p["selection"]!=archive["calculation"]["selection"]{return Err(bad());}
 for(id,proof)in p["records"].as_object().ok_or_else(bad)?{let record=&archive["calculation"]["records"][id];if proof["recordSha256"]!=crate::portable::digest(&serde_json::to_vec(record).map_err(|_|bad())?)||proof["runtimeSha256"]!=crate::portable::digest(&serde_json::to_vec(&record["runtimeManifest"]).map_err(|_|bad())?){return Err(bad());}}
 let finance=&archive["calculation"]["records"][p["selection"]["actual"]["financeRequestId"].as_str().ok_or_else(bad)?]["result"];
 let combined=finance["views"].as_array().and_then(|v|v.iter().find(|v|v["scopeCode"]=="COMBINED")).ok_or_else(bad)?;if p["result"]["metrics"]!=combined["metrics"]{return Err(bad());}
 if let Some(aux)=p["result"].get("baselineMetrics"){
  let selection:CalculationSelection=serde_json::from_value(p["selection"].clone()).map_err(|_|bad())?;
  if aux!=&independent_card_metrics(&selection,|id|archive["calculation"]["records"].get(id),finance)?{return Err(bad());}
 }Ok(())
}

#[cfg(test)]mod independent_card_tests{
 use super::*;
 fn fixture()->(CalculationSelection,Value,Value){
  let context=json!({"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":"same"});let evaluation=json!({"operatingYears":25,"discountRate":"0.06"});let mut records=json!({});let mut baselines=BTreeMap::new();
  for (model,rate)in[("PV","0.12"),("WIND","0.19")]{let pi=format!("{model}-physical");let fi=format!("{model}-finance");let identity=json!({"runId":pi,"inputSha256":"hash"});let metrics=json!({"projectIrr":{"value":rate,"status":"COMPLETE"},"equityIrr":{"value":null,"status":"NO_IRR"},"projectNpv":{"value":"-20000","status":"COMPLETE"},"projectDynamicPayback":{"value":null,"status":"NOT_RECOVERED_WITHIN_HORIZON"}});
   records[&pi]=json!({"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","result":{"requestId":pi,"runId":pi,"inputSha256":"hash","context":context,"models":[{"modelCode":model}]}});
   records[&fi]=json!({"operation":"MODEL_FINANCIAL_STATEMENTS_V1","request":{"payload":{"evaluation":evaluation}},"result":{"requestId":fi,"context":context,"evaluation":evaluation,"runIdentity":identity,"views":[{"scopeCode":model,"metrics":metrics},{"scopeCode":"COMBINED","metrics":{"projectIrr":{"value":"9","status":"COMPLETE"}}}]}});
   baselines.insert(model.into(),CalculationPair{physical_request_id:pi,finance_request_id:fi});
  }
  (CalculationSelection{actual:CalculationPair{physical_request_id:"actual".into(),finance_request_id:"actual-finance".into()},baselines},records,json!({"context":context,"evaluation":evaluation}))
 }
 #[test]fn independent_cards_extract_only_original_scope_with_small_bounded_size(){
  let(s,r,a)=fixture();let before=serde_json::to_vec(&r).unwrap();let value=independent_card_metrics(&s,|id|r.get(id),&a).unwrap();assert_eq!(value["PV"]["projectIrr"]["value"],"0.12");assert_eq!(value["WIND"]["projectIrr"]["value"],"0.19");assert_eq!(value["PV"]["projectNpv"]["value"],"-20000");assert!(serde_json::to_vec(&value).unwrap().len()<1024);assert_eq!(serde_json::to_vec(&r).unwrap(),before);
 }
 #[test]fn independent_cards_reject_wrong_scope_period_run_missing_and_duplicate_results(){
  let(s,r,a)=fixture();for mode in 0..6{let mut r=r.clone();let f=&mut r["PV-finance"]["result"];match mode{0=>f["evaluation"]["discountRate"]="0.08".into(),1=>f["runIdentity"]["runId"]="wrong".into(),2=>f["views"][0]["scopeCode"]="COMBINED".into(),3=>{let copy=f["views"][0].clone();f["views"].as_array_mut().unwrap().push(copy);},4=>f["context"]["sessionId"]="other".into(),_=>{r.as_object_mut().unwrap().remove("PV-physical");}}
   assert!(independent_card_metrics(&s,|id|r.get(id),&a).is_err(),"mode {mode}");
  }
 }
 #[test]fn independent_cards_reject_unknown_fields_models_and_invalid_metrics(){
  let(s,r,a)=fixture();let value=independent_card_metrics(&s,|id|r.get(id),&a).unwrap();let models=vec!["PV".into(),"WIND".into()];for mode in 0..5{let mut v=value.clone();match mode{0=>v["PV"]["extra"]=Value::Null,1=>v["STORAGE"]=v["PV"].clone(),2=>v["PV"]["projectNpv"]=json!({"value":null,"status":"NO_IRR"}),3=>v["PV"]["projectIrr"]["value"]="NaN".into(),_=>v["PV"]["projectIrr"]["value"]="1.2.3".into()}assert!(validate_baseline_cards(&v,&models).is_err());}
  assert!(validate_baseline_cards(&json!({}),&models).is_ok());
 }
}
