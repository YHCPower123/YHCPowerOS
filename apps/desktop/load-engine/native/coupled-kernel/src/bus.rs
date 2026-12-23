use crate::{exact::{Answer,Q}, storage::allocation, wire};
use num_traits::Zero;
use serde_json::{Value,json};
use std::{collections::BTreeMap, sync::{Arc,atomic::{AtomicBool,Ordering}}};
pub const N:usize=8760;
pub const SOURCES:[&str;6]=["WIND","PV","DIESEL","STORAGE","GRID","INITIAL_STORAGE"];
pub const SINKS:[&str;5]=["BASE_LOAD","CHARGING","STORAGE","GRID","CURTAILMENT"];
pub const HOUR_KEYS:[&str;12]=["baseLoadKwh","servedBaseKwh","unservedBaseKwh","chargingRequestedKwh","chargingDeliveredKwh","chargingUnmetKwh","gridImportKwh","gridExportKwh","storageChargeKwh","storageDischargeKwh","dieselGenerationKwh","dumpedKwh"];
pub fn check_cancel(flag:&AtomicBool)->Answer<()> {
    if flag.load(Ordering::Acquire) { Err("FORMAL_CANCELLED".into()) } else { Ok(()) }
}
pub fn take(pool:&mut [Q;2],demand:&Q,policy:&str)->Answer<[Q;2]> {
    if demand.is_zero() || pool.iter().all(Q::is_zero) { return Ok(std::array::from_fn(|_|Q::zero())); }
    let taken=if pool[0].is_zero() || pool[1].is_zero() {
        let i=if pool[0].is_zero(){1}else{0}; let mut a=std::array::from_fn(|_|Q::zero()); a[i]=demand.min(&pool[i]).clone(); a
    } else { allocation(demand,&pool[0],&pool[1],policy)? };
    for i in 0..2 { pool[i]-=&taken[i]; if pool[i]<Q::zero() { return Err("COUPLED_ENERGY_BALANCE_INVALID".into()); } }
    Ok(taken)
}
pub struct Prepared {
    pub base:Arc<Vec<Q>>,pub wind:Arc<Vec<Q>>,pub pv:Vec<Q>,pub imports:Arc<Vec<Q>>,pub exports:Arc<Vec<Q>>,
    pub onsite:[bool;2],pub export_allowed:[bool;2],pub policy:String,pub residual:Vec<Q>,pub surplus:[Vec<Q>;2],pub headroom:Vec<Q>,
}
/// Immutable meter and routing assets of one validated source epoch. Dynamic
/// generation and load vectors are always supplied anew for an owned run.
pub struct SharedAssets {
    imports:Arc<Vec<Q>>,exports:Arc<Vec<Q>>,onsite:[bool;2],export_allowed:[bool;2],policy:String,
}
impl SharedAssets {
    pub fn new(v:&Value,flag:&AtomicBool)->Answer<Self>{
        let p=prepare(v,flag)?;
        Ok(Self{imports:p.imports,exports:p.exports,onsite:p.onsite,export_allowed:p.export_allowed,policy:p.policy})
    }
    pub fn prepare(&self,v:&Value,flag:&AtomicBool)->Answer<Prepared>{
        if v.as_object().is_none_or(|o|o.len()!=4||["generation","base","wind","pv"].iter().any(|k|!o.contains_key(*k))){return Err("ABI_FIELD_MISSING".into());}
        self.prepare_vectors(wire::vector(v,"base",N)?,wire::vector(v,"wind",N)?,wire::vector(v,"pv",N)?,flag)
    }
    pub fn prepare_vectors(&self,base:Vec<Q>,wind:Vec<Q>,pv:Vec<Q>,flag:&AtomicBool)->Answer<Prepared>{
        from_vectors(base.into(),wind.into(),pv,
            self.imports.clone(),self.exports.clone(),self.onsite,self.export_allowed,self.policy.clone(),flag)
    }
}
pub fn prepare(v:&Value,flag:&AtomicBool)->Answer<Prepared> {
    check_cancel(flag)?;
    let base=wire::vector(v,"base",N)?; let wind=wire::vector(v,"wind",N)?; let pv=wire::vector(v,"pv",N)?;
    let imports=wire::vector(v,"imports",N)?; let exports=wire::vector(v,"exports",N)?;
    let onsite=[v["onsite"][0].as_bool().ok_or("ABI_ONSITE_INVALID")?,v["onsite"][1].as_bool().ok_or("ABI_ONSITE_INVALID")?];
    let export_allowed=match v.get("exportAllowed"){None=>[true,true],Some(a)=>{let a=a.as_array().filter(|a|a.len()==2).ok_or("ABI_EXPORT_ALLOWED_INVALID")?;[a[0].as_bool().ok_or("ABI_EXPORT_ALLOWED_INVALID")?,a[1].as_bool().ok_or("ABI_EXPORT_ALLOWED_INVALID")?]}};
    let policy=v["allocation"].as_str().ok_or("COUPLED_SOURCE_INVALID")?.to_string();
    from_vectors(base.into(),wind.into(),pv,imports.into(),exports.into(),onsite,export_allowed,policy,flag)
}
fn from_vectors(base:Arc<Vec<Q>>,wind:Arc<Vec<Q>>,pv:Vec<Q>,imports:Arc<Vec<Q>>,exports:Arc<Vec<Q>>,onsite:[bool;2],export_allowed:[bool;2],policy:String,flag:&AtomicBool)->Answer<Prepared>{
    if [base.len(),wind.len(),pv.len(),imports.len(),exports.len()].iter().any(|n|*n!=N)||!["PV_FIRST","WIND_FIRST","BALANCED"].contains(&policy.as_str()){return Err("COUPLED_SOURCE_INVALID".into());}
    let mut residual=Vec::with_capacity(N); let mut headroom=Vec::with_capacity(N); let mut surplus:[Vec<Q>;2]=std::array::from_fn(|_|Vec::with_capacity(N));
    for h in 0..N {
        check_cancel(flag)?;
        for value in [&base[h],&wind[h],&pv[h],&imports[h],&exports[h]] { wire::nonnegative(value,"COUPLED_ENERGY_INVALID")?; }
        let mut pool=[if onsite[0]{wind[h].clone()}else{Q::zero()},if onsite[1]{pv[h].clone()}else{Q::zero()}];
        let direct=take(&mut pool,&base[h],&policy)?;
        let need=&base[h]-&direct[0]-&direct[1];
        headroom.push((&imports[h]-&need).max(Q::zero())); residual.push(need);
        for i in 0..2 { surplus[i].push(pool[i].clone()); }
    }
    Ok(Prepared{base,wind,pv,imports,exports,onsite,export_allowed,policy,residual,surplus,headroom})
}
impl Prepared {
    pub fn with_renewable(&self,index:usize,values:Vec<Q>,flag:&AtomicBool)->Answer<Self>{
        if index==1{self.with_pv(values,flag)}else if index==0{from_vectors(self.base.clone(),values.into(),self.pv.clone(),self.imports.clone(),self.exports.clone(),self.onsite,self.export_allowed,self.policy.clone(),flag)}else{Err("V4_FIRST_MODEL_SCOPE".into())}
    }
    pub fn with_pv(&self,pv:Vec<Q>,flag:&AtomicBool)->Answer<Self>{
        from_vectors(self.base.clone(),self.wind.clone(),pv,self.imports.clone(),self.exports.clone(),self.onsite,self.export_allowed,self.policy.clone(),flag)
    }
    pub fn boundary(&self)->Value {
        json!({"residual":wire::values(&self.residual),"surplusWind":wire::values(&self.surplus[0]),"surplusPv":wire::values(&self.surplus[1]),"headroom":wire::values(&self.headroom)})
    }
}
#[derive(Default)]
pub struct Ledger { pub flows:BTreeMap<(usize,usize),Vec<Q>> }
impl Ledger {
    pub fn add(&mut self,h:usize,s:usize,t:usize,q:Q)->Answer<()> {
        wire::nonnegative(&q,"COUPLED_ENERGY_INVALID")?;
        if q.is_zero() { return Ok(()); }
        let v=self.flows.entry((s,t)).or_insert_with(||vec![Q::zero();N]);
        v[h]+=q; wire::nonnegative(&v[h],"COUPLED_ENERGY_INVALID")
    }
    pub fn total_hour(&self,h:usize,s:Option<usize>,t:Option<usize>)->Q {
        self.flows.iter().filter(|((a,b),_)|s.is_none_or(|s|s==*a)&&t.is_none_or(|t|t==*b)).map(|(_,v)|v[h].clone()).sum()
    }
    pub fn internal(&self)->Value {
        Value::Array(self.flows.iter().map(|((s,t),v)|crate::object([("source",SOURCES[*s].into()),("sink",SINKS[*t].into()),("values",wire::values(v))])).collect())
    }
}
pub struct ResultBus { pub ledger:Ledger,pub hourly:BTreeMap<String,Vec<Q>> }
pub struct Coordinated {pub prepared:Prepared,pub result:ResultBus,pub diesel_rows:Vec<Value>,pub diesel_fuel:Vec<Q>}
impl Coordinated {
    pub fn internal(self)->Value{let mut value=self.result.internal();value["dieselRows"]=Value::Array(self.diesel_rows);value}
}
impl ResultBus {
    pub fn internal(&self)->Value {
        let h:serde_json::Map<String,Value>=self.hourly.iter().map(|(k,v)|(k.clone(),wire::values(v))).collect();
        crate::object([("hourly",Value::Object(h)),("sourceFlows",self.ledger.internal())])
    }
}

