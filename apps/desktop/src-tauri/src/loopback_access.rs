//! Approved seven-day direct-Bearer consumer. Optional OS-vault login storage is
//! not an identity issuer or permission cache; every connection still authenticates.
use crate::{catalog_access::{CatalogAccessProvider,ContentScope},catalog_package};
use serde::Serialize;
use serde_json::{json,Value};
use crate::product_account::ReadTrace;
use std::sync::{Mutex,atomic::{AtomicU64,Ordering}};
use std::time::Duration;

const FEATURES:[&str;4]=["GEO_GRID","PROXY_TARIFF","RETAIL_TOU_TARIFF","TOU_PERIOD"];
const LOCAL_PRODUCT_CREDENTIAL:&str="local-wechat-desktop-session";
const RT8_OLD:&str="922fb3fb67f35956395990d67c384de37763558a8077050092ad4e7949f4f74f";
const RT8_OLD_STORED_SHA:&str="41415d64debf63c9e0cf45fb6dcb5baa2806fbd9cf70c28417294e06e89db1d1";
const RT8_FOUR:&str="04a0d7f33c10e88a73b6e9ed3b4d1e518e72b5fcba5de16618ae6d2aa519c884";
const RT8_FOUR_SHA:&str="99c3e6263a4f3bcd4d9df72c62eb4de09335541e1e433b7a92e0b5204ff9305b";
const RT8_FOUR_ROOT:&str="C:/example/YHCPowerOS-Rebuild/artifacts/local-backups/dev-v3-country-vn-20261001/projections/business-1/scopes/f2aeed00cccec77af17fbd8039db5a40510d2872c2f8637f2cf55d74bcd75ead/04a0d7f33c10e88a73b6e9ed3b4d1e518e72b5fcba5de16618ae6d2aa519c884";
const RT8_EVIDENCE:&str="C:/example/desktop-region-176362b-20261006/geo-inheritance-20261006/backend/artifacts/verification/spot-price-20261009";
fn rt8_sha(bytes:&[u8])->String{use sha2::{Digest,Sha256};format!("{:x}",Sha256::digest(bytes))}

// This task-local maintenance path is not a catalog API or a second writer.
// The original installer alone validates and writes the new four-category package.
pub(crate) fn maintain_rt8_four_catalog(db:&mut rusqlite::Connection,backup:&rusqlite::Connection,spec:&Value,manifest:&[u8],chunks:&[(String,Vec<u8>)])->Result<catalog_package::PackageIdentity,String>{
 db.execute_batch("PRAGMA locking_mode=EXCLUSIVE;BEGIN EXCLUSIVE;COMMIT;").map_err(|_|"RT8_MAINTENANCE_BUSY")?;
 let old=|connection:&rusqlite::Connection|->Result<(),String>{
  let(id,revision,raw):(String,i64,String)=connection.query_row("SELECT p.package_id,p.formal_revision,p.manifest_json FROM platform_catalog_active a JOIN platform_catalog_package p ON p.package_id=a.package_id WHERE a.slot=1",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|_|"RT8_OLD_IDENTITY_INVALID")?;
  if id!=RT8_OLD||revision!=6506||rt8_sha(raw.as_bytes())!=RT8_OLD_STORED_SHA{return Err("RT8_OLD_IDENTITY_INVALID".into());}Ok(())
 };
 old(db)?;old(backup)?;
 let latest:String=db.query_row("SELECT version FROM schema_migration ORDER BY version DESC LIMIT 1",[],|r|r.get(0)).map_err(|_|"RT8_SCHEMA_INVALID")?;
 if latest!="000019_spot_price_cache"{return Err("RT8_SCHEMA_019_REQUIRED".into());}
 if rt8_sha(manifest)!=RT8_FOUR_SHA{return Err("RT8_FOUR_IDENTITY_INVALID".into());}
 let value:Value=serde_json::from_slice(manifest).map_err(|_|"RT8_FOUR_IDENTITY_INVALID")?;
 if value["packageId"]!=RT8_FOUR||value["projection"]!="business-1"||value["formalRevision"]!=6506
   ||value["contentScope"]!=json!({"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["GEO_GRID","PROXY_TARIFF","RETAIL_TOU_TARIFF","TOU_PERIOD"]}){return Err("RT8_FOUR_IDENTITY_INVALID".into());}
 if rt8_protection(db)?!=rt8_protection(backup)?{return Err("RT8_PROTECTED_VALUE_CHANGED".into());}
 if db.query_row("SELECT count(*) FROM platform_spot_navigation",[],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?!=0{return Err("RT8_NAVIGATION_CHANGED".into());}
 let scope=crate::spot_price::scope_key(&ContentScope{country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["REALTIME_TARIFF".into()]})?;
 let removals:Vec<String>=db.prepare("SELECT node_id FROM platform_spot_removed_node WHERE scope_key=?1 ORDER BY node_id").map_err(|e|e.to_string())?.query_map([&scope],|r|r.get(0)).map_err(|e|e.to_string())?.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
 let mut required:Vec<String>=spec["removeNodeIds"].as_array().ok_or("RT8_FOOTPRINT_INVALID")?.iter().map(|v|v.as_str().map(str::to_owned).ok_or("RT8_FOOTPRINT_INVALID".to_owned())).collect::<Result<_,_>>()?;required.sort();
 if required.len()!=396||removals!=required||db.query_row("SELECT count(*) FROM platform_spot_removed_node",[],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?!=396{return Err("RT8_REMOVAL_SET_CHANGED".into());}
 let rows=spec["keepRows"].as_array().ok_or("RT8_FOOTPRINT_INVALID")?;
 let mut total=0;
 for row in rows {
  let node=row["nodeId"].as_str().ok_or("RT8_FOOTPRINT_INVALID")?;let month=row["billingPeriod"].as_str().ok_or("RT8_FOOTPRINT_INVALID")?;
  let(raw,package):(String,Option<String>)=db.query_row("SELECT record_json,package_id FROM platform_spot_month WHERE scope_key=?1 AND node_id=?2 AND business_month=?3",rusqlite::params![scope,node,month],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"RT8_KEEP_SET_CHANGED")?;
  let previous:String=backup.query_row("SELECT record_json FROM platform_spot_month WHERE package_id=?1 AND node_id=?2 AND business_month=?3",rusqlite::params![RT8_OLD,node,month],|r|r.get(0)).map_err(|_|"RT8_KEEP_SET_CHANGED")?;
  let record:Value=serde_json::from_str(&raw).map_err(|_|"RT8_KEEP_SET_CHANGED")?;
  if package.is_some()||raw!=previous||record["release"]["releaseId"]!=row["releaseId"]||record["data"]["sourceKind"]!="CLEANED_REFERENCE"
    ||record["data"]["inputSha256"]!=row["inputSha256"]||record["data"]["summary"]!=row["summary"]||record["data"]["countryCode"]!="CN"
    ||record["data"]["nodeId"]!=row["nodeId"]||record["data"]["billingPeriod"]!=row["billingPeriod"]||record["data"]["regionObjectId"]!=row["regionObjectId"]
    ||record["data"]["sourceSha256"]!=row["sourceSha256"]||record["release"]["status"]!="PUBLISHED"||record["release"]["scopeType"]!="GLOBAL"||!record["release"]["ownerOemId"].is_null(){return Err("RT8_KEEP_VALUE_CHANGED".into());}
  let current_query="SELECT node_id,business_month,timestamp,payload_json FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3 ORDER BY timestamp";
  let previous_query="SELECT node_id,business_month,timestamp,payload_json FROM platform_spot_hour WHERE package_id=?1 AND node_id=?2 AND business_month=?3 ORDER BY timestamp";
  if rt8_hash_rows(db,current_query,&[&scope,&node,&month])?!=rt8_hash_rows(backup,previous_query,&[&RT8_OLD,&node,&month])?{return Err("RT8_KEEP_HOURS_CHANGED".into());}
  let hours:i64=db.query_row("SELECT count(*) FROM platform_spot_hour WHERE scope_key=?1 AND node_id=?2 AND business_month=?3 AND package_id IS NULL",rusqlite::params![scope,node,month],|r|r.get(0)).map_err(|e|e.to_string())?;
  if Some(hours)!=row["hourCount"].as_i64(){return Err("RT8_KEEP_HOURS_CHANGED".into());}total+=hours;
 }
 if rows.len()!=70||total!=51120||db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?!=70
  ||db.query_row("SELECT count(*) FROM platform_spot_hour",[],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?!=51120{return Err("RT8_KEEP_SET_CHANGED".into());}
 if db.query_row("SELECT count(*) FROM pragma_foreign_key_check",[],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?!=0{return Err("RT8_FOREIGN_KEY_FAILED".into());}
 catalog_package::verify_and_install_package(db,manifest,chunks)
}
fn rt8_hash_rows(db:&rusqlite::Connection,sql:&str,parameters:&[&dyn rusqlite::ToSql])->Result<String,String>{
 use sha2::{Digest,Sha256};use rusqlite::types::ValueRef;
 let mut statement=db.prepare(sql).map_err(|e|e.to_string())?;let columns=statement.column_count();let mut cursor=statement.query(parameters).map_err(|e|e.to_string())?;let mut digest=Sha256::new();
 while let Some(row)=cursor.next().map_err(|e|e.to_string())?{
  let values:Vec<Value>=(0..columns).map(|index|Ok(match row.get_ref(index).map_err(|e|e.to_string())?{
   ValueRef::Null=>Value::Null,ValueRef::Integer(v)=>json!(v),ValueRef::Real(v)=>json!(v),ValueRef::Text(v)=>json!(std::str::from_utf8(v).map_err(|e|e.to_string())?),
   ValueRef::Blob(v)=>json!(v.iter().map(|b|format!("{b:02x}")).collect::<String>())
  })).collect::<Result<_,String>>()?;digest.update(serde_json::to_vec(&values).map_err(|e|e.to_string())?);digest.update(b"\n");
 }
 Ok(format!("{:x}",digest.finalize()))
}
fn rt8_protection(db:&rusqlite::Connection)->Result<std::collections::BTreeMap<String,String>,String>{
 let tables:Vec<String>=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'platform_spot_%' AND name<>'schema_migration' ORDER BY name").map_err(|e|e.to_string())?.query_map([],|r|r.get(0)).map_err(|e|e.to_string())?.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
 tables.into_iter().map(|name|{let sql=format!("SELECT * FROM \"{}\"{} ORDER BY rowid",name.replace('"',"\"\""),if name=="platform_catalog_record"{" WHERE category_code<>'REALTIME_TARIFF'"}else{""});Ok((name,rt8_hash_rows(db,&sql,&[])?))}).collect()
}
#[cfg(test)]
pub(crate) fn rt8_fixture_keep_hash(db:&rusqlite::Connection)->(String,String){
 (rt8_hash_rows(db,"SELECT node_id,business_month,record_json FROM platform_spot_month ORDER BY node_id,business_month",&[]).unwrap(),rt8_hash_rows(db,"SELECT node_id,business_month,timestamp,payload_json FROM platform_spot_hour ORDER BY node_id,business_month,timestamp",&[]).unwrap())
}
pub use crate::acceptance_profile_identity::Profile;
impl Profile {
 pub fn compiled()->Result<Self,String>{
  if cfg!(feature="product-https") {
   if crate::site::edition() {
    let site = crate::site::current().ok_or("SITE_FILES_INVALID")?;
    return Ok(Self {environment:site.environment, origin:site.origin, identifier:site.identifier, client:"desktop-product", credential:"wechat-product-session"});
   }
   let environment = option_env!("YHC_PRODUCT_ENVIRONMENT").ok_or("PRODUCT_ENVIRONMENT_REQUIRED")?;
   let (origin, identifier) = match environment {
    _ if option_env!("YHC_DESKTOP_TRIAL_ORIGIN").is_some() =>
     (option_env!("YHC_DESKTOP_TRIAL_ORIGIN").unwrap_or_default(), option_env!("YHC_DESKTOP_TRIAL_IDENTIFIER").unwrap_or_default()),
    "staging" => ("https://staging.example.com", "com.yhcpoweros.product.staging"),
    "production" => ("https://yhcpower.com", "com.yhcpoweros.product.production"),
    _ => return Err("PRODUCT_ENVIRONMENT_INVALID".into()),
   };
   return Ok(Self {environment, origin, identifier, client:"desktop-product", credential:"wechat-product-session"});
  }
  if !cfg!(feature="loopback-acceptance"){return Err("LOOPBACK_DISABLED".into());}
  Self::named(option_env!("YHC_LOOPBACK_ENVIRONMENT").ok_or("LOOPBACK_PROFILE_REQUIRED")?)
 }
 pub(crate) fn is_product_https(self)->bool{self.client=="desktop-product"}
 pub(crate) fn wechat_clock_skew_seconds(self) -> u64 {
  if self.is_product_https() { 15 } else { 0 }
 }
 pub(crate) fn wechat_endpoint_base(self)->&'static str{
  if self.is_product_https(){"/api/v2/account/wechat"}else{"/api/v2/account/wechat-demo"}
 }
 fn catalog_read_endpoint(self, context:bool)->&'static str{
  match (self.is_product_https(),context){
   (true,true)=>"/api/v2/account/catalog/read-context",
   (true,false)=>"/api/v2/account/catalog/read-authorization",
   (false,true)=>"/api/v1/acceptance/desktop-read-context",
   (false,false)=>"/api/v1/acceptance/desktop-read-authorization",
  }
 }
 async fn read_json(self, client: &reqwest::Client, url: String) -> Result<Value, String> {
  if self.is_product_https() {
   return update_http_json(client.get(url), 2_000_000).await;
  }
  get_json(client, url).await
 }
 fn extended_catalog(self)->bool{self.is_product_https()||self.environment=="local"||self.environment=="staging"&&cfg!(feature="staging-catalog-parity")}
 pub fn scope(self,country:&str)->ContentScope{ContentScope{country_code:country.into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:FEATURES.iter().map(|v|(*v).into()).collect()}}
 pub fn validate_scope(self,scope:&ContentScope)->Result<(),String>{
  scope.validate()?;
  if !matches!(scope.country_code.as_str(),"CN"|"VN")||scope.scope_type!="GLOBAL"||scope.owner_oem_id.is_some()
   ||scope.feature_codes.iter().any(|v|!FEATURES.contains(&v.as_str())&&v!="REALTIME_TARIFF"){return Err("LOOPBACK_SCOPE_REFUSED".into());}Ok(())
 }
 fn check_entry(self,value:&Value)->Result<(),String>{
  if value["mode"]!="LOOPBACK_ACCEPTANCE"||value["environment"]!=self.environment||value["origin"]!=self.origin
    ||value["clientId"]!=self.admin_client_id()?
    ||value["credentialId"]!=self.admin_credential_id()?{return Err("LOOPBACK_ENTRY_MISMATCH".into());}Ok(())
 }
 pub fn client(self,secret:&str)->Result<reqwest::Client,String>{
  if self.is_product_https(){return Err("LOOPBACK_PROFILE_REFUSED".into());}
  if secret.len()!=43||!secret.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-'){return Err("LOOPBACK_CREDENTIAL_FORMAT".into());}
  let bearer=reqwest::header::HeaderValue::from_str(&format!("Bearer {}.{secret}",self.credential)).map_err(|_|"LOOPBACK_CREDENTIAL_FORMAT")?;
  self.client_with_bearer(bearer)
 }
 pub(crate) fn product_credential(self)->Option<&'static str>{
  if self.is_product_https(){return Some(self.credential);}
  if self.client=="desktop-local-knowledge-acceptance" {
   return self.acceptance_key().ok().filter(|key|*key=="local-knowledge").map(|_|"local-knowledge-wechat-desktop-session");
  }
  match self.environment {
   "local"=>Some(LOCAL_PRODUCT_CREDENTIAL),
   "staging" if cfg!(feature="staging-catalog-parity")=>Some("staging-wechat-desktop-session"),
   _=>None,
  }
 }
 fn is_product_receipt(self,receipt:&Value)->bool{
  self.product_credential().is_some_and(|credential|receipt["credentialId"]==credential)
 }
 pub(crate) fn product_client(self,token:&str)->Result<reqwest::Client,String>{
  if self.product_credential().is_none()||token.len()!=43||!token.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-'){return Err("LOOPBACK_CREDENTIAL_FORMAT".into());}
  let bearer=reqwest::header::HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_|"LOOPBACK_CREDENTIAL_FORMAT")?;
  self.client_with_bearer(bearer)
 }
 fn client_with_bearer(self,mut bearer:reqwest::header::HeaderValue)->Result<reqwest::Client,String>{
  let mut headers=reqwest::header::HeaderMap::new();
  bearer.set_sensitive(true);headers.insert(reqwest::header::AUTHORIZATION,bearer);
  headers.insert("X-YHCPower-Client-Id",reqwest::header::HeaderValue::from_static(self.client));
  // DNS cannot move localhost off loopback; no cookie store, proxy, redirects or user URLs.
  reqwest::Client::builder().https_only(self.is_product_https() && option_env!("YHC_DESKTOP_ISOLATED_ACCEPTANCE").is_none()).default_headers(headers).no_proxy().redirect(reqwest::redirect::Policy::none())
   .resolve("localhost",std::net::SocketAddr::from(([127,0,0,1],18302)))
   .timeout(Duration::from_secs(15)).build().map_err(|_|"LOOPBACK_CLIENT_FAILED".into())
 }
 pub(crate) fn valid_receipt_credential(self,receipt:&Value)->bool{
  receipt["credentialId"]==self.credential||self.is_product_receipt(receipt)
 }
 pub(crate) fn valid_receipt_lifetime(self,receipt:&Value,issued:u64,expires:u64)->bool{
  let duration=expires.checked_sub(issued);
  duration==Some(7*86400)||self.is_product_receipt(receipt)&&duration==Some(8*3600)
 }
 pub(crate) fn valid_receipt_at(self, receipt: &Value, issued: u64, expires: u64, at: u64) -> bool {
  let clock_skew = if self.is_product_receipt(receipt) { self.wechat_clock_skew_seconds() } else { 0 };
  self.valid_receipt_lifetime(receipt, issued, expires)
   && issued.saturating_sub(at) <= clock_skew && at < expires
 }
}
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Status {pub environment:&'static str,pub origin:&'static str,pub connected:bool,pub wechat_sign_in_supported:bool,#[serde(skip_serializing_if="Option::is_none")] pub subject_display_name:Option<String>,#[serde(skip_serializing_if="Option::is_none")] pub project_access_until:Option<u64>,#[serde(skip_serializing_if="Option::is_none")] pub knowledge_access_until:Option<u64>,pub credential_saved:bool,pub credential_warning:Option<&'static str>}
struct CatalogReadContext {epoch:u64,last_seen:u64,receipts:Vec<Value>,subject_display_name:Option<String>}
pub struct LoopbackAccess {product_initialization:Mutex<()>,knowledge_refresh:tokio::sync::Mutex<()>,knowledge_denied:std::sync::atomic::AtomicBool,pub profile:Profile,state:Mutex<Option<reqwest::Client>>,epoch:AtomicU64,commit:Mutex<()>,weather_root:Mutex<Option<std::path::PathBuf>>,weather_downloads:crate::weather_resource::AnnualDownloads,portable_weather:Option<std::path::PathBuf>,portable_additions:Option<crate::portable_catalog::Additions>,catalog_read:Mutex<Option<CatalogReadContext>>,credential_vault:std::sync::Arc<dyn crate::loopback_credential_store::CredentialVault>,credential_warning:Mutex<Option<&'static str>>}
impl LoopbackAccess {
 pub fn new(profile:Profile)->Self{Self{product_initialization:Mutex::new(()),knowledge_refresh:tokio::sync::Mutex::new(()),knowledge_denied:std::sync::atomic::AtomicBool::new(false),profile,state:Mutex::new(None),epoch:AtomicU64::new(0),commit:Mutex::new(()),weather_root:Mutex::new(None),weather_downloads:crate::weather_resource::AnnualDownloads::default(),portable_weather:None,portable_additions:None,catalog_read:Mutex::new(None),credential_vault:crate::loopback_credential_store::platform_vault(),credential_warning:Mutex::new(None)}}
 pub(crate) fn with_catalog_additions(mut self, additions:crate::portable_catalog::Additions)->Self {
  self.portable_additions=Some(additions);
  self
 }
 pub(crate) fn with_weather_bundle(profile:Profile, annual:std::path::PathBuf)->Self {
  Self{portable_weather:Some(annual), ..Self::new(profile)}
 }
 pub(crate) fn bundled_weather_path(&self)->Option<&std::path::Path> {
  self.portable_weather.as_deref()
 }
 pub fn guard(&self)->Result<std::sync::MutexGuard<'_,()>,String>{self.commit.lock().map_err(|_|"LOOPBACK_STATE_FAILED".into())}
 pub fn status(&self)->Result<Status,String>{let _gate=self.guard()?;self.status_locked()}
 fn status_locked(&self)->Result<Status,String>{
  let credential_saved=self.saved_credential_locked().is_some();
  let connected=self.project_session().is_ok();
  let (project_access_until,subject_display_name)=if connected {
   let context=self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;
   (context.as_ref().and_then(|c|c.receipts.iter().filter_map(|r|r["expiresAtEpochSeconds"].as_u64()).min()),
    context.as_ref().and_then(|c|c.subject_display_name.clone()))
  } else { (None,None) };
  let knowledge_access_until=if self.supports_offline_knowledge() {
   crate::weather_authorization::now().ok().and_then(|now|
    crate::platform_knowledge::access_until(self.credential_vault.as_ref(),self.profile,now))
  }else{None};
  Ok(Status{environment:self.profile.environment,origin:self.profile.origin,connected,wechat_sign_in_supported:self.profile.product_credential().is_some(),subject_display_name,project_access_until,knowledge_access_until,credential_saved,credential_warning:*self.credential_warning.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?})
 }
 fn credential_notice(&self,value:Option<&'static str>){if let Ok(mut message)=self.credential_warning.lock(){*message=value;}}
 fn clear_saved_credential_locked(&self,notice:Option<&'static str>){
  let result=self.credential_vault.delete(&crate::loopback_credential_store::target(self.profile));
  self.credential_notice(if result.is_ok(){notice}else{Some("CLEAR_FAILED")});
 }
 fn saved_credential_locked(&self)->Option<crate::loopback_credential_store::SavedCredential>{
  let at=match crate::weather_authorization::now(){Ok(at)=>at,Err(_)=>{self.credential_notice(Some("READ_FAILED"));return None;}};
  match crate::loopback_credential_store::read_valid(self.credential_vault.as_ref(),self.profile,at){
   Ok(value)=>value,
   Err(error) if error=="CREDENTIAL_EXPIRED"||error=="CREDENTIAL_INVALID"=>{
    self.clear_saved_credential_locked(Some(if error=="CREDENTIAL_EXPIRED"{"EXPIRED"}else{"INVALID"}));None
   },
   Err(_)=>{self.credential_notice(Some("READ_FAILED"));None}
  }
 }
 // Projects use the same verified sign-in session as the desktop account entry.
 // A saved credential cannot be used until a successful connect creates a session.
 pub(crate) fn project_session(&self)->Result<u64,String>{
  let (epoch,_)=self.lease().map_err(|_|"PROJECT_SIGN_IN_REQUIRED")?;
  if self.profile.extended_catalog(){
   self.authorize_local_features("CN",&["GEO_GRID".into()]).map_err(|_|"PROJECT_SIGN_IN_REQUIRED")?;
   self.current(epoch).map_err(|_|"PROJECT_SIGN_IN_REQUIRED")?;
  }
  Ok(epoch)
 }
 pub(crate) fn require_software_epoch(&self,epoch:u64)->Result<(),String>{
  let(ticket,_client)=self.lease()?;
  if !(self.profile.environment=="local"||self.profile.is_product_https())||ticket!=epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  Ok(())
 }
 fn invalidate(&self)->Result<u64,String>{let _gate=self.guard()?;let mut state=self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;*state=None;*self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;Ok(self.epoch.fetch_add(1,Ordering::SeqCst)+1)}
 pub fn configure_weather(&self,path:&std::path::Path)->Result<(),String>{
  let root=crate::weather_resource::cache_root(path)?;let mut epoch=0;
  for country in ["CN","VN"]{if let Ok((_,stored))=crate::weather_authorization::read(&root,country,self.profile){epoch=epoch.max(stored);}if let Ok((_,stored))=crate::spot_authorization::read(&root,country,self.profile){epoch=epoch.max(stored);}}
  self.epoch.store(epoch,Ordering::SeqCst);*self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=Some(root);Ok(())
 }
 pub fn weather_cache_root(&self)->Result<std::path::PathBuf,String>{self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone().ok_or("WEATHER_PATH_REQUIRED".into())}
 pub fn spot_library(&self,path:&std::path::Path,request:&crate::spot_price::LibraryRequest)->Result<Value,String>{
  let scope=request.scope.as_ref().ok_or("SPOT_SCOPE_REQUIRED")?;
  let (ticket,client)={let _gate=self.guard()?;self.authorize_spot_locked(scope)?;
   let db=crate::working_draft::open_initialized_database(path)?;let local=crate::spot_price::read_local_library(&db,request)?;
   let hit=match request.mode.as_str(){"regions"=>true,"month"=>!local.is_null(),"nodes"|"year"=>!local.as_array().ok_or("SPOT_QUERY_INVALID")?.is_empty()||crate::spot_price::navigation_etag(&db,scope,&request.region_object_ids)?.is_some(),_=>false};
   if hit{return Ok(local);}self.lease()?};
  if request.mode=="month"{
   let params=self.spot_params(request,false)?;
   let result=tauri::async_runtime::block_on(spot_json(&client,&format!("{}/api/v2/catalog/realtime-tariffs/month",self.profile.origin),&params,None));
   let _gate=self.guard()?;let (payload,_)=self.spot_result_locked(ticket,result)?.ok_or("SPOT_RESPONSE_INVALID")?;self.authorize_spot_locked(scope)?;
   if payload["businessMonth"]!=request.month.as_deref().unwrap_or(""){return Err("SPOT_RESPONSE_INVALID".into());}
   if payload["status"]=="MISSING"&&payload["record"].is_null(){return Ok(Value::Null);}
   let record=&payload["record"];crate::spot_price::validate_compact_record(record)?;
   if payload["status"]!="RESOLVED"||record["data"]["nodeId"]!=request.node_id.as_deref().unwrap_or("")||record["data"]["billingPeriod"]!=request.month.as_deref().unwrap_or("")||record["release"]["releaseId"]!=request.expected_release_id.as_deref().unwrap_or("")||!request.region_object_ids.iter().any(|id|record["data"]["regionObjectId"]==*id){return Err("SPOT_VERSION_CONFLICT".into());}
   let mut db=crate::working_draft::open_initialized_database(path)?;crate::spot_price::save_cached_month(&mut db,scope,record)?;Ok(record.clone())
  }else{self.refresh_spot_library(path,request)?;let _gate=self.guard()?;self.authorize_spot_locked(scope)?;let db=crate::working_draft::open_initialized_database(path)?;crate::spot_price::read_local_library(&db,request)}
 }
 fn spot_params(&self,request:&crate::spot_price::LibraryRequest,navigation:bool)->Result<Vec<(&'static str,String)>,String>{
  let scope=request.scope.as_ref().ok_or("SPOT_SCOPE_REQUIRED")?;self.profile.validate_scope(scope)?;
  if request.country_code!=scope.country_code||request.source!="platform"||request.region_object_ids.is_empty()||request.region_object_ids.len()>3||request.region_object_ids.iter().any(|r|uuid::Uuid::parse_str(r).is_err()){return Err("SPOT_QUERY_INVALID".into());}
  let mut params=vec![("countryCode",scope.country_code.clone()),("regionObjectId",request.region_object_ids[0].clone()),("scopeType",scope.scope_type.clone())];
  if let Some(owner)=&scope.owner_oem_id{params.push(("ownerOemId",owner.clone()));}
  if navigation{params.extend([("year","9998".into()),("includeNavigation","true".into())]);}
  else{params.push(("businessMonth",request.month.clone().ok_or("SPOT_MONTH_REQUIRED")?));params.push(("nodeId",request.node_id.clone().ok_or("SPOT_NODE_REQUIRED")?));}
  Ok(params)
 }
 fn spot_result_locked<T>(&self,ticket:u64,result:Result<T,String>)->Result<T,String>{
  self.current(ticket)?;
  if result.as_ref().err().is_some_and(|e|matches!(e.as_str(),"SPOT_HTTP_401"|"SPOT_HTTP_403")){let unauthorized=result.as_ref().is_err_and(|e|e=="SPOT_HTTP_401");if unauthorized{self.revoke_knowledge()?;}self.revoke_spot()?;if unauthorized{self.revoke_weather()?;self.clear_saved_credential_locked(Some("INVALID"));*self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;self.epoch.fetch_add(1,Ordering::SeqCst);}}
  result
 }
 pub fn refresh_spot_library(&self,path:&std::path::Path,request:&crate::spot_price::LibraryRequest)->Result<bool,String>{
  let scope=request.scope.as_ref().ok_or("SPOT_SCOPE_REQUIRED")?;let params=self.spot_params(request,true)?;
  let(ticket,client,previous,previous_state)={let _gate=self.guard()?;self.authorize_spot_locked(scope)?;let(ticket,client)=self.lease()?;let db=crate::working_draft::open_initialized_database(path)?;(ticket,client,crate::spot_price::navigation_etag(&db,scope,&request.region_object_ids)?,crate::spot_price::navigation_state(&db,scope,&request.region_object_ids)?)};
  let result=tauri::async_runtime::block_on(spot_json(&client,&format!("{}/api/v2/catalog/realtime-tariffs/year",self.profile.origin),&params,previous.as_deref()));
  let _gate=self.guard()?;let response=self.spot_result_locked(ticket,result)?;self.authorize_spot_locked(scope)?;
  let Some((payload,etag))=response else{let db=crate::working_draft::open_initialized_database(path)?;return Ok(crate::spot_price::navigation_state(&db,scope,&request.region_object_ids)?!=previous_state)};
  if payload["countryCode"]!=request.country_code||payload["regionObjectId"]!=request.region_object_ids[0]||payload["year"]!=9998{return Err("SPOT_RESPONSE_INVALID".into());}
  let records=payload["records"].as_array().ok_or("SPOT_RESPONSE_INVALID")?;let mut db=crate::working_draft::open_initialized_database(path)?;
  crate::spot_price::save_navigation(&mut db,scope,&request.region_object_ids,&etag,records,previous.as_deref(),&previous_state)?;Ok(true)
 }
 fn revoke_weather(&self)->Result<(),String>{if let Some(root)=self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.as_ref(){crate::weather_authorization::revoke(root)?;}Ok(())}
 fn revoke_spot(&self)->Result<(),String>{if let Some(root)=self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.as_ref(){crate::spot_authorization::revoke(root)?;}Ok(())}
 pub fn authorize_spot_locked(&self,scope:&ContentScope)->Result<(),String>{
  self.profile.validate_scope(scope)?;
  if !self.profile.extended_catalog()||scope.feature_codes!=["REALTIME_TARIFF"]{return Err("SPOT_AUTHORIZATION_SCOPE_INVALID".into());}
  let root=self.weather_cache_root()?;let(receipt,epoch)=crate::spot_authorization::read(&root,&scope.country_code,self.profile)?;
  if receipt["scope"]!=json!({"scopeType":scope.scope_type,"ownerOemId":scope.owner_oem_id}){return Err("SPOT_AUTHORIZATION_SCOPE_INVALID".into());}self.current(epoch)
 }
 fn supports_offline_knowledge(&self)->bool{
  (cfg!(windows)||cfg!(test))&&self.profile.extended_catalog()
 }
 fn revoke_knowledge(&self)->Result<(),String>{
  if self.supports_offline_knowledge(){
   crate::platform_knowledge::revoke_access(self.credential_vault.as_ref(),self.profile)?;
  }
  Ok(())
 }
 pub fn logout(&self)->Result<Status,String>{let _gate=self.guard()?;self.revoke_knowledge()?;self.revoke_weather()?;self.revoke_spot()?;*self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;*self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;self.epoch.fetch_add(1,Ordering::SeqCst);self.clear_saved_credential_locked(None);self.status_locked()}
 pub(crate) fn disconnect_product(&self)->Result<(),String>{
  let _gate=self.guard()?;
  let mut context=self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;
  if context.as_ref().and_then(|c|c.receipts.first()).is_some_and(|r|self.profile.is_product_receipt(r)){
   self.revoke_knowledge()?;self.revoke_weather()?;self.revoke_spot()?;
   *self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;*context=None;self.epoch.fetch_add(1,Ordering::SeqCst);
  }
  Ok(())
 }
 pub fn authorize_weather_locked(&self,country:&str)->Result<(),String>{
  if !self.profile.extended_catalog(){return Err("WEATHER_LOCAL_PROFILE_REQUIRED".into());}
  let root=self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone().ok_or("WEATHER_PATH_REQUIRED")?;
  let (_,epoch)=crate::weather_authorization::read(&root,country,self.profile)?;self.current(epoch)
 }
 fn weather_result_locked<T>(&self,ticket:u64,result:Result<T,String>)->Result<T,String>{
  self.current(ticket)?;
  if result.as_ref().err().is_some_and(|e|matches!(e.as_str(),"WEATHER_HTTP_401"|"WEATHER_HTTP_403")){let unauthorized=result.as_ref().is_err_and(|e|e=="WEATHER_HTTP_401");if unauthorized{self.revoke_knowledge()?;}self.revoke_weather()?;if unauthorized{self.revoke_spot()?;self.clear_saved_credential_locked(Some("INVALID"));}*self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=None;self.epoch.fetch_add(1,Ordering::SeqCst);}
  result
 }
 fn restore_offline_epoch_locked(&self,ticket:u64)->Result<(),String>{
  self.current(ticket)?;let root={self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone()};
  if let Some(root)=root{for country in ["CN","VN"]{if let Ok((receipt,_))=crate::weather_authorization::read(&root,country,self.profile){crate::weather_authorization::store(&root,country,&receipt,ticket,self.profile)?;}if let Ok((receipt,_))=crate::spot_authorization::read(&root,country,self.profile){crate::spot_authorization::store(&root,country,&receipt,ticket,self.profile)?;}}}Ok(())
 }
 pub fn weather_distribution(&self,path:&std::path::Path,country:&str,relation_month:&str,refresh:bool)->Result<Value,String>{
  let mut trace=ReadTrace::new("WEATHER_DISTRIBUTION");
  let(ticket,client,previous)={
   let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("authorization",||self.authorize_weather_locked(country))?;
   let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
   let mut previous=trace.step("database_read_month",||crate::weather_resource::distribution_for_month(&db,country,2024,relation_month))?;
   if !refresh{
    if let Some(mut value)=previous.take(){value["navigationProjectionStatus"]=json!("CURRENT_MONTH");trace.finish(true);return Ok(value);}
    if let Some(mut value)=trace.step("database_read_previous",||crate::weather_resource::distribution(&db,country,2024))?{value["navigationProjectionStatus"]=json!("LAST_SYNCED_MONTH");value["requestedRelationBusinessMonth"]=json!(relation_month);trace.finish(true);return Ok(value);}
   }
   let(ticket,client)=trace.step("lease",||self.lease())?;(ticket,client,previous)
  };
  let result=trace.step("http",||tauri::async_runtime::block_on(crate::weather_resource::distribution_response(&client,&format!("{}/api/v2/catalog/weather-resources/distribution",self.profile.origin),&[("countryCode",country.into()),("year","2024".into()),("relationBusinessMonth",relation_month.into())])));
  let _gate=trace.step("catalog_gate",||self.guard())?;
  let value=trace.step("response_recheck",||self.weather_result_locked(ticket,result))?;trace.step("authorization",||self.authorize_weather_locked(country))?;
  if value["countryCode"]!=country||value["sourceYear"]!=2024||value["relationBusinessMonth"]!=relation_month{return Err("WEATHER_MANIFEST_SCOPE_INVALID".into());}
  let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
  let current=trace.step("database_read_month",||crate::weather_resource::distribution_for_month(&db,country,2024,relation_month))?;
  if current!=previous&&current.as_ref()!=Some(&value)
   ||current.as_ref().is_some_and(|old|old["revision"].as_u64().zip(value["revision"].as_u64()).is_some_and(|(old,next)|next<old)){
   return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());
  }
  trace.step("epoch_recheck",||self.current(ticket))?;
  trace.step("database_install",||crate::weather_resource::save_distribution(&db,&value))?;trace.finish(true);Ok(value)
 }
 pub fn weather_month(&self,path:&std::path::Path,country:&str,region:&str,year:i32,version:&str,month:u32,field:&str)->Result<Value,String>{
  self.weather_months(path,country,region,year,version,&[crate::weather_resource::MonthRequest{month,field:field.into()}])?.remove(0)
 }
 pub fn weather_months(&self,path:&std::path::Path,country:&str,region:&str,year:i32,version:&str,requests:&[crate::weather_resource::MonthRequest])->Result<Vec<Result<Value,String>>,String>{
  let gate=self.guard()?;self.authorize_weather_locked(country)?;
  if requests.is_empty(){return Ok(Vec::new());}
  let root=crate::weather_resource::cache_root(path)?;let mut db=crate::working_draft::open_initialized_database(path)?;
  let prior=crate::weather_resource::cached_metadata(&db,country,region,year,version)?;
  let rejected=match &prior{Some(value)=>crate::weather_resource::validate_metadata(value).is_err(),None=>false};
  if let Some(value)=&prior{if !rejected{crate::weather_resource::validate_requested_metadata(value,country,region,year,version)?;}}
  if rejected{
   if let Some(annual)=self.bundled_weather_path(){
    if let Some((metadata,bytes))=crate::weather_resource::portable_source(annual,country,region,year,version)?{
     let ticket=self.epoch.load(Ordering::SeqCst);
     crate::weather_resource::recover_metadata(&mut db,&root,country,region,year,version,prior.as_ref().unwrap(),&metadata,&bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?;
     return crate::weather_resource::read_months(&db,&root,country,region,year,version,requests);
    }
   }
   if let Some((metadata,bytes))=crate::weather_resource::embedded_source(country,region,year,version)?{
    let ticket=self.epoch.load(Ordering::SeqCst);
    crate::weather_resource::recover_metadata(&mut db,&root,country,region,year,version,prior.as_ref().unwrap(),&metadata,bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?;
    return crate::weather_resource::read_months(&db,&root,country,region,year,version,requests);
   }
  }
  let annual_recovery=if prior.is_some()&&!rejected{
   let result=crate::weather_resource::read_months_with_bundle(&db,&root,self.bundled_weather_path(),country,region,year,version,requests)?;
   let needed=result.iter().any(|row|matches!(row,Err(code)if matches!(code.as_str(),"WEATHER_RESOURCE_NOT_CACHED"|"WEATHER_HASH_MISMATCH"|"WEATHER_CACHE_READ_FAILED")));
   if !needed{return Ok(result);}
   // An independently verified local original can repair its own exact bytes.
   let source=if let Some(annual)=self.bundled_weather_path(){crate::weather_resource::portable_source(annual,country,region,year,version)}else{Ok(None)};
   let embedded=crate::weather_resource::embedded_source(country,region,year,version).map(|value|value.map(|(meta,bytes)|(meta,bytes.to_vec())));
   let source=crate::weather_resource::trusted_annual_source(prior.as_ref().unwrap(),[source,embedded]);
   if let Some((metadata,bytes))=source{
    let ticket=self.epoch.load(Ordering::SeqCst);
    crate::weather_resource::recover_annual(&mut db,&root,&metadata,&bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?;
    return crate::weather_resource::read_months(&db,&root,country,region,year,version,requests);
   }
   true
  }else{false};
  if prior.is_none()||rejected||annual_recovery{
   let(ticket,client)=self.lease()?;let params=[("countryCode",country.into()),("regionObjectId",region.into()),("year",year.to_string()),("resourceVersion",version.into())];
   let retained=if annual_recovery{prior.clone()}else{None};
   // No application/catalog commit lock or database connection spans HTTP.
   drop(db);drop(gate);
   let key=json!([ticket,country,region,year,version,prior.as_ref().and_then(|row|row["metadata"]["artifactSha256"].as_str())]).to_string();
   self.weather_downloads.run(key,||{
    // A caller may have observed the old miss immediately before another
    // flight published it. Recheck before becoming a new HTTP leader.
    {let _gate=self.guard()?;self.current(ticket)?;self.authorize_weather_locked(country)?;
     let db=crate::working_draft::open_initialized_database(path)?;
     if crate::weather_resource::read_months_with_bundle(&db,&root,self.bundled_weather_path(),country,region,year,version,requests)?.iter().all(Result::is_ok){return Ok(());}
    }
   let result=tauri::async_runtime::block_on(async{
    let metadata=if let Some(metadata)=retained{metadata}else{crate::weather_resource::response_json(&client,&format!("{}/api/v2/catalog/weather-resources/metadata",self.profile.origin),&params).await?};
    crate::weather_resource::validate_requested_metadata(&metadata,country,region,year,version)?;
    let bytes=crate::weather_resource::response_bytes(&client,&format!("{}/api/v2/catalog/weather-resources/annual",self.profile.origin),&params,2_000_000).await?;Ok((metadata,bytes))
   });let _gate=self.guard()?;let(metadata,bytes)=self.weather_result_locked(ticket,result)?;self.authorize_weather_locked(country)?;self.current(ticket)?;
   let mut db=crate::working_draft::open_initialized_database(path)?;
   if annual_recovery{crate::weather_resource::recover_annual(&mut db,&root,prior.as_ref().unwrap(),&bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?;}
   else if let Some(prior)=prior{crate::weather_resource::recover_metadata(&mut db,&root,country,region,year,version,&prior,&metadata,&bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?;}
   else{
    match crate::weather_resource::cached_metadata(&db,country,region,year,version)?{
     None=>{crate::weather_resource::install(&mut db,&root,&metadata,&bytes)?;},
     Some(current)if current==metadata=>crate::weather_resource::recover_annual(&mut db,&root,&metadata,&bytes,||{self.current(ticket)?;self.authorize_weather_locked(country)})?,
     _=>return Err("WEATHER_CACHE_TARGET_CHANGED".into())
    }
   }
   Ok(())
   })?;
   let _gate=self.guard()?;self.current(ticket)?;self.authorize_weather_locked(country)?;
   let db=crate::working_draft::open_initialized_database(path)?;
   return crate::weather_resource::read_months_with_bundle(&db,&root,self.bundled_weather_path(),country,region,year,version,requests);
  }
  crate::weather_resource::read_months_with_bundle(&db,&root,self.bundled_weather_path(),country,region,year,version,requests)
 }

 fn current(&self,ticket:u64)->Result<(),String>{if ticket!=self.epoch.load(Ordering::SeqCst){Err("LOOPBACK_STALE_OPERATION".into())}else{Ok(())}}
 fn lease(&self)->Result<(u64,reqwest::Client),String>{let state=self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;Ok((self.epoch.load(Ordering::SeqCst),state.clone().ok_or("LOOPBACK_CREDENTIAL_REQUIRED")?))}
 fn result<T>(&self,ticket:u64,result:Result<T,String>)->Result<T,String>{let _gate=self.guard()?;self.result_locked(ticket,result)}
 pub fn load_policy(&self,country:&str)->Result<crate::load_policy::CurrentPolicy,String>{
  let mut trace=ReadTrace::new("LOAD_POLICY");
  if !matches!(country,"CN"|"VN"){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)=trace.step("lease",||self.lease())?;
  let response=trace.step("http",||tauri::async_runtime::block_on(self.read_profile_json(&client,format!("{}/api/v2/catalog/load-policy/current?countryCode={country}",self.profile.origin))));
  let raw=trace.step("response_recheck",||self.result(ticket,response))?;
  let parsed=trace.step("validation",||crate::load_policy::parse_current(&raw,country));
  let value=trace.step("final_recheck",||self.result(ticket,parsed));trace.finish(value.is_ok());value
 }
 pub(crate) fn simulation_preview_defaults_cached(&self,path:&std::path::Path,country:&str,model:&str,refresh:bool)->Result<Value,String>{
  let mut trace=ReadTrace::new(match model{"PV"=>"PV_DEFAULTS","WIND"=>"WIND_DEFAULTS","STORAGE"=>"STORAGE_DEFAULTS","CHARGING"=>"CHARGING_DEFAULTS","DIESEL"=>"DIESEL_DEFAULTS",_=>"OTHER_DEFAULTS"});
  // Economic fields share the existing record but never bypass its payload limit.
  if !matches!(country,"CN"|"VN")||!matches!(model,"PV"|"STORAGE"|"WIND"|"CHARGING"|"DIESEL")||!self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let mut features=vec!["PRODUCT_CATALOG".into()];if model=="STORAGE"{features.push("GEO_GRID".into());}
  let(ticket,client)={let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("authorization",||self.authorize_local_features(country,&features))?;
   if !refresh{let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;let value=trace.step("database_read",||crate::simulation_preview_defaults::read(&db,model));trace.finish(value.is_ok());return value;}
   trace.step("lease",||self.lease())?
  };
  let limit=if model=="CHARGING"{65_536}else{16_384};
  let response=trace.step("http",||tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/simulation-preview-defaults/{model}?countryCode={country}",self.profile.origin)),limit)));
  let value=trace.step("response_recheck",||self.result(ticket,response))?;
  trace.step("validation",||crate::simulation_preview_defaults::validate(&value,model))?;
  let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("epoch_recheck",||self.current(ticket))?;trace.step("authorization",||self.authorize_local_features(country,&features))?;
  let mut db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;trace.step("database_install",||crate::simulation_preview_defaults::install(&mut db,&value))?;trace.finish(true);Ok(value)
 }
 pub(crate) fn proxy_tariff_rules(&self,path:&std::path::Path,country:&str)->Result<Value,String>{
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let _gate=self.guard()?;let subject=self.authorize_local_features(country,&["PROXY_TARIFF".into()])?;let(ticket,_)=self.lease()?;self.current(ticket)?;
  let context=crate::catalog_update::UpdateContext{environment:self.profile.environment.into(),origin:self.profile.origin.into(),subject_id:subject,scope:self.profile.scope(country)};
  let db=crate::working_draft::open_initialized_database(path)?;
  if let Some(additions)=&self.portable_additions{
   let query=crate::catalog_query_cache::reference_query("proxy-tariff-rules",None)?;
   if crate::catalog_query_cache::read_reference(&db,&context,&query)?.is_none(){
    additions.seed_reference(&db,&context,&query)?;
   }
  }
  crate::proxy_tariff_rules::read_local(&db,&context)
 }
 pub(crate) fn mechanism_prices(&self,path:&std::path::Path,country:&str,region:&str)->Result<Value,String>{
  crate::mechanism_prices::scope(country,region)?;self.model_reference(path,country,&crate::catalog_query_cache::reference_query("mechanism-prices",Some(region))?)
 }
 pub(crate) fn esg_market_references(&self,path:&std::path::Path,country:&str,region:Option<&str>)->Result<Value,String>{
  crate::esg_market_references::scope(country,region)?;self.model_reference(path,country,&crate::catalog_query_cache::reference_query("esg-market-references",region)?)
 }
 fn reference_head(&self,ticket:u64,client:&reqwest::Client,country:&str)->Result<Value,String>{
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/model-references/head?countryCode={country}&scopeType=GLOBAL",self.profile.origin)),4096)))?;
  crate::catalog_update::validate_independent_head("MECHANISM_PRICE",country,&value)?;Ok(value)
 }
 fn fetch_reference(&self,ticket:u64,client:&reqwest::Client,context:&crate::catalog_update::UpdateContext,q:&crate::catalog_query_cache::Query)->Result<Value,String>{
  crate::catalog_query_cache::normalized(q,&context.scope)?;
  let mut url=reqwest::Url::parse(&format!("{}/api/v2/catalog/{}",self.profile.origin,q.catalog_type)).map_err(|_|"CATALOG_QUERY_URL_INVALID")?;
  {let mut pairs=url.query_pairs_mut();pairs.append_pair("countryCode",&context.scope.country_code).append_pair("scopeType","GLOBAL");if let Some(r)=q.dimensions.get("regionObjectId").and_then(Value::as_str){pairs.append_pair("regionObjectId",r);}}
  let body=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),2_000_000)))?;crate::catalog_query_cache::validate_reference_body(context,q,&body)?;Ok(body)
 }
 fn model_reference(&self,path:&std::path::Path,country:&str,q:&crate::catalog_query_cache::Query)->Result<Value,String>{
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client,context)={let _gate=self.guard()?;let subject=self.authorize_local_features(country,&["TOU_PERIOD".into()])?;let(ticket,client)=self.lease()?;
   (ticket,client,crate::catalog_update::UpdateContext{environment:self.profile.environment.into(),origin:self.profile.origin.into(),subject_id:subject,scope:self.profile.scope(country)})};
  let feature=crate::catalog_query_cache::reference_category(&q.catalog_type).ok_or("CATALOG_QUERY_CATEGORY_INVALID")?;
  {let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_features(country,&["TOU_PERIOD".into()])?;
   let db=crate::working_draft::open_initialized_database(path)?;
   if let Some(additions)=&self.portable_additions{
    if crate::catalog_query_cache::read_reference(&db,&context,q)?.is_none(){
     additions.seed_reference(&db,&context,q)?;
    }
   }
   if let Some((head,value))=crate::catalog_query_cache::read_reference(&db,&context,q)?{
    let observed=crate::catalog_update::independent_heads(&db,&context,false)?;
    if observed[feature].is_null()||observed[feature]==head||observed[feature]["formalRevision"].as_u64().zip(head["formalRevision"].as_u64()).is_some_and(|(observed,cached)|cached>observed){return Ok(value);}
   }
  }
  let before=self.reference_head(ticket,&client,country)?;let body=self.fetch_reference(ticket,&client,&context,q)?;let after=self.reference_head(ticket,&client,country)?;
  let _gate=self.guard()?;self.current(ticket)?;if self.authorize_local_features(country,&["TOU_PERIOD".into()])?!=context.subject_id{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}
  let mut db=crate::working_draft::open_initialized_database(path)?;let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
  let observed=crate::catalog_update::independent_heads(&tx,&context,false)?;
  if observed[feature]["formalRevision"].as_u64().zip(before["formalRevision"].as_u64()).is_some_and(|(a,b)|a>b){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  crate::catalog_query_cache::write_reference(&tx,&context,q,&before,&body,&after)?;tx.commit().map_err(|e|e.to_string())?;Ok(body)
 }
 pub(crate) fn storage_revenue_references(&self,country:&str,region:&str,business_month:&str,project_type:&str)->Result<Value,String>{
  crate::storage_revenue_references::scope(country,region,business_month)?;
  if !matches!(project_type,"UTILITY_SCALE"|"COMMERCIAL_INDUSTRIAL"){return Err("STORAGE_REVENUE_REFERENCE_SCOPE_INVALID".into());}
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)={let _gate=self.guard()?;self.authorize_local_features(country,&["TOU_PERIOD".into()])?;self.lease()?};
  let url=format!("{}/api/v2/catalog/storage-revenue-references?countryCode={country}&regionObjectId={region}&businessMonth={business_month}&projectType={project_type}&scopeType=GLOBAL",self.profile.origin);
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),128_000)))?;
  crate::storage_revenue_references::validate_for_project(&value,country,region,business_month,project_type)?;
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_features(country,&["TOU_PERIOD".into()])?;Ok(value)
 }
 pub(crate) fn province_carbon_references(&self,country:&str,region:&str)->Result<Value,String>{
  crate::province_carbon_references::scope(country,region)?;if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)={let _gate=self.guard()?;self.authorize_local_features(country,&["TOU_PERIOD".into()])?;self.lease()?};
  let url=format!("{}/api/v2/catalog/province-carbon-references?countryCode={country}&regionObjectId={region}&scopeType=GLOBAL",self.profile.origin);
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),2_000_000)))?;
  crate::province_carbon_references::validate(&value,country,region)?;
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_features(country,&["TOU_PERIOD".into()])?;Ok(value)
 }
 pub(crate) fn storage_threshold_default_cached(&self,path:&std::path::Path,country:&str,refresh:bool)->Result<Value,String>{
  if !matches!(country,"CN"|"VN")||!self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)={
   let _gate=self.guard()?;self.authorize_local_features(country,&["GEO_GRID".into()])?;
   if !refresh{let db=crate::working_draft::open_initialized_database(path)?;
    if let Some(record)=crate::storage_threshold_settings::read_default(&db)?{return Ok(record);}}
   self.lease()?
  };
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/storage-threshold-settings?countryCode={country}",self.profile.origin)),1024)))?;
  crate::storage_threshold_settings::validate_default(&value)?;
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_features(country,&["GEO_GRID".into()])?;
  let mut db=crate::working_draft::open_initialized_database(path)?;
  crate::storage_threshold_settings::save_default(&mut db,&value)?;Ok(value)
 }
 fn load_cache_context(&self,country:&str)->Result<String,String>{
  if !self.profile.extended_catalog()||!matches!(country,"CN"|"VN"){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let subject=self.authorize_local_features(country,&["LOAD_POLICY".into()])?;
  Ok(json!({"environment":self.profile.environment,"origin":self.profile.origin,"subjectId":subject,"countryCode":country,"scopeType":"GLOBAL","ownerOemId":null,"featureCode":"LOAD_POLICY"}).to_string())
 }
 fn read_load_platform(&self,path:&std::path::Path,country:&str,kind:&str,year:Option<u16>,refresh:bool)->Result<Value,String>{
  let mut trace=ReadTrace::new(match kind{"current"=>"LOAD_CURRENT","configurations"=>"LOAD_CONFIGURATIONS","calendar"=>"LOAD_CALENDAR",_=>"OTHER_LOAD"});
  let(ticket,client,context,previous)={let _gate=trace.step("catalog_gate",||self.guard())?;let context=trace.step("authorization_context",||self.load_cache_context(country))?;let(ticket,client)=trace.step("lease",||self.lease())?;
   let mut db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;let prior=trace.step("database_read",||crate::load_policy::read_platform_cache(&db,&context,kind,country,year))?;
   if !refresh{
    if let Some(value)=prior{trace.finish(true);return Ok(value);}
    if let Some(plugin)=self.portable_additions.as_ref().and_then(|a|a.plugins.get(country)){
     let value=match year{
      Some(year) if kind=="calendar"=>plugin.load_calendars.get(&year),
      None=>plugin.load.get(kind),
      _=>None,
     };
     if let Some(value)=value{
      crate::load_policy::validate_platform_response(value,kind,country,year)?;
      crate::load_policy::save_platform_cache(&mut db,&context,kind,country,year,None,value)?;
      trace.finish(true);return Ok(value.clone());
     }
    }
   }
   (ticket,client,context,prior)};
  let endpoint=match kind{"current"=>"current","configurations"=>"configurations","calendar"=>"calendar-preset",_=>return Err("LOAD_PLATFORM_CACHE_REQUEST_INVALID".into())};
  let suffix=year.map(|year|format!("&year={year}")).unwrap_or_default();
  let response=trace.step("http",||tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/load-policy/{endpoint}?countryCode={country}{suffix}",self.profile.origin)),2_000_000)));
  let raw=trace.step("response_recheck",||self.result(ticket,response))?;
  trace.step("validation",||crate::load_policy::validate_platform_response(&raw,kind,country,year))?;
  let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("epoch_recheck",||self.current(ticket))?;if trace.step("authorization_context",||self.load_cache_context(country))?!=context{return Err("LOAD_PLATFORM_CACHE_TARGET_CHANGED".into());}
  let mut db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
  trace.step("database_install",||crate::load_policy::save_platform_cache(&mut db,&context,kind,country,year,previous.as_ref(),&raw))?;trace.finish(true);Ok(raw)
 }
 pub fn load_policy_cached(&self,path:&std::path::Path,country:&str,refresh:bool)->Result<crate::load_policy::CurrentPolicy,String>{
  if !self.profile.extended_catalog(){return self.load_policy(country);}
  crate::load_policy::parse_current(&self.read_load_platform(path,country,"current",None,refresh)?,country)
 }
 pub fn load_configurations_cached(&self,path:&std::path::Path,country:&str,refresh:bool)->Result<Value,String>{
  if !self.profile.extended_catalog(){return self.load_configurations(country);}
  self.read_load_platform(path,country,"configurations",None,refresh)
 }
 pub fn load_calendar_cached(&self,path:&std::path::Path,country:&str,year:u16,refresh:bool)->Result<Option<crate::load_policy::ProductionCalendar>,String>{
  if !self.profile.extended_catalog(){return self.load_calendar(country,year);}
  crate::load_policy::parse_calendar_preset(&self.read_load_platform(path,country,"calendar",Some(year),refresh)?,country,year)
 }
 /// Rules are read again for every new project; the last confirmed copy serves offline work only.
 pub fn calculation_rules_cached(&self,path:&std::path::Path,country:&str)->Result<Value,String>{
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  // A separate context keeps these rows out of the load policy update, which has its own version head.
  let own_context=||Ok::<_,String>(json!({"content":"CALCULATION_RULES","access":self.load_cache_context(country)?}).to_string());
  let(ticket,client,context,previous)={let _gate=self.guard()?;let context=own_context()?;let(ticket,client)=self.lease()?;
   let db=crate::working_draft::open_initialized_database(path)?;let previous=crate::load_policy::read_platform_cache(&db,&context,"rules",country,None)?;(ticket,client,context,previous)};
  let response=tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/calculation-rules/current?countryCode={country}",self.profile.origin)),200_000));
  let raw=match self.result(ticket,response){
   Ok(raw)=>raw,
   Err(error) if error=="LOOPBACK_NETWORK_FAILED"||error.starts_with("LOOPBACK_HTTP_5")=>{let _gate=self.guard()?;self.current(ticket)?;return previous.ok_or(error);}
   Err(error)=>return Err(error),
  };
  crate::load_policy::validate_platform_response(&raw,"rules",country,None)?;
  let _gate=self.guard()?;self.current(ticket)?;if own_context()?!=context{return Err("LOAD_PLATFORM_CACHE_TARGET_CHANGED".into());}
  if previous.as_ref()!=Some(&raw){let mut db=crate::working_draft::open_initialized_database(path)?;crate::load_policy::save_platform_cache(&mut db,&context,"rules",country,None,previous.as_ref(),&raw)?;}
  Ok(raw)
 }
 /// Device types and brand templates for energy management. The page keeps the last copy itself.
 pub fn device_templates(&self,country:&str)->Result<Value,String>{
  if !self.profile.extended_catalog()||!matches!(country,"CN"|"VN"){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)=self.lease()?;
  let answer=tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/device-templates?countryCode={country}",self.profile.origin)),1024*1024));
  self.result(ticket,answer)
 }
 pub fn load_configurations(&self,country:&str)->Result<Value,String>{
  if !matches!(country,"CN"|"VN"){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)=self.lease()?;
  let raw=self.result(ticket,tauri::async_runtime::block_on(self.read_profile_json(&client,format!("{}/api/v2/catalog/load-policy/configurations?countryCode={country}",self.profile.origin))))?;
  crate::load_policy::validate_configurations(&raw,country)?;
  self.result(ticket,Ok(raw))
 }
 pub fn load_calendar(&self,country:&str,year:u16)->Result<Option<crate::load_policy::ProductionCalendar>,String>{
  if !matches!(country,"CN"|"VN")||year==0||year>9999{return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client)=self.lease()?;
  let raw=self.result(ticket,tauri::async_runtime::block_on(self.read_profile_json(&client,format!("{}/api/v2/catalog/load-policy/calendar-preset?countryCode={country}&year={year}",self.profile.origin))))?;
  self.result(ticket,crate::load_policy::parse_calendar_preset(&raw,country,year))
 }
 pub fn fetch_load_tou(&self,request:&Value)->Result<Value,String>{
  let object=request.as_object().ok_or("LOAD_TOU_REQUEST_INVALID")?;
  if object.keys().any(|k|!matches!(k.as_str(),"countryCode"|"source"|"location"|"months")){return Err("LOAD_TOU_REQUEST_INVALID".into());}
  let country=request["countryCode"].as_str().ok_or("LOAD_TOU_REQUEST_INVALID")?;
  if !matches!(country,"CN"|"VN")||!matches!(request["source"].as_str(),Some("PLATFORM"|"PERSONAL")){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let location=request["location"].as_object().ok_or("LOAD_TOU_REQUEST_INVALID")?;
  if location.keys().any(|k|!matches!(k.as_str(),"provinceObjectId"|"cityObjectId"|"countyObjectId")){return Err("LOAD_TOU_REQUEST_INVALID".into());}
  for key in ["provinceObjectId","cityObjectId","countyObjectId"] {
   if key=="provinceObjectId"||!request["location"][key].is_null(){
    uuid::Uuid::parse_str(request["location"][key].as_str().ok_or("LOAD_TOU_REQUEST_INVALID")?).map_err(|_|"LOAD_TOU_REQUEST_INVALID")?;
   }
  }
  let months=request["months"].as_array().filter(|a|a.len()==12).ok_or("LOAD_TOU_REQUEST_INVALID")?;
  let mut ordinal=None;let mut groups:Vec<Vec<String>>=Vec::new();
  for value in months{
   let m=value.as_str().ok_or("LOAD_TOU_REQUEST_INVALID")?;let b=m.as_bytes();
   if b.len()!=7||b[4]!=b'-'||!b[..4].iter().chain(b[5..].iter()).all(u8::is_ascii_digit){return Err("LOAD_TOU_REQUEST_INVALID".into());}
   let year=m[..4].parse::<i32>().map_err(|_|"LOAD_TOU_REQUEST_INVALID")?;let month=m[5..].parse::<i32>().map_err(|_|"LOAD_TOU_REQUEST_INVALID")?;let n=year*12+month-1;
   if year==0||!(1..=12).contains(&month)||ordinal.is_some_and(|p|n!=p+1){return Err("LOAD_TOU_REQUEST_INVALID".into());}ordinal=Some(n);
   if groups.last().is_none_or(|g|g[0][..4]!=m[..4]){groups.push(Vec::new());}groups.last_mut().unwrap().push(m.into());
  }
  let(ticket,client)=self.lease()?;
  let result=tauri::async_runtime::block_on(async{
   let mut resolved=Vec::new();
   for group in groups{
    self.current(ticket)?;
    let payload=json!({"contractVersion":"2.0.0","countryCode":country,"businessMonths":group,"provinceObjectId":request["location"]["provinceObjectId"],"cityObjectId":request["location"]["cityObjectId"],"countyObjectId":request["location"]["countyObjectId"],"priceAreaObjectId":null,"scope":{"scopeType":"GLOBAL","ownerOemId":null}});
    let raw=self.result(ticket,load_tou_json(client.post(format!("{}/api/v2/catalog/geo-grid/resolve?catalogType=tou-plans&includeNavigation=false",self.profile.origin)).json(&payload)).await)?;
    if raw["countryCode"]!=country{return Err("LOAD_TOU_CONTEXT_INVALID".into());}
    let rows=raw["months"].as_array().ok_or("LOAD_TOU_CONTEXT_INVALID")?;
    if rows.len()!=group.len(){return Err("LOAD_TOU_CONTEXT_INVALID".into());}
    for month in &group{
     let matches:Vec<_>=rows.iter().filter(|r|r["businessMonth"]==*month).collect();if matches.len()!=1{return Err("LOAD_TOU_CONTEXT_INVALID".into());}
     resolved.push((month.clone(),matches[0].clone()));
    }
   }
   let mut values=Vec::new();
   for(month,location)in resolved{
    self.current(ticket)?;
    let response=if location["status"]=="RESOLVED"&&request["source"]=="PLATFORM"{
     let area=location["priceAreaObjectId"].as_str().ok_or("LOAD_TOU_CONTEXT_INVALID")?;uuid::Uuid::parse_str(area).map_err(|_|"LOAD_TOU_CONTEXT_INVALID")?;
     // All variable URL values above are validated country / UUID / YYYY-MM, never user URLs.
     let raw=self.result(ticket,load_tou_json(client.get(format!("{}/api/v2/catalog/tou-plans/effective?countryCode={country}&priceAreaObjectId={area}&simulationMonth={month}&scopeType=GLOBAL&projection=business-1",self.profile.origin))).await)?;
     if raw["countryCode"]!=country||raw["priceAreaObjectId"]!=area||raw["simulationMonth"]!=month||raw["projection"]!="business-1"{return Err("LOAD_TOU_CONTEXT_INVALID".into());}raw
    }else{Value::Null};
    values.push(json!({"businessMonth":month,"location":location,"response":response}));
   }
   Ok(json!({"countryCode":country,"source":request["source"],"months":values}))
  });
  // Each HTTP result already passed the epoch/401 gate. Do not gate a revoked
  // 401 twice and mask it as STALE, or the frontend cannot mark the login expired.
  match result {Ok(value)=>self.result(ticket,Ok(value)),Err(error)=>Err(error)}
 }
 fn result_locked<T>(&self,ticket:u64,result:Result<T,String>)->Result<T,String>{
  self.current(ticket)?;
  if result.as_ref().err().is_some_and(|e|e=="LOOPBACK_HTTP_401") {
   // All invalidations share commit with installation and protected local reads/saves.
   let mut state=self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;
   if ticket==self.epoch.load(Ordering::SeqCst){*state=None;
    let product=self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.as_ref().and_then(|c|c.receipts.first()).is_some_and(|r|self.profile.is_product_receipt(r));
    if !product{self.clear_saved_credential_locked(Some("INVALID"));}
    self.epoch.fetch_add(1,Ordering::SeqCst);}
   self.revoke_knowledge()?;self.revoke_weather()?;self.revoke_spot()?;return result;
  }
  self.current(ticket)?;result
 }
 pub fn connect(&self,secret:String)->Result<Status,String>{
  self.connect_internal(Some(secret),None,None)
 }
 pub fn connect_with_saved(&self,secret:Option<String>,remember:bool)->Result<Status,String>{
  self.connect_internal(secret,Some(remember),None)
 }
 pub(crate) fn connect_for_product(&self,owner:&str,token:&str)->Result<Status,String>{
  if self.profile.product_credential().is_none(){return Err("LOOPBACK_PROFILE_REFUSED".into());}
  self.connect_internal(None,None,Some((owner,token)))
 }
 fn connect_internal(&self,secret:Option<String>,remember:Option<bool>,product:Option<(&str,&str)>)->Result<Status,String>{
  if self.profile.is_product_https() && product.is_none(){return Err("LOOPBACK_PROFILE_REFUSED".into());}
  let ticket=self.invalidate()?;
  let secret=if product.is_some(){String::new()}else{let _gate=self.guard()?;self.current(ticket)?;self.credential_notice(None);
   let value=match secret{Some(secret)=>secret,None=>self.saved_credential_locked().ok_or("LOOPBACK_SAVED_CREDENTIAL_REQUIRED")?.secret};
   // Opting out removes the saved copy even if the subsequent network call fails.
   if remember==Some(false){self.clear_saved_credential_locked(None);}value};
  let client=match product {
   // The connection that has just confirmed the account is still open; a new one costs several round trips.
   Some((_,token)) if self.profile.is_product_https()=>crate::product_account::client(Some(token))?,
   Some((_,token))=>self.profile.product_client(token)?,
   None=>self.profile.client(&secret)?,
  };
  // Somebody is waiting at the sign-in window: the two countries are read side by side.
  let result:Result<(Vec<Value>,Option<String>),String>=tauri::async_runtime::block_on(async {
   if product.is_none(){let entry=self.entry().await?;self.profile.check_entry(&entry)?;}
   let mut receipts=Vec::new();let mut subject_display_name=None;
   let mut contexts=if self.profile.extended_catalog(){["CN","VN"].map(|country|{
    let (profile,client)=(self.profile,client.clone());
    Some(tauri::async_runtime::spawn(async move{
     profile.read_json(&client,format!("{}{}?countryCode={country}",profile.origin,profile.catalog_read_endpoint(true))).await
    }))
   })}else{[None,None]};
   for (country,context) in ["CN","VN"].into_iter().zip(&mut contexts){
    if let Some(context)=context {
     let value=context.await.map_err(|_|"LOOPBACK_NETWORK_FAILED")??;
     let display_name=match value.get("subjectDisplayName"){
      None=>None,
      Some(name)=>Some(name.as_str().map(str::trim).filter(|name|!name.is_empty()&&name.chars().count()<=120&&!name.chars().any(char::is_control)).ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?.to_owned()),
     };
     if country=="CN"{subject_display_name=display_name;}else if display_name!=subject_display_name{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}
     let rows=value["receipts"].as_array().ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?;
     for feature in FEATURES {
      let matching:Vec<&Value>=rows.iter().filter(|r|r["countryCode"]==country&&r["featureCode"]==feature).collect();
      if matching.len()!=1{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}
      crate::catalog_update::validate_read_receipt(matching[0],self.profile,country,feature,crate::weather_authorization::now()?)?;
      receipts.push(matching[0].clone());
     }
     // Optional features need their own server-issued receipt; never mint a grant.
     for feature in ["LOAD_POLICY","PRODUCT_CATALOG"]{let matching:Vec<_>=rows.iter().filter(|r|r["countryCode"]==country&&r["featureCode"]==feature).collect();if matching.len()>1{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}if let Some(receipt)=matching.first(){crate::catalog_update::validate_read_receipt(receipt,self.profile,country,feature,crate::weather_authorization::now()?)?;receipts.push((*receipt).clone());}}
    } else {self.probe(&client,&self.profile.scope(country)).await?;}
   }
   if receipts.windows(2).any(|r|r[0]["subjectId"]!=r[1]["subjectId"]||r[0]["expiresAtEpochSeconds"]!=r[1]["expiresAtEpochSeconds"])
    ||product.is_some_and(|(owner,_)|receipts.iter().any(|r|r["subjectId"]!=owner||!self.profile.is_product_receipt(r))){return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}
   Ok((receipts,subject_display_name))
  });
  // Network work never owns the local commit gate. Keep the existing optional
  // WEATHER/RT receipt semantics and DPAPI stores; only their HTTP phase moves.
  let has_root=self.profile.extended_catalog()&&self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.is_some();
  let (weather_results,spot_results)=if result.is_ok()&&has_root {
   tauri::async_runtime::block_on(async {
    let mut weather=Vec::new();let mut spot=Vec::new();
    let reads=["CN","VN"].map(|country|{
     let (client,url)=(client.clone(),format!("{}{}",self.profile.origin,self.profile.catalog_read_endpoint(false)));
     (country,tauri::async_runtime::spawn(async move{
      let weather=crate::weather_resource::response_json(&client,&url,&[("countryCode",country.into())]).await;
      let spot=crate::weather_resource::response_json(&client,&url,&[("countryCode",country.into()),("featureCode","REALTIME_TARIFF".into())]).await;
      (weather,spot.map_err(|e|e.replace("WEATHER_","SPOT_")))
     }))
    });
    for (country,read) in reads {
     let (weather_result,spot_result)=read.await.unwrap_or_else(|_|(Err("WEATHER_NETWORK_UNAVAILABLE".into()),Err("SPOT_NETWORK_UNAVAILABLE".into())));
     weather.push((country,weather_result));spot.push((country,spot_result));
    }
    (weather,spot)
   })
  }else{(Vec::new(),Vec::new())};
  let _gate=self.guard()?;self.current(ticket)?;
  if let Err(error)=&result {
   if matches!(error.as_str(),"LOOPBACK_HTTP_401"|"LOOPBACK_HTTP_403"){self.revoke_knowledge()?;self.revoke_weather()?;self.revoke_spot()?;if product.is_none()&&error=="LOOPBACK_HTTP_401"{self.clear_saved_credential_locked(Some("INVALID"));}}
   else if matches!(error.as_str(),"LOOPBACK_NETWORK_FAILED"|"LOOPBACK_RESPONSE_FAILED"){self.restore_offline_epoch_locked(ticket)?;}
  }let (catalog_receipts,subject_display_name)=result?;
  let saved_expiry=catalog_receipts.iter().filter_map(|r|r["expiresAtEpochSeconds"].as_u64()).min();
  if self.profile.extended_catalog(){
   let weather_root={self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone()};
   if let Some(root)=weather_root{
    let mut receipts=Vec::new();
    for (country,result) in weather_results {
     // Optional weather access is independent of LOAD_POLICY READ. Never mint a receipt.
     if result.as_ref().err().is_some_and(|e|e=="WEATHER_HTTP_403"){self.revoke_weather()?;receipts.clear();break;}
     if result.as_ref().err().is_some_and(|e|crate::weather_resource::network_failure(e)){self.restore_offline_epoch_locked(ticket)?;}
     let receipt=self.weather_result_locked(ticket,result)?;crate::weather_authorization::validate(&receipt,country,crate::weather_authorization::now()?,self.profile)?;receipts.push((country,receipt));
    }
    if receipts.windows(2).any(|pair|pair[0].1["subjectId"]!=pair[1].1["subjectId"]||pair[0].1["expiresAtEpochSeconds"]!=pair[1].1["expiresAtEpochSeconds"]){self.revoke_weather()?;return Err("WEATHER_AUTHORIZATION_SUBJECT_CHANGED".into());}
    for(country,receipt) in receipts{crate::weather_authorization::store(&root,country,&receipt,ticket,self.profile)?;}
   }
  }
  if self.profile.extended_catalog(){let root={self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone()};if let Some(root)=root{
   let mut receipts=Vec::new();
   for (country,result) in spot_results {
    if result.as_ref().err().is_some_and(|e|e=="SPOT_HTTP_401"){self.revoke_knowledge()?;self.revoke_spot()?;self.revoke_weather()?;if product.is_none(){self.clear_saved_credential_locked(Some("INVALID"));}self.epoch.fetch_add(1,Ordering::SeqCst);return Err("LOOPBACK_HTTP_401".into());}
    match result{
     Ok(receipt)=>{if crate::spot_authorization::validate(&receipt,country,crate::spot_authorization::now()?,self.profile).is_ok(){receipts.push((country,receipt));}else{crate::spot_authorization::revoke_country(&root,country)?;}},
     Err(error) if error=="SPOT_HTTP_403"=>crate::spot_authorization::revoke_country(&root,country)?,
     Err(error) if error.contains("NETWORK")||error.contains("UNAVAILABLE")=>self.restore_offline_epoch_locked(ticket)?,
     Err(_)=>crate::spot_authorization::revoke_country(&root,country)?,
    }
   }
   if receipts.windows(2).any(|pair|pair[0].1["subjectId"]!=pair[1].1["subjectId"]||pair[0].1["expiresAtEpochSeconds"]!=pair[1].1["expiresAtEpochSeconds"]){self.revoke_spot()?;}
   else{for(country,receipt) in receipts{crate::spot_authorization::store(&root,country,&receipt,ticket,self.profile)?;}}
  }}
  if self.profile.extended_catalog(){
   let now=crate::weather_authorization::now()?;
   if let Some(receipt)=catalog_receipts.first().filter(|_|self.supports_offline_knowledge()){
    crate::platform_knowledge::revoke_if_incompatible(self.credential_vault.as_ref(),self.profile,receipt,now)?;
   }
   *self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=Some(CatalogReadContext{epoch:ticket,last_seen:now,receipts:catalog_receipts,subject_display_name});
  }
  *self.state.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?=Some(client);
  if remember==Some(true){
   if let Some(expiry)=saved_expiry{
    let saved=crate::weather_authorization::now().and_then(|at|crate::loopback_credential_store::SavedCredential::encode(self.profile,&secret,expiry,at))
     .and_then(|bytes|self.credential_vault.write(&crate::loopback_credential_store::target(self.profile),&bytes));
    if saved.is_err(){self.clear_saved_credential_locked(Some("SAVE_FAILED"));}
   }else{self.clear_saved_credential_locked(Some("EXPIRY_UNAVAILABLE"));}
  }
  self.status_locked()
 }
 /// One client for every read without a sign-in, so that the next read finds the connection still open.
 fn anonymous_client()->Result<reqwest::Client,String>{
  static CLIENT:std::sync::OnceLock<reqwest::Client>=std::sync::OnceLock::new();
  if let Some(client)=CLIENT.get(){return Ok(client.clone());}
  let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
   .resolve("localhost",std::net::SocketAddr::from(([127,0,0,1],18302)))
   .timeout(Duration::from_secs(15)).build().map_err(|_|"LOOPBACK_CLIENT_FAILED")?;
  Ok(CLIENT.get_or_init(||client).clone())
 }
 async fn read_profile_json(&self, client: &reqwest::Client, url: String) -> Result<Value, String> {
  self.profile.read_json(client, url).await
 }
 async fn entry(&self)->Result<Value,String>{
  // Never send the credential to profile discovery, or to an Admin session route.
  let client=Self::anonymous_client()?;
  get_json(&client,format!("{}/api/v1/acceptance/entry",self.profile.origin)).await
 }
 async fn probe(&self,client:&reqwest::Client,scope:&ContentScope)->Result<(),String>{
  self.profile.validate_scope(scope)?;
  let value=get_json(client,format!("{}/api/v1/catalog-data/status?{}",self.profile.origin,scope.query()?)).await?;
  // A PENDING artifact is not a missing tariff or an authentication failure.
  if !matches!(value["status"].as_str(),Some("READY"|"PENDING"|"BUILDING"|"FAILED"|"STALE")) {return Err("LOOPBACK_STATUS_INVALID".into());}
  Ok(())
 }
 // CatalogAccess callers hold guard across authorization and their local operation.
 fn authorize_locked(&self,scope:&ContentScope)->Result<(),String>{
  if self.profile.extended_catalog() {return self.authorize_local_read(scope).map(|_|());}
  self.profile.validate_scope(scope)?;let (ticket,client)=self.lease()?;
  self.result_locked(ticket,tauri::async_runtime::block_on(async {
   self.profile.check_entry(&self.entry().await?)?;self.probe(&client,scope).await
  }))
 }
 fn authorize_local_read(&self,scope:&ContentScope)->Result<String,String>{
  self.profile.validate_scope(scope)?;
  self.authorize_local_features(&scope.country_code,&scope.feature_codes)
 }
 fn authorize_local_features(&self,country:&str,features:&[String])->Result<String,String>{
  let(ticket,_)=self.lease()?;
  let at=crate::weather_authorization::now()?;
  let mut cached=self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?;
  let context=cached.as_mut().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?;
  if context.epoch!=ticket{return Err("LOOPBACK_STALE_OPERATION".into());}
  if at<context.last_seen{return Err("CATALOG_READ_CLOCK_ROLLBACK".into());}
  let mut subject=None;
  for feature in features {
   let receipt=context.receipts.iter().find(|r|r["countryCode"]==country&&r["featureCode"]==*feature).ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?;
   crate::catalog_update::validate_read_receipt(receipt,self.profile,country,feature,at)?;
   let id=receipt["subjectId"].as_str().ok_or("CATALOG_READ_AUTHORIZATION_INVALID")?;
   if subject.as_ref().is_some_and(|prior:&String|prior!=id){return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}
   subject=Some(id.to_owned());
  }
  context.last_seen=at;
  subject.ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED".into())
 }
 pub(crate) fn authorize_products(&self,country:&str)->Result<(),String>{if !["CN","VN"].contains(&country){return Err("PRODUCT_COUNTRY_REQUIRED".into());}self.authorize_local_features(country,&["PRODUCT_CATALOG".into()])?;Ok(())}
 pub(crate) fn formal_context_epoch(&self,country:&str,expected:Option<u64>)->Result<u64,String>{
  self.authorize_products(country)?;let(ticket,_)=self.lease()?;
  if expected.is_some_and(|old|old!=ticket){return Err("LOOPBACK_STALE_OPERATION".into());}Ok(ticket)
 }
 pub(crate) fn project_formal_epoch(&self,country:&str,sample:bool,expected:Option<u64>)->Result<u64,String>{
  if !sample{return self.formal_context_epoch(country,expected);}
  if country!="CN"||!self.profile.is_product_https()||self.portable_additions.is_none(){return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}
  let ticket=self.epoch.load(Ordering::SeqCst);
  if expected.is_some_and(|prior|prior!=ticket){return Err("LOOPBACK_STALE_OPERATION".into());}
  Ok(ticket)
 }
 pub(crate) fn data_recognition_release_cached(&self,path:&std::path::Path,country:&str,release:&str)->Result<Value,String>{
  crate::data_recognition::scope(country,None)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let _gate=self.guard()?;self.authorize_products(country)?;let db=crate::working_draft::open_initialized_database(path)?;
  crate::data_recognition::read_release(&db,country,release)
 }
 pub(crate) fn data_recognition_cached(&self,path:&std::path::Path,country:&str,project:&str,_refresh:bool)->Result<Value,String>{
  crate::data_recognition::scope(country,Some(project))?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  // No network I/O under the catalog mutex. Each explicit entry checks the
  // authoritative small head, while unchanged full rules stay local.
  let(ticket,client,previous)={let _gate=self.guard()?;self.authorize_products(country)?;
   let db=crate::working_draft::open_initialized_database(path)?;let prior=crate::data_recognition::read(&db,country,project)?;let(t,c)=self.lease()?;(t,c,prior)};
  let url=format!("{}/api/v2/system/data-recognition-plugin?countryCode={country}&projectType={project}",self.profile.origin);
  let head_url=format!("{}/api/v2/system/data-recognition-plugin/head?countryCode={country}&projectType={project}",self.profile.origin);
  let h=match self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000))){
   Err(error) if error=="LOOPBACK_NETWORK_FAILED"&&self.portable_additions.is_some()&&previous.is_some()=>{
    let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;return Ok(previous.unwrap());
   }
   result=>result?,
  };
  let value=if let Some(old)=previous.as_ref().filter(|old|crate::data_recognition::head(old)==h){old.clone()}else{
   let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&url),1_048_576)))?;
   crate::data_recognition::validate_current(country,project,&value)?;
   if crate::data_recognition::head(&value)!=h{return Err("DATA_RECOGNITION_SOURCE_CHANGED".into());}value};
  let after=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000)))?;
  if after!=h{return Err("DATA_RECOGNITION_SOURCE_CHANGED".into());}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;
  let db=crate::working_draft::open_initialized_database(path)?;crate::data_recognition::install(&db,country,project,previous.as_ref(),&value)?;
  crate::data_recognition::read(&db,country,project)?.ok_or_else(||"DATA_RECOGNITION_NOT_INSTALLED".into())
 }
 pub(crate) fn financial_capability_release_cached(&self,path:&std::path::Path,country:&str,release:&str)->Result<Value,String>{
  crate::financial_capability::scope(country,None)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let (ticket,client)={
   let _gate=self.guard()?;
   self.authorize_products(country)?;
   let db=crate::working_draft::open_initialized_database(path)?;
   match crate::financial_capability::read_release(&db,country,release){
    Ok(row)=>return Ok(row),
    Err(error) if error=="FINANCIAL_CAPABILITY_RELEASE_NOT_INSTALLED"=>self.lease()?,
    Err(error)=>return Err(error),
   }
  };
  let url=format!("{}/api/v2/system/financial-capability/releases/{release}?countryCode={country}",self.profile.origin);
  let response=tauri::async_runtime::block_on(update_http_json(client.get(url),1_048_576));
  let value=self.result(ticket,response)?;
  let _gate=self.guard()?;
  self.current(ticket)?;
  self.authorize_products(country)?;
  let db=crate::working_draft::open_initialized_database(path)?;
  crate::financial_capability::install_release(&db,country,release,&value)
 }
 pub(crate) fn financial_capability_cached(&self,path:&std::path::Path,country:&str,_refresh:bool)->Result<Value,String>{
  crate::financial_capability::scope(country,None)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  // No network I/O under the catalog mutex. Each explicit entry checks the
  // authoritative small head, while unchanged full rules stay local.
  let(ticket,client,previous)={let _gate=self.guard()?;self.authorize_products(country)?;
   let db=crate::working_draft::open_initialized_database(path)?;let prior=crate::financial_capability::read(&db,country)?;let(t,c)=self.lease()?;(t,c,prior)};
  let url=format!("{}/api/v2/system/financial-capability?countryCode={country}",self.profile.origin);
  let head_url=format!("{}/api/v2/system/financial-capability/head?countryCode={country}",self.profile.origin);
  let h=match self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000))){
   Err(error) if error=="LOOPBACK_NETWORK_FAILED"&&self.portable_additions.is_some()&&previous.is_some()=>{
    let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;return Ok(previous.unwrap());
   }
   result=>result?,
  };
  let value=if let Some(old)=previous.as_ref().filter(|old|crate::financial_capability::head(old)==h){old.clone()}else{
   let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&url),1_048_576)))?;
   crate::financial_capability::validate_current(country,&value)?;
   if crate::financial_capability::head(&value)!=h{return Err("FINANCIAL_CAPABILITY_SOURCE_CHANGED".into());}value};
  let after=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000)))?;
  if after!=h{return Err("FINANCIAL_CAPABILITY_SOURCE_CHANGED".into());}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;
  let db=crate::working_draft::open_initialized_database(path)?;
  let bundled=self.portable_additions.as_ref().and_then(|bundle|bundle.plugins.get(country)).map(|plugin|&plugin.financial);
  crate::financial_capability::install_from_server(&db,country,previous.as_ref(),&value,bundled)?;
  crate::financial_capability::read(&db,country)?.ok_or_else(||"FINANCIAL_CAPABILITY_NOT_INSTALLED".into())
 }
 pub(crate) fn optimization_plugin_cached(&self,path:&std::path::Path,country:&str,refresh:bool)->Result<Value,String>{
  crate::optimization_plugin::scope(country,None)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  // No network I/O under the catalog mutex. Each explicit entry checks the
  // authoritative small head, while unchanged full rules stay local.
  let(ticket,client,previous)={let _gate=self.guard()?;self.authorize_products(country)?;
   let db=crate::working_draft::open_initialized_database(path)?;let prior=crate::optimization_plugin::read(&db,country)?;let(t,c)=self.lease()?;(t,c,prior)};
  if !refresh{if let Some(prior)=previous.as_ref(){return Ok(prior.clone());}}
  let url=format!("{}/api/v2/system/optimization-plugin?countryCode={country}",self.profile.origin);
  let head_url=format!("{}/api/v2/system/optimization-plugin/head?countryCode={country}",self.profile.origin);
  let h=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000)))?;
  let value=if let Some(old)=previous.as_ref().filter(|old|crate::optimization_plugin::head(old)==h){old.clone()}else{
   let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&url),1_048_576)))?;
   crate::optimization_plugin::validate_current(country,&value)?;
   if crate::optimization_plugin::head(&value)!=h{return Err("OPTIMIZATION_PLUGIN_SOURCE_CHANGED".into());}value};
  let after=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(&head_url),32_000)))?;
  if after!=h{return Err("OPTIMIZATION_PLUGIN_SOURCE_CHANGED".into());}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;
  let db=crate::working_draft::open_initialized_database(path)?;crate::optimization_plugin::install(&db,country,previous.as_ref(),&value)?;
  crate::optimization_plugin::read(&db,country)?.ok_or_else(||"OPTIMIZATION_PLUGIN_NOT_INSTALLED".into())
 }
 pub(crate) fn simulation_preset_release_cached(&self,path:&std::path::Path,country:&str,category:&str,release:&str)->Result<Value,String>{
  crate::simulation_presets::scope(country,category,None)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let _gate=self.guard()?;self.authorize_products(country)?;
  let db=crate::working_draft::open_initialized_database(path)?;
  crate::simulation_presets::read_release(&db,country,category,release)
 }
 pub(crate) fn coupled_parameter_suite_release_cached(&self,path:&std::path::Path,country:&str,project:&str,release:&str)->Result<Value,String>{
  crate::coupled_parameter_suite::scope(country,project)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let _gate=self.guard()?;self.authorize_products(country)?;self.authorize_local_features(country,&["GEO_GRID".into()])?;
  let db=crate::working_draft::open_initialized_database(path)?;
  let pair=crate::coupled_parameter_suite::read_release(&db,country,release)?;
  crate::coupled_parameter_suite::validate_pair(country,project,&pair)?;Ok(pair)
 }
 pub(crate) fn coupled_parameter_suite_cached(&self,path:&std::path::Path,country:&str,project:&str,refresh:bool)->Result<Value,String>{
  let mut trace=ReadTrace::new("COUPLED_SUITE");
  crate::coupled_parameter_suite::scope(country,project)?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client,previous)={let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("authorization",||self.authorize_products(country))?;trace.step("authorization",||self.authorize_local_features(country,&["GEO_GRID".into()]))?;
   let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;let old=trace.step("database_head",||crate::coupled_parameter_suite::head(&db,country,project))?;
   if !refresh&&old.as_ref().is_some_and(|h|!h["coupledSuiteStatus"].is_null()){let value=trace.step("database_read",||crate::coupled_parameter_suite::read(&db,country,project));trace.finish(value.is_ok());return value;}
   let(ticket,client)=trace.step("lease",||self.lease())?;(ticket,client,old)};
  let url=format!("{}/api/v2/system/coupled-parameter-suites?countryCode={country}&projectType={project}",self.profile.origin);
  let response=trace.step("http_current",||tauri::async_runtime::block_on(update_http_json(client.get(&url),2_000_000)));
  let value=trace.step("response_recheck",||self.result(ticket,response))?;
  trace.step("validation",||crate::coupled_parameter_suite::validate_current(country,project,&value))?;
  let response=trace.step("http_confirmation",||tauri::async_runtime::block_on(update_http_json(client.get(&url),2_000_000)));
  let after=trace.step("confirmation_recheck",||self.result(ticket,response))?;
  if after!=value{return Err("COUPLED_PARAMETER_SUITE_SOURCE_CHANGED".into());}
  let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("epoch_recheck",||self.current(ticket))?;trace.step("authorization",||self.authorize_products(country))?;trace.step("authorization",||self.authorize_local_features(country,&["GEO_GRID".into()]))?;
  let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
  trace.step("database_install",||crate::coupled_parameter_suite::install(&db,country,project,previous.as_ref(),&value))?;
  let value=trace.step("database_read",||crate::coupled_parameter_suite::read(&db,country,project));trace.finish(value.is_ok());value
 }
 pub(crate) fn simulation_presets_cached(&self,path:&std::path::Path,country:&str,category:&str,project:&str,refresh:bool)->Result<Value,String>{
  let mut trace=ReadTrace::new(match category{"PV_FORMAL_DEFAULTS"=>"PV_FORMAL_DEFAULTS","CABLE_LOSS_PROFILE"=>"CABLE_LOSS_PROFILE",_=>"OTHER_PRESET"});
  crate::simulation_presets::scope(country,category,Some(project))?;
  if !self.profile.extended_catalog(){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let(ticket,client,previous)={let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("authorization",||self.authorize_products(country))?;
   let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;let old=trace.step("database_head",||crate::simulation_presets::head(&db,country,category,project))?;
   if !refresh&&old.is_some(){let value=trace.step("database_read",||crate::simulation_presets::read_current(&db,country,category,project));trace.finish(value.is_ok());return value;}
   let(ticket,client)=trace.step("lease",||self.lease())?;(ticket,client,old)};
  let url=format!("{}/api/v2/system/simulation-presets",self.profile.origin);
  // All query atoms were closed-enum/ISO checked above, matching existing
  // clients without enabling another reqwest feature or changing the lockfile.
  let current_url=format!("{url}?countryCode={country}&category={category}&projectType={project}");
  let response=trace.step("http_current",||tauri::async_runtime::block_on(update_http_json(client.get(&current_url),8*1024*1024)));
  let current=trace.step("response_recheck",||self.result(ticket,response))?;
  trace.step("validation",||crate::simulation_presets::validate_snapshot(country,category,project,&current))?;
  let mut dependencies=Vec::new();
  if category=="PV_FORMAL_DEFAULTS"{
   let mut required=std::collections::BTreeSet::new();
   for row in current["items"].as_array().unwrap(){let p=&row["configuration"]["parameters"];
    for segment in p["includedCableSegments"].as_array().unwrap(){required.insert(p[if segment=="DC"{"baselineDcProfileReleaseId"}else{"baselineAcProfileReleaseId"}].as_str().unwrap().to_owned());}}
   for id in required{
    let missing={let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
     trace.step("database_dependency_read",||match crate::simulation_presets::read_release(&db,country,"CABLE_LOSS_PROFILE",&id){Ok(_)=>Ok(false),Err(code)if code=="SIMULATION_PRESETS_RELEASE_NOT_INSTALLED"=>Ok(true),Err(error)=>Err(error)})?};
    if missing{
     let response=trace.step("http_dependency",||tauri::async_runtime::block_on(update_http_json(client.get(format!("{url}/releases/{id}?countryCode={country}&category=CABLE_LOSS_PROFILE")),8*1024*1024)));
     let row=trace.step("dependency_recheck",||self.result(ticket,response))?;
     trace.step("dependency_validation",||crate::simulation_presets::validate_record(country,"CABLE_LOSS_PROFILE",&row,true))?;
     if row["releaseId"]!=id{return Err("SIMULATION_PRESETS_BASELINE_REFERENCE_INVALID".into());}dependencies.push(row);
    }
   }
  }
  // Pins can be historical; the current selection itself must still be the
  // same platform snapshot before the one atomic local install. No retry/fallback.
  let response=trace.step("http_confirmation",||tauri::async_runtime::block_on(update_http_json(client.get(&current_url),8*1024*1024)));
  let after=trace.step("confirmation_recheck",||self.result(ticket,response))?;
  if after!=current{return Err("SIMULATION_PRESETS_SOURCE_CHANGED".into());}
  let _gate=trace.step("catalog_gate",||self.guard())?;trace.step("epoch_recheck",||self.current(ticket))?;trace.step("authorization",||self.authorize_products(country))?;
  let db=trace.step("database_open",||crate::working_draft::open_initialized_database(path))?;
  trace.step("database_install",||crate::simulation_presets::install_current(&db,country,category,project,previous.as_ref(),&current,&dependencies))?;
  let value=trace.step("database_read",||crate::simulation_presets::read_current(&db,country,category,project));trace.finish(value.is_ok());value
 }
 pub(crate) fn wind_parameters_cached(&self,path:&std::path::Path,country:&str,product:&str,regions:&[String])->Result<Value,String>{
  self.wind_parameters_read(path,country,product,regions,false)
 }
 pub(crate) fn wind_parameters_read(&self,path:&std::path::Path,country:&str,product:&str,regions:&[String],refresh:bool)->Result<Value,String>{
  let(ticket,client)={let _guard=self.guard()?;self.authorize_products(country)?;crate::wind_parameters::validate_query(country,product,regions)?;
   let db=crate::working_draft::open_initialized_database(path)?;
   if !refresh&&crate::wind_parameters::head(&db,country)?.is_some(){return crate::wind_parameters::query(&db,country,product,regions);}self.lease()?};
  let head=self.wind_head(ticket,&client,country)?;let update=self.stage_wind(path,country,ticket,&client,&head)?;
  let _guard=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;
  let mut db=crate::working_draft::open_initialized_database(path)?;
  let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
  crate::wind_parameters::apply(&tx,&update)?;tx.commit().map_err(|e|e.to_string())?;
  crate::wind_parameters::query(&db,country,product,regions)
 }
 fn wind_head(&self,ticket:u64,client:&reqwest::Client,country:&str)->Result<Value,String>{
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/wind-parameters/head?countryCode={country}",self.profile.origin)),1024)))?;
  crate::wind_parameters::validate_head(country,&value)?;Ok(value)
 }
 fn stage_wind(&self,path:&std::path::Path,country:&str,ticket:u64,client:&reqwest::Client,target:&Value)->Result<crate::wind_parameters::StagedUpdate,String>{
  crate::wind_parameters::validate_head(country,target)?;
  let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::wind_parameters::head(&db,country)?};
  let mut after=previous.as_ref().and_then(|p|p["windRevision"].as_i64()).unwrap_or(0);let end=target["windRevision"].as_i64().unwrap();let mut rows=vec![];
  if after>end{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  while after<end{
   let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/wind-parameters/changes?countryCode={country}&afterRevision={after}&throughRevision={end}&limit=200",self.profile.origin)),4_000_000)))?;
   if page.as_object().is_none_or(|o|o.len()!=5)||page["countryCode"]!=country||page["revision"]!=end{return Err("WIND_PARAMETERS_RESPONSE_INVALID".into());}
   let items=page["items"].as_array().filter(|v|v.len()<=200).ok_or("WIND_PARAMETERS_RESPONSE_INVALID")?;
   let next=page["nextRevision"].as_i64().filter(|n|*n>after&&*n<=end).ok_or("WIND_PARAMETERS_RESPONSE_INVALID")?;
   if page["hasMore"].as_bool()!=Some(next<end)||rows.len()+items.len()>10000{return Err("WIND_PARAMETERS_RESPONSE_INVALID".into());}
   let mut last=after;for row in items{if row.as_object().is_none_or(|o|o.len()!=3){return Err("WIND_PARAMETERS_RESPONSE_INVALID".into());}
    last=row["revision"].as_i64().filter(|n|*n>last&&*n<=next).ok_or("WIND_PARAMETERS_RESPONSE_INVALID")?;
    if !row["record"].is_null(){crate::wind_parameters::validate_record(country,&row["record"])?;if row["record"]["parameterId"]!=row["parameterId"]{return Err("WIND_PARAMETERS_RESPONSE_INVALID".into());}}
   }
   if last!=next{return Err("WIND_PARAMETERS_RESPONSE_INVALID".into());}rows.extend(items.iter().cloned());after=next;
  }
  if self.wind_head(ticket,client,country)?!=*target{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  Ok(crate::wind_parameters::StagedUpdate{country:country.into(),previous,head:target.clone(),rows})
 }
 pub(crate) fn initialize_products(&self,path:&std::path::Path,country:&str)->Result<(),String>{
   // Cold product and scene readers share one bootstrap. Never hold the
   // catalogue commit guard or a SQLite transaction while awaiting HTTP.
   let generation=self.epoch.load(Ordering::SeqCst);
   let _initialization=self.product_initialization.lock().map_err(|_|"LOOPBACK_STATE_LOCKED")?;
  let(ticket,client,previous,installed,methods_previous,metadata_previous)={let _guard=self.guard()?;self.current(generation)?;self.authorize_products(country)?;let db=crate::working_draft::open_initialized_database(path)?;let installed=crate::product_catalog::installed(&db)?;let methods=crate::scene_methods::state(&db,country)?;let metadata=crate::scene_library::metadata_state(&db)?;if installed&&methods.is_some()&&metadata["installed"]==true{return Ok(());}let(ticket,client)=self.lease()?;(ticket,client,crate::product_catalog::head(&db)?,installed,methods,metadata)};
  let staged=if !installed||metadata_previous["installed"]!=true{let head=self.product_head(ticket,&client,country)?;Some(self.stage_products(path,country,ticket,&client,&head)?)}else{None};
  let methods=if methods_previous.is_none(){let head=self.method_head(ticket,&client,country)?;Some(self.stage_methods(path,country,ticket,&client,&head)?)}else{None};
  let _guard=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;let mut db=crate::working_draft::open_initialized_database(path)?;
  let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
  if crate::product_catalog::head(&tx)?!=previous||crate::product_catalog::installed(&tx)?!=installed||crate::scene_methods::state(&tx,country)?!=methods_previous||crate::scene_library::metadata_state(&tx)?!=metadata_previous{return Err("PRODUCT_UPDATE_CONFLICT".into());}
  if let Some(staged)=staged{crate::product_catalog::apply_platform_in_transaction(&tx,previous["productRevision"].as_i64().unwrap(),staged.head["productRevision"].as_i64().unwrap(),&staged.items,staged.head["sceneRevision"].as_i64().unwrap(),&staged.scenes)?;if let Some(metadata)=staged.metadata{crate::scene_library::apply_metadata_in_transaction(&tx,&metadata.previous,metadata.revision,&metadata.references,&metadata.changes)?;}}
  if let Some(methods)=methods{crate::scene_methods::apply(&tx,&methods)?;}
  tx.commit().map_err(|e|e.to_string())
 }
 fn method_head(&self,ticket:u64,client:&reqwest::Client,country:&str)->Result<Value,String>{
  let result=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/product-scenes/methods/head?countryCode={country}",self.profile.origin)),1024)));
  match result{
   Ok(head)=>{crate::scene_methods::validate_head(country,&head)?;Ok(json!({"countryCode":country,"support":"SUPPORTED","methodRevision":head["methodRevision"]}))},
   Err(e)if matches!(e.as_str(),"LOOPBACK_HTTP_404"|"LOOPBACK_HTTP_501")=>Ok(json!({"countryCode":country,"support":"UNSUPPORTED"})),
   Err(e)=>Err(e),
  }
 }
 fn stage_methods(&self,path:&std::path::Path,country:&str,ticket:u64,client:&reqwest::Client,target:&Value)->Result<crate::scene_methods::StagedUpdate,String>{
  crate::scene_methods::validate_observation(country,target)?;
  let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::scene_methods::state(&db,country)?};
  let mut rows=vec![];
  if target["support"]=="SUPPORTED"{
   let mut after=previous.as_ref().and_then(|s|s["methodRevision"].as_i64()).unwrap_or(0);let end=target["methodRevision"].as_i64().unwrap();
   if after>end{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
   while after<end{
    if rows.len()>=10000{return Err("SCENE_METHODS_UPDATE_TOO_LARGE".into());}
    let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/product-scenes/methods/changes?countryCode={country}&afterRevision={after}&throughRevision={end}&limit=200",self.profile.origin)),2_000_000)))?;
    if page.as_object().is_none_or(|o|o.len()!=5)||page["countryCode"]!=country||page["revision"]!=end{return Err("SCENE_METHODS_RESPONSE_INVALID".into());}
    let items=page["items"].as_array().filter(|v|v.len()<=200).ok_or("SCENE_METHODS_RESPONSE_INVALID")?;
    let next=page["nextRevision"].as_i64().filter(|n|*n>after&&*n<=end).ok_or("SCENE_METHODS_RESPONSE_INVALID")?;
    let more=page["hasMore"].as_bool().ok_or("SCENE_METHODS_RESPONSE_INVALID")?;
    if more!=(next<end){return Err("SCENE_METHODS_RESPONSE_INVALID".into());}
    let mut last=after;for row in items{let at=row["revision"].as_i64().filter(|n|*n>last&&*n<=next).ok_or("SCENE_METHODS_RESPONSE_INVALID")?;crate::scene_methods::validate_record(country,&row["record"])?;last=at;}
    if last!=next{return Err("SCENE_METHODS_RESPONSE_INVALID".into());}rows.extend(items.iter().cloned());after=next;
   }
   if self.method_head(ticket,client,country)?!=*target{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  }
  Ok(crate::scene_methods::StagedUpdate{country:country.into(),previous,head:target.clone(),rows})
 }
 pub(crate) fn ai_lease(&self)->Result<(u64,reqwest::Client),String>{self.lease()}

 pub(crate) async fn ai_request(&self, operation:&str, data:Option<Value>, file:Option<(String,Vec<u8>)>)->Result<Value,String>{
  self.ai_request_with_lease(self.ai_lease()?,operation,data,file).await
 }

 pub(crate) async fn ai_request_with_lease(
  &self, lease:(u64,reqwest::Client), operation:&str, data:Option<Value>, file:Option<(String,Vec<u8>)>,
 )->Result<Value,String>{
  self.metered_ai_request(lease, operation, data, file, None).await
 }

 pub(crate) async fn metered_ai_request(
  &self, (ticket,client):(u64,reqwest::Client), operation:&str, data:Option<Value>, file:Option<(String,Vec<u8>)>,
  account_token:Option<reqwest::header::HeaderValue>,
 )->Result<Value,String>{
  self.current(ticket)?;
  let path=match operation {
   "status"=>"status", "rules"=>"rules", "chat"=>"chat", "knowledge/check"=>"knowledge/check", "bill"=>"bill", "load"=>"load",
   "bill-archive-review"=>"bill-archive-review",
   "site-visual-status"=>"site-visual-status", "site-recognize"=>"site-recognize", "site-render"=>"site-render",
   _=>return Err("AI_OPERATION_INVALID".into()),
  };
  // The private staging candidate is reached through a loopback-only SSH forward.
  let origin=if option_env!("YHC_DESKTOP_ISOLATED_ACCEPTANCE").is_some() && path=="chat" {
   match data.as_ref().and_then(|body|body["task"].as_str()) {
    _ if option_env!("YHC_DESKTOP_AI_CONTINUITY_CHECK").is_some() => "http://127.0.0.1:18373",
    Some("STORAGE_ASSESSMENT" | "PROJECT_COMPANY_LOOKUP" | "PROPOSAL_COPY") => "http://127.0.0.1:18368",
    _ => self.profile.origin,
   }
  } else { self.profile.origin };
  let url=format!("{origin}/api/v2/ai/{path}");
  let request=if let Some((mime,bytes))=file {
   client.post(url).header(reqwest::header::CONTENT_TYPE,mime).body(bytes)
  } else if let Some(body)=data {client.post(url).json(&body)} else {client.get(url)};
  let request = match account_token {
   Some(token) if matches!(operation, "chat" | "knowledge/check" | "bill" | "bill-archive-review" | "load" | "site-recognize" | "site-render") =>
    request.header("x-yhc-consumption-session", token),
   _ => request,
  };
  let response=async {
   let render=operation=="site-render";
   let max_bytes=if render{8*1024*1024+512}else{256*1024};
   let mut response=request.timeout(Duration::from_secs(if render{55}else if operation=="bill"{140}else{48})).send().await.map_err(|_|"AI_NETWORK_FAILED")?;
   let status=response.status();
   let source_points_low=operation=="chat"&&response.headers().get("x-yhc-source-points-low").is_some_and(|value|value=="1");
   let mut bytes=Vec::new();
   while let Some(chunk)=response.chunk().await.map_err(|_|"AI_NETWORK_FAILED")? {
    if bytes.len().saturating_add(chunk.len())>max_bytes{return Err("AI_RESPONSE_INVALID".into());}
    bytes.extend_from_slice(&chunk);
   }
   if matches!(status.as_u16(),401|403){
    if status.as_u16()==401 && serde_json::from_slice::<Value>(&bytes).ok().is_some_and(|value|value["detail"]=="ACCOUNT_SESSION_REQUIRED"){
     return Err("ACCOUNT_SESSION_REQUIRED".into());
    }
    return Err(format!("LOOPBACK_HTTP_{}",status.as_u16()));
   }
   let mut value:Value=serde_json::from_slice(&bytes).map_err(|_|"AI_RESPONSE_INVALID")?;
   if !status.is_success(){
    let code=value["detail"].as_str().filter(|s|matches!(*s,"SOURCE_POINTS_INSUFFICIENT"|"BILLING_UNAVAILABLE")||(s.starts_with("AI_")&&s.len()<64&&s.bytes().all(|b|b.is_ascii_uppercase()||b==b'_')));
    return Err(code.unwrap_or("AI_REQUEST_FAILED").into());
   }
   if source_points_low {
    if let Some(answer)=value.as_object_mut(){answer.insert("sourcePointsLow".into(),true.into());}
   }
   Ok(value)
  }.await;
  self.result(ticket,response)
 }

 /// One request of the assistant. A step answers in lines while it is written; everything else answers at once.
 pub(crate) async fn assistant_request(
  &self, (ticket,client):(u64,reqwest::Client), request_id:&str, body:Value, token:Option<reqwest::header::HeaderValue>, mut heard:impl FnMut(String),
 )->Result<Value,String>{
  use crate::assistant::{safe_code,unless_stopped,Heard,Lines};
  self.current(ticket)?;
  let mut request=client.post(format!("{}/api/v2/ai/chat",self.profile.origin)).json(&body).timeout(Duration::from_secs(100));
  if let Some(token)=token{request=request.header("x-yhc-consumption-session",token);}
  let response=async {
   let mut response=unless_stopped(request_id,request.send()).await?.map_err(|_|"AI_NETWORK_FAILED")?;
   let status=response.status();
   let streamed=status.is_success()&&response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).is_some_and(|v|v.starts_with("application/x-ndjson"));
   let low=response.headers().get("x-yhc-source-points-low").is_some_and(|value|value=="1");
   let (mut lines,mut whole)=(Lines::default(),Vec::new());
   while let Some(piece)=unless_stopped(request_id,response.chunk()).await?.map_err(|_|"AI_NETWORK_FAILED")? {
    if !streamed{
     if whole.len()+piece.len()>256*1024{return Err("AI_RESPONSE_INVALID".into());}
     whole.extend_from_slice(&piece);continue;
    }
    self.current(ticket)?;
    for item in lines.add(&piece)?{match item{Heard::Text(text)=>heard(text),Heard::Done(done)=>return Ok(done)}}
   }
   if streamed{return Err("AI_NETWORK_FAILED".into());}
   let value:Value=serde_json::from_slice(&whole).unwrap_or(Value::Null);
   if matches!(status.as_u16(),401|403)&&value["detail"]!="ACCOUNT_SESSION_REQUIRED"{return Err(format!("LOOPBACK_HTTP_{}",status.as_u16()));}
   if !status.is_success(){return Err(safe_code(value["detail"].as_str().unwrap_or("")).into());}
   let mut value=value;
   let Some(answer)=value.as_object_mut() else{return Err("AI_RESPONSE_INVALID".into())};
   if low{answer.insert("sourcePointsLow".into(),true.into());}
   Ok(value)
  }.await;
  self.result(ticket,response)
 }

 fn read_bundled_basic_knowledge(&self)->Result<Option<Value>,String>{
  let Some(mut snapshot)=crate::knowledge_bundle::basic()? else{return Ok(None)};
  // A GEO_GRID session alone never authorizes login knowledge. Only a previous
  // successful knowledge authorization can read the immutable basic fallback.
  let projection=crate::knowledge_bundle_contract::projection_fingerprint(&snapshot)?;
  let Some(expiry)=crate::platform_knowledge::basic_bundle_access_until(self.credential_vault.as_ref(),self.profile,crate::weather_authorization::now()?,&projection)? else{
   return if self.project_session().is_ok(){Ok(None)}else{Err("KNOWLEDGE_AUTHORIZATION_REQUIRED".into())};
  };
  snapshot["accessUntil"]=json!(expiry);Ok(Some(snapshot))
 }
 pub(crate) async fn read_platform_knowledge(
  &self, path: &std::path::Path, refresh: bool,
 ) -> Result<Option<Value>, String> {
  if !refresh {
   if self.knowledge_denied.load(Ordering::SeqCst){return Err("KNOWLEDGE_AUTHORIZATION_DENIED".into());}
   let _gate = self.guard()?;
   if self.knowledge_denied.load(Ordering::SeqCst){return Err("KNOWLEDGE_AUTHORIZATION_DENIED".into());}
   if self.supports_offline_knowledge() {
    let now = crate::weather_authorization::now()?;
    return match crate::platform_knowledge::read_authorized(path, self.credential_vault.as_ref(), self.profile, now) {
     Ok(snapshot) => Ok(Some(snapshot)),
     Err(error) if error=="KNOWLEDGE_AUTHORIZATION_REQUIRED" && (crate::knowledge_bundle::enabled()||self.project_session().is_ok()) => self.read_bundled_basic_knowledge(),
     Err(error) => Err(error),
    };
   }
   self.project_session()?;
   let cached=crate::platform_knowledge::read(path,self.profile.origin)?;
   return if cached.is_some(){Ok(cached)}else{self.read_bundled_basic_knowledge()};
  }
  let _refresh=self.knowledge_refresh.lock().await;
  let ticket = self.project_session()?;
  let (current, client) = self.lease()?;
  if current != ticket { return Err("LOOPBACK_STALE_OPERATION".into()); }
  let url = format!("{}/api/v2/knowledge/snapshot", self.profile.origin);
  let response = knowledge_json(client.get(url), path, self.profile.origin).await;
  let _gate = self.guard()?;
  self.current(ticket)?;
  if response.as_ref().err().is_some_and(|error| matches!(error.as_str(), "LOOPBACK_HTTP_401" | "LOOPBACK_HTTP_403")) {
   let revoke_access = if response.as_ref().is_err_and(|error| error == "LOOPBACK_HTTP_403") {
    self.knowledge_denied.store(true,Ordering::SeqCst);
    crate::platform_knowledge::deny_access(self.credential_vault.as_ref(),self.profile)
   } else { Ok(()) };
   let denial = self.result_locked(ticket, response.map(|(snapshot, _)| snapshot));
   // A local cache I/O error must not hide the authorization denial.
   let _ = crate::platform_knowledge::revoke(path, self.profile.origin);
   revoke_access?;
   return denial.map(Some);
  }
  let (mut snapshot, tag) = self.result_locked(ticket, response)?;
  self.project_session()?;
  crate::platform_knowledge::save_tagged(path, self.profile.origin, &snapshot, tag.as_deref())?;
  if self.supports_offline_knowledge() {
   let receipt = self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.as_ref()
    .and_then(|context|context.receipts.iter().find(|row|row["countryCode"]=="CN"&&row["featureCode"]=="GEO_GRID"))
    .cloned().ok_or("KNOWLEDGE_AUTHORIZATION_REQUIRED")?;
   let expiry = crate::platform_knowledge::install_access(
    self.credential_vault.as_ref(), self.profile, receipt, &snapshot, crate::weather_authorization::now()?,
   )?;
   snapshot["accessUntil"] = json!(expiry);
  }
  self.knowledge_denied.store(false,Ordering::SeqCst);
  Ok(Some(snapshot))
 }
 pub(crate) async fn read_public_platform_knowledge(
  &self, path: &std::path::Path, refresh: bool,
 ) -> Result<Option<Value>, String> {
  let key = format!("{}#{}", self.profile.origin,if crate::knowledge_bundle::enabled(){"live-public-knowledge"}else{"public-knowledge"});
  if !refresh {
   let _gate = self.guard()?;
   let cached = crate::platform_knowledge::read(path, &key)?;
   if cached.as_ref().is_some_and(|snapshot| snapshot["audience"] != "GUEST") {
    return Err("KNOWLEDGE_PUBLIC_PROJECTION_INVALID".into());
   }
   return if cached.is_some(){Ok(cached)}else{crate::knowledge_bundle::public()};
  }
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/knowledge/public-snapshot", self.profile.origin);
  let (snapshot, tag) = knowledge_json(client.get(url), path, &key).await?;
  if snapshot["audience"] != "GUEST" {
   return Err("KNOWLEDGE_PUBLIC_PROJECTION_INVALID".into());
  }
  let _gate = self.guard()?;
  crate::platform_knowledge::save_tagged(path, &key, &snapshot, tag.as_deref())?;
  Ok(Some(snapshot))
 }
 pub(crate) async fn read_knowledge_image(&self,path:&std::path::Path,article_id:&str,article_version:u64,size:&str)->Result<Vec<u8>,String>{
  let public=self.read_public_platform_knowledge(path,false).await?;
  if let Some((image,true))=public.as_ref().and_then(|snapshot|crate::knowledge_images::declared(snapshot,article_id,article_version,size).ok()){
   if let Some(bytes)=crate::site_content::read(&image[1..]){return Ok(bytes);}
   return crate::knowledge_images::fetch(Self::anonymous_client()?.get(format!("{}{}",self.profile.origin,image))).await;
  }
  let generation=self.knowledge_generation();
  let snapshot=self.read_platform_knowledge(path,false).await?.ok_or("KNOWLEDGE_IMAGE_AUTHORIZATION_REQUIRED")?;
  let (image,public)=crate::knowledge_images::declared(&snapshot,article_id,article_version,size)?;
  let kept=match crate::site_content::read(&image[1..]){Some(bytes)=>Some(bytes),None=>crate::knowledge_basic_media::image(&snapshot,article_id,article_version,&image)?};
  if let Some(bytes)=kept{
   let confirmed=self.read_platform_knowledge(path,false).await?.ok_or("KNOWLEDGE_IMAGE_AUTHORIZATION_REQUIRED")?;
   if self.knowledge_generation()!=generation||crate::knowledge_images::declared(&confirmed,article_id,article_version,size)?.0!=image{return Err("LOOPBACK_STALE_OPERATION".into());}
   return Ok(bytes);
  }
  if public{return crate::knowledge_images::fetch(Self::anonymous_client()?.get(format!("{}{}",self.profile.origin,image))).await;}
  let ticket=self.project_session()?;
  let (current,client)=self.lease()?;if current!=ticket{return Err("LOOPBACK_STALE_OPERATION".into());}
  let response=crate::knowledge_images::fetch(client.get(format!("{}{}",self.profile.origin,image)).header("x-yhc-article-id",article_id).header("x-yhc-article-version",article_version.to_string())).await;
  self.result(ticket,response)
 }
 pub(crate) async fn read_declared_knowledge_media(&self,path:&std::path::Path,id:&str,version:u64,relative:&str)->Result<(Vec<u8>,String),String>{
  let ticket=self.project_session()?;let(current,client)=self.lease()?;if current!=ticket{return Err("LOOPBACK_STALE_OPERATION".into());}
  let snapshot=self.read_platform_knowledge(path,false).await?.ok_or("KNOWLEDGE_AUTHORIZATION_REQUIRED")?;
  let expected=crate::knowledge_basic_media::declared_demo_media(&snapshot,id,version,relative)?;
  let mut response=client.get(format!("{}/knowledge-v2/{relative}",self.profile.origin)).header("x-yhc-article-id",id).header("x-yhc-article-version",version.to_string()).send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
  let status=response.status();
  if !status.is_success(){return self.result(ticket,Err(format!("LOOPBACK_HTTP_{}",status.as_u16())));}
  let mime=response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim();
  if mime!=expected && !(expected=="text/javascript"&&mime=="application/javascript"){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  if response.content_length().is_some_and(|n|n>3*1024*1024){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
  let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?{if bytes.len()+chunk.len()>3*1024*1024{return Err("KNOWLEDGE_MEDIA_INVALID".into());}bytes.extend_from_slice(&chunk);}
  let result=self.result(ticket,Ok((bytes,expected)))?;
  let confirmed=self.read_platform_knowledge(path,false).await?.ok_or("KNOWLEDGE_AUTHORIZATION_REQUIRED")?;
  crate::knowledge_basic_media::declared_demo_media(&confirmed,id,version,relative)?;Ok(result)
 }
 pub(crate) fn knowledge_generation(&self)->u64{self.epoch.load(Ordering::SeqCst)}
 pub(crate) async fn read_desktop_home_info(&self, country: &str) -> Result<Value, String> {
  if !matches!(country, "CN" | "VN") { return Err("DESKTOP_HOME_INFO_COUNTRY_REQUIRED".into()); }
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/system/desktop-home-info?countryCode={country}", self.profile.origin);
  update_http_json(client.get(url), 16_384).await
 }
 /// The base map this website set up, or null. The same for everybody.
 pub(crate) async fn read_map_source(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  update_http_json(client.get(format!("{}/api/v2/system/map-source", self.profile.origin)), 4_096).await
 }
 /// 天地图 turned down map pictures. The website tells its administrators once a day; nothing about the user is sent.
 pub(crate) async fn report_map_refused(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  update_http_json(client.post(format!("{}/api/v2/system/map-source/refused", self.profile.origin)), 4_096).await
 }
 /// Counters of everything the admin publishes. They say that something changed, never what it is,
 /// so they need no sign-in; the content itself still goes through each authorized read.
 pub(crate) async fn read_publication_heads(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/sync/heads", self.profile.origin);
  update_http_json(client.get(url), 16_384).await
 }
 /// Names, sizes and digests of the pictures, 3D files and lessons of the website (`site_content.rs`).
 pub(crate) async fn site_content_list(&self)->Result<Vec<crate::site_content::Listed>,String>{
  let(ticket,client)=self.lease()?;
  let response=update_http_json(client.get(format!("{}{}",self.profile.origin,crate::site_content::PATH)),8*1024*1024).await;
  let mut value=self.result(ticket,response)?;
  serde_json::from_value(value["files"].take()).map_err(|_|"SITE_CONTENT_INVALID".into())
 }
 pub(crate) async fn site_content_files(&self,files:&[crate::site_content::Listed])->Result<Vec<u8>,String>{
  let(ticket,client)=self.lease()?;
  let size=files.iter().map(|file|file.size_bytes as usize).sum::<usize>();
  let body=json!({"files":files.iter().map(|file|file.sha256.as_str()).collect::<Vec<_>>()});
  let response=async{
   let mut response=client.post(format!("{}{}",self.profile.origin,crate::site_content::PATH)).json(&body).timeout(Duration::from_secs(900)).send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
   if !response.status().is_success(){return Err(format!("LOOPBACK_HTTP_{}",response.status().as_u16()));}
   let mut bytes=Vec::with_capacity(size);
   while let Some(chunk)=response.chunk().await.map_err(|_|"LOOPBACK_RESPONSE_FAILED")?{
    if bytes.len()+chunk.len()>size{return Err("SITE_CONTENT_INVALID".into());}
    bytes.extend_from_slice(&chunk);
   }
   Ok(bytes)
  }.await;
  self.result(ticket,response)
 }
 /// The published 3D models, scene names and rendering settings; the same for everybody.
 pub(crate) async fn read_models_3d(&self) -> Result<Value, String> {
  let answer = self.fetch_models_3d().await;
  if answer.is_err() {
   if let Some(value) = crate::site_content::installed_file("models-3d/current.json").and_then(|bytes| serde_json::from_slice(&bytes).ok()) { return Ok(value); }
  }
  answer
 }
 async fn fetch_models_3d(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/models-3d", self.profile.origin);
  update_http_json(client.get(url), 4 * 1024 * 1024).await
 }
 /// One published model or its picture. A file never changes under its name.
 pub(crate) async fn read_model_3d_file(&self, file: &str) -> Result<Vec<u8>, String> {
  if file.len() != 32 || !file.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
   return Err("MODEL_3D_FILE_INVALID".into());
  }
  if let Some(bytes) = crate::site_content::read(&format!("models-3d/files/{file}")) { return Ok(bytes); }
  let url = format!("{}/api/v2/models-3d/files/{file}", self.profile.origin);
  let mut response = Self::anonymous_client()?.get(url).timeout(Duration::from_secs(90)).send().await
   .map_err(|_| "LOOPBACK_NETWORK_FAILED")?;
  if !response.status().is_success() { return Err(format!("LOOPBACK_HTTP_{}", response.status().as_u16())); }
  let mut bytes = Vec::new();
  while let Some(chunk) = response.chunk().await.map_err(|_| "LOOPBACK_RESPONSE_FAILED")? {
   if bytes.len() + chunk.len() > 6 * 1024 * 1024 { return Err("MODEL_3D_FILE_TOO_LARGE".into()); }
   bytes.extend_from_slice(&chunk);
  }
  Ok(bytes)
 }
 /// What somebody without an account may use; it is the same for every visitor.
 pub(crate) async fn read_visitor_access(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/account/access?client=desktop", self.profile.origin);
  update_http_json(client.get(url), 65_536).await
 }
 /// The part of the map that is open to somebody without an account. The caller has checked `tail`.
 pub(crate) async fn read_visitor_energy_map(&self, tail: &str) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}{}{tail}?client=desktop", self.profile.origin, crate::product_account::ENERGY_MAP);
  update_http_json(client.get(url), crate::product_account::ENERGY_MAP_MAX).await
 }
 /// The version on the public download page and what is new in it; the same for everybody.
 pub(crate) async fn read_update_notice(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/system/update-notice", self.profile.origin);
  update_http_json(client.get(url), 32_768).await
 }
 pub(crate) async fn read_login_announcement(&self) -> Result<Value, String> {
  let (ticket, client) = self.lease()?;
  let url = format!("{}/api/v2/system/login-announcement", self.profile.origin);
  let response = update_http_json(client.get(url), 160_000).await;
  self.result(ticket, response)
 }
 pub(crate) async fn read_platform_contact(&self,country:&str)->Result<Value,String>{
  if !["CN","VN"].contains(&country){return Err("PLATFORM_CONTACT_COUNTRY_REQUIRED".into());}
  let (ticket,client)=self.lease()?;
  let url=format!("{}/api/v2/system/platform-contact?countryCode={country}",self.profile.origin);
  let response=update_http_json(client.get(url).header("x-yhc-platform-contact-contract","2"),3_000_000).await;
  self.result(ticket,response)
 }
 pub(crate) async fn read_wechat_support(&self) -> Result<Value, String> {
  let client = Self::anonymous_client()?;
  let url = format!("{}/api/v2/system/platform-contact/wechat-support", self.profile.origin);
  update_http_json(client.get(url), 40_000).await
   .map_err(|error| format!("WECHAT_SUPPORT_READ_FAILED:{error}"))
 }
 pub(crate) async fn read_proposal_catalog(&self,country:&str)->Result<Value,String>{
  if !["CN","VN"].contains(&country){return Err("PROPOSAL_COUNTRY_REQUIRED".into());}
  let (ticket,client)=self.lease()?;
  let url=format!("{}/api/v2/proposal-catalog?countryCode={country}",self.profile.origin);
  let response=update_http_json(client.get(url),16*1024*1024).await;
  match self.result(ticket,response){
   Err(error) if error=="LOOPBACK_NETWORK_FAILED"=>{
    let _gate=self.guard()?;self.current(ticket)?;self.authorize_products(country)?;
    self.portable_additions.as_ref().and_then(|a|a.proposal_templates.get(country)).cloned().ok_or(error)
   }
   result=>result,
  }
 }
 pub(crate) fn sample_proposal_catalog(&self,country:&str)->Result<Value,String>{
  self.portable_additions.as_ref().and_then(|data|data.proposal_templates.get(country)).cloned()
   .ok_or_else(||"PROJECT_SAMPLE_DATA_UNAVAILABLE".into())
 }
 pub(crate) fn sample_load_configuration(&self,country:&str,kind:&str,year:Option<u16>)->Result<Value,String>{
  let plugin=self.portable_additions.as_ref().and_then(|data|data.plugins.get(country)).ok_or("PROJECT_SAMPLE_DATA_UNAVAILABLE")?;
  let value=match year{Some(y)=>plugin.load_calendars.get(&y),None=>plugin.load.get(kind)}.ok_or("PROJECT_SAMPLE_DATA_UNAVAILABLE")?;
  crate::load_policy::validate_platform_response(value,kind,country,year)?;
  Ok(value.clone())
 }
 pub(crate) fn sample_tariff_data(&self,country:&str,region:Option<&str>)->Result<Value,String>{
  let tariff=self.portable_additions.as_ref().and_then(|data|data.tariffs.get(country)).ok_or("PROJECT_SAMPLE_DATA_UNAVAILABLE")?;
  match region{
   Some(region)=>tariff.mechanisms.get(region).cloned().ok_or_else(||"PROJECT_SAMPLE_DATA_UNAVAILABLE".into()),
   None=>Ok(tariff.rules.clone()),
  }
 }
 fn product_head(&self,ticket:u64,client:&reqwest::Client,country:&str)->Result<Value,String>{let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/products/head?countryCode={country}",self.profile.origin)),1024)))?;crate::catalog_update::validate_independent_head("PRODUCT_CATALOG",country,&value)?;Ok(value)}
 fn stage_products(&self,path:&std::path::Path,country:&str,ticket:u64,client:&reqwest::Client,target:&Value)->Result<crate::product_catalog::StagedUpdate,String>{
  crate::catalog_update::validate_independent_head("PRODUCT_CATALOG",country,target)?;let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::product_catalog::head(&db)?};
  let mut after=previous["productRevision"].as_i64().ok_or("PRODUCT_UPDATE_INVALID")?;let end=target["productRevision"].as_i64().unwrap();let scene_after=previous["sceneRevision"].as_i64().ok_or("PRODUCT_UPDATE_INVALID")?;let scene_end=target["sceneRevision"].as_i64().unwrap();if after>end||scene_after>scene_end{return Err("PRODUCT_UPDATE_CONFLICT".into());}let mut items=vec![];
  while after<end{if items.len()>=10000{return Err("PRODUCT_UPDATE_TOO_LARGE".into());}let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/products/changes?countryCode={country}&afterRevision={after}&throughRevision={end}&limit=200",self.profile.origin)),8_000_000)))?;
   let rows=page["items"].as_array().filter(|r|r.len()<=200).ok_or("PRODUCT_UPDATE_INVALID")?;let next=page["nextRevision"].as_i64().filter(|n|*n>after&&*n<=end).ok_or("PRODUCT_UPDATE_INVALID")?;let more=page["hasMore"].as_bool().ok_or("PRODUCT_UPDATE_INVALID")?;
   if page["revision"]!=end||more!=(next<end){return Err("PRODUCT_UPDATE_INVALID".into());}
   let mut last=after;for row in rows{let at=row["revision"].as_i64().filter(|n|*n>last&&*n<=next).ok_or("PRODUCT_UPDATE_INVALID")?;last=at;}if more&&last!=next{return Err("PRODUCT_UPDATE_INVALID".into());}items.extend(rows.iter().cloned());after=next;
  }
  let scenes=if scene_after<scene_end{let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/product-scenes/changes?countryCode={country}&afterRevision={scene_after}",self.profile.origin)),2_000_000)))?;if page["revision"]!=scene_end{return Err("PRODUCT_UPDATE_CONFLICT".into());}page["items"].as_array().filter(|r|r.len()<=1000).ok_or("PRODUCT_UPDATE_INVALID")?.clone()}else{vec![]};
  let metadata=self.stage_scene_metadata(path,country,ticket,client,scene_end)?;
  if self.product_head(ticket,client,country)?!=*target{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}Ok(crate::product_catalog::StagedUpdate{previous,head:target.clone(),items,scenes,metadata})
 }
 fn stage_scene_metadata(&self,path:&std::path::Path,country:&str,ticket:u64,client:&reqwest::Client,end:i64)->Result<Option<crate::scene_library::StagedMetadata>,String>{
  let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::scene_library::metadata_state(&db)?};
  let mut after=previous["revision"].as_i64().ok_or("SCENE_UPDATE_INVALID")?;
  if after>end{return Err("SCENE_UPDATE_CONFLICT".into());}
  if previous["installed"]==true&&after==end{return Ok(None);}
  let mut references=vec![];let mut total=None;let mut offset=0;
  loop{
   let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/product-scenes?countryCode={country}&projection=reference&throughRevision={end}&limit=200&offset={offset}",self.profile.origin)),2_000_000)))?;
   if page.as_object().is_none_or(|o|o.len()!=3)||page["revision"]!=end{return Err("SCENE_UPDATE_INVALID".into());}
   let count=page["total"].as_i64().filter(|n|(0..=1000).contains(n)).ok_or("SCENE_UPDATE_INVALID")?;
   if total.is_some_and(|old|old!=count){return Err("SCENE_UPDATE_INVALID".into());}total=Some(count);
   let rows=page["items"].as_array().filter(|r|r.len()<=200).ok_or("SCENE_UPDATE_INVALID")?;
   offset+=rows.len() as i64;if offset>count||rows.is_empty()&&offset<count{return Err("SCENE_UPDATE_INVALID".into());}
   references.extend(rows.iter().cloned());if offset==count{break;}
  }
  let mut changes=vec![];
  while after<end{
   if changes.len()>=10000{return Err("SCENE_UPDATE_TOO_LARGE".into());}
   let page=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/product-scenes/changes?countryCode={country}&projection=configuration&afterRevision={after}&throughRevision={end}&limit=200",self.profile.origin)),2_000_000)))?;
   if page.as_object().is_none_or(|o|o.len()!=4)||page["revision"]!=end{return Err("SCENE_UPDATE_INVALID".into());}
   let rows=page["items"].as_array().filter(|r|r.len()<=200).ok_or("SCENE_UPDATE_INVALID")?;
   let next=page["nextRevision"].as_i64().filter(|n|*n>after&&*n<=end).ok_or("SCENE_UPDATE_INVALID")?;
   let more=page["hasMore"].as_bool().ok_or("SCENE_UPDATE_INVALID")?;
   if more!=(next<end){return Err("SCENE_UPDATE_INVALID".into());}
   let mut last=after;for row in rows{last=row["revision"].as_i64().filter(|n|*n>last&&*n<=next).ok_or("SCENE_UPDATE_INVALID")?;}
   if more&&last!=next{return Err("SCENE_UPDATE_INVALID".into());}changes.extend(rows.iter().cloned());after=next;
  }
  Ok(Some(crate::scene_library::StagedMetadata{previous,revision:end,references,changes}))
 }
 pub fn sync(&self,origin:&str,scope:&ContentScope,path:&std::path::Path)->Result<catalog_package::PackageIdentity,String>{
  if origin!=self.profile.origin{return Err("LOOPBACK_ORIGIN_REFUSED".into());}
  self.profile.validate_scope(scope)?;let(ticket,client)=self.lease()?;
  let current={let db=crate::working_draft::open_initialized_database(path)?;catalog_package::active_identity(&db)?};
  let package=self.result(ticket,tauri::async_runtime::block_on(async{
   self.profile.check_entry(&self.entry().await?)?;
   catalog_package::fetch_loopback_package(self.profile.origin,current.as_ref(),scope,&client).await
  }))?;
  let _gate=self.guard()?;self.current(ticket)?;
  // Recheck revocation after downloading, immediately before installation/return.
  self.authorize_locked(scope)?;self.current(ticket)?;
  match package{Some(p)=>{let mut db=crate::working_draft::open_initialized_database(path)?;catalog_package::verify_and_install_package(&mut db,&p.manifest,&p.chunks)},None=>current.ok_or("CATALOG_NO_INSTALLED_PACKAGE".into())}
 }
 // Only explicit document opens call this. Hold no commit lock during HTTP.
 // The returned guard pins the verified account while the caller checks the active local row.
 pub(crate) fn tariff_notice_detail(&self, scope: &ContentScope, release_id: &str)
     -> Result<(std::sync::MutexGuard<'_, ()>, Value), String> {
     let id = uuid::Uuid::parse_str(release_id).map_err(|_|"TARIFF_SOURCE_INVALID")?;
     let (ticket, client, _) = self.update_lease(scope)?;
     let request = client.get(format!(
         "{}/api/v1/catalog/tou-plans/{id}?projection=business-1&publicNotice=verify-v1", self.profile.origin))
         .timeout(std::time::Duration::from_secs(8));
     let reply = tauri::async_runtime::block_on(update_http_json(request, 512 * 1024));
     let guard = self.guard()?;
     let value = self.result_locked(ticket, reply)?;
     self.authorize_local_read(scope)?;
     Ok((guard, value))
 }
 fn update_lease(&self,scope:&ContentScope)->Result<(u64,reqwest::Client,crate::catalog_update::UpdateContext),String>{
  let _gate=self.guard()?;
  if !self.profile.extended_catalog(){return Err("CATALOG_UPDATE_ENVIRONMENT_UNAVAILABLE".into());}
  let subject=self.authorize_local_read(scope)?;let(ticket,client)=self.lease()?;
  Ok((ticket,client,crate::catalog_update::UpdateContext{environment:self.profile.environment.into(),origin:self.profile.origin.into(),subject_id:subject,scope:scope.clone()}))
 }
 pub fn update_bootstrap(&self,path:&std::path::Path,scope:&ContentScope)->Result<Value,String>{
  let(ticket,client,context)=self.update_lease(scope)?;
  let result=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/update-settings?countryCode={}",self.profile.origin,scope.country_code)),1024*1024)));
  let settings=match result {
   Ok(value)=>Some(serde_json::from_value::<crate::catalog_update::UpdateSettings>(value).map_err(|_|"CATALOG_UPDATE_SETTINGS_INVALID")?),
   Err(error) if matches!(error.as_str(),"LOOPBACK_NETWORK_FAILED"|"LOOPBACK_RESPONSE_FAILED"|"LOOPBACK_HTTP_503")=>None,
   // result() already revokes the session on 401. Preserve that signal for the UI.
   Err(error)=>return Err(error),
  };
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  let mut db=crate::working_draft::open_initialized_database(path)?;
  if let Some(settings)=settings {crate::catalog_update::save_update_settings(&mut db,&context,&settings)?;}
  let state=crate::catalog_update::read_update_state(&db,&context)?;
  Ok(json!({"context":{"key":context.key()?,"sessionEpoch":ticket},"settings":state.settings,"lastSuccessfulCheckMs":state.last_successful_check_ms,"changedCategories":state.changed_categories,"methodSupport":crate::scene_methods::state(&db,&scope.country_code)?.map(|s|s["support"].clone())}))
 }
 pub(crate) fn query_catalog(&self,path:&std::path::Path,scope:&ContentScope,query:&crate::catalog_query_cache::Query)->Result<crate::catalog_query_cache::Entry,String>{
  let mut timing=crate::price_read_timing::Trace::start(crate::price_read_timing::operation(&query.catalog_type,false));
  let result=self.query_catalog_profiled(path,scope,query,&mut timing);
  timing.finish(result.is_ok());result
 }
 pub(crate) fn query_catalog_local(&self,path:&std::path::Path,scope:&ContentScope,query:&crate::catalog_query_cache::Query)->Result<crate::catalog_query_cache::Entry,String>{
  let query=crate::catalog_query_cache::normalized(query,scope)?;
  let(ticket,_client,context)=self.update_lease(scope)?;
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  let db=crate::working_draft::open_initialized_database(path)?;
  crate::catalog_query_cache::read_current(&db,&context,&query)?.ok_or_else(||"CATALOG_LOCAL_DATA_REQUIRED".into())
 }
 pub(crate) fn query_catalog_profiled(&self,path:&std::path::Path,scope:&ContentScope,query:&crate::catalog_query_cache::Query,timing:&mut crate::price_read_timing::Trace)->Result<crate::catalog_query_cache::Entry,String>{
  use crate::price_read_timing::Stage;
  timing.begin(Stage::Normalize);
  let query=crate::catalog_query_cache::normalized(query,scope)?;
  timing.begin(Stage::Authorize);
  let(ticket,client,context)=self.update_lease(scope)?;
  // A hit uses the original unexpired READ context, never a scheduled network
  // check. The gate prevents logout/country-session races around the local read.
  timing.begin(Stage::Guard);
  {let _gate=self.guard()?;timing.begin(Stage::Authorize);self.current(ticket)?;self.authorize_local_read(scope)?;
   timing.begin(Stage::Open);
   let db=crate::working_draft::open_initialized_database(path)?;
   timing.begin(Stage::Cache); // SQL + JSON + existing validation; not pure SQL timing.
   if let Some(entry)=crate::catalog_query_cache::read_current(&db,&context,&query)?{timing.cache_hit();timing.records(entry.response["items"].as_array().map_or(usize::from(!entry.response["record"].is_null()),Vec::len));return Ok(entry);}
  }
  let head_url=format!("{}/api/v1/catalog-data/updates/check?{}&projection=business-1",self.profile.origin,scope.query()?);
  timing.begin(Stage::CheckBefore);timing.network_request();
  let before=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(&head_url).json(&json!({"installedHeads":{}})),1024*1024)))?;
  crate::catalog_update::read_check_response(before.clone(),scope)?;
  timing.begin(Stage::Fetch);timing.network_request();
  let response=self.fetch_catalog_response(ticket,&client,scope,&query)?;
  timing.begin(Stage::CheckAfter);timing.network_request();
  let after=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(head_url).json(&json!({"installedHeads":{}})),1024*1024)))?;
  timing.begin(Stage::Guard);
  let _gate=self.guard()?;timing.begin(Stage::Authorize);self.current(ticket)?;self.authorize_local_read(scope)?;
  timing.begin(Stage::Open);
  let mut db=crate::working_draft::open_initialized_database(path)?;
  // No success-clock write, global active-package mutation or national body fetch.
  timing.begin(Stage::Store);
  let result=crate::catalog_query_cache::store_current(&mut db,&context,&query,&before,response,&after);
  if let Ok(entry)=&result{timing.records(entry.response["items"].as_array().map_or(usize::from(!entry.response["record"].is_null()),Vec::len));}result
 }
 fn fetch_catalog_response(&self,ticket:u64,client:&reqwest::Client,scope:&ContentScope,query:&crate::catalog_query_cache::Query)->Result<Value,String>{
  let response=if query.navigation {
   let mut url=reqwest::Url::parse(&format!("{}/api/v2/catalog/geo-grid/options",self.profile.origin)).map_err(|_|"CATALOG_QUERY_SCOPE_INVALID")?;
   url.query_pairs_mut().append_pair("countryCode",&scope.country_code).append_pair("businessMonth",&query.month);
   self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),2_000_000)))?
  }else if query.catalog_type=="geo-grid" {
   let catalog_type=query.dimensions.get("catalogType").and_then(Value::as_str).unwrap_or("tou-plans");
   let url=format!("{}/api/v2/catalog/geo-grid/resolve?catalogType={catalog_type}&includeNavigation=false&projection=business-1",self.profile.origin);
   // Do not request an explicit target: that would allow an arbitrary descendant
   // membership to replace the exact selected administrative location.
   let payload=json!({"contractVersion":"2.0.0","countryCode":scope.country_code,"businessMonth":query.month,
    "scope":{"scopeType":scope.scope_type,"ownerOemId":scope.owner_oem_id},"provinceObjectId":query.dimensions["provinceObjectId"],
    "cityObjectId":query.dimensions.get("cityObjectId"),"countyObjectId":query.dimensions.get("countyObjectId"),"gridAreaObjectId":null,"priceAreaObjectId":null});
   self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(url).json(&payload),2_000_000)))?
  }else{
  let endpoint=match query.catalog_type.as_str(){"tou-plans"=>"/api/v2/catalog/tou-plans/effective","proxy-tariffs" if query.collection=>"/api/v2/catalog/proxy-tariffs/current","proxy-tariffs"=>"/api/v2/catalog/proxy-tariffs/effective","retail-tou-tariffs" if query.residential()=>"/api/v2/catalog/retail-tou-tariffs/residential/effective","retail-tou-tariffs" if query.collection=>"/api/v2/catalog/retail-tou-tariffs/current","retail-tou-tariffs"=>"/api/v1/catalog/retail-tou-tariffs/effective",_=>return Err("CATALOG_QUERY_CATEGORY_INVALID".into())};
  let mut url=reqwest::Url::parse(&format!("{}{endpoint}",self.profile.origin)).map_err(|_|"CATALOG_QUERY_URL_INVALID")?;
  {let mut params=url.query_pairs_mut();params.append_pair("countryCode",&scope.country_code).append_pair("scopeType",&scope.scope_type).append_pair("priceAreaObjectId",&query.price_area_object_id).append_pair("projection","business-1");
   if let Some(owner)=&scope.owner_oem_id{params.append_pair("ownerOemId",owner);}
   if query.latest_valid_month {params.append_pair("latestValidMonth","true");}
   else {params.append_pair(if query.collection||query.residential(){"businessMonth"}else if query.catalog_type=="tou-plans"{"simulationMonth"}else{"billingPeriod"},&query.month);}
   for(k,v)in &query.dimensions{params.append_pair(k,&v.as_str().map(str::to_owned).unwrap_or_else(||v.to_string()));}
  }
  self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),2_000_000)))?
  };
  Ok(response)
 }
 pub fn check_updates(&self,path:&std::path::Path,scope:&ContentScope,expected_epoch:u64)->Result<Value,String>{
  let(ticket,client,context)=self.update_lease(scope)?;if ticket!=expected_epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  let (heads,consumed,installed_revision)={
   let db=crate::working_draft::open_initialized_database(path)?;
   let (heads,consumed)=crate::catalog_query_cache::consumer_heads(&db,&context)?;
   let revision=catalog_package::scoped_installed_manifest(&db,scope)?.and_then(|manifest|manifest["formalRevision"].as_i64());
   (heads,consumed,revision)
  };
  let url=format!("{}/api/v1/catalog-data/updates/check?{}&projection=business-1",self.profile.origin,scope.query()?);
  let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(url).json(&json!({"installedHeads":heads})),1024*1024)))?;
  let(mut result,target)=crate::catalog_update::read_check_response(value.clone(),scope)?;
  // A channel can temporarily lag the verified catalogue shipped with the app.
  // Ignore older classified heads so independently versioned updates can proceed.
  let older=installed_revision.zip(value["formalRevision"].as_i64()).is_some_and(|(installed,remote)|installed>remote);
  result.changed_categories.retain(|feature|!older&&consumed.contains(feature));
  let observed=self.check_independent_heads(path,&context,ticket,&client)?;
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  let checked_at=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|_|"CATALOG_UPDATE_CLOCK_INVALID")?.as_millis().try_into().map_err(|_|"CATALOG_UPDATE_CLOCK_INVALID")?;
  let mut db=crate::working_draft::open_initialized_database(path)?;
  let applied=crate::catalog_update::independent_heads(&db,&context,true)?;
  let mut pending=crate::catalog_update::independent_heads(&db,&context,false)?;
  for(feature,head)in observed.as_object().ok_or("CATALOG_UPDATE_HEADS_INVALID")?{
   if !self.authorize_independent_locked(&context,feature)?{return Err("CATALOG_READ_AUTHORIZATION_REQUIRED".into());}
   let different=if feature=="PRODUCT_CATALOG"{let(products,methods)=crate::catalog_update::product_observation(&scope.country_code,head)?;let metadata=crate::scene_library::metadata_state(&db)?;crate::product_catalog::head(&db)?!=products||crate::scene_methods::observation(&db,&scope.country_code)?!=methods||crate::wind_parameters::head(&db,&scope.country_code)?!=crate::catalog_update::wind_observation(&scope.country_code,head)?||metadata["installed"]!=true||metadata["revision"]!=products["sceneRevision"]}else if feature=="FINANCIAL_CALCULATION_PLUGIN"{let local=crate::financial_capability::read(&db,&scope.country_code)?;if let Some(local)=local{crate::financial_capability::head(&local)!=*head}else{head["status"]!="MISSING"}}else if feature=="OPTIMIZATION_ANALYSIS_PLUGIN"{let local=crate::optimization_plugin::read(&db,&scope.country_code)?;local.as_ref().map(crate::optimization_plugin::head).as_ref()!=Some(head)&&!(local.is_none()&&head["status"]=="MISSING")}else if feature=="REALTIME_TARIFF"||feature=="LOAD_POLICY"{applied[feature]["contentDigest"]!=head["contentDigest"]}else{applied[feature]!=*head};
   if different{result.changed_categories.push(feature.clone());}pending[feature]=head.clone();
  }
  for feature in crate::catalog_update::read_update_state(&db,&context)?.changed_categories {
   if matches!(feature.as_str(),"REALTIME_TARIFF"|"WEATHER_RESOURCE"|"LOAD_POLICY"|"PRODUCT_CATALOG"|"COUPLED_PARAMETER_SUITE"|"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"|"OPTIMIZATION_ANALYSIS_PLUGIN"|"FINANCIAL_CALCULATION_PLUGIN")&&observed.get(&feature).is_none(){result.changed_categories.push(feature);}
  }
  crate::catalog_update::commit_check_heads(&mut db,&context,ticket,self.epoch.load(Ordering::SeqCst),&result,checked_at,Some(&pending),Some(&value))?;
  Ok(json!({"settings":result.settings,"changedCategories":result.changed_categories,"checkedAtMs":checked_at,"targetPackageId":target,"methodSupport":observed["PRODUCT_CATALOG"]["methods"]["support"].as_str()}))
 }
 fn authorize_independent_locked(&self,context:&crate::catalog_update::UpdateContext,feature:&str)->Result<bool,String>{
  if matches!(feature,"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"){
   if context.scope.scope_type!="GLOBAL"||context.scope.owner_oem_id.is_some(){return Ok(false);}
   let permission=if feature=="PROXY_TARIFF_RULE"{"PROXY_TARIFF"}else{"TOU_PERIOD"};
   if feature=="PROXY_TARIFF_RULE"&&!context.scope.feature_codes.iter().any(|f|f==permission){return Ok(false);}
   return Ok(self.authorize_local_features(&context.scope.country_code,&[permission.into()])?==context.subject_id);
  }
  if matches!(feature,"COUPLED_PARAMETER_SUITE"|"OPTIMIZATION_ANALYSIS_PLUGIN"|"FINANCIAL_CALCULATION_PLUGIN"){return self.authorize_independent_locked(context,"PRODUCT_CATALOG");}
  let country=&context.scope.country_code;
  if feature=="LOAD_POLICY"||feature=="PRODUCT_CATALOG"{
   let has=self.catalog_read.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.as_ref().is_some_and(|c|c.receipts.iter().any(|r|r["countryCode"]==*country&&r["featureCode"]==feature));
   if !has{return Ok(false);}
   if self.authorize_local_features(country,&[feature.into()])?!=context.subject_id{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}return Ok(true);
  }
  let root=self.weather_root.lock().map_err(|_|"LOOPBACK_STATE_FAILED")?.clone();let Some(root)=root else{return Ok(false)};
  let value=match feature{"REALTIME_TARIFF"=>crate::spot_authorization::read(&root,country,self.profile),"WEATHER_RESOURCE"=>crate::weather_authorization::read(&root,country,self.profile),_=>return Err("CATALOG_UPDATE_CATEGORIES_INVALID".into())};
  let(receipt,epoch)=match value{Err(error)if matches!(error.as_str(),"SPOT_AUTHORIZATION_REQUIRED"|"WEATHER_AUTHORIZATION_REQUIRED")=>return Ok(false),other=>other?};
  self.current(epoch)?;if receipt["subjectId"]!=context.subject_id{return Err("CATALOG_READ_AUTHORIZATION_INVALID".into());}Ok(true)
 }
 fn check_independent_heads(&self,path:&std::path::Path,context:&crate::catalog_update::UpdateContext,ticket:u64,client:&reqwest::Client)->Result<Value,String>{
  let country=&context.scope.country_code;let mut requests=vec![];let mut wind_consumed=false;
  {let _gate=self.guard()?;self.current(ticket)?;let db=crate::working_draft::open_initialized_database(path)?;
   for feature in ["MECHANISM_PRICE","ESG_MARKET_REFERENCE","PROXY_TARIFF_RULE"]{
    if (feature=="PROXY_TARIFF_RULE"||!crate::catalog_query_cache::reference_queries(&db,context,feature)?.is_empty())&&self.authorize_independent_locked(context,feature)?{
     let kind=if feature=="PROXY_TARIFF_RULE"{"proxy-tariff-rules"}else{"model-references"};
     requests.push((feature,format!("{}/api/v2/catalog/{kind}/head?countryCode={country}&scopeType=GLOBAL",self.profile.origin),None));
    }
   }
   if self.profile.is_product_https()&&country=="CN"&&self.authorize_independent_locked(context,"FINANCIAL_CALCULATION_PLUGIN")?{requests.push(("FINANCIAL_CALCULATION_PLUGIN",format!("{}/api/v2/system/financial-capability/head?countryCode={country}",self.profile.origin),None));}
   if self.authorize_independent_locked(context,"OPTIMIZATION_ANALYSIS_PLUGIN")?{requests.push(("OPTIMIZATION_ANALYSIS_PLUGIN",format!("{}/api/v2/system/optimization-plugin/head?countryCode={country}",self.profile.origin),None));}
   if self.authorize_independent_locked(context,"COUPLED_PARAMETER_SUITE")?
    &&db.query_row("SELECT EXISTS(SELECT 1 FROM platform_simulation_preset_head WHERE country_code=?1 AND category_code='COUPLED_SIMULATION_PROFILE')",[country],|r|r.get::<_,bool>(0)).map_err(|e|e.to_string())?{
    requests.push(("COUPLED_PARAMETER_SUITE",format!("{}/api/v2/system/coupled-parameter-suites/head?countryCode={country}",self.profile.origin),None));
   }
   if crate::product_catalog::installed(&db)?&&self.authorize_independent_locked(context,"PRODUCT_CATALOG")?{requests.push(("PRODUCT_CATALOG",format!("{}/api/v2/catalog/products/head?countryCode={country}",self.profile.origin),None));wind_consumed=crate::wind_parameters::head(&db,country)?.is_some();}
   if self.authorize_independent_locked(context,"LOAD_POLICY")?{
    let key=self.load_cache_context(country)?;
    if db.query_row("SELECT EXISTS(SELECT 1 FROM platform_load_policy_cache WHERE context_key=?1)",[key],|row|row.get::<_,bool>(0)).map_err(|e|e.to_string())?{
     requests.push(("LOAD_POLICY",format!("{}/api/v2/catalog/load-policy/head?countryCode={country}",self.profile.origin),None));
    }
   }
   if self.authorize_independent_locked(context,"REALTIME_TARIFF")?{
    let mut scope=context.scope.clone();scope.feature_codes=vec!["REALTIME_TARIFF".into()];let key=crate::spot_price::scope_key(&scope)?;
    if db.query_row("SELECT EXISTS(SELECT 1 FROM platform_spot_navigation WHERE scope_key=?1 UNION ALL SELECT 1 FROM platform_spot_month WHERE scope_key=?1)",[key],|row|row.get::<_,bool>(0)).map_err(|e|e.to_string())?{
     requests.push(("REALTIME_TARIFF",format!("{}/api/v2/catalog/realtime-tariffs/head?countryCode={country}&scopeType={}",self.profile.origin,scope.scope_type),None));
    }
   }
   if self.authorize_independent_locked(context,"WEATHER_RESOURCE")?{
    let mut statement=db.prepare("SELECT source_year,relation_business_month FROM weather_resource_distribution WHERE country_code=?1 ORDER BY source_year,relation_business_month").map_err(|e|e.to_string())?;
    let rows=statement.query_map([country],|row|Ok((row.get::<_,i32>(0)?,row.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
    for row in rows{let(year,month)=row.map_err(|e|e.to_string())?;if !(1900..=2200).contains(&year)||!crate::catalog_query_cache::valid_month(&month){return Err("CATALOG_UPDATE_HEADS_INVALID".into());}
     requests.push(("WEATHER_RESOURCE",format!("{}/api/v2/catalog/weather-resources/head?countryCode={country}&year={year}&relationBusinessMonth={month}",self.profile.origin),Some((year,month))));
    }
   }
  }
  let mut heads=json!({});let mut reference_head:Option<Value>=None;
  for(feature,url,weather)in requests{
   let is_reference=matches!(feature,"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE");
   let head=if is_reference&&reference_head.is_some(){reference_head.clone().unwrap()}else{self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(url),2_000_000)))?};
   if is_reference{reference_head=Some(head.clone());}
   crate::catalog_update::validate_independent_head(feature,country,&head)?;
   if let Some((year,month))=weather{
    if head["sourceYear"]!=year||head["relationBusinessMonth"]!=month{return Err("CATALOG_UPDATE_HEADS_INVALID".into());}
    if heads.get(feature).is_none(){heads[feature]=json!({});}heads[feature][format!("{year}/{month}")]=head;
   }else if feature=="PRODUCT_CATALOG"{heads[feature]=json!({"products":head,"methods":self.method_head(ticket,client,country)?});if wind_consumed{heads[feature]["windParameters"]=self.wind_head(ticket,client,country)?;}}else{heads[feature]=head;}
  }
  Ok(heads)
 }
 pub(crate) fn apply_independent_updates(&self,path:&std::path::Path,scope:&ContentScope,expected_epoch:u64)->Result<Vec<String>,String>{
  let(ticket,client,context)=self.update_lease(scope)?;if ticket!=expected_epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  let (changed,pending)={let db=crate::working_draft::open_initialized_database(path)?;
   (crate::catalog_update::read_update_state(&db,&context)?.changed_categories.into_iter().filter(|f|matches!(f.as_str(),"LOAD_POLICY"|"REALTIME_TARIFF"|"WEATHER_RESOURCE"|"PRODUCT_CATALOG"|"COUPLED_PARAMETER_SUITE"|"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"|"OPTIMIZATION_ANALYSIS_PLUGIN"|"FINANCIAL_CALCULATION_PLUGIN")).collect::<Vec<_>>(),crate::catalog_update::independent_heads(&db,&context,false)?)};
  if changed.is_empty(){return Ok(changed);}
  let before=self.check_independent_heads(path,&context,ticket,&client)?;
  for feature in &changed{if !independent_head_same(feature,&scope.country_code,&before[feature],&pending[feature]){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}}
  let country=&scope.country_code;
  let mut load_rows=vec![];let mut load_key=String::new();let mut weather_rows=vec![];let mut spot_rows=vec![];let mut product_update=None;let mut method_update=None;let mut wind_update=None;let mut product_local_previous=None;
  let mut spot_scope=scope.clone();spot_scope.feature_codes=vec!["REALTIME_TARIFF".into()];
  let mut suite_rows=Vec::new();let mut reference_rows=Vec::new();let mut optimization_update=None;let mut financial_update=None;
  for feature in &changed{
   {let _gate=self.guard()?;self.current(ticket)?;if !self.authorize_independent_locked(&context,feature)?{return Err("CATALOG_READ_AUTHORIZATION_REQUIRED".into());}}
   match feature.as_str(){
    "MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"=>{
     let previous={let db=crate::working_draft::open_initialized_database(path)?;
      let queries=if feature=="PROXY_TARIFF_RULE"{vec![crate::catalog_query_cache::reference_query("proxy-tariff-rules",None)?]}else{crate::catalog_query_cache::reference_queries(&db,&context,feature)?};
      queries.into_iter().map(|q|{let prior=crate::catalog_query_cache::read_reference(&db,&context,&q)?;if feature!="PROXY_TARIFF_RULE"&&prior.is_none(){return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}Ok((q,prior))}).collect::<Result<Vec<_>,String>>()?};
     for(q,prior)in previous{let body=self.fetch_reference(ticket,&client,&context,&q)?;
      if body["formalRevision"]!=pending[feature]["formalRevision"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}reference_rows.push((q,prior,body,pending[feature].clone()));}
    },
    "FINANCIAL_CALCULATION_PLUGIN"=>{
     let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::financial_capability::read(&db,country)?};
     let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/financial-capability?countryCode={country}",self.profile.origin)),1_000_000)))?;
     crate::financial_capability::validate_current(country,&value)?;
     if crate::financial_capability::head(&value)!=pending[feature]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
     financial_update=Some((previous,value));
    },
    "OPTIMIZATION_ANALYSIS_PLUGIN"=>{
     let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::optimization_plugin::read(&db,country)?};
     let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/optimization-plugin?countryCode={country}",self.profile.origin)),1_000_000)))?;
     crate::optimization_plugin::validate_current(country,&value)?;
     if crate::optimization_plugin::head(&value)!=pending[feature]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
     optimization_update=Some((previous,value));
    },
    "COUPLED_PARAMETER_SUITE"=>{
     {let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_features(country,&["GEO_GRID".into()])?;}
     crate::coupled_parameter_suite::validate_head(country,&pending[feature])?;
     for project in crate::coupled_parameter_suite::PROJECTS{
      let previous={let db=crate::working_draft::open_initialized_database(path)?;crate::coupled_parameter_suite::head(&db,country,project)?};
      let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/system/coupled-parameter-suites?countryCode={country}&projectType={project}",self.profile.origin)),2_000_000)))?;
      crate::coupled_parameter_suite::validate_current(country,project,&value)?;
      let target=pending[feature]["items"].as_array().unwrap().iter().find(|r|r["projectType"]==project).ok_or("CATALOG_UPDATE_TARGET_CHANGED")?;
      if value["revision"]!=pending[feature]["revision"]||value["status"]!=target["status"]
       ||value["suite"].get("suiteSha256").unwrap_or(&Value::Null)!=&target["suiteSha256"]
       ||value["suite"]["profile"].get("releaseId").unwrap_or(&Value::Null)!=&target["releaseId"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
      suite_rows.push((project,previous,value));
     }
    },
    "PRODUCT_CATALOG"=>{let(products,methods)=crate::catalog_update::product_observation(country,&pending[feature])?;
     let (local,metadata)={let db=crate::working_draft::open_initialized_database(path)?;(crate::product_catalog::head(&db)?,crate::scene_library::metadata_state(&db)?)};
     product_local_previous=Some(local.clone());
     if local!=products||metadata["installed"]!=true||metadata["revision"]!=products["sceneRevision"]{product_update=Some(self.stage_products(path,country,ticket,&client,&products)?);}
     if let Some(methods)=methods{method_update=Some(self.stage_methods(path,country,ticket,&client,&methods)?);}
     else if before[feature]["methods"]["support"]=="UNSUPPORTED"{method_update=Some(self.stage_methods(path,country,ticket,&client,&before[feature]["methods"])?);}
     if let Some(wind)=crate::catalog_update::wind_observation(country,&pending[feature])?{wind_update=Some(self.stage_wind(path,country,ticket,&client,&wind)?);}
    },
    "LOAD_POLICY"=>{
     let previous={let _gate=self.guard()?;load_key=self.load_cache_context(country)?;let db=crate::working_draft::open_initialized_database(path)?;
      let mut statement=db.prepare("SELECT request_key,response_json FROM platform_load_policy_cache WHERE context_key=?1 ORDER BY request_key").map_err(|e|e.to_string())?;
      let rows=statement.query_map([&load_key],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))).map_err(|e|e.to_string())?;rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?};
     for (request,raw)in previous{
      let request:Value=serde_json::from_str(&request).map_err(|_|"LOAD_PLATFORM_CACHE_REQUEST_INVALID")?;
      let kind=request["kind"].as_str().ok_or("LOAD_PLATFORM_CACHE_REQUEST_INVALID")?;
      let year=request["year"].as_u64().map(|v|u16::try_from(v).map_err(|_|"LOAD_PLATFORM_CACHE_REQUEST_INVALID")).transpose()?;
      if request["countryCode"]!=*country{return Err("LOAD_PLATFORM_CACHE_REQUEST_INVALID".into());}
      let prior:Value=serde_json::from_str(&raw).map_err(|_|"LOAD_PLATFORM_CACHE_RESPONSE_INVALID")?;crate::load_policy::validate_platform_response(&prior,kind,country,year)?;
      let endpoint=match kind{"current"=>"current","configurations"=>"configurations","calendar"=>"calendar-preset",_=>return Err("LOAD_PLATFORM_CACHE_REQUEST_INVALID".into())};
      let suffix=year.map(|year|format!("&year={year}")).unwrap_or_default();
      let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.get(format!("{}/api/v2/catalog/load-policy/{endpoint}?countryCode={country}{suffix}",self.profile.origin)),2_000_000)))?;
      crate::load_policy::validate_platform_response(&value,kind,country,year)?;
      validate_load_head_body(&pending[feature],kind,&value)?;
      load_rows.push((kind.to_owned(),year,prior,value));
     }
    },
    "WEATHER_RESOURCE"=>{
     for head in pending[feature].as_object().ok_or("CATALOG_UPDATE_HEADS_INVALID")?.values(){
      crate::catalog_update::validate_independent_head(feature,country,head)?;
      let year=head["sourceYear"].as_i64().ok_or("CATALOG_UPDATE_HEADS_INVALID")? as i32;let month=head["relationBusinessMonth"].as_str().ok_or("CATALOG_UPDATE_HEADS_INVALID")?.to_owned();
      let prior={let db=crate::working_draft::open_initialized_database(path)?;crate::weather_resource::distribution_for_month(&db,country,year,&month)?.ok_or("CATALOG_UPDATE_LOCAL_TARGET_CHANGED")?};
      let value=self.result(ticket,tauri::async_runtime::block_on(crate::weather_resource::distribution_response(
       &client,&format!("{}/api/v2/catalog/weather-resources/distribution",self.profile.origin),
       &[("countryCode",country.clone()),("year",year.to_string()),("relationBusinessMonth",month.clone())],
      )).map_err(|error|if error=="WEATHER_HTTP_401"{"LOOPBACK_HTTP_401".into()}else{error}))?;
      if value["countryCode"]!=*country||value["sourceYear"]!=year||value["relationBusinessMonth"]!=month||value["revision"]!=head["weatherRevision"]{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
      weather_rows.push((year,month,prior,value));
     }
    },
    "REALTIME_TARIFF"=>{
     let paths={
      let db=crate::working_draft::open_initialized_database(path)?;
      let key=crate::spot_price::scope_key(&spot_scope)?;
      let mut statement=db.prepare("SELECT region_ids_json,1 FROM platform_spot_navigation WHERE scope_key=?1 UNION SELECT DISTINCT json_array(region_object_id),0 FROM platform_spot_month WHERE scope_key=?1 AND NOT EXISTS(SELECT 1 FROM platform_spot_navigation n,json_each(n.region_ids_json) r WHERE n.scope_key=?1 AND r.value=platform_spot_month.region_object_id)").map_err(|e|e.to_string())?;
      let rows=statement.query_map([key],|row|Ok((row.get::<_,String>(0)?,row.get::<_,bool>(1)?))).map_err(|e|e.to_string())?
       .collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
      let geo=if rows.iter().any(|(_,known)|!*known){crate::spot_price::read_spot_regions(&db,&spot_scope)?}else{Value::Null};
      let mut paths=Vec::new();
      for (raw,known) in rows{
       let mut chain:Vec<String>=serde_json::from_str(&raw).map_err(|_|"SPOT_QUERY_INVALID")?;
       if !known{
        let current=geo["regions"].as_array().ok_or("SPOT_LOCAL_GEO_REQUIRED")?;
        if !current.iter().any(|row|row["id"]==chain[0]){return Err("SPOT_LOCAL_GEO_SCOPE_MISMATCH".into());}
        while chain.len()<3{
         let parent=current.iter().find(|row|row["id"]==chain.last().unwrap().as_str()).and_then(|row|row["parentId"].as_str());
         let Some(parent)=parent.and_then(|id|current.iter().find(|row|row["id"]==id))else{break;};
         if parent["level"]=="COUNTRY"{break;}
         chain.push(parent["id"].as_str().ok_or("SPOT_QUERY_INVALID")?.into());
        }
       }
       paths.push(chain);
      }
      paths
     };
     for regions in paths{
      let request=crate::spot_price::LibraryRequest{mode:"nodes".into(),country_code:country.clone(),scope:Some(spot_scope.clone()),package_id:None,region_object_ids:regions.clone(),source:"platform".into(),year:None,month:None,node_id:None,expected_release_id:None};
      let params=self.spot_params(&request,true)?;
      let(previous,previous_state)={let db=crate::working_draft::open_initialized_database(path)?;(crate::spot_price::navigation_etag(&db,&spot_scope,&regions)?,crate::spot_price::navigation_state(&db,&spot_scope,&regions)?)};
      let result=tauri::async_runtime::block_on(spot_json(&client,&format!("{}/api/v2/catalog/realtime-tariffs/year",self.profile.origin),&params,previous.as_deref()));
      let response={let _gate=self.guard()?;self.spot_result_locked(ticket,result)?};
      if let Some((payload,_))=&response{
       if payload["countryCode"]!=*country||payload["regionObjectId"]!=regions[0]||payload["year"]!=9998{return Err("SPOT_RESPONSE_INVALID".into());}
       let rows=payload["records"].as_array().ok_or("SPOT_RESPONSE_INVALID")?;
       for row in rows{crate::spot_price::validate_compact_record(row)?;
        let found=pending[feature]["months"].as_array().ok_or("CATALOG_UPDATE_HEADS_INVALID")?.iter().any(|head|head["releaseId"]==row["release"]["releaseId"]&&["nodeId","regionObjectId","billingPeriod","displayName","inputSha256"].iter().all(|key|head[*key]==row["data"][*key]));
        if !found{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
       }
      }
      spot_rows.push((regions,previous,previous_state,response));
     }
    },_=>return Err("CATALOG_UPDATE_CATEGORIES_INVALID".into())
   }
  }
  let after=self.check_independent_heads(path,&context,ticket,&client)?;
  for feature in &changed{if !independent_head_same(feature,country,&after[feature],&pending[feature]){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  for feature in &changed{if !self.authorize_independent_locked(&context,feature)?{return Err("CATALOG_READ_AUTHORIZATION_REQUIRED".into());}}
  if changed.iter().any(|f|f=="COUPLED_PARAMETER_SUITE"){self.authorize_local_features(country,&["GEO_GRID".into()])?;}
  let mut db=crate::working_draft::open_initialized_database(path)?;let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
  for(q,prior,body,head)in &reference_rows{
   if crate::catalog_query_cache::read_reference(&tx,&context,q)?.as_ref()!=prior.as_ref(){return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}
   crate::catalog_query_cache::write_reference(&tx,&context,q,head,body,head)?;
  }
  if product_local_previous.as_ref().is_some_and(|head|crate::product_catalog::head(&tx).as_ref()!=Ok(head)){return Err("PRODUCT_UPDATE_CONFLICT".into());}
  if let Some(update)=product_update{if crate::product_catalog::head(&tx)?!=update.previous{return Err("PRODUCT_UPDATE_CONFLICT".into());}crate::product_catalog::apply_platform_in_transaction(&tx,update.previous["productRevision"].as_i64().unwrap(),update.head["productRevision"].as_i64().unwrap(),&update.items,update.head["sceneRevision"].as_i64().unwrap(),&update.scenes)?;if let Some(metadata)=update.metadata{crate::scene_library::apply_metadata_in_transaction(&tx,&metadata.previous,metadata.revision,&metadata.references,&metadata.changes)?;}}
  if let Some(update)=method_update{crate::scene_methods::apply(&tx,&update)?;}
  if let Some(update)=wind_update{crate::wind_parameters::apply(&tx,&update)?;}
  if let Some((previous,value))=&financial_update{let bundled=self.portable_additions.as_ref().and_then(|bundle|bundle.plugins.get(country)).map(|plugin|&plugin.financial);crate::financial_capability::install_in_transaction(&tx,country,previous.as_ref(),value,bundled)?;}
  if let Some((previous,value))=&optimization_update{crate::optimization_plugin::install_in_transaction(&tx,country,previous.as_ref(),value)?;}
  for(project,previous,value)in &suite_rows{crate::coupled_parameter_suite::install_in_transaction(&tx,country,project,previous.as_ref(),value)?;}
  for(regions,previous,state,_)in &spot_rows{if crate::spot_price::navigation_etag(&tx,&spot_scope,regions)?.as_ref()!=previous.as_ref()||crate::spot_price::navigation_state(&tx,&spot_scope,regions)?!=*state{return Err("SPOT_STALE_NAVIGATION".into());}}
  for(kind,year,prior,value)in &load_rows{crate::load_policy::write_platform_cache(&tx,&load_key,kind,country,*year,Some(prior),value)?;}
  for(year,month,prior,value)in &weather_rows{if crate::weather_resource::distribution_for_month(&tx,country,*year,month)?.as_ref()!=Some(prior){return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}crate::weather_resource::save_distribution(&tx,value)?;}
  for(regions,_,_,response)in &spot_rows{if let Some((payload,etag))=response{let previous=crate::spot_price::navigation_etag(&tx,&spot_scope,regions)?;let state=crate::spot_price::navigation_state(&tx,&spot_scope,regions)?;
   crate::spot_price::write_navigation(&tx,&spot_scope,regions,etag,payload["records"].as_array().ok_or("SPOT_RESPONSE_INVALID")?,previous.as_deref(),&state)?;}}
  for feature in &changed{crate::catalog_update::acknowledge_independent_head(&tx,&context,feature,&pending[feature])?;}
  tx.commit().map_err(|e|e.to_string())?;Ok(changed)
 }
 pub(crate) fn apply_classified_updates(&self,path:&std::path::Path,scope:&ContentScope,expected_epoch:u64,target:&str)->Result<Option<catalog_package::PackageIdentity>,String>{
  let(ticket,client,context)=self.update_lease(scope)?;if ticket!=expected_epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  let (pending,changed,queries,installed)={let db=crate::working_draft::open_initialized_database(path)?;
   let raw:String=db.query_row("SELECT classified_head_json FROM catalog_update_state WHERE context_key=?1",[context.key()?],|r|r.get(0)).map_err(|e|e.to_string())?;
   let pending:Value=serde_json::from_str(&raw).map_err(|_|"CATALOG_UPDATE_HEADS_INVALID")?;
   let changed:Vec<_>=crate::catalog_update::read_update_state(&db,&context)?.changed_categories.into_iter().filter(|f|matches!(f.as_str(),"GEO_GRID"|"TOU_PERIOD"|"PROXY_TARIFF"|"RETAIL_TOU_TARIFF")).collect();
   let mut statement=db.prepare("SELECT request_key FROM catalog_query_cache WHERE context_key=?1 ORDER BY request_key").map_err(|e|e.to_string())?;
   let rows=statement.query_map([context.key()?],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
   let mut queries=vec![];for row in rows{let query:crate::catalog_query_cache::Query=serde_json::from_str(&row.map_err(|e|e.to_string())?).map_err(|_|"CATALOG_QUERY_CACHE_INVALID")?;
    if crate::catalog_query_cache::reference_category(&query.catalog_type).is_some(){continue;}
    if changed.iter().any(|f|query.feature().is_ok_and(|feature|f==feature)){let entry=crate::catalog_query_cache::read(&db,&context,&query)?.ok_or("CATALOG_UPDATE_LOCAL_TARGET_CHANGED")?;queries.push((query,entry));}}
   (pending,changed,queries,catalog_package::scoped_installed_manifest(&db,scope)?)};
  if changed.is_empty(){return Ok(None);}
  let(_,pending_target)=crate::catalog_update::read_check_response(pending.clone(),scope)?;if pending_target!=target{return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  let head_url=format!("{}/api/v1/catalog-data/updates/check?{}&projection=business-1",self.profile.origin,scope.query()?);
  let before=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(&head_url).json(&json!({"installedHeads":{}})),1024*1024)))?;
  crate::catalog_update::read_check_response(before.clone(),scope)?;
  if !classified_heads_same(&pending,&before){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  let mut staged=vec![];for(query,previous)in queries{let response=self.fetch_catalog_response(ticket,&client,scope,&query)?;staged.push((query,previous,response));}
  // The existing full-package delta remains the same authenticated reconstruction
  // and verifier; partial caches never become installed national packages.
  let package=if installed.as_ref().is_some_and(|manifest|manifest["packageId"]!=target){
   let manifest=installed.as_ref().unwrap();let(manifest_bytes,chunks)={let db=crate::working_draft::open_initialized_database(path)?;
    let chunks:Result<Vec<_>,String>=manifest["chunks"].as_array().ok_or("CATALOG_CHUNKS_INVALID")?.iter().map(|entry|{let kind=entry["catalogType"].as_str().ok_or("CATALOG_CHUNK_ENTRY_INVALID")?;
     let mut bytes=serde_json::to_vec(&catalog_package::read_package_catalog(&db,kind,manifest["packageId"].as_str().ok_or("CATALOG_PACKAGE_ID_INVALID")?)?.ok_or("CATALOG_CHUNK_MISSING")?.content).map_err(|e|e.to_string())?;bytes.push(b'\n');Ok((format!("{kind}.json"),bytes))}).collect();
    let mut encoded=serde_json::to_vec(manifest).map_err(|e|e.to_string())?;encoded.push(b'\n');(encoded,chunks?)};
   let inventory=catalog_package::platform_inventory(&manifest_bytes,&chunks)?;
   let request=client.post(format!("{}/api/v1/catalog-data/updates/delta?{}&projection=business-1",self.profile.origin,scope.query()?))
    .timeout(Duration::from_secs(120))
    .json(&json!({"targetPackageId":target,"inventory":inventory}));
   let value=self.result(ticket,tauri::async_runtime::block_on(update_http_json(request,128*1024*1024)))?;
   Some(catalog_package::reconstruct_catalog_delta(&manifest_bytes,&chunks,&value,target)?)
  }else{None};
  let after=self.result(ticket,tauri::async_runtime::block_on(update_http_json(client.post(head_url).json(&json!({"installedHeads":{}})),1024*1024)))?;
  crate::catalog_update::read_check_response(after.clone(),scope)?;if !classified_heads_same(&pending,&after){return Err("CATALOG_UPDATE_TARGET_CHANGED".into());}
  let mut entries=vec![];for(query,previous,response)in staged{let entry=crate::catalog_query_cache::prepare_entry(&context,&query,&before,response,&after)?;entries.push((query,previous,entry));}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  let mut db=crate::working_draft::open_initialized_database(path)?;let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
  let current:String=tx.query_row("SELECT classified_head_json FROM catalog_update_state WHERE context_key=?1",[context.key()?],|r|r.get(0)).map_err(|e|e.to_string())?;
  if serde_json::from_str::<Value>(&current).map_err(|_|"CATALOG_UPDATE_HEADS_INVALID")?!=pending||catalog_package::scoped_installed_manifest(&tx,scope)?!=installed{return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}
  for(query,previous,_)in &entries{if crate::catalog_query_cache::read(&tx,&context,query)?.as_ref()!=Some(previous){return Err("CATALOG_UPDATE_LOCAL_TARGET_CHANGED".into());}}
  let identity=if let Some(package)=package{Some(catalog_package::write_verified_package(&tx,&package.manifest,&package.chunks,None)?)}else{None};
  if installed.as_ref().is_some_and(|manifest|manifest["packageId"]==target){catalog_package::acknowledge_verified_installed_heads(&tx,scope,&before)?;}
  for(query,_,entry)in &entries{crate::catalog_query_cache::write_entry(&tx,&context,query,entry,&before)?;}
  let remaining:Vec<_>=crate::catalog_update::read_update_state(&tx,&context)?.changed_categories.into_iter().filter(|f|!changed.contains(f)).collect();
  tx.execute("UPDATE catalog_update_state SET changed_categories_json=?2 WHERE context_key=?1",rusqlite::params![context.key()?,serde_json::to_string(&remaining).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
  tx.commit().map_err(|e|e.to_string())?;Ok(identity)
 }
 pub fn apply_updates(&self,path:&std::path::Path,scope:&ContentScope,expected_epoch:u64,target:&str)->Result<catalog_package::PackageIdentity,String>{
  self.apply_classified_updates(path,scope,expected_epoch,target)?.ok_or("CATALOG_NO_INSTALLED_PACKAGE".into())
 }
 pub(crate) fn apply_all_updates(&self,path:&std::path::Path,scope:&ContentScope,expected_epoch:u64,target:&str)->Result<Value,String>{
  let(ticket,_,context)=self.update_lease(scope)?;if ticket!=expected_epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  let before={let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
   let db=crate::working_draft::open_initialized_database(path)?;crate::catalog_update::read_update_state(&db,&context)?.changed_categories};
  let identity=self.apply_classified_updates(path,scope,expected_epoch,target)?;
  // The classified stage is already committed. A later independent transaction
  // failure must not conceal those values or clear its own remaining badges.
  let failure=self.apply_independent_updates(path,scope,expected_epoch).err().map(|code|json!({"stage":"INDEPENDENT","code":code}));
  let(ticket,_,context)=self.update_lease(scope)?;if ticket!=expected_epoch{return Err("LOOPBACK_STALE_OPERATION".into());}
  let _gate=self.guard()?;self.current(ticket)?;self.authorize_local_read(scope)?;
  let db=crate::working_draft::open_initialized_database(path)?;
  let remaining=crate::catalog_update::read_update_state(&db,&context)?.changed_categories;
  let applied:Vec<_>=before.into_iter().filter(|category|!remaining.contains(category)).collect();
  Ok(json!({"installedIdentity":identity,"appliedCategories":applied,"changedCategories":remaining,"failure":failure,"methodSupport":crate::scene_methods::state(&db,&scope.country_code)?.map(|s|s["support"].clone())}))
 }
}
fn independent_head_same(feature:&str,country:&str,left:&Value,right:&Value)->bool{
 match feature{
  "PRODUCT_CATALOG"=>crate::catalog_update::product_observations_same(country,left,right),
  "LOAD_POLICY"|"REALTIME_TARIFF"=>left["contentDigest"].as_str().is_some_and(|digest|right["contentDigest"].as_str()==Some(digest)),
  "WEATHER_RESOURCE"|"COUPLED_PARAMETER_SUITE"|"MECHANISM_PRICE"|"ESG_MARKET_REFERENCE"|"PROXY_TARIFF_RULE"|"OPTIMIZATION_ANALYSIS_PLUGIN"|"FINANCIAL_CALCULATION_PLUGIN"=>left.is_object()&&right.is_object()&&left==right,
  _=>false,
 }
}
fn classified_heads_same(left:&Value,right:&Value)->bool{
 if left["packageId"]!=right["packageId"]||left["formalRevision"]!=right["formalRevision"]{return false;}
 let clean=|value:&Value|{let mut targets=value["targets"].clone();if let Some(rows)=targets.as_array_mut(){for row in rows{if let Some(object)=row.as_object_mut(){object.remove("changed");}}}targets};
 clean(left)==clean(right)
}
fn validate_load_head_body(head:&Value,kind:&str,value:&Value)->Result<(),String>{
 let changed=||"CATALOG_UPDATE_TARGET_CHANGED".to_owned();
 if kind=="calendar"{return Ok(());}
 let rows=head["configurations"].as_array().ok_or_else(changed)?;
 let default=rows.iter().find(|row|row["systemDefault"]==true);
 let matches=|row:&Value,current:&Value|row["policyId"]==current["policySnapshot"]["policyId"]&&row["publishedRevision"]==current["revision"]&&current["status"]=="PUBLISHED";
 if kind=="current"{
  return if value["status"]=="MISSING"&&default.is_none()||default.is_some_and(|row|matches(row,value)){Ok(())}else{Err(changed())};
 }
 if kind!="configurations"{return Err(changed());}
 let items=value["items"].as_array().ok_or_else(changed)?;
 if items.len()!=rows.len()||items.iter().any(|item|!rows.iter().any(|row|row["policyId"]==item["policyId"]&&row["systemDefault"]==item["systemDefault"]&&matches(row,&item["current"])))
  ||value["systemDefaultId"]!=default.map(|row|row["policyId"].clone()).unwrap_or(Value::Null){return Err(changed());}
 Ok(())
}
async fn update_http_json(request:reqwest::RequestBuilder,limit:usize)->Result<Value,String>{
 let mut response=crate::http_body::compact(request).send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
 success_json(&mut response,limit).await
}
async fn success_json(response:&mut reqwest::Response,limit:usize)->Result<Value,String>{
 use crate::http_body::BodyError;
 if !response.status().is_success(){return Err(format!("LOOPBACK_HTTP_{}",response.status().as_u16()));}
 let bytes=crate::http_body::read(response,limit).await.map_err(|error|match error{
  BodyError::Interrupted=>"LOOPBACK_RESPONSE_FAILED",BodyError::TooLarge=>"CATALOG_UPDATE_RESPONSE_TOO_LARGE",BodyError::Invalid=>"CATALOG_UPDATE_RESPONSE_INVALID"})?;
 serde_json::from_slice(&bytes).map_err(|_|"CATALOG_UPDATE_RESPONSE_INVALID".into())
}
/// The whole library is large and changes rarely. The server is asked every time whether this reader may read it,
/// and sends it only when it differs from the copy on this computer.
async fn knowledge_json(request:reqwest::RequestBuilder,path:&std::path::Path,origin:&str)->Result<(Value,Option<String>),String>{
 let saved=crate::platform_knowledge::read_tagged(path,origin);
 let mut request=crate::http_body::compact(request);
 if let Some((_,tag))=&saved{request=request.header(reqwest::header::IF_NONE_MATCH,tag);}
 let mut response=request.send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
 if response.status()==reqwest::StatusCode::NOT_MODIFIED{
  if let Some((snapshot,tag))=saved{return Ok((snapshot,Some(tag)));}
 }
 let tag=response.headers().get(reqwest::header::ETAG).and_then(|value|value.to_str().ok()).filter(|value|value.len()<=200).map(str::to_owned);
 Ok((success_json(&mut response,crate::platform_knowledge::LIMIT).await?,tag))
}
async fn get_json(client:&reqwest::Client,url:String)->Result<Value,String>{
 let bytes=catalog_package::loopback_response_bytes(client,url,None,None).await?;
 serde_json::from_slice(&bytes).map_err(|_|"LOOPBACK_RESPONSE_INVALID".into())
}
async fn load_tou_json(request:reqwest::RequestBuilder)->Result<Value,String>{
 let mut response=crate::http_body::compact(request).send().await.map_err(|_|"LOOPBACK_NETWORK_FAILED")?;
 if response.status()!=reqwest::StatusCode::OK{return Err(format!("LOOPBACK_HTTP_{}",response.status().as_u16()));}
 let bytes=crate::http_body::read(&mut response,2_000_000).await.map_err(|error|if error==crate::http_body::BodyError::Interrupted{"LOOPBACK_RESPONSE_FAILED"}else{"LOOPBACK_RESPONSE_INVALID"})?;
 serde_json::from_slice(&bytes).map_err(|_|"LOOPBACK_RESPONSE_INVALID".into())
}
async fn spot_json(client:&reqwest::Client,url:&str,params:&[(&str,String)],etag:Option<&str>)->Result<Option<(Value,String)>,String>{
 let mut request_url=reqwest::Url::parse(url).map_err(|_|"SPOT_URL_INVALID")?;request_url.query_pairs_mut().extend_pairs(params.iter().map(|(key,value)|(*key,value.as_str())));
 let mut request=client.get(request_url).header(reqwest::header::ACCEPT_ENCODING,"gzip");if let Some(tag)=etag{request=request.header(reqwest::header::IF_NONE_MATCH,tag);}
 let mut response=request.send().await.map_err(|_|"SPOT_NETWORK_FAILED")?;
 if response.status()==reqwest::StatusCode::NOT_MODIFIED{if etag.is_none(){return Err("SPOT_RESPONSE_INVALID".into());}return Ok(None);}
 if response.status()!=reqwest::StatusCode::OK{return Err(format!("SPOT_HTTP_{}",response.status().as_u16()));}
 let tag=response.headers().get(reqwest::header::ETAG).and_then(|v|v.to_str().ok()).filter(|v|!v.is_empty()&&v.len()<=200).ok_or("SPOT_ETAG_REQUIRED")?.to_owned();
 let encoding=response.headers().get(reqwest::header::CONTENT_ENCODING).and_then(|v|v.to_str().ok()).unwrap_or("identity").to_owned();
 let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|"SPOT_RESPONSE_FAILED")?{if bytes.len()+chunk.len()>2_000_000{return Err("SPOT_RESPONSE_TOO_LARGE".into());}bytes.extend_from_slice(&chunk);}
 let raw=match encoding.as_str(){"identity"=>bytes,"gzip"=>{use std::io::Read;let mut raw=Vec::new();flate2::read::GzDecoder::new(bytes.as_slice()).take(2_000_001).read_to_end(&mut raw).map_err(|_|"SPOT_GZIP_INVALID")?;if raw.len()>2_000_000{return Err("SPOT_RESPONSE_TOO_LARGE".into());}raw},_=>return Err("SPOT_ENCODING_INVALID".into())};
 Ok(Some((serde_json::from_slice(&raw).map_err(|_|"SPOT_RESPONSE_INVALID")?,tag)))
}
impl CatalogAccessProvider for LoopbackAccess {
 fn query_context(&self,country:&str)->Result<Option<crate::catalog_update::UpdateContext>,String>{
  if !self.profile.extended_catalog(){return Ok(None);}
  let scope=self.profile.scope(country);let subject=self.authorize_local_read(&scope)?;
  // The original save command already owns commit gate; do not lock it twice.
  Ok(Some(crate::catalog_update::UpdateContext{environment:self.profile.environment.into(),origin:self.profile.origin.into(),subject_id:subject,scope}))
 }
 fn available_scopes(&self)->Result<Vec<ContentScope>,String>{let scopes=vec![self.profile.scope("CN"),self.profile.scope("VN")];for scope in &scopes{self.authorize_locked(scope)?;}Ok(scopes)}
 fn decide(&self,request:&Value)->Result<Value,String>{
  if !matches!(request["operation"].as_str(),Some("READ"|"MANIFEST"|"CHUNK"))||request["scope"]!=json!({"scopeType":"GLOBAL","ownerOemId":null}){return Err("LOOPBACK_SCOPE_REFUSED".into());}
  let scope=ContentScope{country_code:request["countryCode"].as_str().unwrap_or("").into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec![request["featureCode"].as_str().unwrap_or("").into()]};
  self.authorize_locked(&scope)?;
  Ok(json!({"request":request,"decision":{"contractVersion":"1.0.0","kind":"DECISION","allowed":true,"reason":"ALLOWED_GRANT"}}))
 }
}
#[cfg(test)]
mod tests {

 #[test]fn reference_update_heads_accept_unchanged_and_reject_changed_targets(){
  let head=serde_json::json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":18755});
  for feature in ["PROXY_TARIFF_RULE","MECHANISM_PRICE","ESG_MARKET_REFERENCE"]{
   assert!(independent_head_same(feature,"CN",&head,&head),"unchanged reference head: {feature}");
   for(key,value)in [("formalRevision",serde_json::json!(18756)),("countryCode",serde_json::json!("VN")),("scopeType",serde_json::json!("OEM")),("ownerOemId",serde_json::json!("00000000-0000-4000-8000-000000000001"))]{let mut changed=head.clone();changed[key]=value;assert!(!independent_head_same(feature,"CN",&head,&changed));}
   assert!(!independent_head_same(feature,"CN",&head,&serde_json::Value::Null));
   assert!(!independent_head_same(feature,"CN",&serde_json::Value::Null,&serde_json::Value::Null));
  }
  assert!(!independent_head_same("UNRECOGNIZED","CN",&head,&head));
 }

 use super::*;
 #[test] fn saved_credential_status_is_explicit_and_never_contains_secret(){
  let s=LoopbackAccess::new(Profile::named("local").unwrap());
  let value=serde_json::to_value(s.status().unwrap()).unwrap();
  assert_eq!(value.get("credentialSaved"),Some(&json!(false)));
  assert_eq!(value.get("credentialWarning"),Some(&Value::Null));
  assert!(value.get("secret").is_none());
 }
 #[test] fn loopback_profiles_and_scope_are_fixed(){
  let local=Profile::named("local").unwrap();let remote=Profile::named("staging").unwrap();
  assert_ne!(local.identifier,remote.identifier);assert_ne!(local.origin,remote.origin);assert!(Profile::named("production").is_err());
  assert!(local.client("not-a-secret").is_err());
  for country in ["US","cn",""]{assert!(local.validate_scope(&local.scope(country)).is_err());}
  let mut scope=local.scope("CN");scope.scope_type="OEM".into();assert!(local.validate_scope(&scope).is_err());
  let mut spot=local.scope("CN");spot.feature_codes.push("REALTIME_TARIFF".into());assert!(local.validate_scope(&spot).is_ok());
  assert!(!local.scope("CN").feature_codes.contains(&"REALTIME_TARIFF".into()));
  let state=LoopbackAccess::new(local);assert!(state.available_scopes().is_err());
  for operation in ["MAINTAIN","DELETE"]{assert!(state.decide(&json!({"operation":operation})).is_err());}
 }
 #[test] fn loopback_entry_and_generation_reject_confusion(){
  let p=Profile::named("local").unwrap();assert!(p.check_entry(&json!({"mode":"DISABLED"})).is_err());
  let s=LoopbackAccess::new(p);let ticket=s.epoch.load(Ordering::SeqCst);s.logout().unwrap();assert!(s.current(ticket).is_err());
  assert!(!serde_json::to_string(&s.status().unwrap()).unwrap().contains("secret"));
 }
}

#[cfg(test)]
mod load_policy_network_tests {
 use super::*;
 use std::{io::{Read,Write},sync::{Arc,atomic::{AtomicBool,AtomicU16}}};
 struct Server {profile:Profile,load_code:Arc<AtomicU16>,weather_code:Arc<AtomicU16>,spot_code:Arc<AtomicU16>,payload:Arc<Mutex<Value>>,update_value:Arc<Mutex<Value>>,update_code:Arc<AtomicU16>,preview_hold:Arc<AtomicBool>,query_drift:Arc<AtomicBool>,seen:Arc<Mutex<Vec<String>>>,stop:Arc<AtomicBool>,thread:Option<std::thread::JoinHandle<()>>}
 impl Drop for Server {fn drop(&mut self){self.stop.store(true,Ordering::SeqCst);self.preview_hold.store(false,Ordering::SeqCst);if let Some(t)=self.thread.take(){let _=t.join();}}}
 fn optimization_current_fixture()->Value{let id="11111111-1111-4111-8111-111111111111";let c=json!({"category":"OPTIMIZATION_ANALYSIS_PLUGIN","countryCode":"CN","presetKey":"OPTIMIZATION_SENSITIVITY","name":"寻优&敏感性分析","projectTypes":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"contractVersion":"1.0.0","methodVersion":"OPTIMIZATION_MEMORY_V1","sourceRefs":[{"sourceId":id,"sourceTypeCode":"USER_CONFIRMED","locator":"SYNTHETIC_TEST_ONLY","version":"1","sha256":null}],"parameters":{"pluginCode":"OPTIMIZATION_SENSITIVITY","defaultStepPercent":"10","stepsEachSide":3,"defaultMetric":"IRR","supportedModels":["PV","WIND","STORAGE","CHARGING","DIESEL"],"notes":""}});json!({"countryCode":"CN","category":"OPTIMIZATION_ANALYSIS_PLUGIN","revision":2,"status":"PUBLISHED","items":[{"objectId":id,"releaseId":id,"version":1,"countryCode":"CN","category":"OPTIMIZATION_ANALYSIS_PLUGIN","presetKey":"OPTIMIZATION_SENSITIVITY","status":"PUBLISHED","configuration":c,"contentSha256":crate::optimization_plugin::digest(&c).unwrap(),"updatedBy":id,"publishedBy":id}]})}
 #[test]fn optimization_navigation_update_installs_real_schema_rolls_back_and_reads_locally(){
  let server=server();product_fixture(&server);let current=optimization_current_fixture();
  {let mut v=server.update_value.lock().unwrap();v["optimizationCurrent"]=current.clone();
   v["proxyRuleHead"]=json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":1});
   v["proxyRuleBody"]=json!({"contractVersion":"1.0.0","countryCode":"CN","regionObjectId":null,"formalRevision":1,"records":[]});}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let tmp=tempfile::tempdir().unwrap();let path=tmp.path().join("optimization.sqlite3");crate::working_draft::open_database(&path).unwrap();
  let scope=server.profile.scope("CN");let epoch=access.update_bootstrap(&path,&scope).unwrap()["context"]["sessionEpoch"].as_u64().unwrap();
  let checked=access.check_updates(&path,&scope,epoch).unwrap();assert!(checked["changedCategories"].as_array().unwrap().contains(&json!("OPTIMIZATION_ANALYSIS_PLUGIN")));
  assert!(!server.seen.lock().unwrap().iter().any(|r|r.starts_with("GET /api/v2/system/optimization-plugin?")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER optimization_ack_failure BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'OPTIMIZATION_ACK_FAILURE'); END;").unwrap();}
  let failure=access.apply_independent_updates(&path,&scope,epoch).unwrap_err();assert!(failure.contains("OPTIMIZATION_ACK_FAILURE"),"expected injected acknowledgement failure, got {failure}");
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::optimization_plugin::read(&db,"CN").unwrap().is_none());assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release WHERE category_code='OPTIMIZATION_ANALYSIS_PLUGIN'",[],|r|r.get::<_,i64>(0)).unwrap(),0);db.execute_batch("DROP TRIGGER optimization_ack_failure").unwrap();}
  assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap().contains(&"OPTIMIZATION_ANALYSIS_PLUGIN".into()));
  let seen=server.seen.lock().unwrap().len();server.update_value.lock().unwrap()["optimizationCode"]=json!(503);
  assert_eq!(access.optimization_plugin_cached(&path,"CN",false).unwrap(),current);assert_eq!(server.seen.lock().unwrap().len(),seen);
  {let db=crate::working_draft::open_database(&path).unwrap();let r=&current["items"][0];crate::optimization_plugin::verify_active(&db,"CN",r["releaseId"].as_str().unwrap(),r["contentSha256"].as_str().unwrap(),Some(&json!([{"modelCode":"PV"},{"modelCode":"STORAGE"}]))).unwrap();}
  server.update_value.lock().unwrap()["optimizationCode"]=json!(200);assert!(!access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("OPTIMIZATION_ANALYSIS_PLUGIN")));
  server.update_value.lock().unwrap()["optimizationCurrent"]=json!({"countryCode":"CN","category":"OPTIMIZATION_ANALYSIS_PLUGIN","revision":3,"status":"STOPPED","items":[]});access.check_updates(&path,&scope,epoch).unwrap();access.apply_independent_updates(&path,&scope,epoch).unwrap();
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::optimization_plugin::read(&db,"CN").unwrap().unwrap()["status"],"STOPPED");assert!(crate::optimization_plugin::read_release(&db,"CN",current["items"][0]["releaseId"].as_str().unwrap()).is_ok());}
  access.logout().unwrap();assert!(access.optimization_plugin_cached(&path,"CN",false).is_err());
 }
 fn server()->Server {
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();
  let origin:&'static str=Box::leak(format!("http://127.0.0.1:{}",listener.local_addr().unwrap().port()).into_boxed_str());
  let profile=Profile{origin,..Profile::named("local").unwrap()};
  let load_code=Arc::new(AtomicU16::new(200));let weather_code=Arc::new(AtomicU16::new(403));let spot_code=Arc::new(AtomicU16::new(403));let stop=Arc::new(AtomicBool::new(false));let seen=Arc::new(Mutex::new(Vec::new()));
  let payload=Arc::new(Mutex::new(serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][1].clone()));
  let(_,_,delta,_,target)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&profile.scope("CN")));
  let revision=delta["manifest"]["formalRevision"].clone();
  let targets:Vec<_>=target.iter().map(|(name,bytes)|{let mut semantic:Value=serde_json::from_slice(bytes).unwrap();semantic.as_object_mut().unwrap().remove("formalRevision");let mut encoded=serde_json::to_vec(&semantic).unwrap();encoded.push(b'\n');json!({"key":name,"catalogType":name.trim_end_matches(".json"),"contentDigest":rt8_sha(&encoded),"chunkSha256":rt8_sha(bytes),"currentVersion":revision,"changed":name=="geo-grid.json","availability":"AVAILABLE"})}).collect();
  let settings=json!({"revision":1,"startupDelayMinutes":10,"checkMode":"EVERY_STARTUP","intervalDays":null});
  let update_value=Arc::new(Mutex::new(json!({"check":{"packageId":delta["manifest"]["packageId"],"formalRevision":revision,"targets":targets,"settings":settings},"delta":delta,"settings":settings})));
  let update_code=Arc::new(AtomicU16::new(200));let(updates,update_status)=(update_value.clone(),update_code.clone());
  let preview_hold=Arc::new(AtomicBool::new(false));let preview_wait=preview_hold.clone();
  let query_drift=Arc::new(AtomicBool::new(false));let query_revision_change=query_drift.clone();
  let(stopping,loads,weather,spots,body,requests)=(stop.clone(),load_code.clone(),weather_code.clone(),spot_code.clone(),payload.clone(),seen.clone());
  // One synthetic login source issues CN/VN receipts with the same expiry,
  // as required by production validation, even across a wall-clock second.
  let catalog_issued_at=crate::weather_authorization::now().unwrap();
  let thread=std::thread::spawn(move||while !stopping.load(Ordering::SeqCst){
   let(mut stream,_)=match listener.accept(){Ok(v)=>v,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{std::thread::sleep(Duration::from_millis(5));continue},Err(e)=>panic!("{e}")};
   stream.set_nonblocking(false).unwrap();stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();stream.set_write_timeout(Some(Duration::from_secs(2))).unwrap();
   let mut raw=Vec::new();let mut byte=[0];while !raw.ends_with(b"\r\n\r\n"){assert!(raw.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);raw.push(byte[0]);}
   let mut raw=String::from_utf8(raw).unwrap();let length=raw.lines().find_map(|line|line.to_ascii_lowercase().strip_prefix("content-length:").map(|n|n.trim().parse::<usize>().unwrap())).unwrap_or(0);
   assert!(length<8*1024*1024);let mut posted=vec![0;length];stream.read_exact(&mut posted).unwrap();raw.push_str(&String::from_utf8(posted).unwrap());requests.lock().unwrap().push(raw.clone());
   let (status,value)=if raw.starts_with("GET /api/v2/knowledge/public-snapshot "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    (200,json!({"schemaVersion":1,"audience":"GUEST","revision":11,"categories":[],"cards":[],"retrieval":[]}))
   }else if raw.starts_with("GET /api/v2/system/platform-contact/wechat-support "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    let code=updates.lock().unwrap()["wechatSupportCode"].as_u64().unwrap_or(200) as u16;
    (code,json!({"url":null,"qrModules":null}))
   }else if raw.starts_with("GET /api/v2/sync/heads "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    (200,json!({"sequence":3,"contents":{"tou":2,"products":1},"checkAfterSeconds":300}))
   }else if raw.starts_with("GET /api/v2/system/desktop-home-info?countryCode=CN "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    (200,json!({"revision":1,"theme":"公开首页","cards":[]}))
   }else if raw.starts_with("POST /api/v2/system/map-source/refused "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    (200,json!({"noted":true}))
   }else if raw.starts_with("GET /api/v2/system/map-source "){
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    (200,json!({"source":null}))
   }else if raw.starts_with("GET /api/v2/knowledge/snapshot "){
    let values=updates.lock().unwrap();
    (values["knowledgeCode"].as_u64().unwrap_or(200) as u16,values.get("knowledgeSnapshot").cloned().unwrap_or_else(||json!({"schemaVersion":1,"revision":11,"categories":[],"cards":[],"retrieval":[]})))
   }else if raw.starts_with("GET /knowledge-v2/demos/99-synthetic.html "){
    assert!(raw.to_ascii_lowercase().contains("x-yhc-article-id: synthetic"));
    assert!(raw.to_ascii_lowercase().contains("x-yhc-article-version: 1"));
    (403,json!({"detail":"KNOWLEDGE_MEDIA_NOT_READABLE"}))
   }else if raw.starts_with("GET /api/v1/acceptance/entry "){(200,json!({"mode":"LOOPBACK_ACCEPTANCE","environment":"local","origin":origin,"clientId":"admin-local-acceptance","credentialId":"accept-20261003-local-admin"}))}
   else if raw.starts_with("GET /api/v2/catalog/load-policy/current?")||raw.starts_with("GET /api/v2/catalog/load-policy/configurations?"){(loads.load(Ordering::SeqCst),body.lock().unwrap().clone())}
   else if raw.starts_with("GET /api/v2/catalog/calculation-rules/current?"){(loads.load(Ordering::SeqCst),body.lock().unwrap().clone())}
   else if raw.starts_with("GET /api/v2/catalog/load-policy/calendar-preset?"){(loads.load(Ordering::SeqCst),body.lock().unwrap().clone())}
   else if raw.starts_with("GET /api/v2/system/simulation-preview-defaults/"){
    while preview_wait.load(Ordering::SeqCst)&&!stopping.load(Ordering::SeqCst){std::thread::sleep(Duration::from_millis(2));}
    (update_status.load(Ordering::SeqCst),updates.lock().unwrap()["previewDefaults"].clone())}
   else if raw.starts_with("GET /api/v2/system/simulation-presets")||raw.starts_with("GET /api/v2/system/coupled-parameter-suites")||raw.starts_with("GET /api/v2/system/data-recognition-plugin"){
    while preview_wait.load(Ordering::SeqCst)&&!stopping.load(Ordering::SeqCst){std::thread::sleep(Duration::from_millis(2));}
    let values=updates.lock().unwrap();let key=raw.split_whitespace().nth(1).unwrap();
    (values["simulationPresetCode"].as_u64().unwrap_or(200) as u16,values["simulationPresetReplies"][key].clone())}
   else if raw.starts_with("GET /api/v2/system/optimization-plugin"){
    let values=updates.lock().unwrap();let country=if raw.contains("countryCode=VN"){"VN"}else{"CN"};
    let current=values.get("optimizationCurrent").cloned().unwrap_or_else(||json!({"countryCode":country,"category":"OPTIMIZATION_ANALYSIS_PLUGIN","revision":0,"status":"MISSING","items":[]}));
    (values["optimizationCode"].as_u64().unwrap_or(200)as u16,if raw.starts_with("GET /api/v2/system/optimization-plugin/head?"){crate::optimization_plugin::head(&current)}else{current})
   }
   else if raw.starts_with("GET /api/v2/catalog/proxy-tariff-rules/head?"){(200,updates.lock().unwrap().get("proxyRuleHead").cloned().unwrap_or_else(||json!({"status":"PENDING","formalRevision":1})))}
   else if raw.starts_with("GET /api/v2/catalog/proxy-tariff-rules?"){(200,updates.lock().unwrap().get("proxyRuleBody").cloned().unwrap_or_else(||json!({"status":"PENDING","formalRevision":1})))}
   else if raw.starts_with("GET /api/v2/catalog/products/head?"){(200,updates.lock().unwrap()["productHead"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/wind-parameters/head?"){let values=updates.lock().unwrap();(values["windCode"].as_u64().unwrap_or(200) as u16,values["windHead"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/wind-parameters/changes?"){
    let mut values=updates.lock().unwrap();let after=raw.lines().next().unwrap().split("afterRevision=").nth(1).unwrap().split('&').next().unwrap();
    let reply=values["windPages"][after].clone();if values["windDrift"]==true{values["windHead"]["windRevision"]=json!(999);}(200,reply)
   }
   else if raw.starts_with("GET /api/v2/catalog/products/changes?"){let values=updates.lock().unwrap();let after=raw.lines().next().unwrap().split("afterRevision=").nth(1).unwrap().split('&').next().unwrap();(200,values["productPages"][after].clone())}
   else if raw.starts_with("GET /api/v2/catalog/product-scenes?")&&raw.contains("projection=reference"){
    let values=updates.lock().unwrap();let offset=raw.lines().next().unwrap().split("offset=").nth(1).unwrap().split(['&',' ']).next().unwrap();
    (values["metadataCode"].as_u64().unwrap_or(200) as u16,values["referencePages"].get(offset).cloned().unwrap_or_else(||json!({"revision":values["productHead"]["sceneRevision"],"items":[],"total":0})))
   }
   else if raw.starts_with("GET /api/v2/catalog/product-scenes/changes?")&&raw.contains("projection=configuration"){
    let values=updates.lock().unwrap();let after=raw.lines().next().unwrap().split("afterRevision=").nth(1).unwrap().split('&').next().unwrap();
    (200,values["configurationPages"].get(after).cloned().unwrap_or_else(||json!({"revision":values["productHead"]["sceneRevision"],"items":[],"nextRevision":values["productHead"]["sceneRevision"],"hasMore":false})))
   }
   else if raw.starts_with("GET /api/v2/catalog/product-scenes/changes?"){(200,updates.lock().unwrap()["productScenes"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/product-scenes/methods/head?"){
    let values=updates.lock().unwrap();(values["methodCode"].as_u64().unwrap_or(404) as u16,values["methodHead"].clone())
   }
   else if raw.starts_with("GET /api/v2/catalog/product-scenes/methods/changes?"){
    let mut values=updates.lock().unwrap();let after=raw.lines().next().unwrap().split("afterRevision=").nth(1).unwrap().split('&').next().unwrap();
    let reply=values["methodPages"][after].clone();if values["methodDrift"]==true{values["methodHead"]["methodRevision"]=json!(999);}
    (values["methodChangesCode"].as_u64().unwrap_or(200) as u16,reply)
   }
   else if raw.starts_with("GET /api/v2/catalog/weather-resources/head?"){(weather.load(Ordering::SeqCst),updates.lock().unwrap()["weatherHead"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/weather-resources/distribution?"){(weather.load(Ordering::SeqCst),updates.lock().unwrap()["weatherBody"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/realtime-tariffs/head?"){(spots.load(Ordering::SeqCst),updates.lock().unwrap()["spotHead"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/realtime-tariffs/year?"){(spots.load(Ordering::SeqCst),updates.lock().unwrap()["spotBody"].clone())}
   else if raw.starts_with("GET /api/v2/catalog/load-policy/head?"){
    use sha2::{Digest,Sha256};let value=body.lock().unwrap();let country=if raw.contains("countryCode=VN"){"VN"}else{"CN"};
    let rows=if value["status"]=="PUBLISHED"{json!([{"policyId":value["policySnapshot"]["policyId"],"publishedRevision":value["revision"],"systemDefault":true}])}else{json!([])};
    let mut head=json!({"countryCode":country,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"configurations":rows});
    let digest=format!("{:x}",Sha256::digest(head.to_string().as_bytes()));head["contentDigest"]=json!(digest);(loads.load(Ordering::SeqCst),head)
   }
   else if raw.starts_with("GET /api/v2/catalog/tou-plans/effective?"){
    if query_revision_change.load(Ordering::SeqCst){let mut value=updates.lock().unwrap();let revision=value["check"]["formalRevision"].as_i64().unwrap()+1;value["check"]["formalRevision"]=json!(revision);for target in value["check"]["targets"].as_array_mut().unwrap(){target["currentVersion"]=json!(revision);}}
    (loads.load(Ordering::SeqCst),body.lock().unwrap().clone())
   }
   else if raw.starts_with("GET /api/v2/catalog/proxy-tariffs/current?")||raw.starts_with("GET /api/v2/catalog/retail-tou-tariffs/residential/effective?"){(loads.load(Ordering::SeqCst),body.lock().unwrap().clone())}
   else if raw.starts_with("POST /api/v2/catalog/geo-grid/resolve?")||raw.starts_with("GET /api/v2/catalog/geo-grid/options?"){(loads.load(Ordering::SeqCst),body.lock().unwrap().clone())}
   else if raw.starts_with("GET /api/v2/system/update-settings?"){(update_status.load(Ordering::SeqCst),updates.lock().unwrap()["settings"].clone())}
   else if raw.starts_with("GET /api/v2/system/storage-threshold-settings?"){(update_status.load(Ordering::SeqCst),updates.lock().unwrap()["threshold"].clone())}
   else if raw.starts_with("POST /api/v1/catalog-data/updates/check?"){
    let values=updates.lock().unwrap();let mut checked=values["check"].clone();
    if values["compareInstalledHeads"]==true{
     let body:Value=serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
     for target in checked["targets"].as_array_mut().unwrap(){let key=target["key"].as_str().unwrap().to_owned();target["changed"]=json!(body["installedHeads"][&key]!=target["contentDigest"]);}
    }
    (update_status.load(Ordering::SeqCst),checked)
   }
   else if raw.starts_with("POST /api/v1/catalog-data/updates/delta?"){(update_status.load(Ordering::SeqCst),updates.lock().unwrap()["delta"].clone())}
   else if raw.starts_with("GET /api/v1/acceptance/desktop-read-context?") {
    while preview_wait.load(Ordering::SeqCst)&&!stopping.load(Ordering::SeqCst){std::thread::sleep(Duration::from_millis(2));}
    let at=catalog_issued_at;let country=if raw.contains("countryCode=VN"){"VN"}else{"CN"};
    let product_allowed=updates.lock().unwrap()["productAccess"]==true;
    let receipts:Vec<Value>=FEATURES.iter().chain(std::iter::once(&"LOAD_POLICY")).chain(if product_allowed{Some(&"PRODUCT_CATALOG")}else{None}).map(|feature|json!({"contractVersion":"1.0.0","environment":"local","origin":origin,"credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":feature,"operation":"READ","countryCode":country,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":at-100,"expiresAtEpochSeconds":at-100+604800})).collect();
    (200,json!({"receipts":receipts,"subjectDisplayName":"目录验收用户"}))
   }
   else if raw.starts_with("GET /api/v1/acceptance/desktop-read-authorization?")&&raw.contains("featureCode=REALTIME_TARIFF"){let at=catalog_issued_at;let country=if raw.contains("countryCode=VN"){"VN"}else{"CN"};(spots.load(Ordering::SeqCst),json!({"contractVersion":"1.0.0","environment":"local","origin":origin,"credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"REALTIME_TARIFF","operation":"READ","countryCode":country,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":at-100,"expiresAtEpochSeconds":at-100+604800}))}
   else if raw.starts_with("GET /api/v1/acceptance/desktop-read-authorization?"){let at=catalog_issued_at;let country=if raw.contains("countryCode=VN"){"VN"}else{"CN"};let receipt=if updates.lock().unwrap()["validWeather"]==true{json!({"contractVersion":"1.0.0","environment":"local","origin":origin,"credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"WEATHER_RESOURCE","operation":"READ","countryCode":country,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":at-100,"expiresAtEpochSeconds":at-100+604800})}else{json!({"invalid":"receipt"})};(weather.load(Ordering::SeqCst),receipt)}
   else{(200,json!({"status":"PENDING","formalRevision":1}))};
   let body=value.to_string();write!(stream,"HTTP/1.1 {status} Test\r\nConnection: close\r\nETag: \"synthetic-update\"\r\nLocation: http://192.0.2.1/forbidden\r\nContent-Length: {}\r\n\r\n{}",body.len(),body).unwrap();
  });
  Server{profile,load_code,weather_code,spot_code,payload,update_value,update_code,preview_hold,query_drift,seen,stop,thread:Some(thread)}
 }
 fn missing_query()->crate::catalog_query_cache::Query{serde_json::from_value(json!({"catalogType":"tou-plans","priceAreaObjectId":"00000000-0000-4000-8000-000000000012","month":"2026-01","dimensions":{"voltageLevel":"1-10千伏","userCategory":"工商业用电"}})).unwrap()}
 fn product_item(id:&str,revision:i64)->Value{json!({"productId":id,"revision":revision,"action":"UPSERT","current":{"productId":id,"revision":1,"status":"PUBLISHED","ownership":"PLATFORM","ownerUserId":null,"configurationVersion":"technical-1","priceVersion":"price-1","draft":{"name":id,"category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","dimensions":{},"weight":{},"parameters":{"kind":"PV_MODULE","ratedPowerWp":"450"},"price":{"currency":"CNY","unitPrice":"0.74","totalPrice":"333","basisQuantity":"450","basisUnit":"Wp"}}}})}
 fn product_fixture(server:&Server){let mut values=server.update_value.lock().unwrap();values["productAccess"]=json!(true);values["productHead"]=json!({"productRevision":2,"sceneRevision":0});values["productPages"]=json!({"0":{"revision":2,"nextRevision":1,"hasMore":true,"items":[product_item("PV-S-450",1)]},"1":{"revision":2,"nextRevision":2,"hasMore":false,"items":[product_item("PV-S-460",2)]}});}
 #[test]
 fn concurrent_cold_product_readers_share_one_complete_initialization() {
  let server=server();product_fixture(&server);
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("cold-products.sqlite3");
  crate::working_draft::open_database(&path).unwrap();
  let before=server.seen.lock().unwrap().len();
  let start=std::sync::Barrier::new(8);
  let results=std::thread::scope(|scope|{
   let workers:Vec<_>=(0..8).map(|_|scope.spawn(||{start.wait();access.initialize_products(&path,"CN")})).collect();
   workers.into_iter().map(|worker|worker.join().unwrap()).collect::<Vec<_>>()
  });
  assert!(results.iter().all(Result::is_ok),"cold readers must all receive the complete catalogue: {results:?}");
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert!(crate::product_catalog::installed(&db).unwrap());
  assert_eq!(crate::product_catalog::head(&db).unwrap(),json!({"productRevision":2,"sceneRevision":0}));
  assert!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-460").is_ok());
  assert_eq!(server.seen.lock().unwrap().len()-before,6,"one cold bootstrap, not competing partial installs");
 }
 #[test] fn saved_login_restart_reauthenticates_and_opt_out_and_logout_clear_it(){
  let server=server();let first=LoopbackAccess::new(server.profile);
  assert!(first.connect_with_saved(Some("S".repeat(43)),true).unwrap().credential_saved);
  let before=server.seen.lock().unwrap().iter().filter(|r|r.starts_with("GET /api/v1/acceptance/desktop-read-context?")).count();
  let mut reopened=LoopbackAccess::new(server.profile);reopened.credential_vault=first.credential_vault.clone();
  assert!(!reopened.status().unwrap().connected);assert!(reopened.status().unwrap().credential_saved);
  assert!(reopened.connect_with_saved(None,true).unwrap().connected);
  let after=server.seen.lock().unwrap().iter().filter(|r|r.starts_with("GET /api/v1/acceptance/desktop-read-context?")).count();assert_eq!(after-before,2);
  let status=reopened.connect_with_saved(None,false).unwrap();assert!(status.connected);assert!(!status.credential_saved);
  assert!(reopened.connect_with_saved(Some("S".repeat(43)),true).unwrap().credential_saved);
  let status=reopened.logout().unwrap();assert!(!status.connected);assert!(!status.credential_saved);
  assert!(reopened.connect_with_saved(None,true).is_err());
 }
 #[test] fn project_access_requires_a_current_verified_session() {
  let server=server();
  let mut access=LoopbackAccess::new(server.profile);
  access.credential_vault=Arc::new(crate::loopback_credential_store::tests::MemoryVault::default());
  assert_eq!(access.project_session().unwrap_err(),"PROJECT_SIGN_IN_REQUIRED");
  let status=access.connect_with_saved(Some("S".repeat(43)),true).unwrap();
  assert!(status.project_access_until.is_some());
  assert!(access.project_session().is_ok());
  let mut reopened=LoopbackAccess::new(server.profile);
  reopened.credential_vault=access.credential_vault.clone();
  assert!(reopened.status().unwrap().credential_saved);
  assert_eq!(reopened.project_session().unwrap_err(),"PROJECT_SIGN_IN_REQUIRED");
  let now=crate::weather_authorization::now().unwrap();
  access.catalog_read.lock().unwrap().as_mut().unwrap().receipts
   .iter_mut().for_each(|receipt|receipt["expiresAtEpochSeconds"]=json!(now));
  assert_eq!(access.project_session().unwrap_err(),"PROJECT_SIGN_IN_REQUIRED");
  assert!(!access.status().unwrap().connected);
  access.logout().unwrap();
  assert_eq!(access.project_session().unwrap_err(),"PROJECT_SIGN_IN_REQUIRED");
 }
 #[test]
 fn knowledge_authorization_survives_offline_restart_until_logout() {
  let server = server();
  let profile = server.profile;
  let access = LoopbackAccess::new(profile);
  let temp = tempfile::tempdir().unwrap();
  let path = temp.path().join("project.sqlite3");
  access.connect_with_saved(Some("S".repeat(43)), false).unwrap();
  let synced = tauri::async_runtime::block_on(access.read_platform_knowledge(&path, true)).unwrap().unwrap();
  assert_eq!(synced["revision"], 11);
  let vault = access.credential_vault.clone();
  drop(access);
  drop(server);

  let mut reopened = LoopbackAccess::new(profile);
  reopened.credential_vault = vault.clone();
  assert!(reopened.project_session().is_err());
  let cached = tauri::async_runtime::block_on(reopened.read_platform_knowledge(&path, false)).unwrap().unwrap();
  assert_eq!(cached, synced);
  assert!(cached["accessUntil"].as_u64().is_some());
  assert!(!reopened.status().unwrap().credential_saved);
  reopened.logout().unwrap();

  let mut signed_out = LoopbackAccess::new(profile);
  signed_out.credential_vault = vault;
  assert!(tauri::async_runtime::block_on(signed_out.read_platform_knowledge(&path, false)).is_err());
 }
 #[test]
 fn knowledge_authorization_cannot_reopen_after_server_denial() {
  let server = server();
  let temp = tempfile::tempdir().unwrap();
  for status in [401,403] {
   let path = temp.path().join(format!("project-{status}.sqlite3"));
   let access = LoopbackAccess::new(server.profile);
   access.connect("S".repeat(43)).unwrap();
   server.update_value.lock().unwrap()["knowledgeCode"] = json!(200);
   tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
   server.update_value.lock().unwrap()["knowledgeCode"] = json!(status);
   let denied = tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap_err();
   assert_eq!(denied,format!("LOOPBACK_HTTP_{status}"));
   assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).is_err(),"same denied session must not fall back to the bundle");
   let mut reopened = LoopbackAccess::new(server.profile);
   reopened.credential_vault = access.credential_vault.clone();
   assert!(tauri::async_runtime::block_on(reopened.read_platform_knowledge(&path,false)).is_err());
   if status==403 {
    access.logout().unwrap();access.connect("S".repeat(43)).unwrap();
    assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).is_err());
    server.update_value.lock().unwrap()["knowledgeCode"]=json!(200);
    tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
    assert_eq!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).unwrap().unwrap()["revision"],11);
   }
  }
 }
 #[test]
 fn knowledge_one_media_denial_keeps_other_authorized_offline_articles(){
  let server=server();let access=LoopbackAccess::new(server.profile);let temp=tempfile::tempdir().unwrap();let path=temp.path().join("test.sqlite3");
  access.connect("S".repeat(43)).unwrap();
  server.update_value.lock().unwrap()["knowledgeSnapshot"]=json!({"schemaVersion":1,"revision":11,"categories":[],"retrieval":[],"cards":[{"id":"SYNTHETIC","version":1,"canRead":true,"visibility":"LOGIN","reader":{"demo":{"path":"/knowledge-v2/demos/99-synthetic.html"}}}]});
  tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
  assert_eq!(tauri::async_runtime::block_on(access.read_declared_knowledge_media(&path,"SYNTHETIC",1,"demos/99-synthetic.html")).unwrap_err(),"LOOPBACK_HTTP_403");
  assert_eq!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).unwrap().unwrap()["revision"],11);
  assert!(access.project_session().is_ok());
 }
 #[test]
 #[ignore="requires the approved R81 basic bundle"]
 fn knowledge_bundle_first_authorized_read_does_not_mask_corruption_clock_or_expiry(){
  let server=server();let access=LoopbackAccess::new(server.profile);let temp=tempfile::tempdir().unwrap();let path=temp.path().join("first.sqlite3");
  access.connect("S".repeat(43)).unwrap();
  let mut equivalent=crate::knowledge_bundle::basic().unwrap().unwrap();equivalent["revision"]=json!(11);
  for card in equivalent["cards"].as_array_mut().unwrap(){card["publishedAt"]=json!("2026-01-01T00:00:00Z");}
  server.update_value.lock().unwrap()["knowledgeSnapshot"]=equivalent.clone();
  assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).unwrap().is_none(),"a GEO receipt is not a knowledge grant");
  tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
  let cache=path.with_extension("platform-knowledge.sqlite3");assert_eq!(cache.parent(),Some(temp.path()));std::fs::remove_file(cache).unwrap();
  let first=tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).unwrap().unwrap();assert_eq!(first["cards"].as_array().unwrap().len(),192);
  let target=format!("{}:KnowledgeRead",crate::loopback_credential_store::target(server.profile));
  for case in ["corrupt","clock","expired"] {
   tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
   let bytes=access.credential_vault.read(&target).unwrap().unwrap();let mut row:Value=serde_json::from_slice(&bytes).unwrap();let now=crate::weather_authorization::now().unwrap();
   if case=="corrupt"{access.credential_vault.write(&target,b"invalid").unwrap();}
   else{if case=="clock"{row["last_seen"]=json!(now+100);}else{row["last_seen"]=json!(now-50);row["receipt"]["issuedAtEpochSeconds"]=json!(now-100);row["receipt"]["expiresAtEpochSeconds"]=json!(now-1);}
    access.credential_vault.write(&target,&serde_json::to_vec(&row).unwrap()).unwrap();}
   assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).is_err(),"invalid knowledge authorization cannot become a cache miss");
  }
  for change in ["withdrawn","member"] {
   let mut changed=equivalent.clone();changed["revision"]=json!(12);let removed=changed["cards"][0]["id"].clone();changed["retrieval"].as_array_mut().unwrap().retain(|r|r["id"]!=removed);
   if change=="withdrawn"{changed["cards"].as_array_mut().unwrap().remove(0);}else{let card=&mut changed["cards"][0];card["visibility"]=json!("MEMBER");card["canRead"]=json!(false);card["layers"]=json!([]);card["sources"]=json!([]);}
   server.update_value.lock().unwrap()["knowledgeSnapshot"]=changed;
   tauri::async_runtime::block_on(access.read_platform_knowledge(&path,true)).unwrap();
   let cache=path.with_extension("platform-knowledge.sqlite3");assert_eq!(cache.parent(),Some(temp.path()));std::fs::remove_file(cache).unwrap();
   assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).unwrap().is_none(),"a new authorized projection must not resurrect the old bundle");
  }

 }
 #[test]
 fn public_knowledge_uses_anonymous_transport_and_a_distinct_cache() {
  let server = server();
  let profile = server.profile;
  let access = LoopbackAccess::new(profile);
  let temp = tempfile::tempdir().unwrap();
  let path = temp.path().join("project.sqlite3");
  let guest = tauri::async_runtime::block_on(access.read_public_platform_knowledge(&path,true)).unwrap().unwrap();
  assert_eq!(guest["audience"], "GUEST");
  assert!(tauri::async_runtime::block_on(access.read_platform_knowledge(&path,false)).is_err());
  drop(server);
  let reopened = LoopbackAccess::new(profile);
  assert_eq!(tauri::async_runtime::block_on(reopened.read_public_platform_knowledge(&path,false)).unwrap(), Some(guest));
 }
 #[test]
 fn wechat_support_read_is_anonymous_and_isolates_errors_from_catalog_sign_in() {
  let server = server();
  let access = LoopbackAccess::new(server.profile);
  let read = || tauri::async_runtime::block_on(access.read_wechat_support());
  assert_eq!(read().unwrap(), json!({"url":null,"qrModules":null}));
  server.update_value.lock().unwrap()["wechatSupportCode"] = json!(401);
  assert_eq!(read().unwrap_err(), "WECHAT_SUPPORT_READ_FAILED:LOOPBACK_HTTP_401");
 }
 #[test]
 fn home_info_read_does_not_require_or_send_a_session() {
  let server = server();
  let access = LoopbackAccess::new(server.profile);
  let read = || tauri::async_runtime::block_on(access.read_desktop_home_info("CN"));
  assert_eq!(read().unwrap()["theme"], "公开首页");
  access.connect("S".repeat(43)).unwrap();
  assert_eq!(read().unwrap()["theme"], "公开首页");
 }
 #[test]
 fn map_source_is_read_without_a_session() {
  let server = server();
  let access = LoopbackAccess::new(server.profile);
  assert_eq!(tauri::async_runtime::block_on(access.read_map_source()).unwrap(), json!({"source":null}));
  assert_eq!(tauri::async_runtime::block_on(access.report_map_refused()).unwrap(), json!({"noted":true}));
 }
 #[test]
 fn publication_heads_are_read_without_a_session() {
  let server = server();
  let access = LoopbackAccess::new(server.profile);
  let heads = tauri::async_runtime::block_on(access.read_publication_heads()).unwrap();
  assert_eq!(heads["contents"]["tou"], 2);
  assert_eq!(heads["sequence"], 3);
 }
 #[test] fn saved_login_failure_and_current_401_never_preserve_usable_material(){
  let server=server();let access=LoopbackAccess::new(server.profile);
  assert!(access.connect_with_saved(Some("INVALID".into()),true).is_err());assert!(!access.status().unwrap().credential_saved);
  access.connect_with_saved(Some("S".repeat(43)),true).unwrap();
  let ticket=access.epoch.load(Ordering::SeqCst);
  assert_eq!(access.result::<()>(ticket,Err("LOOPBACK_HTTP_401".into())).unwrap_err(),"LOOPBACK_HTTP_401");
  let status=access.status().unwrap();assert!(!status.connected);assert!(!status.credential_saved);
  assert!(!serde_json::to_string(&status).unwrap().contains(&"S".repeat(43)));
 }
 #[test] fn saved_login_vault_failure_does_not_claim_saved_or_break_authenticated_connection(){
  use crate::loopback_credential_store::{CredentialVault,tests::MemoryVault};
  struct FailingVault(MemoryVault);
  impl CredentialVault for FailingVault{
   fn read(&self,key:&str)->Result<Option<Vec<u8>>,String>{self.0.read(key)}
   fn write(&self,_:&str,_:&[u8])->Result<(),String>{Err("SYNTHETIC_PRIVATE_ERROR".into())}
   fn delete(&self,key:&str)->Result<(),String>{self.0.delete(key)}
  }
  let server=server();let mut access=LoopbackAccess::new(server.profile);access.credential_vault=Arc::new(FailingVault(MemoryVault::default()));
  let status=access.connect_with_saved(Some("S".repeat(43)),true).unwrap();
  assert!(status.connected);assert!(!status.credential_saved);assert_eq!(status.credential_warning,Some("SAVE_FAILED"));
  assert_eq!(status.subject_display_name.as_deref(),Some("目录验收用户"));
  assert!(LoopbackAccess::new(server.profile).status().unwrap().subject_display_name.is_none());
  assert!(!serde_json::to_string(&status).unwrap().contains("SYNTHETIC_PRIVATE_ERROR"));
 }
 #[test] fn saved_login_expiry_removes_the_copy_without_extending_authorization(){
  let access=LoopbackAccess::new(Profile::named("local").unwrap());let at=crate::weather_authorization::now().unwrap();
  let bytes=crate::loopback_credential_store::SavedCredential::encode(access.profile,&"S".repeat(43),at,at-1).unwrap();
  let key=crate::loopback_credential_store::target(access.profile);access.credential_vault.write(&key,&bytes).unwrap();
  let status=access.status().unwrap();assert!(!status.credential_saved);assert_eq!(status.credential_warning,Some("EXPIRED"));
  assert!(access.credential_vault.read(&key).unwrap().is_none());assert!(access.connect_with_saved(None,true).is_err());
 }
 #[test] fn saved_login_late_authentication_cannot_save_after_explicit_logout(){
  let server=server();server.preview_hold.store(true,Ordering::SeqCst);
  let access=Arc::new(LoopbackAccess::new(server.profile));let pending=access.clone();
  let thread=std::thread::spawn(move||pending.connect_with_saved(Some("S".repeat(43)),true));
  let deadline=std::time::Instant::now()+Duration::from_secs(3);
  while std::time::Instant::now()<deadline&&!server.seen.lock().unwrap().iter().any(|r|r.starts_with("GET /api/v1/acceptance/desktop-read-context?")){std::thread::sleep(Duration::from_millis(2));}
  let observed=server.seen.lock().unwrap().iter().any(|r|r.starts_with("GET /api/v1/acceptance/desktop-read-context?"));
  access.logout().unwrap();server.preview_hold.store(false,Ordering::SeqCst);
  assert!(observed);assert_eq!(thread.join().unwrap().err().unwrap(),"LOOPBACK_STALE_OPERATION");
  let status=access.status().unwrap();assert!(!status.connected);assert!(!status.credential_saved);
 }
 #[test]
 fn data_recognition_http_checks_current_head_reuses_full_rules_and_preserves_history_on_stop(){
  let server=server();product_fixture(&server);let value=json!({"countryCode":"CN","category":"DATA_RECOGNITION_PLUGIN","projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[crate::data_recognition::tests::record()]});
  let url="/api/v2/system/data-recognition-plugin?countryCode=CN&projectType=COMMERCIAL_INDUSTRIAL";let head_url="/api/v2/system/data-recognition-plugin/head?countryCode=CN&projectType=COMMERCIAL_INDUSTRIAL";
  {let mut v=server.update_value.lock().unwrap();v["simulationPresetReplies"][url]=value.clone();v["simulationPresetReplies"][head_url]=crate::data_recognition::head(&value);}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let tmp=tempfile::tempdir().unwrap();let path=tmp.path().join("recognition.sqlite");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.data_recognition_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",true).unwrap(),value);let before=server.seen.lock().unwrap().len();assert_eq!(access.data_recognition_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",false).unwrap(),value);
  assert!(!server.seen.lock().unwrap()[before..].iter().any(|v|v.starts_with(&format!("GET {url}"))));
  server.update_value.lock().unwrap()["simulationPresetCode"]=json!(503);assert!(access.data_recognition_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",true).is_err());server.update_value.lock().unwrap()["simulationPresetCode"]=json!(200);
  let stopped=json!({"countryCode":"CN","category":"DATA_RECOGNITION_PLUGIN","projectType":"COMMERCIAL_INDUSTRIAL","revision":3,"status":"STOPPED","items":[]});{let mut v=server.update_value.lock().unwrap();v["simulationPresetReplies"][url]=stopped.clone();v["simulationPresetReplies"][head_url]=crate::data_recognition::head(&stopped);}
  assert_eq!(access.data_recognition_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",true).unwrap(),stopped);let rid=value["items"][0]["releaseId"].as_str().unwrap();assert_eq!(access.data_recognition_release_cached(&path,"CN",rid).unwrap(),value["items"][0]);access.logout().unwrap();assert!(access.data_recognition_release_cached(&path,"CN",rid).is_err());
 }
 #[test]
 fn data_recognition_logout_during_network_cannot_install_late_rules(){
  let server=server();product_fixture(&server);let value=json!({"countryCode":"CN","category":"DATA_RECOGNITION_PLUGIN","projectType":"COMMERCIAL_INDUSTRIAL","revision":0,"status":"MISSING","items":[]});let url="/api/v2/system/data-recognition-plugin?countryCode=CN&projectType=COMMERCIAL_INDUSTRIAL";let head_url="/api/v2/system/data-recognition-plugin/head?countryCode=CN&projectType=COMMERCIAL_INDUSTRIAL";
  {let mut v=server.update_value.lock().unwrap();v["simulationPresetReplies"][url]=value.clone();v["simulationPresetReplies"][head_url]=crate::data_recognition::head(&value);}
  let access=Arc::new(LoopbackAccess::new(server.profile));access.connect("S".repeat(43)).unwrap();let tmp=tempfile::tempdir().unwrap();let path=tmp.path().join("late.sqlite");crate::working_draft::open_database(&path).unwrap();server.preview_hold.store(true,Ordering::SeqCst);
  let worker=access.clone();let target=path.clone();let thread=std::thread::spawn(move||worker.data_recognition_cached(&target,"CN","COMMERCIAL_INDUSTRIAL",true));let mut observed=false;
  for _ in 0..1000{if server.seen.lock().unwrap().iter().any(|v|v.starts_with(&format!("GET {head_url}"))){observed=true;break;}std::thread::sleep(Duration::from_millis(2));}
  access.logout().unwrap();server.preview_hold.store(false,Ordering::SeqCst);assert!(observed);assert!(thread.join().unwrap().is_err());let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::data_recognition::read(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap().is_none());
 }
 fn preset_reply(server:&Server,category:&str,value:Value){
  server.update_value.lock().unwrap()["simulationPresetReplies"][format!("/api/v2/system/simulation-presets?countryCode=CN&category={category}&projectType=COMMERCIAL_INDUSTRIAL")]=value;
 }
 #[test]
 fn coupled_parameter_suite_http_head_only_atomic_three_class_ack_and_retained_history(){
  let server=server();product_fixture(&server);
  let golden:Value=serde_json::from_str(include_str!("../../../../contracts/coupled-parameter-suite/v1/golden-cases.json")).unwrap();
  let body=|pair:&Value,revision:i64|json!({"contractVersion":"1.0.0","countryCode":"CN","projectType":pair["payload"]["projectType"],"revision":revision,"status":"PUBLISHED","suite":pair});
  let first=body(&golden["suites"][1],2);
  {let mut v=server.update_value.lock().unwrap();v["simulationPresetReplies"]["/api/v2/system/coupled-parameter-suites?countryCode=CN&projectType=COMMERCIAL_INDUSTRIAL"]=first.clone();
   for t in v["check"]["targets"].as_array_mut().unwrap(){t["changed"]=json!(false);}}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("suite.sqlite3");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.coupled_parameter_suite_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",false).unwrap(),first);
  let scope=server.profile.scope("CN");let epoch=access.update_bootstrap(&path,&scope).unwrap()["context"]["sessionEpoch"].as_u64().unwrap();
  let items=golden["suites"].as_array().unwrap().iter().map(|p|json!({"projectType":p["payload"]["projectType"],"status":"PUBLISHED","releaseId":p["profile"]["releaseId"],"suiteSha256":p["suiteSha256"]})).collect::<Vec<_>>();
  {let mut v=server.update_value.lock().unwrap();
   v["simulationPresetReplies"]["/api/v2/system/coupled-parameter-suites/head?countryCode=CN"]=json!({"contractVersion":"1.0.0","countryCode":"CN","revision":3,"items":items});
   for pair in golden["suites"].as_array().unwrap(){let project=pair["payload"]["projectType"].as_str().unwrap();v["simulationPresetReplies"][format!("/api/v2/system/coupled-parameter-suites?countryCode=CN&projectType={project}")]=body(pair,3);}
  }
  let before=server.seen.lock().unwrap().len();let check=access.check_updates(&path,&scope,epoch).unwrap();
  assert!(check["changedCategories"].as_array().unwrap().contains(&json!("COUPLED_PARAMETER_SUITE")));
  assert!(!server.seen.lock().unwrap()[before..].iter().any(|r|r.starts_with("GET /api/v2/system/coupled-parameter-suites?")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER suite_ack_fail BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'TEST_SUITE_ACK'); END;").unwrap();}
  assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap_err().contains("TEST_SUITE_ACK"));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();
   assert_eq!(crate::coupled_parameter_suite::read(&db,"CN","COMMERCIAL_INDUSTRIAL").unwrap(),first);
   assert!(crate::coupled_parameter_suite::head(&db,"CN","RESIDENTIAL").unwrap().is_none());
   db.execute_batch("DROP TRIGGER suite_ack_fail").unwrap();
  }
  assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap().contains(&"COUPLED_PARAMETER_SUITE".into()));
  for p in crate::coupled_parameter_suite::PROJECTS{assert_eq!(access.coupled_parameter_suite_cached(&path,"CN",p,false).unwrap()["revision"],3);}
  let release=golden["suites"][1]["profile"]["releaseId"].as_str().unwrap();
  assert_eq!(access.coupled_parameter_suite_release_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",release).unwrap(),golden["suites"][1]);
  access.logout().unwrap();assert!(access.coupled_parameter_suite_cached(&path,"CN","COMMERCIAL_INDUSTRIAL",false).is_err());
 }
 #[test]
 fn simulation_presets_coupled_uses_existing_same_origin_and_stopped_head_not_old_default(){
  use crate::simulation_presets::tests::coupled_record;
  let server=server();product_fixture(&server);let category="COUPLED_SIMULATION_PROFILE";
  let first=json!({"countryCode":"CN","category":category,"projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[coupled_record()]});
  preset_reply(&server,category,first.clone());let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("coupled.sqlite3");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.simulation_presets_cached(&path,"CN",category,"COMMERCIAL_INDUSTRIAL",true).unwrap(),first);
  let before=server.seen.lock().unwrap().len();assert_eq!(access.simulation_presets_cached(&path,"CN",category,"COMMERCIAL_INDUSTRIAL",false).unwrap(),first);
  assert_eq!(server.seen.lock().unwrap().len(),before);
  let stopped=json!({"countryCode":"CN","category":category,"projectType":"COMMERCIAL_INDUSTRIAL","revision":3,"status":"STOPPED","items":[]});preset_reply(&server,category,stopped.clone());
  assert_eq!(access.simulation_presets_cached(&path,"CN",category,"COMMERCIAL_INDUSTRIAL",true).unwrap(),stopped);
  assert!(server.seen.lock().unwrap().iter().filter(|r|r.contains("simulation-presets")).all(|r|r.contains("category=COUPLED_SIMULATION_PROFILE")&&r.contains("authorization: Bearer ")));
 }
 #[test]
 fn simulation_presets_consumer_installs_then_reads_locally_and_failed_refresh_preserves_exact_previous(){
  use crate::simulation_presets::tests::{record,snapshot};
  let server=server();product_fixture(&server);let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");preset_reply(&server,"CABLE_LOSS_PROFILE",first.clone());
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("presets.sqlite3");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",false).unwrap(),first);
  let before=server.seen.lock().unwrap().len();
  assert_eq!(access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",false).unwrap(),first);assert_eq!(server.seen.lock().unwrap().len(),before);
  server.update_value.lock().unwrap()["simulationPresetCode"]=json!(503);
  assert!(access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",true).is_err());
  assert_eq!(crate::simulation_presets::read_current(&crate::working_draft::open_initialized_database(&path).unwrap(),"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL").unwrap(),first);
  server.update_value.lock().unwrap()["simulationPresetCode"]=json!(200);let stopped=snapshot(3,vec![],"STOPPED");preset_reply(&server,"CABLE_LOSS_PROFILE",stopped.clone());
  assert_eq!(access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",true).unwrap(),stopped);
  assert!(server.seen.lock().unwrap().iter().filter(|r|r.contains("/simulation-presets?")).all(|r|r.contains("countryCode=CN&category=CABLE_LOSS_PROFILE&projectType=COMMERCIAL_INDUSTRIAL")));
 }
 #[test]
 fn simulation_presets_consumer_pins_history_and_missing_dependency_never_half_installs(){
  use crate::simulation_presets::tests::{record,dc_record,pv_record};
  let server=server();product_fixture(&server);
  let current=json!({"countryCode":"CN","category":"PV_FORMAL_DEFAULTS","projectType":"COMMERCIAL_INDUSTRIAL","revision":2,"status":"PUBLISHED","items":[pv_record()]});preset_reply(&server,"PV_FORMAL_DEFAULTS",current.clone());
  for mut row in [record(1,"100"),dc_record()]{row["status"]=json!("INACTIVE");let id=row["releaseId"].as_str().unwrap().to_owned();
   server.update_value.lock().unwrap()["simulationPresetReplies"][format!("/api/v2/system/simulation-presets/releases/{id}?countryCode=CN&category=CABLE_LOSS_PROFILE")]=row;}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("pv.sqlite3");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.simulation_presets_cached(&path,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",true).unwrap(),current);
  let id=dc_record()["releaseId"].as_str().unwrap().to_owned();server.update_value.lock().unwrap()["simulationPresetReplies"][format!("/api/v2/system/simulation-presets/releases/{id}?countryCode=CN&category=CABLE_LOSS_PROFILE")]=Value::Null;
  let missing=temp.path().join("missing.sqlite3");crate::working_draft::open_database(&missing).unwrap();assert!(access.simulation_presets_cached(&missing,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL",true).is_err());
  let db=crate::working_draft::open_initialized_database(&missing).unwrap();assert!(crate::simulation_presets::head(&db,"CN","PV_FORMAL_DEFAULTS","COMMERCIAL_INDUSTRIAL").unwrap().is_none());
  assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),0);
 }
 #[test]
 fn simulation_presets_consumer_history_reads_only_exact_authorized_local_release(){
  use crate::simulation_presets::tests::{record,snapshot};
  let server=server();product_fixture(&server);let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");preset_reply(&server,"CABLE_LOSS_PROFILE",first);
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("history.sqlite3");crate::working_draft::open_database(&path).unwrap();
  access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",false).unwrap();let original=record(1,"100");let id=original["releaseId"].as_str().unwrap();
  let before=server.seen.lock().unwrap().len();server.update_value.lock().unwrap()["simulationPresetCode"]=json!(503);
  assert_eq!(access.simulation_preset_release_cached(&path,"CN","CABLE_LOSS_PROFILE",id).unwrap(),original);
  assert!(access.simulation_preset_release_cached(&path,"VN","CABLE_LOSS_PROFILE",id).is_err());
  assert!(access.simulation_preset_release_cached(&path,"CN","PV_FORMAL_DEFAULTS",id).is_err());
  assert!(access.simulation_preset_release_cached(&path,"CN","CABLE_LOSS_PROFILE","00000000-0000-4000-8000-000000000999").is_err());
  assert_eq!(server.seen.lock().unwrap().len(),before);
  access.logout().unwrap();assert!(access.simulation_preset_release_cached(&path,"CN","CABLE_LOSS_PROFILE",id).is_err());
 }
 #[test]
 fn simulation_presets_consumer_requires_existing_product_read_right_before_database_or_network(){
  let server=server();let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("denied.sqlite3");
  let before=server.seen.lock().unwrap().len();assert!(access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",true).is_err());
  assert_eq!(server.seen.lock().unwrap().len(),before);assert!(!path.exists());
  assert!(access.simulation_preset_release_cached(&path,"CN","CABLE_LOSS_PROFILE","00000000-0000-4000-8000-000000000001").is_err());
  assert_eq!(server.seen.lock().unwrap().len(),before);assert!(!path.exists());
 }
 #[test]
 fn simulation_presets_consumer_disconnect_during_refresh_cannot_install_into_the_old_context(){
  use crate::simulation_presets::tests::{record,snapshot};
  let server=server();product_fixture(&server);let first=snapshot(2,vec![record(1,"100")],"PUBLISHED");preset_reply(&server,"CABLE_LOSS_PROFILE",first.clone());
  let access=std::sync::Arc::new(LoopbackAccess::new(server.profile));access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("context.sqlite3");crate::working_draft::open_database(&path).unwrap();
  access.simulation_presets_cached(&path,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",true).unwrap();
  let before=server.seen.lock().unwrap().len();preset_reply(&server,"CABLE_LOSS_PROFILE",snapshot(4,vec![record(2,"200")],"PUBLISHED"));server.preview_hold.store(true,Ordering::SeqCst);
  let worker=access.clone();let target=path.clone();let pending=std::thread::spawn(move||worker.simulation_presets_cached(&target,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL",true));
  let deadline=std::time::Instant::now()+Duration::from_secs(3);
  while server.seen.lock().unwrap().len()==before&&std::time::Instant::now()<deadline{std::thread::sleep(Duration::from_millis(2));}
  let requested=server.seen.lock().unwrap().len()>before;access.logout().unwrap();server.preview_hold.store(false,Ordering::SeqCst);
  assert!(requested);assert_eq!(pending.join().unwrap(),Err("LOOPBACK_STALE_OPERATION".into()));
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::simulation_presets::read_current(&db,"CN","CABLE_LOSS_PROFILE","COMMERCIAL_INDUSTRIAL").unwrap(),first);
 }
 fn wind_record(raw:&str,calculation:&str)->Value{
  let configuration=json!({"kind":"REGIONAL","regionObjectId":"00000000-0000-4000-8000-000000000001","regionCode":"CN_P_11","regionLevel":"PROVINCE","sourceCoefficient":raw,"calculationCoefficient":calculation,"sourceRef":"SYNTHETIC","sourceSha256":"a".repeat(64)});
  json!({"countryCode":"CN","parameterId":"WIND-REGION","revision":2,"status":"PUBLISHED","configurationVersion":"00000000-0000-4000-8000-000000000002","contentSha256":rt8_sha(&serde_json::to_vec(&configuration).unwrap()),"configuration":configuration})
 }
 #[test]fn wind_catalog_bootstrap_local_read_delta_ack_failure_and_recheck_use_original_update_chain(){
  let server=server();product_fixture(&server);
  {let mut v=server.update_value.lock().unwrap();v["windHead"]=json!({"countryCode":"CN","windRevision":1});v["windPages"]["0"]=json!({"countryCode":"CN","revision":1,"nextRevision":1,"hasMore":false,"items":[{"revision":1,"parameterId":"WIND-REGION","record":wind_record("0.243754","0.2438")}]});for target in v["check"]["targets"].as_array_mut().unwrap(){target["changed"]=json!(false);}}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind.sqlite3");crate::working_draft::open_database(&path).unwrap();access.initialize_products(&path,"CN").unwrap();
  assert!(!server.seen.lock().unwrap().iter().any(|r|r.contains("/wind-parameters/")));
  let regions=vec!["00000000-0000-4000-8000-000000000001".to_string()];
  let first=access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap();assert_eq!(first["items"][0],wind_record("0.243754","0.2438"));
  let requests=server.seen.lock().unwrap().len();assert_eq!(access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap(),first);assert_eq!(server.seen.lock().unwrap().len(),requests);
  {let mut v=server.update_value.lock().unwrap();v["windHead"]["windRevision"]=json!(2);v["windPages"]["1"]=json!({"countryCode":"CN","revision":2,"nextRevision":2,"hasMore":false,"items":[{"revision":2,"parameterId":"WIND-REGION","record":wind_record("0.123450","0.1235")}]});}
  let scope=server.profile.scope("CN");let epoch=access.update_bootstrap(&path,&scope).unwrap()["context"]["sessionEpoch"].as_u64().unwrap();
  assert!(access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER wind_ack_fail BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'WIND_ACK_FAILURE'); END;").unwrap();}
  assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap_err().contains("WIND_ACK_FAILURE"));
  assert_eq!(access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap(),first);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("DROP TRIGGER wind_ack_fail;").unwrap();}
  assert_eq!(access.apply_independent_updates(&path,&scope,epoch).unwrap(),vec!["PRODUCT_CATALOG"]);
  let second=access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap();assert_eq!(second["windRevision"],2);assert_eq!(second["items"][0],wind_record("0.123450","0.1235"));
  assert!(!access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
 }
 #[test]fn wind_catalog_requires_original_product_read_permission_before_network_or_cache_mutation(){
  let server=server();let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind.sqlite3");crate::working_draft::open_database(&path).unwrap();let before=server.seen.lock().unwrap().len();
  assert_eq!(access.wind_parameters_cached(&path,"CN","WT-M-100",&[]).unwrap_err(),"CATALOG_READ_AUTHORIZATION_REQUIRED");
  assert_eq!(access.wind_parameters_read(&path,"CN","WT-M-100",&[],true).unwrap_err(),"CATALOG_READ_AUTHORIZATION_REQUIRED");
  assert_eq!(server.seen.lock().unwrap().len(),before);let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::wind_parameters::head(&db,"CN").unwrap().is_none());
 }
 #[test]fn wind_explicit_refresh_uses_delta_chain_and_preserves_replica_on_invalid_payload(){
  let server=server();product_fixture(&server);
  let original=wind_record("0.243754","0.2438");let mut revised=original.clone();
  let c=&mut revised["configuration"];c["referenceRegionName"]=json!("示例省");c["referenceHours"]=json!("1000");c["referenceStatisticsYear"]=json!(2023);c["referencePrecision"]=json!("约值");c["referenceHoursRange"]=json!("陆上900–1100；海上1200–1400");c["referenceRangeSource"]=json!("用户提供参考资料");
  revised["contentSha256"]=json!(rt8_sha(&serde_json::to_vec(&revised["configuration"]).unwrap()));
  {let mut v=server.update_value.lock().unwrap();v["windHead"]=json!({"countryCode":"CN","windRevision":1});v["windPages"]["0"]=json!({"countryCode":"CN","revision":1,"nextRevision":1,"hasMore":false,"items":[{"revision":1,"parameterId":"WIND-REGION","record":original}]});}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind-refresh.sqlite3");crate::working_draft::open_database(&path).unwrap();
  access.initialize_products(&path,"CN").unwrap();let regions=vec!["00000000-0000-4000-8000-000000000001".into()];
  let first=access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap();
  {let mut v=server.update_value.lock().unwrap();v["windHead"]["windRevision"]=json!(2);let mut bad=revised.clone();bad["contentSha256"]=json!("0".repeat(64));v["windPages"]["1"]=json!({"countryCode":"CN","revision":2,"nextRevision":2,"hasMore":false,"items":[{"revision":2,"parameterId":"WIND-REGION","record":bad}]});}
  assert_eq!(access.wind_parameters_read(&path,"CN","WT-M-100",&regions,true).unwrap_err(),"WIND_PARAMETERS_RESPONSE_INVALID");
  assert_eq!(access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap(),first);
  {let mut v=server.update_value.lock().unwrap();v["windPages"]["1"]["items"][0]["record"]=revised.clone();}
  let second=access.wind_parameters_read(&path,"CN","WT-M-100",&regions,true).unwrap();assert_eq!(second["windRevision"],2);assert_eq!(second["items"][0],revised);
  assert_eq!(second["items"][0]["configuration"]["calculationCoefficient"],first["items"][0]["configuration"]["calculationCoefficient"]);
  let requests=server.seen.lock().unwrap().len();assert_eq!(access.wind_parameters_cached(&path,"CN","WT-M-100",&regions).unwrap(),second);assert_eq!(server.seen.lock().unwrap().len(),requests);
  access.logout().unwrap();assert!(access.wind_parameters_read(&path,"CN","WT-M-100",&regions,true).is_err());
 }
 #[test]fn wind_catalog_bad_hash_country_page_and_target_drift_never_install_a_head(){
  for fault in ["HASH","COUNTRY","PAGE","DRIFT"]{
   let server=server();product_fixture(&server);
   {let mut v=server.update_value.lock().unwrap();let mut record=wind_record("0.243754","0.2438");
    if fault=="HASH"{record["contentSha256"]=json!("0".repeat(64));}if fault=="COUNTRY"{record["countryCode"]=json!("VN");}
    v["windHead"]=json!({"countryCode":"CN","windRevision":1});v["windPages"]["0"]=json!({"countryCode":"CN","revision":1,"nextRevision":1,"hasMore":false,"items":[{"revision":1,"parameterId":"WIND-REGION","record":record}]});
    if fault=="PAGE"{v["windPages"]["0"]["nextRevision"]=json!(0);}v["windDrift"]=json!(fault=="DRIFT");}
   let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind.sqlite3");crate::working_draft::open_database(&path).unwrap();access.initialize_products(&path,"CN").unwrap();
   assert!(access.wind_parameters_cached(&path,"CN","WT-M-100",&[]).is_err(),"{fault}");let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::wind_parameters::head(&db,"CN").unwrap().is_none());
   assert_eq!(db.query_row("SELECT count(*) FROM platform_wind_parameter",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  }
 }
 #[test]fn wind_defaults_refresh_reads_local_and_does_not_touch_storage_thresholds(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let temp=tempfile::tempdir().unwrap();let path=temp.path().join("wind.sqlite3");crate::working_draft::open_database(&path).unwrap();access.initialize_products(&path,"CN").unwrap();
  let record=json!({"modelCode":"WIND","revision":1,"defaults":{"ratedCapacityKva":"630","safetyRatio":"0.9","generationUtilizationRatio":"0.8"},"threshold":null});
  server.update_value.lock().unwrap()["previewDefaults"]=record.clone();
  assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","WIND",true).unwrap(),record);
  let before=server.seen.lock().unwrap().len();assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","WIND",false).unwrap(),record);assert_eq!(server.seen.lock().unwrap().len(),before);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::storage_threshold_settings::read_default(&db).unwrap().is_none());
  access.logout().unwrap();assert!(access.wind_parameters_cached(&path,"CN","WT-M-100",&[]).is_err());
 }
 #[test]fn scene_metadata_http_bootstraps_existing_product_install_and_reopens_without_network(){
  let server=server();product_fixture(&server);
  let reference=json!({"sceneId":"PV-C-GENERAL","name":"一般工商业光伏","modelCode":"PV","primaryClass":"工商业","order":1,
   "sourceVersion":"V1.0.1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":[]},"manualOnlyProductIds":[],
   "conditions":"原专业条件","taxonomyVersion":"V1.0","taxonomySha256":"b".repeat(64),"taxonomyDocumentId":"SCENE-TAXONOMY-001",
   "mappingDocumentId":"SCENE-PRODUCT-MAP-001","taxonomyLine":10,"mappingLine":20});
  {let mut values=server.update_value.lock().unwrap();values["referencePages"]["0"]=json!({"revision":0,"items":[reference],"total":1});}
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let directory=tempfile::tempdir().unwrap();let path=directory.path().join("metadata.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
   crate::product_catalog::apply_platform_in_transaction(&tx,0,2,&[],0,&[]).unwrap();
   crate::scene_methods::apply(&tx,&crate::scene_methods::StagedUpdate{country:"CN".into(),previous:None,
    head:json!({"countryCode":"CN","support":"UNSUPPORTED"}),rows:vec![]}).unwrap();tx.commit().unwrap();}
  let before=server.seen.lock().unwrap().len();access.initialize_products(&path,"CN").unwrap();
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();
   assert_eq!(crate::scene_library::metadata_state(&db).unwrap(),json!({"revision":0,"installed":true}));
   let raw:String=db.query_row("SELECT reference_json FROM platform_scene_reference WHERE base_scene_id='PV-C-GENERAL'",[],|r|r.get(0)).unwrap();assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(),reference);
   assert_eq!(crate::scene_library::list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);}
  let requests=server.seen.lock().unwrap().clone();assert!(requests[before..].iter().any(|r|r.contains("projection=reference")));
  assert!(!requests[before..].iter().any(|r|r.contains("/products/changes?")||r.contains("/admin/")||r.contains("/methods/")));
  access.initialize_products(&path,"CN").unwrap();assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_library::metadata_state(&db).unwrap()["installed"],true);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
 }
 #[test]fn scene_metadata_configuration_only_http_404_migrations_and_atomic_install(){
  let server=server();product_fixture(&server);scene_metadata_fixture(&server);
  server.update_value.lock().unwrap()["methodCode"]=json!(404);
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("configuration-only.sqlite3");
  let personal={
   let mut db=rusqlite::Connection::open(&path).unwrap();
   let root=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../database/sqlite/migrations");
   let mut scripts:Vec<_>=std::fs::read_dir(root).unwrap().map(|e|e.unwrap().path()).filter(|p|{
    let name=p.file_name().unwrap().to_str().unwrap();name.ends_with(".up.sql")&&name.get(..6).and_then(|s|s.parse::<u32>().ok()).is_some_and(|n|n<=21)
   }).collect();scripts.sort();assert_eq!(scripts.len(),21);
   for script in scripts{db.execute_batch(&std::fs::read_to_string(script).unwrap()).unwrap();}
   db.execute("INSERT INTO project(project_id,project_kind,created_at) VALUES('00000000-0000-4000-8000-000000000099','SINGLE_ENTERPRISE','2026-01-01T00:00:00Z')",[]).unwrap();
   let personal=crate::product_catalog::save(&mut db,"LOCAL",None,None,&product_item("PERSONAL-UNCHANGED",1)["current"]["draft"],None).unwrap();
   crate::working_draft::apply_migrations(&mut db).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
   for table in ["platform_scene_method_state","platform_scene_method","platform_storage_threshold_default","personal_storage_threshold"]{
    assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);
   }
   assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version IN ('000022_scene_methods','000023_storage_threshold_settings','000024_scene_configuration_private')",[],|r|r.get::<_,i64>(0)).unwrap(),3);
   db.execute_batch("CREATE TRIGGER synthetic_method_install_failure BEFORE INSERT ON platform_scene_method_state BEGIN SELECT RAISE(ABORT,'configuration-only rollback'); END;").unwrap();
   personal
  };
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  assert!(access.initialize_products(&path,"CN").unwrap_err().contains("configuration-only rollback"));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();
   assert!(!crate::product_catalog::installed(&db).unwrap());
   assert_eq!(crate::scene_library::metadata_state(&db).unwrap(),json!({"revision":0,"installed":false}));
   assert!(crate::scene_methods::state(&db,"CN").unwrap().is_none());
   assert_eq!(db.query_row("SELECT count(*) FROM platform_scene_reference",[],|r|r.get::<_,i64>(0)).unwrap(),0);
   assert_eq!(crate::product_catalog::read(&db,"PERSONAL","LOCAL",personal["productId"].as_str().unwrap()).unwrap(),personal);
   db.execute_batch("DROP TRIGGER synthetic_method_install_failure;").unwrap();
  }
  access.initialize_products(&path,"CN").unwrap();
  let requests=server.seen.lock().unwrap().clone();assert!(requests.iter().any(|r|r.starts_with("GET /api/v2/catalog/product-scenes/methods/head?")));
  assert!(!requests.iter().any(|r|r.contains("/methods/changes?")||r.contains("storage-threshold")||r.contains("/preview")));
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(crate::product_catalog::head(&db).unwrap(),json!({"productRevision":2,"sceneRevision":2}));
  assert_eq!(crate::scene_library::metadata_state(&db).unwrap(),json!({"revision":2,"installed":true}));
  assert_eq!(crate::scene_methods::observation(&db,"CN").unwrap(),Some(json!({"countryCode":"CN","support":"UNSUPPORTED"})));
  assert_eq!(crate::scene_library::list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],2);
  assert_eq!(crate::product_catalog::read(&db,"PERSONAL","LOCAL",personal["productId"].as_str().unwrap()).unwrap(),personal);
  assert_eq!(db.query_row("SELECT project_kind||'|'||created_at FROM project WHERE project_id='00000000-0000-4000-8000-000000000099'",[],|r|r.get::<_,String>(0)).unwrap(),"SINGLE_ENTERPRISE|2026-01-01T00:00:00Z");
  for table in ["platform_scene_method","platform_storage_threshold_default","personal_storage_threshold"]{
   assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);
  }
  drop(db);access.initialize_products(&path,"CN").unwrap();assert_eq!(server.seen.lock().unwrap().len(),requests.len());
 }
 fn scene_metadata_fixture(server:&Server){
  let reference=json!({"sceneId":"PV-C-GENERAL","name":"一般工商业光伏","modelCode":"PV","primaryClass":"工商业","order":1,
   "sourceVersion":"V1.0.1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":[]},"manualOnlyProductIds":[],"conditions":"完整原条件",
   "taxonomyVersion":"V1.0","taxonomySha256":"b".repeat(64),"taxonomyDocumentId":"SCENE-TAXONOMY-001","mappingDocumentId":"SCENE-PRODUCT-MAP-001","taxonomyLine":17,"mappingLine":29});
  let mut second=reference.clone();second["sceneId"]=json!("PV-C-PV_ESS");second["name"]=json!("光储一体");second["order"]=json!(2);second["roles"]["STORAGE"]=json!([]);
  let config=|id:&str,r:&Value|json!({"configurationId":id,"baseSceneId":r["sceneId"],"ownership":"PLATFORM","ownerUserId":null,"revision":1,
   "status":"PUBLISHED","reference":r,"roles":{"PV_MODULE":[]},"ruleVersion":"synthetic-rule","updatedBy":"synthetic-admin"});
  let first=config("00000000-0000-4000-8000-000000000031",&reference);let next=config("00000000-0000-4000-8000-000000000032",&second);
  let mut values=server.update_value.lock().unwrap();values["productHead"]=json!({"productRevision":2,"sceneRevision":2});
  values["referencePages"]=json!({"0":{"revision":2,"total":2,"items":[reference]},"1":{"revision":2,"total":2,"items":[second]}});
  values["configurationPages"]=json!({"0":{"revision":2,"nextRevision":1,"hasMore":true,"items":[{"configurationId":first["configurationId"],"revision":1,"current":first}]},
   "1":{"revision":2,"nextRevision":2,"hasMore":false,"items":[{"configurationId":next["configurationId"],"revision":2,"current":next}]}});
  values["productScenes"]=json!({"revision":2,"items":[]});for target in values["check"]["targets"].as_array_mut().unwrap(){target["changed"]=json!(false);}
 }
 #[test]fn scene_metadata_http_bounded_pages_and_original_ack_transaction_preserve_saved_local(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("metadata-update.sqlite3");crate::working_draft::open_database(&path).unwrap();access.initialize_products(&path,"CN").unwrap();
  scene_metadata_fixture(&server);
  let scope=server.profile.scope("CN");let boot=access.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  assert!(access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_scene_ack_failure BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic scene rollback'); END;").unwrap();}
  let before=server.seen.lock().unwrap().len();assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap_err().contains("synthetic scene rollback"));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::product_catalog::head(&db).unwrap()["sceneRevision"],0);
   assert_eq!(crate::scene_library::metadata_state(&db).unwrap()["revision"],0);assert_eq!(crate::scene_library::list(&db,"PLATFORM","LOCAL",None,None,None,"",50,0).unwrap()["total"],0);
   assert_eq!(db.query_row("SELECT count(*) FROM platform_scene_reference",[],|r|r.get::<_,i64>(0)).unwrap(),0);db.execute_batch("DROP TRIGGER synthetic_scene_ack_failure;").unwrap();}
  assert_eq!(access.apply_independent_updates(&path,&scope,epoch).unwrap(),vec!["PRODUCT_CATALOG"]);
  let saved={let mut db=crate::working_draft::open_initialized_database(&path).unwrap();let config=crate::scene_library::read(&db,"PLATFORM","LOCAL","00000000-0000-4000-8000-000000000031").unwrap();
   assert_eq!(config["reference"]["taxonomyLine"],17);assert_eq!(config["reference"]["mappingLine"],29);
   crate::scene_library::save(&mut db,"LOCAL",None,None,&json!({"baseSceneId":config["baseSceneId"],"reference":config["reference"],"roles":config["roles"]})).unwrap()};
  let logs=server.seen.lock().unwrap().clone();for offset in [0,1]{assert!(logs[before..].iter().any(|s|s.contains(&format!("projection=reference&throughRevision=2&limit=200&offset={offset}"))));}
  for after in [0,1]{assert!(logs[before..].iter().any(|s|s.contains(&format!("projection=configuration&afterRevision={after}&throughRevision=2&limit=200"))));}
  assert!(!access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_library::metadata_state(&db).unwrap()["revision"],2);
  assert_eq!(crate::scene_library::read(&db,"PERSONAL","LOCAL",saved["configurationId"].as_str().unwrap()).unwrap(),saved);
  drop(db);
  {let mut values=server.update_value.lock().unwrap();values["productHead"]["sceneRevision"]=json!(3);values["productScenes"]=json!({"revision":3,"items":[]});
   for page in values["referencePages"].as_object_mut().unwrap().values_mut(){page["revision"]=json!(3);}
   values["configurationPages"]["2"]=json!({"revision":3,"nextRevision":3,"hasMore":false,"items":[{"configurationId":"00000000-0000-4000-8000-000000000031","revision":3,"current":null}]});}
  access.check_updates(&path,&scope,epoch).unwrap();access.apply_independent_updates(&path,&scope,epoch).unwrap();
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::scene_library::read(&db,"PLATFORM","LOCAL","00000000-0000-4000-8000-000000000031").is_err());
  assert_eq!(crate::scene_library::read(&db,"PERSONAL","LOCAL",saved["configurationId"].as_str().unwrap()).unwrap(),saved);
 }
 #[test]fn scene_metadata_http_bad_pages_or_service_failure_never_half_install_products(){
  for kind in ["bad-cursor","empty-reference-page","forbidden"]{
   let server=server();product_fixture(&server);scene_metadata_fixture(&server);
   {let mut values=server.update_value.lock().unwrap();match kind{"bad-cursor"=>values["configurationPages"]["0"]["nextRevision"]=json!(0),
     "empty-reference-page"=>values["referencePages"]["0"]["items"]=json!([]),_=>values["metadataCode"]=json!(403)}}
   let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let directory=tempfile::tempdir().unwrap();let path=directory.path().join("metadata-failure.sqlite3");crate::working_draft::open_database(&path).unwrap();
   assert_eq!(access.initialize_products(&path,"CN").unwrap_err(),if kind=="forbidden"{"LOOPBACK_HTTP_403"}else{"SCENE_UPDATE_INVALID"});
   let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(!crate::product_catalog::installed(&db).unwrap());
   assert_eq!(crate::scene_library::metadata_state(&db).unwrap(),json!({"revision":0,"installed":false}));assert!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-450").is_err());
   assert_eq!(db.query_row("SELECT count(*) FROM platform_scene_reference",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  }
 }
 #[test]fn charging_ten_scene_defaults_cross_http_install_and_reopen_beyond_16k(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("charging-http.sqlite3");crate::working_draft::open_database(&path).unwrap();
  let scene=json!({"source":"假".repeat(1000),"kind":"FAST","count":2,"ratedPowerKw":"120","powerSide":"BATTERY","areaPerEquipmentM2":"45"});
  let mut scenes=serde_json::Map::new();for i in 0..10{scenes.insert(format!("SCENE{i}"),scene.clone());}
  let row=json!({"modelCode":"CHARGING","revision":5,"threshold":null,"defaults":{"sceneProfiles":scenes}});
  assert!(row.to_string().len()>16_384);server.update_value.lock().unwrap()["previewDefaults"]=row.clone();
  assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","CHARGING",true).unwrap(),row);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::simulation_preview_defaults::read(&db,"CHARGING").unwrap(),row);drop(db);
  let mut oversized=row.clone();oversized["revision"]=json!(6);for i in 10..24{oversized["defaults"]["sceneProfiles"][format!("SCENE{i}")]=scene.clone();}
  server.update_value.lock().unwrap()["previewDefaults"]=oversized;
  assert!(access.simulation_preview_defaults_cached(&path,"CN","CHARGING",true).is_err());
  assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","CHARGING",false).unwrap(),row);
 }
 #[test]fn simulation_defaults_both_empty_caches_do_not_fetch_or_write_and_explicit_install_reopens_exactly(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("empty-defaults.sqlite3");crate::working_draft::open_database(&path).unwrap();
  let before=server.seen.lock().unwrap().len();
  for country in ["CN","VN"]{for model in ["PV","STORAGE"]{assert!(access.simulation_preview_defaults_cached(&path,country,model,false).unwrap().is_null());}}
  assert_eq!(server.seen.lock().unwrap().len(),before);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::storage_threshold_settings::read_default(&db).unwrap().is_none());assert!(crate::simulation_preview_defaults::read(&db,"STORAGE").unwrap().is_null());}
  let record=json!({"modelCode":"STORAGE","revision":1,"defaults":{"minSoc":"0","dischargeLoadReserveKw":"0","equipmentOverrides":{"ratedEnergyKwh":{"mode":"PREVIEW_OVERRIDE","value":null}}},"threshold":{"revision":2,"defaultRatio":"0.3"}});
  server.update_value.lock().unwrap()["previewDefaults"]=record.clone();assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",true).unwrap(),record);
  assert_eq!(server.seen.lock().unwrap().len(),before+1);assert!(server.seen.lock().unwrap()[before].starts_with("GET /api/v2/system/simulation-preview-defaults/STORAGE?countryCode=CN "));
  server.update_code.store(503,Ordering::SeqCst);assert_eq!(access.simulation_preview_defaults_cached(&path,"VN","STORAGE",false).unwrap(),record);assert_eq!(server.seen.lock().unwrap().len(),before+1);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::simulation_preview_defaults::read(&db,"STORAGE").unwrap(),record);assert_eq!(crate::storage_threshold_settings::read_default(&db).unwrap().unwrap(),json!({"revision":2,"defaultRatio":"0.3"}));
 }
 #[test]fn simulation_defaults_empty_refresh_http_or_validation_failure_does_not_install_either_cache(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("failed-defaults.sqlite3");crate::working_draft::open_database(&path).unwrap();
  let record=json!({"modelCode":"STORAGE","revision":1,"defaults":{"soh":"0.95"},"threshold":{"revision":2,"defaultRatio":"0.3"}});server.update_value.lock().unwrap()["previewDefaults"]=record.clone();server.update_code.store(403,Ordering::SeqCst);
  assert!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",true).is_err());server.update_code.store(200,Ordering::SeqCst);server.update_value.lock().unwrap()["previewDefaults"]["defaults"]["soh"]=json!("bad");
  assert!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",true).is_err());let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::simulation_preview_defaults::read(&db,"STORAGE").unwrap().is_null());assert!(crate::storage_threshold_settings::read_default(&db).unwrap().is_none());
 }
 #[test]fn simulation_defaults_delayed_refresh_losing_lease_or_permission_never_writes_either_cache(){
  for revoke in [false,true]{
   let server=server();product_fixture(&server);let access=Arc::new(LoopbackAccess::new(server.profile));access.connect("S".repeat(43)).unwrap();
   let dir=tempfile::tempdir().unwrap();let path=dir.path().join("late-defaults.sqlite3");crate::working_draft::open_database(&path).unwrap();
   server.update_value.lock().unwrap()["previewDefaults"]=json!({"modelCode":"STORAGE","revision":1,"defaults":{"soh":"0.95"},"threshold":{"revision":2,"defaultRatio":"0.3"}});
   let before=server.seen.lock().unwrap().len();server.preview_hold.store(true,Ordering::SeqCst);let state=access.clone();let target=path.clone();let pending=std::thread::spawn(move||state.simulation_preview_defaults_cached(&target,"CN","STORAGE",true));
   for _ in 0..500{if server.seen.lock().unwrap().len()>before{break;}std::thread::sleep(Duration::from_millis(2));}
   assert_eq!(server.seen.lock().unwrap().len(),before+1);
   if revoke{*access.catalog_read.lock().unwrap()=None;}else{access.logout().unwrap();}
   server.preview_hold.store(false,Ordering::SeqCst);assert!(pending.join().unwrap().is_err());
   let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::simulation_preview_defaults::read(&db,"STORAGE").unwrap().is_null());assert!(crate::storage_threshold_settings::read_default(&db).unwrap().is_none());
  }
 }
 #[test]fn simulation_defaults_http_reads_are_local_only_and_refresh_is_explicit_country_scoped(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("defaults-http.sqlite3");crate::working_draft::open_database(&path).unwrap();
  let before=server.seen.lock().unwrap().len();assert!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",false).unwrap().is_null());assert_eq!(server.seen.lock().unwrap().len(),before);
  let record=json!({"modelCode":"STORAGE","revision":1,"defaults":{"soh":"0.95"},"threshold":{"revision":2,"defaultRatio":"0.3"}});server.update_value.lock().unwrap()["previewDefaults"]=record.clone();
  assert_eq!(access.simulation_preview_defaults_cached(&path,"VN","STORAGE",true).unwrap(),record);
  assert!(server.seen.lock().unwrap().iter().any(|s|s.starts_with("GET /api/v2/system/simulation-preview-defaults/STORAGE?countryCode=VN ")));
  let before=server.seen.lock().unwrap().len();server.update_code.store(503,Ordering::SeqCst);
  assert_eq!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",false).unwrap(),record);assert_eq!(server.seen.lock().unwrap().len(),before);
  assert!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",true).is_err());let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::simulation_preview_defaults::read(&db,"STORAGE").unwrap(),record);
  assert!(access.simulation_preview_defaults_cached(&path,"","STORAGE",false).is_err());assert!(access.simulation_preview_defaults_cached(&path,"CN","LOAD",true).is_err());access.logout().unwrap();assert!(access.simulation_preview_defaults_cached(&path,"CN","STORAGE",false).is_err());
 }
 #[test]fn storage_threshold_http_explicit_country_cached_reopen_and_failed_refresh_preserve_last_default(){
  let server=server();server.update_value.lock().unwrap()["threshold"]=json!({"revision":1,"defaultRatio":"0.6"});
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("test.sqlite3");crate::working_draft::open_database(&path).unwrap();
  assert_eq!(access.storage_threshold_default_cached(&path,"CN",false).unwrap(),json!({"revision":1,"defaultRatio":"0.6"}));
  let before=server.seen.lock().unwrap().len();
  assert_eq!(access.storage_threshold_default_cached(&path,"CN",false).unwrap()["defaultRatio"],"0.6");
  assert_eq!(server.seen.lock().unwrap().len(),before);
  assert!(server.seen.lock().unwrap().iter().any(|r|r.starts_with("GET /api/v2/system/storage-threshold-settings?countryCode=CN ")));
  server.update_value.lock().unwrap()["threshold"]=json!({"revision":2,"defaultRatio":"0.7123"});
  assert_eq!(access.storage_threshold_default_cached(&path,"VN",true).unwrap()["revision"],2);
  server.update_code.store(503,Ordering::SeqCst);assert!(access.storage_threshold_default_cached(&path,"CN",true).is_err());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::storage_threshold_settings::read_default(&db).unwrap().unwrap()["defaultRatio"],"0.7123");
  assert!(access.storage_threshold_default_cached(&path,"",false).is_err());
  access.logout().unwrap();assert!(access.storage_threshold_default_cached(&path,"CN",false).is_err());
 }
 fn method_fixture(server:&Server,revision:i64){
  let record=json!({"countryCode":"CN","sceneId":"TEST-PV","revision":revision,"configurationVersion":"00000000-0000-4000-8000-000000000099","configuration":{"methods":[]}});
  let mut v=server.update_value.lock().unwrap();v["methodCode"]=json!(200);v["methodHead"]=json!({"countryCode":"CN","methodRevision":revision});v["methodPages"]["0"]=json!({"countryCode":"CN","revision":revision,"nextRevision":revision,"hasMore":false,"items":[{"revision":revision,"record":record}]});
  for target in v["check"]["targets"].as_array_mut().unwrap(){target["changed"]=json!(false);}
 }
 #[test]fn methods_http_independent_init_only_change_atomic_ack_reopen_and_no_product_download(){
  let server=server();product_fixture(&server);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let directory=tempfile::tempdir().unwrap();let path=directory.path().join("test.sqlite3");
  {crate::working_draft::open_database(&path).unwrap();}
  access.initialize_products(&path,"CN").unwrap();
  // Old service unsupported is attempted once and is not an empty publication.
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap_err(),"SCENE_METHODS_UNSUPPORTED");}
  let before=server.seen.lock().unwrap().len();access.initialize_products(&path,"CN").unwrap();assert_eq!(server.seen.lock().unwrap().len(),before);
  let scope=server.profile.scope("CN");let boot=access.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();method_fixture(&server,1);
  let checked=access.check_updates(&path,&scope,epoch).unwrap();assert!(checked["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_method_ack_failure BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic method rollback'); END;").unwrap();}
  let before=server.seen.lock().unwrap().len();assert!(access.apply_independent_updates(&path,&scope,epoch).unwrap_err().contains("synthetic method rollback"));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap_err(),"SCENE_METHODS_UNSUPPORTED");db.execute_batch("DROP TRIGGER synthetic_method_ack_failure;").unwrap();}
  access.apply_independent_updates(&path,&scope,epoch).unwrap();
  let requests=server.seen.lock().unwrap().clone();assert!(!requests[before..].iter().any(|s|s.contains("/products/changes?")||s.contains("/product-scenes/changes?")||s.contains("/chunks/")||s.contains("/updates/delta?")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap()["revision"],1);assert!(crate::scene_methods::read(&db,"VN","TEST-PV").is_err());}
  assert!(!access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));
  let before=server.seen.lock().unwrap().len();access.initialize_products(&path,"CN").unwrap();assert_eq!(server.seen.lock().unwrap().len(),before);
  // Reopen already-installed local cache without any network read.
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap()["revision"],1);assert_eq!(server.seen.lock().unwrap().len(),before);
  let account=crate::product_account::AccountAccess::new();
  assert_eq!(crate::product_account::read_methods_local(&access,&account,&path,"CN",0,"TEST-PV").unwrap()["revision"],1);
  assert_eq!(crate::product_account::read_methods_local(&access,&account,&path,"CN",99,"TEST-PV").unwrap_err(),"ACCOUNT_STALE_OPERATION");
  assert_eq!(server.seen.lock().unwrap().len(),before);access.logout().unwrap();assert!(crate::product_account::read_methods_local(&access,&account,&path,"CN",0,"TEST-PV").is_err());assert_eq!(server.seen.lock().unwrap().len(),before);
 }
 #[test]fn methods_http_forbidden_service_failure_drift_and_bad_page_are_not_absence_or_half_install(){
  for kind in ["403","503","drift","bad-page","empty-page"]{
   let server=server();product_fixture(&server);method_fixture(&server,1);
   {let mut v=server.update_value.lock().unwrap();match kind{"403"=>v["methodCode"]=json!(403),"503"=>v["methodCode"]=json!(503),"drift"=>v["methodDrift"]=json!(true),"empty-page"=>v["methodPages"]["0"]["items"]=json!([]),_=>v["methodPages"]["0"]["nextRevision"]=json!(0)}}
   let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();let directory=tempfile::tempdir().unwrap();let path=directory.path().join("test.sqlite3");{crate::working_draft::open_database(&path).unwrap();}
   let err=access.initialize_products(&path,"CN").unwrap_err();assert_eq!(err,match kind{"403"=>"LOOPBACK_HTTP_403","503"=>"LOOPBACK_HTTP_503","drift"=>"CATALOG_UPDATE_TARGET_CHANGED",_=>"SCENE_METHODS_RESPONSE_INVALID"});
   let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(!crate::product_catalog::installed(&db).unwrap());assert!(crate::scene_methods::state(&db,"CN").unwrap().is_none());
  }
 }
 #[test]fn methods_http_old_product_install_and_legacy_pending_are_compatible(){
  let server=server();product_fixture(&server);method_fixture(&server,1);let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("test.sqlite3");
  {let db=crate::working_draft::open_database(&path).unwrap();db.execute("UPDATE product_catalog_head SET installed=1,product_revision=2 WHERE singleton=1",[]).unwrap();}
  let before=server.seen.lock().unwrap().len();access.initialize_products(&path,"CN").unwrap();
  let logs=server.seen.lock().unwrap().clone();assert_eq!(logs.len()-before,6);
  assert_eq!(logs[before..].iter().filter(|s|s.contains("/product-scenes/methods/")).count(),3);
  assert_eq!(logs[before..].iter().filter(|s|s.contains("/products/head?")).count(),2);
  assert_eq!(logs[before..].iter().filter(|s|s.contains("projection=reference&throughRevision=0&limit=200&offset=0")).count(),1);
  assert!(!logs[before..].iter().any(|s|s.contains("/products/changes?")||s.contains("projection=configuration")));
  let scope=server.profile.scope("CN");let boot=access.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  {let mut values=server.update_value.lock().unwrap();values["methodCode"]=json!(501);values["productHead"]=json!({"productRevision":3,"sceneRevision":0});values["productPages"]["2"]=json!({"revision":3,"nextRevision":3,"hasMore":false,"items":[product_item("TEST-NEW",3)]});}
  access.check_updates(&path,&scope,epoch).unwrap();
  // An old pending/applied observation remains publicly two-field; do not redownload all values.
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();let context=access.update_lease(&scope).unwrap().2;let mut pending=crate::catalog_update::independent_heads(&db,&context,false).unwrap();pending["PRODUCT_CATALOG"]=json!({"productRevision":3,"sceneRevision":0});db.execute("UPDATE catalog_update_state SET independent_heads_json=?2,applied_independent_heads_json=?3 WHERE context_key=?1",rusqlite::params![context.key().unwrap(),pending.to_string(),json!({"PRODUCT_CATALOG":{"productRevision":2,"sceneRevision":0}}).to_string()]).unwrap();}
  let before=server.seen.lock().unwrap().len();access.apply_independent_updates(&path,&scope,epoch).unwrap();
  let logs=server.seen.lock().unwrap().clone();assert!(logs[before..].iter().any(|s|s.contains("/products/changes?countryCode=CN&afterRevision=2&throughRevision=3")));assert!(!logs[before..].iter().any(|s|s.contains("/products/changes?countryCode=CN&afterRevision=0")||s.contains("/methods/changes?")||s.contains("/chunks/")));
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::product_catalog::head(&db).unwrap()["productRevision"],3);assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap()["revision"],1);
  assert!(!access.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG"))); // Converted unsupported observation is acknowledged with the same product transaction.
  assert_eq!(crate::scene_methods::read(&db,"CN","TEST-PV").unwrap()["revision"],1);
 }
 #[test]fn product_http_bootstrap_is_paged_exact_and_reopens_with_zero_requests(){
  let server=server();product_fixture(&server);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let path=std::env::temp_dir().join(format!("yhc-product-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}let before=server.seen.lock().unwrap().len();state.initialize_products(&path,"CN").unwrap();let logs=server.seen.lock().unwrap().clone();assert_eq!(logs.len()-before,6);
  assert_eq!(logs[before..].iter().filter(|s|s.contains("projection=reference&throughRevision=0&limit=200&offset=0")).count(),1);
  for after in [0,1]{assert!(logs[before..].iter().any(|r|r.starts_with(&format!("GET /api/v2/catalog/products/changes?countryCode=CN&afterRevision={after}&throughRevision=2&limit=200 "))));}assert!(!logs[before..].iter().any(|r|r.contains("/admin/")||r.contains("/current")||r.contains("/chunks/")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();let p=crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-450").unwrap();assert_eq!(p["draft"]["price"]["totalPrice"],"333");assert_eq!(crate::product_catalog::head(&db).unwrap(),json!({"productRevision":2,"sceneRevision":0}));}state.initialize_products(&path,"CN").unwrap();assert_eq!(server.seen.lock().unwrap().len(),logs.len());state.logout().unwrap();assert!(state.initialize_products(&path,"CN").is_err());assert_eq!(server.seen.lock().unwrap().len(),logs.len());std::fs::remove_file(path).unwrap();
 }
 #[test]fn product_http_without_receipt_never_downloads_or_installs(){let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let path=std::env::temp_dir().join(format!("yhc-product-denied-{}.sqlite3",uuid::Uuid::new_v4()));let before=server.seen.lock().unwrap().len();assert!(state.initialize_products(&path,"CN").is_err());assert_eq!(server.seen.lock().unwrap().len(),before);assert!(!path.exists());}
 #[test]fn product_http_rejects_skipped_page_and_never_half_installs(){let server=server();product_fixture(&server);server.update_value.lock().unwrap()["productPages"]["0"]["items"]=json!([]);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let path=std::env::temp_dir().join(format!("yhc-product-bad-page-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}assert_eq!(state.initialize_products(&path,"CN").unwrap_err(),"PRODUCT_UPDATE_INVALID");{let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(!crate::product_catalog::installed(&db).unwrap());assert_eq!(crate::product_catalog::head(&db).unwrap()["productRevision"],0);assert!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-460").is_err());}std::fs::remove_file(path).unwrap();}
 #[test]fn product_http_common_update_checks_small_head_and_ack_rolls_back_with_values(){
  let server=server();product_fixture(&server);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let path=std::env::temp_dir().join(format!("yhc-product-common-update-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}state.initialize_products(&path,"CN").unwrap();let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  {let mut values=server.update_value.lock().unwrap();values["productHead"]=json!({"productRevision":3,"sceneRevision":0});values["productPages"]["2"]=json!({"revision":3,"nextRevision":3,"hasMore":false,"items":[{"productId":"PV-S-460","action":"DELETE","current":null,"revision":3}]});for target in values["check"]["targets"].as_array_mut().unwrap(){target["changed"]=json!(false);}}
  let before=server.seen.lock().unwrap().len();let checked=state.check_updates(&path,&scope,epoch).unwrap();assert!(checked["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));let logs=server.seen.lock().unwrap().clone();assert!(logs[before..].iter().any(|r|r.starts_with("GET /api/v2/catalog/products/head?countryCode=CN ")));assert!(!logs[before..].iter().any(|r|r.contains("/products/changes?")||r.contains("/product-scenes/changes?")||r.contains("/products/current")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_product_ack_failure BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic product rollback'); END;").unwrap();}assert!(state.apply_independent_updates(&path,&scope,epoch).unwrap_err().contains("synthetic product rollback"));{let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-460").is_ok());assert_eq!(crate::product_catalog::head(&db).unwrap()["productRevision"],2);db.execute_batch("DROP TRIGGER synthetic_product_ack_failure;").unwrap();}
  assert_eq!(state.apply_independent_updates(&path,&scope,epoch).unwrap(),vec!["PRODUCT_CATALOG"]);{let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(crate::product_catalog::read(&db,"PLATFORM","LOCAL","PV-S-460").is_err());assert_eq!(crate::product_catalog::head(&db).unwrap()["productRevision"],3);}assert!(!state.check_updates(&path,&scope,epoch).unwrap()["changedCategories"].as_array().unwrap().contains(&json!("PRODUCT_CATALOG")));state.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 fn set_query_response(server:&Server){*server.payload.lock().unwrap()=json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":missing_query().price_area_object_id,"simulationMonth":"2026-01","status":"MISSING","record":null});}
 #[test]fn catalog_query_residential_http_is_exact_and_reopens_with_zero_requests(){
  let server=server();let response=crate::catalog_query_cache::tests::residential_response();*server.payload.lock().unwrap()=response.clone();
  let query:crate::catalog_query_cache::Query=serde_json::from_value(json!({"catalogType":"retail-tou-tariffs","priceAreaObjectId":response["priceAreaObjectId"],"month":"2024-01","dimensions":{"voltageKv":"0.220","timeOfUse":false,"regionObjectId":"00000000-0000-4000-8000-000000000009"}})).unwrap();
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let path=std::env::temp_dir().join(format!("yhc-resident-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();let entry=state.query_catalog(&path,&scope,&query).expect("original residential effective endpoint");
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);let request=requests.iter().find(|r|r.starts_with("GET /api/v2/catalog/retail-tou-tariffs/residential/effective?")).unwrap();
  for part in ["countryCode=CN","businessMonth=2024-01","voltageKv=0.220","timeOfUse=false","regionObjectId=00000000-0000-4000-8000-000000000009","projection=business-1"]{assert!(request.contains(part),"{part}");}
  assert!(!requests[before..].iter().any(|r|r.contains("/current?")||r.contains("/chunks/")||r.contains("/admin/")||r.contains("updates/delta")));
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),entry);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  state.logout().unwrap();assert!(state.query_catalog(&path,&scope,&query).is_err());let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_collection_http_uses_bounded_read_and_reopen_and_exact_hit_are_local(){
  let server=server();let query:crate::catalog_query_cache::Query=serde_json::from_value(json!({"catalogType":"proxy-tariffs","priceAreaObjectId":missing_query().price_area_object_id,"month":"2026-01","collection":true,"dimensions":{}})).unwrap();
  *server.payload.lock().unwrap()=json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":query.price_area_object_id,"simulationMonth":"2026-01","selection":"EXPLICIT_REQUIRED","items":[]});
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-collection-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();
  let saved=state.query_catalog(&path,&scope,&query).unwrap();let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);
  let request=requests.iter().find(|r|r.starts_with("GET /api/v2/catalog/proxy-tariffs/current?")).unwrap();
  assert!(request.contains("countryCode=CN")&&request.contains("businessMonth=2026-01")&&request.contains("projection=business-1"));
  assert!(!requests.iter().any(|r|r.contains("/admin/")||r.contains("/chunks/")||r.contains("updates/delta")));
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);
  assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),saved);
  let mut exact=query.clone();exact.collection=false;exact.dimensions.insert("voltageLevel".into(),json!("1-10千伏"));
  assert_eq!(state.query_catalog(&path,&scope,&exact).unwrap().response["status"],"MISSING");
  assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn cache_fix033_current_proxy_same_digest_confirms_17965_identity_without_network_or_record_change(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let scope=server.profile.scope("CN");let(_,_,context)=state.update_lease(&scope).unwrap();
  let folder=tempfile::tempdir().unwrap();let path=folder.path().join("cache.sqlite3");
  let(mut query,collection)=crate::catalog_query_cache::tests::tariff_collection_fixture();query.collection=false;
  let response=collection["items"][0].clone();
  query.dimensions=response["dimensions"].as_object().unwrap().iter().filter(|(_,v)|!v.is_null()).map(|(k,v)|(k.clone(),v.clone())).collect();
  let mut old=server.update_value.lock().unwrap()["check"].clone();old["packageId"]=json!("a".repeat(64));old["formalRevision"]=json!(17963);
  for target in old["targets"].as_array_mut().unwrap(){target["currentVersion"]=json!(17963);}
  let mut current=old.clone();current["packageId"]=json!("b".repeat(64));current["formalRevision"]=json!(17965);
  for target in current["targets"].as_array_mut().unwrap(){target["currentVersion"]=json!(17965);}
  let before={let mut db=crate::working_draft::open_database(&path).unwrap();
   crate::catalog_query_cache::store(&mut db,&context,&query,&old,response.clone(),&old).unwrap();
   crate::catalog_update::save_update_settings(&mut db,&context,&serde_json::from_value(old["settings"].clone()).unwrap()).unwrap();
   db.execute("UPDATE catalog_update_state SET classified_head_json=?2,changed_categories_json='[\"TOU_PERIOD\"]' WHERE context_key=?1",rusqlite::params![context.key().unwrap(),current.to_string()]).unwrap();
   db.query_row("SELECT response_json FROM catalog_query_cache WHERE context_key=?1",[context.key().unwrap()],|r|r.get::<_,String>(0)).unwrap()};
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);let calls=server.seen.lock().unwrap().len();
  let entry=state.query_catalog(&path,&scope,&query).unwrap();
  assert_eq!(entry.formal_revision,17965,"old exact proxy must not mix with current GEO/TOU");assert_eq!(entry.package_id,"b".repeat(64));
  assert_eq!(entry.response,response,"the release and zero tariff stay exact");assert_eq!(server.seen.lock().unwrap().len(),calls);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(db.query_row("SELECT response_json FROM catalog_query_cache WHERE context_key=?1",[context.key().unwrap()],|r|r.get::<_,String>(0)).unwrap(),before,"read confirmation does not rewrite historical raw cache");
  let status=crate::catalog_update::read_update_state(&db,&context).unwrap();assert_eq!(status.last_successful_check_ms,None);assert_eq!(status.changed_categories,vec!["TOU_PERIOD"]);
 }
 #[test]fn cache_fix033_changed_digest_uses_original_three_requests_then_reopens_locally(){
  let server=server();set_query_response(&server);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let scope=server.profile.scope("CN");let(_,_,context)=state.update_lease(&scope).unwrap();let folder=tempfile::tempdir().unwrap();let path=folder.path().join("cache.sqlite3");
  let current=server.update_value.lock().unwrap()["check"].clone();let mut old=current.clone();
  old["formalRevision"]=json!(1);old["packageId"]=json!("a".repeat(64));for target in old["targets"].as_array_mut().unwrap(){target["currentVersion"]=json!(1);target["contentDigest"]=json!("f".repeat(64));}
  {let mut db=crate::working_draft::open_database(&path).unwrap();crate::catalog_query_cache::store(&mut db,&context,&missing_query(),&old,server.payload.lock().unwrap().clone(),&old).unwrap();
   crate::catalog_update::save_update_settings(&mut db,&context,&serde_json::from_value(current["settings"].clone()).unwrap()).unwrap();
   db.execute("UPDATE catalog_update_state SET classified_head_json=?2 WHERE context_key=?1",rusqlite::params![context.key().unwrap(),current.to_string()]).unwrap();}
  let calls=server.seen.lock().unwrap().len();let entry=state.query_catalog(&path,&scope,&missing_query()).unwrap();
  assert_eq!(entry.package_id,current["packageId"].as_str().unwrap());assert_eq!(entry.response["status"],"MISSING");
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-calls,3);assert!(!requests.iter().skip(calls).any(|r|r.contains("/chunks/")||r.contains("updates/delta")));
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);
  assert_eq!(state.query_catalog(&path,&scope,&missing_query()).unwrap(),entry);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();let status=crate::catalog_update::read_update_state(&db,&context).unwrap();assert_eq!(status.last_successful_check_ms,None);assert!(status.changed_categories.is_empty());
 }
 #[test]fn catalog_query_latest_month_http_sends_only_explicit_selector_and_local_reopen_is_offline(){
  let server=server();let query:crate::catalog_query_cache::Query=serde_json::from_value(json!({"catalogType":"proxy-tariffs","priceAreaObjectId":missing_query().price_area_object_id,"latestValidMonth":true,"collection":true,"dimensions":{"voltageLevel":"35千伏","taxIncluded":true}})).unwrap();
  *server.payload.lock().unwrap()=json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":query.price_area_object_id,"simulationMonth":"2026-05","latestValidMonth":true,"selection":"EXPLICIT_REQUIRED","items":[]});
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-latest-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();
  let saved=state.query_catalog(&path,&scope,&query).unwrap();let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);
  let request=requests.iter().find(|r|r.starts_with("GET /api/v2/catalog/proxy-tariffs/current?")).unwrap();
  assert!(request.contains("countryCode=CN")&&request.contains("latestValidMonth=true")&&request.contains("taxIncluded=true")&&request.contains("voltageLevel=35"));
  assert!(!request.contains("businessMonth=")&&!request.contains("year=")&&!request.contains("billingPeriod="));
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);
  assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),saved);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_real_http_missing_scope_only_and_local_reopen_has_zero_requests(){
  let server=server();set_query_response(&server);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-query-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();
  let result=state.query_catalog(&path,&scope,&missing_query()).expect("real classified HTTP and two current heads");assert_eq!(result.response["status"],"MISSING");
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);
  let request=requests.iter().find(|r|r.starts_with("GET /api/v2/catalog/tou-plans/effective?")).unwrap();assert!(request.contains("countryCode=CN"));assert!(request.contains("simulationMonth=2026-01"));assert!(!request.contains("voltageLevel")&&!request.contains("userCategory"));
  assert!(!requests.iter().any(|r|r.contains("/chunks/")||r.contains("updates/delta")));
  server.load_code.store(503,Ordering::SeqCst);server.update_code.store(503,Ordering::SeqCst);
  assert_eq!(state.query_catalog(&path,&scope,&missing_query()).unwrap(),result);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  state.logout().unwrap();assert!(state.query_catalog(&path,&scope,&missing_query()).is_err());
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  // A successful classified fetch now keeps its authenticated head observation,
  // not a successful-check/update acknowledgement.
  let(head,clock,changed):(String,Option<i64>,String)=db.query_row("SELECT classified_head_json,last_successful_check_ms,changed_categories_json FROM catalog_update_state",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
  assert_eq!(serde_json::from_str::<Value>(&head).unwrap()["packageId"],result.package_id);assert_eq!(clock,None);assert_eq!(changed,"[]");drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_real_http_revision_drift_never_saves_half_result(){
  let server=server();set_query_response(&server);server.query_drift.store(true,Ordering::SeqCst);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-query-drift-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  assert_eq!(state.query_catalog(&path,&server.profile.scope("CN"),&missing_query()).unwrap_err(),"CATALOG_QUERY_REVISION_CHANGED");
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM catalog_query_cache",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_real_http_401_revokes_and_never_caches(){
  let server=server();set_query_response(&server);server.load_code.store(401,Ordering::SeqCst);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-query-401-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  assert_eq!(state.query_catalog(&path,&server.profile.scope("CN"),&missing_query()).unwrap_err(),"LOOPBACK_HTTP_401");assert!(!state.status().unwrap().connected);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM catalog_query_cache",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_geo_real_http_posts_exact_path_and_reuses_local_result(){
  let server=server();*server.payload.lock().unwrap()=json!({"contractVersion":"2.0.0","status":"RESOLVED","provinceReleaseId":"00000000-0000-4000-8000-000000000103","cityReleaseId":null,"countyReleaseId":null,"priceAreaObjectId":"00000000-0000-4000-8000-000000000012","priceAreaReleaseId":"00000000-0000-4000-8000-000000000112","bindingReleaseId":"00000000-0000-4000-8000-000000000113","origin":"PROVINCE_DEFAULT"});
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-query-geo-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let query=serde_json::from_value(json!({"catalogType":"geo-grid","priceAreaObjectId":"00000000-0000-4000-8000-000000000012","month":"2026-01","dimensions":{"provinceObjectId":"00000000-0000-4000-8000-000000000003"}})).unwrap();let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();
  let result=state.query_catalog(&path,&scope,&query).expect("authenticated bounded original GEO resolver");
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);
  let raw=requests.iter().find(|r|r.starts_with("POST /api/v2/catalog/geo-grid/resolve?")).unwrap();
  let body:Value=serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
  assert_eq!(body,json!({"contractVersion":"2.0.0","countryCode":"CN","businessMonth":"2026-01","scope":{"scopeType":"GLOBAL","ownerOemId":null},"provinceObjectId":"00000000-0000-4000-8000-000000000003","cityObjectId":null,"countyObjectId":null,"gridAreaObjectId":null,"priceAreaObjectId":null}));
  assert!(raw.contains("includeNavigation=false")&&raw.contains("catalogType=tou-plans")&&raw.contains("projection=business-1"));
  assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),result);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  assert_eq!(state.query_catalog_local(&path,&scope,&query).unwrap(),result);
  let mut absent=query.clone();absent.month="2026-02".into();assert_eq!(state.query_catalog_local(&path,&scope,&absent).unwrap_err(),"CATALOG_LOCAL_DATA_REQUIRED");assert_eq!(server.seen.lock().unwrap().len(),requests.len(),"local misses never fetch or save online data");

  std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_navigation_http_is_country_month_scoped_and_reopens_with_no_full_body_requests(){
  let server=server();*server.payload.lock().unwrap()=json!({"contractVersion":"2.0.0","countryCode":"CN","status":"RESOLVED","countries":[{"countryCode":"CN","displayName":"Synthetic country","regionObjectId":"00000000-0000-4000-8000-000000000001","regionReleaseId":"00000000-0000-4000-8000-000000000101"}],"regions":[{"regionObjectId":"00000000-0000-4000-8000-000000000002","regionReleaseId":"00000000-0000-4000-8000-000000000102","regionCode":"CN_TEST","displayName":"Synthetic province","level":"PROVINCE","parentRegionObjectId":"00000000-0000-4000-8000-000000000001"}],"priceAreas":[]});
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-nav-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let query=serde_json::from_value(json!({"catalogType":"geo-grid","priceAreaObjectId":"","month":"2026-01","navigation":true,"dimensions":{}})).unwrap();
  let scope=server.profile.scope("CN");let before=server.seen.lock().unwrap().len();let entry=state.query_catalog(&path,&scope,&query).unwrap();
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,3);
  assert!(requests.iter().any(|r|r.starts_with("GET /api/v2/catalog/geo-grid/options?countryCode=CN&businessMonth=2026-01 ")));
  assert!(!requests.iter().skip(before).any(|r|r.contains("/chunks/")||r.contains("/effective")||r.contains("/resolve")));
  assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),entry);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let reopened=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(reopened.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  drop(reopened);std::fs::remove_file(path).unwrap();
 }
 #[test]fn catalog_query_first_geo_http_uses_original_proxy_availability_and_real_binding(){
  let server=server();
  let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
  let record=example["chunks"]["geo-grid.json"]["records"].as_array().unwrap().iter().find(|r|r["release"]["categoryCode"]=="REGION_PRICE_AREA_BINDING").unwrap().clone();
  *server.payload.lock().unwrap()=json!({"contractVersion":"2.0.0","projection":"business-1","status":"RESOLVED","countryCode":"CN","simulationMonth":"2026-01","provinceReleaseId":"00000000-0000-4000-8000-000000000102","cityReleaseId":null,"countyReleaseId":null,"priceAreaObjectId":record["data"]["priceAreaObjectId"],"priceAreaReleaseId":"00000000-0000-4000-8000-000000000111","bindingReleaseId":record["release"]["releaseId"],"origin":"PROVINCE_DEFAULT","record":record});
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-first-geo-http-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let query=serde_json::from_value(json!({"catalogType":"geo-grid","priceAreaObjectId":"","month":"2026-01","dimensions":{"provinceObjectId":"00000000-0000-4000-8000-000000000002","catalogType":"proxy-tariffs"}})).unwrap();
  let scope=server.profile.scope("CN");let entry=state.query_catalog(&path,&scope,&query).unwrap();
  let requests=server.seen.lock().unwrap().clone();let raw=requests.iter().find(|r|r.starts_with("POST /api/v2/catalog/geo-grid/resolve?")).unwrap();
  assert!(raw.contains("catalogType=proxy-tariffs")&&raw.contains("projection=business-1")&&raw.contains("includeNavigation=false"));
  let body:Value=serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
  assert_eq!(body["priceAreaObjectId"],Value::Null);assert_eq!(body["provinceObjectId"],query.dimensions["provinceObjectId"]);
  assert_eq!(entry.response["record"],record);
  assert_eq!(state.query_catalog(&path,&scope,&query).unwrap(),entry);assert_eq!(server.seen.lock().unwrap().len(),requests.len());
  let reopened=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(reopened.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  drop(reopened);std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_real_http_checks_only_heads_and_explicit_apply_preserves_original_installer(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-update-http-{}.sqlite3",uuid::Uuid::new_v4()));assert!(!path.exists());
  let(m,c,_,_,_)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&server.profile.scope("CN")));
  {let mut db=crate::working_draft::open_database(&path).unwrap();catalog_package::verify_and_install_package(&mut db,&m,&c).unwrap();}
  let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).expect("formal settings on login");
  assert_eq!(boot["settings"]["startupDelayMinutes"],10);assert!(boot["lastSuccessfulCheckMs"].is_null());
  assert!(!server.seen.lock().unwrap().iter().any(|r|r.starts_with("POST ")));
  let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();let checked=state.check_updates(&path,&scope,epoch).expect("small authenticated check");
  assert_eq!(checked["changedCategories"],json!(["GEO_GRID"]));
  let requests=server.seen.lock().unwrap().clone();let post=requests.iter().find(|r|r.starts_with("POST ")).unwrap();
  let posted:Value=serde_json::from_str(post.split("\r\n\r\n").nth(1).unwrap()).unwrap();assert_eq!(posted["installedHeads"].as_object().unwrap().len(),4);
  assert!(!requests.iter().any(|r|r.contains("updates/delta")||r.contains("/chunks/")));
  let target=checked["targetPackageId"].as_str().unwrap();let installed=state.apply_updates(&path,&scope,epoch,target).expect("explicit changed-record update");
  assert_eq!(installed.package_id,target);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::active_identity(&db).unwrap().unwrap().package_id,target);drop(db);
  server.update_code.store(503,Ordering::SeqCst);assert!(state.check_updates(&path,&scope,epoch).is_err());
  server.update_code.store(200,Ordering::SeqCst);let reopen=state.update_bootstrap(&path,&scope).unwrap();assert!(reopen["lastSuccessfulCheckMs"].as_i64().is_some());
  state.logout().unwrap();assert!(state.check_updates(&path,&scope,epoch).is_err());assert!(state.apply_updates(&path,&scope,epoch,target).is_err());
  std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_old_installed_package_without_020_heads_still_reports_backend_changes(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-old-package-update-{}.sqlite3",uuid::Uuid::new_v4()));
  let scope=server.profile.scope("CN");let(m,c,_,_,_)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&scope));
  {let mut db=crate::working_draft::open_database(&path).unwrap();catalog_package::verify_and_install_package(&mut db,&m,&c).unwrap();
   // A 019 installation has its verified manifest/records but no new 020 digest rows.
   db.execute("DELETE FROM platform_catalog_head",[]).unwrap();
   assert_eq!(db.query_row("SELECT count(*) FROM catalog_query_cache",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  }
  let boot=state.update_bootstrap(&path,&scope).unwrap();let before=server.seen.lock().unwrap().len();
  let checked=state.check_updates(&path,&scope,boot["context"]["sessionEpoch"].as_u64().unwrap()).unwrap();
  assert_eq!(checked["changedCategories"],json!(["GEO_GRID"]),"unknown digest must not hide an installed consumer");
  let requests=server.seen.lock().unwrap();let post=requests[before..].iter().find(|r|r.starts_with("POST ")).unwrap();
  let posted:Value=serde_json::from_str(post.split("\r\n\r\n").nth(1).unwrap()).unwrap();
  assert_eq!(posted["installedHeads"],json!({}),"do not invent a digest for an old installation");
  assert!(!requests[before..].iter().any(|r|r.contains("updates/delta")||r.contains("/chunks/")));
  drop(requests);let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(catalog_package::installed_update_heads(&db,&scope).unwrap(),json!({}));
  drop(db);std::fs::remove_file(path).unwrap();
 }
 fn same_package_fixture(server:&Server,path:&std::path::Path)->String{
  server.update_value.lock().unwrap()["compareInstalledHeads"]=json!(true);
  let(_,_,_,manifest,chunks)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&server.profile.scope("CN")));
  let mut db=crate::working_draft::open_database(path).unwrap();let identity=catalog_package::verify_and_install_package(&mut db,&manifest,&chunks).unwrap();
  db.execute("DELETE FROM platform_catalog_head",[]).unwrap();
  crate::working_draft::save_unassigned(&mut db,None,&crate::working_draft::DraftContentV1{schema_version:1,objective_text:"SYNTHETIC protected draft".into(),project_name:"same package fixture".into()}).unwrap();
  crate::working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  db.execute("INSERT INTO personal_price_copy(copy_id,revision,display_name,source_package_id,region_object_id,price_area_object_id,filter_json,records_json,created_at,updated_at) VALUES('synthetic-copy',1,'SYNTHETIC protected personal',?1,'synthetic-region','synthetic-area','{}','[]','2026-01-01','2026-01-01')",[&identity.package_id]).unwrap();
  identity.package_id
 }
 fn same_package_protected_rows(db:&rusqlite::Connection)->Vec<(String,Vec<Vec<rusqlite::types::Value>>)>{
  let mut statement=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('platform_catalog_head','catalog_update_state') ORDER BY name").unwrap();
  let tables=statement.query_map([],|r|r.get::<_,String>(0)).unwrap().collect::<Result<Vec<_>,_>>().unwrap();
  tables.into_iter().map(|name|{let mut statement=db.prepare(&format!("SELECT * FROM \"{}\" ORDER BY rowid",name.replace('"',"\"\""))).unwrap();let columns=statement.column_count();
   let rows=statement.query_map([],|row|(0..columns).map(|n|row.get(n)).collect::<Result<Vec<rusqlite::types::Value>,_>>()).unwrap().collect::<Result<Vec<_>,_>>().unwrap();(name,rows)}).collect()
 }
 #[test] fn catalog_update_keeps_a_newer_installed_catalog_when_the_channel_is_behind(){
  let server=server();
  let path=std::env::temp_dir().join(format!("yhc-newer-installed-{}.sqlite3",uuid::Uuid::new_v4()));
  let installed=same_package_fixture(&server,&path);
  let scope=server.profile.scope("CN");
  let(old_manifest,old_chunks,_,_,_)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&scope));
  let old:Value=serde_json::from_slice(&old_manifest).unwrap();
  let rule_head=json!({"contractVersion":"1.0.0","countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"formalRevision":1});
  {let mut data=server.update_value.lock().unwrap();data["proxyRuleHead"]=rule_head.clone();let check=&mut data["check"];
   check["packageId"]=old["packageId"].clone();check["formalRevision"]=old["formalRevision"].clone();
   for row in check["targets"].as_array_mut().unwrap(){
    let name=row["key"].as_str().unwrap();let (_,raw)=old_chunks.iter().find(|(key,_)|key==name).unwrap();
    let mut semantic:Value=serde_json::from_slice(raw).unwrap();semantic.as_object_mut().unwrap().remove("formalRevision");
    let mut bytes=serde_json::to_vec(&semantic).unwrap();bytes.push(b'\n');
    row["chunkSha256"]=json!(rt8_sha(raw));row["contentDigest"]=json!(rt8_sha(&bytes));row["currentVersion"]=old["formalRevision"].clone();
   }
  }
  let access=LoopbackAccess::new(server.profile);access.connect("S".repeat(43)).unwrap();
  let epoch=access.update_bootstrap(&path,&scope).unwrap()["context"]["sessionEpoch"].as_u64().unwrap();
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  let context=access.update_lease(&scope).unwrap().2;
  assert_eq!(db.execute("UPDATE catalog_update_state SET applied_independent_heads_json=?2 WHERE context_key=?1",
   rusqlite::params![context.key().unwrap(),json!({"PROXY_TARIFF_RULE":rule_head}).to_string()]).unwrap(),1);
  drop(db);
  let checked=access.check_updates(&path,&scope,epoch).unwrap();
  assert_eq!(checked["changedCategories"],json!([]));
  let updated=access.apply_all_updates(&path,&scope,epoch,old["packageId"].as_str().unwrap()).unwrap();
  assert_eq!(updated["failure"],Value::Null);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(catalog_package::active_identity(&db).unwrap().unwrap().package_id,installed);
  assert!(!server.seen.lock().unwrap().iter().any(|request| request.contains("/updates/delta")));
  drop(db);access.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_same_verified_package_repairs_heads_and_check_reopen_are_current(){
  let server=server();let path=std::env::temp_dir().join(format!("yhc-same-package-heads-{}.sqlite3",uuid::Uuid::new_v4()));let package=same_package_fixture(&server,&path);
  let protected={let db=crate::working_draft::open_initialized_database(&path).unwrap();same_package_protected_rows(&db)};
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  let checked=state.check_updates(&path,&scope,epoch).unwrap();assert_eq!(checked["changedCategories"].as_array().unwrap().len(),4);assert_eq!(checked["targetPackageId"],package);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::installed_update_heads(&db,&scope).unwrap(),json!({}),"checking must not acknowledge unknown digests");}
  let applied=state.apply_all_updates(&path,&scope,epoch,&package).unwrap();assert_eq!(applied["changedCategories"],json!([]));
  assert_eq!(state.check_updates(&path,&scope,epoch).unwrap()["changedCategories"],json!([]),"same verified package must not prompt again after apply");
  state.logout().unwrap();let reopened=LoopbackAccess::new(server.profile);reopened.connect("S".repeat(43)).unwrap();let boot=reopened.update_bootstrap(&path,&scope).unwrap();
  assert_eq!(reopened.check_updates(&path,&scope,boot["context"]["sessionEpoch"].as_u64().unwrap()).unwrap()["changedCategories"],json!([]));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();let heads=catalog_package::installed_update_heads(&db,&scope).unwrap();assert_eq!(heads.as_object().unwrap().len(),4);assert_eq!(same_package_protected_rows(&db),protected);
   let values=server.update_value.lock().unwrap();for target in values["check"]["targets"].as_array().unwrap(){assert_eq!(heads[target["key"].as_str().unwrap()],target["contentDigest"]);}}
  assert!(!server.seen.lock().unwrap().iter().any(|r|r.contains("updates/delta")||r.contains("/chunks/")||r.contains("/effective?")||r.contains("/current?")),"same-package acknowledgement must not download or replace national bodies");
  reopened.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_same_verified_package_failure_is_atomic_and_target_drift_is_refused(){
  let server=server();let path=std::env::temp_dir().join(format!("yhc-same-package-atomic-{}.sqlite3",uuid::Uuid::new_v4()));let package=same_package_fixture(&server,&path);
  let protected={let db=crate::working_draft::open_initialized_database(&path).unwrap();same_package_protected_rows(&db)};
  let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();let checked=state.check_updates(&path,&scope,epoch).unwrap();
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_fail_same_package_pending BEFORE UPDATE OF changed_categories_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic same-package late failure'); END;").unwrap();}
  let failure=state.apply_classified_updates(&path,&scope,epoch,&package).unwrap_err();assert!(failure.contains("synthetic same-package late failure"),"{failure}");
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::installed_update_heads(&db,&scope).unwrap(),json!({}),"head acknowledgement and pending must roll back together");assert_eq!(same_package_protected_rows(&db),protected);db.execute_batch("DROP TRIGGER synthetic_fail_same_package_pending;").unwrap();}
  assert_eq!(state.update_bootstrap(&path,&scope).unwrap()["changedCategories"],checked["changedCategories"]);
  let check=server.update_value.lock().unwrap()["check"].clone();server.update_value.lock().unwrap()["check"]["targets"][0]["contentDigest"]=json!("f".repeat(64));
  assert_eq!(state.apply_classified_updates(&path,&scope,epoch,&package).unwrap_err(),"CATALOG_UPDATE_TARGET_CHANGED");
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::installed_update_heads(&db,&scope).unwrap(),json!({}));assert_eq!(same_package_protected_rows(&db),protected);}
  server.update_value.lock().unwrap()["check"]=check;state.apply_classified_updates(&path,&scope,epoch,&package).unwrap();
  assert_eq!(state.check_updates(&path,&scope,epoch).unwrap()["changedCategories"],json!([]));state.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_same_verified_package_corrupt_local_body_or_mismatched_digest_never_acknowledges(){
  for corrupt_body in [false,true]{
   let server=server();let path=std::env::temp_dir().join(format!("yhc-same-package-invalid-{}.sqlite3",uuid::Uuid::new_v4()));let package=same_package_fixture(&server,&path);
   if corrupt_body{let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.execute("UPDATE platform_catalog_record SET data_json=json_set(data_json,'$.syntheticTamper',1) WHERE package_id=?1 AND release_id=(SELECT release_id FROM platform_catalog_record WHERE package_id=?1 ORDER BY catalog_type,ordinal LIMIT 1)",[&package]).unwrap(),1,"tamper a real fixture row, not an absent category");}
   else{server.update_value.lock().unwrap()["check"]["targets"][0]["contentDigest"]=json!("f".repeat(64));}
   let protected={let db=crate::working_draft::open_initialized_database(&path).unwrap();same_package_protected_rows(&db)};
   let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();let checked=state.check_updates(&path,&scope,epoch).unwrap();
   let failure=state.apply_classified_updates(&path,&scope,epoch,&package).unwrap_err();assert_eq!(failure,if corrupt_body{"CATALOG_STORED_CHUNK_MISMATCH"}else{"CATALOG_UPDATE_TARGET_CHANGED"});
   assert_eq!(state.update_bootstrap(&path,&scope).unwrap()["changedCategories"],checked["changedCategories"]);
   {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::installed_update_heads(&db,&scope).unwrap(),json!({}));assert_eq!(same_package_protected_rows(&db),protected);}
   assert!(!server.seen.lock().unwrap().iter().any(|r|r.contains("updates/delta")||r.contains("/chunks/")));state.logout().unwrap();std::fs::remove_file(path).unwrap();
  }
 }
 #[test] fn catalog_update_login_401_preserves_expiry_signal_and_never_saves_settings(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-update-401-{}.sqlite3",uuid::Uuid::new_v4()));assert!(!path.exists());
  {crate::working_draft::open_database(&path).unwrap();}
  server.update_code.store(401,Ordering::SeqCst);
  assert_eq!(state.update_bootstrap(&path,&server.profile.scope("CN")).unwrap_err(),"LOOPBACK_HTTP_401");
  assert!(!state.status().unwrap().connected);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM catalog_update_state",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);
  std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_reads_after_login_use_real_context_without_repeat_network_requests(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let before=server.seen.lock().unwrap().len();
  let scopes=state.available_scopes().unwrap();assert_eq!(scopes.len(),2);
  for country in ["CN","VN"] {for feature in FEATURES {
   state.decide(&json!({"countryCode":country,"featureCode":feature,"operation":"READ","scope":{"scopeType":"GLOBAL","ownerOemId":null}})).unwrap();
  }}
  assert_eq!(server.seen.lock().unwrap().len(),before);
  state.logout().unwrap();assert!(state.available_scopes().is_err());
 }
 #[test] fn calendar_queries_explicit_country_year_and_rejects_wrong_scope_and_revoked_client(){
  let server=server();let state=LoopbackAccess::new(server.profile);assert!(state.connect("S".repeat(43)).unwrap().connected);
  *server.payload.lock().unwrap()=json!({"countryCode":"CN","status":"AVAILABLE","calendar":{"countryCode":"CN","calendarVersion":"SIMULATED_CN_FIXED_V1","years":[{"year":2027,"sourceKind":"SIMULATED","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]}});
  assert_eq!(state.load_calendar("CN",2027).unwrap().unwrap().years[0].year,2027);
  assert!(server.seen.lock().unwrap().iter().any(|r|r.starts_with("GET /api/v2/catalog/load-policy/calendar-preset?countryCode=CN&year=2027 ")));
  assert!(state.load_calendar("VN",2027).is_err());assert!(state.load_calendar("CN",2026).is_err());
  server.load_code.store(401,Ordering::SeqCst);assert_eq!(state.load_calendar("CN",2027).unwrap_err(),"LOOPBACK_HTTP_401");assert!(!state.status().unwrap().connected);
 }
 #[test] fn spot_is_not_a_dependency_of_the_existing_four_category_package(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let scopes=state.available_scopes().unwrap();assert_eq!(scopes.len(),2);
  assert!(scopes.iter().all(|s|!s.feature_codes.iter().any(|f|f=="REALTIME_TARIFF")));
  assert!(!server.seen.lock().unwrap().iter().any(|r|r.contains("featureCodes=GEO_GRID,PROXY_TARIFF,REALTIME_TARIFF")));
 }
 #[test] fn portable_load_calendar_uses_exact_year_without_a_remote_read(){
  let server=server();let path=std::env::temp_dir().join(format!("yhc-portable-calendar-{}.sqlite3",uuid::Uuid::new_v4()));
  let calendar=json!({"countryCode":"CN","status":"AVAILABLE","calendar":{"countryCode":"CN","calendarVersion":"SIMULATED_CN_FIXED_V1","years":[{"year":2026,"sourceKind":"SIMULATED","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]}});
  let additions=serde_json::from_value(json!({"environment":"staging","tariffs":{},"proposal_templates":{},"plugins":{"CN":{
   "financial":null,"optimization":null,"recognition":{},"presets":[],"suites":{},"load":{},"loadCalendars":{"2026":calendar},
   "sceneMethods":{"head":null,"rows":[]},"windParameters":null
  }}})).unwrap();
  let state=LoopbackAccess::new(server.profile).with_catalog_additions(additions);
  state.connect("S".repeat(43)).unwrap();crate::working_draft::open_database(&path).unwrap();
  let before=server.seen.lock().unwrap().len();
  server.load_code.store(503,Ordering::SeqCst);
  assert_eq!(state.load_calendar_cached(&path,"CN",2026,false).unwrap().unwrap().years[0].year,2026);
  assert_eq!(server.seen.lock().unwrap().len(),before);
  assert_eq!(state.load_calendar_cached(&path,"CN",2027,false).unwrap_err(),"LOOPBACK_HTTP_503");
  state.logout().unwrap();
  assert!(state.load_calendar_cached(&path,"CN",2026,false).is_err());
  std::fs::remove_file(path).unwrap();
 }
 #[test] fn calculation_rules_are_read_again_and_the_last_copy_serves_offline(){
  let server=server();let state=LoopbackAccess::new(server.profile);
  *state.state.lock().unwrap()=Some(server.profile.client(&"S".repeat(43)).unwrap());
  let now=crate::weather_authorization::now().unwrap();
  *state.catalog_read.lock().unwrap()=Some(CatalogReadContext{epoch:state.epoch.load(Ordering::SeqCst),last_seen:now,subject_display_name:None,receipts:vec![json!({"contractVersion":"1.0.0","environment":"local","origin":server.profile.origin,"credentialId":server.profile.credential,"clientId":server.profile.client,"featureCode":"LOAD_POLICY","operation":"READ","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":now-100,"expiresAtEpochSeconds":now-100+604800})]});
  let path=std::env::temp_dir().join(format!("yhc-calculation-rules-{}.sqlite3",uuid::Uuid::new_v4()));
  {crate::working_draft::open_database(&path).unwrap();}
  let mut rules:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/calculation-rules-current.json")).unwrap();
  server.load_code.store(503,Ordering::SeqCst);assert_eq!(state.calculation_rules_cached(&path,"CN").unwrap_err(),"LOOPBACK_HTTP_503");
  server.load_code.store(200,Ordering::SeqCst);*server.payload.lock().unwrap()=rules.clone();
  assert_eq!(state.calculation_rules_cached(&path,"CN").unwrap(),rules);
  rules["revision"]=json!(2);*server.payload.lock().unwrap()=rules.clone();
  assert_eq!(state.calculation_rules_cached(&path,"CN").unwrap()["revision"],2,"a new release must reach the next project");
  server.load_code.store(503,Ordering::SeqCst);assert_eq!(state.calculation_rules_cached(&path,"CN").unwrap(),rules);
  server.load_code.store(200,Ordering::SeqCst);let mut broken=rules.clone();broken["gridCapacity"]["RESIDENTIAL"]["tiers"]=json!([]);*server.payload.lock().unwrap()=broken;
  assert_eq!(state.calculation_rules_cached(&path,"CN").unwrap_err(),"CALCULATION_RULE_RESPONSE_INVALID");
  let db=crate::working_draft::open_initialized_database(&path).unwrap();let own=state.load_cache_context("CN").unwrap();
  assert!(!db.query_row("SELECT EXISTS(SELECT 1 FROM platform_load_policy_cache WHERE context_key=?1)",[own],|r|r.get::<_,bool>(0)).unwrap());
 }
 #[test] fn load_platform_cache_is_local_first_reopens_and_failed_refresh_retains_values(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-load-platform-cache-{}.sqlite3",uuid::Uuid::new_v4()));
  {crate::working_draft::open_database(&path).unwrap();}
  let before=server.seen.lock().unwrap().len();
  let current=state.load_policy_cached(&path,"CN",false).unwrap();assert_eq!(current.status,"PUBLISHED");
  assert_eq!(server.seen.lock().unwrap().len(),before+1);
  server.load_code.store(503,Ordering::SeqCst);
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),serde_json::to_value(&current).unwrap());
  assert_eq!(server.seen.lock().unwrap().len(),before+1,"local hot read must make zero requests");
  assert_eq!(state.load_policy_cached(&path,"CN",true).unwrap_err(),"LOOPBACK_HTTP_503");
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),serde_json::to_value(&current).unwrap());
  server.load_code.store(200,Ordering::SeqCst);
  let policy_id=current.policy_snapshot.as_ref().unwrap().policy_id.clone();
  *server.payload.lock().unwrap()=json!({"countryCode":"CN","systemDefaultId":policy_id,"items":[{"policyId":policy_id,"name":"测试正式配置","systemDefault":true,"current":current}]});
  let configurations=state.load_configurations_cached(&path,"CN",false).unwrap();
  *server.payload.lock().unwrap()=json!({"countryCode":"CN","status":"AVAILABLE","calendar":{"countryCode":"CN","calendarVersion":"SIMULATED_CN_FIXED_V1","years":[{"year":2027,"sourceKind":"SIMULATED","documentNumber":"","publishedDate":null,"sourceUrl":null,"evidenceUrl":null,"coverageStatus":"COMPLETE","holidays":[],"adjustedWorkdays":[],"holidayGroups":[]}]}});
  let calendar=state.load_calendar_cached(&path,"CN",2027,false).unwrap().unwrap();
  let reads=server.seen.lock().unwrap().len();
  assert_eq!(state.load_configurations_cached(&path,"CN",false).unwrap(),configurations);
  assert_eq!(state.load_calendar_cached(&path,"CN",2027,false).unwrap().unwrap(),calendar);
  assert_eq!(server.seen.lock().unwrap().len(),reads);
  assert!(state.load_calendar_cached(&path,"VN",2027,false).is_err());
  state.logout().unwrap();assert!(state.load_policy_cached(&path,"CN",false).is_err());
  let reopened=LoopbackAccess::new(server.profile);reopened.connect("S".repeat(43)).unwrap();let reads=server.seen.lock().unwrap().len();
  assert_eq!(reopened.load_configurations_cached(&path,"CN",false).unwrap(),configurations);
  assert_eq!(reopened.load_calendar_cached(&path,"CN",2027,false).unwrap().unwrap(),calendar);
  assert_eq!(server.seen.lock().unwrap().len(),reads,"database reopen must reuse actual same-subject cache");
  reopened.catalog_read.lock().unwrap().as_mut().unwrap().receipts.retain(|r|r["featureCode"]!="LOAD_POLICY");
  assert!(reopened.load_configurations_cached(&path,"CN",false).is_err());
  std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_checks_cached_load_head_only_and_failure_retains_clock_and_body(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-common-load-head-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let original=state.load_policy_cached(&path,"CN",false).unwrap();
  let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  let before=server.seen.lock().unwrap().len();
  let checked=state.check_updates(&path,&scope,epoch).unwrap();
  assert!(checked["changedCategories"].as_array().unwrap().iter().any(|v|v=="LOAD_POLICY"),"a published load head must enter the shared update state");
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests.len()-before,2);
  assert!(requests[before..].iter().any(|r|r.starts_with("GET /api/v2/catalog/load-policy/head?countryCode=CN ")));
  assert!(!requests[before..].iter().any(|r|r.contains("/load-policy/current")||r.contains("/configurations")||r.contains("updates/delta")));
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),serde_json::to_value(original).unwrap());
  server.load_code.store(503,Ordering::SeqCst);assert!(state.check_updates(&path,&scope,epoch).is_err());
  let after=state.update_bootstrap(&path,&scope).unwrap();assert_eq!(after["lastSuccessfulCheckMs"],checked["checkedAtMs"]);assert_eq!(after["changedCategories"],checked["changedCategories"]);
  state.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_spot_weather_checks_only_heads_and_applies_atomically(){
  use sha2::{Digest,Sha256};
  let server=server();server.spot_code.store(200,Ordering::SeqCst);server.weather_code.store(200,Ordering::SeqCst);server.update_value.lock().unwrap()["validWeather"]=json!(true);
  let root=std::env::temp_dir().join(format!("yhc-optional-atomic-update-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");
  let old=crate::spot_price::tests::cache_record();let region=old["data"]["regionObjectId"].as_str().unwrap().to_owned();let regions=vec![region.clone()];
  let mut spot_scope=server.profile.scope("CN");spot_scope.feature_codes=vec!["REALTIME_TARIFF".into()];
  let mut summary=old.clone();summary["data"].as_object_mut().unwrap().remove("curve");summary=crate::spot_price::compact_for_consumer(&summary).unwrap();
  let old_weather=json!({"contractVersion":"1.0.0","countryCode":"CN","sourceYear":2024,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"revision":1,"relationBusinessMonth":"2026-01","regions":[],"resources":[]});
  {let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();crate::spot_price::save_cached_month(&mut db,&spot_scope,&old).unwrap();let previous=crate::spot_price::navigation_state(&db,&spot_scope,&regions).unwrap();crate::spot_price::save_navigation(&mut db,&spot_scope,&regions,"\"old\"",&[summary],None,&previous).unwrap();crate::weather_resource::save_distribution(&db,&old_weather).unwrap();}
  let mut fresh=old.clone();fresh["data"]["displayName"]=json!("更新后的中文节点");fresh["data"].as_object_mut().unwrap().remove("curve");fresh=crate::spot_price::compact_for_consumer(&fresh).unwrap();
  let data=&fresh["data"];let mut spot_head=json!({"countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"months":[{"nodeId":data["nodeId"],"regionObjectId":data["regionObjectId"],"billingPeriod":data["billingPeriod"],"displayName":data["displayName"],"inputSha256":data["inputSha256"],"releaseId":fresh["release"]["releaseId"]}]});
  let digest=format!("{:x}",Sha256::digest(spot_head.to_string().as_bytes()));spot_head["contentDigest"]=json!(digest);spot_head["formalRevision"]=json!(2);
  let mut weather=old_weather.clone();weather["revision"]=json!(2);
  {let mut values=server.update_value.lock().unwrap();values["spotHead"]=spot_head;values["spotBody"]=json!({"countryCode":"CN","regionObjectId":region,"year":9998,"records":[fresh]});values["weatherHead"]=json!({"contractVersion":"1.0.0","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"sourceYear":2024,"relationBusinessMonth":"2026-01","revisionKind":"GLOBAL_INVALIDATION","weatherRevision":2,"geoFormalRevision":3});values["weatherBody"]=weather.clone();}
  let state=LoopbackAccess::new(server.profile);state.configure_weather(&path).unwrap();state.connect("S".repeat(43)).unwrap();let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  let before=server.seen.lock().unwrap().len();let checked=state.check_updates(&path,&scope,epoch).unwrap();assert_eq!(checked["changedCategories"],json!(["REALTIME_TARIFF","WEATHER_RESOURCE"]));
  let logs=server.seen.lock().unwrap().clone();assert_eq!(logs.len()-before,3);assert!(!logs[before..].iter().any(|r|r.contains("/distribution?")||r.contains("/year?")||r.contains("/annual?")||r.contains("/metadata?")));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_fail_optional_ack BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic optional rollback'); END;").unwrap();}
  let failure=state.apply_independent_updates(&path,&scope,epoch).unwrap_err();assert!(failure.contains("synthetic optional rollback"),"actual failure: {failure}");
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::spot_price::query_cached_months(&db,&spot_scope,&regions,None).unwrap()[0]["data"]["displayName"],old["data"]["displayName"]);assert_eq!(crate::weather_resource::distribution_for_month(&db,"CN",2024,"2026-01").unwrap().unwrap(),old_weather);db.execute_batch("DROP TRIGGER synthetic_fail_optional_ack;").unwrap();}
  assert_eq!(state.apply_independent_updates(&path,&scope,epoch).unwrap(),vec!["REALTIME_TARIFF","WEATHER_RESOURCE"]);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::spot_price::query_cached_months(&db,&spot_scope,&regions,None).unwrap()[0]["data"]["displayName"],"更新后的中文节点");assert_eq!(crate::weather_resource::distribution_for_month(&db,"CN",2024,"2026-01").unwrap().unwrap(),weather);}
  assert_eq!(state.check_updates(&path,&scope,epoch).unwrap()["changedCategories"],json!([]));assert!(!server.seen.lock().unwrap().iter().any(|r|r.contains("/annual?")));state.logout().unwrap();std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn catalog_update_scoped_apply_without_full_package_is_atomic_and_reopens(){
  let server=server();set_query_response(&server);let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-scoped-atomic-update-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let scope=server.profile.scope("CN");let query=missing_query();let original=state.query_catalog(&path,&scope,&query).unwrap();
  let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  {let mut updated=server.update_value.lock().unwrap();let revision=updated["check"]["formalRevision"].as_i64().unwrap()+1;updated["check"]["formalRevision"]=json!(revision);updated["check"]["packageId"]=json!("e".repeat(64));for head in updated["check"]["targets"].as_array_mut().unwrap(){head["currentVersion"]=json!(revision);head["changed"]=json!(head["catalogType"]=="tou-plans");if head["catalogType"]=="tou-plans"{head["contentDigest"]=json!("f".repeat(64));}}}
  server.payload.lock().unwrap()["status"]=json!("STOPPED");let checked=state.check_updates(&path,&scope,epoch).unwrap();assert_eq!(checked["changedCategories"],json!(["TOU_PERIOD"]));
  let target=checked["targetPackageId"].as_str().unwrap();
  let context=state.update_lease(&scope).unwrap().2;
  let protected_before={let db=crate::working_draft::open_initialized_database(&path).unwrap();let protected=db.query_row("SELECT last_successful_check_ms,applied_independent_heads_json FROM catalog_update_state WHERE context_key=?1",[context.key().unwrap()],|r|Ok((r.get::<_,Option<i64>>(0)?,r.get::<_,String>(1)?))).unwrap();db.execute_batch("CREATE TRIGGER synthetic_fail_scoped_ack BEFORE UPDATE OF changed_categories_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic scoped late failure'); END;").unwrap();protected};
  let failure=state.apply_classified_updates(&path,&scope,epoch,target).unwrap_err();assert!(failure.contains("synthetic scoped late failure"),"actual failure: {failure}");
  // Rollback preserves the raw historical entry, not a current claim after a changed head.
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::catalog_query_cache::read(&db,&context,&query).unwrap().unwrap(),original);assert_eq!(db.query_row("SELECT last_successful_check_ms,applied_independent_heads_json FROM catalog_update_state WHERE context_key=?1",[context.key().unwrap()],|r|Ok((r.get::<_,Option<i64>>(0)?,r.get::<_,String>(1)?))).unwrap(),protected_before);}
  assert_eq!(state.update_bootstrap(&path,&scope).unwrap()["changedCategories"],checked["changedCategories"]);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("DROP TRIGGER synthetic_fail_scoped_ack;").unwrap();}
  let before=server.seen.lock().unwrap().len();assert!(state.apply_classified_updates(&path,&scope,epoch,target).unwrap().is_none());
  let requests=server.seen.lock().unwrap().clone();assert_eq!(requests[before..].iter().filter(|r|r.contains("/tou-plans/effective")).count(),1);assert!(!requests[before..].iter().any(|r|r.contains("updates/delta")||r.contains("/chunks/")||r.contains("/proxy-tariffs/")||r.contains("/retail-tou-tariffs/")));
  let newer=state.query_catalog(&path,&scope,&query).unwrap();assert_eq!(newer.response["status"],"STOPPED");assert_eq!(newer.package_id,target);
  state.logout().unwrap();let reopened=LoopbackAccess::new(server.profile);reopened.connect("S".repeat(43)).unwrap();let before=server.seen.lock().unwrap().len();assert_eq!(reopened.query_catalog(&path,&scope,&query).unwrap(),newer);assert_eq!(server.seen.lock().unwrap().len(),before);
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM platform_catalog_package",[],|r|r.get::<_,i64>(0)).unwrap(),0);drop(db);reopened.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_all_reports_classified_commit_when_independent_stage_rolls_back(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-staged-partial-{}.sqlite3",uuid::Uuid::new_v4()));let scope=server.profile.scope("CN");
  let(m,c,_,_,_)=catalog_package::business_projection_tests::delta_fixture_for_scope(Some(&scope));
  {let mut db=crate::working_draft::open_database(&path).unwrap();catalog_package::verify_and_install_package(&mut db,&m,&c).unwrap();}
  let original=serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap();
  let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();let checked=state.check_updates(&path,&scope,epoch).unwrap();
  assert!(checked["changedCategories"].as_array().unwrap().iter().any(|f|f=="GEO_GRID"));
  assert!(checked["changedCategories"].as_array().unwrap().iter().any(|f|f=="LOAD_POLICY"));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_fail_independent_ack BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic independent late failure'); END;").unwrap();}
  let target=checked["targetPackageId"].as_str().unwrap();
  let result=state.apply_all_updates(&path,&scope,epoch,target).expect("a later-stage failure must return the real committed first-stage outcome");
  assert_eq!(result["appliedCategories"],json!(["GEO_GRID"]));assert_eq!(result["changedCategories"],json!(["LOAD_POLICY"]));
  assert_eq!(result["failure"]["stage"],"INDEPENDENT");assert!(result["failure"]["code"].as_str().unwrap().contains("synthetic independent late failure"));
  assert_eq!(result["installedIdentity"]["packageId"],target);assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),original);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(catalog_package::active_identity(&db).unwrap().unwrap().package_id,target);db.execute_batch("DROP TRIGGER synthetic_fail_independent_ack;").unwrap();}
  let retry=state.apply_all_updates(&path,&scope,epoch,target).unwrap();assert_eq!(retry["appliedCategories"],json!(["LOAD_POLICY"]));assert_eq!(retry["changedCategories"],json!([]));assert!(retry["failure"].is_null());
  state.logout().unwrap();std::fs::remove_file(path).unwrap();
 }
 #[test] fn catalog_update_explicit_load_apply_rejects_drift_and_rolls_back_late_failure(){
  let server=server();let state=LoopbackAccess::new(server.profile);state.connect("S".repeat(43)).unwrap();
  let path=std::env::temp_dir().join(format!("yhc-load-atomic-update-{}.sqlite3",uuid::Uuid::new_v4()));{crate::working_draft::open_database(&path).unwrap();}
  let original=serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap();
  let scope=server.profile.scope("CN");let boot=state.update_bootstrap(&path,&scope).unwrap();let epoch=boot["context"]["sessionEpoch"].as_u64().unwrap();
  state.check_updates(&path,&scope,epoch).unwrap();
  let mut newer=original.clone();newer["revision"]=json!(2);newer["policySnapshot"]["policyVersion"]=json!("2");newer["defaultParameters"]["productionSchedule"]["normalDailyVariation"]=json!("0");
  *server.payload.lock().unwrap()=newer.clone();
  let before=server.seen.lock().unwrap().len();
  assert_eq!(state.apply_independent_updates(&path,&scope,epoch).unwrap_err(),"CATALOG_UPDATE_TARGET_CHANGED");
  assert!(!server.seen.lock().unwrap()[before..].iter().any(|request|request.contains("/load-policy/current")),"target drift must reject before downloading a body");
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),original);
  let checked=state.check_updates(&path,&scope,epoch).unwrap();
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("CREATE TRIGGER synthetic_fail_head_ack BEFORE UPDATE OF applied_independent_heads_json ON catalog_update_state BEGIN SELECT RAISE(ABORT,'synthetic late acknowledgement failure'); END;").unwrap();}
  let failure=state.apply_independent_updates(&path,&scope,epoch).unwrap_err();assert!(failure.contains("synthetic late acknowledgement failure"),"actual failure: {failure}");
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),original,"body and head acknowledgement must roll back together");
  assert_eq!(state.update_bootstrap(&path,&scope).unwrap()["changedCategories"],checked["changedCategories"]);
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();db.execute_batch("DROP TRIGGER synthetic_fail_head_ack;").unwrap();}
  assert_eq!(state.apply_independent_updates(&path,&scope,epoch).unwrap(),vec!["LOAD_POLICY"]);
  assert_eq!(serde_json::to_value(state.load_policy_cached(&path,"CN",false).unwrap()).unwrap(),newer);
  let checked=state.check_updates(&path,&scope,epoch).unwrap();assert!(!checked["changedCategories"].as_array().unwrap().iter().any(|v|v=="LOAD_POLICY"));
  state.logout().unwrap();assert!(state.apply_independent_updates(&path,&scope,epoch).is_err());std::fs::remove_file(path).unwrap();
 }
 #[test] fn spot_connect_receipt_is_explicit_and_independent_of_weather_denial(){
  let server=server();server.spot_code.store(200,Ordering::SeqCst);let state=LoopbackAccess::new(server.profile);let root=std::env::temp_dir().join(format!("yhc-spot-connect-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();state.configure_weather(&root.join("test.sqlite3")).unwrap();state.connect("S".repeat(43)).unwrap();
  for country in ["CN","VN"]{let mut scope=server.profile.scope(country);scope.feature_codes=vec!["REALTIME_TARIFF".into()];state.authorize_spot_locked(&scope).unwrap();}
  assert!(state.authorize_weather_locked("CN").is_err());let logs=server.seen.lock().unwrap();assert_eq!(logs.iter().filter(|r|r.contains("featureCode=REALTIME_TARIFF")).count(),2);drop(logs);
  state.logout().unwrap();std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn optional_weather_403_allows_independent_load_read_and_401_revokes_client(){
  let server=server();let state=LoopbackAccess::new(server.profile);
  let root=std::env::temp_dir().join(format!("yhc-load-permission-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();
  state.configure_weather(&root.join("test.sqlite")).unwrap();
  assert!(state.connect("S".repeat(43)).unwrap().connected);
  assert!(state.authorize_weather_locked("CN").is_err());
  assert_eq!(state.load_policy("CN").unwrap().status,"PUBLISHED");
  assert!(state.load_policy("US").is_err());
  {let seen=server.seen.lock().unwrap();let load=seen.iter().find(|r|r.starts_with("GET /api/v2/catalog/load-policy/current?")).unwrap();assert!(load.starts_with("GET /api/v2/catalog/load-policy/current?countryCode=CN "));assert!(load.to_ascii_lowercase().contains("authorization: bearer accept-20261003-local-desktop."));assert!(!load.contains("PROXY_TARIFF"));}
  server.load_code.store(403,Ordering::SeqCst);assert_eq!(state.load_policy("CN").unwrap_err(),"LOOPBACK_HTTP_403");assert!(state.status().unwrap().connected);
  *server.payload.lock().unwrap()=serde_json::from_str::<Value>(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap()["currents"][0].clone();
  server.load_code.store(200,Ordering::SeqCst);assert!(state.load_policy("CN").unwrap().policy_snapshot.is_none());
  server.load_code.store(302,Ordering::SeqCst);assert_eq!(state.load_policy("CN").unwrap_err(),"LOOPBACK_HTTP_302");
  server.load_code.store(401,Ordering::SeqCst);assert_eq!(state.load_policy("CN").unwrap_err(),"LOOPBACK_HTTP_401");assert!(!state.status().unwrap().connected);
  assert_eq!(state.load_policy("CN").unwrap_err(),"LOOPBACK_CREDENTIAL_REQUIRED");
  // Owned fixture root only; no application DB or real receipt was created.
  std::fs::remove_dir_all(&root).unwrap();
 }
 #[test] fn optional_weather_401_or_invalid_receipt_still_prevents_connect(){
  for code in [401,200]{let server=server();server.weather_code.store(code,Ordering::SeqCst);let state=LoopbackAccess::new(server.profile);
   let root=std::env::temp_dir().join(format!("yhc-load-invalid-receipt-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();state.configure_weather(&root.join("test.sqlite")).unwrap();
   assert!(state.connect("S".repeat(43)).is_err());assert!(!state.status().unwrap().connected);assert!(state.load_policy("CN").is_err());std::fs::remove_dir_all(&root).unwrap();
  }
 }
 #[test] fn logout_rejects_late_load_payload_and_network_errors_never_supply_defaults(){
  let state=LoopbackAccess::new(Profile::named("local").unwrap());let(ticket,client)={*state.state.lock().unwrap()=Some(state.profile.client(&"S".repeat(43)).unwrap());state.lease().unwrap()};drop(client);
  state.logout().unwrap();assert_eq!(state.result(ticket,Ok(json!({"status":"PUBLISHED"}))).unwrap_err(),"LOOPBACK_STALE_OPERATION");
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let origin=Box::leak(format!("http://127.0.0.1:{}",listener.local_addr().unwrap().port()).into_boxed_str());drop(listener);
  let state=LoopbackAccess::new(Profile{origin,..Profile::named("local").unwrap()});*state.state.lock().unwrap()=Some(state.profile.client(&"S".repeat(43)).unwrap());assert_eq!(state.load_policy("CN").unwrap_err(),"LOOPBACK_NETWORK_FAILED");
 }
}

#[cfg(all(feature="loopback-acceptance",not(windows)))]
pub fn run()->Result<(),String>{Err("LOOPBACK_WINDOWS_REQUIRED".into())}
#[cfg(all(feature="loopback-acceptance",windows))]
fn rt8_maintenance_command(profile:Profile,path:&std::path::Path)->Result<(),String>{
 use std::io::Read;
 use std::os::windows::fs::OpenOptionsExt;
 if profile.environment!="local"||path!=std::path::Path::new("C:/example/desktop-business-2a3f64-20261005/loopback-session-cn"){return Err("RT8_LOCAL_SESSION_REQUIRED".into());}
 let evidence=std::path::Path::new(RT8_EVIDENCE);
 // The asset phase must create this exact receipt after verified backups and
 // the separate PG/SQLite transitions. No receipt is created by this command.
 let approval:Value=serde_json::from_slice(&rt8_checked_read(&evidence.join("rt8-four-install-approval.json"))?).map_err(|_|"RT8_EXECUTION_RECEIPT_REQUIRED")?;
 if approval["contractVersion"]!="RT8_FOUR_INSTALL_20261009"||approval["oldPackageId"]!=RT8_OLD
  ||approval["oldStoredManifestSha256"]!=RT8_OLD_STORED_SHA||approval["fourPackageId"]!=RT8_FOUR
  ||approval["fourManifestSha256"]!=RT8_FOUR_SHA||approval["sqliteTransitionComplete"]!=true||approval["pgCleanupComplete"]!=true
  ||approval["protectedCacheFootprintSha256"]!="57983edba846ff305066fa3f152eb343a348b902f470de914face787fd48c898"{return Err("RT8_EXECUTION_RECEIPT_INVALID".into());}
 let expected=approval["backupSha256"].as_str().filter(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit())).ok_or("RT8_BACKUP_SHA_REQUIRED")?;
 let backup_path=evidence.join("rt8-original-assets-20261009/desktop-local-before.sqlite3");
 rt8_checked_path(&backup_path)?;
 let mut file=std::fs::OpenOptions::new().read(true).share_mode(1).open(&backup_path).map_err(|_|"RT8_BACKUP_REQUIRED")?;use sha2::{Digest,Sha256};
 let mut hash=Sha256::new();let mut buffer=[0u8;65536];loop{let size=file.read(&mut buffer).map_err(|_|"RT8_BACKUP_READ_FAILED")?;if size==0{break;}hash.update(&buffer[..size]);}
 if format!("{:x}",hash.finalize())!=expected.to_ascii_lowercase(){return Err("RT8_BACKUP_SHA_MISMATCH".into());}
 let backup=rusqlite::Connection::open_with_flags(&backup_path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_|"RT8_BACKUP_READ_FAILED")?;
 backup.execute_batch("PRAGMA query_only=ON").map_err(|e|e.to_string())?;
 if backup.query_row("PRAGMA integrity_check",[],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?!="ok"
   ||backup.query_row("SELECT version FROM schema_migration ORDER BY version DESC LIMIT 1",[],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?!="000018_spot_price"{return Err("RT8_BACKUP_INVALID".into());}
 let spec_bytes=rt8_checked_read(&evidence.join("d9-cleanup-preflight-restart-218.json"))?;
 if rt8_sha(&spec_bytes)!="840112d603f2aa90da28cd63091037a3526d879d7a25895b095bb156aff397cd"{return Err("RT8_FOOTPRINT_CHANGED".into());}
 let spec:Value=serde_json::from_slice(&spec_bytes).map_err(|_|"RT8_FOOTPRINT_INVALID")?;
 let root=std::path::Path::new(RT8_FOUR_ROOT);let manifest=rt8_checked_read(&root.join("manifest.json"))?;
 let chunks=["geo-grid.json","tou-plans.json","proxy-tariffs.json","retail-tou-tariffs.json"].iter().map(|name|Ok((name.to_string(),rt8_checked_read(&root.join(name))?))).collect::<Result<Vec<_>,String>>()?;
 if !path.join("desktop-local.sqlite3").is_file()||!path.join("LOOPBACK-ACCEPTANCE.marker").is_file(){return Err("RT8_EXISTING_SESSION_REQUIRED".into());}
 // Reuse the existing Native exclusive marker/directory/file identity guards.
 // No credential, entry HTTP, WebView, weather or bootstrap installation runs.
 let session=crate::acceptance::Session::open_profile(path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local SESSION v1\n")?;
 let mut db=rusqlite::Connection::open_with_flags(&session.database,rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|e|e.to_string())?;
 db.execute_batch("PRAGMA foreign_keys=ON").map_err(|e|e.to_string())?;
 let result=maintain_rt8_four_catalog(&mut db,&backup,&spec,&manifest,&chunks);drop(db);
 let owned_empty=session.webview.clone();drop(session);
 let cleanup=if owned_empty.parent()!=Some(path.join("webview").as_path()){Err("RT8_TEMP_PATH_INVALID")}
   else{std::fs::remove_dir(&owned_empty).map_err(|_|"RT8_EMPTY_SESSION_CLEANUP_FAILED")};
 // Session creates this unique empty directory; remove_dir never recurses.
 match result{
  Err(error)=>{eprintln!("RT8_FOUR_NOT_INSTALLED original_installer_or_guard_failed cleanup_ok={}",cleanup.is_ok());Err(error)}
  Ok(installed)=>{
   println!("RT8_FOUR_INSTALLED old={} new={} revision={} cleanup_ok={}",RT8_OLD,installed.package_id,installed.formal_revision,cleanup.is_ok());
   cleanup.map_err(|_|"RT8_INSTALLED_TEMP_CLEANUP_FAILED".into())
  }
 }
}
#[cfg(all(feature="loopback-acceptance",windows))]
fn rt8_checked_path(path:&std::path::Path)->Result<(),String>{
 use std::os::windows::fs::MetadataExt;
 let mut current=std::path::PathBuf::new();
 for component in path.components(){
  if matches!(component,std::path::Component::ParentDir|std::path::Component::CurDir){return Err("RT8_PATH_REFUSED".into());}
  current.push(component.as_os_str());
  if matches!(component,std::path::Component::RootDir|std::path::Component::Normal(_)){
   let metadata=std::fs::symlink_metadata(&current).map_err(|_|"RT8_FILE_REQUIRED")?;
   if metadata.file_attributes()&0x400!=0{return Err("RT8_REPARSE_REFUSED".into());}
  }
 }
 Ok(())
}
#[cfg(all(feature="loopback-acceptance",windows))]
fn rt8_checked_read(path:&std::path::Path)->Result<Vec<u8>,String>{rt8_checked_path(path)?;std::fs::read(path).map_err(|_|"RT8_FILE_READ_FAILED".into())}
#[cfg(all(feature="loopback-acceptance",windows))]
pub fn run()->Result<(),String>{
 use tauri::Manager;
 let profile=Profile::compiled()?;
 let mut args:Vec<_>=std::env::args_os().skip(1).collect();
 // Explicit stdio entry uses the same local profile/session checks and normal UI.
 if args.len()==1&&args[0]=="--local-mcp-stdio"{args.clear();}
 let preflight=args.len()==1&&args[0]=="--loopback-preflight";
 let maintenance=args.len()==1&&args[0]=="--loopback-maintain-rt8-four-catalog";
 if !args.is_empty()&&!preflight&&!maintenance{return Err("LOOPBACK_ARGUMENT_REFUSED".into());}
 let keys:Vec<_>=std::env::vars_os().map(|(k,_)|k.to_string_lossy().into_owned()).collect();
 crate::acceptance::check_environment_keys(keys.iter().map(String::as_str))?;
 if std::env::var_os("TAURI_CONFIG").is_some(){return Err("LOOPBACK_CONFIG_OVERRIDE_REFUSED".into());}
 let mut _portable_lease=None;
 let portable=if option_env!("YHC_SOFTWARE_RELEASE")==Some("local-cn") {
  let root=crate::portable::current_root()?.ok_or("PORTABLE_LAYOUT_REQUIRED")?;
  _portable_lease=Some(crate::portable::application_lease(&root)?);
  crate::portable::verify_layout(&root,option_env!("YHC_SOFTWARE_RELEASE_VERSION").ok_or("PORTABLE_VERSION_REQUIRED")?)?;
  Some(root)
 }else{None};
 let configured=portable.as_deref().map(crate::portable::session_directory).transpose()?;
 let supplied=std::env::var_os("YHC_LOOPBACK_SESSION").map(std::path::PathBuf::from);
 if let (Some(expected),Some(actual))=(&configured,&supplied) {
  if expected.canonicalize().map_err(|_|"PORTABLE_SESSION_UNAVAILABLE")?!=actual.canonicalize().map_err(|_|"PORTABLE_SESSION_UNAVAILABLE")?{return Err("PORTABLE_SESSION_OVERRIDE_REFUSED".into());}
 }
 let path=configured.or(supplied).ok_or("LOOPBACK_SESSION_REQUIRED")?;
 crate::acceptance::validate_session_path(&path)?;
 if maintenance{return rt8_maintenance_command(profile,&path);}
 let access=std::sync::Arc::new(LoopbackAccess::new(profile));
 // Network readiness is an explicit diagnostic, never a gate for local projects.
 if preflight {profile.check_entry(&tauri::async_runtime::block_on(access.entry())?)?;println!("LOOPBACK_ACCEPTANCE {}: entry verified, credential not tested",profile.environment);return Ok(());}
 let mut context=tauri::generate_context!();
 crate::acceptance::configure(context.config_mut())?;
 context.config_mut().identifier=profile.identifier.into();
 let brand=portable.as_deref().map(crate::portable::read_brand).transpose()?;
 if let Some(root)=&portable {
  // External WEBVIEW2 overrides were rejected above. Tauri sets this verified
  // fixed-runtime directory before creating its Windows runtime; no Evergreen fallback.
  context.config_mut().bundle.windows.webview_install_mode=tauri::utils::config::WebviewInstallMode::FixedRuntime{path:root.join("runtime/webview2")};
 }
  let title=if profile.acceptance_key().ok()==Some("local-knowledge"){"源和储 · 知识AI隔离验收".to_owned()}else if profile.environment=="local"{format!("{} · 本地开发",brand.as_ref().map(|b|b.name.as_str()).unwrap_or("源和储"))}else{format!("{} · {} · 受限目录验收",brand.as_ref().map(|b|b.name.as_str()).unwrap_or("源和储"),profile.environment)};
 #[cfg(feature="local-persistent-ui")]
 let title="源和储 · 本地暂存闭环验收".to_owned();
 context.config_mut().app.windows[0].title=title.clone();
  let marker=profile.session_marker()?;
 #[cfg(feature="local-persistent-ui")]
 let session={
  if profile.environment!="local"||profile.origin!="http://127.0.0.1:18205"||portable.is_some(){return Err("LOCAL_PRODUCT_PROFILE_SCOPE_REFUSED".into());}
  context.config_mut().identifier="com.yhcpoweros.rebuild.loopback.local.persistent-candidate".into();
  crate::acceptance::Session::open_product_profile(&path)?
 };
 #[cfg(all(feature="local-daily-designs",feature="local-persistent-ui"))]
 compile_error!("daily designs must never reuse an isolated acceptance profile");
 #[cfg(all(feature="local-daily-designs",not(feature="local-persistent-ui")))]
 let session={
  if profile.environment!="local" || profile.origin!="http://127.0.0.1:18205" || portable.is_some()
     || marker!="YHC LOOPBACK local SESSION v1\n" || cfg!(feature="product-https") {
   return Err("LOCAL_PRODUCT_PROFILE_SCOPE_REFUSED".into());
  }
  crate::acceptance::Session::open_daily_profile(&path)?
 };
 #[cfg(not(any(feature="local-persistent-ui",feature="local-daily-designs")))]
 let session=crate::acceptance::Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",marker.as_bytes())?;
 access.configure_weather(&session.database)?;
 crate::desktop_builder().manage(crate::CatalogAccess(Some(access.clone()))).manage(access)
  .setup(move|app|{
   let mut database=crate::working_draft::open_database(&session.database).map_err(std::io::Error::other)?;
   crate::weather_resource::install_embedded(&mut database,&crate::weather_resource::cache_root(&session.database).map_err(std::io::Error::other)?,"CN").map_err(std::io::Error::other)?;
   drop(database);
   app.manage(crate::LocalStorePath(session.database.clone()));let browser=session.webview.clone();app.manage(session);
   let config=app.config().app.windows[0].clone();let fixed_title=title.clone();
   let window=tauri::WebviewWindowBuilder::from_config(app,&config)?.data_directory(browser).title(&title)
    .on_document_title_changed(move|window,_|{if window.set_title(&fixed_title).is_err(){window.app_handle().exit(2);}})
    .on_navigation(crate::acceptance::navigation_allowed).on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny).build()?;
   if let (Some(root),Some(brand))=(&portable,&brand) {
    if let Some(icon)=&brand.icon {window.set_icon(tauri::image::Image::from_path(root.join("brand").join(icon))?)?;}
    crate::portable::report_boot(root,option_env!("YHC_SOFTWARE_RELEASE_VERSION").ok_or("PORTABLE_VERSION_REQUIRED").map_err(std::io::Error::other)?).map_err(std::io::Error::other)?;
   }
   Ok(())
  }).run(context).map_err(|_|"LOOPBACK_START_FAILED".into())
}

#[cfg(test)]
mod boundary_tests {
 use super::*;
 use std::sync::Arc;
 #[test]
 fn loopback_old_connect_and_late_401_cannot_replace_a_new_generation(){
  let state=LoopbackAccess::new(Profile::named("local").unwrap());
  let first=state.invalidate().unwrap();let second=state.invalidate().unwrap();
  assert!(state.current(first).is_err());assert!(state.current(second).is_ok());
  *state.state.lock().unwrap()=Some(state.profile.client(&"S".repeat(43)).unwrap());
  assert_eq!(state.result::<()>(first,Err("LOOPBACK_HTTP_401".into())).unwrap_err(),"LOOPBACK_STALE_OPERATION");
  assert!(state.status().unwrap().connected);assert!(state.current(second).is_ok());
  state.logout().unwrap();assert!(state.current(second).is_err());assert!(!state.status().unwrap().connected);
 }
 #[test]
 fn loopback_install_commit_and_401_have_one_serial_order(){
  let state=Arc::new(LoopbackAccess::new(Profile::named("local").unwrap()));
  let ticket=state.invalidate().unwrap();*state.state.lock().unwrap()=Some(state.profile.client(&"S".repeat(43)).unwrap());
  let (entered_tx,entered_rx)=std::sync::mpsc::channel();let(release_tx,release_rx)=std::sync::mpsc::channel();
  let install=state.clone();let worker=std::thread::spawn(move||{let _gate=install.guard().unwrap();install.current(ticket).unwrap();entered_tx.send(()).unwrap();release_rx.recv_timeout(Duration::from_secs(3)).unwrap();install.current(ticket).unwrap();});
  entered_rx.recv_timeout(Duration::from_secs(3)).unwrap();
  let revoke=state.clone();let(done_tx,done_rx)=std::sync::mpsc::channel();let other=std::thread::spawn(move||{let result:Result<(),String>=revoke.result(ticket,Err("LOOPBACK_HTTP_401".into()));assert!(result.is_err());done_tx.send(()).unwrap();});
  assert!(done_rx.recv_timeout(Duration::from_millis(30)).is_err());release_tx.send(()).unwrap();worker.join().unwrap();other.join().unwrap();
  assert!(!state.status().unwrap().connected);assert!(state.current(ticket).is_err());
 }
 #[test]
 fn loopback_real_http_uses_headers_rejects_redirect_and_revocation(){
  use std::io::{Read,Write};
  // An ephemeral test-only profile avoids touching the user's live Admin port.
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();
  let origin:&'static str=Box::leak(format!("http://127.0.0.1:{}",listener.local_addr().unwrap().port()).into_boxed_str());
  let stop=Arc::new(std::sync::atomic::AtomicBool::new(false));let code=Arc::new(std::sync::atomic::AtomicU16::new(200));let requests=Arc::new(Mutex::new(Vec::<String>::new()));
  let running=stop.clone();let status=code.clone();let seen=requests.clone();
  let server=std::thread::spawn(move||while !running.load(Ordering::SeqCst){
   let (mut stream,_)=match listener.accept(){Ok(v)=>v,Err(e) if e.kind()==std::io::ErrorKind::WouldBlock=>{std::thread::sleep(Duration::from_millis(5));continue;},Err(e)=>panic!("{e}")};
   stream.set_nonblocking(false).unwrap();stream.set_write_timeout(Some(Duration::from_secs(2))).unwrap();
   stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();let mut raw=Vec::new();let mut buf=[0;1024];
   let deadline=std::time::Instant::now()+Duration::from_secs(3);
   while !raw.windows(4).any(|v|v==b"\r\n\r\n"){assert!(raw.len()<8192&&std::time::Instant::now()<deadline);let n=stream.read(&mut buf).unwrap();if n==0{break;}raw.extend_from_slice(&buf[..n]);}
   let text=String::from_utf8(raw).unwrap();seen.lock().unwrap().push(text.clone());
   let entry=text.starts_with("GET /api/v1/acceptance/entry ");let status=if entry{200}else{status.load(Ordering::SeqCst)};
   let body=if entry{json!({"mode":"LOOPBACK_ACCEPTANCE","environment":"staging","origin":origin,"clientId":"admin-staging-acceptance","credentialId":"accept-20261003-staging-admin"})}else{json!({"status":"PENDING","formalRevision":1})}.to_string();
   write!(stream,"HTTP/1.1 {status} Test\r\nConnection: close\r\nLocation: http://192.0.2.1/forbidden\r\nContent-Length: {}\r\n\r\n{}",body.len(),body).unwrap();
  });
  // Ensure the owned server is stopped even if an assertion panics.
  struct Server {stop:Arc<std::sync::atomic::AtomicBool>,thread:Option<std::thread::JoinHandle<()>>}
  impl Drop for Server {fn drop(&mut self){self.stop.store(true,Ordering::SeqCst);if let Some(t)=self.thread.take(){let _=t.join();}}}
  let _server=Server{stop,thread:Some(server)};
  // Exercise the original probe branch; local now requires validated read-context receipts.
  let state=LoopbackAccess::new(Profile{origin,..Profile::named("staging").unwrap()});assert!(state.connect("S".repeat(43)).unwrap().connected);
  {let logs=requests.lock().unwrap();assert!(logs.len()>=3);for raw in logs.iter(){let lower=raw.to_ascii_lowercase();assert!(!lower.contains("cookie:"));assert!(!lower.contains("proxy-authorization:"));if raw.starts_with("GET /api/v1/acceptance/entry "){assert!(!lower.contains("authorization:"));}else{assert!(lower.contains("authorization: bearer accept-20261003-staging-desktop."));assert!(lower.contains("x-yhcpower-client-id: desktop-staging-acceptance"));assert!(raw.contains("scopeType=GLOBAL"));}}}
  code.store(302,Ordering::SeqCst);{let _gate=state.guard().unwrap();assert_eq!(state.authorize_locked(&state.profile.scope("CN")).unwrap_err(),"LOOPBACK_HTTP_302");}
  code.store(401,Ordering::SeqCst);{let _gate=state.guard().unwrap();assert_eq!(state.authorize_locked(&state.profile.scope("CN")).unwrap_err(),"LOOPBACK_HTTP_401");}assert!(!state.status().unwrap().connected);
 }
 #[cfg(all(windows,feature="loopback-acceptance"))]
 #[test]
 fn loopback_sessions_refuse_cross_environment_and_synthetic_reuse(){
  let root=std::env::temp_dir().join(format!("yhc-loop-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("session");
  let session=crate::acceptance::Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local SESSION v1\n").unwrap();
  assert!(crate::acceptance::Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local SESSION v1\n").is_err());drop(session);
  assert!(crate::acceptance::Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK staging SESSION v1\n").is_err());assert!(crate::acceptance::Session::open(&path).is_err());
  drop(crate::acceptance::Session::open_profile(&path,"LOOPBACK-ACCEPTANCE.marker",b"YHC LOOPBACK local SESSION v1\n").unwrap());std::fs::remove_dir_all(root).unwrap();
 }
}

#[cfg(test)] mod weather_offline_tests {
 use super::*;use crate::{weather_resource as cache,weather_authorization as permission};

 #[test]fn weather_annual_recovery_network_keeps_exact_pin_releases_lock_and_rechecks_authorization(){
  use std::{io::{Read,Write},sync::{Arc,mpsc}};
  for scenario in ["missing","corrupt","newer-only","wrong-bytes","logout","epoch","concurrent","concurrent-month"]{
   let root=tempfile::tempdir().unwrap();let path=root.path().join("fixture.sqlite3");let mut db=crate::working_draft::open_database(&path).unwrap();let cache_root=cache::cache_root(&path).unwrap();
   let(metadata,bytes)=cache::tests::fixture(-3.0);let reference=cache::install(&mut db,&cache_root,&metadata,&bytes).unwrap();
   let(newer,new_bytes)=cache::tests::fixture(-4.0);let other=cache::install(&mut db,&cache_root,&newer,&new_bytes).unwrap();
   let destination=cache_root.join("annual").join(format!("{}.json.gz",reference.artifact_sha256));
   if scenario=="corrupt"{std::fs::write(&destination,b"bad synthetic cache").unwrap();}else{std::fs::remove_file(&destination).unwrap();}drop(db);
   let listener=std::net::TcpListener::bind(("127.0.0.1",0)).unwrap();listener.set_nonblocking(true).unwrap();
   let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());let profile=Profile{origin,..Profile::named("local").unwrap()};
   let(entered_tx,entered_rx)=mpsc::channel();let(release_tx,release_rx)=mpsc::channel();
   let reply=if scenario=="wrong-bytes"{new_bytes.clone()}else{bytes.clone()};let status=if scenario=="newer-only"{409}else{200};let version=reference.resource_version.clone();
   let server=std::thread::spawn(move||{
    let until=std::time::Instant::now()+Duration::from_secs(6);let(mut stream,_)=loop{match listener.accept(){Ok(value)=>break value,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{if std::time::Instant::now()>until{return;}std::thread::sleep(Duration::from_millis(5));},Err(e)=>panic!("{e}")}};
    stream.set_nonblocking(false).unwrap();stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let mut header=Vec::new();let mut byte=[0];
    while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}
    let request=String::from_utf8(header).unwrap();assert!(request.starts_with("GET /api/v2/catalog/weather-resources/annual?"));assert!(request.contains(&version));
    entered_tx.send(()).unwrap();release_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    write!(stream,"HTTP/1.1 {status} Test\r\nContent-Type: application/gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",reply.len()).unwrap();stream.write_all(&reply).unwrap();
   });
   // Mock receipt belongs to this exact loopback fixture origin, never a real account.
   let mut authorization=receipt("CN");authorization["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&authorization,4,profile).unwrap();
   let access=Arc::new(LoopbackAccess::new(profile));access.configure_weather(&path).unwrap();*access.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
   let shared=access.clone();let target=path.clone();let pinned=reference.clone();let pending=std::thread::spawn(move||shared.weather_month(&target,"CN",&pinned.region_object_id,2024,&pinned.resource_version,1,"temp_c"));
   entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
   let second=if scenario=="concurrent-month"{
    let shared=access.clone();let target=path.clone();let pinned=reference.clone();
    let task=std::thread::spawn(move||shared.weather_month(&target,"CN",&pinned.region_object_id,2024,&pinned.resource_version,2,"temp_c"));
    let until=std::time::Instant::now()+Duration::from_secs(5);while access.weather_downloads.waiting()==0&&std::time::Instant::now()<until{std::thread::sleep(Duration::from_millis(1));}
    assert_eq!(access.weather_downloads.waiting(),1,"second month must join the existing annual HTTP flight");Some(task)
   }else{None};let unlocked=access.commit.try_lock().is_ok();
   if unlocked{match scenario{
    "logout"=>{access.logout().unwrap();},"epoch"=>{access.epoch.fetch_add(1,Ordering::SeqCst);},
    "concurrent"=>{let _gate=access.guard().unwrap();let mut db=crate::working_draft::open_initialized_database(&path).unwrap();cache::recover_annual(&mut db,&cache_root,&metadata,&bytes,||Ok(())).unwrap();},_=>{}
   }}
   release_tx.send(()).unwrap();let result=pending.join().unwrap();server.join().unwrap();assert!(unlocked,"annual HTTP retained the commit lock: {scenario}");
   let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(cache::cached_metadata(&db,"CN",&reference.region_object_id,2024,&reference.resource_version).unwrap().unwrap(),metadata);
   assert_eq!(std::fs::read(cache_root.join("annual").join(format!("{}.json.gz",other.artifact_sha256))).unwrap(),new_bytes);
   match scenario{
    "missing"|"corrupt"|"concurrent"|"concurrent-month"=>{assert_eq!(result.unwrap()["values"][0],-3.0);assert_eq!(std::fs::read(&destination).unwrap(),bytes);},
    "newer-only"=>{assert_eq!(result.unwrap_err(),"WEATHER_HTTP_409");assert!(!destination.exists());},
    "wrong-bytes"=>{assert_eq!(result.unwrap_err(),"WEATHER_HASH_MISMATCH");assert!(!destination.exists());},
    _=>{assert_eq!(result.unwrap_err(),"LOOPBACK_STALE_OPERATION");assert!(!destination.exists());}
   }
   if let Some(task)=second{assert_eq!(task.join().unwrap().unwrap()["values"].as_array().unwrap().len(),696);}
  }
 }

 #[test]fn weather_annual_recovery_empty_requests_do_not_start_a_download(){
  let root=tempfile::tempdir().unwrap();let path=root.path().join("fixture.sqlite3");drop(crate::working_draft::open_database(&path).unwrap());
  let cache_root=cache::cache_root(&path).unwrap();let profile=Profile::named("local").unwrap();permission::store(&cache_root,"CN",&receipt("CN"),4,profile).unwrap();
  let state=LoopbackAccess::new(profile);state.configure_weather(&path).unwrap();
  assert!(state.weather_months(&path,"CN","00000000-0000-4000-8000-000000000001",2024,&"a".repeat(64),&[]).unwrap().is_empty());
  assert!(!state.status().unwrap().connected);assert!(!cache_root.join("annual").exists());
 }

 fn held_distribution(body:Value,status:u16)->(Profile,std::sync::mpsc::Receiver<()>,std::sync::mpsc::Sender<()>,std::thread::JoinHandle<()>) {
  use std::io::{Read,Write};use std::sync::mpsc;
  let listener=std::net::TcpListener::bind(("127.0.0.1",0)).unwrap();
  let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());
  let(entered_tx,entered_rx)=mpsc::channel();let(release_tx,release_rx)=mpsc::channel();
  let thread=std::thread::spawn(move||{
   let(mut stream,_)=listener.accept().unwrap();stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
   let mut header=Vec::new();let mut byte=[0];while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}
   assert!(String::from_utf8(header).unwrap().contains("relationBusinessMonth=2026-10"));
   entered_tx.send(()).unwrap();release_rx.recv_timeout(Duration::from_secs(10)).unwrap();
   let body=body.to_string();write!(stream,"HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();stream.write_all(body.as_bytes()).unwrap();
  });
  (Profile{origin,..Profile::named("local").unwrap()},entered_rx,release_tx,thread)
 }
 #[test]fn weather_distribution_network_releases_commit_guard_and_rechecks_scope_epoch_and_newer_cache(){
  use std::sync::Arc;
  for scenario in ["ok","logout","expired","denied","country","year","month","newer"]{
   let body=json!({"contractVersion":"1.0.0","countryCode":"CN","sourceYear":2024,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"revision":1,"relationBusinessMonth":"2026-10","regions":[],"resources":[]});
   let mut reply=body.clone();match scenario{"country"=>reply["countryCode"]=json!("VN"),"year"=>reply["sourceYear"]=json!(2023),"month"=>reply["relationBusinessMonth"]=json!("2026-11"),_=>{}}
   let status=if scenario=="denied"{403}else{200};
   let(profile,entered,release,server)=held_distribution(reply,status);
   let root=std::env::temp_dir().join(format!("yhc-distribution-short-lock-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();
   let path=root.join("fixture.sqlite3");drop(crate::working_draft::open_database(&path).unwrap());
   let cache_root=cache::cache_root(&path).unwrap();let mut authorization=receipt("CN");authorization["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&authorization,4,profile).unwrap();
   let access=Arc::new(LoopbackAccess::new(profile));access.configure_weather(&path).unwrap();*access.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
   let shared=access.clone();let target=path.clone();let pending=std::thread::spawn(move||shared.weather_distribution(&target,"CN","2026-10",true));
   entered.recv_timeout(Duration::from_secs(5)).unwrap();
   let unlocked=access.commit.try_lock().is_ok();
   if unlocked{
    assert_eq!(access.lease().unwrap().0,4);
    match scenario{
     "logout"=>{access.logout().unwrap();},
     "expired"=>{access.epoch.fetch_add(1,Ordering::SeqCst);},
     "newer"=>{let _gate=access.guard().unwrap();let db=crate::working_draft::open_initialized_database(&path).unwrap();let mut newer=body.clone();newer["revision"]=json!(2);cache::save_distribution(&db,&newer).unwrap();},
     _=>{}
    }
   }
   release.send(()).unwrap();let result=pending.join().unwrap();server.join().unwrap();
   let db=crate::working_draft::open_initialized_database(&path).unwrap();
   let cached=cache::distribution_for_month(&db,"CN",2024,"2026-10").unwrap();
   let rows=db.query_row("SELECT count(*) FROM weather_resource_distribution",[],|r|r.get::<_,i64>(0)).unwrap();
   let revoked=permission::read(&cache_root,"CN",Profile::named("local").unwrap()).is_err();drop(db);drop(access);std::fs::remove_dir_all(&root).unwrap();
   assert!(unlocked,"HTTP must not retain the catalog commit guard: {scenario}");
   match scenario{
    "ok"=>{assert_eq!(result.unwrap(),body);assert_eq!(cached,Some(body));},
    "logout"|"expired"=>{assert_eq!(result.unwrap_err(),"LOOPBACK_STALE_OPERATION");assert_eq!(rows,0);},
    "denied"=>{assert_eq!(result.unwrap_err(),"WEATHER_HTTP_403");assert!(revoked);assert_eq!(rows,0);},
    "country"|"year"|"month"=>{assert_eq!(result.unwrap_err(),"WEATHER_MANIFEST_SCOPE_INVALID");assert_eq!(rows,0);},
    "newer"=>{assert_eq!(result.unwrap_err(),"CATALOG_UPDATE_LOCAL_TARGET_CHANGED");assert_eq!(cached.unwrap()["revision"],2);},
    _=>unreachable!()
   }
  }
 }
 #[test] fn weather_cache_recovery_fujian_same_version_restores_wind_pv_and_climate(){
  use std::io::{Read,Write};
  let root=std::env::temp_dir().join(format!("yhc-weather-recovery-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();
  let(old,fresh,bytes)=cache::tests::fujian_sources();let reference=cache::validate_metadata(&fresh).unwrap();let mut decoded=String::new();flate2::read::GzDecoder::new(bytes.as_slice()).read_to_string(&mut decoded).unwrap();let annual:Value=serde_json::from_str(&decoded).unwrap();
  db.execute("INSERT INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",rusqlite::params![reference.country_code,reference.region_object_id,2024,reference.resource_version,reference.artifact_sha256,old.to_string(),old["canonicalMetadataJson"].as_str()]).unwrap();drop(db);
  let listener=std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).unwrap();listener.set_nonblocking(true).unwrap();let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());
  let server=std::thread::spawn(move||{let mut paths=Vec::new();for body in [fresh.to_string().into_bytes(),bytes]{let until=std::time::Instant::now()+Duration::from_secs(6);let(mut stream,_)=loop{match listener.accept(){Ok(v)=>break v,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{if std::time::Instant::now()>until{return paths;}std::thread::sleep(Duration::from_millis(5));},Err(e)=>panic!("{e}")}};stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();let mut header=Vec::new();let mut byte=[0];while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}paths.push(String::from_utf8(header).unwrap());write!(stream,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();stream.write_all(&body).unwrap();}paths});
  let cache_root=cache::cache_root(&path).unwrap();let profile=Profile{origin,..Profile::named("local").unwrap()};let mut fixture_receipt=receipt("CN");fixture_receipt["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&fixture_receipt,4,profile).unwrap();let state=LoopbackAccess::new(profile);state.configure_weather(&path).unwrap();*state.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
  let result=state.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"wind_10m_m_s");
  let paths=server.join().unwrap();let january=result.expect("approved same-key trusted recovery must unblock actual Fujian wind");assert_eq!(january["values"],json!(&annual["values"]["wind_10m_m_s"].as_array().unwrap()[..744]));assert!(january["values"].as_array().unwrap().iter().all(|v|v.as_f64().is_some()));
  // This exact trusted embedded resource is recovered before the HTTP branch.
  // Keep the value/hash checks above and below, and assert no unnecessary request.
  assert!(cache::embedded_source("CN",&reference.region_object_id,2024,&reference.resource_version).unwrap().is_some());
  assert!(paths.is_empty());
  drop(state);let reopened=LoopbackAccess::new(profile);reopened.configure_weather(&path).unwrap();
  for field in ["ghi_w_m2","temp_c","wind_10m_m_s"]{let feb=reopened.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,2,field).unwrap();assert_eq!(feb["values"],json!(&annual["values"][field].as_array().unwrap()[744..1440]));}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert!(cache::validate_metadata(&cache::cached_metadata(&db,"CN",&reference.region_object_id,2024,&reference.resource_version).unwrap().unwrap()).is_ok());drop(db);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn weather_cache_recovery_nonembedded_network_denial_wrong_version_and_stale_epoch_never_install(){
  use std::io::{Read,Write};
  for scenario in ["offline","denied","wrong-version","stale"]{
   let root=std::env::temp_dir().join(format!("yhc-cache-guard-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let(fresh,bytes)=cache::tests::fixture(-3.0);let r=cache::validate_metadata(&fresh).unwrap();let mut old=fresh.clone();old["metadata"]["summary"]["temp_c"]["quality"]=json!("OLD_CACHE");
   db.execute("INSERT INTO weather_resource_cache(country_code,region_object_id,source_year,resource_version,artifact_sha256,metadata_json,canonical_metadata_json) VALUES(?1,?2,?3,?4,?5,?6,?7)",rusqlite::params![r.country_code,r.region_object_id,r.source_year,r.resource_version,r.artifact_sha256,old.to_string(),old["canonicalMetadataJson"].as_str()]).unwrap();drop(db);
   let listener=std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).unwrap();let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());let profile=Profile{origin,..Profile::named("local").unwrap()};let state=std::sync::Arc::new(LoopbackAccess::new(profile));let cache_root=cache::cache_root(&path).unwrap();let mut fixture_receipt=receipt("CN");fixture_receipt["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&fixture_receipt,4,profile).unwrap();state.configure_weather(&path).unwrap();*state.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
   let mut server=None;
   if scenario=="offline"{drop(listener);}else{
    let body=if scenario=="wrong-version"{cache::tests::fixture(-4.0).0}else{fresh.clone()};let mut responses=vec![body.to_string().into_bytes()];if scenario=="stale"{responses.push(bytes);}let shared=state.clone();
    server=Some(std::thread::spawn(move||{for body in responses{let(mut stream,_)=listener.accept().unwrap();stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();let mut header=Vec::new();let mut byte=[0];while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}if scenario=="stale"{shared.epoch.fetch_add(1,Ordering::SeqCst);}let status=if scenario=="denied"{403}else{200};write!(stream,"HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();stream.write_all(&body).unwrap();}}));
   }
   let error=state.weather_month(&path,"CN",&r.region_object_id,2024,&r.resource_version,1,"wind_10m_m_s").unwrap_err();if let Some(server)=server{server.join().unwrap();}
   let expected=match scenario{"offline"=>"WEATHER_NETWORK_UNAVAILABLE","denied"=>"WEATHER_HTTP_403","wrong-version"=>"WEATHER_METADATA_SCOPE_INVALID","stale"=>"LOOPBACK_STALE_OPERATION",_=>unreachable!()};assert_eq!(error,expected,"{scenario}");
   let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(cache::cached_metadata(&db,"CN",&r.region_object_id,2024,&r.resource_version).unwrap().unwrap(),old);assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache",[],|q|q.get::<_,i64>(0)).unwrap(),1);assert!(!cache_root.join("annual").exists());if scenario=="denied"{assert!(permission::read(&cache_root,"CN",profile).is_err());}drop(db);std::fs::remove_dir_all(root).unwrap();
  }
 }
 fn receipt(country:&str)->Value{let now=permission::now().unwrap();json!({"contractVersion":"1.0.0","environment":"local","origin":"http://127.0.0.1:18205","credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"WEATHER_RESOURCE","operation":"READ","countryCode":country,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":now-100,"expiresAtEpochSeconds":now-100+604800})}
 #[test] fn weather_offline_reopen_downloaded_county_logout_and_formal_denial(){
  let root=std::env::temp_dir().join(format!("yhc-weather-offline-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");let cache_root=cache::cache_root(&path).unwrap();let mut db=crate::working_draft::open_database(&path).unwrap();let(metadata,bytes)=cache::tests::fixture(-3.0);let reference=cache::install(&mut db,&cache_root,&metadata,&bytes).unwrap();drop(db);
  permission::store(&cache_root,"CN",&receipt("CN"),7,Profile::named("local").unwrap()).unwrap();let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();assert!(!state.status().unwrap().connected);
  let first=state.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap();assert_eq!(first["values"][0],json!(-3.0));
  // Re-open a fresh Native adapter with no HTTP client: persisted receipt and cache only.
  let reopened=LoopbackAccess::new(Profile::named("local").unwrap());reopened.configure_weather(&path).unwrap();let feb=reopened.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,2,"wind_10m_m_s").unwrap();assert_eq!(feb["values"].as_array().unwrap().len(),696);
  assert!(reopened.weather_month(&path,"VN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").is_err());
  assert!(reopened.weather_result_locked::<()>(7,Err("WEATHER_NETWORK_UNAVAILABLE".into())).is_err());assert!(permission::read(&cache_root,"CN",Profile::named("local").unwrap()).is_ok());
  reopened.logout().unwrap();assert!(permission::read(&cache_root,"CN",Profile::named("local").unwrap()).is_err());assert!(reopened.weather_result_locked::<()>(7,Ok(())).is_err());assert!(reopened.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").is_err());
  permission::store(&cache_root,"CN",&receipt("CN"),8,Profile::named("local").unwrap()).unwrap();let authorized=LoopbackAccess::new(Profile::named("local").unwrap());authorized.configure_weather(&path).unwrap();assert!(authorized.weather_result_locked::<()>(8,Err("WEATHER_HTTP_403".into())).is_err());assert!(permission::read(&cache_root,"CN",Profile::named("local").unwrap()).is_err());assert!(cache_root.join("annual").join(format!("{}.json.gz",reference.artifact_sha256)).exists());std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn review_network_failed_reconnect_keeps_valid_offline_grant_in_same_process(){
  let root=std::env::temp_dir().join(format!("yhc-weather-reconnect-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");let cache_root=cache::cache_root(&path).unwrap();let mut db=crate::working_draft::open_database(&path).unwrap();let(metadata,bytes)=cache::tests::fixture(-3.0);let reference=cache::install(&mut db,&cache_root,&metadata,&bytes).unwrap();drop(db);
  let listener=std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).unwrap();let address=listener.local_addr().unwrap();drop(listener);let origin: &'static str=Box::leak(format!("http://{address}").into_boxed_str());let profile=Profile{origin,..Profile::named("local").unwrap()};let mut original_receipt=receipt("CN");original_receipt["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&original_receipt,9,profile).unwrap();let state=LoopbackAccess::new(profile);state.configure_weather(&path).unwrap();assert_eq!(state.connect("S".repeat(43)).err().unwrap(),"LOOPBACK_NETWORK_FAILED");
  assert_eq!(state.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap()["values"][0],json!(-3.0));assert_eq!(permission::read(&cache_root,"CN",profile).unwrap().0,original_receipt);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn review_geo_projection_cache_distinguishes_business_months(){
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let october=json!({"contractVersion":"1.0.0","countryCode":"CN","sourceYear":2024,"scope":{"scopeType":"GLOBAL","ownerOemId":null},"revision":1,"relationBusinessMonth":"2026-10","regions":[],"resources":[]});let mut november=october.clone();november["relationBusinessMonth"]=json!("2026-11");cache::save_distribution(&mut db,&october).unwrap();cache::save_distribution(&mut db,&november).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_distribution",[],|r|r.get::<_,i64>(0)).unwrap(),2);
 }
 #[test] fn weather_county_download_is_one_annual_block_then_reopens_offline(){
  use std::io::{Read,Write};let root=std::env::temp_dir().join(format!("yhc-weather-download-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");drop(crate::working_draft::open_database(&path).unwrap());let cache_root=cache::cache_root(&path).unwrap();let(metadata,bytes)=cache::tests::fixture(-3.0);let reference=cache::validate_metadata(&metadata).unwrap();
  let listener=std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,0)).unwrap();let address=listener.local_addr().unwrap();let origin: &'static str=Box::leak(format!("http://{address}").into_boxed_str());let responses=vec![("application/json",metadata.to_string().into_bytes()),("application/gzip",bytes)];
  let server=std::thread::spawn(move||{let mut paths=Vec::new();for (kind,body) in responses{let(mut stream,_)=listener.accept().unwrap();stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let mut header=Vec::new();let mut byte=[0];while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<8192);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}paths.push(String::from_utf8(header).unwrap().lines().next().unwrap().to_string());write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();stream.write_all(&body).unwrap();}paths});
  let profile=Profile{origin,..Profile::named("local").unwrap()};let mut fixture_receipt=receipt("CN");fixture_receipt["origin"]=json!(profile.origin);permission::store(&cache_root,"CN",&fixture_receipt,4,profile).unwrap();let state=LoopbackAccess::new(profile);state.configure_weather(&path).unwrap();*state.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
  assert_eq!(state.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,1,"temp_c").unwrap()["values"][0],json!(-3.0));let paths=server.join().unwrap();assert_eq!(paths.len(),2);assert!(paths[0].contains("/metadata?"));assert!(paths[1].contains("/annual?"));
  // Mock server has stopped: switching field/month and restarting cannot redownload.
  assert_eq!(state.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,2,"ghi_w_m2").unwrap()["values"].as_array().unwrap().len(),696);drop(state);let reopened=LoopbackAccess::new(profile);reopened.configure_weather(&path).unwrap();assert!(!reopened.status().unwrap().connected);assert_eq!(reopened.weather_month(&path,"CN",&reference.region_object_id,2024,&reference.resource_version,3,"wind_10m_m_s").unwrap()["values"].as_array().unwrap().len(),744);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn weather_embedded426_are_real_and_work_without_http_after_restart(){
  let root=std::env::temp_dir().join(format!("yhc-weather-base-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");let cache_root=cache::cache_root(&path).unwrap();let mut db=crate::working_draft::open_database(&path).unwrap();let start=std::time::Instant::now();cache::install_embedded(&mut db,&cache_root,"CN").unwrap();assert!(start.elapsed()<Duration::from_secs(10));let manifest=cache::distribution(&db,"CN",2024).unwrap().unwrap();assert!(!cache_root.join("annual").exists());assert_eq!(manifest["baseResources"].as_array().unwrap().len(),426);assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache",[],|r|r.get::<_,i64>(0)).unwrap(),426);
  let row=&manifest["baseResources"][0];let region=row["regionObjectId"].as_str().unwrap();let version=row["resourceVersion"].as_str().unwrap();drop(db);permission::store(&cache_root,"CN",&receipt("CN"),3,Profile::named("local").unwrap()).unwrap();let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();assert!(!state.status().unwrap().connected);let result=state.weather_month(&path,"CN",region,2024,version,2,"temp_c").unwrap();assert_eq!(result["values"].as_array().unwrap().len(),696);assert_eq!(state.weather_distribution(&path,"CN","2026-10",false).unwrap()["baseResources"].as_array().unwrap().len(),426);std::fs::remove_dir_all(root).unwrap();
 }
}
#[cfg(test)] mod spot_offline_tests {
 use super::*;
 use std::io::{Read,Write};
 fn open_fixture(path:&std::path::Path)->rusqlite::Connection {
  let mut db=crate::working_draft::open_database(path).unwrap();
  crate::working_draft::spot_cache_migration_tests::apply_fixture(&mut db).unwrap();db
 }
 fn live_receipt()->Value{let at=crate::spot_authorization::now().unwrap();json!({"contractVersion":"1.0.0","environment":"local","origin":"http://127.0.0.1:18205","credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"REALTIME_TARIFF","operation":"READ","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":at-10,"expiresAtEpochSeconds":at-10+604800})}
 #[test] fn spot_regions_reopen_verified_geo_without_http_client_and_remain_rt_authorized(){
  let root=std::env::temp_dir().join(format!("yhc-spot-regions-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");
  let mut db=open_fixture(&path);let(manifest,chunks)=crate::spot_price::tests::four_package_fixture();
  let installed=crate::catalog_package::verify_and_install_package(&mut db,&manifest,&chunks).unwrap();drop(db);
  let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();let cache=state.weather_cache_root().unwrap();
  crate::spot_authorization::store(&cache,"CN",&live_receipt(),0,Profile::named("local").unwrap()).unwrap();
  let mut request:crate::spot_price::LibraryRequest=serde_json::from_value(json!({"source":"platform","countryCode":"CN","mode":"regions","scope":{"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["REALTIME_TARIFF"]}})).unwrap();
  assert!(!state.status().unwrap().connected);
  let context=state.spot_library(&path,&request).unwrap();
  assert_eq!(context["packageId"],installed.package_id);assert_eq!(context["countryCode"],"CN");
  let regions=context["regions"].as_array().unwrap();assert!(!regions.is_empty());
  assert!(regions.iter().all(|r|r.as_object().unwrap().len()==5&&r.get("data").is_none()&&r.get("release").is_none()));
  assert!(regions.iter().any(|r|r["level"]=="PROVINCE"));
  assert!(context.get("records").is_none());assert!(context.get("priceAreas").is_none());
  drop(state);let reopened=LoopbackAccess::new(Profile::named("local").unwrap());reopened.configure_weather(&path).unwrap();assert_eq!(reopened.spot_library(&path,&request).unwrap(),context);
  request.country_code="VN".into();assert!(reopened.spot_library(&path,&request).is_err());
  let mut vn=live_receipt();vn["countryCode"]=json!("VN");crate::spot_authorization::store(&cache,"VN",&vn,0,Profile::named("local").unwrap()).unwrap();
  request.scope.as_mut().unwrap().country_code="VN".into();assert_eq!(reopened.spot_library(&path,&request).unwrap_err(),"SPOT_LOCAL_GEO_SCOPE_MISMATCH");
  request.country_code="CN".into();request.scope.as_mut().unwrap().country_code="CN".into();
  let mut expired=live_receipt();let at=crate::spot_authorization::now().unwrap();expired["issuedAtEpochSeconds"]=json!(at-604800);expired["expiresAtEpochSeconds"]=json!(at);
  crate::spot_authorization::seal_fixture_receipt(&cache,"CN",&expired,0).unwrap();assert_eq!(reopened.spot_library(&path,&request).unwrap_err(),"SPOT_AUTHORIZATION_EXPIRED");
  crate::spot_authorization::store(&cache,"CN",&live_receipt(),0,Profile::named("local").unwrap()).unwrap();
  reopened.logout().unwrap();assert!(reopened.spot_library(&path,&request).is_err());std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn spot_regions_missing_local_geo_does_not_fetch_or_guess(){
  let root=std::env::temp_dir().join(format!("yhc-spot-no-geo-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");drop(open_fixture(&path));
  let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();crate::spot_authorization::store(&state.weather_cache_root().unwrap(),"CN",&live_receipt(),0,Profile::named("local").unwrap()).unwrap();
  let request:crate::spot_price::LibraryRequest=serde_json::from_value(json!({"source":"platform","countryCode":"CN","mode":"regions","scope":{"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["REALTIME_TARIFF"]}})).unwrap();
  assert_eq!(state.spot_library(&path,&request).unwrap(),Value::Null);assert!(!state.status().unwrap().connected);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn spot_missing_navigation_and_month_fetch_only_exact_gzip_then_reopen(){
  let root=std::env::temp_dir().join(format!("yhc-spot-demand-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");drop(open_fixture(&path));
  let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();let original=&cases["packageFixture"]["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
  let full=crate::spot_price::compact_for_consumer(original).unwrap();let mut metadata=original.clone();metadata["data"].as_object_mut().unwrap().remove("hourly");let summary=crate::spot_price::compact_for_consumer(&metadata).unwrap();
  let region=full["data"]["regionObjectId"].as_str().unwrap().to_owned();
  let bodies=vec![json!({"countryCode":"CN","regionObjectId":region,"year":9998,"records":[summary],"availableYears":[2026],"months":[]}),json!({"businessMonth":"2026-01","status":"RESOLVED","record":full}),Value::Null];
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());
  let seen=std::sync::Arc::new(Mutex::new(Vec::new()));let logs=seen.clone();let stop=std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));let stopping=stop.clone();
  let server=std::thread::spawn(move||{let mut bodies=bodies.into_iter();while !stopping.load(Ordering::SeqCst){let(mut stream,_)=match listener.accept(){Ok(pair)=>pair,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{std::thread::sleep(Duration::from_millis(2));continue},Err(e)=>panic!("{e}")};stream.set_nonblocking(false).unwrap();stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();let mut raw=Vec::new();while !raw.ends_with(b"\r\n\r\n"){assert!(raw.len()<8192);let mut byte=[0];assert_eq!(stream.read(&mut byte).unwrap(),1);raw.push(byte[0]);}logs.lock().unwrap().push(String::from_utf8(raw).unwrap());let body=bodies.next().expect("unexpected request after local cache hit");if body.is_null(){write!(stream,"HTTP/1.1 304 Not Modified\r\nETag: \"fixture\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();continue;}let mut encoder=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());encoder.write_all(body.to_string().as_bytes()).unwrap();let bytes=encoder.finish().unwrap();write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nETag: \"fixture\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",bytes.len()).unwrap();stream.write_all(&bytes).unwrap();}});
  let profile=Profile{origin,..Profile::named("local").unwrap()};let state=LoopbackAccess::new(profile);state.configure_weather(&path).unwrap();crate::spot_authorization::store(&state.weather_cache_root().unwrap(),"CN",&live_receipt(),0,Profile::named("local").unwrap()).unwrap();*state.state.lock().unwrap()=Some(profile.client(&"S".repeat(43)).unwrap());
  let mut request:crate::spot_price::LibraryRequest=serde_json::from_value(json!({"source":"platform","countryCode":"CN","mode":"nodes","scope":{"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["REALTIME_TARIFF"]},"regionObjectIds":[region]})).unwrap();
  let nodes=state.spot_library(&path,&request);if nodes.is_err()||nodes.as_ref().is_ok_and(|v|v.as_array().is_none_or(|a|a.len()!=1)){stop.store(true,Ordering::SeqCst);server.join().unwrap();panic!("expected one cached navigation month, got {nodes:?}");}
  request.mode="month".into();request.node_id=Some(full["data"]["nodeId"].as_str().unwrap().into());request.month=Some("2026-01".into());request.expected_release_id=Some(full["release"]["releaseId"].as_str().unwrap().into());
  let result=state.spot_library(&path,&request);let unchanged=state.refresh_spot_library(&path,&request);stop.store(true,Ordering::SeqCst);server.join().unwrap();assert_eq!(result.unwrap(),full);assert_eq!(unchanged.unwrap(),false);
  let logs=seen.lock().unwrap();assert_eq!(logs.len(),3);assert!(logs[0].starts_with("GET /api/v2/catalog/realtime-tariffs/year?"));assert!(logs[0].contains("includeNavigation=true"));assert!(logs[1].starts_with("GET /api/v2/catalog/realtime-tariffs/month?"));assert!(logs[2].to_ascii_lowercase().contains("if-none-match: \"fixture\""));assert!(logs.iter().all(|s|s.to_ascii_lowercase().contains("accept-encoding: gzip")));assert!(!logs.iter().any(|s|s.contains("/manifest")||s.contains("/status")));drop(logs);
  drop(state);let reopened=LoopbackAccess::new(Profile::named("local").unwrap());reopened.configure_weather(&path).unwrap();assert_eq!(reopened.spot_library(&path,&request).unwrap(),full);std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn spot_local_hit_reads_without_network_client_or_national_package(){
  let root=std::env::temp_dir().join(format!("yhc-spot-offline-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();
  let path=root.join("fixture.sqlite3");let mut db=open_fixture(&path);
  let cases:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
  let original=&cases["packageFixture"]["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
  let record=crate::spot_price::compact_for_consumer(original).unwrap();
  let mut scope=Profile::named("local").unwrap().scope("CN");scope.feature_codes=vec!["REALTIME_TARIFF".into()];
  crate::spot_price::save_cached_month(&mut db,&scope,&record).unwrap();drop(db);
  let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();
  let at=crate::weather_authorization::now().unwrap();let receipt=json!({"contractVersion":"1.0.0","environment":"local","origin":"http://127.0.0.1:18205","credentialId":"accept-20261003-local-desktop","clientId":"desktop-local-acceptance","featureCode":"REALTIME_TARIFF","operation":"READ","countryCode":"CN","scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001","issuedAtEpochSeconds":at-10,"expiresAtEpochSeconds":at-10+604800});
  // RT cannot reuse a WEATHER_RESOURCE receipt. The test fixture is a real sealed RT grant.
  crate::spot_authorization::store(&state.weather_cache_root().unwrap(),"CN",&receipt,0,Profile::named("local").unwrap()).unwrap();
  let request:crate::spot_price::LibraryRequest=serde_json::from_value(json!({"source":"platform","countryCode":"CN","mode":"month","scope":scope,"regionObjectIds":[record["data"]["regionObjectId"]],"nodeId":record["data"]["nodeId"],"month":record["data"]["billingPeriod"],"expectedReleaseId":record["release"]["releaseId"]})).unwrap();
  assert!(!state.status().unwrap().connected);
  assert_eq!(state.spot_library(&path,&request).unwrap(),record);
  drop(state);let reopened=LoopbackAccess::new(Profile::named("local").unwrap());reopened.configure_weather(&path).unwrap();
  assert_eq!(reopened.spot_library(&path,&request).unwrap(),record);
  reopened.logout().unwrap();assert!(reopened.spot_library(&path,&request).is_err());
  std::fs::remove_dir_all(root).unwrap();
 }
 #[test] fn spot_denial_does_not_borrow_weather_receipt_or_mutate_cached_values(){
  let root=std::env::temp_dir().join(format!("yhc-spot-denial-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();let path=root.join("fixture.sqlite3");drop(open_fixture(&path));let state=LoopbackAccess::new(Profile::named("local").unwrap());state.configure_weather(&path).unwrap();let cached_root=state.weather_cache_root().unwrap();let rt=live_receipt();let mut weather=rt.clone();weather["featureCode"]=json!("WEATHER_RESOURCE");crate::weather_authorization::store(&cached_root,"CN",&weather,0,Profile::named("local").unwrap()).unwrap();
  let mut scope=state.profile.scope("CN");scope.feature_codes=vec!["REALTIME_TARIFF".into()];assert_eq!(state.authorize_spot_locked(&scope).unwrap_err(),"SPOT_AUTHORIZATION_REQUIRED");crate::spot_authorization::store(&cached_root,"CN",&rt,0,Profile::named("local").unwrap()).unwrap();assert!(state.authorize_spot_locked(&scope).is_ok());scope.country_code="VN".into();assert!(state.authorize_spot_locked(&scope).is_err());scope.country_code="CN".into();scope.feature_codes=vec!["TOU_PERIOD".into()];assert!(state.authorize_spot_locked(&scope).is_err());
  assert_eq!(state.spot_result_locked::<()>(0,Err("SPOT_HTTP_403".into())).unwrap_err(),"SPOT_HTTP_403");assert!(crate::spot_authorization::read(&cached_root,"CN",Profile::named("local").unwrap()).is_err());assert!(crate::weather_authorization::read(&cached_root,"CN",Profile::named("local").unwrap()).is_ok());std::fs::remove_dir_all(root).unwrap();
 }
}
#[cfg(test)]
mod stage4e_tou_tests {
 use super::*;
 use std::{io::{Read,Write},sync::{Arc,atomic::{AtomicBool,AtomicU16}}};
 const PROVINCE:&str="00000000-0000-4000-8000-000000000001";
 const AREA:&str="00000000-0000-4000-8000-000000000002";
 fn request(source:&str)->Value{json!({"countryCode":"CN","source":source,"location":{"provinceObjectId":PROVINCE,"cityObjectId":null,"countyObjectId":null},"months":["2025-10","2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07","2026-08","2026-09"]})}
 struct Server{profile:Profile,seen:Arc<Mutex<Vec<(String,Value)>>>,code:Arc<AtomicU16>,hold:Arc<AtomicBool>,stop:Arc<AtomicBool>,thread:Option<std::thread::JoinHandle<()>>}
 impl Drop for Server{fn drop(&mut self){
  self.stop.store(true,Ordering::SeqCst);self.hold.store(false,Ordering::SeqCst);
  if let Some(t)=self.thread.take(){if let Err(error)=t.join(){
   if std::thread::panicking(){
    let text=error.downcast_ref::<String>().map(String::as_str).or_else(||error.downcast_ref::<&str>().copied()).unwrap_or("unknown server panic");
    eprintln!("Stage4E fixture failed while test was unwinding: {text}");
   }else{std::panic::resume_unwind(error);}
  }}
 }}
 fn configure_stream(stream:&std::net::TcpStream){
  stream.set_nonblocking(false).unwrap();
  stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();stream.set_write_timeout(Some(Duration::from_secs(3))).unwrap();
 }
 fn server()->Server{
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();
  let origin:&'static str=Box::leak(format!("http://{}",listener.local_addr().unwrap()).into_boxed_str());let profile=Profile{origin,..Profile::named("local").unwrap()};
  let seen=Arc::new(Mutex::new(Vec::new()));let code=Arc::new(AtomicU16::new(200));let stop=Arc::new(AtomicBool::new(false));let hold=Arc::new(AtomicBool::new(false));
  let(logs,status,stopping,waiting)=(seen.clone(),code.clone(),stop.clone(),hold.clone());
  let thread=std::thread::spawn(move||while !stopping.load(Ordering::SeqCst){
   let(mut stream,_)=match listener.accept(){Ok(v)=>v,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{std::thread::sleep(Duration::from_millis(2));continue},Err(e)=>panic!("{e}")};
   configure_stream(&stream);
   let mut header=Vec::new();let mut byte=[0];while !header.ends_with(b"\r\n\r\n"){assert!(header.len()<16384);assert_eq!(stream.read(&mut byte).unwrap(),1);header.push(byte[0]);}
   let raw=String::from_utf8(header).unwrap();let length=raw.lines().find_map(|l|l.to_ascii_lowercase().strip_prefix("content-length: ").and_then(|v|v.parse::<usize>().ok())).unwrap_or(0);
   let mut body=vec![0;length];stream.read_exact(&mut body).unwrap();let payload=if length>0{serde_json::from_slice::<Value>(&body).unwrap()}else{Value::Null};
   logs.lock().unwrap().push((raw.clone(),payload.clone()));
   while waiting.load(Ordering::SeqCst)&&!stopping.load(Ordering::SeqCst){std::thread::sleep(Duration::from_millis(2));}
   let value=if raw.starts_with("POST "){assert_eq!(payload["contractVersion"],"2.0.0");assert_eq!(payload["scope"],json!({"scopeType":"GLOBAL","ownerOemId":null}));
    let months=payload["businessMonths"].as_array().unwrap();assert!(months.iter().all(|m|m.as_str().unwrap()[..4]==months[0].as_str().unwrap()[..4]));
    json!({"countryCode":"CN","months":months.iter().map(|m|json!({"businessMonth":m,"status":"RESOLVED","priceAreaObjectId":AREA})).collect::<Vec<_>>()})
   }else{
    let path=raw.lines().next().unwrap().split_whitespace().nth(1).unwrap();let url=reqwest::Url::parse(&format!("{origin}{path}")).unwrap();let params:std::collections::HashMap<_,_>=url.query_pairs().into_owned().collect();
    assert_eq!(params["countryCode"],"CN");assert_eq!(params["scopeType"],"GLOBAL");assert_eq!(params["projection"],"business-1");assert_eq!(params["priceAreaObjectId"],AREA);assert_eq!(params.len(),5);
    json!({"projection":"business-1","countryCode":"CN","priceAreaObjectId":AREA,"sourcePriceAreaObjectId":AREA,"simulationMonth":params["simulationMonth"],"status":if params["simulationMonth"]=="2026-03"{"STOPPED"}else{"RESOLVED"},"record":{"release":{"releaseId":params["simulationMonth"],"status":"INACTIVE","businessMonth":"2025-10","businessEndMonth":"2026-10","stoppedFromMonth":null},"data":{"periods":[]}}})
   };
   let body=value.to_string();let status=status.load(Ordering::SeqCst);write!(stream,"HTTP/1.1 {status} Test\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body).unwrap();
  });
  Server{profile,seen,code,hold,stop,thread:Some(thread)}
 }
 #[test] fn stage4e_delayed_first_header_uses_blocking_accepted_stream(){
  use std::sync::mpsc::{channel,RecvTimeoutError};
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();
  let mut client=std::net::TcpStream::connect(listener.local_addr().unwrap()).unwrap();
  let(mut accepted,_)=listener.accept().unwrap();
  // The peer is connected but deliberately has sent zero header bytes.
  accepted.set_read_timeout(Some(Duration::from_millis(20))).unwrap();
  let began=std::time::Instant::now();let probe=accepted.read(&mut [0]).unwrap_err();
  eprintln!("accepted before configure: kind={:?} os={:?} elapsed={:?}",probe.kind(),probe.raw_os_error(),began.elapsed());
  let(ready_tx,ready_rx)=channel();let(result_tx,result_rx)=channel();
  let reader=std::thread::spawn(move||{
   configure_stream(&accepted);ready_tx.send(()).unwrap();
   let mut byte=[0];let value=accepted.read(&mut byte).map(|n|(n,byte[0])).map_err(|e|(e.kind(),e.raw_os_error()));
   result_tx.send(value).unwrap();
  });
  ready_rx.recv_timeout(Duration::from_secs(2)).unwrap();
  // This is an intentional test deadline with no data, not a server retry/sleep.
  let early=result_rx.recv_timeout(Duration::from_millis(100));
  let waited=matches!(&early,Err(RecvTimeoutError::Timeout));
  let outcome=if waited{client.write_all(b"G").unwrap();result_rx.recv_timeout(Duration::from_secs(2)).unwrap()}else{early.unwrap()};
  reader.join().unwrap();drop(client);
  assert!(waited,"first header read returned before the peer sent data: {outcome:?}");
  assert_eq!(outcome,Ok((1,b'G')));
 }
 #[test] fn stage4e_fixture_cleanup_reports_original_server_failure_in_normal_flow(){
  let broken=Server{profile:Profile::named("local").unwrap(),seen:Arc::new(Mutex::new(Vec::new())),code:Arc::new(AtomicU16::new(200)),hold:Arc::new(AtomicBool::new(true)),stop:Arc::new(AtomicBool::new(false)),thread:Some(std::thread::spawn(||panic!("controlled first fixture error")))};
  let hold=broken.hold.clone();let stop=broken.stop.clone();
  let error=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||drop(broken))).unwrap_err();
  let text=error.downcast_ref::<String>().map(String::as_str).or_else(||error.downcast_ref::<&str>().copied()).unwrap_or("unknown panic");
  assert_eq!(text,"controlled first fixture error");assert!(stop.load(Ordering::SeqCst));assert!(!hold.load(Ordering::SeqCst));
 }
 #[test] fn stage4e_fixture_cleanup_preserves_outer_panic_without_second_panic(){
  let broken=Server{profile:Profile::named("local").unwrap(),seen:Arc::new(Mutex::new(Vec::new())),code:Arc::new(AtomicU16::new(200)),hold:Arc::new(AtomicBool::new(true)),stop:Arc::new(AtomicBool::new(false)),thread:Some(std::thread::spawn(||panic!("controlled fixture failure during unwind")))};
  let hold=broken.hold.clone();let stop=broken.stop.clone();
  let error=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{let _server=broken;panic!("controlled outer test error")})).unwrap_err();
  let text=error.downcast_ref::<String>().map(String::as_str).or_else(||error.downcast_ref::<&str>().copied()).unwrap_or("unknown panic");
  assert_eq!(text,"controlled outer test error");assert!(stop.load(Ordering::SeqCst));assert!(!hold.load(Ordering::SeqCst));
 }
 fn access(server:&Server)->Arc<LoopbackAccess>{let state=Arc::new(LoopbackAccess::new(server.profile));*state.state.lock().unwrap()=Some(server.profile.client(&"S".repeat(43)).unwrap());state}
 #[test] fn stage4e_cross_year_queries_existing_routes_with_fixed_scope_and_keeps_each_actual_response(){
  let server=server();let state=access(&server);let result=state.fetch_load_tou(&request("PLATFORM")).unwrap();
  assert_eq!(result["months"].as_array().unwrap().len(),12);assert_eq!(result["months"][5]["response"]["status"],"STOPPED");assert_eq!(result["months"][0]["response"]["record"]["release"]["status"],"INACTIVE");
  let logs=server.seen.lock().unwrap();assert_eq!(logs.len(),14);assert!(logs.iter().all(|(raw,_)|raw.to_ascii_lowercase().contains("authorization: bearer accept-20261003-local-desktop.")));assert!(logs.iter().all(|(raw,_)|!raw.to_ascii_lowercase().contains("cookie:")));assert!(logs[0].0.starts_with("POST /api/v2/catalog/geo-grid/resolve?catalogType=tou-plans&includeNavigation=false "));assert_eq!(logs[0].1["businessMonths"],json!(["2025-10","2025-11","2025-12"]));drop(logs);
  let result=state.fetch_load_tou(&request("PERSONAL")).unwrap();assert!(result["months"].as_array().unwrap().iter().all(|m|m["response"].is_null()));assert_eq!(server.seen.lock().unwrap().len(),16);
 }
 #[test] fn stage4e_rejects_arbitrary_origin_country_or_nonconsecutive_window_before_transport(){
  let server=server();let state=access(&server);
  for (key,value) in [("countryCode","US"),("origin","https://example.com")]{let mut bad=request("PLATFORM");bad[key]=json!(value);assert!(state.fetch_load_tou(&bad).is_err());}
  let mut bad=request("PLATFORM");bad["months"][1]=json!("2025-10");assert!(state.fetch_load_tou(&bad).is_err());assert!(server.seen.lock().unwrap().is_empty());
  let no_auth=LoopbackAccess::new(Profile::named("local").unwrap());assert_eq!(no_auth.fetch_load_tou(&request("PLATFORM")).unwrap_err(),"LOOPBACK_CREDENTIAL_REQUIRED");
 }
 #[test] fn stage4e_401_revokes_whole_batch_and_logout_rejects_late_response(){
  let server=server();let state=access(&server);server.code.store(401,Ordering::SeqCst);assert_eq!(state.fetch_load_tou(&request("PLATFORM")).unwrap_err(),"LOOPBACK_HTTP_401");assert!(!state.status().unwrap().connected);
  server.code.store(200,Ordering::SeqCst);let state=access(&server);server.seen.lock().unwrap().clear();server.hold.store(true,Ordering::SeqCst);
  let owned=state.clone();let pending=std::thread::spawn(move||owned.fetch_load_tou(&request("PLATFORM")));
  for _ in 0..500{if !server.seen.lock().unwrap().is_empty(){break;}std::thread::sleep(Duration::from_millis(2));}
  assert!(!server.seen.lock().unwrap().is_empty());state.logout().unwrap();server.hold.store(false,Ordering::SeqCst);
  assert_eq!(pending.join().unwrap().unwrap_err(),"LOOPBACK_STALE_OPERATION");assert_eq!(server.seen.lock().unwrap().len(),1);
 }
}

#[cfg(all(test, windows, feature="staging-catalog-parity"))]
mod staging_live_catalog_probe {
    use super::*;
    use std::io::Read;

    #[test]
    #[ignore = "requires the staging tunnel, a pristine acceptance sample, and its test credential"]
    fn staging_saved_financial_rule_rebind_from_cold_cache() {
        let profile = Profile::compiled().unwrap();
        assert_eq!(profile.environment, "staging");
        let mut secret = String::new();
        std::io::stdin().take(128).read_to_string(&mut secret).unwrap();
        let root = std::path::PathBuf::from(std::env::var_os("YHC_PARITY_PROBE_SESSION").unwrap());
        let session = crate::acceptance::Session::open_profile(
            &root, "LOOPBACK-ACCEPTANCE.marker", b"YHC LOOPBACK staging SESSION v1\n"
        ).unwrap();
        let access = LoopbackAccess::new(profile);
        assert!(access.connect(secret).expect("staging native login").connected);
        let db = crate::working_draft::open_initialized_database(&session.database).unwrap();
        let opened = crate::project_coupling::open_project_metrics(&db, "cb367ceb-c578-4a70-afc6-5b0ff1f6586f").unwrap();
        let workspace = &opened["draft"]["content"]["couplingWorkspace"];
        let financial = &workspace["input"]["financial"];
        let release = financial["binding"]["reference"]["releaseId"].as_str().unwrap();
        assert_eq!(crate::financial_capability::read_release(&db, "CN", release).unwrap_err(), "FINANCIAL_CAPABILITY_RELEASE_NOT_INSTALLED");
        drop(db);

        let row = access.financial_capability_release_cached(&session.database, "CN", release)
            .expect("fetch the exact saved financial rule on a cold cache");
        assert_eq!(row, financial["rule"]);
        let db = crate::working_draft::open_initialized_database(&session.database).unwrap();
        assert_eq!(crate::financial_capability::verify_binding(&db, "CN", &financial["binding"]).unwrap(), row);
        assert!(crate::financial_capability::read(&db, "CN").unwrap().is_none());
        assert_eq!(crate::financial_capability::read_release(&db, "CN", release).unwrap(), row);
        println!("STAGING_EXACT_FINANCIAL_REBIND_PASS {release}");

        drop(db);
        for category in ["PV_FORMAL_DEFAULTS", "CABLE_LOSS_PROFILE"] {
            access.simulation_presets_cached(&session.database, "CN", category, "COMMERCIAL_INDUSTRIAL", true)
                .unwrap_or_else(|err| panic!("staging formal preset {category}: {err}"));
        }
        access.coupled_parameter_suite_cached(&session.database, "CN", "COMMERCIAL_INDUSTRIAL", true)
            .expect("staging coupled suite");
        let db = crate::working_draft::open_initialized_database(&session.database).unwrap();
        let project = crate::project_coupling::open_project(&db, "cb367ceb-c578-4a70-afc6-5b0ff1f6586f").unwrap();
        let calculation = &project["archive"]["calculation"];
        let actual = calculation["selection"]["actual"]["physicalRequestId"].as_str().unwrap();
        let mut request = calculation["records"][actual]["request"].clone();
        drop(db);
        let wind = request["payload"]["models"].as_array().unwrap().iter().find(|model|model["modelCode"]=="WIND").unwrap();
        let sources = &wind["input"]["sources"];
        let regions = ["provinceObjectId", "cityObjectId", "countyObjectId"].iter()
            .filter_map(|key|sources["location"][key].as_str().map(str::to_owned)).collect::<Vec<_>>();
        let product = sources["product"]["productId"].as_str().unwrap();
        let available = access.wind_parameters_read(&session.database, "CN", product, &regions, true).expect("staging wind parameters");
        assert_eq!(available,sources["parameters"]);
        let db = crate::working_draft::open_initialized_database(&session.database).unwrap();
        assert_eq!(crate::simulation_presets::verify_bound_project_releases(&db,&request), Ok("CN".into()));
        crate::formal_runtime::bind_execution_sources(&db,&mut request).expect("staging bound execution sources");
        println!("STAGING_PROJECT_EXECUTION_SOURCES_READY");
    }

    #[test]
    #[ignore = "requires the isolated staging tunnel, verified catalog files, and a scratch database"]
    fn staging_seed_desktop_catalog() {
        let profile = Profile::compiled().unwrap();
        assert_eq!(profile.environment, "staging");
        let mut secret = String::new();
        std::io::stdin().take(128).read_to_string(&mut secret).unwrap();
        let root = std::path::PathBuf::from(std::env::var_os("YHC_PARITY_PROBE_SESSION").unwrap());
        let bundle = std::path::PathBuf::from(std::env::var_os("YHC_PARITY_DATA_BUNDLE").unwrap());
        let session = crate::acceptance::Session::open_profile(
            &root, "LOOPBACK-ACCEPTANCE.marker", b"YHC LOOPBACK staging SESSION v1\n"
        ).unwrap();
        let path = &session.database;
        let access = LoopbackAccess::new(profile);
        access.configure_weather(path).unwrap();
        assert!(access.connect(secret).expect("staging native login").connected);

        let manifest = std::fs::read(bundle.join("manifest.json")).unwrap();
        let chunks = ["geo-grid.json", "tou-plans.json", "proxy-tariffs.json", "retail-tou-tariffs.json"]
            .iter().map(|name| (name.to_string(), std::fs::read(bundle.join(name)).unwrap())).collect::<Vec<_>>();
        let mut db = crate::working_draft::open_initialized_database(path).unwrap();
        assert!(catalog_package::active_identity(&db).unwrap().is_none());
        let identity = catalog_package::verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
        assert_eq!(identity.formal_revision, 18801);
        assert_eq!(identity.query_years.as_deref(), Some(&[2026,2025,2024,2023][..]));
        let active = catalog_package::active_identity(&db).unwrap().unwrap();
        assert_eq!(identity.package_id, active.package_id);
        println!("STAGING_PRICE_PACKAGE_READY {}", identity.package_id);
        drop(db);

        let mut scope = profile.scope("CN");
        scope.feature_codes = vec!["REALTIME_TARIFF".into()];
        let head: Value = serde_json::from_slice(&std::fs::read(bundle.join("spot-head.json")).unwrap()).unwrap();
        let months = head["months"].as_array().unwrap();
        let regions = months.iter().map(|row| row["regionObjectId"].as_str().unwrap())
            .collect::<std::collections::BTreeSet<_>>();
        for region in &regions {
            access.refresh_spot_library(path, &crate::spot_price::LibraryRequest {
                source: "platform".into(), country_code: "CN".into(), mode: "nodes".into(),
                scope: Some(scope.clone()), package_id: None, region_object_ids: vec![region.to_string()],
                node_id: None, year: None, month: None, expected_release_id: None,
            }).expect("staging spot navigation");
        }
        let mut db = crate::working_draft::open_initialized_database(path).unwrap();
        let input = std::fs::read_to_string(bundle.join("spot-month-records.jsonl")).unwrap();
        assert_eq!(input.lines().count(), months.len());
        for (raw, row) in input.lines().zip(months) {
            let record: Value = serde_json::from_str(raw).unwrap();
            for key in ["regionObjectId", "nodeId", "billingPeriod", "inputSha256"] {
                assert_eq!(record["data"][key], row[key]);
            }
            assert_eq!(record["release"]["releaseId"], row["releaseId"]);
            crate::spot_price::save_cached_month(&mut db, &scope, &record).expect("qualified staging spot curve");
        }
        let first = &months[0];
        let curve = crate::spot_price::read_cached_month(
            &db, &scope, first["nodeId"].as_str().unwrap(), first["billingPeriod"].as_str().unwrap(),
            Some(first["releaseId"].as_str().unwrap())
        ).unwrap().unwrap();
        assert!(curve["data"]["curve"]["prices"].as_array().is_some_and(|values| values.len() >= 672));
        println!("STAGING_SPOT_CURVES_READY months={} regions={}", months.len(), regions.len());

        crate::weather_resource::install_bundle(
            &mut db, &access.weather_cache_root().unwrap(), &bundle.join("weather"), "CN"
        ).expect("qualified staging weather bundle");
        println!("STAGING_WEATHER_BUNDLE_READY");
        let project = "cb367ceb-c578-4a70-afc6-5b0ff1f6586f";
        let opened = crate::project_coupling::open_project_metrics(&db, project).unwrap();
        assert_eq!(opened["draft"]["revision"], 108);
        let mut receipts = crate::project_calculation_receipts::ProjectCalculationReceipts::default();
        let token = receipts.begin_open("staging-proof");
        let prepared = crate::project_calculation_receipts::ProjectCalculationReceipts::prepare_opened(&token, opened.clone()).unwrap();
        let view = receipts.publish_opened("staging-proof", &token, prepared).unwrap();
        assert_eq!(view["saved"]["matchesInput"], true);
        assert!(view["saved"]["result"].is_object());
        for page in ["ANALYSIS", "FINANCE"] {
            assert!(crate::project_coupling::read_saved_partition(&db, &opened, page).unwrap().is_object());
        }
        println!("STAGING_PROJECT_SAVED_ONLY_READY revision=108");
        drop(db);

        access.initialize_products(path, "CN").expect("staging product bundle");
        for model in ["PV", "STORAGE", "WIND", "CHARGING", "DIESEL"] {
            assert!(access.simulation_preview_defaults_cached(path, "CN", model, true).unwrap().is_object());
        }
        println!("STAGING_PRODUCTS_AND_DEFAULTS_READY");
    }

    #[test]
    #[ignore = "requires the isolated staging tunnel, a scratch database, and a credential via stdin"]
    fn staging_native_actual_catalog_probe() {
        let profile = Profile::compiled().unwrap();
        assert_eq!(profile.environment, "staging");
        let mut input = String::new();
        std::io::stdin().take(1024).read_to_string(&mut input).unwrap();
        let input: Value = serde_json::from_str(&input).unwrap();
        let secret = input["secret"].as_str().unwrap().to_owned();
        let root = std::path::PathBuf::from(std::env::var_os("YHC_PARITY_PROBE_SESSION").unwrap());
        crate::acceptance::validate_session_path(&root).unwrap();
        let session = crate::acceptance::Session::open_profile(
            &root, "LOOPBACK-ACCEPTANCE.marker", b"YHC LOOPBACK staging SESSION v1\n"
        ).unwrap();
        let path = &session.database;
        let access = LoopbackAccess::new(profile);
        access.configure_weather(path).unwrap();
        let status = access.connect(secret).expect("staging native login");
        assert!(status.connected && !status.credential_saved);
        println!("NATIVE_LOGIN_STAGING_PASS");

        let mut scope = profile.scope("CN");
        scope.feature_codes = vec!["REALTIME_TARIFF".into()];
        let spot = access.spot_library(path, &crate::spot_price::LibraryRequest {
            source: "platform".into(), country_code: "CN".into(), mode: "nodes".into(),
            scope: Some(scope), package_id: None, region_object_ids: vec![input["spotRegion"].as_str().unwrap().into()],
            node_id: None, year: None, month: None, expected_release_id: None,
        }).expect("native realtime node navigation");
        let nodes = spot.as_array().expect("realtime nodes array");
        assert!(!nodes.is_empty());
        println!("NATIVE_REALTIME_PASS nodes={}", nodes.len());

        let weather = access.weather_distribution(path, "CN", "2026-09", true).expect("native weather distribution");
        let count = weather["resources"].as_array().unwrap().len();
        assert!(count >= 3635);
        let curve = access.weather_month(path, "CN", input["weatherRegion"].as_str().unwrap(), 2024,
            input["weatherVersion"].as_str().unwrap(), 1, "ghi_w_m2").expect("native monthly weather curve");
        assert_eq!(curve["values"].as_array().unwrap().len(), 744);
        println!("NATIVE_WEATHER_PASS records={count} hours=744");

        access.initialize_products(path, "CN").expect("native public product synchronization");
        let db = crate::working_draft::open_initialized_database(path).unwrap();
        let products = crate::product_catalog::list(&db, "PLATFORM", "LOCAL", None, "", 1, 0).unwrap();
        assert_eq!(products["total"], 688);
        println!("NATIVE_PRODUCTS_PASS count=688");
        drop(db);
        for model in ["PV", "STORAGE", "WIND", "CHARGING", "DIESEL"] {
            let defaults = access.simulation_preview_defaults_cached(path, "CN", model, true)
                .unwrap_or_else(|err| panic!("native model defaults {model}: {err}"));
            assert!(defaults.is_object(), "missing model defaults {model}");
            println!("NATIVE_MODEL_DEFAULTS_PASS {model}");
        }
    }
}

#[cfg(test)]
mod knowledge_transfer_tests {
 use super::*;
 use std::io::{Read,Write};

 /// Answers one request after another and returns what was asked.
 fn server(replies:Vec<Vec<u8>>)->(String,std::thread::JoinHandle<Vec<String>>) {
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
  let origin=format!("http://{}",listener.local_addr().unwrap());
  (origin,std::thread::spawn(move||replies.into_iter().map(|reply|{
   let (mut stream,_)=listener.accept().unwrap();
   let mut request=[0;4096];let length=stream.read(&mut request).unwrap();
   stream.write_all(&reply).unwrap();
   String::from_utf8_lossy(&request[..length]).to_ascii_lowercase()
  }).collect()))
 }
 fn reply(status:&str,headers:&str,body:&[u8])->Vec<u8> {
  let mut bytes=format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n",body.len()).into_bytes();
  bytes.extend_from_slice(body);bytes
 }

 #[test]
 fn the_library_travels_compressed_and_only_after_a_change() {
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("projects.sqlite3");
  let library=|revision:u64|json!({"schemaVersion":1,"revision":revision,"categories":[],"cards":[],"retrieval":[]});
  let packed=|value:&Value|{let mut writer=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());
   writer.write_all(&serde_json::to_vec(value).unwrap()).unwrap();writer.finish().unwrap()};
  let (origin,seen)=server(vec![
   reply("200 OK","ETag: \"one\"\r\nContent-Encoding: gzip\r\n",&packed(&library(1))),
   reply("304 Not Modified","ETag: \"one\"\r\n",b""),
   reply("200 OK","ETag: \"two\"\r\n",&serde_json::to_vec(&library(2)).unwrap()),
   reply("401 Unauthorized","",b"{}"),
  ]);
  let client=reqwest::Client::builder().no_proxy().build().unwrap();
  let read=||tauri::async_runtime::block_on(knowledge_json(client.get(format!("{origin}/")),&path,"here"));
  for (revision,tag) in [(1,"\"one\""),(1,"\"one\""),(2,"\"two\"")] {
   let (snapshot,received)=read().unwrap();
   assert_eq!((snapshot.clone(),received.as_deref()),(library(revision),Some(tag)));
   crate::platform_knowledge::save_tagged(&path,"here",&snapshot,received.as_deref()).unwrap();
  }
  // What this reader may no longer see is not answered from the copy.
  assert_eq!(read().unwrap_err(),"LOOPBACK_HTTP_401");
  let seen=seen.join().unwrap();
  assert!(seen.iter().all(|request|request.contains("accept-encoding: gzip")));
  assert!(!seen[0].contains("if-none-match"));
  assert!(seen[1].contains("if-none-match: \"one\"")&&seen[2].contains("if-none-match: \"one\"")&&seen[3].contains("if-none-match: \"two\""));
  // A copy that was saved without a tag, or removed, is read in full again.
  crate::platform_knowledge::save(&path,"here",&library(3)).unwrap();
  assert!(crate::platform_knowledge::read_tagged(&path,"here").is_none());
 }
}
