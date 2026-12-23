//! Personal configuration workflow; separate from projects and platform authority.
use crate::load_policy::{CurrentPolicy,parse_current};
use rusqlite::{Connection,OptionalExtension,TransactionBehavior,params};
use serde::{Deserialize,Serialize};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct PersonalConfiguration {
 pub id:String,pub country_code:String,pub name:String,pub revision:i64,pub source_policy_id:String,pub current:CurrentPolicy,
}
fn digest(text:&str)->String{format!("{:x}",Sha256::digest(text.as_bytes()))}
fn validated(raw:&Value,country:&str)->Result<CurrentPolicy,String>{
 let value=parse_current(raw,country)?;
 if value.status!="PUBLISHED"{return Err("LOAD_CONFIGURATION_UNAVAILABLE".into());}
 Ok(value)
}
fn exact(text:String,hash:String,country:&str)->Result<CurrentPolicy,String>{
 if digest(&text)!=hash{return Err("LOAD_CONFIGURATION_CORRUPT".into());}
 validated(&serde_json::from_str(&text).map_err(|_|"LOAD_CONFIGURATION_CORRUPT")?,country)
}
pub fn list(db:&Connection,country:&str)->Result<Vec<PersonalConfiguration>,String>{
 if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase()){return Err("LOAD_POLICY_COUNTRY_INVALID".into());}
 let mut statement=db.prepare("SELECT configuration_id,display_name,revision,source_policy_id,current_json,current_hash FROM personal_load_configuration WHERE country_code=?1 ORDER BY display_name,configuration_id").map_err(|e|e.to_string())?;
 let rows=statement.query_map([country],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,i64>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?))).map_err(|e|e.to_string())?;
 rows.map(|r|{let(id,name,revision,source_policy_id,text,hash)=r.map_err(|e|e.to_string())?;Ok(PersonalConfiguration{id,country_code:country.into(),name,revision,source_policy_id,current:exact(text,hash,country)?})}).collect()
}
pub fn save(db:&mut Connection,country:&str,id:Option<&str>,expected:Option<i64>,name:&str,raw:&Value)->Result<PersonalConfiguration,String>{
 if name.trim()!=name||name.is_empty()||name.chars().count()>120{return Err("LOAD_CONFIGURATION_NAME_INVALID".into());}
 let mut current=validated(raw,country)?;
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
 let prior=if let Some(id)=id{list(&tx,country)?.into_iter().find(|row|row.id==id)}else{None};
 if id.is_some()&&prior.is_none(){return Err("LOAD_CONFIGURATION_NOT_FOUND".into());}
 if prior.as_ref().map(|row|row.revision)!=expected{return Err("LOAD_CONFIGURATION_REVISION_CONFLICT".into());}
 let id=prior.as_ref().map(|row|row.id.clone()).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
 let revision=prior.as_ref().map_or(1,|row|row.revision+1);
 let source_policy_id=prior.as_ref().map(|row|row.source_policy_id.clone()).unwrap_or_else(||current.policy_snapshot.as_ref().unwrap().policy_id.clone());
 current.revision=revision as u64;
 let policy=current.policy_snapshot.as_mut().unwrap();policy.policy_id=id.clone();policy.policy_version=revision.to_string();
 let text=serde_json::to_string(&current).map_err(|e|e.to_string())?;let hash=digest(&text);
 tx.execute("INSERT INTO personal_load_configuration(configuration_id,country_code,display_name,revision,source_policy_id,current_json,current_hash) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(configuration_id) DO UPDATE SET display_name=excluded.display_name,revision=excluded.revision,current_json=excluded.current_json,current_hash=excluded.current_hash",
   params![id,country,name,revision,source_policy_id,text,hash]).map_err(|e|e.to_string())?;
 // A saved edit of the selected personal default affects only future projects.
 tx.execute("UPDATE load_configuration_default SET display_name=?2,current_json=?3,current_hash=?4 WHERE country_code=?1 AND json_extract(current_json,'$.policySnapshot.policyId')=?5",params![country,name,text,hash,id]).map_err(|e|e.to_string())?;
 tx.commit().map_err(|e|e.to_string())?;
 Ok(PersonalConfiguration{id,country_code:country.into(),name:name.into(),revision,source_policy_id,current})
}
pub fn select_default(db:&mut Connection,country:&str,name:&str,raw:&Value)->Result<(),String>{
 validated(raw,country)?;
 if name.trim().is_empty()||name.chars().count()>120{return Err("LOAD_CONFIGURATION_NAME_INVALID".into());}
 let text=serde_json::to_string(raw).map_err(|e|e.to_string())?;
 db.execute("INSERT INTO load_configuration_default(country_code,display_name,current_json,current_hash) VALUES(?1,?2,?3,?4) ON CONFLICT(country_code) DO UPDATE SET display_name=excluded.display_name,current_json=excluded.current_json,current_hash=excluded.current_hash",params![country,name,text,digest(&text)]).map_err(|e|e.to_string())?;
 Ok(())
}
pub fn default(db:&Connection,country:&str)->Result<Option<Value>,String>{
 let row=db.query_row("SELECT display_name,current_json,current_hash FROM load_configuration_default WHERE country_code=?1",[country],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).optional().map_err(|e|e.to_string())?;
 row.map(|(name,text,hash)|Ok(json!({"name":name,"current":exact(text,hash,country)?}))).transpose()
}
pub fn delete(db:&mut Connection,country:&str,id:&str,expected:i64)->Result<(),String>{
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
 let changed=tx.execute("DELETE FROM personal_load_configuration WHERE country_code=?1 AND configuration_id=?2 AND revision=?3",params![country,id,expected]).map_err(|e|e.to_string())?;
 if changed!=1{return Err("LOAD_CONFIGURATION_REVISION_CONFLICT".into());}
 tx.execute("DELETE FROM load_configuration_default WHERE country_code=?1 AND json_extract(current_json,'$.policySnapshot.policyId')=?2",params![country,id]).map_err(|e|e.to_string())?;
 tx.commit().map_err(|e|e.to_string())
}

