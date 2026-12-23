

#[test]
#[ignore = "requires explicit copied real project and isolated current runtime"]
fn r35_scoped_baselines_qualify_complete_real_results_and_cancel_independently(){
 let root=std::env::var("YHC_R35_RESOURCES").expect("isolated resource directory");
 let f:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_R35_FIXTURE").unwrap()).unwrap()).unwrap();
 let combined=&f["scopes"]["COMBINED"];let raw=&combined["request"];
 let envelope=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});
 formal_runtime::validate_envelope(&envelope).unwrap();let jobs=ResidentJobs::default();let start=std::time::Instant::now();
 let ready=jobs.prepare(PathBuf::from(root),"r35-owned-window".into(),None,"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 eprintln!("r35_native_prepare_ms={}",start.elapsed().as_secs_f64()*1000.);
 let s=jobs.get("r35-owned-window",None,ready["sessionId"].as_str().unwrap()).unwrap();
 let renewable=raw["models"].as_array().unwrap().iter().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND").unwrap();let code=renewable["modelCode"].as_str().unwrap();let capacity=renewable["input"][if code=="PV"{"installedCapacityKw"}else{"capacityKw"}].clone();
 let start=std::time::Instant::now();s.execute("delta",&json!({"sessionId":s.id,"generation":2,"requestId":raw["requestId"],"delta":{"installedCapacityKw":capacity}})).unwrap();eprintln!("r35_native_combined_compute_ms={}",start.elapsed().as_secs_f64()*1000.);
 let full=s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap();assert!(full.record.is_some());assert!(full.value==combined["full"],"combined complete physical output differs");
 let mut report=serde_json::Map::new();
 let mark=std::time::Instant::now();let actual_finance=s.execute("finance",&json!({"sessionId":s.id,"generation":3,"request":combined["finance"]})).unwrap();assert_eq!(actual_finance.value["runIdentity"],combined["financialFull"]["runIdentity"]);let actual_financial=s.execute("readFull",&json!({"sessionId":s.id,"generation":3,"role":"finance"})).unwrap();assert!(actual_financial.value==combined["financialFull"],"combined complete financial output differs");report.insert("COMBINED".into(),json!({"financeAndReadMs":mark.elapsed().as_secs_f64()*1000.,"fullFinancialEqual":true}));
 for (code,g) in [(code,4u64),("STORAGE",6u64)]{
  let expected=&f["scopes"][code];let scope=format!("BASELINE_{code}");let start=std::time::Instant::now();
  let compact=s.execute("baseline",&json!({"sessionId":s.id,"parentGeneration":2,"generation":g,"modelCode":code,"requestId":expected["request"]["requestId"]})).unwrap().value;
  let compute_ms=start.elapsed().as_secs_f64()*1000.;assert_eq!(compact["resultScope"],scope);assert_eq!(compact["parentGeneration"],2);
  let read=json!({"sessionId":s.id,"parentGeneration":2,"generation":g,"resultScope":scope,"role":"physical"});
  let physical=s.execute("readFull",&read).unwrap();assert!(physical.record.is_some());assert!(physical.value==expected["full"],"{code} complete physical output differs");
  assert_eq!(compact["identity"]["inputSha256"],expected["full"]["inputSha256"]);
  let request=expected["finance"].clone();let start=std::time::Instant::now();
  let metrics=s.execute("finance",&json!({"sessionId":s.id,"parentGeneration":2,"generation":g+1,"resultScope":scope,"request":request})).unwrap().value;
  let finance_ms=start.elapsed().as_secs_f64()*1000.;
  let financial=s.execute("readFull",&json!({"sessionId":s.id,"parentGeneration":2,"generation":g+1,"resultScope":scope,"role":"finance"})).unwrap();assert!(financial.record.is_some());assert!(financial.value==expected["financialFull"],"{code} complete financial output differs");
  assert_eq!(metrics["evaluationIdentity"],financial.value["evaluationIdentity"]);
  let mut bad=read.clone();bad["parentGeneration"]=3.into();assert!(s.execute("readFull",&bad).is_err());
  bad=read;bad["generation"]=(g+1).into();assert!(s.execute("readFull",&bad).is_err());
  report.insert(code.into(),json!({"computeMs":compute_ms,"financeMs":finance_ms,"fullPhysicalEqual":true,"fullFinancialEqual":true,"inputSha256":compact["identity"]["inputSha256"]}));
 }
 let mut bad=json!({"sessionId":s.id,"parentGeneration":3,"generation":2,"resultScope":"COMBINED","role":"physical"});assert!(s.execute("readFull",&bad).is_err());bad["parentGeneration"]=2.into();assert!(s.execute("readFull",&bad).is_ok());
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap().value==full.value);
 s.execute("cancel",&json!({"sessionId":s.id,"generation":8,"scope":"FINANCE"})).unwrap();
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"parentGeneration":2,"generation":6,"resultScope":"BASELINE_STORAGE","role":"physical"})).is_ok());
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"parentGeneration":2,"generation":7,"resultScope":"BASELINE_STORAGE","role":"finance"})).is_err());
 s.execute("cancel",&json!({"sessionId":s.id,"generation":9,"scope":"PHYSICAL"})).unwrap();
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"parentGeneration":2,"generation":6,"resultScope":"BASELINE_STORAGE","role":"physical"})).is_err());
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).is_err());
 eprintln!("r35_scoped_qualification={}",Value::Object(report.clone()));
 if let Ok(path)=std::env::var("YHC_R35_NATIVE_OUTPUT"){fs::write(path,serde_json::to_vec_pretty(&report).unwrap()).unwrap();}jobs.cancel_all();
}

use super::*;
use serde_json::json;
#[test]
fn resident_actions_are_closed_and_do_not_accept_paths_or_unknown_roles(){
 let session="00000000-0000-4000-8000-000000000001";
 assert!(validate_action("readFull",&json!({"sessionId":session,"generation":2,"role":"physical"})).is_ok());
 for (action,payload) in [("unknown",json!({})),("readFull",json!({"sessionId":session,"generation":2,"role":"oracle"})),("readFull",json!({"sessionId":session,"generation":2,"role":"physical","path":"arbitrary"})),("delta",json!({"sessionId":session,"generation":0,"requestId":session,"delta":{"installedCapacityKw":"200"}}))]{assert!(validate_action(action,&payload).is_err());}
}
#[test]
fn resident_policy_and_generation_are_explicit(){
 let policy=numeric_policy();assert!(validate_policy(&policy).is_ok());let mut changed=policy.clone();changed["guardPlaces"]=8.into();assert!(validate_policy(&changed).is_err());
 let epoch=AtomicU64::new(1);assert!(advance(&epoch,2).is_ok());assert!(advance(&epoch,1).is_err());assert!(advance(&epoch,2).is_err());assert!(advance(&epoch,3).is_ok());
}
#[test]
fn a_session_cannot_be_selected_by_another_window_or_project(){
 assert!(same_owner("main",Some("project-a"),"main",Some("project-a")));
 assert!(!same_owner("main",Some("project-a"),"other",Some("project-a")));
 assert!(!same_owner("main",Some("project-a"),"main",Some("project-b")));
 assert!(!same_owner("main",None,"main",Some("project-a")));
}

