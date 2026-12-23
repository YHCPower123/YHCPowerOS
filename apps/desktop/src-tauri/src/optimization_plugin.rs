//! Classified platform replica and deterministic intake receipt validation.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};

const CATEGORY:&str="OPTIMIZATION_ANALYSIS_PLUGIN";
const KEY:&str="OPTIMIZATION_SENSITIVITY";
fn invalid()->String{"OPTIMIZATION_PLUGIN_RESPONSE_INVALID".into()}
pub(crate) fn digest(value:&Value)->Result<String,String>{Ok(crate::portable::digest(&serde_json::to_vec(value).map_err(|_|invalid())?))}
pub(crate) fn scope(country:&str,project:Option<&str>)->Result<(),String>{if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase())||project.is_some_and(|p|!matches!(p,"RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE")){return Err(invalid());}Ok(())}
fn schema_check(kind:&str,value:&Value)->Result<(),String>{
 static CONFIG:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 if kind!="Configuration"{return Err(invalid());}
 let validator=CONFIG.get_or_init(||{let s:Value=serde_json::from_str(include_str!("../../../../contracts/optimization-analysis/v1/schema.json")).map_err(|_|invalid())?;jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&s).map_err(|_|invalid())}).as_ref().map_err(Clone::clone)?;
 if !validator.is_valid(value){return Err(invalid());}Ok(())
}
pub(crate) fn validate_configuration(v:&Value)->Result<(),String>{
 schema_check("Configuration",v)?;
 let p=&v["parameters"];let step=p["defaultStepPercent"].as_str().ok_or_else(invalid)?.parse::<f64>().map_err(|_|invalid())?;
 if !(step>0.0&&step<=33.3333){return Err(invalid());}
 for key in ["projectTypes","parameters/supportedModels"]{let a=if key=="projectTypes"{&v["projectTypes"]}else{&p["supportedModels"]};let a=a.as_array().ok_or_else(invalid)?;let mut seen=std::collections::BTreeSet::new();for x in a{if !seen.insert(x.as_str().ok_or_else(invalid)?){return Err(invalid());}}}Ok(())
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
 let names=["countryCode","category","revision","status","releaseId","contentSha256"];
 if v.as_object().is_none_or(|o|o.len()!=names.len()||names.iter().any(|n|!o.contains_key(*n)))||v["countryCode"]!=country||v["category"]!=CATEGORY||v["revision"].as_i64().is_none_or(|n|!(0..=9_007_199_254_740_991).contains(&n))||!matches!(v["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"|"REMOVED")){return Err(invalid());}
 if v["status"]=="PUBLISHED"{uuid_value(&v["releaseId"])?;let sha=v["contentSha256"].as_str().ok_or_else(invalid)?;if sha.len()!=64||!sha.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(invalid());}}
 else if !v["releaseId"].is_null()||!v["contentSha256"].is_null(){return Err(invalid());}Ok(())
}
pub(crate) fn head(v:&Value)->Value{let r=&v["items"][0];json!({"countryCode":v["countryCode"],"category":CATEGORY,"revision":v["revision"],"status":v["status"],"releaseId":r["releaseId"],"contentSha256":r["contentSha256"]})}
pub(crate) fn read_release(db:&Connection,country:&str,id:&str)->Result<Value,String>{
 scope(country,None)?;uuid_value(&json!(id))?;let raw:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND release_id=?3",params![country,CATEGORY,id],|r|r.get(0)).optional().map_err(|_|invalid())?;
 let v:Value=serde_json::from_str(&raw.ok_or("OPTIMIZATION_PLUGIN_RELEASE_NOT_INSTALLED")?).map_err(|_|invalid())?;validate_record(country,&v,true)?;if v["releaseId"]!=id{return Err(invalid());}Ok(v)
}
pub(crate) fn read(db:&Connection,country:&str)->Result<Option<Value>,String>{
 scope(country,None)?;let row:Option<(i64,String,String,String)>=db.query_row("SELECT revision,status,release_ids_json,snapshot_sha256 FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code=?2 AND project_type=?3",params![country,CATEGORY,"ALL"],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(|_|invalid())?;
 row.map(|(revision,status,raw,sha)|{let ids:Vec<String>=serde_json::from_str(&raw).map_err(|_|invalid())?;let items=ids.iter().map(|id|read_release(db,country,id)).collect::<Result<Vec<_>,_>>()?;let value=json!({"countryCode":country,"category":CATEGORY,"revision":revision,"status":status,"items":items});validate_current(country,&value)?;if digest(&value)?!=sha{return Err(invalid());}Ok(value)}).transpose()
}
pub(crate) fn install(db:&Connection,country:&str,previous:Option<&Value>,v:&Value)->Result<(),String>{
 let tx=db.unchecked_transaction().map_err(|_|invalid())?;install_in_transaction(&tx,country,previous,v)?;tx.commit().map_err(|_|invalid())
}
pub(crate) fn install_in_transaction(db:&Connection,country:&str,previous:Option<&Value>,v:&Value)->Result<(),String>{
 if db.is_autocommit(){return Err(invalid());}
 validate_current(country,v)?;let tx=db;let old=read(tx,country)?;
 if old.as_ref()!=previous||old.as_ref().is_some_and(|o|o["revision"].as_i64()>v["revision"].as_i64()||o["revision"]==v["revision"]&&o!=v){return Err("OPTIMIZATION_PLUGIN_SOURCE_CHANGED".into());}
 let mut ids=vec![];for r in v["items"].as_array().unwrap(){let id=r["releaseId"].as_str().unwrap();let existing:Option<String>=tx.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE release_id=?1",[id],|r|r.get(0)).optional().map_err(|_|invalid())?;
  if let Some(raw)=existing{let old:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;let mut a=old.clone();let mut b=r.clone();for v in [&mut a,&mut b]{v.as_object_mut().unwrap().remove("status");}if a!=b{return Err(invalid());}}
  else{tx.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![id,country,CATEGORY,KEY,r["objectId"].as_str(),r["version"].as_i64(),r["contentSha256"].as_str(),r.to_string()]).map_err(|_|invalid())?;}ids.push(id);}
 tx.execute("INSERT INTO platform_simulation_preset_head(country_code,category_code,project_type,revision,status,release_ids_json,snapshot_sha256) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,category_code,project_type) DO UPDATE SET revision=excluded.revision,status=excluded.status,release_ids_json=excluded.release_ids_json,snapshot_sha256=excluded.snapshot_sha256",params![country,CATEGORY,"ALL",v["revision"].as_i64(),v["status"].as_str(),serde_json::to_string(&ids).map_err(|_|invalid())?,digest(v)?]).map_err(|_|invalid())?;
 Ok(())
}

