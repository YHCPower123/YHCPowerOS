//! Read-only navigation to explicitly applied input fields. Never applies a change.
use rusqlite::{Connection,OptionalExtension,params};
use serde_json::{json,Value};
const BAD:&str="HOME_MODIFICATION_LINK_INVALID";
pub(super) fn supported(key:&str)->bool{matches!(key,"physical.PV.availableAreaM2"|"physical.PV.tiltDeg"|"evaluation.discountRate")}
fn decimal(v:&Value)->Option<String>{let s=v.as_str()?;if s.len()>80||s.is_empty(){return None;}let mut parts=s.split('.');let whole=parts.next()?;let fraction=parts.next().unwrap_or("");if parts.next().is_some()||whole.is_empty()||!whole.bytes().all(|b|b.is_ascii_digit())||!fraction.bytes().all(|b|b.is_ascii_digit()){return None;}let w=whole.trim_start_matches('0');let f=fraction.trim_end_matches('0');Some(format!("{}{}{}",if w.is_empty(){"0"}else{w},if f.is_empty(){""}else{"."},f))}
pub(super) fn mark_area(db:&Connection,owner:&str,answer:&mut Value,request:&Value)->Result<(),String>{
 if answer.get("confirmationCard").is_none()||request.as_object().is_none_or(|o|o.len()!=4)||request["parameterKey"]!="physical.PV.availableAreaM2"||request["originTurnId"].as_i64().is_none_or(|id|id<=0)||decimal(&request["before"]).is_none()||decimal(&request["after"]).is_none()||decimal(&request["before"])==decimal(&request["after"]){return Err(BAD.into());}
 let raw:Option<String>=db.query_row("SELECT a.response FROM home_ai_answer a JOIN home_conversation_turn t ON a.turn_id=t.turn_id WHERE t.owner_key=?1 AND t.turn_id=?2",params![owner,request["originTurnId"].as_i64()],|r|r.get(0)).optional().map_err(|_|BAD)?.flatten();
 let source=raw.and_then(|s|serde_json::from_str::<Value>(&s).ok()).ok_or(BAD)?;
 if source["kind"]!="LOCAL_WORKFLOW"||source["dailyTrialPending"]!=true{return Err(BAD.into());}
 answer["confirmedChangeRequest"]=request.clone();Ok(())
}
pub(super) fn acknowledge(db:&Connection,owner:&str,turn:i64)->Result<Value,String>{
 let tx=db.unchecked_transaction().map_err(|_|BAD)?;
 let raw:Option<String>=tx.query_row("SELECT a.response FROM home_ai_answer a JOIN home_conversation_turn t ON a.turn_id=t.turn_id WHERE t.owner_key=?1 AND t.turn_id=?2",params![owner,turn],|r|r.get(0)).optional().map_err(|_|BAD)?.flatten();
 let mut answer=raw.and_then(|s|serde_json::from_str::<Value>(&s).ok()).ok_or(BAD)?;
 if answer.get("confirmedChangeRequest").is_none()||answer.get("confirmationCard").is_none(){return Err(BAD.into());}
 if answer["confirmedChangeApplied"]==true{return Ok(answer);}
 answer["confirmedChangeApplied"]=true.into();tx.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",params![answer.to_string(),turn]).map_err(|_|BAD)?;tx.commit().map_err(|_|BAD)?;Ok(answer)
}
fn applied_area_matches(answer:&Value,origin:i64,value:&Value)->bool{
 answer["confirmedChangeApplied"]==true&&answer["confirmedChangeRequest"]["originTurnId"]==origin&&
 answer["confirmedChangeRequest"]["parameterKey"]=="physical.PV.availableAreaM2"&&decimal(value).is_some()&&
 decimal(value)==decimal(&answer["confirmedChangeRequest"]["after"])
}
pub(super) fn complete_area(db:&Connection,owner:&str,origin:i64,root:&str,proposal:&str)->Result<(),String>{
 // Called inside the original daily receipt transaction after its operation-id check.
 let rows={let mut q=db.prepare("SELECT t.turn_id,a.response FROM home_conversation_turn t JOIN home_ai_answer a ON a.turn_id=t.turn_id WHERE t.owner_key=?1 AND a.response IS NOT NULL").map_err(|_|BAD)?;let rows=q.query_map([owner],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?))).map_err(|_|BAD)?.collect::<rusqlite::Result<Vec<_>>>().map_err(|_|BAD)?;rows};
 if !rows.iter().any(|(_,raw)|serde_json::from_str::<Value>(raw).is_ok_and(|a|a["confirmedChangeApplied"]==true&&a["confirmedChangeRequest"]["originTurnId"]==origin)){return Ok(());}
 let (version,revision,hash):(String,i64,String)=db.query_row("SELECT project_version_id,draft_revision,archive_sha256 FROM project_proposal WHERE project_id=?1 AND proposal_id=?2 AND basis='INVESTOR'",params![root,proposal],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|_|BAD)?;
 let (_,archive)=crate::project_proposal::read_exact_archive(db,root,&version,&hash)?;
 let value=&archive["content"]["couplingWorkspace"]["input"]["modelInputs"]["PV"]["availableAreaM2"];
 for (turn,raw) in rows{let Ok(mut answer)=serde_json::from_str::<Value>(&raw)else{continue;};
  if !applied_area_matches(&answer,origin,value){continue;}
  let link=json!({"projectId":root,"workspaceId":root,"projectVersionId":version,"proposalId":proposal,"archiveSha256":hash,"draftRevision":revision,"parameterKey":"physical.PV.availableAreaM2"});
  if let Some(previous)=answer.get("modificationLink"){if previous!=&link{return Err(BAD.into());}continue;}
  answer["modificationLink"]=link;db.execute("UPDATE home_ai_answer SET response=?1 WHERE turn_id=?2",params![answer.to_string(),turn]).map_err(|_|BAD)?;
 }Ok(())
}
pub(super) fn result_link(answer:&mut Value){
 let Some(receipt)=answer.get("projectResultReceipt")else{return;};
 if !receipt["changedParameter"].as_str().is_some_and(supported){return;}
 let mut link=receipt.clone();if let Some(o)=link.as_object_mut(){o.remove("rows");o.remove("detail");o.remove("installations");o.remove("storageMetrics");let key=o.remove("changedParameter").unwrap_or(Value::Null);o.insert("parameterKey".into(),key);}
 answer["modificationLink"]=link;
}
pub(super) fn filter(db:&Connection,answer:&mut Value){
 let Some(link)=answer.get("modificationLink")else{return;};
 let mut receipt=link.clone();let key=receipt.as_object_mut().and_then(|o|o.remove("parameterKey"));receipt["rows"]=json!([]);
 let valid=key.as_ref().and_then(Value::as_str).is_some_and(supported)&&link["projectId"].as_str().is_some_and(|root|super::project_result::saved_reference(db,root,&receipt).is_ok());
 if !valid{if let Some(o)=answer.as_object_mut(){o.remove("modificationLink");}}
}

