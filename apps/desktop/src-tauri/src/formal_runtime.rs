//! Fixed local cable/PV operations. No platform writes, product selection or defaults.
use sha2::Digest;
use serde_json::Value;
use std::{collections::{BTreeMap,BTreeSet},fs,path::Path,sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}}};

const MEMBERS:[&str;6]=["yhc_cable/__init__.py","yhc_cable/core.py","yhc_pv_formal/__init__.py","yhc_pv_formal/__main__.py","yhc_pv_formal/contract.py","yhc_pv_formal/core.py"];
const STORAGE_MEMBERS:[&str;13]=["yhc_storage/__init__.py","yhc_storage/__main__.py","yhc_storage/contract.py","yhc_storage/numeric.py","yhc_storage/opportunity.py","yhc_storage/dispatch.py","yhc_storage/tiers.py","yhc_storage/highs.py","yhc_storage/estimate.py","yhc_storage/window_budget.py","yhc_storage_formal/__init__.py","yhc_storage_formal/core.py","yhc_storage_formal/lifecycle.py"];
const WIND_MEMBERS:[&str;4]=["yhc_wind_formal/__init__.py","yhc_wind_formal/contract.py","yhc_wind_formal/core.py","yhc_wind_formal/lifecycle.py"];
const CHARGING_MEMBERS:[&str;3]=["yhc_charging_formal/__init__.py","yhc_charging_formal/contract.py","yhc_charging_formal/core.py"];
const DIESEL_MEMBERS:[&str;3]=["yhc_diesel_formal/__init__.py","yhc_diesel_formal/contract.py","yhc_diesel_formal/core.py"];
const COUPLED_MEMBERS:[&str;13]=["yhc_coupled_formal/__init__.py","yhc_coupled_formal/contract.py","yhc_coupled_formal/core.py","yhc_coupled_formal/adapters.py","yhc_coupled_formal/energy.py","yhc_coupled_formal/source_ledger.py","yhc_coupled_formal/lifecycle.py","yhc_finance/__init__.py","yhc_finance/contract.py","yhc_finance/core.py","yhc_finance/statements.py","yhc_finance/metrics.py","yhc_finance/capability.py"];
const RESIDENT_MEMBERS:[&str;3]=["yhc_coupled_formal/resident_kernel.py","yhc_coupled_formal/resident_host.py","yhc_coupled_formal/resident_validation.py"];
const OPS:[&str;8]=["CABLE_LOSS_REFERENCE_V1","PV_FORMAL_FIRST_YEAR_V1","STORAGE_FORMAL_FIRST_YEAR_V1","WIND_FORMAL_FIRST_YEAR_V1","CHARGING_FORMAL_FIRST_YEAR_V1","DIESEL_FORMAL_FIRST_YEAR_V1","COUPLED_FORMAL_FIRST_YEAR_V1","MODEL_FINANCIAL_STATEMENTS_V1"];
fn invalid()->String{"FORMAL_RESPONSE_INVALID".into()}
fn fields(v:&Value,names:&[&str])->bool{v.as_object().is_some_and(|o|o.len()==names.len()&&names.iter().all(|n|o.contains_key(*n)))}
// Legacy physical responses remain readable. A present exact export is never
// stripped or treated as an unvalidated extension; it has its own closed schema.
fn settlement_rational(v:&Value,signed:bool)->bool{
 let integer=|value:&Value,negative:bool|value.as_str().is_some_and(|s|{
  let raw=if negative{s.strip_prefix('-').unwrap_or(s)}else{s};
  !raw.is_empty()&&s.len()<=2000&&(raw.len()==1||!raw.starts_with('0'))&&raw.bytes().all(|b|b.is_ascii_digit())&&s!="-0"
 });
 fields(v,&["numerator","denominator"])&&integer(&v["numerator"],signed)&&integer(&v["denominator"],false)&&v["denominator"]!="0"
}
fn settlement_fields(v:&Value,names:&[&str],p:&Value,op:&str)->bool{
 let Some(s)=v.get("settlementBasis")else{return fields(v,names);};
 let mut outer=names.to_vec();outer.push("settlementBasis");
 if !fields(v,&outer)||s["contractVersion"]!="1.0.0"{return false;}
 let (keys,quantities,years)=match op{
  "PV_FORMAL_FIRST_YEAR_V1"=>(vec!["contractVersion","generationKwhExact","loadKwhExact","yearFactors"],vec!["generationKwhExact"],if p["contractVersion"]=="1.0.0"{Some(1)}else{p["projection"]["operatingYears"].as_u64()}),
  "WIND_FORMAL_FIRST_YEAR_V1"=>(vec!["contractVersion","generationKwhExact","loadKwhExact","yearFactors"],vec!["generationKwhExact"],p["lifecycle"]["operatingYears"].as_u64()),
  "STORAGE_FORMAL_FIRST_YEAR_V1"=>(vec!["contractVersion","timestamps","gridChargeKwhExact","loadDischargeKwhExact","repeatableAdjustments","yearFactors"],vec!["gridChargeKwhExact","loadDischargeKwhExact"],p["lifecycle"]["operatingYears"].as_u64()),
  "CHARGING_FORMAL_FIRST_YEAR_V1"=>(vec!["contractVersion","gridChargeKwhExact","deliveredKwhExact"],vec!["gridChargeKwhExact","deliveredKwhExact"],None),
  "DIESEL_FORMAL_FIRST_YEAR_V1"=>(vec!["contractVersion","fuelLitersExact","toLoadKwhExact"],vec!["fuelLitersExact","toLoadKwhExact"],None),
  _=>return false
 };
 if !fields(s,&keys)||quantities.iter().any(|key|s[key].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|n|!settlement_rational(n,false)))){return false;}
 if keys.contains(&"yearFactors")&&s["yearFactors"].as_array().is_none_or(|a|a.is_empty()||Some(a.len() as u64)!=years||a.iter().any(|n|!settlement_rational(n,false))){return false;}
 if keys.contains(&"loadKwhExact")&&s["loadKwhExact"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|n|!n.is_null()&&!settlement_rational(n,false))){return false;}
 if op==OPS[2]{
  if s["timestamps"]!=p["input"]["timestamps"]||s["timestamps"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|t|!t.is_string())){return false;}
  let Some(rows)=s["repeatableAdjustments"].as_array().filter(|a|a.len()<=8760)else{return false;};let mut previous=None;
  for row in rows{
   let Some(i)=row["index"].as_u64().filter(|i|*i<8760)else{return false;};
   if !fields(row,&["index","gridChargeDelta","loadDischargeDelta"])||previous.is_some_and(|n|n>=i)||["gridChargeDelta","loadDischargeDelta"].iter().any(|k|!settlement_rational(&row[k],true)){return false;}previous=Some(i);
  }
 }
 true
}
fn uuid(v:&Value)->bool{v.as_str().is_some_and(|s|uuid::Uuid::parse_str(s).is_ok_and(|id|id.to_string()==s))}
fn decimal(v:&Value,places:usize,signed:bool)->bool{
 v.as_str().is_some_and(|s|{let raw=if signed{s.strip_prefix('-').unwrap_or(s)}else{s};let p=raw.split('.').collect::<Vec<_>>();
  p.len()<=2&&!p[0].is_empty()&&p[0].len()<=64&&(p[0].len()==1||!p[0].starts_with('0'))&&p[0].bytes().all(|b|b.is_ascii_digit())
  &&(p.len()==1||!p[1].is_empty()&&p[1].len()<=places&&p[1].bytes().all(|b|b.is_ascii_digit()))})
}

#[derive(Default)]
pub(crate) struct FormalJobs{jobs:Mutex<BTreeMap<String,(String,Arc<AtomicBool>)>>}
impl FormalJobs{
 pub(crate) fn begin(&self,owner:&str,id:&str)->Result<Arc<AtomicBool>,String>{
  if owner.is_empty()||owner.len()>128||!uuid(&serde_json::json!(id)){return Err("FORMAL_REQUEST_INVALID".into());}
  let mut jobs=self.jobs.lock().map_err(|_|"FORMAL_TASK_STATE_FAILED")?;
  let flag=Arc::new(AtomicBool::new(false));
  if let Some((_,previous))=jobs.insert(owner.to_owned(),(id.to_owned(),flag.clone())){previous.store(true,Ordering::Release);}
  Ok(flag)
 }
 pub(crate) fn current(&self,owner:&str,flag:&Arc<AtomicBool>)->Result<bool,String>{
  Ok(!flag.load(Ordering::Acquire)&&self.jobs.lock().map_err(|_|"FORMAL_TASK_STATE_FAILED")?.get(owner).is_some_and(|(_,value)|Arc::ptr_eq(value,flag)))
 }
 pub(crate) fn finish(&self,owner:&str,flag:&Arc<AtomicBool>)->Result<(),String>{
  let mut jobs=self.jobs.lock().map_err(|_|"FORMAL_TASK_STATE_FAILED")?;
  if jobs.get(owner).is_some_and(|(_,value)|Arc::ptr_eq(value,flag)){jobs.remove(owner);}Ok(())
 }
 pub(crate) fn cancel(&self,owner:&str,id:Option<&str>)->Result<(),String>{
  let mut jobs=self.jobs.lock().map_err(|_|"FORMAL_TASK_STATE_FAILED")?;
  if jobs.get(owner).is_some_and(|(request,_)|id.is_none_or(|id|id==request)){
   if let Some((_,flag))=jobs.remove(owner){flag.store(true,Ordering::Release);}
  }Ok(())
 }
 pub(crate) fn cancel_all(&self)->Result<(),String>{
  let mut jobs=self.jobs.lock().map_err(|_|"FORMAL_TASK_STATE_FAILED")?;for (_,flag) in jobs.values(){flag.store(true,Ordering::Release);}jobs.clear();Ok(())
 }
}

pub(crate) fn validate_envelope(request:&Value)->Result<(),String>{
 let mut envelope_fields=vec!["protocolVersion","requestId","operation","payload"];
 if let Some(b)=request.get("financialBinding"){if request["operation"]!=OPS[7]{return Err("FORMAL_REQUEST_INVALID".into());}crate::financial_capability::validate_binding_shape(b)?;envelope_fields.push("financialBinding");}
 if !fields(request,&envelope_fields)||request["protocolVersion"]!=1||!uuid(&request["requestId"])
  ||request["operation"].as_str().is_none_or(|op|!OPS.contains(&op))||!request["payload"].is_object()
  ||request["operation"]!=OPS[0]&&request["payload"]["requestId"]!=request["requestId"]
  ||serde_json::to_vec(request).map_err(|_|"FORMAL_REQUEST_INVALID")?.len()>16*1024*1024
  ||request["operation"]!=OPS[0]&&!valid_pv_context(&request["payload"]["context"])
  ||(request["operation"]==OPS[2]||request["operation"]==OPS[3]||request["operation"]==OPS[4]||request["operation"]==OPS[5]||request["operation"]==OPS[6])&&request["payload"]["context"]["scope"]!="TOOL"{return Err("FORMAL_REQUEST_INVALID".into());}
 if request["operation"]==OPS[6]{validate_coupled_input(&request["payload"])?;}
 if request["operation"]==OPS[7]{validate_financial_input(&request["payload"])?;}Ok(())
}

