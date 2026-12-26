use crate::catalog_access::ContentScope;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;

const CONTRACT_V1: &str =
    include_str!("../../../../contracts/catalog/data-distribution/v1/schema.json");
const CONTRACT_V2: &str =
    include_str!("../../../../contracts/catalog/data-distribution/v2/schema.json");
const CONTRACT_V3: &str =
    include_str!("../../../../contracts/catalog/data-distribution/v3/schema.json");
const CATALOG_TYPES_V1_V2: [&str; 3] = ["geo-grid", "tou-plans", "proxy-tariffs"];
const CATALOG_TYPES_V3: [&str; 4] = [
    "geo-grid",
    "tou-plans",
    "proxy-tariffs",
    "retail-tou-tariffs",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageIdentity {
    // Navigation-only metadata read from this installed package, never hashed
    // into the distribution identity or asserted as complete data coverage.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query_years: Option<Vec<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub projection: Option<String>,
    pub package_id: String,
    pub formal_revision: i64,
    pub content_scope: Option<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveCatalog {
    pub package_id: String,
    pub content: Value,
}

#[derive(Debug, Clone, serde::Deserialize, Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ReadSelection {
    pub package_id:String,
    pub formal_revision:i64,
    pub price_area_object_ids:Vec<String>,
    pub months:Vec<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct SelectedCatalog {
    pub kind:&'static str,
    pub package_id:String,
    pub formal_revision:i64,
    #[serde(skip_serializing_if="Option::is_none")]
    pub projection:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub content_scope:Option<Value>,
    pub selection:ReadSelection,
    pub content:Value,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum CatalogRead { Full(ActiveCatalog), Selected(SelectedCatalog) }
impl CatalogRead {
    pub fn content(&self)->&Value {match self {Self::Full(v)=>&v.content,Self::Selected(v)=>&v.content}}
}

// Installed content was completely verified on installation/update. A daily
// read checks its current identity and selected payloads, not unread rows.
pub fn read_selected_catalog(db:&Connection,catalog_type:&str,selection:&ReadSelection)->Result<Option<SelectedCatalog>,String>{
    read_selected_catalog_in_scope(db,catalog_type,selection,None)
}
pub fn read_selected_catalog_in_scope(db:&Connection,catalog_type:&str,selection:&ReadSelection,scope:Option<&ContentScope>)->Result<Option<SelectedCatalog>,String>{
    if !valid_catalog_type(catalog_type){return Err("CATALOG_TYPE_UNSUPPORTED".into());}
    if selection.package_id.len()!=64 || !selection.package_id.bytes().all(|b|b.is_ascii_hexdigit())
        || selection.formal_revision<1 || selection.months.len()>12
        || selection.price_area_object_ids.iter().any(|id|uuid::Uuid::parse_str(id).is_err())
        || selection.months.iter().any(|m|m.len()!=7 || m.as_bytes()[4]!=b'-'
            || !m[..4].bytes().all(|b|b.is_ascii_digit())
            || !matches!(m[5..].parse::<u8>(),Ok(1..=12)))
        || (catalog_type!="geo-grid"&&selection.months.is_empty()) {
        return Err("CATALOG_SELECTION_INVALID".into());
    }
    let snapshot=if db.is_autocommit(){Some(db.unchecked_transaction().map_err(|e|e.to_string())?)}else{None};
    let tx=snapshot.as_deref().unwrap_or(db);
    let active:Option<(String,i64,String,bool)>=tx.query_row(
        "SELECT p.package_id,p.formal_revision,p.manifest_json,p.source_issues_complete FROM platform_catalog_active a JOIN platform_catalog_package p ON p.package_id=a.package_id WHERE a.slot=1",
        [],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(|e|e.to_string())?;
    let Some((package_id,formal_revision,raw,complete))=active else{return Ok(None)};
    if package_id!=selection.package_id || formal_revision!=selection.formal_revision{return Err("CATALOG_ACTIVE_IDENTITY_CHANGED".into());}
    let manifest:Value=serde_json::from_str(&raw).map_err(|e|e.to_string())?;
    let contract_version=text_field(&manifest,"contractVersion")?;
    if contract_version=="3.0.0"&&!complete{return Err("CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED".into());}
    if !catalog_types(contract_version)?.contains(&catalog_type){return Err("CATALOG_TYPE_NOT_IN_PACKAGE".into());}
    let content_scope=manifest.get("contentScope").cloned();
    if scope.is_some_and(|s|!content_scope.as_ref().is_some_and(|v|s.matches(v))){return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());}
    let projection=match manifest.get("projection"){None=>None,Some(v) if v=="business-1"=>Some("business-1".to_owned()),_=>return Err("CATALOG_PROJECTION_UNSUPPORTED".into())};
    let business=projection.is_some();
    let mut content=json!({"contractVersion":contract_version,"formalRevision":formal_revision,"catalogType":catalog_type,"records":[]});
    if business{content["projection"]=json!("business-1");}else if let Some(s)=&content_scope{content["contentScope"]=s.clone();}
    let areas=serde_json::to_string(&selection.price_area_object_ids).map_err(|e|e.to_string())?;
    let months=serde_json::to_string(&selection.months).map_err(|e|e.to_string())?;
    // GEO provides candidates; Rust only narrows a superset. The existing
    // Domain resolvers retain inheritance, version, stop and ambiguity rules.
    let mut statement=tx.prepare("SELECT release_json,data_json,source_issues_json,data_origin_json FROM platform_catalog_record r
      WHERE package_id=?1 AND catalog_type=?2 AND (?2='geo-grid' OR (
        (json_extract(data_json,'$.priceAreaObjectId') IN (SELECT value FROM json_each(?3))
         OR (?2='tou-plans' AND json_extract(data_json,'$.priceAreaObjectId') IN (
          SELECT json_extract(payload_json,'$.sourcePriceAreaObjectId') FROM platform_catalog_relation
           WHERE package_id=?1 AND catalog_type='tou-plans' AND relation_type='sourceMappings'
           AND json_extract(payload_json,'$.targetPriceAreaObjectId') IN (SELECT value FROM json_each(?3)))))
        AND (?2='tou-plans' OR json_extract(data_json,'$.billingPeriod') IN (SELECT value FROM json_each(?4))
          OR (?2='retail-tou-tariffs' AND json_extract(release_json,'$.schemaVersion')='2.0.0')))) ORDER BY ordinal")
      .map_err(|e|e.to_string())?;
    let rows=statement.query_map(params![package_id,catalog_type,areas,months],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?))).map_err(|e|e.to_string())?;
    for row in rows{
        let (release,data,issues,origin)=row.map_err(|e|e.to_string())?;
        let mut record=stored_catalog_record(serde_json::from_str(&release).map_err(|e|e.to_string())?,serde_json::from_str(&data).map_err(|e|e.to_string())?,business);
        if let Some(v)=issues{record["sourceIssues"]=serde_json::from_str(&v).map_err(|e|e.to_string())?;}
        if let Some(v)=origin{record["dataOrigin"]=serde_json::from_str(&v).map_err(|e|e.to_string())?;}
        content["records"].as_array_mut().unwrap().push(record);
    }
    drop(statement);
    for relation in ["selectionExclusions","residentialGroupBindings","countryTimeZones","sourceMappings","absences","monthlyStops","v4Boundaries"]{
        let belongs=match catalog_type{
            "geo-grid"=>business&&(relation=="selectionExclusions"||relation=="residentialGroupBindings")||relation=="absences"||relation=="countryTimeZones"&&contract_version=="3.0.0",
            "tou-plans"=>!["selectionExclusions","residentialGroupBindings","countryTimeZones"].contains(&relation)&&(relation!="v4Boundaries"||contract_version!="1.0.0"),_=>false};
        if !belongs{continue;}
        let mut stmt=tx.prepare("SELECT payload_json FROM platform_catalog_relation WHERE package_id=?1 AND catalog_type=?2 AND relation_type=?3
          AND (?3!='sourceMappings' OR json_extract(payload_json,'$.targetPriceAreaObjectId') IN (SELECT value FROM json_each(?4))) ORDER BY ordinal").map_err(|e|e.to_string())?;
        let rows=stmt.query_map(params![package_id,catalog_type,relation,areas],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
        let mut values=rows.map(|v|v.map_err(|e|e.to_string()).and_then(|v|serde_json::from_str::<Value>(&v).map_err(|e|e.to_string()))).collect::<Result<Vec<_>,_>>()?;
        if business&&(relation=="countryTimeZones"||relation=="residentialGroupBindings"){
            if values.is_empty(){continue;}
            if values==vec![json!([])]{values.clear();}
        }
        content[relation]=Value::Array(values);
    }
    if let Some(s)=snapshot{s.commit().map_err(|e|e.to_string())?;}
    Ok(Some(SelectedCatalog{kind:"INSTALLED_SELECTION",package_id,formal_revision,projection,content_scope,selection:selection.clone(),content}))
}

pub struct DownloadedPackage {
    pub package_id: String,
    pub manifest: Vec<u8>,
    pub chunks: Vec<(String, Vec<u8>)>,
}

fn catalog_origin(origin: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(origin).map_err(|_| "CATALOG_ORIGIN_INVALID")?;
    if !(url.scheme() == "https"
        || (url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("CATALOG_ORIGIN_NOT_ALLOWED".to_owned());
    }
    Ok(url.origin().ascii_serialization())
}

async fn response_bytes(
    client: &reqwest::Client,
    url: String,
    expected_etag: Option<&str>,
    expected_sha: Option<&str>,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("CATALOG_FETCH_FAILED: {error:?}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "CATALOG_FETCH_STATUS_INVALID: {}",
            response.status()
        ));
    }
    if let Some(etag) = expected_etag {
        if response
            .headers()
            .get(reqwest::header::ETAG)
            .and_then(|value| value.to_str().ok())
            != Some(etag)
        {
            return Err("CATALOG_RESPONSE_ETAG_MISMATCH".to_owned());
        }
    }
    if let Some(sha) = expected_sha {
        if response
            .headers()
            .get("X-Content-SHA256")
            .and_then(|value| value.to_str().ok())
            != Some(sha)
        {
            return Err("CATALOG_RESPONSE_SHA_HEADER_MISMATCH".to_owned());
        }
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("CATALOG_RESPONSE_BODY_FAILED: {error}"))?
        .to_vec();
    if let Some(sha) = expected_sha {
        if digest(&bytes) != sha {
            return Err("CATALOG_RESPONSE_SHA_MISMATCH".to_owned());
        }
    }
    Ok(bytes)
}

// Only fixed loopback profiles call this path. Never include reqwest errors,
// URLs, headers or response bodies in errors crossing IPC.
pub(crate) async fn loopback_response_bytes(client:&reqwest::Client,url:String,etag:Option<&str>,sha:Option<&str>)->Result<Vec<u8>,String>{
    let response=client.get(url).send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
    if !response.remote_addr().is_some_and(|a|a.ip().is_loopback()){return Err("LOOPBACK_PEER_REFUSED".into());}
    if !response.status().is_success(){return Err(format!("LOOPBACK_HTTP_{}",response.status().as_u16()));}
    if etag.is_some_and(|v|response.headers().get(reqwest::header::ETAG).and_then(|h|h.to_str().ok())!=Some(v)) {return Err("CATALOG_RESPONSE_ETAG_MISMATCH".into());}
    if sha.is_some_and(|v|response.headers().get("X-Content-SHA256").and_then(|h|h.to_str().ok())!=Some(v)) {return Err("CATALOG_RESPONSE_SHA_HEADER_MISMATCH".into());}
    let body=response.bytes().await.map_err(|_|"LOOPBACK_RESPONSE_FAILED")?.to_vec();
    if sha.is_some_and(|v|digest(&body)!=v){return Err("CATALOG_RESPONSE_SHA_MISMATCH".into());}Ok(body)
}
async fn fetch_response(client:&reqwest::Client,url:String,etag:Option<&str>,sha:Option<&str>,loopback:bool)->Result<Vec<u8>,String>{
    if loopback {loopback_response_bytes(client,url,etag,sha).await} else {response_bytes(client,url,etag,sha).await}
}
pub(crate) async fn fetch_loopback_package(origin:&str,current:Option<&PackageIdentity>,scope:&ContentScope,client:&reqwest::Client)->Result<Option<DownloadedPackage>,String>{
    fetch_package_with_client(origin,current,client,Some(scope),true,Some("business-1")).await
}

async fn fetch_global_package_checked(
    origin: &str,
    current: Option<&PackageIdentity>,
) -> Result<Option<DownloadedPackage>, String> {
    let base = catalog_origin(origin)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| format!("CATALOG_HTTP_CLIENT_FAILED: {error}"))?;
    fetch_package_with_client(&base, current, &client, None, false, None).await
}

async fn fetch_package_with_client(
    base: &str,
    current: Option<&PackageIdentity>,
    client: &reqwest::Client,
    scope: Option<&ContentScope>,
    loopback: bool,
    projection: Option<&str>,
) -> Result<Option<DownloadedPackage>, String> {
    let mut query = scope.map(ContentScope::query).transpose()?.unwrap_or_else(|| "scopeType=GLOBAL".into());
    if let Some(p)=projection { if p!="business-1" {return Err("CATALOG_PROJECTION_UNSUPPORTED".into());} query.push_str("&projection=business-1"); }
    let status_bytes = fetch_response(
        client,
        format!("{base}/api/v1/catalog-data/status?{query}"),
        None,
        None,
        loopback,
    )
    .await?;
    let status: Value =
        serde_json::from_slice(&status_bytes).map_err(|_| "CATALOG_STATUS_JSON_INVALID")?;
    if status.get("projection").and_then(Value::as_str)!=projection {return Err("CATALOG_PROJECTION_MISMATCH".into());}
    if text_field(&status, "status")? != "READY"
        || number_field(&status, "formalRevision")? != number_field(&status, "readyRevision")?
        || text_field(&status, "packageId")?.len() != 64
    {
        return Err("CATALOG_STATUS_NOT_READY".to_owned());
    }
    let status_id = text_field(&status, "packageId")?;
    if loopback && (status_id.len()!=64 || !status_id.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))) {return Err("CATALOG_STATUS_INVALID".into());}
    let status_revision = number_field(&status, "formalRevision")?;
    if let Some(active) = current.filter(|active| active.projection.as_deref()==projection && scope.is_none_or(|s| active.content_scope.as_ref().is_some_and(|v|s.matches(v)))) {
        if active.formal_revision > status_revision {
            return Err("CATALOG_DOWNGRADE_REFUSED".to_owned());
        }
        if active.formal_revision == status_revision {
            if active.package_id != status_id {
                return Err("CATALOG_SAME_REVISION_DIFFERENT_PACKAGE".to_owned());
            }
            return Ok(None);
        }
    }
    let manifest_bytes = fetch_response(
        client,
        format!("{base}/api/v1/catalog-data/manifest?{query}"),
        Some(&format!("\"{status_id}\"")),
        None,
        loopback,
    )
    .await?;
    let manifest: Value =
        serde_json::from_slice(&manifest_bytes).map_err(|_| "CATALOG_MANIFEST_JSON_INVALID")?;
    if text_field(&manifest, "packageId")? != status_id
        || number_field(&manifest, "formalRevision")? != number_field(&status, "formalRevision")?
        || required(&manifest, "chunks")? != required(&status, "chunks")?
        || required(&manifest, "coverage")? != required(&status, "coverage")?
    {
        return Err("CATALOG_STATUS_MANIFEST_MISMATCH".to_owned());
    }
    if manifest.get("projection").and_then(Value::as_str)!=projection {return Err("CATALOG_PROJECTION_MISMATCH".into());}
    if scope.is_some_and(|s| !s.matches(&manifest["contentScope"])) { return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into()); }
    let entries = required(&manifest, "chunks")?
        .as_array()
        .ok_or("CATALOG_CHUNKS_INVALID")?;
    if entries.len() != catalog_types(text_field(&manifest, "contractVersion")?)?.len() {
        return Err("CATALOG_INCOMPLETE_PACKAGE".to_owned());
    }
    let mut chunks = Vec::with_capacity(entries.len());
    for entry in entries {
        let chunk_id = text_field(entry, "chunkId")?;
        if loopback && !["geo-grid.json","tou-plans.json","proxy-tariffs.json","retail-tou-tariffs.json"].contains(&chunk_id) {return Err("CATALOG_CHUNK_NAME_INVALID".into());}
        let sha = text_field(entry, "sha256")?;
        let bytes = fetch_response(
            client,
            format!(
                "{base}/api/v1/catalog-data/packages/{status_id}/chunks/{chunk_id}?{query}"
            ),
            Some(&format!("\"{sha}\"")),
            Some(sha),
            loopback,
        )
        .await?;
        if bytes.len() as i64 != number_field(entry, "byteLength")? {
            return Err("CATALOG_RESPONSE_LENGTH_MISMATCH".to_owned());
        }
        chunks.push((chunk_id.to_owned(), bytes));
    }
    let (identity, _, _) = checked_package(&manifest_bytes, &chunks)?;
    if identity.package_id != status_id {
        return Err("CATALOG_STATUS_PACKAGE_MISMATCH".to_owned());
    }
    Ok(Some(DownloadedPackage {
        package_id: identity.package_id,
        manifest: manifest_bytes,
        chunks,
    }))
}

pub async fn fetch_scoped_package(origin: &str, current: Option<&PackageIdentity>, scope: &ContentScope)
    -> Result<Option<DownloadedPackage>,String> {
    let base=catalog_origin(origin)?;
    let client=reqwest::Client::builder().timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
    fetch_package_with_client(&base,current,&client,Some(scope),false,Some("business-1")).await
}

