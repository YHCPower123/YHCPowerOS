//! Internal experiment tree encoding only; public DTOs and hashes are unchanged.
use crate::exact::{self, Answer, Q};
use num_traits::Zero;
use serde_json::{Value, json};

pub fn q(v: &Value) -> Answer<Q> {
    let a=v.get("$q").and_then(Value::as_array).filter(|a|a.len()==2).ok_or("ABI_RATIONAL_INVALID")?;
    exact::parse(a[0].as_str().ok_or("ABI_RATIONAL_INVALID")?,a[1].as_str().ok_or("ABI_RATIONAL_INVALID")?)
}
pub fn out(q: &Q) -> Value { json!({"$q":[q.numer().to_string(),q.denom().to_string()]}) }
pub fn field(v: &Value, key: &str) -> Answer<Q> { q(v.get(key).ok_or("ABI_FIELD_MISSING")?) }
pub fn vector(v: &Value, key: &str, count: usize) -> Answer<Vec<Q>> {
    let a=v.get(key).and_then(Value::as_array).filter(|a|a.len()==count).ok_or("ABI_VECTOR_INVALID")?;
    a.iter().map(q).collect()
}
pub fn values(a: &[Q]) -> Value { Value::Array(a.iter().map(out).collect()) }
pub fn nonnegative(q: &Q, code: &str) -> Answer<()> {
    exact::checked(q)?;
    if q < &Q::zero() { Err(code.into()) } else { Ok(()) }
}
pub fn public_q(q:&Q)->Value{json!({"numerator":q.numer().to_string(),"denominator":q.denom().to_string()})}

