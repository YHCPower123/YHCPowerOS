use super::*;
use serde_json::json;
#[test]
#[ignore="explicit frozen Wind draft, exact shared current first-view data only"]
fn wind_integrated_first_view_uses_current_overview_and_bill_without_full_input(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_WIND_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();let mut value=archive["content"].clone();assert_eq!(value["couplingWorkspace"]["input"]["models"],json!(["WIND"]));
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();let id=uuid::Uuid::new_v4().to_string();
 for revision in [2,3]{if revision==3{value["projectName"]=json!("Current newer WIND");}let encoded=prepare_draft(&db,&value,&crate::portable::digest(&serde_json::to_vec(&value).unwrap())).unwrap();install(&db,&encoded).unwrap();db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-05',?3)",params![id,revision,encoded.manifest]).unwrap();let head=open_head(&db,&id).unwrap();let view=&head["head"]["firstView"];assert_eq!(head["revision"],revision);assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["models"],json!(["WIND"]));assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());assert_eq!(db.query_row("SELECT draft_json FROM temp.project_working_draft WHERE project_id=?1",[&id],|r|r.get::<_,String>(0)).unwrap(),encoded.manifest);}
}
fn db()->Connection{let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}
#[test]
fn material_hints_are_exact_read_only_and_do_not_read_hourly_payloads(){
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT)").unwrap();
 let id=uuid::Uuid::new_v4().to_string();
 let value=json!({"projectName":"Synthetic B","countryCode":"CN","couplingWorkspace":{"editor":{"projectAddress":"东莞南城合成验收路1号"},"input":{"common":{"meteringPoint":{"name":"合成表计","number":"SYN-8023"}},"load":{"series":{"load_kw":vec!["123";8760]}}}}});
 let encoded=prepare_draft(&db,&value,&"a".repeat(64)).unwrap();install(&db,&encoded).unwrap();
 db.execute("INSERT INTO temp.project_working_draft VALUES(?1,7,'2026-12-02',?2)",params![id,encoded.manifest]).unwrap();
 // Deliberate corruption is confined to this in-memory fixture, as in the
 // stored-reuse corruption test below. Production block immutability stays on.
 db.execute_batch("DROP TRIGGER project_payload_block_no_update").unwrap();
 let mut corrupted=0;
 for(key,block)in &encoded.blocks{let bytes=codec::block_bytes(key,block).unwrap();if serde_json::from_slice::<Value>(&bytes).ok().is_some_and(|v|v.as_array().is_some_and(|a|a.len()==8760)){corrupted+=db.execute("UPDATE project_payload_block SET payload=x'00' WHERE block_id=?1",[key]).unwrap();}}
 assert!(corrupted>0);
 let changes=db.total_changes();let hints=read_material_hints(&db,&id,"2026-12-02").unwrap().unwrap();
 assert_eq!(hints,json!({"address":"东莞南城合成验收路1号","meterName":"合成表计","meterNumber":"SYN-8023","revision":7}));
 assert_eq!(db.total_changes(),changes);assert!(hints.get("load").is_none());
 assert!(read_material_hints(&db,&id,"older").unwrap().is_none());
 db.execute("INSERT INTO temp.project_removal VALUES(?1)",[&id]).unwrap();assert!(read_material_hints(&db,&id,"2026-12-02").unwrap().is_none());
}
#[test]
fn library_sources_read_only_the_requested_saved_draft_and_preserve_load_origin() {
    let db = db();
    db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT, saved_at TEXT, draft_json TEXT);
                      CREATE TEMP TABLE project_removal(project_id TEXT)").unwrap();
    let project = uuid::Uuid::new_v4().to_string();
    let value = json!({"projectName":"Test project","countryCode":"CN","couplingWorkspace":{
        "input":{"common":{"businessMonth":"2026-01"},"bill":{"months":[{"month":"2025-01","totalKwh":"100"}]},"load":null},
        "adopted":{"preparation":{"load":{"origin":"GENERATED","timestamps":["2025-01-01T00:00:00"],"series":{"load_kw":["0"]}}}}
    }});
    let encoded = prepare_draft(&db, &value, &"a".repeat(64)).unwrap();
    install(&db, &encoded).unwrap();
    db.execute("INSERT INTO temp.project_working_draft VALUES (?1,'2026-11-09',?2)", params![project, encoded.manifest]).unwrap();
    assert!(read_library_sources(&db, &project, "2026-11-08").unwrap().is_none());
    let sources = read_library_sources(&db, &project, "2026-11-09").unwrap().unwrap();
    assert_eq!(sources["common"], json!({"businessMonth":"2026-01","countryCode":"CN"}));
    assert_eq!(sources["bill"]["months"], value["couplingWorkspace"]["input"]["bill"]["months"]);
    assert_eq!(sources["load"], value["couplingWorkspace"]["adopted"]["preparation"]["load"]);
    db.execute("INSERT INTO temp.project_removal VALUES (?1)", [&project]).unwrap();
    assert!(read_library_sources(&db, &project, "2026-11-09").unwrap().is_none());
}
#[test]fn pv_opening_first_view_reads_current_overview_and_bill_without_full_input(){
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();
 let id=uuid::Uuid::new_v4().to_string();let mut value=json!({"projectName":"Current PV","countryCode":"CN","couplingWorkspace":{"input":{"common":{"projectType":"COMMERCIAL_INDUSTRIAL","annualEnergyKwh":"1234567.8900"},"models":["PV"],"bill":{"months":[{"month":"2025-10","totalKwh":"123.4500","bandPrices":["1.1","0.9","0.7","0.3",null]}]},"load":vec![1;8760]}}});
 for revision in [2,3]{
  if revision==3{value["projectName"]=json!("Current newer PV");value["couplingWorkspace"]["input"]["bill"]["months"][0]["totalKwh"]=json!("654.3200");}
  let encoded=prepare_draft(&db,&value,&crate::portable::digest(&serde_json::to_vec(&value).unwrap())).unwrap();install(&db,&encoded).unwrap();
  db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-05',?3)",params![id,revision,encoded.manifest]).unwrap();
  let head=open_head(&db,&id).unwrap();let view=&head["head"]["firstView"];assert_eq!(head["revision"],revision);assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["models"],json!(["PV"]));assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());
  assert_eq!(db.query_row("SELECT draft_json FROM temp.project_working_draft WHERE project_id=?1",[&id],|r|r.get::<_,String>(0)).unwrap(),encoded.manifest);
 }
}
#[test]fn opening_first_view_reads_exact_current_bill_without_hourly_or_saved_result_data(){
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();
 let id=uuid::Uuid::new_v4().to_string();let mut value=json!({"projectName":"Current storage","countryCode":"CN","couplingWorkspace":{"input":{"common":{"projectType":"COMMERCIAL_INDUSTRIAL","annualEnergyKwh":"2000000"},"models":["STORAGE"],"bill":{"months":[{"month":"2025-10","totalKwh":"123.4500","bandPrices":["1.1","0.9","0.7","0.3",null]}]},"load":vec![1;8760]}}});
 for revision in [2,3]{
  if revision==3{value["projectName"]=json!("Saved newer name");value["couplingWorkspace"]["input"]["bill"]["months"][0]["totalKwh"]=json!("654.3200");}
  let encoded=prepare_draft(&db,&value,&crate::portable::digest(serde_json::to_vec(&value).unwrap().as_slice())).unwrap();install(&db,&encoded).unwrap();
  db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-05',?3)",params![id,revision,encoded.manifest]).unwrap();
  let head=open_head(&db,&id).unwrap();assert_eq!(head["revision"],revision);let view=&head["head"]["firstView"];
  assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["common"]["countryCode"],"CN");assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());
 }
 for models in [json!(["PV","STORAGE"]),json!(["PV","PV"]),json!(["UNKNOWN"])]{
  value["couplingWorkspace"]["input"]["models"]=models.clone();let encoded=prepare_draft(&db,&value,&"a".repeat(64)).unwrap();install(&db,&encoded).unwrap();db.execute("UPDATE temp.project_working_draft SET draft_json=?1",[encoded.manifest]).unwrap();let head=open_head(&db,&id).unwrap();
  if models==json!(["PV","STORAGE"]){assert_eq!(head["head"]["firstView"]["models"],models);assert_eq!(head["head"]["firstView"]["bill"],value["couplingWorkspace"]["input"]["bill"]);}else{assert!(head["head"].get("firstView").is_none());}
 }
}
#[test]fn project_list_uses_saved_repository_timestamp_without_rewriting_creation_or_content(){
 let mut db=db();let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let empty=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let content=crate::working_draft::DraftContent::V1(crate::working_draft::DraftContentV1{schema_version:1,objective_text:String::new(),project_name:"保存排序".into()});
 let saved=crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&content).unwrap();
 let list=list_summaries(&db).unwrap();let first=list.as_array().unwrap().iter().find(|r|r["projectId"]==project.project_id).unwrap();assert_eq!(first["savedAt"],saved.saved_at);assert_eq!(first["createdAt"],project.created_at);
 let blank=list.as_array().unwrap().iter().find(|r|r["projectId"]==empty.project_id).unwrap();assert!(blank.get("savedAt").is_none());
 let before:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();
 db.execute("UPDATE project_working_draft SET saved_at=?1 WHERE project_id=?2",rusqlite::params!["2026-11-05T12:34:56.789Z",&project.project_id]).unwrap();
 let list=list_summaries(&db).unwrap();let first=list.as_array().unwrap().iter().find(|r|r["projectId"]==project.project_id).unwrap();assert_eq!(first["savedAt"],"2026-11-05T12:34:56.789Z");assert_eq!(first["createdAt"],project.created_at);
 assert_eq!(db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get::<_,String>(0)).unwrap(),before);
}
#[test]fn qualified_stored_reuse_rechecks_original_block_bytes_at_commit(){
 let mut db=db();let value=sample();let encoded=prepare_data(&db,&value).unwrap();install(&db,&encoded).unwrap();let reuse=qualify_stored_reuse(&db,&encoded.manifest).unwrap().unwrap();assert_eq!(reuse.manifest,encoded.manifest);
 install(&db,&reuse).unwrap();assert_eq!(decode(&db,&reuse.manifest).unwrap(),value);
 db.execute_batch("DROP TRIGGER project_payload_block_no_update").unwrap();db.execute("UPDATE project_payload_block SET payload=X'00'",[]).unwrap();
 let tx=db.transaction().unwrap();assert_eq!(install(&tx,&reuse).unwrap_err(),"PROJECT_ARCHIVE_CORRUPT");tx.rollback().unwrap();assert!(qualify_stored_reuse(&db,&encoded.manifest).is_err());
}
fn sample()->Value{let q=(0..8760).map(|i|json!({"numerator":format!("{}123456789",i%57),"denominator":"100000000"})).collect::<Vec<_>>();json!({"name":"光储","input":{"q":q},"actual":{"q":q},"zero":[null,false,1,1.0,-0.0,"1.00"]})}
#[test]fn shared_blocks_reuse_across_versions_and_restore_exact_bytes(){
 let mut db=db();let original=sample();let a=prepare_data(&db,&original).unwrap();assert!(a.manifest.len()<4096);let tx=db.transaction().unwrap();install(&tx,&a).unwrap();tx.commit().unwrap();
 let count:i64=db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get(0)).unwrap();assert!(count>0);
 let mut second=original.clone();second["name"]=json!("只改名称");let b=prepare_data(&db,&second).unwrap();let tx=db.transaction().unwrap();install(&tx,&b).unwrap();tx.commit().unwrap();
 assert_eq!(db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get::<_,i64>(0)).unwrap(),count);
 assert_eq!(serde_json::to_vec(&decode(&db,&a.manifest).unwrap()).unwrap(),serde_json::to_vec(&original).unwrap());assert_eq!(decode(&db,&b.manifest).unwrap(),second);
 assert_eq!(path(&db,&b.manifest,"/input/q").unwrap(),Some(original["input"]["q"].clone()));
 assert_eq!(path(&db,&b.manifest,"/not-present").unwrap(),None);
}
#[test]fn blocks_are_transactional_immutable_and_corruption_is_rejected(){
 let mut db=db();let original=sample();let a=prepare_data(&db,&original).unwrap();{let tx=db.transaction().unwrap();install(&tx,&a).unwrap();tx.rollback().unwrap();}
 assert!(decode(&db,&a.manifest).is_err());assert_eq!(db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get::<_,i64>(0)).unwrap(),0);
 install(&db,&a).unwrap();assert!(db.execute("UPDATE project_payload_block SET payload=X'00'",[]).is_err());assert!(db.execute("DELETE FROM project_payload_block",[]).is_err());
 db.execute_batch("DROP TRIGGER project_payload_block_no_update").unwrap();db.execute("UPDATE project_payload_block SET payload=X'00'",[]).unwrap();assert!(decode(&db,&a.manifest).is_err());assert!(path(&db,&a.manifest,"/input/q").is_err());
}
#[test]fn prepared_archive_keeps_original_logical_hash_and_small_projection(){
 let mut db=db();let mut original=sample();original["createdAt"]=json!(null);let projection=json!({"kind":"TEST","metrics":{"value":"123.4567"}});
 let a=prepare_archive(&db,original.clone(),Some(projection.clone())).unwrap().finish("2026-10-27T00:00:00.000Z").unwrap();let tx=db.transaction().unwrap();install(&tx,&a).unwrap();tx.commit().unwrap();original["createdAt"]=json!("2026-10-27T00:00:00.000Z");
 assert_eq!(decode(&db,&a.manifest).unwrap(),original);assert_eq!(logical_sha(&a.manifest).unwrap(),crate::portable::digest(&serde_json::to_vec(&original).unwrap()));assert_eq!(super::projection(&a.manifest).unwrap(),Some(projection));
 let mut bad:Value=serde_json::from_str(&a.manifest).unwrap();bad["unknown"]=json!(true);assert!(decode(&db,&bad.to_string()).is_err());
}

