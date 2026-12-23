//! Request-local V3 annual experiment; the original annual module is its oracle.
use crate::{annual,exact::{Answer,Q,integer},finite::Finite,wire,bus::check_cancel};
use num_bigint::BigInt;
use num_traits::Zero;
use serde_json::{Value,json};
use std::{collections::{BTreeMap,BTreeSet},sync::atomic::AtomicBool,cell::{Cell,RefCell}};
use crate::finite::Bounded;

use std::sync::Arc;
pub const LIFE_FIELDS:[&str;5]=["startSoh","endSoh","energyFactor","cycles","cumulativeCycles"];
#[derive(Clone)]
pub struct WorkProof{pub units:BigInt,pub low:BigInt,pub high:BigInt}
impl WorkProof{
 fn from_bound(q:&Bounded)->Self{Self{units:q.units.clone(),low:q.low.clone(),high:q.high.clone()}}
 fn value(&self)->Value{json!({"units":self.units.to_string(),"low":self.low.to_string(),"high":self.high.to_string()})}
}
#[derive(Clone)]
pub struct PathFact{pub source:usize,pub charge:usize,pub discharge:usize,pub ac:Q,pub delivered:Q,pub residual:Q,pub source_bounds:[BigInt;2],pub delivered_bounds:[BigInt;2]}
impl PathFact{
 fn value(&self,with_proof:bool)->Value{
  let mut row=json!({"source":(["WIND","PV","GRID"][self.source]),"chargeIndex":self.charge,"dischargeIndex":self.discharge,"sourceAcKwh":wire::out(&self.ac),"deliveredKwh":wire::out(&self.delivered),"deliveries":{"BASE_LOAD":wire::out(&self.delivered),"CHARGING":wire::out(&integer(0)),"GRID":wire::out(&integer(0))}});
  if with_proof{let o=row.as_object_mut().unwrap();o.insert("numericResidual".into(),wire::out(&self.residual));o.insert("sourceWorkBounds".into(),json!(self.source_bounds.map_ref_string()));o.insert("deliveredWorkBounds".into(),json!(self.delivered_bounds.map_ref_string()));}row
 }
 fn proof(&self)->Value{json!({"source":(["WIND","PV","GRID"][self.source]),"chargeIndex":self.charge,"dischargeIndex":self.discharge,"numericResidual":wire::out(&self.residual),"sourceWorkBounds":self.source_bounds.map_ref_string(),"deliveredWorkBounds":self.delivered_bounds.map_ref_string()})}
}
trait BoundStrings{fn map_ref_string(&self)->[String;2];}
impl BoundStrings for [BigInt;2]{fn map_ref_string(&self)->[String;2]{[self[0].to_string(),self[1].to_string()]}}
#[derive(Clone)]
pub struct TrimFact{pub charge:usize,pub source:usize,pub before:BigInt,pub after:BigInt,pub cap_low:BigInt}
impl TrimFact{fn value(&self)->Value{json!({"chargeIndex":self.charge,"source":(["WIND","PV","GRID"][self.source]),"beforeUnits":self.before.to_string(),"afterUnits":self.after.to_string(),"rawCapLowerUnits":self.cap_low.to_string()})}}
#[derive(Clone)]
pub struct BindingFact{pub charge:usize,pub work:BigInt,pub cap_low:BigInt,pub cap_high:BigInt,pub demand_low:BigInt,pub demand_high:BigInt,pub equal:bool}
impl BindingFact{fn value(&self)->Value{json!({"chargeIndex":self.charge,"source":"PV","workingUnits":self.work.to_string(),"capLowUnits":self.cap_low.to_string(),"capHighUnits":self.cap_high.to_string(),"demandLowUnits":self.demand_low.to_string(),"demandHighUnits":self.demand_high.to_string(),"equalReference":self.equal})}}
#[derive(Clone)]
pub struct NumericRemainder{pub year:usize,pub month:String,pub hour:usize,pub sink:usize,pub raw:Q,pub work:Q,pub energy:Q,pub value:Option<Q>}
impl NumericRemainder{pub fn to_value(&self,cash_flags:bool)->Value{let mut row=json!({"year":self.year,"month":self.month,"hour":self.hour,"source":"PV","sink":if self.sink==3{"GRID"}else{"CURTAILMENT"},"rawCapKwh":wire::out(&self.raw),"workingChargeKwh":wire::out(&self.work),"energyKwh":wire::out(&self.energy),"valuationCny":self.value.as_ref().map(wire::out)});if cash_flags{row["isCashIncome"]=false.into();row["isPhysicalLoss"]=false.into();}row}}
#[derive(Clone)]
pub struct AdmissionFacts{pub paths:Vec<PathFact>,pub charges:[Q;3],pub discharge:Q,pub residual:Q,pub trims:Vec<TrimFact>,pub bindings:Vec<BindingFact>}
impl AdmissionFacts{
 fn to_value(&self)->Value{crate::object([("paths",Value::Array(self.paths.iter().map(|p|p.value(true)).collect())),("chargeBySourceKwh",self.charge_value()),("dischargeKwh",wire::out(&self.discharge)),("numericResidual",wire::out(&self.residual)),("constraintTrims",Value::Array(self.trims.iter().map(TrimFact::value).collect())),("sourceCapBindings",Value::Array(self.bindings.iter().map(BindingFact::value).collect())),("stateCache",json!([])),("scope","ANNUAL_ADMISSION_GUARDS_ONLY_NOT_FULL_LIFETIME_QUALIFICATION".into())])}
 fn charge_value(&self)->Value{json!({"WIND":wire::out(&self.charges[0]),"PV":wire::out(&self.charges[1]),"GRID":wire::out(&self.charges[2])})}
}
#[derive(Clone)]
pub struct YearFacts{pub year:usize,pub configuration:usize,pub values:[Q;5],pub proofs:[WorkProof;5],pub replaced:bool,pub replacement_next:bool,pub source_limited:bool,pub initial_inventory:Q,pub admission:AdmissionFacts,pub guard_places:u32,pub first_configuration:Option<Arc<Value>>,pub remainders:Option<Vec<NumericRemainder>>}
impl YearFacts{
 pub fn lifecycle_value(&self)->Value{
  let mut value=serde_json::Map::new();for (name,q) in LIFE_FIELDS.iter().zip(&self.values){value.insert((*name).into(),wire::out(q));}
  value.insert("initialInventoryDischargeKwh".into(),wire::out(&self.initial_inventory));
  for (name,q) in [("replacedAtStart",self.replaced),("replacementNextYear",self.replacement_next),("sourceLimited",self.source_limited)]{value.insert(name.into(),q.into());}Value::Object(value)
 }
 pub fn to_value(&self)->Value{
  let mut certificate=serde_json::Map::new();certificate.insert("year".into(),self.year.into());certificate.insert("guardPlaces".into(),self.guard_places.into());
  for (name,proof) in LIFE_FIELDS.iter().zip(&self.proofs){certificate.insert((*name).into(),proof.value());}
  certificate.insert("numericResidual".into(),wire::out(&self.admission.residual));
  certificate.insert("constraintTrims".into(),if self.year==1{Value::Null}else{Value::Array(self.admission.trims.iter().map(TrimFact::value).collect())});
  certificate.insert("sourceCapBindings".into(),if self.year==1{Value::Null}else{Value::Array(self.admission.bindings.iter().map(BindingFact::value).collect())});
  certificate.insert("paths".into(),Value::Array(self.admission.paths.iter().map(PathFact::proof).collect()));
  if let Some(tails)=&self.remainders{certificate.insert("sourceNumericRemainders".into(),Value::Array(tails.iter().map(|r|r.to_value(false)).collect()));}
  let mut row=serde_json::Map::new();row.insert("year".into(),self.year.into());row.insert("configurationId".into(),self.configuration.into());
  for (name,value) in LIFE_FIELDS.iter().zip(&self.values){row.insert((*name).into(),wire::out(value));}
  for (name,value) in [("replacedAtStart",self.replaced),("replacementNextYear",self.replacement_next),("sourceLimited",self.source_limited)]{row.insert(name.into(),value.into());}
  row.insert("initialInventoryDischargeKwh".into(),if let Some(first)=&self.first_configuration{first["initialInventoryDischargeKwh"].clone()}else{wire::out(&self.initial_inventory)});row.insert("dischargeKwh".into(),if let Some(first)=&self.first_configuration{first["firstDischargeKwh"].clone()}else{wire::out(&self.admission.discharge)});row.insert("chargeBySourceKwh".into(),if let Some(first)=&self.first_configuration{first["firstChargeBySourceKwh"].clone()}else{self.admission.charge_value()});
  row.insert("paths".into(),if let Some(first)=&self.first_configuration{first["repeatablePaths"].clone()}else{Value::Array(self.admission.paths.iter().map(|p|p.value(false)).collect())});
  row.insert("certificate".into(),Value::Object(certificate));Value::Object(row)
 }
}

