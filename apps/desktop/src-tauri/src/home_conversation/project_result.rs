//! Owner-scoped navigation/UI receipts for immutable saved calculations.
//! No calculations, proposal adoption, draft changes, or HTML are written here.
use rusqlite::{params,Connection,OptionalExtension};
use serde_json::{json,Value};
const INVALID:&str="HOME_PROJECT_RESULT_INVALID";
fn text(v:&Value,max:usize)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&!s.contains('\0')&&s.chars().count()<=max)}
fn id(v:&Value)->bool{v.as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok())}
fn scope(db:&Connection,root:&str,workspace:&str)->Result<(),String>{
 crate::working_draft::require_active_project(db,root)?;
 crate::working_draft::require_active_project(db,workspace)?;
 if root==workspace{return Ok(());}
 let found:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM project_meter_scope WHERE root_project_id=?1 AND workspace_id=?2)",params![root,workspace],|r|r.get(0)).map_err(|_|INVALID)?;
 if found{Ok(())}else{Err(INVALID.into())}
}
pub(super) fn mark_pending(db:&Connection,root:&str,answer:&mut Value,request:&Value)->Result<(),String>{
 let valid=request.as_object().is_some_and(|o|(o.len()==2||o.len()==3)&&o.keys().all(|k|matches!(k.as_str(),"workspaceId"|"baseRevision"|"parameterKey")))&&(!request.as_object().is_some_and(|o|o.contains_key("parameterKey"))||request["parameterKey"].as_str().is_some_and(super::project_modification::supported))&&id(&request["workspaceId"])&&request["baseRevision"].as_i64().is_some_and(|r|r>0);
 if !valid||answer["kind"]!="LOCAL_WORKFLOW"{return Err(INVALID.into());}
 let workspace=request["workspaceId"].as_str().ok_or(INVALID)?;scope(db,root,workspace)?;
 let revision:Option<i64>=db.query_row("SELECT revision FROM project_working_draft WHERE project_id=?1",[workspace],|r|r.get(0)).optional().map_err(|_|INVALID)?;
 if revision!=request["baseRevision"].as_i64(){return Err("AI_STALE_TURN".into());}
 answer["projectResultPending"]=request.clone();Ok(())
}
fn valid_receipt(value:&Value)->bool{
 let Some(o)=value.as_object()else{return false;};
 let numeric=|v:&Value|v.is_null()||v.as_str().is_some_and(|s|s.len()<=128&&!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit()||b==b'.')&&s.parse::<f64>().is_ok_and(|n|n.is_finite()&&n>=0.));
 o.keys().all(|k|matches!(k.as_str(),"projectId"|"workspaceId"|"projectVersionId"|"proposalId"|"archiveSha256"|"draftRevision"|"rows"|"detail"|"installations"|"storageMetrics"|"changedParameter"))&&
 ["projectId","workspaceId","projectVersionId","proposalId"].iter().all(|key|id(&value[key]))&&
 value["archiveSha256"].as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit()))&&
 value["draftRevision"].as_i64().is_some_and(|r|r>0)&&
 (!o.contains_key("changedParameter")||value["changedParameter"].as_str().is_some_and(super::project_modification::supported))&&
 value["rows"].as_array().is_some_and(|rows|rows.len()<=20&&rows.iter().all(|row|row.as_array().is_some_and(|cells|cells.len()==2&&text(&cells[0],180)&&text(&cells[1],1000))))&&
 (!o.contains_key("detail")||text(&value["detail"],200))&&(!o.contains_key("storageMetrics")||value["storageMetrics"].is_boolean())&&
 (!o.contains_key("installations")||value["installations"].as_array().is_some_and(|rows|{
  let mut models=std::collections::BTreeSet::new();rows.len()<=2&&rows.iter().all(|r|r.as_object().is_some_and(|o|o.len()==4)&&
   matches!(r["model"].as_str(),Some("PV"|"STORAGE"))&&models.insert(r["model"].as_str().unwrap_or_default())&&
   ["capacityKw","capacityKwh","unitInvestment"].iter().all(|k|r.get(k).is_some_and(numeric)))
 }))
}
pub(super) fn saved_reference(db:&Connection,root:&str,receipt:&Value)->Result<(),String>{
 if !valid_receipt(receipt)||receipt["projectId"]!=root{return Err(INVALID.into());}
 let workspace=receipt["workspaceId"].as_str().ok_or(INVALID)?;scope(db,root,workspace)?;
 let found:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM project_proposal p JOIN project_version v ON v.project_version_id=p.project_version_id AND v.project_id=p.project_id JOIN project_coupling_archive a ON a.project_version_id=v.project_version_id WHERE p.project_id=?1 AND p.proposal_id=?2 AND p.project_version_id=?3 AND p.archive_sha256=?4 AND a.payload_sha256=p.archive_sha256 AND p.draft_revision=?5 AND p.basis='INVESTOR')",
  params![workspace,receipt["proposalId"].as_str(),receipt["projectVersionId"].as_str(),receipt["archiveSha256"].as_str(),receipt["draftRevision"].as_i64()],|r|r.get(0)).map_err(|_|INVALID)?;
 if found{Ok(())}else{Err("PROJECT_PROPOSAL_NOT_FOUND".into())}
}
// Persist the exact run target before proposal adoption. A late receipt write can
// then be recovered by exact identities, including after a process termination.
pub(super) fn stage(db:&Connection,owner:&str,root:&str,turn:i64,target:&Value)->Result<Value,String>{
 let mut check=target.clone();check["proposalId"]="00000000-0000-4000-8000-000000000000".into();
 if target.get("proposalId").is_some()||!valid_receipt(&check)||target["projectId"]!=root{return Err(INVALID.into());}
 let workspace=target["workspaceId"].as_str().ok_or(INVALID)?;scope(db,root,workspace)?;
 let key=super::conversation_key(db,owner,Some(root))?;
 let tx=db.unchecked_transaction().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
 let raw:Option<String>=tx.query_row("SELECT a.response FROM home_ai_answer a JOIN home_conversation_turn t ON t.turn_id=a.turn_id WHERE t.owner_key=?1 AND t.turn_id=?2",params![key,turn],|r|r.get(0)).optional().map_err(|_|INVALID)?.flatten();
 let mut answer=raw.and_then(|s|serde_json::from_str::<Value>(&s).ok()).ok_or("AI_STALE_TURN")?;
 if let Some(previous)=answer.get("projectResultTarget"){return if previous==target{Ok(answer)}else{Err("AI_STALE_TURN".into())};}
 let pending=&answer["projectResultPending"];
 if pending["parameterKey"]!=target["changedParameter"]||answer["kind"]!="LOCAL_WORKFLOW"||pending["workspaceId"]!=target["workspaceId"]||pending["baseRevision"].as_i64().is_none_or(|base|target["draftRevision"].as_i64().is_none_or(|r|r<=base)){return Err("AI_STALE_TURN".into());}
 let (raw,hash,revision):(String,String,i64)=tx.query_row("SELECT a.payload_json,a.payload_sha256,d.revision FROM project_coupling_archive a JOIN project_version v USING(project_version_id) JOIN project_working_draft d ON d.project_id=v.project_id WHERE v.project_id=?1 AND v.project_version_id=?2",params![workspace,target["projectVersionId"].as_str()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|_|INVALID)?;
 if target["archiveSha256"]!=hash||crate::portable::digest(raw.as_bytes())!=hash||target["draftRevision"]!=revision{return Err(INVALID.into());}
 let archive=crate::project_payload_store::decode(&tx,&raw)?;
 if archive["projectId"]!=workspace||archive["projectVersionId"]!=target["projectVersionId"]||archive["draftRevision"]!=revision{return Err(INVALID.into());}
 answer["projectResultTarget"]=target.clone();
 tx.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",params![answer.to_string(),turn]).map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
 tx.commit().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;Ok(answer)
}
fn recovered(db:&Connection,root:&str,target:&Value)->Option<Value>{
 let mut q=db.prepare("SELECT proposal_id FROM project_proposal WHERE project_id=?1 AND project_version_id=?2 AND archive_sha256=?3 AND draft_revision=?4 AND basis='INVESTOR'").ok()?;
 let ids=q.query_map(params![target["workspaceId"].as_str(),target["projectVersionId"].as_str(),target["archiveSha256"].as_str(),target["draftRevision"].as_i64()],|r|r.get::<_,String>(0)).ok()?.collect::<rusqlite::Result<Vec<_>>>().ok()?;
 if ids.len()!=1{return None;}
 let mut receipt=target.clone();receipt["proposalId"]=ids[0].clone().into();
 saved_reference(db,root,&receipt).ok()?;Some(receipt)
}
pub(super) fn attach(db:&Connection,owner:&str,root:&str,turn:i64,receipt:&Value)->Result<Value,String>{
 let key=super::conversation_key(db,owner,Some(root))?;
 let tx=db.unchecked_transaction().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
 saved_reference(&tx,root,receipt)?;
 let raw:Option<String>=tx.query_row("SELECT a.response FROM home_ai_answer a JOIN home_conversation_turn t ON t.turn_id=a.turn_id WHERE t.owner_key=?1 AND t.turn_id=?2",params![key,turn],|r|r.get(0)).optional().map_err(|_|INVALID)?.flatten();
 let mut answer=raw.and_then(|s|serde_json::from_str::<Value>(&s).ok()).ok_or("AI_STALE_TURN")?;
 if let Some(previous)=answer.get("projectResultReceipt"){
  return if previous==receipt{Ok(answer)}else{Err("AI_STALE_TURN".into())};
 }
 if let Some(target)=answer.get("projectResultTarget"){
  let mut expected=receipt.clone();expected.as_object_mut().ok_or(INVALID)?.remove("proposalId");
  if target!=&expected{return Err("AI_STALE_TURN".into());}
 }
 let request=&answer["projectResultPending"];
 if answer["kind"]!="LOCAL_WORKFLOW"||request["parameterKey"]!=receipt["changedParameter"]||request["workspaceId"]!=receipt["workspaceId"]||
  request["baseRevision"].as_i64().is_none_or(|base|receipt["draftRevision"].as_i64().is_none_or(|r|r<=base)) {return Err("AI_STALE_TURN".into());}
 // An exact version belongs to one originating turn; retries cannot rebind it.
 let used:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM home_ai_answer a JOIN home_conversation_turn t ON t.turn_id=a.turn_id WHERE t.owner_key=?1 AND t.turn_id<>?2 AND CASE WHEN json_valid(a.response) THEN json_extract(a.response,'$.projectResultReceipt.projectVersionId') END=?3)",params![key,turn,receipt["projectVersionId"].as_str()],|r|r.get(0)).map_err(|_|INVALID)?;
 if used{return Err("AI_STALE_TURN".into());}
 answer["projectResultReceipt"]=receipt.clone();super::project_modification::result_link(&mut answer);answer.as_object_mut().ok_or(INVALID)?.remove("projectResultPending");
 tx.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",params![answer.to_string(),turn]).map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;
 tx.commit().map_err(|_|"HOME_CONVERSATION_SAVE_FAILED")?;Ok(answer)
}
pub(super) fn filter_unavailable(db:&Connection,key:&str,answer:&mut Value){
 if answer.get("projectResultReceipt").is_none(){
  if let Some(target)=answer.get("projectResultTarget"){
   if let Some(root)=target["projectId"].as_str().filter(|root|key.starts_with("PROJECT:")&&key.ends_with(&format!(":{root}"))){
    if let Some(receipt)=recovered(db,root,target){answer["projectResultReceipt"]=receipt;}
   }
  }
 }
 let Some(receipt)=answer.get("projectResultReceipt")else{return;};
 let valid=receipt["projectId"].as_str().is_some_and(|root|key.ends_with(&format!(":{root}"))&&key.starts_with("PROJECT:")&&saved_reference(db,root,receipt).is_ok());
 if valid{super::project_modification::result_link(answer);}else{if let Some(o)=answer.as_object_mut(){o.remove("projectResultReceipt");}answer["text"]=json!("这条历史记录的方案链接不可用。可在项目方案中查看已保存方案。");}
}

