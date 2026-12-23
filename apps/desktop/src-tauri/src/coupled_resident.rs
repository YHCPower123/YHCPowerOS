//! Window-owned fixed-runtime resident transport. No catalogue or database writer.
use serde_json::{json,Value};
use std::{collections::BTreeMap,fs,io::{BufRead,BufReader,Read,Write},path::{Path,PathBuf},process::{Child,ChildStdin,Command,Stdio},sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering},mpsc},time::Duration};
use crate::formal_runtime::{self,CheckedProjectCalculation,FormalChildJob};
const LIMIT:usize=64*1024*1024;
fn invalid()->String{"COUPLED_RESIDENT_REQUEST_INVALID".into()}
fn generic(request:&Value)->bool{request["models"].as_array().is_some_and(|m|m.len()>1)}
fn capacities(request:&Value)->Result<Value,String>{
 let mut values=serde_json::Map::new();
 for model in request["models"].as_array().ok_or_else(invalid)?{
  let code=model["modelCode"].as_str().ok_or_else(invalid)?;
  if let Some(key)=match code{"PV"=>Some("installedCapacityKw"),"WIND"=>Some("capacityKw"),"STORAGE"=>Some("capacityKwh"),_=>None}{values.insert(code.into(),model["input"][key].clone());}
 }Ok(Value::Object(values))
}
fn validate_model_capacities(request:&Value,values:&Value)->Result<(),String>{
 let expected=capacities(request)?;let map=values.as_object().ok_or_else(invalid)?;
 if map.keys().ne(expected.as_object().unwrap().keys())||map.iter().any(|(code,v)|!valid_capacity_literal(v,Some(code))){return Err(invalid());}
 Ok(())
}
fn apply_model_capacities(request:&mut Value,values:&Value)->Result<(),String>{
 validate_model_capacities(request,values)?;
 for model in request["models"].as_array_mut().ok_or_else(invalid)?{
  let code=model["modelCode"].as_str().ok_or_else(invalid)?.to_owned();
  if let Some(key)=match code.as_str(){"PV"=>Some("installedCapacityKw"),"WIND"=>Some("capacityKw"),"STORAGE"=>Some("capacityKwh"),_=>None}{model["input"][key]=values[&code].clone();}
 }Ok(())
}
fn validate_generic_facts(value:&Value,request:&Value,adoption:&str,g:u64,expected_input_sha:&str)->Result<(),String>{
 let identity=&value["publicIdentity"];let facts=&value["facts"];
 if value["format"]!="GENERIC_COUPLED_FACTS_V1"||value["identity"]!=*identity||identity["requestId"]!=request["requestId"]||identity["generation"]!=g||identity["adoptionSha256"]!=adoption||identity["inputSha256"]!=expected_input_sha||facts["runId"]!=identity["requestId"]||facts["requestId"]!=identity["requestId"]||facts["inputSha256"]!=identity["inputSha256"]||facts["context"]!=request["context"]{return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
 let mut codes=request["models"].as_array().ok_or_else(invalid)?.iter().map(|m|m["modelCode"].clone()).collect::<Vec<_>>();codes.sort_by_key(|c|["WIND","PV","STORAGE","DIESEL","CHARGING"].iter().position(|v|c==*v));
 if value["modelCodes"]!=json!(codes)||facts["models"]!=json!(codes.iter().map(|c|json!({"modelCode":c})).collect::<Vec<_>>()){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
  validate_generic_metric_missing(value,&codes)?;validate_policy(&value["numericPolicy"])
}
fn validate_generic_metric_missing(value:&Value,codes:&[Value])->Result<(),String>{
 let Some(missing)=value.get("metricMissingIndexes")else{return Ok(())};
 let invalid=||"COUPLED_RESIDENT_IDENTITY_INVALID".to_owned();let map=missing.as_object().ok_or_else(invalid)?;
 let keys:Vec<_>=codes.iter().filter_map(Value::as_str).filter(|c|matches!(*c,"PV"|"WIND")).collect();
 if map.len()!=keys.len()||keys.iter().any(|c|!map.contains_key(*c)){return Err(invalid());}
 for key in keys{let rows=map[key].as_array().ok_or_else(invalid)?;if rows.len()>8760{return Err(invalid());}let mut seen=std::collections::BTreeSet::new();for row in rows{let n=row.as_u64().filter(|n|*n<8760).ok_or_else(invalid)?;if !seen.insert(n){return Err(invalid());}}}Ok(())
}
#[cfg(test)] mod coupled_read_acceleration_meta_tests{
 use super::*;
 #[test] fn coupled_read_acceleration_meta_is_closed_and_bounded(){
  let codes=vec![json!("WIND"),json!("PV"),json!("STORAGE"),json!("CHARGING")];
  assert!(validate_generic_metric_missing(&json!({}),&codes).is_ok());
  assert!(validate_generic_metric_missing(&json!({"metricMissingIndexes":{"WIND":[],"PV":[0,8759]}}),&codes).is_ok());
  for missing in [Value::Null,json!({"WIND":[]}),json!({"WIND":[],"PV":[],"OTHER":[]}),json!({"WIND":[],"PV":[-1]}),json!({"WIND":[],"PV":[8760]}),json!({"WIND":[],"PV":[1,1]}),json!({"WIND":[],"PV":["1"]})]{assert!(validate_generic_metric_missing(&json!({"metricMissingIndexes":missing}),&codes).is_err());}
 }
}
pub(crate) fn trace_timing(stage:&str,generation:u64,action:&str,detail:Value){
 #[cfg(any(test,feature="loopback-acceptance"))]
 if std::env::var_os("YHC_COUPLED_TRACE").is_some_and(|v|v=="1"){
  eprintln!("COUPLED_RESIDENT_TIMING:{}",json!({"stage":stage,"generation":generation,"action":action,"detail":detail}));
 }
 #[cfg(not(any(test,feature="loopback-acceptance")))]
 let _=(stage,generation,action,detail);
}