// V4 is intentionally separate: V3's private operation semantics are retained.
#[derive(Clone)]
struct GuardState{surplus:Bounded,base:Bounded,space:Bounded,headroom:Bounded}
#[derive(Clone)]
struct GuardAtom{pv:Bounded,base:Bounded,import:Bounded}
// Only source-state algebra crosses threads. Lifecycle, FIFO and admission do not.
struct PreparedSourcePlan{f:Finite,onsite:bool,reserve:Bounded,atoms:BTreeMap<usize,GuardAtom>,years:Vec<(Q,Bounded,Arc<Vec<usize>>) >}
pub struct PreparedSourceStates{year:usize,factor:Q,states:BTreeMap<usize,GuardState>}
fn prepared_state(f:&Finite,onsite:bool,index:usize,a:&GuardAtom,factor:&Bounded,reserve:&Bounded)->Answer<GuardState>{
 let base=a.base.clone();let available=f.bound_mul(&a.pv,factor)?;
 let direct=if onsite{f.bound_min(&available,&base).map_err(|e|format!("{e}|state.directBase:atom={index}|left=[{},{},{}]|right=[{},{},{}]",available.units,available.low,available.high,base.units,base.low,base.high))?}else{f.bound(&integer(0))?};
 let surplus=if onsite{f.bound_positive(&f.bound_sub(&available,&direct)?)?}else{f.bound(&integer(0))?};
 let base=f.bound_sub(&base,&direct)?;let space=f.bound_positive(&f.bound_sub(&base,reserve)?)?;
 let headroom=f.bound_positive(&f.bound_sub(&a.import,&base)?)?;Ok(GuardState{surplus,base,space,headroom})
}
struct StateChunk{year:usize,part:usize,begin:usize,end:usize}
type StateChunkResult=(usize,usize,Answer<Vec<(usize,GuardState)>>);
pub struct SourceStateQueue{plan:Arc<PreparedSourcePlan>,workers:usize,send:Option<std::sync::mpsc::SyncSender<StateChunk>>,receive:std::sync::mpsc::Receiver<StateChunkResult>,pending:BTreeMap<(usize,usize),Answer<Vec<(usize,GuardState)>>>,next:usize,inflight:BTreeSet<usize>,peak:usize}
impl SourceStateQueue{
 fn parts(&self,year:usize)->usize{self.workers.min(self.plan.years[year-1].2.len()).max(1)}
 fn dispatch(&mut self,year:usize)->Answer<()>{
  if year>self.plan.years.len(){return Ok(());}if !self.inflight.insert(year)||self.inflight.len()>2{return Err("V7_STATE_PREFETCH_LIMIT".into());}self.peak=self.peak.max(self.inflight.len());let n=self.plan.years[year-1].2.len();let parts=self.parts(year);
  for part in 0..parts{self.send.as_ref().ok_or("V7_STATE_QUEUE_CLOSED")?.send(StateChunk{year,part,begin:n*part/parts,end:n*(part+1)/parts}).map_err(|_|"V7_STATE_QUEUE_CLOSED")?;}Ok(())
 }
 pub fn take(&mut self,year:usize,flag:&AtomicBool)->Answer<PreparedSourceStates>{
  check_cancel(flag)?;if year!=self.next{return Err("V7_STATE_YEAR_INVALID".into());}let parts=self.parts(year);
  while !(0..parts).all(|part|self.pending.contains_key(&(year,part))){check_cancel(flag)?;let (y,part,result)=self.receive.recv().map_err(|_|"V7_STATE_WORKER_CLOSED")?;
   if y<year||y>year+1||part>=self.parts(y)||self.pending.insert((y,part),result).is_some(){return Err("V7_STATE_RESULT_INVALID".into());}
  }
  let mut states=BTreeMap::new();for part in 0..parts{for (i,s) in self.pending.remove(&(year,part)).ok_or("V7_STATE_RESULT_MISSING")??{if states.insert(i,s).is_some(){return Err("V7_STATE_DUPLICATE_INDEX".into());}}}
  check_cancel(flag)?;Ok(PreparedSourceStates{year,factor:self.plan.years[year-1].0.clone(),states})
 }
 pub fn advance(&mut self,year:usize)->Answer<()>{if year!=self.next||!self.inflight.remove(&year){return Err("V7_STATE_YEAR_INVALID".into());}self.next+=1;self.dispatch(year+2)}
 pub fn peak_years(&self)->usize{self.peak}
}
pub fn with_source_preparation<T>(mut program:GuardedProgram,factors:&[Q],workers:usize,flag:&AtomicBool,observe:&(dyn Fn(usize,usize)+Sync),run:impl FnOnce(GuardedProgram,Option<&mut SourceStateQueue>)->Answer<T>)->Answer<T>{
 if workers==1{return run(program,None);}if !matches!(workers,2|4){return Err("V7_STATE_EXECUTION_INVALID".into());}
 let plan=Arc::new(program.source_plan(factors)?);
 std::thread::scope(|scope|{
  use std::sync::{mpsc,Mutex};let (tx,rx)=mpsc::sync_channel::<StateChunk>(workers*2);let rx=Arc::new(Mutex::new(rx));let (out_tx,out_rx)=mpsc::sync_channel::<StateChunkResult>(workers*2);
  for worker in 0..workers{let receive=rx.clone();let send=out_tx.clone();let plan=plan.clone();scope.spawn(move||{let finite=Finite::new(plan.f.places);loop{
   let job=match receive.lock(){Ok(r)=>r.recv(),Err(_)=>break};let Ok(job)=job else{break};
   let result=(||{check_cancel(flag)?;observe(1003,worker);check_cancel(flag)?;let f=finite.as_ref().map_err(|e|e.clone())?;let (_,factor,indexes)=&plan.years[job.year-1];let mut rows=Vec::with_capacity(job.end-job.begin);
    for &index in &indexes[job.begin..job.end]{check_cancel(flag)?;rows.push((index,prepared_state(f,plan.onsite,index,&plan.atoms[&index],factor,&plan.reserve)?));}Ok(rows)})();
   if send.send((job.year,job.part,result)).is_err(){break;}
  }});}drop(rx);drop(out_tx);
  let mut queue=SourceStateQueue{plan,workers,send:Some(tx),receive:out_rx,pending:BTreeMap::new(),next:2,inflight:BTreeSet::new(),peak:0};queue.dispatch(2)?;queue.dispatch(3)?;
  let result=run(program,Some(&mut queue));drop(queue);result
 })
}
struct GuardData{paths:Vec<(usize,usize,Bounded)>,grid:BTreeMap<usize,Q>,charge_power:Bounded,discharge_power:Bounded,requested:Vec<usize>,plan:Option<crate::annual_plan::AnnualPlan>,scratch:RefCell<crate::annual_plan::Workspace>}
#[derive(Clone)]
struct GuardLife{initial:Bounded,start:Bounded,cumulative:Bounded,denominator:Bounded,threshold:Bounded,cycle_life:Bounded,mode:String,configurations:Vec<Arc<Value>>,schedule:Vec<usize>,next:usize,replace:bool}
pub struct GuardedProgram{common:annual::Common,f:Finite,data:BTreeMap<String,GuardData>,life:Option<GuardLife>,last_discharge:Option<Bounded>,eligibility:RefCell<BTreeMap<(usize,usize),(bool,bool)>>,eligibility_hits:Cell<usize>,phase_ns:Cell<[u128;5]>,bound_atoms:BTreeMap<usize,GuardAtom>,prepared_states:Option<PreparedSourceStates>,fixed_layout:bool}
impl GuardedProgram{
 pub fn execution_options(&mut self,fixed:bool,slots:usize)->Answer<()>{if !self.data.is_empty(){return Err("V8_OPTIONS_TOO_LATE".into());}self.fixed_layout=fixed;self.f.set_node_slots(slots)}
 pub fn from_resident(p:&crate::bus::Prepared,s:&crate::storage::PreparedStorage,result:&crate::storage::StorageResult,policy:&Value,prices:&[Q],places:u32)->Answer<Self>{
  let years=policy["operatingYears"].as_u64().filter(|n|*n>0&&*n<=100).ok_or("COUPLED_PERIOD_INVALID")? as usize;
  let mut lifecycle=policy.clone();lifecycle.as_object_mut().ok_or("V5_LIFECYCLE_INVALID")?.remove("operatingYears");lifecycle.as_object_mut().unwrap().remove("reserve");lifecycle.as_object_mut().unwrap().remove("minimumSpread");
  lifecycle["configurations"]=json!([result.annual_configuration(s)?]);lifecycle["configurationByYear"]=json!(vec![0;years]);
  let z=wire::out(&integer(0));let atom=json!({"windKwh":z,"pvKwh":z,"baseLoadKwh":z,"chargingInputKwh":z,"dieselBaseKwh":z,"dieselChargingKwh":z,"importLimitKw":z,"exportLimitKw":z});
  let v=json!({"atoms":[atom],"indexToAtom":[0],"onsite":p.onsite,"operationMode":"LOAD","reserve":policy["reserve"],"allocation":p.policy,"etaC":wire::out(&s.eta_c),"etaD":wire::out(&s.eta_d),"minimumSpread":policy["minimumSpread"],"prices":[z],"lifecycle":lifecycle});
  let mut program=Self::new(&v,places)?;
  program.common.atoms=(0..crate::bus::N).map(|h|annual::Atom{raw:Value::Null,supply:[p.wind[h].clone(),p.pv[h].clone()],base:p.base[h].clone(),charging:integer(0),diesel:[integer(0),integer(0)],import:p.imports[h].clone(),export:p.exports[h].clone()}).collect();
  if prices.len()!=crate::bus::N{return Err("ABI_PRICES_INVALID".into());}program.common.index=(0..crate::bus::N).collect();program.common.prices=prices.to_vec();Ok(program)
 }
 pub fn new(v:&Value,places:u32)->Answer<Self>{
  let common=annual::Common::parse(v)?;
  if common.grid_mode||common.atoms.iter().any(|a|!a.supply[0].is_zero()||!a.charging.is_zero()||a.diesel.iter().any(|q|!q.is_zero())){return Err("V4_EXPERIMENT_LOAD_PV_STORAGE_SCOPE".into());}
  for a in &common.atoms{for q in [&a.supply[1],&a.base,&a.import,&a.export]{wire::nonnegative(q,"COUPLED_ENERGY_INVALID")?;}}
  if common.eta_c<=integer(0)||common.eta_c>integer(1)||common.eta_d<=integer(0)||common.eta_d>integer(1){return Err("STORAGE_PHYSICS_INVALID".into());}
  if common.reserve<integer(0)||common.spread<integer(0){return Err("GRID_SPREAD_POLICY_INVALID".into());}
  let f=Finite::new(places)?;
  let life=if let Some(v)=v.get("lifecycle"){
   let initial=wire::field(v,"initialSoh")?;let cpp=wire::field(v,"cyclesPerPercent")?;let threshold=wire::field(v,"sohThreshold")?;let cycle=wire::field(v,"cycleLife")?;
   if initial<=integer(0)||initial>integer(1)||cpp<=integer(0)||cycle<=integer(0)||threshold<=integer(0)||threshold>integer(1){return Err("STORAGE_FORMAL_LIFECYCLE_INVALID".into());}
   let mode=v["replacementMode"].as_str().filter(|s|["SOH_THRESHOLD","CUMULATIVE_EFC"].contains(s)).ok_or("STORAGE_FORMAL_LIFECYCLE_INVALID")?.to_owned();
   let configurations=v["configurations"].as_array().filter(|v|!v.is_empty()).ok_or("V4_CONFIGURATIONS_INVALID")?.iter().cloned().map(Arc::new).collect::<Vec<_>>();
   let schedule=v["configurationByYear"].as_array().filter(|v|!v.is_empty()).ok_or("V4_CONFIGURATIONS_INVALID")?.iter().map(|i|i.as_u64().filter(|i|(*i as usize)<configurations.len()).map(|i|i as usize).ok_or("V4_CONFIGURATIONS_INVALID".into())).collect::<Answer<Vec<_>>>()?;
   let initial=f.bound(&initial)?;Some(GuardLife{start:initial.clone(),initial,cumulative:f.bound(&integer(0))?,denominator:f.bound(&(&cpp*integer(100)))?,threshold:f.bound(&threshold)?,cycle_life:f.bound(&cycle)?,mode,configurations,schedule,next:1,replace:false})
  }else{None};
  Ok(Self{common,f,data:BTreeMap::new(),life,last_discharge:None,eligibility:RefCell::new(BTreeMap::new()),eligibility_hits:Cell::new(0),phase_ns:Cell::new([0;5]),bound_atoms:BTreeMap::new(),prepared_states:None,fixed_layout:false})
 }
 // Prices and efficiencies belong to this immutable common-data owner. SOH,
 // annual source amounts and settlement prices are not used in this decision.
 fn eligible(&self,c:usize,d:usize,grid:bool)->Answer<bool>{
  let previous={self.eligibility.borrow().get(&(c,d)).copied()};
  let result=if let Some(value)=previous{self.eligibility_hits.set(self.eligibility_hits.get()+1);value}else{
   let a=self.common.prices.get(c).ok_or("COUPLED_HOUR_INVALID")?;let b=self.common.prices.get(d).ok_or("COUPLED_HOUR_INVALID")?;
   let margin=b*&self.common.eta_c*&self.common.eta_d-a;
   let value=(margin>integer(0),margin>self.common.spread);self.eligibility.borrow_mut().insert((c,d),value);value
  };Ok(if grid{result.1}else{result.0})
 }
 fn min(&self,a:&Bounded,b:&Bounded,stage:&str)->Answer<Bounded>{
  self.f.bound_min(a,b).map_err(|e|format!("{e}|{stage}|left=[{},{},{}]|right=[{},{},{}]",a.units,a.low,a.high,b.units,b.low,b.high))
 }
 fn zero(&self,a:&Bounded,stage:&str)->Answer<bool>{self.f.bound_zero(a).map_err(|e|format!("{e}|{stage}|value=[{},{},{}]",a.units,a.low,a.high))}
 fn le(&self,a:&Bounded,b:&Bounded,stage:&str)->Answer<()>{self.f.bound_le(a,b).map_err(|e|format!("{e}|{stage}|left=[{},{},{}]|right=[{},{},{}]",a.units,a.low,a.high,b.units,b.low,b.high))}
 fn sum<'a>(&self,mut values:impl Iterator<Item=&'a Bounded>)->Answer<Bounded>{values.try_fold(self.f.bound(&integer(0))?,|a,b|self.f.bound_add(&a,b))}
 fn state(&self,index:usize,factor:&Q)->Answer<GuardState>{
  let atom=self.prepare_atom(index)?;self.state_bounded(index,&atom,&self.f.bound(factor)?,&self.f.bound(&self.common.reserve)?)
 }
 fn prepare_atom(&self,index:usize)->Answer<GuardAtom>{
  let a=self.common.atoms.get(index).ok_or("COUPLED_HOUR_INVALID")?;
  Ok(GuardAtom{pv:self.f.bound(&a.supply[1])?,base:self.f.bound(&a.base)?,import:self.f.bound(&a.import)?})
 }
 fn state_bounded(&self,index:usize,a:&GuardAtom,factor:&Bounded,reserve:&Bounded)->Answer<GuardState>{
  prepared_state(&self.f,self.common.onsite[1],index,a,factor,reserve)
 }
 pub fn state_value(&self,index:usize,factor:&Q)->Answer<Value>{
  let s=self.state(index,factor)?;Ok(json!({"baseNeed":wire::out(&self.f.exact(&s.base.units)),"surplusPv":wire::out(&self.f.exact(&s.surplus.units))}))
 }
 pub fn admit(&mut self,v:&Value,flag:&AtomicBool)->Answer<Value>{self.admit_bounded(v,flag,None,&|_|{}).map(|v|v.to_value())}
 pub fn admit_observed(&mut self,v:&Value,flag:&AtomicBool,observe:&dyn Fn(usize))->Answer<Value>{self.admit_bounded(v,flag,None,observe).map(|v|v.to_value())}
 fn prepare_data(&mut self,key:&str,raw:&Value)->Answer<()>{
  if !self.data.contains_key(key){
   let data=annual::Data::parse(raw)?;
   for q in [&data.charge_power,&data.discharge_power]{wire::nonnegative(q,"COUPLED_STORAGE_INVALID")?;}
   for (_,_,q) in &data.paths{wire::nonnegative(q,"COUPLED_STORAGE_INVALID")?;}
   for q in data.grid.values(){wire::nonnegative(q,"COUPLED_STORAGE_INVALID")?;}
   let mut requested=BTreeSet::new();for (c,d,_) in &data.paths{for h in [c,d]{requested.insert(*self.common.index.get(*h).ok_or("COUPLED_HOUR_INVALID")?);}}
   let paths=data.paths.iter().map(|(c,d,q)|Ok((*c,*d,self.f.bound(q)?))).collect::<Answer<Vec<_>>>()?;
   // A grid request can be ineligible. Its scaled bound is still prepared
   // only at the original executing branch, preserving unused-bit limits.
   let grid=data.grid;
   let plan=if self.fixed_layout{Some(crate::annual_plan::AnnualPlan::compile(&data.paths.iter().map(|(c,d,_)|(*c,*d)).collect::<Vec<_>>(),self.common.index.len())?)}else{None};
   let scratch=RefCell::new(crate::annual_plan::Workspace::new(plan.as_ref()));
   self.data.insert(key.to_owned(),GuardData{paths,grid,plan,scratch,charge_power:self.f.bound(&data.charge_power)?,discharge_power:self.f.bound(&data.discharge_power)?,requested:requested.into_iter().collect()});
  }Ok(())
 }
 fn source_plan(&mut self,factors:&[Q])->Answer<PreparedSourcePlan>{
  let life=self.life.as_ref().ok_or("V4_LIFECYCLE_NOT_PREPARED")?;
  if factors.len()!=life.schedule.len(){return Err("V7_STATE_FACTORS_INVALID".into());}
  let schedule=life.schedule.clone();let configurations=life.configurations.clone();let mut indices=BTreeMap::new();
  for &config in schedule.iter().skip(1){
   if indices.contains_key(&config){continue;}let key=format!("configuration-{config}");self.prepare_data(&key,&configurations[config])?;
   let requested=self.data[&key].requested.clone();
   for &index in &requested{if !self.bound_atoms.contains_key(&index){self.bound_atoms.insert(index,self.prepare_atom(index)?);}}
   indices.insert(config,Arc::new(requested));
  }
  let years=factors.iter().enumerate().map(|(i,q)|Ok((q.clone(),self.f.bound(q)?,if i==0{Arc::new(vec![])}else{indices[&schedule[i]].clone()}))).collect::<Answer<Vec<_>>>()?;
  Ok(PreparedSourcePlan{f:self.f.clone(),onsite:self.common.onsite[1],reserve:self.f.bound(&self.common.reserve)?,atoms:self.bound_atoms.clone(),years})
 }
 pub fn year_prepared(&mut self,v:&Value,flag:&AtomicBool,states:Option<PreparedSourceStates>)->Answer<YearFacts>{
  if let Some(s)=states.as_ref(){if v["year"].as_u64()!=Some(s.year as u64)||wire::field(v,"pvFactor")?!=s.factor{return Err("V7_STATE_IDENTITY_INVALID".into());}}
  self.prepared_states=states;let result=self.year_typed(v,flag);self.prepared_states=None;result
 }
 fn admit_bounded(&mut self,v:&Value,flag:&AtomicBool,factor_override:Option<&Bounded>,observe:&dyn Fn(usize))->Answer<AdmissionFacts>{
  let begin=std::time::Instant::now();let mut phases=self.phase_ns.get();
  check_cancel(flag)?;let key=v["dataKey"].as_str().ok_or("ABI_DATA_KEY_INVALID")?.to_owned();self.prepare_data(&key,&v["data"])?;
  let data=&self.data[&key];let f=&self.f;let factor=if let Some(value)=factor_override{value.clone()}else{f.bound(&wire::field(v,"factor")?)?};let pv_factor=wire::field(v,"pvFactor")?;
  wire::nonnegative(&wire::field(v,"factor")?,"COUPLED_STORAGE_INVALID")?;wire::nonnegative(&pv_factor,"COUPLED_STORAGE_INVALID")?;
  let mut workspace=data.scratch.borrow_mut();let crate::annual_plan::Workspace{used,desired,weights,batches}=&mut *workspace;used.clear();
  let mut legacy:BTreeMap<usize,BTreeMap<usize,Bounded>>=BTreeMap::new();
  if let Some(plan)=&data.plan{batches.clear();batches.resize(plan.pairs,f.bound(&integer(0))?);}
  for (i,(c,d,q)) in data.paths.iter().enumerate(){
   if i%64==0{check_cancel(flag)?;}
   if *c>=self.common.index.len()||*d>=self.common.index.len(){return Err("COUPLED_HOUR_INVALID".into());}
   let q=f.bound_mul(q,&factor)?;
   if let Some(plan)=&data.plan{let slot=plan.path_slots[i];batches[slot]=f.bound_add(&batches[slot],&q)?;}
   else{let values=legacy.entry(*c).or_default();let old=values.get(d).cloned().unwrap_or(f.bound(&integer(0))?);values.insert(*d,f.bound_add(&old,&q)?);}
  }
  let legacy=legacy.into_iter().map(|(c,ds)|(c,ds.into_iter().collect::<Vec<_>>())).collect::<Vec<_>>();
  let eta=f.bound_mul(&f.bound(&self.common.eta_c)?,&f.bound(&self.common.eta_d)?)?;
  let power_c=data.charge_power.clone();let power_d=data.discharge_power.clone();
  phases[0]+=begin.elapsed().as_nanos();let mark=std::time::Instant::now();
  let requested=&data.requested;
  let pv_bound=f.bound(&pv_factor)?;let reserve=f.bound(&self.common.reserve)?;
  let states=if let Some(s)=self.prepared_states.take(){
   if s.factor!=pv_factor||s.states.len()!=requested.len()||s.states.keys().copied().ne(requested.iter().copied()){return Err("V7_STATE_IDENTITY_INVALID".into());}s.states
  }else{let mut states=BTreeMap::new();for &index in requested{check_cancel(flag)?;if !self.bound_atoms.contains_key(&index){self.bound_atoms.insert(index,self.prepare_atom(index)?);}states.insert(index,self.state_bounded(index,&self.bound_atoms[&index],&pv_bound,&reserve)?);}states};
  phases[1]+=mark.elapsed().as_nanos();
  let mut charges=[f.bound(&integer(0))?,f.bound(&integer(0))?,f.bound(&integer(0))?];let mut paths=vec![];let mut residual=Q::zero();let mut trims=vec![];let mut bindings=vec![];
  let count=data.plan.as_ref().map_or(legacy.len(),|p|p.groups.len());
  for group in 0..count{
   let c=data.plan.as_ref().map_or_else(||legacy[group].0,|p|p.groups[group].charge);
   let ds:Box<dyn Iterator<Item=(usize,Bounded)>+'_>=if let Some(plan)=&data.plan{Box::new(plan.groups[group].destinations.iter().map(|d|(d.hour,batches[d.slot].clone())))}else{Box::new(legacy[group].1.iter().cloned())};
   let mark=std::time::Instant::now();
   observe(c);check_cancel(flag)?;desired.clear();
   for (d,q) in ds{
    let s=&states[&self.common.index[d]];let before=used.get(&d).cloned().unwrap_or(f.bound(&integer(0))?);
    let limit=self.min(&s.space,&power_d,&format!("destination.limit:c={c}:d={d}"))?;
    let remaining=f.bound_positive(&f.bound_sub(&limit,&before)?)?;
    desired.push((d,self.min(&q,&f.bound_div(&remaining,&eta)?,&format!("destination.remaining:c={c}:d={d}"))?));
   }
   let wanted=self.sum(desired.iter().map(|(_,q)|q))?;if self.zero(&wanted,"wanted.beforeChargePower")?{continue;}
   let multiplier=self.min(&f.bound(&integer(1))?,&f.bound_div(&power_c,&wanted)?,&format!("charge.power:c={c}"))?;
   for (_,q)in desired.iter_mut(){*q=f.bound_mul(q,&multiplier)?;}
   let mut position=0;for i in 0..desired.len(){if !self.zero(&desired[i].1,"desired.afterChargePower")?{desired.swap(position,i);position+=1;}}desired.truncate(position);
   let wanted=self.sum(desired.iter().map(|(_,q)|q))?;if self.zero(&wanted,"wanted.afterChargePower")?{continue;}
   phases[2]+=mark.elapsed().as_nanos();let mark=std::time::Instant::now();
   let source=&states[&self.common.index[c]];
   // Price eligibility uses original exact adopted prices, independently of
   // financial settlement. No finite price truncation or relaxed threshold.
   let eligible=|d:usize,grid:bool|self.eligible(c,d,grid);
   let mut renew=true;for (d,_) in desired.iter(){if !eligible(*d,false)?{renew=false;break;}}
   let mut grid=data.grid.contains_key(&c);if grid{for (d,_) in desired.iter(){if !eligible(*d,true)?{grid=false;break;}}}
   let pv=if renew{self.min(&source.surplus,&wanted,&format!("source.pv:c={c}"))?}else{f.bound(&integer(0))?};
   let binding=f.bound_same_reference(&pv,&source.surplus)&&!self.zero(&pv,"binding.pv")?;
   let capped=f.bound_cap_work(&pv,&source.surplus)?;
   if binding{bindings.push(BindingFact{charge:c,work:capped.units.clone(),cap_low:source.surplus.low.clone(),cap_high:source.surplus.high.clone(),demand_low:wanted.low.clone(),demand_high:wanted.high.clone(),equal:f.bound_same_reference(&pv,&wanted)});}
   if capped.units!=pv.units{trims.push(TrimFact{charge:c,source:1,before:pv.units.clone(),after:capped.units.clone(),cap_low:source.surplus.low.clone()});}
   let pv=capped;
   let grid=if grid{self.min(&self.min(&f.bound_sub(&wanted,&pv)?,&source.headroom,&format!("source.gridHeadroom:c={c}"))?,&f.bound(&data.grid[&c])?,&format!("source.gridPlan:c={c}"))?}else{f.bound(&integer(0))?};
   let capped=f.bound_cap_work(&grid,&source.headroom)?;
   if capped.units!=grid.units{trims.push(TrimFact{charge:c,source:2,before:grid.units.clone(),after:capped.units.clone(),cap_low:source.headroom.low.clone()});}
   let grid=capped;
   let selected=[f.bound(&integer(0))?,pv,grid];let admitted=self.sum(selected.iter())?;if self.zero(&admitted,"admitted")?{continue;}
   for i in 0..3{charges[i]=f.bound_add(&charges[i],&selected[i])?;}
   phases[3]+=mark.elapsed().as_nanos();let mark=std::time::Instant::now();
   weights.clear();weights.extend(desired.iter().map(|(_,q)|q.clone()));let mut allocation=vec![];
   for amount in &selected{allocation.push(if self.zero(amount,"source.allocation")?{vec![f.bound(&integer(0))?;weights.len()]}else{f.bound_shares(amount,&weights)?});}
   for (j,(d,_)) in desired.iter().enumerate(){
    let s=&states[&self.common.index[*d]];let before=used.get(d).cloned().unwrap_or(f.bound(&integer(0))?);let mut total=f.bound(&integer(0))?;
    for i in 0..3{
     if self.zero(&selected[i],"selected.source")?{continue;}
     let ac=&allocation[i][j];let delivered=f.bound_mul(ac,&eta)?;
     self.le(&delivered,&f.bound_positive(&f.bound_sub(&s.base,&f.bound_add(&before,&total)?)?)?,&format!("delivery.baseCapacity:c={c}:d={d}:source={i}"))?;
     total=f.bound_add(&total,&delivered)?;
     let ac_q=f.exact(&ac.units);let delivered_q=f.exact(&delivered.units);
     let r=&ac_q*(&self.common.eta_c*&self.common.eta_d)-&delivered_q;residual+=&r;
     paths.push(PathFact{source:i,charge:c,discharge:*d,ac:ac_q,delivered:delivered_q,residual:r,source_bounds:[ac.low.clone(),ac.high.clone()],delivered_bounds:[delivered.low.clone(),delivered.high.clone()]});
    }
    self.le(&total,&power_d,&format!("delivery.power:c={c}:d={d}"))?;
    let after=f.bound_add(&before,&total)?;self.le(&after,&s.space,&format!("delivery.space:c={c}:d={d}"))?;used.insert(*d,after);
   }
   phases[4]+=mark.elapsed().as_nanos();
  }
  let discharge=self.sum(used.values())?;let total=self.sum(charges.iter())?;
  if f.exact(&total.units)*(&self.common.eta_c*&self.common.eta_d)!=f.exact(&discharge.units)+&residual{return Err("V4_WORK_BALANCE_INVALID".into());}
  check_cancel(flag)?;
  self.last_discharge=Some(discharge.clone());
  self.phase_ns.set(phases);
  Ok(AdmissionFacts{paths,charges:charges.map(|q|f.exact(&q.units)),discharge:f.exact(&discharge.units),residual,trims,bindings})
 }
 pub fn year(&mut self,v:&Value,flag:&AtomicBool)->Answer<Value>{
  self.year_typed(v,flag).map(|v|v.to_value())
 }
 pub fn year_typed(&mut self,v:&Value,flag:&AtomicBool)->Answer<YearFacts>{
  check_cancel(flag)?;let mut life=self.life.take().ok_or("V4_LIFECYCLE_NOT_PREPARED")?;
  let result=self.year_inner(v,flag,&mut life);self.life=Some(life);result
 }
 fn year_inner(&mut self,v:&Value,flag:&AtomicBool,life:&mut GuardLife)->Answer<YearFacts>{
  use std::cmp::Ordering as O;
  let year=v["year"].as_u64().map(|y|y as usize).filter(|y|*y==life.next&&*y<=life.schedule.len()).ok_or("V4_YEAR_ORDER_INVALID")?;
  let f=self.f.clone();let zero=f.bound(&integer(0))?;let one=f.bound(&integer(1))?;
  let replaced=life.replace;let start=if replaced{one.clone()}else{life.start.clone()};let cumulative=if replaced{zero.clone()}else{life.cumulative.clone()};
  let config=life.schedule[year-1];let data=life.configurations[config].clone();
  let bound=|key|->Answer<Bounded>{let q=wire::field(&data,key)?;wire::nonnegative(&q,"COUPLED_STORAGE_INVALID")?;f.bound(&q)};
  let mut actual;let factor;let cycles;let limited;
  if year==1{
   factor=one.clone();cycles=bound("firstCycles")?;limited=false;
   self.last_discharge=Some(bound("firstDischargeKwh")?);
   actual=AdmissionFacts{paths:vec![],charges:[wire::field(&data["firstChargeBySourceKwh"],"WIND")?,wire::field(&data["firstChargeBySourceKwh"],"PV")?,wire::field(&data["firstChargeBySourceKwh"],"GRID")?],discharge:wire::field(&data,"firstDischargeKwh")?,residual:integer(0),trims:vec![],bindings:vec![]};
  }else{
   let budget=f.bound_mul(&bound("repeatCycles")?,&start)?;
   factor=if f.bound_zero(&start)?{zero.clone()}else{f.bound_div(&f.bound_positive(&f.bound_sub(&start,&f.bound_div(&budget,&life.denominator)?)?)?,&life.initial)?};
   let key=format!("configuration-{config}");
   let mut input=json!({"dataKey":key,"factor":wire::out(&f.exact(&factor.units)),"pvFactor":v["pvFactor"]});
   if !self.data.contains_key(&key){input["data"]=data.as_ref().clone();}
   actual=self.admit_bounded(&input,flag,Some(&factor),&|_|{})?;
   let candidate=f.bound_mul(&bound("repeatDischargeKwh")?,&factor)?;
   let share=if f.bound_zero(&candidate)?{zero.clone()}else{f.bound_div(self.last_discharge.as_ref().ok_or("V4_DISCHARGE_MISSING")?,&candidate)?};
   let below=f.bound_cmp(&share,&zero).map_err(|e|format!("{e}|lifecycle.shareZero:year={year}"))?;
   let above=f.bound_cmp(&share,&one).map_err(|e|format!("{e}|lifecycle.shareOne:year={year}|value=[{},{},{}]",share.units,share.low,share.high))?;
   if below==O::Less||above==O::Greater{return Err("COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID".into());}
   cycles=f.bound_mul(&budget,&share)?;limited=above==O::Less&&!f.bound_zero(&candidate)?;
  }
  let end=if f.bound_zero(&start)?{zero.clone()}else{f.bound_positive(&f.bound_sub(&start,&f.bound_div(&cycles,&life.denominator)?)?)?};
  let cumulative=f.bound_add(&cumulative,&cycles)?;
  let reached=if life.mode=="SOH_THRESHOLD"{f.bound_cmp(&end,&life.threshold).map_err(|e|format!("{e}|lifecycle.sohThreshold:year={year}"))?!=O::Greater}else{f.bound_cmp(&cumulative,&life.cycle_life).map_err(|e|format!("{e}|lifecycle.cycleLife:year={year}"))?!=O::Less};
  let refs=[&start,&end,&factor,&cycles,&cumulative];
  let result=YearFacts{year,configuration:config,values:refs.map(|q|f.exact(&q.units)),proofs:refs.map(WorkProof::from_bound),replaced,replacement_next:reached,source_limited:limited,initial_inventory:if year==1{wire::field(&data,"initialInventoryDischargeKwh")?}else{integer(0)},admission:actual,guard_places:f.places,first_configuration:if year==1{Some(data)}else{None},remainders:None};
  check_cancel(flag)?;life.next+=1;life.start=end;life.cumulative=cumulative;life.replace=reached&&year<life.schedule.len();Ok(result)
 }
 pub fn lifetime_complete(&self)->bool{self.life.as_ref().is_some_and(|life|life.next==life.schedule.len()+1)}
 pub fn reuse_stats(&self)->Answer<Value>{let s=self.f.reuse_stats()?;Ok(json!({"literalEntries":s[0],"literalHits":s[1],"constantHits":s[2],"expressionInterning":self.f.node_stats()?[5]>0,"nodeStats":self.f.node_stats()?,"fixedLayout":self.fixed_layout,"topologyPreparations":self.data.values().filter(|d|d.plan.is_some()).count(),"eligibilityEntries":self.eligibility.borrow().len(),"eligibilityHits":self.eligibility_hits.get(),"staticBoundPreparations":self.bound_atoms.len(),"pathBoundPreparations":self.data.values().map(|d|d.paths.len()).sum::<usize>(),"phaseNanos":self.phase_ns.get().map(|n|n.to_string())}))}
}

