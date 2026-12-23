//! Internal project-local persistence boundary. No catalog lookup, UI defaults or PRNG on read.
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[cfg(test)]
mod country_creation_tests {
    use super::*;
    use crate::working_draft as drafts;
    use serde_json::json;
    #[test]
    fn stage4d_defaults_read_is_saved_country_value_and_does_not_backfill_old() {
        let path = std::env::temp_dir().join(format!("yhc-stage4d-defaults-{}.sqlite", uuid::Uuid::new_v4()));
        let mut db = drafts::open_database(&path).unwrap();
        drafts::apply_migrations(&mut db).unwrap();
        let req = request("VN");
        let project = drafts::create_local_project_with_defaults(&mut db, "SINGLE_ENTERPRISE", &req).unwrap();
        let before = db.total_changes();
        let saved = read_defaults(&db, &project.project_id).unwrap().unwrap();
        assert_eq!(saved.default_parameters, req.default_parameters);
        assert_eq!(saved.country_code, "VN");
        assert_eq!(read_defaults(&db, &project.project_id).unwrap(), Some(saved.clone()));
        assert_eq!(db.total_changes(), before);
        let old = drafts::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let before = db.total_changes();
        assert!(read_defaults(&db, &old.project_id).unwrap().is_none());
        assert_eq!(db.total_changes(), before);
        drop(db);
        let reopened = drafts::open_initialized_database(&path).unwrap();
        let before = reopened.total_changes();
        assert_eq!(read_defaults(&reopened, &project.project_id).unwrap(), Some(saved));
        assert!(read_defaults(&reopened, &old.project_id).unwrap().is_none());
        assert_eq!(reopened.total_changes(), before);
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }
    fn request(country:&str)->crate::load_policy::PublishedLoadInitializationRequest {
        let mut raw:Value=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone();
        raw["countryCode"]=json!(country);
        let current=crate::load_policy::parse_current(&raw,country).unwrap();
        crate::load_policy::PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:country.into(),policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:current.default_parameters.unwrap()}
    }
    #[test]
    fn native_creation_country_survives_reopen_for_both_editions(){
        let mut receipts=Vec::new();
        for country in ["VN","CN"]{
            let path=std::env::temp_dir().join(format!("yhc-i1-country-{}.sqlite",uuid::Uuid::new_v4()));
            let req=request(country);let project;
            {let mut db=drafts::open_database(&path).unwrap();drafts::apply_migrations(&mut db).unwrap();
             project=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap();
             let opened=drafts::open_working_draft(&db,&project.project_id).unwrap();
             receipts.push(json!({"country":country,"project":project,"request":req,"opened":opened}));
            }
            {let db=drafts::open_initialized_database(&path).unwrap();let reopened=drafts::open_working_draft(&db,&project.project_id).unwrap();
             receipts.last_mut().unwrap()["reopened"]=serde_json::to_value(reopened).unwrap();
             assert_eq!(read_defaults(&db,&project.project_id).unwrap().unwrap().country_code,country);
            }
            std::fs::remove_file(&path).unwrap();
        }
        // Test-only actual Native repository receipts for the direct Vue consumer test.
        println!("I1_NATIVE_RECEIPTS={}",serde_json::to_string(&receipts).unwrap());
        for receipt in receipts {assert_eq!(receipt["opened"]["content"]["countryCode"],receipt["country"]);assert_eq!(receipt["reopened"],receipt["opened"]);assert_eq!(receipt["opened"]["revision"],1);}
    }
    #[test]
    fn retry_preserves_edited_country_draft_and_never_transfers_scratch_or_backfills_old(){
        let mut db=rusqlite::Connection::open_in_memory().unwrap();drafts::apply_migrations(&mut db).unwrap();
        let scratch: drafts::DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"VN","projectName":"scratch name","objectiveText":"scratch objective","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null})).unwrap();
        let scratch=drafts::save_unassigned_content(&mut db,None,&scratch).unwrap();
        let old=drafts::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        let req=request("VN");let project=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap();
        let init=read_initialization(&db,&project.project_id).unwrap();
        let first=drafts::open_working_draft(&db,&project.project_id).unwrap().unwrap();
        assert_eq!(serde_json::to_value(&first.content).unwrap(),json!({"schemaVersion":4,"countryCode":"VN","projectName":"","objectiveText":"","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null}));
        let mut changed=serde_json::to_value(&first.content).unwrap();changed["projectName"]=json!("explicit project name");
        let saved=drafts::save_working_draft(&mut db,&project.project_id,Some(1),&serde_json::from_value(changed).unwrap()).unwrap();assert_eq!(saved.revision,2);
        assert_eq!(drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap(),project);
        assert_eq!(drafts::open_working_draft(&db,&project.project_id).unwrap().unwrap(),saved);assert_eq!(read_initialization(&db,&project.project_id).unwrap(),init);
        assert_eq!(drafts::open_active_unassigned_content(&db).unwrap().unwrap(),scratch);
        assert!(drafts::open_working_draft(&db,&old.project_id).unwrap().is_none());assert!(read_defaults(&db,&old.project_id).unwrap().is_none());
        let stage2=drafts::create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&request("CN").initialization())).unwrap();assert!(drafts::open_working_draft(&db,&stage2.project_id).unwrap().is_none());
    }
    #[test]
    fn failed_country_draft_insert_rolls_back_entire_creation_and_allows_same_operation_retry(){
        let mut db=rusqlite::Connection::open_in_memory().unwrap();drafts::apply_migrations(&mut db).unwrap();let req=request("VN");
        db.execute_batch("CREATE TRIGGER fail_country BEFORE INSERT ON project_working_draft BEGIN SELECT RAISE(ABORT,'country-draft-failed'); END;").unwrap();
        let result=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req);
        assert!(result.unwrap_err().contains("country-draft-failed"));
        for table in ["project","project_working_draft","project_load_initialization","project_load_defaults"] {assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);}
        db.execute_batch("DROP TRIGGER fail_country;").unwrap();let p=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap();
        assert_eq!(serde_json::to_value(drafts::open_working_draft(&db,&p.project_id).unwrap().unwrap()).unwrap()["content"]["countryCode"],"VN");
    }
    fn scratch(db:&mut Connection)->drafts::LocalUnassignedDraftContent {
        let content=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"VN","projectName":"explicit scratch","objectiveText":"user content","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null})).unwrap();
        drafts::save_unassigned_content(db,None,&content).unwrap()
    }
    #[test]
    fn explicit_attach_replaces_only_creation_draft_and_increments_revision(){
        let mut db=Connection::open_in_memory().unwrap();drafts::apply_migrations(&mut db).unwrap();let scratch=scratch(&mut db);
        let req=request("CN");let p=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&req).unwrap();let initial=read_initialization(&db,&p.project_id).unwrap();let defaults=read_defaults(&db,&p.project_id).unwrap();
        let attached=drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,1).unwrap();assert_eq!(attached.project_revision,2);
        let current=drafts::open_working_draft(&db,&p.project_id).unwrap().unwrap();assert_eq!(current.content,scratch.content);assert_eq!(current.revision,2);
        assert_eq!(drafts::open_active_unassigned_content(&db).unwrap().unwrap(),scratch);assert_eq!(read_initialization(&db,&p.project_id).unwrap(),initial);assert_eq!(read_defaults(&db,&p.project_id).unwrap(),defaults);
        assert_eq!(drafts::save_working_draft(&mut db,&p.project_id,Some(1),&current.content).unwrap_err(),"DRAFT_REVISION_CONFLICT");
        assert_eq!(drafts::save_working_draft(&mut db,&p.project_id,Some(2),&current.content).unwrap().revision,3);
        assert_eq!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,1).unwrap_err(),"PROJECT_DRAFT_ALREADY_EXISTS");
    }
    #[test]
    fn attach_never_overwrites_saved_or_non_initialization_draft(){
        let mut db=Connection::open_in_memory().unwrap();drafts::apply_migrations(&mut db).unwrap();let scratch=scratch(&mut db);
        for changed in [false,true]{let p=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&request("VN")).unwrap();let original=drafts::open_working_draft(&db,&p.project_id).unwrap().unwrap();
            let mut content=serde_json::to_value(original.content).unwrap();if changed{content["projectName"]=json!("manually edited");}
            let saved=drafts::save_working_draft(&mut db,&p.project_id,Some(1),&serde_json::from_value(content).unwrap()).unwrap();
            assert_eq!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,1).unwrap_err(),"PROJECT_DRAFT_ALREADY_EXISTS");assert_eq!(drafts::open_working_draft(&db,&p.project_id).unwrap().unwrap(),saved);
        }
        let old=drafts::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let content=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"VN","projectName":"","objectiveText":"","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null})).unwrap();
        drafts::save_working_draft(&mut db,&old.project_id,None,&content).unwrap();assert_eq!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&old.project_id,1).unwrap_err(),"PROJECT_DRAFT_ALREADY_EXISTS");
    }
    #[test]
    fn attach_stale_scratch_or_failed_update_preserves_creation_and_retry_receipts(){
        let mut db=Connection::open_in_memory().unwrap();drafts::apply_migrations(&mut db).unwrap();let scratch=scratch(&mut db);let p=drafts::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&request("VN")).unwrap();let original=drafts::open_working_draft(&db,&p.project_id).unwrap();
        assert_eq!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,0).unwrap_err(),"DRAFT_REVISION_CONFLICT");
        db.execute_batch("CREATE TRIGGER fail_attach BEFORE UPDATE ON project_working_draft BEGIN SELECT RAISE(ABORT,'attach-failed'); END;").unwrap();
        assert!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,1).unwrap_err().contains("attach-failed"));
        assert_eq!(drafts::open_working_draft(&db,&p.project_id).unwrap(),original);assert_eq!(drafts::open_active_unassigned_content(&db).unwrap().unwrap(),scratch);
        db.execute_batch("DROP TRIGGER fail_attach;").unwrap();assert_eq!(drafts::attach_unassigned_draft(&mut db,&scratch.scratch_id,&p.project_id,1).unwrap().project_revision,2);
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShiftRatios {
    pub morning: String,
    pub afternoon: String,
    pub evening: String,
    pub night: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RatioRange {
    pub low: String,
    pub high: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadPolicySnapshot {
    pub policy_id: String,
    pub policy_version: String,
    pub load_algorithm_version: String,
    pub initialization_algorithm: String,
    pub distribution: String,
    pub ratio_decimal_places: u8,
    pub afternoon: RatioRange,
    pub evening: RatioRange,
    pub night: RatioRange,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub monthly: Option<RatioRange>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadInitializationRequest {
    pub operation_id: String,
    pub policy_snapshot: LoadPolicySnapshot,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectLoadInitialization {
    pub project_id: String,
    pub operation_id: String,
    pub seed: String,
    pub policy_snapshot: LoadPolicySnapshot,
    pub base_ratios: ShiftRatios,
    // Calendar January..December. Legacy rows stay absent; reads never initialize.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monthly_multipliers: Option<Vec<String>>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub monthly_weight_profile:Option<MonthlyWeightProfile>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub percentage_capture:Option<PercentageCapture>,
    pub copied_from_project_id: Option<String>,
}

#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct CapturedPercentages {
 pub base_ratios_percent:Vec<String>,pub amplitudes_percent:Vec<String>,
 pub fixed_offsets_percent:Vec<String>,pub effective_ratios_percent:Vec<String>,
 #[serde(default,skip_serializing_if="Option::is_none")]
 pub effective_ratios:Option<Vec<String>>,
}
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct PercentageCapture {pub method:String,pub monthly:CapturedPercentages,pub shifts:CapturedPercentages}
pub(crate) fn plain_percentage(value:&str,signed:bool)->bool{
 let unsigned=if signed{value.strip_prefix('-').unwrap_or(value)}else{value};
 value.len()<=128&&!unsigned.is_empty()&&unsigned.split('.').count()<=2&&unsigned.split('.').all(|part|!part.is_empty()&&part.bytes().all(|byte|byte.is_ascii_digit()))
}
pub(crate) fn capture_valid(value:&PercentageCapture)->bool{
 value.method=="ADDITIVE_PERCENTAGE_POINTS_V1"&&value.monthly.effective_ratios.is_none()
  &&[(&value.monthly,12usize),(&value.shifts,4usize)].iter().all(|(group,size)|{
   [&group.base_ratios_percent,&group.amplitudes_percent,&group.fixed_offsets_percent,&group.effective_ratios_percent].iter().all(|items|items.len()==*size)
    &&group.base_ratios_percent.iter().chain(&group.amplitudes_percent).chain(&group.effective_ratios_percent).all(|text|plain_percentage(text,false))
    &&group.fixed_offsets_percent.iter().all(|text|plain_percentage(text,true))
  })&&value.monthly.base_ratios_percent.iter().chain(&value.monthly.effective_ratios_percent).all(|text|positive_weight(text))
  &&value.shifts.effective_ratios.as_ref().is_some_and(|items|items.len()==4&&items.iter().all(|text|plain_percentage(text,false)))
}

#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct MonthlyWeightProfile {
    pub profile_id:String,pub policy_id:String,pub policy_version:String,
    pub base_ratios_percent:Vec<String>,pub effective_ratios_percent:Vec<String>,
}
// Exact text validation only. Multiplication remains in the single Python Decimal helper.
pub(crate) fn positive_weight(value:&str)->bool {
    value.len()<=128 && !value.is_empty() && value.split('.').count()<=2
        && value.split('.').all(|p|!p.is_empty()&&p.bytes().all(|b|b.is_ascii_digit()))
        && value.bytes().any(|b|(b'1'..=b'9').contains(&b))
}
pub(crate) fn monthly_source(state:&ProjectLoadInitialization)->Option<Value>{
    state.monthly_weight_profile.as_ref().map(|profile|if let Some(capture)=&state.percentage_capture{
     serde_json::json!({"profile":profile,"percentageCapture":{"method":capture.method,"monthly":capture.monthly}})
    }else{serde_json::json!({"profile":profile,"fixedMultipliers":state.monthly_multipliers})})
}

#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProjectLoadDefaults {
    pub project_id:String,pub country_code:String,pub policy_id:String,pub policy_version:String,
    pub default_parameters:crate::load_policy::DefaultParameters,
}
pub fn read_defaults(db:&Connection,project_id:&str)->Result<Option<ProjectLoadDefaults>,String>{
    let initialized=read_initialization(db,project_id)?;
    let required:Option<i64>=db.query_row("SELECT defaults_required FROM project_load_initialization WHERE project_id=?1",[project_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let stored:Option<(String,String)>=db.query_row("SELECT state_json,state_hash FROM project_load_defaults WHERE project_id=?1",[project_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
    let corrupt=||"LOAD_DEFAULTS_CORRUPT".to_string();
    if required!=Some(1){return if stored.is_none(){Ok(None)}else{Err(corrupt())};}
    let (json,digest)=stored.ok_or_else(corrupt)?;if hash(&json)!=digest{return Err(corrupt());}
    let value:ProjectLoadDefaults=serde_json::from_str(&json).map_err(|_|corrupt())?;
    let initial=initialized.ok_or_else(corrupt)?;
    match (&value.default_parameters.monthly_profile,&initial.monthly_weight_profile) {
        (None,None)=>{},
        (Some(base),Some(saved)) if base.profile_id==saved.profile_id && base.base_ratios_percent==saved.base_ratios_percent=>{},
        _=>return Err(corrupt()),
    }
    if value.project_id!=project_id||value.policy_id!=initial.policy_snapshot.policy_id||value.policy_version!=initial.policy_snapshot.policy_version{return Err(corrupt());}
    let req=crate::load_policy::PublishedLoadInitializationRequest{operation_id:initial.operation_id,country_code:value.country_code.clone(),policy_snapshot:initial.policy_snapshot,default_parameters:value.default_parameters.clone()};
    req.validate().map_err(|_|corrupt())?;
    if let Some(capture)=&initial.percentage_capture {
     let profile=value.default_parameters.monthly_profile.as_ref().ok_or_else(corrupt)?;
     if profile.new_project_random_amplitude_percent.as_ref()!=Some(&capture.monthly.amplitudes_percent){return Err(corrupt());}
     let settings=value.default_parameters.production_settings.as_ref().ok_or_else(corrupt)?;
     for (index,id) in ["morning","afternoon","evening","night"].iter().enumerate(){
      let row=settings["shifts"].as_array().and_then(|rows|rows.iter().find(|row|row["id"]==*id)).ok_or_else(corrupt)?;
      if row["baseLoadRatioPercent"].as_str()!=Some(capture.shifts.base_ratios_percent[index].as_str())||row["newProjectRandomAmplitudePercent"].as_str()!=Some(capture.shifts.amplitudes_percent[index].as_str()){return Err(corrupt());}
     }
    }
    Ok(Some(value))
}
pub(crate) fn store_defaults(tx:&Transaction<'_>,state:&ProjectLoadDefaults)->Result<(),String>{
    let json=serde_json::to_string(state).map_err(|e|e.to_string())?;
    let changed=tx.execute("UPDATE project_load_initialization SET defaults_required=1 WHERE project_id=?1 AND defaults_required=0",[&state.project_id]).map_err(|e|e.to_string())?;
    if changed!=1{return Err("LOAD_DEFAULTS_CONFLICT".into());}
    tx.execute("INSERT INTO project_load_defaults(project_id,state_json,state_hash) VALUES(?1,?2,?3)",params![state.project_id,json,hash(&json)]).map_err(|e|e.to_string())?;
    Ok(())
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShiftOverrides {
    pub afternoon: Option<String>,
    pub evening: Option<String>,
    pub night: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeterLoadContent {
    /// Non-ratio parameters are preserved exactly, not normalized or filled by storage.
    pub parameters: Value,
    pub ratio_overrides: ShiftOverrides,
    /// Only old projects need explicit existing ratios. Never initializes a project.
    pub legacy_base_ratios: Option<ShiftRatios>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeterLoadState {
    pub project_id: String,
    pub meter_id: String,
    pub revision: i64,
    pub content: MeterLoadContent,
    pub inherited_ratios: ShiftRatios,
    pub effective_ratios: ShiftRatios,
    pub copied_from_project_id: Option<String>,
}

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum MeterLoadResultStatus {
    None,
    Current,
    Stale,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MeterLoadSuccess {
    pub source_revision: i64,
    pub algorithm_version: String,
    /// Preserve the validated Native response exactly; storage does not recompute numeric values.
    pub output: Value,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MeterLoadResultView {
    pub project_id: String,
    pub meter_id: String,
    pub current_revision: Option<i64>,
    pub status: MeterLoadResultStatus,
    pub last_success: Option<MeterLoadSuccess>,
}

fn meter_state_hash(state: &MeterLoadState) -> Result<String, String> {
    serde_json::to_string(state).map(|json| hash(&json)).map_err(|e| e.to_string())
}

/// Capture one consistent saved state, never caller-supplied algorithm parameters.
pub(crate) fn read_generation_state(
    db: &Connection, project_id: &str, meter_id: &str, expected_revision: i64,
) -> Result<MeterLoadState, String> {
    if expected_revision < 1 { return Err("LOAD_METER_REVISION_CONFLICT".into()); }
    let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let saved = read_meter(&tx, project_id, meter_id)?.ok_or("LOAD_METER_NOT_FOUND")?;
    if saved.revision != expected_revision { return Err("LOAD_METER_REVISION_CONFLICT".into()); }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(saved)
}

fn result_identity_valid(output: &Value, project_id: &str, meter_id: &str, revision: i64, version: &str) -> bool {
    !version.trim().is_empty()
        && output["projectId"].as_str() == Some(project_id)
        && output["meterId"].as_str() == Some(meter_id)
        && output["sourceRevision"].as_i64() == Some(revision)
        && output["algorithmVersion"].as_str() == Some(version)
        && output["result"]["algorithmVersion"].as_str() == Some(version)
}

// Called in a transaction so parameters and the last success share a read snapshot.
pub(crate) fn read_result_in_snapshot(db: &Connection, project_id: &str, meter_id: &str) -> Result<MeterLoadResultView, String> {
    let current = read_meter(db, project_id, meter_id)?;
    let stored: Option<(i64, String, String, String, String)> = db.query_row(
        "SELECT source_revision,source_state_hash,algorithm_version,result_json,result_hash
         FROM project_meter_load_result WHERE project_id=?1 AND meter_id=?2",
        params![project_id, meter_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    ).optional().map_err(|e| e.to_string())?;
    let mut view = MeterLoadResultView {
        project_id: project_id.into(), meter_id: meter_id.into(),
        current_revision: current.as_ref().map(|s| s.revision),
        status: MeterLoadResultStatus::None, last_success: None,
    };
    if let Some((revision, source_hash, version, json, digest)) = stored {
        let corrupt = || "LOAD_RESULT_CORRUPT".to_owned();
        if revision < 1 || source_hash.len() != 64 || hash(&json) != digest { return Err(corrupt()); }
        let output: Value = serde_json::from_str(&json).map_err(|_| corrupt())?;
        if !result_identity_valid(&output, project_id, meter_id, revision, &version) { return Err(corrupt()); }
        view.status = if let Some(state) = current.as_ref() {
            if state.revision == revision && meter_state_hash(state)? == source_hash {
                MeterLoadResultStatus::Current
            } else { MeterLoadResultStatus::Stale }
        } else { MeterLoadResultStatus::Stale };
        view.last_success = Some(MeterLoadSuccess { source_revision: revision, algorithm_version: version, output });
    }
    Ok(view)
}

pub(crate) fn read_result(db: &Connection, project_id: &str, meter_id: &str) -> Result<MeterLoadResultView, String> {
    let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let view = read_result_in_snapshot(&tx, project_id, meter_id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(view)
}

pub(crate) fn read_action_state(db:&Connection,project_id:&str,meter_id:&str,revision:i64)->Result<(MeterLoadState,MeterLoadResultView),String>{
 let tx=db.unchecked_transaction().map_err(|e|e.to_string())?;
 let saved=read_meter(&tx,project_id,meter_id)?.ok_or("LOAD_METER_NOT_FOUND")?;
 if revision<1||saved.revision!=revision{return Err("LOAD_METER_REVISION_CONFLICT".into());}
 let previous=read_result_in_snapshot(&tx,project_id,meter_id)?;
 tx.commit().map_err(|e|e.to_string())?;Ok((saved,previous))
}

/// Workflow calls this only after compute_saved validated its response, with no DB lock held
/// during calculation. A failed/stale write cannot change parameters or the previous success.
pub(crate) fn save_result(db: &mut Connection, saved: &MeterLoadState, output: &Value) -> Result<MeterLoadResultView, String> {
    save_result_guarded(db,saved,output,None,false)
}

pub(crate) fn save_result_guarded(db:&mut Connection,saved:&MeterLoadState,output:&Value,previous:Option<&MeterLoadResultView>,complete:bool)->Result<MeterLoadResultView,String>{
    let version = output["algorithmVersion"].as_str().unwrap_or("");
    if !result_identity_valid(output, &saved.project_id, &saved.meter_id, saved.revision, version) {
        return Err("LOAD_RESULT_IDENTITY_INVALID".into());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    let current = match read_meter(&tx, &saved.project_id, &saved.meter_id) {
        Err(e) if e == "PROJECT_NOT_FOUND" => return Err("LOAD_RESULT_REVISION_CONFLICT".into()),
        value => value?,
    };
    if current.as_ref() != Some(saved) { return Err("LOAD_RESULT_REVISION_CONFLICT".into()); }
    if let Some(previous)=previous{
        let latest=read_result_in_snapshot(&tx,&saved.project_id,&saved.meter_id)?;
        if &latest!=previous{return Err("LOAD_RESULT_REVISION_CONFLICT".into());}
        if complete&&previous.last_success.as_ref().is_some_and(|old|old.output["result"]==output["result"]){
            tx.commit().map_err(|e|e.to_string())?;return Ok(latest);
        }
    }
    let json = serde_json::to_string(output).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO project_meter_load_result(project_id,meter_id,source_revision,source_state_hash,algorithm_version,result_json,result_hash)
         VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(project_id,meter_id) DO UPDATE SET
         source_revision=excluded.source_revision,source_state_hash=excluded.source_state_hash,
         algorithm_version=excluded.algorithm_version,result_json=excluded.result_json,result_hash=excluded.result_hash",
        params![saved.project_id, saved.meter_id, saved.revision, meter_state_hash(saved)?, version, json, hash(&json)],
    ).map_err(|e| e.to_string())?;
    let view = read_result_in_snapshot(&tx, &saved.project_id, &saved.meter_id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(view)
}

#[cfg(test)]
pub(crate) mod result_tests {
    use super::*;
    use serde_json::json;
    use crate::working_draft;
    use std::{fs, path::PathBuf};

    pub(crate) fn temporary_path() -> PathBuf {
        let root = PathBuf::from(std::env::var("YHC_LOAD_RESULT_EVIDENCE").expect("explicit Stage4C evidence required")).join("databases");
        fs::create_dir_all(&root).unwrap();
        root.join(format!("{}.sqlite3", uuid::Uuid::new_v4()))
    }

    pub(crate) fn prepare(db: &mut Connection) -> MeterLoadState {
        let fixture_root = PathBuf::from(std::env::var("YHC_LOAD_RUNTIME_EVIDENCE").unwrap());
        let fixture: MeterLoadState = serde_json::from_slice(&fs::read(fixture_root.join("saved-state.json")).unwrap()).unwrap();
        let request: LoadInitializationRequest = serde_json::from_value(serde_json::json!({
            "operationId": uuid::Uuid::new_v4().to_string(),
            "policySnapshot": {
                "policyId":"test-explicit-policy", "policyVersion":"r1",
                "loadAlgorithmVersion":"5.0.0", "initializationAlgorithm":"SHA256_TRIANGLE_V1",
                "distribution":"SYMMETRIC_TRIANGLE", "ratioDecimalPlaces":6,
                "afternoon":{"low":"0.9","high":"1.1"},
                "evening":{"low":"0.7","high":"0.9"}, "night":{"low":"0.6","high":"0.8"}
            }
        })).unwrap();
        let project = working_draft::create_local_project_with_load(db, "SINGLE_ENTERPRISE", Some(&request)).unwrap();
        let mut content = fixture.content;
        content.ratio_overrides = ShiftOverrides {
            afternoon: Some(fixture.effective_ratios.afternoon),
            evening: Some(fixture.effective_ratios.evening),
            night: Some(fixture.effective_ratios.night),
        };
        content.legacy_base_ratios = None;
        save_meter(db, &project.project_id, "meter", None, &content).unwrap()
    }

    pub(crate) fn output(saved: &MeterLoadState) -> Value {
        let root = PathBuf::from(std::env::var("YHC_LOAD_RUNTIME_EVIDENCE").unwrap());
        let mut response: Value = serde_json::from_slice(&fs::read(root.join("expected-result.json")).unwrap()).unwrap();
        // Storage/fault fixture only. Real calculation is separately invoked once.
        response["projectId"] = saved.project_id.clone().into();
        response["meterId"] = saved.meter_id.clone().into();
        response["sourceRevision"] = saved.revision.into();
        response
    }

    #[test]
    fn last_success_closes_reopens_and_becomes_stale_without_mutating_saved_values() {
        let path = temporary_path();
        let mut db = working_draft::open_database(&path).unwrap();
        let state = prepare(&mut db);
        assert_eq!(read_result(&db, &state.project_id, &state.meter_id).unwrap().status, MeterLoadResultStatus::None);
        let response = output(&state);
        let view = save_result(&mut db, &state, &response).unwrap();
        assert_eq!(view.status, MeterLoadResultStatus::Current);
        assert_eq!(view.last_success.as_ref().unwrap().output, response);
        drop(db);
        let mut db = working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(read_result(&db, &state.project_id, &state.meter_id).unwrap(), view);
        assert_eq!(read_meter(&db, &state.project_id, &state.meter_id).unwrap(), Some(state.clone()));
        let mut next = state.content.clone();
        next.parameters["annualEnergyKwh"] = "1300000".into();
        let revised = save_meter(&mut db, &state.project_id, &state.meter_id, Some(state.revision), &next).unwrap();
        let stale = read_result(&db, &state.project_id, &state.meter_id).unwrap();
        assert_eq!(stale.status, MeterLoadResultStatus::Stale);
        assert_eq!(stale.current_revision, Some(revised.revision));
        assert_eq!(stale.last_success, view.last_success);
    }

    #[test]
    fn rolling_native_actions_save_reopen_keep_history_and_noop_without_half_write(){
        let path=temporary_path();let mut db=working_draft::open_database(&path).unwrap();let initial=prepare(&mut db);
        let mut content=initial.content.clone();content.parameters["annualEnergyKwh"]=json!("12000");content.parameters["monthlyRatiosPercent"]=json!(vec!["100";12]);
        let first=save_meter(&mut db,&initial.project_id,&initial.meter_id,Some(initial.revision),&content).unwrap();
        let resources=PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").unwrap());
        let context=|action:&str,start:&str,end:&str|serde_json::from_value::<crate::load_runtime::GenerationRequest>(json!({"action":action,"historyWindowEndExclusive":end,"windows":[{"historyWindowStart":start,"historyWindowEndExclusive":end,"calendar":{"holidays":[],"adjustedWorkdays":[],"holidayGroupsByDate":{}},"tou":content.parameters["tou"]}]})).unwrap();
        let baseline=read_result(&db,&first.project_id,&first.meter_id).unwrap();
        let out=tauri::async_runtime::block_on(crate::load_runtime::compute_action(resources.clone(),first.clone(),context("RESIMULATE","2025-10-01","2026-10-01"),None)).unwrap();
        assert_eq!(out["result"]["hours"][0][0],"2025-10-01T00:00:00");
        let old=save_result_guarded(&mut db,&first,&out,Some(&baseline),false).unwrap();
        let mut next=first.content.clone();next.parameters["annualEnergyKwh"]=json!("24000");
        let current=save_meter(&mut db,&first.project_id,&first.meter_id,Some(first.revision),&next).unwrap();
        let previous=read_result(&db,&first.project_id,&first.meter_id).unwrap();
        let completed=tauri::async_runtime::block_on(crate::load_runtime::compute_action(resources.clone(),current.clone(),context("COMPLETE","2025-12-01","2026-12-01"),Some(out["result"].clone()))).unwrap();
        assert_eq!(completed["result"]["monthlyTargets"].as_array().unwrap().len(),14);
        assert_eq!(&completed["result"]["hours"].as_array().unwrap()[..8760],out["result"]["hours"].as_array().unwrap());
        let saved=save_result_guarded(&mut db,&current,&completed,Some(&previous),true).unwrap();
        drop(db);let mut db=working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(read_result(&db,&current.project_id,&current.meter_id).unwrap(),saved);
        assert_eq!(read_meter(&db,&current.project_id,&current.meter_id).unwrap(),Some(current.clone()));
        let repeated=tauri::async_runtime::block_on(crate::load_runtime::compute_action(resources,current.clone(),context("COMPLETE","2025-12-01","2026-12-01"),Some(completed["result"].clone()))).unwrap();
        let changes=db.total_changes();assert_eq!(save_result_guarded(&mut db,&current,&repeated,Some(&saved),true).unwrap(),saved);assert_eq!(db.total_changes(),changes);
        assert_eq!(save_result_guarded(&mut db,&current,&repeated,Some(&old),true).unwrap_err(),"LOAD_RESULT_REVISION_CONFLICT");
        assert_eq!(read_result(&db,&current.project_id,&current.meter_id).unwrap(),saved);
        let mut changed=current.content.clone();changed.parameters["annualEnergyKwh"]=json!("25000");
        save_meter(&mut db,&current.project_id,&current.meter_id,Some(current.revision),&changed).unwrap();
        assert_eq!(save_result_guarded(&mut db,&current,&repeated,Some(&saved),true).unwrap_err(),"LOAD_RESULT_REVISION_CONFLICT");
        assert_eq!(read_result(&db,&current.project_id,&current.meter_id).unwrap().last_success,saved.last_success);
    }

    #[test]
    fn outdated_deleted_and_same_revision_changed_content_cannot_replace_last_success() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let saved = prepare(&mut db);
        let old = save_result(&mut db, &saved, &output(&saved)).unwrap().last_success;
        let mut same_revision = saved.clone();
        same_revision.content.parameters["annualEnergyKwh"] = "1300000".into();
        let tx = db.transaction().unwrap();
        store_meter(&tx, &same_revision).unwrap();
        tx.commit().unwrap();
        assert_eq!(save_result(&mut db, &saved, &output(&saved)).unwrap_err(), "LOAD_RESULT_REVISION_CONFLICT");
        assert_eq!(read_result(&db, &saved.project_id, &saved.meter_id).unwrap().last_success, old);
        let updated = save_meter(&mut db, &saved.project_id, &saved.meter_id, Some(saved.revision), &saved.content).unwrap();
        assert!(updated.revision > saved.revision);
        assert_eq!(save_result(&mut db, &saved, &output(&saved)).unwrap_err(), "LOAD_RESULT_REVISION_CONFLICT");
        db.execute("DELETE FROM project_meter_load WHERE project_id=?1 AND meter_id=?2", params![saved.project_id, saved.meter_id]).unwrap();
        assert_eq!(save_result(&mut db, &updated, &output(&updated)).unwrap_err(), "LOAD_RESULT_REVISION_CONFLICT");
        let view = read_result(&db, &saved.project_id, &saved.meter_id).unwrap();
        assert_eq!(view.status, MeterLoadResultStatus::Stale);
        assert_eq!(view.current_revision, None);
        assert_eq!(view.last_success, old);
    }

    #[test]
    fn project_meter_results_are_isolated_and_copy_does_not_copy_curve() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let first = prepare(&mut db);
        let other = prepare(&mut db);
        let second_meter = save_meter(&mut db, &first.project_id, "other-meter", None, &first.content).unwrap();
        save_result(&mut db, &first, &output(&first)).unwrap();
        for s in [&other, &second_meter] {
            assert_eq!(read_result(&db, &s.project_id, &s.meter_id).unwrap().status, MeterLoadResultStatus::None);
        }
        let target = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let tx = db.transaction().unwrap();
        copy_saved_load_values(&tx, &first.project_id, &target.project_id, &uuid::Uuid::new_v4().to_string()).unwrap();
        tx.commit().unwrap();
        assert!(read_meter(&db, &target.project_id, &first.meter_id).unwrap().is_some());
        assert_eq!(read_result(&db, &target.project_id, &first.meter_id).unwrap().status, MeterLoadResultStatus::None);
        assert_eq!(read_result(&db, &first.project_id, &first.meter_id).unwrap().status, MeterLoadResultStatus::Current);
    }

    #[test]
    fn bad_identity_and_sql_failure_retain_last_success_and_corruption_is_not_a_result() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let state = prepare(&mut db);
        let response = output(&state);
        let old = save_result(&mut db, &state, &response).unwrap();
        for field in ["projectId", "meterId", "sourceRevision", "algorithmVersion"] {
            let mut bad = response.clone();
            bad[field] = Value::Null;
            assert_eq!(save_result(&mut db, &state, &bad).unwrap_err(), "LOAD_RESULT_IDENTITY_INVALID");
        }
        db.execute_batch("CREATE TRIGGER fail_result_update BEFORE UPDATE ON project_meter_load_result BEGIN SELECT RAISE(ABORT,'test result failure'); END;").unwrap();
        assert!(save_result(&mut db, &state, &response).is_err());
        assert_eq!(read_result(&db, &state.project_id, &state.meter_id).unwrap(), old);
        assert_eq!(read_meter(&db, &state.project_id, &state.meter_id).unwrap(), Some(state.clone()));
        db.execute_batch("DROP TRIGGER fail_result_update; UPDATE project_meter_load_result SET result_hash=printf('%064d',0);").unwrap();
        assert_eq!(read_result(&db, &state.project_id, &state.meter_id).unwrap_err(), "LOAD_RESULT_CORRUPT");
    }
}
fn text_valid(text: &str) -> bool {
    !text.trim().is_empty()
}
fn operation_valid(text: &str) -> bool {
    uuid::Uuid::parse_str(text).is_ok_and(|id| !id.is_nil() && id.to_string() == text)
}

// Ratios in the policy are exact decimal millionths, never binary floats.
fn millionths(text: &str) -> Option<u64> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    if fraction.len() > 6 && !fraction[6..].bytes().all(|b| b == b'0') {
        return None;
    }
    let whole = whole.parse::<u64>().ok()?.checked_mul(1_000_000)?;
    let fraction = &fraction[..fraction.len().min(6)];
    let part = if fraction.is_empty() {
        0
    } else {
        fraction
            .parse::<u64>()
            .ok()?
            .checked_mul(10_u64.pow((6 - fraction.len()) as u32))?
    };
    whole.checked_add(part)
}

pub(crate) fn validate_request(request: &LoadInitializationRequest) -> Result<(), String> {
    if !operation_valid(&request.operation_id) {
        return Err("LOAD_OPERATION_INVALID".into());
    }
    validate_policy(&request.policy_snapshot)
}
pub(crate) fn validate_policy(policy: &LoadPolicySnapshot) -> Result<(), String> {
    if !text_valid(&policy.policy_id)
        || !text_valid(&policy.policy_version)
        || !text_valid(&policy.load_algorithm_version)
        || policy.initialization_algorithm != "SHA256_TRIANGLE_V1"
        || policy.distribution != "SYMMETRIC_TRIANGLE"
        || policy.ratio_decimal_places != 6
        || [&policy.afternoon,&policy.evening,&policy.night].iter().any(|r|range_bounds(r).is_none())
        || policy.monthly.as_ref().is_some_and(|r|range_bounds(r).is_none_or(|(low,_)|low==0))
    {
        return Err("LOAD_POLICY_INVALID".into());
    }
    Ok(())
}
fn range_bounds(range:&RatioRange)->Option<(u64,u64)>{
    let low=millionths(&range.low)?;let high=millionths(&range.high)?;
    // u128 multiplication below must remain exact, not overflow or round through f64.
    (low<=high && high-low<=u64::MAX/2).then_some((low,high))
}
fn within(value:&str,range:&RatioRange)->bool{
    range_bounds(range).zip(millionths(value)).is_some_and(|((low,high),v)|(low..=high).contains(&v))
}

// SHA256_TRIANGLE_V1: UTF-8 canonical UUID + ':' + shift + ':u1' / ':u2'.
// Each u is the first eight SHA bytes interpreted big-endian, divided by 2^64.
// Integer rational arithmetic followed by HALF_UP at six ratio decimals.
fn triangular(seed: &str, shift: &str, low: u64, high: u64) -> String {
    let sample = |tag: &str| {
        let bytes = Sha256::digest(format!("{seed}:{shift}:{tag}").as_bytes());
        u64::from_be_bytes(bytes[..8].try_into().expect("SHA256 has eight bytes")) as u128
    };
    let denominator = 1_u128 << 65;
    let numerator = (high - low) as u128 * (sample("u1") + sample("u2"));
    let value = low as u128 + (numerator + denominator / 2) / denominator;
    format!("{}.{:06}", value / 1_000_000, value % 1_000_000)
}

pub(crate) fn initialize_in_create(
    tx: &Transaction<'_>,
    project_id: &str,
    request: &LoadInitializationRequest,
) -> Result<(), String> {
    let state=prepare_new_initialization(request)?;
    initialize_prepared_in_create(tx,project_id,request,&state)
}
pub(crate) fn initialize_prepared_in_create(tx:&Transaction<'_>,project_id:&str,request:&LoadInitializationRequest,prepared:&ProjectLoadInitialization)->Result<(),String>{
    validate_request(request)?;
    if !prepared.project_id.is_empty() || prepared.operation_id!=request.operation_id || prepared.policy_snapshot!=request.policy_snapshot || prepared.copied_from_project_id.is_some(){return Err("LOAD_INITIALIZATION_CONFLICT".into());}
    let mut state=prepared.clone();state.project_id=project_id.into();
    insert_initialization(tx,&state)?;
    read_initialization(tx,project_id)?.ok_or("LOAD_INITIALIZATION_CORRUPT")?;
    Ok(())
}
pub(crate) fn prepare_new_initialization(request:&LoadInitializationRequest)->Result<ProjectLoadInitialization,String>{
    validate_request(request)?;
    let seed = uuid::Uuid::new_v4().to_string();
    let policy = &request.policy_snapshot;
    let state = ProjectLoadInitialization {
        project_id: String::new(),
        operation_id: request.operation_id.clone(),
        seed: seed.clone(),
        policy_snapshot: policy.clone(),
        base_ratios: ShiftRatios {
            morning: "1.000000".into(),
            afternoon: triangular(
                &seed,
                "afternoon",
                millionths(&policy.afternoon.low).unwrap(),
                millionths(&policy.afternoon.high).unwrap(),
            ),
            evening: triangular(
                &seed,
                "evening",
                millionths(&policy.evening.low).unwrap(),
                millionths(&policy.evening.high).unwrap(),
            ),
            night: triangular(
                &seed,
                "night",
                millionths(&policy.night.low).unwrap(),
                millionths(&policy.night.high).unwrap(),
            ),
        },
        monthly_multipliers: Some((1..=12).map(|month| {let (low,high)=policy.monthly.as_ref().and_then(range_bounds).unwrap_or((900_000,1_100_000));triangular(&seed, &format!("month-{month:02}"), low, high)}).collect()),
        monthly_weight_profile:None,
        percentage_capture:None,
        copied_from_project_id: None,
    };
    Ok(state)
}
fn insert_initialization(
    tx: &Transaction<'_>,
    state: &ProjectLoadInitialization,
) -> Result<(), String> {
    let json = serde_json::to_string(state).map_err(|e| e.to_string())?;
    let changed=tx.execute("UPDATE project SET load_initialization_operation_id=?2 WHERE project_id=?1 AND load_initialization_operation_id IS NULL",params![state.project_id,state.operation_id]).map_err(|e|e.to_string())?;
    if changed != 1 {
        return Err("LOAD_INITIALIZATION_CONFLICT".into());
    }
    tx.execute("INSERT INTO project_load_initialization(project_id,state_json,state_hash,monthly_multipliers_required) VALUES(?1,?2,?3,?4)",params![state.project_id,json,hash(&json),i64::from(state.monthly_multipliers.is_some())]).map_err(|e|e.to_string())?;
    Ok(())
}

pub(crate) fn existing_creation(
    db: &Connection,
    kind: &str,
    request: &LoadInitializationRequest,
) -> Result<Option<crate::working_draft::LocalProject>, String> {
    let project=db.query_row("SELECT project_id,project_kind,created_at FROM project WHERE load_initialization_operation_id=?1",[&request.operation_id],|r|Ok(crate::working_draft::LocalProject{project_id:r.get(0)?,project_kind:r.get(1)?,created_at:r.get(2)?})).optional().map_err(|e|e.to_string())?;
    if let Some(project) = &project {
        let state =
            read_initialization(db, &project.project_id)?.ok_or("LOAD_INITIALIZATION_CORRUPT")?;
        if project.project_kind != kind
            || state.policy_snapshot != request.policy_snapshot
            || state.copied_from_project_id.is_some()
        {
            return Err("LOAD_OPERATION_CONFLICT".into());
        }
    }
    Ok(project)
}

pub fn read_initialization(
    db: &Connection,
    project_id: &str,
) -> Result<Option<ProjectLoadInitialization>, String> {
    let marker: Option<Option<String>> = db
        .query_row(
            "SELECT load_initialization_operation_id FROM project WHERE project_id=?1",
            [project_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let marker = marker.ok_or("PROJECT_NOT_FOUND")?;
    let stored: Option<(String, String, i64)> = db
        .query_row(
            "SELECT state_json,state_hash,monthly_multipliers_required FROM project_load_initialization WHERE project_id=?1",
            [project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(operation) = marker else {
        return if stored.is_none() {
            Ok(None)
        } else {
            Err("LOAD_INITIALIZATION_CORRUPT".into())
        };
    };
    let corrupt = || "LOAD_INITIALIZATION_CORRUPT".to_owned();
    let (json, digest, monthly_required) = stored.ok_or_else(corrupt)?;
    if hash(&json) != digest {
        return Err(corrupt());
    }
    let state: ProjectLoadInitialization = serde_json::from_str(&json).map_err(|_| corrupt())?;
    let seed_valid = uuid::Uuid::parse_str(&state.seed)
        .is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == state.seed);
    let values = &state.base_ratios;
    let quantized =
        |s: &str| s.split_once('.').is_some_and(|(_, f)| f.len() == 6) && millionths(s).is_some();
    let monthly_valid = match (&state.monthly_multipliers, monthly_required) {
        (None, 0) => true,
        (Some(values), 1) => values.len() == 12 && values.iter().all(|v| quantized(v) && within(v,&state.policy_snapshot.monthly.clone().unwrap_or(RatioRange{low:"0.9".into(),high:"1.1".into()}))),
        _ => false,
    };
    let capture=state.percentage_capture.as_ref();
    let capture_ok=capture.is_none_or(|value|capture_valid(value)&&state.monthly_multipliers.is_none()&&monthly_required==0
     &&value.shifts.effective_ratios.as_ref().is_some_and(|items|items==&vec![values.morning.clone(),values.afternoon.clone(),values.evening.clone(),values.night.clone()])
     &&state.monthly_weight_profile.as_ref().is_some_and(|profile|profile.base_ratios_percent==value.monthly.base_ratios_percent&&profile.effective_ratios_percent==value.monthly.effective_ratios_percent));
    let profile_valid=state.monthly_weight_profile.as_ref().is_none_or(|p|{
        (state.monthly_multipliers.is_some()||capture.is_some()) && p.profile_id=="NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1"
            && p.policy_id==state.policy_snapshot.policy_id && p.policy_version==state.policy_snapshot.policy_version
            && p.base_ratios_percent.len()==12 && p.effective_ratios_percent.len()==12
            && p.base_ratios_percent.iter().chain(&p.effective_ratios_percent).all(|v|positive_weight(v))
    });
    let legacy_ratios_ok=capture.is_some()||(values.morning=="1.000000"&&quantized(&values.afternoon)&&quantized(&values.evening)&&quantized(&values.night)
     &&within(&values.afternoon,&state.policy_snapshot.afternoon)&&within(&values.evening,&state.policy_snapshot.evening)&&within(&values.night,&state.policy_snapshot.night));
    if !monthly_valid || !profile_valid || !capture_ok || !legacy_ratios_ok || state.project_id != project_id
        || state.operation_id != operation
        || !operation_valid(&operation)
        || !seed_valid
        || validate_policy(&state.policy_snapshot).is_err()
        || state
            .copied_from_project_id
            .as_ref()
            .is_some_and(|id| !text_valid(id) || id == project_id)
    {
        return Err(corrupt());
    }
    // Stored actual values are authoritative; do not rerun triangular() here.
    Ok(Some(state))
}

// Validate decimal grammar without f64 rounding/overflow or normalizing manual text.
fn decimal_valid(text: &str, must_be_one: bool) -> bool {
    let (negative, unsigned) = match text.as_bytes().first() {
        Some(b'-') => (true, &text[1..]),
        Some(b'+') => (false, &text[1..]),
        _ => (false, text),
    };
    let mut parts = unsigned.split(['e', 'E']);
    let mantissa = parts.next().unwrap_or("");
    let exponent = match parts.next() {
        None => 0,
        Some(e) => match e.parse::<i32>() {
            Ok(v) => v,
            Err(_) => return false,
        },
    };
    if parts.next().is_some() {
        return false;
    }
    let mut decimal = mantissa.split('.');
    let whole = decimal.next().unwrap_or("");
    let fraction = decimal.next().unwrap_or("");
    if decimal.next().is_some()
        || whole.len() + fraction.len() == 0
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return false;
    }
    let digits = format!("{whole}{fraction}");
    let nonzero = digits.bytes().any(|b| b != b'0');
    if negative && nonzero {
        return false;
    }
    if !must_be_one {
        return true;
    }
    let significant = digits.trim_start_matches('0');
    !negative
        && significant.starts_with('1')
        && significant[1..].bytes().all(|b| b == b'0')
        && exponent as i64 + significant.len() as i64 - 1 == fraction.len() as i64
}
fn validate_ratios(ratios: &ShiftRatios) -> Result<(), String> {
    if !decimal_valid(&ratios.morning, false)
        || [&ratios.afternoon, &ratios.evening, &ratios.night]
            .iter()
            .any(|s| !decimal_valid(s, false))
    {
        return Err("LOAD_RATIO_INVALID".into());
    }
    Ok(())
}
fn effective_ratios(base: &ShiftRatios, overrides: &ShiftOverrides) -> Result<ShiftRatios, String> {
    let effective = ShiftRatios {
        morning: base.morning.clone(),
        afternoon: overrides
            .afternoon
            .clone()
            .unwrap_or_else(|| base.afternoon.clone()),
        evening: overrides
            .evening
            .clone()
            .unwrap_or_else(|| base.evening.clone()),
        night: overrides
            .night
            .clone()
            .unwrap_or_else(|| base.night.clone()),
    };
    validate_ratios(&effective)?;
    Ok(effective)
}

pub fn read_meter(
    db: &Connection,
    project_id: &str,
    meter_id: &str,
) -> Result<Option<MeterLoadState>, String> {
    let initialized = read_initialization(db, project_id)?;
    let stored:Option<(i64,String,String)>=db.query_row("SELECT revision,content_json,content_hash FROM project_meter_load WHERE project_id=?1 AND meter_id=?2",params![project_id,meter_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
    let Some((revision, json, digest)) = stored else {
        return Ok(None);
    };
    let corrupt = || "LOAD_METER_CORRUPT".to_owned();
    if hash(&json) != digest {
        return Err(corrupt());
    }
    let state: MeterLoadState = serde_json::from_str(&json).map_err(|_| corrupt())?;
    if state.project_id != project_id
        || state.meter_id != meter_id
        || state.revision != revision
        || revision < 1
        || !state.content.parameters.is_object()
        || validate_ratios(&state.inherited_ratios).is_err()
        || initialized.as_ref().is_none_or(|value|value.percentage_capture.is_none())&&!decimal_valid(&state.inherited_ratios.morning,true)
        || effective_ratios(&state.inherited_ratios, &state.content.ratio_overrides)
            .map_err(|_| corrupt())?
            != state.effective_ratios
        || initialized.as_ref().is_some_and(|s| {
            s.base_ratios != state.inherited_ratios || state.content.legacy_base_ratios.is_some()
        })
        || state
            .content
            .legacy_base_ratios
            .as_ref()
            .is_some_and(|r| r != &state.inherited_ratios)
    {
        return Err(corrupt());
    }
    Ok(Some(state))
}
/// One consistent, project-scoped snapshot; validates every persisted meter via the existing reader.
pub fn list_meters(db: &Connection, project_id: &str) -> Result<Vec<MeterLoadState>, String> {
    let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
    read_initialization(&tx, project_id)?;
    let ids = {
        let mut statement = tx.prepare("SELECT meter_id FROM project_meter_load WHERE project_id=?1 ORDER BY meter_id").map_err(|e| e.to_string())?;
        let rows = statement.query_map([project_id], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };
    let values = ids.iter().map(|id| read_meter(&tx, project_id, id)?.ok_or_else(|| "LOAD_METER_CORRUPT".into())).collect::<Result<Vec<_>, String>>()?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(values)
}

pub fn save_meter(
    db: &mut Connection,
    project_id: &str,
    meter_id: &str,
    expected_revision: Option<i64>,
    content: &MeterLoadContent,
) -> Result<MeterLoadState, String> {
    if !text_valid(meter_id) || !content.parameters.is_object() {
        return Err("LOAD_METER_INPUT_INVALID".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let initialized = read_initialization(&tx, project_id)?;
    let old = read_meter(&tx, project_id, meter_id)?;
    let mut saved_content=content.clone();
    if old.is_none() {
        if let Some(initial)=initialized.as_ref() {
            if let Some(profile)=initial.monthly_weight_profile.as_ref() {
                let parameters=saved_content.parameters.as_object_mut().ok_or("LOAD_METER_INPUT_INVALID")?;
                if !parameters.contains_key("monthlyRatiosPercent") {
                    parameters.insert("monthlyRatiosPercent".into(),serde_json::json!(profile.effective_ratios_percent));
                    parameters.insert("monthlyWeightSource".into(),monthly_source(initial).ok_or("LOAD_INITIALIZATION_CORRUPT")?);
                }
            }
        }
    }
    if let Some(source)=saved_content.parameters.get("monthlyWeightSource") {
        let initial=initialized.as_ref().ok_or("LOAD_MONTHLY_SOURCE_INVALID")?;
        if Some(source.clone())!=monthly_source(initial){return Err("LOAD_MONTHLY_SOURCE_INVALID".into());}
        if saved_content.parameters["monthlyRatiosPercent"]!=serde_json::json!(initial.monthly_weight_profile.as_ref().ok_or("LOAD_MONTHLY_SOURCE_INVALID")?.effective_ratios_percent){
            // Explicit manual weights supersede adoption metadata, never resample or overwrite input.
            saved_content.parameters.as_object_mut().unwrap().remove("monthlyWeightSource");
        }
    }
    if old.is_none() {
        if let Some(defaults)=read_defaults(&tx,project_id)? {
            let parameters=saved_content.parameters.as_object_mut().ok_or("LOAD_METER_INPUT_INVALID")?;
            let schedule=parameters.entry("productionSchedule").or_insert_with(||serde_json::json!({})).as_object_mut().ok_or("LOAD_METER_INPUT_INVALID")?;
            let initial=initialized.as_ref().ok_or("LOAD_INITIALIZATION_CORRUPT")?;
            let published=crate::load_policy::configured_schedule(&defaults.default_parameters,&effective_ratios(&initial.base_ratios,&content.ratio_overrides)?)?;
            for (key,value) in published.as_object().ok_or("LOAD_DEFAULTS_CORRUPT")? {schedule.entry(key.clone()).or_insert_with(||value.clone());}
        }
    }
    let revision = match (old.as_ref(), expected_revision) {
        (None, None) => 1,
        (Some(saved), Some(expected)) if saved.revision == expected => saved
            .revision
            .checked_add(1)
            .ok_or("LOAD_METER_REVISION_CONFLICT")?,
        _ => return Err("LOAD_METER_REVISION_CONFLICT".into()),
    };
    let inherited = if let Some(state) = initialized {
        if content.legacy_base_ratios.is_some() {
            return Err("LOAD_LEGACY_RATIOS_NOT_ALLOWED".into());
        }
        state.base_ratios
    } else {
        let base = old
            .as_ref()
            .map(|s| s.inherited_ratios.clone())
            .or_else(|| content.legacy_base_ratios.clone())
            .ok_or("LOAD_LEGACY_RATIOS_REQUIRED")?;
        if content
            .legacy_base_ratios
            .as_ref()
            .is_some_and(|r| r != &base)
        {
            return Err("LOAD_INHERITED_RATIOS_CONFLICT".into());
        }
        validate_ratios(&base)?;
        if !decimal_valid(&base.morning,true){return Err("LOAD_RATIO_INVALID".into());}
        base
    };
    let state = MeterLoadState {
        project_id: project_id.into(),
        meter_id: meter_id.into(),
        revision,
        content: saved_content,
        effective_ratios: effective_ratios(&inherited, &content.ratio_overrides)?,
        inherited_ratios: inherited,
        copied_from_project_id: old.and_then(|s| s.copied_from_project_id),
    };
    store_meter(&tx, &state)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(state)
}
fn store_meter(tx: &Transaction<'_>, state: &MeterLoadState) -> Result<(), String> {
    let json = serde_json::to_string(state).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO project_meter_load(project_id,meter_id,revision,content_json,content_hash) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(project_id,meter_id) DO UPDATE SET revision=excluded.revision,content_json=excluded.content_json,content_hash=excluded.content_hash",params![state.project_id,state.meter_id,state.revision,json,hash(&json)]).map_err(|e|e.to_string())?;
    Ok(())
}

/// Internal value-preservation primitive for a future project-copy workflow.
/// Not a new project-copy command/UI and never copies frozen runs or curves.
#[allow(dead_code)]
pub(crate) fn copy_saved_load_values(
    tx: &Transaction<'_>,
    source: &str,
    target: &str,
    operation_id: &str,
) -> Result<(), String> {
    if source == target || !operation_valid(operation_id) {
        return Err("LOAD_COPY_INPUT_INVALID".into());
    }
    let original = read_initialization(tx, source)?;
    let defaults=read_defaults(tx,source)?;
    if read_initialization(tx, target)?.is_some()
        || tx
            .query_row(
                "SELECT count(*) FROM project_meter_load WHERE project_id=?1",
                [target],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())?
            != 0
    {
        return Err("LOAD_COPY_TARGET_NOT_EMPTY".into());
    }
    let ids: Vec<String> = tx
        .prepare("SELECT meter_id FROM project_meter_load WHERE project_id=?1 ORDER BY meter_id")
        .map_err(|e| e.to_string())?
        .query_map([source], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let mut meters = Vec::new();
    for id in ids {
        let mut meter = read_meter(tx, source, &id)?.ok_or("LOAD_METER_CORRUPT")?;
        meter.project_id = target.into();
        meter.revision = 1;
        meter.copied_from_project_id = Some(source.into());
        meters.push(meter);
    }
    tx.execute_batch("SAVEPOINT load_value_copy")
        .map_err(|e| e.to_string())?;
    let result = (|| {
        if let Some(mut state) = original {
            state.project_id = target.into();
            state.operation_id = operation_id.into();
            state.copied_from_project_id = Some(source.into());
            insert_initialization(tx, &state)?;
        }
        if let Some(mut defaults)=defaults {defaults.project_id=target.into();store_defaults(tx,&defaults)?;}
        for meter in &meters {
            store_meter(tx, meter)?;
        }
        Ok(())
    })();
    match result {
        Ok(()) => tx
            .execute_batch("RELEASE load_value_copy")
            .map_err(|e| e.to_string()),
        Err(error) => {
            tx.execute_batch("ROLLBACK TO load_value_copy; RELEASE load_value_copy;")
                .map_err(|e| e.to_string())?;
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    fn month_values(state: &ProjectLoadInitialization) -> Vec<String> {
        serde_json::from_value(serde_json::to_value(state).unwrap()["monthlyMultipliers"].clone()).unwrap()
    }
    #[test]
    fn month_random_create_retry_reopen_and_manual_values_stay_fixed() {
        let path=std::env::temp_dir().join(format!("yhc-month-{}.sqlite",uuid::Uuid::new_v4()));
        let mut db=open_database(&path).unwrap();
        let req=request();
        let project=create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&req)).unwrap();
        let first=read_initialization(&db,&project.project_id).unwrap().unwrap();
        let factors=month_values(&first);
        assert_eq!(factors.len(),12);
        for (i,value) in factors.iter().enumerate() {
            assert_eq!(value,&triangular(&first.seed,&format!("month-{:02}",i+1),900_000,1_100_000));
        }
        let retry=create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&req)).unwrap();
        assert_eq!(retry.project_id,project.project_id);
        assert_eq!(read_initialization(&db,&project.project_id).unwrap(),Some(first.clone()));
        let mut manual=content();
        manual.parameters=serde_json::json!({"year":2026,"monthlyRatiosPercent":["100","101","102","103","104","105","106","107","108","109","110","111"],"fixedMonthlyEnergy":{"2026-02":"0"},"annualEnergyKwh":"1200"});
        let saved=save_meter(&mut db,&project.project_id,"m",None,&manual).unwrap();
        assert_eq!(saved.content,manual);
        let mut changed=manual.clone();changed.parameters["year"]=2027.into();
        let latest=save_meter(&mut db,&project.project_id,"m",Some(1),&changed).unwrap();
        assert_eq!(latest.content,changed);
        drop(db);
        let db=open_initialized_database(&path).unwrap();let before=db.total_changes();
        assert_eq!(read_initialization(&db,&project.project_id).unwrap(),Some(first));
        assert_eq!(read_meter(&db,&project.project_id,"m").unwrap(),Some(latest));
        assert_eq!(db.total_changes(),before);
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn month_random_old_state_has_no_backfill_and_copy_keeps_exact_values() {
        let mut db=db();let source=create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&request())).unwrap();
        let original=read_initialization(&db,&source.project_id).unwrap().unwrap();
        let target=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
        copy_saved_load_values(&tx,&source.project_id,&target.project_id,&uuid::Uuid::new_v4().to_string()).unwrap();tx.commit().unwrap();
        assert_eq!(month_values(&read_initialization(&db,&target.project_id).unwrap().unwrap()),month_values(&original));
        let mut legacy=serde_json::to_value(&original).unwrap();legacy.as_object_mut().unwrap().remove("monthlyMultipliers");
        let json=serde_json::to_string(&legacy).unwrap();
        db.execute("UPDATE project_load_initialization SET state_json=?2,state_hash=?3,monthly_multipliers_required=0 WHERE project_id=?1",params![source.project_id,json,hash(&json)]).unwrap();
        let before=db.total_changes();
        assert!(serde_json::to_value(read_initialization(&db,&source.project_id).unwrap().unwrap()).unwrap().get("monthlyMultipliers").is_none());
        assert_eq!(db.total_changes(),before);
        let old_copy=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let tx=db.transaction().unwrap();
        copy_saved_load_values(&tx,&source.project_id,&old_copy.project_id,&uuid::Uuid::new_v4().to_string()).unwrap();tx.commit().unwrap();
        assert!(serde_json::to_value(read_initialization(&db,&old_copy.project_id).unwrap().unwrap()).unwrap().get("monthlyMultipliers").is_none());
    }
    #[test]
    fn month_random_corrupt_new_state_is_rejected_not_repaired() {
        let mut db=db();let project=create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&request())).unwrap();
        let original=serde_json::to_value(read_initialization(&db,&project.project_id).unwrap().unwrap()).unwrap();
        for bad in [serde_json::Value::Null,serde_json::json!(["1.000000"]),serde_json::json!(vec!["1.100001";12]),serde_json::json!(vec!["0.899999";12]),serde_json::json!(vec!["1.0";12])] {
            let mut state=original.clone();state["monthlyMultipliers"]=bad;let json=serde_json::to_string(&state).unwrap();
            db.execute("UPDATE project_load_initialization SET state_json=?2,state_hash=?3 WHERE project_id=?1",params![project.project_id,json,hash(&json)]).unwrap();let before=db.total_changes();
            assert_eq!(read_initialization(&db,&project.project_id).unwrap_err(),"LOAD_INITIALIZATION_CORRUPT");assert_eq!(db.total_changes(),before);
        }
    }
    #[test]
    fn month_random_month_labels_are_center_weighted_and_independent_of_shift_labels() {
        let mut middle=0;let mut total=0;
        for n in 1..=2048 {
            let seed=format!("00000000-0000-4000-8000-{n:012x}");
            for month in 1..=12 {
                let factor=millionths(&triangular(&seed,&format!("month-{month:02}"),900_000,1_100_000)).unwrap();
                assert!((900_000..=1_100_000).contains(&factor));
                middle+=usize::from((950_000..=1_050_000).contains(&factor));total+=1;
            }
        }
        assert!((72..=78).contains(&(middle*100/total)));
    }
    #[test]
    fn month_random_required_marker_write_failure_rolls_back_entire_creation() {
        let mut db=db();
        db.execute_batch("CREATE TRIGGER fail_month BEFORE INSERT ON project_load_initialization WHEN NEW.monthly_multipliers_required=1 BEGIN SELECT RAISE(ABORT,'TEST_MONTH_WRITE_FAILED'); END;").unwrap();
        let req=request();assert!(create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&req)).unwrap_err().contains("TEST_MONTH_WRITE_FAILED"));
        assert_eq!(db.query_row("SELECT count(*) FROM project",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM project_load_initialization",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        db.execute_batch("DROP TRIGGER fail_month").unwrap();
        create_local_project_with_load(&mut db,"SINGLE_ENTERPRISE",Some(&req)).unwrap();
    }
    #[test]
    fn stage4d_list_meters_is_project_isolated_read_only_and_checks_saved_state() {
        let path = std::env::temp_dir().join(format!("yhc-stage4d-meters-{}.sqlite", uuid::Uuid::new_v4()));
        let mut db = open_database(&path).unwrap();
        apply_migrations(&mut db).unwrap();
        let first = create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let other = create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let one = save_meter(&mut db, &first.project_id, "one", None, &content()).unwrap();
        let two = save_meter(&mut db, &first.project_id, "two", None, &content()).unwrap();
        save_meter(&mut db, &other.project_id, "one", None, &content()).unwrap();
        let before = db.total_changes();
        assert_eq!(list_meters(&db, &first.project_id).unwrap(), vec![one.clone(), two.clone()]);
        assert_eq!(db.total_changes(), before);
        let old = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        assert!(list_meters(&db, &old.project_id).unwrap().is_empty());
        assert_eq!(list_meters(&db, "unknown").unwrap_err(), "PROJECT_NOT_FOUND");
        drop(db);
        let db = open_initialized_database(&path).unwrap();
        let before = db.total_changes();
        assert_eq!(list_meters(&db, &first.project_id).unwrap(), vec![one, two]);
        assert_eq!(list_meters(&db, &other.project_id).unwrap().len(), 1);
        assert!(list_meters(&db, &old.project_id).unwrap().is_empty());
        assert_eq!(db.total_changes(), before);
        db.execute("UPDATE project_meter_load SET content_hash=?2 WHERE project_id=?1 AND meter_id='two'", params![&first.project_id, "0".repeat(64)]).unwrap();
        assert_eq!(list_meters(&db, &first.project_id).unwrap_err(), "LOAD_METER_CORRUPT");
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
    use super::*;
    use crate::working_draft::{
        apply_migrations, create_local_project, create_local_project_with_load, open_database,
        open_initialized_database,
    };
    fn db() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        db
    }
    fn request() -> LoadInitializationRequest {
        LoadInitializationRequest {
            operation_id: uuid::Uuid::new_v4().to_string(),
            policy_snapshot: LoadPolicySnapshot {
                policy_id: "test-explicit-policy".into(),
                policy_version: "r1".into(),
                load_algorithm_version: "5.0.0".into(),
                initialization_algorithm: "SHA256_TRIANGLE_V1".into(),
                distribution: "SYMMETRIC_TRIANGLE".into(),
                ratio_decimal_places: 6,
                monthly: None,
                afternoon: RatioRange {
                    low: "0.9".into(),
                    high: "1.1".into(),
                },
                evening: RatioRange {
                    low: "0.7".into(),
                    high: "0.9".into(),
                },
                night: RatioRange {
                    low: "0.6".into(),
                    high: "0.8".into(),
                },
            },
        }
    }
    fn content() -> MeterLoadContent {
        MeterLoadContent {
            parameters: serde_json::json!({"nonProductionLoadRatio":"0.5","normalDailyVariation":"0.2","normalHourlyVariation":"0.2","custom":"原值"}),
            ratio_overrides: ShiftOverrides::default(),
            legacy_base_ratios: None,
        }
    }
    #[test]
    fn triangle_matches_independent_integer_reference_and_stays_in_approved_ranges() {
        let seed = "00000000-0000-4000-8000-000000000001";
        // Admin Python Workflow vector, same seed and default bounds.
        let expected_months=["0.991664","1.012381","0.981091","0.929926","0.996616","0.976884","0.955648","0.979604","0.993849","0.961586","1.070808","0.933396"];
        for (index,expected) in expected_months.iter().enumerate(){assert_eq!(triangular(seed,&format!("month-{:02}",index+1),900_000,1_100_000),*expected);}
        // Literal expectations from an independent Python hashlib/int reference, not this helper.
        assert_eq!(
            triangular(seed, "afternoon", 900_000, 1_100_000),
            "0.999823"
        );
        assert_eq!(triangular(seed, "evening", 700_000, 900_000), "0.859946");
        assert_eq!(triangular(seed, "night", 600_000, 800_000), "0.729680");
        let mut middle = 0;
        for number in 1..=2048 {
            let seed = format!("00000000-0000-4000-8000-{number:012x}");
            for (shift, low, high) in [
                ("afternoon", 900_000, 1_100_000),
                ("evening", 700_000, 900_000),
                ("night", 600_000, 800_000),
            ] {
                let value = millionths(&triangular(&seed, shift, low, high)).unwrap();
                assert!((low..=high).contains(&value));
                if shift == "afternoon" && (950_000..=1_050_000).contains(&value) {
                    middle += 1;
                }
            }
        }
        // A symmetric triangle places ~75% in its middle half, unlike a uniform 50%.
        assert!(
            (1400..=1700).contains(&middle),
            "middle-half count={middle}"
        );
    }
    #[test]
    fn policy_is_explicit_and_changed_policy_only_applies_to_new_operations() {
        let mut db = db();
        let req = request();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap();
        let saved = read_initialization(&db, &project.project_id).unwrap();
        let mut next = request();
        next.policy_snapshot.policy_version = "r2".into();
        let second =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&next)).unwrap();
        assert_eq!(
            read_initialization(&db, &second.project_id)
                .unwrap()
                .unwrap()
                .policy_snapshot
                .policy_version,
            "r2"
        );
        assert_eq!(
            read_initialization(&db, &project.project_id).unwrap(),
            saved
        );
        let mut invalid = request();
        invalid.policy_snapshot.policy_id.clear();
        assert_eq!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&invalid))
                .unwrap_err(),
            "LOAD_POLICY_INVALID"
        );
        invalid = request();
        invalid.policy_snapshot.afternoon.low = "1.2".into(); // Inverted range, not formerly fixed bounds.
        assert_eq!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&invalid))
                .unwrap_err(),
            "LOAD_POLICY_INVALID"
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
    }
    #[test]
    fn decimal_validation_preserves_manual_precision_zero_and_exponent_without_float_limits() {
        for value in ["0", "-0.000", "1.234567890123456789", "2E+3", "1e1000"] {
            assert!(decimal_valid(value, false), "{value}");
        }
        for value in ["NaN", "Infinity", "-0.01", "", ".", "1e", "1.2.3", "1e2e3"] {
            assert!(!decimal_valid(value, false), "{value}");
        }
        for value in ["1", "1.000000", "10e-1", "0.01e2"] {
            assert!(decimal_valid(value, true), "{value}");
        }
        for value in ["0", "-1", "1.0000001"] {
            assert!(!decimal_valid(value, true), "{value}");
        }
    }
    #[test]
    fn two_connections_retrying_one_creation_commit_exactly_one_saved_initialization() {
        let path = std::env::temp_dir().join(format!(
            "yhc-load-concurrent-{}.sqlite3",
            uuid::Uuid::new_v4()
        ));
        drop(open_database(&path).unwrap());
        let req = request();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let mut workers = Vec::new();
        for _ in 0..2 {
            let path = path.clone();
            let req = req.clone();
            let barrier = barrier.clone();
            workers.push(std::thread::spawn(move || {
                let mut db = open_initialized_database(&path).unwrap();
                barrier.wait();
                create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap()
            }));
        }
        let a = workers.remove(0).join().unwrap();
        let b = workers.remove(0).join().unwrap();
        assert_eq!(a, b);
        let db = open_initialized_database(&path).unwrap();
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM project_load_initialization",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn two_connections_cannot_overwrite_a_stale_meter_revision() {
        let path = std::env::temp_dir().join(format!(
            "yhc-load-revision-{}.sqlite3",
            uuid::Uuid::new_v4()
        ));
        let mut a = open_database(&path).unwrap();
        let project =
            create_local_project_with_load(&mut a, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        save_meter(&mut a, &project.project_id, "meter", None, &content()).unwrap();
        let mut b = open_initialized_database(&path).unwrap();
        let mut changed = content();
        changed.ratio_overrides.night = Some("0".into());
        let saved = save_meter(&mut a, &project.project_id, "meter", Some(1), &changed).unwrap();
        assert_eq!(
            save_meter(&mut b, &project.project_id, "meter", Some(1), &content()).unwrap_err(),
            "LOAD_METER_REVISION_CONFLICT"
        );
        assert_eq!(
            read_meter(&b, &project.project_id, "meter").unwrap(),
            Some(saved)
        );
        drop(a);
        drop(b);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn failed_meter_update_keeps_previous_complete_content_and_revision() {
        let mut db = db();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let saved = save_meter(&mut db, &project.project_id, "meter", None, &content()).unwrap();
        db.execute_batch("CREATE TRIGGER fail_meter BEFORE UPDATE ON project_meter_load BEGIN SELECT RAISE(ABORT,'test-meter-write-failed'); END;").unwrap();
        let mut changed = content();
        changed.ratio_overrides.afternoon = Some("0".into());
        assert!(
            save_meter(&mut db, &project.project_id, "meter", Some(1), &changed)
                .unwrap_err()
                .contains("test-meter-write-failed")
        );
        assert_eq!(
            read_meter(&db, &project.project_id, "meter").unwrap(),
            Some(saved)
        );
    }
    #[test]
    fn copy_savepoint_does_not_leave_marker_or_state_when_meter_write_fails() {
        let mut db = db();
        let source =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        save_meter(&mut db, &source.project_id, "meter", None, &content()).unwrap();
        let target = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        db.execute_batch("CREATE TRIGGER fail_copy BEFORE INSERT ON project_meter_load BEGIN SELECT RAISE(ABORT,'test-copy-write-failed'); END;").unwrap();
        let tx = db.transaction().unwrap();
        assert!(
            copy_saved_load_values(
                &tx,
                &source.project_id,
                &target.project_id,
                &uuid::Uuid::new_v4().to_string()
            )
            .unwrap_err()
            .contains("test-copy-write-failed")
        );
        tx.commit().unwrap();
        assert_eq!(read_initialization(&db, &target.project_id).unwrap(), None);
        assert_eq!(read_meter(&db, &target.project_id, "meter").unwrap(), None);
    }
    #[test]
    fn invalid_or_corrupt_meter_is_not_silently_overwritten() {
        let mut db = db();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let mut invalid = content();
        invalid.ratio_overrides.afternoon = Some("NaN".into());
        assert_eq!(
            save_meter(&mut db, &project.project_id, "meter", None, &invalid).unwrap_err(),
            "LOAD_RATIO_INVALID"
        );
        assert_eq!(read_meter(&db, &project.project_id, "meter").unwrap(), None);
        save_meter(&mut db, &project.project_id, "meter", None, &content()).unwrap();
        db.execute(
            "UPDATE project_meter_load SET content_json='{}' WHERE project_id=?1",
            [&project.project_id],
        )
        .unwrap();
        assert_eq!(
            read_meter(&db, &project.project_id, "meter").unwrap_err(),
            "LOAD_METER_CORRUPT"
        );
        assert_eq!(
            save_meter(&mut db, &project.project_id, "meter", Some(1), &content()).unwrap_err(),
            "LOAD_METER_CORRUPT"
        );
    }
    #[test]
    fn create_retry_binds_operation_to_one_project_and_exact_policy() {
        let mut db = db();
        let req = request();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap();
        let saved = read_initialization(&db, &project.project_id)
            .unwrap()
            .unwrap();
        assert_eq!(saved.base_ratios.morning, "1.000000");
        assert_eq!(saved.policy_snapshot, req.policy_snapshot);
        assert_eq!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap(),
            project
        );
        assert_eq!(
            read_initialization(&db, &project.project_id)
                .unwrap()
                .unwrap(),
            saved
        );
        let mut changed = req.clone();
        changed.policy_snapshot.policy_version = "r2".into();
        assert_eq!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&changed))
                .unwrap_err(),
            "LOAD_OPERATION_CONFLICT"
        );
        assert_eq!(
            create_local_project_with_load(&mut db, "REGIONAL", Some(&req)).unwrap_err(),
            "LOAD_OPERATION_CONFLICT"
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn failed_initialization_rolls_back_project_and_marker_and_same_operation_can_retry() {
        let mut db = db();
        let req = request();
        db.execute_batch("CREATE TRIGGER fail_load BEFORE INSERT ON project_load_initialization BEGIN SELECT RAISE(ABORT,'test-load-write-failed'); END;").unwrap();
        assert!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req))
                .unwrap_err()
                .contains("test-load-write-failed")
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM project_load_initialization",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        db.execute_batch("DROP TRIGGER fail_load;").unwrap();
        create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap();
    }
    #[test]
    fn reopen_keeps_saved_seed_policy_ratios_and_manual_parameters() {
        let path = std::env::temp_dir().join(format!("yhc-load-{}.sqlite3", uuid::Uuid::new_v4()));
        let mut db = open_database(&path).unwrap();
        let req = request();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap();
        let before = read_initialization(&db, &project.project_id).unwrap();
        let mut config = content();
        config.ratio_overrides.afternoon = Some("0".into());
        let meter = save_meter(&mut db, &project.project_id, "meter-1", None, &config).unwrap();
        drop(db);
        let db = open_initialized_database(&path).unwrap();
        assert_eq!(
            read_initialization(&db, &project.project_id).unwrap(),
            before
        );
        assert_eq!(
            read_meter(&db, &project.project_id, "meter-1").unwrap(),
            Some(meter)
        );
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn old_project_and_new_old_project_meter_never_initialize_or_normalize_existing_values() {
        let mut db = db();
        let old = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        assert_eq!(read_initialization(&db, &old.project_id).unwrap(), None);
        let mut config = content();
        config.legacy_base_ratios = Some(ShiftRatios {
            morning: "1".into(),
            afternoon: "1.23456789".into(),
            evening: "0".into(),
            night: "0.745678901".into(),
        });
        let saved = save_meter(&mut db, &old.project_id, "legacy-meter", None, &config).unwrap();
        assert_eq!(
            saved.effective_ratios,
            config.legacy_base_ratios.clone().unwrap()
        );
        assert_eq!(saved.content, config);
        assert_eq!(read_initialization(&db, &old.project_id).unwrap(), None);
    }
    #[test]
    fn meters_are_project_scoped_inherit_once_and_manual_zero_does_not_change_other_values() {
        let mut db = db();
        let a =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let b =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let base = read_initialization(&db, &a.project_id)
            .unwrap()
            .unwrap()
            .base_ratios;
        let one = save_meter(&mut db, &a.project_id, "one", None, &content()).unwrap();
        let two = save_meter(&mut db, &a.project_id, "two", None, &content()).unwrap();
        assert_eq!(one.effective_ratios, base);
        let other = save_meter(&mut db, &b.project_id, "one", None, &content()).unwrap();
        let mut manual = content();
        manual.ratio_overrides.afternoon = Some("0".into());
        manual.ratio_overrides.night = Some("1.2345678901".into());
        let edited = save_meter(&mut db, &a.project_id, "one", Some(1), &manual).unwrap();
        assert_eq!(edited.effective_ratios.afternoon, "0");
        assert_eq!(edited.effective_ratios.night, "1.2345678901");
        assert_eq!(edited.effective_ratios.morning, "1.000000");
        assert_eq!(read_meter(&db, &a.project_id, "two").unwrap(), Some(two));
        assert_eq!(read_meter(&db, &b.project_id, "one").unwrap(), Some(other));
        assert_eq!(
            read_initialization(&db, &a.project_id)
                .unwrap()
                .unwrap()
                .base_ratios,
            base
        );
        assert_eq!(
            save_meter(&mut db, &a.project_id, "one", Some(1), &content()).unwrap_err(),
            "LOAD_METER_REVISION_CONFLICT"
        );
    }
    #[test]
    fn initialized_missing_or_corrupt_state_errors_and_never_repairs_or_rerandomizes() {
        let mut db = db();
        let req = request();
        let project =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap();
        db.execute(
            "UPDATE project_load_initialization SET state_json='{}' WHERE project_id=?1",
            [&project.project_id],
        )
        .unwrap();
        assert_eq!(
            read_initialization(&db, &project.project_id).unwrap_err(),
            "LOAD_INITIALIZATION_CORRUPT"
        );
        db.execute(
            "DELETE FROM project_load_initialization WHERE project_id=?1",
            [&project.project_id],
        )
        .unwrap();
        assert_eq!(
            read_initialization(&db, &project.project_id).unwrap_err(),
            "LOAD_INITIALIZATION_CORRUPT"
        );
        assert_eq!(
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&req)).unwrap_err(),
            "LOAD_INITIALIZATION_CORRUPT"
        );
        assert!(save_meter(&mut db, &project.project_id, "meter", None, &content()).is_err());
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM project_load_initialization",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
    }
    #[test]
    fn copy_preserves_actual_values_and_meter_parameters_not_full_project_or_curve_identity() {
        let mut db = db();
        let source =
            create_local_project_with_load(&mut db, "SINGLE_ENTERPRISE", Some(&request())).unwrap();
        let mut manual = content();
        manual.ratio_overrides.evening = Some("0".into());
        let meter = save_meter(&mut db, &source.project_id, "meter", None, &manual).unwrap();
        let original = read_initialization(&db, &source.project_id)
            .unwrap()
            .unwrap();
        let target = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let tx = db.transaction().unwrap();
        copy_saved_load_values(
            &tx,
            &source.project_id,
            &target.project_id,
            &uuid::Uuid::new_v4().to_string(),
        )
        .unwrap();
        tx.commit().unwrap();
        let copied = read_initialization(&db, &target.project_id)
            .unwrap()
            .unwrap();
        assert_eq!(copied.seed, original.seed);
        assert_eq!(copied.base_ratios, original.base_ratios);
        assert_eq!(copied.policy_snapshot, original.policy_snapshot);
        assert_eq!(
            copied.copied_from_project_id,
            Some(source.project_id.clone())
        );
        let copied_meter = read_meter(&db, &target.project_id, "meter")
            .unwrap()
            .unwrap();
        assert_eq!(copied_meter.content, meter.content);
        assert_eq!(copied_meter.effective_ratios, meter.effective_ratios);
        assert_eq!(copied_meter.copied_from_project_id, Some(source.project_id));
    }
}