#[cfg(feature = "acceptance-debug")]
pub(crate) async fn fetch_acceptance_package(origin: &str, current: Option<&PackageIdentity>, scope: &ContentScope)
    -> Result<Option<DownloadedPackage>,String> {
    super::acceptance::check_origin(origin)?;
    // No fallback to a different package or the ordinary network path while
    // the actual Backend artifact and compiled identity checks are unavailable.
    let pinned=super::acceptance::expected(scope)?;
    let client = super::acceptance::client()?;
    // Always verify the served bytes, including a same-revision response. Never
    // accept an unpinned status shortcut or mutate the installed active on failure.
    let package=fetch_package_with_client(origin,None,&client,Some(scope),false,None).await?.ok_or("ACCEPTANCE_PACKAGE_REFUSED")?;
    super::acceptance::verify_download(scope,&package.manifest,&package.chunks)?;
    if let Some(active)=current.filter(|a|a.projection.is_none() && a.content_scope.as_ref().is_some_and(|v|scope.matches(v))) {
        if active.formal_revision>pinned["formalRevision"].as_i64().ok_or("ACCEPTANCE_MANIFEST_INVALID")? {return Err("CATALOG_DOWNGRADE_REFUSED".into());}
        if active.formal_revision==pinned["formalRevision"].as_i64().ok_or("ACCEPTANCE_MANIFEST_INVALID")? && active.package_id!=pinned["packageId"].as_str().unwrap_or("") {return Err("CATALOG_SAME_REVISION_DIFFERENT_PACKAGE".into());}
        if active.package_id==package.package_id {return Ok(None);}
    }
    Ok(Some(package))
}
#[cfg(test)]
async fn fetch_global_package_with_client(base:&str,current:Option<&PackageIdentity>,client:&reqwest::Client)
    -> Result<Option<DownloadedPackage>,String> {fetch_package_with_client(base,current,client,None,false,None).await}

pub async fn fetch_global_package_if_new(
    origin: &str,
    current: &PackageIdentity,
) -> Result<Option<DownloadedPackage>, String> {
    fetch_global_package_checked(origin, Some(current)).await
}

pub async fn fetch_global_package(origin: &str) -> Result<DownloadedPackage, String> {
    fetch_global_package_checked(origin, None)
        .await?
        .ok_or("CATALOG_UNEXPECTED_UNCHANGED".to_owned())
}

pub fn active_identity(db: &Connection) -> Result<Option<PackageIdentity>, String> {
 let row:Option<(String,i64,String)>=db.query_row("SELECT p.package_id,p.formal_revision,p.manifest_json FROM platform_catalog_active a JOIN platform_catalog_package p ON p.package_id=a.package_id WHERE a.slot=1",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 row.map(|(package_id,formal_revision,raw)|{
  let manifest:Value=serde_json::from_str(&raw).map_err(|e|e.to_string())?;
  let projection=match manifest.get("projection"){None=>None,Some(v) if v=="business-1"=>Some("business-1".into()),_=>return Err("CATALOG_PROJECTION_UNSUPPORTED".into())};
  let query_years=Some(installed_query_years(db,&package_id)?);
  Ok(PackageIdentity{package_id,formal_revision,content_scope:manifest.get("contentScope").cloned(),projection,query_years})
 }).transpose()
}

fn installed_query_years(db:&Connection,package_id:&str)->Result<Vec<i64>,String>{
    // Select only small distinct business-month scalars, not catalog bodies.
    // Audit timestamps and manifest min/max must not manufacture query years.
    let mut statement=db.prepare("SELECT DISTINCT substr(month,1,4) FROM (
      SELECT json_extract(data_json,'$.billingPeriod') AS month FROM platform_catalog_record
       WHERE package_id=?1 AND status='PUBLISHED' AND catalog_type IN ('proxy-tariffs','retail-tou-tariffs')
      UNION ALL SELECT json_extract(release_json,'$.businessMonth') FROM platform_catalog_record
       WHERE package_id=?1 AND status='PUBLISHED' AND catalog_type='tou-plans'
      UNION ALL SELECT json_extract(release_json,'$.businessEndMonth') FROM platform_catalog_record
       WHERE package_id=?1 AND status='PUBLISHED' AND catalog_type='tou-plans'
    ) WHERE month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' ORDER BY 1 DESC")
      .map_err(|e|e.to_string())?;
    let rows=statement.query_map([package_id],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    rows.map(|r|r.map_err(|e|e.to_string()).and_then(|v|v.parse::<i64>().map_err(|e|e.to_string())))
      .collect()
}

pub fn source_issues_repair_needed(db: &Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM platform_catalog_active AS a JOIN platform_catalog_package AS p ON p.package_id = a.package_id WHERE a.slot = 1 AND json_extract(p.manifest_json, '$.contractVersion') = '3.0.0' AND p.source_issues_complete = 0)",
        [], |row| row.get::<_, bool>(0),
    ).map_err(|error| error.to_string())
}

pub fn install_bundled_if_needed(
    db: &mut Connection,
    root: &Path,
) -> Result<PackageIdentity, String> {
    let manifest = std::fs::read(root.join("manifest.json"))
        .map_err(|error| format!("CATALOG_BUNDLE_MANIFEST_MISSING: {error}"))?;
    install_bundled_manifest(db, &manifest, |name| {
        std::fs::read(root.join(name))
            .map_err(|error| format!("CATALOG_BUNDLE_CHUNK_MISSING: {name}: {error}"))
    })
}

pub(crate) fn install_bundled_manifest(
    db: &mut Connection,
    manifest: &[u8],
    read_chunk: impl Fn(&str) -> Result<Vec<u8>, String>,
) -> Result<PackageIdentity, String> {
    let value: Value = serde_json::from_slice(manifest)
        .map_err(|error| format!("CATALOG_BUNDLE_MANIFEST_INVALID: {error}"))?;
    let bundled_id = text_field(&value, "packageId")?;
    let bundled_revision = number_field(&value, "formalRevision")?;
    if let Some(active) = active_identity(db)? {
        // Preserve an explicitly selected different scope at startup. UI must request its own scope.
        if active.projection.as_deref()!=value.get("projection").and_then(Value::as_str) || active.content_scope.as_ref() != value.get("contentScope") { return Ok(active); }
        if active.package_id == bundled_id && active.formal_revision == bundled_revision
            && !source_issues_repair_needed(db)? {
            return Ok(active);
        }
        if active.formal_revision > bundled_revision {
            return Ok(active);
        }
        if active.formal_revision == bundled_revision && active.package_id != bundled_id {
            return Err("CATALOG_SAME_REVISION_DIFFERENT_PACKAGE".to_owned());
        }
    }
    let chunks = catalog_types(text_field(&value, "contractVersion")?)?
        .iter()
        .map(|catalog_type| {
            let name = format!("{catalog_type}.json");
            let bytes = read_chunk(&name)?;
            Ok((name, bytes))
        })
        .collect::<Result<Vec<_>, String>>()?;
    verify_and_install_package(db, manifest, &chunks)
}

/// One of several bundled countries: only the installed catalogue of the same country counts, and it is replaced by a newer one.
pub(crate) fn install_bundled_scope(
    db: &mut Connection,
    manifest: &[u8],
    read_chunk: impl Fn(&str) -> Result<Vec<u8>, String>,
) -> Result<(), String> {
    let value: Value = serde_json::from_slice(manifest).map_err(|error| format!("CATALOG_BUNDLE_MANIFEST_INVALID: {error}"))?;
    let scope: ContentScope = serde_json::from_value(required(&value, "contentScope")?.clone())
        .map_err(|error| format!("CATALOG_BUNDLE_MANIFEST_INVALID: {error}"))?;
    let bundled = number_field(&value, "formalRevision")?;
    if let Some(installed) = scoped_installed_manifest(db, &scope)? {
        if number_field(&installed, "formalRevision")? >= bundled {
            return Ok(());
        }
    }
    let chunks = catalog_types(text_field(&value, "contractVersion")?)?.iter().map(|catalog_type| {
        let name = format!("{catalog_type}.json");
        read_chunk(&name).map(|bytes| (name, bytes))
    }).collect::<Result<Vec<_>, String>>()?;
    verify_and_install_package(db, manifest, &chunks).map(|_| ())
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn valid_catalog_type(value: &str) -> bool {
    CATALOG_TYPES_V3.contains(&value)
}

fn catalog_types(version: &str) -> Result<&'static [&'static str], String> {
    match version {
        "1.0.0" | "2.0.0" => Ok(&CATALOG_TYPES_V1_V2),
        "3.0.0" => Ok(&CATALOG_TYPES_V3),
        _ => Err("CATALOG_CONTRACT_VERSION_UNSUPPORTED".to_owned()),
    }
}

fn required<'a>(value: &'a Value, key: &str) -> Result<&'a Value, String> {
    value
        .get(key)
        .ok_or_else(|| format!("CATALOG_MISSING_{key}"))
}

fn text_field<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    required(value, key)?
        .as_str()
        .ok_or_else(|| format!("CATALOG_INVALID_{key}"))
}

fn number_field(value: &Value, key: &str) -> Result<i64, String> {
    required(value, key)?
        .as_i64()
        .ok_or_else(|| format!("CATALOG_INVALID_{key}"))
}

