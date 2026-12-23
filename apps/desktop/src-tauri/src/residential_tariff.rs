use serde_json::Value;
use std::cmp::Ordering;

fn invalid() -> String { "RESIDENTIAL_RECORD_INVALID".into() }
fn decimal(value: &str) -> bool {
    let mut pieces = value.split('.');
    let integer = pieces.next().unwrap_or("");
    !integer.is_empty() && integer.bytes().all(|b| b.is_ascii_digit())
        && pieces.next().is_none_or(|f| !f.is_empty() && f.bytes().all(|b| b.is_ascii_digit()))
        && pieces.next().is_none()
}
fn compare(a: &str, b: &str) -> Ordering {
    let (ai, af) = a.split_once('.').unwrap_or((a, ""));
    let (bi, bf) = b.split_once('.').unwrap_or((b, ""));
    let ai = ai.trim_start_matches('0'); let bi = bi.trim_start_matches('0');
    ai.len().cmp(&bi.len()).then_with(|| ai.cmp(bi)).then_with(|| {
        let n = af.len().max(bf.len());
        af.bytes().chain(std::iter::repeat(b'0')).take(n)
            .cmp(bf.bytes().chain(std::iter::repeat(b'0')).take(n))
    })
}
pub fn valid_voltage(value: &str) -> bool { decimal(value) && compare(value, "1") == Ordering::Less }
fn month_day(value: &Value) -> bool {
    let Some(s) = value.as_str() else { return false; };
    let bytes = s.as_bytes();
    if bytes.len() != 5 || bytes[2] != b'-' || !bytes.iter().enumerate().all(|(i,b)| i == 2 || b.is_ascii_digit()) { return false; }
    let m = s[..2].parse::<usize>().unwrap_or(0); let d = s[3..].parse::<u32>().unwrap_or(0);
    (1..=12).contains(&m) && d > 0 && d <= [31,29,31,30,31,30,31,31,30,31,30,31][m-1]
}
fn record_validator()->Result<&'static jsonschema::Validator,String>{
    static VALIDATOR:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
    VALIDATOR.get_or_init(||{
    let schema: Value = serde_json::from_str(include_str!("../../../../contracts/retail-tou-tariff/v2/schema.json")).map_err(|e|e.to_string())?;
    let validator = jsonschema::options().with_draft(jsonschema::Draft::Draft202012)
        .should_validate_formats(true).build(&schema).map_err(|e|e.to_string())?;
        Ok(validator)
    }).as_ref().map_err(Clone::clone)
}
/// Validate public published v2 facts before SQLite installation and draft adoption.
pub fn validate_record(record: &Value) -> Result<(), String> {
    if record.get("projection").is_some() {crate::catalog_business::validate_record(record)?;}
    else if !record_validator()?.is_valid(record) { return Err(invalid()); }
    let r = &record["release"]; let d = &record["data"];
    let start = d["effectiveFromMonth"].as_str().ok_or_else(invalid)?;
    let end = d["effectiveToMonthExclusive"].as_str();
    let expected_end = end.map(|m| Value::String(format!("{m}-01T00:00:00Z"))).unwrap_or(Value::Null);
    if r["status"] != "PUBLISHED" || r["scopeType"] != "GLOBAL" || !r["ownerOemId"].is_null()
        || d.get("sourceNotes").is_some() || start < "2023-01" || end.is_some_and(|m| m <= start)
        || r["businessMonth"] != d["effectiveFromMonth"] || r["businessEndMonth"] != d["effectiveToMonthExclusive"]
        || !r["stoppedFromMonth"].is_null() || r["validFrom"] != format!("{start}-01T00:00:00Z") || r["validTo"] != expected_end
        || (d["countryCode"] == "CN" && d["currency"] != "CNY") || (d["countryCode"] == "VN" && d["currency"] != "VND")
        || d["energyUnit"] != format!("{}/kWh", d["currency"].as_str().ok_or_else(invalid)?) { return Err(invalid()); }
    if let Some(refs)=d.get("priceAreaReferences") {
        let refs=refs.as_array().ok_or_else(invalid)?;
        let first=refs.first().ok_or_else(invalid)?;let last=refs.last().ok_or_else(invalid)?;
        if first["priceAreaReleaseId"]!=d["priceAreaReleaseId"] || first["fromMonth"].as_str().ok_or_else(invalid)?>start
            || refs.iter().any(|r|r["toMonthExclusive"].as_str().is_some_and(|end|end<=r["fromMonth"].as_str().unwrap_or("")))
            || refs.windows(2).any(|w|w[0]["toMonthExclusive"]!=w[1]["fromMonth"])
            || last["toMonthExclusive"].as_str().is_some_and(|last_end|end.is_none_or(|end|last_end<end)) {return Err(invalid());}
    }
    if d["cycle"]["kind"] == "METERING_YEAR" && !d["cycle"]["anchorMonthDay"].is_null() && !month_day(&d["cycle"]["anchorMonthDay"]) { return Err(invalid()); }
    let mut ids = std::collections::HashSet::new();
    for season in d["seasons"].as_array().ok_or_else(invalid)? {
        if !ids.insert(season["seasonId"].as_str().ok_or_else(invalid)?) { return Err(invalid()); }
        let rule = &season["applicability"];
        if rule["kind"] == "MONTHS" {
            let months = rule["months"].as_array().ok_or_else(invalid)?;
            let unique: std::collections::HashSet<_> = months.iter().map(|v|v.as_u64()).collect();
            if unique.len() != months.len() { return Err(invalid()); }
        }
        if rule["kind"] == "DATE_RANGE" && (!month_day(&rule["startMonthDay"]) || !month_day(&rule["endMonthDayExclusive"]) || rule["startMonthDay"] == rule["endMonthDayExclusive"]) { return Err(invalid()); }
        for period in season["periods"].as_object().ok_or_else(invalid)?.values() {
            let mut intervals = period["intervals"].as_array().ok_or_else(invalid)?.iter().map(|v| (v["startMinute"].as_u64().unwrap_or(0),v["endMinute"].as_u64().unwrap_or(0))).collect::<Vec<_>>();
            intervals.sort_unstable();
            if intervals.iter().any(|(a,b)| a >= b) || intervals.windows(2).any(|w|w[0].1 > w[1].0) { return Err(invalid()); }
        }
        let tiers = season["tiers"].as_array().ok_or_else(invalid)?;
        // L1 < U1 <= L2 < U2; UNKNOWN is never passed to decimal comparison.
        let mut previous:Option<&str>=None;let mut strict=false;
        for (i,tier) in tiers.iter().enumerate() {
            if tier["upperInclusiveKwh"].is_null() && i!=tiers.len()-1 {return Err(invalid());}
            for (position,boundary) in [&tier["lowerExclusiveKwh"],&tier["upperInclusiveKwh"]].into_iter().enumerate(){
                strict |= position==1;
                let Some(boundary)=boundary.as_str() else {continue;};
                if boundary=="UNKNOWN" {continue;}
                if previous.is_some_and(|prev|compare(boundary,prev)==Ordering::Less || (strict&&compare(boundary,prev)==Ordering::Equal)){return Err(invalid());}
                previous=Some(boundary);strict=false;
            }
        }
    }
    Ok(())
}
/// Return exact immutable evidence for the explicit business month, never rewrite the record.
pub fn price_area_reference(record:&Value,month:&str)->Result<Value,String>{
    validate_record(record)?;
    let bytes=month.as_bytes();
    if bytes.len()!=7 || bytes[4]!=b'-' || !bytes.iter().enumerate().all(|(i,b)|i==4||b.is_ascii_digit())
        || !("01"..="12").contains(&&month[5..]) {return Err(invalid());}
    let d=&record["data"];
    if month<d["effectiveFromMonth"].as_str().ok_or_else(invalid)? || d["effectiveToMonthExclusive"].as_str().is_some_and(|end|month>=end){return Err(invalid());}
    if let Some(refs)=d.get("priceAreaReferences"){
        let selected:Vec<_>=refs.as_array().ok_or_else(invalid)?.iter().filter(|r|
            r["fromMonth"].as_str().is_some_and(|start|start<=month)&&r["toMonthExclusive"].as_str().is_none_or(|end|month<end)).collect();
        if selected.len()!=1{return Err(invalid());}return Ok(selected[0].clone());
    }
    Ok(serde_json::json!({"fromMonth":d["effectiveFromMonth"],"toMonthExclusive":d["effectiveToMonthExclusive"],"priceAreaReleaseId":d["priceAreaReleaseId"]}))
}
pub fn validate_selection(value: &Value) -> Result<(), String> {
    let meta = &value["residential"]; let record = &meta["record"];
    validate_record(record)?;
    let context = &value["selectionContext"]; let d = &value["data"];
    let month = context["month"].as_str().ok_or_else(invalid)?;
    if meta.as_object().is_none_or(|m|m.len()!=3+usize::from(m.contains_key("priceAreaReference"))+usize::from(m.contains_key("timeOfUse")) || m.keys().any(|k|!["record","formalRevision","voltageKv","priceAreaReference","timeOfUse"].contains(&k.as_str()))) || meta["formalRevision"].as_i64().is_none_or(|v|v<1)
        || meta.get("timeOfUse").is_some_and(|v|!v.is_boolean())
        || !valid_voltage(meta["voltageKv"].as_str().unwrap_or("")) || d != &record["data"]
        || context["countryCode"] != d["countryCode"] || context["sourcePriceAreaObjectId"] != d["priceAreaObjectId"]
        || context["targetPriceAreaObjectId"] != d["priceAreaObjectId"]
        || month < d["effectiveFromMonth"].as_str().ok_or_else(invalid)? || d["effectiveToMonthExclusive"].as_str().is_some_and(|end|month>=end)
        || ["objectId","releaseId","schemaVersion","categoryCode","scopeType","validFrom","validTo","sourceRefs"].iter().any(|key|value[*key]!=record["release"][*key]) { return Err(invalid()); }
    if let Some(mode)=meta.get("timeOfUse").and_then(Value::as_bool){
        let month_number=month.get(5..).and_then(|m|m.parse::<u64>().ok()).ok_or_else(invalid)?;
        let mut applicable=false;
        for season in d["seasons"].as_array().ok_or_else(invalid)? {
            let supports=season["tiers"].as_array().ok_or_else(invalid)?.iter().any(|tier|
                if mode {tier["prices"].as_object().is_some_and(|prices|prices.values().any(|f|f["status"]!="NOT_APPLICABLE"))}
                else {tier["allDayPrice"]["status"]!="NOT_APPLICABLE"});
            if !supports {continue;}
            match season["applicability"]["kind"].as_str() {
                Some("ALL_YEAR")=>applicable=true,
                Some("MONTHS")=>applicable|=season["applicability"]["months"].as_array().is_some_and(|months|months.iter().any(|m|m.as_u64()==Some(month_number))),
                _=>return Err(invalid()),
            }
        }
        if !applicable {return Err(invalid());}
    }
    let selected=price_area_reference(record,month)?;
    if (record["data"].get("priceAreaReferences").is_some() || meta.get("priceAreaReference").is_some()) && meta["priceAreaReference"]!=selected {return Err(invalid());}
    Ok(())
}
pub fn validate_overrides(value: &Value, selection: &Value) -> Result<(), String> {
    let error = || "RESIDENTIAL_OVERRIDES_INVALID".to_owned();
    if value.as_object().is_none_or(|m|m.len()!=2) || selection["residential"].is_null() || value["selectionReleaseId"] != selection["releaseId"] { return Err(error()); }
    let mut paths = std::collections::HashSet::new();
    for field in value["fields"].as_array().ok_or_else(error)? {
        let path = field["path"].as_str().ok_or_else(error)?;
        let parts: Vec<_> = path.split('/').collect();
        let index = |s: &str| !s.is_empty() && s.bytes().all(|b|b.is_ascii_digit()) && (s=="0" || !s.starts_with('0'));
        if field.as_object().is_none_or(|m|m.len()!=3) || !paths.insert(path) || !field["reason"].is_string()
            || !(parts.len()==5 || parts.len()==6) || parts[0]!="seasons" || !index(parts[1]) || parts[2]!="tiers" || !index(parts[3])
            || !((parts.len()==5 && parts[4]=="allDayPrice") || (parts.len()==6 && parts[4]=="prices" && ["PEAK","FLAT","VALLEY"].contains(&parts[5])))
            || selection["data"].pointer(&format!("/{path}")).is_none() { return Err(error()); }
        let fact = &field["value"];
        if fact.as_object().is_none_or(|m|m.len()!=2) || match fact["status"].as_str() {
            Some("KNOWN") => !fact["value"].as_str().is_some_and(decimal),
            Some("UNKNOWN" | "NOT_APPLICABLE") => !fact["value"].is_null(), _ => true,
        } { return Err(error()); }
    }
    Ok(())
}
#[cfg(test)]
pub(crate) fn test_record(index:usize)->serde_json::Value {
 use serde_json::json;
 let fixture:serde_json::Value=serde_json::from_str(include_str!("../../../../tests/fixtures/residential/review-samples.json")).unwrap();
 let mut data=fixture["records"][index].clone();data.as_object_mut().unwrap().remove("sourceNotes");
 let end=data["effectiveToMonthExclusive"].as_str().map(|m|format!("{m}-01T00:00:00Z"));
 json!({"release":{"contractVersion":"1.0.0","categoryCode":"RETAIL_TOU_TARIFF","schemaVersion":"2.0.0","objectId":"10000000-0000-4000-8000-000000000001","releaseId":format!("20000000-0000-4000-8000-{:012}",index+1),"version":1,"scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED","validFrom":format!("{}-01T00:00:00Z",data["effectiveFromMonth"].as_str().unwrap()),"validTo":end,"businessMonth":data["effectiveFromMonth"],"businessEndMonth":data["effectiveToMonthExclusive"],"stoppedFromMonth":null,"sourceRefs":[{"sourceId":"30000000-0000-4000-8000-000000000001","sourceTypeCode":"OFFICIAL","locator":"synthetic://residential-test"}],"createdAt":"2026-10-03T00:00:00Z","createdBy":"30000000-0000-4000-8000-000000000002","publishedAt":"2026-10-03T00:00:00Z","publishedBy":"30000000-0000-4000-8000-000000000002"},"data":data})
}
#[cfg(test)]
mod tests {
 use super::*;
 use serde_json::json;
 #[test]
 fn residential_native_validates_all_review_months_and_preserves_decimal_text(){
  for i in 0..6 {assert!(validate_record(&test_record(i)).is_ok());}
  let mut r=test_record(0);r["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"]=json!("0.0000");assert!(validate_record(&r).is_ok());
  assert_eq!(r["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"],"0.0000");
  assert!(!valid_voltage("1.000"));assert!(valid_voltage("0.999999999999999999999"));
 }
 #[test]
 fn residential_native_rejects_semantic_payload_corruption(){
  for (pointer,value) in [("/data/currency",json!("VND")),("/data/seasons/0/tiers/1/lowerExclusiveKwh",json!("1")),("/data/seasons/0/tiers/0/prices/FLAT/value",json!("0")),("/release/businessMonth",json!("2024-01")),("/data/seasons/0/periods/PEAK/intervals/0/endMinute",json!(1))] {
   let mut r=test_record(0);*r.pointer_mut(pointer).unwrap()=value;assert!(validate_record(&r).is_err(),"{pointer}");
  }
 }
}

