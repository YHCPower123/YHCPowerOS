//! A total proposal pins existing meter archives. It never creates a combined run.
use super::*;
use tauri::Manager;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Source {
    workspace_id: String,
    project_version_id: String,
    draft_revision: i64,
    archive_sha256: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceDisplay {
    label: String,
    capacities: Vec<Capacity>,
    cashflow: Vec<Option<String>>,
    discount_rate: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    total_metrics: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    proposal_id: String,
    number: i64,
    adopted_at: String,
    basis: Basis,
    sources: Vec<Source>,
    display: Vec<SourceDisplay>,
}

const SELECT: &str = "SELECT proposal_id,number,adopted_at,basis,sources_json,display_json,settings_json
    FROM project_meter_proposal WHERE project_id=?1";

fn decode<T: serde::de::DeserializeOwned>(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<T> {
    serde_json::from_str(&row.get::<_, String>(index)?).map_err(|error|
        rusqlite::Error::FromSqlConversionFailure(index, rusqlite::types::Type::Text, Box::new(error)))
}

fn summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<Summary> {
    Ok(Summary {
        proposal_id: row.get(0)?,
        number: row.get(1)?,
        adopted_at: row.get(2)?,
        basis: match row.get::<_, String>(3)?.as_str() {
            "MARKET" => Basis::Market,
            _ => Basis::Investor,
        },
        sources: decode(row, 4)?,
        display: decode(row, 5)?,
    })
}

fn list(db: &Connection, project: &str) -> Result<Vec<Summary>, String> {
    require_project(db, project)?;
    let mut statement = db.prepare(&format!("{SELECT} ORDER BY number DESC")).map_err(|error| error.to_string())?;
    let rows = statement.query_map([project], summary).map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<_>>().map_err(|error| error.to_string())
}

fn archive(db: &Connection, source: &Source) -> Result<(ProjectWorkingDraft, Value), String> {
    let (draft, archive) = read_exact_archive(db, &source.workspace_id, &source.project_version_id, &source.archive_sha256)?;
    if draft.revision != source.draft_revision {
        return Err("PROJECT_PROPOSAL_RESULT_MISMATCH".into());
    }
    Ok((draft, archive))
}

fn records(archive: &Value) -> Result<(&Value, &Value), String> {
    let calculation = &archive["calculation"];
    let actual = &calculation["selection"]["actual"];
    let lookup = |field| actual[field].as_str()
        .and_then(|id| calculation["records"].get(id))
        .ok_or_else(|| "PROJECT_ARCHIVE_CORRUPT".to_owned());
    Ok((lookup("physicalRequestId")?, lookup("financeRequestId")?))
}

fn cash_row(result: &Value, view: &str, line: &str) -> Vec<Option<String>> {
    result[view].as_array().into_iter().flatten()
        .find(|view| view["scopeCode"] == "COMBINED")
        .and_then(|view| view["tables"].as_array()).into_iter().flatten()
        .flat_map(|table| table["rows"].as_array().into_iter().flatten())
        .find(|row| row["lineId"] == line)
        .and_then(|row| row["cells"].as_array()).into_iter().flatten()
        .map(|cell| cell["value"].as_str().filter(|_| cell["status"] == "COMPLETE").map(str::to_owned))
        .collect()
}

fn calculate_metrics(resources: &std::path::Path, members: &[Value]) -> Result<Value, String> {
    let manifest = crate::formal_runtime::resident_runtime_manifest(resources)?;
    let hash = manifest["files"].as_array().into_iter().flatten()
        .find(|entry| entry["name"] == "yhc_finance/metrics.py")
        .and_then(|entry| entry["sha256"].as_str()).ok_or("FORMAL_RUNTIME_IDENTITY_INVALID")?;
    let mut metrics = crate::load_runtime::run_meter_metrics(resources, members)?;
    if !metrics["investor"].is_object() && !metrics["market"].is_object() {
        return Err("PROJECT_METER_CASHFLOW_MISSING".into());
    }
    metrics["method"] = json!("yhc_finance.cashflow_metrics/1");
    metrics["kernelSha256"] = json!(hash);
    Ok(metrics)
}

// The live view and adoption verify the same ordered, immutable sources.
// Only complete cashflow cells and their discount rates reach the finance runtime.
fn collect_sources(tx: &Connection, project: &str, sources: &[Source], basis: Basis)
    -> Result<(Vec<SourceDisplay>, Vec<Value>), String> {
    require_id(project)?;
    let mut members = Vec::with_capacity(sources.len());
    let points = crate::project_meter_scope::list(tx, project)?;
    if sources.len() < 2 || points.len() != sources.len()
        || points.iter().zip(sources).any(|(point, source)| point.workspace_id != source.workspace_id)
    {
        return Err("PROJECT_METER_PROPOSAL_SCOPE_CHANGED".into());
    }
    let mut displays = Vec::with_capacity(sources.len());
    let mut period = None;
    for (point, source) in points.iter().zip(sources) {
        let current = require_revision(tx, &source.workspace_id, source.draft_revision)?;
        let (draft, archive) = archive(tx, source)?;
        if archive["inputFingerprint"] != current.logical_sha256 {
            let checked = working_draft::open_checked_working_draft(tx, &source.workspace_id)?
                .ok_or("PROJECT_WORKSPACE_REQUIRED")?;
            if checked.draft().content != draft.content {
                return Err("PROJECT_PROPOSAL_RESULT_MISMATCH".into());
            }
        }
        let (physical, finance) = records(&archive)?;
        let projection = &physical["result"]["projection"];
        let current_period = (
            archive["content"]["couplingWorkspace"]["input"]["common"]["businessMonth"].clone(),
            projection["operatingYears"].clone(),
            projection["years"].as_array().ok_or("PROJECT_ARCHIVE_CORRUPT")?.iter().map(|year|
                (year["year"].clone(), year["months"].as_array().map(|months|
                    months.iter().map(|month| month["month"].clone()).collect::<Vec<_>>())))
                .collect::<Vec<_>>(),
        );
        if period.as_ref().is_some_and(|p| p != &current_period) {
            return Err("PROJECT_METER_PROPOSAL_PERIOD_MISMATCH".into());
        }
        period = Some(current_period);
        let display = display_from_archive(&archive, basis)?;
        let result = &finance["result"];
        let investor = cash_row(result, "views", "project_cf.net_cashflow");
        let market = cash_row(result, "cashViews", "cash.project_cf");
        members.push(json!({
            "rate": result["evaluation"]["discountRate"],
            "investor": {"project": investor, "equity": cash_row(result, "views", "equity_cf.net_cashflow")},
            "market": {"project": market, "equity": cash_row(result, "cashViews", "cash.equity_cf")}
        }));
        let cashflow = if basis == Basis::Market { market } else { investor };
        let mut label = format!("计量点{}", point.ordinal);
        if let Some(number) = &point.number {
            let suffix: String = number.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
            label.push_str(&format!("（{suffix}）"));
        }
        displays.push(SourceDisplay { total_metrics: None, label, capacities: display.capacities, cashflow,
            discount_rate: result["evaluation"]["discountRate"].as_str().map(str::to_owned) });
    }
    Ok((displays, members))
}

fn adopt(db: &mut Connection, project: &str, sources: Vec<Source>, basis: Basis, resources: &std::path::Path) -> Result<Summary, String> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Deferred).map_err(|error| error.to_string())?;
    let (mut displays, members) = collect_sources(&tx, project, &sources, basis)?;
    let sources_json = serde_json::to_string(&sources).map_err(|error| error.to_string())?;
    if let Some(existing) = tx.query_row(&format!("{SELECT} AND sources_json=?2"),
        params![project, sources_json], summary).optional().map_err(|error| error.to_string())? {
        return Ok(existing);
    }
    // No rewriting on duplicate adoption. A missing marker denotes a pre-existing record.
    let metrics = calculate_metrics(resources, &members)?;
    if metrics[if basis == Basis::Market { "market" } else { "investor" }].is_null() {
        return Err("PROJECT_METER_CASHFLOW_MISSING".into());
    }
    displays[0].total_metrics = Some(metrics);
    let (number, adopted_at) = tx.query_row(
        "SELECT COALESCE(MAX(number),0)+1,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM project_meter_proposal WHERE project_id=?1",
        [project], |row| Ok((row.get(0)?, row.get(1)?)),
    ).map_err(|error| error.to_string())?;
    let proposal = Summary { proposal_id: uuid::Uuid::new_v4().to_string(), number, adopted_at, basis, sources, display: displays };
    let settings = read_settings_in(&tx, project)?;
    tx.execute("INSERT INTO project_meter_proposal(proposal_id,project_id,number,adopted_at,basis,sources_json,display_json,settings_json)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        params![proposal.proposal_id,project,number,proposal.adopted_at,basis.as_str(),sources_json,
            serde_json::to_string(&proposal.display).map_err(|error| error.to_string())?,
            serde_json::to_string(&settings).map_err(|error| error.to_string())?]).map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(proposal)
}

