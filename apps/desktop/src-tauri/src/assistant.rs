//! The assistant on this computer: where its conversations and habits are kept, and the one way to the model.
//! What is kept belongs to the signed-in account and never leaves the computer by itself.
use std::collections::VecDeque;
use std::sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex};
use std::time::Duration;

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::Manager;

use crate::product_account::{self, AccountAccess};
use crate::working_draft;

const MAX_DOCUMENT: usize = 400_000;
const MAX_REQUEST: usize = 96 * 1024;
const MAX_ANSWER: usize = 1024 * 1024;

fn fits(kind: &str, scope: &str) -> Result<(), String> {
    if matches!(kind, "conversation" | "entry" | "memory" | "setting") && scope.len() <= 200 && !scope.contains('\0') { Ok(()) } else { Err("ASSISTANT_DOCUMENT_INVALID".into()) }
}

fn list(db: &Connection, owner: &str, kind: &str, scope: &str) -> Result<Vec<Value>, String> {
    fits(kind, scope)?;
    let read = || -> rusqlite::Result<Vec<String>> {
        db.prepare("SELECT body FROM assistant_document WHERE owner_key=?1 AND kind=?2 AND scope=?3 ORDER BY place")?
            .query_map(params![owner, kind, scope], |row| row.get(0))?.collect()
    };
    // One damaged row must not hide all the others.
    Ok(read().map_err(|_| "ASSISTANT_READ_FAILED")?.iter().filter_map(|raw| serde_json::from_str(raw).ok()).collect())
}

fn put(db: &Connection, owner: &str, kind: &str, scope: &str, id: &str, value: &Value) -> Result<(), String> {
    fits(kind, scope)?;
    let body = value.to_string();
    if id.is_empty() || id.len() > 200 || body.len() > MAX_DOCUMENT { return Err("ASSISTANT_DOCUMENT_INVALID".into()); }
    db.execute(
        "INSERT INTO assistant_document(owner_key,kind,scope,document_id,body,place)
         VALUES(?1,?2,?3,?4,?5,(SELECT COALESCE(MAX(place),0)+1 FROM assistant_document WHERE owner_key=?1 AND kind=?2 AND scope=?3))
         ON CONFLICT(owner_key,kind,scope,document_id) DO UPDATE SET body=excluded.body",
        params![owner, kind, scope, id, body],
    ).map(|_| ()).map_err(|_| "ASSISTANT_SAVE_FAILED".into())
}

/// Without an id everything of this kind and scope goes.
fn remove(db: &Connection, owner: &str, kind: &str, scope: &str, id: Option<&str>) -> Result<(), String> {
    fits(kind, scope)?;
    db.execute("DELETE FROM assistant_document WHERE owner_key=?1 AND kind=?2 AND scope=?3 AND (?4 IS NULL OR document_id=?4)", params![owner, kind, scope, id])
        .map(|_| ()).map_err(|_| "ASSISTANT_SAVE_FAILED".into())
}

async fn with_documents<T: Send + 'static>(app: tauri::AppHandle, epoch: u64, action: impl FnOnce(&Connection, &str) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    product_account::command(app, move |app, path| {
        let db = working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db, epoch, |owner| action(&db, owner))
    }).await
}

#[tauri::command]
pub async fn list_assistant_documents(app: tauri::AppHandle, account_epoch: u64, kind: String, scope: String) -> Result<Vec<Value>, String> {
    with_documents(app, account_epoch, move |db, owner| list(db, owner, &kind, &scope)).await
}
#[tauri::command]
pub async fn put_assistant_document(app: tauri::AppHandle, account_epoch: u64, kind: String, scope: String, id: String, value: Value) -> Result<(), String> {
    with_documents(app, account_epoch, move |db, owner| put(db, owner, &kind, &scope, &id, &value)).await
}
#[tauri::command]
pub async fn remove_assistant_documents(app: tauri::AppHandle, account_epoch: u64, kind: String, scope: String, id: Option<String>) -> Result<(), String> {
    with_documents(app, account_epoch, move |db, owner| remove(db, owner, &kind, &scope, id.as_deref())).await
}

