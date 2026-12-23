use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json,Value};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool,Ordering};
use tauri::Manager;

use crate::product_account::{self, AccountAccess};
use crate::working_draft;

mod project_result;
mod project_modification;

const HISTORY_TRANSPORT_BYTES: usize = 320 * 1024;
const MAX_MESSAGE_LENGTH: usize = 2000;
// Navigation data only. It grants neither a catalog scope nor a project operation.
fn valid_tariff_detail(card:&Value)->bool{
    let Some(o)=card.as_object()else{return false};
    let bounded=|key:&str,limit:usize|card.get(key).and_then(Value::as_str).is_some_and(|s|!s.is_empty()&&!s.contains('\0')&&s.chars().count()<=limit);
    let optional=|key:&str|!o.contains_key(key)||bounded(key,160);
    o.keys().all(|k|matches!(k.as_str(),"kind"|"countryCode"|"scopeType"|"ownerOemId"|"month"|"province"|"city"|"county"|"provinceId"|"cityId"|"countyId"|"dimensions"|"nodeId"|"releaseId"|"originals"))
    &&crate::tariff_original::valid_refs(card)
    &&matches!(card["kind"].as_str(),Some("TOU"|"PROXY"|"BOTH"|"SPOT"))&&card["countryCode"]=="CN"
    &&matches!(card["scopeType"].as_str(),Some("GLOBAL"|"OEM"))
    &&(if card["scopeType"]=="GLOBAL"{card.get("ownerOemId")==Some(&Value::Null)}else{bounded("ownerOemId",160)})
    &&card["month"].as_str().is_some_and(|s|s.len()==7&&s.as_bytes()[..4].iter().all(u8::is_ascii_digit)&&s.as_bytes()[4]==b'-'&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12"))
    &&bounded("province",160)&&bounded("provinceId",160)
    &&["city","county","cityId","countyId","nodeId","releaseId"].iter().all(|k|optional(k))
    &&card["dimensions"].as_object().is_some_and(|d|d.len()<=7&&d.iter().all(|(k,v)|matches!(k.as_str(),"userCategory"|"userType"|"voltageLevel"|"billingMode"|"capacityBand"|"priceComponent"|"taxIncluded")&&(v.is_null()||v.is_boolean()||v.as_str().is_some_and(|s|!s.contains('\0')&&s.chars().count()<=160))))
}
static ANSWERING:AtomicBool=AtomicBool::new(false);

struct AnswerSlot;
impl Drop for AnswerSlot {
    fn drop(&mut self){ANSWERING.store(false,Ordering::Release);}
}

fn not_pending(pending:&bool)->bool{!*pending}

#[derive(Debug, Serialize)]
struct Turn {
    id: i64,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    assistant: Option<Value>,
    #[serde(skip_serializing_if = "not_pending")]
    pending: bool,
}

fn read(db: &Connection, owner: &str) -> rusqlite::Result<Vec<Turn>> {
    let mut statement = db.prepare(
        "SELECT t.turn_id, t.message, a.response, a.turn_id IS NOT NULL AND a.response IS NULL FROM home_conversation_turn t
         LEFT JOIN home_ai_answer a ON a.turn_id=t.turn_id
         WHERE t.owner_key = ?1 ORDER BY t.turn_id",
    )?;
    let mut turns = statement
        .query_map([owner], |row| {
            Ok(Turn {
                id: row.get(0)?,
                message: row.get(1)?,
                assistant: row.get::<_,Option<String>>(2)?.and_then(|raw|serde_json::from_str(&raw).ok()),
                pending: row.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for turn in &mut turns { if let Some(answer)=turn.assistant.as_mut(){project_result::filter_unavailable(db,owner,answer);project_modification::filter(db,answer);} }
    Ok(turns)
}

fn references(turn:&Turn)->Option<&Vec<Value>> {
    turn.assistant.as_ref()?.get("references")?.as_array()
}

fn related_references(turn:&Turn)->Option<&Vec<Value>> {
    turn.assistant.as_ref()?.get("relatedReferences")?.as_array()
}

fn needs_knowledge(turn: &Turn) -> bool {
    turn.assistant.as_ref().is_some_and(|value| value["kind"] == "KNOWLEDGE")
}

fn apply_authorized_references(turns: &mut [Turn], allowed: &[Value]) {
    for turn in turns.iter_mut().filter(|turn|needs_knowledge(turn)) {
        if !references(turn).is_some_and(|items|
            !items.is_empty() && items.iter().all(|item|allowed.contains(item))) {
            turn.assistant = None;
            continue;
        }
        if let Some(answer)=turn.assistant.as_mut().and_then(Value::as_object_mut) {
            let related=answer.remove("relatedReferences");
            if let (Some(Value::Array(refs)),Some(Value::Array(questions)))=(related,answer.get_mut("relatedQuestions")) {
                questions.retain(|question|refs.iter().filter(|item|&item["question"]==question)
                    .all(|item|item.get("reference").is_some_and(|reference|allowed.contains(reference))));
            }
        }
    }
}

// The existing local-project authorization also applies to a project conversation.
fn authorize_project(app: &tauri::AppHandle, project_id: Option<&str>) -> Result<(), String> {
    if project_id.is_some() {
        if let Some(access) = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>() {
            access.project_session()?;
        }
    }
    Ok(())
}

fn conversation_key(db: &Connection, owner: &str, project_id: Option<&str>) -> Result<String, String> {
    let Some(project_id) = project_id else { return Ok(owner.to_owned()) };
    working_draft::require_active_project(db, project_id)?;
    let exists: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1)", [project_id], |r| r.get(0))
        .map_err(|_| "HOME_CONVERSATION_READ_FAILED")?;
    if !exists {
        return Err("PROJECT_NOT_FOUND".into());
    }
    Ok(format!("PROJECT:{owner}:{project_id}"))
}

#[cfg(test)]
fn append(db: &Connection, owner: &str, message: &str, response: Option<Value>) -> rusqlite::Result<Vec<Turn>> {
    append_with_pending(db,owner,message,response,false)
}

fn append_with_pending(db:&Connection,owner:&str,message:&str,mut response:Option<Value>,expect_ai_answer:bool)->rusqlite::Result<Vec<Turn>> {
    let tx = db.unchecked_transaction()?;
    // A recognition card is transient until reused. Persist both utterances atomically.
    // A delayed plan receipt completes the second answer, never another user turn.
    if let Some(answer)=response.as_mut().filter(|a|a.get("archiveExchangeId").is_some()) {
        let original=answer.as_object_mut().unwrap().remove("recognitionText");
        let turns=read(&tx,owner)?;
        if let Some((index,turn))=turns.iter().enumerate().find(|(_,t)|
            t.assistant.as_ref().is_some_and(|a|a["archiveExchangeId"]==answer["archiveExchangeId"])) {
            let prior=turn.assistant.as_ref().unwrap();
            if turn.message!=message {return Err(rusqlite::Error::InvalidQuery);}
            if let Some(first)=original {
                let recorded=if prior["hasRecognition"]==true {
                    index.checked_sub(1).and_then(|i|turns.get(i)).map(|t|t.message.as_str())
                } else {Some("")};
                if first.as_str()!=recorded {return Err(rusqlite::Error::InvalidQuery);}
                return Ok(turns);
            }
            if let Some(saved)=prior.get("archivePlanReceipt") {
                if saved!=&answer["archivePlanReceipt"] {return Err(rusqlite::Error::InvalidQuery);}
                return Ok(turns);
            }
            if answer.get("archivePlanReceipt").is_none(){return Err(rusqlite::Error::InvalidQuery);}
            answer["hasRecognition"]=prior["hasRecognition"].clone();
            if tx.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",
                params![answer.to_string(),turn.id])?!=1 {return Err(rusqlite::Error::InvalidQuery);}
            let result=read(&tx,owner)?;
            tx.commit()?;
            return Ok(result);
        }
        let first=original.as_ref().and_then(Value::as_str).ok_or(rusqlite::Error::InvalidQuery)?;
        answer["hasRecognition"]=(!first.is_empty()).into();
        if !first.is_empty() {
            tx.execute("INSERT INTO home_conversation_turn(owner_key,message) VALUES(?1,?2)",params![owner,first])?;
        }
    }
    if let Some(card)=response.as_ref().and_then(|r|r.get("confirmationCard")) {
        let turns=read(&tx,owner)?;
        if let Some(previous)=turns.iter().find_map(|t|t.assistant.as_ref()?.get("confirmationCard").filter(|c|c["id"]==card["id"])) {
            if previous!=card {return Err(rusqlite::Error::InvalidQuery);}
            return Ok(turns);
        }
    }
    if let Some(receipt)=response.as_ref().and_then(|r|r.get("archivePlanReceipt")) {
        let turns=read(&tx,owner)?;
        if turns.iter().any(|t|t.assistant.as_ref().and_then(|a|a.get("archivePlanReceipt"))==Some(receipt)) {
            return Ok(turns);
        }
    }
    tx.execute(
        "INSERT INTO home_conversation_turn(owner_key, message) VALUES(?1, ?2)",
        params![owner, message],
    )?;
    if response.is_some() || expect_ai_answer {
        tx.execute("INSERT INTO home_ai_answer(turn_id,response) VALUES(?1,?2)",
            params![tx.last_insert_rowid(), response.map(|answer|answer.to_string())])?;
    }
    let turns = read(&tx, owner)?;
    tx.commit()?;
    Ok(turns)
}

#[cfg(test)]
#[test]
fn recognized_archive_exchange_preserves_order_and_completes_once() {
    let mut db=Connection::open_in_memory().unwrap();
    working_draft::apply_migrations(&mut db).unwrap();
    let id="94ef725b-3177-4549-81d8-2749e2057e8c";
    let first="先识别账单"; let next="用这份资料做光储项目";
    let start=json!({"kind":"LOCAL_WORKFLOW","text":"沿用资料","archiveExchangeId":id,"recognitionText":first});
    let done=json!({"kind":"LOCAL_WORKFLOW","text":"已归档","archiveExchangeId":id,"archivePlanReceipt":{"projectId":"p"}});
    for response in [&start,&start,&done,&done,&start] {
        let turns=append(&db,"daily",next,Some(response.clone())).unwrap();
        assert_eq!(turns.iter().map(|t|t.message.as_str()).collect::<Vec<_>>(),vec![first,next]);
    }
    assert!(append(&db,"other",next,Some(done.clone())).is_err());
    assert!(append(&db,"daily","other",Some(start.clone())).is_err());
    let mut wrong=start.clone();wrong["recognitionText"]="别的材料".into();
    assert!(append(&db,"daily",next,Some(wrong)).is_err());
    let mut wrong=done.clone();wrong["archivePlanReceipt"]["projectId"]="q".into();
    assert!(append(&db,"daily",next,Some(wrong)).is_err());
    let rows=read(&db,"daily").unwrap();
    assert_eq!(rows.len(),2);
    assert_eq!(rows[1].assistant.as_ref().unwrap()["archivePlanReceipt"]["projectId"],"p");
    assert!(read(&db,"other").unwrap().is_empty());
    let mut new_op=start;new_op["archiveExchangeId"]="94ef725b-3177-4549-81d8-2749e2057e8d".into();
    assert_eq!(append(&db,"daily",next,Some(new_op)).unwrap().len(),4);
}

#[cfg(test)]
#[test]
fn unanswered_remote_question_can_be_retried_after_reopen_without_duplicate_turn() {
    let mut db=Connection::open_in_memory().unwrap();
    working_draft::apply_migrations(&mut db).unwrap();
    let turns=append_with_pending(&db,"test","一个问题",None,true).unwrap();
    assert!(turns[0].pending && turns[0].assistant.is_none());
    assert!(read(&db,"test").unwrap()[0].pending);
    assert!(read(&db,"another-owner").unwrap().is_empty());
    let id=turns[0].id;
    assert_eq!(db.execute("UPDATE home_ai_answer SET response=? WHERE turn_id=? AND response IS NULL",
        params![json!({"kind":"ANSWER","text":"已回答","citations":[]}).to_string(),id]).unwrap(),1);
    let turns=read(&db,"test").unwrap();
    assert_eq!(turns.len(),1);
    assert!(!turns[0].pending && turns[0].assistant.is_some());
}

// Send a bounded selection from this conversation. The platform makes the final
// model-specific budget decision. Local project cards and knowledge answers
// never become transferable model history.
fn request_history(turns: &[Turn], question: &str) -> Vec<Value> {
    use std::collections::HashSet;

    fn terms(text: &str) -> HashSet<String> {
        let normalized = text.to_lowercase();
        let mut found = HashSet::new();
        for part in normalized.split(|c: char| !c.is_alphanumeric()) {
            if part.is_empty() { continue; }
            if part.is_ascii() {
                found.insert(part.to_owned());
            } else {
                let chars: Vec<char> = part.chars().collect();
                found.extend(chars.windows(2).map(|pair| pair.iter().collect::<String>()));
            }
        }
        found
    }

    let answer = |turn: &Turn| {
        turn.assistant.as_ref().filter(|response| response["kind"] == "ANSWER")
            .and_then(|response| response["text"].as_str()).map(str::to_owned)
    };
    let cost = |turn: &Turn| turn.message.len() + answer(turn).map_or(0, |text| text.len()) + 64;
    let mut latest_start = turns.len();
    let mut remaining = HISTORY_TRANSPORT_BYTES * 2 / 3;
    for (index, turn) in turns.iter().enumerate().rev() {
        let bytes = cost(turn);
        if bytes > remaining { break; }
        remaining -= bytes;
        latest_start = index;
    }

    let query = terms(question);
    let mut earlier: Vec<_> = turns[..latest_start].iter().enumerate()
        .map(|(index, turn)| {
            let mut words = terms(&turn.message);
            if let Some(text) = answer(turn) { words.extend(terms(&text)); }
            (words.intersection(&query).count(), index, turn)
        }).collect();
    earlier.sort_unstable_by_key(|(score, index, _)| (std::cmp::Reverse(*score), *index));
    remaining += HISTORY_TRANSPORT_BYTES / 3;
    let mut selected = Vec::new();
    for (_, index, turn) in earlier {
        let bytes = cost(turn);
        if bytes <= remaining {
            selected.push((index, turn));
            remaining -= bytes;
        }
    }
    selected.extend(turns.iter().enumerate().skip(latest_start));
    selected.sort_unstable_by_key(|(index, _)| *index);
    selected.into_iter().map(|(_, turn)| {
        json!({"question": turn.message, "answer": answer(turn)})
    }).collect()
}

fn local_response(text: Option<String>, card: Option<Value>, related: Option<Vec<String>>, version: Option<u64>) -> Option<Value> {
    let mut response=json!({"kind":"LOCAL_WORKFLOW","text":text?,"citations":[]});
    if let Some(card)=card { response["projectCard"]=card; }
    if let Some(related)=related.filter(|items|!items.is_empty()) {response["relatedQuestions"]=related.into();}
    if let Some(version)=version {response["ruleVersion"]=version.into();}
    Some(response)
}

// Inert local UI history only. No HTML, URLs, actions, or calculation inputs are accepted.
fn valid_confirmation(value:&Value)->bool {
    fn node(value:&Value,depth:usize,nodes:&mut usize,text:&mut usize)->bool {
        if let Some(s)=value.as_str(){*text+=s.chars().count();return *text<=32768&&!s.contains('\0');}
        *nodes+=1;
        let Some(o)=value.as_object() else{return false;};
        if depth>16||*nodes>2048||o.keys().any(|k|!matches!(k.as_str(),"tag"|"children"|"className")){return false;}
        let Some(tag)=o.get("tag").and_then(Value::as_str) else{return false;};
        if !matches!(tag,"section"|"div"|"dl"|"dt"|"dd"|"h2"|"h3"|"h4"|"p"|"ul"|"ol"|"li"|"strong"|"b"|"small"|"span"|"table"|"thead"|"tbody"|"tr"|"th"|"td"|"details"|"summary"|"fieldset"|"legend"){return false;}
        if o.get("className").is_some_and(|v|!v.as_str().is_some_and(|s|s.len()<=200&&s.bytes().all(|c|c.is_ascii_alphanumeric()||matches!(c,b'_'|b'-'|b' ')))){return false;}
        o.get("children").and_then(Value::as_array).is_some_and(|children|children.iter().all(|c|node(c,depth+1,nodes,text)))
    }
    let Some(o)=value.as_object() else{return false;};
    let mut nodes=0;let mut text=0;
    o.len()==2&&o.get("id").and_then(Value::as_str).is_some_and(|id|!id.is_empty()&&id.len()<=160&&id.bytes().all(|c|c.is_ascii_alphanumeric()||matches!(c,b'_'|b'-'|b'.'|b':' )))
        &&o.get("nodes").and_then(Value::as_array).is_some_and(|items|!items.is_empty()&&items.iter().all(|v|v.is_object()&&node(v,0,&mut nodes,&mut text)))
        &&value.to_string().len()<=65536
}

// The basic offline projection never receives subscription text. Bind any saved
// answer to this Windows user, conversation, turn and exact published sources.
fn knowledge_context(key: &str, turn: i64, refs: &Value) -> Vec<u8> {
    json!(["knowledge-reply-v1",key,turn,refs]).to_string().into_bytes()
}

fn stored_reply(key: &str, turn: i64, reply: &Value) -> Result<String,String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let content = serde_json::to_string(reply).map_err(|_|"AI_RESPONSE_INVALID")?;
    if reply["kind"] != "KNOWLEDGE" || (reply.get("validUntilEpochSeconds").is_none()
        && !reply["citations"].as_array().is_some_and(|rows|rows.iter().any(|row|row["memberOnly"]==true))) {
        return Ok(content);
    }
    let refs = &reply["references"];
    if !refs.as_array().is_some_and(|rows|!rows.is_empty() && rows.iter().all(|row|row["sourceSha256"].is_string())) {
        return Err("AI_RESPONSE_INVALID".into());
    }
    let locked = crate::protected_data::seal(content.as_bytes(),true,&knowledge_context(key,turn,refs))?;
    Ok(json!({"kind":"KNOWLEDGE","references":refs,"protectedReply":STANDARD.encode(locked)}).to_string())
}

fn unlock_replies(key: &str, turns: &mut [Turn], deadline: Option<u64>) {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    for turn in turns {
        let Some(reply) = turn.assistant.as_ref() else {continue;};
        let Some(blob) = reply.get("protectedReply") else {continue;};
        let open = || -> Option<Value> {
            let until = deadline?;
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
            if until <= now || until > now+61 {return None;}
            let bytes = STANDARD.decode(blob.as_str()?).ok()?;
            let context = knowledge_context(key,turn.id,&reply["references"]);
            let plain = crate::protected_data::seal(&bytes,false,&context).ok()?;
            let mut value:Value = serde_json::from_slice(&plain).ok()?;
            if value["references"] != reply["references"] {return None;}
            value["validUntilEpochSeconds"] = until.into();
            Some(value)
        };
        turn.assistant = open();
    }
}

#[cfg(windows)]
#[test]
fn member_history_requires_owner_lease_and_current_references() {
    let source = json!({"articleId":"tide","version":3,"excerptId":"tide-e","sourceSha256":"a".repeat(64)});
    let reply = json!({"kind":"KNOWLEDGE","references":[source],"validUntilEpochSeconds":42,
        "text":"isolated-restricted-quotation","citations":[{"memberOnly":true}]});
    let stored = stored_reply("A",1,&reply).unwrap();
    assert!(!stored.contains("isolated-restricted-quotation"));
    let until = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs()+45;
    for (owner,lease,allowed,expected) in [
        ("A",Some(until),true,true),("B",Some(until),true,false),("A",None,true,false),
        ("A",Some(42),true,false),("A",Some(until),false,false)
    ] {
        let mut turns = [Turn{id:1,message:String::new(),assistant:serde_json::from_str(&stored).ok(),pending:false}];
        let refs = if allowed {vec![source.clone()]} else {vec![]};
        apply_authorized_references(&mut turns,&refs);
        unlock_replies(owner,&mut turns,lease);
        assert_eq!(turns[0].assistant.is_some(),expected);
        if expected {assert_eq!(turns[0].assistant.as_ref().unwrap()["text"],reply["text"]);}
    }
}

async fn render_turns(
    app:tauri::AppHandle, account_epoch:u64, project_id:Option<String>, mut turns:Vec<Turn>,
    lease:Option<(u64,reqwest::Client)>,
)->Result<Value,String> {
    let refs:Vec<Value>=turns.iter().filter(|turn|needs_knowledge(turn))
        .flat_map(|turn|references(turn).into_iter().flatten().chain(
            related_references(turn).into_iter().flatten().filter_map(|item|item.get("reference"))))
        .cloned().collect();
    let mut allowed=Vec::new();
    let mut deadline = None;
    let restricted = turns.iter().any(|t|t.assistant.as_ref().is_some_and(|a|a.get("protectedReply").is_some()));
    if let (Some(access),Some(lease))=(app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>(),lease) {
        for refs in refs.chunks(300) {
            let token = app.state::<Arc<AccountAccess>>().consumption_token(account_epoch)?;
            let mut request = json!({"references":refs});
            if restricted {request["includeLease"] = true.into();}
            if let Ok(checked)=access.metered_ai_request(lease.clone(),"knowledge/check",Some(request),None,token).await {
                if let Some(items) = checked.as_array().or_else(||checked["references"].as_array()) {
                    allowed.extend(items.iter().cloned());
                    deadline = checked["validUntilEpochSeconds"].as_u64();
                }
            }
        }
    }
    apply_authorized_references(&mut turns,&allowed);
    product_account::command(app,move |app,path| {
        let db=working_draft::open_initialized_database(&path)?;
        authorize_project(&app, project_id.as_deref())?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner| {
            let key = conversation_key(&db, owner, project_id.as_deref())?;
            unlock_replies(&key,&mut turns,deadline);
            serde_json::to_value(turns).map_err(|_|"HOME_CONVERSATION_READ_FAILED".into())
        })
    }).await
}

// Unsent text stays in the app's existing local database. It is neither a
// conversation turn nor a request to any model, export or cloud project API.
fn conversation_draft(db: &Connection, owner: &str, project_id: Option<&str>, draft: Option<&str>) -> Result<Value, String> {
    if owner == "LOCAL" { return Err("ACCOUNT_SESSION_REQUIRED".into()); }
    let key = conversation_key(db, owner, project_id)?;
    if let Some(text) = draft {
        if text.chars().count() > MAX_MESSAGE_LENGTH || text.contains('\0') {
            return Err("HOME_CONVERSATION_DRAFT_INVALID".into());
        }
        if text.trim().is_empty() {
            db.execute("DELETE FROM desktop_conversation_draft WHERE conversation_key=?1", [&key])
        } else {
            db.execute("INSERT INTO desktop_conversation_draft(conversation_key,draft_text) VALUES(?1,?2)
                ON CONFLICT(conversation_key) DO UPDATE SET draft_text=excluded.draft_text", params![key,text])
        }.map_err(|_| "HOME_CONVERSATION_DRAFT_WRITE_FAILED")?;
        return Ok(Value::Null);
    }
    let saved: Option<String> = db.query_row("SELECT draft_text FROM desktop_conversation_draft WHERE conversation_key=?1",
        [&key], |r| r.get(0)).optional().map_err(|_| "HOME_CONVERSATION_DRAFT_READ_FAILED")?;
    Ok(json!(saved.unwrap_or_default()))
}

#[tauri::command]
pub async fn desktop_conversation_draft(app:tauri::AppHandle,account_epoch:u64,owner_id:String,project_id:Option<String>,draft:Option<String>) -> Result<Value,String> {
    product_account::command(app, move |app,path| {
        authorize_project(&app, project_id.as_deref())?;
        let db = working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db, account_epoch, |owner| {
            if owner != owner_id { return Err("ACCOUNT_STALE_OPERATION".into()); }
            conversation_draft(&db, owner, project_id.as_deref(), draft.as_deref())
        })
    }).await
}

#[tauri::command]
pub async fn read_home_conversation(app:tauri::AppHandle,account_epoch:u64,project_id:Option<String>)->Result<Value,String> {
    let lease=app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().and_then(|access|access.ai_lease().ok());
    let project = project_id.clone();
    let turns = product_account::command(app.clone(), move |app, path| {
        authorize_project(&app, project.as_deref())?;
        let db = working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db, account_epoch, |owner| {
            let key = conversation_key(&db, owner, project.as_deref())?;
            read(&db, &key).map_err(|_| "HOME_CONVERSATION_READ_FAILED".into())
        })
    }).await?;
    render_turns(app,account_epoch,project_id,turns,lease).await
}

