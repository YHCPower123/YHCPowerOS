use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use std::{fs,io::{Read,Write},path::{Path,PathBuf}};
pub const FIELDS:[&str;7]=["ghi_w_m2","dhi_w_m2","dni_w_m2","temp_c","wind_10m_m_s","rh_pct","pressure_kpa"];
pub const UNITS:[&str;7]=["W/m2","W/m2","W/m2","degC","m/s","%","kPa"];
/// Technical download coalescing only. The key includes the caller's exact
/// resource and authorization generation; no project or calculation state.
#[derive(Default)]pub struct AnnualDownloads{pending:std::sync::Mutex<std::collections::BTreeMap<String,std::sync::Arc<AnnualPending>>>,#[cfg(test)]waiting:std::sync::atomic::AtomicUsize}
#[cfg(test)]struct AnnualWaiter<'a>(&'a std::sync::atomic::AtomicUsize);
#[cfg(test)]impl Drop for AnnualWaiter<'_>{fn drop(&mut self){self.0.fetch_sub(1,std::sync::atomic::Ordering::SeqCst);}}
#[derive(Default)]struct AnnualPending{reply:std::sync::Mutex<Option<Result<(),String>>>,ready:std::sync::Condvar}
struct AnnualLeader<'a>{owner:&'a AnnualDownloads,key:String,pending:std::sync::Arc<AnnualPending>,done:bool}
impl AnnualLeader<'_>{fn finish(&mut self,result:Result<(),String>){
 if let Ok(mut reply)=self.pending.reply.lock(){*reply=Some(result);}
 if let Ok(mut entries)=self.owner.pending.lock(){if entries.get(&self.key).is_some_and(|value|std::sync::Arc::ptr_eq(value,&self.pending)){entries.remove(&self.key);}}
 self.done=true;self.pending.ready.notify_all();
}}
impl Drop for AnnualLeader<'_>{fn drop(&mut self){if !self.done{self.finish(Err("WEATHER_DOWNLOAD_INTERRUPTED".into()));}}}
impl AnnualDownloads{
 #[cfg(test)]pub fn waiting(&self)->usize{self.waiting.load(std::sync::atomic::Ordering::SeqCst)}
 pub fn run(&self,key:String,work:impl FnOnce()->Result<(),String>)->Result<(),String>{
 let(pending,leader)={let mut entries=self.pending.lock().map_err(|_|"WEATHER_DOWNLOAD_UNAVAILABLE")?;
  if let Some(value)=entries.get(&key){(value.clone(),false)}else{
   if entries.len()>=32{return Err("WEATHER_DOWNLOAD_BUSY".into());}let value=std::sync::Arc::new(AnnualPending::default());entries.insert(key.clone(),value.clone());(value,true)
  }};
 if leader{let mut owner=AnnualLeader{owner:self,key,pending,done:false};let result=work();owner.finish(result.clone());return result;}
 #[cfg(test)]let _waiting={self.waiting.fetch_add(1,std::sync::atomic::Ordering::SeqCst);AnnualWaiter(&self.waiting)};
 let deadline=std::time::Instant::now()+std::time::Duration::from_secs(60);let mut reply=pending.reply.lock().map_err(|_|"WEATHER_DOWNLOAD_UNAVAILABLE")?;
 loop{if let Some(value)=reply.as_ref(){return value.clone();}let remaining=deadline.saturating_duration_since(std::time::Instant::now());if remaining.is_zero(){return Err("WEATHER_DOWNLOAD_TIMEOUT".into());}
  reply=pending.ready.wait_timeout(reply,remaining).map_err(|_|"WEATHER_DOWNLOAD_UNAVAILABLE")?.0;
 }
}}
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ResourceReference {pub country_code:String,pub region_object_id:String,pub source_year:i32,pub resource_version:String,pub artifact_sha256:String}
pub fn sha(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn digest(value:&Value)->Result<String,String>{let v=value.as_str().ok_or("WEATHER_HASH_INVALID")?;if v.len()!=64||!v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return Err("WEATHER_HASH_INVALID".into());}Ok(v.into())}
pub fn network_failure(code:&str)->bool{code=="WEATHER_NETWORK_UNAVAILABLE"}
pub fn month_range(year:i32,month:u32)->Result<(usize,usize),String>{
 if !(1900..=2200).contains(&year)||!(1..=12).contains(&month){return Err("WEATHER_MONTH_INVALID".into());}
 let leap=year%4==0&&(year%100!=0||year%400==0);let days=[31,if leap{29}else{28},31,30,31,30,31,31,30,31,30,31];
 let begin=days[..(month-1)as usize].iter().sum::<usize>()*24;Ok((begin,begin+days[(month-1)as usize]*24))
}
pub fn validate_metadata(envelope:&Value)->Result<ResourceReference,String>{
 let row=&envelope["metadata"];let canonical=envelope["canonicalMetadataJson"].as_str().ok_or("WEATHER_METADATA_INVALID")?;
 let version=digest(&row["resourceVersion"])?;if sha(canonical.as_bytes())!=version{return Err("WEATHER_METADATA_HASH_MISMATCH".into());}
 let parsed:Value=serde_json::from_str(canonical).map_err(|_|"WEATHER_METADATA_INVALID")?;
 let mut body=row.clone();body.as_object_mut().ok_or("WEATHER_METADATA_INVALID")?.remove("resourceVersion");if parsed!=body{return Err("WEATHER_METADATA_IDENTITY_MISMATCH".into());}
 let country=row["countryCode"].as_str().ok_or("WEATHER_COUNTRY_INVALID")?;
 if country.len()!=2||!country.bytes().all(|b|b.is_ascii_uppercase()){return Err("WEATHER_COUNTRY_INVALID".into());}
 let region=row["regionObjectId"].as_str().ok_or("WEATHER_REGION_INVALID")?;uuid::Uuid::parse_str(region).map_err(|_|"WEATHER_REGION_INVALID")?;
 let year=row["year"].as_i64().ok_or("WEATHER_YEAR_INVALID")?;if !(1900..=2200).contains(&year)||!matches!(row["level"].as_str(),Some("PROVINCE"|"CITY"|"COUNTY")){return Err("WEATHER_METADATA_INVALID".into());}
 let size=envelope["artifactByteLength"].as_u64().ok_or("WEATHER_SIZE_INVALID")?;if size==0||size>2_000_000{return Err("WEATHER_SIZE_INVALID".into());}
 Ok(ResourceReference{country_code:country.into(),region_object_id:region.into(),source_year:year as i32,resource_version:version,artifact_sha256:digest(&row["artifactSha256"])?})
}
pub fn validate_annual(bytes:&[u8],envelope:&Value)->Result<Value,String>{
 let reference=validate_metadata(envelope)?;
 if bytes.len() as u64!=envelope["artifactByteLength"].as_u64().unwrap()||sha(bytes)!=reference.artifact_sha256{return Err("WEATHER_HASH_MISMATCH".into());}
 let mut decoded=Vec::new();flate2::read::GzDecoder::new(bytes).take(2_000_001).read_to_end(&mut decoded).map_err(|_|"WEATHER_GZIP_INVALID")?;
 if decoded.len()>2_000_000{return Err("WEATHER_SIZE_INVALID".into());}
 let annual:Value=serde_json::from_slice(&decoded).map_err(|_|"WEATHER_ANNUAL_INVALID")?;
 if annual["schemaVersion"]!=1||annual["locationKey"]!=reference.region_object_id||annual["year"]!=reference.source_year||annual["level"]!=envelope["metadata"]["level"]||annual["timeStandard"]!="BJT"||annual["hourLabelConvention"]!="START_0_23"{return Err("WEATHER_ANNUAL_IDENTITY_MISMATCH".into());}
 let hours=month_range(reference.source_year,12)?.1;
 if annual["values"].as_object().map(|o|o.len())!=Some(7)||annual["coverage"].as_object().map(|o|o.len())!=Some(7)||annual["units"].as_object().map(|o|o.len())!=Some(7){return Err("WEATHER_FIELDS_INVALID".into());}
 for (field,unit) in FIELDS.iter().zip(UNITS){
  let values=annual["values"][field].as_array().ok_or("WEATHER_VALUES_INVALID")?;
  if values.len()!=hours||values.iter().any(|v|!v.is_null()&&v.as_f64().is_none_or(|n|!n.is_finite()))||annual["units"][field]!=unit{return Err("WEATHER_VALUES_INVALID".into());}
  let runs=annual["coverage"][field].as_array().ok_or("WEATHER_COVERAGE_INVALID")?;let mut offset:usize=0;
  for run in runs{
   let r=run.as_array().ok_or("WEATHER_COVERAGE_INVALID")?;
   if r.len()!=5||r.iter().any(|v|v.as_u64().is_none())||r[0].as_u64()==Some(0){return Err("WEATHER_COVERAGE_INVALID".into());}
   let count=r[0].as_u64().unwrap() as usize;let end=offset.checked_add(count).ok_or("WEATHER_COVERAGE_INVALID")?;
   if end>hours||r[1].as_u64()>r[2].as_u64()||r[3].as_u64()>r[4].as_u64(){return Err("WEATHER_COVERAGE_INVALID".into());}
   offset=end;
  }
  if offset!=hours{return Err("WEATHER_COVERAGE_INVALID".into());}
 }
 if annual["proofHashes"]!=envelope["metadata"]["proofHashes"]{return Err("WEATHER_PROOF_IDENTITY_MISMATCH".into());}
 Ok(annual)
}
pub fn cache_root(database:&Path)->Result<PathBuf,String>{Ok(database.parent().ok_or("WEATHER_PATH_INVALID")?.join("weather-resource"))}
// Retain each ordinary directory identity until publication/cleanup completes.
// In particular, canonicalization alone cannot protect a Windows junction swap.
struct CacheDirectories { _handles: Vec<fs::File> }
fn pin_cache_directories(path:&Path)->Result<CacheDirectories,String>{
 use std::path::Component;
 if !path.is_absolute()||path.components().any(|part|matches!(part,Component::ParentDir|Component::CurDir)){return Err("WEATHER_PATH_INVALID".into());}
 #[cfg(windows)]if !matches!(path.components().next(),Some(Component::Prefix(prefix))if matches!(prefix.kind(),std::path::Prefix::Disk(_)|std::path::Prefix::VerbatimDisk(_))){return Err("WEATHER_PATH_INVALID".into());}
 let mut handles=Vec::new();let mut current=PathBuf::new();
 for part in path.components(){
  current.push(part.as_os_str());if !matches!(part,Component::RootDir|Component::Normal(_)){continue;}
  if let Err(error)=fs::symlink_metadata(&current){
   if error.kind()!=std::io::ErrorKind::NotFound{return Err("WEATHER_CACHE_READ_FAILED".into());}
   match fs::create_dir(&current){Ok(())=>{},Err(error)if error.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err("WEATHER_CACHE_WRITE_FAILED".into())}
  }
  let mut options=fs::OpenOptions::new();options.read(true);
  #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.share_mode(3).custom_flags(0x0020_0000|0x0200_0000);}
  let handle=options.open(&current).map_err(|_|"WEATHER_CACHE_TARGET_CHANGED")?;
  let metadata=handle.metadata().map_err(|_|"WEATHER_CACHE_READ_FAILED")?;
  if !metadata.is_dir()||metadata.file_type().is_symlink(){return Err("WEATHER_CACHE_TARGET_CHANGED".into());}
  #[cfg(windows)]{use std::os::windows::fs::MetadataExt;if metadata.file_attributes()&0x400!=0{return Err("WEATHER_CACHE_TARGET_CHANGED".into());}}
  handles.push(handle);
 }
 Ok(CacheDirectories{_handles:handles})
}
fn ordinary_file(file:&fs::File)->Result<(),String>{
 let metadata=file.metadata().map_err(|_|"WEATHER_CACHE_READ_FAILED")?;
 if !metadata.is_file(){return Err("WEATHER_CACHE_TARGET_CHANGED".into());}
 #[cfg(windows)]{
  use std::os::windows::{fs::MetadataExt,io::AsRawHandle};use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION,GetFileInformationByHandle};
  let mut identity=BY_HANDLE_FILE_INFORMATION::default();
  if metadata.file_attributes()&0x400!=0||unsafe{GetFileInformationByHandle(file.as_raw_handle(),&mut identity)}==0||identity.nNumberOfLinks!=1{return Err("WEATHER_CACHE_TARGET_CHANGED".into());}
 }
 Ok(())
}
fn open_annual(path:&Path,rename:bool)->Result<Option<fs::File>,String>{
 let mut options=fs::OpenOptions::new();options.read(true);
 #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.access_mode(0x8000_0000|if rename{0x0001_0000}else{0}).share_mode(1).custom_flags(0x0020_0000);}
 #[cfg(not(windows))]let _=rename;
 match options.open(path){
  Ok(file)=>{ordinary_file(&file)?;Ok(Some(file))},
  Err(error)if error.kind()==std::io::ErrorKind::NotFound=>Ok(None),Err(_)=>Err("WEATHER_CACHE_TARGET_CHANGED".into())
 }
}
fn annual_file_state(file:&fs::File,hash:&str)->Result<AnnualState,String>{
 if file.metadata().map_err(|_|"WEATHER_CACHE_READ_FAILED")?.len()>2_000_000{return Ok(AnnualState::Corrupt);}
 let mut bytes=Vec::new();file.take(2_000_001).read_to_end(&mut bytes).map_err(|_|"WEATHER_CACHE_READ_FAILED")?;
 Ok(if bytes.len()<=2_000_000&&sha(&bytes)==hash{AnnualState::Correct}else{AnnualState::Corrupt})
}
// Rename the pinned object itself, with no replacement. No path re-open race.
fn rename_pinned(file:&fs::File,from:&Path,to:&Path)->Result<(),String>{
 #[cfg(windows)]{
  use std::os::windows::{ffi::OsStrExt,io::AsRawHandle};use windows_sys::Win32::Storage::FileSystem::{FILE_RENAME_INFO,FileRenameInfo,SetFileInformationByHandle};
  let _=from;let name:Vec<u16>=to.as_os_str().encode_wide().chain(Some(0)).collect();
  let offset=std::mem::offset_of!(FILE_RENAME_INFO,FileName);let size=offset+name.len()*2;
  let mut buffer=vec![0u64;(size+7)/8];let info=buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();
  unsafe{(*info).FileNameLength=((name.len()-1)*2) as u32;std::ptr::copy_nonoverlapping(name.as_ptr(),buffer.as_mut_ptr().cast::<u8>().add(offset).cast::<u16>(),name.len());
   if SetFileInformationByHandle(file.as_raw_handle(),FileRenameInfo,info.cast(),size as u32)==0{return Err("WEATHER_CACHE_TARGET_CHANGED".into());}}
  Ok(())
 }
 #[cfg(not(windows))]{let _=file;fs::hard_link(from,to).map_err(|_|"WEATHER_CACHE_TARGET_CHANGED")?;fs::remove_file(from).map_err(|_|"WEATHER_CACHE_WRITE_FAILED".into())}
}
struct StagedAnnual { file:fs::File,path:PathBuf,published:bool }
impl StagedAnnual{
 fn new(annual:&Path,bytes:&[u8])->Result<Self,String>{
  let path=annual.join(format!("{}.part",uuid::Uuid::new_v4()));let mut options=fs::OpenOptions::new();options.create_new(true).write(true).read(true);
  #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.access_mode(0xc001_0000).share_mode(1).custom_flags(0x0020_0000);}
  let file=options.open(&path).map_err(|_|"WEATHER_CACHE_WRITE_FAILED")?;let mut stage=Self{file,path,published:false};
  stage.file.write_all(bytes).and_then(|_|stage.file.sync_all()).map_err(|_|"WEATHER_CACHE_WRITE_FAILED")?;Ok(stage)
 }
 fn publish(&mut self,destination:&Path)->Result<(),String>{rename_pinned(&self.file,&self.path,destination)?;self.published=true;Ok(())}
}
impl Drop for StagedAnnual{
 fn drop(&mut self){if self.published{return;}
  // Only the still-open create_new object is removed. Never remove a hash path.
  #[cfg(windows)]{use std::os::windows::io::AsRawHandle;use windows_sys::Win32::Storage::FileSystem::{FILE_DISPOSITION_INFO,FileDispositionInfo,SetFileInformationByHandle};let info=FILE_DISPOSITION_INFO{DeleteFile:true};unsafe{SetFileInformationByHandle(self.file.as_raw_handle(),FileDispositionInfo,(&info as *const FILE_DISPOSITION_INFO).cast(),std::mem::size_of_val(&info) as u32);}}
  #[cfg(not(windows))]{let _=fs::remove_file(&self.path);}
 }
}
fn materialize(root:&Path,hash:&str,bytes:&[u8])->Result<(),String>{
 if sha(bytes)!=hash{return Err("WEATHER_HASH_MISMATCH".into());}
 let annual=root.join("annual");let _directories=pin_cache_directories(&annual)?;let destination=annual.join(format!("{hash}.json.gz"));
 if let Some(file)=open_annual(&destination,false)?{return if annual_file_state(&file,hash)?==AnnualState::Correct{Ok(())}else{Err("WEATHER_HASH_MISMATCH".into())};}
 let mut stage=StagedAnnual::new(&annual,bytes)?;
 if stage.publish(&destination).is_ok(){return Ok(());}
 if let Some(file)=open_annual(&destination,false)?{if annual_file_state(&file,hash)?==AnnualState::Correct{return Ok(());}}
 Err("WEATHER_CACHE_WRITE_FAILED".into())
}
pub fn install(db:&mut Connection,root:&Path,envelope:&Value,bytes:&[u8])->Result<ResourceReference,String>{
 validate_annual(bytes,envelope)?;let reference=validate_metadata(envelope)?;materialize(root,&reference.artifact_sha256,bytes)?;
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 tx.execute("INSERT OR IGNORE INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![reference.country_code,reference.region_object_id,reference.source_year,reference.resource_version,reference.artifact_sha256,envelope.to_string(),envelope["canonicalMetadataJson"].as_str()]).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 tx.commit().map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;Ok(reference)
}
pub fn cached_metadata(db:&Connection,country:&str,region:&str,year:i32,version:&str)->Result<Option<Value>,String>{
 let raw:Option<String>=db.query_row("SELECT metadata_json FROM weather_resource_cache WHERE country_code=?1 AND region_object_id=?2 AND source_year=?3 AND resource_version=?4",params![country,region,year,version],|row|row.get(0)).optional().map_err(|_|"WEATHER_CACHE_READ_FAILED")?;
 raw.map(|raw|serde_json::from_str(&raw).map_err(|_|"WEATHER_METADATA_INVALID".into())).transpose()
}
pub fn validate_requested_metadata(envelope:&Value,country:&str,region:&str,year:i32,version:&str)->Result<ResourceReference,String>{
 let reference=validate_metadata(envelope)?;
 if reference.country_code!=country||reference.region_object_id!=region||reference.source_year!=year||reference.resource_version!=version{return Err("WEATHER_METADATA_SCOPE_INVALID".into());}
 Ok(reference)
}

// The manifest and annual bytes come from the signed program, never the rejected cache.
fn source_from_bundle<'a>(manifest_bytes:&[u8],assets:&[(&str,&'a [u8])],country:&str,region:&str,year:i32,version:&str)->Result<Option<(Value,&'a [u8])>,String>{
 if manifest_bytes.is_empty(){return Ok(None);}
 let manifest:Value=serde_json::from_slice(manifest_bytes).map_err(|_|"WEATHER_MANIFEST_INVALID")?;
 if manifest["countryCode"]!=country{return Ok(None);}
 let rows=manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?;
 let matches=rows.iter().filter(|r|r["countryCode"]==country&&r["regionObjectId"]==region&&r["year"]==year&&r["resourceVersion"]==version).collect::<Vec<_>>();
 if matches.is_empty(){return Ok(None);}if matches.len()!=1{return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());}
 let row=matches[0];let hash=digest(&row["artifactSha256"])?;
 let envelope=json!({"metadata":row,"canonicalMetadataJson":manifest["baseMetadataCanonicalJson"][region],"artifactByteLength":manifest["artifactByteLengths"][&hash]});
 validate_requested_metadata(&envelope,country,region,year,version)?;
 let matches=assets.iter().filter(|(h,_)|*h==hash).collect::<Vec<_>>();
 if matches.len()!=1{return Err("WEATHER_BUNDLE_UNAVAILABLE".into());}
 let bytes=matches[0].1;validate_annual(bytes,&envelope)?;Ok(Some((envelope,bytes)))
}
pub fn embedded_source(country:&str,region:&str,year:i32,version:&str)->Result<Option<(Value,&'static [u8])>,String>{
 source_from_bundle(bundled::WEATHER_CN_MANIFEST,bundled::WEATHER_CN_ASSETS,country,region,year,version)
}
pub(crate) fn trusted_annual_source(prior:&Value,candidates:impl IntoIterator<Item=Result<Option<(Value,Vec<u8>)>,String>>)->Option<(Value,Vec<u8>)>{
 candidates.into_iter().filter_map(Result::ok).flatten().find(|(metadata,bytes)|metadata==prior&&validate_annual(bytes,metadata).is_ok())
}

