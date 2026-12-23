//! Published WIND replica only. Workflow owns selection; platform owns publication.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
const SAFE:i64=9_007_199_254_740_991;
fn invalid()->String{"WIND_PARAMETERS_RESPONSE_INVALID".into()}
fn country_valid(country:&str)->Result<(),String>{if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase()){return Err("WIND_COUNTRY_REQUIRED".into());}Ok(())}
fn keys(value:&Value,names:&[&str])->bool{value.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|n|o.contains_key(*n)))}
fn text(value:&Value,max:usize)->bool{value.as_str().is_some_and(|v|!v.is_empty()&&v.chars().count()<=max&&v==v.trim()&&!v.chars().any(char::is_control))}
fn identity(value:&Value)->bool{value.as_str().is_some_and(|v|uuid::Uuid::parse_str(v).is_ok_and(|id|id.to_string()==v))}
fn hash(value:&Value)->bool{value.as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))}
fn parameter_valid(value:&str)->bool{!value.is_empty()&&value.len()<=120&&value.as_bytes()[0].is_ascii_alphanumeric()&&value.bytes().all(|b|b.is_ascii_alphanumeric()||b"_:.-".contains(&b))}
fn quantity(value:&Value)->bool{value.as_str().is_some_and(|s|{let p:Vec<_>=s.split('.').collect();p.len()<=2&&!p[0].is_empty()&&p[0].len()<=30&&(p[0].len()==1||!p[0].starts_with('0'))&&p[0].bytes().all(|b|b.is_ascii_digit())&&(p.len()==1||!p[1].is_empty()&&p[1].len()<=24&&p[1].bytes().all(|b|b.is_ascii_digit()))})}
fn positive(value:&Value)->bool{quantity(value)&&value.as_str().unwrap().bytes().any(|b|(b'1'..=b'9').contains(&b))}
fn compare(left:&Value,right:&Value)->std::cmp::Ordering{
 let split=|v:&Value|{let mut p=v.as_str().unwrap().split('.');(p.next().unwrap().to_string(),format!("{:0<24}",p.next().unwrap_or("")))};
 let(a,b)=(split(left),split(right));a.0.len().cmp(&b.0.len()).then(a.0.cmp(&b.0)).then(a.1.cmp(&b.1))
}
fn configuration(value:&Value)->Result<(),String>{
 if !text(&value["sourceRef"],1000)||!hash(&value["sourceSha256"]){return Err(invalid());}
 match value["kind"].as_str(){
  Some("REGIONAL")=>{
   let reference_keys=["referenceRegionName","referenceHours","referenceStatisticsYear","referencePrecision"];
   let has_reference=reference_keys.iter().any(|key|value.get(key).is_some());
   let mut allowed=vec!["kind","regionObjectId","regionCode","regionLevel","sourceCoefficient","calculationCoefficient","sourceRef","sourceSha256"];
   let range_keys=["referenceHoursRange","referenceRangeSource"];
   if range_keys.iter().any(|key|value.get(key).is_some()){
    if !has_reference||!text(&value["referenceHoursRange"],200)||!text(&value["referenceRangeSource"],1000){return Err(invalid());}
    allowed.extend(range_keys);
   }
   if has_reference{
    allowed.extend(reference_keys);
    if !text(&value["referenceRegionName"],100)||!positive(&value["referenceHours"])
     ||compare(&value["referenceHours"],&json!("8760")).is_gt()
     ||value["referenceStatisticsYear"].as_i64().is_none_or(|year|!(1..=9999).contains(&year))
     ||!text(&value["referencePrecision"],200){return Err(invalid());}
   }
   if !keys(value,&allowed)
    ||!identity(&value["regionObjectId"])||!text(&value["regionCode"],32)
    ||!matches!(value["regionLevel"].as_str(),Some("PROVINCE"|"CITY"|"COUNTY")){return Err(invalid());}
   let raw=value["sourceCoefficient"].as_str().filter(|_|quantity(&value["sourceCoefficient"])).ok_or_else(invalid)?;
   let(w,f)=raw.split_once('.').ok_or_else(invalid)?;
   if w.len()>2||f.len()!=6{return Err(invalid());}
   let rounded=w.parse::<u32>().map_err(|_|invalid())?*10000+f[..4].parse::<u32>().map_err(|_|invalid())?+u32::from(f[4..].parse::<u32>().map_err(|_|invalid())?>=50);
   if value["calculationCoefficient"]!=format!("{}.{:04}",rounded/10000,rounded%10000){return Err(invalid());}
  },
  Some("PROFILE")=>{
   if !keys(value,&["kind","productId","productConfigurationCode","productConfigurationVersion","profileVersion","hubHeightM","hubHeightStatus","terrainCode","influenceFactor","provincesPassed","provincesTotal","maxAbsRelativeError","sourceRef","sourceSha256"])
    ||!text(&value["productId"],160)||!text(&value["productConfigurationCode"],100)||!text(&value["productConfigurationVersion"],160)||!text(&value["profileVersion"],100)
    ||!positive(&value["hubHeightM"])||!positive(&value["influenceFactor"])||!quantity(&value["maxAbsRelativeError"])
    ||!matches!(value["hubHeightStatus"].as_str(),Some("EXACT"|"APPROXIMATE_SOURCE_HEIGHT"))
    ||!matches!(value["terrainCode"].as_str(),Some("DISTRIBUTED_COMPOSITE_TERRAIN"|"CENTRALIZED_COMPOSITE_TERRAIN")){return Err(invalid());}
   let factor=value["influenceFactor"].as_str().unwrap().split_once('.').ok_or_else(invalid)?;
   if factor.0.len()>2||factor.1.len()!=4{return Err(invalid());}
   let passed=value["provincesPassed"].as_i64().filter(|n|*n>=0).ok_or_else(invalid)?;
   if value["provincesTotal"].as_i64().is_none_or(|n|n<=0||passed>n){return Err(invalid());}
  },
  Some("CURVE")=>{
   if !keys(value,&["kind","productId","productConfigurationCode","productConfigurationVersion","curveVersion","ratedPowerKw","cutInMS","ratedMS","cutOutMS","evidenceGrade","generationMethod","points","sourceRef","sourceSha256"])
    ||!text(&value["productId"],160)||!text(&value["productConfigurationCode"],100)||!text(&value["productConfigurationVersion"],160)||!text(&value["curveVersion"],100)
    ||!positive(&value["ratedPowerKw"])||!quantity(&value["cutInMS"])||!positive(&value["ratedMS"])||!positive(&value["cutOutMS"])
    ||!compare(&value["cutInMS"],&value["ratedMS"]).is_lt()||!compare(&value["ratedMS"],&value["cutOutMS"]).is_lt()
    ||!matches!(value["evidenceGrade"].as_str(),Some("A"|"B"|"C"|"D"))||!text(&value["generationMethod"],200){return Err(invalid());}
   let points=value["points"].as_array().filter(|p|(2..=10000).contains(&p.len())).ok_or_else(invalid)?;
   let mut previous=None;let mut first=None;let mut last_power=None;let mut rated=false;
   for point in points{
    if !keys(point,&["windSpeedMS","powerKw"])||!quantity(&point["windSpeedMS"])||!quantity(&point["powerKw"]){return Err(invalid());}
    if previous.is_some_and(|p:&Value|!compare(p,&point["windSpeedMS"]).is_lt())||compare(&point["powerKw"],&value["ratedPowerKw"]).is_gt(){return Err(invalid());}
    previous=Some(&point["windSpeedMS"]);
    if compare(&point["windSpeedMS"],&value["cutOutMS"]).is_lt(){
     if first.is_none(){first=Some(&point["windSpeedMS"]);}last_power=Some(&point["powerKw"]);
     rated|=compare(&point["windSpeedMS"],&value["ratedMS"]).is_eq()&&compare(&point["powerKw"],&value["ratedPowerKw"]).is_eq();
    }else if positive(&point["powerKw"]){return Err(invalid());}
   }
   if !rated||first.is_none_or(|p|compare(p,&value["cutInMS"]).is_gt())||last_power.is_none_or(|p|!compare(p,&value["ratedPowerKw"]).is_eq()){return Err(invalid());}
  },
  _=>return Err(invalid())
 }Ok(())
}

