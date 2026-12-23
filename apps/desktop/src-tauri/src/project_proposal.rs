//! Desktop application workflow for immutable selections of completed project runs.
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::working_draft::{self, DraftContent, ProjectWorkingDraft};

pub(crate) mod meter;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum Basis {
    #[default]
    Investor,
    Market,
}

impl Basis {
    fn as_str(self) -> &'static str {
        match self {
            Self::Investor => "INVESTOR",
            Self::Market => "MARKET",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Photo {
    name: String,
    data_url: String,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SettingsContent {
    owner: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    industry: String,
    introduction: String,
    photos: Vec<Photo>,
    selected_month: Option<u8>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    revision: i64,
    content: SettingsContent,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Capacity {
    label: String,
    value: String,
    unit: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Display {
    capacities: Vec<Capacity>,
    irr: Option<String>,
    payback: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Proposal {
    proposal_id: String,
    number: i64,
    adopted_at: String,
    project_version_id: String,
    draft_revision: i64,
    archive_sha256: String,
    basis: Basis,
    #[serde(flatten)]
    display: Display,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProposalOpen {
    proposal: Proposal,
    draft: ProjectWorkingDraft,
    archive: Value,
    archive_sha256: String,
    settings: Settings,
}

impl ProposalOpen {
    pub(crate) fn archived_draft(&self) -> &ProjectWorkingDraft {
        &self.draft
    }
}

fn require_project(db: &Connection, project: &str) -> Result<(), String> {
    require_id(project)?;
    working_draft::require_active_project(db, project)?;
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1)",
            [project],
            |r| r.get(0),
        )
        .map_err(|error| error.to_string())?;
    if !exists {
        return Err("PROJECT_NOT_FOUND".into());
    }
    Ok(())
}

fn require_id(id: &str) -> Result<(), String> {
    if uuid::Uuid::parse_str(id).is_err() {
        return Err("PROJECT_PROPOSAL_REQUEST_INVALID".into());
    }
    Ok(())
}

fn decode_proposal(row: &rusqlite::Row<'_>) -> rusqlite::Result<Proposal> {
    fn decode<T: serde::de::DeserializeOwned>(column: usize, text: &str) -> rusqlite::Result<T> {
        serde_json::from_str(text).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })
    }
    let basis: String = row.get(6)?;
    Ok(Proposal {
        proposal_id: row.get(0)?,
        number: row.get(1)?,
        adopted_at: row.get(2)?,
        project_version_id: row.get(3)?,
        draft_revision: row.get(4)?,
        archive_sha256: row.get(5)?,
        basis: decode(6, &format!("\"{basis}\""))?,
        display: decode(7, &row.get::<_, String>(7)?)?,
    })
}

fn list(db: &Connection, project: &str) -> Result<Vec<Proposal>, String> {
    let tx = db
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    require_project(&tx, project)?;
    let rows = {
        let mut statement = tx.prepare(
            "SELECT proposal_id,number,adopted_at,project_version_id,draft_revision,archive_sha256,basis,display_json
             FROM project_proposal WHERE project_id=?1 ORDER BY number DESC",
        ).map_err(|error| error.to_string())?;
        statement
            .query_map([project], decode_proposal)
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| error.to_string())?
    };
    tx.commit().map_err(|error| error.to_string())?;
    Ok(rows)
}

pub(crate) fn read_exact_archive(
    db: &Connection,
    project: &str,
    version: &str,
    expected_sha: &str,
) -> Result<(ProjectWorkingDraft, Value), String> {
    let (raw, sha, saved_at): (String, String, String) = db.query_row(
        "SELECT a.payload_json,a.payload_sha256,a.created_at FROM project_coupling_archive a
         JOIN project_version v USING(project_version_id) WHERE v.project_id=?1 AND v.project_version_id=?2",
        params![project, version], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ).optional().map_err(|error| error.to_string())?.ok_or("PROJECT_PROPOSAL_RESULT_MISMATCH")?;
    if sha != expected_sha {
        return Err("PROJECT_PROPOSAL_RESULT_MISMATCH".into());
    }
    if crate::portable::digest(raw.as_bytes()) != sha {
        return Err("PROJECT_ARCHIVE_CORRUPT".into());
    }
    let archive = crate::project_payload_store::decode(db, &raw)?;
    let bad = || "PROJECT_ARCHIVE_CORRUPT".to_owned();
    if archive["schemaVersion"] != 1
        || archive["projectId"] != project
        || archive["projectVersionId"] != version
        || archive["createdAt"] != saved_at
    {
        return Err(bad());
    }
    let revision = archive["draftRevision"]
        .as_i64()
        .filter(|value| *value > 0)
        .ok_or_else(bad)?;
    let content = DraftContent::deserialize(&archive["content"]).map_err(|_| bad())?;
    if !matches!(&content, DraftContent::V4(value) if value.coupling_workspace.is_some()) {
        return Err(bad());
    }
    working_draft::validate_content(&content).map_err(|_| bad())?;
    if archive["inputFingerprint"] != crate::project_coupling::input_fingerprint(&content)? {
        return Err(bad());
    }
    let draft = ProjectWorkingDraft {
        project_id: project.into(),
        revision,
        saved_at,
        content,
    };
    if let Some(projection) = crate::project_payload_store::projection(&raw)? {
        crate::project_calculation_receipts::verify_complete_display(&projection, &archive)?;
    } else {
        // Legacy archives lack a persisted display proof. Apply the same full
        // qualification as the original saved-project workflow.
        crate::project_calculation_receipts::ProjectCalculationReceipts::prepare_opened(
            "proposal-read",
            json!({"draft":draft,"archive":archive,"archiveSha256":sha}),
        )?;
    }
    Ok((draft, archive))
}

fn display_from_archive(archive: &Value, basis: Basis) -> Result<Display, String> {
    let calculation = &archive["calculation"];
    let actual = &calculation["selection"]["actual"];
    let bad = || "PROJECT_ARCHIVE_CORRUPT".to_owned();
    let physical_id = actual["physicalRequestId"].as_str().ok_or_else(bad)?;
    let finance_id = actual["financeRequestId"].as_str().ok_or_else(bad)?;
    let models = calculation["records"][physical_id]["result"]["models"]
        .as_array()
        .ok_or_else(bad)?;
    let financial = &calculation["records"][finance_id]["result"];
    let (views, payback_field) = match basis {
        Basis::Investor => ("views", "projectDynamicPayback"),
        Basis::Market => ("cashViews", "projectPayback"),
    };
    let combined = financial[views]
        .as_array()
        .and_then(|views| views.iter().find(|v| v["scopeCode"] == "COMBINED"))
        .ok_or("PROJECT_PROPOSAL_BASIS_UNAVAILABLE")?;
    let metric = |field: &str| {
        combined["metrics"][field]["value"].as_str().map(str::to_owned)
    };
    let mut capacities = Vec::new();
    for model in models {
        let label = match model["modelCode"].as_str() {
            Some("WIND") => "风电",
            Some("PV") => "光伏",
            Some("DIESEL") => "柴油发电",
            Some("STORAGE") => "储能",
            Some("CHARGING") => "充电",
            _ => return Err(bad()),
        };
        for (field, unit) in [("capacityKw", "kW"), ("capacityKwh", "kWh")] {
            if let Some(value) = model["physical"][field].as_str() {
                capacities.push(Capacity {
                    label: label.into(),
                    value: value.into(),
                    unit: unit.into(),
                });
            }
        }
    }
    Ok(Display {
        capacities,
        irr: metric("projectIrr"),
        payback: metric(payback_field),
    })
}

fn require_revision(
    db: &Connection,
    project: &str,
    expected: i64,
) -> Result<working_draft::StoredDraftHeader, String> {
    let header =
        working_draft::stored_draft_header(db, project)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    if header.revision != expected {
        return Err("DRAFT_REVISION_CONFLICT".into());
    }
    Ok(header)
}

fn adopt(
    db: &mut Connection,
    project: &str,
    expected: i64,
    version: &str,
    sha: &str,
    basis: Basis,
) -> Result<Proposal, String> {
    require_id(project)?;
    require_id(version)?;
    if expected < 1 || !crate::portable::valid_hash(sha) {
        return Err("PROJECT_PROPOSAL_REQUEST_INVALID".into());
    }
    require_revision(db, project, expected)?;
    let (draft, archive) = read_exact_archive(db, project, version, sha)?;
    if draft.revision != expected {
        return Err("PROJECT_PROPOSAL_RESULT_MISMATCH".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let current = require_revision(&tx, project, expected)?;
    if archive["inputFingerprint"] != current.logical_sha256 {
        let checked = working_draft::open_checked_working_draft(&tx, project)?
            .ok_or("PROJECT_WORKSPACE_REQUIRED")?;
        if checked.draft().content != draft.content {
            return Err("PROJECT_PROPOSAL_RESULT_MISMATCH".into());
        }
    }
    if let Some(existing) = tx.query_row(
        "SELECT proposal_id,number,adopted_at,project_version_id,draft_revision,archive_sha256,basis,display_json
         FROM project_proposal WHERE project_id=?1 AND project_version_id=?2",
        params![project, version], decode_proposal,
    ).optional().map_err(|error| error.to_string())? {
        return Ok(existing);
    }
    let display = display_from_archive(&archive, basis)?;
    let (number, adopted_at): (i64, String) = tx.query_row(
        "SELECT COALESCE(MAX(number),0)+1,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM project_proposal WHERE project_id=?1",
        [project], |r| Ok((r.get(0)?, r.get(1)?)),
    ).map_err(|error| error.to_string())?;
    let settings = read_settings_in(&tx, project)?;
    let proposal = Proposal {
        proposal_id: uuid::Uuid::new_v4().to_string(),
        number,
        adopted_at,
        project_version_id: version.into(),
        draft_revision: expected,
        archive_sha256: sha.into(),
        basis,
        display,
    };
    tx.execute(
        "INSERT INTO project_proposal(proposal_id,project_id,number,adopted_at,project_version_id,draft_revision,archive_sha256,basis,display_json,settings_json)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![proposal.proposal_id,project,proposal.number,proposal.adopted_at,version,expected,sha,basis.as_str(),
                serde_json::to_string(&proposal.display).map_err(|error| error.to_string())?,
                serde_json::to_string(&settings).map_err(|error| error.to_string())?],
    ).map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(proposal)
}

fn read(db: &Connection, project: &str, proposal_id: &str) -> Result<ProposalOpen, String> {
    let tx=db.unchecked_transaction().map_err(|error|error.to_string())?;
    let value=read_in_snapshot(&tx,project,proposal_id)?;
    tx.commit().map_err(|error|error.to_string())?;Ok(value)
}
pub(crate) fn read_in_snapshot(db:&Connection,project:&str,proposal_id:&str)->Result<ProposalOpen,String>{
    require_id(proposal_id)?;
    require_project(db, project)?;
    let (proposal, settings_json): (Proposal, String) = db.query_row(
        "SELECT proposal_id,number,adopted_at,project_version_id,draft_revision,archive_sha256,basis,display_json,settings_json
         FROM project_proposal WHERE project_id=?1 AND proposal_id=?2",
        params![project, proposal_id], |row| Ok((decode_proposal(row)?,row.get(8)?)),
    ).optional().map_err(|error| error.to_string())?.ok_or("PROJECT_PROPOSAL_NOT_FOUND")?;
    let (draft, archive) = read_exact_archive(
        db,
        project,
        &proposal.project_version_id,
        &proposal.archive_sha256,
    )?;
    if draft.revision != proposal.draft_revision {
        return Err("PROJECT_ARCHIVE_CORRUPT".into());
    }
    let settings =
        serde_json::from_str(&settings_json).map_err(|_| "PROJECT_PROPOSAL_SETTINGS_CORRUPT")?;
    let archive_sha256 = proposal.archive_sha256.clone();
    Ok(ProposalOpen {
        proposal,
        draft,
        archive,
        archive_sha256,
        settings,
    })
}

fn edit(
    db: &mut Connection,
    project: &str,
    proposal: &str,
    expected: i64,
) -> Result<ProjectWorkingDraft, String> {
    require_revision(db, project, expected)?;
    let opened = read(db, project, proposal)?;
    working_draft::restore_proposal_working_draft(db, expected, &opened)
}

fn read_settings_in(db: &Connection, project: &str) -> Result<Settings, String> {
    let row: Option<(i64, String)> = db
        .query_row(
            "SELECT revision,content_json FROM project_proposal_settings WHERE project_id=?1",
            [project],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    match row {
        None => Ok(Settings::default()),
        Some((revision, content)) => Ok(Settings {
            revision,
            content: serde_json::from_str(&content)
                .map_err(|_| "PROJECT_PROPOSAL_SETTINGS_CORRUPT")?,
        }),
    }
}

fn read_settings(db: &Connection, project: &str) -> Result<Settings, String> {
    require_project(db, project)?;
    read_settings_in(db, project)
}

fn validate_settings(content: &SettingsContent) -> Result<(), String> {
    const MAX_PHOTO: usize = 2 * 1024 * 1024;
    const MAX_ALL_PHOTOS: usize = 8 * 1024 * 1024;
    if content.owner.chars().count() > 160
        || content.industry.chars().count() > 60
        || content.introduction.chars().count() > 4000
        || content.photos.len() > 8
        || content
            .selected_month
            .is_some_and(|month| !(1..=12).contains(&month))
    {
        return Err("PROJECT_PROPOSAL_SETTINGS_INVALID".into());
    }
    let mut total = 0;
    for photo in &content.photos {
        let bad = || "PROJECT_PROPOSAL_PHOTO_INVALID".to_owned();
        if photo.name.trim().is_empty()
            || photo.name.chars().count() > 240
            || photo.name.chars().any(char::is_control)
        {
            return Err(bad());
        }
        let (mime, encoded) = photo.data_url.split_once(',').ok_or_else(bad)?;
        let signature = match mime {
            "data:image/png;base64" => b"\x89PNG\r\n\x1a\n".as_slice(),
            "data:image/jpeg;base64" => b"\xff\xd8\xff".as_slice(),
            _ => return Err(bad()),
        };
        if encoded.len() > MAX_PHOTO.div_ceil(3) * 4 {
            return Err(bad());
        }
        let bytes = STANDARD.decode(encoded).map_err(|_| bad())?;
        total += bytes.len();
        if bytes.len() <= signature.len()
            || bytes.len() > MAX_PHOTO
            || total > MAX_ALL_PHOTOS
            || !bytes.starts_with(signature)
        {
            return Err(bad());
        }
    }
    Ok(())
}

fn save_settings(
    db: &mut Connection,
    project: &str,
    expected: i64,
    content: SettingsContent,
) -> Result<Settings, String> {
    validate_settings(&content)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    require_project(&tx, project)?;
    let current = read_settings_in(&tx, project)?;
    if current.revision != expected {
        return Err("PROJECT_PROPOSAL_SETTINGS_CONFLICT".into());
    }
    if current.content == content {
        return Ok(current);
    }
    let revision = current.revision + 1;
    let raw = serde_json::to_string(&content).map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO project_proposal_settings(project_id,revision,content_json) VALUES(?1,?2,?3)
         ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision,content_json=excluded.content_json",
        params![project, revision, raw],
    ).map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(Settings { revision, content })
}

#[tauri::command]
pub(crate) async fn list_project_proposals(
    store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String,
) -> Result<Vec<Proposal>, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        list(
            &working_draft::open_initialized_database(&path)?,
            &project_id,
        )
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn adopt_project_proposal(
    store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String,
    expected_draft_revision: i64,
    project_version_id: String,
    archive_sha256: String,
    basis: Option<Basis>,
) -> Result<Proposal, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        adopt(
            &mut working_draft::open_initialized_database(&path)?,
            &project_id,
            expected_draft_revision,
            &project_version_id,
            &archive_sha256,
            basis.unwrap_or_default(),
        )
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn read_project_proposal(
    store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String,
    proposal_id: String,
) -> Result<ProposalOpen, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read(
            &working_draft::open_initialized_database(&path)?,
            &project_id,
            &proposal_id,
        )
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn edit_from_project_proposal(
    window: tauri::Window,
    store: tauri::State<'_, crate::LocalStorePath>,
    receipts: tauri::State<'_, crate::ProjectReceipts>,
    inputs: tauri::State<'_, std::sync::Arc<crate::project_coupling::InputRegistry>>,
    project_id: String,
    proposal_id: String,
    expected_draft_revision: i64,
) -> Result<ProjectWorkingDraft, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    let owner = window.label().to_owned();
    let receipts = receipts.inner().clone();
    let inputs = inputs.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let restored = edit(
            &mut working_draft::open_initialized_database(&path)?,
            &project_id,
            &proposal_id,
            expected_draft_revision,
        )?;
        if let Ok(mut records) = receipts.lock() {
            records.cancel(&owner);
        }
        inputs.clear(&owner);
        Ok(restored)
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn read_project_proposal_settings(
    store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String,
) -> Result<Settings, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_settings(
            &working_draft::open_initialized_database(&path)?,
            &project_id,
        )
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn save_project_proposal_settings(
    store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String,
    expected_revision: i64,
    content: SettingsContent,
) -> Result<Settings, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_settings(
            &mut working_draft::open_initialized_database(&path)?,
            &project_id,
            expected_revision,
            content,
        )
    })
    .await
    .map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local_project() -> (Connection, String) {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let project = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        (db, project.project_id)
    }

