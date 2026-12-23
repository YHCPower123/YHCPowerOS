//! Direct consumer of the Backend-owned LOAD_POLICY Module Boundary.
use crate::load_project::{LoadInitializationRequest,LoadPolicySnapshot};
use serde::{Deserialize,Serialize};
use serde_json::{Value,json};
use rusqlite::{Connection,OptionalExtension,params,TransactionBehavior};

fn platform_request(kind:&str,country:&str,year:Option<u16>)->Result<String,String>{
 if !matches!(country,"CN"|"VN")||!matches!((kind,year),("current"|"configurations"|"rules",None)|("calendar",Some(1..=9999))){return Err("LOAD_PLATFORM_CACHE_REQUEST_INVALID".into());}
 Ok(json!({"kind":kind,"countryCode":country,"year":year}).to_string())
}
pub(crate) fn validate_platform_response(raw:&Value,kind:&str,country:&str,year:Option<u16>)->Result<(),String>{
 platform_request(kind,country,year)?;
 match kind{"current"=>parse_current(raw,country).map(|_|()),"configurations"=>validate_configurations(raw,country),"rules"=>validate_calculation_rules(raw,country),"calendar"=>parse_calendar_preset(raw,country,year.unwrap()).map(|_|()),_=>unreachable!()}
}
/// The rule body is the same closed shape that a project stores, so both share its contract.
fn validate_calculation_rules(raw:&Value,country:&str)->Result<(),String>{
 static VALIDATOR:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 let invalid=||"CALCULATION_RULE_RESPONSE_INVALID".to_string();
 let seats=raw.get("weatherSeats");
 if seats.is_some_and(|v|v.as_object().is_none_or(|v|v.len()>5000||v.iter().any(|(area,county)|uuid::Uuid::parse_str(area).is_err()||county.as_str().is_none_or(|v|uuid::Uuid::parse_str(v).is_err())))){return Err(invalid());}
 if raw.as_object().is_none_or(|v|v.len()!=if seats.is_some(){6}else{5}||!v.contains_key("gridCapacity")||!v.contains_key("monthWeights"))||raw["contractVersion"]!="1.0.0"||raw["countryCode"]!=country{return Err(invalid());}
 if raw["gridCapacity"].is_null(){return if raw["revision"].is_u64(){Ok(())}else{Err(invalid())};}
 let validator=VALIDATOR.get_or_init(||{
  let workspace:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1/schema.json")).map_err(|e|e.to_string())?;
  let rule=workspace.pointer("/properties/input/properties/common/properties/capacityRule").ok_or("CALCULATION_RULE_CONTRACT_MISSING")?;
  jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(rule).map_err(|e|e.to_string())
 }).as_ref().map_err(Clone::clone)?;
 if validator.is_valid(&json!({"revision":raw["revision"],"gridCapacity":raw["gridCapacity"],"monthWeights":raw["monthWeights"]})){Ok(())}else{Err(invalid())}
}
pub(crate) fn read_platform_cache(db:&Connection,context:&str,kind:&str,country:&str,year:Option<u16>)->Result<Option<Value>,String>{
 let key=platform_request(kind,country,year)?;
 let raw:Option<String>=db.query_row("SELECT response_json FROM platform_load_policy_cache WHERE context_key=?1 AND request_key=?2",params![context,key],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
 let value=raw.map(|raw|serde_json::from_str::<Value>(&raw).map_err(|_|"LOAD_PLATFORM_CACHE_RESPONSE_INVALID".to_string())).transpose()?;
 if let Some(value)=&value{validate_platform_response(value,kind,country,year)?;}Ok(value)
}
pub(crate) fn save_platform_cache(db:&mut Connection,context:&str,kind:&str,country:&str,year:Option<u16>,previous:Option<&Value>,value:&Value)->Result<(),String>{
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
 write_platform_cache(&tx,context,kind,country,year,previous,value)?;
 tx.commit().map_err(|e|e.to_string())
}
pub(crate) fn write_platform_cache(db:&Connection,context:&str,kind:&str,country:&str,year:Option<u16>,previous:Option<&Value>,value:&Value)->Result<(),String>{
 validate_platform_response(value,kind,country,year)?;let key=platform_request(kind,country,year)?;
 if read_platform_cache(db,context,kind,country,year)?.as_ref()!=previous{return Err("LOAD_PLATFORM_CACHE_TARGET_CHANGED".into());}
 db.execute("INSERT INTO platform_load_policy_cache(context_key,request_key,response_json) VALUES(?1,?2,?3) ON CONFLICT(context_key,request_key) DO UPDATE SET response_json=excluded.response_json",params![context,key,value.to_string()]).map_err(|e|e.to_string())?;Ok(())
}

#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProductionSchedule {
 pub normal_daily_variation:String,
 pub normal_hourly_variation:String,
 pub holiday_daily_variation:String,
 pub holiday_hourly_variation:String,
 pub non_production_load_ratio:String,
}
#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct DefaultParameters {
 #[serde(default,skip_serializing_if="Option::is_none",deserialize_with="present_configuration_info")]
 pub configuration_info:Option<ConfigurationInfo>,
 pub production_schedule:ProductionSchedule,
 #[serde(default,skip_serializing_if="Option::is_none",deserialize_with="present_monthly_profile")]
 pub monthly_profile:Option<MonthlyProfile>,
 #[serde(default,skip_serializing_if="Option::is_none",deserialize_with="present_calendar")]
 pub production_calendar:Option<ProductionCalendar>,
 #[serde(default,skip_serializing_if="Option::is_none")]
 pub production_settings:Option<Value>,
}
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct MonthlyProfile {
 pub profile_id:String,pub base_ratios_percent:Vec<String>,
 #[serde(default,skip_serializing_if="Option::is_none",deserialize_with="present_monthly_amplitudes")]
 pub new_project_random_amplitude_percent:Option<Vec<String>>,
}
fn present_monthly_amplitudes<'de,D:serde::Deserializer<'de>>(deserializer:D)->Result<Option<Vec<String>>,D::Error>{
 Vec::<String>::deserialize(deserializer).map(Some)
}
#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ConfigurationInfo {pub description:String,pub shift_category:String}
fn present_configuration_info<'de,D:serde::Deserializer<'de>>(deserializer:D)->Result<Option<ConfigurationInfo>,D::Error>{
 use serde::de::Error;
 let info=ConfigurationInfo::deserialize(deserializer)?;
 if info.description.chars().count()>1000||!["正常白班","白班+晚班","晚班+夜班","三班两倒","其他排班"].contains(&info.shift_category.as_str()){return Err(D::Error::custom("LOAD_CONFIGURATION_METADATA_INVALID"));}
 Ok(Some(info))
}
// Omission is legacy-compatible; a present field must be an object, never null.
fn present_monthly_profile<'de,D:serde::Deserializer<'de>>(deserializer:D)->Result<Option<MonthlyProfile>,D::Error>{
 MonthlyProfile::deserialize(deserializer).map(Some)
}