pub(crate) fn validate_head(country:&str,value:&Value)->Result<(),String>{
 country_valid(country)?;if !keys(value,&["countryCode","windRevision"])||value["countryCode"]!=country||value["windRevision"].as_i64().is_none_or(|n|!(0..=SAFE).contains(&n)){return Err(invalid());}Ok(())
}
pub(crate) fn validate_record(country:&str,value:&Value)->Result<(),String>{
 country_valid(country)?;
 if !keys(value,&["countryCode","parameterId","revision","status","configurationVersion","contentSha256","configuration"])
  ||value["countryCode"]!=country||value["status"]!="PUBLISHED"||value["parameterId"].as_str().is_none_or(|s|!parameter_valid(s))
  ||value["revision"].as_i64().is_none_or(|n|!(1..=SAFE).contains(&n))||!identity(&value["configurationVersion"])||!hash(&value["contentSha256"])
  ||value.to_string().len()>2_000_000{return Err(invalid());}
 configuration(&value["configuration"])?;
 let digest=format!("{:x}",Sha256::digest(serde_json::to_vec(&value["configuration"]).map_err(|_|invalid())?));
 if value["contentSha256"]!=digest{return Err(invalid());}Ok(())
}

pub(crate) struct StagedUpdate {pub country:String,pub previous:Option<Value>,pub head:Value,pub rows:Vec<Value>}
pub(crate) fn validate_query(country:&str,product:&str,regions:&[String])->Result<(),String>{
 country_valid(country)?;
 let unique:std::collections::BTreeSet<_>=regions.iter().collect();
 if !text(&json!(product),160)||regions.len()>3||unique.len()!=regions.len()||regions.iter().any(|r|!identity(&json!(r))){return Err("WIND_PARAMETER_INPUT_INVALID".into());}Ok(())
}
pub(crate) fn query(db:&Connection,country:&str,product:&str,regions:&[String])->Result<Value,String>{
 validate_query(country,product,regions)?;
 let tx=db.unchecked_transaction().map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;
 let installed=head(&tx,country)?.ok_or("WIND_PARAMETERS_NOT_INSTALLED")?;
 let region_ids=serde_json::to_string(regions).map_err(|_|invalid())?;
 let mut statement=tx.prepare("SELECT parameter_id,record_json FROM platform_wind_parameter WHERE country_code=?1 AND ((kind='REGIONAL' AND region_object_id IN (SELECT value FROM json_each(?3))) OR (kind IN ('PROFILE','CURVE') AND product_id=?2)) ORDER BY parameter_id").map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;
 let rows=statement.query_map(params![country,product,region_ids],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;
 let mut items=vec![];
 for row in rows{let(id,raw)=row.map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;let record:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;validate_record(country,&record)?;if record["parameterId"]!=id{return Err(invalid());}items.push(record);}
 drop(statement);tx.commit().map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;
 Ok(json!({"countryCode":country,"windRevision":installed["windRevision"],"items":items}))
}
pub(crate) fn head(db:&Connection,country:&str)->Result<Option<Value>,String>{
 country_valid(country)?;
 db.query_row("SELECT wind_revision FROM platform_wind_parameter_head WHERE country_code=?1",[country],|r|Ok(json!({"countryCode":country,"windRevision":r.get::<_,i64>(0)?}))).optional().map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED".into())
}
pub(crate) fn read(db:&Connection,country:&str,parameter:&str)->Result<Value,String>{
 if !parameter_valid(parameter){return Err("WIND_PARAMETER_INPUT_INVALID".into());}
 if head(db,country)?.is_none(){return Err("WIND_PARAMETERS_NOT_INSTALLED".into());}
 let raw:Option<String>=db.query_row("SELECT record_json FROM platform_wind_parameter WHERE country_code=?1 AND parameter_id=?2",params![country,parameter],|r|r.get(0)).optional().map_err(|_|"WIND_PARAMETERS_LOCAL_READ_FAILED")?;
 match raw{None=>Ok(Value::Null),Some(raw)=>{let record:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;validate_record(country,&record)?;if record["parameterId"]!=parameter{return Err(invalid());}Ok(record)}}
}
pub(crate) fn apply(db:&Connection,update:&StagedUpdate)->Result<(),String>{
 if db.is_autocommit(){return Err("WIND_PARAMETERS_TRANSACTION_REQUIRED".into());}
 validate_head(&update.country,&update.head)?;
 if head(db,&update.country)?!=update.previous{return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}
 let previous=update.previous.as_ref().and_then(|v|v["windRevision"].as_i64()).unwrap_or(0);
 let end=update.head["windRevision"].as_i64().unwrap();
 if end<previous||update.rows.len()>10000{return Err(invalid());}
 let mut seen=std::collections::BTreeSet::new();let mut last=previous;
 for row in &update.rows{
  if !keys(row,&["revision","parameterId","record"]){return Err(invalid());}
  let id=row["parameterId"].as_str().filter(|s|parameter_valid(s)).ok_or_else(invalid)?;
  let revision=row["revision"].as_i64().filter(|n|*n>last&&*n<=end).ok_or_else(invalid)?;
  if !seen.insert(id){return Err(invalid());}last=revision;
  if !row["record"].is_null(){validate_record(&update.country,&row["record"])?;if row["record"]["parameterId"]!=id{return Err(invalid());}}
 }
 if last!=end{return Err(invalid());}
 for row in &update.rows{
  let id=row["parameterId"].as_str().unwrap();let record=&row["record"];
  if record.is_null(){db.execute("DELETE FROM platform_wind_parameter WHERE country_code=?1 AND parameter_id=?2",params![update.country,id]).map_err(|_|"WIND_PARAMETERS_LOCAL_SAVE_FAILED")?;continue;}
  let config=&record["configuration"];
  db.execute("INSERT INTO platform_wind_parameter(country_code,parameter_id,kind,region_object_id,product_id,record_revision,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,parameter_id) DO UPDATE SET kind=excluded.kind,region_object_id=excluded.region_object_id,product_id=excluded.product_id,record_revision=excluded.record_revision,record_json=excluded.record_json",
   params![update.country,id,config["kind"].as_str().unwrap(),config["regionObjectId"].as_str(),config["productId"].as_str(),record["revision"].as_i64().unwrap(),record.to_string()]).map_err(|_|"WIND_PARAMETERS_LOCAL_SAVE_FAILED")?;
 }
 db.execute("INSERT INTO platform_wind_parameter_head(country_code,wind_revision) VALUES(?1,?2) ON CONFLICT(country_code) DO UPDATE SET wind_revision=excluded.wind_revision",params![update.country,end]).map_err(|_|"WIND_PARAMETERS_LOCAL_SAVE_FAILED")?;
 Ok(())
}

use tauri::Manager;
#[tauri::command]
pub async fn read_wind_parameters(window:tauri::Window,app:tauri::AppHandle,account_epoch:u64,country_code:String,product_id:String,region_object_ids:Vec<String>,refresh:Option<bool>,sample_project_id:Option<String>)->Result<Value,String>{
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 tauri::async_runtime::spawn_blocking(move||{
  let check=crate::working_draft::open_initialized_database(&path)?;
  if sample{validate_query(&country_code,&product_id,&region_object_ids)?;return query(&check,&country_code,&product_id,&region_object_ids);}
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().with_owner(&check,account_epoch,|_|{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.wind_parameters_read(&path,&country_code,&product_id,&region_object_ids,refresh.unwrap_or(false))
  })
 }).await.map_err(|_|"WIND_PARAMETERS_TASK_FAILED")?
}

#[cfg(test)]mod tests{
 use super::*;
 fn record(id:&str)->Value{
  use sha2::{Digest,Sha256};
  let configuration=json!({"kind":"REGIONAL","regionObjectId":"00000000-0000-4000-8000-000000000001","regionCode":"CN_P_11","regionLevel":"PROVINCE","sourceCoefficient":"0.243754","calculationCoefficient":"0.2438","sourceRef":"合成来源，不是产品事实","sourceSha256":"a".repeat(64)});
  json!({"countryCode":"CN","parameterId":id,"revision":2,"status":"PUBLISHED","configurationVersion":"00000000-0000-4000-8000-000000000002","contentSha256":format!("{:x}",Sha256::digest(serde_json::to_vec(&configuration).unwrap())),"configuration":configuration})
 }
 fn update(previous:Option<Value>,revision:i64,rows:Vec<Value>)->StagedUpdate{StagedUpdate{country:"CN".into(),previous,head:json!({"countryCode":"CN","windRevision":revision}),rows}}
 fn initial(db:&mut Connection){let tx=db.transaction().unwrap();apply(&tx,&update(None,1,vec![json!({"revision":1,"parameterId":"ORIGINAL","record":record("ORIGINAL")})])).unwrap();tx.commit().unwrap();}
 #[test]fn wind_reference_hours_preserve_precision_hash_and_reopen_without_changing_coefficients(){
  let original=record("REFERENCE");validate_record("CN",&original).unwrap();
  let mut row=original.clone();let c=row["configuration"].as_object_mut().unwrap();
  c.insert("referenceRegionName".into(),json!("示例省"));c.insert("referenceHours".into(),json!("1000"));
  c.insert("referenceStatisticsYear".into(),json!(2023));c.insert("referencePrecision".into(),json!("图表数字化约值（约±10 h）"));
  assert!(validate_record("CN",&row).is_err());
  row["contentSha256"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&row["configuration"]).unwrap())));
  validate_record("CN",&row).unwrap();
  for (key,value) in [("referenceHours",json!("0")),("referenceHours",json!("8760.000000000000000001")),("referenceStatisticsYear",json!("2023")),("referenceRegionName",json!(""))]{
   let mut bad=row["configuration"].clone();bad[key]=value;assert!(configuration(&bad).is_err());
  }
  let mut partial=row["configuration"].clone();partial.as_object_mut().unwrap().remove("referencePrecision");assert!(configuration(&partial).is_err());
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("reference.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();let tx=db.transaction().unwrap();apply(&tx,&update(None,1,vec![json!({"revision":1,"parameterId":"REFERENCE","record":row})])).unwrap();tx.commit().unwrap();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"CN","REFERENCE").unwrap(),row);
  assert_eq!(row["configuration"]["sourceCoefficient"],original["configuration"]["sourceCoefficient"]);
  assert_eq!(row["configuration"]["calculationCoefficient"],original["configuration"]["calculationCoefficient"]);
 }
 #[test]fn wind_cache_reopens_exact_data_and_keeps_empty_uninstalled_and_country_distinct(){
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();assert!(head(&db,"CN").unwrap().is_none());assert_eq!(read(&db,"CN","ORIGINAL").unwrap_err(),"WIND_PARAMETERS_NOT_INSTALLED");initial(&mut db);assert_eq!(read(&db,"CN","ORIGINAL").unwrap(),record("ORIGINAL"));}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(head(&db,"CN").unwrap(),Some(json!({"countryCode":"CN","windRevision":1})));assert_eq!(read(&db,"CN","ORIGINAL").unwrap(),record("ORIGINAL"));assert!(read(&db,"CN","UNKNOWN").unwrap().is_null());assert_eq!(read(&db,"VN","ORIGINAL").unwrap_err(),"WIND_PARAMETERS_NOT_INSTALLED");
  assert!(query(&db,"CN","WT-M-100",&[]).unwrap()["items"].as_array().unwrap().is_empty());
  assert_eq!(query(&db,"CN","WT-M-100",&["00000000-0000-4000-8000-000000000001".into()]).unwrap()["items"][0],record("ORIGINAL"));
  assert!(query(&db,"CN","WT-M-100",&["00000000-0000-4000-8000-000000000099".into()]).unwrap()["items"].as_array().unwrap().is_empty());
  assert!(query(&db,"CN","WT-M-100",&["invalid".into()]).is_err());
 }
 #[test]fn wind_reference_range_requires_source_and_keeps_original_reference_and_hash(){
  let mut row=record("RANGE");let c=&mut row["configuration"];
  c["referenceRegionName"]=json!("示例省");c["referenceHours"]=json!("1000");c["referenceStatisticsYear"]=json!(2023);c["referencePrecision"]=json!("原资料约值");
  c["referenceHoursRange"]=json!("陆上900–1100；海上1200–1400");c["referenceRangeSource"]=json!("用户提供参考资料，2026-10-18");
  row["contentSha256"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&row["configuration"]).unwrap())));
  validate_record("CN",&row).unwrap();
  let mut partial=row["configuration"].clone();partial.as_object_mut().unwrap().remove("referenceRangeSource");assert!(configuration(&partial).is_err());
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let tx=db.transaction().unwrap();
  apply(&tx,&update(None,1,vec![json!({"revision":1,"parameterId":"RANGE","record":row})])).unwrap();tx.commit().unwrap();
  assert_eq!(read(&db,"CN","RANGE").unwrap(),row);
 }
 #[test]fn wind_source_payloads_match_independent_python_canonical_hash_and_reopen_all_52(){
  let rows:Vec<Value>=serde_json::from_slice(&std::fs::read(std::env::var("YHC_WIND_TEST_PARAMETERS").expect("explicit owned source transport fixture required")).unwrap()).unwrap();assert_eq!(rows.len(),52);
  for record in &rows{validate_record("CN",record).unwrap_or_else(|error|panic!("{}: {error}",record["parameterId"]));}
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("source.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();let changes=rows.iter().enumerate().map(|(i,r)|json!({"revision":i+1,"parameterId":r["parameterId"],"record":r})).collect();let tx=db.transaction().unwrap();apply(&tx,&update(None,52,changes)).unwrap();tx.commit().unwrap();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();for r in rows{assert_eq!(read(&db,"CN",r["parameterId"].as_str().unwrap()).unwrap(),r);}
 }
 #[test]fn wind_cache_mid_sql_failure_and_ack_failure_rollback_records_and_head_together(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();initial(&mut db);let before=head(&db,"CN").unwrap();
  db.execute_batch("CREATE TRIGGER test_wind_fail BEFORE INSERT ON platform_wind_parameter WHEN NEW.parameter_id='FAIL' BEGIN SELECT RAISE(ABORT,'TEST_SECOND_WIND_ROW'); END;").unwrap();
  {let tx=db.transaction().unwrap();assert!(apply(&tx,&update(before.clone(),3,vec![json!({"revision":2,"parameterId":"NEW","record":record("NEW")}),json!({"revision":3,"parameterId":"FAIL","record":record("FAIL")})])).is_err());}
  assert_eq!(head(&db,"CN").unwrap(),before);assert!(read(&db,"CN","NEW").unwrap().is_null());assert_eq!(read(&db,"CN","ORIGINAL").unwrap(),record("ORIGINAL"));
  // The caller owns the common catalog/ack transaction. A later failure drops it.
  {let tx=db.transaction().unwrap();apply(&tx,&update(before.clone(),2,vec![json!({"revision":2,"parameterId":"NEW","record":record("NEW")})])).unwrap();assert!(tx.execute("INSERT INTO deliberately_missing_ack_table VALUES(1)",[]).is_err());}
  assert_eq!(head(&db,"CN").unwrap(),before);assert!(read(&db,"CN","NEW").unwrap().is_null());
 }
 #[test]fn wind_cache_rejects_hash_country_and_stale_target_without_half_install(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();initial(&mut db);let before=head(&db,"CN").unwrap();
  let mut hash=record("BAD");hash["contentSha256"]=json!("0".repeat(64));let mut country=record("BAD");country["countryCode"]=json!("VN");
  for invalid in [hash,country]{let tx=db.transaction().unwrap();assert!(apply(&tx,&update(before.clone(),2,vec![json!({"revision":2,"parameterId":"BAD","record":invalid})])).is_err());}
  {let tx=db.transaction().unwrap();assert!(apply(&tx,&update(None,2,vec![json!({"revision":2,"parameterId":"BAD","record":record("BAD")})])).is_err());}
  assert_eq!(head(&db,"CN").unwrap(),before);assert!(read(&db,"CN","BAD").unwrap().is_null());
 }
 #[test]fn wind_cache_stop_removes_only_current_replica_and_zero_head_is_installed(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  {let tx=db.transaction().unwrap();apply(&tx,&update(None,0,vec![])).unwrap();tx.commit().unwrap();}
  assert!(head(&db,"CN").unwrap().is_some());assert!(read(&db,"CN","MISSING").unwrap().is_null());
  {let previous=head(&db,"CN").unwrap();let tx=db.transaction().unwrap();apply(&tx,&update(previous,1,vec![json!({"revision":1,"parameterId":"ORIGINAL","record":record("ORIGINAL")})])).unwrap();tx.commit().unwrap();}
  {let previous=head(&db,"CN").unwrap();let tx=db.transaction().unwrap();apply(&tx,&update(previous,2,vec![json!({"revision":2,"parameterId":"ORIGINAL","record":null})])).unwrap();tx.commit().unwrap();}
  assert!(read(&db,"CN","ORIGINAL").unwrap().is_null());assert_eq!(head(&db,"CN").unwrap().unwrap()["windRevision"],2);
  assert!(apply(&db,&update(head(&db,"CN").unwrap(),2,vec![])).is_err());
 }
}