#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct EnteredEnergy{pub monthly_targets:std::collections::BTreeMap<String,String>,pub band_targets:std::collections::BTreeMap<String,std::collections::BTreeMap<String,String>>,pub classification:Option<Value>}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct PreviewRequest{pub current:Value,pub country_code:String,pub year:u16,pub input_mode:String,pub energy:String,pub billing_month:Option<String>,pub history_window_start:Option<String>,pub history_window_end_exclusive:Option<String>,pub entered_energy:Option<EnteredEnergy>,pub observed_load_kw:Option<Vec<Option<String>>>}
fn preview_window(request:&PreviewRequest)->Result<(String,String),String>{
 let invalid=||"LOAD_PREVIEW_INPUT_INVALID".to_owned();
 match (&request.history_window_start,&request.history_window_end_exclusive){
  (None,None) if request.year>0&&request.year<9999=>Ok((format!("{:04}-01-01",request.year),format!("{:04}-01-01",request.year+1))),
  (Some(start),Some(end))=>{
   let parse=|value:&str|->Option<(u16,u16)>{if value.len()!=10||!value.is_ascii()||&value[4..5]!="-"||&value[7..]!="-01"{return None;}let year=value[..4].parse::<u16>().ok()?;let month=value[5..7].parse::<u16>().ok()?;if year==0||!(1..=12).contains(&month){return None;}Some((year,month))};
   let (sy,sm)=parse(start).ok_or_else(invalid)?;let (ey,em)=parse(end).ok_or_else(invalid)?;
   if ey!=sy+1||em!=sm{return Err(invalid());}Ok((start.clone(),end.clone()))
  },_=>Err(invalid())
 }
}
fn entered_parameters(value:&EnteredEnergy,start:&str,end:&str,country:&str,sparse:bool)->Result<Value,String>{
 let invalid=||"LOAD_ENTERED_ENERGY_INVALID".to_owned();
 let decimal=|s:&str|->bool{let parts=s.split('.').collect::<Vec<_>>();!s.is_empty()&&s.len()<=200&&parts.len()<=2&&parts.iter().all(|p|!p.is_empty()&&p.bytes().all(|b|b.is_ascii_digit()))};
 let valid_month=|m:&str|m.len()==7&&m.is_ascii()&&&m[4..5]=="-"&&m[..4].bytes().all(|b|b.is_ascii_digit())&&m[5..].parse::<u8>().is_ok_and(|n|(1..=12).contains(&n))&&m.as_bytes()[5..].iter().all(u8::is_ascii_digit)&&m>=&start[..7]&&m<&end[..7];
 if (!sparse&&value.classification.is_some()&&value.monthly_targets.len()!=12)||value.monthly_targets.iter().any(|(m,v)|!valid_month(m)||!decimal(v)){return Err(invalid());}
 let bands=["SHARP","PEAK","FLAT","VALLEY","DEEP_VALLEY"];
 if value.band_targets.keys().any(|m|!valid_month(m)||!sparse&&!value.monthly_targets.contains_key(m))||value.band_targets.values().any(|r|r.len()>5||r.iter().any(|(b,v)|!bands.contains(&b.as_str())||!decimal(v))){return Err(invalid());}
 let Some(c)=&value.classification else {
  if !value.band_targets.is_empty(){return Err(invalid());}
  return Ok(json!({"effectiveMonthlyTargets":value.monthly_targets,"preserveEnteredEnergy":true}));
 };
 if c.as_object().is_none_or(|o|o.len()!=3)||!matches!(c["mode"].as_str(),Some("TOU"|"SPOT"))
  ||c["minuteCounts"].as_array().is_none_or(|rows|rows.len()!=8760||rows.iter().any(|r|r.as_array().is_none_or(|a|a.len()!=5||a.iter().any(|n|n.as_u64().is_none_or(|v|v>60))||a.iter().filter_map(Value::as_u64).sum::<u64>()!=60)))
  ||c["sourceReferences"].as_array().is_none_or(|refs|refs.is_empty()||refs.iter().any(|r|{
   r.as_object().is_none_or(|o|o.len()!=if r.get("copyId").is_some(){4}else{2})||r["countryCode"]!=country||r["releaseId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())
   ||r.get("copyId").is_some()&&(r["copyId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||r["copyRevision"].as_u64().is_none_or(|v|v==0))
  })){return Err(invalid());}
 Ok(json!({"effectiveMonthlyTargets":value.monthly_targets,"effectiveBandTargets":value.band_targets,"hourlyBandMinuteCounts":c["minuteCounts"],"preserveEnteredEnergy":true}))
}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct SavedStatistics {pub timestamps:Vec<String>,pub load_kw:Vec<Option<String>>}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct StatisticsRequest {pub project_id:Option<String>,pub bill_totals:Option<std::collections::BTreeMap<String,Option<String>>>,pub current:Value,pub country_code:String,pub history_window_start:String,pub history_window_end_exclusive:String,pub statistics:SavedStatistics}
#[derive(Clone,Debug,Deserialize)]
#[serde(untagged)]
pub enum ConfigurationRequest {Preview(PreviewRequest),Statistics(StatisticsRequest)}
pub async fn execute(resources:std::path::PathBuf,request:ConfigurationRequest)->Result<Value,String>{match request{ConfigurationRequest::Preview(r)=>preview(resources,r).await,ConfigurationRequest::Statistics(r)=>statistics(resources,r).await}}
fn statistics_parameters(request:&StatisticsRequest)->Result<Value,String>{
 if request.country_code.len()!=2||!request.country_code.bytes().all(|b|b.is_ascii_uppercase()){return Err("LOAD_POLICY_COUNTRY_INVALID".into());}
 let current=if request.current.is_null(){None}else{Some(validated(&request.current,&request.country_code)?)};
 let window=PreviewRequest{observed_load_kw:None,current:Value::Null,country_code:request.country_code.clone(),year:2026,input_mode:String::new(),energy:String::new(),billing_month:None,history_window_start:Some(request.history_window_start.clone()),history_window_end_exclusive:Some(request.history_window_end_exclusive.clone()),entered_energy:None};
 let(start,end)=preview_window(&window)?;
 if request.statistics.timestamps.len()!=8760||request.statistics.load_kw.len()!=8760{return Err("LOAD_STATISTICS_INPUT_INVALID".into());}
 let mut settings=Value::Null;let mut calendar=Value::Null;
 if let Some(current)=current{
  let defaults=current.default_parameters.as_ref().unwrap();let source=defaults.production_calendar.as_ref().ok_or("LOAD_CALENDAR_REQUIRED")?;
  settings=defaults.production_settings.as_ref().ok_or("LOAD_PRODUCTION_SETTINGS_REQUIRED")?.clone();
  let first=start[..4].parse::<u16>().unwrap();let last=end[..4].parse::<u16>().unwrap()-u16::from(&end[5..7]=="01");
  let calendars=(first..=last).map(|year|source.years.iter().find(|r|r.year==year).ok_or("LOAD_CALENDAR_YEAR_REQUIRED")).collect::<Result<Vec<_>,_>>()?;
  let inside=|date:&&String|date.as_str()>=start.as_str()&&date.as_str()<end.as_str();
  let holidays=calendars.iter().flat_map(|r|r.holidays.iter()).filter(inside).collect::<Vec<_>>();
  let workdays=calendars.iter().flat_map(|r|r.adjusted_workdays.iter()).filter(inside).collect::<Vec<_>>();
  let mut groups=serde_json::Map::new();for row in &calendars{for group in &row.holiday_groups{for date in &group.dates{if date>=&start&&date<&end{groups.insert(date.clone(),json!([group.id]));}}}}
  calendar=json!({"holidays":holidays,"adjustedWorkdays":workdays,"holidayGroupsByDate":groups});
 }
 let mut parameters=json!({"historyWindowStart":start,"historyWindowEndExclusive":end,"timestamps":request.statistics.timestamps,"loadKw":request.statistics.load_kw,"productionSettings":settings,"calendar":calendar});
 if let Some(totals)=&request.bill_totals{
  let decimal=|v:&str|{let p=v.split('.').collect::<Vec<_>>();v.len()<=200&&!v.is_empty()&&p.len()<=2&&p.iter().all(|p|!p.is_empty()&&p.bytes().all(|b|b.is_ascii_digit()))};
  if totals.len()!=12||totals.iter().any(|(m,v)|m.len()!=7||m.as_str()<&start[..7]||m.as_str()>=&end[..7]||v.as_deref().is_some_and(|v|!decimal(v))){return Err("LOAD_STATISTICS_BILL_INVALID".into());}
  parameters["billTotals"]=json!(totals);
 }
 Ok(parameters)
}
pub async fn statistics(resources:std::path::PathBuf,request:StatisticsRequest)->Result<Value,String>{
 crate::load_runtime::schedule_statistics(resources,statistics_parameters(&request)?).await
}
/// Derived display results only, stored separately from drafts and Run/Ledger identities.
pub async fn execute_with_cache(resources:std::path::PathBuf,db_path:std::path::PathBuf,request:ConfigurationRequest)->Result<Value,String>{
 if let ConfigurationRequest::Statistics(r)=&request{if r.project_id.is_some(){return statistics_cached(resources,db_path,r.clone()).await;}}
 execute(resources,request).await
}
fn require_statistics_project(path:&std::path::Path,project:&str,country:&str)->Result<(),String>{
 if uuid::Uuid::parse_str(project).ok().is_none_or(|u|u.to_string()!=project){return Err("LOAD_STATISTICS_PROJECT_INVALID".into());}
 let db=crate::working_draft::open_initialized_database(path)?;
 let raw:Option<String>=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1 AND NOT EXISTS(SELECT 1 FROM project_removal WHERE project_id=?1)",[project],|r|r.get(0)).optional().map_err(|_|"LOAD_STATISTICS_PROJECT_INVALID")?;
 let head=crate::project_payload_store::stored_summary(&raw.ok_or("LOAD_STATISTICS_PROJECT_INVALID")?)?;
 if head["countryCode"]!=country||head["workspaceKind"]!="COUPLED"{return Err("LOAD_STATISTICS_PROJECT_INVALID".into());}Ok(())
}
fn statistics_file(db_path:&std::path::Path,project:&str)->Result<std::path::PathBuf,String>{
 let directory=db_path.with_extension("bill-display");
 fn linked(path:&std::path::Path)->Result<bool,String>{match std::fs::symlink_metadata(path){Ok(m)=>{
  #[cfg(windows)]{use std::os::windows::fs::MetadataExt;return Ok(m.file_type().is_symlink()||m.file_attributes()&1024!=0);}
  #[cfg(not(windows))]{Ok(m.file_type().is_symlink())}
 },Err(e)if e.kind()==std::io::ErrorKind::NotFound=>Ok(false),Err(_)=>Err("LOAD_STATISTICS_STORAGE_INVALID".into())}}
 if linked(&directory)?{return Err("LOAD_STATISTICS_STORAGE_INVALID".into());}
 let file=directory.join(format!("{project}.json"));if linked(&file)?{return Err("LOAD_STATISTICS_STORAGE_INVALID".into());}Ok(file)
}
fn cached_statistics(file:&std::path::Path,project:&str,country:&str,key:&str,parameters:&Value)->Result<Option<Value>,String>{
 if std::fs::metadata(file).ok().is_some_and(|m|m.len()>64*1024){return Ok(None);}
 let bytes=match std::fs::read(file){Ok(v)=>v,Err(e)if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),Err(_)=>return Err("LOAD_STATISTICS_STORAGE_INVALID".into())};
 if bytes.len()>64*1024{return Ok(None);}
 let v:Value=match serde_json::from_slice(&bytes){Ok(v)=>v,Err(_)=>return Ok(None)};
 if v.as_object().is_none_or(|o|o.len()!=7)||v["schemaVersion"]!=1||v["kind"]!="PROJECT_BILL_DISPLAY_V1"||v["projectId"]!=project||v["countryCode"]!=country||v["sourceSha256"]!=key||v["resultSha256"]!=digest(serde_json::to_string(&v["result"]).map_err(|_|"LOAD_RESPONSE_INVALID")?.as_str()){return Ok(None);}
 match crate::load_runtime::validate_statistics_response(json!({"operation":"SCHEDULE_STATISTICS","result":v["result"]}),parameters){Ok(result)=>Ok(Some(result)),Err(_)=>Ok(None)}
}
fn save_statistics(file:&std::path::Path,project:&str,country:&str,key:&str,result:&Value)->Result<(),String>{
 use std::io::Write;
 let dir=file.parent().ok_or("LOAD_STATISTICS_STORAGE_INVALID")?;std::fs::create_dir_all(dir).map_err(|_|"LOAD_STATISTICS_SAVE_FAILED")?;
 let temp=dir.join(format!("{}.tmp",uuid::Uuid::new_v4()));
 let body=serde_json::to_vec(&json!({"schemaVersion":1,"kind":"PROJECT_BILL_DISPLAY_V1","projectId":project,"countryCode":country,"sourceSha256":key,"resultSha256":digest(&serde_json::to_string(result).map_err(|_|"LOAD_RESPONSE_INVALID")?),"result":result})).map_err(|_|"LOAD_RESPONSE_INVALID")?;
 let write=(||{let mut f=std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;f.write_all(&body)?;f.sync_all()?;drop(f);std::fs::rename(&temp,file)})();
 if write.is_err(){let _=std::fs::remove_file(&temp);return Err("LOAD_STATISTICS_SAVE_FAILED".into());}Ok(())
}
pub async fn statistics_cached(resources:std::path::PathBuf,db_path:std::path::PathBuf,request:StatisticsRequest)->Result<Value,String>{
 let project=request.project_id.as_ref().ok_or("LOAD_STATISTICS_PROJECT_INVALID")?.clone();let country=request.country_code.clone();
 let parameters=statistics_parameters(&request)?;let key=digest(&serde_json::to_string(&json!({"method":"PROJECT_BILL_DISPLAY_V1","country":country,"parameters":parameters})).map_err(|_|"LOAD_STATISTICS_INPUT_INVALID")?);
 let lookup_path=db_path.clone();let lookup_project=project.clone();let lookup_country=country.clone();let lookup_key=key.clone();let lookup_parameters=parameters.clone();
 let saved=tauri::async_runtime::spawn_blocking(move||{require_statistics_project(&lookup_path,&lookup_project,&lookup_country)?;let file=statistics_file(&lookup_path,&lookup_project)?;cached_statistics(&file,&lookup_project,&lookup_country,&lookup_key,&lookup_parameters)}).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED")??;
 if let Some(saved)=saved{return Ok(saved);}
 let result=crate::load_runtime::schedule_statistics(resources,parameters).await?;let saved=result.clone();
 tauri::async_runtime::spawn_blocking(move||{require_statistics_project(&db_path,&project,&country)?;let file=statistics_file(&db_path,&project)?;save_statistics(&file,&project,&country,&key,&saved)}).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED")??;
 Ok(result)
}
struct PreviewPlan{start:String,end:String,entered:Option<Value>,calendar:Value}
fn preview_plan(request:&PreviewRequest,defaults:&crate::load_policy::DefaultParameters)->Result<PreviewPlan,String>{
 if !matches!(request.input_mode.as_str(),"ANNUAL_ENERGY"|"MONTHLY_ENERGY"){return Err("ENERGY_INPUT_MODE_UNSUPPORTED".into());}
 let source=defaults.production_calendar.as_ref().ok_or("LOAD_CALENDAR_REQUIRED")?;
 let (start,end)=preview_window(request)?;
 let entered=request.entered_energy.as_ref().map(|v|entered_parameters(v,&start,&end,&request.country_code,request.input_mode=="MONTHLY_ENERGY")).transpose()?;
 let first_year=start[..4].parse::<u16>().unwrap();let last_year=end[..4].parse::<u16>().unwrap()-u16::from(&end[5..7]=="01");
 let calendars=(first_year..=last_year).map(|year|source.years.iter().find(|row|row.year==year).ok_or("LOAD_CALENDAR_YEAR_REQUIRED")).collect::<Result<Vec<_>,_>>()?;
 let inside=|date:&&String|date.as_str()>=start.as_str()&&date.as_str()<end.as_str();
 let holidays=calendars.iter().flat_map(|row|row.holidays.iter()).filter(inside).collect::<Vec<_>>();
 let workdays=calendars.iter().flat_map(|row|row.adjusted_workdays.iter()).filter(inside).collect::<Vec<_>>();
 let mut groups=serde_json::Map::new();for row in &calendars{for group in &row.holiday_groups{for date in &group.dates{if date>=&start&&date<&end{groups.insert(date.clone(),json!([group.id]));}}}}
 let calendar=json!({"holidays":holidays,"adjustedWorkdays":workdays,"holidayGroupsByDate":groups});
 Ok(PreviewPlan{start,end,entered,calendar})
}
// frontend/src/web-model/loadRequest.ts arranges the same request in the browser;
// shared/load-configuration-cases.json keeps the two in step.
fn preview_parameters(request:PreviewRequest,defaults:&crate::load_policy::DefaultParameters,plan:PreviewPlan,percentages:&Value,seed:String)->Result<Value,String>{
 let PreviewPlan{start,end,entered,calendar}=plan;
 let values=percentages["shifts"]["effectiveRatios"].as_array().ok_or("LOAD_RESPONSE_INVALID")?;
 let ratios=crate::load_project::ShiftRatios{morning:values[0].as_str().unwrap().into(),afternoon:values[1].as_str().unwrap().into(),evening:values[2].as_str().unwrap().into(),night:values[3].as_str().unwrap().into()};
 let weights=percentages["monthly"]["effectiveRatiosPercent"].clone();
 let schedule=crate::load_policy::configured_schedule(defaults,&ratios)?;
 let mut parameters=json!({"year":request.year,"inputMode":request.input_mode,"monthlyRatiosPercent":weights,
   "productionSchedule":schedule,"calendar":calendar,"variationSeed":seed});
 if request.history_window_start.is_some(){parameters["historyWindowStart"]=json!(start);parameters["historyWindowEndExclusive"]=json!(end);}
 if request.input_mode=="ANNUAL_ENERGY"{parameters["annualEnergyKwh"]=json!(request.energy);}
 else{
  let month=request.billing_month.ok_or("LOAD_BILLING_MONTH_REQUIRED")?;
  if month.len()!=7||month.as_str()<&start[..7]||month.as_str()>=&end[..7]{return Err("LOAD_BILLING_MONTH_INVALID".into());}
  parameters["billingMonth"]=json!(month);parameters["monthlyEnergyKwh"]=json!(request.energy);
 }
 if let Some(value)=entered{for(key,v)in value.as_object().unwrap(){parameters[key]=v.clone();}}
 if let Some(observed)=request.observed_load_kw{
  if observed.len()!=8760||observed.iter().flatten().any(|value|{
   let mut parts=value.split('.');
   let digits=|s:&str|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit());
   !parts.next().is_some_and(|s|s.len()<=30&&digits(s))||parts.next().is_some_and(|s|s.len()>24||!digits(s))||parts.next().is_some()
  }){return Err("LOAD_OBSERVED_VALUE_INVALID".into());}
  parameters["observedLoadKw"]=json!(observed);
 }
 Ok(parameters)
}
pub async fn preview(resources:std::path::PathBuf,request:PreviewRequest)->Result<Value,String>{
 let current=validated(&request.current,&request.country_code)?;
 let defaults=current.default_parameters.as_ref().unwrap();let plan=preview_plan(&request,defaults)?;
 defaults.production_settings.as_ref().ok_or("LOAD_PRODUCTION_SETTINGS_REQUIRED")?;
 let percentages=crate::load_runtime::configuration_percentages(resources.clone(),crate::load_policy::percentage_input(defaults,None)?).await?;
 let parameters=preview_parameters(request,defaults,plan,&percentages,uuid::Uuid::new_v4().to_string())?;
 crate::load_runtime::configuration_preview(resources,parameters).await
}

#[cfg(test)] mod tests {
 use super::*;
 /// The browser edition arranges the same requests; both read these cases.
 #[test] fn shared_cases_arrange_the_same_requests(){
  let path=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../shared/load-configuration-cases.json");
  let mut cases:Value=serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
  let current=cases["current"].clone();let percentages=cases["percentages"].clone();let write=std::env::var_os("YHC_WRITE_SHARED_CASES").is_some();
  for case in cases["cases"].as_array_mut().unwrap(){
   let mut raw=case["request"].clone();raw["current"]=current.clone();
   let result=match serde_json::from_value::<ConfigurationRequest>(raw).unwrap(){
    ConfigurationRequest::Preview(request)=>validated(&request.current,&request.country_code).and_then(|current|{
     let defaults=current.default_parameters.unwrap();let plan=preview_plan(&request,&defaults)?;
     Ok(json!({"percentages":crate::load_policy::percentage_input(&defaults,None)?,"parameters":preview_parameters(request,&defaults,plan,&percentages,"seed".into())?}))
    }),
    ConfigurationRequest::Statistics(mut request)=>{
     let hours=8760;request.statistics=SavedStatistics{timestamps:vec!["t".into();hours],load_kw:vec![None;hours]};
     statistics_parameters(&request).map(|mut value|{for key in ["timestamps","loadKw"]{value.as_object_mut().unwrap().remove(key);}json!({"parameters":value})})
    }
   };
   let result=result.unwrap_or_else(|error|json!({"error":error}));
   if write{case["expected"]=result;}else{assert_eq!(case["expected"],result,"{}",case["name"]);}
  }
  if write{std::fs::write(&path,serde_json::to_string_pretty(&cases).unwrap()+"\n").unwrap();}
 }
 #[test] fn rolling_preview_request_accepts_exact_cross_year_window(){
  let request=serde_json::from_value::<PreviewRequest>(json!({"current":{},"countryCode":"CN","year":2026,"inputMode":"ANNUAL_ENERGY","energy":"12000","billingMonth":null,"historyWindowStart":"2025-10-01","historyWindowEndExclusive":"2026-10-01"}));
  assert!(request.is_ok(),"explicit rolling interval must reach Native assembly: {request:?}");
 }
 #[test] fn plain_preview_retains_month_bases_and_never_uses_project_random_amplitudes(){
  let resources=std::path::PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").unwrap());
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["defaultParameters"]["monthlyProfile"]=json!({"profileId":"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1","baseRatiosPercent":vec!["90";12],"newProjectRandomAmplitudePercent":vec!["1000";12]});
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"CN","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{"year":2026,"sourceKind":"MANUAL","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]});
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"白班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[{"id":"morning","enabled":true,"startHour":8,"endHour":12,"baseLoadRatioPercent":"105","newProjectRandomAmplitudePercent":"1000"},{"id":"afternoon","enabled":true,"startHour":13,"endHour":18,"baseLoadRatioPercent":"100","newProjectRandomAmplitudePercent":"1000"},{"id":"evening","enabled":false,"startHour":19,"endHour":23,"baseLoadRatioPercent":"80","newProjectRandomAmplitudePercent":"1000"},{"id":"night","enabled":false,"startHour":0,"endHour":6,"baseLoadRatioPercent":"70","newProjectRandomAmplitudePercent":"1000"}]});
  for key in ["normalDailyVariation","normalHourlyVariation","holidayDailyVariation","holidayHourlyVariation"]{raw["defaultParameters"]["productionSchedule"][key]=json!("0");}
  let original=raw.clone();
  let first=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw.clone(),country_code:"CN".into(),year:2026,input_mode:"ANNUAL_ENERGY".into(),energy:"12000".into(),billing_month:None})).unwrap();
  for item in raw["defaultParameters"]["monthlyProfile"]["newProjectRandomAmplitudePercent"].as_array_mut().unwrap(){*item=json!("0");}
  for row in raw["defaultParameters"]["productionSettings"]["shifts"].as_array_mut().unwrap(){row["newProjectRandomAmplitudePercent"]=json!("0");}
  let second=tauri::async_runtime::block_on(preview(resources,PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw,country_code:"CN".into(),year:2026,input_mode:"ANNUAL_ENERGY".into(),energy:"12000".into(),billing_month:None})).unwrap();
  assert_eq!(first["monthlyTargets"],second["monthlyTargets"]);assert_eq!(first["hours"],second["hours"]);
  assert_eq!(original["defaultParameters"]["monthlyProfile"]["baseRatiosPercent"],json!(vec!["90";12]));
 }
 #[test] #[ignore="actual named configuration and provider with original packaged runtime"] fn reported_preview_with_simulated_provider_covers_three_years_and_reopens_personal_choices(){
  let raw:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_REPORTED_PREVIEW_CURRENT").unwrap()).unwrap()).unwrap();
  let provider:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_SIMULATED_CALENDAR_PROVIDER").unwrap()).unwrap()).unwrap();
  let resources=std::path::PathBuf::from(std::env::var("YHC_REPORTED_PREVIEW_RESOURCES").unwrap());
  let path=std::env::temp_dir().join(format!("yhc-simulated-personal-{}.sqlite3",uuid::Uuid::new_v4()));
  let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  select_default(&mut db,"CN","负荷模拟1",&raw).unwrap();
  let before=default(&db,"CN").unwrap();
  for year in [2025u16,2026,2027]{
   let calendar=crate::load_policy::parse_calendar_preset(&provider[year.to_string()],"CN",year).unwrap().unwrap();
   assert!(crate::load_policy::parse_calendar_preset(&provider[year.to_string()],"VN",year).is_err());
   let mut prepared=raw.clone();prepared["defaultParameters"]["productionCalendar"]=serde_json::to_value(&calendar).unwrap();
   let id=&calendar.years[0].holiday_groups[0].id;
   prepared["defaultParameters"]["productionSettings"]["holidaySelections"]=json!({id:false});
   let defaults=validated(&prepared,"CN").unwrap().default_parameters.unwrap();
   let ratios=crate::load_project::prepare_new_initialization(&crate::load_project::LoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),policy_snapshot:validated(&prepared,"CN").unwrap().policy_snapshot.unwrap()}).unwrap().base_ratios;
   assert_eq!(crate::load_policy::configured_schedule(&defaults,&ratios).unwrap()["holidaySelections"][id],false);
   let result=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:prepared.clone(),country_code:"CN".into(),year,input_mode:"ANNUAL_ENERGY".into(),energy:"1000000".into(),billing_month:None})).unwrap();
   assert_eq!(result["hours"].as_array().unwrap().len(),8760);
   let day=&calendar.years[0].holiday_groups[0].dates[0];
   assert_eq!(result["hours"].as_array().unwrap().iter().find(|r|r[0].as_str().unwrap().starts_with(day)).unwrap()[4],"WORKDAY");
   if year==2027{
    let mut rest=prepared.clone();rest["defaultParameters"]["productionSettings"]["holidaySelections"]=json!({id:true});
    let rested=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:rest,country_code:"CN".into(),year,input_mode:"ANNUAL_ENERGY".into(),energy:"1000000".into(),billing_month:None})).unwrap();
    assert_eq!(rested["hours"].as_array().unwrap().iter().find(|r|r[0].as_str().unwrap().starts_with(day)).unwrap()[4],"HOLIDAY");
   }
   let sum=result["monthlyTargets"].as_array().unwrap().iter().map(|r|r["energyKwh"].as_str().unwrap().parse::<f64>().unwrap()).sum::<f64>();assert!((sum-1000000.0).abs()<0.00001);
   assert_eq!(default(&db,"CN").unwrap(),before);
   let saved=save(&mut db,"CN",None,None,&format!("测试个人{year}"),&prepared).unwrap();
   assert_eq!(saved.current.default_parameters.unwrap().production_settings.unwrap()["holidaySelections"][id],false);
  }
  drop(db);let reopened=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(list(&reopened,"CN").unwrap().len(),3);assert_eq!(default(&reopened,"CN").unwrap(),before);
  drop(reopened);std::fs::remove_file(path).unwrap();
 }
 #[test] #[ignore="explicit reported snapshot diagnostic"] fn reported_preview_without_calendar_rejects_both_reported_years_before_runtime(){
  let path=std::env::var("YHC_REPORTED_PREVIEW_CURRENT").expect("explicit reported-current read-only snapshot required");
  let raw:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
  assert!(raw["defaultParameters"].get("productionCalendar").is_none());
  assert_eq!(raw["defaultParameters"]["productionSettings"]["statutoryHolidayEnabled"],true);
  for year in [2025,2026]{
   let result=tauri::async_runtime::block_on(preview(std::path::PathBuf::from("never-access-this-runtime"),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw.clone(),country_code:"CN".into(),year,input_mode:"ANNUAL_ENERGY".into(),energy:"1000000".into(),billing_month:None}));
   assert_eq!(result.unwrap_err(),"LOAD_CALENDAR_REQUIRED");
  }
 }
 #[test] #[ignore="explicit reported snapshot and original packaged Python diagnostic"] fn reported_preview_with_explicit_confirmed_calendar_uses_actual_packaged_python(){
  let path=std::env::var("YHC_REPORTED_PREVIEW_CURRENT").expect("explicit reported-current snapshot required");
  let resources=std::path::PathBuf::from(std::env::var("YHC_REPORTED_PREVIEW_RESOURCES").expect("actual original packaged resource root required"));
  let calendar_path=std::env::var("YHC_LOAD_CALENDAR_SOURCE").expect("explicit confirmed source required; no default calendar");
  let mut raw:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
  let mut calendar:Value=serde_json::from_slice(&std::fs::read(calendar_path).unwrap()).unwrap();calendar["countryCode"]=json!("CN");
  // Controlled diagnostic amendment only. Never persist into the actual publication or user SQLite.
  raw["defaultParameters"]["productionCalendar"]=calendar;
  for year in [2025,2026]{
   let result=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw.clone(),country_code:"CN".into(),year,input_mode:"ANNUAL_ENERGY".into(),energy:"1000000".into(),billing_month:None})).expect("actual packaged Python with explicitly supplied confirmed calendar");
   assert_eq!(result["hours"].as_array().unwrap().len(),8760);assert_eq!(result["monthlyTargets"].as_array().unwrap().len(),12);
   let sum=result["monthlyTargets"].as_array().unwrap().iter().map(|row|row["energyKwh"].as_str().unwrap().parse::<f64>().unwrap()).sum::<f64>();assert!((sum-1000000.0).abs()<0.00001);
  }
 }
 #[test] fn bundled_configuration_preview_annual_and_anchor_month_without_project_writes(){
  let resources=std::path::PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").expect("explicit owned configuration resources required"));
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["policySnapshot"]["monthly"]=json!({"low":"0.9","high":"1.1"});
  raw["defaultParameters"]["monthlyProfile"]=json!({"profileId":"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1","baseRatiosPercent":["85","70","95","100","105","110","115","115","110","100","95","100"]});
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"CN","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{"year":2026,"sourceKind":"MANUAL","documentNumber":"TEST ONLY","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]});
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"白班+晚班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[{"id":"morning","enabled":true,"startHour":8,"endHour":12},{"id":"afternoon","enabled":true,"startHour":13,"endHour":18},{"id":"evening","enabled":true,"startHour":19,"endHour":23},{"id":"night","enabled":false,"startHour":0,"endHour":6}]});
  for (row,base) in raw["defaultParameters"]["productionSettings"]["shifts"].as_array_mut().unwrap().iter_mut().zip(["100","100","80","70"]){row["baseLoadRatioPercent"]=json!(base);row["newProjectRandomAmplitudePercent"]=json!("10");}
  for mode in ["ANNUAL_ENERGY","MONTHLY_ENERGY"]{
   let result=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw.clone(),country_code:"CN".into(),year:2026,input_mode:mode.into(),energy:"12000".into(),billing_month:Some("2026-03".into())})).expect("real bounded bundled runtime preview");
   assert_eq!(result["hours"].as_array().unwrap().len(),8760);assert_eq!(result["monthlyTargets"].as_array().unwrap().len(),12);
   assert!(result["hours"].as_array().unwrap().iter().all(|hour|hour[2]=="UNPRICED"));
   let monthly=result["monthlyTargets"].as_array().unwrap();
   let sum=monthly.iter().map(|r|r["energyKwh"].as_str().unwrap().parse::<f64>().unwrap()).sum::<f64>();
   if mode=="ANNUAL_ENERGY"{assert!((sum-12000.0).abs()<0.00001);}else{assert_eq!(monthly[2]["energyKwh"],"12000.000000000");}
  }
  let settings=&mut raw["defaultParameters"]["productionSettings"];
  settings["shiftType"]=json!("自定义晚班");settings["weeklyRestType"]=json!("无休");
  settings["shifts"][0]["enabled"]=json!(false);settings["shifts"][1]["enabled"]=json!(false);
  settings["shifts"][3]["enabled"]=json!(true);settings["shifts"][3]["startHour"]=json!(24);
  settings["shifts"].as_array_mut().unwrap().reverse();
  let result=tauri::async_runtime::block_on(preview(resources,PreviewRequest{observed_load_kw:None,entered_energy:None,history_window_start:None,history_window_end_exclusive:None,current:raw,country_code:"CN".into(),year:2026,input_mode:"ANNUAL_ENERGY".into(),energy:"12000".into(),billing_month:None})).expect("custom label no-rest unordered overnight schedule uses actual intervals");
  assert_eq!(result["hours"].as_array().unwrap().len(),8760);
 }
 #[test] fn new_project_uses_captured_settings_while_later_defaults_leave_it_unchanged(){
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"晚班","restLoadRatio":"0.65","weekendRatio":"0.5","statutoryHolidayRatio":"0.2","statutoryHolidayEnabled":true,"weeklyRestType":"单休",
   "shifts":[{"id":"morning","enabled":false,"startHour":8,"endHour":12},{"id":"afternoon","enabled":false,"startHour":13,"endHour":18},{"id":"evening","enabled":true,"startHour":19,"endHour":23},{"id":"night","enabled":false,"startHour":0,"endHour":6}]});
  let current=validated(&raw,"CN").unwrap();
  let request=crate::load_policy::PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:"CN".into(),policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:current.default_parameters.unwrap()};
  let p=crate::working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&request).unwrap();
  let input=crate::load_project::MeterLoadContent{parameters:json!({"year":2026}),ratio_overrides:Default::default(),legacy_base_ratios:None};
  let saved=crate::load_project::save_meter(&mut db,&p.project_id,"main",None,&input).unwrap();
  assert_eq!(saved.content.parameters["productionSchedule"]["weekendMode"],"单休");
  assert_eq!(saved.content.parameters["productionSchedule"]["restLoadRatio"],"0.65");
  assert_eq!(saved.content.parameters["productionSchedule"]["shifts"][2]["enabled"],true);
  let before=crate::load_project::read_initialization(&db,&p.project_id).unwrap();
  select_default(&mut db,"CN","新默认",&raw).unwrap();
  assert_eq!(crate::load_project::read_initialization(&db,&p.project_id).unwrap(),before);
  assert_eq!(crate::load_project::read_meter(&db,&p.project_id,"main").unwrap(),Some(saved));
 }
 #[test] fn personal_default_reopens_and_edit_delete_do_not_touch_projects(){
  let path=std::env::temp_dir().join(format!("yhc-load-configuration-{}.sqlite3",uuid::Uuid::new_v4()));
  let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["defaultParameters"]["configurationInfo"]=json!({"description":"本人维护","shiftCategory":"三班两倒"});
  let first=save(&mut db,"CN",None,None,"我的配置",&raw).unwrap();select_default(&mut db,"CN",&first.name,&serde_json::to_value(&first.current).unwrap()).unwrap();
  let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let project_before=crate::working_draft::list_local_projects(&db).unwrap();
  drop(db);let mut db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(list(&db,"CN").unwrap(),vec![first.clone()]);assert!(list(&db,"VN").unwrap().is_empty());
  assert_eq!(default(&db,"CN").unwrap().unwrap()["current"],serde_json::to_value(&first.current).unwrap());
  assert_eq!(serde_json::to_value(&first.current).unwrap()["defaultParameters"]["configurationInfo"],raw["defaultParameters"]["configurationInfo"]);
  let mut edited=serde_json::to_value(&first.current).unwrap();edited["defaultParameters"]["productionSchedule"]["normalDailyVariation"]=json!("0");
  let second=save(&mut db,"CN",Some(&first.id),Some(1),"修改配置",&edited).unwrap();
  assert_eq!(second.revision,2);assert_eq!(default(&db,"CN").unwrap().unwrap()["current"],serde_json::to_value(&second.current).unwrap());
  assert!(save(&mut db,"CN",Some(&first.id),Some(1),"冲突",&raw).is_err());assert_eq!(list(&db,"CN").unwrap(),vec![second.clone()]);
  delete(&mut db,"CN",&second.id,2).unwrap();assert!(default(&db,"CN").unwrap().is_none());
  assert_eq!(crate::working_draft::list_local_projects(&db).unwrap(),project_before);
  assert!(crate::load_project::read_initialization(&db,&project.project_id).unwrap().is_none());
  drop(db);std::fs::remove_file(path).unwrap();
 }
}

