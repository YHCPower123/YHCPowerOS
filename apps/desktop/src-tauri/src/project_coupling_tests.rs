use super::*;

#[test]
#[ignore="explicit frozen PV archive; isolated SQLite and complete original page facts only"]
fn pv_preload_saved_partitions_preserve_all_facts_and_reject_source_drift(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_PV_INTEGRATED_ARCHIVE").expect("explicit frozen PV archive")).unwrap()).unwrap();assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["PV"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();}
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("pv-preload-probe",&project.project_id,1,&fingerprint).unwrap();
 for record in archive["calculation"]["records"].as_object().unwrap().values(){let checked=crate::formal_runtime::checked_resident_record(record["request"].clone(),record["boundRequest"].clone(),record["result"].clone(),&record["runtimeManifest"]).unwrap();receipts.capture("pv-preload-probe",&token,checked).unwrap();}
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();save_record(&mut db,&mut receipts,"pv-preload-probe",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();let opened=open_project(&db,&project.project_id).unwrap();
 for sample in 1..=3{for page in ["FINANCE","ANALYSIS"]{
  let began=std::time::Instant::now();let part=read_saved_partition_scoped(&db,&opened,page,"ALL").unwrap();let read_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(part["selection"],archive["calculation"]["selection"]);assert_eq!(part["records"].as_object().unwrap().len(),1);for(id,record)in part["records"].as_object().unwrap(){assert_eq!(record,&archive["calculation"]["records"][id]);}
  let began=std::time::Instant::now();let wire=crate::project_payload_store::wire_value(&db,&part,"PROJECT_PARTITION_WIRE_V1").unwrap();let wire_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(crate::project_payload_store::decode_wire_for_test(&wire).unwrap(),part);
  println!("PV_PRELOAD_PARTITION:{}",json!({"sample":sample,"page":page,"readMs":read_ms,"wireMs":wire_ms,"wireBytes":serde_json::to_vec(&wire).unwrap().len(),"allOriginalFactsExact":true}));
 }}
 db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project.project_id]).unwrap();assert!(read_saved_partition_scoped(&db,&opened,"ANALYSIS","ALL").is_err());
}

#[test]
fn generic_coupled_input_owner_preserves_full_bytes_persistence_and_source_scope(){
 for models in [json!(["PV","STORAGE"]),json!(["WIND","STORAGE"]),json!(["WIND","PV","STORAGE"]),json!(["PV","STORAGE","CHARGING"]),json!(["WIND","PV","STORAGE","CHARGING"]),json!(["WIND","PV","DIESEL","STORAGE","CHARGING"]) ]{
  let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=models.clone();w["input"]["modelInputs"]=json!({"PV":{"capacityKw":"200"},"WIND":{"capacityKw":"100","hubHeightM":"31"},"STORAGE":{"capacityKwh":"233"},"CHARGING":{"count":1,"dailySessions":"7.2","dailySessionsPerPile":"3.6"},"DIESEL":{"count":1}});w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
  assert!(supports_input_codec(w),"All existing selected models use the same input owner");let model=if models.as_array().unwrap().contains(&json!("PV")){"PV"}else{"WIND"};let field=if model=="PV"{"pvCapacityKw"}else{"windCapacityKw"};assert_eq!(input_primary_slot(w).1,field);
  let plan=InputFingerprint::new(&source).unwrap();assert_eq!(plan.fingerprint(&source).unwrap(),input_fingerprint(&source).unwrap());
  let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
  let owners=InputRegistry::default();let receipts=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
  let reserve=|sequence,prepare|owners.reserve("generic-input",&client,&id,sequence,&project.project_id,"CN",7,prepare).unwrap();
  let prepare=json!({"schemaVersion":1.1,"action":"prepare","clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"expectedRevision":1,"content":source});validate_input_transport(&prepare).unwrap();let first=save_bound_input(&mut db,&receipts,"generic-input",&reserve(1,true),&prepare).unwrap();
  let mut delta=serde_json::Map::from_iter(input_fields(workspace_ref(&source).unwrap()).iter().zip(delta_values(&source).unwrap()).map(|(k,v)|(k.to_string(),v)));delta.insert(field.into(),json!("210"));
  let edit=json!({"schemaVersion":1.1,"action":"edit","clientId":client,"inputOwnerId":id,"sequence":2,"projectId":project.project_id,"expectedRevision":2,"sourceFingerprint":first["sourceFingerprint"],"delta":delta});validate_input_transport(&edit).unwrap();let second=save_bound_input(&mut db,&receipts,"generic-input",&reserve(2,false),&edit).unwrap();
  let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(saved.revision,3);assert_eq!(second["inputFingerprint"],input_fingerprint(&saved.content).unwrap());assert_eq!(plan.serialize(&saved.content).unwrap(),serde_json::to_string(&saved.content).unwrap());assert_eq!(plan.source,InputFingerprint::new(&saved.content).unwrap().source);
  let mut expected=serde_json::to_value(&source).unwrap();expected["couplingWorkspace"]["input"]["modelInputs"][model]["capacityKw"]=json!("210");assert_eq!(serde_json::to_value(&saved.content).unwrap(),expected);
  let mut other=saved.content.clone();let DraftContent::V4(v)=&mut other else{panic!()};v.coupling_workspace.as_mut().unwrap()["input"]["modelInputs"]["STORAGE"]["capacityKwh"]=json!("234");assert_ne!(plan.source,InputFingerprint::new(&other).unwrap().source);
  let mut stale=edit.clone();stale["sequence"]=json!(3);stale["expectedRevision"]=json!(3);stale["sourceFingerprint"]=json!("0".repeat(64));assert_eq!(save_bound_input(&mut db,&receipts,"generic-input",&reserve(3,false),&stale).unwrap_err(),"PROJECT_INPUT_SOURCE_CHANGED");assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,3);
 }
}

#[test]
fn charging_demand_input_codec_keeps_exact_full_bytes_and_fixed_source_scope(){
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();
 w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=json!(["CHARGING"]);
 w["input"]["modelInputs"]["CHARGING"]=json!({"count":2,"dailySessions":"14.4","dailySessionsPerPile":"3.6","ratedPowerKw":"240"});
 w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 let plan=InputFingerprint::new(&source).unwrap();assert_eq!(input_fields(workspace_ref(&source).unwrap()).len(),11);
 for(count,daily,per)in[(2,"16.8","4.2"),(3,"21.6","3.6"),(2,"14.4","3.6")]{
  let mut changed=source.clone();let mut values=delta_values(&changed).unwrap();values[0]=json!(count);values[9]=json!(daily);values[10]=json!(per);patch_values(&mut changed,&values).unwrap();
  assert_eq!(plan.fingerprint(&changed).unwrap(),input_fingerprint(&changed).unwrap());
  assert_eq!(plan.serialize(&changed).unwrap(),serde_json::to_string(&changed).unwrap());
  assert_eq!(plan.source,InputFingerprint::new(&changed).unwrap().source);
  assert_eq!(workspace_ref(&changed).unwrap()["input"]["modelInputs"]["CHARGING"]["dailySessionsPerPile"],json!(per));
 }
 let mut power=source.clone();let DraftContent::V4(v)=&mut power else{panic!()};v.coupling_workspace.as_mut().unwrap()["input"]["modelInputs"]["CHARGING"]["ratedPowerKw"]=json!("360");
 assert_ne!(plan.source,InputFingerprint::new(&power).unwrap().source);
 let mut legacy=source.clone();let DraftContent::V4(v)=&mut legacy else{panic!()};v.coupling_workspace.as_mut().unwrap()["input"]["modelInputs"]["CHARGING"].as_object_mut().unwrap().remove("dailySessionsPerPile");
 assert_eq!(input_fields(workspace_ref(&legacy).unwrap()).len(),9);let old=InputFingerprint::new(&legacy).unwrap();
 assert_eq!(old.serialize(&legacy).unwrap(),serde_json::to_string(&legacy).unwrap());
 assert!(workspace_ref(&legacy).unwrap()["input"]["modelInputs"]["CHARGING"].get("dailySessionsPerPile").is_none());
 let unchanged=legacy.clone();assert!(patch_values(&mut legacy,&delta_values(&source).unwrap()).is_err());assert_eq!(legacy,unchanged);
}

#[test]
#[ignore="explicit frozen charging archive, isolated in-memory input saving"]
fn charging_demand_input_real_archive_reuses_declared_demand_and_preserves_cas(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_CHARGING_DEMAND_ARCHIVE").expect("owned charging archive")).unwrap()).unwrap();
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();assert!(charging_demand_slots(workspace_ref(&source).unwrap()));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();}
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let owners=InputRegistry::default();let records=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 let prepare=json!({"schemaVersion":1.1,"clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"action":"prepare","expectedRevision":1,"content":source});validate_input_transport(&prepare).unwrap();
 let t=std::time::Instant::now();let ticket=owners.reserve("demand-test",&client,&id,1,&project.project_id,"CN",7,true).unwrap();let initial=save_bound_input(&mut db,&records,"demand-test",&ticket,&prepare).unwrap();println!("CHARGING_DEMAND_FULL_PREPARE_MS {}",t.elapsed().as_secs_f64()*1000.);
 let mut expected=source.clone();let mut revision=2;
 for(sequence,count,daily,per)in[(2,2,"16.8","4.2"),(3,3,"25.2","4.2"),(4,2,"14.4","3.6")]{
  let mut values=delta_values(&expected).unwrap();values[0]=json!(count);values[9]=json!(daily);values[10]=json!(per);patch_values(&mut expected,&values).unwrap();
  let delta:serde_json::Map<String,Value>=input_fields(workspace_ref(&expected).unwrap()).iter().zip(values).map(|(k,v)|(k.to_string(),v)).collect();
  let request=json!({"schemaVersion":1.1,"clientId":client,"inputOwnerId":id,"sequence":sequence,"projectId":project.project_id,"action":"edit","expectedRevision":revision,"sourceFingerprint":initial["sourceFingerprint"],"delta":delta});validate_input_transport(&request).unwrap();
  let ticket=owners.reserve("demand-test",&client,&id,sequence,&project.project_id,"CN",7,false).unwrap();let t=std::time::Instant::now();let receipt=save_bound_input(&mut db,&records,"demand-test",&ticket,&request).unwrap();
  println!("CHARGING_DEMAND_DELTA_SAMPLE:{}",json!({"sequence":sequence,"count":count,"daily":daily,"perPile":per,"saveMs":t.elapsed().as_secs_f64()*1000.,"wireBytes":serde_json::to_vec(&request).unwrap().len()}));
  revision+=1;let actual=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(actual.content,expected);assert_eq!(receipt["inputFingerprint"],input_fingerprint(&actual.content).unwrap());assert_eq!(receipt["sourceFingerprint"],initial["sourceFingerprint"]);
 }
 let before=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();let ticket=owners.reserve("demand-test",&client,&id,5,&project.project_id,"CN",7,false).unwrap();let mut values=delta_values(&expected).unwrap();values[10]=json!("4.4");values[8]=json!("not-a-boolean");
 let delta:serde_json::Map<String,Value>=input_fields(workspace_ref(&expected).unwrap()).iter().zip(values).map(|(k,v)|(k.to_string(),v)).collect();assert!(save_bound_input(&mut db,&records,"demand-test",&ticket,&json!({"action":"edit","expectedRevision":revision,"sourceFingerprint":initial["sourceFingerprint"],"delta":delta})).is_err());
 assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap(),before);
}

#[test]
#[ignore="explicit owned STORAGE archive; isolated in-memory database only"]
fn storage_saved_partition_keeps_original_records_and_single_model_selection(){
 let path=std::env::var("YHC_STORAGE_PAIR_ARCHIVE").expect("Explicit saved STORAGE archive required");let archive:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["STORAGE"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){
  let country=rule["countryCode"].as_str().unwrap();let snapshot=json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]});crate::financial_capability::install(&db,country,None,&snapshot).unwrap();
 }
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("storage-page-probe",&project.project_id,1,&fingerprint).unwrap();let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();
 for record in archive["calculation"]["records"].as_object().unwrap().values(){let checked=crate::formal_runtime::checked_resident_record(record["request"].clone(),record["boundRequest"].clone(),record["result"].clone(),&record["runtimeManifest"]).unwrap();receipts.capture("storage-page-probe",&token,checked).unwrap();}
 save_record(&mut db,&mut receipts,"storage-page-probe",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();
 let opened=open_project(&db,&project.project_id).unwrap();
 for page in ["FINANCE","ANALYSIS"]{
  let start=std::time::Instant::now();let part=read_saved_partition_scoped(&db,&opened,page,"ALL").unwrap();assert_eq!(part["selection"],archive["calculation"]["selection"]);assert_eq!(part["records"].as_object().unwrap().len(),1);
  for(id,record)in part["records"].as_object().unwrap(){assert_eq!(record,&archive["calculation"]["records"][id]);}
  let actual=read_saved_partition_scoped(&db,&opened,page,"ACTUAL").unwrap();assert_eq!(actual["records"],part["records"]);assert!(actual["selection"]["baselines"].as_object().unwrap().is_empty());
  println!("STORAGE_SAVED_PARTITION {}",json!({"page":page,"allAndActualMs":start.elapsed().as_secs_f64()*1000.,"recordsExactlyOriginal":true}));
 }
}

#[test]
fn checked_repository_open_keeps_one_validated_row_and_its_exact_body_proof(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
 let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let source=content();let saved=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let checked=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();
 assert_eq!(checked.draft(),&saved);assert_eq!(checked.header().logical_sha256,input_fingerprint(&source).unwrap());
 assert_ne!(checked.header().body_sha256,checked.header().logical_sha256);
 let(draft,_proof)=checked.into_input_proof(&input_fingerprint(&source).unwrap()).unwrap();assert_eq!(draft,saved);
 let pretty=serde_json::to_string_pretty(&source).unwrap();db.execute("UPDATE project_working_draft SET draft_json=?1 WHERE project_id=?2",params![pretty,project.project_id]).unwrap();
 let checked=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();
 assert_eq!(checked.draft(),&saved);assert_eq!(checked.header().body_sha256,crate::portable::digest(pretty.as_bytes()));
 assert_eq!(checked.into_input_proof(&input_fingerprint(&source).unwrap()).err().unwrap(),"PROJECT_INPUT_CANONICAL_FALLBACK");
 db.execute("UPDATE project_working_draft SET draft_json='{}' WHERE project_id=?1",[&project.project_id]).unwrap();
 assert_eq!(working_draft::open_checked_working_draft(&db,&project.project_id).err(),working_draft::open_working_draft(&db,&project.project_id).err());
}
#[test]
fn single_pass_input_markers_preserve_exact_offsets_and_refuse_duplicates_and_missing(){
 let prefix=b"\"owned_nonce_";
 let markers=(0..9).map(|i|format!("\"owned_nonce_{i}\"").into_bytes()).collect::<Vec<_>>();
 let mut bytes=b"{\"text\":\"owned_nonce_unrelated\",\"values\":[".to_vec();let mut expected=Vec::new();
 for i in (0..9).rev(){if i<8{bytes.push(b',');}expected.push((bytes.len(),markers[i].len(),i));bytes.extend_from_slice(&markers[i]);}
 bytes.extend_from_slice(b"]}");expected.sort();
 assert_eq!(locate_input_markers(&bytes,prefix,&markers).unwrap(),expected);
 let mut duplicate=bytes.clone();duplicate.extend_from_slice(&markers[0]);assert!(locate_input_markers(&duplicate,prefix,&markers).is_err());
 let mut missing=bytes.clone();let at=expected[0].0;missing[at]=b'x';assert!(locate_input_markers(&missing,prefix,&markers).is_err());
}

