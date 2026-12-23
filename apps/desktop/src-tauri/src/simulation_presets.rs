//! Read-only platform preset replica. No personal/project writes or calculation.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::collections::BTreeSet;

const SAFE:i64=9_007_199_254_740_991;
const CABLE:&str="CABLE_LOSS_PROFILE";
const PV:&str="PV_FORMAL_DEFAULTS";
const COUPLED:&str="COUPLED_SIMULATION_PROFILE";
#[cfg(test)]mod charging_recovery_source_tests{
 use super::*;
 #[test]
 #[ignore="explicit protected charging assembly and read-only local catalog; never writes project data"]
 fn charging_real_physical_source_projection_keeps_all_other_admission_checks_exact(){
  let data:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_CHARGING_REAL_ASSEMBLY").expect("explicit charging assembly required")).unwrap()).unwrap();
  let db=Connection::open_with_flags(std::env::var("YHC_CHARGING_READONLY_DB").expect("explicit read-only catalog required"),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
  let request=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":data["request"]["requestId"],"payload":data["request"]});
  assert_eq!(verify_bound_releases(&db,&request).unwrap(),"CN");
  for(pointer,value)in [("/payload/models/0/input/sources/defaults/revision",json!(999)),("/payload/models/0/input/sources/defaults/defaults/strategy",json!("LOW_PRICE_FIRST")),("/payload/models/0/input/sources/products/0/configurationVersion",json!("TAMPERED"))]{let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(verify_bound_releases(&db,&bad).is_err(),"{pointer}");}
  let mut wrong=request;wrong["payload"]["models"][0]["input"]["sources"]["defaults"]["defaults"]["economicProfiles"]=json!({});assert!(verify_bound_releases(&db,&wrong).is_err());
  println!("REAL_CHARGING_SOURCE: physical projection admitted; revision/physical/product tampering rejected; databaseWrite=false");
 }
}
const COUPLED_FIELDS:&[&str]=&["operatingYears","discountRate","sourceAllocation","financeMethodVersion","cashTurnoverDays","receivableTurnoverDays","inventoryTurnoverDays","payableTurnoverDays","workingCapitalDaysPerYear"];
const CABLE_FIELDS:&[&str]=&["currentKind","phase","connectionClass","operatingVoltageV","referenceInputKw","referenceCurrentMode","referenceCurrentA","powerFactor","material","sectionMm2","resistanceOhmPerKm","resistanceBasis","parallelCount","oneWayLengthM","productReferences"];
const PV_FIELDS:&[&str]=&["baselineEfficiencyRatio","baselineDcProfileReleaseId","baselineAcProfileReleaseId","baselineDcLossRatio","baselineAcLossRatio","includedCableSegments","installationType","tiltStrategy","tiltDeg","azimuthDeg","groundAlbedoRatio","referenceIrradianceKwPerM2","dcAcRatio","firstYearLidRatio","baselineIncludesFirstYearLid","inverterClippingRule"];
fn invalid()->String{"SIMULATION_PRESETS_RESPONSE_INVALID".into()}
fn storage()->String{"SIMULATION_PRESETS_LOCAL_STORAGE_FAILED".into()}
fn keys(value:&Value,names:&[&str])->bool{value.as_object().is_some_and(|v|v.len()==names.len()&&names.iter().all(|n|v.contains_key(*n)))}
fn text(value:&Value,max:usize)->bool{value.as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=max)}
fn identity(value:&Value)->bool{value.as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok_and(|v|v.to_string()==s))}
fn hash(value:&Value)->bool{value.as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))}
fn digest(value:&Value)->Result<String,String>{Ok(format!("{:x}",Sha256::digest(serde_json::to_vec(value).map_err(|_|invalid())?)))}
fn project_valid(value:&str)->bool{matches!(value,"RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE")}
pub(crate) fn scope(country:&str,category:&str,project:Option<&str>)->Result<(),String>{
 if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase())||!matches!(category,CABLE|PV|COUPLED)||project.is_some_and(|p|!project_valid(p)){return Err(invalid());}Ok(())
}
// This bounds the owner's raw source/derived transport representation, not UI/business precision.
fn decimal(value:&Value,signed:bool)->bool{
 value.as_str().is_some_and(|raw|{let s=if signed{raw.strip_prefix('-').unwrap_or(raw)}else{raw};let parts=s.split('.').collect::<Vec<_>>();
  parts.len()<=2&&!parts[0].is_empty()&&parts[0].len()<=30&&(parts[0].len()==1||!parts[0].starts_with('0'))&&parts[0].bytes().all(|b|b.is_ascii_digit())
  &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=12&&parts[1].bytes().all(|b|b.is_ascii_digit()))})
}
fn positive(value:&Value)->bool{decimal(value,false)&&value.as_str().unwrap().bytes().any(|b|(b'1'..=b'9').contains(&b))}
fn compare(value:&Value,bound:&str)->std::cmp::Ordering{
 let split=|s:&str|{let (w,f)=s.split_once('.').unwrap_or((s,""));(w.to_owned(),format!("{f:0<12}"))};
 let (a,b)=(split(value.as_str().unwrap()),split(bound));a.0.len().cmp(&b.0.len()).then(a.0.cmp(&b.0)).then(a.1.cmp(&b.1))
}
fn ratio(value:&Value,positive_required:bool,exclusive_one:bool)->bool{
 decimal(value,false)&&(!positive_required||positive(value))&&if exclusive_one{compare(value,"1").is_lt()}else{!compare(value,"1").is_gt()}
}
pub(crate) fn valid_coupled_ratio(value:&Value)->bool{ratio(value,false,false)}
fn reference_loss(value:&Value)->bool{
 ratio(value,false,true)&&value.as_str().unwrap().split_once('.').is_none_or(|(_,f)|f.len()<=6)
}
fn parameters(value:&Value,category:&str,version:&str)->Result<(),String>{
 if category==COUPLED {
  if version!="1.0.0"||!keys(value,COUPLED_FIELDS)||value["operatingYears"].as_i64().is_none_or(|n|!(1..=SAFE).contains(&n))
   ||!ratio(&value["discountRate"],false,false)||!matches!(value["sourceAllocation"].as_str(),Some("WIND_FIRST"|"PV_FIRST"|"BALANCED"))
   ||value["financeMethodVersion"]!="MODEL_FINANCIAL_STATEMENTS_V1"{return Err(invalid());}
  for key in ["cashTurnoverDays","receivableTurnoverDays","inventoryTurnoverDays","payableTurnoverDays","workingCapitalDaysPerYear"]{
   if !value[key].is_null()&&(!decimal(&value[key],false)||key=="workingCapitalDaysPerYear"&&!positive(&value[key])){return Err(invalid());}
  }
  return Ok(());
 }
 let lifetime=category==PV&&matches!(version,"1.1.0"|"1.2.0");
 let fields=if category==CABLE{CABLE_FIELDS.to_vec()}else{let mut names=PV_FIELDS.to_vec();if lifetime{names.extend(["annualDegradationRatio","confidenceRatio"]);}if version=="1.2.0"{names.push("operatingYears");}names};
 if !keys(value,&fields){return Err(invalid());}
 if version=="1.2.0"&&value["operatingYears"].as_i64().is_none_or(|n|!(1..=SAFE).contains(&n)){return Err(invalid());}
 if category==CABLE{
  for key in ["operatingVoltageV","referenceInputKw","sectionMm2","resistanceOhmPerKm","oneWayLengthM"]{if !decimal(&value[key],false){return Err(invalid());}}
  if !positive(&value["operatingVoltageV"])||!positive(&value["sectionMm2"])||!text(&value["material"],1000)||!text(&value["resistanceBasis"],1000)
   ||value["parallelCount"].as_i64().is_none_or(|n|n<=0){return Err(invalid());}
  if !value["referenceCurrentA"].is_null()&&!decimal(&value["referenceCurrentA"],false){return Err(invalid());}
  match value["referenceCurrentMode"].as_str(){Some("POWER_DERIVED")=>{},Some("DIRECT")=>if value["referenceCurrentA"].is_null(){return Err(invalid());},_=>return Err(invalid())}
  match value["currentKind"].as_str(){
   Some("DC")=>if value["phase"]!="DC"||!value["powerFactor"].is_null()||!value["connectionClass"].is_null(){return Err(invalid());},
   Some("AC")=>{
    if !matches!(value["phase"].as_str(),Some("SINGLE_PHASE"|"THREE_PHASE_BALANCED"))||!ratio(&value["powerFactor"],true,false){return Err(invalid());}
    let voltage=&value["operatingVoltageV"];
    if !match value["connectionClass"].as_str(){Some("LOW_VOLTAGE")=>compare(voltage,"1000").is_lt(),Some("KV_10")=>compare(voltage,"10000").is_eq(),Some("KV_35_110")=>!compare(voltage,"35000").is_lt()&&!compare(voltage,"110000").is_gt(),_=>false}{return Err(invalid());}
   },_=>return Err(invalid())
  }
  let products=value["productReferences"].as_array().filter(|v|!v.is_empty()).ok_or_else(invalid)?;
  for product in products{if !keys(product,&["productId","configurationVersion","parameters"])||!text(&product["productId"],1000)||!text(&product["configurationVersion"],1000)
    ||product["parameters"].as_object().is_none_or(|p|p.values().any(|v|!v.is_null()&&!v.is_string()&&!v.is_i64()&&!v.is_u64())){return Err(invalid());}}
 }else{
  if !ratio(&value["baselineEfficiencyRatio"],true,false)||value["baselineIncludesFirstYearLid"]!=true||value["inverterClippingRule"]!="PRODUCT_LIMIT"{return Err(invalid());}
  if !positive(&value["referenceIrradianceKwPerM2"])||!value["dcAcRatio"].is_null()&&!positive(&value["dcAcRatio"]){return Err(invalid());}
  if !text(&value["installationType"],1000)||!matches!(value["tiltStrategy"].as_str(),Some("EXPLICIT"|"RESOURCE_REFERENCE")){return Err(invalid());}
  if value["tiltDeg"].is_null(){if value["tiltStrategy"]=="EXPLICIT"{return Err(invalid());}}
  else if !decimal(&value["tiltDeg"],false)||compare(&value["tiltDeg"],"180").is_gt(){return Err(invalid());}
  if !ratio(&value["groundAlbedoRatio"],false,false)||!decimal(&value["azimuthDeg"],true){return Err(invalid());}
  let azimuth=json!(value["azimuthDeg"].as_str().unwrap().trim_start_matches('-'));if compare(&azimuth,"180").is_gt(){return Err(invalid());}
  if !value["firstYearLidRatio"].is_null()&&!ratio(&value["firstYearLidRatio"],false,false){return Err(invalid());}
  if lifetime&&(!ratio(&value["firstYearLidRatio"],false,true)||!ratio(&value["annualDegradationRatio"],false,true)||!ratio(&value["confidenceRatio"],false,false)){return Err(invalid());}
  let segments=value["includedCableSegments"].as_array().ok_or_else(invalid)?;let mut seen=BTreeSet::new();
  for segment in segments{let s=segment.as_str().ok_or_else(invalid)?;if !matches!(s,"DC"|"AC")||!seen.insert(s){return Err(invalid());}}
  for (segment,prefix) in [("DC","baselineDc"),("AC","baselineAc")]{
   let id=&value[format!("{prefix}ProfileReleaseId")];let loss=&value[format!("{prefix}LossRatio")];
   if !id.is_null()&&!identity(id)||!loss.is_null()&&!reference_loss(loss)||seen.contains(segment)&&(id.is_null()||loss.is_null()){return Err(invalid());}
  }
 }Ok(())
}
pub(crate) fn validate_record(country:&str,category:&str,value:&Value,history:bool)->Result<(),String>{
 scope(country,category,None)?;
 let names=["objectId","releaseId","version","countryCode","category","presetKey","status","configuration","contentSha256","updatedBy"];
 let record=value.as_object().ok_or_else(invalid)?;
 if names.iter().any(|key|!record.contains_key(*key))||record.keys().any(|key|!names.contains(&key.as_str())&&key!="publishedBy")
  ||value["countryCode"]!=country||value["category"]!=category||!identity(&value["objectId"])||!identity(&value["releaseId"])||!identity(&value["updatedBy"])
  ||record.contains_key("publishedBy")&&!identity(&value["publishedBy"])||!text(&value["presetKey"],160)
  ||value["version"].as_i64().is_none_or(|v|!(1..=SAFE).contains(&v))||!hash(&value["contentSha256"])
  ||value["status"]!="PUBLISHED"&&(!history||value["status"]!="INACTIVE"){return Err(invalid());}
 let body=&value["configuration"];
 if !keys(body,&["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"])
  ||body["countryCode"]!=country||body["category"]!=category||body["presetKey"]!=value["presetKey"]||!text(&body["name"],1000)
  ||!(body["contractVersion"]=="1.0.0"||category==PV&&matches!(body["contractVersion"].as_str(),Some("1.1.0"|"1.2.0")))||body["methodVersion"]!=match category{CABLE=>"CABLE_LOSS_REFERENCE_V1",PV=>"PV_FORMAL_FIRST_YEAR_V1",COUPLED=>"COUPLED_FORMAL_FIRST_YEAR_V1",_=>return Err(invalid())}{return Err(invalid());}
 let types=body["projectTypes"].as_array().filter(|v|!v.is_empty()&&v.len()<=3).ok_or_else(invalid)?;let mut seen=BTreeSet::new();
 for v in types{let p=v.as_str().filter(|v|project_valid(v)).ok_or_else(invalid)?;if !seen.insert(p){return Err(invalid());}}
 let sources=body["sourceRefs"].as_array().filter(|v|!v.is_empty()).ok_or_else(invalid)?;
 for s in sources{
  if !keys(s,&["sourceId","sourceTypeCode","locator","version","sha256"])||!identity(&s["sourceId"])||!text(&s["locator"],usize::MAX)
   ||!s["version"].is_null()&&!text(&s["version"],usize::MAX)||!s["sha256"].is_null()&&!hash(&s["sha256"]){return Err(invalid());}
  let kind=s["sourceTypeCode"].as_str().ok_or_else(invalid)?;
  if !(2..=64).contains(&kind.len())||!kind.as_bytes()[0].is_ascii_uppercase()||!kind.bytes().all(|b|b.is_ascii_uppercase()||b.is_ascii_digit()||b==b'_'){return Err(invalid());}
 }
 parameters(&body["parameters"],category,body["contractVersion"].as_str().ok_or_else(invalid)?)?;
 if value["contentSha256"]!=digest(body)?{return Err("SIMULATION_PRESETS_DIGEST_MISMATCH".into());}Ok(())
}
pub(crate) fn validate_snapshot(country:&str,category:&str,project:&str,value:&Value)->Result<(),String>{
 scope(country,category,Some(project))?;
 if !keys(value,&["countryCode","category","projectType","revision","status","items"])||value["countryCode"]!=country||value["category"]!=category||value["projectType"]!=project
  ||value["revision"].as_i64().is_none_or(|v|!(0..=SAFE).contains(&v))||!matches!(value["status"].as_str(),Some("PUBLISHED"|"MISSING"|"STOPPED"))
  ||serde_json::to_vec(value).map_err(|_|invalid())?.len()>8*1024*1024{return Err(invalid());}
 let rows=value["items"].as_array().filter(|v|v.len()<=10000).ok_or_else(invalid)?;
 if (value["status"]=="PUBLISHED")!=!rows.is_empty(){return Err(invalid());}
 let mut keys=BTreeSet::new();let mut ids=BTreeSet::new();
 for row in rows{validate_record(country,category,row,false)?;if !keys.insert(row["presetKey"].as_str().unwrap())||!ids.insert(row["releaseId"].as_str().unwrap())
   ||!row["configuration"]["projectTypes"].as_array().unwrap().iter().any(|v|v==project){return Err(invalid());}}
 Ok(())
}