#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProductionCalendar {pub country_code:String,pub calendar_version:String,pub years:Vec<CalendarYear>}
#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct CalendarYear {pub year:u16,pub document_number:String,pub published_date:Option<String>,pub source_url:Option<String>,pub evidence_url:Option<String>,
 #[serde(default,skip_serializing_if="Option::is_none")]
 pub source_kind:Option<String>,
 pub coverage_status:String,pub holidays:Vec<String>,pub adjusted_workdays:Vec<String>,pub holiday_groups:Vec<HolidayGroup>}
#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct HolidayGroup {pub id:String,pub name:String,pub year:u16,pub start_date:String,pub end_date:String,pub dates:Vec<String>}
fn present_calendar<'de,D:serde::Deserializer<'de>>(deserializer:D)->Result<Option<ProductionCalendar>,D::Error>{
 let raw=Value::deserialize(deserializer)?;
 parse_calendar(&raw).map(Some).map_err(serde::de::Error::custom)
}
pub(crate) fn parse_calendar(raw:&Value)->Result<ProductionCalendar,String>{
  let schema:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/load-policy/v1/schema.json")).map_err(|e|e.to_string())?;
  let standalone=json!({"$schema":schema["$schema"],"$defs":schema["$defs"],"$ref":"#/$defs/ProductionCalendar"});
  let validator=jsonschema::options().with_draft(jsonschema::Draft::Draft202012).should_validate_formats(true).build(&standalone).map_err(|e|e.to_string())?;
  if !validator.is_valid(&raw){return Err("LOAD_CALENDAR_INVALID".into());}
  let value:ProductionCalendar=serde_json::from_value(raw.clone()).map_err(|e|e.to_string())?;
  use std::collections::HashSet;
  let years=value.years.iter().map(|y|y.year).collect::<HashSet<_>>();
  if years.len()!=value.years.len(){return Err("LOAD_CALENDAR_INVALID".into());}
  if value.calendar_version=="CN_PUBLIC_HOLIDAYS_2025_2026_V1"&&(value.country_code!="CN"||years.len()!=2||!years.contains(&2025)||!years.contains(&2026)){return Err("LOAD_CALENDAR_INVALID".into());}
  for row in &value.years {
   if row.source_kind.as_deref()==Some("MANUAL")&&value.calendar_version!="USER_PRODUCTION_CALENDAR_V1"
    ||row.source_kind.is_none()&&(row.document_number.is_empty()||row.published_date.is_none()||row.source_url.is_none()||row.evidence_url.is_none()){return Err("LOAD_CALENDAR_INVALID".into());}
   if row.source_kind.as_deref()==Some("SIMULATED")&&(value.country_code!="CN"||!matches!(value.calendar_version.as_str(),"SIMULATED_CN_FIXED_V1"|"USER_PRODUCTION_CALENDAR_V1")||!row.document_number.is_empty()||row.published_date.is_some()||row.source_url.is_some()||row.evidence_url.is_some()){return Err("LOAD_CALENDAR_INVALID".into());}
   let holidays:HashSet<_>=row.holidays.iter().collect();let workdays:HashSet<_>=row.adjusted_workdays.iter().collect();
   let prefix=format!("{:04}-",row.year);let mut ids=HashSet::new();let mut dates=HashSet::new();
   if holidays.iter().chain(workdays.iter()).any(|d|!d.starts_with(&prefix))||!holidays.is_disjoint(&workdays){return Err("LOAD_CALENDAR_INVALID".into());}
   for group in &row.holiday_groups {
    if group.year!=row.year||!group.id.starts_with(&format!("{}-{}-",value.country_code,row.year))||!ids.insert(&group.id)
     ||group.dates.iter().min()!=Some(&group.start_date)||group.dates.iter().max()!=Some(&group.end_date)
     ||group.dates.iter().any(|d|!d.starts_with(&prefix)||!dates.insert(d)){return Err("LOAD_CALENDAR_INVALID".into());}
   }
   if dates!=holidays{return Err("LOAD_CALENDAR_INVALID".into());}
  }
  Ok(value)
}
pub(crate) fn parse_calendar_preset(raw:&Value,country:&str,year:u16)->Result<Option<ProductionCalendar>,String>{
 if raw.as_object().is_none_or(|v|v.len()!=3)||raw["countryCode"]!=country{return Err("LOAD_CALENDAR_INVALID".into());}
 if raw["status"]=="MISSING"&&raw["calendar"].is_null(){return Ok(None);}
 if raw["status"]!="AVAILABLE"{return Err("LOAD_CALENDAR_INVALID".into());}
 let value=parse_calendar(&raw["calendar"])?;
 if value.country_code!=country||value.years.len()!=1||value.years[0].year!=year{return Err("LOAD_CALENDAR_INVALID".into());}
 Ok(Some(value))
}

