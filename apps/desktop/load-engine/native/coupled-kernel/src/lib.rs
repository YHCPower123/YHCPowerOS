//! Pinned V10 compiled core. Production callers use the closed resident boundary.
pub mod exact;
pub mod wire;
pub mod storage;
pub mod storage_priority;
pub mod bus;
pub mod annual;
pub mod projection;
pub mod projection_sum;
pub mod finite;
pub mod annual_plan;
pub mod annual_finite;
pub mod first_year;
pub mod key_metrics;
pub mod validation;
pub mod response_validation;
use std::{collections::HashMap, ffi::{c_char,CString}, sync::{Arc,LazyLock,Mutex,atomic::{AtomicBool,AtomicU64,Ordering}}};
use serde_json::{Value,json};
use exact::Answer;
/// Move existing values into an object. json!(value) re-serializes a Value and
/// would deep-copy an already materialized 8760-hour result at every wrapper.
pub(crate) fn object<const N:usize>(entries:[(&str,Value);N])->Value{
    Value::Object(entries.into_iter().map(|(key,value)|(key.to_owned(),value)).collect())
}
fn statistical_full_header(header:&Value,identity:&Value,axis:&[String])->Answer<()>{
 if !matches!(header["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||header["methodVersion"]!="COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1"||header["requestId"]!=identity["requestId"]||header["runId"]!=identity["requestId"]||header["inputSha256"]!=identity["inputSha256"]||header["timestamps"]!=json!(axis){return Err("V5_FULL_RESULT_IDENTITY_INVALID".into());}Ok(())
}
#[cfg(test)]
mod owned_result_tests{
    use super::*;
    #[test]
    fn statistical_full_header_admits_v13_without_weakening_identity_or_method(){
      let identity=json!({"requestId":"owned-run","inputSha256":"a".repeat(64)});let axis=vec!["2026-01-01T00:00:00".to_string()];
      let mut header=json!({"contractVersion":"1.3.0","methodVersion":"COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1","requestId":"owned-run","runId":"owned-run","inputSha256":"a".repeat(64),"timestamps":axis});
      statistical_full_header(&header,&identity,&axis).unwrap();header["contractVersion"]="1.2.0".into();statistical_full_header(&header,&identity,&axis).unwrap();
      for(key,value)in [("contractVersion",json!("9.0.0")),("requestId",json!("other")),("runId",json!("other")),("inputSha256",json!("b".repeat(64))),("methodVersion",json!("ANNUAL_PHYSICAL")),("timestamps",json!([]))]{let mut bad=header.clone();bad[key]=value;assert!(statistical_full_header(&bad,&identity,&axis).is_err(),"{key}");}
    }
    #[test]
    fn existing_result_strings_keep_their_allocation_when_wrapped(){
        let data="a".repeat(4096);let address=data.as_ptr();
        let value=object([("nested",Value::Array(vec![Value::String(data)]))]);
        assert_eq!(value["nested"][0].as_str().unwrap().as_ptr(),address);
    }
}
#[derive(Default)]
struct Context { bus:Option<bus::Prepared>,storage:Option<Value>,first:Option<bus::ResultBus>,projector:Option<projection::Projector>,years:Vec<projection::Year>,annual:Option<annual::Common>,annual_data:HashMap<String,annual::Data>,annual_runs:HashMap<u64,annual::Admitted> }
struct Task { identity: Value, cancelled: AtomicBool, state:Mutex<Context> }
static TASKS: LazyLock<Mutex<HashMap<u64,Arc<Task>>>>=LazyLock::new(||Mutex::new(HashMap::new()));
static NEXT: AtomicU64=AtomicU64::new(1);
pub fn new_task(identity: Value) -> Answer<u64> {
    let object=identity.as_object().filter(|o|o.len()==3).ok_or("ABI_IDENTITY_INVALID")?;
    for key in ["requestId","inputSha256","adoptionSha256"] {
        let s=object.get(key).and_then(Value::as_str).ok_or("ABI_IDENTITY_INVALID")?;
        if s.is_empty() || s.len()>128 { return Err("ABI_IDENTITY_INVALID".into()); }
        if key!="requestId" && (s.len()!=64 || !s.bytes().all(|c|c.is_ascii_hexdigit())) { return Err("ABI_IDENTITY_INVALID".into()); }
    }
    let id=NEXT.fetch_add(1,Ordering::Relaxed);
    if id==0 { return Err("ABI_HANDLE_EXHAUSTED".into()); }
    TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.insert(id,Arc::new(Task{identity,cancelled:AtomicBool::new(false),state:Mutex::new(Context::default())})); Ok(id)
}
fn get_task(id:u64) -> Answer<Arc<Task>> {
    TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.get(&id).cloned().ok_or("ABI_HANDLE_CLOSED".into())
}
pub fn execute_task(id: u64, request: &Value) -> Answer<Value> {
    let task=get_task(id)?;
    if task.cancelled.load(Ordering::Acquire) { return Err("FORMAL_CANCELLED".into()); }
    if request.get("identity")!=Some(&task.identity) { return Err("ABI_IDENTITY_MISMATCH".into()); }
    let payload=request.get("payload").ok_or("ABI_FIELD_MISSING")?;
    let result=match request["operation"].as_str() {
        Some("storage.execute") => {
            let value=storage::execute(payload,&task.cancelled)?;
            task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?.storage=Some(value.clone()); Ok::<Value,String>(value)
        },
        Some("bus.prepare") => {
            let prepared=bus::prepare(payload,&task.cancelled)?;
            let boundary=prepared.boundary();task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?.bus=Some(prepared);Ok(boundary)
        },
        Some("bus.finish") => {
            let mut state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            let result=bus::finish(state.bus.as_ref().ok_or("ABI_BUS_NOT_PREPARED")?,state.storage.as_ref(),&task.cancelled)?;
            let value=if payload["compact"]==true{json!({"ready":true})}else{result.internal()};state.first=Some(result);Ok(value)
        },
        Some("projection.prepare") => {
            let mut state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            let p=projection::Projector::prepare(payload,state.bus.as_ref().ok_or("ABI_BUS_NOT_PREPARED")?,state.first.as_ref().ok_or("ABI_FIRST_YEAR_MISSING")?,&task.cancelled)?;
            let value=json!({"atoms":p.atoms});state.projector=Some(p);Ok(value)
        },
        Some("annual.prepare") => {
            let mut state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            if state.annual.is_some(){return Err("ABI_ANNUAL_ALREADY_PREPARED".into());}
            let mut input=payload.clone();
            if input.get("atoms").is_none(){let p=state.projector.as_ref().ok_or("ABI_PROJECTION_NOT_PREPARED")?;input["atoms"]=json!(p.atoms);input["indexToAtom"]=json!(p.index);}
            let common=annual::Common::parse(&input)?;let count=common.atoms.len();
            state.annual=Some(common);Ok(json!({"atoms":count}))
        },
        Some("annual.admit") => {
            let key=payload["dataKey"].as_str().ok_or("ABI_DATA_KEY_INVALID")?.to_string();
            let year=payload["year"].as_u64().ok_or("COUPLED_PERIOD_INVALID")?;
            let mut state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            if !state.annual_data.contains_key(&key){state.annual_data.insert(key.clone(),annual::Data::parse(&payload["data"])?);}
            let Context{annual:common,annual_data:data,..}=&mut *state;
            let mut actual=annual::admit(common.as_mut().ok_or("ABI_ANNUAL_NOT_PREPARED")?,&data[&key],&wire::field(payload,"factor")?,
                &[wire::field(payload,"windFactor")?,wire::field(payload,"pvFactor")?],&task.cancelled)?;
            let value=if payload["compact"]==true{
                actual.states.clear();json!({"paths":if payload["verifyPaths"]==true{json!(actual.paths.iter().map(annual::Path::value).collect::<Vec<_>>())}else{json!({"$nativePaths":year,"count":actual.paths.len()})},"chargeBySourceKwh":{"WIND":wire::out(&actual.charge[0]),"PV":wire::out(&actual.charge[1]),"GRID":wire::out(&actual.charge[2])},"dischargeKwh":wire::out(&actual.discharge),"stateCache":[]})
            }else{actual.value()};state.annual_runs.insert(year,actual);Ok(value)
        },
        Some("projection.summary") => {
            let mut state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            let Context{bus,first,projector,annual_runs,..}=&*state;
            let p=projector.as_ref().ok_or("ABI_PROJECTION_NOT_PREPARED")?;let bus=bus.as_ref().ok_or("ABI_BUS_NOT_PREPARED")?;let first=first.as_ref().ok_or("ABI_FIRST_YEAR_MISSING")?;
            let factors=payload["factors"].as_array().ok_or("ABI_FACTORS_INVALID")?.iter().map(wire::q).collect::<Answer<Vec<_>>>()?;
            let rows=payload["storageRows"].as_array().filter(|r|r.len()==factors.len()).ok_or("ABI_STORAGE_YEARS_INVALID")?;
            let mut years=vec![];
            for (i,factor) in factors.iter().enumerate(){
                crate::bus::check_cancel(&task.cancelled)?;let year=i+1;
                let months=if year==1{p.first_year(bus,first)?}else{
                    let mut charges:std::collections::BTreeMap<usize,[exact::Q;3]>=std::collections::BTreeMap::new();
                    let mut deliveries:std::collections::BTreeMap<usize,[exact::Q;3]>=std::collections::BTreeMap::new();
                    if let Some(a)=annual_runs.get(&(year as u64)){
                        for path in &a.paths{charges.entry(path.c).or_insert_with(||std::array::from_fn(|_|exact::integer(0)))[path.source]+=&path.ac;
                            let d=deliveries.entry(path.d).or_insert_with(||std::array::from_fn(|_|exact::integer(0)));for j in 0..3{d[j]+=&path.destinations[j];}}
                    }else if rows[i]["linear"]==true{
                        let id=rows[i]["configurationId"].as_u64().ok_or("ABI_CONFIGURATION_INVALID")?.to_string();
                        let paths=payload["linearPaths"][&id].as_array().ok_or("ABI_LINEAR_PATHS_MISSING")?;let scale=wire::field(&rows[i],"energyFactor")?;
                        for path in paths{
                            if path["source"]!="GRID"{return Err("ABI_LINEAR_PATH_SOURCE_INVALID".into());}
                            let c=path["chargeIndex"].as_u64().ok_or("COUPLED_HOUR_INVALID")? as usize;let d=path["dischargeIndex"].as_u64().ok_or("COUPLED_HOUR_INVALID")? as usize;
                            charges.entry(c).or_insert_with(||std::array::from_fn(|_|exact::integer(0)))[2]+=wire::field(path,"sourceAcKwh")?*&scale;
                            deliveries.entry(d).or_insert_with(||std::array::from_fn(|_|exact::integer(0)))[0]+=wire::field(path,"deliveredKwh")?*&scale;
                        }
                    }else if !rows[i].is_null(){return Err("ABI_ANNUAL_RUN_MISSING".into());}
                    p.later_year(bus,year,factor,&charges,&deliveries,&task.cancelled)?
                };
                years.push(projection::Year{year,months,storage:if rows[i].is_null(){None}else{Some(rows[i].clone())}});
            }
            let count=years.len();state.years=years;Ok(json!({"years":count}))
        },
        Some("wire.result") => {
            let state=task.state.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            wire::public_result(payload,state.bus.as_ref().ok_or("ABI_BUS_NOT_PREPARED")?,state.first.as_ref().ok_or("ABI_FIRST_YEAR_MISSING")?,state.projector.as_ref().ok_or("ABI_PROJECTION_NOT_PREPARED")?,&state.years,&task.cancelled)
        },
        _ => Err("ABI_UNKNOWN_OPERATION".into())
    }?;
    if task.cancelled.load(Ordering::Acquire) { return Err("FORMAL_CANCELLED".into()); }
    Ok(result)
}
pub fn cancel_task(id: u64) -> Answer<()> { get_task(id)?.cancelled.store(true,Ordering::Release); Ok(()) }
pub fn close_task(id: u64) -> Answer<()> {
    let task=TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.remove(&id).ok_or("ABI_HANDLE_CLOSED")?;
    task.cancelled.store(true,Ordering::Release); Ok(())
}
unsafe fn read_json(ptr: *const u8, len: usize) -> Answer<Value> {
    if ptr.is_null() || len==0 || len>16*1024*1024 { return Err("ABI_BUFFER_INVALID".into()); }
    let bytes=unsafe{ std::slice::from_raw_parts(ptr,len) };
    serde_json::from_slice(bytes).map_err(|_|"ABI_JSON_INVALID".into())
}
#[unsafe(no_mangle)] pub extern "C" fn exact_kernel_version() -> u32 { 2 }
#[unsafe(no_mangle)] pub unsafe extern "C" fn exact_kernel_create(ptr: *const u8, len: usize) -> u64 {
    std::panic::catch_unwind(||unsafe{read_json(ptr,len)}.and_then(new_task)).ok().and_then(Result::ok).unwrap_or(0)
}
#[unsafe(no_mangle)] pub unsafe extern "C" fn exact_kernel_run(id: u64, ptr: *const u8, len: usize) -> *mut c_char {
    let result=std::panic::catch_unwind(||unsafe{read_json(ptr,len)}.and_then(|r|execute_task(id,&r))).unwrap_or_else(|_|Err("ABI_PANIC".into()));
    let response=match result { Ok(value)=>json!({"ok":true,"value":value}), Err(error)=>json!({"ok":false,"error":error}) };
    let encoded=response.to_string();
    let final_response=if get_task(id).map(|t|t.cancelled.load(Ordering::Acquire)).unwrap_or(true) {
        json!({"ok":false,"error":"FORMAL_CANCELLED"}).to_string()
    } else { encoded };
    CString::new(final_response).map(CString::into_raw).unwrap_or(std::ptr::null_mut())
}
#[unsafe(no_mangle)] pub extern "C" fn exact_kernel_cancel(id: u64) -> bool { cancel_task(id).is_ok() }
#[unsafe(no_mangle)] pub extern "C" fn exact_kernel_close(id: u64) -> bool { close_task(id).is_ok() }
#[unsafe(no_mangle)] pub unsafe extern "C" fn exact_kernel_free(ptr: *mut c_char) {
    if !ptr.is_null() { drop(unsafe{CString::from_raw(ptr)}); }
}

