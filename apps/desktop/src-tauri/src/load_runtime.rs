//! Internal saved-state invocation; no UI command, storage, network or input defaults.

use crate::load_project::MeterLoadState;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

const ALGORITHM_VERSION: &str = "5.0.0";
const ZIP_SHA: &str = "97dae5274cc54867065e8d5a3226e48c35017ed332a0fdb0e27d5b5821961297";
const EXE_SHA: &str = "31fe10b4ed82a2f960af0ef9931f46a4b84ff286f8b6ffd9dee098cf4f10f17f";
const MAX_OUTPUT: usize = 16 * 1024 * 1024;

#[derive(serde::Serialize)]
pub(crate) struct LoadArchiveEntry {
    name: String,
    base64: String,
}

pub(crate) fn unpack_load_archive(bytes: Vec<u8>) -> Result<Vec<LoadArchiveEntry>, String> {
    const MAX_WORKBOOK: u64 = 32 * 1024 * 1024;
    const MAX_EXPANDED: u64 = 64 * 1024 * 1024;
    if bytes.is_empty() || bytes.len() > crate::cloud_project::MAX_LOCAL_ATTACHMENT_BYTES {
        return Err("负荷 ZIP 不能为空或超过 50 MiB。".into());
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|_| "无法打开负荷 ZIP，请检查压缩包是否完整。")?;
    if archive.len() > 100 {
        return Err("负荷 ZIP 内最多支持 100 个条目。".into());
    }
    let mut entries = Vec::new();
    let mut expanded = 0;
    let mut names = std::collections::BTreeSet::new();
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(|_| "无法读取负荷 ZIP 目录。")?;
        let name = entry.name().to_owned();
        let lower = name.to_ascii_lowercase();
        if entry.is_dir() || (!lower.ends_with(".xlsx") && !lower.ends_with(".xls")) {
            continue;
        }
        if entry.enclosed_name().is_none() || entry.is_symlink() || name.chars().any(char::is_control) || !names.insert(lower) {
            return Err(format!("ZIP 内工作簿名称重复或路径无效：{name}"));
        }
        let len = entry.size();
        let limit = MAX_WORKBOOK.min(MAX_EXPANDED - expanded);
        if len == 0 || len > limit {
            return Err(format!("ZIP 内工作簿为空或超出限制（单个 32 MiB，合计 64 MiB）：{name}"));
        }
        drop(entry);
        let mut workbook = Vec::new();
        archive.by_index(index).map_err(|_| format!("无法解压工作簿，请检查压缩格式或密码：{name}"))?
            .take(len + 1).read_to_end(&mut workbook).map_err(|_| format!("工作簿解压或校验失败：{name}"))?;
        if workbook.len() as u64 != len {
            return Err(format!("工作簿解压大小与 ZIP 目录不一致：{name}"));
        }
        expanded += len;
        entries.push(LoadArchiveEntry { name, base64: STANDARD.encode(workbook) });
    }
    if entries.is_empty() { return Err("ZIP 中没有 Excel 负荷表（.xlsx 或 .xls）。".into()); }
    Ok(entries)
}

#[cfg(test)]
mod load_archive_tests {
    use super::*;

    #[test]
    fn extracts_only_workbooks_and_keeps_member_names() {
        let mut archive = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for name in ["说明.txt", "月表/一月.xlsx", "二月.xls"] {
            archive.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            archive.write_all(name.as_bytes()).unwrap();
        }
        let entries = unpack_load_archive(archive.finish().unwrap().into_inner()).unwrap();
        assert_eq!(entries.iter().map(|entry| entry.name.as_str()).collect::<Vec<_>>(), ["月表/一月.xlsx", "二月.xls"]);
        assert_eq!(STANDARD.decode(&entries[0].base64).unwrap(), "月表/一月.xlsx".as_bytes());
    }
}

#[derive(Clone,Debug,serde::Deserialize,serde::Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct GenerationWindow{pub history_window_start:String,pub history_window_end_exclusive:String,pub calendar:Value,pub tou:Value}
#[derive(Clone,Debug,serde::Deserialize,serde::Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct GenerationRequest{pub action:String,pub history_window_end_exclusive:String,pub windows:Vec<GenerationWindow>}

pub(crate) async fn compute_action(resource_dir:PathBuf,saved:MeterLoadState,generation:GenerationRequest,previous:Option<Value>)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
  if !matches!(generation.action.as_str(),"RESIMULATE"|"COMPLETE")||generation.windows.is_empty(){return Err("LOAD_GENERATION_INPUT_INVALID".into());}
  let (exe,dir)=locate_runtime(&resource_dir)?;
  let mut input=serde_json::to_value(&saved).map_err(|_|"LOAD_SAVED_INPUT_INVALID")?;
  input["generation"]=serde_json::to_value(&generation).map_err(|_|"LOAD_SAVED_INPUT_INVALID")?;
  input["previousResult"]=previous.clone().unwrap_or(Value::Null);
  let response=run_input(&exe,&dir,serde_json::to_vec(&input).map_err(|_|"LOAD_SAVED_INPUT_INVALID")?,Duration::from_secs(60),MAX_OUTPUT)?;
  validate_action_response(&response,&saved,&generation,previous.as_ref())?;
  let targets=response["result"]["monthlyTargets"].as_array().unwrap();let hours=response["result"]["hours"].as_array().unwrap();
  if generation.action=="COMPLETE"{if let Some(old)=previous{
   for row in old["monthlyTargets"].as_array().ok_or("LOAD_RESULT_CORRUPT")?{if !targets.contains(row){return Err("LOAD_RESPONSE_HISTORY_CHANGED".into());}}
   let actual=hours.iter().map(|row|(row[0].as_str().unwrap(),row)).collect::<std::collections::HashMap<_,_>>();
   for row in old["hours"].as_array().ok_or("LOAD_RESULT_CORRUPT")?{if actual.get(row[0].as_str().ok_or("LOAD_RESULT_CORRUPT")?)!=Some(&row){return Err("LOAD_RESPONSE_HISTORY_CHANGED".into());}}
  }}
  Ok(response)
 }).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED".to_owned())?
}