pub(crate) fn coupled_child_request(model:&Value)->Result<Value,String>{
 let op=match model["modelCode"].as_str(){Some("PV")=>OPS[1],Some("STORAGE")=>OPS[2],Some("WIND")=>OPS[3],Some("CHARGING")=>OPS[4],Some("DIESEL")=>OPS[5],_=>return Err("FORMAL_REQUEST_INVALID".into())};
 let renewable=matches!(model["modelCode"].as_str(),Some("WIND"|"PV"));
 if !fields(model,if renewable{&["modelCode","input","consumptionMode"]}else{&["modelCode","input"]})
  ||renewable&&!matches!(model["consumptionMode"].as_str(),Some("ONSITE"|"FULL_EXPORT"|"ONSITE_CURTAIL")){return Err("FORMAL_REQUEST_INVALID".into());}
 Ok(serde_json::json!({"protocolVersion":1,"requestId":model["input"]["requestId"],"operation":op,"payload":model["input"]}))
}
// The new wrapper delegates original checks; it does not grant a nested model
// a bypass around project precision or exact published weather geometry.
pub(crate) fn bind_execution_sources(db:&rusqlite::Connection,request:&mut Value)->Result<(),String>{
 crate::financial_capability::verify_request(db,request)?;
 if request["operation"]==OPS[6]{
  validate_envelope(request)?;
  for model in request["payload"]["models"].as_array_mut().ok_or("FORMAL_REQUEST_INVALID")?{
   let mut child=coupled_child_request(model)?;
   validate_project_source_overrides(db,&child)?;bind_published_geometry(db,&mut child)?;
   model["input"]=child["payload"].clone();
  }
  return Ok(());
 }
 validate_project_source_overrides(db,request)?;bind_published_geometry(db,request)
}
fn validate_coupled_input(p:&Value)->Result<(),String>{
 let bad=||"FORMAL_REQUEST_INVALID".to_owned();
 let mut names=vec!["contractVersion","requestId","context","profile","overrides","location","period","timestamps","baseLoadKwh","gridImportLimitKw","gridExportLimitKw","chargingIncludedInBaseLoad","valuation","models"];
 if matches!(p["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){names.push("numericPolicy");crate::coupled_resident::validate_policy(&p["numericPolicy"])?;}
 if matches!(p["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){names.push("statisticalBasis");if !statistical_request_basis(&p["statisticalBasis"],&p["context"]){return Err(bad());}}
 if let Some(y)=p["statisticalBasis"].get("storageFirstReplacementYear"){let n=p["overrides"].get("operatingYears").unwrap_or(&p["profile"]["configuration"]["parameters"]["operatingYears"]);if y.as_u64().zip(n.as_u64()).is_none_or(|(y,n)|y<2||y>n)||p["models"].as_array().is_none_or(|a|!a.iter().any(|m|m["modelCode"]=="STORAGE")){return Err(bad());}}
 if p["statisticalBasis"].get("billingClassification").is_some()&&(p["contractVersion"]!="1.5.0"||p["models"].as_array().is_none_or(|a|!a.iter().any(|m|m["modelCode"]=="CHARGING"))){return Err(bad());}
 if matches!(p["contractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0")){names.push("monthlyGridImportLimitKw");}
 if p.get("climateOverride").is_some(){names.push("climateOverride");}
 if !fields(p,&names)
  ||!matches!(p["contractVersion"].as_str(),Some("1.0.0"|"1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||!uuid(&p["context"]["sessionId"])||!p["chargingIncludedInBaseLoad"].is_boolean()
  ||!fields(&p["period"],&["start","endExclusive"])||!fields(&p["location"],&["provinceObjectId","cityObjectId","countyObjectId"])
  ||["gridImportLimitKw","gridExportLimitKw"].iter().any(|k|!decimal(&p[k],24,false))
  ||p["timestamps"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!v.is_string()))
  ||p["baseLoadKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!v.is_null()&&!decimal(v,24,false))){return Err(bad());}
 if matches!(p["contractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0")){
  let months=p["timestamps"].as_array().ok_or_else(bad)?.iter().map(|t|t.as_str().and_then(|s|s.get(..7)).ok_or_else(bad)).collect::<Result<BTreeSet<_>,_>>()?;
  let limits=p["monthlyGridImportLimitKw"].as_object().ok_or_else(bad)?;
  if months.len()!=12||limits.len()!=12||limits.iter().any(|(m,q)|!months.contains(m.as_str())||!decimal(q,24,false)){return Err(bad());}
 }
 if let Some(c)=p.get("climateOverride"){
  if !fields(c,&["origin","series"])||c["origin"]!="USER_INPUT"{return Err(bad());}
  let series=c["series"].as_object().filter(|s|!s.is_empty()&&s.len()<=3).ok_or_else(bad)?;
  for(k,v)in series{if !["ghi_w_m2","wind_speed_m_s","temperature_c"].contains(&k.as_str())||v.as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!v.is_null()&&!decimal(v,24,true))){return Err(bad());}}
 }
 if !p["valuation"].is_null(){let v=&p["valuation"];let mut keys=vec!["sourceIdentity","priceCnyPerKwh"];if v.get("renewableStoragePricesCnyPerKwh").is_some(){if p["contractVersion"]!="1.5.0"||v["renewableStoragePricesCnyPerKwh"].as_object().is_none_or(|o|o.is_empty()||o.iter().any(|(k,q)|!matches!(k.as_str(),"PV"|"WIND")||!decimal(q,24,true)||p["models"].as_array().is_none_or(|a|!a.iter().any(|m|m["modelCode"]==*k)))){return Err(bad());}keys.push("renewableStoragePricesCnyPerKwh");}if !fields(v,&keys)||v["sourceIdentity"].as_str().is_none_or(|s|s.trim().is_empty()||s.len()>2000)
  ||v["priceCnyPerKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|x|!x.is_null()&&!decimal(x,24,true)&&!settlement_rational(x,true))){return Err(bad());}}
 for key in ["provinceObjectId","cityObjectId","countyObjectId"]{if !p["location"][key].is_null()&&!uuid(&p["location"][key]){return Err(bad());}}
 if !p["location"]["countyObjectId"].is_null()&&p["location"]["cityObjectId"].is_null()||!p["location"]["cityObjectId"].is_null()&&p["location"]["provinceObjectId"].is_null(){return Err(bad());}
 let overrides=p["overrides"].as_object().ok_or_else(bad)?;
 for(key,value)in overrides{let valid=match key.as_str(){"operatingYears"=>value.as_u64().is_some_and(|n|(1..=9007199254740991).contains(&n)),"discountRate"=>crate::simulation_presets::valid_coupled_ratio(value),"sourceAllocation"=>matches!(value.as_str(),Some("WIND_FIRST"|"PV_FIRST"|"BALANCED")),_=>false};if !valid{return Err(bad());}}
 let models=p["models"].as_array().filter(|a|!a.is_empty()&&a.len()<=5).ok_or_else(bad)?;let mut seen=BTreeSet::new();
 for model in models{
  if model["consumptionMode"]=="ONSITE_CURTAIL"&&!matches!(p["contractVersion"].as_str(),Some("1.4.0"|"1.5.0")){return Err(bad());}
  let child=coupled_child_request(model)?;validate_envelope(&child)?;
  if !seen.insert(model["modelCode"].as_str().ok_or_else(bad)?)||child["payload"]["context"]!=p["context"]{return Err(bad());}
  let body=if model["modelCode"]=="STORAGE"{&child["payload"]["input"]}else{&child["payload"]};
  if body["period"]!=p["period"]||body["timestamps"]!=p["timestamps"]{return Err(bad());}
 }
 // Resident sources are fully hashed once into the owned exact preimage.
 // Repeated envelope checks still enforce every original number-admission rule
 // but do not allocate and serialize another multi-megabyte tagged tree.
 if matches!(p["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){validate_coupled_identity_numbers(p)?;}else{coupled_request_hash(p)?;}
 Ok(())
}
fn validate_coupled_identity_numbers(v:&Value)->Result<(),String>{
 match v{
  Value::Number(n)=>{if n.is_f64(){if !n.as_f64().is_some_and(f64::is_finite){return Err(invalid());}}else if let Some(i)=n.as_i64(){if i.unsigned_abs()>9007199254740991{return Err(invalid());}}else if n.as_u64().is_none_or(|i|i>9007199254740991){return Err(invalid());}},
  Value::Array(a)=>for v in a{validate_coupled_identity_numbers(v)?;},
  Value::Object(o)=>for v in o.values(){validate_coupled_identity_numbers(v)?;},_=>{}
 }Ok(())
}

const FINANCIAL_SCOPES:[&str;6]=["WIND","PV","DIESEL","STORAGE","CHARGING","COMMON"];
const FINANCIAL_METRICS:[&str;8]=["projectIrr","equityIrr","projectPayback","equityPayback","projectNpv","equityNpv","projectDynamicPayback","equityDynamicPayback"];
fn financial_number(v:&Value,nullable:bool,signed:bool,ratio:bool)->bool{
 if v.is_null(){return nullable;}let Some(s)=v.as_str().filter(|s|s.len()<=2000)else{return false;};
 let raw=if signed{s.strip_prefix('-').unwrap_or(s)}else{s};let pieces=raw.split('.').collect::<Vec<_>>();
 if pieces.len()>2||pieces[0].is_empty()||pieces[0].len()>1&&pieces[0].starts_with('0')||pieces.iter().any(|p|p.is_empty()||!p.bytes().all(|b|b.is_ascii_digit())){return false;}
 !ratio||pieces[0]=="0"||pieces[0]=="1"&&pieces.get(1).is_none_or(|p|p.bytes().all(|b|b==b'0'))
}
fn financial_positive(v:&Value)->bool{financial_number(v,false,false,false)&&v.as_str().unwrap().bytes().any(|b|matches!(b,b'1'..=b'9'))}
fn financial_count(v:&Value,nullable:bool,limit:u64)->bool{v.is_null()&&nullable||v.as_u64().is_some_and(|n|(1..=limit).contains(&n))}
fn financial_not_above(a:&Value,b:&Value)->bool{
 if a.is_null()||b.is_null(){return true;}
 let parts=|v:&Value|{let mut p=v.as_str().unwrap().split('.');(p.next().unwrap().to_owned(),p.next().unwrap_or("").trim_end_matches('0').to_owned())};
 let(x,mut xf)=parts(a);let(y,mut yf)=parts(b);let width=xf.len().max(yf.len());xf.extend(std::iter::repeat_n('0',width-xf.len()));yf.extend(std::iter::repeat_n('0',width-yf.len()));
 (x.len(),&x,xf)<=(y.len(),&y,yf)
}
fn coupled_identity_tree(v:&Value)->Result<Value,String>{Ok(match v{
  Value::Null=>serde_json::json!(["null"]),
  Value::Bool(b)=>serde_json::json!(["bool",b]),
  Value::String(s)=>serde_json::json!(["text",s]),
  Value::Number(n)=>{
   if n.is_f64(){let x=n.as_f64().filter(|x|x.is_finite()).ok_or_else(invalid)?;serde_json::json!(["float64",format!("{:016x}",x.to_bits())])}
   else if let Some(i)=n.as_i64(){if i.unsigned_abs()>9007199254740991{return Err(invalid());}serde_json::json!(["integer",i.to_string()])}
   else{let i=n.as_u64().filter(|x|*x<=9007199254740991).ok_or_else(invalid)?;serde_json::json!(["integer",i.to_string()])}
  },
  Value::Array(a)=>serde_json::json!(["array",a.iter().map(coupled_identity_tree).collect::<Result<Vec<_>,_>>()?]),
  Value::Object(o)=>{let mut keys=o.keys().collect::<Vec<_>>();keys.sort();let rows=keys.into_iter().map(|k|Ok(serde_json::json!([k,coupled_identity_tree(&o[k])?]))).collect::<Result<Vec<_>,String>>()?;serde_json::json!(["object",rows])}
 })}
/// Emit the exact original tagged JSON preimage without building/cloning its tree.
fn write_coupled_identity<W:std::io::Write>(value:&Value,w:&mut W)->Result<(),String>{
 fn bytes<W:std::io::Write>(w:&mut W,b:&[u8])->Result<(),String>{w.write_all(b).map_err(|_|invalid())}
 fn text<W:std::io::Write>(w:&mut W,s:&str)->Result<(),String>{serde_json::to_writer(w,s).map_err(|_|invalid())}
 match value{
  Value::Null=>bytes(w,b"[\"null\"]")?,
  Value::Bool(v)=>bytes(w,if *v{b"[\"bool\",true]"}else{b"[\"bool\",false]"})?,
  Value::String(v)=>{bytes(w,b"[\"text\",")?;text(w,v)?;bytes(w,b"]")?;},
  Value::Number(n)=>{
   if n.is_f64(){let v=n.as_f64().filter(|v|v.is_finite()).ok_or_else(invalid)?;bytes(w,b"[\"float64\",")?;text(w,&format!("{:016x}",v.to_bits()))?;}
   else{let v=if let Some(i)=n.as_i64(){if i.unsigned_abs()>9007199254740991{return Err(invalid());}i.to_string()}else{n.as_u64().filter(|i|*i<=9007199254740991).ok_or_else(invalid)?.to_string()};bytes(w,b"[\"integer\",")?;text(w,&v)?;}
   bytes(w,b"]")?;
  },
  Value::Array(a)=>{bytes(w,b"[\"array\",[")?;for(i,v)in a.iter().enumerate(){if i>0{bytes(w,b",")?;}write_coupled_identity(v,w)?;}bytes(w,b"]]")?;},
  Value::Object(o)=>{bytes(w,b"[\"object\",[")?;let mut keys=o.keys().collect::<Vec<_>>();keys.sort();for(i,k)in keys.iter().enumerate(){if i>0{bytes(w,b",")?;}bytes(w,b"[")?;text(w,k)?;bytes(w,b",")?;write_coupled_identity(&o[*k],w)?;bytes(w,b"]")?;}bytes(w,b"]]")?;}
 }Ok(())
}
fn resident_preimage_bytes(value:&Value)->Result<Vec<u8>,String>{
 let mut bytes=Vec::with_capacity(65536);write_coupled_identity(value,&mut bytes)?;Ok(bytes)
}
fn coupled_canonical_hash(value:&Value)->Result<String,String>{
 struct Sink(sha2::Sha256);
 impl std::io::Write for Sink{fn write(&mut self,b:&[u8])->std::io::Result<usize>{self.0.update(b);Ok(b.len())}fn flush(&mut self)->std::io::Result<()>{Ok(())}}
 let mut writer=std::io::BufWriter::with_capacity(65536,Sink(sha2::Sha256::new()));write_coupled_identity(value,&mut writer)?;
 let sink=writer.into_inner().map_err(|_|invalid())?;Ok(format!("{:x}",sink.0.finalize()))
}
pub(crate) fn coupled_request_hash(payload:&Value)->Result<String,String>{
 if payload["contractVersion"]=="1.1.0"{
  crate::coupled_resident::validate_policy(&payload["numericPolicy"])?;
  let mut legacy=payload.clone();legacy.as_object_mut().ok_or_else(invalid)?.remove("numericPolicy");legacy["contractVersion"]="1.0.0".into();
  return coupled_canonical_hash(&serde_json::json!({"sourceInputSha256":coupled_request_hash(&legacy)?,"numericPolicy":payload["numericPolicy"]}));
 }
 coupled_canonical_hash(&normalized_coupled_input(payload)?)
}
fn normalized_coupled_input(payload:&Value)->Result<Value,String>{
 let mut n=payload.clone();n.as_object_mut().ok_or_else(invalid)?.remove("requestId");
 let overrides=n["overrides"].as_object_mut().ok_or_else(invalid)?;overrides.remove("discountRate");overrides.remove("operatingYears");
 let codes=["WIND","PV","STORAGE","DIESEL","CHARGING"];
 let models=n["models"].as_array_mut().ok_or_else(invalid)?;
 models.sort_by_key(|m|codes.iter().position(|c|m["modelCode"]==*c).unwrap_or(usize::MAX));
 for model in models{
  let code=model["modelCode"].as_str().filter(|c|codes.contains(c)).ok_or_else(invalid)?.to_owned();
  let input=model["input"].as_object_mut().ok_or_else(invalid)?;input.remove("requestId");
  let key=if code=="PV"{Some("projection")}else if code=="WIND"||code=="STORAGE"{Some("lifecycle")}else{None};
  if let Some(o)=key.and_then(|k|input.get_mut(k)).and_then(Value::as_object_mut){o.remove("operatingYears");}
 }
 Ok(n)
}

/// First-year source compatibility only; does not alter the public Run hash.
/// Session/request identity, horizon and the declared PV capacity slot may differ.
pub(crate) fn same_saved_first_sources(saved:&Value,current:&Value)->Result<bool,String>{
 if !matches!(saved["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"))||current["numericPolicy"]!=saved["numericPolicy"]{return Ok(false);}
 fn source(v:&Value)->Result<Value,String>{let mut value=normalized_coupled_input(v)?;
  let object=value.as_object_mut().ok_or_else(invalid)?;object.remove("numericPolicy");object.remove("statisticalBasis");object.insert("contractVersion".into(),"1.0.0".into());
  value["context"].as_object_mut().ok_or_else(invalid)?.remove("sessionId");
  for model in value["models"].as_array_mut().ok_or_else(invalid)?{
   if let Some(c)=model["input"]["context"].as_object_mut(){c.remove("sessionId");}
   if model["modelCode"]=="PV"{model["input"].as_object_mut().ok_or_else(invalid)?.remove("installedCapacityKw");if let Some(p)=model["input"]["projection"].as_object_mut(){p.remove("annualDegradationRatio");}}if model["modelCode"]=="STORAGE"{if let Some(p)=model["input"]["lifecycle"].as_object_mut(){for k in ["cyclesPerPercent","cycleLife","replacementMode","sohThreshold"]{p.remove(k);}}}
  }Ok(value)
 }
 Ok(source(saved)?==source(current)?)
}

/// Immutable exact preimage owned by a verified resident source epoch. Only the
/// declared capacity text slot is incremental; the original encoder is retained
/// for independent complete-record checks and all older operations.
/// One immutable generic source epoch; only the existing capacity slots change.
pub(crate) struct CoupledCapacityIdentity{prefix:sha2::Sha256,slots:Vec<(String,Vec<u8>)>,policy:Value,statistical:bool}
impl CoupledCapacityIdentity{
 pub(crate) fn prepare(payload:&Value)->Result<Self,String>{
  if !matches!(payload["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){return Err(invalid());}crate::coupled_resident::validate_policy(&payload["numericPolicy"])?;
  let statistical=payload["contractVersion"]!="1.1.0";let mut source=payload.clone();if !statistical{source.as_object_mut().ok_or_else(invalid)?.remove("numericPolicy");source["contractVersion"]="1.0.0".into();}
  let mut normalized=normalized_coupled_input(&source)?;let mut markers=Vec::new();
  for model in normalized["models"].as_array_mut().ok_or_else(invalid)?{
   let code=model["modelCode"].as_str().ok_or_else(invalid)?.to_owned();
   if let Some(key)=match code.as_str(){"PV"=>Some("installedCapacityKw"),"WIND"=>Some("capacityKw"),"STORAGE"=>Some("capacityKwh"),_=>None}{
    if markers.iter().any(|(c,_)|c==&code){return Err(invalid());}
    let marker=format!("__owned_capacity_{}__",uuid::Uuid::new_v4());model["input"][key]=marker.clone().into();markers.push((code,marker));
   }
  }
  let bytes=resident_preimage_bytes(&normalized)?;let mut positions=Vec::new();
  for(code,marker)in markers{let literal=serde_json::to_vec(&marker).map_err(|_|invalid())?;let offsets=bytes.windows(literal.len()).enumerate().filter_map(|(i,b)|(b==literal).then_some(i)).collect::<Vec<_>>();if offsets.len()!=1{return Err(invalid());}positions.push((offsets[0],literal.len(),code));}
  positions.sort_by_key(|p|p.0);let mut prefix=sha2::Sha256::new();prefix.update(&bytes[..positions.first().map(|p|p.0).unwrap_or(bytes.len())]);
  let slots=positions.iter().enumerate().map(|(i,(offset,len,code))|(code.clone(),bytes[offset+len..positions.get(i+1).map(|p|p.0).unwrap_or(bytes.len())].to_vec())).collect();
  Ok(Self{prefix,slots,policy:payload["numericPolicy"].clone(),statistical})
 }
 pub(crate) fn input_sha(&self,values:&Value)->Result<String,String>{
  let map=values.as_object().filter(|m|m.len()==self.slots.len()).ok_or_else(invalid)?;let mut hash=self.prefix.clone();
  for(code,suffix)in &self.slots{let value=map.get(code).ok_or_else(invalid)?;if value.as_str().is_none_or(|s|s.is_empty()||s.len()>49||!s.bytes().all(|b|b.is_ascii_digit()||b==b'.')){return Err(invalid());}hash.update(serde_json::to_vec(value).map_err(|_|invalid())?);hash.update(suffix);}
  let source=format!("{:x}",hash.finalize());if self.statistical{Ok(source)}else{coupled_canonical_hash(&serde_json::json!({"sourceInputSha256":source,"numericPolicy":self.policy}))}
 }
}

pub(crate) struct CoupledResidentIdentity{prefix:sha2::Sha256,suffix:Vec<u8>,policy:Value,statistical:bool}
impl CoupledResidentIdentity{
 pub(crate) fn prepare(payload:&Value)->Result<Self,String>{
  if !matches!(payload["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")){return Err("COUPLED_RESIDENT_CONTRACT_INVALID".into());}crate::coupled_resident::validate_policy(&payload["numericPolicy"])?;
  let statistical=matches!(payload["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"));let mut legacy=payload.clone();if !statistical{legacy.as_object_mut().ok_or_else(invalid)?.remove("numericPolicy");legacy["contractVersion"]="1.0.0".into();}
  let mut normalized=normalized_coupled_input(&legacy)?;let marker=format!("__owned_capacity_{}__",uuid::Uuid::new_v4());
  let models=normalized["models"].as_array_mut().ok_or_else(invalid)?;
  let actual_storage=statistical&&models.len()==1&&models[0]["modelCode"]=="STORAGE"&&models[0]["input"]["operationMode"]=="LOAD";
  if !actual_storage&&models.iter().filter(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND").count()!=1{return Err(invalid());}
  let m=if actual_storage{&mut models[0]}else{models.iter_mut().find(|m|m["modelCode"]=="PV"||m["modelCode"]=="WIND").unwrap()};let key=if actual_storage{"capacityKwh"}else if m["modelCode"]=="WIND"{"capacityKw"}else{"installedCapacityKw"};m["input"][key]=marker.clone().into();
  // Reuse the original tagged streaming writer. No materialized tagged Value
  // tree, alternative number encoding or change to canonical/hash bytes.
  let bytes=resident_preimage_bytes(&normalized)?;let literal=serde_json::to_vec(&marker).map_err(|_|invalid())?;
  let positions=bytes.windows(literal.len()).enumerate().filter_map(|(i,v)|(v==literal).then_some(i)).collect::<Vec<_>>();if positions.len()!=1{return Err(invalid());}let offset=positions[0];
  let mut prefix=sha2::Sha256::new();prefix.update(&bytes[..offset]);Ok(Self{prefix,suffix:bytes[offset+literal.len()..].to_vec(),policy:payload["numericPolicy"].clone(),statistical})
 }
 pub(crate) fn input_sha(&self,capacity:&Value)->Result<String,String>{
  if capacity.as_str().is_none_or(|s|s.len()>49||s.is_empty()||!s.bytes().all(|b|b.is_ascii_digit()||b==b'.')){return Err(invalid());}
  let mut hash=self.prefix.clone();hash.update(serde_json::to_vec(capacity).map_err(|_|invalid())?);hash.update(&self.suffix);let source=format!("{:x}",hash.finalize());
  if self.statistical{Ok(source)}else{coupled_canonical_hash(&serde_json::json!({"sourceInputSha256":source,"numericPolicy":self.policy}))}
 }
}

fn financial_digest(value:&Value)->Result<String,String>{
 fn canonical(v:&Value)->Result<String,String>{Ok(match v{
  Value::Array(a)=>format!("[{}]",a.iter().map(canonical).collect::<Result<Vec<_>,_>>()?.join(",")),
  Value::Object(o)=>{let mut keys=o.keys().collect::<Vec<_>>();keys.sort();format!("{{{}}}",keys.into_iter().map(|k|Ok(format!("{}:{}",serde_json::to_string(k).map_err(|_|invalid())?,canonical(&o[k])?))).collect::<Result<Vec<_>,String>>()?.join(","))},
  _=>serde_json::to_string(v).map_err(|_|invalid())?
 })}
 Ok(crate::portable::digest(canonical(value)?.as_bytes()))
}
fn financial_reporting(a:&Value,n:u64)->bool{
 let Some(r)=a.get("reporting")else{return true};
 let mut fields_r=vec!["capacityBaseUnits","years"];if r.get("firstYearMonths").is_some(){fields_r.push("firstYearMonths");}if r.get("financing").is_some(){fields_r.push("financing");}
 if !fields(r,&fields_r)||!financial_number(&r["capacityBaseUnits"],false,false,false){return false;}

 if let Some(f)=r.get("financing"){if !fields(f,&["loanRatio","loanYears","annualInterestRate"])||["loanRatio","loanYears","annualInterestRate"].iter().any(|k|f[*k]!=a["financing"][*k]){return false;}}
 if let Some(months)=r.get("firstYearMonths"){
  let Some(ms)=months.as_array().filter(|ms|ms.len()==12)else{return false};let mut seen=std::collections::BTreeSet::new();
  for m in ms{
   let Some(stamp)=m["month"].as_str()else{return false};
   if stamp.len()!=7||!stamp.as_bytes()[..4].iter().all(u8::is_ascii_digit)||stamp.as_bytes()[4]!=b'-'||stamp[5..].parse::<u32>().ok().is_none_or(|n|!(1..=12).contains(&n))||!seen.insert(&stamp[5..])||!fields(m,if m.get("ownerBenefit").is_some(){&["month","lines","ownerBenefit"]}else{&["month","lines"]}){return false;}
   let mut y=serde_json::json!({"year":1,"avoidedCostCny":"0","lines":m["lines"]});if let Some(o)=m.get("ownerBenefit"){y["ownerBenefit"]=o.clone();}
   let mut copy=a.clone();copy["reporting"]=serde_json::json!({"capacityBaseUnits":r["capacityBaseUnits"],"years":[y]});if !financial_reporting(&copy,1){return false;}
  }
 }
 let Some(years)=r["years"].as_array().filter(|ys|ys.len()as u64==n)else{return false};
 for(index,y)in years.iter().enumerate(){
  if !fields(y,if y.get("ownerBenefit").is_some(){&["year","avoidedCostCny","lines","ownerBenefit"]}else{&["year","avoidedCostCny","lines"]})||y["year"].as_u64()!=Some(index as u64+1)||!financial_number(&y["avoidedCostCny"],true,true,false){return false;}
  if let Some(o)=y.get("ownerBenefit"){
   if !fields(o,&["cooperationMode","settlementValue","amountCny"])||!matches!(o["cooperationMode"].as_str(),Some("FIXED_PRICE"|"EMC"|"SELF_INVESTMENT"|"RENEWABLE_PAIRING"))||!financial_number(&o["settlementValue"],true,false,false)||o["cooperationMode"]=="EMC"&&!financial_number(&o["settlementValue"],true,false,true)||!financial_number(&o["amountCny"],true,true,false){return false;}
  }
  let Some(lines)=y["lines"].as_array().filter(|ls|ls.len()<=100)else{return false};
  for line in lines{
   if !fields(line,&["code","kind","quantity","quantityUnit","amountCny","internalTransactionId"])
    ||line["code"].as_str().is_none_or(|v|!["actualSupplyContract","avoidedCost","capacity","carbon","chargingElectricity","chargingService","commonOperation","demandBenefit","demandResponse","dieselSale","disposal","fixed","frequency","fuel","gridPurchase","insurance","internalPurchase","internalPurchase_DIESEL","internalPurchase_PV","internalPurchase_STORAGE","internalPurchase_WIND","internalSupply","internalSupply_CHARGING","internalSupply_STORAGE","lease","leasedCapacity","management","marketExport","mechanismAdjustment","mechanismExport","operation","outageAvoidance","peak","rent","replacement","storageFixedSettlement","storageGridSale","storageOwnerShare","thirdParty"].contains(&v))
    ||!matches!(line["kind"].as_str(),Some("INCOME"|"EXPENSE"|"POTENTIAL"))
    ||!matches!(line["quantityUnit"].as_str(),Some("kWh"|"kW"|"Wp"|"W"|"Wh"|"m²"|"L"|"吨"|"年"))
    ||!financial_number(&line["quantity"],true,false,false)||!financial_number(&line["amountCny"],true,true,false)
    ||!line["internalTransactionId"].is_null()&&line["internalTransactionId"].as_str().is_none_or(|v|v.is_empty()||v.len()>160){return false;}
  }
 }
 true
}
fn financial_operating_accounts(p:&Value)->Vec<Value>{p["ledger"]["accounts"].as_array().unwrap().iter().filter_map(|a|a.get("reporting").map(|r|{let mut v=r.clone();v.as_object_mut().unwrap().insert("scopeCode".into(),a["scopeCode"].clone());v})).collect()}
fn validate_financial_input(p:&Value)->Result<(),String>{
 let bad=||"FORMAL_REQUEST_INVALID".to_owned();
 if !fields(p,&["contractVersion","requestId","context","runIdentity","evaluation","ledger"])||p["contractVersion"]!="1.0.0"||p["context"]["scope"]!="TOOL"||!uuid(&p["context"]["sessionId"])
  ||!fields(&p["runIdentity"],&["runId","inputSha256"])||!uuid(&p["runIdentity"]["runId"])||p["runIdentity"]["inputSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s))
  ||!fields(&p["evaluation"],&["operatingYears","discountRate"])||!financial_count(&p["evaluation"]["operatingYears"],false,9007199254740991)||!financial_number(&p["evaluation"]["discountRate"],false,false,true)
  ||!fields(&p["ledger"],&["ledgerId","accounts","internalTransactions"])||p["ledger"]["ledgerId"].as_str().is_none_or(|s|!crate::portable::valid_hash(s)){return Err(bad());}
 let n=p["evaluation"]["operatingYears"].as_u64().unwrap();let mut seen=BTreeSet::new();
 let accounts=p["ledger"]["accounts"].as_array().filter(|a|!a.is_empty()&&a.len()<=6).ok_or_else(bad)?;
 for a in accounts{
  if !financial_reporting(a,n)||!fields(a,if a.get("reporting").is_some(){&["scopeCode","investment","asset","financing","taxes","workingCapital","years","reporting"]}else{&["scopeCode","investment","asset","financing","taxes","workingCapital","years"]})||a["scopeCode"].as_str().is_none_or(|s|!FINANCIAL_SCOPES.contains(&s)||!seen.insert(s.to_owned())){return Err(bad());}
  let i=&a["investment"];let asset=&a["asset"];let f=&a["financing"];let t=&a["taxes"];let wc=&a["workingCapital"];
  if !fields(i,&["grossCny","inputVatCny"])||["grossCny","inputVatCny"].iter().any(|k|!financial_number(&i[k],true,false,false))||!financial_not_above(&i["inputVatCny"],&i["grossCny"])
   ||!fields(asset,&["depreciationYears","residualRatio"])||!financial_count(&asset["depreciationYears"],true,9007199254740991)||!financial_number(&asset["residualRatio"],true,false,true)
   ||!fields(f,if f.get("constructionMonths").is_some(){&["loanRatio","loanYears","annualInterestRate","repaymentMode","constructionMonths"]}else{&["loanRatio","loanYears","annualInterestRate","repaymentMode"]})||f.get("constructionMonths").is_some_and(|v|!v.is_null()&&!v.as_u64().is_some_and(|n|n<=9999))||!financial_number(&f["loanRatio"],true,false,true)||!financial_count(&f["loanYears"],true,n)||!financial_number(&f["annualInterestRate"],true,false,true)
   ||!f["repaymentMode"].is_null()&&!matches!(f["repaymentMode"].as_str(),Some("EQUAL_PRINCIPAL"|"ANNUITY"))
   ||financial_positive(&f["loanRatio"])&&["loanYears","annualInterestRate","repaymentMode"].iter().any(|k|f[k].is_null())
   ||!fields(t,if t.get("projectTierOverride").is_some(){&["smallEnterprise","pricesTaxInclusive","tiers","projectTierOverride"]}else{&["smallEnterprise","pricesTaxInclusive","tiers"]})||t.get("projectTierOverride").is_some_and(|v|!v.is_boolean())||["smallEnterprise","pricesTaxInclusive"].iter().any(|k|!t[k].is_null()&&!t[k].is_boolean())||!fields(&t["tiers"],&["LOW","MIDDLE","HIGH"])
   ||!fields(wc,&["cashTurnoverDays","receivableTurnoverDays","inventoryTurnoverDays","payableTurnoverDays","workingCapitalDaysPerYear"]){return Err(bad());}
  for tier in ["LOW","MIDDLE","HIGH"]{let r=&t["tiers"][tier];if !fields(r,&["vatRatio","localEducationRatio","cityConstructionRatio","educationRatio","propertyRatio","landUseRatio","incomeTaxRatio"])||r.as_object().unwrap().values().any(|v|!financial_number(v,true,false,true)){return Err(bad());}}
  for(key,value)in wc.as_object().unwrap(){if !financial_number(value,true,false,false)||key=="workingCapitalDaysPerYear"&&!value.is_null()&&!financial_positive(value){return Err(bad());}}
  let years=a["years"].as_array().filter(|r|r.len()as u64==n).ok_or_else(bad)?;
  for(index,y)in years.iter().enumerate(){
   let fee_fields=y.get("insuranceCny").is_some()||y.get("managementCny").is_some();
   let mut names=vec!["year","revenueCny","operatingCostCny","replacementCny","replacementInputVatCny","disposalCny","potentialRevenueCny","workingCapitalBases"];
   if fee_fields{names.extend(["insuranceCny","managementCny"]);}
   if let Some(items)=y.get("storageSettlement"){names.push("storageSettlement");if a["scopeCode"]!="STORAGE"||!fields(items,&["renewableChargeCny","gridChargeCny","dischargeBenefitCny","fixedSettlementCny","ownerShareCny","responseCompensationCny","investorNetEnergyCny","ownerNetEnergyCny","ownerGridChargeCny"])||items.as_object().unwrap().values().any(|v|!financial_number(v,true,true,false)){return Err(bad());}}
   if !fields(y,&names)||fee_fields&&["insuranceCny","managementCny"].iter().any(|k|!financial_number(&y[k],true,false,false))||y["year"].as_u64()!=Some(index as u64+1)
    ||["revenueCny","operatingCostCny","replacementCny","replacementInputVatCny","disposalCny","potentialRevenueCny"].iter().any(|k|!financial_number(&y[k],true,matches!(*k,"revenueCny"|"operatingCostCny"|"potentialRevenueCny"),false))
    ||!financial_not_above(&y["replacementInputVatCny"],&y["replacementCny"])||!fields(&y["workingCapitalBases"],&["cashCny","receivableCny","inventoryCny","payableCny"])||y["workingCapitalBases"].as_object().unwrap().values().any(|v|!financial_number(v,true,false,false)){return Err(bad());}
  }
 }
 if seen.len()==1&&seen.contains("COMMON"){return Err(bad());}
 let transactions=p["ledger"]["internalTransactions"].as_array().ok_or_else(bad)?;let mut ids=BTreeSet::new();
 for t in transactions{
  if !fields(t,&["transactionId","year","supplier","consumer","amountCny"])||t["transactionId"].as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>160||!ids.insert(s.to_owned()))||!financial_count(&t["year"],false,n)||!financial_number(&t["amountCny"],false,true,false)
   ||t["supplier"]==t["consumer"]||["supplier","consumer"].iter().any(|k|t[k].as_str().is_none_or(|s|s=="COMMON"||!seen.contains(s))){return Err(bad());}
 }
 let mut canonical_accounts=accounts.clone();canonical_accounts.sort_by_key(|a|FINANCIAL_SCOPES.iter().position(|c|a["scopeCode"]==*c).unwrap());
 let mut tx=transactions.clone();tx.sort_by_key(|t|(t["year"].as_u64().unwrap(),t["supplier"].as_str().unwrap().to_owned(),t["consumer"].as_str().unwrap().to_owned(),t["transactionId"].as_str().unwrap().to_owned()));
 if financial_digest(&serde_json::json!({"runIdentity":p["runIdentity"],"accounts":canonical_accounts,"internalTransactions":tx}))?!=p["ledger"]["ledgerId"]{return Err(bad());}Ok(())
}
fn financial_scalar(v:&Value,kind:&str)->bool{
 if !fields(v,&["value","status"]){return false;}
 match v["status"].as_str(){Some("COMPLETE")=>financial_number(&v["value"],false,true,false),Some("MISSING"|"NOT_APPLICABLE")=>v["value"].is_null(),Some("NO_IRR"|"MULTIPLE_OR_AMBIGUOUS_IRR")=>kind=="irr"&&v["value"].is_null(),Some("NOT_RECOVERED_WITHIN_HORIZON")=>kind=="payback"&&v["value"].is_null(),_=>false}
}
fn financial_response(v:&Value,p:&Value)->Result<(),String>{
 validate_financial_input(p)?;let bad=||invalid();
 let reports=financial_operating_accounts(p);let mut names=vec!["contractVersion","methodVersion","requestId","context","runIdentity","ledgerId","evaluationIdentity","evaluation","views","eliminations","warnings"];if !reports.is_empty(){names.push("operatingAccounts");if v["operatingAccounts"]!=serde_json::json!(reports){return Err(bad());}}
 if v.get("cashViews").is_some(){names.push("cashViews");}
 if !fields(v,&names)||v["contractVersion"]!="1.0.0"||v["methodVersion"]!=OPS[7]
  ||["requestId","context","runIdentity","evaluation"].iter().any(|k|v[k]!=p[k])||v["ledgerId"]!=p["ledger"]["ledgerId"]
  ||v["evaluationIdentity"]!=financial_digest(&serde_json::json!({"methodVersion":OPS[7],"runIdentity":p["runIdentity"],"ledgerId":p["ledger"]["ledgerId"],"evaluation":p["evaluation"]}))?{return Err(bad());}
 let mut scopes=vec!["COMBINED"];for s in FINANCIAL_SCOPES{if p["ledger"]["accounts"].as_array().unwrap().iter().any(|a|a["scopeCode"]==s){scopes.push(s);}}
 let n=p["evaluation"]["operatingYears"].as_u64().unwrap();
 let schema:Value=serde_json::from_str(include_str!("../../../../contracts/financial-statements/v1/schema.json")).map_err(|_|invalid())?;
 for (collection,master_key,cash) in [("views","x-financial-master",false),("cashViews","x-financial-cash-master",true)]{
 if cash&&v.get(collection).is_none(){continue;}
 let views=v[collection].as_array().filter(|a|a.len()==scopes.len()).ok_or_else(bad)?;let master=schema[master_key].as_array().ok_or_else(bad)?;
 for(scope,view)in scopes.iter().zip(views){
  if !fields(view,if !cash&&view.get("taxBand").is_some(){&["scopeCode","status","tables","metrics","taxBand"]}else{&["scopeCode","status","tables","metrics"]})||view.get("taxBand").is_some_and(|v|*scope=="COMBINED"||!v.is_null()&&!matches!(v.as_str(),Some("LOW"|"MIDDLE"|"HIGH")))||view["scopeCode"]!=*scope||!fields(&view["metrics"],&FINANCIAL_METRICS){return Err(bad());}
  let tables=view["tables"].as_array().filter(|a|a.len()==master.len()).ok_or_else(bad)?;let mut missing=false;let mut lines=BTreeMap::new();
  for(meta,table)in master.iter().zip(tables){
   if !fields(table,&["sectionId","label","rows"])||table["sectionId"]!=meta["sectionId"]||table["label"]!=meta["label"]{return Err(bad());}
   let rows=table["rows"].as_array().filter(|a|a.len()==meta["rows"].as_array().unwrap().len()).ok_or_else(bad)?;
   for(expected,row)in meta["rows"].as_array().unwrap().iter().zip(rows){
    if !fields(row,&["lineId","label","unit","cells"])||["lineId","label","unit"].iter().any(|k|row[k]!=expected[k]){return Err(bad());}
    let id=row["lineId"].as_str().unwrap();let kind=if id.ends_with("standard_pirr")||id.ends_with("standard_eirr")||cash&&id.ends_with("_irr"){"irr"}else if id.ends_with("payback_period")||cash&&id.ends_with("_payback"){"payback"}else{"amount"};
    let cells=row["cells"].as_array().filter(|a|a.len()as u64==n+1).ok_or_else(bad)?;
    if cells.iter().any(|c|!financial_scalar(c,kind)){return Err(bad());}missing|=cells.iter().any(|c|c["status"]=="MISSING");lines.insert(id,cells);
   }
  }
  for name in FINANCIAL_METRICS{let m=&view["metrics"][name];if !financial_scalar(m,if name.ends_with("Irr"){"irr"}else if name.ends_with("Payback"){"payback"}else{"amount"}){return Err(bad());}missing|=m["status"]=="MISSING";}
  if cash{
   for(line,metric)in [("project_irr","projectIrr"),("equity_irr","equityIrr"),("project_npv","projectNpv"),("project_payback","projectPayback"),("equity_payback","equityPayback")]{if lines.get(format!("cash.{line}").as_str()).and_then(|a|a.last())!=Some(&view["metrics"][metric]){return Err(bad());}}
   for prefix in ["project","equity"]{if view["metrics"][format!("{prefix}DynamicPayback")]!=view["metrics"][format!("{prefix}Payback")]||lines.get(format!("cash.{prefix}_cumulative").as_str()).and_then(|a|a.last())!=Some(&view["metrics"][format!("{prefix}Npv")]){return Err(bad());}}
  }else{for(prefix,irr)in [("project","standard_pirr"),("equity","standard_eirr")]{for(line,metric)in [(irr,"Irr"),("static_payback_period","Payback"),("dynamic_payback_period","DynamicPayback")]{if lines.get(format!("{prefix}_metric.{line}").as_str()).and_then(|a|a.last())!=Some(&view["metrics"][format!("{prefix}{metric}")]){return Err(bad());}}}
  }
  if view["status"]!=if missing{"INCOMPLETE"}else{"COMPLETE"}{return Err(bad());}
 }
 }
 let mut tx=p["ledger"]["internalTransactions"].as_array().unwrap().clone();tx.sort_by_key(|t|(t["year"].as_u64().unwrap(),t["supplier"].as_str().unwrap().to_owned(),t["consumer"].as_str().unwrap().to_owned(),t["transactionId"].as_str().unwrap().to_owned()));
 if v["eliminations"]!=serde_json::json!(tx)||v["warnings"].as_array().is_none_or(|a|a.len()>1||a.iter().any(|s|s!="CASH_DEFICIT_NO_AUTOMATIC_FINANCING")){return Err(bad());}Ok(())
}

fn valid_pv_context(context:&Value)->bool{
 let scope=context.get("scope");let tool=scope==Some(&serde_json::json!("TOOL"));
 let keys=if tool{vec!["scope","countryCode","projectType","sessionId"]}else if scope.is_some(){vec!["scope","countryCode","projectType","sessionId","projectId"]}else{vec!["countryCode","projectType","sessionId","projectId"]};
 fields(context,&keys)&&(tool||scope.is_none()||scope==Some(&serde_json::json!("PROJECT")))
  &&(tool||uuid(&context["projectId"]))
  &&context["countryCode"].as_str().is_some_and(|v|v.len()==2&&v.bytes().all(|b|b.is_ascii_uppercase()))
  &&context["sessionId"].as_str().is_some_and(|v|!v.trim().is_empty())
  &&context["projectType"].as_str().is_some_and(|v|["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"].contains(&v))
}

// These are the five existing project fields only, not a new precision model
// or UI assertion of origin. Source equality is checked using the current
// project's original read-only Working Draft repository, never a caller flag.
fn source_decimal(value:&Value,signed:bool)->Option<String>{
 let text=value.as_str()?;let negative=signed&&text.starts_with('-');let raw=if negative{&text[1..]}else{text};let parts=raw.split('.').collect::<Vec<_>>();
 if parts.is_empty()||parts.len()>2||parts[0].is_empty()||parts[0].len()>30||!parts[0].bytes().all(|b|b.is_ascii_digit())
  ||parts.len()==2&&(parts[1].is_empty()||parts[1].len()>12||!parts[1].bytes().all(|b|b.is_ascii_digit())){return None;}
 let whole=parts[0].trim_start_matches('0');let whole=if whole.is_empty(){"0"}else{whole};let fraction=if parts.len()==2{parts[1].trim_end_matches('0')}else{""};
 Some(format!("{}{}{}{}",if negative&&(whole!="0"||!fraction.is_empty()){"-"}else{""},whole,if fraction.is_empty(){""}else{"."},fraction))
}
fn saved_south_azimuth(value:&Value)->Option<String>{
 let normalized=source_decimal(value,false)?;let parts=normalized.split('.').collect::<Vec<_>>();let fraction=parts.get(1).copied().unwrap_or("");let scale=10i128.pow(fraction.len() as u32);
 let angle=parts[0].parse::<i128>().ok()?.checked_mul(scale)?.checked_add(if fraction.is_empty(){0}else{fraction.parse::<i128>().ok()?})?;
 if angle>360*scale{return None;}let south=angle%(360*scale)-180*scale;let absolute=south.abs();
 let tail=if fraction.is_empty(){String::new()}else{format!("{:0width$}",absolute%scale,width=fraction.len()).trim_end_matches('0').to_owned()};
 Some(format!("{}{}{}{}",if south<0{"-"}else{""},absolute/scale,if tail.is_empty(){""}else{"."},tail))
}
pub(crate) fn validate_project_source_overrides(db:&rusqlite::Connection,request:&Value)->Result<(),String>{
 if request["operation"]!="PV_FORMAL_FIRST_YEAR_V1"{return Ok(());}
 let bad=||"PV_FORMAL_PROJECT_SOURCE_INVALID".to_owned();let precision=||"PV_FORMAL_OVERRIDE_PRECISION_INVALID".to_owned();
 let payload=&request["payload"];let overrides=payload["overrides"].as_object().ok_or_else(precision)?;let mut sources=Vec::new();
 if !valid_pv_context(&payload["context"]){return Err(bad());}
 for (key,value)in overrides{
  let limit=match key.as_str(){"baselineEfficiencyRatio"|"groundAlbedoRatio"=>6,"tiltDeg"|"azimuthDeg"|"dcLengthM"|"acLengthM"=>4,_=>continue};
  let canonical=source_decimal(value,key=="azimuthDeg").ok_or_else(precision)?;let places=value.as_str().unwrap().split('.').nth(1).map_or(0,str::len);
  if places>limit{if key=="baselineEfficiencyRatio"||payload["context"]["scope"]=="TOOL"{return Err(precision());}sources.push((key.as_str(),canonical));}
 }
 if sources.is_empty(){return Ok(());}
 let context=&payload["context"];if !uuid(&context["projectId"]){return Err(bad());}
 let project=context["projectId"].as_str().unwrap();let saved=crate::working_draft::open_working_draft(db,project).map_err(|_|bad())?.ok_or_else(bad)?;
 let content=serde_json::to_value(saved.content).map_err(|_|bad())?;let advanced=&content["pvAdvanced"];
 if content["countryCode"]!=context["countryCode"]||advanced["countryCode"]!=context["countryCode"]{return Err(bad());}
 for (key,value)in sources{let source_key=if key=="groundAlbedoRatio"{"groundAlbedo"}else{key};
  let expected=if key=="azimuthDeg"{saved_south_azimuth(&advanced[source_key])}else{source_decimal(&advanced[source_key],false)};
  if expected.as_deref()!=Some(value.as_str()){return Err(bad());}
 }
 Ok(())
}

// The exact cache binds the sequence. Geometry may independently use the verified
// government-seat registry, never a caller-supplied provenance or rewritten cache.
pub(crate) fn bind_published_geometry(db:&rusqlite::Connection,request:&mut Value)->Result<(),String>{
 if request["operation"]!=OPS[1]||!matches!(request["payload"]["contractVersion"].as_str(),Some("1.4.0"|"1.5.0")){return Ok(());}
 let bad=||"PV_FORMAL_GEOMETRY_REFERENCE_INVALID".to_owned();
 let payload=&request["payload"];let calibrated=payload["contractVersion"]=="1.5.0";let r=&payload["radiation"]["reference"];
 if calibrated&&payload["radiation"].get("metadataCanonicalJson").is_some(){return Err(bad());}
 let reference:crate::weather_resource::ResourceReference=serde_json::from_value(r.clone()).map_err(|_|bad())?;
 if payload["context"]["countryCode"]!=r["countryCode"]{return Err(bad());}
 let envelope=crate::weather_resource::cached_metadata(db,&reference.country_code,&reference.region_object_id,reference.source_year,&reference.resource_version)?.ok_or_else(bad)?;
 if crate::weather_resource::validate_metadata(&envelope)?!=reference{return Err(bad());}
 let metadata=&envelope["metadata"];let coordinates=crate::weather_coordinates::resolve(metadata)?;
 for field in ["latitudeDeg","longitudeDeg"]{
  let value=coordinates[field].as_f64().filter(|v|v.is_finite()).ok_or_else(bad)?;
  if payload["radiation"][field].as_f64()!=Some(value){return Err(bad());}
 }
 let parent=matches!(metadata["level"].as_str(),Some("PROVINCE"|"CITY"));let geometry=&payload["projection"]["geometryReference"];
 let tilt=&metadata["pvReferenceTilt"];
 if geometry.is_null(){if parent&&tilt["status"]=="AVAILABLE"{return Err(bad());}}
 else{
 if !fields(geometry,&["tiltDeg","azimuthDeg","groundAlbedoRatio","referenceYear","sourceArtifactSha256","methodVersion"])
  ||tilt["status"]!="AVAILABLE"||tilt["referenceYear"]!=r["sourceYear"]||tilt["methodVersion"]!="SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1"{return Err(bad());}
 for(field,source)in [("tiltDeg","tiltDeg"),("azimuthDeg","azimuthDeg"),("groundAlbedoRatio","albedo"),("referenceYear","referenceYear"),("sourceArtifactSha256","sourceArtifactSha256"),("methodVersion","methodVersion")]{
  if geometry[field]!=tilt[source]{return Err(bad());}
 }
 if !parent&&(metadata["level"]!="COUNTY"||geometry["sourceArtifactSha256"]!=r["artifactSha256"]){return Err(bad());}
 }
 let bind_geometry=parent&&!geometry.is_null();
 let canonical=envelope["canonicalMetadataJson"].as_str().filter(|v|v.len()<=256*1024).ok_or_else(bad)?.to_owned();
 if bind_geometry{request["payload"]["projection"]["geometryReference"]["metadataCanonicalJson"]=Value::String(canonical.clone());}
 if calibrated{request["payload"]["radiation"]["metadataCanonicalJson"]=Value::String(canonical);}
 Ok(())
}

fn indices(value:&Value)->Result<Vec<usize>,String>{
 let rows=value.as_array().ok_or_else(invalid)?;let mut seen=BTreeSet::new();let mut result=Vec::new();
 for row in rows{let index=row.as_u64().filter(|n|*n<8760).ok_or_else(invalid)? as usize;if !seen.insert(index){return Err(invalid());}result.push(index);}Ok(result)
}
fn reference_matches(value:&Value,original:&Value,names:&[&str])->bool{
 fields(value,names)&&names.iter().all(|name|!original[name].is_null()&&value[name]==original[name])
}
fn cable_response(value:&Value,profile:&Value)->Result<(),String>{
 if !fields(value,&["contractVersion","methodVersion","profileReference","parameters","overrides","referenceInputKw","referenceCurrentA","effectiveResistanceOhm","lossKw","outputKw","lossRatio","lossRatioExact","quality"])
  ||value["contractVersion"]!="1.0.0"||value["methodVersion"]!=OPS[0]
  ||!reference_matches(&value["profileReference"],profile,&["objectId","releaseId","version","countryCode","category","presetKey","contentSha256"])
  ||["referenceInputKw","referenceCurrentA","effectiveResistanceOhm","lossKw","outputKw"].iter().any(|key|!decimal(&value[key],36,false))
  ||!value["parameters"].is_object()||!value["overrides"].is_object()||!value["quality"].is_array(){return Err(invalid());}
 if value["lossRatio"].is_null(){if !value["lossRatioExact"].is_null()||value["referenceInputKw"]!="0"{return Err(invalid());}}
 else if !decimal(&value["lossRatio"],36,false)||!fields(&value["lossRatioExact"],&["numerator","denominator"])
  ||!decimal(&value["lossRatioExact"]["numerator"],0,false)||!decimal(&value["lossRatioExact"]["denominator"],0,false)||value["lossRatioExact"]["denominator"]=="0"{return Err(invalid());}
 Ok(())
}
fn projection_response(value:&Value,payload:&Value)->Result<usize,String>{
 let p=&payload["projection"];
 let execution13=matches!(payload["contractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0"));let execution12=payload["contractVersion"]=="1.2.0"||execution13;
 let mut projection_fields=vec!["classificationMode","operatingYears","monthly","years","operatingGenerationKwh","averageAnnualGenerationKwh","averageAnnualGenerationHours","annualConfidencePercent","peakCapacityKw"];
 if execution12{projection_fields.push("firstYearGenerationHours");}
 if !fields(value,&projection_fields)
  ||value["operatingYears"]!=p["operatingYears"]||value["operatingYears"].as_u64().is_none_or(|n|n==0)
  ||value["classificationMode"]!=p["classification"]["mode"]
  ||["operatingGenerationKwh","averageAnnualGenerationKwh"].iter().any(|key|!decimal(&value[key],2,false))
  ||!decimal(&value["averageAnnualGenerationHours"],4,false)||execution12&&!decimal(&value["firstYearGenerationHours"],4,false){return Err(invalid());}
 let start=payload["period"]["start"].as_str().ok_or_else(invalid)?;
 if start.len()!=10||!start.is_ascii(){return Err(invalid());}
 let year=start[..4].parse::<u32>().map_err(|_|invalid())?;let month=start[5..7].parse::<u32>().map_err(|_|invalid())?;
 if !(1..=12).contains(&month){return Err(invalid());}
 let periods=(0..12).map(|i|{let n=month-1+i;format!("{}-{:02}",year+n/12,n%12+1)}).collect::<Vec<_>>();
 let rows=value["monthly"].as_array().filter(|v|v.len()==12).ok_or_else(invalid)?;let mut incomplete=0;let mut confidence_incomplete=0;
 let percentage=|v:&Value|decimal(v,4,false)&&v.as_str().unwrap().parse::<f64>().is_ok_and(|n|(0.0..=100.0).contains(&n));
 let bands=|v:&Value,complete:bool|v.as_array().is_some_and(|a|a.len()==5&&a.iter().all(|v|if complete{decimal(v,2,false)}else{v.is_null()}));
 for (i,row) in rows.iter().enumerate(){
  let complete=row["complete"].as_bool().ok_or_else(invalid)?;
  let confidence_complete=if execution12{row["confidenceComplete"].as_bool().ok_or_else(invalid)?}else{complete};
  let mut names=vec!["period","generationKwh","bandGenerationKwh","confidencePercent","complete"];
  if execution12{names.extend(["confidenceComplete","selfConsumedKwh","selfConsumptionPercent"]);}
  if !fields(row,&names)||row["period"]!=periods[i]
   ||!decimal(&row["generationKwh"],2,false)||!bands(&row["bandGenerationKwh"],complete)
   ||if confidence_complete{!percentage(&row["confidencePercent"])}else{!row["confidencePercent"].is_null()}{return Err(invalid());}
  if execution12&&(!consumption_response(row)||p["confidenceClassification"].is_null()&&confidence_complete){return Err(invalid());}
  if !complete{incomplete+=1;}
  if !confidence_complete{confidence_incomplete+=1;}
 }
 if execution13{
  if if confidence_incomplete>0{!value["annualConfidencePercent"].is_null()}else{!percentage(&value["annualConfidencePercent"])}{return Err(invalid());}
  if !value["peakCapacityKw"].is_null()&&!decimal(&value["peakCapacityKw"],4,false)
   ||p["confidenceClassification"].is_null()&&!value["peakCapacityKw"].is_null()
   ||confidence_incomplete==0&&value["peakCapacityKw"].is_null(){return Err(invalid());}
 }else if confidence_incomplete>0{
  if !value["annualConfidencePercent"].is_null()||!value["peakCapacityKw"].is_null(){return Err(invalid());}
 }else if !percentage(&value["annualConfidencePercent"])||!decimal(&value["peakCapacityKw"],4,false){return Err(invalid());}
 let years=value["years"].as_array().ok_or_else(invalid)?;
 if years.len() as u64!=value["operatingYears"].as_u64().unwrap(){return Err(invalid());}
 for (i,row) in years.iter().enumerate(){
  let mut names=vec!["year","generationKwh","monthly","monthlyRoundingDifferenceKwh"];
  if execution12{names.extend(["selfConsumedKwh","selfConsumptionPercent","annualConfidencePercent"]);}
  if !fields(row,&names)||row["year"].as_u64()!=Some(i as u64+1)
   ||!decimal(&row["generationKwh"],2,false)||!decimal(&row["monthlyRoundingDifferenceKwh"],2,true){return Err(invalid());}
  if execution12&&(!consumption_response(row)||(!execution13||i==0)&&row["annualConfidencePercent"]!=value["annualConfidencePercent"]){return Err(invalid());}
  let months=row["monthly"].as_array().filter(|v|v.len()==12).ok_or_else(invalid)?;
  if execution13{
   let incomplete=months.iter().any(|m|m["confidenceComplete"]!=true);
   if if incomplete{!row["annualConfidencePercent"].is_null()}else{!percentage(&row["annualConfidencePercent"])}{return Err(invalid());}
  }
  for (j,m) in months.iter().enumerate(){
   let mut names=vec!["period","generationKwh","bandGenerationKwh"];
   if execution12{names.extend(["selfConsumedKwh","selfConsumptionPercent"]);}
   if execution13{names.extend(["confidencePercent","confidenceComplete"]);}
   let expected_period=if execution13{let n=month-1+j as u32;format!("{}-{:02}",year+n/12+i as u32,n%12+1)}else{periods[j].clone()};
   if !fields(m,&names)||m["period"]!=expected_period
    ||!decimal(&m["generationKwh"],2,false)||!bands(&m["bandGenerationKwh"],rows[j]["complete"]==true){return Err(invalid());}
   if execution12&&(!consumption_response(m)||i==0&&["selfConsumedKwh","selfConsumptionPercent"].iter().any(|key|m[key]!=rows[j][key])){return Err(invalid());}
   if execution13{
    let complete=m["confidenceComplete"].as_bool().ok_or_else(invalid)?;
    if if complete{!percentage(&m["confidencePercent"])||p["confidenceClassification"].is_null()}else{!m["confidencePercent"].is_null()}{return Err(invalid());}
    if i==0&&["confidencePercent","confidenceComplete"].iter().any(|key|m[key]!=rows[j][key]){return Err(invalid());}
   }
  }
 }
 Ok(incomplete)
}
fn consumption_response(value:&Value)->bool{
 let amount=&value["selfConsumedKwh"];let rate=&value["selfConsumptionPercent"];
 (amount.is_null()||decimal(amount,2,false))&&(rate.is_null()||decimal(rate,4,false)
  &&rate.as_str().unwrap().parse::<f64>().is_ok_and(|n|(0.0..=100.0).contains(&n)))&&(!amount.is_null()||rate.is_null())
}
fn geometry_response(value:&Value,payload:&Value)->Result<(),String>{
 if !fields(value,&["actualTiltDeg","referenceTiltDeg","actualAzimuthDeg","actualGroundAlbedoRatio","referenceYear","referenceAzimuthDeg","referenceGroundAlbedoRatio","referenceConditionsMatched","poaRatio","equivalentEfficiencyPercent"])
  ||!["actualTiltDeg","actualAzimuthDeg","actualGroundAlbedoRatio"].iter().all(|key|decimal(&value[key],12,false))
  ||!value["referenceConditionsMatched"].is_boolean(){return Err(invalid());}
 let source=&payload["projection"]["geometryReference"];
 let reference_fields=[("referenceTiltDeg","tiltDeg"),("referenceAzimuthDeg","azimuthDeg"),("referenceGroundAlbedoRatio","groundAlbedoRatio"),("referenceYear","referenceYear")];
 if source.is_null(){
  if reference_fields.iter().any(|(key,_)|!value[key].is_null())||value["referenceConditionsMatched"]!=false
   ||!value["poaRatio"].is_null()||!value["equivalentEfficiencyPercent"].is_null(){return Err(invalid());}
 }else{
  if reference_fields.iter().any(|(key,input)|value[key]!=source[input]){return Err(invalid());}
  let ratio=&value["poaRatio"];let efficiency=&value["equivalentEfficiencyPercent"];
  if ratio.is_null()!=efficiency.is_null()||!ratio.is_null()&&(!decimal(ratio,12,false)||!decimal(efficiency,4,false)){return Err(invalid());}
 }
 Ok(())
}
fn storage_response(v:&Value,p:&Value)->Result<(),String>{
 if matches!(p["contractVersion"].as_str(),Some("1.1.0"|"1.2.0")){return storage_v11_response(v,p);}
 let ratio=|v:&Value|decimal(v,4,false)&&v.as_str().unwrap().parse::<f64>().is_ok_and(|n|(0.0..=1.0).contains(&n));
 if !settlement_fields(v,&["contractVersion","methodVersion","requestId","context","inputSha256","period","capacityKwh","chargeCableLossRatio","dischargeCableLossRatio","initialBatteryKwh","finalBatteryKwh","batteryDifferenceKwh","annual","replacementYears","warnings"],p,OPS[2])
  ||v["contractVersion"]!="1.0.0"||v["methodVersion"]!=OPS[2]||v["requestId"]!=p["requestId"]||v["context"]!=p["context"]||v["period"]!=p["input"]["period"]
  ||v["inputSha256"].as_str().is_none_or(|h|!crate::portable::valid_hash(h))
  ||["capacityKwh","initialBatteryKwh","finalBatteryKwh"].iter().any(|k|!decimal(&v[k],2,false))||!decimal(&v["batteryDifferenceKwh"],2,true)
  ||!ratio(&v["chargeCableLossRatio"])||!ratio(&v["dischargeCableLossRatio"])
  ||v["warnings"].as_array().is_none_or(|a|a.iter().any(|x|x!="REALTIME_CLASSIFICATION_INCOMPLETE"&&x!="BAND_CLASSIFICATION_INCOMPLETE")){return Err(invalid());}
 let years=v["annual"].as_array().filter(|a|Some(a.len() as u64)==p["lifecycle"]["operatingYears"].as_u64()&&!a.is_empty()).ok_or_else(invalid)?;
 let start=p["input"]["period"]["start"].as_str().filter(|s|s.len()==10&&s.is_ascii()).ok_or_else(invalid)?;
 let base=start[..4].parse::<u32>().map_err(|_|invalid())?;let month=start[5..7].parse::<u32>().map_err(|_|invalid())?;
 if !(1..=12).contains(&month){return Err(invalid());}let mut replacements=Vec::new();
 for (index,row) in years.iter().enumerate(){
  if !fields(row,&["year","chargeKwh","dischargeKwh","cycles","dailyCycles","startSoh","endSoh","cumulativeCycles","replacedAtStart","replacementNextYear","confidenceRatio","peakCapabilityKw","months"])
   ||row["year"]!=serde_json::json!(index+1)||["chargeKwh","dischargeKwh"].iter().any(|k|!decimal(&row[k],2,false))
   ||["cycles","dailyCycles","cumulativeCycles"].iter().any(|k|!decimal(&row[k],4,false))||!ratio(&row["startSoh"])||!ratio(&row["endSoh"])
   ||!row["replacedAtStart"].is_boolean()||!row["replacementNextYear"].is_boolean()
   ||(!row["confidenceRatio"].is_null()&&!ratio(&row["confidenceRatio"]))
   ||row["confidenceRatio"].is_null()!=row["peakCapabilityKw"].is_null()||(!row["peakCapabilityKw"].is_null()&&!decimal(&row["peakCapabilityKw"],2,false)){return Err(invalid());}
  if row["replacedAtStart"]==true{replacements.push(index+1);}
  let months=row["months"].as_array().filter(|a|a.len()==12).ok_or_else(invalid)?;
  for (j,m) in months.iter().enumerate(){let n=month-1+j as u32;let expected=format!("{}-{:02}",base+index as u32+n/12,n%12+1);
   if !fields(m,&["month","chargeKwh","dischargeKwh","confidenceRatio","chargeByBandKwh","dischargeByBandKwh"])||m["month"]!=expected
    ||["chargeKwh","dischargeKwh"].iter().any(|k|!decimal(&m[k],2,false))||(!m["confidenceRatio"].is_null()&&!ratio(&m["confidenceRatio"]))
    ||["chargeByBandKwh","dischargeByBandKwh"].iter().any(|k|!m[k].is_null()&&m[k].as_array().is_none_or(|a|a.len()!=5||a.iter().any(|v|!decimal(v,2,false)))){return Err(invalid());}
  }
 }
 if v["replacementYears"]!=serde_json::json!(replacements){return Err(invalid());}Ok(())
}
fn storage_v11_response(v:&Value,p:&Value)->Result<(),String>{
 let mut outer=vec!["contractVersion","methodVersion","requestId","context","inputSha256","period","capacityKwh","chargeCableLossRatio","dischargeCableLossRatio","initialBatteryKwh","finalBatteryKwh","batteryDifferenceKwh","annual","replacementYears","warnings","settlementBasis","operationMode","resourceSummary","resourceReservations"];
 if p["contractVersion"]=="1.2.0"{outer.push("chargingStrategy");if v["chargingStrategy"]!=p["chargingStrategy"]||!matches!(v["chargingStrategy"].as_str(),Some("RENEWABLE_FIRST"|"ARBITRAGE_FIRST"|"VPP_FIRST")){return Err(invalid());}}
 let s=&v["settlementBasis"];
 if !fields(v,&outer)||v["contractVersion"]!=p["contractVersion"]||v["operationMode"]!=p["operationMode"]||v["resourceReservations"]!=p["resourceReservations"]
  ||!matches!(v["operationMode"].as_str(),Some("LOAD"|"GRID"))||v["operationMode"]=="GRID"&&p["context"]["projectType"]!="UTILITY_SCALE"
  ||!fields(s,&["contractVersion","timestamps","configurations","yearConfigurationIds","yearFactors","originalLoadKwh"])
  ||s["contractVersion"]!="1.1.0"||s["originalLoadKwh"]!=p["input"]["loadKwh"]||s["timestamps"]!=p["input"]["timestamps"]{return Err(invalid());}
 let configurations=s["configurations"].as_array().filter(|a|!a.is_empty()&&a.len()<=7).ok_or_else(invalid)?;
 let ids=s["yearConfigurationIds"].as_array().filter(|a|!a.is_empty()&&Some(a.len() as u64)==p["lifecycle"]["operatingYears"].as_u64()).ok_or_else(invalid)?;
 if ids.iter().any(|v|v.as_u64().is_none_or(|i|i>=configurations.len() as u64))
  ||s["originalLoadKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!decimal(v,12,false)))
  ||v["resourceSummary"].as_array().is_none_or(|a|a.len()!=configurations.len()||a.iter().any(|r|!fields(r,&["energyKwh","chargePowerKw","dischargePowerKw"])||["energyKwh","chargePowerKw","dischargePowerKw"].iter().any(|k|!decimal(&r[k],2,false)))){return Err(invalid());}
 let mut legacy=v.clone();let o=legacy.as_object_mut().ok_or_else(invalid)?;o.remove("operationMode");o.remove("resourceSummary");o.remove("resourceReservations");o.remove("chargingStrategy");o.insert("contractVersion".into(),serde_json::json!("1.0.0"));
 let mut payload=p.clone();payload["contractVersion"]=serde_json::json!("1.0.0");
 for c in configurations{
  if !fields(c,&["gridChargeKwhExact","loadDischargeKwhExact","repeatableAdjustments"]){return Err(invalid());}
  legacy["settlementBasis"]=serde_json::json!({"contractVersion":"1.0.0","timestamps":s["timestamps"],"gridChargeKwhExact":c["gridChargeKwhExact"],"loadDischargeKwhExact":c["loadDischargeKwhExact"],"repeatableAdjustments":c["repeatableAdjustments"],"yearFactors":s["yearFactors"]});
  storage_response(&legacy,&payload)?;
 }
 Ok(())
}
fn calibration_response(value:&Value,radiation:&Value)->Result<bool,String>{
 let raw=radiation["metadataCanonicalJson"].as_str().ok_or_else(invalid)?;
 if crate::weather_resource::sha(raw.as_bytes())!=radiation["reference"]["resourceVersion"]{return Err(invalid());}
 let metadata:Value=serde_json::from_str(raw).map_err(|_|invalid())?;let source=&metadata["pvIrradianceCorrection"];
 let expected=if source["methodVersion"]=="PV_IRRADIANCE_MANUAL_V1"{
  let reason=source["manual"]["reason"].as_str().ok_or_else(invalid)?;
  if source["status"]!="AVAILABLE"||source["sampleCount"]!=0||reason.trim().is_empty()||reason.chars().count()>1000
   ||!decimal(&source["ratio"],12,false)||source["ratio"].as_str().unwrap().parse::<f64>().map_or(true,|n|!n.is_finite()||n<=0.0){return Err(invalid());}
  serde_json::json!({"status":"AVAILABLE","ratio":source["ratio"],"sampleCount":0,"methodVersion":"PV_IRRADIANCE_MANUAL_V1","manual":{"reason":reason}})
 }else if source.is_null()||source["status"]=="NO_SAMPLES"{
  if !source.is_null()&&(source["ratio"]!=Value::Null||source["sampleCount"]!=0){return Err(invalid());}
  serde_json::json!({"status":"UNCALIBRATED","ratio":null,"sampleCount":0})
 }else if source["methodVersion"]=="PV_IRRADIANCE_PUBLIC_REFERENCE_V1"{
  let reference=&source["reference"];let level=reference["level"].as_str().ok_or_else(invalid)?;
  let class=reference["resourceClass"].as_u64();
  if level=="CITY"&&class.is_none(){return Err(invalid());}
  // Historical city references carry a small ratio of their own; new ones have none.
  let historical=|v:&str|level=="CITY"&&v.strip_prefix("0.").is_some_and(|d|(1..=2).contains(&d.len())&&d.bytes().all(|b|b.is_ascii_digit()));
  if source["status"]!="AVAILABLE"||source["sampleCount"]!=0
   ||!matches!(level,"COUNTY"|"CITY"|"PROVINCE")
   ||(!reference["resourceClass"].is_null()&&class.is_none_or(|n|!(1..=4).contains(&n)))
   ||(!reference["year"].is_null()&&reference["year"].as_i64().is_none_or(|n|!(1900..=2200).contains(&n)))
   ||["regionId","regionName"].iter().any(|k|reference[k].as_str().is_none_or(|s|s.trim().is_empty()))
   ||reference["upliftRatio"].as_str().is_none_or(|v|v!="0"&&!historical(v))
   ||[&source["ratio"],&reference["hours"],&reference["targetHours"]].iter().any(|v|!decimal(v,12,false)||v.as_str().unwrap().parse::<f64>().map_or(true,|n|!n.is_finite()||n<=0.0))
   ||reference["sourceRefs"].as_array().is_none_or(|rows|rows.is_empty()||rows.iter().any(|r|["title","locator"].iter().any(|k|r[k].as_str().is_none_or(|s|s.trim().is_empty())))){return Err(invalid());}
  serde_json::json!({"status":"AVAILABLE","ratio":source["ratio"],"sampleCount":0,"methodVersion":"PV_IRRADIANCE_PUBLIC_REFERENCE_V1","reference":reference})
 }else if source["methodVersion"]=="PV_IRRADIANCE_CITY_ESTIMATE_V1"{
  let estimate=&source["estimate"];
  if source["status"]!="AVAILABLE"||source["sampleCount"]!=0||!decimal(&source["ratio"],12,false)
   ||source["ratio"].as_str().unwrap().parse::<f64>().map_or(true,|n|!n.is_finite()||n<=0.0)
   ||["sourceCityId","sourceCityName"].iter().any(|k|estimate[k].as_str().is_none_or(|s|s.trim().is_empty()))
   ||estimate["sourceYear"].as_i64().is_none()||estimate["sourceSampleCount"].as_u64().is_none_or(|n|n==0)
   ||estimate["sourceSnapshotSha256"].as_str().is_none_or(|s|s.len()!=64||!s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))
   ||["sourceMedianHours","targetHours","upliftRatio"].iter().any(|k|!decimal(&estimate[k],12,false)||estimate[k].as_str().unwrap().parse::<f64>().map_or(true,|n|!n.is_finite()||n<=0.0))
   ||estimate["upliftRatio"].as_str().unwrap().parse::<f64>().map_or(true,|n|!(0.03..=0.08).contains(&n)){return Err(invalid());}
  let keys=["sourceCityId","sourceCityName","sourceYear","sourceSampleCount","sourceMedianHours","upliftRatio","targetHours","sourceSnapshotSha256"];
  let summary:serde_json::Map<String,Value>=keys.iter().map(|k|(k.to_string(),estimate[k].clone())).collect();
  serde_json::json!({"status":"AVAILABLE","ratio":source["ratio"],"sampleCount":0,"methodVersion":"PV_IRRADIANCE_CITY_ESTIMATE_V1","estimate":summary})
 }else{
  if source["methodVersion"]!="PV_IRRADIANCE_EMPIRICAL_V1"||source["status"]!="AVAILABLE"
   ||!decimal(&source["ratio"],12,false)||source["ratio"].as_str().unwrap().parse::<f64>().map_or(true,|n|!n.is_finite()||n<=0.0)
   ||source["sampleCount"].as_u64().is_none_or(|n|n==0){return Err(invalid());}
  serde_json::json!({"status":"AVAILABLE","ratio":source["ratio"],"sampleCount":source["sampleCount"]})
 };
 if value!=&expected{return Err(invalid());}Ok(expected["status"]=="UNCALIBRATED")
}
fn wind_response(v:&Value,p:&Value)->Result<(),String>{
 if !settlement_fields(v,&["contractVersion","methodVersion","requestId","context","period","inputSha256","timestamps","capacityKw","hourlyGenerationKwh","projection","missingIndexes","negativeIndexes","warnings"],p,OPS[3])
  ||v["contractVersion"]!="1.0.0"||v["methodVersion"]!=OPS[3]||v["requestId"]!=p["requestId"]||v["context"]!=p["context"]||v["period"]!=p["period"]||v["timestamps"]!=p["timestamps"]||v["capacityKw"]!=p["capacityKw"]
  ||v["inputSha256"].as_str().is_none_or(|s|!crate::portable::valid_hash(s))
  ||v["timestamps"].as_array().is_none_or(|a|a.len()!=8760)
  ||v["hourlyGenerationKwh"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|v|!decimal(v,6,false))){return Err(invalid());}
 for key in ["missingIndexes","negativeIndexes"]{
  let rows=v[key].as_array().ok_or_else(invalid)?;let mut previous=None;
  for n in rows{let i=n.as_u64().filter(|i|*i<8760).ok_or_else(invalid)?;if previous.is_some_and(|n|n>=i){return Err(invalid());}previous=Some(i);}
 }
 let values=p["wind"]["values"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let flags=p["wind"]["missingFlags"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let missing:Vec<usize>=(0..8760).filter(|i|values[*i].is_null()||flags[*i]==true).collect();
 let negative:Vec<usize>=(0..8760).filter(|i|!values[*i].is_null()&&flags[*i]==false&&values[*i].as_f64().is_some_and(|n|n<0.0)).collect();
 if v["missingIndexes"]!=serde_json::json!(missing)||v["negativeIndexes"]!=serde_json::json!(negative){return Err(invalid());}
 let mapped=serde_json::json!({"contractVersion":"1.5.0","period":p["period"],"projection":{"operatingYears":p["lifecycle"]["operatingYears"],"classification":p["classification"],"confidenceClassification":p["confidenceClassification"]}});
 projection_response(&v["projection"],&mapped)?;
 if v["warnings"].as_array().is_none_or(|a|a.iter().any(|s|s.as_str().is_none_or(|s|!["MISSING_WIND_ZEROED","NEGATIVE_WIND_OBSERVATION","MONTHLY_CLASSIFICATION_INCOMPLETE","MISSING_LOAD_FOR_CONSUMPTION","MONTHLY_CONFIDENCE_INCOMPLETE"].contains(&s)))){return Err(invalid());}
 Ok(())
}
const COUPLED_HOURS:[&str;12]=["baseLoadKwh","servedBaseKwh","unservedBaseKwh","chargingRequestedKwh","chargingDeliveredKwh","chargingUnmetKwh","gridImportKwh","gridExportKwh","storageChargeKwh","storageDischargeKwh","dieselGenerationKwh","dumpedKwh"];
fn coupled_display(v:&Value)->bool{decimal(v,4,false)&&v.as_str().is_some_and(|s|s.split_once('.').is_some_and(|(_,f)|f.len()==4))}
fn coupled_indexes(v:&Value)->bool{
 let Some(a)=v.as_array()else{return false;};let mut before=None;
 for x in a{let Some(i)=x.as_u64().filter(|i|*i<8760)else{return false;};if before.is_some_and(|n|n>=i){return false;}before=Some(i);}true
}
fn coupled_flow_rows(v:&Value,weighted:bool,models:&BTreeSet<&str>)->bool{
 let Some(rows)=v.as_array().filter(|a|a.len()<=36)else{return false;};let mut seen=BTreeSet::new();
 for row in rows{
  if !fields(row,if weighted{&["source","sink","energyKwhExact","purchaseValueCnyExact"]}else{&["source","sink","energyKwhExact"]}){return false;}
  let Some(s)=row["source"].as_str()else{return false;};let Some(t)=row["sink"].as_str()else{return false;};
  if !["WIND","PV","DIESEL","STORAGE","GRID","INITIAL_STORAGE"].contains(&s)||!["BASE_LOAD","CHARGING","STORAGE","GRID","CURTAILMENT"].contains(&t)
   ||!seen.insert((s,t))||s=="GRID"&&["GRID","CURTAILMENT"].contains(&t)||t=="STORAGE"&&!["WIND","PV","GRID"].contains(&s)
   ||s!="GRID"&&!models.contains(if s=="INITIAL_STORAGE"{"STORAGE"}else{s})||t=="STORAGE"&&!models.contains("STORAGE")||t=="CHARGING"&&!models.contains("CHARGING"){return false;}
  if weighted{
   if !settlement_rational(&row["energyKwhExact"],false)||!row["purchaseValueCnyExact"].is_null()&&!settlement_rational(&row["purchaseValueCnyExact"],true){return false;}
  }else if row["energyKwhExact"].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|n|!settlement_rational(n,false))){return false;}
 }true
}
fn statistical_classification(c:&Value,context:&Value)->bool{
 if c.is_null(){return true;}
 if !fields(c,&["mode","minuteCounts","sourceReferences"])||!matches!(c["mode"].as_str(),Some("TOU"|"SPOT")){return false;}
 let Some(refs)=c["sourceReferences"].as_array().filter(|a|!a.is_empty())else{return false;};
 for r in refs{
  let published=fields(r,&["countryCode","releaseId"])&&uuid(&r["releaseId"]);
  let imported=c["mode"]=="SPOT"&&refs.len()==1&&fields(r,&["countryCode","sourceKind","importId","sourceSha256"])&&r["sourceKind"]=="PROJECT_USER_SPOT"&&uuid(&r["importId"])&&r["sourceSha256"].as_str().is_some_and(|v|v.len()==64&&v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')));
  if r["countryCode"]!=context["countryCode"]||!published&&!imported{return false;}
 }
 c["minuteCounts"].as_array().is_some_and(|a|a.len()==8760&&a.iter().all(|row|row.as_array().is_some_and(|r|r.len()==5&&r.iter().all(|n|n.as_u64().is_some_and(|n|n<=60))&&r.iter().map(|n|n.as_u64().unwrap()).sum::<u64>()<=60)))
}
fn statistical_request_basis(v:&Value,context:&Value)->bool{
 let mut names=vec!["methodVersion","classification"];
 if let Some(y)=v.get("storageFirstReplacementYear"){names.push("storageFirstReplacementYear");if y.as_u64().is_none_or(|n|!(2..=100).contains(&n)){return false;}}
 if let Some(b)=v.get("billingClassification"){
  names.push("billingClassification");if v["classification"]["mode"]!="SPOT"||!b.is_null()&&b["mode"]!="TOU"||!statistical_classification(b,context){return false;}
 }
 if !fields(v,&names)||v["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"||!statistical_classification(&v["classification"],context){return false;}
 if v.get("billingClassification").is_some()&&v["classification"]["minuteCounts"].as_array().is_none_or(|a|a.iter().any(|r|r.as_array().is_none_or(|r|{let sum=r.iter().map(|n|n.as_u64().unwrap_or(61)).sum::<u64>();sum!=0&&(sum!=60||!r.iter().any(|n|n.as_u64()==Some(60)))}))){return false;}
 true
}
fn billing_delivered_quantities(v:&Value)->bool{
 v.as_object().is_some_and(|o|!o.is_empty()&&o.len()<=6&&o.iter().all(|(k,q)|["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY","UNCLASSIFIED"].contains(&k.as_str())&&settlement_rational(q,false)))
}

fn statistical_bands(v:&Value,models:&BTreeSet<&str>)->bool{
 let Some(rows)=v.as_array().filter(|a|!a.is_empty()&&a.len()<=6)else{return false;};let mut seen=BTreeSet::new();let mut totals=COUPLED_HOURS.to_vec();totals.push("dieselFuelLiters");
 rows.iter().all(|b|fields(b,&["band","hoursExact","totals","generationKwh","flows","storageCyclesExact","referencePriceCnyPerKwhExact"])
  &&b["band"].as_str().is_some_and(|s|["SHARP_PEAK","PEAK","FLAT","VALLEY","DEEP_VALLEY","UNCLASSIFIED","RESIDENTIAL"].contains(&s)&&seen.insert(s))
  &&settlement_rational(&b["hoursExact"],false)&&settlement_rational(&b["storageCyclesExact"],false)&&(b["referencePriceCnyPerKwhExact"].is_null()||settlement_rational(&b["referencePriceCnyPerKwhExact"],true))
  &&fields(&b["totals"],&totals)&&totals.iter().all(|k|settlement_rational(&b["totals"][k],false))&&fields(&b["generationKwh"],&["WIND","PV","DIESEL"])&&["WIND","PV","DIESEL"].iter().all(|k|settlement_rational(&b["generationKwh"][k],false))&&coupled_flow_rows(&b["flows"],true,models))
}
fn statistical_result_basis(v:&Value,p:&Value,years:&Value,models:&BTreeSet<&str>)->bool{
 let billing=p["statisticalBasis"].get("billingClassification");let mut names=vec!["methodVersion","classification","sourceAllocation","valuationSourceIdentity","models","modelCodes","months","storage"];
 if let Some(c)=billing{names.push("billingClassification");let expected=if c.is_null(){serde_json::json!({"mode":"UNCLASSIFIED","sourceReferences":[]})}else{serde_json::json!({"mode":c["mode"],"sourceReferences":c["sourceReferences"]})};if !models.contains("CHARGING")||v["billingClassification"]!=expected{return false;}}
 if !fields(v,&names)||v["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"{return false;}
 let c=&p["statisticalBasis"]["classification"];let mode=if c.is_null(){if p["context"]["projectType"]=="RESIDENTIAL"{"RESIDENTIAL"}else{"UNCLASSIFIED"}}else{c["mode"].as_str().unwrap_or("")};
 let refs=if c.is_null(){serde_json::json!([])}else{c["sourceReferences"].clone()};let allocation=p["overrides"].get("sourceAllocation").unwrap_or(&p["profile"]["configuration"]["parameters"]["sourceAllocation"]);
 if v["classification"]!=serde_json::json!({"mode":mode,"sourceReferences":refs})||&v["sourceAllocation"]!=allocation||v["modelCodes"]!=serde_json::json!(models.iter().collect::<Vec<_>>())||v["valuationSourceIdentity"]!=p["valuation"]["sourceIdentity"]{return false;}
 let Some(renewables)=v["models"].as_object()else{return false;};if renewables.len()!=models.iter().filter(|m|matches!(**m,"WIND"|"PV")).count(){return false;}
 for(code,m)in renewables{if p["models"].as_array().and_then(|rows|rows.iter().find(|r|r["modelCode"]==code.as_str())).is_none_or(|r|r["consumptionMode"]!=m["consumptionMode"]){return false;}if !models.contains(code.as_str())||!matches!(code.as_str(),"WIND"|"PV")||!fields(m,&["annualDegradation","consumptionMode"])||!matches!(m["consumptionMode"].as_str(),Some("ONSITE"|"FULL_EXPORT"|"ONSITE_CURTAIL"))||!m["annualDegradation"].is_null()&&!settlement_rational(&m["annualDegradation"],false){return false;}}
 let Some(months)=v["months"].as_array().filter(|a|a.len()==12)else{return false;};for(i,m)in months.iter().enumerate(){let mut names=vec!["month","bands"];if billing.is_some(){names.push("billingDeliveredKwhByBand");if !billing_delivered_quantities(&m["billingDeliveredKwhByBand"])||m["billingDeliveredKwhByBand"]!=years[0]["months"][i]["billingDeliveredKwhByBand"]{return false;}}if !fields(m,&names)||m["month"]!=years[0]["months"][i]["month"]||m["bands"]!=years[0]["months"][i]["bands"]{return false;}}
 let st=&v["storage"];if st.is_null(){return !models.contains("STORAGE");}let mut names=vec!["initialSoh","firstCycles","firstChargeKwh","firstDischargeKwh","initialInventoryDischargeKwh","repeatChargeBySourceKwh","repeatDischargeKwh","cyclesPerPercent","cycleLife","sohThreshold","replacementMode"];if st.get("firstReplacementYear").is_some(){names.push("firstReplacementYear");}if st.get("firstReplacementYear")!=p["statisticalBasis"].get("storageFirstReplacementYear")||!models.contains("STORAGE")||!fields(st,&names){return false;}
 if !matches!(st["replacementMode"].as_str(),Some("SOH_THRESHOLD"|"CUMULATIVE_EFC"))||!fields(&st["repeatChargeBySourceKwh"],&["WIND","PV","GRID"]){return false;}
 st.as_object().unwrap().iter().all(|(k,q)|if k=="firstReplacementYear"{q.as_u64().is_some_and(|y|y>=2&&years.as_array().is_some_and(|a|y<=a.len() as u64))}else if k=="replacementMode"{true}else if k=="repeatChargeBySourceKwh"{q.as_object().unwrap().values().all(|q|settlement_rational(q,false))}else{settlement_rational(q,false)})
}
fn coupled_response(v:&Value,p:&Value)->Result<(),String>{
 let statistical=matches!(p["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"));let compiled=p["contractVersion"]=="1.1.0"||statistical;
 let mut names=vec!["contractVersion","methodVersion","requestId","context","runId","inputSha256","period","timestamps","hourly","sourceFlows","models","projection","missingIndexes","warnings"];
 if compiled {names.extend(["numericPolicy","numericRemainders"]);crate::coupled_resident::validate_policy(&v["numericPolicy"])?;if v["numericPolicy"]!=p["numericPolicy"]{return Err(invalid());}}
 if !fields(v,&names)
  ||v["contractVersion"]!=p["contractVersion"]||v["methodVersion"]!=if statistical{"COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1"}else if compiled{"COUPLED_COMPILED_FINITE_V1"}else{OPS[6]}||v["requestId"]!=p["requestId"]||v["runId"]!=p["requestId"]||v["context"]!=p["context"]||v["period"]!=p["period"]||v["timestamps"]!=p["timestamps"]
  {return Err(invalid());}
 let hash_started=std::time::Instant::now();let expected_hash=coupled_request_hash(p)?;crate::coupled_resident::trace_timing("saved_formal_hash",0,"COUPLED",serde_json::json!({"wallMs":hash_started.elapsed().as_secs_f64()*1000.}));
 if v["inputSha256"]!=expected_hash||!fields(&v["hourly"],&COUPLED_HOURS)
  ||COUPLED_HOURS.iter().any(|k|v["hourly"][k].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|q|!coupled_display(q)))){return Err(invalid());}
 let missing:Vec<usize>=p["baseLoadKwh"].as_array().ok_or_else(invalid)?.iter().enumerate().filter_map(|(i,q)|q.is_null().then_some(i)).collect();
 if v["missingIndexes"]!=serde_json::json!(missing){return Err(invalid());}
 let models:BTreeSet<&str>=p["models"].as_array().ok_or_else(invalid)?.iter().filter_map(|m|m["modelCode"].as_str()).collect();
 if !coupled_flow_rows(&v["sourceFlows"],false,&models){return Err(invalid());}
 let n=p["overrides"].get("operatingYears").unwrap_or(&p["profile"]["configuration"]["parameters"]["operatingYears"]).as_u64().ok_or_else(invalid)? as usize;
 let codes=["WIND","PV","STORAGE","DIESEL","CHARGING"];let selected:Vec<&str>=codes.into_iter().filter(|c|models.contains(c)).collect();
 let rows=v["models"].as_array().filter(|a|a.len()==selected.len()).ok_or_else(invalid)?;
 for (code,row) in selected.iter().zip(rows){
  if !fields(row,&["modelCode","physical","actual","annualSummary"])||row["modelCode"]!=*code||!fields(&row["physical"],&["capacityKw","capacityKwh","missingIndexes"])
   ||!coupled_display(&row["physical"]["capacityKw"])||!coupled_indexes(&row["physical"]["missingIndexes"])
   ||(*code=="STORAGE"&&!coupled_display(&row["physical"]["capacityKwh"]))||(*code!="STORAGE"&&!row["physical"]["capacityKwh"].is_null())
   ||!fields(&row["actual"],&["outputKwh","inputKwh","toSiteLoadKwh"])
   ||["outputKwh","inputKwh","toSiteLoadKwh"].iter().any(|k|row["actual"][k].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|q|!coupled_display(q)))){return Err(invalid());}
  let summaries=row["annualSummary"].as_array().filter(|a|a.len()==n).ok_or_else(invalid)?;
  for(i,s)in summaries.iter().enumerate(){if !fields(s,&["year","outputKwh","inputKwh","toSiteLoadKwh"])||s["year"].as_u64()!=Some(i as u64+1)||["outputKwh","inputKwh","toSiteLoadKwh"].iter().any(|k|!coupled_display(&s[k])){return Err(invalid());}}
 }
 let projection=&v["projection"];
 if !fields(projection,if statistical{&["operatingYears","years","methodVersion","firstYearStatistics"]}else{&["operatingYears","years"]})||projection["operatingYears"].as_u64()!=Some(n as u64){return Err(invalid());}
 let years=projection["years"].as_array().filter(|a|a.len()==n).ok_or_else(invalid)?;
 if statistical&&(n>100||projection["methodVersion"]!="FIRST_YEAR_BAND_STATISTICS_V1"||!statistical_result_basis(&projection["firstYearStatistics"],p,&projection["years"],&models)){return Err(invalid());}
 let start=p["period"]["start"].as_str().ok_or_else(invalid)?;let start_year:u64=start.get(..4).and_then(|s|s.parse().ok()).ok_or_else(invalid)?;let start_month:u64=start.get(5..7).and_then(|s|s.parse().ok()).ok_or_else(invalid)?;
 let storage_fields=["startSohExact","endSohExact","energyFactorExact","cyclesExact","cumulativeCyclesExact","initialInventoryDischargeKwhExact"];
 let mut totals_fields=COUPLED_HOURS.to_vec();totals_fields.push("dieselFuelLiters");
 for (yi,year) in years.iter().enumerate(){
  if !fields(year,if statistical{&["year","months","storage","basis"]}else{&["year","months","storage"]})||statistical&&year["basis"]!=if yi==0{"FIRST_YEAR_ACTUAL"}else{"FIRST_YEAR_BAND_STATISTICS"}||year["year"].as_u64()!=Some(yi as u64+1)||year["storage"].is_null()==models.contains("STORAGE"){return Err(invalid());}
  if !year["storage"].is_null(){let s=&year["storage"];let mut names=storage_fields.to_vec();names.extend(["replacedAtStart","replacementNextYear"]);if !statistical{names.push("sourceLimited");}
   if !fields(s,&names)||storage_fields.iter().any(|k|!settlement_rational(&s[k],false))||["replacedAtStart","replacementNextYear"].iter().any(|k|!s[k].is_boolean())||!statistical&&!s["sourceLimited"].is_boolean(){return Err(invalid());}}
  let months=year["months"].as_array().filter(|a|a.len()==12).ok_or_else(invalid)?;
  for (mi,month) in months.iter().enumerate(){let absolute=start_year*12+start_month-1+yi as u64*12+mi as u64;let expected=format!("{:04}-{:02}",absolute/12,absolute%12+1);
   let mut month_fields=vec!["month","totals","generationKwh","flows"];
   if statistical{month_fields.push("bands");}
   if p["statisticalBasis"].get("billingClassification").is_some(){month_fields.push("billingDeliveredKwhByBand");if !billing_delivered_quantities(&month["billingDeliveredKwhByBand"])||month["billingDeliveredKwhByBand"]!=years[0]["months"][mi]["billingDeliveredKwhByBand"]{return Err(invalid());}}
   if !fields(month,&month_fields)||statistical&&!statistical_bands(&month["bands"],&models)||month["month"]!=expected||!fields(&month["totals"],&totals_fields)
    ||totals_fields.iter().any(|k|!settlement_rational(&month["totals"][k],false))||!fields(&month["generationKwh"],&["WIND","PV","DIESEL"])
    ||["WIND","PV","DIESEL"].iter().any(|k|!settlement_rational(&month["generationKwh"][k],false))||!coupled_flow_rows(&month["flows"],true,&models){return Err(invalid());}
  }
 }
 if statistical&&v["numericRemainders"]!=serde_json::json!([]){return Err(invalid());}
 if compiled&&!statistical{
  let tails=v["numericRemainders"].as_array().filter(|a|a.len()<=8760*n.saturating_sub(1)*2).ok_or_else(invalid)?;let mut seen=BTreeSet::new();
  for r in tails{
   if !fields(r,&["year","month","hour","source","sink","energyKwh","rawCapKwh","workingChargeKwh","valuationCny","isPhysicalLoss","isCashIncome"])
    ||r["year"].as_u64().is_none_or(|y|y<2||y>n as u64)||r["hour"].as_u64().is_none_or(|h|h>=8760)||r["source"]!="PV"||!matches!(r["sink"].as_str(),Some("GRID"|"CURTAILMENT"))
    ||["energyKwh","rawCapKwh","workingChargeKwh"].iter().any(|k|!settlement_rational(&r[k],false))
    ||!r["valuationCny"].is_null()&&!settlement_rational(&r["valuationCny"],true)||r["isPhysicalLoss"]!=false||r["isCashIncome"]!=false
    ||!seen.insert((r["year"].as_u64(),r["hour"].as_u64(),r["sink"].as_str())){return Err(invalid());}
   let h=r["hour"].as_u64().unwrap() as usize;let stamp=p["timestamps"][h].as_str().ok_or_else(invalid)?;
   let y=stamp.get(..4).and_then(|v|v.parse::<u64>().ok()).ok_or_else(invalid)?+r["year"].as_u64().unwrap()-1;
   if r["month"]!=format!("{y:04}-{}",stamp.get(5..7).ok_or_else(invalid)?){return Err(invalid());}
  }
 }
 let warnings=["BASE_LOAD_DATA_INCOMPLETE","WEATHER_DATA_INCOMPLETE","UNSERVED_BASE_LOAD","UNSERVED_CHARGING_DEMAND","STORAGE_ANNUAL_SOURCE_LIMITED","VALUATION_PRICE_INCOMPLETE"];let mut seen=BTreeSet::new();
 if v["warnings"].as_array().is_none_or(|a|a.iter().any(|w|w.as_str().is_none_or(|s|!warnings.contains(&s)||statistical&&s=="STORAGE_ANNUAL_SOURCE_LIMITED"||!seen.insert(s)))){return Err(invalid());}
 Ok(())
}
fn validate_response(response:Value,request:&Value)->Result<Value,String>{
 validate_envelope(request)?;
 if !fields(&response,&["protocolVersion","requestId","operation","ok","result"])||response["protocolVersion"]!=1||response["requestId"]!=request["requestId"]
  ||response["operation"]!=request["operation"]||response["ok"]!=true{return Err(invalid());}
 let value=&response["result"];let payload=&request["payload"];
 if request["operation"]==OPS[0]{cable_response(value,&payload["profile"])?;return Ok(value.clone());}
 if request["operation"]==OPS[2]{storage_response(value,payload)?;return Ok(value.clone());}
 if request["operation"]==OPS[3]{wind_response(value,payload)?;return Ok(value.clone());}
 if request["operation"]==OPS[4]{charging_response(value,payload)?;return Ok(value.clone());}
 if request["operation"]==OPS[5]{diesel_response(value,payload)?;return Ok(value.clone());}
 if request["operation"]==OPS[6]{coupled_response(value,payload)?;return Ok(value.clone());}
 if request["operation"]==OPS[7]{financial_response(value,payload)?;return Ok(value.clone());}
 let execution13=matches!(payload["contractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0"));let execution12=payload["contractVersion"]=="1.2.0"||execution13;let lifetime=payload["contractVersion"]=="1.1.0"||execution12;
 let mut names=vec!["contractVersion","methodVersion","solarMethodVersion","requestId","context","period","timestamps","generationKwh","annualGenerationKwh","roundingDifferenceKwh","baselineEfficiencyPercent","correctedEfficiencyPercent","defaultReference","productReferences","cableResults","quality"];
 if lifetime{names.push("projection");}
 if execution12{names.push("geometryComparison");}
 if payload["contractVersion"]=="1.5.0"{names.push("irradianceCorrection");}
 if !settlement_fields(value,&names,payload,OPS[1])
  ||value["contractVersion"]!=payload["contractVersion"]||!(value["contractVersion"]=="1.0.0"||lifetime)||value["methodVersion"]!=OPS[1]||value["solarMethodVersion"]!="NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1"
  ||value["requestId"]!=request["requestId"]||value["context"]!=payload["context"]||value["period"]!=payload["period"]
  ||value["timestamps"]!=payload["timestamps"]||value["timestamps"].as_array().is_none_or(|v|v.len()!=8760)
  ||value["generationKwh"].as_array().is_none_or(|v|v.len()!=8760||v.iter().any(|v|!decimal(v,2,false)))
  ||!decimal(&value["annualGenerationKwh"],2,false)||!decimal(&value["roundingDifferenceKwh"],2,true)
  ||["baselineEfficiencyPercent","correctedEfficiencyPercent"].iter().any(|key|!decimal(&value[key],4,false)||value[key].as_str().unwrap().parse::<f64>().map_or(true,|v|v<0.0||v>100.0))
  ||!reference_matches(&value["defaultReference"],&payload["defaults"],&["objectId","releaseId","version","countryCode","presetKey","contentSha256"])
  ||value["productReferences"]!=payload["equipment"]||!value["cableResults"].is_object()
  ||!fields(&value["quality"],&["missingRadiationIndexes","missingLoadIndexes","negativeRadiationIndexes","issues"]){return Err(invalid());}
 let mut expected_issues=Vec::new();
 for (key,code) in [("missingRadiationIndexes","MISSING_RADIATION_ZEROED"),("missingLoadIndexes",if execution12{"MISSING_LOAD_FOR_CONSUMPTION"}else{"MISSING_LOAD_ZEROED"}),("negativeRadiationIndexes","NEGATIVE_RADIATION_OBSERVATION")]{
  let indexes=indices(&value["quality"][key])?;
  if !indexes.is_empty(){expected_issues.push(serde_json::json!({"level":"WARNING","code":code,"count":indexes.len()}));}
  for i in indexes{if key=="missingRadiationIndexes"&&value["generationKwh"][i].as_str().unwrap().parse::<f64>().map_err(|_|invalid())?!=0.0{return Err(invalid());}}
 }
 if lifetime{
  let incomplete=projection_response(&value["projection"],payload)?;
  if value["projection"]["years"][0]["generationKwh"]!=value["annualGenerationKwh"]{return Err(invalid());}
  if incomplete>0{expected_issues.push(serde_json::json!({"level":"WARNING","code":"MONTHLY_CLASSIFICATION_INCOMPLETE","count":incomplete}));}
 }
 if execution12{
  let count=value["projection"]["monthly"].as_array().ok_or_else(invalid)?.iter().filter(|row|row["confidenceComplete"]==false).count();
  if count>0{expected_issues.push(serde_json::json!({"level":"WARNING","code":"MONTHLY_CONFIDENCE_INCOMPLETE","count":count}));}
  geometry_response(&value["geometryComparison"],payload)?;
 }
 if payload["contractVersion"]=="1.5.0"&&calibration_response(&value["irradianceCorrection"],&payload["radiation"])?{
  expected_issues.push(serde_json::json!({"level":"WARNING","code":"IRRADIANCE_UNCALIBRATED","count":1}));
 }
 if value["quality"]["issues"]!=serde_json::json!(expected_issues){return Err(invalid());}
 let profiles=payload["cableProfiles"].as_object().ok_or_else(invalid)?;
 let lines=value["cableResults"].as_object().unwrap();
 if lines.len()!=profiles.len(){return Err(invalid());}
 for (segment,profile) in profiles{let row=&value["cableResults"][segment];if !fields(row,&["baseline","current"]){return Err(invalid());}
  cable_response(&row["baseline"],profile)?;cable_response(&row["current"],profile)?;
 }
 Ok(value.clone())
}

fn charging_response(v:&Value,p:&Value)->Result<(),String>{
 if !settlement_fields(v,&["contractVersion","methodVersion","requestId","context","period","inputSha256","timestamps","hourly","daily","monthly","annual","missingIndexes","warnings","sources"],p,OPS[4])
  ||v["contractVersion"]!="1.0.0"||v["methodVersion"]!=OPS[4]||v["requestId"]!=p["requestId"]||v["context"]!=p["context"]||v["period"]!=p["period"]||v["timestamps"]!=p["timestamps"]||v["sources"]!=p["sources"]
  ||v["inputSha256"]!=crate::portable::digest(&serde_json::to_vec(p).map_err(|_|invalid())?){return Err(invalid());}
 let stamps=v["timestamps"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let hourly=&v["hourly"];if !fields(hourly,&["gridKwh","deliveredKwh","lossKwh","siteLoadKw"]){return Err(invalid());}
 for key in ["gridKwh","deliveredKwh","lossKwh","siteLoadKw"]{if hourly[key].as_array().is_none_or(|a|a.len()!=8760||a.iter().any(|n|!decimal(n,12,key=="siteLoadKw"))){return Err(invalid());}}
 let daily=v["daily"].as_array().filter(|a|a.len()==365).ok_or_else(invalid)?;
 for (i,row) in daily.iter().enumerate(){let stamp=stamps[i*24].as_str().filter(|s|s.is_ascii()&&s.len()==19).ok_or_else(invalid)?;
  if !fields(row,&["date","requestedKwh","deliveredKwh","unmetKwh"])||row["date"]!=stamp[..10]||["requestedKwh","deliveredKwh","unmetKwh"].iter().any(|k|!decimal(&row[k],12,false)){return Err(invalid());}}
 let mut months=vec![];for stamp in stamps{let s=stamp.as_str().filter(|s|s.is_ascii()&&s.len()==19).ok_or_else(invalid)?;if months.last().copied()!=Some(&s[..7]){months.push(&s[..7]);}}
 if months.len()!=12{return Err(invalid());}
 let monthly=v["monthly"].as_array().filter(|a|a.len()==12).ok_or_else(invalid)?;
 let summary_fields=["requestedKwh","deliveredKwh","unmetKwh","gridKwh","lossKwh","auxiliaryKwh","peakSiteKw","satisfactionRatio","utilizationRatio","limitedHours","limitedKwh"];
 for (index,row) in monthly.iter().chain(std::iter::once(&v["annual"])).enumerate(){let mut names=summary_fields.to_vec();if index<12{names.push("month");if row["month"]!=months[index]{return Err(invalid());}}
  if !fields(row,&names){return Err(invalid());}
  for key in summary_fields{if key=="limitedHours"{if row[key].as_u64().is_none_or(|n|n>8760){return Err(invalid());}}else if key.ends_with("Ratio")&&row[key].is_null(){continue;}else if !decimal(&row[key],12,key=="peakSiteKw"){return Err(invalid());}}
 }
 let loads=p["baseLoadKwh"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let expected=loads.iter().enumerate().filter_map(|(i,n)|n.is_null().then_some(i)).collect::<Vec<_>>();if indices(&v["missingIndexes"])?!=expected{return Err(invalid());}
 let mut warnings=vec![];if !expected.is_empty(){warnings.push("BASE_LOAD_MISSING_INTERNAL_ZERO");}
 if p["equipment"].as_array().ok_or_else(invalid)?.iter().all(|r|r["count"]==0){warnings.push("NO_EQUIPMENT");}
 if v["warnings"]!=serde_json::json!(warnings){return Err(invalid());}Ok(())
}
fn diesel_response(v:&Value,p:&Value)->Result<(),String>{
 if !settlement_fields(v,&["contractVersion","methodVersion","requestId","context","period","inputSha256","timestamps","hourly","monthly","annual","missingIndexes","warnings","sources"],p,OPS[5])
  ||v["contractVersion"]!="1.0.0"||v["methodVersion"]!=OPS[5]||v["requestId"]!=p["requestId"]||v["context"]!=p["context"]||v["period"]!=p["period"]||v["timestamps"]!=p["timestamps"]||v["sources"]!=p["sources"]
  ||v["inputSha256"]!=crate::portable::digest(&serde_json::to_vec(p).map_err(|_|invalid())?){return Err(invalid());}
 let stamps=v["timestamps"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let energy=["generationKwh","toLoadKwh","excessKwh","unservedKwh","requestedKwh","fuelLiters"];
 let mut summary=energy.to_vec();summary.extend(["runningHours","starts"]);let mut hourly=summary.clone();hourly.push("onlineUnits");
 if !fields(&v["hourly"],&hourly){return Err(invalid());}
 let count=p["equipment"]["count"].as_u64().ok_or_else(invalid)?;
 for key in hourly{
  let values=v["hourly"][key].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
  for n in values{if energy.contains(&key){if !decimal(n,12,false){return Err(invalid());}}else if n.as_u64().is_none_or(|n|n>if key=="runningHours"{1}else{count}){return Err(invalid());}}
 }
 let mut months=vec![];for stamp in stamps{let t=stamp.as_str().filter(|s|s.is_ascii()&&s.len()==19).ok_or_else(invalid)?;if months.last().copied()!=Some(&t[..7]){months.push(&t[..7]);}}
 let rows=v["monthly"].as_array().filter(|a|a.len()==12&&months.len()==12).ok_or_else(invalid)?;
 for(i,row)in rows.iter().chain(std::iter::once(&v["annual"])).enumerate(){
  let mut keys=summary.clone();if i<12{keys.push("month");if row["month"]!=months[i]{return Err(invalid());}}
  if !fields(row,&keys)||energy.iter().any(|k|!decimal(&row[k],12,false))||row["runningHours"].as_u64().is_none_or(|n|n>8760)||row["starts"].as_u64().is_none_or(|n|n>count.saturating_mul(8760)){return Err(invalid());}
 }
 let loads=p["loadKwh"].as_array().filter(|a|a.len()==8760).ok_or_else(invalid)?;
 let missing=loads.iter().enumerate().filter_map(|(i,n)|n.is_null().then_some(i)).collect::<Vec<_>>();
 if indices(&v["missingIndexes"])?!=missing||v["warnings"]!=serde_json::json!(if missing.is_empty(){vec![]}else{vec!["LOAD_MISSING_INTERNAL_ZERO"]}){return Err(invalid());}
 Ok(())
}
fn validate_files(root:&Path,manifest:&Value)->Result<(),String>{
 let bad=||"FORMAL_RUNTIME_IDENTITY_INVALID".to_owned();
 let resident=manifest["contractVersion"]=="2.1.0";
 let coupled=matches!(manifest["contractVersion"].as_str(),Some("2.0.0"|"2.1.0"));
 let diesel=matches!(manifest["contractVersion"].as_str(),Some("1.9.0"|"2.0.0"|"2.1.0"));
 let charging=matches!(manifest["contractVersion"].as_str(),Some("1.8.0"|"1.9.0"|"2.0.0"|"2.1.0"));
 let wind=matches!(manifest["contractVersion"].as_str(),Some("1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0"));
 let storage=matches!(manifest["contractVersion"].as_str(),Some("1.5.0"|"1.6.0"|"1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0"));
 let mut names=vec!["schemaVersion","module","contractVersion","methodVersions","files","dependencies"];if resident{names.push("compiledKernel");}
 if !fields(manifest,&names)||manifest["schemaVersion"]!=1||manifest["module"]!="yhc_load.yhc_pv_formal"
  ||!matches!(manifest["contractVersion"].as_str(),Some("1.0.0"|"1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0"|"1.6.0"|"1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0"))||manifest["methodVersions"]!=if coupled{serde_json::json!(&OPS)}else if diesel{serde_json::json!(&OPS[..6])}else if charging{serde_json::json!(&OPS[..5])}else if wind{serde_json::json!(&OPS[..4])}else if storage{serde_json::json!(&OPS[..3])}else{serde_json::json!(&OPS[..2])}
  ||manifest["files"].as_array().is_none_or(|v|if coupled{let capability=v.iter().any(|r|r["name"]=="yhc_finance/capability.py");v.len()!=if resident{44+usize::from(capability)}else{41+usize::from(capability)}}else{v.len()!=if diesel{29}else if charging{26}else if wind{23}else if storage{19}else{6}})||manifest["dependencies"].as_array().is_none_or(|v|v.len()!=if wind{3}else{1}){return Err(bad());}
 let mut seen=BTreeSet::new();crate::portable::no_link_chain(root).map_err(|_|bad())?;
 for (entries,dependency) in [(&manifest["files"],false),(&manifest["dependencies"],true)]{
  for row in entries.as_array().unwrap(){
   if !fields(row,&["name","sizeBytes","sha256"]){return Err(bad());}
   let name=row["name"].as_str().ok_or_else(bad)?;
   if !dependency&&name=="yhc_finance/capability.py"&&!coupled{return Err(bad());}
   if if dependency{!(name=="yhc_pv/solar.py"||wind&&["yhc_wind/__init__.py","yhc_wind/core.py"].contains(&name))||!seen.insert(name)}else{!(MEMBERS.contains(&name)||storage&&STORAGE_MEMBERS.contains(&name)||wind&&WIND_MEMBERS.contains(&name)||charging&&CHARGING_MEMBERS.contains(&name)||diesel&&DIESEL_MEMBERS.contains(&name)||coupled&&COUPLED_MEMBERS.contains(&name)||resident&&RESIDENT_MEMBERS.contains(&name))||!seen.insert(name)}{return Err(bad());}
   let size=row["sizeBytes"].as_u64().filter(|size|*size>0&&*size<=1024*1024).ok_or_else(bad)?;
   let hash=row["sha256"].as_str().filter(|v|crate::portable::valid_hash(v)).ok_or_else(bad)?;
   let file=root.join(name);crate::portable::no_link_chain(&file).map_err(|_|bad())?;
   let meta=crate::portable::no_link(&file).map_err(|_|bad())?;if !meta.is_file()||meta.len()!=size{return Err(bad());}
   let bytes=fs::read(file).map_err(|_|bad())?;if bytes.len() as u64!=size||crate::portable::digest(&bytes)!=hash{return Err(bad());}
  }
 }
 Ok(())
}

pub(crate) fn resident_runtime_manifest(resource_dir:&Path)->Result<Value,String>{
 let path=crate::portable::runtime_path(resource_dir,"load-runtime/formal-runtime/manifest.json")?;crate::portable::no_link_chain(&path)?;
 let meta=fs::metadata(&path).map_err(|_|"FORMAL_RUNTIME_MISSING")?;if !meta.is_file()||meta.len()>65536{return Err("FORMAL_RUNTIME_IDENTITY_INVALID".into());}
 let manifest:Value=serde_json::from_slice(&fs::read(path).map_err(|_|"FORMAL_RUNTIME_MISSING")?).map_err(|_|"FORMAL_RUNTIME_IDENTITY_INVALID")?;
 if manifest["contractVersion"]!="2.1.0"{return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
 validate_files(&crate::portable::runtime_path(resource_dir,"load-engine/yhc_load")?,&manifest)?;
 crate::coupled_resident::validate_kernel(resource_dir,&manifest["compiledKernel"])?;Ok(manifest)
}
fn validate_resident_parts(original:&Value,bound:&Value,result:&Value)->Result<(),String>{
 if original["operation"]!=bound["operation"]||original["requestId"]!=bound["requestId"]||!matches!(original["operation"].as_str(),Some("COUPLED_FORMAL_FIRST_YEAR_V1"|"MODEL_FINANCIAL_STATEMENTS_V1")){return Err("PROJECT_RUN_OPERATION_INVALID".into());}
 let started=std::time::Instant::now();validate_envelope(bound)?;let input_ms=started.elapsed().as_secs_f64()*1000.;
 let checked=if bound["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"{coupled_response(result,&bound["payload"])}else{financial_response(result,&bound["payload"])};
 crate::coupled_resident::trace_timing("saved_record_check",0,bound["operation"].as_str().unwrap(),serde_json::json!({"inputValidationMs":input_ms,"resultValidationMs":started.elapsed().as_secs_f64()*1000.-input_ms}));checked
}
/// Borrow the original record. No result/envelope reconstruction or trust flag.
pub(crate) fn validate_saved_resident_record(record:&Value)->Result<(),String>{
 if !fields(record,&["operation","request","boundRequest","result","runtimeManifest"])||record["operation"]!=record["request"]["operation"]{return Err("PROJECT_ARCHIVE_CORRUPT".into());}
 validate_resident_parts(&record["request"],&record["boundRequest"],&record["result"])
}
pub(crate) fn checked_resident_record(original:Value,bound:Value,result:Value,manifest:&Value)->Result<CheckedProjectCalculation,String>{
 if original["operation"]!=bound["operation"]||original["requestId"]!=bound["requestId"]||!matches!(original["operation"].as_str(),Some("COUPLED_FORMAL_FIRST_YEAR_V1"|"MODEL_FINANCIAL_STATEMENTS_V1")) {return Err("PROJECT_RUN_OPERATION_INVALID".into());}
 validate_resident_parts(&original,&bound,&result)?;
 let operation=original["operation"].clone();
 Ok(CheckedProjectCalculation(Arc::new(Value::Object(serde_json::Map::from_iter([("operation".into(),operation),("request".into(),original),("boundRequest".into(),bound),("result".into(),result),("runtimeManifest".into(),manifest.clone())]))),None))
}
pub(crate) async fn compute(resource_dir:std::path::PathBuf,request:Value,jobs:Arc<FormalJobs>,owner:String)->Result<Value,String>{
 validate_envelope(&request)?;
 let flag=jobs.begin(&owner,request["requestId"].as_str().unwrap())?;
 compute_started(resource_dir,request,jobs,owner,flag).await
}
/// Not deserializable from IPC. Construction follows the same checked execution
/// path as the original tool; the actual validated runtime manifest is retained.
#[derive(Clone)]
pub(crate) struct CheckedProjectCalculation(Arc<Value>,Option<Arc<Value>>);
impl CheckedProjectCalculation {
 pub(crate) fn result(&self)->&Value{&self.0["result"]}
 pub(crate) fn display(&self)->Option<&Value>{self.1.as_deref()}
 pub(crate) fn with_display(mut self,display:Value)->Result<Self,String>{
  let result=self.result();let bad=||"KEY_METRICS_FULL_MISMATCH".to_owned();
  if self.0["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"{
   validate_key_metrics(&display)?;
   if display["identity"]["requestId"]!=result["runId"]||display["identity"]["inputSha256"]!=result["inputSha256"]{return Err(bad());}
  }else{
   let combined=result["views"].as_array().and_then(|v|v.iter().find(|v|v["scopeCode"]=="COMBINED")).ok_or_else(bad)?;
   let initial=combined["tables"].as_array().and_then(|v|v.iter().find(|v|v["sectionId"]=="project_cf")).and_then(|v|v["rows"].as_array()).and_then(|v|v.iter().find(|v|v["lineId"]=="project_cf.total_outflow")).and_then(|v|v["cells"].as_array()).and_then(|v|v.first()).ok_or_else(bad)?;
   if display["requestId"]!=result["requestId"]||display["runIdentity"]!=result["runIdentity"]||display["evaluationIdentity"]!=result["evaluationIdentity"]||display["ledgerId"]!=result["ledgerId"]||display["metrics"]!=combined["metrics"]||display["initialInvestment"]!=*initial{return Err(bad());}
  }
  self.1=Some(Arc::new(display));Ok(self)
 }

 pub(crate) fn into_record(self)->Value{Arc::try_unwrap(self.0).unwrap_or_else(|v|(*v).clone())}
 pub(crate) fn into_shared_record(self)->Arc<Value>{self.0}
}
pub(crate) async fn compute_started_record(resource_dir:std::path::PathBuf,original:Value,bound:Value,jobs:Arc<FormalJobs>,owner:String,flag:Arc<AtomicBool>)->Result<CheckedProjectCalculation,String>{
 if !matches!(original["operation"].as_str(),Some("COUPLED_FORMAL_FIRST_YEAR_V1"|"MODEL_FINANCIAL_STATEMENTS_V1"))||original["operation"]!=bound["operation"]||original["requestId"]!=bound["requestId"]{
  jobs.finish(&owner,&flag)?;return Err("PROJECT_RUN_OPERATION_INVALID".into());
 }
 let (result,manifest)=compute_started_inner(resource_dir,bound.clone(),jobs,owner,flag).await?;
 Ok(CheckedProjectCalculation(Arc::new(serde_json::json!({"operation":original["operation"],"request":original,"boundRequest":bound,"result":result,"runtimeManifest":manifest})),None))
}
pub(crate) async fn compute_started(resource_dir:std::path::PathBuf,request:Value,jobs:Arc<FormalJobs>,owner:String,flag:Arc<AtomicBool>)->Result<Value,String>{
 compute_started_inner(resource_dir,request,jobs,owner,flag).await.map(|(result,_)|result)
}
async fn compute_started_inner(resource_dir:std::path::PathBuf,request:Value,jobs:Arc<FormalJobs>,owner:String,flag:Arc<AtomicBool>)->Result<(Value,Value),String>{
 if request["payload"]["contractVersion"]=="1.1.0"&&request["operation"]==OPS[6]{jobs.finish(&owner,&flag)?;return Err("FORMAL_RESIDENT_REQUIRED".into());}
 if let Err(error)=validate_envelope(&request){jobs.finish(&owner,&flag)?;return Err(error);}
 if !jobs.current(&owner,&flag)?{jobs.finish(&owner,&flag)?;return Err("FORMAL_CANCELLED".into());}
 let worker_flag=flag.clone();
 let outcome=tauri::async_runtime::spawn_blocking(move||{
  if worker_flag.load(Ordering::Acquire){return Err("FORMAL_CANCELLED".into());}
  let manifest_path=crate::portable::runtime_path(&resource_dir,"load-runtime/formal-runtime/manifest.json")?;
  let meta=fs::symlink_metadata(&manifest_path).map_err(|error|if error.kind()==std::io::ErrorKind::NotFound{"FORMAL_RUNTIME_MISSING"}else{"FORMAL_RUNTIME_IDENTITY_INVALID"})?;
  crate::portable::no_link_chain(&manifest_path).map_err(|_|"FORMAL_RUNTIME_IDENTITY_INVALID")?;
  if !meta.is_file()||meta.len()>64*1024{return Err("FORMAL_RUNTIME_IDENTITY_INVALID".into());}
  let bytes=fs::read(&manifest_path).map_err(|_|"FORMAL_RUNTIME_MISSING")?;
  if bytes.len()>64*1024{return Err("FORMAL_RUNTIME_IDENTITY_INVALID".into());}
  let manifest:Value=serde_json::from_slice(&bytes).map_err(|_|"FORMAL_RUNTIME_IDENTITY_INVALID")?;
  let root=crate::portable::runtime_path(&resource_dir,"load-engine/yhc_load")?;validate_files(&root,&manifest)?;
  if manifest["contractVersion"]=="2.1.0"{crate::coupled_resident::validate_kernel(&resource_dir,&manifest["compiledKernel"])?;}
  if manifest["methodVersions"].as_array().is_none_or(|methods|!methods.contains(&request["operation"])){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if matches!(request["operation"].as_str(),Some("COUPLED_FORMAL_FIRST_YEAR_V1"|"MODEL_FINANCIAL_STATEMENTS_V1"))&&!matches!(manifest["contractVersion"].as_str(),Some("2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[5]&&!matches!(manifest["contractVersion"].as_str(),Some("1.9.0"|"2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[4]&&!matches!(manifest["contractVersion"].as_str(),Some("1.8.0"|"1.9.0"|"2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[3]&&!matches!(manifest["contractVersion"].as_str(),Some("1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[2]&&!matches!(manifest["contractVersion"].as_str(),Some("1.5.0"|"1.6.0"|"1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[1]&&request["payload"]["contractVersion"]=="1.5.0"&&!matches!(manifest["contractVersion"].as_str(),Some("1.6.0"|"1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0")){return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  if request["operation"]==OPS[1]&&!matches!(manifest["contractVersion"].as_str(),Some("1.5.0"|"1.6.0"|"1.7.0"|"1.8.0"|"1.9.0"|"2.0.0"|"2.1.0"))&&match request["payload"]["contractVersion"].as_str(){
   Some("1.4.0")=>manifest["contractVersion"]!="1.4.0",
   Some("1.3.0")=>!matches!(manifest["contractVersion"].as_str(),Some("1.3.0"|"1.4.0"|"1.5.0")),
   Some("1.2.0")=>!matches!(manifest["contractVersion"].as_str(),Some("1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")),
   Some("1.1.0")=>!matches!(manifest["contractVersion"].as_str(),Some("1.1.0"|"1.2.0"|"1.3.0"|"1.4.0"|"1.5.0")),
   Some("1.0.0")=>false,_=>true}{return Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into());}
  let (exe,dir)=crate::load_runtime::locate_runtime(&resource_dir).map_err(|_|"FORMAL_RUNTIME_PYTHON_UNAVAILABLE")?;
  if let Some(b)=request.get("financialBinding"){if b["runtimeIdentity"]!=crate::financial_capability::digest(&manifest)?{return Err("FINANCIAL_RUNTIME_CHANGED".into());}}
  let mut numerical=request.clone();numerical.as_object_mut().unwrap().remove("financialBinding");
  let input=serde_json::to_vec(&numerical).map_err(|_|"FORMAL_REQUEST_INVALID")?;
  let response=crate::load_runtime::run_formal_input(&exe,&dir,input,std::time::Duration::from_secs(60),16*1024*1024,worker_flag)?;
  validate_response(response,&request).map(|result|(result,manifest))
 }).await.map_err(|_|"FORMAL_RUNTIME_TASK_FAILED".to_owned());
 // All outcomes, including spawn/identity/IO failure, release only this job.
 // A superseded/closed context cannot publish an otherwise successful result.
 let current=jobs.current(&owner,&flag);let cleanup=jobs.finish(&owner,&flag);
 if !current?{return Err("FORMAL_CANCELLED".into());}cleanup?;outcome?
}

// An unnamed, non-inherited job owns only the new fixed child. Windows closes
// this handle if the app dies; KILL_ON_JOB_CLOSE then prevents an orphan solver.
// No new dependency or global process manager; old operations never attach it.
#[cfg(windows)]
pub(crate) struct FormalChildJob(*mut std::ffi::c_void);
// Windows Job handles are not thread-affine. Ownership stays unique; only
// attach/drop access the handle, behind the resident process owner's Mutex.
#[cfg(windows)]
unsafe impl Send for FormalChildJob {}
#[cfg(windows)]
mod child_job_api{
 use std::ffi::c_void;
 #[repr(C)]
 pub struct BasicLimits{pub process_time:i64,pub job_time:i64,pub flags:u32,pub min_working:usize,pub max_working:usize,pub active_limit:u32,pub affinity:usize,pub priority:u32,pub scheduling:u32}
 #[repr(C)]
 pub struct ExtendedLimits{pub basic:BasicLimits,pub io:[u64;6],pub process_memory:usize,pub job_memory:usize,pub peak_process:usize,pub peak_job:usize}
 #[link(name="kernel32")]
 unsafe extern "system"{
  pub fn CreateJobObjectW(attributes:*const c_void,name:*const u16)->*mut c_void;
  pub fn SetInformationJobObject(job:*mut c_void,class:i32,info:*const c_void,length:u32)->i32;
  pub fn AssignProcessToJobObject(job:*mut c_void,process:*mut c_void)->i32;
  pub fn CloseHandle(handle:*mut c_void)->i32;
 }
}
#[cfg(windows)]
impl FormalChildJob{
 pub(crate) fn attach(child:&std::process::Child)->Result<Self,String>{
  use std::os::windows::io::AsRawHandle;
  unsafe{
   let handle=child_job_api::CreateJobObjectW(std::ptr::null(),std::ptr::null());
   if handle.is_null(){return Err("FORMAL_RUNTIME_JOB_FAILED".into());}
   let job=Self(handle);let mut info:child_job_api::ExtendedLimits=std::mem::zeroed();info.basic.flags=0x2000;
   if child_job_api::SetInformationJobObject(handle,9,(&info as *const child_job_api::ExtendedLimits).cast(),std::mem::size_of_val(&info) as u32)==0
    ||child_job_api::AssignProcessToJobObject(handle,child.as_raw_handle())==0{return Err("FORMAL_RUNTIME_JOB_FAILED".into());}
   Ok(job)
  }
 }
}
#[cfg(windows)]
impl Drop for FormalChildJob{fn drop(&mut self){unsafe{child_job_api::CloseHandle(self.0);}}}
#[cfg(not(windows))]
pub(crate) struct FormalChildJob;
#[cfg(not(windows))]
// Without a Windows job object only tests may start the packaged engine.
impl FormalChildJob{pub(crate) fn attach(_child:&std::process::Child)->Result<Self,String>{if cfg!(test){Ok(Self)}else{Err("FORMAL_RUNTIME_PLATFORM_UNSUPPORTED".into())}}}

#[cfg(test)]
mod tests {
 use super::*;
  fn diesel_bound_fixture()->(rusqlite::Connection,Value){
   let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   let defaults=json!({"modelCode":"DIESEL","revision":1,"defaults":{"strategy":"EMERGENCY_BACKUP"},"threshold":null});
   crate::simulation_preview_defaults::install(&mut db,&defaults).unwrap();
   let product=json!({"productId":"TEST-ONLY","revision":1,"status":"PUBLISHED","ownership":"PLATFORM","ownerUserId":null,"configurationVersion":"TEST-ONLY","priceVersion":"TEST-ONLY","draft":{"category":"DIESEL"}});
   db.execute("INSERT INTO platform_product_current VALUES('TEST-ONLY','DIESEL','','','Test','',?1)",[product.to_string()]).unwrap();
   let scene=json!({"configurationId":"00000000-0000-4000-8000-000000000123","ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","reference":{"modelCode":"DIESEL","primaryClass":"工商业"},"roles":{"DIESEL":[{"productId":"TEST-ONLY","ownership":"PLATFORM","ownerUserId":null}]}});
   db.execute("INSERT INTO platform_scene_configuration VALUES(?1,'TEST-ONLY','DIESEL','工商业','Test',?2)",rusqlite::params![scene["configurationId"].as_str(),scene.to_string()]).unwrap();
   db.execute("UPDATE platform_scene_configuration_head SET installed=1",[]).unwrap();
   let request=json!({"protocolVersion":1,"operation":"DIESEL_FORMAL_FIRST_YEAR_V1","requestId":ID,"payload":{"requestId":ID,"context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":ID},"sources":{"defaults":defaults,"scene":scene,"products":[product],"location":{"countryCode":"CN"}},"equipment":{"productId":"TEST-ONLY","configurationVersion":"TEST-ONLY","ratedPowerKw":"100"},"overrides":{"equipment":[{"ratedPowerKw":"240"}]}}});
   (db,request)
  }
  #[test]
  fn diesel_native_entry_binds_sources_and_preserves_explicit_overrides(){
   let(db,request)=diesel_bound_fixture();let before=request.clone();
   assert_eq!(crate::simulation_presets::verify_bound_releases(&db,&request).unwrap(),"CN");
   assert_eq!(request,before);
   let mut changed=request.clone();changed["payload"]["equipment"]["ratedPowerKw"]=json!("230");changed["payload"]["overrides"]=json!({"fields":["ratedPowerKw"],"values":{"ratedPowerKw":"230"}});
   assert!(crate::simulation_presets::verify_bound_releases(&db,&changed).is_ok());
  }
  #[test]
  fn diesel_physical_source_projection_keeps_owner_revision_and_physical_checks(){
   let(mut db,mut request)=diesel_bound_fixture();
   let mut owner=request["payload"]["sources"]["defaults"].clone();
   owner["revision"]=json!(2);
   owner["defaults"]["economicProfiles"]=json!({"COMMERCIAL_INDUSTRIAL":{"expense":{"annualFixedCny":"0"}}});
   crate::simulation_preview_defaults::install(&mut db,&owner).unwrap();
   request["payload"]["sources"]["defaults"]=owner;
   assert_eq!(crate::simulation_presets::verify_bound_releases(&db,&request).unwrap(),"CN");
   request["payload"]["sources"]["defaults"]["defaults"].as_object_mut().unwrap().remove("economicProfiles");
   let before=request.clone();
   assert_eq!(crate::simulation_presets::verify_bound_releases(&db,&request).unwrap(),"CN");
   assert_eq!(request,before);
   let mut forged=request.clone();forged["payload"]["sources"]["defaults"]["defaults"]["economicProfiles"]=json!({"COMMERCIAL_INDUSTRIAL":{"expense":{"annualFixedCny":"99"}}});
   assert!(crate::simulation_presets::verify_bound_releases(&db,&forged).is_err());
   for(pointer,value)in [("/payload/sources/defaults/revision",json!(1)),("/payload/sources/defaults/defaults/strategy",json!("PEAK_SHAVING")),("/payload/sources/products/0/configurationVersion",json!("other"))]{
    let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;
    assert!(crate::simulation_presets::verify_bound_releases(&db,&bad).is_err(),"{pointer}");
   }
  }
  #[test]
  fn diesel_native_entry_rejects_forged_missing_and_stale_sources(){
   let(db,request)=diesel_bound_fixture();
   for(pointer,value)in [("/payload/sources/defaults/revision",json!(2)),("/payload/sources/defaults/modelCode",json!("PV")),("/payload/sources/defaults",Value::Null),("/payload/sources/scene/revision",json!(2)),("/payload/sources/products/0/configurationVersion",json!("other")),("/payload/sources/products/0/ownership",json!("PERSONAL")),("/payload/sources/products/0/status",json!("STOPPED")),("/payload/sources/products",json!([])),("/payload/equipment/configurationVersion",json!("other")),("/payload/sources/location/countryCode",json!("VN"))]{
    let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;
    assert!(crate::simulation_presets::verify_bound_releases(&db,&bad).is_err(),"{pointer}");
   }
   let mut bad=request.clone();bad["payload"]["sources"]["products"]=json!([request["payload"]["sources"]["products"][0],request["payload"]["sources"]["products"][0]]);
   assert!(crate::simulation_presets::verify_bound_releases(&db,&bad).is_err());
   db.execute("DELETE FROM platform_product_current",[]).unwrap();
   assert!(crate::simulation_presets::verify_bound_releases(&db,&request).is_err());
  }
 #[test]
 #[ignore="explicit local Python synthetic fixture; no business database"]
 fn diesel_real_child_result_passes_native_validation(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let(db,bound)=diesel_bound_fixture();
  for strategy in ["EMERGENCY_BACKUP","PEAK_SHAVING"]{
  let script="import sys,json;sys.path.insert(0,'tests');from test_diesel_formal import request;from yhc_diesel_formal.core import calculate_formal_diesel;p=request();p['sources']=json.loads(sys.argv[1]);p['strategy']=sys.argv[2];p['equipment'].update(productId='TEST-ONLY',configurationVersion='TEST-ONLY');p['peakShavingLimitKw']='20' if p['strategy']=='PEAK_SHAVING' else None;print(json.dumps({'request':{'protocolVersion':1,'operation':'DIESEL_FORMAL_FIRST_YEAR_V1','requestId':p['requestId'],'payload':p},'result':calculate_formal_diesel(p)}))";
  let output=std::process::Command::new(std::env::var("YHC_DIESEL_TEST_PYTHON").unwrap()).args(["-B","-c",script,&bound["payload"]["sources"].to_string(),strategy]).current_dir(&source).output().unwrap();assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
  let fixture:Value=serde_json::from_slice(&output.stdout).unwrap();let request=&fixture["request"];
  assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");
  validate_project_source_overrides(&db,request).unwrap();
  let mut geometry=request.clone();bind_published_geometry(&db,&mut geometry).unwrap();assert_eq!(&geometry,request);
  let response=json!({"protocolVersion":1,"operation":"DIESEL_FORMAL_FIRST_YEAR_V1","requestId":request["requestId"],"ok":true,"result":fixture["result"]});
  assert_eq!(validate_response(response.clone(),request).unwrap(),fixture["result"]);
  for (field,value) in [("sources",json!({})),("inputSha256",json!("a".repeat(64))),("missingIndexes",json!([0]))]{let mut bad=response.clone();bad["result"][field]=value;assert!(validate_response(bad,request).is_err());}
  let mut bad=response;bad["result"]["monthly"][0]["month"]=json!("2099-01");assert!(validate_response(bad,request).is_err());
  if let Ok(path)=std::env::var("YHC_DIESEL_LOCAL_RESOURCES"){let root=std::path::PathBuf::from(path);assert!(!root.join("manifest.json").exists());let start=std::time::Instant::now();let result=tauri::async_runtime::block_on(compute(root,request.clone(),Arc::new(FormalJobs::default()),"diesel-owned-golden".into())).unwrap();assert_eq!(result,fixture["result"]);println!("DIESEL_FORMAL_ALL_OUTPUTS_EQUAL strategy={strategy} elapsed_ms={}",start.elapsed().as_millis());}
  }
 }
  fn charging_bound_fixture()->(rusqlite::Connection,Value){
   let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   let defaults=json!({"modelCode":"CHARGING","revision":1,"defaults":{"strategy":"IMMEDIATE"},"threshold":null});
   crate::simulation_preview_defaults::install(&mut db,&defaults).unwrap();
   let product=json!({"productId":"TEST-ONLY","revision":1,"status":"PUBLISHED","ownership":"PLATFORM","ownerUserId":null,"configurationVersion":"TEST-ONLY","priceVersion":"TEST-ONLY","draft":{"category":"CHARGING"}});
   db.execute("INSERT INTO platform_product_current VALUES('TEST-ONLY','CHARGING','','','Test','',?1)",[product.to_string()]).unwrap();
   let scene=json!({"configurationId":"00000000-0000-4000-8000-000000000123","ownership":"PLATFORM","ownerUserId":null,"revision":1,"status":"PUBLISHED","reference":{"modelCode":"CHARGING","primaryClass":"工商业"},"roles":{"CHARGING":[{"productId":"TEST-ONLY","ownership":"PLATFORM","ownerUserId":null}]}});
   db.execute("INSERT INTO platform_scene_configuration VALUES(?1,'TEST-ONLY','CHARGING','工商业','Test',?2)",rusqlite::params![scene["configurationId"].as_str(),scene.to_string()]).unwrap();
   db.execute("UPDATE platform_scene_configuration_head SET installed=1",[]).unwrap();
   let request=json!({"protocolVersion":1,"operation":"CHARGING_FORMAL_FIRST_YEAR_V1","requestId":ID,"payload":{"requestId":ID,"context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":ID},"sources":{"defaults":defaults,"scene":scene,"products":[product],"location":{"countryCode":"CN"}},"equipment":[{"productId":"TEST-ONLY","configurationVersion":"TEST-ONLY","ratedPowerKw":"240"}],"overrides":{"equipment":[{"ratedPowerKw":"240"}]}}});
   (db,request)
  }
  #[test]
  fn charging_native_entry_binds_sources_and_preserves_explicit_overrides(){
   let(db,request)=charging_bound_fixture();let before=request.clone();
   assert_eq!(crate::simulation_presets::verify_bound_releases(&db,&request).unwrap(),"CN");
   assert_eq!(request,before);
   let mut changed=request.clone();changed["payload"]["equipment"][0]["ratedPowerKw"]=json!("230");changed["payload"]["overrides"]["equipment"][0]["ratedPowerKw"]=json!("230");
   assert!(crate::simulation_presets::verify_bound_releases(&db,&changed).is_ok());
  }
  #[test]
  fn charging_native_entry_rejects_forged_missing_and_stale_sources(){
   let(db,request)=charging_bound_fixture();
   for(pointer,value)in [("/payload/sources/defaults/revision",json!(2)),("/payload/sources/defaults/modelCode",json!("PV")),("/payload/sources/defaults",Value::Null),("/payload/sources/scene/revision",json!(2)),("/payload/sources/products/0/configurationVersion",json!("other")),("/payload/sources/products/0/ownership",json!("PERSONAL")),("/payload/sources/products/0/status",json!("STOPPED")),("/payload/sources/products",json!([])),("/payload/equipment/0/configurationVersion",json!("other")),("/payload/sources/location/countryCode",json!("VN"))]{
    let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;
    assert!(crate::simulation_presets::verify_bound_releases(&db,&bad).is_err(),"{pointer}");
   }
   let mut bad=request.clone();bad["payload"]["sources"]["products"]=json!([request["payload"]["sources"]["products"][0],request["payload"]["sources"]["products"][0]]);
   assert!(crate::simulation_presets::verify_bound_releases(&db,&bad).is_err());
   db.execute("DELETE FROM platform_product_current",[]).unwrap();
   assert!(crate::simulation_presets::verify_bound_releases(&db,&request).is_err());
  }
 fn parent_metadata_fixture(level:&str)->(rusqlite::Connection,Value,String){
  let db=rusqlite::Connection::open_in_memory().unwrap();
  db.execute_batch("CREATE TABLE weather_resource_cache(country_code TEXT,region_object_id TEXT,source_year INTEGER,resource_version TEXT,metadata_json TEXT);").unwrap();
  let mut req=request();req["payload"]["contractVersion"]=json!("1.4.0");
  let r=json!({"countryCode":"CN","regionObjectId":"00000000-0000-4000-8000-000000000701","sourceYear":2024,"resourceVersion":"a".repeat(64),"artifactSha256":"b".repeat(64)});
  req["payload"]["radiation"]=json!({"reference":r});
  let tilt=json!({"status":"AVAILABLE","tiltDeg":"0.00","azimuthDeg":"180","albedo":"0.2","referenceYear":2024,"sourceArtifactSha256":"c".repeat(64),"methodVersion":"SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1"});
  let mut metadata=json!({"countryCode":"CN","regionObjectId":r["regionObjectId"],"year":2024,"level":level,"artifactSha256":r["artifactSha256"],"coordinates":[30,115],"coordinateSource":"SYNTHETIC_PUBLISHED","pvReferenceTilt":tilt});
  let canonical=serde_json::to_string(&metadata).unwrap();let version=crate::weather_resource::sha(canonical.as_bytes());metadata["resourceVersion"]=json!(version);
  req["payload"]["radiation"]["reference"]["resourceVersion"]=json!(version);req["payload"]["radiation"]["latitudeDeg"]=json!(30);req["payload"]["radiation"]["longitudeDeg"]=json!(115);
  req["payload"]["projection"]=json!({"geometryReference":{"tiltDeg":"0.00","azimuthDeg":"180","groundAlbedoRatio":"0.2","referenceYear":2024,"sourceArtifactSha256":"c".repeat(64),"methodVersion":"SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1"}});
  let envelope=json!({"metadata":metadata,"canonicalMetadataJson":canonical,"artifactByteLength":1});
  db.execute("INSERT INTO weather_resource_cache VALUES(?1,?2,?3,?4,?5)",rusqlite::params!["CN",r["regionObjectId"].as_str(),2024,version,envelope.to_string()]).unwrap();
  (db,req,canonical)
 }
 #[test]
 fn formal_runtime_government_coordinates_bind_city_sequence_canonical_without_rewriting_it(){
  let db=rusqlite::Connection::open_in_memory().unwrap();
  db.execute_batch("CREATE TABLE weather_resource_cache(country_code TEXT,region_object_id TEXT,source_year INTEGER,resource_version TEXT,metadata_json TEXT);").unwrap();
  let mut metadata=json!({"countryCode":"CN","regionObjectId":"34b73c75-559b-5810-bedc-d455366112ba","year":2024,"level":"CITY","artifactSha256":"b".repeat(64)});
  let canonical=metadata.to_string();let version=crate::weather_resource::sha(canonical.as_bytes());metadata["resourceVersion"]=json!(version);
  let envelope=json!({"metadata":metadata,"canonicalMetadataJson":canonical,"artifactByteLength":1});
  db.execute("INSERT INTO weather_resource_cache VALUES(?1,?2,?3,?4,?5)",rusqlite::params!["CN","34b73c75-559b-5810-bedc-d455366112ba",2024,version,envelope.to_string()]).unwrap();
  let reference=json!({"countryCode":"CN","regionObjectId":metadata["regionObjectId"],"sourceYear":2024,"resourceVersion":version,"artifactSha256":metadata["artifactSha256"]});
  let request=json!({"operation":"PV_FORMAL_FIRST_YEAR_V1","payload":{"contractVersion":"1.5.0","context":{"countryCode":"CN"},"radiation":{"reference":reference,"latitudeDeg":23.02486,"longitudeDeg":113.74373},"projection":{"geometryReference":null}}});
  let before=db.total_changes();let mut good=request.clone();bind_published_geometry(&db,&mut good).unwrap();
  assert_eq!(good["payload"]["radiation"]["metadataCanonicalJson"],canonical);
  assert_eq!(good["payload"]["radiation"]["reference"],reference);assert_eq!(db.total_changes(),before);
  assert_eq!(crate::weather_resource::cached_metadata(&db,"CN","34b73c75-559b-5810-bedc-d455366112ba",2024,&version).unwrap(),Some(envelope));
  for(field,value)in [("latitudeDeg",json!(0)),("longitudeDeg",json!(113)),("metadataCanonicalJson",json!(canonical))]{let mut bad=request.clone();bad["payload"]["radiation"][field]=value;assert!(bind_published_geometry(&db,&mut bad).is_err());}
 }
 #[test]
 fn formal_runtime_binds_exact_parent_metadata_readonly_and_rejects_tampering(){
  for level in ["PROVINCE","CITY"]{
   let(db,req,canonical)=parent_metadata_fixture(level);let changes=db.total_changes();let mut good=req.clone();
   bind_published_geometry(&db,&mut good).unwrap();assert_eq!(good["payload"]["projection"]["geometryReference"]["metadataCanonicalJson"],canonical);
   assert_eq!(good["payload"]["projection"]["geometryReference"]["sourceArtifactSha256"],"c".repeat(64));assert_eq!(db.total_changes(),changes);
   for(pointer,value)in [("/payload/projection/geometryReference/tiltDeg",json!("12")),("/payload/radiation/reference/resourceVersion",json!("f".repeat(64))),
    ("/payload/radiation/latitudeDeg",json!(0)),("/payload/radiation/reference/artifactSha256",json!("f".repeat(64))),
    ("/payload/context/countryCode",json!("VN")),("/payload/projection/geometryReference",Value::Null)]{
    let mut bad=req.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(bind_published_geometry(&db,&mut bad).is_err(),"{pointer}");
   }
   let mut injected=req.clone();injected["payload"]["projection"]["geometryReference"]["metadataCanonicalJson"]=json!(canonical);assert!(bind_published_geometry(&db,&mut injected).is_err());
   let mut old=req.clone();old["payload"]["contractVersion"]=json!("1.3.0");let before=old.clone();bind_published_geometry(&db,&mut old).unwrap();assert_eq!(old,before);
   assert_eq!(db.total_changes(),changes);
  }
 }
 #[test]
 fn formal_runtime_calibration_binds_exact_metadata_without_writing_cache(){
  for level in ["PROVINCE","CITY","COUNTY"]{
   let(db,mut req,canonical)=parent_metadata_fixture(level);req["payload"]["contractVersion"]=json!("1.5.0");
   if level=="COUNTY"{req["payload"]["projection"]["geometryReference"]=Value::Null;}
   let changes=db.total_changes();let original=req.clone();
   bind_published_geometry(&db,&mut req).unwrap();
   assert_eq!(req["payload"]["radiation"]["metadataCanonicalJson"],canonical);
   assert_eq!(db.total_changes(),changes);
   let mut injected=original.clone();injected["payload"]["radiation"]["metadataCanonicalJson"]=json!(canonical);
   assert!(bind_published_geometry(&db,&mut injected).is_err());
   let mut stale=original;stale["payload"]["radiation"]["reference"]["resourceVersion"]=json!("f".repeat(64));
   assert!(bind_published_geometry(&db,&mut stale).is_err());
  }
 }
 #[test]
 fn formal_runtime_calibration_response_keeps_null_one_and_high_values_distinct(){
  for ratio in [None,Some("1"),Some("0.95"),Some("1.05")]{
   let source=ratio.map(|r|json!({"methodVersion":"PV_IRRADIANCE_EMPIRICAL_V1","status":"AVAILABLE","ratio":r,"sampleCount":1}));
   let metadata=json!({"pvIrradianceCorrection":source});let raw=metadata.to_string();
   let radiation=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
   let value=json!({"status":if ratio.is_some(){"AVAILABLE"}else{"UNCALIBRATED"},"ratio":ratio,"sampleCount":if ratio.is_some(){1}else{0}});
   assert_eq!(calibration_response(&value,&radiation).unwrap(),ratio.is_none());
   let mut bad=value.clone();bad["ratio"]=json!("0.5");assert!(calibration_response(&bad,&radiation).is_err());
   let mut bad=radiation;bad["metadataCanonicalJson"]=json!("{}");assert!(calibration_response(&value,&bad).is_err());
  }
 }
 #[test]
 fn formal_runtime_calibration_manual_preserves_identity_and_rejects_invalid_inputs(){
  for ratio in ["0.95","1","1.1"]{
   let source=json!({"methodVersion":"PV_IRRADIANCE_MANUAL_V1","status":"AVAILABLE","ratio":ratio,"sampleCount":0,"manual":{"reason":"用户指定"}});
   let raw=json!({"pvIrradianceCorrection":source}).to_string();
   let radiation=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
   assert_eq!(calibration_response(&source,&radiation).unwrap(),false);
   let mut altered=source.clone();altered["manual"]["reason"]=json!("OTHER");assert!(calibration_response(&altered,&radiation).is_err());
   for (key,value) in [("ratio",json!("0")),("ratio",json!("NaN")),("ratio",json!("1.0000000000001")),("sampleCount",json!(1)),("status",json!("NO_SAMPLES")),("manual",json!({"reason":" "}))]{
    let mut bad=source.clone();bad[key]=value;let raw=json!({"pvIrradianceCorrection":bad}).to_string();
    let wire=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
    assert!(calibration_response(&bad,&wire).is_err());
   }
  }
 }
 #[test]
 fn formal_runtime_calibration_public_reference_binds_source_level_and_class(){
  for (level,class,uplift) in [("COUNTY",None,"0"),("PROVINCE",None,"0"),("CITY",Some(1),"0.1"),("CITY",Some(4),"0.05"),("CITY",Some(1),"0"),("CITY",Some(2),"0"),("CITY",Some(3),"0"),("CITY",Some(4),"0")] {
   let target=match uplift{"0.1"=>"1760","0.05"=>"1680",_=>"1600"};
   let reference=json!({"level":level,"regionId":"synthetic","regionName":"测试来源","hours":"1600","year":null,"resourceClass":class,"upliftRatio":uplift,"targetHours":target,"sourceRefs":[{"title":"公开参考","locator":"测试页"}]});
   let source=json!({"methodVersion":"PV_IRRADIANCE_PUBLIC_REFERENCE_V1","status":"AVAILABLE","ratio":"1.1","sampleCount":0,"reference":reference});
   let raw=json!({"pvIrradianceCorrection":source}).to_string();
   let radiation=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
   assert_eq!(calibration_response(&source,&radiation).unwrap(),false);
   let mut bad=source.clone();bad["reference"]["regionName"]=json!("另一区域");assert!(calibration_response(&bad,&radiation).is_err());
  }
 }
 #[test]
 fn formal_runtime_calibration_city_estimate_binds_source_summary(){
  let estimate=json!({"sourceCityId":"test-city","sourceCityName":"测试市","sourceYear":2024,"sourceSampleCount":1,
   "sourceMedianHours":"1200","targetHours":"1260","upliftRatio":"0.05","sourceSnapshotSha256":"d".repeat(64)});
  let source=json!({"methodVersion":"PV_IRRADIANCE_CITY_ESTIMATE_V1","status":"AVAILABLE","ratio":"0.84","sampleCount":0,"estimate":estimate});
  let raw=json!({"pvIrradianceCorrection":source}).to_string();
  let radiation=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
  assert_eq!(calibration_response(&source,&radiation).unwrap(),false);
  for (key,bad) in [("sourceCityName",json!("other")),("sourceSampleCount",json!(0)),("upliftRatio",json!("0.09")),("sourceSnapshotSha256",json!("bad"))]{
   let mut value=source.clone();value["estimate"][key]=bad.clone();assert!(calibration_response(&value,&radiation).is_err());
   if key!="sourceCityName"{
    let raw=json!({"pvIrradianceCorrection":value}).to_string();let wire=json!({"metadataCanonicalJson":raw,"reference":{"resourceVersion":crate::weather_resource::sha(raw.as_bytes())}});
    assert!(calibration_response(&value,&wire).is_err());
   }
  }
 }
 #[test]
 #[ignore="explicit local calibration Python wire fixture"]
 fn formal_runtime_calibration_actual_python_wire(){
  let path=std::env::var("YHC_IRRADIANCE_TEST_WIRE").expect("owned calibration wire fixture");
  let rows:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
  assert_eq!(rows["testFixture"],true);
  for row in rows["cases"].as_array().unwrap(){
   let value=validate_response(row["response"].clone(),&row["request"]).unwrap();
   assert_eq!(value["contractVersion"],"1.5.0");
  }
 }
 fn real_fixture()->std::path::PathBuf{std::path::PathBuf::from(std::env::var("YHC_FORMAL_TEST_FIXTURE").expect("explicit owned non-distributable formal fixture required"))}
 #[test]
 fn formal_runtime_execution14_actual_workflow_python_wire_keeps_target_and_source_separate(){
  let file=std::env::var("YHC_FORMAL_SEAT_WIRE").expect("explicit task-owned1.4 wire log required");let fixture:Value=serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
  assert_eq!(fixture["testFixture"],true);assert_eq!(fixture["releaseBuild"],false);let rows=fixture["cases"].as_array().filter(|r|r.len()==4).unwrap();
  for row in rows{let request=&row["request"];let before=request.clone();validate_envelope(request).unwrap();let result=validate_response(row["response"].clone(),request).unwrap();
   assert_eq!(result["contractVersion"],"1.4.0");assert_eq!(result["context"],request["payload"]["context"]);assert_eq!(result["projection"]["years"].as_array().unwrap().len(),25);
   assert_eq!(result["geometryComparison"]["referenceTiltDeg"],"20.85");assert_ne!(request["payload"]["radiation"]["reference"]["artifactSha256"],request["payload"]["projection"]["geometryReference"]["sourceArtifactSha256"]);
   assert_eq!(request,&before);let mut corrupt=row["response"].clone();corrupt["result"]["context"]["countryCode"]=json!("VN");assert!(validate_response(corrupt,request).is_err());
  }
 }
 fn project_source_fixture()->(rusqlite::Connection,String,Value){
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let source=json!({"countryCode":"CN","sceneId":"TEST","installationMode":"CUSTOM","tiltDeg":"21.123456789012","azimuthDeg":"180.123456789012","groundAlbedo":"0.234567890123","dcLengthM":"100.123456789012","acLengthM":"100.123456789012","modulesPerString":null,"powerFactor":null,"dcCable":null,"acCable":null,"sceneMethods":null});
  let content=json!({"schemaVersion":4,"countryCode":"CN","projectName":"TEST","objectiveText":"","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"pvAdvanced":source});
  crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&serde_json::from_value(content).unwrap()).unwrap();
  let mut request=request();request["payload"]["context"]["projectId"]=json!(project.project_id);request["payload"]["overrides"]=json!({"tiltDeg":"21.123456789012","azimuthDeg":"0.123456789012","groundAlbedoRatio":"0.234567890123","dcLengthM":"100.123456789012","acLengthM":"100.123456789012"});
  (db,project.project_id,request)
 }
 #[test]
 fn formal_runtime_tool_scope_has_no_project_identity_and_never_borrows_saved_source_precision(){
  let(db,_,mut value)=project_source_fixture();
  value["payload"]["context"]=json!({"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":"TOOL-1"});
  value["payload"]["overrides"]=json!({"tiltDeg":"20.1234","groundAlbedoRatio":"0.2"});
  let changes:i64=db.query_row("SELECT total_changes()",[],|r|r.get(0)).unwrap();
  validate_envelope(&value).unwrap();validate_project_source_overrides(&db,&value).unwrap();
  assert_eq!(db.query_row("SELECT total_changes()",[],|r|r.get::<_,i64>(0)).unwrap(),changes);
  value["payload"]["overrides"]["tiltDeg"]=json!("21.123456789012");
  assert!(validate_project_source_overrides(&db,&value).is_err());
  value["payload"]["context"]["projectId"]=json!("00000000-0000-4000-8000-000000000402");
  assert!(validate_envelope(&value).is_err());
 }
 #[test]
 fn formal_runtime_explicit_project_and_legacy_project_remain_closed_contexts(){
  let mut value=request();validate_envelope(&value).unwrap();value["payload"]["context"]["scope"]=json!("PROJECT");validate_envelope(&value).unwrap();
  value["payload"]["context"]["scope"]=json!("OTHER");assert!(validate_envelope(&value).is_err());
  value["payload"]["context"]["scope"]=json!("PROJECT");value["payload"]["context"].as_object_mut().unwrap().remove("projectId");assert!(validate_envelope(&value).is_err());
 }
 #[test]
 fn formal_runtime_project_source_precision_reads_existing_draft_without_any_write(){
  let(db,project,request)=project_source_fixture();let before=crate::working_draft::open_working_draft(&db,&project).unwrap();let changes:i64=db.query_row("SELECT total_changes()",[],|r|r.get(0)).unwrap();
  validate_project_source_overrides(&db,&request).unwrap();assert_eq!(crate::working_draft::open_working_draft(&db,&project).unwrap(),before);assert_eq!(db.query_row("SELECT total_changes()",[],|r|r.get::<_,i64>(0)).unwrap(),changes);
 }
 #[test]
 fn formal_runtime_project_source_precision_rejects_forged_other_project_country_value_and_new_efficiency(){
  let(mut db,project,request)=project_source_fixture();
  let other=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let saved=crate::working_draft::open_working_draft(&db,&project).unwrap().unwrap();let mut other_content=serde_json::to_value(saved.content).unwrap();
  other_content["pvAdvanced"]["tiltDeg"]=json!("0");other_content["pvAdvanced"]["azimuthDeg"]=json!("0");other_content["pvAdvanced"]["dcLengthM"]=json!("0");other_content["pvAdvanced"]["acLengthM"]=json!("0");other_content["pvAdvanced"]["groundAlbedo"]=json!("0");
  crate::working_draft::save_working_draft(&mut db,&other.project_id,None,&serde_json::from_value(other_content).unwrap()).unwrap();let mut wrong_project=request.clone();wrong_project["payload"]["context"]["projectId"]=json!(other.project_id);assert!(validate_project_source_overrides(&db,&wrong_project).is_err());
  for (pointer,value)in [("/payload/context/projectId",json!("00000000-0000-4000-8000-000000000999")),("/payload/context/countryCode",json!("VN")),("/payload/overrides/tiltDeg",json!("22.123456789012")),("/payload/overrides/azimuthDeg",json!("180.123456789012")),("/payload/overrides/groundAlbedoRatio",json!("0.334567890123")),("/payload/overrides/dcLengthM",json!("101.123456789012")),("/payload/overrides/acLengthM",json!("101.123456789012"))]{
   let mut bad=request.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_project_source_overrides(&db,&bad).is_err(),"{pointer}");
  }
  let mut bad=request;bad["payload"]["overrides"]["baselineEfficiencyRatio"]=json!("0.8512345");assert!(validate_project_source_overrides(&db,&bad).is_err());
 }
 #[test]
 fn formal_runtime_project_source_precision_does_not_reinterpret_ordinary_manual_values_as_history(){
  let(db,_,mut request)=project_source_fixture();request["payload"]["overrides"]=json!({"tiltDeg":"22.1234","azimuthDeg":"-90.1234","groundAlbedoRatio":"0.234567","dcLengthM":"200.1234","acLengthM":"200.1234","baselineEfficiencyRatio":"0.821234"});validate_project_source_overrides(&db,&request).unwrap();
  request["payload"]["overrides"]["tiltDeg"]=json!("22.12345");assert!(validate_project_source_overrides(&db,&request).is_err());
 }
 #[test]
 fn formal_runtime_frontend_workflow_wire_binds_the_real_local_cache_then_runs_8760(){
  let root=real_fixture();let fixture:Value=serde_json::from_slice(&fs::read(root.join("frontend-requests.json")).unwrap()).unwrap();assert_eq!(fixture["testFixture"],true);assert_eq!(fixture["releaseBuild"],false);
  let requests=fixture["requests"].as_array().unwrap();assert_eq!(requests.len(),2);let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let snapshot=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":1,"status":"PUBLISHED","items":[requests[0]["payload"]["defaults"]]});
  assert!(crate::simulation_presets::verify_bound_releases(&db,&requests[0]).is_err());
  crate::simulation_presets::install_current(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",None,&snapshot,&[]).unwrap();
  for (index,request) in requests.iter().enumerate(){assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");
   let result=tauri::async_runtime::block_on(compute(root.join("actual"),request.clone(),Arc::new(FormalJobs::default()),"FRONTEND-WIRE-TEST".into())).unwrap();
   assert_eq!(result["annualGenerationKwh"],if index==0{"67758.6"}else{"65367.12"});assert_eq!(result["generationKwh"].as_array().unwrap().len(),8760);
   assert_eq!(result["baselineEfficiencyPercent"],if index==0{"85"}else{"82"});assert_eq!(result["correctedEfficiencyPercent"],result["baselineEfficiencyPercent"]);assert_eq!(result["requestId"],request["requestId"]);
   assert_eq!(result["quality"]["missingLoadIndexes"].as_array().unwrap().len(),8760);
  }
 }
 #[test]
 fn formal_runtime_lifetime_frontend_wire_runs_the_new_bundled_projection_without_writing_its_cache(){
  let root=real_fixture();let fixture:Value=serde_json::from_slice(&fs::read(root.join("frontend-requests.json")).unwrap()).unwrap();assert_eq!(fixture["testFixture"],true);assert_eq!(fixture["releaseBuild"],false);
  let requests=fixture["lifetimeRequests"].as_array().unwrap();assert_eq!(requests.len(),2);let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let snapshot=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[requests[0]["payload"]["defaults"]]});
  crate::simulation_presets::install_current(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",None,&snapshot,&[]).unwrap();
  let changes:i64=db.query_row("SELECT total_changes()",[],|r|r.get(0)).unwrap();
  for(index,request)in requests.iter().enumerate(){
   let before=request.clone();assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");validate_project_source_overrides(&db,request).unwrap();
   let result=tauri::async_runtime::block_on(compute(root.join("actual"),request.clone(),Arc::new(FormalJobs::default()),"PV-LIFETIME-WIRE-TEST".into())).unwrap();
   assert_eq!(*request,before);assert_eq!(result["contractVersion"],"1.1.0");assert_eq!(result["annualGenerationKwh"],if index==0{"67758.6"}else{"65035.31"});
   assert_eq!(result["projection"]["annualConfidencePercent"],if index==0{"47.5"}else{"45"});assert_eq!(result["projection"]["peakCapacityKw"],if index==0{"4.3225"}else{"4.095"});
   assert_eq!(result["projection"]["monthly"].as_array().unwrap().len(),12);assert_eq!(result["projection"]["years"].as_array().unwrap().len(),3);
   if index==0{assert_eq!(result["projection"]["years"][1]["generationKwh"],"67284.29");assert_eq!(result["projection"]["years"][2]["generationKwh"],"66813.3");}
   assert_eq!(db.query_row("SELECT total_changes()",[],|r|r.get::<_,i64>(0)).unwrap(),changes);
  }
 }
 #[test]
 fn formal_runtime_execution13_real_workflow_wire_keeps_zero_missing_and_same_load_capacity_distinct(){
  let root=real_fixture();let fixture:Value=serde_json::from_slice(&fs::read(root.join("frontend-requests.json")).unwrap()).unwrap();assert_eq!(fixture["testFixture"],true);assert_eq!(fixture["releaseBuild"],false);
  let requests=fixture["execution13Requests"].as_array().filter(|r|r.len()==4).expect("fresh S3 actual Workflow wire required");
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let snapshot=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":3,"status":"PUBLISHED","items":[requests[0]["payload"]["defaults"]]});
  crate::simulation_presets::install_current(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",None,&snapshot,&[]).unwrap();
  let before:i64=db.query_row("SELECT total_changes()",[],|r|r.get(0)).unwrap();let mut results=Vec::new();
  for request in requests{
   assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");validate_project_source_overrides(&db,request).unwrap();
   let result=tauri::async_runtime::block_on(compute(root.join("actual"),request.clone(),Arc::new(FormalJobs::default()),"S3-WIRE-TEST".into())).unwrap();
   assert_eq!(result["contractVersion"],"1.3.0");assert_eq!(result["projection"]["years"].as_array().unwrap().len(),25);
   assert_eq!(result["projection"]["years"][24]["monthly"][0]["period"],"2051-10");results.push(result);
  }
  assert!(results[0]["projection"]["annualConfidencePercent"].is_null());assert!(results[0]["projection"]["years"][0]["selfConsumedKwh"].is_null());
  assert_eq!(results[1]["projection"]["annualConfidencePercent"],"0");assert_eq!(results[1]["projection"]["years"][0]["selfConsumedKwh"],"0");assert_eq!(results[1]["projection"]["years"][0]["selfConsumptionPercent"],"0");
  for r in &results[..3]{assert_eq!(r["projection"]["peakCapacityKw"],"285");assert_eq!(r["annualGenerationKwh"],results[0]["annualGenerationKwh"]);}
  assert_eq!(requests[2]["payload"]["loadKwh"],requests[3]["payload"]["loadKwh"]);assert_eq!(results[3]["projection"]["peakCapacityKw"],"570");
  let confidence=|r:&Value|r["projection"]["annualConfidencePercent"].as_str().unwrap().parse::<f64>().unwrap();assert!(confidence(&results[3])<=confidence(&results[2])&&confidence(&results[2])<=95.0);
  assert_eq!(db.query_row("SELECT total_changes()",[],|r|r.get::<_,i64>(0)).unwrap(),before);
 }
 #[test]
 fn formal_runtime_execution12_real_frontend_wire_runs_without_inverter_clip_and_preserves_bound_cache(){
  let root=real_fixture();let fixture:Value=serde_json::from_slice(&fs::read(root.join("frontend-requests.json")).unwrap()).unwrap();
  assert_eq!(fixture["testFixture"],true);assert_eq!(fixture["releaseBuild"],false);
  let requests=fixture["execution12Requests"].as_array().filter(|rows|rows.len()==2).expect("fresh execution1.2 Workflow wire required");
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let snapshot=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[requests[0]["payload"]["defaults"]]});
  crate::simulation_presets::install_current(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",None,&snapshot,&[]).unwrap();
  let changes:i64=db.query_row("SELECT total_changes()",[],|row|row.get(0)).unwrap();
  for(index,request)in requests.iter().enumerate(){
   let before=request.clone();assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");
   let started=std::time::Instant::now();let result=tauri::async_runtime::block_on(compute(root.join("actual"),request.clone(),Arc::new(FormalJobs::default()),"PV-S2-WIRE-TEST".into())).unwrap();
   assert_eq!(*request,before);assert_eq!(result["contractVersion"],"1.2.0");assert_eq!(result["annualGenerationKwh"],"2236033.8");assert_eq!(result["generationKwh"][0],"255.26");
   assert_eq!(result["geometryComparison"]["poaRatio"],"1");assert_eq!(result["geometryComparison"]["equivalentEfficiencyPercent"],"85");
   assert_eq!(result["projection"]["firstYearGenerationHours"],"7446");
   if index==0{assert!(result["projection"]["years"][0]["selfConsumedKwh"].is_null());assert!(result["projection"]["annualConfidencePercent"].is_null());}
   else{assert_eq!(result["projection"]["years"][0]["selfConsumedKwh"],"876000");assert_eq!(result["projection"]["years"][1]["selfConsumedKwh"],"876000");assert_eq!(result["projection"]["annualConfidencePercent"],"95");assert_eq!(result["projection"]["peakCapacityKw"],"285.285");}
   println!("execution12 wire {index}: {} ms",started.elapsed().as_millis());
   assert_eq!(db.query_row("SELECT total_changes()",[],|row|row.get::<_,i64>(0)).unwrap(),changes);
  }
 }
 #[test]
 fn formal_runtime_real_bundled_two_operations_match_golden_and_keep_the_request(){
  let root=real_fixture();let all:Value=serde_json::from_slice(&fs::read(root.join("requests.json")).unwrap()).unwrap();
  for key in ["cable","pv"]{let request=all[key].clone();let before=request.clone();let jobs=Arc::new(FormalJobs::default());let started=std::time::Instant::now();
   let result=tauri::async_runtime::block_on(compute(root.join("actual"),request.clone(),jobs.clone(),"TEST-WINDOW".into())).unwrap();
   assert_eq!(request,before);assert!(jobs.jobs.lock().unwrap().is_empty());
   if key=="cable"{assert_eq!(result["lossKw"],"0.05625");assert_eq!(result["outputKw"],"29.94375");assert_eq!(result["lossRatio"],"0.001875");}
   else{assert_eq!(result["generationKwh"],json!(vec!["8.5";8760]));assert_eq!(result["annualGenerationKwh"],"74460");assert_eq!(result["baselineEfficiencyPercent"],"85");assert_eq!(result["correctedEfficiencyPercent"],"85");assert_eq!(result["cableResults"]["AC"]["current"]["lossKw"],"0.05625");}
   println!("FORMAL_OWNED_FIXTURE operation={key} elapsedMs={} releaseBuild=false",started.elapsed().as_millis());
  }
 }
 #[test]
 fn formal_runtime_real_historical_source_keeps_exact_current_line_values_and_original_project(){
  let root=real_fixture();let all:Value=serde_json::from_slice(&fs::read(root.join("requests.json")).unwrap()).unwrap();let(db,project,source_request)=project_source_fixture();let before=crate::working_draft::open_working_draft(&db,&project).unwrap();
  let mut request=all["pv"].clone();request["payload"]["context"]["projectId"]=json!(project);request["payload"]["overrides"]=source_request["payload"]["overrides"].clone();
  let snapshot=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":1,"status":"PUBLISHED","items":[request["payload"]["defaults"]]});
  let dependencies=vec![request["payload"]["cableProfiles"]["DC"].clone(),request["payload"]["cableProfiles"]["AC"].clone()];
  crate::simulation_presets::install_current(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",None,&snapshot,&dependencies).unwrap();crate::simulation_presets::verify_bound_releases(&db,&request).unwrap();validate_project_source_overrides(&db,&request).unwrap();
  let result=tauri::async_runtime::block_on(compute(root.join("actual"),request,Arc::new(FormalJobs::default()),"HISTORICAL-SOURCE-TEST".into())).unwrap();assert_eq!(result["generationKwh"].as_array().unwrap().len(),8760);
  for segment in ["DC","AC"]{assert_eq!(result["cableResults"][segment]["current"]["parameters"]["oneWayLengthM"],"100.123456789012");assert_eq!(result["cableResults"][segment]["baseline"]["parameters"]["oneWayLengthM"],"100");}
  assert_eq!(result["baselineEfficiencyPercent"],"85");assert!(result["correctedEfficiencyPercent"].as_str().unwrap().parse::<f64>().unwrap()<85.0);assert_eq!(crate::working_draft::open_working_draft(&db,&project).unwrap(),before);
 }
 #[test]
 fn formal_runtime_original_fixed_load_pv_wind_storage_runners_retain_real_bundled_results(){
  let root=real_fixture();let all:Value=serde_json::from_slice(&fs::read(root.join("requests.json")).unwrap()).unwrap();
  // Run existing original modules read-only, with no Job/cancellation added.
  let runtime=std::path::PathBuf::from("C:/example/runtime/load-runtime");let exe=runtime.join("python.exe");let timeout=std::time::Duration::from_secs(60);
  let pv=crate::load_runtime::run_pv_input(&exe,&runtime,serde_json::to_vec(&all["oldPv"]).unwrap(),timeout,16*1024*1024).unwrap();assert_eq!(pv["annualFirstYearGenerationKwh"],"0.1");assert_eq!(pv["generationKwh"].as_array().unwrap().len(),8760);
  let wind=crate::load_runtime::run_wind_input(&exe,&runtime,serde_json::to_vec(&all["oldWind"]).unwrap(),timeout,16*1024*1024).unwrap();assert_eq!(wind["singleTurbineKwh"],json!(vec!["8";8760]));assert_eq!(wind["tiers"].as_array().unwrap().len(),6);
  let storage=crate::load_runtime::run_storage_input(&exe,&runtime,serde_json::to_vec(&all["oldStorage"]).unwrap(),timeout,16*1024*1024).unwrap();assert_eq!(storage["candidateCount"],3);assert_eq!(storage["maximumDailyCycles"],"0.8");assert_eq!(storage["tiers"].as_array().unwrap().len(),7);
  let load=tauri::async_runtime::block_on(crate::load_runtime::compose_monthly_offsets(root.join("actual"),vec!["90".into();12],vec!["5".into();12])).unwrap();assert_eq!(load,vec!["95".to_owned();12]);
 }
 #[cfg(windows)]
 #[test]
 fn formal_runtime_real_fixed_child_is_cancelled_after_its_own_pid_receipt_and_reaped(){
  use std::time::{Instant,Duration};let root=real_fixture();let dir=root.join("fault/resources/load-runtime");let exe=dir.join("python.exe");let cancel=Arc::new(AtomicBool::new(false));let flag=cancel.clone();
  let pid_file=root.join("fault/resources/own-test-pid.txt");assert!(!pid_file.exists(),"fresh owned PID receipt required; retain prior receipt separately, never act on it");
  let input=serde_json::to_vec(&json!({"protocolVersion":1,"requestId":ID,"operation":"CABLE_LOSS_REFERENCE_V1","payload":{}})).unwrap();
  let worker=std::thread::spawn(move||crate::load_runtime::run_formal_input(&exe,&dir,input,Duration::from_secs(5),1024,flag));
  let deadline=Instant::now()+Duration::from_secs(3);
  while !pid_file.exists()&&Instant::now()<deadline{std::thread::sleep(Duration::from_millis(10));}
  let launched=pid_file.exists();cancel.store(true,Ordering::Release);assert_eq!(worker.join().unwrap(),Err("FORMAL_CANCELLED".into()));assert!(launched,"must verify cancellation after this exact fixed child launched");
  let pid=fs::read_to_string(pid_file).unwrap().parse::<u32>().unwrap();
  // Windows may retain an exited process object while another OS handle is
  // being released. An openable PID is not evidence of a running process.
  unsafe{#[link(name="kernel32")]unsafe extern "system"{fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut std::ffi::c_void;fn WaitForSingleObject(handle:*mut std::ffi::c_void,timeout:u32)->u32;fn CloseHandle(handle:*mut std::ffi::c_void)->i32;}
   let handle=OpenProcess(0x00101000,0,pid);if !handle.is_null(){let wait=WaitForSingleObject(handle,0);CloseHandle(handle);assert_eq!(wait,0,"owned child must already be signalled/terminated, not merely have an accessible process object");}}
 }
 use serde_json::json;
 const ID:&str="00000000-0000-4000-8000-000000000401";
 #[test]
 fn coupled_envelope_has_closed_tool_boundary_and_fixed_unique_child_models(){
  let context=json!({"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":ID});
  let period=json!({"start":"2026-11-01","endExclusive":"2027-11-01"});let stamps=vec!["SYNTHETIC_HOUR";8760];
  let payload=json!({"contractVersion":"1.0.0","requestId":ID,"context":context,"profile":crate::simulation_presets::tests::coupled_record(),"overrides":{},
   "location":{"provinceObjectId":null,"cityObjectId":null,"countyObjectId":null},"period":period,"timestamps":stamps,"baseLoadKwh":vec!["0";8760],
   "gridImportLimitKw":"100","gridExportLimitKw":"100","chargingIncludedInBaseLoad":false,"valuation":null,
   "models":[{"modelCode":"WIND","consumptionMode":"ONSITE","input":{"requestId":ID,"context":context,"period":period,"timestamps":stamps}}]});
  let valid=json!({"protocolVersion":1,"requestId":ID,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","payload":payload});
  assert!(validate_envelope(&valid).is_ok());
  let mut climate=valid.clone();climate["payload"]["climateOverride"]=json!({"origin":"USER_INPUT","series":{"wind_speed_m_s":vec![json!("0");8760]}});
  assert!(validate_envelope(&climate).is_ok());
  assert_ne!(coupled_request_hash(&valid["payload"]).unwrap(),coupled_request_hash(&climate["payload"]).unwrap());
  climate["payload"]["climateOverride"]["origin"]=json!("PUBLISHED");assert!(validate_envelope(&climate).is_err());
  let mut exact=valid.clone();exact["payload"]["valuation"]=json!({"sourceIdentity":"TEST_ONLY_EXACT_PRICE","priceCnyPerKwh":vec![json!({"numerator":"-1","denominator":"10000000000000000000000000000000000000007"});8760]});
  assert!(validate_envelope(&exact).is_ok());
  exact["payload"]["valuation"]["priceCnyPerKwh"][0]["denominator"]=json!("0");assert!(validate_envelope(&exact).is_err());
  for (pointer,value) in [("/payload/context/scope",json!("PROJECT")),("/payload/context/sessionId",json!("not-uuid")),
   ("/payload/models",json!([])),("/payload/models/0/modelCode",json!("OTHER")),("/payload/models/0/consumptionMode",json!("OTHER")),("/payload/models/0/input/context/countryCode",json!("VN")),
   ("/payload/models/0/input/period/start",json!("2027-01-01")),("/payload/chargingIncludedInBaseLoad",json!(null)),("/payload/baseLoadKwh",json!([]))]{
    let mut bad=valid.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_envelope(&bad).is_err(),"{pointer}");
  }
  let mut bad=valid.clone();bad["payload"]["extra"]=json!(true);assert!(validate_envelope(&bad).is_err());
  let mut bad=valid.clone();let duplicate=bad["payload"]["models"][0].clone();bad["payload"]["models"].as_array_mut().unwrap().push(duplicate);assert!(validate_envelope(&bad).is_err());
 }
#[test]
 fn financial_operation_checks_identity_closed_accounts_and_fixed_master_response(){
  let p:Value=serde_json::from_str(r#"{"contractVersion":"1.0.0","requestId":"00000000-0000-4000-8000-000000000001","context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":"00000000-0000-4000-8000-000000000002"},"runIdentity":{"runId":"00000000-0000-4000-8000-000000000001","inputSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"evaluation":{"operatingYears":3,"discountRate":"0.06"},"ledger":{"ledgerId":"b7677c6de563d679d3aabcf925515185962ce4e222cbfac78b1c52817417825f","accounts":[{"scopeCode":"PV","investment":{"grossCny":"100","inputVatCny":"0"},"asset":{"depreciationYears":2,"residualRatio":"0"},"financing":{"loanRatio":"0","loanYears":null,"annualInterestRate":null,"repaymentMode":null},"taxes":{"smallEnterprise":false,"pricesTaxInclusive":true,"tiers":{"LOW":{"vatRatio":"0","localEducationRatio":"0","cityConstructionRatio":"0","educationRatio":"0","propertyRatio":"0","landUseRatio":"0","incomeTaxRatio":"0"},"MIDDLE":{"vatRatio":"0","localEducationRatio":"0","cityConstructionRatio":"0","educationRatio":"0","propertyRatio":"0","landUseRatio":"0","incomeTaxRatio":"0"},"HIGH":{"vatRatio":"0","localEducationRatio":"0","cityConstructionRatio":"0","educationRatio":"0","propertyRatio":"0","landUseRatio":"0","incomeTaxRatio":"0"}}},"workingCapital":{"cashTurnoverDays":"0","receivableTurnoverDays":"0","inventoryTurnoverDays":"0","payableTurnoverDays":"0","workingCapitalDaysPerYear":"365"},"years":[{"year":1,"revenueCny":"60","operatingCostCny":"0","replacementCny":"0","replacementInputVatCny":"0","disposalCny":"0","potentialRevenueCny":"0","workingCapitalBases":{"cashCny":"0","receivableCny":"60","inventoryCny":null,"payableCny":"0"}},{"year":2,"revenueCny":"60","operatingCostCny":"0","replacementCny":"0","replacementInputVatCny":"0","disposalCny":"0","potentialRevenueCny":"0","workingCapitalBases":{"cashCny":"0","receivableCny":"60","inventoryCny":null,"payableCny":"0"}},{"year":3,"revenueCny":"60","operatingCostCny":"0","replacementCny":"0","replacementInputVatCny":"0","disposalCny":"0","potentialRevenueCny":"0","workingCapitalBases":{"cashCny":"0","receivableCny":"60","inventoryCny":null,"payableCny":"0"}}]}],"internalTransactions":[]}}"#).unwrap();
  for months in [json!(null),json!(0),json!(6),json!(9999),json!(-1),json!(true),json!(1.5),json!(10000),json!("6")]{
   let mut candidate=p.clone();candidate["ledger"]["accounts"][0]["financing"]["constructionMonths"]=months.clone();
   candidate["ledger"]["ledgerId"]=json!(financial_digest(&json!({"runIdentity":candidate["runIdentity"],"accounts":candidate["ledger"]["accounts"],"internalTransactions":candidate["ledger"]["internalTransactions"]})).unwrap());
   let valid=months.is_null()||months.as_u64().is_some_and(|n|n<=9999);assert_eq!(validate_financial_input(&candidate).is_ok(),valid,"constructionMonths={months}");
  }
  let request=json!({"protocolVersion":1,"requestId":p["requestId"],"operation":"MODEL_FINANCIAL_STATEMENTS_V1","payload":p});
  assert!(validate_envelope(&request).is_ok());
  // R33 paired component amounts change the original ledger identity only.
  fn bind_fees(v:&mut Value){let digest=financial_digest(&json!({"runIdentity":v["runIdentity"],"accounts":v["ledger"]["accounts"],"internalTransactions":v["ledger"]["internalTransactions"]})).unwrap();v["ledger"]["ledgerId"]=digest.into();}
  let mut fee=p.clone();fee["ledger"]["accounts"][0]["years"][0]["insuranceCny"]=json!("0.15");fee["ledger"]["accounts"][0]["years"][0]["managementCny"]=json!("0.02");fee["ledger"]["accounts"][0]["years"][0]["operatingCostCny"]=json!("0.17");bind_fees(&mut fee);assert!(validate_financial_input(&fee).is_ok());
  let mut partial=fee.clone();partial["ledger"]["accounts"][0]["years"][0].as_object_mut().unwrap().remove("managementCny");bind_fees(&mut partial);assert!(validate_financial_input(&partial).is_err());
  let mut negative=fee.clone();negative["ledger"]["accounts"][0]["years"][0]["insuranceCny"]=json!("-0.15");bind_fees(&mut negative);assert!(validate_financial_input(&negative).is_err());
  let db=rusqlite::Connection::open_in_memory().unwrap();
  assert_eq!(crate::simulation_presets::verify_bound_releases(&db,&request).unwrap(),"CN");
  for (pointer,value) in [("/payload/extra",json!(0)),("/payload/ledger/accounts/0/asset/residualRatio",json!("1.1")),("/payload/ledger/accounts/0/financing/loanYears",json!(4)),("/payload/ledger/accounts/0/years/0/revenueCny",json!("61")),("/payload/ledger/ledgerId",json!("b".repeat(64)))]{
   let mut bad=request.clone();if let Some(target)=bad.pointer_mut(pointer){*target=value;}else{bad["payload"]["extra"]=value;}
   assert!(validate_envelope(&bad).is_err(),"{pointer}");
  }
  let metadata:Value=serde_json::from_str(include_str!("../../../../contracts/financial-statements/v1/schema.json")).unwrap();
  let tables:Vec<Value>=metadata["x-financial-master"].as_array().unwrap().iter().map(|s|{
   let rows:Vec<Value>=s["rows"].as_array().unwrap().iter().map(|r|json!({"lineId":r["lineId"],"label":r["label"],"unit":r["unit"],"cells":vec![json!({"value":null,"status":"NOT_APPLICABLE"});4]})).collect();
   json!({"sectionId":s["sectionId"],"label":s["label"],"rows":rows})
  }).collect();
  let metric_names=["projectIrr","equityIrr","projectPayback","equityPayback","projectNpv","equityNpv","projectDynamicPayback","equityDynamicPayback"];
  let mut metrics=serde_json::Map::new();for name in metric_names{metrics.insert(name.into(),json!({"value":null,"status":"NOT_APPLICABLE"}));}
  let views:Vec<Value>=["COMBINED","PV"].iter().map(|scope|json!({"scopeCode":scope,"status":"COMPLETE","tables":tables,"metrics":metrics})).collect();
  let result=json!({"contractVersion":"1.0.0","methodVersion":"MODEL_FINANCIAL_STATEMENTS_V1","requestId":p["requestId"],"context":p["context"],"runIdentity":p["runIdentity"],"ledgerId":p["ledger"]["ledgerId"],"evaluationIdentity":"396bbd32841b46263e8df41d1e1242268e0779c5a843cc9bf4dfb34ba0244fc6","evaluation":p["evaluation"],"views":views,"eliminations":[],"warnings":[]});
  let good=json!({"protocolVersion":1,"requestId":p["requestId"],"operation":"MODEL_FINANCIAL_STATEMENTS_V1","ok":true,"result":result});
  assert_eq!(validate_response(good.clone(),&request).unwrap(),result);
  for(pointer,value)in [("/result/evaluationIdentity",json!("0".repeat(64))),("/result/views/0/tables/0/rows/0/label",json!("OTHER")),("/result/views/0/tables/0/rows/0/unit",json!("OTHER")),("/result/views/0/tables/0/rows/0/cells/0",json!({"value":null,"status":"COMPLETE"})),("/result/views/0/metrics/projectIrr",json!({"value":"0","status":"MISSING"})),("/result/views/0/status",json!("INCOMPLETE")),("/result/eliminations",json!([{}])),("/result/warnings",json!(["ENGINEERING_INFORMATION"]))]{
   let mut bad=good.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&request).is_err(),"{pointer}");
  }
 }
 #[test]
 fn financial_actual_python_responses_pass_closed_native_boundary(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script=r#"
import json,sys
sys.path.insert(0,'tests')
from test_finance_contract import request,account
from yhc_coupled_formal.contract import digest
from yhc_finance.core import calculate_financial_statements
rows=[]
for case in range(6):
 r=request();a=r['ledger']['accounts'][0]
 if case==4:
  from test_finance_reporting import reported
  r=reported();a=r['ledger']['accounts'][0];a['reporting']['years'][0]['ownerBenefit']=dict(cooperationMode='EMC',settlementValue='0.2',amountCny='120000')
 if case==5:
  from test_finance_reporting import period_report
  r=period_report();a=r['ledger']['accounts'][0];a['reporting']['years'][0]['ownerBenefit']=dict(cooperationMode='EMC',settlementValue='0.2',amountCny='120000')
  for i,m in enumerate(a['reporting']['firstYearMonths']):m['ownerBenefit']=dict(cooperationMode='EMC',settlementValue='0.2',amountCny='120000' if i==8 else '0')
 if case==1:a['financing'].update(loanRatio='0.5',loanYears=2,annualInterestRate='0.1',repaymentMode='ANNUITY')
 if case==2:
  a['investment'].update(grossCny='113',inputVatCny='13')
  for t in a['taxes']['tiers'].values():t['vatRatio']='0.1'
  a['years'][1].update(replacementCny='44',replacementInputVatCny='4')
 if case==3:
  s=account('STORAGE');r['ledger']['accounts'].append(s)
  r['ledger']['internalTransactions']=[dict(transactionId='TEST-ONLY-PAIR',year=1,supplier='PV',consumer='STORAGE',amountCny='20')]
  s['years'][0]['operatingCostCny']='20'
 r['ledger']['ledgerId']=digest(dict(runIdentity=r['runIdentity'],accounts=r['ledger']['accounts'],internalTransactions=r['ledger']['internalTransactions']))
 q=dict(protocolVersion=1,requestId=r['requestId'],operation='MODEL_FINANCIAL_STATEMENTS_V1',payload=r)
 rows.append(dict(request=q,response=dict(protocolVersion=1,requestId=r['requestId'],operation=q['operation'],ok=True,result=calculate_financial_statements(r))))
print(json.dumps(rows,ensure_ascii=True,separators=(',',':')))
"#;
  let output=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required"))
   .args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();
  assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
  let rows:Value=serde_json::from_slice(&output.stdout).unwrap();assert_eq!(rows.as_array().unwrap().len(),6);
  for row in rows.as_array().unwrap(){
   validate_envelope(&row["request"]).unwrap();assert_eq!(validate_response(row["response"].clone(),&row["request"]).unwrap(),row["response"]["result"]);
   for path in ["/result/cashViews/0/tables/0/rows/0/label","/result/cashViews/0/tables/0/rows/20/cells/3/value","/result/cashViews/0/metrics/projectNpv/value"]{let mut bad=row["response"].clone();*bad.pointer_mut(path).unwrap()=json!("INVALID");assert!(validate_response(bad,&row["request"]).is_err(),"{path}");}
   let mut historical=row["response"].clone();historical["result"].as_object_mut().unwrap().remove("cashViews");assert!(validate_response(historical,&row["request"]).is_ok());
   if row["request"]["payload"]["ledger"]["accounts"][0]["reporting"].get("firstYearMonths").is_some(){
    for path in ["/result/operatingAccounts/0/firstYearMonths/8/lines/0/amountCny","/result/operatingAccounts/0/financing/loanRatio"]{let mut bad=row["response"].clone();*bad.pointer_mut(path).unwrap()=json!("1");assert!(validate_response(bad,&row["request"]).is_err());}
    let mut bad=row["request"]["payload"].clone();bad["ledger"]["accounts"][0]["reporting"]["firstYearMonths"][0]["month"]=json!("2026-09");assert!(validate_financial_input(&bad).is_err());
    let mut bad=row["request"]["payload"].clone();bad["ledger"]["accounts"][0]["reporting"]["financing"]["loanRatio"]=json!("0.123");assert!(validate_financial_input(&bad).is_err());
   }
   if row["response"]["result"].get("operatingAccounts").is_some(){
    for path in ["/result/operatingAccounts/0/years/0/lines/0/amountCny","/result/operatingAccounts/0/years/0/ownerBenefit/amountCny"]{let mut bad=row["response"].clone();*bad.pointer_mut(path).unwrap()=json!("1");assert!(validate_response(bad,&row["request"]).is_err());}
    let mut bad=row["request"]["payload"].clone();bad["ledger"]["accounts"][0]["reporting"]["years"][0]["lines"][0]["code"]=json!("UNKNOWN");assert!(validate_financial_input(&bad).is_err());
   }
  }
 }
 #[test]
 fn coupled_actual_python_response_requires_new_closed_projection_and_run_binding(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script=r#"
import json,sys
sys.path.insert(0,'tests')
from test_coupled_contract import request
from yhc_coupled_formal.core import calculate_coupled
p=request();p['overrides']['operatingYears']=2
from copy import deepcopy
rows=[]
for override in (None,dict(origin='USER_INPUT',series=dict(wind_speed_m_s=['7']*8760))):
 r=deepcopy(p)
 if override:r['climateOverride']=override
 q=dict(protocolVersion=1,requestId=r['requestId'],operation='COUPLED_FORMAL_FIRST_YEAR_V1',payload=r)
 rows.append(dict(request=q,response=dict(protocolVersion=1,requestId=r['requestId'],operation=q['operation'],ok=True,result=calculate_coupled(r))))
print(json.dumps(rows,ensure_ascii=True,separators=(',',':')))
"#;
  let out=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required"))
   .args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();
  assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));let cases:Value=serde_json::from_slice(&out.stdout).unwrap();
  assert_eq!(cases.as_array().unwrap().len(),2);assert_ne!(cases[0]["response"]["result"]["inputSha256"],cases[1]["response"]["result"]["inputSha256"]);
  for f in cases.as_array().unwrap(){
  assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
  for (pointer,value) in [("/result/inputSha256",json!("a".repeat(64))),("/result/runId",json!("00000000-0000-4000-8000-000000000999")),
   ("/result/projection/years/1/months/0/flows/0/energyKwhExact/numerator",json!("-1")),("/result/models/0/actual/outputKwh",json!([])),
   ("/result/projection/years/0/months/0/month",json!("2099-01")),("/result/warnings",json!(["ENGINEERING_DETAILS"]))]{
    let mut bad=f["response"].clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&f["request"]).is_err(),"{pointer}");
  }
  let mut bad=f["response"].clone();bad["result"]["extra"]=json!(true);assert!(validate_response(bad,&f["request"]).is_err());
  }
 }
 #[test]
 fn coupled_v12_statistical_boundary_keeps_first_year_and_has_no_annual_physics_claim(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script=r#"
import json,sys
sys.path.insert(0,'tests')
from test_coupled_contract import request
from yhc_coupled_formal.core import calculate_coupled
p=request();p['contractVersion']='1.2.0';p['overrides']['operatingYears']=3
p['numericPolicy']=dict(policy='COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces=12,implementationVersion='V10_SELECTED_20261025')
p['statisticalBasis']=dict(methodVersion='FIRST_YEAR_BAND_STATISTICS_V1',classification=None)
q=dict(protocolVersion=1,requestId=p['requestId'],operation='COUPLED_FORMAL_FIRST_YEAR_V1',payload=p)
print(json.dumps(dict(request=q,response=dict(protocolVersion=1,requestId=p['requestId'],operation=q['operation'],ok=True,result=calculate_coupled(p))),separators=(',',':')))
"#;
  let out=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required")).args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();
  assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));let f:Value=serde_json::from_slice(&out.stdout).unwrap();
  assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
  let mut change=f["request"]["payload"].clone();change["statisticalBasis"]["classification"]=json!({"mode":"RESIDENTIAL","sourceReferences":[]});
  assert_ne!(coupled_request_hash(&change).unwrap(),f["response"]["result"]["inputSha256"]);
  for(pointer,value)in [("/result/projection/years/1/basis",json!("FIRST_YEAR_ACTUAL")),("/result/projection/methodVersion",json!("OLD_PHYSICAL_ADMISSION")),("/result/projection/firstYearStatistics/classification/mode",json!("UNKNOWN")),("/result/numericRemainders",json!([{}])),("/result/projection/years/1/months/0/bands/0/referencePriceCnyPerKwhExact",json!({"numerator":"1","denominator":"0"}))]{
   let mut bad=f["response"].clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&f["request"]).is_err(),"{pointer}");
  }
  let mut bad=f["response"].clone();bad["result"]["projection"]["years"][1]["physicallyQualified"]=true.into();assert!(validate_response(bad,&f["request"]).is_err());
 }
 #[test]
 fn coupled_v13_monthly_limits_are_closed_hashed_and_keep_statistical_years(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script=r#"
import json,sys
sys.path.insert(0,'tests')
from test_coupled_contract import request
from yhc_coupled_formal.core import calculate_coupled
p=request();p['contractVersion']='1.3.0';p['monthlyGridImportLimitKw']={t[:7]:'25' for t in p['timestamps']};p['overrides']['operatingYears']=3
p['numericPolicy']=dict(policy='COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces=12,implementationVersion='V10_SELECTED_20261025')
p['statisticalBasis']=dict(methodVersion='FIRST_YEAR_BAND_STATISTICS_V1',classification=None)
q=dict(protocolVersion=1,requestId=p['requestId'],operation='COUPLED_FORMAL_FIRST_YEAR_V1',payload=p)
print(json.dumps(dict(request=q,response=dict(protocolVersion=1,requestId=p['requestId'],operation=q['operation'],ok=True,result=calculate_coupled(p))),separators=(',',':')))
"#;
  let out=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required")).args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();
  assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));let f:Value=serde_json::from_slice(&out.stdout).unwrap();
  assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
  let mut change=f["request"]["payload"].clone();change["statisticalBasis"]["classification"]=json!({"mode":"RESIDENTIAL","sourceReferences":[]});
  assert_ne!(coupled_request_hash(&change).unwrap(),f["response"]["result"]["inputSha256"]);
  for(pointer,value)in [("/result/projection/years/1/basis",json!("FIRST_YEAR_ACTUAL")),("/result/projection/methodVersion",json!("OLD_PHYSICAL_ADMISSION")),("/result/projection/firstYearStatistics/classification/mode",json!("UNKNOWN")),("/result/numericRemainders",json!([{}])),("/result/projection/years/1/months/0/bands/0/referencePriceCnyPerKwhExact",json!({"numerator":"1","denominator":"0"}))]{
   let mut bad=f["response"].clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&f["request"]).is_err(),"{pointer}");
  }
  validate_envelope(&f["request"]).unwrap();
  let mut altered=f["request"].clone();let month=altered["payload"]["timestamps"][0].as_str().unwrap()[..7].to_owned();
  altered["payload"]["monthlyGridImportLimitKw"][&month]=json!("450");
  assert_ne!(coupled_request_hash(&altered["payload"]).unwrap(),f["response"]["result"]["inputSha256"]);
  for value in [Value::Null,json!("-1"),json!("NaN"),json!(1)]{let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"][&month]=value;assert!(validate_envelope(&bad).is_err());}
  let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"].as_object_mut().unwrap().remove(&month);assert!(validate_envelope(&bad).is_err());
  let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"]["1999-01"]=json!("0");assert!(validate_envelope(&bad).is_err());
  let mut bad=altered.clone();bad["payload"]["contractVersion"]=json!("1.2.0");assert!(validate_envelope(&bad).is_err());
  let mut bad=f["response"].clone();bad["result"]["projection"]["years"][1]["physicallyQualified"]=true.into();assert!(validate_response(bad,&f["request"]).is_err());
 } #[test]
 fn coupled_v14_curtailment_retains_native_identity_and_rejects_legacy_reinterpretation(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script=r#"
import json,sys
sys.path.insert(0,'tests')
from test_coupled_contract import request
from yhc_coupled_formal.core import calculate_coupled
p=request();p['contractVersion']='1.4.0';p['models'][0]['consumptionMode']='ONSITE_CURTAIL';p['monthlyGridImportLimitKw']={t[:7]:'25' for t in p['timestamps']};p['overrides']['operatingYears']=3
p['numericPolicy']=dict(policy='COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces=12,implementationVersion='V10_SELECTED_20261025')
p['statisticalBasis']=dict(methodVersion='FIRST_YEAR_BAND_STATISTICS_V1',classification=None)
q=dict(protocolVersion=1,requestId=p['requestId'],operation='COUPLED_FORMAL_FIRST_YEAR_V1',payload=p)
print(json.dumps(dict(request=q,response=dict(protocolVersion=1,requestId=p['requestId'],operation=q['operation'],ok=True,result=calculate_coupled(p))),separators=(',',':')))
"#;
  let out=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required")).args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();
  assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));let f:Value=serde_json::from_slice(&out.stdout).unwrap();
  assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
  let mut change=f["request"]["payload"].clone();change["statisticalBasis"]["classification"]=json!({"mode":"RESIDENTIAL","sourceReferences":[]});
  assert_ne!(coupled_request_hash(&change).unwrap(),f["response"]["result"]["inputSha256"]);
  for(pointer,value)in [("/result/projection/years/1/basis",json!("FIRST_YEAR_ACTUAL")),("/result/projection/methodVersion",json!("OLD_PHYSICAL_ADMISSION")),("/result/projection/firstYearStatistics/classification/mode",json!("UNKNOWN")),("/result/numericRemainders",json!([{}])),("/result/projection/years/1/months/0/bands/0/referencePriceCnyPerKwhExact",json!({"numerator":"1","denominator":"0"}))]{
   let mut bad=f["response"].clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&f["request"]).is_err(),"{pointer}");
  }
  validate_envelope(&f["request"]).unwrap();let mut old=f["request"].clone();old["payload"]["contractVersion"]="1.3.0".into();assert!(validate_envelope(&old).is_err());
  let mut altered=f["request"].clone();let month=altered["payload"]["timestamps"][0].as_str().unwrap()[..7].to_owned();
  altered["payload"]["monthlyGridImportLimitKw"][&month]=json!("450");
  assert_ne!(coupled_request_hash(&altered["payload"]).unwrap(),f["response"]["result"]["inputSha256"]);
  for value in [Value::Null,json!("-1"),json!("NaN"),json!(1)]{let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"][&month]=value;assert!(validate_envelope(&bad).is_err());}
  let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"].as_object_mut().unwrap().remove(&month);assert!(validate_envelope(&bad).is_err());
  let mut bad=altered.clone();bad["payload"]["monthlyGridImportLimitKw"]["1999-01"]=json!("0");assert!(validate_envelope(&bad).is_err());
  let mut bad=altered.clone();bad["payload"]["contractVersion"]=json!("1.2.0");assert!(validate_envelope(&bad).is_err());
  let mut bad=f["response"].clone();bad["result"]["projection"]["years"][1]["physicallyQualified"]=true.into();assert!(validate_response(bad,&f["request"]).is_err());
 }
 #[test]
 fn coupled_new_hash_uses_portable_typed_numbers_without_changing_legacy_encodings(){
  let v=json!({"tiny":0.000001,"one":1.0,"integer":1});
  assert_eq!(coupled_canonical_hash(&v).unwrap(),"d973d4b72b2f520394e8a644054728b54d31c74b195d2857e965d346310b6b9e");
  assert_ne!(coupled_canonical_hash(&json!({"one":1})).unwrap(),coupled_canonical_hash(&json!({"one":1.0})).unwrap());
  assert_ne!(coupled_canonical_hash(&json!({"one":true})).unwrap(),coupled_canonical_hash(&json!({"one":1})).unwrap());
  assert!(coupled_canonical_hash(&json!({"one":9007199254740992u64})).is_err());
 }
 fn request()->Value{json!({"protocolVersion":1,"requestId":ID,"operation":"PV_FORMAL_FIRST_YEAR_V1","payload":{
  "contractVersion":"1.0.0","requestId":ID,"context":{"countryCode":"CN","projectId":"00000000-0000-4000-8000-000000000402","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":"TEST-1"},
  "period":{"start":"2027-10-01","endExclusive":"2028-10-01"},"timestamps":(0..8760).map(|n|format!("PINNED_TEST_HOUR_{n}")).collect::<Vec<_>>(),
  "defaults":{"objectId":"00000000-0000-4000-8000-000000000002","releaseId":"00000000-0000-4000-8000-000000000001","version":1,"countryCode":"CN","presetKey":"TEST-PV","contentSha256":"a".repeat(64)},"equipment":{"module":{"productId":"TEST-PANEL"},"inverter":{"productId":"TEST-INVERTER"}},"cableProfiles":{}
 }})}
 fn response(r:&Value)->Value{json!({"protocolVersion":1,"requestId":ID,"operation":"PV_FORMAL_FIRST_YEAR_V1","ok":true,"result":{
  "contractVersion":"1.0.0","methodVersion":"PV_FORMAL_FIRST_YEAR_V1","solarMethodVersion":"NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1",
  "requestId":ID,"context":r["payload"]["context"],"period":r["payload"]["period"],"timestamps":r["payload"]["timestamps"],
  "generationKwh":vec!["8.5";8760],"annualGenerationKwh":"74460","roundingDifferenceKwh":"0",
  "baselineEfficiencyPercent":"85","correctedEfficiencyPercent":"85","defaultReference":r["payload"]["defaults"],
  "productReferences":r["payload"]["equipment"],"cableResults":{},"quality":{"missingRadiationIndexes":[],"missingLoadIndexes":[],"negativeRadiationIndexes":[],"issues":[]}
 }})}
 #[test]
 fn exact_settlement_export_preserves_legacy_fields_and_rejects_malformed_basis(){
  let r=request();let mut valid=response(&r);
  valid["result"]["settlementBasis"]=json!({"contractVersion":"1.0.0","generationKwhExact":vec![json!({"numerator":"17","denominator":"2"});8760],"loadKwhExact":vec![Value::Null;8760],"yearFactors":[{"numerator":"1","denominator":"1"}]});
  assert_eq!(validate_response(valid.clone(),&r).unwrap(),valid["result"]);
  for replacement in [json!(null),json!({}),json!({"numerator":"1","denominator":"0"}),json!({"numerator":"1.2","denominator":"1"}),json!({"numerator":"-1","denominator":"1"}),json!({"numerator":"1","denominator":"-2"}),json!({"numerator":"1","denominator":"1","extra":true})]{
   let mut bad=valid.clone();bad["result"]["settlementBasis"]["generationKwhExact"][0]=replacement;assert!(validate_response(bad,&r).is_err());
  }
  for(key,value)in [("contractVersion",json!("2.0.0")),("generationKwhExact",json!([])),("loadKwhExact",json!([])),("yearFactors",json!([])),("unknown",json!(true))]{let mut bad=valid.clone();bad["result"]["settlementBasis"][key]=value;assert!(validate_response(bad,&r).is_err());}
  let mut bad=valid.clone();bad["result"]["unexpected"]=json!(true);assert!(validate_response(bad,&r).is_err());
  let mut bad=valid.clone();bad["result"]["generationKwh"][0]=json!("8.50001");assert!(validate_response(bad,&r).is_err());
  let mut legacy=valid;legacy["result"].as_object_mut().unwrap().remove("settlementBasis");assert_eq!(validate_response(legacy.clone(),&r).unwrap(),legacy["result"]);
 }
 #[test]
 #[ignore="explicit Python fixtures and optional owned local resources; no business database"]
 fn all_five_exact_exports_pass_strict_native_validation(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script="import sys,json;sys.path.insert(0,'tests');import test_pv_formal as pv;import test_wind_formal as w;import test_storage_formal as s;import test_charging_formal as c;import test_diesel_formal as d;from yhc_storage_formal.core import calculate_formal_storage;from yhc_charging_formal.core import calculate_formal_charging;from yhc_diesel_formal.core import calculate_formal_diesel;cases=[(pv.execution13_request,pv.run_formal),(w.request,w.implementation().calculate_formal_wind),(s.formal_request,calculate_formal_storage),(c.request,calculate_formal_charging),(d.request,calculate_formal_diesel)];rows=[]\nfor make,run in cases:\n p=make();r=run(p);rows.append(dict(request=dict(protocolVersion=1,operation=r['methodVersion'],requestId=p['requestId'],payload=p),result=r))\nprint(json.dumps(rows))";
  let output=std::process::Command::new(std::env::var("YHC_EXACT_TEST_PYTHON").unwrap()).args(["-B","-c",script]).current_dir(&source).output().unwrap();assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
  let fixtures:Value=serde_json::from_slice(&output.stdout).unwrap();
  for f in fixtures.as_array().unwrap(){let r=&f["request"];let response=json!({"protocolVersion":1,"operation":r["operation"],"requestId":r["requestId"],"ok":true,"result":f["result"]});
   assert_eq!(validate_response(response.clone(),r).unwrap(),f["result"],"{}",r["operation"]);
   let keys=f["result"]["settlementBasis"].as_object().unwrap().keys().cloned().collect::<Vec<_>>();
   for key in keys{let mut bad=response.clone();bad["result"]["settlementBasis"].as_object_mut().unwrap().remove(&key);assert!(validate_response(bad,r).is_err(),"missing {key}");}
   let mut bad=response.clone();bad["result"]["settlementBasis"]["extra"]=json!(true);assert!(validate_response(bad,r).is_err());
   if r["operation"]==OPS[2]{
    let adjustment=json!({"index":0,"gridChargeDelta":{"numerator":"-1","denominator":"2"},"loadDischargeDelta":{"numerator":"0","denominator":"1"}});
    for changes in [json!([adjustment.clone(),adjustment]),json!([{"index":8760,"gridChargeDelta":{"numerator":"0","denominator":"1"},"loadDischargeDelta":{"numerator":"0","denominator":"1"}}])]{let mut bad=response.clone();bad["result"]["settlementBasis"]["repeatableAdjustments"]=changes;assert!(validate_response(bad,r).is_err());}
    let mut bad=response.clone();bad["result"]["settlementBasis"]["timestamps"][0]=json!("2099-01-01T00:00:00");assert!(validate_response(bad,r).is_err());
   }
   if let Ok(path)=std::env::var("YHC_EXACT_LOCAL_RESOURCES"){let now=std::time::Instant::now();let result=tauri::async_runtime::block_on(compute(path.into(),r.clone(),Arc::new(FormalJobs::default()),"economic-owned-golden".into())).unwrap();assert_eq!(result,f["result"]);println!("EXACT_ALL_OUTPUTS_EQUAL operation={} elapsed_ms={}",r["operation"],now.elapsed().as_millis());}
  }
 }
 #[test]
 fn pv_lifetime_response_accepts_only_closed_projection_bound_to_same_request_and_incomplete_months(){
  let mut r=request();r["payload"]["contractVersion"]=json!("1.1.0");
  r["payload"]["projection"]=json!({"operatingYears":1,"firstYearLidRatio":null,"annualDegradationRatio":null,"confidenceRatio":null,"classification":null});
  let monthly=(0..12).map(|i|{let month=9+i;json!({"period":format!("{}-{:02}",2027+month/12,month%12+1),"generationKwh":"6205","bandGenerationKwh":[null,null,null,null,null],"confidencePercent":null,"complete":false})}).collect::<Vec<_>>();
  let year_monthly=monthly.iter().map(|m|json!({"period":m["period"],"generationKwh":m["generationKwh"],"bandGenerationKwh":m["bandGenerationKwh"]})).collect::<Vec<_>>();
  let mut good=response(&r);good["result"]["contractVersion"]=json!("1.1.0");
  good["result"]["projection"]=json!({"classificationMode":null,"operatingYears":1,"monthly":monthly,"years":[{"year":1,"generationKwh":"74460","monthly":year_monthly,"monthlyRoundingDifferenceKwh":"0"}],
   "operatingGenerationKwh":"74460","averageAnnualGenerationKwh":"74460","averageAnnualGenerationHours":"7446","annualConfidencePercent":null,"peakCapacityKw":null});
  good["result"]["quality"]["issues"]=json!([{"level":"WARNING","code":"MONTHLY_CLASSIFICATION_INCOMPLETE","count":12}]);
  assert!(validate_response(good.clone(),&r).is_ok());
  for (pointer,value) in [("/result/projection/monthly/0/period",json!("2027-11")),("/result/projection/operatingYears",json!(2)),
    ("/result/projection/monthly/0/confidencePercent",json!("0")),("/result/projection/annualConfidencePercent",json!("0")),
    ("/result/projection/years/0/year",json!(2)),("/result/projection/classificationMode",json!("SPOT"))]{
   let mut bad=good.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&r).is_err(),"{pointer}");
  }
  let mut bad=good.clone();bad["result"]["projection"]["extra"]=json!(0);assert!(validate_response(bad,&r).is_err());
  let mut old=request();old["payload"]["projection"]=r["payload"]["projection"].clone();assert!(validate_response(good,&old).is_err());
 }
 #[test]
 fn pv_execution12_closed_response_keeps_consumption_and_confidence_separate_from_display(){
  // Synthetic response-boundary fixture; professional input validation belongs
  // to the fixed Python child, not a duplicated Native calculation rule.
  let mut r=request();r["payload"]["contractVersion"]=json!("1.2.0");
  r["payload"]["projection"]=json!({"operatingYears":1,"classification":null,"confidenceClassification":null,"geometryReference":null});
  let monthly=(0..12).map(|i|{let month=9+i;json!({"period":format!("{}-{:02}",2027+month/12,month%12+1),"generationKwh":"186150","bandGenerationKwh":[null,null,null,null,null],"confidencePercent":null,"complete":false,"confidenceComplete":false,"selfConsumedKwh":"730","selfConsumptionPercent":"0.3922"})}).collect::<Vec<_>>();
  let year_monthly=monthly.iter().map(|m|json!({"period":m["period"],"generationKwh":m["generationKwh"],"bandGenerationKwh":m["bandGenerationKwh"],"selfConsumedKwh":m["selfConsumedKwh"],"selfConsumptionPercent":m["selfConsumptionPercent"]})).collect::<Vec<_>>();
  let mut good=response(&r);good["result"]["contractVersion"]=json!("1.2.0");good["result"]["generationKwh"]=json!(vec!["255";8760]);good["result"]["annualGenerationKwh"]=json!("2233800");
  good["result"]["projection"]=json!({"classificationMode":null,"operatingYears":1,"monthly":monthly,
   "years":[{"year":1,"generationKwh":"2233800","monthly":year_monthly,"monthlyRoundingDifferenceKwh":"0","selfConsumedKwh":"8760","selfConsumptionPercent":"0.3922","annualConfidencePercent":null}],
   "operatingGenerationKwh":"2233800","averageAnnualGenerationKwh":"2233800","averageAnnualGenerationHours":"7446","firstYearGenerationHours":"7446","annualConfidencePercent":null,"peakCapacityKw":null});
  good["result"]["geometryComparison"]=json!({"actualTiltDeg":"0","referenceTiltDeg":null,"actualAzimuthDeg":"180","actualGroundAlbedoRatio":"0","referenceYear":null,"referenceAzimuthDeg":null,"referenceGroundAlbedoRatio":null,"referenceConditionsMatched":false,"poaRatio":null,"equivalentEfficiencyPercent":null});
  good["result"]["quality"]["issues"]=json!([{"level":"WARNING","code":"MONTHLY_CLASSIFICATION_INCOMPLETE","count":12},{"level":"WARNING","code":"MONTHLY_CONFIDENCE_INCOMPLETE","count":12}]);
  assert!(validate_response(good.clone(),&r).is_ok(),"1.2 must accept unclipped energy and new closed fields");
  for (pointer,value) in [("/result/projection/monthly/0/confidenceComplete",json!(true)),
   ("/result/projection/years/0/selfConsumptionPercent",json!("101")),("/result/projection/years/0/selfConsumedKwh",json!("NaN")),
   ("/result/geometryComparison/poaRatio",json!("1")),("/result/geometryComparison/actualTiltDeg",json!("NaN"))]{
   let mut bad=good.clone();*bad.pointer_mut(pointer).unwrap()=value;assert!(validate_response(bad,&r).is_err(),"{pointer}");
  }
  let mut independent=good.clone();r["payload"]["projection"]["confidenceClassification"]=json!({"mode":"SPOT"});
  for row in independent["result"]["projection"]["monthly"].as_array_mut().unwrap(){row["confidenceComplete"]=json!(true);row["confidencePercent"]=json!("47.5");}
  independent["result"]["projection"]["annualConfidencePercent"]=json!("47.5");independent["result"]["projection"]["peakCapacityKw"]=json!("142.5");
  independent["result"]["projection"]["years"][0]["annualConfidencePercent"]=json!("47.5");
  independent["result"]["quality"]["issues"].as_array_mut().unwrap().pop();
  assert!(validate_response(independent.clone(),&r).is_ok(),"missing TOU display must not clear independent SPOT confidence");
  independent["result"]["projection"]["monthly"][0]["extra"]=json!(0);assert!(validate_response(independent,&r).is_err());
 }
 #[test]
 fn pv_execution13_projection_accepts_year_specific_confidence_dates_and_independent_peak(){
  let mut request=request();request["payload"]["contractVersion"]=json!("1.3.0");request["payload"]["projection"]=json!({"operatingYears":2,"classification":null,"confidenceClassification":{"mode":"SPOT"}});
  let months=(0..12).map(|i|{let n=9+i;json!({"period":format!("{}-{:02}",2027+n/12,n%12+1),"generationKwh":"200","bandGenerationKwh":[null,null,null,null,null],"confidencePercent":"9.5","complete":false,"confidenceComplete":true,"selfConsumedKwh":"120","selfConsumptionPercent":"60"})}).collect::<Vec<_>>();
  let years=(0..2).map(|y|{let rows=months.iter().enumerate().map(|(i,m)|{let n=9+i;json!({"period":format!("{}-{:02}",2027+n/12+y,n%12+1),"generationKwh":if y==0{"200"}else{"100"},"bandGenerationKwh":m["bandGenerationKwh"],"confidencePercent":if y==0{"9.5"}else{"19"},"confidenceComplete":true,"selfConsumedKwh":if y==0{"120"}else{"70"},"selfConsumptionPercent":if y==0{"60"}else{"70"}})}).collect::<Vec<_>>();
   json!({"year":y+1,"generationKwh":if y==0{"2400"}else{"1200"},"monthly":rows,"monthlyRoundingDifferenceKwh":"0","selfConsumedKwh":if y==0{"1440"}else{"840"},"selfConsumptionPercent":if y==0{"60"}else{"70"},"annualConfidencePercent":if y==0{"9.5"}else{"19"}})}).collect::<Vec<_>>();
  let mut value=json!({"classificationMode":null,"operatingYears":2,"monthly":months,"years":years,"operatingGenerationKwh":"3600","averageAnnualGenerationKwh":"1800","averageAnnualGenerationHours":"6","firstYearGenerationHours":"8","annualConfidencePercent":"9.5","peakCapacityKw":"142.5"});
  assert_eq!(projection_response(&value,&request["payload"]).unwrap(),12);
  let mut next=request.clone();next["payload"]["contractVersion"]=json!("1.4.0");
  assert_eq!(projection_response(&value,&next["payload"]).unwrap(),12,"1.4 preserves year-specific 1.3 projection fields");
  let mut bad_next=value.clone();bad_next["years"][1]["monthly"][0]["confidencePercent"]=json!("101");assert!(projection_response(&bad_next,&next["payload"]).is_err());
  let mut bad=value.clone();bad["years"][1]["monthly"][0]["period"]=json!("2027-10");assert!(projection_response(&bad,&request["payload"]).is_err());
  for row in value["monthly"].as_array_mut().unwrap(){row["confidenceComplete"]=json!(false);row["confidencePercent"]=Value::Null;row["selfConsumedKwh"]=Value::Null;row["selfConsumptionPercent"]=Value::Null;}
  for year in value["years"].as_array_mut().unwrap(){year["annualConfidencePercent"]=Value::Null;year["selfConsumedKwh"]=Value::Null;year["selfConsumptionPercent"]=Value::Null;for m in year["monthly"].as_array_mut().unwrap(){m["confidenceComplete"]=json!(false);m["confidencePercent"]=Value::Null;m["selfConsumedKwh"]=Value::Null;m["selfConsumptionPercent"]=Value::Null;}}
  value["annualConfidencePercent"]=Value::Null;assert_eq!(projection_response(&value,&request["payload"]).unwrap(),12);
 }
 #[test]
 fn pv_lifetime_old_runtime_cannot_start_a_new_contract_request(){
  assert!(crate::portable::current_root().unwrap().is_none(),"owned resource fixture must not resolve to a portable install");
  let temp=tempfile::tempdir().unwrap();let root=temp.path().join("resources/load-engine/yhc_load");fs::create_dir_all(&root).unwrap();let mut files=vec![];
  for name in MEMBERS{let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(file,b"SYNTHETIC_TEST_ONLY").unwrap();files.push(json!({"name":name,"sizeBytes":19,"sha256":crate::portable::digest(b"SYNTHETIC_TEST_ONLY")}));}
  fs::create_dir(root.join("yhc_pv")).unwrap();fs::write(root.join("yhc_pv/solar.py"),b"SYNTHETIC_TEST_ONLY").unwrap();
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.0.0","methodVersions":["CABLE_LOSS_REFERENCE_V1","PV_FORMAL_FIRST_YEAR_V1"],"files":files,"dependencies":[{"name":"yhc_pv/solar.py","sizeBytes":19,"sha256":crate::portable::digest(b"SYNTHETIC_TEST_ONLY")}]});
  let file=temp.path().join("resources/load-runtime/formal-runtime/manifest.json");fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(file,serde_json::to_vec(&manifest).unwrap()).unwrap();
  let mut request=request();request["payload"]["contractVersion"]=json!("1.1.0");
  let result=tauri::async_runtime::block_on(compute(temp.path().to_path_buf(),request,Arc::new(FormalJobs::default()),"main".into()));
  assert_eq!(result,Err("FORMAL_RUNTIME_METHOD_UNSUPPORTED".into()));
 }
 #[test]
 fn formal_runtime_next_request_cancels_only_the_same_window_and_old_completion_cannot_remove_new(){
  let jobs=FormalJobs::default();let first=jobs.begin("main",ID).unwrap();let other=jobs.begin("second",ID).unwrap();
  let next=jobs.begin("main","00000000-0000-4000-8000-000000000403").unwrap();
  assert!(first.load(Ordering::Acquire));assert!(!other.load(Ordering::Acquire));
  jobs.finish("main",&first).unwrap();assert!(jobs.current("main",&next).unwrap());
  jobs.cancel("main",Some(ID)).unwrap();assert!(!next.load(Ordering::Acquire));
  jobs.cancel("main",None).unwrap();assert!(next.load(Ordering::Acquire));assert!(!other.load(Ordering::Acquire));
  jobs.cancel_all().unwrap();assert!(other.load(Ordering::Acquire));
 }
 #[test]
 fn formal_runtime_envelope_has_only_fixed_operations_and_matching_request_identity(){
  let r=request();validate_envelope(&r).unwrap();
  for field in ["operation","requestId","protocolVersion"]{let mut bad=r.clone();bad[field]=json!("OTHER");assert!(validate_envelope(&bad).is_err());}
  let mut bad=r.clone();bad["module"]=json!("os");assert!(validate_envelope(&bad).is_err());
  let mut bad=r;bad["payload"]["requestId"]=json!("00000000-0000-4000-8000-000000000999");assert!(validate_envelope(&bad).is_err());
 }
 #[test]
 fn formal_runtime_response_is_bound_to_original_context_axis_and_published_identity(){
  let r=request();let good=response(&r);assert!(validate_response(good.clone(),&r).is_ok());
  for pointer in ["/requestId","/result/context/sessionId","/result/timestamps/10","/result/defaultReference/releaseId","/result/productReferences/module/productId"]{
   let mut bad=good.clone();*bad.pointer_mut(pointer).unwrap()=json!("OTHER");assert!(validate_response(bad,&r).is_err(),"{pointer}");
  }
  for value in [Value::Null,json!(0),json!("-1"),json!("NaN"),json!("8.501")]{let mut bad=good.clone();bad["result"]["generationKwh"][0]=value;assert!(validate_response(bad,&r).is_err());}
  let mut bad=good;bad["result"]["quality"]["missingRadiationIndexes"]=json!([0]);assert!(validate_response(bad,&r).is_err());
 }
 #[test]
 fn formal_runtime_legal_zero_display_and_missing_series_warnings_are_not_a_global_block(){
  let r=request();let mut value=response(&r);value["result"]["generationKwh"]=json!(vec!["0";8760]);value["result"]["annualGenerationKwh"]=json!("0");value["result"]["correctedEfficiencyPercent"]=json!("0");
  value["result"]["quality"]["issues"]=json!([]);assert!(validate_response(value.clone(),&r).is_ok());
  value["result"]["quality"]["missingRadiationIndexes"]=json!([0]);
  value["result"]["quality"]["issues"]=json!([{"level":"WARNING","code":"MISSING_RADIATION_ZEROED","count":1}]);assert!(validate_response(value.clone(),&r).is_ok());
  value["result"]["quality"]["issues"][0]["level"]=json!("BLOCK");assert!(validate_response(value,&r).is_err());
 }
 #[test]
 fn formal_runtime_failed_start_releases_its_task_and_cannot_restore_the_cancelled_previous_request(){
  let jobs=Arc::new(FormalJobs::default());let previous=jobs.begin("main","00000000-0000-4000-8000-000000000999").unwrap();
  let root=tempfile::tempdir().unwrap();
  let result=tauri::async_runtime::block_on(compute(root.path().to_path_buf(),request(),jobs.clone(),"main".into()));
  assert_eq!(result,Err("FORMAL_RUNTIME_MISSING".into()));assert!(previous.load(Ordering::Acquire));
  assert!(jobs.jobs.lock().unwrap().is_empty());
 }
 #[test]
 fn formal_runtime_cancellation_during_preparation_cannot_start_a_late_child(){
  let jobs=Arc::new(FormalJobs::default());let flag=jobs.begin("main",ID).unwrap();jobs.cancel("main",Some(ID)).unwrap();
  let root=tempfile::tempdir().unwrap();
  let result=tauri::async_runtime::block_on(compute_started(root.path().to_path_buf(),request(),jobs.clone(),"main".into(),flag));
  assert_eq!(result,Err("FORMAL_CANCELLED".into()));assert!(jobs.jobs.lock().unwrap().is_empty());
 }
 #[test]
 fn formal_runtime_closed_manifest_checks_exact_members_dependency_and_current_bytes(){
  use std::fs;let temp=tempfile::tempdir().unwrap();let root=temp.path();let mut files=vec![];
  for name in MEMBERS{let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"SYNTHETIC_TEST_ONLY").unwrap();files.push(json!({"name":name,"sizeBytes":19,"sha256":crate::portable::digest(b"SYNTHETIC_TEST_ONLY")}));}
  fs::create_dir(root.join("yhc_pv")).unwrap();fs::write(root.join("yhc_pv/solar.py"),b"SYNTHETIC_TEST_ONLY").unwrap();
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.0.0","methodVersions":["CABLE_LOSS_REFERENCE_V1","PV_FORMAL_FIRST_YEAR_V1"],"files":files,
   "dependencies":[{"name":"yhc_pv/solar.py","sizeBytes":19,"sha256":crate::portable::digest(b"SYNTHETIC_TEST_ONLY")}]});
  validate_files(root,&manifest).unwrap();
  let mut next=manifest.clone();next["contractVersion"]=json!("1.1.0");validate_files(root,&next).unwrap();
  next["contractVersion"]=json!("1.2.0");validate_files(root,&next).unwrap();
  next["contractVersion"]=json!("1.4.0");validate_files(root,&next).unwrap();
  let mut bad=manifest.clone();bad["files"][0]["name"]=json!("../outside.py");assert!(validate_files(root,&bad).is_err());
  let mut bad=manifest.clone();bad["dependencies"][0]["sha256"]=json!("f".repeat(64));assert!(validate_files(root,&bad).is_err());
  fs::write(root.join(MEMBERS[0]),b"CHANGED_TEST_BYTES").unwrap();assert!(validate_files(root,&manifest).is_err());
 }
 #[test]
 fn formal_storage_closed_manifest_and_tool_identity(){
  let temp=tempfile::tempdir().unwrap();let root=temp.path();let mut files=vec![];
  for name in MEMBERS.iter().chain(STORAGE_MEMBERS.iter()){let file=root.join(name);std::fs::create_dir_all(file.parent().unwrap()).unwrap();std::fs::write(&file,b"TEST").unwrap();files.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));}
  std::fs::create_dir(root.join("yhc_pv")).unwrap();std::fs::write(root.join("yhc_pv/solar.py"),b"TEST").unwrap();
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.5.0","methodVersions":&OPS[..3],"files":files,"dependencies":[{"name":"yhc_pv/solar.py","sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}]});
  validate_files(root,&manifest).unwrap();
  let mut calibrated=manifest.clone();calibrated["contractVersion"]=json!("1.6.0");validate_files(root,&calibrated).unwrap();
  let mut bad=manifest.clone();bad["files"].as_array_mut().unwrap().pop();assert!(validate_files(root,&bad).is_err());
  let mut request=json!({"protocolVersion":1,"operation":OPS[2],"requestId":ID,"payload":{"requestId":ID,"context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":ID}}});
  validate_envelope(&request).unwrap();request["payload"]["requestId"]=json!("00000000-0000-4000-8000-000000000999");assert!(validate_envelope(&request).is_err());
 }
 #[test]
 fn formal_wind_closed_manifest_preserves_old_operations(){
  let temp=tempfile::tempdir().unwrap();let root=temp.path();let mut files=vec![];let mut dependencies=vec![];
  for name in MEMBERS.iter().chain(STORAGE_MEMBERS.iter()).chain(WIND_MEMBERS.iter()){
   let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();
   files.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));
  }
  for name in ["yhc_pv/solar.py","yhc_wind/__init__.py","yhc_wind/core.py"]{
   let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();
   dependencies.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));
  }
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.7.0","methodVersions":&OPS[..4],"files":files,"dependencies":dependencies});
  validate_files(root,&manifest).unwrap();
  let mut bad=manifest.clone();bad["dependencies"][2]=bad["dependencies"][1].clone();assert!(validate_files(root,&bad).is_err());
  fs::write(root.join("yhc_wind/core.py"),b"CHANGED").unwrap();assert!(validate_files(root,&manifest).is_err());
 }
 #[test]
 fn charging_closed_manifest_and_tool_envelope(){
  let temp=tempfile::tempdir().unwrap();let root=temp.path();let mut files=vec![];let mut dependencies=vec![];
  for name in MEMBERS.iter().chain(STORAGE_MEMBERS.iter()).chain(WIND_MEMBERS.iter()).copied().chain(["yhc_charging_formal/__init__.py","yhc_charging_formal/contract.py","yhc_charging_formal/core.py"]){
   let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();files.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));
  }
  for name in ["yhc_pv/solar.py","yhc_wind/__init__.py","yhc_wind/core.py"]{let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();dependencies.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));}
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.8.0","methodVersions":["CABLE_LOSS_REFERENCE_V1","PV_FORMAL_FIRST_YEAR_V1","STORAGE_FORMAL_FIRST_YEAR_V1","WIND_FORMAL_FIRST_YEAR_V1","CHARGING_FORMAL_FIRST_YEAR_V1"],"files":files,"dependencies":dependencies});
  validate_files(root,&manifest).unwrap();
  let mut request=json!({"protocolVersion":1,"operation":"CHARGING_FORMAL_FIRST_YEAR_V1","requestId":ID,"payload":{"requestId":ID,"context":{"scope":"TOOL","countryCode":"CN","projectType":"COMMERCIAL_INDUSTRIAL","sessionId":ID}}});
  validate_envelope(&request).unwrap();request["payload"]["context"]["scope"]=json!("PROJECT");request["payload"]["context"]["projectId"]=json!(ID);assert!(validate_envelope(&request).is_err());
  fs::write(root.join("yhc_charging_formal/core.py"),b"CHANGED").unwrap();assert!(validate_files(root,&manifest).is_err());
 }
 #[test]
 fn coupled_addition_preserves_exact_legacy_diesel_manifest_six_operations(){
  let temp=tempfile::tempdir().unwrap();let root=temp.path();let mut files=vec![];let mut dependencies=vec![];
  for name in MEMBERS.iter().chain(STORAGE_MEMBERS.iter()).chain(WIND_MEMBERS.iter()).chain(CHARGING_MEMBERS.iter()).chain(DIESEL_MEMBERS.iter()){
   let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();files.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));
  }
  for name in ["yhc_pv/solar.py","yhc_wind/__init__.py","yhc_wind/core.py"]{let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();dependencies.push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));}
  let manifest=json!({"schemaVersion":1,"module":"yhc_load.yhc_pv_formal","contractVersion":"1.9.0","methodVersions":["CABLE_LOSS_REFERENCE_V1","PV_FORMAL_FIRST_YEAR_V1","STORAGE_FORMAL_FIRST_YEAR_V1","WIND_FORMAL_FIRST_YEAR_V1","CHARGING_FORMAL_FIRST_YEAR_V1","DIESEL_FORMAL_FIRST_YEAR_V1"],"files":files,"dependencies":dependencies});
  validate_files(root,&manifest).unwrap();let mut bad=manifest.clone();bad["methodVersions"].as_array_mut().unwrap().push(json!("COUPLED_FORMAL_FIRST_YEAR_V1"));assert!(validate_files(root,&bad).is_err());
  let mut next=manifest.clone();next["contractVersion"]=json!("2.0.0");next["methodVersions"]=json!(&OPS);
  for name in ["yhc_coupled_formal/__init__.py","yhc_coupled_formal/contract.py","yhc_coupled_formal/core.py","yhc_coupled_formal/adapters.py","yhc_coupled_formal/energy.py","yhc_coupled_formal/source_ledger.py","yhc_coupled_formal/lifecycle.py","yhc_finance/__init__.py","yhc_finance/contract.py","yhc_finance/core.py","yhc_finance/statements.py","yhc_finance/metrics.py","yhc_finance/capability.py"]{
   let file=root.join(name);fs::create_dir_all(file.parent().unwrap()).unwrap();fs::write(&file,b"TEST").unwrap();next["files"].as_array_mut().unwrap().push(json!({"name":name,"sizeBytes":4,"sha256":crate::portable::digest(b"TEST")}));
  }
  validate_files(root,&next).unwrap();
  let mut legacy=next.clone();legacy["files"].as_array_mut().unwrap().retain(|row|row["name"]!="yhc_finance/capability.py");validate_files(root,&legacy).unwrap();
  let mut missing=next.clone();missing["files"].as_array_mut().unwrap().retain(|row|row["name"]!="yhc_coupled_formal/core.py");assert!(validate_files(root,&missing).is_err());
  let mut corrupt=next.clone();corrupt["methodVersions"]=manifest["methodVersions"].clone();assert!(validate_files(root,&corrupt).is_err());
 }
 #[test]
 #[ignore="explicit local Python synthetic fixture; no business database"]
 fn charging_real_child_result_passes_native_validation(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let(db,bound)=charging_bound_fixture();
  for strategy in ["IMMEDIATE","LOW_PRICE_FIRST","PEAK_SHAVING"]{
  let script="import sys,json;sys.path.insert(0,'tests');from test_charging_formal import request;from yhc_charging_formal.core import calculate_formal_charging;p=request();p['sources']=json.loads(sys.argv[1]);p['strategy']=sys.argv[2];p['prices']=['-1','0','-1']+['1']*8757 if p['strategy']=='LOW_PRICE_FIRST' else None;print(json.dumps({'request':{'protocolVersion':1,'operation':'CHARGING_FORMAL_FIRST_YEAR_V1','requestId':p['requestId'],'payload':p},'result':calculate_formal_charging(p)}))";
  let output=std::process::Command::new(std::env::var("YHC_CHARGING_TEST_PYTHON").unwrap()).args(["-B","-c",script,&bound["payload"]["sources"].to_string(),strategy]).current_dir(&source).output().unwrap();assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
  let fixture:Value=serde_json::from_slice(&output.stdout).unwrap();let request=&fixture["request"];
  assert_eq!(crate::simulation_presets::verify_bound_releases(&db,request).unwrap(),"CN");
  validate_project_source_overrides(&db,request).unwrap();
  let mut geometry=request.clone();bind_published_geometry(&db,&mut geometry).unwrap();assert_eq!(&geometry,request);
  let response=json!({"protocolVersion":1,"operation":"CHARGING_FORMAL_FIRST_YEAR_V1","requestId":request["requestId"],"ok":true,"result":fixture["result"]});
  assert_eq!(validate_response(response.clone(),request).unwrap(),fixture["result"]);
  for (field,value) in [("sources",json!({})),("inputSha256",json!("a".repeat(64))),("missingIndexes",json!([0]))]{let mut bad=response.clone();bad["result"][field]=value;assert!(validate_response(bad,request).is_err());}
  let mut bad=response;bad["result"]["monthly"][0]["month"]=json!("2099-01");assert!(validate_response(bad,request).is_err());
  if let Ok(path)=std::env::var("YHC_CHARGING_LOCAL_RESOURCES"){let root=std::path::PathBuf::from(path);assert!(!root.join("manifest.json").exists());let start=std::time::Instant::now();let result=tauri::async_runtime::block_on(compute(root,request.clone(),Arc::new(FormalJobs::default()),"charging-owned-golden".into())).unwrap();assert_eq!(result,fixture["result"]);println!("CHARGING_FORMAL_ALL_OUTPUTS_EQUAL strategy={strategy} elapsed_ms={}",start.elapsed().as_millis());}
  }
 }
 #[test]
 #[ignore="explicit local Python synthetic fixture; no business database"]
 fn formal_wind_real_child_result_passes_native_validation(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");
  let script="import sys,json;sys.path.insert(0,'tests');from test_wind_formal import request;from yhc_wind_formal.core import calculate_formal_wind;p=request();print(json.dumps({'request':{'protocolVersion':1,'operation':'WIND_FORMAL_FIRST_YEAR_V1','requestId':p['requestId'],'payload':p},'result':calculate_formal_wind(p)}))";
  let output=std::process::Command::new(std::env::var("YHC_WIND_TEST_PYTHON").unwrap()).args(["-B","-c",script]).current_dir(source).output().unwrap();
  assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
  let fixture:Value=serde_json::from_slice(&output.stdout).unwrap();let request=&fixture["request"];
  let response=json!({"protocolVersion":1,"operation":OPS[3],"requestId":request["requestId"],"ok":true,"result":fixture["result"]});
  assert_eq!(validate_response(response.clone(),request).unwrap(),fixture["result"]);
  if let Ok(path)=std::env::var("YHC_WIND_LOCAL_RESOURCES"){
   let root=std::path::PathBuf::from(path);assert!(!root.join("manifest.json").exists(),"local staging only");
   let now=std::time::Instant::now();
   let result=tauri::async_runtime::block_on(compute(root,request.clone(),Arc::new(FormalJobs::default()),"wind-owned-golden".into())).unwrap();
   assert_eq!(result,fixture["result"]);println!("WIND_FORMAL_ALL_OUTPUTS_EQUAL elapsed_ms={}",now.elapsed().as_millis());
  }
  let mut bad=response.clone();bad["result"]["projection"]["years"][24]["monthly"][0]["period"]=json!("2026-11");assert!(validate_response(bad,request).is_err());
  let mut bad=response;bad["result"]["missingIndexes"]=json!([0]);assert!(validate_response(bad,request).is_err());
 }
 #[test]
 #[ignore="explicit local synthetic wire and owned debug resources required"]
 fn storage_formal_frontend_wire_runs_the_fixed_local_child_with_all_outputs_equal(){
  let file=std::env::var("YHC_STORAGE_FORMAL_WIRE").unwrap();let fixture:Value=serde_json::from_slice(&fs::read(file).unwrap()).unwrap();assert_eq!(fixture["testFixture"],true);
  let resources=std::path::PathBuf::from(std::env::var("YHC_STORAGE_LOCAL_RESOURCES").unwrap());assert!(!resources.join("manifest.json").exists(),"not an installed runtime");
  let request=fixture["request"].clone();let jobs=Arc::new(FormalJobs::default());let now=std::time::Instant::now();
  let value=tauri::async_runtime::block_on(compute(resources,request.clone(),jobs.clone(),"storage-wire-test".into())).unwrap();
  assert_eq!(value,fixture["result"]);assert!(jobs.jobs.lock().unwrap().is_empty());println!("STORAGE_FORMAL_ALL_OUTPUTS_EQUAL elapsed_ms={}",now.elapsed().as_millis());
  let mut bad=value.clone();bad["annual"][24]["months"][0]["month"]=json!("2026-11");assert!(storage_response(&bad,&request["payload"]).is_err());
 }
 #[test]
 #[ignore="requires the current owned synthetic Python v1.1 output"]
 fn storage_v11_native_accepts_exact_paths_and_rejects_scope_or_basis_tampering(){
  let path=std::env::var("YHC_STORAGE_V11_FIXTURE").unwrap();let f:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();assert_eq!(f["testFixture"],true);
  let p=&f["request"];let v=&f["result"];storage_response(v,p).unwrap();
  for key in ["operationMode","resourceSummary","settlementBasis"]{let mut bad=v.clone();bad.as_object_mut().unwrap().remove(key);assert!(storage_response(&bad,p).is_err());}
  let mut bad=v.clone();bad["settlementBasis"]["yearConfigurationIds"][0]=json!(7);assert!(storage_response(&bad,p).is_err());
  let mut bad=v.clone();bad["settlementBasis"]["configurations"][0]["gridChargeKwhExact"][0]["denominator"]=json!("0");assert!(storage_response(&bad,p).is_err());
  let mut bad=v.clone();bad["operationMode"]=json!("LOAD");assert!(storage_response(&bad,p).is_err());
  let mut bad=v.clone();bad["resourceReservations"]=json!([]);assert!(storage_response(&bad,p).is_err());
  if let Ok(path)=std::env::var("YHC_STORAGE_LOCAL_RESOURCES"){
   let resources=std::path::PathBuf::from(path);assert!(!resources.join("manifest.json").exists(),"owned local staging only");
   let request=json!({"protocolVersion":1,"requestId":p["requestId"],"operation":"STORAGE_FORMAL_FIRST_YEAR_V1","payload":p});
   let now=std::time::Instant::now();
   let actual=tauri::async_runtime::block_on(compute(resources,request,Arc::new(FormalJobs::default()),"storage-v11-owned".into())).unwrap();
   assert_eq!(&actual,v);println!("STORAGE_V11_CHILD_ALL_OUTPUTS_EQUAL elapsed_ms={}",now.elapsed().as_millis());
  }
  println!("STORAGE_V11_NATIVE_CONTRACT_PASS");
 }
 #[test]
 fn formal_runtime_cancelled_before_launch_does_not_try_any_executable(){
  let cancelled=Arc::new(AtomicBool::new(true));
  assert_eq!(crate::load_runtime::run_formal_input(Path::new("NONEXISTENT_TEST_EXECUTABLE"),Path::new("NONEXISTENT_TEST_DIRECTORY"),b"{}".to_vec(),std::time::Duration::from_secs(1),1024,cancelled),Err("FORMAL_CANCELLED".into()));
 }
 #[cfg(windows)]
 #[test]
 fn formal_runtime_owned_job_close_kills_only_its_own_child(){
  use std::{process::{Command,Stdio},os::windows::process::CommandExt,time::{Duration,Instant}};
  let spawn=||Command::new("C:/Windows/System32/PING.EXE").args(["-n","30","127.0.0.1"]).creation_flags(0x08000000).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
  let mut own=spawn();let job=match FormalChildJob::attach(&own){Ok(job)=>job,Err(error)=>{let _=own.kill();let _=own.wait();panic!("{error}");}};
  let mut unrelated_test_child=spawn();drop(job);
  let end=Instant::now()+Duration::from_secs(2);let mut exited=false;
  while Instant::now()<end{if own.try_wait().unwrap().is_some(){exited=true;break;}std::thread::sleep(Duration::from_millis(10));}
  let unrelated_alive=unrelated_test_child.try_wait().unwrap().is_none();
  let _=own.kill();let _=own.wait();let _=unrelated_test_child.kill();let _=unrelated_test_child.wait();
  assert!(exited,"closing our non-inherited job must collect its process even when the app exits");assert!(unrelated_alive,"must not terminate any other process");
 }
}

