//! Classified platform replica and deterministic intake receipt validation.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};

const CATEGORY:&str="FINANCIAL_CALCULATION_PLUGIN";
const KEY:&str="COUNTRY_FINANCE_DEFAULT";
fn invalid()->String{"FINANCIAL_CAPABILITY_RESPONSE_INVALID".into()}
pub(crate) fn digest(value:&Value)->Result<String,String>{Ok(crate::portable::digest(&serde_json::to_vec(value).map_err(|_|invalid())?))}
pub(crate) fn scope(country:&str,project:Option<&str>)->Result<(),String>{if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase())||project.is_some_and(|p|!matches!(p,"RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE")){return Err(invalid());}Ok(())}
fn schema_check(kind:&str,value:&Value)->Result<(),String>{
 static CONFIG:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 static RECEIPT:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 let cell=match kind{"Configuration"=>&CONFIG,"FinancialBinding"=>&RECEIPT,_=>return Err(invalid())};
 let validator=cell.get_or_init(||{let mut s:Value=serde_json::from_str(include_str!("../../../../contracts/financial-capability/v1/schema.json")).map_err(|_|invalid())?;s=json!({"$schema":s["$schema"],"$defs":s["$defs"],"$ref":format!("#/$defs/{kind}")});jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&s).map_err(|_|invalid())}).as_ref().map_err(Clone::clone)?;
 if !validator.is_valid(value){return Err(invalid());}Ok(())
}
pub(crate) fn validate_configuration(v:&Value)->Result<(),String>{
 schema_check("Configuration",v)?;
 if v["countryCode"]!="CN"||v["parameters"]["taxMethodVersion"]!="CN_FIRST_YEAR_PROFIT_TIERS_V1"{return Err(invalid());}
 let tiers=v["parameters"]["tiers"].as_object().ok_or_else(invalid)?;
 for tier in tiers.values(){for rate in tier.as_object().ok_or_else(invalid)?.values(){let s=rate.as_str().ok_or_else(invalid)?;if !crate::formal_runtime::financial_ratio(s){return Err(invalid());}}}Ok(())
}
pub(crate) fn validate_record(country:&str,r:&Value,history:bool)->Result<(),String>{
 scope(country,None)?;let names=["objectId","releaseId","version","countryCode","category","presetKey","status","configuration","contentSha256","updatedBy"];
 let obj=r.as_object().ok_or_else(invalid)?;if names.iter().any(|n|!obj.contains_key(*n))||obj.keys().any(|n|!names.contains(&n.as_str())&&n!="publishedBy")||r["countryCode"]!=country||r["category"]!=CATEGORY||r["presetKey"]!=KEY||r["version"].as_i64().is_none_or(|n|!(1..=9_007_199_254_740_991).contains(&n))||r["status"]!="PUBLISHED"&&(!history||r["status"]!="INACTIVE"){return Err(invalid());}
 for key in ["objectId","releaseId","updatedBy"]{uuid_value(&r[key])?;}if obj.contains_key("publishedBy"){uuid_value(&r["publishedBy"])?;}
 let c=&r["configuration"];validate_configuration(c)?;if c["countryCode"]!=country||c["sourceRefs"].as_array().is_none_or(|a|a.is_empty())||r["contentSha256"]!=digest(c)?{return Err(invalid());}Ok(())
}
fn uuid_value(v:&Value)->Result<(),String>{let s=v.as_str().ok_or_else(invalid)?;if uuid::Uuid::parse_str(s).map_err(|_|invalid())?.to_string()!=s{return Err(invalid());}Ok(())}
pub(crate) fn validate_current(country:&str,v:&Value)->Result<(),String>{
 scope(country,None)?;let names=["countryCode","category","revision","status","items"];
 if v.as_object().is_none_or(|o|o.len()!=5||names.iter().any(|n|!o.contains_key(*n)))||v["countryCode"]!=country||v["category"]!=CATEGORY||v["revision"].as_i64().is_none_or(|n|!(0..=9_007_199_254_740_991).contains(&n))||!matches!(v["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED")){return Err(invalid());}
 let items=v["items"].as_array().ok_or_else(invalid)?;if items.len()!=if v["status"]=="PUBLISHED"{1}else{0}{return Err(invalid());}
 for r in items{validate_record(country,r,false)?;}Ok(())
}
pub(crate) fn validate_head(country:&str,v:&Value)->Result<(),String>{
 scope(country,None)?;
 let keys=["countryCode","category","revision","status","releaseId","contentSha256"];
 if v.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|key|!o.contains_key(*key)))||v["countryCode"]!=country||v["category"]!=CATEGORY
  ||v["revision"].as_u64().is_none_or(|n|n>9_007_199_254_740_991)||!matches!(v["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED")){return Err(invalid());}
 if v["status"]=="PUBLISHED"{
  uuid_value(&v["releaseId"])?;
  if !v["contentSha256"].as_str().is_some_and(crate::portable::valid_hash){return Err(invalid());}
 }else if !v["releaseId"].is_null()||!v["contentSha256"].is_null(){return Err(invalid());}
 Ok(())
}
pub(crate) fn head(v:&Value)->Value{let r=&v["items"][0];json!({"countryCode":v["countryCode"],"category":CATEGORY,"revision":v["revision"],"status":v["status"],"releaseId":r["releaseId"],"contentSha256":r["contentSha256"]})}
pub(crate) fn read_release(db:&Connection,country:&str,id:&str)->Result<Value,String>{
 scope(country,None)?;uuid_value(&json!(id))?;let raw:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND release_id=?3",params![country,CATEGORY,id],|r|r.get(0)).optional().map_err(|_|invalid())?;
 let v:Value=serde_json::from_str(&raw.ok_or("FINANCIAL_CAPABILITY_RELEASE_NOT_INSTALLED")?).map_err(|_|invalid())?;validate_record(country,&v,true)?;if v["releaseId"]!=id{return Err(invalid());}Ok(v)
}
pub(crate) fn read(db:&Connection,country:&str)->Result<Option<Value>,String>{
 scope(country,None)?;let row:Option<(i64,String,String,String)>=db.query_row("SELECT revision,status,release_ids_json,snapshot_sha256 FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code=?2 AND project_type=?3",params![country,CATEGORY,"ALL"],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(|_|invalid())?;
 row.map(|(revision,status,raw,sha)|{let ids:Vec<String>=serde_json::from_str(&raw).map_err(|_|invalid())?;let items=ids.iter().map(|id|read_release(db,country,id)).collect::<Result<Vec<_>,_>>()?;let value=json!({"countryCode":country,"category":CATEGORY,"revision":revision,"status":status,"items":items});validate_current(country,&value)?;if digest(&value)?!=sha{return Err(invalid());}Ok(value)}).transpose()
}
fn same_release(left:&Value,right:&Value)->bool{
 let (Some(left),Some(right))=(left.as_object(),right.as_object()) else{return false;};
 left.len()==right.len()&&left.iter().all(|(key,value)|key=="status"||right.get(key)==Some(value))
}

fn write_release(db:&Connection,country:&str,record:&Value)->Result<(),String>{
 let id=record["releaseId"].as_str().ok_or_else(invalid)?;
 let existing:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE release_id=?1",[id],|r|r.get(0)).optional().map_err(|_|invalid())?;
 if let Some(raw)=existing{
  let old:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;
  validate_record(country,&old,true)?;
  if !same_release(&old,record){return Err(invalid());}
 }else{
  db.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![id,country,CATEGORY,KEY,record["objectId"].as_str(),record["version"].as_i64(),record["contentSha256"].as_str(),record.to_string()]).map_err(|_|invalid())?;
 }
 Ok(())
}