trait StorageFacts {
 fn initial_deliveries(&self)->Answer<Vec<Q>>;
 fn hour(&self,h:usize)->Answer<(Q,Q,Q,[Q;2])>;
}
impl StorageFacts for Value {
 fn initial_deliveries(&self)->Answer<Vec<Q>>{
  let mut v=vec![Q::zero();N];for e in self["events"].as_array().ok_or("ABI_STORAGE_FACTS_INVALID")?{
   if e["source"]=="INITIAL_STORAGE"&&e["kind"]=="DISCHARGE"{let h=e["hour"].as_u64().filter(|h|*h<N as u64).ok_or("COUPLED_HOUR_INVALID")? as usize;v[h]+=wire::field(e,"deliveredKwh")?;}
  }Ok(v)
 }
 fn hour(&self,h:usize)->Answer<(Q,Q,Q,[Q;2])>{
  let row=&self["hours"][h];Ok((wire::field(row,"loadDischargeKwh")?,wire::field(row,"chargeKwh")?,wire::field(row,"gridChargeKwh")?,[row["chargeBySource"].get("WIND").map(wire::q).transpose()?.unwrap_or_else(Q::zero),row["chargeBySource"].get("PV").map(wire::q).transpose()?.unwrap_or_else(Q::zero)]))
 }
}
impl StorageFacts for crate::storage::StorageResult {
 fn initial_deliveries(&self)->Answer<Vec<Q>>{Ok(self.initial_deliveries())}
 fn hour(&self,h:usize)->Answer<(Q,Q,Q,[Q;2])>{let r=self.hours.get(h).ok_or("ABI_STORAGE_FACTS_INVALID")?;Ok((r.delivered.clone(),r.charged.clone(),r.charges[2].clone(),[r.charges[0].clone(),r.charges[1].clone()]))}
}
pub fn finish(p:&Prepared,storage:Option<&Value>,flag:&AtomicBool)->Answer<ResultBus>{finish_inner(p,storage.map(|s|s as &dyn StorageFacts),flag)}
pub fn finish_typed(p:&Prepared,storage:&crate::storage::StorageResult,flag:&AtomicBool)->Answer<ResultBus>{finish_inner(p,Some(storage),flag)}
fn finish_inner(p:&Prepared,storage:Option<&dyn StorageFacts>,flag:&AtomicBool)->Answer<ResultBus> {
    let mut ledger=Ledger::default();let mut hourly:BTreeMap<String,Vec<Q>>=HOUR_KEYS.iter().map(|k|((*k).into(),Vec::with_capacity(N))).collect();
    let initial_delivery=storage.map(|s|s.initial_deliveries()).transpose()?.unwrap_or_else(||vec![Q::zero();N]);
    for h in 0..N {
        check_cancel(flag)?;
        let mut pool=[if p.onsite[0]{p.wind[h].clone()}else{Q::zero()},if p.onsite[1]{p.pv[h].clone()}else{Q::zero()}];
        let direct=take(&mut pool,&p.base[h],&p.policy)?;
        for i in 0..2 { ledger.add(h,i,0,direct[i].clone())?; }
        let mut need=&p.base[h]-&direct[0]-&direct[1]; let mut served=&p.base[h]-&need;
        let mut discharge=Q::zero();let mut charge=Q::zero();let mut grid_charge=Q::zero();let mut storage_extra=Q::zero();
        if let Some(s)=storage {
            let (d,c,g,by_source)=s.hour(h)?;discharge=d;charge=c;grid_charge=g;
            let q=need.clone().min(initial_delivery[h].clone());ledger.add(h,5,0,q.clone())?;need-=&q;served+=&q;
            ledger.add(h,5,3,&initial_delivery[h]-q)?;
            let from_storage=&discharge-&initial_delivery[h];let q=need.clone().min(from_storage.clone());
            ledger.add(h,3,0,q.clone())?;need-=&q;served+=&q;storage_extra=from_storage-q;
            for i in 0..2 {
                let q=by_source[i].clone();
                if q>pool[i] { return Err("COUPLED_STORAGE_BOUNDARY_INVALID".into()); }
                pool[i]-=&q;ledger.add(h,i,2,q)?;
            }
        }
        let grid_supply=p.imports[h].clone().min(need.clone());ledger.add(h,4,0,grid_supply.clone())?;need-=&grid_supply;served+=&grid_supply;
        let mut grid_left=&p.imports[h]-&grid_supply;
        if grid_charge>grid_left { return Err("COUPLED_SHARED_GRID_LIMIT_INVALID".into()); }
        ledger.add(h,4,2,grid_charge.clone())?;grid_left-=grid_charge;
        let imported=&p.imports[h]-grid_left;
        let full=[if p.onsite[0]{Q::zero()}else{p.wind[h].clone()},if p.onsite[1]{Q::zero()}else{p.pv[h].clone()}];
        if !imported.is_zero() && !p.exports[h].is_zero() && full.iter().any(|q|!q.is_zero()) { return Err("COUPLED_FULL_EXPORT_METER_CONFLICT".into()); }
        for i in 0..2 { pool[i]+=&full[i]; }
        let mut export_space=if !imported.is_zero(){Q::zero()}else{(&p.exports[h]-ledger.total_hour(h,None,Some(3))).max(Q::zero())};
        let sold_storage=storage_extra.clone().min(export_space.clone());ledger.add(h,3,3,sold_storage.clone())?;export_space-=&sold_storage;
        if sold_storage!=storage_extra { return Err("COUPLED_STORAGE_EXPORT_BOUNDARY_INVALID".into()); }
        let mut export_pool=std::array::from_fn(|i|if p.export_allowed[i]{pool[i].clone()}else{Q::zero()});
        let sold=take(&mut export_pool,&export_space,&p.policy)?;for i in 0..2{pool[i]-=&sold[i];}let dumped=&pool[0]+&pool[1];
        for i in 0..2 { ledger.add(h,i,3,sold[i].clone())?;ledger.add(h,i,4,pool[i].clone())?; }
        let exported=ledger.total_hour(h,None,Some(3));
        if !imported.is_zero() && !exported.is_zero() { return Err("COUPLED_METER_DIRECTION_INVALID".into()); }
        if imported>p.imports[h] || exported>p.exports[h] { return Err("COUPLED_METER_LIMIT_INVALID".into()); }
        let available=[p.wind[h].clone(),p.pv[h].clone(),Q::zero(),&discharge-&initial_delivery[h],imported.clone(),initial_delivery[h].clone()];
        for s in 0..6 { if ledger.total_hour(h,Some(s),None)!=available[s] { return Err("COUPLED_ENERGY_BALANCE_INVALID".into()); } }
        let values=[p.base[h].clone(),served,need,Q::zero(),Q::zero(),Q::zero(),imported,exported,charge,discharge,Q::zero(),dumped];
        for (key,q) in HOUR_KEYS.iter().zip(values) { hourly.get_mut(*key).unwrap().push(q); }
    }
    Ok(ResultBus{ledger,hourly})
}
pub fn without_storage(v:&Value,flag:&AtomicBool)->Answer<Value> { Ok(finish(&prepare(v,flag)?,None,flag)?.internal()) }