pub fn statistical_model_summaries(models:&mut Value,projected:&crate::projection::StatisticalProjection,flag:&std::sync::atomic::AtomicBool)->Answer<()>{
 for model in models.as_array_mut().ok_or("ABI_MODELS_INVALID")?{
  let source=match model["modelCode"].as_str(){Some("WIND")=>0,Some("PV")=>1,Some("DIESEL")=>2,Some("STORAGE")=>3,Some("CHARGING")=>6,_=>return Err("ABI_MODEL_INVALID".into())};let mut annual=vec![];
  for year in &projected.years{
   crate::bus::check_cancel(flag)?;let mut totals=[Q::zero(),Q::zero(),Q::zero()];
   for band in year.months.iter().flat_map(|m|&m.bands){
    totals[0]+=if source<3{band.generation[source].clone()}else{band.metrics[if source==3{9}else{4}].clone()};
    for(&(s,t),q)in &band.flows{if(s==source||source==3&&s==5)&&(t==0||t==1){totals[2]+=q;}if source==3&&t==2||source==6&&t==1{totals[1]+=q;}}
   }
   annual.push(json!({"year":year.year,"outputKwh":exact::text(&totals[0],4)?,"inputKwh":exact::text(&totals[1],4)?,"toSiteLoadKwh":exact::text(&totals[2],4)?}));
  }model["annualSummary"]=json!(annual);
 }Ok(())
}
pub fn public_result(v:&Value,p:&crate::bus::Prepared,first:&crate::bus::ResultBus,projector:&crate::projection::Projector,
    years:&[crate::projection::Year],flag:&std::sync::atomic::AtomicBool)->Answer<Value>{
    public_result_with_axis(v,p,first,projector.axis.len(),years,flag)
}
pub fn public_result_with_axis(v:&Value,p:&crate::bus::Prepared,first:&crate::bus::ResultBus,axis_length:usize,
    years:&[crate::projection::Year],flag:&std::sync::atomic::AtomicBool)->Answer<Value>{
    use crate::bus::{SOURCES,SINKS,HOUR_KEYS,check_cancel};
    let render=|values:&[Q]|->Answer<Value>{Ok(Value::Array(values.iter().map(|q|exact::text(q,4).map(Value::String)).collect::<Answer<Vec<_>>>()?))};
    let mut output_years=vec![];let mut price_missing=false;
    for year in years{
        check_cancel(flag)?;let mut months=vec![];
        for m in &year.months{
            m.validate()?;
            let mut totals=serde_json::Map::new();for (i,q) in m.metrics.iter().enumerate(){totals.insert(if i==12{"dieselFuelLiters"}else{HOUR_KEYS[i]}.into(),public_q(q));}
            let mut keys=m.flows.keys().copied().collect::<Vec<_>>();keys.sort_by_key(|(s,t)|(SOURCES[*s],SINKS[*t]));
            let flows=keys.into_iter().map(|key|{let w=&m.weights[&key];let known=w[1].is_zero();if !known{price_missing=true;}
                json!({"source":SOURCES[key.0],"sink":SINKS[key.1],"energyKwhExact":public_q(&m.flows[&key]),"purchaseValueCnyExact":if known{public_q(&w[0])}else{Value::Null}})}).collect::<Vec<_>>();
            months.push(json!({"month":m.name,"totals":totals,"generationKwh":{"WIND":public_q(&m.generation[0]),"PV":public_q(&m.generation[1]),"DIESEL":public_q(&m.generation[2])},"flows":flows}));
        }
        let storage=if let Some(row)=&year.storage{
            let mut s=serde_json::Map::new();for key in ["startSoh","endSoh","energyFactor","cycles","cumulativeCycles","initialInventoryDischargeKwh"]{s.insert(format!("{key}Exact"),public_q(&field(row,key)?));}
            for key in ["replacedAtStart","replacementNextYear","sourceLimited"]{s.insert(key.into(),row[key].clone());}Value::Object(s)
        }else{Value::Null};
        output_years.push(json!({"year":year.year,"months":months,"storage":storage}));
    }
    let mut models=vec![];let mut weather_missing=false;
    let zero=vec![Q::zero();crate::bus::N];
    let charging_input=if v["models"].as_array().is_some_and(|a|a.iter().any(|m|m["modelCode"]=="CHARGING")){Some((0..crate::bus::N).map(|h|first.ledger.total_hour(h,None,Some(1))).collect::<Vec<_>>())}else{None};
    for row in v["models"].as_array().ok_or("ABI_MODELS_INVALID")?{
        check_cancel(flag)?;let code=row["modelCode"].as_str().ok_or("ABI_MODEL_INVALID")?;
        let (source,output,incoming):(usize,&[Q],&[Q])=match code{"WIND"=>(0,&p.wind,&zero),"PV"=>(1,&p.pv,&zero),"DIESEL"=>(2,&first.hourly["dieselGenerationKwh"],&zero),"STORAGE"=>(3,&first.hourly["storageDischargeKwh"],&first.hourly["storageChargeKwh"]),"CHARGING"=>(6,&first.hourly["chargingDeliveredKwh"],charging_input.as_ref().ok_or("ABI_MODELS_INVALID")?),_=>return Err("V2_EXPERIMENT_MODEL_SCOPE".into())};
        let supplied=(0..crate::bus::N).map(|h|first.ledger.total_hour(h,Some(source),Some(0))+first.ledger.total_hour(h,Some(source),Some(1))+
            if source==3{first.ledger.total_hour(h,Some(5),Some(0))+first.ledger.total_hour(h,Some(5),Some(1))}else{Q::zero()}).collect::<Vec<_>>();
        let mut annual=vec![];
        for year in years{let mut totals=[Q::zero(),Q::zero(),Q::zero()];for m in &year.months{
            totals[0]+=if source<3{m.generation[source].clone()}else{m.metrics[if source==3{9}else{4}].clone()};
            for ((s,t),q) in &m.flows{if (*s==source || source==3 && *s==5) && (*t==0 || *t==1){totals[2]+=q;}if source==3 && *t==2||source==6&&*t==1{totals[1]+=q;}}
        }annual.push(json!({"year":year.year,"outputKwh":exact::text(&totals[0],4)?,"inputKwh":exact::text(&totals[1],4)?,"toSiteLoadKwh":exact::text(&totals[2],4)?}));}
        if !row["missingIndexes"].as_array().ok_or("ABI_MISSING_INDEX_INVALID")?.is_empty(){weather_missing=true;}
        models.push(crate::object([("modelCode",code.into()),("physical",crate::object([("capacityKw",exact::text(&field(row,"capacityKw")?,4)?.into()),("capacityKwh",if row["capacityKwh"].is_null(){Value::Null}else{exact::text(&field(row,"capacityKwh")?,4)?.into()}),("missingIndexes",row["missingIndexes"].clone())])),
            ("actual",crate::object([("outputKwh",render(output)?),("inputKwh",render(incoming)?),("toSiteLoadKwh",render(&supplied)?)])),("annualSummary",Value::Array(annual))]));
    }
    let mut warnings=vec![];
    if !v["header"]["missingIndexes"].as_array().ok_or("ABI_MISSING_INDEX_INVALID")?.is_empty(){warnings.push("BASE_LOAD_DATA_INCOMPLETE");}
    if weather_missing{warnings.push("WEATHER_DATA_INCOMPLETE");}
    if first.hourly["unservedBaseKwh"].iter().any(|q|!q.is_zero()){warnings.push("UNSERVED_BASE_LOAD");}
    if first.hourly["chargingUnmetKwh"].iter().any(|q|!q.is_zero()){warnings.push("UNSERVED_CHARGING_DEMAND");}
    if years.iter().any(|y|y.storage.as_ref().is_some_and(|s|s["sourceLimited"]==true)){warnings.push("STORAGE_ANNUAL_SOURCE_LIMITED");}
    if price_missing{warnings.push("VALUATION_PRICE_INCOMPLETE");}
    let mut result=v["header"].as_object().ok_or("ABI_HEADER_INVALID")?.clone();
    let hourly=first.hourly.iter().map(|(k,a)|Ok((k.clone(),render(a)?))).collect::<Answer<serde_json::Map<_,_>>>()?;
    let flows=first.ledger.flows.iter().map(|((s,t),a)|crate::object([("source",SOURCES[*s].into()),("sink",SINKS[*t].into()),("energyKwhExact",Value::Array(a.iter().map(public_q).collect()))])).collect::<Vec<_>>();
    result.insert("hourly".into(),Value::Object(hourly));result.insert("sourceFlows".into(),Value::Array(flows));result.insert("models".into(),Value::Array(models));result.insert("warnings".into(),json!(warnings));
    result.insert("projection".into(),crate::object([("operatingYears",json!(years.len())),("years",Value::Array(output_years))]));
    if result["timestamps"].as_array().map(Vec::len)!=Some(axis_length){return Err("ABI_AXIS_INVALID".into());}
    check_cancel(flag)?;Ok(Value::Object(result))
}
