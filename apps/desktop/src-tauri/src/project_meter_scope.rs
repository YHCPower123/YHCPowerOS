//! Internal project membership; each meter uses the existing independent draft and run owner.
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use crate::{project_coupling, working_draft::{self, DraftContent}};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MeterScope {
    pub(crate) workspace_id: String,
    pub(crate) ordinal: i64,
    pub(crate) number: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MeterSetup {
    common: Value,
    models: Value,
    load_policy: Option<Value>,
}

pub(crate) fn list(db: &Connection, root: &str) -> Result<Vec<MeterScope>, String> {
    if uuid::Uuid::parse_str(root).is_err() { return Err("PROJECT_METER_INVALID".into()); }
    working_draft::require_active_project(db, root)?;
    if crate::project_factory_scope::owner(db,root)?.is_some(){return Err("PROJECT_FACTORY_ROOT_REQUIRED".into())}
    let owner: Option<String> = db.query_row("SELECT root_project_id FROM project_meter_scope WHERE workspace_id=?1", [root], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if owner.as_deref().is_some_and(|owner| owner != root) { return Err("PROJECT_METER_ROOT_REQUIRED".into()); }
    let mut stmt = db.prepare("SELECT workspace_id,ordinal,number FROM project_meter_scope m WHERE root_project_id=?1 AND NOT EXISTS(SELECT 1 FROM project_removal r WHERE r.project_id=m.workspace_id) ORDER BY ordinal").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([root], |r| Ok(MeterScope { workspace_id: r.get(0)?, ordinal: r.get(1)?, number: r.get(2)? })).map_err(|e| e.to_string())?;
    let mut result = rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?;
    if result.is_empty() { result.push(MeterScope { workspace_id: root.into(), ordinal: 1, number: None }); }
    Ok(result)
}

pub(crate) fn add(db: &mut Connection, root: &str, number: Option<&str>, first_number: Option<&str>, setup: Option<MeterSetup>) -> Result<Vec<MeterScope>, String> {
    fn validate(value: &str) -> Result<&str, String> {
        let value = value.trim();
        if value.is_empty() || value.chars().count() > 80 || value.chars().any(char::is_control) {
            return Err("PROJECT_METER_NUMBER_INVALID".into());
        }
        Ok(value)
    }
    let number = number.map(validate).transpose()?;
    let first_number = first_number.filter(|v| !v.trim().is_empty()).map(validate).transpose()?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    let previous = list(&tx, root)?;
    let parent = working_draft::open_working_draft(&tx, root)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let DraftContent::V4(parent) = parent.content else { return Err("PROJECT_WORKSPACE_REQUIRED".into()) };
    let parent_workspace = parent.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let common = &parent_workspace["input"]["common"];
    let known_first = previous[0].number.as_deref().or(common["meteringPoint"]["number"].as_str());
    if first_number.is_some() && known_first.is_some() && first_number != known_first {
        return Err("PROJECT_METER_FIRST_NUMBER_LOCKED".into());
    }
    let first = known_first.or(first_number);
    if number.is_some() && (first == number || tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM project_meter_scope WHERE root_project_id=?1 AND number=?2)",
        params![root, number], |row| row.get::<_, bool>(0)
    ).map_err(|e| e.to_string())?) {
        return Err("PROJECT_METER_DUPLICATE".into());
    }
    tx.execute("INSERT INTO project_meter_scope(root_project_id,workspace_id,ordinal,number) VALUES(?1,?1,1,?2) ON CONFLICT(workspace_id) DO UPDATE SET number=coalesce(project_meter_scope.number,excluded.number)",params![root,first]).map_err(|e|e.to_string())?;
    let ordinal: i64 = tx.query_row("SELECT max(ordinal)+1 FROM project_meter_scope WHERE root_project_id=?1", [root], |r| r.get(0)).map_err(|e| e.to_string())?;
    let workspace_id = uuid::Uuid::new_v4().to_string();
    let mut workspace = project_coupling::empty_workspace(common["businessMonth"].as_str().ok_or("PROJECT_METER_INVALID")?);
    for key in ["provinceObjectId","cityObjectId","countyObjectId","projectType"] {
        workspace["input"]["common"][key] = common[key].clone();
    }
    if let Some(address) = parent_workspace.pointer("/editor/projectAddress") {
        workspace["editor"]["projectAddress"] = address.clone();
    }
    if let Some(number) = number {
        workspace["input"]["common"]["meteringPoint"] = json!({"name":format!("计量点{ordinal}"),"number":number});
    }
    if let Some(setup) = setup {
        for key in ["energyInputMode", "annualEnergyKwh", "monthlyReferenceEnergyKwh",
            "transformerCapacityKva", "transformerSafetyRatio", "gridImportLimitKw", "gridExportLimitKw", "capacityRule"] {
            if let Some(value) = setup.common.get(key) {
                workspace["input"]["common"][key] = value.clone();
            }
        }
        workspace["input"]["models"] = setup.models;
        if let Some(policy) = setup.load_policy {
            workspace["input"]["bill"]["loadPolicy"] = policy;
        }
    }
    let mut content = working_draft::creation_country_draft(&parent.country_code);
    if let DraftContent::V4(v) = &mut content {
        v.project_name = parent.project_name;
        v.coupling_workspace = Some(workspace);
    }
    working_draft::validate_content(&content)?;
    let stamp: String = tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE',?2)",params![workspace_id,stamp]).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO project_working_draft(project_id,revision,draft_json,saved_at) VALUES(?1,1,?2,?3)",params![workspace_id,serde_json::to_string(&content).map_err(|e|e.to_string())?,stamp]).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO project_meter_scope(root_project_id,workspace_id,ordinal,number) VALUES(?1,?2,?3,?4)",params![root,workspace_id,ordinal,number]).map_err(|e|e.to_string())?;
    let result = list(&tx, root)?;
    tx.commit().map_err(|e|e.to_string())?;
    Ok(result)
}

