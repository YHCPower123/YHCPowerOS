use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Method};
use rusqlite::{Connection, OptionalExtension, types::ValueRef};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Read, Seek, Write};
use std::path::Path;
use std::sync::Arc;
use tauri::Manager;
use tempfile::NamedTempFile;
use uuid::Uuid;
use zip::{ZipWriter, write::SimpleFileOptions};
#[path="cloud_project_transfer.rs"] mod transfer;
#[path="cloud_project_visual_transfer.rs"] pub(crate) mod visual_transfer;

use crate::{
    bundled_projects, loopback_access::Profile, portable, product_account, project_archive_codec,
    project_payload_store, working_draft,
};

const PATH: &str = "/api/v2/projects/cloud";
const MAX_PACKAGE: u64 = 512 * 1024 * 1024;
const MAX_ATTACHMENTS: usize = 64 * 1024 * 1024;
pub(crate) const MAX_LOCAL_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;
// The input of a project made in the browser, with a year of loads, as one JSON line.
const MAX_WEB_DRAFT_LINE: u64 = 64 * 1024 * 1024;
const MAX_CLOUD_ATTACHMENT_BYTES: usize = 5 * 1024 * 1024;
static TEMPORARY_STORAGE_LOCK:std::sync::Mutex<()>=std::sync::Mutex::new(());
const SCOPES: &str = "WITH scopes(id) AS (SELECT ?1 UNION SELECT workspace_id FROM project_meter_scope WHERE root_project_id=?1)";
const VERSION: &str = "SELECT project_version_id FROM project_version WHERE project_id IN scopes";
const LOCATION: &str =
    "SELECT location_snapshot_id FROM project_location_snapshot WHERE project_version_id IN";
const TABLES: &[(&str, &str)] = &[
    ("project", "project_id IN scopes ORDER BY project_id"),
    ("project_meter_scope", "root_project_id=?1 ORDER BY ordinal"),
    (
        "project_working_draft",
        "project_id IN scopes ORDER BY project_id",
    ),
    (
        "project_attachment",
        "project_id IN scopes ORDER BY project_id,sha256,name",
    ),
    (
        "project_load_initialization",
        "project_id IN scopes ORDER BY project_id",
    ),
    (
        "project_load_defaults",
        "project_id IN scopes ORDER BY project_id",
    ),
    (
        "project_meter_load",
        "project_id IN scopes ORDER BY project_id,meter_id",
    ),
    (
        "project_meter_load_result",
        "project_id IN scopes ORDER BY project_id,meter_id",
    ),
    ("project_version", "project_id IN scopes ORDER BY rowid"),
    (
        "project_coupling_archive",
        "project_version_id IN ({version}) ORDER BY project_version_id",
    ),
    (
        "project_location_snapshot",
        "project_version_id IN ({version}) ORDER BY location_snapshot_id",
    ),
    (
        "project_location_resource_snapshot",
        "location_snapshot_id IN ({location} ({version})) ORDER BY location_snapshot_id,resource_type_code",
    ),
    (
        "project_location_issue",
        "location_snapshot_id IN ({location} ({version})) ORDER BY issue_row_id",
    ),
    (
        "project_location_issue_detail",
        "issue_row_id IN (SELECT issue_row_id FROM project_location_issue WHERE location_snapshot_id IN ({location} ({version}))) ORDER BY issue_row_id,detail_order",
    ),
    (
        "project_data_choice",
        "project_version_id IN ({version}) ORDER BY rowid",
    ),
    (
        "project_data_snapshot",
        "project_version_id IN ({version}) ORDER BY rowid",
    ),
    (
        "project_data_snapshot_item",
        "snapshot_id IN (SELECT snapshot_id FROM project_data_snapshot WHERE project_version_id IN ({version})) ORDER BY rowid",
    ),
    (
        "project_proposal_settings",
        "project_id IN scopes ORDER BY project_id",
    ),
    (
        "project_proposal",
        "project_id IN scopes ORDER BY project_id,number",
    ),
    (
        "project_meter_proposal",
        "project_id IN scopes ORDER BY project_id,number",
    ),
];

#[derive(Deserialize)]
pub(crate) struct Attachment {
    name: String,
    base64: String,
}

fn root_project(db: &Connection, project: &str) -> Result<(), String> {
    if !Uuid::parse_str(project).is_ok_and(|id| id.to_string() == project)
        || bundled_projects::IDS.contains(&project)
    {
        return Err("CLOUD_PROJECT_NOT_UPLOADABLE".into());
    }
    db.query_row(
        "SELECT p.project_id FROM project p WHERE p.project_id=?1
         AND NOT EXISTS (SELECT 1 FROM project_removal WHERE project_id=?1)
         AND NOT EXISTS (SELECT 1 FROM project_meter_scope WHERE workspace_id=?1 AND root_project_id<>?1)
         AND NOT EXISTS (SELECT 1 FROM project_factory_scope WHERE workspace_id=?1)",
        [project], |_| Ok(()),
    ).optional().map_err(db_error)?.ok_or_else(|| "CLOUD_PROJECT_NOT_UPLOADABLE".into())
}

/// Until the transfer contract carries this owner, never verify a truncated snapshot.
pub(crate) fn require_supported_transfer(db:&Connection,project:&str)->Result<(),String>{
 if db.query_row("SELECT EXISTS(SELECT 1 FROM project_factory_scope WHERE root_project_id=?1 OR workspace_id=?1)",[project],|r|r.get::<_,bool>(0)).map_err(db_error)?{
  return Err("该项目含独立全厂测算，暂不能云端交接，请保留本机项目。".into())
 }Ok(())
}

fn db_error(_: rusqlite::Error) -> String {
    "CLOUD_PROJECT_READ_FAILED".into()
}
fn file_error<T>(_: T) -> String {
    "CLOUD_PROJECT_PACKAGE_FAILED".into()
}

fn detect_sources(value: &Value, expected: &mut BTreeMap<String, String>) {
    match value {
        Value::Object(object) => {
            let hash = object
                .get("fileSha256")
                .or_else(|| object.get("pdfSha256"))
                .or_else(|| {
                    object
                        .get("sourceSha256")
                        .filter(|_| object.contains_key("fileName"))
                })
                .and_then(Value::as_str)
                .filter(|s| portable::valid_hash(s));
            if let Some(hash) = hash {
                let name = object
                    .get("fileName")
                    .and_then(Value::as_str)
                    .unwrap_or("历史原始电费单");
                expected
                    .entry(hash.to_owned())
                    .and_modify(|old| {
                        if name != "历史原始电费单" {
                            *old = name.to_owned();
                        }
                    })
                    .or_insert_with(|| name.to_owned());
            }
            for child in object.values() {
                if child.is_object() || child.is_array() {
                    detect_sources(child, expected);
                }
            }
        }
        Value::Array(items) => {
            for child in items {
                if child.is_object() || child.is_array() {
                    detect_sources(child, expected);
                }
            }
        }
        _ => {}
    }
}

fn detect_draft_sources(
    db: &Connection,
    project: &str,
    column: &str,
    table: &str,
    filter: &str,
    expected: &mut BTreeMap<String, String>,
) -> Result<(), String> {
    let mut statement = db
        .prepare(&format!(
            "{SCOPES} SELECT {column} FROM {table} WHERE {filter}"
        ))
        .map_err(db_error)?;
    let mut rows = statement.query([project]).map_err(db_error)?;
    while let Some(row) = rows.next().map_err(db_error)? {
        let raw: String = row.get(0).map_err(db_error)?;
        for path in [
            "/couplingWorkspace/editor",
            "/couplingWorkspace/input/bill",
            "/content/couplingWorkspace/editor",
            "/content/couplingWorkspace/input/bill",
        ] {
            if let Some(part) = project_payload_store::path(db, &raw, path)? {
                detect_sources(&part, expected);
            }
        }
    }
    Ok(())
}

fn expected_attachments(
    db: &Connection,
    project: &str,
) -> Result<BTreeMap<String, String>, String> {
    let mut expected = BTreeMap::new();
    detect_draft_sources(
        db,
        project,
        "draft_json",
        "project_working_draft",
        "project_id IN scopes",
        &mut expected,
    )?;
    detect_draft_sources(
        db,
        project,
        "payload_json",
        "project_coupling_archive",
        &format!("project_version_id IN ({VERSION})"),
        &mut expected,
    )?;
    Ok(expected)
}

fn attachment_records(expected: &BTreeMap<String, String>) -> Vec<Value> {
    expected
        .iter()
        .map(|(hash, name)| json!({"sha256":hash,"name":name}))
        .collect()
}