#[cfg(test)]
mod geo_reference_tests {
 use super::*;
 use serde_json::json;
 fn example()->Value{serde_json::from_str(include_str!("../../../../tests/fixtures/residential/geo-reference-examples.json")).unwrap()}
 #[test]
 fn residential_reference_months_preserve_record_and_retained_history(){
  let fixture=example();let record=&fixture["record"];
  validate_record(record).unwrap();validate_record(&fixture["retainedRecord"]).unwrap();
  for sample in fixture["selections"].as_array().unwrap(){
   assert_eq!(price_area_reference(record,sample["businessMonth"].as_str().unwrap()).unwrap(),sample["priceAreaReference"]);
  }
  assert!(price_area_reference(&fixture["retainedRecord"],"2024-01").is_err());
  let mut old=record.clone();old["data"].as_object_mut().unwrap().remove("priceAreaReferences");
  assert_eq!(price_area_reference(&old,"2025-01").unwrap(),json!({"fromMonth":"2023-01","toMonthExclusive":null,"priceAreaReleaseId":old["data"]["priceAreaReleaseId"]}));
 }
 #[test]
 fn residential_reference_rejects_discontinuous_or_wrong_anchor_evidence(){
  for (pointer,value) in [("/data/priceAreaReferences",Value::Null),("/data/priceAreaReferences",json!([])),
   ("/data/priceAreaReferences/1/fromMonth",json!("2025-02")),("/data/priceAreaReferences/1/fromMonth",json!("2024-12")),
   ("/data/priceAreaReferences/1/toMonthExclusive",json!("2024-01")),("/data/priceAreaReferences/0/toMonthExclusive",Value::Null),
   ("/data/priceAreaReferences/0/fromMonth",json!("2023-02")),("/data/priceAreaReferences/1/toMonthExclusive",json!("2026-01")),
   ("/data/priceAreaReleaseId",json!("00000000-0000-4000-8000-000000000122"))]{
   let mut record=example()["record"].clone();*record.pointer_mut(pointer).unwrap()=value;
   assert!(validate_record(&record).is_err(),"{pointer}");
  }
 }
 #[test]
 fn residential_selection_requires_exact_month_reference_and_accepts_user_file(){
  let mut record=example()["record"].clone();record["data"]["provenance"]=json!({"kind":"USER_FILE","recordId":"upload","version":"1","fileSha256":"a".repeat(64),"fieldPaths":{"price":"Sheet1!A1"}});
  validate_record(&record).unwrap();let r=&record["release"];let area=&record["data"]["priceAreaObjectId"];
  let mut selection=json!({"objectId":r["objectId"],"releaseId":r["releaseId"],"schemaVersion":r["schemaVersion"],"categoryCode":r["categoryCode"],"scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"data":record["data"],
   "selectionContext":{"countryCode":"CN","month":"2025-01","sourcePriceAreaObjectId":area,"targetPriceAreaObjectId":area},
   "residential":{"record":record,"formalRevision":7,"voltageKv":"0.220","priceAreaReference":example()["selections"][1]["priceAreaReference"]}});
  validate_selection(&selection).unwrap();
  selection["residential"]["priceAreaReference"]=example()["selections"][0]["priceAreaReference"].clone();assert!(validate_selection(&selection).is_err());
  selection["residential"].as_object_mut().unwrap().remove("priceAreaReference");assert!(validate_selection(&selection).is_err());
 }
}

