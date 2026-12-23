//! Current provincial carbon reference facts; no replica or financial calculation.
use serde_json::Value;
use tauri::Manager;
fn invalid()->String{"PROVINCE_CARBON_RESPONSE_INVALID".into()}
pub(crate) fn scope(country:&str,region:&str)->Result<(),String>{
 if !matches!(country,"CN"|"VN")||uuid::Uuid::parse_str(region).is_err(){return Err("PROVINCE_CARBON_SCOPE_INVALID".into());}Ok(())
}
fn text(v:&Value)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000)}
fn month(v:&Value)->bool{v.as_str().is_some_and(|s|s.is_ascii()&&s.len()==7&&s.as_bytes()[4]==b'-'&&s[..4].bytes().all(|b|b.is_ascii_digit())&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12"))}
fn decimal(v:&Value)->bool{v.as_str().is_some_and(|s|{let p:Vec<_>=s.split('.').collect();(1..=2).contains(&p.len())&&!p[0].is_empty()&&p[0].len()<=30&&p[0].bytes().all(|b|b.is_ascii_digit())&&(p.len()==1||!p[1].is_empty()&&p[1].len()<=24&&p[1].bytes().all(|b|b.is_ascii_digit()))})}
pub(crate) fn validate(v:&Value,country:&str,region:&str)->Result<(),String>{
 scope(country,region)?;
 if v["contractVersion"]!="1.0.0"||!v["formalRevision"].as_u64().is_some_and(|n|n<=9_007_199_254_740_991)||v.as_object().is_none_or(|o|o.len()!=3){return Err(invalid());}
 let rows=v["records"].as_array().ok_or_else(invalid)?;let mut seen=std::collections::HashSet::new();
 for row in rows{
 let r=&row["release"];let d=&row["data"];
 if row.as_object().is_none_or(|o|o.len()!=2)||r["categoryCode"]!="PROVINCE_CARBON_REFERENCE"||!matches!(r["schemaVersion"].as_str(),Some("1.0.0"|"2.0.0"))||r["status"]!="PUBLISHED"
 ||r["scopeType"]!="GLOBAL"||r.get("ownerOemId")!=Some(&Value::Null)||d["countryCode"]!=country||d["regionObjectId"]!=region
 ||!r["version"].as_u64().is_some_and(|n|n>0&&n<=9_007_199_254_740_991)||!seen.insert(r["objectId"].as_str().unwrap_or("")){return Err(invalid());}
 for key in ["releaseId","objectId"]{if !r[key].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok()){return Err(invalid());}}
 let sources=r["sourceRefs"].as_array().ok_or_else(invalid)?;
 if sources.is_empty()||sources.iter().any(|s|!text(&s["locator"])||!text(&s["sourceTypeCode"])||!s["sourceId"].as_str().is_some_and(|v|uuid::Uuid::parse_str(v).is_ok())){return Err(invalid());}
 let mut keys=vec!["countryCode","regionObjectId","displayName","effectiveFromMonth","effectiveToMonthExclusive","emissionFactorKgCo2PerKwh","priceCnyPerTonne","factorSource","priceSource","factorUnit","priceUnit"];
 if r["schemaVersion"]=="2.0.0"{keys.extend(["factorYear","priceSourceMode"]);if d["factorYear"]!=Value::Null&&!d["factorYear"].as_u64().is_some_and(|n|(1900..=9999).contains(&n)){return Err(invalid());}
if !matches!(d["priceSourceMode"].as_str(),Some("RECORD_VALUE"|"NATIONAL_CEA_MONTHLY"))||d["priceSourceMode"]=="NATIONAL_CEA_MONTHLY"&&!d["priceCnyPerTonne"].is_null(){return Err(invalid());}}
 if d.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k)))||!text(&d["displayName"])||d["factorUnit"]!="kgCO2/kWh"||d["priceUnit"]!="CNY/tCO2"||!month(&d["effectiveFromMonth"]){return Err(invalid());}
 let end=&d["effectiveToMonthExclusive"];
 if !end.is_null()&&(!month(end)||end.as_str()<=d["effectiveFromMonth"].as_str()){return Err(invalid());}
 for(key,source)in [("emissionFactorKgCo2PerKwh","factorSource"),("priceCnyPerTonne","priceSource")]{
  if !d[source].is_null()&&!text(&d[source])||!d[key].is_null()&&(!decimal(&d[key])||!text(&d[source])){return Err(invalid());}
 }
 }Ok(())
}
#[tauri::command]
pub async fn read_province_carbon_references(app:tauri::AppHandle,account_epoch:u64,country_code:String,region_object_id:String)->Result<Value,String>{
 scope(&country_code,&region_object_id)?;
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let check=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().read_reference(&check,account_epoch,||{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.province_carbon_references(&country_code,&region_object_id)
  })
 }).await.map_err(|_|"PROVINCE_CARBON_TASK_FAILED")?
}
#[cfg(test)]mod tests{
 use super::*;use serde_json::json;
 #[test]fn carbon_identity_sources_decimals_and_months_are_strict(){
 let id="00000000-0000-4000-8000-000000000001";
 let row=json!({"release":{"releaseId":id,"objectId":id,"categoryCode":"PROVINCE_CARBON_REFERENCE","schemaVersion":"1.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED","version":1,"sourceRefs":[{"sourceId":id,"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"test only"}]},"data":{"countryCode":"CN","regionObjectId":id,"displayName":"test","effectiveFromMonth":"2026-01","effectiveToMonthExclusive":null,"emissionFactorKgCo2PerKwh":"0.5","priceCnyPerTonne":null,"factorSource":"test only","priceSource":null,"factorUnit":"kgCO2/kWh","priceUnit":"CNY/tCO2"}});
 let good=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[row]});assert!(validate(&good,"CN",id).is_ok());
 for(key,value)in [("factorSource",Value::Null),("emissionFactorKgCo2PerKwh",json!("-1")),("priceCnyPerTonne",json!(1)),("effectiveToMonthExclusive",json!("2025-01")),("effectiveFromMonth",json!("二二-01"))]{let mut bad=good.clone();bad["records"][0]["data"][key]=value;assert!(validate(&bad,"CN",id).is_err());}
 let mut bad=good.clone();bad["records"][0]["release"]["status"]=json!("DRAFT");assert!(validate(&bad,"CN",id).is_err());
 let mut v2=good.clone();v2["records"][0]["release"]["schemaVersion"]=json!("2.0.0");
 v2["records"][0]["data"]["factorYear"]=json!(2023);v2["records"][0]["data"]["priceSourceMode"]=json!("NATIONAL_CEA_MONTHLY");
 assert!(validate(&v2,"CN",id).is_ok());
 v2["records"][0]["data"]["priceCnyPerTonne"]=json!("50");assert!(validate(&v2,"CN",id).is_err());
 v2["records"][0]["data"]["priceCnyPerTonne"]=Value::Null;v2["records"][0]["release"]["schemaVersion"]=json!("1.0.0");assert!(validate(&v2,"CN",id).is_err());
 assert!(validate(&good,"VN",id).is_err());
 }
 #[test]fn mechanism_price_scope_and_current_response_are_bounded(){
 let region="00000000-0000-4000-8000-000000000001";
 assert!(scope("CN",region).is_ok());assert!(scope("CN","../admin").is_err());
 let v=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[]});validate(&v,"CN",region).unwrap();
 let mut wrong=v.clone();wrong["records"]=json!([{"release":{"status":"DRAFT"},"data":{}}]);assert!(validate(&wrong,"CN",region).is_err());
 wrong=v.clone();wrong["formalRevision"]=json!(1.5);assert!(validate(&wrong,"CN",region).is_err());
 }
}
