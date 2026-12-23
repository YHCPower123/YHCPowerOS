//! Adapter-owned authorization. No UI-provided identity, grant, wallet or membership policy.
use sha2::{Digest, Sha256};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct ContentScope {
    pub country_code: String,
    pub scope_type: String,
    pub owner_oem_id: Option<String>,
    pub feature_codes: Vec<String>,
}
impl ContentScope {
    pub fn validate(&self) -> Result<(), String> {
        let features=["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF","REALTIME_TARIFF"];
        if self.country_code.len()!=2 || !self.country_code.bytes().all(|b| b.is_ascii_uppercase())
            || self.feature_codes.is_empty() || self.feature_codes.iter().any(|f| !features.contains(&f.as_str()))
            || self.feature_codes.iter().collect::<std::collections::HashSet<_>>().len()!=self.feature_codes.len()
            || !(self.scope_type=="GLOBAL" && self.owner_oem_id.is_none()
                || self.scope_type=="OEM" && self.owner_oem_id.as_ref().is_some_and(|s| uuid::Uuid::parse_str(s).is_ok()))
        { return Err("CATALOG_CONTENT_SCOPE_INVALID".into()); }
        Ok(())
    }
    pub fn query(&self) -> Result<String,String> {
        self.validate()?;
        let mut features=self.feature_codes.clone(); features.sort();
        Ok(format!("countryCode={}&scopeType={}&featureCodes={}{}",self.country_code,self.scope_type,
            features.join(","),self.owner_oem_id.as_ref().map(|id|format!("&ownerOemId={id}")).unwrap_or_default()))
    }
    pub fn matches(&self, value: &Value) -> bool {
        let Ok(mut other)=serde_json::from_value::<Self>(value.clone()) else {return false};
        let mut requested=self.clone(); requested.feature_codes.sort(); other.feature_codes.sort();
        requested==other
    }
}

pub trait CatalogAccessProvider: Send + Sync {
    // Implementation must authenticate outside the request and return this request plus its decision.
    fn decide(&self, request: &Value) -> Result<Value,String>;
    fn available_scopes(&self) -> Result<Vec<ContentScope>,String> { Ok(Vec::new()) }
    /// Adapter-authenticated cache key only; never a UI-provided identity.
    fn query_context(&self,_country:&str)->Result<Option<crate::catalog_update::UpdateContext>,String>{Ok(None)}
}
#[derive(Default)]
pub struct CatalogAccess(pub Option<Arc<dyn CatalogAccessProvider>>);
impl CatalogAccess {
    pub fn available_scopes(&self)->Result<Vec<ContentScope>,String> {
        let scopes=self.0.as_ref().ok_or("CATALOG_AUTH_NOT_CONFIGURED")?.available_scopes()?;
        for scope in &scopes { self.require(scope,"READ")?; }
        Ok(scopes)
    }