/// Exact shared-meter coordinator. Model adapters prepare supplies, demands and
/// equipment; this numerical port preserves the original three-sink priority.
/// There is one implementation for all model sets, with absent modules zeroed.
pub fn coordinate(v:&Value,flag:&AtomicBool)->Answer<Value>{
 let fields=["bus","critical","charging","planned","requested","chargingEfficiency","auxiliary","storage","diesel"];
 if v.as_object().is_none_or(|m|m.len()!=fields.len()||fields.iter().any(|k|!m.contains_key(*k))){return Err("ABI_FIELD_MISSING".into());}
 let p=prepare(&v["bus"],flag)?;
 coordinate_prepared(p,v,None,None,None,flag).map(Coordinated::internal)
}
pub fn coordinate_owned(p:Prepared,v:&Value,flag:&AtomicBool)->Answer<Value>{
 coordinate_owned_typed(p,v,None,flag).map(Coordinated::internal)
}
pub fn coordinate_owned_typed(p:Prepared,v:&Value,storage:Option<&crate::storage::StorageResult>,flag:&AtomicBool)->Answer<Coordinated>{
 let fields=["generation","bus","critical","charging","planned","requested","chargingEfficiency","auxiliary","storage","diesel"];
 if v.as_object().is_none_or(|m|m.len()!=fields.len()||fields.iter().any(|k|!m.contains_key(*k)))||v["bus"].as_object().is_none_or(|o|o.len()!=1||!o.contains_key("base")){return Err("ABI_FIELD_MISSING".into());}
 let base=wire::vector(&v["bus"],"base",N)?;
 coordinate_prepared(p,v,Some(base),storage,None,flag)
}
/// Immutable module demand assets, never dispatch, diesel online state or SOC.
/// Charging-dependent demand is parsed anew for each changed capacity point.
pub(crate) struct PreparedDemand{pub base:Vec<Q>,pub charging:Vec<Q>,critical:Vec<Q>,planned:Vec<Q>,requested:Vec<Q>,eta:Q,auxiliary:Q}
impl PreparedDemand{
 fn values(v:&Value)->Answer<Self>{Ok(Self{base:vec![],critical:wire::vector(v,"critical",N)?,charging:wire::vector(v,"charging",N)?,planned:wire::vector(v,"planned",N)?,requested:wire::vector(v,"requested",N)?,eta:wire::field(v,"chargingEfficiency")?,auxiliary:wire::field(v,"auxiliary")?})}
 pub(crate) fn generic(v:&Value)->Answer<Self>{
  let fields=["base","critical","charging","planned","requested","chargingEfficiency","auxiliary","diesel"];
  if v.as_object().is_none_or(|m|m.len()!=fields.len()||fields.iter().any(|k|!m.contains_key(*k))){return Err("ABI_FIELD_MISSING".into());}
  let mut data=Self::values(v)?;data.base=wire::vector(v,"base",N)?;Ok(data)
 }
}
pub(crate) fn coordinate_generic_demand(p:Prepared,v:&Value,demand:&PreparedDemand,storage:Option<&crate::storage::StorageResult>,flag:&AtomicBool)->Answer<Coordinated>{
 coordinate_prepared(p,v,Some(demand.base.clone()),storage,Some(demand),flag)
}
fn coordinate_prepared(mut p:Prepared,v:&Value,original_base:Option<Vec<Q>>,storage:Option<&crate::storage::StorageResult>,demand:Option<&PreparedDemand>,flag:&AtomicBool)->Answer<Coordinated>{
 use crate::exact::integer;
 use num_traits::ToPrimitive;
 check_cancel(flag)?;
 let parsed;let demand=if let Some(demand)=demand{demand}else{parsed=PreparedDemand::values(v)?;&parsed};
 let critical=&demand.critical;let charging=&demand.charging;
 if let Some(base)=original_base{
  for h in 0..N{check_cancel(flag)?;if base[h]<Q::zero()||&base[h]+&charging[h]!=p.base[h]{return Err("COUPLED_BUS_GENERATION_INPUT_MISMATCH".into());}}
  p.base=base.into();
 }
 let planned=&demand.planned;let requested=&demand.requested;
 let eta=demand.eta.clone();let auxiliary=demand.auxiliary.clone();
 let zero=vec![Q::zero();N];
 let s=&v["storage"];
 let read_storage=|key:&str|->Answer<Vec<Q>>{if s.is_null(){Ok(zero.clone())}else{wire::vector(s,key,N)}};
 let (discharge,charge,grid_charge,wind_charge,pv_charge,initial)=if let Some(s)=storage{
  (s.hours.iter().map(|h|h.delivered.clone()).collect(),s.hours.iter().map(|h|h.charged.clone()).collect(),s.hours.iter().map(|h|h.charges[2].clone()).collect(),s.hours.iter().map(|h|h.charges[0].clone()).collect(),s.hours.iter().map(|h|h.charges[1].clone()).collect(),s.initial_deliveries())
 }else{(read_storage("discharge")?,read_storage("charge")?,read_storage("grid")?,read_storage("wind")?,read_storage("pv")?,read_storage("initial")?)};
 let d=&v["diesel"];let mut previous=if d.is_null(){0}else{d["initialOnlineUnits"].as_u64().ok_or("COUPLED_DIESEL_INVALID")?};
 let mut ledger=Ledger::default();let mut hourly:BTreeMap<String,Vec<Q>>=HOUR_KEYS.iter().map(|k|((*k).into(),Vec::with_capacity(N))).collect();let mut diesel_rows=vec![];let mut diesel_fuel=vec![Q::zero();N];
 let provide=|h:usize,source:usize,amount:Q,needs:&mut [Q;3],served:&mut [Q;3],ledger:&mut Ledger|->Answer<Q>{
  let mut left=amount;for i in 0..3{let q=left.clone().min(needs[i].clone());ledger.add(h,source,if i==2{1}else{0},q.clone())?;needs[i]-=&q;served[i]+=&q;left-=q;}Ok(left)
 };
 for h in 0..N{
  check_cancel(flag)?;
  if critical[h]<Q::zero()||critical[h]>p.base[h]{return Err("COUPLED_ENERGY_INVALID".into());}
  let mut pool=[if p.onsite[0]{p.wind[h].clone()}else{Q::zero()},if p.onsite[1]{p.pv[h].clone()}else{Q::zero()}];
  let mut needs=[critical[h].clone(),&p.base[h]-&critical[h],charging[h].clone()];let mut served=std::array::from_fn(|_|Q::zero());
  for i in 0..3{let used=take(&mut pool,&needs[i],&p.policy)?;let q=&used[0]+&used[1];for j in 0..2{ledger.add(h,j,if i==2{1}else{0},used[j].clone())?;}needs[i]-=&q;served[i]+=q;}
  let initial_extra=provide(h,5,initial[h].clone(),&mut needs,&mut served,&mut ledger)?;
  let storage_extra=provide(h,3,&discharge[h]-&initial[h],&mut needs,&mut served,&mut ledger)?;
  ledger.add(h,5,3,initial_extra)?;
  for (i,q)in [wind_charge[h].clone(),pv_charge[h].clone()].into_iter().enumerate(){if q>pool[i]{return Err("COUPLED_STORAGE_BOUNDARY_INVALID".into());}pool[i]-=&q;ledger.add(h,i,2,q)?;}
  let mut generation=Q::zero();let mut dumped=Q::zero();
  if !d.is_null(){
   let q=match d["strategy"].as_str(){Some("EMERGENCY_BACKUP")=>needs[0].clone(),Some("PEAK_SHAVING")=>(needs.iter().cloned().sum::<Q>()-wire::field(d,"peakLimit")?).max(Q::zero()),_=>return Err("COUPLED_DIESEL_INVALID".into())};
   let unit=wire::field(d,"unit")?;let minimum=wire::field(d,"minimum")?;let count=d["count"].as_u64().ok_or("COUPLED_DIESEL_INVALID")?;
   let needed=if !q.is_zero()&&!unit.is_zero(){&q*(&integer(1)+wire::field(d,"reserveRatio")?)/&unit}else{Q::zero()};
   let online=if needed.is_zero(){0}else{let ceiling=(needed.numer()+needed.denom()-num_bigint::BigInt::from(1))/needed.denom();if ceiling>=num_bigint::BigInt::from(count){count}else{ceiling.to_u64().ok_or("COUPLED_DIESEL_INVALID")?.max(1)}};
   generation=if online==0{Q::zero()}else{q.clone().max(integer(online as i64)*minimum).min(integer(online as i64)*unit)};
   let starts=online.saturating_sub(previous);let supplied=generation.clone().min(q.clone());
   let fuel=wire::field(d,"fuelInterceptLPerHourPerOnlineUnit")?*integer(online as i64)+wire::field(d,"fuelSlopeLPerKwh")?*&generation+wire::field(d,"startupFuelLPerStart")?*integer(starts as i64);
   diesel_fuel[h]=fuel.clone();
   diesel_rows.push(json!({"generationKwh":wire::out(&generation),"toLoadKwh":wire::out(&supplied),"excessKwh":wire::out(&(&generation-&supplied)),"unservedKwh":wire::out(&(&q-&supplied)),"requestedKwh":wire::out(&q),"fuelLiters":wire::out(&fuel),"runningHours":u8::from(online>0),"starts":starts,"onlineUnits":online}));previous=online;
   dumped=provide(h,2,generation.clone(),&mut needs,&mut served,&mut ledger)?;ledger.add(h,2,4,dumped.clone())?;
  }
  let mut grid=p.imports[h].clone();
  for i in 0..3{let q=grid.clone().min(needs[i].clone());ledger.add(h,4,if i==2{1}else{0},q.clone())?;needs[i]-=&q;served[i]+=&q;grid-=q;}
  if grid_charge[h]>grid{return Err("COUPLED_SHARED_GRID_LIMIT_INVALID".into());}ledger.add(h,4,2,grid_charge[h].clone())?;grid-=&grid_charge[h];let imported=&p.imports[h]-&grid;
  let full=[if p.onsite[0]{Q::zero()}else{p.wind[h].clone()},if p.onsite[1]{Q::zero()}else{p.pv[h].clone()}];
  if !imported.is_zero()&&!p.exports[h].is_zero()&&full.iter().any(|q|!q.is_zero()){return Err("COUPLED_FULL_EXPORT_METER_CONFLICT".into());}
  for i in 0..2{pool[i]+=&full[i];}
  let mut export_space=if !imported.is_zero(){Q::zero()}else{(&p.exports[h]-ledger.total_hour(h,None,Some(3))).max(Q::zero())};
  let sold_storage=storage_extra.clone().min(export_space.clone());ledger.add(h,3,3,sold_storage.clone())?;export_space-=&sold_storage;if storage_extra!=sold_storage{return Err("COUPLED_STORAGE_EXPORT_BOUNDARY_INVALID".into());}
  let mut export_pool=std::array::from_fn(|i|if p.export_allowed[i]{pool[i].clone()}else{Q::zero()});let sold=take(&mut export_pool,&export_space,&p.policy)?;
  for i in 0..2{pool[i]-=&sold[i];ledger.add(h,i,3,sold[i].clone())?;ledger.add(h,i,4,pool[i].clone())?;dumped+=&pool[i];}
  let delivered=planned[h].clone().min((&served[2]-&auxiliary).max(Q::zero())*&eta);let unmet=&requested[h]-&delivered;
  let exported=ledger.total_hour(h,None,Some(3));if !imported.is_zero()&&!exported.is_zero(){return Err("COUPLED_METER_DIRECTION_INVALID".into());}if imported>p.imports[h]||exported>p.exports[h]{return Err("COUPLED_METER_LIMIT_INVALID".into());}
  let available=[p.wind[h].clone(),p.pv[h].clone(),generation.clone(),&discharge[h]-&initial[h],imported.clone(),initial[h].clone()];
  for i in 0..6{if ledger.total_hour(h,Some(i),None)!=available[i]{return Err("COUPLED_ENERGY_BALANCE_INVALID".into());}}
  let values=[p.base[h].clone(),&served[0]+&served[1],&needs[0]+&needs[1],requested[h].clone(),delivered,unmet,imported,exported,charge[h].clone(),discharge[h].clone(),generation,dumped];
  for(key,q)in HOUR_KEYS.iter().zip(values){wire::nonnegative(&q,"COUPLED_ENERGY_INVALID")?;hourly.get_mut(*key).unwrap().push(q);}
 }
 Ok(Coordinated{prepared:p,result:ResultBus{ledger,hourly},diesel_rows,diesel_fuel})
}