pub(crate) fn head(db:&Connection,country:&str,category:&str,project:&str)->Result<Option<Value>,String>{
 scope(country,category,Some(project))?;
 let row=db.query_row("SELECT revision,status,release_ids_json,snapshot_sha256 FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code=?2 AND project_type=?3",
  params![country,category,project],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))).optional().map_err(|_|storage())?;
 row.map(|(revision,status,ids,sha)|{
  let ids:Value=serde_json::from_str(&ids).map_err(|_|storage())?;
  let list=ids.as_array().ok_or_else(storage)?;let mut seen=BTreeSet::new();
  if !(0..=SAFE).contains(&revision)||!matches!(status.as_str(),"PUBLISHED"|"MISSING"|"STOPPED")||!hash(&json!(sha))
   ||(status=="PUBLISHED")!=!list.is_empty()||list.iter().any(|id|!identity(id)||!seen.insert(id.as_str().unwrap())){return Err(storage());}
  Ok(json!({"countryCode":country,"category":category,"projectType":project,"revision":revision,"status":status,"releaseIds":ids,"snapshotSha256":sha}))
 }).transpose()
}

pub(crate) fn read_release(db:&Connection,country:&str,category:&str,release:&str)->Result<Value,String>{
 scope(country,category,None)?;if !identity(&json!(release)){return Err(invalid());}
 let row=db.query_row("SELECT record_json,content_sha256,preset_key,object_id,version FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND release_id=?3",
  params![country,category,release],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,i64>(4)?))).optional().map_err(|_|storage())?
  .ok_or_else(||"SIMULATION_PRESETS_RELEASE_NOT_INSTALLED".to_owned())?;
 let value:Value=serde_json::from_str(&row.0).map_err(|_|storage())?;
 validate_record(country,category,&value,true)?;
 if value["releaseId"]!=release||value["contentSha256"]!=row.1||value["presetKey"]!=row.2||value["objectId"]!=row.3||value["version"]!=row.4{return Err(storage());}
 Ok(value)
}

// Bind the UI's immutable records to this installed replica before starting a
// fixed local calculation. Overrides stay explicit and never alter the record.
fn verify_wind_site(e:&Value,profile:&Value,regional:&Value,overrides:&Value)->Result<(),String>{
 let bad=||"WIND_FORMAL_SOURCE_MISMATCH".to_owned();
 if !overrides.is_null(){
  let fields=overrides.as_object().ok_or_else(bad)?;
  for (key,value) in fields {
   if !matches!(key.as_str(),"hubHeightM"|"regionalCoefficient"){return Err(bad());}
   let raw=value.as_str().ok_or_else(bad)?;let parts=raw.split('.').collect::<Vec<_>>();
   if parts.len()>2||parts[0].is_empty()||parts[0].len()>24||(parts[0].len()>1&&parts[0].starts_with('0'))
    ||!parts[0].bytes().all(|b|b.is_ascii_digit())
    ||parts.len()==2&&(parts[1].is_empty()||parts[1].len()>24||!parts[1].bytes().all(|b|b.is_ascii_digit())){return Err(bad());}
   if key=="hubHeightM"&&!raw.bytes().any(|b|(b'1'..=b'9').contains(&b)){return Err(bad());}
  }
 }
 let height=overrides.get("hubHeightM").unwrap_or(&profile["hubHeightM"]);
 let coefficient=overrides.get("regionalCoefficient").unwrap_or(&regional["calculationCoefficient"]);
 if e["hubHeightM"]!=*height||e["regionalCoefficient"]!=*coefficient{return Err(bad());}
 let raw=height.as_str().ok_or_else(bad)?;let (whole,fraction)=raw.split_once('.').unwrap_or((raw,""));
 let above_ten=whole.len()>2||whole.len()==2&&(whole>"10"||whole=="10"&&fraction.bytes().any(|b|(b'1'..=b'9').contains(&b)));
 if e["influenceFactor"]!=if above_ten{profile["influenceFactor"].clone()}else{Value::Null}{return Err(bad());}
 Ok(())
}

// Called only after the project run token has been verified by the native command.
pub(crate) fn verify_bound_project_releases(db:&Connection,request:&Value)->Result<String,String>{
 verify_bound_releases_with_history(db,request,true)
}

pub(crate) fn verify_bound_releases(db:&Connection,request:&Value)->Result<String,String>{
 verify_bound_releases_with_history(db,request,false)
}

