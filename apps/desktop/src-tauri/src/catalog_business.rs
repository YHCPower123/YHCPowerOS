//! The shared business projection is validated as-is; never rebuild legacy provenance.
use serde_json::Value;
use sha2::{Digest,Sha256};
pub const SCHEMA:&str=include_str!("../../../../contracts/catalog/data-distribution/business-1/schema.json");
pub fn validate_record(value:&Value)->Result<(),String>{
 static VALIDATOR:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 let validator=VALIDATOR.get_or_init(||{
  let mut schema:Value=serde_json::from_str(SCHEMA).map_err(|e|e.to_string())?;
  schema.as_object_mut().unwrap().remove("oneOf");schema["$ref"]=Value::String("#/$defs/record".into());
  jsonschema::options().with_draft(jsonschema::Draft::Draft202012).should_validate_formats(true).build(&schema).map_err(|e|e.to_string())
 }).as_ref().map_err(Clone::clone)?;
 if validator.is_valid(value){Ok(())}else{Err("CATALOG_BUSINESS_RECORD_INVALID".into())}
}
pub fn validate_selection(value:&Value)->Result<(),String>{
 let Some(b)=value.get("business") else{return Ok(())};
 let record=&b["record"];validate_record(record)?;
 if b.as_object().is_none_or(|m|m.len()!=3||!m.keys().all(|k|["projection","formalRevision","record"].contains(&k.as_str())))
  ||b["projection"]!="business-1"||b["formalRevision"].as_i64().is_none_or(|r|r<1)
  ||value["data"]!=record["data"]||["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"].iter().any(|k|value[*k]!=record["release"][*k])
  ||value["contentHash"].as_str()!=Some(format!("{:x}",Sha256::digest(serde_json::to_vec(&record["data"]).map_err(|e|e.to_string())?)).as_str())
  ||(value.get("residential").is_some()&&(value["residential"]["record"]!=*record||value["residential"]["formalRevision"]!=b["formalRevision"]))
 {return Err("DRAFT_BUSINESS_SELECTION_INVALID".into());}Ok(())
}
