//! Scene configuration state only. Existing project/product records remain independent.

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use tauri::Manager;

#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Query {
    pub source:String,pub model_code:Option<String>,pub primary_class:Option<String>,pub base_scene_id:Option<String>,
    pub search:Option<String>,pub limit:Option<i64>,pub offset:Option<i64>,
}

fn storage(e: impl std::fmt::Display) -> String { format!("SCENE_STORAGE_FAILED: {e}") }
fn decode(raw: &str) -> Result<Value,String> { serde_json::from_str(raw).map_err(|_| "SCENE_RECORD_INVALID".into()) }
fn owner_valid(owner: &str) -> Result<(),String> {
    if owner=="LOCAL" || uuid::Uuid::parse_str(owner).is_ok_and(|id|id.to_string()==owner) { Ok(()) }
    else { Err("SCENE_OWNER_INVALID".into()) }
}
fn identity_valid(id: &str) -> Result<(),String> {
    if uuid::Uuid::parse_str(id).is_ok_and(|value|value.to_string()==id) { Ok(()) }
    else { Err("SCENE_QUERY_INVALID".into()) }
}
fn installed(db: &Connection, source: &str) -> Result<(),String> {
    if source=="PLATFORM" && !db.query_row("SELECT installed FROM platform_scene_configuration_head WHERE singleton=1",[],|r|r.get::<_,bool>(0)).map_err(storage)? {
        return Err("SCENE_CACHE_NOT_INSTALLED".into());
    }
    Ok(())
}
fn known(value: &Value, fields: &str) -> Result<(),String> {
    let object=value.as_object().ok_or("SCENE_INPUT_INVALID")?;
    if object.keys().any(|key|!fields.split_whitespace().any(|field|field==key)) { return Err("SCENE_INPUT_INVALID".into()); }
    Ok(())
}

fn validate_reference(base: &str, reference: &Value) -> Result<(),String> {
    known(reference,"sceneId name modelCode primaryClass order sourceVersion sourceSha256 pluginReleaseId roles manualOnlyProductIds conditions taxonomyVersion taxonomySha256 taxonomyDocumentId mappingDocumentId taxonomyLine mappingLine")?;
    // Reuse the original association validator without extending the saved project DTO.
    let mut association=reference.clone();
    for key in ["taxonomyVersion","taxonomySha256","taxonomyDocumentId","mappingDocumentId","taxonomyLine","mappingLine"] { association.as_object_mut().unwrap().remove(key); }
    crate::product_catalog::validate_scene(&json!({"sceneId":base,"revision":1,"status":"PUBLISHED","ruleVersion":"reference-validation","association":association}))
        .map_err(|_|"SCENE_INPUT_INVALID".to_owned())?;
    for (key,max) in [("taxonomyVersion",100),("taxonomyDocumentId",160),("mappingDocumentId",160)] {
        if !reference[key].is_null() && reference[key].as_str().is_none_or(|v|v.is_empty()||v.chars().count()>max) { return Err("SCENE_INPUT_INVALID".into()); }
    }
    if !reference["taxonomySha256"].is_null() && reference["taxonomySha256"].as_str().is_none_or(|v|v.len()!=64||!v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))) { return Err("SCENE_INPUT_INVALID".into()); }
    for key in ["taxonomyLine","mappingLine"] { if !reference[key].is_null() && reference[key].as_i64().is_none_or(|v|v<1) { return Err("SCENE_INPUT_INVALID".into()); } }
    Ok(())
}

fn validate_roles(owner: &str, reference: &Value, roles: &Value) -> Result<(),String> {
    let roles=roles.as_object().filter(|r|r.len()<=20).ok_or("SCENE_INPUT_INVALID")?;
    for (role,rows) in roles {
        if reference["roles"].get(role).is_none() { return Err("SCENE_INPUT_INVALID".into()); }
        let rows=rows.as_array().filter(|r|r.len()<=200).ok_or("SCENE_INPUT_INVALID")?;
        let mut seen=std::collections::HashSet::new();
        for item in rows {
            known(item,"productId ownership ownerUserId")?;
            let id=item["productId"].as_str().filter(|s|!s.trim().is_empty()&&s.chars().count()<=160).ok_or("SCENE_INPUT_INVALID")?;
            if !item.as_object().unwrap().contains_key("ownerUserId") || !seen.insert(item.to_string()) { return Err("SCENE_INPUT_INVALID".into()); }
            let source=item["ownership"].as_str().ok_or("SCENE_INPUT_INVALID")?;
            if (source=="PLATFORM"&&!item["ownerUserId"].is_null()) ||
              (source=="PERSONAL"&&item["ownerUserId"]!=if owner=="LOCAL"{Value::Null}else{json!(owner)}) ||
              !["PLATFORM","PERSONAL"].contains(&source) { return Err("SCENE_INPUT_INVALID".into()); }
        }
    }
    Ok(())
}

pub(crate) fn validate_saved_draft(owner: &str, draft: &Value) -> Result<(),String> {
    owner_valid(owner)?;
    known(draft,"baseSceneId reference roles")?;
    let base=draft["baseSceneId"].as_str().filter(|s|!s.trim().is_empty()&&s.chars().count()<=160).ok_or("SCENE_INPUT_INVALID")?;
    let reference=&draft["reference"];
    validate_reference(base,reference)?;
    validate_roles(owner,reference,&draft["roles"])?;
    Ok(())
}

fn validate_draft(db: &Connection, owner: &str, draft: &Value, old: Option<&Value>) -> Result<(),String> {
    validate_saved_draft(owner,draft)?;
    let base=draft["baseSceneId"].as_str().unwrap();
    let reference=&draft["reference"];
    let preserved=old.is_some_and(|record|record["draft"]["baseSceneId"]==base&&record["draft"]["reference"]==*reference);
    if !preserved {
        let raw:Option<String>=db.query_row("SELECT reference_json FROM platform_scene_reference WHERE base_scene_id=?1",[base],|r|r.get(0)).optional().map_err(storage)?;
        if raw.as_deref().map(decode).transpose()?.as_ref()!=Some(reference) { return Err("SCENE_REFERENCE_CONFLICT".into()); }
    }
    for (role,rows) in draft["roles"].as_object().unwrap() {
        for item in rows.as_array().unwrap() {
            let id=item["productId"].as_str().unwrap();let source=item["ownership"].as_str().unwrap();
            if old.is_some_and(|r|preserved&&r["draft"]["roles"][role].as_array().is_some_and(|refs|refs.contains(item))) { continue; }
            let product=crate::product_catalog::read(db,source,owner,id).map_err(|_|"SCENE_REFERENCE_CONFLICT".to_owned())?;
            let category=if role.starts_with("PV_INVERTER_"){"PV_INVERTER"}else{role.as_str()};
            if product["draft"]["category"]!=category || (source=="PLATFORM"&&product["status"]!="PUBLISHED") { return Err("SCENE_REFERENCE_CONFLICT".into()); }
        }
    }
    Ok(())
}

pub(crate) fn metadata_state(db: &Connection) -> Result<Value,String> {
    let (revision,installed):(i64,bool)=db.query_row("SELECT revision,installed FROM platform_scene_configuration_head WHERE singleton=1",[],|r|Ok((r.get(0)?,r.get(1)?))).map_err(storage)?;
    Ok(json!({"revision":revision,"installed":installed}))
}