pub(crate) fn verify_active(db:&Connection,country:&str,release:&str,sha:&str,models:Option<&Value>)->Result<Value,String>{
 let current=read(db,country)?.ok_or("OPTIMIZATION_PLUGIN_NOT_INSTALLED")?;
 let record=&current["items"][0];if current["status"]!="PUBLISHED"||record["releaseId"]!=release||record["contentSha256"]!=sha{return Err("OPTIMIZATION_PLUGIN_SOURCE_CHANGED".into());}
 if let Some(models)=models{for m in models.as_array().ok_or_else(invalid)?{if !record["configuration"]["parameters"]["supportedModels"].as_array().ok_or_else(invalid)?.contains(&m["modelCode"]){return Err("OPTIMIZATION_PLUGIN_MODEL_UNSUPPORTED".into());}}}Ok(record.clone())
}
#[cfg(test)]mod tests{
 use super::*;
 fn current()->Value{let id="11111111-1111-4111-8111-111111111111";let c=json!({"category":CATEGORY,"countryCode":"CN","presetKey":KEY,"name":"寻优&敏感性分析","projectTypes":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"contractVersion":"1.0.0","methodVersion":"OPTIMIZATION_MEMORY_V1","sourceRefs":[{"sourceId":id,"sourceTypeCode":"USER_CONFIRMED","locator":"SYNTHETIC_TEST_ONLY","version":"1","sha256":null}],"parameters":{"pluginCode":KEY,"defaultStepPercent":"10","stepsEachSide":3,"defaultMetric":"IRR","supportedModels":["PV","WIND","STORAGE","CHARGING","DIESEL"],"notes":""}});json!({"countryCode":"CN","category":CATEGORY,"revision":2,"status":"PUBLISHED","items":[{"objectId":id,"releaseId":id,"version":1,"countryCode":"CN","category":CATEGORY,"presetKey":KEY,"status":"PUBLISHED","configuration":c,"contentSha256":digest(&c).unwrap(),"updatedBy":id,"publishedBy":id}]})}
 #[test]fn optimization_head_is_closed_and_preserves_scope(){let h=head(&current());validate_head("CN",&h).unwrap();assert!(validate_head("VN",&h).is_err());for(key,value)in [("extra",json!(true)),("revision",json!(-1)),("releaseId",json!("bad")),("contentSha256",json!("A".repeat(64))),("status",json!("DRAFT"))]{let mut wrong=h.clone();wrong[key]=value;assert!(validate_head("CN",&wrong).is_err());}let mut stopped=head(&json!({"countryCode":"CN","revision":3,"status":"STOPPED","items":[]}));validate_head("CN",&stopped).unwrap();stopped["releaseId"]=h["releaseId"].clone();assert!(validate_head("CN",&stopped).is_err());}
 #[test]fn optimization_installs_in_real_initialized_schema(){let dir=tempfile::tempdir().unwrap();let path=dir.path().join("replica.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let v=current();install(&db,"CN",None,&v).unwrap();assert_eq!(read(&db,"CN").unwrap(),Some(v.clone()));let r=&v["items"][0];verify_active(&db,"CN",r["releaseId"].as_str().unwrap(),r["contentSha256"].as_str().unwrap(),None).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM pragma_foreign_key_check",[],|r|r.get::<_,i64>(0)).unwrap(),0);}
 fn database()->Connection{let db=Connection::open_in_memory().unwrap();db.execute_batch("CREATE TABLE platform_simulation_preset_release(release_id TEXT PRIMARY KEY,country_code TEXT,category_code TEXT,preset_key TEXT,object_id TEXT,version INTEGER,content_sha256 TEXT,record_json TEXT);CREATE TABLE platform_simulation_preset_head(country_code TEXT,category_code TEXT,project_type TEXT,revision INTEGER,status TEXT,release_ids_json TEXT,snapshot_sha256 TEXT,PRIMARY KEY(country_code,category_code,project_type));").unwrap();db}
 #[test]fn closed_published_scope_and_hash(){let v=current();validate_current("CN",&v).unwrap();assert!(validate_current("VN",&v).is_err());let mut wrong=v.clone();wrong["items"][0]["configuration"]["parameters"]["defaultStepPercent"]=json!("20");assert!(validate_current("CN",&wrong).is_err());let mut executable=v.clone();executable["items"][0]["configuration"]["parameters"]["executable"]=json!("x");assert!(validate_current("CN",&executable).is_err());}
 #[test]fn rejects_duplicates_and_out_of_range(){for p in [json!({"defaultStepPercent":"34"}),json!({"supportedModels":["PV","PV"]})]{let mut c=current()["items"][0]["configuration"].clone();for(k,v)in p.as_object().unwrap(){c["parameters"][k]=v.clone();}assert!(validate_configuration(&c).is_err());}}
 #[test]fn replica_is_atomic_and_preserves_exact_history(){let db=database();let v=current();install(&db,"CN",None,&v).unwrap();assert_eq!(read(&db,"CN").unwrap(),Some(v.clone()));assert!(install(&db,"CN",None,&v).is_err());let mut changed=v.clone();changed["revision"]=json!(3);changed["items"][0]["configuration"]["name"]=json!("tampered");changed["items"][0]["contentSha256"]=json!(digest(&changed["items"][0]["configuration"]).unwrap());assert!(install(&db,"CN",Some(&v),&changed).is_err());assert_eq!(read(&db,"CN").unwrap(),Some(v.clone()));let stopped=json!({"countryCode":"CN","category":CATEGORY,"revision":3,"status":"STOPPED","items":[]});install(&db,"CN",Some(&v),&stopped).unwrap();assert!(verify_active(&db,"CN",v["items"][0]["releaseId"].as_str().unwrap(),v["items"][0]["contentSha256"].as_str().unwrap(),None).is_err());assert!(read_release(&db,"CN",v["items"][0]["releaseId"].as_str().unwrap()).is_ok());assert!(install(&db,"CN",Some(&stopped),&v).is_err());}
 #[test]fn active_identity_and_supported_models_are_exact(){let db=database();let mut v=current();v["items"][0]["configuration"]["parameters"]["supportedModels"]=json!(["PV"]);v["items"][0]["contentSha256"]=json!(digest(&v["items"][0]["configuration"]).unwrap());install(&db,"CN",None,&v).unwrap();let r=&v["items"][0];verify_active(&db,"CN",r["releaseId"].as_str().unwrap(),r["contentSha256"].as_str().unwrap(),Some(&json!([{"modelCode":"PV"}]))).unwrap();assert!(verify_active(&db,"CN",r["releaseId"].as_str().unwrap(),r["contentSha256"].as_str().unwrap(),Some(&json!([{"modelCode":"STORAGE"}]))).is_err());assert!(verify_active(&db,"CN",r["releaseId"].as_str().unwrap(),&"0".repeat(64),None).is_err());}
}