use crate::working_draft;
use rusqlite::Connection;
use serde_json::json;

#[test]
#[ignore="explicit frozen PV archive; isolated in-memory SQLite only"]
fn pv_integrated_archive_reuses_current_exact_draft_and_keeps_complete_result(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_PV_INTEGRATED_ARCHIVE").expect("explicit frozen PV archive")).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["PV"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){
  let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();
 }
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let records=archive["calculation"]["records"].as_object().unwrap().values().map(|r|crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap()).collect::<Vec<_>>();
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();let mut revision=1;let mut all_reused=true;let mut receipts=ProjectCalculationReceipts::default();
 for sample in 1..=3{
  let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("pv-integrated-save",&project.project_id,revision,&fingerprint).unwrap();for record in &records{receipts.capture("pv-integrated-save",&token,record.clone()).unwrap();}
  let clock=std::time::Instant::now();let prepared=prepare_record(&db,&receipts,"pv-integrated-save",&project.project_id,revision,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection:selection.clone()})).unwrap();let reused=prepared.reuse.is_some();all_reused&=reused;let prepare_ms=clock.elapsed().as_secs_f64()*1000.;let packed=prepared.pack(&db).unwrap();let pack_ms=clock.elapsed().as_secs_f64()*1000.;
  let saved=save_prepared_record(&mut db,&mut receipts,"pv-integrated-save",&project.project_id,revision,&source,packed).unwrap();let persist_ms=clock.elapsed().as_secs_f64()*1000.;assert_eq!(saved.draft_revision,revision+1);revision=saved.draft_revision;
  let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["content"],archive["content"]);assert_eq!(opened["archive"]["calculation"],archive["calculation"]);
  println!("PV_INTEGRATED_SAVE_SAMPLE:{}",json!({"sample":sample,"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"reusedExactDraft":reused,"completeResultsAndSourcesEqual":true}));
 }
 assert!(all_reused,"PV must reuse its fully checked current draft instead of decoding/encoding it again");
}

#[test]
#[ignore="explicit owned STORAGE archive and isolated SQLite snapshot only"]
fn storage_archive_save_stage_isolated_measurement(){
 let source_path=std::path::PathBuf::from(std::env::var("YHC_STORAGE_SAVE_ISOLATED_DB").expect("explicit isolated snapshot"));
 assert_eq!(source_path.file_name().unwrap(),"storage-save-isolated-before.sqlite3");
 assert!(source_path.to_string_lossy().starts_with("C:\\example\\development-artifacts\\performance-recovery-20261105\\"));
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_STORAGE_SAVE_ARCHIVE").expect("owned archive")).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["STORAGE"]));assert!(archive["content"]["projectName"].as_str().unwrap().starts_with("性能基线-储能-模拟假设-"));
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();let project=archive["projectId"].as_str().unwrap();
 let dir=tempfile::tempdir().unwrap();assert!(dir.path().to_string_lossy().starts_with("D:\\"));let path=dir.path().join("isolated-storage.sqlite3");std::fs::copy(&source_path,&path).unwrap();
 let mut db=working_draft::open_initialized_database(&path).unwrap();let initial=working_draft::open_working_draft(&db,project).unwrap().unwrap();assert_eq!(initial.content,source);
 let old:String=db.query_row("SELECT payload_json FROM project_coupling_archive WHERE project_version_id=?1",[archive["projectVersionId"].as_str().unwrap()],|r|r.get(0)).unwrap();let blocks:i64=db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get(0)).unwrap();
 let checked=archive["calculation"]["records"].as_object().unwrap().values().map(|r|crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap()).collect::<Vec<_>>();
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();let mut receipts=ProjectCalculationReceipts::default();let mut revision=initial.revision;
 for sample in 1..=3{
  let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("storage-save-isolated",project,revision,&fingerprint).unwrap();for record in &checked{receipts.capture("storage-save-isolated",&token,record.clone()).unwrap();}
  let calc=CalculationSave{token,input_fingerprint:fingerprint.clone(),selection:selection.clone()};let clock=std::time::Instant::now();
  let prepared=prepare_record(&db,&receipts,"storage-save-isolated",project,revision,&source,Some(&calc)).unwrap();if std::env::var_os("YHC_STORAGE_SAVE_EXPECT_REUSE").is_some(){assert!(prepared.reuse.is_some(),"real unchanged STORAGE must select the qualified reuse path");}let prepare_ms=clock.elapsed().as_secs_f64()*1000.;
  let packed=prepared.pack(&db).unwrap();let pack_ms=clock.elapsed().as_secs_f64()*1000.;let saved=save_prepared_record(&mut db,&mut receipts,"storage-save-isolated",project,revision,&source,packed).unwrap();let persist_ms=clock.elapsed().as_secs_f64()*1000.;
  assert_eq!(input_fingerprint(&source).unwrap(),fingerprint);let header=working_draft::stored_draft_header(&db,project).unwrap().unwrap();assert_eq!(header.revision,saved.draft_revision);assert_eq!(header.logical_sha256,fingerprint);
  println!("STORAGE_SAVE_ISOLATED_SAMPLE:{}",json!({"sample":sample,"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"postCheckMs":clock.elapsed().as_secs_f64()*1000.-persist_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.,"revisionBefore":revision,"revisionAfter":saved.draft_revision}));
  assert_eq!(saved.draft_revision,revision+1);revision=saved.draft_revision;let opened=open_project(&db,project).unwrap();assert_eq!(opened["archive"]["content"],archive["content"]);assert_eq!(opened["archive"]["calculation"],archive["calculation"]);
  assert_eq!(db.query_row("SELECT count(*) FROM project_payload_block",[],|r|r.get::<_,i64>(0)).unwrap(),blocks);assert_eq!(db.query_row("SELECT payload_json FROM project_coupling_archive WHERE project_version_id=?1",[archive["projectVersionId"].as_str().unwrap()],|r|r.get::<_,String>(0)).unwrap(),old);
 }
 drop(db);let db=working_draft::open_initialized_database(&path).unwrap();assert_eq!(working_draft::open_working_draft(&db,project).unwrap().unwrap().revision,revision);assert_eq!(open_project(&db,project).unwrap()["archive"]["calculation"],archive["calculation"]);
 println!("STORAGE_SAVE_ISOLATED_VERIFIED:{}",json!({"completeResultAndSourcesEqual":true,"priorArchiveUnchanged":true,"savedReopenEqual":true,"sameInputNewPayloadBlocks":0,"samples":3,"liveStoreUsed":false}));
}

#[test]
fn checked_archive_reuse_preserves_bytes_and_atomic_rollback_and_rejects_other_content(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let fingerprint=input_fingerprint(&source).unwrap();
 let raw:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();
 let proof=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap().into_archive_reuse(&db,&fingerprint).unwrap().unwrap();
 let mut changed=serde_json::to_value(&source).unwrap();changed["projectName"]=json!("different-input");let changed:DraftContent=serde_json::from_value(changed).unwrap();
 let error=working_draft::save_unchanged_archive_draft(&mut db,&project.project_id,1,&changed,&proof,|_,_|Ok(())).unwrap_err();assert_eq!(error,"PROJECT_INPUT_SOURCE_CHANGED");
 let rejected:Result<(working_draft::ProjectWorkingDraft,()),String>=working_draft::save_unchanged_archive_draft(&mut db,&project.project_id,1,&source,&proof,|_,_|Err("TEST_ARCHIVE_ROLLBACK".into()));assert_eq!(rejected.unwrap_err(),"TEST_ARCHIVE_ROLLBACK");
 assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,1);
 let saved=working_draft::save_unchanged_archive_draft(&mut db,&project.project_id,1,&source,&proof,|_,_|Ok(())).unwrap().0;assert_eq!(saved.revision,2);assert_eq!(saved.content,source);
 assert_eq!(db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get::<_,String>(0)).unwrap(),raw);
 assert_eq!(working_draft::save_unchanged_archive_draft(&mut db,&project.project_id,1,&source,&proof,|_,_|Ok(())).unwrap_err(),"DRAFT_REVISION_CONFLICT");
}

fn workspace()->Value{
    let fixture:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1/golden-cases.json")).unwrap();
    fixture["cases"][0]["value"].clone()
}
fn content()->working_draft::DraftContent{
    serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"项目测试",
        "geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":workspace()})).unwrap()
}
#[test]
fn metering_point_reopens_and_cannot_relabel_adopted_inputs() {
    let mut db = Connection::open_in_memory().unwrap();
    working_draft::apply_migrations(&mut db).unwrap();
    let project = working_draft::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
    let mut original = serde_json::to_value(content()).unwrap();
    let workspace = &mut original["couplingWorkspace"];
    workspace["input"]["common"]["annualEnergyKwh"] = Value::Null;
    workspace["input"]["common"]["monthlyEnergyKwh"] = json!(vec![Value::Null; 12]);
    workspace["input"]["load"] = Value::Null;
    workspace["input"]["bill"]["months"] = json!([]);
    workspace["editor"]["billMonths"] = json!([]);
    let save = |db: &mut Connection, rev, value: &Value| {
        let draft: DraftContent = serde_json::from_value(value.clone()).unwrap();
        working_draft::save_working_draft(db, &project.project_id, rev, &draft)
    };
    save(&mut db, None, &original).unwrap();
    let mut bound = original.clone();
    bound["couplingWorkspace"]["input"]["common"]["meteringPoint"] = json!({"name":"二号配电房","number":"00017"});
    bound["couplingWorkspace"]["input"]["common"]["annualEnergyKwh"] = json!("150000");
    let saved = save(&mut db, Some(1), &bound).unwrap();
    let reopened = working_draft::open_working_draft(&db, &project.project_id).unwrap().unwrap();
    assert_eq!(reopened.content, saved.content);
    let mut wrong_point = bound.clone();
    wrong_point["couplingWorkspace"]["input"]["common"]["meteringPoint"]["number"] = json!("00018");
    assert_eq!(save(&mut db, Some(2), &wrong_point).unwrap_err(), "PROJECT_METERING_SCOPE_LOCKED");
    assert_eq!(working_draft::open_working_draft(&db, &project.project_id).unwrap().unwrap().revision, 2);
    bound["couplingWorkspace"]["input"]["common"]["annualEnergyKwh"] = json!("170000");
    assert_eq!(save(&mut db, Some(2), &bound).unwrap().revision, 3);
}
#[test]
fn first_bill_can_bind_an_unnumbered_annual_estimate_without_relabelling_measurements() {
    let mut prior = workspace();
    prior["input"]["common"]["meteringPoint"] = Value::Null;
    prior["input"]["common"]["energyInputMode"] = json!("ANNUAL_ENERGY");
    prior["input"]["common"]["annualEnergyKwh"] = json!("1800000");
    prior["input"]["common"]["monthlyEnergyKwh"] = json!(vec![Value::Null; 12]);
    prior["input"]["common"]["monthlyReferenceEnergyKwh"] = Value::Null;
    prior["input"]["load"] = Value::Null;
    prior["input"]["bill"]["userEnergyEntered"] = json!(false);
    prior["input"]["bill"]["projectSpot"] = Value::Null;
    prior["input"]["bill"]["months"] = json!([]);
    prior["editor"]["billMonths"] = json!([]);
    let mut next = prior.clone();
    next["input"]["common"]["meteringPoint"] = json!({"name":"计量点1","number":"00020"});
    assert!(validate_metering_transition(&next, &prior).is_err());
    next["input"]["bill"]["userEnergyEntered"] = json!(true);
    next["input"]["bill"]["months"] = json!([{"month":"2026-10","reportedTotalKwh":"83500"}]);
    assert!(validate_metering_transition(&next, &prior).is_ok());
    prior["input"]["load"] = json!({"origin":"GENERATED"});
    assert!(validate_metering_transition(&next, &prior).is_ok());
    prior["input"]["load"] = json!({"origin":"IMPORTED"});
    assert!(validate_metering_transition(&next, &prior).is_err());
    prior["input"]["load"] = Value::Null;
    prior["input"]["bill"]["months"] = json!([{"month":"2026-09","reportedTotalKwh":"80000"}]);
    assert!(validate_metering_transition(&next, &prior).is_err());
}
#[test]
fn removal_preserves_history_and_rejects_late_write_and_reopen(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let source=content();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let before:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();
    assert_eq!(remove_project(&mut db,&project.project_id,2).unwrap_err(),"DRAFT_REVISION_CONFLICT");
    let first=remove_project(&mut db,&project.project_id,1).unwrap();
    let again=remove_project(&mut db,&project.project_id,1).unwrap();
    assert_eq!(first.removed_at,again.removed_at);
    assert!(working_draft::list_local_projects(&db).unwrap().is_empty());
    assert_eq!(open_project(&db,&project.project_id).unwrap_err(),"PROJECT_REMOVED");
    assert_eq!(save_project(&mut db,&project.project_id,1,&source).unwrap_err(),"PROJECT_REMOVED");
    assert_eq!(working_draft::save_working_draft(&mut db,&project.project_id,Some(1),&source).unwrap_err(),"PROJECT_REMOVED");
    let mut receipts=ProjectCalculationReceipts::default();
    assert_eq!(begin_run(&db,&mut receipts,"test",&project.project_id,1,&source).unwrap_err(),"PROJECT_REMOVED");
    let after:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();
    assert_eq!(before,after);
    assert_eq!(db.query_row("SELECT count(*) FROM project",[],|r|r.get::<_,i64>(0)).unwrap(),1);
}
#[test]
fn removal_cannot_convert_or_remove_unmarked_legacy_project(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    assert!(remove_project(&mut db,&project.project_id,1).is_err());
    assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),1);
}
#[test]
fn removal_competes_with_other_connection_and_persists_after_reopen(){
    let dir=tempfile::tempdir().unwrap();let path=dir.path().join("removal.sqlite3");
    let mut first=Connection::open(&path).unwrap();working_draft::apply_migrations(&mut first).unwrap();
    let p=working_draft::create_local_project(&mut first,"SINGLE_ENTERPRISE").unwrap();let source=content();
    working_draft::save_working_draft(&mut first,&p.project_id,None,&source).unwrap();
    let mut other=Connection::open(&path).unwrap();
    working_draft::save_working_draft(&mut other,&p.project_id,Some(1),&source).unwrap();
    assert_eq!(remove_project(&mut first,&p.project_id,1).unwrap_err(),"DRAFT_REVISION_CONFLICT");
    remove_project(&mut first,&p.project_id,2).unwrap();
    assert_eq!(working_draft::save_working_draft(&mut other,&p.project_id,Some(2),&source).unwrap_err(),"PROJECT_REMOVED");
    drop(first);drop(other);let reopened=Connection::open(&path).unwrap();
    assert!(working_draft::list_local_projects(&reopened).unwrap().is_empty());
    let json:String=reopened.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&p.project_id],|r|r.get(0)).unwrap();
    assert_eq!(serde_json::from_value::<DraftContent>(crate::project_payload_store::decode(&reopened,&json).unwrap()).unwrap(),source);
}
#[test]
fn project_workspace_schema_agrees_with_frontend_goldens(){
    let fixture:Value=serde_json::from_str(include_str!("../../../../contracts/project-workspace/v1/golden-cases.json")).unwrap();
    for case in fixture["cases"].as_array().unwrap(){assert_eq!(validate_workspace(&case["value"]).is_ok(),case["valid"].as_bool().unwrap(),"{}",case["id"]);}
}
#[test]
fn project_workspace_draft_roundtrip_and_conflict_preserve_old_project(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let old=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let new=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let source=content();let saved=working_draft::save_working_draft(&mut db,&new.project_id,None,&source).unwrap();
    assert_eq!(saved.revision,1);assert_eq!(working_draft::open_working_draft(&db,&new.project_id).unwrap().unwrap().content,source);
    assert_eq!(working_draft::save_working_draft(&mut db,&new.project_id,None,&source).unwrap_err(),"DRAFT_REVISION_CONFLICT");
    assert!(working_draft::open_working_draft(&db,&old.project_id).unwrap().is_none());
    assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),2);
    assert_eq!(db.query_row("SELECT count(*) FROM project_coupling_archive",[],|r|r.get::<_,i64>(0)).unwrap(),0);
}
#[test]
fn project_workspace_explicit_null_is_not_legacy_absence(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]=Value::Null;
    let invalid:working_draft::DraftContent=serde_json::from_value(raw).unwrap();
    assert!(working_draft::save_working_draft(&mut db,&project.project_id,None,&invalid).is_err());
    assert!(working_draft::open_working_draft(&db,&project.project_id).unwrap().is_none());
}
#[test]
fn project_workspace_save_requires_explicit_new_project_marker(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let source=content();
    // A generic legacy project must not be silently converted by this save API.
    assert!(save_project(&mut db,&project.project_id,1,&source).is_err());
    working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    assert_eq!(save_project(&mut db,&project.project_id,1,&source).unwrap().revision,2);
    assert!(save_project(&mut db,&project.project_id,1,&source).is_err());
}
#[test]
fn project_workspace_draft_and_version_write_are_one_transaction(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();
    working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let version="30000000-0000-4000-8000-000000000003";
    let inserted=working_draft::save_working_draft_transaction(&mut db,&project.project_id,Some(1),&source,|tx,saved|{
        tx.execute("INSERT INTO project_version(project_version_id,project_id,name,saved_at) VALUES(?1,?2,'测试',?3)",rusqlite::params![version,saved.project_id,saved.saved_at]).unwrap();
        Err::<(),String>("injected archive failure".into())
    });
    assert_eq!(inserted.unwrap_err(),"injected archive failure");
    assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,1);
    assert_eq!(db.query_row("SELECT count(*) FROM project_version",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    let (saved,receipt)=working_draft::save_working_draft_transaction(&mut db,&project.project_id,Some(1),&source,|tx,saved|{
        tx.execute("INSERT INTO project_version(project_version_id,project_id,name,saved_at) VALUES(?1,?2,'测试',?3)",rusqlite::params![version,saved.project_id,saved.saved_at]).unwrap();Ok(version.to_owned())
    }).unwrap();
    assert_eq!(saved.revision,2);assert_eq!(receipt,version);
}
#[test]
fn project_workspace_archive_reopens_exactly_and_new_save_keeps_parent_immutable(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]["input"]["models"]=json!(["PV"]);
    raw["couplingWorkspace"]["input"]["evaluation"]=json!({"operatingYears":25,"discountRate":"0.06"});
    let source:DraftContent=serde_json::from_value(raw).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let mut receipts=ProjectCalculationReceipts::default();let hash=input_fingerprint(&source).unwrap();
    let token=receipts.begin("test",&project.project_id,1,&hash).unwrap();receipts.seed_storage_test_records("test");
    let selection:CalculationSelection=serde_json::from_value(json!({"actual":{"physicalRequestId":"p","financeRequestId":"f"},"baselines":{"PV":{"physicalRequestId":"p","financeRequestId":"f"}}})).unwrap();
    let first=save_record(&mut db,&mut receipts,"test",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:hash.clone(),selection:selection.clone()})).unwrap();
    assert_eq!(first.draft_revision,2);assert!(first.project_version_id.is_some());
    let reopened=open_project(&db,&project.project_id).unwrap();assert_eq!(reopened["archive"]["content"],serde_json::to_value(&source).unwrap());
    assert_eq!(reopened["archiveSha256"],first.archive_sha256.clone().unwrap());
    let token=receipts.begin("test",&project.project_id,2,&hash).unwrap();receipts.seed_storage_test_records("test");
    let second=save_record(&mut db,&mut receipts,"test",&project.project_id,2,&source,Some(&CalculationSave{token,input_fingerprint:hash,selection})).unwrap();
    assert_ne!(first.project_version_id,second.project_version_id);
    let parent:String=db.query_row("SELECT parent_project_version_id FROM project_version WHERE project_version_id=?1",[second.project_version_id.unwrap()],|r|r.get(0)).unwrap();assert_eq!(parent,first.project_version_id.unwrap());
    assert_eq!(db.query_row("SELECT count(*) FROM project_coupling_archive",[],|r|r.get::<_,i64>(0)).unwrap(),2);
}
#[test]
fn project_workspace_stale_receipt_cannot_write_new_inputs_or_advance_revision(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();
    working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let mut receipts=ProjectCalculationReceipts::default();
    let selection:CalculationSelection=serde_json::from_value(json!({"actual":{"physicalRequestId":"fake","financeRequestId":"fake"},"baselines":{}})).unwrap();
    let fake=CalculationSave{token:"fake".into(),input_fingerprint:"a".repeat(64),selection};
    assert!(save_record(&mut db,&mut receipts,"test",&project.project_id,1,&source,Some(&fake)).is_err());
    assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,1);
    let saved=save_record(&mut db,&mut receipts,"test",&project.project_id,1,&source,None).unwrap();assert!(saved.project_version_id.is_none());assert!(saved.archive_sha256.is_none());
}
#[test]
fn project_workspace_begin_binds_native_fingerprint_and_rejects_foreign_fields(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();
    working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let mut receipts=ProjectCalculationReceipts::default();
    let binding=begin_run(&db,&mut receipts,"main",&project.project_id,1,&source).unwrap();
    assert_eq!(binding["inputFingerprint"],input_fingerprint(&source).unwrap());
    receipts.check("main",binding["token"].as_str().unwrap(),&project.project_id,1,binding["inputFingerprint"].as_str().unwrap()).unwrap();
    assert_eq!(begin_run(&db,&mut receipts,"main",&project.project_id,2,&source).unwrap_err(),"DRAFT_REVISION_CONFLICT");
    // The environment survives the next saved input of this project only.
    let next=begin_run(&db,&mut receipts,"main",&project.project_id,1,&source).unwrap();
    assert_eq!(receipts.active("main",binding["token"].as_str().unwrap()).unwrap_err(),"PROJECT_RUN_STALE");receipts.active("main",next["token"].as_str().unwrap()).unwrap();
    receipts.project_active("main",&project.project_id).unwrap();
    assert!(receipts.project_active("main","00000000-0000-4000-8000-000000000001").is_err()&&receipts.project_active("other",&project.project_id).is_err());
    let mut raw=serde_json::to_value(&source).unwrap();raw["objectiveText"]=json!("not owned by coupled workspace");
    let other:DraftContent=serde_json::from_value(raw).unwrap();
    assert!(save_record(&mut db,&mut receipts,"main",&project.project_id,1,&other,None).is_err());
    assert_eq!(begin_run(&db,&mut receipts,"main",&project.project_id,1,&other).unwrap_err(),"PROJECT_WORKSPACE_FIELD_CONFLICT");
    assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,1);
}
#[test]
fn project_workspace_creation_is_atomic_and_retry_never_converts_legacy(){
    let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let raw:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap();
    let current=crate::load_policy::parse_current(&raw["currents"][1],"CN").unwrap();
    let request=crate::load_policy::PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:"CN".into(),policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:current.default_parameters.unwrap()};
    db.execute_batch("CREATE TRIGGER reject_workspace BEFORE INSERT ON project_working_draft BEGIN SELECT RAISE(ABORT,'injected');END;").unwrap();
    assert!(working_draft::create_project_workspace(&mut db,"SINGLE_ENTERPRISE",&request,None).is_err());
    assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),0);
    db.execute_batch("DROP TRIGGER reject_workspace;").unwrap();
    let project=working_draft::create_project_workspace(&mut db,"SINGLE_ENTERPRISE",&request,None).unwrap();
    let local_month:String=db.query_row("SELECT strftime('%Y-%m',?1,'localtime')",[&project.created_at],|row|row.get(0)).unwrap();
    let year:i32=local_month[0..4].parse().unwrap();
    let month:u32=local_month[5..7].parse().unwrap();
    let expected_month=if month==1{format!("{}-12",year-1)}else{format!("{year}-{:02}",month-1)};
    let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();
    let saved_json=serde_json::to_value(&saved.content).unwrap();
    assert_eq!(saved_json["couplingWorkspace"]["input"]["common"]["businessMonth"],expected_month);
    let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();
    let value=serde_json::to_value(&saved.content).unwrap();assert!(validate_workspace(&value["couplingWorkspace"]).is_ok());
    assert!(value["couplingWorkspace"]["input"]["evaluation"]["operatingYears"].is_null());
    let mut historical=saved.content.clone();
    if let DraftContent::V4(value)=&mut historical{value.coupling_workspace=Some(empty_workspace("2024-05"));}
    working_draft::save_working_draft(&mut db,&project.project_id,Some(saved.revision),&historical).unwrap();
    assert_eq!(working_draft::create_project_workspace(&mut db,"SINGLE_ENTERPRISE",&request,None).unwrap(),project);
    let reopened=serde_json::to_value(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().content).unwrap();
    assert_eq!(reopened["couplingWorkspace"]["input"]["common"]["businessMonth"],"2024-05");
    assert!(working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&request).is_err());
    let mut legacy=request.clone();legacy.operation_id=uuid::Uuid::new_v4().to_string();
    let old=working_draft::create_local_project_with_defaults(&mut db,"SINGLE_ENTERPRISE",&legacy).unwrap();
    assert!(working_draft::create_project_workspace(&mut db,"SINGLE_ENTERPRISE",&legacy,None).is_err());
    assert!(serde_json::to_value(working_draft::open_working_draft(&db,&old.project_id).unwrap().unwrap().content).unwrap().get("couplingWorkspace").is_none());
}

