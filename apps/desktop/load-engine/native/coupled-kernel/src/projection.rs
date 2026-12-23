use crate::{exact::{Q,Answer,integer},wire::{self,out},bus::{self,Prepared,ResultBus,check_cancel}};
use num_traits::Zero;
use serde_json::{Value,json};
use std::{collections::{BTreeMap,BTreeSet},sync::atomic::AtomicBool};
type Triple=[Q;3];
/// V4 only: route a proved raw-source/working-charge difference to a separate
/// numerical account. Never threshold-filter flows or call it physical loss.
pub fn partition_numeric_sources(v:&Value,flag:&AtomicBool)->Answer<Value>{
    use crate::exact::{self,checked_add};
    use std::collections::BTreeSet;
    let read=|v:&Value|->Answer<Q>{
        if v.get("$q").is_some(){return wire::q(v);}
        if v.as_object().is_none_or(|o|o.len()!=2){return Err("V4_EXACT_VALUE_INVALID".into());}
        exact::parse(v["numerator"].as_str().ok_or("V4_EXACT_VALUE_INVALID")?,v["denominator"].as_str().ok_or("V4_EXACT_VALUE_INVALID")?)
    };
    let put=|q:&Q,old:&Value|if old.get("$q").is_some(){wire::out(q)}else{wire::public_q(q)};
    let mut months=v["months"].as_array().ok_or("V4_MONTHS_INVALID")?.clone();
    let remainders=v["remainders"].as_array().ok_or("V4_REMAINDERS_INVALID")?;
    let base=v["baseMonths"].as_array().ok_or("V4_AXIS_INVALID")?;
    let mut seen=BTreeSet::new();let mut source_totals:BTreeMap<(u64,u64),[Q;3]>=BTreeMap::new();let mut certificates=vec![];
    for row in remainders{
        check_cancel(flag)?;
        let year=row["year"].as_u64().filter(|y|*y>1).ok_or("V4_YEAR_INVALID")?;
        let hour=row["hour"].as_u64().filter(|h|(*h as usize)<base.len()).ok_or("V4_HOUR_INVALID")?;
        let month=row["month"].as_str().ok_or("V4_MONTH_INVALID")?;let sink=row["sink"].as_str().filter(|s|["GRID","CURTAILMENT"].contains(s)).ok_or("V4_SOURCE_ROLE_INVALID")?;
        if row["source"]!="PV"||!seen.insert((year,hour,sink.to_owned())){return Err("V4_SOURCE_ROLE_OR_DUPLICATE_INVALID".into());}
        let original=base[hour as usize].as_str().ok_or("V4_AXIS_INVALID")?;
        let (y,m)=original.split_once('-').ok_or("V4_MONTH_INVALID")?;
        let expected=format!("{:04}-{m}",y.parse::<u64>().map_err(|_|"V4_MONTH_INVALID")?+year-1);
        if month!=expected{return Err("V4_MONTH_IDENTITY_INVALID".into());}
        let cap=read(&row["rawCapKwh"])?;let charged=read(&row["workingChargeKwh"])?;let amount=read(&row["energyKwh"])?;
        if charged<integer(0)||charged>cap||amount<=integer(0){return Err("V4_SOURCE_TAIL_INVALID".into());}
        let totals=source_totals.entry((year,hour)).or_insert_with(||[cap.clone(),charged.clone(),integer(0)]);
        if totals[0]!=cap||totals[1]!=charged{return Err("V4_SOURCE_TAIL_IDENTITY_INVALID".into());}
        totals[2]=checked_add(&totals[2],&amount)?;
        let target=months.iter_mut().find(|m|m["year"]==year&&m["month"]==month).ok_or("V4_MONTH_MISSING")?;
        let flows=target["flows"].as_array_mut().ok_or("V4_FLOWS_INVALID")?;
        let i=flows.iter().position(|f|f["source"]=="PV"&&f["sink"]==sink).ok_or("V4_PROVEN_TAIL_FLOW_MISSING")?;
        let old=flows[i]["energyKwhExact"].clone();let remaining=checked_add(&read(&old)?,&(-amount.clone()))?;
        if remaining<integer(0){return Err("V4_TAIL_EXCEEDS_FLOW".into());}
        if remaining.is_zero(){flows.remove(i);}else{
            flows[i]["energyKwhExact"]=put(&remaining,&old);
            if !flows[i]["purchaseValueCnyExact"].is_null(){
                let before=flows[i]["purchaseValueCnyExact"].clone();
                if row["valuationCny"].is_null(){return Err("V4_KNOWN_PRICE_CONFLICT".into());}
                flows[i]["purchaseValueCnyExact"]=put(&checked_add(&read(&before)?,&(-read(&row["valuationCny"])?))?,&before);
            }
        }
        let metric=if sink=="GRID"{"gridExportKwh"}else{"dumpedKwh"};let before=target["totals"][metric].clone();
        let remaining=checked_add(&read(&before)?,&(-amount.clone()))?;
        if remaining<integer(0){return Err("V4_TAIL_EXCEEDS_METRIC".into());}target["totals"][metric]=put(&remaining,&before);
        let mut certificate=row.clone();certificate["isCashIncome"]=json!(false);certificate["isPhysicalLoss"]=json!(false);certificates.push(certificate);
    }
    if source_totals.values().any(|t|&t[0]-&t[1]!=t[2]){return Err("V4_SOURCE_TAIL_BALANCE_INVALID".into());}
    check_cancel(flag)?;Ok(json!({"months":months,"numericRemainders":certificates}))
}
fn zeros<const N:usize>()->[Q;N]{std::array::from_fn(|_|Q::zero())}
fn sub(a:&Triple,b:&Triple)->Triple{std::array::from_fn(|i|&a[i]-&b[i])}
pub struct PositiveTotals { constant:[Q;6],groups:Vec<(Vec<Q>,Vec<[Q;6]>)> }
impl PositiveTotals {
    pub fn new(rows:Vec<(Q,Q,Q,Q,Q)>)->Self{
        let mut constant=zeros();let mut groups:[BTreeMap<Q,[Q;6]>;2]=std::array::from_fn(|_|BTreeMap::new());
        for (a,b,count,price,missing) in rows {
            // Retain future positive crossings too: a fixed source index can
            // serve a capacity above its seed. Annual factors remain >= 0.
            if a<=Q::zero()&&b<=Q::zero(){continue;}
            let terms=[&a*&count,&b*&count,&a*&price,&b*&price,&a*&missing,&b*&missing];
            if b.is_zero(){for i in 0..6{constant[i]+=&terms[i];}continue;}
            let target=&mut groups[if b>Q::zero(){0}else{1}];let row=target.entry(-&a/&b).or_insert_with(zeros);
            for i in 0..6{row[i]+=&terms[i];}
        }
        let groups=groups.into_iter().map(|g|{
            let mut keys=vec![];let mut prefix=vec![zeros::<6>()];
            for (k,terms) in g {keys.push(k);prefix.push(std::array::from_fn(|i|&prefix.last().unwrap()[i]+&terms[i]));}
            (keys,prefix)
        }).collect();Self{constant,groups}
    }
    pub fn at(&self,factor:&Q)->Triple{
        let mut terms=self.constant.clone();
        for (sign,(keys,prefix)) in self.groups.iter().enumerate(){
            let index=keys.partition_point(|q|q<factor);
            let values=if sign==0{prefix[index].clone()}else{std::array::from_fn(|i|&prefix.last().unwrap()[i]-&prefix[index][i])};
            for i in 0..6{terms[i]+=&values[i];}
        }
        std::array::from_fn(|i|&terms[2*i]+&terms[2*i+1]*factor)
    }
}

struct Basis { load:Triple,generation:Triple,curves:[PositiveTotals;4] }
#[derive(Clone)]
pub struct Month {pub name:String,pub flows:BTreeMap<(usize,usize),Q>,pub weights:BTreeMap<(usize,usize),[Q;2]>,pub metrics:[Q;13],pub generation:[Q;3]}
impl Month {
    fn empty(name:String)->Self{Self{name,flows:BTreeMap::new(),weights:BTreeMap::new(),metrics:zeros(),generation:zeros()}}
    fn weighted_flow(&mut self,key:(usize,usize),values:Triple){
        if !values[0].is_zero(){self.flows.insert(key,values[0].clone());self.weights.insert(key,[values[1].clone(),values[2].clone()]);}
    }
    pub(crate) fn add_flow(&mut self,key:(usize,usize),q:&Q,price:Option<&Q>){
        if q.is_zero(){return;}
        let total=self.flows.entry(key).or_default();*total+=q;
        if total.is_zero(){self.flows.remove(&key);}
        let row=self.weights.entry(key).or_insert_with(zeros);
        if let Some(price)=price{row[0]+=q*price;}else{row[1]+=q;}
    }
    pub fn validate(&self)->Answer<()>{
        if self.flows.values().chain(self.metrics.iter()).any(|q|q<&Q::zero()){return Err("COUPLED_ANNUAL_ENERGY_BALANCE_INVALID".into());}
        if self.weights.values().any(|r|r[1]<Q::zero()){return Err("COUPLED_ANNUAL_PRICE_BALANCE_INVALID".into());}Ok(())
    }
}
pub struct Year {pub year:usize,pub months:Vec<Month>,pub storage:Option<Value>}
pub fn partition_typed_sources<'a>(years:&mut[Year],rows:impl Iterator<Item=&'a crate::annual_finite::NumericRemainder>,axis:&[String],flag:&AtomicBool)->Answer<()>{
 partition_typed_sources_options(years,rows,axis,flag,false)
}
pub fn partition_typed_sources_options<'a>(years:&mut[Year],rows:impl Iterator<Item=&'a crate::annual_finite::NumericRemainder>,axis:&[String],flag:&AtomicBool,indexed:bool)->Answer<()>{
 use std::collections::BTreeSet;let mut seen=BTreeSet::new();let mut source_totals:BTreeMap<(usize,usize),[Q;3]>=BTreeMap::new();
 let mut year_index=BTreeMap::new();let month_indexes=if indexed{years.iter().enumerate().map(|(i,y)|{year_index.entry(y.year).or_insert(i);let mut names=BTreeMap::new();for(j,m)in y.months.iter().enumerate(){names.entry(m.name.clone()).or_insert(j);}names}).collect::<Vec<_>>()}else{vec![]};
 for r in rows{
  check_cancel(flag)?;if r.year<=1||r.hour>=axis.len()||!matches!(r.sink,3|4)||!seen.insert((r.year,r.hour,r.sink)){return Err("V4_SOURCE_ROLE_OR_DUPLICATE_INVALID".into());}
  let original=axis[r.hour].get(..7).ok_or("V4_AXIS_INVALID")?;let (y,m)=original.split_once('-').ok_or("V4_MONTH_INVALID")?;
  if r.month!=format!("{:04}-{m}",y.parse::<usize>().map_err(|_|"V4_MONTH_INVALID")?+r.year-1){return Err("V4_MONTH_IDENTITY_INVALID".into());}
  if r.work<integer(0)||r.work>r.raw||r.energy<=integer(0){return Err("V4_SOURCE_TAIL_INVALID".into());}
  let totals=source_totals.entry((r.year,r.hour)).or_insert_with(||[r.raw.clone(),r.work.clone(),integer(0)]);
  if totals[0]!=r.raw||totals[1]!=r.work{return Err("V4_SOURCE_TAIL_IDENTITY_INVALID".into());}totals[2]=crate::exact::checked_add(&totals[2],&r.energy)?;
  let month=if indexed{let yi=*year_index.get(&r.year).ok_or("V4_YEAR_INVALID")?;let mi=*month_indexes[yi].get(&r.month).ok_or("V4_MONTH_MISSING")?;&mut years[yi].months[mi]}else{let year=years.iter_mut().find(|y|y.year==r.year).ok_or("V4_YEAR_INVALID")?;year.months.iter_mut().find(|m|m.name==r.month).ok_or("V4_MONTH_MISSING")?};
  let key=(1,r.sink);let before=month.flows.get(&key).ok_or("V4_PROVEN_TAIL_FLOW_MISSING")?;
  let remaining=crate::exact::checked_add(before,&(-&r.energy))?;if remaining<integer(0){return Err("V4_TAIL_EXCEEDS_FLOW".into());}
  if remaining.is_zero(){month.flows.remove(&key);}else{
   month.flows.insert(key,remaining);let weights=month.weights.get_mut(&key).ok_or("V4_PROVEN_TAIL_FLOW_MISSING")?;
   if weights[1].is_zero(){let value=r.value.as_ref().ok_or("V4_KNOWN_PRICE_CONFLICT")?;weights[0]=crate::exact::checked_add(&weights[0],&(-value))?;}
  }
  let metric=if r.sink==3{7}else{11};month.metrics[metric]=crate::exact::checked_add(&month.metrics[metric],&(-&r.energy))?;
  if month.metrics[metric]<integer(0){return Err("V4_TAIL_EXCEEDS_METRIC".into());}
 }
 if source_totals.values().any(|t|&t[0]-&t[1]!=t[2]){return Err("V4_SOURCE_TAIL_BALANCE_INVALID".into());}
 check_cancel(flag)
}

