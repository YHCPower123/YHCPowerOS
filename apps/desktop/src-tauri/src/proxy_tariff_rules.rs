//! Published proxy rules: authenticated updates write, everyday reads are SQLite only.
use rusqlite::Connection;
use serde_json::Value;
use tauri::Manager;
fn invalid()->String{"PROXY_TARIFF_RULE_RESPONSE_INVALID".into()}
pub(crate) fn validate(v:&Value,country:&str,region:Option<&str>)->Result<(),String>{
 if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase())||region.is_some_and(|r|uuid::Uuid::parse_str(r).is_err())
  ||v.as_object().is_none_or(|o|o.len()!=5)||v["contractVersion"]!="1.0.0"||v["countryCode"]!=country
  ||v.get("regionObjectId")!=Some(&region.map(|s|Value::String(s.into())).unwrap_or(Value::Null))
  ||!v["formalRevision"].as_u64().is_some_and(|n|n<=9_007_199_254_740_991){return Err(invalid());}
 let rows=v["records"].as_array().filter(|a|a.len()<=10000).ok_or_else(invalid)?;
 let mut objects=std::collections::BTreeSet::new();let mut areas=std::collections::BTreeSet::new();
 for row in rows{
  let r=&row["release"];let d=&row["data"];
  static V1:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
  static V2:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
  let(cell,raw)=match r["schemaVersion"].as_str(){Some("1.0.0")=>(&V1,include_str!("../../../../contracts/catalog/proxy-tariff-rules/v1/schema.json")),Some("2.0.0")=>(&V2,include_str!("../../../../contracts/catalog/proxy-tariff-rules/v2/schema.json")),_=>return Err(invalid())};
  let validator=cell.get_or_init(||{let s:Value=serde_json::from_str(raw).map_err(|_|invalid())?;jsonschema::options().with_draft(jsonschema::Draft::Draft202012).should_validate_formats(true).build(&s).map_err(|_|invalid())}).as_ref().map_err(Clone::clone)?;
  if !validator.is_valid(row)||r["categoryCode"]!="PROXY_TARIFF_RULE"||r["status"]!="PUBLISHED"||r["scopeType"]!="GLOBAL"||!r["ownerOemId"].is_null()||d["countryCode"]!=country
   ||region.is_some_and(|s|d["regionObjectId"]!=s)||r["sourceRefs"].as_array().is_none_or(Vec::is_empty)
   ||!objects.insert(r["objectId"].as_str().ok_or_else(invalid)?.to_owned()){return Err(invalid());}
  if r["schemaVersion"]=="2.0.0"&&!areas.insert((d["regionObjectId"].as_str().ok_or_else(invalid)?.to_owned(),d["areaKey"].as_str().ok_or_else(invalid)?.to_owned())){return Err(invalid());}
 }
 Ok(())
}
pub(crate) fn read_local(db:&Connection,context:&crate::catalog_update::UpdateContext)->Result<Value,String>{
 let q=crate::catalog_query_cache::reference_query("proxy-tariff-rules",None)?;
 let(head,body)=crate::catalog_query_cache::read_reference(db,context,&q)?.ok_or("PROXY_TARIFF_RULE_NOT_SYNCED")?;
 let observed=crate::catalog_update::independent_heads(db,context,false)?;
 if !observed["PROXY_TARIFF_RULE"].is_null(){crate::catalog_update::validate_independent_head("PROXY_TARIFF_RULE",&context.scope.country_code,&observed["PROXY_TARIFF_RULE"])?;}
 if observed["PROXY_TARIFF_RULE"]["formalRevision"].as_u64().zip(head["formalRevision"].as_u64()).is_some_and(|(current,local)|current>local){return Err("PROXY_TARIFF_RULE_UPDATE_REQUIRED".into());}
 Ok(body)
}
#[tauri::command]
pub async fn read_proxy_tariff_rules(window:tauri::Window,app:tauri::AppHandle,account_epoch:u64,country_code:String,sample_project_id:Option<String>)->Result<Value,String>{
 if country_code.len()!=2||!country_code.bytes().all(|b|b.is_ascii_uppercase()){return Err(invalid());}
 if crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?{
  return app.state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().sample_tariff_data(&country_code,None);
 }
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let check=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().read_reference(&check,account_epoch,||{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.proxy_tariff_rules(&path,&country_code)
  })
 }).await.map_err(|_|"PROXY_TARIFF_RULE_TASK_FAILED")?
}
#[cfg(test)]mod tests{
 use super::*;use serde_json::json;
 #[test]fn mirror_envelope_is_strict_and_partial_rules_are_not_filled(){
  let good=json!({"contractVersion":"1.0.0","countryCode":"CN","regionObjectId":null,"formalRevision":7,"records":[]});assert!(validate(&good,"CN",None).is_ok());
  for key in ["countryCode","records","formalRevision"]{let mut bad=good.clone();bad.as_object_mut().unwrap().remove(key);assert!(validate(&bad,"CN",None).is_err());}
  let mut bad=good.clone();bad["extra"]=json!(1);assert!(validate(&bad,"CN",None).is_err());
  assert!(validate(&good,"VN",None).is_err());assert!(validate(&good,"CN",Some("bad")).is_err());
 }
 #[test]fn local_rule_file_reopens_without_http_and_keeps_current_revision(){
  let path=std::env::temp_dir().join(format!("yhc-rule-mirror-{}.sqlite",uuid::Uuid::new_v4()));
  let context=crate::catalog_update::UpdateContext{environment:"local".into(),origin:"http://127.0.0.1:18205".into(),subject_id:"00000000-0000-4000-8000-000000000001".into(),scope:crate::loopback_access::Profile::named("local").unwrap().scope("CN")};
  let q=crate::catalog_query_cache::reference_query("proxy-tariff-rules",None).unwrap();
  let h=json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":7});
  let b=json!({"contractVersion":"1.0.0","countryCode":"CN","regionObjectId":null,"formalRevision":7,"records":[]});
  {let db=crate::working_draft::open_database(&path).unwrap();assert!(read_local(&db,&context).unwrap_err().contains("NOT_SYNCED"));crate::catalog_query_cache::write_reference(&db,&context,&q,&h,&b,&h).unwrap();}
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read_local(&db,&context).unwrap(),b);
   let mut newer=h.clone();newer["formalRevision"]=json!(8);
   db.execute("INSERT INTO catalog_update_state(context_key,settings_json,independent_heads_json) VALUES(?1,'{}',?2)",rusqlite::params![context.key().unwrap(),json!({"PROXY_TARIFF_RULE":newer}).to_string()]).unwrap();
   assert!(read_local(&db,&context).unwrap_err().contains("UPDATE_REQUIRED"));
   // A stopped publication synchronizes an explicit empty set at the new revision.
   let mut empty=b.clone();empty["formalRevision"]=json!(8);crate::catalog_query_cache::write_reference(&db,&context,&q,&newer,&empty,&newer).unwrap();assert_eq!(read_local(&db,&context).unwrap(),empty);
  }
  // No web client or fallback exists in this read path.
  let _=std::fs::remove_file(path);
 }
 #[test]fn real_published_rules_roundtrip_when_fixture_supplied(){
  let Ok(path)=std::env::var("YHC_PROXY_RULE_FIXTURE")else{return};
  let b:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();validate(&b,"CN",None).unwrap();assert_eq!(b["records"].as_array().unwrap().len(),33);
  let path=std::env::temp_dir().join(format!("yhc-33-rule-mirror-{}.sqlite",uuid::Uuid::new_v4()));
  let context=crate::catalog_update::UpdateContext{environment:"local".into(),origin:"http://127.0.0.1:18205".into(),subject_id:"00000000-0000-4000-8000-000000000001".into(),scope:crate::loopback_access::Profile::named("local").unwrap().scope("CN")};
  let q=crate::catalog_query_cache::reference_query("proxy-tariff-rules",None).unwrap();let h=json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":b["formalRevision"]});
  {let db=crate::working_draft::open_database(&path).unwrap();crate::catalog_query_cache::write_reference(&db,&context,&q,&h,&b,&h).unwrap();}
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();let start=std::time::Instant::now();assert_eq!(read_local(&db,&context).unwrap(),b);println!("actual 33-rule SQLite reopen read: {:?}",start.elapsed());}
  let _=std::fs::remove_file(path);
  for row in b["records"].as_array().unwrap(){let mut bad=b.clone();bad["records"]=json!([row]);bad["records"][0]["data"]["unknown"]=json!(true);assert!(validate(&bad,"CN",None).is_err());}
 }
 #[test]fn current_city_area_bindings_roundtrip_and_unknown_fields_still_reject(){
  let Ok(path)=std::env::var("YHC_CITY_RULE_FIXTURE")else{return};let b:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();validate(&b,"CN",None).unwrap();
  let row=b["records"].as_array().unwrap().iter().find(|r|r["data"]["applicability"]["priceAreaObjectIds"].as_array().is_some_and(|a|a.len()>1)).unwrap();
  let mut bad=b.clone();bad["records"]=json!([row]);bad["records"][0]["data"]["applicability"]["priceAreaObjectIds"]=json!(["invalid"]);assert!(validate(&bad,"CN",None).is_err());
  bad["records"][0]["data"]["applicability"]["priceAreaObjectIds"]=json!([row["data"]["applicability"]["priceAreaObjectIds"][0],row["data"]["applicability"]["priceAreaObjectIds"][0]]);assert!(validate(&bad,"CN",None).is_err());
  bad["records"][0]["data"]["applicability"]["priceAreaObjectIds"]=row["data"]["applicability"]["priceAreaObjectIds"].clone();bad["records"][0]["data"]["applicability"]["unrecognized"]=json!(true);assert!(validate(&bad,"CN",None).is_err());
 }

}
