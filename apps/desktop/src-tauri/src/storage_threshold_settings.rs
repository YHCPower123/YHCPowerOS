//! Storage-owned personal Working Data and a replica of the one platform default.
//! No business-price selection or account identity is decided by this adapter.
use rusqlite::{Connection,OptionalExtension,TransactionBehavior,params};
use serde_json::{json,Value};
const SAFE:i64=9_007_199_254_740_991;
fn invalid()->String{"STORAGE_THRESHOLD_INPUT_INVALID".into()}
fn keys(v:&Value,names:&[&str])->bool{v.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|n|o.contains_key(*n)))}
fn text(v:&Value)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&s.len()<=160)}
fn decimal(v:&Value,places:usize)->bool{
 let Some(s)=v.as_str().filter(|s|s.len()<=160)else{return false};let s=s.strip_prefix('-').unwrap_or(s);
 let parts:Vec<_>=s.split('.').collect();parts.len()<=2&&!parts[0].is_empty()&&parts[0].bytes().all(|b|b.is_ascii_digit())
  &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=places&&parts[1].bytes().all(|b|b.is_ascii_digit()))
}
fn positive_revision(v:&Value)->bool{v.as_i64().is_some_and(|n|(1..=SAFE).contains(&n))}
fn hash(v:&Value)->bool{v.as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))}
fn month(v:&Value)->bool{v.as_str().is_some_and(|s|s.is_ascii()&&s.len()==7&&s.as_bytes()[4]==b'-'&&s[..4].bytes().all(|b|b.is_ascii_digit())&&&s[..4]!="0000"&&s[5..].parse::<u8>().is_ok_and(|m|(1..=12).contains(&m)))}
fn context_key(context:&Value)->Result<String,String>{
 let d=&context["dimensions"];
 if !keys(context,&["countryCode","provinceObjectId","priceAreaObjectId","scopeType","ownerOemId","dimensions"])
  ||!matches!(context["countryCode"].as_str(),Some("CN"|"VN"))||!text(&context["provinceObjectId"])||!text(&context["priceAreaObjectId"])
  ||!keys(d,&["userCategory","userType","billingMode","voltageLevel","priceComponent","taxIncluded"])
  ||["userCategory","userType","billingMode","voltageLevel","priceComponent"].iter().any(|n|!text(&d[*n]))||!d["taxIncluded"].is_boolean()
  ||match context["scopeType"].as_str(){Some("GLOBAL")=>!context["ownerOemId"].is_null(),Some("OEM")=>!text(&context["ownerOemId"]),_=>true}{return Err(invalid());}
 // Tuple order is stable and does not depend on caller object key order.
 Ok(json!([context["countryCode"],context["provinceObjectId"],context["priceAreaObjectId"],context["scopeType"],context["ownerOemId"],
  d["userCategory"],d["userType"],d["billingMode"],d["voltageLevel"],d["priceComponent"],d["taxIncluded"]]).to_string())
}
pub(crate) fn validate_value(value:&Value,context:&Value)->Result<(),String>{
 let key=context_key(context)?;
 if !keys(value,&["context","ratio","amount","reference","defaultRevision","lastAction"])||value.to_string().len()>16_384
  ||!decimal(&value["ratio"],4)||(!value["amount"].is_null()&&!decimal(&value["amount"],24))||!positive_revision(&value["defaultRevision"]){return Err(invalid());}
 if context_key(&value["context"])?!=key{return Err("STORAGE_THRESHOLD_CONTEXT_MISMATCH".into());}
 let r=&value["reference"];
 if !r.is_null(){
  if !keys(r,&["context","businessMonth","packageId","formalRevision","objectId","releaseId","contentHash","peakPrice","valleyPrice"])
   ||!month(&r["businessMonth"])||!hash(&r["packageId"])||!hash(&r["contentHash"])||!positive_revision(&r["formalRevision"])
   ||!text(&r["objectId"])||!text(&r["releaseId"])||!decimal(&r["peakPrice"],12)||!decimal(&r["valleyPrice"],12){return Err(invalid());}
  if context_key(&r["context"])?!=key{return Err("STORAGE_THRESHOLD_CONTEXT_MISMATCH".into());}
 }
 match value["lastAction"].as_str(){
  Some("AMOUNT") if !value["amount"].is_null()=>{},
  Some("INITIAL") if r.is_null()==value["amount"].is_null()=>{},
  Some("RATIO") if !r.is_null()&&!value["amount"].is_null()=>{},_=>return Err(invalid())
 }Ok(())
}
fn owner_valid(owner:&str)->Result<(),String>{if owner!="LOCAL"&&uuid::Uuid::parse_str(owner).is_err(){return Err("ACCOUNT_RESPONSE_INVALID".into());}Ok(())}
pub(crate) fn read_personal(db:&Connection,owner:&str,context:&Value)->Result<Value,String>{
 owner_valid(owner)?;let key=context_key(context)?;
 let row:Option<(i64,String)>=db.query_row("SELECT revision,value_json FROM personal_storage_threshold WHERE owner_id=?1 AND context_key=?2",params![owner,key],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|_|"STORAGE_THRESHOLD_LOCAL_READ_FAILED")?;
 match row{None=>Ok(Value::Null),Some((revision,raw))=>{
  if !(1..=SAFE).contains(&revision)||raw.len()>16_384{return Err(invalid());}
  let value:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;validate_value(&value,context)?;Ok(json!({"revision":revision,"value":value}))
 }}
}
pub(crate) fn save_personal(db:&mut Connection,owner:&str,context:&Value,expected:i64,value:&Value)->Result<Value,String>{
 owner_valid(owner)?;let key=context_key(context)?;validate_value(value,context)?;
 if !(0..SAFE).contains(&expected){return Err(invalid());}
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;
 let current:Option<i64>=tx.query_row("SELECT revision FROM personal_storage_threshold WHERE owner_id=?1 AND context_key=?2",params![owner,key],|r|r.get(0)).optional().map_err(|_|"STORAGE_THRESHOLD_LOCAL_READ_FAILED")?;
 if current.unwrap_or(0)!=expected{return Err("STORAGE_THRESHOLD_REVISION_CONFLICT".into());}
 tx.execute("INSERT INTO personal_storage_threshold(owner_id,context_key,revision,value_json) VALUES(?1,?2,?3,?4) ON CONFLICT(owner_id,context_key) DO UPDATE SET revision=excluded.revision,value_json=excluded.value_json",params![owner,key,expected+1,value.to_string()]).map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;
 tx.commit().map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;Ok(json!({"revision":expected+1,"value":value}))
}
pub(crate) fn validate_default(record:&Value)->Result<(),String>{
 if !keys(record,&["revision","defaultRatio"])||!positive_revision(&record["revision"])||!decimal(&record["defaultRatio"],4){return Err(invalid());}Ok(())
}
pub(crate) fn read_default(db:&Connection)->Result<Option<Value>,String>{
 let row:Option<(i64,String)>=db.query_row("SELECT revision,record_json FROM platform_storage_threshold_default WHERE singleton=1",[],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|_|"STORAGE_THRESHOLD_LOCAL_READ_FAILED")?;
 row.map(|(revision,raw)|{if raw.len()>1024{return Err(invalid());}let record:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;validate_default(&record)?;if record["revision"]!=revision{return Err(invalid());}Ok(record)}).transpose()
}
pub(crate) fn save_default(db:&mut Connection,record:&Value)->Result<(),String>{
 validate_default(record)?;let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;
 save_default_in_transaction(&tx,record)?;
 tx.commit().map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;Ok(())
}
/// Same-owner replica writer; the caller owns commit/rollback for combined installs.
pub(crate) fn save_default_in_transaction(tx:&rusqlite::Transaction<'_>,record:&Value)->Result<(),String>{
 validate_default(record)?;
 if let Some(previous)=read_default(&tx)?{
  let old=previous["revision"].as_i64().unwrap();let next=record["revision"].as_i64().unwrap();
  if next<old||next==old&&*record!=previous{return Err("STORAGE_THRESHOLD_DEFAULT_REVISION_CONFLICT".into());}
 }
 tx.execute("INSERT INTO platform_storage_threshold_default VALUES(1,?1,?2) ON CONFLICT(singleton) DO UPDATE SET revision=excluded.revision,record_json=excluded.record_json",params![record["revision"].as_i64().unwrap(),record.to_string()]).map_err(|_|"STORAGE_THRESHOLD_LOCAL_SAVE_FAILED")?;
 Ok(())
}
use tauri::Manager;
async fn command(app:tauri::AppHandle,action:impl FnOnce(tauri::AppHandle,std::path::PathBuf)->Result<Value,String>+Send+'static)->Result<Value,String>{
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 tauri::async_runtime::spawn_blocking(move||action(app,path)).await.map_err(|_|"STORAGE_THRESHOLD_TASK_FAILED")?
}
#[tauri::command]pub async fn read_storage_threshold_personal(app:tauri::AppHandle,account_epoch:u64,context:Value)->Result<Value,String>{
 command(app,move|app,path|{let db=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().with_owner(&db,account_epoch,|owner|read_personal(&db,owner,&context))}).await
}
#[tauri::command]pub async fn save_storage_threshold_personal(app:tauri::AppHandle,account_epoch:u64,context:Value,expected_revision:i64,value:Value)->Result<Value,String>{
 command(app,move|app,path|{let check=crate::working_draft::open_initialized_database(&path)?;let mut db=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().with_owner(&check,account_epoch,|owner|save_personal(&mut db,owner,&context,expected_revision,&value))}).await
}
#[tauri::command]pub async fn read_storage_threshold_default(app:tauri::AppHandle,account_epoch:u64,country_code:String,refresh:bool)->Result<Value,String>{
 command(app,move|app,path|{let check=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().with_owner(&check,account_epoch,|_|{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?
    .storage_threshold_default_cached(&path,&country_code,refresh)
  })}).await
}
#[cfg(test)]mod tests{
 use super::*;
 fn context()->Value{json!({"countryCode":"CN","provinceObjectId":"TEST-PROVINCE","priceAreaObjectId":"TEST-AREA","scopeType":"GLOBAL","ownerOemId":null,
  "dimensions":{"userCategory":"INDUSTRIAL_COMMERCIAL","userType":"REGULAR_AGENT","billingMode":"TWO_PART","voltageLevel":"1_10_KV","priceComponent":"TOTAL","taxIncluded":true}})}
 fn value()->Value{json!({"context":context(),"ratio":"0.6","amount":"0","reference":null,"defaultRevision":1,"lastAction":"AMOUNT"})}
 #[test]fn storage_threshold_personal_atomic_cas_and_file_reopen_preserve_zero_and_context(){
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("test.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();
   let saved=save_personal(&mut db,"LOCAL",&context(),0,&value()).unwrap();assert_eq!(saved,json!({"revision":1,"value":value()}));
   let mut other=context();other["priceAreaObjectId"]=json!("OTHER");assert!(read_personal(&db,"LOCAL",&other).unwrap().is_null());
   let mut wrong=value();wrong["context"]=other;assert!(save_personal(&mut db,"LOCAL",&context(),1,&wrong).is_err());
   assert_eq!(save_personal(&mut db,"LOCAL",&context(),0,&value()).unwrap_err(),"STORAGE_THRESHOLD_REVISION_CONFLICT");
   let mut malformed=value();malformed["amount"]=json!(0);assert!(save_personal(&mut db,"LOCAL",&context(),1,&malformed).is_err());
   assert_eq!(read_personal(&db,"LOCAL",&context()).unwrap(),saved);
  }
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read_personal(&db,"LOCAL",&context()).unwrap()["value"]["amount"],"0");
 }
 #[test]fn storage_threshold_real_cached_owner_logout_and_stale_epoch_cannot_reassign_personal_records(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  save_personal(&mut db,"LOCAL",&context(),0,&value()).unwrap();
  let owner="00000000-0000-4000-8000-000000000001";
  crate::product_account::remember_user(&db,&json!({"userId":owner,"loginName":"test-account","displayName":"测试账号"})).unwrap();
  let account=crate::product_account::AccountAccess::new();
  account.with_owner(&db,0,|actual|{assert_eq!(actual,owner);assert!(read_personal(&db,actual,&context())?.is_null());Ok(())}).unwrap();
  let mut private=value();private["amount"]=json!("0.123456789012");save_personal(&mut db,owner,&context(),0,&private).unwrap();
  let reopened=crate::product_account::AccountAccess::new();
  reopened.with_owner(&db,0,|actual|{assert_eq!(read_personal(&db,actual,&context())?["value"],private);Ok(())}).unwrap();
  account.logout(&db).unwrap();assert_eq!(account.with_owner(&db,0,|_|Ok(())).unwrap_err(),"ACCOUNT_STALE_OPERATION");
  account.with_owner(&db,1,|actual|{assert_eq!(actual,"LOCAL");assert_eq!(read_personal(&db,actual,&context())?["value"]["amount"],"0");Ok(())}).unwrap();
 }
 #[test]fn storage_threshold_default_cache_never_seeds_test_default_or_changes_personal_values(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  assert!(read_default(&db).unwrap().is_none());save_personal(&mut db,"LOCAL",&context(),0,&value()).unwrap();
  save_default(&mut db,&json!({"revision":1,"defaultRatio":"0.6"})).unwrap();
  save_default(&mut db,&json!({"revision":2,"defaultRatio":"0.7123"})).unwrap();
  assert!(save_default(&mut db,&json!({"revision":1,"defaultRatio":"0.6"})).is_err());
  assert!(save_default(&mut db,&json!({"revision":2,"defaultRatio":"0.8"})).is_err());
  assert!(save_default(&mut db,&json!({"revision":3,"defaultRatio":"NaN"})).is_err());
  assert_eq!(read_default(&db).unwrap(),Some(json!({"revision":2,"defaultRatio":"0.7123"})));
  assert_eq!(read_personal(&db,"LOCAL",&context()).unwrap()["value"],value());
 }
 #[test]fn storage_threshold_transaction_helper_does_not_commit_or_change_personal_and_legacy_save_still_works(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  save_personal(&mut db,"LOCAL",&context(),0,&value()).unwrap();save_default(&mut db,&json!({"revision":1,"defaultRatio":"0.6"})).unwrap();
  {let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();save_default_in_transaction(&tx,&json!({"revision":2,"defaultRatio":"0.3"})).unwrap();assert_eq!(read_default(&tx).unwrap().unwrap()["revision"],2);}
  assert_eq!(read_default(&db).unwrap().unwrap()["revision"],1);
  {let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();assert!(save_default_in_transaction(&tx,&json!({"revision":1,"defaultRatio":"0.3"})).is_err());assert!(save_default_in_transaction(&tx,&json!({"revision":2,"defaultRatio":"bad"})).is_err());}
  save_default(&mut db,&json!({"revision":2,"defaultRatio":"0.3"})).unwrap();assert_eq!(read_default(&db).unwrap().unwrap()["defaultRatio"],"0.3");assert_eq!(read_personal(&db,"LOCAL",&context()).unwrap()["value"],value());
 }
}
