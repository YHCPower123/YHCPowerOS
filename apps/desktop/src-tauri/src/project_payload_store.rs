//! Physical-only immutable content store. No business record or current source
//! is selected here. Callers retain Repository transactions and qualifications.
use base64::{Engine as _,engine::general_purpose::STANDARD};
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::Value;
use crate::project_archive_codec::{self as codec,Block,SharedEncoded,PreparedSharedSave};
const LIMIT:usize=256*1024*1024;
fn bad()->String{"PROJECT_ARCHIVE_CORRUPT".into()}

pub(crate) fn load_block(db:&Connection,id:&str)->Result<Option<Block>,String>{
 if !crate::portable::valid_hash(id){return Err(bad());}
 let row:Option<(String,i64,Vec<u8>,String)>=db.query_row("SELECT encoding,decoded_bytes,payload,payload_sha256 FROM project_payload_block WHERE block_id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(|e|e.to_string())?;
 row.map(|(encoding,length,bytes,sha)|{if length<0||length as usize>LIMIT||bytes.len()>LIMIT||crate::portable::digest(&bytes)!=sha{return Err(bad());}Ok(Block{encoding,decoded_bytes:length as usize,data:bytes.into()})}).transpose()
}
/// Stored hashes of every block of a shared manifest, each compared with its bytes.
pub(crate) fn stored_block_hashes(db:&Connection,raw:&str)->Result<Vec<String>,String>{
 let mut query=db.prepare_cached("SELECT encoding,decoded_bytes,payload,payload_sha256 FROM project_payload_block WHERE block_id=?1").map_err(|e|e.to_string())?;
 codec::shared_block_ids(raw)?.iter().map(|id|{
  let (encoding,length,sha,actual):(String,i64,String,String)=query.query_row([id],|r|Ok((r.get(0)?,r.get(1)?,r.get(3)?,crate::portable::digest(r.get_ref(2)?.as_blob()?)))).optional().map_err(|e|e.to_string())?.ok_or_else(bad)?;
  if actual!=sha{return Err(bad());}Ok(format!("{encoding}:{length}:{sha}"))
 }).collect()
}
pub(crate) fn install(db:&Connection,encoded:&SharedEncoded)->Result<(),String>{
 let clock=std::time::Instant::now();let mut reused=0usize;let mut added=0usize;let mut bytes_total=0usize;
 let mut insert=db.prepare_cached("INSERT OR IGNORE INTO project_payload_block(block_id,encoding,decoded_bytes,payload,payload_sha256) VALUES(?1,?2,?3,?4,?5)").map_err(|e|e.to_string())?;
 for(id,block)in &encoded.blocks{
  // A caller cannot install a different value under a valid-looking block ID.
  let fallback;
  let (bytes,expected_sha)=if let Some(stored)=encoded.verified_storage(id,block){stored}else{
   codec::block_bytes(id,block)?;fallback=crate::portable::digest(&block.data);(&*block.data,fallback.as_str())
  };
   bytes_total+=bytes.len();
  // Existing immutable data is read and compared in its stored representation.
  // Do not issue INSERT OR IGNORE again for every edit.
  let matches:Option<bool>=db.query_row("SELECT encoding,decoded_bytes,payload,payload_sha256 FROM project_payload_block WHERE block_id=?1",[id],|r|{
   let kind:String=r.get(0)?;let size:i64=r.get(1)?;let current:Vec<u8>=r.get(2)?;let sha:String=r.get(3)?;
   Ok(kind==block.encoding&&size==block.decoded_bytes as i64&&current==bytes&&sha==expected_sha)
  }).optional().map_err(|e|e.to_string())?;
  match matches{
    Some(true)=>{reused+=1;},Some(false)=>return Err(bad()),
   None=>{insert.execute(params![id,block.encoding,block.decoded_bytes as i64,bytes,expected_sha]).map_err(|e|e.to_string())?;
     added+=1;
    let current=load_block(db,id)?.ok_or_else(bad)?;
    if current.encoding!=block.encoding||current.decoded_bytes!=block.decoded_bytes||current.data!=block.data{return Err(bad());}
   }
  }
 }crate::coupled_resident::trace_timing("archive_save",0,"install_blocks",serde_json::json!({"reusedBlocks":reused,"addedBlocks":added,"compressedBytesCompared":bytes_total,"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok(())
}
pub(crate) fn prepare_data(db:&Connection,value:&Value)->Result<SharedEncoded,String>{codec::encode_shared(value,None,&|id|load_block(db,id))}
pub(crate) fn prepare_draft(db:&Connection,value:&Value,input_fingerprint:&str)->Result<SharedEncoded,String>{
 if !crate::portable::valid_hash(input_fingerprint){return Err(bad());}
 codec::encode_shared(value,Some(serde_json::json!({"kind":"PROJECT_INPUT_BINDING_V1","inputFingerprint":input_fingerprint,"summary":summary(value)})),&|id|load_block(db,id))
}
pub(crate) fn prepare_archive(db:&Connection,value:Value,projection:Option<Value>)->Result<PreparedSharedSave,String>{codec::prepare_shared_save(value,None,projection,&|id|load_block(db,id))}
pub(crate) fn prepare_archive_records(db:&Connection,value:Value,records:&std::collections::BTreeMap<String,std::sync::Arc<Value>>,projection:Option<Value>)->Result<PreparedSharedSave,String>{codec::prepare_shared_save(value,Some(records),projection,&|id|load_block(db,id))}
pub(crate) fn qualify_stored_reuse(db:&Connection,raw:&str)->Result<Option<SharedEncoded>,String>{codec::qualify_shared_reuse(raw,&|id|load_block(db,id))}
pub(crate) fn decode(db:&Connection,raw:&str)->Result<Value,String>{if codec::is_shared(raw){codec::decode_shared(raw,&|id|load_block(db,id))}else{codec::decode(raw)}}
pub(crate) fn path(db:&Connection,raw:&str,path:&str)->Result<Option<Value>,String>{if codec::is_shared(raw){codec::read_shared_path(raw,path,&|id|load_block(db,id))}else{Ok(codec::decode(raw)?.pointer(path).cloned())}}
pub(crate) fn projection(raw:&str)->Result<Option<Value>,String>{if codec::is_shared(raw){codec::shared_projection(raw)}else{codec::read_projection(raw)}}
pub(crate) fn logical_sha(raw:&str)->Result<String,String>{if codec::is_shared(raw){
 if let Some(view)=codec::shared_projection(raw)?{if view["kind"]=="PROJECT_INPUT_BINDING_V1"{if view.as_object().is_none_or(|o|o.len()!=3||!o.contains_key("summary"))||view["inputFingerprint"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err(bad());}return Ok(view["inputFingerprint"].as_str().unwrap().into());}}
 codec::logical_sha(raw)
 }else{Ok(crate::portable::digest(raw.as_bytes()))}}

#[cfg(test)]
#[path="project_payload_store_tests.rs"]mod tests;

pub(crate) fn summary(content:&Value)->Value{
 let w=&content["couplingWorkspace"];let c=&w["input"]["common"];
 let mut head=serde_json::json!({"projectName":content["projectName"],"countryCode":content["countryCode"],"projectType":c["projectType"],"workspaceKind":if w.is_object(){"COUPLED"}else{"LEGACY"}});
 if w.is_object(){
  let regions=w["adopted"]["preparation"]["regions"].as_array();let labels=["provinceObjectId","cityObjectId","countyObjectId"].iter().filter_map(|k|c[*k].as_str()).filter_map(|id|regions.and_then(|a|a.iter().find(|r|r["regionObjectId"]==id)).and_then(|r|r["displayName"].as_str())).collect::<Vec<_>>();
  head["summary"]=serde_json::json!({"annualEnergyKwh":c["annualEnergyKwh"],"transformerKva":c["transformerCapacityKva"],"billing":if c["basicChargeMethod"]=="DEMAND"{"需量计费"}else{"容量计费"},"region":labels.join(" / "),"hasLoad":w["input"]["load"].is_object(),"hasBill":w["input"]["bill"]["months"].as_array().is_some_and(|a|a.iter().any(|m|!m["totalKwh"].is_null())),"models":w["input"]["models"]});
 }head
}
pub(crate) fn stored_summary(raw:&str)->Result<Value,String>{
 if codec::is_shared(raw){let view=codec::shared_projection(raw)?.ok_or_else(bad)?;if view["kind"]!="PROJECT_INPUT_BINDING_V1"||view.as_object().is_none_or(|o|o.len()!=3)||view["inputFingerprint"].as_str().is_none_or(|s|!crate::portable::valid_hash(s))||!view["summary"].is_object(){return Err(bad());}Ok(view["summary"].clone())}
 else{Ok(summary(&serde_json::from_str::<Value>(raw).map_err(|_|bad())?))}
}
/// Small, exact saved-draft hints for a human-confirmed material destination.
/// The caller must apply the same project access checks as the normal list.
/// SharedPathReader deliberately avoids loading hourly data or calculation archives.
pub(crate) fn read_material_hints(db:&Connection,project:&str,saved_at:&str)->Result<Option<Value>,String>{
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
 let row:Option<(i64,String)>=tx.query_row(
  "SELECT revision,draft_json FROM project_working_draft WHERE project_id=?1 AND saved_at=?2 AND NOT EXISTS(SELECT 1 FROM project_removal WHERE project_id=?1)",
  params![project,saved_at],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
 let Some((revision,raw))=row else{return Ok(None)};
 let lookup=|id:&str|load_block(&tx,id);
 let (reader,legacy)=if codec::is_shared(&raw){(Some(codec::SharedPathReader::new(&raw,&lookup)?),Value::Null)}else{(None,codec::decode(&raw)?)};
 let read=|path:&str|match &reader{Some(reader)=>reader.read(path),None=>Ok(legacy.pointer(path).cloned())};
 let address=read("/couplingWorkspace/editor/projectAddress")?.unwrap_or(Value::Null);
 let meter=read("/couplingWorkspace/input/common/meteringPoint")?.unwrap_or(Value::Null);
 let text=|v:&Value,limit:usize|v.as_str().filter(|s|!s.trim().is_empty()&&s.chars().count()<=limit).map(|s|Value::String(s.to_owned())).unwrap_or(Value::Null);
 let hints=serde_json::json!({"address":text(&address,2000),"meterName":text(&meter["name"],160),"meterNumber":text(&meter["number"],160),"revision":revision});
 drop(reader);tx.commit().map_err(|e|e.to_string())?;Ok(Some(hints))
}
pub(crate) fn list_summaries(db:&Connection)->Result<Value,String>{
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;let rows=crate::working_draft::list_local_projects(&tx)?;let mut result=Vec::new();
 let counts = {
  let mut statement = tx.prepare("SELECT project_id, COUNT(*) FROM project_proposal GROUP BY project_id").map_err(|e| e.to_string())?;
  let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))).map_err(|e| e.to_string())?;
  rows.collect::<rusqlite::Result<std::collections::HashMap<_, _>>>().map_err(|e| e.to_string())?
 };
  for row in rows{let raw:Option<(String,String)>=tx.query_row("SELECT draft_json,saved_at FROM project_working_draft WHERE project_id=?1",[&row.project_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;let mut v=serde_json::to_value(&row).map_err(|e|e.to_string())?;
   if let Some((raw,saved_at))=raw{v["savedAt"]=Value::from(saved_at);let head=stored_summary(&raw)?;if head["projectName"].is_string(){v["displayName"]=head["projectName"].clone();}if head["countryCode"].is_string(){v["countryCode"]=head["countryCode"].clone();}v["workspaceKind"]=head["workspaceKind"].clone();if let Some(summary)=head.get("summary"){v["summary"]=summary.clone();}}else{v["workspaceKind"]=Value::from("LEGACY");}
   v["proposalCount"] = Value::from(counts.get(&row.project_id).copied().unwrap_or(0));
  result.push(v);
 }tx.commit().map_err(|e|e.to_string())?;Ok(Value::Array(result))
}

/// Read only the saved data used in the library's coverage columns. No
/// calculation receipt, archive, or preparation of new sources is needed.
pub(crate) fn read_library_sources(db: &Connection, project: &str, saved_at: &str) -> Result<Option<Value>, String> {
    let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let raw: Option<String> = tx.query_row(
        "SELECT draft_json FROM project_working_draft WHERE project_id=?1 AND saved_at=?2
         AND NOT EXISTS (SELECT 1 FROM project_removal WHERE project_id=?1)",
        params![project, saved_at], |row| row.get(0),
    ).optional().map_err(|e| e.to_string())?;
    let Some(raw) = raw else { return Ok(None) };
    let head = stored_summary(&raw)?;
    if head["workspaceKind"] != "COUPLED" { return Ok(None) }

    let lookup = |id: &str| load_block(&tx, id);
    let (reader, legacy) = if codec::is_shared(&raw) {
        (Some(codec::SharedPathReader::new(&raw, &lookup)?), Value::Null)
    } else {
        (None, codec::decode(&raw)?)
    };
    let read = |key: &str| match &reader {
        Some(reader) => reader.read(key),
        None => Ok(legacy.pointer(key).cloned()),
    };
    let common = read("/couplingWorkspace/input/common")?.ok_or_else(bad)?;
    let bill = read("/couplingWorkspace/input/bill")?.ok_or_else(bad)?;
    let load = match read("/couplingWorkspace/input/load")? {
        Some(value) if !value.is_null() => value,
        _ => read("/couplingWorkspace/adopted/preparation/load")?.unwrap_or(Value::Null),
    };
    let result = serde_json::json!({
        "common": {"countryCode": head["countryCode"], "businessMonth": common["businessMonth"]},
        "bill": {"months": bill["months"], "loadPolicy": bill["loadPolicy"], "userEnergyEntered": bill["userEnergyEntered"]},
        "load": if load.is_null() { Value::Null } else {
            serde_json::json!({"origin": load["origin"], "timestamps": load["timestamps"], "series": {"load_kw": load["series"]["load_kw"]}})
        },
    });
    drop(reader);
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some(result))
}

fn first_view_models(value:&Value)->bool{
 value.as_array().is_some_and(|a|!a.is_empty()&&a.len()<=5&&a.iter().enumerate().all(|(i,m)|m.as_str().is_some_and(|c|["WIND","PV","STORAGE","CHARGING","DIESEL"].contains(&c))&&!a[..i].contains(m)))
}
pub(crate) fn open_head(db:&Connection,project:&str)->Result<Value,String>{
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
 let removed:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM project_removal WHERE project_id=?1)",[project],|r|r.get(0)).map_err(|e|e.to_string())?;if removed{return Err("PROJECT_REMOVED".into());}
 let row:Option<(i64,String,String)>=tx.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 let(revision,saved_at,raw)=row.ok_or("PROJECT_WORKSPACE_REQUIRED")?;let mut head=stored_summary(&raw)?;
 // Legacy drafts keep the explicit compatibility path; shared drafts use only their small binding.
 if !codec::is_shared(&raw){tx.commit().map_err(|e|e.to_string())?;return Ok(serde_json::json!({"kind":"PROJECT_OPEN_HEAD_V1","projectId":project,"revision":revision,"savedAt":saved_at,"head":head}));}
 // Display only, from this exact draft and transaction. Complete input ownership,
 // calculations and saved-record qualification still follow the original path.
 if first_view_models(&head["summary"]["models"]){if let Ok(Some(view))=opening_first_view(&tx,&raw,&head){head["firstView"]=view;}}
 let fingerprint=logical_sha(&raw)?;let saved=saved_display(&tx,project,revision,&fingerprint)?;
 let archived:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM project_coupling_archive a JOIN project_version v USING(project_version_id) WHERE v.project_id=?1)",[project],|r|r.get(0)).map_err(|e|e.to_string())?;tx.commit().map_err(|e|e.to_string())?;
 let mut value=serde_json::json!({"kind":"PROJECT_OPEN_DISPLAY_V2","projectId":project,"revision":revision,"savedAt":saved_at,"head":head,"inputFingerprint":fingerprint,"saved":saved});
 // An archive without a compact result needs its complete check. The caller can
 // ask for the checked input first instead of waiting for that.
 if archived&&saved.is_none(){value["inputFirst"]=true.into();}
 Ok(value)
}
/// The complete checked input of a project, without reading its saved results.
pub(crate) fn open_input(db:&Connection,project:&str)->Result<Value,String>{
 let checked=crate::working_draft::open_checked_working_draft(db,project)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 let content=serde_json::to_value(&checked.draft().content).map_err(|_|bad())?;if !content["couplingWorkspace"].is_object(){return Err("PROJECT_WORKSPACE_REQUIRED".into());}
 let (revision,saved_at)=(checked.draft().revision,&checked.draft().saved_at);
 Ok(serde_json::json!({"draft":{"projectId":project,"revision":revision,"savedAt":saved_at,"contentWire":wire_stored_draft(db,project,revision,&checked.header().body_sha256,&content)?}}))
}
fn opening_first_view(db:&Connection,raw:&str,head:&Value)->Result<Option<Value>,String>{
 let lookup=|id:&str|load_block(db,id);let reader=codec::SharedPathReader::new(raw,&lookup)?;
 let Some(mut common)=reader.read("/couplingWorkspace/input/common")? else{return Ok(None)};
 let Some(models)=reader.read("/couplingWorkspace/input/models")? else{return Ok(None)};
 let Some(bill)=reader.read("/couplingWorkspace/input/bill")? else{return Ok(None)};
 if !common.is_object()||!first_view_models(&models)||!bill.is_object()&& !bill.is_null(){return Ok(None);}
 common["projectName"]=head["projectName"].clone();common["countryCode"]=head["countryCode"].clone();
 let view=serde_json::json!({"common":common,"models":models,"bill":bill});
 if serde_json::to_vec(&view).map_err(|_|bad())?.len()>2*1024*1024{return Ok(None);}
 Ok(Some(view))
}
/// Lossless transport compression only. The same logical object is passed to
/// the original consumer decoder after bounded decompression.
pub(crate) fn wire_value(db:&Connection,value:&Value,kind:&str)->Result<Value,String>{
 if !matches!(kind,"PROJECT_CONTENT_WIRE_V1"|"PROJECT_PARTITION_WIRE_V1"){return Err(bad());}
 if kind=="PROJECT_PARTITION_WIRE_V1"{
  // This is a transient, authenticated page response, not a new stored archive.
  // Avoid reconstructing the storage block graph solely to send an owned value.
  let raw=serde_json::to_vec(value).map_err(|_|bad())?;if raw.is_empty()||raw.len()>LIMIT{return Err(bad());}
  let (compressed,sha)=std::thread::scope(|scope|{let sha=scope.spawn(||crate::portable::digest(&raw));(codec::deflate_sections(&raw),sha.join().unwrap_or_else(|e|std::panic::resume_unwind(e)))});let compressed=compressed?;
  let body=serde_json::to_string(&serde_json::json!({"format":"PROJECT_PARTITION_DEFLATE_V1","logicalBytes":raw.len(),"logicalSha256":sha,"data":STANDARD.encode(compressed)})).map_err(|_|bad())?;
  if body.len()>LIMIT{return Err(bad());}
  return Ok(serde_json::json!({"kind":kind,"sha256":crate::portable::digest(body.as_bytes()),"body":body}));
 }
 let encoded=prepare_data(db,value)?;let body=serde_json::to_string(&serde_json::json!({"manifest":encoded.manifest,"blocks":encoded.blocks})).map_err(|_|bad())?;
 Ok(serde_json::json!({"kind":kind,"sha256":crate::portable::digest(body.as_bytes()),"body":body}))
}

#[cfg(test)]
pub(crate) fn decode_wire_for_test(frame:&Value)->Result<Value,String>{
 use std::io::Read;
 let body=frame["body"].as_str().ok_or_else(bad)?;if crate::portable::digest(body.as_bytes())!=frame["sha256"]{return Err(bad());}
 let p:Value=serde_json::from_str(body).map_err(|_|bad())?;
 if p["format"]=="PROJECT_PARTITION_DEFLATE_V1"{
  let n=p["logicalBytes"].as_u64().filter(|n|*n>0&&*n<=LIMIT as u64).ok_or_else(bad)?;
  let bytes=STANDARD.decode(p["data"].as_str().ok_or_else(bad)?).map_err(|_|bad())?;let mut raw=Vec::new();
  flate2::read::DeflateDecoder::new(bytes.as_slice()).take(n+1).read_to_end(&mut raw).map_err(|_|bad())?;
  if raw.len()!=n as usize||crate::portable::digest(&raw)!=p["logicalSha256"]{return Err(bad());}return serde_json::from_slice(&raw).map_err(|_|bad());
 }
 let blocks:std::collections::BTreeMap<String,Block>=serde_json::from_value(p["blocks"].clone()).map_err(|_|bad())?;
 codec::decode_shared(p["manifest"].as_str().ok_or_else(bad)?,&|id|Ok(blocks.get(id).cloned()))
}

/// Display only: the immutable archive manifest is authenticated without opening
/// any fact blocks. It cannot create an input owner, read token or calculation.
fn saved_display(db:&Connection,project:&str,revision:i64,fingerprint:&str)->Result<Option<Value>,String>{
 let row:Option<(String,String,String)>=db.query_row("SELECT a.payload_json,a.payload_sha256,a.project_version_id FROM project_coupling_archive a JOIN project_version v ON v.project_version_id=a.project_version_id WHERE v.project_id=?1 ORDER BY v.saved_at DESC,v.rowid DESC LIMIT 1",[project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 let Some((raw,sha,version))=row else{return Ok(None);};
 if crate::portable::digest(raw.as_bytes())!=sha{return Err(bad());}
 let Some(p)=projection(&raw)?else{return Ok(None);};
 let keys=["kind","projectId","projectVersionId","draftRevision","inputFingerprint","selection","records","result"];
 if p.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k)))||p["kind"]!="PROJECT_SAVED_DISPLAY_V1"||p["projectId"]!=project||p["projectVersionId"]!=version||uuid::Uuid::parse_str(&version).is_err()||p["draftRevision"].as_i64().is_none_or(|n|n<1||n>revision)||p["inputFingerprint"].as_str().is_none_or(|s|!crate::portable::valid_hash(s))||!p["result"].is_object(){return Err(bad());}
 let matches=p["inputFingerprint"]==fingerprint;
 Ok(Some(serde_json::json!({"projectVersionId":version,"draftRevision":p["draftRevision"],"inputFingerprint":p["inputFingerprint"],"archiveSha256":sha,"matchesInput":matches,"result":if matches{p["result"].clone()}else{Value::Null}})))
}

