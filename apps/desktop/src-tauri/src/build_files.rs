//! 工程记录: its calls to the website, and the photos and files on this computer.
//!
//! This computer is the final place of the files; the website only has them on their way. A file added here is written
//! to the folder first and sent afterwards, so that nothing is lost without a network: what was not sent waits in a list.
//! A file of a colleague is fetched when the record is opened and kept only if its content has the promised sha256.
//! Every account has a folder of its own beside the local database.
use crate::{loopback_access::Profile, portable, product_account::{AccountAccess, command}};
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::Manager;
use uuid::Uuid;

const PROJECTS: &str = "/api/v2/account/projects/";
const TEMPLATES: &str = "/api/v2/account/build-templates";
/// The website decides how large a file may be; this only keeps a wrong answer or a wrong file from filling the memory.
const MAX_FILE: usize = 20 * 1024 * 1024;
const MAX_ANSWER: usize = 8 * 1024 * 1024;
const KINDS: [&str; 8] = [
    "image/jpeg", "image/png", "image/webp", "application/pdf", "application/msword", "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

fn id(text: &str) -> bool { Uuid::parse_str(text).is_ok_and(|uuid| uuid.to_string() == text) }

/// Exactly the calls of 工程记录 that carry JSON. The website checks what the fields say.
pub(crate) fn allowed(method: &Method, path: &str, body: Option<&Value>, query: &[(&str, String)]) -> bool {
    if !query.is_empty() { return false; }
    let only = |fields: &[&str], needed: &str| body.and_then(Value::as_object)
        .is_some_and(|object| object.contains_key(needed) && object.keys().all(|key| fields.contains(&key.as_str())));
    let none = body.is_none();
    if let Some(tail) = path.strip_prefix(TEMPLATES) {
        let template = || only(&["name", "kind", "use", "steps"], "steps");
        return match (method.as_str(), tail.strip_prefix('/')) {
            ("GET", None) => tail.is_empty() && none,
            ("POST", None) => tail.is_empty() && template(),
            ("PUT", Some(key)) => id(key) && template(),
            ("DELETE", Some(key)) => id(key) && none,
            _ => false,
        };
    }
    let Some(tail) = path.strip_prefix(PROJECTS) else { return false };
    let device = || only(&["kind", "name", "brand", "model", "serials", "quantity", "deliveredOn", "warrantyUntil", "note"], "name");
    let date = || only(&["kind", "title", "dueOn", "daysBefore"], "dueOn");
    match (method.as_str(), &tail.split('/').collect::<Vec<_>>()[..]) {
        ("GET", [project, "build"]) => id(project) && none,
        ("POST", [project, "build"]) => id(project) && only(&["templateId"], "templateId"),
        ("POST", [project, "build", "steps"]) => id(project) && only(&["name", "hint", "mark", "photos", "fields", "after"], "name"),
        ("PUT", [project, "build", "steps", step]) => id(project) && id(step) && only(&["answers", "note", "state", "confirmed"], "state"),
        ("DELETE", [project, "build", "files", file]) => id(project) && id(file) && none,
        ("GET", [project, "orders"]) => id(project) && none,
        ("GET", [project, "orders", order]) => id(project) && id(order) && none,
        ("POST", [project, "orders"]) => id(project) && only(&["templateId", "kind", "title", "plannedOn", "assignedTo"], "templateId"),
        ("GET", [project, "upkeep"]) => id(project) && none,
        ("GET", [project, "upkeep", "devices", key]) => id(project) && id(key) && none,
        ("POST", [project, "upkeep", "devices"]) => id(project) && device(),
        ("PUT", [project, "upkeep", "devices", key]) => id(project) && id(key) && device(),
        ("POST", [project, "upkeep", "dates"]) => id(project) && date(),
        ("PUT", [project, "upkeep", "dates", key]) => id(project) && id(key) && date(),
        ("PUT", [project, "upkeep", "devices" | "dates", key, "handled"]) => id(project) && id(key) && only(&["handled"], "handled"),
        ("DELETE", [project, "upkeep", "devices" | "dates", key]) => id(project) && id(key) && none,
        ("PUT", [project, "orders", order]) => id(project) && id(order) && only(&["kind", "title", "plannedOn", "assignedTo"], "title"),
        _ => false,
    }
}

/// What was added here and is not on the website yet.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Waiting { id: String, project: String, step: String, name: String, mime: String, signed: bool, sha256: String, bytes: u64 }

struct Folder(PathBuf);
fn stored<E: std::fmt::Debug>(_: E) -> String { "BUILD_LOCAL_FAILED".into() }

impl Folder {
    fn of(db: &Path, owner: &str) -> Result<Self, String> {
        if !id(owner) { return Err("BUILD_LOCAL_FAILED".into()); }
        Ok(Self(db.with_extension("build-files").join(owner)))
    }
    fn path(&self, sha256: &str) -> Result<PathBuf, String> {
        if portable::valid_hash(sha256) { Ok(self.0.join(sha256)) } else { Err("BUILD_LOCAL_FAILED".into()) }
    }
    fn write(&self, target: &Path, bytes: &[u8]) -> Result<(), String> {
        let folder = target.parent().ok_or("BUILD_LOCAL_FAILED")?;
        std::fs::create_dir_all(folder).map_err(stored)?;
        let mut staged = tempfile::NamedTempFile::new_in(folder).map_err(stored)?;
        staged.write_all(bytes).map_err(stored)?;
        staged.as_file().sync_all().map_err(stored)?;
        staged.persist(target).map_err(stored)?;
        Ok(())
    }
    /// The content, if it is here and whole.
    fn read(&self, sha256: &str) -> Result<Option<Vec<u8>>, String> {
        match std::fs::read(self.path(sha256)?) {
            Ok(bytes) => Ok((portable::digest(&bytes) == sha256).then_some(bytes)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(stored(error)),
        }
    }
    fn keep(&self, sha256: &str, bytes: &[u8]) -> Result<(), String> {
        if portable::digest(bytes) != sha256 { return Err("BUILD_FILE_UNREADABLE".into()); }
        if self.read(sha256)?.is_some() { return Ok(()); }
        self.write(&self.path(sha256)?, bytes)
    }
    fn note(&self, key: &str) -> Result<PathBuf, String> {
        if id(key) { Ok(self.0.join("waiting").join(format!("{key}.json"))) } else { Err("BUILD_LOCAL_FAILED".into()) }
    }
    fn wait(&self, item: &Waiting) -> Result<(), String> { self.write(&self.note(&item.id)?, &serde_json::to_vec(item).map_err(stored)?) }
    fn waiting(&self, project: &str) -> Result<Vec<Waiting>, String> {
        let rows = match std::fs::read_dir(self.0.join("waiting")) {
            Ok(rows) => rows,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(stored(error)),
        };
        let mut found: Vec<Waiting> = rows.filter_map(Result::ok).filter(|row| row.path().extension().is_some_and(|end| end == "json"))
            .filter_map(|row| serde_json::from_slice(&std::fs::read(row.path()).ok()?).ok()).filter(|item: &Waiting| item.project == project).collect();
        found.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
        Ok(found)
    }
    fn one(&self, project: &str, key: &str) -> Result<Waiting, String> {
        self.waiting(project)?.into_iter().find(|item| item.id == key).ok_or_else(|| "BUILD_FILE_UNKNOWN".into())
    }
    fn done(&self, key: &str) -> Result<(), String> {
        match std::fs::remove_file(self.note(key)?) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(stored(error)),
            _ => Ok(()),
        }
    }
}

fn answered(status: StatusCode, bytes: &[u8]) -> Result<(), String> {
    if status.is_success() { return Ok(()); }
    let value: Value = serde_json::from_slice(bytes).unwrap_or(Value::Null);
    let code = value["detail"].as_str().unwrap_or("");
    if (code.starts_with("BUILD_") || code.starts_with("PROJECT_")) && code.len() <= 40 && code.bytes().all(|b| b.is_ascii_uppercase() || b == b'_') { return Err(code.into()); }
    Err(match status.as_u16() { 401 => "ACCOUNT_SESSION_REQUIRED", 413 => "BUILD_FILE_TOO_LARGE", _ => "ACCOUNT_NETWORK_FAILED" }.into())
}

fn exchange(request: reqwest::RequestBuilder, limit: usize) -> Result<Vec<u8>, String> {
    tauri::async_runtime::block_on(async {
        let mut response = request.timeout(std::time::Duration::from_secs(120)).send().await.map_err(|_| "ACCOUNT_NETWORK_FAILED")?;
        let status = response.status();
        let bytes = crate::http_body::read(&mut response, limit).await
            .map_err(|error| if error == crate::http_body::BodyError::Interrupted { "ACCOUNT_NETWORK_FAILED" } else { "ACCOUNT_RESPONSE_INVALID" })?;
        answered(status, &bytes)?;
        Ok(bytes)
    })
}

/// Sends one waiting file; the answer is the record as it is afterwards. On any failure it goes on waiting.
fn send(folder: &Folder, client: &Client, origin: &str, item: &Waiting) -> Result<Value, String> {
    let bytes = folder.read(&item.sha256)?.ok_or("BUILD_LOCAL_FAILED")?;
    let url = reqwest::Url::parse_with_params(&format!("{origin}{PROJECTS}{}/build/steps/{}/files", item.project, item.step),
        [("name", item.name.as_str()), ("signed", if item.signed { "true" } else { "false" })]).map_err(|_| "BUILD_LOCAL_FAILED")?;
    let request = client.post(url)
        .header(reqwest::header::CONTENT_TYPE, &item.mime).body(bytes);
    let record = serde_json::from_slice(&exchange(request, MAX_ANSWER)?).map_err(|_| "ACCOUNT_RESPONSE_INVALID")?;
    folder.done(&item.id)?;
    Ok(record)
}

/// Whether an earlier try arrived although its answer did not.
fn arrived(record: &Value, item: &Waiting) -> bool {
    record["steps"].as_array().into_iter().flatten().filter(|step| step["id"] == item.step.as_str())
        .flat_map(|step| step["files"].as_array().into_iter().flatten())
        .any(|file| file["sha256"] == item.sha256.as_str() && file["name"] == item.name.as_str())
}

fn send_again(folder: &Folder, client: &Client, origin: &str, item: &Waiting) -> Result<Value, String> {
    let request = crate::http_body::compact(client.get(format!("{origin}{PROJECTS}{}/build", item.project)));
    let record: Value = serde_json::from_slice(&exchange(request, MAX_ANSWER)?).map_err(|_| "ACCOUNT_RESPONSE_INVALID")?;
    if arrived(&record, item) { folder.done(&item.id)?; return Ok(record); }
    send(folder, client, origin, item)
}

fn fetch(folder: &Folder, client: &Client, origin: &str, project: &str, file: &str, sha256: &str) -> Result<Vec<u8>, String> {
    if let Some(bytes) = folder.read(sha256)? { return Ok(bytes); }
    let bytes = exchange(client.get(format!("{origin}{PROJECTS}{project}/build/files/{file}")), MAX_FILE)?;
    folder.keep(sha256, &bytes)?;
    Ok(bytes)
}

/// The signed-in account with its folder. The account must still be the one the page belongs to, before and after.
async fn with_folder<T: Send + 'static>(app: tauri::AppHandle, epoch: u64, project: String, action: impl FnOnce(&Folder, &Client, &str, &str) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    if !id(&project) { return Err("ACCOUNT_ENDPOINT_REFUSED".into()); }
    command(app, move |app, path| {
        let access = app.state::<Arc<AccountAccess>>();
        let (current, owner, client) = access.lease()?;
        if current != epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
        let result = action(&Folder::of(&path, &owner)?, &client, Profile::compiled()?.origin, &project);
        access.with_lease(epoch, &owner, || result)
    }).await
}