    #[test]
    fn settings_saves_use_a_project_revision_and_validate_photo_type() {
        let (mut db, project) = local_project();
        let initial = read_settings(&db, &project).unwrap();
        assert_eq!(initial.revision, 0);
        assert!(initial.content.photos.is_empty());
        let content = SettingsContent {
            owner: "海风项目部".into(),
            introduction: "以完整年度为测算范围。".into(),
            selected_month: Some(8),
            ..SettingsContent::default()
        };
        let saved = save_settings(&mut db, &project, 0, content.clone()).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(read_settings(&db, &project).unwrap(), saved);
        assert_eq!(
            save_settings(&mut db, &project, 0, SettingsContent::default()).unwrap_err(),
            "PROJECT_PROPOSAL_SETTINGS_CONFLICT"
        );
        let mut bad = content;
        bad.photos.push(Photo {
            name: "偽装图片.png".into(),
            data_url: "data:image/png;base64,PHN2Zz4=".into(),
        });
        assert_eq!(
            save_settings(&mut db, &project, 1, bad).unwrap_err(),
            "PROJECT_PROPOSAL_PHOTO_INVALID"
        );
        assert_eq!(read_settings(&db, &project).unwrap(), saved);
    }

    #[test]
    fn proposal_requires_the_selected_finance_view_without_using_the_other_basis() {
        let archive = serde_json::json!({"calculation":{
            "selection":{"actual":{"physicalRequestId":"p","financeRequestId":"f"}},
            "records":{
                "p":{"result":{"models":[{"modelCode":"PV","physical":{"capacityKw":"10"}}]}},
                "f":{"result":{"views":[{"scopeCode":"COMBINED","metrics":{"projectIrr":{"value":"0.12"},"projectDynamicPayback":{"value":"7"}}}]}}
            }
        }});
        let investor = display_from_archive(&archive, Basis::Investor).unwrap();
        assert_eq!(investor.irr.as_deref(), Some("0.12"));
        assert_eq!(investor.payback.as_deref(), Some("7"));
        assert_eq!(display_from_archive(&archive, Basis::Market).err().as_deref(), Some("PROJECT_PROPOSAL_BASIS_UNAVAILABLE"));
    }