#[test]
#[ignore="explicit owned runtime and frontend-generated controlled chain fixture; isolated SQLite only"]
fn project_workspace_real_runtime_save_close_reopen_and_finance_reuse(){
    let fixture:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_PROJECT_CHAIN_FIXTURE").expect("explicit fixture required")).unwrap()).unwrap();
    assert_eq!(fixture["kind"],"CONTROLLED_TEST_ONLY_NOT_PLATFORM_DEFAULTS");
    let resource=std::path::PathBuf::from(std::env::var("YHC_PROJECT_TEST_RESOURCES").expect("explicit runtime required"));
    let dir=tempfile::tempdir().unwrap();let path=dir.path().join("project.sqlite3");
    let mut db=Connection::open(&path).unwrap();working_draft::apply_migrations(&mut db).unwrap();
    let old=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
    let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]=fixture["workspace"].clone();
    let source:DraftContent=serde_json::from_value(raw).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
    let mut receipts=ProjectCalculationReceipts::default();let binding=begin_run(&db,&mut receipts,"test",&project.project_id,1,&source).unwrap();
    let token=binding["token"].as_str().unwrap();
    let jobs=std::sync::Arc::new(crate::formal_runtime::FormalJobs::default());
    for (id,record) in fixture["calculation"]["records"].as_object().unwrap(){
        let flag=jobs.begin("test",id).unwrap();
        let checked=tauri::async_runtime::block_on(crate::formal_runtime::compute_started_record(resource.clone(),record["request"].clone(),record["boundRequest"].clone(),jobs.clone(),"test".into(),flag)).unwrap();
        assert_eq!(checked.result(),&record["result"],"{id}");
        receipts.capture("test",token,checked).unwrap();
    }
    let selection:CalculationSelection=serde_json::from_value(fixture["calculation"]["selection"].clone()).unwrap();
    let first=save_record(&mut db,&mut receipts,"test",&project.project_id,1,&source,Some(&CalculationSave{token:token.into(),input_fingerprint:binding["inputFingerprint"].as_str().unwrap().into(),selection:selection.clone()})).unwrap();
    drop(db);let mut db=Connection::open(&path).unwrap();let opened=open_project(&db,&project.project_id).unwrap();
    assert_eq!(opened["archive"]["content"],serde_json::to_value(&source).unwrap());assert_eq!(opened["archiveSha256"],first.archive_sha256.clone().unwrap());
    assert!(working_draft::open_working_draft(&db,&old.project_id).unwrap().is_none());
    let archived=opened["archive"].clone();
    let mut changed=serde_json::to_value(&source).unwrap();changed["couplingWorkspace"]["input"]["evaluation"]["discountRate"]=json!("0.08");
    let changed:DraftContent=serde_json::from_value(changed).unwrap();
    // Auto-save the changed input before binding the next run. Physical receipts must remain reusable.
    let input_saved=save_record(&mut db,&mut receipts,"test",&project.project_id,2,&changed,None).unwrap();
    assert_eq!(input_saved.draft_revision,3);assert!(input_saved.project_version_id.is_none());
    let binding=begin_run(&db,&mut receipts,"test",&project.project_id,3,&changed).unwrap();let token=binding["token"].as_str().unwrap();
    // Reuse only the checked physical records; finance is genuinely rerun.
    for (id,record) in fixture["calculation"]["records"].as_object().unwrap(){
        if record["operation"]!="MODEL_FINANCIAL_STATEMENTS_V1"{continue;}
        let mut request=record["request"].clone();request["payload"]["evaluation"]["discountRate"]=json!("0.08");
        let flag=jobs.begin("test",id).unwrap();
        let checked=tauri::async_runtime::block_on(crate::formal_runtime::compute_started_record(resource.clone(),request.clone(),request,jobs.clone(),"test".into(),flag)).unwrap();
        receipts.capture("test",token,checked).unwrap();
    }
    let second=save_record(&mut db,&mut receipts,"test",&project.project_id,3,&changed,Some(&CalculationSave{token:token.into(),input_fingerprint:binding["inputFingerprint"].as_str().unwrap().into(),selection})).unwrap();
    assert_ne!(first.project_version_id,second.project_version_id);
    let previous:String=db.query_row("SELECT payload_json FROM project_coupling_archive WHERE project_version_id=?1",[first.project_version_id.unwrap()],|r|r.get(0)).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&previous).unwrap(),archived);
    assert_eq!(open_project(&db,&project.project_id).unwrap()["archive"]["content"],serde_json::to_value(changed).unwrap());
    let history:Vec<(String,String)>=db.prepare("SELECT payload_json,payload_sha256 FROM project_coupling_archive ORDER BY project_version_id").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?))).unwrap().map(Result::unwrap).collect();
    remove_project(&mut db,&project.project_id,4).unwrap();drop(db);let db=Connection::open(&path).unwrap();
    let retained:Vec<(String,String)>=db.prepare("SELECT payload_json,payload_sha256 FROM project_coupling_archive ORDER BY project_version_id").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?))).unwrap().map(Result::unwrap).collect();
    assert_eq!(history,retained);assert_eq!(retained.len(),2);assert_eq!(working_draft::list_local_projects(&db).unwrap().len(),1);
    println!("PROJECT_CHAIN_NATIVE: real runtime full results and hashes identical; isolated SQLite autosave/close/reopen; finance-only rerun; removal retains both immutable archives; old project preserved; user database untouched");
}