pub(crate) fn remove(db: &mut Connection, root: &str, meter: &str) -> Result<Vec<MeterScope>, String> {
    if meter == root { return Err("PROJECT_METER_PRIMARY_REQUIRED".into()); }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    list(&tx, root)?;
    let member: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM project_meter_scope WHERE root_project_id=?1 AND workspace_id=?2)",
        params![root, meter], |row| row.get(0)
    ).map_err(|e| e.to_string())?;
    if !member { return Err("PROJECT_METER_NOT_IN_PROJECT".into()); }
    tx.execute("INSERT OR IGNORE INTO project_removal(project_id,removed_at) VALUES(?1,strftime('%Y-%m-%dT%H:%M:%fZ','now'))", [meter]).map_err(|e| e.to_string())?;
    let result = list(&tx, root)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(result)
}

/// The existing drafts retain the exact project context used by each point.
/// A point's settings must not move its saved tariff/period to a different context.
const LOCATION_KEYS: [&str;3] = ["provinceObjectId", "cityObjectId", "countyObjectId"];

pub(crate) fn validate_shared_settings(db: &Connection, meter: &str, content: &DraftContent, edit_root: bool) -> Result<bool, String> {
    if let DraftContent::V4(c)=content {if c.coupling_workspace.as_ref().and_then(|w|w.pointer("/editor/factoryLoad")).is_some()&&crate::project_factory_scope::owner(db,meter)?.is_none(){return Err("PROJECT_FACTORY_SCOPE_REQUIRED".into())}}
    let root: Option<String> = db.query_row(
        "SELECT root_project_id FROM project_meter_scope m WHERE workspace_id=?1 AND
         (ordinal>1 OR EXISTS(SELECT 1 FROM project_meter_scope p
           WHERE p.root_project_id=m.root_project_id AND p.ordinal>1
             AND NOT EXISTS(SELECT 1 FROM project_removal r WHERE r.project_id=p.workspace_id)))",
        [meter], |row| row.get(0)
    ).optional().map_err(|e| e.to_string())?;
    let root=root.or(crate::project_factory_scope::owner(db,meter)?);
    let Some(root) = root else { return Ok(false); };
    let original = working_draft::open_working_draft(db, &root)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let (DraftContent::V4(shared), DraftContent::V4(incoming)) = (&original.content, content)
        else { return Err("PROJECT_METER_SHARED_SETTINGS".into()); };
    let left = shared.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let right = incoming.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let location_changed = left.pointer("/editor/projectAddress") != right.pointer("/editor/projectAddress")
        || LOCATION_KEYS.iter().any(|key| left["input"]["common"][*key] != right["input"]["common"][*key]);
    if shared.project_name != incoming.project_name || shared.country_code != incoming.country_code
        || left["input"]["common"]["businessMonth"] != right["input"]["common"]["businessMonth"]
        || location_changed && (!edit_root || root != meter) {
        return Err("PROJECT_METER_SHARED_SETTINGS".into());
    }
    Ok(location_changed)
}