fn canonical_bytes(value: &Value) -> Result<Vec<u8>, String> {
    let mut bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn delta_bytes(value:&Value)->Result<Vec<u8>,String> {
    fn exact(value:&Value)->bool {
        match value {
            Value::Number(n)=>n.is_i64()||n.is_u64(),
            Value::Array(rows)=>rows.iter().all(exact),
            Value::Object(fields)=>fields.values().all(exact),
            _=>true,
        }
    }
    if !exact(value){return Err("CATALOG_DELTA_BINARY_FLOAT".into());}
    canonical_bytes(value)
}

pub(crate) fn platform_inventory(manifest:&[u8],chunks:&[(String,Vec<u8>)])->Result<Value,String> {
    checked_package(manifest,chunks)?;
    let mut inventory=json!({});
    for(name,raw) in chunks {
        let content:Value=serde_json::from_slice(raw).map_err(|_|"CATALOG_DELTA_JSON_INVALID")?;
        let mut records=json!({});let mut fields=json!({});
        for(key,value) in content.as_object().ok_or("CATALOG_DELTA_CHUNK_INVALID")? {
            if key=="records" {
                for row in value.as_array().ok_or("CATALOG_RECORDS_INVALID")? {
                    let id=text_field(required(row,"release")?,"releaseId")?;
                    if records.get(id).is_some(){return Err("CATALOG_DUPLICATE_RECORD_ID".into());}
                    records[id]=json!(digest(&delta_bytes(row)?));
                }
            } else {fields[key]=json!(digest(&delta_bytes(value)?));}
        }
        inventory[name]=json!({"records":records,"fields":fields});
    }
    Ok(inventory)
}

pub(crate) fn scoped_installed_manifest(db:&Connection,scope:&ContentScope)->Result<Option<Value>,String>{
    scope.validate()?;
    let mut stmt=db.prepare("SELECT manifest_json FROM platform_catalog_package WHERE json_extract(manifest_json,'$.projection')='business-1' AND json_extract(manifest_json,'$.contentScope.countryCode')=?1 AND source_issues_complete=1 ORDER BY formal_revision DESC").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([&scope.country_code],|row|row.get::<_,String>(0)).map_err(|e|e.to_string())?;
    for raw in rows {
        let manifest:Value=serde_json::from_str(&raw.map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        if scope.matches(&manifest["contentScope"]){return Ok(Some(manifest));}
    }
    Ok(None)
}
pub(crate) fn installed_update_heads(db:&Connection,scope:&ContentScope)->Result<Value,String>{
    let Some(manifest)=scoped_installed_manifest(db,scope)? else{return Ok(json!({}));};
    let raw:Option<String>=db.query_row("SELECT heads_json FROM platform_catalog_head WHERE package_id=?1",[text_field(&manifest,"packageId")?],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    match raw {Some(raw)=>serde_json::from_str(&raw).map_err(|_|"CATALOG_UPDATE_HEADS_INVALID".into()),None=>Ok(json!({}))}
}

fn semantic_update_heads(checked:&[(String,Value)])->Result<Value,String>{
    let mut heads=json!({});
    for(kind,content) in checked {
        let mut semantic=content.clone();semantic.as_object_mut().ok_or("CATALOG_CHUNK_CONTRACT_INVALID")?.remove("formalRevision");
        heads[format!("{kind}.json")]=json!(digest(&canonical_bytes(&semantic)?));
    }
    Ok(heads)
}

// Explicit apply only: verify the already installed body in the caller's atomic
// snapshot, then acknowledge its exact semantic heads without reinstalling data.
pub(crate) fn acknowledge_verified_installed_heads(tx:&Connection,scope:&ContentScope,target:&Value)->Result<(),String>{
    if tx.is_autocommit(){return Err("CATALOG_UPDATE_TRANSACTION_REQUIRED".into());}
    let manifest=scoped_installed_manifest(tx,scope)?.ok_or("CATALOG_NO_INSTALLED_PACKAGE")?;
    if manifest["packageId"]!=target["packageId"]||manifest["formalRevision"]!=target["formalRevision"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
    let package_id=text_field(&manifest,"packageId")?;
    let mut chunks=vec![];
    for entry in manifest["chunks"].as_array().ok_or("CATALOG_CHUNKS_INVALID")?{
        let kind=text_field(entry,"catalogType")?;
        let content=read_package_catalog(tx,kind,package_id)?.ok_or("CATALOG_CHUNK_MISSING")?.content;
        chunks.push((text_field(entry,"chunkId")?.to_owned(),canonical_bytes(&content)?));
    }
    let(_,_,checked)=checked_package(&canonical_bytes(&manifest)?,&chunks)?;
    let heads=semantic_update_heads(&checked)?;
    let targets=target["targets"].as_array().ok_or("CATALOG_UPDATE_HEADS_INVALID")?;
    if targets.len()!=checked.len(){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
    for entry in manifest["chunks"].as_array().unwrap(){
        let key=text_field(entry,"chunkId")?;
        let head=targets.iter().find(|row|row["key"]==key).ok_or("CATALOG_UPDATE_TARGET_CHANGED")?;
        if head["catalogType"]!=entry["catalogType"]||head["chunkSha256"]!=entry["sha256"]||head["contentDigest"]!=heads[key]||head["currentVersion"]!=manifest["formalRevision"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
    }
    tx.execute("INSERT INTO platform_catalog_head(package_id,heads_json) VALUES(?1,?2) ON CONFLICT(package_id) DO UPDATE SET heads_json=excluded.heads_json",
        params![package_id,serde_json::to_string(&heads).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct DeltaChunk {
    chunk_id:String,
    record_order:Vec<String>,
    records:Vec<Value>,
    removed_release_ids:Vec<String>,
    fields:std::collections::BTreeMap<String,Value>,
}

pub(crate) fn reconstruct_catalog_delta(previous_manifest:&[u8],previous:&[(String,Vec<u8>)],delta:&Value,expected_package:&str)->Result<DownloadedPackage,String> {
    use std::collections::{BTreeMap,BTreeSet};
    let(_,old_manifest,_)=checked_package(previous_manifest,previous)?;
    let manifest=required(delta,"manifest")?;
    if text_field(manifest,"packageId")?!=expected_package{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
    if manifest.get("contentScope")!=old_manifest.get("contentScope") || manifest.get("projection")!=old_manifest.get("projection") {
        return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());
    }
    if number_field(manifest,"formalRevision")?<number_field(&old_manifest,"formalRevision")? {return Err("CATALOG_DOWNGRADE_REFUSED".into());}
    let parts:Vec<DeltaChunk>=serde_json::from_value(required(delta,"chunks")?.clone()).map_err(|_|"CATALOG_DELTA_INVALID")?;
    let mut chunks=vec![];let mut seen=BTreeSet::new();
    for part in parts {
        if !seen.insert(part.chunk_id.clone()){return Err("CATALOG_DELTA_DUPLICATE_CHUNK".into());}
        let prior=previous.iter().find(|(name,_)|name==&part.chunk_id).ok_or("CATALOG_DELTA_UNKNOWN_CHUNK")?;
        let old:Value=serde_json::from_slice(&prior.1).map_err(|_|"CATALOG_DELTA_JSON_INVALID")?;
        let mut records=BTreeMap::new();
        for row in old["records"].as_array().ok_or("CATALOG_RECORDS_INVALID")? {
            let id=text_field(required(row,"release")?,"releaseId")?.to_owned();
            if records.insert(id,row.clone()).is_some(){return Err("CATALOG_DUPLICATE_RECORD_ID".into());}
        }
        let order:BTreeSet<_>=part.record_order.iter().cloned().collect();
        if order.len()!=part.record_order.len(){return Err("CATALOG_DUPLICATE_RECORD_ID".into());}
        let removed:BTreeSet<_>=records.keys().filter(|id|!order.contains(*id)).cloned().collect();
        if part.removed_release_ids.len()!=removed.len()||part.removed_release_ids.iter().cloned().collect::<BTreeSet<_>>()!=removed {
            return Err("CATALOG_DELTA_REMOVED_KEYS_INVALID".into());
        }
        let mut changed=BTreeSet::new();
        for row in part.records {
            let id=text_field(required(&row,"release")?,"releaseId")?.to_owned();
            if !order.contains(&id)||!changed.insert(id.clone()){return Err("CATALOG_DELTA_RECORD_INVALID".into());}
            records.insert(id,row);
        }
        let mut content=json!({});
        for(key,field) in part.fields {
            if key=="records"||field.as_object().is_none_or(|object|object.len()!=1){return Err("CATALOG_DELTA_FIELD_INVALID".into());}
            let value=if let Some(sha)=field.get("reuse") {
                let value=old.get(&key).ok_or("CATALOG_DELTA_REUSE_MISSING")?;
                if sha.as_str()!=Some(digest(&delta_bytes(value)?).as_str()){return Err("CATALOG_DELTA_REUSE_MISMATCH".into());}
                value.clone()
            } else {required(&field,"value")?.clone()};
            content[&key]=value;
        }
        let mut ordered=vec![];
        for id in part.record_order {ordered.push(records.remove(&id).ok_or("CATALOG_DELTA_REUSE_MISSING")?);}
        content["records"]=Value::Array(ordered);
        chunks.push((part.chunk_id,delta_bytes(&content)?));
    }
    let manifest_bytes=delta_bytes(manifest)?;
    // Reconstructed bodies still pass the original full SHA, schema and packageId checks.
    let(identity,_,_)=checked_package(&manifest_bytes,&chunks)?;
    Ok(DownloadedPackage{package_id:identity.package_id,manifest:manifest_bytes,chunks})
}

fn checked_package(
    manifest_bytes: &[u8],
    chunks: &[(String, Vec<u8>)],
) -> Result<(PackageIdentity, Value, Vec<(String, Value)>), String> {
    let manifest: Value = serde_json::from_slice(manifest_bytes)
        .map_err(|error| format!("CATALOG_MANIFEST_JSON_INVALID: {error}"))?;
    let projection=manifest.get("projection").map(|v|v.as_str().ok_or("CATALOG_PROJECTION_UNSUPPORTED")).transpose()?;
    if projection.is_some_and(|p|p!="business-1") {return Err("CATALOG_PROJECTION_UNSUPPORTED".into());}
    let contract = if projection==Some("business-1") {crate::catalog_business::SCHEMA} else {match text_field(&manifest, "contractVersion")? {
        "1.0.0" => CONTRACT_V1,
        "2.0.0" => CONTRACT_V2,
        "3.0.0" => CONTRACT_V3,
        _ => return Err("CATALOG_CONTRACT_VERSION_UNSUPPORTED".to_owned()),
    }};
    let schema: Value = serde_json::from_str(contract).map_err(|error| error.to_string())?;
    let validator = jsonschema::options()
        .with_draft(jsonschema::Draft::Draft202012)
        .should_validate_formats(true)
        .build(&schema)
        .map_err(|error| format!("CATALOG_SCHEMA_INVALID: {error}"))?;
    if !validator.is_valid(&manifest) {
        return Err("CATALOG_MANIFEST_CONTRACT_INVALID".to_owned());
    }
    let package_id = text_field(&manifest, "packageId")?.to_owned();
    let formal_revision = number_field(&manifest, "formalRevision")?;
    let mut identity = json!({
        "contractVersion": required(&manifest, "contractVersion")?,
        "formalRevision": formal_revision,
        "scopeType": required(&manifest, "scopeType")?,
        "coverage": required(&manifest, "coverage")?,
        "chunks": required(&manifest, "chunks")?,
    });
    if let Some(p)=projection {identity["projection"]=json!(p);}
    if let Some(scope) = manifest.get("contentScope") { identity["contentScope"] = scope.clone(); }
    if digest(&canonical_bytes(&identity)?) != package_id {
        return Err("CATALOG_PACKAGE_ID_MISMATCH".to_owned());
    }
    let entries = required(&manifest, "chunks")?
        .as_array()
        .ok_or("CATALOG_CHUNKS_INVALID")?;
    let expected = catalog_types(text_field(&manifest, "contractVersion")?)?;
    if entries.len() != expected.len() || chunks.len() != expected.len() {
        return Err("CATALOG_INCOMPLETE_PACKAGE".to_owned());
    }
    let mut checked = Vec::with_capacity(expected.len());
    for entry in entries {
        let catalog_type = text_field(entry, "catalogType")?;
        let chunk_id = text_field(entry, "chunkId")?;
        if !valid_catalog_type(catalog_type)
            || chunk_id != format!("{catalog_type}.json")
            || checked
                .iter()
                .any(|(seen, _): &(String, Value)| seen == catalog_type)
        {
            return Err("CATALOG_CHUNK_ENTRY_INVALID".to_owned());
        }
        let (_, bytes) = chunks
            .iter()
            .find(|(name, _)| name == chunk_id)
            .ok_or("CATALOG_CHUNK_MISSING")?;
        if bytes.len() as i64 != number_field(entry, "byteLength")?
            || digest(bytes) != text_field(entry, "sha256")?
        {
            return Err("CATALOG_CHUNK_CHECKSUM_MISMATCH".to_owned());
        }
        let value: Value = serde_json::from_slice(bytes)
            .map_err(|error| format!("CATALOG_CHUNK_JSON_INVALID: {error}"))?;
        if !validator.is_valid(&value)
            || value.get("projection").and_then(Value::as_str)!=projection
            || text_field(&value, "catalogType")? != catalog_type
            || number_field(&value, "formalRevision")? != formal_revision
        {
            return Err("CATALOG_CHUNK_CONTRACT_INVALID".to_owned());
        }
        let record_count = required(&value, "records")?
            .as_array()
            .ok_or("CATALOG_RECORDS_INVALID")?
            .len() as i64;
        if projection.is_some() {
            let mut ids=std::collections::HashSet::new();
            if value["records"].as_array().unwrap().iter().any(|r|!ids.insert(r["release"]["releaseId"].as_str().unwrap_or(""))) {return Err("CATALOG_DUPLICATE_RECORD_ID".into());}
        }
        if record_count != number_field(entry, "recordCount")? {
            return Err("CATALOG_RECORD_COUNT_MISMATCH".to_owned());
        }
        if catalog_type == "retail-tou-tariffs" {
            for record in value["records"].as_array().ok_or("CATALOG_RECORDS_INVALID")? {
                if record["release"]["schemaVersion"] == "2.0.0" {
                    crate::residential_tariff::validate_record(record)?;
                    if manifest.get("contentScope").is_some_and(|scope| scope["countryCode"] != record["data"]["countryCode"]
                        || scope["scopeType"] != "GLOBAL" || !scope["featureCodes"].as_array().is_some_and(|fs|fs.iter().any(|f|f=="RETAIL_TOU_TARIFF"))) {
                        return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());
                    }
                }
            }
        }
        checked.push((catalog_type.to_owned(), value));
    }
    if checked.len() != expected.len()
        || !expected
            .iter()
            .all(|name| checked.iter().any(|(found, _)| found == name))
    {
        return Err("CATALOG_INCOMPLETE_PACKAGE".to_owned());
    }
    Ok((
        PackageIdentity {
            query_years: None,
            projection: projection.map(str::to_owned),
            package_id,
            formal_revision,
            content_scope: manifest.get("contentScope").cloned(),
        },
        manifest,
        checked,
    ))
}

pub fn verify_and_install_package(
    db: &mut Connection,
    manifest_bytes: &[u8],
    chunks: &[(String, Vec<u8>)],
) -> Result<PackageIdentity, String> {
    install_package_transaction(db,manifest_bytes,chunks,None)
}
pub(crate) fn verify_and_install_update(db:&mut Connection,manifest_bytes:&[u8],chunks:&[(String,Vec<u8>)],context_key:&str)->Result<PackageIdentity,String>{
    install_package_transaction(db,manifest_bytes,chunks,Some(context_key))
}
fn install_package_transaction(db:&mut Connection,manifest_bytes:&[u8],chunks:&[(String,Vec<u8>)],update_context:Option<&str>)->Result<PackageIdentity,String>{
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|error|error.to_string())?;
    let identity=write_verified_package(&tx,manifest_bytes,chunks,update_context)?;
    tx.commit().map_err(|error|error.to_string())?;Ok(identity)
}
pub(crate) fn write_verified_package(tx:&Connection,manifest_bytes:&[u8],chunks:&[(String,Vec<u8>)],update_context:Option<&str>)->Result<PackageIdentity,String>{
    let (mut identity, manifest, checked) = checked_package(manifest_bytes, chunks)?;
    let heads=semantic_update_heads(&checked)?;
    let old_identity: Option<(String, i64)> = tx.query_row(
        "SELECT package_id,formal_revision FROM platform_catalog_package WHERE json_extract(manifest_json,'$.contentScope') IS json_extract(?1,'$.contentScope') AND json_extract(manifest_json,'$.projection') IS json_extract(?1,'$.projection') ORDER BY formal_revision DESC LIMIT 1",
        [serde_json::to_string(&manifest).map_err(|e| e.to_string())?], |r| Ok((r.get(0)?,r.get(1)?)),
    ).optional().map_err(|e| e.to_string())?;
    if old_identity.as_ref().is_some_and(|(_,revision)| *revision > identity.formal_revision) {
        return Err("CATALOG_DOWNGRADE_REFUSED".into());
    }
    if old_identity.as_ref().is_some_and(|(id,revision)| *revision == identity.formal_revision && id != &identity.package_id) {
        return Err("CATALOG_SAME_REVISION_DIFFERENT_PACKAGE".into());
    }
    let installed_at: String = tx
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT OR IGNORE INTO platform_catalog_package (package_id, formal_revision, manifest_json, installed_at) VALUES (?1, ?2, ?3, ?4)",
        params![identity.package_id, identity.formal_revision, serde_json::to_string(&manifest).map_err(|error| error.to_string())?, installed_at],
    ).map_err(|error| error.to_string())?;
    for (catalog_type, chunk) in checked {
        let records = required(&chunk, "records")?
            .as_array()
            .ok_or("CATALOG_RECORDS_INVALID")?;
        let mut statement = tx.prepare_cached(
            "INSERT INTO platform_catalog_record (package_id, catalog_type, release_id, ordinal, object_id, category_code, schema_version, status, valid_from, valid_to, release_json, data_json, source_issues_json, data_origin_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) ON CONFLICT(package_id, catalog_type, release_id) DO UPDATE SET source_issues_json = excluded.source_issues_json, data_origin_json = excluded.data_origin_json"
        ).map_err(|error| error.to_string())?;
        for (ordinal, record) in records.iter().enumerate() {
            let release = required(record, "release")?;
            statement
                .execute(params![
                    identity.package_id,
                    catalog_type,
                    text_field(release, "releaseId")?,
                    ordinal as i64,
                    text_field(release, "objectId")?,
                    text_field(release, "categoryCode")?,
                    text_field(release, "schemaVersion")?,
                    text_field(release, "status")?,
                    text_field(release, "validFrom")?,
                    required(release, "validTo")?.as_str(),
                    serde_json::to_string(release).map_err(|error| error.to_string())?,
                    serde_json::to_string(required(record, "data")?)
                        .map_err(|error| error.to_string())?,
                    record.get("sourceIssues").map(serde_json::to_string).transpose()
                        .map_err(|error| error.to_string())?,
                    record.get("dataOrigin").map(serde_json::to_string).transpose().map_err(|e|e.to_string())?,
                ])
                .map_err(|error| error.to_string())?;
        }
        drop(statement);
        for relation_type in [
            "selectionExclusions",
            "residentialGroupBindings",
            "countryTimeZones",
            "sourceMappings",
            "absences",
            "monthlyStops",
            "v4Boundaries",
        ] {
            if let Some(items) = chunk.get(relation_type).and_then(Value::as_array) {
                let mut statement = tx.prepare_cached(
                    "INSERT OR IGNORE INTO platform_catalog_relation (package_id, catalog_type, relation_type, ordinal, payload_json) VALUES (?1, ?2, ?3, ?4, ?5)"
                ).map_err(|error| error.to_string())?;
                // Preserve optional empty-array presence for exact projected-byte reconstruction.
                if identity.projection.is_some() && (relation_type=="countryTimeZones" || relation_type=="residentialGroupBindings") && items.is_empty() {
                    statement.execute(params![identity.package_id,catalog_type,relation_type,0,"[]"]).map_err(|e|e.to_string())?;
                }
                for (ordinal, item) in items.iter().enumerate() {
                    statement
                        .execute(params![
                            identity.package_id,
                            catalog_type,
                            relation_type,
                            ordinal as i64,
                            serde_json::to_string(item).map_err(|error| error.to_string())?
                        ])
                        .map_err(|error| error.to_string())?;
                }
            }
        }
    }
    tx.execute(
        "INSERT INTO platform_catalog_active (slot, package_id) VALUES (1, ?1) ON CONFLICT(slot) DO UPDATE SET package_id = excluded.package_id",
        [&identity.package_id],
    ).map_err(|error| error.to_string())?;
    tx.execute("UPDATE platform_catalog_package SET source_issues_complete = 1 WHERE package_id = ?1",
        [&identity.package_id]).map_err(|error| error.to_string())?;
    tx.execute("INSERT INTO platform_catalog_head(package_id,heads_json) VALUES(?1,?2) ON CONFLICT(package_id) DO UPDATE SET heads_json=excluded.heads_json",
        params![identity.package_id,serde_json::to_string(&heads).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    if let Some(key)=update_context {tx.execute("UPDATE catalog_update_state SET changed_categories_json=(SELECT json_group_array(value) FROM json_each(changed_categories_json) WHERE value IN ('REALTIME_TARIFF','WEATHER_RESOURCE','LOAD_POLICY')) WHERE context_key=?1",[key]).map_err(|e|e.to_string())?;}
    // Historical packages remain addressable by saved drafts and personal copies.
    // Only the single active slot switches; no implicit package garbage collection.
    identity.query_years = Some(installed_query_years(tx, &identity.package_id)?);
    Ok(identity)
}

pub fn read_active_catalog(
    db: &Connection,
    catalog_type: &str,
) -> Result<Option<ActiveCatalog>, String> {
    read_catalog_body(db,catalog_type,None)
}
pub(crate) fn read_package_catalog(db:&Connection,catalog_type:&str,package_id:&str)->Result<Option<ActiveCatalog>,String>{
    read_catalog_body(db,catalog_type,Some(package_id))
}
fn stored_catalog_record(release:Value,data:Value,business:bool)->Value {
    // The parsed Values already own their tree; json! would serialize them
    // into another Value and duplicate every nested allocation.
    let mut record=serde_json::Map::new();
    record.insert("release".into(),release);
    record.insert("data".into(),data);
    if business {record.insert("projection".into(),Value::String("business-1".into()));}
    Value::Object(record)
}
fn read_catalog_body(db:&Connection,catalog_type:&str,package:Option<&str>)->Result<Option<ActiveCatalog>,String>{
    if !valid_catalog_type(catalog_type) {
        return Err("CATALOG_TYPE_UNSUPPORTED".to_owned());
    }
    if package.is_none() && source_issues_repair_needed(db)? {
        return Err("CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED".to_owned());
    }
    // Reuse an existing caller transaction; otherwise retain the original
    // single-read snapshot. Never open a nested SQLite transaction.
    let snapshot=if db.is_autocommit(){Some(db.unchecked_transaction().map_err(|error|error.to_string())?)}else{None};
    let tx=snapshot.as_deref().unwrap_or(db);
    let active: Option<(String, i64, String)> = if let Some(id)=package {tx.query_row(
        "SELECT package_id,formal_revision,manifest_json FROM platform_catalog_package WHERE package_id=?1 AND source_issues_complete=1",
        [id],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional().map_err(|e|e.to_string())?
    } else {tx.query_row(
        "SELECT p.package_id, p.formal_revision, p.manifest_json FROM platform_catalog_active AS a JOIN platform_catalog_package AS p ON p.package_id = a.package_id WHERE a.slot = 1",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(|error| error.to_string())?};
    let Some((package_id, formal_revision, manifest_json)) = active else {
        return Ok(None);
    };
    let manifest: Value =
        serde_json::from_str(&manifest_json).map_err(|error| error.to_string())?;
    let contract_version = text_field(&manifest, "contractVersion")?;
    if !catalog_types(contract_version)?.contains(&catalog_type) {
        return Err("CATALOG_TYPE_NOT_IN_PACKAGE".to_owned());
    }
    let mut content = json!({"contractVersion":contract_version,"formalRevision":formal_revision,
        "catalogType":catalog_type,"records":[]});
    let business=manifest.get("projection").is_some_and(|p|p=="business-1");
    if business {content["projection"]=json!("business-1");}
    else if let Some(scope) = manifest.get("contentScope") { content["contentScope"] = scope.clone(); }
    let mut statement = tx.prepare(
        "SELECT release_json, data_json, source_issues_json, data_origin_json FROM platform_catalog_record WHERE package_id = ?1 AND catalog_type = ?2 ORDER BY ordinal"
    ).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![package_id, catalog_type], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<String>>(2)?, row.get::<_,Option<String>>(3)?))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (release, data, source_issues, data_origin) = row.map_err(|error| error.to_string())?;
        let mut record = stored_catalog_record(
            serde_json::from_str::<Value>(&release).map_err(|error| error.to_string())?,
            serde_json::from_str::<Value>(&data).map_err(|error| error.to_string())?,
            business,
        );
        if let Some(origin)=data_origin {record["dataOrigin"]=serde_json::from_str(&origin).map_err(|e|e.to_string())?;}
        if let Some(source_issues) = source_issues {
            record["sourceIssues"] = serde_json::from_str(&source_issues).map_err(|error| error.to_string())?;
        }
        content["records"].as_array_mut().unwrap().push(record);
    }
    drop(statement);
    for relation_type in [
        "selectionExclusions",
            "residentialGroupBindings",
        "countryTimeZones",
        "sourceMappings",
        "absences",
        "monthlyStops",
        "v4Boundaries",
    ] {
        let belongs_to_chunk = match catalog_type {
            "geo-grid" => {
                ((relation_type == "selectionExclusions" || relation_type == "residentialGroupBindings") && business) || relation_type == "absences"
                    || relation_type == "countryTimeZones" && contract_version == "3.0.0"
            }
            "tou-plans" => {
                relation_type != "residentialGroupBindings" && relation_type != "selectionExclusions" && relation_type != "countryTimeZones"
                    && (relation_type != "v4Boundaries" || contract_version != "1.0.0")
            }
            _ => false,
        };
        if !belongs_to_chunk {
            continue;
        }
        let mut statement = tx.prepare(
            "SELECT payload_json FROM platform_catalog_relation WHERE package_id = ?1 AND catalog_type = ?2 AND relation_type = ?3 ORDER BY ordinal"
        ).map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![package_id, catalog_type, relation_type], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|error| error.to_string())?;
        let mut values = Vec::new();
        for row in rows {
            values.push(
                serde_json::from_str::<Value>(&row.map_err(|error| error.to_string())?)
                    .map_err(|error| error.to_string())?,
            );
        }
        if business && (relation_type=="countryTimeZones" || relation_type=="residentialGroupBindings") {
            if values.is_empty(){continue;}
            if values==vec![json!([])]{values.clear();}
        }
        content[relation_type] = Value::Array(values);
    }
    if business {
        let entry=manifest["chunks"].as_array().and_then(|rows|rows.iter().find(|r|r["catalogType"]==catalog_type)).ok_or("CATALOG_CHUNK_MISSING")?;
        let bytes=canonical_bytes(&content)?;
        if digest(&bytes)!=text_field(entry,"sha256")? || bytes.len() as i64!=number_field(entry,"byteLength")? {
            return Err("CATALOG_STORED_CHUNK_MISMATCH".into());
        }
    }
    if let Some(snapshot)=snapshot{snapshot.commit().map_err(|error|error.to_string())?;}
    Ok(Some(ActiveCatalog {
        package_id,
        content,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::working_draft::apply_migrations;
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};

    fn encoded(value: &Value) -> Vec<u8> {
        let mut bytes = serde_json::to_vec(value).unwrap();
        bytes.push(b'\n');
        bytes
    }

    fn sha(bytes: &[u8]) -> String {
        format!("{:x}", Sha256::digest(bytes))
    }

    fn fixture(revision: i64) -> (Vec<u8>, Vec<(String, Vec<u8>)>, String) {
        let chunks = vec![
            (
                "geo-grid.json".to_owned(),
                encoded(
                    &json!({"contractVersion":"1.0.0","formalRevision":revision,"catalogType":"geo-grid","records":[],"absences":[]}),
                ),
            ),
            (
                "tou-plans.json".to_owned(),
                encoded(
                    &json!({"contractVersion":"1.0.0","formalRevision":revision,"catalogType":"tou-plans","records":[],"sourceMappings":[],"absences":[],"monthlyStops":[]}),
                ),
            ),
            (
                "proxy-tariffs.json".to_owned(),
                encoded(
                    &json!({"contractVersion":"1.0.0","formalRevision":revision,"catalogType":"proxy-tariffs","records":[]}),
                ),
            ),
        ];
        let entries: Vec<Value> = chunks
            .iter()
            .map(|(name, bytes)| {
                json!({
                    "catalogType": name.trim_end_matches(".json"), "chunkId": name,
                    "sha256": sha(bytes), "byteLength": bytes.len(), "recordCount": 0
                })
            })
            .collect();
        let identity = json!({"contractVersion":"1.0.0","formalRevision":revision,"scopeType":"GLOBAL",
            "coverage":{"tariffBillingPeriodMin":null,"tariffBillingPeriodMax":null},"chunks":entries});
        let package_id = sha(&encoded(&identity));
        let mut manifest = identity.as_object().unwrap().clone();
        manifest.insert("packageId".to_owned(), json!(package_id));
        manifest.insert("ownerOemId".to_owned(), Value::Null);
        manifest.insert("generatedAt".to_owned(), json!("2026-09-29T00:00:00Z"));
        (encoded(&Value::Object(manifest)), chunks, package_id)
    }

    fn fixture_v2_with_order(
        revision: i64,
        publish_order: Option<Value>,
    ) -> (Vec<u8>, Vec<(String, Vec<u8>)>, String) {
        let (_, mut chunks, _) = fixture(revision);
        for (name, bytes) in &mut chunks {
            let mut value: Value = serde_json::from_slice(bytes).unwrap();
            value["contractVersion"] = json!("2.0.0");
            if name == "tou-plans.json" {
                let mut release = json!({
                    "contractVersion":"1.0.0","categoryCode":"TOU_PLAN","schemaVersion":"4.0.0",
                    "objectId":"00000000-0000-4000-8000-000000000042",
                    "releaseId":"00000000-0000-4000-8000-000000000043","version":1,
                    "scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED",
                    "validFrom":"2025-12-31T16:00:00Z","validTo":null,
                    "sourceRefs":[{"sourceId":"00000000-0000-4000-8000-000000000044","sourceTypeCode":"PUBLISHED_RULE","locator":"test/v4"}],
                    "createdAt":"2025-12-31T16:00:00Z","createdBy":"00000000-0000-4000-8000-000000000044",
                    "publishedAt":"2025-12-31T16:00:00Z","publishedBy":"00000000-0000-4000-8000-000000000044"
                });
                if let Some(order) = publish_order.clone() {
                    release["touPublishOrder"] = order;
                }
                value["records"] = json!([{"release":release,"data":{
                    "priceAreaObjectId":"00000000-0000-4000-8000-000000000013",
                    "priceAreaReleaseId":"00000000-0000-4000-8000-000000000014",
                    "displayName":"测试目标区域分时","userCategory":"工商业用电",
                    "userType":"常规代理购电","billingMode":"单一制","voltageLevel":"10千伏",
                    "periods":[{"month":1,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]
                }}]);
                value["v4Boundaries"] = json!([{
                    "boundaryId":"00000000-0000-4000-8000-000000000045",
                    "targetReleaseId":"00000000-0000-4000-8000-000000000043",
                    "targetPriceAreaObjectId":"00000000-0000-4000-8000-000000000013",
                    "scopeType":"GLOBAL","ownerOemId":null,
                    "userCategory":"工商业用电","userType":"常规代理购电",
                    "billingMode":"单一制","voltageLevel":"10千伏",
                    "validFrom":"2025-12-31T16:00:00Z","validTo":null,
                    "reason":"DELETED","matchType":"EXACT_COMBINATION","stopOrder":9
                }]);
            }
            *bytes = encoded(&value);
        }
        let entries: Vec<Value> = chunks.iter().map(|(name, bytes)| {
            let chunk: Value = serde_json::from_slice(bytes).unwrap();
            json!({"catalogType":name.trim_end_matches(".json"),"chunkId":name,
                "sha256":sha(bytes),"byteLength":bytes.len(),"recordCount":chunk["records"].as_array().unwrap().len()})
        }).collect();
        let identity = json!({"contractVersion":"2.0.0","formalRevision":revision,"scopeType":"GLOBAL",
            "coverage":{"tariffBillingPeriodMin":null,"tariffBillingPeriodMax":null},"chunks":entries});
        let package_id = sha(&encoded(&identity));
        let mut manifest = identity.as_object().unwrap().clone();
        manifest.insert("packageId".to_owned(), json!(package_id));
        manifest.insert("ownerOemId".to_owned(), Value::Null);
        manifest.insert("generatedAt".to_owned(), json!("2026-09-30T00:00:00Z"));
        (encoded(&Value::Object(manifest)), chunks, package_id)
    }

    fn fixture_v2(revision: i64) -> (Vec<u8>, Vec<(String, Vec<u8>)>, String) {
        fixture_v2_with_order(revision, Some(json!(8)))
    }

    fn fixture_v3(revision: i64) -> (Vec<u8>, Vec<(String, Vec<u8>)>, String) {
        let (_, mut chunks, _) = fixture_v2(revision);
        for (name, bytes) in &mut chunks {
            let mut value: Value = serde_json::from_slice(bytes).unwrap();
            value["contractVersion"] = json!("3.0.0");
            if name == "geo-grid.json" {
                value["countryTimeZones"] = json!([
                    {"countryCode":"CN","timeZone":"Asia/Shanghai"},
                    {"countryCode":"VN","timeZone":"Asia/Ho_Chi_Minh"}
                ]);
            } else if name == "tou-plans.json" {
                value["records"][0]["sourceIssues"] = json!([{
                    "severity":"WARNING",
                    "code":"EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF",
                    "sourceId":"00000000-0000-4000-8000-000000000044"
                }]);
            }
            *bytes = encoded(&value);
        }
        chunks.push(("retail-tou-tariffs.json".to_owned(), encoded(&json!({
            "contractVersion":"3.0.0","formalRevision":revision,"catalogType":"retail-tou-tariffs",
            "records":[{"release":{
                "contractVersion":"1.0.0","releaseId":"00000000-0000-4000-8000-000000000051",
                "objectId":"00000000-0000-4000-8000-000000000052","categoryCode":"RETAIL_TOU_TARIFF",
                "schemaVersion":"1.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED",
                "validFrom":"2025-06-30T17:00:00Z","validTo":"2025-07-31T17:00:00Z","version":1,
                "sourceRefs":[{"sourceId":"00000000-0000-4000-8000-000000000053","sourceTypeCode":"OFFICIAL","locator":"synthetic://retail-test"}],
                "createdAt":"2025-06-30T17:00:00Z","createdBy":"00000000-0000-4000-8000-000000000053",
                "publishedAt":"2025-06-30T17:00:00Z","publishedBy":"00000000-0000-4000-8000-000000000053"
            },"data":{
                "countryCode":"VN","priceAreaObjectId":"00000000-0000-4000-8000-000000000054",
                "priceAreaReleaseId":"00000000-0000-4000-8000-000000000055","billingPeriod":"2025-07",
                "usePurpose":"PRODUCTION","voltageBand":"LT_6_KV","voltageBandLabel":"6 kV 以下",
                "currency":"VND","energyUnit":"VND/kWh","taxIncluded":false,
                "rates":[{"tierCode":"PEAK","energyPrice":"3640"},{"tierCode":"FLAT","energyPrice":"1987"},{"tierCode":"VALLEY","energyPrice":"1300"}]
            }}]
        }))));
        let entries: Vec<Value> = chunks.iter().map(|(name, bytes)| {
            let chunk: Value = serde_json::from_slice(bytes).unwrap();
            json!({"catalogType":name.trim_end_matches(".json"),"chunkId":name,
                "sha256":sha(bytes),"byteLength":bytes.len(),"recordCount":chunk["records"].as_array().unwrap().len()})
        }).collect();
        let identity = json!({"contractVersion":"3.0.0","formalRevision":revision,"scopeType":"GLOBAL",
            "coverage":{"tariffBillingPeriodMin":"2025-07","tariffBillingPeriodMax":"2025-07"},"chunks":entries});
        let package_id = sha(&encoded(&identity));
        let mut manifest = identity.as_object().unwrap().clone();
        manifest.insert("packageId".to_owned(), json!(package_id));
        manifest.insert("ownerOemId".to_owned(), Value::Null);
        manifest.insert("generatedAt".to_owned(), json!("2026-09-30T00:00:00Z"));
        (encoded(&Value::Object(manifest)), chunks, package_id)
    }

    #[test]
    fn catalog_package_identity_exposes_only_real_active_business_years() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (manifest, chunks, _) = fixture_v3(1);
        let installed = verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        assert_eq!(installed.query_years, Some(vec![2025]));
        let identity = serde_json::to_value(active_identity(&db).unwrap().unwrap()).unwrap();
        assert_eq!(identity["queryYears"], json!([2025]));
        // Another retained package is not the current user's year navigation.
        let (manifest, chunks, _) = fixture(2);
        verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        let identity = serde_json::to_value(active_identity(&db).unwrap().unwrap()).unwrap();
        assert_eq!(identity["queryYears"], json!([]));
    }

    #[test]
    fn residential_package_atomic_semantics_and_exact_reopen() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (manifest, chunks, _) = fixture_v3(2);
        let repack = |record: Value| {
            let mut chunks = chunks.clone();
            let mut retail: Value = serde_json::from_slice(&chunks[3].1).unwrap();
            retail["records"] = json!([record]);
            chunks[3].1 = encoded(&retail);
            let mut manifest: Value = serde_json::from_slice(&manifest).unwrap();
            manifest["chunks"][3]["sha256"] = json!(sha(&chunks[3].1));
            manifest["chunks"][3]["byteLength"] = json!(chunks[3].1.len());
            manifest["chunks"][3]["recordCount"] = json!(1);
            let identity = json!({"contractVersion":manifest["contractVersion"],"formalRevision":manifest["formalRevision"],
                "scopeType":manifest["scopeType"],"coverage":manifest["coverage"],"chunks":manifest["chunks"]});
            manifest["packageId"] = json!(sha(&encoded(&identity)));
            (encoded(&manifest), chunks)
        };
        let mut invalid = crate::residential_tariff::test_record(0);
        invalid["data"]["currency"] = json!("VND"); // Structurally valid, semantic country mismatch.
        let (bad_manifest,bad_chunks) = repack(invalid);
        assert!(verify_and_install_package(&mut db,&bad_manifest,&bad_chunks).is_err());
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old_id);
        let record = crate::residential_tariff::test_record(0);
        let (manifest,chunks) = repack(record.clone());
        verify_and_install_package(&mut db,&manifest,&chunks).unwrap();
        let reopened = read_active_catalog(&db,"retail-tou-tariffs").unwrap().unwrap();
        assert_eq!(reopened.content["records"][0],record);
        assert_eq!(reopened.content["records"][0]["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"],"0.5380");
    }

    #[test]
    fn residential_incomplete_package_preserves_unknown_cycle_and_bounds() {
        for index in 0..2 {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (manifest, chunks, _) = fixture_v3(2);
        let repack = |record: Value| {
            let mut chunks = chunks.clone();
            let mut retail: Value = serde_json::from_slice(&chunks[3].1).unwrap();
            retail["records"] = json!([record]);
            chunks[3].1 = encoded(&retail);
            let mut manifest: Value = serde_json::from_slice(&manifest).unwrap();
            manifest["chunks"][3]["sha256"] = json!(sha(&chunks[3].1));
            manifest["chunks"][3]["byteLength"] = json!(chunks[3].1.len());
            manifest["chunks"][3]["recordCount"] = json!(1);
            let identity = json!({"contractVersion":manifest["contractVersion"],"formalRevision":manifest["formalRevision"],
                "scopeType":manifest["scopeType"],"coverage":manifest["coverage"],"chunks":manifest["chunks"]});
            manifest["packageId"] = json!(sha(&encoded(&identity)));
            (encoded(&manifest), chunks)
        };
        let mut invalid = crate::residential_tariff::test_incomplete_record(index);
        invalid["data"]["currency"] = json!("VND"); // Structurally valid, semantic country mismatch.
        let (bad_manifest,bad_chunks) = repack(invalid);
        assert!(verify_and_install_package(&mut db,&bad_manifest,&bad_chunks).is_err());
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old_id);
        let record = crate::residential_tariff::test_incomplete_record(index);
        let (manifest,chunks) = repack(record.clone());
        verify_and_install_package(&mut db,&manifest,&chunks).unwrap();
        let reopened = read_active_catalog(&db,"retail-tou-tariffs").unwrap().unwrap();
        assert_eq!(reopened.content["records"][0],record);
        assert_eq!(reopened.content["records"][0]["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"],"0.0000");
    }
    }

    #[test]
    fn residential_geo_reference_package_atomic_reject_and_exact_reopen() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (manifest, chunks, _) = fixture_v3(2);
        let repack = |record: Value| {
            let mut chunks = chunks.clone();
            let mut retail: Value = serde_json::from_slice(&chunks[3].1).unwrap();
            retail["records"] = json!([record]);
            chunks[3].1 = encoded(&retail);
            let mut manifest: Value = serde_json::from_slice(&manifest).unwrap();
            manifest["chunks"][3]["sha256"] = json!(sha(&chunks[3].1));
            manifest["chunks"][3]["byteLength"] = json!(chunks[3].1.len());
            manifest["chunks"][3]["recordCount"] = json!(1);
            let identity = json!({"contractVersion":manifest["contractVersion"],"formalRevision":manifest["formalRevision"],
                "scopeType":manifest["scopeType"],"coverage":manifest["coverage"],"chunks":manifest["chunks"]});
            manifest["packageId"] = json!(sha(&encoded(&identity)));
            (encoded(&manifest), chunks)
        };
        let example:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/residential/geo-reference-examples.json")).unwrap();
        let mut invalid=example["record"].clone();
        invalid["data"]["priceAreaReferences"][1]["fromMonth"]=json!("2025-02"); // Valid schema but broken evidence continuity.
        let (bad_manifest,bad_chunks) = repack(invalid);
        assert!(verify_and_install_package(&mut db,&bad_manifest,&bad_chunks).is_err());
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old_id);
        let record=example["record"].clone();
        let (manifest,chunks) = repack(record.clone());
        verify_and_install_package(&mut db,&manifest,&chunks).unwrap();
        let reopened = read_active_catalog(&db,"retail-tou-tariffs").unwrap().unwrap();
        assert_eq!(reopened.content["records"][0],record);
        assert_eq!(reopened.content["records"][0]["data"]["seasons"][0]["tiers"][0]["allDayPrice"]["value"],"0.0000");
    }

    #[test]
    fn catalog_package_installs_v3_four_chunks_and_reopens_country_zone_and_retail() {
        let path = std::env::temp_dir().join(format!(
            "yhc-catalog-v3-test-{}.sqlite3",
            uuid::Uuid::new_v4()
        ));
        let mut db = rusqlite::Connection::open(&path).unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, _) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (manifest, chunks, package_id) = fixture_v3(2);
        verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        drop(db);
        let reopened = rusqlite::Connection::open(&path).unwrap();
        let geo = read_active_catalog(&reopened, "geo-grid").unwrap().unwrap();
        let tou = read_active_catalog(&reopened, "tou-plans").unwrap().unwrap();
        let retail = read_active_catalog(&reopened, "retail-tou-tariffs")
            .unwrap()
            .unwrap();
        assert_eq!(geo.package_id, package_id);
        assert_eq!(retail.package_id, package_id);
        assert_eq!(tou.content["records"][0]["sourceIssues"][0]["severity"], "WARNING");
        assert_eq!(
            geo.content["countryTimeZones"][1]["timeZone"],
            "Asia/Ho_Chi_Minh"
        );
        assert_eq!(
            retail.content["records"][0]["data"]["rates"][1]["energyPrice"],
            "1987"
        );
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn catalog_package_repairs_same_v3_identity_after_source_issues_column_upgrade() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (manifest, chunks, package_id) = fixture_v3(2);
        verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        db.execute("UPDATE platform_catalog_record SET source_issues_json = NULL WHERE package_id = ?1 AND catalog_type = 'tou-plans'",
            [&package_id]).unwrap();
        db.execute("UPDATE platform_catalog_package SET source_issues_complete = 0 WHERE package_id = ?1",
            [&package_id]).unwrap();
        assert!(source_issues_repair_needed(&db).unwrap());
        assert_eq!(read_active_catalog(&db, "tou-plans").unwrap_err(),
            "CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED");
        assert_eq!(read_active_catalog(&db, "geo-grid").unwrap_err(),
            "CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED");
        verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        assert!(!source_issues_repair_needed(&db).unwrap());
        let tou = read_active_catalog(&db, "tou-plans").unwrap().unwrap();
        assert_eq!(tou.content["records"][0]["sourceIssues"][0]["severity"], "WARNING");
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id, package_id);
    }

    #[test]
    fn catalog_package_rejects_a_bad_v3_chunk_without_half_install() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (manifest, mut chunks, _) = fixture_v3(2);
        chunks[3].1.push(b' ');
        assert_eq!(
            verify_and_install_package(&mut db, &manifest, &chunks).unwrap_err(),
            "CATALOG_CHUNK_CHECKSUM_MISMATCH"
        );
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id, old_id);
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM platform_catalog_package", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap(),
            1
        );
    }

    #[test]
    fn catalog_package_rolls_back_a_v3_sql_failure_after_old_package_exists() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture_v2(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        db.execute_batch("CREATE TRIGGER reject_retail BEFORE INSERT ON platform_catalog_record WHEN NEW.catalog_type = 'retail-tou-tariffs' BEGIN SELECT RAISE(ABORT, 'forced retail insert failure'); END;").unwrap();
        let (manifest, chunks, _) = fixture_v3(2);
        assert!(verify_and_install_package(&mut db, &manifest, &chunks)
            .unwrap_err()
            .contains("forced retail insert failure"));
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id, old_id);
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM platform_catalog_package", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap(),
            1
        );
        assert_eq!(db.query_row("SELECT COUNT(*) FROM platform_catalog_record WHERE catalog_type = 'retail-tou-tariffs'", [], |row| row.get::<_, i64>(0)).unwrap(), 0);
    }

    #[test]
    fn catalog_package_upgrades_v1_to_v2_and_reopens_exact_v4_boundary() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (v1_manifest, v1_chunks, _) = fixture(1);
        verify_and_install_package(&mut db, &v1_manifest, &v1_chunks).unwrap();
        let (v2_manifest, v2_chunks, v2_id) = fixture_v2(2);
        verify_and_install_package(&mut db, &v2_manifest, &v2_chunks).unwrap();
        let readback = read_active_catalog(&db, "tou-plans").unwrap().unwrap();
        assert_eq!(readback.package_id, v2_id);
        assert_eq!(readback.content["contractVersion"], "2.0.0");
        assert_eq!(readback.content["v4Boundaries"][0]["reason"], "DELETED");
        assert_eq!(
            readback.content["records"][0]["release"]["touPublishOrder"],
            8
        );
    }

    #[test]
    fn catalog_package_rejects_v4_without_positive_publish_order_and_keeps_old_active() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (v1_manifest, v1_chunks, v1_id) = fixture(1);
        verify_and_install_package(&mut db, &v1_manifest, &v1_chunks).unwrap();
        for invalid in [
            None,
            Some(Value::Null),
            Some(json!(0)),
            Some(json!(-1)),
            Some(json!("8")),
        ] {
            let (manifest, chunks, _) = fixture_v2_with_order(2, invalid);
            assert_eq!(
                verify_and_install_package(&mut db, &manifest, &chunks).unwrap_err(),
                "CATALOG_CHUNK_CONTRACT_INVALID"
            );
            assert_eq!(active_identity(&db).unwrap().unwrap().package_id, v1_id);
        }
    }

    #[test]
    fn catalog_package_rejects_invalid_v2_without_replacing_verified_v1() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (v1_manifest, v1_chunks, v1_id) = fixture(1);
        verify_and_install_package(&mut db, &v1_manifest, &v1_chunks).unwrap();
        let (v2_manifest, mut v2_chunks, _) = fixture_v2(2);
        let tou = &mut v2_chunks[1].1;
        let mut invalid: Value = serde_json::from_slice(tou).unwrap();
        invalid.as_object_mut().unwrap().remove("v4Boundaries");
        *tou = encoded(&invalid);
        assert!(verify_and_install_package(&mut db, &v2_manifest, &v2_chunks).is_err());
        assert_eq!(active_identity(&db).unwrap().unwrap().package_id, v1_id);
    }

    #[test]
    fn catalog_package_installs_all_three_categories_under_one_active_identity() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (manifest, chunks, package_id) = fixture(1);
        let installed = verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        assert_eq!(installed.package_id, package_id);
        assert_eq!(installed.formal_revision, 1);
        assert_eq!(
            read_active_catalog(&db, "geo-grid")
                .unwrap()
                .unwrap()
                .package_id,
            package_id
        );
        assert_eq!(
            read_active_catalog(&db, "tou-plans")
                .unwrap()
                .unwrap()
                .content["sourceMappings"],
            json!([])
        );
        assert_eq!(
            read_active_catalog(&db, "proxy-tariffs")
                .unwrap()
                .unwrap()
                .content["records"],
            json!([])
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM platform_catalog_package", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            1
        );
    }

    #[test]
    fn catalog_package_rejects_corruption_without_switching_active_identity() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (old_manifest, old_chunks, old_id) = fixture(1);
        verify_and_install_package(&mut db, &old_manifest, &old_chunks).unwrap();
        let (new_manifest, mut new_chunks, _) = fixture(2);
        new_chunks[1].1.push(b' ');
        assert!(verify_and_install_package(&mut db, &new_manifest, &new_chunks).is_err());
        assert_eq!(
            read_active_catalog(&db, "tou-plans")
                .unwrap()
                .unwrap()
                .package_id,
            old_id
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM platform_catalog_package", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            1
        );
    }

    #[test]
    fn catalog_package_rejects_missing_chunk_and_wrong_package_identity() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (manifest, mut chunks, _) = fixture(1);
        chunks.pop();
        assert!(verify_and_install_package(&mut db, &manifest, &chunks).is_err());
        assert!(read_active_catalog(&db, "geo-grid").unwrap().is_none());
        let (manifest, chunks, _) = fixture(1);
        let mut value: Value = serde_json::from_slice(&manifest).unwrap();
        value["packageId"] = json!("0".repeat(64));
        assert!(verify_and_install_package(&mut db, &encoded(&value), &chunks).is_err());
    }

    #[test]
    fn catalog_package_rejects_cross_revision_and_uncontracted_fields() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let (manifest, mut chunks, _) = fixture(1);
        let mut value: Value = serde_json::from_slice(&chunks[0].1).unwrap();
        value["formalRevision"] = json!(2);
        chunks[0].1 = encoded(&value);
        assert!(verify_and_install_package(&mut db, &manifest, &chunks).is_err());
        let (mut manifest, chunks, _) = fixture(1);
        let mut value: Value = serde_json::from_slice(&manifest).unwrap();
        value["undocumented"] = json!(true);
        manifest = encoded(&value);
        assert!(verify_and_install_package(&mut db, &manifest, &chunks).is_err());
    }

    #[test]
    fn catalog_package_first_launch_imports_bundled_bytes_once_and_reopens_same_identity() {
        let root = std::env::temp_dir().join(format!("yhc-bundle-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (manifest, chunks, expected_id) = fixture(1);
        std::fs::write(root.join("manifest.json"), manifest).unwrap();
        for (name, bytes) in &chunks {
            std::fs::write(root.join(name), bytes).unwrap();
        }
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        assert_eq!(
            install_bundled_if_needed(&mut db, &root)
                .unwrap()
                .package_id,
            expected_id
        );
        assert_eq!(
            install_bundled_if_needed(&mut db, &root)
                .unwrap()
                .package_id,
            expected_id
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM platform_catalog_package", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            1
        );
        assert_eq!(
            read_active_catalog(&db, "geo-grid")
                .unwrap()
                .unwrap()
                .package_id,
            expected_id
        );
        for name in [
            "manifest.json",
            "geo-grid.json",
            "tou-plans.json",
            "proxy-tariffs.json",
        ] {
            std::fs::remove_file(root.join(name)).unwrap();
        }
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn catalog_package_http_fetch_requires_matching_status_manifest_and_chunk_headers() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let (manifest, chunks, package_id) = fixture(1);
        let manifest_value: Value = serde_json::from_slice(&manifest).unwrap();
        let status = encoded(&json!({
            "formalRevision":1,"readyRevision":1,"packageId":package_id,"status":"READY",
            "chunks":manifest_value["chunks"],"coverage":manifest_value["coverage"],"error":null
        }));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let expected_id = package_id.clone();
        let worker = std::thread::spawn(move || {
            for _ in 0..5 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                let mut buffer = [0u8; 2048];
                while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    let count = stream.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    request.extend_from_slice(&buffer[..count]);
                }
                let request = String::from_utf8(request).unwrap();
                let path = request.split_whitespace().nth(1).unwrap();
                let (body, extra) = if path == "/api/v1/catalog-data/status?scopeType=GLOBAL" {
                    (&status[..], String::new())
                } else if path == "/api/v1/catalog-data/manifest?scopeType=GLOBAL" {
                    (&manifest[..], format!("ETag: \"{expected_id}\"\r\n"))
                } else {
                    let (name, bytes) = chunks.iter().find(|(name, _)| path == format!("/api/v1/catalog-data/packages/{expected_id}/chunks/{name}?scopeType=GLOBAL")).unwrap();
                    let hash = sha(bytes);
                    let _ = name;
                    (
                        &bytes[..],
                        format!("ETag: \"{hash}\"\r\nX-Content-SHA256: {hash}\r\n"),
                    )
                };
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{}\r\n", body.len(), extra).unwrap();
                stream.write_all(body).unwrap();
            }
        });
        let downloaded = tauri::async_runtime::block_on(fetch_global_package(&origin)).unwrap();
        worker.join().unwrap();
        assert_eq!(downloaded.package_id, package_id);
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        assert_eq!(
            verify_and_install_package(&mut db, &downloaded.manifest, &downloaded.chunks)
                .unwrap()
                .package_id,
            package_id
        );
    }

    #[test]
    fn catalog_package_same_active_identity_requests_status_only() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let (manifest, _, package_id) = fixture(1);
        let manifest_value: Value = serde_json::from_slice(&manifest).unwrap();
        let status = encoded(&json!({
            "formalRevision":1,"readyRevision":1,"packageId":package_id,"status":"READY",
            "chunks":manifest_value["chunks"],"coverage":manifest_value["coverage"],"error":null
        }));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 2048];
            while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                let count = stream.read(&mut buffer).unwrap();
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
            }
            assert!(String::from_utf8(request)
                .unwrap()
                .contains("GET /api/v1/catalog-data/status?scopeType=GLOBAL"));
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", status.len()).unwrap();
            stream.write_all(&status).unwrap();
        });
        let current = PackageIdentity {
            query_years: None,
            projection: None,
            content_scope: None,
            package_id,
            formal_revision: 1,
        };
        let downloaded =
            tauri::async_runtime::block_on(fetch_global_package_if_new(&origin, &current)).unwrap();
        worker.join().unwrap();
        assert!(downloaded.is_none());
    }

    #[test]
    fn catalog_package_rejects_redirect_without_requesting_its_target() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut first, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let _ = first.read(&mut request).unwrap();
            write!(first, "HTTP/1.1 302 Found\r\nLocation: /redirected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            drop(first);
            listener.set_nonblocking(true).unwrap();
            let mut count = 1;
            for _ in 0..20 {
                match listener.accept() {
                    Ok((mut redirected, _)) => {
                        count += 1;
                        let _ = redirected.read(&mut request).unwrap();
                        write!(redirected, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                        break;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50))
                    }
                    Err(error) => panic!("unexpected local listener error: {error}"),
                }
            }
            count
        });
        let result = tauri::async_runtime::block_on(fetch_global_package(&origin));
        assert!(result
            .err()
            .unwrap()
            .starts_with("CATALOG_FETCH_STATUS_INVALID"));
        assert_eq!(worker.join().unwrap(), 1);
    }

    #[test]
    fn catalog_package_allows_https_but_refuses_unsafe_origins_without_downgrade() {
        assert_eq!(
            catalog_origin("https://catalog.example.test").unwrap(),
            "https://catalog.example.test"
        );
        assert_eq!(
            catalog_origin("http://catalog.example.test").unwrap_err(),
            "CATALOG_ORIGIN_NOT_ALLOWED"
        );
        assert_eq!(
            catalog_origin("http://127.0.0.1:18009/other").unwrap_err(),
            "CATALOG_ORIGIN_NOT_ALLOWED"
        );
        assert_eq!(
            catalog_origin("https://user:secret@catalog.example.test").unwrap_err(),
            "CATALOG_ORIGIN_NOT_ALLOWED"
        );
        assert_eq!(
            catalog_origin("https://catalog.example.test/other").unwrap_err(),
            "CATALOG_ORIGIN_NOT_ALLOWED"
        );
    }

    #[test]
    fn catalog_package_https_fixture_validates_certificate_and_installs_atomically() {
        use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::Arc;

        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let cert_der = certified.cert.der().to_vec();
        let key_der = certified.key_pair.serialize_der();
        let server_config = Arc::new(
            rustls::ServerConfig::builder()
                .with_no_client_auth()
                .with_single_cert(
                    vec![CertificateDer::from(cert_der.clone())],
                    PrivatePkcs8KeyDer::from(key_der).into(),
                )
                .unwrap(),
        );
        let (manifest, chunks, package_id) = fixture(1);
        let manifest_value: Value = serde_json::from_slice(&manifest).unwrap();
        let status = encoded(&json!({
            "formalRevision":1,"readyRevision":1,"packageId":package_id,"status":"READY",
            "chunks":manifest_value["chunks"],"coverage":manifest_value["coverage"],"error":null
        }));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!(
            "https://localhost:{}",
            listener.local_addr().unwrap().port()
        );
        let expected_id = package_id.clone();
        let worker = std::thread::spawn(move || {
            for _ in 0..5 {
                let (tcp, _) = listener.accept().unwrap();
                let connection = rustls::ServerConnection::new(server_config.clone()).unwrap();
                let mut stream = rustls::StreamOwned::new(connection, tcp);
                let mut request = Vec::new();
                let mut buffer = [0u8; 2048];
                while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    let count = stream.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    request.extend_from_slice(&buffer[..count]);
                }
                let request = String::from_utf8(request).unwrap();
                let path = request.split_whitespace().nth(1).unwrap();
                let (body, extra) = if path == "/api/v1/catalog-data/status?scopeType=GLOBAL" {
                    (&status[..], String::new())
                } else if path == "/api/v1/catalog-data/manifest?scopeType=GLOBAL" {
                    (&manifest[..], format!("ETag: \"{expected_id}\"\r\n"))
                } else {
                    let (_, bytes) = chunks.iter().find(|(name, _)| path == format!("/api/v1/catalog-data/packages/{expected_id}/chunks/{name}?scopeType=GLOBAL")).unwrap();
                    let hash = sha(bytes);
                    (
                        &bytes[..],
                        format!("ETag: \"{hash}\"\r\nX-Content-SHA256: {hash}\r\n"),
                    )
                };
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{}\r\n", body.len(), extra).unwrap();
                stream.write_all(body).unwrap();
            }
        });
        let client = reqwest::Client::builder()
            .add_root_certificate(reqwest::Certificate::from_der(&cert_der).unwrap())
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap();
        let base = catalog_origin(&origin).unwrap();
        let downloaded =
            tauri::async_runtime::block_on(fetch_global_package_with_client(&base, None, &client))
                .unwrap()
                .unwrap();
        worker.join().unwrap();
        assert_eq!(downloaded.package_id, package_id);
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        assert_eq!(
            verify_and_install_package(&mut db, &downloaded.manifest, &downloaded.chunks)
                .unwrap()
                .package_id,
            package_id
        );
    }

    #[test]
    #[ignore = "requires the task-local Backend dev distribution origin in YHC_TEST_CATALOG_ORIGIN"]
    fn catalog_package_real_http_download_installs_and_reopens_without_partial_state() {
        let origin = std::env::var("YHC_TEST_CATALOG_ORIGIN").expect("set dev catalog origin");
        let package = tauri::async_runtime::block_on(fetch_global_package(&origin)).unwrap();
        assert_eq!(
            package.package_id,
            "e9a54635c7b97ed500eeefc689f894db583d46f18784e541ddda1750319592dd"
        );
        let db_path = std::env::temp_dir().join(format!(
            "yhc-catalog-http-test-{}.sqlite3",
            uuid::Uuid::new_v4()
        ));
        let mut db = crate::working_draft::open_database(&db_path).unwrap();
        let installed =
            verify_and_install_package(&mut db, &package.manifest, &package.chunks).unwrap();
        assert_eq!(installed.package_id, package.package_id);
        drop(db);
        let reopened = crate::working_draft::open_database(&db_path).unwrap();
        for (catalog_type, expected) in [
            ("geo-grid", 3767),
            ("tou-plans", 76),
            ("proxy-tariffs", 17312),
        ] {
            let content = read_active_catalog(&reopened, catalog_type)
                .unwrap()
                .unwrap();
            assert_eq!(content.package_id, package.package_id);
            assert_eq!(
                content.content["records"].as_array().unwrap().len(),
                expected
            );
        }
        drop(reopened);
        std::fs::remove_file(&db_path).unwrap();
    }

    #[test]
    #[ignore = "requires the exact Backend-published dev GLOBAL artifact directory in YHC_TEST_FORMAL_ARTIFACT_DIR"]
    fn catalog_package_real_artifact_survives_connection_reopen_without_touching_scratch() {
        let artifact_dir = std::path::PathBuf::from(
            std::env::var("YHC_TEST_FORMAL_ARTIFACT_DIR").expect("set exact artifact dir"),
        );
        let manifest = std::fs::read(artifact_dir.join("manifest.json")).unwrap();
        let manifest_value: Value = serde_json::from_slice(&manifest).unwrap();
        let package_id = manifest_value["packageId"].as_str().unwrap();
        assert_eq!(
            package_id,
            "e9a54635c7b97ed500eeefc689f894db583d46f18784e541ddda1750319592dd"
        );
        let chunks: Vec<(String, Vec<u8>)> =
            ["geo-grid.json", "tou-plans.json", "proxy-tariffs.json"]
                .into_iter()
                .map(|name| {
                    (
                        name.to_owned(),
                        std::fs::read(artifact_dir.join(name)).unwrap(),
                    )
                })
                .collect();
        let db_path =
            std::env::temp_dir().join(format!("yhc-catalog-test-{}.sqlite3", uuid::Uuid::new_v4()));
        let mut db = crate::working_draft::open_database(&db_path).unwrap();
        let scratch = crate::working_draft::save_unassigned(
            &mut db,
            None,
            &crate::working_draft::DraftContentV1 {
                schema_version: 1,
                objective_text: "保持本机草稿".to_owned(),
                project_name: "真实包验证".to_owned(),
            },
        )
        .unwrap();
        let installed = verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        assert_eq!(installed.package_id, package_id);
        assert_eq!(installed.formal_revision, 1);
        for (catalog_type, expected) in [
            ("geo-grid", 3767),
            ("tou-plans", 76),
            ("proxy-tariffs", 17312),
        ] {
            let count: i64 = db.query_row(
                "SELECT COUNT(*) FROM platform_catalog_record WHERE package_id = ?1 AND catalog_type = ?2",
                params![package_id, catalog_type], |row| row.get(0),
            ).unwrap();
            assert_eq!(count, expected, "{catalog_type}");
        }
        drop(db);
        let mut reopened = crate::working_draft::open_database(&db_path).unwrap();
        assert_eq!(
            crate::working_draft::open_active_unassigned(&reopened)
                .unwrap()
                .unwrap()
                .scratch_id,
            scratch.scratch_id
        );
        assert_eq!(
            read_active_catalog(&reopened, "geo-grid")
                .unwrap()
                .unwrap()
                .content["records"]
                .as_array()
                .unwrap()
                .len(),
            3767
        );
        let mut corrupted = chunks.clone();
        corrupted[2].1.push(b' ');
        assert!(verify_and_install_package(&mut reopened, &manifest, &corrupted).is_err());
        assert_eq!(
            read_active_catalog(&reopened, "tou-plans")
                .unwrap()
                .unwrap()
                .package_id,
            package_id
        );
        drop(reopened);
        std::fs::remove_file(&db_path).unwrap();
    }

    #[test]
    #[ignore = "requires the exact Backend-published V3 dev GLOBAL artifact directory in YHC_TEST_FORMAL_V3_ARTIFACT_DIR"]
    fn catalog_package_real_v3_reopens_source_issues_and_all_four_catalogs() {
        let artifact_dir = std::path::PathBuf::from(
            std::env::var("YHC_TEST_FORMAL_V3_ARTIFACT_DIR").expect("set exact V3 artifact dir"),
        );
        let manifest = std::fs::read(artifact_dir.join("manifest.json")).unwrap();
        let manifest_value: Value = serde_json::from_slice(&manifest).unwrap();
        assert_eq!(manifest_value["packageId"], "9f901888b2240e2342ea4e79d6f1853c036de2967202f7934cbebfbd06b30796");
        assert_eq!(manifest_value["formalRevision"], 11);
        let chunks: Vec<(String, Vec<u8>)> = ["geo-grid.json", "tou-plans.json", "proxy-tariffs.json", "retail-tou-tariffs.json"]
            .into_iter().map(|name| (name.to_owned(), std::fs::read(artifact_dir.join(name)).unwrap())).collect();
        let path = std::env::temp_dir().join(format!("yhc-catalog-v3-real-{}.sqlite3", uuid::Uuid::new_v4()));
        {
            let mut db = crate::working_draft::open_database(&path).unwrap();
            verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        }
        {
            let db = crate::working_draft::open_database(&path).unwrap();
            for (catalog_type, count) in [("geo-grid", 3771), ("tou-plans", 78),
                ("proxy-tariffs", 17312), ("retail-tou-tariffs", 4)] {
                let content = read_active_catalog(&db, catalog_type).unwrap().unwrap();
                assert_eq!(content.content["records"].as_array().unwrap().len(), count);
            }
            let tou = read_active_catalog(&db, "tou-plans").unwrap().unwrap();
            assert_eq!(tou.content["records"].as_array().unwrap().iter()
                .filter(|record| record["sourceIssues"].as_array().is_some_and(|issues| !issues.is_empty())).count(), 1);
        }
        std::fs::remove_file(path).unwrap();
    }
}