// V3 owns separate identities/state. None of these entries changes ABI2 admission.
struct FiniteTask{identity:Value,cancelled:AtomicBool,program:Mutex<Option<annual_finite::Program>>}
static FINITE_TASKS:LazyLock<Mutex<HashMap<u64,Arc<FiniteTask>>>>=LazyLock::new(||Mutex::new(HashMap::new()));
fn finite_task(id:u64)->Answer<Arc<FiniteTask>>{FINITE_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.get(&id).cloned().ok_or("ABI_HANDLE_CLOSED".into())}
pub fn new_finite_task(identity:Value)->Answer<u64>{
    let o=identity.as_object().filter(|o|o.len()==6).ok_or("ABI_IDENTITY_INVALID")?;
    for key in ["requestId","inputSha256","adoptionSha256"]{
        let s=o.get(key).and_then(Value::as_str).filter(|s|!s.is_empty()&&s.len()<=128).ok_or("ABI_IDENTITY_INVALID")?;
        if key!="requestId"&&(s.len()!=64||!s.bytes().all(|c|c.is_ascii_hexdigit())){return Err("ABI_IDENTITY_INVALID".into());}
    }
    if identity["policy"]!="COUPLED_ANNUAL_FINITE_SPIKE_V3"||![Some(12),Some(16)].contains(&identity["guardPlaces"].as_u64())
        ||![Some("S"),Some("P"),Some("SP")].contains(&identity["mode"].as_str()){return Err("V3_POLICY_INVALID".into());}
    let id=NEXT.fetch_add(1,Ordering::Relaxed);if id==0{return Err("ABI_HANDLE_EXHAUSTED".into());}
    FINITE_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.insert(id,Arc::new(FiniteTask{identity,cancelled:AtomicBool::new(false),program:Mutex::new(None)}));Ok(id)
}
pub fn execute_finite_task(id:u64,request:&Value)->Answer<Value>{
    let task=finite_task(id)?;bus::check_cancel(&task.cancelled)?;
    if request.get("identity")!=Some(&task.identity){return Err("ABI_IDENTITY_MISMATCH".into());}
    let payload=request.get("payload").ok_or("ABI_FIELD_MISSING")?;
    let mut state=task.program.lock().map_err(|_|"ABI_LOCK_POISONED")?;
    let value=match request["operation"].as_str(){
        Some("prepare")=>{
            if state.is_some(){return Err("ABI_ANNUAL_ALREADY_PREPARED".into());}
            let program=annual_finite::Program::new(payload,task.identity["guardPlaces"].as_u64().unwrap() as u32,task.identity["mode"].as_str().unwrap())?;
            let count=program.static_preparations;*state=Some(program);json!({"staticPreparations":count})
        },
        Some("admit")=>state.as_mut().ok_or("ABI_ANNUAL_NOT_PREPARED")?.admit(payload,&task.cancelled)?,
        Some("finish")=>{let p=state.as_ref().ok_or("ABI_ANNUAL_NOT_PREPARED")?;json!({"staticPreparations":p.static_preparations,"dynamicEvaluations":p.dynamic_evaluations})},
        _=>return Err("ABI_UNKNOWN_OPERATION".into())
    };
    bus::check_cancel(&task.cancelled)?;Ok(value)
}
pub fn cancel_finite_task(id:u64)->Answer<()>{finite_task(id)?.cancelled.store(true,Ordering::Release);Ok(())}
pub fn close_finite_task(id:u64)->Answer<()>{
    let task=FINITE_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.remove(&id).ok_or("ABI_HANDLE_CLOSED")?;
    task.cancelled.store(true,Ordering::Release);Ok(())
}
#[unsafe(no_mangle)]pub extern "C" fn finite_kernel_version()->u32{3}
#[unsafe(no_mangle)]pub unsafe extern "C" fn finite_kernel_create(ptr:*const u8,len:usize)->u64{
    std::panic::catch_unwind(||unsafe{read_json(ptr,len)}.and_then(new_finite_task)).ok().and_then(Result::ok).unwrap_or(0)
}
#[unsafe(no_mangle)]pub unsafe extern "C" fn finite_kernel_run(id:u64,ptr:*const u8,len:usize)->*mut c_char{
    let result=std::panic::catch_unwind(||unsafe{read_json(ptr,len)}.and_then(|r|execute_finite_task(id,&r))).unwrap_or_else(|_|Err("ABI_PANIC".into()));
    let reply=match result{Ok(v)=>json!({"ok":true,"value":v}),Err(e)=>json!({"ok":false,"error":e})};
    let reply=if finite_task(id).map(|t|t.cancelled.load(Ordering::Acquire)).unwrap_or(true){json!({"ok":false,"error":"FORMAL_CANCELLED"})}else{reply};
    CString::new(reply.to_string()).map(CString::into_raw).unwrap_or(std::ptr::null_mut())
}
#[unsafe(no_mangle)]pub extern "C" fn finite_kernel_cancel(id:u64)->bool{cancel_finite_task(id).is_ok()}
#[unsafe(no_mangle)]pub extern "C" fn finite_kernel_close(id:u64)->bool{close_finite_task(id).is_ok()}

