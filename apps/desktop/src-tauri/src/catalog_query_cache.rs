//! Private cache of authenticated classified results, never an installed package.
use rusqlite::{Connection,OptionalExtension,params,TransactionBehavior};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use crate::{catalog_access::ContentScope,catalog_update::UpdateContext};

#[derive(Clone,Debug,Deserialize,Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Query {
    pub catalog_type:String,
    pub price_area_object_id:String,
    #[serde(default,skip_serializing_if="String::is_empty")]
    pub month:String,
    #[serde(default,skip_serializing_if="is_false")]
    pub latest_valid_month:bool,
    #[serde(default,skip_serializing_if="is_false")]
    pub collection:bool,
    #[serde(default,skip_serializing_if="is_false")]
    pub navigation:bool,
    #[serde(default)]
    pub dimensions:std::collections::BTreeMap<String,Value>,
}
fn is_false(value:&bool)->bool{!*value}
pub(crate) fn valid_month(month:&str)->bool{
    month.len()==7&&month.bytes().enumerate().all(|(i,c)|if i==4{c==b'-'}else{c.is_ascii_digit()})
        &&month[..4]!=*"0000"&&month[5..].parse::<u8>().is_ok_and(|m|(1..=12).contains(&m))
}
#[derive(Clone,Debug,Deserialize,Serialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Entry {
    pub package_id:String,
    pub formal_revision:i64,
    pub source_scope:ContentScope,
    pub response:Value,
}
impl Query {
    pub(crate) fn feature(&self)->Result<&'static str,String>{match self.catalog_type.as_str(){"geo-grid"=>Ok("GEO_GRID"),"tou-plans"|"mechanism-prices"|"esg-market-references"=>Ok("TOU_PERIOD"),"proxy-tariffs"|"proxy-tariff-rules"=>Ok("PROXY_TARIFF"),"retail-tou-tariffs"=>Ok("RETAIL_TOU_TARIFF"),_=>Err("CATALOG_QUERY_CATEGORY_INVALID".into())}}
    pub(crate) fn residential(&self)->bool{self.catalog_type=="retail-tou-tariffs"&&self.dimensions.contains_key("voltageKv")}
}
pub(crate) fn normalized(query:&Query,scope:&ContentScope)->Result<Query,String>{
    scope.validate()?;
    let feature=query.feature()?;
    if reference_category(&query.catalog_type).is_some(){
        if scope.scope_type!="GLOBAL"||scope.owner_oem_id.is_some()||!scope.feature_codes.iter().any(|f|f==feature)
            ||!query.price_area_object_id.is_empty()||!query.month.is_empty()||query.collection||query.navigation||query.latest_valid_month
            ||query.dimensions.keys().any(|k|k!="regionObjectId")||query.dimensions.get("regionObjectId").is_some_and(|r|r.as_str().is_none()){
            return Err("CATALOG_QUERY_SCOPE_INVALID".into());
        }
        return reference_query(&query.catalog_type,query.dimensions.get("regionObjectId").and_then(Value::as_str));
    }
    if query.latest_valid_month && (query.catalog_type!="proxy-tariffs" || !query.collection || query.navigation || !query.month.is_empty()) {
        return Err("CATALOG_QUERY_SCOPE_INVALID".into());
    }
    if query.collection && !matches!(query.catalog_type.as_str(),"proxy-tariffs"|"retail-tou-tariffs") {return Err("CATALOG_QUERY_CATEGORY_INVALID".into());}
    if query.navigation&&(query.catalog_type!="geo-grid"||query.collection||!query.price_area_object_id.is_empty()||!query.dimensions.is_empty()) {return Err("CATALOG_QUERY_CATEGORY_INVALID".into());}
    if !scope.feature_codes.iter().any(|f|f==feature) || (!(query.catalog_type=="geo-grid"&&query.price_area_object_id.is_empty())&&uuid::Uuid::parse_str(&query.price_area_object_id).is_err())
        || (!query.latest_valid_month && !valid_month(&query.month)) {
        return Err("CATALOG_QUERY_SCOPE_INVALID".into());
    }
    let allowed=match query.catalog_type.as_str(){"geo-grid"=>vec!["provinceObjectId","cityObjectId","countyObjectId","catalogType"],"retail-tou-tariffs" if query.residential()=>vec!["voltageKv","regionObjectId","timeOfUse"],"retail-tou-tariffs"=>vec!["usePurpose","voltageBand"],_=>vec!["userCategory","userType","billingMode","voltageLevel","priceComponent","taxIncluded","city","gridZone","capacityBand"]};
    if query.dimensions.iter().any(|(k,v)|!allowed.contains(&k.as_str()) ||
        if k=="taxIncluded"||k=="timeOfUse"{!v.is_boolean()}else{v.as_str().is_none_or(|s|s.is_empty()||s.chars().count()>128||s.chars().any(char::is_control))}) {
        return Err("CATALOG_QUERY_DIMENSION_INVALID".into());
    }
    if query.residential()&&(query.collection||scope.scope_type!="GLOBAL"||scope.owner_oem_id.is_some()
        ||!query.dimensions["voltageKv"].as_str().is_some_and(crate::residential_tariff::valid_voltage)
        ||query.dimensions.get("regionObjectId").is_some_and(|v|v.as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()))){return Err("CATALOG_QUERY_SCOPE_INVALID".into());}
    let mut result=query.clone();if query.catalog_type=="tou-plans"{result.dimensions.clear();}
    if query.catalog_type=="geo-grid" && !query.navigation && (!query.dimensions.contains_key("provinceObjectId")
        || query.dimensions.iter().any(|(k,v)|if k=="catalogType"{!matches!(v.as_str(),Some("tou-plans"|"proxy-tariffs"))}else{v.as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())})) {return Err("CATALOG_QUERY_SCOPE_INVALID".into());}
    Ok(result)
}
fn validate_response(query:&Query,scope:&ContentScope,value:&Value)->Result<(),String>{
    if query.latest_valid_month {
        if value["latestValidMonth"]!=true || value["projection"]!="business-1" || value["countryCode"]!=scope.country_code
            || value["priceAreaObjectId"]!=query.price_area_object_id || value["selection"]!="EXPLICIT_REQUIRED" {
            return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());
        }
        let items=value["items"].as_array().ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
        if value["simulationMonth"].is_null() {
            return if items.is_empty(){Ok(())}else{Err("CATALOG_QUERY_RESPONSE_MISMATCH".into())};
        }
        let month=value["simulationMonth"].as_str().filter(|m|valid_month(m)).ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
        let mut exact=query.clone();exact.latest_valid_month=false;exact.month=month.into();
        return validate_response(&exact,scope,value);
    }
    if query.navigation {
        if value["contractVersion"]!="2.0.0"||value["countryCode"]!=scope.country_code||!matches!(value["status"].as_str(),Some("RESOLVED"|"MISSING")) {
            return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());
        }
        let countries=value["countries"].as_array().ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
        let regions=value["regions"].as_array().ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
        let country=countries.iter().find(|c|c["countryCode"]==scope.country_code);
        if value["status"]=="RESOLVED"&&country.is_none(){return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        if value["status"]=="MISSING"&&!regions.is_empty(){return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        let mut ids=std::collections::HashSet::new();
        for row in countries.iter().chain(regions) {
            if ["regionObjectId","regionReleaseId"].iter().any(|k|row[*k].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()))
                || row["displayName"].as_str().is_none_or(str::is_empty){return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        }
        for row in regions {
            if !matches!(row["level"].as_str(),Some("PROVINCE"|"CITY"|"COUNTY"|"DISTRICT"))||!ids.insert(row["regionObjectId"].as_str().unwrap())
                || row["parentRegionObjectId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()) {return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        }
        for row in regions {
            let parent=regions.iter().find(|p|p["regionObjectId"]==row["parentRegionObjectId"]);
            let good=match row["level"].as_str(){Some("PROVINCE")=>country.is_some_and(|c|c["regionObjectId"]==row["parentRegionObjectId"]),Some("CITY")=>parent.is_some_and(|p|p["level"]=="PROVINCE"),_=>parent.is_some_and(|p|matches!(p["level"].as_str(),Some("CITY"|"PROVINCE")))};
            if !good{return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        }
        return Ok(());
    }
    if query.catalog_type=="geo-grid" {
        // The existing authenticated resolver owns ancestor priority, current
        // binding, deletion/stop semantics and country/path validation.
        if value["contractVersion"]!="2.0.0" || !matches!(value["status"].as_str(),Some("RESOLVED"|"UNRESOLVED"|"MISSING"|"STOPPED"|"NO_EFFECTIVE_RELEASE"|"AMBIGUOUS_MATCH"))
            || value.get("countryCode").is_some_and(|c|c!=&Value::String(scope.country_code.clone())) {return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        if value["status"]=="RESOLVED" && ((!query.price_area_object_id.is_empty()&&value["priceAreaObjectId"]!=query.price_area_object_id)
            || value["priceAreaObjectId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())
            || ["provinceReleaseId","priceAreaReleaseId","bindingReleaseId"].iter().any(|k|value[*k].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err()))
            || ["city","county"].iter().any(|level|query.dimensions.contains_key(&format!("{level}ObjectId"))!=value[format!("{level}ReleaseId")].is_string())) {
            return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());
        }
        if query.price_area_object_id.is_empty() || value.get("record").is_some() {
            if value["projection"]!="business-1" || value["simulationMonth"]!=query.month
                || value["countryCode"]!=scope.country_code || value.get("record").is_none() {
                return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());
            }
            if value["status"]=="RESOLVED" {
                let record=&value["record"];crate::catalog_business::validate_record(record)?;
                let release=&record["release"];
                if release["categoryCode"]!="REGION_PRICE_AREA_BINDING" || release["releaseId"]!=value["bindingReleaseId"]
                    || release["scopeType"]!=scope.scope_type || release["ownerOemId"]!=serde_json::json!(scope.owner_oem_id)
                    || record["data"]["priceAreaObjectId"]!=value["priceAreaObjectId"]
                    || release["status"]!="PUBLISHED" || release["businessMonth"].as_str().is_none_or(|m|m>query.month.as_str())
                    || ["businessEndMonth","stoppedFromMonth"].iter().any(|k|release[*k].as_str().is_some_and(|m|m<=query.month.as_str())) {
                    return Err("CATALOG_QUERY_RECORD_MISMATCH".into());
                }
            } else if !value["record"].is_null(){return Err("CATALOG_QUERY_RECORD_MISMATCH".into());}
        }
        return Ok(());
    }
    if query.collection {
        if value["projection"]!="business-1" || value["priceAreaObjectId"]!=query.price_area_object_id || value["simulationMonth"]!=query.month
            || value["countryCode"]!=scope.country_code || value["selection"]!="EXPLICIT_REQUIRED" {return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        let items=value["items"].as_array().ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
        let mut single=query.clone();single.collection=false;
        let mut keys=std::collections::HashSet::new();
        for item in items {
            validate_response(&single,scope,item)?;
            let dims=item["dimensions"].as_object().ok_or("CATALOG_QUERY_RESPONSE_MISMATCH")?;
            let fields:&[&str]=if query.catalog_type=="retail-tou-tariffs"{&["usePurpose","voltageBand"]}else{&["userCategory","userType","billingMode","voltageLevel","taxIncluded","priceComponent"]};
            if dims.len()!=fields.len() || fields.iter().any(|k|!dims.contains_key(*k)
                || if *k=="taxIncluded"{!item["dimensions"][*k].is_boolean()}else{!item["dimensions"][*k].is_null()&&!item["dimensions"][*k].is_string()})
                || !dimension_match(&query.dimensions,&item["dimensions"])
                || (!item["record"].is_null()&&fields.iter().any(|k|item["dimensions"][*k]!=item["record"]["data"][*k]))
                || !keys.insert(serde_json::to_string(&item["dimensions"]).map_err(|e|e.to_string())?) {return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
        }
        return Ok(());
    }
    let month_key=if query.catalog_type=="retail-tou-tariffs"{"billingPeriod"}else{"simulationMonth"};
    if value["projection"]!="business-1" || value["priceAreaObjectId"]!=query.price_area_object_id || value[month_key]!=query.month
        || value.get("countryCode").is_some_and(|c|c!=&Value::String(scope.country_code.clone()))
        || !matches!(value["status"].as_str(),Some("RESOLVED"|"MISSING"|"STOPPED"|"UNRESOLVED"|"AMBIGUOUS_MATCH"))
        || value.get("record").is_none() {
        return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());
    }
    if value["status"]=="RESOLVED" && value["record"].is_null(){return Err("CATALOG_QUERY_RESPONSE_MISMATCH".into());}
    if !value["record"].is_null(){
        let record=&value["record"];crate::catalog_business::validate_record(record)?;
        let release=&record["release"];let data=&record["data"];
        let category=match query.catalog_type.as_str(){"tou-plans"=>"TOU_PLAN","proxy-tariffs"=>"PROXY_TARIFF",_=>"RETAIL_TOU_TARIFF"};
        let source_area=if query.catalog_type=="tou-plans"{value.get("sourcePriceAreaObjectId").unwrap_or(&value["priceAreaObjectId"])}else{&value["priceAreaObjectId"]};
        if release["categoryCode"]!=category || release["scopeType"]!=scope.scope_type || release["ownerOemId"]!=serde_json::json!(scope.owner_oem_id)
            || data["priceAreaObjectId"]!=*source_area || data.get("countryCode").is_some_and(|c|c!=&Value::String(scope.country_code.clone())) {
            return Err("CATALOG_QUERY_RECORD_MISMATCH".into());
        }
        if value["status"]=="RESOLVED" {
            if release["status"]!="PUBLISHED" || release["businessMonth"].as_str().is_none_or(|m|m>query.month.as_str())
                || ["businessEndMonth","stoppedFromMonth"].iter().any(|k|release[*k].as_str().is_some_and(|m|m<=query.month.as_str())) {
                return Err("CATALOG_QUERY_RECORD_MISMATCH".into());
            }
            if query.catalog_type=="tou-plans" {
                let month=query.month[5..].parse::<u64>().map_err(|_|"CATALOG_QUERY_SCOPE_INVALID")?;
                if !data["periods"].as_array().is_some_and(|ps|ps.iter().any(|p|p["month"].as_u64()==Some(month))){return Err("CATALOG_TOU_MONTH_MISSING".into());}
            } else if query.residential(){
                crate::residential_tariff::validate_record(record)?;
                if release["schemaVersion"]!="2.0.0"||data["effectiveFromMonth"].as_str().is_none_or(|m|m>query.month.as_str())||data["effectiveToMonthExclusive"].as_str().is_some_and(|m|m<=query.month.as_str()){return Err("CATALOG_QUERY_RECORD_MISMATCH".into());}
            } else if data["billingPeriod"]!=query.month || query.dimensions.iter().any(|(k,v)|
                // These legacy annotation dimensions do not participate in backend selection.
                !["city","gridZone","capacityBand"].contains(&k.as_str()) && data[k]!=*v) {
                return Err("CATALOG_QUERY_RECORD_MISMATCH".into());
            }
        }
    }
    Ok(())
}
pub(crate) fn prepare_entry(context:&UpdateContext,query:&Query,before:&Value,response:Value,after:&Value)->Result<Entry,String>{
    let query=normalized(query,&context.scope)?;
    let (_,package_id)=crate::catalog_update::read_check_response(before.clone(),&context.scope)?;
    crate::catalog_update::read_check_response(after.clone(),&context.scope)?;
    // Both heads came through the original authenticated HTTP adapter. The server
    // checks current formalRevision against its real manifest on each request.
    if before["packageId"]!=after["packageId"] || before["formalRevision"]!=after["formalRevision"] || before["targets"]!=after["targets"] {
        return Err("CATALOG_QUERY_REVISION_CHANGED".into());
    }
    validate_response(&query,&context.scope,&response)?;
    Ok(Entry{package_id,formal_revision:before["formalRevision"].as_i64().ok_or("CATALOG_QUERY_REVISION_INVALID")?,source_scope:context.scope.clone(),response})
}
pub(crate) fn write_entry(db:&Connection,context:&UpdateContext,query:&Query,entry:&Entry,head:&Value)->Result<(),String>{
    let query=normalized(query,&context.scope)?;let key=context.key()?;
    validate_response(&query,&context.scope,&entry.response)?;
    let (_,package)=crate::catalog_update::read_check_response(head.clone(),&context.scope)?;
    if package!=entry.package_id||head["formalRevision"]!=entry.formal_revision||entry.source_scope!=context.scope{return Err("CATALOG_QUERY_REVISION_CHANGED".into());}
    let category_head=head["targets"].as_array().ok_or("CATALOG_QUERY_REVISION_INVALID")?.iter().find(|h|h["catalogType"]==query.catalog_type).ok_or("CATALOG_QUERY_REVISION_INVALID")?;
    let request=serde_json::to_string(&query).map_err(|e|e.to_string())?;
    let previous:Option<i64>=db.query_row("SELECT formal_revision FROM catalog_query_cache WHERE context_key=?1 AND request_key=?2",params![key,request],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    if previous.is_some_and(|r|r>entry.formal_revision){return Err("CATALOG_QUERY_REVISION_CHANGED".into());}
    db.execute("INSERT INTO catalog_query_cache(context_key,request_key,formal_revision,response_json,head_json) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(context_key,request_key) DO UPDATE SET formal_revision=excluded.formal_revision,response_json=excluded.response_json,head_json=excluded.head_json",params![key,request,entry.formal_revision,serde_json::to_string(&entry).map_err(|e|e.to_string())?,category_head.to_string()]).map_err(|e|e.to_string())?;Ok(())
}
pub(crate) fn store(db:&mut Connection,context:&UpdateContext,query:&Query,before:&Value,response:Value,after:&Value)->Result<Entry,String>{
    let entry=prepare_entry(context,query,before,response,after)?;
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    write_entry(&tx,context,query,&entry,before)?;
    tx.commit().map_err(|e|e.to_string())?;Ok(entry)
}
// Only current classified consumption uses this observation. Historical release
// verification keeps raw read() and its original exact package identity.
fn current_head(db:&Connection,context:&UpdateContext)->Result<Option<Value>,String>{
    let raw:Option<String>=db.query_row("SELECT classified_head_json FROM catalog_update_state WHERE context_key=?1",
        [context.key()?],|row|row.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(raw)=raw else{return Ok(None)};
    let head:Value=serde_json::from_str(&raw).map_err(|_|"CATALOG_UPDATE_HEADS_INVALID")?;
    if head==serde_json::json!({}){return Ok(None)}
    crate::catalog_update::read_check_response(head.clone(),&context.scope)?;Ok(Some(head))
}
fn decode_entry(scope:&ContentScope,query:&Query,revision:i64,raw:&str)->Result<Entry,String>{
    let entry:Entry=serde_json::from_str(raw).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
    if revision!=entry.formal_revision || revision<1 || !scope.matches(&serde_json::json!(entry.source_scope)) || entry.package_id.len()!=64 || !entry.package_id.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)) {
        return Err("CATALOG_QUERY_CACHE_INVALID".into());
    }
    validate_response(query,scope,&entry.response)?;Ok(entry)
}
fn current_candidate(db:&Connection,context:&UpdateContext,query:&Query,head:&Value)->Result<Option<Entry>,String>{
    let row:Option<(i64,String,String)>=db.query_row("SELECT formal_revision,response_json,head_json FROM catalog_query_cache WHERE context_key=?1 AND request_key=?2",
        params![context.key()?,serde_json::to_string(query).map_err(|e|e.to_string())?],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
    let Some((revision,raw,category))=row else{return Ok(None)};
    let entry=decode_entry(&context.scope,query,revision,&raw)?;
    let current=head["formalRevision"].as_i64().ok_or("CATALOG_QUERY_REVISION_INVALID")?;
    if revision==current&&entry.package_id==head["packageId"].as_str().unwrap_or(""){return Ok(Some(entry))}
    if revision>=current{return Err("CATALOG_QUERY_REVISION_CHANGED".into())}
    let previous:Value=serde_json::from_str(&category).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
    let target=head["targets"].as_array().and_then(|rows|rows.iter().find(|row|row["catalogType"]==query.catalog_type)).ok_or("CATALOG_QUERY_REVISION_INVALID")?;
    // A prior authenticated category digest, not a row revision/MAX, establishes
    // that these exact business values also belong to the known current head.
    let digest=previous["contentDigest"].as_str();
    if previous["key"]!=format!("{}.json",query.catalog_type)||previous["catalogType"]!=query.catalog_type
        ||previous["currentVersion"]!=revision||previous["availability"]!="AVAILABLE"
        ||!digest.is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))
        ||previous["contentDigest"]!=target["contentDigest"]{return Ok(None)}
    Ok(Some(prepare_entry(context,query,head,entry.response,head)?))
}
pub(crate) fn read_current(db:&Connection,context:&UpdateContext,query:&Query)->Result<Option<Entry>,String>{
    let query=normalized(query,&context.scope)?;
    let Some(head)=current_head(db,context)? else{return read(db,context,&query)};
    if let Some(entry)=current_candidate(db,context,&query,&head)?{
        // A negative city-only result from the former descendant-ambiguity
        // policy must be revalidated online. Resolved exact inputs stay pinned.
        if query.catalog_type=="geo-grid"&&!query.navigation
            &&query.dimensions.contains_key("cityObjectId")&&!query.dimensions.contains_key("countyObjectId")
            &&entry.response["status"]=="AMBIGUOUS_MATCH"{return Ok(None)}
        return Ok(Some(entry))
    }
    if matches!(query.catalog_type.as_str(),"proxy-tariffs"|"retail-tou-tariffs")&&!query.collection&&!query.residential(){
        let mut all=query.clone();all.collection=true;all.dimensions.clear();
        if let Some(entry)=current_candidate(db,context,&all,&head)?{return select_collection_entry(context,&query,entry).map(Some)}
    }
    Ok(None)
}
// Selection/copy consumers request an exact identity, not an implicit current
// replacement. Keep raw identity first; only the already verified current head
// can confirm an otherwise unmatched requested identity.
fn read_for_package(db:&Connection,context:&UpdateContext,query:&Query,package:&str)->Result<Option<Entry>,String>{
    if let Some(entry)=read(db,context,query)?{if entry.package_id==package{return Ok(Some(entry))}}
    if current_head(db,context)?.is_some_and(|head|head["packageId"].as_str()==Some(package)){
        return Ok(read_current(db,context,query)?.filter(|entry|entry.package_id==package))
    }
    Ok(None)
}
pub(crate) fn store_current(db:&mut Connection,context:&UpdateContext,query:&Query,before:&Value,response:Value,after:&Value)->Result<Entry,String>{
    let entry=prepare_entry(context,query,before,response,after)?;
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    if let Some(known)=current_head(&tx,context)?{
        let revision=known["formalRevision"].as_i64().ok_or("CATALOG_QUERY_REVISION_INVALID")?;
        if entry.formal_revision<revision || entry.formal_revision==revision&&entry.package_id!=known["packageId"].as_str().unwrap_or(""){
            return Err("CATALOG_QUERY_REVISION_CHANGED".into())
        }
        if entry.formal_revision==revision{
            for target in before["targets"].as_array().ok_or("CATALOG_QUERY_REVISION_INVALID")?{
                let previous=known["targets"].as_array().and_then(|rows|rows.iter().find(|row|row["catalogType"]==target["catalogType"])).ok_or("CATALOG_QUERY_REVISION_INVALID")?;
                if ["key","catalogType","currentVersion","contentDigest","chunkSha256","availability"].iter().any(|key|previous[*key]!=target[*key]){return Err("CATALOG_QUERY_REVISION_CHANGED".into())}
            }
        }
    }
    write_entry(&tx,context,query,&entry,before)?;
    // This is an authenticated observation, not a successful update/check clock
    // or an acknowledgement of changed categories. Preserve those fields.
    tx.execute("INSERT INTO catalog_update_state(context_key,settings_json,classified_head_json) VALUES(?1,?2,?3) ON CONFLICT(context_key) DO UPDATE SET classified_head_json=excluded.classified_head_json",
        params![context.key()?,before["settings"].to_string(),before.to_string()]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e|e.to_string())?;Ok(entry)
}
fn select_collection_entry(context:&UpdateContext,query:&Query,mut entry:Entry)->Result<Entry,String>{
    let matches:Vec<_>=entry.response["items"].as_array().ok_or("CATALOG_QUERY_CACHE_INVALID")?.iter().filter(|r|dimension_match(&query.dimensions,&r["dimensions"])).cloned().collect();
    let month_key=if query.catalog_type=="retail-tou-tariffs"{"billingPeriod"}else{"simulationMonth"};
    entry.response=if matches.len()==1{matches[0].clone()}else{serde_json::json!({"projection":"business-1","countryCode":context.scope.country_code,"priceAreaObjectId":query.price_area_object_id,month_key:query.month,"status":if matches.is_empty(){"MISSING"}else{"AMBIGUOUS_MATCH"},"record":null})};
    validate_response(query,&context.scope,&entry.response)?;Ok(entry)
}
pub(crate) fn read(db:&Connection,context:&UpdateContext,query:&Query)->Result<Option<Entry>,String>{
    let query=normalized(query,&context.scope)?;
    let row:Option<(i64,String)>=db.query_row("SELECT formal_revision,response_json FROM catalog_query_cache WHERE context_key=?1 AND request_key=?2",params![context.key()?,serde_json::to_string(&query).map_err(|e|e.to_string())?],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
    let Some((revision,raw))=row else{
        if matches!(query.catalog_type.as_str(),"proxy-tariffs"|"retail-tou-tariffs")&&!query.collection&&!query.residential() {
            let mut all=query.clone();all.collection=true;all.dimensions.clear();
            if let Some(entry)=read(db,context,&all)? {
                return select_collection_entry(context,&query,entry).map(Some);
            }
        }
        return Ok(None)
    };
    decode_entry(&context.scope,&query,revision,&raw).map(Some)
}
pub(crate) fn consumer_heads(db:&Connection,context:&UpdateContext)->Result<(Value,std::collections::BTreeSet<String>),String>{
    let mut heads=crate::catalog_package::installed_update_heads(db,&context.scope)?;
    let installed=crate::catalog_package::scoped_installed_manifest(db,&context.scope)?;
    let mut consumed=std::collections::BTreeSet::new();let mut seen=std::collections::BTreeMap::<String,Value>::new();let mut inconsistent=std::collections::BTreeSet::new();
    for kind in ["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"]{
        // Pre-020 verified installations have consumers but no digest baseline yet.
        // Keep that baseline unknown; the authenticated check supplies actual changes.
        if installed.as_ref().and_then(|m|m["chunks"].as_array()).is_some_and(|chunks|chunks.iter().any(|chunk|chunk["catalogType"]==kind)) {
            consumed.insert(match kind{"geo-grid"=>"GEO_GRID","tou-plans"=>"TOU_PERIOD","proxy-tariffs"=>"PROXY_TARIFF",_=>"RETAIL_TOU_TARIFF"}.into());
        }
        if let Some(digest)=heads.get(format!("{kind}.json")).cloned(){seen.insert(kind.into(),digest);consumed.insert(match kind{"geo-grid"=>"GEO_GRID","tou-plans"=>"TOU_PERIOD","proxy-tariffs"=>"PROXY_TARIFF",_=>"RETAIL_TOU_TARIFF"}.into());}
    }
    let mut statement=db.prepare("SELECT request_key,head_json FROM catalog_query_cache WHERE context_key=?1").map_err(|e|e.to_string())?;
    let rows=statement.query_map([context.key()?],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
    for row in rows{
        let (request,raw)=row.map_err(|e|e.to_string())?;let query:Query=serde_json::from_str(&request).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
        normalized(&query,&context.scope)?;if reference_category(&query.catalog_type).is_some(){continue;}consumed.insert(query.feature()?.into());
        let head:Value=serde_json::from_str(&raw).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
        let digest=head["contentDigest"].clone();
        if !digest.as_str().is_some_and(|s|s.len()==64)||seen.get(&query.catalog_type).is_some_and(|old|*old!=digest){inconsistent.insert(query.catalog_type.clone());}
        seen.insert(query.catalog_type,digest);
    }
    for(kind,digest)in seen{if inconsistent.contains(&kind){heads.as_object_mut().ok_or("CATALOG_QUERY_CACHE_INVALID")?.remove(&format!("{kind}.json"));}else{heads[format!("{kind}.json")]=digest;}}
    Ok((heads,consumed))
}
pub(crate) fn find_selection(db:&Connection,context:&UpdateContext,kind:&str,selection:&Value,selected_region:Option<&Value>)->Result<Option<Entry>,String>{
    let month=selection["selectionContext"]["month"].as_str().ok_or("DRAFT_SELECTION_CONTEXT_MISMATCH")?;
    let area=selection["selectionContext"]["targetPriceAreaObjectId"].as_str().ok_or("DRAFT_SELECTION_CONTEXT_MISMATCH")?;
    if selection["selectionContext"]["countryCode"]!=context.scope.country_code{return Err("DRAFT_SELECTION_CONTEXT_MISMATCH".into());}
    let mut stmt=db.prepare("SELECT request_key FROM catalog_query_cache WHERE context_key=?1 AND json_extract(request_key,'$.catalogType')=?2 AND json_extract(request_key,'$.month')=?3 AND (json_extract(request_key,'$.priceAreaObjectId')=?4 OR (?2='geo-grid' AND json_extract(request_key,'$.priceAreaObjectId')='' AND json_extract(response_json,'$.response.priceAreaObjectId')=?4))").map_err(|e|e.to_string())?;
    let keys:Vec<String>=stmt.query_map(params![context.key()?,kind,month,area],|r|r.get(0)).map_err(|e|e.to_string())?.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
    for raw in keys {
        let query:Query=serde_json::from_str(&raw).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
        let Some(mut entry)=read_for_package(db,context,&query,selection["packageId"].as_str().unwrap_or(""))? else{continue};
        if query.collection {
            let Some(item)=entry.response["items"].as_array().and_then(|items|items.iter().find(|r|r["status"]=="RESOLVED"&&r["record"]["release"]["releaseId"]==selection["releaseId"])).cloned() else{continue};
            entry.response=item;
        }
        if entry.response["status"]!="RESOLVED" || entry.package_id!=selection["packageId"].as_str().unwrap_or("")
            || entry.response["record"]["release"]["releaseId"]!=selection["releaseId"] {continue;}
        if query.residential()&&(query.dimensions["voltageKv"]!=selection["residential"]["voltageKv"]
            ||query.dimensions.get("timeOfUse").cloned().unwrap_or(Value::Bool(false))!=selection["residential"]["timeOfUse"]
            ||query.dimensions.get("regionObjectId")!=selected_region){continue;}
        if kind=="geo-grid" {
            let selected=query.dimensions.get("countyObjectId").or_else(||query.dimensions.get("cityObjectId")).or_else(||query.dimensions.get("provinceObjectId"));
            if selected!=selection["selectionContext"].get("selectedRegionObjectId")
                || entry.response["projection"]!="business-1" || entry.response["priceAreaObjectId"]!=area
                || selection["selectionContext"]["sourcePriceAreaObjectId"]!=area {continue;}
        }
        // A later complete installation cannot be bypassed with an older query row.
        if crate::catalog_package::scoped_installed_manifest(db,&context.scope)?.is_some_and(|m|m["formalRevision"].as_i64().is_some_and(|r|r>entry.formal_revision)) {
            return Err("CATALOG_QUERY_REVISION_CHANGED".into());
        }
        return Ok(Some(entry));
    }
    Ok(None)
}

pub(crate) fn context_for_package(db:&Connection,package:&str,gate:&crate::catalog_access::CatalogAccess)->Result<UpdateContext,String>{
    let mut stmt=db.prepare("SELECT DISTINCT context_key FROM catalog_query_cache WHERE json_extract(response_json,'$.packageId')=?1 UNION SELECT context_key FROM catalog_update_state WHERE json_extract(classified_head_json,'$.packageId')=?1").map_err(|e|e.to_string())?;
    let keys=stmt.query_map([package],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
    for raw in keys {
        let cached:UpdateContext=serde_json::from_str(&raw).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
        let Some(current)=gate.0.as_ref().ok_or("CATALOG_AUTH_NOT_CONFIGURED")?.query_context(&cached.scope.country_code)? else{continue};
        if current.key()?==cached.key()? {return Ok(current);}
    }
    Err("PRICE_LIBRARY_SOURCE_SCOPE_MISSING".into())
}

pub(crate) fn copy_records(db:&Connection,context:&UpdateContext,input:&crate::personal_price_library::CopyPriceLibraryRequest)->Result<Vec<crate::personal_price_library::PersonalPriceRecord>,String>{
    use crate::personal_price_library::PersonalPriceRecord;
    let months=match &input.month{Some(m)=>vec![m.clone()],None=>(1..=12).map(|m|format!("{}-{m:02}",input.year)).collect()};
    let mut records=Vec::new();
    let mut dims=std::collections::BTreeMap::new();
    for(k,v)in [("city",&input.filter.city),("userCategory",&input.filter.user_category),("userType",&input.filter.user_type),("billingMode",&input.filter.billing_mode),("voltageLevel",&input.filter.voltage_level)]{if let Some(v)=v{dims.insert(k.into(),Value::String(v.clone()));}}
    if let Some(tax)=input.filter.tax_included{dims.insert("taxIncluded".into(),Value::Bool(tax));}
    for month in months {
        if month.get(..4).and_then(|s|s.parse::<i64>().ok())!=Some(input.year){return Err("PRICE_LIBRARY_MONTH_OUTSIDE_FILTER".into());}
        let mut stmt=db.prepare("SELECT request_key FROM catalog_query_cache WHERE context_key=?1 AND json_extract(request_key,'$.catalogType')='geo-grid' AND json_extract(request_key,'$.priceAreaObjectId')=?2 AND json_extract(request_key,'$.month')=?3").map_err(|e|e.to_string())?;
        let keys=stmt.query_map(params![context.key()?,input.price_area_object_id,month],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
        let mut geo=None;
        for key in keys {
            let q:Query=serde_json::from_str(&key).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
            let selected=q.dimensions.get("countyObjectId").or_else(||q.dimensions.get("cityObjectId")).or_else(||q.dimensions.get("provinceObjectId"));
            if selected.and_then(Value::as_str)!=Some(input.region_object_id.as_str()){continue;}
            let entry=read_for_package(db,context,&q,&input.source_package_id)?.ok_or("PRICE_LIBRARY_GEO_MISMATCH")?;
            if entry.package_id!=input.source_package_id || entry.response["status"]!="RESOLVED" {continue;}
            if geo.replace(entry).is_some(){return Err("PRICE_LIBRARY_GEO_MISMATCH".into());}
        }
        let geo=geo.ok_or("PRICE_LIBRARY_GEO_MISMATCH")?;
        if crate::catalog_package::scoped_installed_manifest(db,&context.scope)?.is_some_and(|m|m["formalRevision"].as_i64().is_some_and(|r|r>geo.formal_revision)){return Err("CATALOG_QUERY_REVISION_CHANGED".into());}
        for kind in ["tou-plans","proxy-tariffs"] {
            let q=Query{catalog_type:kind.into(),price_area_object_id:input.price_area_object_id.clone(),month:month.clone(),latest_valid_month:false,collection:false,navigation:false,dimensions:if kind=="tou-plans"{Default::default()}else{dims.clone()}};
            let mut all=q.clone();all.collection=kind=="proxy-tariffs";all.dimensions.clear();
            let entry=if kind=="proxy-tariffs" {match read_for_package(db,context,&all,&input.source_package_id)?{Some(e)=>Some(e),None=>read_for_package(db,context,&q,&input.source_package_id)?}} else {read_for_package(db,context,&q,&input.source_package_id)?}.ok_or("PRICE_LIBRARY_SELECTION_CHANGED")?;
            if entry.package_id!=input.source_package_id || entry.formal_revision!=geo.formal_revision {return Err("CATALOG_QUERY_REVISION_CHANGED".into());}
            let rows=if let Some(items)=entry.response["items"].as_array(){items.iter().filter(|r|dimension_match(&dims,&r["dimensions"])).collect::<Vec<_>>()}else{vec![&entry.response]};
            for row in rows {
            match row["status"].as_str(){Some("MISSING"|"STOPPED")=>continue,Some("RESOLVED")=>{},_=>return Err("PRICE_LIBRARY_SELECTION_CHANGED".into())}
            let record=&row["record"];
            if !matches!(record["release"]["schemaVersion"].as_str(),Some("3.0.0"|"4.0.0")){return Err("PRICE_LIBRARY_FORMAL_RELEASE_NOT_CURRENT".into());}
            let mut data=record["data"].clone();
            if kind=="tou-plans"{let number=month[5..].parse::<u64>().map_err(|_|"PRICE_LIBRARY_MONTH_INVALID")?;
                data["periods"]=Value::Array(data["periods"].as_array().ok_or("PRICE_LIBRARY_TOU_PERIODS_INVALID")?.iter().filter(|p|p["month"].as_u64()==Some(number)).cloned().collect());}
            records.push(PersonalPriceRecord{catalog_type:kind.into(),month:month.clone(),source_release:record["release"].clone(),data});
            }
        }
    }
    Ok(records)
}
fn dimension_match(dimensions:&std::collections::BTreeMap<String,Value>,data:&Value)->bool{
    dimensions.iter().all(|(k,v)|["city","gridZone","capacityBand"].contains(&k.as_str())||data[k]==*v)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;use serde_json::json;
    pub(crate) fn residential_response()->Value{
        let mut record=crate::residential_tariff::test_record(0);record["projection"]=json!("business-1");
        record["dataOrigin"]=json!({"kind":"SOURCE_REVIEW","readyForProductionImport":false});record["data"].as_object_mut().unwrap().remove("provenance");
        for key in ["createdAt","createdBy","publishedAt","publishedBy"]{record["release"].as_object_mut().unwrap().remove(key);}
        record["release"]["sourceRefs"][0].as_object_mut().unwrap().remove("locator");
        json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":record["data"]["priceAreaObjectId"],"billingPeriod":"2024-01","status":"RESOLVED","record":record})
    }
    #[test]fn catalog_query_residential_cache_preserves_exact_conditions_and_project_reopen(){
        let response=residential_response();let record=&response["record"];let mut q=query();q.catalog_type="retail-tou-tariffs".into();q.month="2024-01".into();q.price_area_object_id=record["data"]["priceAreaObjectId"].as_str().unwrap().into();
        q.dimensions.insert("voltageKv".into(),json!("0.220"));q.dimensions.insert("timeOfUse".into(),json!(false));q.dimensions.insert("regionObjectId".into(),json!("00000000-0000-4000-8000-000000000009"));
        let path=std::env::temp_dir().join(format!("yhc-resident-query-{}.sqlite3",uuid::Uuid::new_v4()));let mut db=crate::working_draft::open_database(&path).unwrap();
        store(&mut db,&context(),&q,&head(),response.clone(),&head()).expect("original residential schema and exact monthly response");
        let mut selection=json!({"source":"PLATFORM","packageId":"a".repeat(64)});for key in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{selection[key]=record["release"][key].clone();}
        use sha2::{Digest,Sha256};selection["contentHash"]=json!(format!("{:x}",Sha256::digest(record["data"].to_string().as_bytes())));selection["data"]=record["data"].clone();selection["business"]=json!({"projection":"business-1","formalRevision":10,"record":record});
        selection["selectionContext"]=json!({"countryCode":"CN","month":q.month,"targetPriceAreaObjectId":q.price_area_object_id,"sourcePriceAreaObjectId":q.price_area_object_id});
        selection["residential"]=json!({"record":record,"formalRevision":10,"voltageKv":"0.220","timeOfUse":false,"priceAreaReference":crate::residential_tariff::price_area_reference(record,&q.month).unwrap()});
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let mut geo_record=example["chunks"]["geo-grid.json"]["records"].as_array().unwrap().iter().find(|r|r["release"]["categoryCode"]=="REGION_PRICE_AREA_BINDING").unwrap().clone();
        geo_record["release"]["businessMonth"]=json!("2023-01");geo_record["release"]["validFrom"]=json!("2023-01-01T00:00:00Z");geo_record["data"]["priceAreaObjectId"]=json!(q.price_area_object_id);
        let mut gq=geo_query();gq.month=q.month.clone();gq.price_area_object_id=q.price_area_object_id.clone();gq.dimensions.insert("provinceObjectId".into(),q.dimensions["regionObjectId"].clone());
        let mut gr=geo_response();gr["projection"]=json!("business-1");gr["countryCode"]=json!("CN");gr["simulationMonth"]=json!(q.month);gr["priceAreaObjectId"]=json!(q.price_area_object_id);gr["bindingReleaseId"]=geo_record["release"]["releaseId"].clone();gr["record"]=geo_record.clone();
        store(&mut db,&context(),&gq,&head(),gr,&head()).unwrap();
        let mut geo=json!({"source":"PLATFORM","packageId":"a".repeat(64)});for key in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{geo[key]=geo_record["release"][key].clone();}
        geo["data"]=geo_record["data"].clone();geo["contentHash"]=json!(format!("{:x}",Sha256::digest(geo_record["data"].to_string().as_bytes())));geo["business"]=json!({"projection":"business-1","formalRevision":10,"record":geo_record});geo["selectionContext"]=json!({"countryCode":"CN","month":q.month,"targetPriceAreaObjectId":q.price_area_object_id,"sourcePriceAreaObjectId":q.price_area_object_id,"selectedRegionObjectId":gq.dimensions["provinceObjectId"]});
        let next=json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"resident exact","projectName":"","geoSelection":geo,"touSelection":null,"tariffSelection":null,"retailSelection":selection,"residentialOverrides":null});
        crate::catalog_access::verify_new_selections(&db,&next,None,&gate(context())).expect("original save verifies authenticated exact cache");
        for(pointer,value)in [("/retailSelection/residential/voltageKv",json!("0.230")),("/retailSelection/residential/timeOfUse",json!(true)),("/geoSelection/selectionContext/selectedRegionObjectId",json!("00000000-0000-4000-8000-000000000010"))]{let mut forged=next.clone();*forged.pointer_mut(pointer).unwrap()=value;assert!(crate::catalog_access::verify_new_selections(&db,&forged,None,&gate(context())).is_err(),"{pointer}");}
        let content:crate::working_draft::DraftContent=serde_json::from_value(next).unwrap();let saved=crate::working_draft::save_unassigned_content(&mut db,None,&content).unwrap();
        let mut wrong=response.clone();wrong["countryCode"]=json!("VN");assert!(store(&mut db,&context(),&q,&head(),wrong,&head()).is_err());
        drop(db);let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,&context(),&q).unwrap().unwrap().response,response);assert_eq!(crate::working_draft::open_active_unassigned_content(&db).unwrap().unwrap(),saved);
        let mut other=q.clone();other.dimensions.insert("voltageKv".into(),json!("0.230"));assert!(read(&db,&context(),&other).unwrap().is_none());assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        drop(db);std::fs::remove_file(path).unwrap();
    }
    fn context()->UpdateContext{serde_json::from_value(json!({"environment":"local","origin":"http://127.0.0.1:18205","subjectId":"00000000-0000-4000-8000-000000000001","scope":{"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF"]}})).unwrap()}
    pub(crate) fn query()->Query{serde_json::from_value(json!({"catalogType":"tou-plans","priceAreaObjectId":"00000000-0000-4000-8000-000000000012","month":"2026-01","dimensions":{}})).unwrap()}
    fn head()->Value{let targets:Vec<_>=["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"].iter().map(|kind|json!({"key":format!("{kind}.json"),"catalogType":kind,"currentVersion":10,"contentDigest":"b".repeat(64),"chunkSha256":"c".repeat(64),"changed":false,"availability":"AVAILABLE"})).collect();json!({"packageId":"a".repeat(64),"formalRevision":10,"settings":{"revision":1,"startupDelayMinutes":10,"checkMode":"EVERY_STARTUP","intervalDays":null},"targets":targets})}
    fn response()->Value{json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":query().price_area_object_id,"simulationMonth":"2026-01","status":"MISSING","record":null})}
    fn db()->Connection{let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}
    #[test]fn catalog_query_latest_month_reopens_with_exact_revision_and_distinct_request_key(){
        let q:Query=serde_json::from_value(json!({"catalogType":"proxy-tariffs","priceAreaObjectId":query().price_area_object_id,"latestValidMonth":true,"collection":true,"dimensions":{"voltageLevel":"35千伏"}})).expect("explicit latest selector without month");
        let value=json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":q.price_area_object_id,"latestValidMonth":true,"simulationMonth":"2026-05","selection":"EXPLICIT_REQUIRED","items":[]});
        let path=std::env::temp_dir().join(format!("yhc-latest-month-{}.sqlite3",uuid::Uuid::new_v4()));
        {let mut db=crate::working_draft::open_database(&path).unwrap();store(&mut db,&context(),&q,&head(),value.clone(),&head()).unwrap();
        let mut wrong=value.clone();wrong["latestValidMonth"]=json!(false);assert!(store(&mut db,&context(),&q,&head(),wrong,&head()).is_err());}
        let db=crate::working_draft::open_initialized_database(&path).unwrap();let saved=read(&db,&context(),&q).unwrap().unwrap();
        assert_eq!(saved.response,value);assert_eq!(saved.formal_revision,10);
        let exact:Query=serde_json::from_value(json!({"catalogType":"proxy-tariffs","priceAreaObjectId":q.price_area_object_id,"month":"2026-05","collection":true,"dimensions":{"voltageLevel":"35千伏"}})).unwrap();
        assert!(read(&db,&context(),&exact).unwrap().is_none());
        let both:Query=serde_json::from_value(json!({"catalogType":"proxy-tariffs","priceAreaObjectId":q.price_area_object_id,"month":"2026-05","latestValidMonth":true,"collection":true,"dimensions":{}})).unwrap();assert!(normalized(&both,&context().scope).is_err());
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_accepts_exact_province_parented_district_for_original_resolver(){
        let mut q=query();q.catalog_type="geo-grid".into();q.price_area_object_id=String::new();
        q.dimensions.insert("provinceObjectId".into(),json!("00000000-0000-4000-8000-000000000003"));q.dimensions.insert("countyObjectId".into(),json!("00000000-0000-4000-8000-000000000009"));
        let checked=normalized(&q,&context().scope).expect("real resolver validates direct province ancestry without a fake city");assert!(!checked.dimensions.contains_key("cityObjectId"));
        q.dimensions.remove("provinceObjectId");assert!(normalized(&q,&context().scope).is_err());
    }
    #[test]fn catalog_query_retail_collection_has_its_own_country_keys_and_reopens_as_exact_local_hit(){
        let mut ctx=context();ctx.scope.country_code="VN".into();let mut q=query();q.catalog_type="retail-tou-tariffs".into();q.collection=true;
        let mut record:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/vn.json")).unwrap();
        record=record["chunks"]["retail-tou-tariffs.json"]["records"][0].clone();
        record["release"]["schemaVersion"]=json!("1.0.0");record["release"]["businessMonth"]=json!("2026-01");record["release"]["validFrom"]=json!("2026-01-01T00:00:00Z");
        record["data"]=json!({"countryCode":"VN","priceAreaObjectId":q.price_area_object_id,"priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","billingPeriod":"2026-01","usePurpose":"PRODUCTION","voltageBand":"LT_6_KV","voltageBandLabel":"Synthetic band","currency":"VND","energyUnit":"VND/kWh","taxIncluded":false,"rates":[{"tierCode":"PEAK","energyPrice":"0"},{"tierCode":"FLAT","energyPrice":"1987"},{"tierCode":"VALLEY","energyPrice":"1300"}]});
        let item=json!({"projection":"business-1","countryCode":"VN","priceAreaObjectId":q.price_area_object_id,"billingPeriod":q.month,"status":"RESOLVED","record":record,"dimensions":{"usePurpose":"PRODUCTION","voltageBand":"LT_6_KV"}});
        let value=json!({"projection":"business-1","countryCode":"VN","priceAreaObjectId":q.price_area_object_id,"simulationMonth":q.month,"selection":"EXPLICIT_REQUIRED","items":[item]});
        let path=std::env::temp_dir().join(format!("yhc-retail-query-{}.sqlite3",uuid::Uuid::new_v4()));
        {let mut db=crate::working_draft::open_database(&path).unwrap();store(&mut db,&ctx,&q,&head(),value.clone(),&head()).expect("retail has an independent bounded collection");
        let mut wrong=value.clone();wrong["items"][0]["dimensions"]["voltageBand"]=json!("OTHER");assert!(store(&mut db,&ctx,&q,&head(),wrong,&head()).is_err());}
        let db=crate::working_draft::open_initialized_database(&path).unwrap();let mut exact=q;exact.collection=false;exact.dimensions.insert("usePurpose".into(),json!("PRODUCTION"));exact.dimensions.insert("voltageBand".into(),json!("LT_6_KV"));
        let hit=read(&db,&ctx,&exact).unwrap().expect("exact consumer reuses retail collection after reopen");assert_eq!(hit.response["record"]["data"]["rates"][0]["energyPrice"],json!("0"));assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_cache_reopens_without_installing_or_recording_a_global_check(){
        let path=std::env::temp_dir().join(format!("yhc-query-{}.sqlite3",uuid::Uuid::new_v4()));assert!(!path.exists());
        {let mut db=crate::working_draft::open_database(&path).unwrap();store(&mut db,&context(),&query(),&head(),response(),&head()).expect("authenticated same-revision result");}
        let db=crate::working_draft::open_initialized_database(&path).unwrap();let result=read(&db,&context(),&query()).unwrap().expect("local result after reopen");
        assert_eq!(result.package_id,"a".repeat(64));assert_eq!(result.response,response());
        for table in ["platform_catalog_package","platform_catalog_active","catalog_update_state"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);}
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_navigation_reopens_real_options_without_a_fake_geo_installation(){
        let q:Query=serde_json::from_value(json!({"catalogType":"geo-grid","priceAreaObjectId":"","month":"2026-01","navigation":true,"dimensions":{}})).expect("original GEO options can be cached separately from a selected binding");
        let value=json!({"contractVersion":"2.0.0","countryCode":"CN","status":"RESOLVED","countries":[{"countryCode":"CN","displayName":"Synthetic country","regionObjectId":"00000000-0000-4000-8000-000000000001","regionReleaseId":"00000000-0000-4000-8000-000000000101"}],"regions":[{"regionObjectId":"00000000-0000-4000-8000-000000000002","regionReleaseId":"00000000-0000-4000-8000-000000000102","regionCode":"CN_TEST","displayName":"Synthetic province","level":"PROVINCE","parentRegionObjectId":"00000000-0000-4000-8000-000000000001"}],"priceAreas":[]});
        let path=std::env::temp_dir().join(format!("yhc-nav-{}.sqlite3",uuid::Uuid::new_v4()));
        {let mut db=crate::working_draft::open_database(&path).unwrap();store(&mut db,&context(),&q,&head(),value.clone(),&head()).unwrap();
        let mut wrong=value.clone();wrong["countryCode"]=json!("VN");assert!(store(&mut db,&context(),&q,&head(),wrong,&head()).is_err());
        let mut wrong=q.clone();wrong.catalog_type="tou-plans".into();wrong.price_area_object_id=query().price_area_object_id;assert!(normalized(&wrong,&context().scope).is_err());}
        let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,&context(),&q).unwrap().unwrap().response,value);
        for table in ["platform_catalog_package","catalog_update_state"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);}
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_cache_exact_keys_isolate_subject_country_area_month_and_category(){
        let mut db=db();store(&mut db,&context(),&query(),&head(),response(),&head()).unwrap();
        let mut other=context();other.subject_id="00000000-0000-4000-8000-000000000002".into();assert!(read(&db,&other,&query()).unwrap().is_none());
        other=context();other.scope.country_code="VN".into();assert!(read(&db,&other,&query()).unwrap().is_none());
        for change in 0..3{let mut q=query();match change{0=>q.month="2026-02".into(),1=>q.price_area_object_id="00000000-0000-4000-8000-000000000013".into(),_=>q.catalog_type="proxy-tariffs".into()};assert!(read(&db,&context(),&q).unwrap().is_none());}
    }
    #[test]fn catalog_query_cache_tou_does_not_use_enterprise_or_voltage_filters(){
        let mut q=query();q.dimensions.insert("voltageLevel".into(),json!("1-10千伏"));q.dimensions.insert("userCategory".into(),json!("工商业用电"));
        assert!(normalized(&q,&context().scope).unwrap().dimensions.is_empty());
        q.catalog_type="proxy-tariffs".into();assert_eq!(normalized(&q,&context().scope).unwrap().dimensions,q.dimensions);
        q.dimensions.insert("origin".into(),json!("https://example.com"));assert!(normalized(&q,&context().scope).is_err());
    }
    #[test]fn catalog_query_cache_revision_drift_and_wrong_response_preserve_previous(){
        let mut db=db();store(&mut db,&context(),&query(),&head(),response(),&head()).unwrap();let old=read(&db,&context(),&query()).unwrap();
        let mut changed=head();changed["formalRevision"]=json!(11);for t in changed["targets"].as_array_mut().unwrap(){t["currentVersion"]=json!(11);}assert!(store(&mut db,&context(),&query(),&head(),response(),&changed).is_err());
        for (field,value) in [("countryCode",json!("VN")),("priceAreaObjectId",json!("00000000-0000-4000-8000-000000000013")),("simulationMonth",json!("2026-02")),("projection",json!("legacy")),("status",json!("invented"))]{let mut wrong=response();wrong[field]=value;assert!(store(&mut db,&context(),&query(),&head(),wrong,&head()).is_err());}
        assert_eq!(read(&db,&context(),&query()).unwrap(),old);
    }
    #[test]fn catalog_query_cache_atomic_write_failure_preserves_old_row(){
        let mut db=db();store(&mut db,&context(),&query(),&head(),response(),&head()).unwrap();let old=read(&db,&context(),&query()).unwrap();
        db.execute_batch("CREATE TRIGGER fail_query BEFORE UPDATE ON catalog_query_cache BEGIN SELECT RAISE(ABORT,'owned test failure'); END;").unwrap();
        assert!(store(&mut db,&context(),&query(),&head(),response(),&head()).is_err());assert_eq!(read(&db,&context(),&query()).unwrap(),old);
    }
    #[test]fn catalog_query_cache_resolved_record_must_match_category_scope_area_and_business_month(){
        let mut db=db();let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let mut record=example["chunks"]["geo-grid.json"]["records"][0].clone();
        record["release"]["categoryCode"]=json!("TOU_PLAN");record["release"]["schemaVersion"]=json!("3.0.0");record["release"]["businessMonth"]=json!("2025-01");
        record["data"]=json!({"priceAreaObjectId":query().price_area_object_id,"priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","displayName":"Synthetic TOU cache fixture","applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[]});
        let mut good=response();good["status"]=json!("RESOLVED");good["record"]=record;
        // MISSING monthly periods are not a resolved result.
        assert!(store(&mut db,&context(),&query(),&head(),good.clone(),&head()).is_err());
        good["record"]["data"]["periods"]=json!([{"month":1,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]);
        crate::catalog_business::validate_record(&good["record"]).expect("real business-1 synthetic record schema");
        store(&mut db,&context(),&query(),&head(),good.clone(),&head()).expect("matching resolved record");
        for (key,value) in [("categoryCode",json!("ADMIN_REGION")),("status",json!("INACTIVE")),("businessMonth",json!("2026-02")),("businessEndMonth",json!("2026-01")),("stoppedFromMonth",json!("2026-01")),("scopeType",json!("OEM"))]{let mut bad=good.clone();bad["record"]["release"][key]=value;assert!(store(&mut db,&context(),&query(),&head(),bad,&head()).is_err(),"{key}");}
        let mut bad=good.clone();bad["record"]["data"]["priceAreaObjectId"]=json!("00000000-0000-4000-8000-000000000013");assert!(store(&mut db,&context(),&query(),&head(),bad,&head()).is_err());
        good["sourcePriceAreaObjectId"]=json!("00000000-0000-4000-8000-000000000013");good["record"]["data"]["priceAreaObjectId"]=good["sourcePriceAreaObjectId"].clone();
        store(&mut db,&context(),&query(),&head(),good,&head()).expect("explicit authentic TOU source mapping is retained");
    }
    fn selected_fixture(db:&mut Connection)->Value{
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();let mut record=example["chunks"]["geo-grid.json"]["records"][0].clone();
        record["release"]["categoryCode"]=json!("TOU_PLAN");record["release"]["schemaVersion"]=json!("3.0.0");record["release"]["businessMonth"]=json!("2025-01");
        record["data"]=json!({"priceAreaObjectId":query().price_area_object_id,"priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","displayName":"Synthetic TOU selection fixture","applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[{"month":1,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]});
        let mut value=response();value["status"]=json!("RESOLVED");value["record"]=record.clone();store(db,&context(),&query(),&head(),value,&head()).unwrap();
        let mut selection=json!({"source":"PLATFORM"});for key in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{selection[key]=record["release"][key].clone();}
        use sha2::{Digest,Sha256};selection["contentHash"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&record["data"]).unwrap())));selection["data"]=record["data"].clone();selection["business"]=json!({"projection":"business-1","formalRevision":10,"record":record});selection["packageId"]=json!("a".repeat(64));selection["selectionContext"]=json!({"countryCode":"CN","month":"2026-01","targetPriceAreaObjectId":query().price_area_object_id,"sourcePriceAreaObjectId":query().price_area_object_id});selection
    }
    struct Allowed(UpdateContext);
    impl crate::catalog_access::CatalogAccessProvider for Allowed{
        fn decide(&self,r:&Value)->Result<Value,String>{Ok(json!({"request":r,"decision":{"contractVersion":"1.0.0","kind":"DECISION","allowed":true,"reason":"ALLOWED_GRANT"}}))}
        fn query_context(&self,country:&str)->Result<Option<UpdateContext>,String>{if country!=self.0.scope.country_code{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}Ok(Some(self.0.clone()))}
    }
    fn gate(context:UpdateContext)->crate::catalog_access::CatalogAccess{crate::catalog_access::CatalogAccess(Some(std::sync::Arc::new(Allowed(context))))}
    fn geo_query()->Query{serde_json::from_value(json!({"catalogType":"geo-grid","priceAreaObjectId":query().price_area_object_id,"month":"2026-01","dimensions":{"provinceObjectId":"00000000-0000-4000-8000-000000000003"}})).unwrap()}
    fn geo_response()->Value{json!({"contractVersion":"2.0.0","status":"RESOLVED","provinceReleaseId":"00000000-0000-4000-8000-000000000103","cityReleaseId":null,"countyReleaseId":null,"priceAreaObjectId":query().price_area_object_id,"priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","bindingReleaseId":"00000000-0000-4000-8000-000000000113","origin":"PROVINCE_DEFAULT"})}
    #[test]fn catalog_query_city_negative_cache_is_revalidated_and_resolved_choice_reopens(){
        let mut db=db();let mut q=geo_query();q.dimensions.insert("cityObjectId".into(),json!("00000000-0000-4000-8000-000000000004"));
        let missing=json!({"contractVersion":"2.0.0","status":"AMBIGUOUS_MATCH","provinceReleaseId":null,"cityReleaseId":null,"countyReleaseId":null,"priceAreaObjectId":null,"priceAreaReleaseId":null,"bindingReleaseId":null,"origin":null});
        store_current(&mut db,&context(),&q,&head(),missing,&head()).unwrap();assert!(read_current(&db,&context(),&q).unwrap().is_none());
        let mut resolved=geo_response();resolved["cityReleaseId"]=json!("00000000-0000-4000-8000-000000000104");resolved["origin"]=json!("COMBINATION");
        store_current(&mut db,&context(),&q,&head(),resolved.clone(),&head()).unwrap();assert_eq!(read_current(&db,&context(),&q).unwrap().unwrap().response,resolved);
    }
    #[test]fn catalog_query_first_geo_without_known_area_saves_and_reopens_exact_binding(){
        let path=std::env::temp_dir().join(format!("yhc-first-geo-{}.sqlite3",uuid::Uuid::new_v4()));
        let mut db=crate::working_draft::open_database(&path).unwrap();
        let mut q=geo_query();q.price_area_object_id.clear();q.dimensions.insert("provinceObjectId".into(),json!("00000000-0000-4000-8000-000000000002"));q.dimensions.insert("catalogType".into(),json!("proxy-tariffs"));
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let record=example["chunks"]["geo-grid.json"]["records"].as_array().unwrap().iter().find(|r|r["release"]["categoryCode"]=="REGION_PRICE_AREA_BINDING").unwrap().clone();
        let mut response=geo_response();response["provinceReleaseId"]=json!("00000000-0000-4000-8000-000000000102");response["priceAreaObjectId"]=record["data"]["priceAreaObjectId"].clone();response["priceAreaReleaseId"]=json!("00000000-0000-4000-8000-000000000111");response["bindingReleaseId"]=record["release"]["releaseId"].clone();response["record"]=record.clone();response["countryCode"]=json!("CN");response["simulationMonth"]=json!(q.month);response["projection"]=json!("business-1");
        store(&mut db,&context(),&q,&head(),response.clone(),&head()).expect("initial exact administrative query does not require an unknown target UUID");
        for (field,value) in [("countryCode",json!("VN")),("simulationMonth",json!("2026-02")),("bindingReleaseId",json!("00000000-0000-4000-8000-000000000199")),("projection",json!("legacy"))] {
            let mut wrong=response.clone();wrong[field]=value;
            assert!(store(&mut db,&context(),&q,&head(),wrong,&head()).is_err(),"{field}");
        }
        let mut no_record=response.clone();no_record["record"]=Value::Null;
        assert!(store(&mut db,&context(),&q,&head(),no_record,&head()).is_err());
        let mut price=q.clone();price.catalog_type="proxy-tariffs".into();price.dimensions.clear();
        assert!(normalized(&price,&context().scope).is_err(),"only first GEO may have an unknown target");
        for status in ["MISSING","STOPPED","NO_EFFECTIVE_RELEASE","AMBIGUOUS_MATCH"] {
            let mut unresolved=response.clone();unresolved["status"]=json!(status);unresolved["record"]=Value::Null;unresolved["priceAreaObjectId"]=Value::Null;
            store(&mut db,&context(),&q,&head(),unresolved,&head()).expect("retain the provider's real negative selection state");
        }
        store(&mut db,&context(),&q,&head(),response,&head()).unwrap();
        let mut selection=json!({"source":"PLATFORM"});for key in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{selection[key]=record["release"][key].clone();}
        use sha2::{Digest,Sha256};selection["contentHash"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&record["data"]).unwrap())));selection["data"]=record["data"].clone();selection["business"]=json!({"projection":"business-1","formalRevision":10,"record":record});selection["packageId"]=json!("a".repeat(64));selection["selectionContext"]=json!({"countryCode":"CN","month":"2026-01","targetPriceAreaObjectId":record["data"]["priceAreaObjectId"],"sourcePriceAreaObjectId":record["data"]["priceAreaObjectId"],"selectedRegionObjectId":q.dimensions["provinceObjectId"]});
        let next=json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"first geo","projectName":"","geoSelection":selection,"touSelection":null,"tariffSelection":null,"retailSelection":null,"residentialOverrides":null});
        crate::catalog_access::verify_new_selections(&db,&next,None,&gate(context())).expect("original new-selection checks trust only the authenticated same-path binding");
        let content:crate::working_draft::DraftContent=serde_json::from_value(next.clone()).unwrap();
        let saved=crate::working_draft::save_unassigned_content(&mut db,None,&content).unwrap();
        let mut forged=next.clone();forged["geoSelection"]["selectionContext"]["selectedRegionObjectId"]=json!("00000000-0000-4000-8000-000000000004");
        assert!(crate::catalog_access::verify_new_selections(&db,&forged,None,&gate(context())).is_err());
        drop(db);let reopened=crate::working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(crate::working_draft::open_active_unassigned_content(&reopened).unwrap().unwrap(),saved);
        assert!(read(&reopened,&context(),&q).unwrap().is_some());assert_eq!(reopened.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        drop(reopened);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_geo_resolution_retains_exact_backend_binding_without_fake_manifest(){
        let mut db=db();let entry=store(&mut db,&context(),&geo_query(),&head(),geo_response(),&head()).expect("existing bounded GEO resolver response");
        assert_eq!(entry.response["bindingReleaseId"],"00000000-0000-4000-8000-000000000113");
        assert_eq!(read(&db,&context(),&geo_query()).unwrap(),Some(entry));
        let mut wrong=geo_response();wrong["priceAreaObjectId"]=json!("00000000-0000-4000-8000-000000000013");assert!(store(&mut db,&context(),&geo_query(),&head(),wrong,&head()).is_err());
        let mut wrong=geo_response();wrong["bindingReleaseId"]=Value::Null;assert!(store(&mut db,&context(),&geo_query(),&head(),wrong,&head()).is_err());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
    fn copy_fixture(db:&mut Connection)->crate::personal_price_library::CopyPriceLibraryRequest{
        let selected=selected_fixture(db);store(db,&context(),&geo_query(),&head(),geo_response(),&head()).unwrap();
        let mut q=query();q.catalog_type="proxy-tariffs".into();store(db,&context(),&q,&head(),response(),&head()).unwrap();
        serde_json::from_value(json!({"sourcePackageId":"a".repeat(64),"regionObjectId":"00000000-0000-4000-8000-000000000003","priceAreaObjectId":q.price_area_object_id,"year":2026,"month":"2026-01","displayName":"Synthetic personal cache","filter":{},"selected":[{"catalogType":"tou-plans","releaseId":selected["releaseId"],"month":"2026-01"}]})).unwrap()
    }
    #[test]fn catalog_query_geo_genuine_missing_is_cached_without_invented_binding(){
        let mut db=db();let missing=json!({"contractVersion":"2.0.0","countryCode":"CN","status":"MISSING","provinceReleaseId":null,"cityReleaseId":null,"countyReleaseId":null,"priceAreaObjectId":null,"priceAreaReleaseId":null,"bindingReleaseId":null,"origin":null});
        store(&mut db,&context(),&geo_query(),&head(),missing.clone(),&head()).expect("backend genuine MISSING is not an adapter failure");
        assert_eq!(read(&db,&context(),&geo_query()).unwrap().unwrap().response,missing);
        let mut copy=copy_fixture(&mut db);store(&mut db,&context(),&geo_query(),&head(),missing,&head()).unwrap();
        assert!(crate::personal_price_library::copy_price_library_authenticated(&mut db,&copy,&gate(context())).is_err());
        copy.selected.clear();assert_eq!(db.query_row("SELECT count(*) FROM personal_price_copy",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
    pub(crate) fn tariff_collection_fixture()->(Query,Value){
        let mut q=query();q.catalog_type="proxy-tariffs".into();q.collection=true;
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let base=example["chunks"]["geo-grid.json"]["records"][0].clone();let mut items=Vec::new();
        for(n,voltage)in ["1-10千伏","35千伏"].iter().enumerate(){let mut record=base.clone();
            record["release"]["categoryCode"]=json!("PROXY_TARIFF");record["release"]["schemaVersion"]=json!("3.0.0");record["release"]["businessMonth"]=json!(q.month);
            record["release"]["releaseId"]=json!(format!("00000000-0000-4000-8000-{:012}",201+n));record["release"]["objectId"]=json!(format!("00000000-0000-4000-8000-{:012}",211+n));
            record["data"]=json!({"priceAreaObjectId":q.price_area_object_id,"priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","provinceCode":"TEST","agencyPurchasePriceCnyPerKwh":"0","pendingAgencyPriceText":null,"otherAreaMonthCategoryText":null,"city":null,"gridZone":null,"userCategory":"工商业用电","userType":"常规代理购电","voltageLevel":voltage,"billingMode":"两部制","capacityBand":null,"billingPeriod":q.month,"touPlanReleaseId":null,"currency":"CNY","energyUnit":"KWH","taxIncluded":true,"rates":[{"tierCode":"FLAT","energyPrice":"0"}],"components":[],"capacityPriceCnyPerKvaMonth":null,"demandPriceCnyPerKwMonth":"0","priceComponent":null,"dataStatus":"AVAILABLE"});
            record["data"]["pendingComponentCodes"]=json!([]);
            crate::catalog_business::validate_record(&record).unwrap();
            let dimensions=json!({"userCategory":"工商业用电","userType":"常规代理购电","voltageLevel":voltage,"billingMode":"两部制","taxIncluded":true,"priceComponent":null});
            items.push(json!({"projection":"business-1","priceAreaObjectId":q.price_area_object_id,"simulationMonth":q.month,"status":"RESOLVED","record":record,"dimensions":dimensions}));
        }
        let response=json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":q.price_area_object_id,"simulationMonth":q.month,"selection":"EXPLICIT_REQUIRED","items":items});(q,response)
    }
    #[test]fn catalog_query_collection_retains_full_set_and_authenticated_exact_selection(){
        let mut db=db();let(q,value)=tariff_collection_fixture();
        store(&mut db,&context(),&q,&head(),value.clone(),&head()).expect("bounded classified collection");
        let mut selection=selected_fixture(&mut db);let record=value["items"][1]["record"].clone();
        for key in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{selection[key]=record["release"][key].clone();}
        selection["data"]=record["data"].clone();selection["business"]["record"]=record;
        let found=find_selection(&db,&context(),"proxy-tariffs",&selection,None).unwrap().expect("original save validation can find second exact collection item");
        assert_eq!(found.response["record"],selection["business"]["record"]);
        let mut wrong=value.clone();wrong["items"][1]["simulationMonth"]=json!("2026-02");assert!(store(&mut db,&context(),&q,&head(),wrong,&head()).is_err());
        assert_eq!(read(&db,&context(),&q).unwrap().unwrap().response,value);
    }
    #[test]fn catalog_query_collection_personal_copy_keeps_current_filtered_set_not_first_item(){
        let mut db=db();let mut input=copy_fixture(&mut db);let(q,value)=tariff_collection_fixture();
        store(&mut db,&context(),&q,&head(),value.clone(),&head()).unwrap();
        for item in value["items"].as_array().unwrap(){input.selected.push(serde_json::from_value(json!({"catalogType":"proxy-tariffs","releaseId":item["record"]["release"]["releaseId"],"month":q.month})).unwrap());}
        let full=crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).expect("all current unfiltered items");assert_eq!(full.records.len(),3);
        input.filter.voltage_level=Some("35千伏".into());input.selected.remove(1);
        let filtered=crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).expect("same explicitly filtered set");assert_eq!(filtered.records.len(),2);assert_eq!(filtered.records[1].data["voltageLevel"],"35千伏");
        input.selected.pop();assert!(crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).is_err());
    }
    #[test]fn catalog_query_personal_copy_preserves_submitted_month_order(){
        let mut db=db();let mut input=copy_fixture(&mut db);
        let record=read(&db,&context(),&query()).unwrap().unwrap().response["record"].clone();
        input.month=None;input.selected.clear();
        for number in 1..=12 {
            let month=format!("2026-{number:02}");let mut q=query();q.month=month.clone();
            let mut value=response();value["simulationMonth"]=json!(month);value["status"]=json!("RESOLVED");value["record"]=record.clone();
            value["record"]["data"]["periods"]=json!([{"month":number,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]);
            store(&mut db,&context(),&q,&head(),value,&head()).unwrap();
            let mut geo=geo_query();geo.month=month.clone();store(&mut db,&context(),&geo,&head(),geo_response(),&head()).unwrap();
            q.catalog_type="proxy-tariffs".into();let mut missing=response();missing["simulationMonth"]=json!(month);store(&mut db,&context(),&q,&head(),missing,&head()).unwrap();
            input.selected.push(serde_json::from_value(json!({"catalogType":"tou-plans","releaseId":record["release"]["releaseId"],"month":month})).unwrap());
        }
        input.selected.reverse();
        let saved=crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).unwrap();
        assert_eq!(saved.records.iter().map(|r|r.month.as_str()).collect::<Vec<_>>(),vec!["2026-12","2026-11","2026-10","2026-09","2026-08","2026-07","2026-06","2026-05","2026-04","2026-03","2026-02","2026-01"]);
        assert_eq!(saved.records[0].data["periods"][0]["month"],12);
        assert_eq!(saved.records[11].data["periods"][0]["month"],1);
    }
    #[test]fn catalog_query_personal_scope_last_write_failure_rolls_back_copy(){
        let mut db=db();let input=copy_fixture(&mut db);
        let before=crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).unwrap();
        let cache:Vec<(String,String,String)>=db.prepare("SELECT context_key,request_key,response_json FROM catalog_query_cache ORDER BY request_key").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap().map(Result::unwrap).collect();
        db.execute_batch("CREATE TRIGGER fail_personal_scope BEFORE INSERT ON personal_price_copy_source_scope BEGIN SELECT RAISE(ABORT,'synthetic scope write failure'); END;").unwrap();
        assert!(crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).unwrap_err().contains("synthetic scope write failure"));
        assert_eq!(crate::personal_price_library::read_personal_price_copy(&db,&before.copy_id).unwrap(),Some(before));
        for table in ["personal_price_copy","personal_price_copy_source_scope"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),1);}
        let after:Vec<(String,String,String)>=db.prepare("SELECT context_key,request_key,response_json FROM catalog_query_cache ORDER BY request_key").unwrap().query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap().map(Result::unwrap).collect();
        assert_eq!(after,cache);
    }
    #[test]fn catalog_query_personal_copy_reopens_and_selects_after_source_cache_changes(){
        let path=std::env::temp_dir().join(format!("yhc-query-personal-{}.sqlite3",uuid::Uuid::new_v4()));
        let copy={let mut db=crate::working_draft::open_database(&path).unwrap();let input=copy_fixture(&mut db);
            crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).expect("copy exact authenticated monthly result without installed national package")};
        let mut db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(copy.records.len(),1);assert_eq!(copy.records[0].month,"2026-01");
        assert_eq!(crate::personal_price_library::read_personal_price_copy(&db,&copy.copy_id).unwrap(),Some(copy.clone()));
        db.execute("DELETE FROM catalog_query_cache",[]).unwrap();
        let r=&copy.records[0];let release=&r.source_release;use sha2::{Digest,Sha256};
        let mut selection=json!({"source":"PERSONAL","copyId":copy.copy_id,"copyRevision":1,"packageId":copy.source_package_id,"priceAreaObjectId":copy.price_area_object_id,"month":r.month,"sourceRelease":release,"data":r.data,"contentHash":format!("{:x}",Sha256::digest(serde_json::to_vec(&r.data).unwrap()))});
        for k in ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]{selection[k]=release[k].clone();}
        crate::catalog_access::verify_new_selections(&db,&json!({"countryCode":"CN","geoSelection":null,"touSelection":selection}),None,&gate(context())).expect("personal source scope survives query cache replacement");
        assert!(crate::catalog_access::verify_new_selections(&db,&json!({"countryCode":"VN","geoSelection":null,"touSelection":selection}),None,&gate(context())).is_err());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        crate::personal_price_library::delete_personal_price_copy(&mut db,&copy.copy_id,1).unwrap();drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]fn catalog_query_personal_copy_rejects_incomplete_or_other_scope_selection(){
        let mut db=db();let input=copy_fixture(&mut db);
        crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(context())).expect("positive control");
        let count=db.query_row("SELECT count(*) FROM personal_price_copy",[],|r|r.get::<_,i64>(0)).unwrap();
        let mut other=context();other.subject_id="00000000-0000-4000-8000-000000000002".into();assert!(crate::personal_price_library::copy_price_library_authenticated(&mut db,&input,&gate(other)).is_err());
        for mode in 0..5{let mut bad=input.clone();match mode{0=>bad.month=Some("2026-02".into()),1=>bad.region_object_id="00000000-0000-4000-8000-000000000004".into(),2=>bad.price_area_object_id="00000000-0000-4000-8000-000000000013".into(),3=>bad.month=None,_=>bad.selected[0].release_id="00000000-0000-4000-8000-000000000099".into()};assert!(crate::personal_price_library::copy_price_library_authenticated(&mut db,&bad,&gate(context())).is_err());}
        assert_eq!(db.query_row("SELECT count(*) FROM personal_price_copy",[],|r|r.get::<_,i64>(0)).unwrap(),count);
    }
    #[test]fn catalog_query_selection_accepts_exact_authenticated_cache_without_complete_package(){
        let mut db=db();let selection=selected_fixture(&mut db);let next=json!({"countryCode":"CN","geoSelection":null,"touSelection":selection});
        crate::catalog_access::verify_new_selections(&db,&next,None,&gate(context())).expect("new exact selection needs no fabricated installed package");
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        crate::catalog_access::verify_new_selections(&db,&next,Some(&next),&crate::catalog_access::CatalogAccess::default()).unwrap();
    }
    #[test]fn catalog_query_selection_rejects_ui_tampering_cross_month_area_subject_and_country(){
        let mut db=db();let selection=selected_fixture(&mut db);let good=json!({"countryCode":"CN","geoSelection":null,"touSelection":selection});
        crate::catalog_access::verify_new_selections(&db,&good,None,&gate(context())).unwrap();
        for mode in 0..7{let mut bad=good.clone();match mode{0=>bad["touSelection"]["data"]["displayName"]=json!("UI forged value"),1=>bad["touSelection"]["packageId"]=json!("e".repeat(64)),2=>bad["touSelection"]["business"]["formalRevision"]=json!(11),3=>bad["touSelection"]["selectionContext"]["month"]=json!("2026-02"),4=>bad["touSelection"]["selectionContext"]["targetPriceAreaObjectId"]=json!("00000000-0000-4000-8000-000000000013"),5=>bad["touSelection"]["selectionContext"]["sourcePriceAreaObjectId"]=json!("00000000-0000-4000-8000-000000000013"),_=>bad["countryCode"]=json!("VN")};assert!(crate::catalog_access::verify_new_selections(&db,&bad,None,&gate(context())).is_err(),"mode {mode}");}
        let mut other=context();other.subject_id="00000000-0000-4000-8000-000000000002".into();assert!(crate::catalog_access::verify_new_selections(&db,&good,None,&gate(other)).is_err());
        assert!(crate::catalog_access::verify_new_selections(&db,&good,None,&crate::catalog_access::CatalogAccess::default()).is_err());
    }
    fn fix033_head(revision:i64,package:&str,digest:&str)->Value{
        let mut value=head();value["formalRevision"]=json!(revision);value["packageId"]=json!(package.repeat(64));
        for target in value["targets"].as_array_mut().unwrap(){target["currentVersion"]=json!(revision);target["contentDigest"]=json!(digest.repeat(64));}value
    }
    fn fix033_observe(db:&mut Connection,context:&UpdateContext,value:&Value){
        crate::catalog_update::save_update_settings(db,context,&serde_json::from_value(value["settings"].clone()).unwrap()).unwrap();
        db.execute("UPDATE catalog_update_state SET classified_head_json=?2 WHERE context_key=?1",params![context.key().unwrap(),value.to_string()]).unwrap();
    }
    fn fix033_single()->(Query,Value){
        let(mut query,collection)=tariff_collection_fixture();query.collection=false;let value=collection["items"][0].clone();
        query.dimensions=value["dimensions"].as_object().unwrap().iter().filter(|(_,v)|!v.is_null()).map(|(k,v)|(k.clone(),v.clone())).collect();(query,value)
    }
    #[test]fn cache_fix033_same_digest_reconfirms_missing_stopped_and_exact_record_without_writing(){
        for status in ["RESOLVED","MISSING","STOPPED","UNRESOLVED","AMBIGUOUS_MATCH"]{
            let mut db=db();let(query,mut value)=fix033_single();value["status"]=json!(status);if status!="RESOLVED"{value["record"]=Value::Null;}
            let old=fix033_head(17963,"a","b");let current=fix033_head(17965,"c","b");
            let raw=store(&mut db,&context(),&query,&old,value.clone(),&old).unwrap();fix033_observe(&mut db,&context(),&current);
            let writes=db.total_changes();let entry=read_current(&db,&context(),&query).unwrap().unwrap();
            assert_eq!(entry.package_id,"c".repeat(64));assert_eq!(entry.formal_revision,17965);assert_eq!(entry.response,value);
            assert_eq!(read(&db,&context(),&query).unwrap(),Some(raw));assert_eq!(db.total_changes(),writes);
            assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        }
    }
    #[test]fn cache_fix033_changed_or_unverifiable_old_category_is_not_current(){
        for mode in 0..3{
            let mut db=db();let(query,value)=fix033_single();let old=fix033_head(17963,"a","b");
            let current=fix033_head(17965,"c",if mode==0{"d"}else{"b"});
            let raw=store(&mut db,&context(),&query,&old,value,&old).unwrap();fix033_observe(&mut db,&context(),&current);
            if mode>0{db.execute("UPDATE catalog_query_cache SET head_json=?1",[if mode==1{"{}".into()}else{let mut h=old["targets"][2].clone();h["currentVersion"]=json!(17962);h.to_string()}]).unwrap();}
            assert!(read_current(&db,&context(),&query).unwrap().is_none());assert_eq!(read(&db,&context(),&query).unwrap(),Some(raw));
        }
    }
    #[test]fn cache_fix033_current_collection_can_replace_stale_exact_but_old_collection_cannot_bypass(){
        let mut db=db();let(query,value)=fix033_single();let old=fix033_head(17963,"a","b");let current=fix033_head(17965,"c","d");
        store(&mut db,&context(),&query,&old,value,&old).unwrap();fix033_observe(&mut db,&context(),&current);
        let(all,mut collection)=tariff_collection_fixture();collection["items"][0]["record"]["data"]["agencyPurchasePriceCnyPerKwh"]=json!("0.77");
        store(&mut db,&context(),&all,&old,collection.clone(),&old).unwrap();assert!(read_current(&db,&context(),&query).unwrap().is_none());
        store(&mut db,&context(),&all,&current,collection.clone(),&current).unwrap();
        let entry=read_current(&db,&context(),&query).unwrap().unwrap();assert_eq!(entry.formal_revision,17965);assert_eq!(entry.response,collection["items"][0]);
        assert_eq!(entry.response["record"]["data"]["agencyPurchasePriceCnyPerKwh"],"0.77");
        assert_eq!(read(&db,&context(),&query).unwrap().unwrap().formal_revision,17963);
    }
    #[test]fn cache_fix033_collection_confirmation_preserves_missing_ambiguity_and_exact_dimensions(){
        let mut db=db();let(all,collection)=tariff_collection_fixture();let old=fix033_head(17963,"a","b");let current=fix033_head(17965,"c","b");
        store(&mut db,&context(),&all,&old,collection.clone(),&old).unwrap();fix033_observe(&mut db,&context(),&current);
        let(mut exact,_)=fix033_single();let entry=read_current(&db,&context(),&exact).unwrap().unwrap();assert_eq!(entry.response,collection["items"][0]);assert_eq!(entry.formal_revision,17965);
        exact.dimensions.insert("voltageLevel".into(),json!("35千伏"));assert_eq!(read_current(&db,&context(),&exact).unwrap().unwrap().response,collection["items"][1]);
        exact.dimensions.insert("voltageLevel".into(),json!("220千伏"));assert_eq!(read_current(&db,&context(),&exact).unwrap().unwrap().response["status"],"MISSING");
        exact.dimensions.clear();assert_eq!(read_current(&db,&context(),&exact).unwrap().unwrap().response["status"],"AMBIGUOUS_MATCH");
    }
    #[test]fn cache_fix033_known_identity_conflicts_and_malformed_current_head_are_not_relabelled(){
        for mode in 0..3{
            let mut db=db();let(query,value)=fix033_single();let old=fix033_head(if mode==1{17966}else{17965},"a","b");let mut current=fix033_head(17965,"c","b");
            if mode==2{current["targets"][0]["contentDigest"]=json!("malformed");}
            store(&mut db,&context(),&query,&old,value,&old).unwrap();fix033_observe(&mut db,&context(),&current);
            assert!(read_current(&db,&context(),&query).is_err());assert_eq!(read(&db,&context(),&query).unwrap().unwrap().package_id,"a".repeat(64));
        }
    }
    #[test]fn cache_fix033_no_observation_keeps_truthful_offline_identity_and_context_isolation(){
        let mut db=db();let(query,value)=fix033_single();let old=fix033_head(17963,"a","b");let raw=store(&mut db,&context(),&query,&old,value,&old).unwrap();
        let changes=db.total_changes();assert_eq!(read_current(&db,&context(),&query).unwrap(),Some(raw.clone()));assert_eq!(db.total_changes(),changes);
        fix033_observe(&mut db,&context(),&fix033_head(17965,"c","b"));
        for mode in 0..5{let mut other=context();match mode{0=>other.scope.country_code="VN".into(),1=>other.subject_id="00000000-0000-4000-8000-000000000002".into(),2=>other.origin="http://127.0.0.1:18206".into(),3=>other.environment="staging".into(),_=>{other.scope.scope_type="OEM".into();other.scope.owner_oem_id=Some("00000000-0000-4000-8000-000000000003".into());}}
            assert!(!matches!(read_current(&db,&other,&query),Ok(Some(_))),"scope mode {mode}");}
        assert_eq!(read(&db,&context(),&query).unwrap(),Some(raw));
    }
    #[test]fn cache_fix033_observation_store_is_atomic_and_never_moves_backwards(){
        let mut db=db();let(query,value)=fix033_single();let known=fix033_head(17965,"c","b");let original=store_current(&mut db,&context(),&query,&known,value.clone(),&known).unwrap();
        for incoming in [fix033_head(17963,"a","b"),fix033_head(17965,"d","b"),fix033_head(17965,"c","d")]{
            assert!(store_current(&mut db,&context(),&query,&incoming,value.clone(),&incoming).is_err());assert_eq!(current_head(&db,&context()).unwrap(),Some(known.clone()));assert_eq!(read(&db,&context(),&query).unwrap(),Some(original.clone()));}
        db.execute_batch("CREATE TRIGGER fix033_head_failure BEFORE UPDATE OF classified_head_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'SYNTHETIC_HEAD_FAILURE'); END;").unwrap();
        let next=fix033_head(17966,"e","b");assert!(store_current(&mut db,&context(),&query,&next,value,&next).is_err());
        assert_eq!(current_head(&db,&context()).unwrap(),Some(known));assert_eq!(read(&db,&context(),&query).unwrap(),Some(original));assert!(db.is_autocommit());
    }
    #[test]fn cache_fix033_observation_does_not_acknowledge_updates_or_overwrite_settings(){
        let mut db=db();let(query,value)=fix033_single();let old=fix033_head(17963,"a","b");let next=fix033_head(17965,"c","d");
        store_current(&mut db,&context(),&query,&old,value.clone(),&old).unwrap();let initial=crate::catalog_update::read_update_state(&db,&context()).unwrap();assert_eq!(initial.last_successful_check_ms,None);assert!(initial.changed_categories.is_empty());
        db.execute("UPDATE catalog_update_state SET last_successful_check_ms=42,changed_categories_json='[\"TOU_PERIOD\"]',applied_independent_heads_json='{\"sentinel\":true}',settings_json=json_set(settings_json,'$.revision',7)",[]).unwrap();
        store_current(&mut db,&context(),&query,&next,value,&next).unwrap();let state=crate::catalog_update::read_update_state(&db,&context()).unwrap();
        assert_eq!(state.settings.unwrap().revision,7);assert_eq!(state.last_successful_check_ms,Some(42));assert_eq!(state.changed_categories,vec!["TOU_PERIOD"]);
        assert_eq!(db.query_row("SELECT applied_independent_heads_json FROM catalog_update_state",[],|r|r.get::<_,String>(0)).unwrap(),"{\"sentinel\":true}");
    }
    #[test]fn cache_fix033_current_confirmation_does_not_invalidate_historical_exact_selection(){
        let mut db=db();let selection=selected_fixture(&mut db);let original=read(&db,&context(),&query()).unwrap().unwrap();
        fix033_observe(&mut db,&context(),&fix033_head(11,"d","b"));
        assert_eq!(find_selection(&db,&context(),"tou-plans",&selection,None).unwrap(),Some(original));
        let content:crate::working_draft::DraftContent=serde_json::from_value(json!({"schemaVersion":4,"countryCode":"CN","projectName":"Historical exact","objectiveText":"","geoSelection":null,"touSelection":selection,"tariffSelection":null,"retailSelection":null})).unwrap();
        let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();let saved=crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&content).unwrap();
        assert_eq!(read_current(&db,&context(),&query()).unwrap().unwrap().formal_revision,11);
        assert_eq!(crate::working_draft::open_working_draft(&db,&project.project_id).unwrap(),Some(saved));
    }
    #[test]fn cache_fix033_current_adoption_saves_exact_project_value_without_rewriting_history(){
        let mut db=db();let previous=selected_fixture(&mut db);fix033_observe(&mut db,&context(),&fix033_head(11,"d","b"));
        let current=read_current(&db,&context(),&query()).unwrap().unwrap();let mut selected=previous.clone();selected["packageId"]=json!(current.package_id);selected["business"]["formalRevision"]=json!(11);
        let next=json!({"schemaVersion":4,"countryCode":"CN","projectName":"Current confirmed selection","objectiveText":"","geoSelection":null,"touSelection":selected,"tariffSelection":null,"retailSelection":null});
        crate::catalog_access::verify_new_selections(&db,&next,None,&gate(context())).expect("a current identity confirmed by the exact authenticated head must remain adoptable");
        let content:crate::working_draft::DraftContent=serde_json::from_value(next.clone()).unwrap();let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        let saved=crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&content).unwrap();assert_eq!(crate::working_draft::open_working_draft(&db,&project.project_id).unwrap(),Some(saved));
        for field in ["data","releaseId","contentHash"]{let mut forged=next.clone();forged["touSelection"][field]=json!("forged");assert!(crate::catalog_access::verify_new_selections(&db,&forged,None,&gate(context())).is_err());}
        assert!(find_selection(&db,&context(),"tou-plans",&previous,None).unwrap().is_some());assert_eq!(read(&db,&context(),&query()).unwrap().unwrap().formal_revision,10);
    }
    #[test]fn cache_fix033_current_adoption_personal_copy_preserves_existing_copy_and_source_values(){
        let mut db=db();let mut request=copy_fixture(&mut db);let old=crate::personal_price_library::copy_price_library_authenticated(&mut db,&request,&gate(context())).unwrap();
        fix033_observe(&mut db,&context(),&fix033_head(11,"d","b"));request.source_package_id="d".repeat(64);
        let current=crate::personal_price_library::copy_price_library_authenticated(&mut db,&request,&gate(context())).expect("head-confirmed current selection can still be copied personally");
        assert_eq!(current.source_package_id,"d".repeat(64));assert_eq!(current.records,old.records);assert_eq!(crate::personal_price_library::read_personal_price_copy(&db,&old.copy_id).unwrap(),Some(old));
        assert_eq!(read(&db,&context(),&query()).unwrap().unwrap().formal_revision,10);
    }
    #[test]fn catalog_query_project_and_unassigned_drafts_reopen_exact_existing_format(){
        // Integration characterization of the original save/read functions. The
        // source-gate behavior earned its RED/GREEN above; no second draft writer.
        let path=std::env::temp_dir().join(format!("yhc-query-draft-{}.sqlite3",uuid::Uuid::new_v4()));assert!(!path.exists());
        let (project_id,saved,scratch)={let mut db=crate::working_draft::open_database(&path).unwrap();let selection=selected_fixture(&mut db);
            let input=json!({"schemaVersion":4,"countryCode":"CN","projectName":"Synthetic query draft","objectiveText":"","geoSelection":null,"touSelection":selection,"tariffSelection":null,"retailSelection":null});
            let content:crate::working_draft::DraftContent=serde_json::from_value(input).unwrap();
            crate::catalog_access::verify_new_selections(&db,&serde_json::to_value(&content).unwrap(),None,&gate(context())).unwrap();
            let project=crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
            let saved=crate::working_draft::save_working_draft(&mut db,&project.project_id,None,&content).unwrap();
            let scratch=crate::working_draft::save_unassigned_content(&mut db,None,&content).unwrap();(project.project_id,saved,scratch)};
        let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::working_draft::open_working_draft(&db,&project_id).unwrap(),Some(saved));
        assert_eq!(crate::working_draft::open_active_unassigned_content(&db).unwrap(),Some(scratch));
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);std::fs::remove_file(path).unwrap();
    }
}


