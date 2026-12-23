//! The existing V1 export protocol, qualified before any local installation.
//! Owns transport only. Normal domain readers retain all business validation.
use super::*;
use rusqlite::{params_from_iter,types::Value as SqlValue};
use std::io::Cursor;
#[path="cloud_project_transfer/strict_zip.rs"] mod strict_zip;
#[path="cloud_project_transfer/directory_guard.rs"] pub(super) mod directory_guard;
const BAD:&str="CLOUD_PROJECT_FULL_PACKAGE_INVALID";
const MAX_EXPANDED:u64=256*1024*1024;
const MAX_MEMBERS:usize=8192;
fn bad<T>(_:T)->String{BAD.into()}
type Records=BTreeMap<String,Vec<Value>>;
struct Block {id:String,encoding:String,decoded:i64,payload:Vec<u8>,sha:String}
pub(super) struct PreparedTransfer {
    db:Connection,
    project:String,
    pub(super) digest:String,
    scopes:Vec<String>,
    records:Records,
    blocks:Vec<Block>,
    entries:BTreeMap<String,Vec<u8>>,
    _temporary:tempfile::TempDir,
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture()->(tempfile::TempDir,NamedTempFile,String,String,String){
        let root=tempfile::tempdir().unwrap();let path=root.path().join("source.sqlite3");
        let db=working_draft::open_database(&path).unwrap();let project=Uuid::new_v4().to_string();let owner=Uuid::new_v4().to_string();
        db.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE','2026-12-01T00:00:00.000Z')",[&project]).unwrap();
        db.execute("INSERT INTO project_working_draft VALUES(?1,1,?2,'2026-12-01T00:00:00.000Z')",rusqlite::params![project,json!({"schemaVersion":1,"projectName":"Synthetic full transfer","objectiveText":"No calculation"}).to_string()]).unwrap();
        let (package,digest,_)=build_package(&db,&path,&project,vec![]).unwrap();(root,package,digest,project,owner)
    }
    #[test]
    fn published_full_cloud_format_ignores_unrelated_broken_legacy_rows_but_rejects_actual_edits(){
        let(root,package,digest,project,owner)=fixture();let path=root.path().join("received.sqlite3");let mut db=working_draft::open_database(&path).unwrap();
        let prepared=PreparedTransfer::read_owned(&package,&project).unwrap();assert!(prepared.install(&mut db,&path,&owner).unwrap());
        db.execute_batch("PRAGMA foreign_keys=OFF").unwrap();
        db.execute_batch("CREATE TABLE legacy_unrelated_parent(id TEXT PRIMARY KEY);CREATE TABLE legacy_unrelated_child(id TEXT REFERENCES legacy_unrelated_parent(id));INSERT INTO legacy_unrelated_child VALUES('orphan');").unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        prepared.verify_saved(&db,&path,&owner).expect("an unrelated old row must not block a qualified project");
        assert!(!prepared.install(&mut db,&path,&owner).unwrap());
        assert!(prepared.verify_saved(&db,&path,&Uuid::new_v4().to_string()).is_err());
        db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project]).unwrap();
        assert_eq!(prepared.verify_saved(&db,&path,&owner).unwrap_err(),"TEMPORARY_LOCAL_DRAFT_CONFLICT");
        assert_eq!(prepared.digest,digest);
    }
    #[test]
    fn published_full_cloud_format_keeps_the_sealed_normal_v1_conversion_exception(){
        let(root,package,digest,project,owner)=fixture();let path=root.path().join("received.sqlite3");let mut db=working_draft::open_database(&path).unwrap();
        let prepared=PreparedTransfer::read_owned(&package,&project).unwrap();prepared.install(&mut db,&path,&owner).unwrap();
        let version=Uuid::new_v4().to_string();retain_temporary_package(&path,&owner,&version,&digest,&package).unwrap();
        working_draft::resume_empty_enterprise_workspace_observed(&mut db,&project,"CN",|a,b|record_temporary_resume(&path,&owner,&project,&digest,a,b).unwrap()).unwrap();
        prepared.verify_saved(&db,&path,&owner).expect("the existing sealed normal-open conversion is not an edit");
        db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project]).unwrap();
        assert!(prepared.verify_saved(&db,&path,&owner).is_err(),"a later save still changes the exact saved snapshot");
    }
    #[test]
    fn published_full_cloud_format_rejects_missing_foreign_and_unreferenced_members_before_install(){
        let(_root,package,_,project,_owner)=fixture();
        for variant in 0..5{
            let mut src=zip::ZipArchive::new(package.reopen().unwrap()).unwrap();let mut target=NamedTempFile::new().unwrap();
            {let mut zip=ZipWriter::new(target.as_file_mut());for i in 0..src.len(){let mut entry=src.by_index(i).unwrap();let name=entry.name().to_owned();
                if variant==0&&name=="records/project_version.jsonl"{continue;}
                let mut bytes=Vec::new();entry.read_to_end(&mut bytes).unwrap();
                if variant==1&&name=="records/project.jsonl"{let text=String::from_utf8(bytes).unwrap();bytes=text.replace(&project,&Uuid::new_v4().to_string()).into_bytes();}
                if variant==4&&name=="project.json"{let mut meta:Value=serde_json::from_slice(&bytes).unwrap();meta.as_object_mut().unwrap().remove("scopeState");bytes=serde_json::to_vec(&meta).unwrap();}
                zip.start_file(name,SimpleFileOptions::default()).unwrap();zip.write_all(&bytes).unwrap();
            }
            if variant==2{zip.start_file("records/auth_session.jsonl",SimpleFileOptions::default()).unwrap();zip.write_all(b"{}").unwrap();}
            if variant==3{zip.start_file(format!("attachments/{}","a".repeat(64)),SimpleFileOptions::default()).unwrap();zip.write_all(b"orphan").unwrap();}
            zip.finish().unwrap();}
            assert!(PreparedTransfer::read_owned(&target,&project).is_err(),"variant {variant} must remain unreceivable");
        }
    }
    #[test]
    fn published_full_cloud_format_does_not_resurrect_removed_scopes(){
        let(root,package,_,project,owner)=fixture();let path=root.path().join("received.sqlite3");
        let prepared=PreparedTransfer::read_owned(&package,&project).unwrap();let mut target=working_draft::open_database(&path).unwrap();prepared.install(&mut target,&path,&owner).unwrap();
        target.execute("INSERT INTO project_removal VALUES(?1,'2026-12-01T00:00:00.000Z')",[&project]).unwrap();
        assert!(prepared.verify_saved(&target,&path,&owner).is_err());
        let source_path=root.path().join("source.sqlite3");let source=working_draft::open_database(&source_path).unwrap();
        source.execute("INSERT INTO project_removal VALUES(?1,'2026-12-01T00:00:00.000Z')",[&project]).unwrap();
        assert_eq!(build_package(&source,&source_path,&project,vec![]).err().unwrap(),"CLOUD_PROJECT_NOT_UPLOADABLE");
        source.execute("DELETE FROM project_removal WHERE project_id=?1",[&project]).unwrap();
        let child=Uuid::new_v4().to_string();
        source.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES(?1,'SINGLE_ENTERPRISE','2026-12-01T00:00:00.000Z')",[&child]).unwrap();
        source.execute("INSERT INTO project_working_draft SELECT ?2,revision,draft_json,saved_at FROM project_working_draft WHERE project_id=?1",rusqlite::params![project,child]).unwrap();
        source.execute("INSERT INTO project_meter_scope VALUES(?1,?1,1,'root')",[&project]).unwrap();
        source.execute("INSERT INTO project_meter_scope VALUES(?1,?2,2,'child')",rusqlite::params![project,child]).unwrap();
        assert!(build_package(&source,&source_path,&project,vec![]).is_ok());
        source.execute("INSERT INTO project_removal VALUES(?1,'2026-12-01T00:00:00.000Z')",[&child]).unwrap();
        assert_eq!(build_package(&source,&source_path,&project,vec![]).err().unwrap(),"CLOUD_PROJECT_REMOVED_SCOPE_UNSUPPORTED");
    }
    #[test]
    fn published_full_cloud_format_appends_a_new_version_without_rewriting_saved_inputs_and_rejects_a_later_user_save(){
        let(root,package_a,digest_a,project,owner)=fixture();let path=root.path().join("separate-received/desktop.sqlite3");std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut target=working_draft::open_database(&path).unwrap();let a=PreparedTransfer::read_owned(&package_a,&project).unwrap();a.install(&mut target,&path,&owner).unwrap();
        retain_temporary_package(&path,&owner,&Uuid::new_v4().to_string(),&digest_a,&package_a).unwrap();
        working_draft::resume_empty_enterprise_workspace_observed(&mut target,&project,"CN",|a,b|record_temporary_resume(&path,&owner,&project,&digest_a,a,b).unwrap()).unwrap();
        let original=working_draft::open_working_draft(&target,&project).unwrap().unwrap();
        let source_path=root.path().join("source.sqlite3");let source=working_draft::open_database(&source_path).unwrap();let body=b"approved synthetic cloud attachment";
        persist_attachment(&source,&source_path,&project,"new.txt",&portable::digest(body),body).unwrap();
        let(package_b,digest_b,_)=build_package(&source,&source_path,&project,vec![]).unwrap();let b=PreparedTransfer::read_owned(&package_b,&project).unwrap();
        assert!(b.install(&mut target,&path,&owner).unwrap());
        let version_b=Uuid::new_v4().to_string();retain_temporary_package(&path,&owner,&version_b,&digest_b,&package_b).unwrap();
        assert_eq!(serde_json::to_value(working_draft::open_working_draft(&target,&project).unwrap().unwrap()).unwrap(),serde_json::to_value(&original).unwrap());
        verify_temporary_reopen(&path,&owner,&project,&version_b,&digest_b).unwrap();
        assert_eq!(regular_bytes(&attachment_blob(&path,&portable::digest(body)).unwrap(),body.len()as u64).unwrap(),body);
        working_draft::save_working_draft(&mut target,&project,Some(original.revision),&original.content).unwrap();
        let second=b"next synthetic cloud attachment";persist_attachment(&source,&source_path,&project,"second.txt",&portable::digest(second),second).unwrap();
        let(package_c,_,_)=build_package(&source,&source_path,&project,vec![]).unwrap();let c=PreparedTransfer::read_owned(&package_c,&project).unwrap();
        assert!(c.install(&mut target,&path,&owner).is_err());
        assert_eq!(target.query_row("SELECT package_sha256 FROM project_cloud_owner WHERE project_id=?1",[&project],|r|r.get::<_,String>(0)).unwrap(),digest_b);
        assert_eq!(stored_attachments(&target,&project).unwrap().len(),1);
    }
    #[test]
    fn published_full_cloud_format_bounds_existing_files_and_pins_the_destination_directory(){
        let root=tempfile::tempdir().unwrap();let folder=root.path().join("owned");std::fs::create_dir(&folder).unwrap();let file=folder.join("existing");std::fs::write(&file,b"preserve unknown bytes").unwrap();
        assert!(regular_bytes(&file,3).is_err());assert_eq!(std::fs::read(&file).unwrap(),b"preserve unknown bytes");
        #[cfg(windows)]{let guard=directory_guard::DirectoryGuard::lock(&folder).unwrap();assert!(std::fs::rename(&folder,root.path().join("redirected")).is_err());drop(guard);}
        assert_eq!(regular_bytes(&file,100).unwrap(),b"preserve unknown bytes");
    }
}
fn canonical_id(value:&str)->bool{Uuid::parse_str(value).is_ok_and(|id|id.to_string()==value)}

