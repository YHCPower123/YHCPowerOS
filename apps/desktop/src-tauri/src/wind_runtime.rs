//! Dedicated WIND execution adapter; no data reads and no professional formulas.
use serde_json::Value;
use std::{fs,path::{Path,PathBuf},time::Duration};
const METHOD:&str="WIND_CURVE_HEIGHT_V1";
const MEMBERS:[&str;5]=["__init__.py","__main__.py","contract.py","core.py","tiers.py"];
const PV_MEMBERS:[&str;6]=["__init__.py","__main__.py","contract.py","core.py","solar.py","tiers.py"];
fn fields(value:&Value,names:&[&str])->bool{value.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|n|o.contains_key(*n)))}
fn decimal(value:&Value)->bool{value.as_str().is_some_and(|s|{let p:Vec<_>=s.split('.').collect();p.len()<=2&&!p[0].is_empty()&&p[0].len()<=64&&(p[0].len()==1||!p[0].starts_with('0'))&&p[0].bytes().all(|b|b.is_ascii_digit())&&(p.len()==1||!p[1].is_empty()&&p[1].len()<=12&&p[1].bytes().all(|b|b.is_ascii_digit()))})}
fn ratio(value:&Value)->bool{decimal(value)&&value.as_str().is_some_and(|s|{let mut p=s.split('.');let w=p.next().unwrap();w=="0"||w=="1"&&p.next().unwrap_or("").bytes().all(|b|b==b'0')})}
fn nullable(value:&Value,check:fn(&Value)->bool)->bool{value.is_null()||check(value)}
fn boolean(value:&Value)->bool{value.is_boolean()}