#[test]
fn real_resident_native_pipe_and_complete_receipt(){
 let Ok(root)=std::env::var("YHC_RESIDENT_TEST_RESOURCES")else{return;};
 let raw_path=std::env::var("YHC_RESIDENT_TEST_RAW").expect("explicit adopted test input");
 let fixture:Value=serde_json::from_slice(&fs::read(raw_path).unwrap()).unwrap();let mut raw=fixture["request"].clone();raw["contractVersion"]="1.1.0".into();raw["numericPolicy"]=numeric_policy();
 let input=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});
 formal_runtime::validate_envelope(&input).unwrap();
 let jobs=ResidentJobs::default();let ready=jobs.prepare(PathBuf::from(root),"test-window".into(),None,"CN".into(),1,input.clone(),input,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 let s=jobs.get("test-window",None,ready["sessionId"].as_str().unwrap()).unwrap();
 let result=s.execute("delta",&json!({"sessionId":s.id,"generation":2,"requestId":"00000000-0000-4000-8000-000000000200","delta":{"installedCapacityKw":"200"}})).unwrap().value;
 assert_eq!(result["publicIdentity"]["generation"],2);assert_eq!(result["compact"]["formatVersion"],5);
 assert_eq!(s.data.lock().unwrap().ready.as_ref().unwrap().as_object().unwrap().len(),2,"resident ready retains the verified identity and bounded display metrics, not all facts");
 let full=s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap();
 assert!(full.record.is_some());assert_eq!(full.value["contractVersion"],"1.1.0");assert_eq!(full.value["numericPolicy"],numeric_policy());
 if let Ok(file)=std::env::var("YHC_RESIDENT_TEST_FINANCE"){
  let request:Value=serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
  let metrics=s.execute("finance",&json!({"sessionId":s.id,"generation":3,"request":request})).unwrap().value;
  let financial=s.execute("readFull",&json!({"sessionId":s.id,"generation":3,"role":"finance"})).unwrap();assert!(financial.record.is_some());
  assert_eq!(metrics["metrics"],financial.value["views"].as_array().unwrap().iter().find(|v|v["scopeCode"]=="COMBINED").unwrap()["metrics"]);
  let mut crossed=request.clone();crossed["runIdentity"]["inputSha256"]=json!("f".repeat(64));assert!(s.execute("finance",&json!({"sessionId":s.id,"generation":4,"request":crossed})).is_err());
 }
 let cached=s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap();assert_eq!(cached.value,full.value);assert_eq!(s.full_builds.load(Ordering::Acquire),1);
 // Horizon changes preserve the same first-year input identity and energy facts.
 let next=s.execute("delta",&json!({"sessionId":s.id,"generation":5,"requestId":"00000000-0000-4000-8000-000000000201","delta":{"installedCapacityKw":"200","operatingYears":26}})).unwrap().value;
 assert_eq!(next["publicIdentity"]["inputSha256"],result["publicIdentity"]["inputSha256"]);assert_eq!(next["compact"]["years"].as_array().unwrap().len(),26);
 let later=s.execute("readFull",&json!({"sessionId":s.id,"generation":5,"role":"physical"})).unwrap();assert_eq!(later.value["hourly"],full.value["hourly"]);assert_eq!(later.value["sourceFlows"],full.value["sourceFlows"]);

 assert!(s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).is_err());
 let edit=|session:Arc<Session>,generation:u64,capacity:&str|{let p=json!({"sessionId":session.id,"generation":generation,"requestId":format!("00000000-0000-4000-8000-{generation:012}"),"delta":{"installedCapacityKw":capacity}});std::thread::spawn(move||session.execute("delta",&p))};
 let wait_started=|generation|{let end=std::time::Instant::now()+Duration::from_secs(3);while s.physical.started.load(Ordering::Acquire)<generation{assert!(std::time::Instant::now()<end,"real owned Python work did not start: wanted={}, actual={}, dead={}",generation,s.physical.started.load(Ordering::Acquire),s.physical.dead.load(Ordering::Acquire));std::thread::yield_now();}};
 let a=edit(s.clone(),6,"210");wait_started(6);let b=edit(s.clone(),7,"200");wait_started(7);let c=edit(s.clone(),8,"210");
 assert!(a.join().unwrap().is_err());assert!(b.join().unwrap().is_err());let current=c.join().unwrap().unwrap().value;assert_eq!(current["publicIdentity"]["generation"],8);
 assert_eq!(current["compact"]["years"].as_array().unwrap().len(),25); // omitted horizon means adopted preparation horizon
 assert!(s.execute("readFull",&json!({"sessionId":s.id,"generation":6,"role":"physical"})).is_err());

 if let Ok(output)=std::env::var("YHC_RESIDENT_TEST_OUTPUT"){fs::write(output,serde_json::to_vec(&json!({"delta":result,"full":full.value})).unwrap()).unwrap();}
 if let Ok(output)=std::env::var("YHC_RESIDENT_BASELINE_OUTPUT"){
  let jobs=Arc::new(formal_runtime::FormalJobs::default());let mut physical=BTreeMap::new();
  for model in ["PV","STORAGE"]{
   let mut request=s.data.lock().unwrap().bound.clone();request["payload"]=fixture["request"].clone();request["payload"]["contractVersion"]="1.0.0".into();request["payload"].as_object_mut().unwrap().remove("numericPolicy");
   let id=uuid::Uuid::new_v4().to_string();request["requestId"]=id.clone().into();request["payload"]["requestId"]=id.clone().into();request["payload"]["overrides"]["operatingYears"]=25.into();
   request["payload"]["models"].as_array_mut().unwrap().retain(|m|m["modelCode"]==model);
   if model=="PV"{request["payload"]["models"][0]["input"]["installedCapacityKw"]="200".into();}
   let flag=jobs.begin("test-baseline",&id).unwrap();let checked=tauri::async_runtime::block_on(formal_runtime::compute_started_record(s.resources.clone(),request.clone(),request.clone(),jobs.clone(),"test-baseline".into(),flag)).unwrap();
   physical.insert(model,json!({"request":request["payload"],"result":checked.result(),"checkedRecord":checked.into_record()}));
  }
  let payload=json!({"kind":"CONTROLLED_TEST_ONLY_NOT_PLATFORM_DEFAULTS","records":physical});fs::write(output,serde_json::to_vec(&payload).unwrap()).unwrap();
 }

 let ids=[s.physical.child.lock().unwrap().id(),s.finance.child.lock().unwrap().id()];assert_ne!(ids[0],ids[1]);
 jobs.cancel("other-window",None);assert!(!s.closed.load(Ordering::Acquire));jobs.cancel("test-window",None);assert!(s.closed.load(Ordering::Acquire));
 assert!(s.physical.child.lock().unwrap().try_wait().unwrap().is_some());assert!(s.finance.child.lock().unwrap().try_wait().unwrap().is_some());
}

#[test]
fn owned_pipe_eof_fails_fast_and_other_owner_is_untouched(){
 let Ok(root)=std::env::var("YHC_RESIDENT_TEST_RESOURCES")else{return;};let root=PathBuf::from(root);
 let host=Host::spawn(&root,"finance").unwrap();let other=Host::spawn(&root,"finance").unwrap();
 host.call(1,"prepare",json!({})).unwrap();other.call(1,"prepare",json!({})).unwrap();
 let began=std::time::Instant::now();{let mut child=host.child.lock().unwrap();child.kill().unwrap();let _=child.wait();}
 assert!(host.call(2,"readFull",json!({})).is_err());assert!(began.elapsed()<Duration::from_secs(3));assert!(!other.dead.load(Ordering::Acquire));other.stop();
}

