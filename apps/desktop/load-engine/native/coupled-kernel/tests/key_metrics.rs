use coupled_kernel::{bus,wire,key_metrics,exact::integer};
use serde_json::json;
use std::sync::atomic::AtomicBool;
fn fixture(pv:i64,base:i64)->(bus::Prepared,bus::ResultBus){let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let p=bus::prepare(&json!({"base":vec![q(base);8760],"wind":vec![q(0);8760],"pv":vec![q(pv);8760],"imports":vec![q(10);8760],"exports":vec![q(10);8760],"onsite":[false,true],"allocation":"PV_FIRST"}),&flag).unwrap();let out=bus::finish(&p,None,&flag).unwrap();(p,out)}
#[test]fn small_summary_counts_pv_storage_use_once_and_retains_the_independent_pv_baseline(){
 let(p,mut r)=fixture(3,2);r.ledger.flows.remove(&(1,3));r.ledger.flows.insert((1,2),vec![integer(1);8760]);
 let s=key_metrics::summarize(&p,&r,&integer(730),&AtomicBool::new(false)).unwrap();
 assert_eq!(s["physical"]["firstGenerationKwh"],json!({"value":"26280","status":"COMPLETE"}));
 assert_eq!(s["physical"]["pvConsumptionRatio"]["value"],"1");assert_eq!(s["physical"]["dailyCycles"]["value"],"2");
 assert_eq!(s["comparisons"]["pvIndependentConsumptionRatio"]["value"],"0.6667");
 assert_eq!(s["physical"]["confidenceRatio"]["status"],"NOT_CALCULATED");assert!(serde_json::to_vec(&s).unwrap().len()<2048);
}
#[test]fn zero_generation_is_not_applicable_and_interrupt_remains_effective(){let(p,r)=fixture(0,2);let s=key_metrics::summarize(&p,&r,&integer(0),&AtomicBool::new(false)).unwrap();assert_eq!(s["physical"]["pvConsumptionRatio"]["status"],"NOT_APPLICABLE");assert_eq!(s["physical"]["storageChargeKwh"]["value"],"0");assert!(key_metrics::summarize(&p,&r,&integer(0),&AtomicBool::new(true)).is_err());}


fn confidence_context()->serde_json::Value{
 let flag=AtomicBool::new(false);let _=flag;
 json!({"monthIndex":(0..8760).map(|h|h/730).collect::<Vec<_>>(),"highestMinutes":(0..8760).map(|h|if h%730<100{60}else{0}).collect::<Vec<_>>(),"complete":vec![true;12],"capacityKw":wire::out(&integer(500)),"coefficient":{"$q":["95","100"]}})
}
#[test]fn confidence_uses_monthly_highest_band_hours_divides_pv_coefficient_and_compares_storage(){
 let(p,mut r)=fixture(200,100);r.hourly.insert("storageDischargeKwh".into(),vec![integer(40);8760]);
 let context=key_metrics::Confidence::new(&confidence_context()).unwrap();
 let s=key_metrics::summarize_confident(&p,&r,&integer(0),Some(&context),&AtomicBool::new(false)).unwrap();
 assert_eq!(s["physical"]["confidenceRatio"],json!({"value":"0.5053","status":"COMPLETE"}));
 assert_eq!(s["comparisons"]["pvIndependentConfidenceRatio"],json!({"value":"0.4211","status":"COMPLETE"}));
}
#[test]fn confidence_requires_all_twelve_months_does_not_clip_and_keeps_unknown_separate_from_zero(){
 let(p,mut r)=fixture(600,100);r.hourly.insert("storageDischargeKwh".into(),vec![integer(40);8760]);let flag=AtomicBool::new(false);
 let mut v=confidence_context();let context=key_metrics::Confidence::new(&v).unwrap();
 let s=key_metrics::summarize_confident(&p,&r,&integer(0),Some(&context),&flag).unwrap();assert_eq!(s["physical"]["confidenceRatio"]["value"],"1.3474");
 for kind in 0..3{
  v=confidence_context();if kind==0{v["complete"][3]=json!(false);}if kind==1{v["coefficient"]=wire::out(&integer(0));}if kind==2{for h in 0..730{v["highestMinutes"][h]=json!(0);}}
  let context=key_metrics::Confidence::new(&v).unwrap();let s=key_metrics::summarize_confident(&p,&r,&integer(0),Some(&context),&flag).unwrap();assert_eq!(s["physical"]["confidenceRatio"],json!({"value":null,"status":"NOT_CALCULATED"}));
 }
 let (p,r)=fixture(0,100);let context=key_metrics::Confidence::new(&confidence_context()).unwrap();let s=key_metrics::summarize_confident(&p,&r,&integer(0),Some(&context),&flag).unwrap();assert_eq!(s["physical"]["confidenceRatio"]["value"],"0");
 assert!(key_metrics::summarize_confident(&p,&r,&integer(0),Some(&context),&AtomicBool::new(true)).is_err());
}


#[test]fn confidence_annual_value_is_the_simple_month_mean_instead_of_an_hour_weighted_mean(){
 let flag=AtomicBool::new(false);let q=|n|wire::out(&integer(n));let pv=(0..8760).map(|h|q(if h<730{100}else{20})).collect::<Vec<_>>();
 let p=bus::prepare(&json!({"base":vec![q(0);8760],"wind":vec![q(0);8760],"pv":pv,"imports":vec![q(10);8760],"exports":vec![q(10);8760],"onsite":[false,true],"allocation":"PV_FIRST"}),&flag).unwrap();let r=bus::finish(&p,None,&flag).unwrap();
 let mut v=confidence_context();for h in 730..8760{v["highestMinutes"][h]=json!(60);}let c=key_metrics::Confidence::new(&v).unwrap();let s=key_metrics::summarize_confident(&p,&r,&integer(0),Some(&c),&flag).unwrap();assert_eq!(s["physical"]["confidenceRatio"]["value"],"0.0561");
}