fn validate_action_response(response:&Value,saved:&MeterLoadState,generation:&GenerationRequest,previous:Option<&Value>)->Result<(),String>{
 let invalid=||"LOAD_RESPONSE_INVALID".to_owned();
 if response.as_object().map(|r|r.len())!=Some(5)||response["projectId"].as_str()!=Some(&saved.project_id)||response["meterId"].as_str()!=Some(&saved.meter_id)||response["sourceRevision"].as_i64()!=Some(saved.revision)||response["algorithmVersion"]!=ALGORITHM_VERSION||response["result"]["algorithmVersion"]!=ALGORITHM_VERSION||!result_fields_valid(&response["result"]){return Err(invalid());}
 let ordinal=|period:&str|->Option<u32>{if period.len()!=7||!period.is_ascii()||&period[4..5]!="-"{return None;}let y=period[..4].parse::<u32>().ok()?;let m=period[5..].parse::<u32>().ok()?;if y==0||!(1..=12).contains(&m){return None;}Some(y*12+m-1)};
 let boundary=|value:&str|->Option<u32>{if value.len()!=10||!value.ends_with("-01"){return None;}ordinal(&value[..7])};
 let end=boundary(&generation.history_window_end_exclusive).ok_or_else(invalid)?;
 let start=end.checked_sub(12).ok_or_else(invalid)?;
 let mut earliest=start;let mut expected=std::collections::HashSet::new();
 if generation.action=="COMPLETE"{if let Some(old)=previous{for row in old["monthlyTargets"].as_array().ok_or_else(invalid)?{let period=ordinal(row["period"].as_str().ok_or_else(invalid)?).ok_or_else(invalid)?;earliest=earliest.min(period);expected.insert(period);}}}
 expected.extend(earliest..end);
 let targets=response["result"]["monthlyTargets"].as_array().unwrap();let hours=response["result"]["hours"].as_array().unwrap();
 let numeric=|value:&Value|->bool{value.as_str().is_some_and(|text|text.parse::<f64>().is_ok_and(|number|number.is_finite()&&number>=0.0))};
 let mut actual=std::collections::HashSet::new();let mut counts=std::collections::HashMap::<u32,u32>::new();let mut stamps=std::collections::HashSet::new();
 for row in targets{let period=ordinal(row["period"].as_str().unwrap()).ok_or_else(invalid)?;if !actual.insert(period)||!numeric(&row["energyKwh"]){return Err(invalid());}}
 if actual!=expected{return Err(invalid());}
 for row in hours{
  let stamp=row[0].as_str().unwrap();if stamp.len()!=19||!stamp.is_ascii()||&stamp[7..8]!="-"||&stamp[10..11]!="T"||&stamp[13..]!=":00:00"||!stamps.insert(stamp){return Err(invalid());}
  let period=ordinal(&stamp[..7]).ok_or_else(invalid)?;let day=stamp[8..10].parse::<u32>().map_err(|_|invalid())?;let hour=stamp[11..13].parse::<u32>().map_err(|_|invalid())?;
  let days=match period%12+1{2=>28,4|6|9|11=>30,_=>31};
  if !expected.contains(&period)||day==0||day>days||hour>23||!numeric(&row[1])||!row[5].as_object().unwrap().values().all(numeric){return Err(invalid());}
  *counts.entry(period).or_default()+=1;
 }
 if expected.iter().any(|period|counts.get(period).copied()!=Some(match period%12+1{2=>28,4|6|9|11=>30,_=>31}*24))||!hours.windows(2).all(|rows|rows[0][0].as_str()<rows[1][0].as_str()){return Err(invalid());}
 Ok(())
}

// Next workflow stage supplies a repository-read saved state after releasing its DB lock.
// Not a tauri::command and never accepts UI executable paths or raw parameters.
pub(crate) async fn compute_saved(
    resource_dir: PathBuf,
    saved: MeterLoadState,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || simulate_saved(&resource_dir, &saved))
        .await
        .map_err(|_| "LOAD_RUNTIME_TASK_FAILED".to_owned())?
}

fn simulate_saved(resource_dir: &Path, saved: &MeterLoadState) -> Result<Value, String> {
    let (exe, dir) = locate_runtime(resource_dir)?;
    run_saved(&exe, &dir, saved, Duration::from_secs(60), MAX_OUTPUT)
}

pub(crate) async fn compose_monthly(resource_dir:PathBuf,base:Vec<String>,factors:Vec<String>)->Result<Vec<String>,String>{
    tauri::async_runtime::spawn_blocking(move || {
        let (exe,dir)=locate_runtime(&resource_dir)?;
        let request=serde_json::json!({"operation":"COMPOSE_MONTHLY_WEIGHTS","baseRatiosPercent":base,"fixedMultipliers":factors});
        let response=run_input(&exe,&dir,serde_json::to_vec(&request).map_err(|_|"LOAD_SAVED_INPUT_INVALID")?,Duration::from_secs(10),64*1024)?;
        if response.as_object().is_none_or(|v|v.len()!=4) || response["operation"]!=request["operation"] || response["baseRatiosPercent"]!=request["baseRatiosPercent"] || response["fixedMultipliers"]!=request["fixedMultipliers"] {return Err("LOAD_RESPONSE_INVALID".into());}
        let values:Vec<String>=serde_json::from_value(response["effectiveRatiosPercent"].clone()).map_err(|_|"LOAD_RESPONSE_INVALID")?;
        if values.len()!=12 || values.iter().any(|v|!crate::load_project::positive_weight(v)){return Err("LOAD_RESPONSE_INVALID".into());}
        Ok(values)
    }).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED".to_string())?
}

// Explicit new-project percentage-point composition. Sampling and persistence remain
// in the project workflow; the original plugin alone calculates base + offset.
pub(crate) async fn compose_monthly_offsets(
    resource_dir: PathBuf, base: Vec<String>, offsets: Vec<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (exe, dir) = locate_runtime(&resource_dir)?;
        let request = serde_json::json!({"operation":"COMPOSE_MONTHLY_OFFSETS",
            "baseRatiosPercent":base,"fixedOffsetsPercent":offsets});
        let response = run_input(&exe, &dir,
            serde_json::to_vec(&request).map_err(|_| "LOAD_SAVED_INPUT_INVALID")?,
            Duration::from_secs(10), 64 * 1024)?;
        validate_monthly_offsets_response(response, &request)
    }).await.map_err(|_| "LOAD_RUNTIME_TASK_FAILED".to_owned())?
}

fn validate_monthly_offsets_response(response: Value, request: &Value) -> Result<Vec<String>, String> {
    if response.as_object().is_none_or(|value| value.len() != 4)
        || response["operation"] != "COMPOSE_MONTHLY_OFFSETS"
        || response["operation"] != request["operation"]
        || response["baseRatiosPercent"] != request["baseRatiosPercent"]
        || response["fixedOffsetsPercent"] != request["fixedOffsetsPercent"] {
        return Err("LOAD_RESPONSE_INVALID".into());
    }
    let values: Vec<String> = serde_json::from_value(response["effectiveRatiosPercent"].clone())
        .map_err(|_| "LOAD_RESPONSE_INVALID")?;
    if values.len() != 12 || values.iter().any(|value| !crate::load_project::positive_weight(value)) {
        return Err("LOAD_RESPONSE_INVALID".into());
    }
    Ok(values)
}