// V4 owns its own handles and full generation identity. First-year operations
// are added only after the numerical gate; unsupported operations fail closed.
#[derive(Default)]
struct ModuleBus{assets:Option<bus::SharedAssets>,generation:u64,prepared:Option<bus::Prepared>}
struct ResidentTask{identity:Value,cancelled:AtomicBool,first:Mutex<Option<first_year::PreparedFirst>>,annual:Mutex<Option<annual_finite::GuardedProgram>>,projected:AtomicBool,module_bus:Mutex<ModuleBus>,generic:Mutex<Option<first_year::GenericWorkspace>>,
 workspace:Mutex<Workspace>,generation:AtomicU64,active_cancel:Mutex<Option<Arc<AtomicBool>>>}
#[derive(Default)]
struct Workspace{assets:Option<first_year::PreparedFirst>,plan:Option<first_year::FixedFirstPlan>,projection:Option<Arc<Value>>,projection_plan:Option<Arc<projection::Projector>>,statistics:Option<Arc<projection::StatisticalPlan>>,run:Option<WorkspaceRun>}
struct WorkspaceRun{identity:Value,flag:Arc<AtomicBool>,first:first_year::PreparedFirst,first_reused:bool,projection_scale:exact::Q,rows:Vec<annual_finite::YearFacts>,years:Vec<projection::Year>,projector:Option<Arc<projection::Projector>>,financial:Option<Value>,read_profile:Value,financial_ready:bool,annual_started:bool,first_qualified:bool,statistics_basis:Option<Arc<projection::StatisticalBasis>>,statistical_projection:Option<projection::StatisticalProjection>,statistics_builds:usize,statistical_projection_runs:usize}
impl WorkspaceRun{
 fn prepare_financial_read(&mut self)->Answer<()>{
  if !self.financial_ready{return Err("V5_ANNUAL_INCOMPLETE".into());}
  if self.financial.is_none(){
   self.financial=Some(if let(Some(basis),Some(projection))=(&self.statistics_basis,&self.statistical_projection){
    let mut value=projection.public(basis,false);json!({"years":value["years"].take(),"numericRemainders":[],"annualMethodVersion":"FIRST_YEAR_BAND_STATISTICS_V1"})
   }else{projection::financial_input_typed(&self.years,&self.rows,&self.flag)?});
  }Ok(())
 }
}
static RESIDENT_TASKS:LazyLock<Mutex<HashMap<u64,Arc<ResidentTask>>>>=LazyLock::new(||Mutex::new(HashMap::new()));
fn resident_task(id:u64)->Answer<Arc<ResidentTask>>{RESIDENT_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.get(&id).cloned().ok_or("ABI_HANDLE_CLOSED".into())}
pub fn new_resident_task(identity:Value)->Answer<u64>{
    let o=identity.as_object().filter(|o|o.len()==7).ok_or("ABI_IDENTITY_INVALID")?;
    for key in ["requestId","inputSha256","adoptionSha256"]{
        let s=o.get(key).and_then(Value::as_str).filter(|s|!s.is_empty()&&s.len()<=128).ok_or("ABI_IDENTITY_INVALID")?;
        if key!="requestId"&&(s.len()!=64||!s.bytes().all(|c|c.is_ascii_hexdigit())){return Err("ABI_IDENTITY_INVALID".into());}
    }
    if identity["policy"]!="COUPLED_RESIDENT_FINITE_SPIKE_V4"||identity["mode"]!="SP"||![Some(12),Some(16)].contains(&identity["guardPlaces"].as_u64())||identity["generation"].as_u64().filter(|g|*g>0).is_none(){return Err("V4_POLICY_INVALID".into());}
    let id=NEXT.fetch_add(1,Ordering::Relaxed);if id==0{return Err("ABI_HANDLE_EXHAUSTED".into());}
    RESIDENT_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.insert(id,Arc::new(ResidentTask{identity,cancelled:AtomicBool::new(false),first:Mutex::new(None),annual:Mutex::new(None),projected:AtomicBool::new(false),module_bus:Mutex::new(ModuleBus::default()),generic:Mutex::new(None),workspace:Mutex::new(Workspace::default()),generation:AtomicU64::new(0),active_cancel:Mutex::new(None)}));Ok(id)
}
pub fn execute_resident_task(id:u64,request:&Value)->Answer<Value>{
    execute_resident_task_observed(id,request,&|_,_|{})
}
/// Deterministic scheduling seam; the ABI always supplies a no-op observer.
pub fn execute_resident_task_observed(id:u64,request:&Value,observe:&(dyn Fn(usize,usize)+Sync))->Answer<Value>{
    let task=resident_task(id)?;bus::check_cancel(&task.cancelled)?;
    if request.get("identity")!=Some(&task.identity){return Err("ABI_IDENTITY_MISMATCH".into());}
    let payload=request.get("payload").ok_or("ABI_FIELD_MISSING")?;
    if request["operation"].as_str().is_some_and(|s|s.starts_with("session.")){return execute_workspace(&task,request["operation"].as_str().unwrap(),payload,observe);}
    let mut state=task.annual.lock().map_err(|_|"ABI_LOCK_POISONED")?;
    let result=match request["operation"].as_str(){
        // The same professionally validated storage port for every bus topology.
        // Each call constructs a fresh continuous SOC/FIFO state; no shared-bus
        // or model selection rule is inferred at this numerical boundary.
        Some("module.storage.execute")=>storage::execute(payload,&task.cancelled)?,
        Some("module.storage.qualify")=>first_year::qualify_storage(payload,&task.cancelled)?,
        Some("module.bus.coordinate")=>bus::coordinate(payload,&task.cancelled)?,
        Some("module.bus.bounds")=>bus::prepare(payload,&task.cancelled)?.boundary(),
        Some("module.bus.assets")=>{
            let mut owned=task.module_bus.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            if owned.assets.is_some(){return Err("COUPLED_BUS_ASSETS_ALREADY_PREPARED".into());}
            let assets=bus::SharedAssets::new(payload,&task.cancelled)?;bus::check_cancel(&task.cancelled)?;owned.assets=Some(assets);json!({"ready":true})
        },
        Some("module.bus.bounds.owned")=>{
            let mut owned=task.module_bus.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            let generation=payload["generation"].as_u64().filter(|g|*g>owned.generation).ok_or("V5_STALE_GENERATION")?;
            let p=owned.assets.as_ref().ok_or("COUPLED_BUS_ASSETS_MISSING")?.prepare(payload,&task.cancelled)?;
            let value=p.boundary();bus::check_cancel(&task.cancelled)?;owned.generation=generation;owned.prepared=Some(p);value
        },
        Some("module.bus.coordinate.owned")=>{
            let mut owned=task.module_bus.lock().map_err(|_|"ABI_LOCK_POISONED")?;
            if payload["generation"].as_u64()!=Some(owned.generation){return Err("V5_STALE_GENERATION".into());}
            let p=owned.prepared.take().ok_or("COUPLED_BUS_GENERATION_MISSING")?;bus::coordinate_owned(p,payload,&task.cancelled)?
        },
        Some("module.generic.assets")=>{
            let mut owned=task.generic.lock().map_err(|_|"ABI_LOCK_POISONED")?;if owned.is_some(){return Err("COUPLED_BUS_ASSETS_ALREADY_PREPARED".into());}
            let assets=first_year::GenericWorkspace::new(payload,task.identity["guardPlaces"].as_u64().unwrap()as u32,&task.cancelled)?;bus::check_cancel(&task.cancelled)?;*owned=Some(assets);json!({"ready":true})
        },
        Some("module.generic.run")=>{
            let next=&payload["identity"];if next.as_object().is_none_or(|o|o.len()!=7)||["adoptionSha256","policy","guardPlaces","mode"].iter().any(|key|next[*key]!=task.identity[*key]){return Err("V5_ASSET_IDENTITY_CHANGED".into());}
            for key in ["requestId","inputSha256"]{let value=next[key].as_str().filter(|s|!s.is_empty()&&s.len()<=128).ok_or("ABI_IDENTITY_INVALID")?;if key=="inputSha256"&&(value.len()!=64||!value.bytes().all(|c|c.is_ascii_hexdigit())){return Err("ABI_IDENTITY_INVALID".into());}}
            task.generic.lock().map_err(|_|"ABI_LOCK_POISONED")?.as_mut().ok_or("COUPLED_BUS_ASSETS_MISSING")?.run(payload,&task.cancelled)?
        },
        Some("module.generic.full")=>task.generic.lock().map_err(|_|"ABI_LOCK_POISONED")?.as_ref().ok_or("COUPLED_BUS_ASSETS_MISSING")?.full(payload,&task.cancelled)?,
        Some("statistics.project")=>projection::statistical_project(payload,task.identity["guardPlaces"].as_u64().unwrap() as u32,&task.cancelled)?,
        Some("first.prepare")=>{
            let mut first=task.first.lock().map_err(|_|"ABI_LOCK_POISONED")?;if first.is_some(){return Err("V4_FIRST_ALREADY_PREPARED".into());}
            let prepared=first_year::PreparedFirst::new(payload,&task.cancelled)?;let boundary=prepared.boundary();*first=Some(prepared);json!({"prepared":true,"boundary":boundary})
        },
        Some("first.run")=>{task.first.lock().map_err(|_|"ABI_LOCK_POISONED")?.as_mut().ok_or("V4_FIRST_NOT_PREPARED")?.run(payload,&task.cancelled)?},
        Some("annual.prepare")=>{
            if state.is_some(){return Err("V4_ANNUAL_ALREADY_PREPARED".into());}
            *state=Some(annual_finite::GuardedProgram::new(payload,task.identity["guardPlaces"].as_u64().unwrap() as u32)?);json!({"prepared":true})
        },
        Some("annual.admit")=>{
            let p=state.as_mut().ok_or("V4_ANNUAL_NOT_PREPARED")?;
            if payload.get("year").is_some(){p.year(payload,&task.cancelled)?}else{p.admit(payload,&task.cancelled)?}
        },
        Some("finite.stats")=>state.as_ref().ok_or("V4_ANNUAL_NOT_PREPARED")?.reuse_stats()?,
        Some("projection.finish")=>{
            if !state.as_ref().is_some_and(|p|p.lifetime_complete()){return Err("V4_LIFETIME_INCOMPLETE".into());}
            if task.projected.load(Ordering::Acquire){return Err("V4_PROJECTION_ALREADY_FINISHED".into());}
            let result=projection::partition_numeric_sources(payload,&task.cancelled)?;task.projected.store(true,Ordering::Release);result
        },
        _=>return Err("ABI_UNKNOWN_OPERATION".into())
    };bus::check_cancel(&task.cancelled)?;Ok(result)
}
fn cancel_workspace(task:&ResidentTask)->Answer<()>{if let Some(flag)=task.active_cancel.lock().map_err(|_|"ABI_LOCK_POISONED")?.as_ref(){flag.store(true,Ordering::Release);}Ok(())}