pub(crate) fn install_release(db:&Connection,country:&str,id:&str,record:&Value)->Result<Value,String>{
 validate_record(country,record,true)?;
 if record["releaseId"]!=id{return Err(invalid());}
 let tx=db.unchecked_transaction().map_err(|_|invalid())?;
 write_release(&tx,country,record)?;
 let stored=read_release(&tx,country,id)?;
 tx.commit().map_err(|_|invalid())?;
 Ok(stored)
}

pub(crate) fn install(db:&Connection,country:&str,previous:Option<&Value>,v:&Value)->Result<(),String>{
 let tx=db.unchecked_transaction().map_err(|_|invalid())?; install_in_transaction(&tx,country,previous,v,None)?; tx.commit().map_err(|_|invalid())
}

/// A first-release seed carries the source environment's counter. The server
/// can replace that exact seed with its own published identity for the same rule.
pub(crate) fn install_from_server(db:&Connection,country:&str,previous:Option<&Value>,v:&Value,bundled:Option<&Value>)->Result<(),String>{
 let tx=db.unchecked_transaction().map_err(|_|invalid())?;
 install_in_transaction(&tx,country,previous,v,bundled)?;
 tx.commit().map_err(|_|invalid())
}
pub(crate) fn install_in_transaction(db:&Connection,country:&str,previous:Option<&Value>,v:&Value,bundled:Option<&Value>)->Result<(),String>{
 validate_current(country,v)?;
 let old=read(db,country)?;
 let replaces_bundle=old.as_ref().zip(bundled).is_some_and(|(old,seed)|{
  old==seed && old["status"]=="PUBLISHED" && v["status"]=="PUBLISHED"
   && old["items"][0]["configuration"]==v["items"][0]["configuration"]
 });
 if old.as_ref()!=previous||!replaces_bundle&&old.as_ref().is_some_and(|o|o["revision"].as_i64()>v["revision"].as_i64()||o["revision"]==v["revision"]&&o!=v){return Err("FINANCIAL_CAPABILITY_SOURCE_CHANGED".into());}
 let mut ids=vec![];
 for record in v["items"].as_array().unwrap(){
  write_release(db,country,record)?;
  ids.push(record["releaseId"].as_str().unwrap());
 }
 db.execute("INSERT INTO platform_simulation_preset_head(country_code,category_code,project_type,revision,status,release_ids_json,snapshot_sha256) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,category_code,project_type) DO UPDATE SET revision=excluded.revision,status=excluded.status,release_ids_json=excluded.release_ids_json,snapshot_sha256=excluded.snapshot_sha256",params![country,CATEGORY,"ALL",v["revision"].as_i64(),v["status"].as_str(),serde_json::to_string(&ids).map_err(|_|invalid())?,digest(v)?]).map_err(|_|invalid())?;
 Ok(())
}