// Only references to already saved investor plans for the owner's exact project group.
fn archive_meter_proposals(db:&Connection,root:&str,value:&Value)->Result<(),String>{
    let rows=value.as_array().filter(|rows|!rows.is_empty()&&rows.len()<=32).ok_or("HOME_ARCHIVE_PROPOSALS_INVALID")?;
    let mut ordinals=std::collections::BTreeSet::new();
    let mut ids=std::collections::BTreeSet::new();
    for row in rows{
        let ordinal=row["ordinal"].as_u64().filter(|n|matches!(*n,1..=10000)).ok_or("HOME_ARCHIVE_PROPOSALS_INVALID")?;
        let id=row["proposalId"].as_str().filter(|id|!id.is_empty()&&id.len()<=128&&!id.contains('\0')).ok_or("HOME_ARCHIVE_PROPOSALS_INVALID")?;
        if row.as_object().is_none_or(|r|r.len()!=2)||!ordinals.insert(ordinal)||!ids.insert(id){
            return Err("HOME_ARCHIVE_PROPOSALS_INVALID".into());
        }
        let exists:bool=db.query_row(
            "SELECT EXISTS(SELECT 1 FROM project_meter_scope m JOIN project_proposal p ON p.project_id=m.workspace_id
                WHERE m.root_project_id=?1 AND m.ordinal=?2 AND p.proposal_id=?3 AND p.basis='INVESTOR'
                AND NOT EXISTS(SELECT 1 FROM project_removal x WHERE x.project_id=m.workspace_id))",
            params![root,ordinal as i64,id],|r|r.get(0)).map_err(|_|"HOME_ARCHIVE_PROPOSALS_INVALID")?;
        if !exists{return Err("HOME_ARCHIVE_PROPOSALS_INVALID".into());}
    }
    Ok(())
}