/// Reuse exact stored manifest and compressed blocks, after the original full
/// input qualification. No second encoding or decompression is performed here.
pub(crate) fn wire_stored_draft(db:&Connection,project:&str,revision:i64,body_sha:&str,fallback:&Value)->Result<Value,String>{
 let raw:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1 AND revision=?2",params![project,revision],|r|r.get(0)).map_err(|_|"PROJECT_SAVED_READ_STALE".to_owned())?;
 if crate::portable::digest(raw.as_bytes())!=body_sha{return Err("PROJECT_SAVED_READ_STALE".into());}
 if !codec::is_shared(&raw){return wire_value(db,fallback,"PROJECT_CONTENT_WIRE_V1");}
 codec::shared_projection(&raw)?;
 let manifest:Value=serde_json::from_str(&raw).map_err(|_|bad())?;let ids=manifest["blockIds"].as_array().ok_or_else(bad)?;
 let mut blocks=std::collections::BTreeMap::new();
 for id in ids{let id=id.as_str().ok_or_else(bad)?;blocks.insert(id.to_owned(),load_block(db,id)?.ok_or_else(bad)?);}
 let body=serde_json::to_string(&serde_json::json!({"manifest":raw,"blocks":blocks})).map_err(|_|bad())?;
 Ok(serde_json::json!({"kind":"PROJECT_CONTENT_WIRE_V1","sha256":crate::portable::digest(body.as_bytes()),"body":body}))
}