fn read_attachments(files: Vec<Attachment>) -> Result<BTreeMap<(String, String), Vec<u8>>, String> {
    if files.len() > 100 {
        return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());
    }
    let mut attachments = BTreeMap::new();
    let mut total = 0;
    for file in files {
        if file.name.trim().is_empty()
            || file.name.chars().count() > 255
            || file
                .name
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\'))
            || file.base64.len() > MAX_LOCAL_ATTACHMENT_BYTES.div_ceil(3) * 4
        {
            return Err("CLOUD_PROJECT_ATTACHMENT_INVALID".into());
        }
        let bytes = STANDARD
            .decode(file.base64)
            .map_err(|_| "CLOUD_PROJECT_ATTACHMENT_INVALID")?;
        total += bytes.len();
        if total > MAX_ATTACHMENTS || bytes.is_empty() || bytes.len() > MAX_LOCAL_ATTACHMENT_BYTES {
            return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());
        }
        attachments.insert((portable::digest(&bytes), file.name), bytes);
    }
    Ok(attachments)
}

fn write_records<W: Write + Seek>(
    db: &Connection,
    project: &str,
    archive: &mut ZipWriter<W>,
    options: SimpleFileOptions,
) -> Result<BTreeSet<String>, String> {
    let mut blocks = BTreeSet::new();
    for (table, selection) in TABLES {
        let selection = selection
            .replace("{version}", VERSION)
            .replace("{location}", LOCATION);
        // Root must be first, including multi-meter projects.
        let selection = if *table == "project" {
            "project_id IN scopes ORDER BY project_id<>?1,project_id"
        } else {
            &selection
        };
        let mut statement = db
            .prepare(&format!("{SCOPES} SELECT * FROM {table} WHERE {selection}"))
            .map_err(db_error)?;
        let columns = statement
            .column_names()
            .into_iter()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let mut rows = statement.query([project]).map_err(db_error)?;
        archive
            .start_file(format!("records/{table}.jsonl"), options)
            .map_err(file_error)?;
        while let Some(row) = rows.next().map_err(db_error)? {
            let mut object = Map::new();
            for (i, name) in columns.iter().enumerate() {
                let value = match row.get_ref(i).map_err(db_error)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(value) => json!(value),
                    ValueRef::Real(value) if value.is_finite() => json!(value),
                    ValueRef::Text(text) => {
                        let text = std::str::from_utf8(text).map_err(file_error)?;
                        if matches!(name.as_str(), "draft_json" | "payload_json") {
                            blocks.extend(project_archive_codec::shared_block_ids(text)?);
                        }
                        json!(text)
                    }
                    _ => return Err("CLOUD_PROJECT_PACKAGE_FAILED".into()),
                };
                object.insert(name.clone(), value);
            }
            serde_json::to_writer(&mut *archive, &object).map_err(file_error)?;
            archive.write_all(b"\n").map_err(file_error)?;
        }
    }
    Ok(blocks)
}

fn stored_attachments(
    db: &Connection,
    project: &str,
) -> Result<Vec<(String, String, i64)>, String> {
    let mut statement = db.prepare(&format!(
        "{SCOPES} SELECT DISTINCT sha256,name,bytes FROM project_attachment WHERE project_id IN scopes ORDER BY name,sha256"
    )).map_err(db_error)?;
    statement
        .query_map([project], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)
}

fn attachment_blob(db_path: &Path, hash: &str) -> Result<std::path::PathBuf, String> {
    if !portable::valid_hash(hash) {
        return Err("CLOUD_PROJECT_ATTACHMENT_INVALID".into());
    }
    Ok(db_path.with_extension("project-attachments").join(hash))
}

fn file_records(rows: &[(String, String, i64)]) -> Vec<Value> {
    rows.iter()
        .map(|(hash, name, size)| json!({"sha256":hash,"name":name,"bytes":size}))
        .collect()
}

fn build_package(
    db: &Connection,
    db_path: &Path,
    project: &str,
    acknowledged: Vec<String>,
) -> Result<(NamedTempFile, String, u64), String> {
    root_project(db, project)?;
    qualify_active_scopes(db,project)?;
    require_supported_transfer(db,project)?;
    let attachments = stored_attachments(db, project)?;
    let known = attachments
        .iter()
        .map(|(hash, _, _)| hash)
        .collect::<BTreeSet<_>>();
    let mut missing = expected_attachments(db, project)?;
    missing.retain(|hash, _| !known.contains(hash));
    let acknowledged = BTreeSet::from_iter(acknowledged);
    if missing.keys().any(|sha| !acknowledged.contains(sha)) {
        return Err("CLOUD_PROJECT_ATTACHMENTS_CHANGED".into());
    }
    let mut temp = NamedTempFile::new().map_err(file_error)?;
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    let mut archive = ZipWriter::new(temp.as_file_mut());
    archive
        .start_file("project.json", options)
        .map_err(file_error)?;
    let name = working_draft::open_working_draft(db, project)?
        .and_then(|draft| serde_json::to_value(draft.content).ok())
        .and_then(|content| content["projectName"].as_str().map(str::to_owned))
        .unwrap_or_default();
    serde_json::to_writer(&mut archive, &json!({
        "format":"YHC_DESKTOP_PROJECT_V1","projectId":project,"attachments":file_records(&attachments),
        "missingAttachments":attachment_records(&missing),"name":name,"scopeState":"ALL_ACTIVE_V1"
    })).map_err(file_error)?;
    for block_id in write_records(db, project, &mut archive, options)? {
        let block =
            project_payload_store::load_block(db, &block_id)?.ok_or("PROJECT_ARCHIVE_CORRUPT")?;
        project_archive_codec::block_bytes(&block_id, &block)?;
        archive
            .start_file(format!("blocks/{block_id}"), options)
            .map_err(file_error)?;
        serde_json::to_writer(
            &mut archive,
            &json!({
                "encoding":block.encoding,"decodedBytes":block.decoded_bytes,"data":block.data
            }),
        )
        .map_err(file_error)?;
    }
    let mut included = BTreeSet::new();
    for (hash, _, size) in attachments {
        if size > MAX_CLOUD_ATTACHMENT_BYTES as i64 {
            return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());
        }
        if !included.insert(hash.clone()) {
            continue;
        }
        let bytes = transfer::regular_bytes(&attachment_blob(db_path, &hash)?,size as u64)?;
        if bytes.len() as i64 != size || portable::digest(&bytes) != hash {
            return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());
        }
        archive
            .start_file(format!("attachments/{hash}"), options)
            .map_err(file_error)?;
        archive.write_all(&bytes).map_err(file_error)?;
    }
    archive.finish().map_err(file_error)?;
    let size = temp.as_file().metadata().map_err(file_error)?.len();
    if size > MAX_PACKAGE {
        return Err("CLOUD_PROJECT_SIZE_LIMIT".into());
    }
    temp.as_file_mut().rewind().map_err(file_error)?;
    let mut hash = Sha256::new();
    std::io::copy(temp.as_file_mut(), &mut hash).map_err(file_error)?;
    Ok((temp, format!("{:x}", hash.finalize()), size))
}

fn qualify_active_scopes(db:&Connection,project:&str)->Result<(),String>{
    let removed:i64=db.query_row(&format!("{SCOPES} SELECT count(*) FROM project_removal WHERE project_id IN scopes"),[project],|r|r.get(0)).map_err(db_error)?;
    if removed!=0{return Err("CLOUD_PROJECT_REMOVED_SCOPE_UNSUPPORTED".into());}Ok(())
}