const CN_2024_R23_FULL: &str = "677aa8268564002fa3751fa532d3c8c8605067c431425b64343470246ff60a07";
const CN_2024_R23_ON_DEMAND: &str = "ff0201e5c7a8332da0abca999f76d6e2277b6fa438fee58223f574857916484e";
// The 0.1.85 updater replaces the executable only. Its full and on-demand
// distributions share the same catalogue and all 3,635 regional descriptors.
// Pin the exact legacy file only for the matching on-demand release. Persist
// the digest of the file actually read, never a substituted manifest identity.
fn match_portable_weather_pin(expected: &'static str, actual: &str) -> Result<&'static str, String> {
    if actual == expected { return Ok(expected); }
    if expected == CN_2024_R23_ON_DEMAND && actual == CN_2024_R23_FULL {
        return Ok(CN_2024_R23_FULL);
    }
    Err("WEATHER_MANIFEST_HASH_MISMATCH".into())
}

#[cfg(test)]
#[test]
fn portable_weather_update_respects_exact_release_and_actual_manifest() {
    let slim = CN_2024_R23_ON_DEMAND;
    let full = CN_2024_R23_FULL;
    let other = "f".repeat(64);
    assert_eq!(match_portable_weather_pin(slim, slim).unwrap(), slim);
    assert_eq!(match_portable_weather_pin(slim, full).unwrap(), full);
    assert_eq!(match_portable_weather_pin(full, full).unwrap(), full);
    assert!(match_portable_weather_pin(full, slim).is_err());
    assert!(match_portable_weather_pin(slim, &other).is_err());
    assert!(match_portable_weather_pin(slim, &format!("{}f", &full[..63])).is_err());
    assert!(match_portable_weather_pin("future-pin", full).is_err());
    assert!(match_portable_weather_pin("future-pin", slim).is_err());
}

fn read_portable_manifest(path: &Path) -> Result<Vec<u8>, String> {
    let mut raw = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(64 * 1024 * 1024 + 1).read_to_end(&mut raw))
        .map_err(|_| "WEATHER_BUNDLE_UNAVAILABLE")?;
    if raw.len() > 64 * 1024 * 1024 {
        return Err("WEATHER_MANIFEST_HASH_MISMATCH".into());
    }
    Ok(raw)
}

fn verified_portable_manifest(directory: &Path) -> Result<Option<(Value, &'static str)>, String> {
    let Some(expected) = option_env!("YHC_PORTABLE_WEATHER_MANIFEST_SHA256") else {
        return Ok(None);
    };
    let raw = read_portable_manifest(&directory.join("manifest.json"))?;
    let expected = match_portable_weather_pin(expected, &sha(&raw))?;
    let manifest = serde_json::from_slice(&raw).map_err(|_| "WEATHER_MANIFEST_INVALID")?;
    Ok(Some((manifest, expected)))
}

fn portable_annual(directory: &Path, hash: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    fs::File::open(directory.join(format!("{hash}.json.gz")))
        .and_then(|file| file.take(2_000_001).read_to_end(&mut bytes))
        .map_err(|_| "WEATHER_RESOURCE_NOT_CACHED")?;
    Ok(bytes)
}

pub(crate) fn portable_source(annual: &Path, country: &str, region: &str, year: i32, version: &str)
    -> Result<Option<(Value, Vec<u8>)>, String> {
    let directory = annual.parent().ok_or("WEATHER_BUNDLE_UNAVAILABLE")?;
    let manifest = if crate::site::edition() {
        match read_portable_manifest(&directory.join(format!("{country}.json"))) {
            Ok(raw) => serde_json::from_slice(&raw).map_err(|_| "WEATHER_MANIFEST_INVALID")?,
            Err(_) => return Ok(None),  // The package holds other countries.
        }
    } else {
        let Some((manifest, _)) = verified_portable_manifest(directory)? else { return Ok(None) };
        manifest
    };
    let rows = manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?;
    let Some(row) = rows.iter().find(|row| row["countryCode"] == country
        && row["regionObjectId"] == region && row["year"] == year && row["resourceVersion"] == version) else {
        return Ok(None);
    };
    let hash = digest(&row["artifactSha256"])?;
    let envelope = json!({
        "metadata": row,
        "canonicalMetadataJson": manifest["baseMetadataCanonicalJson"][region],
        "artifactByteLength": manifest["artifactByteLengths"][&hash],
    });
    validate_requested_metadata(&envelope, country, region, year, version)?;
    Ok(Some((envelope, portable_annual(annual, &hash)?)))
}

