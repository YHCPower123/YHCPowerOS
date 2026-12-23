//! V5 independent constraints. Never calls dispatch, admission or Finite.
//! Original complete golden/consumer qualification remains a separate gate.
use crate::{exact::{self,Answer,Q,integer},wire,bus::{Prepared,ResultBus,N,check_cancel},storage::{PreparedStorage,StorageResult}};
use num_bigint::BigInt;
use num_traits::{Zero,Signed,ToPrimitive};
use serde_json::{Value,json};
use std::{collections::{BTreeMap,BTreeSet},sync::atomic::AtomicBool,cell::{Cell,RefCell}};
fn fail<T>()->Answer<T>{Err("V5_INDEPENDENT_CONSTRAINT_INVALID".into())}
fn closed(v:&Value,keys:&[&str])->Answer<()>{let o=v.as_object().ok_or("V5_CONSTRAINT_FIELDS_INVALID")?;if o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k)){return Err("V5_CONSTRAINT_FIELDS_INVALID".into());}Ok(())}
fn positive(q:Q)->Q{q.max(integer(0))}
fn rounded(q:Q,places:u32)->Answer<Q>{let scale=BigInt::from(10).pow(places);let n=exact::checked_integer(q.numer()*&scale)?;let a=n.abs();let d=q.denom();let u=&a/d+if (&a%d)*2>=*d{BigInt::from(1)}else{BigInt::from(0)};let answer=Q::new(u*n.signum(),scale);exact::checked(&answer)?;Ok(answer)}
fn bounds(q:&Q,v:&Value,places:u32)->Answer<()>{
 let a=v.as_array().filter(|a|a.len()==2).ok_or("V5_CONSTRAINT_BOUNDS_INVALID")?;
 let read=|v:&Value|exact::parse(v.as_str().ok_or("V5_CONSTRAINT_BOUNDS_INVALID")?,"1");let lo=read(&a[0])?;let hi=read(&a[1])?;let units=q*integer(10).pow(places as i32);
 if !units.is_integer()||lo>hi||units<lo||units>hi{return fail();}Ok(())
}
pub fn first(p:&Prepared,s:Option<&PreparedStorage>,r:Option<&StorageResult>,b:&ResultBus,flag:&AtomicBool)->Answer<()>{
 let mut battery=s.map(|s|s.initial.clone()).unwrap_or_else(||integer(0));
 for h in 0..N{
  check_cancel(flag)?;let flow=|source:usize,sink:usize|b.ledger.flows.get(&(source,sink)).map(|v|v[h].clone()).unwrap_or_else(||integer(0));
  for ((source,sink),v) in &b.ledger.flows{if *source>=6||*sink>=5||v.len()!=N||v[h]<integer(0){return fail();}}
  for source in 0..2{if !p.export_allowed[source]&&!flow(source,3).is_zero(){return fail();}}
  let supplied:Q=(0..6).map(|i|flow(i,0)).sum();let generated:Q=(0..5).map(|i|flow(1,i)).sum();
  if generated!=p.pv[h]||supplied!=b.hourly["servedBaseKwh"][h]||supplied.clone()+&b.hourly["unservedBaseKwh"][h]!=p.base[h]||b.hourly["gridImportKwh"][h]>p.imports[h]||b.hourly["gridExportKwh"][h]>p.exports[h]||(!b.hourly["gridImportKwh"][h].is_zero()&&!b.hourly["gridExportKwh"][h].is_zero()){return fail();}
  let grid:Q=(0..5).map(|i|flow(4,i)).sum();if grid!=b.hourly["gridImportKwh"][h]{return fail();}
  if let (Some(s),Some(r))=(s,r){
   let v=&r.hours[h];let charge:Q=v.charges.iter().cloned().sum();battery+=&v.stored-&v.discharged-&v.auxiliary;
   if charge!=v.charged||v.stored!=&charge*&s.eta_c||v.delivered!=&v.discharged*&s.eta_d||battery<integer(0)||battery>s.usable_capacity||v.battery!=&s.initial_absolute-&s.initial+&battery||v.charged>s.charge_power||v.delivered>s.discharge_power||(!v.charged.is_zero()&&!v.discharged.is_zero())||v.charged!=b.hourly["storageChargeKwh"][h]||v.delivered!=b.hourly["storageDischargeKwh"][h]{return fail();}
   if flow(1,2)!=v.charges[1]||flow(4,2)!=v.charges[2]||flow(3,0)+flow(5,0)!=v.delivered{return fail();}
  }
 }
 Ok(())
}
type FlowSums=BTreeMap<usize,[Q;3]>;
pub struct CheckedProjectionSums{year:usize,sums:Option<(FlowSums,FlowSums)>,profile:Value}
impl CheckedProjectionSums{
 pub fn year(&self)->usize{self.year}
 pub fn profile(&self)->&Value{&self.profile}
 pub fn into_parts(self)->Answer<(FlowSums,FlowSums)>{self.sums.ok_or("V10_CHECKED_SUMS_MISSING".into())}
}
/// Independent exact unit conversion: no Finite, dispatch state or rounding.
pub fn independent_work_units(q:&Q,scale:&BigInt)->Answer<BigInt>{
 if let(Some((n,d)),Some(s))=(q.native_pair_for_projection(),scale.to_i128()){if let Some(n)=n.checked_mul(s){if n%d!=0{return fail();}return Ok(BigInt::from(n/d));}}
 let n=q.numer()*scale;if &n%q.denom()!=BigInt::from(0){return fail();}Ok(n/q.denom())
}
fn count(stats:&Cell<[u64;5]>,enabled:bool,index:usize,n:u64){if enabled{let mut v=stats.get();v[index]+=n;stats.set(v);}}
pub struct AnnualChecks {places:u32,next:usize,start:Q,cumulative:Q,replace:bool,policy:Value,configuration:Value,parsed:RefCell<BTreeMap<(bool,&'static str),Q>>}
impl AnnualChecks{
 pub fn year_typed(&mut self,p:&Prepared,dispatch:&[Q],valuation:&[Option<Q>],axis:&[String],s:&PreparedStorage,row:&mut crate::annual_finite::YearFacts,pv_factor:&Q,flag:&AtomicBool)->Answer<()>{
  self.year_typed_profiled(p,dispatch,valuation,axis,s,row,pv_factor,flag,false,false).map(|_|())
 }
 pub fn year_typed_profiled(&mut self,p:&Prepared,dispatch:&[Q],valuation:&[Option<Q>],axis:&[String],s:&PreparedStorage,row:&mut crate::annual_finite::YearFacts,pv_factor:&Q,flag:&AtomicBool,unit_sums:bool,diagnostics:bool)->Answer<CheckedProjectionSums>{
  use crate::annual_finite::NumericRemainder;
  check_cancel(flag)?;let year=self.next;
  if row.year!=year||row.configuration!=0||row.guard_places!=self.places||dispatch.len()!=N||valuation.len()!=N||axis.len()!=N||row.remainders.is_some(){return fail();}
  let stats=Cell::new([0;5]);let mut sums=if unit_sums{Some((FlowSums::new(),FlowSums::new()))}else{None};
  let field=|policy,key|self.fixed_field(policy,key,unit_sums,diagnostics,&stats);
  let one=integer(1);let zero=integer(0);let scale=integer(10).pow(self.places as i32);let unit_scale=BigInt::from(10).pow(self.places);let round=|q|rounded(q,self.places);let configuration=&self.configuration;
  let start=if self.replace{one.clone()}else{self.start.clone()};let previous=if self.replace{zero.clone()}else{self.cumulative.clone()};
  let denominator=field(true,"cyclesPerPercent")?*integer(100);let actual_discharge=&row.admission.discharge;
  let (factor,cycles,limited)=if year==1{(one.clone(),round(field(false,"firstCycles")?)?,false)}else{
   let budget=round(round(field(false,"repeatCycles")?)?*&start)?;
   let factor=if start.is_zero(){zero.clone()}else{round(positive(&start-round(&budget/&denominator)?)/round(field(true,"initialSoh")?)?)?};
   let candidate=round(round(field(false,"repeatDischargeKwh")?)?*&factor)?;
   let share=if candidate.is_zero(){zero.clone()}else{round(actual_discharge/&candidate)?};if share<zero||share>one{return fail();}
   (factor,round(&budget*&share)?,share<one&&!candidate.is_zero())
  };
  let end=round(positive(&start-round(&cycles/&denominator)?))?;let cumulative=round(&previous+&cycles)?;
  let reached=match self.policy["replacementMode"].as_str(){Some("SOH_THRESHOLD")=>end<=field(true,"sohThreshold")?,Some("CUMULATIVE_EFC")=>cumulative>=field(true,"cycleLife")?,_=>return fail()};
  let in_bounds=|q:&Q,lo:&BigInt,hi:&BigInt|->Answer<Option<BigInt>>{
   exact::checked_integer(lo.clone())?;exact::checked_integer(hi.clone())?;
   if unit_sums{count(&stats,diagnostics,2,1);let units=independent_work_units(q,&unit_scale)?;if lo>hi||&units<lo||&units>hi{return fail();}Ok(Some(units))}else{let units=q*&scale;if !units.is_integer()||lo>hi||units<Q::from_integer(lo.clone())||units>Q::from_integer(hi.clone()){return fail();}Ok(None)}
  };
  for (i,expected) in [&start,&end,&factor,&cycles,&cumulative].iter().enumerate(){
   let proof=&row.proofs[i];exact::checked_integer(proof.units.clone())?;
   if row.values[i]!=**expected||Q::from_integer(proof.units.clone())!=*expected*&scale{return fail();}
   let _=in_bounds(expected,&proof.low,&proof.high)?;
  }
  if row.replaced!=self.replace||row.replacement_next!=reached||row.source_limited!=limited{return fail();}
  if year==1{
   if row.first_configuration.as_deref()!=Some(configuration)||!row.admission.paths.is_empty()||row.admission.discharge!=field(false,"firstDischargeKwh")?||row.initial_inventory!=field(false,"initialInventoryDischargeKwh")?{return fail();}
   for (i,key) in ["WIND","PV","GRID"].iter().enumerate(){if row.admission.charges[i]!=wire::field(&configuration["firstChargeBySourceKwh"],key)?{return fail();}}
  }else{
   if row.first_configuration.is_some()||!row.initial_inventory.is_zero(){return fail();}
   let mut charged:BTreeMap<(usize,usize),Q>=BTreeMap::new();let mut sent:BTreeMap<usize,Q>=BTreeMap::new();let eta=&s.eta_c*&s.eta_d;let mut residual=zero.clone();
   let mut charged_units:BTreeMap<(usize,usize),BigInt>=BTreeMap::new();let mut sent_units:BTreeMap<usize,BigInt>=BTreeMap::new();
   let spread=field(true,"minimumSpread")?;
   for path in &row.admission.paths{
    check_cancel(flag)?;let(c,d,source)=(path.charge,path.discharge,path.source);
    if c>=d||d>=N||!matches!(source,1|2){return fail();}
    let ac_units=in_bounds(&path.ac,&path.source_bounds[0],&path.source_bounds[1])?;let delivered_units=in_bounds(&path.delivered,&path.delivered_bounds[0],&path.delivered_bounds[1])?;
    if path.ac<zero||path.delivered<zero||path.residual!=&path.ac*&eta-&path.delivered{return fail();}
    if &dispatch[d]*&eta-&dispatch[c]<=if source==2{spread.clone()}else{zero.clone()}{return fail();}
    residual+=&path.residual;if unit_sums{*charged_units.entry((c,source)).or_default()+=ac_units.ok_or("V10_CHECKED_UNITS_MISSING")?;*sent_units.entry(d).or_default()+=delivered_units.ok_or("V10_CHECKED_UNITS_MISSING")?;count(&stats,diagnostics,4,2);}else{*charged.entry((c,source)).or_default()+=&path.ac;*sent.entry(d).or_default()+=&path.delivered;count(&stats,diagnostics,3,2);}
   }
   if unit_sums{charged=charged_units.into_iter().map(|(k,v)|(k,Q::new(v,unit_scale.clone()))).collect();sent=sent_units.into_iter().map(|(k,v)|(k,Q::new(v,unit_scale.clone()))).collect();}
   if residual!=row.admission.residual||sent.values().cloned().sum::<Q>()!=*actual_discharge{return fail();}
   for source in 0..3{if charged.iter().filter(|((_,s),_)|*s==source).map(|(_,q)|q.clone()).sum::<Q>()!=row.admission.charges[source]{return fail();}}
   let reserve=field(true,"reserve")?;let power_c=field(false,"chargePowerKw")?;let power_d=field(false,"dischargePowerKw")?;
   let at=|h:usize,source:usize|charged.get(&(h,source)).cloned().unwrap_or_else(||zero.clone());
   let touched=charged.keys().map(|(h,_)|*h).chain(sent.keys().copied()).collect::<BTreeSet<_>>();
   for h in touched{
    let generation=&p.pv[h]*pv_factor;let direct=if p.onsite[1]{generation.clone().min(p.base[h].clone())}else{zero.clone()};let need=&p.base[h]-&direct;let surplus=if p.onsite[1]{generation-&direct}else{zero.clone()};let cp=at(h,1);let cg=at(h,2);let out=sent.get(&h).cloned().unwrap_or_else(||zero.clone());
    if cp>surplus||cg>positive(&p.imports[h]-&need)||&cp+&cg>power_c||out>positive(need-reserve.clone()).min(power_d.clone())||(!out.is_zero()&&!(cp+cg).is_zero()){return fail();}
   }
   let mut tails=vec![];
   for binding in &row.admission.bindings{
    let h=binding.charge;if h>=N{return fail();}
    for q in [&binding.work,&binding.cap_low,&binding.cap_high,&binding.demand_low,&binding.demand_high]{exact::checked_integer(q.clone())?;}
    let raw=positive(&p.pv[h]*pv_factor-&p.base[h]);let work=at(h,1);let tail=&raw-&work;
    if &raw*&scale<Q::from_integer(binding.cap_low.clone())||&raw*&scale>Q::from_integer(binding.cap_high.clone())||&work*&scale!=Q::from_integer(binding.work.clone())||tail<zero{return fail();}
    if tail.is_zero(){continue;}if binding.cap_high>=binding.demand_low{return Err("NEEDS_EXACT_BOUNDARY".into());}
    let need=positive(&p.base[h]-&p.pv[h]*pv_factor);let out=sent.get(&h).cloned().unwrap_or_else(||zero.clone());let cg=at(h,2);let imported=(&p.imports[h]-&cg).min(&need-out)+cg;let exported=if imported.is_zero(){tail.clone().min(p.exports[h].clone())}else{zero.clone()};
    let y=axis[h].get(..4).ok_or("V5_AXIS_INVALID")?.parse::<usize>().map_err(|_|"V5_AXIS_INVALID")?;
    let month=format!("{:04}{}",y+year-1,axis[h].get(4..7).ok_or("V5_AXIS_INVALID")?);
    for (sink,energy) in [(3,exported.clone()),(4,&tail-exported)]{if !energy.is_zero(){let value=valuation[h].as_ref().map(|p|&energy*p);tails.push(NumericRemainder{year,month:month.clone(),hour:h,sink,raw:raw.clone(),work:work.clone(),energy,value});}}
   }
   for trim in &row.admission.trims{
    if trim.source!=1||trim.charge>=N{return fail();}for q in [&trim.before,&trim.after,&trim.cap_low]{exact::checked_integer(q.clone())?;}
    if trim.after<BigInt::from(0)||trim.after>=trim.before||trim.after>trim.cap_low||at(trim.charge,1)*&scale!=Q::from_integer(trim.after.clone()){return fail();}
   }
   row.remainders=Some(tails);
   if let Some((charges,deliveries))=sums.as_mut(){for((h,source),q)in charged{charges.entry(h).or_insert_with(||std::array::from_fn(|_|integer(0)))[source]=q;}for(h,q)in sent{deliveries.insert(h,[q,integer(0),integer(0)]);}}
  }
  check_cancel(flag)?;self.next+=1;self.start=end;self.cumulative=cumulative;self.replace=reached&&year<self.policy["operatingYears"].as_u64().ok_or("V5_YEARS_INVALID")? as usize;
  let v=stats.get();let profile=if diagnostics{json!({"year":year,"unitSums":unit_sums,"fieldParses":v[0],"fieldHits":v[1],"unitConversions":v[2],"qPathAdds":v[3],"integerPathAdds":v[4],"secondPathScanEliminated":unit_sums})}else{Value::Null};Ok(CheckedProjectionSums{year,sums,profile})
 }
 fn fixed_field(&self,policy:bool,key:&'static str,optimized:bool,diagnostics:bool,stats:&Cell<[u64;5]>)->Answer<Q>{
  if optimized{if let Some(q)=self.parsed.borrow().get(&(policy,key)){count(stats,diagnostics,1,1);return Ok(q.clone());}}
  count(stats,diagnostics,0,1);let q=wire::field(if policy{&self.policy}else{&self.configuration},key)?;if optimized{self.parsed.borrow_mut().insert((policy,key),q.clone());}Ok(q)
 }
 pub fn new(places:u32,policy:&Value,configuration:Value)->Answer<Self>{
  if ![12,16].contains(&places){return fail();}let start=rounded(wire::field(policy,"initialSoh")?,places)?;
  Ok(Self{places,next:1,start,cumulative:integer(0),replace:false,policy:policy.clone(),configuration,parsed:RefCell::new(BTreeMap::new())})
 }
 pub fn year(&mut self,p:&Prepared,dispatch:&[Q],valuation:&[Option<Q>],axis:&[String],s:&PreparedStorage,row:&mut Value,pv_factor:&Q,flag:&AtomicBool)->Answer<()>{
  closed(row,&["year","configurationId","startSoh","endSoh","energyFactor","cycles","cumulativeCycles","replacedAtStart","replacementNextYear","sourceLimited","initialInventoryDischargeKwh","paths","chargeBySourceKwh","dischargeKwh","certificate"])?;
  let year=self.next;if row["year"]!=year||row["configurationId"]!=0||dispatch.len()!=N||axis.len()!=N||valuation.len()!=N{return fail();}
  let cert=&row["certificate"];closed(cert,&["year","guardPlaces","startSoh","endSoh","energyFactor","cycles","cumulativeCycles","numericResidual","constraintTrims","sourceCapBindings","paths"])?;
  if cert["year"]!=year||cert["guardPlaces"]!=self.places{return fail();}
  let round=|q|rounded(q,self.places);let one=integer(1);let zero=integer(0);let configuration=&self.configuration;
  let start=if self.replace{one.clone()}else{self.start.clone()};let previous=if self.replace{zero.clone()}else{self.cumulative.clone()};
  let denominator=wire::field(&self.policy,"cyclesPerPercent")?*integer(100);let actual_discharge=wire::field(row,"dischargeKwh")?;
  let (factor,cycles,limited)=if year==1{(one.clone(),round(wire::field(configuration,"firstCycles")?)?,false)}else{
   let budget=round(round(wire::field(configuration,"repeatCycles")?)?*&start)?;
   let factor=if start.is_zero(){zero.clone()}else{round(positive(&start-round(&budget/&denominator)?)/round(wire::field(&self.policy,"initialSoh")?)?)?};
   let candidate=round(round(wire::field(configuration,"repeatDischargeKwh")?)?*&factor)?;
   let share=if candidate.is_zero(){zero.clone()}else{round(&actual_discharge/&candidate)?};if share<zero||share>one{return fail();}
   (factor,round(&budget*&share)?,share<one&&!candidate.is_zero())
  };
  let end=round(positive(&start-round(&cycles/&denominator)?))?;let cumulative=round(&previous+&cycles)?;
  let reached=match self.policy["replacementMode"].as_str(){Some("SOH_THRESHOLD")=>end<=wire::field(&self.policy,"sohThreshold")?,Some("CUMULATIVE_EFC")=>cumulative>=wire::field(&self.policy,"cycleLife")?,_=>return fail()};
  for (key,expected) in [("startSoh",&start),("endSoh",&end),("energyFactor",&factor),("cycles",&cycles),("cumulativeCycles",&cumulative)]{
   if wire::field(row,key)?!=*expected{return fail();}let proof=&cert[key];closed(proof,&["units","low","high"])?;
   let units=exact::parse(proof["units"].as_str().ok_or("V5_CONSTRAINT_BOUNDS_INVALID")?,"1")?;
   if units!=expected*integer(10).pow(self.places as i32){return fail();}bounds(expected,&json!([proof["low"],proof["high"]]),self.places)?;
  }
  if row["replacedAtStart"]!=self.replace||row["replacementNextYear"]!=reached||row["sourceLimited"]!=limited{return fail();}
  if year==1{
   if row["paths"]!=configuration["repeatablePaths"]||row["chargeBySourceKwh"]!=configuration["firstChargeBySourceKwh"]||row["dischargeKwh"]!=configuration["firstDischargeKwh"]||row["initialInventoryDischargeKwh"]!=configuration["initialInventoryDischargeKwh"]{return fail();}
  }else{
   if !wire::field(row,"initialInventoryDischargeKwh")?.is_zero(){return fail();}
   let paths=row["paths"].as_array().ok_or("V5_PATHS_INVALID")?;let proofs=cert["paths"].as_array().filter(|a|a.len()==paths.len()).ok_or("V5_PATH_PROOFS_INVALID")?;
   let mut charged:BTreeMap<(usize,usize),Q>=BTreeMap::new();let mut sent:BTreeMap<usize,Q>=BTreeMap::new();let eta=&s.eta_c*&s.eta_d;let mut residual=zero.clone();
   for (path,proof) in paths.iter().zip(proofs){
    check_cancel(flag)?;closed(path,&["source","chargeIndex","dischargeIndex","sourceAcKwh","deliveredKwh","deliveries"])?;closed(proof,&["source","chargeIndex","dischargeIndex","sourceWorkBounds","deliveredWorkBounds","numericResidual"])?;
    let index=|k|path[k].as_u64().filter(|h|*h<N as u64).map(|h|h as usize).ok_or("V5_PATH_INDEX_INVALID");let c=index("chargeIndex")?;let d=index("dischargeIndex")?;
    let source=match path["source"].as_str(){Some("PV")=>1,Some("GRID")=>2,_=>return fail()};
    if c>=d||["source","chargeIndex","dischargeIndex"].iter().any(|k|path[*k]!=proof[*k]){return fail();}
    let ac=wire::field(path,"sourceAcKwh")?;let delivered=wire::field(path,"deliveredKwh")?;
    bounds(&ac,&proof["sourceWorkBounds"],self.places)?;bounds(&delivered,&proof["deliveredWorkBounds"],self.places)?;
    closed(&path["deliveries"],&["BASE_LOAD","CHARGING","GRID"])?;
    if ac<zero||delivered<zero||wire::field(&path["deliveries"],"BASE_LOAD")?!=delivered||!wire::field(&path["deliveries"],"GRID")?.is_zero()||!wire::field(&path["deliveries"],"CHARGING")?.is_zero()||wire::field(proof,"numericResidual")?!=&ac*&eta-&delivered{return fail();}
    let margin=&dispatch[d]*&eta-&dispatch[c];if margin<=if source==2{wire::field(&self.policy,"minimumSpread")?}else{zero.clone()}{return fail();}
    residual+=wire::field(proof,"numericResidual")?;*charged.entry((c,source)).or_default()+=ac;*sent.entry(d).or_default()+=delivered;
   }
   if residual!=wire::field(cert,"numericResidual")?||sent.values().cloned().sum::<Q>()!=actual_discharge{return fail();}
   closed(&row["chargeBySourceKwh"],&["WIND","PV","GRID"])?;
   for (source,name) in ["WIND","PV","GRID"].iter().enumerate(){if charged.iter().filter(|((_,s),_)|*s==source).map(|(_,q)|q.clone()).sum::<Q>()!=wire::field(&row["chargeBySourceKwh"],name)?{return fail();}}
   let reserve=wire::field(&self.policy,"reserve")?;let power_c=wire::field(configuration,"chargePowerKw")?;let power_d=wire::field(configuration,"dischargePowerKw")?;
   let touched=charged.keys().map(|(h,_)|*h).chain(sent.keys().copied()).collect::<BTreeSet<_>>();
   let at=|h:usize,source:usize|charged.get(&(h,source)).cloned().unwrap_or_else(||integer(0));
   for h in touched{
    let generation=&p.pv[h]*pv_factor;let direct=if p.onsite[1]{generation.clone().min(p.base[h].clone())}else{zero.clone()};let need=&p.base[h]-&direct;let surplus=if p.onsite[1]{generation-&direct}else{zero.clone()};let cp=at(h,1);let cg=at(h,2);let out=sent.get(&h).cloned().unwrap_or_else(||zero.clone());
    if cp>surplus||cg>positive(&p.imports[h]-&need)||&cp+&cg>power_c||out>positive(need-reserve.clone()).min(power_d.clone())||(!out.is_zero()&&!(cp+cg).is_zero()){return fail();}
   }
   let mut tails=vec![];
   for binding in cert["sourceCapBindings"].as_array().ok_or("V5_BINDINGS_INVALID")?{
    closed(binding,&["chargeIndex","source","workingUnits","capLowUnits","capHighUnits","demandLowUnits","demandHighUnits","equalReference"])?;
    let h=binding["chargeIndex"].as_u64().filter(|h|*h<N as u64).ok_or("V5_BINDING_INDEX_INVALID")? as usize;
    if binding["source"]!="PV"||!binding["equalReference"].is_boolean(){return fail();}let raw=positive(&p.pv[h]*pv_factor-&p.base[h]);let work=at(h,1);let tail=&raw-&work;
    let number=|k|exact::parse(binding[k].as_str().ok_or("V5_BINDING_UNITS_INVALID")?,"1");let scale=integer(10).pow(self.places as i32);let low=number("capLowUnits")?;let high=number("capHighUnits")?;
    if &raw*&scale<low||&raw*&scale>high||&work*&scale!=number("workingUnits")?||tail<zero{return fail();}
    if tail.is_zero(){continue;}if high>=number("demandLowUnits")?{return Err("NEEDS_EXACT_BOUNDARY".into());}
    let need=positive(&p.base[h]-&p.pv[h]*pv_factor);let out=sent.get(&h).cloned().unwrap_or_else(||zero.clone());let cg=at(h,2);let imported=(&p.imports[h]-&cg).min(&need-out)+cg;let exported=if imported.is_zero(){tail.clone().min(p.exports[h].clone())}else{zero.clone()};
    let month=format!("{:04}{}",axis[h][..4].parse::<usize>().map_err(|_|"V5_AXIS_INVALID")?+year-1,&axis[h][4..7]);
    for (sink,amount) in [("GRID",exported.clone()),("CURTAILMENT",&tail-exported)]{if !amount.is_zero(){tails.push(json!({"year":year,"month":month,"hour":h,"source":"PV","sink":sink,"rawCapKwh":wire::out(&raw),"workingChargeKwh":wire::out(&work),"energyKwh":wire::out(&amount),"valuationCny":valuation[h].as_ref().map(|p|wire::out(&(&amount*p)))}));}}
   }
   for trim in cert["constraintTrims"].as_array().ok_or("V5_TRIMS_INVALID")?{
    closed(trim,&["chargeIndex","source","beforeUnits","afterUnits","rawCapLowerUnits"])?;let h=trim["chargeIndex"].as_u64().filter(|h|*h<N as u64).ok_or("V5_TRIM_INDEX_INVALID")? as usize;let read=|k|exact::parse(trim[k].as_str().ok_or("V5_TRIM_UNITS_INVALID")?,"1");let after=read("afterUnits")?;
    if trim["source"]!="PV"||after<zero||after>=read("beforeUnits")?||after>read("rawCapLowerUnits")?||at(h,1)*integer(10).pow(self.places as i32)!=after{return fail();}
   }
   row["certificate"]["sourceNumericRemainders"]=Value::Array(tails);
  }
  check_cancel(flag)?;self.next+=1;self.start=end;self.cumulative=cumulative;self.replace=reached&&year<self.policy["operatingYears"].as_u64().ok_or("V5_YEARS_INVALID")? as usize;Ok(())
 }
}