#[test]
fn profile_owned_identity_preparation(){
 let Ok(path)=std::env::var("YHC_RESIDENT_TEST_RAW")else{return;};let fixture:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();let mut raw=fixture["request"].clone();raw["contractVersion"]="1.1.0".into();raw["numericPolicy"]=numeric_policy();
 let start=std::time::Instant::now();let hash=formal_runtime::coupled_request_hash(&raw).unwrap();eprintln!("owned_identity_full_hash_ms={} hash={hash}",start.elapsed().as_secs_f64()*1000.);
}

#[test]
fn resident_owned_prefix_hash_is_identical_to_the_original_full_encoder(){
 let Ok(path)=std::env::var("YHC_RESIDENT_TEST_RAW")else{return;};let fixture:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();let mut raw=fixture["request"].clone();raw["contractVersion"]="1.1.0".into();raw["numericPolicy"]=numeric_policy();
 let plan=formal_runtime::CoupledResidentIdentity::prepare(&raw).unwrap();
 for capacity in ["192.4","200","210","200.0000"]{
  let mut changed=raw.clone();changed["requestId"]=json!(uuid::Uuid::new_v4().to_string());changed["overrides"]["operatingYears"]=26.into();
  for m in changed["models"].as_array_mut().unwrap(){if m["modelCode"]=="PV"{m["input"]["installedCapacityKw"]=capacity.into();m["input"]["projection"]["operatingYears"]=26.into();}else if m["modelCode"]=="STORAGE"{m["input"]["lifecycle"]["operatingYears"]=26.into();}}
  let reference=formal_runtime::coupled_request_hash(&changed).unwrap();let start=std::time::Instant::now();let actual=plan.input_sha(&json!(capacity)).unwrap();let elapsed=start.elapsed();assert_eq!(actual,reference);eprintln!("owned_incremental_hash_ms={} capacity={capacity}",elapsed.as_secs_f64()*1000.);
 }
}

#[test]
fn resident_envelope_keeps_original_number_admission_without_allocating_hash_trees(){
 let Ok(path)=std::env::var("YHC_RESIDENT_TEST_RAW")else{return;};let fixture:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();let mut raw=fixture["request"].clone();raw["contractVersion"]="1.1.0".into();raw["numericPolicy"]=numeric_policy();
 for value in [json!(9007199254740992u64),json!(-9007199254740992i64)]{let mut bad=raw.clone();bad["profile"]["configuration"]["parameters"]["numberAdmissionProbe"]=value;assert!(formal_runtime::coupled_request_hash(&bad).is_err());assert!(formal_runtime::validate_envelope(&json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":bad["requestId"],"payload":bad})).is_err());}
 let start=std::time::Instant::now();formal_runtime::validate_envelope(&json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw})).unwrap();eprintln!("resident_envelope_admission_ms={}",start.elapsed().as_secs_f64()*1000.);
}

#[test]
fn resident_v12_prepare_is_explicit_and_does_not_silently_downgrade(){
 let request=json!({"contractVersion":"1.2.0","requestId":"00000000-0000-4000-8000-000000000001","numericPolicy":numeric_policy(),"statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null}});
 let input=json!({"request":request,"adoptionSha256":"a".repeat(64)});assert!(validate_action("prepare",&input).is_ok());
 let mut bad=input.clone();bad["request"]["statisticalBasis"]["methodVersion"]="OTHER".into();assert!(validate_action("prepare",&bad).is_err());
}

#[test]
fn resident_prepare_ingress_keeps_existing_v15_charging_billing_member(){
 // Action validation closes the IPC shape; validate_envelope subsequently
 // validates the full hourly classifications, unchanged from the public path.
 let request=json!({"contractVersion":"1.5.0","requestId":"00000000-0000-4000-8000-000000000001","numericPolicy":numeric_policy(),"models":[{"modelCode":"CHARGING"},{"modelCode":"PV"}],"statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null,"billingClassification":null,"storageFirstReplacementYear":3}});
 let input=json!({"request":request,"adoptionSha256":"a".repeat(64)});
 assert!(validate_action("prepare",&input).is_ok());
 let mut unknown=input.clone();unknown["request"]["statisticalBasis"]["unknown"]=true.into();assert!(validate_action("prepare",&unknown).is_err());
 let mut old=input.clone();old["request"]["contractVersion"]="1.4.0".into();assert!(validate_action("prepare",&old).is_err());
 let mut missing=input;missing["request"]["models"]=json!([{"modelCode":"PV"}]);assert!(validate_action("prepare",&missing).is_err());
}

#[test]
fn v12_real_native_resident_keeps_full_result_identity_and_old_generation_isolation(){
 let Ok(root)=std::env::var("YHC_V12_RESOURCES")else{return;};let fixture:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_V12_NATIVE_FIXTURE").unwrap()).unwrap()).unwrap();let raw=fixture["request"].clone();
 let input=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});formal_runtime::validate_envelope(&input).unwrap();
 let jobs=ResidentJobs::default();let ready=jobs.prepare(PathBuf::from(root),"v12-owned-window".into(),None,"CN".into(),1,input.clone(),input,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 let session=jobs.get("v12-owned-window",None,ready["sessionId"].as_str().unwrap()).unwrap();let id=raw["requestId"].clone();
 let actual=session.execute("delta",&json!({"sessionId":session.id,"generation":2,"requestId":id,"delta":{"installedCapacityKw":"230"}})).unwrap();
 assert_eq!(actual.value["compact"],fixture["delta"]["compact"]);assert_eq!(actual.value["publicIdentity"],fixture["delta"]["publicIdentity"]);
 let full=session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).unwrap();assert!(full.record.is_some());assert_eq!(full.value,fixture["full"]);
 let shared=full.record.as_ref().unwrap().clone().into_shared_record();
 let cached=session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).unwrap();assert_eq!(cached.value,full.value);
 assert!(Arc::ptr_eq(&shared,&cached.record.unwrap().into_shared_record()));assert_eq!(session.full_builds.load(Ordering::Acquire),1);
 session.execute("cancel",&json!({"sessionId":session.id,"generation":3,"scope":"ALL"})).unwrap();assert!(session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).is_err());
 if let Ok(path)=std::env::var("YHC_V12_NATIVE_OUTPUT"){fs::write(path,serde_json::to_vec(&json!({"request":raw,"delta":actual.value,"full":full.value})).unwrap()).unwrap();}jobs.cancel_all();
}

#[test]
fn v12_annual_delta_is_closed_and_cannot_change_first_year_sources(){
 let a=json!({"pvAnnualDegradationRatio":"0.01","storageLifecycle":{"cycleLife":"6000","cyclesPerPercent":"260","replacementMode":"SOH_THRESHOLD","sohThreshold":"0.8"}});
 let p=json!({"sessionId":"00000000-0000-4000-8000-000000000001","generation":3,"requestId":"00000000-0000-4000-8000-000000000002","delta":{"installedCapacityKw":"230","annualParameters":a}});assert!(validate_action("delta",&p).is_ok());
 let mut bad=p.clone();bad["delta"]["annualParameters"]["initialSoh"]="0.9".into();assert!(validate_action("delta",&bad).is_err());
 let mut bad=p.clone();bad["delta"]["annualParameters"]["storageLifecycle"]["cyclesPerPercent"]="0".into();assert!(validate_action("delta",&bad).is_err());
}

#[test]
fn display_metrics_reject_crossed_fields_unknown_numbers_and_fabricated_confidence(){
 let identity=json!({"requestId":uuid::Uuid::new_v4().to_string(),"generation":2,"inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP"});
 let number=json!({"value":"1","status":"COMPLETE"});let no=json!({"value":null,"status":"NOT_CALCULATED"});
 let v=json!({"identity":identity,"physical":{"firstGenerationKwh":number,"pvConsumptionRatio":number,"dailyCycles":number,"storageChargeKwh":number,"storageDischargeKwh":number,"confidenceRatio":no},"comparisons":{"pvIndependentConsumptionRatio":number,"pvIndependentConfidenceRatio":no}});
 formal_runtime::validate_key_metrics(&v).unwrap();
 for (pointer,value)in[("/physical/pvConsumptionRatio/value",json!("1.0001")),("/physical/firstGenerationKwh/value",json!("-1")),("/physical/confidenceRatio",json!({"value":"-1","status":"COMPLETE"})),("/identity/guardPlaces",json!(2)),("/physical/unknown",json!({}))]{let mut bad=v.clone();if pointer=="/physical/unknown"{bad["physical"]["unknown"]=value;}else{*bad.pointer_mut(pointer).unwrap()=value;}assert!(formal_runtime::validate_key_metrics(&bad).is_err(),"{pointer}");}
}


#[test]
fn resident_owned_plan_matches_original_full_hash_without_opt_in_fixtures(){
 for version in ["1.1.0","1.2.0"]{
  // Encoding-only synthetic input, never used as a platform/model default.
  let mut raw=json!({"contractVersion":version,"requestId":"old","numericPolicy":numeric_policy(),"overrides":{"operatingYears":25,"discountRate":"0.06","sourceAllocation":"WIND_FIRST"},"models":[{"modelCode":"STORAGE","input":{"requestId":"storage","lifecycle":{"operatingYears":25},"mixed":[1.0,-0.0,1e-20]}},{"modelCode":"PV","input":{"requestId":"pv","installedCapacityKw":"200","projection":{"operatingYears":25},"sameCapacityElsewhere":"200","text":"中文\\\""}}]});
  if version=="1.2.0"{raw["statisticalBasis"]=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null});}
  let plan=formal_runtime::CoupledResidentIdentity::prepare(&raw).unwrap();
  for capacity in ["192.4","200","210","200.0000"]{
   let mut changed=raw.clone();changed["requestId"]="new".into();changed["overrides"]["operatingYears"]=26.into();
   changed["models"][0]["input"]["requestId"]="new-storage".into();changed["models"][0]["input"]["lifecycle"]["operatingYears"]=26.into();
   changed["models"][1]["input"]["requestId"]="new-pv".into();changed["models"][1]["input"]["installedCapacityKw"]=capacity.into();changed["models"][1]["input"]["projection"]["operatingYears"]=26.into();
   assert_eq!(plan.input_sha(&json!(capacity)).unwrap(),formal_runtime::coupled_request_hash(&changed).unwrap());
  }
  raw["unsafeNumber"]=json!(9007199254740992u64);assert!(formal_runtime::CoupledResidentIdentity::prepare(&raw).is_err());
 }
}