pub(crate) async fn schedule_statistics(resource_dir:PathBuf,parameters:Value)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
  let(exe,dir)=locate_runtime(&resource_dir)?;
  let input=serde_json::json!({"operation":"SCHEDULE_STATISTICS","parameters":parameters});
  let response=run_input(&exe,&dir,serde_json::to_vec(&input).map_err(|_|"LOAD_PARAMETERS_INVALID")?,Duration::from_secs(10),64*1024)?;
  validate_statistics_response(response,&parameters)
 }).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED".to_owned())?
}
pub(crate) fn validate_statistics_response(response:Value,parameters:&Value)->Result<Value,String>{
 use sha2::{Digest,Sha256};
 let invalid=||"LOAD_RESPONSE_INVALID".to_owned();let result=&response["result"];
 let hash=format!("{:x}",Sha256::digest(serde_json::to_vec(&serde_json::json!([parameters["timestamps"],parameters["loadKw"]])).map_err(|_|invalid())?));
 let decimal=|value:&Value|value.is_null()||value.as_str().is_some_and(|s|s.len()<100&&s.parse::<f64>().is_ok_and(|v|v.is_finite()&&v>=0.0));
 if response.as_object().is_none_or(|o|o.len()!=2)||response["operation"]!="SCHEDULE_STATISTICS"||result.as_object().is_none_or(|o|o.len()!=(if parameters.get("billTotals").is_some(){9}else{7})||!["algorithmVersion","methodVersion","historyWindowStart","historyWindowEndExclusive","loadSha256","months","annualEffectiveDays"].iter().all(|k|o.contains_key(*k)))||result["algorithmVersion"]!="5.0.0"||result["methodVersion"]!="SCHEDULE_DAY_STATISTICS_V1"||result["historyWindowStart"]!=parameters["historyWindowStart"]||result["historyWindowEndExclusive"]!=parameters["historyWindowEndExclusive"]||result["loadSha256"]!=hash||!decimal(&result["annualEffectiveDays"]){return Err(invalid());}
 if parameters.get("billTotals").is_some(){
  let expected=format!("{:x}",Sha256::digest(serde_json::to_vec(&parameters["billTotals"]).map_err(|_|invalid())?));
  let review=result["billReview"].as_array().ok_or_else(invalid)?;
  if result["billSha256"]!=expected||review.len()!=12||review.iter().any(|r|r.as_object().is_none_or(|o|o.len()!=3||!["month","coefficient","matches"].iter().all(|k|o.contains_key(*k)))||!decimal(&r["coefficient"])||!(r["matches"].is_null()||r["matches"].is_boolean())||r["coefficient"].is_null()!=r["matches"].is_null()){return Err(invalid());}
 }
 let rows=result["months"].as_array().ok_or_else(invalid)?;if rows.len()!=12{return Err(invalid());}
 let axis=parameters["timestamps"].as_array().ok_or_else(invalid)?;let months=axis.iter().filter_map(Value::as_str).map(|s|s.get(..7)).collect::<Option<std::collections::BTreeSet<_>>>().ok_or_else(invalid)?;
 if months.len()!=12{return Err(invalid());}
 for(row,month)in rows.iter().zip(months){let days=axis.iter().filter(|s|s.as_str().is_some_and(|s|s.starts_with(month))).count()/24;
  let known=!parameters["productionSettings"].is_null();
  let production=if known{row["productionDays"].as_u64().ok_or_else(invalid)?}else{0};let rest=if known{row["restDays"].as_u64().ok_or_else(invalid)?}else{0};
  if !known&&(!row["productionDays"].is_null()||!row["restDays"].is_null()||!row["weightedRestDays"].is_null()||!row["effectiveDays"].is_null()){return Err(invalid());}
  if parameters.get("billTotals").is_some()&&result["billReview"].as_array().unwrap().iter().filter(|r|r["month"]==month).count()!=1{return Err(invalid());}
  if row.as_object().is_none_or(|o|o.len()!=5||!["month","productionDays","restDays","weightedRestDays","effectiveDays"].iter().all(|k|o.contains_key(*k)))||row["month"]!=month||known&&production+rest!=days as u64||!decimal(&row["weightedRestDays"])||!decimal(&row["effectiveDays"])||row["weightedRestDays"].is_null()!=row["effectiveDays"].is_null(){return Err(invalid());}
 }
 Ok(result.clone())
}
pub(crate) async fn configuration_preview(resource_dir:PathBuf,parameters:Value)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
  let(exe,dir)=locate_runtime(&resource_dir)?;
  let request=serde_json::json!({"operation":"CONFIGURATION_PREVIEW","parameters":parameters});
  let response=run_input(&exe,&dir,serde_json::to_vec(&request).map_err(|_|"LOAD_PARAMETERS_INVALID")?,Duration::from_secs(60),MAX_OUTPUT)?;
  validate_preview_response(response)
 }).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED".to_string())?
}
pub(crate) async fn configuration_percentages(resource_dir:PathBuf,request:Value)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
  let(exe,dir)=locate_runtime(&resource_dir)?;
  let result=run_input(&exe,&dir,serde_json::to_vec(&request).map_err(|_|"LOAD_PARAMETERS_INVALID")?,Duration::from_secs(10),64*1024)?;
  let capture=request["operation"]=="CAPTURE_CONFIGURATION_PERCENTAGES";
  if result.as_object().is_none_or(|object|object.len()!=if capture{5}else{4})||result["operation"]!=request["operation"]||result["method"]!="ADDITIVE_PERCENTAGE_POINTS_V1"||capture&&result["seed"]!=request["seed"]{return Err("LOAD_RESPONSE_INVALID".into());}
  for (group,prefix,size) in [("monthly","monthly",12),("shifts","shift",4)]{
   let row=&result[group];
   if row.as_object().is_none_or(|object|object.len()!=3+usize::from(capture)+usize::from(group=="shifts"))||row["baseRatiosPercent"]!=request[format!("{prefix}BaseRatiosPercent")]{return Err("LOAD_RESPONSE_INVALID".into());}
   for field in ["baseRatiosPercent","fixedOffsetsPercent","effectiveRatiosPercent"]{
    if row[field].as_array().is_none_or(|items|items.len()!=size||items.iter().any(|item|item.as_str().is_none_or(|text|!crate::load_project::plain_percentage(text,field=="fixedOffsetsPercent")))){return Err("LOAD_RESPONSE_INVALID".into());}
   }
   if capture&&row["amplitudesPercent"]!=request[format!("{prefix}AmplitudesPercent")]||!capture&&row["fixedOffsetsPercent"]!=request[format!("{prefix}OffsetsPercent")]{return Err("LOAD_RESPONSE_INVALID".into());}
  }
  if result["monthly"]["effectiveRatiosPercent"].as_array().unwrap().iter().any(|item|!crate::load_project::positive_weight(item.as_str().unwrap()))||result["shifts"]["effectiveRatios"].as_array().is_none_or(|items|items.len()!=4||items.iter().any(|item|item.as_str().is_none_or(|text|!crate::load_project::plain_percentage(text,false)))){return Err("LOAD_RESPONSE_INVALID".into());}
  Ok(result)
 }).await.map_err(|_|"LOAD_RUNTIME_TASK_FAILED".to_string())?
}
fn validate_preview_response(response:Value)->Result<Value,String>{
 if response.as_object().is_none_or(|v|v.len()!=2)||response["operation"]!="CONFIGURATION_PREVIEW"
   ||response["result"]["algorithmVersion"]!=ALGORITHM_VERSION
   ||response["result"]["hours"].as_array().is_none_or(|v|v.len()!=8760)
   ||response["result"]["monthlyTargets"].as_array().is_none_or(|v|v.len()!=12)
   ||!result_fields_valid(&response["result"]){return Err("LOAD_RESPONSE_INVALID".into());}
 Ok(response["result"].clone())
}