fn should_install_portable_distribution(installed:Option<&Value>,incoming:&Value)->bool{
    let Some(installed)=installed else{return true;};
    let prior=installed["revision"].as_u64();
    let next=incoming["revision"].as_u64();
    prior.zip(next).is_some_and(|(prior,next)|next>=prior)
        && installed["portableManifestSha256"].is_string()
}
fn portable_resource_rows(manifest:&Value)->Result<&Vec<Value>,String>{
 let rows=manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?;
 match manifest.get("deliveryMode"){
  None=>{if rows.len()!=3635{return Err("WEATHER_MANIFEST_INVALID".into());}},
  Some(mode) if mode=="BASE_WITH_ON_DEMAND_COUNTIES_V1"=>{
   digest(&manifest["objectManifestSha256"])?;
   let descriptors=manifest["resources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?;
   if rows.len()!=426||rows.iter().filter(|r|r["level"]=="PROVINCE").count()!=34
    ||rows.iter().filter(|r|r["level"]=="CITY").count()!=392||descriptors.len()!=3635{
    return Err("WEATHER_MANIFEST_INVALID".into());
   }
   let mut ids=std::collections::HashSet::new();
   for row in rows{let id=row["regionObjectId"].as_str().ok_or("WEATHER_REGION_INVALID")?;
    if !ids.insert(id)||!descriptors.iter().any(|r|r["regionObjectId"]==id){return Err("WEATHER_MANIFEST_INVALID".into());}
   }
  },
  _=>return Err("WEATHER_MANIFEST_INVALID".into()),
 }
 Ok(rows)
}

pub(crate) fn install_portable(db: &mut Connection, directory: &Path) -> Result<(), String> {
    let Some((manifest, expected)) = verified_portable_manifest(directory)? else {return Ok(());};
    install_verified_portable(db,directory,manifest,expected)
}
fn install_verified_portable(db:&mut Connection,directory:&Path,manifest:Value,expected:&str)->Result<(),String>{
    if manifest["countryCode"] != "CN" || manifest["sourceYear"] != 2024 {
        return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());
    }
    portable_resource_rows(&manifest)?;
    install_manifest(db, directory, manifest, expected)
}

/// The climate data of one country in the package of a website: how many regions depends on what that website has.
pub(crate) fn install_site(db: &mut Connection, directory: &Path, country: &str, expected: &str) -> Result<(), String> {
    let raw = read_portable_manifest(&directory.join(format!("{country}.json")))?;
    if sha(&raw) != expected {
        return Err("WEATHER_MANIFEST_HASH_MISMATCH".into());
    }
    let manifest: Value = serde_json::from_slice(&raw).map_err(|_| "WEATHER_MANIFEST_INVALID")?;
    if manifest["countryCode"] != country {
        return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());
    }
    install_manifest(db, directory, manifest, expected)
}

fn install_manifest(db:&mut Connection,directory:&Path,mut manifest:Value,expected:&str)->Result<(),String>{
    let month = manifest["relationBusinessMonth"].as_str().ok_or("WEATHER_MANIFEST_INVALID")?.to_owned();
    let year = manifest["sourceYear"].as_i64().and_then(|year| i32::try_from(year).ok()).ok_or("WEATHER_MANIFEST_INVALID")?;
    let country = manifest["countryCode"].as_str().ok_or("WEATHER_MANIFEST_INVALID")?.to_owned();
    let installed = distribution_for_month(db, &country, year, &month)?;
    let rows = manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?;
    if installed.as_ref().is_some_and(|value| value["portableManifestSha256"] == expected) {
        return Ok(());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| "WEATHER_CACHE_TRANSACTION_FAILED")?;
    {
        let mut statement = tx.prepare("INSERT INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(country_code,region_object_id,source_year,resource_version) DO NOTHING")
            .map_err(|_| "WEATHER_CACHE_TRANSACTION_FAILED")?;
        for row in rows {
            let identity = row["regionObjectId"].as_str().ok_or("WEATHER_REGION_INVALID")?;
            let hash = digest(&row["artifactSha256"])?;
            let length = &manifest["artifactByteLengths"][&hash];
            if !fs::metadata(directory.join("annual").join(format!("{hash}.json.gz")))
                .is_ok_and(|metadata| metadata.is_file() && Some(metadata.len()) == length.as_u64()) {
                return Err("WEATHER_BUNDLE_UNAVAILABLE".into());
            }
            let canonical = &manifest["baseMetadataCanonicalJson"][identity];
            let envelope = json!({"metadata": row, "canonicalMetadataJson": canonical, "artifactByteLength": length});
            let reference = validate_metadata(&envelope)?;
            if reference.country_code != country || reference.source_year != year {
                return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());
            }
            statement.execute(params![reference.country_code, reference.region_object_id, reference.source_year, reference.resource_version, reference.artifact_sha256, envelope.to_string(), canonical.as_str()])
                .map_err(|_| "WEATHER_CACHE_TRANSACTION_FAILED")?;
        }
    }
    if should_install_portable_distribution(installed.as_ref(),&manifest) {
        manifest = distribution_view(manifest);
        manifest["portableManifestSha256"] = json!(expected);
        save_distribution(&tx, &manifest)?;
    }
    tx.commit().map_err(|_| "WEATHER_CACHE_TRANSACTION_FAILED".into())
}