fn verify_bound_releases_with_history(db:&Connection,request:&Value,project_history:bool)->Result<String,String>{
 crate::formal_runtime::validate_envelope(request)?;let p=&request["payload"];
 if request["operation"]=="MODEL_FINANCIAL_STATEMENTS_V1"{
  // New TOOL-only derived-ledger evaluator. Its closed run/ledger identity is
  // validated above; it contains no product/default/weather release to install
  // or reinterpret as a legacy PV payload. Outer catalog authorization remains.
  return p["context"]["countryCode"].as_str().map(str::to_owned).ok_or_else(invalid);
 }
 if request["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"{
  let bad=||"COUPLED_FORMAL_SOURCE_MISMATCH".to_owned();
  let country=p["context"]["countryCode"].as_str().ok_or_else(bad)?;
  let project=p["context"]["projectType"].as_str().ok_or_else(bad)?;
  if project_history {
   // The current head may advance; it must not reinterpret an adopted project release.
   validate_record(country,COUPLED,&p["profile"],true)?;
   if p["profile"]["configuration"]["projectTypes"].as_array().is_none_or(|types|!types.contains(&json!(project))){return Err(bad());}
   let mut installed=read_release(db,country,COUPLED,p["profile"]["releaseId"].as_str().ok_or_else(bad)?)?;
   let mut given=p["profile"].clone();
   installed.as_object_mut().ok_or_else(bad)?.remove("status");given.as_object_mut().ok_or_else(bad)?.remove("status");
   if installed!=given{return Err(bad());}
  } else {
   let current=read_current(db,country,COUPLED,project)?;
   let rows=current["items"].as_array().ok_or_else(bad)?;
   if current["status"]!="PUBLISHED"||rows.len()!=1||rows[0]!=p["profile"]{return Err(bad());}
  }
  for model in p["models"].as_array().ok_or_else(bad)?{
   let child=crate::formal_runtime::coupled_child_request(model)?;
   if verify_bound_releases(db,&child)?!=country{return Err(bad());}
  }
  return Ok(country.to_owned());
 }
 let check=|country:&str,category:&str,row:&Value|->Result<(),String>{
  validate_record(country,category,row,true)?;
  let mut installed=read_release(db,country,category,row["releaseId"].as_str().unwrap())?;let mut given=row.clone();
  installed.as_object_mut().unwrap().remove("status");given.as_object_mut().unwrap().remove("status");
  if installed!=given{return Err("SIMULATION_PRESETS_RELEASE_CONFLICT".into());}Ok(())
 };
 let country=if request["operation"]=="CABLE_LOSS_REFERENCE_V1"{
  let country=p["profile"]["countryCode"].as_str().ok_or_else(invalid)?;
  check(country,CABLE,&p["profile"])?;country
 }else if request["operation"]=="WIND_FORMAL_FIRST_YEAR_V1"{
  let country=p["context"]["countryCode"].as_str().ok_or_else(invalid)?;
  let s=&p["sources"];let bad=||"WIND_FORMAL_SOURCE_MISMATCH".to_owned();
  if !keys(s,&["defaults","parameters","profileId","location","weather","product"])
   &&!(keys(s,&["defaults","parameters","profileId","location","weather","product","overrides"])&&s["overrides"].is_object()){return Err(bad());}
  let mut defaults=crate::simulation_preview_defaults::read(db,"WIND")?;
  // The frontend binds the physical projection, not the independent economic
  // profiles. Keep every other source field and the current revision exact.
  if let Some(fields)=defaults.get_mut("defaults").and_then(Value::as_object_mut){fields.remove("economicProfiles");}
  if defaults.is_null()||defaults!=s["defaults"]{return Err(bad());}
  let product_id=s["product"]["productId"].as_str().ok_or_else(bad)?;
  let product=crate::product_catalog::read(db,"PLATFORM","LOCAL",product_id)?;
  if product!=s["product"]||product["status"]!="PUBLISHED"||product["draft"]["category"]!="WIND"{return Err(bad());}
  let location=&s["location"];if !keys(location,&["provinceObjectId","cityObjectId","countyObjectId"]){return Err(bad());}
  let regions=["provinceObjectId","cityObjectId","countyObjectId"].iter().filter_map(|key|location[key].as_str().map(str::to_owned)).collect::<Vec<_>>();
  let rows=crate::wind_parameters::query(db,country,product_id,&regions)?;
  if rows!=s["parameters"]{return Err(bad());}
  let items=rows["items"].as_array().ok_or_else(bad)?;
  let profile=items.iter().find(|r|r["parameterId"]==s["profileId"]&&r["configuration"]["kind"]=="PROFILE").ok_or_else(bad)?;
  let curves=items.iter().filter(|r|r["configuration"]["kind"]=="CURVE").collect::<Vec<_>>();
  if curves.len()!=1{return Err(bad());}let curve=&curves[0]["configuration"];let profile=&profile["configuration"];let e=&p["equipment"];
  for c in [profile,curve]{if c["productId"]!=product["productId"]||c["productConfigurationVersion"]!=product["configurationVersion"]||c["productConfigurationCode"]!=product["draft"]["model"]{return Err(bad());}}
  if e["ratedPowerKw"]!=curve["ratedPowerKw"]
   ||["cutInMS","ratedMS","cutOutMS","points"].iter().any(|key|e["curve"][key]!=curve[key]){return Err(bad());}
  let regional=regions.iter().rev().find_map(|id|items.iter().find(|r|r["configuration"]["kind"]=="REGIONAL"&&r["configuration"]["regionObjectId"]==*id)).ok_or_else(bad)?;
  verify_wind_site(e,profile,&regional["configuration"],&s["overrides"])?;
  let w:crate::weather_resource::ResourceReference=serde_json::from_value(s["weather"].clone()).map_err(|_|bad())?;
  if w.country_code!=country||regions.last()!=Some(&w.region_object_id){return Err(bad());}
  let metadata=crate::weather_resource::cached_metadata(db,country,&w.region_object_id,w.source_year,&w.resource_version)?.ok_or_else(bad)?;
  if crate::weather_resource::validate_metadata(&metadata)?!=w{return Err(bad());}
  country
 }else if request["operation"]=="CHARGING_FORMAL_FIRST_YEAR_V1"{
  let bad=||"CHARGING_FORMAL_SOURCE_MISMATCH".to_owned();
  let country=p["context"]["countryCode"].as_str().ok_or_else(bad)?;let s=&p["sources"];
  if !s.as_object().is_some_and(|v|v.contains_key("defaults"))||s["location"]["countryCode"]!=country{return Err(bad());}
  // Defaults are source evidence, not an instruction to overwrite explicit inputs.
  // A missing profile remains null; it must never masquerade as an installed one.
  let mut defaults=crate::simulation_preview_defaults::read(db,"CHARGING")?;
  // The same physical projection used by the existing WIND boundary excludes
  // independently owned finance profiles; every physical value/revision stays exact.
  if let Some(fields)=defaults.get_mut("defaults").and_then(Value::as_object_mut){fields.remove("economicProfiles");}
  if defaults!=s["defaults"]{return Err(bad());}
  let account=crate::product_account::cached_user(db)?;
  let owner=account.as_ref().and_then(|u|u["userId"].as_str()).unwrap_or("LOCAL");
  let source=|row:&Value|->Result<&'static str,String>{
   match row["ownership"].as_str(){
    Some("PLATFORM") if row["ownerUserId"].is_null()&&row["status"]=="PUBLISHED"=>Ok("PLATFORM"),
    Some("PERSONAL") if row["ownerUserId"]==if owner=="LOCAL"{Value::Null}else{json!(owner)}=>Ok("PERSONAL"),
    _=>Err(bad())
   }
  };
  let scene=&s["scene"];let ownership=source(scene)?;
  if crate::scene_library::read(db,ownership,owner,scene["configurationId"].as_str().ok_or_else(bad)?)?!=*scene{return Err(bad());}
  let draft=if ownership=="PLATFORM"{scene}else{&scene["draft"]};
  let class=match p["context"]["projectType"].as_str(){Some("RESIDENTIAL")=>"户用",Some("COMMERCIAL_INDUSTRIAL")=>"工商业",Some("UTILITY_SCALE")=>"集中式",_=>return Err(bad())};
  if draft["reference"]["modelCode"]!="CHARGING"||draft["reference"]["primaryClass"]!=class{return Err(bad());}
  let roles=draft["roles"]["CHARGING"].as_array().ok_or_else(bad)?;
  let products=s["products"].as_array().ok_or_else(bad)?;let equipment=p["equipment"].as_array().ok_or_else(bad)?;
  if products.len()!=equipment.len(){return Err(bad());}
  let mut seen=BTreeSet::new();
  for product in products{
   let ownership=source(product)?;let id=product["productId"].as_str().ok_or_else(bad)?;
   let version=product["configurationVersion"].as_str().ok_or_else(bad)?;
   if !seen.insert((id,version))||product["draft"]["category"]!="CHARGING"
    ||crate::product_catalog::read(db,ownership,owner,id)?!=*product
    ||!roles.iter().any(|r|r["productId"]==id&&r["ownership"]==ownership&&r["ownerUserId"]==product["ownerUserId"])
    ||equipment.iter().filter(|e|e["productId"]==id&&e["configurationVersion"]==version).count()!=1{return Err(bad());}
  }
  country
 }else if request["operation"]=="DIESEL_FORMAL_FIRST_YEAR_V1"{
  let bad=||"DIESEL_FORMAL_SOURCE_MISMATCH".to_owned();
  let country=p["context"]["countryCode"].as_str().ok_or_else(bad)?;let s=&p["sources"];
  if !s.as_object().is_some_and(|v|v.contains_key("defaults"))||s["location"]["countryCode"]!=country{return Err(bad());}
  // Defaults are source evidence, not an instruction to overwrite explicit inputs.
  // A missing profile remains null; it must never masquerade as an installed one.
  let mut defaults=crate::simulation_preview_defaults::read(db,"DIESEL")?;
  if defaults!=s["defaults"]{
   // Current workflows bind the physical owner projection, as WIND/CHARGING do.
   // Retain exact legacy full-owner evidence; never ignore arbitrary extra fields.
   if let Some(fields)=defaults.get_mut("defaults").and_then(Value::as_object_mut){fields.remove("economicProfiles");}
   if defaults!=s["defaults"]{return Err(bad());}
  }
  let account=crate::product_account::cached_user(db)?;
  let owner=account.as_ref().and_then(|u|u["userId"].as_str()).unwrap_or("LOCAL");
  let source=|row:&Value|->Result<&'static str,String>{
   match row["ownership"].as_str(){
    Some("PLATFORM") if row["ownerUserId"].is_null()&&row["status"]=="PUBLISHED"=>Ok("PLATFORM"),
    Some("PERSONAL") if row["ownerUserId"]==if owner=="LOCAL"{Value::Null}else{json!(owner)}=>Ok("PERSONAL"),
    _=>Err(bad())
   }
  };
  let scene=&s["scene"];let ownership=source(scene)?;
  if crate::scene_library::read(db,ownership,owner,scene["configurationId"].as_str().ok_or_else(bad)?)?!=*scene{return Err(bad());}
  let draft=if ownership=="PLATFORM"{scene}else{&scene["draft"]};
  let class=match p["context"]["projectType"].as_str(){Some("RESIDENTIAL")=>"户用",Some("COMMERCIAL_INDUSTRIAL")=>"工商业",Some("UTILITY_SCALE")=>"集中式",_=>return Err(bad())};
  if draft["reference"]["modelCode"]!="DIESEL"||draft["reference"]["primaryClass"]!=class{return Err(bad());}
  let roles=draft["roles"]["DIESEL"].as_array().ok_or_else(bad)?;
  let products=s["products"].as_array().ok_or_else(bad)?;let equipment=vec![&p["equipment"]];
  if products.len()!=equipment.len(){return Err(bad());}
  let mut seen=BTreeSet::new();
  for product in products{
   let ownership=source(product)?;let id=product["productId"].as_str().ok_or_else(bad)?;
   let version=product["configurationVersion"].as_str().ok_or_else(bad)?;
   if !seen.insert((id,version))||product["draft"]["category"]!="DIESEL"
    ||crate::product_catalog::read(db,ownership,owner,id)?!=*product
    ||!roles.iter().any(|r|r["productId"]==id&&r["ownership"]==ownership&&r["ownerUserId"]==product["ownerUserId"])
    ||equipment.iter().filter(|e|e["productId"]==id&&e["configurationVersion"]==version).count()!=1{return Err(bad());}
  }
  country
 }else if request["operation"]=="STORAGE_FORMAL_FIRST_YEAR_V1"{
  let country=p["context"]["countryCode"].as_str().ok_or_else(invalid)?;
  let profile=&p["cable"]["profile"];check(country,CABLE,profile)?;
  if profile["configuration"]["parameters"]["currentKind"]!="AC"||profile["configuration"]["projectTypes"].as_array().is_none_or(|a|!a.contains(&p["context"]["projectType"])){return Err(invalid());}
  country
 }else{
  let country=p["context"]["countryCode"].as_str().ok_or_else(invalid)?;
  check(country,PV,&p["defaults"])?;
  for (segment,row) in p["cableProfiles"].as_object().ok_or_else(invalid)?{
   if !matches!(segment.as_str(),"DC"|"AC"){return Err(invalid());}check(country,CABLE,row)?;
  }
  country
 };
 Ok(country.to_owned())
}