#[cfg(test)]
mod tests{
 use super::*;
 fn database()->Connection{let db=Connection::open_in_memory().unwrap();db.execute_batch("CREATE TABLE schema_migration(version TEXT PRIMARY KEY);").unwrap();db.execute_batch(include_str!("../../../../../database/sqlite/migrations/000041_home_conversation.up.sql")).unwrap();db.execute_batch(include_str!("../../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql")).unwrap();db}
 fn origin(db:&Connection)->i64{super::super::append(db,"owner","合成建项",Some(json!({"kind":"LOCAL_WORKFLOW","dailyTrialPending":true}))).unwrap().last().unwrap().id}
 fn request(origin:i64)->Value{json!({"originTurnId":origin,"parameterKey":"physical.PV.availableAreaM2","before":"1000","after":"7437.27"})}
 fn confirmation()->Value{json!({"kind":"LOCAL_WORKFLOW","confirmationCard":{"id":"confirmation-synthetic","nodes":[]}})}
 #[test]
 fn area_modification_is_owner_scoped_and_requires_explicit_different_values(){
  let db=database();let id=origin(&db);let mut answer=confirmation();mark_area(&db,"owner",&mut answer,&request(id)).unwrap();assert!(answer.get("modificationLink").is_none());
  assert!(mark_area(&db,"other-owner",&mut confirmation(),&request(id)).is_err());
  let mut same=request(id);same["after"]="1000.00".into();assert!(mark_area(&db,"owner",&mut confirmation(),&same).is_err());
  let mut unknown=request(id);unknown["parameterKey"]="anything".into();assert!(mark_area(&db,"owner",&mut confirmation(),&unknown).is_err());
 }
 #[test]
 fn only_acknowledged_exact_origin_and_frozen_value_match_not_a_neighbor_or_cancel(){
  let db=database();let id=origin(&db);let mut answer=confirmation();mark_area(&db,"owner",&mut answer,&request(id)).unwrap();
  assert!(!applied_area_matches(&answer,id,&json!("7437.27")));
  let turn=super::super::append(&db,"owner","确认合成面积",Some(answer)).unwrap().last().unwrap().id;
  assert!(acknowledge(&db,"other-owner",turn).is_err());let applied=acknowledge(&db,"owner",turn).unwrap();
  assert!(applied_area_matches(&applied,id,&json!("7437.2700")));assert!(!applied_area_matches(&applied,id+1,&json!("7437.27")));assert!(!applied_area_matches(&applied,id,&json!("7488.29")));
  let changes=db.total_changes();assert_eq!(acknowledge(&db,"owner",turn).unwrap(),applied);assert_eq!(db.total_changes(),changes);assert!(applied.get("modificationLink").is_none());
 }
 #[test]
 fn old_confirmation_without_typed_applied_binding_does_not_change_daily_save(){
  let db=database();let id=origin(&db);super::super::append(&db,"owner","旧确认",Some(confirmation())).unwrap();let before=db.total_changes();
  complete_area(&db,"owner",id,"not-guessed","not-guessed").unwrap();assert_eq!(db.total_changes(),before);
  let mut old=confirmation();result_link(&mut old);assert!(old.get("modificationLink").is_none());
 }
 #[test]
 fn project_modification_link_keeps_its_own_saved_version_and_only_known_fields(){
  let mut answer=json!({"projectResultReceipt":{"projectId":"root","workspaceId":"second","projectVersionId":"frozen-old","proposalId":"old-plan","draftRevision":7,"archiveSha256":"hash","changedParameter":"physical.PV.tiltDeg","rows":[["指标","0"]],"installations":[]}});
  result_link(&mut answer);assert_eq!(answer["modificationLink"]["workspaceId"],"second");assert_eq!(answer["modificationLink"]["projectVersionId"],"frozen-old");assert_eq!(answer["modificationLink"]["parameterKey"],"physical.PV.tiltDeg");assert!(answer["modificationLink"].get("rows").is_none());
  let mut unknown=json!({"projectResultReceipt":{"changedParameter":"unmapped"}});result_link(&mut unknown);assert!(unknown.get("modificationLink").is_none());
 }
}