#[cfg(test)]
mod saved_hash_tests{
 use super::*;
 #[test]
 fn saved_hash_preimage_bytes_equal_original_tree_for_all_scalar_tags(){
  let cases=vec![serde_json::json!({"z":[null,true,false,"中文\n\"\\",0,-1,9007199254740991_i64,-9007199254740991_i64],"a":[0.0,-0.0,0.1,1e100,{"text":"é😀","empty":[]}]}),serde_json::json!([{},[],"",false])];
  for value in cases{let tree=coupled_identity_tree(&value).unwrap();let mut bytes=Vec::new();write_coupled_identity(&value,&mut bytes).unwrap();assert_eq!(bytes,serde_json::to_vec(&tree).unwrap());assert_eq!(coupled_canonical_hash(&value).unwrap(),financial_digest(&tree).unwrap());}
  for value in [serde_json::json!(9007199254740992_u64),serde_json::json!(-9007199254740992_i64)]{assert!(coupled_identity_tree(&value).is_err());assert!(coupled_canonical_hash(&value).is_err());}
 }
 #[test]
 fn saved_hash_real_all_physical_records_match_original_preimages_and_public_hashes(){
  let Ok(path)=std::env::var("YHC_V12_OPENED")else{return;};let opened:Value=serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
  for record in opened["archive"]["calculation"]["records"].as_object().unwrap().values().filter(|r|r["operation"]=="COUPLED_FORMAL_FIRST_YEAR_V1"){
   let p=&record["boundRequest"]["payload"];let n=normalized_coupled_input(p).unwrap();let old=financial_digest(&coupled_identity_tree(&n).unwrap()).unwrap();let started=std::time::Instant::now();let actual=coupled_request_hash(p).unwrap();
   assert_eq!(actual,old);assert_eq!(record["result"]["inputSha256"],actual);validate_saved_resident_record(record).unwrap();println!("SAVED_HASH_REAL_EQUAL models={} streamed_ms={}",p["models"].as_array().unwrap().len(),started.elapsed().as_secs_f64()*1000.);
  }
 }
}

