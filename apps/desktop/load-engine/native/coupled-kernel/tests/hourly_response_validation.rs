use coupled_kernel::{response_validation::{HourlyReference,validate_hourly},exact::integer,wire};
use serde_json::{json,Value};
use std::sync::atomic::AtomicBool;
fn sample()->(Value,HourlyReference){
 let keys=["baseLoadKwh","servedBaseKwh","unservedBaseKwh","chargingRequestedKwh","chargingDeliveredKwh","chargingUnmetKwh","gridImportKwh","gridExportKwh","storageChargeKwh","storageDischargeKwh","dieselGenerationKwh","dumpedKwh"];
 let hourly=keys.into_iter().map(|k|(k.to_owned(),json!(vec![if matches!(k,"baseLoadKwh"|"servedBaseKwh"|"gridImportKwh"){"1.0000"}else{"0.0000"};8760]))).collect::<serde_json::Map<_,_>>();
 let raw=json!({"hourly":hourly,"sourceFlows":[{"source":"GRID","sink":"BASE_LOAD","energyKwhExact":vec![json!({"numerator":"1","denominator":"1"});8760]}]});
 let reference=HourlyReference::new(&json!({"load":vec![wire::out(&integer(1));8760],"imports":vec![wire::out(&integer(1));8760],"export":wire::out(&integer(0)),"chargingIncluded":false})).unwrap();(raw,reference)
}
#[test]
fn complete_hourly_contract_rejects_corruption_and_keeps_original_integer_spelling(){
 let (raw,r)=sample();let flag=AtomicBool::new(false);assert!(validate_hourly(&raw,&r,&flag).is_ok());
 let mutations=[("/hourly/baseLoadKwh/0",json!("2.0000")),("/hourly/chargingRequestedKwh/0",json!("0.00000")),("/hourly/chargingDeliveredKwh/0",json!(true)),("/sourceFlows/0/source",json!("NO_SOURCE")),("/sourceFlows/0/sink",json!("GRID")),("/sourceFlows/0/energyKwhExact/0/numerator",json!("-0")),("/sourceFlows/0/energyKwhExact/0/numerator",json!("01")),("/sourceFlows/0/energyKwhExact/0/numerator",json!(1)),("/sourceFlows/0/energyKwhExact/0/denominator",json!("0")),("/sourceFlows/0/energyKwhExact/0/denominator",json!("-1")),("/sourceFlows/0/energyKwhExact/0/numerator",json!("1".repeat(2001)))];
 for(path,value)in mutations{let mut bad=raw.clone();*bad.pointer_mut(path).unwrap()=value;assert!(validate_hourly(&bad,&r,&flag).is_err(),"{path}");}
 let mut duplicate=raw.clone();let row=duplicate["sourceFlows"][0].clone();duplicate["sourceFlows"].as_array_mut().unwrap().push(row);assert!(validate_hourly(&duplicate,&r,&flag).is_err());
 let mut extra=raw.clone();extra["hourly"]["unexpected"]=json!(vec!["0.0000";8760]);assert!(validate_hourly(&extra,&r,&flag).is_err());
 let mut huge=raw.clone();huge["sourceFlows"][0]["energyKwhExact"][0]=json!({"numerator":"1".repeat(2000),"denominator":"1".repeat(2000)});assert!(validate_hourly(&huge,&r,&flag).is_ok());
 let mut short=raw.clone();short["sourceFlows"][0]["energyKwhExact"].as_array_mut().unwrap().pop();assert!(validate_hourly(&short,&r,&flag).is_err());
 assert!(validate_hourly(&raw,&r,&AtomicBool::new(true)).is_err());
}

#[test]
#[ignore = "requires frozen original Python validator decisions"]
fn complete_response_matches_original_python_validator(){
 use coupled_kernel::response_validation::{TailReference,validate_tail};
 let root=std::path::PathBuf::from(std::env::var("YHC_GENERIC_COUPLED_FIXTURES").unwrap());let flag=AtomicBool::new(false);
 let oracle:Value=serde_json::from_slice(&std::fs::read(root.join("response-oracle-v1.json")).unwrap()).unwrap();let mut checks=0;
 for case in oracle["cases"].as_array().unwrap(){
  let reference:Value=serde_json::from_slice(&std::fs::read(root.join(case["reference"].as_str().unwrap())).unwrap()).unwrap();let raw=&reference["result"];
  let fixture:Value=serde_json::from_slice(&std::fs::read(root.join(case["fixture"].as_str().unwrap())).unwrap()).unwrap();
  let hour=HourlyReference::new(&case["hourlyReference"]).unwrap();let tail=TailReference::new(&fixture["assets"]).unwrap();let identity=json!({"requestId":raw["requestId"],"inputSha256":raw["inputSha256"]});let years=raw["projection"]["years"].as_array().unwrap().len();
  let check=|value:&Value|validate_hourly(value,&hour,&flag).and_then(|_|validate_tail(value,&tail,&identity,years,&flag));
  assert!(check(raw).is_ok(),"baseline {}",case["case"]);checks+=1;
  for mutation in case["mutations"].as_array().unwrap(){
   let mut changed=raw.clone();let path=mutation["path"].as_str().unwrap();
   if path=="/extra"{changed["extra"]=mutation["value"].clone();}else{*changed.pointer_mut(path).unwrap()=mutation["value"].clone();}
   assert_eq!(check(&changed).is_ok(),mutation["accepted"].as_bool().unwrap(),"original validator mismatch {} {path}",case["case"]);checks+=1;
  }
 }
 eprintln!("ORIGINAL_RESPONSE_CHECKS_MATCHED:{checks}");
}