    #[test]
    fn project_without_an_archive_cannot_adopt_and_has_no_proposals() {
        let (mut db, project) = local_project();
        let source: DraftContent = serde_json::from_value(serde_json::json!({
            "schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"项目测试",
            "geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,
            "couplingWorkspace":crate::project_coupling::empty_workspace("2026-11")
        }))
        .unwrap();
        working_draft::save_working_draft(&mut db, &project, None, &source).unwrap();
        let version = uuid::Uuid::new_v4().to_string();
        assert_eq!(
            adopt(
                &mut db,
                &project,
                1,
                &version,
                &"a".repeat(64),
                Basis::Investor
            )
            .unwrap_err(),
            "PROJECT_PROPOSAL_RESULT_MISMATCH"
        );
        assert_eq!(
            adopt(
                &mut db,
                &project,
                2,
                &version,
                &"a".repeat(64),
                Basis::Investor
            )
            .unwrap_err(),
            "DRAFT_REVISION_CONFLICT"
        );
        assert!(list(&db, &project).unwrap().is_empty());
    }

    #[test]
    fn formal_sample_projects_keep_adopted_archives_exact() {
        use std::path::Path;
        const ORIGINAL_CLONE: &str =
            "C:/example/YHC-Proposal-First-Slice-20261108/sample-session/desktop-local.sqlite3";
        const BASE: &str = "C:/example/YHC-Proposal-First-Slice-20261108";
        let Ok(sample) = std::env::var("YHC_PROPOSAL_SAMPLE_DB") else {
            return;
        };
        const BRANCH_CLONE: &str =
            "C:/example/YHC-Proposal-First-Slice-20261108/sample-branch-session/desktop-local.sqlite3";
        let branch = sample == BRANCH_CLONE;
        let clone = if branch { BRANCH_CLONE } else { ORIGINAL_CLONE };
        let expected = Path::new(clone);
        for candidate in [Path::new(BASE), expected.parent().unwrap(), expected] {
            let metadata = std::fs::symlink_metadata(candidate).unwrap();
            assert!(!metadata.file_type().is_symlink());
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                assert_eq!(
                    metadata.file_attributes() & 0x400,
                    0,
                    "Sample path must not use a reparse point"
                );
            }
        }
        assert_eq!(
            std::fs::canonicalize(&sample).unwrap(),
            std::fs::canonicalize(expected).unwrap(),
            "Sample must be the designated clone"
        );
        assert!(
            !Path::new(&format!("{clone}-wal")).exists(),
            "Supply a checkpointed sample clone"
        );
        let flags =
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI;
        let source =
            Connection::open_with_flags(format!("file:/{clone}?mode=ro&immutable=1"), flags)
                .unwrap();
        let temporary = tempfile::tempdir_in(BASE).unwrap();
        let db_path = temporary.path().join("proposal-test.sqlite3");
        source
            .execute("VACUUM INTO ?1", [db_path.to_str().unwrap()])
            .unwrap();
        drop(source);
        let mut db = working_draft::open_database(&db_path).unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let projects = crate::project_payload_store::list_summaries(&db).unwrap();
        let mut samples = 0;
        for (label, project) in [
            ("湖南项目样本", "0edc58cb-4e98-48fa-bf5b-1ae8bacbdbf8"),
            ("广东项目样本", "cb367ceb-c578-4a70-afc6-5b0ff1f6586f"),
        ] {
            if branch && label != "广东项目样本" {
                continue;
            }
            assert!(
                projects
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|row| row["displayName"] == label && row["projectId"] == project),
                "{label}: missing exact sample project"
            );
            let current = crate::project_coupling::open_project(&db, project).unwrap();
            let revision = current["draft"]["revision"].as_i64().unwrap();
            let archive = &current["archive"];
            assert_eq!(
                archive["draftRevision"].as_i64(),
                Some(revision),
                "{label}: saved result revision"
            );
            assert!(
                current["draft"]["content"] == archive["content"],
                "{label}: exact input match"
            );
            let version = archive["projectVersionId"].as_str().unwrap();
            let sha = current["archiveSha256"].as_str().unwrap();
            let existing = list(&db, project).unwrap();
            let original = if branch {
                assert_eq!(existing.len(), 1);
                assert_eq!(existing[0].number, 1);
                assert_ne!(existing[0].project_version_id, version);
                let saved = read(&db, project, &existing[0].proposal_id).unwrap();
                assert_ne!(saved.archive_sha256, sha);
                Some(saved)
            } else {
                None
            };
            let before = read_settings(&db, project).unwrap();
            let mut settings = before.content.clone();
            settings.owner = "验收样本业主".into();
            settings.selected_month = Some(6);
            let adopted_settings =
                save_settings(&mut db, project, before.revision, settings).unwrap();
            let basis = if samples == 0 {
                Basis::Investor
            } else {
                Basis::Market
            };
            let first = adopt(&mut db, project, revision, version, sha, basis).unwrap();
            let retry = adopt(&mut db, project, revision, version, sha, basis).unwrap();
            assert_eq!(first, retry);
            assert_eq!(
                first.number,
                existing.first().map_or(1, |previous| previous.number + 1)
            );
            assert_eq!(first.basis, basis);
            assert!(!first.display.capacities.is_empty());
            let frozen = read(&db, project, &first.proposal_id).unwrap();
            assert_eq!(frozen.settings, adopted_settings);
            assert!(
                frozen.archive == *archive,
                "{label}: original archive changed"
            );
            let editable = edit(&mut db, project, &first.proposal_id, revision).unwrap();
            assert_eq!(editable.revision, revision + 1);
            assert!(
                editable.content == frozen.draft.content,
                "{label}: editable clone diverged"
            );
            let mut changed = editable.content;
            if let DraftContent::V4(content) = &mut changed {
                content.project_name = "草稿编辑验证".into();
            }
            working_draft::save_working_draft(&mut db, project, Some(editable.revision), &changed)
                .unwrap();
            save_settings(&mut db, project, adopted_settings.revision, before.content).unwrap();
            let reopened = read(&db, project, &first.proposal_id).unwrap();
            assert!(
                reopened.archive == frozen.archive && reopened.draft == frozen.draft,
                "{label}: frozen archive or draft changed after editing"
            );
            assert_eq!(reopened.archive_sha256, sha);
            assert_eq!(reopened.settings, adopted_settings);
            assert_eq!(list(&db, project).unwrap().len(), existing.len() + 1);
            assert_eq!(
                adopt(&mut db, project, revision + 2, version, sha, basis).unwrap_err(),
                "PROJECT_PROPOSAL_RESULT_MISMATCH"
            );
            if let Some(original) = original {
                let untouched = read(&db, project, &original.proposal.proposal_id).unwrap();
                assert_eq!(untouched.proposal, original.proposal);
                assert_eq!(untouched.archive_sha256, original.archive_sha256);
                assert!(untouched.archive == original.archive && untouched.draft == original.draft);
                assert_eq!(untouched.settings, original.settings);
                println!("PROPOSAL_REAL_RECALC originalUnchanged=true newProposal=2");
            }
            samples += 1;
            println!(
                "PROPOSAL_REAL_SAMPLE {label} number={} basis={} exactArchive=true editableClone=true idempotent=true",
                first.number,
                first.basis.as_str()
            );
        }
        assert_eq!(samples, if branch { 1 } else { 2 });
    }
}