#[test]
fn archive_meter_receipt_references_only_saved_scoped_proposals(){
    let db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE project_meter_scope(root_project_id TEXT,workspace_id TEXT,ordinal INTEGER);
        CREATE TABLE project_proposal(project_id TEXT,proposal_id TEXT,basis TEXT);
        CREATE TABLE project_removal(project_id TEXT);
        INSERT INTO project_meter_scope VALUES('root','root',1),('root','meter2',2),('other','other',1);
        INSERT INTO project_proposal VALUES('root','one','INVESTOR'),('meter2','two','INVESTOR'),('other','outside','INVESTOR');").unwrap();
    assert!(archive_meter_proposals(&db,"root",&json!([{"ordinal":1,"proposalId":"one"},{"ordinal":2,"proposalId":"two"}])).is_ok());
    for invalid in [json!([{"ordinal":2,"proposalId":"one"}]),json!([{"ordinal":1,"proposalId":"outside"}]),
                    json!([{"ordinal":1,"proposalId":"one","text":"untrusted"}]),
                    json!([{"ordinal":1,"proposalId":"one"},{"ordinal":1,"proposalId":"one"}])]{
        assert!(archive_meter_proposals(&db,"root",&invalid).is_err());
    }
}

#[tauri::command]
pub async fn append_home_conversation(
    app: tauri::AppHandle,
    account_epoch: u64,
    message: String,
    project_id: Option<String>,
    local_answer: Option<String>,
    local_storage_request: Option<String>,
    local_trial_proposal: Option<bool>,
    local_project_result: Option<Value>,
    local_confirmation_change: Option<Value>,
    local_archive_project_id: Option<String>,
    local_archive_proposals: Option<Value>,
    local_archive_exchange: Option<Value>,
    expect_ai_answer: Option<bool>,
    local_card: Option<Value>,
    local_confirmation: Option<Value>,
    local_tariff: Option<Value>,
    local_related: Option<Vec<String>>,
    rule_version: Option<u64>,
) -> Result<Value, String> {
    let message = message.trim().to_owned();
    if message.is_empty() || message.contains('\0') || message.chars().count() > MAX_MESSAGE_LENGTH {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_answer.as_ref().is_some_and(|value| {
        value.trim().is_empty() || value.contains('\0') || value.chars().count() > MAX_MESSAGE_LENGTH
    }) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if let Some(card)=local_card.as_ref(){
        let bounded=|value:&Value,limit|value.as_str().is_some_and(|s|!s.trim().is_empty()&&!s.contains('\0')&&s.chars().count()<=limit);
        let page=card.get("page").and_then(Value::as_str);
        let valid=card.as_object().is_some_and(|o|o.len()==4)
            && matches!(page,Some("BASICS"|"ASSUMPTIONS"|"ANALYSIS"|"FINANCE"|"OPTIMIZATION"|"PROPOSAL"))
            && bounded(&card["label"],120)&&bounded(&card["status"],120)
            && card["rows"].as_array().is_some_and(|rows|rows.len()<=20&&rows.iter().all(|row|
                row.as_array().is_some_and(|cells|cells.len()==2&&bounded(&cells[0],180)&&bounded(&cells[1],1000))));
        if project_id.is_none()||local_answer.is_none()||!valid{return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());}
    }
    if rule_version==Some(0) || (rule_version.is_some() && local_card.is_none()) ||
        local_related.as_ref().is_some_and(|items| local_card.is_none() || items.len()>3 ||
            (!items.is_empty() && rule_version.is_none()) || items.iter().any(|item|
                item.trim().is_empty() || item.contains('\0') || item.chars().count()>160)) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_confirmation.as_ref().is_some_and(|card|!valid_confirmation(card)||local_answer.is_none()||local_card.is_some()||local_related.is_some()||rule_version.is_some()) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_tariff.as_ref().is_some_and(|card|!valid_tariff_detail(card)||local_answer.is_none()||project_id.is_some()||local_confirmation.is_some()||local_card.is_some()){
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_storage_request.as_ref().is_some_and(|request|project_id.is_some()||local_answer.is_none()||local_card.is_some()||
        local_confirmation.is_some()||local_tariff.is_some()||request.is_empty()||request.contains('\0')||request.chars().count()>MAX_MESSAGE_LENGTH) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_archive_project_id.as_ref().is_some_and(|id|id.is_empty()||id.contains('\0')||id.len()>128||
        project_id.is_some()||local_answer.is_none()||local_card.is_some()||local_related.is_some()||
        local_confirmation.is_some()||local_tariff.is_some()||local_storage_request.is_some()||expect_ai_answer==Some(true)) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_archive_proposals.is_some()&&local_archive_project_id.is_none(){
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_trial_proposal == Some(true) && (project_id.is_some() || local_answer.is_none() ||
        local_card.is_some() || local_related.is_some() || local_confirmation.is_some() || local_tariff.is_some() ||
        local_storage_request.is_some() || local_archive_project_id.is_some() || expect_ai_answer==Some(true)) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_confirmation_change.is_some()&&(local_confirmation.is_none()||project_id.is_some()){return Err("HOME_MODIFICATION_LINK_INVALID".into());}
    if local_project_result.is_some() && (project_id.is_none() || local_answer.is_none() || expect_ai_answer==Some(true) ||
        local_confirmation.is_some() || local_tariff.is_some() || local_storage_request.is_some() || local_archive_project_id.is_some() || local_trial_proposal==Some(true)) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    if local_archive_exchange.is_some() && (project_id.is_some() || local_answer.is_none() ||
        local_card.is_some() || local_related.is_some() || local_confirmation.is_some() || local_tariff.is_some() ||
        local_storage_request.is_some() || local_trial_proposal==Some(true) || expect_ai_answer==Some(true)) {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    let mut response=local_response(local_answer,local_card,local_related,rule_version);
    if let (Some(exchange),Some(answer))=(local_archive_exchange,response.as_mut()) {
        let invalid="HOME_CONVERSATION_MESSAGE_INVALID";
        let id=exchange["id"].as_str().and_then(|id|uuid::Uuid::parse_str(id).ok()).ok_or(invalid)?;
        let completing=local_archive_project_id.is_some();
        if id.is_nil()||exchange.as_object().map(|v|v.len())!=Some(if completing {1}else{2}) {return Err(invalid.into());}
        answer["archiveExchangeId"]=id.to_string().into();
        if !completing {
            let first=exchange["original"].as_str().ok_or(invalid)?.trim();
            if first.contains('\0')||first.chars().count()>MAX_MESSAGE_LENGTH{return Err(invalid.into());}
            answer["recognitionText"]=first.into();
        }
    }
    if local_trial_proposal == Some(true) {
        if let Some(answer)=response.as_mut(){answer["dailyTrialPending"]=true.into();}
    }
    if let (Some(response),Some(id))=(response.as_mut(),local_archive_project_id.as_ref()) {
        response["archivePlanReceipt"]=json!({"projectId":id});
    }
    if let (Some(response),Some(request))=(response.as_mut(),local_storage_request){response["dailyStorageRequest"]=request.into();}
    if let (Some(response),Some(card))=(response.as_mut(),local_confirmation){response["confirmationCard"]=card;}
    if let (Some(response),Some(card))=(response.as_mut(),local_tariff){response["tariffDetail"]=card;}
    let lease=app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>()
        .map(|access|access.ai_lease().map_err(|_|"AI_CHAT_SIGN_IN_REQUIRED")).transpose()?;
    let project = project_id.clone();
    let turns=product_account::command(app.clone(), move |app, path| {
        authorize_project(&app, project.as_deref())?;
        authorize_project(&app, local_archive_project_id.as_deref())?;
        let account=app.state::<Arc<AccountAccess>>();
        if let Some(access)=app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>() {
            access.ai_lease().map_err(|_|"AI_CHAT_SIGN_IN_REQUIRED")?;
        } else {
            account.lease().map_err(|_|"AI_CHAT_SIGN_IN_REQUIRED")?;
        }
        let db = working_draft::open_initialized_database(&path)?;
        account.with_owner(&db, account_epoch, |owner| {
            if let Some(id)=local_archive_project_id.as_deref(){
                conversation_key(&db,owner,Some(id))?;
                if let Some(links)=local_archive_proposals.as_ref(){
                    archive_meter_proposals(&db,id,links)?;
                    if let Some(answer)=response.as_mut(){answer["archivePlanReceipt"]["proposals"]=links.clone();}
                }
            }
            if let Some(request)=local_confirmation_change.as_ref(){project_modification::mark_area(&db,owner,response.as_mut().ok_or("HOME_MODIFICATION_LINK_INVALID")?,request)?;}
            if let Some(request)=local_project_result.as_ref(){
                project_result::mark_pending(&db,project.as_deref().ok_or("HOME_PROJECT_RESULT_INVALID")?,response.as_mut().ok_or("HOME_PROJECT_RESULT_INVALID")?,request)?;
            }
            let key = conversation_key(&db, owner, project.as_deref())?;
            append_with_pending(&db,&key,&message,response,expect_ai_answer==Some(true)).map_err(|_|"HOME_CONVERSATION_SAVE_FAILED".into())
        })
    }).await?;
    render_turns(app,account_epoch,project_id,turns,lease).await
}

// Attach a navigation receipt to its original, owner-scoped daily turn, never a fake user message.
fn daily_proposal_operation_id(owner:&str,turn_id:i64,trial:bool)->String {
    let intent=if trial {"DAILY_TRIAL"} else {"DAILY_STORAGE"};
    let canonical=format!(r#"{{"intent":"{intent}","owner":{},"turnId":{turn_id}}}"#,json!(owner));
    let digest=crate::portable::digest(canonical.as_bytes());
    format!("{}-{}-4{}-8{}-{}",&digest[..8],&digest[8..12],&digest[13..16],&digest[17..20],&digest[20..32])
}
fn attach_daily_proposal_receipt(db:&Connection,owner:&str,turn_id:i64,project_id:&str,proposal_id:&str,name:&str,trial:bool)->Result<Value,String>{
    if name.trim().is_empty()||name.contains('\0')||name.chars().count()>200 {
        return Err("HOME_CONVERSATION_MESSAGE_INVALID".into());
    }
    working_draft::require_active_project(db,project_id)?;
    let tx=db.unchecked_transaction().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
    let raw:Option<String>=tx.query_row(
        "SELECT a.response FROM home_ai_answer a JOIN home_conversation_turn t ON t.turn_id=a.turn_id
         WHERE t.owner_key=?1 AND t.turn_id=?2",params![owner,turn_id],|r|r.get(0))
        .optional().map_err(|_|"HOME_CONVERSATION_READ_FAILED")?;
    let Some(mut answer)=raw.and_then(|value|serde_json::from_str::<Value>(&value).ok())else{
        return Err("AI_STALE_TURN".into());
    };
    let receipt=json!({"projectId":project_id,"proposalId":proposal_id,"name":name});
    let key=if trial {"dailyTrialReceipt"} else {"dailyStorageReceipt"};
    if let Some(previous)=answer.get(key) {
        return if previous==&receipt{Ok(answer)}else{Err("AI_STALE_TURN".into())};
    }
    let pending=if trial {answer["dailyTrialPending"]==true}
        else {answer.get("dailyStorageRequest").is_some_and(Value::is_string)};
    if answer["kind"]!="LOCAL_WORKFLOW"||!pending{
        return Err("AI_STALE_TURN".into());
    }
    // Same canonical key as the desktop's idempotent creation request.
    let operation_id=daily_proposal_operation_id(owner,turn_id,trial);
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM project_proposal p JOIN project j ON p.project_id=j.project_id WHERE p.project_id=?1 AND p.proposal_id=?2 AND p.basis='INVESTOR' AND j.load_initialization_operation_id=?3)",
        params![project_id,proposal_id,operation_id],|r|r.get(0)).map_err(|_|"HOME_CONVERSATION_READ_FAILED")?;
    if !exists{return Err("PROJECT_PROPOSAL_NOT_FOUND".into());}
    answer[key]=receipt;
    if trial {
        if let Some(answer)=answer.as_object_mut(){answer.remove("dailyTrialPending");}
    }
    answer["text"]="已保存初测方案。未提供实测负荷时，结果以系统模拟的负荷及方案所列假设为准。".into();
    project_modification::complete_area(&tx,owner,turn_id,project_id,proposal_id)?;
    tx.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",params![answer.to_string(),turn_id])
        .map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
    tx.commit().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
    Ok(answer)
}

#[cfg(test)]
#[test]
fn daily_storage_receipt_stays_on_its_original_turn_and_creation() {
    let db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY); CREATE TABLE project(project_id TEXT PRIMARY KEY, load_initialization_operation_id TEXT);
        CREATE TABLE project_removal(project_id TEXT);
        CREATE TABLE project_proposal(project_id TEXT, proposal_id TEXT, basis TEXT);").unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
    let answer=json!({"kind":"LOCAL_WORKFLOW","text":"正在准备","citations":[],"dailyStorageRequest":"做储能项目"});
    let turns=append(&db,"owner","月用电20万，广东中山，做储能项目",Some(answer)).unwrap();
    let id=turns[0].id;
    let operation=daily_proposal_operation_id("owner",id,false);
    db.execute("INSERT INTO project VALUES('one',?1),('two','other')",[operation]).unwrap();
    db.execute_batch("INSERT INTO project_proposal VALUES('one','first','INVESTOR'),('two','other','INVESTOR');").unwrap();
    assert!(attach_daily_proposal_receipt(&db,"different-owner",id,"one","first","测试",false).is_err());
    assert!(attach_daily_proposal_receipt(&db,"owner",id,"two","other","测试",false).is_err());
    let verified=attach_daily_proposal_receipt(&db,"owner",id,"one","first","测试",false).unwrap();
    assert_eq!(attach_daily_proposal_receipt(&db,"owner",id,"one","first","测试",false).unwrap(),verified);
    assert!(attach_daily_proposal_receipt(&db,"owner",id,"two","other","测试",false).is_err());
    let reloaded=read(&db,"owner").unwrap();
    assert_eq!(reloaded.len(),1);
    assert_eq!(reloaded[0].assistant.as_ref().unwrap(),&verified);
}

#[cfg(test)]
#[test]
fn trial_receipt_only_attaches_to_the_typed_owner_turn_and_bound_saved_plan() {
    let db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY); CREATE TABLE project(project_id TEXT PRIMARY KEY, load_initialization_operation_id TEXT);
        CREATE TABLE project_removal(project_id TEXT);
        CREATE TABLE project_proposal(project_id TEXT, proposal_id TEXT, basis TEXT);").unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
    let pending=json!({"kind":"LOCAL_WORKFLOW","text":"已收到资料","citations":[],"dailyTrialPending":true});
    let turns=append(&db,"owner","给我做光储方案",Some(pending)).unwrap();
    let turn=turns[0].id;
    let legacy=append(&db,"owner","之前的方案",Some(json!({"kind":"LOCAL_WORKFLOW","text":"已匹配项目地区，正在准备测算。","citations":[]}))).unwrap()[1].id;
    let key=daily_proposal_operation_id("owner",turn,true);
    db.execute("INSERT INTO project VALUES('target',?1),('other','other-op')",[key]).unwrap();
    db.execute_batch("INSERT INTO project_proposal VALUES('target','saved','INVESTOR'),('target','market','MARKET'),('other','foreign','INVESTOR');").unwrap();
    for (owner,id,project,proposal,trial) in [
      ("different",turn,"target","saved",true),("owner",legacy,"target","saved",true),
      ("owner",turn,"other","foreign",true),("owner",turn,"target","market",true),
      ("owner",turn,"target","saved",false),
    ] {
      assert!(attach_daily_proposal_receipt(&db,owner,id,project,proposal,"方案",trial).is_err());
    }
    let answer=attach_daily_proposal_receipt(&db,"owner",turn,"target","saved","方案",true).unwrap();
    assert_eq!(answer["dailyTrialReceipt"]["proposalId"],"saved");
    assert!(answer.get("dailyTrialPending").is_none());
    assert_eq!(answer,attach_daily_proposal_receipt(&db,"owner",turn,"target","saved","方案",true).unwrap());
    let restored=read(&db,"owner").unwrap();
    assert_eq!(restored.len(),2);
    assert_eq!(restored[0].assistant.as_ref().unwrap(),&answer);
    assert!(restored[1].assistant.as_ref().unwrap().get("dailyTrialReceipt").is_none());
}

#[tauri::command]
pub async fn acknowledge_intake_modification(app:tauri::AppHandle,account_epoch:u64,turn_id:i64)->Result<Value,String>{
    product_account::command(app,move |app,path|{
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|project_modification::acknowledge(&db,owner,turn_id))
    }).await
}