/// Closed, display-only values from the fixed resident engine. No IPC trust flag.
pub(crate) fn validate_key_metrics(v:&Value)->Result<(),String>{
 let bad=||"KEY_METRICS_INVALID".to_owned();
 if !fields(v,&["identity","physical","comparisons"]){return Err(bad());}
 let i=&v["identity"];if i["policy"]!="COUPLED_RESIDENT_FINITE_SPIKE_V4"||i["guardPlaces"]!=12||i["mode"]!="SP"||!fields(i,&["requestId","generation","inputSha256","adoptionSha256","policy","guardPlaces","mode"])||i["requestId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||i["generation"].as_u64().is_none_or(|n|n<1)||["inputSha256","adoptionSha256"].iter().any(|k|i[*k].as_str().is_none_or(|s|!crate::portable::valid_hash(s))){return Err(bad());}
 if !fields(&v["physical"],&["firstGenerationKwh","pvConsumptionRatio","dailyCycles","storageChargeKwh","storageDischargeKwh","confidenceRatio"])||!fields(&v["comparisons"],&["pvIndependentConsumptionRatio","pvIndependentConfidenceRatio"]){return Err(bad());}
 for (key,cell) in v["physical"].as_object().unwrap().iter().chain(v["comparisons"].as_object().unwrap()){
  if !fields(cell,&["value","status"]){return Err(bad());}
  if key.to_lowercase().contains("confidence")&&cell["status"]=="NOT_CALCULATED"{
   if !cell["value"].is_null(){return Err(bad());}continue;
  }
  match cell["status"].as_str(){Some("COMPLETE")=>{
   if !decimal(&cell["value"],4,false){return Err(bad());}
   if key.contains("ConsumptionRatio")&&cell["value"].as_str().and_then(|s|s.parse::<f64>().ok()).is_none_or(|n|n>1.){return Err(bad());}
  },Some("NOT_APPLICABLE"|"MISSING")if cell["value"].is_null()=>{},_=>return Err(bad())}
 }Ok(())
}


#[cfg(test)]
mod confidence_view_tests {
 use super::*;
 use serde_json::json;
 #[test]fn confidence_projection_accepts_above_one_without_relaxing_consumption_or_identity(){
  let cell=json!({"value":"1","status":"COMPLETE"});let mut v=json!({"identity":{"requestId":"00000000-0000-4000-8000-000000000001","generation":1,"inputSha256":"a".repeat(64),"adoptionSha256":"b".repeat(64),"policy":"COUPLED_RESIDENT_FINITE_SPIKE_V4","guardPlaces":12,"mode":"SP"},"physical":{"firstGenerationKwh":cell,"pvConsumptionRatio":cell,"dailyCycles":cell,"storageChargeKwh":cell,"storageDischargeKwh":cell,"confidenceRatio":{"value":"1.3474","status":"COMPLETE"}},"comparisons":{"pvIndependentConsumptionRatio":cell,"pvIndependentConfidenceRatio":{"value":"1.2632","status":"COMPLETE"}}});
  validate_key_metrics(&v).unwrap();v["physical"]["pvConsumptionRatio"]["value"]=json!("1.1");assert!(validate_key_metrics(&v).is_err());v["physical"]["pvConsumptionRatio"]["value"]=json!("1");v["physical"]["confidenceRatio"]["value"]=json!("-0.1");assert!(validate_key_metrics(&v).is_err());
 }
}


