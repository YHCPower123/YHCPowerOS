//! Internal technical check state, never an authorization issuer or business calendar.
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use serde::{Deserialize, Serialize};
use crate::catalog_access::ContentScope;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct UpdateSettings {
    pub revision: i64,
    pub startup_delay_minutes: i64,
    pub check_mode: String,
    pub interval_days: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct UpdateContext {
    pub environment: String,
    pub origin: String,
    pub subject_id: String,
    pub scope: ContentScope,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct CheckResult {
    pub settings: UpdateSettings,
    pub changed_categories: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct UpdateState {
    pub settings: Option<UpdateSettings>,
    pub last_successful_check_ms: Option<i64>,
    pub changed_categories: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct UpdateTarget {
    key:String,catalog_type:String,current_version:i64,content_digest:String,
    chunk_sha256:String,changed:bool,availability:String,
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct ServerCheck {package_id:String,formal_revision:i64,settings:UpdateSettings,targets:Vec<UpdateTarget>}
fn is_digest(value:&str)->bool {value.len()==64&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
pub(crate) fn read_check_response(value:serde_json::Value,scope:&ContentScope)->Result<(CheckResult,String),String>{
    let response:ServerCheck=serde_json::from_value(value).map_err(|_|"CATALOG_UPDATE_RESPONSE_INVALID")?;
    response.settings.validate()?;scope.validate()?;
    if !is_digest(&response.package_id)||response.formal_revision<1||response.targets.len()!=scope.feature_codes.len(){return Err("CATALOG_UPDATE_RESPONSE_INVALID".into());}
    let mut seen=std::collections::BTreeSet::new();let mut changed_categories=vec![];
    for target in response.targets {
        let feature=match target.catalog_type.as_str(){"geo-grid"=>"GEO_GRID","tou-plans"=>"TOU_PERIOD","proxy-tariffs"=>"PROXY_TARIFF","retail-tou-tariffs"=>"RETAIL_TOU_TARIFF",_=>return Err("CATALOG_UPDATE_RESPONSE_INVALID".into())};
        if !scope.feature_codes.iter().any(|f|f==feature)||!seen.insert(feature.to_owned())||target.key!=format!("{}.json",target.catalog_type)
            ||target.current_version!=response.formal_revision||target.availability!="AVAILABLE"||!is_digest(&target.content_digest)||!is_digest(&target.chunk_sha256){return Err("CATALOG_UPDATE_RESPONSE_INVALID".into());}
        if target.changed{changed_categories.push(feature.to_owned());}
    }
    Ok((CheckResult{settings:response.settings,changed_categories},response.package_id))
}

impl UpdateSettings {
    pub fn validate(&self)->Result<(),String> {
        const SAFE:i64=9_007_199_254_740_991;
        if !(1..=SAFE).contains(&self.revision) || !(0..=SAFE).contains(&self.startup_delay_minutes)
            || match self.check_mode.as_str() {
                "EVERY_STARTUP"=>self.interval_days.is_some(),
                "INTERVAL_DAYS"=>!self.interval_days.is_some_and(|n|(1..=SAFE).contains(&n)),
                _=>true,
            } {return Err("CATALOG_UPDATE_SETTINGS_INVALID".into());}
        Ok(())
    }
}
impl UpdateContext {
    pub(crate) fn key(&self)->Result<String,String> {
        let profile=if cfg!(feature="product-https"){
            crate::loopback_access::Profile::compiled()?
        }else{
            crate::loopback_access::Profile::named(&self.environment)?
        };
        if self.environment!=profile.environment{return Err("CATALOG_UPDATE_ENVIRONMENT_INVALID".into());}
        let origin=reqwest::Url::parse(&self.origin).map_err(|_|"CATALOG_UPDATE_CONTEXT_INVALID")?;
        // Repository keys serialize the adapter's actual origin; authentication stays
        // in LoopbackAccess. No invoke accepts a UI-provided subject or origin.
        if !(origin.scheme()=="https" || origin.scheme()=="http"&&matches!(origin.host_str(),Some("127.0.0.1"|"localhost")))
            || origin.origin().ascii_serialization()!=self.origin || uuid::Uuid::parse_str(&self.subject_id).is_err() {
            return Err("CATALOG_UPDATE_CONTEXT_INVALID".into());
        }
        profile.validate_scope(&self.scope)?;
        let mut scope=self.scope.clone();scope.feature_codes.sort();
        serde_json::to_string(&serde_json::json!({"environment":self.environment,"origin":self.origin,
            "subjectId":self.subject_id,"scope":scope})).map_err(|_|"CATALOG_UPDATE_CONTEXT_INVALID".into())
    }
}
fn categories(value:&[String])->Result<(),String> {
    const KNOWN:[&str;14]=["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF","REALTIME_TARIFF","WEATHER_RESOURCE","LOAD_POLICY","PRODUCT_CATALOG","COUPLED_PARAMETER_SUITE","MECHANISM_PRICE","ESG_MARKET_REFERENCE","PROXY_TARIFF_RULE","OPTIMIZATION_ANALYSIS_PLUGIN","FINANCIAL_CALCULATION_PLUGIN"];
    if value.iter().any(|v|!KNOWN.contains(&v.as_str())) || value.iter().collect::<std::collections::BTreeSet<_>>().len()!=value.len() {
        return Err("CATALOG_UPDATE_CATEGORIES_INVALID".into());
    }
    Ok(())
}
pub(crate) fn validate_read_receipt(receipt:&serde_json::Value,profile:crate::loopback_access::Profile,country:&str,feature:&str,at:u64)->Result<(),String> {
    if receipt["contractVersion"]!="1.0.0" || receipt["environment"]!=profile.environment
        || receipt["origin"]!=profile.origin || !profile.valid_receipt_credential(receipt)
        || receipt["clientId"]!=profile.client || receipt["featureCode"]!=feature
        || receipt["operation"]!="READ" || receipt["countryCode"]!=country || !matches!(country,"CN"|"VN")
        || receipt["scope"]!=serde_json::json!({"scopeType":"GLOBAL","ownerOemId":null}) {
        return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());
    }
    uuid::Uuid::parse_str(receipt["subjectId"].as_str().ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?).map_err(|_|"CATALOG_READ_AUTHORIZATION_INVALID")?;
    let issued=receipt["issuedAtEpochSeconds"].as_u64().ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?;
    let expires=receipt["expiresAtEpochSeconds"].as_u64().ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?;
    if !profile.valid_receipt_at(receipt,issued,expires,at) {return Err("CATALOG_READ_AUTHORIZATION_EXPIRED".into());}
    Ok(())
}
pub fn read_update_state(db:&Connection, context:&UpdateContext)->Result<UpdateState,String> {
    let row:Option<(String,Option<i64>,String)>=db.query_row(
        "SELECT settings_json,last_successful_check_ms,changed_categories_json FROM catalog_update_state WHERE context_key=?1",
        [context.key()?],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional().map_err(|e|e.to_string())?;
    let Some((raw,last_successful_check_ms,changed))=row else {
        return Ok(UpdateState{settings:None,last_successful_check_ms:None,changed_categories:vec![]});
    };
    let settings:UpdateSettings=serde_json::from_str(&raw).map_err(|_|"CATALOG_UPDATE_SETTINGS_INVALID")?;settings.validate()?;
    let changed_categories:Vec<String>=serde_json::from_str(&changed).map_err(|_|"CATALOG_UPDATE_CATEGORIES_INVALID")?;
    categories(&changed_categories)?;
    Ok(UpdateState{settings:Some(settings),last_successful_check_ms,changed_categories})
}
pub fn save_update_settings(db:&mut Connection,context:&UpdateContext,settings:&UpdateSettings)->Result<(),String> {
    settings.validate()?;let key=context.key()?;
    db.execute("INSERT INTO catalog_update_state(context_key,settings_json) VALUES(?1,?2) ON CONFLICT(context_key) DO UPDATE SET settings_json=excluded.settings_json",
        params![key,serde_json::to_string(settings).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}
pub fn commit_successful_check(db:&mut Connection,context:&UpdateContext,expected_epoch:u64,current_epoch:u64,result:&CheckResult,checked_at:i64)->Result<(),String> {
    commit_check_heads(db,context,expected_epoch,current_epoch,result,checked_at,None,None)
}
pub(crate) fn independent_heads(db:&Connection,context:&UpdateContext,applied:bool)->Result<serde_json::Value,String>{
    let column=if applied{"applied_independent_heads_json"}else{"independent_heads_json"};
    let raw:Option<String>=db.query_row(&format!("SELECT {column} FROM catalog_update_state WHERE context_key=?1"),[context.key()?],|row|row.get(0)).optional().map_err(|e|e.to_string())?;
    let value:serde_json::Value=serde_json::from_str(raw.as_deref().unwrap_or("{}")).map_err(|_|"CATALOG_UPDATE_HEADS_INVALID")?;
    if !value.is_object(){return Err("CATALOG_UPDATE_HEADS_INVALID".into());}Ok(value)
}
// Only the internal observation grows. The public product head stays strict two-field.
pub(crate) fn product_observation(country:&str,value:&serde_json::Value)->Result<(serde_json::Value,Option<serde_json::Value>),String>{
 if validate_independent_head("PRODUCT_CATALOG",country,value).is_ok(){return Ok((value.clone(),None));}
 if value.as_object().is_none_or(|o|!(o.len()==2||o.len()==3&&o.contains_key("windParameters"))||!o.contains_key("products")||!o.contains_key("methods")){return Err("CATALOG_UPDATE_HEADS_INVALID".into());}
 validate_independent_head("PRODUCT_CATALOG",country,&value["products"])?;
 crate::scene_methods::validate_observation(country,&value["methods"])?;
 if let Some(wind)=value.get("windParameters"){crate::wind_parameters::validate_head(country,wind)?;}
 Ok((value["products"].clone(),Some(value["methods"].clone())))
}
pub(crate) fn wind_observation(country:&str,value:&serde_json::Value)->Result<Option<serde_json::Value>,String>{
 product_observation(country,value)?;Ok(value.get("windParameters").cloned())
}
pub(crate) fn product_observations_same(country:&str,left:&serde_json::Value,right:&serde_json::Value)->bool{
 match(product_observation(country,left),product_observation(country,right)){
  (Ok((lp,lm)),Ok((rp,rm)))=>lp==rp&&left.get("windParameters")==right.get("windParameters")&&match(lm,rm){(Some(l),Some(r))=>l==r,(None,None)=>true,
   (Some(v),None)|(None,Some(v))=>v["support"]=="UNSUPPORTED"},_=>false,
 }
}
pub(crate) fn acknowledge_independent_head(db:&Connection,context:&UpdateContext,feature:&str,expected:&serde_json::Value)->Result<(),String>{
    if !matches!(feature,"REALTIME_TARIFF"|"WEATHER_RESOURCE"|"LOAD_POLICY"|"PRODUCT_CATALOG"|"COUPLED_PARAMETER_SUITE"|"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"|"OPTIMIZATION_ANALYSIS_PLUGIN"|"FINANCIAL_CALCULATION_PLUGIN"){return Err("CATALOG_UPDATE_HEADS_INVALID".into());}
    if independent_heads(db,context,false)?[feature]!=*expected{return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}
    let mut applied=independent_heads(db,context,true)?;applied[feature]=expected.clone();
    let changed:Vec<_>=read_update_state(db,context)?.changed_categories.into_iter().filter(|f|f!=feature).collect();
    db.execute("UPDATE catalog_update_state SET applied_independent_heads_json=?2,changed_categories_json=?3 WHERE context_key=?1",
        params![context.key()?,applied.to_string(),serde_json::to_string(&changed).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;Ok(())
}
pub(crate) fn commit_check_heads(db:&mut Connection,context:&UpdateContext,expected_epoch:u64,current_epoch:u64,result:&CheckResult,checked_at:i64,heads:Option<&serde_json::Value>,classified:Option<&serde_json::Value>)->Result<(),String> {
    if expected_epoch!=current_epoch{return Err("LOOPBACK_STALE_RESPONSE".into());}
    if !(0..=9_007_199_254_740_991).contains(&checked_at){return Err("CATALOG_UPDATE_CHECK_TIME_INVALID".into());}
    result.settings.validate()?;categories(&result.changed_categories)?;let key=context.key()?;
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO catalog_update_state(context_key,settings_json,last_successful_check_ms,changed_categories_json) VALUES(?1,?2,?3,?4) ON CONFLICT(context_key) DO UPDATE SET settings_json=excluded.settings_json,last_successful_check_ms=excluded.last_successful_check_ms,changed_categories_json=excluded.changed_categories_json",
        params![key,serde_json::to_string(&result.settings).map_err(|e|e.to_string())?,checked_at,serde_json::to_string(&result.changed_categories).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    if let Some(heads)=heads {
        if !heads.is_object(){return Err("CATALOG_UPDATE_HEADS_INVALID".into());}
        tx.execute("UPDATE catalog_update_state SET independent_heads_json=?2 WHERE context_key=?1",params![key,heads.to_string()]).map_err(|e|e.to_string())?;
    }
    if let Some(head)=classified{
        read_check_response(head.clone(),&context.scope)?;
        tx.execute("UPDATE catalog_update_state SET classified_head_json=?2 WHERE context_key=?1",params![key,head.to_string()]).map_err(|e|e.to_string())?;
    }
    tx.commit().map_err(|e|e.to_string())
}

pub(crate) fn validate_independent_head(feature:&str,country:&str,value:&serde_json::Value)->Result<(),String>{
    if matches!(feature,"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"){
        return if value.as_object().is_some_and(|o|o.len()==5&&["contractVersion","countryCode","scopeType","ownerOemId","formalRevision"].iter().all(|k|o.contains_key(*k)))
            &&value["contractVersion"]=="1.0.0"&&value["countryCode"]==country&&value["scopeType"]=="GLOBAL"&&value["ownerOemId"].is_null()
            &&value["formalRevision"].as_u64().is_some_and(|v|v<=9_007_199_254_740_991){Ok(())}else{Err("CATALOG_UPDATE_HEADS_INVALID".into())};
    }
    if feature=="COUPLED_PARAMETER_SUITE"{return crate::coupled_parameter_suite::validate_head(country,value);}
    if feature=="OPTIMIZATION_ANALYSIS_PLUGIN"{return crate::optimization_plugin::validate_head(country,value);}
    if feature=="FINANCIAL_CALCULATION_PLUGIN"{return crate::financial_capability::validate_head(country,value);}
    use serde_json::json;
    use sha2::{Digest,Sha256};
    let bad=||"CATALOG_UPDATE_HEADS_INVALID".to_owned();
    let object=value.as_object().ok_or_else(bad)?;
    if feature=="PRODUCT_CATALOG"{if object.len()!=2||value["productRevision"].as_i64().is_none_or(|n|n<0)||value["sceneRevision"].as_i64().is_none_or(|n|n<0){return Err(bad());}return Ok(());}
    if value["countryCode"]!=country||value["scope"]!=json!({"scopeType":"GLOBAL","ownerOemId":null}){return Err(bad());}
    let keys:std::collections::BTreeSet<_>=object.keys().map(String::as_str).collect();
    if feature=="WEATHER_RESOURCE"{
        if keys!=["contractVersion","countryCode","sourceYear","relationBusinessMonth","scope","revisionKind","weatherRevision","geoFormalRevision"].into_iter().collect()
            ||value["contractVersion"]!="1.0.0"||value["revisionKind"]!="GLOBAL_INVALIDATION"
            ||value["sourceYear"].as_i64().is_none_or(|v|!(1900..=2200).contains(&v))
            ||value["weatherRevision"].as_u64().is_none()||value["geoFormalRevision"].as_u64().is_none()
            ||!value["relationBusinessMonth"].as_str().is_some_and(crate::catalog_query_cache::valid_month){return Err(bad());}
        return Ok(());
    }
    let rows_key=match feature{"LOAD_POLICY"=>"configurations","REALTIME_TARIFF"=>"months",_=>return Err(bad())};
    let expected:std::collections::BTreeSet<_>=if feature=="LOAD_POLICY"{["countryCode","scope","configurations","contentDigest"].into_iter().collect()}else{["countryCode","scope","months","contentDigest","formalRevision"].into_iter().collect()};
    if keys!=expected||feature=="REALTIME_TARIFF"&&value["formalRevision"].as_u64().is_none(){return Err(bad());}
    let rows=value[rows_key].as_array().ok_or_else(bad)?;if rows.len()>5000{return Err(bad());}
    let mut seen=std::collections::BTreeSet::new();let mut default_count=0;
    for row in rows{
        let keys:std::collections::BTreeSet<_>=row.as_object().ok_or_else(bad)?.keys().map(String::as_str).collect();
        let id_key=if feature=="LOAD_POLICY"{"policyId"}else{"releaseId"};
        let identity=row[id_key].as_str().ok_or_else(bad)?;
        if uuid::Uuid::parse_str(identity).is_err()||!seen.insert(identity){return Err(bad());}
        if feature=="LOAD_POLICY"{
            if keys!=["policyId","publishedRevision","systemDefault"].into_iter().collect()||row["publishedRevision"].as_u64().is_none_or(|v|v<1)||!row["systemDefault"].is_boolean(){return Err(bad());}
            if row["systemDefault"]==true{default_count+=1;}
        }else{
            if keys!=["nodeId","regionObjectId","billingPeriod","releaseId","displayName","inputSha256"].into_iter().collect()
                ||["nodeId","regionObjectId"].iter().any(|key|row[*key].as_str().is_none_or(|id|uuid::Uuid::parse_str(id).is_err()))
                ||!row["billingPeriod"].as_str().is_some_and(crate::catalog_query_cache::valid_month)
                ||row["displayName"].as_str().is_none_or(|name|name.trim().is_empty())
                ||row["inputSha256"].as_str().is_none_or(|hash|!is_digest(hash)){return Err(bad());}
        }
    }
    if default_count>1{return Err(bad());}
    let mut content=value.clone();content.as_object_mut().ok_or_else(bad)?.remove("contentDigest");content.as_object_mut().ok_or_else(bad)?.remove("formalRevision");
    let actual=format!("{:x}",Sha256::digest(content.to_string().as_bytes()));
    if value["contentDigest"]!=actual{return Err(bad());}Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn https_wechat_receipts_allow_small_issuance_skew_only() {
        let profile = crate::loopback_access::Profile {
            environment: "staging", origin: "https://staging.example.com",
            client: "desktop-product", credential: "wechat-product-session",
            identifier: "com.yhcpoweros.product.staging",
        };
        let issued = 1_794_922_061;
        let expires = issued + 604_800;
        let receipt = serde_json::json!({
            "contractVersion": "1.0.0", "environment": profile.environment,
            "origin": profile.origin, "credentialId": profile.credential, "clientId": profile.client,
            "featureCode": "GEO_GRID", "operation": "READ", "countryCode": "CN",
            "scope": {"scopeType": "GLOBAL", "ownerOemId": null},
            "subjectId": "00000000-0000-4000-8000-000000000001",
            "issuedAtEpochSeconds": issued, "expiresAtEpochSeconds": expires
        });
        assert!(super::validate_read_receipt(&receipt, profile, "CN", "GEO_GRID", issued - 3).is_ok());
        assert!(super::validate_read_receipt(&receipt, profile, "CN", "GEO_GRID", issued - 15).is_ok());
        assert!(super::validate_read_receipt(&receipt, profile, "CN", "GEO_GRID", issued - 16).is_err());
        assert!(super::validate_read_receipt(&receipt, profile, "CN", "GEO_GRID", expires).is_err());
    }
    #[test]fn product_head_is_two_revisions_not_business_body_or_hash(){let value=serde_json::json!({"productRevision":688,"sceneRevision":54});assert!(validate_independent_head("PRODUCT_CATALOG","CN",&value).is_ok());assert!(categories(&["PRODUCT_CATALOG".into()]).is_ok());assert!(validate_independent_head("PRODUCT_CATALOG","CN",&serde_json::json!({"productRevision":-1,"sceneRevision":54})).is_err());assert!(validate_independent_head("PRODUCT_CATALOG","CN",&serde_json::json!({"productRevision":688,"sceneRevision":54,"products":[]})).is_err());}
    use super::*;
    use serde_json::json;
    fn context(country:&str)->UpdateContext {
        serde_json::from_value(json!({"environment":"local","origin":"http://127.0.0.1:18205","subjectId":"b14a409b-8f1f-4d8b-89f0-790d539f18e8","scope":{"countryCode":country,"scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["GEO_GRID","PROXY_TARIFF","RETAIL_TOU_TARIFF","TOU_PERIOD"]}})).unwrap()
    }
    fn settings()->UpdateSettings {UpdateSettings{revision:1,startup_delay_minutes:10,check_mode:"INTERVAL_DAYS".into(),interval_days:Some(7)}}
    fn result()->CheckResult {CheckResult{settings:settings(),changed_categories:vec!["TOU_PERIOD".into()]}}
    #[test]fn wind_parameter_observation_extends_only_internal_product_check_not_public_head(){
      let old=serde_json::json!({"products":{"productRevision":2,"sceneRevision":0},"methods":{"countryCode":"CN","support":"UNSUPPORTED"}});
      let mut current=old.clone();current["windParameters"]=serde_json::json!({"countryCode":"CN","windRevision":0});
      assert!(product_observation("CN",&current).is_ok(),"WIND internal observation is missing");
      assert!(!product_observations_same("CN",&old,&current));
      assert!(product_observations_same("CN",&current,&current));
      assert!(validate_independent_head("PRODUCT_CATALOG","CN",&current).is_err());
      let mut bad=current.clone();bad["windParameters"]["countryCode"]=serde_json::json!("VN");assert!(product_observation("CN",&bad).is_err());
    }
    fn db()->Connection {let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();db}

    #[test]
    fn catalog_update_check_response_accepts_only_four_granted_heads_and_formal_settings(){
        let scope=context("CN").scope;
        let targets:Vec<_>=[("geo-grid","GEO_GRID"),("proxy-tariffs","PROXY_TARIFF"),("retail-tou-tariffs","RETAIL_TOU_TARIFF"),("tou-plans","TOU_PERIOD")].iter().map(|(kind,_)|json!({"key":format!("{kind}.json"),"catalogType":kind,"currentVersion":42,"contentDigest":"a".repeat(64),"chunkSha256":"b".repeat(64),"changed":*kind=="tou-plans","availability":"AVAILABLE"})).collect();
        let value=json!({"formalRevision":42,"packageId":"c".repeat(64),"settings":settings(),"targets":targets});
        let(result,package)=read_check_response(value.clone(),&scope).expect("validated small check response");
        assert_eq!(package,"c".repeat(64));assert_eq!(result.settings,settings());assert_eq!(result.changed_categories,["TOU_PERIOD"]);
        let mut body=value.clone();body["records"]=json!([]);assert!(read_check_response(body,&scope).is_err());
        let mut body=value.clone();body["targets"][0]["records"]=json!([]);assert!(read_check_response(body,&scope).is_err());
        let mut body=value.clone();body["targets"][0]["currentVersion"]=json!(43);assert!(read_check_response(body,&scope).is_err());
        let mut body=value.clone();body["targets"][0]["catalogType"]=json!("realtime-tariffs");assert!(read_check_response(body,&scope).is_err());
        let mut body=value.clone();body["settings"]["intervalDays"]=json!(0);assert!(read_check_response(body,&scope).is_err());
        let mut body=value;body["targets"].as_array_mut().unwrap().pop();assert!(read_check_response(body,&scope).is_err());
    }

    #[test]
    fn catalog_update_read_receipt_never_changes_country_feature_subject_origin_or_expiry() {
        let profile=crate::loopback_access::Profile::named("local").unwrap();
        let receipt=json!({"contractVersion":"1.0.0","environment":"local","origin":"http://127.0.0.1:18205","credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"GEO_GRID","operation":"READ","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":100,"expiresAtEpochSeconds":604900});
        assert!(validate_read_receipt(&receipt,profile,"CN","GEO_GRID",100).is_ok());
        assert!(validate_read_receipt(&receipt,profile,"VN","GEO_GRID",100).is_err());
        assert!(validate_read_receipt(&receipt,profile,"CN","TOU_PERIOD",100).is_err());
        assert!(validate_read_receipt(&receipt,profile,"CN","GEO_GRID",604900).is_err());
        assert!(validate_read_receipt(&receipt,profile,"CN","GEO_GRID",99).is_err());
        for key in ["subjectId","origin","credentialId","operation","environment","clientId"] {
            let mut wrong=receipt.clone();wrong[key]=json!("untrusted");assert!(validate_read_receipt(&wrong,profile,"CN","GEO_GRID",101).is_err());
        }
    }

    #[test]
    fn catalog_update_empty_state_has_no_invented_settings_or_success_date() {
        let db=db();let state=read_update_state(&db,&context("CN")).unwrap();
        assert!(state.settings.is_none());assert!(state.last_successful_check_ms.is_none());assert!(state.changed_categories.is_empty());
    }
    #[test]
    fn catalog_update_success_is_read_back_after_real_sqlite_close_and_reopen() {
        // Only a new task-owned temporary file, never the user's SQLite path.
        let path=std::env::temp_dir().join(format!("yhc-update-{}.sqlite3",uuid::Uuid::new_v4()));
        assert!(!path.exists());
        {
            let mut db=crate::working_draft::open_database(&path).unwrap();
            commit_successful_check(&mut db,&context("CN"),8,8,&result(),1791556000123).unwrap();
        }
        let db=crate::working_draft::open_initialized_database(&path).unwrap();
        let state=read_update_state(&db,&context("CN")).unwrap();
        assert_eq!(state.settings,Some(settings()));assert_eq!(state.last_successful_check_ms,Some(1791556000123));
        assert_eq!(state.changed_categories,["TOU_PERIOD"]);
        assert!(read_update_state(&db,&context("VN")).unwrap().settings.is_none());
        drop(db);std::fs::remove_file(&path).unwrap();
    }
    #[test]
    fn catalog_update_settings_only_do_not_fabricate_a_successful_check() {
        let mut db=db();save_update_settings(&mut db,&context("CN"),&settings()).unwrap();
        let state=read_update_state(&db,&context("CN")).unwrap();
        assert_eq!(state.settings,Some(settings()));assert!(state.last_successful_check_ms.is_none());
    }
    #[test]
    fn catalog_update_late_session_and_invalid_settings_do_not_overwrite() {
        let mut db=db();commit_successful_check(&mut db,&context("CN"),8,8,&result(),1791556000123).unwrap();
        assert!(commit_successful_check(&mut db,&context("CN"),8,9,&result(),1791556000124).is_err());
        let mut invalid=settings();invalid.interval_days=Some(0);
        assert!(save_update_settings(&mut db,&context("CN"),&invalid).is_err());
        assert_eq!(read_update_state(&db,&context("CN")).unwrap().last_successful_check_ms,Some(1791556000123));
        assert_eq!(read_update_state(&db,&context("CN")).unwrap().settings,Some(settings()));
    }
    #[test]
    fn catalog_update_late_database_failure_is_atomic_and_preserves_existing_state() {
        let mut db=db();commit_successful_check(&mut db,&context("CN"),8,8,&result(),1791556000123).unwrap();
        db.execute_batch("CREATE TRIGGER fail_check BEFORE UPDATE ON catalog_update_state WHEN NEW.last_successful_check_ms>1791556000123 BEGIN SELECT RAISE(ABORT,'CHECK_WRITE_FAILED'); END;").unwrap();
        let mut changed=result();changed.settings.revision=2;changed.settings.interval_days=Some(3);
        assert!(commit_successful_check(&mut db,&context("CN"),8,8,&changed,1791556000124).is_err());
        assert!(db.is_autocommit());let state=read_update_state(&db,&context("CN")).unwrap();
        assert_eq!(state.settings,Some(settings()));assert_eq!(state.last_successful_check_ms,Some(1791556000123));
        assert_eq!(state.changed_categories,["TOU_PERIOD"]);
    }
}
