use crate::{exact::{self,Answer,Q},wire::{self,field,out},bus::{check_cancel,take}};
use num_traits::{Zero,One};
use serde_json::{Value,json};
use std::{collections::{BTreeMap,BTreeSet},sync::atomic::AtomicBool};
const SOURCES:[&str;3]=["WIND","PV","GRID"];
pub struct Atom { pub raw:Value,pub supply:[Q;2],pub base:Q,pub charging:Q,pub diesel:[Q;2],pub import:Q,pub export:Q }
#[derive(Clone)]
pub struct State { pub available:[Q;2],pub surplus:[Q;2],pub direct_base:[Q;2],pub direct_charging:[Q;2],
    pub base:Q,pub charging:Q,pub space:Q,pub headroom:Q }
impl State {
    pub fn value(&self)->Value {
        let pair=|a:&[Q;2]|json!({"WIND":out(&a[0]),"PV":out(&a[1])});
        json!({"available":pair(&self.available),"surplus":pair(&self.surplus),"directBase":pair(&self.direct_base),"directCharging":pair(&self.direct_charging),
            "baseNeed":out(&self.base),"chargingNeed":out(&self.charging),"dischargeSpace":out(&self.space),"gridChargeHeadroom":out(&self.headroom)})
    }
}
pub struct Common { pub atoms:Vec<Atom>,pub index:Vec<usize>,pub onsite:[bool;2],pub grid_mode:bool,pub reserve:Q,pub policy:String,
    pub eta_c:Q,pub eta_d:Q,pub spread:Q,pub prices:Vec<Q>,eligible:BTreeMap<(usize,usize,usize),bool> }