#[tauri::command]
pub async fn stage_project_result_receipt(app:tauri::AppHandle,account_epoch:u64,project_id:String,turn_id:i64,target:Value)->Result<Value,String>{
    product_account::command(app,move |app,path|{
        authorize_project(&app,Some(&project_id))?;
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|project_result::stage(&db,owner,&project_id,turn_id,&target))
    }).await
}

#[tauri::command]
pub async fn save_project_result_receipt(app:tauri::AppHandle,account_epoch:u64,project_id:String,turn_id:i64,receipt:Value)->Result<Value,String>{
    product_account::command(app,move |app,path|{
        authorize_project(&app,Some(&project_id))?;
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|project_result::attach(&db,owner,&project_id,turn_id,&receipt))
    }).await
}

#[tauri::command]
pub async fn save_daily_storage_receipt(app:tauri::AppHandle,account_epoch:u64,turn_id:i64,project_id:String,proposal_id:String,name:String,trial:Option<bool>)->Result<Value,String>{
    product_account::command(app,move |app,path|{
        authorize_project(&app,Some(&project_id))?;
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|
            attach_daily_proposal_receipt(&db,owner,turn_id,&project_id,&proposal_id,&name,trial==Some(true)))
    }).await
}

#[tauri::command]
pub async fn ask_home_ai(app:tauri::AppHandle, account_epoch:u64, turn_id:i64, project_id:Option<String>, rule_version:Option<u64>, question_only:Option<bool>, storage_assessment:Option<bool>, answer_detail:Option<String>) -> Result<Value,String> {
    if ANSWERING.swap(true,Ordering::AcqRel){return Err("AI_BUSY".into());}
    let _slot=AnswerSlot;
    let access=app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let lease=access.ai_lease()?;
    let project = project_id.clone();
    let turns=product_account::command(app.clone(),move |app,path|{
        authorize_project(&app, project.as_deref())?;
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|{
            let key = conversation_key(&db, owner, project.as_deref())?;
            let turns=read(&db,&key).map_err(|_|"HOME_CONVERSATION_READ_FAILED")?;
            if !turns.last().is_some_and(|turn|turn.id==turn_id&&turn.assistant.is_none()){
                return Err("AI_STALE_TURN".into());
            }
            db.execute("INSERT INTO home_ai_answer(turn_id,response) VALUES(?1,NULL) ON CONFLICT(turn_id) DO NOTHING",[turn_id])
                .map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
            Ok(turns)
        })
    }).await?;
    let turn=turns.last().filter(|turn|turn.id==turn_id).ok_or("AI_STALE_TURN")?;
    // A standalone system tutorial question needs its own published source, not prior turns.
    let context = if question_only == Some(true) { &[] } else { &turns[..turns.len()-1] };
    let related=context.last().filter(|turn|needs_knowledge(turn)).map(|turn|&turn.message);
    let mut message=json!({"message":turn.message,"history":request_history(context, &turn.message),"relatedQuestion":related});
    if let Some(version)=rule_version{message["ruleVersion"]=version.into();}
    if storage_assessment == Some(true) && project_id.is_none(){message["task"]=json!("STORAGE_ASSESSMENT");}
    else if let Some(detail) = answer_detail {
        if !matches!(detail.as_str(), "CONCISE" | "DETAILED") { return Err("AI_ANSWER_DETAIL_INVALID".into()); }
        message["answerDetail"] = json!(detail);
    }
    if app.state::<Arc<AccountAccess>>().epoch()?!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
    let token=app.state::<Arc<AccountAccess>>().consumption_token(account_epoch)?;
    let mut response=access.metered_ai_request(lease,"chat",Some(message),None,token).await?;
    let source_points_low=response.as_object_mut().and_then(|answer|answer.remove("sourcePointsLow"));
    drop(access);
    product_account::command(app,move |app,path| {
        authorize_project(&app, project_id.as_deref())?;
        let db=working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner| {
            let key = conversation_key(&db, owner, project_id.as_deref())?;
            let encoded=stored_reply(&key,turn_id,&response)?;
            let changed=db.execute(
                "UPDATE home_ai_answer SET response=?2
                 WHERE response IS NULL AND turn_id=?3
                   AND turn_id=(SELECT MAX(turn_id) FROM home_conversation_turn WHERE owner_key=?1)",
                params![key,encoded,turn_id],
            ).map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
            if changed!=1{return Err("AI_STALE_TURN".into());}
            if let Some(low)=source_points_low {response["sourcePointsLow"]=low;}
            Ok(response)
        })
    }).await
}

