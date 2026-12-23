//! An independent calculation owner for a factory; never a meter or a sum of meter runs.
use rusqlite::{Connection,OptionalExtension,params};
use serde::Serialize;
use serde_json::json;
use crate::{working_draft::{self,DraftContent},project_coupling,project_meter_scope};

#[derive(Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct FactoryScope {pub(crate) workspace_id:String}

pub(crate) fn owner(db:&Connection,workspace:&str)->Result<Option<String>,String>{
 db.query_row("SELECT root_project_id FROM project_factory_scope WHERE workspace_id=?1",[workspace],|r|r.get(0)).optional().map_err(|e|e.to_string())
}
pub(crate) fn get(db:&Connection,root:&str)->Result<Option<FactoryScope>,String>{
 project_meter_scope::list(db,root)?;
 if owner(db,root)?.is_some(){return Err("PROJECT_FACTORY_ROOT_REQUIRED".into())}
 db.query_row("SELECT workspace_id FROM project_factory_scope f WHERE root_project_id=?1 AND NOT EXISTS(SELECT 1 FROM project_removal r WHERE r.project_id=f.workspace_id)",[root],|r|Ok(FactoryScope{workspace_id:r.get(0)?})).optional().map_err(|e|e.to_string())
}
pub(crate) fn ensure(db:&mut Connection,root:&str,expected_revision:i64)->Result<FactoryScope,String>{
 let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
 if let Some(found)=get(&tx,root)?{return Ok(found)}
 let parent=working_draft::open_working_draft(&tx,root)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 if parent.revision!=expected_revision{return Err("PROJECT_DRAFT_CONFLICT".into())}
 let DraftContent::V4(parent)=parent.content else{return Err("PROJECT_WORKSPACE_REQUIRED".into())};
 let source=parent.coupling_workspace.as_ref().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 let month=source["input"]["common"]["businessMonth"].as_str().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 let mut workspace=project_coupling::empty_workspace(month);
 let empty_bill=workspace["input"]["bill"].clone();
 workspace["input"]=source["input"].clone();
 workspace["input"]["load"]=serde_json::Value::Null;
 workspace["input"]["bill"]=empty_bill;
 let common=workspace["input"]["common"].as_object_mut().ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 common.remove("meteringPoint");
 for key in ["annualEnergyKwh","monthlyReferenceEnergyKwh","transformerCapacityKva","gridImportLimitKw","contractDemandKw"]{common.insert(key.into(),serde_json::Value::Null);}
 common.insert("monthlyEnergyKwh".into(),json!([null,null,null,null,null,null,null,null,null,null,null,null]));
 for key in ["session","projectAddress","pvManualCapacity"]{
  if let Some(v)=source["editor"].get(key){workspace["editor"][key]=v.clone();}
 }
 let mut content=working_draft::creation_country_draft(&parent.country_code);
 let DraftContent::V4(child)=&mut content else{unreachable!()};
 child.project_name=parent.project_name;child.coupling_workspace=Some(workspace);
 working_draft::validate_content(&content)?;
 let id=uuid::Uuid::new_v4().to_string();
 tx.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE',strftime('%Y-%m-%dT%H:%M:%fZ','now'))",[&id]).map_err(|e|e.to_string())?;
 tx.execute("INSERT INTO project_working_draft(project_id,revision,draft_json,saved_at) VALUES(?1,1,?2,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",params![id,serde_json::to_string(&content).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
 tx.execute("INSERT INTO project_factory_scope(root_project_id,workspace_id) VALUES(?1,?2)",params![root,id]).map_err(|e|e.to_string())?;
 tx.commit().map_err(|e|e.to_string())?;
 Ok(FactoryScope{workspace_id:id})
}

pub(crate) fn validate_run(db:&Connection,id:&str,content:&DraftContent)->Result<(),String>{
 let Some(root)=owner(db,id)? else{return Ok(())};
 let DraftContent::V4(c)=content else{return Err("PROJECT_FACTORY_INPUT_REQUIRED".into())};
 let w=c.coupling_workspace.as_ref().ok_or("PROJECT_FACTORY_INPUT_REQUIRED")?;
 let evidence=&w["editor"]["factoryLoad"];let load=&w["input"]["load"];
 let raw=serde_json::to_vec(&json!([load["timestamps"],load["series"]["load_kw"]])).map_err(|e|e.to_string())?;
 if evidence["loadSha256"].as_str()!=Some(crate::portable::digest(&raw).as_str()){return Err("PROJECT_FACTORY_MEASURED_LOAD_CHANGED".into())}
 let covered=evidence["coveredMeterNumbers"].as_array().ok_or("PROJECT_FACTORY_CONNECTION_REQUIRED")?;
 let connected=evidence["connectedMeterNumbers"].as_array().ok_or("PROJECT_FACTORY_CONNECTION_REQUIRED")?;
 if covered.is_empty()||covered.len()!=connected.len()||covered.iter().any(|n|!connected.contains(n)){return Err("PROJECT_FACTORY_CONNECTION_REQUIRED".into())}
 let mut numbers=Vec::new();
 for point in project_meter_scope::list(db,&root)?{
  let number=if point.number.is_some(){point.number}else{
   let draft=working_draft::open_working_draft(db,&point.workspace_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
   let DraftContent::V4(c)=draft.content else{return Err("PROJECT_FACTORY_CONNECTION_REQUIRED".into())};
   c.coupling_workspace.and_then(|w|w["input"]["common"]["meteringPoint"]["number"].as_str().map(str::to_owned))
  };
  numbers.push(serde_json::Value::String(number.ok_or("PROJECT_FACTORY_CONNECTION_REQUIRED")?));
 }
 if numbers.len()!=covered.len()||numbers.iter().any(|n|!covered.contains(n)){return Err("PROJECT_FACTORY_CONNECTION_REQUIRED".into())}
 let values=load["series"]["load_kw"].as_array().ok_or("PROJECT_FACTORY_MEASURED_LOAD_REQUIRED")?;
 if load["origin"]=="GENERATED"||values.len()!=8760||values.iter().any(serde_json::Value::is_null)||load["timestamps"].as_array().map(Vec::len)!=Some(8760)||evidence["measuredHours"]!=8760||evidence["missingHours"]!=0{return Err("PROJECT_FACTORY_MEASURED_LOAD_INCOMPLETE".into())}
 Ok(())
}

#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn factory_workspace_is_not_a_meter_or_library_project_and_does_not_copy_meter_load(){
  let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
  let root=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap().project_id;
  let mut content=working_draft::creation_country_draft("CN");
  let DraftContent::V4(c)=&mut content else{panic!()};c.project_name="Factory synthetic".into();
  let mut w=project_coupling::empty_workspace("2026-11");w["input"]["common"]["meteringPoint"]=json!({"name":"Meter 1","number":"SYN-A"});c.coupling_workspace=Some(w);
  let before=working_draft::save_working_draft(&mut db,&root,None,&content).unwrap();
  assert!(ensure(&mut db,&root,before.revision+1).is_err());
  let factory=ensure(&mut db,&root,before.revision).unwrap();
  let account=uuid::Uuid::new_v4().to_string();
  db.execute("INSERT INTO project_cloud_owner(project_id,owner_user_id,package_sha256) VALUES(?1,?2,?3)",params![root,account,"a".repeat(64)]).unwrap();
  assert!(crate::cloud_project::cloud_project_access(&db,&factory.workspace_id,None).is_err());
  assert!(crate::cloud_project::cloud_project_access(&db,&factory.workspace_id,Some(&uuid::Uuid::new_v4().to_string())).is_err());
  assert!(crate::cloud_project::cloud_project_access(&db,&factory.workspace_id,Some(&account)).is_ok());
  assert!(crate::cloud_project::require_supported_transfer(&db,&root).is_err());
  assert!(crate::cloud_project::require_supported_transfer(&db,&factory.workspace_id).is_err());
  assert_ne!(factory.workspace_id,root);
  assert_eq!(ensure(&mut db,&root,before.revision).unwrap().workspace_id,factory.workspace_id);
  assert_eq!(project_meter_scope::list(&db,&root).unwrap().len(),1);
  assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),1);
  assert_eq!(working_draft::open_working_draft(&db,&root).unwrap().unwrap(),before);
  let saved=working_draft::open_working_draft(&db,&factory.workspace_id).unwrap().unwrap();
  let DraftContent::V4(c)=saved.content else{panic!()};let w=c.coupling_workspace.unwrap();
  assert!(w["input"]["load"].is_null());assert!(w["input"]["common"]["meteringPoint"].is_null());
  assert!(get(&db,&factory.workspace_id).is_err());
  assert!(project_meter_scope::list(&db,&factory.workspace_id).is_err());
  let mut retained=working_draft::open_working_draft(&db,&factory.workspace_id).unwrap().unwrap().content;
  assert!(validate_run(&db,&factory.workspace_id,&retained).is_err());
  let DraftContent::V4(c)=&mut retained else{panic!()};let w=c.coupling_workspace.as_mut().unwrap();
  w["editor"]["factoryLoad"]=json!({"coveredMeterNumbers":["SYN-A"],"connectedMeterNumbers":["SYN-A"],"measuredHours":8760,"missingHours":0});
  w["input"]["load"]=json!({"timestamps":vec!["2026-01-01T00:00:00";8760],"series":{"load_kw":vec!["1";8760]}});
  w["editor"]["factoryLoad"]["loadSha256"]=json!(crate::portable::digest(&serde_json::to_vec(&json!([w["input"]["load"]["timestamps"],w["input"]["load"]["series"]["load_kw"]])).unwrap()));
  assert!(validate_run(&db,&factory.workspace_id,&retained).is_ok());
  let DraftContent::V4(c)=&mut retained else{panic!()};let w=c.coupling_workspace.as_mut().unwrap();
  w["input"]["load"]["series"]["load_kw"][4]=json!("123");
  assert_eq!(validate_run(&db,&factory.workspace_id,&retained).unwrap_err(),"PROJECT_FACTORY_MEASURED_LOAD_CHANGED");
  let DraftContent::V4(c)=&mut retained else{panic!()};let w=c.coupling_workspace.as_mut().unwrap();
  w["input"]["load"]["series"]["load_kw"][4]=serde_json::Value::Null;
  w["editor"]["factoryLoad"]["loadSha256"]=json!(crate::portable::digest(&serde_json::to_vec(&json!([w["input"]["load"]["timestamps"],w["input"]["load"]["series"]["load_kw"]])).unwrap()));
  assert_eq!(validate_run(&db,&factory.workspace_id,&retained).unwrap_err(),"PROJECT_FACTORY_MEASURED_LOAD_INCOMPLETE");
  assert!(project_coupling::remove_project(&mut db,&factory.workspace_id,1).is_err());
  project_coupling::remove_project(&mut db,&root,before.revision).unwrap();
  assert!(working_draft::open_working_draft(&db,&factory.workspace_id).is_err());
 }
 #[test]
 fn populated_factory_scope_cannot_be_lost_by_schema_down(){
  let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
  let root=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap().project_id;
  let mut content=working_draft::creation_country_draft("CN");let DraftContent::V4(c)=&mut content else{panic!()};c.coupling_workspace=Some(project_coupling::empty_workspace("2026-11"));
  let saved=working_draft::save_working_draft(&mut db,&root,None,&content).unwrap();let factory=ensure(&mut db,&root,saved.revision).unwrap();
  assert!(db.execute_batch(include_str!("../../../../database/sqlite/migrations/000047_project_factory_scope.down.sql")).is_err());
  db.execute_batch("ROLLBACK").unwrap();assert_eq!(get(&db,&root).unwrap().unwrap().workspace_id,factory.workspace_id);
 }
}