pub(crate) fn read_current(db:&Connection,country:&str,category:&str,project:&str)->Result<Value,String>{
 let tx=db.unchecked_transaction().map_err(|_|storage())?;
 let installed=head(&tx,country,category,project)?.ok_or_else(||"SIMULATION_PRESETS_NOT_INSTALLED".to_owned())?;
 let mut rows=Vec::new();
 for id in installed["releaseIds"].as_array().ok_or_else(storage)?{
  let mut row=read_release(&tx,country,category,id.as_str().ok_or_else(storage)?)?;
  // Status belongs to the installed head; immutable release content is independent of later stopping.
  row["status"]=json!("PUBLISHED");rows.push(row);
 }
 let value=json!({"countryCode":country,"category":category,"projectType":project,"revision":installed["revision"],"status":installed["status"],"items":rows});
 validate_snapshot(country,category,project,&value)?;
 if installed["snapshotSha256"]!=digest(&value)?{return Err("SIMULATION_PRESETS_DIGEST_MISMATCH".into());}
 tx.commit().map_err(|_|storage())?;Ok(value)
}

fn store_release(db:&Connection,country:&str,category:&str,value:&Value,current:bool)->Result<(),String>{
 validate_record(country,category,value,!current)?;
 let release=value["releaseId"].as_str().unwrap();let key=value["presetKey"].as_str().unwrap();
 if current{
  let newest:Option<i64>=db.query_row("SELECT max(version) FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND preset_key=?3",params![country,category,key],|r|r.get(0)).map_err(|_|storage())?;
  if newest.is_some_and(|v|v>value["version"].as_i64().unwrap()){return Err("SIMULATION_PRESETS_VERSION_ROLLBACK".into());}
 }
 let existing:Option<String>=db.query_row("SELECT record_json FROM platform_simulation_preset_release WHERE release_id=?1",[release],|r|r.get(0)).optional().map_err(|_|storage())?;
 if let Some(raw)=existing{
  let mut old:Value=serde_json::from_str(&raw).map_err(|_|storage())?;
  validate_record(country,category,&old,true)?;
  let mut incoming=value.clone();old.as_object_mut().ok_or_else(storage)?.remove("status");incoming.as_object_mut().unwrap().remove("status");
  if old!=incoming{return Err("SIMULATION_PRESETS_RELEASE_CONFLICT".into());}return Ok(());
 }
 let previous:Option<String>=db.query_row("SELECT object_id FROM platform_simulation_preset_release WHERE country_code=?1 AND category_code=?2 AND preset_key=?3 LIMIT 1",params![country,category,key],|r|r.get(0)).optional().map_err(|_|storage())?;
 if previous.is_some_and(|object|value["objectId"]!=object){return Err("SIMULATION_PRESETS_RELEASE_CONFLICT".into());}
 db.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
  params![release,country,category,key,value["objectId"].as_str().unwrap(),value["version"].as_i64().unwrap(),value["contentSha256"].as_str().unwrap(),serde_json::to_string(value).map_err(|_|invalid())?]).map_err(|_|storage())?;
 Ok(())
}