pub(crate) struct StagedMetadata {pub previous:Value,pub revision:i64,pub references:Vec<Value>,pub changes:Vec<Value>}

pub(crate) fn apply_metadata_in_transaction(db: &Connection, expected: &Value, revision: i64, references: &[Value], changes: &[Value]) -> Result<(),String> {
    if db.is_autocommit() { return Err("SCENE_TRANSACTION_REQUIRED".into()); }
    if metadata_state(db)?!=*expected || expected["revision"].as_i64().is_none_or(|n|n<0||n>revision) { return Err("SCENE_UPDATE_CONFLICT".into()); }
    if references.len()>1000||changes.len()>10000 { return Err("SCENE_UPDATE_INVALID".into()); }
    let mut bases=std::collections::HashSet::new();
    for reference in references {
        let base=reference["sceneId"].as_str().filter(|s|!s.trim().is_empty()&&s.chars().count()<=160).ok_or("SCENE_UPDATE_INVALID")?;
        if !bases.insert(base) { return Err("SCENE_UPDATE_INVALID".into()); }
        validate_reference(base,reference)?;
    }
    // Full reference projection replaces only the platform source cache, never saved personal/project bodies.
    db.execute("DELETE FROM platform_scene_reference",[]).map_err(storage)?;
    for reference in references {db.execute("INSERT INTO platform_scene_reference VALUES(?1,?2)",params![reference["sceneId"].as_str(),reference.to_string()]).map_err(storage)?;}
    let mut seen=std::collections::HashSet::new();let mut after=expected["revision"].as_i64().unwrap();
    for change in changes {
        known(change,"configurationId revision current")?;
        let id=change["configurationId"].as_str().ok_or("SCENE_UPDATE_INVALID")?;identity_valid(id)?;
        let at=change["revision"].as_i64().filter(|n|*n>after&&*n<=revision).ok_or("SCENE_UPDATE_INVALID")?;
        after=at;if !seen.insert(id) { return Err("SCENE_UPDATE_INVALID".into()); }
        let record=change.get("current").ok_or("SCENE_UPDATE_INVALID")?;
        if record.is_null() {db.execute("DELETE FROM platform_scene_configuration WHERE configuration_id=?1",[id]).map_err(storage)?;continue;}
        known(record,"configurationId baseSceneId ownership ownerUserId revision status reference roles ruleVersion updatedBy")?;
        if record["configurationId"]!=id||record["ownership"]!="PLATFORM"||record.get("ownerUserId")!=Some(&Value::Null)||
          record["status"]!="PUBLISHED"||record["revision"].as_i64().is_none_or(|n|n<1)||
          ["ruleVersion","updatedBy"].iter().any(|key|record[key].as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>160)) {
            return Err("SCENE_UPDATE_INVALID".into());
        }
        let base=record["baseSceneId"].as_str().filter(|s|!s.trim().is_empty()&&s.chars().count()<=160).ok_or("SCENE_UPDATE_INVALID")?;
        validate_reference(base,&record["reference"])?;validate_roles("LOCAL",&record["reference"],&record["roles"])?;
        if record["roles"].as_object().unwrap().values().any(|rows|rows.as_array().unwrap().iter().any(|item|item["ownership"]!="PLATFORM")) {return Err("SCENE_UPDATE_INVALID".into());}
        // Metadata retains unavailable product identities; eligibility checks run only when a user newly selects them.
        let reference=&record["reference"];
        db.execute("INSERT INTO platform_scene_configuration VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(configuration_id) DO UPDATE SET base_scene_id=excluded.base_scene_id,model_code=excluded.model_code,primary_class=excluded.primary_class,name=excluded.name,record_json=excluded.record_json",
            params![id,base,reference["modelCode"].as_str(),reference["primaryClass"].as_str(),reference["name"].as_str(),record.to_string()]).map_err(storage)?;
    }
    db.execute("UPDATE platform_scene_configuration_head SET revision=?1,installed=1 WHERE singleton=1",[revision]).map_err(storage)?;
    Ok(())
}

pub fn read(db: &Connection, source: &str, owner: &str, id: &str) -> Result<Value,String> {
    owner_valid(owner)?;identity_valid(id)?;
    installed(db,source)?;
    let raw:Option<String>=match source {
        "PLATFORM"=>db.query_row("SELECT record_json FROM platform_scene_configuration WHERE configuration_id=?1",[id],|r|r.get(0)).optional(),
        "PERSONAL"=>db.query_row("SELECT record_json FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2 AND deleted=0",params![owner,id],|r|r.get(0)).optional(),
        _=>return Err("SCENE_QUERY_INVALID".into())
    }.map_err(storage)?;
    decode(&raw.ok_or("SCENE_NOT_FOUND")?)
}

fn insert(db: &Connection, owner: &str, record: &Value) -> Result<(),String> {
    let draft=&record["draft"];let reference=&draft["reference"];
    db.execute("INSERT INTO personal_scene_configuration(owner_key,configuration_id,local_revision,base_scene_id,model_code,primary_class,name,record_json,pending) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(owner_key,configuration_id) DO UPDATE SET local_revision=excluded.local_revision,base_scene_id=excluded.base_scene_id,model_code=excluded.model_code,primary_class=excluded.primary_class,name=excluded.name,record_json=excluded.record_json,pending=excluded.pending",
        params![owner,record["configurationId"].as_str(),record["revision"].as_i64(),draft["baseSceneId"].as_str(),reference["modelCode"].as_str(),reference["primaryClass"].as_str(),reference["name"].as_str(),record.to_string(),owner!="LOCAL"]).map_err(storage)?;
    Ok(())
}

