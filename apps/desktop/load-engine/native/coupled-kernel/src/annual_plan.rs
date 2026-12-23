//! Immutable routing only. Original Finite arithmetic remains in annual_finite.
use crate::exact::Answer;
use std::collections::{BTreeMap,BTreeSet};
#[derive(Debug)]
pub struct Destination {pub hour:usize,pub paths:Vec<usize>,pub slot:usize}
#[derive(Debug)]
pub struct ChargeGroup {pub charge:usize,pub destinations:Vec<Destination>}
#[derive(Debug)]
pub struct AnnualPlan {pub groups:Vec<ChargeGroup>,pub destinations:Vec<usize>,pub hours:usize,pub path_slots:Vec<usize>,pub pairs:usize}
impl AnnualPlan {
 pub fn compile(paths:&[(usize,usize)],hours:usize)->Answer<Self>{
  if hours>8760{return Err("COUPLED_HOUR_INVALID".into());}
  let mut groups:BTreeMap<usize,BTreeMap<usize,Vec<usize>>>=BTreeMap::new();let mut destinations=BTreeSet::new();
  for (i,&(c,d))in paths.iter().enumerate(){if c>=hours||d>=hours{return Err("COUPLED_HOUR_INVALID".into());}groups.entry(c).or_default().entry(d).or_default().push(i);destinations.insert(d);}
  let mut path_slots=vec![0;paths.len()];let mut pairs=0usize;
  let groups=groups.into_iter().map(|(charge,ds)|ChargeGroup{charge,destinations:ds.into_iter().map(|(hour,paths)|{let slot=pairs;pairs+=1;for &i in &paths{path_slots[i]=slot;}Destination{hour,paths,slot}}).collect()}).collect();
  Ok(Self{groups,destinations:destinations.into_iter().collect(),hours,path_slots,pairs})
 }
}

use crate::finite::Bounded;
pub struct Used {fixed:bool,dense:Vec<Option<Bounded>>,sparse:BTreeMap<usize,Bounded>}
impl Used {
 pub fn new(hours:usize,fixed:bool)->Self{Self{fixed,dense:if fixed{vec![None;hours]}else{vec![]},sparse:BTreeMap::new()}}
 pub fn clear(&mut self){for q in &mut self.dense{*q=None;}self.sparse.clear();}
 pub fn get(&self,h:&usize)->Option<&Bounded>{if self.fixed{self.dense.get(*h).and_then(Option::as_ref)}else{self.sparse.get(h)}}
 pub fn insert(&mut self,h:usize,q:Bounded){if self.fixed{self.dense[h]=Some(q);}else{self.sparse.insert(h,q);}}
 pub fn values(&self)->Box<dyn Iterator<Item=&Bounded>+'_>{if self.fixed{Box::new(self.dense.iter().filter_map(Option::as_ref))}else{Box::new(self.sparse.values())}}
}
pub struct Workspace {pub used:Used,pub desired:Vec<(usize,Bounded)>,pub weights:Vec<Bounded>,pub batches:Vec<Bounded>}
impl Workspace {
 pub fn new(plan:Option<&AnnualPlan>)->Self{let max=plan.map_or(0,|p|p.groups.iter().map(|g|g.destinations.len()).max().unwrap_or(0));Self{used:Used::new(plan.map_or(0,|p|p.hours),plan.is_some()),desired:Vec::with_capacity(max),weights:Vec::with_capacity(max),batches:Vec::with_capacity(plan.map_or(0,|p|p.pairs))}}
}