/// Serialization is a read boundary; dispatch and independent validation have
/// already completed on the immutable typed facts. The existing format stays.
pub fn financial_input_typed(years:&[Year],rows:&[crate::annual_finite::YearFacts],flag:&AtomicBool)->Answer<Value>{
 if years.len()!=rows.len(){return Err("V5_YEARS_INVALID".into());}let mut output=Vec::with_capacity(years.len());
 for (year,row) in years.iter().zip(rows){
  check_cancel(flag)?;if year.year!=row.year{return Err("V5_YEARS_INVALID".into());}let mut months=vec![];
  for m in &year.months{
   m.validate()?;let totals=m.metrics.iter().enumerate().map(|(i,q)|(if i==12{"dieselFuelLiters"}else{bus::HOUR_KEYS[i]}.to_owned(),wire::public_q(q))).collect::<serde_json::Map<_,_>>();
   let mut keys=m.flows.keys().copied().collect::<Vec<_>>();keys.sort_by_key(|&(s,t)|(bus::SOURCES[s],bus::SINKS[t]));
   let flows=keys.into_iter().map(|key|json!({"source":bus::SOURCES[key.0],"sink":bus::SINKS[key.1],"energyKwhExact":wire::public_q(&m.flows[&key]),"purchaseValueCnyExact":if m.weights[&key][1].is_zero(){wire::public_q(&m.weights[&key][0])}else{Value::Null}})).collect::<Vec<_>>();
   months.push(crate::object([("month",m.name.clone().into()),("totals",Value::Object(totals)),("generationKwh",json!({"WIND":wire::public_q(&m.generation[0]),"PV":wire::public_q(&m.generation[1]),"DIESEL":wire::public_q(&m.generation[2])})),("flows",Value::Array(flows))]));
  }
  let mut storage=serde_json::Map::new();for (name,q) in crate::annual_finite::LIFE_FIELDS.iter().zip(&row.values){storage.insert(format!("{name}Exact"),wire::public_q(q));}
  storage.insert("initialInventoryDischargeKwhExact".into(),wire::public_q(&row.initial_inventory));
  for (name,q) in [("replacedAtStart",row.replaced),("replacementNextYear",row.replacement_next),("sourceLimited",row.source_limited)]{storage.insert(name.into(),q.into());}
  output.push(crate::object([("year",year.year.into()),("months",Value::Array(months)),("storage",Value::Object(storage))]));
 }
 let mut remainders=vec![];for row in rows{if let Some(tails)=&row.remainders{for r in tails{check_cancel(flag)?;remainders.push(r.to_value(true));}}}
 Ok(crate::object([("years",Value::Array(output)),("numericRemainders",Value::Array(remainders))]))
}
/// V5 private annual input for the EXISTING financial adapter. No hourly DTO
/// or admitted V1 result is fabricated. Complete facts remain in the owner.
pub fn financial_input(years:&[Year],rows:&[Value],axis:&[String],flag:&AtomicBool)->Answer<Value>{
 let mut output=vec![];
 for year in years{
  check_cancel(flag)?;let mut months=vec![];
  for m in &year.months{
   m.validate()?;let totals=m.metrics.iter().enumerate().map(|(i,q)|(if i==12{"dieselFuelLiters"}else{bus::HOUR_KEYS[i]}.to_owned(),wire::public_q(q))).collect::<serde_json::Map<_,_>>();
   let mut flows=m.flows.iter().map(|(&(s,t),q)|json!({"source":bus::SOURCES[s],"sink":bus::SINKS[t],"energyKwhExact":wire::public_q(q),"purchaseValueCnyExact":if m.weights[&(s,t)][1].is_zero(){wire::public_q(&m.weights[&(s,t)][0])}else{Value::Null}})).collect::<Vec<_>>();
   flows.sort_by_key(|v|(v["source"].as_str().unwrap().to_owned(),v["sink"].as_str().unwrap().to_owned()));
   months.push(json!({"year":year.year,"month":m.name,"totals":totals,"generationKwh":{"WIND":wire::public_q(&m.generation[0]),"PV":wire::public_q(&m.generation[1]),"DIESEL":wire::public_q(&m.generation[2])},"flows":flows}));
  }
  output.push(json!({"year":year.year,"months":months,"storage":Value::Null}));
 }
 let remainders=rows.iter().filter_map(|r|r["certificate"]["sourceNumericRemainders"].as_array()).flatten().cloned().collect::<Vec<_>>();
 let partition=partition_numeric_sources(&json!({"months":output.iter_mut().flat_map(|y|y["months"].as_array_mut().unwrap().drain(..)).collect::<Vec<_>>(),"remainders":remainders,"baseMonths":axis.iter().map(|s|&s[..7]).collect::<Vec<_>>()}),flag)?;
 for (year,row) in output.iter_mut().zip(rows){
  year["months"]=Value::Array(partition["months"].as_array().unwrap().iter().filter(|m|m["year"]==year["year"]).map(|m|{let mut m=m.clone();m.as_object_mut().unwrap().remove("year");m}).collect());
  let mut storage=serde_json::Map::new();for key in ["startSoh","endSoh","energyFactor","cycles","cumulativeCycles","initialInventoryDischargeKwh"]{storage.insert(format!("{key}Exact"),wire::public_q(&wire::field(row,key)?));}
  for key in ["replacedAtStart","replacementNextYear","sourceLimited"]{storage.insert(key.into(),row[key].clone());}year["storage"]=Value::Object(storage);
 }
 Ok(crate::object([("years",Value::Array(output)),("numericRemainders",partition["numericRemainders"].clone())]))
}
pub struct Projector {pub atoms:Vec<Value>,pub index:Vec<usize>,pub axis:Vec<String>,pub prices:Vec<Option<Q>>,pub source:Option<usize>,
    month_names:Vec<String>,month_index:Vec<usize>,basis:Vec<Basis>}
impl Projector {
    /// Metadata and original validation only. Statistical lifetime does not
    /// consume the legacy positive-part annual curve indexes.
    pub(crate) fn prepare_metadata(v:&Value,p:&Prepared,flag:&AtomicBool)->Answer<Self>{Self::prepare_assets_inner(v,p,flag,false)}
    pub(crate) fn has_annual_basis(&self)->bool{!self.basis.is_empty()}