#[test]
#[ignore="explicit real saved-project fixture required"]
fn real_project_shared_partitions_are_lossless_and_reused(){
 let source=std::env::var("YHC_STORAGE_REAL_INPUT").expect("real fixture required");
 let value:Value=serde_json::from_slice(&std::fs::read(&source).unwrap()).unwrap();let original=value.get("archive").unwrap_or(&value).clone();
 let canonical=serde_json::to_vec(&original).unwrap();let mut db=db();
 let start=std::time::Instant::now();let encoded=prepare_data(&db,&original).unwrap();let pack_ms=start.elapsed().as_secs_f64()*1000.;
 let start=std::time::Instant::now();{let tx=db.transaction().unwrap();install(&tx,&encoded).unwrap();tx.commit().unwrap();}let save_ms=start.elapsed().as_secs_f64()*1000.;
 let n:i64=db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get(0)).unwrap();let size:i64=db.query_row("SELECT coalesce(sum(length(payload)),0) FROM project_payload_block",[],|r|r.get(0)).unwrap();
 let start=std::time::Instant::now();let head=path(&db,&encoded.manifest,"/content/couplingWorkspace/input/common").unwrap();let head_ms=start.elapsed().as_secs_f64()*1000.;assert!(head.is_some());
 let start=std::time::Instant::now();let restored=decode(&db,&encoded.manifest).unwrap();let read_ms=start.elapsed().as_secs_f64()*1000.;assert_eq!(serde_json::to_vec(&restored).unwrap(),canonical);
 let start=std::time::Instant::now();let repeat=prepare_data(&db,&original).unwrap();let reuse_ms=start.elapsed().as_secs_f64()*1000.;let tx=db.transaction().unwrap();install(&tx,&repeat).unwrap();tx.commit().unwrap();assert_eq!(db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get::<_,i64>(0)).unwrap(),n);
 let report=json!({"logicalBytes":canonical.len(),"logicalSha256":crate::portable::digest(&canonical),"manifestBytes":encoded.manifest.len(),"sharedCompressedBlockBytes":size,"blockCount":n,"firstEncodeMs":pack_ms,"firstCommitMs":save_ms,"smallParameterReadMs":head_ms,"completeReadMs":read_ms,"reusedEncodeMs":reuse_ms,"completeBytesEqual":true,"sameVersionNewBlocks":0,"desktopEndToEnd":false});println!("PROJECT_STORE_BENCH {report}");if let Ok(output)=std::env::var("YHC_PROJECT_STORE_BENCH_OUTPUT"){std::fs::write(output,serde_json::to_vec_pretty(&report).unwrap()).unwrap();}
}