#[test]
fn archive_plan_receipt_is_owner_scoped_and_replay_safe() {
    let db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
    db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
    let response=json!({"kind":"LOCAL_WORKFLOW","text":"已保存","citations":[],"archivePlanReceipt":{"projectId":"pilot-one"}});
    let first=append(&db,"owner","做光储项目",Some(response.clone())).unwrap();
    let again=append(&db,"owner","做光储项目",Some(response)).unwrap();
    assert_eq!(again.len(),1);
    assert_eq!(first[0].id,again[0].id);
    assert_eq!(again[0].assistant.as_ref().unwrap()["archivePlanReceipt"]["projectId"],"pilot-one");
    assert!(read(&db,"different-owner").unwrap().is_empty());
}

// Pilot classification only: no attachments, parsed identifiers, historical turns or local write tools.
// This is a read-only interpretation. A model reply never carries an operation,
// account, project identifier or parameter-write capability.
async fn verify_intent_scope(
    app: &tauri::AppHandle, epoch: u64, project: Option<String>,
) -> Result<(), String> {
    product_account::command(app.clone(), move |app, path| {
        authorize_project(&app, project.as_deref())?;
        let db = working_draft::open_initialized_database(&path)?;
        app.state::<Arc<AccountAccess>>().with_owner(&db, epoch, |owner| {
            conversation_key(&db, owner, project.as_deref()).map(|_| ())
        })
    }).await
}

