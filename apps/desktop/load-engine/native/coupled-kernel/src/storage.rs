use crate::{exact::{self, Answer, Q, integer}, wire::{self, field, out}};
use num_traits::{Zero, One};
use serde_json::{Value,json};
use std::sync::atomic::{AtomicBool, Ordering};

const N: usize=8760;
const SOURCES: [&str;4]=["WIND","PV","GRID","INITIAL_STORAGE"];
fn cancelled(flag: &AtomicBool) -> Answer<()> {
    if flag.load(Ordering::Acquire) { Err("FORMAL_CANCELLED".into()) } else { Ok(()) }
}

#[derive(Clone)]
pub struct Action { pub charges: [Q;3], pub discharge: Q }
fn requests(v: &Value, key: &str, present: &[bool;3]) -> Answer<Vec<Action>> {
    let a=v[key].as_array().filter(|a|a.len()==N).ok_or("COUPLED_STORAGE_INVALID")?;
    a.iter().map(|r| {
        let mut charges=std::array::from_fn(|_|Q::zero());
        for (kind,value) in r["charges"].as_object().ok_or("CANDIDATE_ACTION_INVALID")? {
            let i=SOURCES[..3].iter().position(|s|s==kind).ok_or("CANDIDATE_ACTION_INVALID")?;
            if !present[i] { return Err("CANDIDATE_ACTION_INVALID".into()); }
            charges[i]=wire::q(value)?; wire::nonnegative(&charges[i],"CANDIDATE_ACTION_INVALID")?;
        }
        let discharge=field(r,"discharge")?; wire::nonnegative(&discharge,"CANDIDATE_ACTION_INVALID")?;
        if !discharge.is_zero() && charges.iter().any(|q|!q.is_zero()) { return Err("SIMULTANEOUS_ACTION_INVALID".into()); }
        if !charges[2].is_zero() && (!charges[0].is_zero() || !charges[1].is_zero()) { return Err("DAILY_REQUEST_PRIORITY_INVALID".into()); }
        Ok(Action { charges,discharge })
    }).collect()
}

pub fn allocation(shared: &Q, wind: &Q, pv: &Q, policy: &str) -> Answer<[Q;2]> {
    match policy {
        "WIND_FIRST" => { let w=shared.min(wind).clone(); let p=(shared-&w).min(pv.clone()); Ok([w,p]) },
        "PV_FIRST" => { let p=shared.min(pv).clone(); let w=(shared-&p).min(wind.clone()); Ok([w,p]) },
        "BALANCED" | "BALANCED_50_50_TRANSFER" => {
            let half=exact::checked_div(shared,&integer(2))?;
            let w=half.clone().min(wind.clone()); let p=half.clone().min(pv.clone());
            let wg=(&half-&p).min(wind-&w); let pg=(&half-&w).min(pv-&p);
            Ok([exact::checked_add(&w,&wg)?,exact::checked_add(&p,&pg)?])
        },
        _ => Err("BALANCED_ALLOCATION_INVARIANT_BROKEN".into())
    }
}

#[derive(Clone)]
pub struct Lot { pub source: usize, pub hour: i64, stored: Q, balance: Q, source_ac: Q }
#[derive(Clone)]
pub struct Event {pub hour:usize,pub charge_hour:i64,pub source:usize,pub discharge:bool,pub(crate) battery:Q,pub(crate) delivered:Q}
#[derive(Clone)]
pub struct Chain { inventory: Q, eta_c: Q, eta_d: Q, pub lots: Vec<Lot>, pub events: Vec<Event>, head: usize,
               repeat_charge: [Vec<Q>;3], repeat_discharge: Vec<Q> }
impl Chain {
    fn new(initial: Q, eta_c: Q, eta_d: Q) -> Answer<Self> {
        wire::nonnegative(&initial,"COUPLED_ENERGY_INVALID")?;
        if eta_c<=Q::zero() || eta_c>Q::one() || eta_d<=Q::zero() || eta_d>Q::one() { return Err("COUPLED_STORAGE_INVALID".into()); }
        let lots=if initial.is_zero() { vec![] } else { vec![Lot{source:3,hour:-1,stored:initial.clone(),balance:initial.clone(),source_ac:Q::zero()}] };
        Ok(Self{inventory:initial,eta_c,eta_d,lots,events:vec![],head:0,
                repeat_charge:std::array::from_fn(|_|vec![Q::zero();N]),repeat_discharge:vec![Q::zero();N]})
    }
    fn charge(&mut self,hour: usize,charges: &[Q;3]) -> Answer<()> {
        for q in charges { wire::nonnegative(q,"COUPLED_ENERGY_INVALID")?; }
        let stored=charges.iter().cloned().sum::<Q>()*&self.eta_c;
        exact::checked(&(&self.inventory+&stored))?;
        for (source,q) in charges.iter().enumerate() {
            if !q.is_zero() { let stored=q*&self.eta_c; self.lots.push(Lot{source,hour:hour as i64,source_ac:q.clone(),balance:stored.clone(),stored}); }
        }
        self.inventory+=stored; Ok(())
    }
    fn consume(&mut self,hour: usize,amount: &Q,kind: &str) -> Answer<()> {
        wire::nonnegative(amount,"COUPLED_ENERGY_INVALID")?;
        if amount>&self.inventory { return Err("COUPLED_STORAGE_BALANCE_INVALID".into()); }
        let mut remaining=amount.clone();
        while !remaining.is_zero() {
            while self.lots.get(self.head).ok_or("COUPLED_STORAGE_BALANCE_INVALID")?.balance.is_zero() { self.head+=1; }
            let charge_hour=self.lots[self.head].hour; let start=self.head;
            let mut end=start; let mut total=Q::zero();
            while end<self.lots.len() && self.lots[end].hour==charge_hour { total+=&self.lots[end].balance; end+=1; }
            let taken=remaining.clone().min(total.clone());
            for i in start..end {
                let lot=&mut self.lots[i];
                if lot.balance.is_zero() { continue; }
                // A single remaining source owns the entire same-hour lot.
                // Cancel the identical balance/total before multiplication;
                // mixed-source lots retain the original proportional formula.
                let q=if lot.balance==total { taken.clone() } else { &taken*&lot.balance/&total };
                let delivered=if kind=="DISCHARGE" { &q*&self.eta_d } else { Q::zero() };
                self.events.push(Event{hour,charge_hour,source:lot.source,discharge:kind=="DISCHARGE",battery:q.clone(),delivered:delivered.clone()});
                lot.balance-=&q;
                if kind=="DISCHARGE" && charge_hour>=0 {
                    self.repeat_charge[lot.source][charge_hour as usize]+=&q/&self.eta_c;
                    self.repeat_discharge[hour]+=&q;
                }
            }
            remaining-=taken;
        }
        self.inventory-=amount; Ok(())
    }
}