#[cfg(test)] mod model_reference_tests {
 use super::*; use serde_json::json;
 fn ctx()->UpdateContext { UpdateContext{environment:"local".into(),origin:"http://127.0.0.1:18205".into(),subject_id:"00000000-0000-4000-8000-000000000001".into(),scope:crate::loopback_access::Profile::named("local").unwrap().scope("CN")} }
 fn db()->Connection { let c=Connection::open_in_memory().unwrap();c.execute_batch("CREATE TABLE catalog_query_cache(context_key TEXT NOT NULL,request_key TEXT NOT NULL,formal_revision INTEGER NOT NULL,response_json TEXT NOT NULL,head_json TEXT NOT NULL,PRIMARY KEY(context_key,request_key));").unwrap();c }
 fn head(n:u64)->Value{json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":n})}
 #[test] fn mirror_is_exact_scoped_and_integrity_checked() {
  let c=db();let x=ctx();let q=reference_query("mechanism-prices",Some("00000000-0000-4000-8000-000000000002")).unwrap();let body=json!({"contractVersion":"1.0.0","formalRevision":3,"records":[]});
  assert!(read_reference(&c,&x,&q).unwrap().is_none());
  write_reference(&c,&x,&q,&head(3),&body,&head(3)).unwrap();
  assert_eq!(read_reference(&c,&x,&q).unwrap().unwrap().1,body);
  let mut other=x.clone();other.subject_id="00000000-0000-4000-8000-000000000003".into();assert!(read_reference(&c,&other,&q).unwrap().is_none());
  assert!(write_reference(&c,&x,&q,&head(3),&body,&head(4)).is_err());
  assert_eq!(reference_queries(&c,&x,"MECHANISM_PRICE").unwrap().len(),1);
  c.execute("UPDATE catalog_query_cache SET response_json=json_set(response_json,'$.response.formalRevision',4)",[]).unwrap();assert!(read_reference(&c,&x,&q).is_err());
 }
 #[test] fn reference_scope_and_empty_publication_are_not_inferred() {
  let mut q=reference_query("esg-market-references",None).unwrap();let x=ctx();assert!(normalized(&q,&x.scope).is_ok());
  q.month="2026-01".into();assert!(normalized(&q,&x.scope).is_err());
  assert!(reference_query("mechanism-prices",None).is_err());
  assert!(reference_query("mechanism-prices",Some("bad")).is_err());
  let mut denied=x.scope;denied.feature_codes=vec!["GEO_GRID".into()];assert!(normalized(&reference_query("esg-market-references",None).unwrap(),&denied).is_err());
 }
}