#[cfg(test)] mod bill_tests {
 use super::*;
 fn entered()->EnteredEnergy{
  let months=(1..=12).map(|m|format!("2026-{m:02}"));
  EnteredEnergy{monthly_targets:months.clone().map(|m|(m,"1000".to_owned())).collect(),
   band_targets:months.map(|m|(m,[("SHARP","0"),("PEAK","0"),("FLAT","1000"),("VALLEY","0"),("DEEP_VALLEY","0")].into_iter().map(|(k,v)|(k.to_owned(),v.to_owned())).collect())).collect(),
   classification:Some(json!({"mode":"TOU","minuteCounts":vec![vec![0,0,60,0,0];8760],"sourceReferences":[{"countryCode":"CN","releaseId":"00000000-0000-4000-8000-000000000001"}]}))}
 }
 #[test] fn entered_bill_rejects_bad_source_missing_months_negative_and_incomplete_classification(){
  let good=entered();assert!(entered_parameters(&good,"2026-01-01","2027-01-01","CN",false).is_ok());
  let mut bad=good.clone();bad.classification.as_mut().unwrap()["sourceReferences"][0]["countryCode"]=json!("VN");assert!(entered_parameters(&bad,"2026-01-01","2027-01-01","CN",false).is_err());
  let mut bad=good.clone();bad.monthly_targets.remove("2026-01");assert!(entered_parameters(&bad,"2026-01-01","2027-01-01","CN",false).is_err());
  let mut bad=good.clone();bad.monthly_targets.insert("2026-01".into(),"-1".into());assert!(entered_parameters(&bad,"2026-01-01","2027-01-01","CN",false).is_err());
  let mut bad=good.clone();bad.classification.as_mut().unwrap()["minuteCounts"][0]=json!([0,0,59,0,0]);assert!(entered_parameters(&bad,"2026-01-01","2027-01-01","CN",false).is_err());
 }
 #[test] fn entered_bill_uses_real_bundled_preview_and_closes_month_and_band_totals(){
  let resources=std::path::PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").expect("explicit owned configuration resources required"));
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["policySnapshot"]["monthly"]=json!({"low":"0.9","high":"1.1"});
  raw["defaultParameters"]["monthlyProfile"]=json!({"profileId":"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1","baseRatiosPercent":["85","70","95","100","105","110","115","115","110","100","95","100"]});
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"CN","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{"year":2026,"sourceKind":"MANUAL","documentNumber":"TEST ONLY","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]});
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"白班+晚班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[{"id":"morning","enabled":true,"startHour":8,"endHour":12},{"id":"afternoon","enabled":true,"startHour":13,"endHour":18},{"id":"evening","enabled":true,"startHour":19,"endHour":23},{"id":"night","enabled":false,"startHour":0,"endHour":6}]});
  for (row,base) in raw["defaultParameters"]["productionSettings"]["shifts"].as_array_mut().unwrap().iter_mut().zip(["100","100","80","70"]){row["baseLoadRatioPercent"]=json!(base);row["newProjectRandomAmplitudePercent"]=json!("10");}

  let result=tauri::async_runtime::block_on(preview(resources.clone(),PreviewRequest{observed_load_kw:None,current:raw.clone(),country_code:"CN".into(),year:2026,input_mode:"ANNUAL_ENERGY".into(),energy:"12000".into(),billing_month:None,history_window_start:None,history_window_end_exclusive:None,entered_energy:Some(entered())})).unwrap();
  assert_eq!(result["hours"].as_array().unwrap().len(),8760);
  for month in result["monthlyTargets"].as_array().unwrap(){assert_eq!(month["energyKwh"],"1000.000000000");}
  assert!(result["hours"].as_array().unwrap().iter().all(|r|r[1]==r[5]["FLAT"]));

  let mut sparse=entered();
  sparse.monthly_targets=[("2026-11".into(),"2711".into())].into();
  sparse.band_targets=[("2026-11".into(),[("PEAK".into(),"1103".into()),("FLAT".into(),"907".into()),("VALLEY".into(),"701".into())].into())].into();
  sparse.classification.as_mut().unwrap()["minuteCounts"]=json!(vec![vec![0,20,20,20,0];8760]);
  let result=tauri::async_runtime::block_on(preview(resources,PreviewRequest{observed_load_kw:None,current:raw,country_code:"CN".into(),year:2026,input_mode:"MONTHLY_ENERGY".into(),energy:"2711".into(),billing_month:Some("2026-11".into()),history_window_start:None,history_window_end_exclusive:None,entered_energy:Some(sparse)})).unwrap();
  let months=result["monthlyTargets"].as_array().unwrap();
  assert_eq!(months.len(),12);
  assert_eq!(months[10]["energyKwh"],"2711.000000000");
  assert!(months.iter().all(|m|m["energyKwh"].as_str().unwrap().parse::<f64>().unwrap()>0.0));
  let hours=result["hours"].as_array().unwrap();
  assert_eq!(hours.len(),8760);
  let november:Vec<_>=hours.iter().filter(|r|r[0].as_str().unwrap().starts_with("2026-11")).collect();
  for (band,expected) in [("PEAK",1103.0),("FLAT",907.0),("VALLEY",701.0),("SHARP",0.0),("DEEP_VALLEY",0.0)]{
   let actual=november.iter().filter_map(|r|r[5][band].as_str()).map(|v|v.parse::<f64>().unwrap()).sum::<f64>();
   assert!((actual-expected).abs()<1e-6,"{band}: {actual}");
  }
 }
}