fn read(db: &Connection, project: &str, proposal_id: &str) -> Result<Value, String> {
    let tx=db.unchecked_transaction().map_err(|error|error.to_string())?;
    let value=read_in_snapshot(&tx,project,proposal_id)?;
    tx.commit().map_err(|error|error.to_string())?;Ok(value)
}
pub(crate) fn read_in_snapshot(db:&Connection,project:&str,proposal_id:&str)->Result<Value,String>{
    require_id(proposal_id)?;
    require_project(db, project)?;
    let (proposal, settings): (Summary, Settings) = db.query_row(&format!("{SELECT} AND proposal_id=?2"),
        params![project,proposal_id], |row| Ok((summary(row)?, decode(row, 6)?)))
        .optional().map_err(|error| error.to_string())?.ok_or("PROJECT_PROPOSAL_NOT_FOUND")?;
    let snapshots = proposal.sources.iter().map(|source| {
        let (_, archive) = archive(db, source)?;
        let (physical, finance) = records(&archive)?;
        let physical = &physical["result"];
        // Export only the fields consumed by proposal rendering.
        let models = physical["models"].as_array().ok_or("PROJECT_ARCHIVE_CORRUPT")?.iter()
            .map(|model| json!({"modelCode":model["modelCode"],"physical":model["physical"]})).collect::<Vec<_>>();
        Ok(json!({"content":archive["content"],"physical":{"models":models,"projection":physical["projection"]},
            "finance":finance["result"]}))
    }).collect::<Result<Vec<_>, String>>()?;
    let wire = crate::project_payload_store::wire_value(db,
        &json!({"summary":proposal,"settings":settings,"snapshots":snapshots}), "PROJECT_PARTITION_WIRE_V1")?;
    Ok(wire)
}

