//! Current continuous-opportunity price reservation; no annual global-optimum claim.
use crate::exact::{Answer,Q};
use num_traits::{Zero,One};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool,Ordering};
#[derive(Clone)]
pub struct PricePriority { prices:Vec<Q>,adjusted_prices:Vec<Q>,source_eligible:[Vec<bool>;2],eta_c:Q,eta_d:Q,spread:Q,intraday:bool,source_prices:BTreeMap<usize,Q>,source_targets:BTreeMap<usize,Vec<Q>>,reserve:Vec<Q>,grid:Vec<Q>,renewable:Vec<Q> }
impl PricePriority {
 pub fn new(prices:&[Q],space:&[Q],power:&Q,eta_c:&Q,eta_d:&Q,spread:&Q,auxiliary:&[Q],renewable:&[Q],charge_power:&Q,capacity:&Q,renewable_first:bool,flag:&AtomicBool)->Answer<Self>{
  Self::build(prices,space,power,eta_c,eta_d,spread,auxiliary,renewable,charge_power,capacity,renewable_first,true,None,flag)
 }
 pub fn legacy(prices:&[Q],space:&[Q],power:&Q,eta_c:&Q,eta_d:&Q,spread:&Q,auxiliary:&[Q],renewable:&[Q],charge_power:&Q,capacity:&Q,renewable_first:bool,flag:&AtomicBool)->Answer<Self>{
  Self::build(prices,space,power,eta_c,eta_d,spread,auxiliary,renewable,charge_power,capacity,renewable_first,false,None,flag)
 }
 pub fn with_sources(prices:&[Q],space:&[Q],power:&Q,eta_c:&Q,eta_d:&Q,spread:&Q,auxiliary:&[Q],renewable:&[Q],charge_power:&Q,capacity:&Q,renewable_first:bool,sources:&BTreeMap<usize,Q>,flag:&AtomicBool)->Answer<Self>{
  if sources.is_empty()||sources.keys().any(|s|*s>1){return Err("STORAGE_PRICE_PRIORITY_INVALID".into());}
  Self::build(prices,space,power,eta_c,eta_d,spread,auxiliary,renewable,charge_power,capacity,renewable_first,true,Some(sources),flag)
 }
 pub fn with_source_supply(prices:&[Q],space:&[Q],power:&Q,eta_c:&Q,eta_d:&Q,spread:&Q,auxiliary:&[Q],renewable:&[Q],charge_power:&Q,capacity:&Q,renewable_first:bool,sources:&BTreeMap<usize,Q>,available:&[Vec<Q>;3],flag:&AtomicBool)->Answer<Self>{
  let mut p=Self::with_sources(prices,space,power,eta_c,eta_d,spread,auxiliary,renewable,charge_power,capacity,renewable_first,sources,flag)?;
  let n=prices.len();if available.iter().any(|v|v.len()!=n||v.iter().any(|q|q<&Q::zero())){return Err("STORAGE_PRICE_PRIORITY_INVALID".into());}
  if !renewable_first{
   let eff=eta_c*eta_d;
   for start in (0..n).step_by(24){let end=n.min(start+24);let mut values=prices[start..end].to_vec();values.sort();values.dedup();
    for price in &values{let mut need=Q::zero();let mut qualified=false;
     for h in (start..end).rev(){
      if flag.load(Ordering::Acquire){return Err("FORMAL_CANCELLED".into());}
      if &prices[h]<price{need=Q::zero();qualified=false;}
      if &prices[h]==price{p.grid[h]=if qualified{need.clone()}else{Q::zero()};}
      let demand=if &prices[h]-price>=*spread&&&prices[h]*&eff-price>Q::zero(){(&space[h]).min(power)/eta_d}else{Q::zero()};qualified|=!demand.is_zero();
      let supply=sources.iter().filter(|(s,c)|*c<=price&&!p.source_targets[s][h].is_zero()).map(|(s,_)|available[*s][h].clone()).sum::<Q>().min(charge_power.clone())*eta_c;
      let loss=if !need.is_zero()||!demand.is_zero(){auxiliary[h].clone()}else{Q::zero()};
      need=((need+demand+loss).min(capacity.clone())-supply).max(Q::zero());
     }
    }
   }
  }
  Ok(p)
 }
 pub fn grid_price(&self,h:usize)->&Q{&self.prices[h]}
 pub fn is_intraday(&self)->bool{self.intraday}
 fn build(prices:&[Q],space:&[Q],power:&Q,eta_c:&Q,eta_d:&Q,spread:&Q,auxiliary:&[Q],renewable:&[Q],charge_power:&Q,capacity:&Q,renewable_first:bool,intraday:bool,sources:Option<&BTreeMap<usize,Q>>,flag:&AtomicBool)->Answer<Self>{
  let check=||if flag.load(Ordering::Acquire){Err("FORMAL_CANCELLED".to_owned())}else{Ok(())};check()?;
  let n=prices.len();
  if n==0||space.len()!=n||auxiliary.len()!=n||renewable.len()!=n||eta_c<=&Q::zero()||eta_c>&Q::one()||eta_d<=&Q::zero()||eta_d>&Q::one()||space.iter().chain(auxiliary).chain(renewable).chain([power,spread,charge_power,capacity]).any(|q|q<&Q::zero()){return Err("STORAGE_PRICE_PRIORITY_INVALID".into());}
  // Eligibility depends on immutable prices/efficiencies, not SOC or the
  // rejected proposal round. Retain the exact original products once instead
  // of multiplying them for every FIFO lot at every discharge opportunity.
  let adjusted_prices=prices.iter().map(|q|q*eta_c*eta_d).collect::<Vec<_>>();
  let source_eligible=std::array::from_fn(|source|prices.iter().zip(&adjusted_prices).map(|(price,adjusted)|sources.and_then(|s|s.get(&source)).is_some_and(|cost|adjusted-cost>Q::zero()&&price-cost>=*spread)).collect());
  let mut p=Self{prices:prices.to_vec(),adjusted_prices,source_eligible,eta_c:eta_c.clone(),eta_d:eta_d.clone(),spread:spread.clone(),intraday,source_prices:sources.cloned().unwrap_or_default(),source_targets:BTreeMap::new(),reserve:vec![Q::zero();n],grid:vec![Q::zero();n],renewable:vec![Q::zero();n]};
  let energy=space.iter().map(|q|q.min(power)/eta_d).collect::<Vec<_>>();let mut prefix=vec![Q::zero()];let mut aux=vec![Q::zero()];
  for h in 0..n{check()?;prefix.push(&prefix[h]+&energy[h]);aux.push(&aux[h]+&auxiliary[h]);}
  let eff=eta_c*eta_d;let mut start=0;
  // Explicit source prices replace this generic renewable target below. Avoid
  // building a global price tree whose complete result would be discarded.
  if sources.is_none(){
  // Stop expensive renewable stock at the next cheaper source opportunity;
  // low-cost surplus may bridge a midday price fall to the later useful peak.
  let mut stop=(0..n).map(|h|n.min((h/24+1)*24)).collect::<Vec<_>>();let mut stack=Vec::<usize>::new();
  for h in (0..n).rev(){
   check()?;if h==n-1||(h+1)%24==0{stack.clear();}while stack.last().is_some_and(|j|prices[*j]>=prices[h]){stack.pop();}
   if let Some(j)=stack.last(){stop[h]=*j;}stack.push(h);
  }
  let mut levels=prices.iter().map(|q|q*&eff).collect::<Vec<_>>();levels.sort();levels.dedup();
  let mut tree=vec![Q::zero();levels.len()+1];let mut total=Q::zero();
  let mut queries=vec![Vec::<(usize,bool)>::new();n+1];let mut targets=vec![Q::zero();n];
  for h in 0..n{queries[h+1].push((h,false));queries[stop[h]].push((h,true));}
  for t in 0..=n{
   check()?;
   if t>0{
    let mut j=levels.partition_point(|q|q<=&(&prices[t-1]*&eff));
    while j<tree.len(){tree[j]+=&energy[t-1];j+=j&j.wrapping_neg();}total+=&energy[t-1];
   }
   for (h,positive) in &queries[t]{
    check()?;let mut j=levels.partition_point(|q|q<=&prices[*h]);let mut lower=Q::zero();
    while j>0{lower+=&tree[j];j-=j&j.wrapping_neg();}
    let value=&total-lower;if *positive{targets[*h]+=value;}else{targets[*h]-=value;}
   }
  }
  for h in 0..n{p.renewable[h]=&targets[h]+if !targets[h].is_zero(){&aux[stop[h]]-&aux[h+1]}else{Q::zero()};}
  }
  if let Some(sources)=sources{
   for (source,cost) in sources{
    let mut targets=vec![Q::zero();n];
    for start in (0..n).step_by(24){let mut need=Q::zero();
     for h in (start..n.min(start+24)).rev(){check()?;targets[h]=need.clone();
      let demand=if &prices[h]-cost>=*spread&&&prices[h]*&eff-cost>Q::zero(){energy[h].clone()}else{Q::zero()};
      let loss=if !need.is_zero()||!demand.is_zero(){auxiliary[h].clone()}else{Q::zero()};need+=demand+loss;
     }
    }
    p.source_targets.insert(*source,targets);
   }
   p.renewable=(0..n).map(|h|p.source_targets.values().map(|v|v[h].clone()).max().unwrap_or_default()).collect();
  }
  if intraday{
   for start in (0..n).step_by(24){
    check()?;let end=n.min(start+24);
    let mut values=prices[start..end].to_vec();values.sort();values.dedup();
    for price in &values{
     let mut need=Q::zero();let mut higher=Q::zero();let mut qualified=false;
     for h in (start..end).rev(){
      check()?;
      if &prices[h]<price{need=Q::zero();qualified=false;}
      if &prices[h]<price&&price-&prices[h]>=*spread&&price*&eff-&prices[h]>Q::zero(){higher=Q::zero();}
      if &prices[h]==price{p.grid[h]=if qualified{need.clone()}else{Q::zero()};p.reserve[h]=higher.clone();}
      let demand=if &prices[h]-price>=*spread&&&prices[h]*&eff-price>Q::zero(){energy[h].clone()}else{Q::zero()};
      let high=if &prices[h]>price{energy[h].clone()}else{Q::zero()};qualified|=!demand.is_zero();
      if renewable_first{
       let supply=if !p.renewable[h].is_zero(){(&renewable[h]).min(charge_power)*eta_c}else{Q::zero()};
       let loss=if !need.is_zero()||!demand.is_zero(){auxiliary[h].clone()}else{Q::zero()};
       let high_loss=if !higher.is_zero()||!high.is_zero(){auxiliary[h].clone()}else{Q::zero()};
       need=((need+demand+loss).min(capacity.clone())-&supply).max(Q::zero());
       higher=((higher+high+high_loss).min(capacity.clone())-&supply).max(Q::zero());
      }else{need+=demand+&auxiliary[h];higher+=high+&auxiliary[h];}
     }
    }
   }
   return Ok(p);
  }
  while start<n{
   check()?;let mut end=start+1;let day_end=n.min((start/24+1)*24);while end<day_end&&prices[end]>=prices[end-1]{end+=1;}
   let mut values=Vec::<Q>::new();let mut indices=Vec::new();
   for h in start..end{if values.last()!=Some(&prices[h]){values.push(prices[h].clone());indices.push(h);}}
   let adjusted=values.iter().map(|q|q*&eff).collect::<Vec<_>>();
   for h in start..end{
    check()?;let later_aux=&aux[end]-&aux[h+1];let k=values.partition_point(|q|q<=&prices[h]);let j=indices.get(k).copied().unwrap_or(end);
    p.reserve[h]=&prefix[end]-&prefix[j]+&later_aux;
    for is_grid in [true]{
     let threshold=&prices[h]+if is_grid{spread.clone()}else{Q::zero()};let k=adjusted.partition_point(|q|q<=&threshold);let j=indices.get(k).copied().map(|j|j.max(h+1)).unwrap_or(end);
     let target=&prefix[end]-&prefix[j]+if j<end{later_aux.clone()}else{Q::zero()};
     if is_grid{p.grid[h]=target;}else{p.renewable[h]=target;}
    }
   }
   if renewable_first&&renewable[start..end].iter().any(|q|!q.is_zero()){
    for price in &values{
     let mut need=Q::zero();let mut higher=Q::zero();
     for h in (start..end).rev(){
      check()?;if &prices[h]==price{p.grid[h]=need.clone();p.reserve[h]=higher.clone();}
      let supply=if !p.renewable[h].is_zero(){(&renewable[h]).min(charge_power)*eta_c}else{Q::zero()};
      let demand=if &prices[h]*&eff-price>*spread{energy[h].clone()}else{Q::zero()};
      let high_demand=if &prices[h]>price{energy[h].clone()}else{Q::zero()};
      let loss=if !need.is_zero()||!demand.is_zero(){auxiliary[h].clone()}else{Q::zero()};
      let high_loss=if !higher.is_zero()||!high_demand.is_zero(){auxiliary[h].clone()}else{Q::zero()};
      need=((need+demand+loss).min(capacity.clone())-&supply).max(Q::zero());
      higher=((higher+high_demand+high_loss).min(capacity.clone())-&supply).max(Q::zero());
     }
    }
   }
   start=end;
  }
  Ok(p)
 }
 pub fn charge_limit(&self,h:usize,inventory:&Q,grid:bool)->Q{((if grid{&self.grid[h]}else{&self.renewable[h]})-inventory).max(Q::zero())/&self.eta_c}
 pub fn charge_source_limit(&self,h:usize,inventory:&Q,source:usize)->Q{
  if source==2||self.source_prices.is_empty(){return self.charge_limit(h,inventory,source==2);}
  self.source_targets.get(&source).map_or(Q::zero(),|v|(&v[h]-inventory).max(Q::zero())/&self.eta_c)
 }
 fn eligible(&self,h:usize,source:usize,charge_hour:i64)->bool{
  if source==3{return true;}if source>2||charge_hour<0||charge_hour as usize>=h{return false;}
  if source<2&&!self.source_prices.is_empty(){return self.source_eligible[source][h];}
  let cost=self.source_prices.get(&source).unwrap_or(&self.prices[charge_hour as usize]);
  let value=&self.adjusted_prices[h]-cost;
  if self.intraday{return value>Q::zero()&&(source!=2||&self.prices[h]-&self.prices[charge_hour as usize]>=self.spread);}
  value>if source==2{self.spread.clone()}else{Q::zero()}
 }
 pub fn discharge_limit(&self,h:usize,inventory:&Q,lots:impl IntoIterator<Item=(usize,i64,Q)>,auxiliary:&Q)->Q{
  if inventory<=&self.reserve[h]{return Q::zero();}
  let mut lots=lots.into_iter().peekable();let mut allowed=Q::zero();let mut skip=auxiliary.clone();
  while let Some((source,hour,balance))=lots.next(){
   let mut total=balance.clone();let mut ineligible=!balance.is_zero()&&!self.eligible(h,source,hour);
   while lots.peek().is_some_and(|v|v.1==hour){let (s,t,q)=lots.next().unwrap();ineligible|=!q.is_zero()&&!self.eligible(h,s,t);total+=q;}
   let taken=skip.clone().min(total.clone());skip-= &taken;let remaining=total-taken;
   if remaining.is_zero(){continue;}if ineligible{break;}allowed+=remaining;
  }
  allowed.min((inventory-&self.reserve[h]).max(Q::zero()))
 }
}