#[cfg(test)] mod statistics_tests{
 use super::*;
 fn sample_statistics()->StatisticsRequest{
  let mut raw=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
  raw["defaultParameters"]["productionCalendar"]=json!({"countryCode":"CN","calendarVersion":"USER_PRODUCTION_CALENDAR_V1","years":[{"year":2026,"sourceKind":"MANUAL","documentNumber":"TEST ONLY","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]});
  raw["defaultParameters"]["productionSettings"]=json!({"shiftType":"白班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[{"id":"morning","enabled":true,"startHour":8,"endHour":12},{"id":"afternoon","enabled":true,"startHour":13,"endHour":18},{"id":"evening","enabled":false,"startHour":19,"endHour":23},{"id":"night","enabled":false,"startHour":0,"endHour":6}]});
  let timestamps=(1..=12).flat_map(|month|{let days=[31,28,31,30,31,30,31,31,30,31,30,31][month-1];(1..=days).flat_map(move|day|(0..24).map(move|hour|format!("2026-{month:02}-{day:02}T{hour:02}:00:00")))}).collect::<Vec<_>>();
  let request=StatisticsRequest{project_id:None,bill_totals:None,current:raw,country_code:"CN".into(),history_window_start:"2026-01-01".into(),history_window_end_exclusive:"2027-01-01".into(),statistics:SavedStatistics{timestamps,load_kw:vec![Some("100".into());8760]}};
  request
 }
 #[test] fn saved_statistics_cache_reopens_without_runtime_and_never_changes_project_input(){
  let path=std::env::temp_dir().join(format!("yhc-statistics-cache-{}.sqlite",uuid::Uuid::new_v4()));
  let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let fixture:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1/golden-cases.json")).unwrap();
  let source:crate::working_draft::DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"统计保存测试","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":fixture["cases"][0]["value"]})).unwrap();
  crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
  let before:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();drop(db);
  let mut request=sample_statistics();request.project_id=Some(project.project_id.clone());
  request.bill_totals=Some((1..=12).map(|m|(format!("2026-{m:02}"),Some("74400".into()))).collect());
  let resources=std::path::PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").unwrap());
  let result=tauri::async_runtime::block_on(statistics_cached(resources.clone(),path.clone(),request.clone())).unwrap();
  let file=statistics_file(&path,&project.project_id).unwrap();let bytes=std::fs::read(&file).unwrap();assert!(bytes.len()<8192);let modified=std::fs::metadata(&file).unwrap().modified().unwrap();
  // A second opening has no executable available. Only a persisted read can succeed.
  let missing=std::path::PathBuf::from("never-use-a-runtime-on-cache-hit");
  assert_eq!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),request.clone())).unwrap(),result);
  assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(),modified);
  let mut changed=request.clone();changed.bill_totals.as_mut().unwrap().insert("2026-01".into(),Some("70000".into()));assert!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),changed)).is_err());
  let mut changed=request.clone();changed.statistics.load_kw[0]=Some("101".into());assert!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),changed)).is_err());
  let mut changed=request.clone();changed.current["defaultParameters"]["productionSettings"]["weeklyRestType"]=json!("单休");assert!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),changed)).is_err());
  let mut updated=request.clone();updated.bill_totals.as_mut().unwrap().insert("2026-01".into(),Some("70000".into()));
  let refreshed=tauri::async_runtime::block_on(statistics_cached(resources.clone(),path.clone(),updated.clone())).unwrap();assert_eq!(refreshed["billReview"][0]["coefficient"],"0.94");
  assert_eq!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),updated)).unwrap(),refreshed);
  assert_eq!(tauri::async_runtime::block_on(statistics_cached(resources,path.clone(),request.clone())).unwrap(),result);
  let mut outside=request.clone();outside.project_id=Some("../outside".into());assert!(tauri::async_runtime::block_on(statistics_cached(missing.clone(),path.clone(),outside)).is_err());
  let mut corrupt:Value=serde_json::from_slice(&bytes).unwrap();corrupt["result"]["annualEffectiveDays"]=json!("999");std::fs::write(&file,serde_json::to_vec(&corrupt).unwrap()).unwrap();assert!(tauri::async_runtime::block_on(statistics_cached(missing,path.clone(),request)).is_err());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();let after:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();assert_eq!(before,after);drop(db);
  std::fs::remove_file(&file).unwrap();std::fs::remove_dir(file.parent().unwrap()).unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn strict_statistics_dispatch_rejects_unknown_fields(){
  let v=json!({"current":{},"countryCode":"CN","historyWindowStart":"2026-01-01","historyWindowEndExclusive":"2027-01-01","statistics":{"timestamps":[],"loadKw":[]}});
  assert!(matches!(serde_json::from_value::<ConfigurationRequest>(v.clone()),Ok(ConfigurationRequest::Statistics(_))));
  let mut bad=v.clone();bad["unsafe"]=json!(true);assert!(serde_json::from_value::<ConfigurationRequest>(bad).is_err());
  let mut bad=v;bad["statistics"]["unknown"]=json!(0);assert!(serde_json::from_value::<ConfigurationRequest>(bad).is_err());
 }
 #[test] fn actual_saved_hour_statistics_uses_calendar_and_produces_compact_bound_result(){
  let request=sample_statistics();
  let resources=std::path::PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").unwrap());
  let result=tauri::async_runtime::block_on(statistics(resources,request)).unwrap();
  assert_eq!(result["months"][0]["productionDays"],22);assert_eq!(result["months"][0]["restDays"],9);
  assert_eq!(result["months"][0]["effectiveDays"],"31.000000000");assert_eq!(result["annualEffectiveDays"],"365.000000000");
  assert!(serde_json::to_vec(&result).unwrap().len()<4096);assert!(result.get("hours").is_none());
 }
}