#[test]
#[ignore="explicit owned resident runtime and same real input; isolated SQLite only"]
fn resident_v11_project_save_reopen_modify_and_finance_reuse(){
 use crate::{coupled_resident,formal_runtime};use std::sync::{Arc,atomic::AtomicBool};
 let root=std::path::PathBuf::from(std::env::var("YHC_RESIDENT_PROJECT_EVIDENCE").expect("owned evidence"));
 let read=|name:&str|->Value{serde_json::from_slice(&std::fs::read(root.join(name)).unwrap()).unwrap()};
 let physical=read("m3-bound-physical-input.json");let financial=read("m3-native-finance-200.json");let baselines=read("m3-native-baseline-physical.json");let baseline_finance=read("m3-native-baseline-finance-requests.json");
 let fixture:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_RESIDENT_PROJECT_SOURCE").expect("exact adopted project fixture")).unwrap()).unwrap();
 let resources=std::path::PathBuf::from(std::env::var("YHC_RESIDENT_TEST_RESOURCES").expect("owned runtime"));
 let directory=tempfile::tempdir().unwrap();let database=directory.path().join("resident-project.sqlite3");let mut db=Connection::open(&database).unwrap();working_draft::apply_migrations(&mut db).unwrap();
 let old=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]=fixture["couplingWorkspace"].clone();raw["couplingWorkspace"]["input"]["modelInputs"]["PV"]["capacityKw"]="200".into();
 raw["couplingWorkspace"]["input"]["evaluation"]=json!({"operatingYears":25,"discountRate":"0.06"});raw["couplingWorkspace"]["editor"]["pvManualCapacity"]=true.into();
 let source:DraftContent=serde_json::from_value(raw).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut receipts=ProjectCalculationReceipts::default();let binding=begin_run(&db,&mut receipts,"resident-project",&project.project_id,1,&source).unwrap();let token=binding["token"].as_str().unwrap();
 let mut request=physical["request"].clone();request["contractVersion"]="1.1.0".into();request["numericPolicy"]=coupled_resident::numeric_policy();let envelope=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":request["requestId"],"payload":request});
 let resident=coupled_resident::ResidentJobs::default();let prepared=resident.prepare(resources.clone(),"resident-project".into(),Some(project.project_id.clone()),"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();let session=resident.get("resident-project",Some(&project.project_id),prepared["sessionId"].as_str().unwrap()).unwrap();
 let pid=financial["runIdentity"]["runId"].as_str().unwrap();session.execute("delta",&json!({"sessionId":session.id,"generation":2,"requestId":pid,"delta":{"installedCapacityKw":"200","operatingYears":25}})).unwrap();
 let checked=session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).unwrap().record.unwrap();receipts.capture("resident-project",token,checked).unwrap();
 session.execute("finance",&json!({"sessionId":session.id,"generation":3,"request":financial})).unwrap();let checked=session.execute("readFull",&json!({"sessionId":session.id,"generation":3,"role":"finance"})).unwrap().record.unwrap();receipts.capture("resident-project",token,checked).unwrap();
 let jobs=Arc::new(formal_runtime::FormalJobs::default());let compute=|request:Value|{let id=request["requestId"].as_str().unwrap();let flag=jobs.begin("original-baselines",id).unwrap();tauri::async_runtime::block_on(formal_runtime::compute_started_record(resources.clone(),request.clone(),request,jobs.clone(),"original-baselines".into(),flag)).unwrap()};
 let mut selected=serde_json::Map::new();for model in ["PV","STORAGE"]{let record=&baselines["records"][model]["checkedRecord"];let checked=compute(record["request"].clone());assert_eq!(checked.result(),&record["result"]);receipts.capture("resident-project",token,checked).unwrap();let request=&baseline_finance["requests"][model];let envelope=json!({"protocolVersion":1,"operation":"MODEL_FINANCIAL_STATEMENTS_V1","requestId":request["requestId"],"payload":request});receipts.capture("resident-project",token,compute(envelope)).unwrap();selected.insert(model.into(),json!({"physicalRequestId":record["request"]["requestId"],"financeRequestId":request["requestId"]}));}
 let selection:CalculationSelection=serde_json::from_value(json!({"actual":{"physicalRequestId":pid,"financeRequestId":financial["requestId"]},"baselines":selected})).unwrap();
 let first=save_record(&mut db,&mut receipts,"resident-project",&project.project_id,1,&source,Some(&CalculationSave{token:token.into(),input_fingerprint:binding["inputFingerprint"].as_str().unwrap().into(),selection:selection.clone()})).unwrap();drop(db);
 let mut db=Connection::open(&database).unwrap();let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["calculation"]["records"][pid]["result"]["contractVersion"],"1.1.0");let previous=opened["archive"].clone();
 let mut changed=serde_json::to_value(&source).unwrap();changed["couplingWorkspace"]["input"]["evaluation"]["discountRate"]="0.07".into();let changed:DraftContent=serde_json::from_value(changed).unwrap();save_record(&mut db,&mut receipts,"resident-project",&project.project_id,2,&changed,None).unwrap();
 let binding=begin_run(&db,&mut receipts,"resident-project",&project.project_id,3,&changed).unwrap();let token=binding["token"].as_str().unwrap();let mut request=financial.clone();request["requestId"]=json!(uuid::Uuid::new_v4().to_string());request["evaluation"]["discountRate"]="0.07".into();session.execute("finance",&json!({"sessionId":session.id,"generation":4,"request":request})).unwrap();let checked=session.execute("readFull",&json!({"sessionId":session.id,"generation":4,"role":"finance"})).unwrap().record.unwrap();receipts.capture("resident-project",token,checked).unwrap();
 let mut selection=selection;selection.actual.finance_request_id=request["requestId"].as_str().unwrap().into();for model in ["PV","STORAGE"]{let mut request=baseline_finance["requests"][model].clone();request["requestId"]=json!(uuid::Uuid::new_v4().to_string());request["evaluation"]["discountRate"]="0.07".into();let envelope=json!({"protocolVersion":1,"operation":"MODEL_FINANCIAL_STATEMENTS_V1","requestId":request["requestId"],"payload":request});receipts.capture("resident-project",token,compute(envelope)).unwrap();selection.baselines.get_mut(model).unwrap().finance_request_id=request["requestId"].as_str().unwrap().into();}
 let second=save_record(&mut db,&mut receipts,"resident-project",&project.project_id,3,&changed,Some(&CalculationSave{token:token.into(),input_fingerprint:binding["inputFingerprint"].as_str().unwrap().into(),selection})).unwrap();assert_ne!(first.project_version_id,second.project_version_id);
 let original:String=db.query_row("SELECT payload_json FROM project_coupling_archive WHERE project_version_id=?1",[first.project_version_id.unwrap()],|r|r.get(0)).unwrap();assert_eq!(serde_json::from_str::<Value>(&original).unwrap(),previous);assert!(working_draft::open_working_draft(&db,&old.project_id).unwrap().is_none());
 let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["content"],serde_json::to_value(&changed).unwrap());
 if let Ok(output)=std::env::var("YHC_RESIDENT_PROJECT_OUTPUT"){std::fs::write(output,serde_json::to_vec(&opened).unwrap()).unwrap();}
 resident.cancel("resident-project",None);println!("RESIDENT_PROJECT_CHAIN: actual V1.1 and original baselines; isolated SQLite save/reopen/finance-only rerun; immutable archive retained; user database untouched");
}

#[test]
fn input_transport_fingerprint_is_exact_and_owner_is_current(){
    let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};
    v.coupling_workspace.as_mut().unwrap()["input"]["modelInputs"]["PV"]=json!({"capacityKw":"200"});
    v.coupling_workspace.as_mut().unwrap()["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
    let plan=InputFingerprint::new(&source).unwrap();
    assert_eq!(plan.fingerprint(&source).unwrap(),input_fingerprint(&source).unwrap());
    for capacity in ["192.4","200","200.0000","210"] {
        let mut next=source.clone();let DraftContent::V4(v)=&mut next else{panic!()};
        v.coupling_workspace.as_mut().unwrap()["input"]["modelInputs"]["PV"]["capacityKw"]=json!(capacity);
        assert_eq!(plan.fingerprint(&next).unwrap(),input_fingerprint(&next).unwrap());
    }
    let owners=InputRegistry::default();let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();let project=uuid::Uuid::new_v4().to_string();
    let a=owners.reserve("main",&client,&id,1,&project,"CN",9,true).unwrap();
    let b=owners.reserve("main",&client,&id,2,&project,"CN",9,false).unwrap();
    assert_eq!(a.check().unwrap_err(),"PROJECT_RUN_STALE");assert!(b.check().is_ok());
    assert!(owners.reserve("other",&client,&id,3,&project,"CN",9,false).is_err());
    assert!(owners.reserve("main",&client,&id,1,&project,"CN",9,false).is_err());
    owners.dispose("main","wrong",&id);assert!(b.check().is_ok());
    owners.dispose("main",&client,&id);assert!(b.check().is_err());
}

#[test]
fn input_transport_saves_before_binding_rolls_back_and_tracks_archive_revision(){
 for models in [json!(["PV"]),json!(["PV","STORAGE"]),json!(["WIND"]),json!(["STORAGE"]),json!(["CHARGING"])]{
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let wind=models==json!(["WIND"]);let storage=models==json!(["STORAGE"]);let charging=models==json!(["CHARGING"]);let field=if wind{"windCapacityKw"}else if storage{"storageCapacityKwh"}else if charging{"chargingCount"}else{"pvCapacityKw"};let model=if wind{"WIND"}else if storage{"STORAGE"}else if charging{"CHARGING"}else{"PV"};let capacity_key=if storage{"capacityKwh"}else if charging{"count"}else{"capacityKw"};
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=models;w["input"]["modelInputs"][model]=json!({});w["input"]["modelInputs"][model][capacity_key]=if charging{json!(1)}else{json!("200")};w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let owners=InputRegistry::default();let records=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 let reserve=|seq,prepare|owners.reserve("main",&client,&id,seq,&project.project_id,"CN",7,prepare).unwrap();
 let payload=json!({"schemaVersion":1.1,"action":"prepare","clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"expectedRevision":1,"content":source});validate_input_transport(&payload).unwrap();
 let receipt=save_bound_input(&mut db,&records,"main",&reserve(1,true),&payload).unwrap();assert_eq!(receipt["draftRevision"],2);assert_eq!(receipt["inputFingerprint"],input_fingerprint(&source).unwrap());
 records.lock().unwrap().check("main",receipt["token"].as_str().unwrap(),&project.project_id,2,receipt["inputFingerprint"].as_str().unwrap()).unwrap();
 let mut delta=serde_json::Map::new();for(i,(f,v))in INPUT_FIELDS.iter().zip(delta_values(&source).unwrap()).enumerate(){delta.insert(if i==0{field}else{f}.to_string(),v);}delta.insert(field.into(),if charging{json!(2)}else{json!("210")});
 let mut edit=json!({"schemaVersion":1.1,"action":"edit","clientId":client,"inputOwnerId":id,"sequence":2,"projectId":project.project_id,"expectedRevision":2,"sourceFingerprint":receipt["sourceFingerprint"],"delta":delta});validate_input_transport(&edit).unwrap();
 let second=save_bound_input(&mut db,&records,"main",&reserve(2,false),&edit).unwrap();let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(saved.revision,3);assert_eq!(second["inputFingerprint"],input_fingerprint(&saved.content).unwrap());
 assert_eq!(workspace_ref(&saved.content).unwrap()["input"]["modelInputs"][model][capacity_key],if charging{json!(2)}else{json!("210")});
 edit["sequence"]=json!(3);edit["expectedRevision"]=json!(3);edit["delta"]["pvManualCapacity"]=json!("bad");assert!(save_bound_input(&mut db,&records,"main",&reserve(3,false),&edit).is_err());assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().content,saved.content);
 edit["sequence"]=json!(4);edit["delta"]["pvManualCapacity"]=workspace_ref(&saved.content).unwrap()["editor"]["pvManualCapacity"].clone();let fourth=save_bound_input(&mut db,&records,"main",&reserve(4,false),&edit).unwrap();assert_eq!(fourth["draftRevision"],4);
 let unchanged=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();let archive_save=save_record(&mut db,&mut records.lock().unwrap(),"main",&project.project_id,4,&unchanged.content,None).unwrap();owners.reconcile("main",&project.project_id,archive_save.draft_revision,&input_fingerprint(&unchanged.content).unwrap(),&working_draft::stored_draft_header(&db,&project.project_id).unwrap().unwrap().body_sha256);
 edit["sequence"]=json!(5);edit["expectedRevision"]=json!(5);assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(5,false),&edit).unwrap()["draftRevision"],6);
 let mut wrong=edit.clone();wrong["extra"]=json!(true);assert!(validate_input_transport(&wrong).is_err());
 let mut wrong=edit.clone();let wrong_delta=wrong["delta"].as_object_mut().unwrap();let capacity=wrong_delta.remove(field).unwrap();wrong_delta.insert(if wind{"pvCapacityKw"}else{"windCapacityKw"}.into(),capacity);wrong["expectedRevision"]=json!(6);validate_input_transport(&wrong).unwrap();
 assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(6,false),&wrong).unwrap_err(),"PROJECT_INPUT_DELTA_INVALID");
 edit["sequence"]=json!(7);edit["expectedRevision"]=json!(6);edit["sourceFingerprint"]=json!("0".repeat(64));assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(7,false),&edit).unwrap_err(),"PROJECT_INPUT_SOURCE_CHANGED");
 assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,6);
 }
}