#[test]fn payload_migration_down_is_empty_only_and_preserves_older_rows(){
 let mut db=db();let down=include_str!("../../../../database/sqlite/migrations/000035_project_payload_block.down.sql");
 let old:Vec<String>=db.prepare("SELECT version FROM schema_migration WHERE version<'000035' ORDER BY version").unwrap().query_map([],|r|r.get(0)).unwrap().map(Result::unwrap).collect();
 db.execute_batch(down).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
 assert_eq!(db.prepare("SELECT version FROM schema_migration WHERE version<'000035' ORDER BY version").unwrap().query_map([],|r|r.get::<_,String>(0)).unwrap().map(Result::unwrap).collect::<Vec<_>>(),old);
 let a=prepare_data(&db,&sample()).unwrap();install(&db,&a).unwrap();assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK").unwrap();assert_eq!(decode(&db,&a.manifest).unwrap(),sample());
}


#[test]fn display_is_independent_of_fact_blocks_and_does_not_grant_compute_ownership(){
 let db=Connection::open_in_memory().unwrap();db.execute_batch("CREATE TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TABLE project_removal(project_id TEXT);CREATE TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT);").unwrap();
 let id=uuid::Uuid::new_v4().to_string();let version=uuid::Uuid::new_v4().to_string();let fingerprint="a".repeat(64);
 let content=json!({"projectName":"先显示", "countryCode":"CN","couplingWorkspace":{"input":{"common":{"projectType":"COMMERCIAL_INDUSTRIAL","annualEnergyKwh":"2100000"},"models":["PV","STORAGE"],"load":vec![1;8760]}}});
 let draft=codec::encode_shared(&content,Some(json!({"kind":"PROJECT_INPUT_BINDING_V1","inputFingerprint":fingerprint,"summary":summary(&content)})),&|_|Ok(None)).unwrap();assert!(!draft.blocks.is_empty());
 db.execute("INSERT INTO project_working_draft VALUES(?1,2,'2026-10-27',?2)",params![id,draft.manifest]).unwrap();
 let p=json!({"kind":"PROJECT_SAVED_DISPLAY_V1","projectId":id,"projectVersionId":version,"draftRevision":2,"inputFingerprint":fingerprint,"selection":{},"records":{},"result":{"metrics":{}}});
 let archive=codec::encode_shared(&json!({"facts":vec![1;8760]}),Some(p),&|_|Ok(None)).unwrap();
 db.execute("INSERT INTO project_version VALUES(?1,?2,'2026-10-27')",params![version,id]).unwrap();db.execute("INSERT INTO project_coupling_archive VALUES(?1,?2,?3)",params![version,archive.manifest,crate::portable::digest(archive.manifest.as_bytes())]).unwrap();
 // There is no block table at all: both display and its binding must still work.
 let head=open_head(&db,&id).unwrap();assert_eq!(head["kind"],"PROJECT_OPEN_DISPLAY_V2");assert_eq!(head["saved"]["matchesInput"],true);assert!(head["saved"].get("readToken").is_none());assert!(decode(&db,&draft.manifest).is_err());
 let mut changed:Value=serde_json::from_str(&draft.manifest).unwrap();changed["displayProjection"]["inputFingerprint"]=json!("b".repeat(64));db.execute("UPDATE project_working_draft SET draft_json=?1",[changed.to_string()]).unwrap();let stale=open_head(&db,&id).unwrap();assert_eq!(stale["saved"]["matchesInput"],false);assert!(stale["saved"]["result"].is_null());
 db.execute("UPDATE project_coupling_archive SET payload_sha256='bad'",[]).unwrap();assert!(open_head(&db,&id).is_err());
 db.execute("INSERT INTO project_removal VALUES(?1)",[&id]).unwrap();assert_eq!(open_head(&db,&id).unwrap_err(),"PROJECT_REMOVED");
}
#[test]fn stored_transport_reuses_exact_manifest_and_preserves_the_full_value(){
 let db=db();let value=sample();let encoded=prepare_data(&db,&value).unwrap();install(&db,&encoded).unwrap();
 let id=uuid::Uuid::new_v4().to_string();
 // Use a temporary minimal draft table so this test exercises transport only.
 db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,draft_json TEXT)").unwrap();
 db.execute("INSERT INTO temp.project_working_draft VALUES(?1,1,?2)",params![id,encoded.manifest]).unwrap();
 let sha=crate::portable::digest(encoded.manifest.as_bytes());let wire=wire_stored_draft(&db,&id,1,&sha,&Value::Null).unwrap();let body:Value=serde_json::from_str(wire["body"].as_str().unwrap()).unwrap();assert_eq!(body["manifest"],encoded.manifest);
 let blocks:std::collections::BTreeMap<String,Block>=serde_json::from_value(body["blocks"].clone()).unwrap();let decoded=codec::decode_shared(body["manifest"].as_str().unwrap(),&|key|Ok(blocks.get(key).cloned())).unwrap();assert_eq!(serde_json::to_vec(&decoded).unwrap(),serde_json::to_vec(&value).unwrap());
 assert!(wire_stored_draft(&db,&id,1,&"b".repeat(64),&value).is_err());assert!(wire_stored_draft(&db,&id,2,&sha,&value).is_err());
}