    pub fn require(&self, scope: &ContentScope, operation: &str) -> Result<(),String> {
        scope.validate()?;
        let provider=self.0.as_ref().ok_or("CATALOG_AUTH_NOT_CONFIGURED")?;
        for feature in &scope.feature_codes {
            let request=json!({"featureCode":feature,"operation":operation,"countryCode":scope.country_code,
                "scope":{"scopeType":scope.scope_type,"ownerOemId":scope.owner_oem_id}});
            let response=provider.decide(&request)?;
            if response["request"]!=request {return Err("CATALOG_AUTH_REQUEST_MISMATCH".into());}
            let decision=&response["decision"];
            if decision["contractVersion"]!="1.0.0" || decision["kind"]!="DECISION" || decision["allowed"]!=true
                || !matches!(decision["reason"].as_str(),Some("ALLOWED_EDITION"|"ALLOWED_GRANT")) {
                return Err(decision["reason"].as_str().unwrap_or("CATALOG_AUTH_INVALID").into());
            }
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn realtime_scope_is_explicit_and_still_requires_its_own_authorization(){
        let scope=ContentScope{country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["REALTIME_TARIFF".into()]};
        assert_eq!(scope.query().unwrap(),"countryCode=CN&scopeType=GLOBAL&featureCodes=REALTIME_TARIFF");
        assert_eq!(CatalogAccess::default().require(&scope,"READ").unwrap_err(),"CATALOG_AUTH_NOT_CONFIGURED");
    }
    #[test]
    fn catalog_access_rejects_unconfigured_and_scope_confusion() {
        let scope=ContentScope{country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["TOU_PERIOD".into()]};
        assert_eq!(CatalogAccess::default().require(&scope,"READ").unwrap_err(),"CATALOG_AUTH_NOT_CONFIGURED");
        assert!(!scope.matches(&json!({"countryCode":"VN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["TOU_PERIOD"]})));
    }
    #[test]
    fn realtime_request_requires_matching_independent_provider_decision() {
        struct TestAdapter { allowed: bool, mismatch: bool }
        impl CatalogAccessProvider for TestAdapter {
            fn decide(&self, request:&Value)->Result<Value,String> {
                let mut returned=request.clone();
                if self.mismatch { returned["featureCode"]=json!("TOU_PERIOD"); }
                Ok(json!({"request":returned,"decision":{"contractVersion":"1.0.0","kind":"DECISION",
                    "allowed":self.allowed,"reason":if self.allowed {"ALLOWED_EDITION"} else {"DENIED_EDITION"}}}))
            }
        }
        let scope=ContentScope{country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["REALTIME_TARIFF".into()]};
        let denied=CatalogAccess(Some(Arc::new(TestAdapter{allowed:false,mismatch:false})));
        assert_eq!(denied.require(&scope,"READ").unwrap_err(),"DENIED_EDITION");
        let mismatch=CatalogAccess(Some(Arc::new(TestAdapter{allowed:true,mismatch:true})));
        assert_eq!(mismatch.require(&scope,"READ").unwrap_err(),"CATALOG_AUTH_REQUEST_MISMATCH");
        let allowed=CatalogAccess(Some(Arc::new(TestAdapter{allowed:true,mismatch:false})));
        assert!(allowed.require(&scope,"READ").is_ok());
    }
    #[test]
    fn catalog_access_consumes_shared_decisions_without_implementing_policy() {
        struct TestAdapter(Value);
        impl CatalogAccessProvider for TestAdapter {
            fn decide(&self,request:&Value)->Result<Value,String>{Ok(json!({"request":request,"decision":self.0}))}
        }
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/catalog-access-behavior.json")).unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let request=&case["input"]["request"];
            let scope:ContentScope=serde_json::from_value(json!({"countryCode":request["countryCode"],
                "scopeType":request["scope"]["scopeType"],"ownerOemId":request["scope"]["ownerOemId"],
                "featureCodes":[request["featureCode"]]})).unwrap();
            let gate=CatalogAccess(Some(Arc::new(TestAdapter(case["expected"]["decision"].clone()))));
            assert_eq!(gate.require(&scope,request["operation"].as_str().unwrap()).is_ok(),case["expected"]["decision"]["allowed"]==true);
        }
    }
}

struct SelectionRead {
    revision:i64,
    projection:Option<String>,
    record:Value,
    geo:Option<Value>,
    authenticated_geo:bool,
    source_mappings:Vec<Value>,
}
fn read_selection(db:&rusqlite::Connection,gate:&CatalogAccess,country:&str,kind:&str,feature:&str,selection:&Value,selected_region:Option<&Value>)->Result<SelectionRead,String>{
    if let Some(active)=crate::catalog_package::active_identity(db)? {
        if active.package_id==selection["packageId"].as_str().unwrap_or("") {
            let content=active.content_scope.as_ref().ok_or("CATALOG_CONTENT_SCOPE_MISSING")?;
            if content["countryCode"]!=country || (kind!="geo-grid" && (content["scopeType"]!=selection["scopeType"] || content["ownerOemId"]!=selection["ownerOemId"]))
                || !content["featureCodes"].as_array().is_some_and(|fs|fs.iter().any(|f|f==feature)) {return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());}
            let chunk=crate::catalog_package::read_active_catalog(db,kind)?.ok_or("CATALOG_NO_INSTALLED_PACKAGE")?;
            let record=chunk.content["records"].as_array().and_then(|rs|rs.iter().find(|r|r["release"]["releaseId"]==selection["releaseId"])).ok_or("CATALOG_SELECTION_RECORD_MISSING")?.clone();
            let source_mappings=chunk.content["sourceMappings"].as_array().cloned().unwrap_or_default();
            return Ok(SelectionRead{revision:active.formal_revision,projection:active.projection,record,geo:if kind=="geo-grid"{Some(chunk.content)}else{None},authenticated_geo:false,source_mappings});
        }
    }
    let context=gate.0.as_ref().ok_or("CATALOG_AUTH_NOT_CONFIGURED")?.query_context(country)?.ok_or("CATALOG_NO_INSTALLED_PACKAGE")?;
    if context.scope.country_code!=country || context.scope.scope_type!=selection["scopeType"].as_str().unwrap_or("")
        || serde_json::json!(context.scope.owner_oem_id)!=selection["ownerOemId"] || !context.scope.feature_codes.iter().any(|f|f==feature) {return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());}
    let entry=crate::catalog_query_cache::find_selection(db,&context,kind,selection,selected_region)?.ok_or("CATALOG_SELECTION_RECORD_MISSING")?;
    // This is only the selected record and its explicit server-returned mapping,
    // not a reconstructed catalog chunk or a VerifiedLocalCatalog.
    let source_mappings=if let Some(source)=entry.response.get("sourcePriceAreaObjectId"){vec![json!({"targetPriceAreaObjectId":entry.response["priceAreaObjectId"],"sourcePriceAreaObjectId":source})]}else{vec![]};
    Ok(SelectionRead{revision:entry.formal_revision,projection:Some("business-1".into()),record:entry.response["record"].clone(),geo:None,authenticated_geo:kind=="geo-grid",source_mappings})
}

/// Only newly selected catalog values consult current authorization/catalogs.
/// Unchanged historical selections bypass this path, including rename-only saves.
pub fn verify_new_selections(db: &rusqlite::Connection, next: &Value, previous: Option<&Value>, gate: &CatalogAccess) -> Result<(),String> {
    let country=next["countryCode"].as_str().unwrap_or("CN");
    let area=&next["geoSelection"]["data"]["priceAreaObjectId"];
    let same_location=previous.is_some_and(|old| old["countryCode"].as_str().unwrap_or("CN")==country
        && &old["geoSelection"]["data"]["priceAreaObjectId"]==area);
    for (field,catalog_type,feature) in [("geoSelection","geo-grid","GEO_GRID"),("touSelection","tou-plans","TOU_PERIOD"),
        ("tariffSelection","proxy-tariffs","PROXY_TARIFF"),("retailSelection","retail-tou-tariffs","RETAIL_TOU_TARIFF")] {
        let value=&next[field];
        if value.is_null() || (same_location && previous.is_some_and(|old| &old[field]==value)) {continue;}
        let scope=ContentScope{country_code:country.into(),scope_type:value["scopeType"].as_str().unwrap_or("").into(),
            owner_oem_id:value["ownerOemId"].as_str().map(str::to_owned),feature_codes:vec![feature.into()]};
        if value["source"]=="PERSONAL" {
            let copy=crate::personal_price_library::read_personal_price_copy(db,value["copyId"].as_str().unwrap_or(""))?
                .ok_or("PERSONAL_PRICE_COPY_MISSING")?;
            let mut source_scope=crate::personal_price_library::personal_source_scope(db,&copy)?;
            if source_scope.country_code!=country || !source_scope.feature_codes.iter().any(|f|f==feature)
                || source_scope.scope_type!=scope.scope_type || source_scope.owner_oem_id!=scope.owner_oem_id {
                return Err("PERSONAL_PRICE_SOURCE_SCOPE_MISMATCH".into());
            }
            source_scope.feature_codes=vec![feature.into()];
            gate.require(&source_scope,"READ")?;
            if (!area.is_null() && copy.price_area_object_id!=area.as_str().unwrap_or("")) || value["copyRevision"].as_i64()!=Some(copy.revision)
                || !copy.records.iter().any(|r| r.month==value["month"].as_str().unwrap_or("") && r.data==value["data"]
                    && r.source_release==value["sourceRelease"]) {return Err("PERSONAL_PRICE_SELECTION_INVALID".into());}
            let stored=copy.records.iter().find(|r| r.catalog_type==catalog_type && r.month==value["month"].as_str().unwrap_or("")
                && r.source_release==value["sourceRelease"] && r.data==value["data"]).ok_or("PERSONAL_PRICE_SELECTION_INVALID")?;
            let hash=format!("{:x}",Sha256::digest(serde_json::to_vec(&stored.data).map_err(|e|e.to_string())?));
            if value["packageId"].as_str()!=Some(copy.source_package_id.as_str())
                || value["priceAreaObjectId"].as_str()!=Some(copy.price_area_object_id.as_str())
                || value["contentHash"].as_str()!=Some(hash.as_str())
                || ["objectId","releaseId","schemaVersion","categoryCode","scopeType","ownerOemId","validFrom","validTo","sourceRefs"]
                    .iter().any(|key|value[*key]!=stored.source_release[*key]) {
                return Err("PERSONAL_PRICE_SELECTION_INVALID".into());
            }
            continue;
        }
        gate.require(&scope,"READ")?;
        let selected_region=next["geoSelection"]["selectionContext"].get("selectedRegionObjectId").or_else(||next["geoSelection"]["data"].get("regionObjectId"));
        let source=read_selection(db,gate,country,catalog_type,feature,value,selected_region)?;
        let record=&source.record;
        if source.projection.as_deref()==Some("business-1") {
            crate::catalog_business::validate_selection(value)?;
            if value["business"]["record"]!=*record || value["business"]["formalRevision"].as_i64()!=Some(source.revision) {
                return Err("CATALOG_SELECTION_RECORD_MISMATCH".into());
            }
        } else if value.get("business").is_some() {return Err("CATALOG_PROJECTION_MISMATCH".into());}
        let release=&record["release"];
        let month=value["selectionContext"]["month"].as_str().ok_or("DRAFT_SELECTION_CONTEXT_MISMATCH")?;
        let hash=format!("{:x}",Sha256::digest(serde_json::to_vec(&record["data"]).map_err(|e|e.to_string())?));
        if value["contentHash"].as_str()!=Some(hash.as_str()) || release["validFrom"]!=value["validFrom"]
            || release["validTo"]!=value["validTo"] || record["data"]!=value["data"] || release["objectId"]!=value["objectId"] || release["scopeType"]!=value["scopeType"]
            || release["ownerOemId"]!=value["ownerOemId"] || release["schemaVersion"]!=value["schemaVersion"]
            || release["categoryCode"]!=value["categoryCode"] || release["sourceRefs"]!=value["sourceRefs"]
            || release["status"]!="PUBLISHED" || !release["businessMonth"].as_str().is_some_and(|m|m<=month)
            || release["businessEndMonth"].as_str().is_some_and(|m|m<=month)
            || release["stoppedFromMonth"].as_str().is_some_and(|m|m<=month) {
            return Err("CATALOG_SELECTION_RECORD_MISMATCH".into());
        }
        if field=="retailSelection" && value["schemaVersion"]=="2.0.0" {
            crate::residential_tariff::validate_selection(value)?;
            if area.is_null() || area != &value["data"]["priceAreaObjectId"] { return Err("DRAFT_SELECTION_CONTEXT_MISMATCH".into()); }
            if value["residential"]["record"] != *record || value["residential"]["formalRevision"].as_i64() != Some(source.revision) {
                return Err("CATALOG_SELECTION_RECORD_MISMATCH".into());
            }
        }
        // Cached GEO has already been selected by the authenticated original
        // resolver for this exact administrative path. Do not fabricate a full
        // geo chunk to repeat ancestor selection; all record/source checks above
        // still apply, including original business/hash/month validation.
        if field=="geoSelection" && !source.authenticated_geo {
            let geo=source.geo.as_ref().ok_or("CATALOG_SELECTION_RECORD_MISSING")?;
            if geo["selectionExclusions"].as_array().is_some_and(|rows|rows.iter().any(|r|r["releaseId"]==value["releaseId"])) {return Err("CATALOG_GEO_SELECTION_EXCLUDED".into());}
            let rows=geo["records"].as_array().ok_or("CATALOG_SELECTION_RECORD_MISSING")?;
            if let Some(region) = value["selectionContext"].get("selectedRegionObjectId") {
                let binding=geo_binding_for_region(rows,geo["absences"].as_array().map(Vec::as_slice).unwrap_or(&[]),
                    geo["selectionExclusions"].as_array().map(Vec::as_slice).unwrap_or(&[]),
                    region.as_str().ok_or("CATALOG_ADMIN_PATH_INVALID")?,month,Some(country))?;
                if binding["release"]["releaseId"] != value["releaseId"] {return Err("CATALOG_GEO_BINDING_PRIORITY_MISMATCH".into());}

            } else {
            for (category,object) in [("ADMIN_REGION",&record["data"]["regionObjectId"]),("PRICE_AREA",&record["data"]["priceAreaObjectId"])] {
                let current=rows.iter().filter(|r| r["release"]["categoryCode"]==category && &r["release"]["objectId"]==object
                    && r["release"]["businessMonth"].as_str().is_none_or(|m|m<=month)
                    && r["release"]["businessEndMonth"].as_str().is_none_or(|m|month<m)
                    && r["release"]["stoppedFromMonth"].as_str().is_none_or(|m|month<m)).collect::<Vec<_>>();
                if current.len()!=1 || current[0]["release"]["status"]!="PUBLISHED" {
                    return Err("CATALOG_GEO_BASE_NOT_CURRENT".into());
                }
            }
            }
        }
        if field=="touSelection" {
            let area=&value["selectionContext"]["targetPriceAreaObjectId"];
            let number=month.get(5..).and_then(|s|s.parse::<u64>().ok()).ok_or("CATALOG_MONTH_INVALID")?;
            if !value["data"]["periods"].as_array().is_some_and(|ps|ps.iter().any(|p|p["month"].as_u64()==Some(number))) {
                return Err("CATALOG_TOU_MONTH_MISSING".into());
            }

            let mappings=source.source_mappings.iter().filter(|r|&r["targetPriceAreaObjectId"]==area).collect::<Vec<_>>();
            let source=mappings.first().map(|r|&r["sourcePriceAreaObjectId"]).unwrap_or(area);
            if mappings.len()>1 || source!=&value["selectionContext"]["sourcePriceAreaObjectId"] {
                return Err("CATALOG_SELECTION_SOURCE_MISMATCH".into());
            }
        }
    }
    Ok(())
}

/// Shared by new project selections and local library copying; legacy saved values are untouched.
pub(crate) fn geo_binding_for_region<'a>(rows: &'a [Value], absences: &[Value], exclusions: &[Value], selected: &str, month: &str, country: Option<&str>) -> Result<&'a Value,String> {
    let in_month=|r:&Value| r["release"]["businessMonth"].as_str().is_none_or(|m|m<=month)
        && r["release"]["businessEndMonth"].as_str().is_none_or(|m|month<m);
    let usable=|r:&Value| r["release"]["status"]=="PUBLISHED"
        && r["release"]["stoppedFromMonth"].as_str().is_none_or(|m|month<m);
    let gap=|category:&str,region:&Value,coverage:Option<&str>,record:Option<&Value>| absences.iter().any(|a| {
        a["categoryCode"]==category && a["scopeType"].as_str().is_none_or(|s|s=="GLOBAL") && a["ownerOemId"].is_null()
        && a["validFrom"].as_str().and_then(|s|s.get(..7)).is_some_and(|m|m<=month)
        && a["validTo"].as_str().and_then(|s|s.get(..7)).is_none_or(|m|month<m)
        && !record.is_some_and(|r| r["release"]["businessMonth"].as_str().is_some_and(|m|
            a["validFrom"].as_str().and_then(|s|s.get(..7)).is_some_and(|start|m>start || (m>=start && a["deletedReleaseId"].is_string() && r["release"]["releaseId"]!=a["deletedReleaseId"]))))
        && if let Some(c)=coverage {&a["businessKey"]["regionObjectId"]==record.map(|r|&r["data"]["regionObjectId"]).unwrap_or(&region["release"]["objectId"]) && a["businessKey"]["coverageType"]==c}
            else if category=="ADMIN_REGION" {a["businessKey"]["regionCode"]==region["data"]["regionCode"]}
            else {a["businessKey"]["priceAreaCode"]==region["data"]["priceAreaCode"]}
    });
    let path_for=|start:&str| -> Result<Vec<&'a Value>,String> {
        let mut id=start.to_string();let mut seen=std::collections::HashSet::new();let mut path=Vec::new();
        loop {
            if !seen.insert(id.clone()){return Err("CATALOG_ADMIN_PATH_INVALID".into());}
            let current=rows.iter().filter(|r|r["release"]["categoryCode"]=="ADMIN_REGION" && r["release"]["objectId"].as_str()==Some(id.as_str()) && in_month(r) && !gap("ADMIN_REGION",r,None,Some(r))).collect::<Vec<_>>();
            if current.len()!=1 || !usable(current[0]) || current[0]["data"]["active"]!=true {return Err("CATALOG_ADMIN_PATH_INVALID".into());}
            let r=current[0];path.push(r);
            if r["data"]["parentRegionReleaseId"].is_null(){break;}
            id=rows.iter().find(|p|p["release"]["categoryCode"]=="ADMIN_REGION" && p["release"]["releaseId"]==r["data"]["parentRegionReleaseId"])
                .and_then(|p|p["release"]["objectId"].as_str()).ok_or("CATALOG_ADMIN_PATH_INVALID")?.to_string();
        }
        Ok(path)
    };
    let path=path_for(selected)?;
    if let Some(expected)=country {
        let root=path.last().ok_or("CATALOG_ADMIN_PATH_INVALID")?;
        let matches=if root["data"]["level"]=="COUNTRY" {root["data"]["regionCode"]==expected}
            else {expected=="CN" && root["data"]["regionCode"].as_str().is_some_and(|c|c.starts_with("CN_"))};
        if !matches {return Err("CATALOG_ADMIN_PATH_INVALID".into());}
    }