fn intent_payload(message: &str, source: &str, in_project: bool) -> Result<Value, String> {
    if !matches!(source, "DAILY" | "ATTACHMENT" | "PROJECT")
        || in_project != (source == "PROJECT")
        || message.trim().is_empty() || message.contains('\0')
        || message.chars().count() > MAX_MESSAGE_LENGTH {
        return Err("AI_INTENT_INPUT_INVALID".into());
    }
    Ok(json!({"task":"YHC_INTENT_V1", "source":source, "message":message}))
}

fn interpret_response(response: &Value, source: &str) -> Result<Value,String> {
    let candidate = &response["intent"];
    if response["kind"] != "ANSWER" || candidate["version"] != "YHC_INTENT_V1"
        || candidate["source"] != source || candidate.get("action") != Some(&Value::Null)
        || !candidate["fields"].is_array() || !candidate["conflicts"].is_array()
        || !candidate["missing"].is_array() || !candidate["supported"].is_boolean()
        || !matches!(candidate["goal"].as_str(),Some("CREATE"|"PROPOSAL"|"EDIT"|"EXPORT_INPUTS"|
            "KNOWLEDGE"|"READ_ONLY"|"CHAT"|"UNRESOLVED")) {
        return Err("AI_PROVIDER_RESPONSE_INVALID".into());
    }
    Ok(candidate.clone())
}