fn validate_response(value:Value,request:&Value)->Result<Value,String>{
 let invalid=||"WIND_RESPONSE_INVALID".to_string();
 if !fields(&value,&["schemaVersion","operation","methodVersion","tierMethodVersion","period","loadAlgorithmVersion","timestamps","singleTurbineKwh","missingFlags","coverage","tiers"])
  ||value["schemaVersion"]!=1||value["operation"]!="WIND_SCENE_PREVIEW"||request["operation"]!=value["operation"]
  ||value["methodVersion"]!=METHOD||value["tierMethodVersion"]!="WIND_CONTINUOUS_CONSUMPTION_TIERS_V1"
  ||!fields(&value["period"],&["start","endExclusive"])||value["period"]!=request["period"]
  ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
  ||value["timestamps"]!=request["timestamps"]||value["timestamps"].as_array().is_none_or(|a|a.len()!=8760)
  ||value["singleTurbineKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!decimal(v)))
  ||value["missingFlags"]!=request["wind"]["missingFlags"]||value["coverage"]!=request["wind"]["coverage"]
  ||value["missingFlags"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!v.is_boolean()))
  ||value["coverage"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|v.as_array().is_none_or(|r|r.len()!=4||r.iter().any(|n|n.as_u64().is_none_or(|n|n>9_007_199_254_740_991)))))
  ||value["tiers"].as_array().is_none_or(|a|a.len()!=6){return Err(invalid());}
 for(i,row)in value["tiers"].as_array().unwrap().iter().enumerate(){
  if !fields(row,&["kind","status","consumptionTarget","capacityKw","equivalentTurbineCount","actualConsumptionRatio","integerCandidates"])
   ||row["kind"]!=["CONSUMPTION_90","CONSUMPTION_80","CONSUMPTION_70","CONSUMPTION_60","CONSUMPTION_50","TRANSFORMER"][i]
   ||row["consumptionTarget"]!=if i<5{serde_json::json!(["0.9","0.8","0.7","0.6","0.5"][i])}else{Value::Null}
   ||!nullable(&row["actualConsumptionRatio"],ratio){return Err(invalid());}
  let candidates=row["integerCandidates"].as_array().ok_or_else(invalid)?;
  match row["status"].as_str(){
   Some("SUCCESS")=>{if !decimal(&row["capacityKw"])||!decimal(&row["equivalentTurbineCount"])||!(1..=2).contains(&candidates.len()){return Err(invalid());}},
   Some("TARGET_NOT_REACHABLE"|"GENERATION_RESOURCE_EMPTY")if i<5=>{if ["capacityKw","equivalentTurbineCount","actualConsumptionRatio"].iter().any(|k|!row[k].is_null())||!candidates.is_empty(){return Err(invalid());}},
   Some("TRANSFORMER_LIMIT_MISSING")if i==5=>{if ["capacityKw","equivalentTurbineCount","actualConsumptionRatio"].iter().any(|k|!row[k].is_null())||!candidates.is_empty(){return Err(invalid());}},
   _=>return Err(invalid())
  }
  let mut previous=None;
  for candidate in candidates{
   if !fields(candidate,&["turbineCount","capacityKw","actualConsumptionRatio","meetsTarget","withinTransformer"])
    ||!decimal(&candidate["capacityKw"])||!nullable(&candidate["actualConsumptionRatio"],ratio)
    ||!nullable(&candidate["meetsTarget"],boolean)||!nullable(&candidate["withinTransformer"],boolean){return Err(invalid());}
   let count=candidate["turbineCount"].as_u64().filter(|n|*n<=9_007_199_254_740_991).ok_or_else(invalid)?;
   if previous.is_some_and(|p|p+1!=count){return Err(invalid());}previous=Some(count);
  }
 }Ok(value)
}
fn validate_package(resource_dir:&Path,name:&str,method:&str,members:&[&str])->Result<(),String>{
 let invalid=||"WIND_RUNTIME_IDENTITY_INVALID".to_string();
 let manifest_path=crate::portable::runtime_path(resource_dir,&format!("load-runtime/{name}-runtime/manifest.json"))?;
 crate::portable::no_link_chain(&manifest_path).map_err(|_|invalid())?;
 let metadata=crate::portable::no_link(&manifest_path).map_err(|_|invalid())?;
 if !metadata.is_file()||metadata.len()>65536{return Err(invalid());}
 let manifest:Value=serde_json::from_slice(&fs::read(&manifest_path).map_err(|_|invalid())?).map_err(|_|invalid())?;
 if !fields(&manifest,&["schemaVersion","module","methodVersion","files"])||manifest["schemaVersion"]!=1
  ||manifest["module"]!=format!("yhc_load.yhc_{name}")||manifest["methodVersion"]!=method
  ||manifest["files"].as_array().is_none_or(|a|a.len()!=members.len()){return Err(invalid());}
 let root=crate::portable::runtime_path(resource_dir,&format!("load-engine/yhc_load/yhc_{name}"))?;
 crate::portable::no_link_chain(&root).map_err(|_|invalid())?;let mut seen=std::collections::HashSet::new();
 for row in manifest["files"].as_array().unwrap(){
  if !fields(row,&["name","sizeBytes","sha256"]){return Err(invalid());}
  let file=row["name"].as_str().filter(|n|members.contains(n)).ok_or_else(invalid)?;
  if !seen.insert(file){return Err(invalid());}
  let size=row["sizeBytes"].as_u64().filter(|n|*n>0&&*n<=1024*1024).ok_or_else(invalid)?;
  let hash=row["sha256"].as_str().filter(|h|crate::portable::valid_hash(h)).ok_or_else(invalid)?;
  let target=root.join(file);crate::portable::no_link_chain(&target).map_err(|_|invalid())?;
  let stat=crate::portable::no_link(&target).map_err(|_|invalid())?;
  if !stat.is_file()||stat.len()!=size{return Err(invalid());}
  let bytes=fs::read(&target).map_err(|_|invalid())?;
  if bytes.len() as u64!=size||crate::portable::digest(&bytes)!=hash{return Err(invalid());}
 }
 for entry in fs::read_dir(root).map_err(|_|invalid())?{let entry=entry.map_err(|_|invalid())?;if !members.iter().any(|n|entry.file_name()==*n){return Err(invalid());}}
 Ok(())
}
pub(crate) async fn compute(resource_dir:PathBuf,request:Value)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
  validate_package(&resource_dir,"wind",METHOD,&MEMBERS)?;
  validate_package(&resource_dir,"pv","NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1",&PV_MEMBERS)?;
  let(exe,dir)=crate::load_runtime::locate_runtime(&resource_dir).map_err(|_|"WIND_RUNTIME_PYTHON_UNAVAILABLE")?;
  let input=serde_json::to_vec(&request).map_err(|_|"WIND_PREVIEW_INPUT_INVALID")?;
  let result=crate::load_runtime::run_wind_input(&exe,&dir,input,Duration::from_secs(60),8*1024*1024)?;
  validate_response(result,&request)
 }).await.map_err(|_|"WIND_RUNTIME_TASK_FAILED".to_string())?
}

