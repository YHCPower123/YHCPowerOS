use coupled_kernel::{first_year::FixedFirstPlan,exact::integer,wire,new_resident_task,execute_resident_task,close_resident_task};
use serde_json::{Value,json};
use std::sync::atomic::AtomicBool;
fn q(n:i64)->Value{wire::out(&integer(n))}
fn vector(n:i64)->Value{json!(vec![q(n);8760])}
fn fixture(capacity:i64)->(Value,Value,Value){
 let storage=json!({"planVersion":"REGIONAL_BUS_D1_V6","dispatchPolicy":"PRICE_PRIORITY_V2","minimumSpread":q(1),"chargingStrategy":"ARBITRAGE_FIRST","capacity":q(capacity),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(capacity),"chargePower":q(capacity),"dischargePower":q(capacity),"etaC":q(1),"etaD":q(1),"auxiliary":vector(0),"reserve":q(0),"gridWindows":(0..365).map(|d|vec![d*24,d*24+8,d*24+8,d*24+24]).collect::<Vec<_>>(),"allocation":"WIND_FIRST"});
 let prices=json!((0..8760).map(|h|q(if h%24<8{1}else{3})).collect::<Vec<_>>());
 let first=json!({"modelCodes":["STORAGE"],"operationMode":"LOAD","storage":storage,"prices":prices,"sourcePrices":{},"bus":{"base":vector(100),"pv":vector(0),"wind":vector(0),"imports":vector(300),"exports":vector(300),"onsite":[false,false],"allocation":"WIND_FIRST"}});
 let mut axis=vec![];for(month,days)in [31,28,31,30,31,30,31,31,30,31,30,31].iter().enumerate(){for day in 1..=*days{for hour in 0..24{axis.push(format!("2025-{:02}-{day:02}T{hour:02}:00:00",month+1));}}}
 let projection=json!({"axis":axis,"prices":prices,"referencePrices":prices,"pvSelected":false,"baseMissing":[],"pvMissing":[]});
 let assets=json!({"first":first,"projection":projection,"seedCapacityKw":q(capacity),"reserve":q(0),"pvContractVersion":"1.2.0"});
 let statistics=json!({"modelCodes":["STORAGE"],"classification":null,"valuationSourceIdentity":"STORAGE_TRANSFER_TEST","annualDegradation":q(0),"policy":{"initialSoh":q(1),"cyclesPerPercent":q(260),"cycleLife":q(6000),"sohThreshold":wire::out(&coupled_kernel::exact::parse("8","10").unwrap()),"replacementMode":"SOH_THRESHOLD"}});
 (assets,statistics,storage)
}
fn identity(name:&str)->Value{json!({"requestId":name,"inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP","generation":1})}
fn call(id:u64,owner:&Value,op:&str,payload:Value)->Result<Value,String>{execute_resident_task(id,&json!({"identity":owner,"operation":op,"payload":payload}))}
fn prepared(owner:&Value,capacity:i64)->u64{let id=new_resident_task(owner.clone()).unwrap();let(a,s,_)=fixture(capacity);call(id,owner,"session.plan.assets",a).unwrap();call(id,owner,"session.statistics.assets",s).unwrap();id}
fn run(id:u64,owner:&Value,capacity:i64)->(Value,Value){let mut next=owner.clone();next["generation"]=2.into();call(id,owner,"session.plan.begin",json!({"identity":next,"capacityKw":q(capacity)})).unwrap();call(id,owner,"session.first",json!({"generation":2,"setup":null})).unwrap();call(id,owner,"session.statistics.project",json!({"generation":2,"operatingYears":25})).unwrap();let mut first=call(id,owner,"session.first.read",json!({"generation":2})).unwrap();first.as_object_mut().unwrap().remove("roundComputeNanos");let compact=call(id,owner,"session.financial.read",json!({"generation":2})).unwrap();(first,compact)}
#[test]
fn storage_asset_transfer_plan_matches_complete_repreparation_and_keeps_parent_immutable(){
 let flag=AtomicBool::new(false);let(a,_,_)=fixture(100);let parent=FixedFirstPlan::new(&a,&flag).unwrap();
 for capacity in [50,200,100]{let(fresh,_,setup)=fixture(capacity);let transferred=parent.with_storage_capacity(integer(capacity),&setup,integer(0),&flag).unwrap();let expected=FixedFirstPlan::new(&fresh,&flag).unwrap();let options=json!({"witness":false,"retain":false});let mut x=transferred.fork(integer(capacity),&flag).unwrap().run(&options,&flag).unwrap();let mut y=expected.fork(integer(capacity),&flag).unwrap().run(&options,&flag).unwrap();x.as_object_mut().unwrap().remove("roundComputeNanos");y.as_object_mut().unwrap().remove("roundComputeNanos");assert_eq!(x,y);assert!(parent.fork(integer(100),&flag).is_ok());}
 let(_,_,mut changed)=fixture(200);changed["minimumSpread"]=q(2);assert!(parent.with_storage_capacity(integer(200),&changed,integer(0),&flag).is_err());
 let mut renewable=a.clone();renewable["first"]["modelCodes"]=json!(["PV"]);renewable["first"]["storage"]=Value::Null;renewable["first"]["prices"]=json!([]);renewable["first"]["bus"]["onsite"]=json!([false,true]);renewable["pvContractVersion"]="1.4.0".into();let other=FixedFirstPlan::new(&renewable,&flag).unwrap();assert!(other.with_storage_capacity(integer(200),&fixture(200).2,integer(0),&flag).is_err());
}
#[test]
fn storage_asset_transfer_child_survives_parent_close_with_fresh_soc_and_exact_statistics(){
 let owner=identity("source");let parent=prepared(&owner,100);run(parent,&owner,100);
 let child_owner=identity("target");let child=new_resident_task(child_owner.clone()).unwrap();let setup=fixture(200).2;
 call(child,&child_owner,"session.storage.assets",json!({"parentHandle":parent,"parentGeneration":2,"capacityKw":q(200),"storage":setup,"reserve":q(0)})).unwrap();close_resident_task(parent).unwrap();
 let fresh=prepared(&child_owner,200);assert_eq!(run(child,&child_owner,200),run(fresh,&child_owner,200));close_resident_task(child).unwrap();close_resident_task(fresh).unwrap();
}
#[test]
fn storage_asset_transfer_rejects_stale_foreign_closed_and_reused_owners(){
 let owner=identity("source");let parent=prepared(&owner,100);let child_owner=identity("target");let child=new_resident_task(child_owner.clone()).unwrap();let payload=|p,g|json!({"parentHandle":p,"parentGeneration":g,"capacityKw":q(200),"storage":fixture(200).2,"reserve":q(0)});
 assert!(call(child,&child_owner,"session.storage.assets",payload(parent,1)).is_err());
 let mut foreign=child_owner.clone();foreign["adoptionSha256"]="c".repeat(64).into();let other=new_resident_task(foreign.clone()).unwrap();assert!(call(other,&foreign,"session.storage.assets",payload(parent,0)).is_err());close_resident_task(other).unwrap();
 assert!(call(parent,&owner,"session.storage.assets",payload(parent,0)).is_err());
 call(child,&child_owner,"session.storage.assets",payload(parent,0)).unwrap();assert!(call(child,&child_owner,"session.storage.assets",payload(parent,0)).is_err());
 close_resident_task(parent).unwrap();let late=new_resident_task(child_owner.clone()).unwrap();assert!(call(late,&child_owner,"session.storage.assets",payload(parent,0)).is_err());close_resident_task(late).unwrap();close_resident_task(child).unwrap();
}