/// Only immutable, already prepared facts cross these bounded channels. SOC
/// stays sequential. The independent checker owns its own annual recurrence;
/// no result becomes readable until every year has passed all three stages.
fn annual_pipeline(program:annual_finite::GuardedProgram,mut validator:validation::AnnualChecks,
    p:&bus::Prepared,s:&storage::PreparedStorage,first:&bus::ResultBus,prices:&[exact::Q],projector:&projection::Projector,
    factors:&[exact::Q],projection_scale:&exact::Q,flag:&AtomicBool,observe:&(dyn Fn(usize,usize)+Sync),state_workers:usize,projection_options:(bool,bool,bool,bool))
    ->Answer<(Vec<annual_finite::YearFacts>,Vec<projection::Year>,Value,[u128;3])>{
    use std::sync::mpsc;
    type Facts=annual_finite::YearFacts;
    type Sums=std::collections::BTreeMap<usize,[exact::Q;3]>;
    type Projected=Answer<(Facts,projection::Year,u128,Value)>;
    std::thread::scope(|scope|->Answer<_>{
        let (facts_tx,facts_rx)=mpsc::sync_channel::<Facts>(2);
        let (work_tx,work_rx)=mpsc::sync_channel::<(Facts,Sums,Sums)>(2);
        let (out_tx,out_rx)=mpsc::channel::<Projected>();
        let errors=out_tx.clone();
        let production=scope.spawn(move||->Answer<(u128,Value)>{
            let mut elapsed=0;
            let result:Answer<_>=annual_finite::with_source_preparation(program,factors,state_workers,flag,observe,|mut program,mut queue|{for (i,factor) in factors.iter().enumerate(){
                bus::check_cancel(flag)?;observe(1000,i+1);let mark=std::time::Instant::now();
                let states=if i>0{if let Some(q)=queue.as_mut(){Some(q.take(i+1,flag)?)}else{None}}else{None};
                let row=program.year_prepared(&json!({"year":i+1,"pvFactor":wire::out(factor)}),flag,states)?;elapsed+=mark.elapsed().as_nanos();
                if i>0{if let Some(q)=queue.as_mut(){q.advance(i+1)?;}}
                facts_tx.send(row).map_err(|_|"V6_ANNUAL_PRODUCER_CLOSED")?;
            }let mut stats=program.reuse_stats()?;stats["statePrefetchPeakYears"]=json!(queue.as_ref().map_or(0,|q|q.peak_years()));Ok((elapsed,stats))});
            if let Err(error)=&result{let _=errors.send(Err(error.clone()));}result
        });
        let errors=out_tx.clone();
        let checking=scope.spawn(move||->Answer<(u128,Vec<Value>)>{
            let mut elapsed=0;let mut profiles=vec![];
            let result:Answer<_>=(||{for mut row in facts_rx{
                bus::check_cancel(flag)?;observe(1001,row.year);let mark=std::time::Instant::now();
                let factor=&factors[row.year-1];let checked=validator.year_typed_profiled(p,prices,&projector.prices,&projector.axis,s,&mut row,factor,flag,projection_options.2,projection_options.3)?;elapsed+=mark.elapsed().as_nanos();
                if checked.year()!=row.year{return Err("V10_CHECKED_SUMS_YEAR_INVALID".into());}if projection_options.3{profiles.push(checked.profile().clone());}
                let mut charges:Sums=std::collections::BTreeMap::new();let mut deliveries:Sums=std::collections::BTreeMap::new();
                if projection_options.2{(charges,deliveries)=checked.into_parts()?;}else{for path in &row.admission.paths{let source=path.source;if !matches!(source,1|2){return Err("V5_SOURCE_INVALID".into());}
                    charges.entry(path.charge).or_insert_with(||std::array::from_fn(|_|exact::integer(0)))[source]+=&path.ac;
                    deliveries.entry(path.discharge).or_insert_with(||std::array::from_fn(|_|exact::integer(0)))[0]+=&path.delivered;
                }}
                work_tx.send((row,charges,deliveries)).map_err(|_|"V6_ANNUAL_CHECKER_CLOSED")?;
            }Ok((elapsed,profiles))})();
            if let Err(error)=&result{let _=errors.send(Err(error.clone()));}result
        });
        let work_rx=Arc::new(Mutex::new(work_rx));let mut workers=vec![];
        for _ in 0..2{
            let receiver=work_rx.clone();let sender=out_tx.clone();
            workers.push(scope.spawn(move||{loop{
                let work=receiver.lock().map_err(|_|"ABI_LOCK_POISONED").and_then(|r|r.recv().map_err(|_|"V6_ANNUAL_INPUT_CLOSED"));
                let Ok((row,charges,deliveries))=work else{break};
                let result=(||{bus::check_cancel(flag)?;observe(1002,row.year);let mark=std::time::Instant::now();
                    let(months,mut profile)=if row.year==1{projector.first_year_options(p,first,projection_options.0,projection_options.1,flag)?}else{projector.later_year_options(p,row.year,&factors[row.year-1],projection_scale,&charges,&deliveries,flag,projection_options.0,projection_options.1)?};profile["year"]=row.year.into();
                    let projected=projection::Year{year:row.year,months,storage:Some(row.lifecycle_value())};
                    Ok((row,projected,mark.elapsed().as_nanos(),profile))})();
                let failed=result.is_err();if sender.send(result).is_err()||failed{break;}
            }}));
        }
        drop(work_rx);drop(out_tx);
        let mut completed=vec![];let mut failure=None;
        for message in out_rx{match message{Ok(row)=>completed.push(row),Err(error)=>{if failure.is_none(){failure=Some(error);}}}}
        let produced=production.join().map_err(|_|"V6_ANNUAL_PRODUCER_PANIC")?;
        let checked=checking.join().map_err(|_|"V6_ANNUAL_CHECKER_PANIC")?;
        for worker in workers{worker.join().map_err(|_|"V6_ANNUAL_PROJECTION_PANIC")?;}
        if let Some(error)=failure{return Err(error);}
        let (admission,mut stats)=produced?;let (checked,check_profiles)=checked?;if projection_options.3{stats["annualCheckProfile"]=Value::Array(check_profiles);}
        if completed.len()!=factors.len(){return Err("V6_ANNUAL_PIPELINE_INCOMPLETE".into());}
        completed.sort_by_key(|(r,_,_,_)|r.year);let mut profiles=vec![];let mut rows=vec![];let mut years=vec![];let mut projected=0;
        for (i,(row,year,ns,profile)) in completed.into_iter().enumerate(){if row.year!=i+1{return Err("V6_ANNUAL_PIPELINE_ORDER_INVALID".into());}rows.push(row);years.push(year);projected+=ns;profiles.push(profile);}
        stats["projectionProfile"]=Value::Array(profiles);bus::check_cancel(flag)?;Ok((rows,years,stats,[admission,checked,projected]))
    })
}

