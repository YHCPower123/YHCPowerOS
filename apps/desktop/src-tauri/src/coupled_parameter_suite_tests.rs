use crate::coupled_parameter_suite as suite;
use rusqlite::Connection;
use serde_json::{Value,json};
fn golden()->Value{serde_json::from_str(include_str!("../../../../contracts/coupled-parameter-suite/v1/golden-cases.json")).unwrap()}
fn current(revision:u64)->Value{json!({"contractVersion":"1.0.0","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","revision":revision,"status":"PUBLISHED","suite":golden()["suites"][1]})}
#[test]
fn coupled_parameter_suite_contract_binds_sources_class_release_and_immutable_digest(){
 let row=golden()["suites"][1].clone();suite::validate_pair("CN","COMMERCIAL_INDUSTRIAL",&row).unwrap();
 let mut bad=row.clone();bad["payload"]["models"]["PV"]["owner"]["revision"]=json!(2);
 bad["suiteSha256"]=json!(suite::digest(&bad["payload"]).unwrap());assert!(suite::validate_pair("CN","COMMERCIAL_INDUSTRIAL",&bad).is_err());
 let mut bad=row.clone();bad["payload"]["models"]["PV"]["changes"]["engineeringSecret"]=json!("no");
 bad["suiteSha256"]=json!(suite::digest(&bad["payload"]).unwrap());assert!(suite::validate_pair("CN","COMMERCIAL_INDUSTRIAL",&bad).is_err());
 assert!(suite::validate_pair("CN","RESIDENTIAL",&row).is_err());
}
#[test]
fn coupled_parameter_suite_install_is_atomic_and_retains_exact_history_after_removal(){
 let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
 let old=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
 db.execute_batch("CREATE TRIGGER fail_suite BEFORE INSERT ON platform_coupled_parameter_suite BEGIN SELECT RAISE(ABORT,'TEST_SUITE_FAILURE'); END;").unwrap();
 assert!(suite::install(&db,"CN","COMMERCIAL_INDUSTRIAL",None,&current(2)).is_err());
 assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),0);
 assert!(suite::head(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap().is_none());
 db.execute_batch("DROP TRIGGER fail_suite").unwrap();
 suite::install(&db,"CN","COMMERCIAL_INDUSTRIAL",None,&current(2)).unwrap();
 let before=suite::head(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap();
 let pair=suite::read(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap()["suite"].clone();let release=pair["profile"]["releaseId"].as_str().unwrap();
 let removed=json!({"contractVersion":"1.0.0","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","revision":3,"status":"REMOVED","suite":null});
 suite::install(&db,"CN","COMMERCIAL_INDUSTRIAL",before.as_ref(),&removed).unwrap();
 assert_eq!(suite::read(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap()["status"],"REMOVED");
 assert_eq!(suite::read_release(&db,"CN",release).unwrap(),pair);
 assert!(suite::install(&db,"CN","COMMERCIAL_INDUSTRIAL",suite::head(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap().as_ref(),&current(2)).is_err());
 assert_eq!(crate::working_draft::list_local_projects(&db).unwrap()[0].project_id,old.project_id);
}
#[test]
fn coupled_parameter_suite_heads_require_three_closed_class_entries(){
 let items=golden()["suites"].as_array().unwrap().iter().map(|r|json!({"projectType":r["payload"]["projectType"],"status":"PUBLISHED","releaseId":r["profile"]["releaseId"],"suiteSha256":r["suiteSha256"]})).collect::<Vec<_>>();
 let head=json!({"contractVersion":"1.0.0","countryCode":"CN","revision":6,"items":items});
 suite::validate_head("CN",&head).unwrap();
 let mut wrong=head.clone();wrong["items"][1]=wrong["items"][0].clone();assert!(suite::validate_head("CN",&wrong).is_err());
 let mut wrong=head;wrong["items"][0]["status"]=json!("REMOVED");assert!(suite::validate_head("CN",&wrong).is_err());
}
#[test]
#[ignore="explicit locally published suite records; in-memory mirror only"]
fn coupled_parameter_suite_locally_published_records_pass_native_admission_and_exact_reopen(){
 let rows:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_PUBLISHED_SUITE_RECORDS").expect("explicit published records required")).unwrap()).unwrap();
 let rows=rows.as_array().unwrap();assert_eq!(rows.len(),3);
 let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
 for row in rows{
  let project=row["projectType"].as_str().unwrap();assert_eq!(row["status"],"PUBLISHED");
  suite::validate_current("CN",project,row).unwrap();
  suite::install(&db,"CN",project,None,row).unwrap();
  assert_eq!(suite::read(&db,"CN",project).unwrap(),*row);
 }
 println!("LOCAL_PUBLISHED_SUITES: all 3 classes admitted and reopened exactly; userDatabaseWrite=false");
}
#[test]
#[ignore="explicit read-only replay artifact and isolated runtime candidate; never a user database writer"]
fn coupled_parameter_suite_actual_replay_uses_fixed_timeout_and_preserves_complete_output(){
 let replay:Value=serde_json::from_slice(&std::fs::read(std::env::var("YHC_COUPLING_REAL_REPLAY").expect("explicit replay required")).unwrap()).unwrap();
 assert_eq!(replay["databaseWrite"],false);
 let resource=std::path::PathBuf::from(std::env::var("YHC_PROJECT_TEST_RESOURCES").expect("isolated resource candidate required"));
 let request=replay["request"].clone();let id=request["requestId"].as_str().unwrap();
 let jobs=std::sync::Arc::new(crate::formal_runtime::FormalJobs::default());let flag=jobs.begin("suite-replay",id).unwrap();
 let started=std::time::Instant::now();
 let result=tauri::async_runtime::block_on(crate::formal_runtime::compute_started_record(resource,request.clone(),request,jobs,"suite-replay".into(),flag)).unwrap();
 assert_eq!(result.result(),&replay["outcome"]["result"]);
 println!("SUITE_ACTUAL_REPLAY: original 60-second runner; full output/hash identical; elapsedSeconds={:.3}; databaseWrite=false",started.elapsed().as_secs_f64());
}