pub(super) fn regular_bytes(path:&Path,limit:u64)->Result<Vec<u8>,String>{
    temporary_path_guard(path)?;
    let _directory=directory_guard::DirectoryGuard::lock(path.parent().ok_or(BAD)?)?;
    let mut options=std::fs::OpenOptions::new();options.read(true);
    #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.share_mode(1).custom_flags(0x00200000);}
    bounded_file(options.open(path).map_err(bad)?,limit)
}
fn bounded_file(mut file:std::fs::File,limit:u64)->Result<Vec<u8>,String>{
    let info=file.metadata().map_err(bad)?;
    if !info.is_file()||info.len()>limit{return Err(BAD.into());}
    #[cfg(windows)]{use std::os::windows::fs::MetadataExt;if info.file_attributes()&0x400!=0{return Err(BAD.into());}}
    file.rewind().map_err(bad)?;let mut bytes=Vec::new();Read::by_ref(&mut file).take(limit.saturating_add(1)).read_to_end(&mut bytes).map_err(bad)?;
    let after=file.metadata().map_err(bad)?;
    if bytes.len()as u64!=info.len()||bytes.len()as u64>limit||after.len()!=info.len()||after.modified().ok()!=info.modified().ok(){return Err(BAD.into());}Ok(bytes)
}