#[cfg(test)]
mod resident_preimage_tests{
 use super::*;
 #[test]
 fn resident_preimage_stream_preserves_original_bytes_and_number_admission(){
  for value in [serde_json::json!(null),serde_json::json!(false),serde_json::json!([0,-1,1.0,-0.0,1e-20]),serde_json::json!({"中文":"\\\"\\n","z":[false,null,"200"],"a":{"b":9007199254740991u64}})]{
   let original=serde_json::to_vec(&coupled_identity_tree(&value).unwrap()).unwrap();
   assert_eq!(resident_preimage_bytes(&value).unwrap(),original);
  }
  for value in [serde_json::json!(9007199254740992u64),serde_json::json!(-9007199254740992i64)]{assert!(resident_preimage_bytes(&value).is_err());}
 }
}



#[cfg(test)]mod storage_replacement_contract_tests{
 use super::*;use serde_json::json;
 #[test]fn first_replacement_request_is_closed_and_never_a_first_year_override(){
  let context=json!({"countryCode":"CN"});let base=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":null});assert!(statistical_request_basis(&base,&context));
  for y in [json!(2),json!(100)]{let mut v=base.clone();v["storageFirstReplacementYear"]=y;assert!(statistical_request_basis(&v,&context));}
  for y in [json!(1),json!(0),json!(101),json!(2.5),json!(true),json!("5"),Value::Null]{let mut v=base.clone();v["storageFirstReplacementYear"]=y;assert!(!statistical_request_basis(&v,&context));}
  let mut extra=base;extra["unknownOverride"]=5.into();assert!(!statistical_request_basis(&extra,&context));
 }
 #[test]fn complete_real_manual_replacement_receipt_keeps_request_hash_and_rejects_tampering(){
  let Ok(path)=std::env::var("YHC_STORAGE_CONTROL_NATIVE_FIXTURE")else{return;};
  let f:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();validate_envelope(&f["request"]).unwrap();
  assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
  let mut bad=f["response"].clone();bad["result"]["projection"]["firstYearStatistics"]["storage"]["firstReplacementYear"]=6.into();assert!(validate_response(bad,&f["request"]).is_err());
  for y in [1,26]{let mut bad=f["request"].clone();bad["payload"]["statisticalBasis"]["storageFirstReplacementYear"]=y.into();assert!(validate_envelope(&bad).is_err());}
 }
}

