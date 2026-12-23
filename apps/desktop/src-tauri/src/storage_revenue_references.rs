//! Current provincial storage rules, read through the existing account/loopback authority.
use serde_json::Value;
use tauri::Manager;
fn invalid()->String{"STORAGE_REVENUE_REFERENCE_RESPONSE_INVALID".into()}
fn month(s:&str)->bool{s.is_ascii()&&s.len()==7&&s.as_bytes()[4]==b'-'&& &s[..4]!="0000"
    &&s[..4].bytes().all(|c|c.is_ascii_digit())&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12")}
fn decimal(v:&Value)->bool{v.as_str().is_some_and(|s|{let parts:Vec<_>=s.split('.').collect();
    (1..=2).contains(&parts.len())&&!parts[0].is_empty()&&parts[0].len()<=30&&parts[0].bytes().all(|c|c.is_ascii_digit())
    &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=24&&parts[1].bytes().all(|c|c.is_ascii_digit()))})}
pub(crate) fn scope(country:&str,region:&str,business_month:&str)->Result<(),String>{
    if !matches!(country,"CN"|"VN")||uuid::Uuid::parse_str(region).is_err()||!month(business_month){return Err("STORAGE_REVENUE_REFERENCE_SCOPE_INVALID".into());}Ok(())
}
pub(crate) fn validate(v:&Value,country:&str,region:&str,business_month:&str)->Result<(),String>{
    validate_for_project(v,country,region,business_month,"UTILITY_SCALE")
}
pub(crate) fn validate_for_project(v:&Value,country:&str,region:&str,business_month:&str,project_type:&str)->Result<(),String>{
    scope(country,region,business_month)?;
    let commercial=project_type=="COMMERCIAL_INDUSTRIAL";
    if !matches!(project_type,"UTILITY_SCALE"|"COMMERCIAL_INDUSTRIAL"){return Err(invalid());}
    if commercial&&v["applicableFields"]!=serde_json::json!(["peakServicePriceCnyPerKwh"]){return Err(invalid());}
    if v.as_object().is_none_or(|o|o.len()!=if commercial{10}else{9})||v["contractVersion"]!=if commercial{"1.1.0"}else{"1.0.0"}||v["countryCode"]!=country
      ||v["regionObjectId"]!=region||v["actualRegionObjectId"]!=region||v["businessMonth"]!=business_month
      ||v["projectType"]!=project_type||!v["formalRevision"].as_u64().is_some_and(|n|n<=9_007_199_254_740_991){return Err(invalid());}
    match v["status"].as_str(){Some("MISSING"|"STOPPED"|"AMBIGUOUS")=>return if v.get("record")==Some(&Value::Null){Ok(())}else{Err(invalid())},Some("AVAILABLE")=>{},_=>return Err(invalid())}
    let row=&v["record"];let r=&row["release"];let d=&row["data"];
    if row.as_object().is_none_or(|o|o.len()!=2)||!r.is_object()||r["categoryCode"]!="STORAGE_REVENUE_REFERENCE"
      ||r["schemaVersion"]!="1.0.0"||r["scopeType"]!="GLOBAL"||r.get("ownerOemId")!=Some(&Value::Null)
      ||r["status"]!="PUBLISHED"||!r["version"].as_u64().is_some_and(|n|n>0&&n<=9_007_199_254_740_991){return Err(invalid());}
    for key in ["releaseId","objectId"]{if !r[key].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok()){return Err(invalid());}}
    if r["sourceRefs"].as_array().is_none_or(|rows|rows.is_empty()||rows.iter().any(|s|
      !s["sourceId"].as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok())
      ||!s["sourceTypeCode"].as_str().is_some_and(|s|!s.trim().is_empty())||!s["locator"].as_str().is_some_and(|s|!s.trim().is_empty()))){return Err(invalid());}
    let numeric=["capacityPriceCnyPerKwYear","peakReferenceDurationHours","leasePriceCnyPerKwhYear","peakServicePriceCnyPerKwh","frequencyMileagePriceCnyPerKw"];
    let rules=["frequencyPerformanceMode","leasedCapacityPaymentRule","peakServiceResourceRule","frequencyServiceResourceRule","peakServiceStackingRule","frequencyServiceStackingRule"];
    let other=["countryCode","regionObjectId","displayName","projectType","effectiveFromMonth","effectiveToMonthExclusive"];
    if d.as_object().is_none_or(|o|o.len()!=17||numeric.iter().chain(rules.iter()).chain(other.iter()).any(|key|!o.contains_key(*key)))
      ||d["countryCode"]!=country||d["regionObjectId"]!=region||d["projectType"]!="UTILITY_SCALE"
      ||!d["displayName"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=2000)
      ||!d["effectiveFromMonth"].as_str().is_some_and(|s|month(s)&&s<=business_month){return Err(invalid());}
    for value in [&d["effectiveToMonthExclusive"],&r["businessEndMonth"],&r["stoppedFromMonth"]]{
      if !value.is_null()&&!value.as_str().is_some_and(|s|month(s)&&s>business_month){return Err(invalid());}
    }
    for key in numeric{if !d[key].is_null()&&!decimal(&d[key]){return Err(invalid());}}
    if d["peakReferenceDurationHours"].as_str().is_some_and(|s|!s.bytes().any(|c|matches!(c,b'1'..=b'9'))){return Err(invalid());}
    for(key,allowed)in [
      ("frequencyPerformanceMode",&["NONE","SEPARATE","INCLUDED_IN_PRICE"][..]),
      ("leasedCapacityPaymentRule",&["ELIGIBLE","INELIGIBLE"][..]),
      ("peakServiceResourceRule",&["DEDICATED"][..]),("frequencyServiceResourceRule",&["DEDICATED"][..]),
      ("peakServiceStackingRule",&["ALLOWED","NOT_ALLOWED"][..]),("frequencyServiceStackingRule",&["ALLOWED","NOT_ALLOWED"][..])]{
      if !d[key].is_null()&&!d[key].as_str().is_some_and(|s|allowed.contains(&s)){return Err(invalid());}
    }Ok(())
}
#[tauri::command]
pub async fn read_storage_revenue_references(app:tauri::AppHandle,account_epoch:u64,country_code:String,region_object_id:String,business_month:String,project_type:Option<String>)->Result<Value,String>{
    scope(&country_code,&region_object_id,&business_month)?;
    let project_type=project_type.unwrap_or_else(||"UTILITY_SCALE".into());
    if !matches!(project_type.as_str(),"UTILITY_SCALE"|"COMMERCIAL_INDUSTRIAL"){return Err(invalid());}
    let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
    tauri::async_runtime::spawn_blocking(move||{
      let check=crate::working_draft::open_initialized_database(&path)?;
      app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().read_reference(&check,account_epoch,||{
        app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?
          .storage_revenue_references(&country_code,&region_object_id,&business_month,&project_type)
      })
    }).await.map_err(|_|"STORAGE_REVENUE_REFERENCE_TASK_FAILED")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn selection_is_bound_to_province_month_status_and_exact_schema() {
        let id="00000000-0000-4000-8000-000000000001";
        let missing=json!({"contractVersion":"1.0.0","countryCode":"CN","regionObjectId":id,
            "actualRegionObjectId":id,"businessMonth":"2026-10","projectType":"UTILITY_SCALE",
            "formalRevision":3,"status":"MISSING","record":null});
        assert!(validate(&missing,"CN",id,"2026-10").is_ok());
        assert!(validate(&missing,"CN",id,"2026-09").is_err());
        assert!(scope("CN","../other","2026-10").is_err());
        assert!(scope("CN",id,"2026-13").is_err());
        let mut wrong=missing.clone();wrong["status"]=json!("AVAILABLE");
        assert!(validate(&wrong,"CN",id,"2026-10").is_err());
        let mut wrong=missing.clone();wrong["status"]=json!("STOPPED");
        assert!(validate(&wrong,"CN",id,"2026-10").is_ok());
    }
}