/// Reinstall only rejected metadata from an independently authenticated same-key source.
/// The old canonical/artifact binding must still agree; no rounding or self-canonical repair.
pub fn recover_metadata(db:&mut Connection,root:&Path,country:&str,region:&str,year:i32,version:&str,prior:&Value,trusted:&Value,bytes:&[u8],authorize:impl Fn()->Result<(),String>)->Result<(),String>{
 let reference=validate_requested_metadata(trusted,country,region,year,version)?;validate_annual(bytes,trusted)?;
 if validate_metadata(prior).is_ok(){return Err("WEATHER_CACHE_RECOVERY_NOT_REQUIRED".into());}
 for field in ["countryCode","regionObjectId","year","resourceVersion","artifactSha256","proofHashes"]{
  if prior["metadata"][field]!=trusted["metadata"][field]{return Err("WEATHER_CACHE_BINDING_MISMATCH".into());}
 }
 if prior["canonicalMetadataJson"]!=trusted["canonicalMetadataJson"]||prior["artifactByteLength"]!=trusted["artifactByteLength"]{return Err("WEATHER_CACHE_BINDING_MISMATCH".into());}
 let annual=root.join("annual");let _directories=pin_cache_directories(&annual)?;
 authorize()?;check_recovery_target(db,&reference,prior)?;
 let mut stage=StagedAnnual::new(&annual,bytes)?;authorize()?;
 let destination=annual.join(format!("{}.json.gz",reference.artifact_sha256));
 let existing=open_annual(&destination,false)?;
 if let Some(file)=existing.as_ref(){if annual_file_state(file,&reference.artifact_sha256)?!=AnnualState::Correct{return Err("WEATHER_HASH_MISMATCH".into());}}
 // Validation, download, hashing and fsync are all outside the short write transaction.
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 check_recovery_target(&tx,&reference,prior)?;
 let changed=tx.execute("UPDATE weather_resource_cache SET metadata_json=?1 WHERE country_code=?2 AND region_object_id=?3 AND source_year=?4 AND resource_version=?5",params![trusted.to_string(),country,region,year,version]).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 if changed!=1{return Err("WEATHER_CACHE_TARGET_CHANGED".into());}authorize()?;
 if existing.is_none(){stage.publish(&destination)?;}
 // A failed SQL commit may leave a verified immutable orphan, which is safe to reuse.
 // It must never delete a concurrently published/shared hash object on rollback.
 tx.commit().map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED".into())
}
#[derive(Clone,Debug,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MonthRequest {pub month:u32,pub field:String}
#[derive(PartialEq)]enum AnnualState{Correct,Corrupt}
fn check_recovery_target(db:&Connection,reference:&ResourceReference,prior:&Value)->Result<(),String>{
 if cached_metadata(db,&reference.country_code,&reference.region_object_id,reference.source_year,&reference.resource_version)?.as_ref()!=Some(prior){return Err("WEATHER_CACHE_TARGET_CHANGED".into());}
 let binding:(String,String)=db.query_row("SELECT artifact_sha256,canonical_metadata_json FROM weather_resource_cache WHERE country_code=?1 AND region_object_id=?2 AND source_year=?3 AND resource_version=?4",params![reference.country_code,reference.region_object_id,reference.source_year,reference.resource_version],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"WEATHER_CACHE_TARGET_CHANGED")?;
 if binding.0!=reference.artifact_sha256||Some(binding.1.as_str())!=prior["canonicalMetadataJson"].as_str(){return Err("WEATHER_CACHE_BINDING_MISMATCH".into());}Ok(())
}
/// Prepare validated bytes without a database writer lock; publish only after a
/// final exact binding/auth check. Corrupt originals remain in quarantine.
pub fn recover_annual(db:&mut Connection,root:&Path,prior:&Value,bytes:&[u8],authorize:impl Fn()->Result<(),String>)->Result<(),String>{
 let reference=validate_metadata(prior)?;validate_annual(bytes,prior)?;
 let annual=root.join("annual");let _directories=pin_cache_directories(&annual)?;
 authorize()?;check_recovery_target(db,&reference,prior)?;authorize()?;
 let mut stage=StagedAnnual::new(&annual,bytes)?;authorize()?;
 let destination=annual.join(format!("{}.json.gz",reference.artifact_sha256));authorize()?;
 let existing=open_annual(&destination,true)?;
 if let Some(file)=existing.as_ref(){if annual_file_state(file,&reference.artifact_sha256)?==AnnualState::Correct{return Ok(());}}
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 check_recovery_target(&tx,&reference,prior)?;
 let mut quarantine=None;
 if let Some(file)=existing.as_ref(){let backup=annual.join(format!("{}.corrupt-{}.json.gz",reference.artifact_sha256,uuid::Uuid::new_v4()));rename_pinned(file,&destination,&backup)?;quarantine=Some(backup);}
 let result=stage.publish(&destination);
 if result.is_err(){if let(Some(file),Some(backup))=(existing.as_ref(),quarantine.as_ref()){
  // Restore by the held file identity, without replacing a peer. If a peer won,
  // retain the corrupt quarantine and leave the peer completely untouched.
  let _=rename_pinned(file,backup,&destination);
 }}
 result
}
pub fn read_month(db:&Connection,root:&Path,country:&str,region:&str,year:i32,version:&str,month:u32,field:&str)->Result<Value,String>{
 read_months(db,root,country,region,year,version,&[MonthRequest{month,field:field.into()}])?.remove(0)
}
/// Request-local sharing only: every call rechecks the exact annual bytes.
pub fn read_months(db:&Connection,root:&Path,country:&str,region:&str,year:i32,version:&str,requests:&[MonthRequest])->Result<Vec<Result<Value,String>>,String>{
 read_months_with_bundle(db,root,None,country,region,year,version,requests)
}
pub(crate) fn read_months_with_bundle(db:&Connection,root:&Path,bundle:Option<&Path>,country:&str,region:&str,year:i32,version:&str,requests:&[MonthRequest])->Result<Vec<Result<Value,String>>,String>{
 if requests.is_empty(){return Ok(Vec::new());}
 if requests.iter().all(|r|!FIELDS.contains(&r.field.as_str())){return Ok(requests.iter().map(|_|Err("WEATHER_FIELD_INVALID".into())).collect());}
 let shared:Result<_,String>=(||{
 let envelope=cached_metadata(db,country,region,year,version)?.ok_or("WEATHER_RESOURCE_NOT_CACHED")?;let reference=validate_requested_metadata(&envelope,country,region,year,version)?;
 let annual_dir=root.join("annual");let _directories=pin_cache_directories(&annual_dir)?;
 let file=annual_dir.join(format!("{}.json.gz",reference.artifact_sha256));
 let local=open_annual(&file,false)?;let exists=local.is_some();
 let bytes = if let Some(value)=local {
     let mut bytes=Vec::new();value.take(2_000_001).read_to_end(&mut bytes).map_err(|_| "WEATHER_CACHE_READ_FAILED")?;
     if bytes.len()>2_000_000{return Err("WEATHER_HASH_MISMATCH".into());}bytes
 } else if let Some(asset) = bundled::WEATHER_CN_ASSETS.iter().find(|(hash, _)| *hash == reference.artifact_sha256) {
     asset.1.to_vec()
 } else {
     portable_annual(bundle.ok_or("WEATHER_RESOURCE_NOT_CACHED")?, &reference.artifact_sha256)?
 };
 let annual=validate_annual(&bytes,&envelope)?;
 if !exists{materialize(root,&reference.artifact_sha256,&bytes)?;}
 Ok((annual,envelope,reference))
 })();
 Ok(requests.iter().map(|r|{
  if !FIELDS.contains(&r.field.as_str()){return Err("WEATHER_FIELD_INVALID".into());}
  match &shared{
   Ok((annual,envelope,reference))=>month_view(annual,envelope,reference,year,r.month,&r.field),
   Err(error)=>Err(error.clone()),
  }
 }).collect())
}
fn month_view(annual:&Value,envelope:&Value,reference:&ResourceReference,year:i32,month:u32,field:&str)->Result<Value,String>{
 if !FIELDS.contains(&field){return Err("WEATHER_FIELD_INVALID".into());}
 let(start,end)=month_range(year,month)?;
 let values=&annual["values"][field].as_array().unwrap()[start..end];let mut coverage=Vec::with_capacity(end-start);let mut offset:usize=0;
 for run in annual["coverage"][field].as_array().unwrap(){let count=run[0].as_u64().unwrap() as usize;let run_end=offset+count;let overlap=run_end.min(end).saturating_sub(offset.max(start));for _ in 0..overlap{coverage.push(run.as_array().unwrap()[1..].to_vec());}offset=run_end;}
 let valid=values.iter().filter_map(Value::as_f64).collect::<Vec<_>>();
 let mut view=json!({"year":year,"month":month,"field":field,"unit":annual["units"][field],"values":values,"coverage":coverage,"resource":envelope["metadata"],"reference":reference,"cached":true,
 "summary":{"validHours":valid.len(),"expectedHours":values.len(),"min":valid.iter().copied().reduce(f64::min),"max":valid.iter().copied().reduce(f64::max)},"annualSummary":envelope["metadata"]["summary"][field]});
 match crate::weather_coordinates::project(&envelope["metadata"],reference){Ok(source)=>view["coordinateReference"]=source,Err(issue)=>view["coordinateIssue"]=json!(issue)};
 if let Ok(Some(seat))=crate::weather_coordinates::government_seat(&envelope["metadata"]){view["governmentSeat"]=seat;}
 Ok(view)

}
/// IPC projection only; the full signed manifest stays in the existing catalog store.
pub fn distribution_view(mut value:Value)->Value{
 if let Some(object)=value.as_object_mut(){for field in ["baseResources","baseMetadataCanonicalJson","artifactByteLengths"]{object.remove(field);}}
 value
}
pub fn distribution(db:&Connection,country:&str,year:i32)->Result<Option<Value>,String>{
 let raw:Option<String>=db.query_row("SELECT manifest_json FROM weather_resource_distribution WHERE country_code=?1 AND source_year=?2 ORDER BY relation_business_month DESC LIMIT 1",params![country,year],|row|row.get(0)).optional().map_err(|_|"WEATHER_CACHE_READ_FAILED")?;
 raw.map(|raw|serde_json::from_str(&raw).map_err(|_|"WEATHER_MANIFEST_INVALID".into())).transpose()
}
pub fn distribution_for_month(db:&Connection,country:&str,year:i32,month:&str)->Result<Option<Value>,String>{
 let raw:Option<String>=db.query_row("SELECT manifest_json FROM weather_resource_distribution WHERE country_code=?1 AND source_year=?2 AND relation_business_month=?3",params![country,year,month],|row|row.get(0)).optional().map_err(|_|"WEATHER_CACHE_READ_FAILED")?;raw.map(|raw|serde_json::from_str(&raw).map_err(|_|"WEATHER_MANIFEST_INVALID".into())).transpose()
}
pub fn save_distribution(db:&Connection,manifest:&Value)->Result<(),String>{
 let month=manifest["relationBusinessMonth"].as_str().ok_or("WEATHER_MANIFEST_INVALID")?;
 if month.len()!=7||!month.is_ascii()||!month[..4].bytes().all(|b|b.is_ascii_digit())||month.as_bytes()[4]!=b'-'||!matches!(&month[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12"){return Err("WEATHER_MANIFEST_INVALID".into());}
 if manifest["contractVersion"]!="1.0.0"||manifest["scope"]!=json!({"scopeType":"GLOBAL","ownerOemId":null})||manifest["revision"].as_u64().is_none()||manifest["regions"].as_array().is_none()||manifest["resources"].as_array().is_none(){return Err("WEATHER_MANIFEST_INVALID".into());}
 db.execute("INSERT INTO weather_resource_distribution(country_code,source_year,relation_business_month,revision,manifest_json) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(country_code,source_year,relation_business_month) DO UPDATE SET revision=excluded.revision,manifest_json=excluded.manifest_json WHERE excluded.revision>=weather_resource_distribution.revision",params![manifest["countryCode"].as_str(),manifest["sourceYear"].as_i64(),manifest["relationBusinessMonth"].as_str(),manifest["revision"].as_i64(),manifest.to_string()]).map_err(|_|"WEATHER_CACHE_WRITE_FAILED")?;Ok(())
}
pub fn install_bundle(db:&mut Connection,root:&Path,bundle:&Path,country:&str)->Result<(),String>{
 let raw=fs::read(bundle.join(country).join("manifest.json")).map_err(|_|"WEATHER_BUNDLE_UNAVAILABLE")?;let manifest:Value=serde_json::from_slice(&raw).map_err(|_|"WEATHER_MANIFEST_INVALID")?;
 if manifest["countryCode"]!=country{return Err("WEATHER_COUNTRY_INVALID".into());}
 for row in manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?{
  let id=row["regionObjectId"].as_str().ok_or("WEATHER_REGION_INVALID")?;let hash=digest(&row["artifactSha256"])?;
  let envelope=json!({"metadata":row,"canonicalMetadataJson":manifest["baseMetadataCanonicalJson"][id],"artifactByteLength":manifest["artifactByteLengths"][&hash]});
  if row["countryCode"]!=country||!matches!(row["level"].as_str(),Some("PROVINCE"|"CITY")){return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());}
  if cached_metadata(db,country,id,row["year"].as_i64().ok_or("WEATHER_YEAR_INVALID")? as i32,row["resourceVersion"].as_str().ok_or("WEATHER_HASH_INVALID")?)?.is_none(){let bytes=fs::read(bundle.join(country).join("annual").join(format!("{hash}.json.gz"))).map_err(|_|"WEATHER_BUNDLE_UNAVAILABLE")?;install(db,root,&envelope,&bytes)?;}
 }
 if distribution(db,country,manifest["sourceYear"].as_i64().ok_or("WEATHER_YEAR_INVALID")? as i32)?.is_none(){save_distribution(db,&manifest)?;}Ok(())
}
pub async fn response_bytes(client:&reqwest::Client,url:&str,params:&[(&str,String)],limit:usize)->Result<Vec<u8>,String>{
 let mut request_url=reqwest::Url::parse(url).map_err(|_|"WEATHER_URL_INVALID")?;request_url.query_pairs_mut().extend_pairs(params.iter().map(|(key,value)|(*key,value.as_str())));
 let mut response=client.get(request_url).send().await.map_err(|e|if e.is_connect()||e.is_timeout(){"WEATHER_NETWORK_UNAVAILABLE"}else{"WEATHER_TRANSPORT_FAILED"})?;
 if !response.status().is_success(){return Err(format!("WEATHER_HTTP_{}",response.status().as_u16()));}
 if response.content_length().is_some_and(|size|size>limit as u64){return Err("WEATHER_SIZE_INVALID".into());}
 let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"WEATHER_NETWORK_UNAVAILABLE")?{
  if chunk.len()>limit.saturating_sub(bytes.len()){return Err("WEATHER_SIZE_INVALID".into());}bytes.extend_from_slice(&chunk);
 }Ok(bytes)
}
pub(crate) const DISTRIBUTION_RESPONSE_LIMIT:usize=64*1024*1024;
fn decode_distribution(encoding:&str, bytes:Vec<u8>, limit:usize)->Result<Vec<u8>,String>{
 let decoded=match encoding{
  "identity"=>bytes,
  "gzip"=>{
   let mut output=Vec::new();
   flate2::read::GzDecoder::new(bytes.as_slice()).take(limit as u64+1)
    .read_to_end(&mut output).map_err(|_|"WEATHER_GZIP_INVALID")?;
   output
  },
  _=>return Err("WEATHER_RESPONSE_ENCODING_INVALID".into())
 };
 if decoded.len()>limit{return Err("WEATHER_SIZE_INVALID".into());}
 Ok(decoded)
}
pub async fn distribution_response(client:&reqwest::Client,url:&str,params:&[(&str,String)])->Result<Value,String>{
 let mut request_url=reqwest::Url::parse(url).map_err(|_|"WEATHER_URL_INVALID")?;
 request_url.query_pairs_mut().extend_pairs(params.iter().map(|(key,value)|(*key,value.as_str())));
 let mut response=client.get(request_url).header(reqwest::header::ACCEPT_ENCODING,"gzip")
  .timeout(std::time::Duration::from_secs(120)).send().await.map_err(|_|"WEATHER_NETWORK_UNAVAILABLE")?;
 if !response.status().is_success(){return Err(format!("WEATHER_HTTP_{}",response.status().as_u16()));}
 let encoding=response.headers().get(reqwest::header::CONTENT_ENCODING)
  .map(|value|value.to_str().map(str::to_owned).map_err(|_|"WEATHER_RESPONSE_ENCODING_INVALID"))
  .transpose()?.unwrap_or_else(||"identity".into());
 let limit=DISTRIBUTION_RESPONSE_LIMIT;
 if response.content_length().is_some_and(|length|length>limit as u64){return Err("WEATHER_SIZE_INVALID".into());}
 let mut bytes=Vec::new();
 while let Some(chunk)=response.chunk().await.map_err(|_|"WEATHER_NETWORK_UNAVAILABLE")?{
  if bytes.len().saturating_add(chunk.len())>limit{return Err("WEATHER_SIZE_INVALID".into());}
  bytes.extend_from_slice(&chunk);
 }
 serde_json::from_slice(&decode_distribution(&encoding,bytes,limit)?).map_err(|_|"WEATHER_RESPONSE_INVALID".into())
}
pub async fn response_json(client:&reqwest::Client,url:&str,params:&[(&str,String)])->Result<Value,String>{serde_json::from_slice(&response_bytes(client,url,params,DISTRIBUTION_RESPONSE_LIMIT).await?).map_err(|_|"WEATHER_RESPONSE_INVALID".into())}

