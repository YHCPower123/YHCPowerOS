//! Classified platform replica and deterministic intake receipt validation.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};
use std::collections::BTreeMap;
const CATEGORY:&str="DATA_RECOGNITION_PLUGIN";
const KEY:&str="LOAD_BILL_RECOGNITION";
fn invalid()->String{"DATA_RECOGNITION_RESPONSE_INVALID".into()}
pub(crate) fn digest(value:&Value)->Result<String,String>{Ok(crate::portable::digest(&serde_json::to_vec(value).map_err(|_|invalid())?))}
pub(crate) fn scope(country:&str,project:Option<&str>)->Result<(),String>{if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase())||project.is_some_and(|p|!matches!(p,"RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE")){return Err(invalid());}Ok(())}
fn schema_check(kind:&str,value:&Value)->Result<(),String>{
 static CONFIG:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 static RECEIPT:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 let cell=match kind{"Configuration"=>&CONFIG,"ImportReceipt"=>&RECEIPT,_=>return Err(invalid())};
 let validator=cell.get_or_init(||{let mut s:Value=serde_json::from_str(include_str!("../../../../contracts/data-recognition/v1/schema.json")).map_err(|_|invalid())?;s["$ref"]=json!(format!("#/$defs/{kind}"));jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&s).map_err(|_|invalid())}).as_ref().map_err(Clone::clone)?;
 if !validator.is_valid(value){return Err(invalid());}Ok(())
}
pub(crate) fn validate_configuration(v:&Value)->Result<(),String>{
 schema_check("Configuration",v)?;let l=&v["parameters"]["load"];let a=&v["parameters"]["ai"];
 for (list,key) in [("inputTypes","defaultType"),("formats","defaultFormat"),("intervals","defaultInterval")]{if !l[list].as_array().ok_or_else(invalid)?.contains(&l[key]){return Err(invalid());}}
 for (fields,count) in [(&l["fields"],4),(&v["parameters"]["bill"]["fields"],10)]{let mut keys=std::collections::BTreeSet::new();for f in fields.as_array().ok_or_else(invalid)?{keys.insert(f["key"].as_str().ok_or_else(invalid)?);}if keys.len()!=count{return Err(invalid());}}
 if a["stages"][0]["role"]!="VISION"||a["stages"][0]["provider"]!="QWEN"||a["stages"][1]["role"]!="STRUCTURE"||a["stages"][1]["provider"]!="DEEPSEEK"{return Err(invalid());}
 let mut seen=BTreeMap::new();for f in l["fields"].as_array().unwrap(){for alias in f["aliases"].as_array().unwrap(){let s=alias.as_str().unwrap().trim().to_lowercase().replace(' ',"");let key=f["key"].as_str().unwrap();if seen.insert(s,key).is_some_and(|old|old!=key){return Err(invalid());}}}Ok(())
}
pub(crate) fn validate_record(country:&str,r:&Value,history:bool)->Result<(),String>{
 scope(country,None)?;let names=["objectId","releaseId","version","countryCode","category","presetKey","status","configuration","contentSha256","updatedBy"];
 let obj=r.as_object().ok_or_else(invalid)?;if names.iter().any(|n|!obj.contains_key(*n))||obj.keys().any(|n|!names.contains(&n.as_str())&&n!="publishedBy")||r["countryCode"]!=country||r["category"]!=CATEGORY||r["presetKey"]!=KEY||r["version"].as_i64().is_none_or(|n|!(1..=9_007_199_254_740_991).contains(&n))||r["status"]!="PUBLISHED"&&(!history||r["status"]!="INACTIVE"){return Err(invalid());}
 for key in ["objectId","releaseId","updatedBy"]{uuid_value(&r[key])?;}if obj.contains_key("publishedBy"){uuid_value(&r["publishedBy"])?;}
 let c=&r["configuration"];validate_configuration(c)?;if c["countryCode"]!=country||c["sourceRefs"].as_array().is_none_or(|a|a.is_empty())||r["contentSha256"]!=digest(c)?{return Err(invalid());}Ok(())
}
fn uuid_value(v:&Value)->Result<(),String>{let s=v.as_str().ok_or_else(invalid)?;if uuid::Uuid::parse_str(s).map_err(|_|invalid())?.to_string()!=s{return Err(invalid());}Ok(())}
pub(crate) fn validate_current(country:&str,project:&str,v:&Value)->Result<(),String>{
 scope(country,Some(project))?;let names=["countryCode","category","projectType","revision","status","items"];
 if v.as_object().is_none_or(|o|o.len()!=6||names.iter().any(|n|!o.contains_key(*n)))||v["countryCode"]!=country||v["category"]!=CATEGORY||v["projectType"]!=project||v["revision"].as_i64().is_none_or(|n|!(0..=9_007_199_254_740_991).contains(&n))||!matches!(v["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED")){return Err(invalid());}
 let items=v["items"].as_array().ok_or_else(invalid)?;if items.len()!=if v["status"]=="PUBLISHED"{1}else{0}{return Err(invalid());}
 for r in items{validate_record(country,r,false)?;if !r["configuration"]["projectTypes"].as_array().unwrap().contains(&json!(project)){return Err(invalid());}}Ok(())
}
pub(crate) fn head(v:&Value)->Value{let r=&v["items"][0];json!({"countryCode":v["countryCode"],"category":CATEGORY,"projectType":v["projectType"],"revision":v["revision"],"status":v["status"],"releaseId":r["releaseId"],"contentSha256":r["contentSha256"]})}
pub(crate) fn read_release(db:&Connection,country:&str,id:&str)->Result<Value,String>{
 scope(country,None)?;uuid_value(&json!(id))?;let raw:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND release_id=?3",params![country,CATEGORY,id],|r|r.get(0)).optional().map_err(|_|invalid())?;
 let v:Value=serde_json::from_str(&raw.ok_or("DATA_RECOGNITION_RELEASE_NOT_INSTALLED")?).map_err(|_|invalid())?;validate_record(country,&v,true)?;if v["releaseId"]!=id{return Err(invalid());}Ok(v)
}
pub(crate) fn read(db:&Connection,country:&str,project:&str)->Result<Option<Value>,String>{
 scope(country,Some(project))?;let row:Option<(i64,String,String,String)>=db.query_row("SELECT revision,status,release_ids_json,snapshot_sha256 FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code=?2 AND project_type=?3",params![country,CATEGORY,project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(|_|invalid())?;
 row.map(|(revision,status,raw,sha)|{let ids:Vec<String>=serde_json::from_str(&raw).map_err(|_|invalid())?;let items=ids.iter().map(|id|read_release(db,country,id)).collect::<Result<Vec<_>,_>>()?;let value=json!({"countryCode":country,"category":CATEGORY,"projectType":project,"revision":revision,"status":status,"items":items});validate_current(country,project,&value)?;if digest(&value)?!=sha{return Err(invalid());}Ok(value)}).transpose()
}
pub(crate) fn install(db:&Connection,country:&str,project:&str,previous:Option<&Value>,v:&Value)->Result<(),String>{
 validate_current(country,project,v)?;let tx=db.unchecked_transaction().map_err(|_|invalid())?;let old=read(&tx,country,project)?;
 if old.as_ref()!=previous||old.as_ref().is_some_and(|o|o["revision"].as_i64()>v["revision"].as_i64()||o["revision"]==v["revision"]&&o!=v){return Err("DATA_RECOGNITION_SOURCE_CHANGED".into());}
 let mut ids=vec![];for r in v["items"].as_array().unwrap(){let id=r["releaseId"].as_str().unwrap();let existing:Option<String>=tx.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE release_id=?1",[id],|r|r.get(0)).optional().map_err(|_|invalid())?;
  if let Some(raw)=existing{let old:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;let mut a=old.clone();let mut b=r.clone();for v in [&mut a,&mut b]{v.as_object_mut().unwrap().remove("status");}if a!=b{return Err(invalid());}}
  else{tx.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![id,country,CATEGORY,KEY,r["objectId"].as_str(),r["version"].as_i64(),r["contentSha256"].as_str(),r.to_string()]).map_err(|_|invalid())?;}ids.push(id);}
 tx.execute("INSERT INTO platform_simulation_preset_head(country_code,category_code,project_type,revision,status,release_ids_json,snapshot_sha256) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,category_code,project_type) DO UPDATE SET revision=excluded.revision,status=excluded.status,release_ids_json=excluded.release_ids_json,snapshot_sha256=excluded.snapshot_sha256",params![country,CATEGORY,project,v["revision"].as_i64(),v["status"].as_str(),serde_json::to_string(&ids).map_err(|_|invalid())?,digest(v)?]).map_err(|_|invalid())?;
 tx.commit().map_err(|_|invalid())?;Ok(())
}
pub(crate) fn verify_workspace(db:&Connection,country:&str,w:&Value)->Result<(),String>{
 if let Some(receipts)=w.pointer("/editor/dataRecognition").and_then(Value::as_object){for (key,r) in receipts{schema_check("ImportReceipt",r)?;let expected=if key=="load"{"LOAD"}else if key=="bill"{"BILL"}else{return Err(invalid());};if r["capability"]!=expected||r["method"]!=if key=="load"{"LOAD_IMPORT_HOURLY_V1"}else{"BILL_ENTRY_NORMALIZATION_V1"}{return Err(invalid());}
  let reference=&r["reference"];let release=read_release(db,country,reference["releaseId"].as_str().ok_or_else(invalid)?)?;
  for k in ["objectId","releaseId","version","countryCode","presetKey","contentSha256"]{if reference[k]!=release[k]{return Err(invalid());}}
  if r["outputSha256"]!=digest(&w["input"][key])?{return Err("DATA_RECOGNITION_OUTPUT_MISMATCH".into());}
 }}Ok(())
}
#[cfg(test)]#[path="data_recognition_tests.rs"]pub(crate) mod tests;
