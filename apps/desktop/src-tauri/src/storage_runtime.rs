//! Fixed Storage professional identity and read-only execution.
use serde_json::Value;
use std::{collections::HashSet,fs,path::{Path,PathBuf},time::Duration};
const METHOD:&str="DAILY_PRICE_PREPLAN_V1";
const FILES:[&str;7]=["__init__.py","__main__.py","contract.py","numeric.py","opportunity.py","dispatch.py","tiers.py"];
fn fields(value:&Value,names:&[&str])->bool{
    value.as_object().is_some_and(|row|row.len()==names.len()&&names.iter().all(|name|row.contains_key(*name)))
}

#[cfg(test)]
mod estimate_tests {
    use super::*;
    use serde_json::json;
    const MEMBERS:[&str;10]=["__init__.py","__main__.py","contract.py","numeric.py","opportunity.py","dispatch.py","tiers.py","highs.py","estimate.py","window_budget.py"];
    fn hashes()->Value{json!(MEMBERS.into_iter().map(|name|(name,"a".repeat(64))).collect::<std::collections::BTreeMap<_,_>>())}
    fn request()->Value{json!({"operation":"STORAGE_WINDOW_BUDGET_ESTIMATE","loadAlgorithmVersion":"5.0.0",
        "period":{"start":"2025-01-01","endExclusive":"2026-01-01"},"physics":{"initialSoc":"0.05"},"product":{"ratedEnergyKwh":"100"}})}
    fn reference(input:&Value)->Value{
        let fractions=[("0","1"),("-1","10"),("-1","5"),("-3","10"),("-2","5"),("-1","2"),("-3","5")];
        json!({"schemaVersion":1,"operation":"STORAGE_WINDOW_BUDGET_ESTIMATE","methodVersion":"REGIONAL_WINDOW_BUDGET_V2",
            "period":input["period"],"loadAlgorithmVersion":"5.0.0","unitEnergy":"kWh","unitCount":"unit","unitCycles":"cycles/day",
            "inputSha256":crate::portable::digest(&serde_json::to_vec(input).unwrap()),"runtimeSourceSha256":hashes(),
            "initialSoc":"0.05","initialInventoryUsed":false,"groupCount":0,"effectiveDays":365,"maximumDailyCycles":"0.0000",
            "maximumDailyCyclesExact":{"numerator":"0","denominator":"1"},"tiers":(0..7).map(|i|json!({
                "tierIndex":i,"cycleTarget":if i==0{"0.0".into()}else{format!("-0.{i}")},
                "cycleTargetExact":{"numerator":fractions[i].0,"denominator":fractions[i].1},"status":"NOT_APPLICABLE",
                "capacityExact":null,"countExact":null,"capacityKwh":null,"equivalentCount":null,"platformInterval":null})).collect::<Vec<_>>()})
    }
    #[test]
    fn rounded_budget_targets_are_bound_to_pairs_but_raw_maximum_is_unchanged(){
        let input=request();let mut value=reference(&input);
        value["groupCount"]=json!(702);value["maximumDailyCycles"]=json!("1.9233");value["maximumDailyCyclesExact"]=json!({"numerator":"702","denominator":"365"});
        let fractions=[("19","10"),("9","5"),("17","10"),("8","5"),("3","2"),("7","5"),("13","10")];
        let texts=["1.9","1.8","1.7","1.6","1.5","1.4","1.3"];
        for i in 0..7{value["tiers"][i]["cycleTarget"]=json!(texts[i]);value["tiers"][i]["cycleTargetExact"]=json!({"numerator":fractions[i].0,"denominator":fractions[i].1});value["tiers"][i]["status"]=json!("UNREACHABLE");}
        assert_eq!(validate_budget_response(value.clone(),&input,&hashes()).unwrap(),value);
        let mut old=value.clone();old["methodVersion"]=json!("REGIONAL_WINDOW_BUDGET_V1");assert!(validate_budget_response(old,&input,&hashes()).is_err());
        value["tiers"][0]["cycleTargetExact"]=json!({"numerator":"702","denominator":"365"});value["tiers"][0]["cycleTarget"]=json!("1.9233");assert!(validate_budget_response(value,&input,&hashes()).is_err());
    }
    #[test]
    fn new_budget_response_is_precisely_bound_to_input_and_ten_source_hashes(){
        let input=request();let value=reference(&input);
        assert_eq!(validate_budget_response(value.clone(),&input,&hashes()).unwrap(),value);
        for change in 0..7{
            let mut bad=value.clone();match change{
                0=>bad["inputSha256"]=json!("b".repeat(64)),
                1=>bad["tiers"][0]["capacityKwh"]=json!("1.00"),
                2=>bad["tiers"][1]["cycleTargetExact"]["numerator"]=json!("1"),
                3=>bad["initialInventoryUsed"]=json!(true),
                4=>bad["runtimeSourceSha256"]["estimate.py"]=json!("b".repeat(64)),
                5=>bad["effectiveDays"]=json!(366),
                _=>bad["tiers"][1]["status"]=json!("UNREACHABLE"),
            }
            assert_eq!(validate_budget_response(bad,&input,&hashes()),Err("STORAGE_ESTIMATE_RESPONSE_INVALID".into()));
        }
    }
    #[test]
    fn new_budget_source_closure_rejects_old_method_duplicate_path_and_tamper(){
        let root=tempfile::Builder::new().prefix("storage-budget-closure-").tempdir().unwrap();
        let entries=MEMBERS.iter().map(|name|{fs::write(root.path().join(name),b"TEST").unwrap();
            json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")})}).collect::<Vec<_>>();
        let value=json!({"schemaVersion":1,"module":"yhc_load.yhc_storage","methodVersion":"REGIONAL_WINDOW_BUDGET_V2","files":entries});
        assert!(validate_budget_files(root.path(),&value).is_ok());
        for change in 0..4{let mut bad=value.clone();match change{
            0=>bad["methodVersion"]=json!("DAILY_PRICE_PREPLAN_V1"),
            1=>bad["files"][1]=bad["files"][0].clone(),
            2=>bad["files"][0]["name"]=json!("../other.py"),
            _=>{bad["files"].as_array_mut().unwrap().pop();},
        }assert!(validate_budget_files(root.path(),&bad).is_err());}
        fs::write(root.path().join("estimate.py"),b"TESX").unwrap();assert!(validate_budget_files(root.path(),&value).is_err());
    }
    #[test]
    fn actual_fixed_budget_worker_uses_original_interpreter_and_owned_source_without_database(){
        let root=PathBuf::from(std::env::var("YHC_STORAGE_ESTIMATE_RESOURCE_DIR").expect("explicit owned fixture required"));
        let input_root=std::env::var("YHC_STORAGE_ESTIMATE_INPUT_DIR").map(PathBuf::from).unwrap_or_else(|_|root.clone());
        let input:Value=serde_json::from_slice(&fs::read(input_root.join("input.json")).unwrap()).unwrap();
        let expected:Value=serde_json::from_slice(&fs::read(input_root.join("expected.json")).unwrap()).unwrap();
        let start=std::time::Instant::now();
        let got=tauri::async_runtime::block_on(compute_estimate(root,input)).unwrap();
        assert_eq!(got,expected);assert_eq!(got["tiers"].as_array().unwrap().len(),7);
        eprintln!("Native budget adapter same-input elapsed_ms={}",start.elapsed().as_millis());
    }
}
fn decimal(value:&Value,places:usize,signed:bool)->bool{
    value.as_str().is_some_and(|text|{
        let text=if signed{text.strip_prefix('-').unwrap_or(text)}else{text};
        let parts=text.split('.').collect::<Vec<_>>();
        parts.len()<=2&&!parts[0].is_empty()&&parts[0].len()<=64
            &&(parts[0]=="0"||!parts[0].starts_with('0'))&&parts[0].bytes().all(|b|b.is_ascii_digit())
            &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=places&&parts[1].bytes().all(|b|b.is_ascii_digit()))
    })
}
fn validate_response(value:Value,request:&Value)->Result<Value,String>{
    let invalid=||"STORAGE_RESPONSE_INVALID".to_owned();
    let budget=request["numeric"]["maxCandidateEvaluations"].as_u64().ok_or_else(invalid)?;
    if !fields(&value,&["schemaVersion","operation","methodVersion","period","loadAlgorithmVersion",
        "candidateCount","maximumDailyCycles","resultSha256","tiers"])
        ||value["schemaVersion"]!=1||value["operation"]!="STORAGE_SCENE_PREVIEW"||value["methodVersion"]!=METHOD
        ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
        ||!fields(&value["period"],&["start","endExclusive"])||value["period"]!=request["opportunity"]["period"]
        ||value["candidateCount"].as_u64().is_none_or(|n|n==0||n>budget)
        ||!decimal(&value["maximumDailyCycles"],4,false)
        ||value["resultSha256"].as_str().is_none_or(|hash|!crate::portable::valid_hash(hash))
        ||value["tiers"].as_array().is_none_or(|rows|rows.len()!=7){return Err(invalid());}
    for (i,row) in value["tiers"].as_array().unwrap().iter().enumerate(){
        if !fields(row,&["tierIndex","cycleTarget","status","capacityKwh","chargePowerKw","dischargePowerKw",
            "dailyCycles","batteryDischargeKwh","remainingBatteryKwh","inventoryChangeKwh","netPriceValueCny",
            "equivalentCount","integerConfigurations"])
            ||row["tierIndex"].as_u64()!=Some(i as u64)||!decimal(&row["cycleTarget"],4,true)
            ||row["integerConfigurations"].as_array().is_none_or(|rows|rows.len()>2){return Err(invalid());}
        let status=row["status"].as_str().ok_or_else(invalid)?;
        if matches!(status,"NOT_APPLICABLE"|"TARGET_NOT_REACHABLE"|"TARGET_NOT_BRACKETED"){
            if ["capacityKwh","chargePowerKw","dischargePowerKw","dailyCycles","batteryDischargeKwh",
                "remainingBatteryKwh","inventoryChangeKwh","netPriceValueCny","equivalentCount"].iter().any(|key|!row[key].is_null())
                ||!row["integerConfigurations"].as_array().unwrap().is_empty(){return Err(invalid());}
            continue;
        }
        if status!="SUCCESS"||row["capacityKwh"]=="0"||row["integerConfigurations"].as_array().unwrap().is_empty()
            ||["capacityKwh","batteryDischargeKwh","remainingBatteryKwh"].iter().any(|key|!decimal(&row[key],2,false))
            ||["chargePowerKw","dischargePowerKw","dailyCycles","equivalentCount"].iter().any(|key|!decimal(&row[key],4,false))
            ||["inventoryChangeKwh","netPriceValueCny"].iter().any(|key|!decimal(&row[key],2,true)){return Err(invalid());}
        let mut previous=None;
        for actual in row["integerConfigurations"].as_array().unwrap(){
            if !fields(actual,&["count","capacityKwh","chargePowerKw","dischargePowerKw","status",
                "dailyCycles","batteryDischargeKwh","powerSatisfied","cycleSatisfied"]){return Err(invalid());}
            let count=actual["count"].as_u64().filter(|n|*n<=9_007_199_254_740_991).ok_or_else(invalid)?;
            if previous.is_some_and(|n|count<=n)||!decimal(&actual["capacityKwh"],2,false)
                ||!decimal(&actual["chargePowerKw"],4,false)||!decimal(&actual["dischargePowerKw"],4,false){return Err(invalid());}
            previous=Some(count);
            if count==0{
                if actual["status"]!="NOT_CONFIGURED"||["capacityKwh","chargePowerKw","dischargePowerKw"].iter().any(|key|actual[key]!="0")
                    ||["dailyCycles","batteryDischargeKwh","powerSatisfied","cycleSatisfied"].iter().any(|key|!actual[key].is_null()){return Err(invalid());}
            }else if actual["status"]!="SUCCESS"||actual["capacityKwh"]=="0"||!decimal(&actual["dailyCycles"],4,false)
                ||!decimal(&actual["batteryDischargeKwh"],2,false)||!actual["powerSatisfied"].is_boolean()
                ||!actual["cycleSatisfied"].is_boolean(){return Err(invalid());}
        }
    }
    Ok(value)
}
fn validate_files(root:&Path,manifest:&Value)->Result<(),String>{
    let invalid=||"STORAGE_RUNTIME_IDENTITY_INVALID".to_owned();
    if !fields(manifest,&["schemaVersion","module","methodVersion","files"])||manifest["schemaVersion"]!=1
        ||manifest["module"]!="yhc_load.yhc_storage"||manifest["methodVersion"]!=METHOD
        ||manifest["files"].as_array().is_none_or(|rows|rows.len()!=7){return Err(invalid());}
    crate::portable::no_link_chain(root).map_err(|_|invalid())?;
    let mut seen=HashSet::new();
    for row in manifest["files"].as_array().unwrap(){
        if !fields(row,&["name","sizeBytes","sha256"]){return Err(invalid());}
        let name=row["name"].as_str().ok_or_else(invalid)?;
        let size=row["sizeBytes"].as_u64().filter(|size|*size>0&&*size<=1024*1024).ok_or_else(invalid)?;
        let hash=row["sha256"].as_str().filter(|hash|crate::portable::valid_hash(hash)).ok_or_else(invalid)?;
        if !FILES.contains(&name)||!seen.insert(name){return Err(invalid());}
        let file=root.join(name);crate::portable::no_link_chain(&file).map_err(|_|invalid())?;
        let metadata=crate::portable::no_link(&file).map_err(|_|invalid())?;
        if !metadata.is_file()||metadata.len()!=size{return Err(invalid());}
        let bytes=fs::read(file).map_err(|_|invalid())?;
        if bytes.len() as u64!=size||crate::portable::digest(&bytes)!=hash{return Err(invalid());}
    }
    Ok(())
}
pub(crate) async fn compute(resource_dir:PathBuf,request:Value)->Result<Value,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let manifest_path=crate::portable::runtime_path(&resource_dir,"load-runtime/storage-runtime/manifest.json")?;
        crate::portable::no_link_chain(&manifest_path).map_err(|_|"STORAGE_RUNTIME_IDENTITY_INVALID")?;
        let metadata=crate::portable::no_link(&manifest_path).map_err(|_|"STORAGE_RUNTIME_MISSING")?;
        if !metadata.is_file()||metadata.len()>64*1024{return Err("STORAGE_RUNTIME_IDENTITY_INVALID".into());}
        let manifest:Value=serde_json::from_slice(&fs::read(manifest_path).map_err(|_|"STORAGE_RUNTIME_MISSING")?)
            .map_err(|_|"STORAGE_RUNTIME_IDENTITY_INVALID")?;
        let root=crate::portable::runtime_path(&resource_dir,"load-engine/yhc_load/yhc_storage")?;
        validate_files(&root,&manifest)?;
        let (exe,dir)=crate::load_runtime::locate_runtime(&resource_dir).map_err(|_|"STORAGE_RUNTIME_PYTHON_UNAVAILABLE")?;
        let input=serde_json::to_vec(&request).map_err(|_|"STORAGE_PREVIEW_INPUT_INVALID")?;
        let result=crate::load_runtime::run_storage_input(&exe,&dir,input,Duration::from_secs(60),16*1024*1024)?;
        validate_response(result,&request)
    }).await.map_err(|_|"STORAGE_RUNTIME_TASK_FAILED".to_owned())?
}