#[cfg(test)]
mod stage3_tests {
    use super::*;
    fn stage2_bytes() -> (Value, Vec<u8>, Vec<(String, Vec<u8>)>) {
        let evidence: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/catalog-current-behavior.json")).unwrap();
        let e = &evidence["stage2DeliveryEvidence"];
        let revision = e["manifest"]["formalRevision"].clone();
        let values = [
            ("geo-grid", json!({"catalogType":"geo-grid","contractVersion":"3.0.0","formalRevision":revision,"records":[],"absences":[]})),
            ("tou-plans", json!({"catalogType":"tou-plans","contractVersion":"3.0.0","formalRevision":revision,"records":[],"sourceMappings":[],"monthlyStops":[],"absences":[],"v4Boundaries":[]})),
            ("proxy-tariffs", e["proxyChunk"].clone()),
            ("retail-tou-tariffs", json!({"catalogType":"retail-tou-tariffs","contractVersion":"3.0.0","formalRevision":revision,"records":[]})),
        ];
        let chunks: Vec<_> = values.iter().map(|(name,value)| (format!("{name}.json"),canonical_bytes(value).unwrap())).collect();
        let (identity, _, checked) = checked_package(&canonical_bytes(&e["manifest"]).unwrap(), &chunks).unwrap();
        assert_eq!(identity.package_id,e["manifest"]["packageId"].as_str().unwrap());
        assert_eq!(checked[2].1["records"][0]["data"],e["response"]["record"]["data"]);
        let manifest = canonical_bytes(&e["manifest"]).unwrap();
        (e.clone(), manifest, chunks)
    }

