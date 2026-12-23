//! Immutable suite replica sharing the original preset release and head.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::{collections::BTreeSet,sync::OnceLock};
const CATEGORY:&str="COUPLED_SIMULATION_PROFILE";
pub(crate) const PROJECTS:[&str;3]=["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"];
const MODELS:[&str;5]=["WIND","PV","DIESEL","STORAGE","CHARGING"];
fn invalid()->String{"COUPLED_PARAMETER_SUITE_INVALID".into()}
fn storage()->String{"COUPLED_PARAMETER_SUITE_STORAGE_FAILED".into()}
fn closed(v:&Value,keys:&[&str])->bool{v.as_object().is_some_and(|m|m.len()==keys.len()&&keys.iter().all(|k|m.contains_key(*k)))}
fn hash(v:&Value)->bool{v.as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))}
fn identity(v:&Value)->bool{v.as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok_and(|u|u.to_string()==s))}
pub(crate) fn digest(v:&Value)->Result<String,String>{Ok(format!("{:x}",Sha256::digest(serde_json::to_vec(v).map_err(|_|invalid())?)))}
pub(crate) fn scope(country:&str,project:&str)->Result<(),String>{crate::simulation_presets::scope(country,CATEGORY,Some(project))}
fn validator(version:&Value)->Result<&'static jsonschema::Validator,String>{
 static V1:OnceLock<Result<jsonschema::Validator,String>>=OnceLock::new();static V2:OnceLock<Result<jsonschema::Validator,String>>=OnceLock::new();
 let(cell,source)=match version.as_str(){Some("1.0.0")=>(&V1,include_str!("../../../../contracts/coupled-parameter-suite/v1/schema.json")),Some("2.0.0")=>(&V2,include_str!("../../../../contracts/coupled-parameter-suite/v2/schema.json")),_=>return Err(invalid())};
 cell.get_or_init(||{let schema:Value=serde_json::from_str(source).map_err(|_|invalid())?;jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&schema).map_err(|_|invalid())}).as_ref().map_err(Clone::clone)
}
fn merge(base:&Value,patch:&Value)->Value{
 let mut result=base.as_object().cloned().unwrap_or_default();
 for(k,v)in patch.as_object().unwrap(){let value=if v.is_object(){merge(result.get(k).unwrap_or(&Value::Null),v)}else{v.clone()};result.insert(k.clone(),value);}
 Value::Object(result)
}
pub(crate) fn validate_pair(country:&str,project:&str,pair:&Value)->Result<(),String>{
 scope(country,project)?;
 if !closed(pair,&["profile","payload","suiteSha256"])||serde_json::to_vec(&pair["payload"]).map_err(|_|invalid())?.len()>1048576
  ||!validator(&pair["payload"]["contractVersion"])?.is_valid(&pair["payload"]){return Err(invalid());}
 let profile=&pair["profile"];let p=&pair["payload"];
 crate::simulation_presets::validate_record(country,CATEGORY,profile,true)?;
 if p["countryCode"]!=country||p["projectType"]!=project||profile["configuration"]["projectTypes"]!=json!([project])
  ||p["sourceRefs"]!=profile["configuration"]["sourceRefs"]||pair["suiteSha256"]!=digest(p)?{return Err(invalid());}
 for key in ["objectId","releaseId","version","contentSha256"]{if p["profileReference"][key]!=profile[key]{return Err(invalid());}}
 for model in MODELS{
  let binding=&p["models"][model];let source=&binding["source"];let revision=source["revision"].as_u64().ok_or_else(invalid)?;
  if source["modelCode"]!=model||binding["owner"]["modelCode"]!=model||binding["owner"]["revision"]!=revision
   ||binding["owner"]["sha256"]!=digest(source)?||binding["availability"]!=if revision>0{"AVAILABLE"}else{"MISSING"}{return Err(invalid());}
  for defaults in [&source["defaults"],&binding["changes"]]{for field in ["economicProfiles","formalProfiles"]{
   if defaults[field].as_object().is_some_and(|o|o.keys().any(|k|k!=project)){return Err(invalid());}
  }}
  if revision>0{
   crate::simulation_preview_defaults::validate(source,model)?;
   let mut merged=source.clone();merged["defaults"]=merge(&source["defaults"],&binding["changes"]);
   crate::simulation_preview_defaults::validate(&merged,model)?;
  }
 }Ok(())
}
pub(crate) fn validate_current(country:&str,project:&str,v:&Value)->Result<(),String>{
 scope(country,project)?;
 if !closed(v,&["contractVersion","countryCode","projectType","revision","status","suite"])||v["contractVersion"]!="1.0.0"||v["countryCode"]!=country||v["projectType"]!=project
  ||v["revision"].as_i64().is_none_or(|r|!(0..=9_007_199_254_740_991).contains(&r))
  ||!matches!(v["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED"|"LEGACY_ONLY"))||(v["status"]=="PUBLISHED")!=!v["suite"].is_null(){return Err(invalid());}
 if !v["suite"].is_null(){validate_pair(country,project,&v["suite"])?;}Ok(())
}
pub(crate) fn validate_head(country:&str,v:&Value)->Result<(),String>{
 if !closed(v,&["contractVersion","countryCode","revision","items"])||v["contractVersion"]!="1.0.0"||v["countryCode"]!=country
  ||v["revision"].as_i64().is_none_or(|n|!(0..=9_007_199_254_740_991).contains(&n)){return Err(invalid());}
 let items=v["items"].as_array().filter(|a|a.len()==3).ok_or_else(invalid)?;let mut seen=BTreeSet::new();
 for item in items{
  let project=item["projectType"].as_str().ok_or_else(invalid)?;scope(country,project)?;
  if !closed(item,&["projectType","status","releaseId","suiteSha256"])||!seen.insert(project)
   ||!matches!(item["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED"|"LEGACY_ONLY")){return Err(invalid());}
  if item["status"]=="PUBLISHED"{if !identity(&item["releaseId"])||!hash(&item["suiteSha256"]){return Err(invalid());}}
  else if !item["releaseId"].is_null()||!item["suiteSha256"].is_null(){return Err(invalid());}
 }Ok(())
}
pub(crate) fn head(db:&Connection,country:&str,project:&str)->Result<Option<Value>,String>{
 scope(country,project)?;let Some(mut v)=crate::simulation_presets::head(db,country,CATEGORY,project)? else{return Ok(None)};
 let state:Option<String>=db.query_row("SELECT coupled_suite_status FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code=?2 AND project_type=?3",params![country,CATEGORY,project],|r|r.get(0)).map_err(|_|storage())?;
 v["coupledSuiteStatus"]=json!(state);Ok(Some(v))
}
pub(crate) fn read_release(db:&Connection,country:&str,release:&str)->Result<Value,String>{
 let mut profile=crate::simulation_presets::read_release(db,country,CATEGORY,release)?;profile["status"]=json!("PUBLISHED");
 let row:(String,String,String)=db.query_row("SELECT payload_json,suite_sha256,project_type FROM platform_coupled_parameter_suite WHERE release_id=?1 AND country_code=?2",params![release,country],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|_|storage())?.ok_or("COUPLED_PARAMETER_SUITE_NOT_INSTALLED")?;
 let pair=json!({"profile":profile,"payload":serde_json::from_str::<Value>(&row.0).map_err(|_|storage())?,"suiteSha256":row.1});
 validate_pair(country,&row.2,&pair)?;Ok(pair)
}
pub(crate) fn read(db:&Connection,country:&str,project:&str)->Result<Value,String>{
 let h=head(db,country,project)?.ok_or("COUPLED_PARAMETER_SUITE_NOT_INSTALLED")?;
 let status=h["coupledSuiteStatus"].as_str().unwrap_or(if h["status"]=="PUBLISHED"{"LEGACY_ONLY"}else if h["status"]=="STOPPED"{"STOPPED"}else{"MISSING"});
 let pair=if status=="PUBLISHED"{
  let ids=h["releaseIds"].as_array().filter(|a|a.len()==1).ok_or_else(storage)?;
  let v=read_release(db,country,ids[0].as_str().ok_or_else(storage)?)?;validate_pair(country,project,&v)?;v
 }else{Value::Null};
 let v=json!({"contractVersion":"1.0.0","countryCode":country,"projectType":project,"revision":h["revision"],"status":status,"suite":pair});
 if status=="PUBLISHED"{
  let snapshot=json!({"countryCode":country,"category":CATEGORY,"projectType":project,"revision":h["revision"],"status":"PUBLISHED","items":[v["suite"]["profile"]]});
  if h["snapshotSha256"]!=digest(&snapshot)?{return Err(storage());}
 }
 validate_current(country,project,&v)?;Ok(v)
}
fn store_profile(db:&Connection,country:&str,profile:&Value)->Result<(),String>{
 let id=profile["releaseId"].as_str().unwrap();let key=profile["presetKey"].as_str().unwrap();
 let newest:Option<i64>=db.query_row("SELECT max(version) FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND preset_key=?3",params![country,CATEGORY,key],|r|r.get(0)).map_err(|_|storage())?;
 if newest.is_some_and(|n|n>profile["version"].as_i64().unwrap()){return Err("COUPLED_PARAMETER_SUITE_VERSION_ROLLBACK".into());}
 let old:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE release_id=?1",[id],|r|r.get(0)).optional().map_err(|_|storage())?;
 if let Some(raw)=old{
  let mut old:Value=serde_json::from_str(&raw).map_err(|_|storage())?;crate::simulation_presets::validate_record(country,CATEGORY,&old,true)?;
  old["status"]=json!("PUBLISHED");if old!=*profile{return Err("COUPLED_PARAMETER_SUITE_RELEASE_CONFLICT".into());}return Ok(());
 }
 let object:Option<String>=db.query_row("SELECT object_id FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND preset_key=?3 LIMIT 1",params![country,CATEGORY,key],|r|r.get(0)).optional().map_err(|_|storage())?;
 if object.is_some_and(|v|profile["objectId"]!=v){return Err("COUPLED_PARAMETER_SUITE_RELEASE_CONFLICT".into());}
 db.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
  params![id,country,CATEGORY,key,profile["objectId"].as_str().unwrap(),profile["version"].as_i64().unwrap(),profile["contentSha256"].as_str().unwrap(),profile.to_string()]).map_err(|_|storage())?;Ok(())
}
/// Caller owns one transaction including all three suites and update receipt.
pub(crate) fn install_in_transaction(db:&Connection,country:&str,project:&str,expected:Option<&Value>,v:&Value)->Result<(),String>{
 validate_current(country,project,v)?;let old=head(db,country,project)?;
 if old.as_ref()!=expected{return Err("COUPLED_PARAMETER_SUITE_UPDATE_CONFLICT".into());}
 let status=v["status"].as_str().unwrap();let profile_status=if status=="PUBLISHED"{"PUBLISHED"}else if status=="STOPPED"{"STOPPED"}else{"MISSING"};
 let rows=if status=="PUBLISHED"{vec![v["suite"]["profile"].clone()]}else{vec![]};
 let snapshot=json!({"countryCode":country,"category":CATEGORY,"projectType":project,"revision":v["revision"],"status":profile_status,"items":rows});
 let sha=digest(&snapshot)?;
 if let Some(old)=old{
  if v["revision"].as_i64()<old["revision"].as_i64(){return Err("COUPLED_PARAMETER_SUITE_REVISION_ROLLBACK".into());}
  if v["revision"]==old["revision"]&&(old["snapshotSha256"]!=sha||!old["coupledSuiteStatus"].is_null()&&old["coupledSuiteStatus"]!=status){return Err("COUPLED_PARAMETER_SUITE_REVISION_CONFLICT".into());}
 }
 if status=="PUBLISHED"{
  let pair=&v["suite"];store_profile(db,country,&pair["profile"])?;let id=pair["profile"]["releaseId"].as_str().unwrap();
  let existing:Option<(String,String)>=db.query_row("SELECT payload_json,suite_sha256 FROM platform_coupled_parameter_suite WHERE release_id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|_|storage())?;
  if let Some((raw,sha))=existing{
   if serde_json::from_str::<Value>(&raw).map_err(|_|storage())?!=pair["payload"]||pair["suiteSha256"]!=sha{return Err("COUPLED_PARAMETER_SUITE_RELEASE_CONFLICT".into());}
  }else{
   db.execute("INSERT INTO platform_coupled_parameter_suite(release_id,country_code,project_type,payload_json,suite_sha256) VALUES(?1,?2,?3,?4,?5)",params![id,country,project,pair["payload"].to_string(),pair["suiteSha256"].as_str().unwrap()]).map_err(|_|storage())?;
  }
 }
 let ids:Vec<_>=rows.iter().map(|r|r["releaseId"].clone()).collect();
 db.execute("INSERT INTO platform_simulation_preset_head(country_code,category_code,project_type,revision,status,release_ids_json,snapshot_sha256,coupled_suite_status) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(country_code,category_code,project_type) DO UPDATE SET revision=excluded.revision,status=excluded.status,release_ids_json=excluded.release_ids_json,snapshot_sha256=excluded.snapshot_sha256,coupled_suite_status=excluded.coupled_suite_status",
  params![country,CATEGORY,project,v["revision"].as_i64().unwrap(),profile_status,json!(ids).to_string(),sha,status]).map_err(|_|storage())?;Ok(())
}
pub(crate) fn install(db:&Connection,country:&str,project:&str,expected:Option<&Value>,v:&Value)->Result<(),String>{
 let tx=db.unchecked_transaction().map_err(|_|storage())?;install_in_transaction(&tx,country,project,expected,v)?;tx.commit().map_err(|_|storage())
}