#[tauri::command]
pub async fn account_build(app: tauri::AppHandle, account_epoch: u64, method: String, path: String, body: Option<Value>) -> Result<Value, String> {
    command(app, move |app, _| {
        let access = app.state::<Arc<AccountAccess>>();
        let (current, owner, client) = access.lease()?;
        if current != account_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
        let method = Method::from_bytes(method.as_bytes()).map_err(|_| "ACCOUNT_ENDPOINT_REFUSED")?;
        if !allowed(&method, &path, body.as_ref(), &[]) { return Err("ACCOUNT_ENDPOINT_REFUSED".into()); }
        let result = access.request(&client, method, &path, body.as_ref(), &[]);
        access.with_lease(account_epoch, &owner, || result)
    }).await
}

/// Which of these contents are on this computer, and what of this project still waits to be sent.
#[tauri::command]
pub async fn build_files_here(app: tauri::AppHandle, account_epoch: u64, project: String, sha256: Vec<String>) -> Result<Value, String> {
    with_folder(app, account_epoch, project, move |folder, _, _, project| {
        // Only whether they are there; whether they are whole is checked when one is read.
        let here: Vec<String> = sha256.into_iter().filter(|hash| folder.path(hash).is_ok_and(|path| path.is_file())).collect();
        Ok(json!({"here": here, "waiting": folder.waiting(project)?}))
    }).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn add_build_file(app: tauri::AppHandle, account_epoch: u64, project: String, step: String, name: String, mime: String, signed: bool, base64: String) -> Result<Value, String> {
    with_folder(app, account_epoch, project, move |folder, client, origin, project| {
        let item = add(folder, project, step, name, mime, signed, &base64)?;
        send(folder, client, origin, &item)
    }).await
}

fn add(folder: &Folder, project: &str, step: String, name: String, mime: String, signed: bool, base64: &str) -> Result<Waiting, String> {
    if !id(&step) || !KINDS.contains(&mime.as_str()) { return Err("BUILD_FILE_KIND".into()); }
    if name.trim().is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) { return Err("BUILD_FILE_NAME".into()); }
    if base64.len() > MAX_FILE.div_ceil(3) * 4 { return Err("BUILD_FILE_TOO_LARGE".into()); }
    let bytes = STANDARD.decode(base64).map_err(|_| "BUILD_LOCAL_FAILED")?;
    if bytes.is_empty() { return Err("BUILD_FILE_EMPTY".into()); }
    let item = Waiting { id: Uuid::new_v4().to_string(), project: project.into(), step, name, mime, signed, sha256: portable::digest(&bytes), bytes: bytes.len() as u64 };
    folder.keep(&item.sha256, &bytes)?;
    folder.wait(&item)?;
    Ok(item)
}