static ASKING: AtomicBool = AtomicBool::new(false);
static STOPPED: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
struct Slot;
impl Drop for Slot { fn drop(&mut self) { ASKING.store(false, Ordering::Release); } }

pub(crate) fn stopped(request: &str) -> bool { STOPPED.lock().is_ok_and(|ids| ids.iter().any(|id| id == request)) }

/// Also before the request has begun, so a quick click is never lost.
#[tauri::command]
pub fn stop_assistant(request_id: String) {
    if let Ok(mut ids) = STOPPED.lock() { if ids.len() >= 16 { ids.pop_front(); } if request_id.len() <= 64 { ids.push_back(request_id); } }
}

/// What may be asked this way: a step, a look for habits, and a single question to the library.
fn valid_request(body: &Value) -> bool {
    body.to_string().len() <= MAX_REQUEST && match body.get("task").and_then(Value::as_str) {
        Some("ASSISTANT_STEP" | "ASSISTANT_MEMORY" | "ASSISTANT_FLOWS") => true,
        Some(_) => false,
        None => body.as_object().is_some_and(|row| row.keys().all(|key| matches!(key.as_str(), "message" | "history" | "answerDetail"))
            && body["message"].as_str().is_some_and(|text| !text.trim().is_empty() && text.chars().count() <= 2000)
            && row.get("history").is_none_or(|rows| rows.as_array().is_some_and(Vec::is_empty))),
    }
}

/// Collects lines from the pieces of a streamed answer.
#[derive(Default)]
pub(crate) struct Lines { rest: Vec<u8>, size: usize }
pub(crate) enum Heard { Text(String), Done(Value) }
impl Lines {
    pub(crate) fn add(&mut self, piece: &[u8]) -> Result<Vec<Heard>, String> {
        self.size += piece.len();
        if self.size > MAX_ANSWER { return Err("AI_RESPONSE_INVALID".into()); }
        self.rest.extend_from_slice(piece);
        let mut heard = vec![];
        while let Some(end) = self.rest.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.rest.drain(..=end).collect();
            if line.iter().all(u8::is_ascii_whitespace) { continue; }
            let mut value: Value = serde_json::from_slice(&line).map_err(|_| "AI_RESPONSE_INVALID")?;
            if let Some(code) = value["error"].as_str() { return Err(safe_code(code).into()); }
            if let Some(text) = value["text"].as_str() { heard.push(Heard::Text(text.into())); }
            else if value["done"].is_object() {
                let low = value["sourcePointsLow"] == true;
                let mut done = value["done"].take();
                if low { done["sourcePointsLow"] = json!(true); }
                heard.push(Heard::Done(done));
            } else { return Err("AI_RESPONSE_INVALID".into()); }
        }
        Ok(heard)
    }
}
pub(crate) fn safe_code(code: &str) -> &str {
    if matches!(code, "SOURCE_POINTS_INSUFFICIENT" | "BILLING_UNAVAILABLE" | "ACCOUNT_SESSION_REQUIRED") || code.starts_with("AI_") && code.len() < 64 && code.bytes().all(|byte| byte.is_ascii_uppercase() || byte == b'_') { code } else { "AI_REQUEST_FAILED" }
}
/// Waits for the next piece and notices within a moment when the user stops.
pub(crate) async fn unless_stopped<T>(request: &str, work: impl std::future::Future<Output = T>) -> Result<T, String> {
    let mut work = std::pin::pin!(work);
    loop {
        if stopped(request) { return Err("AI_STOPPED".into()); }
        if let Ok(done) = tokio::time::timeout(Duration::from_millis(120), work.as_mut()).await { return Ok(done); }
    }
}