#[test]
fn generic_capacity_identity_matches_original_encoder_for_closed_multi_model_edits(){
 for codes in [vec!["PV","STORAGE"],vec!["WIND","STORAGE"],vec!["WIND","PV","STORAGE"],vec!["PV","STORAGE","CHARGING"],vec!["WIND","PV","STORAGE","CHARGING"],vec!["WIND","PV","DIESEL","STORAGE","CHARGING"],vec!["DIESEL","CHARGING"]]{
  let models=codes.iter().rev().map(|code|{let mut input=json!({"requestId":"old","source":{"text":"中文\\\"","sameCapacityElsewhere":"200","mixed":[null,true,1.0,-0.0,1e-20]},"lifecycle":{"operatingYears":25}});match *code{"PV"=>{input["installedCapacityKw"]="200".into();input["projection"]=json!({"operatingYears":25});},"WIND"=>input["capacityKw"]="100".into(),"STORAGE"=>input["capacityKwh"]="233".into(),_=>{}}json!({"modelCode":code,"input":input})}).collect::<Vec<_>>();
  let raw=json!({"contractVersion":"1.5.0","requestId":"old","numericPolicy":numeric_policy(),"overrides":{"operatingYears":25,"discountRate":"0.06"},"models":models});
  let plan=formal_runtime::CoupledCapacityIdentity::prepare(&raw).unwrap();
  for value in ["1","200.0000","9999.1234"]{
   let mut changed=raw.clone();let mut values=capacities(&raw).unwrap();for v in values.as_object_mut().unwrap().values_mut(){*v=json!(value);}apply_model_capacities(&mut changed,&values).unwrap();changed["requestId"]="new".into();changed["overrides"]["operatingYears"]=26.into();
   assert_eq!(plan.input_sha(&values).unwrap(),formal_runtime::coupled_request_hash(&changed).unwrap(),"{codes:?}");
   let mut bad=values.clone();bad["UNKNOWN"]="1".into();assert!(plan.input_sha(&bad).is_err());
   if let Some(key)=values.as_object().unwrap().keys().next(){for invalid in [Value::Null,json!(1),json!(true),json!("1e3")]{let mut bad=values.clone();bad[key]=invalid;assert!(plan.input_sha(&bad).is_err());}let mut missing=values.clone();missing.as_object_mut().unwrap().remove(key);assert!(plan.input_sha(&missing).is_err());}
   changed["models"][0]["input"]["source"]["sameCapacityElsewhere"]="201".into();assert_ne!(plan.input_sha(&values).unwrap(),formal_runtime::coupled_request_hash(&changed).unwrap());
  }
 }
}

#[test]
fn independent_scope_is_closed_and_requires_parent_generation(){
 let id="00000000-0000-4000-8000-000000000001";
 let base=json!({"sessionId":id,"parentGeneration":2,"generation":4,"modelCode":"PV","requestId":id});
 assert!(validate_action("baseline",&base).is_ok());
 for code in ["WIND","PV","STORAGE","DIESEL","CHARGING"]{let mut allowed=base.clone();allowed["modelCode"]=json!(code);assert!(validate_action("baseline",&allowed).is_ok());}
 for (key,value) in [("modelCode",json!("UNKNOWN")),("parentGeneration",json!(4)),("load",json!([])),("parentGeneration",json!(0))]{let mut bad=base.clone();bad[key]=value;assert!(validate_action("baseline",&bad).is_err());}
 let read=json!({"sessionId":id,"generation":4,"role":"physical","resultScope":"BASELINE_PV","parentGeneration":2});assert!(validate_action("readFull",&read).is_ok());
 for key in ["parentGeneration","resultScope"]{let mut bad=read.clone();bad.as_object_mut().unwrap().remove(key);assert!(validate_action("readFull",&bad).is_err());}
 let mut bad=read;for code in ["WIND","PV","STORAGE","DIESEL","CHARGING"]{bad["resultScope"]=json!(format!("BASELINE_{code}"));assert!(validate_action("readFull",&bad).is_ok());}bad["resultScope"]=json!("BASELINE_UNKNOWN");assert!(validate_action("readFull",&bad).is_err());
}