#[test]
fn input_transport_actual_project_original_fingerprint_and_repository_timing(){
 let Ok(path)=std::env::var("YHC_PROJECT_INPUT_TEST_CONTENT")else{return};let source:DraftContent=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let owners=InputRegistry::default();let records=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 let start=std::time::Instant::now();let ticket=owners.reserve("main",&client,&id,1,&project.project_id,"CN",7,true).unwrap();let receipt=save_bound_input(&mut db,&records,"main",&ticket,&json!({"action":"prepare","expectedRevision":1,"content":source})).unwrap();println!("REAL_INPUT_PREPARE_MS {:.2}",start.elapsed().as_secs_f64()*1000.0);assert_eq!(receipt["inputFingerprint"],input_fingerprint(&source).unwrap());
 for(i,capacity)in ["192.4","200","210","200.0000"].iter().enumerate(){
  let mut delta=serde_json::Map::new();for(f,v)in INPUT_FIELDS.iter().zip(delta_values(&source).unwrap()){delta.insert(f.to_string(),v);}delta.insert("pvCapacityKw".into(),json!(capacity));
  let seq=i as u64+2;let ticket=owners.reserve("main",&client,&id,seq,&project.project_id,"CN",7,false).unwrap();let start=std::time::Instant::now();let result=save_bound_input(&mut db,&records,"main",&ticket,&json!({"action":"edit","expectedRevision":seq,"sourceFingerprint":receipt["sourceFingerprint"],"delta":delta})).unwrap();println!("REAL_INPUT_EDIT_MS capacity={} {:.2}",capacity,start.elapsed().as_secs_f64()*1000.0);
  let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(result["inputFingerprint"],input_fingerprint(&saved.content).unwrap());
 }
}

#[test]
fn local_optimized_profile_and_main_close_keep_original_guards(){
 assert!(cfg!(debug_assertions),"local acceptance must keep debug assertions");
 assert!(std::panic::catch_unwind(||std::hint::black_box(u64::MAX)+std::hint::black_box(1u64)).is_err(),"local acceptance must retain overflow checks");
 let capability:Value=serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
 assert_eq!(capability["windows"],json!(["main"]));
 assert_eq!(capability["permissions"],json!(["core:default","core:window:allow-close","core:window:allow-destroy"]));
 assert!(capability.get("remote").is_none(),"no new remote origin admission");
 let manifest=include_str!("../Cargo.toml");
 for package in ["yhcpower-desktop-rebuild","serde_json","jsonschema"] {
  let section=format!("[profile.dev.package.{package}]\nopt-level = 2\ndebug-assertions = true\noverflow-checks = true");
  assert!(manifest.replace("\r\n","\n").contains(&section),"missing explicitly guarded local profile for {package}");
 }
}

#[test]
fn input_transport_refuses_same_revision_stored_body_drift(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=json!(["PV","STORAGE"]);w["input"]["modelInputs"]["PV"]=json!({"capacityKw":"200"});w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let owners=InputRegistry::default();let records=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 let first=owners.reserve("main",&client,&id,1,&project.project_id,"CN",7,true).unwrap();let receipt=save_bound_input(&mut db,&records,"main",&first,&json!({"action":"prepare","expectedRevision":1,"content":source})).unwrap();
 let mut changed=source.clone();let DraftContent::V4(v)=&mut changed else{panic!()};v.project_name="Same revision external change".into();let stored=serde_json::to_string(&changed).unwrap();db.execute("UPDATE project_working_draft SET draft_json=?1 WHERE project_id=?2",params![stored,project.project_id]).unwrap();
 let mut delta=serde_json::Map::new();for(f,v)in INPUT_FIELDS.iter().zip(delta_values(&source).unwrap()){delta.insert(f.to_string(),v);}delta.insert("pvCapacityKw".into(),json!("210"));
 let next=owners.reserve("main",&client,&id,2,&project.project_id,"CN",7,false).unwrap();let outcome=save_bound_input(&mut db,&records,"main",&next,&json!({"action":"edit","expectedRevision":2,"sourceFingerprint":receipt["sourceFingerprint"],"delta":delta}));
 assert_eq!(outcome.unwrap_err(),"PROJECT_INPUT_SOURCE_CHANGED");let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(saved.revision,2);assert_eq!(saved.content,changed);
}

#[test]
fn owned_input_projection_matches_original_validator_on_every_mutable_slot(){
 let mut base=content();let DraftContent::V4(v)=&mut base else{panic!()};
 let w=v.coupling_workspace.as_mut().unwrap();w["input"]["modelInputs"]["PV"]=json!({"capacityKw":"200"});w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 assert!(working_draft::validate_content(&base).is_ok());
 let cases=[(INPUT_PATHS[0],json!("210")),(INPUT_PATHS[1],json!({"operatingYears":25,"discountRate":"0.07"})),(INPUT_PATHS[1],json!({"operatingYears":25,"discountRate":0.07})),(INPUT_PATHS[1],json!({"operatingYears":25,"discountRate":"0.07","extra":true})),(INPUT_PATHS[2],Value::Null),(INPUT_PATHS[3],json!({"UNKNOWN":{}})),(INPUT_PATHS[4],json!({"enabled":true,"values":false})),(INPUT_PATHS[5],json!(false)),(INPUT_PATHS[6],json!({"UNKNOWN":[]})),(INPUT_PATHS[7],json!({"PV":["x","x"]})),(INPUT_PATHS[8],json!(0)),(INPUT_PATHS[8],json!(true))];
 let mut accepted=0;let mut rejected=0;
 for(path,value)in cases{let mut next=base.clone();let DraftContent::V4(v)=&mut next else{panic!()};*v.coupling_workspace.as_mut().unwrap().pointer_mut(path).unwrap()=value;
 let full=working_draft::validate_content(&next).is_ok();assert_eq!(validate_input_edit(&next).is_ok(),full,"{path}");if full{accepted+=1}else{rejected+=1}
 }
 assert!(accepted>=3&&rejected>=8);
}

#[test]
fn latest_archive_ties_keep_original_rowid_order_and_skip_unarchived_versions(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();let draft=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut expected=String::new();
 for i in 1..=3{
  let version=uuid::Uuid::new_v4().to_string();db.execute("INSERT INTO project_version(project_version_id,project_id,parent_project_version_id,name,saved_at)VALUES(?1,?2,?3,'tie','2026-10-25T00:00:00Z')",params![version,project.project_id,if expected.is_empty(){None}else{Some(expected.clone())}]).unwrap();
  if i==3{continue;}
  let value=json!({"schemaVersion":1,"projectId":project.project_id,"projectVersionId":version,"draftRevision":draft.revision,"content":source,"inputFingerprint":input_fingerprint(&source).unwrap(),"calculation":{},"createdAt":"2026-10-25T00:00:00Z"});let raw=value.to_string();
  db.execute("INSERT INTO project_coupling_archive(project_version_id,schema_version,payload_json,payload_sha256,created_at)VALUES(?1,1,?2,?3,'2026-10-25T00:00:00Z')",params![version,raw,crate::portable::digest(raw.as_bytes())]).unwrap();expected=version;
 }
 let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["projectVersionId"],expected);verify_opened_source(&db,&opened).unwrap();
 db.execute("UPDATE project_working_draft SET draft_json=json_set(draft_json,'$.projectName','same-revision-drift') WHERE project_id=?1",[&project.project_id]).unwrap();assert!(verify_opened_source(&db,&opened).is_err());
}
#[test]
fn real_saved_open_query_profile_and_exact_original_response(){
 let Ok(path)=std::env::var("YHC_SAVED_READ_DB")else{return;};let fixture:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_V12_OPENED").unwrap()).unwrap()).unwrap();let project=fixture["draft"]["projectId"].as_str().unwrap();
 let db=Connection::open_with_flags(&path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();let started=std::time::Instant::now();let opened=open_project(&db,project).unwrap();let open_seconds=started.elapsed().as_secs_f64();assert_eq!(opened,fixture);verify_opened_source(&db,&opened).unwrap();
 println!("SAVED_OPEN_ORIGINAL_RESPONSE_EQUAL seconds={open_seconds}");
 let dir=tempfile::tempdir().unwrap();let copy=dir.path().join("owned.sqlite3");std::fs::copy(path,&copy).unwrap();let mutable=Connection::open(copy).unwrap();
 let refused=mutable.execute("UPDATE project_coupling_archive SET payload_json=payload_json||' ' WHERE project_version_id=?1",[opened["archive"]["projectVersionId"].as_str().unwrap()]).unwrap_err();assert!(refused.to_string().contains("PROJECT_COUPLING_ARCHIVE_IMMUTABLE"));verify_opened_source(&mutable,&opened).unwrap();
}

#[test]
fn packed_archive_opens_original_logical_data_and_preserves_legacy_history(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();let draft=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut parent:Option<String>=None;let mut legacy=None;
 for packed in [false,true]{
  let version=uuid::Uuid::new_v4().to_string();db.execute("INSERT INTO project_version(project_version_id,project_id,parent_project_version_id,name,saved_at)VALUES(?1,?2,?3,'codec','2026-10-26T00:00:00Z')",params![version,project.project_id,parent]).unwrap();
  let payload=json!({"schemaVersion":1,"projectId":project.project_id,"projectVersionId":version,"draftRevision":draft.revision,"content":source,"inputFingerprint":input_fingerprint(&source).unwrap(),"calculation":{"unchangedFacts":vec![json!({"numerator":"123456789012345678901234567890","denominator":"10000000000000000000000000000"});8760]},"createdAt":"2026-10-26T00:00:00Z"});
  let raw=if packed{crate::project_archive_codec::encode(&payload).unwrap()}else{payload.to_string()};let hash=crate::portable::digest(raw.as_bytes());
  if packed{assert_eq!(serde_json::from_str::<Value>(&raw).unwrap()["storageFormat"],"YHC_PROJECT_ARCHIVE_PACK_V1");}else{legacy=Some((version.clone(),raw.clone(),hash.clone()));}
  db.execute("INSERT INTO project_coupling_archive VALUES(?1,1,?2,?3,'2026-10-26T00:00:00Z')",params![version,raw,hash]).unwrap();let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"],payload);assert_eq!(opened["archiveSha256"],hash);verify_opened_source(&db,&opened).unwrap();parent=Some(version);
 }
 let (version,body,sha)=legacy.unwrap();let retained:(String,String)=db.query_row("SELECT payload_json,payload_sha256 FROM project_coupling_archive WHERE project_version_id=?1",[version],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();assert_eq!(retained,(body,sha));assert!(db.execute("DELETE FROM project_coupling_archive",[]).is_err());
}

#[test]
fn cancelled_archive_preparation_cannot_commit_or_consume_a_new_run(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]["input"]["models"]=json!(["PV"]);raw["couplingWorkspace"]["input"]["evaluation"]=json!({"operatingYears":25,"discountRate":"0.06"});let source:DraftContent=serde_json::from_value(raw).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("test",&project.project_id,1,&fingerprint).unwrap();receipts.seed_storage_test_records("test");let selection=serde_json::from_value(json!({"actual":{"physicalRequestId":"p","financeRequestId":"f"},"baselines":{"PV":{"physicalRequestId":"p","financeRequestId":"f"}}})).unwrap();let prepared=prepare_record(&db,&receipts,"test",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint.clone(),selection})).unwrap();let packed=prepared.pack(&db).unwrap();
 receipts.cancel("test");let current=receipts.begin("test",&project.project_id,1,&fingerprint).unwrap();assert_eq!(save_prepared_record(&mut db,&mut receipts,"test",&project.project_id,1,&source,packed).unwrap_err(),"PROJECT_RUN_STALE");assert!(receipts.active("test",&current).is_ok());assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,1);assert_eq!(db.query_row("SELECT count(*) FROM project_coupling_archive",[],|r|r.get::<_,i64>(0)).unwrap(),0);
}