pub(crate) fn verify_binding(db:&Connection,country:&str,b:&Value)->Result<Value,String>{
 schema_check("FinancialBinding",b)?;if b["countryCode"]!=country||b["reference"]["countryCode"]!=country||b["financeMethodVersion"]!="MODEL_FINANCIAL_STATEMENTS_V1"||b["taxMethodVersion"]!="CN_FIRST_YEAR_PROFIT_TIERS_V1"{return Err(invalid());}
 let reference=&b["reference"];let r=read_release(db,country,reference["releaseId"].as_str().ok_or_else(invalid)?)?;
 for key in ["objectId","releaseId","version","countryCode","presetKey","contentSha256"]{if r[key]!=reference[key]{return Err(invalid());}}
 if reference["name"]!=r["configuration"]["name"]||reference["methodVersion"]!=r["configuration"]["methodVersion"]||reference["contractVersion"]!=r["configuration"]["contractVersion"]{return Err(invalid());}Ok(r)
}
pub(crate) fn verify_request(db:&Connection,request:&Value)->Result<(),String>{
 if let Some(b)=request.get("financialBinding"){
  if request["operation"]!="MODEL_FINANCIAL_STATEMENTS_V1"{return Err(invalid());}
  let country=request["payload"]["context"]["countryCode"].as_str().ok_or_else(invalid)?;let r=verify_binding(db,country,b)?;
  for a in request["payload"]["ledger"]["accounts"].as_array().ok_or_else(invalid)?{if a["taxes"].get("projectTierOverride").is_some_and(|v|!v.is_boolean()){return Err(invalid());}if a["taxes"]["projectTierOverride"]!=true&&a["taxes"]["tiers"]!=r["configuration"]["parameters"]["tiers"]{return Err("FINANCIAL_CAPABILITY_TAX_MISMATCH".into());}}
 }Ok(())
}
pub(crate) fn verify_workspace(db:&Connection,country:&str,w:&Value)->Result<(),String>{
 if let Some(adoption)=w.pointer("/input/financial"){
  let stored=verify_binding(db,country,&adoption["binding"])?;
  let saved=&adoption["rule"];
  validate_record(country,saved,true)?;
  if !same_release(saved,&stored){return Err(invalid());}
 }
 Ok(())
}
#[cfg(test)]#[path="financial_capability_tests.rs"]mod tests;

pub(crate) fn validate_binding_shape(b:&Value)->Result<(),String>{schema_check("FinancialBinding",b)}