    let bindings=rows.iter().filter(|r|r["release"]["categoryCode"]=="REGION_PRICE_AREA_BINDING" && r["release"]["scopeType"]=="GLOBAL"
        && in_month(r) && r["release"]["businessMonth"].is_string()
        && !gap("REGION_PRICE_AREA_BINDING",r,r["data"]["coverageType"].as_str(),Some(r)) && !exclusions.iter().any(|e|e["releaseId"]==r["release"]["releaseId"])).collect::<Vec<_>>();
    let mut chosen=Vec::new();
    for r in &path {
        chosen=bindings.iter().copied().filter(|b|b["data"]["regionObjectId"]==r["release"]["objectId"] && b["data"]["coverageType"]=="COMBINATION").collect();
        if !chosen.is_empty(){break;}
        if gap("REGION_PRICE_AREA_BINDING",r,Some("COMBINATION"),None){return Err("CATALOG_EXPLICIT_ABSENCE".into());}
    }
    if chosen.is_empty(){
        let province=path.iter().find(|r|r["data"]["level"]=="PROVINCE").ok_or("CATALOG_ADMIN_PATH_INVALID")?;
        chosen=bindings.iter().copied().filter(|b|b["data"]["regionObjectId"]==province["release"]["objectId"] && b["data"]["coverageType"]=="PROVINCE_DEFAULT").collect();
        if chosen.is_empty() && gap("REGION_PRICE_AREA_BINDING",province,Some("PROVINCE_DEFAULT"),None){return Err("CATALOG_EXPLICIT_ABSENCE".into());}
    }
    if chosen.len()!=1 || !usable(chosen[0]) {return Err("CATALOG_GEO_BINDING_NOT_UNIQUE".into());}
    let binding=chosen[0];
    for b in &bindings {
        if b["data"]["coverageType"]=="COMBINATION" && usable(b) && b["data"]["priceAreaObjectId"]!=binding["data"]["priceAreaObjectId"]
            && path_for(b["data"]["regionObjectId"].as_str().unwrap_or("")).is_ok_and(|p|p.iter().any(|r|r["release"]["objectId"]==selected)) {
            return Err("CATALOG_GEO_BINDING_NOT_UNIQUE".into());
        }
    }
    let areas=rows.iter().filter(|r|r["release"]["categoryCode"]=="PRICE_AREA" && r["release"]["objectId"]==binding["data"]["priceAreaObjectId"] && in_month(r) && !gap("PRICE_AREA",r,None,Some(r))).collect::<Vec<_>>();
    if areas.len()!=1 || !usable(areas[0]){return Err("CATALOG_GEO_BASE_NOT_CURRENT".into());}
    Ok(binding)
}