/// Copy only project-owned location. Exact adopted sources for the old area
/// are invalidated; meter inputs and archived revisions stay with their owner.
pub(crate) fn inherit_location(content: &mut DraftContent, root: &DraftContent) -> Result<(),String> {
    let (DraftContent::V4(point), DraftContent::V4(root)) = (content,root)
        else { return Err("PROJECT_METER_SHARED_SETTINGS".into()); };
    let workspace = point.coupling_workspace.as_mut().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let parent = root.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    let changed = LOCATION_KEYS.iter().any(|key| workspace["input"]["common"][*key] != parent["input"]["common"][*key]);
    for key in LOCATION_KEYS { workspace["input"]["common"][key] = parent["input"]["common"][key].clone(); }
    let editor = workspace["editor"].as_object_mut().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    if let Some(address) = parent.pointer("/editor/projectAddress") { editor.insert("projectAddress".into(),address.clone()); }
    else { editor.remove("projectAddress"); }
    if !changed { return Ok(()); }
    if let Some(receipts) = editor.get_mut("dataRecognition").and_then(Value::as_object_mut) { receipts.remove("bill"); }
    clear_area_bill_rows(editor.get_mut("billMonths"));
    let input = workspace["input"].as_object_mut().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    if input["load"]["origin"] == "GENERATED" { input.insert("load".into(),Value::Null); }
    let bill = input.get_mut("bill").and_then(Value::as_object_mut).ok_or("PROJECT_WORKSPACE_REQUIRED")?;
    bill.remove("touPlan");bill.remove("agencyConversion");bill.insert("spotNodeId".into(),Value::Null);
    clear_area_bill_rows(bill.get_mut("months"));
    workspace["adopted"] = Value::Null;
    Ok(())
}

fn clear_area_bill_rows(rows:Option<&mut Value>){
    let Some(rows) = rows.and_then(Value::as_array_mut) else { return; };
    for row in rows {
        if row["agencyDerived"] == true { row.as_object_mut().unwrap().remove("agencyDerived"); }
        for (field, origin) in [("totalKwh","totalKwh"),("agencyPurchasePriceCnyPerKwh","agencyPurchasePrice")] {
            if matches!(row["origins"][origin].as_str(),Some("PLATFORM"|"SIMULATED")) {
                row[field] = Value::Null;row["origins"][origin] = Value::Null;
            }
        }
        for field in ["bandKwh","bandPrices"] {
            for i in 0..5 {
                if matches!(row["origins"][field][i].as_str(),Some("PLATFORM"|"SIMULATED")) {
                    row[field][i] = Value::Null;row["origins"][field][i] = Value::Null;
                }
            }
        }
    }
}