#[cfg(test)]
pub(crate) mod tests {
 #[test]
 fn weather_government_coordinates_keep_city_series_and_original_metadata(){
  let(mut envelope,bytes)=fixture(12.0);
  envelope["metadata"]["regionObjectId"]=json!("34b73c75-559b-5810-bedc-d455366112ba");
  envelope["metadata"]["level"]=json!("CITY");
  let reference=ResourceReference{country_code:"CN".into(),region_object_id:"34b73c75-559b-5810-bedc-d455366112ba".into(),source_year:2024,resource_version:"a".repeat(64),artifact_sha256:sha(&bytes)};
  let mut decoded=Vec::new();flate2::read::GzDecoder::new(bytes.as_slice()).read_to_end(&mut decoded).unwrap();
  let annual:Value=serde_json::from_slice(&decoded).unwrap();let original=envelope.clone();
  let row=month_view(&annual,&envelope,&reference,2024,1,"temp_c").unwrap();
  assert_eq!(row["coordinateReference"]["kind"],"GOVERNMENT_SEAT");
  assert_eq!(row["coordinateReference"]["latitudeDeg"],json!(23.02486));
  assert_eq!(row["coordinateReference"]["longitudeDeg"],json!(113.74373));
  assert_eq!(row["coordinateReference"]["sequenceReference"],serde_json::to_value(&reference).unwrap());
  assert_eq!(row["resource"],original["metadata"]);assert_eq!(envelope,original);
  assert_eq!(row["values"][0],12.0);assert_eq!(row["values"][1],0);assert!(row["values"][2].is_null());
 }
 #[test]
 fn weather_government_coordinates_never_replace_valid_resource_coordinates(){
  let(mut envelope,bytes)=fixture(12.0);envelope["metadata"]["level"]=json!("CITY");
  envelope["metadata"]["regionObjectId"]=json!("34b73c75-559b-5810-bedc-d455366112ba");
  envelope["metadata"]["coordinates"]=json!([0.0,120.0]);envelope["metadata"]["coordinateSource"]=json!("SYNTHETIC_ORIGINAL");
  let reference=validate_metadata(&fixture(12.0).0).unwrap();
  let mut decoded=Vec::new();flate2::read::GzDecoder::new(bytes.as_slice()).read_to_end(&mut decoded).unwrap();
  let row=month_view(&serde_json::from_slice(&decoded).unwrap(),&envelope,&reference,2024,1,"temp_c").unwrap();
  assert_eq!(row["coordinateReference"]["kind"],"RESOURCE");assert_eq!(row["coordinateReference"]["latitudeDeg"],0.0);
  assert_eq!(row["coordinateReference"]["coordinateSource"],"SYNTHETIC_ORIGINAL");
 }
 #[test]
 fn weather_government_coordinates_require_exact_region_and_never_treat_catalog_child_as_seat(){
  let(envelope,bytes)=fixture(12.0);let reference=validate_metadata(&envelope).unwrap();
  let mut decoded=Vec::new();flate2::read::GzDecoder::new(bytes.as_slice()).read_to_end(&mut decoded).unwrap();
  for(level,id)in [("CITY","00000000-0000-4000-8000-000000000999"),("COUNTY","338bf4d5-e1e9-581f-8b07-13dd90d60b77"),("PROVINCE","00000000-0000-4000-8000-000000000998")]{
   let mut e=envelope.clone();e["metadata"]["level"]=json!(level);e["metadata"]["regionObjectId"]=json!(id);e["metadata"]["displayName"]=json!("东莞市");
   let row=month_view(&serde_json::from_slice(&decoded).unwrap(),&e,&reference,2024,1,"temp_c").unwrap();
   assert!(row["coordinateReference"].is_null());assert_eq!(row["coordinateIssue"],"WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE");
  }
 }
 #[test] fn weather_slim_layout_requires_explicit_pinned_mode_and_retains_legacy_rules(){
  let mut rows=Vec::new();for i in 0..426{rows.push(json!({"regionObjectId":format!("region-{i}"),"level":if i<34{"PROVINCE"}else{"CITY"}}));}
  let mut manifest=json!({"baseResources":rows,"resources":(0..3635).map(|i|json!({"regionObjectId":format!("region-{i}")})).collect::<Vec<_>>()});
  assert!(portable_resource_rows(&manifest).is_err(),"legacy 426-row portable must remain rejected");
  manifest["deliveryMode"]=json!("BASE_WITH_ON_DEMAND_COUNTIES_V1");manifest["objectManifestSha256"]=json!("a".repeat(64));
  assert_eq!(portable_resource_rows(&manifest).unwrap().len(),426);
  manifest["baseResources"][425]["level"]=json!("COUNTY");assert!(portable_resource_rows(&manifest).is_err());
  manifest["baseResources"][425]["level"]=json!("CITY");manifest["objectManifestSha256"]=json!("bad");assert!(portable_resource_rows(&manifest).is_err());
 }
 #[test] #[ignore="requires the approved R23 base trial and explicit YHC_TEST_WEATHER_SLIM_TRIAL"]
 fn weather_slim_actual_r23_trial_installs_base_and_keeps_county_uncached(){
  let directory=std::env::var("YHC_TEST_WEATHER_SLIM_TRIAL").expect("explicit approved R23 fixture path");let directory=Path::new(&directory);
  let bytes=fs::read(directory.join("manifest.json")).unwrap();let manifest:Value=serde_json::from_slice(&bytes).unwrap();
  assert_eq!(manifest["revision"],23);assert_eq!(manifest["deliveryMode"],"BASE_WITH_ON_DEMAND_COUNTIES_V1");
  let owned=tempfile::tempdir().unwrap();let mut db=crate::working_draft::open_database(&owned.path().join("trial.sqlite3")).unwrap();
  install_verified_portable(&mut db,directory,manifest.clone(),&sha(&bytes)).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache",[],|r|r.get::<_,i64>(0)).unwrap(),426);
  let county="00009c3c-7287-5a9a-ab16-497cdf468c2f";
  assert!(cached_metadata(&db,"CN",county,2024,"69eff590a88d181c66c30ef7ed2c72fa17a35747e7fc36d34663c4c9539dbb0d").unwrap().is_none());
  let dist=distribution_for_month(&db,"CN",2024,"2026-11").unwrap().unwrap();
  assert_eq!(dist["resources"].as_array().unwrap().len(),3635);assert!(dist["resources"].as_array().unwrap().iter().any(|r|r["regionObjectId"]==county));
 }
 #[test]
 fn weather_distribution_decodes_gzip_and_enforces_decoded_limit(){
  let payload=br#"{"regions":[],"resources":[]}"#;
  let mut gzip=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());
  gzip.write_all(payload).unwrap();
  let gzip=gzip.finish().unwrap();
  assert_eq!(decode_distribution("gzip",gzip.clone(),100).unwrap(),payload);
  assert_eq!(decode_distribution("gzip",gzip,4).unwrap_err(),"WEATHER_SIZE_INVALID");
  assert_eq!(decode_distribution("gzip",vec![1,2,3],100).unwrap_err(),"WEATHER_GZIP_INVALID");
  assert_eq!(decode_distribution("identity",payload.to_vec(),100).unwrap(),payload);
 }
 #[test] fn portable_weather_replaces_older_bundled_distribution_without_replacing_server_distribution(){
  let packaged=json!({"revision":1,"portableManifestSha256":"old"});
  let newer=json!({"revision":23});
  assert!(should_install_portable_distribution(None,&newer));
  assert!(should_install_portable_distribution(Some(&packaged),&newer));
  assert!(!should_install_portable_distribution(Some(&json!({"revision":25,"portableManifestSha256":"newer"})),&newer));
  assert!(!should_install_portable_distribution(Some(&json!({"revision":1})),&newer));
 }

 use super::*;

 #[cfg(windows)]
 fn weather_test_junction(link:&Path,target:&Path){
  assert!(link.is_absolute()&&target.is_absolute());assert!(!link.exists());
  let status=std::process::Command::new("cmd.exe").args(["/c","mklink","/J"]).arg(link).arg(target)
   .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().unwrap();
  assert!(status.success(),"ordinary owned fixture junction creation failed");
 }
 #[cfg(windows)]
 #[test]fn weather_defensive_refuses_redirected_parent_directories_without_touching_outside(){
  for level in ["root","annual"]{
   let owned=tempfile::tempdir().unwrap();let cache=owned.path().join("cache");let outside=owned.path().join("outside");fs::create_dir(&outside).unwrap();
   let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let(meta,bytes)=fixture(-3.0);
   let reference=install(&mut db,&cache,&meta,&bytes).unwrap();let redirected=if level=="root"{cache.clone()}else{cache.join("annual")};
   fs::rename(&redirected,owned.path().join("preserved-original")).unwrap();weather_test_junction(&redirected,&outside);
   let external_annual=if level=="root"{outside.join("annual")}else{outside.clone()};fs::create_dir_all(&external_annual).unwrap();
   let target=external_annual.join(format!("{}.json.gz",reference.artifact_sha256));fs::write(&target,b"outside sentinel").unwrap();
   assert!(recover_annual(&mut db,&cache,&meta,&bytes,||Ok(())).is_err(),"{level} redirect followed");
   assert_eq!(fs::read(&target).unwrap(),b"outside sentinel");assert_eq!(fs::read_dir(&external_annual).unwrap().count(),1);
   let(_,other)=fixture(-4.0);let(other_meta,_)=fixture(-4.0);assert!(install(&mut db,&cache,&other_meta,&other).is_err());
   assert_eq!(fs::read_dir(&external_annual).unwrap().count(),1);
   // Correct outside bytes must not make a redirected cache hit acceptable.
   fs::write(&target,&bytes).unwrap();
   assert!(read_month(&db,&cache,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").is_err());
   assert_eq!(fs::read(&target).unwrap(),bytes);assert_eq!(fs::read_dir(&external_annual).unwrap().count(),1);
  }
 }
 #[cfg(windows)]
 #[test]fn weather_defensive_cached_reads_and_repairs_refuse_shared_leaf_files(){
  let owned=tempfile::tempdir().unwrap();let root=owned.path().join("cache");let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(meta,bytes)=fixture(-3.0);let r=install(&mut db,&root,&meta,&bytes).unwrap();let target=root.join("annual").join(format!("{}.json.gz",r.artifact_sha256));
  let shared=owned.path().join("outside-shared-block");fs::hard_link(&target,&shared).unwrap();
  assert!(read_month(&db,&root,"CN",&r.region_object_id,2024,&r.resource_version,1,"temp_c").is_err());
  assert!(recover_annual(&mut db,&root,&meta,&bytes,||Ok(())).is_err());assert_eq!(fs::read(shared).unwrap(),bytes);assert_eq!(fs::read(target).unwrap(),bytes);
 }
 #[test]fn weather_defensive_publication_keeps_exact_names_at_each_utf16_alignment(){
  let owned=tempfile::tempdir().unwrap();let(meta,bytes)=fixture(-3.0);let r=validate_metadata(&meta).unwrap();
  for extra in 0..4{let root=owned.path().join(format!("alignment-{}","x".repeat(extra)));materialize(&root,&r.artifact_sha256,&bytes).unwrap();
   let files=fs::read_dir(root.join("annual")).unwrap().map(|entry|entry.unwrap().file_name()).collect::<Vec<_>>();
   assert_eq!(files,vec![std::ffi::OsString::from(format!("{}.json.gz",r.artifact_sha256))]);
  }
 }
 #[cfg(windows)]
 #[test]fn weather_defensive_pins_cache_directories_during_authorization_and_publication(){
  let owned=tempfile::tempdir().unwrap();let cache=owned.path().join("cache");let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(meta,bytes)=fixture(-3.0);let reference=install(&mut db,&cache,&meta,&bytes).unwrap();let target=cache.join("annual").join(format!("{}.json.gz",reference.artifact_sha256));fs::write(&target,b"bad").unwrap();
  let attempted=std::cell::Cell::new(false);let moved=std::cell::Cell::new(false);
  let result=recover_annual(&mut db,&cache,&meta,&bytes,||{
   if !attempted.replace(true){moved.set(fs::rename(&cache,owned.path().join("unexpected-move")).is_ok());}Ok(())
  });
  assert!(!moved.get(),"cache directory was not held against replacement");assert!(result.is_ok());assert_eq!(fs::read(target).unwrap(),bytes);
 }
 #[test]fn weather_defensive_failed_metadata_recovery_does_not_delete_a_concurrent_correct_block(){
  let(mut db,root,old,fresh,bytes,r)=cache_recovery_fixture();let target=root.join("annual").join(format!("{}.json.gz",r.artifact_sha256));let calls=std::cell::Cell::new(0);
  let result=recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&fresh,&bytes,||{
   calls.set(calls.get()+1);if calls.get()==2{
    fs::create_dir_all(target.parent().unwrap()).unwrap();if target.exists(){fs::remove_file(&target).unwrap();}fs::write(&target,&bytes).unwrap();
    return Err("LOOPBACK_STALE_OPERATION".into());
   }Ok(())
  });
  assert_eq!(result.unwrap_err(),"LOOPBACK_STALE_OPERATION");assert_eq!(fs::read(&target).unwrap(),bytes,"a correct peer block was deleted");
  assert_eq!(cached_metadata(&db,"CN",&r.region_object_id,2024,&r.resource_version).unwrap().unwrap(),old);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn weather_defensive_recovery_preparation_does_not_hold_a_database_write_transaction(){
  for kind in ["metadata","annual"]{
   let owned=tempfile::tempdir().unwrap();let path=owned.path().join("fixture.sqlite3");let root=owned.path().join("cache");
   let mut db=crate::working_draft::open_database(&path).unwrap();let(fresh,bytes)=fixture(-3.0);let r=install(&mut db,&root,&fresh,&bytes).unwrap();
   fs::remove_file(root.join("annual").join(format!("{}.json.gz",r.artifact_sha256))).unwrap();let mut old=fresh.clone();
   if kind=="metadata"{old["metadata"]["summary"]["temp_c"]["quality"]=json!("OLD_CACHE");db.execute("UPDATE weather_resource_cache SET metadata_json=?1",[old.to_string()]).unwrap();}
   let calls=std::cell::Cell::new(0);let unlocked=std::cell::Cell::new(false);let probe=||{
    calls.set(calls.get()+1);if calls.get()==if kind=="metadata"{1}else{2}{
     let mut peer=Connection::open(&path).unwrap();peer.busy_timeout(std::time::Duration::ZERO).unwrap();unlocked.set(peer.transaction_with_behavior(TransactionBehavior::Immediate).is_ok());return Err("PROBE_COMPLETE".into());
    }Ok(())
   };
   let outcome=if kind=="metadata"{recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&fresh,&bytes,probe)}else{recover_annual(&mut db,&root,&fresh,&bytes,probe)};
   assert_eq!(outcome.unwrap_err(),"PROBE_COMPLETE");assert!(unlocked.get(),"{kind} preparation retained a write transaction");
  }
 }
 #[test]fn weather_defensive_download_stops_at_the_limit_without_collecting_a_chunked_body(){
  use std::io::{Read,Write};
  let listener=std::net::TcpListener::bind(("127.0.0.1",0)).unwrap();let url=format!("http://{}/annual",listener.local_addr().unwrap());
  let server=std::thread::spawn(move||{
   let(mut stream,_)=listener.accept().unwrap();stream.set_read_timeout(Some(std::time::Duration::from_secs(2))).unwrap();let mut header=Vec::new();let mut byte=[0];
   while !header.ends_with(b"\r\n\r\n"){assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}
   stream.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n80\r\n").unwrap();stream.write_all(&[b'x';128]).unwrap();stream.write_all(b"\r\n").unwrap();
   let _=stream.read(&mut byte);
  });
  let client=reqwest::Client::builder().no_proxy().timeout(std::time::Duration::from_millis(500)).build().unwrap();
  let outcome=tauri::async_runtime::block_on(response_bytes(&client,&url,&[],64));server.join().unwrap();assert_eq!(outcome.unwrap_err(),"WEATHER_SIZE_INVALID");
 }
 use serde_json::json;
 // Frozen pre-optimization path is the independent full-output/performance oracle.