    #[test]
    fn business_requests_use_projection_for_status_manifest_and_all_chunks(){
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let manifest=canonical_bytes(&example["manifest"]).unwrap();
        let chunks:Vec<_>=example["chunks"].as_object().unwrap().iter().map(|(k,v)|(k.clone(),canonical_bytes(v).unwrap())).collect();
        let scope:ContentScope=serde_json::from_value(example["manifest"]["contentScope"].clone()).unwrap();
        let(origin,worker)=serve_stage2(&example,&manifest,&chunks,ResponseMode::Exact);
        let downloaded=tauri::async_runtime::block_on(fetch_scoped_package(&origin,None,&scope)).unwrap().unwrap();
        assert_eq!(downloaded.manifest,manifest);assert!(worker.join().iter().all(|path|path.contains("projection=business-1")));
    }

    #[test]
    fn catalog_package_stage2_scoped_exact_fixture_without_timezones() {
        stage2_bytes();
    }

    #[derive(Clone, Copy)]
    enum ResponseMode { Exact, WrongScope, TamperedChunk }

    struct ScopedHttpWorker {
        stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
        handle: Option<std::thread::JoinHandle<Vec<String>>>,
    }
    impl ScopedHttpWorker {
        fn join(mut self) -> Vec<String> {
            self.handle.take().unwrap().join().expect("loopback server failed")
        }
    }
    impl Drop for ScopedHttpWorker {
        fn drop(&mut self) {
            self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
            if let Some(handle) = self.handle.take() { let _ = handle.join(); }
        }
    }