const BUDGET_FILES:[&str;10]=["__init__.py","__main__.py","contract.py","numeric.py","opportunity.py","dispatch.py","tiers.py","highs.py","estimate.py","window_budget.py"];
fn validate_budget_files(root:&Path,manifest:&Value)->Result<Value,String>{
    let invalid=||"STORAGE_RUNTIME_IDENTITY_INVALID".to_owned();
    if !fields(manifest,&["schemaVersion","module","methodVersion","files"])||manifest["schemaVersion"]!=1
        ||manifest["module"]!="yhc_load.yhc_storage"||manifest["methodVersion"]!="REGIONAL_WINDOW_BUDGET_V2"
        ||manifest["files"].as_array().is_none_or(|rows|rows.len()!=10){return Err(invalid());}
    crate::portable::no_link_chain(root).map_err(|_|invalid())?;
    let mut seen=HashSet::new();let mut hashes=serde_json::Map::new();
    for row in manifest["files"].as_array().unwrap(){
        if !fields(row,&["name","sizeBytes","sha256"]){return Err(invalid());}
        let name=row["name"].as_str().ok_or_else(invalid)?;
        let size=row["sizeBytes"].as_u64().filter(|size|*size>0&&*size<=1024*1024).ok_or_else(invalid)?;
        let hash=row["sha256"].as_str().filter(|hash|crate::portable::valid_hash(hash)).ok_or_else(invalid)?;
        if !BUDGET_FILES.contains(&name)||!seen.insert(name){return Err(invalid());}
        let file=root.join(name);crate::portable::no_link_chain(&file).map_err(|_|invalid())?;
        let metadata=crate::portable::no_link(&file).map_err(|_|invalid())?;
        if !metadata.is_file()||metadata.len()!=size{return Err(invalid());}
        let bytes=fs::read(file).map_err(|_|invalid())?;
        if bytes.len() as u64!=size||crate::portable::digest(&bytes)!=hash{return Err(invalid());}
        hashes.insert(name.into(),Value::String(hash.into()));
    }
    Ok(Value::Object(hashes))
}
fn budget_fraction(value:&Value,signed:bool)->bool{
    if !fields(value,&["numerator","denominator"]){return false;}
    let canonical=|raw:&Value,allow_signed:bool,positive:bool|raw.as_str().is_some_and(|text|{
        if text.len()>1235||text=="-0"{return false;}
        let body=if allow_signed{text.strip_prefix('-').unwrap_or(text)}else{text};
        !body.is_empty()&&body.len()<=1234&&body.bytes().all(|byte|byte.is_ascii_digit())
            &&(body=="0"||!body.starts_with('0'))&&(!positive||body!="0")
    });
    canonical(&value["numerator"],signed,false)&&canonical(&value["denominator"],false,true)
        &&(value["numerator"]!="0"||value["denominator"]=="1")
}
fn budget_target_fraction(value:&Value,n:i64,d:i64)->bool{
    if !budget_fraction(value,true){return false;}
    let Some(a)=value["numerator"].as_str().and_then(|text|text.parse::<i128>().ok())else{return false;};
    let Some(b)=value["denominator"].as_str().and_then(|text|text.parse::<i128>().ok())else{return false;};
    a.checked_mul(d as i128).zip(b.checked_mul(n as i128)).is_some_and(|(left,right)|left==right)
}
fn budget_cycles_text(n:i64,d:i64,places:u32)->String{
    let factor=10u64.pow(places);let magnitude=n.unsigned_abs()*factor;let denominator=d as u64;let mut units=magnitude/denominator;
    if 2*(magnitude%denominator)>=denominator{units+=1;}
    format!("{}{}.{:0width$}",if n<0&&units>0{"-"}else{""},units/factor,units%factor,width=places as usize)
}
fn validate_budget_response(value:Value,request:&Value,hashes:&Value)->Result<Value,String>{
    let invalid=||"STORAGE_ESTIMATE_RESPONSE_INVALID".to_owned();
    let count=value["groupCount"].as_u64().filter(|count|*count<=4380).ok_or_else(invalid)? as i64;
    let digest=crate::portable::digest(&serde_json::to_vec(request).map_err(|_|invalid())?);
    if !fields(&value,&["schemaVersion","operation","methodVersion","period","loadAlgorithmVersion","unitEnergy","unitCount","unitCycles",
        "inputSha256","runtimeSourceSha256","initialSoc","initialInventoryUsed","groupCount","effectiveDays","maximumDailyCycles","maximumDailyCyclesExact","tiers"])
        ||value["schemaVersion"]!=1||value["operation"]!="STORAGE_WINDOW_BUDGET_ESTIMATE"||value["methodVersion"]!="REGIONAL_WINDOW_BUDGET_V2"
        ||!fields(&value["period"],&["start","endExclusive"])||value["period"]!=request["period"]
        ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
        ||value["unitEnergy"]!="kWh"||value["unitCount"]!="unit"||value["unitCycles"]!="cycles/day"
        ||value["inputSha256"]!=digest||value["runtimeSourceSha256"]!=*hashes
        ||value["initialSoc"]!=request["physics"]["initialSoc"]||value["initialInventoryUsed"]!=false||value["effectiveDays"]!=365
        ||!budget_target_fraction(&value["maximumDailyCyclesExact"],count,365)
        ||value["maximumDailyCycles"]!=budget_cycles_text(count,365,4)
        ||value["tiers"].as_array().is_none_or(|rows|rows.len()!=7){return Err(invalid());}
    for (index,row) in value["tiers"].as_array().unwrap().iter().enumerate(){
        let target=(count*20+365)/730-index as i64;
        if !fields(row,&["tierIndex","cycleTarget","cycleTargetExact","status","capacityExact","countExact","capacityKwh","equivalentCount","platformInterval"])
            ||row["tierIndex"].as_u64()!=Some(index as u64)||!budget_target_fraction(&row["cycleTargetExact"],target,10)
            ||row["cycleTarget"]!=budget_cycles_text(target,10,1){return Err(invalid());}
        match row["status"].as_str(){
            Some("NOT_APPLICABLE")|Some("UNREACHABLE")=>{
                if (row["status"]=="NOT_APPLICABLE")!=(target<=0)
                    ||["capacityExact","countExact","capacityKwh","equivalentCount","platformInterval"].iter().any(|key|!row[key].is_null()){return Err(invalid());}
            },
            Some("REACHABLE")=>{
                if target<=0||!budget_fraction(&row["capacityExact"],false)||row["capacityExact"]["numerator"]=="0"
                    ||!budget_fraction(&row["countExact"],false)||row["countExact"]["numerator"]=="0"
                    ||!decimal(&row["capacityKwh"],2,false)||!decimal(&row["equivalentCount"],2,false){return Err(invalid());}
                let interval=&row["platformInterval"];
                if !interval.is_null()&&(!fields(interval,&["lower","upper","lowerInclusive","upperInclusive"])
                    ||!budget_fraction(&interval["lower"],false)||!budget_fraction(&interval["upper"],false)
                    ||interval["upper"]!=row["capacityExact"]||interval["upperInclusive"]!=true
                    ||interval["lowerInclusive"]!=(interval["lower"]["numerator"]!="0")){return Err(invalid());}
            },_=>return Err(invalid()),
        }
    }
    Ok(value)
}
pub(crate) async fn compute_estimate(resource_dir:PathBuf,request:Value)->Result<Value,String>{
    if request["operation"]!="STORAGE_WINDOW_BUDGET_ESTIMATE"{return Err("STORAGE_ESTIMATE_INPUT_INVALID".into());}
    tauri::async_runtime::spawn_blocking(move||{
        let path=crate::portable::runtime_path(&resource_dir,"load-runtime/storage-budget-runtime/manifest.json")?;
        crate::portable::no_link_chain(&path).map_err(|_|"STORAGE_RUNTIME_IDENTITY_INVALID")?;
        let metadata=crate::portable::no_link(&path).map_err(|_|"STORAGE_RUNTIME_MISSING")?;
        if !metadata.is_file()||metadata.len()>64*1024{return Err("STORAGE_RUNTIME_IDENTITY_INVALID".into());}
        let manifest:Value=serde_json::from_slice(&fs::read(path).map_err(|_|"STORAGE_RUNTIME_MISSING")?).map_err(|_|"STORAGE_RUNTIME_IDENTITY_INVALID")?;
        let root=crate::portable::runtime_path(&resource_dir,"load-engine/yhc_load/yhc_storage")?;
        let hashes=validate_budget_files(&root,&manifest)?;
        let (exe,dir)=crate::load_runtime::locate_runtime(&resource_dir).map_err(|_|"STORAGE_RUNTIME_PYTHON_UNAVAILABLE")?;
        let input=serde_json::to_vec(&request).map_err(|_|"STORAGE_ESTIMATE_INPUT_INVALID")?;
        let value=crate::load_runtime::run_storage_input(&exe,&dir,input,Duration::from_secs(60),16*1024*1024)?;
        validate_budget_response(value,&request,&hashes)
    }).await.map_err(|_|"STORAGE_RUNTIME_TASK_FAILED".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json,Value};

    #[test]
    fn actual_fixed_storage_subprocess_returns_deterministic_seven_tiers_without_partial_failure(){
        let root=std::path::PathBuf::from(std::env::var("YHC_STORAGE_RUNTIME_RESOURCE_DIR")
            .expect("explicit owned Storage resource fixture required"));
        let request_path=std::env::var("YHC_STORAGE_RUNTIME_TEST_REQUEST")
            .expect("explicit TEST request required; not a production default");
        let request:Value=serde_json::from_slice(&std::fs::read(request_path).unwrap()).unwrap();
        let first=tauri::async_runtime::block_on(compute(root.clone(),request.clone())).unwrap();
        let second=tauri::async_runtime::block_on(compute(root.clone(),request.clone())).unwrap();
        assert_eq!(first,second);assert_eq!(first["candidateCount"],3);
        assert_eq!(first["tiers"].as_array().unwrap().len(),7);
        assert_eq!(first["tiers"][0]["capacityKwh"],"20");
        assert_eq!(first["tiers"][2]["capacityKwh"],"30");
        assert_eq!(first["tiers"][0]["integerConfigurations"][1]["dailyCycles"],"0.18");
        assert_eq!(first["tiers"][0]["integerConfigurations"][1]["cycleSatisfied"],false);
        let mut rejected=request.clone();rejected["minimumSpread"]=Value::Null;
        assert_eq!(tauri::async_runtime::block_on(compute(root,rejected)),Err("GRID_SPREAD_POLICY_MISSING".into()));
    }

    #[test]
    fn actual_fixed_storage_subprocess_keeps_unrepresentable_count_failure_without_partial_output(){
        let root=PathBuf::from(std::env::var("YHC_STORAGE_RUNTIME_RESOURCE_DIR").expect("explicit owned fixture required"));
        let request_path=std::env::var("YHC_STORAGE_RUNTIME_COUNT_REQUEST").expect("explicit oversized TEST request required");
        let request:Value=serde_json::from_slice(&fs::read(request_path).unwrap()).unwrap();
        assert_eq!(tauri::async_runtime::block_on(compute(root,request)),
            Err("STORAGE_INTEGER_CONFIGURATION_RESOURCE_LIMIT".into()));
    }

    fn reference()->Value {
        json!({"schemaVersion":1,"operation":"STORAGE_SCENE_PREVIEW","methodVersion":"DAILY_PRICE_PREPLAN_V1",
            "period":{"start":"2025-10-01","endExclusive":"2026-10-01"},"loadAlgorithmVersion":"5.0.0",
            "candidateCount":3,"maximumDailyCycles":"0.8","resultSha256":"a".repeat(64),
            "tiers":(0..7).map(|i|json!({"tierIndex":i,"cycleTarget":(["0.8","0.7","0.6","0.5","0.4","0.3","0.2"][i]),
                "status":"SUCCESS","capacityKwh":"20","chargePowerKw":"20","dischargePowerKw":"20",
                "dailyCycles":"0.8","batteryDischargeKwh":"5840","remainingBatteryKwh":"0","inventoryChangeKwh":"0",
                "netPriceValueCny":"-1.2","equivalentCount":"0.2","integerConfigurations":[
                    {"count":0,"capacityKwh":"0","chargePowerKw":"0","dischargePowerKw":"0","status":"NOT_CONFIGURED",
                     "dailyCycles":null,"batteryDischargeKwh":null,"powerSatisfied":null,"cycleSatisfied":null},
                    {"count":1,"capacityKwh":"100","chargePowerKw":"100","dischargePowerKw":"100","status":"SUCCESS",
                     "dailyCycles":"0.18","batteryDischargeKwh":"6570","powerSatisfied":true,"cycleSatisfied":false}]})).collect::<Vec<_>>()})
    }
    #[test]
    fn complete_storage_response_preserves_real_zero_negative_value_and_unqualified_integer_result(){
        let expected=reference();let request=json!({"loadAlgorithmVersion":"5.0.0","opportunity":{"period":expected["period"]},
            "numeric":{"maxCandidateEvaluations":10}});
        assert_eq!(validate_response(expected.clone(),&request).unwrap(),expected);
        for change in 0..8{
            let mut bad=expected.clone();match change{
                0=>bad["period"]["start"]=json!("2024-10-01"),
                1=>bad["methodVersion"]=json!("TEST-OLD"),
                2=>{bad["tiers"].as_array_mut().unwrap().pop();},
                3=>bad["tiers"][0]["tierIndex"]=json!(2),
                4=>bad["tiers"][0]["integerConfigurations"][0]["count"]=json!(-1),
                5=>bad["tiers"][0]["dailyCycles"]=json!("NaN"),
                6=>bad["candidateCount"]=json!(11),
                _=>bad["loadAlgorithmVersion"]=json!("TEST-OLD"),
            }assert_eq!(validate_response(bad,&request),Err("STORAGE_RESPONSE_INVALID".into()));
        }
    }
    #[test]
    fn unbracketed_storage_target_has_no_fabricated_capacity_or_configuration(){
        let mut value=reference();let request=json!({"loadAlgorithmVersion":"5.0.0",
            "opportunity":{"period":value["period"]},"numeric":{"maxCandidateEvaluations":10}});
        value["tiers"][0]["status"]=json!("TARGET_NOT_BRACKETED");
        for key in ["capacityKwh","chargePowerKw","dischargePowerKw","dailyCycles","batteryDischargeKwh",
            "remainingBatteryKwh","inventoryChangeKwh","netPriceValueCny","equivalentCount"]{
            value["tiers"][0][key]=Value::Null;
        }
        value["tiers"][0]["integerConfigurations"]=json!([]);
        assert_eq!(validate_response(value.clone(),&request).unwrap(),value);
        value["tiers"][0]["capacityKwh"]=json!("20");
        assert_eq!(validate_response(value,&request),Err("STORAGE_RESPONSE_INVALID".into()));
    }
    #[test]
    fn verifies_only_the_seven_storage_members_and_rejects_tamper_or_external_module(){
        let root=tempfile::Builder::new().prefix("yhc-storage-identity-").tempdir().unwrap();
        let files=["__init__.py","__main__.py","contract.py","numeric.py","opportunity.py","dispatch.py","tiers.py"];
        let entries=files.iter().map(|name|{
            std::fs::write(root.path().join(name),b"TEST").unwrap();
            json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")})
        }).collect::<Vec<_>>();
        let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_storage","methodVersion":"DAILY_PRICE_PREPLAN_V1","files":entries});
        assert!(validate_files(root.path(),&manifest).is_ok());
        for change in 0..6 {
            let mut bad=manifest.clone();match change{
                0=>bad["module"]=json!("other_module"),
                1=>bad["files"][0]["name"]=json!("../private.py"),
                2=>bad["files"][1]=bad["files"][0].clone(),
                3=>{bad["files"].as_array_mut().unwrap().pop();},
                4=>bad["files"][0]["name"]=json!("highs.py"),
                _=>bad["issuer"]=json!("TEST-UNAUTHORIZED"),
            }assert_eq!(validate_files(root.path(),&bad),Err("STORAGE_RUNTIME_IDENTITY_INVALID".into()));
        }
        std::fs::write(root.path().join("dispatch.py"),b"TESX").unwrap();
        assert_eq!(validate_files(root.path(),&manifest),Err("STORAGE_RUNTIME_IDENTITY_INVALID".into()));
    }
}