pub(crate) fn locate_runtime(resource_dir: &Path) -> Result<(PathBuf, PathBuf), String> {
    let root = crate::portable::runtime_path(resource_dir,"load-runtime")?;
    let manifest: Value = serde_json::from_slice(
        &fs::read(root.join("manifest.json")).map_err(|_| "LOAD_RUNTIME_MISSING")?,
    )
    .map_err(|_| "LOAD_RUNTIME_IDENTITY_INVALID")?;
    if manifest["version"] != "3.13.16"
        || manifest["architecture"] != "windows-x64"
        || manifest["zipSha256"] != ZIP_SHA
        || manifest["executableSha256"] != EXE_SHA
        || manifest["algorithmVersion"] != ALGORITHM_VERSION
    {
        return Err("LOAD_RUNTIME_IDENTITY_INVALID".into());
    }
    for file in [
        "python.exe",
        "python313.dll",
        "python3.dll",
        "python313.zip",
        "_decimal.pyd",
        "LICENSE.txt",
    ] {
        if !root.join(file).is_file() {
            return Err("LOAD_RUNTIME_MISSING".into());
        }
    }
    let exe = root
        .join("python.exe")
        .canonicalize()
        .map_err(|_| "LOAD_RUNTIME_MISSING")?;
    let bytes = fs::read(&exe).map_err(|_| "LOAD_RUNTIME_MISSING")?;
    if format!("{:x}", Sha256::digest(&bytes)) != EXE_SHA
        || fs::read_to_string(root.join("python313._pth"))
            .map_err(|_| "LOAD_RUNTIME_MISSING")?
            .replace("\r\n", "\n")
            != "python313.zip\n.\n../load-engine\n"
    {
        return Err("LOAD_RUNTIME_IDENTITY_INVALID".into());
    }
    let engine = crate::portable::runtime_path(resource_dir,"load-engine/yhc_load")?;
    for file in [
        "__init__.py",
        "__main__.py",
        "core.py",
        "allocation.py",
        "monthly.py",
        "tou.py",
        "calendar.py",
    ] {
        if !engine.join(file).is_file() {
            return Err("LOAD_RUNTIME_MISSING".into());
        }
    }
    Ok((
        exe,
        root.canonicalize().map_err(|_| "LOAD_RUNTIME_MISSING")?,
    ))
}

// Retain a bounded buffer while always draining the OS pipe. The owner notices
// overflow, terminates only its child, waits it out, then joins all three workers.
fn drain(
    mut stream: impl Read,
    limit: usize,
    overflow: Arc<AtomicBool>,
) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = stream
            .read(&mut chunk)
            .map_err(|_| "LOAD_RUNTIME_IO_FAILED")?;
        if n == 0 {
            return Ok(bytes);
        }
        let retained = n.min(limit.saturating_sub(bytes.len()));
        bytes.extend_from_slice(&chunk[..retained]);
        if retained != n {
            overflow.store(true, Ordering::Release);
        }
    }
}

fn run_saved(
    exe: &Path,
    dir: &Path,
    saved: &MeterLoadState,
    timeout: Duration,
    output_limit: usize,
) -> Result<Value, String> {
    if saved.revision < 1 || saved.project_id.trim().is_empty() || saved.meter_id.trim().is_empty()
    {
        return Err("LOAD_SAVED_IDENTITY_INVALID".into());
    }
    let input = serde_json::to_vec(saved).map_err(|_| "LOAD_SAVED_INPUT_INVALID")?;
    validate_response(run_input(exe,dir,input,timeout,output_limit)?,saved)
}

fn run_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize)->Result<Value,String>{
    run_fixed_input(exe,dir,input,timeout,output_limit,FixedModule::Load)
}

#[derive(serde::Deserialize, serde::Serialize)]
pub(crate) struct BillDocument {
    name: String,
    data: String,
    pages: Option<Vec<String>>,
}

impl BillDocument {
    pub(crate) fn has_text(&self) -> bool {
        self.pages.is_some()
    }
}

/// `reader`: where the site edition has it (`bill_reader.rs`).
pub(crate) fn inspect_bill_archives(resource_dir: &Path, reader: Option<PathBuf>, archives: Vec<String>, document: Option<BillDocument>) -> Result<Value, String> {
    let text = document.as_ref().is_some_and(BillDocument::has_text);
    let input = match document {
        Some(file) if archives.is_empty() && file.name.len() <= 1024 && file.data.len() <= 6_990_508
            && file.pages.as_ref().is_none_or(|pages| pages.len() <= 20 && pages.iter().map(String::len).sum::<usize>() <= 512 * 1024) => serde_json::to_vec(&file),
        None if (1..=4).contains(&archives.len()) && archives.iter().map(String::len).sum::<usize>() <= 13_981_028 => serde_json::to_vec(&archives),
        _ => return Err("BILL_ZIP_LIMIT".into()),
    }.map_err(|_| "BILL_ZIP_INVALID")?;
    // Without a reader only text can be read (`BillDocument::has_text`); the folder is then empty.
    let reader = if text { tempfile::tempdir().map_err(|_| "BILL_ZIP_READER_UNAVAILABLE")? } else { bill_reader_bundle(reader)? };
    let (exe, dir) = locate_runtime(resource_dir)?;
    let result = run_fixed_input(&exe, &dir, input, Duration::from_secs(120), 512 * 1024, FixedModule::BillZip(reader.path()))
        .map_err(|_| "BILL_ZIP_INVALID")?;
    if let Some(error) = result["error"].as_str() {
        return Err(if error == "BILL_ZIP_READER_UNAVAILABLE" { error } else { "BILL_ZIP_INVALID" }.into());
    }
    Ok(result)
}

#[cfg(yhc_bill_ocr)]
fn bill_reader_bundle(_: Option<PathBuf>) -> Result<tempfile::TempDir, String> {
    unpack_bill_reader(std::io::Cursor::new(include_bytes!(env!("YHC_BILL_OCR_BUNDLE"))))
}

#[cfg(not(yhc_bill_ocr))]
fn bill_reader_bundle(reader: Option<PathBuf>) -> Result<tempfile::TempDir, String> {
    let missing = "BILL_ZIP_READER_UNAVAILABLE";
    unpack_bill_reader(fs::File::open(reader.ok_or(missing)?).map_err(|_| missing)?)
}

fn unpack_bill_reader(bundle: impl std::io::Read + std::io::Seek) -> Result<tempfile::TempDir, String> {
    let error = |_| "BILL_ZIP_READER_UNAVAILABLE".to_owned();
    let target = tempfile::Builder::new().prefix("yhc-bill-ocr-").tempdir()
        .map_err(|_| "BILL_ZIP_READER_UNAVAILABLE".to_owned())?;
    // The signed executable owns these files. Use a job directory so subsequent
    // imports do not execute stale vendor binaries from previous sessions.
    zip::ZipArchive::new(bundle).map_err(error)?
        .extract(target.path()).map_err(error)?;
    Ok(target)
}