impl Common {
    pub fn parse(v:&Value)->Answer<Self> {
        let atoms=v["atoms"].as_array().ok_or("ABI_ATOMS_INVALID")?.iter().map(|a|Ok(Atom{raw:a.clone(),supply:[field(a,"windKwh")?,field(a,"pvKwh")?],
            base:field(a,"baseLoadKwh")?,charging:field(a,"chargingInputKwh")?,diesel:[field(a,"dieselBaseKwh")?,field(a,"dieselChargingKwh")?],import:field(a,"importLimitKw")?,export:field(a,"exportLimitKw")?})).collect::<Answer<Vec<_>>>()?;
        let index=v["indexToAtom"].as_array().ok_or("ABI_ATOM_INDEX_INVALID")?.iter().map(|n|n.as_u64().map(|n|n as usize).filter(|n|*n<atoms.len()).ok_or("ABI_ATOM_INDEX_INVALID".into())).collect::<Answer<Vec<_>>>()?;
        let prices=wire::vector(v,"prices",index.len())?;
        Ok(Self{atoms,index,prices,onsite:[v["onsite"][0].as_bool().ok_or("ABI_ONSITE_INVALID")?,v["onsite"][1].as_bool().ok_or("ABI_ONSITE_INVALID")?],
            grid_mode:match v["operationMode"].as_str(){Some("GRID")=>true,Some("LOAD")=>false,_=>return Err("COUPLED_STORAGE_INVALID".into())},
            reserve:field(v,"reserve")?,policy:v["allocation"].as_str().ok_or("COUPLED_SOURCE_INVALID")?.into(),
            eta_c:field(v,"etaC")?,eta_d:field(v,"etaD")?,spread:field(v,"minimumSpread")?,eligible:BTreeMap::new()})
    }
    pub fn state(&self,atom:usize,factors:&[Q;2])->Answer<State> {
        let a=&self.atoms[atom];let available=std::array::from_fn(|i|&a.supply[i]*&factors[i]);
        let mut pool=std::array::from_fn(|i|if self.onsite[i]{available[i].clone()}else{Q::zero()});
        let direct_base=take(&mut pool,&a.base,&self.policy)?;let direct_charging=take(&mut pool,&a.charging,&self.policy)?;
        let base=&a.base-&direct_base[0]-&direct_base[1]-&a.diesel[0];
        let charging=&a.charging-&direct_charging[0]-&direct_charging[1]-&a.diesel[1];
        if base<Q::zero() || charging<Q::zero(){return Err("COUPLED_ANNUAL_FIXED_SUPPLY_CONFLICT".into());}
        let deficit=&base+&charging;let space=if self.grid_mode{&deficit+&a.export}else{(&deficit-&self.reserve).max(Q::zero())};
        let headroom=(&a.import-&deficit).max(Q::zero());
        Ok(State{available,surplus:pool,direct_base,direct_charging,base,charging,space,headroom})
    }
    fn allowed(&mut self,source:usize,c:usize,d:usize)->Answer<bool> {
        if let Some(value)=self.eligible.get(&(source,c,d)){return Ok(*value);}
        if c>=self.prices.len() || d>=self.prices.len(){return Err("COUPLED_HOUR_INVALID".into());}
        if self.eta_c<=Q::zero() || self.eta_c>Q::one() || self.eta_d<=Q::zero() || self.eta_d>Q::one(){return Err("STORAGE_PHYSICS_INVALID".into());}
        let adjusted=exact::checked_mul(&exact::checked_mul(&self.prices[d],&self.eta_c)?,&self.eta_d)?;
        let spread=exact::checked_add(&adjusted,&(-&self.prices[c]))?;
        if source==2 && self.spread<Q::zero(){return Err("GRID_SPREAD_POLICY_INVALID".into());}
        let value=spread>if source==2{self.spread.clone()}else{Q::zero()};self.eligible.insert((source,c,d),value);Ok(value)
    }
}
pub struct Path { pub source:usize,pub c:usize,pub d:usize,pub ac:Q,pub delivered:Q,pub destinations:[Q;3] }
impl Path {
    pub fn value(&self)->Value {json!({"source":SOURCES[self.source],"chargeIndex":self.c,"dischargeIndex":self.d,
        "sourceAcKwh":out(&self.ac),"deliveredKwh":out(&self.delivered),"deliveries":{"BASE_LOAD":out(&self.destinations[0]),"CHARGING":out(&self.destinations[1]),"GRID":out(&self.destinations[2])}})}
}
pub struct Data { pub paths:Vec<(usize,usize,Q)>,pub grid:BTreeMap<usize,Q>,pub charge_power:Q,pub discharge_power:Q }
impl Data {
    pub fn parse(v:&Value)->Answer<Self> {
        let index=|v:&Value,key:&str|v[key].as_u64().map(|x|x as usize).ok_or("COUPLED_HOUR_INVALID".to_string());
        let paths=v["repeatablePaths"].as_array().ok_or("ABI_PATHS_INVALID")?.iter().map(|p|Ok((index(p,"chargeIndex")?,index(p,"dischargeIndex")?,field(p,"sourceAcKwh")?))).collect::<Answer<Vec<_>>>()?;
        let grid=v["gridChargePlan"].as_array().ok_or("ABI_GRID_PLAN_INVALID")?.iter().map(|p|Ok((index(p,"hour")?,field(p,"value")?))).collect::<Answer<BTreeMap<_,_>>>()?;
        Ok(Self{paths,grid,charge_power:field(v,"chargePowerKw")?,discharge_power:field(v,"dischargePowerKw")?})
    }
}
pub struct Admitted { pub paths:Vec<Path>,pub charge:[Q;3],pub discharge:Q,pub states:BTreeMap<usize,State> }
impl Admitted {
    pub fn value(&self)->Value {
        let states:Vec<Value>=self.states.iter().map(|(i,s)|json!({"index":i,"state":s.value()})).collect();
        json!({"paths":self.paths.iter().map(Path::value).collect::<Vec<_>>(),"chargeBySourceKwh":{"WIND":out(&self.charge[0]),"PV":out(&self.charge[1]),"GRID":out(&self.charge[2])},"dischargeKwh":out(&self.discharge),"stateCache":states})
    }
}
pub fn admit(common:&mut Common,data:&Data,factor:&Q,factors:&[Q;2],flag:&AtomicBool)->Answer<Admitted> {
    admit_observed(common,data,factor,factors,flag,&|_|{})
}
/// Deterministic test scheduling; no callback is supplied by application code.
pub fn admit_observed(common:&mut Common,data:&Data,factor:&Q,factors:&[Q;2],flag:&AtomicBool,observe:&dyn Fn(usize))->Answer<Admitted> {
    check_cancel(flag)?;let eta=&common.eta_c*&common.eta_d;
    let mut batches:BTreeMap<usize,BTreeMap<usize,Q>>=BTreeMap::new();
    for (c,d,q) in &data.paths { if *c>=common.index.len() || *d>=common.index.len(){return Err("COUPLED_HOUR_INVALID".into());}
        *batches.entry(*c).or_default().entry(*d).or_default()+=q*factor; }
    let mut used:BTreeMap<usize,Q>=BTreeMap::new();let mut paths=vec![];let mut charge:[Q;3]=std::array::from_fn(|_|Q::zero());
    let mut states:BTreeMap<usize,State>=BTreeMap::new();
    let mut requested=BTreeSet::new();for (c,dest) in &batches{requested.insert(common.index[*c]);for d in dest.keys(){requested.insert(common.index[*d]);}}
    for a in requested {states.insert(a,common.state(a,factors)?);}
    for (c,destinations) in batches {
        observe(c);
        check_cancel(flag)?;
        let mut desired=BTreeMap::new();
        for (d,q) in destinations {
            let state=&states[&common.index[d]];let before=used.get(&d).cloned().unwrap_or_else(Q::zero);
            let remaining=state.space.clone().min(data.discharge_power.clone())-before;
            desired.insert(d,q.min(remaining.max(Q::zero())/&eta));
        }
        let wanted=desired.values().cloned().sum::<Q>();if wanted.is_zero(){continue;}
        let power_factor=Q::one().min(&data.charge_power/&wanted);
        desired=desired.into_iter().filter(|(_,q)|!q.is_zero()).map(|(d,q)|(d,q*&power_factor)).collect();
        let wanted=desired.values().cloned().sum::<Q>();let source_state=&states[&common.index[c]];
        let mut pool=source_state.surplus.clone();
        for s in 0..2 {if !pool[s].is_zero(){for d in desired.keys(){if !common.allowed(s,c,*d)?{pool[s]=Q::zero();break;}}}}
        let selected_renew=take(&mut pool,&wanted,&common.policy)?;
        let mut grid_allowed=data.grid.contains_key(&c);
        if grid_allowed {for d in desired.keys(){if !common.allowed(2,c,*d)?{grid_allowed=false;break;}}}
        let grid=if grid_allowed{(&wanted-&selected_renew[0]-&selected_renew[1]).min(source_state.headroom.clone()).min(data.grid[&c].clone())}else{Q::zero()};
        let selected=[selected_renew[0].clone(),selected_renew[1].clone(),grid];let admitted=selected.iter().cloned().sum::<Q>();if admitted.is_zero(){continue;}
        for s in 0..3{charge[s]+=&selected[s];}
        for (d,target) in desired {
            let delivered=&admitted*&target/&wanted*&eta;let before=used.get(&d).cloned().unwrap_or_else(Q::zero);let state=&states[&common.index[d]];
            let base=delivered.clone().min((&state.base-&before).max(Q::zero()));
            let charging=(&delivered-&base).min((&state.charging-(&before-&state.base).max(Q::zero())).max(Q::zero()));let exported=&delivered-&base-&charging;
            if !exported.is_zero() && !common.grid_mode{return Err("COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID".into());}
            used.insert(d,before+&delivered);
            for s in 0..3{if !selected[s].is_zero(){let share=&selected[s]/&admitted;paths.push(Path{source:s,c,d,ac:&selected[s]*&target/&wanted,delivered:&delivered*&share,destinations:[&base*&share,&charging*&share,&exported*&share]});}}
        }
    }
    let discharge=paths.iter().map(|p|p.delivered.clone()).sum::<Q>();
    if charge.iter().cloned().sum::<Q>()*&eta!=discharge{return Err("COUPLED_STORAGE_BALANCE_INVALID".into());}
    check_cancel(flag)?;Ok(Admitted{paths,charge,discharge,states})
}
pub fn admit_once(v:&Value,flag:&AtomicBool)->Answer<Value>{
    let mut common=Common::parse(&v["common"])?;let data=Data::parse(&v["data"])?;
    Ok(admit(&mut common,&data,&field(v,"factor")?,&[field(v,"windFactor")?,field(v,"pvFactor")?],flag)?.value())
}