pub fn execute(v: &Value, flag: &AtomicBool) -> Answer<Value> {
    execute_observed(v,flag,&|_|{})
}
/// Test scheduling hook only; the DLL entry uses a no-op observer.
pub fn execute_observed(v: &Value, flag: &AtomicBool, observe:&dyn Fn(usize)) -> Answer<Value> {
    cancelled(flag)?;let p=PreparedStorage::new(v)?;
    Ok(p.run(&p.primary,&p.secondary,flag,observe)?.internal())
}

pub struct Hour {pub charges:[Q;3],pub charged:Q,pub stored:Q,pub discharged:Q,pub delivered:Q,pub auxiliary:Q,pub battery:Q}
pub struct StorageResult {pub hours:Vec<Hour>,pub chain:Chain,initial:Q,final_battery:Q}
impl StorageResult {
 pub fn annual_configuration(&self,p:&PreparedStorage)->Answer<Value>{
    let total:Q=self.hours.iter().map(|h|h.discharged.clone()).sum();
    let repeat:Q=self.chain.repeat_discharge.iter().cloned().sum();
    let cycles=|q:&Q|if p.capacity.is_zero(){Q::zero()}else{q/&p.capacity};
    let paths=self.chain.events.iter().filter(|e|e.discharge&&e.charge_hour>=0).map(|e|json!({"source":SOURCES[e.source],"chargeIndex":e.charge_hour,"dischargeIndex":e.hour,"sourceAcKwh":out(&(&e.battery/&p.eta_c)),"deliveredKwh":out(&e.delivered)})).collect::<Vec<_>>();
    let charge:Vec<Q>=(0..3).map(|i|self.hours.iter().map(|h|h.charges[i].clone()).sum()).collect();
    let delivered:Q=self.hours.iter().map(|h|h.delivered.clone()).sum();
    let initial:Q=self.chain.events.iter().filter(|e|e.source==3&&e.discharge).map(|e|e.delivered.clone()).sum();
    let grid=p.secondary.iter().enumerate().filter(|(_,a)|!a.charges[2].is_zero()).map(|(h,a)|json!({"hour":h,"value":out(&a.charges[2])})).collect::<Vec<_>>();
    Ok(json!({"chargePowerKw":out(&p.charge_power),"dischargePowerKw":out(&p.discharge_power),"repeatablePaths":paths,"gridChargePlan":grid,"firstCycles":out(&cycles(&total)),"repeatCycles":out(&cycles(&repeat)),"firstDischargeKwh":out(&delivered),"repeatDischargeKwh":out(&(&repeat*&p.eta_d)),"firstChargeBySourceKwh":{"WIND":out(&charge[0]),"PV":out(&charge[1]),"GRID":out(&charge[2])},"initialInventoryDischargeKwh":out(&initial)}))
 }
 pub fn internal(&self)->Value{
    let hours:Vec<Value>=self.hours.iter().map(|h|{
        let charges:serde_json::Map<String,Value>=h.charges.iter().enumerate().filter(|(_,q)|!q.is_zero()).map(|(i,q)|(SOURCES[i].into(),out(q))).collect();
        crate::object([("gridChargeKwh",out(&h.charges[2])),("chargeBySource",Value::Object(charges)),("chargeKwh",out(&h.charged)),("storedKwh",out(&h.stored)),("batteryDischargeKwh",out(&h.discharged)),("loadDischargeKwh",out(&h.delivered)),("auxiliaryKwh",out(&h.auxiliary)),("batteryKwh",out(&h.battery))])
    }).collect();
    let chain=&self.chain;
    let lots:Vec<Value>=chain.lots.iter().map(|r|crate::object([("source",SOURCES[r.source].into()),("chargeHour",r.hour.into()),("storedKwh",out(&r.stored)),("balance",out(&r.balance)),("sourceAcKwh",out(&r.source_ac))])).collect();
    let events:Vec<Value>=chain.events.iter().map(|e|crate::object([("hour",e.hour.into()),("chargeHour",e.charge_hour.into()),("source",SOURCES[e.source].into()),("kind",(if e.discharge{"DISCHARGE"}else{"AUXILIARY_LOSS"}).into()),("batteryKwh",out(&e.battery)),("deliveredKwh",out(&e.delivered))])).collect();
    crate::object([("hours",Value::Array(hours)),("initialBatteryKwh",out(&self.initial)),("finalBatteryKwh",out(&self.final_battery)),("lots",Value::Array(lots)),("events",Value::Array(events)),("head",chain.head.into()),("inventory",out(&chain.inventory)),("repeatableChargeBySource",crate::object([("WIND",wire::values(&chain.repeat_charge[0])),("PV",wire::values(&chain.repeat_charge[1])),("GRID",wire::values(&chain.repeat_charge[2]))])),("repeatableDischargeByHour",wire::values(&chain.repeat_discharge))])
 }
 pub fn initial_deliveries(&self)->Vec<Q>{
    let mut v=vec![Q::zero();N];for e in &self.chain.events{if e.source==3&&e.discharge{v[e.hour]+=&e.delivered;}}v
 }
}
#[derive(Clone)]
pub struct PreparedStorage {
 pub(crate) capacity:Q,pub(crate) initial:Q,pub(crate) initial_absolute:Q,pub(crate) usable_capacity:Q,pub(crate) charge_power:Q,pub(crate) discharge_power:Q,
 pub eta_c:Q,pub eta_d:Q,aux:Vec<Q>,head:Vec<Q>,space:Vec<Q>,available:[Vec<Q>;3],
 pub primary:Vec<Action>,pub secondary:Vec<Action>,pub(crate) renewable_prices:std::collections::BTreeMap<usize,Q>,policy:String,grid_first:bool,priority:Option<crate::storage_priority::PricePriority>,minimum_spread:Option<Q>,
}
/// Qualification-local lifetime: the source and its secondary actions cannot
/// change while a replay exists. Nothing survives a capacity/source generation.
const REPLAY_STRIDE:usize=720;
const REPLAY_LIMIT:usize=(N+REPLAY_STRIDE-1)/REPLAY_STRIDE;
#[derive(Clone)]
struct StorageCheckpoint{hour:usize,inventory:Q,chain:Chain}
pub(crate) struct StorageReplay<'a>{source:&'a PreparedStorage,enabled:bool,result:Option<StorageResult>,checkpoints:Vec<StorageCheckpoint>}
impl StorageReplay<'_>{
 pub(crate) fn run(&mut self,primary:&[Action],dirty_from:usize,flag:&AtomicBool,observe:&dyn Fn(usize))->Answer<&StorageResult>{
  let old=self.result.take();if dirty_from>=N{self.checkpoints.clear();return Err("COUPLED_STORAGE_INVALID".into());}
  let previous=if self.enabled{old.map(|result|(result,std::mem::take(&mut self.checkpoints),dirty_from))}else{drop(old);None};
  let(result,checkpoints)=self.source.run_internal(primary,&self.source.secondary,flag,observe,previous,self.enabled)?;
  self.checkpoints=checkpoints;self.result=Some(result);Ok(self.result.as_ref().unwrap())
 }
 pub(crate) fn finish(self)->Answer<StorageResult>{self.result.ok_or_else(||"COUPLED_STORAGE_REPLAY_INCOMPLETE".into())}
}
impl PreparedStorage {
 pub(crate) fn replay(&self,enabled:bool)->StorageReplay<'_>{StorageReplay{source:self,enabled,result:None,checkpoints:Vec::new()}}
 pub fn fixed(v:&Value,prices:&[Q],flag:&AtomicBool)->Answer<Self>{Self::fixed_constraints(v,prices,None,flag)}
 pub fn fixed_from_bus(v:&Value,prices:&[Q],bus:&crate::bus::Prepared,flag:&AtomicBool)->Answer<Self>{Self::fixed_constraints(v,prices,Some(bus),flag)}
 fn source_costs(v:&Value)->Answer<std::collections::BTreeMap<usize,Q>>{
  let o=v["renewablePrices"].as_object().filter(|o|!o.is_empty()).ok_or("COUPLED_STORAGE_SOURCE_PRICES_INVALID")?;
  let mut prices=std::collections::BTreeMap::new();
  for key in o.keys(){let index=match key.as_str(){"WIND"=>0,"PV"=>1,_=>return Err("COUPLED_STORAGE_SOURCE_PRICES_INVALID".into())};prices.insert(index,field(&v["renewablePrices"],key)?);}
  Ok(prices)
 }
 fn fixed_constraints(v:&Value,prices:&[Q],bus:Option<&crate::bus::Prepared>,flag:&AtomicBool)->Answer<Self>{
    cancelled(flag)?;
    const OLD:[&str;15]=["planVersion","capacity","initialUsable","initialAbsolute","usableCapacity","chargePower","dischargePower","etaC","etaD","auxiliary","headroom","space","available","gridWindows","allocation"];
    const BUS:[&str;13]=["planVersion","capacity","initialUsable","initialAbsolute","usableCapacity","chargePower","dischargePower","etaC","etaD","auxiliary","reserve","gridWindows","allocation"];
    let general=matches!(v["planVersion"].as_str(),Some("REGIONAL_COUPLED_D1_V1"|"REGIONAL_COUPLED_BUS_D1_V1"));
    let source_aware=general&&v.get("renewablePrices").is_some()||matches!(v["planVersion"].as_str(),Some("REGIONAL_BUS_D1_V8"|"REGIONAL_D1_V7"));
    let latest=general||source_aware||matches!(v["planVersion"].as_str(),Some("REGIONAL_BUS_D1_V6"|"REGIONAL_D1_V5"));
    let current=latest||matches!(v["planVersion"].as_str(),Some("REGIONAL_BUS_D1_V4"|"REGIONAL_D1_V3"));
    let modern=current||matches!(v["planVersion"].as_str(),Some("REGIONAL_BUS_D1_V3"|"REGIONAL_D1_V2"));
    let from_bus=matches!(v["planVersion"].as_str(),Some("REGIONAL_BUS_D1_V2"|"REGIONAL_BUS_D1_V3"|"REGIONAL_BUS_D1_V4"|"REGIONAL_BUS_D1_V6"|"REGIONAL_BUS_D1_V8"|"REGIONAL_COUPLED_BUS_D1_V1"));let fields:&[&str]=if from_bus{&BUS}else{&OLD};
    let object=v.as_object().ok_or("COUPLED_FIXED_STORAGE_INVALID")?;
    if object.len()!=fields.len()+usize::from(modern)+2*usize::from(current)+usize::from(source_aware)||object.keys().any(|k|!fields.contains(&k.as_str())&&!(modern&&k=="chargingStrategy")&&!(current&&matches!(k.as_str(),"dispatchPolicy"|"minimumSpread"))&&!(source_aware&&k=="renewablePrices"))||(!from_bus&&!general&&!matches!(v["planVersion"].as_str(),Some("REGIONAL_D1_V1"|"REGIONAL_D1_V2"|"REGIONAL_D1_V3"|"REGIONAL_D1_V5"|"REGIONAL_D1_V7")))||(from_bus&&bus.is_none())||prices.len()!=N{return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
    if modern&&!matches!(v["chargingStrategy"].as_str(),Some("RENEWABLE_FIRST"|"ARBITRAGE_FIRST"|"VPP_FIRST")){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
    let grid_first=modern&&matches!(v["chargingStrategy"].as_str(),Some("ARBITRAGE_FIRST"|"VPP_FIRST"));
    let minimum_spread=if current{if v["dispatchPolicy"]!=if source_aware{"PRICE_PRIORITY_V3"}else if latest{"PRICE_PRIORITY_V2"}else{"PRICE_PRIORITY_V1"}{return Err("COUPLED_FIXED_STORAGE_INVALID".into());}let q=field(v,"minimumSpread")?;wire::nonnegative(&q,"COUPLED_FIXED_STORAGE_INVALID")?;Some(q)}else{None};
    let capacity=field(v,"capacity")?;let initial=field(v,"initialUsable")?;let initial_absolute=field(v,"initialAbsolute")?;
    let usable_capacity=field(v,"usableCapacity")?;let charge_power=field(v,"chargePower")?;let discharge_power=field(v,"dischargePower")?;
    let eta_c=field(v,"etaC")?;let eta_d=field(v,"etaD")?;
    if [&capacity,&initial,&initial_absolute,&usable_capacity,&charge_power,&discharge_power].into_iter().any(|q|q<&Q::zero())||initial>usable_capacity||initial>initial_absolute||eta_c<=Q::zero()||eta_c>Q::one()||eta_d<=Q::zero()||eta_d>Q::one(){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
    let aux=wire::vector(v,"auxiliary",N)?;
    let (head,space,available)=if from_bus{
        let p=bus.ok_or("COUPLED_FIXED_STORAGE_INVALID")?;let reserve=field(v,"reserve")?;
        if reserve<Q::zero()||!general&&((p.onsite[0]&&p.onsite[1])||(!p.onsite[0]&&p.wind.iter().any(|q|!q.is_zero()))||(!p.onsite[1]&&p.pv.iter().any(|q|!q.is_zero()))){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
        (p.headroom.clone(),p.residual.iter().map(|q|(q-&reserve).max(Q::zero())).collect::<Vec<_>>(),[p.surplus[0].clone(),p.surplus[1].clone(),p.headroom.clone()])
    }else{
        let head=wire::vector(v,"headroom",N)?;let space=wire::vector(v,"space",N)?;
        let sources=v["available"].as_object().ok_or("COUPLED_FIXED_STORAGE_INVALID")?;
        if !sources.contains_key("GRID")||sources.keys().any(|s|!matches!(s.as_str(),"GRID"|"PV")&&!(general&&s=="WIND")){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
        let mut available:[Vec<Q>;3]=std::array::from_fn(|_|vec![Q::zero();N]);
        for (i,kind) in SOURCES[..3].iter().enumerate(){if sources.contains_key(*kind){available[i]=wire::vector(&v["available"],kind,N)?;}}
        (head,space,available)
    };
    for q in aux.iter().chain(&head).chain(&space).chain(available.iter().flatten()){cancelled(flag)?;exact::checked(q)?;if q<&Q::zero(){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}}
    let policy=v["allocation"].as_str().filter(|s|matches!(*s,"WIND_FIRST"|"PV_FIRST"|"BALANCED"|"BALANCED_50_50_TRANSFER")).ok_or("COUPLED_FIXED_STORAGE_INVALID")?.to_owned();
    let mut secondary=vec![Action{charges:std::array::from_fn(|_|Q::zero()),discharge:Q::zero()};N];
    let mut touched=vec![false;N];
    for row in v["gridWindows"].as_array().filter(|a|a.len()<=N).ok_or("COUPLED_FIXED_STORAGE_INVALID")?{
        cancelled(flag)?;let a=row.as_array().filter(|a|a.len()==4).ok_or("COUPLED_FIXED_STORAGE_INVALID")?;
        let indices=a.iter().map(|q|q.as_u64().filter(|q|*q<=N as u64).map(|q|q as usize).ok_or("COUPLED_FIXED_STORAGE_INVALID")).collect::<Result<Vec<_>,_>>()?;
        let (a,b,c,d)=(indices[0],indices[1],indices[2],indices[3]);
        if !(a<b&&b<=c&&c<d){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
        for hour in (a..b).chain(c..d){if touched[hour]{return Err("COUPLED_FIXED_STORAGE_INVALID".into());}touched[hour]=true;}
        for hour in a..b{secondary[hour].charges[2]=charge_power.clone();}
        for hour in c..d{secondary[hour].discharge=exact::checked_div(&discharge_power,&eta_d)?;}
    }
    let renewable_prices=if source_aware{Self::source_costs(v)?}else{std::collections::BTreeMap::new()};
    let renewable=if from_bus&&bus.unwrap().onsite[0]{0}else{1};
    let primary=if general{vec![Action{charges:std::array::from_fn(|_|Q::zero()),discharge:Q::zero()};N]}else{Self::renewable_requests(renewable,&available[renewable],&space,prices,&eta_c,&eta_d,minimum_spread.is_some(),renewable_prices.get(&renewable),minimum_spread.as_ref(),flag)?};
    let priority=if let Some(spread)=&minimum_spread{let renewable=(0..N).map(|h|&available[0][h]+&available[1][h]).collect::<Vec<_>>();let build=if latest{crate::storage_priority::PricePriority::new}else{crate::storage_priority::PricePriority::legacy};Some(if source_aware{crate::storage_priority::PricePriority::with_source_supply(prices,&space,&discharge_power,&eta_c,&eta_d,spread,&aux,&renewable,&charge_power,&usable_capacity,!grid_first,&renewable_prices,&available,flag)?}else{build(prices,&space,&discharge_power,&eta_c,&eta_d,spread,&aux,&renewable,&charge_power,&usable_capacity,!grid_first,flag)?})}else{None};
    Ok(Self{capacity,initial,initial_absolute,usable_capacity,charge_power,discharge_power,eta_c,eta_d,aux,head,space,available,primary,secondary,policy,grid_first,priority,minimum_spread,renewable_prices})
 }
 pub fn general_requests(&self,prices:&[Q],source_prices:&std::collections::BTreeMap<usize,Vec<Q>>,flag:&AtomicBool)->Answer<Vec<Action>>{
    if prices.len()!=N||source_prices.values().any(|v|v.len()!=N){return Err("COUPLED_FIXED_STORAGE_INVALID".into());}
    if self.available[0].iter().chain(&self.available[1]).all(Q::is_zero){return Ok(vec![Action{charges:std::array::from_fn(|_|Q::zero()),discharge:Q::zero()};N]);}
    let mut future=vec![None;N];let mut best:Option<Q>=None;
    for h in (0..N).rev(){cancelled(flag)?;if (h+1)%24==0{best=None;}future[h]=best.clone();if !self.space[h].is_zero(){best=Some(best.map_or_else(||prices[h].clone(),|q|q.max(prices[h].clone())));}}
    let mut rows=Vec::with_capacity(N);
    for h in 0..N{
      cancelled(flag)?;let has_surplus=!self.available[0][h].is_zero()||!self.available[1][h].is_zero();let mut charges=std::array::from_fn(|_|Q::zero());
      for source in 0..2{if self.available[source][h].is_zero(){continue;}let cost=source_prices.get(&source).ok_or("V4_FIRST_SOURCE_PRICE_MISSING")?;
        if let Some(later)=&future[h]{let value=exact::checked_mul(&exact::checked_mul(later,&self.eta_c)?,&self.eta_d)?;if exact::checked_add(&value,&(-&cost[h]))?>Q::zero(){charges[source]=self.available[source][h].clone();}}
      }
      rows.push(Action{charges,discharge:if has_surplus{Q::zero()}else{exact::checked_div(&self.space[h],&self.eta_d)?}});
    }Ok(rows)
 }
 fn renewable_requests(source:usize,surplus:&[Q],space:&[Q],prices:&[Q],eta_c:&Q,eta_d:&Q,daily:bool,source_price:Option<&Q>,spread:Option<&Q>,flag:&AtomicBool)->Answer<Vec<Action>>{
    let mut best:Option<Q>=None;let mut future=vec![None;N];
    for h in (0..N).rev(){cancelled(flag)?;if daily&&(h+1)%24==0{best=None;}future[h]=best.clone();if !space[h].is_zero(){best=Some(best.map_or_else(||prices[h].clone(),|q|q.max(prices[h].clone())));}}
    let mut primary=Vec::with_capacity(N);
    for h in 0..N{
        cancelled(flag)?;let raw=&surplus[h];let mut charges=std::array::from_fn(|_|Q::zero());
        let discharge=if raw.is_zero(){exact::checked_div(&space[h],eta_d)?}else{Q::zero()};
        if !raw.is_zero(){if let Some(later)=&future[h]{
            let value=exact::checked_mul(&exact::checked_mul(later,eta_c)?,eta_d)?;
            let cost=source_price.unwrap_or(&prices[h]);
            if exact::checked_add(&value,&(-cost))?>Q::zero()&&(source_price.is_none()||later-cost>=*spread.ok_or("COUPLED_STORAGE_SOURCE_PRICES_INVALID")?){charges[source]=raw.clone();}
        }}
        primary.push(Action{charges,discharge});
    }
    Ok(primary)
 }

 /// Original D1 surplus/deficit and strict future-price proposal rules,
 /// specialized to one onsite renewable source plus STORAGE in LOAD mode. No physical answer is
 /// reused: the complete SOC/FIFO qualification still runs afterwards.
 pub fn for_renewable_bus(&self,p:&crate::bus::Prepared,prices:&[Q],reserve:&Q,flag:&AtomicBool)->Answer<Self>{
    if prices.len()!=N||p.onsite[0]&&p.onsite[1]||(!p.onsite[0]&&p.wind.iter().any(|q|!q.is_zero()))||(!p.onsite[1]&&p.pv.iter().any(|q|!q.is_zero())){
        return Err("V6_RENEWABLE_SOURCE_REPREPARATION_REQUIRED".into());
    }
    let mut next=self.clone();next.head=p.headroom.clone();
    next.space=p.residual.iter().map(|q|(q-reserve).max(Q::zero())).collect();
    next.available=[p.surplus[0].clone(),p.surplus[1].clone(),p.headroom.clone()];
    let renewable=if p.onsite[0]{0}else{1};
    next.primary=Self::renewable_requests(renewable,&next.available[renewable],&next.space,prices,&next.eta_c,&next.eta_d,next.minimum_spread.is_some(),next.renewable_prices.get(&renewable),next.minimum_spread.as_ref(),flag)?;
    if let Some(spread)=&next.minimum_spread{let renewable=(0..N).map(|h|&next.available[0][h]+&next.available[1][h]).collect::<Vec<_>>();let build=if next.priority.as_ref().is_some_and(|p|p.is_intraday()){crate::storage_priority::PricePriority::new}else{crate::storage_priority::PricePriority::legacy};next.priority=Some(if next.renewable_prices.is_empty(){build(prices,&next.space,&next.discharge_power,&next.eta_c,&next.eta_d,spread,&next.aux,&renewable,&next.charge_power,&next.usable_capacity,!next.grid_first,flag)?}else{crate::storage_priority::PricePriority::with_source_supply(prices,&next.space,&next.discharge_power,&next.eta_c,&next.eta_d,spread,&next.aux,&renewable,&next.charge_power,&next.usable_capacity,!next.grid_first,&next.renewable_prices,&next.available,flag)?});}
    Ok(next)
 }
 /// An independent storage baseline has only its original regional grid
 /// windows. No renewable deficit action may discharge it outside those windows.
 pub fn for_independent_bus(&self,p:&crate::bus::Prepared,prices:&[Q],reserve:&Q,flag:&AtomicBool)->Answer<Self>{
    if p.pv.iter().chain(p.wind.iter()).any(|q|!q.is_zero()){return Err("BASELINE_SOURCE_INVALID".into());}
    let mut next=self.for_renewable_bus(p,prices,reserve,flag)?;
    next.primary=vec![Action{charges:std::array::from_fn(|_|Q::zero()),discharge:Q::zero()};N];
    Ok(next)
 }
 pub fn new(v:&Value)->Answer<Self>{
    let capacity=field(v,"capacity")?;let initial=field(v,"initialUsable")?;let initial_absolute=field(v,"initialAbsolute")?;
    let usable_capacity=field(v,"usableCapacity")?;let charge_power=field(v,"chargePower")?;let discharge_power=field(v,"dischargePower")?;
    let eta_c=field(v,"etaC")?;let eta_d=field(v,"etaD")?;
    let aux=wire::vector(v,"auxiliary",N)?;let head=wire::vector(v,"headroom",N)?;let space=wire::vector(v,"space",N)?;
    let mut present=[false;3]; let mut available:[Vec<Q>;3]=std::array::from_fn(|_|vec![Q::zero();N]);
    for (i,kind) in SOURCES[..3].iter().enumerate() {
        if v["available"].get(*kind).is_some() { present[i]=true; available[i]=wire::vector(&v["available"],kind,N)?; }
    }
    let primary=requests(v,"primary",&present)?; let secondary=requests(v,"secondary",&present)?;
    let policy=v["allocation"].as_str().ok_or("COUPLED_STORAGE_INVALID")?.to_owned();
    let minimum_spread=if v.get("dispatchPolicy").is_some(){if !matches!(v["dispatchPolicy"].as_str(),Some("PRICE_PRIORITY_V1"|"PRICE_PRIORITY_V2"|"PRICE_PRIORITY_V3")){return Err("COUPLED_STORAGE_INVALID".into());}let q=field(v,"minimumSpread")?;wire::nonnegative(&q,"COUPLED_STORAGE_INVALID")?;Some(q)}else{None};
    let renewable_prices=if v["dispatchPolicy"]=="PRICE_PRIORITY_V3"{Self::source_costs(v)?}else{std::collections::BTreeMap::new()};
    if v.get("renewablePrices").is_some()&&renewable_prices.is_empty(){return Err("COUPLED_STORAGE_SOURCE_PRICES_INVALID".into());}
    let priority=if let Some(spread)=&minimum_spread{let prices=wire::vector(v,"dispatchPrices",N)?;let renewable=(0..N).map(|h|&available[0][h]+&available[1][h]).collect::<Vec<_>>();let build=if v["dispatchPolicy"]=="PRICE_PRIORITY_V2"{crate::storage_priority::PricePriority::new}else{crate::storage_priority::PricePriority::legacy};Some(if renewable_prices.is_empty(){build(&prices,&space,&discharge_power,&eta_c,&eta_d,spread,&aux,&renewable,&charge_power,&usable_capacity,!matches!(v["chargingStrategy"].as_str(),Some("ARBITRAGE_FIRST"|"VPP_FIRST")),&AtomicBool::new(false))?}else{crate::storage_priority::PricePriority::with_source_supply(&prices,&space,&discharge_power,&eta_c,&eta_d,spread,&aux,&renewable,&charge_power,&usable_capacity,!matches!(v["chargingStrategy"].as_str(),Some("ARBITRAGE_FIRST"|"VPP_FIRST")),&renewable_prices,&available,&AtomicBool::new(false))?})}else{None};
    Ok(Self{capacity,initial,initial_absolute,usable_capacity,charge_power,discharge_power,eta_c,eta_d,aux,head,space,available,primary,secondary,policy,grid_first:matches!(v["chargingStrategy"].as_str(),Some("ARBITRAGE_FIRST"|"VPP_FIRST")),priority,minimum_spread,renewable_prices})
 }
 pub fn run(&self,primary:&[Action],secondary:&[Action],flag:&AtomicBool,observe:&dyn Fn(usize))->Answer<StorageResult>{
    self.run_internal(primary,secondary,flag,observe,None,false).map(|(result,_)|result)
 }
 fn run_internal(&self,primary:&[Action],secondary:&[Action],flag:&AtomicBool,observe:&dyn Fn(usize),previous:Option<(StorageResult,Vec<StorageCheckpoint>,usize)>,record_checkpoints:bool)->Answer<(StorageResult,Vec<StorageCheckpoint>)>{
    cancelled(flag)?;if primary.len()!=N||secondary.len()!=N{return Err("COUPLED_STORAGE_INVALID".into());}
    let (capacity,initial,initial_absolute,usable_capacity,charge_power,discharge_power,eta_c,eta_d)=(self.capacity.clone(),self.initial.clone(),self.initial_absolute.clone(),self.usable_capacity.clone(),self.charge_power.clone(),self.discharge_power.clone(),self.eta_c.clone(),self.eta_d.clone());
    let (aux,head,space,available,policy)=(&self.aux,&self.head,&self.space,&self.available,self.policy.as_str());
    let floor=&initial_absolute-&initial;
    let(mut chain,mut inventory,mut hours,mut checkpoints,start)=if let Some((mut old,mut checkpoints,dirty_from))=previous{
        if !record_checkpoints||old.hours.len()!=N||dirty_from>=N||checkpoints.len()>REPLAY_LIMIT{return Err("COUPLED_STORAGE_REPLAY_INVALID".into());}
        let index=checkpoints.iter().rposition(|p|p.hour<=dirty_from).ok_or("COUPLED_STORAGE_REPLAY_INVALID")?;
        let checkpoint=checkpoints[index].clone();let start=checkpoint.hour;
        old.hours.truncate(start);checkpoints.truncate(index+1);
        (checkpoint.chain,checkpoint.inventory,old.hours,checkpoints,start)
    }else{(Chain::new(initial.clone(),eta_c.clone(),eta_d.clone())?,initial,Vec::with_capacity(N),Vec::new(),0)};
    for h in start..N {
        // Snapshot the pre-hour FIFO, including pending lots and earlier match
        // events. Later matching must never mutate an older checkpoint.
        if record_checkpoints&&h%REPLAY_STRIDE==0&&checkpoints.last().is_none_or(|p|p.hour!=h){
            if checkpoints.len()>=REPLAY_LIMIT{return Err("COUPLED_STORAGE_REPLAY_INVALID".into());}
            checkpoints.push(StorageCheckpoint{hour:h,inventory:inventory.clone(),chain:chain.clone()});
        }
        observe(h);
        cancelled(flag)?;
        let before=inventory.clone(); let mut actual:[Q;3]=std::array::from_fn(|_|Q::zero());
        let mut charged=Q::zero(); let mut discharged=Q::zero();
        if !capacity.is_zero() {
            exact::checked(&usable_capacity)?; exact::checked(&inventory)?;
            if inventory<Q::zero() || inventory>usable_capacity || aux[h]>inventory { return Err("SOC_BOUNDARY_VIOLATION".into()); }
            inventory=exact::checked_add(&inventory,&(-&aux[h]))?;
            let discharge_bound=self.priority.as_ref().map(|p|p.discharge_limit(h,&inventory,chain.lots[chain.head..].iter().map(|l|(l.source,l.hour,l.balance.clone())),&aux[h]));
            let original=if self.grid_first{[&secondary[h],&primary[h]]}else{[&primary[h],&secondary[h]]};
            let mut ordered=Vec::new();
            if self.grid_first&&!self.renewable_prices.is_empty()&&original.iter().all(|r|r.charges.iter().any(|q|!q.is_zero())&&r.discharge.is_zero()){
                // Competing charge sources use actual cost; leave discharge order intact.
                let mut groups=std::collections::BTreeMap::<Q,[Q;3]>::new();
                for r in original{for i in 0..3{if !r.charges[i].is_zero(){
                    let cost=if i==2{self.priority.as_ref().ok_or("STORAGE_PRICE_PRIORITY_INVALID")?.grid_price(h).clone()}else{self.renewable_prices.get(&i).ok_or("STORAGE_PRICE_PRIORITY_INVALID")?.clone()};
                    groups.entry(cost).or_insert_with(||std::array::from_fn(|_|Q::zero()))[i]=r.charges[i].clone();
                }}}
                for (_,caps) in groups{
                    if !caps[0].is_zero()||!caps[1].is_zero(){ordered.push(Action{charges:[caps[0].clone(),caps[1].clone(),Q::zero()],discharge:Q::zero()});}
                    if !caps[2].is_zero(){ordered.push(Action{charges:[Q::zero(),Q::zero(),caps[2].clone()],discharge:Q::zero()});}
                }
            }
            let requests=if ordered.is_empty(){original.to_vec()}else{ordered.iter().collect()};
            for r in requests {
                if r.charges.iter().any(|q|!q.is_zero()) && discharged.is_zero() {
                    let mut caps:[Q;3]=std::array::from_fn(|_|Q::zero());
                    for i in 0..3 { caps[i]=r.charges[i].clone().min(exact::checked_add(&available[i][h],&(-&actual[i]))?); }
                    if let Some(p)=&self.priority{for i in 0..3{caps[i]=caps[i].clone().min(p.charge_source_limit(h,&inventory,i));}}
                    caps[2]=caps[2].clone().min(exact::checked_add(&head[h],&(-&actual[2]))?);
                    let mut shared=caps.iter().cloned().sum::<Q>()
                        .min(exact::checked_add(&charge_power,&(-&charged))?)
                        .min(exact::checked_div(&exact::checked_add(&usable_capacity,&(-&inventory))?,&eta_c)?);
                    if let Some(p)=&self.priority{shared=shared.min(p.charge_limit(h,&inventory,!caps[2].is_zero()));}
                    exact::checked(&shared)?;
                    let taken=if !caps[2].is_zero() { [Q::zero(),Q::zero(),shared.clone()] } else {
                        let [w,p]=allocation(&shared,&caps[0],&caps[1],policy)?; [w,p,Q::zero()]
                    };
                    for i in 0..3 { if !taken[i].is_zero() { actual[i]=exact::checked_add(&actual[i],&taken[i])?; } }
                    charged=exact::checked_add(&charged,&shared)?;
                    inventory=exact::checked_add(&inventory,&exact::checked_mul(&shared,&eta_c)?)?;
                } else if !r.discharge.is_zero() && charged.is_zero() {
                    let delivered=exact::checked_mul(&discharged,&eta_d)?;
                    let mut amount=r.discharge.clone().min(inventory.clone())
                        .min(exact::checked_div(&exact::checked_add(&discharge_power,&(-&delivered))?,&eta_d)?)
                        .min(exact::checked_div(&exact::checked_add(&space[h],&(-&delivered))?,&eta_d)?);
                    if let Some(bound)=&discharge_bound{amount=amount.min((bound-&discharged).max(Q::zero()));}
                    discharged=exact::checked_add(&discharged,&amount)?; inventory=exact::checked_add(&inventory,&(-amount))?;
                }
            }
        }
        chain.consume(h,&aux[h],"AUXILIARY_LOSS")?; chain.charge(h,&actual)?; chain.consume(h,&discharged,"DISCHARGE")?;
        let stored=&charged*&eta_c;
        if chain.inventory!=inventory || inventory!=before+&stored-&discharged-&aux[h] { return Err("COUPLED_STORAGE_BALANCE_INVALID".into()); }
        let delivered=&discharged*&eta_d;
        hours.push(Hour{charges:actual,charged,stored,discharged,delivered,auxiliary:aux[h].clone(),battery:&floor+&inventory});
    }
    cancelled(flag)?;
    Ok((StorageResult{hours,initial:initial_absolute.clone(),final_battery:&floor+&inventory,chain},checkpoints))
 }
}

#[cfg(test)]
mod fixed_plan_tests {
 #[test]
 fn storage_replay_keeps_exact_results_and_skips_unchanged_prefix(){
  let flag=AtomicBool::new(false);let prices=vec![integer(4);N];let s=PreparedStorage::fixed(&fixture(),&prices,&flag).unwrap();let mut primary=s.primary.clone();let mut replay=s.replay(true);
  let count=std::cell::Cell::new(0);let observe=|_|count.set(count.get()+1);
  assert_eq!(replay.run(&primary,0,&flag,&observe).unwrap().internal(),s.run(&primary,&s.secondary,&flag,&|_|{}).unwrap().internal());assert_eq!(count.get(),N);
  for dirty in [8600,8650,8]{
   primary[dirty].charges=std::array::from_fn(|_|Q::zero());primary[dirty].discharge=Q::zero();count.set(0);
   let expected=s.run(&primary,&s.secondary,&flag,&|_|{}).unwrap();let actual=replay.run(&primary,dirty,&flag,&observe).unwrap();assert_eq!(actual.internal(),expected.internal());
   if dirty>720{assert!(count.get()<N,"qualification must reuse the unchanged prefix");}else{assert_eq!(count.get(),N,"earlier changes must rewind before the old checkpoint");}
  }
  assert_eq!(replay.finish().unwrap().internal(),s.run(&primary,&s.secondary,&flag,&|_|{}).unwrap().internal());
 }
 #[test]
 fn storage_replay_cancel_never_exposes_the_previous_result_and_disabled_replay_is_full(){
  let flag=AtomicBool::new(false);let s=PreparedStorage::fixed(&fixture(),&vec![integer(4);N],&flag).unwrap();
  for enabled in [false,true]{
   flag.store(false,Ordering::Release);let mut replay=s.replay(enabled);let count=std::cell::Cell::new(0);
   replay.run(&s.primary,0,&flag,&|_|count.set(count.get()+1)).unwrap();assert_eq!(count.get(),N);count.set(0);replay.run(&s.primary,N-1,&flag,&|_|count.set(count.get()+1)).unwrap();if enabled{assert!(count.get()<N);}else{assert_eq!(count.get(),N);}
   flag.store(true,Ordering::Release);assert_eq!(replay.run(&s.primary,N-1,&flag,&|_|{}).err().unwrap(),"FORMAL_CANCELLED");assert_eq!(replay.finish().err().unwrap(),"COUPLED_STORAGE_REPLAY_INCOMPLETE");
  }
  flag.store(false,Ordering::Release);let mut replay=s.replay(true);assert_eq!(replay.run(&s.primary,0,&flag,&|h|{if h==733{flag.store(true,Ordering::Release);}}).err().unwrap(),"FORMAL_CANCELLED");assert!(replay.finish().is_err());
 }
 #[test]
 fn storage_replay_restores_fifo_before_cross_checkpoint_matching_and_auxiliary_loss(){
  let flag=AtomicBool::new(false);let mut s=PreparedStorage::fixed(&fixture(),&vec![integer(4);N],&flag).unwrap();
  s.initial=integer(2);s.initial_absolute=integer(2);s.eta_c=exact::checked_div(&integer(9),&integer(10)).unwrap();s.eta_d=exact::checked_div(&integer(4),&integer(5)).unwrap();
  s.available[1][718]=integer(3);s.available[0][719]=integer(2);s.aux[720]=exact::checked_div(&integer(1),&integer(10)).unwrap();
  s.secondary=vec![Action{charges:std::array::from_fn(|_|Q::zero()),discharge:Q::zero()};N];let mut primary=s.secondary.clone();primary[718].charges[1]=integer(3);primary[719].charges[0]=integer(2);primary[721].discharge=integer(1);primary[723].discharge=integer(3);
  let mut replay=s.replay(true);assert_eq!(replay.run(&primary,0,&flag,&|_|{}).unwrap().internal(),s.run(&primary,&s.secondary,&flag,&|_|{}).unwrap().internal());
  primary[721].discharge=Q::zero();let count=std::cell::Cell::new(0);let actual=replay.run(&primary,721,&flag,&|_|count.set(count.get()+1)).unwrap();
  assert_eq!(actual.internal(),s.run(&primary,&s.secondary,&flag,&|_|{}).unwrap().internal());assert!(count.get()<N);
 }
 #[test]
 fn generic_d1_keeps_both_sources_and_never_turns_rejected_surplus_into_discharge(){
  let flag=AtomicBool::new(false);let q=|v|out(&integer(v));let mut v=fixture();
  v["planVersion"]=json!("REGIONAL_COUPLED_D1_V1");v["chargingStrategy"]=json!("RENEWABLE_FIRST");v["dispatchPolicy"]=json!("PRICE_PRIORITY_V2");v["minimumSpread"]=q(0);
  v["available"]["WIND"]=json!((0..N).map(|h|q(if h%24==8{2}else{0})).collect::<Vec<_>>());v["available"]["PV"]=json!((0..N).map(|h|q(if h%24==8{3}else{0})).collect::<Vec<_>>());
  let prices=vec![integer(4);N];let s=PreparedStorage::fixed(&v,&prices,&flag).unwrap();let mut costs=std::collections::BTreeMap::new();costs.insert(0,vec![integer(0);N]);costs.insert(1,vec![integer(0);N]);
  let primary=s.general_requests(&prices,&costs,&flag).unwrap();assert_eq!(primary[8].charges[0],integer(2));assert_eq!(primary[8].charges[1],integer(3));assert!(primary[8].discharge.is_zero());
  costs.insert(0,vec![integer(100);N]);costs.insert(1,vec![integer(100);N]);let rejected=s.general_requests(&prices,&costs,&flag).unwrap();assert!(rejected[8].charges.iter().all(Q::is_zero));assert!(rejected[8].discharge.is_zero());
  costs.remove(&0);assert!(s.general_requests(&prices,&costs,&flag).is_err());
  let mut no_renewables=s.clone();no_renewables.available[0]=vec![integer(0);N];no_renewables.available[1]=vec![integer(0);N];let idle=no_renewables.general_requests(&prices,&std::collections::BTreeMap::new(),&flag).unwrap();assert!(idle.iter().all(|a|a.discharge.is_zero()&&a.charges.iter().all(Q::is_zero)));
  v["extra"]=json!(true);assert!(PreparedStorage::fixed(&v,&prices,&flag).is_err());
 }
 use super::*;
 #[test]
 fn owned_bus_constraints_match_legacy_arrays_and_reject_shape_or_cancel(){
  let flag=AtomicBool::new(false);let prices=(0..N).map(|h|integer(if h%24==8{1}else{4})).collect::<Vec<_>>();
  let q=|v|out(&integer(v));
  let bus=crate::bus::prepare(&json!({"base":vec![q(5);N],"wind":vec![q(0);N],"pv":(0..N).map(|h|q(if h%24==8{11}else{0})).collect::<Vec<_>>(),"imports":vec![q(15);N],"exports":vec![q(15);N],"onsite":[false,true],"allocation":"PV_FIRST"}),&flag).unwrap();
  let mut old=fixture();old["headroom"]=wire::values(&bus.headroom);old["space"]=wire::values(&bus.residual);old["available"]=json!({"GRID":wire::values(&bus.headroom),"PV":wire::values(&bus.surplus[1])});
  let original=PreparedStorage::fixed(&old,&prices,&flag).unwrap();
  let mut compact=old.clone();for k in ["headroom","space","available"]{compact.as_object_mut().unwrap().remove(k);}
  compact["planVersion"]=json!("REGIONAL_BUS_D1_V2");compact["reserve"]=q(0);
  let actual=PreparedStorage::fixed_from_bus(&compact,&prices,&bus,&flag).unwrap();
  assert_eq!(actual.run(&actual.primary,&actual.secondary,&flag,&|_|{}).unwrap().internal(),original.run(&original.primary,&original.secondary,&flag,&|_|{}).unwrap().internal());
  assert!(PreparedStorage::fixed(&compact,&prices,&flag).is_err());
  for (key,bad) in [("reserve",q(-1)),("extra",json!(true)),("available",json!({})),("gridWindows",json!([[0,2,1,3]]))]{let mut v=compact.clone();v[key]=bad;assert!(PreparedStorage::fixed_from_bus(&v,&prices,&bus,&flag).is_err());}
  assert!(PreparedStorage::fixed_from_bus(&compact,&prices[..5],&bus,&flag).is_err());
  flag.store(true,Ordering::Release);assert_eq!(PreparedStorage::fixed_from_bus(&compact,&prices,&bus,&flag).err().unwrap(),"FORMAL_CANCELLED");
 }


 #[test]
 fn wind_owned_candidates_keep_wind_source_and_match_explicit_actions(){
  let flag=AtomicBool::new(false);let prices=(0..N).map(|h|integer(if h%24==8{1}else{4})).collect::<Vec<_>>();let q=|v|out(&integer(v));
  let bus=crate::bus::prepare(&json!({"base":vec![q(5);N],"wind":(0..N).map(|h|q(if h%24==8{11}else{0})).collect::<Vec<_>>(),"pv":vec![q(0);N],"imports":vec![q(15);N],"exports":vec![q(15);N],"onsite":[true,false],"allocation":"WIND_FIRST"}),&flag).unwrap();
  let mut v=fixture();for k in ["headroom","space","available"]{v.as_object_mut().unwrap().remove(k);}v["planVersion"]=json!("REGIONAL_BUS_D1_V2");v["reserve"]=q(0);v["allocation"]=json!("WIND_FIRST");
  let actual=PreparedStorage::fixed_from_bus(&v,&prices,&bus,&flag).unwrap();
  assert_eq!(actual.primary[8].charges[0],integer(6));assert!(actual.primary.iter().all(|a|a.charges[1].is_zero()));
  let repeated=actual.for_renewable_bus(&bus,&prices,&integer(0),&flag).unwrap();
  assert_eq!(actual.run(&actual.primary,&actual.secondary,&flag,&|_|{}).unwrap().internal(),repeated.run(&repeated.primary,&repeated.secondary,&flag,&|_|{}).unwrap().internal());
  let mut mixed=bus;mixed.onsite=[true,true];assert!(PreparedStorage::fixed_from_bus(&v,&prices,&mixed,&flag).is_err());assert!(actual.for_renewable_bus(&mixed,&prices,&integer(0),&flag).is_err());
 }

 #[test]
 fn selected_strategy_has_explicit_priority_and_old_shapes_remain_closed(){
  let flag=AtomicBool::new(false);let prices=vec![integer(1);N];let mut v=fixture();
  v["planVersion"]=json!("REGIONAL_D1_V2");v["chargingStrategy"]=json!("ARBITRAGE_FIRST");
  let mut p=PreparedStorage::fixed(&v,&prices,&flag).unwrap();assert!(p.grid_first);
  p.primary[0].charges[1]=integer(3);p.secondary[0].charges[2]=integer(3);p.available[1][0]=integer(3);p.usable_capacity=integer(3);
  let arb=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();assert_eq!(arb.hours[0].charges[2],integer(3));assert!(arb.hours[0].charges[1].is_zero());
  p.grid_first=false;let re=p.run(&p.primary,&p.secondary,&flag,&|_|{}).unwrap();assert_eq!(re.hours[0].charges[1],integer(3));assert!(re.hours[0].charges[2].is_zero());
  v["chargingStrategy"]=json!("UNKNOWN");assert!(PreparedStorage::fixed(&v,&prices,&flag).is_err());
  v["chargingStrategy"]=json!("RENEWABLE_FIRST");v["planVersion"]=json!("REGIONAL_D1_V1");assert!(PreparedStorage::fixed(&v,&prices,&flag).is_err());
 }

 fn fixture()->Value{
  let q=|x|out(&integer(x));
  let pv=(0..N).map(|h|q(if h%24==8{6}else{0})).collect::<Vec<_>>();
  let space=(0..N).map(|h|q(if h%24==8{0}else{5})).collect::<Vec<_>>();
  json!({"planVersion":"REGIONAL_D1_V1","capacity":q(10),"initialUsable":q(0),"initialAbsolute":q(0),"usableCapacity":q(10),"chargePower":q(3),"dischargePower":q(3),"etaC":q(1),"etaD":q(1),"auxiliary":vec![q(0);N],"headroom":vec![q(10);N],"space":space,"available":{"GRID":vec![q(10);N],"PV":pv},"gridWindows":[[0,2,10,12]],"allocation":"PV_FIRST"})
 }
 #[test]
 fn compact_constraints_produce_original_candidate_actions_and_complete_storage(){
  let mut old=fixture();let flag=AtomicBool::new(false);let prices=(0..N).map(|h|integer(if h%24==8{1}else{4})).collect::<Vec<_>>();
  let compact=PreparedStorage::fixed(&old,&prices,&flag).unwrap();
  old.as_object_mut().unwrap().remove("planVersion");old.as_object_mut().unwrap().remove("gridWindows");
  old["primary"]=Value::Array((0..N).map(|h|if h%24==8{json!({"charges":{"PV":out(&integer(6))},"discharge":out(&integer(0))})}else{json!({"charges":{},"discharge":out(&integer(5))})}).collect());
  old["secondary"]=Value::Array((0..N).map(|h|if h<2{json!({"charges":{"GRID":out(&integer(3))},"discharge":out(&integer(0))})}else{json!({"charges":{},"discharge":out(&integer(if (10..12).contains(&h){3}else{0}))})}).collect());
  let original=PreparedStorage::new(&old).unwrap();
  assert_eq!(compact.run(&compact.primary,&compact.secondary,&flag,&|_|{}).unwrap().internal(),original.run(&original.primary,&original.secondary,&flag,&|_|{}).unwrap().internal());
 }
 #[test]
 fn compact_plan_rejects_unknown_shape_window_and_cancel(){
  let value=fixture();let prices=vec![integer(1);N];let flag=AtomicBool::new(false);
  for (key,bad) in [("extra",json!(true)),("planVersion",json!("unknown")),("gridWindows",json!([[0,2,1,3]])),("gridWindows",json!([[0,2,3,8761]])),("gridWindows",json!([[0,2,3,4],[1,2,4,5]])),("etaD",out(&integer(0)))]{
   let mut v=value.clone();v[key]=bad;assert!(PreparedStorage::fixed(&v,&prices,&flag).is_err());
  }
  flag.store(true,Ordering::Release);assert_eq!(PreparedStorage::fixed(&value,&prices,&flag).err().unwrap(),"FORMAL_CANCELLED");
 }
}