fn unzip(bytes:&[u8])->Result<BTreeMap<String,Vec<u8>>,String>{
    if bytes.is_empty()||bytes.len() as u64>MAX_PACKAGE{return Err(BAD.into());}
    let members=strict_zip::members(bytes)?;
    let mut zip=zip::ZipArchive::new(Cursor::new(bytes)).map_err(bad)?;
    if zip.len()>MAX_MEMBERS||zip.len()!=members.len(){return Err(BAD.into());}
    let mut entries=BTreeMap::new();let mut total=0u64;
    for (i,expected) in members.iter().enumerate(){
        let mut file=zip.by_index(i).map_err(bad)?;let name=file.name().to_owned();
        portable::safe_member(&name).map_err(bad)?;
        if name!=expected.name||file.size()!=expected.bytes||file.header_start()!=expected.header_start
            ||file.data_start()!=expected.data_start||file.compressed_size()!=expected.compressed_size
            ||file.is_dir()||file.unix_mode().is_some_and(|m|m&0o170000==0o120000)
            ||file.size()>128*1024*1024||entries.contains_key(&name){return Err(BAD.into());}
        total=total.checked_add(file.size()).ok_or(BAD)?;if total>MAX_EXPANDED{return Err(BAD.into());}
        let size=file.size();let mut data=Vec::new();file.by_ref().take(size+1).read_to_end(&mut data).map_err(bad)?;
        if data.len() as u64!=size{return Err(BAD.into());}entries.insert(name,data);
    }
    Ok(entries)
}
fn rows(bytes:&[u8])->Result<Vec<Value>,String>{
    let text=std::str::from_utf8(bytes).map_err(bad)?;
    text.lines().map(|line|serde_json::from_str(line).map_err(bad)).collect()
}
fn insert_rows(db:&Connection,table:&str,rows:&[Value])->Result<(),String>{
    // table is always supplied by the fixed native export whitelist.
    let mut statement=db.prepare(&format!("PRAGMA table_info({table})")).map_err(bad)?;
    let columns=statement.query_map([],|r|r.get::<_,String>(1)).map_err(bad)?.collect::<Result<Vec<_>,_>>().map_err(bad)?;
    let expected=columns.iter().cloned().collect::<BTreeSet<_>>();
    let sql=format!("INSERT INTO {table}({}) VALUES({})",columns.join(","),vec!["?";columns.len()].join(","));
    for row in rows{
        let object=row.as_object().ok_or(BAD)?;
        if object.keys().cloned().collect::<BTreeSet<_>>()!=expected{return Err(BAD.into());}
        let values=columns.iter().map(|key|match &object[key]{
            Value::Null=>Ok(SqlValue::Null),Value::String(v)=>Ok(SqlValue::Text(v.clone())),
            Value::Number(v)=>if let Some(i)=v.as_i64(){Ok(SqlValue::Integer(i))}else{Ok(SqlValue::Real(v.as_f64().filter(|n|n.is_finite()).ok_or(BAD)?))},
            _=>Err(BAD.to_string()),
        }).collect::<Result<Vec<_>,String>>()?;
        db.execute(&sql,params_from_iter(values)).map_err(bad)?;
    }Ok(())
}
fn install_blocks(db:&Connection,blocks:&[Block])->Result<(),String>{
    for b in blocks{
        let old:Option<(String,i64,Vec<u8>,String)>=db.query_row("SELECT encoding,decoded_bytes,payload,payload_sha256 FROM project_payload_block WHERE block_id=?1",[&b.id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(bad)?;
        if let Some(old)=old{
            if old.0!=b.encoding||old.1!=b.decoded||old.2!=b.payload||old.3!=b.sha{return Err("CLOUD_PROJECT_SHARED_BLOCK_CONFLICT".into());}
        }else{
            db.execute("INSERT INTO project_payload_block VALUES(?1,?2,?3,?4,?5)",rusqlite::params![b.id,b.encoding,b.decoded,b.payload,b.sha]).map_err(bad)?;
        }
    }Ok(())
}
fn snapshot(db:&Connection,project:&str)->Result<(Records,BTreeSet<String>),String>{
    super::require_supported_transfer(db,project)?;
    let mut zip=ZipWriter::new(Cursor::new(Vec::new()));
    let blocks=write_records(db,project,&mut zip,SimpleFileOptions::default())?;
    let bytes=zip.finish().map_err(bad)?.into_inner();let mut zip=zip::ZipArchive::new(Cursor::new(bytes)).map_err(bad)?;
    let mut records=BTreeMap::new();
    for(table,_)in TABLES{let mut bytes=Vec::new();zip.by_name(&format!("records/{table}.jsonl")).map_err(bad)?.read_to_end(&mut bytes).map_err(bad)?;records.insert((*table).into(),rows(&bytes)?);}
    Ok((records,blocks))
}
fn verify_records(db:&Connection,project:&str,scopes:&[String])->Result<(),String>{
    qualify_active_scopes(db,project)?;
    if scopes.is_empty()||scopes.len()>64||!scopes.iter().any(|id|id==project){return Err(BAD.into());}
    crate::project_meter_scope::list(db,project)?;
    for scope in scopes{
        let draft=working_draft::open_working_draft(db,scope)?.ok_or(BAD)?;
        working_draft::validate_content(&draft.content)?;
        crate::load_project::read_initialization(db,scope)?;crate::load_project::read_defaults(db,scope)?;
        if matches!(&draft.content,working_draft::DraftContent::V4(v) if v.coupling_workspace.is_some()){
            crate::project_coupling::open_project_in_snapshot(db,scope)?;
        }
        let mut statement=db.prepare("SELECT meter_id FROM project_meter_load WHERE project_id=?1 UNION SELECT meter_id FROM project_meter_load_result WHERE project_id=?1").map_err(bad)?;
        for meter in statement.query_map([scope],|r|r.get::<_,String>(0)).map_err(bad)?{
            crate::load_project::read_result_in_snapshot(db,scope,&meter.map_err(bad)?)?;
        }
        for(table,meter)in [("project_proposal",false),("project_meter_proposal",true)]{
            let mut statement=db.prepare(&format!("SELECT proposal_id FROM {table} WHERE project_id=?1")).map_err(bad)?;
            for id in statement.query_map([scope],|r|r.get::<_,String>(0)).map_err(bad)?{
                let id=id.map_err(bad)?;
                if meter{crate::project_proposal::meter::read_in_snapshot(db,scope,&id)?;}else{crate::project_proposal::read_in_snapshot(db,scope,&id)?;}
            }
        }
    }
    let mut statement=db.prepare(&format!("{SCOPES} SELECT a.project_version_id,a.payload_sha256,v.project_id FROM project_coupling_archive a JOIN project_version v USING(project_version_id) WHERE v.project_id IN scopes")).map_err(bad)?;
    for item in statement.query_map([project],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(bad)?{
        let(version,sha,scope)=item.map_err(bad)?;crate::project_proposal::read_exact_archive(db,&scope,&version,&sha)?;
    }
    let cross:i64=db.query_row(&format!("{SCOPES} SELECT count(*) FROM project_version v JOIN project_version p ON p.project_version_id=v.parent_project_version_id WHERE v.project_id IN scopes AND v.project_id<>p.project_id"),[project],|r|r.get(0)).map_err(bad)?;
    if cross!=0{return Err(BAD.into());}Ok(())
}
impl PreparedTransfer{
    pub(super) fn read(package:&Path,project:&str)->Result<Self,String>{
        if !canonical_id(project){return Err(BAD.into());}temporary_path_guard(package)?;
        let _directory=directory_guard::DirectoryGuard::lock(package.parent().ok_or(BAD)?)?;
        let info=std::fs::metadata(package).map_err(bad)?;if !info.is_file()||info.len()>MAX_PACKAGE{return Err(BAD.into());}
        Self::from_bytes(regular_bytes(package,MAX_PACKAGE)?,project)
    }
    pub(super) fn read_owned(package:&NamedTempFile,project:&str)->Result<Self,String>{
        temporary_path_guard(package.path())?;
        let _directory=directory_guard::DirectoryGuard::lock(package.path().parent().ok_or(BAD)?)?;
        // The downloader still owns its writable temporary handle on Windows.
        // Read that exact handle, never weaken sharing for retained/local files.
        Self::from_bytes(bounded_file(package.as_file().try_clone().map_err(bad)?,MAX_PACKAGE)?,project)
    }
    fn from_bytes(bytes:Vec<u8>,project:&str)->Result<Self,String>{
        if !canonical_id(project){return Err(BAD.into());}
        let digest=portable::digest(&bytes);let entries=unzip(&bytes)?;drop(bytes);
        let meta:Value=serde_json::from_slice(entries.get("project.json").ok_or(BAD)?).map_err(bad)?;
        if meta["format"]!="YHC_DESKTOP_PROJECT_V1"||meta["projectId"]!=project||meta["scopeState"]!="ALL_ACTIVE_V1"||!meta["missingAttachments"].as_array().is_some_and(Vec::is_empty){return Err(BAD.into());}
        let allowed=TABLES.iter().map(|(table,_)|format!("records/{table}.jsonl")).collect::<BTreeSet<_>>();
        for name in entries.keys(){
            if name!="project.json"&&!allowed.contains(name)&&!name.strip_prefix("blocks/").is_some_and(portable::valid_hash)&&!name.strip_prefix("attachments/").is_some_and(portable::valid_hash){return Err(BAD.into());}
        }
        let mut records=BTreeMap::new();
        for(table,_)in TABLES{records.insert((*table).to_owned(),rows(entries.get(&format!("records/{table}.jsonl")).ok_or(BAD)?)?);}
        let scopes=records["project"].iter().map(|row|row["project_id"].as_str().filter(|id|canonical_id(id)).map(str::to_owned).ok_or(BAD)).collect::<Result<Vec<_>,_>>().map_err(bad)?;
        if records["project"].iter().any(|row|row["project_kind"]!="SINGLE_ENTERPRISE")||!scopes.iter().any(|id|id==project){return Err(BAD.into());}
        let mut blocks=Vec::new();let mut decoded=0u64;
        for(name,body)in &entries{if let Some(id)=name.strip_prefix("blocks/"){
            let block:project_archive_codec::Block=serde_json::from_slice(body).map_err(bad)?;
            decoded=decoded.checked_add(block.decoded_bytes as u64).ok_or(BAD)?;if decoded>MAX_EXPANDED{return Err("CLOUD_PROJECT_FULL_MEMORY_BUDGET".into());}
            project_archive_codec::block_bytes(id,&block)?;let payload=block.data.to_vec();
            blocks.push(Block{id:id.into(),encoding:block.encoding,decoded:block.decoded_bytes as i64,sha:portable::digest(&payload),payload});
        }}
        let temporary=tempfile::tempdir().map_err(bad)?;let mut db=working_draft::open_database(&temporary.path().join("qualified.sqlite3"))?;
        {let tx=db.transaction().map_err(bad)?;tx.execute_batch("PRAGMA defer_foreign_keys=ON").map_err(bad)?;
         install_blocks(&tx,&blocks)?;for(table,_)in TABLES{insert_rows(&tx,table,&records[*table])?;}tx.commit().map_err(bad)?;}
        let (selected,refs)=snapshot(&db,project)?;
        if selected!=records||refs!=blocks.iter().map(|b|b.id.clone()).collect(){return Err(BAD.into());}
        {let tx=db.unchecked_transaction().map_err(bad)?;
         let broken:i64=tx.query_row("SELECT count(*) FROM pragma_foreign_key_check",[],|r|r.get(0)).map_err(bad)?;
         if broken!=0{return Err(BAD.into());}
         verify_records(&tx,project,&scopes)?;tx.commit().map_err(bad)?;}
        let files=stored_attachments(&db,project)?;
        let available=files.iter().map(|(hash,_,_)|hash).collect::<BTreeSet<_>>();
        if expected_attachments(&db,project)?.keys().any(|hash|!available.contains(hash)){return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}
        if meta["attachments"]!=json!(file_records(&files))||files.len()>100{return Err(BAD.into());}
        let mut hashes=BTreeSet::new();let mut media=0u64;
        for(hash,name,size)in &files{
            if !portable::valid_hash(hash)||name.trim().is_empty()||name.chars().any(|c|c.is_control()||matches!(c,'/'|'\\'))||*size<=0||*size>MAX_CLOUD_ATTACHMENT_BYTES as i64{return Err(BAD.into());}
            let content=entries.get(&format!("attachments/{hash}")).ok_or(BAD)?;
            if content.len() as i64!=*size||portable::digest(content)!=*hash{return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());}
            if hashes.insert(hash.clone()){media+=*size as u64;if media>MAX_ATTACHMENTS as u64{return Err("CLOUD_PROJECT_ATTACHMENT_LIMIT".into());}}
        }
        if entries.keys().filter_map(|name|name.strip_prefix("attachments/").map(str::to_owned)).collect::<BTreeSet<_>>()!=hashes{return Err(BAD.into());}
        Ok(Self{db,project:project.into(),digest,scopes,records,blocks,entries,_temporary:temporary})
    }
    pub(super) fn install(&self,db:&mut Connection,path:&Path,owner:&str)->Result<bool,String>{
        super::require_supported_transfer(db,&self.project)?;
        if !canonical_id(owner){return Err(BAD.into());}temporary_path_guard(path)?;
        let _directory=directory_guard::DirectoryGuard::lock(path.parent().ok_or(BAD)?)?;
        if db.query_row("SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1)",[&self.project],|r|r.get::<_,bool>(0)).map_err(bad)?{
            cloud_project_access(db,&self.project,Some(owner))?;
            let old:Option<String>=db.query_row("SELECT package_sha256 FROM project_cloud_owner WHERE project_id=?1 AND owner_user_id=?2",rusqlite::params![self.project,owner],|r|r.get(0)).optional().map_err(bad)?;
            if old.as_deref()==Some(&self.digest){return Ok(false);}
            let old=old.ok_or("TEMPORARY_LOCAL_DRAFT_CONFLICT")?;
            let stamp:i64=db.query_row("PRAGMA data_version",[],|r|r.get(0)).map_err(bad)?;
            let added=self.verify_current(db,path,owner,&old,true)?;
            let unchanged:i64=db.query_row("PRAGMA data_version",[],|r|r.get(0)).map_err(bad)?;
            if stamp!=unchanged{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
            let _media=self.publish_attachments(path)?;
            let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(bad)?;
            let current:i64=tx.query_row("PRAGMA data_version",[],|r|r.get(0)).map_err(bad)?;
            if current!=stamp{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
            insert_rows(&tx,"project_attachment",&added)?;
            for scope in &self.scopes{
                if tx.execute("UPDATE project_cloud_owner SET package_sha256=?3 WHERE project_id=?1 AND owner_user_id=?2 AND package_sha256=?4",rusqlite::params![scope,owner,self.digest,old]).map_err(bad)?!=1{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
            }
            tx.commit().map_err(bad)?;return Ok(true); // Refresh the list; inputs/results/revisions stay exact.
        }
        // Immutable blobs are inspected/published before the project write lock.
        // A failed row transaction never removes a preexisting/shared object.
        let _media=self.publish_attachments(path)?;
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(bad)?;
        for scope in &self.scopes{if tx.query_row("SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1)",[scope],|r|r.get::<_,bool>(0)).map_err(bad)?{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}}
        install_blocks(&tx,&self.blocks)?;tx.execute_batch("PRAGMA defer_foreign_keys=ON").map_err(bad)?;
        for(table,_)in TABLES{insert_rows(&tx,table,&self.records[*table])?;}
        for scope in &self.scopes{tx.execute("INSERT INTO project_cloud_owner(project_id,owner_user_id,package_sha256) VALUES(?1,?2,?3)",rusqlite::params![scope,owner,self.digest]).map_err(bad)?;}
        tx.commit().map_err(bad)?;Ok(true)
    }
    fn publish_attachments(&self,path:&Path)->Result<Vec<directory_guard::DirectoryGuard>,String>{
        let mut media_directories=Vec::new();
        for(hash,_,size)in stored_attachments(&self.db,&self.project)?{
            let target=attachment_blob(path,&hash)?;temporary_path_guard(&target)?;
            media_directories.push(directory_guard::DirectoryGuard::ensure(target.parent().ok_or(BAD)?)?);
            let bytes=self.entries.get(&format!("attachments/{hash}")).ok_or(BAD)?;
            if target.exists(){let old=regular_bytes(&target,size as u64)?;if old.len() as i64!=size||portable::digest(&old)!=hash{return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());}}
            else{let folder=target.parent().ok_or(BAD)?;std::fs::create_dir_all(folder).map_err(bad)?;temporary_path_guard(&target)?;
                let mut stage=NamedTempFile::new_in(folder).map_err(bad)?;stage.write_all(bytes).map_err(bad)?;stage.as_file().sync_all().map_err(bad)?;
                match stage.persist_noclobber(&target){Ok(_)=>(),Err(error)if error.error.kind()==std::io::ErrorKind::AlreadyExists=>{let old=regular_bytes(&target,size as u64)?;if old!=*bytes{return Err("CLOUD_PROJECT_ATTACHMENT_CORRUPT".into());}},Err(error)=>return Err(bad(error))}
            }temporary_path_guard(&target)?;
        }
        Ok(media_directories)
    }
    pub(super) fn verify_saved(&self,db:&Connection,path:&Path,owner:&str)->Result<(),String>{
        self.verify_current(db,path,owner,&self.digest,false).map(|_|())
    }
    fn verify_current(&self,db:&Connection,path:&Path,owner:&str,expected_digest:&str,append_only:bool)->Result<Vec<Value>,String>{
        super::require_supported_transfer(db,&self.project)?;
        temporary_path_guard(path)?;
        let _directory=directory_guard::DirectoryGuard::lock(path.parent().ok_or(BAD)?)?;
        let tx=db.unchecked_transaction().map_err(bad)?;
        for scope in &self.scopes{
            cloud_project_access(&tx,scope,Some(owner))?;
            let digest:String=tx.query_row("SELECT package_sha256 FROM project_cloud_owner WHERE project_id=?1 AND owner_user_id=?2",rusqlite::params![scope,owner],|r|r.get(0)).map_err(bad)?;
            if digest!=expected_digest{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
        }
        let(mut actual,refs)=snapshot(&tx,&self.project)?;
        let mut expected_refs=self.blocks.iter().map(|b|b.id.clone()).collect::<BTreeSet<_>>();
        // Preserve only the existing, sealed normal-open V1 -> V4 conversion.
        // The saved header is bound too; a later equal-content save is an edit.
        if actual!=self.records{
            for expected in &self.records["project_working_draft"]{
                let scope=expected["project_id"].as_str().ok_or(BAD)?;
                let Some(row)=actual.get_mut("project_working_draft").and_then(|rows|rows.iter_mut().find(|row|row["project_id"]==scope)) else{continue};
                if *row==*expected{continue;}
                let source=serde_json::to_value(working_draft::open_working_draft(&self.db,scope)?.ok_or(BAD)?.content).map_err(bad)?;
                let target=serde_json::to_value(working_draft::open_working_draft(&tx,scope)?.ok_or(BAD)?.content).map_err(bad)?;
                if temporary_resume_saved_matches(path,owner,scope,&self.digest,&source,&target,row)?{
                    expected_refs.extend(project_archive_codec::shared_block_ids(row["draft_json"].as_str().ok_or(BAD)?)?);*row=expected.clone();
                }
            }
        }
        let mut added=Vec::new();
        if append_only{
            let attachments=actual.get_mut("project_attachment").ok_or(BAD)?;
            let incoming=&self.records["project_attachment"];
            if attachments.iter().any(|row|!incoming.contains(row)){return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}
            added=incoming.iter().filter(|row|!attachments.contains(row)).cloned().collect();
            *attachments=incoming.clone();
        }
        if actual!=self.records||refs!=expected_refs{return Err("TEMPORARY_LOCAL_DRAFT_CONFLICT".into());}
        for b in &self.blocks{let current=project_payload_store::load_block(&tx,&b.id)?.ok_or(BAD)?;if current.encoding!=b.encoding||current.decoded_bytes as i64!=b.decoded||*current.data!=*b.payload{return Err("CLOUD_PROJECT_SHARED_BLOCK_CONFLICT".into());}}
        verify_records(&tx,&self.project,&self.scopes)?;let files=stored_attachments(&tx,&self.project)?;tx.commit().map_err(bad)?;
        for(hash,_,size)in files{let file=attachment_blob(path,&hash)?;let bytes=regular_bytes(&file,size as u64)?;if bytes.len() as i64!=size||portable::digest(&bytes)!=hash{return Err("TEMPORARY_LOCAL_MEDIA_INCOMPLETE".into());}}
        Ok(added)
    }
}