fn cloud_request(
    client: Client,
    project: Option<(&str, NamedTempFile, String, u64)>,
) -> Result<Value, String> {
    let origin = Profile::compiled()?.origin;
    tauri::async_runtime::block_on(async move {
        let request = if let Some((id, file, hash, size)) = project.as_ref() {
            let stream = tokio_util::io::ReaderStream::new(
                tokio::fs::File::open(file.path())
                    .await
                    .map_err(file_error)?,
            );
            client
                .request(Method::PUT, format!("{origin}{PATH}/{id}"))
                .header("Content-Type", "application/zip")
                .header("Content-Length", *size)
                .header("X-Project-SHA256", hash)
                .body(reqwest::Body::wrap_stream(stream))
                .timeout(std::time::Duration::from_secs(600))
        } else {
            client.get(format!("{origin}{PATH}"))
        };
        let mut response = request
            .send()
            .await
            .map_err(|_| "CLOUD_PROJECT_NETWORK_FAILED")?;
        let status = response.status();
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "CLOUD_PROJECT_NETWORK_FAILED")?
        {
            if bytes.len() + chunk.len() > 65536 {
                return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        let value: Value =
            serde_json::from_slice(&bytes).map_err(|_| "CLOUD_PROJECT_RESPONSE_INVALID")?;
        if status.is_success() {
            return Ok(value);
        }
        Err(match value["detail"].as_str() {
            Some("ACCOUNT_SESSION_REQUIRED") => "ACCOUNT_SESSION_REQUIRED",
            Some("CLOUD_PROJECT_QUOTA_REACHED") => "CLOUD_PROJECT_QUOTA_REACHED",
            Some("CLOUD_PROJECT_ALREADY_UPLOADED") => "CLOUD_PROJECT_ALREADY_UPLOADED",
            Some("CLOUD_PROJECT_SIZE_LIMIT") => "CLOUD_PROJECT_SIZE_LIMIT",
            _ => "CLOUD_PROJECT_STORAGE_UNAVAILABLE",
        }
        .into())
    })
}

#[tauri::command]
pub(crate) async fn read_cloud_project_state(
    app: tauri::AppHandle,
    account_epoch: u64,
) -> Result<Value, String> {
    product_account::command(app, move |app, _| {
        let access = app.state::<Arc<product_account::AccountAccess>>();
        let (epoch, owner, client) = access.lease()?;
        if epoch != account_epoch {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        let state = cloud_request(client, None);
        access.with_lease(epoch, &owner, || state)
    })
    .await
}

#[tauri::command]
pub(crate) async fn inspect_cloud_project_upload(
    app: tauri::AppHandle,
    project_id: String,
    account_epoch: u64,
) -> Result<Vec<Value>, String> {
    product_account::command(app, move |app, path| {
        let access = app.state::<Arc<product_account::AccountAccess>>();
        let (epoch, owner, _) = access.lease()?;
        if epoch != account_epoch {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        let mut db = working_draft::open_initialized_database(&path)?;
        let tx = db.transaction().map_err(db_error)?;
        root_project(&tx, &project_id)?;
        let mut sources = expected_attachments(&tx, &project_id)?;
        for (hash, _, _) in stored_attachments(&tx, &project_id)? {
            sources.remove(&hash);
        }
        access.with_lease(epoch, &owner, || Ok(attachment_records(&sources)))
    })
    .await
}

#[tauri::command]
pub(crate) async fn upload_cloud_project(
    app: tauri::AppHandle,
    project_id: String,
    account_epoch: u64,
    acknowledged_missing: Vec<String>,
) -> Result<Value, String> {
    product_account::command(app, move |app, path| {
        let access = app.state::<Arc<product_account::AccountAccess>>();
        let (epoch, owner, client) = access.lease()?;
        if epoch != account_epoch {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        let mut db = working_draft::open_initialized_database(&path)?;
        let tx = db.transaction().map_err(db_error)?;
        let (package, hash, size) = build_package(&tx, &path, &project_id, acknowledged_missing)?;
        drop(tx);
        access.with_lease(epoch, &owner, || Ok(()))?;
        let state = cloud_request(client, Some((&project_id, package, hash, size)));
        access.with_lease(epoch, &owner, || state)
    })
    .await
}

fn project_root(db: &Connection, project: &str) -> Result<String, String> {
    let root = db
        .query_row(
            "SELECT COALESCE((SELECT root_project_id FROM project_meter_scope WHERE workspace_id=?1),(SELECT root_project_id FROM project_factory_scope WHERE workspace_id=?1),?1)",
            [project],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(db_error)?
        .unwrap_or_else(|| project.to_owned());
    root_project(db, &root)?;
    Ok(root)
}

#[tauri::command]
pub(crate) async fn list_project_attachments(
    app: tauri::AppHandle,
    project_id: String,
) -> Result<Vec<Value>, String> {
    product_account::command(app, move |_, path| {
        let db = working_draft::open_initialized_database(&path)?;
        Ok(file_records(&stored_attachments(
            &db,
            &project_root(&db, &project_id)?,
        )?))
    })
    .await
}

#[tauri::command]
pub(crate) async fn add_project_attachments(
    app: tauri::AppHandle,
    project_id: String,
    attachments: Vec<Attachment>,
) -> Result<Vec<Value>, String> {
    product_account::command(app, move |_, path| {
        let mut db = working_draft::open_initialized_database(&path)?;
        let attachments = read_attachments(attachments)?;
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_error)?;
        let root = project_root(&tx, &project_id)?;
        for ((hash, name), bytes) in attachments {
            persist_attachment(&tx, &path, &root, &name, &hash, &bytes)?;
        }
        let files = file_records(&stored_attachments(&tx, &root)?);
        tx.commit().map_err(db_error)?;
        Ok(files)
    })
    .await
}

fn persist_attachment(
    db: &Connection,
    path: &Path,
    project: &str,
    name: &str,
    hash: &str,
    bytes: &[u8],
) -> Result<(), String> {
    let target = attachment_blob(path, hash)?;
    let directory = target.parent().ok_or("CLOUD_PROJECT_ATTACHMENT_INVALID")?;
    std::fs::create_dir_all(directory).map_err(file_error)?;
    let mut staged = NamedTempFile::new_in(directory).map_err(file_error)?;
    staged.write_all(bytes).map_err(file_error)?;
    staged.as_file().sync_all().map_err(file_error)?;
    match staged.persist_noclobber(&target) {
        Ok(_) => {}
        Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
            if std::fs::read(&target).map_err(file_error)? != bytes {
                return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());
            }
        }
        Err(error) => return Err(file_error(error)),
    }
    db.execute("INSERT OR IGNORE INTO project_attachment(project_id,sha256,name,bytes) VALUES (?1,?2,?3,?4)",
        rusqlite::params![project,hash,name,bytes.len() as i64]).map_err(db_error)?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn read_project_attachment(
    app: tauri::AppHandle,
    project_id: String,
    sha256: String,
) -> Result<tauri::ipc::Response, String> {
    product_account::command(app, move |_, path| {
        let db = working_draft::open_initialized_database(&path)?;
        let root = project_root(&db, &project_id)?;
        let rows = stored_attachments(&db, &root)?;
        let (_, _, length) = rows
            .iter()
            .find(|(hash, _, _)| hash == &sha256)
            .ok_or("CLOUD_PROJECT_ATTACHMENT_INVALID")?;
        let bytes = std::fs::read(attachment_blob(&path, &sha256)?).map_err(file_error)?;
        if bytes.len() as i64 != *length || portable::digest(&bytes) != sha256 {
            return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}

fn download_package(
    client: &Client,
    project: &str,
    previous: Option<&str>,
) -> Result<Option<(NamedTempFile, String)>, String> {
    let origin = Profile::compiled()?.origin;
    tauri::async_runtime::block_on(async {
        let mut request = client
            .get(format!("{origin}{PATH}/{project}"))
            .timeout(std::time::Duration::from_secs(600));
        if let Some(hash) = previous {
            request = request.header("If-None-Match", format!("\"{hash}\""));
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| "CLOUD_PROJECT_NETWORK_FAILED")?;
        if response.status() == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(None);
        }
        if !response.status().is_success()
            || response
                .content_length()
                .is_none_or(|n| n > MAX_PACKAGE || n == 0)
        {
            return Err("CLOUD_PROJECT_DOWNLOAD_FAILED".into());
        }
        let size = response.content_length().unwrap_or_default();
        let expected = response
            .headers()
            .get("x-project-sha256")
            .and_then(|v| v.to_str().ok())
            .filter(|v| portable::valid_hash(v))
            .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?
            .to_owned();
        let temp = NamedTempFile::new().map_err(file_error)?;
        let mut out = tokio::fs::File::from_std(temp.reopen().map_err(file_error)?);
        let mut actual = 0;
        let mut hash = Sha256::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "CLOUD_PROJECT_NETWORK_FAILED")?
        {
            actual += chunk.len() as u64;
            if actual > size {
                return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
            }
            hash.update(&chunk);
            tokio::io::AsyncWriteExt::write_all(&mut out, &chunk)
                .await
                .map_err(file_error)?;
        }
        tokio::io::AsyncWriteExt::flush(&mut out)
            .await
            .map_err(file_error)?;
        if actual != size || format!("{:x}", hash.finalize()) != expected {
            return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
        }
        Ok(Some((temp, expected)))
    })
}

// Cloud-origin projects use the same V1 draft and project identity. Existing local
// rows are left intact. Cloud-to-desktop does not silently apply a later edit.
fn install_h5_project(
    db: &mut Connection,
    path: &Path,
    project: &str,
    owner: &str,
    package: &NamedTempFile,
    digest: &str,
) -> Result<bool, String> {
    require_supported_transfer(db,project)?;
    let mut zip =
        zip::ZipArchive::new(package.reopen().map_err(file_error)?).map_err(file_error)?;
    if zip.by_name("records/project_version.jsonl").is_ok() {
        drop(zip);
        let prepared=transfer::PreparedTransfer::read_owned(package,project)?;
        if prepared.digest!=digest{return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());}
        return prepared.install(db,path,owner);
    }
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let local_exists = tx
        .query_row(
            "SELECT 1 FROM project WHERE project_id=?1",
            [project],
            |_| Ok(()),
        )
        .optional()
        .map_err(db_error)?
        .is_some();
    if local_exists
        && tx
            .query_row(
                "SELECT owner_user_id FROM project_cloud_owner WHERE project_id=?1",
                [project],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(db_error)?
            .as_deref()
            != Some(owner)
    {
        return Ok(false);
    }
    let mut root = String::new();
    BufReader::new(
        zip.by_name("records/project.jsonl")
            .map_err(file_error)?
            .take(65536),
    )
    .read_line(&mut root)
    .map_err(file_error)?;
    let row: Value = serde_json::from_str(&root).map_err(file_error)?;
    if row["project_id"] != project || row["project_kind"] != "SINGLE_ENTERPRISE" {
        return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
    }
    let created = row["created_at"]
        .as_str()
        .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
    let mut draft = String::new();
    BufReader::new(
        zip.by_name("records/project_working_draft.jsonl")
            .map_err(file_error)?
            .take(MAX_WEB_DRAFT_LINE),
    )
    .read_line(&mut draft)
    .map_err(file_error)?;
    let draft: Value = serde_json::from_str(&draft).map_err(file_error)?;
    let draft_json = draft["draft_json"]
        .as_str()
        .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
    if draft["project_id"] != project || draft["revision"] != 1 || draft["saved_at"] != created {
        return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
    }
    let content: working_draft::DraftContent =
        serde_json::from_str(draft_json).map_err(file_error)?;
    working_draft::validate_content(&content)?;
    if local_exists {
        if tx
            .query_row(
                "SELECT 1 FROM project_removal WHERE project_id=?1",
                [project],
                |_| Ok(()),
            )
            .optional()
            .map_err(db_error)?
            .is_some()
        {
            return Ok(false);
        }
    } else {
        tx.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE',?2)",rusqlite::params![project,created]).map_err(db_error)?;
        tx.execute("INSERT INTO project_cloud_owner(project_id,owner_user_id,package_sha256) VALUES(?1,?2,?3)",
            rusqlite::params![project,owner,digest]).map_err(db_error)?;
        tx.execute("INSERT INTO project_working_draft(project_id,revision,saved_at,draft_json) VALUES(?1,1,?2,?3)",
            rusqlite::params![project,created,serde_json::to_string(&content).map_err(file_error)?]).map_err(db_error)?;
    }
    let mut raw = String::new();
    zip.by_name("records/project_attachment.jsonl")
        .map_err(file_error)?
        .take(65536)
        .read_to_string(&mut raw)
        .map_err(file_error)?;
    for line in raw.lines() {
        let row: Value = serde_json::from_str(line).map_err(file_error)?;
        let name = row["name"]
            .as_str()
            .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
        let digest = row["sha256"]
            .as_str()
            .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
        let size = row["bytes"]
            .as_u64()
            .filter(|&n| n > 0 && n <= MAX_CLOUD_ATTACHMENT_BYTES as u64)
            .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
        if row["project_id"] != project
            || name.trim().is_empty()
            || name
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\'))
        {
            return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());
        }
        let mut bytes = Vec::new();
        zip.by_name(&format!("attachments/{digest}"))
            .map_err(file_error)?
            .take(size + 1)
            .read_to_end(&mut bytes)
            .map_err(file_error)?;
        if bytes.len() as u64 != size || portable::digest(&bytes) != digest {
            return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());
        }
        persist_attachment(&tx, path, project, name, digest, &bytes)?;
    }
    tx.execute(
        "UPDATE project_cloud_owner SET package_sha256=?2 WHERE project_id=?1",
        rusqlite::params![project, digest],
    )
    .map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(!local_exists)
}

#[tauri::command]
pub(crate) async fn sync_cloud_project_uploads(
    app: tauri::AppHandle,
    account_epoch: u64,
) -> Result<Value, String> {
    product_account::command(app, move |app, path| {
        let access = app.state::<Arc<product_account::AccountAccess>>();
        let (epoch, owner, client) = access.lease()?;
        if epoch != account_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
        let state = cloud_request(client.clone(), None)?;
        let ids = state["webProjectIds"].as_array().ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
        let mut db = working_draft::open_initialized_database(&path)?;
        let mut count = 0;
        let mut issues=Vec::new();
        for id in ids {
            let id = id.as_str().filter(|v|Uuid::parse_str(v).is_ok_and(|u|u.to_string()==*v))
                .ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
            access.with_lease(epoch, &owner, || Ok(()))?;
            let received=(||->Result<(),String>{
            let previous = db.query_row("SELECT package_sha256 FROM project_cloud_owner WHERE project_id=?1 AND owner_user_id=?2",
                rusqlite::params![id,owner], |r| r.get::<_,String>(0)).optional().map_err(db_error)?;
            let temporary=state["temporaryProjects"].as_array().and_then(|rows|rows.iter().find(|row|row["projectId"]==id&&row["status"]=="ACTIVE"));
            let retained=temporary.and_then(|row|row["versionId"].as_str()).and_then(|version|temporary_package_path(&path,&owner,version).ok()).is_some_and(|p|p.is_file());
            if let Some((package,digest)) = download_package(&client, id, if temporary.is_some()&&!retained{None}else{previous.as_deref()})? {
                if temporary.is_some_and(|row|row["sha256"]!=digest){return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
                let mut prepared=None;
                if temporary.is_some(){
                    let mut archive=zip::ZipArchive::new(package.reopen().map_err(file_error)?).map_err(file_error)?;
                    // The complete format is separately qualified before any
                    // install; its shared blocks are not attachment members.
                    let complete=archive.by_name("records/project_version.jsonl").is_ok();
                    if !complete{
                        if archive.len()>104{return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());}
                        let mut expanded=0u64;for index in 0..archive.len(){expanded=expanded.saturating_add(archive.by_index(index).map_err(file_error)?.size());}
                        if expanded>MAX_ATTACHMENTS as u64+2*1024*1024{return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());}
                    }else{drop(archive);let qualified=transfer::PreparedTransfer::read_owned(&package,id)?;if qualified.digest!=digest{return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());}prepared=Some(qualified);}
                }
                if access.with_lease(epoch, &owner, ||if let Some(prepared)=prepared{prepared.install(&mut db,&path,&owner)}else{install_h5_project(&mut db,&path,id,&owner,&package,&digest)})? { count += 1; }
                if let Some(row)=temporary{
                    if row["sha256"]!=digest{return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
                    let version=row["versionId"].as_str().ok_or("CLOUD_PROJECT_RESPONSE_INVALID")?;
                    access.with_lease(epoch,&owner,||Ok(()))?;
                    retain_temporary_package(&path,&owner,version,&digest,&package)?;
                    access.with_lease(epoch,&owner,||Ok(()))?;
                }
            }
            Ok(())})();
            if let Err(error)=received{
                access.with_lease(epoch,&owner,||Ok(()))?;
                let code=if error.len()<=96&&error.bytes().all(|b|b.is_ascii_uppercase()||b==b'_'){error}else{"CLOUD_PROJECT_RECEIVE_FAILED".into()};
                issues.push(json!({"projectId":id,"code":code}));
            }
        }
        Ok(json!({"imported":count,"issues":issues}))
    }).await
}

fn temporary_path_guard(path:&Path)->Result<(),String>{
    #[cfg(windows)]use std::os::windows::fs::MetadataExt;
    for parent in path.ancestors(){match std::fs::symlink_metadata(parent){
        Ok(info)=>{if info.file_type().is_symlink(){return Err("TEMPORARY_PATH_REDIRECT".into());}
            #[cfg(windows)]if info.file_attributes()&0x400!=0{return Err("TEMPORARY_PATH_REDIRECT".into());}},
        Err(error)if error.kind()==std::io::ErrorKind::NotFound=>(),Err(_)=>return Err("TEMPORARY_LOCAL_STORAGE_UNAVAILABLE".into())
    }}Ok(())
}
fn temporary_package_path(path:&Path,owner:&str,version:&str)->Result<std::path::PathBuf,String>{
    for id in [owner,version]{if Uuid::parse_str(id).is_err()||Uuid::parse_str(id).unwrap().to_string()!=id{return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}}
    Ok(path.parent().ok_or("TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?.join("temporary-relay").join(owner).join(format!("{version}.zip")))
}
fn temporary_file_hash(path:&Path)->Result<String,String>{
    temporary_path_guard(path)?;let file=std::fs::File::open(path).map_err(|_|"TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?;
    let info=file.metadata().map_err(file_error)?;if !info.is_file()||info.len()==0||info.len()>MAX_PACKAGE{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
    let mut source=BufReader::new(file);let mut hash=Sha256::new();let mut buffer=vec![0;1024*1024];let mut total=0u64;
    loop{let n=source.read(&mut buffer).map_err(file_error)?;if n==0{break;}total+=n as u64;if total>MAX_PACKAGE{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}hash.update(&buffer[..n]);}
    if total!=info.len(){return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}Ok(format!("{:x}",hash.finalize()))
}
fn retain_temporary_package(path:&Path,owner:&str,version:&str,digest:&str,package:&NamedTempFile)->Result<(),String>{
    let _serial=TEMPORARY_STORAGE_LOCK.lock().map_err(|_|"TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?;
    if !portable::valid_hash(digest)||temporary_file_hash(package.path())?!=digest{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
    let target=temporary_package_path(path,owner,version)?;temporary_path_guard(&target)?;
    if target.exists(){return if temporary_file_hash(&target)?==digest{Ok(())}else{Err("TEMPORARY_LOCAL_PACKAGE_CONFLICT".into())};}
    let folder=target.parent().unwrap();std::fs::create_dir_all(folder).map_err(file_error)?;temporary_path_guard(&target)?;
    let size=package.as_file().metadata().map_err(file_error)?.len();if size>MAX_PACKAGE{return Err("TEMPORARY_LOCAL_STORAGE_BUDGET".into());}temporary_storage_budget(folder,size)?;
    let mut staged=NamedTempFile::new_in(folder).map_err(file_error)?;let copied=std::io::copy(&mut package.reopen().map_err(file_error)?.take(size+1),staged.as_file_mut()).map_err(file_error)?;
    if copied!=size{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}staged.as_file().sync_all().map_err(file_error)?;
    if temporary_file_hash(staged.path())?!=digest{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
    match staged.persist_noclobber(&target){Ok(_)=>Ok(()),Err(error)if error.error.kind()==std::io::ErrorKind::AlreadyExists=>if temporary_file_hash(&target)?==digest{Ok(())}else{Err("TEMPORARY_LOCAL_PACKAGE_CONFLICT".into())},Err(error)=>Err(file_error(error))}
}
fn temporary_storage_budget(folder:&Path,additional:u64)->Result<(),String>{
    let mut total=additional;let mut count=1usize;
    for entry in std::fs::read_dir(folder).map_err(file_error)?{
        let entry=entry.map_err(file_error)?;temporary_path_guard(&entry.path())?;let info=entry.metadata().map_err(file_error)?;
        count+=1;total=total.checked_add(info.len()).ok_or("TEMPORARY_LOCAL_STORAGE_BUDGET")?;
        if !info.is_file()||count>512||total>2*1024*1024*1024{return Err("TEMPORARY_LOCAL_STORAGE_BUDGET".into());}
    }Ok(())
}
fn verify_temporary_reopen(path:&Path,owner:&str,project:&str,version:&str,digest:&str)->Result<Value,String>{
    let package=temporary_package_path(path,owner,version)?;if temporary_file_hash(&package)?!=digest{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
    let mut zip=zip::ZipArchive::new(std::fs::File::open(&package).map_err(file_error)?).map_err(file_error)?;
    if zip.by_name("records/project_version.jsonl").is_ok(){
        drop(zip);let prepared=transfer::PreparedTransfer::read(&package,project)?;
        if prepared.digest!=digest{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
        let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(db_error)?;
        prepared.verify_saved(&db,path,owner)?;
        return Ok(json!({"sha256":digest,"reopenedSha256":digest,"visualSha256":null}));
    }
    if zip.len()>104||zip.file_names().any(|name|!matches!(name,"project.json"|"records/project.jsonl"|"records/project_working_draft.jsonl"|"records/project_attachment.jsonl")&&!name.strip_prefix("attachments/").is_some_and(portable::valid_hash)){return Err("TEMPORARY_PACKAGE_REOPEN_UNSUPPORTED".into());}
    let mut read=|name:&str|->Result<String,String>{let entry=zip.by_name(name).map_err(file_error)?;let limit=if name.ends_with("_draft.jsonl"){MAX_WEB_DRAFT_LINE}else{1024*1024};if entry.size()>limit{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}let mut s=String::new();entry.take(limit+1).read_to_string(&mut s).map_err(file_error)?;Ok(s)};
    let meta:Value=serde_json::from_str(&read("project.json")?).map_err(file_error)?;
    if meta["format"]!="YHC_DESKTOP_PROJECT_V1"||meta["source"]!="H5"||meta["projectId"]!=project||!meta["missingAttachments"].as_array().is_some_and(Vec::is_empty){return Err("TEMPORARY_PACKAGE_REOPEN_UNSUPPORTED".into());}
    let draft:Value=serde_json::from_str(read("records/project_working_draft.jsonl")?.trim()).map_err(file_error)?;
    let expected:working_draft::DraftContent=serde_json::from_str(draft["draft_json"].as_str().ok_or("TEMPORARY_LOCAL_PACKAGE_INVALID")?).map_err(file_error)?;
    let attachments=read("records/project_attachment.jsonl")?;drop(read);
    // A separate, read-only connection follows the normal project-open path.
    // No SQLite write lock spans ZIP/media inspection or the network receipt.
    temporary_path_guard(path)?;let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(db_error)?;
    require_supported_transfer(&db,project)?;
    cloud_project_access(&db,project,Some(owner))?;
    let stored:String=db.query_row("SELECT package_sha256 FROM project_cloud_owner WHERE project_id=?1 AND owner_user_id=?2",rusqlite::params![project,owner],|row|row.get(0)).map_err(db_error)?;
    if stored!=digest{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
    let opened=working_draft::open_working_draft(&db,project)?.ok_or("TEMPORARY_LOCAL_DRAFT_CONFLICT")?;
    let opened=serde_json::to_value(opened.content).map_err(file_error)?;let expected=serde_json::to_value(expected).map_err(file_error)?;
    if opened!=expected&&!temporary_resume_matches(path,owner,project,digest,&expected,&opened)?{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
    let files=stored_attachments(&db,project)?;let mut total=0u64;let mut count=0;
    let mut expected_files=std::collections::BTreeSet::new();
    for line in attachments.lines().filter(|line|!line.trim().is_empty()){
        count+=1;if count>100{return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());}
        let item:Value=serde_json::from_str(line).map_err(file_error)?;let hash=item["sha256"].as_str().filter(|v|portable::valid_hash(v)).ok_or("TEMPORARY_LOCAL_PACKAGE_INVALID")?;
        let name=item["name"].as_str().ok_or("TEMPORARY_LOCAL_PACKAGE_INVALID")?;let size=item["bytes"].as_u64().filter(|v|*v>0&&*v<=MAX_CLOUD_ATTACHMENT_BYTES as u64).ok_or("CLOUD_PROJECT_ATTACHMENT_LIMIT")?;
        total+=size;if total>MAX_ATTACHMENTS as u64||item["project_id"]!=project||!expected_files.insert((hash.to_owned(),name.to_owned(),size as i64))||!files.iter().any(|(h,n,s)|h==hash&&n==name&&*s==size as i64){return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}
        let local=attachment_blob(path,hash)?;temporary_path_guard(&local)?;let mut bytes=Vec::new();std::fs::File::open(local).map_err(file_error)?.take(size+1).read_to_end(&mut bytes).map_err(file_error)?;
        if bytes.len()as u64!=size||portable::digest(&bytes)!=hash{return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}
    }
    if files.into_iter().collect::<std::collections::BTreeSet<_>>()!=expected_files{return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}
    Ok(json!({"sha256":digest,"reopenedSha256":digest,"visualSha256":null}))
}
fn temporary_resume_file(path:&Path,owner:&str,project:&str,digest:&str)->Result<std::path::PathBuf,String>{
    if !portable::valid_hash(digest)||Uuid::parse_str(project).is_err(){return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
    let parent=temporary_package_path(path,owner,project)?.parent().unwrap().to_path_buf();
    Ok(parent.join(format!("resume-{project}-{digest}.sealed")))
}
fn temporary_resume_context(path:&Path,owner:&str,project:&str,digest:&str)->Vec<u8>{format!("YHC RELAY NORMAL RESUME v1:{}:{owner}:{project}:{digest}",path.display()).into_bytes()}
pub(crate) fn record_temporary_resume(path:&Path,owner:&str,project:&str,digest:&str,source:&working_draft::DraftContent,target:&working_draft::DraftContent)->Result<(),String>{
    let _serial=TEMPORARY_STORAGE_LOCK.lock().map_err(|_|"TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?;
    let source=serde_json::to_value(source).map_err(file_error)?;let target=serde_json::to_value(target).map_err(file_error)?;
    if source["schemaVersion"]!=1||target["schemaVersion"]!=4{return Ok(());}
    let file=temporary_resume_file(path,owner,project,digest)?;temporary_path_guard(&file)?;
    let folder=file.parent().unwrap();if !folder.is_dir(){return Ok(());} // No legacy-project sidecar or new folder.
    let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(db_error)?;
    let header:Value=db.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project],|row|Ok(json!({"project_id":project,"revision":row.get::<_,i64>(0)?,"saved_at":row.get::<_,String>(1)?,"draft_json":row.get::<_,String>(2)?}))).map_err(db_error)?;
    if serde_json::to_value(working_draft::open_working_draft(&db,project)?.ok_or("TEMPORARY_LOCAL_DRAFT_CONFLICT")?.content).map_err(file_error)?!=target{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
    let value=json!({"source":portable::digest(&serde_json::to_vec(&source).map_err(file_error)?),"target":portable::digest(&serde_json::to_vec(&target).map_err(file_error)?),"header":header});
    if file.exists(){return if temporary_resume_matches(path,owner,project,digest,&source,&target)?{Ok(())}else{Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into())};}
    let cipher=crate::protected_data::seal(&serde_json::to_vec(&value).map_err(file_error)?,true,&temporary_resume_context(path,owner,project,digest))?;
    if cipher.len()>16384{return Err("TEMPORARY_LOCAL_STORAGE_BUDGET".into());}temporary_storage_budget(folder,cipher.len()as u64)?;
    let mut stage=NamedTempFile::new_in(folder).map_err(file_error)?;stage.write_all(&cipher).map_err(file_error)?;stage.as_file().sync_all().map_err(file_error)?;
    stage.persist_noclobber(file).map_err(file_error)?;Ok(())
}
fn decode_temporary_resume(path:&Path,owner:&str,project:&str,pin:&str,file:&Path)->Result<Value,String>{
    temporary_path_guard(file)?;let input=std::fs::File::open(file).map_err(file_error)?;let mut cipher=Vec::new();input.take(16385).read_to_end(&mut cipher).map_err(file_error)?;
    if cipher.len()>16384{return Err("TEMPORARY_LOCAL_PACKAGE_INVALID".into());}
    let bytes=crate::protected_data::seal(&cipher,false,&temporary_resume_context(path,owner,project,pin))?;serde_json::from_slice(&bytes).map_err(file_error)
}
fn temporary_resume_saved_matches(path:&Path,owner:&str,project:&str,digest:&str,source:&Value,target:&Value,header:&Value)->Result<bool,String>{
    if source["schemaVersion"]!=1||target["schemaVersion"]!=4{return Ok(false);}
    let file=temporary_resume_file(path,owner,project,digest)?;
    let source=portable::digest(&serde_json::to_vec(source).map_err(file_error)?);let target=portable::digest(&serde_json::to_vec(target).map_err(file_error)?);
    let matches=|value:Value|value["source"]==source&&value["target"]==target&&value["header"]==*header;
    if file.is_file(){return Ok(matches(decode_temporary_resume(path,owner,project,digest,&file)?));}
    // An attachment-only next version may retain the exact sealed conversion.
    // Header equality still rejects a later same-content user Save.
    let folder=file.parent().ok_or("TEMPORARY_LOCAL_STORAGE_UNAVAILABLE")?;if !folder.is_dir(){return Ok(false);}
    let prefix=format!("resume-{project}-");let mut count=0;
    for item in std::fs::read_dir(folder).map_err(file_error)?{count+=1;if count>512{return Err("TEMPORARY_LOCAL_STORAGE_BUDGET".into());}let item=item.map_err(file_error)?;let name=item.file_name();let name=name.to_str().unwrap_or("");
        if let Some(pin)=name.strip_prefix(&prefix).and_then(|v|v.strip_suffix(".sealed")).filter(|v|portable::valid_hash(v)){
            if decode_temporary_resume(path,owner,project,pin,&item.path()).is_ok_and(matches){return Ok(true);}
        }
    }Ok(false)
}
fn temporary_resume_matches(path:&Path,owner:&str,project:&str,digest:&str,source:&Value,target:&Value)->Result<bool,String>{
    let exact=temporary_resume_file(path,owner,project,digest)?;temporary_path_guard(&exact)?;
    let expected=json!({"source":portable::digest(&serde_json::to_vec(source).map_err(file_error)?),"target":portable::digest(&serde_json::to_vec(target).map_err(file_error)?)});
    if source["schemaVersion"]!=1||target["schemaVersion"]!=4{return Ok(false);}
    let decode=|file:&Path,pin:&str|->Result<Value,String>{decode_temporary_resume(path,owner,project,pin,file)};
    let matches=|value:Value|value["source"]==expected["source"]&&value["target"]==expected["target"];
    if exact.exists(){return Ok(matches(decode(&exact,digest)?));}
    // A later phone version may add only attachments. Carry a sealed, proven
    // normal conversion only when the complete source and current target still
    // match. The new package, version and every new attachment are checked above.
    let parent=exact.parent().unwrap();if !parent.is_dir(){return Ok(false);}
    let prefix=format!("resume-{project}-");let mut count=0;
    for item in std::fs::read_dir(parent).map_err(file_error)?{count+=1;if count>512{return Err("TEMPORARY_LOCAL_STORAGE_BUDGET".into());}let item=item.map_err(file_error)?;let name=item.file_name();let name=name.to_str().unwrap_or("");
        if let Some(pin)=name.strip_prefix(&prefix).and_then(|v|v.strip_suffix(".sealed")).filter(|v|portable::valid_hash(v)){
            if decode(&item.path(),pin).is_ok_and(matches){return Ok(true);}
        }
    }Ok(false)
}

#[tauri::command]
pub(crate) async fn confirm_temporary_cloud_project(app:tauri::AppHandle,account_epoch:u64,project_id:String,version_id:String,sha256:String,visual_sha256:Option<String>,visual_design:Option<Value>)->Result<Value,String>{
    product_account::command(app,move|app,path|{
        if Uuid::parse_str(&project_id).is_err()||Uuid::parse_str(&version_id).is_err()||!portable::valid_hash(&sha256){return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
        let access=app.state::<Arc<product_account::AccountAccess>>();let(epoch,owner,client)=access.lease()?;if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
        let mut proof=verify_temporary_reopen(&path,&owner,&project_id,&version_id,&sha256)?;
        let state=cloud_request(client.clone(),None)?;let expected=visual_transfer::head(&state,&project_id,&version_id,&sha256)?;
        if expected!=visual_sha256{return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
        if let Some(revision)=expected{
            visual_transfer::verify_visual(&path,&owner,&project_id,&version_id,&sha256,&revision,visual_design.as_ref().ok_or("TEMPORARY_VISUAL_REOPEN_VERIFICATION_REQUIRED")?)?;
            proof["visualSha256"]=json!(revision);
        }else if visual_design.is_some(){return Err("TEMPORARY_SAVED_VERSION_CHANGED".into());}
        access.with_lease(epoch,&owner,||Ok(()))?;
        let result=tauri::async_runtime::block_on(async{
            let mut response=client.post(format!("{}{PATH}/{project_id}/temporary-receipt/{version_id}",Profile::compiled()?.origin)).timeout(std::time::Duration::from_secs(20)).json(&proof).send().await.map_err(|_|"CLOUD_PROJECT_NETWORK_FAILED")?;
            let status=response.status();let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"CLOUD_PROJECT_RESPONSE_INVALID")?{if bytes.len()+chunk.len()>65536{return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());}bytes.extend_from_slice(&chunk);}
            let value:Value=serde_json::from_slice(&bytes).map_err(|_|"CLOUD_PROJECT_RESPONSE_INVALID")?;
            if !status.is_success(){return Err(value["detail"].as_str().filter(|v|v.starts_with("TEMPORARY_")&&v.len()<80&&v.bytes().all(|c|c.is_ascii_uppercase()||c==b'_')).unwrap_or("CLOUD_PROJECT_STORAGE_UNAVAILABLE").to_string());}
            if value["status"]!="ACKED"||value["versionId"]!=version_id||value["sha256"]!=sha256{return Err("CLOUD_PROJECT_RESPONSE_INVALID".into());}Ok(value)
        });access.with_lease(epoch,&owner,||result)
    }).await
}

pub(crate) fn cloud_project_access(
    db: &Connection,
    project: &str,
    owner: Option<&str>,
) -> Result<(), String> {
    let stored = db
        .query_row(
            "SELECT owner_user_id FROM project_cloud_owner WHERE project_id = COALESCE(
            (SELECT root_project_id FROM project_meter_scope WHERE workspace_id=?1),
            (SELECT root_project_id FROM project_factory_scope WHERE workspace_id=?1), ?1)",
            [project],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(db_error)?;
    if stored.is_some() && stored.as_deref() != owner {
        return Err("PROJECT_SIGN_IN_REQUIRED".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "explicit pinned Phase41 synthetic native readback; never reads account/session tables"]
    fn published_complete_receipt_reads_the_actual_phase41_native_snapshot(){
        let path=std::path::PathBuf::from(std::env::var("YHC_APPROVED_RELAY_NATIVE_DB").expect("explicit isolated profile required"));
        assert_eq!(path,std::path::PathBuf::from(r"C:\example\clients\local-sessions\phase41-complete-relay-native\desktop-local.sqlite3"));
        verify_temporary_reopen(&path,"64d72513-7aa6-4760-a641-9807b3fd86f1","65db204a-1b55-412b-8a21-2576401e0332","f4b69124-5804-4141-92c0-ddaaec065484","26212b8798ea9d5a67487dcf325a38badb3e30b622973f33eab1b821f1d69918").expect("actual normal native complete readback must qualify");
    }

    #[test]
    fn published_full_cloud_format_installs_the_normal_export_instead_of_skipping_a_version_member(){
        let root=tempfile::tempdir().unwrap();
        let source_path=root.path().join("source.sqlite3");
        let target_path=root.path().join("target.sqlite3");
        let source=working_draft::open_database(&source_path).unwrap();
        let project=Uuid::new_v4().to_string();let owner=Uuid::new_v4().to_string();
        let created="2026-12-01T00:00:00.000Z";
        let content=json!({"schemaVersion":1,"projectName":"Synthetic complete-protocol input","objectiveText":"No recalculation"});
        source.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE',?2)",rusqlite::params![project,created]).unwrap();
        source.execute("INSERT INTO project_working_draft(project_id,revision,draft_json,saved_at) VALUES(?1,1,?2,?3)",rusqlite::params![project,content.to_string(),created]).unwrap();
        // The published exporter emits the entire project-owned table protocol,
        // including an empty version member for an input-only project.
        let (package,digest,_)=build_package(&source,&source_path,&project,vec![]).unwrap();
        let mut target=working_draft::open_database(&target_path).unwrap();
        assert!(install_h5_project(&mut target,&target_path,&project,&owner,&package,&digest).unwrap(),"a valid exporter-produced project must be received, not silently skipped");
        let restored=working_draft::open_working_draft(&target,&project).unwrap().unwrap();
        assert_eq!(serde_json::to_value(restored.content).unwrap(),content);
        assert_eq!(restored.revision,1);
    }

    #[test]
    #[ignore = "requires the pinned previously approved synthetic engine project, local read-only only"]
    fn published_full_cloud_format_restores_the_approved_engine_archive_without_recalculation(){
        let source_path=std::path::PathBuf::from(std::env::var_os("YHC_APPROVED_RELAY_SOURCE_DB").expect("explicit approved source required"));
        assert_eq!(source_path,std::path::PathBuf::from(r"C:\example\clients\local-sessions\stable-handoff-0642ea8\desktop-local.sqlite3"));
        let frozen=std::fs::read(r"C:\example\acceptance\phase32-proposal-presentation-20261130\frozen-approved-opened.json").unwrap();
        assert_eq!(portable::digest(&frozen),"92471a531adac21a6e296194dd946a9a96d4108920195d871bf91229958738d6");
        let frozen:Value=serde_json::from_slice(&frozen).unwrap();
        let project="65db204a-1b55-412b-8a21-2576401e0332";
        let source=Connection::open_with_flags(&source_path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let opened=crate::project_coupling::open_project(&source,project).unwrap();
        assert_eq!(opened["archiveSha256"],"91e16ed39d950a37f065f4e1a0b067722de1d14b02ae2a2e19751f5c15ab239c");
        assert_eq!(opened["archive"],frozen["archive"]);
        assert!(opened["draft"]["content"]["projectName"].as_str().unwrap().starts_with("〔合成〕"));
        let tx=source.unchecked_transaction().unwrap();
        let (package,digest,size)=build_package(&tx,&source_path,project,vec![]).unwrap();tx.commit().unwrap();
        let evidence=std::path::PathBuf::from(r"C:\example\acceptance\phase41-complete-relay-20261201\approved-real-engine-v1-active-scopes.zip");
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&evidence){
            Ok(mut out)=>{std::io::copy(&mut package.reopen().unwrap(),&mut out).unwrap();out.sync_all().unwrap();},
            Err(error)if error.kind()==std::io::ErrorKind::AlreadyExists=>assert_eq!(temporary_file_hash(&evidence).unwrap(),digest,"preserve an existing different evidence package"),
            Err(error)=>panic!("evidence write failed: {error}"),
        }
        eprintln!("APPROVED_ENGINE_PACKAGE bytes={size} sha256={digest}");
        let root=tempfile::tempdir().unwrap();let path=root.path().join("received.sqlite3");let owner=Uuid::new_v4().to_string();
        {let mut target=working_draft::open_database(&path).unwrap();
         assert!(install_h5_project(&mut target,&path,project,&owner,&package,&digest).unwrap(),"the genuine saved engine archive must be installed");}
        let target=working_draft::open_initialized_database(&path).unwrap();
        let restored=crate::project_coupling::open_project(&target,project).unwrap();
        assert_eq!(restored,opened,"independent normal reopen must recover the same input, result, finance and identities without a new run");
        let prepared=crate::project_calculation_receipts::ProjectCalculationReceipts::prepare_opened("relay-test",restored).unwrap();
        assert!(prepared.source()["archive"]["calculation"]["records"].as_object().unwrap().len()>=6);
    }

    #[test]
    fn temporary_relay_reopens_the_exact_draft_and_media_without_recalculation(){
        let root=tempfile::tempdir().unwrap();let path=root.path().join("desktop.sqlite3");
        let project=Uuid::new_v4().to_string();let owner=Uuid::new_v4().to_string();let version=Uuid::new_v4().to_string();
        let created="2026-11-30T00:00:00.000Z";let data=b"synthetic approved attachment";let hash=portable::digest(data);
        let content=serde_json::json!({"schemaVersion":1,"projectName":"Synthetic relay","objectiveText":""});
        let mut package=NamedTempFile::new().unwrap();
        {let mut zip=ZipWriter::new(package.as_file_mut());let options=SimpleFileOptions::default();
         for(name,body)in [
          ("project.json".to_string(),json!({"format":"YHC_DESKTOP_PROJECT_V1","source":"H5","projectId":project,"missingAttachments":[]} ).to_string()),
          ("records/project.jsonl".into(),json!({"project_id":project,"project_kind":"SINGLE_ENTERPRISE","created_at":created}).to_string()),
          ("records/project_working_draft.jsonl".into(),json!({"project_id":project,"revision":1,"saved_at":created,"draft_json":content.to_string()}).to_string()),
          ("records/project_attachment.jsonl".into(),json!({"project_id":project,"name":"synthetic.txt","sha256":hash,"bytes":data.len()}).to_string())
         ]{zip.start_file(name,options).unwrap();zip.write_all(body.as_bytes()).unwrap();}
         zip.start_file(format!("attachments/{hash}"),options).unwrap();zip.write_all(data).unwrap();zip.finish().unwrap();}
        let digest=portable::digest(&std::fs::read(package.path()).unwrap());
        {let mut db=working_draft::open_database(&path).unwrap();assert!(install_h5_project(&mut db,&path,&project,&owner,&package,&digest).unwrap());}
        retain_temporary_package(&path,&owner,&version,&digest,&package).unwrap();
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version,&digest).unwrap()["reopenedSha256"],digest);
        {let mut db=working_draft::open_initialized_database(&path).unwrap();
         working_draft::resume_empty_enterprise_workspace_observed(&mut db,&project,"CN",|source,target|{record_temporary_resume(&path,&owner,&project,&digest,source,target).unwrap();}).unwrap();}
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version,&digest).unwrap()["reopenedSha256"],digest,"normal project-open V1 to V4 conversion is not a manual edit");
        // Whole media state must still match after normal conversion/reopen.
        let blob=attachment_blob(&path,&hash).unwrap();
        std::fs::write(&blob,b"changed local bytes").unwrap();
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version,&digest).unwrap_err(),"TEMPORARY_LOCAL_MEDIA_INCOMPLETE");
        std::fs::write(&blob,data).unwrap();
        {let db=working_draft::open_initialized_database(&path).unwrap();db.execute("UPDATE project_attachment SET name='renamed.txt' WHERE project_id=?1",[&project]).unwrap();}
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version,&digest).unwrap_err(),"TEMPORARY_LOCAL_MEDIA_INCOMPLETE");
        {let db=working_draft::open_initialized_database(&path).unwrap();db.execute("UPDATE project_attachment SET name='synthetic.txt' WHERE project_id=?1",[&project]).unwrap();}
        let extra=b"local unsent attachment";let extra_hash=portable::digest(extra);
        {let db=working_draft::open_initialized_database(&path).unwrap();persist_attachment(&db,&path,&project,"local.txt",&extra_hash,extra).unwrap();}
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version,&digest).unwrap_err(),"TEMPORARY_LOCAL_MEDIA_INCOMPLETE");
        {let db=working_draft::open_initialized_database(&path).unwrap();db.execute("DELETE FROM project_attachment WHERE project_id=?1 AND sha256=?2",rusqlite::params![project,extra_hash]).unwrap();}
        let version_b=Uuid::new_v4().to_string();let mut package_b=NamedTempFile::new().unwrap();
        {let mut source=zip::ZipArchive::new(package.reopen().unwrap()).unwrap();let mut out=ZipWriter::new(package_b.as_file_mut());let options=SimpleFileOptions::default();
         for index in 0..source.len(){let mut entry=source.by_index(index).unwrap();let name=entry.name().to_owned();let mut bytes=Vec::new();entry.read_to_end(&mut bytes).unwrap();
          if name=="records/project_attachment.jsonl"{bytes.push(b'\n');bytes.extend_from_slice(json!({"project_id":project,"name":"second.txt","sha256":portable::digest(b"second approved attachment"),"bytes":b"second approved attachment".len()}).to_string().as_bytes());}
          out.start_file(name,options).unwrap();out.write_all(&bytes).unwrap();}
         out.start_file(format!("attachments/{}",portable::digest(b"second approved attachment")),options).unwrap();out.write_all(b"second approved attachment").unwrap();out.finish().unwrap();}
        let digest_b=portable::digest(&std::fs::read(package_b.path()).unwrap());
        {let mut db=working_draft::open_initialized_database(&path).unwrap();assert!(!install_h5_project(&mut db,&path,&project,&owner,&package_b,&digest_b).unwrap());}
        retain_temporary_package(&path,&owner,&version_b,&digest_b,&package_b).unwrap();
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version_b,&digest_b).unwrap()["reopenedSha256"],digest_b,"attachment-only new version carries only an identical sealed normal conversion");
        let duplicate_version=Uuid::new_v4().to_string();let mut duplicate=NamedTempFile::new().unwrap();
        {let mut source=zip::ZipArchive::new(package_b.reopen().unwrap()).unwrap();let mut out=ZipWriter::new(duplicate.as_file_mut());
         for index in 0..source.len(){let mut entry=source.by_index(index).unwrap();let name=entry.name().to_owned();let mut bytes=Vec::new();entry.read_to_end(&mut bytes).unwrap();
          if name=="records/project_attachment.jsonl"{let repeated=bytes.clone();bytes.push(b'\n');bytes.extend_from_slice(&repeated);}
          out.start_file(name,SimpleFileOptions::default()).unwrap();out.write_all(&bytes).unwrap();}out.finish().unwrap();}
        let duplicate_digest=portable::digest(&std::fs::read(duplicate.path()).unwrap());retain_temporary_package(&path,&owner,&duplicate_version,&duplicate_digest,&duplicate).unwrap();
        {let db=working_draft::open_initialized_database(&path).unwrap();db.execute("UPDATE project_cloud_owner SET package_sha256=?2 WHERE project_id=?1",rusqlite::params![project,duplicate_digest]).unwrap();}
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&duplicate_version,&duplicate_digest).unwrap_err(),"TEMPORARY_LOCAL_MEDIA_INCOMPLETE");
        {let mut db=working_draft::open_initialized_database(&path).unwrap();
         db.execute("UPDATE project_cloud_owner SET package_sha256=?2 WHERE project_id=?1",rusqlite::params![project,digest_b]).unwrap();
         let opened=working_draft::open_working_draft(&db,&project).unwrap().unwrap();let mut edited=opened.content;
         let working_draft::DraftContent::V4(ref mut fields)=edited else{panic!("expected normal resumed V4")};fields.project_name="Local unsent change".into();
         working_draft::save_working_draft(&mut db,&project,Some(opened.revision),&edited).unwrap();}
        assert_eq!(verify_temporary_reopen(&path,&owner,&project,&version_b,&digest_b).unwrap_err(),"TEMPORARY_LOCAL_DRAFT_CONFLICT");
        assert!(verify_temporary_reopen(&path,&Uuid::new_v4().to_string(),&project,&version,&digest).is_err());
        assert!(verify_temporary_reopen(&path,&owner,&Uuid::new_v4().to_string(),&version,&digest).is_err());
        assert!(verify_temporary_reopen(&path,&owner,&project,&Uuid::new_v4().to_string(),&digest).is_err());
        assert_eq!(portable::digest(&std::fs::read(package.path()).unwrap()),digest);
    }

    #[test]
    fn project_package_keeps_contents_and_rejects_an_oversize_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop.sqlite3");
        let mut db = working_draft::open_database(&path).unwrap();
        let project = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE")
            .unwrap()
            .project_id;
        let other = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE")
            .unwrap()
            .project_id;
        let data = vec![3; MAX_CLOUD_ATTACHMENT_BYTES];
        let mut selected = read_attachments(vec![Attachment {
            name: "原始.xlsx".into(),
            base64: STANDARD.encode(&data),
        }])
        .unwrap();
        let ((hash, name), bytes) = selected.pop_first().unwrap();
        persist_attachment(&db, &path, &project, &name, &hash, &bytes).unwrap();
        let (package, digest, _) = build_package(&db, &path, &project, vec![]).unwrap();
        assert!(portable::valid_hash(&digest));
        let mut archive = zip::ZipArchive::new(package.reopen().unwrap()).unwrap();
        let mut original = Vec::new();
        archive
            .by_name(&format!("attachments/{hash}"))
            .unwrap()
            .read_to_end(&mut original)
            .unwrap();
        assert_eq!(original, data);
        assert!(
            archive
                .by_name("records/project_coupling_archive.jsonl")
                .is_ok()
        );
        assert!(archive.by_name("records/project_proposal.jsonl").is_ok());
        assert!(stored_attachments(&db, &other).unwrap().is_empty());
        assert!(
            read_attachments(vec![Attachment {
                name: "too-big.zip".into(),
                base64: STANDARD.encode(vec![0; MAX_LOCAL_ATTACHMENT_BYTES + 1])
            }])
            .is_err()
        );
    }

    #[test]
    fn local_attachment_limit_allows_fifty_mib() {
        let encoded = STANDARD.encode(vec![1; 50 * 1024 * 1024]);
        let files = read_attachments(vec![Attachment { name: "资料.zip".into(), base64: encoded }]).unwrap();
        assert_eq!(files.values().next().unwrap().len(), 50 * 1024 * 1024);
    }

    #[test]
    fn synced_files_are_added_without_overwriting_local_project_edits() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop.sqlite3");
        let mut db = working_draft::open_database(&path).unwrap();
        let project = Uuid::new_v4().to_string();
        let owner = Uuid::new_v4().to_string();
        let date = "2026-11-14T00:00:00.000Z";
        let fixture = |name: &str, contents: &[u8]| {
            let sha = portable::digest(contents);
            let mut temp = NamedTempFile::new().unwrap();
            let mut zip = ZipWriter::new(temp.as_file_mut());
            let options = SimpleFileOptions::default();
            for (entry, record) in [
                (
                    "project",
                    json!({"project_id":project,"project_kind":"SINGLE_ENTERPRISE","created_at":date}),
                ),
                (
                    "project_working_draft",
                    json!({"project_id":project,"revision":1,"saved_at":date,
                    // A browser project with a year of loads is far larger than 64 KiB.
                    "draft_json":json!({"schemaVersion":1,"projectName":"网页项目","objectiveText":""}).to_string()+&" ".repeat(200_000)}),
                ),
                (
                    "project_attachment",
                    json!({"project_id":project,"sha256":sha,"name":name,"bytes":contents.len()}),
                ),
            ] {
                zip.start_file(format!("records/{entry}.jsonl"), options)
                    .unwrap();
                writeln!(zip, "{record}").unwrap();
            }
            zip.start_file(format!("attachments/{sha}"), options)
                .unwrap();
            zip.write_all(contents).unwrap();
            zip.finish().unwrap();
            temp
        };
        assert!(
            install_h5_project(
                &mut db,
                &path,
                &project,
                &owner,
                &fixture("original.csv", b"first"),
                &"a".repeat(64)
            )
            .unwrap()
        );
        assert!(cloud_project_access(&db, &project, None).is_err());
        assert!(cloud_project_access(&db, &project, Some(&owner)).is_ok());
        let edited: working_draft::DraftContent = serde_json::from_value(json!({
            "schemaVersion":1,"projectName":"桌面已修改","objectiveText":"保留"
        }))
        .unwrap();
        working_draft::save_working_draft(&mut db, &project, Some(1), &edited).unwrap();
        assert!(
            !install_h5_project(
                &mut db,
                &path,
                &project,
                &owner,
                &fixture("later.xlsx", b"second"),
                &"b".repeat(64)
            )
            .unwrap()
        );
        assert_eq!(
            working_draft::open_working_draft(&db, &project)
                .unwrap()
                .unwrap()
                .content,
            edited
        );
        assert_eq!(stored_attachments(&db, &project).unwrap().len(), 2);
    }
}