#[test]
fn v13_annual_delta_preserves_month_limits_and_rejects_attempted_month_rewrite(){
 let annual=json!({"pvAnnualDegradationRatio":"0.01","storageLifecycle":{"cycleLife":"6000","cyclesPerPercent":"255","replacementMode":"SOH_THRESHOLD","sohThreshold":"0.8"}});
 let mut request=json!({"contractVersion":"1.3.0","statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null},"monthlyGridImportLimitKw":{"2026-01":"300","2026-02":"0"},"models":[{"modelCode":"PV","input":{"projection":{}}},{"modelCode":"STORAGE","input":{"lifecycle":{}}}]});
 let monthly=request["monthlyGridImportLimitKw"].clone();apply_annual_parameters(&mut request,&annual).unwrap();assert_eq!(request["monthlyGridImportLimitKw"],monthly);
 let p=json!({"sessionId":"00000000-0000-4000-8000-000000000001","generation":3,"requestId":"00000000-0000-4000-8000-000000000002","delta":{"installedCapacityKw":"230","monthlyGridImportLimitKw":monthly}});
 assert!(validate_action("delta",&p).is_err());
}



#[test]
fn storage_first_replacement_is_optional_bounded_and_clears_on_auto(){
 let original=json!({"contractVersion":"1.5.0","statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null},"models":[{"modelCode":"PV","input":{"projection":{}}},{"modelCode":"STORAGE","input":{"lifecycle":{}}}]});
 let mut annual=json!({"pvAnnualDegradationRatio":"0.01","storageLifecycle":{"cycleLife":"8000","cyclesPerPercent":"255","replacementMode":"SOH_THRESHOLD","sohThreshold":"0.8","firstReplacementYear":5}});
 let mut request=original.clone();apply_annual_parameters(&mut request,&annual).unwrap();
 assert_eq!(request["statisticalBasis"]["storageFirstReplacementYear"],5);
 assert!(request["models"][1]["input"]["lifecycle"].get("firstReplacementYear").is_none());
 assert_eq!(annual_parameters(&request),annual);
 for invalid_year in [json!(1),json!(0),json!(-1),json!(101),json!(2.5),json!("5"),json!(true),Value::Null]{let mut bad=annual.clone();bad["storageLifecycle"]["firstReplacementYear"]=invalid_year;assert!(validate_annual_parameters(&bad).is_err());}
 annual["storageLifecycle"].as_object_mut().unwrap().remove("firstReplacementYear");apply_annual_parameters(&mut request,&annual).unwrap();
 assert!(request["statisticalBasis"].get("storageFirstReplacementYear").is_none());
 let mut extra=annual;extra["storageLifecycle"]["unknownOverride"]=json!(5);assert!(validate_annual_parameters(&extra).is_err());
}

#[test]
fn wind_capacity_prefix_and_annual_delta_use_original_hash_and_wind_lifecycle(){
 let raw=json!({"contractVersion":"1.5.0","requestId":"old","numericPolicy":numeric_policy(),"statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null},"overrides":{"operatingYears":25,"discountRate":"0.06"},"models":[{"modelCode":"STORAGE","input":{"requestId":"s","lifecycle":{"operatingYears":25}}},{"modelCode":"WIND","input":{"requestId":"w","capacityKw":"100","lifecycle":{"operatingYears":25,"annualDegradationRatio":"0.005"},"sameCapacityElsewhere":"100"}}]});
 let plan=formal_runtime::CoupledResidentIdentity::prepare(&raw).unwrap();
 for capacity in ["100","110","100.0000","450.665137226285","5553.733867980873","123456789012345678901234.123456789012345678901234"]{let mut changed=raw.clone();changed["models"][1]["input"]["capacityKw"]=capacity.into();assert_eq!(plan.input_sha(&json!(capacity)).unwrap(),formal_runtime::coupled_request_hash(&changed).unwrap());}
 let annual=json!({"pvAnnualDegradationRatio":"0.01","storageLifecycle":{"cycleLife":"8000","cyclesPerPercent":"255","replacementMode":"SOH_THRESHOLD","sohThreshold":"0.8"}});let mut changed=raw.clone();apply_annual_parameters(&mut changed,&annual).unwrap();assert_eq!(changed["models"][1]["input"]["lifecycle"]["annualDegradationRatio"],"0.01");assert!(changed["models"][1]["input"].get("projection").is_none());assert_eq!(annual_parameters(&changed),annual);
}

#[test]
fn wind_capacity_precision_does_not_change_pv_or_storage_contracts(){
 for text in ["450.665137226285","5553.733867980873","123456789012345678901234.123456789012345678901234"]{
  let v=json!(text);assert!(valid_capacity_literal(&v,None));assert!(valid_capacity_literal(&v,Some("WIND")));
  assert!(!valid_capacity_literal(&v,Some("PV")));assert!(!valid_capacity_literal(&v,Some("STORAGE")));
 }
 for text in ["0","01.5","-1","1e3","1.","1.1234567890123456789012345"]{assert!(!valid_capacity_literal(&json!(text),Some("WIND")));}
 for text in ["1","1.1234"]{for model in ["PV","WIND","STORAGE"]{assert!(valid_capacity_literal(&json!(text),Some(model)));}}
}

#[test]
fn actual_storage_identity_has_no_synthetic_renewable_and_preserves_public_hash(){
 let mut raw=json!({"contractVersion":"1.5.0","requestId":"old","numericPolicy":numeric_policy(),"statisticalBasis":{"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null},"overrides":{"operatingYears":25},"models":[{"modelCode":"STORAGE","input":{"requestId":"storage","operationMode":"LOAD","capacityKwh":"233","lifecycle":{"operatingYears":25}}}]});
 let plan=formal_runtime::CoupledResidentIdentity::prepare(&raw).unwrap();
 raw["requestId"]="new".into();raw["models"][0]["input"]["capacityKwh"]="234".into();
 assert_eq!(plan.input_sha(&json!("234")).unwrap(),formal_runtime::coupled_request_hash(&raw).unwrap());
 raw["models"][0]["modelCode"]="DIESEL".into();assert!(formal_runtime::CoupledResidentIdentity::prepare(&raw).is_err());
}
#[test]
#[ignore = "requires explicit copied project archives and installed resources"]
fn business_recovery_complete_resident_records(){
 let root=PathBuf::from(std::env::var("YHC_RECOVERY_RESOURCES").unwrap());
 let fixtures=PathBuf::from(std::env::var("YHC_RECOVERY_FIXTURES").unwrap());
 for case in ["pv","storage","coupled"]{
  let a:Value=serde_json::from_slice(&fs::read(fixtures.join(format!("{case}-archive.json"))).unwrap()).unwrap();
  let c=&a["calculation"];let sel=&c["selection"]["actual"];
  let record=&c["records"][sel["physicalRequestId"].as_str().unwrap()];
  let mut raw=record["boundRequest"]["payload"].clone();raw["numericPolicy"]=numeric_policy();
  let envelope=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});
  let jobs=ResidentJobs::default();let owner=format!("recovery-{case}");
  let ready=jobs.prepare(root.clone(),owner.clone(),None,"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
  let s=jobs.get(&owner,None,ready["sessionId"].as_str().unwrap()).unwrap();
  let m=raw["models"].as_array().unwrap().iter().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND").unwrap_or(&raw["models"][0]);
  let capacity=&m["input"][if m["modelCode"]=="PV"{"installedCapacityKw"}else if m["modelCode"]=="WIND"{"capacityKw"}else{"capacityKwh"}];
  let metrics=s.execute("delta",&json!({"sessionId":s.id,"generation":2,"requestId":raw["requestId"],"delta":{"installedCapacityKw":capacity}})).unwrap();
  eprintln!("RECOVERY {case} metrics ready: {}",metrics.value["publicIdentity"]);
  let full=s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap_or_else(|e|panic!("RECOVERY {case} full physical failed: {e}"));
  assert!(full.record.is_some());
  let financial=&c["records"][sel["financeRequestId"].as_str().unwrap()]["boundRequest"]["payload"];
  s.execute("finance",&json!({"sessionId":s.id,"generation":3,"request":financial})).unwrap_or_else(|e|panic!("RECOVERY {case} finance failed: {e}"));
  let full_finance=s.execute("readFull",&json!({"sessionId":s.id,"generation":3,"role":"finance"})).unwrap_or_else(|e|panic!("RECOVERY {case} full finance failed: {e}"));
  assert!(full_finance.record.is_some());jobs.cancel_all();
 }
}
#[test]
fn storage_capacity_reprepare_gate_preserves_legacy_scopes(){
 let raw=json!({"contractVersion":"1.5.0","context":{"countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL"},"models":[{"modelCode":"STORAGE","input":{"contractVersion":"1.2.0","operationMode":"LOAD","capacityKwh":"233"}}]});
 assert!(!storage_capacity_requires_reprepare(&raw,&json!("233")));
 assert!(!storage_capacity_requires_reprepare(&raw,&json!("234")),"qualified V1.5 owner rebuilds capacity assets in a new native handle");
 for version in ["1.4.0","1.3.0","1.2.0","1.1.0"]{let mut old=raw.clone();old["contractVersion"]=json!(version);assert!(storage_capacity_requires_reprepare(&old,&json!("234")));}
 for (key,value) in [("contractVersion",json!("1.1.0")),("operationMode",json!("GRID"))]{let mut old=raw.clone();old["models"][0]["input"][key]=value;assert!(storage_capacity_requires_reprepare(&old,&json!("234")));}
 for (key,value) in [("countryCode",json!("OTHER")),("projectType",json!("RESIDENTIAL"))]{let mut old=raw.clone();old["context"][key]=value;assert!(storage_capacity_requires_reprepare(&old,&json!("234")));}
}

#[test]
#[ignore = "requires explicit frozen real storage archive"]
fn storage_shared_reply_preserves_checked_record_bytes_and_lifetime(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_STORAGE_REPLY_ARCHIVE").unwrap()).unwrap()).unwrap();
 let selected=&archive["calculation"]["selection"]["actual"];
 for (key,shared_expected) in [("physicalRequestId",true),("financeRequestId",false)]{
  let saved=&archive["calculation"]["records"][selected[key].as_str().unwrap()];
  let checked=formal_runtime::checked_resident_record(saved["request"].clone(),saved["boundRequest"].clone(),saved["result"].clone(),&saved["runtimeManifest"]).unwrap();
  let owner=checked.clone().into_shared_record();let expected=serde_json::to_vec(checked.result()).unwrap();
  let reply=ResidentReply::from_checked(&checked);
  assert_eq!(matches!(&reply,ResidentReply::SharedPhysical(_)),shared_expected);
  if let ResidentReply::SharedPhysical(record)=&reply{assert!(Arc::ptr_eq(record,&owner));}
  drop(checked);drop(owner);
  assert_eq!(serde_json::to_vec(&reply).unwrap(),expected);
  assert_eq!(*reply,saved["result"]);
 }
 let edges=json!({"null":null,"zero":0,"negativeZero":-0.0,"decimal":1.0,"literal":"1.00","text":"光储","nested":[true,{"value":123}]});
 assert_eq!(serde_json::to_vec(&ResidentReply::Owned(edges.clone())).unwrap(),serde_json::to_vec(&edges).unwrap());
}

#[test]
#[ignore = "requires frozen storage archive and explicit current runtime"]
fn storage_shared_reply_real_resident_keeps_complete_result_and_epoch_checks(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_STORAGE_REPLY_ARCHIVE").unwrap()).unwrap()).unwrap();
 let id=archive["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().unwrap();let saved=&archive["calculation"]["records"][id];
 let envelope=saved["boundRequest"].clone();let raw=envelope["payload"].clone();
 let jobs=ResidentJobs::default();let owner="storage-reply-isolated";
 let ready=jobs.prepare(PathBuf::from(std::env::var("YHC_STORAGE_REPLY_RESOURCES").unwrap()),owner.into(),None,"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 let session=jobs.get(owner,None,ready["sessionId"].as_str().unwrap()).unwrap();
 session.execute("delta",&json!({"sessionId":session.id,"generation":2,"requestId":raw["requestId"],"delta":{"installedCapacityKw":raw["models"][0]["input"]["capacityKwh"]}})).unwrap();
 let request=json!({"sessionId":session.id,"generation":2,"role":"physical"});
 let first=session.execute("readFull",&request).unwrap();let second=session.execute("readFull",&request).unwrap();
 assert!(matches!(&first.value,ResidentReply::SharedPhysical(_)));assert!(matches!(&second.value,ResidentReply::SharedPhysical(_)));
 let a=first.record.as_ref().unwrap().clone().into_shared_record();let b=second.record.as_ref().unwrap().clone().into_shared_record();assert!(Arc::ptr_eq(&a,&b));
 assert_eq!(first.value,saved["result"]);assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());assert_eq!(first.value,second.value);
 session.execute("cancel",&json!({"sessionId":session.id,"generation":3,"scope":"ALL"})).unwrap();assert!(session.execute("readFull",&request).is_err());
 assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());jobs.cancel_all();
}

#[test]
#[ignore = "requires explicit frozen real PV archive"]
fn pv_integrated_shared_reply_preserves_checked_record_bytes_and_lifetime(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_PV_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();
 let selected=&archive["calculation"]["selection"]["actual"];
 for (key,shared_expected) in [("physicalRequestId",true),("financeRequestId",false)]{
  let saved=&archive["calculation"]["records"][selected[key].as_str().unwrap()];
  let checked=formal_runtime::checked_resident_record(saved["request"].clone(),saved["boundRequest"].clone(),saved["result"].clone(),&saved["runtimeManifest"]).unwrap();
  let owner=checked.clone().into_shared_record();let expected=serde_json::to_vec(checked.result()).unwrap();
  let reply=ResidentReply::from_checked(&checked);
  assert_eq!(matches!(&reply,ResidentReply::SharedPhysical(_)),shared_expected);
  if let ResidentReply::SharedPhysical(record)=&reply{assert!(Arc::ptr_eq(record,&owner));}
  drop(checked);drop(owner);
  assert_eq!(serde_json::to_vec(&reply).unwrap(),expected);
  assert_eq!(*reply,saved["result"]);
 }
 let edges=json!({"null":null,"zero":0,"negativeZero":-0.0,"decimal":1.0,"literal":"1.00","text":"光储","nested":[true,{"value":123}]});
 assert_eq!(serde_json::to_vec(&ResidentReply::Owned(edges.clone())).unwrap(),serde_json::to_vec(&edges).unwrap());
}

#[test]
#[ignore = "requires frozen PV archive and explicit current runtime"]
fn pv_integrated_shared_reply_real_resident_keeps_complete_result_and_epoch_checks(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_PV_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();
 let id=archive["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().unwrap();let saved=&archive["calculation"]["records"][id];
 let envelope=saved["boundRequest"].clone();let raw=envelope["payload"].clone();
 let jobs=ResidentJobs::default();let owner="pv-reply-isolated";
 let ready=jobs.prepare(PathBuf::from(std::env::var("YHC_PV_INTEGRATED_RESOURCES").unwrap()),owner.into(),None,"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 let session=jobs.get(owner,None,ready["sessionId"].as_str().unwrap()).unwrap();
 session.execute("delta",&json!({"sessionId":session.id,"generation":2,"requestId":raw["requestId"],"delta":{"installedCapacityKw":raw["models"][0]["input"]["installedCapacityKw"]}})).unwrap();
 let request=json!({"sessionId":session.id,"generation":2,"role":"physical"});
 let first=session.execute("readFull",&request).unwrap();let second=session.execute("readFull",&request).unwrap();
 assert!(matches!(&first.value,ResidentReply::SharedPhysical(_)));assert!(matches!(&second.value,ResidentReply::SharedPhysical(_)));
 let a=first.record.as_ref().unwrap().clone().into_shared_record();let b=second.record.as_ref().unwrap().clone().into_shared_record();assert!(Arc::ptr_eq(&a,&b));
 assert_eq!(first.value,saved["result"]);assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());assert_eq!(first.value,second.value);
 session.execute("cancel",&json!({"sessionId":session.id,"generation":3,"scope":"ALL"})).unwrap();assert!(session.execute("readFull",&request).is_err());
 assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());jobs.cancel_all();
}

#[test]
#[ignore = "requires explicit frozen real WIND archive"]
fn wind_integrated_shared_reply_preserves_checked_record_bytes_and_lifetime(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_WIND_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();
 let selected=&archive["calculation"]["selection"]["actual"];
 for (key,shared_expected) in [("physicalRequestId",true),("financeRequestId",false)]{
  let saved=&archive["calculation"]["records"][selected[key].as_str().unwrap()];
  let checked=formal_runtime::checked_resident_record(saved["request"].clone(),saved["boundRequest"].clone(),saved["result"].clone(),&saved["runtimeManifest"]).unwrap();
  let owner=checked.clone().into_shared_record();let expected=serde_json::to_vec(checked.result()).unwrap();
  let reply=ResidentReply::from_checked(&checked);
  assert_eq!(matches!(&reply,ResidentReply::SharedPhysical(_)),shared_expected);
  if let ResidentReply::SharedPhysical(record)=&reply{assert!(Arc::ptr_eq(record,&owner));}
  drop(checked);drop(owner);
  assert_eq!(serde_json::to_vec(&reply).unwrap(),expected);
  assert_eq!(*reply,saved["result"]);
 }
 let edges=json!({"null":null,"zero":0,"negativeZero":-0.0,"decimal":1.0,"literal":"1.00","text":"光储","nested":[true,{"value":123}]});
 assert_eq!(serde_json::to_vec(&ResidentReply::Owned(edges.clone())).unwrap(),serde_json::to_vec(&edges).unwrap());
}

#[test]
#[ignore = "requires frozen WIND archive and explicit current runtime"]
fn wind_integrated_shared_reply_real_resident_keeps_complete_result_and_epoch_checks(){
 let archive:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_WIND_INTEGRATED_ARCHIVE").unwrap()).unwrap()).unwrap();
 let id=archive["calculation"]["selection"]["actual"]["physicalRequestId"].as_str().unwrap();let saved=&archive["calculation"]["records"][id];
 let envelope=saved["boundRequest"].clone();let raw=envelope["payload"].clone();
 let jobs=ResidentJobs::default();let owner="wind-reply-isolated";
 let ready=jobs.prepare(PathBuf::from(std::env::var("YHC_WIND_INTEGRATED_RESOURCES").unwrap()),owner.into(),None,"CN".into(),1,envelope.clone(),envelope,"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
 let session=jobs.get(owner,None,ready["sessionId"].as_str().unwrap()).unwrap();
 session.execute("delta",&json!({"sessionId":session.id,"generation":2,"requestId":raw["requestId"],"delta":{"installedCapacityKw":raw["models"][0]["input"]["capacityKw"]}})).unwrap();
 let request=json!({"sessionId":session.id,"generation":2,"role":"physical"});
 let first=session.execute("readFull",&request).unwrap();let second=session.execute("readFull",&request).unwrap();
 assert!(matches!(&first.value,ResidentReply::SharedPhysical(_)));assert!(matches!(&second.value,ResidentReply::SharedPhysical(_)));
 let a=first.record.as_ref().unwrap().clone().into_shared_record();let b=second.record.as_ref().unwrap().clone().into_shared_record();assert!(Arc::ptr_eq(&a,&b));
 assert_eq!(first.value,saved["result"]);assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());assert_eq!(first.value,second.value);
 session.execute("cancel",&json!({"sessionId":session.id,"generation":3,"scope":"ALL"})).unwrap();assert!(session.execute("readFull",&request).is_err());
 assert_eq!(serde_json::to_vec(&first.value).unwrap(),serde_json::to_vec(&saved["result"]).unwrap());jobs.cancel_all();
}
#[test]
#[ignore = "explicit frozen six-case fixtures and isolated current runtime required"]
fn coupled_generic_six_resident_native_full_results_and_baseline_ownership(){
 let root=PathBuf::from(std::env::var("YHC_GENERIC_COUPLED_FIXTURES").unwrap());
 let resources=PathBuf::from(std::env::var("YHC_GENERIC_RESOURCES").unwrap());
 let cases:Value=serde_json::from_slice(&fs::read(root.join("cases-v2/index.json")).unwrap()).unwrap();
 let output=root.join(std::env::var("YHC_GENERIC_NATIVE_EVIDENCE").unwrap_or_else(|_|"native-six-v1".into()));fs::create_dir(&output).unwrap();let mut report=vec![];
 for row in cases.as_array().unwrap(){
  let name=row["case"].as_str().unwrap();let raw:Value=serde_json::from_slice(&fs::read(root.join(format!("cases-v2/{name}.request.json"))).unwrap()).unwrap();
  let expected:Value=serde_json::from_slice(&fs::read(root.join(format!("generic-before-v2/{name}.json"))).unwrap()).unwrap();
  let envelope=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});formal_runtime::validate_envelope(&envelope).unwrap();
  let jobs=ResidentJobs::default();let at=std::time::Instant::now();let ready=jobs.prepare(resources.clone(),"generic-owned-window".into(),None,"CN".into(),1,envelope.clone(),envelope,"b".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();let prepare_ms=at.elapsed().as_secs_f64()*1000.;
  let session=jobs.get("generic-owned-window",None,ready["sessionId"].as_str().unwrap()).unwrap();
  let fixed_arrays={let data=session.data.lock().unwrap();let ptrs=|v:&Value|(v["payload"]["baseLoadKwh"].as_array().unwrap().as_ptr()as usize,v["payload"]["timestamps"].as_array().unwrap().as_ptr()as usize);(ptrs(&data.original),ptrs(&data.bound))};
  let delta=json!({"sessionId":session.id,"generation":2,"requestId":raw["requestId"],"delta":{"modelCapacities":capacities(&raw).unwrap(),"operatingYears":raw["overrides"]["operatingYears"]}});validate_action("delta",&delta).unwrap();
  let at=std::time::Instant::now();let facts=session.execute("delta",&delta).unwrap();let compute_ms=at.elapsed().as_secs_f64()*1000.;assert_eq!(facts.value["format"],"GENERIC_COUPLED_FACTS_V1");
  {let data=session.data.lock().unwrap();let ptrs=|v:&Value|(v["payload"]["baseLoadKwh"].as_array().unwrap().as_ptr()as usize,v["payload"]["timestamps"].as_array().unwrap().as_ptr()as usize);assert_eq!((ptrs(&data.original),ptrs(&data.bound)),fixed_arrays,"Capacity-only edits must keep their qualified fixed input arrays owned in place");}
  let at=std::time::Instant::now();let full=session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).unwrap();let read_ms=at.elapsed().as_secs_f64()*1000.;assert!(full.record.is_some());assert!(full.value==expected["result"],"{name} differs from the original generic coordinator");
  let financial:Value=serde_json::from_slice(&fs::read(root.join(format!("finance-requests-v2/{name}.json"))).unwrap()).unwrap();let financial_expected:Value=serde_json::from_slice(&fs::read(root.join(format!("finance-before-v2/{name}.json"))).unwrap()).unwrap();
  let at=std::time::Instant::now();session.execute("finance",&json!({"sessionId":session.id,"generation":3,"request":financial})).unwrap();let financial_full=session.execute("readFull",&json!({"sessionId":session.id,"generation":3,"role":"finance"})).unwrap();let financial_ms=at.elapsed().as_secs_f64()*1000.;assert!(financial_full.record.is_some());assert!(financial_full.value==financial_expected["result"],"{name} complete financial output differs");
  let mut warm=delta.clone();warm["generation"]=4.into();let at=std::time::Instant::now();session.execute("delta",&warm).unwrap();let warm_ms=at.elapsed().as_secs_f64()*1000.;let again=session.execute("readFull",&json!({"sessionId":session.id,"generation":4,"role":"physical"})).unwrap();assert!(again.value==expected["result"]);
  assert!(session.execute("readFull",&json!({"sessionId":session.id,"generation":2,"role":"physical"})).is_err());
  if name=="WIND-PV-DIESEL-STORAGE-CHARGING"{
   for(code,g)in [("WIND",10),("PV",11),("STORAGE",12),("DIESEL",13),("CHARGING",14)]{
    let id=uuid::Uuid::new_v4().to_string();let request=json!({"sessionId":session.id,"parentGeneration":4,"generation":g,"modelCode":code,"requestId":id});validate_action("baseline",&request).unwrap();session.execute("baseline",&request).unwrap();
    let scope=format!("BASELINE_{code}");let full=session.execute("readFull",&json!({"sessionId":session.id,"parentGeneration":4,"generation":g,"resultScope":scope,"role":"physical"})).unwrap();let record=full.record.unwrap().into_shared_record();fs::write(output.join(format!("baseline-{code}.record.json")),serde_json::to_vec(&*record).unwrap()).unwrap();
   }
   let mut next=delta.clone();next["generation"]=20.into();session.execute("delta",&next).unwrap();
   assert_eq!(session.data.lock().unwrap().baselines.len(),5,"Retired model records stay bounded until replacement, without freeing all complete facts before current cards");
   for(code,g)in [("WIND",10),("PV",11),("STORAGE",12),("DIESEL",13),("CHARGING",14)]{let scope=format!("BASELINE_{code}");for parent in [4,20]{assert!(session.execute("readFull",&json!({"sessionId":session.id,"parentGeneration":parent,"generation":g,"resultScope":scope,"role":"physical"})).is_err(),"Retained old baseline must never qualify under either old or new parent");}}
   let request=json!({"sessionId":session.id,"parentGeneration":20,"generation":21,"modelCode":"PV","requestId":uuid::Uuid::new_v4().to_string()});session.execute("baseline",&request).unwrap();assert_eq!(session.data.lock().unwrap().baselines.len(),5);assert_eq!(session.data.lock().unwrap().baselines["PV"].parent,20);
  }
  report.push(json!({"case":name,"prepareMs":prepare_ms,"computeMs":compute_ms,"readMs":read_ms,"financeAndReadMs":financial_ms,"warmComputeMs":warm_ms,"completeResultEqual":true,"completeFinancialResultEqual":true}));eprintln!("GENERIC_SIX_NATIVE:{}",report.last().unwrap());jobs.cancel_all();fs::write(output.join("progress.json"),serde_json::to_vec_pretty(&report).unwrap()).unwrap();
 }
}


/// The next session of an edited project takes over the two processes of the
/// ended one: same results, no access for the ended session, nothing left running.
#[test]
#[ignore="requires the packaged runtime and one adopted several-model input"]
fn ended_session_hands_its_processes_to_the_next_one_with_equal_results(){
 fn plain(value:&Value)->Value{match value{
  Value::Object(o)=>Value::Object(o.iter().filter(|(k,_)|*k!="timingsNanos").map(|(k,v)|(k.clone(),plain(v))).collect()),
  Value::Array(a)=>Value::Array(a.iter().map(plain).collect()),v=>v.clone()}}
 let root=PathBuf::from(std::env::var("YHC_RESIDENT_REUSE_RESOURCES").unwrap());
 let raw:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_RESIDENT_REUSE_RAW").unwrap()).unwrap()).unwrap();
 let capacities=raw["models"].as_array().unwrap().iter().filter_map(|m|{let key=match m["modelCode"].as_str()?{"PV"=>"installedCapacityKw","WIND"=>"capacityKw","STORAGE"=>"capacityKwh",_=>return None};Some((m["modelCode"].as_str()?.to_owned(),m["input"][key].clone()))}).collect::<serde_json::Map<_,_>>();
 let input=json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});
 let jobs=ResidentJobs::default();
 let open=||{
  let clock=std::time::Instant::now();let ready=jobs.prepare(root.clone(),"window".into(),None,"CN".into(),1,input.clone(),input.clone(),"a".repeat(64),Arc::new(AtomicBool::new(false))).unwrap();
  println!("prepare {:.0} ms",clock.elapsed().as_secs_f64()*1000.);jobs.get("window",None,ready["sessionId"].as_str().unwrap()).unwrap()};
 let run=|s:&Session|{
  let clock=std::time::Instant::now();s.execute("delta",&json!({"sessionId":s.id,"generation":2,"requestId":"00000000-0000-4000-8000-000000000200","delta":{"modelCapacities":capacities,"operatingYears":raw["overrides"]["operatingYears"]}})).unwrap();
  let full=s.execute("readFull",&json!({"sessionId":s.id,"generation":2,"role":"physical"})).unwrap().value.into_value();println!("delta and complete read {:.0} ms",clock.elapsed().as_secs_f64()*1000.);plain(&full)};
 let processes=|s:&Session|[s.physical.child.lock().unwrap().id(),s.finance.child.lock().unwrap().id()];
 let first=open();let expected=run(&first);let ids=processes(&first);
 jobs.cleanup("window",&first.id,"dispose",&json!({"sessionId":first.id})).unwrap();
 let second=open();assert_eq!(processes(&second),ids);
 assert_eq!(first.physical.call(3,"readFull",json!({})).unwrap_err(),"COUPLED_RESIDENT_CLOSED");first.stop();assert!(!second.physical.dead.load(Ordering::Acquire));
 assert_eq!(run(&second),expected);
 // Replacing a session without an explicit end reuses them as well.
 let third=open();assert_eq!(processes(&third),ids);assert_eq!(run(&third),expected);
 // Leaving the project stops them; a parked pair is stopped too.
 jobs.cancel("window",None);assert!(third.physical.dead.load(Ordering::Acquire)&&third.finance.dead.load(Ordering::Acquire));
 let fourth=open();assert_ne!(processes(&fourth),ids);jobs.cleanup("window",&fourth.id,"dispose",&json!({"sessionId":fourth.id})).unwrap();
 let started=std::time::Instant::now();while jobs.parking.slot.lock().unwrap().parked.is_none(){assert!(started.elapsed()<Duration::from_secs(5));std::thread::sleep(Duration::from_millis(20));}
 jobs.cancel_all();assert!(fourth.physical.dead.load(Ordering::Acquire)&&fourth.finance.dead.load(Ordering::Acquire));
}
