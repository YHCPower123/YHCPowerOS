//! Same-account scene transport state. No product facts, algorithms, or project writes.

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};

fn storage(e:impl std::fmt::Display)->String {format!("SCENE_SYNC_STORAGE_FAILED: {e}")}
fn owner_valid(owner:&str)->Result<(),String> {
    if uuid::Uuid::parse_str(owner).is_ok_and(|id|id.to_string()==owner) {Ok(())}
    else {Err("SCENE_SYNC_ACCOUNT_REQUIRED".into())}
}
fn known(value:&Value,fields:&[&str])->Result<(),String> {
    let object=value.as_object().ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    if object.len()!=fields.len()||fields.iter().any(|key|!object.contains_key(*key)) {return Err("SCENE_SYNC_RESPONSE_INVALID".into());}
    Ok(())
}
fn server_valid(owner:&str,record:&Value)->Result<(),String> {
    owner_valid(owner)?;
    known(record,&["configurationId","ownerUserId","revision","syncRevision","draft","deleted"])?;
    if record["ownerUserId"]!=owner||record["configurationId"].as_str().is_none_or(|s|!uuid::Uuid::parse_str(s).is_ok_and(|id|id.to_string()==s))||
        record["revision"].as_i64().is_none_or(|n|n<1)||record["syncRevision"].as_i64().is_none_or(|n|n<1)||record["deleted"].as_bool().is_none() {
        return Err("SCENE_SYNC_RESPONSE_INVALID".into());
    }
    if record["deleted"]==true {if !record["draft"].is_null() {return Err("SCENE_SYNC_RESPONSE_INVALID".into());}}
    else {crate::scene_library::validate_saved_draft(owner,&record["draft"]).map_err(|_|"SCENE_SYNC_RESPONSE_INVALID".to_owned())?;}
    Ok(())
}
pub fn head(db:&Connection,owner:&str)->Result<i64,String> {
    owner_valid(owner)?;
    Ok(db.query_row("SELECT revision FROM scene_private_sync_head WHERE owner_key=?1",[owner],|r|r.get(0)).optional().map_err(storage)?.unwrap_or(0))
}
pub fn pending_count(db:&Connection,owner:&str)->Result<i64,String> {
    owner_valid(owner)?;
    db.query_row("SELECT count(*) FROM personal_scene_configuration WHERE owner_key=?1 AND pending=1 AND conflict_json IS NULL",[owner],|r|r.get(0)).map_err(storage)
}
pub fn conflict_count(db:&Connection,owner:&str)->Result<i64,String> {
    owner_valid(owner)?;
    db.query_row("SELECT count(*) FROM personal_scene_configuration WHERE owner_key=?1 AND conflict_json IS NOT NULL",[owner],|r|r.get(0)).map_err(storage)
}
pub fn pending(db:&Connection,owner:&str)->Result<Vec<Value>,String> {
    owner_valid(owner)?;
    let mut statement=db.prepare("SELECT configuration_id,local_revision,remote_revision,deleted,record_json,upload_attempted FROM personal_scene_configuration WHERE owner_key=?1 AND pending=1 AND conflict_json IS NULL ORDER BY configuration_id LIMIT 50").map_err(storage)?;
    statement.query_map([owner],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,Option<i64>>(2)?,r.get::<_,bool>(3)?,r.get::<_,Option<String>>(4)?,r.get::<_,bool>(5)?))).map_err(storage)?
        .map(|row|{let(id,local,remote,deleted,body,attempted)=row.map_err(storage)?;
            let record=body.map(|s|serde_json::from_str::<Value>(&s).map_err(storage)).transpose()?;
            Ok(json!({"configurationId":id,"localRevision":local,"remoteRevision":remote,"deleted":deleted,"record":record,"uploadAttempted":attempted}))
        }).collect()
}
pub fn acknowledge(db:&Connection,owner:&str,sent:&Value,server:&Value)->Result<(),String> {
    server_valid(owner,server)?;
    let local=sent["localRevision"].as_i64().filter(|n|*n>0).ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    let remote=sent["remoteRevision"].as_i64();
    let revision=remote.unwrap_or(0).checked_add(1).ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    if server["configurationId"]!=sent["configurationId"]||server["deleted"]!=sent["deleted"]||server["revision"]!=revision||
        (sent["deleted"]!=true&&server["draft"]!=sent["record"]["draft"]) {return Err("SCENE_SYNC_RESPONSE_INVALID".into());}
    let changed=db.execute("UPDATE personal_scene_configuration SET remote_revision=?1,pending=CASE WHEN local_revision=?2 THEN 0 ELSE 1 END WHERE owner_key=?3 AND configuration_id=?4 AND pending=1 AND conflict_json IS NULL AND remote_revision IS ?5 AND local_revision>=?2",
        params![revision,local,owner,sent["configurationId"].as_str(),remote]).map_err(storage)?;
    if changed!=1 {return Err("SCENE_SYNC_STALE_ACK".into());}Ok(())
}
pub fn record_conflict(db:&Connection,owner:&str,server:&Value)->Result<(),String> {
    server_valid(owner,server)?;
    let changed=db.execute("UPDATE personal_scene_configuration SET conflict_json=?1,pending=1 WHERE owner_key=?2 AND configuration_id=?3 AND (pending=1 OR (deleted=1 AND upload_attempted=1 AND remote_revision IS NULL)) AND (remote_revision IS NULL OR remote_revision<?4)",
        params![server.to_string(),owner,server["configurationId"].as_str(),server["revision"].as_i64()]).map_err(storage)?;
    if changed!=1 {return Err("SCENE_SYNC_STALE_ACK".into());}Ok(())
}
pub fn conflicts(db:&Connection,owner:&str)->Result<Value,String> {
    owner_valid(owner)?;
    let mut statement=db.prepare("SELECT configuration_id,local_revision,record_json,deleted,conflict_json FROM personal_scene_configuration WHERE owner_key=?1 AND conflict_json IS NOT NULL ORDER BY configuration_id LIMIT 1000").map_err(storage)?;
    let rows=statement.query_map([owner],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,bool>(3)?,r.get::<_,String>(4)?))).map_err(storage)?;
    let mut items=vec![];
    for row in rows {let(id,local,body,deleted,remote)=row.map_err(storage)?;
        items.push(json!({"configurationId":id,"localRevision":local,"local":body.map(|s|serde_json::from_str::<Value>(&s)).transpose().map_err(storage)?,"localDeleted":deleted,"server":serde_json::from_str::<Value>(&remote).map_err(storage)?}));
    }
    Ok(json!({"items":items}))
}
fn install_item(db:&Connection,owner:&str,item:&Value)->Result<(),String> {
    server_valid(owner,item)?;
    let id=item["configurationId"].as_str().unwrap();let remote=item["revision"].as_i64().unwrap();
    let old:Option<(i64,bool,Option<i64>,bool,bool)>=db.query_row("SELECT local_revision,pending,remote_revision,deleted,upload_attempted FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2",params![owner,id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional().map_err(storage)?;
    if old.as_ref().is_some_and(|r|r.2.is_some_and(|n|n>=remote)) {return Ok(());}
    if old.as_ref().is_some_and(|r|r.1||(r.3&&r.4&&r.2.is_none())) {return record_conflict(db,owner,item);}
    let local=old.map(|r|r.0).unwrap_or(0).checked_add(1).ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    let deleted=item["deleted"].as_bool().unwrap();let draft=&item["draft"];let reference=&draft["reference"];
    let body=if deleted {None} else {Some(json!({"configurationId":id,"ownership":"PERSONAL","ownerUserId":owner,"revision":local,"draft":draft}).to_string())};
    db.execute("INSERT INTO personal_scene_configuration(owner_key,configuration_id,local_revision,base_scene_id,model_code,primary_class,name,record_json,deleted,pending,remote_revision,conflict_json,upload_attempted) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,0,?10,NULL,0) ON CONFLICT(owner_key,configuration_id) DO UPDATE SET local_revision=excluded.local_revision,base_scene_id=excluded.base_scene_id,model_code=excluded.model_code,primary_class=excluded.primary_class,name=excluded.name,record_json=excluded.record_json,deleted=excluded.deleted,pending=0,remote_revision=excluded.remote_revision,conflict_json=NULL,upload_attempted=0",
        params![owner,id,local,draft["baseSceneId"].as_str().unwrap_or(""),reference["modelCode"].as_str().unwrap_or(""),reference["primaryClass"].as_str(),reference["name"].as_str().unwrap_or(""),body,deleted,remote]).map_err(storage)?;
    Ok(())
}
pub fn receive(db:&mut Connection,owner:&str,batch:&Value)->Result<(),String> {
    owner_valid(owner)?;known(batch,&["revision","items"])?;
    let revision=batch["revision"].as_i64().filter(|n|*n>=0).ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    let items=batch["items"].as_array().filter(|v|v.len()<=200).ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let previous=head(&tx,owner)?;if revision<previous {return Err("SCENE_SYNC_STALE_BATCH".into());}
    let mut last=previous;let mut seen=std::collections::HashSet::new();
    for item in items {
        server_valid(owner,item)?;
        let sync=item["syncRevision"].as_i64().unwrap();
        if sync<=last||sync>revision||!seen.insert(item["configurationId"].as_str().unwrap()) {return Err("SCENE_SYNC_RESPONSE_INVALID".into());}
        last=sync;install_item(&tx,owner,item)?;
    }
    tx.execute("INSERT INTO scene_private_sync_head VALUES(?1,?2) ON CONFLICT(owner_key) DO UPDATE SET revision=excluded.revision",params![owner,revision]).map_err(storage)?;
    tx.commit().map_err(storage)
}
pub fn resolve(db:&mut Connection,owner:&str,id:&str,expected_local:i64,expected_remote:i64,choice:&str)->Result<(),String> {
    owner_valid(owner)?;
    if !["LOCAL","SERVER"].contains(&choice) {return Err("SCENE_SYNC_CHOICE_INVALID".into());}
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let raw:Option<String>=tx.query_row("SELECT conflict_json FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3",params![owner,id,expected_local],|r|r.get(0)).optional().map_err(storage)?.flatten();
    let server:Value=serde_json::from_str(&raw.ok_or("SCENE_REVISION_CONFLICT")?).map_err(storage)?;
    server_valid(owner,&server)?;
    if server["revision"]!=expected_remote {return Err("SCENE_REVISION_CONFLICT".into());}
    tx.execute("UPDATE personal_scene_configuration SET remote_revision=?1,pending=?2,conflict_json=NULL,upload_attempted=CASE WHEN ?3 THEN 0 ELSE upload_attempted END WHERE owner_key=?4 AND configuration_id=?5",
        params![if choice=="LOCAL"{Some(expected_remote)}else{None},choice=="LOCAL",choice=="SERVER",owner,id]).map_err(storage)?;
    // A single resolved item is not an entire download page. Keep the owner head unchanged.
    if choice=="SERVER" {install_item(&tx,owner,&server)?;}
    tx.commit().map_err(storage)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::{Connection,params};
    use serde_json::{Value,json};
    const A:&str="00000000-0000-0000-0000-000000000001";
    const B:&str="00000000-0000-0000-0000-000000000002";
    fn db()->Connection {let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}
    fn draft()->Value {
        json!({"baseSceneId":"PV-C-GENERAL","reference":{"sceneId":"PV-C-GENERAL","name":"一般工商业光伏","modelCode":"PV","primaryClass":"工商业","order":1,
            "sourceVersion":"V1.0.1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":["TEST-MODULE"]},"manualOnlyProductIds":[],
            "conditions":"原专业条件","taxonomyVersion":"V1.0","taxonomySha256":"b".repeat(64),"taxonomyDocumentId":"SCENE-TAXONOMY-001",
            "mappingDocumentId":"SCENE-PRODUCT-MAP-001","taxonomyLine":10,"mappingLine":20},"roles":{"PV_MODULE":[]}})
    }
    fn seed(db:&Connection) {db.execute("INSERT INTO platform_scene_reference VALUES(?1,?2)",params!["PV-C-GENERAL",draft()["reference"].to_string()]).unwrap();}
    fn server(id:&str,revision:i64,sync:i64,deleted:bool)->Value {json!({"configurationId":id,"ownerUserId":A,"revision":revision,"syncRevision":sync,"draft":if deleted{Value::Null}else{draft()},"deleted":deleted})}
    #[test]fn scene_sync_ack_cas_preserves_new_edit_and_never_advances_download_head() {
        let mut db=db();seed(&db);
        let local=crate::scene_library::save(&mut db,A,None,None,&draft()).unwrap();let id=local["configurationId"].as_str().unwrap();
        let sent=pending(&db,A).unwrap().remove(0);
        crate::scene_library::save(&mut db,A,Some(id),Some(1),&draft()).unwrap();
        acknowledge(&db,A,&sent,&server(id,1,1,false)).unwrap();
        assert_eq!(pending(&db,A).unwrap()[0]["localRevision"],2);
        assert_eq!(pending(&db,A).unwrap()[0]["remoteRevision"],1);
        assert_eq!(pending_count(&db,A).unwrap(),1);assert_eq!(head(&db,A).unwrap(),0);
        assert!(acknowledge(&db,B,&sent,&server(id,1,1,false)).is_err());
        assert!(acknowledge(&db,A,&sent,&server(id,3,3,false)).is_err());
        assert!(pending(&db,B).unwrap().is_empty());
    }
    #[test]fn scene_sync_cross_account_and_product_facts_rejected_with_atomic_page_rollback() {
        let mut db=db();seed(&db);let id=uuid::Uuid::new_v4().to_string();let first=server(&id,1,1,false);
        let mut other=server(&uuid::Uuid::new_v4().to_string(),1,2,false);other["ownerUserId"]=json!(B);
        assert!(receive(&mut db,A,&json!({"revision":2,"items":[first.clone(),other]})).is_err());
        assert_eq!(head(&db,A).unwrap(),0);assert!(crate::scene_library::read(&db,"PERSONAL",A,&id).is_err());
        let mut facts=first.clone();facts["draft"]["roles"]["PV_MODULE"]=json!([{"productId":"P","ownership":"PLATFORM","ownerUserId":null,"parameters":{"ratedPowerWp":"650"}}]);
        assert!(receive(&mut db,A,&json!({"revision":1,"items":[facts]})).is_err());
        let mut unknown=first.clone();unknown["token"]=json!("never-store");
        assert!(receive(&mut db,A,&json!({"revision":1,"items":[unknown]})).is_err());
        receive(&mut db,A,&json!({"revision":1,"items":[first]})).unwrap();
        assert_eq!(head(&db,A).unwrap(),1);assert_eq!(crate::scene_library::read(&db,"PERSONAL",A,&id).unwrap()["draft"],draft());
    }
    #[test]fn scene_sync_tombstone_reopen_does_not_delete_local_or_other_owner_copy() {
        let directory=tempfile::tempdir().unwrap();let path=directory.path().join("scene-sync.sqlite3");
        let mut db=crate::working_draft::open_database(&path).unwrap();seed(&db);
        let local=crate::scene_library::save(&mut db,"LOCAL",None,None,&draft()).unwrap();let id=local["configurationId"].as_str().unwrap();
        crate::scene_library::join(&mut db,A,id,1).unwrap();crate::scene_library::join(&mut db,B,id,1).unwrap();
        let sent=pending(&db,A).unwrap().remove(0);acknowledge(&db,A,&sent,&server(id,1,1,false)).unwrap();
        receive(&mut db,A,&json!({"revision":2,"items":[server(id,2,2,true)]})).unwrap();
        assert!(crate::scene_library::read(&db,"PERSONAL",A,id).is_err());
        assert_eq!(crate::scene_library::read(&db,"PERSONAL","LOCAL",id).unwrap(),local);
        assert_eq!(crate::scene_library::read(&db,"PERSONAL",B,id).unwrap()["draft"],draft());
        drop(db);let db=crate::working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(head(&db,A).unwrap(),2);assert_eq!(head(&db,B).unwrap(),0);
        assert_eq!(crate::scene_library::read(&db,"PERSONAL","LOCAL",id).unwrap(),local);
    }
    #[test]fn scene_sync_conflict_requires_explicit_cas_resolution_without_skipping_owner_changes() {
        let mut db=db();seed(&db);let local=crate::scene_library::save(&mut db,A,None,None,&draft()).unwrap();let id=local["configurationId"].as_str().unwrap();
        let mut remote=server(id,2,9,false);remote["draft"]["reference"]["conditions"]=json!("另一设备保留的条件");
        record_conflict(&db,A,&remote).unwrap();assert_eq!(head(&db,A).unwrap(),0);
        assert!(pending(&db,A).unwrap().is_empty());assert_eq!(conflicts(&db,A).unwrap()["items"][0]["local"]["draft"],draft());
        assert!(resolve(&mut db,A,id,99,2,"SERVER").is_err());assert!(resolve(&mut db,A,id,1,3,"SERVER").is_err());assert!(resolve(&mut db,A,id,1,2,"AUTO").is_err());
        resolve(&mut db,A,id,1,2,"LOCAL").unwrap();assert_eq!(pending(&db,A).unwrap()[0]["remoteRevision"],2);
        assert_eq!(crate::scene_library::read(&db,"PERSONAL",A,id).unwrap(),local);
        remote["revision"]=json!(3);record_conflict(&db,A,&remote).unwrap();
        resolve(&mut db,A,id,1,3,"SERVER").unwrap();
        assert_eq!(head(&db,A).unwrap(),0);assert!(pending(&db,A).unwrap().is_empty());
        assert_eq!(crate::scene_library::read(&db,"PERSONAL",A,id).unwrap()["draft"],remote["draft"]);
    }
    #[test]fn scene_sync_unknown_upload_tombstone_never_resurrects_without_explicit_server_choice() {
        let mut db=db();seed(&db);let local=crate::scene_library::save(&mut db,A,None,None,&draft()).unwrap();let id=local["configurationId"].as_str().unwrap();
        db.execute("UPDATE personal_scene_configuration SET upload_attempted=1 WHERE owner_key=?1 AND configuration_id=?2",params![A,id]).unwrap();
        crate::scene_library::delete(&mut db,A,id,1).unwrap();
        db.execute("UPDATE personal_scene_configuration SET pending=0 WHERE owner_key=?1 AND configuration_id=?2",params![A,id]).unwrap();
        receive(&mut db,A,&json!({"revision":1,"items":[server(id,1,1,false)]})).unwrap();
        assert!(crate::scene_library::read(&db,"PERSONAL",A,id).is_err());assert_eq!(conflicts(&db,A).unwrap()["items"][0]["localDeleted"],true);
        resolve(&mut db,A,id,2,1,"SERVER").unwrap();
        assert_eq!(crate::scene_library::read(&db,"PERSONAL",A,id).unwrap()["draft"],draft());
        assert_eq!(head(&db,A).unwrap(),1);
    }
    #[test]fn scene_sync_bounded_queue_and_monotonic_page_validation() {
        let mut db=db();seed(&db);for _ in 0..55 {crate::scene_library::save(&mut db,A,None,None,&draft()).unwrap();}
        assert_eq!(pending(&db,A).unwrap().len(),50);assert_eq!(pending_count(&db,A).unwrap(),55);
        let id=uuid::Uuid::new_v4().to_string();
        assert!(receive(&mut db,A,&json!({"revision":1,"items":[server(&id,1,2,false)]})).is_err());
        assert!(receive(&mut db,A,&json!({"revision":1,"items":[server(&id,1,1,false),server(&id,1,1,false)]})).is_err());
        receive(&mut db,A,&json!({"revision":2,"items":[]})).unwrap();
        assert!(receive(&mut db,A,&json!({"revision":1,"items":[]})).is_err());
        assert_eq!(head(&db,A).unwrap(),2);assert!(pending(&db,"LOCAL").is_err());
    }
    #[test]fn scene_sync_summary_counts_all_conflicts_without_loading_unbounded_records() {
        let db=db();
        for _ in 0..1001 {
            let id=uuid::Uuid::new_v4().to_string();
            db.execute("INSERT INTO personal_scene_configuration(owner_key,configuration_id,local_revision,base_scene_id,model_code,name,deleted,pending,conflict_json) VALUES(?1,?2,1,'PV-C-GENERAL','PV','same',1,1,?3)",params![A,id,server(&id,1,1,true).to_string()]).unwrap();
        }
        assert_eq!(conflicts(&db,A).unwrap()["items"].as_array().unwrap().len(),1000);
        assert_eq!(conflict_count(&db,A).unwrap(),1001);
        assert_eq!(conflict_count(&db,B).unwrap(),0);
        assert!(conflict_count(&db,"LOCAL").is_err());
    }
}
