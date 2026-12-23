//! Opt-in development diagnostics; never reads project data or accepts paths.
use serde::{Deserialize,Serialize};
use std::sync::atomic::{AtomicUsize,Ordering};
#[derive(Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct TimingEvent{phase:String,start_ms:f64,duration_ms:f64,ok:bool}
fn valid(events:&[TimingEvent])->bool{
 !events.is_empty()&&events.len()<=64&&events.iter().all(|v|matches!(v.phase.as_str(),
  "projectOpen"|"projectHead"|"projectInput"|"projectFirstScreen"|"projectOpeningReady"|"projectClickToFirstScreen"|"projectClickToAllReports"|"projectChartsReady"|"projectPartitionDecode"|"projectPartitionRestore"|"projectAnalysis"|"projectFinance"|"projectAllReports"|"projectSave"|"projectEditToMetrics"|"projectEditToComplete"|
  "prepareBasics"|"prepareCatalog"|"prepareModels"|"prepareWeather"|"prepareReferences"|"prepareProducts"|"prepareScenes"|"prepareDefaults"|
  "nativeProject"|"nativeWeather"|"nativeWind"|"nativeDefaults"|"nativeCatalog"|"nativeSpot"|"nativeProducts"|"nativeScenes"|"nativeLoad"|"nativeResident"|"nativeFormal"|"nativeOptimization"|"nativeOther")
  &&v.start_ms.is_finite()&&v.start_ms>=0.&&v.duration_ms.is_finite()&&(0. ..=3_600_000.).contains(&v.duration_ms))
}
fn admit(counter:&AtomicUsize,n:usize)->bool{counter.fetch_update(Ordering::Relaxed,Ordering::Relaxed,|v|v.checked_add(n).filter(|v|*v<=20000)).is_ok()}
#[tauri::command]
pub(crate) fn trace_desktop_performance(events:Option<Vec<TimingEvent>>)->bool{
 if !cfg!(all(debug_assertions,feature="loopback-acceptance"))||!std::env::var_os("YHC_DESKTOP_PERFORMANCE_TRACE").is_some_and(|v|v=="1"){return false;}
 let Some(events)=events else{return true;};
 static BUDGET:AtomicUsize=AtomicUsize::new(0);
 if !valid(&events)||!admit(&BUDGET,events.len()){return false;}
 use std::io::Write;
 let line=serde_json::json!({"processId":std::process::id(),"events":events});
 writeln!(std::io::stderr().lock(),"DESKTOP_PERFORMANCE_TIMING:{line}").is_ok()
}
#[cfg(test)]mod tests{
 use super::*;
 fn event()->TimingEvent{TimingEvent{phase:"projectInput".into(),start_ms:12.,duration_ms:25.,ok:true}}
 #[test]fn accepts_only_fixed_categories_and_finite_bounded_numbers(){
  for phase in ["projectOpeningReady","projectClickToFirstScreen","projectClickToAllReports","projectChartsReady","projectPartitionDecode","projectPartitionRestore"]{let mut e=event();e.phase=phase.into();assert!(valid(&[e]));}
  assert!(valid(&[event()]));let mut e=event();e.phase="SECRET_USER_INPUT".into();assert!(!valid(&[e]));
  let mut e=event();e.duration_ms=f64::NAN;assert!(!valid(&[e]));let mut e=event();e.start_ms=-1.;assert!(!valid(&[e]));
  assert!(!valid(&[]));assert!(!valid(&(0..65).map(|_|event()).collect::<Vec<_>>()));
 }
 #[test]fn rejects_raw_business_fields_and_limits_the_process_record_budget(){
  assert!(serde_json::from_value::<TimingEvent>(serde_json::json!({"phase":"projectInput","startMs":0,"durationMs":1,"ok":true,"projectName":"PRIVATE"})).is_err());
  let count=AtomicUsize::new(0);assert!(admit(&count,20000));assert!(!admit(&count,1));assert_eq!(count.load(Ordering::Relaxed),20000);
 }
}