#[tauri::command]
pub(crate) async fn list_project_meter_proposals(store: tauri::State<'_, crate::LocalStorePath>, project_id: String) -> Result<Vec<Summary>, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || list(&working_draft::open_initialized_database(&path)?, &project_id))
        .await.map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

// Distinct meter identifiers alone do not exclude a parent and its submeters.
fn require_confirmed_scope(confirmed: bool) -> Result<(), String> {
    if confirmed { Ok(()) } else { Err("PROJECT_METER_SCOPE_UNCONFIRMED".into()) }
}

#[cfg(test)]
#[test]
fn totals_require_explicit_scope_confirmation() {
    assert!(require_confirmed_scope(false).is_err());
    assert!(require_confirmed_scope(true).is_ok());
}

#[tauri::command]
pub(crate) async fn preview_project_meter_metrics(app: tauri::AppHandle, store: tauri::State<'_, crate::LocalStorePath>,
    project_id: String, sources: Vec<Source>, scope_confirmed: bool) -> Result<Value, String> {
    require_confirmed_scope(scope_confirmed)?;
    let _activity = crate::software_update::enter_operation()?;
    let resources = app.path().resource_dir().map_err(|_| "FORMAL_RUNTIME_MISSING")?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = working_draft::open_initialized_database(&path)?;
        let tx = db.transaction().map_err(|error| error.to_string())?;
        let (_, members) = collect_sources(&tx, &project_id, &sources, Basis::Investor)?;
        drop(tx);
        calculate_metrics(&resources, &members)
    }).await.map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn adopt_project_meter_proposal(app: tauri::AppHandle, store: tauri::State<'_, crate::LocalStorePath>, project_id: String, sources: Vec<Source>, basis: Basis, scope_confirmed: bool) -> Result<Summary, String> {
    require_confirmed_scope(scope_confirmed)?;
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    let resources = app.path().resource_dir().map_err(|_| "FORMAL_RUNTIME_MISSING")?;
    tauri::async_runtime::spawn_blocking(move || adopt(&mut working_draft::open_initialized_database(&path)?, &project_id, sources, basis, &resources))
        .await.map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[tauri::command]
pub(crate) async fn read_project_meter_proposal(store: tauri::State<'_, crate::LocalStorePath>, project_id: String, proposal_id: String) -> Result<Value, String> {
    let _activity = crate::software_update::enter_operation()?;
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || read(&working_draft::open_initialized_database(&path)?, &project_id, &proposal_id))
        .await.map_err(|_| "PROJECT_PROPOSAL_TASK_FAILED")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires isolated bundled Windows resources, no user database"]
    fn combined_metrics_roundtrip_synthetic() {
        let root = std::path::PathBuf::from(std::env::var_os("YHC_METER_TEST_RESOURCES").unwrap());
        let sample = |row: &[i64], discount: &str| {
            let values = row.iter().map(|v| v.to_string()).collect::<Vec<_>>();
            let flow = json!({"project": values, "equity": values});
            json!({"investor": flow, "market": flow, "rate": discount})
        };
        for (row, expected) in [
            (vec![-50,100],"COMPLETE"), (vec![-50,30,-5,40],"COMPLETE"),
            (vec![-50,115,-66],"MULTIPLE_OR_AMBIGUOUS_IRR"), (vec![-50,5,-20],"NO_IRR"),
            (vec![0,0],"NOT_APPLICABLE"), (vec![-50,100,-50],"COMPLETE"),
        ] {
            let a=sample(&row,"0.04");
            let b=sample(&row,"0.05");
            let result = calculate_metrics(&root, &[a,b]).unwrap();
            let irr=&result["investor"]["projectIrr"];
            assert_eq!(irr["status"],expected);
            if row == [-50,100] { assert_eq!(irr["value"],"1"); }
            if row == [-50,100,-50] { assert_eq!(irr["value"],"0"); }
            assert_eq!(result["investor"]["projectNpv"]["status"], "MISSING");
            assert_eq!(result["market"]["equityIrr"], *irr);
            assert_eq!(result["market"]["projectPayback"], result["market"]["projectDynamicPayback"]);
            let mut display: SourceDisplay=serde_json::from_value(json!({"label":"SYN","cashflow":["-50","100"],"discountRate":"0.04","capacities":[]})).unwrap();
            assert!(display.total_metrics.is_none());
            let old=serde_json::to_string(&display).unwrap();
            assert!(!old.contains("totalMetrics"));
            display.total_metrics=Some(result.clone());
            let mut db=Connection::open_in_memory().unwrap();
            working_draft::apply_migrations(&mut db).unwrap();
            let project=working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap().project_id;
            for (i,item) in [old,serde_json::to_string(&display).unwrap()].iter().enumerate() {
                let source = |id:&str| json!({"workspaceId":id,"projectVersionId":format!("V{i}"),"draftRevision":1,"archiveSha256":"b".repeat(64)});
                db.execute("INSERT INTO project_meter_proposal VALUES(?1,?2,?3,'SYN','INVESTOR',?4,?5,'{}')",params![
                    uuid::Uuid::new_v4().to_string(),project,i as i64+1,
                    json!([source("a"),source("b")]).to_string(),format!("[{item},{item}]")
                ]).unwrap();
            }
            let saved=list(&db,&project).unwrap();
            assert!(saved[1].display[0].total_metrics.is_none());
            assert_eq!(saved[0].display[0].total_metrics.as_ref(),Some(&result));
            assert_eq!(saved[0].sources[0].project_version_id,"V1");
            assert_eq!(saved[1].sources[0].project_version_id,"V0");
            assert!(db.execute("UPDATE project_meter_proposal SET display_json='[]' WHERE number=1",[]).is_err());
            println!("SYN {:?} {}",row,irr);
        }
        let mut a=sample(&[-20,10],"0.05");
        a["investor"]["project"][1]=Value::Null;
        let result=calculate_metrics(&root,&[a,sample(&[-80,190],"0.05")]).unwrap();
        assert_eq!(result["investor"]["projectIrr"]["status"],"MISSING");
        assert_eq!(result["market"]["projectIrr"]["value"],"1");
        assert_eq!(result["investor"]["equityIrr"]["value"],"1");
    }

    #[test]
    fn a_single_point_cannot_adopt_a_total() {
        let resources = std::path::PathBuf::new();
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let project = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap().project_id;
        assert_eq!(adopt(&mut db, &project, vec![], Basis::Investor, &resources).err().as_deref(),
            Some("PROJECT_METER_PROPOSAL_SCOPE_CHANGED"));
        assert!(list(&db, &project).unwrap().is_empty());
    }

    #[test]
    #[ignore = "requires the designated local two-meter test database copy"]
    fn saved_two_meter_proposal_is_immutable_and_reopens() {
        let resources = std::path::PathBuf::from(std::env::var_os("YHC_METER_TEST_RESOURCES").unwrap());
        let output = std::path::PathBuf::from(std::env::var_os("YHC_METER_PROPOSAL_TEST_DIR").unwrap());
        let path = output.join("meter-proposal-fixture.sqlite3");
        let mut db = working_draft::open_database(&path).unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let projects = crate::project_payload_store::list_summaries(&db).unwrap();
        let project = projects.as_array().unwrap().iter()
            .find(|row| row["displayName"] == "联调临时-双计量点-20261110").unwrap()["projectId"].as_str().unwrap();
        let points = crate::project_meter_scope::list(&db, project).unwrap();
        assert_eq!(points.len(), 2);
        let sources: Vec<_> = points.iter().map(|point| {
            let opened = crate::project_coupling::open_project(&db, &point.workspace_id).unwrap();
            assert_eq!(opened["draft"]["revision"], opened["archive"]["draftRevision"]);
            Source {
                workspace_id: point.workspace_id.clone(),
                project_version_id: opened["archive"]["projectVersionId"].as_str().unwrap().into(),
                draft_revision: opened["archive"]["draftRevision"].as_i64().unwrap(),
                archive_sha256: opened["archiveSha256"].as_str().unwrap().into(),
            }
        }).collect();
        let mut stale = sources.clone();
        stale[1].draft_revision += 1;
        assert_eq!(adopt(&mut db, project, stale, Basis::Investor, &resources).err().as_deref(), Some("DRAFT_REVISION_CONFLICT"));
        let mut wrong = sources.clone();
        wrong.reverse();
        assert_eq!(adopt(&mut db, project, wrong, Basis::Investor, &resources).err().as_deref(), Some("PROJECT_METER_PROPOSAL_SCOPE_CHANGED"));
        let adopted = adopt(&mut db, project, sources.clone(), Basis::Investor, &resources).unwrap();
        let repeated = adopt(&mut db, project, sources.clone(), Basis::Market, &resources).unwrap();
        assert_eq!(adopted.proposal_id, repeated.proposal_id);
        assert_eq!(list(&db, project).unwrap().len(), 1);
        let prior = read(&db, project, &adopted.proposal_id).unwrap();
        crate::project_meter_scope::remove(&mut db, project, &points[1].workspace_id).unwrap();
        assert!(adopt(&mut db, project, sources, Basis::Investor, &resources).is_err());
        drop(db);
        let db = working_draft::open_database(&path).unwrap();
        let reopened = read(&db, project, &adopted.proposal_id).unwrap();
        assert_eq!(prior, reopened);
        std::fs::write(output.join("meter-proposal-fixture-wire.json"), serde_json::to_vec(&reopened).unwrap()).unwrap();
    }
}