    /// Resident callers already own typed hourly facts. Legacy atom export is
    /// retained on `prepare` for the old ABI and the independent oracle.
    pub fn prepare_resident(v:&Value,p:&Prepared,first:&ResultBus,flag:&AtomicBool)->Answer<Self>{
        if first.hourly.len()!=12{return Err("ABI_FIRST_YEAR_INVALID".into());}
        Self::prepare_assets(v,p,flag)
    }
    pub(crate) fn prepare_assets(v:&Value,p:&Prepared,flag:&AtomicBool)->Answer<Self>{Self::prepare_assets_inner(v,p,flag,true)}
    fn prepare_assets_inner(v:&Value,p:&Prepared,flag:&AtomicBool,build_basis:bool)->Answer<Self>{
        check_cancel(flag)?;
        let axis=v["axis"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_AXIS_INVALID")?.iter().map(|s|s.as_str().map(str::to_owned).ok_or("ABI_AXIS_INVALID".into())).collect::<Answer<Vec<_>>>()?;
        let prices=v["prices"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_PRICES_INVALID")?.iter().map(|q|if q.is_null(){Ok(None)}else{wire::q(q).map(Some)}).collect::<Answer<Vec<_>>>()?;
        v["referencePrices"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_PRICES_INVALID")?;
        let source=if v["pvSelected"]==true{Some(if p.onsite[1]{1}else{0})}else{None};
        if source.is_some_and(|i|!p.onsite[i]){return Err("V2_EXPERIMENT_FULL_EXPORT_PROJECTION_NOT_IMPLEMENTED".into());}
        for key in ["baseMissing","pvMissing"] {
            for i in v[key].as_array().ok_or("ABI_MISSING_INDEX_INVALID")? {
                i.as_u64().filter(|i|*i<bus::N as u64).ok_or("ABI_MISSING_INDEX_INVALID")?;
            }
        }
        struct Input {load:Triple,generation:Triple,rows:[Vec<(Q,Q,Q,Q,Q)>;4]}
        let mut inputs:Vec<Input>=vec![];let mut month_names=vec![];let mut month_index=Vec::with_capacity(bus::N);
        let zero=Q::zero();let one=integer(1);
        for h in 0..bus::N {
            check_cancel(flag)?;let name=axis[h].get(..7).ok_or("ABI_AXIS_INVALID")?;
            let m=if let Some(i)=month_names.iter().position(|s|s==name){i}else{
                month_names.push(name.to_owned());inputs.push(Input{load:zeros(),generation:zeros(),rows:std::array::from_fn(|_|vec![])});inputs.len()-1
            };month_index.push(m);
            let a=&p.base[h];let g=match source{Some(0)=>&p.wind[h],Some(1)=>&p.pv[h],_=>&zero};
            // Keep the old parsed-field numeric limits even though these facts
            // no longer make a JSON/string/parse round trip.
            for value in [a,g,&p.imports[h],&p.exports[h]]{crate::exact::checked(value)?;}
            if !build_basis{continue;}
            let (price,absent)=if let Some(price)=&prices[h]{(price.clone(),zero.clone())}else{(zero.clone(),one.clone())};
            let weights=[one.clone(),price.clone(),absent.clone()];let input=&mut inputs[m];
            for i in 0..3{input.load[i]+=a*&weights[i];input.generation[i]+=g*&weights[i];}
            for (i,(a,b)) in [(a.clone(),-g),(a-&p.imports[h],-g),(-a,g.clone()),(-a-&p.exports[h],g.clone())].into_iter().enumerate(){
                input.rows[i].push((a,b,one.clone(),price.clone(),absent.clone()));
            }
        }
        let mut basis=vec![];
        if build_basis{for input in inputs{check_cancel(flag)?;basis.push(Basis{load:input.load,generation:input.generation,curves:input.rows.map(PositiveTotals::new)});}}
        Ok(Self{atoms:vec![],index:vec![],axis,prices,source,month_names,month_index,basis})
    }
    pub fn prepare(v:&Value,p:&Prepared,first:&ResultBus,flag:&AtomicBool)->Answer<Self>{
        let axis=v["axis"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_AXIS_INVALID")?.iter().map(|s|s.as_str().map(str::to_owned).ok_or("ABI_AXIS_INVALID".into())).collect::<Answer<Vec<_>>>()?;
        let prices=v["prices"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_PRICES_INVALID")?.iter().map(|q|if q.is_null(){Ok(None)}else{Ok(Some(wire::q(q)?))}).collect::<Answer<Vec<_>>>()?;
        let reference=v["referencePrices"].as_array().filter(|a|a.len()==bus::N).ok_or("ABI_PRICES_INVALID")?;
        let source=if v["pvSelected"]==true{Some(if p.onsite[1]{1}else{0})}else{None};
        if source.is_some_and(|i|!p.onsite[i]){return Err("V2_EXPERIMENT_FULL_EXPORT_PROJECTION_NOT_IMPLEMENTED".into());}
        let missing=|key:&str|->Answer<Vec<bool>>{
            let mut m=vec![false;bus::N];for i in v[key].as_array().ok_or("ABI_MISSING_INDEX_INVALID")?{let i=i.as_u64().filter(|i|*i<bus::N as u64).ok_or("ABI_MISSING_INDEX_INVALID")? as usize;m[i]=true;}Ok(m)
        };
        let base_missing=missing("baseMissing")?;let pv_missing=missing("pvMissing")?;
        let mut atoms:Vec<Value>=vec![];let mut keys:BTreeMap<String,usize>=BTreeMap::new();let mut index=vec![];
        let mut month_names=vec![];let mut month_index=vec![];
        for h in 0..bus::N{
            check_cancel(flag)?;
            let stamp=axis[h].get(..7).ok_or("ABI_AXIS_INVALID")?;
            let m=if let Some(i)=month_names.iter().position(|s|s==stamp){i}else{month_names.push(stamp.to_owned());month_names.len()-1};month_index.push(m);
            let atom=json!({"month":stamp,"windKwh":out(&p.wind[h]),"pvKwh":out(&p.pv[h]),"baseLoadKwh":out(&p.base[h]),
                "chargingInputKwh":out(&Q::zero()),"chargingDeliveredKwh":out(&Q::zero()),"chargingRequestedKwh":out(&Q::zero()),"chargingUnmetKwh":out(&Q::zero()),
                "dieselBaseKwh":out(&Q::zero()),"dieselChargingKwh":out(&Q::zero()),"dieselCurtailedKwh":out(&Q::zero()),"dieselGenerationKwh":out(&Q::zero()),"dieselFuelLiters":out(&Q::zero()),
                "importLimitKw":out(&p.imports[h]),"exportLimitKw":out(&p.exports[h]),"storageReferencePrice":reference[h],
                "baseLoadMissing":base_missing[h],"windMissing":source==Some(0)&&pv_missing[h],"pvMissing":source==Some(1)&&pv_missing[h]});
            let key=atom.to_string();let a=if let Some(a)=keys.get(&key){*a}else{let a=atoms.len();keys.insert(key,a);let mut atom=atom;atom["count"]=json!(0);atom["indexes"]=json!([]);atoms.push(atom);a};
            let row=&mut atoms[a];let count=row["count"].as_u64().unwrap();row["count"]=json!(count+1);row["indexes"].as_array_mut().unwrap().push(json!(h));index.push(a);
        }
        let mut basis=vec![];
        for name in &month_names{
            let mut load=zeros::<3>();let mut generation=zeros::<3>();let mut rows:[Vec<(Q,Q,Q,Q,Q)>;4]=std::array::from_fn(|_|vec![]);
            for atom in &atoms{
                if atom["month"]!=*name{continue;}
                let a=wire::field(atom,"baseLoadKwh")?;let g=if source.is_some(){wire::field(atom,"pvKwh")?}else{Q::zero()};let import=wire::field(atom,"importLimitKw")?;let export=wire::field(atom,"exportLimitKw")?;
                let count=integer(atom["count"].as_i64().unwrap());let mut price=Q::zero();let mut absent=Q::zero();
                for h in atom["indexes"].as_array().unwrap(){let h=h.as_u64().unwrap() as usize;if let Some(q)=&prices[h]{price+=q;}else{absent+=integer(1);}}
                let weights=[count.clone(),price.clone(),absent.clone()];for i in 0..3{load[i]+=&a*&weights[i];generation[i]+=&g*&weights[i];}
                let coefficients=[(a.clone(),-&g),(&a-import,-&g),(-&a,g.clone()),(-&a-export,g.clone())];
                for (i,(a,b)) in coefficients.into_iter().enumerate(){rows[i].push((a,b,count.clone(),price.clone(),absent.clone()));}
            }
            basis.push(Basis{load,generation,curves:rows.map(PositiveTotals::new)});
        }
        // The full first-year ledger remains in `first`; no new numerical run.
        if first.hourly.len()!=12{return Err("ABI_FIRST_YEAR_INVALID".into());}
        Ok(Self{atoms,index,axis,prices,source,month_names,month_index,basis})
    }
    fn month_name(&self,m:usize,year:usize)->Answer<String>{
        let name=&self.month_names[m];let y=name[..4].parse::<usize>().map_err(|_|"COUPLED_PERIOD_INVALID")?+year-1;
        Ok(format!("{y:04}{}",&name[4..]))
    }
    pub fn first_year(&self,p:&Prepared,first:&ResultBus)->Answer<Vec<Month>>{self.first_year_options(p,first,false,false,&AtomicBool::new(false)).map(|v|v.0)}
    pub fn first_year_options(&self,p:&Prepared,first:&ResultBus,aggregate:bool,diagnostics:bool,flag:&AtomicBool)->Answer<(Vec<Month>,Value)>{
        let begin=std::time::Instant::now();let months=(0..self.month_names.len()).map(|i|Ok(Month::empty(self.month_name(i,1)?))).collect::<Answer<Vec<_>>>()?;
        let mut sums=crate::projection_sum::Months::new(months,aggregate);
        for h in 0..bus::N{
            if h%64==0{check_cancel(flag)?;}let m=self.month_index[h];sums.generation(m,0,&p.wind[h]);sums.generation(m,1,&p.pv[h]);
            for (i,key) in bus::HOUR_KEYS.iter().enumerate(){sums.metric(m,i,&first.hourly[*key][h]);}
        }
        let metrics_ns=if diagnostics{begin.elapsed().as_nanos()}else{0};let mark=std::time::Instant::now();
        for(pair,values)in &first.ledger.flows{for(h,q)in values.iter().enumerate(){if h%64==0{check_cancel(flag)?;}sums.flow(self.month_index[h],*pair,q,self.prices[h].as_ref());}}
        let flows_ns=if diagnostics{mark.elapsed().as_nanos()}else{0};let mark=std::time::Instant::now();let(months,stats)=sums.finish(flag)?;
        Ok((months,json!({"kind":"FIRST","aggregate":aggregate,"diagnostics":diagnostics,"metricsNanos":metrics_ns.to_string(),"flowsNanos":flows_ns.to_string(),"finishNanos":if diagnostics{mark.elapsed().as_nanos().to_string()}else{"0".into()},"sums":stats.value()})))
    }
    fn base_months(&self,year:usize,factor:&Q)->Answer<Vec<Month>>{
        if self.basis.len()!=self.month_names.len(){return Err("V5_PROJECTION_BASIS_NOT_PREPARED".into());}
        let mut months=vec![];
        for (i,basis) in self.basis.iter().enumerate(){
            let mut m=Month::empty(self.month_name(i,year)?);let [need,unserved,surplus,curtail]=std::array::from_fn::<_,4,_>(|j|basis.curves[j].at(factor));
            let direct=sub(&basis.load,&need);let grid=sub(&need,&unserved);let export=sub(&surplus,&curtail);
            m.weighted_flow((4,0),grid.clone());
            if let Some(s)=self.source{m.weighted_flow((s,0),direct);m.weighted_flow((s,3),export.clone());m.weighted_flow((s,4),curtail.clone());m.generation[s]=&basis.generation[0]*factor;}
            m.metrics[0]=basis.load[0].clone();m.metrics[1]=&basis.load[0]-&unserved[0];m.metrics[2]=unserved[0].clone();m.metrics[6]=grid[0].clone();m.metrics[7]=export[0].clone();m.metrics[11]=curtail[0].clone();
            months.push(m);
        }
        Ok(months)
    }
    pub fn later_year(&self,p:&Prepared,year:usize,factor:&Q,charges:&BTreeMap<usize,[Q;3]>,deliveries:&BTreeMap<usize,[Q;3]>,flag:&AtomicBool)->Answer<Vec<Month>>{
        self.later_year_scaled(p,year,factor,&integer(1),charges,deliveries,flag)
    }
    pub fn later_year_scaled(&self,p:&Prepared,year:usize,factor:&Q,capacity_scale:&Q,charges:&BTreeMap<usize,[Q;3]>,deliveries:&BTreeMap<usize,[Q;3]>,flag:&AtomicBool)->Answer<Vec<Month>>{
        self.later_year_options(p,year,factor,capacity_scale,charges,deliveries,flag,false,false).map(|v|v.0)
    }
    pub fn later_year_options(&self,p:&Prepared,year:usize,factor:&Q,capacity_scale:&Q,charges:&BTreeMap<usize,[Q;3]>,deliveries:&BTreeMap<usize,[Q;3]>,flag:&AtomicBool,aggregate:bool,diagnostics:bool)->Answer<(Vec<Month>,Value)>{
        let begin=std::time::Instant::now();
        if capacity_scale<=&integer(0){return Err("V6_PROJECTION_SCALE_INVALID".into());}
        let months=self.base_months(year,&(factor*capacity_scale))?;let mut months=crate::projection_sum::Months::new(months,aggregate);let base_ns=if diagnostics{begin.elapsed().as_nanos()}else{0};let mark=std::time::Instant::now();let mut touched=std::collections::BTreeSet::new();touched.extend(charges.keys().copied());touched.extend(deliveries.keys().copied());
        for h in touched{
            check_cancel(flag)?;if h>=bus::N{return Err("COUPLED_HOUR_INVALID".into());}
            let c=charges.get(&h).cloned().unwrap_or_else(zeros);let d=deliveries.get(&h).cloned().unwrap_or_else(zeros);
            if c.iter().chain(d.iter()).any(|q|q<&Q::zero()){return Err("COUPLED_ANNUAL_ENERGY_BALANCE_INVALID".into());}
            if !c[0].is_zero() || !d[1].is_zero(){return Err("COUPLED_ANNUAL_SOURCE_LIMIT_INVALID".into());}
            let generation=if self.source.is_some(){&p.pv[h]*factor}else{Q::zero()};let base_need=(&p.base[h]-&generation).max(Q::zero());let surplus=(generation-&p.base[h]).max(Q::zero());
            let cr=if self.source.is_some(){c[1].clone()}else{Q::zero()};let cg=&c[2];let discharge=&d[0];let de=&d[2];
            if (self.source.is_none() && !c[1].is_zero()) || discharge>&base_need || cr>surplus{return Err("COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID".into());}
            if cg>&p.imports[h] || de>&p.exports[h]{return Err("COUPLED_ANNUAL_SHARED_LIMIT_INVALID".into());}
            let before=p.imports[h].clone().min(base_need.clone());let grid=(&p.imports[h]-cg).min(&base_need-discharge);let imported=&grid+cg;
            if !imported.is_zero() && !de.is_zero(){return Err("COUPLED_ANNUAL_METER_DIRECTION_INVALID".into());}
            let old_export=if before.is_zero(){p.exports[h].clone().min(surplus.clone())}else{Q::zero()};let export=if imported.is_zero(){(&p.exports[h]-de).min(&surplus-&cr)}else{Q::zero()};
            let m=self.month_index[h];let price=self.prices[h].as_ref();
            for (key,q) in [((4,0),&grid-&before),((4,2),cg.clone()),((3,0),discharge.clone()),((3,3),de.clone())]{months.flow(m,key,&q,price);}
            if let Some(s)=self.source{for (key,q) in [((s,2),cr.clone()),((s,3),&export-&old_export),((s,4),&old_export-&cr-&export)]{months.flow(m,key,&q,price);}}
            let served=&grid-&before+discharge;
            for (i,q) in [(1,served.clone()),(2,-served),(6,&imported-&before),(7,&export+de-&old_export),(8,cg+&cr),(9,discharge+de),(11,&old_export-&cr-&export)]{months.metric(m,i,&q);}
        }
        let sparse_ns=if diagnostics{mark.elapsed().as_nanos()}else{0};let mark=std::time::Instant::now();let(months,stats)=months.finish(flag)?;
        Ok((months,json!({"kind":"LATER","aggregate":aggregate,"diagnostics":diagnostics,"baseNanos":base_ns.to_string(),"sparseNanos":sparse_ns.to_string(),"finishNanos":if diagnostics{mark.elapsed().as_nanos().to_string()}else{"0".into()},"sums":stats.value()})))
    }
}


// V1.2: first-year statistics and a small standardized annual calculation.
// No annual source admission, hourly paths or physical feasibility certificate.
#[derive(Clone)]
pub struct StatisticalBand {
 pub label:String,pub hours:Q,pub metrics:[Q;13],pub generation:[Q;3],pub flows:BTreeMap<(usize,usize),Q>,
 pub values:BTreeMap<(usize,usize),Option<Q>>,pub price:Option<Q>,pub cycles:Q,
}
#[derive(Clone)]
pub struct StatisticalMonth {pub name:String,pub bands:Vec<StatisticalBand>}
#[derive(Clone)]
pub struct StatisticalLife {pub first_replacement:Option<usize>,pub initial:Q,pub cycles:Q,pub per_percent:Q,pub cycle_life:Q,pub threshold:Q,pub mode:String,pub initial_delivery:Q}
#[derive(Clone)]
pub struct StatisticalBasis {pub metadata:Value,pub months:Vec<StatisticalMonth>,pub models:[Option<(Q,bool,bool)>;2],pub allocation:String,pub life:Option<StatisticalLife>}
fn statistical_fields(value:&Value,names:&[&str])->Answer<()>{
 if value.as_object().is_none_or(|o|o.len()!=names.len()||names.iter().any(|k|!o.contains_key(*k))){return Err("V12_STATISTICAL_FIELDS_INVALID".into());}Ok(())
}
fn statistical_q(value:&Value)->Answer<Q>{
 if value.get("$q").is_some(){return wire::q(value);}
 statistical_fields(value,&["numerator","denominator"])?;
 crate::exact::parse(value["numerator"].as_str().ok_or("ABI_RATIONAL_INVALID")?,value["denominator"].as_str().ok_or("ABI_RATIONAL_INVALID")?)
}
fn statistical_nonnegative(value:&Value)->Answer<Q>{let q=statistical_q(value)?;wire::nonnegative(&q,"V12_STATISTICAL_NEGATIVE")?;Ok(q)}
fn statistical_round(value:&Q,f:&crate::finite::Finite)->Answer<Q>{let(n,_)=f.quantize(value)?;Ok(f.exact(&n))}
impl StatisticalBand {
 fn from_public(v:&Value)->Answer<Self>{
  statistical_fields(v,&["band","hoursExact","totals","generationKwh","flows","storageCyclesExact","referencePriceCnyPerKwhExact"])?;
  let label=v["band"].as_str().filter(|s|["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY","UNCLASSIFIED","RESIDENTIAL"].contains(s)).ok_or("V12_STATISTICAL_BAND_INVALID")?.to_owned();
  let mut names=bus::HOUR_KEYS.to_vec();names.push("dieselFuelLiters");statistical_fields(&v["totals"],&names)?;
  statistical_fields(&v["generationKwh"],&["WIND","PV","DIESEL"])?;
  let mut metrics=zeros();for (i,key) in names.iter().enumerate(){metrics[i]=statistical_nonnegative(&v["totals"][key])?;}
  let mut generation=zeros();for(i,key)in ["WIND","PV","DIESEL"].iter().enumerate(){generation[i]=statistical_nonnegative(&v["generationKwh"][key])?;}
  let mut flows=BTreeMap::new();let mut values=BTreeMap::new();
  for row in v["flows"].as_array().filter(|a|a.len()<=36).ok_or("V12_STATISTICAL_FLOWS_INVALID")?{
   statistical_fields(row,&["source","sink","energyKwhExact","purchaseValueCnyExact"])?;
   let source=bus::SOURCES.iter().position(|s|Some(*s)==row["source"].as_str()).ok_or("V12_STATISTICAL_ROLE_INVALID")?;
   let sink=bus::SINKS.iter().position(|s|Some(*s)==row["sink"].as_str()).ok_or("V12_STATISTICAL_ROLE_INVALID")?;
   if flows.insert((source,sink),statistical_nonnegative(&row["energyKwhExact"])?).is_some(){return Err("V12_STATISTICAL_DUPLICATE".into());}
   values.insert((source,sink),if row["purchaseValueCnyExact"].is_null(){None}else{Some(statistical_q(&row["purchaseValueCnyExact"])?)});
  }
  Ok(Self{label,hours:statistical_nonnegative(&v["hoursExact"])?,metrics,generation,flows,values,
   price:if v["referencePriceCnyPerKwhExact"].is_null(){None}else{Some(statistical_q(&v["referencePriceCnyPerKwhExact"])?)} ,cycles:statistical_nonnegative(&v["storageCyclesExact"])?})
 }
 fn public_parts(&self)->(Value,Value,Value){
  let totals=self.metrics.iter().enumerate().map(|(i,q)|(if i==12{"dieselFuelLiters"}else{bus::HOUR_KEYS[i]}.to_string(),wire::public_q(q))).collect::<serde_json::Map<_,_>>();
  let generation=json!({"WIND":wire::public_q(&self.generation[0]),"PV":wire::public_q(&self.generation[1]),"DIESEL":wire::public_q(&self.generation[2])});
  let mut keys=self.flows.keys().copied().collect::<Vec<_>>();keys.sort_by_key(|&(s,t)|(bus::SOURCES[s],bus::SINKS[t]));
  let flows=keys.iter().map(|&(s,t)|json!({"source":bus::SOURCES[s],"sink":bus::SINKS[t],"energyKwhExact":wire::public_q(&self.flows[&(s,t)]),"purchaseValueCnyExact":self.values[&(s,t)].as_ref().map(wire::public_q)})).collect::<Vec<_>>();
  (Value::Object(totals),generation,Value::Array(flows))
 }
 pub fn public(&self)->Value{
  let(totals,generation,flows)=self.public_parts();crate::object([("band",self.label.clone().into()),("hoursExact",wire::public_q(&self.hours)),("totals",totals),("generationKwh",generation),("flows",flows),("storageCyclesExact",wire::public_q(&self.cycles)),("referencePriceCnyPerKwhExact",self.price.as_ref().map(wire::public_q).unwrap_or(Value::Null))])
 }
 fn add_flow(&mut self,key:(usize,usize),q:Q){if !q.is_zero(){*self.flows.entry(key).or_default()+=q;}}
 fn total(&self,source:Option<usize>,sink:Option<usize>)->Q{self.flows.iter().filter(|((s,t),_)|source.is_none_or(|x|x==*s)&&sink.is_none_or(|x|x==*t)).map(|(_,q)|q.clone()).sum()}
 fn future(&self,basis:&StatisticalBasis,factors:&[Q;2],storage_factor:&Q,f:&crate::finite::Finite)->Answer<Self>{
  let mut output=Self{label:self.label.clone(),hours:self.hours.clone(),metrics:zeros(),generation:std::array::from_fn(|i|if i<2{&self.generation[i]*&factors[i]}else{self.generation[i].clone()}),flows:BTreeMap::new(),values:BTreeMap::new(),price:self.price.clone(),cycles:statistical_round(&(&self.cycles*storage_factor),f)?};
  for q in &mut output.generation{*q=statistical_round(q,f)?;}
  for(&(s,t),q)in &self.flows{if s==2{output.add_flow((s,t),q.clone());}else if s==3{output.add_flow((s,t),statistical_round(&(q*storage_factor),f)?);}}
  let mut pool:[Q;2]=std::array::from_fn(|i|if basis.models[i].as_ref().is_some_and(|(_,onsite,_)|*onsite){output.generation[i].clone()}else{Q::zero()});
  // Keep the first-year source quota before combining other hours' loads.
  // Only degradation of that source's original surplus can create a grid deficit.
  let charge=statistical_round(&(&self.metrics[8]*storage_factor),f)?;let mut remaining_charge=charge.clone();
  for i in 0..2{
   let target=statistical_round(&(self.flows.get(&(i,2)).cloned().unwrap_or_default()*storage_factor),f)?;
   let surplus:Q=[2,3,4].into_iter().map(|sink|self.flows.get(&(i,sink)).cloned().unwrap_or_default()).sum();
   let available=pool[i].clone().min(statistical_round(&(surplus*&factors[i]),f)?);
   let used=target.min(available).min(remaining_charge.clone());output.add_flow((i,2),used.clone());pool[i]-=&used;remaining_charge-=used;
  }
  output.add_flow((4,2),remaining_charge);
  for(sink,load)in [(0,self.metrics[0].clone()),(1,self.total(None,Some(1)))]{
   // Keep actual direct-source destinations; other hours in this band must
   // not absorb first-year exports or curtailment. Storage replacement can
   // reduce this quota, but cannot increase it above degraded actual supply.
   let remaining=(load-output.total(None,Some(sink))).max(Q::zero());
   let mut direct=[Q::zero(),Q::zero()];
   for i in 0..2{direct[i]=pool[i].clone().min(statistical_round(&(self.flows.get(&(i,sink)).cloned().unwrap_or_default()*&factors[i]),f)?);}
   let used=bus::take(&mut direct,&remaining,&basis.allocation)?;
   for i in 0..2{output.add_flow((i,sink),used[i].clone());pool[i]-=&used[i];}output.add_flow((4,sink),remaining-&used[0]-&used[1]);
  }
  for i in 0..2{let full=if basis.models[i].as_ref().is_some_and(|(_,onsite,_)|!*onsite){output.generation[i].clone()}else{Q::zero()};let sink=if basis.models[i].as_ref().is_some_and(|(_,_,export)|!*export){4}else{3};output.add_flow((i,sink),&pool[i]+&full);}
  output.metrics[0]=self.metrics[0].clone();output.metrics[1]=output.total(None,Some(0));output.metrics[2]=(&output.metrics[0]-&output.metrics[1]).max(Q::zero());
  for i in 3..=5{output.metrics[i]=self.metrics[i].clone();}output.metrics[6]=output.total(Some(4),None);output.metrics[7]=output.total(None,Some(3));
  output.metrics[8]=charge;output.metrics[9]=output.total(Some(3),None);output.metrics[10]=output.generation[2].clone();output.metrics[11]=output.total(None,Some(4));output.metrics[12]=self.metrics[12].clone();
  for(key,q)in &output.flows{output.values.insert(*key,if let Some(p)=&output.price{Some(statistical_round(&(q*p),f)?)}else{None});}Ok(output)
 }
}
impl StatisticalMonth {
 fn public(&self,include_bands:bool)->Value{
  let mut total=StatisticalBand{label:String::new(),hours:Q::zero(),metrics:zeros(),generation:zeros(),flows:BTreeMap::new(),values:BTreeMap::new(),price:None,cycles:Q::zero()};
  for band in &self.bands{
   for i in 0..13{total.metrics[i]+=&band.metrics[i];}for i in 0..3{total.generation[i]+=&band.generation[i];}
   for(key,q)in &band.flows{*total.flows.entry(*key).or_default()+=q;
    let previous=total.values.entry(*key).or_insert_with(||Some(Q::zero()));*previous=match(previous.as_ref(),band.values[key].as_ref()){(Some(a),Some(b))=>Some(a+b),_=>None};}
  }
  let(totals,generation,flows)=total.public_parts();let mut value=json!({"month":self.name,"totals":totals,"generationKwh":generation,"flows":flows});
  if include_bands{value["bands"]=Value::Array(self.bands.iter().map(StatisticalBand::public).collect());}value
 }
}
fn statistical_optional_year(v:&Value,fields:&[&str])->Answer<Option<usize>>{
 let mut names=fields.to_vec();if v.get("firstReplacementYear").is_some(){names.push("firstReplacementYear");}statistical_fields(v,&names)?;
 match v.get("firstReplacementYear"){None=>Ok(None),Some(n)=>n.as_u64().filter(|n|(2..=100).contains(n)).map(|n|Some(n as usize)).ok_or_else(||"COUPLED_STATISTICAL_REPLACEMENT_YEAR_INVALID".into())}
}
impl StatisticalBasis {
 pub fn with_parameters(&self,p:&Value)->Answer<Self>{
  if self.life.is_none(){
   statistical_fields(p,&["annualDegradation"])?;let decay=statistical_nonnegative(&p["annualDegradation"])?;if decay>=integer(1){return Err("COUPLED_RESIDENT_ANNUAL_INVALID".into());}
   let mut next=self.clone();for(i,code)in ["WIND","PV"].iter().enumerate(){if let Some((q,_,_))=next.models[i].as_mut(){*q=decay.clone();next.metadata["models"][*code]["annualDegradation"]=wire::public_q(&decay);}}return Ok(next);
  }
  let first_replacement=statistical_optional_year(p,&["annualDegradation","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"])?;
  let decay=statistical_nonnegative(&p["annualDegradation"])?;let per=statistical_nonnegative(&p["cyclesPerPercent"])?;let cycle=statistical_nonnegative(&p["cycleLife"])?;let threshold=statistical_nonnegative(&p["sohThreshold"])?;
  if decay>=integer(1)||per.is_zero()||cycle.is_zero()||threshold.is_zero()||threshold>integer(1){return Err("COUPLED_RESIDENT_ANNUAL_INVALID".into());}
  let mode=p["replacementMode"].as_str().filter(|s|["SOH_THRESHOLD","CUMULATIVE_EFC"].contains(s)).ok_or("COUPLED_RESIDENT_ANNUAL_INVALID")?.to_owned();
  let mut next=self.clone();for(i,code)in ["WIND","PV"].iter().enumerate(){if let Some((q,_,_))=next.models[i].as_mut(){*q=decay.clone();next.metadata["models"][*code]["annualDegradation"]=wire::public_q(&decay);}}
  if let Some(life)=next.life.as_mut(){life.first_replacement=first_replacement;if let Some(y)=first_replacement{next.metadata["storage"]["firstReplacementYear"]=json!(y);}else{next.metadata["storage"].as_object_mut().unwrap().remove("firstReplacementYear");}life.per_percent=per.clone();life.cycle_life=cycle.clone();life.threshold=threshold.clone();life.mode=mode.clone();for(key,q)in [("cyclesPerPercent",per),("cycleLife",cycle),("sohThreshold",threshold)]{next.metadata["storage"][key]=wire::public_q(&q);}next.metadata["storage"]["replacementMode"]=mode.into();}
  Ok(next)
 }

 pub fn from_public(v:&Value)->Answer<Self>{
  statistical_fields(v,&["methodVersion","classification","sourceAllocation","valuationSourceIdentity","models","modelCodes","months","storage"])?;
  if v["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"{return Err("V12_STATISTICAL_METHOD_INVALID".into());}
  let allocation=v["sourceAllocation"].as_str().filter(|s|["WIND_FIRST","PV_FIRST","BALANCED"].contains(s)).ok_or("COUPLED_SOURCE_INVALID")?.to_owned();
  let mut models:[Option<(Q,bool,bool)>;2]=std::array::from_fn(|_|None);
  for(key,value)in v["models"].as_object().ok_or("V12_STATISTICAL_MODELS_INVALID")?{
   let i=["WIND","PV"].iter().position(|c|c==key).ok_or("V12_STATISTICAL_MODELS_INVALID")?;statistical_fields(value,&["annualDegradation","consumptionMode"])?;
   let decay=statistical_nonnegative(&value["annualDegradation"])?;if decay>=integer(1){return Err("COUPLED_STATISTICAL_DEGRADATION_REQUIRED".into());}
   let onsite=match value["consumptionMode"].as_str(){Some("ONSITE"|"ONSITE_CURTAIL")=>true,Some("FULL_EXPORT")=>false,_=>return Err("V12_STATISTICAL_MODE_INVALID".into())};models[i]=Some((decay,onsite,value["consumptionMode"]!="ONSITE_CURTAIL"));
  }
  let mut months=vec![];
  for month in v["months"].as_array().filter(|a|a.len()==12).ok_or("V12_STATISTICAL_MONTHS_INVALID")?{
   statistical_fields(month,&["month","bands"])?;let name=month["month"].as_str().filter(|s|s.len()==7&&s.as_bytes()[4]==b'-').ok_or("V12_STATISTICAL_MONTH_INVALID")?.to_owned();
   let bands=month["bands"].as_array().filter(|a|!a.is_empty()&&a.len()<=6).ok_or("V12_STATISTICAL_BANDS_INVALID")?.iter().map(StatisticalBand::from_public).collect::<Answer<Vec<_>>>()?;
   months.push(StatisticalMonth{name,bands});
  }
  let life=if v["storage"].is_null(){None}else{
   let s=&v["storage"];let first_replacement=statistical_optional_year(s,&["initialSoh","firstCycles","firstChargeKwh","firstDischargeKwh","initialInventoryDischargeKwh","repeatChargeBySourceKwh","repeatDischargeKwh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"])?;
   let life=StatisticalLife{first_replacement,initial:statistical_nonnegative(&s["initialSoh"])?,cycles:statistical_nonnegative(&s["firstCycles"])?,per_percent:statistical_nonnegative(&s["cyclesPerPercent"])?,cycle_life:statistical_nonnegative(&s["cycleLife"])?,threshold:statistical_nonnegative(&s["sohThreshold"])?,mode:s["replacementMode"].as_str().ok_or("V12_STATISTICAL_LIFECYCLE_INVALID")?.to_string(),initial_delivery:statistical_nonnegative(&s["initialInventoryDischargeKwh"])?};
   if life.initial<=Q::zero()||life.initial>integer(1)||life.per_percent<=Q::zero()||life.cycle_life<=Q::zero()||life.threshold<=Q::zero()||life.threshold>integer(1)||!["SOH_THRESHOLD","CUMULATIVE_EFC"].contains(&life.mode.as_str()){return Err("V12_STATISTICAL_LIFECYCLE_INVALID".into());}Some(life)
  };
  let mut metadata=v.clone();metadata.as_object_mut().unwrap().remove("months");Ok(Self{metadata,months,models,allocation,life})
 }
 pub fn public(&self)->Value{let mut v=self.metadata.clone();v["months"]=Value::Array(self.months.iter().map(|m|crate::object([("month",m.name.clone().into()),("bands",Value::Array(m.bands.iter().map(StatisticalBand::public).collect()))])).collect());v}
 pub fn project(&self,years:usize,places:u32,flag:&AtomicBool,include_bands:bool)->Answer<Value>{
  Ok(self.project_typed_observed(years,places,flag,&|_|{})?.public(self,include_bands))
 }
 pub fn project_typed_observed(&self,years:usize,places:u32,flag:&AtomicBool,observe:&dyn Fn(usize))->Answer<StatisticalProjection>{
  if !(1..=100).contains(&years)||self.life.as_ref().and_then(|s|s.first_replacement).is_some_and(|y|y>years){return Err("COUPLED_PERIOD_INVALID".into());}let f=crate::finite::Finite::new(places)?;
  let first_cycles=if let Some(life)=&self.life{statistical_round(&life.cycles,&f)?}else{Q::zero()};
  let mut start=self.life.as_ref().map_or(Q::zero(),|s|s.initial.clone());let mut cumulative=Q::zero();let mut replace=false;let mut factors=[integer(1),integer(1)];let mut rows=vec![];
  for year in 1..=years{
   check_cancel(flag)?;observe(year);check_cancel(flag)?;
   if year>1{for i in 0..2{if let Some((decay,_,_))=&self.models[i]{factors[i]=statistical_round(&if i==0{(integer(1)-integer((year-1)as i64)*decay).max(Q::zero())}else{&factors[i]*&(integer(1)-decay)},&f)?;}}}
   let mut factor=Q::zero();let mut storage=Value::Null;
   if let Some(life)=&self.life{
    let replaced=life.first_replacement.map_or(replace,|chosen|year==chosen||year>chosen&&replace);if replaced{start=integer(1);cumulative=Q::zero();}factor=if year==1{integer(1)}else{start.clone()};
    let cycles=if year==1{first_cycles.clone()}else{statistical_round(&(&first_cycles*&factor),&f)?};
    let loss=statistical_round(&(&cycles/(&life.per_percent*integer(100))),&f)?;let end=statistical_round(&(&start-loss),&f)?.max(Q::zero());cumulative=statistical_round(&(&cumulative+&cycles),&f)?;
    let reached=if life.mode=="SOH_THRESHOLD"{end<=life.threshold}else{cumulative>=life.cycle_life};
    storage=json!({"startSohExact":wire::public_q(&start),"endSohExact":wire::public_q(&end),"energyFactorExact":wire::public_q(&factor),"cyclesExact":wire::public_q(&cycles),"cumulativeCyclesExact":wire::public_q(&cumulative),"initialInventoryDischargeKwhExact":wire::public_q(&if year==1{life.initial_delivery.clone()}else{Q::zero()}),"replacedAtStart":replaced,"replacementNextYear":life.first_replacement.filter(|chosen|year<*chosen).map_or(reached,|chosen|year+1==chosen)});start=end;replace=reached&&year<years;
   }
   let mut months=vec![];
   for month in &self.months{
    check_cancel(flag)?;let original_year=month.name[..4].parse::<usize>().map_err(|_|"V12_STATISTICAL_MONTH_INVALID")?;
    let bands=if year==1{month.bands.clone()}else{month.bands.iter().map(|b|b.future(self,&factors,&factor,&f)).collect::<Answer<Vec<_>>>()?};
    months.push(StatisticalMonth{name:format!("{:04}{}",original_year+year-1,&month.name[4..]),bands});
   }
   rows.push(StatisticalYear{year,months,storage});
  }
  check_cancel(flag)?;Ok(StatisticalProjection{years:rows})
 }
}
pub struct StatisticalYear{pub year:usize,pub months:Vec<StatisticalMonth>,pub storage:Value}
pub struct StatisticalProjection{pub years:Vec<StatisticalYear>}
impl StatisticalProjection{
 /// Financial transport: preserve the complete first-year bands used by cards.
 /// Later years retain exact flows/totals and the existing charging fallback;
 /// their full band detail remains available through public_years(true).
 pub fn financial_years(&self,charging:bool)->Answer<Value>{
  let delivered=if charging{Some(bus::HOUR_KEYS.iter().position(|key|*key=="chargingDeliveredKwh").ok_or("COUPLED_CHARGING_BILLING_INVALID")?)}else{None};
  Ok(Value::Array(self.years.iter().map(|y|crate::object([("year",json!(y.year)),("basis",json!(if y.year==1{"FIRST_YEAR_ACTUAL"}else{"FIRST_YEAR_BAND_STATISTICS"})),("months",Value::Array(y.months.iter().map(|m|{
   let mut value=m.public(y.year==1);if y.year>1{if let Some(index)=delivered{if !m.bands.is_empty(){value["billingDeliveredKwhByBand"]=Value::Object(m.bands.iter().map(|band|(band.label.clone(),wire::public_q(&band.metrics[index]))).collect());}}}value
  }).collect())),("storage",y.storage.clone())])).collect()))
 }
 pub fn public_years(&self,include_bands:bool)->Value{
  Value::Array(self.years.iter().map(|y|crate::object([("year",json!(y.year)),("basis",json!(if y.year==1{"FIRST_YEAR_ACTUAL"}else{"FIRST_YEAR_BAND_STATISTICS"})),("months",Value::Array(y.months.iter().map(|m|m.public(include_bands)).collect())),("storage",y.storage.clone())])).collect())
 }
 pub fn public(&self,basis:&StatisticalBasis,include_bands:bool)->Value{
  self.public_with_years(basis,include_bands,self.public_years(include_bands))
 }
 pub fn public_with_years(&self,basis:&StatisticalBasis,include_bands:bool,years:Value)->Value{
  let mut value=crate::object([("operatingYears",json!(self.years.len())),("methodVersion",json!("FIRST_YEAR_BAND_STATISTICS_V1")),("years",years)]);if include_bands{value["firstYearStatistics"]=basis.public();}value
 }
}


pub fn statistical_project(payload:&Value,places:u32,flag:&AtomicBool)->Answer<Value>{
 statistical_fields(payload,&["basis","operatingYears"])?;let years=payload["operatingYears"].as_u64().ok_or("COUPLED_PERIOD_INVALID")? as usize;
 check_cancel(flag)?;StatisticalBasis::from_public(&payload["basis"])?.project(years,places,flag,true)
}


/// Immutable adopted calendar/classification/prices. Prepared once per source
/// epoch; capacity edits aggregate only the newly qualified first-year facts.
#[derive(Clone)]
pub struct StatisticalPlan{
 metadata:Value,templates:Vec<StatisticalMonth>,month_index:Vec<usize>,assignments:Vec<Vec<(usize,Q)>>,prices:Vec<Option<Q>>,models:[Option<(Q,bool,bool)>;2],allocation:String,life:Option<StatisticalLife>,billing:Option<BillingPlan>,
}
#[derive(Clone)]
struct BillingPlan{classification:Value,labels:Vec<String>,assignments:Vec<Vec<(usize,Q)>>}
fn statistical_calendar(classification:&Value,projection:&Value,flag:&AtomicBool)->Answer<(Value,Vec<StatisticalMonth>,Vec<usize>,Vec<Vec<(usize,Q)>>,Vec<Option<Q>>)>{
  let axis=projection["axis"].as_array().filter(|a|a.len()==bus::N).ok_or("V12_STATISTICAL_AXIS_INVALID")?;
  let prices=projection["prices"].as_array().filter(|a|a.len()==bus::N).ok_or("V12_STATISTICAL_PRICE_INVALID")?.iter().map(|v|if v.is_null(){Ok(None)}else{statistical_q(v).map(Some)}).collect::<Answer<Vec<_>>>()?;
  let (mode,refs,counts)=if classification.is_null(){("UNCLASSIFIED",json!([]),None)}else{
   let c=&classification;statistical_fields(c,&["mode","minuteCounts","sourceReferences"])?;
   let mode=c["mode"].as_str().filter(|s|["TOU","SPOT"].contains(s)).ok_or("V12_STATISTICAL_CLASSIFICATION_INVALID")?;
   let refs=c["sourceReferences"].as_array().filter(|r|!r.is_empty()).ok_or("V12_STATISTICAL_CLASSIFICATION_INVALID")?;
   for row in refs{statistical_fields(row,&["countryCode","releaseId"])?;if row["countryCode"].as_str().is_none()||row["releaseId"].as_str().is_none(){return Err("V12_STATISTICAL_CLASSIFICATION_INVALID".into());}}
   let counts=c["minuteCounts"].as_array().filter(|a|a.len()==bus::N).ok_or("V12_STATISTICAL_CLASSIFICATION_INVALID")?;
   (mode,c["sourceReferences"].clone(),Some(counts))
  };
  let mut parsed=vec![];let mut missing=false;
  if let Some(counts)=counts{for row in counts{check_cancel(flag)?;let row=row.as_array().filter(|a|a.len()==5).ok_or("V12_STATISTICAL_CLASSIFICATION_INVALID")?;let mut out=[0usize;5];for(i,n)in row.iter().enumerate(){out[i]=n.as_u64().filter(|n|*n<=60).ok_or("V12_STATISTICAL_CLASSIFICATION_INVALID")? as usize;}let sum=out.iter().sum::<usize>();if sum>60{return Err("V12_STATISTICAL_CLASSIFICATION_INVALID".into());}missing|=sum<60;parsed.push(out);}}
  let labels=if counts.is_some(){let mut v=vec!["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY"];if missing{v.push("UNCLASSIFIED");}v}else{vec!["UNCLASSIFIED"]};
  let mut names=vec![];let mut name_index=BTreeMap::new();let mut month_index=vec![];
  for stamp in axis{let stamp=stamp.as_str().filter(|s|s.len()>=7).ok_or("V12_STATISTICAL_AXIS_INVALID")?;let name=&stamp[..7];let index=*name_index.entry(name.to_owned()).or_insert_with(||{names.push(name.to_owned());names.len()-1});month_index.push(index);}
  if names.len()!=12{return Err("V12_STATISTICAL_AXIS_INVALID".into());}
  let mut templates=names.into_iter().map(|name|StatisticalMonth{name,bands:labels.iter().map(|label|StatisticalBand{label:(*label).to_owned(),hours:Q::zero(),metrics:zeros(),generation:zeros(),flows:BTreeMap::new(),values:BTreeMap::new(),price:Some(Q::zero()),cycles:Q::zero()}).collect()}).collect::<Vec<_>>();
  let mut price_sums=vec![vec![Q::zero();labels.len()];12];let mut unknown=vec![vec![false;labels.len()];12];let mut assignments=vec![];
  for h in 0..bus::N{
   check_cancel(flag)?;let row=if counts.is_some(){let mut v=parsed[h].to_vec();if missing{v.push(60-v.iter().sum::<usize>());}v}else{vec![60]};let mut assigned=vec![];
   for(i,n)in row.into_iter().enumerate(){if n==0{continue;}let weight=integer(n as i64)/integer(60);let m=month_index[h];templates[m].bands[i].hours+=&weight;
    if let Some(price)=&prices[h]{price_sums[m][i]+=price*&weight;}else{unknown[m][i]=true;}assigned.push((i,weight));}assignments.push(assigned);
  }
  for(m,month)in templates.iter_mut().enumerate(){for(i,band)in month.bands.iter_mut().enumerate(){band.price=if unknown[m][i]{None}else if band.hours.is_zero(){Some(Q::zero())}else{Some(&price_sums[m][i]/&band.hours)};}}
  Ok((json!({"mode":mode,"sourceReferences":refs}),templates,month_index,assignments,prices))
}

impl StatisticalPlan{
 pub fn new_generic(v:&Value,projection:&Value,source:&bus::Prepared,flag:&AtomicBool)->Answer<Self>{
  let mut fields=vec!["classification","valuationSourceIdentity","models","modelCodes","policy"];if v.get("billingClassification").is_some(){fields.push("billingClassification");}statistical_fields(v,&fields)?;
  let codes=v["modelCodes"].as_array().filter(|a|!a.is_empty()&&a.len()<=5).ok_or("V12_STATISTICAL_MODEL_SCOPE_INVALID")?;
  let selected=codes.iter().map(|v|v.as_str().ok_or("V12_STATISTICAL_MODEL_SCOPE_INVALID")).collect::<Result<BTreeSet<_>,_>>()?;
  if selected.len()!=codes.len()||selected.iter().any(|c|!["WIND","PV","STORAGE","DIESEL","CHARGING"].contains(c)){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  let raw=v["models"].as_object().ok_or("V12_STATISTICAL_MODELS_INVALID")?;
  if raw.keys().any(|c|!["WIND","PV"].contains(&c.as_str())||!selected.contains(c.as_str()))||["WIND","PV"].iter().any(|c|selected.contains(c)!=raw.contains_key(*c)){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  let mut models=[None,None];let mut public_models=serde_json::Map::new();
  for(i,code)in ["WIND","PV"].iter().enumerate(){
   if let Some(row)=raw.get(*code){
    statistical_fields(row,&["annualDegradation","consumptionMode"])?;let decay=if row["annualDegradation"].is_null(){Q::zero()}else{statistical_nonnegative(&row["annualDegradation"])?};
    let (onsite,export)=match row["consumptionMode"].as_str(){Some("ONSITE")=>(true,true),Some("ONSITE_CURTAIL")=>(true,false),Some("FULL_EXPORT")=>(false,true),_=>return Err("V12_STATISTICAL_MODE_INVALID".into())};
    if decay>=integer(1)||onsite!=source.onsite[i]||export!=source.export_allowed[i]{return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
    public_models.insert((*code).into(),json!({"annualDegradation":if row["annualDegradation"].is_null(){Value::Null}else{wire::public_q(&decay)},"consumptionMode":row["consumptionMode"]}));models[i]=Some((decay,onsite,export));
   }else if source.onsite[i]||(if i==0{source.wind.as_slice()}else{source.pv.as_slice()}).iter().any(|q|!q.is_zero()){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  }
  let life=if selected.contains("STORAGE"){
   let p=&v["policy"];let first_replacement=statistical_optional_year(p,&["initialSoh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"])?;
   let life=StatisticalLife{first_replacement,initial:statistical_nonnegative(&p["initialSoh"])?,cycles:Q::zero(),per_percent:statistical_nonnegative(&p["cyclesPerPercent"])?,cycle_life:statistical_nonnegative(&p["cycleLife"])?,threshold:statistical_nonnegative(&p["sohThreshold"])?,mode:p["replacementMode"].as_str().ok_or("V12_STATISTICAL_LIFECYCLE_INVALID")?.into(),initial_delivery:Q::zero()};
   if life.initial<=Q::zero()||life.initial>integer(1)||life.per_percent<=Q::zero()||life.cycle_life<=Q::zero()||life.threshold<=Q::zero()||life.threshold>integer(1)||!["SOH_THRESHOLD","CUMULATIVE_EFC"].contains(&life.mode.as_str()){return Err("V12_STATISTICAL_LIFECYCLE_INVALID".into());}Some(life)
  }else{if !v["policy"].is_null(){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}None};
  let(classification,templates,month_index,assignments,prices)=statistical_calendar(&v["classification"],projection,flag)?;
  let billing=if let Some(value)=v.get("billingClassification"){
   let(classification,templates,_,assignments,_)=statistical_calendar(value,projection,flag)?;
   Some(BillingPlan{classification,labels:templates[0].bands.iter().map(|b|b.label.clone()).collect(),assignments})
  }else{None};
  let metadata=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":classification,"sourceAllocation":source.policy,"valuationSourceIdentity":v["valuationSourceIdentity"],"models":public_models,"modelCodes":selected.into_iter().collect::<Vec<_>>(),"storage":null});
  Ok(Self{metadata,templates,month_index,assignments,prices,models,allocation:source.policy.clone(),life,billing})
 }
 pub fn new(v:&Value,projection:&Value,source:&bus::Prepared,flag:&AtomicBool)->Answer<Self>{
  let actual_storage=v["modelCodes"]==json!(["STORAGE"]);
  let actual_renewable=v["modelCodes"]==json!(["PV"])||v["modelCodes"]==json!(["WIND"]);
  if v.get("modelCodes").is_some()&&!actual_storage&&!actual_renewable{return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  statistical_fields(v,if v.get("modelCodes").is_some(){&["classification","valuationSourceIdentity","annualDegradation","policy","modelCodes"]}else{&["classification","valuationSourceIdentity","annualDegradation","policy"]})?;
  if actual_storage&&(v["modelCodes"]!=json!(["STORAGE"])||source.onsite.iter().any(|v|*v)||source.pv.iter().chain(source.wind.iter()).any(|q|!q.is_zero())){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  let life=if actual_renewable{if !v["policy"].is_null(){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}None}else{let policy=&v["policy"];statistical_fields(policy,&["initialSoh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"])?;
  let life=StatisticalLife{first_replacement:None,initial:statistical_nonnegative(&policy["initialSoh"])?,cycles:Q::zero(),per_percent:statistical_nonnegative(&policy["cyclesPerPercent"])?,cycle_life:statistical_nonnegative(&policy["cycleLife"])?,threshold:statistical_nonnegative(&policy["sohThreshold"])?,mode:policy["replacementMode"].as_str().ok_or("V12_STATISTICAL_LIFECYCLE_INVALID")?.to_owned(),initial_delivery:Q::zero()};
  if life.initial<=Q::zero()||life.initial>integer(1)||life.per_percent<=Q::zero()||life.cycle_life<=Q::zero()||life.threshold<=Q::zero()||life.threshold>integer(1)||!["SOH_THRESHOLD","CUMULATIVE_EFC"].contains(&life.mode.as_str()){return Err("V12_STATISTICAL_LIFECYCLE_INVALID".into());}Some(life)};
  let decay=statistical_nonnegative(&v["annualDegradation"])?;if decay>=integer(1)||actual_storage&&!decay.is_zero(){return Err("COUPLED_STATISTICAL_DEGRADATION_REQUIRED".into());}
  let (classification,templates,month_index,assignments,prices)=statistical_calendar(&v["classification"],projection,flag)?;
  let index=if source.onsite[1]{1}else{0};let code=["WIND","PV"][index];
  if actual_renewable&&(v["modelCodes"]!=json!([code])||!source.onsite[index]||if index==1{source.wind.iter().any(|q|!q.is_zero())}else{source.pv.iter().any(|q|!q.is_zero())}){return Err("V12_STATISTICAL_MODEL_SCOPE_INVALID".into());}
  let mut models=serde_json::Map::new();if !actual_storage{models.insert(code.into(),json!({"annualDegradation":wire::public_q(&decay),"consumptionMode":if !source.export_allowed[index]{"ONSITE_CURTAIL"}else if source.onsite[index]{"ONSITE"}else{"FULL_EXPORT"}}));}
  let metadata=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":classification,"sourceAllocation":source.policy,"valuationSourceIdentity":v["valuationSourceIdentity"],"models":models,"modelCodes":if actual_storage{json!(["STORAGE"])}else if actual_renewable{json!([code])}else if code=="WIND"{json!(["STORAGE","WIND"])}else{json!(["PV","STORAGE"])},"storage":null});
  let mut configurations=[None,None];if !actual_storage{configurations[index]=Some((decay,source.onsite[index],source.export_allowed[index]));}Ok(Self{metadata,templates,month_index,assignments,prices,models:configurations,allocation:source.policy.clone(),life,billing:None})
 }
 pub fn baseline(&self,scope:&str)->Answer<Self>{
  if !matches!(scope,"PV"|"WIND"|"STORAGE")||scope!="STORAGE"&&self.metadata["models"].get(scope).is_none(){return Err("BASELINE_SCOPE_INVALID".into());}
  let mut value=self.clone();value.metadata["modelCodes"]=json!([scope]);
  if scope=="STORAGE"{if self.life.is_none(){return Err("BASELINE_SCOPE_INVALID".into());}value.models=[None,None];value.metadata["models"]=json!({});}
  Ok(value)
 }
 pub fn build(&self,p:&bus::Prepared,first:&bus::ResultBus,s:Option<&crate::storage::PreparedStorage>,result:Option<&crate::storage::StorageResult>,flag:&AtomicBool)->Answer<StatisticalBasis>{
  self.build_mode(p,first,s,result,flag,false)
 }
 fn build_parallel(&self,p:&bus::Prepared,first:&bus::ResultBus,s:Option<&crate::storage::PreparedStorage>,result:Option<&crate::storage::StorageResult>,flag:&AtomicBool)->Answer<StatisticalBasis>{
  self.build_mode(p,first,s,result,flag,true)
 }
 fn build_mode(&self,p:&bus::Prepared,first:&bus::ResultBus,s:Option<&crate::storage::PreparedStorage>,result:Option<&crate::storage::StorageResult>,flag:&AtomicBool,parallel:bool)->Answer<StatisticalBasis>{
  if s.is_some()!=result.is_some(){return Err("V5_STORAGE_MISSING".into());}
  check_cancel(flag)?;let mut months=self.templates.clone();let zero=Q::zero();let capacity=s.map(|s|&s.capacity);
  let accumulate=|offset:usize,months:&mut [StatisticalMonth]|->Answer<()>{
  for h in 0..bus::N{
   check_cancel(flag)?;let m=self.month_index[h];if m<offset||m>=offset+months.len(){continue;}
   let cycles=match(capacity,result){(Some(capacity),Some(result))if !capacity.is_zero()=>&result.hours[h].discharged/capacity,_=>Q::zero()};
   for(index,weight)in &self.assignments[h]{
    let band=&mut months[m-offset].bands[*index];for i in 0..12{let q=&first.hourly[bus::HOUR_KEYS[i]][h];if !q.is_zero(){band.metrics[i]+=q*weight;}}
    band.generation[0]+=&p.wind[h]*weight;band.generation[1]+=&p.pv[h]*weight;band.cycles+=&cycles*weight;
    for(key,values)in &first.ledger.flows{let q=&values[h];if q.is_zero(){continue;}let q=q*weight;*band.flows.entry(*key).or_default()+=&q;
     let value=band.values.entry(*key).or_insert_with(||Some(Q::zero()));*value=match(value.as_ref(),self.prices[h].as_ref()){(Some(sum),Some(price))=>Some(sum+&q*price),_=>None};}
   }
  }
  Ok(())};
  if parallel{
   // Twelve disjoint months, at most four scoped workers. Each month retains
   // the original hour order and every exact Q operation; no SOC is parallel.
   std::thread::scope(|scope|->Answer<()>{let mut jobs=Vec::new();for(i,chunk)in months.chunks_mut(3).enumerate(){let accumulate=&accumulate;jobs.push(scope.spawn(move||accumulate(i*3,chunk)));}for job in jobs{job.join().map_err(|_|"COUPLED_STATISTICAL_WORKER_FAILED")??;}Ok(())})?;
  }else{accumulate(0,&mut months)?;}
  let (Some(s),Some(result))=(s,result)else{return Ok(StatisticalBasis{metadata:self.metadata.clone(),months,models:self.models.clone(),allocation:self.allocation.clone(),life:None});};
  let mut life=self.life.as_ref().ok_or("V5_STORAGE_MISSING")?.clone();life.cycles=months.iter().flat_map(|m|&m.bands).map(|b|b.cycles.clone()).sum();life.initial_delivery=first.ledger.flows.iter().filter(|((source,_),_)|*source==5).flat_map(|(_,v)|v).cloned().sum();
  let charge:Q=first.hourly["storageChargeKwh"].iter().cloned().sum();let discharge:Q=first.hourly["storageDischargeKwh"].iter().cloned().sum();let mut repeat_charge=[Q::zero(),Q::zero(),Q::zero()];let mut repeat_discharge=Q::zero();
  for event in &result.chain.events{if event.discharge&&event.charge_hour>=0{repeat_charge[event.source]+=&event.battery/&s.eta_c;repeat_discharge+=&event.delivered;}}
  let mut metadata=self.metadata.clone();metadata["storage"]=json!({"initialSoh":wire::public_q(&life.initial),"firstCycles":wire::public_q(&life.cycles),"firstChargeKwh":wire::public_q(&charge),"firstDischargeKwh":wire::public_q(&discharge),"initialInventoryDischargeKwh":wire::public_q(&life.initial_delivery),"repeatChargeBySourceKwh":{"WIND":wire::public_q(&repeat_charge[0]),"PV":wire::public_q(&repeat_charge[1]),"GRID":wire::public_q(&repeat_charge[2])},"repeatDischargeKwh":wire::public_q(&repeat_discharge),"cyclesPerPercent":wire::public_q(&life.per_percent),"cycleLife":wire::public_q(&life.cycle_life),"sohThreshold":wire::public_q(&life.threshold),"replacementMode":life.mode});
  if let Some(year)=life.first_replacement{metadata["storage"]["firstReplacementYear"]=json!(year);}
  let _=zero;Ok(StatisticalBasis{metadata,months,models:self.models.clone(),allocation:self.allocation.clone(),life:Some(life)})
 }
 pub fn build_generic(&self,first:&bus::Coordinated,s:Option<&crate::storage::PreparedStorage>,storage:Option<&crate::storage::StorageResult>,flag:&AtomicBool)->Answer<StatisticalBasis>{
  let mut basis=self.build_parallel(&first.prepared,&first.result,s,storage,flag)?;
  for h in 0..bus::N{
   check_cancel(flag)?;
   for(index,weight)in &self.assignments[h]{let band=&mut basis.months[self.month_index[h]].bands[*index];band.generation[2]+=&first.result.hourly["dieselGenerationKwh"][h]*weight;band.metrics[12]+=&first.diesel_fuel[h]*weight;}
  }Ok(basis)
 }
 pub fn billing_quantities(&self,first:&bus::ResultBus,flag:&AtomicBool)->Answer<Option<Value>>{
  let Some(billing)=&self.billing else{return Ok(None);};
  let mut totals=vec![vec![Q::zero();billing.labels.len()];12];
  for h in 0..bus::N{check_cancel(flag)?;for(i,weight)in &billing.assignments[h]{totals[self.month_index[h]][*i]+=&first.hourly["chargingDeliveredKwh"][h]*weight;}}
  Ok(Some(json!({"classification":billing.classification,"months":totals.into_iter().map(|row|row.iter().enumerate().map(|(i,q)|(billing.labels[i].clone(),wire::public_q(q))).collect::<serde_json::Map<_,_>>()).collect::<Vec<_>>()})))
 }
}

pub fn attach_billing(projection:&mut Value,billing:Option<&Value>)->Answer<()>{
 let Some(billing)=billing else{return Ok(());};let months=billing["months"].as_array().filter(|a|a.len()==12).ok_or("V12_STATISTICAL_MONTHS_INVALID")?;
 projection["firstYearStatistics"]["billingClassification"]=billing["classification"].clone();
 for(i,month)in projection["firstYearStatistics"]["months"].as_array_mut().filter(|a|a.len()==12).ok_or("V12_STATISTICAL_MONTHS_INVALID")?.iter_mut().enumerate(){month["billingDeliveredKwhByBand"]=months[i].clone();}
 attach_billing_years(&mut projection["years"],billing)?;
 Ok(())
}
pub fn attach_billing_years(years:&mut Value,billing:&Value)->Answer<()>{
 let months=billing["months"].as_array().filter(|a|a.len()==12).ok_or("V12_STATISTICAL_MONTHS_INVALID")?;
 for year in years.as_array_mut().ok_or("COUPLED_PERIOD_INVALID")?{for(i,month)in year["months"].as_array_mut().filter(|a|a.len()==12).ok_or("V12_STATISTICAL_MONTHS_INVALID")?.iter_mut().enumerate(){month["billingDeliveredKwhByBand"]=months[i].clone();}}Ok(())
}

#[cfg(test)]
mod metadata_preparation_tests {
 use super::*;
 fn fixture()->(Value,Prepared){
  let q=|x|out(&integer(x));let flag=AtomicBool::new(false);
  let p=bus::prepare(&json!({"base":vec![q(50);bus::N],"wind":vec![q(0);bus::N],"pv":vec![q(20);bus::N],"imports":vec![q(100);bus::N],"exports":vec![q(30);bus::N],"onsite":[false,true],"allocation":"PV_FIRST"}),&flag).unwrap();
  let v=json!({"axis":(0..bus::N).map(|h|format!("2026-{:02}-01T00:00:00",h*12/bus::N+1)).collect::<Vec<_>>(),"prices":vec![q(1);bus::N],"referencePrices":vec![q(1);bus::N],"pvSelected":true,"baseMissing":[],"pvMissing":[]});(v,p)
 }
 #[test]fn statistical_metadata_omits_unused_legacy_curves_and_preserves_first_year(){
  let(v,p)=fixture();let flag=AtomicBool::new(false);
  let old=Projector::prepare_assets(&v,&p,&flag).unwrap();
  let next=Projector::prepare_metadata(&v,&p,&flag).unwrap();
  assert!(next.basis.is_empty(),"statistical lifetime must not prepare legacy yearly curves");
  assert_eq!(next.axis,old.axis);assert_eq!(next.prices,old.prices);assert_eq!(next.source,old.source);assert_eq!(next.month_names,old.month_names);assert_eq!(next.month_index,old.month_index);
  let first=bus::finish(&p,None,&flag).unwrap();
  let a=next.first_year(&p,&first).unwrap();let b=old.first_year(&p,&first).unwrap();assert_eq!(a.len(),b.len());
  for(x,y)in a.iter().zip(&b){assert_eq!(x.name,y.name);assert_eq!(x.flows,y.flows);assert_eq!(x.weights,y.weights);assert_eq!(x.metrics,y.metrics);assert_eq!(x.generation,y.generation);}
 }
 #[test]fn statistical_metadata_keeps_existing_rejections_and_cancel(){
  let(v,p)=fixture();let flag=AtomicBool::new(false);
  for(key,bad)in [("axis",json!([])),("prices",json!([])),("referencePrices",json!([])),("baseMissing",json!([8760])),("pvMissing",json!([-1]))]{
   let mut raw=v.clone();raw[key]=bad;
   assert_eq!(Projector::prepare_assets(&raw,&p,&flag).err(),Projector::prepare_metadata(&raw,&p,&flag).err());
   assert!(Projector::prepare_metadata(&raw,&p,&flag).is_err());
  }
  flag.store(true,std::sync::atomic::Ordering::Release);assert_eq!(Projector::prepare_metadata(&v,&p,&flag).err().unwrap(),"FORMAL_CANCELLED");
 }
}

#[cfg(test)]mod parallel_month_statistics_tests{
 use super::*;
 #[test]fn bounded_parallel_months_preserve_serial_exact_facts_unknown_prices_and_cancel(){
  let flag=AtomicBool::new(false);let q=|n|out(&integer(n));let large=crate::exact::parse("100000000000000000000000000000000000000001","100000000000000000000000000000000000000000").unwrap();
  let source=json!({"base":(0..bus::N).map(|h|q((h%13+20)as i64)).collect::<Vec<_>>(),"wind":(0..bus::N).map(|h|if h%19==0{out(&large)}else{q((h%7)as i64)}).collect::<Vec<_>>(),"pv":(0..bus::N).map(|h|q((h%31)as i64)).collect::<Vec<_>>(),"imports":vec![q(100);bus::N],"exports":vec![q(100);bus::N],"onsite":[true,true],"allocation":"BALANCED"});
  let p=bus::prepare(&source,&flag).unwrap();let first=bus::finish(&p,None,&flag).unwrap();
  let projection=json!({"axis":(0..bus::N).map(|h|format!("2026-{:02}-01T00:00:00",h*12/bus::N+1)).collect::<Vec<_>>(),"prices":(0..bus::N).map(|h|if h%17==0{Value::Null}else{out(&(integer((h%7)as i64-3)/integer(11)))}).collect::<Vec<_>>()});
  let classification=json!({"mode":"TOU","sourceReferences":[{"countryCode":"CN","releaseId":"test-only"}],"minuteCounts":(0..bus::N).map(|h|if h%2==0{vec![30,15,0,0,0]}else{vec![0,0,60,0,0]}).collect::<Vec<_>>()});
  let(metadata,templates,month_index,assignments,prices)=statistical_calendar(&classification,&projection,&flag).unwrap();
  let plan=StatisticalPlan{metadata,templates,month_index,assignments,prices,models:[None,None],allocation:"BALANCED".into(),life:None,billing:None};
  let serial=plan.build(&p,&first,None,None,&flag).unwrap();let parallel=plan.build_parallel(&p,&first,None,None,&flag).unwrap();
  assert_eq!(serial.metadata,parallel.metadata);assert_eq!(serial.months.len(),parallel.months.len());
  for(a,b)in serial.months.iter().zip(&parallel.months){assert_eq!(a.name,b.name);assert_eq!(a.bands.len(),b.bands.len());for(x,y)in a.bands.iter().zip(&b.bands){assert_eq!(x.label,y.label);assert_eq!(x.hours,y.hours);assert_eq!(x.price,y.price);assert_eq!(x.metrics,y.metrics);assert_eq!(x.generation,y.generation);assert_eq!(x.flows,y.flows);assert_eq!(x.values,y.values);assert_eq!(x.cycles,y.cycles);}}
  flag.store(true,std::sync::atomic::Ordering::Release);assert!(matches!(plan.build_parallel(&p,&first,None,None,&flag),Err(e)if e=="FORMAL_CANCELLED"));
 }
}



#[cfg(test)]
mod manual_first_replacement_tests {
 use super::*;
 #[test]fn first_replacement_override_resets_once_then_resumes_thresholds(){
  let flag=AtomicBool::new(false);
  for chosen in [5,20]{
   let life=StatisticalLife{first_replacement:Some(chosen),initial:integer(1),cycles:integer(600),per_percent:integer(255),cycle_life:integer(8000),threshold:Q::new(4.into(),5.into()),mode:"SOH_THRESHOLD".into(),initial_delivery:Q::zero()};
   let basis=StatisticalBasis{metadata:json!({}),months:vec![],models:[None,None],allocation:"WIND_FIRST".into(),life:Some(life)};
   let result=basis.project_typed_observed(25,12,&flag,&|_|{}).unwrap();
   let replacements=result.years.iter().filter(|y|y.storage["replacedAtStart"]==true).map(|y|y.year).collect::<Vec<_>>();
   assert_eq!(replacements[0],chosen);assert_eq!(result.years[chosen-1].storage["startSohExact"],wire::public_q(&integer(1)));
   assert_eq!(result.years[chosen-1].storage["cumulativeCyclesExact"],wire::public_q(&integer(600)));
   assert_eq!(result.years[chosen-2].storage["replacementNextYear"],true);
   if chosen==5{assert!(replacements.len()>1);}
  }
 }
 #[test]fn optional_first_replacement_is_closed_and_bounded(){
  for value in [json!(true),json!(0),json!(1),json!(101),json!("5"),json!(2.5),Value::Null]{assert!(statistical_optional_year(&json!({"firstReplacementYear":value}),&[]).is_err());}
  assert_eq!(statistical_optional_year(&json!({}),&[]).unwrap(),None);
  assert_eq!(statistical_optional_year(&json!({"firstReplacementYear":5}),&[]).unwrap(),Some(5));
  assert!(statistical_optional_year(&json!({"firstReplacementYear":5,"extra":true}),&[]).is_err());
 }
}


#[cfg(test)]
mod annual_charge_source_tests {
 #[test]fn annual_direct_boundaries_zero_change_preserves_actual_destinations(){
  let finite=crate::finite::Finite::new(12).unwrap();
  for allocation in ["PV_FIRST","WIND_FIRST","BALANCED"]{for charging in [false,true]{for curtail in [false,true]{
   let mut first=band();let mut b=basis(allocation);
   if charging{first.flows.insert((1,0),integer(8));first.flows.insert((1,1),integer(2));first.metrics[0]=integer(22);first.metrics[1]=integer(22);first.metrics[3]=integer(2);first.metrics[4]=integer(2);}
   if curtail{for i in 0..2{let q=first.flows.remove(&(i,3)).unwrap();first.flows.insert((i,4),q);b.models[i]=Some((integer(0),true,false));}first.metrics[7]=integer(0);first.metrics[11]=integer(11);}
   let out=first.future(&b,&[integer(1),integer(1)],&integer(1),&finite).unwrap();
   assert_eq!(out.flows,first.flows);assert_eq!(out.metrics,first.metrics);
  }}}
 }
 #[test]fn annual_direct_boundaries_decay_keeps_exports_separate(){
  let q=|n:i64,d:i64|Q::new(n.into(),d.into());
  for allocation in ["PV_FIRST","WIND_FIRST","BALANCED"]{
   let out=band().future(&basis(allocation),&[q(9i64,10i64),q(9,10)],&q(8,10),&crate::finite::Finite::new(12).unwrap()).unwrap();
   let expected=BTreeMap::from([((1,0),q(9,1)),((1,2),q(48,10)),((1,3),q(42,10)),((0,2),q(24,10)),((0,3),q(66,10)),((4,2),q(8,10)),((4,0),q(118,10)),((3,0),q(32,10))]);
   assert_eq!(out.flows,expected);assert_eq!(out.total(None,Some(0)),integer(24));
   for i in 0..2{assert_eq!(out.total(Some(i),None),out.generation[i]);}
  }
 }

 use super::*;
 fn band()->StatisticalBand{
  let mut metrics=zeros();for (i,n) in [(0,24),(1,24),(6,11),(7,11),(8,10),(9,4)]{metrics[i]=integer(n);}
  let flows=BTreeMap::from([((1,0),integer(10)),((1,2),integer(6)),((1,3),integer(4)),((0,2),integer(3)),((0,3),integer(7)),((4,2),integer(1)),((4,0),integer(10)),((3,0),integer(4))]);
  StatisticalBand{label:"PEAK".into(),hours:integer(3),metrics,generation:[integer(10),integer(20),integer(0)],flows,values:BTreeMap::new(),price:Some(Q::new(3.into(),10.into())),cycles:Q::new(4.into(),10.into())}
 }
 fn basis(allocation:&str)->StatisticalBasis{StatisticalBasis{metadata:json!({}),months:vec![],models:[Some((integer(0),true,true)),Some((integer(0),true,true))],allocation:allocation.into(),life:None}}
 #[test]fn annual_charge_source_preserves_soh_scaled_first_sources(){
  let finite=crate::finite::Finite::new(12).unwrap();let first=band();
  for allocation in ["PV_FIRST","WIND_FIRST","BALANCED"]{for (factor,decay) in [(integer(1),integer(1)),(Q::new(9.into(),10.into()),Q::new(99.into(),100.into())),(integer(1),Q::new(99.into(),100.into()))]{
   let out=first.future(&basis(allocation),&[decay.clone(),decay],&factor,&finite).unwrap();
   for (s,n) in [(1,6),(0,3),(4,1)]{assert_eq!(out.flows[&(s,2)],integer(n)*&factor);}
   assert_eq!(out.total(None,Some(2)),integer(10)*&factor);assert_eq!(out.values[&(4,2)],Some(&factor*Q::new(3.into(),10.into())));
   for s in 0..2{assert_eq!(out.total(Some(s),None),out.generation[s]);}
  }}
 }
 #[test]fn annual_charge_source_true_deficit_only_is_grid(){
  let out=band().future(&basis("PV_FIRST"),&[Q::new(1.into(),10.into()),Q::new(1.into(),10.into())],&Q::new(9.into(),10.into()),&crate::finite::Finite::new(12).unwrap()).unwrap();
  assert_eq!(out.flows[&(1,2)],integer(1));assert_eq!(out.flows[&(0,2)],integer(1));assert_eq!(out.flows[&(4,2)],integer(7));assert_eq!(out.metrics[8],integer(9));assert_eq!(out.values[&(4,2)],Some(Q::new(21.into(),10.into())));
 }
 #[test]fn annual_charge_source_no_fake_sharp_grid(){
  let mut first=band();first.flows.insert((1,2),integer(7));first.flows.remove(&(4,2));
  let out=first.future(&basis("PV_FIRST"),&[Q::new(99.into(),100.into()),Q::new(993.into(),1000.into())],&Q::new(98.into(),100.into()),&crate::finite::Finite::new(12).unwrap()).unwrap();
  assert!(!out.flows.contains_key(&(4,2)));assert_eq!(out.flows[&(1,2)],Q::new(686.into(),100.into()));assert_eq!(out.flows[&(0,2)],Q::new(294.into(),100.into()));
 }
}

#[cfg(test)]mod financial_fact_transport_tests{
 use super::*;
 #[test]fn financial_years_retain_first_year_and_exact_future_charging_fallback_without_changing_full_results(){
  // Distinct values exercise transport field selection, not a dispatch fixture.
  let band=StatisticalBand{label:"FLAT".into(),hours:integer(10),metrics:std::array::from_fn(|i|integer(i as i64+1)),generation:zeros(),flows:BTreeMap::new(),values:BTreeMap::new(),price:None,cycles:integer(2)};
  let months=(1..=12).map(|m|StatisticalMonth{name:format!("2026-{m:02}"),bands:vec![band.clone()]}).collect::<Vec<_>>();
  let projection=StatisticalProjection{years:vec![StatisticalYear{year:1,months:months.clone(),storage:json!({"retained":"first"})},StatisticalYear{year:2,months,storage:json!({"retained":"future"})}]};
  let full=projection.public_years(true);let financial=projection.financial_years(true).unwrap();assert_eq!(financial[0],full[0]);
  for m in 0..12{let old=&full[1]["months"][m];let new=&financial[1]["months"][m];assert!(new.get("bands").is_none());for k in ["month","totals","generationKwh","flows"]{assert_eq!(new[k],old[k]);}assert_eq!(new["billingDeliveredKwhByBand"]["FLAT"],old["bands"][0]["totals"]["chargingDeliveredKwh"]);}
  assert_eq!(financial[1]["storage"],full[1]["storage"]);assert_eq!(projection.public_years(true),full);
  let no_charging=projection.financial_years(false).unwrap();assert!(no_charging[1]["months"][0].get("billingDeliveredKwhByBand").is_none());assert_eq!(no_charging[0],full[0]);
 }
}