pub fn save(db: &mut Connection, owner: &str, id: Option<&str>, expected: Option<i64>, draft: &Value) -> Result<Value,String> {
    owner_valid(owner)?;if let Some(id)=id { identity_valid(id)?; }
    if id.is_none()!=expected.is_none() || expected.is_some_and(|n|n<1||n==i64::MAX) { return Err("SCENE_REVISION_CONFLICT".into()); }
    let id=id.map(str::to_owned).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let previous:Option<(i64,bool,Option<String>)>=tx.query_row("SELECT local_revision,deleted,record_json FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2",params![owner,id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(storage)?;
    if previous.as_ref().map(|r|r.0)!=expected || previous.as_ref().is_some_and(|r|r.1) { return Err("SCENE_REVISION_CONFLICT".into()); }
    let old=previous.as_ref().and_then(|r|r.2.as_deref()).map(decode).transpose()?;
    validate_draft(&tx,owner,draft,old.as_ref())?;
    let record=json!({"configurationId":id,"ownership":"PERSONAL","ownerUserId":if owner=="LOCAL"{Value::Null}else{json!(owner)},"revision":expected.unwrap_or(0)+1,"draft":draft});
    insert(&tx,owner,&record)?;tx.commit().map_err(storage)?;Ok(record)
}

pub fn delete(db: &mut Connection, owner: &str, id: &str, expected: i64) -> Result<(),String> {
    owner_valid(owner)?;identity_valid(id)?;
    if expected<1||expected==i64::MAX { return Err("SCENE_REVISION_CONFLICT".into()); }
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let changed=if owner=="LOCAL" {
        tx.execute("DELETE FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3 AND deleted=0",params![owner,id,expected])
    } else {
        tx.execute("UPDATE personal_scene_configuration SET local_revision=local_revision+1,record_json=NULL,deleted=1,pending=1 WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3 AND deleted=0",params![owner,id,expected])
    }.map_err(storage)?;
    if changed!=1 { return Err("SCENE_REVISION_CONFLICT".into()); }
    tx.commit().map_err(storage)
}

pub fn join(db: &mut Connection, owner: &str, id: &str, expected: i64) -> Result<Value,String> {
    owner_valid(owner)?;identity_valid(id)?;if owner=="LOCAL" { return Err("ACCOUNT_SESSION_REQUIRED".into()); }
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let local=read(&tx,"PERSONAL","LOCAL",id)?;
    if local["revision"]!=expected { return Err("SCENE_REVISION_CONFLICT".into()); }
    let existing:Option<(bool,Option<String>)>=tx.query_row("SELECT deleted,record_json FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2",params![owner,id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(storage)?;
    if let Some((deleted,raw))=existing { if deleted { return Err("SCENE_ALREADY_JOINED".into()); } return decode(&raw.ok_or("SCENE_RECORD_INVALID")?); }
    let mut record=local.clone();record["ownerUserId"]=json!(owner);record["revision"]=json!(1);
    // Joining a scene never joins its personal products implicitly.
    for rows in record["draft"]["roles"].as_object_mut().ok_or("SCENE_RECORD_INVALID")?.values_mut() {
        for item in rows.as_array_mut().ok_or("SCENE_RECORD_INVALID")? { if item["ownership"]=="PERSONAL" { item["ownerUserId"]=json!(owner); } }
    }
    validate_draft(&tx,owner,&record["draft"],None)?;
    insert(&tx,owner,&record)?;tx.commit().map_err(storage)?;Ok(record)
}

fn validate_query(model: Option<&str>,class: Option<&str>,base: Option<&str>,search: &str,limit: i64,offset: i64)->Result<(),String> {
    if !(1..=200).contains(&limit)||offset<0||search.chars().count()>500||base.is_some_and(|s|s.is_empty()||s.chars().count()>160)||
      model.is_some_and(|s|!["PV","WIND","STORAGE","CHARGING","DIESEL"].contains(&s))||class.is_some_and(|s|!["户用","工商业","集中式"].contains(&s)) { return Err("SCENE_QUERY_INVALID".into()); }
    Ok(())
}
fn list_query(source:&str,owner:&str,model:Option<&str>,class:Option<&str>,base:Option<&str>,search:&str,limit:i64,offset:i64)->Result<(String,Vec<rusqlite::types::Value>),String>{
    use rusqlite::types::Value as SqlValue;
    let mut bindings=Vec::new();let mut clauses=Vec::new();
    let table=match source {"PLATFORM"=>"platform_scene_configuration","PERSONAL"=>{bindings.push(SqlValue::Text(owner.into()));clauses.push("owner_key=?1 AND deleted=0".to_owned());"personal_scene_configuration"},_=>return Err("SCENE_QUERY_INVALID".into())};
    for(field,value)in[("model_code",model),("primary_class",class),("base_scene_id",base)]{if let Some(value)=value{bindings.push(SqlValue::Text(value.into()));clauses.push(format!("{field}=?{}",bindings.len()));}}
    if !search.is_empty(){bindings.push(SqlValue::Text(search.into()));clauses.push(format!("instr(lower(name),lower(?{}))>0",bindings.len()));}
    let predicate=if clauses.is_empty(){"1=1".into()}else{clauses.join(" AND ")};
    bindings.push(SqlValue::Integer(limit));let limit_parameter=bindings.len();bindings.push(SqlValue::Integer(offset));let offset_parameter=bindings.len();
    // Materialize only the bounded page of IDs, not every matching full record.
    // Exact predicates allow existing filter indexes; one statement preserves
    // count/page snapshot and global configuration-ID order across base scenes.
    let owner_join=if source=="PERSONAL"{"AND t.owner_key=?1"}else{""};
    let sql=format!("WITH total AS MATERIALIZED (SELECT count(*) AS n FROM {table} WHERE {predicate}),page_ids AS MATERIALIZED (SELECT configuration_id FROM {table} WHERE (SELECT n FROM total)>0 AND {predicate} ORDER BY configuration_id LIMIT ?{limit_parameter} OFFSET ?{offset_parameter}) SELECT (SELECT n FROM total),(SELECT json_group_array(json(record_json)) FROM (SELECT t.record_json FROM page_ids p JOIN {table} t ON t.configuration_id=p.configuration_id {owner_join} ORDER BY t.configuration_id))");
    Ok((sql,bindings))
}
pub fn list(db: &Connection, source: &str, owner: &str, model: Option<&str>, class: Option<&str>, base: Option<&str>, search: &str, limit: i64, offset: i64) -> Result<Value,String> {
    owner_valid(owner)?;validate_query(model,class,base,search,limit,offset)?;
    let (sql,bindings)=list_query(source,owner,model,class,base,search,limit,offset)?;
    installed(db,source)?;
    // Items and total share one SQLite snapshot and exact predicates.
    let (total,raw):(i64,String)=db.query_row(&sql,rusqlite::params_from_iter(bindings),|r|Ok((r.get(0)?,r.get(1)?))).map_err(storage)?;
    Ok(json!({"items":decode(&raw)?,"total":total}))
}

pub fn references(db:&Connection,model:Option<&str>,class:Option<&str>,base:Option<&str>,search:&str,limit:i64,offset:i64)->Result<Value,String> {
    validate_query(model,class,base,search,limit,offset)?;installed(db,"PLATFORM")?;
    let sql="WITH filtered AS MATERIALIZED (SELECT base_scene_id,reference_json FROM platform_scene_reference WHERE (?1 IS NULL OR json_extract(reference_json,'$.modelCode')=?1) AND (?2 IS NULL OR json_extract(reference_json,'$.primaryClass')=?2) AND (?3 IS NULL OR base_scene_id=?3) AND (?4='' OR instr(lower(json_extract(reference_json,'$.name')),lower(?4))>0)), page AS (SELECT reference_json FROM filtered ORDER BY json_extract(reference_json,'$.modelCode'),json_extract(reference_json,'$.primaryClass'),json_extract(reference_json,'$.order'),base_scene_id LIMIT ?5 OFFSET ?6) SELECT (SELECT count(*) FROM filtered),(SELECT json_group_array(json(reference_json)) FROM page)";
    let (total,raw):(i64,String)=db.query_row(sql,params![model,class,base,search,limit,offset],|r|Ok((r.get(0)?,r.get(1)?))).map_err(storage)?;
    Ok(json!({"items":decode(&raw)?,"total":total}))
}
pub fn unbound(db:&Connection,owner:&str,model:Option<&str>,class:Option<&str>,base:Option<&str>,search:&str,limit:i64,offset:i64)->Result<Value,String> {
    owner_valid(owner)?;validate_query(model,class,base,search,limit,offset)?;
    if owner=="LOCAL" {return Ok(json!({"items":[],"total":0}));}
    let sql="WITH filtered AS MATERIALIZED (SELECT configuration_id,record_json FROM personal_scene_configuration local WHERE owner_key='LOCAL' AND deleted=0 AND NOT EXISTS(SELECT 1 FROM personal_scene_configuration joined WHERE joined.owner_key=?1 AND joined.configuration_id=local.configuration_id) AND (?2 IS NULL OR model_code=?2) AND (?3 IS NULL OR primary_class=?3) AND (?4 IS NULL OR base_scene_id=?4) AND (?5='' OR instr(lower(name),lower(?5))>0)), page AS (SELECT record_json FROM filtered ORDER BY configuration_id LIMIT ?6 OFFSET ?7) SELECT (SELECT count(*) FROM filtered),(SELECT json_group_array(json(record_json)) FROM page)";
    let (total,raw):(i64,String)=db.query_row(sql,params![owner,model,class,base,search,limit,offset],|r|Ok((r.get(0)?,r.get(1)?))).map_err(storage)?;
    Ok(json!({"items":decode(&raw)?,"total":total}))
}
#[tauri::command]
pub async fn list_scene_references(app:tauri::AppHandle,country_code:String,account_epoch:u64,query:Query)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|{
        if query.source!="PLATFORM" {return Err("SCENE_QUERY_INVALID".into());}
        crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PLATFORM",|_|{
            references(&crate::working_draft::open_initialized_database(&path)?,query.model_code.as_deref(),query.primary_class.as_deref(),query.base_scene_id.as_deref(),query.search.as_deref().unwrap_or(""),query.limit.unwrap_or(50),query.offset.unwrap_or(0))
        })
    }).await
}
#[tauri::command]
pub async fn list_unbound_scene_configurations(app:tauri::AppHandle,country_code:String,account_epoch:u64,query:Query)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|{
        if query.source!="PERSONAL" {return Err("SCENE_QUERY_INVALID".into());}
        crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner|{
            unbound(&crate::working_draft::open_initialized_database(&path)?,owner,query.model_code.as_deref(),query.primary_class.as_deref(),query.base_scene_id.as_deref(),query.search.as_deref().unwrap_or(""),query.limit.unwrap_or(50),query.offset.unwrap_or(0))
        })
    }).await
}
#[tauri::command]
pub async fn sync_personal_scene_configurations(app:tauri::AppHandle,country_code:String,account_epoch:u64)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|{
        crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|_|Ok(Value::Null))?;
        app.state::<std::sync::Arc<crate::product_account::AccountAccess>>().sync_scenes(&path,account_epoch)
    }).await
}
#[tauri::command]
pub async fn list_scene_conflicts(app:tauri::AppHandle,country_code:String,account_epoch:u64)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner|{
        if owner=="LOCAL" {return Ok(json!({"items":[]}));}
        crate::scene_sync::conflicts(&crate::working_draft::open_initialized_database(&path)?,owner)
    })).await
}
#[tauri::command]
pub async fn resolve_scene_conflict(app:tauri::AppHandle,country_code:String,account_epoch:u64,configuration_id:String,local_revision:i64,remote_revision:i64,choice:String)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner|{
        crate::scene_sync::resolve(&mut crate::working_draft::open_initialized_database(&path)?,owner,&configuration_id,local_revision,remote_revision,&choice)?;
        Ok(Value::Null)
    })).await
}

