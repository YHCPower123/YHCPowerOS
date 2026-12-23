//! Canonical ESG monthly facts; no replica or financial calculation.
use serde_json::Value;
use tauri::Manager;
fn invalid()->String{"ESG_MARKET_REFERENCE_RESPONSE_INVALID".into()}
pub(crate) fn scope(country:&str,region:Option<&str>)->Result<(),String>{
 if !matches!(country,"CN"|"VN")||region.is_some_and(|s|uuid::Uuid::parse_str(s).is_err()){return Err("ESG_MARKET_REFERENCE_SCOPE_INVALID".into());}Ok(())
}
fn text(v:&Value)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000)}
fn month(v:&Value)->bool{v.as_str().is_some_and(|s|s.is_ascii()&&s.len()==7&&s.as_bytes()[4]==b'-'&&s[..4].bytes().all(|b|b.is_ascii_digit())&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12"))}
fn decimal(v:&Value)->bool{v.as_str().is_some_and(|s|{let p:Vec<_>=s.split('.').collect();(1..=2).contains(&p.len())&&!p[0].is_empty()&&p[0].len()<=30&&p[0].bytes().all(|b|b.is_ascii_digit())&&(p.len()==1||!p[1].is_empty()&&p[1].len()<=24&&p[1].bytes().all(|b|b.is_ascii_digit()))})}
pub(crate) fn validate(v:&Value,country:&str,region:Option<&str>)->Result<(),String>{
 scope(country,region)?;
 if v["contractVersion"]!="1.0.0"||!v["formalRevision"].as_u64().is_some_and(|n|n<=9_007_199_254_740_991)||v.as_object().is_none_or(|o|o.len()!=3){return Err(invalid());}
 let rows=v["records"].as_array().ok_or_else(invalid)?;let mut seen=std::collections::HashSet::new();
 for row in rows{
 let r=&row["release"];let d=&row["data"];
 let manual=r["schemaVersion"]=="2.0.0";
 if row.as_object().is_none_or(|o|o.len()!=2)||r["categoryCode"]!="ESG_MARKET_REFERENCE"||!matches!(r["schemaVersion"].as_str(),Some("1.0.0"|"2.0.0"))||r["status"]!="PUBLISHED"
 ||r["scopeType"]!="GLOBAL"||r.get("ownerOemId")!=Some(&Value::Null)||d["countryCode"]!=country||region.is_some_and(|x|!d["regionObjectId"].is_null()&&d["regionObjectId"]!=x)
 ||!r["version"].as_u64().is_some_and(|n|n>0&&n<=9_007_199_254_740_991)||!seen.insert(r["objectId"].as_str().unwrap_or("")){return Err(invalid());}
 for key in ["releaseId","objectId"]{if !r[key].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok()){return Err(invalid());}}
 let sources=r["sourceRefs"].as_array().ok_or_else(invalid)?;
 if sources.is_empty()||sources.iter().any(|s|!text(&s["locator"])||!text(&s["sourceTypeCode"])||!s["sourceId"].as_str().is_some_and(|v|uuid::Uuid::parse_str(v).is_ok())){return Err(invalid());}
 if manual&&(d["priceBasis"]!="USER_SPECIFIED_REFERENCE"||!sources.iter().any(|s|s["sourceTypeCode"]=="USER_PROVIDED_REFERENCE")){return Err(invalid());}
 let keys=["countryCode","regionObjectId","displayName","referenceKind","referenceMonth","modelCode","marketName","price","unit","taxIncluded","priceBasis"];
 if d.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k)))||!text(&d["displayName"])||!text(&d["marketName"])||!month(&d["referenceMonth"])||!matches!(d["taxIncluded"],Value::Null|Value::Bool(_)){return Err(invalid());}
 if !d["price"].is_null(){let value=d["price"].as_str().ok_or_else(invalid)?;let raw=Value::String(value.strip_prefix('-').unwrap_or(value).to_owned());if !decimal(&raw){return Err(invalid());}}
 match d["referenceKind"].as_str(){
 Some("CARBON_CEA")=>if country!="CN"||!d["regionObjectId"].is_null()||!d["modelCode"].is_null()||d["unit"]!="CNY/tCO2"||(!manual&&d["priceBasis"]!="TURNOVER_VOLUME")||d["price"].as_str().is_some_and(|s|s.starts_with('-')){return Err(invalid());},
 Some("EXPORT_POWER")=>if !d["regionObjectId"].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok())||!matches!(d["modelCode"].as_str(),Some("PV"|"WIND"))||d["unit"]!="CNY/kWh"||(!manual&&d["priceBasis"]!="OFFICIAL_PUBLISHED_AVERAGE"){return Err(invalid());},
 _=>return Err(invalid())}
 }Ok(())
}
#[tauri::command]
pub async fn read_esg_market_references(app:tauri::AppHandle,account_epoch:u64,country_code:String,region_object_id:Option<String>)->Result<Value,String>{
 scope(&country_code,region_object_id.as_deref())?;
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let check=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().read_reference(&check,account_epoch,||{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.esg_market_references(&path,&country_code,region_object_id.as_deref())
  })
 }).await.map_err(|_|"ESG_MARKET_REFERENCE_TASK_FAILED")?
}

#[cfg(test)]mod tests{
 use super::*;use serde_json::json;
 #[test]fn national_cea_and_explicit_province_are_strict(){
 let id="00000000-0000-4000-8000-000000000001";
 let row=json!({"release":{"releaseId":id,"objectId":id,"categoryCode":"ESG_MARKET_REFERENCE","schemaVersion":"1.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED","version":1,"sourceRefs":[{"sourceId":id,"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"synthetic://esg"}]},"data":{"countryCode":"CN","regionObjectId":null,"displayName":"Synthetic CEA","referenceKind":"CARBON_CEA","referenceMonth":"2026-09","modelCode":null,"marketName":"national CEA","price":"71.25","unit":"CNY/tCO2","taxIncluded":null,"priceBasis":"TURNOVER_VOLUME"}});
 let good=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[row]});
 let mut manual=good.clone();manual["records"][0]["release"]["schemaVersion"]=json!("2.0.0");
 manual["records"][0]["release"]["sourceRefs"][0]["sourceTypeCode"]=json!("USER_PROVIDED_REFERENCE");
 manual["records"][0]["data"]["priceBasis"]=json!("USER_SPECIFIED_REFERENCE");
 assert!(validate(&manual,"CN",Some(id)).is_ok());
 let mut mislabeled=manual.clone();mislabeled["records"][0]["release"]["sourceRefs"][0]["sourceTypeCode"]=json!("OFFICIAL_DOCUMENT");assert!(validate(&mislabeled,"CN",None).is_err());
 let mut legacy=manual.clone();legacy["records"][0]["release"]["schemaVersion"]=json!("1.0.0");assert!(validate(&legacy,"CN",None).is_err());
 assert!(validate(&good,"CN",None).is_ok());assert!(validate(&good,"CN",Some(id)).is_ok());
 for(key,value)in [("referenceKind",json!("CCER")),("regionObjectId",json!(id)),("price",json!(1.2)),("price",json!("-1")),("priceBasis",json!("OFFICIAL_PUBLISHED_AVERAGE")),("extra",json!("bad"))]{
 let mut bad=good.clone();bad["records"][0]["data"][key]=value;assert!(validate(&bad,"CN",None).is_err());}
 assert!(scope("CN",Some("../other")).is_err());assert!(validate(&good,"VN",None).is_err());
 let mut missing=good.clone();missing["records"][0]["data"]["price"]=Value::Null;assert!(validate(&missing,"CN",None).is_ok());
 }
}

