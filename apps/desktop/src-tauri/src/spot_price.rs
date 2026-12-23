//! Indexed local realtime prices. Platform replicas and personal files never share writes.

use rusqlite::{params,Connection,OptionalExtension,Transaction};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};

fn text<'a>(value:&'a Value,key:&str)->Result<&'a str,String>{
    value[key].as_str().ok_or_else(||format!("SPOT_FIELD_INVALID:{key}"))
}
fn encode(value:&Value)->Result<String,String>{serde_json::to_string(value).map_err(|_|"SPOT_JSON_INVALID".into())}
fn month_slots(month:&str)->Result<usize,String>{
    if !month_valid(month){return Err("SPOT_COMPACT_INVALID".into());}
    let year=month[..4].parse::<u32>().map_err(|_|"SPOT_COMPACT_INVALID")?;
    let m=month[5..].parse::<u32>().map_err(|_|"SPOT_COMPACT_INVALID")?;
    Ok(match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2=>if year%4==0&&(year%100!=0||year%400==0){29}else{28},_=>0}*24)
}
pub(crate) fn compact_for_consumer(record:&Value)->Result<Value,String>{
    if record["data"].get("hourly").is_some(){validate_record(record)?;}
    let original=&record["data"];let mut data=serde_json::Map::new();
    for key in ["nodeId","countryCode","regionObjectId","displayName","sourceKind","sourceSha256","inputSha256","billingPeriod","energyUnit","policyVersion","rounding","summary"]{
        if let Some(value)=original.get(key){data.insert(key.into(),value.clone());}
    }
    if let Some(hours)=original["hourly"].as_array(){
        let month=text(original,"billingPeriod")?;let slots=month_slots(month)?;
        let mut prices=vec![Value::Null;slots];let mut bands=vec![Value::Null;slots];
        for row in hours{let stamp=text(row,"timestamp")?;let day=stamp[8..10].parse::<usize>().map_err(|_|"SPOT_COMPACT_INVALID")?;let hour=stamp[11..13].parse::<usize>().map_err(|_|"SPOT_COMPACT_INVALID")?;
            let index=(day-1)*24+hour;prices[index]=row["priceCnyPerKwh"].clone();bands[index]=row["band"].clone();}
        data.insert("curve".into(),json!({"start":format!("{month}-01T00:00:00"),"stepMinutes":60,"slots":slots,"prices":prices,"bands":bands}));
    }else if let Some(curve)=original.get("curve"){
        data.insert("curve".into(),curve.clone());
    }
    let mut release=record["release"].clone();release.as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("sourceRefs");
    let mut result=json!({"representation":"SPOT_MONTH_COMPACT_V1","release":release,"data":data});
    result["representationSha256"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&result).map_err(|_|"SPOT_COMPACT_INVALID")?)));
    validate_compact_record(&result)?;Ok(result)
}
pub(crate) fn validate_compact_record(record:&Value)->Result<(),String>{
    if record["representation"]!="SPOT_MONTH_COMPACT_V1"{return Err("SPOT_COMPACT_INVALID".into());}
    let mut body=record.clone();body.as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("representationSha256");
    if record["representationSha256"]!=format!("{:x}",Sha256::digest(serde_json::to_vec(&body).map_err(|_|"SPOT_COMPACT_INVALID")?)){return Err("SPOT_COMPACT_HASH_MISMATCH".into());}
    let data=&record["data"];let month=text(data,"billingPeriod")?;let slots=month_slots(month)?;
    if !uuid(text(data,"nodeId")?)||!uuid(text(data,"regionObjectId")?)||text(data,"countryCode")?.len()!=2||!text(data,"countryCode")?.bytes().all(|c|c.is_ascii_uppercase())
        ||data["energyUnit"]!="CNY/kWh"||data["policyVersion"]!="SPOT_BANDING_V1"||data["rounding"]!="HALF_UP_6"
        ||!matches!(text(data,"sourceKind")?,"SIMULATED_REFERENCE"|"CLEANED_REFERENCE"|"USER_UPLOADED")||text(data,"displayName")?.trim().is_empty(){return Err("SPOT_COMPACT_INVALID".into());}
    for key in ["sourceSha256","inputSha256"]{let hash=text(data,key)?;if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err("SPOT_COMPACT_INVALID".into());}}
    validate_release_identity(record)?;
    let summary=&data["summary"];let bands=summary["bands"].as_array().ok_or("SPOT_COMPACT_INVALID")?;
    if summary["yearMonth"]!=month||bands.len()!=5||!money_valid(&summary["minimumPriceCnyPerKwh"])||!money_valid(&summary["maximumPriceCnyPerKwh"])
        ||summary["sourceHourCount"].as_u64().is_none()||summary["missingHourCount"].as_u64().is_none(){return Err("SPOT_COMPACT_INVALID".into());}
    for (index,band) in bands.iter().enumerate(){let count=band["sourceHourCount"].as_u64().ok_or("SPOT_COMPACT_INVALID")?;
        if band["band"]!=index+1||band["durationMinutes"].as_u64()!=count.checked_mul(60)||!money_valid(&band["averagePriceCnyPerKwh"]){return Err("SPOT_COMPACT_INVALID".into());}}
    if let Some(curve)=data.get("curve"){
        let prices=curve["prices"].as_array().ok_or("SPOT_COMPACT_INVALID")?;let groups=curve["bands"].as_array().ok_or("SPOT_COMPACT_INVALID")?;
        if curve["start"]!=format!("{month}-01T00:00:00")||curve["stepMinutes"]!=60||curve["slots"]!=slots||prices.len()!=slots||groups.len()!=slots||data.get("hourly").is_some(){return Err("SPOT_COMPACT_INVALID".into());}
        for (price,band) in prices.iter().zip(groups){if !money_valid(price)||(price.is_null()&&!band.is_null())||(!price.is_null()&&!band.as_u64().is_some_and(|b|(1..=5).contains(&b))){return Err("SPOT_COMPACT_INVALID".into());}}
    }
    Ok(())
}
pub(crate) fn scope_key(scope:&crate::catalog_access::ContentScope)->Result<String,String>{
    scope.validate()?;if !scope.feature_codes.iter().any(|f|f=="REALTIME_TARIFF"){return Err("SPOT_SCOPE_REQUIRED".into());}
    encode(&json!({"countryCode":scope.country_code,"ownerOemId":scope.owner_oem_id,"scopeType":scope.scope_type}))
}
fn record_scope(record:&Value)->Result<String,String>{
    let release=&record["release"];let country=text(&record["data"],"countryCode")?;
    let scope=crate::catalog_access::ContentScope{country_code:country.into(),scope_type:text(release,"scopeType")?.into(),owner_oem_id:release["ownerOemId"].as_str().map(str::to_owned),feature_codes:vec!["REALTIME_TARIFF".into()]};scope_key(&scope)
}
fn ensure_not_removed(db:&Connection,key:&str,node:&str)->Result<(),String>{
    let removed:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM platform_spot_removed_node WHERE scope_key=?1 AND node_id=?2)",params![key,node],|r|r.get(0)).map_err(|e|e.to_string())?;
    if removed{Err("SPOT_NODE_REMOVED".into())}else{Ok(())}
}
pub(crate) fn seed_portable(db: &mut Connection, scope: &crate::catalog_access::ContentScope, records: &[Value]) -> Result<(), String> {
    if records.is_empty() { return Ok(()); }
    let key = scope_key(scope)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS portable_spot_seed(scope_key TEXT PRIMARY KEY)")
        .map_err(|e| e.to_string())?;
    let started: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM portable_spot_seed WHERE scope_key=?1)
        OR EXISTS(SELECT 1 FROM platform_spot_month WHERE scope_key=?1)
        OR EXISTS(SELECT 1 FROM platform_spot_navigation WHERE scope_key=?1)
        OR EXISTS(SELECT 1 FROM platform_spot_removed_node WHERE scope_key=?1)", [&key], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if !started {
        for record in records {
            if record["release"]["status"] != "PUBLISHED" { return Err("SPOT_PORTABLE_RELEASE_INVALID".into()); }
            store_cached_month(&tx, scope, record)?;
        }
    }
    tx.execute("INSERT OR IGNORE INTO portable_spot_seed VALUES(?1)", [&key]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub(crate) fn save_cached_month(db:&mut Connection,scope:&crate::catalog_access::ContentScope,record:&Value)->Result<(),String>{
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    store_cached_month(&tx,scope,record)?;
    tx.commit().map_err(|e|e.to_string())
}

fn store_cached_month(tx:&Transaction,scope:&crate::catalog_access::ContentScope,record:&Value)->Result<(),String>{
    validate_compact_record(record)?;if record["data"].get("curve").is_none(){return Err("SPOT_CURVE_REQUIRED".into());}
    let key=scope_key(scope)?;if record_scope(record)?!=key{return Err("SPOT_SCOPE_MISMATCH".into());}
    let data=&record["data"];let node=text(data,"nodeId")?;let month=text(data,"billingPeriod")?;
    ensure_not_removed(&tx,&key,node)?;
    let current:Option<(String,String)>=tx.query_row("SELECT release_id,record_json FROM platform_spot_month WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,month],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
    if let Some((id,raw))=&current{
        if record["release"]["releaseId"]!=*id{return Err("SPOT_VERSION_CONFLICT".into());}
        // A name-only catalog update intentionally keeps the release identity.
        // Compare current metadata in this same write transaction; the curve
        // itself may be newly downloaded, so it is not a metadata conflict.
        let mut before=compact_for_consumer(&decode(raw.clone())?)?;let mut incoming=record.clone();
        before["data"].as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("curve");
        incoming["data"].as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("curve");
        if before["release"]!=incoming["release"]||before["data"]!=incoming["data"]{return Err("SPOT_VERSION_CONFLICT".into());}
    }
    if current.is_none(){let known:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM platform_spot_navigation n,json_each(n.region_ids_json) r WHERE n.scope_key=?1 AND r.value=?2)",params![key,text(data,"regionObjectId")?],|r|r.get(0)).map_err(|e|e.to_string())?;if known{return Err("SPOT_VERSION_CONFLICT".into());}}
    tx.execute("INSERT INTO platform_spot_month(scope_key,package_id,node_id,business_month,release_id,country_code,region_object_id,record_json) VALUES (?1,NULL,?2,?3,?4,?5,?6,?7) ON CONFLICT(scope_key,node_id,business_month) DO UPDATE SET package_id=NULL,release_id=excluded.release_id,country_code=excluded.country_code,region_object_id=excluded.region_object_id,record_json=excluded.record_json",
        params![key,node,month,text(&record["release"],"releaseId")?,scope.country_code,text(data,"regionObjectId")?,encode(record)?]).map_err(|e|e.to_string())?;
    tx.execute("DELETE FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,month]).map_err(|e|e.to_string())?;
    Ok(())
}
pub(crate) fn read_cached_month(db:&Connection,scope:&crate::catalog_access::ContentScope,node:&str,month:&str,expected:Option<&str>)->Result<Option<Value>,String>{
    if !uuid(node)||!month_valid(month){return Err("SPOT_QUERY_INVALID".into());}let key=scope_key(scope)?;ensure_not_removed(db,&key,node)?;
    let raw:Option<String>=db.query_row("SELECT record_json FROM platform_spot_month WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,month],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(raw)=raw else{return Ok(None)};let mut record=decode(raw)?;
    if expected.is_some_and(|release|record["release"]["releaseId"]!=release){return Err("SPOT_VERSION_CONFLICT".into());}
    if record.get("representation").is_some(){validate_compact_record(&record)?;return if record["data"].get("curve").is_some(){Ok(Some(compact_for_consumer(&record)?))}else{Ok(None)};}
    let mut statement=db.prepare("SELECT payload_json FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3 ORDER BY timestamp").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![key,node,month],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    record["data"]["hourly"]=json!(rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect::<Result<Vec<_>,String>>()?);
    Ok(Some(compact_for_consumer(&record)?))
}
pub(crate) fn navigation_etag(db:&Connection,scope:&crate::catalog_access::ContentScope,regions:&[String])->Result<Option<String>,String>{
    let key=scope_key(scope)?;if regions.is_empty()||regions.len()>3||regions.iter().any(|r|!uuid(r)){return Err("SPOT_QUERY_INVALID".into());}
    let row:Option<(String,String)>=db.query_row("SELECT region_ids_json,etag FROM platform_spot_navigation WHERE scope_key=?1 AND selected_region_id=?2",params![key,regions[0]],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
    match row{Some((chain,etag)) if chain==encode(&json!(regions))?=>Ok(Some(etag)),Some(_)=>Err("SPOT_REGION_PARENT_CHANGED".into()),None=>Ok(None)}
}
pub(crate) fn navigation_state(db:&Connection,scope:&crate::catalog_access::ContentScope,regions:&[String])->Result<String,String>{
    let key=scope_key(scope)?;if regions.is_empty()||regions.len()>3||regions.iter().any(|r|!uuid(r)){return Err("SPOT_QUERY_INVALID".into());}
    let chain=encode(&json!(regions))?;
    let mut months=db.prepare("SELECT node_id,business_month,release_id FROM platform_spot_month WHERE scope_key=?1 AND region_object_id IN (SELECT value FROM json_each(?2)) ORDER BY node_id,business_month").map_err(|e|e.to_string())?;
    let month_rows=months.query_map(params![key,chain],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
    let mut navigation=db.prepare("SELECT selected_region_id,region_ids_json,etag FROM platform_spot_navigation WHERE scope_key=?1 AND EXISTS(SELECT 1 FROM json_each(region_ids_json) r WHERE r.value IN (SELECT value FROM json_each(?2))) ORDER BY selected_region_id").map_err(|e|e.to_string())?;
    let nav_rows=navigation.query_map(params![key,chain],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
    Ok(format!("{:x}",Sha256::digest(encode(&json!([month_rows,nav_rows]))?.as_bytes())))
}
pub(crate) fn save_navigation(db:&mut Connection,scope:&crate::catalog_access::ContentScope,regions:&[String],etag:&str,records:&[Value],previous:Option<&str>,previous_state:&str)->Result<(),String>{
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    write_navigation(&tx,scope,regions,etag,records,previous,previous_state)?;
    tx.commit().map_err(|e|e.to_string())
}
pub(crate) fn write_navigation(tx:&Connection,scope:&crate::catalog_access::ContentScope,regions:&[String],etag:&str,records:&[Value],previous:Option<&str>,previous_state:&str)->Result<(),String>{
    let key=scope_key(scope)?;if regions.is_empty()||regions.len()>3||regions.iter().any(|r|!uuid(r))||etag.is_empty()||etag.len()>200{return Err("SPOT_NAVIGATION_INVALID".into());}
    let mut seen=std::collections::HashSet::new();
    for record in records{validate_compact_record(record)?;let data=&record["data"];if data.get("curve").is_some()||record_scope(record)?!=key||!regions.iter().any(|r|data["regionObjectId"]==*r)||!seen.insert((text(data,"nodeId")?,text(data,"billingPeriod")?)){return Err("SPOT_NAVIGATION_INVALID".into());}}
    if navigation_etag(&tx,scope,regions)?.as_deref()!=previous||navigation_state(&tx,scope,regions)?!=previous_state{return Err("SPOT_STALE_NAVIGATION".into());}
    let existing:Vec<(String,String,String)>={let mut statement=tx.prepare("SELECT node_id,business_month,record_json FROM platform_spot_month WHERE scope_key=?1 AND region_object_id IN (SELECT value FROM json_each(?2))").map_err(|e|e.to_string())?;let rows=statement.query_map(params![key,encode(&json!(regions))?],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|e|e.to_string())?;rows.collect::<Result<_,_>>().map_err(|e|e.to_string())?};
    for (node,month,_) in &existing{if !seen.contains(&(node.as_str(),month.as_str())){tx.execute("DELETE FROM platform_spot_month WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,month]).map_err(|e|e.to_string())?;}}
    for record in records{let data=&record["data"];let node=text(data,"nodeId")?;ensure_not_removed(&tx,&key,node)?;
        if let Some((_,_,raw))=existing.iter().find(|(id,month,_)|id==node&&data["billingPeriod"]==*month){let mut before=decode(raw.clone())?;before["data"].as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("curve");if compact_for_consumer(&before)?==*record{continue;}}
        tx.execute("INSERT INTO platform_spot_month(scope_key,package_id,node_id,business_month,release_id,country_code,region_object_id,record_json) VALUES (?1,NULL,?2,?3,?4,?5,?6,?7) ON CONFLICT(scope_key,node_id,business_month) DO UPDATE SET package_id=NULL,release_id=excluded.release_id,record_json=excluded.record_json",params![key,node,text(data,"billingPeriod")?,text(&record["release"],"releaseId")?,scope.country_code,text(data,"regionObjectId")?,encode(record)?]).map_err(|e|e.to_string())?;
        tx.execute("DELETE FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,text(data,"billingPeriod")?]).map_err(|e|e.to_string())?;
    }
    tx.execute("INSERT INTO platform_spot_navigation(scope_key,selected_region_id,region_ids_json,etag) VALUES (?1,?2,?3,?4) ON CONFLICT(scope_key,selected_region_id) DO UPDATE SET region_ids_json=excluded.region_ids_json,etag=excluded.etag",params![key,regions[0],encode(&json!(regions))?,etag]).map_err(|e|e.to_string())?;
    Ok(())
}
fn decode(value:String)->Result<Value,String>{serde_json::from_str(&value).map_err(|_|"SPOT_LOCAL_DATA_INVALID".into())}
fn uuid(value:&str)->bool{uuid::Uuid::parse_str(value).is_ok()}
fn month_valid(value:&str)->bool{
    value.len()==7&&value.is_ascii()&&value.as_bytes()[4]==b'-'
        &&value[..4].parse::<u32>().is_ok_and(|y|y>0)
        &&value[5..].parse::<u32>().is_ok_and(|m|(1..=12).contains(&m))
}
fn money_valid(value:&Value)->bool{
    if value.is_null(){return true;}
    let Some(text)=value.as_str() else{return false};let text=text.strip_prefix('-').unwrap_or(text);
    let Some((whole,fraction))=text.split_once('.') else{return false};
    !whole.is_empty()&&whole.bytes().all(|b|b.is_ascii_digit())&&fraction.len()==6&&fraction.bytes().all(|b|b.is_ascii_digit())
}
fn timestamp_valid(stamp:&str,month:&str)->bool{
    if stamp.len()!=19||!stamp.is_ascii()||!stamp.starts_with(month)||&stamp[7..8]!="-"||&stamp[10..11]!="T"||&stamp[13..]!=":00:00" {return false;}
    let (Ok(year),Ok(m),Ok(day),Ok(hour))=(stamp[..4].parse::<u32>(),stamp[5..7].parse::<u32>(),stamp[8..10].parse::<u32>(),stamp[11..13].parse::<u32>()) else{return false};
    let days=match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2=>if year%4==0&&(year%100!=0||year%400==0){29}else{28},_=>0};
    day>0&&day<=days&&hour<24
}

// Canonical input identity only. Never compute or reinterpret price bands here.
fn input_hash(rows:&[Value])->Result<String,String>{
    let facts:Vec<Value>=rows.iter().map(|row|json!({"timestamp":row["timestamp"],"priceCnyPerKwh":row["priceCnyPerKwh"],"sourcePriceText":row.get("sourcePriceText").cloned().unwrap_or(Value::Null)})).collect();
    Ok(format!("{:x}",Sha256::digest(serde_json::to_vec(&facts).map_err(|_|"SPOT_JSON_INVALID")?)))
}

fn checked_data(data:&Value)->Result<&[Value],String>{
    let month=text(data,"billingPeriod")?;
    if !month_valid(month)||!uuid(text(data,"nodeId")?)||!uuid(text(data,"regionObjectId")?)
        ||text(data,"countryCode")?.len()!=2||!text(data,"countryCode")?.bytes().all(|c|c.is_ascii_uppercase())
        ||!matches!(text(data,"sourceKind")?,"SIMULATED_REFERENCE"|"CLEANED_REFERENCE"|"USER_UPLOADED")
        ||text(data,"displayName")?.trim().is_empty()||text(data,"displayName")?.chars().count()>200
        ||data["summary"]["yearMonth"]!=month||data["energyUnit"]!="CNY/kWh"
        ||data["policyVersion"]!="SPOT_BANDING_V1"||data["rounding"]!="HALF_UP_6" {
        return Err("SPOT_MONTH_IDENTITY_INVALID".into());
    }
    for field in ["sourceSha256","inputSha256"]{let hash=text(data,field)?;if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err("SPOT_HASH_INVALID".into());}}
    let rows=data["hourly"].as_array().ok_or("SPOT_HOURS_INVALID")?;
    if rows.is_empty()||rows.len()>744{return Err("SPOT_HOURS_INVALID".into());}
    let mut previous="";
    for row in rows{
        let stamp=text(row,"timestamp")?;
        if !timestamp_valid(stamp,month)||stamp<=previous||!money_valid(&row["priceCnyPerKwh"])
            ||row["durationMinutes"]!=60||(!row["priceCnyPerKwh"].is_null()&&!row["band"].as_u64().is_some_and(|b|(1..=5).contains(&b)))
            ||(row["priceCnyPerKwh"].is_null()&&!row["band"].is_null()){
            return Err("SPOT_HOUR_IDENTITY_INVALID".into());
        }
        previous=stamp;
    }
    if input_hash(rows)?!=text(data,"inputSha256")?{return Err("SPOT_INPUT_HASH_MISMATCH".into());}
    Ok(rows)
}

pub(crate) fn validate_record(record:&Value)->Result<(),String>{
    checked_data(&record["data"])?;
    validate_release_identity(record)
}

fn validate_release_identity(record:&Value)->Result<(),String>{
    let data=&record["data"];let release=&record["release"];
    let month=text(data,"billingPeriod")?;
    let y=month[..4].parse::<u32>().map_err(|_|"SPOT_MONTH_INVALID")?;let m=month[5..].parse::<u32>().map_err(|_|"SPOT_MONTH_INVALID")?;
    let next=if m==12{format!("{:04}-01",y+1)}else{format!("{:04}-{:02}",y,m+1)};
    if release["objectId"]!=data["nodeId"]||!uuid(text(release,"releaseId")?)
        ||release["categoryCode"]!="REALTIME_TARIFF"||release["schemaVersion"]!="1.0.0"
        ||release["status"]!="PUBLISHED"||release["businessMonth"]!=month||release["businessEndMonth"]!=next
        ||!release["stoppedFromMonth"].is_null(){return Err("SPOT_RELEASE_IDENTITY_INVALID".into());}
    Ok(())
}

pub(crate) fn insert_platform_month(tx:&Transaction<'_>,package:&str,record:&Value)->Result<(),String>{
    validate_record(record)?;
    let data=&record["data"];let node=text(data,"nodeId")?;let month=text(data,"billingPeriod")?;let country=text(data,"countryCode")?;
    let key=record_scope(record)?;ensure_not_removed(tx,&key,node)?;
    if let Some(existing)=read_platform_month(tx,package,country,node,month,None)?{
        return if existing==*record{Ok(())}else{Err("SPOT_PACKAGE_RECORD_CONFLICT".into())};
    }
    let mut metadata=record.clone();metadata["data"].as_object_mut().ok_or("SPOT_DATA_INVALID")?.remove("hourly");
    tx.execute("INSERT INTO platform_spot_month(scope_key,package_id,node_id,business_month,release_id,country_code,region_object_id,record_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(scope_key,node_id,business_month) DO UPDATE SET package_id=excluded.package_id,release_id=excluded.release_id,country_code=excluded.country_code,region_object_id=excluded.region_object_id,record_json=excluded.record_json",
        params![key,package,node,month,text(&record["release"],"releaseId")?,country,text(data,"regionObjectId")?,encode(&metadata)?]).map_err(|e|e.to_string())?;
    tx.execute("DELETE FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",params![key,node,month]).map_err(|e|e.to_string())?;
    let mut statement=tx.prepare_cached("INSERT INTO platform_spot_hour(scope_key,package_id,node_id,business_month,timestamp,payload_json) VALUES (?1,?2,?3,?4,?5,?6)").map_err(|e|e.to_string())?;
    for row in data["hourly"].as_array().ok_or("SPOT_HOURS_INVALID")?{statement.execute(params![key,package,node,month,text(row,"timestamp")?,encode(row)?]).map_err(|e|e.to_string())?;}
    Ok(())
}

pub fn list_platform_months(db:&Connection,package:&str,country:&str,year:u32)->Result<Vec<Value>,String>{
    if !(1..=9999).contains(&year){return Err("SPOT_YEAR_INVALID".into());}
    let mut statement=db.prepare("SELECT record_json FROM platform_spot_month WHERE package_id=?1 AND country_code=?2 AND business_month BETWEEN ?3 AND ?4 ORDER BY node_id,business_month").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![package,country,format!("{year:04}-01"),format!("{year:04}-12")],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect()
}

pub fn query_platform_months(db:&Connection,package:&str,country:&str,regions:&[String],year:Option<u32>)->Result<Vec<Value>,String>{
    if regions.is_empty()||regions.len()>3||regions.iter().any(|r|!uuid(r))||year.is_some_and(|y|!(1..=9999).contains(&y)){return Err("SPOT_QUERY_INVALID".into());}
    let mut statement=db.prepare("SELECT record_json FROM platform_spot_month WHERE package_id=?1 AND country_code=?2 AND region_object_id IN (SELECT value FROM json_each(?3)) AND (?4 IS NULL OR business_month BETWEEN ?4 AND ?5) ORDER BY node_id,business_month").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![package,country,encode(&json!(regions))?,year.map(|y|format!("{y:04}-01")),year.map(|y|format!("{y:04}-12"))],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect()
}

#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct LibraryRequest {
    pub source:String,pub country_code:String,pub mode:String,
    pub scope:Option<crate::catalog_access::ContentScope>,pub package_id:Option<String>,
    #[serde(default)] pub region_object_ids:Vec<String>,pub node_id:Option<String>,pub year:Option<u32>,
    pub month:Option<String>,pub expected_release_id:Option<String>,
}

pub fn read_local_library(db:&Connection,request:&LibraryRequest)->Result<Value,String>{
    let country=&request.country_code;
    if country.len()!=2||!country.bytes().all(|c|c.is_ascii_uppercase())||request.year.is_some_and(|y|!(1..=9999).contains(&y)){return Err("SPOT_QUERY_INVALID".into());}
    if request.source=="personal" {
        if request.scope.is_some()||request.package_id.is_some()||request.expected_release_id.is_some(){return Err("SPOT_PERSONAL_SCOPE_INVALID".into());}
        return match request.mode.as_str(){
            "nodes"=>Ok(json!(list_personal_nodes(db,country)?)),
            "year"=>Ok(json!(list_personal_months(db,country,request.node_id.as_deref().ok_or("SPOT_NODE_REQUIRED")?,request.year.ok_or("SPOT_YEAR_REQUIRED")?)?)),
            "month"=>Ok(json!(read_personal_month(db,country,request.node_id.as_deref().ok_or("SPOT_NODE_REQUIRED")?,request.month.as_deref().ok_or("SPOT_MONTH_REQUIRED")?)?)),
            _=>Err("SPOT_QUERY_INVALID".into()),
        };
    }
    if request.source!="platform" {return Err("SPOT_QUERY_INVALID".into());}
    let scope=request.scope.as_ref().ok_or("SPOT_SCOPE_REQUIRED")?;
    if scope.country_code!=*country||!scope.feature_codes.iter().any(|f|f=="REALTIME_TARIFF"){return Err("SPOT_SCOPE_MISMATCH".into());}
    match request.mode.as_str(){
        "regions"=>read_spot_regions(db,scope),
        "nodes"=>Ok(json!(query_cached_months(db,scope,&request.region_object_ids,None)?)),
        "year"=>Ok(json!(query_cached_months(db,scope,&request.region_object_ids,Some(request.year.ok_or("SPOT_YEAR_REQUIRED")?))?)),
        "month"=>Ok(json!(read_cached_month(db,scope,request.node_id.as_deref().ok_or("SPOT_NODE_REQUIRED")?,request.month.as_deref().ok_or("SPOT_MONTH_REQUIRED")?,Some(request.expected_release_id.as_deref().ok_or("SPOT_RELEASE_REQUIRED")?))?)),
        _=>Err("SPOT_QUERY_INVALID".into()),
    }
}

pub(crate) fn read_spot_regions(db:&Connection,scope:&crate::catalog_access::ContentScope)->Result<Value,String>{
    scope_key(scope)?;
    let Some(identity)=crate::catalog_package::active_identity(db)? else{return Ok(Value::Null)};
    let installed=identity.content_scope.as_ref().ok_or("SPOT_LOCAL_GEO_SCOPE_MISMATCH")?;
    if identity.projection.as_deref()!=Some("business-1")||installed["countryCode"]!=scope.country_code
        ||installed["scopeType"]!=scope.scope_type||installed["ownerOemId"]!=json!(scope.owner_oem_id)
        ||!installed["featureCodes"].as_array().is_some_and(|a|a.iter().any(|f|f=="GEO_GRID")){
        return Err("SPOT_LOCAL_GEO_SCOPE_MISMATCH".into());
    }
    let catalog=crate::catalog_package::read_active_catalog(db,"geo-grid")?.ok_or("SPOT_LOCAL_GEO_REQUIRED")?;
    if catalog.package_id!=identity.package_id||catalog.content["formalRevision"]!=identity.formal_revision
        ||catalog.content["projection"]!="business-1"{return Err("SPOT_LOCAL_GEO_IDENTITY_MISMATCH".into());}
    let records=catalog.content["records"].as_array().ok_or("SPOT_LOCAL_GEO_INVALID")?;
    let all:Vec<_>=records.iter().filter(|r|r["release"]["categoryCode"]=="ADMIN_REGION").collect();
    let active:Vec<_>=all.iter().copied().filter(|r|r["release"]["status"]=="PUBLISHED"&&r["data"]["active"]==true).collect();
    let mut by_id=std::collections::HashMap::new();let mut by_release=std::collections::HashMap::new();
    for row in &all {
        if by_release.insert(text(&row["release"],"releaseId")?,*row).is_some(){return Err("SPOT_LOCAL_GEO_INVALID".into());}
    }
    for row in &active {
        if by_id.insert(text(&row["release"],"objectId")?,*row).is_some(){return Err("SPOT_LOCAL_GEO_INVALID".into());}
    }
    let parent=|row:&Value|->Result<Option<&Value>,String>{
        if row["data"]["level"]=="COUNTRY"{return Ok(None);}
        let historical=by_release.get(text(&row["data"],"parentRegionReleaseId")?).ok_or("SPOT_LOCAL_GEO_INVALID")?;
        Ok(Some(*by_id.get(text(&historical["release"],"objectId")?).ok_or("SPOT_LOCAL_GEO_INVALID")?))
    };
    let mut regions=Vec::new();
    for row in &active {
        let mut ancestor=*row;let mut seen=std::collections::HashSet::new();
        loop {
            if !seen.insert(text(&ancestor["release"],"objectId")?){return Err("SPOT_LOCAL_GEO_INVALID".into());}
            match parent(ancestor)?{Some(next)=>ancestor=next,None=>break}
        }
        if ancestor["data"]["regionCode"]!=scope.country_code{continue;}
        let level=text(&row["data"],"level")?;
        if !["COUNTRY","PROVINCE","CITY","COUNTY","DISTRICT"].contains(&level){return Err("SPOT_LOCAL_GEO_INVALID".into());}
        regions.push(json!({"id":text(&row["release"],"objectId")?,"parentId":parent(row)?.map(|p|p["release"]["objectId"].clone()),"level":level,"code":text(&row["data"],"regionCode")?,"name":text(&row["data"],"displayName")?}));
    }
    if regions.is_empty(){return Ok(Value::Null);}
    Ok(json!({"packageId":identity.package_id,"formalRevision":identity.formal_revision,"countryCode":scope.country_code,"scopeType":scope.scope_type,"ownerOemId":scope.owner_oem_id,"regions":regions}))
}

pub(crate) fn query_cached_months(db:&Connection,scope:&crate::catalog_access::ContentScope,regions:&[String],year:Option<u32>)->Result<Vec<Value>,String>{
    let key=scope_key(scope)?;
    if regions.is_empty()||regions.len()>3||regions.iter().any(|r|!uuid(r))||year.is_some_and(|y|!(1..=9999).contains(&y)){return Err("SPOT_QUERY_INVALID".into());}
    let mut statement=db.prepare("SELECT record_json FROM platform_spot_month m WHERE scope_key=?1 AND region_object_id IN (SELECT value FROM json_each(?2)) AND (?3 IS NULL OR business_month BETWEEN ?3 AND ?4) AND NOT EXISTS (SELECT 1 FROM platform_spot_removed_node r WHERE r.scope_key=m.scope_key AND r.node_id=m.node_id) ORDER BY node_id,business_month").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![key,encode(&json!(regions))?,year.map(|y|format!("{y:04}-01")),year.map(|y|format!("{y:04}-12"))],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    rows.map(|row|{let mut record=decode(row.map_err(|e|e.to_string())?)?;if record.get("representation").is_some(){validate_compact_record(&record)?;record["data"].as_object_mut().ok_or("SPOT_COMPACT_INVALID")?.remove("curve");}compact_for_consumer(&record)}).collect()
}

pub fn read_platform_month(db:&Connection,package:&str,country:&str,node:&str,month:&str,expected_release:Option<&str>)->Result<Option<Value>,String>{
    if !month_valid(month){return Err("SPOT_MONTH_INVALID".into());}
    let record:Option<String>=db.query_row("SELECT record_json FROM platform_spot_month WHERE package_id=?1 AND country_code=?2 AND node_id=?3 AND business_month=?4",params![package,country,node,month],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(record)=record else{return Ok(None)};let mut record=decode(record)?;
    if expected_release.is_some_and(|id|record["release"]["releaseId"]!=id){return Err("SPOT_VERSION_CONFLICT".into());}
    let mut statement=db.prepare("SELECT payload_json FROM platform_spot_hour WHERE package_id=?1 AND node_id=?2 AND business_month=?3 ORDER BY timestamp").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![package,node,month],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    let hours:Vec<Value>=rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect::<Result<_,String>>()?;
    record["data"]["hourly"]=json!(hours);validate_record(&record)?;Ok(Some(record))
}

pub(crate) fn save_personal_node(db:&mut Connection,metadata:&Value,months:&[Value])->Result<String,String>{
    if months.is_empty(){return Err("SPOT_PERSONAL_NO_MONTHS".into());}
    for field in ["provinceObjectId","cityObjectId","countyObjectId"]{if !uuid(text(metadata,field)?){return Err("SPOT_PERSONAL_LOCATION_REQUIRED".into());}}
    let node=text(&months[0],"nodeId")?;let country=text(metadata,"countryCode")?;
    let name=text(metadata,"displayName")?.trim();
    if name.is_empty()||name.chars().count()>200{return Err("SPOT_PERSONAL_NAME_INVALID".into());}
    let mut periods=std::collections::HashSet::new();
    for data in months{
        checked_data(data)?;
        if data["nodeId"]!=node||data["countryCode"]!=country||data["sourceKind"]!="USER_UPLOADED"
            ||data["regionObjectId"]!=metadata["countyObjectId"]||!periods.insert(text(data,"billingPeriod")?){return Err("SPOT_PERSONAL_IDENTITY_INVALID".into());}
    }
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    // New import only: reject an existing node rather than silently overwrite.
    tx.execute("INSERT INTO personal_spot_node(node_id,country_code,region_object_id,display_name,metadata_json) VALUES (?1,?2,?3,?4,?5)",params![node,country,text(metadata,"countyObjectId")?,name,encode(metadata)?]).map_err(|e|e.to_string())?;
    for data in months{
        let month=text(data,"billingPeriod")?;let mut summary=data.clone();summary.as_object_mut().ok_or("SPOT_DATA_INVALID")?.remove("hourly");
        tx.execute("INSERT INTO personal_spot_month(node_id,business_month,data_json) VALUES (?1,?2,?3)",params![node,month,encode(&summary)?]).map_err(|e|e.to_string())?;
        let mut statement=tx.prepare_cached("INSERT INTO personal_spot_hour(node_id,business_month,timestamp,payload_json) VALUES (?1,?2,?3,?4)").map_err(|e|e.to_string())?;
        for row in data["hourly"].as_array().ok_or("SPOT_HOURS_INVALID")?{statement.execute(params![node,month,text(row,"timestamp")?,encode(row)?]).map_err(|e|e.to_string())?;}
    }
    tx.commit().map_err(|e|e.to_string())?;Ok(node.to_owned())
}

pub fn list_personal_nodes(db:&Connection,country:&str)->Result<Vec<Value>,String>{
    let mut statement=db.prepare("SELECT n.node_id,n.metadata_json,group_concat(m.business_month,',') FROM personal_spot_node n JOIN personal_spot_month m USING(node_id) WHERE n.country_code=?1 GROUP BY n.node_id,n.metadata_json ORDER BY n.display_name,n.node_id").map_err(|e|e.to_string())?;
    let rows=statement.query_map([country],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(|e|e.to_string())?;
    rows.map(|row|{let(node,raw,months)=row.map_err(|e|e.to_string())?;let mut value=decode(raw)?;value["nodeId"]=json!(node);let mut months:Vec<_>=months.split(',').collect();months.sort();value["availableMonths"]=json!(months);Ok(value)}).collect()
}

pub fn list_personal_months(db:&Connection,country:&str,node:&str,year:u32)->Result<Vec<Value>,String>{
    if !(1..=9999).contains(&year){return Err("SPOT_YEAR_INVALID".into());}
    let mut statement=db.prepare("SELECT m.data_json FROM personal_spot_month m JOIN personal_spot_node n USING(node_id) WHERE n.country_code=?1 AND n.node_id=?2 AND m.business_month BETWEEN ?3 AND ?4 ORDER BY m.business_month").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![country,node,format!("{year:04}-01"),format!("{year:04}-12")],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect()
}

pub fn read_personal_month(db:&Connection,country:&str,node:&str,month:&str)->Result<Option<Value>,String>{
    if !month_valid(month){return Err("SPOT_MONTH_INVALID".into());}
    let raw:Option<String>=db.query_row("SELECT m.data_json FROM personal_spot_month m JOIN personal_spot_node n USING(node_id) WHERE n.country_code=?1 AND n.node_id=?2 AND m.business_month=?3",params![country,node,month],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let Some(raw)=raw else{return Ok(None)};let mut data=decode(raw)?;
    let mut statement=db.prepare("SELECT payload_json FROM personal_spot_hour WHERE node_id=?1 AND business_month=?2 ORDER BY timestamp").map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![node,month],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    data["hourly"]=json!(rows.map(|r|decode(r.map_err(|e|e.to_string())?)).collect::<Result<Vec<_>,String>>()?);checked_data(&data)?;Ok(Some(data))
}

fn verify_runtime(resource_dir:&std::path::Path)->Result<(std::path::PathBuf,std::path::PathBuf),String>{
    let pinned:Value=serde_json::from_str(include_str!("../resources/spot-price/manifest.json")).map_err(|_|"SPOT_RUNTIME_IDENTITY_INVALID")?;
    let scripts=resource_dir.join("resources/spot-price");let runtime=crate::portable::runtime_path(resource_dir,"load-runtime")?;
    let installed:Value=serde_json::from_slice(&std::fs::read(scripts.join("manifest.json")).map_err(|_|"SPOT_RUNTIME_MISSING")?).map_err(|_|"SPOT_RUNTIME_IDENTITY_INVALID")?;
    if installed!=pinned||pinned["contractVersion"]!="1.0.0"||pinned["policyVersion"]!="SPOT_BANDING_V1"||pinned["rounding"]!="HALF_UP_6"{return Err("SPOT_RUNTIME_IDENTITY_INVALID".into());}
    for (root,key,names) in [(&scripts,"files",&["spot_banding.py","spot_xlsx.py","spot_worker.py"][..]),(&runtime,"runtimeFiles",&["python.exe","python313.dll","python3.dll","python313.zip","python313._pth","_decimal.pyd","_elementtree.pyd","pyexpat.pyd"][..])]{
        for name in names{let bytes=std::fs::read(root.join(name)).map_err(|_|"SPOT_RUNTIME_MISSING")?;if pinned[key][*name]!=format!("{:x}",Sha256::digest(bytes)){return Err("SPOT_RUNTIME_HASH_MISMATCH".into());}}
    }
    Ok((runtime.join("python.exe").canonicalize().map_err(|_|"SPOT_RUNTIME_MISSING")?,scripts.join("spot_worker.py").canonicalize().map_err(|_|"SPOT_RUNTIME_MISSING")?))
}

fn validate_personal_location(db:&Connection,metadata:&Value)->Result<(),String>{
    if metadata.as_object().is_none_or(|m|m.len()!=5||!m.keys().all(|k|["countryCode","provinceObjectId","cityObjectId","countyObjectId","displayName"].contains(&k.as_str()))){return Err("SPOT_PERSONAL_LOCATION_INVALID".into());}
    let catalog=crate::catalog_package::read_active_catalog(db,"geo-grid")?.ok_or("SPOT_LOCAL_GEO_REQUIRED")?;
    let all_regions:Vec<_>=catalog.content["records"].as_array().ok_or("SPOT_LOCAL_GEO_INVALID")?.iter().filter(|r|r["release"]["categoryCode"]=="ADMIN_REGION").collect();
    let regions:Vec<_>=all_regions.iter().copied().filter(|r|r["release"]["status"]=="PUBLISHED"&&r["data"]["active"]==true).collect();
    let mut selected=Vec::new();
    for (field,levels) in [("provinceObjectId",&["PROVINCE"][..]),("cityObjectId",&["CITY"][..]),("countyObjectId",&["COUNTY","DISTRICT"][..])]{
        let id=text(metadata,field)?;if !uuid(id){return Err("SPOT_PERSONAL_LOCATION_INVALID".into());}
        let candidates:Vec<_>=regions.iter().filter(|r|r["release"]["objectId"]==id&&r["data"]["level"].as_str().is_some_and(|l|levels.contains(&l))).collect();
        if candidates.len()!=1{return Err("SPOT_PERSONAL_LOCATION_INVALID".into());}selected.push(*candidates[0]);
    }
    let parent_object=|child:&Value|->Result<&Value,String>{
        let matches:Vec<_>=all_regions.iter().copied().filter(|r|r["release"]["releaseId"]==child["data"]["parentRegionReleaseId"]).collect();
        if matches.len()!=1{return Err("SPOT_PERSONAL_LOCATION_INVALID".into());}Ok(&matches[0]["release"]["objectId"])
    };
    if *parent_object(selected[2])?!=selected[1]["release"]["objectId"]||*parent_object(selected[1])?!=selected[0]["release"]["objectId"]{return Err("SPOT_PERSONAL_LOCATION_INVALID".into());}
    let country_id=parent_object(selected[0])?;
    let countries:Vec<_>=regions.iter().filter(|r|r["release"]["objectId"]==*country_id).collect();
    if countries.len()!=1||countries[0]["data"]["level"]!="COUNTRY"||countries[0]["data"]["regionCode"]!=metadata["countryCode"]{return Err("SPOT_PERSONAL_LOCATION_COUNTRY_MISMATCH".into());}
    Ok(())
}

pub fn import_personal_file(db:&mut Connection,resources:&std::path::Path,metadata:&Value,file_base64:&str)->Result<String,String>{
    // Workflow validates selected geography; the pure worker sees only the file.
    // No HTTP adapter or platform maintenance API participates in this path.
    validate_personal_location(db,metadata)?;
    let response=run_worker(resources,file_base64)?;let node=uuid::Uuid::new_v4().to_string();
    let mut grouped=std::collections::BTreeMap::<String,Vec<Value>>::new();
    for row in response["hourly"].as_array().ok_or("SPOT_RUNTIME_RESPONSE_INVALID")?{
        let stamp=text(row,"timestamp")?;if stamp.len()!=19||!stamp.is_ascii(){return Err("SPOT_RUNTIME_RESPONSE_INVALID".into());}grouped.entry(stamp[..7].into()).or_default().push(row.clone());
    }
    let mut data=Vec::new();let summaries=response["monthly"].as_array().ok_or("SPOT_RUNTIME_RESPONSE_INVALID")?;
    if grouped.len()!=summaries.len(){return Err("SPOT_RUNTIME_RESPONSE_INVALID".into());}
    for summary in summaries{
        let month=text(summary,"yearMonth")?;let hours=grouped.remove(month).ok_or("SPOT_RUNTIME_RESPONSE_INVALID")?;
        data.push(json!({"nodeId":node,"countryCode":metadata["countryCode"],"regionObjectId":metadata["countyObjectId"],"displayName":metadata["displayName"],"sourceKind":"USER_UPLOADED","sourceSha256":response["sourceSha256"],"inputSha256":input_hash(&hours)?,"billingPeriod":month,"energyUnit":"CNY/kWh","policyVersion":response["policyVersion"],"rounding":response["rounding"],"hourly":hours,"summary":summary}));
    }
    if !grouped.is_empty(){return Err("SPOT_RUNTIME_RESPONSE_INVALID".into());}
    save_personal_node(db,metadata,&data)
}

fn drain_worker(mut pipe:impl std::io::Read,limit:usize,overflow:std::sync::Arc<std::sync::atomic::AtomicBool>)->Result<Vec<u8>,String>{
    let mut output=Vec::new();let mut buffer=[0u8;8192];
    loop{let size=pipe.read(&mut buffer).map_err(|_|"SPOT_RUNTIME_IO_FAILED")?;if size==0{return Ok(output)};let keep=size.min(limit.saturating_sub(output.len()));output.extend_from_slice(&buffer[..keep]);if keep<size{overflow.store(true,std::sync::atomic::Ordering::Release);}}
}

pub(crate) fn preview_project_file(resource_dir:&std::path::Path,file_base64:&str,unit:&str,period:&Value)->Result<Value,String>{
    if !matches!(unit,"CNY_PER_KWH"|"CNY_PER_MWH"){return Err("SPOT_PROJECT_UNIT_INVALID".into());}
    let result=run_worker_request(resource_dir,&json!({"fileBase64":file_base64,"unit":unit,"period":period}))?;
    if result["hourly"].as_array().is_none_or(|v|v.len()!=8760)||result["monthly"].as_array().is_none_or(|v|v.len()!=12)||result["period"]!=*period||result["inputUnit"]!=unit{return Err("SPOT_PROJECT_RESPONSE_INVALID".into());}
    Ok(result)
}
fn run_worker(resource_dir:&std::path::Path,file_base64:&str)->Result<Value,String>{run_worker_request(resource_dir,&json!({"fileBase64":file_base64}))}
fn run_worker_request(resource_dir:&std::path::Path,request:&Value)->Result<Value,String>{
    use std::{io::Write,process::{Command,Stdio},sync::{Arc,atomic::{AtomicBool,Ordering}},thread,time::{Duration,Instant}};
    let file_base64=request["fileBase64"].as_str().ok_or("SPOT_IMPORT_INVALID")?;
    if file_base64.is_empty()||file_base64.len()>89_478_488{return Err("SPOT_FILE_SIZE_INVALID".into());}
    let(exe,script)=verify_runtime(resource_dir)?;
    let input=serde_json::to_vec(request).map_err(|_|"SPOT_IMPORT_INVALID")?;
    let mut command=Command::new(exe);command.args(["-B","-I","-S","-X","utf8"]).arg(&script).current_dir(script.parent().ok_or("SPOT_RUNTIME_MISSING")?).env_remove("PATH").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for(name,_)in std::env::vars_os(){if name.to_string_lossy().to_ascii_uppercase().starts_with("PYTHON"){command.env_remove(name);}}
    #[cfg(windows)]{use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
    let mut child=command.spawn().map_err(|_|"SPOT_RUNTIME_START_FAILED")?;
    let mut stdin=child.stdin.take().ok_or("SPOT_RUNTIME_IO_FAILED")?;let stdout=child.stdout.take().ok_or("SPOT_RUNTIME_IO_FAILED")?;let stderr=child.stderr.take().ok_or("SPOT_RUNTIME_IO_FAILED")?;
    let overflow=Arc::new(AtomicBool::new(false));let out_flag=overflow.clone();let err_flag=overflow.clone();
    let writer=thread::spawn(move||stdin.write_all(&input).map_err(|_|"SPOT_RUNTIME_IO_FAILED"));
    let reader=thread::spawn(move||drain_worker(stdout,96*1024*1024,out_flag));let errors=thread::spawn(move||drain_worker(stderr,64*1024,err_flag));
    let started=Instant::now();let status=loop{
        if overflow.load(Ordering::Acquire){break Err("SPOT_RUNTIME_OUTPUT_LIMIT");}
        if started.elapsed()>Duration::from_secs(60){break Err("SPOT_RUNTIME_TIMEOUT");}
        match child.try_wait(){Ok(Some(s))=>break Ok(s),Ok(None)=>thread::sleep(Duration::from_millis(10)),Err(_)=>break Err("SPOT_RUNTIME_IO_FAILED")}
    };
    if status.is_err(){let _=child.kill();}let reaped=child.wait();let written=writer.join();let output=reader.join();let diagnostics=errors.join();
    let status=status?;reaped.map_err(|_|"SPOT_RUNTIME_IO_FAILED")?;written.map_err(|_|"SPOT_RUNTIME_IO_FAILED")??;
    let output=output.map_err(|_|"SPOT_RUNTIME_IO_FAILED")??;let diagnostics=diagnostics.map_err(|_|"SPOT_RUNTIME_IO_FAILED")??;
    if overflow.load(Ordering::Acquire){return Err("SPOT_RUNTIME_OUTPUT_LIMIT".into());}
    if !diagnostics.is_empty(){return Err("SPOT_RUNTIME_FAILED".into());}
    let result:Value=serde_json::from_slice(&output).map_err(|_|"SPOT_RUNTIME_RESPONSE_INVALID")?;
    if !status.success(){
        let code=result["error"]["code"].as_str().filter(|c|c.len()<64&&c.bytes().all(|b|b.is_ascii_uppercase()||b==b'_')).unwrap_or("INVALID_IMPORT");
        return Err(format!("SPOT_{code}:{}:{}",result["error"]["row"].as_u64().unwrap_or(0),result["error"]["column"].as_u64().unwrap_or(0)));
    }
    if result["policyVersion"]!="SPOT_BANDING_V1"||result["rounding"]!="HALF_UP_6"||!result["hourly"].is_array()||!result["monthly"].is_array(){return Err("SPOT_RUNTIME_RESPONSE_INVALID".into());}
    Ok(result)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::{json,Value};
    #[test]
    fn project_price_verified_runtime_normalizes_units_without_a_library_write(){
        let Some(file)=std::env::var_os("YHC_PROJECT_SPOT_XLSX")else{return;};
        use base64::Engine;let bytes=std::fs::read(file).unwrap();let encoded=base64::engine::general_purpose::STANDARD.encode(bytes);
        let period=json!({"start":"2024-01-01","endExclusive":"2025-01-01"});
        let root=std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let result=preview_project_file(root,&encoded,"CNY_PER_MWH",&period).unwrap();
        assert_eq!(result["hourly"][0]["priceCnyPerKwh"],"-0.300000");assert_eq!(result["droppedLeapRows"],24);assert_eq!(result["hourly"].as_array().unwrap().len(),8760);
        let unscaled=preview_project_file(root,&encoded,"CNY_PER_KWH",&period).unwrap();assert_eq!(unscaled["hourly"][0]["priceCnyPerKwh"],"-300.000000");
        assert_eq!(result["hourly"].as_array().unwrap().iter().map(|v|v["band"].clone()).collect::<Vec<_>>(),unscaled["hourly"].as_array().unwrap().iter().map(|v|v["band"].clone()).collect::<Vec<_>>());
        if let Some(path)=std::env::var_os("YHC_PROJECT_SPOT_PREVIEW_OUTPUT"){std::fs::write(path,serde_json::to_vec(&result).unwrap()).unwrap();}
    }

    fn record() -> Value {
        let hourly=json!([
            {"timestamp":"2026-01-01T00:00:00","priceCnyPerKwh":"0.000000","sourcePriceText":"0","sourceRow":2,"band":3,"durationMinutes":60},
            {"timestamp":"2026-01-01T01:00:00","priceCnyPerKwh":"-1.000000","sourcePriceText":"-1","sourceRow":3,"band":1,"durationMinutes":60},
            {"timestamp":"2026-01-01T02:00:00","priceCnyPerKwh":null,"sourcePriceText":null,"sourceRow":4,"band":null,"durationMinutes":60}
        ]);
        // Only a storage fixture, not a substitute banding implementation.
        json!({"release":{"objectId":"00000000-0000-4000-8000-000000000201","releaseId":"00000000-0000-4000-8000-000000000202","categoryCode":"REALTIME_TARIFF","scopeType":"GLOBAL","ownerOemId":null,"schemaVersion":"1.0.0","status":"PUBLISHED","businessMonth":"2026-01","businessEndMonth":"2026-02","stoppedFromMonth":null},
            "data":{"nodeId":"00000000-0000-4000-8000-000000000201","countryCode":"CN","regionObjectId":"00000000-0000-4000-8000-000000000203","displayName":"存储测试节点","sourceKind":"SIMULATED_REFERENCE","sourceSha256":"a".repeat(64),"inputSha256":input_hash(hourly.as_array().unwrap()).unwrap(),"billingPeriod":"2026-01","energyUnit":"CNY/kWh","policyVersion":"SPOT_BANDING_V1","rounding":"HALF_UP_6","hourly":hourly,"summary":{"yearMonth":"2026-01","sourceHourCount":2,"missingHourCount":1}}})
    }

    pub(crate) fn four_package_fixture()->(Vec<u8>,Vec<(String,Vec<u8>)>) {
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
        let fixture=&cases["packageFixture"];
        let mut chunks=Vec::new();let mut entries=Vec::new();
        for name in ["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"] {
            let file=format!("{name}.json");let mut chunk=fixture["chunks"][&file].clone();
            chunk["contractVersion"]=json!("3.0.0");chunk["projection"]=json!("business-1");
            for record in chunk["records"].as_array_mut().unwrap(){record["projection"]=json!("business-1");}
            let mut bytes=serde_json::to_vec(&chunk).unwrap();bytes.push(b'\n');
            entries.push(json!({"catalogType":name,"chunkId":file,"sha256":format!("{:x}",Sha256::digest(&bytes)),"byteLength":bytes.len(),"recordCount":chunk["records"].as_array().unwrap().len()}));chunks.push((file,bytes));
        }
        let mut manifest=fixture["manifest"].clone();manifest["contractVersion"]=json!("3.0.0");manifest["projection"]=json!("business-1");manifest["chunks"]=json!(entries);
        manifest["contentScope"]["featureCodes"]=json!(["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF"]);
        let mut identity=manifest.clone();for key in ["packageId","ownerOemId","generatedAt"]{identity.as_object_mut().unwrap().remove(key);}
        let mut bytes=serde_json::to_vec(&identity).unwrap();bytes.push(b'\n');manifest["packageId"]=json!(format!("{:x}",Sha256::digest(&bytes)));
        (serde_json::to_vec(&manifest).unwrap(),chunks)
    }

    #[test]
    fn spot_compact_native_keeps_original_hash_and_fixed_slots_without_rebanding() {
        let mut original=record();
        original["data"]["summary"]=json!({"yearMonth":"2026-01","sourceHourCount":2,"missingHourCount":1,
            "minimumPriceCnyPerKwh":"-1.000000","maximumPriceCnyPerKwh":"0.000000",
            "bands":(1..=5).map(|band|json!({"band":band,"sourceHourCount":if band==1||band==3{1}else{0},"durationMinutes":if band==1||band==3{60}else{0},"averagePriceCnyPerKwh":if band==1{json!("-1.000000")}else if band==3{json!("0.000000")}else{Value::Null}})).collect::<Vec<_>>()});
        let compact=compact_for_consumer(&original).unwrap();
        assert_eq!(compact["data"]["inputSha256"],original["data"]["inputSha256"]);
        assert_eq!(compact["data"]["summary"],original["data"]["summary"]);
        assert_eq!(compact["data"]["curve"]["slots"],744);
        assert_eq!(compact["data"]["curve"]["prices"][0],"0.000000");
        assert_eq!(compact["data"]["curve"]["prices"][1],"-1.000000");
        assert!(compact["data"]["curve"]["prices"][2].is_null());
        assert_eq!(compact["data"]["curve"]["bands"][0],3);
        assert_eq!(compact["data"]["curve"]["bands"][1],1);
        validate_compact_record(&compact).unwrap();
        let mut tampered=compact.clone();tampered["data"]["curve"]["prices"][0]=json!("1.000000");
        assert_eq!(validate_compact_record(&tampered).unwrap_err(),"SPOT_COMPACT_HASH_MISMATCH");
        assert!(compact["data"].get("hourly").is_none());
        assert_ne!(compact["representationSha256"],original["data"]["inputSha256"]);
    }

    #[test]
    fn spot_compact_local_platform_command_returns_compact_summary_and_month() {
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();let fixture=&cases["packageFixture"];
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let original=&fixture["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
        let scope=cache_scope();let compact=compact_for_consumer(original).unwrap();
        save_cached_month(&mut db,&scope,&compact).unwrap();
        let mut request:LibraryRequest=serde_json::from_value(json!({"source":"platform","countryCode":"CN","scope":scope,"regionObjectIds":[original["data"]["regionObjectId"]],"mode":"nodes"})).unwrap();
        let nodes=read_local_library(&db,&request).unwrap();
        assert_eq!(nodes[0]["representation"],"SPOT_MONTH_COMPACT_V1");
        assert!(nodes[0]["data"].get("curve").is_none());
        request.mode="month".into();request.node_id=Some(text(&original["data"],"nodeId").unwrap().into());request.month=Some("2026-01".into());request.expected_release_id=Some(text(&original["release"],"releaseId").unwrap().into());
        let month=read_local_library(&db,&request).unwrap();validate_compact_record(&month).unwrap();
        assert_eq!(month["data"]["inputSha256"],original["data"]["inputSha256"]);
        assert_eq!(month["data"]["summary"],original["data"]["summary"]);
        assert_eq!(month["data"]["curve"]["prices"][0],"0.000000");
        assert_eq!(read_cached_month(&db,&scope,request.node_id.as_deref().unwrap(),"2026-01",None).unwrap().unwrap(),compact);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }

    pub(crate) fn cache_record()->Value{
        let mut original=record();original["release"]["scopeType"]=json!("GLOBAL");original["release"]["ownerOemId"]=Value::Null;
        original["data"]["summary"]=json!({"yearMonth":"2026-01","sourceHourCount":2,"missingHourCount":1,
            "minimumPriceCnyPerKwh":"-1.000000","maximumPriceCnyPerKwh":"0.000000",
            "bands":(1..=5).map(|band|json!({"band":band,"sourceHourCount":if band==1||band==3{1}else{0},"durationMinutes":if band==1||band==3{60}else{0},"averagePriceCnyPerKwh":if band==1{json!("-1.000000")}else if band==3{json!("0.000000")}else{Value::Null}})).collect::<Vec<_>>()});
        compact_for_consumer(&original).unwrap()
    }
    fn cache_scope()->crate::catalog_access::ContentScope{crate::catalog_access::ContentScope{country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["REALTIME_TARIFF".into()]}}
    #[test] fn spot_consumer_excludes_legacy_price_area_without_changing_source_values(){
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
        let mut original=cases["packageFixture"]["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0].clone();
        original["data"]["priceAreaObjectIds"]=json!(["legacy-price-area"]);
        let before=original.clone();let result=compact_for_consumer(&original).unwrap();
        assert!(result["data"].get("priceAreaObjectIds").is_none());
        assert_eq!(original,before);
        assert_eq!(result["data"]["inputSha256"],original["data"]["inputSha256"]);
        assert_eq!(result["data"]["summary"],original["data"]["summary"]);
        validate_compact_record(&result).unwrap();
    }
    fn summary_only(row:&Value)->Value{let mut value=row.clone();value["data"].as_object_mut().unwrap().remove("curve");compact_for_consumer(&value).unwrap()}
    fn save_current_navigation(db:&mut Connection,scope:&crate::catalog_access::ContentScope,regions:&[String],etag:&str,records:&[Value],previous:Option<&str>)->Result<(),String>{let state=navigation_state(db,scope,regions)?;save_navigation(db,scope,regions,etag,records,previous,&state)}
    fn late_county_case(deleted:bool){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let old=cache_record();let province=text(&old["data"],"regionObjectId").unwrap().to_owned();
        let county=vec!["00000000-0000-4000-8000-000000000206".into(),"00000000-0000-4000-8000-000000000205".into(),province.clone()];
        save_cached_month(&mut db,&scope,&old).unwrap();let old_metadata=summary_only(&old);
        save_current_navigation(&mut db,&scope,&county,"\"county-old\"",&[old_metadata.clone()],None).unwrap();
        let previous=navigation_etag(&db,&scope,&county).unwrap();
        let previous_state=navigation_state(&db,&scope,&county).unwrap();
        let parent=vec![province];let mut new=old_metadata.clone();new["release"]["releaseId"]=json!("00000000-0000-4000-8000-000000000061");new=compact_for_consumer(&new).unwrap();
        save_current_navigation(&mut db,&scope,&parent,"\"parent-new\"",&if deleted{vec![]}else{vec![new.clone()]},None).unwrap();
        assert_eq!(save_navigation(&mut db,&scope,&county,"\"late-county\"",&[old_metadata],previous.as_deref(),&previous_state).unwrap_err(),"SPOT_STALE_NAVIGATION");
        let release:Option<String>=db.query_row("SELECT release_id FROM platform_spot_month WHERE node_id=?1",[text(&old["data"],"nodeId").unwrap()],|r|r.get(0)).optional().unwrap();
        assert_eq!(release,if deleted{None}else{Some(text(&new["release"],"releaseId").unwrap().into())});
    }
    #[test] fn spot_county_late_response_cannot_overwrite_fresh_province(){late_county_case(false);}
    #[test] fn spot_county_late_response_cannot_revive_parent_deleted_month(){late_county_case(true);}
    #[test] fn spot_legacy_compact_read_removes_price_area_but_keeps_curve_and_stored_bytes(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let mut old=cache_record();old["data"]["priceAreaObjectIds"]=json!(["legacy-area"]);
        old.as_object_mut().unwrap().remove("representationSha256");old["representationSha256"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&old).unwrap())));
        save_cached_month(&mut db,&scope,&old).unwrap();let before:String=db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get(0)).unwrap();
        let result=read_cached_month(&db,&scope,text(&old["data"],"nodeId").unwrap(),"2026-01",None).unwrap().unwrap();
        assert!(result["data"].get("priceAreaObjectIds").is_none());
        assert_eq!(result["data"]["curve"],old["data"]["curve"]);assert_eq!(result["data"]["summary"],old["data"]["summary"]);
        assert_eq!(result["data"]["inputSha256"],old["data"]["inputSha256"]);assert_eq!(result["release"],old["release"]);validate_compact_record(&result).unwrap();
        let after:String=db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get(0)).unwrap();assert_eq!(after,before);
    }
    #[test] fn spot_navigation_incremental_keeps_unchanged_curve_and_deletes_only_queried_months(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();let scope=cache_scope();let row=cache_record();let region=text(&row["data"],"regionObjectId").unwrap().to_owned();let regions=vec![region];let metadata=summary_only(&row);
        save_cached_month(&mut db,&scope,&row).unwrap();save_current_navigation(&mut db,&scope,&regions,"\"first\"",&[metadata.clone()],None).unwrap();
        assert_eq!(read_cached_month(&db,&scope,text(&row["data"],"nodeId").unwrap(),"2026-01",None).unwrap(),Some(row.clone()));
        let mut other=row.clone();other["data"]["nodeId"]=json!("00000000-0000-4000-8000-000000000051");other["release"]["objectId"]=other["data"]["nodeId"].clone();other["release"]["releaseId"]=json!("00000000-0000-4000-8000-000000000052");other["data"]["regionObjectId"]=json!("00000000-0000-4000-8000-000000000053");other.as_object_mut().unwrap().remove("representationSha256");other["representationSha256"]=json!(format!("{:x}",Sha256::digest(serde_json::to_vec(&other).unwrap())));save_cached_month(&mut db,&scope,&other).unwrap();
        save_current_navigation(&mut db,&scope,&regions,"\"deleted\"",&[],Some("\"first\"")).unwrap();
        assert!(read_cached_month(&db,&scope,text(&row["data"],"nodeId").unwrap(),"2026-01",None).unwrap().is_none());
        assert_eq!(save_cached_month(&mut db,&scope,&row).unwrap_err(),"SPOT_VERSION_CONFLICT");
        assert_eq!(read_cached_month(&db,&scope,text(&other["data"],"nodeId").unwrap(),"2026-01",None).unwrap(),Some(other));
    }
    #[test] fn spot_navigation_new_release_cannot_be_overwritten_by_late_old_month(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();let scope=cache_scope();let old=cache_record();let regions=vec![text(&old["data"],"regionObjectId").unwrap().to_owned()];save_cached_month(&mut db,&scope,&old).unwrap();
        let mut next=summary_only(&old);next["release"]["releaseId"]=json!("00000000-0000-4000-8000-000000000061");next=compact_for_consumer(&next).unwrap();save_current_navigation(&mut db,&scope,&regions,"\"new\"",&[next],None).unwrap();
        assert_eq!(save_cached_month(&mut db,&scope,&old).unwrap_err(),"SPOT_VERSION_CONFLICT");
        assert!(read_cached_month(&db,&scope,text(&old["data"],"nodeId").unwrap(),"2026-01",None).unwrap().is_none());
    }
    #[test] fn spot_navigation_same_release_new_name_rejects_late_old_month_but_accepts_current_curve(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let old=cache_record();let regions=vec![text(&old["data"],"regionObjectId").unwrap().to_owned()];
        save_cached_month(&mut db,&scope,&old).unwrap();
        save_current_navigation(&mut db,&scope,&regions,"\"old-name\"",&[summary_only(&old)],None).unwrap();
        let mut fresh=old.clone();fresh["data"]["displayName"]=json!("采集均价新名称");fresh=compact_for_consumer(&fresh).unwrap();
        assert_eq!(fresh["release"],old["release"]);assert_eq!(fresh["data"]["inputSha256"],old["data"]["inputSha256"]);
        save_current_navigation(&mut db,&scope,&regions,"\"new-name\"",&[summary_only(&fresh)],Some("\"old-name\"")).unwrap();
        let before:String=db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get(0)).unwrap();
        assert_eq!(save_cached_month(&mut db,&scope,&old).unwrap_err(),"SPOT_VERSION_CONFLICT");
        assert_eq!(db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get::<_,String>(0)).unwrap(),before);
        assert_eq!(navigation_etag(&db,&scope,&regions).unwrap().as_deref(),Some("\"new-name\""));
        assert!(read_cached_month(&db,&scope,text(&old["data"],"nodeId").unwrap(),"2026-01",None).unwrap().is_none());
        save_cached_month(&mut db,&scope,&fresh).unwrap();
        assert_eq!(read_cached_month(&db,&scope,text(&old["data"],"nodeId").unwrap(),"2026-01",None).unwrap(),Some(fresh.clone()));
        save_cached_month(&mut db,&scope,&fresh).unwrap();
        assert_eq!(read_cached_month(&db,&scope,text(&old["data"],"nodeId").unwrap(),"2026-01",None).unwrap(),Some(fresh));
    }
    #[test] fn spot_navigation_failed_marker_rolls_back_all_updates_and_deletions(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();let scope=cache_scope();let row=cache_record();let regions=vec![text(&row["data"],"regionObjectId").unwrap().to_owned()];save_cached_month(&mut db,&scope,&row).unwrap();
        db.execute_batch("CREATE TRIGGER navigation_fail BEFORE INSERT ON platform_spot_navigation BEGIN SELECT RAISE(ABORT,'navigation failure'); END;").unwrap();
        assert!(save_current_navigation(&mut db,&scope,&regions,"\"test\"",&[],None).is_err());assert!(db.is_autocommit());
        assert_eq!(read_cached_month(&db,&scope,text(&row["data"],"nodeId").unwrap(),"2026-01",None).unwrap(),Some(row));assert_eq!(navigation_etag(&db,&scope,&regions).unwrap(),None);
    }
    #[test]
    fn spot_cache_month_saves_and_reopens_without_any_catalog_package(){
        let path=std::env::temp_dir().join(format!("yhc-spot-cache-{}.sqlite3",uuid::Uuid::new_v4()));
        let mut db=Connection::open(&path).unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let row=cache_record();save_cached_month(&mut db,&scope,&row).unwrap();drop(db);
        let db=Connection::open(&path).unwrap();let node=text(&row["data"],"nodeId").unwrap();
        assert_eq!(read_cached_month(&db,&scope,node,"2026-01",Some(text(&row["release"],"releaseId").unwrap())).unwrap().unwrap(),row);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_hour",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        for table in ["personal_spot_node","project"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,u32>(0)).unwrap(),0);}
        let mut foreign=scope;foreign.country_code="VN".into();assert!(read_cached_month(&db,&foreign,node,"2026-01",None).unwrap().is_none());
        drop(db);std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn spot_cache_late_month_write_failure_keeps_previous_body_and_hours(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let row=cache_record();save_cached_month(&mut db,&scope,&row).unwrap();
        db.execute_batch("CREATE TRIGGER fail_spot_cache_update BEFORE UPDATE ON platform_spot_month BEGIN SELECT RAISE(ABORT,'CACHE_TEST_LATE_FAILURE'); END;").unwrap();
        assert!(save_cached_month(&mut db,&scope,&row).unwrap_err().contains("CACHE_TEST_LATE_FAILURE"));
        assert_eq!(read_cached_month(&db,&scope,text(&row["data"],"nodeId").unwrap(),"2026-01",None).unwrap().unwrap(),row);
        assert!(db.is_autocommit());
    }

    #[test]
    fn spot_cache_removed_node_blocks_old_package_replay_but_not_personal_data(){
        let mut db=Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let scope=cache_scope();let row=cache_record();let key=scope_key(&scope).unwrap();let node=text(&row["data"],"nodeId").unwrap();
        db.execute("INSERT INTO platform_spot_removed_node(scope_key,node_id) VALUES (?1,?2)",params![key,node]).unwrap();
        assert_eq!(save_cached_month(&mut db,&scope,&row).unwrap_err(),"SPOT_NODE_REMOVED");
        let tx=db.transaction().unwrap();assert_eq!(insert_platform_month(&tx,&"a".repeat(64),&record()).unwrap_err(),"SPOT_NODE_REMOVED");drop(tx);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        let mut personal=record()["data"].clone();personal["sourceKind"]=json!("USER_UPLOADED");
        let metadata=json!({"countryCode":"CN","provinceObjectId":"00000000-0000-4000-8000-000000000203","cityObjectId":"00000000-0000-4000-8000-000000000205","countyObjectId":personal["regionObjectId"],"displayName":"个人节点"});
        save_personal_node(&mut db,&metadata,&[personal]).unwrap();assert_eq!(list_personal_nodes(&db,"CN").unwrap().len(),1);
    }

    #[test]
    fn spot_price_platform_readback_is_exact_and_summary_is_bounded() {
        let path=std::env::temp_dir().join(format!("yhc-spot-{}.sqlite3",uuid::Uuid::new_v4()));
        let mut db=rusqlite::Connection::open(&path).unwrap();
        crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let package="a".repeat(64);let source=record();
        db.execute("INSERT INTO platform_catalog_package VALUES (?1,1,'{}','now',1)",[&package]).unwrap();
        let tx=db.transaction().unwrap();insert_platform_month(&tx,&package,&source).unwrap();tx.commit().unwrap();drop(db);
        let db=rusqlite::Connection::open(&path).unwrap();
        let result=read_platform_month(&db,&package,"CN",source["data"]["nodeId"].as_str().unwrap(),"2026-01",None).unwrap().unwrap();
        assert_eq!(result,source);
        assert!(read_platform_month(&db,&package,"VN",source["data"]["nodeId"].as_str().unwrap(),"2026-01",None).unwrap().is_none());
        assert!(read_platform_month(&db,&package,"CN",source["data"]["nodeId"].as_str().unwrap(),"2026-01",Some("wrong-release")).is_err());
        let rows=list_platform_months(&db,&package,"CN",2026).unwrap();assert_eq!(rows.len(),1);
        assert!(rows[0]["data"].get("hourly").is_none());
        let regions=vec![source["data"]["regionObjectId"].as_str().unwrap().to_string()];
        assert_eq!(query_platform_months(&db,&package,"CN",&regions,Some(2026)).unwrap(),rows);
        assert!(query_platform_months(&db,&package,"VN",&regions,None).unwrap().is_empty());
        assert!(query_platform_months(&db,&package,"CN",&["00000000-0000-4000-8000-000000000299".into()],None).unwrap().is_empty());
        assert!(query_platform_months(&db,&package,"CN",&[],None).is_err());
        drop(db);std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn spot_price_late_import_failure_rolls_back_all_hours() {
        let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let package="a".repeat(64);db.execute("INSERT INTO platform_catalog_package VALUES (?1,1,'{}','now',1)",[&package]).unwrap();
        db.execute_batch("CREATE TRIGGER spot_test_late BEFORE INSERT ON platform_spot_hour WHEN substr(NEW.timestamp,12,2)='02' BEGIN SELECT RAISE(ABORT,'late test failure'); END;").unwrap();
        {let tx=db.transaction().unwrap();assert!(insert_platform_month(&tx,&package,&record()).is_err());}
        for table in ["platform_spot_month","platform_spot_hour"] {assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);}
    }

    #[test]
    fn spot_price_personal_months_reopen_without_platform_writes_or_overwrite(){
        let path=std::env::temp_dir().join(format!("yhc-personal-spot-{}.sqlite3",uuid::Uuid::new_v4()));
        let mut db=rusqlite::Connection::open(&path).unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let mut data=record()["data"].clone();data["sourceKind"]=json!("USER_UPLOADED");
        let metadata=json!({"countryCode":"CN","provinceObjectId":"00000000-0000-4000-8000-000000000203","cityObjectId":"00000000-0000-4000-8000-000000000205","countyObjectId":data["regionObjectId"],"displayName":"个人测试节点"});
        save_personal_node(&mut db,&metadata,&[data.clone()]).unwrap();
        assert!(save_personal_node(&mut db,&metadata,&[data.clone()]).is_err());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);
        let db=rusqlite::Connection::open(&path).unwrap();
        assert_eq!(read_personal_month(&db,"CN",data["nodeId"].as_str().unwrap(),"2026-01").unwrap().unwrap(),data);
        assert!(read_personal_month(&db,"VN",data["nodeId"].as_str().unwrap(),"2026-01").unwrap().is_none());
        let nodes=list_personal_nodes(&db,"CN").unwrap();assert_eq!(nodes.len(),1);assert!(nodes[0].get("hourly").is_none());
        let months=list_personal_months(&db,"CN",data["nodeId"].as_str().unwrap(),2026).unwrap();assert_eq!(months.len(),1);assert!(months[0].get("hourly").is_none());
        drop(db);std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn spot_price_personal_late_failure_leaves_no_node_or_month(){
        let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        db.execute_batch("CREATE TRIGGER personal_spot_failure BEFORE INSERT ON personal_spot_hour BEGIN SELECT RAISE(ABORT,'test failure'); END;").unwrap();
        let mut data=record()["data"].clone();data["sourceKind"]=json!("USER_UPLOADED");
        let metadata=json!({"countryCode":"CN","provinceObjectId":"00000000-0000-4000-8000-000000000203","cityObjectId":"00000000-0000-4000-8000-000000000205","countyObjectId":data["regionObjectId"],"displayName":"个人测试节点"});
        assert!(save_personal_node(&mut db,&metadata,&[data]).is_err());
        assert_eq!(list_personal_nodes(&db,"CN").unwrap().len(),0);
        assert_eq!(db.query_row("SELECT count(*) FROM personal_spot_month",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }

    #[test]
    fn spot_price_bundled_worker_returns_saved_bands_without_network(){
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
        let result=run_worker(std::path::Path::new(env!("CARGO_MANIFEST_DIR")),cases["personalFileFixture"].as_str().unwrap()).unwrap();
        assert_eq!(result["hourly"][0]["priceCnyPerKwh"],"0.000000");assert_eq!(result["hourly"][0]["band"],5);
        assert_eq!(result["hourly"][1]["priceCnyPerKwh"],"-1.000000");assert_eq!(result["hourly"][1]["band"],1);
        assert_eq!(result["monthly"].as_array().unwrap().len(),2);assert_eq!(result["monthly"][1]["bands"][2]["averagePriceCnyPerKwh"],"0.000000");
    }

    #[test]
    fn spot_price_personal_import_validates_true_geo_and_commits_all_months(){
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();let fixture=&cases["packageFixture"];
        let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        // A complete, verified package retains the old parent identity and the corrected current release.
        let mut geo=fixture["chunks"]["geo-grid.json"].clone();
        let records=geo["records"].as_array_mut().unwrap();
        let previous=records.iter_mut().find(|r|r["release"]["objectId"]=="00000000-0000-4000-8000-000000000202").unwrap();
        let mut replacement=previous.clone();previous["release"]["status"]=json!("INACTIVE");
        replacement["release"]["releaseId"]=json!("00000000-0000-4000-8000-000000000999");records.push(replacement);
        // The existing four-category package owns geography; RT is an independent local cache.
        let mut chunks=Vec::new();let mut entries=Vec::new();
        for name in ["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"] {
            let file=format!("{name}.json");let mut chunk=if name=="geo-grid"{geo.clone()}else{fixture["chunks"][&file].clone()};
            chunk["contractVersion"]=json!("3.0.0");chunk["projection"]=json!("business-1");
            for record in chunk["records"].as_array_mut().unwrap(){record["projection"]=json!("business-1");}
            let mut bytes=serde_json::to_vec(&chunk).unwrap();bytes.push(b'\n');
            entries.push(json!({"catalogType":name,"chunkId":file,"sha256":format!("{:x}",Sha256::digest(&bytes)),"byteLength":bytes.len(),"recordCount":chunk["records"].as_array().unwrap().len()}));
            chunks.push((file,bytes));
        }
        let mut manifest_value=fixture["manifest"].clone();manifest_value["contractVersion"]=json!("3.0.0");manifest_value["projection"]=json!("business-1");manifest_value["chunks"]=json!(entries);
        manifest_value["contentScope"]["featureCodes"]=json!(["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF"]);
        let mut identity=manifest_value.clone();for key in ["packageId","ownerOemId","generatedAt"]{identity.as_object_mut().unwrap().remove(key);}
        let mut identity_bytes=serde_json::to_vec(&identity).unwrap();identity_bytes.push(b'\n');
        manifest_value["packageId"]=json!(format!("{:x}",Sha256::digest(&identity_bytes)));
        let manifest=serde_json::to_vec(&manifest_value).unwrap();
        crate::catalog_package::verify_and_install_package(&mut db,&manifest,&chunks).unwrap();
        let original=&fixture["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
        save_cached_month(&mut db,&cache_scope(),&compact_for_consumer(original).unwrap()).unwrap();
        let metadata=json!({"countryCode":"CN","provinceObjectId":"00000000-0000-4000-8000-000000000202","cityObjectId":"00000000-0000-4000-8000-000000000205","countyObjectId":"00000000-0000-4000-8000-000000000206","displayName":"本机节点"});
        let mut bad=metadata.clone();bad["cityObjectId"]=bad["provinceObjectId"].clone();
        let resources=std::path::Path::new(env!("CARGO_MANIFEST_DIR"));let file=cases["personalFileFixture"].as_str().unwrap();
        assert!(import_personal_file(&mut db,resources,&bad,file).is_err());assert_eq!(list_personal_nodes(&db,"CN").unwrap().len(),0);
        let node=import_personal_file(&mut db,resources,&metadata,file).unwrap();
        assert_eq!(list_personal_months(&db,"CN",&node,2026).unwrap().len(),2);
        let january=read_personal_month(&db,"CN",&node,"2026-01").unwrap().unwrap();assert_eq!(january["hourly"][0]["band"],5);assert_eq!(january["sourceKind"],"USER_UPLOADED");
        assert!(january.get("priceAreaObjectIds").is_none());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,i64>(0)).unwrap(),1);
    }

    #[test]
    fn spot_price_storage_is_local_and_keeps_other_catalogs() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();
        let count: i64 = db.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('platform_spot_month','platform_spot_hour','personal_spot_node','personal_spot_month','personal_spot_hour')",
            [], |r| r.get(0)).unwrap();
        assert_eq!(count, 5);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_record", [], |r| r.get::<_,i64>(0)).unwrap(), 0);
        assert_eq!(db.query_row("SELECT count(*) FROM project", [], |r| r.get::<_,i64>(0)).unwrap(), 0);
    }

    // Migration regressions must start before the spot tables are introduced.
    fn spot_legacy_schema_17(db: &Connection) {
        db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        for sql in [
            include_str!("../../../../database/sqlite/migrations/000001_local_project_initial.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000002_project_working_draft.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000003_local_working_draft_constraints.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000004_platform_catalog_replica.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000005_personal_price_library.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000006_catalog_v2_relations.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000007_catalog_v3_replica.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000008_catalog_source_issues.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000009_catalog_source_issues_repair.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000010_catalog_business_projection.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000011_residential_group_geo_scope.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000012_weather_resource_cache.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000013_project_load_initialization.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000014_project_load_defaults.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000015_project_meter_load_result.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000016_project_load_monthly_multipliers.up.sql"),
            include_str!("../../../../database/sqlite/migrations/000017_personal_load_configuration.up.sql"),
        ] { db.execute_batch(sql).unwrap(); }
    }

    #[test]
    fn spot_migrated_seventy_months_survive_verified_four_category_install_and_retirement() {
        let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
        let fixture=&cases["packageFixture"];
        let mut db=Connection::open_in_memory().unwrap();
        spot_legacy_schema_17(&db);
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000018_spot_price.up.sql")).unwrap();
        let old="922fb3fb67f35956395990d67c384de37763558a8077050092ad4e7949f4f74f";
        db.execute("INSERT INTO platform_catalog_package(package_id,formal_revision,manifest_json,installed_at) VALUES (?1,1,'{}','fixture')",[old]).unwrap();
        db.execute("INSERT INTO platform_catalog_active(slot,package_id) VALUES (1,?1)",[old]).unwrap();
        let original=&fixture["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
        let mut first=None;
        for _ in 0..5 {
            let node=uuid::Uuid::new_v4().to_string();
            for index in 0..14 {
                let month=format!("{}-{:02}",2025+(7+index)/12,(7+index)%12+1);
                let release=uuid::Uuid::new_v4().to_string();let mut row=original.clone();
                row["release"]["objectId"]=json!(node);row["release"]["releaseId"]=json!(release);
                row["release"]["businessMonth"]=json!(month);
                row["release"]["businessEndMonth"]=json!(format!("{}-{:02}",2025+(8+index)/12,(8+index)%12+1));
                row["data"]["nodeId"]=json!(node);row["data"]["billingPeriod"]=json!(month);row["data"]["sourceKind"]=json!("CLEANED_REFERENCE");
                row["data"]["summary"]["yearMonth"]=json!(month);
                let mut hours=row["data"].as_object_mut().unwrap().remove("hourly").unwrap();
                for item in hours.as_array_mut().unwrap(){let stamp=item["timestamp"].as_str().unwrap().to_owned();item["timestamp"]=json!(format!("{}{}",month,&stamp[7..]));}
                row["data"]["inputSha256"]=json!(input_hash(hours.as_array().unwrap()).unwrap());
                db.execute("INSERT INTO platform_spot_month VALUES (?1,?2,?3,?4,'CN',?5,?6)",params![old,node,month,release,row["data"]["regionObjectId"].as_str().unwrap(),encode(&row).unwrap()]).unwrap();
                for hour in hours.as_array().unwrap() {
                    let item=hour;
                    db.execute("INSERT INTO platform_spot_hour VALUES (?1,?2,?3,?4,?5)",params![old,node,month,item["timestamp"].as_str().unwrap(),encode(&item).unwrap()]).unwrap();
                }
                if first.is_none(){first=Some((node.clone(),month.clone(),release.clone()));}
            }
        }
        fn saved(db:&Connection)->(Vec<String>,Vec<String>){
            let read=|sql:&str| {let mut statement=db.prepare(sql).unwrap();statement.query_map([],|r|Ok(format!("{}|{}|{}",r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).unwrap().collect::<Result<Vec<_>,_>>().unwrap()};
            (read("SELECT node_id,business_month,record_json FROM platform_spot_month ORDER BY node_id,business_month"),read("SELECT node_id,timestamp,payload_json FROM platform_spot_hour ORDER BY node_id,business_month,timestamp"))
        }
        let before=saved(&db);
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000019_spot_price_cache.up.sql")).unwrap();
        db.execute("UPDATE platform_spot_month SET package_id=NULL",[]).unwrap();
        db.execute("UPDATE platform_spot_hour SET package_id=NULL",[]).unwrap();
        assert_eq!(saved(&db),before);
        // The current installer also needs later catalog infrastructure after the
        // legacy spot migration has been exercised and its data checked.
        crate::working_draft::apply_migrations(&mut db).unwrap();
        let mut chunks=Vec::new();let mut entries=Vec::new();
        for name in ["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"] {
            let file=format!("{name}.json");let mut chunk=fixture["chunks"][&file].clone();
            chunk["contractVersion"]=json!("3.0.0");chunk["projection"]=json!("business-1");
            for record in chunk["records"].as_array_mut().unwrap(){record["projection"]=json!("business-1");}
            let mut bytes=serde_json::to_vec(&chunk).unwrap();bytes.push(b'\n');
            entries.push(json!({"catalogType":name,"chunkId":file,"sha256":format!("{:x}",Sha256::digest(&bytes)),"byteLength":bytes.len(),"recordCount":chunk["records"].as_array().unwrap().len()}));chunks.push((file,bytes));
        }
        let mut manifest=fixture["manifest"].clone();manifest["contractVersion"]=json!("3.0.0");manifest["projection"]=json!("business-1");manifest["chunks"]=json!(entries);
        manifest["contentScope"]["featureCodes"]=json!(["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF"]);
        let mut identity=manifest.clone();for key in ["packageId","ownerOemId","generatedAt"]{identity.as_object_mut().unwrap().remove(key);}
        let mut bytes=serde_json::to_vec(&identity).unwrap();bytes.push(b'\n');manifest["packageId"]=json!(format!("{:x}",Sha256::digest(&bytes)));
        let manifest_bytes=serde_json::to_vec(&manifest).unwrap();let mut bad=chunks.clone();bad[0].1.push(b'x');
        assert!(crate::catalog_package::verify_and_install_package(&mut db,&manifest_bytes,&bad).is_err());
        assert_eq!(crate::catalog_package::active_identity(&db).unwrap().unwrap().package_id,old);assert_eq!(saved(&db),before);
        let installed=crate::catalog_package::verify_and_install_package(&mut db,&manifest_bytes,&chunks).unwrap();
        assert_ne!(installed.package_id,old);assert_eq!(saved(&db),before);
        db.execute("DELETE FROM platform_catalog_package WHERE package_id=?1",[old]).unwrap();
        assert_eq!(saved(&db),before);assert_eq!(before.0.len(),70);
        let (node,month,release)=first.unwrap();assert!(read_cached_month(&db,&cache_scope(),&node,&month,Some(&release)).unwrap().is_some());
        assert_eq!(db.query_row("SELECT count(*) FROM pragma_foreign_key_check",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }

    #[test]
    fn spot_rt8_maintenance_reaches_original_installer_from_real_922_identity() {
        // Only immutable manifests/chunks and the exact five clean nodes are read.
        // The user's database is query_only; every write is to two in-memory fixtures.
        let evidence=std::path::Path::new("C:/example/desktop-region-176362b-20261006/geo-inheritance-20261006/backend/artifacts/verification/spot-price-20261009");
        let bytes=std::fs::read(evidence.join("d9-cleanup-preflight-restart-218.json")).unwrap();
        assert_eq!(format!("{:x}",Sha256::digest(&bytes)),"840112d603f2aa90da28cd63091037a3526d879d7a25895b095bb156aff397cd");
        let spec:Value=serde_json::from_slice(&bytes).unwrap();
        let assets=std::path::Path::new("C:/example/YHCPowerOS-Rebuild/artifacts/local-backups/dev-v3-country-vn-20261001");
        let old_bytes=std::fs::read(assets.join("projections/business-2/scopes/2c7d59f78d85f85577510f4a8795d86da1d091eb39f46de3a549d2168e730fa6/922fb3fb67f35956395990d67c384de37763558a8077050092ad4e7949f4f74f/manifest.json")).unwrap();
        assert_eq!(format!("{:x}",Sha256::digest(&old_bytes)),"1fe17677c6d33ba61ef77d10b4255c99fea4f7b877f5864638d18dfad8967f0a");
        let old_value:Value=serde_json::from_slice(&old_bytes).unwrap();let old_raw=serde_json::to_string(&old_value).unwrap();let old=old_value["packageId"].as_str().unwrap();
        let four=assets.join("projections/business-1/scopes/f2aeed00cccec77af17fbd8039db5a40510d2872c2f8637f2cf55d74bcd75ead/04a0d7f33c10e88a73b6e9ed3b4d1e518e72b5fcba5de16618ae6d2aa519c884");
        let manifest=std::fs::read(four.join("manifest.json")).unwrap();let value:Value=serde_json::from_slice(&manifest).unwrap();
        let chunks:Vec<_>=["geo-grid.json","tou-plans.json","proxy-tariffs.json","retail-tou-tariffs.json"].iter().map(|name|(name.to_string(),std::fs::read(four.join(name)).unwrap())).collect();
        let original=Connection::open_with_flags("C:/example/desktop-business-2a3f64-20261005/loopback-session-cn/desktop-local.sqlite3",rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();original.execute_batch("PRAGMA query_only=ON").unwrap();
        let mut backup=Connection::open_in_memory().unwrap();let mut db=Connection::open_in_memory().unwrap();
        for target in [&mut backup,&mut db]{
            spot_legacy_schema_17(target);target.execute_batch(include_str!("../../../../database/sqlite/migrations/000018_spot_price.up.sql")).unwrap();
            target.execute("INSERT INTO platform_catalog_package(package_id,formal_revision,manifest_json,installed_at) VALUES (?1,6506,?2,'fixture')",params![old,old_raw]).unwrap();
            target.execute("INSERT INTO platform_catalog_active(slot,package_id) VALUES (1,?1)",[old]).unwrap();
            let tx=target.transaction().unwrap();
            for row in spec["keepRows"].as_array().unwrap(){
                let node=row["nodeId"].as_str().unwrap();let month=row["billingPeriod"].as_str().unwrap();
                let(release,region,raw):(String,String,String)=original.query_row("SELECT release_id,region_object_id,record_json FROM platform_spot_month WHERE node_id=?1 AND business_month=?2 AND package_id=?3",params![node,month,old],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
                tx.execute("INSERT INTO platform_spot_month VALUES (?1,?2,?3,?4,'CN',?5,?6)",params![old,node,month,release,region,raw]).unwrap();
                let mut query=original.prepare("SELECT timestamp,payload_json FROM platform_spot_hour WHERE node_id=?1 AND business_month=?2 AND package_id=?3 ORDER BY timestamp").unwrap();
                let hours=query.query_map(params![node,month,old],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).unwrap();
                let mut insert=tx.prepare_cached("INSERT INTO platform_spot_hour VALUES (?1,?2,?3,?4,?5)").unwrap();
                for hour in hours{let(stamp,raw)=hour.unwrap();insert.execute(params![old,node,month,stamp,raw]).unwrap();}
            }
            tx.commit().unwrap();
        }
        let state=|db:&Connection|db.query_row("SELECT package_id FROM platform_catalog_active WHERE slot=1",[],|r|r.get::<_,String>(0)).unwrap();
        assert_eq!(crate::catalog_package::active_identity(&db).unwrap_err(),"CATALOG_PROJECTION_UNSUPPORTED");
        assert_eq!(crate::loopback_access::maintain_rt8_four_catalog(&mut db,&backup,&spec,&manifest,&chunks).unwrap_err(),"RT8_SCHEMA_019_REQUIRED");assert_eq!(state(&db),old);
        db.execute_batch(include_str!("../../../../database/sqlite/migrations/000019_spot_price_cache.up.sql")).unwrap();db.execute("UPDATE platform_spot_month SET package_id=NULL",[]).unwrap();db.execute("UPDATE platform_spot_hour SET package_id=NULL",[]).unwrap();
        let scope=scope_key(&cache_scope()).unwrap();for node in spec["removeNodeIds"].as_array().unwrap(){db.execute("INSERT INTO platform_spot_removed_node(scope_key,node_id) VALUES (?1,?2)",params![scope,node.as_str().unwrap()]).unwrap();}
        db.execute("UPDATE platform_catalog_package SET manifest_json='{}' WHERE package_id=?1",[old]).unwrap();
        assert_eq!(crate::loopback_access::maintain_rt8_four_catalog(&mut db,&backup,&spec,&manifest,&chunks).unwrap_err(),"RT8_OLD_IDENTITY_INVALID");assert_eq!(state(&db),old);
        db.execute("UPDATE platform_catalog_package SET manifest_json=?1 WHERE package_id=?2",params![old_raw,old]).unwrap();
        let before=crate::loopback_access::rt8_fixture_keep_hash(&db);
        let mut bad=chunks.clone();bad[0].1.push(b'x');
        assert_eq!(crate::loopback_access::maintain_rt8_four_catalog(&mut db,&backup,&spec,&manifest,&bad).unwrap_err(),"CATALOG_CHUNK_CHECKSUM_MISMATCH");assert_eq!(state(&db),old);assert_eq!(crate::loopback_access::rt8_fixture_keep_hash(&db),before);
        let installed=crate::loopback_access::maintain_rt8_four_catalog(&mut db,&backup,&spec,&manifest,&chunks).unwrap();
        assert_eq!(installed.package_id,value["packageId"]);assert_eq!(state(&db),installed.package_id);assert_eq!(crate::loopback_access::rt8_fixture_keep_hash(&db),before);
        assert_eq!(crate::catalog_package::active_identity(&db).unwrap().unwrap().package_id,installed.package_id);
        assert!(!read_spot_regions(&db,&cache_scope()).unwrap()["regions"].as_array().unwrap().is_empty());
        for(kind,_)in &chunks{assert!(crate::catalog_package::read_active_catalog(&db,kind.trim_end_matches(".json")).unwrap().is_some());}
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,i64>(0)).unwrap(),70);
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_hour",[],|r|r.get::<_,i64>(0)).unwrap(),51120);
    }
}