fn legacy_read_month(db:&Connection,root:&Path,country:&str,region:&str,year:i32,version:&str,month:u32,field:&str)->Result<Value,String>{
 if !FIELDS.contains(&field){return Err("WEATHER_FIELD_INVALID".into());}
 let envelope=cached_metadata(db,country,region,year,version)?.ok_or("WEATHER_RESOURCE_NOT_CACHED")?;let reference=validate_metadata(&envelope)?;
 let file=root.join("annual").join(format!("{}.json.gz",reference.artifact_sha256));
 let bytes=if file.exists(){fs::read(&file).map_err(|_|"WEATHER_CACHE_READ_FAILED")?}else{bundled::WEATHER_CN_ASSETS.iter().find(|(hash,_)|*hash==reference.artifact_sha256).ok_or("WEATHER_RESOURCE_NOT_CACHED")?.1.to_vec()};
 let annual=validate_annual(&bytes,&envelope)?;
 if !file.exists(){materialize(root,&reference.artifact_sha256,&bytes)?;}let (start,end)=month_range(year,month)?;
 let values=&annual["values"][field].as_array().unwrap()[start..end];let mut coverage=Vec::with_capacity(end-start);let mut offset:usize=0;
 for run in annual["coverage"][field].as_array().unwrap(){let count=run[0].as_u64().unwrap() as usize;let run_end=offset+count;let overlap=run_end.min(end).saturating_sub(offset.max(start));for _ in 0..overlap{coverage.push(run.as_array().unwrap()[1..].to_vec());}offset=run_end;}
 let valid=values.iter().filter_map(Value::as_f64).collect::<Vec<_>>();
 Ok(json!({"year":year,"month":month,"field":field,"unit":annual["units"][field],"values":values,"coverage":coverage,"resource":envelope["metadata"],"reference":reference,"cached":true,
 "summary":{"validHours":valid.len(),"expectedHours":values.len(),"min":valid.iter().copied().reduce(f64::min),"max":valid.iter().copied().reduce(f64::max)},"annualSummary":envelope["metadata"]["summary"][field]}))
}
 #[test] fn weather_batch_matches_single_reads_and_revalidates_after_update(){
  let root=tempfile::tempdir().unwrap();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let (envelope,bytes)=fixture(-3.0);let r=install(&mut db,root.path(),&envelope,&bytes).unwrap();
  let requests=FIELDS.iter().flat_map(|field|(1..=12).map(move|month|MonthRequest{month,field:(*field).into()})).collect::<Vec<_>>();
  let before=std::time::Instant::now();
  let mut expected=requests.iter().map(|q|legacy_read_month(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,q.month,&q.field)).collect::<Vec<_>>();
  // The frozen oracle still verifies every pre-existing field. This fixture has
  // no coordinates: the only additive field must be this exact diagnostic.
  for row in &mut expected{row.as_mut().unwrap()["coordinateIssue"]=json!("WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE");}
  let single=before.elapsed();let start=std::time::Instant::now();
  let batch=read_months(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,&requests).unwrap();
  assert!(batch==expected,"batch changed the frozen full data or the independently expected coordinate diagnostic");
  eprintln!("weather batch same input: single={single:?}, batch={:?}, requests={}",start.elapsed(),requests.len());
  // Compare the actual public single-read DTO as a second, separate oracle;
  // do not put these additional reads inside the existing batch timing window.
  let actual_single=requests.iter().map(|q|read_month(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,q.month,&q.field)).collect::<Vec<_>>();
  assert!(batch==actual_single,"batch and actual single-read DTOs diverged");
  let mixed=vec![MonthRequest{month:1,field:"bad".into()},MonthRequest{month:13,field:"temp_c".into()},MonthRequest{month:1,field:"temp_c".into()}];
  let values=read_months(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,&mixed).unwrap();
  assert_eq!(values[0].as_ref().unwrap_err(),"WEATHER_FIELD_INVALID");assert_eq!(values[1].as_ref().unwrap_err(),"WEATHER_MONTH_INVALID");assert_eq!(values[2].as_ref().unwrap()["values"][0],json!(-3.0));
  let(newer,new_bytes)=fixture(-4.0);let new_r=install(&mut db,root.path(),&newer,&new_bytes).unwrap();
  assert_eq!(read_months(&db,root.path(),"CN",&r.region_object_id,2024,&new_r.resource_version,&mixed).unwrap()[2].as_ref().unwrap()["values"][0],json!(-4.0));
  assert_eq!(read_months(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,&mixed).unwrap()[2].as_ref().unwrap()["values"][0],json!(-3.0));
  let file=root.path().join("annual").join(format!("{}.json.gz",r.artifact_sha256));std::fs::write(file,b"corrupt").unwrap();
  assert!(read_months(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,&requests).unwrap().iter().all(|r|r.as_ref().unwrap_err()=="WEATHER_HASH_MISMATCH"));

  // A successful independent coordinate projection must also agree in both
  // entry points without replacing any value, coverage or sequence reference.
  let(mut positioned,positioned_bytes)=fixture(-5.0);
  positioned["metadata"]["coordinates"]=json!([0.0,120.0]);
  positioned["metadata"]["coordinateSource"]=json!("SYNTHETIC_ORIGINAL_BATCH");
  positioned["metadata"].as_object_mut().unwrap().remove("resourceVersion");
  let canonical=positioned["metadata"].to_string();
  positioned["metadata"]["resourceVersion"]=json!(sha(canonical.as_bytes()));
  positioned["canonicalMetadataJson"]=json!(canonical);
  let p=install(&mut db,root.path(),&positioned,&positioned_bytes).unwrap();
  let source=json!({"kind":"RESOURCE","latitudeDeg":0.0,"longitudeDeg":120.0,
   "coordinateSource":"SYNTHETIC_ORIGINAL_BATCH","coordinateVersion":p.resource_version,"sequenceReference":p});
  let expected=requests.iter().map(|q|{
   let mut row=legacy_read_month(&db,root.path(),"CN",&p.region_object_id,2024,&p.resource_version,q.month,&q.field).unwrap();
   row["coordinateReference"]=source.clone();Ok(row)
  }).collect::<Vec<Result<Value,String>>>();
  let batch=read_months(&db,root.path(),"CN",&p.region_object_id,2024,&p.resource_version,&requests).unwrap();
  assert!(batch==expected,"batch changed the full frozen data or independently expected original coordinate source");
  let single=requests.iter().map(|q|read_month(&db,root.path(),"CN",&p.region_object_id,2024,&p.resource_version,q.month,&q.field)).collect::<Vec<_>>();
  assert!(batch==single,"positioned single and batch DTOs diverged");
 }
 #[test] fn weather_batch_preserves_each_error_when_valid_and_invalid_fields_share_a_bad_block(){
  let root=tempfile::tempdir().unwrap();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(envelope,bytes)=fixture(-3.0);let r=install(&mut db,root.path(),&envelope,&bytes).unwrap();
  std::fs::write(root.path().join("annual").join(format!("{}.json.gz",r.artifact_sha256)),b"corrupt").unwrap();
  let requests=vec![MonthRequest{month:1,field:"bad".into()},MonthRequest{month:1,field:"temp_c".into()}];
  let expected=requests.iter().map(|q|legacy_read_month(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,q.month,&q.field)).collect::<Vec<_>>();
  assert_eq!(read_months(&db,root.path(),"CN",&r.region_object_id,2024,&r.resource_version,&requests).unwrap(),expected);
 }
 #[test] fn weather_directory_view_preserves_navigation_and_identity_without_bulk_transfer(){
  let full=json!({"countryCode":"CN","sourceYear":2024,"revision":9,"regions":[{"regionObjectId":"r","level":"PROVINCE"}],"resources":[{"regionObjectId":"r","resourceVersion":"v"}],"baseResources":[{"secretNotCredential":"unused"}],"baseMetadataCanonicalJson":{"r":"large"},"artifactByteLengths":{"a":45},"navigationProjectionStatus":"CURRENT_MONTH"});
  let view=distribution_view(full.clone());assert_eq!(view["regions"],full["regions"]);assert_eq!(view["resources"],full["resources"]);assert_eq!(view["revision"],9);assert_eq!(view["navigationProjectionStatus"],"CURRENT_MONTH");
  for field in ["baseResources","baseMetadataCanonicalJson","artifactByteLengths"]{assert!(view.get(field).is_none());assert!(full.get(field).is_some());}
 }
 #[test] #[ignore = "explicit read-only local input comparison"]
 fn weather_batch_local_input_comparison(){
  let path=PathBuf::from(std::env::var("YHC_WEATHER_READONLY_INPUT").expect("explicit database path required"));
  let db=Connection::open_with_flags(&path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
  let manifest=distribution(&db,"CN",2024).unwrap().unwrap();
  let region=manifest["regions"].as_array().unwrap().iter().find(|r|r["displayName"]=="河北省"&&r["level"]=="PROVINCE").unwrap()["regionObjectId"].as_str().unwrap();
  let resource=manifest["resources"].as_array().unwrap().iter().find(|r|r["regionObjectId"]==region).unwrap();let version=resource["resourceVersion"].as_str().unwrap();
  let root=cache_root(&path).unwrap();let envelope=cached_metadata(&db,"CN",region,2024,version).unwrap().unwrap();
  let file=root.join("annual").join(format!("{}.json.gz",envelope["metadata"]["artifactSha256"].as_str().unwrap()));assert!(file.is_file(),"do not materialize any data into the original cache");
  let requests=["ghi_w_m2","dni_w_m2","dhi_w_m2"].iter().flat_map(|field|(1..=12).map(move|month|MonthRequest{month,field:(*field).into()})).collect::<Vec<_>>();
  let start=std::time::Instant::now();let expected=requests.iter().map(|q|legacy_read_month(&db,&root,"CN",region,2024,version,q.month,&q.field)).collect::<Vec<_>>();let old_ms=start.elapsed().as_secs_f64()*1000.;
  let start=std::time::Instant::now();let actual=read_months(&db,&root,"CN",region,2024,version,&requests).unwrap();let new_ms=start.elapsed().as_secs_f64()*1000.;
  assert_eq!(actual,expected);assert!(actual.iter().all(Result::is_ok));
  let before=serde_json::to_vec(&manifest).unwrap();let after=serde_json::to_vec(&distribution_view(manifest)).unwrap();
  eprintln!("HEBEI_READONLY requests=36 old_ms={old_ms:.3} batch_ms={new_ms:.3} output_sha256={} directory_bytes_before={} directory_bytes_after={}",sha(&serde_json::to_vec(&actual).unwrap()),before.len(),after.len());
 }
 pub(crate) fn fujian_sources()->(Value,Value,Vec<u8>){
  let old:Value=serde_json::from_str(include_str!("../tests/fixtures/fujian-pre035-cache-envelope.json")).unwrap();
  let base=Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/weather/CN");
  let manifest:Value=serde_json::from_slice(&fs::read(base.join("manifest.json")).unwrap()).unwrap();
  let id="15a20fec-6fa0-51f6-9661-f60ea428eab4";
  let row=manifest["baseResources"].as_array().unwrap().iter().find(|r|r["regionObjectId"]==id).unwrap();
  let hash=row["artifactSha256"].as_str().unwrap();
  let fresh=json!({"metadata":row,"canonicalMetadataJson":manifest["baseMetadataCanonicalJson"][id],"artifactByteLength":manifest["artifactByteLengths"][hash]});
  let bytes=fs::read(base.join("annual").join(format!("{hash}.json.gz"))).unwrap();
  assert_eq!(validate_metadata(&old).unwrap_err(),"WEATHER_METADATA_IDENTITY_MISMATCH");
  assert_eq!(validate_metadata(&fresh).unwrap().resource_version,"d98cbaaa50962754ff30640765134b8d60bb55442b0db0a08e8800de5a695136");
  (old,fresh,bytes)
 }
 fn cache_recovery_fixture()->(Connection,PathBuf,Value,Value,Vec<u8>,ResourceReference){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let root=std::env::temp_dir().join(format!("yhc-cache-recovery-{}",uuid::Uuid::new_v4()));
  let(fresh,bytes)=fixture(-3.0);let reference=validate_metadata(&fresh).unwrap();let mut old=fresh.clone();old["metadata"]["summary"]["temp_c"]["quality"]=json!("OLD_CACHE");
  db.execute("INSERT INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![reference.country_code,reference.region_object_id,reference.source_year,reference.resource_version,reference.artifact_sha256,old.to_string(),old["canonicalMetadataJson"].as_str()]).unwrap();
  db.execute_batch("CREATE TABLE protected_fixture(value TEXT);INSERT INTO protected_fixture VALUES('old-project/personal/WIND1/PV1/STORAGE4');").unwrap();
  (db,root,old,fresh,bytes,reference)
 }
 #[test] fn weather_cache_recovery_rejects_bad_source_identity_bytes_proof_and_structure(){
  let(mut db,root,old,fresh,bytes,r)=cache_recovery_fixture();let before:String=db.query_row("SELECT metadata_json FROM weather_resource_cache",[],|q|q.get(0)).unwrap();
  let mut variants=Vec::new();
  for(key,value)in [("countryCode",json!("VN")),("regionObjectId",json!("00000000-0000-4000-8000-000000000099")),("year",json!(2023)),("resourceVersion",json!("0".repeat(64))),("artifactSha256",json!("1".repeat(64))),("proofHashes",json!([]))]{let mut bad=fresh.clone();bad["metadata"][key]=value;variants.push(bad);}
  let mut bad=fresh.clone();bad["canonicalMetadataJson"]=json!("{}");bad["metadata"]["resourceVersion"]=json!(sha(b"{}"));variants.push(bad);
  let mut bad=fresh.clone();bad["artifactByteLength"]=json!(bytes.len()+1);variants.push(bad);
  for bad in variants{assert!(recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&bad,&bytes,||Ok(())).is_err());}
  let mut corrupt=bytes.clone();corrupt[0]^=1;assert!(recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&fresh,&corrupt,||Ok(())).is_err());
  // Even a self-consistent replacement canonical/version and gzip cannot change the pinned version.
  let mut decoded=String::new();flate2::read::GzDecoder::new(bytes.as_slice()).read_to_string(&mut decoded).unwrap();let mut annual:Value=serde_json::from_str(&decoded).unwrap();annual["proofHashes"]=json!([]);
  let mut zipped=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());zipped.write_all(annual.to_string().as_bytes()).unwrap();let modified=zipped.finish().unwrap();let mut bad=fresh.clone();bad["artifactByteLength"]=json!(modified.len());bad["metadata"]["artifactSha256"]=json!(sha(&modified));assert!(recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&bad,&modified,||Ok(())).is_err());
  // Annual proof and schema checks remain strict, independent of recovery's source selection.
  for(key,value)in [("proofHashes",json!([])),("schemaVersion",json!(2)),("values",json!({}))]{let mut changed:Value=serde_json::from_str(&decoded).unwrap();changed[key]=value;let mut zip=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());zip.write_all(changed.to_string().as_bytes()).unwrap();let changed_bytes=zip.finish().unwrap();let mut trusted=fresh.clone();trusted["metadata"]["artifactSha256"]=json!(sha(&changed_bytes));let mut body=trusted["metadata"].clone();body.as_object_mut().unwrap().remove("resourceVersion");let canonical=body.to_string();trusted["metadata"]["resourceVersion"]=json!(sha(canonical.as_bytes()));trusted["canonicalMetadataJson"]=json!(canonical);trusted["artifactByteLength"]=json!(changed_bytes.len());assert!(validate_annual(&changed_bytes,&trusted).is_err());}
  assert_eq!(db.query_row("SELECT metadata_json FROM weather_resource_cache",[],|q|q.get::<_,String>(0)).unwrap(),before);assert!(!root.exists());
 }
 #[test] fn weather_cache_recovery_rolls_back_sql_auth_and_target_changes_preserving_history(){
  let(mut db,root,old,fresh,bytes,r)=cache_recovery_fixture();let(historical,historical_bytes)=fixture(-4.0);install(&mut db,&root,&historical,&historical_bytes).unwrap();
  let before=old.to_string();let attempt=|db:&mut Connection,auth:&dyn Fn()->Result<(),String>|recover_metadata(db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&old,&fresh,&bytes,auth);
  db.execute_batch("CREATE TRIGGER fail_recovery AFTER UPDATE ON weather_resource_cache BEGIN SELECT RAISE(ABORT,'deliberate late failure');END;").unwrap();assert_eq!(attempt(&mut db,&||Ok(())).unwrap_err(),"WEATHER_CACHE_TRANSACTION_FAILED");
  assert!(!root.join("annual").join(format!("{}.json.gz",r.artifact_sha256)).exists());assert_eq!(cached_metadata(&db,"CN",&r.region_object_id,2024,&r.resource_version).unwrap().unwrap().to_string(),before);
  db.execute_batch("DROP TRIGGER fail_recovery;").unwrap();
  let calls=std::cell::Cell::new(0);assert_eq!(attempt(&mut db,&||{calls.set(calls.get()+1);if calls.get()>1{Err("LOOPBACK_STALE_OPERATION".into())}else{Ok(())}}).unwrap_err(),"LOOPBACK_STALE_OPERATION");assert!(!root.join("annual").join(format!("{}.json.gz",r.artifact_sha256)).exists());
  assert_eq!(attempt(&mut db,&||Err("WEATHER_AUTHORIZATION_EXPIRED".into())).unwrap_err(),"WEATHER_AUTHORIZATION_EXPIRED");
  let mut stale=old.clone();stale["metadata"]["summary"]["temp_c"]["quality"]=json!("OTHER");assert_eq!(recover_metadata(&mut db,&root,"CN",&r.region_object_id,2024,&r.resource_version,&stale,&fresh,&bytes,||Ok(())).unwrap_err(),"WEATHER_CACHE_TARGET_CHANGED");
  // A corrupt existing annual block is not silently overwritten by a metadata refresh.
  fs::write(root.join("annual").join(format!("{}.json.gz",r.artifact_sha256)),b"corrupt").unwrap();assert_eq!(attempt(&mut db,&||Ok(())).unwrap_err(),"WEATHER_HASH_MISMATCH");assert_eq!(fs::read(root.join("annual").join(format!("{}.json.gz",r.artifact_sha256))).unwrap(),b"corrupt");
  assert_eq!(cached_metadata(&db,"CN",&r.region_object_id,2024,&r.resource_version).unwrap().unwrap(),old);
  assert_eq!(cached_metadata(&db,"CN",&r.region_object_id,2024,historical["metadata"]["resourceVersion"].as_str().unwrap()).unwrap().unwrap(),historical);
  assert_eq!(db.query_row("SELECT value FROM protected_fixture",[],|q|q.get::<_,String>(0)).unwrap(),"old-project/personal/WIND1/PV1/STORAGE4");fs::remove_dir_all(root).unwrap();
 }
 #[test] fn weather_cache_recovery_embedded_source_is_independent_exact_and_preferred_locally(){
  let(old,fresh,bytes)=fujian_sources();let base=Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/weather/CN/manifest.json");let manifest=fs::read(base).unwrap();let hash="004da2f9dfec3fe07a073f9d4160fbeb6121cf3ffe2f7b9e8424b3866fd11a42";let id="15a20fec-6fa0-51f6-9661-f60ea428eab4";let version="d98cbaaa50962754ff30640765134b8d60bb55442b0db0a08e8800de5a695136";
  let source=source_from_bundle(&manifest,&[(hash,bytes.as_slice())],"CN",id,2024,version).unwrap().unwrap();assert_eq!(source.0,fresh);assert_ne!(source.0,old);
  for(country,region,year,version)in [("VN",id,2024,version),("CN","00000000-0000-4000-8000-000000000099",2024,version),("CN",id,2023,version),("CN",id,2024,"0000000000000000000000000000000000000000000000000000000000000000")]{assert!(source_from_bundle(&manifest,&[(hash,bytes.as_slice())],country,region,year,version).unwrap().is_none());}
  let mut corrupt=bytes.clone();corrupt[0]^=1;assert!(source_from_bundle(&manifest,&[(hash,corrupt.as_slice())],"CN",id,2024,version).is_err());assert!(source_from_bundle(&manifest,&[],"CN",id,2024,version).is_err());
 }
 #[test] fn weather_annual_recovery_keeps_exact_version_and_quarantines_only_the_corrupt_target(){
  let root=tempfile::tempdir().unwrap();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(old,bytes)=fixture(-3.0);let reference=install(&mut db,root.path(),&old,&bytes).unwrap();
  let(newer,new_bytes)=fixture(-4.0);let next=install(&mut db,root.path(),&newer,&new_bytes).unwrap();
  let target=root.path().join("annual").join(format!("{}.json.gz",reference.artifact_sha256));
  let other=root.path().join("annual").join(format!("{}.json.gz",next.artifact_sha256));
  fs::write(&target,b"corrupt synthetic cache").unwrap();
  recover_annual(&mut db,root.path(),&old,&bytes,||Ok(())).unwrap();
  assert_eq!(fs::read(&target).unwrap(),bytes);assert_eq!(fs::read(&other).unwrap(),new_bytes);
  assert_eq!(cached_metadata(&db,"CN",&reference.region_object_id,2024,&reference.resource_version).unwrap().unwrap(),old);
  assert_eq!(read_month(&db,root.path(),"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap()["values"][0],-3.0);
  let count=fs::read_dir(root.path().join("annual")).unwrap().count();assert_eq!(count,3);
  recover_annual(&mut db,root.path(),&old,&bytes,||Ok(())).unwrap();assert_eq!(fs::read_dir(root.path().join("annual")).unwrap().count(),count);
 }
 #[test] fn weather_annual_recovery_refuses_newer_bytes_revoked_access_and_changed_metadata(){
  let root=tempfile::tempdir().unwrap();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(old,bytes)=fixture(-3.0);let reference=install(&mut db,root.path(),&old,&bytes).unwrap();let(_,new_bytes)=fixture(-4.0);
  let target=root.path().join("annual").join(format!("{}.json.gz",reference.artifact_sha256));fs::write(&target,b"bad").unwrap();
  assert!(recover_annual(&mut db,root.path(),&old,&new_bytes,||Ok(())).is_err());
  assert_eq!(recover_annual(&mut db,root.path(),&old,&bytes,||Err("AUTHORIZATION_EXPIRED".into())).unwrap_err(),"AUTHORIZATION_EXPIRED");
  assert_eq!(fs::read(&target).unwrap(),b"bad");assert_eq!(fs::read_dir(root.path().join("annual")).unwrap().count(),1);
  db.execute("UPDATE weather_resource_cache SET metadata_json='{}'",[]).unwrap();
  assert_eq!(recover_annual(&mut db,root.path(),&old,&bytes,||Ok(())).unwrap_err(),"WEATHER_CACHE_TARGET_CHANGED");assert_eq!(fs::read(&target).unwrap(),b"bad");
 }
 #[test]fn weather_annual_recovery_never_moves_a_directory_or_replaces_a_last_moment_correct_file(){
  use std::cell::{Cell,RefCell};
  for scenario in ["directory","missing","corrupt"]{
   let root=tempfile::tempdir().unwrap();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let(meta,bytes)=fixture(-3.0);let reference=install(&mut db,root.path(),&meta,&bytes).unwrap();
   let destination=root.path().join("annual").join(format!("{}.json.gz",reference.artifact_sha256));fs::remove_file(&destination).unwrap();
   if scenario=="directory"{
    fs::create_dir(&destination).unwrap();fs::write(destination.join("sentinel"),b"keep directory").unwrap();
    assert_eq!(recover_annual(&mut db,root.path(),&meta,&bytes,||Ok(())).unwrap_err(),"WEATHER_CACHE_TARGET_CHANGED");
    assert_eq!(fs::read(destination.join("sentinel")).unwrap(),b"keep directory");assert_eq!(fs::read_dir(root.path().join("annual")).unwrap().count(),1);continue;
   }
   if scenario=="corrupt"{fs::write(&destination,b"bad").unwrap();}
   let calls=Cell::new(0);let modified=RefCell::new(None);
   recover_annual(&mut db,root.path(),&meta,&bytes,||{
    calls.set(calls.get()+1);if calls.get()==4{
     fs::write(&destination,&bytes).unwrap();let time=std::time::UNIX_EPOCH+std::time::Duration::from_secs(86400);
     fs::OpenOptions::new().write(true).open(&destination).unwrap().set_modified(time).unwrap();*modified.borrow_mut()=Some(fs::metadata(&destination).unwrap().modified().unwrap());
    }Ok(())
   }).unwrap();assert_eq!(calls.get(),4);assert_eq!(fs::read(&destination).unwrap(),bytes);assert_eq!(fs::metadata(&destination).unwrap().modified().unwrap(),modified.borrow().unwrap());
  }
 }
 #[test]fn weather_annual_recovery_rejects_broken_local_candidates_without_preventing_exact_online_recovery(){
  let(meta,bytes)=fixture(-3.0);let(newer,new_bytes)=fixture(-4.0);
  for bad in [Err("WEATHER_RESOURCE_NOT_CACHED".into()),Ok(Some((meta.clone(),b"bad".to_vec()))),Ok(Some((newer,new_bytes)))]{
   assert!(trusted_annual_source(&meta,[bad,Ok(None)]).is_none());
  }
  assert_eq!(trusted_annual_source(&meta,[Err("WEATHER_HASH_MISMATCH".into()),Ok(Some((meta.clone(),bytes.clone())))]),Some((meta,bytes)));
 }
 #[test] fn weather_native_rejects_corrupt_hash_and_preserves_zero_missing_and_negative(){
  let fixture=json!({"countryCode":"CN","regionObjectId":"00000000-0000-4000-8000-000000000001","year":2024,"level":"COUNTY","artifactSha256":"b".repeat(64)});
  assert!(validate_metadata(&json!({"metadata":fixture,"canonicalMetadataJson":"{}","artifactByteLength":1})).is_err());
  assert_eq!(month_range(2024,2).unwrap(),(31*24,60*24));
  assert_eq!(month_range(2024,12).unwrap(),(335*24,366*24));
  assert!(month_range(2024,13).is_err());
 }
 pub(crate) fn fixture(first:f64)->(Value,Vec<u8>){
  let mut values=serde_json::Map::new();let mut coverage=serde_json::Map::new();let mut units=serde_json::Map::new();
  for (field,unit) in FIELDS.iter().zip(UNITS){let mut field_values=vec![Value::Null;8784];field_values[0]=json!(if *field=="temp_c"{first}else{0.0});field_values[1]=json!(0);values.insert((*field).into(),json!(field_values));coverage.insert((*field).into(),json!([[2,1,1,1,1],[8782,0,1,0,1]]));units.insert((*field).into(),json!(unit));}
  let annual=json!({"schemaVersion":1,"locationKey":"00000000-0000-4000-8000-000000000001","level":"COUNTY","year":2024,"timeStandard":"BJT","hourLabelConvention":"START_0_23","units":units,"proofHashes":["a".repeat(64)],"leafKeys":[],"values":values,"coverage":coverage});
  let mut gzip=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());gzip.write_all(annual.to_string().as_bytes()).unwrap();let bytes=gzip.finish().unwrap();
  let mut row=json!({"countryCode":"CN","regionObjectId":annual["locationKey"],"year":2024,"level":"COUNTY","artifactSha256":sha(&bytes),"proofHashes":annual["proofHashes"],"summary":{"temp_c":{"quality":"WARNING"}}});let canonical=row.to_string();row["resourceVersion"]=json!(sha(canonical.as_bytes()));
  (json!({"metadata":row,"canonicalMetadataJson":canonical,"artifactByteLength":bytes.len()}),bytes)
 }
 #[test] fn weather_atomic_cache_keeps_exact_old_version_and_month_values(){
  let root=std::env::temp_dir().join(format!("yhc-weather-native-test-{}",uuid::Uuid::new_v4()));let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let (envelope,bytes)=fixture(-3.0);let mut corrupt=bytes.clone();corrupt[0]^=1;
  assert!(install(&mut db,&root,&envelope,&corrupt).is_err());assert!(!root.exists());assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  let reference=install(&mut db,&root,&envelope,&bytes).unwrap();let jan=read_month(&db,&root,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap();assert_eq!(jan["values"][0],json!(-3.0));assert_eq!(jan["values"][1],json!(0));assert!(jan["values"][2].is_null());assert_eq!(jan["coverage"][2],json!([0,1,0,1]));
  assert_eq!(read_month(&db,&root,"CN",&reference.region_object_id,2024,&reference.resource_version,2,"temp_c").unwrap()["values"].as_array().unwrap().len(),696);
  let (newer,new_bytes)=fixture(-4.0);install(&mut db,&root,&newer,&new_bytes).unwrap();assert_ne!(newer["metadata"]["resourceVersion"],reference.resource_version);
  assert_eq!(read_month(&db,&root,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap()["values"][0],json!(-3.0));assert!(cached_metadata(&db,"VN",&reference.region_object_id,2024,&reference.resource_version).unwrap().is_none());
  assert_eq!(std::fs::read_dir(root.join("annual")).unwrap().count(),2);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn weather_seat_metadata_preserves_old_exact_cache_and_target_annual_on_reopen(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("test.sqlite3");let cache=root.path().join("weather");
  let(mut old,county_bytes)=fixture(-3.0);let mut annual:Value=serde_json::from_slice(&{
   let mut decoded=Vec::new();flate2::read::GzDecoder::new(county_bytes.as_slice()).read_to_end(&mut decoded).unwrap();decoded}).unwrap();
  annual["level"]=json!("PROVINCE");let mut gzip=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());gzip.write_all(annual.to_string().as_bytes()).unwrap();let bytes=gzip.finish().unwrap();
  old["metadata"]["level"]=json!("PROVINCE");old["metadata"]["artifactSha256"]=json!(sha(&bytes));old["artifactByteLength"]=json!(bytes.len());
  fn seal(v:&mut Value){v["metadata"].as_object_mut().unwrap().remove("resourceVersion");let canonical=v["metadata"].to_string();v["metadata"]["resourceVersion"]=json!(sha(canonical.as_bytes()));v["canonicalMetadataJson"]=json!(canonical);}
  seal(&mut old);let mut fresh=old.clone();fresh["metadata"]["coordinates"]=json!([23.131348,113.261734]);fresh["metadata"]["pvReferenceTilt"]=json!({"status":"AVAILABLE","methodVersion":"GOVERNMENT_SEAT_PUBLISHED_REFERENCE_V1","sourceArtifactSha256":"c".repeat(64),"tiltDeg":"20.85"});seal(&mut fresh);
  let mut db=Connection::open(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let first=install(&mut db,&cache,&old,&bytes).unwrap();let next=install(&mut db,&cache,&fresh,&bytes).unwrap();assert_ne!(first.resource_version,next.resource_version);assert_eq!(first.artifact_sha256,next.artifact_sha256);drop(db);
  let mut db=Connection::open(&path).unwrap();assert_eq!(cached_metadata(&db,"CN",&first.region_object_id,2024,&first.resource_version).unwrap().unwrap(),old);
  assert_eq!(cached_metadata(&db,"CN",&next.region_object_id,2024,&next.resource_version).unwrap().unwrap(),fresh);
  let mut bad=fresh.clone();bad["metadata"]["pvReferenceTilt"]["tiltDeg"]=json!("22.00");assert!(install(&mut db,&cache,&bad,&bytes).is_err());
  assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache",[],|r|r.get::<_,i64>(0)).unwrap(),2);
  assert_eq!(read_month(&db,&cache,"CN",&next.region_object_id,2024,&next.resource_version,1,"temp_c").unwrap()["values"][0],json!(-3.0));
 }
 #[test] #[ignore = "explicit read-only published government-seat artifact fixture"]
 fn weather_published_government_seat_copies_reopen_offline(){
  assert_published_weather_fixture_reopens(true);
 }
 #[test] #[ignore = "explicit read-only restored province/city average artifact fixture"]
 fn weather_restored_province_city_averages_reopen_offline(){
  assert_published_weather_fixture_reopens(false);
 }
 fn assert_published_weather_fixture_reopens(seat_only:bool){
  let fixture=PathBuf::from(std::env::var("YHC_GOVERNMENT_SEAT_FIXTURE").expect("explicit fixture path required"));
  let revision:u64=std::env::var("YHC_GOVERNMENT_SEAT_REVISION").expect("explicit expected revision required").parse().unwrap();
  let expected_count:usize=std::env::var("YHC_GOVERNMENT_SEAT_COUNT").expect("explicit expected copy count required").parse().unwrap();
  let manifest:Value=serde_json::from_slice(&fs::read(fixture.join("distribution.json")).unwrap()).unwrap();
  let rows:Vec<_>=manifest["baseResources"].as_array().unwrap().iter().filter(|r|!seat_only||r.get("governmentSeatSource").is_some()).collect();
  if !seat_only{assert!(rows.iter().all(|r|r.get("governmentSeatSource").is_none()));}
  assert_eq!(rows.len(),expected_count);assert_eq!(manifest["revision"],revision);
  let root=tempfile::tempdir().unwrap();let path=root.path().join("test.sqlite3");let cache=root.path().join("weather");
  let mut db=Connection::open(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  for row in &rows{
   let id=row["regionObjectId"].as_str().unwrap();let envelope:Value=serde_json::from_slice(&fs::read(fixture.join("metadata").join(format!("{id}.json"))).unwrap()).unwrap();
   assert_eq!(&envelope["metadata"],*row);
   let bytes=fs::read(fixture.join("annual").join(format!("{}.json.gz",row["artifactSha256"].as_str().unwrap()))).unwrap();
   let annual=validate_annual(&bytes,&envelope).unwrap();assert_eq!(annual["locationKey"],row["regionObjectId"]);assert_eq!(annual["level"],row["level"]);
   install(&mut db,&cache,&envelope,&bytes).unwrap();
   // All published averages must cache/reopen. Only resources with an existing
   // published geometry are eligible for the additional PV boundary assertion.
   // Special administrative projections retain their original missing geometry.
   if seat_only||row["pvReferenceTilt"]["status"]=="AVAILABLE"{
   let tilt=&row["pvReferenceTilt"];let mut geometry=serde_json::Map::new();
   for(field,key)in [("tiltDeg","tiltDeg"),("azimuthDeg","azimuthDeg"),("groundAlbedoRatio","albedo"),("referenceYear","referenceYear"),("sourceArtifactSha256","sourceArtifactSha256"),("methodVersion","methodVersion")]{geometry.insert(field.into(),tilt[key].clone());}
   let mut request=json!({"operation":"PV_FORMAL_FIRST_YEAR_V1","payload":{"contractVersion":"1.5.0","context":{"countryCode":"CN"},"radiation":{"reference":validate_metadata(&envelope).unwrap(),"latitudeDeg":row["coordinates"][0],"longitudeDeg":row["coordinates"][1]},"projection":{"geometryReference":geometry}}});
   crate::formal_runtime::bind_published_geometry(&db,&mut request).expect("published copy must satisfy the unchanged PV geometry boundary");
   }
  }
  save_distribution(&db,&manifest).unwrap();drop(db);
  // This reopen uses only SQLite and the downloaded exact annual files, with no network.
  let db=Connection::open(&path).unwrap();
  assert_eq!(distribution_for_month(&db,"CN",2024,"2026-11").unwrap().unwrap()["revision"],revision);
  for row in &rows{
   let id=row["regionObjectId"].as_str().unwrap();let version=row["resourceVersion"].as_str().unwrap();
   let envelope=cached_metadata(&db,"CN",id,2024,version).unwrap().unwrap();assert_eq!(&envelope["metadata"],*row);
   let bytes=fs::read(fixture.join("annual").join(format!("{}.json.gz",row["artifactSha256"].as_str().unwrap()))).unwrap();let annual=validate_annual(&bytes,&envelope).unwrap();
   for field in FIELDS{
    let month=read_month(&db,&cache,"CN",id,2024,version,1,field).unwrap();
    assert_eq!(month["values"].as_array().unwrap(),&annual["values"][field].as_array().unwrap()[..744]);
   }
  }
 }
 #[test] fn weather_network_fallback_never_accepts_formal_rejection(){
  assert!(network_failure("WEATHER_NETWORK_UNAVAILABLE"));
  for code in ["WEATHER_HTTP_401","WEATHER_HTTP_403","WEATHER_HTTP_404","WEATHER_HTTP_409","WEATHER_HASH_MISMATCH"] {assert!(!network_failure(code));}
 }
}

mod bundled {include!(concat!(env!("OUT_DIR"),"/weather_bundle.rs"));}
pub fn install_embedded(db:&mut Connection,_root:&Path,country:&str)->Result<(),String>{
 if country!="CN"||bundled::WEATHER_CN_MANIFEST.is_empty(){return Ok(());}
 let manifest:Value=serde_json::from_slice(bundled::WEATHER_CN_MANIFEST).map_err(|_|"WEATHER_MANIFEST_INVALID")?;
 let mut entries=Vec::new();
 for row in manifest["baseResources"].as_array().ok_or("WEATHER_MANIFEST_INVALID")?{
  let id=row["regionObjectId"].as_str().ok_or("WEATHER_REGION_INVALID")?;let hash=digest(&row["artifactSha256"])?;
  let envelope=json!({"metadata":row,"canonicalMetadataJson":manifest["baseMetadataCanonicalJson"][id],"artifactByteLength":manifest["artifactByteLengths"][&hash]});let reference=validate_metadata(&envelope)?;
  if reference.country_code!=country||!matches!(row["level"].as_str(),Some("PROVINCE"|"CITY")){return Err("WEATHER_BUNDLE_SCOPE_INVALID".into());}
  // build.rs verifies all immutable embedded hashes. Index now; materialize and
  // validate one complete annual block on first authorized read, retaining it for pins.
  if !bundled::WEATHER_CN_ASSETS.iter().any(|(h,_)|*h==hash){return Err("WEATHER_BUNDLE_UNAVAILABLE".into());}
  entries.push((reference,envelope));
 }
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 for(reference,envelope) in entries{tx.execute("INSERT OR IGNORE INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![reference.country_code,reference.region_object_id,reference.source_year,reference.resource_version,reference.artifact_sha256,envelope.to_string(),envelope["canonicalMetadataJson"].as_str()]).map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;}
 tx.commit().map_err(|_|"WEATHER_CACHE_TRANSACTION_FAILED")?;
 if distribution_for_month(db,country,2024,manifest["relationBusinessMonth"].as_str().ok_or("WEATHER_MANIFEST_INVALID")?)?.is_none(){save_distribution(db,&manifest)?;}Ok(())
}