pub(crate) fn install_current(db:&Connection,country:&str,category:&str,project:&str,expected:Option<&Value>,snapshot:&Value,dependencies:&[Value])->Result<Value,String>{
 validate_snapshot(country,category,project,snapshot)?;
 let tx=db.unchecked_transaction().map_err(|_|storage())?;
 let old=head(&tx,country,category,project)?;
 if old.as_ref()!=expected{return Err("SIMULATION_PRESETS_UPDATE_CONFLICT".into());}
 let sha=digest(snapshot)?;
 if let Some(old)=old.as_ref(){
  let previous=old["revision"].as_i64().ok_or_else(storage)?;let revision=snapshot["revision"].as_i64().unwrap();
  if revision<previous{return Err("SIMULATION_PRESETS_REVISION_ROLLBACK".into());}
  if revision==previous&&old["snapshotSha256"]!=sha{return Err("SIMULATION_PRESETS_REVISION_CONFLICT".into());}
 }
 let items=snapshot["items"].as_array().unwrap();let mut required=BTreeSet::new();
 if category==PV{
  for row in items{let p=&row["configuration"]["parameters"];
   for segment in p["includedCableSegments"].as_array().unwrap(){
    let field=if segment=="DC"{"baselineDcProfileReleaseId"}else{"baselineAcProfileReleaseId"};
    required.insert(p[field].as_str().unwrap());
   }
  }
 }
 let mut supplied=BTreeSet::new();
 for row in dependencies{
  validate_record(country,CABLE,row,true)?;let id=row["releaseId"].as_str().unwrap();
  if !required.contains(id)||!supplied.insert(id){return Err(invalid());}
  store_release(&tx,country,CABLE,row,false)?;
 }
 for row in items{
  if category==PV{
   let body=&row["configuration"];let p=&body["parameters"];
   for segment in p["includedCableSegments"].as_array().unwrap(){
    let field=if segment=="DC"{"baselineDcProfileReleaseId"}else{"baselineAcProfileReleaseId"};
    let cable=read_release(&tx,country,CABLE,p[field].as_str().unwrap())?;
    if cable["configuration"]["parameters"]["currentKind"]!=*segment
     ||body["projectTypes"].as_array().unwrap().iter().any(|t|!cable["configuration"]["projectTypes"].as_array().unwrap().contains(t)){return Err("SIMULATION_PRESETS_BASELINE_REFERENCE_INVALID".into());}
   }
  }
  store_release(&tx,country,category,row,true)?;
 }
 let ids:Vec<&Value>=items.iter().map(|row|&row["releaseId"]).collect();
 tx.execute("INSERT INTO platform_simulation_preset_head(country_code,category_code,project_type,revision,status,release_ids_json,snapshot_sha256) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,category_code,project_type) DO UPDATE SET revision=excluded.revision,status=excluded.status,release_ids_json=excluded.release_ids_json,snapshot_sha256=excluded.snapshot_sha256",
  params![country,category,project,snapshot["revision"].as_i64().unwrap(),snapshot["status"].as_str().unwrap(),serde_json::to_string(&ids).map_err(|_|invalid())?,sha]).map_err(|_|storage())?;
 let result=head(&tx,country,category,project)?.ok_or_else(storage)?;
 tx.commit().map_err(|_|storage())?;Ok(result)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::{Value,json};
    use sha2::{Digest,Sha256};
    const COUNTRY:&str="CN";
    const CATEGORY:&str="CABLE_LOSS_PROFILE";
    const PROJECT:&str="COMMERCIAL_INDUSTRIAL";
    pub(crate) fn record(version:u32,length:&str)->Value {
        let body=json!({"category":CATEGORY,"countryCode":COUNTRY,"presetKey":"TEST-CABLE","name":"隔离测试",
            "projectTypes":[PROJECT],"contractVersion":"1.0.0","methodVersion":"CABLE_LOSS_REFERENCE_V1",
            "sourceRefs":[{"sourceId":"00000000-0000-4000-8000-000000000001","sourceTypeCode":"SYNTHETIC_TEST","locator":"TEST_ONLY_NOT_FOR_PUBLICATION","version":null,"sha256":"a".repeat(64)}],
            "parameters":{"currentKind":"AC","phase":"THREE_PHASE_BALANCED","connectionClass":"LOW_VOLTAGE",
                "operatingVoltageV":"400","referenceInputKw":"30","referenceCurrentMode":"POWER_DERIVED","referenceCurrentA":null,
                "powerFactor":"1","material":"SYNTHETIC_COPPER","sectionMm2":"10","resistanceOhmPerKm":"0.1",
                "resistanceBasis":"SYNTHETIC_SINGLE_CONDUCTOR_NO_INCLUDED_PARALLEL","parallelCount":1,"oneWayLengthM":length,
                "productReferences":[{"productId":"SYNTHETIC-CABLE","configurationVersion":"TEST-V1","parameters":{"resistanceOhmPerKm":"0.1"}}]}});
        let digest=format!("{:x}",Sha256::digest(serde_json::to_vec(&body).unwrap()));
        json!({"objectId":"00000000-0000-4000-8000-000000000099","releaseId":format!("00000000-0000-4000-8000-{version:012}"),
            "version":version,"countryCode":COUNTRY,"category":CATEGORY,"presetKey":"TEST-CABLE","status":"PUBLISHED",
            "configuration":body,"contentSha256":digest,"updatedBy":"00000000-0000-4000-8000-000000000009"})
    }
    pub(crate) fn snapshot(revision:u32,rows:Vec<Value>,status:&str)->Value {
        json!({"countryCode":COUNTRY,"category":CATEGORY,"projectType":PROJECT,"revision":revision,"status":status,"items":rows})
    }
    fn database()->Connection {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db
    }
    pub(crate) fn coupled_record()->Value {
        let mut row=record(1,"100");row["category"]=json!("COUPLED_SIMULATION_PROFILE");row["presetKey"]=json!("TEST-COUPLED");
        row["objectId"]=json!("00000000-0000-4000-8000-000000000901");row["releaseId"]=json!("00000000-0000-4000-8000-000000000902");
        let b=&mut row["configuration"];b["category"]=json!("COUPLED_SIMULATION_PROFILE");b["presetKey"]=json!("TEST-COUPLED");b["methodVersion"]=json!("COUPLED_FORMAL_FIRST_YEAR_V1");
        b["parameters"]=json!({"operatingYears":25,"discountRate":"0.06","sourceAllocation":"WIND_FIRST","financeMethodVersion":"MODEL_FINANCIAL_STATEMENTS_V1",
            "cashTurnoverDays":null,"receivableTurnoverDays":null,"inventoryTurnoverDays":null,"payableTurnoverDays":null,"workingCapitalDaysPerYear":null});seal(row)
    }
    #[test]
    fn coupled_profile_replica_is_closed_exact_and_keeps_nullable_working_capital() {
        let db=database();let category="COUPLED_SIMULATION_PROFILE";let row=coupled_record();
        let snapshot=json!({"countryCode":COUNTRY,"category":category,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[row]});
        install_current(&db,COUNTRY,category,PROJECT,None,&snapshot,&[]).unwrap();
        assert_eq!(read_current(&db,COUNTRY,category,PROJECT).unwrap(),snapshot);
        for (key,value) in [("operatingYears",json!(true)),("operatingYears",json!(0)),("discountRate",json!("1.1")),("sourceAllocation",json!("CLICK_ORDER")),("financeMethodVersion",json!("OLD")),("workingCapitalDaysPerYear",json!("0")),("extra",json!("0"))] {
            let mut bad=coupled_record();bad["configuration"]["parameters"][key]=value;
            assert!(validate_record(COUNTRY,category,&seal(bad),false).is_err());
        }
        let mut zero=coupled_record();zero["configuration"]["parameters"]["cashTurnoverDays"]=json!("0");validate_record(COUNTRY,category,&seal(zero),false).unwrap();
    }
    #[test]
    fn coupled_binding_requires_current_profile_and_all_original_child_sources_without_writes() {
        let db=database();let id="00000000-0000-4000-8000-000000000401";
        let context=json!({"scope":"TOOL","countryCode":COUNTRY,"projectType":PROJECT,"sessionId":id});
        let period=json!({"start":"2026-11-01","endExclusive":"2027-11-01"});
        let stamps=vec![json!("SYNTHETIC_HOUR");8760];let cable=record(1,"100");
        install_current(&db,COUNTRY,CABLE,PROJECT,None,&snapshot(1,vec![cable.clone()],"PUBLISHED"),&[]).unwrap();
        let profile=coupled_record();let current=json!({"countryCode":COUNTRY,"category":COUPLED,"projectType":PROJECT,"revision":1,"status":"PUBLISHED","items":[profile]});
        install_current(&db,COUNTRY,COUPLED,PROJECT,None,&current,&[]).unwrap();
        let child=json!({"contractVersion":"1.0.0","requestId":id,"context":context,"input":{"period":period,"timestamps":stamps},"cable":{"profile":cable}});
        let request=json!({"protocolVersion":1,"requestId":id,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","payload":{
            "contractVersion":"1.0.0","requestId":id,"context":context,"profile":profile,"overrides":{},
            "location":{"provinceObjectId":null,"cityObjectId":null,"countyObjectId":null},"period":period,"timestamps":stamps,
            "baseLoadKwh":vec![Value::Null;8760],"gridImportLimitKw":"100","gridExportLimitKw":"100","chargingIncludedInBaseLoad":false,"valuation":null,
            "models":[{"modelCode":"STORAGE","input":child}]}});
        let before=db.total_changes();assert_eq!(verify_bound_releases(&db,&request).unwrap(),COUNTRY);
        let mut bad=request.clone();bad["payload"]["models"][0]["input"]["cable"]["profile"]["configuration"]["parameters"]["oneWayLengthM"]=json!("999");
        assert!(verify_bound_releases(&db,&bad).is_err());
        let mut bad=request.clone();bad["payload"]["profile"]["configuration"]["parameters"]["discountRate"]=json!("0.07");bad["payload"]["profile"]=seal(bad["payload"]["profile"].clone());
        assert!(verify_bound_releases(&db,&bad).is_err());
        assert_eq!(db.total_changes(),before);
        let stopped=json!({"countryCode":COUNTRY,"category":COUPLED,"projectType":PROJECT,"revision":2,"status":"STOPPED","items":[]});
        install_current(&db,COUNTRY,COUPLED,PROJECT,head(&db,COUNTRY,COUPLED,PROJECT).unwrap().as_ref(),&stopped,&[]).unwrap();
        assert!(verify_bound_releases(&db,&request).is_err());
    }
    #[test]
    fn coupled_project_history_remains_exact_after_current_head_changes() {
        let db=database();let id="00000000-0000-4000-8000-000000000401";
        let context=json!({"scope":"TOOL","countryCode":COUNTRY,"projectType":PROJECT,"sessionId":id});
        let period=json!({"start":"2026-11-01","endExclusive":"2027-11-01"});
        let stamps=vec![json!("SYNTHETIC_HOUR");8760];let cable=record(1,"100");
        install_current(&db,COUNTRY,CABLE,PROJECT,None,&snapshot(1,vec![cable.clone()],"PUBLISHED"),&[]).unwrap();
        let profile=coupled_record();let current=json!({"countryCode":COUNTRY,"category":COUPLED,"projectType":PROJECT,"revision":1,"status":"PUBLISHED","items":[profile]});
        install_current(&db,COUNTRY,COUPLED,PROJECT,None,&current,&[]).unwrap();
        let child=json!({"contractVersion":"1.0.0","requestId":id,"context":context,"input":{"period":period,"timestamps":stamps},"cable":{"profile":cable}});
        let request=json!({"protocolVersion":1,"requestId":id,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","payload":{
            "contractVersion":"1.0.0","requestId":id,"context":context,"profile":profile,"overrides":{},
            "location":{"provinceObjectId":null,"cityObjectId":null,"countyObjectId":null},"period":period,"timestamps":stamps,
            "baseLoadKwh":vec![Value::Null;8760],"gridImportLimitKw":"100","gridExportLimitKw":"100","chargingIncludedInBaseLoad":false,"valuation":null,
            "models":[{"modelCode":"STORAGE","input":child}]}});

        let mut next=profile.clone();next["version"]=json!(2);
        next["releaseId"]=json!("00000000-0000-4000-8000-000000000499");
        next["configuration"]["parameters"]["discountRate"]=json!("0.08");next=seal(next);
        let newer=json!({"countryCode":COUNTRY,"category":COUPLED,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[next]});
        install_current(&db,COUNTRY,COUPLED,PROJECT,head(&db,COUNTRY,COUPLED,PROJECT).unwrap().as_ref(),&newer,&[]).unwrap();
        let before=db.total_changes();
        assert!(verify_bound_releases(&db,&request).is_err(),"new tool request must use the current head");
        assert_eq!(verify_bound_project_releases(&db,&request).unwrap(),COUNTRY,"saved project keeps its exact release");
        for kind in ["content","missing","scope","country","child"] {
            let mut bad=request.clone();
            match kind {
                "content"=>{bad["payload"]["profile"]["configuration"]["parameters"]["discountRate"]=json!("0.09");bad["payload"]["profile"]=seal(bad["payload"]["profile"].clone());},
                "missing"=>bad["payload"]["profile"]["releaseId"]=json!("00000000-0000-4000-8000-000000000498"),
                "scope"=>bad["payload"]["context"]["projectType"]=json!("UTILITY_SCALE"),
                "country"=>bad["payload"]["context"]["countryCode"]=json!("US"),
                "child"=>bad["payload"]["models"][0]["input"]["cable"]["profile"]["configuration"]["parameters"]["oneWayLengthM"]=json!("999"),
                _=>unreachable!()
            }
            assert!(verify_bound_project_releases(&db,&bad).is_err(),"reject {kind}");
        }
        assert_eq!(db.total_changes(),before);
        let stopped=json!({"countryCode":COUNTRY,"category":COUPLED,"projectType":PROJECT,"revision":3,"status":"STOPPED","items":[]});
        install_current(&db,COUNTRY,COUPLED,PROJECT,head(&db,COUNTRY,COUPLED,PROJECT).unwrap().as_ref(),&stopped,&[]).unwrap();
        let before=db.total_changes();
        assert!(verify_bound_releases(&db,&request).is_err());
        assert_eq!(verify_bound_project_releases(&db,&request).unwrap(),COUNTRY);
        assert_eq!(db.total_changes(),before);
    }
    #[test]
    fn simulation_presets_audit_dc_ac_ratio_null_installs_without_invented_default_and_invalid_present_is_refused(){
        let db=database();let mut row=pv_record();row["configuration"]["parameters"]["dcAcRatio"]=Value::Null;row=seal(row);
        let snapshot=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[row]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&snapshot,&[record(1,"100"),dc_record()]).unwrap();assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap()["items"][0]["configuration"]["parameters"]["dcAcRatio"],Value::Null);
        for value in [json!("0"),json!("-1"),json!(0),json!(true)]{let mut bad=pv_record();bad["configuration"]["parameters"]["dcAcRatio"]=value;assert!(validate_record(COUNTRY,PV,&seal(bad),true).is_err());}
    }
    fn seal(mut row:Value)->Value{row["contentSha256"]=json!(digest(&row["configuration"]).unwrap());row}
    fn pv_v11_record()->Value{
        let mut row=pv_record();row["version"]=json!(2);row["releaseId"]=json!("00000000-0000-4000-8000-000000000311");
        row["configuration"]["contractVersion"]=json!("1.1.0");
        let p=&mut row["configuration"]["parameters"];p["firstYearLidRatio"]=json!("0.015");
        p["annualDegradationRatio"]=json!("0.007");p["confidenceRatio"]=json!("0.95");seal(row)
    }
    #[test]
    fn pv_v12_years_replica_reopens_and_rejects_invalid_years_atomically(){
        let file=tempfile::NamedTempFile::new().unwrap();let mut db=Connection::open(file.path()).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        let mut row=pv_v11_record();row["configuration"]["contractVersion"]=json!("1.2.0");row["configuration"]["parameters"]["operatingYears"]=json!(25);row=seal(row);
        let snapshot=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":4,"status":"PUBLISHED","items":[row]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&snapshot,&[record(1,"100"),dc_record()]).unwrap();drop(db);
        let db=Connection::open(file.path()).unwrap();assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap(),snapshot);
        for invalid in [Value::Null,json!(0),json!(-1),json!(25.5),json!("25"),json!(true),json!(9007199254740992_u64)]{
            let mut next=snapshot.clone();next["revision"]=json!(5);next["items"][0]["configuration"]["parameters"]["operatingYears"]=invalid;next["items"][0]=seal(next["items"][0].clone());
            let old=head(&db,COUNTRY,PV,PROJECT).unwrap();assert!(install_current(&db,COUNTRY,PV,PROJECT,old.as_ref(),&next,&[]).is_err());
            assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap(),snapshot);
        }
    }
    #[test]
    fn pv_lifetime_replica_keeps_old_body_and_reopens_new_exact_release(){
        let file=tempfile::NamedTempFile::new().unwrap();let mut db=Connection::open(file.path()).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        let old=pv_record();let old_bytes=serde_json::to_vec(&old).unwrap();
        let snap=|revision,row|json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":revision,"status":"PUBLISHED","items":[row]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&snap(2,old.clone()),&[record(1,"100"),dc_record()]).unwrap();
        let new=snap(3,pv_v11_record());let expected=head(&db,COUNTRY,PV,PROJECT).unwrap();
        install_current(&db,COUNTRY,PV,PROJECT,expected.as_ref(),&new,&[]).unwrap();drop(db);
        let db=Connection::open(file.path()).unwrap();assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap(),new);
        assert_eq!(serde_json::to_vec(&read_release(&db,COUNTRY,PV,old["releaseId"].as_str().unwrap()).unwrap()).unwrap(),old_bytes);
    }
    #[test]
    fn pv_lifetime_replica_rejects_bad_new_shape_ratio_and_keeps_existing_head_atomically(){
        let db=database();let legacy=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[pv_record()]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&legacy,&[record(1,"100"),dc_record()]).unwrap();
        for (key,value) in [("firstYearLidRatio",json!("1")),("annualDegradationRatio",json!("1")),("annualDegradationRatio",Value::Null),
            ("confidenceRatio",json!("1.0001")),("confidenceRatio",json!(0.95))]{
            let mut bad=pv_v11_record();bad["configuration"]["parameters"][key]=value;let bad=seal(bad);
            let snap=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":3,"status":"PUBLISHED","items":[bad]});
            assert!(install_current(&db,COUNTRY,PV,PROJECT,head(&db,COUNTRY,PV,PROJECT).unwrap().as_ref(),&snap,&[]).is_err());
            assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap(),legacy);
        }
        let mut cable=record(2,"100");cable["configuration"]["contractVersion"]=json!("1.1.0");assert!(validate_record(COUNTRY,CABLE,&seal(cable),false).is_err());
        let mut missing=pv_v11_record();missing["configuration"]["parameters"].as_object_mut().unwrap().remove("confidenceRatio");assert!(validate_record(COUNTRY,PV,&seal(missing),false).is_err());
        let mut extra=pv_record();extra["configuration"]["parameters"]["confidenceRatio"]=json!("0.95");assert!(validate_record(COUNTRY,PV,&seal(extra),false).is_err());
    }
    #[test]
    fn simulation_presets_digest_matches_owner_utf8_sorted_canonical_json(){
        // Independently computed with Python json.dumps(ensure_ascii=False,sort_keys=True,separators=(',',':')).
        assert_eq!(digest(&json!({"z":1,"a":"中文\nβ","n":null,"zero":"0"})).unwrap(),"341b3a55616834e7bd8f61e18f0e98170603188cb8843771684490bc71d15fc2");
    }
    pub(crate) fn dc_record()->Value{
        let mut row=record(1,"100");row["releaseId"]=json!("00000000-0000-4000-8000-000000000201");
        row["objectId"]=json!("00000000-0000-4000-8000-000000000202");row["presetKey"]=json!("TEST-DC");row["configuration"]["presetKey"]=json!("TEST-DC");
        let p=&mut row["configuration"]["parameters"];p["currentKind"]=json!("DC");p["phase"]=json!("DC");p["connectionClass"]=Value::Null;p["powerFactor"]=Value::Null;seal(row)
    }
    pub(crate) fn pv_record()->Value{
        let mut row=record(1,"100");row["releaseId"]=json!("00000000-0000-4000-8000-000000000301");
        row["objectId"]=json!("00000000-0000-4000-8000-000000000302");row["category"]=json!(PV);row["presetKey"]=json!("TEST-PV");
        let body=&mut row["configuration"];body["category"]=json!(PV);body["presetKey"]=json!("TEST-PV");body["methodVersion"]=json!("PV_FORMAL_FIRST_YEAR_V1");
        body["parameters"]=json!({"baselineEfficiencyRatio":"0.85","baselineDcProfileReleaseId":dc_record()["releaseId"],"baselineAcProfileReleaseId":record(1,"100")["releaseId"],
            "baselineDcLossRatio":"0.026083","baselineAcLossRatio":"0.011328","includedCableSegments":["DC","AC"],"installationType":"FIXED","tiltStrategy":"EXPLICIT",
            "tiltDeg":"30","azimuthDeg":"0","groundAlbedoRatio":"0.2","referenceIrradianceKwPerM2":"1","dcAcRatio":"1.2","firstYearLidRatio":null,
            "baselineIncludesFirstYearLid":true,"inverterClippingRule":"PRODUCT_LIMIT"});seal(row)
    }
    #[test]
    fn simulation_presets_pv_keeps_exact_inactive_pins_not_latest_cable_and_reopens(){
        let file=tempfile::NamedTempFile::new().unwrap();let mut db=Connection::open(file.path()).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&snapshot(4,vec![record(2,"200")],"PUBLISHED"),&[]).unwrap();
        let mut ac=record(1,"100");ac["status"]=json!("INACTIVE");let mut dc=dc_record();dc["status"]=json!("INACTIVE");
        let pv=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[pv_record()]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&pv,&[dc,ac]).unwrap();drop(db);
        let db=Connection::open(file.path()).unwrap();assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap(),pv);
        assert_eq!(read_release(&db,COUNTRY,CATEGORY,record(1,"100")["releaseId"].as_str().unwrap()).unwrap()["configuration"]["parameters"]["oneWayLengthM"],"100");
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap()["items"][0]["version"],2);
    }
    #[test]
    fn simulation_presets_missing_wrong_kind_scope_or_extra_dependency_leaves_nothing_installed(){
        let pv=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[pv_record()]});
        let mut wrong=dc_record();wrong["configuration"]["parameters"]["currentKind"]=json!("AC");wrong["configuration"]["parameters"]["phase"]=json!("SINGLE_PHASE");
        wrong["configuration"]["parameters"]["connectionClass"]=json!("LOW_VOLTAGE");wrong["configuration"]["parameters"]["powerFactor"]=json!("1");let wrong=seal(wrong);
        let mut scope_bad=dc_record();scope_bad["countryCode"]=json!("VN");scope_bad["configuration"]["countryCode"]=json!("VN");let scope_bad=seal(scope_bad);
        let mut types_bad=dc_record();types_bad["configuration"]["projectTypes"]=json!(["RESIDENTIAL"]);let types_bad=seal(types_bad);
        for deps in [vec![],vec![dc_record()],vec![wrong,record(1,"100")],vec![scope_bad,record(1,"100")],vec![types_bad,record(1,"100")],vec![dc_record(),record(1,"100"),record(2,"200")]]{
            let db=database();assert!(install_current(&db,COUNTRY,PV,PROJECT,None,&pv,&deps).is_err());
            assert!(head(&db,COUNTRY,PV,PROJECT).unwrap().is_none());
            assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        }
    }
    #[test]
    fn simulation_presets_local_corruption_is_reported_not_replaced_with_old_or_other_scope(){
        let db=database();let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();
        assert!(read_current(&db,"VN",CATEGORY,PROJECT).is_err());assert!(read_current(&db,COUNTRY,CATEGORY,"RESIDENTIAL").is_err());
        let mut corrupt=record(1,"100");corrupt["configuration"]["parameters"]["oneWayLengthM"]=json!("999");
        db.execute("UPDATE platform_simulation_preset_release SET record_json=?1",[serde_json::to_string(&corrupt).unwrap()]).unwrap();
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap_err(),"SIMULATION_PRESETS_DIGEST_MISMATCH");
        db.execute("DELETE FROM platform_simulation_preset_release",[]).unwrap();assert!(read_current(&db,COUNTRY,CATEGORY,PROJECT).is_err());
        assert!(head(&db,COUNTRY,CATEGORY,PROJECT).unwrap().is_some());
    }
    #[test]
    fn simulation_presets_closed_validation_rejects_bad_metadata_lid_precision_and_method(){
        for (pointer,value) in [("/version",json!(0)),("/status",json!("DRAFT")),("/configuration/methodVersion",json!("OLD_METHOD")),
            ("/configuration/sourceRefs/0/sourceId",json!("not-an-id")),("/configuration/parameters/parallelCount",json!(true))]{
            let db=database();let mut row=record(1,"100");*row.pointer_mut(pointer).unwrap()=value;row=seal(row);
            assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&snapshot(2,vec![row],"PUBLISHED"),&[]).is_err());
        }
        for (field,value) in [("baselineIncludesFirstYearLid",json!(false)),("baselineDcLossRatio",json!("0.026082855129"))]{
            let mut row=pv_record();row["configuration"]["parameters"][field]=value;row=seal(row);assert!(validate_record(COUNTRY,PV,&row,false).is_err());
        }
        let mut row=record(1,"100");row["configuration"]["sourceRefs"][0]["sha256"]=Value::Null;let row=seal(row);
        let db=database();let value=snapshot(2,vec![row],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&value,&[]).unwrap();assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),value);
    }
    #[test]
    fn simulation_presets_sql_metadata_check_cannot_accept_missing_json_identity(){
        let db=database();
        assert!(db.execute("INSERT INTO platform_simulation_preset_release(release_id,country_code,category_code,preset_key,object_id,version,content_sha256,record_json) VALUES('00000000-0000-4000-8000-000000000777','CN','CABLE_LOSS_PROFILE','TEST-CABLE','00000000-0000-4000-8000-000000000778',1,?1,'{}')",["a".repeat(64)]).is_err());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
    #[test]
    fn simulation_presets_calculation_uses_only_exact_installed_bodies_not_a_self_signed_ui_record(){
        let db=database();let value=snapshot(2,vec![record(1,"100")],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&value,&[]).unwrap();
        let request=json!({"protocolVersion":1,"requestId":"00000000-0000-4000-8000-000000000401","operation":"CABLE_LOSS_REFERENCE_V1","payload":{"contractVersion":"1.0.0","profile":record(1,"100"),"overrides":{"oneWayLengthM":"200"}}});
        assert_eq!(verify_bound_releases(&db,&request).unwrap(),"CN");
        let mut changed=request.clone();changed["payload"]["profile"]=record(1,"999");assert!(verify_bound_releases(&db,&changed).is_err());
        let mut missing=request;missing["payload"]["profile"]=record(2,"100");assert!(verify_bound_releases(&db,&missing).is_err());
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),value);
    }
    #[test]
    fn storage_formal_profile_is_exact_installed_ac_without_any_setting_write(){
        let db=database();let mut ac=record(1,"50");ac["configuration"]["parameters"]["currentKind"]=json!("AC");ac["configuration"]["parameters"]["phase"]=json!("THREE_PHASE_BALANCED");let ac=seal(ac);
        let snapshot=snapshot(2,vec![ac.clone()],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&snapshot,&[]).unwrap();let changes=db.total_changes();
        let id="00000000-0000-4000-8000-000000000401";
        let req=json!({"protocolVersion":1,"requestId":id,"operation":"STORAGE_FORMAL_FIRST_YEAR_V1","payload":{"requestId":id,"context":{"scope":"TOOL","countryCode":COUNTRY,"projectType":PROJECT,"sessionId":id},"cable":{"profile":ac}}});
        assert_eq!(verify_bound_releases(&db,&req).unwrap(),COUNTRY);let mut bad=req.clone();bad["payload"]["cable"]["profile"]["configuration"]["parameters"]["oneWayLengthM"]=json!("999");assert!(verify_bound_releases(&db,&bad).is_err());assert_eq!(db.total_changes(),changes);
    }
    #[test]
    fn wind_formal_requires_current_backend_defaults_without_writing(){
        let db=database();let before=db.total_changes();let id="00000000-0000-4000-8000-000000000401";
        let request=json!({"protocolVersion":1,"requestId":id,"operation":"WIND_FORMAL_FIRST_YEAR_V1","payload":{"requestId":id,"context":{"scope":"TOOL","countryCode":COUNTRY,"projectType":PROJECT,"sessionId":id},"sources":{"defaults":{"modelCode":"WIND","revision":99},"parameters":{},"profileId":"TEST","location":{},"weather":{},"product":{}}}});
        assert!(verify_bound_releases(&db,&request).is_err());
        assert_eq!(db.total_changes(),before);
    }
    fn wind_bound_defaults_fixture()->(Connection,Value,Value){
        let mut db=database();let id="00000000-0000-4000-8000-000000000401";let region="00000000-0000-4000-8000-000000000003";
        let physical=json!({"modelCode":"WIND","revision":10,"defaults":{"ratedCapacityKva":"630","safetyRatio":"0.9","generationUtilizationRatio":"0.8",
            "formalProfiles":{"COMMERCIAL_INDUSTRIAL":{"generationUtilizationRatio":"0.8","operatingYears":"25","annualDegradationRatio":"0.005","confidenceRatio":"0.95"}}},"threshold":null});
        let mut installed=physical.clone();installed["defaults"]["economicProfiles"]=json!({
            "RESIDENTIAL":{"income":{"fixedPriceCnyPerKwh":"0.4"}},
            "COMMERCIAL_INDUSTRIAL":{"income":{"fixedPriceCnyPerKwh":"0.4"},"financing":{"loanRatio":"0.8"}},
            "UTILITY_SCALE":{"income":{"mechanismEnabled":true}}});
        crate::simulation_preview_defaults::install(&mut db,&installed).unwrap();
        let product=json!({"productId":"TEST-WIND","ownership":"PLATFORM","ownerUserId":null,"status":"PUBLISHED","revision":1,"configurationVersion":"V1","priceVersion":"P1",
            "draft":{"name":"Synthetic wind source fixture","category":"WIND","subcategory":"","brand":"","model":"TEST-WIND","description":"TEST_ONLY",
                "dimensions":{},"weight":{},"parameters":{"kind":"WIND","ratedPowerKw":"100"},"price":{"currency":"CNY"}}});
        crate::product_catalog::apply_platform(&mut db,0,1,&[json!({"action":"UPSERT","productId":"TEST-WIND","current":product})],0,&[]).unwrap();
        let configs=[
            ("PROFILE",json!({"kind":"PROFILE","productId":"TEST-WIND","productConfigurationCode":"TEST-WIND","productConfigurationVersion":"V1","profileVersion":"V1",
                "hubHeightM":"31.0","hubHeightStatus":"EXACT","terrainCode":"DISTRIBUTED_COMPOSITE_TERRAIN","influenceFactor":"0.9410",
                "provincesPassed":1,"provincesTotal":1,"maxAbsRelativeError":"0","sourceRef":"TEST_ONLY","sourceSha256":"a".repeat(64)})),
            ("CURVE",json!({"kind":"CURVE","productId":"TEST-WIND","productConfigurationCode":"TEST-WIND","productConfigurationVersion":"V1","curveVersion":"V1",
                "ratedPowerKw":"100","cutInMS":"3","ratedMS":"8","cutOutMS":"25","evidenceGrade":"A","generationMethod":"TEST_ONLY",
                "points":[{"windSpeedMS":"3","powerKw":"0"},{"windSpeedMS":"8","powerKw":"100"},{"windSpeedMS":"25","powerKw":"0"}],"sourceRef":"TEST_ONLY","sourceSha256":"a".repeat(64)})),
            ("REGION",json!({"kind":"REGIONAL","regionObjectId":region,"regionCode":"CN_P_32","regionLevel":"PROVINCE","sourceCoefficient":"0.100000","calculationCoefficient":"0.1000","sourceRef":"TEST_ONLY","sourceSha256":"a".repeat(64)}))];
        let rows=configs.iter().enumerate().map(|(i,(name,c))|json!({"revision":i+1,"parameterId":name,"record":{"countryCode":"CN","parameterId":name,"revision":i+1,"status":"PUBLISHED",
            "configurationVersion":"00000000-0000-4000-8000-000000000501","contentSha256":digest(c).unwrap(),"configuration":c}})).collect();
        let tx=db.transaction().unwrap();crate::wind_parameters::apply(&tx,&crate::wind_parameters::StagedUpdate{country:"CN".into(),previous:None,head:json!({"countryCode":"CN","windRevision":3}),rows}).unwrap();tx.commit().unwrap();
        let parameters=crate::wind_parameters::query(&db,"CN","TEST-WIND",&[region.to_owned()]).unwrap();
        let mut metadata=json!({"countryCode":"CN","regionObjectId":region,"year":2024,"level":"PROVINCE","artifactSha256":"b".repeat(64)});
        let canonical=metadata.to_string();metadata["resourceVersion"]=json!(crate::weather_resource::sha(canonical.as_bytes()));
        let envelope=json!({"metadata":metadata,"canonicalMetadataJson":canonical,"artifactByteLength":1});let weather=crate::weather_resource::validate_metadata(&envelope).unwrap();
        db.execute("INSERT INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![weather.country_code,weather.region_object_id,weather.source_year,weather.resource_version,weather.artifact_sha256,envelope.to_string(),canonical]).unwrap();
        let request=json!({"protocolVersion":1,"requestId":id,"operation":"WIND_FORMAL_FIRST_YEAR_V1","payload":{"contractVersion":"1.0.0","requestId":id,
            "context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":id},
            "equipment":{"ratedPowerKw":"100","hubHeightM":"31.0","regionalCoefficient":"0.1000","influenceFactor":"0.9410",
                "curve":{"cutInMS":"3","ratedMS":"8","cutOutMS":"25","points":configs[1].1["points"]}},
            "sources":{"defaults":physical,"product":product,"parameters":parameters,"profileId":"PROFILE",
                "location":{"provinceObjectId":region,"cityObjectId":null,"countyObjectId":null},"weather":weather}}});
        (db,request,installed)
    }
    #[test]
    fn wind_formal_economic_defaults_bind_only_the_unchanged_physical_projection(){
        let (mut db,request,mut installed)=wind_bound_defaults_fixture();let before=request.clone();let writes=db.total_changes();
        assert_eq!(verify_bound_releases(&db,&request),Ok("CN".into()));
        assert_eq!(db.total_changes(),writes);assert_eq!(request,before);assert_eq!(crate::simulation_preview_defaults::read(&db,"WIND").unwrap(),installed);
        installed["defaults"]["economicProfiles"]["COMMERCIAL_INDUSTRIAL"]["income"]["fixedPriceCnyPerKwh"]=json!("0.5");installed["revision"]=json!(11);
        crate::simulation_preview_defaults::install(&mut db,&installed).unwrap();let writes=db.total_changes();
        assert_eq!(verify_bound_releases(&db,&request).unwrap_err(),"WIND_FORMAL_SOURCE_MISMATCH");
        let mut refreshed=request.clone();refreshed["payload"]["sources"]["defaults"]["revision"]=json!(11);
        assert_eq!(verify_bound_releases(&db,&refreshed),Ok("CN".into()));assert_eq!(db.total_changes(),writes);assert_eq!(request,before);
        assert_eq!(crate::simulation_preview_defaults::read(&db,"WIND").unwrap(),installed);
    }
    #[test]
    fn wind_formal_economic_defaults_keep_all_other_source_checks_exact(){
        let (mut db,request,installed)=wind_bound_defaults_fixture();let before=request.clone();let writes=db.total_changes();
        assert_eq!(verify_bound_releases(&db,&request),Ok("CN".into()));
        for(pointer,value)in [
            ("/payload/sources/defaults/revision",json!(9)),("/payload/sources/defaults/modelCode",json!("PV")),
            ("/payload/sources/defaults/threshold",json!({"revision":1,"defaultRatio":"0.3"})),
            ("/payload/sources/defaults/defaults/formalProfiles/COMMERCIAL_INDUSTRIAL/generationUtilizationRatio",json!("0.81")),
            ("/payload/sources/defaults/defaults/ratedCapacityKva",json!("800")),
            ("/payload/sources/product/configurationVersion",json!("V2")),("/payload/sources/parameters/windRevision",json!(4)),
            ("/payload/equipment/hubHeightM",json!("32")),("/payload/equipment/curve/ratedMS",json!("9")),
            ("/payload/sources/location/provinceObjectId",json!("00000000-0000-4000-8000-000000000004")),
            ("/payload/sources/weather/artifactSha256",json!("c".repeat(64)))
        ]{let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;assert_eq!(verify_bound_releases(&db,&bad).unwrap_err(),"WIND_FORMAL_SOURCE_MISMATCH","{pointer}");}
        let mut unexpected=request.clone();unexpected["payload"]["sources"]["defaults"]["defaults"]["unexpectedPhysicalField"]=json!("1");
        assert_eq!(verify_bound_releases(&db,&unexpected).unwrap_err(),"WIND_FORMAL_SOURCE_MISMATCH");
        let mut full=request.clone();full["payload"]["sources"]["defaults"]=installed.clone();assert!(verify_bound_releases(&db,&full).is_err());
        assert_eq!(db.total_changes(),writes);assert_eq!(request,before);
        let mut legacy=installed;legacy["revision"]=json!(11);legacy["defaults"].as_object_mut().unwrap().remove("economicProfiles");
        crate::simulation_preview_defaults::install(&mut db,&legacy).unwrap();let mut old_shape=request;old_shape["payload"]["sources"]["defaults"]=legacy;
        assert_eq!(verify_bound_releases(&db,&old_shape),Ok("CN".into()));
    }
    #[test]
    fn wind_site_overrides_are_explicit_and_preserve_source_checks(){
        let profile=json!({"hubHeightM":"10","influenceFactor":"1"});
        let regional=json!({"calculationCoefficient":"0.2000"});
        let original=json!({"hubHeightM":"10","regionalCoefficient":"0.2000","influenceFactor":null});
        assert!(verify_wind_site(&original,&profile,&regional,&Value::Null).is_ok());
        let changed=json!({"hubHeightM":"80","regionalCoefficient":"0.3","influenceFactor":"1"});
        let overrides=json!({"hubHeightM":"80","regionalCoefficient":"0.3"});
        assert!(verify_wind_site(&changed,&profile,&regional,&overrides).is_ok());
        assert!(verify_wind_site(&changed,&profile,&regional,&Value::Null).is_err());
        for bad in [json!({"hubHeightM":"0"}),json!({"hubHeightM":80}),json!({"regionalCoefficient":"-0.1"}),json!({"regionalCoefficient":"NaN"}),json!({"ratedPowerKw":"200"}),json!({"hubHeightM":"80","regionalCoefficient":"0.4"})]{
            assert!(verify_wind_site(&changed,&profile,&regional,&bad).is_err());
        }
        let mut tampered=changed.clone();tampered["influenceFactor"]=json!("2");
        assert!(verify_wind_site(&tampered,&profile,&regional,&overrides).is_err());
        let low=json!({"hubHeightM":"8","regionalCoefficient":"0.2000","influenceFactor":null});
        assert!(verify_wind_site(&low,&profile,&regional,&json!({"hubHeightM":"8"})).is_ok());
        let edge=json!({"hubHeightM":"10.000000000000000000000001","regionalCoefficient":"0.2000","influenceFactor":"1"});
        assert!(verify_wind_site(&edge,&profile,&regional,&json!({"hubHeightM":"10.000000000000000000000001"})).is_ok());
        assert_eq!(profile["hubHeightM"],"10");assert_eq!(regional["calculationCoefficient"],"0.2000");
    }
    #[test]
    fn simulation_presets_resource_tilt_is_a_strategy_not_a_manufactured_national_angle(){
        let mut row=pv_record();row["configuration"]["parameters"]["tiltStrategy"]=json!("RESOURCE_REFERENCE");row["configuration"]["parameters"]["tiltDeg"]=Value::Null;let row=seal(row);
        validate_record(COUNTRY,PV,&row,false).unwrap();
        let db=database();let value=json!({"countryCode":COUNTRY,"category":PV,"projectType":PROJECT,"revision":2,"status":"PUBLISHED","items":[row.clone()]});
        install_current(&db,COUNTRY,PV,PROJECT,None,&value,&[record(1,"100"),dc_record()]).unwrap();
        assert_eq!(read_current(&db,COUNTRY,PV,PROJECT).unwrap()["items"][0]["configuration"]["parameters"]["tiltDeg"],Value::Null);
        for strategy in ["EXPLICIT","UNKNOWN"]{let mut bad=row.clone();bad["configuration"]["parameters"]["tiltStrategy"]=json!(strategy);assert!(validate_record(COUNTRY,PV,&seal(bad),false).is_err());}
    }
    #[test]
    fn simulation_presets_migration_only_adds_tables_keeps_old_project_and_personal_defaults() {
        let mut db=database();
        let down=include_str!("../../../../database/sqlite/migrations/000028_simulation_presets.down.sql");
        db.execute_batch(down).unwrap();
        db.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES('00000000-0000-4000-8000-000000000101','SINGLE_ENTERPRISE','2026-10-16T00:00:00Z')",[]).unwrap();
        db.execute("INSERT INTO platform_simulation_preview_default(model_code,revision,defaults_json) VALUES('PV',7,'{\"totalEfficiencyRatio\":\"0.82\",\"zero\":\"0\",\"unknown\":null}')",[]).unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        assert_eq!(db.query_row("SELECT defaults_json FROM platform_simulation_preview_default WHERE model_code='PV'",[],|r|r.get::<_,String>(0)).unwrap(),"{\"totalEfficiencyRatio\":\"0.82\",\"zero\":\"0\",\"unknown\":null}");
        assert_eq!(db.query_row("SELECT created_at FROM project WHERE project_id='00000000-0000-4000-8000-000000000101'",[],|r|r.get::<_,String>(0)).unwrap(),"2026-10-16T00:00:00Z");
        assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_head",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
    #[test]
    fn simulation_presets_install_reopens_without_network_and_history_is_not_current_revision() {
        let file=tempfile::NamedTempFile::new().unwrap();let mut db=Connection::open(file.path()).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");
        install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();drop(db);
        let db=Connection::open(file.path()).unwrap();assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),first);
        let old=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();
        install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&snapshot(4,vec![record(2,"200")],"PUBLISHED"),&[]).unwrap();
        assert_eq!(read_release(&db,COUNTRY,CATEGORY,record(1,"100")["releaseId"].as_str().unwrap()).unwrap(),record(1,"100"));
        let current=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();
        install_current(&db,COUNTRY,CATEGORY,PROJECT,current.as_ref(),&snapshot(5,vec![],"STOPPED"),&[]).unwrap();
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap()["items"],json!([]));
        assert_eq!(read_release(&db,COUNTRY,CATEGORY,record(1,"100")["releaseId"].as_str().unwrap()).unwrap()["configuration"]["parameters"]["oneWayLengthM"],"100");
    }
    #[test]
    fn simulation_presets_rejects_rollback_same_revision_conflict_and_different_scope() {
        let db=database();let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");
        install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();
        let old=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();
        for bad in [snapshot(1,vec![record(1,"100")],"PUBLISHED"),snapshot(2,vec![],"MISSING")]{
            assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&bad,&[]).is_err());
        }
        assert!(install_current(&db,"VN",CATEGORY,PROJECT,None,&first,&[]).is_err());
        assert!(install_current(&db,COUNTRY,CATEGORY,"RESIDENTIAL",None,&first,&[]).is_err());
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),first);
    }
    #[test]
    fn simulation_presets_cas_digest_release_identity_and_version_are_independent_checks() {
        let db=database();let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();
        let old=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();let next=snapshot(4,vec![record(2,"200")],"PUBLISHED");
        assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&next,&[]).is_err());
        let mut bad=next.clone();bad["items"][0]["contentSha256"]=json!("f".repeat(64));
        assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&bad,&[]).is_err());
        let changed_identity=snapshot(3,vec![record(1,"999")],"PUBLISHED");
        assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&changed_identity,&[]).is_err());
        install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&next,&[]).unwrap();let next_head=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();
        assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,next_head.as_ref(),&snapshot(5,vec![record(1,"100")],"PUBLISHED"),&[]).is_err());
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),next);
    }
    #[test]
    fn simulation_presets_late_failure_rolls_back_all_records_and_head() {
        let db=database();let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();
        let old=head(&db,COUNTRY,CATEGORY,PROJECT).unwrap();
        db.execute_batch("CREATE TRIGGER test_preset_fail BEFORE UPDATE ON platform_simulation_preset_head BEGIN SELECT RAISE(ABORT,'SYNTHETIC_LATE_FAILURE'); END;").unwrap();
        assert!(install_current(&db,COUNTRY,CATEGORY,PROJECT,old.as_ref(),&snapshot(4,vec![record(2,"200")],"PUBLISHED"),&[]).is_err());
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),first);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        assert!(db.is_autocommit());
    }
    #[test]
    fn simulation_presets_down_with_installed_content_refuses_without_erasing_it() {
        let db=database();let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");install_current(&db,COUNTRY,CATEGORY,PROJECT,None,&first,&[]).unwrap();
        let down=include_str!("../../../../database/sqlite/migrations/000028_simulation_presets.down.sql");
        assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK;").unwrap();
        assert_eq!(read_current(&db,COUNTRY,CATEGORY,PROJECT).unwrap(),first);
    }
}