pub(crate) fn financial_ratio(s:&str)->bool{let v=serde_json::json!(s);decimal(&v,24,false)&&(s.split('.').next()==Some("0")||s.split('.').next()==Some("1")&&s.split('.').nth(1).is_none_or(|p|p.bytes().all(|b|b==b'0')))}


#[cfg(test)]mod unified_price_classification_tests{
 use super::*;use serde_json::json;
 #[test]fn unified_price_sources_and_independent_customer_quantities_are_closed(){
  let context=json!({"countryCode":"CN"});let rows:Vec<Value>=(0..8760).map(|_|json!([60,0,0,0,0])).collect();
  let import=json!({"countryCode":"CN","sourceKind":"PROJECT_USER_SPOT","importId":"00000000-0000-4000-8000-000000000001","sourceSha256":"a".repeat(64)});
  let mut v=json!({"methodVersion":"FIRST_YEAR_BAND_STATISTICS_V1","classification":{"mode":"SPOT","minuteCounts":rows,"sourceReferences":[import]}});
  assert!(statistical_request_basis(&v,&context));
  v["billingClassification"]=json!({"mode":"TOU","minuteCounts":v["classification"]["minuteCounts"],"sourceReferences":[{"countryCode":"CN","releaseId":"00000000-0000-4000-8000-000000000002"}]});assert!(statistical_request_basis(&v,&context));
  let mut bad=v.clone();bad["classification"]["sourceReferences"][0]["sourceSha256"]="wrong".into();assert!(!statistical_request_basis(&bad,&context));
  let mut bad=v.clone();bad["billingClassification"]["mode"]="SPOT".into();assert!(!statistical_request_basis(&bad,&context));
  let mut bad=v;bad["billingClassification"]["unknown"]=true.into();assert!(!statistical_request_basis(&bad,&context));
 }
 #[test]fn unified_price_real_receipts_keep_native_request_response_and_import_identity(){
  let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../load-engine");let script=r#"