// Only this fixed professional module is added; no caller-supplied executable,
// script, module or flags. The original LOAD calls remain on the same branch.
pub(crate) fn run_pv_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize)->Result<Value,String>{
    run_fixed_input(exe,dir,input,timeout,output_limit,FixedModule::Pv)
        .map_err(|code|if code.starts_with("LOAD_"){code.replacen("LOAD_","PV_",1)}else{code})
}
pub(crate) fn run_storage_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize)->Result<Value,String>{
    run_fixed_input(exe,dir,input,timeout,output_limit,FixedModule::Storage)
        .map_err(|code|if code.starts_with("LOAD_"){code.replacen("LOAD_","STORAGE_",1)}else{code})
}
pub(crate) fn run_wind_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize)->Result<Value,String>{
    run_fixed_input(exe,dir,input,timeout,output_limit,FixedModule::Wind)
        .map_err(|code|if code.starts_with("LOAD_"){code.replacen("LOAD_","WIND_",1)}else{code})
}
pub(crate) fn run_formal_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize,cancel:Arc<AtomicBool>)->Result<Value,String>{
    if cancel.load(Ordering::Acquire){return Err("FORMAL_CANCELLED".into());}
    let request:Value=serde_json::from_slice(&input).map_err(|_|"FORMAL_REQUEST_INVALID")?;
    crate::formal_runtime::validate_envelope(&request)?;
    let response=run_fixed_input_cancellable(exe,dir,input,timeout,output_limit,FixedModule::Formal,Some(cancel))
        .map_err(|code|if code.starts_with("LOAD_"){code.replacen("LOAD_","FORMAL_",1)}else{code})?;
    if response["ok"]==false{
        if response.as_object().is_none_or(|r|r.len()!=5)||response["protocolVersion"]!=1||response["requestId"]!=request["requestId"]||response["operation"]!=request["operation"]{return Err("FORMAL_RESPONSE_INVALID".into());}
        let code=response["errorCode"].as_str().filter(|code|code.len()<=100&&code.bytes().all(|b|b.is_ascii_uppercase()||b.is_ascii_digit()||b==b'_')
            &&["FORMAL_","PV_FORMAL_","PV_SOLAR_","CABLE_"].iter().any(|prefix|code.starts_with(prefix))).ok_or("FORMAL_RESPONSE_INVALID")?;
        return Err(code.to_owned());
    }
    Ok(response)
}
pub(crate) fn run_meter_metrics(resources: &Path, members: &[Value]) -> Result<Value, String> {
    let (exe, dir) = locate_runtime(resources)?;
    let input = serde_json::to_vec(members).map_err(|_| "PROJECT_METER_CASHFLOW_INVALID")?;
    run_fixed_input(&exe, &dir, input, Duration::from_secs(30), 256 * 1024, FixedModule::MeterMetrics)
}

#[derive(Clone,Copy)]
enum FixedModule<'a>{Load,Pv,Storage,Wind,Formal,MeterMetrics,BillZip(&'a Path)}

fn run_fixed_input(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize,module:FixedModule<'_>)->Result<Value,String>{
    run_fixed_input_cancellable(exe,dir,input,timeout,output_limit,module,None)
}
fn run_fixed_input_cancellable(exe:&Path,dir:&Path,input:Vec<u8>,timeout:Duration,output_limit:usize,module:FixedModule<'_>,cancel:Option<Arc<AtomicBool>>)->Result<Value,String>{
    if input.len() > MAX_OUTPUT {
        return Err("LOAD_SAVED_INPUT_TOO_LARGE".into());
    }
    let mut command = Command::new(exe);
    command.args(["-B", "-I", "-S", "-X", "utf8"]);
    let target = match module {
        FixedModule::Load => "yhc_load",
        FixedModule::Pv => "yhc_load.yhc_pv",
        FixedModule::Storage => "yhc_load.yhc_storage",
        FixedModule::Wind => "yhc_load.yhc_wind",
        FixedModule::Formal => "yhc_load.yhc_pv_formal",
        FixedModule::MeterMetrics => include_str!("project_proposal/meter_metrics.py"),
        FixedModule::BillZip(_) => include_str!("../../load-engine/yhc_load/bill_zip_intake.py"),
    };
    command.args([if matches!(module, FixedModule::BillZip(_)|FixedModule::MeterMetrics) { "-c" } else { "-m" }, target])
        .current_dir(dir)
        .env_remove("PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let FixedModule::BillZip(reader) = module {
        command.arg(reader);
    }
    // -I already ignores PYTHON*; remove them explicitly as well. No PATH lookup.
    for (name, _) in std::env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("PYTHON")
        {
            command.env_remove(name);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|_| "LOAD_RUNTIME_START_FAILED")?;
    // The fixed modules that may spawn descendants receive a private kill-on-close job.
    let _child_job=if matches!(module,FixedModule::Formal|FixedModule::MeterMetrics|FixedModule::BillZip(_)){match crate::formal_runtime::FormalChildJob::attach(&child){
        Ok(job)=>Some(job),Err(error)=>{let _=child.kill();let _=child.wait();return Err(error);}
    }}else{None};
    let mut stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let overflow = Arc::new(AtomicBool::new(false));
    let writer = thread::spawn(move || {
        stdin
            .write_all(&input)
            .map_err(|_| "LOAD_RUNTIME_IO_FAILED".to_owned())
    });
    let out_flag = overflow.clone();
    let err_flag = overflow.clone();
    let out = thread::spawn(move || drain(stdout, output_limit, out_flag));
    let err = thread::spawn(move || drain(stderr, 64 * 1024, err_flag));
    let start = Instant::now();
    let status = loop {
        if cancel.as_ref().is_some_and(|flag|flag.load(Ordering::Acquire)){
            break Err("FORMAL_CANCELLED".to_owned());
        }
        if overflow.load(Ordering::Acquire) {
            break Err("LOAD_RUNTIME_OUTPUT_LIMIT".to_owned());
        }
        if start.elapsed() >= timeout {
            break Err("LOAD_RUNTIME_TIMEOUT".to_owned());
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => thread::sleep(Duration::from_millis(10)),
            Err(_) => break Err("LOAD_RUNTIME_IO_FAILED".to_owned()),
        }
    };
    if status.is_err() {
        let _ = child.kill();
    }
    let reaped = child.wait(); // Never leave our child running, even on a read/write/timeout failure.
    let written = writer.join().map_err(|_| "LOAD_RUNTIME_IO_FAILED");
    let output = out.join().map_err(|_| "LOAD_RUNTIME_IO_FAILED");
    let diagnostic = err.join().map_err(|_| "LOAD_RUNTIME_IO_FAILED");
    let status = status?;
    reaped.map_err(|_| "LOAD_RUNTIME_IO_FAILED")?;
    let output = output??;
    let diagnostic = diagnostic??;
    if overflow.load(Ordering::Acquire) {
        return Err("LOAD_RUNTIME_OUTPUT_LIMIT".into());
    }
    if !status.success() {
        if matches!(module,FixedModule::Formal){
            written??;
            if status.code()!=Some(2)||!diagnostic.is_empty(){return Err("FORMAL_CALCULATION_FAILED".into());}
            return serde_json::from_slice(&output).map_err(|_|"FORMAL_RESPONSE_INVALID".into());
        }
        return Err(match module{FixedModule::Load=>safe_diagnostic(&diagnostic),FixedModule::Pv=>safe_pv_diagnostic(&diagnostic),
            FixedModule::Storage=>safe_storage_diagnostic(&diagnostic),FixedModule::Wind=>safe_wind_diagnostic(&diagnostic),
            FixedModule::MeterMetrics=>"PROJECT_METER_METRICS_FAILED".into(),
            FixedModule::BillZip(_)=>"BILL_ZIP_INVALID".into(),FixedModule::Formal=>unreachable!()});
    }
    written??;
    if !diagnostic.is_empty() {
        return Err("LOAD_RUNTIME_DIAGNOSTIC_UNEXPECTED".into());
    }
    let response = serde_json::from_slice(&output).map_err(|_| "LOAD_RESPONSE_INVALID")?;
    Ok(response)
}