#[cfg(test)]mod tests{
 use super::*;
 use serde_json::json;
 #[test]fn wind_json_roundtrip_preserves_exact_shared_resource_floats_without_changing_decimal_strings_or_null(){
  let values=[2.5435999581650846_f64,0.3333333333333333,1.0000000000000002,123456.78901234567];
  let value:Value=serde_json::from_str(r#"{"numbers":[2.5435999581650846,0.3333333333333333,1.0000000000000002,123456.78901234567],"decimal":"0.9000","zero":0,"missing":null}"#).unwrap();
  for(i,expected)in values.iter().enumerate(){assert_eq!(value["numbers"][i].as_f64().unwrap().to_bits(),expected.to_bits(),"numeric JSON index {i}");}
  let again:Value=serde_json::from_slice(&serde_json::to_vec(&value).unwrap()).unwrap();assert_eq!(again,value);
  assert_eq!(again["decimal"].as_str(),Some("0.9000"));assert_eq!(again["zero"].as_u64(),Some(0));assert!(again["missing"].is_null());
 }
 fn reference()->Value{
  json!({"schemaVersion":1,"operation":"WIND_SCENE_PREVIEW","methodVersion":"WIND_CURVE_HEIGHT_V1","tierMethodVersion":"WIND_CONTINUOUS_CONSUMPTION_TIERS_V1",
   "period":{"start":"2025-10-01","endExclusive":"2026-10-01"},"loadAlgorithmVersion":"5.0.0","timestamps":(0..8760).map(|h|format!("TEST_{h}")).collect::<Vec<_>>(),"singleTurbineKwh":vec!["1.123456789012";8760],"missingFlags":vec![false;8760],"coverage":vec![vec![1,1,1,1];8760],
   "tiers":(["CONSUMPTION_90","CONSUMPTION_80","CONSUMPTION_70","CONSUMPTION_60","CONSUMPTION_50","TRANSFORMER"].iter().enumerate().map(|(i,k)|json!({
    "kind":k,"status":"SUCCESS","consumptionTarget":if i<5{json!(["0.9","0.8","0.7","0.6","0.5"][i])}else{Value::Null},
    "capacityKw":"1.333333333333","equivalentTurbineCount":"0.666666666667","actualConsumptionRatio":"0.9","integerCandidates":[
     {"turbineCount":0,"capacityKw":"0","actualConsumptionRatio":null,"meetsTarget":false,"withinTransformer":true},
     {"turbineCount":1,"capacityKw":"2","actualConsumptionRatio":"0.7","meetsTarget":false,"withinTransformer":false}]})).collect::<Vec<_>>())})
 }
 #[test]fn wind_response_requires_complete_axis_six_tiers_and_nullable_checks_without_rounding_them(){
  let value=reference();let request=json!({"period":value["period"],"timestamps":value["timestamps"],"operation":"WIND_SCENE_PREVIEW","loadAlgorithmVersion":"5.0.0","wind":{"missingFlags":value["missingFlags"],"coverage":value["coverage"]}});
  assert_eq!(validate_response(value.clone(),&request).unwrap(),value);
  for fault in 0..10{let mut wrong=value.clone();match fault{
   0=>wrong["timestamps"][1]=json!("OTHER"),1=>{wrong["singleTurbineKwh"].as_array_mut().unwrap().pop();},
   2=>wrong["singleTurbineKwh"][0]=Value::Null,3=>wrong["tiers"][0]["equivalentTurbineCount"]=json!("NaN"),
   4=>wrong["tiers"][0]["integerCandidates"][0]["turbineCount"]=json!(0.5),5=>wrong["tiers"][0]["actualConsumptionRatio"]=json!("1.1"),
   6=>wrong["methodVersion"]=json!("OTHER"),7=>{wrong["tiers"].as_array_mut().unwrap().pop();},
   8=>wrong["tiers"][5]["consumptionTarget"]=json!("0.5"),_=>wrong["tiers"][0]["integerCandidates"][0]["withinTransformer"]=json!("true")}
   assert!(validate_response(wrong,&request).is_err(),"{fault}");}
 }
 #[test]fn wind_closed_native_worker_matches_all_8760_and_six_rows_and_rejects_changed_dependency(){
  let request:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_WIND_TEST_REQUEST").expect("explicit owned synthetic request required")).unwrap()).unwrap();
  let expected:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_WIND_TEST_RESULT").expect("explicit Python reference required")).unwrap()).unwrap();
  let interpreter=PathBuf::from(std::env::var("YHC_WIND_PYTHON_DIR").expect("original verified interpreter directory required"));
  let temp=tempfile::tempdir().unwrap();let resources=temp.path().join("resources");let runtime=resources.join("load-runtime");fs::create_dir_all(&runtime).unwrap();
  for entry in fs::read_dir(interpreter).unwrap(){let entry=entry.unwrap();if entry.file_type().unwrap().is_file(){fs::copy(entry.path(),runtime.join(entry.file_name())).unwrap();}}
  let engine=PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("load-engine");let target=resources.join("load-engine/yhc_load");fs::create_dir_all(&target).unwrap();
  for name in ["__init__.py","__main__.py","allocation.py","calendar.py","core.py","monthly.py","tou.py"]{fs::copy(engine.join("yhc_load").join(name),target.join(name)).unwrap();}
  for(name,members,method)in [("wind",&MEMBERS[..],METHOD),("pv",&PV_MEMBERS[..],"NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1")]{
   let dir=target.join(format!("yhc_{name}"));fs::create_dir(&dir).unwrap();let mut files=vec![];
   for member in members{let bytes=fs::read(engine.join(format!("yhc_{name}")).join(member)).unwrap();fs::write(dir.join(member),&bytes).unwrap();files.push(json!({"name":member,"sizeBytes":bytes.len(),"sha256":crate::portable::digest(&bytes)}));}
   let dir=runtime.join(format!("{name}-runtime"));fs::create_dir(&dir).unwrap();fs::write(dir.join("manifest.json"),serde_json::to_vec(&json!({"schemaVersion":1,"module":format!("yhc_load.yhc_{name}"),"methodVersion":method,"files":files})).unwrap()).unwrap();
  }
  let actual=tauri::async_runtime::block_on(compute(temp.path().into(),request.clone())).unwrap();assert_eq!(actual,expected);
  let cases:Value=serde_json::from_slice(&fs::read(std::env::var("YHC_WIND_POINT_CASES").expect("actual published 1/2-point fixtures required")).unwrap()).unwrap();
  for row in cases.as_array().unwrap(){
   let input:Value=serde_json::from_slice(&fs::read(row["request"].as_str().unwrap()).unwrap()).unwrap();
   let expected:Value=serde_json::from_slice(&fs::read(row["result"].as_str().unwrap()).unwrap()).unwrap();
   let actual=tauri::async_runtime::block_on(compute(temp.path().into(),input)).unwrap();
   for key in ["singleTurbineKwh","missingFlags","coverage","timestamps","tiers"]{
    for (i,(a,e)) in actual[key].as_array().unwrap().iter().zip(expected[key].as_array().unwrap()).enumerate(){assert_eq!(a,e,"{} {key}[{i}]",row["code"]);}
   }
   for key in ["schemaVersion","operation","methodVersion","tierMethodVersion","period","loadAlgorithmVersion"]{assert_eq!(actual[key],expected[key],"{key}");}
   assert_eq!(actual["timestamps"].as_array().unwrap().len(),8760);
   assert_eq!(actual["missingFlags"].as_array().unwrap().iter().filter(|v|v.as_bool()==Some(true)).count() as u64,row["missingHours"].as_u64().unwrap());
   assert_eq!(row["sourceHashBefore"],row["sourceHashAfter"]);
  }
  // Shared serde_json feature regression: execute current protected PV and
  // StorageBudget consumers with the same original interpreter, not old UI
  // fixture expectations and not a second professional implementation.
  if let Ok(file)=std::env::var("YHC_WIND_SHARED_MODEL_CASES"){
   let storage_members=["__init__.py","__main__.py","contract.py","numeric.py","opportunity.py","dispatch.py","tiers.py","highs.py","estimate.py","window_budget.py"];
   let dir=target.join("yhc_storage");fs::create_dir(&dir).unwrap();let mut files=vec![];
   for name in storage_members{let bytes=fs::read(engine.join("yhc_storage").join(name)).unwrap();fs::write(dir.join(name),&bytes).unwrap();files.push(json!({"name":name,"sizeBytes":bytes.len(),"sha256":crate::portable::digest(&bytes)}));}
   let manifest=runtime.join("storage-budget-runtime");fs::create_dir(&manifest).unwrap();fs::write(manifest.join("manifest.json"),serde_json::to_vec(&json!({"schemaVersion":1,"module":"yhc_load.yhc_storage","methodVersion":"REGIONAL_WINDOW_BUDGET_V2","files":files})).unwrap()).unwrap();
   let shared:Value=serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
   for row in shared.as_array().unwrap(){let input=row["request"].clone();let expected=row["result"].clone();
    let actual=if row["model"]=="PV"{tauri::async_runtime::block_on(crate::pv_runtime::compute(temp.path().into(),input)).unwrap()}else{tauri::async_runtime::block_on(crate::storage_runtime::compute_estimate(temp.path().into(),input)).unwrap()};
    assert_eq!(actual,expected,"current shared JSON consumer {}",row["model"]);
   }
  }
  fs::write(target.join("yhc_pv/tiers.py"),"raise RuntimeError('must not execute')").unwrap();
  assert_eq!(tauri::async_runtime::block_on(compute(temp.path().into(),request)),Err("WIND_RUNTIME_IDENTITY_INVALID".into()));
 }
}