#[cfg(test)]
pub(crate) fn test_incomplete_record(index:usize)->Value {
 let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/residential/incomplete-facts-examples.json")).unwrap();
 let mut record=test_record(0);let mut data=fixture["examples"][index]["data"].clone();data.as_object_mut().unwrap().remove("sourceNotes");
 record["release"]["businessMonth"]=data["effectiveFromMonth"].clone();record["release"]["businessEndMonth"]=data["effectiveToMonthExclusive"].clone();
 record["release"]["validFrom"]=serde_json::json!(format!("{}-01T00:00:00Z",data["effectiveFromMonth"].as_str().unwrap()));record["release"]["validTo"]=Value::Null;
 record["data"]=data;record
}
#[cfg(test)]
mod incomplete_tests {
 use super::*;
 use serde_json::json;
 #[test]
 fn residential_incomplete_facts_preserve_unknown_and_known_unbounded(){
  for i in 0..2 {let record=test_incomplete_record(i);let before=record.clone();validate_record(&record).unwrap();assert_eq!(record,before);}
 }
 #[test]
 fn residential_incomplete_endpoints_keep_known_inequalities_across_unknown_tiers(){
  for (bounds,valid) in [
   (json!([["0","100"],["UNKNOWN","UNKNOWN"],["200",null]]),true),
   (json!([["0","100"],["UNKNOWN","UNKNOWN"],["99",null]]),false),
   (json!([["0","100"],["UNKNOWN","UNKNOWN"],["100",null]]),false),
   (json!([["0","100"],["100","UNKNOWN"],["UNKNOWN",null]]),true),
   (json!([["0","UNKNOWN"],["UNKNOWN","0"]]),false),
   (json!([["UNKNOWN","100"],["50","UNKNOWN"]]),false),
   (json!([["UNKNOWN",null],["UNKNOWN","UNKNOWN"]]),false),
   (json!([["UNKNOWN","UNKNOWN"],["UNKNOWN","UNKNOWN"],["UNKNOWN","UNKNOWN"]]),true),
   (json!([["0.0000","0.000000000000000001"],["0.000000000000000001",null]]),true)] {
    let mut record=test_incomplete_record(0);let base=record["data"]["seasons"][0]["tiers"][0].clone();
    record["data"]["seasons"][0]["tiers"]=Value::Array(bounds.as_array().unwrap().iter().map(|b|{let mut tier=base.clone();tier["lowerExclusiveKwh"]=b[0].clone();tier["upperInclusiveKwh"]=b[1].clone();tier}).collect());
    assert_eq!(validate_record(&record).is_ok(),valid,"{bounds}");
  }
 }
}