#[test]fn owned_input_plan_reuses_sources_and_restores_exact_changed_bytes(){
 let db=db();let mut original=sample();original["input"]["capacity"]=json!("200.00");original["finance"]=json!({"rate":"0.06","zero":null});
 let paths=vec!["/input/capacity".into(),"/finance".into()];let calls=std::cell::Cell::new(0);
 let plan=codec::SharedInputPlan::new(&original,&paths,summary(&original),&|id|{calls.set(calls.get()+1);load_block(&db,id)}).unwrap();let prepared_calls=calls.get();
 let original_sources=original["input"]["q"].clone();
 for(i,capacity)in ["200.00","215.25","0"].iter().enumerate(){
  original["input"]["capacity"]=json!(capacity);original["finance"]=json!({"rate":format!("0.0{}",i+6),"zero":null,"rows":[0,false,"0.00"]});
  let canonical=serde_json::to_vec(&original).unwrap();let fingerprint=crate::portable::digest(&canonical);
  let encoded=plan.encode(&[original["input"]["capacity"].clone(),original["finance"].clone()],&fingerprint).unwrap();install(&db,&encoded).unwrap();
  assert_eq!(calls.get(),prepared_calls,"edits must not reread or repack adopted source blocks");
  assert_eq!(serde_json::to_vec(&decode(&db,&encoded.manifest).unwrap()).unwrap(),canonical);assert_eq!(codec::logical_sha(&encoded.manifest).unwrap(),fingerprint);assert_eq!(path(&db,&encoded.manifest,"/input/q").unwrap().unwrap(),original_sources);
 }
 assert!(plan.encode(&[],&"a".repeat(64)).is_err());assert!(plan.encode(&[json!(0),json!({})],"bad").is_err());
}

