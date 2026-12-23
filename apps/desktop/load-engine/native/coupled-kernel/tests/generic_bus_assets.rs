use coupled_kernel::{bus,exact::integer,wire,new_resident_task,execute_resident_task,close_resident_task,cancel_resident_task};
use serde_json::{json,Value};
use std::sync::atomic::AtomicBool;

#[test]
#[ignore = "requires owned six-case professional numeric fixtures"]
fn generic_fixed_charging_demand_requires_sufficient_grid_and_matches_original(){
 let root=std::path::PathBuf::from(std::env::var("YHC_GENERIC_COUPLED_FIXTURES").unwrap());
 let mut fixture:Value=serde_json::from_slice(&std::fs::read(root.join("typed-native-fixtures-v2/WIND-PV-STORAGE-CHARGING.json")).unwrap()).unwrap();
 let previous=fixture["point"].take();let models=previous["models"].as_array().unwrap();
 let capacities=models.iter().filter(|m|matches!(m["modelCode"].as_str(),Some("WIND"|"PV"))).map(|m|(m["modelCode"].as_str().unwrap().to_owned(),m["capacityKw"].clone())).collect::<serde_json::Map<_,_>>();
 let mut demand=previous.as_object().unwrap().clone();for key in ["storage","generation","identity","operatingYears","models","bus"]{demand.remove(key);}demand.insert("base".into(),previous["bus"]["base"].clone());
 fixture["assets"]["hourlyValidation"]=json!({"load":previous["bus"]["base"],"imports":fixture["assets"]["bus"]["imports"],"export":fixture["assets"]["bus"]["exports"][0],"chargingIncluded":false});
 fixture["assets"]["sourceCapacityKw"]=json!(capacities);fixture["assets"]["demand"]=json!(demand);
 let point=json!({"sourceCapacityKw":capacities,"demand":null,"storage":previous["storage"],"generation":previous["generation"],"identity":previous["identity"],"operatingYears":previous["operatingYears"],"models":previous["models"]});
 let identity=&fixture["identity"];
 let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,v:Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":v}));
 call("module.generic.assets",fixture["assets"].clone()).unwrap();call("module.generic.run",point.clone()).unwrap();
 let expected:Value=serde_json::from_slice(&std::fs::read(root.join("generic-before-v2/WIND-PV-STORAGE-CHARGING.json")).unwrap()).unwrap();
 assert_eq!(call("module.generic.full",json!({"generation":2})).unwrap()["result"],expected["result"]);close_resident_task(id).unwrap();
 for hour in [0,8759]{
  let id=new_resident_task(identity.clone()).unwrap();let mut assets=fixture["assets"].clone();assets["bus"]["imports"][hour]=wire::out(&integer(0));
  assert!(execute_resident_task(id,&json!({"identity":identity,"operation":"module.generic.assets","payload":assets})).is_err());close_resident_task(id).unwrap();
 }
}