#[test]
fn v2_real_saved_projection_is_small_current_and_complete_details_are_original(){
 let Ok(path)=std::env::var("YHC_KEY_METRICS_OPENED")else{return;};let opened:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();let displays:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_KEY_METRICS_REFERENCE").unwrap()).unwrap()).unwrap();
 let mut db=if let Ok(path)=std::env::var("YHC_SHARED_REAL_DB"){let path=std::path::PathBuf::from(path);assert!(!path.exists(),"test database must be new");Connection::open(path).unwrap()}else{Connection::open_in_memory().unwrap()};working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 // Restore the original published dependency in this new isolated test database.
 if let Some(rule)=opened.pointer("/draft/content/couplingWorkspace/input/financial/rule") {
  let country=rule["countryCode"].as_str().unwrap();
  let snapshot=json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]});
  crate::financial_capability::install(&db,country,None,&snapshot).unwrap();
 }
 let source:DraftContent=serde_json::from_value(opened["draft"]["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("v2-owner",&project.project_id,1,&fingerprint).unwrap();let selection:CalculationSelection=serde_json::from_value(opened["archive"]["calculation"]["selection"].clone()).unwrap();
 for(id,r)in opened["archive"]["calculation"]["records"].as_object().unwrap(){let mut checked=crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap();if id==&selection.actual.physical_request_id{checked=checked.with_display(displays["physical"].clone()).unwrap();}if id==&selection.actual.finance_request_id{checked=checked.with_display(displays["financial"].clone()).unwrap();}receipts.capture("v2-owner",&token,checked).unwrap();}
 let saved=save_record(&mut db,&mut receipts,"v2-owner",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();
 let raw:String=db.query_row("SELECT payload_json FROM project_coupling_archive WHERE project_version_id=?1",[saved.project_version_id.as_ref().unwrap()],|r|r.get(0)).unwrap();let header=crate::project_payload_store::projection(&raw).unwrap().unwrap();assert!(serde_json::to_vec(&header).unwrap().len()<=16384);
 let began=std::time::Instant::now();let fast=open_project_metrics(&db,&project.project_id).unwrap();assert!(fast.get("_fastRead").is_some());verify_opened_source(&db,&fast).unwrap();let token=receipts.begin_open("read");let prepared=ProjectCalculationReceipts::prepare_opened(&token,fast).unwrap();let view=receipts.publish_opened("read",&token,prepared).unwrap();let fast_seconds=began.elapsed().as_secs_f64();assert_eq!(view["saved"]["result"]["metrics"],displays["financial"]["metrics"]);assert_eq!(view["saved"]["result"]["keyMetrics"]["values"]["pvConsumptionRatio"],displays["physical"]["physical"]["pvConsumptionRatio"]);assert_eq!(view["saved"]["result"]["keyMetrics"]["comparisons"]["pvIndependentConsumptionRatio"],displays["physical"]["comparisons"]["pvIndependentConsumptionRatio"]);
 let light=receipts.opened_read("read",&project.project_id,&token).unwrap();let complete=open_project(&db,&project.project_id).unwrap();let full=ProjectCalculationReceipts::prepare_opened("complete",complete.clone()).unwrap();verify_opened_source(&db,full.source()).unwrap();assert_eq!(complete["archive"]["calculation"],opened["archive"]["calculation"]);assert!(receipts.opened_read("other",&project.project_id,&token).is_err());

 let mut page_timings=serde_json::Map::new();
 for page in ["FINANCE","ANALYSIS"]{
  let began=std::time::Instant::now();let part=read_saved_partition(&db,&light,page).unwrap();
  assert_eq!(part["selection"],opened["archive"]["calculation"]["selection"]);
  let records=part["records"].as_object().unwrap();assert_eq!(records.len(),3);
  for(id,record)in records{assert_eq!(record, &opened["archive"]["calculation"]["records"][id]);assert_eq!(record["operation"],if page=="FINANCE"{"MODEL_FINANCIAL_STATEMENTS_V1"}else{"COUPLED_FORMAL_FIRST_YEAR_V1"});}
  let wire=crate::project_payload_store::wire_value(&db,&part,"PROJECT_PARTITION_WIRE_V1").unwrap();
  assert_eq!(wire["sha256"],crate::portable::digest(wire["body"].as_str().unwrap().as_bytes()));
  let packed:Value=serde_json::from_str(wire["body"].as_str().unwrap()).unwrap();
  let blocks:std::collections::BTreeMap<String,crate::project_archive_codec::Block>=serde_json::from_value(packed["blocks"].clone()).unwrap();
  assert_eq!(crate::project_archive_codec::decode_shared(packed["manifest"].as_str().unwrap(),&|id|Ok(blocks.get(id).cloned())).unwrap(),part);
  if let Ok(dir)=std::env::var("YHC_SHARED_WIRE_OUTPUT"){std::fs::write(std::path::Path::new(&dir).join(format!("{page}.json")),serde_json::to_vec(&wire).unwrap()).unwrap();}
  page_timings.insert(page.into(),json!({"milliseconds":began.elapsed().as_secs_f64()*1000.,"wireBytes":serde_json::to_vec(&wire).unwrap().len(),"records":records.len()}));
 }
 assert!(read_saved_partition(&db,&light,"UNKNOWN").is_err());
 println!("SAVED_PAGE_READS {}",Value::Object(page_timings));
 db.execute_batch("SAVEPOINT negative_drift").unwrap(); db.execute("UPDATE project_working_draft SET draft_json=json_set(draft_json,'$.projectName','drift') WHERE project_id=?1",[&project.project_id]).unwrap();assert!(verify_opened_source(&db,&light).is_err()); db.execute_batch("ROLLBACK TO negative_drift; RELEASE negative_drift;").unwrap();
 println!("V2_REAL_FAST_READ_SECONDS={fast_seconds} projection_bytes={} original_complete_records_equal=true",serde_json::to_vec(&header).unwrap().len());
}


#[test]
fn opened_input_adoption_saves_only_the_declared_delta_with_original_repository_proof(){
 for models in [json!(["PV"]),json!(["PV","STORAGE"]),json!(["WIND"]),json!(["STORAGE"]),json!(["CHARGING"])]{for owned in [false,true]{
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let model=if models==json!(["WIND"]){"WIND"}else if models==json!(["STORAGE"]){"STORAGE"}else if models==json!(["CHARGING"]){"CHARGING"}else{"PV"};let charging=model=="CHARGING";let field=if model=="WIND"{"windCapacityKw"}else if model=="STORAGE"{"storageCapacityKwh"}else if charging{"chargingCount"}else{"pvCapacityKw"};let capacity_key=if model=="STORAGE"{"capacityKwh"}else if charging{"count"}else{"capacityKw"};
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=models.clone();w["input"]["modelInputs"][model]=json!({});w["input"]["modelInputs"][model][capacity_key]=if charging{json!(1)}else{json!("200")};w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 let saved=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let opened=json!({"draft":saved});let owners=InputRegistry::default();let receipts=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));
 let prepared=if owned{let checked=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();prepare_owned_opened_input(checked,7).unwrap().unwrap()}else{prepare_opened_input(&db,&opened,7).unwrap().unwrap()};let meta=owners.publish_opened("main",prepared).unwrap();let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 assert!(owners.reserve_opened("other",&client,&id,1,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).is_err());
 assert!(owners.reserve_opened("main",&client,&id,1,&project.project_id,"CN",8,meta["token"].as_str().unwrap()).is_err());
 let ticket=owners.reserve_opened("main",&client,&id,1,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).unwrap();
 let mut delta=serde_json::Map::new();for(f,v)in input_fields(workspace_ref(&source).unwrap()).iter().zip(delta_values(&source).unwrap()){delta.insert(f.to_string(),v);}delta.insert(field.into(),if charging{json!(2)}else{json!("210")});
 let request=json!({"schemaVersion":1.1,"action":"adopt-opened","clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"expectedRevision":1,"openedToken":meta["token"],"sourceFingerprint":meta["sourceFingerprint"],"delta":delta});validate_input_transport(&request).unwrap();assert!(request.get("content").is_none());
 let receipt=save_bound_input(&mut db,&receipts,"main",&ticket,&request).unwrap();let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();
 assert_eq!(saved.revision,2);assert_eq!(workspace_ref(&saved.content).unwrap()["input"]["modelInputs"][model][capacity_key],if charging{json!(2)}else{json!("210")});assert_eq!(receipt["inputFingerprint"],input_fingerprint(&saved.content).unwrap());
 assert!(owners.reserve_opened("main",&client,&id,2,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).is_err());
 }}
}


#[test]
fn opened_input_legacy_or_incomplete_remains_readable_without_fast_input_qualification(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut value=serde_json::to_value(content()).unwrap();let w=&mut value["couplingWorkspace"];w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=json!(["PV","STORAGE"]);w["input"]["modelInputs"]["PV"]=json!({"capacityKw":"200"});w["input"].as_object_mut().unwrap().remove("commonFinance");
 let source:DraftContent=serde_json::from_value(value.clone()).unwrap();let first=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 assert!(prepare_opened_input(&db,&json!({"draft":first}),7).unwrap().is_none());
 value["couplingWorkspace"]["input"]["commonFinance"]=json!({"enabled":false,"values":{}});let source:DraftContent=serde_json::from_value(value).unwrap();let saved=working_draft::save_working_draft(&mut db,&project.project_id,Some(1),&source).unwrap();
 let pretty=serde_json::to_string_pretty(&source).unwrap();db.execute("UPDATE project_working_draft SET draft_json=?1 WHERE project_id=?2",params![pretty,project.project_id]).unwrap();
 assert!(prepare_opened_input(&db,&json!({"draft":saved}),7).unwrap().is_none());assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().content,source);
 db.execute("UPDATE project_working_draft SET draft_json=json_set(draft_json,'$.projectName','actual drift') WHERE project_id=?1",[&project.project_id]).unwrap();
 assert_eq!(prepare_opened_input(&db,&json!({"draft":saved}),7).err().unwrap(),"PROJECT_INPUT_SOURCE_CHANGED");
}

#[test]
fn shared_storage_keeps_small_manifest_and_exact_logical_input(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
 let p=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let source=content();
 let saved=working_draft::save_working_draft(&mut db,&p.project_id,None,&source).unwrap();
 let body:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&p.project_id],|r|r.get(0)).unwrap();
 let manifest:Value=serde_json::from_str(&body).unwrap();
 assert_eq!(manifest["storageFormat"],"YHC_PROJECT_SHARED_V1","coupling draft must store a small reusable manifest");
 assert_eq!(manifest["displayProjection"]["inputFingerprint"],input_fingerprint(&source).unwrap());
 assert_eq!(serde_json::to_vec(&working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap().content).unwrap(),serde_json::to_vec(&source).unwrap());
 assert_eq!(working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap(),saved);
 let count:i64=db.query_row("SELECT count(*) FROM schema_migration WHERE version='000035_project_payload_block'",[],|r|r.get(0)).unwrap();assert_eq!(count,1);
}

#[test]
fn project_address_roundtrips_in_working_storage_and_original_creation_time_survives(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
 let p=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut raw=serde_json::to_value(content()).unwrap();raw["couplingWorkspace"]["editor"]["projectAddress"]=json!("科技路18号");
 let next:working_draft::DraftContent=serde_json::from_value(raw.clone()).unwrap();
 working_draft::save_working_draft(&mut db,&p.project_id,None,&next).unwrap();
 let opened=working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap();
 assert_eq!(serde_json::to_value(opened.content).unwrap()["couplingWorkspace"]["editor"]["projectAddress"],json!("科技路18号"));
 let projects=working_draft::list_local_projects(&db).unwrap();assert_eq!(projects[0].created_at,p.created_at);
 for bad in [json!(10),json!("x".repeat(501))]{raw["couplingWorkspace"]["editor"]["projectAddress"]=bad;assert!(validate_workspace(&raw["couplingWorkspace"]).is_err());}
}

#[test]
fn single_month_reference_uses_existing_project_storage_without_replacing_monthly_history(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let p=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut raw=serde_json::to_value(content()).unwrap();let c=&mut raw["couplingWorkspace"]["input"]["common"];c["energyInputMode"]=json!("MONTHLY_ENERGY");c["monthlyReferenceEnergyKwh"]=json!("125000");c["monthlyEnergyKwh"]=json!(vec!["100000";12]);
 let source:working_draft::DraftContent=serde_json::from_value(raw.clone()).unwrap();working_draft::save_working_draft(&mut db,&p.project_id,None,&source).unwrap();let saved=working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap();
 assert_eq!(serde_json::to_value(saved.content).unwrap(),raw);raw["couplingWorkspace"]["input"]["common"]["monthlyReferenceEnergyKwh"]=json!("-1");assert!(validate_workspace(&raw["couplingWorkspace"]).is_err());
}

#[test]
fn monthly_bill_demand_zero_and_mixed_capacity_survive_project_reopen_and_enter_input_identity(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();
 let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let mut source=content();
 let mut encoded=serde_json::to_value(&source).unwrap();
 encoded["couplingWorkspace"]["input"]["bill"]["months"]=Value::Array((0..12).map(|i|{let absolute=2025*12+9+i;json!({"month":format!("{:04}-{:02}",absolute/12,absolute%12+1),"totalKwh":null,"bandKwh":[null,null,null,null,null],"bandPrices":[null,null,null,null,null]})}).collect());
 let months=encoded["couplingWorkspace"]["input"]["bill"]["months"].as_array_mut().unwrap();
 assert_eq!(months.len(),12);months[0]["billing"]=json!({"basicChargeMethod":"DEMAND","maximumDemandKw":"300"});months[1]["billing"]=json!({"basicChargeMethod":"DEMAND","maximumDemandKw":"0"});months[2]["billing"]=json!({"basicChargeMethod":"CAPACITY"});
 source=serde_json::from_value(encoded).unwrap();let fingerprint=input_fingerprint(&source).unwrap();
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let checked=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(checked.draft().content,source);
 assert_eq!(checked.header().logical_sha256,fingerprint);
 let mut changed=serde_json::to_value(&source).unwrap();changed["couplingWorkspace"]["input"]["bill"]["months"][0]["billing"]["maximumDemandKw"]=json!("450");let changed:working_draft::DraftContent=serde_json::from_value(changed).unwrap();assert_ne!(input_fingerprint(&changed).unwrap(),fingerprint);
}

#[test]fn recognition_receipt_survives_original_repository_reopen_and_tampering_is_rejected(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let r=crate::data_recognition::tests::record();let current=json!({"countryCode":"CN","category":"DATA_RECOGNITION_PLUGIN","projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[r.clone()]});crate::data_recognition::install(&db,"CN","COMMERCIAL_INDUSTRIAL",None,&current).unwrap();
 let mut w=workspace();let output=w["input"]["bill"].clone();let receipt=json!({"schemaVersion":1,"capability":"BILL","reference":{"objectId":r["objectId"],"releaseId":r["releaseId"],"version":r["version"],"countryCode":"CN","presetKey":"LOAD_BILL_RECOGNITION","contractVersion":"1.0.0","methodVersion":"DATA_RECOGNITION_V1","contentSha256":r["contentSha256"]},"method":"BILL_ENTRY_NORMALIZATION_V1","appliedAt":"2026-10-29T08:00:00.000Z","source":{"kind":"MANUAL","fileName":null,"fileSha256":null,"sheetName":null,"settings":null},"outputSha256":crate::data_recognition::digest(&output).unwrap()});w["editor"]["dataRecognition"]=json!({"bill":receipt});
 let content:working_draft::DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"识别凭据保存测试","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"couplingWorkspace":w.clone()})).unwrap();let saved=working_draft::save_working_draft(&mut db,&project.project_id,None,&content).unwrap();let opened=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(saved.content,opened.content);
 let mut bad=serde_json::to_value(&content).unwrap();bad["couplingWorkspace"]["input"]["bill"]["spotNodeId"]=json!("00000000-0000-4000-8000-000000000099");let bad=serde_json::from_value(bad).unwrap();assert_eq!(working_draft::save_working_draft(&mut db,&project.project_id,Some(saved.revision),&bad).unwrap_err(),"DATA_RECOGNITION_OUTPUT_MISMATCH");assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().content,opened.content);
}

#[test]
fn renewable_site_details_roundtrip_and_strict_metadata_validation(){
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let p=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let mut raw=serde_json::to_value(content()).unwrap();let sites=json!({"PV":{"type":"CUSTOM","customText":"测试屋面"},"WIND":{"type":"HILLSIDE","availableAreaM2":"2000.25"}});raw["couplingWorkspace"]["editor"]["siteDetails"]=sites.clone();
 validate_workspace(&raw["couplingWorkspace"]).unwrap();let next:working_draft::DraftContent=serde_json::from_value(raw.clone()).unwrap();working_draft::save_working_draft(&mut db,&p.project_id,None,&next).unwrap();let reopened=working_draft::open_working_draft(&db,&p.project_id).unwrap().unwrap();assert_eq!(serde_json::to_value(reopened.content).unwrap()["couplingWorkspace"]["editor"]["siteDetails"],sites);
 for invalid in [json!({"STORAGE":{}}),json!({"PV":{"availableAreaM2":"2"}}),json!({"WIND":{"availableAreaM2":"-1"}}),json!({"PV":{"type":"OTHER"}}),json!({"PV":{"customText":"x".repeat(501)}})]{raw["couplingWorkspace"]["editor"]["siteDetails"]=invalid;assert!(validate_workspace(&raw["couplingWorkspace"]).is_err());}
}