pub fn cancel_resident_task(id:u64)->Answer<()>{let t=resident_task(id)?;t.cancelled.store(true,Ordering::Release);cancel_workspace(&t)}
pub fn close_resident_task(id:u64)->Answer<()>{let task=RESIDENT_TASKS.lock().map_err(|_|"ABI_LOCK_POISONED")?.remove(&id).ok_or("ABI_HANDLE_CLOSED")?;task.cancelled.store(true,Ordering::Release);cancel_workspace(&task)}
fn execute_workspace(task:&ResidentTask,operation:&str,payload:&Value,observe:&(dyn Fn(usize,usize)+Sync))->Answer<Value>{
    let keys:&[&str]=match operation{
        "session.assets"=>if payload.get("projection").is_some(){&["first","projection"]}else{&["first"]},
        "session.plan.assets"=>&["first","projection","seedCapacityKw","reserve","pvContractVersion"],
        "session.baseline.assets"=>&["parentHandle","parentGeneration","modelCode"],
        "session.storage.assets"=>&["parentHandle","parentGeneration","capacityKw","storage","reserve"],
        "session.plan.begin"=>&["identity","capacityKw"],
        "session.statistics.assets"=>if payload.get("modelCodes").is_some(){&["classification","valuationSourceIdentity","annualDegradation","policy","modelCodes"]}else{&["classification","valuationSourceIdentity","annualDegradation","policy"]},
        "session.statistics.project"=>if payload.get("parameters").is_some(){&["generation","operatingYears","parameters"]}else{&["generation","operatingYears"]},
        "session.begin"=>&["identity","pv"],"session.first"=>&["generation","setup"],
        "session.annual"=>if payload.get("execution").is_some(){&["generation","policy","pvFactors","execution"]}else{&["generation","policy","pvFactors"]},"session.full.read"=>&["generation","metadata"],
        "session.verify"=>&["generation","policy","pvFactors","rows"],"session.generation"=>&[],
        "session.key.metrics"|"session.first.read"|"session.annual.read"|"session.financial.read"|"session.financial.take"|"session.stats"|"session.interrupt"=>&["generation"],
        _=>return Err("ABI_UNKNOWN_OPERATION".into())
    };
    if payload.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k))){return Err("V5_UNREGISTERED_FIELDS".into());}
    if operation=="session.generation"{return Ok(json!({"generation":task.generation.load(Ordering::Acquire)}));}
    // Only the complete new mutable input is accepted. No patch is applied to
    // a potentially unfinished B generation when C arrives.
    if operation=="session.interrupt"{
        let generation=payload["generation"].as_u64().ok_or("V5_GENERATION_INVALID")?;
        let active=task.active_cancel.lock().map_err(|_|"ABI_LOCK_POISONED")?;
        if generation!=task.generation.load(Ordering::Acquire){return Err("V5_STALE_GENERATION".into());}
        if let Some(flag)=active.as_ref(){flag.store(true,Ordering::Release);}
        return Ok(json!({"generation":generation,"interrupted":true}));
    }
    if operation=="session.begin"||operation=="session.plan.begin"{
        let next=&payload["identity"];
        if next.as_object().map(|o|o.len())!=Some(7)||["adoptionSha256","policy","guardPlaces","mode"].iter().any(|k|next[*k]!=task.identity[*k]){return Err("V5_ASSET_IDENTITY_CHANGED".into());}
        let generation=next["generation"].as_u64().filter(|g|*g>0).ok_or("V5_GENERATION_INVALID")?;
        for key in ["requestId","inputSha256"]{let s=next[key].as_str().filter(|s|!s.is_empty()&&s.len()<=128).ok_or("ABI_IDENTITY_INVALID")?;if key=="inputSha256"&&(s.len()!=64||!s.bytes().all(|c|c.is_ascii_hexdigit())){return Err("ABI_IDENTITY_INVALID".into());}}
        let pv=if operation=="session.begin"{let pv=wire::vector(payload,"pv",bus::N)?;for q in &pv{wire::nonnegative(q,"COUPLED_ENERGY_INVALID")?;}Some(pv)}else{None};
        let capacity=if operation=="session.plan.begin"{let q=wire::field(payload,"capacityKw")?;if q<=exact::integer(0){return Err("V6_FIXED_PLAN_PARAMETER_INVALID".into());}Some(q)}else{None};
        let mut active=task.active_cancel.lock().map_err(|_|"ABI_LOCK_POISONED")?;
        if generation<=task.generation.load(Ordering::Acquire){return Err("V5_STALE_GENERATION".into());}
        if let Some(flag)=active.as_ref(){flag.store(true,Ordering::Release);}
        let flag=Arc::new(AtomicBool::new(false));*active=Some(flag.clone());task.generation.store(generation,Ordering::Release);drop(active);
        let mut w=task.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
        // A failed valid-generation preparation cannot leave the previous
        // generation's facts addressable under the newly claimed identity.
        let previous=w.run.take();
        let projection_scale=if let Some(capacity)=capacity.as_ref(){w.plan.as_ref().ok_or("V6_PLAN_MISSING")?.capacity_ratio(capacity)?}else{exact::integer(1)};
        // Only an unchanged immutable plan, physical identity AND capacity may
        // transfer qualified first-year facts into a new annual generation.
        // No annual facts/qualification or prior financial result are reused.
        let reusable=capacity.is_some()&&previous.as_ref().is_some_and(|r|(w.statistics.is_some()||r.identity["inputSha256"]==next["inputSha256"])&&r.projection_scale==projection_scale&&r.first.retained.is_some());
        let (first,first_reused,first_qualified,statistics_basis)=if reusable{
         let previous=previous.unwrap();(previous.first,true,previous.first_qualified,previous.statistics_basis)
        }else{(if let Some(capacity)=capacity{w.plan.as_ref().ok_or("V6_PLAN_MISSING")?.fork(capacity,&flag)?}else{w.assets.as_ref().ok_or("V5_ASSETS_MISSING")?.fork_pv(pv.unwrap(),&flag)?},false,false,None)};
        bus::check_cancel(&flag)?;if task.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}
        let response=if operation=="session.begin"{object([("generation",generation.into()),("boundary",first.boundary())])}else{json!({"generation":generation,"ready":true})};
        w.run=Some(WorkspaceRun{identity:next.clone(),flag,first,first_reused,projection_scale,rows:vec![],years:vec![],projector:None,financial:None,read_profile:Value::Null,financial_ready:false,annual_started:false,first_qualified,statistics_basis,statistical_projection:None,statistics_builds:0,statistical_projection_runs:0});
        return Ok(response);
    }
    // Private child handle receives only immutable prepared source assets.
    // Parent/child Run identities and all SOC/FIFO state remain independent.
    if operation=="session.storage.assets"{
     let parent=resident_task(payload["parentHandle"].as_u64().ok_or("ABI_HANDLE_CLOSED")?)?;
     if std::ptr::eq(task,Arc::as_ptr(&parent))||["adoptionSha256","policy","guardPlaces","mode"].iter().any(|k|task.identity[*k]!=parent.identity[*k]){return Err("V16_STORAGE_ASSET_OWNER_INVALID".into());}
     let generation=payload["parentGeneration"].as_u64().ok_or("V5_GENERATION_INVALID")?;
     if parent.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}bus::check_cancel(&parent.cancelled)?;
     let p=parent.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
     let plan=p.plan.as_ref().ok_or("V6_PLAN_MISSING")?.with_storage_capacity(wire::field(payload,"capacityKw")?,&payload["storage"],wire::field(payload,"reserve")?,&task.cancelled)?;
     let projection=p.projection.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?.clone();
     let projector=p.projection_plan.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?.clone();
     let statistics=p.statistics.as_ref().ok_or("V12_STATISTICAL_ASSETS_MISSING")?.clone();
     if parent.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}drop(p);bus::check_cancel(&task.cancelled)?;
     let mut w=task.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
     if w.plan.is_some()||w.assets.is_some()||w.run.is_some(){return Err("V5_ASSETS_ALREADY_PREPARED".into());}
     w.plan=Some(plan);w.projection=Some(projection);w.projection_plan=Some(projector);w.statistics=Some(statistics);
     return Ok(json!({"ready":true,"sharedFixedAssets":true}));
    }
    if operation=="session.baseline.assets"{
     let parent=resident_task(payload["parentHandle"].as_u64().ok_or("ABI_HANDLE_CLOSED")?)?;
     if std::ptr::eq(task,Arc::as_ptr(&parent))||["adoptionSha256","policy","guardPlaces","mode"].iter().any(|k|task.identity[*k]!=parent.identity[*k]){return Err("BASELINE_PARENT_INVALID".into());}
     let generation=payload["parentGeneration"].as_u64().filter(|g|*g>0).ok_or("V5_GENERATION_INVALID")?;
     if parent.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}
     bus::check_cancel(&parent.cancelled)?;
     let p=parent.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
     let run=p.run.as_ref().ok_or("V5_GENERATION_MISSING")?;bus::check_cancel(&run.flag)?;
     if !run.first_qualified||run.identity["generation"]!=generation{return Err("BASELINE_PARENT_INVALID".into());}
     let scope=payload["modelCode"].as_str().ok_or("BASELINE_SCOPE_INVALID")?;
     let plan=p.plan.as_ref().ok_or("V6_PLAN_MISSING")?.baseline(scope,&task.cancelled)?;
     let statistics=p.statistics.as_ref().ok_or("V12_STATISTICAL_ASSETS_MISSING")?.baseline(scope)?;
     let mut projection=p.projection.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?.as_ref().clone();
     if scope=="STORAGE"{projection["pvSelected"]=false.into();projection["pvMissing"]=json!([]);}
     if parent.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}drop(p);
     let mut w=task.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
     if w.plan.is_some()||w.assets.is_some()||w.run.is_some(){return Err("V5_ASSETS_ALREADY_PREPARED".into());}
     w.plan=Some(plan);w.statistics=Some(Arc::new(statistics));w.projection=Some(Arc::new(projection));
     return Ok(json!({"ready":true,"scope":scope}));
    }
    let mut w=task.workspace.lock().map_err(|_|"ABI_LOCK_POISONED")?;
    if operation=="session.statistics.assets"{
     if w.statistics.is_some()||w.run.is_some(){return Err("V12_STATISTICAL_ASSETS_ALREADY_PREPARED".into());}
     let metadata=w.projection.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?;
     let source=if let Some(plan)=&w.plan{plan.source_bus()}else{&w.assets.as_ref().ok_or("V5_ASSETS_MISSING")?.bus};
     let plan=projection::StatisticalPlan::new(payload,metadata,source,&task.cancelled)?;w.statistics=Some(Arc::new(plan));return Ok(json!({"ready":true,"statisticsAssetPreparations":1}));
    }
    if operation=="session.plan.assets"{
        if w.assets.is_some()||w.plan.is_some(){return Err("V5_ASSETS_ALREADY_PREPARED".into());}
        let plan=first_year::FixedFirstPlan::new(payload,&task.cancelled)?;
        if !payload["projection"].is_null(){let projection_plan=projection::Projector::prepare_metadata(&payload["projection"],plan.source_bus(),&task.cancelled)?;w.projection_plan=Some(Arc::new(projection_plan));w.projection=Some(Arc::new(payload["projection"].clone()));}
        w.plan=Some(plan);return Ok(json!({"ready":true,"planPreparations":1}));
    }
    if operation=="session.assets"{
        if w.assets.is_some()||w.plan.is_some(){return Err("V5_ASSETS_ALREADY_PREPARED".into());}
        let first=first_year::PreparedFirst::new(&payload["first"],&task.cancelled)?;
        if first.storage.is_some(){return Err("V5_STATIC_STORAGE_ACTIONS_INVALID".into());}
        if let Some(p)=payload.get("projection"){w.projection=Some(Arc::new(p.clone()));}
        w.assets=Some(first);return Ok(json!({"ready":true,"staticPreparations":1}));
    }
    let generation=payload["generation"].as_u64().ok_or("V5_GENERATION_INVALID")?;
    if generation!=task.generation.load(Ordering::Acquire){return Err("V5_STALE_GENERATION".into());}
    let metadata=w.projection.clone();let projection_plan=w.projection_plan.clone();let statistics_plan=w.statistics.clone();let planned=w.plan.is_some();let run=w.run.as_mut().ok_or("V5_GENERATION_MISSING")?;bus::check_cancel(&run.flag)?;
    let result=match operation{
        "session.first"=>if run.first_reused{run.first_reused=false;json!({"ready":true,"rounds":run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?.rounds})}else{run.first.run_observed(&json!({"setup":payload["setup"],"retain":true,"witness":false}),&run.flag,observe)?},
        "session.first.read"=>run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?.internal(),
        "session.key.metrics"=>{if !run.first_qualified{return Err("KEY_METRICS_NOT_QUALIFIED".into());}run.first.key_metrics(&run.flag)?},
        "session.statistics.project"=>{
         if run.annual_started{return Err("V5_ANNUAL_ALREADY_STARTED".into());}run.annual_started=true;
         let began=std::time::Instant::now();let plan=statistics_plan.as_ref().ok_or("V12_STATISTICAL_ASSETS_MISSING")?;
         let first=run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?;let storage=run.first.storage.as_ref();let result=first.storage.as_ref();
         if !run.first_qualified{validation::first(&run.first.bus,storage,result,&first.bus,&run.flag)?;run.first_qualified=true;}
         if run.statistics_basis.is_none(){run.statistics_basis=Some(Arc::new(plan.build(&run.first.bus,&first.bus,storage,result,&run.flag)?));run.statistics_builds+=1;}
         let years=payload["operatingYears"].as_u64().filter(|n|*n>0&&*n<=100).ok_or("COUPLED_PERIOD_INVALID")? as usize;
         if let Some(parameters)=payload.get("parameters"){let basis=run.statistics_basis.as_ref().ok_or("V12_STATISTICAL_BASIS_MISSING")?;run.statistics_basis=Some(Arc::new(basis.with_parameters(parameters)?));}
         let basis=run.statistics_basis.as_ref().ok_or("V12_STATISTICAL_BASIS_MISSING")?;
         let typed=basis.project_typed_observed(years,task.identity["guardPlaces"].as_u64().unwrap() as u32,&run.flag,&|year|observe(1200,year))?;
         bus::check_cancel(&run.flag)?;run.statistical_projection=Some(typed);run.statistical_projection_runs+=1;run.financial_ready=true;
         json!({"generation":generation,"years":years,"annualMethodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","statisticsBuilds":run.statistics_builds,"statisticalProjectionRuns":run.statistical_projection_runs,"timingsNanos":{"statisticsAndProjection":began.elapsed().as_nanos().to_string()}})
        },
        "session.annual"=>{
            if statistics_plan.is_some(){return Err("V12_ANNUAL_PHYSICS_REMOVED".into());}
            let began=std::time::Instant::now();
            let state_workers=if let Some(e)=payload.get("execution"){
                if e.as_object().is_none_or(|e|![2,4,6,8].contains(&e.len())||!e.contains_key("stateWorkers")||!e.contains_key("statePrefetchYears")||(e.len()>=4&&(!e.contains_key("fixedLayout")||!e.contains_key("nodeSlots")||!e["fixedLayout"].is_boolean()||!matches!(e["nodeSlots"].as_u64(),Some(0|1|32768))))){return Err("V7_STATE_EXECUTION_INVALID".into());}
                if e.as_object().unwrap().len()>=6&&(!e["projectionAggregate"].is_boolean()||!e["projectionDiagnostics"].is_boolean()){return Err("V9_PROJECTION_OPTIONS_INVALID".into());}
                if e.as_object().unwrap().len()==8&&(!e["independentUnitSums"].is_boolean()||!e["annualCheckDiagnostics"].is_boolean()){return Err("V10_CHECK_OPTIONS_INVALID".into());}
                match (e["stateWorkers"].as_u64(),e["statePrefetchYears"].as_u64()){(Some(1),Some(0))=>1,(Some(n),Some(2))if matches!(n,2|4)=>n as usize,_=>return Err("V7_STATE_EXECUTION_INVALID".into())}
            }else{1};
            if run.annual_started{return Err("V5_ANNUAL_ALREADY_STARTED".into());}run.annual_started=true;
            let first=run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?;let s=run.first.storage.as_ref().ok_or("V5_STORAGE_MISSING")?;
            let result=first.storage.as_ref().ok_or("V5_STORAGE_MISSING")?;let p=&run.first.bus;let metadata=metadata.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?;
            validation::first(p,Some(s),Some(result),&first.bus,&run.flag)?;run.first_qualified=true;
            let policy=&payload["policy"];let keys=["operatingYears","initialSoh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode","reserve","minimumSpread"];
            if policy.as_object().is_none_or(|p|p.len()!=keys.len()||keys.iter().any(|k|!p.contains_key(*k))){return Err("V5_LIFECYCLE_FIELDS_INVALID".into());}
            let years=policy["operatingYears"].as_u64().filter(|n|*n>0&&*n<=100).ok_or("COUPLED_PERIOD_INVALID")? as usize;
            let factors=wire::vector(payload,"pvFactors",years)?;if factors.first()!=Some(&exact::integer(1))||factors.iter().any(|q|q<&exact::integer(0)||q>&exact::integer(1)){return Err("COUPLED_ANNUAL_SOURCE_REQUIRED".into());}
            let projector=if let Some(plan)=projection_plan.filter(|p|p.has_annual_basis()){plan}else{Arc::new(projection::Projector::prepare_resident(metadata,p,&first.bus,&run.flag)?)};
            let configuration=result.annual_configuration(s)?;let validator=validation::AnnualChecks::new(task.identity["guardPlaces"].as_u64().unwrap() as u32,policy,configuration)?;
            let mut program=annual_finite::GuardedProgram::from_resident(p,s,result,policy,&run.first.prices,task.identity["guardPlaces"].as_u64().unwrap() as u32)?;
            if let Some(e)=payload.get("execution"){program.execution_options(e["fixedLayout"].as_bool().unwrap_or(false),e["nodeSlots"].as_u64().unwrap_or(0)as usize)?;}
            let setup_ns=began.elapsed().as_nanos();let mark=std::time::Instant::now();
            let (rows,mut output,reuse_stats,[admission_ns,validation_ns,projection_ns])=annual_pipeline(program,validator,p,s,&first.bus,&run.first.prices,&projector,&factors,&run.projection_scale,&run.flag,observe,state_workers,(payload["execution"]["projectionAggregate"].as_bool().unwrap_or(false),payload["execution"]["projectionDiagnostics"].as_bool().unwrap_or(false),payload["execution"]["independentUnitSums"].as_bool().unwrap_or(false),payload["execution"]["annualCheckDiagnostics"].as_bool().unwrap_or(false)))?;
            let pipeline_ns=mark.elapsed().as_nanos();
            let mark=std::time::Instant::now();bus::check_cancel(&run.flag)?;projection::partition_typed_sources_options(&mut output,rows.iter().filter_map(|r|r.remainders.as_ref()).flatten(),&projector.axis,&run.flag,payload["execution"]["independentUnitSums"].as_bool().unwrap_or(false))?;let compact_ns=mark.elapsed().as_nanos();run.rows=rows;run.years=output;run.projector=Some(projector);run.financial_ready=true;
            json!({"generation":generation,"years":years,"constraintsChecked":true,"completeQualification":false,"pipelineStages":3,"projectionWorkers":2,"stateWorkers":state_workers,"statePrefetchPeakYears":reuse_stats["statePrefetchPeakYears"],"reuseStats":reuse_stats,"timingsNanos":{"setup":setup_ns.to_string(),"admission":admission_ns.to_string(),"independentConstraints":validation_ns.to_string(),"projection":projection_ns.to_string(),"pipelineWall":pipeline_ns.to_string(),"compact":compact_ns.to_string()}})
        },
        "session.annual.read"=>{if run.statistical_projection.is_some(){return Err("V12_USE_STATISTICAL_PROJECTION".into());}if !run.financial_ready{return Err("V5_ANNUAL_INCOMPLETE".into());}Value::Array(run.rows.iter().map(annual_finite::YearFacts::to_value).collect())},
        "session.financial.read"|"session.financial.take"=>{let begin=std::time::Instant::now();let prepared=run.financial.is_some();run.prepare_financial_read()?;let build=begin.elapsed().as_nanos();let mark=std::time::Instant::now();let mut v=if operation=="session.financial.take"{run.financial.take()}else{run.financial.clone()}.ok_or("V5_ANNUAL_INCOMPLETE")?;run.read_profile=json!({"operation":operation,"alreadyPrepared":prepared,"buildNanos":build.to_string(),"copyOrMoveNanos":mark.elapsed().as_nanos().to_string(),"deepClone":operation=="session.financial.read"});v["identity"]=run.identity.clone();v["formatVersion"]=if run.statistical_projection.is_some(){6.into()}else{5.into()};v["formalAdmission"]=false.into();v["validationScope"]=if run.statistical_projection.is_some(){"FIRST_YEAR_QUALIFIED_STATISTICAL_LIFETIME"}else{"FIRST_SOC_BUS_AND_ANNUAL_RAW_CONSTRAINTS"}.into();v},
        "session.full.read"=>{
            run.prepare_financial_read()?;
            if let(Some(basis),Some(projected))=(&run.statistics_basis,&run.statistical_projection){
             let f=run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?;
             let p=if let Some(plan)=projection_plan{plan}else{Arc::new(projection::Projector::prepare_metadata(metadata.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?,&run.first.bus,&run.flag)?)};
             let header=&payload["metadata"]["header"];
             statistical_full_header(header,&run.identity,&p.axis)?;
             let mut value=wire::public_result(&payload["metadata"],&run.first.bus,&f.bus,&p,&[],&run.flag)?;
             wire::statistical_model_summaries(&mut value["models"],projected,&run.flag)?;
             value["projection"]=projected.public(basis,true);value["numericRemainders"]=json!([]);
             if projected.years.iter().flat_map(|y|&y.months).flat_map(|m|&m.bands).any(|b|b.values.values().any(Option::is_none)){value["warnings"].as_array_mut().ok_or("ABI_WARNINGS_INVALID")?.push("VALUATION_PRICE_INCOMPLETE".into());}
             object([("identity",run.identity.clone()),("financialView",value),("formalAdmission",false.into())])
            }else{
            let f=run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?;let p=run.projector.as_ref().ok_or("V5_ANNUAL_INCOMPLETE")?;
            let header=&payload["metadata"]["header"];
            if header["requestId"]!=run.identity["requestId"]||header["runId"]!=run.identity["requestId"]||header["inputSha256"]!=run.identity["inputSha256"]||header["timestamps"]!=json!(p.axis){return Err("V5_FULL_RESULT_IDENTITY_INVALID".into());}
            let mut value=wire::public_result(&payload["metadata"],&run.first.bus,&f.bus,p,&run.years,&run.flag)?;
            value["projection"]=json!({"operatingYears":run.years.len(),"years":run.financial.as_ref().ok_or("V5_ANNUAL_INCOMPLETE")?["years"]});
            // wire::public_result already uses the frozen source/sink order.
            object([("identity",run.identity.clone()),("financialView",value),("formalAdmission",false.into())])
            }
        },
        "session.verify"=>{
            if run.statistical_projection.is_some(){return Err("V12_ANNUAL_PHYSICS_REMOVED".into());}
            let first=run.first.retained.as_ref().ok_or("V5_FIRST_MISSING")?;let s=run.first.storage.as_ref().ok_or("V5_STORAGE_MISSING")?;let result=first.storage.as_ref().ok_or("V5_STORAGE_MISSING")?;
            let metadata=metadata.as_ref().ok_or("V5_PROJECTION_ASSETS_MISSING")?;
            let axis=metadata["axis"].as_array().ok_or("V5_AXIS_INVALID")?.iter().map(|s|s.as_str().map(str::to_owned).ok_or("V5_AXIS_INVALID".into())).collect::<Answer<Vec<_>>>()?;
            let prices=metadata["prices"].as_array().ok_or("V5_PRICES_INVALID")?.iter().map(|v|if v.is_null(){Ok(None)}else{wire::q(v).map(Some)}).collect::<Answer<Vec<_>>>()?;
            let rows=payload["rows"].as_array().filter(|r|!r.is_empty()).ok_or("V5_ROWS_INVALID")?;let factors=wire::vector(payload,"pvFactors",rows.len())?;
            let mut checks=validation::AnnualChecks::new(task.identity["guardPlaces"].as_u64().unwrap() as u32,&payload["policy"],result.annual_configuration(s)?)?;
            for (row,factor) in rows.iter().zip(&factors){let saved=row["certificate"].get("sourceNumericRemainders").cloned();let mut row=row.clone();if let Some(cert)=row["certificate"].as_object_mut(){cert.remove("sourceNumericRemainders");}checks.year(&run.first.bus,&run.first.prices,&prices,&axis,s,&mut row,factor,&run.flag)?;if saved.is_some_and(|v|v!=row["certificate"]["sourceNumericRemainders"]){return Err("V5_NUMERIC_TAIL_CHANGED".into());}}
            json!({"generation":generation,"constraintsChecked":true,"completeQualification":false})
        },
        "session.stats"=>json!({"identity":run.identity,"staticPreparations":1,"planPreparations":usize::from(planned),"generation":generation,"typedAssetsRetained":true,"exactRepresentationCounts":exact::representation_stats(),"financialRead":run.read_profile,"statisticsBuilds":run.statistics_builds,"statisticalProjectionRuns":run.statistical_projection_runs}),
        _=>return Err("ABI_UNKNOWN_OPERATION".into())
    };
    bus::check_cancel(&run.flag)?;bus::check_cancel(&task.cancelled)?;
    if task.generation.load(Ordering::Acquire)!=generation{return Err("V5_STALE_GENERATION".into());}Ok(result)
}
#[unsafe(no_mangle)]pub extern "C" fn resident_kernel_version()->u32{4}
#[unsafe(no_mangle)]pub unsafe extern "C" fn resident_kernel_create(ptr:*const u8,len:usize)->u64{
    std::panic::catch_unwind(||unsafe{read_json(ptr,len)}.and_then(new_resident_task)).ok().and_then(Result::ok).unwrap_or(0)
}
#[unsafe(no_mangle)]pub unsafe extern "C" fn resident_kernel_run(id:u64,ptr:*const u8,len:usize)->*mut c_char{
    let mut workspace_generation=None;
    let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||unsafe{read_json(ptr,len)}.and_then(|r|{if r["operation"].as_str().is_some_and(|s|s.starts_with("session.")){workspace_generation=if r["operation"]=="session.begin"||r["operation"]=="session.plan.begin"{r["payload"]["identity"]["generation"].as_u64()}else{r["payload"]["generation"].as_u64()};}execute_resident_task(id,&r)}))).unwrap_or_else(|_|Err("ABI_PANIC".into()));
    let successful=result.is_ok();
    let reply=match result{Ok(v)=>object([("ok",true.into()),("value",v)]),Err(e)=>object([("ok",false.into()),("error",e.into())])};
    let reply=if resident_task(id).map(|t|t.cancelled.load(Ordering::Acquire)).unwrap_or(true){json!({"ok":false,"error":"FORMAL_CANCELLED"})}else{reply};
    let encoded=reply.to_string();
    let encoded=if resident_task(id).map(|t|t.cancelled.load(Ordering::Acquire)).unwrap_or(true){json!({"ok":false,"error":"FORMAL_CANCELLED"}).to_string()}else{encoded};
    let encoded=if successful&&workspace_generation.is_some_and(|g|resident_task(id).map(|t|t.generation.load(Ordering::Acquire)!=g).unwrap_or(true)){json!({"ok":false,"error":"V5_STALE_GENERATION"}).to_string()}else{encoded};
    CString::new(encoded).map(CString::into_raw).unwrap_or(std::ptr::null_mut())
}
#[unsafe(no_mangle)]pub extern "C" fn resident_kernel_cancel(id:u64)->bool{cancel_resident_task(id).is_ok()}
#[unsafe(no_mangle)]pub extern "C" fn resident_kernel_close(id:u64)->bool{close_resident_task(id).is_ok()}