#[tauri::command]
pub async fn send_build_file(app: tauri::AppHandle, account_epoch: u64, project: String, id: String) -> Result<Value, String> {
    with_folder(app, account_epoch, project, move |folder, client, origin, project| send_again(folder, client, origin, &folder.one(project, &id)?)).await
}

/// Not to be sent after all. The content stays on this computer.
#[tauri::command]
pub async fn drop_build_file(app: tauri::AppHandle, account_epoch: u64, project: String, id: String) -> Result<(), String> {
    with_folder(app, account_epoch, project, move |folder, _, _, project| folder.done(&folder.one(project, &id)?.id)).await
}

/// Brings one file to this computer.
#[tauri::command]
pub async fn keep_build_file(app: tauri::AppHandle, account_epoch: u64, project: String, file: String, sha256: String) -> Result<(), String> {
    if !id(&file) { return Err("ACCOUNT_ENDPOINT_REFUSED".into()); }
    with_folder(app, account_epoch, project, move |folder, client, origin, project| fetch(folder, client, origin, project, &file, &sha256).map(|_| ())).await
}

/// The content of one file: from this computer, or brought here first.
#[tauri::command]
pub async fn read_build_file(app: tauri::AppHandle, account_epoch: u64, project: String, file: String, sha256: String) -> Result<tauri::ipc::Response, String> {
    if !id(&file) { return Err("ACCOUNT_ENDPOINT_REFUSED".into()); }
    with_folder(app, account_epoch, project, move |folder, client, origin, project| fetch(folder, client, origin, project, &file, &sha256).map(tauri::ipc::Response::new)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    const ONE: &str = "00000000-0000-4000-8000-000000000001";
    const TWO: &str = "00000000-0000-4000-8000-000000000002";

    /// Answers one request after another and notes what was asked and sent.
    fn website(replies: Vec<(u16, Vec<u8>)>) -> (String, std::thread::JoinHandle<Vec<(String, Vec<u8>)>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || replies.into_iter().map(|(status, answer)| {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") { let mut byte = [0]; stream.read_exact(&mut byte).unwrap(); head.push(byte[0]); }
            let head = String::from_utf8(head).unwrap();
            let length = head.lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").map(|n| n.trim().parse().unwrap())).unwrap_or(0);
            let mut body = vec![0; length];
            stream.read_exact(&mut body).unwrap();
            write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", answer.len()).unwrap();
            stream.write_all(&answer).unwrap();
            (head.lines().next().unwrap().to_owned(), body)
        }).collect());
        (origin, thread)
    }

    #[test]
    fn build_calls_are_exactly_those_of_the_page() {
        let ask = |method: &str, path: &str, body: Option<Value>| allowed(&Method::from_bytes(method.as_bytes()).unwrap(), path, body.as_ref(), &[]);
        let base = format!("{PROJECTS}{ONE}/build");
        let template = json!({"name":"屋顶","kind":"CI","steps":[]});
        assert!(ask("GET", TEMPLATES, None) && ask("POST", TEMPLATES, Some(template.clone())) && ask("PUT", &format!("{TEMPLATES}/{ONE}"), Some(template.clone())) && ask("DELETE", &format!("{TEMPLATES}/{ONE}"), None));
        assert!(ask("GET", &base, None) && ask("POST", &base, Some(json!({"templateId":ONE}))) && ask("POST", &format!("{base}/steps"), Some(json!({"name":"支架","after":1}))));
        assert!(ask("PUT", &format!("{base}/steps/{TWO}"), Some(json!({"answers":{},"note":"","state":"DONE","confirmed":true}))) && ask("DELETE", &format!("{base}/files/{TWO}"), None));
        let upkeep = format!("{PROJECTS}{ONE}/upkeep");
        assert!(ask("GET", &upkeep, None) && ask("GET", &format!("{upkeep}/devices/{TWO}"), None) && ask("POST", &format!("{upkeep}/devices"), Some(json!({"kind":"OTHER","name":"箱"}))));
        assert!(ask("PUT", &format!("{upkeep}/dates/{TWO}"), Some(json!({"kind":"OTHER","title":"保险","dueOn":"2027-01-01","daysBefore":30}))) && ask("PUT", &format!("{upkeep}/devices/{TWO}/handled"), Some(json!({"handled":true}))));
        assert!(ask("DELETE", &format!("{upkeep}/dates/{TWO}"), None) && !ask("DELETE", &upkeep, None) && !ask("GET", &format!("{upkeep}/dates/{TWO}"), None) && !ask("POST", &format!("{upkeep}/others"), Some(json!({"name":"x"}))));
        let orders = format!("{PROJECTS}{ONE}/orders");
        assert!(ask("GET", &orders, None) && ask("GET", &format!("{orders}/{TWO}"), None) && ask("POST", &orders, Some(json!({"templateId":ONE,"kind":"CLEAN","title":"清洗","plannedOn":null,"assignedTo":TWO}))));
        assert!(ask("PUT", &format!("{orders}/{TWO}"), Some(json!({"kind":"CLEAN","title":"清洗","plannedOn":null,"assignedTo":null}))) && !ask("DELETE", &format!("{orders}/{TWO}"), None) && !ask("PUT", &orders, Some(json!({"title":"清洗"}))));
        assert!(!ask("GET", &format!("{base}/files/{TWO}"), None) && !ask("POST", &format!("{base}/steps/{TWO}/files"), Some(json!({}))) && !ask("DELETE", &base, None));
        assert!(!ask("POST", &base, Some(json!({"templateId":ONE,"owner":TWO}))) && !ask("GET", &format!("{PROJECTS}../build"), None) && !ask("GET", "/api/v2/admin/build-templates", None) && !ask("GET", &format!("{TEMPLATES}s"), None));
    }

    #[test]
    fn a_file_added_here_is_kept_first_and_waits_until_it_was_sent() {
        let place = tempfile::tempdir().unwrap();
        let folder = Folder::of(&place.path().join("local.sqlite3"), ONE).unwrap();
        let item = add(&folder, TWO, ONE.into(), "东侧 1.jpg".into(), "image/jpeg".into(), false, &STANDARD.encode(b"photo")).unwrap();
        assert_eq!(folder.read(&item.sha256).unwrap().unwrap(), b"photo");
        let record = json!({"steps":[{"id":ONE,"files":[{"sha256":item.sha256,"name":"东侧 1.jpg"}]}]});
        let none = json!({"steps":[{"id":ONE,"files":[]}]});
        // Full: said, and it goes on waiting. Then an earlier try had arrived: not sent twice.
        let (origin, asked) = website(vec![(409, json!({"detail":"BUILD_STORAGE_FULL"}).to_string().into()), (200, none.to_string().into()), (200, record.to_string().into())]);
        let client = Client::new();
        assert_eq!(send(&folder, &client, &origin, &item).unwrap_err(), "BUILD_STORAGE_FULL");
        assert_eq!(folder.waiting(TWO).unwrap().len(), 1);
        assert!(folder.waiting(ONE).unwrap().is_empty());
        assert_eq!(send_again(&folder, &client, &origin, &folder.one(TWO, &item.id).unwrap()).unwrap(), record);
        assert!(folder.waiting(TWO).unwrap().is_empty());
        let asked = asked.join().unwrap();
        assert!(asked[0].0.starts_with(&format!("POST {PROJECTS}{TWO}/build/steps/{ONE}/files?name=")) && asked[0].1 == b"photo" && asked[2].1 == b"photo");
        folder.wait(&item).unwrap();
        let (origin, asked) = website(vec![(200, record.to_string().into())]);
        assert_eq!(send_again(&folder, &client, &origin, &item).unwrap(), record);
        assert!(folder.waiting(TWO).unwrap().is_empty() && asked.join().unwrap()[0].0.starts_with("GET "));
        for (name, mime, error) in [("a.exe", "application/x-msdownload", "BUILD_FILE_KIND"), (" ", "image/png", "BUILD_FILE_NAME")] {
            assert_eq!(add(&folder, TWO, ONE.into(), name.into(), mime.into(), false, "eA==").err().unwrap(), error);
        }
    }

    #[test]
    fn a_file_is_kept_only_if_it_is_what_the_record_says_and_opens_without_the_website() {
        let place = tempfile::tempdir().unwrap();
        let db = place.path().join("local.sqlite3");
        let folder = Folder::of(&db, ONE).unwrap();
        let hash = portable::digest(b"contract");
        let (origin, asked) = website(vec![(200, b"something else".to_vec()), (410, json!({"detail":"BUILD_FILE_NOT_ON_SERVER"}).to_string().into()), (200, b"contract".to_vec())]);
        let client = Client::new();
        let get = || fetch(&folder, &client, &origin, ONE, TWO, &hash);
        assert_eq!(get().unwrap_err(), "BUILD_FILE_UNREADABLE");
        assert!(folder.read(&hash).unwrap().is_none());
        assert_eq!(get().unwrap_err(), "BUILD_FILE_NOT_ON_SERVER");
        assert_eq!(get().unwrap(), b"contract");
        assert_eq!(asked.join().unwrap().len(), 3);
        assert_eq!(get().unwrap(), b"contract");   // Nobody answers any more: it is here.
        // Another account on this computer has none of it.
        assert!(Folder::of(&db, TWO).unwrap().read(&hash).unwrap().is_none());
        assert!(Folder::of(&db, "../x").is_err() && folder.path("../x").is_err());
    }
}
