//! V4-only resident first-year qualification. Exact original storage and bus.
use crate::{bus,exact::{self,Answer,Q,integer},storage::{PreparedStorage,Action},wire};
use num_traits::Zero;
use serde_json::{Value,json};
use std::{collections::{BTreeMap,BTreeSet},sync::{Arc,atomic::AtomicBool},time::Instant};

pub struct OwnedFirst {pub storage:Option<crate::storage::StorageResult>,pub bus:bus::ResultBus,pub rounds:usize,pub nanos:Vec<u64>}
impl OwnedFirst{
 pub fn internal(&self)->Value{crate::object([("storage",self.storage.as_ref().map_or(Value::Null,|s|s.internal())),("bus",self.bus.internal()),("rounds",self.rounds.into()),("witness",json!([])),("roundComputeNanos",json!(self.nanos))])}
}
pub struct PreparedFirst {pub(crate) bus:bus::Prepared,pub(crate) storage:Option<PreparedStorage>,wants_storage:bool,pub(crate) prices:Vec<Q>,source_prices:BTreeMap<usize,Vec<Q>>,confidence:Option<crate::key_metrics::Confidence>,ran:bool,pub(crate) retained:Option<OwnedFirst>}

/// A compiled first-year chain for a validated immutable professional input.
/// For PV 1.3-1.5 the original professional formula is exactly linear in
/// installed capacity (no inverter clipping). All other inputs are held fixed.
pub struct FixedFirstPlan {seed:PreparedFirst,capacity:Q,reserve:Q,scope:&'static str,index:usize,storage_setup:Option<Arc<Value>>}
impl FixedFirstPlan {
 pub(crate) fn source_bus(&self)->&bus::Prepared{&self.seed.bus}
 pub(crate) fn capacity_ratio(&self,capacity:&Q)->Answer<Q>{if self.scope=="ACTUAL_STORAGE"&&capacity!=&self.capacity{return Err("V6_SHARED_INPUT_REPREPARATION_REQUIRED".into());}if matches!(self.scope,"STORAGE"|"ACTUAL_STORAGE"){Ok(integer(1))}else{exact::checked_div(capacity,&self.capacity)}}
 pub fn new(v:&Value,flag:&AtomicBool)->Answer<Self>{
     let mut seed=PreparedFirst::new(&v["first"],flag)?;
    let actual_storage=v["first"]["modelCodes"]==json!(["STORAGE"]);
    let actual_renewable=v["first"]["modelCodes"]==json!(["PV"])||v["first"]["modelCodes"]==json!(["WIND"]);
    if actual_renewable&&(!v["first"]["storage"].is_null()||v["first"]["prices"]!=json!([])||v["first"]["sourcePrices"]!=json!({})){return Err("V6_FIXED_PLAN_SCOPE_INVALID".into());}
    let index=if seed.bus.onsite[1]{1}else{0};
    if actual_storage&&(seed.bus.onsite.iter().any(|v|*v)||!seed.source_prices.is_empty()){return Err("V6_FIXED_PLAN_SCOPE_INVALID".into());}
    if !actual_storage&&(!(if index==1{matches!(v["pvContractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0"))}else{v["pvContractVersion"]=="1.0.0"})||!seed.bus.onsite[index]||seed.wants_storage==actual_renewable){return Err("V6_FIXED_PLAN_SCOPE_INVALID".into());}
    let capacity=wire::field(v,"seedCapacityKw")?;let reserve=wire::field(v,"reserve")?;
    if capacity<=integer(0)||reserve<integer(0){return Err("V6_FIXED_PLAN_PARAMETER_INVALID".into());}
     if actual_storage{seed.storage=Some(seed.storage.as_ref().ok_or("V5_STORAGE_MISSING")?.for_independent_bus(&seed.bus,&seed.prices,&reserve,flag)?);}
    if seed.wants_storage{let s=seed.storage.as_ref().ok_or("V4_FIRST_STORAGE_NOT_PREPARED")?;
    if (!actual_storage&&seed.source_prices.get(&index).is_none_or(|prices|if let Some(cost)=s.renewable_prices.get(&index){prices.iter().any(|q|q!=cost)}else{prices!=&seed.prices}))||s.eta_c<=integer(0)||s.eta_c>integer(1)||s.eta_d<=integer(0)||s.eta_d>integer(1)
        ||s.secondary.iter().any(|a|!a.charges[0].is_zero()||!a.charges[1].is_zero()) {return Err("V6_FIXED_PLAN_SOURCE_INVALID".into());}}
    Ok(Self{seed,capacity,reserve,scope:if actual_storage{"ACTUAL_STORAGE"}else if actual_renewable{"ACTUAL_RENEWABLE"}else{"COMBINED"},index,storage_setup:if actual_storage{Some(Arc::new(v["first"]["storage"].clone()))}else{None}})
 }
 /// Share only immutable source vectors. Every capacity-dependent storage
 /// action, inventory and mutable generation is built afresh.
 pub fn with_storage_capacity(&self,capacity:Q,storage:&Value,reserve:Q,flag:&AtomicBool)->Answer<Self>{
  if self.scope!="ACTUAL_STORAGE"||capacity<=integer(0)||reserve<integer(0){return Err("V16_STORAGE_ASSET_SCOPE_INVALID".into());}
  let original=self.storage_setup.as_ref().ok_or("V16_STORAGE_ASSET_SCOPE_INVALID")?;
  if original["planVersion"]!="REGIONAL_BUS_D1_V6"{return Err("V16_STORAGE_ASSET_SCOPE_INVALID".into());}
  let old=original.as_object().ok_or("V16_STORAGE_ASSET_INPUT_INVALID")?;let next=storage.as_object().ok_or("V16_STORAGE_ASSET_INPUT_INVALID")?;
  let dynamic=["capacity","initialUsable","initialAbsolute","usableCapacity","chargePower","dischargePower","auxiliary","gridWindows","reserve"];
  if old.keys().ne(next.keys())||old.iter().any(|(k,v)|!dynamic.contains(&k.as_str())&&next.get(k)!=Some(v)){return Err("V16_STORAGE_FIXED_ASSET_CHANGED".into());}
  if wire::field(storage,"capacity")?!=capacity||storage.get("reserve").is_some()&&wire::field(storage,"reserve")?!=reserve{return Err("V16_STORAGE_ASSET_INPUT_INVALID".into());}
  let values=if self.index==1{self.seed.bus.pv.clone()}else{self.seed.bus.wind.as_ref().clone()};
  let mut seed=self.seed.fork_renewable(self.index,values,flag)?;seed.prices=self.seed.prices.clone();
  let prepared=PreparedStorage::fixed_from_bus(storage,&seed.prices,&seed.bus,flag)?;
  seed.storage=Some(prepared.for_independent_bus(&seed.bus,&seed.prices,&reserve,flag)?);
  bus::check_cancel(flag)?;
  Ok(Self{seed,capacity,reserve,scope:"ACTUAL_STORAGE",index:self.index,storage_setup:Some(Arc::new(storage.clone()))})
 }
 pub fn baseline(&self,scope:&str,flag:&AtomicBool)->Answer<Self>{
    if self.scope!="COMBINED"||!matches!(scope,"PV"|"WIND"|"STORAGE")||(scope=="PV"&&self.index!=1)||(scope=="WIND"&&self.index!=0){return Err("BASELINE_SCOPE_INVALID".into());}
    let mut seed=self.seed.fork_renewable(self.index,if scope!="STORAGE"{if self.index==1{self.seed.bus.pv.clone()}else{self.seed.bus.wind.as_ref().clone()}}else{vec![integer(0);bus::N]},flag)?;
    if scope!="STORAGE"{seed.wants_storage=false;}else{
     seed.bus.onsite[self.index]=false;seed.confidence=None;
     seed.storage=Some(self.seed.storage.as_ref().ok_or("V5_STORAGE_MISSING")?.for_independent_bus(&seed.bus,&self.seed.prices,&self.reserve,flag)?);
     seed.prices=self.seed.prices.clone();seed.source_prices=BTreeMap::new();
    }
    Ok(Self{seed,capacity:self.capacity.clone(),reserve:self.reserve.clone(),scope:if scope=="PV"{"PV"}else if scope=="WIND"{"WIND"}else{"STORAGE"},index:self.index,storage_setup:None})
 }
 pub fn fork(&self,capacity:Q,flag:&AtomicBool)->Answer<PreparedFirst>{
    if capacity<=integer(0){return Err("V6_FIXED_PLAN_PARAMETER_INVALID".into());}
    let ratio=self.capacity_ratio(&capacity)?;
    let mut pv=Vec::with_capacity(bus::N);for value in if self.index==1{&self.seed.bus.pv}else{self.seed.bus.wind.as_ref()}{bus::check_cancel(flag)?;pv.push(exact::checked_mul(value,&ratio)?);}
    let mut first=self.seed.fork_renewable(self.index,pv,flag)?;
    if self.seed.wants_storage{let seed=self.seed.storage.as_ref().ok_or("V4_FIRST_STORAGE_NOT_PREPARED")?;
     first.storage=Some(if ratio==integer(1){seed.clone()}else{seed.for_renewable_bus(&first.bus,&self.seed.prices,&self.reserve,flag)?});}
    first.prices=self.seed.prices.clone();first.source_prices=self.seed.source_prices.clone();if let Some(c)=&mut first.confidence{c.set_capacity(capacity);}Ok(first)
 }
}
impl PreparedFirst {
 pub fn new(v:&Value,flag:&AtomicBool)->Answer<Self>{
  bus::check_cancel(flag)?;
  let codes=v["modelCodes"].as_array().filter(|a|!a.is_empty()&&a.len()<=2).ok_or("V4_FIRST_MODEL_SCOPE")?;
  let names=codes.iter().map(|c|c.as_str().ok_or("V4_FIRST_MODEL_SCOPE")).collect::<Result<BTreeSet<_>,_>>()?;
  if names.len()!=codes.len()||names.iter().any(|s|!matches!(*s,"PV"|"WIND"|"STORAGE"))||v["operationMode"]!="LOAD"{return Err("V4_FIRST_MODEL_SCOPE".into());}
  let bus=bus::prepare(&v["bus"],flag)?;
  if names.contains("PV")&&names.contains("WIND")||(!names.contains("WIND")&&bus.wind.iter().any(|q|!q.is_zero()))||(!names.contains("PV")&&bus.pv.iter().any(|q|!q.is_zero())){return Err("V4_FIRST_MODEL_SCOPE".into());}
  let storage=if names.contains("STORAGE")&&!v["storage"].is_null(){
   Some(if v["storage"].get("planVersion").is_some(){PreparedStorage::fixed_from_bus(&v["storage"],&wire::vector(v,"prices",8760)?,&bus,flag)?}else{PreparedStorage::new(&v["storage"])?})
  }else{None};
  let mut source_prices=BTreeMap::new();let mut prices=vec![];
  if let Some(s)=&storage{
   prices=wire::vector(v,"prices",8760)?;
   for (i,key) in ["WIND","PV"].iter().enumerate(){if v["sourcePrices"].get(*key).is_some(){source_prices.insert(i,wire::vector(&v["sourcePrices"],key,8760)?);}}
   if !s.renewable_prices.is_empty()&&s.renewable_prices.iter().any(|(i,cost)|source_prices.get(i).is_none_or(|v|v.iter().any(|q|q!=cost))){return Err("V3_SOURCE_PRICE_BINDING_INVALID".into());}
   if s.primary.iter().any(|a|!a.charges[2].is_zero()){return Err("V4_FIRST_PRIMARY_ROLE_INVALID".into());}
   for a in &s.primary{for i in 0..2{if !a.charges[i].is_zero()&&!source_prices.contains_key(&i){return Err("V4_FIRST_SOURCE_PRICE_MISSING".into());}}}
  }
  let confidence=match v.get("confidence"){Some(c)if !c.is_null()=>Some(crate::key_metrics::Confidence::new(c)?),_=>None};
  Ok(Self{bus,storage,wants_storage:names.contains("STORAGE"),prices,source_prices,confidence,ran:false,retained:None})
 }
 pub fn fork_pv(&self,pv:Vec<Q>,flag:&AtomicBool)->Answer<Self>{self.fork_renewable(1,pv,flag)}
 pub fn fork_renewable(&self,index:usize,pv:Vec<Q>,flag:&AtomicBool)->Answer<Self>{
  Ok(Self{bus:self.bus.with_renewable(index,pv,flag)?,storage:None,wants_storage:self.wants_storage,prices:vec![],source_prices:BTreeMap::new(),confidence:self.confidence.clone(),ran:false,retained:None})
 }
 pub fn key_metrics(&self,flag:&AtomicBool)->Answer<Value>{
  let first=self.retained.as_ref().ok_or("V5_FIRST_MISSING")?;
  let cycles=match(&first.storage,&self.storage){(Some(result),Some(p))if !p.capacity.is_zero()=>exact::checked_div(&result.hours.iter().map(|h|h.discharged.clone()).sum::<Q>(),&p.capacity)?,_=>Q::zero()};
  let mut summary=crate::key_metrics::summarize_confident(&self.bus,&first.bus,&cycles,self.confidence.as_ref(),flag)?;
  if first.storage.is_none(){
   for key in ["dailyCycles","storageChargeKwh","storageDischargeKwh"]{summary["physical"][key]=json!({"value":null,"status":"NOT_APPLICABLE"});}
  }
  Ok(summary)
 }
 pub fn boundary(&self)->Value{self.bus.boundary()}
 pub fn run(&mut self,v:&Value,flag:&AtomicBool)->Answer<Value>{self.run_observed(v,flag,&|_,_|{})}
 /// Deterministic scheduling hook for cancellation tests; ABI uses no-op.
 pub fn run_observed(&mut self,v:&Value,flag:&AtomicBool,observe:&dyn Fn(usize,usize))->Answer<Value>{
  let began=Instant::now();let profiling=v.get("profileTimings").and_then(Value::as_bool).unwrap_or(false);
  bus::check_cancel(flag)?;if self.ran{return Err("V4_FIRST_ALREADY_RUN".into());}
  if self.wants_storage&&self.storage.is_none(){
   let setup=v.get("setup").ok_or("V4_FIRST_STORAGE_NOT_PREPARED")?;
   let s=PreparedStorage::new(&setup["storage"])?;let prices=wire::vector(setup,"prices",8760)?;let mut source_prices=BTreeMap::new();
   for (i,key) in ["WIND","PV"].iter().enumerate(){if setup["sourcePrices"].get(*key).is_some(){source_prices.insert(i,wire::vector(&setup["sourcePrices"],key,8760)?);}}
   if !s.renewable_prices.is_empty()&&s.renewable_prices.iter().any(|(i,cost)|source_prices.get(i).is_none_or(|v|v.iter().any(|q|q!=cost))){return Err("V3_SOURCE_PRICE_BINDING_INVALID".into());}
   if s.primary.iter().any(|a|!a.charges[2].is_zero()){return Err("V4_FIRST_PRIMARY_ROLE_INVALID".into());}
   for a in &s.primary{for i in 0..2{if !a.charges[i].is_zero()&&!source_prices.contains_key(&i){return Err("V4_FIRST_SOURCE_PRICE_MISSING".into());}}}
   self.storage=Some(s);self.prices=prices;self.source_prices=source_prices;
  }
  let setup_ns=began.elapsed().as_nanos() as u64;
  let witness=v["witness"].as_bool().ok_or("V4_FIRST_WITNESS_INVALID")?;let mut records=vec![];let mut nanos=vec![];
  let retain=v["retain"]==true;if retain&&witness{return Err("V5_RETAIN_WITNESS_UNSUPPORTED".into());}
  let Some(s)=&self.storage else{
   let mark=Instant::now();let result=bus::finish(&self.bus,None,flag)?;let bus_ns=mark.elapsed().as_nanos() as u64;
   if retain{bus::check_cancel(flag)?;self.ran=true;self.retained=Some(OwnedFirst{storage:None,bus:result,rounds:0,nanos:vec![]});return Ok(json!({"ready":true,"rounds":0}));}
   let mark=Instant::now();let exported=result.internal();let export_ns=mark.elapsed().as_nanos() as u64;
   bus::check_cancel(flag)?;self.ran=true;let mark=Instant::now();let mut value=crate::object([("storage",Value::Null),("bus",exported),("rounds",0.into()),("witness",json!([])),("roundComputeNanos",json!([]))]);let assemble_ns=mark.elapsed().as_nanos() as u64;
   if profiling{value["executionProfileNanos"]=json!({"setupParse":setup_ns,"busFinish":bus_ns,"storageExport":0,"busExport":export_ns,"assemble":assemble_ns});}return Ok(value);
  };
  let mut primary=s.primary.clone();
  let rounds=1+primary.iter().map(|a|a.charges.iter().filter(|q|!q.is_zero()).count()).sum::<usize>();
  for round in 0..rounds{
   bus::check_cancel(flag)?;let start=Instant::now();
   let result=s.run(&primary,&s.secondary,flag,&|h|observe(round,h))?;
   let rejected=rejected_sources(s,&result,&self.prices,&self.source_prices,flag)?;
   nanos.push(start.elapsed().as_nanos().min(u64::MAX as u128) as u64);
   if witness{records.push(crate::object([("storage",result.internal()),("rejected",Value::Array(rejected.iter().map(|(h,s)|json!([h,(["WIND","PV"][*s])])).collect()))]));}
   bus::check_cancel(flag)?;
   if rejected.is_empty(){
    let mark=Instant::now();let bus=bus::finish_typed(&self.bus,&result,flag)?;let bus_ns=mark.elapsed().as_nanos() as u64;
    if retain{bus::check_cancel(flag)?;self.ran=true;self.retained=Some(OwnedFirst{storage:Some(result),bus,rounds:round+1,nanos});return Ok(json!({"ready":true,"rounds":round+1}));}
    let mark=Instant::now();let facts=result.internal();let storage_ns=mark.elapsed().as_nanos() as u64;
    let mark=Instant::now();let exported=bus.internal();let export_ns=mark.elapsed().as_nanos() as u64;
    bus::check_cancel(flag)?;self.ran=true;let mark=Instant::now();let mut value=crate::object([("storage",facts),("bus",exported),("rounds",(round+1).into()),("witness",Value::Array(records)),("roundComputeNanos",json!(nanos))]);let assemble_ns=mark.elapsed().as_nanos() as u64;
    if profiling{value["executionProfileNanos"]=json!({"setupParse":setup_ns,"busFinish":bus_ns,"storageExport":storage_ns,"busExport":export_ns,"assemble":assemble_ns});}return Ok(value);
   }
   for (h,source) in rejected{let action:&mut Action=&mut primary[h];if action.charges[source].is_zero(){return Err("COUPLED_STORAGE_BALANCE_INVALID".into());}action.charges[source]=Q::zero();}
  }
  Err("COUPLED_STORAGE_PATH_QUALIFICATION_INCOMPLETE".into())
 }
}

fn rejected_sources(s:&PreparedStorage,result:&crate::storage::StorageResult,prices:&[Q],source_prices:&BTreeMap<usize,Vec<Q>>,flag:&AtomicBool)->Answer<BTreeSet<(usize,usize)>>{
 let mut events:BTreeMap<(i64,usize),Vec<usize>>=BTreeMap::new();
 for e in &result.chain.events{if e.source<2&&e.discharge{events.entry((e.charge_hour,e.source)).or_default().push(e.hour);}}
 let mut rejected=BTreeSet::new();
 for lot in &result.chain.lots{
  bus::check_cancel(flag)?;if lot.source>=2{continue;}
  let h=usize::try_from(lot.hour).map_err(|_|"COUPLED_HOUR_INVALID")?;
  let price=source_prices.get(&lot.source).ok_or("V4_FIRST_SOURCE_PRICE_MISSING")?;
  let eligible=|d:usize|->Answer<bool>{let value=exact::checked_mul(&exact::checked_mul(&prices[d],&s.eta_c)?,&s.eta_d)?;Ok(exact::checked_add(&value,&(-&price[h]))?>integer(0))};
  let actual=events.get(&(lot.hour,lot.source));let mut ok=actual.is_some_and(|v|!v.is_empty());
  if let Some(actual)=actual{for d in actual{if !eligible(*d)?{ok=false;break;}}}
  if !ok{rejected.insert((h,lot.source));}
 }Ok(rejected)
}

/// Reuse the same native proposal qualification for every module combination.
/// Parse fixed arrays/price priority once, rather than on every rejected round.
pub fn qualify_storage(v:&Value,flag:&AtomicBool)->Answer<Value>{
 if v.as_object().is_none_or(|m|m.len()!=3||["storage","prices","sourcePrices"].iter().any(|k|!m.contains_key(*k))){return Err("ABI_FIELD_MISSING".into());}
 let prices=wire::vector(v,"prices",8760)?;let s=if v["storage"].get("planVersion").is_some(){PreparedStorage::fixed(&v["storage"],&prices,flag)?}else{PreparedStorage::new(&v["storage"])?};let mut source_prices=BTreeMap::new();
 for(i,key)in ["WIND","PV"].iter().enumerate(){if v["sourcePrices"].get(*key).is_some(){source_prices.insert(i,wire::vector(&v["sourcePrices"],key,8760)?);}}
 let general=v["storage"]["planVersion"]=="REGIONAL_COUPLED_D1_V1";let (_,result,rounds)=qualify_prepared(s,&prices,&source_prices,general,flag)?;let mut value=result.internal();value["qualificationRounds"]=json!(rounds);Ok(value)
}

pub fn qualify_prepared(mut s:PreparedStorage,prices:&[Q],source_prices:&BTreeMap<usize,Vec<Q>>,general:bool,flag:&AtomicBool)->Answer<(PreparedStorage,crate::storage::StorageResult,usize)>{
 let timed=general&&std::env::var_os("YHC_GENERIC_KERNEL_TIMINGS").is_some();let began=Instant::now();let mut timings=vec![];
 if general{s.primary=s.general_requests(prices,source_prices,flag)?;}
 let proposals_seconds=began.elapsed().as_secs_f64();
 if !s.renewable_prices.is_empty()&&s.renewable_prices.iter().any(|(i,cost)|source_prices.get(i).is_none_or(|v|v.iter().any(|q|q!=cost))){return Err("V3_SOURCE_PRICE_BINDING_INVALID".into());}
 let mut primary=s.primary.clone();let rounds=1+primary.iter().map(|a|a.charges.iter().filter(|q|!q.is_zero()).count()).sum::<usize>();
 let mut replay=s.replay(general);let mut dirty_from=0;
 for round in 0..rounds{
  bus::check_cancel(flag)?;let start=Instant::now();let result=replay.run(&primary,dirty_from,flag,&|_|{})?;let run_seconds=start.elapsed().as_secs_f64();let start=Instant::now();let rejected=rejected_sources(&s,result,prices,source_prices,flag)?;
  if timed{timings.push(json!({"runSeconds":run_seconds,"qualificationSeconds":start.elapsed().as_secs_f64(),"rejected":rejected.len()}));}
  if rejected.is_empty(){if timed{eprintln!("GENERIC_QUALIFY_PROFILE:{}",json!({"proposalsSeconds":proposals_seconds,"totalSeconds":began.elapsed().as_secs_f64(),"rounds":timings}));}let result=replay.finish()?;return Ok((s,result,round+1));}
  dirty_from=rejected.iter().map(|(h,_)|*h).min().ok_or("COUPLED_STORAGE_REPLAY_INVALID")?;
  for(h,source)in rejected{let action:&mut Action=&mut primary[h];if action.charges[source].is_zero(){return Err("COUPLED_STORAGE_BALANCE_INVALID".into());}action.charges[source]=Q::zero();}
 }Err("COUPLED_STORAGE_PATH_QUALIFICATION_INCOMPLETE".into())
}

/// One numerical workspace for all declared module sets. Professional source
/// and demand preparation stays in the common coordinator; no topology picks
/// a second dispatch, lifetime or financial formula here.
pub struct GenericWorkspace{
 bus:bus::SharedAssets,statistics:crate::projection::StatisticalPlan,prices:Vec<Q>,source_prices:BTreeMap<usize,Vec<Q>>,header:Value,codes:Vec<String>,generation:u64,run:Option<GenericRun>,guard_places:u32,max_years:usize,source_capacities:BTreeMap<String,Q>,source_generation:[Vec<Q>;2],fixed_demand:Option<(Value,bus::PreparedDemand)>,hourly_reference:crate::response_validation::HourlyReference,tail_reference:crate::response_validation::TailReference,
}
struct GenericRun{identity:Value,first:bus::Coordinated,basis:crate::projection::StatisticalBasis,projected:crate::projection::StatisticalProjection,models:Value,billing:Option<Value>}
fn generic_fields(v:&Value,keys:&[&str])->Answer<()>{if v.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k))){return Err("V5_UNREGISTERED_FIELDS".into());}Ok(())}
fn generic_profile_step(enabled:bool,stage:&mut Instant,spans:&mut serde_json::Map<String,Value>,name:&str){if enabled{let now=Instant::now();spans.insert(name.into(),json!(now.duration_since(*stage).as_secs_f64()));*stage=now;}}
impl GenericWorkspace{
 pub fn new(v:&Value,places:u32,flag:&AtomicBool)->Answer<Self>{
  generic_fields(v,&["bus","statistics","projection","prices","sourcePrices","header","sourceCapacityKw","demand","hourlyValidation"])?;
  let hourly_reference=crate::response_validation::HourlyReference::new(&v["hourlyValidation"])?;
  let tail_reference=crate::response_validation::TailReference::new(v)?;
  let source=bus::prepare(&v["bus"],flag)?;let assets=bus::SharedAssets::new(&v["bus"],flag)?;
  let statistics=crate::projection::StatisticalPlan::new_generic(&v["statistics"],&v["projection"],&source,flag)?;
  let selected=v["statistics"]["modelCodes"].as_array().ok_or("V12_STATISTICAL_MODEL_SCOPE_INVALID")?.iter().filter_map(Value::as_str).collect::<std::collections::BTreeSet<_>>();
  let codes=["WIND","PV","STORAGE","DIESEL","CHARGING"].into_iter().filter(|c|selected.contains(c)).map(str::to_owned).collect();
  let has_storage=selected.contains("STORAGE");let prices=wire::vector(v,"prices",if has_storage{8760}else{0})?;
  let mut source_prices=BTreeMap::new();let raw=v["sourcePrices"].as_object().ok_or("V4_FIRST_SOURCE_PRICE_MISSING")?;
  if raw.keys().any(|k|!["WIND","PV"].contains(&k.as_str())||!selected.contains(k.as_str())){return Err("V3_SOURCE_PRICE_BINDING_INVALID".into());}
  for(i,code)in ["WIND","PV"].iter().enumerate(){if raw.contains_key(*code){source_prices.insert(i,wire::vector(&v["sourcePrices"],code,8760)?);}}
  if has_storage&&["WIND","PV"].iter().any(|code|selected.contains(code)&&!raw.contains_key(*code)){return Err("V4_FIRST_SOURCE_PRICE_MISSING".into());}
  generic_fields(&v["header"],&["contractVersion","methodVersion","context","period","timestamps","missingIndexes","numericPolicy"])?;
  if v["header"]["context"]["countryCode"]!="CN"||v["header"]["context"]["projectType"]!="COMMERCIAL_INDUSTRIAL"{return Err("COUPLED_RESIDENT_SCOPE_INVALID".into());}
  generic_fields(&v["header"]["numericPolicy"],&["policy","guardPlaces","implementationVersion"])?;
  if v["header"]["numericPolicy"]["policy"]!="COUPLED_RESIDENT_FINITE_SPIKE_V4"||v["header"]["numericPolicy"]["guardPlaces"].as_u64()!=Some(places as u64)||v["header"]["numericPolicy"]["implementationVersion"]!="V10_SELECTED_20261025"{return Err("V4_POLICY_INVALID".into());}
  if !matches!(v["header"]["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||v["header"]["methodVersion"]!="COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1"||v["header"]["timestamps"]!=v["projection"]["axis"]||v["header"]["timestamps"].as_array().map(Vec::len)!=Some(8760){return Err("V5_FULL_RESULT_IDENTITY_INVALID".into());}
  if v["statistics"].get("billingClassification").is_some()&&v["header"]["contractVersion"]!="1.5.0"{return Err("V12_STATISTICAL_FIELDS_INVALID".into());}
  let max_years=if v["statistics"]["models"].as_object().is_some_and(|m|m.values().any(|row|row["annualDegradation"].is_null())){1}else{100};
  let raw_capacities=v["sourceCapacityKw"].as_object().ok_or("ABI_MODEL_INVALID")?;
  if raw_capacities.len()!=selected.iter().filter(|c|matches!(**c,"WIND"|"PV")).count()||raw_capacities.keys().any(|c|!matches!(c.as_str(),"WIND"|"PV")||!selected.contains(c.as_str())){return Err("ABI_MODEL_INVALID".into());}
  let mut source_capacities=BTreeMap::new();for code in raw_capacities.keys(){let q=wire::field(&v["sourceCapacityKw"],code)?;if q<=Q::zero(){return Err("ABI_MODEL_INVALID".into());}source_capacities.insert(code.clone(),q);}
  let fixed_demand=if v["demand"].is_null(){if !selected.contains("CHARGING"){return Err("ABI_FIELD_MISSING".into());}None}else{
   let demand=bus::PreparedDemand::generic(&v["demand"])?;
   if selected.contains("CHARGING"){
    // Fixed demand is admitted only when the grid alone supplies the entire
    // common bus. Renewables/storage cannot constrain this prepared plan.
    for h in 0..8760{bus::check_cancel(flag)?;if source.imports[h]<source.base[h]||&demand.base[h]+&demand.charging[h]!=source.base[h]{return Err("COUPLED_FIXED_CHARGING_GRID_BOUND_INVALID".into());}}
   }
   Some((v["demand"].clone(),demand))
  };
  Ok(Self{bus:assets,statistics,prices,source_prices,header:v["header"].clone(),codes,generation:0,run:None,guard_places:places,max_years,source_capacities,source_generation:[source.wind.to_vec(),source.pv.to_vec()],fixed_demand,hourly_reference,tail_reference})
 }
 pub fn run(&mut self,v:&Value,flag:&AtomicBool)->Answer<Value>{
  let timed=std::env::var_os("YHC_GENERIC_KERNEL_TIMINGS").is_some();let mut stage=Instant::now();let mut spans=serde_json::Map::new();
  generic_fields(v,&["sourceCapacityKw","demand","storage","generation","identity","operatingYears","models"])?;
  let generation=v["generation"].as_u64().filter(|g|*g>self.generation).ok_or("V5_STALE_GENERATION")?;
  if v["identity"]["generation"].as_u64()!=Some(generation){return Err("ABI_IDENTITY_MISMATCH".into());}
  let years=v["operatingYears"].as_u64().filter(|n|(1..=100).contains(n)).ok_or("COUPLED_PERIOD_INVALID")?as usize;
  if years>self.max_years{return Err("COUPLED_STATISTICAL_DEGRADATION_REQUIRED".into());}
  let raw_capacities=v["sourceCapacityKw"].as_object().ok_or("ABI_MODEL_INVALID")?;
  if raw_capacities.len()!=self.source_capacities.len()||raw_capacities.keys().any(|c|!self.source_capacities.contains_key(c)){return Err("ABI_MODEL_INVALID".into());}
  let mut capacities=BTreeMap::new();for code in raw_capacities.keys(){let q=wire::field(&v["sourceCapacityKw"],code)?;if q<=Q::zero(){return Err("ABI_MODEL_INVALID".into());}capacities.insert(code.clone(),q);}
  let rows=v["models"].as_array().filter(|a|a.len()==self.codes.len()).ok_or("ABI_MODELS_INVALID")?;
  for(code,row)in self.codes.iter().zip(rows){
   generic_fields(row,&["modelCode","capacityKw","capacityKwh","missingIndexes"])?;if row["modelCode"]!=*code{return Err("ABI_MODEL_INVALID".into());}wire::nonnegative(&wire::field(row,"capacityKw")?,"COUPLED_ENERGY_INVALID")?;
   if capacities.get(code).is_some_and(|q|wire::field(row,"capacityKw").as_ref()!=Ok(q)){return Err("ABI_MODEL_INVALID".into());}
   if code=="STORAGE"{wire::nonnegative(&wire::field(row,"capacityKwh")?,"COUPLED_ENERGY_INVALID")?;}else if !row["capacityKwh"].is_null(){return Err("ABI_MODELS_INVALID".into());}
   let missing=row["missingIndexes"].as_array().ok_or("ABI_MISSING_INDEX_INVALID")?;let mut prior=None;for n in missing{let i=n.as_u64().filter(|i|*i<8760).ok_or("ABI_MISSING_INDEX_INVALID")?;if prior.is_some_and(|p|p>=i){return Err("ABI_MISSING_INDEX_INVALID".into());}prior=Some(i);}
  }
  let dynamic_demand;
  let(demand,prepared_demand)=if let Some((fixed,prepared))=&self.fixed_demand{if !v["demand"].is_null(){return Err("ABI_FIELD_MISSING".into());}(fixed,prepared)}else{dynamic_demand=bus::PreparedDemand::generic(&v["demand"])?;(&v["demand"],&dynamic_demand)};
  if self.codes.iter().any(|c|c=="STORAGE")==v["storage"].is_null()||self.codes.iter().any(|c|c=="DIESEL")==demand["diesel"].is_null(){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  let mut sources:[Vec<Q>;2]=std::array::from_fn(|_|vec![Q::zero();8760]);
  for(i,code)in ["WIND","PV"].iter().enumerate(){if let Some(capacity)=capacities.get(*code){let ratio=exact::checked_div(capacity,&self.source_capacities[*code])?;sources[i]=if ratio==integer(1){self.source_generation[i].clone()}else{self.source_generation[i].iter().map(|q|{bus::check_cancel(flag)?;exact::checked_mul(q,&ratio)}).collect::<Answer<Vec<_>>>()?};}}
  let combined=prepared_demand.base.iter().zip(&prepared_demand.charging).map(|(a,b)|a+b).collect();let [wind,pv]=sources;let p=self.bus.prepare_vectors(combined,wind,pv,flag)?;
  self.generation=generation;self.run=None;bus::check_cancel(flag)?;
  generic_profile_step(timed,&mut stage,&mut spans,"sourcePreparation");
  let qualified=if v["storage"].is_null(){None}else{
   if v["storage"]["planVersion"]!="REGIONAL_COUPLED_BUS_D1_V1"{return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
   Some(qualify_prepared(PreparedStorage::fixed_from_bus(&v["storage"],&self.prices,&p,flag)?,&self.prices,&self.source_prices,true,flag)?)
  };
  generic_profile_step(timed,&mut stage,&mut spans,"storage");
  let first=bus::coordinate_generic_demand(p,demand,prepared_demand,qualified.as_ref().map(|q|&q.1),flag)?;
  generic_profile_step(timed,&mut stage,&mut spans,"bus");
  let basis=self.statistics.build_generic(&first,qualified.as_ref().map(|q|&q.0),qualified.as_ref().map(|q|&q.1),flag)?;
  generic_profile_step(timed,&mut stage,&mut spans,"statistics");
  let projected=basis.project_typed_observed(years,self.guard_places,flag,&|_|{})?;let identity=v["identity"].clone();
  generic_profile_step(timed,&mut stage,&mut spans,"lifetime");
  let billing=self.statistics.billing_quantities(&first.result,flag)?;
  let mut financial_years=projected.financial_years(self.codes.iter().any(|code|code=="CHARGING"))?;if let Some(billing)=&billing{crate::projection::attach_billing_years(&mut financial_years,billing)?;}
  let facts=crate::object([("requestId",identity["requestId"].clone()),("runId",identity["requestId"].clone()),("inputSha256",identity["inputSha256"].clone()),("context",self.header["context"].clone()),("models",json!(self.codes.iter().map(|code|json!({"modelCode":code})).collect::<Vec<_>>())),("projection",crate::object([("operatingYears",json!(years)),("years",financial_years)]))]);
  bus::check_cancel(flag)?;self.run=Some(GenericRun{identity:identity.clone(),first,basis,projected,models:v["models"].clone(),billing});
  generic_profile_step(timed,&mut stage,&mut spans,"factsExport");if timed{eprintln!("GENERIC_RUN_PROFILE:{}",json!(spans));}
  Ok(crate::object([("identity",identity),("facts",facts)]))
 }
 pub fn full(&self,v:&Value,flag:&AtomicBool)->Answer<Value>{
  generic_fields(v,&["generation"])?;if v["generation"].as_u64()!=Some(self.generation){return Err("V5_STALE_GENERATION".into());}
  let run=self.run.as_ref().ok_or("V5_FIRST_MISSING")?;let mut header=self.header.clone();for key in ["requestId","inputSha256"]{header[key]=run.identity[key].clone();}header["runId"]=run.identity["requestId"].clone();
  let mut value=wire::public_result_with_axis(&json!({"header":header,"models":run.models}),&run.first.prepared,&run.first.result,8760,&[],flag)?;
  wire::statistical_model_summaries(&mut value["models"],&run.projected,flag)?;let mut public_years=run.projected.public_years(true);if let Some(billing)=&run.billing{crate::projection::attach_billing_years(&mut public_years,billing)?;}value["projection"]=run.projected.public_with_years(&run.basis,true,public_years);value["numericRemainders"]=json!([]);
  crate::projection::attach_billing(&mut value["projection"],run.billing.as_ref())?;
  if run.projected.years.iter().flat_map(|y|&y.months).flat_map(|m|&m.bands).any(|b|b.values.values().any(Option::is_none)){value["warnings"].as_array_mut().ok_or("ABI_WARNINGS_INVALID")?.push("VALUATION_PRICE_INCOMPLETE".into());}
  crate::response_validation::validate_hourly(&value,&self.hourly_reference,flag)?;
  crate::response_validation::validate_tail(&value,&self.tail_reference,&run.identity,run.projected.years.len(),flag)?;
  let receipt=crate::response_validation::receipt(&value,&run.identity["inputSha256"])?;
  bus::check_cancel(flag)?;Ok(crate::object([("identity",run.identity.clone()),("result",value),("responseValidation",receipt)]))
 }
}