fn safe_wind_diagnostic(bytes:&[u8])->String{
    let code=std::str::from_utf8(bytes).unwrap_or("").trim_end_matches(['\r','\n']);
    if ["WIND_PREVIEW_JSON_INVALID","WIND_PREVIEW_INPUT_INVALID","WIND_PREVIEW_PERIOD_INVALID","WIND_PREVIEW_TIME_AXIS_INVALID",
        "WIND_PREVIEW_LOAD_INVALID","WIND_PREVIEW_RESOURCE_INVALID","WIND_PREVIEW_RESOURCE_LIMIT","WIND_PREVIEW_IO_FAILED",
        "WIND_CURVE_INVALID","WIND_INPUT_INVALID","WIND_TIER_INPUT_INVALID"].contains(&code){return code.into();}
    "WIND_CALCULATION_FAILED".into()
}

fn safe_storage_diagnostic(bytes:&[u8])->String{
    let code=std::str::from_utf8(bytes).unwrap_or("").trim_end_matches(['\r','\n']);
    if ["STORAGE_PREVIEW_JSON_INVALID","STORAGE_PREVIEW_INPUT_INVALID","STORAGE_PREVIEW_RESOURCE_LIMIT","STORAGE_PREVIEW_IO_FAILED",
        "NUMERIC_CONTRACT_INVALID","NUMERIC_INPUT_INVALID","NUMERIC_RANGE_EXCEEDED","CANONICAL_VALUE_INVALID",
        "STORAGE_PRODUCT_INPUT_INVALID","STORAGE_PRODUCT_FACT_MISSING","STORAGE_PRODUCT_ENERGY_INVALID","STORAGE_PHYSICS_INVALID",
        "STORAGE_INTEGER_CONFIGURATION_RESOURCE_LIMIT",
        "CAPACITY_POLICY_INVALID","CAPACITY_POLICY_INVALID_PRECISION","CAPACITY_DOMAIN_RESOURCE_LIMIT","OPPORTUNITY_INPUT_INVALID",
        "GRID_SPREAD_POLICY_MISSING","DAILY_PLAN_INPUT_INVALID","DAILY_RENEWABLE_QUALIFICATION_INCOMPLETE","SOC_BOUNDARY_VIOLATION",
        "NON_MONOTONIC_CAPACITY_CYCLE_RESPONSE","SEED_CANDIDATE_SET_INVALID","SEED_NO_FEASIBLE_CANDIDATE"].contains(&code){return code.to_owned();}
    "STORAGE_CALCULATION_FAILED".into()
}

fn safe_pv_diagnostic(bytes:&[u8])->String{
    let code=std::str::from_utf8(bytes).unwrap_or("").trim_end_matches(['\r','\n']);
    if ["PV_PREVIEW_JSON_INVALID","PV_PREVIEW_INPUT_INVALID","PV_PREVIEW_PERIOD_INVALID",
        "PV_PREVIEW_LOAD_INVALID","PV_PREVIEW_RADIATION_INVALID","PV_PREVIEW_RADIATION_INCOMPLETE",
        "PV_PREVIEW_EQUIPMENT_INVALID","PV_PREVIEW_LIMITS_INVALID","PV_PREVIEW_RESOURCE_LIMIT",
        "PV_PREVIEW_GENERATION_INPUT_INVALID","PV_PREVIEW_IO_FAILED","PV_SOLAR_TIME_AXIS_INVALID",
        "PV_SOLAR_EXPLICIT_INPUT_INVALID","PV_SOLAR_HOURLY_RADIATION_INVALID","PV_SOLAR_RESULT_NONFINITE",
        "PV_EXPLICIT_INPUT_INVALID","PV_EQUIPMENT_REQUIRED","PV_AC_CONFIGURATION_INVALID",
        "PV_DC_BRANCH_INPUT_REQUIRED","PV_DC_BRANCH_DISTRIBUTION_INVALID","PV_HOURLY_INPUT_INVALID",
        "PV_LINE_LOSS_EXCEEDS_INPUT","PV_TIER_INPUT_INVALID","PV_EQUIVALENT_DOMAIN_INVALID",
        "PV_STRING_INPUT_INVALID"].contains(&code){return code.to_owned();}
    "PV_CALCULATION_FAILED".into()
}

fn safe_diagnostic(bytes: &[u8]) -> String {
    let diagnostic = std::str::from_utf8(bytes)
        .unwrap_or("")
        .trim_end_matches(['\r', '\n']);
    if [
        "LOAD_JSON_INVALID",
        "LOAD_IO_FAILED",
        "LOAD_PARAMETERS_INVALID",
        "LOAD_CALCULATION_FAILED",
        "LOAD_SAVED_STATE_REQUIRED",
        "LOAD_SAVED_REVISION_INVALID",
        "LOAD_SAVED_IDENTITIES_REQUIRED",
        "LOAD_SAVED_PARAMETERS_REQUIRED",
        "LOAD_EFFECTIVE_RATIOS_REQUIRED",
        "SAVED_SCHEDULE_REQUIRED",
        "LOAD_SAVED_SHIFTS_REQUIRED",
        "LOAD_TOU_PERIODS_ADAPTER_REQUIRED",
        "MONTHLY_RATIOS_REQUIRED",
        "LOAD_MONTHLY_PROFILE_INVALID",
        "ENERGY_INPUT_MODE_UNSUPPORTED",
        "LOAD_WINDOW_INVALID",
        "YEAR_REQUIRED",
        "CALENDAR_REQUIRED",
        "CALENDAR_DAY_CONFLICT",
        "CALENDAR_DATE_OUTSIDE_WINDOW",
        "ENERGY_TARGET_BELOW_ENTERED",
    ]
    .contains(&diagnostic)
    {
        return diagnostic.to_owned();
    }
    for field in [
        "nonProductionLoadRatio",
        "normalDailyVariation",
        "normalHourlyVariation",
        "holidayDailyVariation",
        "holidayHourlyVariation",
    ] {
        let code = format!("LOAD_SAVED_PARAMETER_REQUIRED:{field}");
        if diagnostic == code {
            return code;
        }
    }
    // Never surface arbitrary interpreter stderr (tracebacks, paths, input).
    "LOAD_CALCULATION_FAILED".into()
}