#[cfg(test)]
mod eligibility_reuse_tests{
 use super::*;use crate::exact::integer;
 fn original(p:&PricePriority,h:usize,source:usize,charged:i64)->bool{
  if source==3{return true;}if source>2||charged<0||charged as usize>=h{return false;}
  let cost=p.source_prices.get(&source).unwrap_or(&p.prices[charged as usize]);let value=&p.prices[h]*&p.eta_c*&p.eta_d-cost;
  if source<2&&!p.source_prices.is_empty(){return p.source_prices.contains_key(&source)&&value>Q::zero()&&&p.prices[h]-cost>=p.spread;}
  if p.intraday{return value>Q::zero()&&(source!=2||&p.prices[h]-&p.prices[charged as usize]>=p.spread);}
  value>if source==2{p.spread.clone()}else{Q::zero()}
 }
 #[test]fn exact_eligibility_matches_the_original_for_sources_prices_and_day_boundaries(){
  let flag=AtomicBool::new(false);let prices=(0..48).map(|h|Q::new((h%13-2).into(),10.into())).collect::<Vec<_>>();let space=vec![integer(7);48];let zero=vec![Q::zero();48];let eta=Q::new(19.into(),20.into());
  for intraday in [false,true]{for selected in [0,1,2,3]{
   let mut sources=BTreeMap::new();if selected&1!=0{sources.insert(0,Q::new(1.into(),5.into()));}if selected&2!=0{sources.insert(1,Q::new(3.into(),10.into()));}
   let p=PricePriority::build(&prices,&space,&integer(3),&eta,&eta,&Q::new(1.into(),10.into()),&zero,&zero,&integer(3),&integer(20),true,intraday,if sources.is_empty(){None}else{Some(&sources)},&flag).unwrap();
   for h in 0..48{for source in 0..5{for charged in -1..49{assert_eq!(p.eligible(h,source,charged),original(&p,h,source,charged));}}}
   assert_eq!(p.discharge_limit(10,&Q::zero(),[(0,9,integer(5))],&integer(1)),Q::zero());
  }}
 }
}