fn fields(v:&Value,names:&[&str])->bool{v.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|n|o.contains_key(*n)))}
fn id(v:&Value)->bool{v.as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok())}
fn valid_capacity_literal(v:&Value,model:Option<&str>)->bool{
 let (integers,places)=match model{Some("WIND")=>(24,24),Some("PV")=>(30,4),Some("STORAGE")=>(24,4),None=>(30,24),_=>return false};
 let Some(s)=v.as_str().filter(|s|s.len()<=49)else{return false;};let ps=s.split('.').collect::<Vec<_>>();
 ps.len()<=2&&!ps[0].is_empty()&&ps[0].len()<=integers&&!(ps[0].len()>1&&ps[0].starts_with('0'))&&ps.iter().all(|v|!v.is_empty()&&v.bytes().all(|c|c.is_ascii_digit()))&&ps.get(1).is_none_or(|v|v.len()<=places)&&s.bytes().any(|b|matches!(b,b'1'..=b'9'))
}
pub(crate) fn numeric_policy()->Value{json!({"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"implementationVersion":"V10_SELECTED_20261025"})}
fn storage_capacity_requires_reprepare(request:&Value,capacity:&Value)->bool{
 request["models"].as_array().is_some_and(|models|models.len()==1&&models[0]["modelCode"]=="STORAGE"&&models[0]["input"]["capacityKwh"]!=*capacity&&!(request["contractVersion"]=="1.5.0"&&request["context"]["countryCode"]=="CN"&&request["context"]["projectType"]=="COMMERCIAL_INDUSTRIAL"&&models[0]["input"]["contractVersion"]=="1.2.0"&&models[0]["input"]["operationMode"]=="LOAD"))
}
pub(crate) fn validate_policy(v:&Value)->Result<(),String>{if *v==numeric_policy(){Ok(())}else{Err("COUPLED_RESIDENT_POLICY_INVALID".into())}}
fn advance(epoch:&AtomicU64,g:u64)->Result<(),String>{let prev=epoch.load(Ordering::Acquire);if g<=prev{return Err("FORMAL_CANCELLED".into());}epoch.compare_exchange(prev,g,Ordering::AcqRel,Ordering::Acquire).map(|_|()).map_err(|_|"FORMAL_CANCELLED".into())}
fn same_owner(owner:&str,project:Option<&str>,other:&str,other_project:Option<&str>)->bool{owner==other&&project==other_project}
fn annual_parameters(request:&Value)->Value{
 let models=request["models"].as_array();let pv=models.and_then(|a|a.iter().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND"));let storage=models.and_then(|a|a.iter().find(|m|m["modelCode"]=="STORAGE"));
 let mut life=serde_json::Map::new();for key in ["cycleLife","cyclesPerPercent","replacementMode","sohThreshold"]{life.insert(key.into(),storage.map(|m|m["input"]["lifecycle"][key].clone()).unwrap_or(Value::Null));}
 if let Some(year)=request["statisticalBasis"].get("storageFirstReplacementYear"){life.insert("firstReplacementYear".into(),year.clone());}
 json!({"pvAnnualDegradationRatio":pv.map(|m|m["input"][if m["modelCode"]=="PV"{"projection"}else{"lifecycle"}]["annualDegradationRatio"].clone()).unwrap_or(Value::Null),"storageLifecycle":life})
}
fn validate_annual_parameters(v:&Value)->Result<(),String>{
 let ratio=|q:&Value|crate::simulation_presets::valid_coupled_ratio(q);let positive=|q:&Value|q.as_str().is_some_and(|s|s.len()<=40&&s.split('.').count()<=2&&s.split('.').all(|p|!p.is_empty()&&p.bytes().all(|b|b.is_ascii_digit()))&&s.bytes().any(|b|matches!(b,b'1'..=b'9')));
 let life=&v["storageLifecycle"];let mut life_fields=vec!["cycleLife","cyclesPerPercent","replacementMode","sohThreshold"];if let Some(y)=life.get("firstReplacementYear"){life_fields.push("firstReplacementYear");if y.as_u64().is_none_or(|n|!(2..=100).contains(&n)){return Err(invalid());}}
 if !fields(v,&["pvAnnualDegradationRatio","storageLifecycle"])||!v["pvAnnualDegradationRatio"].is_null()&&(!ratio(&v["pvAnnualDegradationRatio"])||v["pvAnnualDegradationRatio"].as_str().is_some_and(|s|s.starts_with('1')))||!fields(life,&life_fields)||!positive(&life["cycleLife"])||!positive(&life["cyclesPerPercent"])||!positive(&life["sohThreshold"])||!ratio(&life["sohThreshold"])||!matches!(life["replacementMode"].as_str(),Some("SOH_THRESHOLD"|"CUMULATIVE_EFC")){return Err(invalid());}Ok(())
}
fn apply_annual_parameters(request:&mut Value,a:&Value)->Result<(),String>{
 validate_annual_parameters(a)?;if !matches!(request["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){return Err(invalid());}
 for m in request["models"].as_array_mut().ok_or_else(invalid)?{if m["modelCode"]=="PV"{m["input"]["projection"]["annualDegradationRatio"]=a["pvAnnualDegradationRatio"].clone();}if m["modelCode"]=="WIND"{m["input"]["lifecycle"]["annualDegradationRatio"]=a["pvAnnualDegradationRatio"].clone();}if m["modelCode"]=="STORAGE"{for key in ["cycleLife","cyclesPerPercent","replacementMode","sohThreshold"]{m["input"]["lifecycle"][key]=a["storageLifecycle"][key].clone();}}}request["statisticalBasis"].as_object_mut().ok_or_else(invalid)?.remove("storageFirstReplacementYear");if let Some(y)=a["storageLifecycle"].get("firstReplacementYear"){request["statisticalBasis"]["storageFirstReplacementYear"]=y.clone();}Ok(())
}
pub(crate) fn validate_action(action:&str,p:&Value)->Result<(),String>{
 let mut names=match action{"baseline"=>vec!["sessionId","parentGeneration","generation","modelCode","requestId"],"prepare"=>vec!["request","adoptionSha256"],"delta"=>vec!["sessionId","generation","requestId","delta"],"finance"=>vec!["sessionId","generation","request"],"readFull"=>vec!["sessionId","generation","role"],"cancel"=>vec!["sessionId","generation","scope"],"dispose"=>vec!["sessionId"],_=>return Err(invalid())};
 if action=="finance"{if let Some(b)=p.get("financialBinding"){crate::financial_capability::validate_binding_shape(b)?;names.push("financialBinding");}}
 if matches!(action,"finance"|"readFull")&&(p.get("resultScope").is_some()||p.get("parentGeneration").is_some()){
  names.extend(["resultScope","parentGeneration"]);if !matches!(p["resultScope"].as_str(),Some("COMBINED"|"BASELINE_PV"|"BASELINE_WIND"|"BASELINE_STORAGE"|"BASELINE_DIESEL"|"BASELINE_CHARGING"))||p["parentGeneration"].as_u64().is_none_or(|g|g<1||g>9007199254740991){return Err(invalid());}
 }
 if action=="baseline"&&(!id(&p["requestId"])||!matches!(p["modelCode"].as_str(),Some("PV"|"WIND"|"STORAGE"|"DIESEL"|"CHARGING"))||p["parentGeneration"].as_u64().is_none_or(|g|g<1||g>=p["generation"].as_u64().unwrap_or(0))){return Err(invalid());}
 if !fields(p,&names){return Err(invalid());}
 if action=="prepare"{
  let request=&p["request"];let basis=&request["statisticalBasis"];
  if !matches!(request["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||!id(&request["requestId"])||p["adoptionSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err(invalid());}
  validate_policy(&request["numericPolicy"])?;
  if matches!(request["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){
   let mut names=vec!["methodVersion","classification"];
   if basis.get("storageFirstReplacementYear").is_some(){names.push("storageFirstReplacementYear");}
   // The existing v1.5 charging contract carries separate billing bands with
   // SPOT statistics. The unchanged formal-envelope validator checks their full
   // shape and classification next; ingress must not reject this legal member.
   if basis.get("billingClassification").is_some(){
    if request["contractVersion"]!="1.5.0"||request["models"].as_array().is_none_or(|m|!m.iter().any(|v|v["modelCode"]=="CHARGING")){return Err(invalid());}
    names.push("billingClassification");
   }
   if !fields(basis,&names)||basis["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"{return Err(invalid());}
  }
  if let Some(y)=basis.get("storageFirstReplacementYear"){if y.as_u64().is_none_or(|n|!(2..=100).contains(&n)){return Err(invalid());}}
  return Ok(());
 }
 if !id(&p["sessionId"])||action!="dispose"&&p["generation"].as_u64().is_none_or(|g|g<1||g>9007199254740991){return Err(invalid());}
 if action=="delta"{
  if p["delta"].get("modelCapacities").is_some(){
   if !id(&p["requestId"])||!fields(&p["delta"],&["modelCapacities","operatingYears"])||p["delta"]["operatingYears"].as_u64().is_none_or(|n|!(1..=100).contains(&n))||p["delta"]["modelCapacities"].as_object().is_none_or(|m|m.len()>3||m.iter().any(|(k,v)|!valid_capacity_literal(v,Some(k)))){return Err(invalid());}return Ok(());
  }
  let mut names=vec!["installedCapacityKw"];if p["delta"].get("operatingYears").is_some(){names.push("operatingYears");if p["delta"]["operatingYears"].as_u64().is_none_or(|n|n<1||n>100){return Err(invalid());}}
  if let Some(a)=p["delta"].get("annualParameters"){names.push("annualParameters");validate_annual_parameters(a)?;}
  if !id(&p["requestId"])||!fields(&p["delta"],&names){return Err(invalid());}
  if !valid_capacity_literal(&p["delta"]["installedCapacityKw"],None){return Err(invalid());}
 }
 if action=="readFull"&&!matches!(p["role"].as_str(),Some("physical"|"finance"))||action=="cancel"&&!matches!(p["scope"].as_str(),Some("ALL"|"PHYSICAL"|"FINANCE")){return Err(invalid());}Ok(())
}
pub(crate) fn validate_kernel(resources:&Path,expected:&Value)->Result<(),String>{
 let bad=||"COUPLED_RESIDENT_RESOURCE_INVALID".to_owned();
 let root=crate::portable::runtime_path(resources,"load-runtime")?;let path=root.join("coupled-kernel.json");crate::portable::no_link_chain(&path).map_err(|_|bad())?;
 let meta=fs::metadata(&path).map_err(|_|bad())?;if !meta.is_file()||meta.len()>65536{return Err(bad());}
 let actual:Value=serde_json::from_slice(&fs::read(&path).map_err(|_|bad())?).map_err(|_|bad())?;
 if &actual!=expected||!fields(expected,&["schemaVersion","module","abiVersion","policy","file","sizeBytes","sha256","sourceIdentity"])||expected["schemaVersion"]!=1||expected["module"]!="yhc_coupled_formal"||expected["abiVersion"]!=4||expected["file"]!="coupled_kernel.dll" {return Err(bad());}
 validate_policy(&expected["policy"])?;
 let size=expected["sizeBytes"].as_u64().filter(|n|*n>0&&*n<=64*1024*1024).ok_or_else(bad)?;
 for key in ["sha256","sourceIdentity"]{if expected[key].as_str().is_none_or(|v|!crate::portable::valid_hash(v)){return Err(bad());}}
 let dll=root.join("coupled_kernel.dll");crate::portable::no_link_chain(&dll).map_err(|_|bad())?;let meta=fs::metadata(&dll).map_err(|_|bad())?;
 if !meta.is_file()||meta.len()!=size||crate::portable::digest(&fs::read(dll).map_err(|_|bad())?)!=expected["sha256"].as_str().unwrap(){return Err(bad());}Ok(())
}
type Reply=Result<Value,String>;
struct PendingCall{generation:u64,operation:String,reply:mpsc::Sender<Reply>,enqueued:std::time::Instant,started:Option<std::time::Instant>}
fn host_frame_bytes(id:u64,generation:u64,operation:&str,payload:&Value)->Result<Vec<u8>,String>{
 let mut bytes=Vec::with_capacity(1024);
 write!(&mut bytes,"{{\"id\":{id},\"generation\":{generation},\"operation\":").map_err(|_|invalid())?;
 serde_json::to_writer(&mut bytes,operation).map_err(|_|invalid())?;
 bytes.extend_from_slice(b",\"payload\":");
 serde_json::to_writer(&mut bytes,payload).map_err(|_|invalid())?;bytes.push(b'}');
 if bytes.len()>16*1024*1024{return Err(invalid());}Ok(bytes)
}
type Pending=Arc<Mutex<BTreeMap<u64,PendingCall>>>;
pub(crate) struct Host{role:String,stdin:Mutex<Option<ChildStdin>>,child:Mutex<Child>,job:Mutex<Option<FormalChildJob>>,pending:Pending,next:AtomicU64,started:AtomicU64,dead:AtomicBool,lease:AtomicU64}
impl Host{
 pub(crate) fn spawn(resources:&Path,role:&str)->Result<Seat,String>{
  let(exe,dir)=crate::load_runtime::locate_runtime(resources)?;let engine=crate::portable::runtime_path(resources,"load-engine/yhc_load")?;let actual_root=crate::portable::runtime_path(resources,"load-runtime")?.parent().ok_or("COUPLED_RESIDENT_RESOURCE_INVALID")?.to_path_buf();
  let mut c=Command::new(exe);c.current_dir(dir).args(["-B","-I","-S","-X","utf8","-c","import sys;sys.path.append(sys.argv[1]);from yhc_coupled_formal.resident_host import serve;serve(sys.argv[2],sys.argv[3])"]).arg(engine).arg(role).arg(actual_root).env_remove("PYTHONPATH").env_remove("PYTHONHOME").env_remove("PYTHONSTARTUP").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
  #[cfg(windows)]{use std::os::windows::process::CommandExt;c.creation_flags(0x08000000);}
  let mut child=c.spawn().map_err(|_|"COUPLED_RESIDENT_START_FAILED")?;
  let job=match FormalChildJob::attach(&child){Ok(j)=>j,Err(e)=>{let _=child.kill();let _=child.wait();return Err(e);}};
  let stdout=child.stdout.take().ok_or("COUPLED_RESIDENT_PIPE_FAILED")?;let stdin=child.stdin.take().ok_or("COUPLED_RESIDENT_PIPE_FAILED")?;
  let host=Arc::new(Self{role:role.to_owned(),stdin:Mutex::new(Some(stdin)),child:Mutex::new(child),job:Mutex::new(Some(job)),pending:Arc::new(Mutex::new(BTreeMap::new())),next:AtomicU64::new(0),started:AtomicU64::new(0),dead:AtomicBool::new(false),lease:AtomicU64::new(1)});
  let weak=Arc::downgrade(&host);let pending=host.pending.clone();let host_role=role.to_owned();
  std::thread::spawn(move||{
   let mut reader=BufReader::new(stdout);loop{let mut line=Vec::new();let read=reader.by_ref().take((LIMIT+1) as u64).read_until(b'\n',&mut line);
    if read.as_ref().is_err()||matches!(read,Ok(0))||line.len()>LIMIT||line.last()!=Some(&b'\n'){break;}
    let parse_started=std::time::Instant::now();let Ok(mut v)=serde_json::from_slice::<Value>(&line)else{break;};let Some(id)=v["id"].as_u64()else{break;};
    let Ok(mut p)=pending.lock()else{break;};let Some(job)=p.get_mut(&id)else{break;};
    if v["generation"].as_u64()!=Some(job.generation){break;}
    if v["phase"]=="started"{if !fields(&v,&["id","generation","phase","operation"])||v["operation"]!=job.operation{break;}job.started=Some(std::time::Instant::now());trace_timing("host_started",job.generation,&job.operation,json!({"role":host_role,"transportId":id,"sendToStartedMs":job.enqueued.elapsed().as_secs_f64()*1000.}));if let Some(h)=weak.upgrade(){h.started.store(job.generation,Ordering::Release);}continue;}
    let result=if fields(&v,&["id","generation","cancelled"])&&v["cancelled"]==true{Err("FORMAL_CANCELLED".into())}
     else if fields(&v,&["id","generation","error"]){Err(v["error"].as_str().filter(|s|s.len()<=300).unwrap_or("COUPLED_RESIDENT_PROTOCOL_INVALID").to_owned())}
     else if fields(&v,&["id","generation","result","seconds"])&&v["seconds"].as_f64().is_some_and(|v|v.is_finite()&&v>=0.){{trace_timing("host_reply",job.generation,&job.operation,json!({"role":host_role,"transportId":id,"bytes":line.len(),"parseMs":parse_started.elapsed().as_secs_f64()*1000.,"sendToReplyMs":job.enqueued.elapsed().as_secs_f64()*1000.,"observedRunAndReplyMs":job.started.map(|t|t.elapsed().as_secs_f64()*1000.),"hostSeconds":v["seconds"]}));Ok(v.get_mut("result").unwrap().take())}}else{break;};
    let job=p.remove(&id).unwrap();let _=job.reply.send(result);
   }
   if let Some(h)=weak.upgrade(){h.stop();}
  });Ok(Seat{host,lease:1})
 }
 fn send(&self,lease:u64,g:u64,operation:&str,payload:Value)->Result<mpsc::Receiver<Reply>,String>{
  if self.dead.load(Ordering::Acquire){return Err("COUPLED_RESIDENT_CLOSED".into());}
  let id=self.next.fetch_add(1,Ordering::Relaxed)+1;let(tx,rx)=mpsc::channel();self.pending.lock().map_err(|_|invalid())?.insert(id,PendingCall{generation:g,operation:operation.into(),reply:tx,enqueued:std::time::Instant::now(),started:None});
  let encoding_started=std::time::Instant::now();let mut bytes=match host_frame_bytes(id,g,operation,&payload){Ok(v)=>v,Err(e)=>{self.pending.lock().map_err(|_|invalid())?.remove(&id);return Err(e);}};let encoding_ms=encoding_started.elapsed().as_secs_f64()*1000.;
  if bytes.len()>16*1024*1024{self.pending.lock().map_err(|_|invalid())?.remove(&id);return Err(invalid());}bytes.push(b'\n');
  let write_started=std::time::Instant::now();let write={
   let mut pipe=self.stdin.lock().map_err(|_|invalid())?;
   // Compared under the pipe lock: no frame of an ended session can follow
   // the reset that hands this process to the next one.
   if self.lease.load(Ordering::Acquire)!=lease{self.pending.lock().map_err(|_|invalid())?.remove(&id);return Err("COUPLED_RESIDENT_CLOSED".into());}
   if operation=="reset"{self.lease.store(lease+1,Ordering::Release);self.started.store(0,Ordering::Release);}
   pipe.as_mut().ok_or("COUPLED_RESIDENT_CLOSED")?.write_all(&bytes)};
  trace_timing("host_send",g,operation,json!({"role":self.role,"transportId":id,"bytes":bytes.len(),"encodeMs":encoding_ms,"writeAndLockMs":write_started.elapsed().as_secs_f64()*1000.}));
  if write.is_err(){self.stop();return Err("COUPLED_RESIDENT_PIPE_FAILED".into());}Ok(rx)
 }
 fn call(&self,lease:u64,g:u64,operation:&str,payload:Value)->Reply{
  let started=std::time::Instant::now();let rx=self.send(lease,g,operation,payload)?;match rx.recv_timeout(Duration::from_secs(60)){Ok(v)=>{trace_timing("host_call",g,operation,json!({"wallMs":started.elapsed().as_secs_f64()*1000.}));v},Err(_)=>{self.stop();Err("FORMAL_RUNTIME_TIMEOUT".into())}}
 }
 pub(crate) fn stop(&self){
  if self.dead.swap(true,Ordering::AcqRel){return;}
  if let Ok(mut j)=self.job.lock(){j.take();}if let Ok(mut c)=self.child.lock(){let _=c.kill();let _=c.wait();}
  if let Ok(mut i)=self.stdin.lock(){i.take();}if let Ok(mut p)=self.pending.lock(){for(_,job)in std::mem::take(&mut *p){let _=job.reply.send(Err("COUPLED_RESIDENT_CLOSED".into()));}}
 }
}
impl Drop for Host{fn drop(&mut self){self.stop();}}
/// One session's right to use a host process. After a reset the process serves
/// a new seat and every call through the previous seat is refused.
pub(crate) struct Seat{host:Arc<Host>,lease:u64}
impl std::ops::Deref for Seat{type Target=Host;fn deref(&self)->&Host{&self.host}}
impl Seat{
 pub(crate) fn call(&self,g:u64,operation:&str,payload:Value)->Reply{self.host.call(self.lease,g,operation,payload)}
 fn signal(&self,g:u64){let _=self.host.send(self.lease,g,"cancel",json!({}));}
 pub(crate) fn stop(&self){if self.host.lease.load(Ordering::Acquire)==self.lease{self.host.stop();}}
 /// End this session's epoch in the process and take the next seat.
 fn renew(&self)->Option<Seat>{
  if self.call(1,"reset",json!({})).ok()?!=json!({"reset":true}){return None;}Some(Seat{host:self.host.clone(),lease:self.lease+1})
 }
}
/// The last ended session's two processes, kept briefly for the next source
/// edit. They hold loaded modules and pure per-value results, no project state.
struct Parked{resources:PathBuf,manifest:Value,physical:Seat,finance:Seat}
#[derive(Default)]
struct Slot{retiring:usize,epoch:u64,parked:Option<Parked>}
#[derive(Default)]
struct Parking{slot:Mutex<Slot>,changed:std::sync::Condvar}
const PARKED_FOR:Duration=Duration::from_secs(120);
impl Parking{
 fn retire(self:&Arc<Self>,session:&Arc<Session>){
  if session.closed.swap(true,Ordering::AcqRel){return;}
  let epoch={let Ok(mut slot)=self.slot.lock()else{session.stop();return;};slot.retiring+=1;slot.epoch};
  let (parking,session)=(self.clone(),session.clone());
  std::thread::spawn(move||{
   let (finance,physical)=std::thread::scope(|scope|{let physical=scope.spawn(||session.physical.renew());(session.finance.renew(),physical.join().ok().flatten())});
   let parked=match(finance,physical){(Some(finance),Some(physical))=>Some(Parked{resources:session.resources.clone(),manifest:session.manifest.clone(),physical,finance}),_=>{session.stop();None}};
   drop(session);
   let Ok(mut slot)=parking.slot.lock()else{return;};slot.retiring-=1;
   let kept=if slot.epoch==epoch&&slot.parked.is_none(){let host=parked.as_ref().map(|p|Arc::downgrade(&p.physical.host));slot.parked=parked;host}else{if let Some(p)=parked{p.stop();}None};
   parking.changed.notify_all();drop(slot);let waiting=Arc::downgrade(&parking);drop(parking);
   let Some(host)=kept else{return;};std::thread::sleep(PARKED_FOR);
   if let Some(parking)=waiting.upgrade(){if let Ok(mut slot)=parking.slot.lock(){if slot.parked.as_ref().is_some_and(|p|std::ptr::eq(Arc::as_ptr(&p.physical.host),host.as_ptr())){if let Some(p)=slot.parked.take(){p.stop();}}}}
  });
 }
 fn take(&self,resources:&Path,manifest:&Value)->Option<(Seat,Seat)>{
  let slot=self.slot.lock().ok()?;
  let mut slot=self.changed.wait_timeout_while(slot,Duration::from_secs(3),|slot|slot.retiring>0&&slot.parked.is_none()).ok()?.0;
  let parked=slot.parked.take()?;
  if parked.resources!=resources||&parked.manifest!=manifest||parked.physical.dead.load(Ordering::Acquire)||parked.finance.dead.load(Ordering::Acquire){parked.stop();return None;}
  Some((parked.physical,parked.finance))
 }
 fn clear(&self){if let Ok(mut slot)=self.slot.lock(){slot.epoch+=1;if let Some(p)=slot.parked.take(){p.stop();}}}
}
impl Parked{fn stop(&self){self.physical.stop();self.finance.stop();}}
struct BaselineData{parent:u64,generation:u64,original:Value,bound:Value,ready:Value,finance:Option<(u64,Value)>,financial_summary:Option<Value>,full:Option<CheckedProjectCalculation>,full_finance:Option<CheckedProjectCalculation>}
struct Data{original:Value,bound:Value,ready:Option<Value>,finance:Option<Value>,financial_summary:Option<Value>,baselines:BTreeMap<String,BaselineData>}
pub(crate) struct Session{
 generic_identity:Option<formal_runtime::CoupledCapacityIdentity>,
 full_physical:Mutex<Option<(u64,CheckedProjectCalculation)>>,
 #[cfg(test)]full_builds:AtomicU64,
 pub(crate) id:String,pub(crate) owner:String,pub(crate) project:Option<String>,pub(crate) country:String,pub(crate) ticket:u64,
 prepare_id:String,prepared_years:Value,resources:PathBuf,manifest:Value,adoption:String,identity_plan:Mutex<Option<formal_runtime::CoupledResidentIdentity>>,physical:Seat,finance:Seat,physical_epoch:AtomicU64,finance_epoch:AtomicU64,baseline_epoch:AtomicU64,baseline_finance_epoch:AtomicU64,data:Mutex<Data>,closed:AtomicBool,
}
/// Internal IPC value. Shared replies borrow only an already-qualified immutable
/// single-storage/PV/WIND result; serialization keeps the existing JSON response shape.
pub(crate) enum ResidentReply{Owned(Value),SharedPhysical(Arc<Value>)}
impl ResidentReply{
 fn from_checked(checked:&CheckedProjectCalculation)->Self{
  let record=checked.clone().into_shared_record();
  if record["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"{
   Self::SharedPhysical(record)
  }else{Self::Owned(checked.result().clone())}
 }
 fn into_value(self)->Value{match self{Self::Owned(value)=>value,Self::SharedPhysical(record)=>record["result"].clone()}}
}
impl From<Value> for ResidentReply{fn from(value:Value)->Self{Self::Owned(value)}}
impl std::ops::Deref for ResidentReply{
 type Target=Value;
 fn deref(&self)->&Value{match self{Self::Owned(value)=>value,Self::SharedPhysical(record)=>&record["result"]}}
}
impl serde::Serialize for ResidentReply{
 fn serialize<S:serde::Serializer>(&self,serializer:S)->Result<S::Ok,S::Error>{serde::Serialize::serialize(&**self,serializer)}
}
impl std::fmt::Debug for ResidentReply{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{std::fmt::Debug::fmt(&**self,f)}}
impl PartialEq for ResidentReply{fn eq(&self,other:&Self)->bool{**self==**other}}
impl PartialEq<Value> for ResidentReply{fn eq(&self,other:&Value)->bool{**self==*other}}
pub(crate) struct Outcome{pub(crate) value:ResidentReply,pub(crate) record:Option<CheckedProjectCalculation>}
impl Session{
 fn stop(&self){self.closed.store(true,Ordering::Release);self.physical.stop();self.finance.stop();}
 pub(crate) fn current(&self,role:&str,g:u64)->Result<(),String>{if self.closed.load(Ordering::Acquire)||if role=="physical"{self.physical_epoch.load(Ordering::Acquire)!=g}else{self.finance_epoch.load(Ordering::Acquire)!=g}{Err("FORMAL_CANCELLED".into())}else{Ok(())}}

 pub(crate) fn current_operation(&self,action:&str,p:&Value)->Result<(),String>{
  let scope=p["resultScope"].as_str().unwrap_or("COMBINED");let g=p["generation"].as_u64().ok_or_else(invalid)?;
  if action=="baseline"||scope!="COMBINED"{
   let pg=p["parentGeneration"].as_u64().ok_or_else(invalid)?;self.current("physical",pg)?;
   let key=if action=="baseline"{p["modelCode"].as_str().ok_or_else(invalid)?}else{scope.strip_prefix("BASELINE_").ok_or_else(invalid)?};
   let data=self.data.lock().map_err(|_|invalid())?;let b=data.baselines.get(key).ok_or("COUPLED_RESIDENT_BASELINE_REQUIRED")?;
   let expected=if action=="finance"||p["role"]=="finance"{b.finance.as_ref().map(|v|v.0)}else{Some(b.generation)};
   if b.parent!=pg||expected!=Some(g){return Err("FORMAL_CANCELLED".into());}Ok(())
  }else{if let Some(pg)=p["parentGeneration"].as_u64(){self.current("physical",pg)?;}let role=if action=="delta"{"physical"}else if action=="finance"{"finance"}else{p["role"].as_str().ok_or_else(invalid)?};self.current(role,g)}
 }
 fn execute_generic_delta(&self,p:&Value,g:u64)->Result<Outcome,String>{
  let state_started=std::time::Instant::now();
  let mut data=self.data.lock().map_err(|_|invalid())?;
  let delta=&p["delta"];let values=delta.get("modelCapacities").cloned().ok_or_else(invalid)?;
  let years=delta.get("operatingYears").filter(|v|v.as_u64().is_some_and(|n|(1..=100).contains(&n))).ok_or_else(invalid)?.clone();
  // Reject the whole closed edit before changing either owned request/epoch.
  validate_model_capacities(&data.original["payload"],&values)?;validate_model_capacities(&data.bound["payload"],&values)?;
  let expected=self.generic_identity.as_ref().ok_or_else(invalid)?.input_sha(&values)?;
  advance(&self.physical_epoch,g)?;let _=advance(&self.finance_epoch,g);self.finance.signal(g);
  let Data{original,bound,..}=&mut *data;
  for request in [original,bound]{
   apply_model_capacities(&mut request["payload"],&values)?;
   request["requestId"]=p["requestId"].clone();request["payload"]["requestId"]=p["requestId"].clone();
   request["payload"]["overrides"]["operatingYears"]=years.clone();
   for m in request["payload"]["models"].as_array_mut().ok_or_else(invalid)?{let key=if m["modelCode"]=="PV"{"projection"}else{"lifecycle"};if m["input"].get(key).is_some(){m["input"][key]["operatingYears"]=years.clone();}}
  }
  // Retain at most one prior entry per immutable selected model until its new
  // baseline replaces it. Mandatory parent-generation checks reject all old
  // entries; freeing their large fixed sources need not delay current cards.
  data.ready=None;data.finance=None;data.financial_summary=None;
  let payload=&data.bound["payload"];let request=json!({"requestId":payload["requestId"],"context":payload["context"],"models":payload["models"].as_array().ok_or_else(invalid)?.iter().map(|m|json!({"modelCode":m["modelCode"]})).collect::<Vec<_>>()});drop(data);
  trace_timing("resident_generic_state",g,"delta",json!({"stateAndIdentityMs":state_started.elapsed().as_secs_f64()*1000.}));
  let value=self.physical.call(g,"delta",json!({"delta":delta,"requestId":p["requestId"]}))?;self.current("physical",g)?;
  let validation_started=std::time::Instant::now();validate_generic_facts(&value,&request,&self.adoption,g,&expected)?;
  trace_timing("resident_generic_validation",g,"delta",json!({"validationMs":validation_started.elapsed().as_secs_f64()*1000.}));
  self.data.lock().map_err(|_|invalid())?.ready=Some(json!({"publicIdentity":value["publicIdentity"]}));
  Ok(Outcome{value:value.into(),record:None})
 }
 fn execute_baseline(&self,action:&str,p:&Value)->Result<Outcome,String>{
  let g=p["generation"].as_u64().ok_or_else(invalid)?;let pg=p["parentGeneration"].as_u64().ok_or_else(invalid)?;self.current("physical",pg)?;
  let key=if action=="baseline"{p["modelCode"].as_str().ok_or_else(invalid)?}else{p["resultScope"].as_str().and_then(|s|s.strip_prefix("BASELINE_")).ok_or_else(invalid)?};
  let scope=format!("BASELINE_{key}");
  if action=="baseline"{
   if g<=pg{return Err(invalid());}advance(&self.baseline_epoch,g)?;
   let data=self.data.lock().map_err(|_|invalid())?;
   if !matches!(data.bound["payload"]["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||data.ready.as_ref().is_none_or(|v|v["publicIdentity"]["generation"]!=pg){return Err("COUPLED_RESIDENT_PHYSICAL_REQUIRED".into());}
   let subset=|v:&Value|->Result<Value,String>{let mut r=v.clone();r["requestId"]=p["requestId"].clone();r["payload"]["requestId"]=p["requestId"].clone();r["payload"]["models"].as_array_mut().ok_or_else(invalid)?.retain(|m|m["modelCode"]==key);if r["payload"]["models"].as_array().is_none_or(|a|a.len()!=1){return Err(invalid());}isolate_baseline_source_prices(&mut r["payload"],key)?;Ok(r)};
   let original=subset(&data.original)?;let bound=subset(&data.bound)?;drop(data);
   // The host transport uses the qualified parent's generation. The child's
   // independent public generation remains explicit inside the closed payload.
   let v=self.physical.call(pg,"baseline",json!({"modelCode":key,"parentGeneration":pg,"generation":g,"requestId":p["requestId"]}))?;self.current("physical",pg)?;
   if v["format"]=="GENERIC_COUPLED_FACTS_V1"{
    if self.baseline_epoch.load(Ordering::Acquire)!=g||v["resultScope"]!=scope||v["parentGeneration"]!=pg{return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
    validate_generic_facts(&v,&bound["payload"],&self.adoption,g,&formal_runtime::coupled_request_hash(&bound["payload"])?)?;
   }else{
   if self.baseline_epoch.load(Ordering::Acquire)!=g||v["resultScope"]!=scope||v["parentGeneration"]!=pg||v["identity"]!=v["publicIdentity"]||v["identity"]["requestId"]!=p["requestId"]||v["identity"]["generation"]!=g||v["identity"]["adoptionSha256"]!=self.adoption||v["compact"]["identity"]!=v["identity"]||v["compact"]["formatVersion"]!=6||v["compact"]["validationScope"]!="FIRST_YEAR_QUALIFIED_STATISTICAL_LIFETIME"||v["compact"]["numericRemainders"]!=json!([])||v["identity"]["inputSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}validate_policy(&v["numericPolicy"])?;
   }
   if v["modelCodes"]!=json!([key]){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
   self.data.lock().map_err(|_|invalid())?.baselines.insert(key.into(),BaselineData{parent:pg,generation:g,original,bound,ready:v["publicIdentity"].clone(),finance:None,financial_summary:None,full:None,full_finance:None});
   self.current_operation(action,p)?;return Ok(Outcome{value:v.into(),record:None});
  }
  if action=="finance"{
   let request=&p["request"];let mut envelope=json!({"protocolVersion":1,"operation":"MODEL_FINANCIAL_STATEMENTS_V1","requestId":request["requestId"],"payload":request});if let Some(b)=p.get("financialBinding"){if b["runtimeIdentity"]!=crate::financial_capability::digest(&self.manifest)?{return Err("FINANCIAL_RUNTIME_CHANGED".into());}envelope["financialBinding"]=b.clone();}formal_runtime::validate_envelope(&envelope)?;
   {let mut data=self.data.lock().map_err(|_|invalid())?;let b=data.baselines.get_mut(key).ok_or("COUPLED_RESIDENT_BASELINE_REQUIRED")?;
    if b.parent!=pg||request["context"]!=b.bound["payload"]["context"]||request["runIdentity"]["runId"]!=b.ready["requestId"]||request["runIdentity"]["inputSha256"]!=b.ready["inputSha256"]{return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}b.finance=None;b.financial_summary=None;b.full_finance=None;}
   if g<=self.finance_epoch.load(Ordering::Acquire){return Err("FORMAL_CANCELLED".into());}advance(&self.baseline_finance_epoch,g)?;
   let v=self.finance.call(g,"finance",json!({"raw":request,"resultScope":scope}))?;self.current("physical",pg)?;
   if self.baseline_finance_epoch.load(Ordering::Acquire)!=g||v["requestId"]!=request["requestId"]||v["context"]!=request["context"]||v["runIdentity"]!=request["runIdentity"]||v["ledgerId"]!=request["ledger"]["ledgerId"]||v["evaluation"]!=request["evaluation"]||v["evaluationIdentity"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
   {let mut data=self.data.lock().map_err(|_|invalid())?;let b=data.baselines.get_mut(key).ok_or("COUPLED_RESIDENT_BASELINE_REQUIRED")?;if b.parent!=pg{return Err("FORMAL_CANCELLED".into());}b.finance=Some((g,envelope));b.financial_summary=Some(v.clone());}
   self.current_operation(action,p)?;return Ok(Outcome{value:v.into(),record:None});
  }
  if action!="readFull"{return Err(invalid());}self.current_operation(action,p)?;let role=p["role"].as_str().ok_or_else(invalid)?;
  let (original,bound,cached)={let data=self.data.lock().map_err(|_|invalid())?;let b=data.baselines.get(key).ok_or("COUPLED_RESIDENT_BASELINE_REQUIRED")?;
   if role=="physical"{(b.original.clone(),b.bound.clone(),b.full.clone())}else{let e=b.finance.as_ref().ok_or("COUPLED_RESIDENT_FINANCE_REQUIRED")?.1.clone();(e.clone(),e,b.full_finance.clone())}};
  if let Some(record)=cached{return Ok(Outcome{value:record.result().clone().into(),record:Some(record)});}
  let host=if role=="physical"{&self.physical}else{&self.finance};let transport=if role=="physical"{pg}else{self.finance_epoch.load(Ordering::Acquire).max(self.baseline_finance_epoch.load(Ordering::Acquire))};
  let mut value=host.call(transport,"readFull",json!({"resultScope":scope,"generation":g}))?;self.current_operation(action,p)?;
  let result=if role=="physical"{value.get_mut("result").ok_or_else(invalid)?.take()}else{value};
  // Same complete result qualification as the combined path before any record
  // is eligible for the project's receipt registry and immutable archive.
  let record=formal_runtime::checked_resident_record(original,bound,result,&self.manifest)?;self.current_operation(action,p)?;
  {let mut data=self.data.lock().map_err(|_|invalid())?;let b=data.baselines.get_mut(key).ok_or("COUPLED_RESIDENT_BASELINE_REQUIRED")?;if role=="physical"{b.full=Some(record.clone());}else{b.full_finance=Some(record.clone());}}
  Ok(Outcome{value:record.result().clone().into(),record:Some(record)})
 }

 fn pins(&self)->Result<(),String>{
  // Loaded modules/DLL are immutable for this owner. A new manifest invalidates
  // it; hashing the entire loaded runtime on every edit would repeat cold work.
  let path=crate::portable::runtime_path(&self.resources,"load-runtime/formal-runtime/manifest.json")?;crate::portable::no_link_chain(&path)?;
  let meta=fs::metadata(&path).map_err(|_|"COUPLED_RESIDENT_RESOURCE_INVALID")?;if !meta.is_file()||meta.len()>65536{return Err("COUPLED_RESIDENT_RESOURCE_INVALID".into());}
  let v:Value=serde_json::from_slice(&fs::read(path).map_err(|_|"COUPLED_RESIDENT_RESOURCE_INVALID")?).map_err(|_|"COUPLED_RESIDENT_RESOURCE_INVALID")?;
  if v!=self.manifest{self.stop();return Err("COUPLED_RESIDENT_RESOURCE_CHANGED".into());}Ok(())
 }
 pub(crate) fn execute(&self,action:&str,p:&Value)->Result<Outcome,String>{
  self.pins()?;let g=p["generation"].as_u64().ok_or_else(invalid)?;
  if p["resultScope"]=="COMBINED"{self.current("physical",p["parentGeneration"].as_u64().ok_or_else(invalid)?)?;}
  if action=="baseline"||p.get("resultScope").is_some_and(|s|s!="COMBINED"){return self.execute_baseline(action,p);}
  if action=="cancel"{if matches!(p["scope"].as_str(),Some("ALL"|"FINANCE")){let _=advance(&self.baseline_finance_epoch,g);let mut data=self.data.lock().map_err(|_|invalid())?;for b in data.baselines.values_mut(){b.finance=None;b.financial_summary=None;b.full_finance=None;}}for(role,e,h)in [("PHYSICAL",&self.physical_epoch,&self.physical),("FINANCE",&self.finance_epoch,&self.finance)]{if p["scope"]=="ALL"||p["scope"]==role{advance(e,g)?;h.signal(g);}}return Ok(Outcome{value:json!({"cancelled":true}).into(),record:None});}
  let value=match action{
   "delta"=>{
    let generic_path={let data=self.data.lock().map_err(|_|invalid())?;generic(&data.bound["payload"])};if generic_path{return self.execute_generic_delta(p,g);}
    // Storage capacity owns power, SOC and source assets. Reject a stale epoch
    // before changing request identity; the frontend prepares the new assets.
    {let data=self.data.lock().map_err(|_|invalid())?;let models=data.bound["payload"]["models"].as_array().ok_or_else(invalid)?;
       let model=models.iter().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND").unwrap_or(&models[0]);
       if !valid_capacity_literal(&p["delta"]["installedCapacityKw"],model["modelCode"].as_str()){return Err(invalid());}
     if storage_capacity_requires_reprepare(&data.bound["payload"],&p["delta"]["installedCapacityKw"]){return Err("V6_SHARED_INPUT_REPREPARATION_REQUIRED".into());}}
    advance(&self.physical_epoch,g)?;let _=advance(&self.finance_epoch,g);self.finance.signal(g);let state_started=std::time::Instant::now();let mut data=self.data.lock().map_err(|_|invalid())?;let lock_ms=state_started.elapsed().as_secs_f64()*1000.;
    let annual_changed=p["delta"].get("annualParameters").is_some_and(|a|annual_parameters(&data.bound["payload"])!=*a);
    for key in ["original","bound"]{let request=if key=="original"{&mut data.original}else{&mut data.bound};request["requestId"]=p["requestId"].clone();request["payload"]["requestId"]=p["requestId"].clone();if let Some(a)=p["delta"].get("annualParameters"){apply_annual_parameters(&mut request["payload"],a)?;}
     let pv=request["payload"]["models"].as_array_mut().ok_or_else(invalid)?.iter_mut().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND"||m["modelCode"]=="STORAGE").ok_or_else(invalid)?;let capacity_key=if pv["modelCode"]=="PV"{"installedCapacityKw"}else if pv["modelCode"]=="STORAGE"{"capacityKwh"}else{"capacityKw"};pv["input"][capacity_key]=p["delta"]["installedCapacityKw"].clone();
     {let n=p["delta"].get("operatingYears").unwrap_or(&self.prepared_years);request["payload"]["overrides"]["operatingYears"]=n.clone();for m in request["payload"]["models"].as_array_mut().ok_or_else(invalid)?{let key=if m["modelCode"]=="PV"{"projection"}else{"lifecycle"};if m["input"].get(key).is_some(){m["input"][key]["operatingYears"]=n.clone();}}}
    }
    data.baselines.clear();data.ready=None;data.finance=None;data.financial_summary=None;let expected={let mut plan=self.identity_plan.lock().map_err(|_|invalid())?;if annual_changed{*plan=Some(formal_runtime::CoupledResidentIdentity::prepare(&data.bound["payload"])?);}plan.as_ref().ok_or_else(invalid)?.input_sha(&p["delta"]["installedCapacityKw"])?};let statistical=matches!(data.bound["payload"]["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"));drop(data);trace_timing("resident_state",g,action,json!({"lockWaitMs":lock_ms,"stateAndIdentityMs":state_started.elapsed().as_secs_f64()*1000.-lock_ms}));self.current("physical",g)?;
    let v=self.physical.call(g,"delta",json!({"delta":p["delta"],"requestId":p["requestId"]}))?;self.current("physical",g)?;
    if v["publicIdentity"]["inputSha256"]!=expected||v["publicIdentity"]["requestId"]!=p["requestId"]||v["publicIdentity"]["generation"]!=g||v["publicIdentity"]["adoptionSha256"]!=self.adoption||v["compact"]["identity"]!=v["identity"]||v["compact"]["formatVersion"]!=if statistical{6}else{5}||v["compact"]["validationScope"]!=if statistical{"FIRST_YEAR_QUALIFIED_STATISTICAL_LIFETIME"}else{"FIRST_SOC_BUS_AND_ANNUAL_RAW_CONSTRAINTS"}||statistical&&(v["compact"]["annualMethodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"||v["compact"]["numericRemainders"]!=json!([])) {return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}validate_policy(&v["numericPolicy"])?;
    {let data=self.data.lock().map_err(|_|invalid())?;let codes=data.bound["payload"]["models"].as_array().ok_or_else(invalid)?.iter().map(|m|m["modelCode"].clone()).collect::<Vec<_>>();if v["modelCodes"]!=json!(codes){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}}
    formal_runtime::validate_key_metrics(&v["keyMetrics"])?;if v["keyMetrics"]["identity"]!=v["publicIdentity"]{return Err("KEY_METRICS_INVALID".into());}
    self.data.lock().map_err(|_|invalid())?.ready=Some(json!({"publicIdentity":v["publicIdentity"],"keyMetrics":v["keyMetrics"]}));v
   },
   "finance"=>{
    let request=&p["request"];let validation_started=std::time::Instant::now();let mut envelope=json!({"protocolVersion":1,"operation":"MODEL_FINANCIAL_STATEMENTS_V1","requestId":request["requestId"],"payload":request});if let Some(b)=p.get("financialBinding"){if b["runtimeIdentity"]!=crate::financial_capability::digest(&self.manifest)?{return Err("FINANCIAL_RUNTIME_CHANGED".into());}envelope["financialBinding"]=b.clone();}formal_runtime::validate_envelope(&envelope)?;trace_timing("resident_financial_input",g,action,json!({"validationMs":validation_started.elapsed().as_secs_f64()*1000.}));
    let data=self.data.lock().map_err(|_|invalid())?;let ready=data.ready.as_ref().ok_or("COUPLED_RESIDENT_PHYSICAL_REQUIRED")?;
    if request["context"]!=data.bound["payload"]["context"]||request["runIdentity"]["runId"]!=ready["publicIdentity"]["requestId"]||request["runIdentity"]["inputSha256"]!=ready["publicIdentity"]["inputSha256"]{return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}drop(data);
    advance(&self.finance_epoch,g)?;self.data.lock().map_err(|_|invalid())?.finance=None;
    let v=self.finance.call(g,"finance",json!({"raw":request}))?;self.current("finance",g)?;
    if v["requestId"]!=request["requestId"]||v["context"]!=request["context"]||v["runIdentity"]!=request["runIdentity"]||v["ledgerId"]!=request["ledger"]["ledgerId"]||v["evaluation"]!=request["evaluation"]||v["evaluationIdentity"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}
    {let mut data=self.data.lock().map_err(|_|invalid())?;data.finance=Some(envelope);data.financial_summary=Some(v.clone());}v
   },
   "readFull"=>{
    let role=p["role"].as_str().ok_or_else(invalid)?;self.current(role,g)?;
    let mut full_guard=if role=="physical"{Some(self.full_physical.lock().map_err(|_|invalid())?)}else{None};
    self.current(role,g)?;
    if let Some(guard)=full_guard.as_ref(){if let Some((generation,record))=guard.as_ref(){if *generation==g{let record=record.clone();drop(full_guard);let value=ResidentReply::from_checked(&record);self.current(role,g)?;return Ok(Outcome{value,record:Some(record)});}}}

    let host=if role=="physical"{&self.physical}else{&self.finance};let transport=if role=="physical"{g}else{g.max(self.baseline_finance_epoch.load(Ordering::Acquire))};let mut v=host.call(transport,"readFull",if transport==g{json!({})}else{json!({"resultScope":"COMBINED","generation":g})})?;self.current(role,g)?;
    let data=self.data.lock().map_err(|_|invalid())?;
    let(original,bound,result)=if role=="physical"{if v["identity"]!=data.ready.as_ref().ok_or("COUPLED_RESIDENT_PHYSICAL_REQUIRED")?["publicIdentity"]{return Err("COUPLED_RESIDENT_IDENTITY_INVALID".into());}(data.original.clone(),data.bound.clone(),v.get_mut("result").ok_or_else(invalid)?.take())}else{let e=data.finance.as_ref().ok_or("COUPLED_RESIDENT_FINANCE_REQUIRED")?;(e.clone(),e.clone(),v)};
    let display=if role=="physical"{data.ready.as_ref().and_then(|v|v.get("keyMetrics")).cloned()}else{data.financial_summary.clone()};
    drop(data);let mut record=formal_runtime::checked_resident_record(original,bound,result,&self.manifest)?;if let Some(display)=display{record=record.with_display(display)?;}self.current(role,g)?;
    if let Some(guard)=full_guard.as_mut(){**guard=Some((g,record.clone()));#[cfg(test)]self.full_builds.fetch_add(1,Ordering::AcqRel);}
    drop(full_guard);let value=ResidentReply::from_checked(&record);self.current(role,g)?;return Ok(Outcome{value,record:Some(record)});
   },_=>return Err(invalid())};Ok(Outcome{value:value.into(),record:None})
 }
}
impl Drop for Session{fn drop(&mut self){self.stop();}}
#[derive(Default)]
pub(crate) struct ResidentJobs{sessions:Mutex<BTreeMap<String,Arc<Session>>>,parking:Arc<Parking>}
impl ResidentJobs{
 pub(crate) fn cleanup(&self,owner:&str,id:&str,action:&str,p:&Value)->Result<Value,String>{
  let s=self.sessions.lock().map_err(|_|invalid())?.get(owner).filter(|s|s.id==id).cloned().ok_or("COUPLED_RESIDENT_OWNER_INVALID")?;
  if action=="dispose"{
   let removed={let mut sessions=self.sessions.lock().map_err(|_|invalid())?;if sessions.get(owner).is_some_and(|current|current.id==id){sessions.remove(owner)}else{None}};
   if let Some(session)=removed{self.parking.retire(&session);}Ok(json!({"closed":true}))
  }else{s.execute(action,p).map(|v|v.value.into_value())}
 }
 pub(crate) fn get(&self,owner:&str,project:Option<&str>,id:&str)->Result<Arc<Session>,String>{self.sessions.lock().map_err(|_|invalid())?.get(owner).filter(|s|s.id==id&&same_owner(&s.owner,s.project.as_deref(),owner,project)&&!s.closed.load(Ordering::Acquire)).cloned().ok_or_else(||"COUPLED_RESIDENT_OWNER_INVALID".into())}
 pub(crate) fn cancel(&self,owner:&str,request_id:Option<&str>){if let Ok(mut sessions)=self.sessions.lock(){if sessions.get(owner).is_some_and(|s|request_id.is_none_or(|id|id==s.prepare_id)){if let Some(s)=sessions.remove(owner){if request_id.is_some(){self.parking.retire(&s);}else{s.stop();}}}}if request_id.is_none(){self.parking.clear();}}
 pub(crate) fn cancel_all(&self){if let Ok(mut s)=self.sessions.lock(){for(_,v)in std::mem::take(&mut *s){v.stop();}}self.parking.clear();}
 pub(crate) fn prepare(&self,resources:PathBuf,owner:String,project:Option<String>,country:String,ticket:u64,original:Value,bound:Value,adoption:String,cancelled:Arc<AtomicBool>)->Result<Value,String>{
  self.prepare_with_saved(resources,owner,project,country,ticket,original,bound,adoption,cancelled,None)
 }
 pub(crate) fn prepare_with_saved(&self,resources:PathBuf,owner:String,project:Option<String>,country:String,ticket:u64,original:Value,bound:Value,adoption:String,cancelled:Arc<AtomicBool>,saved_first:Option<Value>)->Result<Value,String>{
  // A generic source epoch prepares each professional module itself. Saved
  // coupled consumption cannot stand in for original available generation.
  let saved_first=if generic(&bound["payload"]){None}else{saved_first};
  if cancelled.load(Ordering::Acquire){return Err("FORMAL_CANCELLED".into());}
  let setup_started=std::time::Instant::now();let manifest=formal_runtime::resident_runtime_manifest(&resources)?;let manifest_ms=setup_started.elapsed().as_secs_f64()*1000.;let identity_started=std::time::Instant::now();let identity_plan=if generic(&bound["payload"]){None}else{Some(formal_runtime::CoupledResidentIdentity::prepare(&bound["payload"])?) };let generic_identity=if generic(&bound["payload"]){Some(formal_runtime::CoupledCapacityIdentity::prepare(&bound["payload"])?) }else{None};let identity_ms=identity_started.elapsed().as_secs_f64()*1000.;let spawn_started=std::time::Instant::now();
  let previous=self.sessions.lock().map_err(|_|invalid())?.remove(&owner);if let Some(old)=previous{self.parking.retire(&old);}
  let parked=self.parking.take(&resources,&manifest);let reused=parked.is_some();
  let (physical,finance)=match parked{Some(seats)=>seats,None=>{let physical=Host::spawn(&resources,"physical")?;match Host::spawn(&resources,"finance"){Ok(v)=>(physical,v),Err(e)=>{physical.stop();return Err(e);}}}};
  trace_timing("resident_prepare_setup",1,"prepare",json!({"reusedProcess":reused,"manifestMs":manifest_ms,"identityPlanMs":identity_ms,"spawnMs":spawn_started.elapsed().as_secs_f64()*1000.}));
  let session=Arc::new(Session{generic_identity,full_physical:Mutex::new(None),#[cfg(test)]full_builds:AtomicU64::new(0),id:uuid::Uuid::new_v4().to_string(),owner:owner.clone(),project,country,ticket,prepare_id:original["requestId"].as_str().ok_or_else(invalid)?.into(),prepared_years:bound["payload"]["overrides"].get("operatingYears").unwrap_or(&bound["payload"]["profile"]["configuration"]["parameters"]["operatingYears"]).clone(),resources,manifest,adoption:adoption.clone(),identity_plan:Mutex::new(identity_plan),physical,finance,physical_epoch:AtomicU64::new(1),finance_epoch:AtomicU64::new(1),baseline_epoch:AtomicU64::new(1),baseline_finance_epoch:AtomicU64::new(1),data:Mutex::new(Data{original,bound:bound.clone(),ready:None,finance:None,financial_summary:None,baselines:BTreeMap::new()}),closed:AtomicBool::new(false)});
  if let Some(old)=self.sessions.lock().map_err(|_|invalid())?.insert(owner.clone(),session.clone()){self.parking.retire(&old);}
  if cancelled.load(Ordering::Acquire){session.stop();return Err("FORMAL_CANCELLED".into());}
  let phy=session.clone();let raw=bound["payload"].clone();let a=adoption.clone();let task=std::thread::spawn(move||{let mut payload=json!({"raw":raw,"adoptionSha256":a});if let Some(seed)=saved_first{payload["savedFirstPv"]=seed;}phy.physical.call(1,"prepare",payload)});
  let f=session.finance.call(1,"prepare",json!({}));let p=task.join().map_err(|_|"COUPLED_RESIDENT_START_FAILED".to_owned()).and_then(|v|v);
  if let Err(e)=f.and(p){session.stop();return Err(e);}
  session.current("physical",1)?;session.current("finance",1)?;Ok(json!({"sessionId":session.id,"ready":true}))
 }
}
#[cfg(test)]
#[path="coupled_resident_tests.rs"]mod tests;


#[cfg(test)]mod r33_host_frame_tests{
 use super::*;
 #[test]fn r33_host_frame_keeps_identity_escaping_and_exact_payload(){
  let payload=json!({"text":"中文\n\"","q":{"numerator":"100000000000000000001","denominator":"3"},"values":[null,true,"0.0015"]});
  let bytes=host_frame_bytes(7,9,"delta",&payload).unwrap();
  let value:Value=serde_json::from_slice(&bytes).unwrap();
  assert_eq!(value,json!({"id":7,"generation":9,"operation":"delta","payload":payload}));
  assert!(host_frame_bytes(1,1,"prepare",&Value::String("x".repeat(16*1024*1024))).is_err());
 }
}

fn isolate_baseline_source_prices(payload:&mut Value,code:&str)->Result<(),String>{
 if let Some(basis)=payload.get_mut("statisticalBasis").and_then(Value::as_object_mut){if code!="STORAGE"{basis.remove("storageFirstReplacementYear");}if code!="CHARGING"{basis.remove("billingClassification");}}
 if let Some(valuation)=payload.get_mut("valuation").and_then(Value::as_object_mut){
  if let Some(mut prices)=valuation.remove("renewableStoragePricesCnyPerKwh"){
   let prices=prices.as_object_mut().ok_or_else(invalid)?;prices.retain(|key,_|key==code);
   if !prices.is_empty(){valuation.insert("renewableStoragePricesCnyPerKwh".into(),Value::Object(prices.clone()));}
  }
 }Ok(())
}
#[cfg(test)]mod renewable_baseline_tests{
 use super::*;
 #[test]fn source_costs_follow_only_the_selected_baseline(){
  let parent=json!({"valuation":{"sourceIdentity":"x","priceCnyPerKwh":["0.684"],"renewableStoragePricesCnyPerKwh":{"PV":"0.1385","WIND":"0.2"}}});
  for code in ["PV","WIND","STORAGE"]{let mut child=parent.clone();isolate_baseline_source_prices(&mut child,code).unwrap();
   if code=="STORAGE"{assert!(child["valuation"].get("renewableStoragePricesCnyPerKwh").is_none());}
   else{assert_eq!(child["valuation"]["renewableStoragePricesCnyPerKwh"].as_object().unwrap().len(),1);assert_eq!(child["valuation"]["renewableStoragePricesCnyPerKwh"][code],parent["valuation"]["renewableStoragePricesCnyPerKwh"][code]);}
   assert_eq!(child["valuation"]["priceCnyPerKwh"],parent["valuation"]["priceCnyPerKwh"]);
  }assert_eq!(parent["valuation"]["renewableStoragePricesCnyPerKwh"].as_object().unwrap().len(),2);
 }
}