#[cfg(test)]
mod tests{
 use super::*;
 const ROOT:&str="10000000-0000-4000-8000-000000000001";
 const METER:&str="10000000-0000-4000-8000-000000000002";
 const OTHER:&str="10000000-0000-4000-8000-000000000003";
 fn schema(db:&Connection){
  db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);CREATE TABLE project(project_id TEXT PRIMARY KEY);CREATE TABLE project_removal(project_id TEXT);CREATE TABLE project_working_draft(project_id TEXT PRIMARY KEY,revision INTEGER);CREATE TABLE project_meter_scope(root_project_id TEXT,workspace_id TEXT);CREATE TABLE project_version(project_version_id TEXT PRIMARY KEY,project_id TEXT);CREATE TABLE project_coupling_archive(project_version_id TEXT PRIMARY KEY,payload_sha256 TEXT,payload_json TEXT);CREATE TABLE project_proposal(project_id TEXT,proposal_id TEXT PRIMARY KEY,project_version_id TEXT,archive_sha256 TEXT,draft_revision INTEGER,basis TEXT);").unwrap();
  db.execute_batch(include_str!("../../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();
  db.execute_batch(include_str!("../../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();
  for id in [ROOT,METER,OTHER]{db.execute("INSERT INTO project VALUES(?1)",[id]).unwrap();db.execute("INSERT INTO project_working_draft VALUES(?1,4)",[id]).unwrap();}
  db.execute("INSERT INTO project_meter_scope VALUES(?1,?2)",params![ROOT,METER]).unwrap();
 }
 fn pending(db:&Connection,workspace:&str,base:i64)->i64{
  let mut answer=json!({"kind":"LOCAL_WORKFLOW","text":"只改指定参数","citations":[]});
  mark_pending(db,ROOT,&mut answer,&json!({"workspaceId":workspace,"baseRevision":base})).unwrap();
  let key=super::super::conversation_key(db,"owner",Some(ROOT)).unwrap();
  super::super::append(db,&key,"合成改参",Some(answer)).unwrap().last().unwrap().id
 }
 fn saved(db:&Connection,workspace:&str,revision:i64)->Value{
  let version=uuid::Uuid::new_v4().to_string();let proposal=uuid::Uuid::new_v4().to_string();let raw=json!({"projectId":workspace,"projectVersionId":version,"draftRevision":revision}).to_string();let hash=crate::portable::digest(raw.as_bytes());
  db.execute("INSERT INTO project_version VALUES(?1,?2)",params![version,workspace]).unwrap();
  db.execute("INSERT INTO project_coupling_archive VALUES(?1,?2,?3)",params![version,hash,raw]).unwrap();
  db.execute("INSERT INTO project_proposal VALUES(?1,?2,?3,?4,?5,'INVESTOR')",params![workspace,proposal,version,hash,revision]).unwrap();
  db.execute("UPDATE project_working_draft SET revision=?1 WHERE project_id=?2",params![revision,workspace]).unwrap();
  json!({"projectId":ROOT,"workspaceId":workspace,"projectVersionId":version,"proposalId":proposal,"archiveSha256":hash,"draftRevision":revision,"rows":[["项目净现值",format!("{} 元",revision*100)]],"installations":[{"model":"PV","capacityKw":"100","capacityKwh":null,"unitInvestment":"2.2"}]})
 }
 #[test]
 fn project_results_keep_three_original_turns_after_database_close_and_reopen(){
  let dir=tempfile::tempdir().unwrap();let file=dir.path().join("synthetic.sqlite3");let db=Connection::open(&file).unwrap();schema(&db);let mut expected=Vec::new();
  for n in 0..3{let turn=pending(&db,ROOT,4+n*2);let receipt=saved(&db,ROOT,6+n*2);let mut target=receipt.clone();target.as_object_mut().unwrap().remove("proposalId");stage(&db,"owner",ROOT,turn,&target).unwrap();let answer=attach(&db,"owner",ROOT,turn,&receipt).unwrap();let changes=db.total_changes();assert_eq!(attach(&db,"owner",ROOT,turn,&receipt).unwrap(),answer);assert_eq!(db.total_changes(),changes);expected.push((turn,receipt));}
  let changes=db.total_changes();drop(db);let db=Connection::open(&file).unwrap();let key=super::super::conversation_key(&db,"owner",Some(ROOT)).unwrap();
  let turns=super::super::read(&db,&key).unwrap();assert_eq!(turns.len(),3);
  for (turn,(id,receipt)) in turns.iter().zip(expected){assert_eq!(turn.id,id);assert_eq!(turn.assistant.as_ref().unwrap()["projectResultReceipt"],receipt);}
  assert_eq!(db.query_row("SELECT count(*) FROM project_version",[],|r|r.get::<_,i64>(0)).unwrap(),3);assert_eq!(db.query_row("SELECT count(*) FROM project_proposal",[],|r|r.get::<_,i64>(0)).unwrap(),3);assert_eq!(db.total_changes(),0);assert!(changes>0);
 }
 #[test]
 fn project_results_reject_other_owner_scope_old_turn_and_rebinding(){
  let db=Connection::open_in_memory().unwrap();schema(&db);let turn=pending(&db,METER,4);let receipt=saved(&db,METER,6);
  assert!(attach(&db,"other-owner",ROOT,turn,&receipt).is_err());let mut wrong=receipt.clone();wrong["workspaceId"]=OTHER.into();assert!(attach(&db,"owner",ROOT,turn,&wrong).is_err());
  let key=super::super::conversation_key(&db,"owner",Some(ROOT)).unwrap();let legacy=super::super::append(&db,&key,"没有绑定的旧消息",Some(json!({"kind":"LOCAL_WORKFLOW","text":"原文","citations":[]}))).unwrap().last().unwrap().id;
  assert!(attach(&db,"owner",ROOT,legacy,&receipt).is_err());attach(&db,"owner",ROOT,turn,&receipt).unwrap();let other=saved(&db,METER,8);assert!(attach(&db,"owner",ROOT,turn,&other).is_err());
  assert!(super::super::read(&db,&key).unwrap().last().unwrap().assistant.as_ref().unwrap().get("projectResultReceipt").is_none());
 }
 #[test]
 fn project_results_check_exact_archive_revision_and_allow_valid_zero_ui_values(){
  let db=Connection::open_in_memory().unwrap();schema(&db);let turn=pending(&db,ROOT,4);let mut receipt=saved(&db,ROOT,6);receipt["installations"][0]["capacityKw"]="0".into();
  for field in ["projectVersionId","proposalId","archiveSha256","draftRevision"]{let mut wrong=receipt.clone();wrong[field]=if field=="archiveSha256"{"b".repeat(64).into()}else if field=="draftRevision"{json!(7)}else{uuid::Uuid::new_v4().to_string().into()};assert!(attach(&db,"owner",ROOT,turn,&wrong).is_err(),"{field}");}
  attach(&db,"owner",ROOT,turn,&receipt).unwrap();db.execute("UPDATE project_coupling_archive SET payload_sha256=?1",["b".repeat(64)]).unwrap();let key=super::super::conversation_key(&db,"owner",Some(ROOT)).unwrap();let turns=super::super::read(&db,&key).unwrap();let answer=turns[0].assistant.as_ref().unwrap();assert!(answer.get("projectResultReceipt").is_none());assert!(answer["text"].as_str().unwrap().contains("链接不可用"));
 }
 #[test]
 fn project_results_pending_requires_current_scope_revision_and_plain_ui_data(){
  let db=Connection::open_in_memory().unwrap();schema(&db);let mut answer=json!({"kind":"LOCAL_WORKFLOW"});
  assert!(mark_pending(&db,ROOT,&mut answer,&json!({"workspaceId":OTHER,"baseRevision":4})).is_err());assert!(mark_pending(&db,ROOT,&mut answer,&json!({"workspaceId":ROOT,"baseRevision":3})).is_err());
  let turn=pending(&db,ROOT,4);let receipt=saved(&db,ROOT,6);for extra in ["h5Html","url","actions"]{let mut wrong=receipt.clone();wrong[extra]="not accepted".into();assert!(attach(&db,"owner",ROOT,turn,&wrong).is_err());}
 }
 #[test]
 fn exact_target_recovers_saved_proposal_if_final_receipt_write_was_interrupted(){
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("interrupted.sqlite3");let db=Connection::open(&path).unwrap();schema(&db);
  let turn=pending(&db,ROOT,4);let receipt=saved(&db,ROOT,6);let mut target=receipt.clone();target.as_object_mut().unwrap().remove("proposalId");
  stage(&db,"owner",ROOT,turn,&target).unwrap();drop(db);let db=Connection::open(&path).unwrap();let key=super::super::conversation_key(&db,"owner",Some(ROOT)).unwrap();
  assert_eq!(super::super::read(&db,&key).unwrap()[0].assistant.as_ref().unwrap()["projectResultReceipt"],receipt);assert_eq!(db.total_changes(),0);
  let mut wrong=target.clone();wrong["projectVersionId"]=uuid::Uuid::new_v4().to_string().into();assert!(stage(&db,"owner",ROOT,turn,&wrong).is_err());
  db.execute("INSERT INTO project_proposal SELECT project_id,?1,project_version_id,archive_sha256,draft_revision,basis FROM project_proposal",[uuid::Uuid::new_v4().to_string()]).unwrap();
  assert!(super::super::read(&db,&key).unwrap()[0].assistant.as_ref().unwrap().get("projectResultReceipt").is_none(),"ambiguous exact saved proposals do not guess");
 }

}
