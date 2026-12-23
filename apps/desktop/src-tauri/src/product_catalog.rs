use rusqlite::{Connection,OptionalExtension,params};
use serde::Deserialize;
use serde_json::{Value, json};

const CATEGORIES:[&str;8]=["PV_MODULE","PV_INVERTER","WIND","STORAGE","CHARGING","DIESEL","TRANSFORMER","MATERIAL"];
pub(crate) struct StagedUpdate{pub previous:Value,pub head:Value,pub items:Vec<Value>,pub scenes:Vec<Value>,pub metadata:Option<crate::scene_library::StagedMetadata>}
fn error(e:impl std::fmt::Display)->String{format!("PRODUCT_STORAGE_FAILED: {e}")}
fn decode(raw:&str)->Result<Value,String>{serde_json::from_str(raw).map_err(|_|"PRODUCT_RECORD_INVALID".into())}
fn owner_valid(owner:&str)->Result<(),String>{if owner=="LOCAL"||uuid::Uuid::parse_str(owner).is_ok(){Ok(())}else{Err("PRODUCT_OWNER_INVALID".into())}}
#[derive(Deserialize,serde::Serialize,Clone,PartialEq,Eq,Hash)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct SummaryReference {pub product_id:String,pub ownership:String,pub owner_user_id:Option<String>}
pub fn read_summaries(db:&Connection,owner:&str,references:Vec<SummaryReference>,platform_error:Option<&str>)->Result<Value,String>{
 owner_valid(owner)?;if references.len()>150||references.iter().any(|r|r.product_id.trim().is_empty()||r.product_id.chars().count()>160||!["PLATFORM","PERSONAL"].contains(&r.ownership.as_str())){return Err("PRODUCT_QUERY_INVALID".into());}
 let mut seen=std::collections::HashSet::new();let refs:Vec<_>=references.into_iter().filter(|r|seen.insert(r.clone())).collect();
 let expected_owner=if owner=="LOCAL"{None}else{Some(owner)};
 // Bounded single-statement point lookups. No full ProductRecord leaves SQLite.
 const SQL:&str="SELECT CAST(r.key AS INTEGER), json_extract(COALESCE(p.record_json,u.record_json),'$.productId','$.ownership','$.ownerUserId','$.status','$.draft.name','$.draft.model') FROM json_each(?1) r LEFT JOIN platform_product_current p ON json_extract(r.value,'$.ownership')='PLATFORM' AND json_extract(r.value,'$.ownerUserId') IS NULL AND ?3 AND p.product_id=json_extract(r.value,'$.productId') LEFT JOIN personal_product u ON json_extract(r.value,'$.ownership')='PERSONAL' AND json_extract(r.value,'$.ownerUserId') IS ?4 AND u.owner_key=?2 AND u.product_id=json_extract(r.value,'$.productId') AND u.deleted=0 ORDER BY CAST(r.key AS INTEGER)";
 let mut statement=db.prepare(SQL).map_err(error)?;
 let rows=statement.query_map(params![serde_json::to_string(&refs).map_err(error)?,owner,platform_error.is_none(),expected_owner],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,Option<String>>(1)?))).map_err(error)?;
 let mut result=Vec::with_capacity(refs.len());for row in rows{let(index,raw)=row.map_err(error)?;let reference=&refs[index as usize];let mut summary=json!({"reference":reference});
  let code=if reference.owner_user_id.as_deref()!=if reference.ownership=="PLATFORM"{None}else{expected_owner}{Some("PRODUCT_REFERENCE_MISMATCH")}
   else if reference.ownership=="PLATFORM"&&platform_error.is_some(){platform_error}
   else if raw.is_none(){Some("PRODUCT_NOT_FOUND")}else{None};
  if let Some(code)=code{summary["error"]=json!(code);}else{
   let fields=decode(raw.as_deref().unwrap())?;
   if fields[0]!=reference.product_id||fields[1]!=reference.ownership||fields[2]!=json!(reference.owner_user_id){summary["error"]=json!("PRODUCT_REFERENCE_MISMATCH");}
   else if reference.ownership=="PLATFORM"&&fields[3]!="PUBLISHED"{summary["error"]=json!("PRODUCT_STOPPED");}
   else if !fields[4].is_string()||!fields[5].is_string(){summary["error"]=json!("PRODUCT_RECORD_INVALID");}
   else{summary["name"]=fields[4].clone();summary["model"]=fields[5].clone();}
  }result.push(summary);
 }Ok(json!(result))
}
fn decimal(value:&Value,signed:bool)->bool{
 if value.is_null(){return true;}let Some(text)=value.as_str().filter(|s|s.len()<=80)else{return false;};if text.parse::<f64>().ok().is_none_or(|n|!n.is_finite()||(!signed&&n<0.0)){return false;}
 let lower=text.to_ascii_lowercase();let mut parts=lower.split('e');let base=parts.next().unwrap();let exponent=match parts.next(){Some(e)=>match e.parse::<i32>(){Ok(e)if (-1000..=1000).contains(&e)=>e,_=>return false},None=>0};if parts.next().is_some(){return false;}
 let unsigned=base.strip_prefix('-').unwrap_or(base);let mut components=unsigned.split('.');let whole=components.next().unwrap();let fraction=components.next().unwrap_or("");if components.next().is_some()||whole.is_empty()||!whole.bytes().all(|b|b.is_ascii_digit())||!fraction.bytes().all(|b|b.is_ascii_digit())||(unsigned.contains('.')&&fraction.is_empty()){return false;}
 let digits=format!("{whole}{fraction}");let significant=digits.trim_start_matches('0');if significant.is_empty(){return true;}let fractional=fraction.len() as i32-exponent;let trailing=significant.len()-significant.trim_end_matches('0').len();let places=(fractional-trailing as i32).max(0);let total=(significant.len() as i32-fractional).max(0)+places;places<=12&&total<=30
}
fn known_fields(value:&Value,allowed:&str)->Result<(),String>{let object=value.as_object().ok_or("PRODUCT_FIELD_INVALID")?;if object.keys().any(|key|!allowed.split_whitespace().any(|k|k==key)){return Err("PRODUCT_FIELD_INVALID".into());}Ok(())}
fn voltage_key(value:&Value)->Option<String>{
 if !decimal(value,false){return None;}let text=value.as_str()?;
 if text.parse::<f64>().ok().is_none_or(|v|v<=0.0){return None;}
 let lower=text.to_ascii_lowercase();let mut parts=lower.split('e');let base=parts.next()?;
 let exponent=parts.next().map_or(Some(0),|v|v.parse::<i32>().ok())?;
 let places=base.split('.').nth(1).map_or(0,|v|v.len()) as i32;
 let raw=base.replace('.',"");let significant=raw.trim_start_matches('0');let digits=significant.trim_end_matches('0');
 Some(format!("{digits}e{}",exponent-places+(significant.len()-digits.len()) as i32))
}
fn validate_voltage_facts(parameters:&Value)->Result<(),String>{
 let options=match parameters.get("voltageAcOptionsV"){None=>Vec::new(),Some(v)=>v.as_array().filter(|a|a.len()<=50).ok_or("PRODUCT_PARAMETER_INVALID")?.clone()};
 let mut keys=std::collections::HashSet::new();for v in &options{if !keys.insert(voltage_key(v).ok_or("PRODUCT_PARAMETER_INVALID")?){return Err("PRODUCT_PARAMETER_INVALID".into());}}
 let scalar=&parameters["voltageAcV"];
 if !options.is_empty()&&!scalar.is_null()&&voltage_key(scalar).is_none_or(|k|!keys.contains(&k)){return Err("PRODUCT_PARAMETER_INVALID".into());}
 let default=&parameters["voltageAcDefaultV"];
 if !default.is_null(){let key=voltage_key(default).ok_or("PRODUCT_PARAMETER_INVALID")?;
  if if options.is_empty(){voltage_key(scalar)!=Some(key)}else{!keys.contains(&key)}{return Err("PRODUCT_PARAMETER_INVALID".into());}}
 Ok(())
}
const ROLES:[&str;10]=["PV_MODULE","PV_INVERTER","PV_INVERTER_1500_800","PV_INVERTER_1600_1000","WIND","STORAGE","CHARGING","DIESEL","TRANSFORMER","MATERIAL"];
fn identity(v:&Value,max:usize)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=max)}
fn valid_ids(v:&Value)->bool{v.as_array().is_some_and(|rows|rows.len()<=200&&rows.iter().all(|id|identity(id,160))&&rows.iter().map(Value::to_string).collect::<std::collections::HashSet<_>>().len()==rows.len())}
pub(crate) fn validate_scene(record:&Value)->Result<(),String>{
 known_fields(record,"sceneId revision status ruleVersion association")?;let a=&record["association"];known_fields(a,"sceneId name modelCode primaryClass order sourceVersion sourceSha256 pluginReleaseId roles manualOnlyProductIds conditions")?;
 if !identity(&record["sceneId"],160)||record["revision"].as_i64().is_none_or(|n|n<1)||record["status"]!="PUBLISHED"||!identity(&record["ruleVersion"],160)||a["sceneId"]!=record["sceneId"]||!identity(&a["name"],500)||!a["modelCode"].as_str().is_some_and(|s|["PV","WIND","STORAGE","CHARGING","DIESEL"].contains(&s))||!a["primaryClass"].is_null()&&!a["primaryClass"].as_str().is_some_and(|s|["户用","工商业","集中式"].contains(&s))||!a["order"].is_null()&&a["order"].as_i64().is_none_or(|n|!(1..=10000).contains(&n))||!identity(&a["sourceVersion"],100)||a["sourceSha256"].as_str().is_none_or(|s|s.len()!=64||!s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')))||!a["pluginReleaseId"].is_null()||!valid_ids(&a["manualOnlyProductIds"])||a["conditions"].as_str().is_none_or(|s|s.chars().count()>10000){return Err("PRODUCT_SCENE_INVALID".into());}
 known_fields(&a["roles"],&ROLES.join(" "))?;for ids in a["roles"].as_object().unwrap().values(){if !valid_ids(ids)||ids.as_array().unwrap().iter().any(|id|a["manualOnlyProductIds"].as_array().unwrap().contains(id)){return Err("PRODUCT_SCENE_INVALID".into());}}Ok(())
}
pub(crate) fn validate_project_products(value:&Value)->Result<(),String>{
 known_fields(value,"scenes products")?;let scenes=value["scenes"].as_array().filter(|a|a.len()<=5).ok_or("PROJECT_PRODUCT_SELECTION_INVALID")?;let rows=value["products"].as_array().filter(|a|a.len()<=ROLES.len()).ok_or("PROJECT_PRODUCT_SELECTION_INVALID")?;let mut models=std::collections::HashSet::new();for scene in scenes{validate_scene(scene)?;if !models.insert(scene["association"]["modelCode"].to_string()){return Err("PROJECT_PRODUCT_SELECTION_INVALID".into());}}
 let mut roles=std::collections::HashSet::new();for row in rows{known_fields(row,"role selectedBy product")?;let role=row["role"].as_str().filter(|r|ROLES.contains(r)).ok_or("PROJECT_PRODUCT_SELECTION_INVALID")?;if !roles.insert(role)||row["selectedBy"]!="USER"{return Err("PROJECT_PRODUCT_SELECTION_INVALID".into());}let p=&row["product"];known_fields(p,"productId revision ownership ownerUserId configurationVersion priceVersion draft origin")?;if !identity(&p["productId"],160)||p["revision"].as_i64().is_none_or(|n|n<1)||!identity(&p["configurationVersion"],160)||!identity(&p["priceVersion"],160)||!p["ownership"].as_str().is_some_and(|s|["PLATFORM","PERSONAL"].contains(&s))||p["ownership"]=="PLATFORM"&&!p["ownerUserId"].is_null()||!p["ownerUserId"].is_null()&&p["ownerUserId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||p["draft"]["category"]!=if role.starts_with("PV_INVERTER"){"PV_INVERTER"}else{role}{return Err("PROJECT_PRODUCT_SELECTION_INVALID".into());}validate_draft(&p["draft"])?;if !p["origin"].is_null(){known_fields(&p["origin"],"productId configurationVersion priceVersion")?;if ["productId","configurationVersion","priceVersion"].iter().any(|key|!identity(&p["origin"][key],160)){return Err("PROJECT_PRODUCT_SELECTION_INVALID".into());}}}Ok(())
}
fn validate_facts(draft:&Value,category:&str)->Result<(),String>{
 let fields=match category{
 "PV_MODULE"=>"ratedPowerWp businessPowerWp vocV iscA vmpV impA efficiencyPercent gammaPmaxPercentPerC betaVocPercentPerC alphaIscPercentPerC nmotC maximumSystemVoltageV bifacialityPercent faceType encapsulation",
 "PV_INVERTER"=>"businessPowerKw ratedPowerKw ratedPowerConditions maximumActivePowerKw maximumApparentPowerKva role phase voltageAcV voltageAcOptionsV voltageAcDefaultV maximumVoltageDcV mpptMinimumV mpptMaximumV mpptCount inputCountPerMppt maximumInputStringCount maximumCurrentPerMpptA shortCircuitCurrentPerMpptA batteryMinimumV batteryMaximumV batteryChargePowerKw batteryDischargePowerKw backupRatedPowerKw maximumEfficiencyPercent bmsProtocols",
 "WIND"=>"ratedPowerKw rotorDiameterM hubHeightM cutInSpeedMps ratedSpeedMps cutOutSpeedMps voltageOutputV powerCurveReference",
 "STORAGE"=>"simulationCycleLifeCount cyclesPerOnePercentSohLoss businessEnergyKwh ratedEnergyKwh ratedChargePowerKw ratedDischargePowerKw ratedOutputPowerKw continuousChargePowerKw continuousDischargePowerKw pcsRatedPowerKw usableEnergyKwh socMinimumPercent socMaximumPercent dodPercent chargeEfficiencyPercent dischargeEfficiencyPercent includesPcs minimumVoltageV maximumVoltageV form bmsProtocols",
 "CHARGING"=>"technology ratedInputPowerKw ratedOutputPowerKw hostPowerKw perGunPowerKw connectorCount inputPhase inputVoltageV outputMinimumV outputMaximumV maximumOutputCurrentA ratedEfficiencyPercent standbyPowerW powerAllocation",
 "DIESEL"=>"businessPowerKw continuousPowerKw primePowerKw standbyPowerKw ratedApparentPowerKva frequencyHz outputVoltageV powerFactor ratedFuelLitersPerHour displacementLiters cylinderCount ratedSpeedRpm",
 "TRANSFORMER"=>"ratedCapacityKva role highVoltageKv lowVoltageKv noLoadLossKw loadLossKw noLoadCurrentPercent shortCircuitImpedancePercent connectionGroup",
 "MATERIAL"=>"specification material ratedVoltageText nominalSectionText soilCurrentA airCurrentA resistanceOhmPerKm reactanceOhmPerKm outerDiameterMm",_=>return Err("PRODUCT_CATEGORY_INVALID".into())};
 known_fields(&draft["parameters"],&format!("kind {fields}"))?;
 if category=="PV_INVERTER"{validate_voltage_facts(&draft["parameters"])?;}
 for(key,value)in draft["parameters"].as_object().unwrap(){if key=="kind"||value.is_null(){continue;}let valid=match key.as_str(){
 "maximumInputStringCount"|"simulationCycleLifeCount"|"cyclesPerOnePercentSohLoss"|"mpptCount"|"inputCountPerMppt"|"connectorCount"|"cylinderCount"=>value.as_i64().is_some_and(|n|(0..=10000).contains(&n)),
 "voltageAcOptionsV"=>value.as_array().is_some_and(|a|a.len()<=50&&a.iter().all(|v|voltage_key(v).is_some())),"voltageAcDefaultV"=>voltage_key(value).is_some(),
 "includesPcs"=>value.is_boolean(),"bmsProtocols"=>value.as_array().is_some_and(|a|a.len()<=50&&a.iter().all(Value::is_string)),
 "ratedPowerConditions"=>value.as_array().is_some_and(|a|a.len()<=50&&a.iter().all(|v|known_fields(v,"powerKw condition").is_ok()&&!v["powerKw"].is_null()&&decimal(&v["powerKw"],false)&&v["condition"].as_str().is_some_and(|s|!s.is_empty()&&s.chars().count()<=500))),
 "role"=>value.as_str().is_some_and(|s|if category=="PV_INVERTER"{["GRID","HYBRID","OFFGRID"].contains(&s)}else{["STEP_UP","STEP_DOWN"].contains(&s)}),"phase"|"inputPhase"=>value.as_str().is_some_and(|s|["SINGLE","THREE"].contains(&s)),"technology"=>value.as_str().is_some_and(|s|["AC","DC"].contains(&s)),
 "faceType"|"encapsulation"|"powerCurveReference"|"form"|"powerAllocation"|"connectionGroup"|"specification"|"material"|"ratedVoltageText"|"nominalSectionText"=>value.as_str().is_some_and(|s|s.chars().count()<=if category=="MATERIAL"||key=="powerAllocation"{1000}else{300}),
 _=>decimal(value,["gammaPmaxPercentPerC","betaVocPercentPerC","alphaIscPercentPerC","nmotC"].contains(&key.as_str()))};if !valid{return Err("PRODUCT_PARAMETER_INVALID".into());}}
 for(section,allowed)in [("dimensions","lengthMm widthMm heightMm depthMm text"),("weight","kg kgPerMeter text")]{known_fields(&draft[section],allowed)?;for(key,value)in draft[section].as_object().unwrap(){if key=="text"{if value.as_str().is_none_or(|s|s.chars().count()>1000){return Err("PRODUCT_FIELD_INVALID".into());}}else if !decimal(value,false){return Err("PRODUCT_FIELD_INVALID".into());}}}
 known_fields(&draft["price"],"currency unitPrice totalPrice basisQuantity basisUnit condition taxNote scopeNote quoteDate")?;if draft["price"]["currency"].as_str().is_none_or(|s|s.len()!=3||!s.bytes().all(|b|b.is_ascii_uppercase())){return Err("PRODUCT_PRICE_INVALID".into());}
 for(key,max)in [("basisUnit",32),("condition",500),("taxNote",2000),("scopeNote",4000),("quoteDate",40)]{let v=&draft["price"][key];if !v.is_null()&&v.as_str().is_none_or(|s|s.chars().count()>max){return Err("PRODUCT_PRICE_INVALID".into());}}Ok(())
}
pub fn validate_draft(draft:&Value)->Result<(),String>{
 let object=draft.as_object().ok_or("PRODUCT_DRAFT_INVALID")?;
 let name=draft["name"].as_str().ok_or("PRODUCT_NAME_REQUIRED")?;
 let category=draft["category"].as_str().ok_or("PRODUCT_CATEGORY_INVALID")?;
 if name.trim().is_empty()||name.chars().count()>500||!CATEGORIES.contains(&category)||draft["parameters"]["kind"]!=category||!draft["parameters"].is_object()||!draft["price"].is_object()||!draft["dimensions"].is_object()||!draft["weight"].is_object()||object.keys().any(|k|! ["name","category","subcategory","brand","model","description","dimensions","weight","parameters","price"].contains(&k.as_str())){return Err("PRODUCT_DRAFT_INVALID".into());}
 for (key,max) in [("subcategory",100),("brand",300),("model",300),("description",4000)] {if draft[key].as_str().is_none_or(|s|s.chars().count()>max){return Err("PRODUCT_DRAFT_INVALID".into());}}
 // Amounts stay lexical decimals. Parsing is validation only, never conversion/storage.
 for key in ["unitPrice","totalPrice","basisQuantity"]{if !decimal(&draft["price"][key],false){return Err("PRODUCT_PRICE_INVALID".into());}}
 validate_facts(draft,category)?;
 if serde_json::to_vec(draft).map_err(error)?.len()>262144{return Err("PRODUCT_DRAFT_TOO_LARGE".into());}Ok(())
}
pub fn head(db:&Connection)->Result<Value,String>{db.query_row("SELECT product_revision,scene_revision FROM product_catalog_head WHERE singleton=1",[],|r|Ok(json!({"productRevision":r.get::<_,i64>(0)?,"sceneRevision":r.get::<_,i64>(1)?}))).map_err(error)}
pub fn scenes(db:&Connection)->Result<Vec<Value>,String>{let mut stmt=db.prepare("SELECT record_json FROM platform_product_scene ORDER BY scene_id").map_err(error)?;stmt.query_map([],|r|r.get::<_,String>(0)).map_err(error)?.map(|r|decode(&r.map_err(error)?)).collect()}
pub fn apply_platform(db:&mut Connection,expected:i64,revision:i64,items:&[Value],scene_revision:i64,scenes:&[Value])->Result<(),String>{
 let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(error)?;apply_platform_in_transaction(&tx,expected,revision,items,scene_revision,scenes)?;tx.commit().map_err(error)
}
pub(crate) fn installed(db:&Connection)->Result<bool,String>{db.query_row("SELECT installed FROM product_catalog_head WHERE singleton=1",[],|r|r.get(0)).map_err(error)}
pub(crate) fn apply_platform_in_transaction(tx:&Connection,expected:i64,revision:i64,items:&[Value],scene_revision:i64,scenes:&[Value])->Result<(),String>{
 if expected<0||revision<expected||items.len()>10000||scenes.len()>1000{return Err("PRODUCT_UPDATE_INVALID".into());}
 let local=head(tx)?;
 if local["productRevision"]!=expected||scene_revision<local["sceneRevision"].as_i64().ok_or("PRODUCT_UPDATE_INVALID")?{return Err("PRODUCT_UPDATE_CONFLICT".into());}
 let mut seen=std::collections::HashSet::new();
 for item in items {let id=item["productId"].as_str().filter(|s|!s.trim().is_empty()&&s.len()<=160).ok_or("PRODUCT_UPDATE_INVALID")?;if !seen.insert(id){return Err("PRODUCT_UPDATE_INVALID".into());}
  match item["action"].as_str(){Some("DELETE")=>{tx.execute("DELETE FROM platform_product_current WHERE product_id=?1",[id]).map_err(error)?;},Some("UPSERT")=>{let r=&item["current"];if r["productId"]!=id||r["status"]!="PUBLISHED"||r["ownership"]!="PLATFORM"||!r["ownerUserId"].is_null()||r["revision"].as_i64().is_none_or(|n|n<1)||["configurationVersion","priceVersion"].iter().any(|k|r[k].as_str().is_none_or(str::is_empty)){return Err("PRODUCT_UPDATE_INVALID".into());}validate_draft(&r["draft"])?;let d=&r["draft"];tx.execute("INSERT INTO platform_product_current VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(product_id) DO UPDATE SET category=excluded.category,subcategory=excluded.subcategory,brand=excluded.brand,name=excluded.name,model=excluded.model,record_json=excluded.record_json",params![id,d["category"].as_str(),d["subcategory"].as_str(),d["brand"].as_str(),d["name"].as_str(),d["model"].as_str(),r.to_string()]).map_err(error)?;},_=>return Err("PRODUCT_UPDATE_INVALID".into())}
 }
 let mut seen_scenes=std::collections::HashSet::new();
 for item in scenes{let id=item["sceneId"].as_str().filter(|s|!s.is_empty()&&s.len()<=160).ok_or("PRODUCT_SCENE_INVALID")?;if !seen_scenes.insert(id){return Err("PRODUCT_SCENE_INVALID".into());}let r=&item["current"];if r.is_null(){tx.execute("DELETE FROM platform_product_scene WHERE scene_id=?1",[id]).map_err(error)?;}else{validate_scene(r)?;if r["sceneId"]!=id{return Err("PRODUCT_SCENE_INVALID".into());}tx.execute("INSERT INTO platform_product_scene VALUES(?1,?2) ON CONFLICT(scene_id) DO UPDATE SET record_json=excluded.record_json",params![id,r.to_string()]).map_err(error)?;}}
 tx.execute("UPDATE product_catalog_head SET product_revision=?1,scene_revision=?2,installed=1 WHERE singleton=1",params![revision,scene_revision]).map_err(error)?;Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Query {pub source:String,pub category:Option<String>,pub subcategory:Option<String>,pub brand:Option<String>,pub search:Option<String>,pub limit:Option<i64>,pub offset:Option<i64>}
pub fn list(db:&Connection,source:&str,owner:&str,category:Option<&str>,search:&str,limit:i64,offset:i64)->Result<Value,String>{list_filtered(db,owner,&Query{source:source.into(),category:category.map(str::to_owned),subcategory:None,brand:None,search:Some(search.into()),limit:Some(limit),offset:Some(offset)})}
pub fn list_filtered(db:&Connection,owner:&str,q:&Query)->Result<Value,String>{
 owner_valid(owner)?;let limit=q.limit.unwrap_or(50);let offset=q.offset.unwrap_or(0);let search=q.search.as_deref().unwrap_or("");if !(1..=200).contains(&limit)||offset<0||search.len()>500||q.category.as_deref().is_some_and(|c|!CATEGORIES.contains(&c)){return Err("PRODUCT_QUERY_INVALID".into());}
 let (table,partition)=match q.source.as_str(){"PLATFORM"=>("platform_product_current","1=1"),"PERSONAL"=>("personal_product","owner_key=?1 AND deleted=0"),_=>return Err("PRODUCT_QUERY_INVALID".into())};
 let condition=format!("{partition} AND (?2 IS NULL OR category=?2) AND (?3 IS NULL OR subcategory=?3) AND (?4 IS NULL OR brand=?4) AND (?5='' OR instr(lower(name||' '||model||' '||brand),lower(?5))>0)");
 let total:i64=db.query_row(&format!("SELECT count(*) FROM {table} WHERE {condition}"),params![owner,q.category,q.subcategory,q.brand,search],|r|r.get(0)).map_err(error)?;
 let mut stmt=db.prepare(&format!("SELECT record_json{} FROM {table} WHERE {condition} ORDER BY name,product_id LIMIT ?6 OFFSET ?7",if q.source=="PERSONAL"{",pending,conflict_json,remote_revision"}else{""})).map_err(error)?;
 let rows=stmt.query_map(params![owner,q.category,q.subcategory,q.brand,search,limit,offset],|r|Ok((r.get::<_,String>(0)?,if q.source=="PERSONAL"{Some((r.get::<_,bool>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<i64>>(3)?))}else{None}))).map_err(error)?;
 let mut items=vec![];for row in rows{let(raw,private)=row.map_err(error)?;let mut value=decode(&raw)?;if let Some((pending,conflict,revision))=private{value["pending"]=json!(pending);value["conflict"]=json!(conflict.is_some());value["remoteRevision"]=json!(revision);}items.push(value);}Ok(json!({"items":items,"total":total}))
}
pub fn read(db:&Connection,source:&str,owner:&str,id:&str)->Result<Value,String>{owner_valid(owner)?;let raw:Option<String>=match source{"PLATFORM"=>db.query_row("SELECT record_json FROM platform_product_current WHERE product_id=?1",[id],|r|r.get(0)).optional().map_err(error)?,"PERSONAL"=>db.query_row("SELECT record_json FROM personal_product WHERE owner_key=?1 AND product_id=?2 AND deleted=0",params![owner,id],|r|r.get(0)).optional().map_err(error)?,_=>return Err("PRODUCT_QUERY_INVALID".into())};decode(&raw.ok_or("PRODUCT_NOT_FOUND")?)}
pub fn save(db:&mut Connection,owner:&str,id:Option<&str>,expected:Option<i64>,draft:&Value,origin:Option<&Value>)->Result<Value,String>{
 owner_valid(owner)?;validate_draft(draft)?;if let Some(origin)=origin{if !origin.is_object()||["productId","configurationVersion","priceVersion"].iter().any(|key|origin[key].as_str().is_none_or(str::is_empty))||origin.as_object().unwrap().keys().any(|k|!["productId","configurationVersion","priceVersion"].contains(&k.as_str())){return Err("PRODUCT_ORIGIN_INVALID".into());}}
 if id.is_some_and(|id|uuid::Uuid::parse_str(id).is_err())||id.is_none()!=expected.is_none(){return Err("PRODUCT_REVISION_CONFLICT".into());}let identity=id.map(str::to_owned).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
 let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(error)?;
 let previous:Option<(i64,Option<String>,bool)>=tx.query_row("SELECT local_revision,record_json,deleted FROM personal_product WHERE owner_key=?1 AND product_id=?2",params![owner,identity],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(error)?;
 if previous.as_ref().map(|p|p.0)!=expected||previous.as_ref().is_some_and(|p|p.2){return Err("PRODUCT_REVISION_CONFLICT".into());}let old=previous.as_ref().and_then(|p|p.1.as_deref()).map(decode).transpose()?;
 let mut technical=draft.clone();technical.as_object_mut().unwrap().remove("price");let old_technical=old.as_ref().map(|r|{let mut d=r["draft"].clone();d.as_object_mut().unwrap().remove("price");d});
 let config=if old_technical.as_ref()==Some(&technical){old.as_ref().unwrap()["configurationVersion"].clone()}else{json!(uuid::Uuid::new_v4().to_string())};let price=if old.as_ref().is_some_and(|r|r["draft"]["price"]==draft["price"]){old.as_ref().unwrap()["priceVersion"].clone()}else{json!(uuid::Uuid::new_v4().to_string())};
 let value=json!({"productId":identity,"revision":expected.unwrap_or(0)+1,"ownership":"PERSONAL","ownerUserId":if owner=="LOCAL"{Value::Null}else{json!(owner)},"configurationVersion":config,"priceVersion":price,"draft":draft,"origin":origin.cloned().or_else(||old.as_ref().and_then(|r|r.get("origin").cloned()))});
 tx.execute("INSERT INTO personal_product(owner_key,product_id,local_revision,category,subcategory,brand,name,model,record_json,pending) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10) ON CONFLICT(owner_key,product_id) DO UPDATE SET local_revision=excluded.local_revision,category=excluded.category,subcategory=excluded.subcategory,brand=excluded.brand,name=excluded.name,model=excluded.model,record_json=excluded.record_json,pending=excluded.pending",params![owner,identity,expected.unwrap_or(0)+1,draft["category"].as_str(),draft["subcategory"].as_str(),draft["brand"].as_str(),draft["name"].as_str(),draft["model"].as_str(),value.to_string(),owner!="LOCAL"]).map_err(error)?;tx.commit().map_err(error)?;Ok(value)
}
pub fn delete(db:&mut Connection,owner:&str,id:&str,expected:i64)->Result<(),String>{owner_valid(owner)?;let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(error)?;let changed=if owner=="LOCAL"{tx.execute("DELETE FROM personal_product WHERE owner_key=?1 AND product_id=?2 AND local_revision=?3 AND deleted=0",params![owner,id,expected])}else{tx.execute("UPDATE personal_product SET local_revision=local_revision+1,record_json=NULL,deleted=1,pending=1 WHERE owner_key=?1 AND product_id=?2 AND local_revision=?3 AND deleted=0",params![owner,id,expected])}.map_err(error)?;if changed!=1{return Err("PRODUCT_REVISION_CONFLICT".into());}tx.commit().map_err(error)}
pub fn unbound(db:&Connection,owner:&str)->Result<Value,String>{owner_valid(owner)?;let mut stmt=db.prepare("SELECT record_json FROM personal_product l WHERE l.owner_key='LOCAL' AND l.deleted=0 AND (?1='LOCAL' OR NOT EXISTS(SELECT 1 FROM personal_product a WHERE a.owner_key=?1 AND a.product_id=l.product_id)) ORDER BY l.name,l.product_id LIMIT 200").map_err(error)?;let items=stmt.query_map([owner],|r|r.get::<_,String>(0)).map_err(error)?.map(|row|decode(&row.map_err(error)?)).collect::<Result<Vec<_>,_>>()?;Ok(json!({"total":items.len(),"items":items}))}
pub fn join(db:&mut Connection,owner:&str,id:&str,expected:i64)->Result<Value,String>{
 owner_valid(owner)?;if owner=="LOCAL"{return Err("ACCOUNT_SESSION_REQUIRED".into());}let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(error)?;let local=read(&tx,"PERSONAL","LOCAL",id)?;if local["revision"]!=expected{return Err("PRODUCT_REVISION_CONFLICT".into());}
 let existing:Option<(bool,Option<String>)>=tx.query_row("SELECT deleted,record_json FROM personal_product WHERE owner_key=?1 AND product_id=?2",params![owner,id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(error)?;
 if let Some((deleted,raw))=existing{if deleted{return Err("PRODUCT_ALREADY_JOINED".into());}return decode(&raw.ok_or("PRODUCT_RECORD_INVALID")?);}
 // Identity is stable per (owner, source LOCAL UUID). The LOCAL original remains.
 let mut joined=local.clone();joined["ownerUserId"]=json!(owner);joined["revision"]=json!(1);let d=&joined["draft"];
 tx.execute("INSERT INTO personal_product(owner_key,product_id,local_revision,category,subcategory,brand,name,model,record_json,pending) VALUES(?1,?2,1,?3,?4,?5,?6,?7,?8,1)",params![owner,id,d["category"].as_str(),d["subcategory"].as_str(),d["brand"].as_str(),d["name"].as_str(),d["model"].as_str(),joined.to_string()]).map_err(error)?;tx.commit().map_err(error)?;Ok(joined)
}

#[cfg(test)]
mod tests {
 use super::*;
 #[test]fn product_completion_install_reopen_is_atomic_and_personal_values_stay_exact(){
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("completion.sqlite3");
  let mut storage=platform("TEST-storage");storage["draft"]["category"]=json!("STORAGE");
  storage["draft"]["parameters"]=json!({"kind":"STORAGE","simulationCycleLifeCount":6000,"cyclesPerOnePercentSohLoss":255});
  let mut inverter=platform("TEST-inverter");inverter["draft"]["category"]=json!("PV_INVERTER");
  inverter["draft"]["parameters"]=json!({"kind":"PV_INVERTER","mpptCount":6,"inputCountPerMppt":null,"maximumInputStringCount":28});
  let saved;
  {let mut db=crate::working_draft::open_database(&path).unwrap();
   saved=save(&mut db,"LOCAL",None,None,&draft(),None).unwrap();
   apply_platform(&mut db,0,1,&[json!({"productId":"TEST-storage","action":"UPSERT","current":storage}),json!({"productId":"TEST-inverter","action":"UPSERT","current":inverter})],0,&[]).unwrap();
   for(category,field)in[("STORAGE","simulationCycleLifeCount"),("STORAGE","cyclesPerOnePercentSohLoss"),("PV_INVERTER","maximumInputStringCount")]{
    for value in[json!(null),json!(0)]{let mut d=storage["draft"].clone();d["category"]=json!(category);d["parameters"]=json!({"kind":category,(field):value});assert!(validate_draft(&d).is_ok());}
    for value in[json!(true),json!("255"),json!(1.5),json!(-1),json!(10001)]{let mut d=storage["draft"].clone();d["category"]=json!(category);d["parameters"]=json!({"kind":category,(field):value});assert!(validate_draft(&d).is_err());}
   }
   let mut next=storage.clone();next["productId"]=json!("TEST-next");
   let mut bad=inverter.clone();bad["draft"]["parameters"]["maximumInputStringCount"]=json!("28");
   assert!(apply_platform(&mut db,1,2,&[json!({"productId":"TEST-next","action":"UPSERT","current":next}),json!({"productId":"TEST-inverter","action":"UPSERT","current":bad})],0,&[]).is_err());
   assert_eq!(head(&db).unwrap()["productRevision"],1);assert!(read(&db,"PLATFORM","LOCAL","TEST-next").is_err());
  }
  let db=crate::working_draft::open_database(&path).unwrap();
  assert_eq!(read(&db,"PLATFORM","LOCAL","TEST-storage").unwrap()["draft"]["parameters"]["simulationCycleLifeCount"],6000);
  let p=read(&db,"PLATFORM","LOCAL","TEST-inverter").unwrap();assert_eq!(p["draft"]["parameters"]["maximumInputStringCount"],28);assert!(p["draft"]["parameters"]["inputCountPerMppt"].is_null());
  assert_eq!(read(&db,"PERSONAL","LOCAL",saved["productId"].as_str().unwrap()).unwrap(),saved);
 }
 #[test]fn product_pv_voltage_install_reopen_and_invalid_batch_are_atomic(){
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("pv-voltage.sqlite3");
  let mut record=platform("TEST-inverter");record["draft"]["category"]=json!("PV_INVERTER");
  record["draft"]["parameters"]=json!({"kind":"PV_INVERTER","voltageAcV":null,"voltageAcOptionsV":["400","480"],"voltageAcDefaultV":"480"});
  {let mut connection=crate::working_draft::open_database(&path).unwrap();
   let local=save(&mut connection,"LOCAL",None,None,&draft(),None).unwrap();
   apply_platform(&mut connection,0,1,&[json!({"productId":"TEST-inverter","action":"UPSERT","current":record})],0,&[]).unwrap();
   let mut next=record.clone();next["productId"]=json!("TEST-next");next["configurationVersion"]=json!("config-2");
   let mut bad=record.clone();bad["productId"]=json!("TEST-bad");bad["draft"]["parameters"]["voltageAcOptionsV"]=json!(["400","400.0"]);
   assert!(apply_platform(&mut connection,1,2,&[json!({"productId":"TEST-next","action":"UPSERT","current":next}),json!({"productId":"TEST-bad","action":"UPSERT","current":bad})],0,&[]).is_err());
   assert_eq!(head(&connection).unwrap()["productRevision"],1);
   assert!(read(&connection,"PLATFORM","LOCAL","TEST-next").is_err());
   assert_eq!(read(&connection,"PERSONAL","LOCAL",local["productId"].as_str().unwrap()).unwrap()["draft"],draft());
  }
  let connection=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(read(&connection,"PLATFORM","LOCAL","TEST-inverter").unwrap(),record);
  for changes in [json!({"voltageAcOptionsV":["0","480"]}),json!({"voltageAcOptionsV":[400,"480"]}),json!({"voltageAcDefaultV":"440"}),json!({"voltageAcV":"230"}),json!({"voltageAcOptionsV":null})]{
   let mut invalid=record["draft"].clone();for(k,v)in changes.as_object().unwrap(){invalid["parameters"][k]=v.clone();}assert!(validate_draft(&invalid).is_err());
  }
  let mut single=record["draft"].clone();single["parameters"]=json!({"kind":"PV_INVERTER","voltageAcV":"400"});validate_draft(&single).unwrap();
 }
 fn db()->Connection {let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}
 fn draft()->Value{json!({"name":"储能柜","category":"STORAGE","subcategory":"柜","brand":"测试","model":"C261","description":"","dimensions":{},"weight":{},"parameters":{"kind":"STORAGE","ratedEnergyKwh":"261","pcsRatedPowerKw":"0"},"price":{"currency":"CNY","unitPrice":"0.650000000001","totalPrice":null,"basisQuantity":"261000","basisUnit":"Wh","taxNote":"","scopeNote":""}})}
 fn platform(id:&str)->Value{json!({"productId":id,"revision":1,"status":"PUBLISHED","configurationVersion":"config-1","priceVersion":"price-1","ownership":"PLATFORM","ownerUserId":null,"draft":draft()})}
 #[test]fn product_summary_batch_preserves_identity_errors_and_owner_partition(){
  let mut db=db();let owner="00000000-0000-4000-8000-000000000001";let other="00000000-0000-4000-8000-000000000002";
  let personal=save(&mut db,owner,None,None,&draft(),None).unwrap();let id=personal["productId"].as_str().unwrap();
  apply_platform(&mut db,0,1,&[json!({"productId":id,"action":"UPSERT","current":platform(id)})],0,&[]).unwrap();
  let refs=json!([{"productId":id,"ownership":"PLATFORM","ownerUserId":null},{"productId":id,"ownership":"PERSONAL","ownerUserId":owner},{"productId":id,"ownership":"PERSONAL","ownerUserId":other},{"productId":"missing","ownership":"PLATFORM","ownerUserId":null},{"productId":id,"ownership":"PLATFORM","ownerUserId":null}]);
  let summaries=read_summaries(&db,owner,serde_json::from_value(refs).unwrap(),None).unwrap();
  assert_eq!(summaries.as_array().unwrap().len(),4);assert_eq!(summaries[0]["name"],draft()["name"]);assert_eq!(summaries[1]["name"],draft()["name"]);
  assert_eq!(summaries[2]["error"],"PRODUCT_REFERENCE_MISMATCH");assert!(summaries[2].get("name").is_none());assert_eq!(summaries[3]["error"],"PRODUCT_NOT_FOUND");
  let denied=read_summaries(&db,owner,serde_json::from_value(json!([summaries[0]["reference"],summaries[1]["reference"]])).unwrap(),Some("CATALOG_SESSION_REQUIRED")).unwrap();
  assert_eq!(denied[0]["error"],"CATALOG_SESSION_REQUIRED");assert_eq!(denied[1]["name"],draft()["name"]);
  assert!(read_summaries(&db,owner,serde_json::from_value(json!(vec![summaries[0]["reference"].clone();151])).unwrap(),None).is_err());
  assert!(serde_json::from_value::<SummaryReference>(json!({"productId":id,"ownership":"PLATFORM","ownerUserId":null,"token":"invalid"})).is_err());
 }
 #[test]fn product_storage_rated_power_roundtrips_without_changing_old_saved_values(){
  let mut db=db();let old=draft();let local=save(&mut db,"LOCAL",None,None,&old,None).unwrap();
  let mut updated=platform("TEST-storage");updated["draft"]["parameters"]["ratedChargePowerKw"]=json!("70.000000000001");updated["draft"]["parameters"]["ratedDischargePowerKw"]=Value::Null;updated["draft"]["parameters"]["ratedOutputPowerKw"]=json!("0");
  apply_platform(&mut db,0,1,&[json!({"productId":"TEST-storage","action":"UPSERT","current":updated})],0,&[]).unwrap();
  assert_eq!(read(&db,"PLATFORM","LOCAL","TEST-storage").unwrap()["draft"],updated["draft"]);
  assert_eq!(read(&db,"PERSONAL","LOCAL",local["productId"].as_str().unwrap()).unwrap()["draft"],old);
  assert!(!old["parameters"].as_object().unwrap().contains_key("ratedChargePowerKw"));
  for field in ["ratedChargePowerKw","ratedDischargePowerKw","ratedOutputPowerKw"] {for invalid in [json!(true),json!("-1"),json!("NaN"),json!("0.0000000000001")] {let mut bad=updated["draft"].clone();bad["parameters"][field]=invalid;assert!(validate_draft(&bad).is_err());}}
 }
 #[test]fn product_join_is_idempotent_per_owner_and_keeps_local_original(){let mut db=db();let owner="00000000-0000-0000-0000-000000000001";let other="00000000-0000-0000-0000-000000000002";let local=save(&mut db,"LOCAL",None,None,&draft(),None).unwrap();let id=local["productId"].as_str().unwrap();let first=join(&mut db,owner,id,1).unwrap();let second=join(&mut db,owner,id,1).unwrap();assert_eq!(first,second);assert_eq!(list(&db,"PERSONAL",owner,None,"",200,0).unwrap()["total"],1);assert_eq!(unbound(&db,owner).unwrap()["total"],0);assert_eq!(unbound(&db,other).unwrap()["total"],1);assert_eq!(read(&db,"PERSONAL","LOCAL",id).unwrap(),local);}
 #[test]fn product_extreme_exponent_is_rejected_without_panic(){let mut d=draft();d["price"]["unitPrice"]=json!("0e-2147483648");assert!(validate_draft(&d).is_err());}
 #[test]fn product_exact_decimal_trailing_zeroes_do_not_change_precision(){let mut d=draft();d["price"]["unitPrice"]=json!("123456789012345678.123456789012000");validate_draft(&d).unwrap();let mut db=db();let saved=save(&mut db,"LOCAL",None,None,&d,None).unwrap();assert_eq!(saved["draft"]["price"]["unitPrice"],d["price"]["unitPrice"]);}
 #[test]fn product_delete_retains_unresolved_remote_conflict_until_explicit_choice(){let mut db=db();let owner="00000000-0000-0000-0000-000000000001";let local=save(&mut db,owner,None,None,&draft(),None).unwrap();let id=local["productId"].as_str().unwrap();let server=json!({"ownerUserId":owner,"productId":id,"revision":2,"syncRevision":9,"deleted":false,"draft":draft(),"origin":null});crate::product_sync::record_conflict(&db,owner,&server).unwrap();delete(&mut db,owner,id,1).unwrap();let conflicts=crate::product_sync::conflicts(&db,owner).unwrap();assert_eq!(conflicts["items"].as_array().unwrap().len(),1);assert_eq!(conflicts["items"][0]["localDeleted"],true);assert_eq!(conflicts["items"][0]["server"],server);assert!(crate::product_sync::pending(&db,owner).unwrap().is_empty());crate::product_sync::resolve(&mut db,owner,id,2,2,"LOCAL").unwrap();assert_eq!(crate::product_sync::pending(&db,owner).unwrap()[0]["deleted"],true);}
 #[test]fn product_scene_duplicate_batch_rolls_back_products_and_head(){let mut db=db();let scene=json!({"sceneId":"PV-H-GRID","current":{"sceneId":"PV-H-GRID","status":"PUBLISHED","association":{"roles":{}}}});assert!(apply_platform(&mut db,0,1,&[json!({"productId":"p1","action":"UPSERT","current":platform("p1")})],1,&[scene.clone(),scene]).is_err());assert_eq!(head(&db).unwrap()["productRevision"],0);assert!(read(&db,"PLATFORM","LOCAL","p1").is_err());}
 #[test]fn product_native_rejects_unknown_fields_and_invalid_numeric_facts_without_requiring_missing_facts(){let mut d=draft();d["parameters"]["madeUpRatedDefault"]=json!("130");assert!(validate_draft(&d).is_err());d=draft();d["parameters"]["ratedEnergyKwh"]=json!(true);assert!(validate_draft(&d).is_err());d=draft();d["dimensions"]["lengthMm"]=json!("-1");assert!(validate_draft(&d).is_err());d=draft();d["price"]["currency"]=json!("invalid");assert!(validate_draft(&d).is_err());d=draft();d["price"]["unitPrice"]=json!("0.0000000000001");assert!(validate_draft(&d).is_err());d=draft();d["price"]["unitPrice"]=json!("1e-12");validate_draft(&d).unwrap();d["parameters"]=json!({"kind":"STORAGE"});validate_draft(&d).unwrap();}
 #[test] fn product_local_exact_copy_cas_and_owner_partition(){
  let mut db=db();apply_platform(&mut db,0,1,&[json!({"productId":"p1","action":"UPSERT","current":platform("p1")})],0,&[]).unwrap();
  let original=read(&db,"PLATFORM","LOCAL","p1").unwrap();
  let copied=save(&mut db,"LOCAL",None,None,&original["draft"],Some(&json!({"productId":"p1","configurationVersion":"config-1","priceVersion":"price-1"}))).unwrap();
  let id=copied["productId"].as_str().unwrap();assert_ne!(id,"p1");assert_eq!(copied["draft"]["price"]["unitPrice"],"0.650000000001");assert!(copied["draft"]["price"]["totalPrice"].is_null());assert_eq!(copied["draft"]["parameters"]["pcsRatedPowerKw"],"0");
  assert!(read(&db,"PERSONAL","00000000-0000-0000-0000-000000000001",id).is_err());
  let mut edited=draft();edited["name"]=json!("个人储能");let saved=save(&mut db,"LOCAL",Some(id),Some(1),&edited,None).unwrap();assert_eq!(saved["revision"],2);
  assert!(save(&mut db,"LOCAL",Some(id),Some(1),&draft(),None).is_err());assert_eq!(read(&db,"PLATFORM","LOCAL","p1").unwrap(),original);
  assert!(delete(&mut db,"LOCAL",id,1).is_err());delete(&mut db,"LOCAL",id,2).unwrap();assert!(read(&db,"PERSONAL","LOCAL",id).is_err());assert_eq!(list(&db,"PERSONAL","LOCAL",None,"",50,0).unwrap()["total"],0);
 }
 #[test]fn product_scene_install_rejects_invented_plugin_and_manual_candidates_atomically(){let mut db=db();let scene=json!({"sceneId":"PV-H-GRID","revision":1,"status":"PUBLISHED","ruleVersion":"r1","association":{"sceneId":"PV-H-GRID","name":"已确认场景","modelCode":"PV","primaryClass":"户用","order":1,"sourceVersion":"V1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":[]},"manualOnlyProductIds":[],"conditions":""}});let mut bad=scene.clone();bad["association"]["pluginReleaseId"]=json!("guessed");assert!(apply_platform(&mut db,0,1,&[],1,&[json!({"sceneId":"PV-H-GRID","current":bad})]).is_err());assert_eq!(head(&db).unwrap()["sceneRevision"],0);apply_platform(&mut db,0,1,&[],1,&[json!({"sceneId":"PV-H-GRID","current":scene})]).unwrap();}
 #[test] fn product_platform_batch_is_atomic_and_queries_are_bounded(){
  let mut db=db();let good=json!({"productId":"p1","action":"UPSERT","current":platform("p1")});let mut bad=platform("p2");bad["status"]=json!("DRAFT");
  assert!(apply_platform(&mut db,0,2,&[good.clone(),json!({"productId":"p2","action":"UPSERT","current":bad})],0,&[]).is_err());
  assert_eq!(list(&db,"PLATFORM","LOCAL",None,"",50,0).unwrap()["total"],0);
  apply_platform(&mut db,0,1,&[good],0,&[]).unwrap();assert!(apply_platform(&mut db,0,2,&[],0,&[]).is_err());
  assert_eq!(list(&db,"PLATFORM","LOCAL",Some("WIND"),"",50,0).unwrap()["total"],0);assert_eq!(list(&db,"PLATFORM","LOCAL",Some("STORAGE"),"261",1,0).unwrap()["items"].as_array().unwrap().len(),1);assert!(list(&db,"PLATFORM","LOCAL",None,"",201,0).is_err());
 }
 #[test] fn product_local_reopen_preserves_values_and_existing_tables(){
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("local.sqlite3");let id;
  {let mut db=crate::working_draft::open_database(&path).unwrap();db.execute_batch("CREATE TABLE test_old_asset(id TEXT PRIMARY KEY,value TEXT);INSERT INTO test_old_asset VALUES('saved','retain');").unwrap();id=save(&mut db,"LOCAL",None,None,&draft(),None).unwrap()["productId"].as_str().unwrap().to_owned();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"PERSONAL","LOCAL",&id).unwrap()["draft"],draft());assert_eq!(db.query_row("SELECT value FROM test_old_asset WHERE id='saved'",[],|r|r.get::<_,String>(0)).unwrap(),"retain");
 }
}