/// A read-only projection. It never reserves or invalidates the active workspace's run/open tokens.
pub(crate) fn read(db: &Connection, root: &str, meter: &str, page: &str, include_partition: bool) -> Result<Value, String> {
    if !list(db,root)?.iter().any(|p| p.workspace_id == meter) { return Err("PROJECT_METER_NOT_IN_PROJECT".into()); }
    read_owned(db,meter,page,include_partition)
}

/// Projection only; callers must qualify ownership before reaching this internal helper.
pub(crate) fn read_owned(db:&Connection,meter:&str,page:&str,include_partition:bool)->Result<Value,String>{
    let detail = match page {
        "BASICS" | "EXPORT" | "OPTIMIZATION" | "PROPOSAL" | "SETTINGS" => None,
        "ANALYSIS" => Some("ANALYSIS"),
        "ASSUMPTIONS" | "FINANCE" => Some("FINANCE"),
        _ => return Err("PROJECT_METER_INVALID".into()),
    };
    let (mut opened, checked) = if detail.is_some() {
        project_coupling::open_project_metrics_owned(db,meter)?
    } else {
        let draft = working_draft::open_working_draft(db,meter)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
        (json!({"draft":draft}),None)
    };
    let content = &opened["draft"]["content"];
    let input = &content["couplingWorkspace"]["input"];
    if !input.is_object() { return Err("PROJECT_WORKSPACE_REQUIRED".into()); }
    let mut data = json!({"projectName":content["projectName"],"countryCode":content["countryCode"],"common":input["common"],"models":input["models"],"revision":opened["draft"]["revision"]});
    if matches!(page, "BASICS" | "EXPORT") {
        let preparation = &content["couplingWorkspace"]["adopted"]["preparation"];
        if let Some(regions) = preparation["regions"].as_array() {
            let labels: Vec<&str> = ["provinceObjectId", "cityObjectId", "countyObjectId"]
                .iter()
                .filter_map(|field| input["common"][*field].as_str())
                .filter_map(|id| regions.iter().find(|region| region["regionObjectId"].as_str() == Some(id)))
                .filter_map(|region| region["displayName"].as_str())
                .collect();
            data["regionLabels"] = json!(labels);
        }
        data["months"] = input["bill"]["months"].clone();
        data["bill"] = input["bill"].clone();
        data["adoptedBill"] = preparation["bill"].clone();
        data["modelInputs"] = input["modelInputs"].clone();
        data["evaluation"] = input["evaluation"].clone();
        data["hasInputLoad"] = json!(input["load"].is_object());
        data["billEnergyEntered"] = json!(input["bill"]["userEnergyEntered"] == true);
        // Use the same saved-source precedence as project-library coverage:
        // explicitly adopted/imported input first, then the saved preparation.
        let completed_measured = input["load"]["origin"] != "GENERATED" && input["load"]["missingIndexes"]["load_kw"].as_array().is_some_and(|rows|!rows.is_empty())
            && preparation["load"]["origin"] == "GENERATED";
        data["load"] = if input["load"].is_object() && !completed_measured { input["load"].clone() }
            else { preparation["load"].clone() };
        if completed_measured {
            let indexes = &input["load"]["missingIndexes"]["load_kw"];
            data["simulatedHours"] = json!(indexes.as_array().unwrap().len());
            data["completedLoadIndexes"] = indexes.clone();
        }
        if page == "EXPORT" {
            if let Some(address) = content.pointer("/couplingWorkspace/editor/projectAddress").and_then(Value::as_str) {
                data["projectAddress"] = json!(address);
            }
            data["importedClimate"] = input["climate"].clone();
            data["referenceClimate"] = preparation["climate"].clone();
            data["weatherReference"] = content["couplingWorkspace"]["adopted"]["sources"]["weatherReference"].clone();
        }
    }
    if page == "ASSUMPTIONS" || page == "FINANCE" {
        data["modelInputs"] = input["modelInputs"].clone();
        data["evaluation"] = input["evaluation"].clone();
    }
    if page == "PROPOSAL" {
        data["proposalCount"] = json!(db.query_row("SELECT count(*) FROM project_proposal WHERE project_id=?1",[meter],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?);
    }
    if let Some(detail) = detail {
        let matched = !opened["archive"].is_null() && match opened.get("_fastRead") {
            Some(fast) => fast["projection"]["inputFingerprint"] == fast["draftLogicalSha256"],
            None => content == &opened["archive"]["content"],
        };
        if matched {
            let mut partition = project_coupling::read_saved_partition_scoped_checked(db, &opened, detail, "ACTUAL", checked.as_ref().map(|d|d.header()))?;
            if include_partition {
                data["partitionWire"] = crate::project_payload_store::wire_value(db,&partition,"PROJECT_PARTITION_WIRE_V1")?;
            } else {
                let id = partition["selection"]["actual"][if detail == "FINANCE" {"financeRequestId"} else {"physicalRequestId"}].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?.to_owned();
                let result = partition["records"][id]["result"].take();
                if detail == "ANALYSIS" {
                    data["analysis"] = json!({"projection":result["projection"],"timestamps":result["timestamps"],"hourly":result["hourly"],"missingIndexes":result["missingIndexes"]});
                } else {
                    data["finance"] = json!({"views":result["views"],"cashViews":result["cashViews"],"evaluation":result["evaluation"],"operatingAccounts":result["operatingAccounts"]});
                }
            }
            if detail == "FINANCE" {
                data["keyMetrics"] = opened["_fastRead"]["projection"]["result"]["keyMetrics"].take();
            }
        }
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn meter_scopes_isolate_drafts_and_root_listing() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let root = working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap().project_id;
        let mut content = working_draft::creation_country_draft("CN");
        if let DraftContent::V4(v) = &mut content {
            let mut workspace = project_coupling::empty_workspace("2026-11");
            workspace["input"]["common"]["annualEnergyKwh"] = json!("123456");
            v.project_name = "多计量点测试".into();
            v.coupling_workspace = Some(workspace);
        }
        let before = working_draft::save_working_draft(&mut db,&root,None,&content).unwrap();
        assert_eq!(list(&db,&root).unwrap().len(),1);
        let points = add(&mut db,&root,Some("0001234"),Some("0005678"),None).unwrap();
        let child = &points[1].workspace_id;
        assert_eq!(points[0].number.as_deref(),Some("0005678"));
        assert_eq!(points[1].ordinal,2);
        assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),1);
        assert_eq!(read(&db,&root,&root,"BASICS",false).unwrap()["common"]["annualEnergyKwh"],"123456");
        let point = read(&db,&root,child,"BASICS",false).unwrap();
        assert_eq!(point["projectName"],"多计量点测试");
        assert_eq!(point["common"]["businessMonth"],"2026-11");
        assert!(point["common"]["annualEnergyKwh"].is_null());
        assert!(point["load"].is_null());
        assert!(read(&db,child,&root,"BASICS",false).is_err());
        assert!(add(&mut db,&root,Some("0001234"),None,None).is_err());
        assert!(add(&mut db,child,Some("0004444"),None,None).is_err());
        assert!(project_coupling::remove_project(&mut db,child,1).is_err());
        project_coupling::remove_project(&mut db,&root,before.revision).unwrap();
        assert!(working_draft::open_working_draft(&db,child).is_err());
        assert!(working_draft::list_local_projects(&db).unwrap().is_empty());
    }

    #[test]
    fn meter_management_saves_own_setup_and_removes_only_the_selected_point() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let root = working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap().project_id;
        let mut content = working_draft::creation_country_draft("CN");
        let DraftContent::V4(parent) = &mut content else { panic!("expected V4") };
        let mut workspace = project_coupling::empty_workspace("2026-11");
        workspace["editor"]["projectAddress"] = json!("项目共用地址");
        parent.project_name = "计量点管理回归".into();
        parent.coupling_workspace = Some(workspace);
        let root_draft = working_draft::save_working_draft(&mut db,&root,None,&content).unwrap();
        let released: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/calculation-rules-current.json")).unwrap();
        let rule = json!({"revision":released["revision"],"gridCapacity":released["gridCapacity"],"monthWeights":released["monthWeights"]});
        let setup = MeterSetup {
            common: json!({"businessMonth":"2024-01","annualEnergyKwh":"500000","transformerCapacityKva":"315","capacityRule":rule}),
            models: json!(["STORAGE"]),
            load_policy: None,
        };
        let points = add(&mut db,&root,None,None,Some(setup)).unwrap();
        let child = &points[1].workspace_id;
        let loaded = read(&db,&root,child,"SETTINGS",false).unwrap();
        assert_eq!(loaded["common"]["businessMonth"],"2026-11");
        assert_eq!(loaded["common"]["annualEnergyKwh"],"500000");
        assert_eq!(loaded["common"]["transformerCapacityKva"],"315");
        assert_eq!(loaded["common"]["capacityRule"],rule);
        assert_eq!(loaded["models"],json!(["STORAGE"]));
        assert!(points[1].number.is_none());
        let mut child_content = working_draft::open_working_draft(&db,child).unwrap().unwrap().content;
        let DraftContent::V4(point) = &mut child_content else { panic!("expected V4") };
        let point_workspace = point.coupling_workspace.as_mut().unwrap();
        assert_eq!(point_workspace["editor"]["projectAddress"],"项目共用地址");
        point_workspace["input"]["common"]["annualEnergyKwh"] = json!("600000");
        let saved = working_draft::save_working_draft(&mut db,child,Some(1),&child_content).unwrap();
        let DraftContent::V4(point) = &mut child_content else { panic!("expected V4") };
        point.coupling_workspace.as_mut().unwrap()["input"]["common"]["businessMonth"] = json!("2026-12");
        assert_eq!(working_draft::save_working_draft(&mut db,child,Some(saved.revision),&child_content).unwrap_err(),"PROJECT_METER_SHARED_SETTINGS");
        assert_eq!(working_draft::open_working_draft(&db,&root).unwrap().unwrap(),root_draft);
        let DraftContent::V4(parent) = &mut content else { panic!("expected V4") };
        let workspace = parent.coupling_workspace.as_mut().unwrap();
        workspace["input"]["common"]["provinceObjectId"] = json!("00000000-0000-4000-8000-000000000001");
        workspace["editor"]["projectAddress"] = json!("新项目地址");
        let root_draft = working_draft::save_working_draft(&mut db,&root,Some(root_draft.revision),&content).unwrap();
        let inherited = read(&db,&root,child,"SETTINGS",false).unwrap();
        assert_eq!(inherited["common"]["provinceObjectId"],"00000000-0000-4000-8000-000000000001");
        assert_eq!(inherited["common"]["annualEnergyKwh"],"600000");
        assert_eq!(inherited["revision"],saved.revision+1);
        assert!(remove(&mut db,&root,&root).is_err());
        assert_eq!(remove(&mut db,&root,child).unwrap().len(),1);
        assert_eq!(remove(&mut db,&root,child).unwrap().len(),1);
        assert!(read(&db,&root,child,"SETTINGS",false).is_err());
        assert!(db.query_row("SELECT EXISTS(SELECT 1 FROM project_working_draft WHERE project_id=?1)",[child],|row|row.get::<_,bool>(0)).unwrap());
        let next = add(&mut db,&root,None,None,None).unwrap();
        assert_eq!(next[1].ordinal,3);
        project_coupling::remove_project(&mut db,&root,root_draft.revision).unwrap();
    }
}