#[derive(Clone,PartialEq,Eq,PartialOrd,Ord)]
enum N{Exact(Q),Fixed(BigInt)}
struct Math{finite:Option<Finite>}
impl Math{
 fn input(&self,q:&Q)->Answer<N>{Ok(if let Some(f)=&self.finite{N::Fixed(f.quantize(q)?.0)}else{N::Exact(q.clone())})}
 fn q(&self,n:&N)->Q{match n{N::Exact(q)=>q.clone(),N::Fixed(n)=>self.finite.as_ref().unwrap().exact(n)}}
 fn int(&self,n:i64)->N{self.input(&integer(n)).unwrap()}
 fn add(&self,a:&N,b:&N)->N{match(a,b){(N::Exact(a),N::Exact(b))=>N::Exact(a+b),(N::Fixed(a),N::Fixed(b))=>N::Fixed(a+b),_=>unreachable!()}}
 fn sub(&self,a:&N,b:&N)->N{match(a,b){(N::Exact(a),N::Exact(b))=>N::Exact(a-b),(N::Fixed(a),N::Fixed(b))=>N::Fixed(a-b),_=>unreachable!()}}
 fn mul(&self,a:&N,b:&N)->Answer<N>{Ok(match(a,b){(N::Exact(a),N::Exact(b))=>N::Exact(a*b),(N::Fixed(a),N::Fixed(b))=>N::Fixed(self.finite.as_ref().unwrap().mul(a,b)?),_=>unreachable!()})}
 fn div(&self,a:&N,b:&N)->Answer<N>{Ok(match(a,b){(N::Exact(a),N::Exact(b))=>{if b.is_zero(){return Err("NUMERIC_DIVISION_BY_ZERO".into());}N::Exact(a/b)},(N::Fixed(a),N::Fixed(b))=>N::Fixed(self.finite.as_ref().unwrap().div(a,b)?),_=>unreachable!()})}
 fn sum<'a>(&self,values:impl Iterator<Item=&'a N>)->N{values.fold(self.int(0),|a,b|self.add(&a,b))}
 fn zero(&self,a:&N)->bool{match a{N::Exact(q)=>q.is_zero(),N::Fixed(q)=>q.is_zero()}}
 fn min(&self,a:N,b:N)->N{a.min(b)}
 fn positive(&self,a:N)->N{a.max(self.int(0))}
 fn shares(&self,total:&N,weights:&[N])->Answer<Vec<N>>{
  if let Some(f)=&self.finite{
   let units=|a:&N|if let N::Fixed(n)=a{n.clone()}else{unreachable!()};
   let total=units(total);let w=weights.iter().map(units).collect::<Vec<_>>();
   let caps=vec![total.clone();weights.len()];
   Ok(f.apportion(&total,&w,&caps)?.into_iter().map(N::Fixed).collect())
  }else{
   let sum=self.sum(weights.iter());weights.iter().map(|w|self.div(&self.mul(total,w)?,&sum)).collect()
  }
 }
}
#[derive(Clone)]
struct A{pv:N,base:N,import:N,export:N}
#[derive(Clone)]
struct State{available:N,surplus:N,direct:N,base:N,space:N,headroom:N}
impl State{
 fn value(&self,m:&Math)->Value{
  let q=|n:&N|wire::out(&m.q(n));let z=wire::out(&integer(0));
  json!({"available":{"WIND":z,"PV":q(&self.available)},"surplus":{"WIND":z,"PV":q(&self.surplus)},
   "directBase":{"WIND":z,"PV":q(&self.direct)},"directCharging":{"WIND":z,"PV":z},
   "baseNeed":q(&self.base),"chargingNeed":z,"dischargeSpace":q(&self.space),"gridChargeHeadroom":q(&self.headroom)})
 }
}
pub struct Program{
 common:annual::Common,math:Math,atoms:Vec<A>,reuse:bool,onsite:bool,grid_mode:bool,reserve:N,
 cache:BTreeMap<usize,State>,factor:Option<Q>,data:BTreeMap<String,annual::Data>,eligibility:BTreeMap<(usize,usize),bool>,
 pub static_preparations:usize,pub dynamic_evaluations:usize,pub mode:String,pub places:u32,
}
impl Program{
 pub fn new(v:&Value,places:u32,mode:&str)->Answer<Self>{
  if !["S","P","SP"].contains(&mode){return Err("V3_MODE_INVALID".into());}
  let common=annual::Common::parse(v)?;
  if common.atoms.iter().any(|a|!a.supply[0].is_zero()||!a.charging.is_zero()||a.diesel.iter().any(|q|!q.is_zero())){
   return Err("V3_EXPERIMENT_PV_STORAGE_SCOPE".into());
  }
  let f=Finite::new(places)?;let math=Math{finite:if mode=="S"{None}else{Some(f)}};
  let atoms=common.atoms.iter().map(|a|Ok(A{pv:math.input(&a.supply[1])?,base:math.input(&a.base)?,import:math.input(&a.import)?,export:math.input(&a.export)?})).collect::<Answer<Vec<_>>>()?;
  let reserve=math.input(&common.reserve)?;let onsite=common.onsite[1];let grid_mode=common.grid_mode;
  let count=common.atoms.len();
  Ok(Self{common,math,atoms,reuse:mode!="P",onsite,grid_mode,reserve,cache:BTreeMap::new(),factor:None,data:BTreeMap::new(),eligibility:BTreeMap::new(),static_preparations:count,dynamic_evaluations:0,mode:mode.into(),places})
 }
 fn state(&mut self,index:usize,factor:&Q)->Answer<State>{
  if index>=self.atoms.len(){return Err("COUPLED_HOUR_INVALID".into());}
  // Cache keys retain the full original factor, not its quantized spelling.
  if self.factor.as_ref()!=Some(factor){self.cache.clear();self.factor=Some(factor.clone());}
  if self.reuse{if let Some(s)=self.cache.get(&index){return Ok(s.clone());}}
  self.dynamic_evaluations+=1;
  let m=&self.math;
  let a=if self.reuse{self.atoms[index].clone()}else{
   let raw=&self.common.atoms[index];A{pv:m.input(&raw.supply[1])?,base:m.input(&raw.base)?,import:m.input(&raw.import)?,export:m.input(&raw.export)?}
  };
  let available=m.mul(&a.pv,&m.input(factor)?)?;
  let direct=if self.onsite{m.min(available.clone(),a.base.clone())}else{m.int(0)};
  let surplus=if self.onsite{m.positive(m.sub(&available,&direct))}else{m.int(0)};
  let base=m.sub(&a.base,&direct);
  let space=if self.grid_mode{m.add(&base,&a.export)}else{m.positive(m.sub(&base,&self.reserve))};
  let headroom=m.positive(m.sub(&a.import,&base));
  let state=State{available,surplus,direct,base,space,headroom};
  if self.reuse{self.cache.insert(index,state.clone());}Ok(state)
 }
 pub fn state_value(&mut self,index:usize,factor:&Q)->Answer<Value>{let s=self.state(index,factor)?;Ok(s.value(&self.math))}
 fn allowed(&mut self,c:usize,d:usize,grid:bool)->Answer<bool>{
  let key=(c,d);let spread=if let Some(value)=self.eligibility.get(&key){*value}else{
   let a=self.common.prices.get(c).ok_or("COUPLED_HOUR_INVALID")?;
   let b=self.common.prices.get(d).ok_or("COUPLED_HOUR_INVALID")?;
   let result=b*&self.common.eta_c*&self.common.eta_d-a;
   // Eligibility remains original exact arithmetic; only hundreds of pairs.
   let value=result>Q::zero();self.eligibility.insert(key,value);value
  };
  if !grid{return Ok(spread);}
  let result=&self.common.prices[d]*&self.common.eta_c*&self.common.eta_d-&self.common.prices[c];
  Ok(result>self.common.spread)
 }
 pub fn admit(&mut self,v:&Value,flag:&AtomicBool)->Answer<Value>{
  check_cancel(flag)?;
  let key=v["dataKey"].as_str().ok_or("ABI_DATA_KEY_INVALID")?.to_owned();
  if !self.data.contains_key(&key){self.data.insert(key.clone(),annual::Data::parse(&v["data"])?);}
  let data=&self.data[&key];
  let factor=wire::field(v,"factor")?;let pv_factor=wire::field(v,"pvFactor")?;
  let mut batches:BTreeMap<usize,BTreeMap<usize,N>>=BTreeMap::new();
  let factor_n=self.math.input(&factor)?;
  for (c,d,q) in &data.paths{
   if *c>=self.common.index.len()||*d>=self.common.index.len(){return Err("COUPLED_HOUR_INVALID".into());}
   let q=self.math.mul(&self.math.input(q)?,&factor_n)?;
   let pair=batches.entry(*c).or_default();let old=pair.get(d).cloned().unwrap_or_else(||self.math.int(0));pair.insert(*d,self.math.add(&old,&q));
  }
  let power_c=self.math.input(&data.charge_power)?;let power_d=self.math.input(&data.discharge_power)?;
  let grid_plan=data.grid.iter().map(|(h,q)|Ok((*h,self.math.input(q)?))).collect::<Answer<BTreeMap<_,_>>>()?;
  let eta=self.math.mul(&self.math.input(&self.common.eta_c)?,&self.math.input(&self.common.eta_d)?)?;
  let requested=batches.iter().flat_map(|(c,ds)|std::iter::once(*c).chain(ds.keys().copied())).map(|h|self.common.index[h]).collect::<BTreeSet<_>>();
  let mut states=BTreeMap::new();for a in requested{states.insert(a,self.state(a,&pv_factor)?);}
  let mut used:BTreeMap<usize,N>=BTreeMap::new();let mut paths=vec![];let mut charge=[self.math.int(0),self.math.int(0),self.math.int(0)];
  let mut balance_residual=Q::zero();
  for (c,ds) in batches{
   check_cancel(flag)?;
   let m=&self.math;let mut desired=BTreeMap::new();
   for (d,q) in ds{
    let s=&states[&self.common.index[d]];let before=used.get(&d).cloned().unwrap_or_else(||m.int(0));
    let remaining=m.positive(m.sub(&m.min(s.space.clone(),power_d.clone()),&before));
    desired.insert(d,m.min(q,m.div(&remaining,&eta)?));
   }
   let wanted=m.sum(desired.values());if m.zero(&wanted){continue;}
   let multiplier=m.min(m.int(1),m.div(&power_c,&wanted)?);
   desired=desired.into_iter().filter(|(_,q)|!m.zero(q)).map(|(d,q)|Ok((d,m.mul(&q,&multiplier)?))).collect::<Answer<_>>()?;
   let wanted=m.sum(desired.values());if m.zero(&wanted){continue;}
   let source_state=&states[&self.common.index[c]];
   let available=source_state.surplus.clone();
   let mut renew_allowed=true;for d in desired.keys(){if !self.allowed(c,*d,false)?{renew_allowed=false;break;}}
   let mut grid_allowed=grid_plan.contains_key(&c);if grid_allowed{for d in desired.keys(){if !self.allowed(c,*d,true)?{grid_allowed=false;break;}}}
   let m=&self.math;
   let pv=if renew_allowed{m.min(available,wanted.clone())}else{m.int(0)};
   let grid=if grid_allowed{m.min(m.min(m.sub(&wanted,&pv),source_state.headroom.clone()),grid_plan[&c].clone())}else{m.int(0)};
   let selected=[m.int(0),pv,grid];let admitted=m.sum(selected.iter());if m.zero(&admitted){continue;}
   for i in 0..3{charge[i]=m.add(&charge[i],&selected[i]);}
   let destinations=desired.keys().copied().collect::<Vec<_>>();let weights=desired.values().cloned().collect::<Vec<_>>();
   let allocations=selected.iter().map(|q|if m.zero(q){Ok(vec![m.int(0);weights.len()])}else{m.shares(q,&weights)}).collect::<Answer<Vec<_>>>()?;
   for (j,d) in destinations.into_iter().enumerate(){
    let s=&states[&self.common.index[d]];let before=used.get(&d).cloned().unwrap_or_else(||m.int(0));
    let mut total=m.int(0);let mut deliveries=[m.int(0),m.int(0),m.int(0)];
    for source in 0..3{
     if m.zero(&selected[source]){continue;}
     let ac=&allocations[source][j];let delivered=m.mul(ac,&eta)?;
     let base=m.min(delivered.clone(),m.positive(m.sub(&s.base,&m.add(&before,&total))));
     let exported=m.sub(&delivered,&base);
     if !self.grid_mode&&!m.zero(&exported){return Err("NEEDS_EXACT_BOUNDARY".into());}
     deliveries[0]=m.add(&deliveries[0],&base);deliveries[2]=m.add(&deliveries[2],&exported);total=m.add(&total,&delivered);
     // Explicit signed decimal multiplication remainder, not physical loss.
     balance_residual+=m.q(ac)*(&self.common.eta_c*&self.common.eta_d)-m.q(&delivered);
     paths.push(json!({"source":(["WIND","PV","GRID"][source]),"chargeIndex":c,"dischargeIndex":d,
      "sourceAcKwh":wire::out(&m.q(ac)),"deliveredKwh":wire::out(&m.q(&delivered)),
      "deliveries":{"BASE_LOAD":wire::out(&m.q(&base)),"CHARGING":wire::out(&integer(0)),"GRID":wire::out(&m.q(&exported))}}));
    }
    if total>power_d||m.add(&before,&total)>s.space{return Err("NEEDS_EXACT_BOUNDARY".into());}
    used.insert(d,m.add(&before,&total));
   }
  }
  let discharge=self.math.sum(used.values());let m=&self.math;
  let work_charge=m.sum(charge.iter());
  if m.q(&work_charge)*(&self.common.eta_c*&self.common.eta_d)!=m.q(&discharge)+&balance_residual{return Err("V3_WORK_BALANCE_INVALID".into());}
  check_cancel(flag)?;
  Ok(json!({"paths":paths,"chargeBySourceKwh":{"WIND":wire::out(&m.q(&charge[0])),"PV":wire::out(&m.q(&charge[1])),"GRID":wire::out(&m.q(&charge[2]))},
   "dischargeKwh":wire::out(&m.q(&discharge)),"stateCache":[],"numericResidual":wire::out(&balance_residual),
   "statistics":{"staticPreparations":self.static_preparations,"dynamicEvaluations":self.dynamic_evaluations,"guardPlaces":self.places,"mode":self.mode}}))
 }
}