#[test]
#[ignore="explicit frozen WIND archive; isolated in-memory SQLite only"]
fn wind_integrated_archive_reuses_current_exact_draft_and_keeps_complete_result(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_WIND_INTEGRATED_ARCHIVE").expect("explicit frozen WIND archive")).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["WIND"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){
  let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();
 }
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let records=archive["calculation"]["records"].as_object().unwrap().values().map(|r|crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap()).collect::<Vec<_>>();
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();let mut revision=1;let mut all_reused=true;let mut receipts=ProjectCalculationReceipts::default();
 for sample in 1..=2{
  let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("wind-integrated-save",&project.project_id,revision,&fingerprint).unwrap();for record in &records{receipts.capture("wind-integrated-save",&token,record.clone()).unwrap();}
  let clock=std::time::Instant::now();let prepared=prepare_record(&db,&receipts,"wind-integrated-save",&project.project_id,revision,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection:selection.clone()})).unwrap();let reused=prepared.reuse.is_some();all_reused&=reused;let prepare_ms=clock.elapsed().as_secs_f64()*1000.;let packed=prepared.pack(&db).unwrap();let pack_ms=clock.elapsed().as_secs_f64()*1000.;
  let saved=save_prepared_record(&mut db,&mut receipts,"wind-integrated-save",&project.project_id,revision,&source,packed).unwrap();let persist_ms=clock.elapsed().as_secs_f64()*1000.;assert_eq!(saved.draft_revision,revision+1);revision=saved.draft_revision;
  let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["content"],archive["content"]);assert_eq!(opened["archive"]["calculation"],archive["calculation"]);
  println!("WIND_INTEGRATED_SAVE_SAMPLE:{}",json!({"sample":sample,"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"reusedExactDraft":reused,"completeResultsAndSourcesEqual":true}));
 }
 assert!(all_reused,"WIND must reuse its fully checked current draft instead of decoding/encoding it again");
}

#[test]
#[ignore="explicit frozen WIND archive; isolated SQLite and complete original page facts only"]
fn wind_integrated_saved_partitions_preserve_all_facts_and_reject_source_drift(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_WIND_INTEGRATED_ARCHIVE").expect("explicit frozen WIND archive")).unwrap()).unwrap();assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["WIND"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();}
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("wind-integrated-probe",&project.project_id,1,&fingerprint).unwrap();
 for record in archive["calculation"]["records"].as_object().unwrap().values(){let checked=crate::formal_runtime::checked_resident_record(record["request"].clone(),record["boundRequest"].clone(),record["result"].clone(),&record["runtimeManifest"]).unwrap();receipts.capture("wind-integrated-probe",&token,checked).unwrap();}
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();save_record(&mut db,&mut receipts,"wind-integrated-probe",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();let opened=open_project(&db,&project.project_id).unwrap();
 for sample in 1..=1{for page in ["FINANCE","ANALYSIS"]{
  let began=std::time::Instant::now();let part=read_saved_partition_scoped(&db,&opened,page,"ALL").unwrap();let read_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(part["selection"],archive["calculation"]["selection"]);assert_eq!(part["records"].as_object().unwrap().len(),1);for(id,record)in part["records"].as_object().unwrap(){assert_eq!(record,&archive["calculation"]["records"][id]);}
  let began=std::time::Instant::now();let wire=crate::project_payload_store::wire_value(&db,&part,"PROJECT_PARTITION_WIRE_V1").unwrap();let wire_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(crate::project_payload_store::decode_wire_for_test(&wire).unwrap(),part);
  println!("WIND_PRELOAD_PARTITION:{}",json!({"sample":sample,"page":page,"readMs":read_ms,"wireMs":wire_ms,"wireBytes":serde_json::to_vec(&wire).unwrap().len(),"allOriginalFactsExact":true}));
 }}
 db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project.project_id]).unwrap();assert!(read_saved_partition_scoped(&db,&opened,"ANALYSIS","ALL").is_err());
}


#[test]
#[ignore="explicit frozen charging archive; in-memory data only"]
fn charging_integrated_archive_reuses_current_exact_draft_and_keeps_complete_result(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_CHARGING_INTEGRATED_ARCHIVE").expect("explicit frozen CHARGING archive")).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["CHARGING"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){
  let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();
 }
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let records=archive["calculation"]["records"].as_object().unwrap().values().map(|r|crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap()).collect::<Vec<_>>();
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();let mut revision=1;let mut all_reused=true;let mut receipts=ProjectCalculationReceipts::default();
 for sample in 1..=2{
  let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("charging-integrated-save",&project.project_id,revision,&fingerprint).unwrap();for record in &records{receipts.capture("charging-integrated-save",&token,record.clone()).unwrap();}
  let clock=std::time::Instant::now();let prepared=prepare_record(&db,&receipts,"charging-integrated-save",&project.project_id,revision,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection:selection.clone()})).unwrap();let reused=prepared.reuse.is_some();all_reused&=reused;let prepare_ms=clock.elapsed().as_secs_f64()*1000.;let packed=prepared.pack(&db).unwrap();let pack_ms=clock.elapsed().as_secs_f64()*1000.;
  let saved=save_prepared_record(&mut db,&mut receipts,"charging-integrated-save",&project.project_id,revision,&source,packed).unwrap();let persist_ms=clock.elapsed().as_secs_f64()*1000.;assert_eq!(saved.draft_revision,revision+1);revision=saved.draft_revision;
  let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["content"],archive["content"]);assert_eq!(opened["archive"]["calculation"],archive["calculation"]);
  println!("CHARGING_INTEGRATED_SAVE_SAMPLE:{}",json!({"sample":sample,"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"reusedExactDraft":reused,"completeResultsAndSourcesEqual":true}));
 }
 assert!(all_reused,"CHARGING must reuse its fully checked current draft instead of decoding/encoding it again");
}

#[test]
#[ignore="explicit frozen charging archive; in-memory data only"]
fn charging_integrated_saved_partitions_preserve_all_facts_and_reject_source_drift(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_CHARGING_INTEGRATED_ARCHIVE").expect("explicit frozen CHARGING archive")).unwrap()).unwrap();assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["CHARGING"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();}
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("charging-integrated-probe",&project.project_id,1,&fingerprint).unwrap();
 for record in archive["calculation"]["records"].as_object().unwrap().values(){let checked=crate::formal_runtime::checked_resident_record(record["request"].clone(),record["boundRequest"].clone(),record["result"].clone(),&record["runtimeManifest"]).unwrap();receipts.capture("charging-integrated-probe",&token,checked).unwrap();}
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();save_record(&mut db,&mut receipts,"charging-integrated-probe",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();let opened=open_project(&db,&project.project_id).unwrap();
 for sample in 1..=1{for page in ["FINANCE","ANALYSIS"]{
  let began=std::time::Instant::now();let part=read_saved_partition_scoped(&db,&opened,page,"ALL").unwrap();let read_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(part["selection"],archive["calculation"]["selection"]);assert_eq!(part["records"].as_object().unwrap().len(),1);for(id,record)in part["records"].as_object().unwrap(){assert_eq!(record,&archive["calculation"]["records"][id]);}
  let began=std::time::Instant::now();let wire=crate::project_payload_store::wire_value(&db,&part,"PROJECT_PARTITION_WIRE_V1").unwrap();let wire_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(crate::project_payload_store::decode_wire_for_test(&wire).unwrap(),part);
  println!("CHARGING_PRELOAD_PARTITION:{}",json!({"sample":sample,"page":page,"readMs":read_ms,"wireMs":wire_ms,"wireBytes":serde_json::to_vec(&wire).unwrap().len(),"allOriginalFactsExact":true}));
 }}
 db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project.project_id]).unwrap();assert!(read_saved_partition_scoped(&db,&opened,"ANALYSIS","ALL").is_err());
}

#[test]
#[ignore="explicit frozen diesel archive; in-memory data only"]
fn diesel_integrated_archive_reuses_current_exact_draft_and_keeps_complete_result(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_DIESEL_INTEGRATED_ARCHIVE").expect("explicit frozen DIESEL archive")).unwrap()).unwrap();
 assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["DIESEL"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){
  let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();
 }
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let records=archive["calculation"]["records"].as_object().unwrap().values().map(|r|crate::formal_runtime::checked_resident_record(r["request"].clone(),r["boundRequest"].clone(),r["result"].clone(),&r["runtimeManifest"]).unwrap()).collect::<Vec<_>>();
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();let mut revision=1;let mut all_reused=true;let mut receipts=ProjectCalculationReceipts::default();
 for sample in 1..=2{
  let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("diesel-integrated-save",&project.project_id,revision,&fingerprint).unwrap();for record in &records{receipts.capture("diesel-integrated-save",&token,record.clone()).unwrap();}
  let clock=std::time::Instant::now();let prepared=prepare_record(&db,&receipts,"diesel-integrated-save",&project.project_id,revision,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection:selection.clone()})).unwrap();let reused=prepared.reuse.is_some();all_reused&=reused;let prepare_ms=clock.elapsed().as_secs_f64()*1000.;let packed=prepared.pack(&db).unwrap();let pack_ms=clock.elapsed().as_secs_f64()*1000.;
  let saved=save_prepared_record(&mut db,&mut receipts,"diesel-integrated-save",&project.project_id,revision,&source,packed).unwrap();let persist_ms=clock.elapsed().as_secs_f64()*1000.;assert_eq!(saved.draft_revision,revision+1);revision=saved.draft_revision;
  let opened=open_project(&db,&project.project_id).unwrap();assert_eq!(opened["archive"]["content"],archive["content"]);assert_eq!(opened["archive"]["calculation"],archive["calculation"]);
  println!("DIESEL_INTEGRATED_SAVE_SAMPLE:{}",json!({"sample":sample,"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"reusedExactDraft":reused,"completeResultsAndSourcesEqual":true}));
 }
 assert!(all_reused,"DIESEL must reuse its fully checked current draft instead of decoding/encoding it again");
}

#[test]
#[ignore="explicit frozen diesel archive; in-memory data only"]
fn diesel_integrated_saved_partitions_preserve_all_facts_and_reject_source_drift(){
 let archive:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_DIESEL_INTEGRATED_ARCHIVE").expect("explicit frozen DIESEL archive")).unwrap()).unwrap();assert_eq!(archive["content"]["couplingWorkspace"]["input"]["models"],json!(["DIESEL"]));
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 if let Some(rule)=archive.pointer("/content/couplingWorkspace/input/financial/rule"){let country=rule["countryCode"].as_str().unwrap();crate::financial_capability::install(&db,country,None,&json!({"countryCode":country,"category":"FINANCIAL_CALCULATION_PLUGIN","revision":rule["version"],"status":"PUBLISHED","items":[rule]})).unwrap();}
 let source:DraftContent=serde_json::from_value(archive["content"].clone()).unwrap();working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let mut receipts=ProjectCalculationReceipts::default();let fingerprint=input_fingerprint(&source).unwrap();let token=receipts.begin("diesel-integrated-probe",&project.project_id,1,&fingerprint).unwrap();
 for record in archive["calculation"]["records"].as_object().unwrap().values(){let checked=crate::formal_runtime::checked_resident_record(record["request"].clone(),record["boundRequest"].clone(),record["result"].clone(),&record["runtimeManifest"]).unwrap();receipts.capture("diesel-integrated-probe",&token,checked).unwrap();}
 let selection:CalculationSelection=serde_json::from_value(archive["calculation"]["selection"].clone()).unwrap();save_record(&mut db,&mut receipts,"diesel-integrated-probe",&project.project_id,1,&source,Some(&CalculationSave{token,input_fingerprint:fingerprint,selection})).unwrap();let opened=open_project(&db,&project.project_id).unwrap();
 for sample in 1..=1{for page in ["FINANCE","ANALYSIS"]{
  let began=std::time::Instant::now();let part=read_saved_partition_scoped(&db,&opened,page,"ALL").unwrap();let read_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(part["selection"],archive["calculation"]["selection"]);assert_eq!(part["records"].as_object().unwrap().len(),1);for(id,record)in part["records"].as_object().unwrap(){assert_eq!(record,&archive["calculation"]["records"][id]);}
  let began=std::time::Instant::now();let wire=crate::project_payload_store::wire_value(&db,&part,"PROJECT_PARTITION_WIRE_V1").unwrap();let wire_ms=began.elapsed().as_secs_f64()*1000.;assert_eq!(crate::project_payload_store::decode_wire_for_test(&wire).unwrap(),part);
  println!("DIESEL_PRELOAD_PARTITION:{}",json!({"sample":sample,"page":page,"readMs":read_ms,"wireMs":wire_ms,"wireBytes":serde_json::to_vec(&wire).unwrap().len(),"allOriginalFactsExact":true}));
 }}
 db.execute("UPDATE project_working_draft SET revision=revision+1 WHERE project_id=?1",[&project.project_id]).unwrap();assert!(read_saved_partition_scoped(&db,&opened,"ANALYSIS","ALL").is_err());
}

#[test]
fn diesel_input_transport_saves_before_binding_rolls_back_and_tracks_archive_revision(){
 for models in [json!(["PV"]),json!(["PV","STORAGE"]),json!(["WIND"]),json!(["STORAGE"]),json!(["DIESEL"])]{
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let wind=models==json!(["WIND"]);let storage=models==json!(["STORAGE"]);let charging=models==json!(["DIESEL"]);let field=if wind{"windCapacityKw"}else if storage{"storageCapacityKwh"}else if charging{"dieselCount"}else{"pvCapacityKw"};let model=if wind{"WIND"}else if storage{"STORAGE"}else if charging{"DIESEL"}else{"PV"};let capacity_key=if storage{"capacityKwh"}else if charging{"count"}else{"capacityKw"};
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=models;w["input"]["modelInputs"][model]=json!({});w["input"]["modelInputs"][model][capacity_key]=if charging{json!(1)}else{json!("200")};w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();
 let owners=InputRegistry::default();let records=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 let reserve=|seq,prepare|owners.reserve("main",&client,&id,seq,&project.project_id,"CN",7,prepare).unwrap();
 let payload=json!({"schemaVersion":1.1,"action":"prepare","clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"expectedRevision":1,"content":source});validate_input_transport(&payload).unwrap();
 let receipt=save_bound_input(&mut db,&records,"main",&reserve(1,true),&payload).unwrap();assert_eq!(receipt["draftRevision"],2);assert_eq!(receipt["inputFingerprint"],input_fingerprint(&source).unwrap());
 records.lock().unwrap().check("main",receipt["token"].as_str().unwrap(),&project.project_id,2,receipt["inputFingerprint"].as_str().unwrap()).unwrap();
 let mut delta=serde_json::Map::new();for(i,(f,v))in INPUT_FIELDS.iter().zip(delta_values(&source).unwrap()).enumerate(){delta.insert(if i==0{field}else{f}.to_string(),v);}delta.insert(field.into(),if charging{json!(2)}else{json!("210")});
 let mut edit=json!({"schemaVersion":1.1,"action":"edit","clientId":client,"inputOwnerId":id,"sequence":2,"projectId":project.project_id,"expectedRevision":2,"sourceFingerprint":receipt["sourceFingerprint"],"delta":delta});validate_input_transport(&edit).unwrap();
 let second=save_bound_input(&mut db,&records,"main",&reserve(2,false),&edit).unwrap();let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();assert_eq!(saved.revision,3);assert_eq!(second["inputFingerprint"],input_fingerprint(&saved.content).unwrap());
 assert_eq!(workspace_ref(&saved.content).unwrap()["input"]["modelInputs"][model][capacity_key],if charging{json!(2)}else{json!("210")});
 edit["sequence"]=json!(3);edit["expectedRevision"]=json!(3);edit["delta"]["pvManualCapacity"]=json!("bad");assert!(save_bound_input(&mut db,&records,"main",&reserve(3,false),&edit).is_err());assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().content,saved.content);
 edit["sequence"]=json!(4);edit["delta"]["pvManualCapacity"]=workspace_ref(&saved.content).unwrap()["editor"]["pvManualCapacity"].clone();let fourth=save_bound_input(&mut db,&records,"main",&reserve(4,false),&edit).unwrap();assert_eq!(fourth["draftRevision"],4);
 let unchanged=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();let archive_save=save_record(&mut db,&mut records.lock().unwrap(),"main",&project.project_id,4,&unchanged.content,None).unwrap();owners.reconcile("main",&project.project_id,archive_save.draft_revision,&input_fingerprint(&unchanged.content).unwrap(),&working_draft::stored_draft_header(&db,&project.project_id).unwrap().unwrap().body_sha256);
 edit["sequence"]=json!(5);edit["expectedRevision"]=json!(5);assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(5,false),&edit).unwrap()["draftRevision"],6);
 let mut wrong=edit.clone();wrong["extra"]=json!(true);assert!(validate_input_transport(&wrong).is_err());
 let mut wrong=edit.clone();let wrong_delta=wrong["delta"].as_object_mut().unwrap();let capacity=wrong_delta.remove(field).unwrap();wrong_delta.insert(if wind{"pvCapacityKw"}else{"windCapacityKw"}.into(),capacity);wrong["expectedRevision"]=json!(6);validate_input_transport(&wrong).unwrap();
 assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(6,false),&wrong).unwrap_err(),"PROJECT_INPUT_DELTA_INVALID");
 edit["sequence"]=json!(7);edit["expectedRevision"]=json!(6);edit["sourceFingerprint"]=json!("0".repeat(64));assert_eq!(save_bound_input(&mut db,&records,"main",&reserve(7,false),&edit).unwrap_err(),"PROJECT_INPUT_SOURCE_CHANGED");
 assert_eq!(working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap().revision,6);
 }
}