#[test]
fn generic_bus_assets_keep_exact_common_bounds_and_consume_only_their_generation(){
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];
 let identity=json!({"requestId":"generic-assets","inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1});
 let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
 let source=json!({"base":vector(5),"wind":vector(0),"pv":vector(0),"imports":vector(20),"exports":vector(20),"onsite":[true,true],"exportAllowed":[true,false],"allocation":"BALANCED"});
 call("module.bus.assets",source.clone()).unwrap();assert!(call("module.bus.assets",source.clone()).is_err());
 for (generation,wind,pv)in [(2,2,7),(3,9,4),(4,0,0)]{
  let mut combined=source.clone();combined["base"]=json!(vector(6));combined["wind"]=json!(vector(wind));combined["pv"]=json!(vector(pv));
  let expected=bus::prepare(&combined,&AtomicBool::new(false)).unwrap().boundary();
  let actual=call("module.bus.bounds.owned",json!({"generation":generation,"base":vector(6),"wind":vector(wind),"pv":vector(pv)})).unwrap();assert_eq!(actual,expected);
  assert!(call("module.bus.bounds.owned",json!({"generation":generation,"base":vector(6),"wind":vector(wind),"pv":vector(pv)})).is_err());
  let mut ordinary_bus=combined;ordinary_bus["base"]=json!(vector(5));
  let input=json!({"bus":ordinary_bus,"critical":vector(0),"charging":vector(1),"planned":vector(1),"requested":vector(1),"chargingEfficiency":q(1),"auxiliary":q(0),"storage":null,"diesel":null});
  let reference=bus::coordinate(&input,&AtomicBool::new(false)).unwrap();let mut owned=input.clone();owned["generation"]=generation.into();owned["bus"]=json!({"base":vector(5)});
  let mut stale=owned.clone();stale["generation"]=(generation-1).into();assert!(call("module.bus.coordinate.owned",stale).is_err());
  assert_eq!(call("module.bus.coordinate.owned",owned.clone()).unwrap(),reference);assert!(call("module.bus.coordinate.owned",owned).is_err());
 }
 call("module.bus.bounds.owned",json!({"generation":5,"base":vector(6),"wind":vector(2),"pv":vector(7)})).unwrap();
 let wrong=json!({"generation":5,"bus":{"base":vector(4)},"critical":vector(0),"charging":vector(1),"planned":vector(1),"requested":vector(1),"chargingEfficiency":q(1),"auxiliary":q(0),"storage":null,"diesel":null});assert!(call("module.bus.coordinate.owned",wrong).is_err());
 cancel_resident_task(id).unwrap();assert!(call("module.bus.bounds.owned",json!({"generation":6,"base":vector(6),"wind":vector(2),"pv":vector(7)})).is_err());close_resident_task(id).unwrap();
}

#[test]
fn typed_bus_and_existing_renderer_keep_charging_input_and_diesel_generation_distinct(){
 let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);8760];let flag=AtomicBool::new(false);
 let combined=json!({"base":vector(21),"wind":vector(2),"pv":vector(3),"imports":vector(0),"exports":vector(0),"onsite":[true,true],"allocation":"WIND_FIRST"});
 let owned=json!({"generation":2,"bus":{"base":vector(20)},"critical":vector(0),"charging":vector(1),"planned":vector(1),"requested":vector(1),"chargingEfficiency":q(1),"auxiliary":q(0),"storage":null,"diesel":{"strategy":"PEAK_SHAVING","initialOnlineUnits":0,"peakLimit":q(0),"unit":q(20),"minimum":q(10),"count":1,"reserveRatio":q(0),"fuelInterceptLPerHourPerOnlineUnit":wire::out(&coupled_kernel::exact::parse("1","2").unwrap()),"fuelSlopeLPerKwh":wire::out(&coupled_kernel::exact::parse("3","10").unwrap()),"startupFuelLPerStart":q(2)}});
 let typed=bus::coordinate_owned_typed(bus::prepare(&combined,&flag).unwrap(),&owned,None,&flag).unwrap();
 assert_eq!(typed.diesel_fuel[0],coupled_kernel::exact::parse("73","10").unwrap());assert_eq!(typed.diesel_fuel[1],coupled_kernel::exact::parse("53","10").unwrap());
 let models=[("WIND",2),("PV",3),("DIESEL",20),("CHARGING",1)].into_iter().map(|(code,capacity)|json!({"modelCode":code,"capacityKw":q(capacity),"capacityKwh":null,"missingIndexes":[]})).collect::<Vec<_>>();
 // This checks only the serializer's actual first-year columns. The complete
 // calendar/projection and request contract are covered by the six-case replay.
 let metadata=json!({"header":{"timestamps":vec!["2026-01-01T00:00:00";8760],"missingIndexes":[]},"models":models});
 let result=wire::public_result_with_axis(&metadata,&typed.prepared,&typed.result,8760,&[],&flag).unwrap();
 assert_eq!(result["models"][2]["actual"]["outputKwh"][0],"16.0000");assert_eq!(result["models"][2]["actual"]["inputKwh"][0],"0.0000");assert_eq!(result["models"][2]["actual"]["toSiteLoadKwh"][0],"16.0000");
 assert_eq!(result["models"][3]["actual"]["outputKwh"][0],"1.0000");assert_eq!(result["models"][3]["actual"]["inputKwh"][0],"1.0000");assert_eq!(result["models"][3]["actual"]["toSiteLoadKwh"][0],"0.0000");
 let mut ordinary=owned;ordinary.as_object_mut().unwrap().remove("generation");let mut original_bus=combined;original_bus["base"]=json!(vector(20));ordinary["bus"]=original_bus;
 assert_eq!(typed.internal(),bus::coordinate(&ordinary,&flag).unwrap());
}