#[tauri::command]
pub async fn ask_assistant(app: tauri::AppHandle, account_epoch: u64, request_id: String, body: Value, on_text: tauri::ipc::Channel<String>) -> Result<Value, String> {
    if !valid_request(&body) { return Err("AI_REQUEST_INVALID".into()); }
    if ASKING.swap(true, Ordering::AcqRel) { return Err("AI_BUSY".into()); }
    let _slot = Slot;
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let lease = access.ai_lease()?;
    let token = app.state::<Arc<AccountAccess>>().consumption_token(account_epoch)?;
    let answer = access.assistant_request(lease, &request_id, body, token, |text| { let _ = on_text.send(text); }).await?;
    if app.state::<Arc<AccountAccess>>().epoch()? != account_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::OptionalExtension;

    fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000049_assistant_document.up.sql")).unwrap();
        db
    }

    #[test]
    fn documents_belong_to_their_owner_and_keep_their_order() {
        let db = database();
        for (id, text) in [("b", "one"), ("a", "two"), ("b", "three")] { put(&db, "me", "entry", "main", id, &json!({"text": text})).unwrap(); }
        put(&db, "other", "entry", "main", "c", &json!({"text": "secret"})).unwrap();
        assert_eq!(list(&db, "me", "entry", "main").unwrap(), [json!({"text": "three"}), json!({"text": "two"})]);
        assert!(list(&db, "me", "entry", "p:x").unwrap().is_empty());
        remove(&db, "me", "entry", "main", Some("b")).unwrap();
        assert_eq!(list(&db, "me", "entry", "main").unwrap().len(), 1);
        remove(&db, "me", "entry", "main", None).unwrap();
        assert!(list(&db, "me", "entry", "main").unwrap().is_empty());
        assert_eq!(list(&db, "other", "entry", "main").unwrap().len(), 1);
        assert!(put(&db, "me", "secret", "", "x", &json!(1)).is_err() && put(&db, "me", "entry", "", "", &json!(1)).is_err());
        assert!(put(&db, "me", "entry", "", "x", &json!("x".repeat(MAX_DOCUMENT))).is_err());
        assert!(db.query_row("SELECT 1 FROM assistant_document WHERE owner_key='none'", [], |_| Ok(())).optional().unwrap().is_none());
    }

    #[test]
    fn a_streamed_answer_is_read_across_its_pieces() {
        let mut lines = Lines::default();
        let whole = "{\"text\":\"结论\"}\n\n{\"done\":{\"text\":\"结论\",\"calls\":[]},\"sourcePointsLow\":true}\n".as_bytes();
        let heard: Vec<Heard> = whole.chunks(5).flat_map(|piece| lines.add(piece).unwrap()).collect();
        assert!(matches!(&heard[0], Heard::Text(text) if text == "结论"));
        assert!(matches!(&heard[1], Heard::Done(done) if done["sourcePointsLow"] == true && done["text"] == "结论"));
        assert_eq!(Lines::default().add(b"{\"error\":\"AI_PROVIDER_LIMIT\"}\n").err().unwrap(), "AI_PROVIDER_LIMIT");
        assert_eq!(Lines::default().add(b"{\"error\":\"<b>x</b>\"}\n").err().unwrap(), "AI_REQUEST_FAILED");
        assert!(Lines::default().add(b"nonsense\n").is_err());
    }

    #[test]
    fn only_the_known_requests_go_out_and_a_stop_is_never_lost() {
        assert!(valid_request(&json!({"task":"ASSISTANT_STEP"})) && valid_request(&json!({"task":"ASSISTANT_FLOWS","country":"CN"})) && valid_request(&json!({"message":"电价？","history":[]})));
        for bad in [json!({"task":"PROPOSAL_COPY"}), json!({"message":""}), json!({"message":"x","history":[1]}), json!({"message":"x","knowledge":1}), json!(null)] { assert!(!valid_request(&bad), "{bad}"); }
        stop_assistant("gone".into());
        assert_eq!(tauri::async_runtime::block_on(unless_stopped("gone", std::future::pending::<()>())).unwrap_err(), "AI_STOPPED");
        assert_eq!(tauri::async_runtime::block_on(unless_stopped("other", async { 7 })).unwrap(), 7);
    }
}
