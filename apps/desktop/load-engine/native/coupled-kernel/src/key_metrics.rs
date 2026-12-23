//! Read-only first-year metrics. No dispatch, annual projection or formal hash changes.
use crate::{bus,exact::{self,Answer,Q,integer}};
use num_traits::Zero;
use serde_json::{Value,json};
use std::sync::atomic::AtomicBool;
fn cell(q:&Q)->Answer<Value>{let raw=exact::text(q,4)?;let value=if raw.contains('.'){raw.trim_end_matches('0').trim_end_matches('.')}else{&raw};let value=if value=="-0"{"0"}else{value};Ok(json!({"value":value,"status":"COMPLETE"}))}
fn ratio(n:&Q,d:&Q)->Answer<Value>{if d.is_zero(){Ok(json!({"value":null,"status":"NOT_APPLICABLE"}))}else{cell(&exact::checked_div(n,d)?)}}
pub fn summarize(p:&bus::Prepared,r:&bus::ResultBus,cycles:&Q,flag:&AtomicBool)->Answer<Value>{
 bus::check_cancel(flag)?;let mut generation=Q::zero();let mut isolated=Q::zero();let mut local=Q::zero();
 for h in 0..bus::N{bus::check_cancel(flag)?;let q=if p.onsite[1]{&p.pv[h]}else{&p.wind[h]};generation+=q;if p.onsite.iter().any(|x|*x){isolated+=q.clone().min(p.base[h].clone());}}
 for ((source,sink),values)in &r.ledger.flows{if *source==(if p.onsite[1]{1}else{0})&&[0,1,2].contains(sink){for q in values{local+=q;}}}
 if local<integer(0)||local>generation||cycles<&integer(0){return Err("KEY_METRICS_INVALID".into());}
 let sum=|key:&str|->Answer<Q>{Ok(r.hourly.get(key).ok_or("KEY_METRICS_MISSING")?.iter().cloned().sum())};
 let uncalculated=json!({"value":null,"status":"NOT_CALCULATED"});
 Ok(json!({"physical":{"firstGenerationKwh":cell(&generation)?,"pvConsumptionRatio":ratio(&local,&generation)?,"dailyCycles":cell(&exact::checked_div(cycles,&integer(365))?)?,"storageChargeKwh":cell(&sum("storageChargeKwh")?)?,"storageDischargeKwh":cell(&sum("storageDischargeKwh")?)?,"confidenceRatio":uncalculated},"comparisons":{"pvIndependentConsumptionRatio":ratio(&isolated,&generation)?,"pvIndependentConfidenceRatio":uncalculated}}))
}


/// Immutable classification is parsed once; an edit replaces only PV capacity.
#[derive(Clone)]
pub struct Confidence {bands:std::sync::Arc<ConfidenceBands>,capacity:Q,coefficient:Q}
struct ConfidenceBands {active:Vec<(usize,usize,Q)>,hours:Vec<Q>,complete:Vec<bool>}
impl Confidence {
 pub fn new(v:&Value)->Answer<Self>{
  if v.as_object().is_none_or(|o|o.len()!=5||["monthIndex","highestMinutes","complete","capacityKw","coefficient"].iter().any(|k|!o.contains_key(*k))){return Err("KEY_METRICS_CONFIDENCE_INVALID".into());}
  let months=v["monthIndex"].as_array().filter(|a|a.len()==bus::N).ok_or("KEY_METRICS_CONFIDENCE_INVALID")?;
  let minutes=v["highestMinutes"].as_array().filter(|a|a.len()==bus::N).ok_or("KEY_METRICS_CONFIDENCE_INVALID")?;
  let complete=v["complete"].as_array().filter(|a|a.len()==12).ok_or("KEY_METRICS_CONFIDENCE_INVALID")?.iter().map(|x|x.as_bool().ok_or_else(||"KEY_METRICS_CONFIDENCE_INVALID".to_owned())).collect::<Answer<Vec<_>>>()?;
  let capacity=crate::wire::field(v,"capacityKw")?;let coefficient=crate::wire::field(v,"coefficient")?;
  if capacity<integer(0)||coefficient<integer(0)||coefficient>integer(1){return Err("KEY_METRICS_CONFIDENCE_INVALID".into());}
  let mut active=vec![];let mut hours=vec![Q::zero();12];
  for h in 0..bus::N{let m=months[h].as_u64().filter(|n|*n<12).ok_or("KEY_METRICS_CONFIDENCE_INVALID")? as usize;let n=minutes[h].as_u64().filter(|n|*n<=60).ok_or("KEY_METRICS_CONFIDENCE_INVALID")?;
   if n>0{let w=exact::checked_div(&integer(n as i64),&integer(60))?;hours[m]+=&w;active.push((h,m,w));}}
  Ok(Self{bands:std::sync::Arc::new(ConfidenceBands{active,hours,complete}),capacity,coefficient})
 }
 pub fn set_capacity(&mut self,capacity:Q){self.capacity=capacity;}
 fn values(&self,p:&bus::Prepared,r:&bus::ResultBus,flag:&AtomicBool)->Answer<(Value,Value)>{
  let unknown=||json!({"value":null,"status":"NOT_CALCULATED"});
  if self.capacity<=integer(0)||self.coefficient.is_zero()||self.bands.complete.iter().any(|b|!*b)||self.bands.hours.iter().any(Zero::is_zero){return Ok((unknown(),unknown()));}
  let discharge=r.hourly.get("storageDischargeKwh").filter(|a|a.len()==bus::N).ok_or("KEY_METRICS_MISSING")?;
  let mut pv=vec![Q::zero();12];let mut storage=vec![Q::zero();12];
  for(h,m,w)in &self.bands.active{bus::check_cancel(flag)?;pv[*m]+=exact::checked_mul(if p.onsite[1]{&p.pv[*h]}else{&p.wind[*h]},w)?;storage[*m]+=exact::checked_mul(&discharge[*h],w)?;}
  let mut base=Q::zero();let mut combined=Q::zero();
  for m in 0..12{let denominator=exact::checked_mul(&exact::checked_mul(&self.bands.hours[m],&self.capacity)?,&self.coefficient)?;base+=exact::checked_div(&pv[m],&denominator)?;combined+=exact::checked_div(&(&pv[m]+&storage[m]),&denominator)?;}
  Ok((cell(&exact::checked_div(&combined,&integer(12))?)?,cell(&exact::checked_div(&base,&integer(12))?)?))
 }
}
pub fn summarize_confident(p:&bus::Prepared,r:&bus::ResultBus,cycles:&Q,confidence:Option<&Confidence>,flag:&AtomicBool)->Answer<Value>{
 let mut summary=summarize(p,r,cycles,flag)?;
 if let Some(c)=confidence{let(actual,baseline)=c.values(p,r,flag)?;summary["physical"]["confidenceRatio"]=actual;summary["comparisons"]["pvIndependentConfidenceRatio"]=baseline;}
 Ok(summary)
}