#[test]
#[ignore = "requires owned six-case professional numeric fixtures"]
fn generic_typed_workspace_six_complete_original_results(){
 let root=std::path::PathBuf::from(std::env::var("YHC_GENERIC_COUPLED_FIXTURES").unwrap());
 let output=root.join(std::env::var("YHC_GENERIC_TYPED_EVIDENCE").unwrap());std::fs::create_dir(&output).unwrap();
 let fixtures=std::env::var("YHC_GENERIC_TYPED_FIXTURES").unwrap_or_else(|_|"typed-native-fixtures-v1".into());
 let cases:Value=serde_json::from_slice(&std::fs::read(root.join(format!("{fixtures}/index.json"))).unwrap()).unwrap();
 for case in cases.as_array().unwrap(){
  let name=case["case"].as_str().unwrap();let mut fixture:Value=serde_json::from_slice(&std::fs::read(root.join(format!("{fixtures}/{name}.json"))).unwrap()).unwrap();
  // Module-owned generation is fixed by its exact source capacity. Subsequent
  // deltas carry capacities, not repeated available-generation arrays. Charging
  // plans remain dynamic because their supply depends on all selected sources.
  let previous=fixture["point"].take();let models=previous["models"].as_array().unwrap();
  let capacities=models.iter().filter(|m|matches!(m["modelCode"].as_str(),Some("WIND"|"PV"))).map(|m|(m["modelCode"].as_str().unwrap().to_owned(),m["capacityKw"].clone())).collect::<serde_json::Map<_,_>>();
  let mut demand=previous.as_object().unwrap().clone();for key in ["storage","generation","identity","operatingYears","models","bus"]{demand.remove(key);}demand.insert("base".into(),previous["bus"]["base"].clone());
  let dynamic=models.iter().any(|m|m["modelCode"]=="CHARGING");
  fixture["assets"]["hourlyValidation"]=json!({"load":previous["bus"]["base"],"imports":fixture["assets"]["bus"]["imports"],"export":fixture["assets"]["bus"]["exports"][0],"chargingIncluded":false});
  fixture["assets"]["sourceCapacityKw"]=json!(capacities);fixture["assets"]["demand"]=if dynamic{Value::Null}else{json!(demand)};
  fixture["point"]=json!({"sourceCapacityKw":capacities,"demand":if dynamic{json!(demand)}else{Value::Null},"storage":previous["storage"],"generation":previous["generation"],"identity":previous["identity"],"operatingYears":previous["operatingYears"],"models":previous["models"]});
  let identity=&fixture["identity"];let id=new_resident_task(identity.clone()).unwrap();
  let call=|op:&str,payload:Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
  call("module.generic.assets",fixture["assets"].clone()).unwrap();let began=std::time::Instant::now();
  if name=="PV-STORAGE"{
   let mut bad=fixture["point"].clone();bad["sourceCapacityKw"]["OTHER"]=wire::out(&integer(1));assert!(call("module.generic.run",bad).is_err());
   let mut bad=fixture["point"].clone();bad["models"][0]["capacityKw"]=wire::out(&integer(1));assert!(call("module.generic.run",bad).is_err());
   let mut bad=fixture["point"].clone();bad["demand"]=fixture["assets"]["demand"].clone();assert!(call("module.generic.run",bad).is_err());
  }
  let ready=call("module.generic.run",fixture["point"].clone()).unwrap();assert_eq!(ready["identity"],*identity);
  let result=call("module.generic.full",json!({"generation":2})).unwrap();
  std::fs::write(output.join(format!("{name}.json")),serde_json::to_vec(&result).unwrap()).unwrap();
  let reference=case["reference"].as_str().map(str::to_owned).unwrap_or_else(||format!("generic-before-v2/{name}.json"));let expected:Value=serde_json::from_slice(&std::fs::read(root.join(reference)).unwrap()).unwrap();assert_eq!(result["result"],expected["result"],"{name} differs from original full result");
  assert_eq!(ready["facts"]["projection"]["years"],expected["result"]["projection"]["years"],"{name} financial facts differ");
  let mut next=fixture["point"].clone();next["generation"]=3.into();next["identity"]["generation"]=3.into();call("module.generic.run",next).unwrap();assert!(call("module.generic.full",json!({"generation":2})).is_err());
  assert_eq!(call("module.generic.full",json!({"generation":3})).unwrap()["result"],expected["result"]);
  eprintln!("TYPED_GENERIC_COMPLETE:{name}:{}",began.elapsed().as_secs_f64());close_resident_task(id).unwrap();
  if name=="PV-STORAGE"{
   let id=new_resident_task(identity.clone()).unwrap();let call=|op:&str,payload:Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
   call("module.generic.assets",fixture["assets"].clone()).unwrap();
   let expected:Value=serde_json::from_slice(&std::fs::read(root.join("pair-compare-v2/PV-STORAGE.reference.json")).unwrap()).unwrap();
   let mut point=fixture["point"].clone();let capacity=wire::field(&point["sourceCapacityKw"],"PV").unwrap()*coupled_kernel::exact::parse("101","100").unwrap();
   point["sourceCapacityKw"]["PV"]=wire::out(&capacity);point["models"][0]["capacityKw"]=wire::out(&capacity);point["identity"]["inputSha256"]=expected["result"]["inputSha256"].clone();
   call("module.generic.run",point).unwrap();assert_eq!(call("module.generic.full",json!({"generation":2})).unwrap()["result"],expected["result"]);close_resident_task(id).unwrap();
   // An explicitly unknown degradation is legal for year one only. Do not
   // silently publish zero, or project an unknown value into later years.
   let id=new_resident_task(identity.clone()).unwrap();
   let call=|op:&str,payload:Value|execute_resident_task(id,&json!({"identity":identity,"operation":op,"payload":payload}));
   let mut assets=fixture["assets"].clone();assets["statistics"]["models"]["PV"]["annualDegradation"]=Value::Null;
   call("module.generic.assets",assets).unwrap();let mut point=fixture["point"].clone();point["operatingYears"]=1.into();
   call("module.generic.run",point.clone()).unwrap();let result=call("module.generic.full",json!({"generation":2})).unwrap();
   let pv=&result["result"]["projection"]["firstYearStatistics"]["models"]["PV"];
   assert!(pv.as_object().unwrap().contains_key("annualDegradation"));assert!(pv["annualDegradation"].is_null());
   point["generation"]=3.into();point["identity"]["generation"]=3.into();point["operatingYears"]=2.into();
   assert!(call("module.generic.run",point).unwrap_err().contains("DEGRADATION_REQUIRED"));close_resident_task(id).unwrap();
  }
 }
}
