//! Small, current mechanism facts over the existing authenticated local channel.
use serde_json::Value;
use tauri::Manager;
fn invalid()->String{"MECHANISM_PRICE_RESPONSE_INVALID".into()}
fn simple_month(value:&Value)->bool{value.as_str().is_some_and(|s|s.len()==7&&s.as_bytes()[4]==b'-'&&s[..4].bytes().all(|b|b.is_ascii_digit())&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12"))}
fn simple_decimal(value:&Value,signed:bool,ratio:bool)->bool{
 let Some(text)=value.as_str() else{return false;};let s=if signed{text.strip_prefix('-').unwrap_or(text)}else{text};let p:Vec<_>=s.split('.').collect();
 if p.len()>2||p[0].is_empty()||p[0].len()>30||!p[0].bytes().all(|b|b.is_ascii_digit())||p.len()==2&&(p[1].is_empty()||p[1].len()>24||!p[1].bytes().all(|b|b.is_ascii_digit())){return false;}
 !ratio||match p[0].trim_start_matches('0'){""=>true,"1"=>p.get(1).is_none_or(|v|v.bytes().all(|b|b==b'0')),_=>false}
}
fn applicability(v:&Value)->bool{
 let keys=["regionObjectIds","priceAreaObjectIds","policyYearFrom","policyYearTo","installationScope","competitionCategory"];
 if v.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k))){return false;}
 for key in ["regionObjectIds","priceAreaObjectIds"]{
  let Some(ids)=v[key].as_array() else{return false;};
  if ids.len()>if key=="regionObjectIds"{10000}else{100}||key=="regionObjectIds"&&ids.is_empty(){return false;}
  let mut seen=std::collections::HashSet::new();
  for id in ids{let Some(id)=id.as_str().and_then(|s|uuid::Uuid::parse_str(s).ok()) else{return false;};if !seen.insert(id){return false;}}
 }
 if v["policyYearFrom"].is_null()!=v["policyYearTo"].is_null(){return false;}
 if !v["policyYearFrom"].is_null(){
  let (Some(a),Some(b))=(v["policyYearFrom"].as_u64(),v["policyYearTo"].as_u64()) else{return false;};
  if !(1..=9999).contains(&a)||!(a..=9999).contains(&b){return false;}
 }
 matches!(v["installationScope"].as_str(),Some("ANY"|"ONSHORE"|"OFFSHORE"))&&matches!(v["competitionCategory"].as_str(),Some("ANY"|"INDEPENDENT"|"UNIFIED"))
}
pub(crate) fn scope(country:&str,region:&str)->Result<(),String>{
 if !matches!(country,"CN"|"VN")||uuid::Uuid::parse_str(region).is_err(){return Err("MECHANISM_PRICE_SCOPE_INVALID".into());}Ok(())
}
pub(crate) fn validate(v:&Value,country:&str,region:&str)->Result<(),String>{
 scope(country,region)?;
 if v["contractVersion"]!="1.0.0"||!v["formalRevision"].as_u64().is_some_and(|n|n<=9_007_199_254_740_991)
 ||v.as_object().is_none_or(|o|o.len()!=3){return Err(invalid());}
 let rows=v["records"].as_array().ok_or_else(invalid)?;
 for row in rows{
 let r=&row["release"];let d=&row["data"];
 if row.as_object().is_none_or(|o|o.len()!=2)||r["categoryCode"]!="MECHANISM_PRICE"||!matches!(r["schemaVersion"].as_str(),Some("1.0.0"|"2.0.0"|"3.0.0"|"4.0.0"|"5.0.0"))||r["status"]!="PUBLISHED"
 ||r["scopeType"]!="GLOBAL"||!r["ownerOemId"].is_null()||d["countryCode"]!=country||d["regionObjectId"]!=region
 ||!matches!(d["modelCode"].as_str(),Some("PV"|"WIND"))||!matches!(d["projectType"].as_str(),Some("RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE"))
 ||d["currency"]!="CNY"||!r["version"].as_u64().is_some_and(|n|n>0&&n<=9_007_199_254_740_991)
 ||r["sourceRefs"].as_array().is_none_or(|a|a.is_empty()){return Err(invalid());}
 for key in ["releaseId","objectId"]{if !r[key].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok()){return Err(invalid());}}
 if !matches!(r["schemaVersion"].as_str(),Some("3.0.0"|"4.0.0"|"5.0.0"))&&d.as_object().is_some_and(|o|o.contains_key("coalBenchmarkCnyPerKwh")){return Err(invalid());}
 if r["schemaVersion"]!="4.0.0"&&d.as_object().is_some_and(|o|o.contains_key("applicability")){return Err(invalid());}
 if r["schemaVersion"]!="5.0.0"&&d.as_object().is_some_and(|o|o.contains_key("applicableRegionObjectIds")||o.contains_key("notes")){return Err(invalid());}
 if matches!(r["schemaVersion"].as_str(),Some("2.0.0"|"3.0.0"|"4.0.0"|"5.0.0")){
  let mut keys=vec!["countryCode","regionObjectId","displayName","modelCode","projectType","projectBatch","applicableCondition","effectiveFromMonth","effectiveToMonthExclusive","mechanismPriceCnyPerKwh","marketReferenceCnyPerKwh","eligibleRatio","eligibleLimitKwh","currency","taxIncluded","executionYears","executionStartRule"];
  if matches!(r["schemaVersion"].as_str(),Some("3.0.0"|"4.0.0"|"5.0.0")){
   keys.push("coalBenchmarkCnyPerKwh");
   if !d["coalBenchmarkCnyPerKwh"].is_null(){
    let value=d["coalBenchmarkCnyPerKwh"].as_str().ok_or_else(invalid)?;
    let parts:Vec<_>=value.split('.').collect();
    if parts.len()>2||parts[0].is_empty()||parts[0].len()>30||!parts[0].bytes().all(|b|b.is_ascii_digit())
      ||parts.len()==2&&(parts[1].is_empty()||parts[1].len()>24||!parts[1].bytes().all(|b|b.is_ascii_digit())){return Err(invalid());}
   }
  }
  if r["schemaVersion"]=="4.0.0"{keys.push("applicability");if !applicability(&d["applicability"]){return Err(invalid());}}
  if r["schemaVersion"]=="5.0.0"{
   keys.extend(["applicableRegionObjectIds","notes"]);
   let ids=d["applicableRegionObjectIds"].as_array().filter(|a|!a.is_empty()&&a.len()<=10000).ok_or_else(invalid)?;
   let mut seen=std::collections::HashSet::new();for id in ids{let id=id.as_str().and_then(|s|uuid::Uuid::parse_str(s).ok()).ok_or_else(invalid)?;if !seen.insert(id){return Err(invalid());}}
   if !d["notes"].is_null()&&!d["notes"].as_str().is_some_and(|s|s.chars().count()<=10000){return Err(invalid());}
   if !d["displayName"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000)||!d["taxIncluded"].is_null()&&!d["taxIncluded"].is_boolean()||!simple_month(&d["effectiveFromMonth"])||!d["effectiveToMonthExclusive"].is_null()&&(!simple_month(&d["effectiveToMonthExclusive"])||d["effectiveToMonthExclusive"].as_str()<=d["effectiveFromMonth"].as_str()){return Err(invalid());}
   for key in ["mechanismPriceCnyPerKwh","marketReferenceCnyPerKwh","eligibleRatio","eligibleLimitKwh"]{if !d[key].is_null()&&!simple_decimal(&d[key],key.ends_with("PriceCnyPerKwh")||key=="marketReferenceCnyPerKwh",key=="eligibleRatio"){return Err(invalid());}}
   for key in ["projectBatch","applicableCondition"]{if !d[key].is_null()&&!d[key].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000){return Err(invalid());}}
  }
  if d.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k)))||!d["executionYears"].is_null()&&!d["executionYears"].as_u64().is_some_and(|n|(1..=9999).contains(&n))||!d["executionStartRule"].is_null()&&!d["executionStartRule"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000){return Err(invalid());}
 }
 }
 Ok(())
}
#[tauri::command]
pub async fn read_mechanism_prices(window:tauri::Window,app:tauri::AppHandle,account_epoch:u64,country_code:String,region_object_id:String,sample_project_id:Option<String>)->Result<Value,String>{
 scope(&country_code,&region_object_id)?;
 if crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?{
  return app.state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().sample_tariff_data(&country_code,Some(&region_object_id));
 }
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let check=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().read_reference(&check,account_epoch,||{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.mechanism_prices(&path,&country_code,&region_object_id)
  })
 }).await.map_err(|_|"MECHANISM_PRICE_TASK_FAILED")?
}
#[cfg(test)]mod tests{
 use super::*;use serde_json::json;
 #[test]fn v5_simple_regions_and_nullable_legacy_fields_are_strict(){
 let region="00000000-0000-4000-8000-000000000001";
 let good=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[{"release":{"releaseId":region,"objectId":region,"categoryCode":"MECHANISM_PRICE","schemaVersion":"5.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED","version":1,"sourceRefs":[{"sourceId":region,"sourceTypeCode":"USER_PROVIDED_IMAGE","locator":"user-image://test"}]},"data":{"countryCode":"CN","regionObjectId":region,"displayName":"Synthetic","modelCode":"PV","projectType":"RESIDENTIAL","projectBatch":null,"applicableCondition":null,"effectiveFromMonth":"2026-03","effectiveToMonthExclusive":null,"mechanismPriceCnyPerKwh":"0.3","marketReferenceCnyPerKwh":null,"eligibleRatio":"0.8","eligibleLimitKwh":null,"currency":"CNY","taxIncluded":null,"executionYears":12,"executionStartRule":null,"coalBenchmarkCnyPerKwh":null,"applicableRegionObjectIds":[region],"notes":"Backend only"}}]});
 assert!(validate(&good,"CN",region).is_ok());
 for bad in [json!([]),json!([region,region]),json!(["wrong"]) ]{let mut v=good.clone();v["records"][0]["data"]["applicableRegionObjectIds"]=bad;assert!(validate(&v,"CN",region).is_err());}
 let mut v=good.clone();v["records"][0]["data"]["unknown"]=json!(null);assert!(validate(&v,"CN",region).is_err());
 for version in ["1.0.0","2.0.0","3.0.0","4.0.0"]{v=good.clone();v["records"][0]["release"]["schemaVersion"]=json!(version);assert!(validate(&v,"CN",region).is_err());}
 for (key,bad) in [("eligibleRatio",json!("1.01")),("eligibleRatio",json!("-0.1")),("mechanismPriceCnyPerKwh",json!(0.3)),("displayName",json!(" ")),("effectiveFromMonth",json!("2026-13")),("taxIncluded",json!("true"))]{v=good.clone();v["records"][0]["data"][key]=bad;assert!(validate(&v,"CN",region).is_err(),"accepted {key}");}
 }
 #[test]fn v3_coal_reference_is_nullable_exact_and_version_bounded(){
 let region="00000000-0000-4000-8000-000000000001";
 let mut v=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[{"release":{"releaseId":region,"objectId":region,"categoryCode":"MECHANISM_PRICE","schemaVersion":"3.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED","version":1,"sourceRefs":[{"sourceId":region,"sourceTypeCode":"USER_PROVIDED_IMAGE","locator":"user-image://test"}]},"data":{"countryCode":"CN","regionObjectId":region,"displayName":"Synthetic","modelCode":"PV","projectType":"COMMERCIAL_INDUSTRIAL","projectBatch":"TEST","applicableCondition":"Test only","effectiveFromMonth":"2026-01","effectiveToMonthExclusive":null,"mechanismPriceCnyPerKwh":null,"marketReferenceCnyPerKwh":null,"eligibleRatio":null,"eligibleLimitKwh":null,"currency":"CNY","taxIncluded":null,"executionYears":12,"executionStartRule":null,"coalBenchmarkCnyPerKwh":"0.372997"}}]});
 assert!(validate(&v,"CN",region).is_ok());
 for version in ["1.0.0","2.0.0"]{v["records"][0]["release"]["schemaVersion"]=json!(version);assert!(validate(&v,"CN",region).is_err());}
 v["records"][0]["release"]["schemaVersion"]=json!("3.0.0");
 for value in [json!(null),json!("0")]{v["records"][0]["data"]["coalBenchmarkCnyPerKwh"]=value;assert!(validate(&v,"CN",region).is_ok());}
 for value in [json!(0.3),json!("-1"),json!(""),json!("1.2.3")]{v["records"][0]["data"]["coalBenchmarkCnyPerKwh"]=value;assert!(validate(&v,"CN",region).is_err());}
 v["records"][0]["data"]["coalBenchmarkCnyPerKwh"]=json!(null);
 v["records"][0]["data"]["applicability"]=json!({"regionObjectIds":[region],"priceAreaObjectIds":[],"policyYearFrom":2026,"policyYearTo":2026,"installationScope":"ANY","competitionCategory":"ANY"});
 for version in ["1.0.0","2.0.0","3.0.0"]{v["records"][0]["release"]["schemaVersion"]=json!(version);assert!(validate(&v,"CN",region).is_err());}
 v["records"][0]["release"]["schemaVersion"]=json!("4.0.0");assert!(validate(&v,"CN",region).is_ok());
 let good=v.clone();
 for bad in [json!([]),json!([region,region]),json!(["wrong"]) ]{v=good.clone();v["records"][0]["data"]["applicability"]["regionObjectIds"]=bad;assert!(validate(&v,"CN",region).is_err());}
 v=good.clone();v["records"][0]["data"]["applicability"]["policyYearTo"]=json!(2025);assert!(validate(&v,"CN",region).is_err());
 v=good.clone();v["records"][0]["data"]["applicability"]["extra"]=json!(true);assert!(validate(&v,"CN",region).is_err());
 }
 #[test]fn mechanism_price_scope_and_current_response_are_bounded(){
 let region="00000000-0000-4000-8000-000000000001";
 assert!(scope("CN",region).is_ok());assert!(scope("CN","../admin").is_err());
 let v=json!({"contractVersion":"1.0.0","formalRevision":1,"records":[]});validate(&v,"CN",region).unwrap();
 let mut wrong=v.clone();wrong["records"]=json!([{"release":{"status":"DRAFT"},"data":{}}]);assert!(validate(&wrong,"CN",region).is_err());
 wrong=v.clone();wrong["formalRevision"]=json!(1.5);assert!(validate(&wrong,"CN",region).is_err());
 }
}