import json,sys,copy
sys.path.insert(0,'tests')
from test_coupled_contract import mixed_spot_charging_request
from yhc_coupled_formal.core import calculate_coupled
out=[]
for imported in (False,True):
 p=mixed_spot_charging_request()
 if imported:p['statisticalBasis']['classification']['sourceReferences']=[dict(countryCode='CN',sourceKind='PROJECT_USER_SPOT',importId='00000000-0000-4000-8000-000000000001',sourceSha256='a'*64)]
 request=dict(protocolVersion=1,requestId=p['requestId'],operation='COUPLED_FORMAL_FIRST_YEAR_V1',payload=p)
 out.append(dict(request=request,response=dict(protocolVersion=1,requestId=p['requestId'],operation=request['operation'],ok=True,result=calculate_coupled(p))))
print(json.dumps(out,separators=(',',':')))
"#;
  let out=std::process::Command::new(std::env::var("YHC_COUPLING_TEST_PYTHON").expect("explicit owned Python required")).args(["-B","-c",script]).env("PYTHONPATH",&source).current_dir(&source).output().unwrap();assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));let cases:Value=serde_json::from_slice(&out.stdout).unwrap();
  let schema:Value=serde_json::from_str(include_str!("../../../../contracts/coupled-simulation/v1.5/schema.json")).unwrap();assert!(schema["$defs"]["request"]["properties"]["statisticalBasis"]["properties"].get("billingClassification").is_some());
  for f in cases.as_array().unwrap(){validate_envelope(&f["request"]).unwrap();assert_eq!(validate_response(f["response"].clone(),&f["request"]).unwrap(),f["response"]["result"]);
   for path in ["/result/projection/firstYearStatistics/billingClassification/mode","/result/projection/years/1/months/0/billingDeliveredKwhByBand/SHARP_PEAK/numerator"]{let mut bad=f["response"].clone();*bad.pointer_mut(path).unwrap()="invalid".into();assert!(validate_response(bad,&f["request"]).is_err(),"{path}");}
  }
 }
}