#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct CurrentPolicy {
 pub contract_version:String,pub country_code:String,pub scope:Value,pub status:String,pub revision:u64,
 pub policy_snapshot:Option<LoadPolicySnapshot>,pub default_parameters:Option<DefaultParameters>,
}
pub fn parse_current(raw:&Value,country:&str)->Result<CurrentPolicy,String>{
 let invalid=||"LOAD_POLICY_RESPONSE_INVALID".to_string();
 let schema:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/load-policy/v1/schema.json")).map_err(|_|invalid())?;
 let validator=jsonschema::options().with_draft(jsonschema::Draft::Draft202012).should_validate_formats(true).build(&schema).map_err(|_|invalid())?;
 if !validator.is_valid(raw){return Err(invalid());}
 let value:CurrentPolicy=serde_json::from_value(raw.clone()).map_err(|_|invalid())?;
 if value.policy_snapshot.as_ref().is_some_and(|p|crate::load_project::validate_policy(p).is_err()){return Err(invalid());}
 if value.default_parameters.as_ref().and_then(|d|d.production_settings.as_ref()).is_some_and(|s|!settings_valid(s)){return Err(invalid());}
 if value.default_parameters.as_ref().and_then(|d|d.production_settings.as_ref()).and_then(|s|s["holidaySelections"].as_object()).is_some_and(|s|s.keys().any(|k|!k.starts_with(&format!("{country}-")))){return Err(invalid());}
 if value.default_parameters.as_ref().and_then(|d|d.production_calendar.as_ref()).is_some_and(|c|c.country_code!=country){return Err(invalid());}
 if value.country_code!=country||value.revision>9_007_199_254_740_991||value.policy_snapshot.as_ref().is_some_and(|p|p.policy_version!=value.revision.to_string()){return Err(invalid());}
 Ok(value)
}
pub(crate) fn validate_configurations(raw:&Value,country:&str)->Result<(),String>{
 let invalid=||"LOAD_POLICY_RESPONSE_INVALID".to_string();
 if raw.as_object().is_none_or(|v|v.len()!=3)||raw["countryCode"]!=country{return Err(invalid());}
 let items=raw["items"].as_array().ok_or_else(invalid)?;
 let default_id=if raw["systemDefaultId"].is_null(){None}else{Some(raw["systemDefaultId"].as_str().ok_or_else(invalid)?)};
 let mut ids=std::collections::HashSet::new();let mut defaults=vec![];
 for row in items{
  if row.as_object().is_none_or(|v|v.len()!=4){return Err(invalid());}
  let id=row["policyId"].as_str().ok_or_else(invalid)?;
  uuid::Uuid::parse_str(id).map_err(|_|invalid())?;
  let name=row["name"].as_str().ok_or_else(invalid)?;
  if name.is_empty()||name.trim()!=name||name.chars().count()>120||!ids.insert(id){return Err(invalid());}
  let flag=row["systemDefault"].as_bool().ok_or_else(invalid)?;
  let current=parse_current(&row["current"],country)?;
  if current.status!="PUBLISHED"||current.policy_snapshot.as_ref().is_none_or(|p|p.policy_id!=id){return Err(invalid());}
  if flag{defaults.push(id);}
 }
 if defaults.as_slice()!=default_id.into_iter().collect::<Vec<_>>().as_slice(){return Err(invalid());}
 Ok(())
}
fn settings_valid(settings:&Value)->bool{
 let Some(shifts)=settings["shifts"].as_array() else{return false};
 let mut ids=std::collections::HashSet::new();let mut occupied=[false;24];
 for shift in shifts{
  let Some(id)=shift["id"].as_str() else{return false};
  if !ids.insert(id){return false;}
  let (Some(start),Some(end))=(shift["startHour"].as_u64(),shift["endHour"].as_u64()) else{return false};
  if start==end||(start==24&&end==0)||start>24||end>24{return false;}
  if shift["enabled"]==true{
   for hour in 0..24{
    let active=if start<end{hour>=start&&hour<end}else{hour>=start||hour<end};
    if active&&occupied[hour as usize]{return false;}
    occupied[hour as usize]|=active;
   }
  }
 }
 ids.len()==4
}
/// The same captured schedule is used by project adoption and tool preview.
pub(crate) fn percentage_input(defaults:&DefaultParameters,seed:Option<&str>)->Result<Value,String>{
 let profile=defaults.monthly_profile.as_ref().ok_or("LOAD_MONTHLY_PROFILE_REQUIRED")?;
 let settings=defaults.production_settings.as_ref().ok_or("LOAD_PRODUCTION_SETTINGS_REQUIRED")?;
 let rows=settings["shifts"].as_array().ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?;
 let mut bases=vec![];let mut amplitudes=vec![];
 for id in ["morning","afternoon","evening","night"]{
  let row=rows.iter().find(|row|row["id"]==id).ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?;
  bases.push(row["baseLoadRatioPercent"].as_str().ok_or("LOAD_CONFIGURATION_PERCENTAGES_REQUIRED")?.to_string());
  if seed.is_some(){amplitudes.push(row["newProjectRandomAmplitudePercent"].as_str().ok_or("LOAD_CONFIGURATION_PERCENTAGES_REQUIRED")?.to_string());}
 }
 let mut input=json!({"operation":if seed.is_some(){"CAPTURE_CONFIGURATION_PERCENTAGES"}else{"COMPOSE_CONFIGURATION_PERCENTAGES"},"monthlyBaseRatiosPercent":profile.base_ratios_percent,"shiftBaseRatiosPercent":bases});
 if let Some(seed)=seed{input["seed"]=json!(seed);input["monthlyAmplitudesPercent"]=json!(profile.new_project_random_amplitude_percent.as_ref().ok_or("LOAD_CONFIGURATION_PERCENTAGES_REQUIRED")?);input["shiftAmplitudesPercent"]=json!(amplitudes);}
 else{input["monthlyOffsetsPercent"]=json!(vec!["0";12]);input["shiftOffsetsPercent"]=json!(vec!["0";4]);}
 Ok(input)
}
/// Omitted settings preserve legacy snapshots rather than inventing a schedule.
pub(crate) fn configured_schedule(defaults:&DefaultParameters,ratios:&crate::load_project::ShiftRatios)->Result<Value,String>{
 let mut schedule=serde_json::to_value(&defaults.production_schedule).map_err(|e|e.to_string())?;
 let Some(settings)=defaults.production_settings.as_ref() else{return Ok(schedule)};
 if !settings_valid(settings){return Err("LOAD_PRODUCTION_SETTINGS_INVALID".into());}
 for key in ["restLoadRatio","statutoryHolidayEnabled"]{schedule[key]=settings[key].clone();}
 if let Some(selections)=settings.get("holidaySelections"){schedule["holidaySelections"]=selections.clone();}
 schedule["weekendLoadRatio"]=settings["weekendRatio"].clone();
 schedule["statutoryHolidayLoadRatio"]=settings["statutoryHolidayRatio"].clone();
 schedule["weekendMode"]=if settings["weeklyRestType"]=="无休"{json!("不休")}else{settings["weeklyRestType"].clone()};
 // With explicit intervals this label does not select or invent production hours.
 // The professional kernel accepts its existing preset labels only.
 let label=settings["shiftType"].as_str().ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?;
 schedule["shiftType"]=json!(if matches!(label,"白班"|"白班+晚班"|"白班+晚班+夜班"|"白班+夜班"|"晚班+夜班"|"24小时连续生产"){label}else{"白班"});
 let mut shifts=vec![];
 for id in ["morning","afternoon","evening","night"]{
  let mut row=settings["shifts"].as_array().ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?.iter().find(|r|r["id"]==id).ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?.clone();
  // Configuration percentages describe capture inputs, not plugin schedule keys.
  if let Some(object)=row.as_object_mut(){
   object.remove("baseLoadRatioPercent");object.remove("newProjectRandomAmplitudePercent");
  }
  if row["startHour"]==24 {row["startHour"]=json!(0);}
  shifts.push(row);
 }
 let ratios=serde_json::to_value(ratios).map_err(|e|e.to_string())?;
 for row in &mut shifts{let id=row["id"].as_str().ok_or("LOAD_PRODUCTION_SETTINGS_INVALID")?.to_string();row["loadRatio"]=ratios[&id].clone();}
 let handovers=shifts.iter().enumerate().map(|(i,row)|{
  let end=row["endHour"].as_u64().unwrap()%24;let next=&shifts[(i+1)%4];
  let gap=(next["startHour"].as_u64().unwrap()+24-end)%24;
  json!({"id":row["id"],"enabled":gap>0,"startHour":end,"endHour":end+1,"loadRatio":settings["restLoadRatio"]})
 }).collect::<Vec<_>>();
 schedule["shifts"]=json!(shifts);schedule["handovers"]=json!(handovers);
 Ok(schedule)
}
#[derive(Debug,Clone,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct PublishedLoadInitializationRequest {
 pub operation_id:String,pub country_code:String,pub policy_snapshot:LoadPolicySnapshot,pub default_parameters:DefaultParameters,
}
impl PublishedLoadInitializationRequest {
 pub fn initialization(&self)->LoadInitializationRequest{LoadInitializationRequest{operation_id:self.operation_id.clone(),policy_snapshot:self.policy_snapshot.clone()}}
 pub fn validate(&self)->Result<(),String>{
  let revision=self.policy_snapshot.policy_version.parse::<u64>().map_err(|_|"LOAD_POLICY_RESPONSE_INVALID".to_string())?;
  parse_current(&json!({"contractVersion":"1.0.0","countryCode":self.country_code,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"status":"PUBLISHED","revision":revision,"policySnapshot":self.policy_snapshot,"defaultParameters":self.default_parameters}),&self.country_code)?;
  crate::load_project::validate_request(&self.initialization())
 }
}
#[cfg(test)] mod tests {
 use super::*;
 use serde_json::{Value,json};
 fn published()->Value{serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone()}
 #[test] fn configuration_catalog_rejects_unpaired_defaults_duplicate_ids_and_foreign_current(){
  let current=published();let id=current["policySnapshot"]["policyId"].as_str().unwrap();
  let raw=json!({"countryCode":"CN","systemDefaultId":id,"items":[{"policyId":id,"name":"真实配置名","systemDefault":true,"current":current}]});
  validate_configurations(&raw,"CN").unwrap();
  let mut bad=raw.clone();bad["systemDefaultId"]=Value::Null;assert!(validate_configurations(&bad,"CN").is_err());
  let mut bad=raw.clone();let row=bad["items"][0].clone();bad["items"].as_array_mut().unwrap().push(row);assert!(validate_configurations(&bad,"CN").is_err());
  assert!(validate_configurations(&raw,"VN").is_err());
 }
 #[test] fn captures_configured_month_and_shift_ranges_without_fixed_old_bounds(){
  let mut raw=published();raw["policySnapshot"]["afternoon"]=json!({"low":"0.8","high":"1.2"});raw["policySnapshot"]["monthly"]=json!({"low":"0.85","high":"1.15"});
  let current=parse_current(&raw,"CN").expect("approved configurable ranges");
  let req=LoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),policy_snapshot:current.policy_snapshot.unwrap()};
  let prepared=crate::load_project::prepare_new_initialization(&req).expect("capture configurable ranges");
  assert!(prepared.monthly_multipliers.unwrap().iter().all(|s|s.parse::<f64>().is_ok_and(|v|(0.85..=1.15).contains(&v))));
  assert_eq!(prepared.base_ratios.morning,"1.000000");
 }
 #[test] fn calendar_manual_year_preserves_padded_gregorian_dates(){
  let mut raw=published();raw["countryCode"]=json!("TH");
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"TH","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{
   "year":27,"sourceKind":"MANUAL","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE",
   "holidays":["0027-01-01"],"adjustedWorkdays":[],"holidayGroups":[{"id":"TH-27-NEW_YEAR","name":"User holiday","year":27,"startDate":"0027-01-01","endDate":"0027-01-01","dates":["0027-01-01"]}]
  }]});
  let current=parse_current(&raw,"TH").expect("valid four-digit ISO business date");
  assert_eq!(serde_json::to_value(current.default_parameters.unwrap()).unwrap(),raw["defaultParameters"]);
 }
 #[test] fn calendar_manual_national_year_preserves_null_reference_and_explicit_country(){
  let mut raw=published();raw["countryCode"]=json!("TH");
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"TH","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{
   "year":2027,"sourceKind":"MANUAL","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE",
   "holidays":["2027-01-01"],"adjustedWorkdays":["2027-01-04"],"holidayGroups":[{"id":"TH-2027-NEW_YEAR","name":"User holiday","year":2027,"startDate":"2027-01-01","endDate":"2027-01-01","dates":["2027-01-01"]}]
  }]});
  let value=parse_current(&raw,"TH").expect("manual other-country source must be supported");
  assert_eq!(serde_json::to_value(value.default_parameters.unwrap()).unwrap(),raw["defaultParameters"]);
  raw["countryCode"]=json!("CN");assert!(parse_current(&raw,"CN").is_err());
 }

 #[test] fn calendar_source_survives_sqlite_reopen_and_rejects_foreign_binding(){
  let mut raw=published();
  let years:Vec<Value>=[2025,2026].into_iter().map(|year|json!({
   "year":year,"documentNumber":"TEST ONLY","publishedDate":format!("{}-11-01",year-1),
   "sourceUrl":"https://example.test/notice","evidenceUrl":"https://example.test/evidence","coverageStatus":"COMPLETE",
   "holidays":[format!("{year}-01-01")],"adjustedWorkdays":[format!("{year}-01-04")],
   "holidayGroups":[{"id":format!("CN-{year}-NEW_YEAR"),"name":"Test holiday","year":year,
    "startDate":format!("{year}-01-01"),"endDate":format!("{year}-01-01"),"dates":[format!("{year}-01-01")]}]
  })).collect();
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"CN","calendarVersion":"CN_PUBLIC_HOLIDAYS_2025_2026_V1","years":years});
  if let Ok(path)=std::env::var("YHC_LOAD_CALENDAR_SOURCE"){
   let mut source:Value=serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
   source["countryCode"]=json!("CN");raw["defaultParameters"]["productionCalendar"]=source;
  }
  let current=parse_current(&raw,"CN").expect("explicit valid calendar must be consumed");
  let req=PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:"CN".into(),
    policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:current.default_parameters.unwrap()};
  let path=std::env::temp_dir().join(format!("yhcpower-calendar-{}.sqlite",uuid::Uuid::new_v4()));
  let id;
  {let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   id=crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap().project_id;}
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();
   assert_eq!(serde_json::to_value(crate::load_project::read_defaults(&db,&id).unwrap().unwrap().default_parameters).unwrap(),raw["defaultParameters"]);}
  std::fs::remove_file(path).unwrap();
  raw["countryCode"]=json!("VN");assert!(parse_current(&raw,"VN").is_err());
  raw["countryCode"]=json!("CN");raw["defaultParameters"]["productionCalendar"]=Value::Null;
  assert!(serde_json::from_value::<DefaultParameters>(raw["defaultParameters"].clone()).is_err());
 }

 #[test] fn monthly_boundary_keeps_explicit_values_and_does_not_invent_legacy_weights(){
  assert!(parse_current(&published(),"CN").unwrap().default_parameters.unwrap().monthly_profile.is_none());
  let mut raw=published();
  let weights=json!(["85","70","95","100","105","110","115","115","110","100","95","100"]);
  raw["defaultParameters"]["monthlyProfile"]=json!({"profileId":"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1","baseRatiosPercent":weights});
  let value=parse_current(&raw,"CN").unwrap();
  assert_eq!(serde_json::to_value(value.default_parameters.unwrap().monthly_profile.unwrap()).unwrap(),raw["defaultParameters"]["monthlyProfile"]);
  for invalid in [json!(["100"]),json!(null),json!([100,100,100,100,100,100,100,100,100,100,100,100])]{let mut bad=raw.clone();bad["defaultParameters"]["monthlyProfile"]["baseRatiosPercent"]=invalid;assert!(parse_current(&bad,"CN").is_err());}
  for invalid in ["0","NaN","1e2","100.0000001"]{let mut bad=raw.clone();bad["defaultParameters"]["monthlyProfile"]["baseRatiosPercent"][0]=json!(invalid);assert!(parse_current(&bad,"CN").is_err());}
 }
 #[test] fn published_maps_snapshot_and_defaults_without_coercion(){
  let mut raw=published();raw["defaultParameters"]["productionSchedule"]["normalDailyVariation"]=json!("0");
  let value=parse_current(&raw,"CN").unwrap();assert_eq!(value.policy_snapshot.unwrap().policy_id,"00000000-0000-4000-8000-000000000901");
  assert_eq!(value.default_parameters.unwrap().production_schedule.normal_daily_variation,"0");
 }
 #[test] fn evening_night_category_preserves_other_parameters(){
  let mut raw=published();let schedule=raw["defaultParameters"]["productionSchedule"].clone();
  raw["defaultParameters"]["configurationInfo"]=json!({"description":"夜间生产","shiftCategory":"晚班+夜班"});
  let saved=serde_json::to_value(parse_current(&raw,"CN").unwrap().default_parameters.unwrap()).unwrap();
  assert_eq!(saved,raw["defaultParameters"]);assert_eq!(saved["productionSchedule"],schedule);
 }
 #[test] fn explicit_shift_percentages_roundtrip_but_are_not_plugin_schedule_fields(){
  let mut raw=published();
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"白班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[
   {"id":"morning","enabled":true,"startHour":8,"endHour":12,"baseLoadRatioPercent":"100","newProjectRandomAmplitudePercent":"0"},
   {"id":"afternoon","enabled":true,"startHour":13,"endHour":18,"baseLoadRatioPercent":"100","newProjectRandomAmplitudePercent":"10"},
   {"id":"evening","enabled":false,"startHour":19,"endHour":23,"baseLoadRatioPercent":"80","newProjectRandomAmplitudePercent":"10"},
   {"id":"night","enabled":false,"startHour":0,"endHour":6,"baseLoadRatioPercent":"70","newProjectRandomAmplitudePercent":"10"}]});
  let defaults=parse_current(&raw,"CN").unwrap().default_parameters.unwrap();
  assert_eq!(serde_json::to_value(&defaults).unwrap(),raw["defaultParameters"]);
  let ratios=crate::load_project::ShiftRatios{morning:"1.050000".into(),afternoon:"0.950000".into(),evening:"0.800000".into(),night:"0.700000".into()};
  let schedule=configured_schedule(&defaults,&ratios).unwrap();
  for (i,expected) in ["1.050000","0.950000","0.800000","0.700000"].iter().enumerate(){
   let row=&schedule["shifts"][i];
   assert_eq!(row.as_object().unwrap().len(),5);assert_eq!(row["loadRatio"],*expected);
  }
  for key in ["baseLoadRatioPercent","newProjectRandomAmplitudePercent"]{
   let mut bad=raw.clone();bad["defaultParameters"]["productionSettings"]["shifts"][0].as_object_mut().unwrap().remove(key);assert!(parse_current(&bad,"CN").is_err());
   let mut bad=raw.clone();bad["defaultParameters"]["productionSettings"]["shifts"][0][key]=Value::Null;assert!(parse_current(&bad,"CN").is_err());
  }
 }
 #[test] fn monthly_amplitudes_boundary_retains_explicit_values_and_legacy_absence(){
  let mut raw=published();
  raw["defaultParameters"]["monthlyProfile"]=json!({"profileId":"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1","baseRatiosPercent":vec!["90";12]});
  let original=raw.clone();
  assert_eq!(serde_json::to_value(parse_current(&raw,"CN").unwrap().default_parameters.unwrap()).unwrap(),original["defaultParameters"]);
  raw["defaultParameters"]["monthlyProfile"]["newProjectRandomAmplitudePercent"]=json!(["0","1","2","3","4","5","6","7","8","9","10","10.123456"]);
  assert_eq!(serde_json::to_value(parse_current(&raw,"CN").unwrap().default_parameters.unwrap()).unwrap(),raw["defaultParameters"]);
  raw["defaultParameters"]["monthlyProfile"]["newProjectRandomAmplitudePercent"]=json!(vec!["1000";12]);
  assert!(parse_current(&raw,"CN").is_ok());
  for invalid in [Value::Null,json!(vec!["10";11]),json!(vec!["10";13]),json!(vec![10;12]),json!(vec!["-1";12]),json!(vec!["NaN";12]),json!(vec!["1e1";12]),json!(vec!["10.0000001";12]),json!(vec!["1".repeat(65);12])]{
   let mut bad=raw.clone();bad["defaultParameters"]["monthlyProfile"]["newProjectRandomAmplitudePercent"]=invalid;assert!(parse_current(&bad,"CN").is_err());
  }
 }
 #[test] fn missing_and_mismatched_publication_never_supply_old_values(){
  let raw:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap();
  assert!(parse_current(&raw["currents"][0],"CN").unwrap().policy_snapshot.is_none());
  assert!(parse_current(&published(),"VN").is_err());
  for (key,wrong) in [("revision",json!(2)),("status",json!("MISSING"))]{let mut v=published();v[key]=wrong;assert!(parse_current(&v,"CN").is_err());}
  let mut v=published();v["policySnapshot"]["loadAlgorithmVersion"]=json!("unsupported");assert!(parse_current(&v,"CN").is_err());
  v=published();v["defaultParameters"]["productionSchedule"]["normalDailyVariation"]=json!(0.2);assert!(parse_current(&v,"CN").is_err());
 }
 fn request()->PublishedLoadInitializationRequest {
  let current=parse_current(&published(),"CN").unwrap();
  PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:"CN".into(),policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:current.default_parameters.unwrap()}
 }
 fn database()->rusqlite::Connection{let mut db=rusqlite::Connection::open_in_memory().unwrap();db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}
 #[test] fn defaults_failure_rolls_back_project_seed_and_all_values(){
  let mut db=database();let req=request();
  db.execute_batch("CREATE TRIGGER fail_defaults BEFORE INSERT ON project_load_defaults BEGIN SELECT RAISE(ABORT,'defaults-failed'); END;").unwrap();
  assert!(crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap_err().contains("defaults-failed"));
  for table in ["project","project_load_initialization","project_load_defaults"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);}
  db.execute_batch("DROP TRIGGER fail_defaults;").unwrap();
  let p=crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap();
  let saved=crate::load_project::read_initialization(&db,&p.project_id).unwrap();
  assert_eq!(crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap(),p);
  assert_eq!(crate::load_project::read_initialization(&db,&p.project_id).unwrap(),saved);
  let mut changed=req.clone();changed.default_parameters.production_schedule.normal_daily_variation="0".into();
  assert_eq!(crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&changed).unwrap_err(),"LOAD_OPERATION_CONFLICT");
 }
 #[test] fn saved_defaults_reopen_and_new_meter_preserves_manual_zero(){
  let path=std::env::temp_dir().join(format!("yhcpower-load-defaults-{}.sqlite",uuid::Uuid::new_v4()));
  let req=request();let id;
  {let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   id=crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap().project_id;
  }
  {let mut db=crate::working_draft::open_initialized_database(&path).unwrap();
   let defaults=crate::load_project::read_defaults(&db,&id).unwrap().unwrap();assert_eq!(defaults.default_parameters,req.default_parameters);
   let content=crate::load_project::MeterLoadContent{parameters:json!({"productionSchedule":{"normalDailyVariation":0},"keep":"exact"}),ratio_overrides:Default::default(),legacy_base_ratios:None};
   let saved=crate::load_project::save_meter(&mut db,&id,"meter",None,&content).unwrap();
   assert_eq!(saved.content.parameters["productionSchedule"]["normalDailyVariation"],0);
   assert_eq!(saved.content.parameters["productionSchedule"]["normalHourlyVariation"],json!(req.default_parameters.production_schedule.normal_hourly_variation));
   assert_eq!(saved.content.parameters["keep"],"exact");
   let mut edited=saved.content.clone();edited.parameters["productionSchedule"]["normalHourlyVariation"]=json!("0");
   let saved=crate::load_project::save_meter(&mut db,&id,"meter",Some(1),&edited).unwrap();assert_eq!(saved.content,edited);
   assert_eq!(crate::load_project::read_meter(&db,&id,"meter").unwrap().unwrap(),saved);
  }
  std::fs::remove_file(&path).unwrap();
 }
 #[test] fn old_projects_and_stage_two_do_not_gain_defaults_and_copy_keeps_exact_publication(){
  let mut db=database();let req=request();
  let old=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();assert!(crate::load_project::read_defaults(&db,&old.project_id).unwrap().is_none());
  let stage2=crate::working_draft::create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&req.initialization())).unwrap();assert!(crate::load_project::read_defaults(&db,&stage2.project_id).unwrap().is_none());
  assert_eq!(crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap_err(),"LOAD_OPERATION_CONFLICT");
  let source=crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&request()).unwrap();
  {let tx=db.transaction().unwrap();crate::load_project::copy_saved_load_values(&tx,&source.project_id,&old.project_id,&uuid::Uuid::new_v4().to_string()).unwrap();tx.commit().unwrap();}
  let a=crate::load_project::read_defaults(&db,&source.project_id).unwrap().unwrap();let b=crate::load_project::read_defaults(&db,&old.project_id).unwrap().unwrap();
  assert_eq!(a.default_parameters,b.default_parameters);assert_eq!(a.policy_id,b.policy_id);assert_eq!(a.policy_version,b.policy_version);assert_eq!(b.project_id,old.project_id);
  db.execute("DELETE FROM project_load_defaults WHERE project_id=?1",[&old.project_id]).unwrap();assert_eq!(crate::load_project::read_defaults(&db,&old.project_id).unwrap_err(),"LOAD_DEFAULTS_CORRUPT");
 }
}