    struct ScopedTestDirectory(std::path::PathBuf);
    impl ScopedTestDirectory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("yhc-stage2-scoped-http-{}", uuid::Uuid::new_v4()));
            // Exclusive creation: never adopt or remove a pre-existing directory.
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for ScopedTestDirectory {
        fn drop(&mut self) {
            if let Err(error) = std::fs::remove_dir_all(&self.0) {
                eprintln!("test-owned directory cleanup failed: {}: {error}", self.0.display());
            }
        }
    }

    // Reuses the module's existing TcpListener HTTP test approach. No app or auth server.
    fn serve_stage2(evidence: &Value, manifest: &[u8], chunks: &[(String, Vec<u8>)], mode: ResponseMode)
        -> (String, ScopedHttpWorker) {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let mut wire_manifest: Value = serde_json::from_slice(manifest).unwrap();
        let expected_scope: ContentScope = serde_json::from_value(evidence["manifest"]["contentScope"].clone()).unwrap();
        let projected=evidence["manifest"]["projection"]=="business-1";
        let query = expected_scope.query().unwrap()+if projected {"&projection=business-1"}else{""};
        let id = evidence["manifest"]["packageId"].as_str().unwrap().to_owned();
        let mut status=json!({"status":"READY","packageId":id,
            "formalRevision":evidence["manifest"]["formalRevision"],"readyRevision":evidence["manifest"]["formalRevision"],
            "chunks":evidence["manifest"]["chunks"],"coverage":evidence["manifest"]["coverage"],"error":null});
        if projected {
            status["projection"]=json!("business-1");
            let mut schema:Value=serde_json::from_str(crate::catalog_business::SCHEMA).unwrap();
            schema.as_object_mut().unwrap().remove("oneOf");schema["$ref"]=json!("#/$defs/status");
            assert!(jsonschema::options().with_draft(jsonschema::Draft::Draft202012).build(&schema).unwrap().is_valid(&status));
        }
        let status=canonical_bytes(&status).unwrap();
        if matches!(mode, ResponseMode::WrongScope) { wire_manifest["contentScope"]["countryCode"] = json!("VN"); }
        let manifest = canonical_bytes(&wire_manifest).unwrap();
        let chunks = chunks.to_vec();
        let count = match mode { ResponseMode::Exact => 6, ResponseMode::WrongScope => 2, ResponseMode::TamperedChunk => 5 };
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let server_stop = stop.clone();
        let worker = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(15);
            let mut paths = Vec::new();
            while paths.len() < count && !server_stop.load(std::sync::atomic::Ordering::Relaxed) {
                let (mut stream, _) = match listener.accept() {
                    Ok(pair) => pair,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        assert!(std::time::Instant::now() < deadline, "loopback test request timeout");
                        std::thread::sleep(Duration::from_millis(10));
                        continue;
                    }
                    Err(error) => panic!("loopback accept: {error}"),
                };
                // Windows accepted sockets may inherit the listener's nonblocking mode.
                // Only accept is polled; each HTTP connection uses bounded blocking I/O.
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                stream.set_write_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0u8; 2048];
                while !bytes.windows(4).any(|part| part == b"\r\n\r\n") {
                    assert!(std::time::Instant::now() < deadline, "loopback headers timeout");
                    let n = stream.read(&mut buffer).expect("loopback blocking header read failed");
                    assert!(n > 0 && bytes.len() + n <= 16384);
                    bytes.extend_from_slice(&buffer[..n]);
                }
                let request = String::from_utf8(bytes).unwrap();
                let path = request.split_whitespace().nth(1).unwrap().to_owned();
                assert!(path.ends_with(&format!("?{query}")), "all requests must carry the exact scope");
                let (body, headers) = if path == format!("/api/v1/catalog-data/status?{query}") {
                    (status.clone(), String::new())
                } else if path == format!("/api/v1/catalog-data/manifest?{query}") {
                    (manifest.clone(), format!("ETag: \"{id}\"\r\n"))
                } else {
                    let (name, original) = chunks.iter().find(|(name, _)| path == format!("/api/v1/catalog-data/packages/{id}/chunks/{name}?{query}")).unwrap();
                    let hash = digest(original);
                    let mut body = original.clone();
                    // Keep length and claimed headers unchanged: only the actual byte digest can catch this.
                    if matches!(mode, ResponseMode::TamperedChunk) && name == "proxy-tariffs.json" { body[0] = b'['; }
                    (body, format!("ETag: \"{hash}\"\r\nX-Content-SHA256: {hash}\r\n"))
                };
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{}\r\n", body.len(), headers).unwrap();
                stream.write_all(&body).expect("loopback response body write failed");
                stream.flush().expect("loopback response flush failed");
                paths.push(path);
            }
            paths
        });
        (origin, ScopedHttpWorker { stop, handle: Some(worker) })
    }

    #[test]
    fn catalog_package_stage2_scoped_loopback_download_preserves_exact_values_and_draft_on_reopen() {
        use crate::catalog_access::{CatalogAccess, CatalogAccessProvider};
        use std::sync::Arc;
        struct FixedTestProvider { scope: ContentScope, decision: Value }
        impl CatalogAccessProvider for FixedTestProvider {
            fn available_scopes(&self) -> Result<Vec<ContentScope>, String> { Ok(vec![self.scope.clone()]) }
            fn decide(&self, request: &Value) -> Result<Value, String> {
                if request["countryCode"] != self.scope.country_code
                    || request["scope"] != json!({"scopeType":self.scope.scope_type,"ownerOemId":self.scope.owner_oem_id})
                    || !self.scope.feature_codes.iter().any(|feature| request["featureCode"] == feature.as_str())
                    || !matches!(request["operation"].as_str(), Some("READ"|"MANIFEST"|"CHUNK")) {
                    return Err("CATALOG_TEST_SCOPE_DENIED".into());
                }
                Ok(json!({"request":request,"decision":self.decision}))
            }
        }
        let (evidence, manifest, chunks) = stage2_bytes();
        let scope: ContentScope = serde_json::from_value(evidence["manifest"]["contentScope"].clone()).unwrap();
        let access_fixture: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/catalog-access-behavior.json")).unwrap();
        let decision = access_fixture["cases"].as_array().unwrap().iter()
            .find(|case| case["expected"]["decision"]["allowed"] == true).unwrap()["expected"]["decision"].clone();
        let gate = CatalogAccess(Some(Arc::new(FixedTestProvider { scope: scope.clone(), decision })));
        assert_eq!(gate.available_scopes().unwrap(), vec![scope.clone()]);
        for operation in ["READ", "MANIFEST", "CHUNK"] { gate.require(&scope, operation).unwrap(); }
        let mut wrong_scope = scope.clone(); wrong_scope.country_code = "VN".into();
        assert_eq!(gate.require(&wrong_scope, "MANIFEST").unwrap_err(), "CATALOG_TEST_SCOPE_DENIED");
        wrong_scope = scope.clone(); wrong_scope.feature_codes.push("TOU_PERIOD".into());
        assert_eq!(gate.require(&wrong_scope, "CHUNK").unwrap_err(), "CATALOG_TEST_SCOPE_DENIED");
        assert_eq!(gate.require(&scope, "MAINTAIN").unwrap_err(), "CATALOG_TEST_SCOPE_DENIED");
        assert!(CatalogAccess::default().require(&scope, "READ").is_err());

        // Created before database handles, so unwinding closes SQLite before directory cleanup.
        let directory = ScopedTestDirectory::new();
        let path = directory.0.join("catalog.sqlite3");
        let mut db = crate::working_draft::open_database(&path).unwrap();
        let scratch = crate::working_draft::save_unassigned(&mut db, None, &crate::working_draft::DraftContentV1 {
            schema_version: 1, objective_text: "SYNTHETIC keep exact draft".into(), project_name: "loopback fixture".into(),
        }).unwrap();
        let (origin, worker) = serve_stage2(&evidence, &manifest, &chunks, ResponseMode::Exact);
        let downloaded = tauri::async_runtime::block_on(fetch_package_with_client(&origin, None, &reqwest::Client::new(),Some(&scope),false,None)).unwrap().unwrap();
        assert_eq!(worker.join().len(), 6);
        assert_eq!(downloaded.manifest, manifest);
        assert_eq!(downloaded.chunks, chunks);
        let installed = verify_and_install_package(&mut db, &downloaded.manifest, &downloaded.chunks).unwrap();
        assert_eq!(installed.package_id, evidence["manifest"]["packageId"].as_str().unwrap());
        assert!(scope.matches(installed.content_scope.as_ref().unwrap()));

        for (mode, expected) in [(ResponseMode::WrongScope, "CATALOG_CONTENT_SCOPE_MISMATCH"),
            (ResponseMode::TamperedChunk, "CATALOG_RESPONSE_SHA_MISMATCH")] {
            let (origin, worker) = serve_stage2(&evidence, &manifest, &chunks, mode);
            // Force download rather than the same-revision shortcut to exercise the bad response.
            let error = tauri::async_runtime::block_on(fetch_package_with_client(&origin, None, &reqwest::Client::new(),Some(&scope),false,None)).err().unwrap();
            assert_eq!(worker.join().len(), if matches!(mode, ResponseMode::WrongScope) { 2 } else { 5 });
            assert_eq!(error, expected);
            assert_eq!(active_identity(&db).unwrap().unwrap().package_id, installed.package_id);
        }
        let mut corrupt = chunks.clone();
        corrupt.iter_mut().find(|(name, _)| name == "proxy-tariffs.json").unwrap().1[0] = b'[';
        assert_eq!(verify_and_install_package(&mut db, &manifest, &corrupt).unwrap_err(), "CATALOG_CHUNK_CHECKSUM_MISMATCH");
        drop(db);
        let reopened = crate::working_draft::open_database(&path).unwrap();
        assert_eq!(active_identity(&reopened).unwrap().unwrap().package_id, installed.package_id);
        gate.require(&scope, "READ").unwrap();
        for (kind, _) in &chunks {
            let catalog = read_active_catalog(&reopened, kind.strip_suffix(".json").unwrap()).unwrap().unwrap();
            assert_eq!(catalog.package_id, installed.package_id);
        }
        let proxy = read_active_catalog(&reopened, "proxy-tariffs").unwrap().unwrap();
        assert_eq!(proxy.content["records"][0]["data"], evidence["response"]["record"]["data"]);
        assert_eq!(proxy.content["records"][0]["data"]["rates"][0]["energyPrice"], "0.765432109876543219");
        assert_eq!(crate::working_draft::open_active_unassigned(&reopened).unwrap().unwrap(), scratch);
        assert_eq!(reopened.query_row("SELECT count(*) FROM platform_catalog_package", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        drop(reopened);
        let owned_path = directory.0.clone();
        drop(directory);
        assert!(!owned_path.exists());
    }

    #[test]
    fn catalog_package_stage2_temp_guard_cleans_only_owned_directory_on_unwind() {
        let sentinel = ScopedTestDirectory::new();
        let sentinel_file = sentinel.0.join("keep.txt");
        std::fs::write(&sentinel_file, b"other test evidence").unwrap();
        let owned = ScopedTestDirectory::new();
        let owned_path = owned.0.clone();
        let result = std::panic::catch_unwind(move || {
            let owned = owned;
            let _db = crate::working_draft::open_database(&owned.0.join("catalog.sqlite3")).unwrap();
            panic!("intentional unwind to check test-owned resource cleanup");
        });
        assert!(result.is_err());
        assert!(!owned_path.exists());
        assert_eq!(std::fs::read(&sentinel_file).unwrap(), b"other test evidence");
    }

}

#[cfg(test)]
pub(crate) mod business_projection_tests {
 use super::*;
 #[test]
 fn stored_record_moves_parsed_payload_and_preserves_canonical_bytes(){
  for business in [false,true] {
   let release=json!({"status":"PUBLISHED","version":0,"validTo":null});
   let data=json!({"displayName":"省级 😀\n资料","exact":"0.12345678901234567890","zero":0,"null":null,"nested":[{"label":"owned nested allocation","array":[0,1,null]}]});
   let mut expected=json!({"release":release,"data":data});if business{expected["projection"]=json!("business-1");}
   let label=data["nested"][0]["label"].as_str().unwrap().as_ptr();
   let array=data["nested"].as_array().unwrap().as_ptr();
   let actual=stored_catalog_record(release,data,business);
   assert_eq!(canonical_bytes(&actual).unwrap(),canonical_bytes(&expected).unwrap());
   assert_eq!(actual["data"]["nested"][0]["label"].as_str().unwrap().as_ptr(),label,"parsed strings must move, not reserialize/allocate");
   assert_eq!(actual["data"]["nested"].as_array().unwrap().as_ptr(),array,"parsed arrays must move, not clone");
  }
 }
 fn example()->(Vec<u8>,Vec<(String,Vec<u8>)>){
  let value:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  (canonical_bytes(&value["manifest"]).unwrap(),value["chunks"].as_object().unwrap().iter().map(|(k,v)|(k.clone(),canonical_bytes(v).unwrap())).collect())
 }
 #[test]
 fn business_package_roundtrip_repeat_install_and_failed_install_preserve_active(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,chunks)=example();let identity=verify_and_install_package(&mut db,&m,&chunks).unwrap();
  assert_eq!(identity.projection.as_deref(),Some("business-1"));
  let before: i64=db.query_row("SELECT count(*) FROM platform_catalog_record",[],|r|r.get(0)).unwrap();
  verify_and_install_package(&mut db,&m,&chunks).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_record",[],|r|r.get::<_,i64>(0)).unwrap(),before);
  for(name,bytes) in &chunks {
   let expected:Value=serde_json::from_slice(bytes).unwrap();
   let actual=read_active_catalog(&db,name.trim_end_matches(".json")).unwrap().unwrap().content;
   assert_eq!(actual,expected);
  }
  let mut bad=chunks.clone();bad[0].1.push(b' ');assert!(verify_and_install_package(&mut db,&m,&bad).is_err());
  assert_eq!(active_identity(&db).unwrap().unwrap().package_id,identity.package_id);
 }
 fn repack(mut value:Value)->(Vec<u8>,Vec<(String,Vec<u8>)>){
  let chunks:Vec<_>=value["chunks"].as_object().unwrap().iter().map(|(k,v)|(k.clone(),canonical_bytes(v).unwrap())).collect();
  for entry in value["manifest"]["chunks"].as_array_mut().unwrap(){
   let(_,bytes)=chunks.iter().find(|(k,_)|k==entry["chunkId"].as_str().unwrap()).unwrap();
   entry["sha256"]=json!(digest(bytes));entry["byteLength"]=json!(bytes.len());
   let c:Value=serde_json::from_slice(bytes).unwrap();entry["recordCount"]=json!(c["records"].as_array().unwrap().len());
  }
  let m=&mut value["manifest"];let mut identity=json!({});
  for key in ["projection","contractVersion","formalRevision","scopeType","coverage","chunks","contentScope"]{if let Some(v)=m.get(key){identity[key]=v.clone();}}
  m["packageId"]=json!(digest(&canonical_bytes(&identity).unwrap()));
  (canonical_bytes(m).unwrap(),chunks)
 }

 pub(crate) fn delta_fixture()->(Vec<u8>,Vec<(String,Vec<u8>)>,Value,Vec<u8>,Vec<(String,Vec<u8>)>){
  delta_fixture_for_scope(None)
 }
 pub(crate) fn delta_fixture_for_scope(scope:Option<&ContentScope>)->(Vec<u8>,Vec<(String,Vec<u8>)>,Value,Vec<u8>,Vec<(String,Vec<u8>)>){
  let mut source:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  if let Some(scope)=scope { source["manifest"]["contentScope"]=json!(scope); }
  let(old_manifest,old)=repack(source.clone());let mut newer=source.clone();
  let revision=newer["manifest"]["formalRevision"].as_i64().unwrap()+1;
  newer["manifest"]["formalRevision"]=json!(revision);
  for chunk in newer["chunks"].as_object_mut().unwrap().values_mut(){chunk["formalRevision"]=json!(revision);}
  newer["chunks"]["geo-grid.json"]["records"][0]["data"]["displayName"]=json!("省级 😀\n资料");
  let(target_manifest,target)=repack(newer.clone());
  let manifest:Value=serde_json::from_slice(&target_manifest).unwrap();
  let mut parts=vec![];
  for entry in manifest["chunks"].as_array().unwrap(){
   let name=entry["chunkId"].as_str().unwrap();let previous=&source["chunks"][name];let content=&newer["chunks"][name];
   let mut fields=json!({});
   for(key,value) in content.as_object().unwrap(){if key!="records"{
    fields[key]=if previous.get(key)==Some(value){json!({"reuse":digest(&canonical_bytes(value).unwrap())})}else{json!({"value":value})};
   }}
   let changed:Vec<_>=content["records"].as_array().unwrap().iter().filter(|row|!previous["records"].as_array().unwrap().contains(row)).cloned().collect();
   let order:Vec<_>=content["records"].as_array().unwrap().iter().map(|r|r["release"]["releaseId"].clone()).collect();
   parts.push(json!({"chunkId":name,"recordOrder":order,"records":changed,"removedReleaseIds":[],"fields":fields}));
  }
  (old_manifest,old,json!({"manifest":manifest,"chunks":parts,"targets":[]}),target_manifest,target)
 }
 #[test]
 fn catalog_delta_reconstructs_exact_four_chunks_and_original_installer_reopens(){
  let(m,c,delta,want_m,want_c)=delta_fixture();
  let inventory=platform_inventory(&m,&c).expect("platform digest inventory");
  assert_eq!(inventory.as_object().unwrap().len(),4);
  assert_eq!(inventory["geo-grid.json"]["records"].as_object().unwrap().len(),4);
  assert!(inventory["geo-grid.json"].get("projectRecords").is_none());
  let package=reconstruct_catalog_delta(&m,&c,&delta,delta["manifest"]["packageId"].as_str().unwrap()).expect("delta reconstruct");
  assert_eq!(package.manifest,want_m);
  for(name,bytes) in &want_c{assert_eq!(&package.chunks.iter().find(|(key,_)|key==name).unwrap().1,bytes);}
  let path=std::env::temp_dir().join(format!("yhc-delta-{}.sqlite3",uuid::Uuid::new_v4()));assert!(!path.exists());
  {
   let mut db=crate::working_draft::open_database(&path).unwrap();verify_and_install_package(&mut db,&m,&c).unwrap();
   verify_and_install_package(&mut db,&package.manifest,&package.chunks).unwrap();
  }
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(active_identity(&db).unwrap().unwrap().package_id,package.package_id);
  assert_eq!(read_active_catalog(&db,"geo-grid").unwrap().unwrap().content["records"][0]["data"]["displayName"],"省级 😀\n资料");
  drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]
 fn catalog_delta_rejects_missing_reuse_duplicate_records_foreign_scope_and_last_chunk_corruption(){
  let(m,c,delta,_,_)=delta_fixture();let expected=delta["manifest"]["packageId"].as_str().unwrap();
  assert!(reconstruct_catalog_delta(&m,&c,&delta,"wrong-target").is_err());
  let mut missing=delta.clone();missing["chunks"][0]["fields"]["contractVersion"]=json!({"reuse":"0000000000000000000000000000000000000000000000000000000000000000"});
  assert!(reconstruct_catalog_delta(&m,&c,&missing,expected).is_err());
  let mut duplicate=delta.clone();let first=duplicate["chunks"][0]["records"][0].clone();duplicate["chunks"][0]["records"].as_array_mut().unwrap().push(first);
  assert!(reconstruct_catalog_delta(&m,&c,&duplicate,expected).is_err());
  let mut corrupt=delta.clone();corrupt["chunks"][3]["fields"]["formalRevision"]=json!({"value":1});
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let old=verify_and_install_package(&mut db,&m,&c).unwrap();
  assert!(reconstruct_catalog_delta(&m,&c,&corrupt,expected).is_err());
  assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old.package_id);
  let mut foreign=delta.clone();foreign["manifest"]["contentScope"]["countryCode"]=json!("VN");
  assert!(reconstruct_catalog_delta(&m,&c,&foreign,expected).is_err());
 }
 #[test]
 fn catalog_delta_matches_python_canonical_reference_for_unicode_and_exact_numbers(){
  let source=json!({"z":{"é":"斜/线"},"a":[null,true,false,0,-12,"0.030100","省😀\n\u{000b}",9223372036854775807_i64]});
  let reference="{\"a\":[null,true,false,0,-12,\"0.030100\",\"省😀\\n\\u000b\",9223372036854775807],\"z\":{\"é\":\"斜/线\"}}\n";
  assert_eq!(delta_bytes(&source).unwrap(),reference.as_bytes());
  assert!(delta_bytes(&json!({"price":0.0301})).is_err());
 }
 #[test]
 fn catalog_delta_atomic_installer_failure_keeps_old_catalog(){
  let(m,c,delta,_,_)=delta_fixture();
  let package=reconstruct_catalog_delta(&m,&c,&delta,delta["manifest"]["packageId"].as_str().unwrap()).unwrap();
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let old=verify_and_install_package(&mut db,&m,&c).unwrap();
  let before:i64=db.query_row("SELECT count(*) FROM platform_catalog_record",[],|r|r.get(0)).unwrap();
  db.execute_batch("CREATE TRIGGER late_delta_failure BEFORE INSERT ON platform_catalog_record WHEN NEW.catalog_type='retail-tou-tariffs' BEGIN SELECT RAISE(ABORT,'LATE_DELTA_INSTALL_FAILURE'); END;").unwrap();
  assert!(verify_and_install_package(&mut db,&package.manifest,&package.chunks).is_err());
  assert!(db.is_autocommit());
  assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old.package_id);
  assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_record",[],|r|r.get::<_,i64>(0)).unwrap(),before);
 }
 #[test]
 fn catalog_update_heads_are_persisted_once_and_check_does_not_reread_catalog_records(){
  let(m,c)=example();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let manifest:Value=serde_json::from_slice(&m).unwrap();let scope:ContentScope=serde_json::from_value(manifest["contentScope"].clone()).unwrap();
  assert_eq!(installed_update_heads(&db,&scope).unwrap(),json!({}));
  verify_and_install_package(&mut db,&m,&c).unwrap();
  let heads=installed_update_heads(&db,&scope).unwrap();assert_eq!(heads.as_object().unwrap().len(),4);
  assert!(heads.as_object().unwrap().values().all(|v|v.as_str().unwrap().len()==64));
  db.execute("UPDATE platform_catalog_record SET data_json='{}'",[]).unwrap();
  assert_eq!(installed_update_heads(&db,&scope).unwrap(),heads);
  let mut other=scope;other.country_code="VN".into();assert_eq!(installed_update_heads(&db,&other).unwrap(),json!({}));
  other.country_code="CN".into();other.feature_codes.push("TOU_PERIOD".into());
  assert_eq!(installed_update_heads(&db,&other).unwrap(),json!({}),"different granted feature sets must not match");
 }
 #[test]
 fn catalog_update_four_category_installer_does_not_clear_independent_badges(){
  let(m,c)=example();let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let manifest:Value=serde_json::from_slice(&m).unwrap();let scope:ContentScope=serde_json::from_value(manifest["contentScope"].clone()).unwrap();
  let context=crate::catalog_update::UpdateContext{environment:"local".into(),origin:"http://127.0.0.1:18205".into(),subject_id:"00000000-0000-4000-8000-000000000001".into(),scope};
  let result=crate::catalog_update::CheckResult{settings:crate::catalog_update::UpdateSettings{revision:1,startup_delay_minutes:10,check_mode:"EVERY_STARTUP".into(),interval_days:None},changed_categories:vec!["TOU_PERIOD".into(),"LOAD_POLICY".into(),"REALTIME_TARIFF".into(),"WEATHER_RESOURCE".into()]};
  crate::catalog_update::commit_successful_check(&mut db,&context,1,1,&result,100).unwrap();
  verify_and_install_update(&mut db,&m,&c,&context.key().unwrap()).unwrap();
  assert_eq!(crate::catalog_update::read_update_state(&db,&context).unwrap().changed_categories,["LOAD_POLICY","REALTIME_TARIFF","WEATHER_RESOURCE"]);
 }
 #[test]
 fn business_and_legacy_same_revision_coexist_without_weakening_conflict_or_downgrade(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let source:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  let mut legacy=source.clone();legacy["manifest"].as_object_mut().unwrap().remove("projection");
  for c in legacy["chunks"].as_object_mut().unwrap().values_mut(){c.as_object_mut().unwrap().remove("projection");c.as_object_mut().unwrap().remove("selectionExclusions");c["records"]=json!([]);}
  let(lm,lc)=repack(legacy);let old=verify_and_install_package(&mut db,&lm,&lc).unwrap();
  let(m,c)=repack(source.clone());let installed=verify_and_install_package(&mut db,&m,&c).unwrap();
  assert_ne!(old.package_id,installed.package_id);
  assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),2);
  assert_eq!(db.query_row("SELECT manifest_json FROM platform_catalog_package WHERE package_id=?1",[&old.package_id],|r|r.get::<_,String>(0)).unwrap(),serde_json::to_string(&serde_json::from_slice::<Value>(&lm).unwrap()).unwrap());
  let mut conflict=source.clone();conflict["manifest"]["coverage"]["tariffBillingPeriodMin"]=json!("2023-01");let(cm,cc)=repack(conflict);
  assert_eq!(verify_and_install_package(&mut db,&cm,&cc).unwrap_err(),"CATALOG_SAME_REVISION_DIFFERENT_PACKAGE");
  let mut newer=source;let revision=newer["manifest"]["formalRevision"].as_i64().unwrap()+1;newer["manifest"]["formalRevision"]=json!(revision);
  for chunk in newer["chunks"].as_object_mut().unwrap().values_mut(){chunk["formalRevision"]=json!(revision);}
  let(nm,nc)=repack(newer);verify_and_install_package(&mut db,&nm,&nc).unwrap();
  assert_eq!(verify_and_install_package(&mut db,&m,&c).unwrap_err(),"CATALOG_DOWNGRADE_REFUSED");
  // Explicit legacy activation is a separate projection, retaining business history.
  verify_and_install_package(&mut db,&lm,&lc).unwrap();assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old.package_id);
 }
 #[test]
 fn business_read_detects_sqlite_payload_corruption(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();verify_and_install_package(&mut db,&m,&c).unwrap();
  db.execute("UPDATE platform_catalog_record SET data_origin_json='{}'",[]).unwrap();
  assert_eq!(read_active_catalog(&db,"retail-tou-tariffs").unwrap_err(),"CATALOG_STORED_CHUNK_MISMATCH");
 }

 #[test]
 fn daily_selected_reads_do_not_reconstruct_or_hash_unselected_payloads(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();let identity=verify_and_install_package(&mut db,&m,&c).unwrap();
  // A foreign, unselected release has malformed shape but valid JSON (the
  // table enforces json_valid). Daily reads do
  // not promise detection of unread rows; installation/full verification does.
  db.execute("INSERT INTO platform_catalog_record SELECT package_id,catalog_type,'00000000-0000-4000-8000-000000000399',ordinal+100,object_id,category_code,schema_version,status,valid_from,valid_to,'{}',json_set(data_json,'$.priceAreaObjectId','00000000-0000-4000-8000-000000000099'),source_issues_json,data_origin_json FROM platform_catalog_record WHERE catalog_type='retail-tou-tariffs'",[]).unwrap();
  let q=ReadSelection{package_id:identity.package_id.clone(),formal_revision:identity.formal_revision,price_area_object_ids:vec!["00000000-0000-4000-8000-000000000011".into()],months:vec!["2026-01".into()]};
  let result=read_selected_catalog(&db,"retail-tou-tariffs",&q).unwrap().unwrap();
  assert_eq!(result.content["records"].as_array().unwrap().len(),1);
  assert_eq!(result.content["records"][0]["release"]["releaseId"],"00000000-0000-4000-8000-000000000311");
  assert_eq!(result.kind,"INSTALLED_SELECTION");
  assert!(read_active_catalog(&db,"retail-tou-tariffs").is_err());
 }
 #[test]
 fn daily_selected_rejects_a_replaced_package_before_reading(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();let identity=verify_and_install_package(&mut db,&m,&c).unwrap();
  let q=ReadSelection{package_id:"f".repeat(64),formal_revision:identity.formal_revision,price_area_object_ids:vec![],months:vec!["2026-01".into()]};
  assert_eq!(read_selected_catalog(&db,"proxy-tariffs",&q).unwrap_err(),"CATALOG_ACTIVE_IDENTITY_CHANGED");
 }
 #[test]
 fn daily_selected_filters_months_without_filtering_dimensions(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();let identity=verify_and_install_package(&mut db,&m,&c).unwrap();
  for (i,month,voltage) in [(1,"2026-01","1-10千伏"),(2,"2026-01","35千伏"),(3,"2026-02","1-10千伏")] {
   let data=json!({"priceAreaObjectId":"00000000-0000-4000-8000-000000000011","billingPeriod":month,"voltageLevel":voltage});
   db.execute("INSERT INTO platform_catalog_record(package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES(?1,'proxy-tariffs',?2,?3,?2,'PROXY_TARIFF','3.0.0','PUBLISHED','2026-01-01',NULL,?4,?5)",params![identity.package_id,format!("00000000-0000-4000-8000-{i:012}"),i,json!({"releaseId":format!("00000000-0000-4000-8000-{i:012}"),"categoryCode":"PROXY_TARIFF","schemaVersion":"3.0.0"}).to_string(),data.to_string()]).unwrap();
  }
  let q=ReadSelection{package_id:identity.package_id,formal_revision:identity.formal_revision,price_area_object_ids:vec!["00000000-0000-4000-8000-000000000011".into()],months:vec!["2026-01".into()]};
  let result=read_selected_catalog(&db,"proxy-tariffs",&q).unwrap().unwrap();
  let rows=result.content["records"].as_array().unwrap();assert_eq!(rows.len(),2);assert_eq!(rows[0]["data"]["voltageLevel"],"1-10千伏");assert_eq!(rows[1]["data"]["voltageLevel"],"35千伏");
 }
 #[test]
 fn daily_selected_preserves_shared_tou_versions_and_residential_history(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();let identity=verify_and_install_package(&mut db,&m,&c).unwrap();
  let target="00000000-0000-4000-8000-000000000011";let source="00000000-0000-4000-8000-000000000099";
  let mapping=json!({"targetPriceAreaObjectId":target,"sourcePriceAreaObjectId":source});
  db.execute("INSERT INTO platform_catalog_relation(package_id,catalog_type,relation_type,ordinal,payload_json) VALUES(?1,'tou-plans','sourceMappings',0,?2)",params![identity.package_id,mapping.to_string()]).unwrap();
  for (i,month,status) in [(1,"2022-01","PUBLISHED"),(2,"2024-02","INACTIVE")] {
   db.execute("INSERT INTO platform_catalog_record(package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES(?1,'tou-plans',?2,?3,?2,'TOU_PLAN','3.0.0',?4,'2020-01-01',NULL,?5,?6)",params![identity.package_id,format!("00000000-0000-4000-8000-{i:012}"),i,status,json!({"businessMonth":month,"status":status}).to_string(),json!({"priceAreaObjectId":source}).to_string()]).unwrap();
  }
  let q=ReadSelection{package_id:identity.package_id,formal_revision:identity.formal_revision,price_area_object_ids:vec![target.into()],months:vec!["2026-01".into()]};
  let tou=read_selected_catalog(&db,"tou-plans",&q).unwrap().unwrap();
  assert_eq!(tou.content["records"].as_array().unwrap().len(),2);assert_eq!(tou.content["sourceMappings"],json!([mapping]));
  let retail=read_selected_catalog(&db,"retail-tou-tariffs",&q).unwrap().unwrap();
  assert_eq!(retail.content["records"].as_array().unwrap().len(),1);
  assert_eq!(retail.content["records"][0]["release"]["schemaVersion"],"2.0.0");
 }
 #[test]
 fn daily_selected_rejects_scope_and_invalid_conditions(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();let identity=verify_and_install_package(&mut db,&m,&c).unwrap();
  let mut q=ReadSelection{package_id:identity.package_id,formal_revision:identity.formal_revision,price_area_object_ids:vec![],months:vec!["2026-01".into()]};
  let scope=ContentScope{country_code:"VN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["GEO_GRID".into()]};
  assert_eq!(read_selected_catalog_in_scope(&db,"proxy-tariffs",&q,Some(&scope)).unwrap_err(),"CATALOG_CONTENT_SCOPE_MISMATCH");
  for month in ["2026-13","202é-1","2026-0","0000-99"]{
   q.months=vec![month.into()];assert_eq!(read_selected_catalog(&db,"proxy-tariffs",&q).unwrap_err(),"CATALOG_SELECTION_INVALID");
  }
 }
 #[test]
 #[ignore = "Explicit read-only actual-scale evidence; never opens a migrated database"]
 fn daily_selected_actual_scale_readonly(){
  let path=std::env::var("U40_READONLY_DB").expect("explicit read-only test path");
  let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
  let (package_id,revision):(String,i64)=db.query_row("SELECT p.package_id,p.formal_revision FROM platform_catalog_active a JOIN platform_catalog_package p ON p.package_id=a.package_id WHERE a.slot=1",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
  assert_eq!(package_id,"2a36864353f18ff23f0d5dae207604ff597d9f2232b994ccbb00a1b03a4e1600");
  let all=ReadSelection{package_id:package_id.clone(),formal_revision:revision,price_area_object_ids:vec![],months:vec![]};
  let start=std::time::Instant::now();let geo=read_selected_catalog(&db,"geo-grid",&all).unwrap().unwrap();
  println!("U40_GEO {}",json!({"readAndAssemblyMs":start.elapsed().as_secs_f64()*1000.0,"bytes":serde_json::to_vec(&geo).unwrap().len(),"records":geo.content["records"].as_array().unwrap().len()}));
  // One explicit full comparison consumer; this is not the daily runtime path.
  let baseline:Vec<_>=["tou-plans","proxy-tariffs","retail-tou-tariffs"].into_iter().map(|kind|(kind,read_active_catalog(&db,kind).unwrap().unwrap())).collect();
  for province in ["安徽省","河北省","江西省"]{
   let records=geo.content["records"].as_array().unwrap();
   let region=records.iter().find(|r|r["release"]["categoryCode"]=="ADMIN_REGION"&&r["data"]["displayName"]==province).unwrap()["release"]["objectId"].as_str().unwrap();
   let areas:Vec<String>=records.iter().filter(|r|r["release"]["categoryCode"]=="REGION_PRICE_AREA_BINDING"&&r["data"]["regionObjectId"]==region).map(|r|r["data"]["priceAreaObjectId"].as_str().unwrap().to_owned()).collect();
   assert!(!areas.is_empty());
   for months in [vec!["2026-01".to_owned()],(1..=12).map(|m|format!("2026-{m:02}")).collect()]{
    let q=ReadSelection{package_id:package_id.clone(),formal_revision:revision,price_area_object_ids:areas.clone(),months};
    for (kind,full) in &baseline{
     let start=std::time::Instant::now();let result=read_selected_catalog(&db,kind,&q).unwrap().unwrap();let read_ms=start.elapsed().as_secs_f64()*1000.0;
     let mapped:Vec<_>=full.content["sourceMappings"].as_array().into_iter().flatten().filter(|m|areas.iter().any(|a|m["targetPriceAreaObjectId"]==*a)).collect();
     let expected:Vec<_>=full.content["records"].as_array().unwrap().iter().filter(|r|{
      let area=&r["data"]["priceAreaObjectId"];
      (areas.iter().any(|a|area==a)||*kind=="tou-plans"&&mapped.iter().any(|m|m["sourcePriceAreaObjectId"]==*area))
      &&(*kind=="tou-plans"||q.months.iter().any(|m|r["data"]["billingPeriod"]==*m)||*kind=="retail-tou-tariffs"&&r["release"]["schemaVersion"]=="2.0.0")
     }).collect();
     assert_eq!(result.content["records"],serde_json::to_value(&expected).unwrap());
     let serialize=std::time::Instant::now();let bytes=serde_json::to_vec(&result).unwrap();
     println!("U40_RANGE {}",json!({"province":province,"category":kind,"months":q.months.len(),"readAndAssemblyMs":read_ms,"serializeMs":serialize.elapsed().as_secs_f64()*1000.0,"bytes":bytes.len(),"records":expected.len(),"resultParity":true}));
    }
   }
  }
 }

 #[test]
 fn business_read_still_rejects_each_record_field_and_byte_length_tamper(){
  for sql in [
   "UPDATE platform_catalog_record SET release_json='{}'",
   "UPDATE platform_catalog_record SET data_json='{\"tamper\":0}'",
   "UPDATE platform_catalog_record SET source_issues_json='[{\"code\":\"tamper\"}]'",
   "UPDATE platform_catalog_record SET data_origin_json='{}'",
  ] {
   let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   let(m,c)=example();verify_and_install_package(&mut db,&m,&c).unwrap();
   db.execute(sql,[]).unwrap();
   assert_eq!(read_active_catalog(&db,"geo-grid").unwrap_err(),"CATALOG_STORED_CHUNK_MISMATCH", "{sql}");
  }
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let(m,c)=example();verify_and_install_package(&mut db,&m,&c).unwrap();
  let mut manifest:Value=serde_json::from_slice(&m).unwrap();
  let entry=manifest["chunks"].as_array_mut().unwrap().iter_mut().find(|r|r["catalogType"]=="geo-grid").unwrap();
  entry["byteLength"]=json!(entry["byteLength"].as_u64().unwrap()+1);
  db.execute("UPDATE platform_catalog_package SET manifest_json=?1",[manifest.to_string()]).unwrap();
  assert_eq!(read_active_catalog(&db,"geo-grid").unwrap_err(),"CATALOG_STORED_CHUNK_MISMATCH");
 }

 #[test]
 fn business_optional_timezone_absent_and_empty_reconstruct_exactly(){
  for empty in [false,true]{
   let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   let mut source:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
   let geo=&mut source["chunks"]["geo-grid.json"];
   if empty{geo["countryTimeZones"]=json!([]);}else{geo.as_object_mut().unwrap().remove("countryTimeZones");}
   let expected=geo.clone();let(m,c)=repack(source);verify_and_install_package(&mut db,&m,&c).unwrap();
   assert_eq!(read_active_catalog(&db,"geo-grid").unwrap().unwrap().content,expected);
  }
 }
 #[test]
 fn business_scope_migration_preserves_cached_package_and_saved_project(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  db.execute_batch(include_str!("../../../../database/sqlite/migrations/000011_residential_group_geo_scope.down.sql")).unwrap();
  let(m,c)=example();let old=verify_and_install_package(&mut db,&m,&c).unwrap();
  let saved=crate::working_draft::save_unassigned(&mut db,None,&crate::working_draft::DraftContentV1{schema_version:1,objective_text:"SYNTHETIC keep exact".into(),project_name:"scope migration".into()}).unwrap();
  let before=read_active_catalog(&db,"geo-grid").unwrap().unwrap().content;
  crate::working_draft::apply_migrations(&mut db).unwrap();
  assert_eq!(read_active_catalog(&db,"geo-grid").unwrap().unwrap().content,before);
  assert_eq!(active_identity(&db).unwrap().unwrap().package_id,old.package_id);
  assert_eq!(crate::working_draft::open_active_unassigned(&db).unwrap().unwrap(),saved);
 }
 #[test]
 fn business_residential_group_relation_absent_empty_and_populated_roundtrip(){
  for relationship in [None,Some(json!([])),Some(json!([{"countryCode":"CN","objectId":"00000000-0000-4000-8000-000000000001","regionObjectIds":["00000000-0000-4000-8000-000000000002"],"excludedRegionObjectIds":[],"qualification":"explicit source scope"}]))] {
   let mut source:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
   if let Some(value)=relationship {source["chunks"]["geo-grid.json"]["residentialGroupBindings"]=value;}
   let expected=source["chunks"]["geo-grid.json"].clone();let(m,c)=repack(source);
   let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   verify_and_install_package(&mut db,&m,&c).unwrap();
   assert_eq!(read_active_catalog(&db,"geo-grid").unwrap().unwrap().content,expected);
  }
 }
 #[test]
 fn business_project_save_rename_and_reopen_keep_full_record_and_hash(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let value:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  let record=&value["chunks"]["retail-tou-tariffs.json"]["records"][0];let r=&record["release"];let d=&record["data"];
  let selection=json!({"source":"PLATFORM","packageId":value["manifest"]["packageId"],"objectId":r["objectId"],"releaseId":r["releaseId"],"categoryCode":r["categoryCode"],"schemaVersion":r["schemaVersion"],"scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"contentHash":digest(&serde_json::to_vec(d).unwrap()),"data":d,
   "business":{"projection":"business-1","formalRevision":value["manifest"]["formalRevision"],"record":record},
   "residential":{"record":record,"formalRevision":value["manifest"]["formalRevision"],"voltageKv":"0.22"},
   "selectionContext":{"countryCode":"CN","month":d["effectiveFromMonth"],"sourcePriceAreaObjectId":d["priceAreaObjectId"],"targetPriceAreaObjectId":d["priceAreaObjectId"]}});
  let mut draft=json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"before","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":selection});
  // The monthly reference anchor is required when the contract carries reference segments.
  if d.get("priceAreaReferences").is_some(){draft["retailSelection"]["residential"]["priceAreaReference"]=d["priceAreaReferences"][0].clone();}
  let saved=crate::working_draft::save_unassigned_content(&mut db,None,&serde_json::from_value(draft.clone()).unwrap()).unwrap();
  draft["projectName"]=json!("renamed");crate::working_draft::save_unassigned_content(&mut db,Some(saved.revision),&serde_json::from_value(draft.clone()).unwrap()).unwrap();
  assert_eq!(serde_json::to_value(crate::working_draft::open_active_unassigned_content(&db).unwrap().unwrap().content).unwrap(),draft);
 }

 #[test]
 fn business_install_sql_failure_rolls_back_all_imported_rows(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  db.execute_batch("CREATE TRIGGER reject_test_activation BEFORE INSERT ON platform_catalog_active BEGIN SELECT RAISE(ABORT,'test activation failure'); END;").unwrap();
  let(m,c)=example();assert!(verify_and_install_package(&mut db,&m,&c).is_err());
  for table in ["platform_catalog_package","platform_catalog_record","platform_catalog_relation","platform_catalog_active"]{
   assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);
  }
  db.execute_batch("DROP TRIGGER reject_test_activation;").unwrap();verify_and_install_package(&mut db,&m,&c).unwrap();
 }

 #[test]
 fn business_engineering_fields_are_rejected_even_with_recomputed_package_hash(){
  let mut source:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  source["chunks"]["retail-tou-tariffs.json"]["records"][0]["release"]["sourceRefs"][0]["locator"]=json!("private-engineering-source");
  let(m,c)=repack(source);assert_eq!(checked_package(&m,&c).unwrap_err(),"CATALOG_CHUNK_CONTRACT_INVALID");
 }

}