#[cfg(test)]
mod inherited_binding_tests {
    use super::geo_binding_for_region;
    use serde_json::{json,Value};
    #[test]
    fn province_inheritance_respects_child_priority_exclusions_and_absences() {
        let row=|id:&str,category:&str,data:Value|json!({"release":{"objectId":id,"releaseId":format!("{id}-release"),
            "categoryCode":category,"scopeType":"GLOBAL","status":"PUBLISHED","businessMonth":"2020-01"},"data":data});
        let mut rows=vec![row("province","ADMIN_REGION",json!({"level":"PROVINCE","active":true,"regionCode":"CN_TEST","parentRegionReleaseId":null})),
            row("county","ADMIN_REGION",json!({"level":"COUNTY","active":true,"regionCode":"CN_TEST_COUNTY","parentRegionReleaseId":"province-release"})),
            row("area","PRICE_AREA",json!({"priceAreaCode":"A"})),row("other","PRICE_AREA",json!({"priceAreaCode":"B"})),
            row("default","REGION_PRICE_AREA_BINDING",json!({"regionObjectId":"province","priceAreaObjectId":"area","coverageType":"PROVINCE_DEFAULT"}))];
        assert_eq!(geo_binding_for_region(&rows,&[],&[],"county","2026-01",None).unwrap()["release"]["objectId"],"default");
        assert!(geo_binding_for_region(&rows,&[],&[],"county","2026-01",Some("CN")).is_ok());
        assert!(geo_binding_for_region(&rows,&[],&[],"county","2026-01",Some("VN")).is_err());
        rows.push(row("special","REGION_PRICE_AREA_BINDING",json!({"regionObjectId":"county","priceAreaObjectId":"other","coverageType":"COMBINATION"})));
        assert_eq!(geo_binding_for_region(&rows,&[],&[],"county","2026-01",None).unwrap()["release"]["objectId"],"special");
        assert!(geo_binding_for_region(&rows,&[],&[],"province","2026-01",None).is_err());
        let excluded=vec![json!({"releaseId":"special-release"})];
        assert_eq!(geo_binding_for_region(&rows,&[],&excluded,"county","2026-01",None).unwrap()["release"]["objectId"],"default");
        let gaps=vec![json!({"categoryCode":"REGION_PRICE_AREA_BINDING","businessKey":{"regionObjectId":"county","coverageType":"COMBINATION"},"validFrom":"2026-01-01T00:00:00Z","validTo":null})];
        assert!(geo_binding_for_region(&rows,&gaps,&excluded,"county","2026-01",None).is_err());
        let mut republish_gaps=gaps.clone();republish_gaps[0]["deletedReleaseId"]=json!("special-release");
        let mut replacement=rows[5].clone();replacement["release"]["releaseId"]=json!("special-republished");replacement["release"]["businessMonth"]=json!("2026-01");rows.push(replacement);
        assert_eq!(geo_binding_for_region(&rows,&republish_gaps,&excluded,"county","2026-01",None).unwrap()["release"]["releaseId"],"special-republished");
        rows[0]["release"]["stoppedFromMonth"]=json!("2026-01");
        assert!(geo_binding_for_region(&rows,&[],&[],"county","2026-01",None).is_err());
        let mut province=rows[0].clone();province["release"]["releaseId"]=json!("province-republished");
        province["release"]["businessMonth"]=json!("2026-01");province["release"]["stoppedFromMonth"]=Value::Null;rows.push(province);
        republish_gaps.push(json!({"categoryCode":"ADMIN_REGION","businessKey":{"regionCode":"CN_TEST"},"deletedReleaseId":"province-release","validFrom":"2026-01-01T00:00:00Z","validTo":null}));
        assert!(geo_binding_for_region(&rows,&republish_gaps,&excluded,"county","2026-01",Some("CN")).is_ok());
    }
}