fn validate_response(response: Value, saved: &MeterLoadState) -> Result<Value, String> {
    if response["projectId"].as_str() != Some(&saved.project_id)
        || response["meterId"].as_str() != Some(&saved.meter_id)
        || response["sourceRevision"].as_i64() != Some(saved.revision)
        || response["algorithmVersion"] != ALGORITHM_VERSION
        || response["result"]["algorithmVersion"] != ALGORITHM_VERSION
    {
        return Err("LOAD_RESPONSE_IDENTITY_INVALID".into());
    }
    if response.as_object().map(|r| r.len()) != Some(5)
        || response["result"]["hours"].as_array().map(|r| r.len()) != Some(8760)
        || response["result"]["monthlyTargets"]
            .as_array()
            .map(|r| r.len())
            != Some(12)
    {
        return Err("LOAD_RESPONSE_INVALID".into());
    }
    if !result_fields_valid(&response["result"]) {return Err("LOAD_RESPONSE_INVALID".into());}
    Ok(response)
}
fn result_fields_valid(result:&Value)->bool{
    let valid_hours = result["hours"].as_array().is_some_and(|rows| {
        rows.iter().all(|row| {
            row.as_array().is_some_and(|fields| {
                fields.len() == 6
                    && fields[..5].iter().all(Value::is_string)
                    && fields[5]
                        .as_object()
                        .is_some_and(|bands| bands.values().all(Value::is_string))
            })
        })
    });
    let valid_targets = result["monthlyTargets"]
        .as_array()
        .is_some_and(|rows| {
            rows.iter().all(|row| {
                row.as_object().is_some_and(|target| {
                    target.get("period").is_some_and(Value::is_string)
                        && target.get("energyKwh").is_some_and(Value::is_string)
                })
            })
        });
    valid_hours && valid_targets
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn rolling_action_boundary_rejects_wrong_period_axis_and_nonfinite_quantities(){
        let state=saved();let reference=shape_reference();
        let request:GenerationRequest=serde_json::from_value(serde_json::json!({"action":"RESIMULATE","historyWindowEndExclusive":"2027-01-01","windows":[{"historyWindowStart":"2026-01-01","historyWindowEndExclusive":"2027-01-01","calendar":{},"tou":{}}]})).unwrap();
        assert!(validate_action_response(&reference,&state,&request,None).is_ok());
        for (field,value) in [("period",serde_json::json!("2025-01")),("energyKwh",serde_json::json!("NaN"))]{let mut bad=reference.clone();bad["result"]["monthlyTargets"][0][field]=value;assert!(validate_action_response(&bad,&state,&request,None).is_err());}
        for value in [serde_json::json!("NaN"),serde_json::json!("Infinity"),serde_json::json!("-1")]{let mut bad=reference.clone();bad["result"]["hours"][0][1]=value;assert!(validate_action_response(&bad,&state,&request,None).is_err());}
        let mut bad=reference.clone();bad["result"]["hours"][0][0]=serde_json::json!("2025-01-01T00:00:00");assert!(validate_action_response(&bad,&state,&request,None).is_err());
    }
    use crate::load_project::MeterLoadState;
    use serde_json::{Value, json};
    use std::{
        fs,
        path::PathBuf,
        time::{Duration, Instant},
    };
    #[test] fn preview_response_rejects_missing_or_malformed_fields(){
        let mut raw=serde_json::json!({"operation":"CONFIGURATION_PREVIEW","result":{"algorithmVersion":"5.0.0","hours":vec![serde_json::json!(["2026-01-01T00:00:00","1","UNPRICED","1","1",{"UNPRICED":"1"}]);8760],"monthlyTargets":vec![serde_json::json!({"period":"2026-01","energyKwh":"1"});12]}});
        assert!(validate_preview_response(raw.clone()).is_ok());
        raw["result"]["hours"][8759]=Value::Null;assert!(validate_preview_response(raw).is_err());
    }

    #[test]
    fn monthly_offsets_response_retains_each_captured_decimal() {
        let base = vec!["90".to_owned(); 12];
        let offsets = ["5", "-2", "0", "1", "2", "3", "4", "-5", "-6", "7", "8", "-9"]
            .map(str::to_owned).to_vec();
        let request = json!({"operation":"COMPOSE_MONTHLY_OFFSETS", "baseRatiosPercent":base,
            "fixedOffsetsPercent":offsets});
        let expected = ["95", "88", "90", "91", "92", "93", "94", "85", "84", "97", "98", "81"]
            .map(str::to_owned).to_vec();
        let mut response = request.clone();
        response["effectiveRatiosPercent"] = json!(expected);
        assert_eq!(validate_monthly_offsets_response(response.clone(), &request).unwrap(), expected);
        assert_eq!(validate_monthly_offsets_response(response.clone(), &request).unwrap(), expected);
        for key in ["operation", "baseRatiosPercent", "fixedOffsetsPercent"] {
            let mut bad = response.clone();
            bad[key] = Value::Null;
            assert_eq!(validate_monthly_offsets_response(bad, &request).unwrap_err(), "LOAD_RESPONSE_INVALID");
        }
    }

    #[test]
    fn monthly_offsets_response_rejects_legacy_or_malformed_values() {
        let request = json!({"operation":"COMPOSE_MONTHLY_OFFSETS", "baseRatiosPercent":vec!["90";12],
            "fixedOffsetsPercent":vec!["5";12]});
        let mut response = request.clone();
        response["effectiveRatiosPercent"] = json!(vec!["95";12]);
        for invalid in [Value::Null, json!(vec!["95";11]), json!(vec![95;12]), json!(vec!["0";12]),
            json!(vec!["-1";12]), json!(vec!["NaN";12])] {
            let mut bad = response.clone();
            bad["effectiveRatiosPercent"] = invalid;
            assert_eq!(validate_monthly_offsets_response(bad, &request).unwrap_err(), "LOAD_RESPONSE_INVALID");
        }
        response["fixedMultipliers"] = json!(vec!["1.05";12]);
        assert_eq!(validate_monthly_offsets_response(response, &request).unwrap_err(), "LOAD_RESPONSE_INVALID");
    }

    #[test]
    fn monthly_offsets_real_bundled_plugin_roundtrips_fixed_values() {
        let resource_dir = PathBuf::from(std::env::var("YHC_LOAD_MONTHLY_RESOURCE_DIR")
            .expect("explicit locally built resource directory required"));
        let base = vec!["90".to_owned();12];
        let offsets = ["5", "-2", "0", "1", "2", "3", "4", "-5", "-6", "7", "8", "-9"]
            .map(str::to_owned).to_vec();
        let before = (base.clone(), offsets.clone());
        let expected = ["95", "88", "90", "91", "92", "93", "94", "85", "84", "97", "98", "81"]
            .map(str::to_owned).to_vec();
        for _ in 0..2 {
            let actual = tauri::async_runtime::block_on(compose_monthly_offsets(
                resource_dir.clone(), base.clone(), offsets.clone())).unwrap();
            assert_eq!(actual, expected);
        }
        assert_eq!((base, offsets), before);
        assert_eq!(tauri::async_runtime::block_on(compose_monthly_offsets(
            resource_dir, vec!["90".to_owned();12], vec!["-90".to_owned();12])).unwrap_err(),
            "LOAD_PARAMETERS_INVALID");
    }

    fn evidence() -> PathBuf {
        PathBuf::from(
            std::env::var("YHC_LOAD_RUNTIME_EVIDENCE").expect("explicit Stage4B evidence required"),
        )
    }
    fn saved() -> MeterLoadState {
        serde_json::from_slice(&fs::read(evidence().join("saved-state.json")).unwrap()).unwrap()
    }
    fn installed() -> PathBuf {
        evidence().join("install")
    }

    fn shape_reference() -> Value {
        serde_json::from_slice(&fs::read(evidence().join("expected-result.json")).unwrap()).unwrap()
    }

    #[test]
    fn response_shape_rejects_three_review_counterexamples() {
        let reference = shape_reference();
        let state = saved();
        let mut accepted = Vec::new();
        for name in [
            "null hours",
            "one-field hours",
            "null monthly targets",
            "last hour null",
            "last band value not text",
            "last monthly target null",
        ] {
            let mut bad = reference.clone();
            match name {
                "null hours" => bad["result"]["hours"] = json!(vec![Value::Null; 8760]),
                "one-field hours" => {
                    bad["result"]["hours"] = json!(vec![json!(["2026-01-01T00:00:00"]); 8760])
                }
                "null monthly targets" => {
                    bad["result"]["monthlyTargets"] = json!(vec![Value::Null; 12])
                }
                "last hour null" => bad["result"]["hours"][8759] = Value::Null,
                "last band value not text" => {
                    bad["result"]["hours"][8759][5] = json!({"peak":false})
                }
                _ => bad["result"]["monthlyTargets"][11] = Value::Null,
            }
            if validate_response(bad, &state) != Err("LOAD_RESPONSE_INVALID".into()) {
                accepted.push(name);
            }
        }
        assert!(
            accepted.is_empty(),
            "Malformed results not rejected: {accepted:?}"
        );
    }

    #[test]
    fn response_shape_rejects_wrong_required_types_and_missing_month_fields() {
        let reference = shape_reference();
        let state = saved();
        let mut accepted = Vec::new();
        for index in 0..5 {
            for value in [Value::Null, json!(0), json!(false)] {
                let mut bad = reference.clone();
                bad["result"]["hours"][0][index] = value;
                if validate_response(bad, &state) != Err("LOAD_RESPONSE_INVALID".into()) {
                    accepted.push(format!("hour field {index} not text"));
                }
            }
        }
        for value in [
            Value::Null,
            json!([]),
            json!({"peak":0}),
            json!({"peak":null}),
        ] {
            let mut bad = reference.clone();
            bad["result"]["hours"][0][5] = value;
            if validate_response(bad, &state) != Err("LOAD_RESPONSE_INVALID".into()) {
                accepted.push("band contributions not object of text".into());
            }
        }
        let mut bad = reference.clone();
        bad["result"]["hours"][0]
            .as_array_mut()
            .unwrap()
            .push(json!("extra"));
        if validate_response(bad, &state) != Err("LOAD_RESPONSE_INVALID".into()) {
            accepted.push("hour tuple not exactly six fields".into());
        }
        for field in ["period", "energyKwh"] {
            for value in [None, Some(Value::Null), Some(json!(0)), Some(json!(false))] {
                let mut bad = reference.clone();
                let target = bad["result"]["monthlyTargets"][0].as_object_mut().unwrap();
                if let Some(value) = value {
                    target.insert(field.into(), value);
                } else {
                    target.remove(field);
                }
                if validate_response(bad, &state) != Err("LOAD_RESPONSE_INVALID".into()) {
                    accepted.push(format!("monthly {field} missing or not text"));
                }
            }
        }
        assert!(
            accepted.is_empty(),
            "Malformed fields not rejected: {accepted:?}"
        );
    }

    #[test]
    fn response_shape_accepts_real_reference_without_rewriting_values() {
        let reference = shape_reference();
        let before = serde_json::to_vec(&reference).unwrap();
        let returned = validate_response(reference.clone(), &saved()).unwrap();
        assert_eq!(returned, reference);
        assert_eq!(serde_json::to_vec(&returned).unwrap(), before);
    }

    #[test]
    fn real_bundled_runtime_matches_saved_result_and_preserves_input() {
        let state = saved();
        let before = serde_json::to_value(&state).unwrap();
        let actual =
            tauri::async_runtime::block_on(compute_saved(installed(), state.clone())).unwrap();
        let expected: Value =
            serde_json::from_slice(&fs::read(evidence().join("expected-result.json")).unwrap())
                .unwrap();
        assert_eq!(actual, expected);
        assert_eq!(actual["result"]["hours"].as_array().unwrap().len(), 8760);
        assert_eq!(serde_json::to_value(state).unwrap(), before);
    }
    #[test]
    fn missing_runtime_and_invalid_manifest_do_not_fallback() {
        assert_eq!(
            simulate_saved(&evidence().join("absent"), &saved()).unwrap_err(),
            "LOAD_RUNTIME_MISSING"
        );
        assert_eq!(
            simulate_saved(&evidence().join("wrong-version"), &saved()).unwrap_err(),
            "LOAD_RUNTIME_IDENTITY_INVALID"
        );
    }
    #[test]
    fn real_invalid_saved_parameters_return_only_safe_error() {
        let mut state = saved();
        state.content.parameters["productionSchedule"]
            .as_object_mut()
            .unwrap()
            .remove("normalDailyVariation");
        assert_eq!(
            simulate_saved(&installed(), &state).unwrap_err(),
            "LOAD_SAVED_PARAMETER_REQUIRED:normalDailyVariation"
        );
    }
    #[test]
    fn response_requires_same_saved_identity_revision_and_algorithm() {
        let state = saved();
        let good: Value =
            serde_json::from_slice(&fs::read(evidence().join("expected-result.json")).unwrap())
                .unwrap();
        assert!(validate_response(good.clone(), &state).is_ok());
        for (field, value) in [
            ("projectId", json!("other")),
            ("meterId", json!("other")),
            ("sourceRevision", json!(8)),
            ("algorithmVersion", json!("old")),
        ] {
            let mut bad = good.clone();
            bad[field] = value;
            assert_eq!(
                validate_response(bad, &state).unwrap_err(),
                "LOAD_RESPONSE_IDENTITY_INVALID"
            );
        }
        let mut bad = good;
        bad["result"]["algorithmVersion"] = json!("old");
        assert_eq!(
            validate_response(bad, &state).unwrap_err(),
            "LOAD_RESPONSE_IDENTITY_INVALID"
        );
    }
    #[test]
    fn actual_fault_process_rejects_bad_json_and_mismatched_identity() {
        let state = saved();
        for (name, error) in [
            ("bad-json", "LOAD_RESPONSE_INVALID"),
            ("wrong-identity", "LOAD_RESPONSE_IDENTITY_INVALID"),
            ("bad-stderr", "LOAD_CALCULATION_FAILED"),
        ] {
            assert_eq!(
                simulate_saved(&evidence().join(name), &state).unwrap_err(),
                error
            );
        }
    }
    #[test]
    fn timeout_kills_and_reaps_only_own_process() {
        let start = Instant::now();
        let (exe, dir) = locate_runtime(&evidence().join("timeout")).unwrap();
        let mut state = saved();
        state.content.parameters["testOnlyPadding"] = json!("x".repeat(2 * 1024 * 1024));
        // Child never reads stdin: writer must unblock when our timeout kills it.
        let err =
            run_saved(&exe, &dir, &state, Duration::from_secs(2), 16 * 1024 * 1024).unwrap_err();
        assert_eq!(err, "LOAD_RUNTIME_TIMEOUT");
        assert!(start.elapsed() < Duration::from_secs(5));
        let pid: u32 = fs::read_to_string(evidence().join("timeout/pid.txt"))
            .unwrap()
            .parse()
            .unwrap();
        // Windows OpenProcess succeeds only while this exact PID is still live.
        #[cfg(windows)]
        unsafe {
            unsafe extern "system" {
                fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
                fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
            }
            let handle = OpenProcess(0x1000, 0, pid);
            if !handle.is_null() {
                CloseHandle(handle);
                panic!("own timed-out child remains live");
            }
        }
    }
    #[test]
    fn large_output_is_drained_concurrently_but_bounded() {
        let (exe, dir) = locate_runtime(&evidence().join("output-limit")).unwrap();
        assert_eq!(
            run_saved(&exe, &dir, &saved(), Duration::from_secs(5), 1024).unwrap_err(),
            "LOAD_RUNTIME_OUTPUT_LIMIT"
        );
    }
}