#[test]
fn diesel_opened_input_adoption_saves_only_the_declared_delta_with_original_repository_proof(){
 for models in [json!(["PV"]),json!(["PV","STORAGE"]),json!(["WIND"]),json!(["STORAGE"]),json!(["DIESEL"])]{for owned in [false,true]{
 let mut db=Connection::open_in_memory().unwrap();working_draft::apply_migrations(&mut db).unwrap();let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 let model=if models==json!(["WIND"]){"WIND"}else if models==json!(["STORAGE"]){"STORAGE"}else if models==json!(["DIESEL"]){"DIESEL"}else{"PV"};let charging=model=="DIESEL";let field=if model=="WIND"{"windCapacityKw"}else if model=="STORAGE"{"storageCapacityKwh"}else if charging{"dieselCount"}else{"pvCapacityKw"};let capacity_key=if model=="STORAGE"{"capacityKwh"}else if charging{"count"}else{"capacityKw"};
 let mut source=content();let DraftContent::V4(v)=&mut source else{panic!()};let w=v.coupling_workspace.as_mut().unwrap();w["input"]["common"]["projectType"]=json!("COMMERCIAL_INDUSTRIAL");w["input"]["models"]=models.clone();w["input"]["modelInputs"][model]=json!({});w["input"]["modelInputs"][model][capacity_key]=if charging{json!(1)}else{json!("200")};w["input"]["commonFinance"]=json!({"enabled":false,"values":{}});
 let saved=working_draft::save_working_draft(&mut db,&project.project_id,None,&source).unwrap();let opened=json!({"draft":saved});let owners=InputRegistry::default();let receipts=Arc::new(Mutex::new(ProjectCalculationReceipts::default()));
 let prepared=if owned{let checked=working_draft::open_checked_working_draft(&db,&project.project_id).unwrap().unwrap();prepare_owned_opened_input(checked,7).unwrap().unwrap()}else{prepare_opened_input(&db,&opened,7).unwrap().unwrap()};let meta=owners.publish_opened("main",prepared).unwrap();let client=uuid::Uuid::new_v4().to_string();let id=uuid::Uuid::new_v4().to_string();
 assert!(owners.reserve_opened("other",&client,&id,1,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).is_err());
 assert!(owners.reserve_opened("main",&client,&id,1,&project.project_id,"CN",8,meta["token"].as_str().unwrap()).is_err());
 let ticket=owners.reserve_opened("main",&client,&id,1,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).unwrap();
 let mut delta=serde_json::Map::new();for(f,v)in input_fields(workspace_ref(&source).unwrap()).iter().zip(delta_values(&source).unwrap()){delta.insert(f.to_string(),v);}delta.insert(field.into(),if charging{json!(2)}else{json!("210")});
 let request=json!({"schemaVersion":1.1,"action":"adopt-opened","clientId":client,"inputOwnerId":id,"sequence":1,"projectId":project.project_id,"expectedRevision":1,"openedToken":meta["token"],"sourceFingerprint":meta["sourceFingerprint"],"delta":delta});validate_input_transport(&request).unwrap();assert!(request.get("content").is_none());
 let receipt=save_bound_input(&mut db,&receipts,"main",&ticket,&request).unwrap();let saved=working_draft::open_working_draft(&db,&project.project_id).unwrap().unwrap();
 assert_eq!(saved.revision,2);assert_eq!(workspace_ref(&saved.content).unwrap()["input"]["modelInputs"][model][capacity_key],if charging{json!(2)}else{json!("210")});assert_eq!(receipt["inputFingerprint"],input_fingerprint(&saved.content).unwrap());
 assert!(owners.reserve_opened("main",&client,&id,2,&project.project_id,"CN",7,meta["token"].as_str().unwrap()).is_err());
 }}
}

/// Opens and saves the bundled sample projects step by step. Prints the time of
/// each step and proves that a save round-trips to the same archive.
#[test]
#[ignore="requires the qualified four-project portable seed"]
fn bundled_projects_open_and_save_timing(){
    let root=std::path::PathBuf::from(std::env::var_os("YHC_FULL_SAMPLE_SEED").unwrap());
    let directory=tempfile::tempdir().unwrap();let path=directory.path().join("timing.sqlite3");
    let mut db=working_draft::open_database(&path).unwrap();
    serde_json::from_slice::<crate::portable_catalog::Additions>(&std::fs::read(root.join("additions.json")).unwrap()).unwrap().install(&mut db).unwrap();
    let sha=crate::portable::digest(&std::fs::read(root.join("bundled-projects.sqlite3")).unwrap());crate::bundled_projects::install(&root,&mut db,&sha).unwrap();
    let ids:Vec<String>=db.prepare("SELECT project_id FROM project_working_draft ORDER BY project_id").unwrap().query_map([],|r|r.get(0)).unwrap().map(Result::unwrap).collect();
    for id in ids{
        let clock=std::cell::Cell::new(std::time::Instant::now());let lap=|name:&str|{println!("STEP {} {name} {:.1}",&id[..8],clock.get().elapsed().as_secs_f64()*1000.);clock.set(std::time::Instant::now());};
        let db2=working_draft::open_initialized_database(&path).unwrap();lap("connect");
        crate::project_payload_store::open_head(&db2,&id).unwrap();lap("open.head");
        let(opened,checked)=open_project_metrics_owned(&db2,&id).unwrap();lap("open.read");
        let mut prepared=ProjectCalculationReceipts::prepare_opened("timing",opened).unwrap();if let Some(row)=checked.as_ref(){prepared.bind_draft_source(row).unwrap();}lap("open.qualify");
        drop(checked);verify_opened_source_checked(&db2,prepared.source(),prepared.draft_source()).unwrap();lap("open.verify");
        let head=working_draft::stored_draft_header(&db2,&id).unwrap().unwrap();
        crate::project_payload_store::wire_stored_draft(&db2,&id,head.revision,&head.body_sha256,prepared.draft_content()).unwrap();lap("open.wire");
        let mut state=ProjectCalculationReceipts::default();let token=state.begin_open("timing");state.publish_opened("timing",&token,prepared).unwrap();let owned=state.owned_saved_read("timing",&id,&token).unwrap();
        for page in ["FINANCE","ANALYSIS"]{let value=read_saved_partition_owned(&db2,&owned,page,"ALL").unwrap();lap(&format!("page.{page}"));crate::project_payload_store::wire_value(&db2,&value,"PROJECT_PARTITION_WIRE_V1").unwrap();lap(&format!("page.{page}.wire"));}
        let before=open_project(&db,&id).unwrap();lap("open.complete");
        let content=DraftContent::deserialize(&before["draft"]["content"]).unwrap();let mut revision=before["draft"]["revision"].as_i64().unwrap();
        let raw:String=db.query_row("SELECT payload_json FROM project_coupling_archive a JOIN project_version v USING(project_version_id) WHERE v.project_id=?1",[&id],|r|r.get(0)).unwrap();
        let display=crate::project_payload_store::projection(&raw).unwrap();
        // Packing the opened archive again gives the same stored text and blocks.
        let packed=crate::project_archive_codec::encode_shared(&before["archive"],display.clone(),&|id|crate::project_payload_store::load_block(&db,id)).unwrap();assert_eq!(packed.manifest,raw);
        let selection:CalculationSelection=serde_json::from_value(before["archive"]["calculation"]["selection"].clone()).unwrap();
        for (name,edit) in [("save",false),("save.edited",true)]{
            let mut content=content.clone();if edit{let DraftContent::V4(v)=&mut content else{panic!()};v.project_name.push_str("（改）");}
            let mut receipts=ProjectCalculationReceipts::default();let binding=begin_run(&db,&mut receipts,"timing",&id,revision,&content).unwrap();receipts.seed_records("timing",&before["archive"]["calculation"]["records"]);
            let calculation=CalculationSave{token:binding["token"].as_str().unwrap().into(),input_fingerprint:binding["inputFingerprint"].as_str().unwrap().into(),selection:selection.clone()};lap("begin");
            let mut plan=prepare_record(&db,&receipts,"timing",&id,revision,&content,Some(&calculation)).unwrap();lap(&format!("{name}.prepare"));
            if let (Some(p),Some(display))=(plan.payload.as_mut(),display.as_ref()){let mut d=display.clone();d["projectVersionId"]=p.version.clone().into();d["draftRevision"]=(revision+1).into();d["inputFingerprint"]=binding["inputFingerprint"].clone();p.projection=Some(d);clock.set(std::time::Instant::now());}
            let packed=plan.pack(&db).unwrap();lap(&format!("{name}.pack"));
            let saved=save_prepared_record(&mut db,&mut receipts,"timing",&id,revision,&content,packed).unwrap();lap(&format!("{name}.persist"));
            revision=saved.draft_revision;let after=open_project(&db,&id).unwrap();
            assert_eq!(after["archive"]["calculation"],before["archive"]["calculation"]);assert_eq!(after["draft"]["content"],serde_json::to_value(&content).unwrap());assert_eq!(after["archive"]["content"],after["draft"]["content"]);clock.set(std::time::Instant::now());
        }
        // The input alone, before its results, is the same complete draft.
        let input=crate::project_payload_store::open_input(&db,&id).unwrap();assert_eq!(input["draft"]["revision"],revision);
        assert_eq!(crate::project_payload_store::decode_wire_for_test(&input["draft"]["contentWire"]).unwrap(),open_project(&db,&id).unwrap()["draft"]["content"]);
        let head=crate::project_payload_store::open_head(&db,&id).unwrap();assert_eq!(head.get("inputFirst").is_some(),display.is_none());
        // An input edited after its calculation opens without any saved figure and
        // without reading the archive. Several models are needed for that path.
        let mut changed=serde_json::to_value(&content).unwrap();changed["couplingWorkspace"]["input"]["models"]=json!(["PV","STORAGE"]);changed["couplingWorkspace"]["input"]["evaluation"]["discountRate"]="0.0123".into();
        let changed:DraftContent=serde_json::from_value(changed).unwrap();working_draft::save_working_draft(&mut db,&id,Some(revision),&changed).unwrap();clock.set(std::time::Instant::now());
        let (opened,checked)=open_project_metrics_owned(&db,&id).unwrap();let mut prepared=ProjectCalculationReceipts::prepare_opened("changed",opened).unwrap();prepared.bind_draft_source(checked.as_ref().unwrap()).unwrap();lap("open.changed");
        assert_eq!(prepared.source().get("_fastRead").is_some(),display.is_some());verify_opened_source_checked(&db,prepared.source(),prepared.draft_source()).unwrap();assert_eq!(prepared.draft_content(),&serde_json::to_value(&changed).unwrap());
        let mut state=ProjectCalculationReceipts::default();let token=state.begin_open("changed");let view=state.publish_opened("changed",&token,prepared).unwrap();
        assert_eq!(view["saved"]["matchesInput"],false);assert!(view["saved"]["result"].is_null());
        // A stored block that no longer matches is refused, also right after the
        // same draft was read successfully.
        let body:String=db.query_row("SELECT draft_json FROM project_working_draft WHERE project_id=?1",[&id],|r|r.get(0)).unwrap();let block=crate::project_archive_codec::shared_block_ids(&body).unwrap().remove(0);
        working_draft::open_working_draft(&db,&id).unwrap();let tx=db.transaction().unwrap();tx.execute_batch("DROP TRIGGER project_payload_block_no_update").unwrap();
        tx.execute("UPDATE project_payload_block SET payload=X'00' WHERE block_id=?1",[&block]).unwrap();assert!(working_draft::open_working_draft(&tx,&id).is_err());
        tx.execute("UPDATE project_payload_block SET payload_sha256=?2 WHERE block_id=?1",params![block,crate::portable::digest(&[0])]).unwrap();assert!(working_draft::open_working_draft(&tx,&id).is_err());
        tx.rollback().unwrap();assert!(working_draft::open_working_draft(&db,&id).is_ok());
    }
}