#[test]fn repeated_install_only_reads_existing_blocks_and_rejects_changed_storage(){
 let db=db();let a=prepare_data(&db,&sample()).unwrap();install(&db,&a).unwrap();
 // A repeated input edit must not attempt to insert unchanged immutable data.
 db.execute_batch("CREATE TEMP TRIGGER r35_no_repeat_insert BEFORE INSERT ON project_payload_block WHEN EXISTS(SELECT 1 FROM project_payload_block WHERE block_id=NEW.block_id) BEGIN SELECT RAISE(ABORT,'REPEATED_SOURCE_INSERT'); END;").unwrap();
 install(&db,&a).unwrap();assert_eq!(decode(&db,&a.manifest).unwrap(),sample());
 db.execute_batch("DROP TRIGGER project_payload_block_no_update").unwrap();
 db.execute("UPDATE project_payload_block SET payload_sha256=?1",["0".repeat(64)]).unwrap();
 assert_eq!(install(&db,&a).unwrap_err(),"PROJECT_ARCHIVE_CORRUPT");
}

#[test]fn owned_input_plan_shares_checked_storage_bytes_without_trusting_mutated_blocks(){
 let db=db();let mut value=sample();value["capacity"]=json!("100");
 let plan=codec::SharedInputPlan::new(&value,&["/capacity".into()],summary(&value),&|id|load_block(&db,id)).unwrap();
 let a=plan.encode(&[json!("100")],&"a".repeat(64)).unwrap();
 let mut b=plan.encode(&[json!("200")],&"b".repeat(64)).unwrap();
 assert!(!a.blocks.is_empty());
 for(id,block)in &a.blocks{
  let first=a.verified_storage(id,block).unwrap();let second=b.verified_storage(id,&b.blocks[id]).unwrap();
  assert_eq!(first.0.as_ptr(),second.0.as_ptr(),"edits reuse privately owned immutable compressed bytes");
  assert_eq!(first,second);
 }
 install(&db,&a).unwrap();install(&db,&b).unwrap();value["capacity"]=json!("200");assert_eq!(decode(&db,&b.manifest).unwrap(),value);
 let id=b.blocks.keys().next().unwrap().clone();b.blocks.get_mut(&id).unwrap().data=vec![0;3].into();
 assert!(b.verified_storage(&id,&b.blocks[&id]).is_none());assert!(install(&db,&b).is_err());
}