#[tauri::command]
pub async fn interpret_assistant_input(
    app: tauri::AppHandle, account_epoch: u64, project_id: Option<String>,
    source: String, message: String,
) -> Result<Value, String> {
    let payload = intent_payload(&message, &source, project_id.is_some())?;
    if ANSWERING.swap(true, Ordering::AcqRel) { return Err("AI_BUSY".into()); }
    let _slot = AnswerSlot;
    verify_intent_scope(&app, account_epoch, project_id.clone()).await?;
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let token = app.state::<Arc<AccountAccess>>().consumption_token(account_epoch)?;
    let reply = access.metered_ai_request(access.ai_lease()?, "chat", Some(payload), None, token).await?;
    verify_intent_scope(&app, account_epoch, project_id).await?;
    interpret_response(&reply, &source)
}

#[test]
fn semantic_candidates_are_read_only_and_context_bound() {
    assert!(intent_payload("建个项目", "WEB", false).is_err());
    assert!(intent_payload("改参数", "PROJECT", false).is_err());
    assert!(intent_payload("新项目", "DAILY", true).is_err());
    assert!(interpret_response(&json!({"kind":"ANSWER"}), "DAILY").is_err());
    let mut reply=json!({"kind":"ANSWER","intent":{"version":"YHC_INTENT_V1","goal":"CREATE",
        "action":null,"source":"DAILY","fields":[],"missing":[],"conflicts":[],"supported":true}});
    assert!(interpret_response(&reply, "DAILY").is_ok());
    assert!(interpret_response(&reply, "PROJECT").is_err());
    reply["intent"]["action"]=json!("CREATE");
    assert!(interpret_response(&reply, "DAILY").is_err());
}

fn archive_plan_request(objective: &str) -> Result<Value, String> {
    if objective.trim().is_empty() || objective.contains('\0') || objective.chars().count() > 460 {
        return Err("AI_INTENT_INPUT_INVALID".into());
    }
    Ok(json!({"task":"ARCHIVE_PLAN_INTENT","message":objective}))
}

fn material_intent_from_response(response: &Value) -> Result<String, String> {
    if response["kind"] != "ANSWER" { return Err("AI_PROVIDER_RESPONSE_INVALID".into()); }
    match response["archivePlanIntent"].as_str() {
        Some(text @ ("PRELIMINARY" | "MEASURED_ONLY" | "READ_ONLY" | "OUTSIDE_PILOT")) => Ok(text.into()),
        _ => Err("AI_PROVIDER_RESPONSE_INVALID".into()),
    }
}

#[tauri::command]
pub async fn classify_archive_plan(app: tauri::AppHandle, account_epoch: u64, objective: String) -> Result<String, String> {
    let request = archive_plan_request(&objective)?;
    if ANSWERING.swap(true, Ordering::AcqRel) { return Err("AI_BUSY".into()); }
    let _slot = AnswerSlot;
    let account = app.state::<Arc<AccountAccess>>();
    let token = account.consumption_token(account_epoch)?;
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let response = access.metered_ai_request(access.ai_lease()?, "chat", Some(request), None, token).await?;
    if account.epoch()? != account_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
    material_intent_from_response(&response)
}

#[test]
fn archive_plan_uses_only_objective_and_an_explicit_task() {
    assert_eq!(archive_plan_request("做光储项目").unwrap(),
        json!({"task":"ARCHIVE_PLAN_INTENT","message":"做光储项目"}));
    assert!(archive_plan_request("  ").is_err());
    assert!(archive_plan_request("a\0b").is_err());
    assert!(archive_plan_request(&"字".repeat(461)).is_err());
}

#[test]
fn material_intent_response_is_not_a_tool_or_free_text() {
    for intent in ["PRELIMINARY", "MEASURED_ONLY", "READ_ONLY", "OUTSIDE_PILOT"] {
        let reply = json!({"kind":"ANSWER", "text":"已识别本次资料处理意图。", "archivePlanIntent":intent});
        assert_eq!(material_intent_from_response(&reply).unwrap(), intent);
    }
    for response in [
        json!({"kind":"CREATE_PROJECT","archivePlanIntent":"PRELIMINARY"}),
        json!({"kind":"ANSWER","text":"PRELIMINARY"}),
        json!({"kind":"ANSWER","archivePlanIntent":"PRELIMINARY，立即运行"}),
        json!({"kind":"ANSWER","archivePlanIntent":" PRELIMINARY "}),
        json!({"kind":"ANSWER","archivePlanIntent":{"intent":"PRELIMINARY"}}),
    ] { assert!(material_intent_from_response(&response).is_err()); }
}

#[tauri::command]
pub async fn ask_official_proposal_ai(
    app: tauri::AppHandle, account_epoch: u64, project_id: String,
    models: Vec<String>, transformer_estimated: bool,
) -> Result<Value, String> {
    if models.is_empty() || models.len() > 5 || !models.iter().all(|model| {
        matches!(model.as_str(), "PV" | "STORAGE" | "WIND" | "CHARGING" | "DIESEL")
    }) {
        return Err("AI_PROPOSAL_CONTEXT_INVALID".into());
    }
    authorize_project(&app, Some(&project_id))?;
    if ANSWERING.swap(true, Ordering::AcqRel) { return Err("AI_BUSY".into()); }
    let _slot = AnswerSlot;
    let account = app.state::<Arc<AccountAccess>>();
    let token = account.consumption_token(account_epoch)?;
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let lease = access.ai_lease()?;
    let context = json!({"models": models, "transformerEstimated": transformer_estimated});
    let response = access.metered_ai_request(lease, "chat",
        Some(json!({"task": "PROPOSAL_COPY", "message": context.to_string()})), None, token).await?;
    if account.epoch()? != account_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
    authorize_project(&app, Some(&project_id))?;
    let copy = &response["proposalCopy"];
    let introduction = copy["introduction"].as_str()
        .filter(|text| response["kind"] == "ANSWER" && !text.trim().is_empty() && text.chars().count() <= 140
            && !text.chars().any(|c| c.is_numeric() || matches!(c, '<' | '>' | '`')))
        .ok_or("AI_PROVIDER_RESPONSE_INVALID")?;
    let highlights = copy["highlights"].as_array().filter(|items| !items.is_empty() && items.len() <= 3
        && items.iter().all(|item| matches!(item.as_str(), Some("investment" | "operations" | "cooperation"))))
        .ok_or("AI_PROVIDER_RESPONSE_INVALID")?;
    Ok(json!({"introduction": introduction, "highlights": highlights}))
}

