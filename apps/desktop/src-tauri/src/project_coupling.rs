//! Local project ownership only; no scheduling, model or financial formulas.
use serde_json::json;
use serde_json::Value;
use rusqlite::{Connection,OptionalExtension,params};
use crate::working_draft::{DraftContent,ProjectWorkingDraft};
use crate::project_calculation_receipts::{ProjectCalculationReceipts,CalculationSelection};
use serde::{Deserialize,Serialize};
/// Empty project state only. Platform parameters are never seeded here.
pub(crate) fn empty_workspace(month:&str)->Value{
    serde_json::json!({"schemaVersion":1,"input":{
      "common":{"projectType":"COMMERCIAL_INDUSTRIAL","businessMonth":month,"provinceObjectId":null,"cityObjectId":null,"countyObjectId":null,"energyInputMode":"ANNUAL_ENERGY","annualEnergyKwh":null,"monthlyEnergyKwh":vec![Value::Null;12],"transformerCapacityKva":null,"transformerSafetyRatio":"0.9","basicChargeMethod":"CAPACITY","contractDemandKw":null,"gridImportLimitKw":null,"gridExportLimitKw":null,"chargingIncludedInBaseLoad":false},
      "models":[],"modelInputs":{},"economicProfiles":{},"references":{},"bill":{"tariffScope":{"voltageLevel":"","userCategory":"","userType":"","billingMode":"","taxIncluded":""},"months":[],"loadPolicy":null,"spotNodeId":null},"load":null,"climate":null,"evaluation":{"operatingYears":null,"discountRate":null},"commonFinance":{"enabled":false,"values":{}}},
      "editor":{"session":{"models":{},"evaluation":[]},"economic":{},"reference":{},"pvManualCapacity":false,"billMonths":[]},"adopted":null})
}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct CalculationSave {pub token:String,pub input_fingerprint:String,pub selection:CalculationSelection}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct SaveReceipt {pub project_id:String,pub draft_revision:i64,pub project_version_id:Option<String>,pub archive_sha256:Option<String>,pub saved_at:String}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct RemovalReceipt {pub project_id:String,pub removed_at:String}
pub(crate) fn remove_project(db:&mut Connection,project_id:&str,expected_revision:i64)->Result<RemovalReceipt,String>{
    if uuid::Uuid::parse_str(project_id).is_err()||expected_revision<1{return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    if tx.query_row("SELECT EXISTS(SELECT 1 FROM project_meter_scope WHERE workspace_id=?1 AND ordinal>1) OR EXISTS(SELECT 1 FROM project_factory_scope WHERE workspace_id=?1)",[project_id],|r|r.get::<_,bool>(0)).map_err(|e|e.to_string())?{return Err("PROJECT_METER_REMOVE_FROM_ROOT".into());}
    let existing:Option<String>=tx.query_row("SELECT removed_at FROM project_removal WHERE project_id=?1",[project_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    if let Some(removed_at)=existing{return Ok(RemovalReceipt{project_id:project_id.into(),removed_at});}
    let draft=crate::working_draft::open_working_draft(&tx,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    if !matches!(&draft.content,DraftContent::V4(v) if v.coupling_workspace.is_some()){return Err("PROJECT_WORKSPACE_REQUIRED".into());}
    if draft.revision!=expected_revision{return Err("DRAFT_REVISION_CONFLICT".into());}
    let removed_at:String=tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO project_removal(project_id,removed_at) VALUES(?1,?2)",params![project_id,removed_at]).map_err(|e|e.to_string())?;
    tx.execute("INSERT OR IGNORE INTO project_removal(project_id,removed_at) SELECT workspace_id,?2 FROM project_meter_scope WHERE root_project_id=?1 AND ordinal>1",params![project_id,removed_at]).map_err(|e|e.to_string())?;
    tx.execute("INSERT OR IGNORE INTO project_removal(project_id,removed_at) SELECT workspace_id,?2 FROM project_factory_scope WHERE root_project_id=?1",params![project_id,removed_at]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e|e.to_string())?;
    Ok(RemovalReceipt{project_id:project_id.into(),removed_at})
}
pub(crate) fn begin_run(db:&Connection,receipts:&mut ProjectCalculationReceipts,owner:&str,project_id:&str,expected_revision:i64,content:&DraftContent)->Result<Value,String>{
    crate::project_factory_scope::validate_run(db,project_id,content)?;
    let fingerprint=input_fingerprint(content)?;
    let stored=crate::working_draft::stored_draft_header(db,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    // An edit is saved right before its run. That stored input is this content,
    // so reading it back only to compare the two would add nothing.
    if stored.logical_sha256==fingerprint{verify_workspace_sources(db,content)?;require_workspace_content(content,content)?;}
    else{require_workspace(db,project_id,content)?;}
    crate::working_draft::validate_content(content)?;
    if stored.revision!=expected_revision{return Err("DRAFT_REVISION_CONFLICT".into());}
    let token=receipts.begin(owner,project_id,expected_revision,&fingerprint)?;
    Ok(serde_json::json!({"token":token,"inputFingerprint":fingerprint}))
}
// These plans can only be minted from the original Native receipt checks.
// Compression owns immutable facts, runs without the receipt mutex/write transaction,
// and is rechecked against the current receipt immediately before commit.
struct RecordPayload{version:String,name:String,value:Value,records:std::collections::BTreeMap<String,std::sync::Arc<Value>>,projection:Option<Value>}
pub(crate) struct RecordPreparation{owner:String,project:String,revision:i64,fingerprint:String,token:Option<String>,payload:Option<RecordPayload>,reuse:Option<crate::working_draft::ArchiveDraftReuse>}
pub(crate) struct PackedRecord{owner:String,project:String,revision:i64,fingerprint:String,token:Option<String>,pending:Option<(String,String,crate::project_archive_codec::PreparedSharedSave)>,reuse:Option<crate::working_draft::ArchiveDraftReuse>}
pub(crate) fn prepare_record(db:&Connection,receipts:&ProjectCalculationReceipts,owner:&str,project_id:&str,expected_revision:i64,content:&DraftContent,calculation:Option<&CalculationSave>)->Result<RecordPreparation,String>{
 let clock=std::time::Instant::now();
 let checked=if calculation.is_some()&&matches!(content,DraftContent::V4(v)if v.country_code=="CN"&&v.coupling_workspace.as_ref().is_some_and(|w|w["input"]["common"]["projectType"]=="COMMERCIAL_INDUSTRIAL")){
  if let DraftContent::V4(v)=content{if let Some(w)=&v.coupling_workspace{crate::financial_capability::verify_workspace(db,&v.country_code,w)?;}}
  let checked=crate::working_draft::open_checked_working_draft(db,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;require_workspace_content(&checked.draft().content,content)?;Some(checked)
 }else{require_workspace(db,project_id,content)?;None};
 let fingerprint=input_fingerprint(content)?;let reuse=match checked{Some(checked)if checked.draft().revision==expected_revision=>checked.into_archive_reuse(db,&fingerprint)?,_=>None};
 let fingerprint_ms=clock.elapsed().as_secs_f64()*1000.;let raw=serde_json::to_value(content).map_err(|e|e.to_string())?;let content_ms=clock.elapsed().as_secs_f64()*1000.;
 let record=calculation.map(|c|{if c.input_fingerprint!=fingerprint{return Err("PROJECT_RUN_STALE".into());}receipts.check(owner,&c.token,project_id,expected_revision,&fingerprint)?;receipts.select_records(owner,&c.token,&raw,&c.selection).map(|records|(&c.selection,records))}).transpose()?;
 let select_ms=clock.elapsed().as_secs_f64()*1000.;
 let display=calculation.map(|c|receipts.display_projection(owner,&c.token,&c.selection)).transpose()?.flatten();
 let display_ms=clock.elapsed().as_secs_f64()*1000.;
 let payload=record.map(|(selection,records)|{let version=uuid::Uuid::new_v4().to_string();let name=raw["projectName"].as_str().filter(|s|!s.trim().is_empty()).unwrap_or("未命名项目").to_owned();let value=Value::Object(serde_json::Map::from_iter([("schemaVersion".into(),Value::from(1)),("projectId".into(),Value::from(project_id)),("projectVersionId".into(),Value::from(version.clone())),("draftRevision".into(),Value::from(expected_revision+1)),("content".into(),raw),("inputFingerprint".into(),Value::from(fingerprint.clone())),("calculation".into(),json!({"selection":selection})),("createdAt".into(),Value::Null)]));let projection=display.map(|d|serde_json::json!({"kind":"PROJECT_SAVED_DISPLAY_V1","projectId":project_id,"projectVersionId":version,"draftRevision":expected_revision+1,"inputFingerprint":fingerprint,"selection":value["calculation"]["selection"],"records":d["records"],"result":d["financial"]}));RecordPayload{version,name,value,records,projection}});
 crate::coupled_resident::trace_timing("archive_save",0,"prepare_record",json!({"fingerprintMs":fingerprint_ms,"contentValueMs":content_ms-fingerprint_ms,"selectMs":select_ms-content_ms,"displayMs":display_ms-select_ms,"envelopeMs":clock.elapsed().as_secs_f64()*1000.-display_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.}));
 Ok(RecordPreparation{owner:owner.into(),project:project_id.into(),revision:expected_revision,fingerprint,token:calculation.map(|c|c.token.clone()),payload,reuse})
}
impl RecordPreparation{
 pub(crate) fn pack(self,db:&Connection)->Result<PackedRecord,String>{let started=std::time::Instant::now();let pending=self.payload.map(|p|Ok::<_,String>((p.version,p.name,crate::project_payload_store::prepare_archive_records(db,p.value,&p.records,p.projection)?))).transpose()?;
 crate::coupled_resident::trace_timing("archive_pack",0,"outside-write-lock",serde_json::json!({"wallMs":started.elapsed().as_secs_f64()*1000.}));
 Ok(PackedRecord{owner:self.owner,project:self.project,revision:self.revision,fingerprint:self.fingerprint,token:self.token,pending,reuse:self.reuse})}
}
pub(crate) fn save_prepared_record(db:&mut Connection,receipts:&mut ProjectCalculationReceipts,owner:&str,project_id:&str,expected_revision:i64,content:&DraftContent,packed:PackedRecord)->Result<SaveReceipt,String>{
 let clock=std::time::Instant::now();
 if packed.owner!=owner||packed.project!=project_id||packed.revision!=expected_revision||packed.pending.is_some()!=packed.token.is_some(){return Err("PROJECT_RUN_STALE".into());}
 if packed.reuse.is_none(){require_workspace(db,project_id,content)?;}
 if let Some(token)=&packed.token{receipts.check(owner,token,project_id,expected_revision,&packed.fingerprint)?;}
 // Content is the exact immutable command-owned input. The complete fingerprint
 // was computed before packing; this API and its plans are not IPC-deserializable.
 if input_fingerprint(content)?!=packed.fingerprint{return Err("PROJECT_RUN_STALE".into());}
 let guard_ms=clock.elapsed().as_secs_f64()*1000.;
 let after=|tx:&Connection,saved:&ProjectWorkingDraft|{
  let mut receipt=SaveReceipt{project_id:project_id.into(),draft_revision:saved.revision,project_version_id:None,archive_sha256:None,saved_at:saved.saved_at.clone()};
  if let Some((version,name,prepared))=packed.pending{
   let archive_clock=std::time::Instant::now();
   let parent:Option<String>=tx.query_row("SELECT project_version_id FROM project_version WHERE project_id=?1 ORDER BY saved_at DESC,rowid DESC LIMIT 1",[project_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
   tx.execute("INSERT INTO project_version(project_version_id,project_id,parent_project_version_id,name,saved_at) VALUES(?1,?2,?3,?4,?5)",params![version,project_id,parent,name,saved.saved_at]).map_err(|e|e.to_string())?;
   let encoded=prepared.finish(&saved.saved_at)?;crate::project_payload_store::install(tx,&encoded)?;let json=encoded.manifest;let hash=crate::portable::digest(json.as_bytes());
   tx.execute("INSERT INTO project_coupling_archive(project_version_id,schema_version,payload_json,payload_sha256,created_at) VALUES(?1,1,?2,?3,?4)",params![version,json,hash,saved.saved_at]).map_err(|e|e.to_string())?;
   receipt.project_version_id=Some(version);receipt.archive_sha256=Some(hash);
   crate::coupled_resident::trace_timing("archive_save",0,"install_archive",json!({"totalMs":archive_clock.elapsed().as_secs_f64()*1000.}));
  }Ok(receipt)
 };
 let (_,receipt)=if let Some(reuse)=packed.reuse{crate::working_draft::save_unchanged_archive_draft(db,project_id,expected_revision,content,&reuse,after)?}else{crate::working_draft::save_working_draft_transaction(db,project_id,Some(expected_revision),content,after)?};receipts.consume(owner);crate::coupled_resident::trace_timing("archive_save",0,"save_prepared_record",json!({"guardMs":guard_ms,"draftAndArchiveMs":clock.elapsed().as_secs_f64()*1000.-guard_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok(receipt)
}
pub(crate) fn save_record(db:&mut Connection,receipts:&mut ProjectCalculationReceipts,owner:&str,project_id:&str,expected_revision:i64,content:&DraftContent,calculation:Option<&CalculationSave>)->Result<SaveReceipt,String>{let prepared=prepare_record(db,receipts,owner,project_id,expected_revision,content,calculation)?;let packed=prepared.pack(db)?;save_prepared_record(db,receipts,owner,project_id,expected_revision,content,packed)}
pub(crate) fn open_project(db:&Connection,project_id:&str)->Result<Value,String>{
    Ok(open_project_owned(db,project_id)?.0)
}
fn open_project_owned(db:&Connection,project_id:&str)->Result<(Value,crate::working_draft::CheckedWorkingDraft),String>{
    let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
    let value=open_project_owned_in_snapshot(&tx,project_id)?;
    tx.commit().map_err(|e|e.to_string())?;Ok(value)
}
pub(crate) fn open_project_in_snapshot(db:&Connection,project_id:&str)->Result<Value,String>{Ok(open_project_owned_in_snapshot(db,project_id)?.0)}
fn open_project_owned_in_snapshot(db:&Connection,project_id:&str)->Result<(Value,crate::working_draft::CheckedWorkingDraft),String>{
    let started=std::time::Instant::now();
    let checked=crate::working_draft::open_checked_working_draft(db,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let draft=checked.draft();
    if !matches!(&draft.content,DraftContent::V4(v) if v.coupling_workspace.is_some()){return Err("PROJECT_WORKSPACE_REQUIRED".into());}
    let draft_value=serde_json::to_value(&draft).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?;
    let draft_ms=started.elapsed().as_secs_f64()*1000.;
    let record:Option<(String,String,String)>=db.query_row("SELECT a.payload_json,a.payload_sha256,a.project_version_id FROM project_coupling_archive a WHERE a.project_version_id=(SELECT a2.project_version_id FROM project_version v JOIN project_coupling_archive a2 ON a2.project_version_id=v.project_version_id WHERE v.project_id=?1 ORDER BY v.saved_at DESC,v.rowid DESC LIMIT 1)",[project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
    let query_ms=started.elapsed().as_secs_f64()*1000.-draft_ms;
    let payload_bytes=record.as_ref().map_or(0,|r|r.0.len());
    let (archive,hash)=match record {
        None=>(Value::Null,Value::Null),
        Some((json,hash,version))=>{
            if crate::portable::digest(json.as_bytes())!=hash{return Err("PROJECT_ARCHIVE_CORRUPT".into());}
            let value=crate::project_payload_store::decode(db,&json)?;
            if let Some(projection)=crate::project_payload_store::projection(&json)?{crate::project_calculation_receipts::verify_complete_display(&projection,&value)?;}
            if value["schemaVersion"]!=1||value["projectId"]!=project_id||value["projectVersionId"]!=version||value["draftRevision"].as_i64().is_none_or(|r|r<1||r>draft.revision){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
            let fingerprint=if value["content"]==draft_value["content"]{
                // The current draft passed the original complete validator. Exact
                // structural equality proves this is the very same full input.
                checked.canonical_sha256().to_owned()
            }else{
                let archived:DraftContent=DraftContent::deserialize(&value["content"]).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?;
                crate::working_draft::validate_content(&archived).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?;input_fingerprint(&archived)?
            };
            if fingerprint!=value["inputFingerprint"].as_str().unwrap_or(""){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
            (value,Value::String(hash))
        }
    };
    let checked_ms=started.elapsed().as_secs_f64()*1000.-draft_ms-query_ms;
    let value=Value::Object(serde_json::Map::from_iter([("draft".into(),draft_value),("archive".into(),archive),("archiveSha256".into(),hash)]));
    crate::coupled_resident::trace_timing("saved_open",0,"open",serde_json::json!({"draftMs":draft_ms,"queryMs":query_ms,"archiveCheckMs":checked_ms,"materializationMs":started.elapsed().as_secs_f64()*1000.-draft_ms-query_ms-checked_ms,"archiveBytes":payload_bytes}));
    Ok((value,checked))
}
/// Recheck the current source before returning any cached read. No cache may
/// substitute for the database revision, body or latest archive identity.
pub(crate) fn verify_opened_source(db:&Connection,opened:&Value)->Result<(),String>{
 verify_opened_source_checked(db,opened,None)
}
pub(crate) fn verify_opened_source_checked(db:&Connection,opened:&Value,source:Option<&crate::working_draft::StoredDraftHeader>)->Result<(),String>{
 let project=opened["draft"]["projectId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
 if let Some(fast)=opened.get("_fastRead"){let head=crate::working_draft::stored_draft_header(&tx,project)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;if Some(head.revision)!=opened["draft"]["revision"].as_i64()||fast["draftBodySha256"]!=head.body_sha256||opened["draft"]["savedAt"]!=head.saved_at{return Err("PROJECT_SAVED_READ_STALE".into());}}else{
  let unchanged=if let Some(source)=source{crate::working_draft::stored_draft_header(&tx,project)?.is_some_and(|head|Some(head.revision)==opened["draft"]["revision"].as_i64()&&head.revision==source.revision&&head.body_sha256==source.body_sha256&&head.logical_sha256==source.logical_sha256)}else{false};
  // Only a Repository-owned, fully checked row can prove byte-for-byte reuse.
  // Changed encodings still follow the original full semantic comparison.
  if !unchanged{let current=crate::working_draft::open_working_draft(&tx,project)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
  if Some(current.revision)!=opened["draft"]["revision"].as_i64()||serde_json::to_value(&current.content).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?!=opened["draft"]["content"]{return Err("PROJECT_SAVED_READ_STALE".into());}}}
 let row:Option<(String,String,String)>=tx.query_row("SELECT a.project_version_id,a.payload_sha256,a.payload_json FROM project_coupling_archive a WHERE a.project_version_id=(SELECT a2.project_version_id FROM project_version v JOIN project_coupling_archive a2 ON a2.project_version_id=v.project_version_id WHERE v.project_id=?1 ORDER BY v.saved_at DESC,v.rowid DESC LIMIT 1)",[project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 let latest=row.map(|(version,sha,raw)|{if crate::portable::digest(raw.as_bytes())!=sha{return Err("PROJECT_ARCHIVE_CORRUPT".to_owned());}Ok((version,sha))}).transpose()?;
 let expected=if opened["archive"].is_null(){None}else{Some((opened["archive"]["projectVersionId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?.to_owned(),opened["archiveSha256"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?.to_owned()))};
 if latest!=expected{return Err("PROJECT_SAVED_READ_STALE".into());}tx.commit().map_err(|e|e.to_string())?;Ok(())
}
pub(crate) fn input_fingerprint(content:&DraftContent)->Result<String,String>{Ok(crate::portable::digest(&serde_json::to_vec(content).map_err(|e|e.to_string())?))}
fn verify_workspace_sources(db:&Connection,content:&DraftContent)->Result<(),String>{
    if let DraftContent::V4(v)=content{if let Some(w)=&v.coupling_workspace{crate::financial_capability::verify_workspace(db,&v.country_code,w)?;}}
    Ok(())
}
fn require_workspace(db:&Connection,project_id:&str,content:&DraftContent)->Result<(),String>{
    verify_workspace_sources(db,content)?;
    let old=crate::working_draft::open_working_draft(db,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    require_workspace_content(&old.content,content)
}
fn require_workspace_content(old:&DraftContent,content:&DraftContent)->Result<(),String>{
    if !matches!(old,DraftContent::V4(v) if v.coupling_workspace.is_some())
        ||!matches!(content,DraftContent::V4(v) if v.coupling_workspace.is_some()){return Err("PROJECT_WORKSPACE_REQUIRED".into());}
    if old==content{return Ok(());}
    // This endpoint cannot become a second way to edit legacy catalog selections.
    let mut before=serde_json::to_value(old).map_err(|e|e.to_string())?;
    let mut after=serde_json::to_value(content).map_err(|e|e.to_string())?;
    for key in ["projectName","countryCode","couplingWorkspace"]{before.as_object_mut().unwrap().remove(key);after.as_object_mut().unwrap().remove(key);}
    if before!=after{return Err("PROJECT_WORKSPACE_FIELD_CONFLICT".into());}
    Ok(())
}
pub(crate) fn save_project(db:&mut Connection,project_id:&str,expected_revision:i64,content:&DraftContent)->Result<ProjectWorkingDraft,String>{
    require_workspace(db,project_id,content)?;crate::working_draft::save_working_draft(db,project_id,Some(expected_revision),content)
}
pub(crate) fn validate_workspace(value:&Value)->Result<(),String>{
    static VALIDATOR:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
    let validator=VALIDATOR.get_or_init(||{
        let schema:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1/schema.json")).map_err(|e|e.to_string())?;
        jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&schema).map_err(|e|e.to_string())
    }).as_ref().map_err(Clone::clone)?;
    if !validator.is_valid(value){return Err("PROJECT_WORKSPACE_INVALID".into());}
    if let Some(receipts)=value.pointer("/editor/dataRecognition").and_then(Value::as_object){
        for(key,r)in receipts{let capability=if key=="load"{"LOAD"}else{"BILL"};let method=if key=="load"{"LOAD_IMPORT_HOURLY_V1"}else{"BILL_ENTRY_NORMALIZATION_V1"};
            if r["capability"]!=capability||r["method"]!=method{return Err("PROJECT_WORKSPACE_INVALID".into());}
        }
    }
    if let Some(basis)=value.pointer("/input/bill/agencyConversion"){
        let rule:Value=serde_json::from_str(basis["ruleJson"].as_str().ok_or("PROJECT_WORKSPACE_INVALID")?).map_err(|_|"PROJECT_WORKSPACE_INVALID")?;
        let country=rule["data"]["countryCode"].as_str().ok_or("PROJECT_WORKSPACE_INVALID")?;
        crate::proxy_tariff_rules::validate(&serde_json::json!({"contractVersion":"1.0.0","countryCode":country,"regionObjectId":null,"formalRevision":basis["formalRevision"],"records":[rule.clone()]}),country,None).map_err(|_|"PROJECT_WORKSPACE_INVALID")?;
        if rule["data"]["regionObjectId"]!=value["input"]["common"]["provinceObjectId"]{return Err("PROJECT_WORKSPACE_INVALID".into());}
    }
    if let Some(tou)=value.pointer("/input/bill/touPlan"){
        let common=&value["input"]["common"];let context=&tou["context"];
        for key in ["businessMonth","provinceObjectId","cityObjectId","countyObjectId"]{if context[key]!=common[key]{return Err("PROJECT_WORKSPACE_INVALID".into());}}
        let business=context["businessMonth"].as_str().ok_or("PROJECT_WORKSPACE_INVALID")?;
        let year:i32=business[..4].parse().map_err(|_|"PROJECT_WORKSPACE_INVALID")?;let month:i32=business[5..].parse().map_err(|_|"PROJECT_WORKSPACE_INVALID")?;
        let start=year*12+month-1-12;let months:std::collections::BTreeSet<String>=(0..12).map(|i|format!("{:04}-{:02}",(start+i)/12,(start+i)%12+1)).collect();
        if tou["overrides"].as_object().ok_or("PROJECT_WORKSPACE_INVALID")?.keys().any(|m|!months.contains(m)){return Err("PROJECT_WORKSPACE_INVALID".into());}
        if let Some(parts)=tou.pointer("/source/periods").and_then(Value::as_array){if parts.iter().any(|r|r["startMinute"].as_i64()>=r["endMinute"].as_i64()){return Err("PROJECT_WORKSPACE_INVALID".into());}}
    }
    Ok(())
}

pub(crate) fn validate_metering_transition(next: &Value, old: &Value) -> Result<(), String> {
    let common = &old["input"]["common"];
    if next["input"]["common"]["meteringPoint"] == common["meteringPoint"] {
        return Ok(());
    }
    let bill = &old["input"]["bill"];
    let user_bill = |row: &Value| {
        let origins = &row["origins"];
        !row["reportedTotalKwh"].is_null()
            || !row["billing"]["maximumDemandKw"].is_null()
            || origins["totalKwh"] == "USER"
            || origins["agencyPurchasePrice"] == "USER"
            || ["bandKwh", "bandPrices"].iter().any(|key| {
                origins[*key].as_array().is_some_and(|bands| bands.iter().any(|band| band == "USER"))
            })
    };
    let has_monthly_input = !common["monthlyReferenceEnergyKwh"].is_null()
        || common["monthlyEnergyKwh"].as_array().is_some_and(|rows| rows.iter().any(|row| !row.is_null()));
    let has_bills = bill["userEnergyEntered"] == true || !bill["projectSpot"].is_null()
        || [bill["months"].as_array(), old["editor"]["billMonths"].as_array()]
            .into_iter().flatten().flatten().any(user_bill);
    let load = &old["input"]["load"];
    let next_common = &next["input"]["common"];
    let next_bill = &next["input"]["bill"];
    // A first bill may identify an unnumbered annual estimate. Existing meter
    // numbers, bill inputs and measured load still cannot be reassigned.
    if common["meteringPoint"].is_null()
        && next_common["meteringPoint"]["number"].as_str().is_some()
        && common["energyInputMode"] == "ANNUAL_ENERGY"
        && !common["annualEnergyKwh"].is_null()
        && next_common["energyInputMode"] == common["energyInputMode"]
        && next_common["annualEnergyKwh"] == common["annualEnergyKwh"]
        && !has_monthly_input && !has_bills
        && (load.is_null() || load["origin"] == "GENERATED")
        && next_bill["userEnergyEntered"] == true
        && next_bill["months"].as_array().is_some_and(|rows| rows.iter().any(|row| !row["reportedTotalKwh"].is_null()))
    {
        return Ok(());
    }
    if !load.is_null() || !common["annualEnergyKwh"].is_null() || has_monthly_input || has_bills {
        return Err("PROJECT_METERING_SCOPE_LOCKED".into());
    }
    Ok(())
}

#[cfg(test)]
#[path="project_coupling_tests.rs"]
mod tests;

// Process-local input transport. The original Repository remains the only draft writer.
use std::sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering}};
use std::collections::{BTreeMap,BTreeSet};
use sha2::{Digest,Sha256};
const INPUT_PATHS:[&str;9]=["/input/modelInputs/PV/capacityKw","/input/evaluation","/input/economicProfiles","/input/references","/input/commonFinance","/editor/session","/editor/economic","/editor/reference","/editor/pvManualCapacity"];
const INPUT_FIELDS:[&str;9]=["pvCapacityKw","evaluation","economicProfiles","references","commonFinance","editorSession","editorEconomic","editorReference","pvManualCapacity"];
fn workspace_ref(content:&DraftContent)->Result<&Value,String>{match content{DraftContent::V4(v)=>v.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED".into()),_=>Err("PROJECT_WORKSPACE_REQUIRED".into())}}
fn input_primary_slot(workspace:&Value)->(&'static str,&'static str){
 let has=|code:&str|workspace["input"]["models"].as_array().is_some_and(|models|models.contains(&json!(code)));
 if has("PV"){(INPUT_PATHS[0],INPUT_FIELDS[0])}
 else if has("WIND"){("/input/modelInputs/WIND/capacityKw","windCapacityKw")}
 else if has("STORAGE"){("/input/modelInputs/STORAGE/capacityKwh","storageCapacityKwh")}
 else if has("CHARGING"){("/input/modelInputs/CHARGING/count","chargingCount")}
 else if has("DIESEL"){("/input/modelInputs/DIESEL/count","dieselCount")}
 else{(INPUT_PATHS[0],INPUT_FIELDS[0])}
}
fn charging_demand_slots(workspace:&Value)->bool{
 input_primary_slot(workspace).1=="chargingCount"&&workspace.pointer("/input/modelInputs/CHARGING").and_then(Value::as_object).is_some_and(|v|v.contains_key("dailySessions")&&v.contains_key("dailySessionsPerPile"))
}
fn input_paths(workspace:&Value)->Vec<&'static str>{let mut paths=INPUT_PATHS.to_vec();paths[0]=input_primary_slot(workspace).0;if charging_demand_slots(workspace){paths.extend(["/input/modelInputs/CHARGING/dailySessions","/input/modelInputs/CHARGING/dailySessionsPerPile"]);}paths}
fn input_fields(workspace:&Value)->Vec<&'static str>{let mut fields=INPUT_FIELDS.to_vec();fields[0]=input_primary_slot(workspace).1;if charging_demand_slots(workspace){fields.extend(["chargingDailySessions","chargingDailySessionsPerPile"]);}fields}
fn supports_input_codec(workspace:&Value)->bool{
 let Some(models)=workspace["input"]["models"].as_array()else{return false};
 !models.is_empty()&&models.len()<=5&&models.iter().enumerate().all(|(i,m)|[json!("PV"),json!("WIND"),json!("STORAGE"),json!("CHARGING"),json!("DIESEL")].contains(m)&&!models[..i].contains(m))
}
fn delta_values(content:&DraftContent)->Result<Vec<Value>,String>{let w=workspace_ref(content)?;input_paths(w).iter().map(|p|w.pointer(p).cloned().ok_or("PROJECT_INPUT_DELTA_INVALID".into())).collect()}
fn patch_values(content:&mut DraftContent,values:&[Value])->Result<(),String>{let DraftContent::V4(v)=content else{return Err("PROJECT_WORKSPACE_REQUIRED".into())};let w=v.coupling_workspace.as_mut().ok_or("PROJECT_WORKSPACE_REQUIRED")?;let paths=input_paths(w);if paths.len()!=values.len(){return Err("PROJECT_INPUT_DELTA_INVALID".into())}for(p,value)in paths.iter().zip(values){*w.pointer_mut(p).ok_or("PROJECT_INPUT_DELTA_INVALID")?=value.clone();}Ok(())}
// Exact original serde bytes, with only the declared mutable slots substituted.
// The prefix before the first mutable slot is hashed only once.
pub(crate) struct InputFingerprint{prefix:Sha256,bytes_prefix:Vec<u8>,parts:Vec<(usize,Vec<u8>)>,pub source:String}
fn locate_input_markers(bytes:&[u8],prefix:&[u8],markers:&[Vec<u8>])->Result<Vec<(usize,usize,usize)>,String>{
 if prefix.is_empty()||!matches!(markers.len(),9|11){return Err("PROJECT_INPUT_IDENTITY_INVALID".into());}
 let mut seen=vec![false;markers.len()];let mut locations=Vec::with_capacity(markers.len());
 for(start,window)in bytes.windows(prefix.len()).enumerate(){
  if window!=prefix{continue;}
  if let Some((index,mark))=markers.iter().enumerate().find(|(_,m)|bytes.get(start..start+m.len())==Some(m.as_slice())){
   if seen[index]{return Err("PROJECT_INPUT_IDENTITY_INVALID".into());}seen[index]=true;locations.push((start,mark.len(),index));
  }
 }
 if seen.iter().any(|v|!*v){return Err("PROJECT_INPUT_IDENTITY_INVALID".into());}Ok(locations)
}
impl InputFingerprint{
 pub(crate) fn new(content:&DraftContent)->Result<Self,String>{
  let nonce=format!("__yhc_input_{}_",uuid::Uuid::new_v4());let mut marker_prefix=serde_json::to_vec(&nonce).map_err(|e|e.to_string())?;marker_prefix.pop();
  let slots=input_paths(workspace_ref(content)?).len();let mut marked=content.clone();let marks=(0..slots).map(|i|Value::String(format!("{nonce}{i}__"))).collect::<Vec<_>>();patch_values(&mut marked,&marks)?;
  let bytes=serde_json::to_vec(&marked).map_err(|e|e.to_string())?;
  let encoded=marks.iter().map(|m|serde_json::to_vec(m).map_err(|e|e.to_string())).collect::<Result<Vec<_>,_>>()?;
  let locations=locate_input_markers(&bytes,&marker_prefix,&encoded)?;
  let mut prefix=Sha256::new();prefix.update(&bytes[..locations[0].0]);
  let mut source=Sha256::new();source.update(&bytes[..locations[0].0]);let mut parts=Vec::new();
  for(k,(start,len,index))in locations.iter().enumerate(){let end=locations.get(k+1).map(|v|v.0).unwrap_or(bytes.len());let chunk=bytes[start+len..end].to_vec();source.update([*index as u8]);source.update(&chunk);parts.push((*index,chunk));}
  Ok(Self{prefix,bytes_prefix:bytes[..locations[0].0].to_vec(),parts,source:format!("{:x}",source.finalize())})
 }
 pub(crate) fn serialize(&self,content:&DraftContent)->Result<String,String>{let values=delta_values(content)?;let mut out=self.bytes_prefix.clone();for(index,chunk)in &self.parts{out.extend(serde_json::to_vec(&values[*index]).map_err(|e|e.to_string())?);out.extend_from_slice(chunk);}String::from_utf8(out).map_err(|e|e.to_string())}
 pub(crate) fn packing(&self,db:&Connection,content:&DraftContent)->Result<crate::project_archive_codec::SharedInputPlan,String>{let value=serde_json::to_value(content).map_err(|e|e.to_string())?;let paths=input_paths(workspace_ref(content)?).iter().map(|p|format!("/couplingWorkspace{p}")).collect::<Vec<_>>();crate::project_archive_codec::SharedInputPlan::new(&value,&paths,crate::project_payload_store::summary(&value),&|id|crate::project_payload_store::load_block(db,id))}
 pub(crate) fn packed(&self,plan:&crate::project_archive_codec::SharedInputPlan,content:&DraftContent,fingerprint:&str)->Result<crate::project_archive_codec::SharedEncoded,String>{plan.encode(&delta_values(content)?,fingerprint)}
 pub(crate) fn fingerprint(&self,content:&DraftContent)->Result<String,String>{let values=delta_values(content)?;let mut sha=self.prefix.clone();for(index,chunk)in &self.parts{sha.update(serde_json::to_vec(&values[*index]).map_err(|e|e.to_string())?);sha.update(chunk);}Ok(format!("{:x}",sha.finalize()))}
}
struct PreparedInput{content:DraftContent,revision:i64,plan:InputFingerprint,fingerprint:String,proof:Option<crate::working_draft::InputSaveProof>,packing:Option<crate::project_archive_codec::SharedInputPlan>}
pub(crate) struct OpenedInput{token:String,project:String,auth:u64,data:PreparedInput}
pub(crate) fn prepare_opened_input(db:&Connection,opened:&Value,auth:u64)->Result<Option<OpenedInput>,String>{
 let Some(project)=opened["draft"]["projectId"].as_str()else{return Ok(None)};
 let revision=opened["draft"]["revision"].as_i64().ok_or("PROJECT_INPUT_SOURCE_CHANGED")?;
 let content:DraftContent=serde_json::from_value(opened["draft"]["content"].clone()).map_err(|_|"PROJECT_INPUT_SOURCE_CHANGED")?;
 let Ok(w)=workspace_ref(&content)else{return Ok(None)};
 if !matches!(&content,DraftContent::V4(v) if v.country_code=="CN")||w["input"]["common"]["projectType"]!="COMMERCIAL_INDUSTRIAL"{return Ok(None)}
 if !supports_input_codec(w){return Ok(None)}
 // Legacy drafts remain readable through the original full transport.
 if delta_values(&content).is_err(){return Ok(None)}
 let plan=InputFingerprint::new(&content)?;let fingerprint=plan.fingerprint(&content)?;
 let proof=match crate::working_draft::qualify_opened_input(db,project,revision,&content,&fingerprint){Ok(proof)=>proof,Err(code)if code=="PROJECT_INPUT_CANONICAL_FALLBACK"=>return Ok(None),Err(code)=>return Err(code)};
 Ok(Some(OpenedInput{token:uuid::Uuid::new_v4().to_string(),project:project.into(),auth,data:PreparedInput{content,revision,plan,fingerprint,proof:Some(proof),packing:None}}))
}
pub(crate) fn prepare_owned_opened_input(checked:crate::working_draft::CheckedWorkingDraft,auth:u64)->Result<Option<OpenedInput>,String>{
 let content=&checked.draft().content;let Ok(w)=workspace_ref(content)else{return Ok(None)};
 if !matches!(content,DraftContent::V4(v)if v.country_code=="CN")||w["input"]["common"]["projectType"]!="COMMERCIAL_INDUSTRIAL"{return Ok(None)}
 if !supports_input_codec(w)||delta_values(content).is_err(){return Ok(None)}
 let plan=InputFingerprint::new(content)?;let fingerprint=plan.fingerprint(content)?;
 let(draft,proof)=match checked.into_input_proof(&fingerprint){Ok(v)=>v,Err(code)if code=="PROJECT_INPUT_CANONICAL_FALLBACK"=>return Ok(None),Err(code)=>return Err(code)};
 Ok(Some(OpenedInput{token:uuid::Uuid::new_v4().to_string(),project:draft.project_id,auth,data:PreparedInput{content:draft.content,revision:draft.revision,plan,fingerprint,proof:Some(proof),packing:None}}))
}
struct InputSlot{client:String,id:String,project:String,country:String,auth:u64,sequence:AtomicU64,alive:AtomicBool,data:Mutex<Option<PreparedInput>>}
#[derive(Clone)]
pub(crate) struct InputTicket{slot:Arc<InputSlot>,sequence:u64}
impl InputTicket{pub(crate) fn check(&self)->Result<(),String>{if self.slot.alive.load(Ordering::Acquire)&&self.slot.sequence.load(Ordering::Acquire)==self.sequence{Ok(())}else{Err("PROJECT_RUN_STALE".into())}}}
#[derive(Default)]
pub(crate) struct InputRegistry{opened:Mutex<BTreeMap<String,OpenedInput>>,slots:Mutex<BTreeMap<String,Arc<InputSlot>>>,retired:Mutex<BTreeMap<String,BTreeSet<String>>>}
impl InputRegistry{
 pub(crate) fn publish_opened(&self,owner:&str,input:OpenedInput)->Result<Value,String>{
  let view=json!({"token":input.token,"inputFingerprint":input.data.fingerprint,"sourceFingerprint":input.data.plan.source});
  self.opened.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.insert(owner.into(),input);Ok(view)
 }
 pub(crate) fn reserve_opened(&self,owner:&str,client:&str,id:&str,sequence:u64,project:&str,country:&str,auth:u64,token:&str)->Result<InputTicket,String>{
  let input={let mut map=self.opened.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;
   if !map.get(owner).is_some_and(|v|v.token==token&&v.project==project&&v.auth==auth&&country=="CN"){return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
   map.remove(owner).ok_or("PROJECT_INPUT_SOURCE_CHANGED")?};
  let ticket=self.reserve(owner,client,id,sequence,project,country,auth,true)?;
  *ticket.slot.data.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?=Some(input.data);Ok(ticket)
 }
 fn release_opened(&self,owner:&str,token:&str){if let Ok(mut map)=self.opened.lock(){if map.get(owner).is_some_and(|v|v.token==token){map.remove(owner);}}}

 pub(crate) fn reserve(&self,owner:&str,client:&str,id:&str,sequence:u64,project:&str,country:&str,auth:u64,prepare:bool)->Result<InputTicket,String>{
  if owner.is_empty()||sequence==0||sequence>9_007_199_254_740_991||[client,id,project].iter().any(|s|uuid::Uuid::parse_str(s).is_err()){return Err("PROJECT_INPUT_REQUEST_INVALID".into())}
  let mut slots=self.slots.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;
  if self.retired.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.get(owner).is_some_and(|r|r.contains(client)){return Err("PROJECT_RUN_STALE".into())}
  if prepare{
   if let Some(old)=slots.get(owner){if old.client==client&&sequence<=old.sequence.load(Ordering::Acquire){return Err("PROJECT_RUN_STALE".into())}old.alive.store(false,Ordering::Release);if old.client!=client{self.retired.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.entry(owner.into()).or_default().insert(old.client.clone());}}
   let slot=Arc::new(InputSlot{client:client.into(),id:id.into(),project:project.into(),country:country.into(),auth,sequence:AtomicU64::new(sequence),alive:AtomicBool::new(true),data:Mutex::new(None)});slots.insert(owner.into(),slot.clone());return Ok(InputTicket{slot,sequence});
  }
  let slot=slots.get(owner).filter(|s|s.client==client&&s.id==id&&s.project==project&&s.country==country&&s.auth==auth&&s.alive.load(Ordering::Acquire)).ok_or("PROJECT_INPUT_SOURCE_CHANGED")?.clone();
  if sequence<=slot.sequence.load(Ordering::Acquire){return Err("PROJECT_RUN_STALE".into())}slot.sequence.store(sequence,Ordering::Release);Ok(InputTicket{slot,sequence})
 }
 pub(crate) fn dispose(&self,owner:&str,client:&str,id:&str){self.release_opened(owner,id);if let Ok(mut slots)=self.slots.lock(){if slots.get(owner).is_some_and(|s|s.client==client&&s.id==id){if let Some(s)=slots.remove(owner){s.alive.store(false,Ordering::Release);}}}}
 pub(crate) fn clear_all(&self){if let Ok(mut map)=self.opened.lock(){map.clear();}if let Ok(mut slots)=self.slots.lock(){for s in slots.values(){s.alive.store(false,Ordering::Release);}slots.clear();}}
 pub(crate) fn clear(&self,owner:&str){if let Ok(mut map)=self.opened.lock(){map.remove(owner);}if let Ok(mut slots)=self.slots.lock(){if let Some(s)=slots.remove(owner){s.alive.store(false,Ordering::Release);}}}
 pub(crate) fn reconcile(&self,owner:&str,project:&str,revision:i64,fingerprint:&str,body_sha256:&str){
  if let Ok(mut opened)=self.opened.lock(){if let Some(v)=opened.get_mut(owner){if v.project==project&&v.data.fingerprint==fingerprint{v.data.revision=revision;if let Some(proof)=v.data.proof.as_mut(){proof.reconcile(revision,fingerprint,body_sha256);}}}}
let slot=self.slots.lock().ok().and_then(|s|s.get(owner).cloned());if let Some(slot)=slot{if let Ok(mut data)=slot.data.lock(){if let Some(d)=data.as_mut(){if slot.project==project&&d.fingerprint==fingerprint{d.revision=revision;if let Some(proof)=d.proof.as_mut(){proof.reconcile(revision,fingerprint,body_sha256);}}else{slot.alive.store(false,Ordering::Release);}}}}}
}
pub(crate) fn validate_input_transport(value:&Value)->Result<(),String>{
 static VALIDATOR:std::sync::OnceLock<Result<jsonschema::Validator,String>>=std::sync::OnceLock::new();
 let v=VALIDATOR.get_or_init(||{let s:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1.1/schema.json")).map_err(|e|e.to_string())?;jsonschema::options().with_draft(jsonschema::Draft::Draft202012).should_validate_formats(true).build(&s).map_err(|e|e.to_string())}).as_ref().map_err(Clone::clone)?;
 if v.is_valid(value){Ok(())}else{Err("PROJECT_INPUT_REQUEST_INVALID".into())}
}
fn physical_reservations(value:&Value)->Value{let mut result=serde_json::Map::new();for key in ["lease","peak","frequency"]{for suffix in ["Enabled","EnergyKwh","PowerKw","FromYear","ToYearExclusive"]{let field=format!("{key}{suffix}");result.insert(field.clone(),value["STORAGE"][&field].clone());}}Value::Object(result)}
pub(crate) fn save_bound_input(db:&mut Connection,receipts:&Arc<Mutex<ProjectCalculationReceipts>>,owner:&str,ticket:&InputTicket,payload:&Value)->Result<Value,String>{
 ticket.check()?;let slot=&ticket.slot;let revision=payload["expectedRevision"].as_i64().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;
 let mut guard=slot.data.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;ticket.check()?;
 if payload["action"]=="prepare"{
  let content:DraftContent=serde_json::from_value(payload["content"].clone()).map_err(|_|"PROJECT_INPUT_REQUEST_INVALID")?;
  let w=workspace_ref(&content)?;
  w["input"]["models"].as_array().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;
  if w["input"]["common"]["projectType"]!="COMMERCIAL_INDUSTRIAL"||!supports_input_codec(w)||slot.country!="CN"||!matches!(&content,DraftContent::V4(v) if v.country_code==slot.country){return Err("PROJECT_INPUT_SCOPE_INVALID".into())}
  require_workspace(db,&slot.project,&content)?;let plan=InputFingerprint::new(&content)?;let fingerprint=plan.fingerprint(&content)?;
  *guard=Some(PreparedInput{content,revision,plan,fingerprint,proof:None,packing:None});
 }else{
  let d=guard.as_mut().ok_or("PROJECT_INPUT_SOURCE_CHANGED")?;
  if d.revision!=revision{return Err("DRAFT_REVISION_CONFLICT".into())}if payload["sourceFingerprint"]!=d.plan.source{return Err("PROJECT_INPUT_SOURCE_CHANGED".into())}
  if physical_reservations(&workspace_ref(&d.content)?["input"]["references"])!=physical_reservations(&payload["delta"]["references"]){return Err("PROJECT_INPUT_SOURCE_CHANGED".into())}
 }
 let d=guard.as_mut().ok_or("PROJECT_INPUT_SOURCE_CHANGED")?;let before=delta_values(&d.content)?;
 if payload["action"]=="edit"||payload["action"]=="adopt-opened"{
  // The immutable Native-owned model selects its capacity slot. A valid message
  // for another model must never substitute a null or edit the wrong capacity.
  let fields=input_fields(workspace_ref(&d.content)?);
  let delta=payload["delta"].as_object().ok_or("PROJECT_INPUT_DELTA_INVALID")?;
  if delta.len()!=fields.len()||fields.iter().any(|f|!delta.contains_key(*f)){return Err("PROJECT_INPUT_DELTA_INVALID".into())}
  let values=fields.iter().map(|f|delta[*f].clone()).collect::<Vec<_>>();patch_values(&mut d.content,&values)?;
 }
 let fingerprint=d.plan.fingerprint(&d.content)?;
 let result=crate::working_draft::save_owned_input(db,&slot.project,revision,&d.content,&fingerprint,d.proof.as_ref(),&d.plan,&mut d.packing,||ticket.check());
 let (saved,proof)=match result{Ok(v)=>v,Err(e)=>{patch_values(&mut d.content,&before)?;return Err(e)}};
 d.proof=Some(proof);
 // A new edit can arrive while the Repository is writing; it never obtains a
 // binding for this stale result. CAS forces its next save to observe revision.
 d.revision=saved.revision;d.fingerprint=fingerprint.clone();ticket.check()?;
 let token=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.begin(owner,&slot.project,saved.revision,&fingerprint)?;ticket.check()?;
 Ok(serde_json::json!({"inputOwnerId":slot.id,"sequence":ticket.sequence,"sourceFingerprint":d.plan.source,"projectId":slot.project,"draftRevision":saved.revision,"savedAt":saved.saved_at,"token":token,"inputFingerprint":fingerprint}))
}

// Only the declared mutable slots can change in an owned input. The full
// serialized body must still equal InputFingerprint before the writer accepts it.
// Validate the small current workspace with the original schema; immutable
// adopted/load/climate subtrees were qualified in the original full save.
pub(crate) fn validate_input_edit(content:&DraftContent)->Result<(),String>{
 let w=workspace_ref(content)?;
 let mut current=serde_json::Map::new();
 for(key,value)in w.as_object().ok_or("PROJECT_WORKSPACE_INVALID")?{
  let value=if key=="adopted"{Value::Null}else if key=="input"{
   let input=value.as_object().ok_or("PROJECT_WORKSPACE_INVALID")?;
   Value::Object(input.iter().map(|(k,v)|(k.clone(),if k=="load"||k=="climate"{Value::Null}else{v.clone()})).collect())
  }else{value.clone()};current.insert(key.clone(),value);
 }
 validate_workspace(&Value::Object(current))
}

/// V2 metadata path; old storage still follows the complete original reader.
pub(crate) fn open_project_metrics(db:&Connection,project_id:&str)->Result<Value,String>{Ok(open_project_metrics_owned(db,project_id)?.0)}
pub(crate) fn open_project_metrics_owned(db:&Connection,project_id:&str)->Result<(Value,Option<crate::working_draft::CheckedWorkingDraft>),String>{
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
 let row:Option<(String,String,String)>=tx.query_row("SELECT a.payload_json,a.payload_sha256,a.project_version_id FROM project_coupling_archive a WHERE a.project_version_id=(SELECT a2.project_version_id FROM project_version v JOIN project_coupling_archive a2 ON a2.project_version_id=v.project_version_id WHERE v.project_id=?1 ORDER BY v.saved_at DESC,v.rowid DESC LIMIT 1)",[project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 let Some((raw,sha,version))=row else{drop(tx);let(value,checked)=open_project_owned(db,project_id)?;return Ok((value,Some(checked)));};
 if crate::portable::digest(raw.as_bytes())!=sha{return Err("PROJECT_ARCHIVE_CORRUPT".into());}
 let Some(projection)=crate::project_payload_store::projection(&raw)?else{drop(tx);let(value,checked)=open_project_owned(db,project_id)?;return Ok((value,Some(checked)));};
 let checked=crate::working_draft::open_checked_working_draft(&tx,project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 let head=checked.header();let draft=checked.draft();
 if draft.revision!=head.revision||!matches!(&draft.content,DraftContent::V4(v)if v.coupling_workspace.is_some()){return Err("PROJECT_WORKSPACE_REQUIRED".into());}
 let fields=["kind","projectId","projectVersionId","draftRevision","inputFingerprint","selection","records","result"];
 if projection.as_object().is_none_or(|v|v.len()!=fields.len()||fields.iter().any(|k|!v.contains_key(*k)))||projection["kind"]!="PROJECT_SAVED_DISPLAY_V1"||projection["projectId"]!=project_id||projection["projectVersionId"]!=version||projection["draftRevision"].as_i64().is_none_or(|n|n<1||n>head.revision)||projection["inputFingerprint"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
 // A changed raw input cannot inherit saved display qualification. An input that
 // is stored in the current serialization and has another fingerprint is certainly
 // changed: its opening only states that and leaves the archive unread. Legacy
 // serialization, and a single model whose first year may be reused, are compared
 // completely.
 let changed=projection["inputFingerprint"]!=head.logical_sha256;
 if changed&&(checked.canonical_sha256()!=head.logical_sha256||matches!(&draft.content,DraftContent::V4(v)if v.coupling_workspace.as_ref().is_none_or(|w|w["input"]["models"].as_array().is_none_or(|m|m.len()<2)))){drop(tx);let(value,checked)=open_project_owned(db,project_id)?;return Ok((value,Some(checked)));}
 let result=serde_json::json!({"draft":draft,"archive":{"projectVersionId":version,"draftRevision":projection["draftRevision"]},"archiveSha256":sha,"_fastRead":{"draftBodySha256":head.body_sha256,"draftLogicalSha256":head.logical_sha256,"projection":projection}});
 tx.commit().map_err(|e|e.to_string())?;Ok((result,Some(checked)))
}

/// Exact request pairs within a single saved-page read; never a cross-open cache.
fn saved_partition_pairs(selection:&Value,single_reusable:bool)->Result<Vec<(&str,&str)>,String>{
 let baselines=selection["baselines"].as_object().ok_or("PROJECT_ARCHIVE_CORRUPT")?;let mut pairs=Vec::new();let mut seen=std::collections::HashSet::new();
 for pair in std::iter::once(&selection["actual"]).chain(baselines.values()){
  let p=pair["physicalRequestId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;let f=pair["financeRequestId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;
  if uuid::Uuid::parse_str(p).is_err()||uuid::Uuid::parse_str(f).is_err(){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
  if !single_reusable||seen.insert((p,f)){pairs.push((p,f));}
 }Ok(pairs)
}
#[cfg(test)] mod saved_partition_pair_tests{
 use super::*;use serde_json::json;
 fn pair(p:&str,f:&str)->Value{json!({"physicalRequestId":p,"financeRequestId":f})}
 #[test] fn storage_saved_page_qualifies_an_identical_pair_once(){
  let p=uuid::Uuid::new_v4().to_string();let f=uuid::Uuid::new_v4().to_string();let row=pair(&p,&f);let selection=json!({"actual":row,"baselines":{"STORAGE":row}});
  assert_eq!(saved_partition_pairs(&selection,true).unwrap(),vec![(p.as_str(),f.as_str())]);
  assert_eq!(saved_partition_pairs(&selection,false).unwrap().len(),2,"Other model paths retain their existing reads");
 }
 #[test] fn storage_distinct_finance_and_physical_pairs_remain_separate(){
  let p=uuid::Uuid::new_v4().to_string();let p2=uuid::Uuid::new_v4().to_string();let f=uuid::Uuid::new_v4().to_string();let f2=uuid::Uuid::new_v4().to_string();
  let selection=json!({"actual":pair(&p,&f),"baselines":{"STORAGE":pair(&p,&f2),"other":pair(&p2,&f)}});assert_eq!(saved_partition_pairs(&selection,true).unwrap().len(),3);
 }
 #[test] fn malformed_pair_is_never_hidden_by_deduplication(){
  let p=uuid::Uuid::new_v4().to_string();let f=uuid::Uuid::new_v4().to_string();let selection=json!({"actual":pair(&p,&f),"baselines":{"STORAGE":pair(&p,"not-a-request")}});assert_eq!(saved_partition_pairs(&selection,true).unwrap_err(),"PROJECT_ARCHIVE_CORRUPT");
 }
}

/// The current page consumes original records only; other pages and full audit
/// facts remain in the same immutable archive and are not transferred here.
pub(crate) fn read_saved_partition(db:&Connection,opened:&Value,page:&str)->Result<Value,String>{read_saved_partition_scoped(db,opened,page,"ALL")}
pub(crate) fn read_saved_partition_scoped(db:&Connection,opened:&Value,page:&str,scope:&str)->Result<Value,String>{
 read_saved_partition_scoped_checked(db,opened,page,scope,None)
}
pub(crate) fn read_saved_partition_scoped_checked(db:&Connection,opened:&Value,page:&str,scope:&str,source:Option<&crate::working_draft::StoredDraftHeader>)->Result<Value,String>{
 read_saved_partition_inner(db,opened,page,scope,source,None)
}
pub(crate) fn read_saved_partition_owned(db:&Connection,owned:&crate::project_calculation_receipts::OwnedSavedRead,page:&str,scope:&str)->Result<Value,String>{
 read_saved_partition_inner(db,owned.source(),page,scope,owned.draft_source(),Some(owned))
}
fn read_saved_partition_inner(db:&Connection,opened:&Value,page:&str,scope:&str,source:Option<&crate::working_draft::StoredDraftHeader>,owned:Option<&crate::project_calculation_receipts::OwnedSavedRead>)->Result<Value,String>{
 let started=std::time::Instant::now();
 if !matches!(scope,"ALL"|"ACTUAL"|"PV"|"WIND"|"STORAGE"|"CHARGING"|"DIESEL"){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
 if !matches!(page,"FINANCE"|"ANALYSIS"){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
  verify_opened_source_checked(db,opened,source)?;let version=opened["archive"]["projectVersionId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;
 let(raw,sha):(String,String)=db.query_row("SELECT payload_json,payload_sha256 FROM project_coupling_archive WHERE project_version_id=?1",[version],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
 if sha!=opened["archiveSha256"].as_str().unwrap_or("")||crate::portable::digest(raw.as_bytes())!=sha{return Err("PROJECT_ARCHIVE_CORRUPT".into());}
 // Legacy rows retain the original complete decoder once, not once per field.
 let retained=owned.filter(|v|v.retains_archive()).map(|v|&v.source()["archive"]);
 let legacy=if retained.is_some()||crate::project_archive_codec::is_shared(&raw){None}else{Some(crate::project_payload_store::decode(db,&raw)?)};
 let lookup=|id:&str|crate::project_payload_store::load_block(db,id);
 let shared=if retained.is_none()&&legacy.is_none(){Some(crate::project_archive_codec::SharedPathReader::new(&raw,&lookup)?)}else{None};
 let read=|pointer:&str|->Result<Value,String>{if let Some(value)=retained.or(legacy.as_ref()){value.pointer(pointer).cloned().ok_or("PROJECT_ARCHIVE_CORRUPT".into())}else{shared.as_ref().ok_or("PROJECT_ARCHIVE_CORRUPT")?.read(pointer)?.ok_or("PROJECT_ARCHIVE_CORRUPT".into())}};
 let mut selection=read("/calculation/selection")?;
  // The unfiltered, qualified selection declares all model baselines. The
  // lightweight opened header deliberately no longer retains the full input.
  let single_reusable=selection["baselines"].as_object().is_some_and(|v|v.len()==1&&(v.contains_key("STORAGE")||v.contains_key("PV")||v.contains_key("WIND")||v.contains_key("CHARGING")||v.contains_key("DIESEL")));
 let baselines=selection["baselines"].as_object_mut().ok_or("PROJECT_ARCHIVE_CORRUPT")?;
 if scope!="ALL"{if scope!="ACTUAL"&&!baselines.contains_key(scope){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}baselines.retain(|model,_|scope==model);}
 let mut records=serde_json::Map::new();let mut physical=serde_json::Map::new();let setup_ms=started.elapsed().as_secs_f64()*1000.;let mut record_read_ms=0.;let mut reused_checks=0;let mut pending=Vec::new();
  for (p,f) in saved_partition_pairs(&selection,single_reusable)?{
  let read_started=std::time::Instant::now();let base=format!("/calculation/records/{p}/result");let identity=serde_json::json!({"runId":read(&format!("{base}/runId"))?,"inputSha256":read(&format!("{base}/inputSha256"))?,"context":read(&format!("{base}/context"))?});
  if identity["runId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||identity["inputSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
  let key=if page=="FINANCE"{f}else{p};let pointer=format!("/calculation/records/{key}");
  let record=if retained.is_some(){Value::Null}else{read(&pointer)?};let qualified=retained.is_some()&&owned.is_some_and(|v|v.qualified_record(key));if qualified{reused_checks+=1;}
  record_read_ms+=read_started.elapsed().as_secs_f64()*1000.;pending.push((key,pointer,std::sync::Mutex::new(record),identity,qualified,p));
 }
 // Records are independent: copy and check them side by side, publish them in order.
 let checked_at=std::time::Instant::now();
 let checked=crate::project_archive_codec::parallel(&pending,|(_,pointer,record,_,qualified,_)|{
  let record=match retained{Some(value)=>value.pointer(pointer).cloned().ok_or("PROJECT_ARCHIVE_CORRUPT")?,None=>record.lock().map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?.take()};
  if !qualified{crate::formal_runtime::validate_saved_resident_record(&record).map_err(|_|"PROJECT_ARCHIVE_CORRUPT")?;}Ok::<_,&str>(record)
 });
 let validation_ms=checked_at.elapsed().as_secs_f64()*1000.;
 for((key,_,_,identity,_,p),record)in pending.into_iter().zip(checked){let record=record?;
  if page=="FINANCE"&&(record["result"]["runIdentity"]["runId"]!=identity["runId"]||record["result"]["runIdentity"]["inputSha256"]!=identity["inputSha256"]||record["result"]["context"]!=identity["context"]){return Err("PROJECT_ARCHIVE_CORRUPT".into());}
  records.insert(key.into(),record);physical.insert(p.into(),identity);
 }
  verify_opened_source_checked(db,opened,source)?;
 crate::coupled_resident::trace_timing("saved_partition",0,page,serde_json::json!({"setupMs":setup_ms,"recordsReadMs":record_read_ms,"recordValidationMs":validation_ms,"retainedArchive":retained.is_some(),"reusedActualChecks":reused_checks,"totalMs":started.elapsed().as_secs_f64()*1000.}));
 let mut partition=serde_json::json!({"kind":"PROJECT_SAVED_PARTITION_V1","projectId":opened["draft"]["projectId"],"draftRevision":opened["draft"]["revision"],"projectVersionId":version,"archiveSha256":sha,"page":page,"selection":selection});
 // Move the qualified record maps instead of copying every hourly row through json!.
 partition["records"]=Value::Object(records);
 partition["physicalIdentities"]=Value::Object(physical);
 Ok(partition)
}

#[cfg(test)] mod legacy_open_ownership_tests {
 use super::*;
 #[test] #[ignore="requires explicitly supplied frozen read-only project database"]
 fn metrics_owned_legacy_reuses_checked_input_without_changing_saved_data(){
  let path=std::env::var_os("YHC_LEGACY_OPEN_READONLY_DATABASE").expect("explicit frozen read-only opening fixture required");
  let ids=std::env::var("YHC_LEGACY_OPEN_PROJECTS").expect("explicit frozen project IDs required");
  let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
  for project in ids.split(','){
   let before:(i64,String,String)=db.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
   let reference=open_project(&db,project).unwrap();
   assert!(reference["archive"].get("displayProjection").is_none());
   let (opened,checked)=open_project_metrics_owned(&db,project).unwrap();
   assert_eq!(opened,reference,"the complete legacy archive and source input must be identical");
   let checked=checked.expect("legacy opening must retain its already checked input instead of decoding it again");
   assert_eq!(serde_json::to_value(checked.draft()).unwrap(),opened["draft"]);
   let mut receipts=ProjectCalculationReceipts::default();let owner="owned-partition-test";let token=receipts.begin_open(owner);
   let mut prepared=ProjectCalculationReceipts::prepare_opened(&token,opened.clone()).unwrap();prepared.bind_draft_source(&checked).unwrap();receipts.publish_opened(owner,&token,prepared).unwrap();
   let owned=receipts.owned_saved_read(owner,project,&token).unwrap();assert!(owned.retains_archive());
   assert!(receipts.owned_saved_read("other-owner",project,&token).is_err());assert!(receipts.owned_saved_read(owner,project,&uuid::Uuid::new_v4().to_string()).is_err());
   for page in ["FINANCE","ANALYSIS"]{
    let started=std::time::Instant::now();let expected=read_saved_partition_scoped_checked(&db,&reference,page,"ALL",Some(checked.header())).unwrap();let original_ms=started.elapsed().as_secs_f64()*1000.;
    let started=std::time::Instant::now();let actual=read_saved_partition_owned(&db,&owned,page,"ALL").unwrap();let owned_ms=started.elapsed().as_secs_f64()*1000.;assert_eq!(actual,expected,"all actual and independent records must remain exact");
    assert_eq!(crate::project_payload_store::decode_wire_for_test(&crate::project_payload_store::wire_value(&db,&actual,"PROJECT_PARTITION_WIRE_V1").unwrap()).unwrap(),expected);
    println!("OWNED_PARTITION:{}",json!({"project":project,"page":page,"originalReadMs":original_ms,"ownedReadMs":owned_ms,"allFactsExact":true}));
   }
   receipts.release_opened(owner,project,&token).unwrap();assert!(receipts.owned_saved_read(owner,project,&token).is_err());
   let old_input=prepare_opened_input(&db,&reference,1).unwrap();
   let new_input=prepare_owned_opened_input(checked,1).unwrap();
   match (old_input,new_input){(Some(old),Some(new))=>{assert_eq!(old.project,new.project);assert_eq!(old.auth,new.auth);assert_eq!(old.data.fingerprint,new.data.fingerprint);assert_eq!(serde_json::to_value(old.data.content).unwrap(),serde_json::to_value(new.data.content).unwrap());},(None,None)=>{},_=>panic!("owned input must retain the exact legacy capability boundary")}
   let after:(i64,String,String)=db.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();assert_eq!(before,after);
  }
 }
}


#[cfg(test)] mod bill_entry_tests {
 use super::*;
 #[test] fn actual_project_price_old_bill_receipt_is_rejected_by_original_validator(){
  let Some(path)=std::env::var_os("YHC_PROJECT_SPOT_FULL_WORKSPACE")else{return;};
  let mut w:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
  let original:Value=serde_json::from_slice(&std::fs::read(std::env::var_os("YHC_PROJECT_SPOT_ORIGINAL_DRAFT").unwrap()).unwrap()).unwrap();
  let db=Connection::open_with_flags(std::env::var_os("YHC_PROJECT_SPOT_READONLY_DATABASE").unwrap(),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
  crate::data_recognition::verify_workspace(&db,"CN",&original["couplingWorkspace"]).unwrap();
  assert_eq!(crate::data_recognition::verify_workspace(&db,"CN",&w).unwrap_err(),"DATA_RECOGNITION_OUTPUT_MISMATCH");
  w["editor"]["dataRecognition"].as_object_mut().unwrap().remove("bill");
  crate::data_recognition::verify_workspace(&db,"CN",&w).unwrap();
 }
 #[test] fn actual_city_settings_candidate_saves_reopens_and_retains_other_project(){
  let Some(path)=std::env::var_os("YHC_LOCATION_FIXED_WORKSPACE")else{return;};
  let mut w:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
  if let Some(prices)=std::env::var_os("YHC_PROJECT_SPOT_PAYLOAD"){w["input"]["bill"]["projectSpot"]=serde_json::from_slice::<Value>(&std::fs::read(prices).unwrap()).unwrap();}
  validate_workspace(&w).unwrap();
  let original:Value=serde_json::from_slice(&std::fs::read(std::env::var_os("YHC_LOCATION_REAL_DRAFT").unwrap()).unwrap()).unwrap();
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  if let Some(rule)=w.pointer("/input/financial/rule") {let country=rule["countryCode"].as_str().unwrap();let snapshot=json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]});crate::financial_capability::install(&db,country,None,&snapshot).unwrap();}
  let p=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let other=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let wrap=|workspace:Value|->DraftContent{serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"City settings isolation","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":workspace})).unwrap()};
  let before=wrap(original["couplingWorkspace"].clone());let next=wrap(w.clone());
  for project in [&p,&other]{crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&before).unwrap();}
  let saved=save_project(&mut db,&p.project_id,1,&next).unwrap();assert_eq!(saved.revision,2);
  let opened=crate::working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap();assert_eq!(serde_json::to_value(opened.content).unwrap()["couplingWorkspace"],w);
  let untouched=crate::working_draft::open_working_draft(&db,&other.project_id).unwrap().unwrap();assert_eq!(serde_json::to_value(untouched.content).unwrap(),serde_json::to_value(before).unwrap());
 }
 #[test] fn agency_conversion_basis_roundtrips_and_rejects_foreign_rule(){
  let Some(path)=std::env::var_os("YHC_AGENCY_WORKSPACE")else{return;};let w:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();validate_workspace(&w).unwrap();
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let p=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let input:DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"代理价换算保存测试","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":w})).unwrap();
  crate::working_draft::save_working_draft(&mut db,&p.project_id,None,&input).unwrap();let opened=crate::working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap();assert_eq!(serde_json::to_value(opened.content).unwrap()["couplingWorkspace"],w);
  let mut bad=w.clone();bad["input"]["common"]["provinceObjectId"]=json!("00000000-0000-4000-8000-000000000099");assert_eq!(validate_workspace(&bad).unwrap_err(),"PROJECT_WORKSPACE_INVALID");
 }


 #[test] fn project_periods_and_node_roundtrip_without_mutating_other_project(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let a=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let b=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let mut w=empty_workspace("2026-10");let period=json!({"schemaVersion":1,"context":{"countryCode":"CN","businessMonth":"2026-10","provinceObjectId":null,"cityObjectId":null,"countyObjectId":null},"source":{"releaseId":"00000000-0000-4000-8000-000000000002","priceAreaObjectId":"00000000-0000-4000-8000-000000000003","periods":[{"month":9,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":510,"tierCode":"FLAT","order":1}]},"overrides":{"2026-09":{"8":"PEAK"}}});
  w["input"]["bill"]["touPlan"]=period.clone();w["input"]["bill"]["spotNodeId"]=json!("00000000-0000-4000-8000-000000000004");validate_workspace(&w).unwrap();
  let content=json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"时段保存测试","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":w});
  let content:DraftContent=serde_json::from_value(content).unwrap();crate::working_draft::save_working_draft(&mut db,&a.project_id,None,&content).unwrap();
  let reopened=crate::working_draft::open_working_draft(&db,&a.project_id).unwrap().unwrap();let restored=serde_json::to_value(&reopened.content).unwrap();assert_eq!(restored["couplingWorkspace"]["input"]["bill"]["touPlan"],period);
  assert!(crate::working_draft::open_working_draft(&db,&b.project_id).unwrap().is_none());
  for (path,new) in [("/context/businessMonth",json!("2026-11")),("/overrides/2026-09/24",json!("FLAT")),("/source/periods/0/endMinute",json!(0))]{let mut invalid=w.clone();let mut t=period.clone();if path.ends_with("/24"){t["overrides"]["2026-09"]["24"]=new;}else{*t.pointer_mut(path).unwrap()=new;}invalid["input"]["bill"]["touPlan"]=t;assert_eq!(validate_workspace(&invalid).unwrap_err(),"PROJECT_WORKSPACE_INVALID");}
 }
 #[test] fn adopted_energy_and_monthly_billing_survive_repository_save_and_reopen(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let mut w=empty_workspace("2026-10");w["input"]["bill"]["userEnergyEntered"]=json!(true);
  let row=json!({"month":"2026-09","agencyPurchasePriceCnyPerKwh":"0.5612","totalKwh":"1000.25","bandKwh":["1000.25","0","0","0","0"],"bandPrices":[null,null,null,null,null],"billing":{"basicChargeMethod":"DEMAND","maximumDemandKw":"400.50"},"origins":{"agencyPurchasePrice":"USER","totalKwh":"USER","bandKwh":["USER","SIMULATED","SIMULATED","SIMULATED","SIMULATED"],"bandPrices":[null,null,null,null,null]}});
  w["input"]["bill"]["months"]=json!([row.clone()]);w["editor"]["billMonths"]=json!([row]);
  let value=json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"账单录入保存测试","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":w});
  let input:DraftContent=serde_json::from_value(value).unwrap();crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&input).unwrap();
  let reopened=crate::working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(serde_json::to_value(reopened.content).unwrap()["couplingWorkspace"],w);
 }
}