#[test]
#[ignore="explicit frozen charging archive; in-memory data only"]
fn charging_integrated_first_view_uses_current_overview_and_bill_without_full_input(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_CHARGING_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();let mut value=archive["content"].clone();assert_eq!(value["couplingWorkspace"]["input"]["models"],json!(["CHARGING"]));
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();let id=uuid::Uuid::new_v4().to_string();
 for revision in [2,3]{if revision==3{value["projectName"]=json!("Current newer CHARGING");}let encoded=prepare_draft(&db,&value,&crate::portable::digest(&serde_json::to_vec(&value).unwrap())).unwrap();install(&db,&encoded).unwrap();db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-05',?3)",params![id,revision,encoded.manifest]).unwrap();let head=open_head(&db,&id).unwrap();let view=&head["head"]["firstView"];assert_eq!(head["revision"],revision);assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["models"],json!(["CHARGING"]));assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());assert_eq!(db.query_row("SELECT draft_json FROM temp.project_working_draft WHERE project_id=?1",[&id],|r|r.get::<_,String>(0)).unwrap(),encoded.manifest);}
}

#[test]
#[ignore="explicit frozen diesel archive; in-memory data only"]
fn diesel_integrated_first_view_uses_current_overview_and_bill_without_full_input(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_DIESEL_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();let mut value=archive["content"].clone();assert_eq!(value["couplingWorkspace"]["input"]["models"],json!(["DIESEL"]));
 let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();let id=uuid::Uuid::new_v4().to_string();
 for revision in [2,3]{if revision==3{value["projectName"]=json!("Current newer DIESEL");}let encoded=prepare_draft(&db,&value,&crate::portable::digest(&serde_json::to_vec(&value).unwrap())).unwrap();install(&db,&encoded).unwrap();db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-05',?3)",params![id,revision,encoded.manifest]).unwrap();let head=open_head(&db,&id).unwrap();let view=&head["head"]["firstView"];assert_eq!(head["revision"],revision);assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["models"],json!(["DIESEL"]));assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());assert_eq!(db.query_row("SELECT draft_json FROM temp.project_working_draft WHERE project_id=?1",[&id],|r|r.get::<_,String>(0)).unwrap(),encoded.manifest);}
}
#[test]
#[ignore="explicit owned frozen archive; in-memory opening only"]
fn coupled_generic_first_view_uses_the_exact_current_revision(){
 let root=std::path::PathBuf::from(std::env::var("YHC_GENERIC_COUPLED_FIXTURES").unwrap());
 let archive:Value=serde_json::from_slice(&std::fs::read(root.join("frozen/cb367ceb-c578-4a70-afc6-5b0ff1f6586f-archive.json")).unwrap()).unwrap();
 let cases:Value=serde_json::from_slice(&std::fs::read(root.join("cases-v2/index.json")).unwrap()).unwrap();
 for case in cases.as_array().unwrap(){
  let mut value=archive["content"].clone();value["couplingWorkspace"]["input"]["models"]=case["models"].clone();
  let db=db();db.execute_batch("CREATE TEMP TABLE project_working_draft(project_id TEXT,revision INTEGER,saved_at TEXT,draft_json TEXT);CREATE TEMP TABLE project_removal(project_id TEXT);CREATE TEMP TABLE project_version(project_version_id TEXT,project_id TEXT,saved_at TEXT);CREATE TEMP TABLE project_coupling_archive(project_version_id TEXT,payload_json TEXT,payload_sha256 TEXT)").unwrap();let id=uuid::Uuid::new_v4().to_string();
  for revision in [2,3]{
   if revision==3{value["projectName"]=json!("Current generic coupled revision");}
   let encoded=prepare_draft(&db,&value,&crate::portable::digest(&serde_json::to_vec(&value).unwrap())).unwrap();install(&db,&encoded).unwrap();db.execute("DELETE FROM temp.project_working_draft",[]).unwrap();db.execute("INSERT INTO temp.project_working_draft VALUES(?1,?2,'2026-11-06',?3)",params![id,revision,encoded.manifest]).unwrap();
   let head=open_head(&db,&id).unwrap();let view=&head["head"]["firstView"];assert_eq!(view["models"],case["models"]);assert_eq!(head["revision"],revision);assert_eq!(view["common"]["projectName"],value["projectName"]);assert_eq!(view["bill"],value["couplingWorkspace"]["input"]["bill"]);assert!(view.get("load").is_none());assert!(view.get("result").is_none());assert_eq!(db.query_row("SELECT draft_json FROM temp.project_working_draft WHERE project_id=?1",[&id],|r|r.get::<_,String>(0)).unwrap(),encoded.manifest);
  }
 }
}

#[test]
fn direct_partition_wire_preserves_exact_values_and_authenticates_the_logical_bytes(){
 let db=db();let value=json!({"rows":(0..8760).map(|i|json!({"at":i,"q":{"numerator":format!("{}12345678901234567890",i),"denominator":"100000000000000000000"}})).collect::<Vec<_>>(),"types":[null,false,0,"0","0.00"]});
 let frame=wire_value(&db,&value,"PROJECT_PARTITION_WIRE_V1").unwrap();assert_eq!(decode_wire_for_test(&frame).unwrap(),value);
 let packed:Value=serde_json::from_str(frame["body"].as_str().unwrap()).unwrap();assert_eq!(packed["format"],"PROJECT_PARTITION_DEFLATE_V1");assert_eq!(packed["logicalBytes"],serde_json::to_vec(&value).unwrap().len());
 for key in ["logicalBytes","logicalSha256","data"]{let mut changed=packed.clone();changed[key]=match key{"logicalBytes"=>json!(1),"logicalSha256"=>json!("0".repeat(64)),_=>json!("***")};let body=serde_json::to_string(&changed).unwrap();assert!(decode_wire_for_test(&json!({"body":body,"sha256":crate::portable::digest(body.as_bytes())})).is_err());}
 let stored=wire_value(&db,&value,"PROJECT_CONTENT_WIRE_V1").unwrap();assert_eq!(decode_wire_for_test(&stored).unwrap(),value);assert!(wire_value(&db,&value,"UNKNOWN").is_err());
}
