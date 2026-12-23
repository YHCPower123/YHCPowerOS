//! Internal read-only method replica. Publication stays in the platform owner.
use rusqlite::{Connection,OptionalExtension};
use serde_json::{json,Value};
const SAFE:i64=9_007_199_254_740_991;
fn invalid()->String{"SCENE_METHODS_RESPONSE_INVALID".into()}
fn country_valid(country:&str)->Result<(),String>{if !matches!(country,"CN"|"VN"){return Err("PRODUCT_COUNTRY_REQUIRED".into());}Ok(())}
fn keys(value:&Value,expected:&[&str])->bool{value.as_object().is_some_and(|o|o.len()==expected.len()&&expected.iter().all(|k|o.contains_key(*k)))}
fn decimal_shape(value:&Value)->bool{
 let Some(raw)=value.as_str() else{return false};let parts:Vec<_>=raw.split('.').collect();
 parts.len()<=2&&!parts[0].is_empty()&&parts[0].len()<=30&&parts[0].bytes().all(|b|b.is_ascii_digit())
 &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=12&&parts[1].bytes().all(|b|b.is_ascii_digit()))
}
fn decimal(value:&Value)->bool{decimal_shape(value)&&value.as_str().unwrap().bytes().any(|b|matches!(b,b'1'..=b'9'))}
fn bounded_decimal(value:&Value,maximum:u16,allow_zero:bool)->bool{
 if !(if allow_zero{decimal_shape(value)}else{decimal(value)}){return false;}
 let mut parts=value.as_str().unwrap().split('.');let whole=parts.next().unwrap().trim_start_matches('0');
 let fraction=parts.next().unwrap_or("");
 // Compare exact decimal boundaries without f64 rounding (e.g. 1.000000000001).
 let parsed=if whole.is_empty(){Some(0)}else{whole.parse::<u16>().ok()};
 parsed.is_some_and(|n|n<maximum||n==maximum&&fraction.bytes().all(|b|b==b'0'))
}
fn configuration_keys(value:&Value)->bool{
 value.as_object().is_some_and(|o|o.contains_key("methods")&&o.keys().all(|key|matches!(key.as_str(),"methods"|"pvGeneration"|"pvTier")))
}
pub(crate) fn validate_record(country:&str,record:&Value)->Result<(),String>{
 country_valid(country)?;
 if !keys(record,&["countryCode","sceneId","revision","configurationVersion","configuration"])
  ||record["countryCode"]!=country||record["sceneId"].as_str().is_none_or(|s|s.trim().is_empty()||s.len()>160)
  ||record["revision"].as_i64().is_none_or(|r|!(1..=SAFE).contains(&r))
  ||record["configurationVersion"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())
  ||!configuration_keys(&record["configuration"]){return Err(invalid());}
 if let Some(p)=record["configuration"].get("pvTier"){
  if !keys(p,&["totalEfficiencyRatio"])||!bounded_decimal(&p["totalEfficiencyRatio"],1,false){return Err(invalid());}
 }
 if let Some(p)=record["configuration"].get("pvGeneration"){
  if !keys(p,&["systemEfficiencyRatio","firstYearLidRatio","dcAcRatio","balancedTiltDeg","roofTiltDeg"])
   ||!bounded_decimal(&p["systemEfficiencyRatio"],1,false)||!bounded_decimal(&p["firstYearLidRatio"],1,true)
   ||!decimal(&p["dcAcRatio"])||!bounded_decimal(&p["balancedTiltDeg"],180,true)||!bounded_decimal(&p["roofTiltDeg"],180,true){return Err(invalid());}
 }
 let methods=record["configuration"]["methods"].as_array().filter(|a|a.len()<=1).ok_or_else(invalid)?;
 for method in methods{
  let p=&method["parameters"];
  if !keys(method,&["methodId","parameters"])||method["methodId"]!="PV_AREA"
   ||!keys(p,&["areaUtilizationRatio","projectionFactor"])||!decimal(&p["areaUtilizationRatio"])||!decimal(&p["projectionFactor"]){return Err(invalid());}
  let raw=p["areaUtilizationRatio"].as_str().unwrap();let mut parts=raw.split('.');
  let whole=parts.next().unwrap().trim_start_matches('0');let fraction=parts.next().unwrap_or("");
  if !(whole.is_empty()||whole=="1"&&fraction.bytes().all(|b|b==b'0')){return Err(invalid());}
 }
 Ok(())
}
pub(crate) fn validate_head(country:&str,head:&Value)->Result<(),String>{
 country_valid(country)?;
 if !keys(head,&["countryCode","methodRevision"])||head["countryCode"]!=country
  ||head["methodRevision"].as_i64().is_none_or(|n|!(0..=SAFE).contains(&n)){return Err(invalid());}Ok(())
}
pub(crate) fn validate_observation(country:&str,head:&Value)->Result<(),String>{
 if head["support"]=="UNSUPPORTED"&&keys(head,&["countryCode","support"])&&head["countryCode"]==country{return country_valid(country);}
 if head["support"]!="SUPPORTED"||!keys(head,&["countryCode","support","methodRevision"]){return Err(invalid());}
 validate_head(country,&json!({"countryCode":head["countryCode"],"methodRevision":head["methodRevision"]}))
}
pub(crate) fn state(db:&Connection,country:&str)->Result<Option<Value>,String>{
 country_valid(country)?;
 db.query_row("SELECT revision,installed,support FROM platform_scene_method_state WHERE country_code=?1",[country],|r|
  Ok(json!({"countryCode":country,"methodRevision":r.get::<_,i64>(0)?,"installed":r.get::<_,bool>(1)?,"support":r.get::<_,String>(2)?})))
  .optional().map_err(|e|e.to_string())
}
pub(crate) fn observation(db:&Connection,country:&str)->Result<Option<Value>,String>{
 Ok(state(db,country)?.map(|s|if s["support"]=="UNSUPPORTED"{json!({"countryCode":country,"support":"UNSUPPORTED"})}
  else{json!({"countryCode":country,"support":"SUPPORTED","methodRevision":s["methodRevision"]})}))
}
pub(crate) fn read(db:&Connection,country:&str,scene:&str)->Result<Value,String>{
 if scene.trim().is_empty()||scene.len()>160{return Err("SCENE_METHODS_INPUT_INVALID".into());}
 let s=state(db,country)?.ok_or("SCENE_METHODS_NOT_INSTALLED")?;
 if s["installed"]!=true{return Err(if s["support"]=="UNSUPPORTED"{"SCENE_METHODS_UNSUPPORTED"}else{"SCENE_METHODS_NOT_INSTALLED"}.into());}
 let raw:Option<String>=db.query_row("SELECT record_json FROM platform_scene_method WHERE country_code=?1 AND scene_id=?2",rusqlite::params![country,scene],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
 match raw{None=>Ok(Value::Null),Some(raw)=>{let record:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;validate_record(country,&record)?;if record["sceneId"]!=scene{return Err(invalid());}Ok(record)}}
}
pub(crate) struct StagedUpdate{pub country:String,pub previous:Option<Value>,pub head:Value,pub rows:Vec<Value>}
pub(crate) fn apply(db:&Connection,update:&StagedUpdate)->Result<(),String>{
 if db.is_autocommit(){return Err("SCENE_METHODS_TRANSACTION_REQUIRED".into());}
 validate_observation(&update.country,&update.head)?;
 if state(db,&update.country)?!=update.previous{return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}
 let previous_revision=update.previous.as_ref().and_then(|s|s["methodRevision"].as_i64()).unwrap_or(0);
 let supported=update.head["support"]=="SUPPORTED";
 let revision=if supported{update.head["methodRevision"].as_i64().unwrap()}else{previous_revision};
 if revision<previous_revision||!supported&&!update.rows.is_empty(){return Err(invalid());}
 let mut seen=std::collections::BTreeSet::new();let mut last=previous_revision;
 for row in &update.rows{
  let at=row["revision"].as_i64().ok_or_else(invalid)?;
  if !keys(row,&["revision","record"])||at<=last||at>revision{return Err(invalid());}
  validate_record(&update.country,&row["record"])?;
  if !seen.insert(row["record"]["sceneId"].as_str().unwrap()){return Err(invalid());}last=at;
 }
 let installed=supported||update.previous.as_ref().is_some_and(|s|s["installed"]==true);
 db.execute("INSERT INTO platform_scene_method_state(country_code,revision,installed,support) VALUES(?1,?2,?3,?4) ON CONFLICT(country_code) DO UPDATE SET revision=excluded.revision,installed=excluded.installed,support=excluded.support",
  rusqlite::params![update.country,revision,installed,if supported{"SUPPORTED"}else{"UNSUPPORTED"}]).map_err(|e|e.to_string())?;
 for row in &update.rows{
  db.execute("INSERT INTO platform_scene_method(country_code,scene_id,distribution_revision,record_json) VALUES(?1,?2,?3,?4) ON CONFLICT(country_code,scene_id) DO UPDATE SET distribution_revision=excluded.distribution_revision,record_json=excluded.record_json",
   rusqlite::params![update.country,row["record"]["sceneId"].as_str().unwrap(),row["revision"].as_i64().unwrap(),row["record"].to_string()]).map_err(|e|e.to_string())?;
 }Ok(())
}

#[cfg(test)]mod tests{
 use super::*;
 fn record(scene:&str)->Value{json!({"countryCode":"CN","sceneId":scene,"revision":1,"configurationVersion":"00000000-0000-4000-8000-000000000001","configuration":{"methods":[]}})}
 fn supported(revision:i64)->Value{json!({"countryCode":"CN","support":"SUPPORTED","methodRevision":revision})}
 #[test]fn methods_cache_preserves_uninstalled_empty_unpublished_and_country_reopen(){
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("test.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();assert_eq!(read(&db,"CN","TEST").unwrap_err(),"SCENE_METHODS_NOT_INSTALLED");
   let tx=db.transaction().unwrap();apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:supported(1),rows:vec![json!({"revision":1,"record":record("TEST")})]}).unwrap();tx.commit().unwrap();
   assert_eq!(read(&db,"CN","TEST").unwrap()["configuration"],json!({"methods":[]}));assert!(read(&db,"CN","UNKNOWN").unwrap().is_null());assert_eq!(read(&db,"VN","TEST").unwrap_err(),"SCENE_METHODS_NOT_INSTALLED");}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"CN","TEST").unwrap(),record("TEST"));
 }
 #[test]fn methods_cache_failed_update_and_support_loss_do_not_clear_old_values(){
  let directory=tempfile::tempdir().unwrap();let mut db=crate::working_draft::open_database(&directory.path().join("test.sqlite3")).unwrap();
  let tx=db.transaction().unwrap();apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:supported(1),rows:vec![json!({"revision":1,"record":record("TEST")})]}).unwrap();tx.commit().unwrap();
  let prior=state(&db,"CN").unwrap();
  {let tx=db.transaction().unwrap();let mut bad=record("BAD");bad["configuration"]["methods"]=json!([{"methodId":"GUESS"}]);
   assert!(apply(&tx,&StagedUpdate{country:"CN".into(),previous:prior.clone(),head:supported(2),rows:vec![json!({"revision":2,"record":bad})]}).is_err());}
  assert_eq!(state(&db,"CN").unwrap(),prior);assert_eq!(read(&db,"CN","TEST").unwrap(),record("TEST"));
  {let tx=db.transaction().unwrap();apply(&tx,&StagedUpdate{country:"CN".into(),previous:prior,head:json!({"countryCode":"CN","support":"UNSUPPORTED"}),rows:vec![]}).unwrap();tx.commit().unwrap();}
  assert_eq!(read(&db,"CN","TEST").unwrap(),record("TEST"));assert_eq!(observation(&db,"CN").unwrap().unwrap()["support"],"UNSUPPORTED");
 }
 #[test]fn methods_cache_first_unsupported_is_not_an_empty_publication(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  {let tx=db.transaction().unwrap();apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:json!({"countryCode":"CN","support":"UNSUPPORTED"}),rows:vec![]}).unwrap();tx.commit().unwrap();}
  assert_eq!(read(&db,"CN","TEST").unwrap_err(),"SCENE_METHODS_UNSUPPORTED");
  assert!(apply(&db,&StagedUpdate{country:"CN".into(),previous:None,head:supported(0),rows:vec![]}).is_err());
 }
 fn generation()->Value{json!({"systemEfficiencyRatio":"0.82","firstYearLidRatio":"0","dcAcRatio":"1.3","balancedTiltDeg":"0","roofTiltDeg":"180.000000000000"})}
 #[test]fn generation_parameters_keep_exact_zero_and_old_records_and_reopen(){
  let mut current=record("PV");current["configuration"]["pvGeneration"]=generation();
  validate_record("CN",&current).unwrap();validate_record("CN",&record("OLD")).unwrap();
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("test.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();let tx=db.transaction().unwrap();
   apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:supported(2),rows:vec![json!({"revision":1,"record":record("OLD")}),json!({"revision":2,"record":current})]}).unwrap();tx.commit().unwrap();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(read(&db,"CN","PV").unwrap(),current);assert_eq!(read(&db,"CN","OLD").unwrap(),record("OLD"));
 }
 #[test]fn generation_parameter_validation_is_exact_and_bad_update_is_atomic(){
  let mut current=record("PV");current["configuration"]["pvGeneration"]=generation();
  validate_record("CN",&current).unwrap();
  for (field,value) in [("systemEfficiencyRatio",json!("0")),("systemEfficiencyRatio",json!("1.000000000001")),
   ("firstYearLidRatio",json!("1.000000000001")),("dcAcRatio",json!("0")),("dcAcRatio",json!(1.2)),
   ("balancedTiltDeg",json!("-1")),("roofTiltDeg",json!("180.000000000001")),("roofTiltDeg",json!("1e1")),
   ("firstYearLidRatio",json!("0.0000000000001")),("roofTiltDeg",json!(""))]{
    let mut bad=current.clone();bad["configuration"]["pvGeneration"][field]=value;assert_eq!(validate_record("CN",&bad).unwrap_err(),invalid());
  }
  let mut bad=current.clone();bad["configuration"]["pvGeneration"]["source"]=json!("GUESS");assert!(validate_record("CN",&bad).is_err());
  bad=current.clone();bad["configuration"]["pvGeneration"]=Value::Null;assert!(validate_record("CN",&bad).is_err());
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  {let tx=db.transaction().unwrap();apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:supported(1),rows:vec![json!({"revision":1,"record":current})]}).unwrap();tx.commit().unwrap();}
  let prior=state(&db,"CN").unwrap();
  {let tx=db.transaction().unwrap();assert!(apply(&tx,&StagedUpdate{country:"CN".into(),previous:prior.clone(),head:supported(2),rows:vec![json!({"revision":2,"record":bad})]}).is_err());}
  assert_eq!(state(&db,"CN").unwrap(),prior);assert_eq!(read(&db,"CN","PV").unwrap(),current);
 }

 #[test]fn tier_publication_reopens_with_independent_efficiency_and_failed_update_does_not_half_install(){
  let mut current=record("PV");current["configuration"]["pvGeneration"]=generation();
  current["configuration"]["pvTier"]=json!({"totalEfficiencyRatio":"0.7"});
  validate_record("CN",&current).unwrap();
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("TEST-tier.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();let tx=db.transaction().unwrap();
   apply(&tx,&StagedUpdate{country:"CN".into(),previous:None,head:supported(2),rows:vec![json!({"revision":1,"record":record("OLD")}),json!({"revision":2,"record":current})]}).unwrap();tx.commit().unwrap();}
  let mut db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(read(&db,"CN","PV").unwrap(),current);assert!(read(&db,"CN","OLD").unwrap()["configuration"].get("pvTier").is_none());
  let prior=state(&db,"CN").unwrap();
  for eta in [json!("0"),json!("1.000000000001"),json!(0.82),Value::Null]{
   let mut bad=current.clone();bad["configuration"]["pvTier"]["totalEfficiencyRatio"]=eta;
   {let tx=db.transaction().unwrap();assert!(apply(&tx,&StagedUpdate{country:"CN".into(),previous:prior.clone(),head:supported(3),rows:vec![json!({"revision":3,"record":bad})]}).is_err());}
   assert_eq!(state(&db,"CN").unwrap(),prior);assert_eq!(read(&db,"CN","PV").unwrap(),current);
  }
 }
}