// V5 transport only. Rational identities, operation semantics and complete
// response facts are unchanged; repeated exact values cross the boundary once.
pub fn pool_encode(value:&Value,flag:&AtomicBool)->Answer<Value>{
    use std::collections::BTreeMap;
    fn visit(v:&Value,rows:&mut Vec<Value>,index:&mut BTreeMap<(String,String),usize>,flag:&AtomicBool,n:&mut usize)->Answer<Value>{
        *n+=1;if *n%256==0{bus::check_cancel(flag)?;}
        match v{
            Value::Object(o)=>{
                if o.contains_key("$r"){return Err("V5_RESERVED_ENCODING".into());}
                if o.contains_key("$q"){
                    if o.len()!=1{return Err("V5_POOL_NUMBER_INVALID".into());}
                    let a=o["$q"].as_array().filter(|a|a.len()==2).ok_or("V5_POOL_NUMBER_INVALID")?;
                    let key=(a[0].as_str().ok_or("V5_POOL_NUMBER_INVALID")?.to_owned(),a[1].as_str().ok_or("V5_POOL_NUMBER_INVALID")?.to_owned());
                    let i=if let Some(i)=index.get(&key){*i}else{wire::q(v)?;let i=rows.len();rows.push(json!([key.0,key.1]));index.insert(key,i);i};
                    Ok(json!({"$r":i}))
                }else{o.iter().map(|(k,v)|Ok((k.clone(),visit(v,rows,index,flag,n)?))).collect::<Answer<serde_json::Map<_,_>>>().map(Value::Object)}
            },
            Value::Array(a)=>a.iter().map(|v|visit(v,rows,index,flag,n)).collect::<Answer<Vec<_>>>().map(Value::Array),
            Value::Number(n) if !n.is_i64()&&!n.is_u64()=>Err("V5_POOL_TREE_INVALID".into()),
            _=>Ok(v.clone())
        }
    }
    bus::check_cancel(flag)?;let mut rows=vec![];let tree=visit(value,&mut rows,&mut BTreeMap::new(),flag,&mut 0)?;
    bus::check_cancel(flag)?;Ok(json!({"formatVersion":5,"rationals":rows,"tree":tree}))
}
pub fn pool_decode(value:&Value,flag:&AtomicBool)->Answer<Value>{
    let root=value.as_object().filter(|o|o.len()==3&&o.contains_key("rationals")&&o.contains_key("tree")&&o.get("formatVersion").and_then(Value::as_u64)==Some(5)).ok_or("V5_POOL_FORMAT_INVALID")?;
    let rows=root["rationals"].as_array().ok_or("V5_POOL_TABLE_INVALID")?;let mut numbers=Vec::with_capacity(rows.len());
    for (i,row) in rows.iter().enumerate(){if i%256==0{bus::check_cancel(flag)?;}let q=json!({"$q":row});wire::q(&q)?;numbers.push(q);}
    fn visit(v:&Value,rows:&[Value],flag:&AtomicBool,n:&mut usize)->Answer<Value>{
        *n+=1;if *n%256==0{bus::check_cancel(flag)?;}
        match v{
            Value::Object(o)=>{
                if o.contains_key("$q"){return Err("V5_POOL_UNDECLARED_RATIONAL".into());}
                if let Some(i)=o.get("$r"){
                    if o.len()!=1{return Err("V5_POOL_REFERENCE_INVALID".into());}
                    let i=i.as_u64().and_then(|i|usize::try_from(i).ok()).ok_or("V5_POOL_REFERENCE_INVALID")?;
                    Ok(rows.get(i).ok_or("V5_POOL_REFERENCE_INVALID")?.clone())
                }else{o.iter().map(|(k,v)|Ok((k.clone(),visit(v,rows,flag,n)?))).collect::<Answer<serde_json::Map<_,_>>>().map(Value::Object)}
            },
            Value::Array(a)=>a.iter().map(|v|visit(v,rows,flag,n)).collect::<Answer<Vec<_>>>().map(Value::Array),
            Value::Number(n) if !n.is_i64()&&!n.is_u64()=>Err("V5_POOL_TREE_INVALID".into()),
            _=>Ok(v.clone())
        }
    }
    let result=visit(&root["tree"],&numbers,flag,&mut 0)?;bus::check_cancel(flag)?;Ok(result)
}
#[unsafe(no_mangle)]pub unsafe extern "C" fn resident_kernel_run_pooled(id:u64,ptr:*const u8,len:usize)->*mut c_char{
    let result=std::panic::catch_unwind(||{
        let task=resident_task(id)?;let request=pool_decode(&unsafe{read_json(ptr,len)}?,&task.cancelled)?;
        let value=execute_resident_task(id,&request)?;
        pool_encode(&json!({"ok":true,"value":value}),&task.cancelled)
    }).unwrap_or_else(|_|Err("ABI_PANIC".into()));
    let failed=|error:String|json!({"formatVersion":5,"rationals":[],"tree":{"ok":false,"error":error}});
    let response=match result{Ok(v)=>v,Err(e)=>failed(e)};
    let response=if resident_task(id).map(|t|t.cancelled.load(Ordering::Acquire)).unwrap_or(true){failed("FORMAL_CANCELLED".into())}else{response};
    CString::new(response.to_string()).map(CString::into_raw).unwrap_or(std::ptr::null_mut())
}