#[cfg(test)]
mod curtailment_tests {
 use super::*;use crate::exact::integer as q;
 fn input()->Value{json!({"base":vec![wire::out(&q(3));N],"wind":vec![wire::out(&q(10));N],"pv":vec![wire::out(&q(10));N],"imports":vec![wire::out(&q(100));N],"exports":vec![wire::out(&q(100));N],"onsite":[true,true],"exportAllowed":[false,true],"allocation":"WIND_FIRST"})}
 #[test]fn only_selected_source_is_curtailed_and_with_pv_preserves_policy(){let flag=AtomicBool::new(false);let p=prepare(&input(),&flag).unwrap();let p=p.with_pv(vec![q(10);N],&flag).unwrap();let r=finish(&p,None,&flag).unwrap();assert_eq!(r.ledger.total_hour(0,Some(0),Some(0)),q(3));assert_eq!(r.ledger.total_hour(0,Some(0),Some(3)),q(0));assert_eq!(r.ledger.total_hour(0,Some(0),Some(4)),q(7));assert_eq!(r.ledger.total_hour(0,Some(1),Some(3)),q(10));crate::validation::first(&p,None,None,&r,&flag).unwrap();}
 #[test]fn malformed_policy_and_cancel_are_still_rejected(){let flag=AtomicBool::new(false);for value in [json!([]),json!([true]),json!([true,"false"])]{let mut v=input();v["exportAllowed"]=value;assert!(prepare(&v,&flag).is_err());}flag.store(true,Ordering::Release);assert!(prepare(&input(),&flag).is_err());}
 #[test]fn independent_qualification_rejects_forbidden_export(){let flag=AtomicBool::new(false);let p=prepare(&input(),&flag).unwrap();let mut r=finish(&p,None,&flag).unwrap();r.ledger.flows.get_mut(&(0,4)).unwrap()[0]-=q(1);r.ledger.add(0,0,3,q(1)).unwrap();assert!(crate::validation::first(&p,None,None,&r,&flag).is_err());}
}

