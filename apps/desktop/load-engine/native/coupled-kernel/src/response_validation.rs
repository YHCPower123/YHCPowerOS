//! The existing complete hourly response contract, evaluated next to the exact
//! ledger before transport. Python binds the complete DTO to this check;
//! public callers without that private evidence keep the original validator.
use crate::{exact::{self,Answer,Q,integer},wire,bus::check_cancel};
use num_bigint::BigInt;
use num_traits::Zero;
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,HashMap,HashSet},sync::atomic::AtomicBool};
const N:usize=8760;
const KEYS:[&str;12]=["baseLoadKwh","servedBaseKwh","unservedBaseKwh","chargingRequestedKwh","chargingDeliveredKwh","chargingUnmetKwh","gridImportKwh","gridExportKwh","storageChargeKwh","storageDischargeKwh","dieselGenerationKwh","dumpedKwh"];
fn bad<T>()->Answer<T>{Err("COUPLED_RESPONSE_INVALID".into())}
fn shape(v:&Value,keys:&[&str])->Answer<()>{if v.as_object().is_none_or(|o|o.len()!=keys.len()||keys.iter().any(|k|!o.contains_key(*k))){return bad();}Ok(())}
fn digits(s:&str)->bool{!s.is_empty()&&s.len()<=2000&&(s=="0"||!s.starts_with('0')&&s.bytes().all(|c|c.is_ascii_digit()))}
fn fraction_signed(v:&Value,signed:bool,cache:&mut HashMap<(bool,String,String),Q>)->Answer<Q>{
 shape(v,&["numerator","denominator"])?;
 let a=v["numerator"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;let b=v["denominator"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;
 // No extra 4096-bit admission rule: the public contract accepts canonical
 // nonnegative integers up to 2000 characters, even when unreduced.
 let key=(signed,a.to_owned(),b.to_owned());if let Some(q)=cache.get(&key){return Ok(q.clone());}
 let numerator=if signed&&a.starts_with('-'){a.len()<=2000&&a!="-0"&&digits(&a[1..])}else{digits(a)};
 if !numerator||!digits(b)||b=="0"{return bad();}
 let q=Q::new(a.parse::<BigInt>().map_err(|_|"COUPLED_RESPONSE_INVALID")?,b.parse::<BigInt>().map_err(|_|"COUPLED_RESPONSE_INVALID")?);
 if cache.len()<32768{cache.insert(key,q.clone());}Ok(q)
}
fn fraction(v:&Value,cache:&mut HashMap<(bool,String,String),Q>)->Answer<Q>{fraction_signed(v,false,cache)}
fn display(v:&Value,seen:&mut HashSet<String>)->Answer<()>{
 let s=v.as_str().ok_or("COUPLED_RESPONSE_INVALID")?;if seen.contains(s){return Ok(());}
 let Some((a,b))=s.split_once('.')else{return bad();};
 if a.len()>30||!digits(a)||b.len()!=4||!b.bytes().all(|c|c.is_ascii_digit()){return bad();}
 if seen.len()<32768{seen.insert(s.to_owned());}Ok(())
}
pub struct HourlyReference{load:Vec<Q>,imports:Vec<Q>,export:Q,included:bool}
impl HourlyReference{
 pub fn new(v:&Value)->Answer<Self>{shape(v,&["load","imports","export","chargingIncluded"])?;Ok(Self{load:wire::vector(v,"load",N)?,imports:wire::vector(v,"imports",N)?,export:wire::field(v,"export")?,included:v["chargingIncluded"].as_bool().ok_or("COUPLED_RESPONSE_INVALID")?})}
}
pub fn validate_hourly(raw:&Value,r:&HourlyReference,flag:&AtomicBool)->Answer<()>{
 shape(&raw["hourly"],&KEYS)?;let mut seen=HashSet::new();
 for key in KEYS{let a=raw["hourly"][key].as_array().filter(|a|a.len()==N).ok_or("COUPLED_RESPONSE_INVALID")?;for v in a{display(v,&mut seen)?;}}
 let rows=raw["sourceFlows"].as_array().filter(|a|a.len()<=36).ok_or("COUPLED_RESPONSE_INVALID")?;
 let mut flows=BTreeMap::new();let mut cache=HashMap::new();
 for row in rows{
  shape(row,&["source","sink","energyKwhExact"])?;
  let source=row["source"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;let sink=row["sink"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;
  if !["WIND","PV","DIESEL","STORAGE","GRID","INITIAL_STORAGE"].contains(&source)||!["BASE_LOAD","CHARGING","STORAGE","GRID","CURTAILMENT"].contains(&sink)||source=="GRID"&&["GRID","CURTAILMENT"].contains(&sink)||sink=="STORAGE"&&!["WIND","PV","GRID"].contains(&source){return bad();}
  let a=row["energyKwhExact"].as_array().filter(|a|a.len()==N).ok_or("COUPLED_RESPONSE_INVALID")?;
  let values=a.iter().map(|v|fraction(v,&mut cache)).collect::<Answer<Vec<_>>>()?;
  if flows.insert((source,sink),values).is_some(){return bad();}
 }
 let selected=|source:Option<&str>,sink:Option<&str>|flows.iter().filter(|((s,t),_)|source.is_none_or(|q|q==*s)&&sink.is_none_or(|q|q==*t)).map(|(_,v)|v).collect::<Vec<_>>();
 let columns=[selected(Some("GRID"),None),selected(None,Some("GRID")),selected(None,Some("CHARGING")),selected(None,Some("BASE_LOAD")),selected(None,Some("STORAGE")),selected(Some("STORAGE"),None),selected(Some("INITIAL_STORAGE"),None),selected(Some("DIESEL"),None),selected(None,Some("CURTAILMENT"))];
 let mut rounded:HashMap<(i128,i128),String>=HashMap::new();
 for h in 0..N{
  check_cancel(flag)?;let q=columns.iter().map(|cols|cols.iter().map(|v|v[h].clone()).sum::<Q>()).collect::<Vec<_>>();let imported=&q[0];let exported=&q[1];
  if imported>&r.imports[h]||exported>&r.export||!imported.is_zero()&&!exported.is_zero(){return bad();}
  let base=&r.load[h]-if r.included{q[2].clone()}else{integer(0)};
  let expected=[("baseLoadKwh",base.clone()),("servedBaseKwh",q[3].clone()),("unservedBaseKwh",base-&q[3]),("gridImportKwh",imported.clone()),("gridExportKwh",exported.clone()),("storageChargeKwh",q[4].clone()),("storageDischargeKwh",&q[5]+&q[6]),("dieselGenerationKwh",q[7].clone()),("dumpedKwh",q[8].clone())];
  for(key,v)in expected{if v<integer(0){return bad();}let text=if let Some(pair)=v.native_pair_for_projection(){if let Some(text)=rounded.get(&pair){text.clone()}else{let text=exact::text(&v,4)?;if rounded.len()<32768{rounded.insert(pair,text.clone());}text}}else{exact::text(&v,4)?};if raw["hourly"][key][h].as_str()!=Some(text.as_str()){return bad();}}
 }Ok(())
}
type Flows=BTreeMap<(String,String),(Q,Option<Q>)>;
struct Band{totals:BTreeMap<String,Q>,generation:BTreeMap<String,Q>,flows:Flows}
struct TailCheck{fractions:HashMap<(bool,String,String),Q>,displays:HashSet<String>}
impl TailCheck{
 fn q(&mut self,v:&Value)->Answer<Q>{fraction(v,&mut self.fractions)}
 fn signed(&mut self,v:&Value)->Answer<Q>{fraction_signed(v,true,&mut self.fractions)}
 fn display(&mut self,v:&Value)->Answer<()>{display(v,&mut self.displays)}
 fn quantities(&mut self,v:&Value,keys:&[&str])->Answer<BTreeMap<String,Q>>{shape(v,keys)?;keys.iter().map(|k|Ok((k.to_string(),self.q(&v[*k])?))).collect()}
 fn totals(&mut self,v:&Value)->Answer<BTreeMap<String,Q>>{self.quantities(v,&[KEYS.as_slice(),&["dieselFuelLiters"]].concat())}
 fn flows(&mut self,v:&Value)->Answer<Flows>{
  let a=v.as_array().filter(|a|a.len()<=36).ok_or("COUPLED_RESPONSE_INVALID")?;let mut out=BTreeMap::new();
  for row in a{shape(row,&["source","sink","energyKwhExact","purchaseValueCnyExact"])?;
   let source=row["source"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;let sink=row["sink"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;
   if !["WIND","PV","DIESEL","STORAGE","GRID","INITIAL_STORAGE"].contains(&source)||!["BASE_LOAD","CHARGING","STORAGE","GRID","CURTAILMENT"].contains(&sink)||source=="GRID"&&["GRID","CURTAILMENT"].contains(&sink)||sink=="STORAGE"&&!["WIND","PV","GRID"].contains(&source){return bad();}
   let q=self.q(&row["energyKwhExact"])?;let value=if row["purchaseValueCnyExact"].is_null(){None}else{Some(self.signed(&row["purchaseValueCnyExact"])?) };
   if out.insert((source.to_string(),sink.to_string()),(q,value)).is_some(){return bad();}
  }Ok(out)
 }
 fn bands(&mut self,v:&Value)->Answer<Vec<Band>>{
  let a=v.as_array().filter(|a|(1..=6).contains(&a.len())).ok_or("COUPLED_RESPONSE_INVALID")?;let mut seen=HashSet::new();let mut out=vec![];
  for row in a{shape(row,&["band","hoursExact","totals","generationKwh","flows","storageCyclesExact","referencePriceCnyPerKwhExact"])?;
   let name=row["band"].as_str().ok_or("COUPLED_RESPONSE_INVALID")?;if !["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY","UNCLASSIFIED","RESIDENTIAL"].contains(&name)||!seen.insert(name){return bad();}
   self.q(&row["hoursExact"])?;self.q(&row["storageCyclesExact"])?;if !row["referencePriceCnyPerKwhExact"].is_null(){self.signed(&row["referencePriceCnyPerKwhExact"])?;}
   out.push(Band{totals:self.totals(&row["totals"])?,generation:self.quantities(&row["generationKwh"],&["WIND","PV","DIESEL"])?,flows:self.flows(&row["flows"])?});
  }Ok(out)
 }
}
pub struct TailReference{header:Value,codes:Vec<String>,classification:Value,billing:Option<Value>,allocation:Value,valuation:Value,models:Value,replacement:Value}
fn classification(v:&Value)->Value{if v.is_null(){json!({"mode":"UNCLASSIFIED","sourceReferences":[]})}else{json!({"mode":v["mode"],"sourceReferences":v["sourceReferences"]})}}
impl TailReference{
 pub fn new(assets:&Value)->Answer<Self>{
  let selected=assets["statistics"]["modelCodes"].as_array().ok_or("COUPLED_RESPONSE_INVALID")?;
  let codes=["WIND","PV","STORAGE","DIESEL","CHARGING"].into_iter().filter(|code|selected.contains(&json!(code))).map(str::to_owned).collect();
  Ok(Self{header:assets["header"].clone(),codes,classification:classification(&assets["statistics"]["classification"]),billing:assets["statistics"].get("billingClassification").map(classification),allocation:assets["bus"]["allocation"].clone(),valuation:assets["statistics"]["valuationSourceIdentity"].clone(),models:assets["statistics"]["models"].clone(),replacement:assets["statistics"]["policy"]["firstReplacementYear"].clone()})
 }
}
/// Same complete public tail contract as Python validate_result. Future
/// statistical years deliberately have format/identity checks, not new annual
/// physical feasibility or source qualification requirements.
pub fn validate_tail(raw:&Value,r:&TailReference,identity:&Value,n:usize,flag:&AtomicBool)->Answer<()>{
 shape(raw,&["contractVersion","methodVersion","requestId","context","runId","inputSha256","period","timestamps","hourly","sourceFlows","models","projection","missingIndexes","warnings","numericPolicy","numericRemainders"])?;
 for key in ["contractVersion","methodVersion","context","period","timestamps","missingIndexes","numericPolicy"]{if raw[key]!=r.header[key]{return bad();}}
 if raw["requestId"]!=identity["requestId"]||raw["runId"]!=identity["requestId"]||raw["inputSha256"]!=identity["inputSha256"]||raw["numericRemainders"]!=json!([]){return bad();}
 let mut c=TailCheck{fractions:HashMap::new(),displays:HashSet::new()};
 let models=raw["models"].as_array().filter(|a|a.len()==r.codes.len()).ok_or("COUPLED_RESPONSE_INVALID")?;
 for(code,m)in r.codes.iter().zip(models){shape(m,&["modelCode","physical","actual","annualSummary"])?;if m["modelCode"]!=*code{return bad();}
  shape(&m["physical"],&["capacityKw","capacityKwh","missingIndexes"])?;c.display(&m["physical"]["capacityKw"])?;if !m["physical"]["capacityKwh"].is_null(){c.display(&m["physical"]["capacityKwh"])?;}
  let indexes=m["physical"]["missingIndexes"].as_array().ok_or("COUPLED_RESPONSE_INVALID")?;let mut prior=None;
  for i in indexes{let i=i.as_u64().filter(|i|*i<8760).ok_or("COUPLED_RESPONSE_INVALID")?;if prior.is_some_and(|p|p>=i){return bad();}prior=Some(i);}
  shape(&m["actual"],&["outputKwh","inputKwh","toSiteLoadKwh"])?;
  for key in ["outputKwh","inputKwh","toSiteLoadKwh"]{for q in m["actual"][key].as_array().filter(|a|a.len()==N).ok_or("COUPLED_RESPONSE_INVALID")?{c.display(q)?;}}
  for(i,row)in m["annualSummary"].as_array().filter(|a|a.len()==n).ok_or("COUPLED_RESPONSE_INVALID")?.iter().enumerate(){shape(row,&["year","outputKwh","inputKwh","toSiteLoadKwh"])?;if row["year"].as_u64()!=Some((i+1)as u64){return bad();}for key in ["outputKwh","inputKwh","toSiteLoadKwh"]{c.display(&row[key])?;}}
 }
 let projection=&raw["projection"];shape(projection,&["operatingYears","years","methodVersion","firstYearStatistics"])?;
 if projection["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"||projection["operatingYears"].as_u64()!=Some(n as u64){return bad();}
 let years=projection["years"].as_array().filter(|a|a.len()==n&&n>=1).ok_or("COUPLED_RESPONSE_INVALID")?;
 let basis=&projection["firstYearStatistics"];let separate=r.billing.is_some();
 let mut keys=vec!["methodVersion","classification","sourceAllocation","valuationSourceIdentity","models","modelCodes","months","storage"];if separate{keys.push("billingClassification");}shape(basis,&keys)?;
 let mut sorted=r.codes.clone();sorted.sort();
 if basis["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"||basis["classification"]!=r.classification||basis["sourceAllocation"]!=r.allocation||basis["valuationSourceIdentity"]!=r.valuation||basis["modelCodes"]!=json!(sorted){return bad();}
 if let Some(expected)=&r.billing{if &basis["billingClassification"]!=expected{return bad();}}
 let source_models=basis["models"].as_object().ok_or("COUPLED_RESPONSE_INVALID")?;let expected=r.models.as_object().ok_or("COUPLED_RESPONSE_INVALID")?;
 if source_models.keys().collect::<Vec<_>>()!=expected.keys().collect::<Vec<_>>(){return bad();}
 for(code,m)in source_models{shape(m,&["annualDegradation","consumptionMode"])?;if m["consumptionMode"]!=expected[code]["consumptionMode"]{return bad();}
  if !m["annualDegradation"].is_null()&&c.q(&m["annualDegradation"])? >=integer(1){return bad();}
  let modes=if matches!(r.header["contractVersion"].as_str(),Some("1.4.0"|"1.5.0")){vec!["ONSITE","FULL_EXPORT","ONSITE_CURTAIL"]}else{vec!["ONSITE","FULL_EXPORT"]};if !modes.iter().any(|s|m["consumptionMode"]==*s){return bad();}
 }
 let saved=basis["months"].as_array().filter(|a|a.len()==12).ok_or("COUPLED_RESPONSE_INVALID")?;
 let first=years[0]["months"].as_array().filter(|a|a.len()==12).ok_or("COUPLED_RESPONSE_INVALID")?;
 for(a,b)in saved.iter().zip(first){let mut keys=vec!["month","bands"];if separate{keys.push("billingDeliveredKwhByBand");}shape(a,&keys)?;if a["month"]!=b["month"]||a["bands"]!=b["bands"]||separate&&a["billingDeliveredKwhByBand"]!=b["billingDeliveredKwhByBand"]{return bad();}}
 if !basis["storage"].is_null(){
  let s=&basis["storage"];let mut keys=vec!["initialSoh","firstCycles","firstChargeKwh","firstDischargeKwh","initialInventoryDischargeKwh","repeatChargeBySourceKwh","repeatDischargeKwh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"];if s.get("firstReplacementYear").is_some(){keys.push("firstReplacementYear");}shape(s,&keys)?;
  if s["firstReplacementYear"]!=r.replacement{return bad();}
  for(key,value)in s.as_object().unwrap(){match key.as_str(){"firstReplacementYear"=>{if value.as_u64().is_none_or(|v|v<2||v>n as u64){return bad();}},"replacementMode"=>{if !["SOH_THRESHOLD","CUMULATIVE_EFC"].iter().any(|s|value==*s){return bad();}},"repeatChargeBySourceKwh"=>{c.quantities(value,&["WIND","PV","GRID"])?;},_=>{c.q(value)?;}}}
 }
 let mut months=Vec::new();for t in r.header["timestamps"].as_array().ok_or("COUPLED_RESPONSE_INVALID")?{let t=t.as_str().ok_or("COUPLED_RESPONSE_INVALID")?;let m=t.get(..7).ok_or("COUPLED_RESPONSE_INVALID")?;if !months.contains(&m){months.push(m);}}if months.len()!=12{return bad();}
 for(i,year)in years.iter().enumerate(){check_cancel(flag)?;shape(year,&["year","months","storage","basis"])?;
  if year["year"].as_u64()!=Some((i+1)as u64)||year["basis"]!=if i==0{"FIRST_YEAR_ACTUAL"}else{"FIRST_YEAR_BAND_STATISTICS"}{return bad();}
  if year["storage"].is_null(){if r.codes.iter().any(|s|s=="STORAGE"){return bad();}}
  else{if !r.codes.iter().any(|s|s=="STORAGE"){return bad();}let s=&year["storage"];let quantity_keys=["startSohExact","endSohExact","energyFactorExact","cyclesExact","cumulativeCyclesExact","initialInventoryDischargeKwhExact"];shape(s,&[quantity_keys.as_slice(),&["replacedAtStart","replacementNextYear"]].concat())?;
   let q=c.quantities(&Value::Object(quantity_keys.iter().map(|k|(k.to_string(),s[*k].clone())).collect()),&quantity_keys)?;if q["endSohExact"]>q["startSohExact"]||q["startSohExact"]>integer(1)||s["replacedAtStart"].as_bool().is_none()||s["replacementNextYear"].as_bool().is_none(){return bad();}
  }
  for(template,m)in months.iter().zip(year["months"].as_array().filter(|a|a.len()==12).ok_or("COUPLED_RESPONSE_INVALID")?){
   let mut keys=vec!["month","totals","generationKwh","flows","bands"];if separate{keys.push("billingDeliveredKwhByBand");}shape(m,&keys)?;
   let y=template[..4].parse::<usize>().map_err(|_|"COUPLED_RESPONSE_INVALID")?+i;if m["month"]!=format!("{y:04}{}",&template[4..]){return bad();}
   let totals=c.totals(&m["totals"])?;let generation=c.quantities(&m["generationKwh"],&["WIND","PV","DIESEL"])?;let flows=c.flows(&m["flows"])?;let bands=c.bands(&m["bands"])?;
   if separate{
    for key in totals.keys(){if bands.iter().map(|b|b.totals[key].clone()).sum::<Q>()!=totals[key]{return bad();}}
    for key in generation.keys(){if bands.iter().map(|b|b.generation[key].clone()).sum::<Q>()!=generation[key]{return bad();}}
    let mut actual:Flows=BTreeMap::new();for b in &bands{for(pair,(q,value))in &b.flows{let (a,v)=actual.entry(pair.clone()).or_insert((integer(0),Some(integer(0))));*a+=q;*v=match(v.as_ref(),value){(Some(a),Some(b))=>Some(a+b),_=>None};}}
    if actual!=flows{return bad();}
    let bill=m["billingDeliveredKwhByBand"].as_object().filter(|a|(1..=6).contains(&a.len())).ok_or("COUPLED_RESPONSE_INVALID")?;let mut sum=integer(0);
    for(key,q)in bill{if !["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY","UNCLASSIFIED"].contains(&key.as_str()){return bad();}sum+=c.q(q)?;}if sum!=totals["chargingDeliveredKwh"]{return bad();}
   }
   if i>0{continue;}
   let total=|source:Option<&str>,sink:Option<&str>|flows.iter().filter(|((s,t),_)|source.is_none_or(|q|q==s)&&sink.is_none_or(|q|q==t)).map(|(_,v)|v.0.clone()).sum::<Q>();
   for(s,q)in &generation{if total(Some(s),None)!=*q{return bad();}}
   let expected=[("servedBaseKwh",total(None,Some("BASE_LOAD"))),("gridImportKwh",total(Some("GRID"),None)),("gridExportKwh",total(None,Some("GRID"))),("storageChargeKwh",total(None,Some("STORAGE"))),("storageDischargeKwh",total(Some("STORAGE"),None)+total(Some("INITIAL_STORAGE"),None)),("dumpedKwh",total(None,Some("CURTAILMENT"))),("dieselGenerationKwh",generation["DIESEL"].clone())];
   if expected.iter().any(|(k,q)|totals[*k]!=*q)||&totals["servedBaseKwh"]+&totals["unservedBaseKwh"]!=totals["baseLoadKwh"]||&totals["chargingDeliveredKwh"]+&totals["chargingUnmetKwh"]!=totals["chargingRequestedKwh"]{return bad();}
  }
 }
 let warnings=raw["warnings"].as_array().ok_or("COUPLED_RESPONSE_INVALID")?;let mut seen=HashSet::new();for w in warnings{let w=w.as_str().ok_or("COUPLED_RESPONSE_INVALID")?;if !["BASE_LOAD_DATA_INCOMPLETE","WEATHER_DATA_INCOMPLETE","UNSERVED_BASE_LOAD","UNSERVED_CHARGING_DEMAND","VALUATION_PRICE_INCOMPLETE"].contains(&w)||!seen.insert(w){return bad();}}
 Ok(())
}
pub fn receipt(raw:&Value,input_sha:&Value)->Answer<Value>{
 let bytes=serde_json::to_vec(raw).map_err(|_|"COUPLED_RESPONSE_INVALID")?;
 Ok(json!({"methodVersion":"COUPLED_COMPLETE_RESPONSE_CHECK_V1","inputSha256":input_sha,"sha256":format!("{:x}",Sha256::digest(bytes))}))
}