#[cfg(test)]
mod compiled_validator_tests {
 use super::*;
 #[test]
 fn residential_compiled_validator_is_reused_and_still_checks_each_record(){
  let first=record_validator().unwrap();let second=record_validator().unwrap();assert!(std::ptr::eq(first,second));
  validate_record(&test_incomplete_record(0)).unwrap();
  let mut invalid=test_incomplete_record(0);invalid["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"]=serde_json::json!(0);
  assert!(validate_record(&invalid).is_err());validate_record(&test_record(0)).unwrap();
 }
}

#[cfg(test)]
mod automatic_mode_tests {
 use super::*;
 use serde_json::json;
 #[test]
 fn residential_mode_must_match_source_month_and_legacy_remains_valid(){
  let mut record=test_record(0);
  for tier in record["data"]["seasons"][0]["tiers"].as_array_mut().unwrap(){
   for price in tier["prices"].as_object_mut().unwrap().values_mut(){*price=json!({"status":"NOT_APPLICABLE","value":null});}
  }
  let r=&record["release"];let d=&record["data"];
  let mut selection=json!({"objectId":r["objectId"],"releaseId":r["releaseId"],"schemaVersion":r["schemaVersion"],"categoryCode":r["categoryCode"],"scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"data":d,"selectionContext":{"countryCode":d["countryCode"],"month":d["effectiveFromMonth"],"sourcePriceAreaObjectId":d["priceAreaObjectId"],"targetPriceAreaObjectId":d["priceAreaObjectId"]},"residential":{"record":record,"formalRevision":7,"voltageKv":"0.22"}});
  validate_selection(&selection).unwrap();
  selection["residential"]["timeOfUse"]=json!(false);validate_selection(&selection).unwrap();
  selection["residential"]["timeOfUse"]=json!(true);assert!(validate_selection(&selection).is_err());
 }
 #[test]
 fn residential_explicit_mode_roundtrips_without_changing_legacy_records(){
  let record=test_record(0);let r=&record["release"];let d=&record["data"];
  let mut selection=json!({"objectId":r["objectId"],"releaseId":r["releaseId"],"schemaVersion":r["schemaVersion"],"categoryCode":r["categoryCode"],"scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"data":d,"selectionContext":{"countryCode":d["countryCode"],"month":d["effectiveFromMonth"],"sourcePriceAreaObjectId":d["priceAreaObjectId"],"targetPriceAreaObjectId":d["priceAreaObjectId"]},"residential":{"record":record,"formalRevision":7,"voltageKv":"0.22"}});
  validate_selection(&selection).unwrap();
  for mode in [false,true]{selection["residential"]["timeOfUse"]=json!(mode);validate_selection(&selection).unwrap();}
  selection["residential"]["timeOfUse"]=json!("true");assert!(validate_selection(&selection).is_err());
 }
}