#[cfg(test)]
mod demand_asset_tests{
 use super::*;use crate::exact::integer;
 #[test]
 fn typed_demand_assets_reuse_only_immutable_inputs_and_keep_original_bus(){
  let q=|n|wire::out(&integer(n));let vector=|n|vec![q(n);N];let flag=AtomicBool::new(false);
  let source=json!({"base":vector(6),"wind":vector(1),"pv":vector(2),"imports":vector(20),"exports":vector(20),"onsite":[true,true],"allocation":"BALANCED"});
  let input=json!({"generation":2,"bus":{"base":vector(5)},"critical":vector(0),"charging":vector(1),"planned":vector(1),"requested":vector(1),"chargingEfficiency":q(1),"auxiliary":q(0),"storage":null,"diesel":null});
  let demand=json!({"base":vector(5),"critical":vector(0),"charging":vector(1),"planned":vector(1),"requested":vector(1),"chargingEfficiency":q(1),"auxiliary":q(0),"diesel":null});
  let assets=PreparedDemand::generic(&demand).unwrap();
  let expected=coordinate_owned_typed(prepare(&source,&flag).unwrap(),&input,None,&flag).unwrap().internal();
  for _ in 0..2{assert_eq!(coordinate_generic_demand(prepare(&source,&flag).unwrap(),&demand,&assets,None,&flag).unwrap().internal(),expected);}
  let mut bad=demand.clone();bad["extra"]=true.into();assert!(PreparedDemand::generic(&bad).is_err());
  assert!(coordinate_generic_demand(prepare(&source,&flag).unwrap(),&demand,&assets,None,&AtomicBool::new(true)).is_err());
 }
}
