//! Request-local exact aggregation. No dispatch, rounding or validation rules.
use crate::{exact::{Q,Answer},bus::check_cancel,projection::Month};
use num_bigint::BigInt;
use num_traits::Zero;
use std::{collections::BTreeMap,sync::atomic::AtomicBool};
#[derive(Clone,Copy,Default,Debug)]
pub struct SumStats {pub native_terms:u64,pub large_terms:u64,pub buckets:usize,pub flushes:u64,pub canonical_term_builds:u64}
impl SumStats {
 pub fn merge(&mut self,b:Self){self.native_terms+=b.native_terms;self.large_terms+=b.large_terms;self.buckets=self.buckets.max(b.buckets);self.flushes+=b.flushes;self.canonical_term_builds+=b.canonical_term_builds;}
 pub fn value(&self)->serde_json::Value{serde_json::json!({"nativeTerms":self.native_terms,"heavyTerms":self.large_terms,"peakDenominators":self.buckets,"flushes":self.flushes,"canonicalTermBuilds":self.canonical_term_builds})}
}
pub struct ProjectionSum {prefix:Q,terms:BTreeMap<BigInt,BigInt>,counts:SumStats}
impl ProjectionSum {
 pub fn new()->Self{Self::with(Q::zero())}
 pub fn with(prefix:Q)->Self{Self{prefix,terms:BTreeMap::new(),counts:SumStats::default()}}
 fn flush(&mut self){
  if self.terms.is_empty(){return;}self.counts.flushes+=1;
  for(d,n)in std::mem::take(&mut self.terms){if !n.is_zero(){
   // Same exact PreparationSum pattern as the original TS preparer: form
   // the integer sum first and normalize once, not bucket then prefix again.
   self.prefix=if self.prefix.is_zero(){Q::new(n,d)}else if self.prefix.denom()==&d{Q::new(self.prefix.numer()+n,d)}else{Q::new(self.prefix.numer()*&d+n*self.prefix.denom(),self.prefix.denom()*d)};
   self.counts.canonical_term_builds+=1;
  }}
 }
 pub fn add(&mut self,q:&Q){
  if q.is_zero(){return;}
  if self.prefix.native_pair_for_projection().is_some()&&q.native_pair_for_projection().is_some(){self.prefix+=q;self.counts.native_terms+=1;return;}
  self.counts.large_terms+=1;
  let(n,d)=if let Some((n,d))=q.native_pair_for_projection(){(BigInt::from(n),BigInt::from(d))}else{(q.numer().clone(),q.denom().clone())};
  if self.terms.len()==256&&!self.terms.contains_key(&d){self.flush();}
  *self.terms.entry(d).or_default()+=n;self.counts.buckets=self.counts.buckets.max(self.terms.len());
 }
 pub fn stats(&self)->SumStats{self.counts}
 pub fn finish(self,flag:&AtomicBool)->Answer<Q>{self.finish_counted(flag).map(|v|v.0)}
 fn finish_counted(mut self,flag:&AtomicBool)->Answer<(Q,SumStats)>{check_cancel(flag)?;self.flush();check_cancel(flag)?;Ok((self.prefix,self.counts))}
}
struct FlowSum {energy:ProjectionSum,weights:[ProjectionSum;2]}
struct MonthSum {name:String,metrics:[ProjectionSum;13],generation:[ProjectionSum;3],flows:BTreeMap<(usize,usize),FlowSum>}
impl MonthSum {
 fn from_month(m:Month)->Self{
  let mut flows:BTreeMap<_,_>=m.weights.into_iter().map(|(key,weights)|(key,FlowSum{energy:ProjectionSum::with(m.flows.get(&key).cloned().unwrap_or_default()),weights:weights.map(ProjectionSum::with)})).collect();
  for(key,q)in m.flows{flows.entry(key).or_insert_with(||FlowSum{energy:ProjectionSum::with(q),weights:std::array::from_fn(|_|ProjectionSum::new())});}
  Self{name:m.name,metrics:m.metrics.map(ProjectionSum::with),generation:m.generation.map(ProjectionSum::with),flows}
 }
 fn add_flow(&mut self,key:(usize,usize),q:&Q,price:Option<&Q>){
  if q.is_zero(){return;}
  let sum=self.flows.entry(key).or_insert_with(||FlowSum{energy:ProjectionSum::new(),weights:std::array::from_fn(|_|ProjectionSum::new())});sum.energy.add(q);
  if let Some(price)=price{sum.weights[0].add(&(q*price));}else{sum.weights[1].add(q);}
 }
 fn finish(self,flag:&AtomicBool)->Answer<(Month,SumStats)>{
  let mut stats=SumStats::default();let mut finish=|q:ProjectionSum|->Answer<Q>{let(q,s)=q.finish_counted(flag)?;stats.merge(s);Ok(q)};
  let metrics=self.metrics.into_iter().map(&mut finish).collect::<Answer<Vec<_>>>()?.try_into().map_err(|_|"V9_METRIC_SHAPE")?;
  let generation=self.generation.into_iter().map(&mut finish).collect::<Answer<Vec<_>>>()?.try_into().map_err(|_|"V9_METRIC_SHAPE")?;
  let mut flows=BTreeMap::new();let mut weights=BTreeMap::new();
  for(key,sum)in self.flows{let q=finish(sum.energy)?;if !q.is_zero(){flows.insert(key,q);}let [a,b]=sum.weights;weights.insert(key,[finish(a)?,finish(b)?]);}
  let month=Month{name:self.name,flows,weights,metrics,generation};month.validate()?;Ok((month,stats))
 }
}
/// Same accumulator destinations; only the representation of pure sums varies.
pub struct Months {plain:Vec<Month>,sums:Vec<MonthSum>,aggregate:bool}
impl Months {
 pub fn new(months:Vec<Month>,aggregate:bool)->Self{if aggregate{Self{plain:vec![],sums:months.into_iter().map(MonthSum::from_month).collect(),aggregate}}else{Self{plain:months,sums:vec![],aggregate}}}
 pub fn metric(&mut self,m:usize,i:usize,q:&Q){if self.aggregate{self.sums[m].metrics[i].add(q);}else{self.plain[m].metrics[i]+=q;}}
 pub fn generation(&mut self,m:usize,i:usize,q:&Q){if self.aggregate{self.sums[m].generation[i].add(q);}else{self.plain[m].generation[i]+=q;}}
 pub fn flow(&mut self,m:usize,key:(usize,usize),q:&Q,price:Option<&Q>){if self.aggregate{self.sums[m].add_flow(key,q,price);}else{self.plain[m].add_flow(key,q,price);}}
 pub fn finish(self,flag:&AtomicBool)->Answer<(Vec<Month>,SumStats)>{
  check_cancel(flag)?;let mut stats=SumStats::default();
  if !self.aggregate{for m in &self.plain{m.validate()?;}return Ok((self.plain,stats));}
  let mut months=Vec::with_capacity(self.sums.len());for m in self.sums{check_cancel(flag)?;let(m,s)=m.finish(flag)?;stats.merge(s);months.push(m);}Ok((months,stats))
 }
}