// Authenticated model-reference mirrors reuse the query table, never package truth.
pub(crate) fn reference_category(kind:&str)->Option<&'static str>{match kind{"mechanism-prices"=>Some("MECHANISM_PRICE"),"esg-market-references"=>Some("ESG_MARKET_REFERENCE"),"proxy-tariff-rules"=>Some("PROXY_TARIFF_RULE"),_=>None}}
pub(crate) fn reference_query(kind:&str,region:Option<&str>)->Result<Query,String>{
 if reference_category(kind).is_none()||kind=="mechanism-prices"&&region.is_none()||region.is_some_and(|r|uuid::Uuid::parse_str(r).is_err()){return Err("CATALOG_QUERY_SCOPE_INVALID".into());}
 let mut dimensions=std::collections::BTreeMap::new();if let Some(r)=region{dimensions.insert("regionObjectId".into(),Value::String(r.into()));}
 Ok(Query{catalog_type:kind.into(),price_area_object_id:String::new(),month:String::new(),latest_valid_month:false,collection:false,navigation:false,dimensions})
}
pub(crate) fn validate_reference_body(context:&UpdateContext,q:&Query,body:&Value)->Result<(),String>{
 normalized(q,&context.scope)?;
 let region=q.dimensions.get("regionObjectId").and_then(Value::as_str);
 match q.catalog_type.as_str(){"mechanism-prices"=>crate::mechanism_prices::validate(body,&context.scope.country_code,region.ok_or("CATALOG_QUERY_SCOPE_INVALID")?),"esg-market-references"=>crate::esg_market_references::validate(body,&context.scope.country_code,region),"proxy-tariff-rules"=>crate::proxy_tariff_rules::validate(body,&context.scope.country_code,region),_=>Err("CATALOG_QUERY_CATEGORY_INVALID".into())}
}
fn reference_digest(v:&Value)->Result<String,String>{use sha2::{Digest,Sha256};Ok(format!("{:x}",Sha256::digest(serde_json::to_vec(v).map_err(|e|e.to_string())?)))}
pub(crate) fn read_reference(db:&Connection,context:&UpdateContext,q:&Query)->Result<Option<(Value,Value)>,String>{
 normalized(q,&context.scope)?;let feature=reference_category(&q.catalog_type).ok_or("CATALOG_QUERY_CATEGORY_INVALID")?;
 let row:Option<(i64,String,String)>=db.query_row("SELECT formal_revision,response_json,head_json FROM catalog_query_cache WHERE context_key=?1 AND request_key=?2",params![context.key()?,serde_json::to_string(q).map_err(|e|e.to_string())?],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 let Some((revision,raw,head))=row else{return Ok(None)};
 let mut v:Value=serde_json::from_str(&raw).map_err(|_|"MODEL_REFERENCE_CACHE_INVALID")?;let h:Value=serde_json::from_str(&head).map_err(|_|"MODEL_REFERENCE_CACHE_INVALID")?;
 crate::catalog_update::validate_independent_head(feature,&context.scope.country_code,&h)?;
 if v.as_object().is_none_or(|o|o.len()!=3)||v["kind"]!="MODEL_REFERENCE_MIRROR_V1"||v["responseSha256"]!=reference_digest(&v["response"])?||h["formalRevision"]!=revision||v["response"]["formalRevision"]!=revision{return Err("MODEL_REFERENCE_CACHE_INVALID".into());}
 validate_reference_body(context,q,&v["response"])?;Ok(Some((h,v["response"].take())))
}
pub(crate) fn write_reference(db:&Connection,context:&UpdateContext,q:&Query,before:&Value,body:&Value,after:&Value)->Result<(),String>{
 validate_reference_body(context,q,body)?;let feature=reference_category(&q.catalog_type).ok_or("CATALOG_QUERY_CATEGORY_INVALID")?;
 crate::catalog_update::validate_independent_head(feature,&context.scope.country_code,before)?;
 if before!=after||body["formalRevision"]!=before["formalRevision"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
 let value=serde_json::json!({"kind":"MODEL_REFERENCE_MIRROR_V1","responseSha256":reference_digest(body)?,"response":body});
 db.execute("INSERT INTO catalog_query_cache(context_key,request_key,formal_revision,response_json,head_json) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(context_key,request_key) DO UPDATE SET formal_revision=excluded.formal_revision,response_json=excluded.response_json,head_json=excluded.head_json",params![context.key()?,serde_json::to_string(q).map_err(|e|e.to_string())?,before["formalRevision"].as_i64().ok_or("CATALOG_UPDATE_HEADS_INVALID")?,value.to_string(),before.to_string()]).map_err(|e|e.to_string())?;Ok(())
}
pub(crate) fn reference_queries(db:&Connection,context:&UpdateContext,feature:&str)->Result<Vec<Query>,String>{
 let kind=match feature{"MECHANISM_PRICE"=>"mechanism-prices","ESG_MARKET_REFERENCE"=>"esg-market-references","PROXY_TARIFF_RULE"=>"proxy-tariff-rules",_=>return Err("CATALOG_QUERY_CATEGORY_INVALID".into())};
 let mut s=db.prepare("SELECT request_key FROM catalog_query_cache WHERE context_key=?1 AND json_extract(request_key,'$.catalogType')=?2 ORDER BY request_key").map_err(|e|e.to_string())?;
 let rows=s.query_map(params![context.key()?,kind],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
 rows.into_iter().map(|r|{let q:Query=serde_json::from_str(&r).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;normalized(&q,&context.scope)}).collect()
}


#[cfg(test)]mod proxy_rule_mirror_tests{
 use super::*;use serde_json::json;
 #[test]fn proxy_rule_mirror_first_install_reopen_and_no_cross_account(){
  let c=Connection::open_in_memory().unwrap();c.execute_batch("CREATE TABLE catalog_query_cache(context_key TEXT NOT NULL,request_key TEXT NOT NULL,formal_revision INTEGER NOT NULL,response_json TEXT NOT NULL,head_json TEXT NOT NULL,PRIMARY KEY(context_key,request_key));").unwrap();
  let x=UpdateContext{environment:"local".into(),origin:"http://127.0.0.1:18205".into(),subject_id:"00000000-0000-4000-8000-000000000001".into(),scope:crate::loopback_access::Profile::named("local").unwrap().scope("CN")};
  let q=reference_query("proxy-tariff-rules",None).unwrap();assert_eq!(q.feature().unwrap(),"PROXY_TARIFF");
  let h=json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":7});
  let b=json!({"contractVersion":"1.0.0","countryCode":"CN","regionObjectId":null,"formalRevision":7,"records":[]});
  assert!(read_reference(&c,&x,&q).unwrap().is_none());write_reference(&c,&x,&q,&h,&b,&h).unwrap();
  assert_eq!(read_reference(&c,&x,&q).unwrap().unwrap().1,b);
  assert_eq!(reference_queries(&c,&x,"PROXY_TARIFF_RULE").unwrap().len(),1);
  let mut other=x.clone();other.subject_id="00000000-0000-4000-8000-000000000002".into();assert!(read_reference(&c,&other,&q).unwrap().is_none());
  let mut bad=b.clone();bad["countryCode"]=json!("VN");assert!(write_reference(&c,&x,&q,&h,&bad,&h).is_err());
  let mut denied=x.clone();denied.scope.feature_codes=vec!["TOU_PERIOD".into()];assert!(read_reference(&c,&denied,&q).is_err());
  c.execute("UPDATE catalog_query_cache SET response_json=json_set(response_json,'$.response.formalRevision',8)",[]).unwrap();assert!(read_reference(&c,&x,&q).is_err());
 }
}