#[tauri::command]
pub async fn lookup_proposal_company(
    app: tauri::AppHandle,
    account_epoch: u64,
    project_id: String,
    company: String,
) -> Result<Value, String> {
    let company = company.trim();
    if company.is_empty() || company.chars().count() > 160 || company.chars().any(char::is_control) {
        return Err("AI_COMPANY_NAME_INVALID".into());
    }
    authorize_project(&app, Some(&project_id))?;
    if ANSWERING.swap(true, Ordering::AcqRel) {
        return Err("AI_BUSY".into());
    }
    let _slot = AnswerSlot;
    let account = app.state::<Arc<AccountAccess>>();
    let token = account.consumption_token(account_epoch)?;
    let access = app.try_state::<Arc<crate::loopback_access::LoopbackAccess>>().ok_or("AI_CHAT_DISABLED")?;
    let response = access.metered_ai_request(
        access.ai_lease()?, "chat",
        Some(json!({"task": "PROJECT_COMPANY_LOOKUP", "message": company})), None, token,
    ).await?;
    if account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    authorize_project(&app, Some(&project_id))?;
    let profile = &response["companyProfile"];
    if !matches!(profile["status"].as_str(), Some("MATCHED" | "AMBIGUOUS" | "NOT_FOUND")) {
        return Err("AI_PROVIDER_RESPONSE_INVALID".into());
    }
    Ok(profile.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsent_draft_is_private_and_clear_does_not_append_a_turn() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let a = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let b = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let text = "未发第一行\n第二行";
        let id = Some(a.project_id.as_str());
        assert!(conversation_draft(&db, "LOCAL", id, Some(text)).is_err());
        conversation_draft(&db, "owner-a", id, Some(text)).unwrap();
        assert_eq!(conversation_draft(&db, "owner-a", id, None).unwrap(), json!(text));
        assert_eq!(conversation_draft(&db, "owner-b", id, None).unwrap(), json!(""));
        assert_eq!(conversation_draft(&db, "owner-a", Some(&b.project_id), None).unwrap(), json!(""));
        assert_eq!(conversation_draft(&db, "owner-a", None, None).unwrap(), json!(""));
        assert!(read(&db, &conversation_key(&db, "owner-a", id).unwrap()).unwrap().is_empty());
        conversation_draft(&db, "owner-a", id, Some("")).unwrap();
        assert_eq!(conversation_draft(&db, "owner-a", id, None).unwrap(), json!(""));
    }

    #[test]
    fn tariff_navigation_is_bounded_inert_and_survives_owner_scoped_readback(){
        let card=json!({"kind":"PROXY","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"month":"2026-10","province":"广东省","provinceId":"gd","city":"东莞市","cityId":"dg","dimensions":{"billingMode":"两部制","voltageLevel":"1-10千伏"}});
        assert!(valid_tariff_detail(&card));
        for (key,value) in [("month",json!("2026-13")),("scopeType",json!("other")),("ownerOemId",json!("other")),("url",json!("javascript:bad")),("dimensions",json!({"writeProject":"x"})),("nodeId",json!("x".repeat(161)))]{
            let mut bad=card.clone();bad[key]=value;assert!(!valid_tariff_detail(&bad),"{key}");
        }
        let db=Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
        append(&db,"ACCOUNT:test","查询合成电价",Some(json!({"kind":"LOCAL_WORKFLOW","text":"合成资料","citations":[],"tariffDetail":card}))).unwrap();
        let saved=read(&db,"ACCOUNT:test").unwrap();assert_eq!(saved[0].assistant.as_ref().unwrap()["tariffDetail"],card);
        assert!(read(&db,"ACCOUNT:other").unwrap().is_empty());
    }

    #[test]
    fn confirmation_cards_are_inert_bounded_and_owner_scoped() {
        let card=json!({"id":"confirm-1","nodes":[{"tag":"section","children":[{"tag":"h2","children":["合成项目"]},{"tag":"p","children":["150000 kWh"]}]}]});
        assert!(valid_confirmation(&card));
        for bad in [json!({"id":"x","nodes":[{"tag":"script","children":[]}]}),json!({"id":"x","nodes":[{"tag":"p","href":"https://x","children":[]}]}),json!({"id":"x","nodes":[{"tag":"p","children":["x".repeat(40000)]}]})] {assert!(!valid_confirmation(&bad));}
        let db=Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
        let reply=json!({"kind":"LOCAL_WORKFLOW","text":"已确认以下信息。","citations":[],"confirmationCard":card});
        append(&db,"PROJECT:a:A","确认项目资料",Some(reply.clone())).unwrap();
        let turns=append(&db,"PROJECT:a:A","确认项目资料",Some(reply.clone())).unwrap();
        assert_eq!(turns.len(),1);assert_eq!(turns[0].assistant.as_ref().unwrap()["confirmationCard"],reply["confirmationCard"]);
        assert!(read(&db,"PROJECT:a:B").unwrap().is_empty());assert!(read(&db,"PROJECT:b:A").unwrap().is_empty());
        let mut conflict=reply.clone();conflict["confirmationCard"]["nodes"][0]["children"][0]["children"][0]="changed".into();
        assert!(append(&db,"PROJECT:a:A","确认项目资料",Some(conflict)).is_err());
        assert!(!serde_json::to_string(&request_history(&turns,"项目")).unwrap().contains("150000"));
    }

    #[test]
    fn withdrawn_related_article_does_not_remove_the_still_authorized_answer() {
        let source=json!({"articleId":"a","version":1,"excerptId":"root"});
        let withdrawn=json!({"articleId":"b","version":1,"excerptId":"other"});
        let mut turns=[Turn{id:1,message:"问题".into(),pending:false,assistant:Some(json!({
            "kind":"KNOWLEDGE","references":[source.clone()],"relatedQuestions":["本文详情？","另一篇的内容？"],
            "relatedReferences":[{"question":"另一篇的内容？","reference":withdrawn}],
        }))}];
        apply_authorized_references(&mut turns,&[source]);
        assert_eq!(turns[0].assistant.as_ref().unwrap()["relatedQuestions"],json!(["本文详情？"]));
        apply_authorized_references(&mut turns,&[]);
        assert!(turns[0].assistant.is_none());
    }

    #[test]
    fn keeps_earlier_turns_per_owner_and_protects_saved_conversations_on_rollback() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();
        let up = include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql");
        let down = include_str!("../../../../database/sqlite/migrations/000041_home_conversation.down.sql");
        db.execute_batch(up).unwrap();
        db.execute_batch(down).unwrap();
        db.execute_batch(up).unwrap();
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();

        append(&db, "account-a", "private turn", None).unwrap();
        for n in 1..=51 {
            append(&db, "LOCAL", &format!("turn {n}"), None).unwrap();
        }

        let turns = read(&db, "LOCAL").unwrap();
        assert_eq!(turns.len(), 51);
        assert_eq!(turns[0].message, "turn 1");
        assert_eq!(turns[50].message, "turn 51");
        assert_eq!(read(&db, "account-a").unwrap()[0].message, "private turn");
        assert!(read(&db, "account-b").unwrap().is_empty());
        let count: i64 = db.query_row("SELECT COUNT(*) FROM home_conversation_turn", [], |row| row.get(0)).unwrap();
        assert_eq!(count, 52);
        assert!(db.execute_batch(down).unwrap_err().to_string().contains("HOME_CONVERSATION_NOT_EMPTY"));
        assert_eq!(read(&db, "LOCAL").unwrap().len(), 51);
    }

    #[test]
    fn recent_window_recovers_matching_old_context_and_excludes_local_results() {
        let mut turns = vec![Turn{id:1,message:"确认北门消防通道保留五米".into(),pending:false,assistant:None}];
        for id in 2..=112 {
            turns.push(Turn{id,message:"无关内容".repeat(500),pending:false,assistant:Some(json!({
                "kind":"LOCAL_WORKFLOW","text":"local_project_measurement"
            }))});
        }
        let history = request_history(&turns, "北门消防通道之前决定多少");
        assert_eq!(history[0]["question"], "确认北门消防通道保留五米");
        assert!(history.iter().all(|turn| turn["answer"].is_null()));
        assert!(serde_json::to_vec(&history).unwrap().len() < HISTORY_TRANSPORT_BYTES);
    }

    #[test]
    fn keeps_project_turns_separate_from_general_and_rejects_removed_projects() {
        let mut db = Connection::open_in_memory().unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let a = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let b = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let general = conversation_key(&db, "LOCAL", None).unwrap();
        let project_a = conversation_key(&db, "LOCAL", Some(&a.project_id)).unwrap();
        let project_b = conversation_key(&db, "LOCAL", Some(&b.project_id)).unwrap();
        let other_owner = conversation_key(&db, "account-b", Some(&a.project_id)).unwrap();
        assert!(read(&db, &other_owner).unwrap().is_empty());
        for (key, prefix) in [(&general,"general"), (&project_a,"project a"), (&project_b,"project b"), (&other_owner,"other account")] {
            for n in 1..=51 {
                let card=(n==51&&key==&project_a).then(||json!({"page":"BASICS","label":"项目资料","status":"已保存","rows":[["变压器","100 kVA"]]}));
                let related=card.as_ref().map(|_|vec!["本项目在哪里？".to_owned()]);
                let version=card.as_ref().map(|_|4);
                append(&db,key,&format!("{prefix} {n}"),local_response(Some(prefix.to_owned()),card,related,version)).unwrap();
            }
        }
        for (key, prefix) in [(&general,"general"), (&project_a,"project a"), (&project_b,"project b"), (&other_owner,"other account")] {
            let turns = read(&db, key).unwrap();
            assert_eq!(turns.len(),51);
            assert_eq!(turns[0].message,format!("{prefix} 1"));
            assert_eq!(turns[50].message,format!("{prefix} 51"));
            assert_eq!(turns[50].assistant.as_ref().unwrap()["text"],prefix);
            assert_eq!(turns[50].assistant.as_ref().unwrap().get("projectCard").is_some(),key==&project_a);
            if key==&project_a {
                let answer=turns[50].assistant.as_ref().unwrap();
                assert_eq!(answer["ruleVersion"],4);
                assert_eq!(answer["relatedQuestions"],json!(["本项目在哪里？"]));
            }
        }
        assert!(conversation_key(&db, "LOCAL", Some("missing")).is_err());
        db.execute("INSERT INTO project_removal(project_id, removed_at) VALUES(?1, '2026-11-09T00:00:00Z')", [&a.project_id]).unwrap();
        assert!(conversation_key(&db, "LOCAL", Some(&a.project_id)).is_err());
    }
}
