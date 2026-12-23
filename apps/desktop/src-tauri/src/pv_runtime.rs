//! Fixed PV professional identity and read-only execution; no catalog/DB access.
use serde_json::Value;
use std::{collections::HashSet,fs,path::{Path,PathBuf},time::Duration};

const METHOD:&str="NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1";
const FILES:[&str;6]=["__init__.py","__main__.py","contract.py","core.py","solar.py","tiers.py"];
const KINDS:[&str;7]=["CONSUMPTION_90","CONSUMPTION_80","CONSUMPTION_70","CONSUMPTION_60","CONSUMPTION_50","TRANSFORMER","AREA"];

fn fields(value:&Value,names:&[&str])->bool{
    value.as_object().is_some_and(|row|row.len()==names.len()&&names.iter().all(|name|row.contains_key(*name)))
}
fn decimal(value:&Value,places:usize)->bool{
    value.as_str().is_some_and(|text|{
        let parts=text.split('.').collect::<Vec<_>>();
        parts.len()<=2&&!parts[0].is_empty()&&parts[0].len()<=64
            &&(parts[0]=="0"||!parts[0].starts_with('0'))&&parts[0].bytes().all(|b|b.is_ascii_digit())
            &&(parts.len()==1||!parts[1].is_empty()&&parts[1].len()<=places&&parts[1].bytes().all(|b|b.is_ascii_digit()))
    })
}
fn ratio(value:&Value)->bool{
    if !decimal(value,4){return false;}
    let text=value.as_str().unwrap();let mut parts=text.split('.');let whole=parts.next().unwrap();
    let fraction=parts.next().unwrap_or("");
    whole=="0"||whole=="1"&&fraction.bytes().all(|b|b==b'0')
}
fn validate_response(value:Value,request:&Value)->Result<Value,String>{
    let invalid=||"PV_RESPONSE_INVALID".to_owned();
    if request["operation"]=="PV_FIRST_YEAR_GENERATION" {
        if !fields(&value,&["schemaVersion","operation","methodVersion","period","loadAlgorithmVersion","timestamps",
            "installedCapacityKw","generationKwh","annualFirstYearGenerationKwh"])
            ||value["schemaVersion"]!=1||value["operation"]!="PV_FIRST_YEAR_GENERATION"||value["methodVersion"]!=METHOD
            ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
            ||!fields(&value["period"],&["start","endExclusive"])||value["period"]!=request["period"]
            ||value["timestamps"].as_array().is_none_or(|rows|rows.len()!=8760)||value["timestamps"]!=request["timestamps"]
            ||!decimal(&value["installedCapacityKw"],24)||value["installedCapacityKw"]=="0"
            ||value["installedCapacityKw"]!=request["installedCapacityKw"]
            ||!decimal(&value["annualFirstYearGenerationKwh"],2)
            ||value["generationKwh"].as_array().is_none_or(|rows|rows.len()!=8760||rows.iter().any(|v|!decimal(v,2))) {
            return Err(invalid());
        }
        return Ok(value);
    }
    // Dedicated tier branch, after the unchanged formal generation return.
    if request["operation"]=="PV_SCENE_PREVIEW" {return validate_tier_response(value,request);}
    if !fields(&value,&["schemaVersion","operation","methodVersion","period","loadAlgorithmVersion","tiers"])
        ||value["schemaVersion"]!=1||value["operation"]!="PV_SCENE_PREVIEW"||value["methodVersion"]!=METHOD
        ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
        ||!fields(&value["period"],&["start","endExclusive"])||value["period"]!=request["period"]
        ||value["tiers"].as_array().is_none_or(|rows|rows.len()!=7){return Err(invalid());}
    for (i,row) in value["tiers"].as_array().unwrap().iter().enumerate(){
        let status=row["status"].as_str().ok_or_else(invalid)?;
        if !fields(row,&["kind","status","consumptionTarget","capacityKw","moduleCount","installedCapacityKw","actualConsumptionRatio"])
            ||row["kind"]!=KINDS[i]||!matches!(status,"SUCCESS"|"SIMULATION_LIMIT_REACHED"|"NO_MODULE_FITS"|"TARGET_NOT_REACHABLE"|"GENERATION_RESOURCE_EMPTY")
            ||status=="SIMULATION_LIMIT_REACHED"&&i>=5
            ||if i<5{row["consumptionTarget"]!=["0.9","0.8","0.7","0.6","0.5"][i]}else{!row["consumptionTarget"].is_null()}
            ||!row["actualConsumptionRatio"].is_null()&&!ratio(&row["actualConsumptionRatio"]){return Err(invalid());}
        if matches!(status,"TARGET_NOT_REACHABLE"|"GENERATION_RESOURCE_EMPTY"){
            if i>=5||["capacityKw","moduleCount","installedCapacityKw","actualConsumptionRatio"].iter().any(|k|!row[k].is_null()){return Err(invalid());}
        }else{
            let count=row["moduleCount"].as_u64().filter(|n|*n<=9_007_199_254_740_991).ok_or_else(invalid)?;
            if !decimal(&row["capacityKw"],2)||!decimal(&row["installedCapacityKw"],2)
                ||matches!(status,"SUCCESS"|"SIMULATION_LIMIT_REACHED")&&count==0
                ||status=="NO_MODULE_FITS"&&(count!=0||row["installedCapacityKw"]!="0"||!row["actualConsumptionRatio"].is_null()){return Err(invalid());}
        }
    }
    Ok(value)
}
fn validate_tier_response(value:Value,request:&Value)->Result<Value,String>{
    let invalid=||"PV_RESPONSE_INVALID".to_owned();
    if request["operation"]!="PV_SCENE_PREVIEW"
        ||!fields(&value,&["schemaVersion","operation","methodVersion","period","loadAlgorithmVersion","tiers",
            "tierMethodVersion","totalEfficiencyRatio","timestamps","loadKwh"])
        ||value["schemaVersion"]!=1||value["operation"]!="PV_SCENE_PREVIEW"||value["methodVersion"]!=METHOD
        ||value["tierMethodVersion"]!="PV_TOTAL_EFFICIENCY_TIERS_V1"
        ||value["totalEfficiencyRatio"]!=request["equipment"]["totalEfficiencyRatio"]||!decimal(&value["totalEfficiencyRatio"],24)
        ||value["period"]!=request["period"]||!fields(&value["period"],&["start","endExclusive"])
        ||value["loadAlgorithmVersion"]!="5.0.0"||value["loadAlgorithmVersion"]!=request["loadAlgorithmVersion"]
        ||value["timestamps"]!=request["timestamps"]||value["timestamps"].as_array().is_none_or(|a|a.len()!=8760)
        ||value["loadKwh"]!=request["loadKwh"]||value["loadKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!decimal(v,24)))
        ||value["tiers"].as_array().is_none_or(|a|a.len()!=7){return Err(invalid());}
    for(i,row) in value["tiers"].as_array().unwrap().iter().enumerate(){
        let status=row["status"].as_str().ok_or_else(invalid)?;
        if !fields(row,&["kind","status","consumptionTarget","capacityKw","moduleCount","installedCapacityKw",
                "actualConsumptionRatio","requiredAreaM2","fitsAvailableArea","generationKwh"])
            ||row["kind"]!=KINDS[i]
            ||!matches!(status,"SUCCESS"|"AREA_LIMIT_REACHED"|"SIMULATION_LIMIT_REACHED"|"NO_MODULE_FITS"|"TARGET_NOT_REACHABLE"|"GENERATION_RESOURCE_EMPTY")
            ||matches!(status,"AREA_LIMIT_REACHED"|"SIMULATION_LIMIT_REACHED")&&i>=5
            ||if i<5{row["consumptionTarget"]!=["0.9","0.8","0.7","0.6","0.5"][i]}else{!row["consumptionTarget"].is_null()}
            ||!row["actualConsumptionRatio"].is_null()&&!ratio(&row["actualConsumptionRatio"]){return Err(invalid());}
        if matches!(status,"TARGET_NOT_REACHABLE"|"GENERATION_RESOURCE_EMPTY"){
            if i>=5||["capacityKw","moduleCount","installedCapacityKw","actualConsumptionRatio","requiredAreaM2",
                "fitsAvailableArea","generationKwh"].iter().any(|k|!row[k].is_null()){return Err(invalid());}
        }else{
            let count=row["moduleCount"].as_u64().filter(|n|*n<=9_007_199_254_740_991).ok_or_else(invalid)?;
            if !decimal(&row["capacityKw"],2)||!decimal(&row["installedCapacityKw"],2)||!decimal(&row["requiredAreaM2"],2)
                ||row["fitsAvailableArea"].as_bool().is_none()||status=="AREA_LIMIT_REACHED"&&row["fitsAvailableArea"]!=true
                ||matches!(status,"SUCCESS"|"AREA_LIMIT_REACHED"|"SIMULATION_LIMIT_REACHED")&&count==0
                ||status=="NO_MODULE_FITS"&&(count!=0||row["installedCapacityKw"]!="0"||!row["actualConsumptionRatio"].is_null())
                ||row["generationKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!decimal(v,2))){return Err(invalid());}
        }
    }
    Ok(value)
}
fn validate_files(root:&Path,manifest:&Value)->Result<(),String>{
    let invalid=||"PV_RUNTIME_IDENTITY_INVALID".to_owned();
    if !fields(manifest,&["schemaVersion","module","methodVersion","files"])||manifest["schemaVersion"]!=1
        ||manifest["module"]!="yhc_load.yhc_pv"||manifest["methodVersion"]!=METHOD
        ||manifest["files"].as_array().is_none_or(|rows|rows.len()!=6){return Err(invalid());}
    crate::portable::no_link_chain(root).map_err(|_|invalid())?;
    let mut seen=HashSet::new();
    for row in manifest["files"].as_array().unwrap(){
        if !fields(row,&["name","sizeBytes","sha256"]){return Err(invalid());}
        let name=row["name"].as_str().ok_or_else(invalid)?;
        let size=row["sizeBytes"].as_u64().filter(|size|*size>0&&*size<=1024*1024).ok_or_else(invalid)?;
        let hash=row["sha256"].as_str().filter(|hash|crate::portable::valid_hash(hash)).ok_or_else(invalid)?;
        if !FILES.contains(&name)||!seen.insert(name){return Err(invalid());}
        let file=root.join(name);
        crate::portable::no_link_chain(&file).map_err(|_|invalid())?;
        let metadata=crate::portable::no_link(&file).map_err(|_|invalid())?;
        if !metadata.is_file()||metadata.len()!=size{return Err(invalid());}
        let bytes=fs::read(file).map_err(|_|invalid())?;
        if bytes.len() as u64!=size||crate::portable::digest(&bytes)!=hash{return Err(invalid());}
    }
    Ok(())
}
pub(crate) async fn compute(resource_dir:PathBuf,request:Value)->Result<Value,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let manifest_path=crate::portable::runtime_path(&resource_dir,"load-runtime/pv-runtime/manifest.json")?;
        crate::portable::no_link_chain(&manifest_path).map_err(|_|"PV_RUNTIME_IDENTITY_INVALID")?;
        let metadata=crate::portable::no_link(&manifest_path).map_err(|_|"PV_RUNTIME_MISSING")?;
        if !metadata.is_file()||metadata.len()>64*1024{return Err("PV_RUNTIME_IDENTITY_INVALID".into());}
        let manifest:Value=serde_json::from_slice(&fs::read(manifest_path).map_err(|_|"PV_RUNTIME_MISSING")?)
            .map_err(|_|"PV_RUNTIME_IDENTITY_INVALID")?;
        let root=crate::portable::runtime_path(&resource_dir,"load-engine/yhc_load/yhc_pv")?;
        validate_files(&root,&manifest)?;
        let (exe,dir)=crate::load_runtime::locate_runtime(&resource_dir).map_err(|_|"PV_RUNTIME_PYTHON_UNAVAILABLE")?;
        let input=serde_json::to_vec(&request).map_err(|_|"PV_PREVIEW_INPUT_INVALID")?;
        let result=crate::load_runtime::run_pv_input(&exe,&dir,input,Duration::from_secs(60),16*1024*1024)?;
        validate_response(result,&request)
    }).await.map_err(|_|"PV_RUNTIME_TASK_FAILED".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json,Value};

    #[test]
    fn actual_generation_protocol_cannot_be_a_tier_summary_or_a_different_hourly_frame() {
        let timestamps=(0..8760).map(|hour|format!("TEST_PINNED_HOUR_{hour}")).collect::<Vec<_>>();
        let request=json!({"operation":"PV_FIRST_YEAR_GENERATION","period":{"start":"2025-10-01","endExclusive":"2026-10-01"},
            "loadAlgorithmVersion":"5.0.0","timestamps":timestamps,"installedCapacityKw":"1"});
        let value=json!({"schemaVersion":1,"operation":"PV_FIRST_YEAR_GENERATION","methodVersion":METHOD,
            "period":request["period"],"loadAlgorithmVersion":"5.0.0","timestamps":request["timestamps"],
            "installedCapacityKw":"1","generationKwh":vec!["0";8760],"annualFirstYearGenerationKwh":"0"});
        assert!(validate_response(value.clone(),&request).is_ok());
        let mut bad=value.clone();bad["timestamps"][1]=json!("TEST_OTHER_HOUR");
        assert_eq!(validate_response(bad,&request),Err("PV_RESPONSE_INVALID".into()));
        let mut bad=value;bad["generationKwh"][0]=Value::Null;
        assert_eq!(validate_response(bad,&request),Err("PV_RESPONSE_INVALID".into()));
    }

    #[test]
    fn actual_fixed_pv_subprocess_consumes_owned_explicit_fixture_and_returns_all_seven_rows() {
        let root=PathBuf::from(std::env::var("YHC_PV_RUNTIME_RESOURCE_DIR")
            .expect("explicit owned PV resource fixture required"));
        let request_path=std::env::var("YHC_PV_RUNTIME_TEST_REQUEST")
            .expect("explicit TEST request required; not a production default");
        let request:Value=serde_json::from_slice(&fs::read(request_path).unwrap()).unwrap();
        let first=tauri::async_runtime::block_on(compute(root.clone(),request.clone())).unwrap();
        let second=tauri::async_runtime::block_on(compute(root.clone(),request.clone())).unwrap();
        assert_eq!(first,second);
        assert_eq!(first["period"],request["period"]);
        assert_eq!(first["tiers"].as_array().unwrap().len(),7);
        for (i,row) in first["tiers"].as_array().unwrap().iter().enumerate() {
            assert_eq!(row["status"],if i<5{"SIMULATION_LIMIT_REACHED"}else{"SUCCESS"});
            assert_eq!(row["moduleCount"],2);
            assert_eq!(row["installedCapacityKw"],"1");
            assert_eq!(row["actualConsumptionRatio"],"1");
        }
        let mut rejected=request.clone();
        rejected["radiation"]["dhi"][0]=Value::Null;
        assert_eq!(tauri::async_runtime::block_on(compute(root,rejected)),
            Err("PV_PREVIEW_RADIATION_INCOMPLETE".into()));
    }

    fn reference() -> Value {
        json!({"schemaVersion":1,"operation":"PV_SCENE_PREVIEW","methodVersion":"NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1",
            "period":{"start":"2025-10-01","endExclusive":"2026-10-01"},"loadAlgorithmVersion":"5.0.0",
            "tierMethodVersion":"PV_TOTAL_EFFICIENCY_TIERS_V1","totalEfficiencyRatio":"0.82",
            "timestamps":(0..8760).map(|hour|format!("TEST_PINNED_HOUR_{hour}")).collect::<Vec<_>>(),"loadKwh":vec!["1";8760],
            "tiers":(["CONSUMPTION_90","CONSUMPTION_80","CONSUMPTION_70","CONSUMPTION_60","CONSUMPTION_50","TRANSFORMER","AREA"]
                .iter().enumerate().map(|(i,kind)|json!({"kind":kind,"status":"SUCCESS",
                    "consumptionTarget":if i<5{json!(["0.9","0.8","0.7","0.6","0.5"][i])}else{Value::Null},
                    "capacityKw":"1.24","moduleCount":2,"installedCapacityKw":"1","actualConsumptionRatio":"0.9234",
                    "requiredAreaM2":"2","fitsAvailableArea":true,"generationKwh":vec!["0";8760]})).collect::<Vec<_>>())})
    }

    fn tier_request(value:&Value)->Value{
        json!({"operation":"PV_SCENE_PREVIEW","period":value["period"],"loadAlgorithmVersion":"5.0.0",
            "equipment":{"totalEfficiencyRatio":"0.82"},"timestamps":value["timestamps"],"loadKwh":value["loadKwh"]})
    }

    #[test]
    fn tier_response_requires_two_decimal_energy_actual_efficiency_and_all_final_hours_on_the_pinned_load_axis(){
        let mut value=reference();value["tiers"][0]["generationKwh"][0]=json!("0.01");let request=tier_request(&value);
        assert_eq!(validate_response(value.clone(),&request).unwrap(),value);
        for change in 0..6{
            let mut bad=value.clone();
            match change{
                0=>bad["totalEfficiencyRatio"]=json!("0.85"),
                1=>bad["tierMethodVersion"]=json!("OLD"),
                2=>bad["timestamps"][1]=bad["timestamps"][0].clone(),
                3=>bad["loadKwh"][0]=json!("0"),
                4=>{bad["tiers"][6]["generationKwh"].as_array_mut().unwrap().pop();},
                _=>bad["tiers"][0]["generationKwh"][0]=json!("0.001"),
            }
            assert_eq!(validate_response(bad,&request),Err("PV_RESPONSE_INVALID".into()));
        }
    }

    #[test]
    fn rejects_partial_wrong_identity_and_invalid_values_without_returning_a_fake_result() {
        let expected=reference();
        let request=tier_request(&expected);
        assert_eq!(validate_response(expected.clone(),&request).unwrap(),expected);
        for change in 0..8 {
            let mut bad=expected.clone();
            match change {
                0=>bad["period"]["start"]=json!("2024-10-01"),
                1=>bad["methodVersion"]=json!("TEST-OLD"),
                2=>{bad["tiers"].as_array_mut().unwrap().pop();},
                3=>bad["tiers"][0]["moduleCount"]=json!(-1),
                4=>bad["tiers"][0]["actualConsumptionRatio"]=json!("1.0001"),
                5=>bad["tiers"][0]["capacityKw"]=json!("NaN"),
                6=>bad["tiers"][0]["kind"]=json!("AREA"),
                _=>bad["loadAlgorithmVersion"]=json!("TEST-OLD"),
            }
            assert_eq!(validate_response(bad,&request),Err("PV_RESPONSE_INVALID".into()));
        }
    }

    #[test]
    fn preserves_explicit_simulation_limit_only_on_positive_consumption_rows() {
        let mut value=reference();
        let request=tier_request(&value);
        value["tiers"][0]["status"]=json!("SIMULATION_LIMIT_REACHED");
        assert!(validate_response(value.clone(),&request).is_ok());
        value["tiers"][5]["status"]=json!("SIMULATION_LIMIT_REACHED");
        assert!(validate_response(value.clone(),&request).is_err());
        value["tiers"][5]["status"]=json!("SUCCESS");value["tiers"][0]["moduleCount"]=json!(0);
        assert!(validate_response(value,&request).is_err());
    }

    #[test]
    fn verifies_exact_owned_pv_files_before_execution_and_rejects_one_byte_or_size_tamper() {
        let root=tempfile::Builder::new().prefix("yhc-pv-identity-").tempdir().unwrap();
        let files=["__init__.py","__main__.py","contract.py","core.py","solar.py","tiers.py"];
        let entries=files.iter().map(|name|{
            std::fs::write(root.path().join(name),b"TEST owned bytes").unwrap();
            json!({"name":name,"sizeBytes":16,"sha256":crate::portable::digest(b"TEST owned bytes")})
        }).collect::<Vec<_>>();
        let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv","methodVersion":"NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1","files":entries});
        assert!(validate_files(root.path(),&manifest).is_ok());
        std::fs::write(root.path().join("core.py"),b"TEST owned byteX").unwrap();
        assert_eq!(validate_files(root.path(),&manifest),Err("PV_RUNTIME_IDENTITY_INVALID".into()));
        std::fs::write(root.path().join("core.py"),b"TEST owned bytes!").unwrap();
        assert_eq!(validate_files(root.path(),&manifest),Err("PV_RUNTIME_IDENTITY_INVALID".into()));
    }

    #[test]
    fn rejects_external_module_path_duplicate_missing_member_and_unknown_manifest_fields() {
        let root=tempfile::Builder::new().prefix("yhc-pv-negative-identity-").tempdir().unwrap();
        let files=["__init__.py","__main__.py","contract.py","core.py","solar.py","tiers.py"];
        let entries=files.iter().map(|name|{
            std::fs::write(root.path().join(name),b"TEST").unwrap();
            json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")})
        }).collect::<Vec<_>>();
        let reference=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv","methodVersion":"NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1","files":entries});
        for change in 0..5 {
            let mut bad=reference.clone();
            match change {
                0=>bad["module"]=json!("other_module"),
                1=>bad["files"][0]["name"]=json!("../private.py"),
                2=>bad["files"][1]=bad["files"][0].clone(),
                3=>{bad["files"].as_array_mut().unwrap().pop();},
                _=>bad["issuer"]=json!("TEST-UNAUTHORIZED"),
            }
            assert_eq!(validate_files(root.path(),&bad),Err("PV_RUNTIME_IDENTITY_INVALID".into()));
        }
    }

    // The program checks one file list per calculation before each start. A test
    // build whose lists were not all refreshed looks like an interrupted run.
    #[test]
    #[ignore="needs YHC_STAGED_RESOURCES: the parent of the resources directory filled by stage-engine.py"]
    fn staged_engine_is_accepted_by_every_calculation() {tauri::async_runtime::block_on(async {
        let root=std::path::PathBuf::from(std::env::var("YHC_STAGED_RESOURCES").unwrap());
        let refused=|result:Result<Value,String>|result.unwrap_err();
        for code in [
            refused(compute(root.clone(),json!({})).await),
            refused(crate::storage_runtime::compute(root.clone(),json!({})).await),
            refused(crate::storage_runtime::compute_estimate(root.clone(),json!({"operation":"STORAGE_WINDOW_BUDGET_ESTIMATE"})).await),
            refused(crate::wind_runtime::compute(root.clone(),json!({})).await),
        ] {println!("{code}");assert!(!code.contains("_RUNTIME_"),"{code}");}
        if let Ok(path)=std::env::var("YHC_STAGED_PV_REQUEST"){
            let request:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            assert_eq!(compute(root,request).await.unwrap()["tiers"].as_array().unwrap().len(),7);
        }
    })}
}