#[tauri::command]
pub async fn list_scene_configurations(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,query:Query,sample_project_id:Option<String>)->Result<Value,String> {
    let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
    if sample {
        if query.source!="PLATFORM"{return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}
        return crate::product_account::command(app,move|_,path|{
            let db=crate::working_draft::open_initialized_database(&path)?;
            list(&db,&query.source,"LOCAL",query.model_code.as_deref(),query.primary_class.as_deref(),query.base_scene_id.as_deref(),query.search.as_deref().unwrap_or(""),query.limit.unwrap_or(50),query.offset.unwrap_or(0))
        }).await;
    }
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,&query.source,|owner| {
        let db=crate::working_draft::open_initialized_database(&path)?;
        list(&db,&query.source,owner,query.model_code.as_deref(),query.primary_class.as_deref(),query.base_scene_id.as_deref(),query.search.as_deref().unwrap_or(""),query.limit.unwrap_or(50),query.offset.unwrap_or(0))
    })).await
}
#[tauri::command]
pub async fn read_scene_configuration(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,source:String,configuration_id:String,sample_project_id:Option<String>)->Result<Value,String> {
    let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
    if sample {
        if source!="PLATFORM"{return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}
        return crate::product_account::command(app,move|_,path|read(&crate::working_draft::open_initialized_database(&path)?,&source,"LOCAL",&configuration_id)).await;
    }
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,&source,|owner| {
        read(&crate::working_draft::open_initialized_database(&path)?,&source,owner,&configuration_id)
    })).await
}
#[tauri::command]
pub async fn save_personal_scene_configuration(app:tauri::AppHandle,country_code:String,account_epoch:u64,configuration_id:Option<String>,expected_revision:Option<i64>,draft:Value)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner| {
        save(&mut crate::working_draft::open_initialized_database(&path)?,owner,configuration_id.as_deref(),expected_revision,&draft)
    })).await
}
#[tauri::command]
pub async fn delete_personal_scene_configuration(app:tauri::AppHandle,country_code:String,account_epoch:u64,configuration_id:String,expected_revision:i64)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner| {
        delete(&mut crate::working_draft::open_initialized_database(&path)?,owner,&configuration_id,expected_revision)?;Ok(Value::Null)
    })).await
}
#[tauri::command]
pub async fn join_scene_configuration_account(app:tauri::AppHandle,country_code:String,account_epoch:u64,configuration_id:String,expected_revision:i64)->Result<Value,String> {
    crate::product_account::command(app,move|app,path|crate::product_account::with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner| {
        join(&mut crate::working_draft::open_initialized_database(&path)?,owner,&configuration_id,expected_revision)
    })).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::{json,Value};
    #[test]#[ignore="isolated scale evidence only; no original database"]
    fn scene_library_scale_performance(){
        use sha2::{Digest,Sha256};use std::time::Instant;
        fn legacy(db:&Connection,model:Option<&str>,class:Option<&str>,base:Option<&str>,search:&str,offset:i64)->Value{
            let sql="WITH filtered AS MATERIALIZED (SELECT configuration_id,record_json FROM platform_scene_configuration WHERE 1=1 AND (?2 IS NULL OR model_code=?2) AND (?3 IS NULL OR primary_class=?3) AND (?4 IS NULL OR base_scene_id=?4) AND (?5='' OR instr(lower(name),lower(?5))>0)),page AS (SELECT record_json FROM filtered ORDER BY configuration_id LIMIT ?6 OFFSET ?7) SELECT (SELECT count(*) FROM filtered),(SELECT json_group_array(json(record_json)) FROM page)";
            let(total,raw):(i64,String)=db.query_row(sql,params!["LOCAL",model,class,base,search,50,offset],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();json!({"total":total,"items":decode(&raw).unwrap()})
        }
        fn elapsed<T>(action:impl FnOnce()->T)->(T,u128){let start=Instant::now();let value=action();(value,start.elapsed().as_micros())}
        for(scenes,products,personal)in[(54usize,688usize,2usize),(1000,6880,100),(10000,20000,1000)]{
            let directory=tempfile::tempdir().unwrap();let path=directory.path().join("synthetic.sqlite3");let mut db=crate::working_draft::open_database(&path).unwrap();
            let draft=seed(&db);let mut input=Sha256::new();let transaction=db.transaction().unwrap();
            for i in 0..products{let id=format!("SYNTH-P-{i:06}");let record=json!({"productId":id,"revision":1,"status":"PUBLISHED","ownership":"PLATFORM","ownerUserId":null,"configurationVersion":"synthetic","priceVersion":"synthetic","draft":{"name":format!("Synthetic {i}"),"model":id,"description":"x".repeat(4096)}});input.update(record.to_string());transaction.execute("INSERT INTO platform_product_current VALUES(?1,'PV_MODULE','','',?2,?1,?3)",params![id,record["draft"]["name"].as_str(),record.to_string()]).unwrap();}
            for i in 0..scenes{let id=format!("00000000-0000-4000-8000-{i:012}");let model=["PV","WIND","STORAGE","CHARGING","DIESEL"][i%5];let class=["工商业","户用","集中式"][i%3];let base=format!("SYNTH-{model}-{}",i%10);let refs:Vec<_>=(0..20).map(|n|json!({"productId":format!("SYNTH-P-{:06}",(i*3+n)%products),"ownership":"PLATFORM","ownerUserId":null})).collect();let mut reference=draft["reference"].clone();reference["sceneId"]=json!(base);reference["modelCode"]=json!(model);reference["primaryClass"]=json!(class);reference["name"]=json!(format!("Synthetic {i}%"));reference["conditions"]=json!("x".repeat(2048));
                let record=json!({"configurationId":id,"ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","baseSceneId":base,"reference":reference,"roles":{"PV_MODULE":refs},"ruleVersion":"synthetic","updatedBy":"synthetic"});input.update(record.to_string());
                transaction.execute("INSERT INTO platform_scene_configuration VALUES(?1,?2,?3,?4,?5,?6)",params![id,base,model,class,reference["name"].as_str(),record.to_string()]).unwrap();
            }
            for i in 0..personal{let id=format!("10000000-0000-4000-8000-{i:012}");let record=json!({"configurationId":id,"ownership":"PERSONAL","ownerUserId":null,"revision":1,"draft":draft});input.update(record.to_string());transaction.execute("INSERT INTO personal_scene_configuration(owner_key,configuration_id,local_revision,base_scene_id,model_code,primary_class,name,record_json) VALUES('LOCAL',?1,1,'PV-C-GENERAL','PV','工商业','Synthetic',?2)",params![id,record.to_string()]).unwrap();}
            transaction.execute("UPDATE platform_scene_configuration_head SET installed=1",[]).unwrap();transaction.commit().unwrap();drop(db);
            let (before,open_before)=elapsed(||crate::working_draft::open_initialized_database(&path).unwrap());let (after,open_after)=elapsed(||crate::working_draft::open_initialized_database(&path).unwrap());
            let mut measurements=Vec::new();for(model,class,base,search,offset)in[(None,None,None,"",0),(Some("PV"),Some("工商业"),None,"",0),(Some("PV"),Some("工商业"),Some("SYNTH-PV-0"),"",0),(None,None,None,"%",0),(None,None,None,"",50),(None,None,None,"absent",0)]{
                let (old,first_before)=elapsed(||legacy(&before,model,class,base,search,offset));let(new,first_after)=elapsed(||list(&after,"PLATFORM","LOCAL",model,class,base,search,50,offset).unwrap());assert_eq!(old,new);
                let mut warm_before=Vec::new();let mut warm_after=Vec::new();for _ in 0..7{warm_before.push(elapsed(||legacy(&before,model,class,base,search,offset)).1);warm_after.push(elapsed(||list(&after,"PLATFORM","LOCAL",model,class,base,search,50,offset).unwrap()).1);}warm_before.sort();warm_after.sort();
                let(sql,bindings)=list_query("PLATFORM","LOCAL",model,class,base,search,50,offset).unwrap();let plan=after.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap().query_map(rusqlite::params_from_iter(bindings),|r|r.get::<_,String>(3)).unwrap().collect::<Result<Vec<_>,_>>().unwrap();
                measurements.push(json!({"model":model,"class":class,"base":base,"search":search,"offset":offset,"total":new["total"],"payloadBytes":new.to_string().len(),"firstBeforeUs":first_before,"firstAfterUs":first_after,"warmBeforeMedianUs":warm_before[3],"warmAfterMedianUs":warm_after[3],"afterPlan":plan,"sameResult":true}));
            }
            let mut personal_measurements=Vec::new();
            for(owner,search,offset)in[("LOCAL","",0),("LOCAL","",50),("LOCAL","Synthetic",0),("LOCAL","absent",0),("00000000-0000-4000-8000-000000000009","",0)]{
                let sql="WITH filtered AS MATERIALIZED (SELECT configuration_id,record_json FROM personal_scene_configuration WHERE owner_key=?1 AND deleted=0 AND (?2 IS NULL OR model_code=?2) AND (?3 IS NULL OR primary_class=?3) AND (?4 IS NULL OR base_scene_id=?4) AND (?5='' OR instr(lower(name),lower(?5))>0)),page AS (SELECT record_json FROM filtered ORDER BY configuration_id LIMIT ?6 OFFSET ?7) SELECT (SELECT count(*) FROM filtered),(SELECT json_group_array(json(record_json)) FROM page)";
                let old_query=||{let(total,raw):(i64,String)=before.query_row(sql,params![owner,"PV","工商业",Option::<String>::None,search,50,offset],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();json!({"items":decode(&raw).unwrap(),"total":total})};
                let(new,after_us)=elapsed(||list(&after,"PERSONAL",owner,Some("PV"),Some("工商业"),None,search,50,offset).unwrap());let(old,before_us)=elapsed(old_query);assert_eq!(old,new);assert_eq!(new["total"],if owner=="LOCAL"&&search!="absent"{personal}else{0});
                let mut warm_before=Vec::new();let mut warm_after=Vec::new();for _ in 0..7{warm_before.push(elapsed(old_query).1);warm_after.push(elapsed(||list(&after,"PERSONAL",owner,Some("PV"),Some("工商业"),None,search,50,offset).unwrap()).1);}warm_before.sort();warm_after.sort();
                personal_measurements.push(json!({"owner":owner,"search":search,"offset":offset,"sameResult":true,"total":new["total"],"beforeUs":before_us,"afterUs":after_us,"warmBeforeMedianUs":warm_before[3],"warmAfterMedianUs":warm_after[3]}));
            }
            let page=list(&after,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap();let refs:Vec<_>=page["items"].as_array().unwrap().iter().flat_map(|r|r["roles"]["PV_MODULE"].as_array().unwrap().iter().take(3).cloned()).collect();
            let (old_names,before_summary)=elapsed(||refs.iter().map(|reference|{let connection=crate::working_draft::open_initialized_database(&path).unwrap();let product=crate::product_catalog::read(&connection,"PLATFORM","LOCAL",reference["productId"].as_str().unwrap()).unwrap();format!("{} {}",product["draft"]["name"].as_str().unwrap(),product["draft"]["model"].as_str().unwrap())}).collect::<Vec<_>>());
            let (summaries,after_summary)=elapsed(||{let connection=crate::working_draft::open_initialized_database(&path).unwrap();crate::product_catalog::read_summaries(&connection,"LOCAL",serde_json::from_value(json!(refs)).unwrap(),None).unwrap()});
            let new_names:Vec<_>=summaries.as_array().unwrap().iter().map(|p|format!("{} {}",p["name"].as_str().unwrap(),p["model"].as_str().unwrap())).collect();assert_eq!(old_names,new_names);
            let(detail,detail_us)=elapsed(||read(&after,"PLATFORM","LOCAL",page["items"][0]["configurationId"].as_str().unwrap()).unwrap());assert_eq!(detail,page["items"][0]);assert_eq!(detail["roles"]["PV_MODULE"].as_array().unwrap().len(),20);
            println!("PERF_JSON {}",json!({"synthetic":true,"scenes":scenes,"personalScenes":personal,"products":products,"inputSha256":format!("{:x}",input.finalize()),"databaseBytes":std::fs::metadata(&path).unwrap().len(),"openBeforeUs":open_before,"openAfterUs":open_after,"queries":measurements,"personalQueries":personal_measurements,"summaryBeforeUs":before_summary,"summaryAfterUs":after_summary,"summaryBeforeCalls":refs.len(),"summaryAfterCalls":1,"summaryPayloadBytes":summaries.to_string().len(),"detailUs":detail_us,"detailRolesComplete":true,"nativeBoundary":"repository plus initialized connection, no Tauri IPC/account guard; SQL + serde in list; OS cache not cold"}));
        }
    }
    #[test]fn scene_library_indexed_exact_filters_use_existing_index(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        for(source,index)in[("PLATFORM","platform_scene_configuration_filter"),("PERSONAL","personal_scene_configuration_filter")]{
            let(sql,bindings)=list_query(source,"LOCAL",Some("PV"),Some("工商业"),Some("PV-C-GENERAL"),"",50,0).unwrap();
            let plans=db.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap().query_map(rusqlite::params_from_iter(bindings),|row|row.get::<_,String>(3)).unwrap().collect::<Result<Vec<_>,_>>().unwrap();
            assert!(plans.iter().any(|p|p.contains(index)&&p.contains("model_code=?")&&p.contains("primary_class=?")&&p.contains("base_scene_id=?")),"{plans:?}");
            assert!(!plans.iter().any(|p|p.contains("MATERIALIZE filtered")),"{plans:?}");
        }
    }

    #[test]fn scene_library_reference_paging_uses_full_source_not_configuration_rows() {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        assert_eq!(references(&db,Some("PV"),Some("工商业"),None,"",20,0).unwrap_err(),"SCENE_CACHE_NOT_INSTALLED");
        db.execute("UPDATE platform_scene_configuration_head SET installed=1",[]).unwrap();
        let page=references(&db,Some("PV"),Some("工商业"),Some("PV-C-GENERAL"),"一般",20,0).unwrap();
        assert_eq!(page,json!({"items":[draft["reference"]],"total":1}));
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",20,0).unwrap()["total"],0);
        assert_eq!(references(&db,Some("WIND"),Some("工商业"),None,"",20,0).unwrap()["total"],0);
        assert_eq!(references(&db,None,None,None,"%",20,0).unwrap()["total"],0);
        assert_eq!(references(&db,None,None,None,"",20,1).unwrap(),json!({"items":[],"total":1}));
        assert!(references(&db,Some("ANY"),None,None,"",20,0).is_err());
        assert!(references(&db,None,None,None,"",0,0).is_err());
    }
    #[test]fn scene_library_unbound_paging_does_not_rejoin_account_tombstone_or_hide_other_owner() {
        const A:&str="00000000-0000-0000-0000-000000000001";const B:&str="00000000-0000-0000-0000-000000000002";
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        let first=save(&mut db,"LOCAL",None,None,&draft).unwrap();let second=save(&mut db,"LOCAL",None,None,&draft).unwrap();
        join(&mut db,A,first["configurationId"].as_str().unwrap(),1).unwrap();delete(&mut db,A,first["configurationId"].as_str().unwrap(),1).unwrap();
        let page=unbound(&db,A,Some("PV"),Some("工商业"),Some("PV-C-GENERAL"),"",20,0).unwrap();
        assert_eq!(page,json!({"items":[second],"total":1}));
        assert_eq!(unbound(&db,B,None,None,None,"",1,0).unwrap()["total"],2);
        assert_eq!(unbound(&db,B,None,None,None,"",1,1).unwrap()["items"].as_array().unwrap().len(),1);
        assert_eq!(unbound(&db,"LOCAL",None,None,None,"",20,0).unwrap(),json!({"items":[],"total":0}));
        assert_eq!(read(&db,"PERSONAL","LOCAL",first["configurationId"].as_str().unwrap()).unwrap(),first);
    }

    #[test]
    fn scene_metadata_original_transaction_install_reopen_and_bad_batch_rollback() {
        let directory=tempfile::tempdir().unwrap();let path=directory.path().join("metadata.sqlite3");
        let mut db=crate::working_draft::open_database(&path).unwrap();let draft=seed(&db);
        let reference=draft["reference"].clone();
        let config=json!({"configurationId":"00000000-0000-4000-8000-000000000031","baseSceneId":"PV-C-GENERAL",
            "ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","reference":reference,
            "roles":draft["roles"],"ruleVersion":"rule-1","updatedBy":"synthetic-admin"});
        let previous=metadata_state(&db).unwrap();assert_eq!(previous,json!({"revision":0,"installed":false}));
        {let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
         crate::product_catalog::apply_platform_in_transaction(&tx,0,0,&[],1,&[]).unwrap();
         apply_metadata_in_transaction(&tx,&previous,1,&[reference.clone()],&[json!({"configurationId":config["configurationId"],"revision":1,"current":config})]).unwrap();
         tx.commit().unwrap();}
        assert_eq!(metadata_state(&db).unwrap(),json!({"revision":1,"installed":true}));
        assert_eq!(read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap(),config);
        let local=save(&mut db,"LOCAL",None,None,&draft).unwrap();
        drop(db);let mut db=crate::working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap(),config);
        let mut forged=reference.clone();forged["parameters"]=json!({"ratedPowerWp":"650"});
        {let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
         crate::product_catalog::apply_platform_in_transaction(&tx,0,0,&[],2,&[]).unwrap();
         assert!(apply_metadata_in_transaction(&tx,&json!({"revision":1,"installed":true}),2,&[forged],&[]).is_err());}
        assert_eq!(crate::product_catalog::head(&db).unwrap()["sceneRevision"],1);
        assert_eq!(metadata_state(&db).unwrap()["revision"],1);
        assert_eq!(read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap(),config);
        {let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
         crate::product_catalog::apply_platform_in_transaction(&tx,0,0,&[],2,&[]).unwrap();
         apply_metadata_in_transaction(&tx,&json!({"revision":1,"installed":true}),2,&[reference],
             &[json!({"configurationId":config["configurationId"],"revision":2,"current":null})]).unwrap();tx.commit().unwrap();}
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);
        assert_eq!(read(&db,"PERSONAL","LOCAL",local["configurationId"].as_str().unwrap()).unwrap(),local);
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
        assert_eq!(apply_metadata_in_transaction(&tx,&previous,2,&[],&[]).unwrap_err(),"SCENE_UPDATE_CONFLICT");
    }

    #[test]
    fn scene_metadata_reference_install_is_not_empty_configuration_or_current_product_availability() {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        db.execute("DELETE FROM platform_product_current",[]).unwrap();
        let reference=draft["reference"].clone();
        let config=json!({"configurationId":"00000000-0000-4000-8000-000000000032","baseSceneId":"PV-C-GENERAL",
            "ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","reference":reference,
            "roles":draft["roles"],"ruleVersion":"rule-1","updatedBy":"synthetic-admin"});
        {let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
         apply_metadata_in_transaction(&tx,&json!({"revision":0,"installed":false}),0,&[reference.clone()],&[]).unwrap();tx.commit().unwrap();}
        assert_eq!(metadata_state(&db).unwrap(),json!({"revision":0,"installed":true}));
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);
        assert!(save(&mut db,"LOCAL",None,None,&draft).is_err());
        {let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
         apply_metadata_in_transaction(&tx,&json!({"revision":0,"installed":true}),1,&[reference],
            &[json!({"configurationId":config["configurationId"],"revision":1,"current":config})]).unwrap();tx.commit().unwrap();}
        assert_eq!(read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap(),config);
        assert!(save(&mut db,"LOCAL",None,None,&draft).is_err()); // Unavailable identities are retained, never silently substituted/new-selected.
    }

    fn seed(db:&Connection)->Value {
        let reference=json!({"sceneId":"PV-C-GENERAL","name":"一般工商业光伏","modelCode":"PV","primaryClass":"工商业","order":1,
          "sourceVersion":"V1.0.1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":["TEST-MODULE"]},
          "manualOnlyProductIds":[],"conditions":"保留原专业条件","taxonomyVersion":"V1.0","taxonomySha256":"b".repeat(64),
          "taxonomyDocumentId":"SCENE-TAXONOMY-001","mappingDocumentId":"SCENE-PRODUCT-MAP-001","taxonomyLine":10,"mappingLine":20});
        db.execute("INSERT INTO platform_scene_reference VALUES('PV-C-GENERAL',?1)",[reference.to_string()]).unwrap();
        let product=json!({"productId":"TEST-MODULE","revision":1,"status":"PUBLISHED","ownership":"PLATFORM","ownerUserId":null,
          "configurationVersion":"config-test","priceVersion":"price-test","draft":{"name":"原组件","category":"PV_MODULE","subcategory":"","brand":"原品牌","model":"","description":"",
          "parameters":{"kind":"PV_MODULE"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null}}});
        db.execute("INSERT INTO platform_product_current VALUES('TEST-MODULE','PV_MODULE','','原品牌','原组件','',?1)",[product.to_string()]).unwrap();
        json!({"baseSceneId":"PV-C-GENERAL","reference":reference,"roles":{"PV_MODULE":[{"productId":"TEST-MODULE","ownership":"PLATFORM","ownerUserId":null}]}})
    }

    #[test]
    fn scene_library_local_save_cas_reopen_and_delete_never_copy_product_facts() {
        let directory=tempfile::tempdir().unwrap();let path=directory.path().join("scene.sqlite3");
        let mut db=crate::working_draft::open_database(&path).unwrap();let draft=seed(&db);
        let product=crate::product_catalog::read(&db,"PLATFORM","LOCAL","TEST-MODULE").unwrap();
        let saved=save(&mut db,"LOCAL",None,None,&draft).unwrap();let id=saved["configurationId"].as_str().unwrap().to_owned();
        assert_eq!(saved["draft"],draft);assert_eq!(saved["revision"],1);assert!(saved["ownerUserId"].is_null());
        assert!(!saved.to_string().contains("unitPrice"));
        let mut changed=draft.clone();changed["roles"]["PV_MODULE"]=json!([]);
        assert_eq!(save(&mut db,"LOCAL",Some(&id),Some(1),&changed).unwrap()["revision"],2);
        assert_eq!(save(&mut db,"LOCAL",Some(&id),Some(1),&draft).unwrap_err(),"SCENE_REVISION_CONFLICT");
        drop(db);let mut db=crate::working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(read(&db,"PERSONAL","LOCAL",&id).unwrap()["draft"],changed);
        assert_eq!(list(&db,"PERSONAL","LOCAL",None,None,None,"",50,0).unwrap()["total"],1);
        assert_eq!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","TEST-MODULE").unwrap(),product);
        assert_eq!(db.query_row("SELECT count(*) FROM personal_product",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        delete(&mut db,"LOCAL",&id,2).unwrap();assert!(read(&db,"PERSONAL","LOCAL",&id).is_err());
        assert_eq!(list(&db,"PERSONAL","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);
    }

    #[test]
    fn scene_library_manual_only_configuration_installs_copies_joins_and_reopens_without_automatic_candidates() {
        let directory=tempfile::tempdir().unwrap();let path=directory.path().join("manual-choice.sqlite3");
        let mut db=crate::working_draft::open_database(&path).unwrap();let mut draft=seed(&db);
        draft["reference"]["roles"]["PV_MODULE"]=json!([]);
        draft["reference"]["manualOnlyProductIds"]=json!(["TEST-MODULE"]);
        let config=json!({"configurationId":"00000000-0000-0000-0000-000000000009","baseSceneId":draft["baseSceneId"],
            "ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","reference":draft["reference"],
            "roles":draft["roles"],"ruleVersion":"manual-config","updatedBy":"SYNTHETIC-admin"});
        {let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
         apply_metadata_in_transaction(&tx,&json!({"revision":0,"installed":false}),1,&[draft["reference"].clone()],
            &[json!({"configurationId":config["configurationId"],"revision":1,"current":config})]).unwrap();tx.commit().unwrap();}
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],1);
        assert_eq!(read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap(),config);
        let local=save(&mut db,"LOCAL",None,None,&draft).unwrap();let id=local["configurationId"].as_str().unwrap().to_owned();
        let owner="00000000-0000-0000-0000-000000000001";
        let joined=join(&mut db,owner,&id,1).unwrap();assert_eq!(joined["draft"],draft);
        drop(db);let db=crate::working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(read(&db,"PERSONAL","LOCAL",&id).unwrap()["draft"],draft);
        assert_eq!(read(&db,"PERSONAL",owner,&id).unwrap()["draft"],draft);
        assert!(read(&db,"PERSONAL","00000000-0000-0000-0000-000000000002",&id).is_err());
        assert_eq!(draft["reference"]["roles"]["PV_MODULE"],json!([]));
        assert_eq!(draft["reference"]["manualOnlyProductIds"],json!(["TEST-MODULE"]));
    }

    #[test]
    #[ignore = "requires the freshly captured owned-PG summary fixture"]
    fn scene_library_pg_summary_order_matches_native_install_read_and_serialization() {
        let path=std::env::var_os("YHC_SCENE_ORDER_FIXTURE").expect("fresh owned-PG fixture required");
        let fixture:Value=serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let config=&fixture["configuration"];
        let mut db=crate::working_draft::open_database(std::path::Path::new(":memory:")).unwrap();
        for product in fixture["products"].as_array().unwrap() {
            db.execute("INSERT INTO platform_product_current VALUES(?1,?2,'','','','',?3)",rusqlite::params![product["productId"].as_str().unwrap(),product["draft"]["category"].as_str().unwrap(),product.to_string()]).unwrap();
        }
        {let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
         apply_metadata_in_transaction(&tx,&json!({"revision":0,"installed":false}),1,&[config["reference"].clone()],
            &[json!({"configurationId":config["configurationId"],"revision":config["revision"],"current":config})]).unwrap();tx.commit().unwrap();}
        let native=read(&db,"PLATFORM","LOCAL",config["configurationId"].as_str().unwrap()).unwrap();
        let serialized:Value=serde_json::from_str(&native.to_string()).unwrap();
        let roles=serialized["roles"].as_object().unwrap();
        assert_eq!(roles.keys().map(String::as_str).collect::<Vec<_>>(),vec!["PV_MODULE","WIND"]);
        let native_first:Vec<_>=roles.values().flat_map(|refs|refs.as_array().unwrap()).take(3).map(|r|r["productId"].clone()).collect();
        let pg_first:Vec<_>=fixture["productSummary"].as_array().unwrap().iter().map(|r|r["productId"].clone()).collect();
        assert_eq!(native_first,pg_first);
        assert_eq!(native["roles"],config["roles"]);
        println!("owned-PG -> Native SQLite install/read -> serialized roles: first-three identities equal; full role arrays preserved");
    }

    #[test]
    fn scene_library_owner_partition_and_explicit_join_retain_local_original() {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        let a="00000000-0000-0000-0000-000000000001";let b="00000000-0000-0000-0000-000000000002";
        let local=save(&mut db,"LOCAL",None,None,&draft).unwrap();let id=local["configurationId"].as_str().unwrap();
        assert!(read(&db,"PERSONAL",a,id).is_err());assert_eq!(list(&db,"PERSONAL",a,None,None,None,"",50,0).unwrap()["total"],0);
        let joined=join(&mut db,a,id,1).unwrap();assert_eq!(joined["ownerUserId"],a);assert_eq!(joined["revision"],1);
        assert_eq!(join(&mut db,a,id,1).unwrap(),joined);assert_eq!(read(&db,"PERSONAL","LOCAL",id).unwrap(),local);
        assert!(read(&db,"PERSONAL",b,id).is_err());assert!(delete(&mut db,b,id,1).is_err());
        delete(&mut db,a,id,1).unwrap();assert!(read(&db,"PERSONAL",a,id).is_err());
        assert_eq!(db.query_row("SELECT deleted,pending,record_json FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2",rusqlite::params![a,id],|r|Ok((r.get::<_,bool>(0)?,r.get::<_,bool>(1)?,r.get::<_,Option<String>>(2)?))).unwrap(),(true,true,None));
        assert_eq!(read(&db,"PERSONAL","LOCAL",id).unwrap(),local);
    }

    #[test]
    fn scene_library_saved_unavailable_reference_is_preserved_but_new_selection_is_rejected() {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        let saved=save(&mut db,"LOCAL",None,None,&draft).unwrap();let id=saved["configurationId"].as_str().unwrap();
        db.execute("DELETE FROM platform_product_current WHERE product_id='TEST-MODULE'",[]).unwrap();
        let changed=save(&mut db,"LOCAL",Some(id),Some(1),&draft).unwrap();assert_eq!(changed["draft"],draft);
        assert_eq!(save(&mut db,"LOCAL",None,None,&draft).unwrap_err(),"SCENE_REFERENCE_CONFLICT");
        let mut erased=draft.clone();erased["reference"]["conditions"]=json!("erase");
        assert!(save(&mut db,"LOCAL",Some(id),Some(2),&erased).is_err());
        assert_eq!(read(&db,"PERSONAL","LOCAL",id).unwrap(),changed);
    }

    #[test]
    fn scene_library_query_rejects_client_owner_and_preserves_exact_three_dimensions() {
        // Compile the concrete IPC entrypoints, not an unconnected substitute port.
        let _=list_scene_configurations;let _=read_scene_configuration;let _=save_personal_scene_configuration;
        let _=delete_personal_scene_configuration;let _=join_scene_configuration_account;
        let q:Query=serde_json::from_value(json!({"source":"PERSONAL","modelCode":"PV","primaryClass":"工商业","baseSceneId":"PV-C-GENERAL","search":"%","limit":1,"offset":0})).unwrap();
        assert_eq!(q.model_code.as_deref(),Some("PV"));assert_eq!(q.base_scene_id.as_deref(),Some("PV-C-GENERAL"));
        assert!(serde_json::from_value::<Query>(json!({"source":"PERSONAL","ownerUserId":"forged"})).is_err());
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let draft=seed(&db);
        save(&mut db,"LOCAL",None,None,&draft).unwrap();
        assert_eq!(list(&db,&q.source,"LOCAL",q.model_code.as_deref(),q.primary_class.as_deref(),q.base_scene_id.as_deref(),q.search.as_deref().unwrap(),1,0).unwrap()["total"],0);
        assert_eq!(list(&db,"PERSONAL","LOCAL",Some("PV"),Some("工商业"),Some("PV-C-GENERAL"),"",1,0).unwrap()["total"],1);
        assert_eq!(list(&db,"PERSONAL","LOCAL",Some("WIND"),None,None,"",1,0).unwrap()["total"],0);
        assert!(list(&db,"TEAM","LOCAL",None,None,None,"",50,0).is_err());
    }

    #[test]
    fn scene_library_uninstalled_platform_cache_is_not_a_false_empty_library() {
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap_err(),"SCENE_CACHE_NOT_INSTALLED");
        assert_eq!(read(&db,"PLATFORM","LOCAL","00000000-0000-0000-0000-000000000001").unwrap_err(),"SCENE_CACHE_NOT_INSTALLED");
        db.execute("UPDATE platform_scene_configuration_head SET installed=1 WHERE singleton=1",[]).unwrap();
        assert_eq!(list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);
    }

    #[test]
    fn scene_library_migration_registration_is_additive_and_repeatable() {
        let mut db = Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        db.execute_batch("CREATE TABLE test_old_scene_asset(id TEXT PRIMARY KEY,value TEXT);INSERT INTO test_old_scene_asset VALUES('saved','retain');").unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version='000024_scene_configuration_private'", [], |r|r.get::<_,i64>(0)).unwrap(),1);
        assert_eq!(db.query_row("SELECT count(*) FROM personal_scene_configuration", [], |r|r.get::<_,i64>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_scene_configuration", [], |r|r.get::<_,i64>(0)).unwrap(),0);
        crate::working_draft::apply_migrations(&mut db).unwrap();
        assert_eq!(db.query_row("SELECT value FROM test_old_scene_asset WHERE id='saved'", [], |r|r.get::<_,String>(0)).unwrap(),"retain");
        assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version='000024_scene_configuration_private'", [], |r|r.get::<_,i64>(0)).unwrap(),1);
    }

    #[test]
    fn scene_library_migration_failure_rolls_back_new_tables_and_keeps_old_assets() {
        let mut db=Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        // Owned test DB only: simulate the previous initialized store plus one conflicting table.
        db.execute_batch("DROP TABLE IF EXISTS personal_scene_configuration;DROP TABLE IF EXISTS platform_scene_configuration;DROP TABLE IF EXISTS scene_private_sync_head;DROP TABLE IF EXISTS platform_scene_configuration_head;DROP TABLE IF EXISTS platform_scene_reference;DELETE FROM schema_migration WHERE version='000024_scene_configuration_private';CREATE TABLE personal_scene_configuration(old_value TEXT);CREATE TABLE test_scene_preexisting(value TEXT);INSERT INTO test_scene_preexisting VALUES('preserve');").unwrap();
        assert!(crate::working_draft::apply_migrations(&mut db).is_err());
        assert!(db.is_autocommit());
        assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version='000024_scene_configuration_private'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE name='platform_scene_configuration'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT value FROM test_scene_preexisting",[],|r|r.get::<_,String>(0)).unwrap(),"preserve");
    }
}
