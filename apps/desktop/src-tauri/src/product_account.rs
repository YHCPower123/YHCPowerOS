use rusqlite::{Connection,OptionalExtension};
use std::sync::Mutex;
use serde_json::{Value,json};
use std::sync::{atomic::{AtomicU64,Ordering},OnceLock};
use std::time::Instant;

static READ_TRACE_CLOCK:OnceLock<Instant>=OnceLock::new();
static READ_TRACE_SEQUENCE:AtomicU64=AtomicU64::new(1);
struct ReadPhase {stage:&'static str,start_ms:f64,duration_ms:f64}
/// Opt-in diagnostics only. No closure value, error, owner or URL is retained.
pub(crate) struct ReadTrace {
 scope:&'static str,id:u64,started:Option<Instant>,started_ms:f64,
 ended:Option<Instant>,success:bool,phases:Vec<ReadPhase>,emit:bool,
}
impl ReadTrace {
 pub(crate) fn new(scope:&'static str)->Self {
  Self::configured(scope,std::env::var_os("YHC_COUPLED_TRACE").is_some_and(|v|v=="1"),true)
 }
 fn configured(scope:&'static str,enabled:bool,emit:bool)->Self {
  let started=enabled.then(||{READ_TRACE_CLOCK.get_or_init(Instant::now);Instant::now()});
  let started_ms=started.map_or(0.,|s|s.duration_since(*READ_TRACE_CLOCK.get().unwrap()).as_secs_f64()*1000.);
  Self{scope,id:if enabled{READ_TRACE_SEQUENCE.fetch_add(1,Ordering::Relaxed)}else{0},started,started_ms,
       ended:None,success:false,phases:Vec::new(),emit}
 }
 pub(crate) fn step<T>(&mut self,stage:&'static str,action:impl FnOnce()->T)->T {
  if self.started.is_none(){return action();}
  let start=Instant::now();let value=action();let duration_ms=start.elapsed().as_secs_f64()*1000.;
  self.phases.push(ReadPhase{stage,start_ms:start.duration_since(*READ_TRACE_CLOCK.get().unwrap()).as_secs_f64()*1000.,duration_ms});
  value
 }
 pub(crate) fn finish(&mut self,success:bool){if self.started.is_some(){self.success=success;self.ended=Some(Instant::now());}}
 fn record(&self)->Option<Value>{
  let start=self.started?;
  Some(json!({"kind":"COUPLED_READ_TIMING_V1","id":self.id,"thread":format!("{:?}",std::thread::current().id()),
   "scope":self.scope,"startedMs":self.started_ms,"totalMs":self.ended.unwrap_or_else(Instant::now).duration_since(start).as_secs_f64()*1000.,
   "success":self.success,"phases":self.phases.iter().map(|p|json!({"stage":p.stage,"startMs":p.start_ms,"durationMs":p.duration_ms})).collect::<Vec<_>>()}))
 }
}
impl Drop for ReadTrace {
 fn drop(&mut self){if self.emit{if let Some(record)=self.record(){use std::io::Write;let _=writeln!(std::io::stderr().lock(),"COUPLED_READ_TIMING:{record}");}}}
}

fn user_valid(user:&Value)->Result<(),String>{let o=user.as_object().ok_or("ACCOUNT_RESPONSE_INVALID")?;if o.keys().any(|k|!["userId","loginName","displayName","expiresAt"].contains(&k.as_str()))||user["userId"].as_str().is_none_or(|s|uuid::Uuid::parse_str(s).is_err())||user["loginName"].as_str().is_none_or(|s|s.len()<3||s.len()>80||!s.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'_'||b==b'.'||b==b'-'))||user["displayName"].as_str().is_none_or(|s|s.is_empty()||s.chars().count()>120){return Err("ACCOUNT_RESPONSE_INVALID".into());}Ok(())}
pub fn remember_user(db:&Connection,user:&Value)->Result<(),String>{user_valid(user)?;db.execute("INSERT INTO product_account_local VALUES(1,?1) ON CONFLICT(singleton) DO UPDATE SET user_json=excluded.user_json",[user.to_string()]).map_err(|_|"ACCOUNT_LOCAL_SAVE_FAILED")?;Ok(())}
pub fn cached_user(db:&Connection)->Result<Option<Value>,String>{let raw:Option<String>=db.query_row("SELECT user_json FROM product_account_local WHERE singleton=1",[],|r|r.get(0)).optional().map_err(|_|"ACCOUNT_LOCAL_READ_FAILED")?;raw.map(|s|{let user=serde_json::from_str::<Value>(&s).map_err(|_|"ACCOUNT_LOCAL_READ_FAILED")?;user_valid(&user)?;Ok(user)}).transpose()}
pub fn clear_user(db:&Connection)->Result<(),String>{db.execute("DELETE FROM product_account_local WHERE singleton=1",[]).map_err(|_|"ACCOUNT_LOCAL_SAVE_FAILED")?;Ok(())}
struct Session {user:Value,client:reqwest::Client,expires_at:Option<u64>, consumption_token:reqwest::header::HeaderValue}
struct State {epoch:u64,session:Option<Session>}
const WECHAT_REMEMBER_SECONDS:u64=7*24*60*60;
const WECHAT_SHORT_SECONDS:u64=8*60*60;

fn wechat_session_expiry(expires: u64, now: u64, maximum: u64, clock_skew: u64) -> Option<u64> {
 let remaining = expires.checked_sub(now)?;
 if remaining == 0 || remaining > maximum.saturating_add(clock_skew) {
  return None;
 }
 // A small clock difference may explain the response, but cannot extend the local session.
 Some(expires.min(now.saturating_add(maximum)))
}
const WECHAT_VAULT_KEY:&str="YHCPowerOS:Desktop:WeChat:v1:local:127.0.0.1:18205";
#[derive(serde::Serialize,serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RememberedWechat {token:String,user_id:String,expires_at:u64,
 // Older records were written only for seven-day remembered sessions.
 // Omit false so those records remain readable by the previous desktop.
 #[serde(default,skip_serializing_if="is_false")]short_session:bool}
fn is_false(value:&bool)->bool{!*value}
impl RememberedWechat {
 fn valid_at(&self,now:u64)->bool {
  self.expires_at>now&&self.expires_at-now<=if self.short_session{WECHAT_SHORT_SECONDS}else{WECHAT_REMEMBER_SECONDS}&&token_valid(&self.token)
    &&uuid::Uuid::parse_str(&self.user_id).is_ok()
 }
}
// The QR challenge is single-use. After confirmation only revalidate its own
// session; never send the confirmation or its bearer back to the webview.
const WECHAT_CONFIRM_SECONDS:u64=180;
struct ConfirmedWechat {
 id:String,
 epoch:u64,
 reply:Value,
 remember:bool,
 since:Instant,
}
impl ConfirmedWechat {
 fn usable(&self,id:&str,epoch:u64)->bool {
  self.id==id && self.epoch==epoch && self.since.elapsed()<std::time::Duration::from_secs(WECHAT_CONFIRM_SECONDS)
 }
 fn expiry(&self,now:u64,skew:u64,server_date:Option<u64>)->Result<u64,String>{
  let maximum=if self.remember {WECHAT_REMEMBER_SECONDS}else{WECHAT_SHORT_SECONDS};
  // The poll contract is integer Unix seconds. Never guess units or rescale a malformed value.
  let expires=self.reply["expiresAtEpochSeconds"].as_u64()
   .filter(|v| (1..=253_402_300_799).contains(v)).ok_or("ACCOUNT_RESPONSE_INVALID")?;
  if let Some(valid)=wechat_session_expiry(expires,now,maximum,skew){return Ok(valid);}
  // The HTTPS session response date is diagnostic only. It never grants or extends a login.
  let Some(at)=server_date else{return Err("ACCOUNT_LOGIN_TIME_UNVERIFIED".into());};
  if expires<=at{return Err("ACCOUNT_SESSION_REQUIRED".into());}
  let remaining=expires-at;
  if remaining>maximum.saturating_add(skew){return Err("ACCOUNT_LOGIN_LIFETIME".into());}
  // A newly confirmed session can only have aged within the original continuation window.
  if remaining.saturating_add(WECHAT_CONFIRM_SECONDS).saturating_add(skew)<maximum || now.abs_diff(at)<=skew {
   return Err("ACCOUNT_LOGIN_TIME_UNVERIFIED".into());
  }
  Err("ACCOUNT_LOGIN_CLOCK".into())
 }
}
fn session_response_date(headers:&reqwest::header::HeaderMap)->Option<u64>{
 use reqwest::header::{AGE,DATE};
 use time::{OffsetDateTime,format_description::well_known::Rfc2822};
 if headers.get_all(AGE).iter().any(|v|v.as_bytes()!=b"0"){return None;}
 let mut dates=headers.get_all(DATE).iter();
 let raw=dates.next()?.to_str().ok()?;
 if dates.next().is_some() || raw.len()!=29 || !raw.ends_with(" GMT"){return None;}
 OffsetDateTime::parse(raw,&Rfc2822).ok()?.unix_timestamp().try_into().ok()
}
fn retry_confirmed(code:&str)->bool {
 matches!(code,"ACCOUNT_LOGIN_NETWORK"|"ACCOUNT_LOGIN_CLOCK"|"ACCOUNT_LOGIN_TIME_UNVERIFIED"|"ACCOUNT_LOGIN_DATABASE"|"ACCOUNT_LOGIN_STORAGE")
}
fn verify_confirmed_user<T>(mut read:impl FnMut()->Result<T,String>,mut wait:impl FnMut())->Result<T,String>{
 for attempt in 0..=2 {
  match read() {
   Err(e) if e=="ACCOUNT_NETWORK_FAILED" => if attempt<2 {wait()}else{return Err("ACCOUNT_LOGIN_NETWORK".into())},
   other=>return other,
  }
 }
 unreachable!()
}
pub struct AccountAccess {pending_wechat:Mutex<Option<ConfirmedWechat>>,wechat_demo:Mutex<Option<(String,String,u64,bool)>>,state:Mutex<State>,sync_gate:Mutex<()>,profile_gate:Mutex<()>,wechat_vault:std::sync::Arc<dyn crate::loopback_credential_store::CredentialVault>,#[cfg(test)]test_origin:Option<String>}
impl AccountAccess {
 pub fn new()->Self{Self{pending_wechat:Mutex::new(None),wechat_demo:Mutex::new(None),state:Mutex::new(State{epoch:0,session:None}),sync_gate:Mutex::new(()),profile_gate:Mutex::new(()),wechat_vault:crate::loopback_credential_store::platform_vault(),#[cfg(test)]test_origin:None}}
 fn live_state(&self)->Result<std::sync::MutexGuard<'_,State>,String>{
  let mut state=self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
  if state.session.as_ref().and_then(|s|s.expires_at).is_some_and(|expiry|crate::weather_authorization::now().map_or(true,|now|now>=expiry)){
   let _=self.wechat_vault.delete(wechat_vault_key()?);
   state.session=None;state.epoch+=1;
  }
  Ok(state)
 }
 fn restore_wechat(&self,path:&std::path::Path)->Result<Value,String>{
  let db=crate::working_draft::open_initialized_database(path)?;
  let ticket={
   let state=self.live_state()?;
   if state.session.is_some(){return Ok(json!({"epoch":state.epoch,"user":state.session.as_ref().map(|s|&s.user),"connected":true}));}
   state.epoch
  };
  let Some(raw)=self.wechat_vault.read(wechat_vault_key()?)? else{return self.status(&db);};
  let now=crate::weather_authorization::now()?;
  let saved=serde_json::from_slice::<RememberedWechat>(&raw).ok().filter(|s|s.valid_at(now));
  let Some(saved)=saved else{return self.discard_saved_wechat(&db,ticket);};
  let result=self.request(&client(Some(&saved.token))?,reqwest::Method::GET,"/api/v2/account/session",None,&[]);
  let user=match result{
   Ok(user) if user["userId"]==saved.user_id&&is_local_wechat_fixture(&user)=>user,
   Ok(_)=>return self.discard_saved_wechat(&db,ticket),
   Err(code) if code=="ACCOUNT_SESSION_REQUIRED"=>return self.discard_saved_wechat(&db,ticket),
   Err(code)=>return Err(code),
  };
  self.accept_session(&db,&json!({"user":user,"token":saved.token}),ticket,Some(saved.expires_at),None)
 }
 fn discard_saved_wechat(&self,db:&Connection,ticket:u64)->Result<Value,String>{
  {let state=self.live_state()?;if state.epoch!=ticket{return Err("ACCOUNT_STALE_OPERATION".into());}self.wechat_vault.delete(wechat_vault_key()?)?;}
  self.status(db)
 }
 fn remembered_wechat(&self)->Result<Option<RememberedWechat>,String>{
  let now=crate::weather_authorization::now()?;
  Ok(self.wechat_vault.read(wechat_vault_key()?)?.and_then(|bytes|serde_json::from_slice::<RememberedWechat>(&bytes).ok()).filter(|value|value.valid_at(now)))
 }
 fn resume_wechat(&self,path:&std::path::Path)->Result<Value,String>{
  let db=crate::working_draft::open_initialized_database(path)?;
  let ticket=self.epoch()?;
  let saved=self.remembered_wechat()?.ok_or("ACCOUNT_SESSION_REQUIRED")?;
  if saved.short_session{
   let restored=self.restore_wechat(path)?;
   return if restored["connected"]==true{Ok(restored)}else{Err("ACCOUNT_SESSION_REQUIRED".into())};
  }
  let profile=crate::loopback_access::Profile::compiled()?;
  let auth=profile.product_client(&saved.token)?;
  let endpoint=format!("{}/resume",profile.wechat_endpoint_base());
  let reply=match self.request(&auth,reqwest::Method::POST,&endpoint,None,&[]){
   Ok(reply)=>reply,
   Err(code) if code=="ACCOUNT_SESSION_REQUIRED"=>{self.discard_saved_wechat(&db,ticket)?;return Err(code);},
   Err(code)=>return Err(code),
  };
  let now=crate::weather_authorization::now()?;
  let expiry=reply["expiresAtEpochSeconds"].as_u64().and_then(|v|wechat_session_expiry(v,now,WECHAT_REMEMBER_SECONDS,profile.wechat_clock_skew_seconds())).ok_or("ACCOUNT_RESPONSE_INVALID")?;
  if reply["user"]["userId"]!=saved.user_id||!is_local_wechat_fixture(&reply["user"]){return Err("ACCOUNT_RESPONSE_INVALID".into());}
  let result=self.accept_session(&db,&reply,ticket,Some(expiry),Some(true));
  if result.is_err(){if let Ok(auth)=client_for_reply(&reply){let _=self.request(&auth,reqwest::Method::POST,"/api/v2/account/logout",None,&[]);}}
  result
 }
 pub(crate) fn epoch(&self)->Result<u64,String>{Ok(self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?.epoch)}
 /// Whether the benefit behind an OEM package is active. Asked without an account.
 #[cfg(windows)]
 pub(crate) fn oem_package_status(&self,organization:uuid::Uuid)->Result<Value,String>{
  self.request(&client(None)?,reqwest::Method::GET,&format!("/api/v2/account/oem/{organization}/status"),None,&[])
 }
 #[cfg(test)]fn test_at(origin:&str)->Self{let mut access=Self::new();access.test_origin=Some(origin.to_owned());access}
 pub(crate) fn request(&self,client:&reqwest::Client,method:reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->Result<Value,String>{
  self.request_dated(client,method,path,body,query).map(|(value,_)|value)
 }
 fn request_dated(&self,client:&reqwest::Client,method:reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->Result<(Value,Option<u64>),String>{
  #[cfg(test)]if let Some(origin)=&self.test_origin{return request_at_origin(origin,client,method,path,body,query);}
  request_at_origin(crate::loopback_access::Profile::compiled()?.origin,client,method,path,body,query)
 }
 fn revoke_unfinished(&self,login:&ConfirmedWechat){
  if let Ok(auth)=client_for_reply(&login.reply) {
   let _=self.request(&auth,reqwest::Method::POST,"/api/v2/account/logout",None,&[]);
  }
 }
 fn finish_confirmed(&self,path:&std::path::Path,login:&ConfirmedWechat,profile:crate::loopback_access::Profile)->Result<Value,String>{
  let authenticated=client_for_reply(&login.reply)?;
  let (verified,server_date)=verify_confirmed_user(
   || self.request_dated(&authenticated,reqwest::Method::GET,"/api/v2/account/session",None,&[]),
   || std::thread::sleep(std::time::Duration::from_millis(450))
  )?;
  if verified["userId"]!=login.reply["user"]["userId"]||!is_local_wechat_fixture(&verified){return Err("ACCOUNT_RESPONSE_INVALID".into());}
  let now=crate::weather_authorization::now().map_err(|_|"ACCOUNT_LOGIN_CLOCK")?;
  let expiry=login.expiry(now,profile.wechat_clock_skew_seconds(),server_date)?;
  let db=crate::working_draft::open_initialized_database(path).map_err(|_|"ACCOUNT_LOGIN_DATABASE".to_owned())?;
  if !login.usable(&login.id,self.epoch()?){return Err("ACCOUNT_STALE_OPERATION".into());}
  let state=self.accept_session(&db,&json!({"user":verified,"token":login.reply["token"]}),login.epoch,Some(expiry),Some(login.remember))
   .map_err(|code|if code=="CREDENTIAL_WRITE_FAILED"{"ACCOUNT_LOGIN_STORAGE".to_owned()}else{code})?;
  Ok(json!({"state":"confirmed","account":state}))
 }
 fn finish_or_keep(&self,path:&std::path::Path,pending:&mut Option<ConfirmedWechat>,profile:crate::loopback_access::Profile)->Result<Value,String>{
  let login=pending.as_ref().ok_or("ACCOUNT_STALE_OPERATION")?;
  let result=self.finish_confirmed(path,login,profile);
  if result.as_ref().is_err_and(|code|retry_confirmed(code)){return result;}
  if result.is_err(){self.revoke_unfinished(login);}
  *pending=None;
  result
 }
 fn local_wechat_demo(&self,path:&std::path::Path,action:&str,body:Value)->Result<Value,String>{
  let profile=crate::loopback_access::Profile::compiled()?;
  if profile.product_credential().is_none() {return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
  let base=profile.wechat_endpoint_base();
  let endpoint=|suffix:&str| format!("{base}/{suffix}");
  match action {
   "remembered"=>{
    let Some(saved)=self.remembered_wechat()? else{return Ok(Value::Null);};
    let user=self.request(&client(Some(&saved.token))?,reqwest::Method::GET,"/api/v2/account/session",None,&[]);
    match user {
     Ok(user) if user["userId"]==saved.user_id&&is_local_wechat_fixture(&user)&&user_valid(&user).is_ok()=>
      Ok(json!({"displayName":user["displayName"],"canRenew":!saved.short_session})),
     Ok(_)=>Ok(Value::Null),
     Err(code) if code=="ACCOUNT_SESSION_REQUIRED"=>Ok(Value::Null),
     Err(_)=>Ok(json!({"displayName":null,"canRenew":!saved.short_session})),
    }
   },
   "remembered-follow"=>{
    if !profile.is_product_https()&&profile.environment!="staging"{return Ok(Value::Null);}
    let Some(saved)=self.remembered_wechat()? else{return Ok(Value::Null);};
    let auth=profile.product_client(&saved.token)?;
    let reply=self.request(&auth,reqwest::Method::GET,&endpoint("remembered"),None,&[])?;
    if reply["userId"]!=saved.user_id{return Err("ACCOUNT_RESPONSE_INVALID".into());}
    let qr=reply["followQrImage"].as_str().filter(|image|image.len()<=262_144
     &&image.strip_prefix("data:image/svg+xml;base64,").is_some_and(|data|!data.is_empty()
      &&data.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'+'|b'/'|b'='))));
    Ok(json!({"followStatus":reply["followStatus"],"followQrImage":qr}))
   },
   "resume"=>self.resume_wechat(path),
   "restore"=>self.restore_wechat(path),
   "start"=>{
    let mut pending=self.pending_wechat.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
    if let Some(old)=pending.take(){self.revoke_unfinished(&old);}
    let ticket=self.epoch()?;
    let mut reply=self.request(&client(None)?,reqwest::Method::POST,&endpoint("start"),Some(&start_body()),&[])?;
    let id=reply["challengeId"].as_str().filter(|s|s.len()==32&&s.bytes().all(|b|b.is_ascii_hexdigit())).ok_or("ACCOUNT_RESPONSE_INVALID")?.to_owned();
    let proof=reply["proof"].as_str().filter(|s|s.len()==43&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')).ok_or("ACCOUNT_RESPONSE_INVALID")?.to_owned();
    let mini=reply["mode"]=="mini-program";
    let official=mini||reply["mode"]=="official-account";
    if mini {
     let image=reply["qrImage"].as_str().unwrap_or("");
     let valid=image.strip_prefix("data:image/png;base64,").or_else(||image.strip_prefix("data:image/jpeg;base64,"))
      .is_some_and(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'+'|b'/'|b'=')));
     if !(profile.is_product_https()||profile.environment=="staging")||!valid||image.len()>262_144{return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
    }
    if (profile.is_product_https() && !official) || (official && !profile.is_product_https() && profile.environment!="staging"){return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
    let expected=if mini{String::from("pages/workspace/index")}else if official{format!("/auth/wechat/scan/{id}")}else{format!("/api/v2/account/wechat-demo/mobile/{id}")};
    if reply["scanPath"]!=expected||self.epoch()?!=ticket{return Err("ACCOUNT_STALE_OPERATION".into());}
    *self.wechat_demo.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?=Some((id,proof,ticket,official));
    reply.as_object_mut().ok_or("ACCOUNT_RESPONSE_INVALID")?.remove("proof");
    Ok(reply)
   }
   "open"|"poll"|"cancel"=>{
    let mut pending=self.pending_wechat.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
    if let Some(login)=pending.as_ref(){
     let id=body["challengeId"].as_str().ok_or("ACCOUNT_STALE_OPERATION")?;
     if login.id!=id{return Err("ACCOUNT_STALE_OPERATION".into());}
     if action=="cancel"||!login.usable(id,self.epoch()?){
      self.revoke_unfinished(login);*pending=None;
      return Ok(json!({"state":"expired"}));
     }
     if action!="poll"{return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
     return self.finish_or_keep(path,&mut pending,profile);
    }
    let current=self.wechat_demo.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?.clone().ok_or("ACCOUNT_STALE_OPERATION")?;
    if body["challengeId"]!=current.0||self.epoch()?!=current.2{return Err("ACCOUNT_STALE_OPERATION".into());}
    if action=="open" {
     if current.3{return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
     #[cfg(windows)]
     std::process::Command::new("explorer.exe").arg(format!("{}{base}/mobile/{}",profile.origin,current.0)).spawn().map_err(|_|"ACCOUNT_NETWORK_FAILED")?;
     #[cfg(not(windows))]
     return Err("ACCOUNT_ENDPOINT_REFUSED".into());
     #[cfg(windows)]
     return Ok(json!({}));
    }
    let remember=body["remember"].as_bool().unwrap_or(false);
    let reply=self.request(&client(None)?,reqwest::Method::POST,&endpoint(action),Some(&json!({"challengeId":current.0,"proof":current.1,"remember":remember})),&[])?;
    if action=="cancel"||reply["state"]=="confirmed" {
      let mut slot=self.wechat_demo.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
      if slot.as_ref()!=Some(&current){return Err("ACCOUNT_STALE_OPERATION".into());}
      *slot=None;
    }
    if action=="poll"&&reply["state"]=="confirmed" {
      *pending=Some(ConfirmedWechat{id:current.0,epoch:current.2,reply,remember,since:Instant::now()});
      return self.finish_or_keep(path,&mut pending,profile);
    }
    Ok(reply)
   }
   "overview"|"order"|"mock-callback" if !profile.is_product_https()=>{
    let (epoch,owner,authenticated)=self.lease()?;
    let result=if action=="overview"{self.request(&authenticated,reqwest::Method::GET,&endpoint(action),None,&[])}
      else {self.request(&authenticated,reqwest::Method::POST,&endpoint(action),Some(&body),&[])};
    self.with_lease(epoch,&owner,||result)
   }
   _=>Err("ACCOUNT_ENDPOINT_REFUSED".into()),
  }
 }
 fn accept_login(&self,db:&Connection,reply:&Value,ticket:u64)->Result<Value,String>{self.accept_session(db,reply,ticket,None,None)}
 fn accept_session(&self,db:&Connection,reply:&Value,ticket:u64,expires_at:Option<u64>,remember:Option<bool>)->Result<Value,String>{
  let user=&reply["user"];user_valid(user)?;
  let token=reply["token"].as_str().filter(|s|token_valid(s)).ok_or("ACCOUNT_RESPONSE_INVALID")?;
  let client=client(Some(token))?;
  let mut consumption_token = reqwest::header::HeaderValue::from_str(token).map_err(|_|"ACCOUNT_RESPONSE_INVALID")?;
  consumption_token.set_sensitive(true);
  let mut state=self.live_state()?;
  if state.epoch!=ticket{return Err("ACCOUNT_STALE_OPERATION".into());}
  if !is_local_wechat_fixture(user){remember_user(db,user)?;}
  if remember.is_some(){
   // The checkbox chooses the server's seven-day lifetime. A normal short
   // session also survives an app restart, only until its original deadline.
   let saved=RememberedWechat{token:token.into(),user_id:user["userId"].as_str().ok_or("ACCOUNT_RESPONSE_INVALID")?.into(),expires_at:expires_at.ok_or("ACCOUNT_RESPONSE_INVALID")?,short_session:remember==Some(false)};
   let bytes=serde_json::to_vec(&saved).map_err(|_|"ACCOUNT_STATE_FAILED")?;
   self.wechat_vault.write(wechat_vault_key()?,&bytes)?;
  }
  state.epoch+=1;state.session=Some(Session{user:user.clone(),client,expires_at,consumption_token});Ok(json!({"epoch":state.epoch,"user":user,"connected":true}))
 }
 pub fn status(&self,db:&Connection)->Result<Value,String>{let state=self.live_state()?;let user=state.session.as_ref().map(|s|s.user.clone()).or(cached_user(db)?);Ok(json!({"epoch":state.epoch,"user":user,"connected":state.session.is_some()}))}
 fn profile(&self,db:&Connection,expected_epoch:u64,display_name:Option<&str>)->Result<Value,String>{
  let _profile=self.profile_gate.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
  let (epoch,owner,client)=self.lease()?;
  if epoch!=expected_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let body=display_name.map(|name|json!({"displayName":name}));
  let method=if body.is_some(){reqwest::Method::PATCH}else{reqwest::Method::GET};
  let response=self.request(&client,method,"/api/v2/account/session",body.as_ref(),&[]);
  let mut state=self.live_state()?;
  if state.epoch!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let user=match response {
   Err(code) if code=="ACCOUNT_SESSION_REQUIRED"=>{
    if let Ok(key)=wechat_vault_key(){let _=self.wechat_vault.delete(key);}
    state.epoch+=1;
    state.session=None;
    return Err(code);
   }
   other=>other?,
  };
  user_valid(&user)?;
  if user["userId"]!=owner{return Err("ACCOUNT_RESPONSE_INVALID".into());}
  if !is_local_wechat_fixture(&user){remember_user(db,&user)?;}
  state.session.as_mut().ok_or("ACCOUNT_SESSION_REQUIRED")?.user=user.clone();
  Ok(json!({"epoch":state.epoch,"user":user,"connected":true}))
 }
 #[cfg(windows)]
 fn open_alipay_checkout(&self, expected_epoch: u64, order_id: uuid::Uuid) -> Result<(), String> {
  let profile = crate::loopback_access::Profile::compiled()?;
  if !profile.is_product_https() { return Err("ACCOUNT_ENDPOINT_REFUSED".into()); }
  let (epoch, owner, client) = self.lease()?;
  if epoch != expected_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
  let result = self.request(
   &client, reqwest::Method::POST,
   &format!("/api/v2/account/payment/orders/{order_id}/open"), None, &[],
  )?;
  let url = alipay_checkout_url(&result, profile.environment, order_id)?;
  self.with_lease(epoch, &owner, || {
   std::process::Command::new("explorer.exe")
    .arg(url.as_str())
    .spawn()
    .map(|_| ())
    .map_err(|_| "PAYMENT_BROWSER_OPEN_FAILED".into())
  })
 }

 fn payment(
  &self, expected_epoch:u64, sku:Option<&str>, order_id:Option<uuid::Uuid>,
  channel:Option<&str>, replace_order_id:Option<uuid::Uuid>, balance:Option<&Value>, promotion_link:bool, withdrawal:Option<&Value>,
 )->Result<Value,String>{
  let (epoch,owner,client)=self.lease()?;
  if epoch!=expected_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let base="/api/v2/account/payment";
  let result=match (sku,order_id,channel,replace_order_id,balance,promotion_link,withdrawal) {
   (None,None,None,None,None,false,Some(body))=>self.request(&client,reqwest::Method::POST,&format!("{base}/withdrawals"),Some(body),&[]),
   (None,None,None,None,None,true,None)=>self.request(&client,reqwest::Method::POST,&format!("{base}/promotion-link"),None,&[]),
   (None,None,None,None,None,false,None)=>self.request(&client,reqwest::Method::GET,base,None,&[]),
   (Some(sku),None,channel,replace,balance,false,None)
    if sku.len()<=48 && !sku.is_empty() && sku.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-'||c==b'_')
    && channel.is_none_or(|name|matches!(name,"WECHAT"|"ALIPAY"|"BALANCE")) && (replace.is_none()||channel.is_some())
    && (balance.is_some() == (channel == Some("BALANCE")))=>{
     let mut body=json!({"sku":sku});
     if let Some(channel)=channel{body["channel"]=json!(channel);}
     if let Some(replace)=replace{body["replaceOrderId"]=json!(replace);}
     if let Some(quote)=balance{body["balance"]=quote.clone();}
     self.request(&client,reqwest::Method::POST,&format!("{base}/orders"),Some(&body),&[])
    },
   (None,Some(id),None,None,None,false,None)=>self.request(&client,reqwest::Method::POST,&format!("{base}/orders/{id}/check"),None,&[]),
   _=>return Err("ACCOUNT_ENDPOINT_REFUSED".into()),
  };
  self.with_lease(epoch,&owner,||result)
 }
 /// The signed-in account's own enterprises and parks. Equipment and readings never pass here.
 fn energy_workspace(&self,epoch:u64,save:Option<Value>)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let method=if save.is_some(){reqwest::Method::PUT}else{reqwest::Method::GET};
  let result=self.request(&client,method,ENERGY_WORKSPACE,save.as_ref(),&[]);
  self.with_lease(epoch,&owner,||result)
 }
 /// The electricity ledger of the own projects and of the examples. The desktop only reads it.
 fn power_ledger(&self,epoch:u64,tail:&str)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let result=self.request(&client,reqwest::Method::GET,&format!("{POWER_LEDGER}{tail}"),None,&[]);
  self.with_lease(epoch,&owner,||result)
 }
 /// The team of this account: reading it, opening and closing it, invitations, joining, members.
 fn team(&self,epoch:u64,method:&str,tail:&str,body:Option<Value>)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let method=reqwest::Method::from_bytes(method.as_bytes()).map_err(|_|"ACCOUNT_ENDPOINT_REFUSED")?;
  let result=self.request(&client,method,&format!("{TEAM}{tail}"),body.as_ref(),&[]);
  self.with_lease(epoch,&owner,||result)
 }
 /// 项目档案: the projects of this account and its team, making and changing one, opening a stage.
 fn projects(&self,epoch:u64,method:&str,tail:&str,body:Option<Value>)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let method=reqwest::Method::from_bytes(method.as_bytes()).map_err(|_|"ACCOUNT_ENDPOINT_REFUSED")?;
  let result=self.request(&client,method,&format!("{PROJECTS}{tail}"),body.as_ref(),&[]);
  self.with_lease(epoch,&owner,||result)
 }
 /// 电力地图 as far as this account may see it.
 fn energy_map(&self,epoch:u64,tail:&str)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let result=self.request(&client,reqwest::Method::GET,&format!("{ENERGY_MAP}{tail}"),None,&[("client","desktop".into())]);
  self.with_lease(epoch,&owner,||result)
 }
 /// What the signed-in user leaves so that the platform can call back.
 fn enquire(&self,epoch:u64,enquiry:&Value)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let result=self.request(&client,reqwest::Method::POST,ENQUIRIES,Some(enquiry),&[]);
  self.with_lease(epoch,&owner,||result)
 }
 /// The signed-in account's own 3D models, and the inside views for members.
 fn models_3d(&self,epoch:u64,path:&str,save:Option<Value>,remove:bool)->Result<Value,String>{
  let(current,owner,client)=self.lease()?;
  if current!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let method=if remove{reqwest::Method::DELETE}else if save.is_some(){reqwest::Method::PUT}else{reqwest::Method::GET};
  let result=self.request(&client,method,path,save.as_ref(),&[]);
  self.with_lease(epoch,&owner,||result)
 }
 pub fn with_owner<T>(&self,db:&Connection,epoch:u64,action:impl FnOnce(&str)->Result<T,String>)->Result<T,String>{
  let mut trace=ReadTrace::new("ACCOUNT_OWNER");
  let state=trace.step("account_lock",||self.live_state())?;
  if state.epoch!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let user=trace.step("owner_lookup",||Ok::<_,String>(state.session.as_ref().map(|s|s.user.clone()).or(cached_user(db)?)))?;
  let owner=user.as_ref().and_then(|u|u["userId"].as_str()).unwrap_or("LOCAL");
  let answer=trace.step("owner_action",||action(owner));trace.finish(answer.is_ok());answer
 }
 /// The account whose brand this computer shows. Between a start and the restored session, and
 /// without a network, that is the account of the saved sign-in. Only for the name and logo.
 #[cfg(any(windows,test))]
 pub(crate) fn with_brand_owner<T>(&self,db:&Connection,epoch:u64,action:impl FnOnce(&str)->Result<T,String>)->Result<T,String>{
  let state=self.live_state()?;
  if state.epoch!=epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let id=|user:&Value|user["userId"].as_str().map(str::to_owned);
  let owner=match state.session.as_ref(){
   Some(session)=>id(&session.user),
   None=>match self.remembered_wechat()?{Some(saved)=>Some(saved.user_id),None=>cached_user(db)?.as_ref().and_then(id)},
  };
  action(owner.as_deref().unwrap_or("LOCAL"))
 }
 // Only current-reference reads use this two-phase guard. Existing writes retain with_owner.
 pub(crate) fn read_reference<T>(&self,db:&Connection,epoch:u64,request:impl FnOnce()->Result<T,String>)->Result<T,String>{
  let owner=self.with_owner(db,epoch,|owner|Ok(owner.to_owned()))?;
  let result=request();
  self.with_owner(db,epoch,|current|{
   if current!=owner{return Err("ACCOUNT_STALE_OPERATION".into());}
   result
  })
 }
 pub fn lease(&self)->Result<(u64,String,reqwest::Client),String>{let state=self.live_state()?;let session=state.session.as_ref().ok_or("ACCOUNT_SESSION_REQUIRED")?;Ok((state.epoch,session.user["userId"].as_str().ok_or("ACCOUNT_RESPONSE_INVALID")?.to_owned(),session.client.clone()))}
 pub(crate) fn consumption_token(&self, expected_epoch:u64)->Result<Option<reqwest::header::HeaderValue>,String>{
  let state = self.live_state()?;
  if state.epoch != expected_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
  Ok(state.session.as_ref().map(|session| session.consumption_token.clone()))
 }
 fn consumption(&self, expected_epoch:u64, offset:u32)->Result<Value,String>{
  let (ticket, owner, client) = self.lease()?;
  if ticket != expected_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
  let page = self.request(&client, reqwest::Method::GET, "/api/v2/account/consumption",
                          None, &[("offset", offset.to_string())]);
  self.with_lease(ticket, &owner, || page)
 }
 /// What this account may use on the desktop; the caller asks as a visitor when nobody is signed in.
 fn access(&self, expected_epoch:u64)->Result<Value,String>{
  let (ticket, owner, client) = self.lease()?;
  if ticket != expected_epoch { return Err("ACCOUNT_STALE_OPERATION".into()); }
  let answer = self.request(&client, reqwest::Method::GET, "/api/v2/account/access",
                            None, &[("client", "desktop".into())]);
  self.with_lease(ticket, &owner, || answer)
 }
 pub(crate) fn with_lease<T>(&self,ticket:u64,owner:&str,action:impl FnOnce()->Result<T,String>)->Result<T,String>{let state=self.live_state()?;if state.epoch!=ticket||state.session.as_ref().is_none_or(|s|s.user["userId"]!=owner){return Err("ACCOUNT_STALE_OPERATION".into());}action()}
 pub fn sync(&self,path:&std::path::Path,expected_epoch:u64)->Result<Value,String>{
  let _sync=self.sync_gate.try_lock().map_err(|_|"PRODUCT_SYNC_BUSY")?;let(ticket,owner,client)=self.lease()?;if ticket!=expected_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let result=(||{let mut db=crate::working_draft::open_initialized_database(path)?;let queue=self.with_lease(ticket,&owner,||crate::product_sync::pending(&db,&owner))?;let mut uploaded=0;
   for sent in queue{self.with_lease(ticket,&owner,||Ok(()))?;let id=sent["productId"].as_str().ok_or("PRODUCT_SYNC_RESPONSE_INVALID")?;let route=format!("/api/v2/products/private/{id}");let revision=sent["remoteRevision"].as_i64();
    // Only an item proven never uploaded can be purged. Unknown PUT outcomes keep
    // the tombstone and surface the actual server version as an explicit conflict.
    if sent["deleted"]==true&&revision.is_none(){
     if sent["uploadAttempted"]==true{match self.request(&client,reqwest::Method::GET,&route,None,&[("includeDeleted","true".into())]){Ok(server)=>self.with_lease(ticket,&owner,||crate::product_sync::record_conflict(&db,&owner,&server))?,Err(code)if code=="PRODUCT_NOT_FOUND"=>{self.with_lease(ticket,&owner,||{db.execute("UPDATE personal_product SET pending=0 WHERE owner_key=?1 AND product_id=?2 AND local_revision=?3 AND deleted=1 AND remote_revision IS NULL AND upload_attempted=1 AND conflict_json IS NULL",rusqlite::params![owner,id,sent["localRevision"].as_i64()]).map_err(|_|"PRODUCT_SYNC_STORAGE_FAILED")?;Ok(())})?;},Err(code)=>return Err(code)}}
     else{self.with_lease(ticket,&owner,||{db.execute("DELETE FROM personal_product WHERE owner_key=?1 AND product_id=?2 AND local_revision=?3 AND deleted=1 AND remote_revision IS NULL AND upload_attempted=0",rusqlite::params![owner,id,sent["localRevision"].as_i64()]).map_err(|_|"PRODUCT_SYNC_STORAGE_FAILED")?;Ok(())})?;}continue;
    }
    if sent["deleted"]!=true{self.with_lease(ticket,&owner,||{let changed=db.execute("UPDATE personal_product SET upload_attempted=1 WHERE owner_key=?1 AND product_id=?2 AND pending=1 AND conflict_json IS NULL",rusqlite::params![owner,id]).map_err(|_|"PRODUCT_SYNC_STORAGE_FAILED")?;if changed!=1{return Err("PRODUCT_SYNC_STALE_ACK".into());}Ok(())})?;}
    let response=if sent["deleted"]==true{self.request(&client,reqwest::Method::DELETE,&route,None,&[("expectedRevision",revision.unwrap().to_string())])}else{self.request(&client,reqwest::Method::PUT,&route,Some(&json!({"expectedRevision":revision,"draft":sent["record"]["draft"],"origin":sent["record"]["origin"]})),&[])};
    match response{Ok(server)=>{self.with_lease(ticket,&owner,||crate::product_sync::acknowledge(&db,&owner,&sent,&server))?;uploaded+=1;},Err(code)if code=="PRODUCT_PRIVATE_REVISION_CONFLICT"=>{let server=self.request(&client,reqwest::Method::GET,&route,None,&[("includeDeleted","true".into())])?;self.with_lease(ticket,&owner,||crate::product_sync::record_conflict(&db,&owner,&server))?;},Err(code)=>return Err(code)}
   }
   // Read all changes after the last committed owner head. Acknowledgements do not advance it.
   let mut after:i64=db.query_row("SELECT revision FROM product_private_sync_head WHERE owner_key=?1",[&owner],|r|r.get(0)).optional().map_err(|_|"PRODUCT_SYNC_STORAGE_FAILED")?.unwrap_or(0);let mut finished=false;
   for _ in 0..500{self.with_lease(ticket,&owner,||Ok(()))?;let batch=self.request(&client,reqwest::Method::GET,"/api/v2/products/private",None,&[("afterRevision",after.to_string()),("limit","20".into())])?;
    let(next,more)=private_page(&batch,after)?;self.with_lease(ticket,&owner,||crate::product_sync::receive(&mut db,&owner,&json!({"revision":next,"items":batch["items"]})))?;after=next;if !more{finished=true;break;}
   }if !finished{return Err("PRODUCT_SYNC_PAGE_LIMIT".into());}
   self.with_lease(ticket,&owner,||Ok(json!({"uploaded":uploaded,"pending":crate::product_sync::pending_count(&db,&owner)?,"conflicts":crate::product_sync::conflicts(&db,&owner)?["items"].as_array().ok_or("PRODUCT_SYNC_RESPONSE_INVALID")?.len()})))
  })();
  if result.as_ref().is_err_and(|code|code=="ACCOUNT_SESSION_REQUIRED"){let mut state=self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;if state.epoch==ticket{state.session=None;state.epoch+=1;}}result
 }
 pub fn sync_scenes(&self,path:&std::path::Path,expected_epoch:u64)->Result<Value,String>{
  let _sync=self.sync_gate.try_lock().map_err(|_|"SCENE_SYNC_BUSY")?;
  let(ticket,owner,client)=self.lease()?;if ticket!=expected_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let result=(||{
   let mut db=crate::working_draft::open_initialized_database(path)?;
   let queue=self.with_lease(ticket,&owner,||crate::scene_sync::pending(&db,&owner))?;let mut uploaded=0;
   for sent in queue {
    self.with_lease(ticket,&owner,||Ok(()))?;
    let id=sent["configurationId"].as_str().ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    let route=format!("/api/v2/product-scenes/private/{id}");let revision=sent["remoteRevision"].as_i64();
    if sent["deleted"]==true&&revision.is_none() {
     if sent["uploadAttempted"]==true {
      match self.request(&client,reqwest::Method::GET,&route,None,&[("includeDeleted","true".into())]) {
       Ok(server)=>self.with_lease(ticket,&owner,||crate::scene_sync::record_conflict(&db,&owner,&server))?,
       Err(code)if code=="SCENE_PRIVATE_NOT_FOUND"=>{
        self.with_lease(ticket,&owner,||{db.execute("UPDATE personal_scene_configuration SET pending=0 WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3 AND deleted=1 AND remote_revision IS NULL AND upload_attempted=1 AND conflict_json IS NULL",
          rusqlite::params![owner,id,sent["localRevision"].as_i64()]).map_err(|_|"SCENE_SYNC_STORAGE_FAILED")?;Ok(())})?;
       },
       Err(code)=>return Err(code)
      }
     } else {
      self.with_lease(ticket,&owner,||{db.execute("DELETE FROM personal_scene_configuration WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3 AND deleted=1 AND remote_revision IS NULL AND upload_attempted=0",
        rusqlite::params![owner,id,sent["localRevision"].as_i64()]).map_err(|_|"SCENE_SYNC_STORAGE_FAILED")?;Ok(())})?;
     }
     continue;
    }
    if sent["deleted"]!=true {
     self.with_lease(ticket,&owner,||{let changed=db.execute("UPDATE personal_scene_configuration SET upload_attempted=1 WHERE owner_key=?1 AND configuration_id=?2 AND local_revision=?3 AND pending=1 AND conflict_json IS NULL",
       rusqlite::params![owner,id,sent["localRevision"].as_i64()]).map_err(|_|"SCENE_SYNC_STORAGE_FAILED")?;
       if changed!=1{return Err("SCENE_SYNC_STALE_ACK".into());}Ok(())})?;
    }
    let response=if sent["deleted"]==true {
     self.request(&client,reqwest::Method::DELETE,&route,None,&[("expectedRevision",revision.unwrap().to_string())])
    } else {
     self.request(&client,reqwest::Method::PUT,&route,Some(&json!({"expectedRevision":revision,"draft":sent["record"]["draft"]})),&[])
    };
    match response {
     Ok(server)=>{self.with_lease(ticket,&owner,||crate::scene_sync::acknowledge(&db,&owner,&sent,&server))?;uploaded+=1;},
     Err(code)if code=="SCENE_PRIVATE_REVISION_CONFLICT"=>{
      let server=self.request(&client,reqwest::Method::GET,&route,None,&[("includeDeleted","true".into())])?;
      self.with_lease(ticket,&owner,||crate::scene_sync::record_conflict(&db,&owner,&server))?;
     },
     Err(code)=>return Err(code)
    }
   }
   let mut after=self.with_lease(ticket,&owner,||crate::scene_sync::head(&db,&owner))?;let mut finished=false;
   for _ in 0..500 {
    self.with_lease(ticket,&owner,||Ok(()))?;
    let batch=self.request(&client,reqwest::Method::GET,"/api/v2/product-scenes/private",None,&[("afterRevision",after.to_string()),("limit","20".into())])?;
    let object=batch.as_object().ok_or("SCENE_SYNC_RESPONSE_INVALID")?;
    if object.len()!=4||["revision","nextRevision","hasMore","items"].iter().any(|key|!object.contains_key(*key)){return Err("SCENE_SYNC_RESPONSE_INVALID".into());}
    let(next,more)=private_page(&batch,after).map_err(|_|"SCENE_SYNC_RESPONSE_INVALID")?;
    self.with_lease(ticket,&owner,||crate::scene_sync::receive(&mut db,&owner,&json!({"revision":next,"items":batch["items"]})))?;
    after=next;if !more {finished=true;break;}
   }
   if !finished{return Err("SCENE_SYNC_PAGE_LIMIT".into());}
   self.with_lease(ticket,&owner,||Ok(json!({"uploaded":uploaded,"pending":crate::scene_sync::pending_count(&db,&owner)?,"conflicts":crate::scene_sync::conflict_count(&db,&owner)?})))
  })();
  if result.as_ref().is_err_and(|code|code=="ACCOUNT_SESSION_REQUIRED"){
   let mut state=self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;if state.epoch==ticket{state.session=None;state.epoch+=1;}
  }
  result
 }
 pub fn login(&self,path:&std::path::Path,name:&str,password:&str,activation:Option<&str>)->Result<Value,String>{
  if name.len()<3||name.len()>80||password.chars().count()<12||password.chars().count()>256||activation.is_some_and(|s|s.len()!=43){return Err("ACCOUNT_INPUT_INVALID".into());}let ticket=self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?.epoch;let client=client(None)?;
  if let Some(token)=activation{let _=self.request(&client,reqwest::Method::POST,"/api/v2/account/activate",Some(&json!({"loginName":name,"password":password,"activationToken":token})),&[])?;}
  let reply=self.request(&client,reqwest::Method::POST,"/api/v2/account/login",Some(&json!({"loginName":name,"password":password})),&[])?;
  let authenticated=client_for_reply(&reply)?;let verified=self.request(&authenticated,reqwest::Method::GET,"/api/v2/account/session",None,&[])?;if verified["userId"]!=reply["user"]["userId"]{return Err("ACCOUNT_RESPONSE_INVALID".into());}
  let db=crate::working_draft::open_initialized_database(path)?;self.accept_login(&db,&json!({"user":verified,"token":reply["token"]}),ticket)
 }
 pub fn logout(&self,db:&Connection)->Result<Value,String>{let old={let mut state=self.state.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;if let Ok(key)=wechat_vault_key(){self.wechat_vault.delete(key)?;}if !state.session.as_ref().is_some_and(|s|is_local_wechat_fixture(&s.user)){clear_user(db)?;}state.epoch+=1;state.session.take()};let revoked=old.is_none_or(|s|self.request(&s.client,reqwest::Method::POST,"/api/v2/account/logout",None,&[]).is_ok());let mut value=self.status(db)?;value["serverRevoked"]=json!(revoked);Ok(value)}
}
fn private_page(batch:&Value,after:i64)->Result<(i64,bool),String>{let invalid=||"PRODUCT_SYNC_RESPONSE_INVALID".to_owned();let revision=batch["revision"].as_i64().filter(|n|*n>=after).ok_or_else(invalid)?;let next=batch["nextRevision"].as_i64().filter(|n|*n>=after&&*n<=revision).ok_or_else(invalid)?;let more=batch["hasMore"].as_bool().ok_or_else(invalid)?;let items=batch["items"].as_array().filter(|v|v.len()<=20).ok_or_else(invalid)?;let mut last=after;for item in items{let n=item["syncRevision"].as_i64().filter(|n|*n>last&&*n<=next).ok_or_else(invalid)?;last=n;}if more&&(next<=after||last!=next||items.is_empty())||!more&&next!=revision{return Err(invalid());}Ok((next,more))}
fn wechat_vault_key()->Result<&'static str,String>{wechat_vault_key_for(crate::loopback_access::Profile::compiled()?)}
fn wechat_vault_key_for(profile:crate::loopback_access::Profile)->Result<&'static str,String>{
 if !profile.is_product_https()&&profile.product_credential().is_none(){return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
 profile.wechat_vault_key()
}
fn is_local_wechat_fixture(user:&Value)->bool {
 if crate::loopback_access::Profile::compiled().is_ok_and(|profile|profile.is_product_https()){
  return user_valid(user).is_ok();
 }
 wechat_vault_key().is_ok() &&
 user["loginName"].as_str().and_then(|name|{
  name.strip_prefix("wx-demo-").or_else(||{
   if crate::loopback_access::Profile::compiled().is_ok_and(|profile|profile.environment=="staging"){
    name.strip_prefix("wx-official-")
   }else{None}
  })
 })
 .is_some_and(|name|name.len()==20&&name.bytes().all(|b|b.is_ascii_hexdigit()))
}
fn token_valid(s:&str)->bool{s.len()==43&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')}
fn client_for_reply(reply:&Value)->Result<reqwest::Client,String>{user_valid(&reply["user"])?;let token=reply["token"].as_str().filter(|s|token_valid(s)).ok_or("ACCOUNT_RESPONSE_INVALID")?;client(Some(token))}
/// The clients of the visitor and of the account that is signed in now; reads one after another share a connection.
pub(crate) fn client(token:Option<&str>)->Result<reqwest::Client,String>{
 static KEPT:Mutex<[Option<(Option<String>,reqwest::Client)>;2]>=Mutex::new([None,None]);
 let mut kept=KEPT.lock().map_err(|_|"ACCOUNT_STATE_FAILED")?;
 let place=&mut kept[usize::from(token.is_some())];
 if let Some((_,client))=place.as_ref().filter(|(known,_)|known.as_deref()==token){return Ok(client.clone());}
 let client=new_client(token)?;
 *place=Some((token.map(str::to_owned),client.clone()));
 Ok(client)
}
fn new_client(token:Option<&str>)->Result<reqwest::Client,String>{
 let product=crate::loopback_access::Profile::compiled().ok().filter(|profile|profile.is_product_https());
 if let (Some(profile),Some(token))=(product,token){return profile.product_client(token);}
 let mut headers=reqwest::header::HeaderMap::new();if let Some(token)=token{let mut authorization=reqwest::header::HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_|"ACCOUNT_RESPONSE_INVALID")?;authorization.set_sensitive(true);headers.insert(reqwest::header::AUTHORIZATION,authorization);}reqwest::Client::builder().https_only(product.is_some()&&option_env!("YHC_DESKTOP_TRIAL_ORIGIN").is_none()).default_headers(headers).no_proxy().redirect(reqwest::redirect::Policy::none()).resolve("localhost",std::net::SocketAddr::from(([127,0,0,1],18302))).timeout(std::time::Duration::from_secs(15)).build().map_err(|_|"ACCOUNT_NETWORK_FAILED".into())}
const ENERGY_WORKSPACE:&str="/api/v2/account/energy-workspace";
fn energy_workspace_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 path==ENERGY_WORKSPACE&&query.is_empty()&&match body {
  None=>method==reqwest::Method::GET,
  Some(body)=>method==reqwest::Method::PUT&&body.as_object().is_some_and(|object|object.len()==2
   &&object.get("expectedRevision").is_some_and(|r|r.as_i64().is_some_and(|n|n>=0))&&object.get("content").is_some_and(Value::is_object)),
 }
}
const ENQUIRIES:&str="/api/v2/account/enquiries";
fn enquiry_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 path==ENQUIRIES&&query.is_empty()&&method==reqwest::Method::POST&&body.and_then(Value::as_object).is_some_and(|object|object.len()==6
  &&[("key",36),("name",40),("phone",21),("wants",20),("region",40),("detail",500)].iter().all(|(field,longest)|
   object.get(*field).and_then(Value::as_str).is_some_and(|text|text.chars().count()<=*longest)))
}
pub(crate) const TEAM:&str="/api/v2/team";
/// Exactly the calls of the team page, with exactly the fields of the page. The files of an article go through build_files.
fn team_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 if !query.is_empty(){return false;}
 let Some(tail)=path.strip_prefix(TEAM) else{return false};
 let id=|text:&str|uuid::Uuid::parse_str(text).is_ok_and(|uuid|uuid.to_string()==text);
 let text=|field:&str,longest:usize|body.and_then(Value::as_object).is_some_and(|object|object.len()==1
  &&object.get(field).and_then(Value::as_str).is_some_and(|value|value.chars().count()<=longest));
 let fields=|names:&[&str]|body.and_then(Value::as_object).is_some_and(|object|object.len()==names.len()&&names.iter().all(|name|object.contains_key(*name)));
 let points=||body.is_some_and(|body|body["limit"].is_null()||body["limit"].as_u64().is_some_and(|limit|limit<=100_000_000));
 let article=||body.is_some_and(|body|[("title",180),("summary",180),("text",24_000)].iter().all(|(field,longest)|body[*field].as_str().is_some_and(|text|text.chars().count()<=*longest)));
 let parts=tail.split('/').collect::<Vec<_>>();
 match (method.as_str(),&parts[..]){
  ("GET"|"DELETE",[""])=>body.is_none(),
  ("POST"|"PUT",[""])=>text("name",40),
  ("POST",["","invites"])=>body.is_none(),
  ("POST",["","join"])=>text("code",20),
  ("PUT",["","members",key])=>id(*key)&&text("role",6),
  ("DELETE",["","invites"|"members",key])=>body.is_none()&&id(*key),
  ("GET",["","wallet"])=>body.is_none(),
  ("PUT",["","wallet"])=>fields(&["limit"])&&points(),
  ("PUT",["","wallet","members",key])=>id(*key)&&fields(&["limit","own"])&&points()&&body.is_some_and(|body|body["own"].is_boolean()),
  ("GET",["","knowledge"])=>body.is_none(),
  ("POST",["","knowledge"])=>fields(&["summary","text","title"])&&article(),
  ("GET"|"DELETE",["","knowledge",key])=>body.is_none()&&team_article(key).is_some(),
  ("PUT",["","knowledge",key])=>team_article(key).is_some()&&fields(&["expectedVersion","summary","text","title"])&&article()&&body.is_some_and(|body|body["expectedVersion"].is_u64()),
  ("PUT",["","knowledge",key,"shown"])=>team_article(key).is_some()&&fields(&["shown"])&&body.is_some_and(|body|body["shown"].is_boolean()),
  ("DELETE",["","knowledge",key,"files",file])=>body.is_none()&&team_article(key).is_some()&&id(*file),
  _=>false,
 }
}
/// The number of an article of a team: `TEAM-` and a uuid.
pub(crate) fn team_article(key:&str)->Option<&str>{key.strip_prefix("TEAM-").filter(|text|uuid::Uuid::parse_str(text).is_ok_and(|uuid|uuid.to_string()==*text))}
const PROJECTS:&str="/api/v2/account/projects";
/// Exactly the calls of 项目档案. The body has the fields of the page and no others; the website checks what they say.
fn projects_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 if !query.is_empty(){return false;}
 let Some(tail)=path.strip_prefix(PROJECTS) else{return false};
 let id=|text:&str|uuid::Uuid::parse_str(text).is_ok_and(|uuid|uuid.to_string()==text);
 let stage=|object:&serde_json::Map<String,Value>|object.get("stage").and_then(Value::as_str).is_some_and(|value|["PLAN","BUILD","RUN","ASSET"].contains(&value));
 let project=|fresh:bool|body.and_then(Value::as_object).is_some_and(|object|(!fresh||stage(object))&&object.contains_key("name")&&object.iter().all(|(field,value)|match field.as_str(){
  "name"=>value.as_str().is_some_and(|text|!text.trim().is_empty()&&text.chars().count()<=60),
  "place"=>value.as_str().is_some_and(|text|text.chars().count()<=80),
  "kind"=>value.as_str().is_some_and(|text|text.len()<=10),
  "regionCode"=>value.is_null()||value.as_str().is_some_and(|text|text.len()<=12),
  "longitude"|"latitude"=>value.is_null()||value.is_number(),
  "pvKw"|"windKw"|"storageKwh"=>value.is_number(),
  "shared"=>value.is_boolean(),
  "stage"=>fresh,
  _=>false,
 }));
 match (method.as_str(),&tail.split('/').collect::<Vec<_>>()[..]){
  ("GET",[""])=>body.is_none(),
  ("POST",[""])=>project(true),
  ("PUT",["",key])=>id(*key)&&project(false),
  ("POST"|"DELETE",["",key,"transfer"])=>id(*key)&&body.is_none(),
  ("POST",["","transfer","look"|"accept"])=>body.and_then(Value::as_object).is_some_and(|object|object.len()==1&&object.get("code").and_then(Value::as_str).is_some_and(|text|text.len()<=20)),
  ("DELETE",["",key,"retired"])=>id(*key)&&body.is_none(),
  ("PUT",["",key,"retired"])=>id(*key)&&body.and_then(Value::as_object).is_some_and(|object|object.contains_key("retiredOn")&&object.iter().all(|(field,value)|(field=="retiredOn"||field=="reason")&&value.as_str().is_some_and(|text|text.chars().count()<=200))),
  ("POST",["",key,"stages"])=>id(*key)&&body.and_then(Value::as_object).is_some_and(|object|object.len()==1&&stage(object)),
  _=>false,
 }
}
const POWER_LEDGER:&str="/api/v2/account/power-ledger";
/// The list, one project, the proof of one day, and the record in which a meter passed a total.
fn power_ledger_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 if method!=reqwest::Method::GET||body.is_some()||!query.is_empty(){return false;}
 let Some(tail)=path.strip_prefix(POWER_LEDGER) else{return false};
 if tail.is_empty(){return true;}
 let Some(tail)=tail.strip_prefix('/') else{return false};
 let mut parts=tail.split('/');
 if !parts.next().is_some_and(|id|uuid::Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id)){return false;}
 match parts.collect::<Vec<_>>()[..]{
  []=>true,
  ["days",day]=>day.len()==10&&day.bytes().enumerate().all(|(i,c)|if i==4||i==7{c==b'-'}else{c.is_ascii_digit()}),
  ["readings",role,total]=>["PV","IN","OUT","CHARGE","DISCHARGE","LOAD"].contains(&role)&&(1..=16).contains(&total.len())&&total.bytes().all(|c|c.is_ascii_digit()),
  _=>false,
 }
}
pub(crate) const ENERGY_MAP:&str="/api/v2/energy-map";
/// Unpacked; the largest province has about a tenth of it.
pub(crate) const ENERGY_MAP_MAX:usize=8*1024*1024;
/// What there is, one file of the map, or one thing on it.
pub(crate) fn energy_map_tail(tail:&str)->bool {
 if let Some(name)=tail.strip_prefix("/files/"){
  return matches!(name,"totals"|"backbone"|"companies")
   ||name.split_once('-').is_some_and(|(part,code)|matches!(part,"lines"|"places")&&code.len()==6&&code.bytes().all(|c|c.is_ascii_digit()));
 }
 if let Some(code)=tail.strip_prefix("/private/"){return code.len()==6&&code.ends_with("0000")&&code.bytes().all(|c|c.is_ascii_digit());}
 tail.is_empty()||tail.strip_prefix("/items/").is_some_and(|no|(1..=18).contains(&no.len())&&!no.starts_with('0')&&no.bytes().all(|c|c.is_ascii_digit()))
}
fn energy_map_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 method==reqwest::Method::GET&&body.is_none()&&query.len()==1&&query[0].0=="client"&&query[0].1=="desktop"&&path.strip_prefix(ENERGY_MAP).is_some_and(energy_map_tail)
}
const MODELS_3D:&str="/api/v2/account/models-3d";
const TWINS_3D:&str="/api/v2/account/twins-3d";
const MODEL_INTERIOR_3D:&str="/api/v2/models-3d/interior/";
/// The user's own digital twins: the list, and one twin to save or to remove.
fn twins_3d_allowed(method:&reqwest::Method,tail:&str,body:Option<&Value>)->bool {
 if tail.is_empty(){return method==reqwest::Method::GET&&body.is_none();}
 if !tail.strip_prefix('/').is_some_and(|id|uuid::Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id)){return false;}
 match body {
  None=>method==reqwest::Method::DELETE,
  Some(body)=>method==reqwest::Method::PUT&&body.as_object().is_some_and(|object|object.len()==4
   &&object.get("name").is_some_and(Value::is_string)&&object.get("site").is_some_and(Value::is_string)&&object.get("projects").is_some_and(Value::is_array)&&object.get("units").is_some_and(Value::is_object)),
 }
}
fn models_3d_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 if !query.is_empty(){return false;}
 let read=method==reqwest::Method::GET&&body.is_none();
 if let Some(file)=path.strip_prefix(MODEL_INTERIOR_3D){
  return read&&file.len()==32&&file.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c));
 }
 if let Some(tail)=path.strip_prefix(TWINS_3D){return twins_3d_allowed(method,tail,body);}
 let Some(tail)=path.strip_prefix(MODELS_3D) else{return false};
 if tail.is_empty(){return read;}
 let Some(tail)=tail.strip_prefix('/') else{return false};
 let (id,file)=tail.strip_suffix("/file").map_or((tail,false),|id|(id,true));
 if !uuid::Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id){return false;}
 if file{return read;}
 match body {
  None=>method==reqwest::Method::DELETE,
  Some(body)=>method==reqwest::Method::PUT&&body.as_object().is_some_and(|object|object.get("name").is_some_and(Value::is_string)
   &&object.get("products").is_some_and(Value::is_array)&&object.keys().all(|key|matches!(key.as_str(),"name"|"products"|"file"))),
 }
}
fn scene_endpoint_allowed(method:&reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->bool {
 let collection=path=="/api/v2/product-scenes/private";
 let detail=path.strip_prefix("/api/v2/product-scenes/private/").is_some_and(|id|uuid::Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id));
 if !collection&&!detail{return false;}
 let mut keys=std::collections::HashSet::new();if query.iter().any(|(key,_)|!keys.insert(*key)){return false;}
 if collection {
  return method==reqwest::Method::GET&&body.is_none()&&query.iter().all(|(key,value)|match *key {
   "afterRevision"=>value.parse::<i64>().is_ok_and(|n|n>=0&&n.to_string()==*value),
   "limit"=>value.parse::<i64>().is_ok_and(|n|(1..=200).contains(&n)&&n.to_string()==*value),
   _=>false,
  });
 }
 if method==reqwest::Method::GET {return body.is_none()&&query.iter().all(|(key,value)|*key=="includeDeleted"&&["true","false"].contains(&value.as_str()));}
 if method==reqwest::Method::DELETE {return body.is_none()&&query.len()==1&&query[0].0=="expectedRevision"&&query[0].1.parse::<i64>().is_ok_and(|n|n>0&&n.to_string()==query[0].1);}
 if method==reqwest::Method::PUT {
  return query.is_empty()&&body.and_then(Value::as_object).is_some_and(|object|object.len()==2&&object.contains_key("draft")&&object.get("expectedRevision").is_some_and(|r|r.is_null()||r.as_i64().is_some_and(|n|n>0)));
 }
 false
}
/// A sign-in in an OEM client says which package it is, so that a new account belongs to that OEM user.
fn start_body()->Value{
 #[cfg(windows)]
 if let Some(organization)=crate::oem_source::organization(){return json!({"organizationId":organization});}
 json!({})
}
/// The brand requests of the account page. The package request carries the installer to be checked.
fn oem_endpoint_allowed(method:&reqwest::Method,path:&str,has_body:bool)->bool{
 let Some(route)=path.strip_prefix("/api/v2/account/oem/") else{return false};
 if route=="current-brand"{return method==reqwest::Method::GET&&!has_body;}
 let Some((id,action))=route.split_once('/') else{return false};
 uuid::Uuid::parse_str(id).is_ok()&&match action{
  "brand"=>method==reqwest::Method::GET&&!has_body||method==reqwest::Method::PUT&&has_body,
  "package"=>method==reqwest::Method::POST&&has_body,
  "package-access"|"status"=>method==reqwest::Method::GET&&!has_body,
  _=>false,
 }
}
fn request_at_origin(origin:&str,client:&reqwest::Client,method:reqwest::Method,path:&str,body:Option<&Value>,query:&[(&str,String)])->Result<(Value,Option<u64>),String>{
 let product=crate::loopback_access::Profile::compiled().is_ok_and(|profile|profile.is_product_https());
 let local_checkout=crate::loopback_access::Profile::named("local").is_ok_and(|profile|origin==profile.origin);
 let official=product&&query.is_empty()&&match path.strip_prefix("/api/v2/account/wechat/"){
  Some("start"|"poll"|"cancel")=>method==reqwest::Method::POST&&body.is_some(),
  Some("resume")=>method==reqwest::Method::POST&&body.is_none(),
  Some("remembered")=>method==reqwest::Method::GET&&body.is_none(),
  _=>false,
 };
 if product&&(path.starts_with("/api/v2/account/wechat-demo/")||matches!(path,"/api/v2/account/activate"|"/api/v2/account/login")){
  return Err("ACCOUNT_ENDPOINT_REFUSED".into());
 }
 let scene=scene_endpoint_allowed(&method,path,body,query);
 let private=path.strip_prefix("/api/v2/products/private/").is_some_and(|id|uuid::Uuid::parse_str(id).is_ok());let demo=match path.strip_prefix("/api/v2/account/wechat-demo/"){
  Some("overview")=>method==reqwest::Method::GET&&body.is_none()&&query.is_empty(),
  Some("resume")=>method==reqwest::Method::POST&&body.is_none()&&query.is_empty(),
  Some("start"|"poll"|"cancel"|"order"|"mock-callback")=>method==reqwest::Method::POST&&body.is_some()&&query.is_empty(),
  _=>false
 };
 let consumption=path=="/api/v2/account/consumption"&&method==reqwest::Method::GET&&body.is_none()
   &&query.len()==1&&query[0].0=="offset"&&query[0].1.parse::<u32>().is_ok_and(|n|n<=1_000_000);
 let access=path=="/api/v2/account/access"&&method==reqwest::Method::GET&&body.is_none()
   &&query.len()==1&&query[0].0=="client"&&query[0].1=="desktop";
 let knowledge_member=query.is_empty()&&method==reqwest::Method::GET&&body.is_none()&&
  (path.strip_prefix("/api/v2/knowledge/member-demo/").is_some_and(|tail|{
    let parts:Vec<_>=tail.split('/').collect();parts.len()==3&&!parts[0].is_empty()&&parts[0].len()<=64
     &&parts[0].bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-')&&parts[1].parse::<u64>().is_ok_and(|v|v>0&&v<9_007_199_254_740_991)
     &&matches!(parts[2],"access"|"document"|"script"|"style")
   })||path.strip_prefix("/api/v2/knowledge/member-image/").is_some_and(|tail|{
    let parts:Vec<_>=tail.split('/').collect();parts.len()==3&&!parts[0].is_empty()&&parts[0].len()<=64
     &&parts[0].bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-')
     &&parts[1].parse::<u64>().is_ok_and(|v|v>0&&v<9_007_199_254_740_991)
     &&matches!(parts[2],"thumbs"|"covers")
   })||matches!(path,"/api/v2/knowledge/member-assets"|"/api/v2/knowledge/member-articles")||
   path.strip_prefix("/api/v2/knowledge/member-assets/").is_some_and(|tail|{
    let Some((release,rest))=tail.split_once('/') else{return false};
    let Some((kind,asset))=rest.split_once('/') else{return false};
    release.len()==64&&release.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c))
     &&matches!(kind,"metadata"|"content")&&!asset.is_empty()&&asset.len()<=200
     &&asset.bytes().all(|c|c.is_ascii_alphanumeric()||b"_./-".contains(&c))
     &&asset.split('/').all(|s|!s.is_empty()&&s!="."&&s!="..")
   }));
 let knowledge = query.is_empty() && path.strip_prefix("/api/v2/knowledge/export/").is_some_and(|tail| {
    if !tail.contains('/') {
      return method==reqwest::Method::GET && body.is_none() && !tail.is_empty() && tail.len()<=64
        && tail.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-');
    }
    tail.split_once('/').is_some_and(|(id, action)| uuid::Uuid::parse_str(id).is_ok()
      && matches!(action,"reserve"|"settle"|"cancel") && method==reqwest::Method::POST
      && body.and_then(Value::as_object).is_some_and(|q|q.len()==4
        && q.get("articleId").and_then(Value::as_str).is_some_and(|s|!s.is_empty()&&s.len()<=64&&s.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-'))
        && q.get("version").and_then(Value::as_u64).is_some_and(|v|v>0&&v<9_007_199_254_740_991)
        && q.get("sourceSha256").and_then(Value::as_str).is_some_and(|s|s.len()==64&&s.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c)))
        && q.get("maxPoints").and_then(Value::as_u64).is_some_and(|v|matches!(v,0|300))))
 });
 let payment=query.is_empty()&&match path {
  "/api/v2/account/payment"=>method==reqwest::Method::GET&&body.is_none(),
  "/api/v2/account/payment/promotion-link"=>method==reqwest::Method::POST&&body.is_none(),
  "/api/v2/account/payment/orders"|"/api/v2/account/payment/withdrawals"=>method==reqwest::Method::POST&&body.is_some(),
  path if path.starts_with("/api/v2/account/payment/project-input-export/") => method==reqwest::Method::POST
   &&path.strip_prefix("/api/v2/account/payment/project-input-export/").and_then(|tail|tail.split_once('/')).is_some_and(|(id,action)|
     uuid::Uuid::parse_str(id).is_ok()&&match action{
       "reserve"=>body.and_then(|value|value["maxPoints"].as_u64()).is_some_and(|max|matches!(max,0|300)),
       "settle"|"cancel"=>body.is_none(),
       _=>false,
     }),
  _=>method==reqwest::Method::POST&&body.is_none()&&path.strip_prefix("/api/v2/account/payment/orders/")
     .and_then(|tail|tail.split_once('/')).is_some_and(|(id,action)|
        uuid::Uuid::parse_str(id).is_ok()&&(action=="check"||((product||local_checkout)&&action=="open"))),
 };
 let oem=product&&query.is_empty()&&oem_endpoint_allowed(&method,path,body.is_some());
 let energy=energy_workspace_allowed(&method,path,body,query);
 let enquiry=enquiry_allowed(&method,path,body,query);
 let models=models_3d_allowed(&method,path,body,query);
 let ledger=power_ledger_allowed(&method,path,body,query);
 let map=energy_map_allowed(&method,path,body,query);
 let team=team_allowed(&method,path,body,query);
 let projects=projects_allowed(&method,path,body,query);
 let build=crate::build_files::allowed(&method,path,body,query);
 if !build&&!projects&&!team&&!map&&!ledger&&!models&&!energy&&!enquiry&&!knowledge_member&&!knowledge&&!scene&&!private&&!demo&&!official&&!consumption&&!access&&!payment&&!oem&&! ["/api/v2/account/activate","/api/v2/account/login","/api/v2/account/session","/api/v2/account/logout","/api/v2/products/private"].contains(&path){return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
 let mut url=reqwest::Url::parse(&format!("{origin}{path}")).map_err(|_|"ACCOUNT_ENDPOINT_REFUSED")?;if !query.is_empty(){url.query_pairs_mut().extend_pairs(query.iter().map(|(k,v)|(*k,v.as_str())));}
 let max_bytes=if models{9*1024*1024}else if knowledge_member{5*1024*1024}else if map{ENERGY_MAP_MAX}else if build||oem||["/api/v2/products/private","/api/v2/product-scenes/private"].contains(&path){8388608}else{1048576};
 let observe_date=product && url.scheme()=="https" && method==reqwest::Method::GET && path=="/api/v2/account/session";
 tauri::async_runtime::block_on(async{let mut builder=client.request(method,url);if models{builder=builder.timeout(std::time::Duration::from_secs(90));}if payment&&(product||local_checkout){builder=builder.header("x-yhc-payment-contract","3").header("x-yhc-account-funds-contract","1");if local_checkout||crate::site::brand_key().is_some(){builder=builder.header("x-yhc-oem-contract","2");}}if let Some(body)=body{builder=builder.json(body);}let mut response=crate::http_body::compact(builder).send().await.map_err(|_|"ACCOUNT_NETWORK_FAILED")?;let status=response.status();if response.content_length().is_some_and(|n|n>max_bytes as u64){return Err("ACCOUNT_RESPONSE_INVALID".into());}let bytes=crate::http_body::read(&mut response,max_bytes).await.map_err(|error|if error==crate::http_body::BodyError::Interrupted{"ACCOUNT_NETWORK_FAILED"}else{"ACCOUNT_RESPONSE_INVALID"})?;let value:Value=serde_json::from_slice(&bytes).map_err(|_|"ACCOUNT_RESPONSE_INVALID")?;if !status.is_success(){let code=value["detail"].as_str().unwrap_or("");
  // The pages of the team, of 项目档案 and of 工程记录 say in their own words why the website refused.
  if(team||projects||build)&&(code.starts_with("TEAM_")||code.starts_with("PROJECT_")||code.starts_with("BUILD_"))&&code.len()<=40&&code.bytes().all(|b|b.is_ascii_uppercase()||b==b'_'){return Err(code.into());}
  return Err(match code{"PRODUCT_PRIVATE_REVISION_CONFLICT"=>"PRODUCT_PRIVATE_REVISION_CONFLICT","SCENE_PRIVATE_REVISION_CONFLICT"=>"SCENE_PRIVATE_REVISION_CONFLICT","SCENE_PRIVATE_NOT_FOUND"=>"SCENE_PRIVATE_NOT_FOUND","SCENE_REFERENCE_CONFLICT"=>"SCENE_REFERENCE_CONFLICT","ENERGY_WORKSPACE_CONFLICT"=>"ENERGY_WORKSPACE_CONFLICT","POWER_READING_NOT_FOUND"=>"POWER_READING_NOT_FOUND","ENERGY_MAP_LIMIT_REACHED"=>"ENERGY_MAP_LIMIT_REACHED","ENERGY_MAP_NOT_OPEN"=>"ENERGY_MAP_NOT_OPEN","ENQUIRY_LIMIT_REACHED"=>"ENQUIRY_LIMIT_REACHED","MODEL_3D_LIMIT_REACHED"=>"MODEL_3D_LIMIT_REACHED","MODEL_3D_NOT_FOUND"=>"MODEL_3D_NOT_FOUND","ACCOUNT_CREDENTIAL_INVALID"=>"ACCOUNT_CREDENTIAL_INVALID","ACCOUNT_SESSION_REQUIRED"=>"ACCOUNT_SESSION_REQUIRED","ACCOUNT_LOGIN_THROTTLED"=>"ACCOUNT_ATTEMPTS_LIMITED","DEMO_CONFLICT"=>"DEMO_CONFLICT","DEMO_SESSION"=>"DEMO_SESSION","DEMO_NOT_FOUND"=>"DEMO_NOT_FOUND","PRODUCT_PRIVATE_NOT_FOUND"=>"PRODUCT_NOT_FOUND","OEM_ORGANIZATION_NOT_FOUND"=>"OEM_ORGANIZATION_NOT_FOUND","OEM_LOGO_INVALID"=>"OEM_LOGO_INVALID","OEM_INSTALLER_UNAVAILABLE"=>"OEM_INSTALLER_UNAVAILABLE","OEM_INSTALLER_REFUSED"=>"OEM_INSTALLER_REFUSED","OEM_BRAND_SIGNING_UNAVAILABLE"=>"OEM_BRAND_SIGNING_UNAVAILABLE","PAYMENT_CHANNEL_UNAVAILABLE"=>"PAYMENT_CHANNEL_UNAVAILABLE","PAYMENT_SWITCH_PENDING"=>"PAYMENT_SWITCH_PENDING","PAYMENT_ORDER_CHANGED"=>"PAYMENT_ORDER_CHANGED","PAYMENT_OFFER_CHANGED"=>"PAYMENT_OFFER_CHANGED","PAYMENT_BALANCE_INSUFFICIENT"=>"PAYMENT_BALANCE_INSUFFICIENT","PROMOTION_PHONE_REQUIRED"=>"PROMOTION_PHONE_REQUIRED","SOURCE_POINTS_INSUFFICIENT"=>"SOURCE_POINTS_INSUFFICIENT","PROJECT_EXPORT_RESERVATION_EXPIRED"=>"PROJECT_EXPORT_RESERVATION_EXPIRED","PROJECT_EXPORT_PRICE_CHANGED"=>"PROJECT_EXPORT_PRICE_CHANGED","KNOWLEDGE_EXPORT_SOURCE_CHANGED"=>"KNOWLEDGE_EXPORT_SOURCE_CHANGED","KNOWLEDGE_ARTICLE_NOT_READABLE"=>"KNOWLEDGE_ARTICLE_NOT_READABLE","KNOWLEDGE_ARTICLE_NOT_FOUND"=>"KNOWLEDGE_ARTICLE_NOT_FOUND","KNOWLEDGE_MEMBERSHIP_REQUIRED"=>"KNOWLEDGE_MEMBERSHIP_REQUIRED","KNOWLEDGE_MEMBER_RELEASE_UNAVAILABLE"=>"KNOWLEDGE_MEMBER_RELEASE_UNAVAILABLE",_=>"ACCOUNT_REQUEST_FAILED"}.into());}
 let date=if observe_date {session_response_date(response.headers())}else{None};
 Ok((value,date))})
}
use tauri::Manager;
pub(crate) async fn command<T:Send+'static>(app:tauri::AppHandle,action:impl FnOnce(tauri::AppHandle,std::path::PathBuf)->Result<T,String>+Send+'static)->Result<T,String>{let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();tauri::async_runtime::spawn_blocking(move||action(app,path)).await.map_err(|_|"PRODUCT_TASK_FAILED")?}
pub(crate) fn with_product_owner(app:&tauri::AppHandle,path:&std::path::Path,country:&str,epoch:u64,source:&str,action:impl FnOnce(&str)->Result<Value,String>)->Result<Value,String>{
 if !["CN","VN"].contains(&country){return Err("PRODUCT_COUNTRY_REQUIRED".into());}if !["PLATFORM","PERSONAL"].contains(&source){return Err("PRODUCT_QUERY_INVALID".into());}
 if source=="PLATFORM"{app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.initialize_products(path,country)?;}
 let account=app.state::<std::sync::Arc<AccountAccess>>();let db=crate::working_draft::open_initialized_database(path)?;
 account.with_owner(&db,epoch,|owner|{if source=="PLATFORM"{let access=app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?;let _guard=access.guard()?;access.authorize_products(country)?;action(owner)}else{action(owner)}})
}
#[tauri::command]pub async fn local_wechat_demo(app:tauri::AppHandle,action:String,body:Value)->Result<Value,String>{
 command(app,move|app,path|{
  let account=app.state::<std::sync::Arc<AccountAccess>>();
  if action!="connect-directory"{return account.local_wechat_demo(&path,&action,body);}
  let access=app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("LOOPBACK_PROFILE_REFUSED")?;
  let(epoch,owner,_)=account.lease()?;
  let token=account.consumption_token(epoch)?.ok_or("ACCOUNT_SESSION_REQUIRED")?;
  let status=access.connect_for_product(&owner,token.to_str().map_err(|_|"ACCOUNT_RESPONSE_INVALID")?)?;
  if account.epoch()?!=epoch{access.disconnect_product()?;return Err("ACCOUNT_STALE_OPERATION".into());}
  serde_json::to_value(status).map_err(|_|"LOOPBACK_STATE_FAILED".into())
 }).await
}
#[tauri::command]
pub async fn read_account_consumption(app:tauri::AppHandle, account_epoch:u64, offset:u32)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().consumption(account_epoch,offset)).await
}
#[tauri::command]
pub async fn read_account_access(app:tauri::AppHandle, account_epoch:Option<u64>)->Result<Value,String>{
 if let Some(epoch)=account_epoch {
  return command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().access(epoch)).await;
 }
 app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("ACCOUNT_ENDPOINT_REFUSED")?
  .inner().clone().read_visitor_access().await
}
#[tauri::command]pub async fn product_account_status(app:tauri::AppHandle)->Result<Value,String>{command(app,|app,path|{let db=crate::working_draft::open_initialized_database(&path)?;app.state::<std::sync::Arc<AccountAccess>>().status(&db)}).await}
#[tauri::command]
pub async fn product_account_profile(app:tauri::AppHandle,account_epoch:u64,display_name:Option<String>)->Result<Value,String>{
 command(app,move|app,path|{
  let db=crate::working_draft::open_initialized_database(&path)?;
  app.state::<std::sync::Arc<AccountAccess>>().profile(&db,account_epoch,display_name.as_deref())
 }).await
}
#[tauri::command]
pub async fn energy_workspace(app:tauri::AppHandle,account_epoch:u64,save:Option<Value>)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().energy_workspace(account_epoch,save)).await
}
#[tauri::command]
pub async fn power_ledger(app:tauri::AppHandle,account_epoch:u64,tail:String)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().power_ledger(account_epoch,&tail)).await
}
#[tauri::command]
pub async fn read_energy_map(app:tauri::AppHandle,account_epoch:Option<u64>,tail:String)->Result<Value,String>{
 if !energy_map_tail(&tail){return Err("ACCOUNT_ENDPOINT_REFUSED".into());}
 if let Some(epoch)=account_epoch {
  return command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().energy_map(epoch,&tail)).await;
 }
 app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("ACCOUNT_ENDPOINT_REFUSED")?
  .inner().clone().read_visitor_energy_map(&tail).await
}
#[tauri::command]
pub async fn submit_enquiry(app:tauri::AppHandle,account_epoch:u64,enquiry:Value)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().enquire(account_epoch,&enquiry)).await
}
#[tauri::command]
pub async fn account_team(app:tauri::AppHandle,account_epoch:u64,method:String,tail:String,body:Option<Value>)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().team(account_epoch,&method,&tail,body)).await
}
#[tauri::command]
pub async fn account_projects(app:tauri::AppHandle,account_epoch:u64,method:String,tail:String,body:Option<Value>)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().projects(account_epoch,&method,&tail,body)).await
}
#[tauri::command]
pub async fn account_models_3d(app:tauri::AppHandle,account_epoch:u64,path:String,save:Option<Value>,remove:bool)->Result<Value,String>{
 command(app,move|app,_|app.state::<std::sync::Arc<AccountAccess>>().models_3d(account_epoch,&path,save,remove)).await
}
#[cfg(any(windows, test))]
fn alipay_checkout_url(value: &Value, environment: &str, order_id: uuid::Uuid) -> Result<reqwest::Url, String> {
 let invalid = "PAYMENT_CHECKOUT_URL_INVALID";
 let host = match environment {
  "staging" => "openapi-sandbox.dl.alipaydev.com",
  "production" => "openapi.alipay.com",
  _ => return Err(invalid.into()),
 };
 let raw = value["checkoutUrl"].as_str().filter(|url| url.len() <= 4096).ok_or(invalid)?;
 let url = reqwest::Url::parse(raw).map_err(|_| invalid)?;
 if url.scheme() != "https" || url.host_str() != Some(host) || url.path() != "/gateway.do"
    || !url.username().is_empty() || url.password().is_some() || url.port().is_some() || url.fragment().is_some() {
  return Err(invalid.into());
 }
 let mut method = None;
 let mut order = None;
 for (name, value) in url.query_pairs() {
  match name.as_ref() {
   "method" if method.is_none() => method = Some(value),
   "biz_content" if order.is_none() => order = Some(value),
   "method" | "biz_content" => return Err(invalid.into()),
   _ => {}
  }
 }
 let order_number = order_id.simple().to_string();
 let business = order.as_deref().and_then(|json| serde_json::from_str::<Value>(json).ok());
 if method.as_deref() != Some("alipay.trade.page.pay")
    || business.as_ref().and_then(|data| data["out_trade_no"].as_str()) != Some(order_number.as_str()) {
  return Err(invalid.into());
 }
 Ok(url)
}

#[cfg(test)]
#[test]fn package_requests_reach_the_server_only_with_the_installer(){
  use reqwest::Method as M;let id="/api/v2/account/oem/f2fe90c9-89b6-499c-a317-32b5585ba21c";let package=format!("{id}/package");
  assert!(oem_endpoint_allowed(&M::POST,&package,true));
  for (method,body) in [(M::GET,false),(M::POST,false),(M::PUT,true)]{assert!(!oem_endpoint_allowed(&method,&package,body));}
  assert!(oem_endpoint_allowed(&M::GET,&format!("{id}/status"),false)&&oem_endpoint_allowed(&M::PUT,&format!("{id}/brand"),true));
  for path in ["/api/v2/account/oem/x/package","/api/v2/account/oem/current-brand",&format!("{id}/program")]{assert!(!oem_endpoint_allowed(&M::POST,path,true));}
 }
#[test]
fn alipay_checkout_accepts_only_the_matching_order_and_environment() {
 let identity = uuid::Uuid::from_u128(1);
 let payload = json!({"out_trade_no": identity.simple().to_string()}).to_string();
 let mut url = reqwest::Url::parse("https://openapi-sandbox.dl.alipaydev.com/gateway.do").unwrap();
 url.query_pairs_mut().append_pair("method", "alipay.trade.page.pay").append_pair("biz_content", &payload);
 let value = json!({"checkoutUrl": url.as_str()});
 assert_eq!(alipay_checkout_url(&value, "staging", identity).unwrap(), url);
 assert!(alipay_checkout_url(&value, "production", identity).is_err());
 assert!(alipay_checkout_url(&value, "staging", uuid::Uuid::from_u128(2)).is_err());
 url.query_pairs_mut().append_pair("biz_content", &payload);
 assert!(alipay_checkout_url(&json!({"checkoutUrl": url.as_str()}), "staging", identity).is_err());
 url.set_host(Some("openapi-sandbox.dl.alipaydev.com.example.org")).unwrap();
 assert!(alipay_checkout_url(&json!({"checkoutUrl": url.as_str()}), "staging", identity).is_err());
}

#[tauri::command]
pub async fn open_product_alipay_checkout(
 app: tauri::AppHandle, account_epoch: u64, order_id: uuid::Uuid,
) -> Result<(), String> {
 #[cfg(windows)]
 return command(app, move |app, _| {
  app.state::<std::sync::Arc<AccountAccess>>().open_alipay_checkout(account_epoch, order_id)
 }).await;
 #[cfg(not(windows))]
 { let _ = (app, account_epoch, order_id); Err("PAYMENT_BROWSER_OPEN_FAILED".into()) }
}

#[tauri::command]
pub async fn product_account_payment(
 app:tauri::AppHandle,account_epoch:u64,sku:Option<String>,order_id:Option<uuid::Uuid>,
 channel:Option<String>,replace_order_id:Option<uuid::Uuid>,balance:Option<Value>,promotion_link:Option<bool>,withdrawal:Option<Value>,
)->Result<Value,String>{
 command(app,move|app,_|{
  app.state::<std::sync::Arc<AccountAccess>>()
   .payment(account_epoch,sku.as_deref(),order_id,channel.as_deref(),replace_order_id,balance.as_ref(),promotion_link.unwrap_or(false),withdrawal.as_ref())
 }).await
}
#[tauri::command]
pub async fn product_oem_brand(app:tauri::AppHandle,account_epoch:u64,organization_id:uuid::Uuid)->Result<Value,String>{
 #[cfg(windows)]
 return command(app,move|app,_|crate::oem_runtime::read_brand(&app,account_epoch,organization_id)).await;
 #[cfg(not(windows))]
 {let _=(app,account_epoch,organization_id);Err("OEM_PACKAGE_WINDOWS_REQUIRED".into())}
}

#[tauri::command]
pub async fn generate_product_oem_package(app:tauri::AppHandle,account_epoch:u64,organization_id:uuid::Uuid,brand:Value,destination:std::path::PathBuf)->Result<Value,String>{
 #[cfg(windows)]
 return command(app,move|app,_|crate::oem_package::package(&app,account_epoch,organization_id,brand,&destination)).await;
 #[cfg(not(windows))]
 {let _=(app,account_epoch,organization_id,brand,destination);Err("OEM_PACKAGE_WINDOWS_REQUIRED".into())}
}

#[tauri::command]
pub fn cancel_product_oem_package(){
 #[cfg(windows)]
 crate::oem_package::cancel();
}

#[tauri::command]
pub async fn deploy_product_oem_brand(app:tauri::AppHandle,account_epoch:u64,organization_id:uuid::Uuid,brand:Value,shortcut_path:Option<std::path::PathBuf>)->Result<Value,String>{
 #[cfg(windows)]
 return command(app,move|app,_|crate::oem_runtime::deploy(&app,account_epoch,organization_id,brand,shortcut_path.as_deref())).await;
 #[cfg(not(windows))]
 {let _=(app,account_epoch,organization_id,brand,shortcut_path);Err("OEM_PACKAGE_WINDOWS_REQUIRED".into())}
}

#[tauri::command]
pub async fn refresh_product_desktop_brand(app:tauri::AppHandle,account_epoch:u64,online:bool)->Result<Value,String>{
 #[cfg(windows)]
 return command(app,move|app,path|crate::oem_runtime::refresh(&app,&path,account_epoch,online)).await;
 #[cfg(not(windows))]
 {let _=(app,account_epoch,online);crate::portable::read_packaged_brand()}
}

#[tauri::command]
pub async fn select_product_oem_package_directory(window:tauri::WebviewWindow)->Result<Option<std::path::PathBuf>,String>{
 #[cfg(windows)]
 return crate::oem_runtime::select_directory(window).await;
 #[cfg(not(windows))]
 {let _=window;Err("OEM_PACKAGE_WINDOWS_REQUIRED".into())}
}

#[tauri::command]
pub fn open_product_oem_package_directory(path:std::path::PathBuf)->Result<(),String>{
 #[cfg(windows)]
 return crate::oem_package::open_directory(&path);
 #[cfg(not(windows))]
 {let _=path;Err("OEM_PACKAGE_WINDOWS_REQUIRED".into())}
}
pub(crate) fn read_methods_local(access:&crate::loopback_access::LoopbackAccess,account:&AccountAccess,path:&std::path::Path,country:&str,epoch:u64,scene:&str)->Result<Value,String>{
 let db=crate::working_draft::open_initialized_database(path)?;
 account.with_owner(&db,epoch,|_|{let _guard=access.guard()?;access.authorize_products(country)?;crate::scene_methods::read(&db,country,scene)})
}
#[tauri::command]pub async fn read_scene_methods(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,scene_id:String,sample_project_id:Option<String>)->Result<Value,String>{
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 command(app,move|app,path|{let access=app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?;
  if sample{return crate::scene_methods::read(&crate::working_draft::open_initialized_database(&path)?,&country_code,&scene_id);}
  read_methods_local(&access,&app.state::<std::sync::Arc<AccountAccess>>(),&path,&country_code,account_epoch,&scene_id)}).await
}
#[tauri::command]pub async fn login_product_account(app:tauri::AppHandle,login_name:String,password:String,activation_token:Option<String>)->Result<Value,String>{command(app,move|app,path|app.state::<std::sync::Arc<AccountAccess>>().login(&path,&login_name,&password,activation_token.as_deref())).await}
#[tauri::command]pub async fn logout_product_account(app:tauri::AppHandle)->Result<Value,String>{command(app,|app,path|{let db=crate::working_draft::open_initialized_database(&path)?;let result=app.state::<std::sync::Arc<AccountAccess>>().logout(&db)?;if let Some(access)=app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>(){access.disconnect_product()?;}Ok(result)}).await}
#[tauri::command]pub async fn sync_personal_products(app:tauri::AppHandle,account_epoch:u64)->Result<Value,String>{command(app,move|app,path|app.state::<std::sync::Arc<AccountAccess>>().sync(&path,account_epoch)).await}
#[tauri::command]pub async fn list_products(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,query:crate::product_catalog::Query,sample_project_id:Option<String>)->Result<Value,String>{
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 command(app,move|app,path|{
  let db=crate::working_draft::open_initialized_database(&path)?;
  if sample{if query.source!="PLATFORM"{return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}return crate::product_catalog::list_filtered(&db,"LOCAL",&query);}
  with_product_owner(&app,&path,&country_code,account_epoch,&query.source,|owner|crate::product_catalog::list_filtered(&db,owner,&query))
 }).await
}
#[tauri::command]pub async fn read_product(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,source:String,product_id:String,sample_project_id:Option<String>)->Result<Value,String>{
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 command(app,move|app,path|{
  let db=crate::working_draft::open_initialized_database(&path)?;
  if sample{if source!="PLATFORM"{return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}return crate::product_catalog::read(&db,&source,"LOCAL",&product_id);}
  with_product_owner(&app,&path,&country_code,account_epoch,&source,|owner|crate::product_catalog::read(&db,&source,owner,&product_id))
 }).await
}
#[tauri::command]pub async fn read_product_summaries(app:tauri::AppHandle,country_code:String,account_epoch:u64,references:Vec<crate::product_catalog::SummaryReference>)->Result<Value,String>{command(app,move|app,path|{
 if !["CN","VN"].contains(&country_code.as_str()){return Err("PRODUCT_COUNTRY_REQUIRED".into());}
 if references.len()>150{return Err("PRODUCT_QUERY_INVALID".into());}
 let platform=references.iter().any(|r|r.ownership=="PLATFORM");
 let access=app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>();
 let initialization=if platform{access.as_ref().ok_or_else(||"CATALOG_READ_AUTHORIZATION_REQUIRED".to_owned()).and_then(|a|a.initialize_products(&path,&country_code))}else{Ok(())};
 let db=crate::working_draft::open_initialized_database(&path)?;app.state::<std::sync::Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|{
  // Hold the same catalog lease guard as individual reads. A platform failure
  // must not suppress accessible personal summaries in a mixed batch.
  let guard=if platform&&initialization.is_ok(){access.as_ref().unwrap().guard().map(Some)}else{Ok(None)};
  let platform_result=initialization.and_then(|_|guard.as_ref().map(|_|()).map_err(Clone::clone)).and_then(|_|if platform{access.as_ref().unwrap().authorize_products(&country_code)}else{Ok(())});
  let result=crate::product_catalog::read_summaries(&db,owner,references,platform_result.as_ref().err().map(String::as_str));drop(guard);result
 })
}).await}
#[tauri::command]pub async fn list_product_scenes(window:tauri::Window,app:tauri::AppHandle,country_code:String,account_epoch:u64,sample_project_id:Option<String>)->Result<Value,String>{
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 command(app,move|app,path|{
  let read=||{let db=crate::working_draft::open_initialized_database(&path)?;Ok(json!(crate::product_catalog::scenes(&db)?))};
  if sample{return read();}
  with_product_owner(&app,&path,&country_code,account_epoch,"PLATFORM",|_|read())
 }).await
}
#[tauri::command]pub async fn save_personal_product(app:tauri::AppHandle,country_code:String,account_epoch:u64,product_id:Option<String>,expected_revision:Option<i64>,draft:Value,origin:Option<Value>)->Result<Value,String>{command(app,move|app,path|with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner|{let mut db=crate::working_draft::open_initialized_database(&path)?;crate::product_catalog::save(&mut db,owner,product_id.as_deref(),expected_revision,&draft,origin.as_ref())})).await}
#[tauri::command]pub async fn delete_personal_product(app:tauri::AppHandle,country_code:String,account_epoch:u64,product_id:String,expected_revision:i64)->Result<Value,String>{command(app,move|app,path|with_product_owner(&app,&path,&country_code,account_epoch,"PERSONAL",|owner|{let mut db=crate::working_draft::open_initialized_database(&path)?;crate::product_catalog::delete(&mut db,owner,&product_id,expected_revision)?;Ok(Value::Null)})).await}
#[tauri::command]pub async fn list_unbound_products(app:tauri::AppHandle,account_epoch:u64)->Result<Value,String>{command(app,move|app,path|{let account=app.state::<std::sync::Arc<AccountAccess>>();let db=crate::working_draft::open_initialized_database(&path)?;account.with_owner(&db,account_epoch,|owner|crate::product_catalog::unbound(&db,owner))}).await}
#[tauri::command]pub async fn join_product_account(app:tauri::AppHandle,account_epoch:u64,product_id:String,expected_revision:i64)->Result<Value,String>{command(app,move|app,path|{let account=app.state::<std::sync::Arc<AccountAccess>>();let mut db=crate::working_draft::open_initialized_database(&path)?;let check=crate::working_draft::open_initialized_database(&path)?;account.with_owner(&check,account_epoch,|owner|{crate::product_catalog::join(&mut db,owner,&product_id,expected_revision)})}).await}
#[tauri::command]pub async fn list_product_conflicts(app:tauri::AppHandle,account_epoch:u64)->Result<Value,String>{command(app,move|app,path|{let db=crate::working_draft::open_initialized_database(&path)?;app.state::<std::sync::Arc<AccountAccess>>().with_owner(&db,account_epoch,|owner|if owner=="LOCAL"{Ok(json!({"items":[]}))}else{crate::product_sync::conflicts(&db,owner)})}).await}
#[tauri::command]pub async fn resolve_product_conflict(app:tauri::AppHandle,account_epoch:u64,product_id:String,local_revision:i64,remote_revision:i64,choice:String)->Result<Value,String>{command(app,move|app,path|{let mut db=crate::working_draft::open_initialized_database(&path)?;let check=crate::working_draft::open_initialized_database(&path)?;app.state::<std::sync::Arc<AccountAccess>>().with_owner(&check,account_epoch,|owner|{crate::product_sync::resolve(&mut db,owner,&product_id,local_revision,remote_revision,&choice)?;Ok(Value::Null)})}).await}
#[cfg(test)] mod tests {
 use super::*;
 #[test]fn confirmed_qr_rechecks_only_a_transient_session_read(){
  let mut attempts=0;let mut waits=0;
  let v=verify_confirmed_user(||{attempts+=1;if attempts==1{Err("ACCOUNT_NETWORK_FAILED".into())}else{Ok(json!({"verified":true}))}},||waits+=1).unwrap();
  assert_eq!((attempts,waits,v["verified"].as_bool()),(2,1,Some(true)));
  assert_eq!(verify_confirmed_user::<Value>(||Err("ACCOUNT_NETWORK_FAILED".into()),||waits+=1).unwrap_err(),"ACCOUNT_LOGIN_NETWORK");
  assert_eq!(waits,3);
  assert_eq!(verify_confirmed_user::<Value>(||Err("ACCOUNT_SESSION_REQUIRED".into()),||panic!()).unwrap_err(),"ACCOUNT_SESSION_REQUIRED");
  assert!(!retry_confirmed("ACCOUNT_SESSION_REQUIRED"));
  assert!(!retry_confirmed("ACCOUNT_RESPONSE_INVALID"));
 }
 #[test]fn confirmed_qr_differentiates_date_expiry_and_lifetime_without_relaxing_checks(){
  let at=1_790_000_000u64;
  for remember in [false,true] {
   let limit=if remember {WECHAT_REMEMBER_SECONDS}else{WECHAT_SHORT_SECONDS};
   let end=at+limit;
   let mut login=ConfirmedWechat{id:"isolated".into(),epoch:1,remember,reply:json!({"expiresAtEpochSeconds":end}),since:Instant::now()};
   for date in [Some(at),None] {
    assert_eq!(login.expiry(at,15,date),Ok(end));
    assert_eq!(login.expiry(at-15,15,date),Ok(end-15));
    assert!(login.expiry(at-16,15,date).is_err());
    assert!(login.expiry(end,15,date).is_err());
   }
   assert_eq!(login.expiry(at-16,15,Some(at)).unwrap_err(),"ACCOUNT_LOGIN_CLOCK");
   assert_eq!(login.expiry(end,15,Some(at)).unwrap_err(),"ACCOUNT_LOGIN_CLOCK");
   assert_eq!(login.expiry(at+60,15,Some(at+60)),Ok(end));
   assert_eq!(login.expiry(end,15,Some(end)).unwrap_err(),"ACCOUNT_SESSION_REQUIRED");
   assert_eq!(login.expiry(end+1,15,Some(end+1)).unwrap_err(),"ACCOUNT_SESSION_REQUIRED");
   login.reply=json!({"expiresAtEpochSeconds":end+16});
   assert_eq!(login.expiry(at,15,Some(at)).unwrap_err(),"ACCOUNT_LOGIN_LIFETIME");
   login.reply=json!({"expiresAtEpochSeconds":at+WECHAT_REMEMBER_SECONDS});
   if !remember {assert_eq!(login.expiry(at,15,Some(at)).unwrap_err(),"ACCOUNT_LOGIN_LIFETIME");}
  }
  assert!(!retry_confirmed("ACCOUNT_LOGIN_LIFETIME"));
  assert!(retry_confirmed("ACCOUNT_LOGIN_CLOCK"));
 }
 #[test]fn confirmed_qr_only_fresh_unambiguous_response_dates_are_diagnostic(){
  use reqwest::header::{HeaderMap,AGE,DATE};
  let mut headers=HeaderMap::new();
  assert_eq!(session_response_date(&headers),None);
  headers.insert(DATE,"invalid".parse().unwrap());
  assert_eq!(session_response_date(&headers),None);
  let utc="Tue, 14 Nov 2023 22:13:20 GMT";
  headers.insert(DATE,utc.parse().unwrap());
  assert_eq!(session_response_date(&headers),Some(1_700_000_000));
  headers.insert(AGE,"25".parse().unwrap());
  assert_eq!(session_response_date(&headers),None);
  headers.insert(AGE,"0".parse().unwrap());
  assert_eq!(session_response_date(&headers),Some(1_700_000_000));
  headers.append(DATE,utc.parse().unwrap());
  assert_eq!(session_response_date(&headers),None);
 }
 #[test]fn confirmed_qr_invalid_or_unverified_time_is_not_a_clock_diagnosis(){
  let now=1_790_000_000u64;
  let mut login=ConfirmedWechat{id:"isolated".into(),epoch:1,remember:false,reply:json!({}),since:Instant::now()};
  for invalid in [Value::Null,json!("1790028800"),json!((now+WECHAT_SHORT_SECONDS)*1000)] {
   login.reply=json!({"expiresAtEpochSeconds":invalid});
   assert_eq!(login.expiry(now,15,None).unwrap_err(),"ACCOUNT_RESPONSE_INVALID");
  }
  for boundary in [now,now-1,now+WECHAT_SHORT_SECONDS+16] {
   login.reply=json!({"expiresAtEpochSeconds":boundary});
   assert_eq!(login.expiry(now,15,None).unwrap_err(),"ACCOUNT_LOGIN_TIME_UNVERIFIED");
  }
  assert!(retry_confirmed("ACCOUNT_LOGIN_TIME_UNVERIFIED"));
 }
 #[test]fn confirmed_qr_does_not_extend_the_original_deadline_or_change_owner(){
  let now=1_790_000_000;
  for remember in [false,true] {
   let bound=if remember{WECHAT_REMEMBER_SECONDS}else{WECHAT_SHORT_SECONDS};
   let mut login=ConfirmedWechat{id:"challenge".into(),epoch:1,remember,reply:json!({"expiresAtEpochSeconds":now+bound}),since:Instant::now()};
   assert!(login.usable("challenge",1));assert!(!login.usable("other",1));assert!(!login.usable("challenge",2));
   assert_eq!(login.expiry(now-16,15,Some(now)).unwrap_err(),"ACCOUNT_LOGIN_CLOCK");
   assert_eq!(login.expiry(now+100,15,Some(now+100)),Ok(now+bound));
   assert!(login.expiry(now+bound,15,Some(now+bound)).is_err());
   login.since-=std::time::Duration::from_secs(181);
   assert!(!login.usable("challenge",1));
  }
 }
 #[test]
 fn wechat_session_accepts_small_clock_skew_without_extending_local_expiry() {
  let now = 1_794_922_058;
  for maximum in [8 * 60 * 60, WECHAT_REMEMBER_SECONDS] {
   assert_eq!(wechat_session_expiry(now + maximum + 3, now, maximum, 15), Some(now + maximum));
   assert_eq!(wechat_session_expiry(now + maximum + 15, now, maximum, 15), Some(now + maximum));
   assert_eq!(wechat_session_expiry(now + maximum + 16, now, maximum, 15), None);
   assert_eq!(wechat_session_expiry(now + maximum + 1, now, maximum, 0), None);
   assert_eq!(wechat_session_expiry(now + maximum - 2, now, maximum, 15), Some(now + maximum - 2));
   assert_eq!(wechat_session_expiry(now, now, maximum, 15), None);
   assert_eq!(wechat_session_expiry(now - 1, now, maximum, 15), None);
  }
 }
 #[test]
 fn account_profile_reads_and_renames_the_same_owner_without_changing_epoch(){
  let mut db=Connection::open_in_memory().unwrap();
  crate::working_draft::apply_migrations(&mut db).unwrap();
  let initial=json!({"userId":"00000000-0000-4000-8000-000000004321","loginName":"test-account","displayName":"微信4321"});
  let mut remote=initial.clone();
  remote["displayName"]=json!("网页名称");
  let mut renamed=initial.clone();
  renamed["displayName"]=json!("桌面名称");
  let mut wrong_owner=remote.clone();
  wrong_owner["userId"]=json!("00000000-0000-4000-8000-000000004322");
  let fixture=http_fixture(vec![
   ("GET /api/v2/account/session ",remote.clone()),
   ("PATCH /api/v2/account/session ",renamed.clone()),
   ("GET /api/v2/account/session ",wrong_owner),
  ]);
  let account=AccountAccess::test_at(&fixture.origin);
  account.accept_login(&db,&json!({"user":initial,"token":"a".repeat(43)}),0).unwrap();
  let auth=reqwest::header::HeaderValue::from_str(&format!("Bearer {}","a".repeat(43))).unwrap();
  let mut headers=reqwest::header::HeaderMap::new();
  headers.insert(reqwest::header::AUTHORIZATION,auth);
  account.state.lock().unwrap().session.as_mut().unwrap().client=
   reqwest::Client::builder().no_proxy().default_headers(headers).build().unwrap();
  assert_eq!(account.profile(&db,1,None).unwrap()["user"],remote);
  assert_eq!(account.profile(&db,1,Some("桌面名称")).unwrap()["epoch"],1);
  if !is_local_wechat_fixture(&renamed){assert_eq!(cached_user(&db).unwrap(),Some(renamed.clone()));}
  assert_eq!(account.profile(&db,1,None).unwrap_err(),"ACCOUNT_RESPONSE_INVALID");
  assert_eq!(account.status(&db).unwrap()["user"],renamed);
  assert_eq!(account.profile(&db,0,Some("过期的操作")).unwrap_err(),"ACCOUNT_STALE_OPERATION");
 }
 #[test]
 fn own_twins_use_only_their_own_paths(){
  use reqwest::Method;
  let own=format!("{TWINS_3D}/00000000-0000-4000-8000-000000004321");let up=format!("{TWINS_3D}/../session");
  let body=json!({"name":"一厂","site":"factory","projects":["p"],"units":{"d":1}});
  for (method,path,body) in [(Method::GET,TWINS_3D,None),(Method::PUT,&*own,Some(&body)),(Method::DELETE,&*own,None)]{
   assert!(models_3d_allowed(&method,path,body,&[]),"{path}");
  }
  let other=json!({"name":"一厂","site":"factory","projects":["p"],"owner":"other"});
  for (method,path,body) in [(Method::GET,&*own,None),(Method::PUT,&*own,Some(&other)),(Method::PUT,TWINS_3D,Some(&body)),(Method::DELETE,TWINS_3D,None),(Method::DELETE,&*up,None)]{
   assert!(!models_3d_allowed(&method,path,body,&[]),"{path}");
  }
 }
 #[test]
 fn own_models_use_only_their_own_paths(){
  use reqwest::Method;
  let id="00000000-0000-4000-8000-000000004321";let own=format!("{MODELS_3D}/{id}");let file=format!("{own}/file");
  let inside=format!("{MODEL_INTERIOR_3D}{}","a".repeat(32));let body=json!({"name":"外形","products":[]});
  for (method,path,body) in [(Method::GET,MODELS_3D,None),(Method::GET,&*file,None),(Method::PUT,&*own,Some(&body)),(Method::DELETE,&*own,None),(Method::GET,&*inside,None)]{
   assert!(models_3d_allowed(&method,path,body,&[]),"{path}");
  }
  let other=json!({"name":"外形","products":[],"owner":"other"});let up=format!("{MODELS_3D}/../session");let deeper=format!("{MODEL_INTERIOR_3D}../x");
  for (method,path,body) in [(Method::POST,&*own,Some(&body)),(Method::PUT,&*own,Some(&other)),(Method::GET,&*up,None),(Method::GET,&*deeper,None),(Method::DELETE,MODELS_3D,None)]{
   assert!(!models_3d_allowed(&method,path,body,&[]),"{path}");
  }
 }
 #[test]
 fn enquiry_is_sent_for_the_signed_in_account_only(){
  let mut db=Connection::open_in_memory().unwrap();
  crate::working_draft::apply_migrations(&mut db).unwrap();
  let user=json!({"userId":"00000000-0000-4000-8000-000000004321","loginName":"test-account","displayName":"微信4321"});
  let enquiry=json!({"key":"00000000-0000-4000-8000-000000000001","name":"王工","phone":"13800001234","wants":"OEM","region":"","detail":""});
  let fixture=http_fixture(vec![("POST /api/v2/account/enquiries ",json!({"received":true}))]);
  let account=AccountAccess::test_at(&fixture.origin);
  assert!(account.enquire(0,&enquiry).is_err());
  account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();
  let auth=reqwest::header::HeaderValue::from_str(&format!("Bearer {}","a".repeat(43))).unwrap();
  let mut headers=reqwest::header::HeaderMap::new();
  headers.insert(reqwest::header::AUTHORIZATION,auth);
  account.state.lock().unwrap().session.as_mut().unwrap().client=
   reqwest::Client::builder().no_proxy().default_headers(headers).build().unwrap();
  assert_eq!(account.enquire(0,&enquiry).unwrap_err(),"ACCOUNT_STALE_OPERATION");
  let mut other=enquiry.clone();other["userId"]=json!("other");
  assert_eq!(account.enquire(1,&other).unwrap_err(),"ACCOUNT_ENDPOINT_REFUSED");
  assert_eq!(account.enquire(1,&enquiry).unwrap()["received"],true);
 }
 #[test]
 fn the_map_is_only_read_and_only_at_its_own_addresses(){
  let desktop=[("client","desktop".to_string())];let get=reqwest::Method::GET;
  let ask=|tail:&str|energy_map_allowed(&get,&format!("{ENERGY_MAP}{tail}"),None,&desktop);
  assert!(["","/files/totals","/files/backbone","/files/companies","/files/lines-370000","/files/places-370000","/items/12","/private/370000"].iter().all(|tail|ask(tail)));
  assert!(!["/","/files/","/files/places","/files/places-37","/files/other-370000","/files/totals/x","/items/","/items/0","/items/../x","/private","/private/370100","/private/37000x","x"].iter().any(|tail|ask(tail)));
  assert!(!energy_map_allowed(&reqwest::Method::POST,ENERGY_MAP,None,&desktop));
  assert!(!energy_map_allowed(&get,ENERGY_MAP,None,&[]));
 }
 #[test]
 fn the_team_and_the_projects_say_why_the_website_refused(){
  let server=http_fixture(vec![("POST /api/v2/team/join ",json!({"_httpStatus":409,"detail":"TEAM_FULL"})),("GET /api/v2/account/projects ",json!({"_httpStatus":409,"detail":"PROJECT_TOO_MANY"})),("GET /api/v2/team ",json!({"_httpStatus":409,"detail":"TEAM_<b>x"}))]);
  let access=AccountAccess::test_at(&server.origin);let client=client(None).unwrap();
  assert_eq!(access.request(&client,reqwest::Method::POST,"/api/v2/team/join",Some(&json!({"code":"ABCDEFGHJK"})),&[]).unwrap_err(),"TEAM_FULL");
  assert_eq!(access.request(&client,reqwest::Method::GET,PROJECTS,None,&[]).unwrap_err(),"PROJECT_TOO_MANY");
  assert_ne!(access.request(&client,reqwest::Method::GET,TEAM,None,&[]).unwrap_err(),"TEAM_<b>x");
 }
 #[test]
 fn project_records_are_reached_only_by_the_calls_of_their_page(){
  let ask=|method:&str,tail:&str,body:Option<Value>|projects_allowed(&reqwest::Method::from_bytes(method.as_bytes()).unwrap(),&format!("{PROJECTS}{tail}"),body.as_ref(),&[]);
  let one="/00000000-0000-4000-8000-000000000001";let stages=format!("{one}/stages");
  let project=json!({"name":"一号厂房屋顶","kind":"CI","place":"某市某区","regionCode":"440305","longitude":113.93,"latitude":22.53,"pvKw":800,"windKw":0,"storageKwh":0,"shared":false});
  let with=|field:&str,value:Value|{let mut body=project.clone();body[field]=value;Some(body)};
  assert!(ask("GET","",None)&&ask("POST","",with("stage",json!("RUN")))&&ask("PUT",one,Some(project.clone()))&&ask("PUT",one,with("longitude",Value::Null))&&ask("POST",&stages,Some(json!({"stage":"PLAN"}))));
  assert!(!ask("POST","",Some(project.clone()))&&!ask("POST","",with("stage",json!("DONE")))&&!ask("PUT",one,with("stage",json!("RUN")))&&!ask("PUT",one,with("owner",json!("x")))&&!ask("PUT",one,with("name",json!(" "))));
  let(transfer,retired)=(format!("{one}/transfer"),format!("{one}/retired"));
  assert!(ask("POST",&transfer,None)&&ask("DELETE",&transfer,None)&&ask("DELETE",&retired,None)&&ask("PUT",&retired,Some(json!({"retiredOn":"2030-01-01","reason":""})))&&ask("POST","/transfer/accept",Some(json!({"code":"ABCDEFGHJK"})))&&ask("POST","/transfer/look",Some(json!({"code":"ABCDEFGHJK"}))));
  assert!(!ask("GET",&transfer,None)&&!ask("PUT",&retired,None)&&!ask("PUT",&retired,Some(json!({"retiredOn":"2030-01-01","owner":"x"})))&&!ask("POST","/transfer/other",Some(json!({"code":"ABCDEFGHJK"})))&&!ask("POST","/transfer/accept",Some(json!({"code":"ABCDEFGHJK","owner":"x"}))));
  assert!(!ask("DELETE",one,None)&&!ask("GET",one,None)&&!ask("GET","s",None)&&!ask("PUT","/x",Some(project.clone()))&&!ask("POST",&stages,None)&&!ask("POST",&stages,Some(json!({"stage":"PLAN","late":false}))));
 }
 #[test]
 fn the_ledger_is_only_read_and_only_at_its_own_addresses(){
  let id="00000000-0000-4000-8000-000000004321";let get=reqwest::Method::GET;
  let team=|method:&str,tail:&str,body:Option<Value>|team_allowed(&reqwest::Method::from_bytes(method.as_bytes()).unwrap(),&format!("{TEAM}{tail}"),body.as_ref(),&[]);
  let member="00000000-0000-4000-8000-000000000001";
  assert!(team("GET","",None)&&team("DELETE","",None)&&team("POST","",Some(json!({"name":"某某新能源"})))&&team("POST","/invites",None)&&team("POST","/join",Some(json!({"code":"ABCDEFGHJK"}))));
  assert!(team("PUT",&format!("/members/{member}"),Some(json!({"role":"ADMIN"})))&&team("DELETE",&format!("/members/{member}"),None)&&team("DELETE",&format!("/invites/{member}"),None));
  assert!(!team("GET","/invites",None)&&!team("POST","",None)&&!team("POST","",Some(json!({"name":"队","extra":1})))&&!team("DELETE","/members/x",None)&&!team("GET","s",None)&&!team("PUT","/seats",Some(json!({"extraSteps":9}))));
  let key=format!("/knowledge/TEAM-{member}");let written=json!({"title":"送电规程","summary":"","text":"正文"});let mut changed=written.clone();changed["expectedVersion"]=json!(1);
  assert!(team("GET","/wallet",None)&&team("PUT","/wallet",Some(json!({"limit":null})))&&team("PUT","/wallet",Some(json!({"limit":0})))&&team("PUT",&format!("/wallet/members/{member}"),Some(json!({"own":true,"limit":50}))));
  assert!(!team("PUT","/wallet",Some(json!({"limit":-1})))&&!team("PUT","/wallet",Some(json!({"limit":1,"points":9})))&&!team("PUT",&format!("/wallet/members/{member}"),Some(json!({"limit":50})))&&!team("POST","/wallet",None));
  assert!(team("GET","/knowledge",None)&&team("POST","/knowledge",Some(written.clone()))&&team("GET",&key,None)&&team("DELETE",&key,None)&&team("PUT",&key,Some(changed))&&team("PUT",&format!("{key}/shown"),Some(json!({"shown":false})))&&team("DELETE",&format!("{key}/files/{member}"),None));
  assert!(!team("PUT",&key,Some(written))&&!team("GET",&format!("/knowledge/{member}"),None)&&!team("GET",&format!("{key}/files/{member}"),None)&&!team("DELETE","/knowledge",None)&&!team("PUT",&format!("{key}/shown"),Some(json!({"shown":1}))));
  let ask=|tail:&str|power_ledger_allowed(&get,&format!("{POWER_LEDGER}{tail}"),None,&[]);
  for tail in ["".into(),format!("/{id}"),format!("/{id}/days/2026-12-01"),format!("/{id}/readings/PV/123456")]{assert!(ask(&tail),"{tail}");}
  for tail in ["/".into(),"/companies".into(),"s".into(),format!("/{id}/"),format!("/{id}/rights"),format!("/{id}/days/2026-12-1"),format!("/{id}/days/../../x"),
   format!("/{id}/readings/XX/1"),format!("/{id}/readings/PV/"),format!("/{id}/readings/PV/-1"),format!("/{id}/readings/PV/1/2"),format!("/../{id}")]{assert!(!ask(&tail),"{tail}");}
  assert!(!power_ledger_allowed(&reqwest::Method::POST,POWER_LEDGER,None,&[]));
  assert!(!power_ledger_allowed(&get,POWER_LEDGER,Some(&json!({})),&[]));
 }
 #[test]
 fn energy_workspace_reads_and_saves_only_the_own_record(){
  let mut db=Connection::open_in_memory().unwrap();
  crate::working_draft::apply_migrations(&mut db).unwrap();
  let user=json!({"userId":"00000000-0000-4000-8000-000000004321","loginName":"test-account","displayName":"微信4321"});
  let saved=json!({"revision":1,"content":{"companies":[]}});
  let fixture=http_fixture(vec![
   ("GET /api/v2/account/energy-workspace ",json!({"revision":0,"content":null})),
   ("PUT /api/v2/account/energy-workspace ",saved.clone()),
  ]);
  let account=AccountAccess::test_at(&fixture.origin);
  assert!(account.energy_workspace(0,None).is_err());
  account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();
  let auth=reqwest::header::HeaderValue::from_str(&format!("Bearer {}","a".repeat(43))).unwrap();
  let mut headers=reqwest::header::HeaderMap::new();
  headers.insert(reqwest::header::AUTHORIZATION,auth);
  account.state.lock().unwrap().session.as_mut().unwrap().client=
   reqwest::Client::builder().no_proxy().default_headers(headers).build().unwrap();
  assert_eq!(account.energy_workspace(1,None).unwrap()["revision"],0);
  assert_eq!(account.energy_workspace(1,Some(json!({"expectedRevision":0,"content":{"companies":[]}}))).unwrap(),saved);
  assert_eq!(account.energy_workspace(0,None).unwrap_err(),"ACCOUNT_STALE_OPERATION");
  assert_eq!(account.energy_workspace(1,Some(json!({"expectedRevision":0,"content":{},"owner":"other"}))).unwrap_err(),"ACCOUNT_ENDPOINT_REFUSED");
 }
 #[test]fn remembered_wechat_restores_the_same_verified_account_and_logout_clears_the_vault(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("wechat.sqlite3");
  let db=crate::working_draft::open_database(&path).unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000001","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成扫码"});
  let service=http_fixture(vec![("GET /api/v2/account/session ",user.clone()),("GET /api/v2/account/session ",user.clone()),("POST /api/v2/account/logout ",json!({"ok":true}))]);
  let now=crate::weather_authorization::now().unwrap();
  let mut first=AccountAccess::test_at(&service.origin);
  first.wechat_vault=std::sync::Arc::new(crate::loopback_credential_store::tests::MemoryVault::default());
  first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+604800),Some(true)).unwrap();
  assert!(cached_user(&db).unwrap().is_none());
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();
  assert_eq!(reopened.local_wechat_demo(&path,"remembered",json!({})).unwrap(),json!({"displayName":"合成扫码","canRenew":true}));
  let state=reopened.restore_wechat(&path).unwrap();
  assert_eq!(state["connected"],true);assert_eq!(state["user"]["userId"],user["userId"]);assert!(state.get("token").is_none());
  assert_eq!(reopened.logout(&db).unwrap()["serverRevoked"],true);
  assert!(reopened.wechat_vault.read(WECHAT_VAULT_KEY).unwrap().is_none());
  assert_eq!(reopened.restore_wechat(&path).unwrap()["connected"],false);
 }
 #[test]fn short_wechat_session_survives_process_restart_without_renewing_server_expiry(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("short-session.sqlite3");
  let db=crate::working_draft::open_database(&path).unwrap();let now=crate::weather_authorization::now().unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成短会话"});
  let service=http_fixture(vec![("GET /api/v2/account/session ",user.clone())]);
  let first=AccountAccess::test_at(&service.origin);
  first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(false)).unwrap();
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();drop(first);
  let result=reopened.restore_wechat(&path).unwrap();
  assert_eq!(result["connected"],true);assert_eq!(result["user"]["userId"],"12345678-0000-4000-8000-000000000068");
  assert!(result.get("token").is_none());assert_eq!(reopened.live_state().unwrap().session.as_ref().unwrap().expires_at,Some(now+28800));
  let saved:RememberedWechat=serde_json::from_slice(&reopened.wechat_vault.read(wechat_vault_key().unwrap()).unwrap().unwrap()).unwrap();assert_eq!(saved.expires_at,now+28800);
  let seen=service.seen.lock().unwrap();assert_eq!(seen.len(),1);assert!(seen[0].0.starts_with("GET /api/v2/account/session ")&&seen[0].1);
 }
 #[test]fn remembered_restore_keeps_material_on_transient_network_failure_without_granting_access(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("offline-session.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();
  let service=http_fixture(vec![("GET /api/v2/account/session ",Value::Null)]);let now=crate::weather_authorization::now().unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成离线"});
  let first=AccountAccess::test_at(&service.origin);first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(true)).unwrap();
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();
  assert_eq!(reopened.restore_wechat(&path).unwrap_err(),"ACCOUNT_NETWORK_FAILED");assert!(reopened.wechat_vault.read(wechat_vault_key().unwrap()).unwrap().is_some());assert_eq!(reopened.status(&db).unwrap()["connected"],false);
 }
 #[test]fn remembered_sessions_never_cross_environment_namespaces(){
  use crate::loopback_access::Profile;use crate::loopback_credential_store::{CredentialVault,tests::MemoryVault};
  let local=Profile::named("local").unwrap();let staging=Profile{environment:"staging",origin:"https://staging.example.com",client:"desktop-product",credential:"wechat-product-session",identifier:"com.yhcpoweros.product.staging"};
  let production=Profile{environment:"production",origin:"https://yhcpower.com",client:"desktop-product",credential:"wechat-product-session",identifier:"com.yhcpoweros.product.production"};
  let(local_key,staging_key,production_key)=(wechat_vault_key_for(local).unwrap(),wechat_vault_key_for(staging).unwrap(),wechat_vault_key_for(production).unwrap());
  let vault=MemoryVault::default();vault.write(staging_key,b"SYNTHETIC SESSION NOT A CREDENTIAL").unwrap();
  assert!(vault.read(local_key).unwrap().is_none());assert!(vault.read(production_key).unwrap().is_none());assert!(vault.read(staging_key).unwrap().is_some());vault.delete(local_key).unwrap();assert!(vault.read(staging_key).unwrap().is_some());
 }
 #[test]fn seven_day_record_keeps_the_frozen_previous_reader_shape(){
  let value=RememberedWechat{token:"a".repeat(43),user_id:"12345678-0000-4000-8000-000000000068".into(),expires_at:1_800_000_000,short_session:false};
  assert_eq!(serde_json::to_value(value).unwrap(),json!({"token":"a".repeat(43),"user_id":"12345678-0000-4000-8000-000000000068","expires_at":1_800_000_000}));
 }
 #[test]fn short_session_offline_then_manual_reconnect_uses_original_session_without_renewal(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("short-reconnect.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let now=crate::weather_authorization::now().unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"短会话重连"});
  let service=http_fixture(vec![("GET /api/v2/account/session ",Value::Null),("",json!({"_byMethod":{"GET":user,"POST":{"_httpStatus":401,"detail":"ACCOUNT_SESSION_REQUIRED"}}}))]);
  let first=AccountAccess::test_at(&service.origin);first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(false)).unwrap();
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();
  assert_eq!(reopened.restore_wechat(&path).unwrap_err(),"ACCOUNT_NETWORK_FAILED");
  let connected=reopened.resume_wechat(&path).unwrap();assert_eq!(connected["connected"],true);
  assert_eq!(reopened.live_state().unwrap().session.as_ref().unwrap().expires_at,Some(now+28800));
  assert!(reopened.wechat_vault.read(wechat_vault_key().unwrap()).unwrap().is_some());
  assert!(service.seen.lock().unwrap().iter().all(|(route,auth)|route.starts_with("GET /api/v2/account/session ")&&*auth));
 }
 #[test]fn revoked_short_session_manual_reconnect_requires_normal_sign_in(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("short-revoked.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let now=crate::weather_authorization::now().unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"已撤销合成会话"});
  let service=http_fixture(vec![("GET /api/v2/account/session ",json!({"_httpStatus":401,"detail":"ACCOUNT_SESSION_REQUIRED"}))]);
  let account=AccountAccess::test_at(&service.origin);account.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(false)).unwrap();
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=account.wechat_vault.clone();
  assert_eq!(reopened.resume_wechat(&path).unwrap_err(),"ACCOUNT_SESSION_REQUIRED");
  assert_eq!(reopened.status(&db).unwrap()["connected"],false);
  assert!(reopened.wechat_vault.read(wechat_vault_key().unwrap()).unwrap().is_none());
 }
 #[test]fn legacy_seven_day_vault_record_still_restores_without_automatic_renewal(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("legacy.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let now=crate::weather_authorization::now().unwrap();
  let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"旧版合成记录"});let service=http_fixture(vec![("GET /api/v2/account/session ",user.clone())]);
  let account=AccountAccess::test_at(&service.origin);let legacy=json!({"token":"a".repeat(43),"user_id":user["userId"],"expires_at":now+604800});account.wechat_vault.write(wechat_vault_key().unwrap(),&serde_json::to_vec(&legacy).unwrap()).unwrap();
  assert_eq!(account.restore_wechat(&path).unwrap()["connected"],true);assert_eq!(account.status(&db).unwrap()["user"]["userId"],user["userId"]);assert_eq!(account.live_state().unwrap().session.as_ref().unwrap().expires_at,Some(now+604800));
 }
 #[test]fn the_saved_sign_in_names_the_brand_owner_until_signing_out(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  let directory=tempfile::tempdir().unwrap();let db=crate::working_draft::open_database(&directory.path().join("owner.sqlite3")).unwrap();
  let now=crate::weather_authorization::now().unwrap();let id="12345678-0000-4000-8000-000000000068";
  let user=json!({"userId":id,"loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成用户"});let service=http_fixture(vec![]);
  let owner=|access:&AccountAccess|access.with_brand_owner(&db,access.epoch().unwrap(),|owner|Ok(owner.to_owned())).unwrap();
  let first=AccountAccess::test_at(&service.origin);assert_eq!(owner(&first),"LOCAL");
  first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(true)).unwrap();assert_eq!(owner(&first),id);
  let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();
  assert_eq!(reopened.with_owner(&db,0,|owner|Ok(owner.to_owned())).unwrap(),"LOCAL");assert_eq!(owner(&reopened),id);
  let _=reopened.logout(&db);assert_eq!(owner(&reopened),"LOCAL");
 }
 #[test]fn restore_rejects_revoked_and_foreign_owner_sessions(){
  if !crate::loopback_access::Profile::compiled().is_ok_and(|p|p.environment=="local"){return;}
  for response in [json!({"_httpStatus":401,"detail":"ACCOUNT_SESSION_REQUIRED"}),json!({"userId":"12345678-0000-4000-8000-000000000069","loginName":"wx-demo-bbbbbbbbbbbbbbbbbbbb","displayName":"另一合成用户"})]{
   let directory=tempfile::tempdir().unwrap();let path=directory.path().join("rejected.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();let now=crate::weather_authorization::now().unwrap();
   let user=json!({"userId":"12345678-0000-4000-8000-000000000068","loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成用户"});let service=http_fixture(vec![("GET /api/v2/account/session ",response)]);
   let first=AccountAccess::test_at(&service.origin);first.accept_session(&db,&json!({"user":user,"token":"a".repeat(43)}),0,Some(now+28800),Some(true)).unwrap();
   let mut reopened=AccountAccess::test_at(&service.origin);reopened.wechat_vault=first.wechat_vault.clone();assert_eq!(reopened.restore_wechat(&path).unwrap()["connected"],false);assert!(reopened.wechat_vault.read(wechat_vault_key().unwrap()).unwrap().is_none());
  }
 }
 #[test]fn expired_wechat_is_discarded_but_unselected_seven_day_option_keeps_valid_short_session(){
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("wechat.sqlite3");
  let db=crate::working_draft::open_database(&path).unwrap();
  let now=crate::weather_authorization::now().unwrap();
  let saved=RememberedWechat{token:"a".repeat(43),user_id:"12345678-0000-4000-8000-000000000001".into(),expires_at:now,short_session:false};
  let account=AccountAccess::test_at("http://127.0.0.1:1");
  account.wechat_vault.write(WECHAT_VAULT_KEY,&serde_json::to_vec(&saved).unwrap()).unwrap();
  assert_eq!(account.restore_wechat(&path).unwrap()["connected"],false);
  assert!(account.wechat_vault.read(WECHAT_VAULT_KEY).unwrap().is_none());
  let user=json!({"userId":saved.user_id,"loginName":"wx-demo-aaaaaaaaaaaaaaaaaaaa","displayName":"合成扫码"});
  account.accept_session(&db,&json!({"user":user,"token":saved.token}),0,Some(now+28800),Some(false)).unwrap();
  assert!(account.wechat_vault.read(WECHAT_VAULT_KEY).unwrap().is_some());
 }
 #[test]fn reference_read_does_not_hold_the_account_mutex_across_network_and_rejects_late_account_changes(){
  use std::sync::{Arc,mpsc};use std::time::Duration;
  let account=Arc::new(AccountAccess::new());let read=account.clone();let(entered_tx,entered_rx)=mpsc::channel();let(release_tx,release_rx)=mpsc::channel();
  let read_thread=std::thread::spawn(move||{let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();read.read_reference(&db,0,||{entered_tx.send(()).unwrap();release_rx.recv_timeout(Duration::from_secs(3)).unwrap();Ok(json!({"synthetic":true}))})});
  entered_rx.recv_timeout(Duration::from_secs(3)).unwrap();
  // A blocked network call must not block account changes. No credentials are used.
  let lock=account.state.try_lock();let available=lock.is_ok();if let Ok(mut state)=lock{state.epoch+=1;}release_tx.send(()).unwrap();
  assert!(available,"network must run outside the account mutex");assert_eq!(read_thread.join().unwrap().unwrap_err(),"ACCOUNT_STALE_OPERATION");
 }
 #[test]fn reference_read_checks_epoch_before_io_and_preserves_failures_and_owner_changes(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let account=AccountAccess::new();let called=std::cell::Cell::new(false);
  assert_eq!(account.read_reference::<()>(&db,9,||{called.set(true);Ok(())}).unwrap_err(),"ACCOUNT_STALE_OPERATION");assert!(!called.get());
  assert_eq!(account.read_reference::<()>(&db,0,||Err("SYNTHETIC_NETWORK_FAILED".into())).unwrap_err(),"SYNTHETIC_NETWORK_FAILED");
  assert_eq!(account.read_reference::<()>(&db,0,||{remember_user(&db,&json!({"userId":"00000000-0000-4000-8000-000000000991","loginName":"synthetic-user","displayName":"Synthetic"}))?;Ok(())}).unwrap_err(),"ACCOUNT_STALE_OPERATION");
 }
 #[test]fn reference_read_parallelism_preserves_identical_values_with_controlled_network_latency(){
  use std::sync::{Arc,Barrier};use std::time::{Duration,Instant};
  let sample=|parallel:bool|{
   let account=Arc::new(AccountAccess::new());let barrier=Arc::new(Barrier::new(4));let mut threads=Vec::new();
   for index in 0..3{let shared=account.clone();let gate=barrier.clone();threads.push(std::thread::spawn(move||{let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();gate.wait();let request=||{std::thread::sleep(Duration::from_millis(120));Ok(json!({"sample":"SYNTHETIC_NO_REAL_NETWORK","index":index,"value":"0.33"}))};if parallel{shared.read_reference(&db,0,request)}else{shared.with_owner(&db,0,|_|request())}}));}
   barrier.wait();let start=Instant::now();let values=threads.into_iter().map(|thread|thread.join().unwrap().unwrap()).collect::<Vec<_>>();(values,start.elapsed().as_millis())
  };
  let(before,serial_ms)=sample(false);let(after,parallel_ms)=sample(true);assert_eq!(before,after);
  assert!(parallel_ms<serial_ms,"reference reads must overlap instead of occupying the account lock");
  println!("REFERENCE_READ_PERF synthetic-three-120ms-requests serialMs={serial_ms} parallelMs={parallel_ms} valuesEqual=true");
 }
 use std::io::{Read,Write};
 fn scene_draft()->Value {json!({"baseSceneId":"PV-C-GENERAL","reference":{"sceneId":"PV-C-GENERAL","name":"一般工商业光伏","modelCode":"PV","primaryClass":"工商业","order":1,"sourceVersion":"V1.0.1","sourceSha256":"a".repeat(64),"pluginReleaseId":null,"roles":{"PV_MODULE":["TEST-MODULE"]},"manualOnlyProductIds":[],"conditions":"原专业条件","taxonomyVersion":"V1.0","taxonomySha256":"b".repeat(64),"taxonomyDocumentId":"SCENE-TAXONOMY-001","mappingDocumentId":"SCENE-PRODUCT-MAP-001","taxonomyLine":10,"mappingLine":20},"roles":{"PV_MODULE":[]}})}
 fn seed_scene(db:&Connection) {db.execute("INSERT INTO platform_scene_reference VALUES(?1,?2)",rusqlite::params!["PV-C-GENERAL",scene_draft()["reference"].to_string()]).unwrap();}
 fn scene_remote(owner:&str,id:&str,revision:i64,sync:i64,deleted:bool)->Value {json!({"ownerUserId":owner,"configurationId":id,"revision":revision,"syncRevision":sync,"deleted":deleted,"draft":if deleted{Value::Null}else{scene_draft()}})}
 #[test]fn scene_account_sync_upload_pages_delete_and_offline_reopen() {
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("private-scene.sqlite3");
  let mut db=crate::working_draft::open_database(&path).unwrap();seed_scene(&db);
  let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let owner=user["userId"].as_str().unwrap();
  let local=crate::scene_library::save(&mut db,"LOCAL",None,None,&scene_draft()).unwrap();let id=local["configurationId"].as_str().unwrap();
  crate::scene_library::join(&mut db,owner,id,1).unwrap();let other_id=uuid::Uuid::new_v4().to_string();
  let remote=scene_remote(owner,id,1,1,false);let other=scene_remote(owner,&other_id,1,2,false);let deleted=scene_remote(owner,id,2,3,true);
  let put=format!("PUT /api/v2/product-scenes/private/{id} ");let delete=format!("DELETE /api/v2/product-scenes/private/{id}?expectedRevision=1 ");
  let fixture=http_fixture(vec![(&put,remote.clone()),
    ("GET /api/v2/product-scenes/private?afterRevision=0&limit=20 ",json!({"revision":2,"nextRevision":1,"hasMore":true,"items":[remote]})),
    ("GET /api/v2/product-scenes/private?afterRevision=1&limit=20 ",json!({"revision":2,"nextRevision":2,"hasMore":false,"items":[other]})),
    (&delete,deleted.clone()),("GET /api/v2/product-scenes/private?afterRevision=2&limit=20 ",json!({"revision":3,"nextRevision":3,"hasMore":false,"items":[deleted]}))]);
  let account=AccountAccess::test_at(&fixture.origin);account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();
  assert_eq!(account.sync_scenes(&path,1).unwrap(),json!({"uploaded":1,"pending":0,"conflicts":0}));
  assert_eq!(crate::scene_library::read(&db,"PERSONAL",owner,&other_id).unwrap()["draft"],scene_draft());
  assert_eq!(crate::scene_library::read(&db,"PERSONAL","LOCAL",id).unwrap(),local);
  crate::scene_library::delete(&mut db,owner,id,1).unwrap();
  assert_eq!(account.sync_scenes(&path,1).unwrap(),json!({"uploaded":1,"pending":0,"conflicts":0}));
  assert!(crate::scene_library::read(&db,"PERSONAL",owner,id).is_err());
  let fresh=AccountAccess::test_at(&fixture.origin);assert_eq!(fresh.status(&db).unwrap()["connected"],false);
  assert_eq!(fresh.with_owner(&db,0,|o|crate::scene_library::read(&db,"PERSONAL",o,&other_id)).unwrap()["draft"],scene_draft());
  assert_eq!(fresh.sync_scenes(&path,0).unwrap_err(),"ACCOUNT_SESSION_REQUIRED");
  let seen=fixture.seen.lock().unwrap();assert_eq!(seen.len(),5);
  assert!(seen.iter().all(|(route,auth)|*auth&&route.contains("/product-scenes/private")&&!route.contains("ownerUserId")&&!route.contains("/admin/")&&!route.contains("/products/private")));
 }
 #[test]fn scene_account_sync_lost_upload_ack_and_delete_retains_explicit_conflict() {
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("scene-lost-ack.sqlite3");let mut db=crate::working_draft::open_database(&path).unwrap();seed_scene(&db);
  let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let owner=user["userId"].as_str().unwrap();
  let row=crate::scene_library::save(&mut db,owner,None,None,&scene_draft()).unwrap();let id=row["configurationId"].as_str().unwrap();let remote=scene_remote(owner,id,1,1,false);
  let put=format!("PUT /api/v2/product-scenes/private/{id} ");let get=format!("GET /api/v2/product-scenes/private/{id}?includeDeleted=true ");
  let fixture=http_fixture(vec![(&put,Value::Null),(&get,remote.clone()),("GET /api/v2/product-scenes/private?afterRevision=0&limit=20 ",json!({"revision":1,"nextRevision":1,"hasMore":false,"items":[remote]}))]);
  let account=AccountAccess::test_at(&fixture.origin);account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();
  assert_eq!(account.sync_scenes(&path,1).unwrap_err(),"ACCOUNT_NETWORK_FAILED");
  crate::scene_library::delete(&mut db,owner,id,1).unwrap();
  assert_eq!(account.sync_scenes(&path,1).unwrap()["conflicts"],1);assert!(crate::scene_library::read(&db,"PERSONAL",owner,id).is_err());
  assert_eq!(crate::scene_sync::conflicts(&db,owner).unwrap()["items"][0]["localDeleted"],true);
 }
 #[test]fn account_access_is_asked_for_the_desktop_only() {
  let answer=json!({"revision":1,"tier":"OEM"});
  let service=http_fixture(vec![("GET /api/v2/account/access?client=desktop ",answer.clone())]);
  let account=AccountAccess::test_at(&service.origin);let client=client(None).unwrap();
  let ask=|query:&[(&str,String)]|account.request(&client,reqwest::Method::GET,"/api/v2/account/access",None,query);
  assert_eq!(ask(&[("client","desktop".into())]).unwrap(),answer);
  for query in [vec![],vec![("client","web".into())],vec![("client","desktop".into()),("owner","1".into())]] {
   assert_eq!(ask(&query).unwrap_err(),"ACCOUNT_ENDPOINT_REFUSED");
  }
  assert_eq!(account.access(0).unwrap_err(),account.consumption(0,0).unwrap_err());
 }
 #[test]fn scene_account_sync_outbound_allowlist_refuses_owner_query_admin_alias_and_write_shape() {
  let account=AccountAccess::test_at("http://127.0.0.1:1");let client=client(None).unwrap();
  let id="00000000-0000-0000-0000-000000000001";let route=format!("/api/v2/product-scenes/private/{id}");
  for (method,path,query,body) in [
    (reqwest::Method::GET,"/api/v2/product-scenes/private",vec![("ownerUserId",id.into())],None),
    (reqwest::Method::POST,route.as_str(),vec![],None),
    (reqwest::Method::GET,route.as_str(),vec![("includeDeleted","false".into()),("includeDeleted","true".into())],None),
    (reqwest::Method::GET,route.as_str(),vec![],Some(json!({}))),
    (reqwest::Method::PUT,route.as_str(),vec![],Some(json!({"ownerUserId":id,"expectedRevision":null,"draft":scene_draft()}))),
    (reqwest::Method::GET,"/api/v2/product-scenes/private/../admin",vec![],None),
    (reqwest::Method::GET,"/api/v2/admin/product-scenes",vec![],None),
  ] {assert_eq!(account.request(&client,method,path,body.as_ref(),&query).unwrap_err(),"ACCOUNT_ENDPOINT_REFUSED");}
 }
 #[test]fn scene_account_sync_rejects_old_lease_epoch_busy_and_bad_page_without_installing() {
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("scene-lease.sqlite3");let db=crate::working_draft::open_database(&path).unwrap();
  let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});
  let fixture=http_fixture(vec![("GET /api/v2/product-scenes/private?afterRevision=0&limit=20 ",json!({"revision":2,"nextRevision":0,"hasMore":true,"items":[]}))]);
  let account=AccountAccess::test_at(&fixture.origin);account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();
  assert_eq!(account.sync_scenes(&path,0).unwrap_err(),"ACCOUNT_STALE_OPERATION");
  {let _gate=account.sync_gate.lock().unwrap();assert_eq!(account.sync_scenes(&path,1).unwrap_err(),"SCENE_SYNC_BUSY");}
  assert_eq!(account.sync_scenes(&path,1).unwrap_err(),"SCENE_SYNC_RESPONSE_INVALID");assert_eq!(crate::scene_sync::head(&db,user["userId"].as_str().unwrap()).unwrap(),0);
  let(ticket,owner,_)=account.lease().unwrap();{let mut state=account.state.lock().unwrap();state.epoch+=1;state.session=None;}
  let mut wrote=false;assert_eq!(account.with_lease(ticket,&owner,||{wrote=true;Ok(())}).unwrap_err(),"ACCOUNT_STALE_OPERATION");assert!(!wrote);
 }
 struct HttpFixture {origin:String,stop:std::sync::Arc<std::sync::atomic::AtomicBool>,thread:Option<std::thread::JoinHandle<()>>,seen:std::sync::Arc<Mutex<Vec<(String,bool)>>>}
 impl Drop for HttpFixture {fn drop(&mut self){self.stop.store(true,std::sync::atomic::Ordering::SeqCst);if let Some(thread)=self.thread.take(){thread.join().unwrap();}}}
 fn http_fixture(replies:Vec<(&str,Value)>)->HttpFixture{
  let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let stop=std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));let seen=std::sync::Arc::new(Mutex::new(Vec::new()));let(stopping,logs)=(stop.clone(),seen.clone());let replies:Vec<(String,Value)>=replies.into_iter().map(|(route,body)|(route.to_owned(),body)).collect();
  let thread=std::thread::spawn(move||{let mut replies=replies.into_iter();while !stopping.load(std::sync::atomic::Ordering::SeqCst){let(mut stream,_)=match listener.accept(){Ok(v)=>v,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock=>{std::thread::sleep(std::time::Duration::from_millis(2));continue},Err(e)=>panic!("{e}")};stream.set_nonblocking(false).unwrap();stream.set_read_timeout(Some(std::time::Duration::from_secs(3))).unwrap();let mut raw=Vec::new();while !raw.ends_with(b"\r\n\r\n"){assert!(raw.len()<8192);let mut byte=[0];assert_eq!(stream.read(&mut byte).unwrap(),1);raw.push(byte[0]);}let header=String::from_utf8(raw).unwrap();let route=header.lines().next().unwrap().to_owned();let length=header.lines().find_map(|line|line.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v|v.trim().parse::<usize>().ok())).unwrap_or(0);assert!(length<=262144);let mut body=vec![0;length];stream.read_exact(&mut body).unwrap();logs.lock().unwrap().push((route.clone(),header.to_ascii_lowercase().contains("authorization: bearer ")));let(expected,mut value)=replies.next().expect("unexpected HTTP request");assert!(route.starts_with(&expected),"unexpected route {route}");if value["_byMethod"].is_object(){value=value["_byMethod"][route.split_whitespace().next().unwrap()].clone();}if value.is_null(){drop(stream);continue;}let status=value["_httpStatus"].as_u64().unwrap_or(200);let bytes=value.to_string();write!(stream,"HTTP/1.1 {} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",status,bytes.len(),bytes).unwrap();}});HttpFixture{origin,stop,seen,thread:Some(thread)}
 }
 #[test]fn product_account_lost_upload_ack_then_delete_never_resurrects_product(){
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("lost-ack.sqlite3");let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let owner=user["userId"].as_str().unwrap();let draft=json!({"name":"待删除产品","category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","parameters":{"kind":"PV_MODULE"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null}});
  let mut db=crate::working_draft::open_database(&path).unwrap();let local=crate::product_catalog::save(&mut db,owner,None,None,&draft,None).unwrap();let id=local["productId"].as_str().unwrap();let remote=json!({"ownerUserId":owner,"productId":id,"revision":1,"syncRevision":1,"deleted":false,"draft":draft,"origin":null});let batch=json!({"revision":1,"nextRevision":1,"hasMore":false,"items":[remote.clone()]});let mut detail_and_batch=remote.clone();detail_and_batch.as_object_mut().unwrap().extend(batch.as_object().unwrap().clone());
  let put=format!("PUT /api/v2/products/private/{id} ");let server=http_fixture(vec![(&put,Value::Null),("GET /api/v2/products/private",detail_and_batch),("GET /api/v2/products/private?afterRevision=0&limit=20 ",batch)]);let account=AccountAccess::test_at(&server.origin);account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();assert_eq!(account.sync(&path,1).unwrap_err(),"ACCOUNT_NETWORK_FAILED");crate::product_catalog::delete(&mut db,owner,id,1).unwrap();let result=account.sync(&path,1).unwrap();assert_eq!(result["conflicts"],1);assert!(crate::product_catalog::read(&db,"PERSONAL",owner,id).is_err());assert_eq!(crate::product_sync::conflicts(&db,owner).unwrap()["items"][0]["localDeleted"],true);
 }
 #[test]fn product_account_throttle_has_a_specific_safe_error(){let server=http_fixture(vec![("POST /api/v2/account/login ",json!({"_httpStatus":429,"detail":"ACCOUNT_LOGIN_THROTTLED"}))]);let access=AccountAccess::test_at(&server.origin);assert_eq!(access.request(&client(None).unwrap(),reqwest::Method::POST,"/api/v2/account/login",Some(&json!({})),&[]).unwrap_err(),"ACCOUNT_ATTEMPTS_LIMITED");}
 #[test]fn product_account_unknown_upload_absence_settles_delete_and_late_commit_is_resolvable(){
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("unknown.sqlite3");let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let owner=user["userId"].as_str().unwrap();let draft=json!({"name":"已删产品","category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","parameters":{"kind":"PV_MODULE"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null}});let mut db=crate::working_draft::open_database(&path).unwrap();let local=crate::product_catalog::save(&mut db,owner,None,None,&draft,None).unwrap();let id=local["productId"].as_str().unwrap();let remote=json!({"ownerUserId":owner,"productId":id,"revision":1,"syncRevision":1,"deleted":false,"draft":draft,"origin":null});let deleted=json!({"ownerUserId":owner,"productId":id,"revision":2,"syncRevision":2,"deleted":true,"draft":null,"origin":null});
  let put=format!("PUT /api/v2/products/private/{id} ");let get=format!("GET /api/v2/products/private/{id}?includeDeleted=true ");let delete=format!("DELETE /api/v2/products/private/{id}?expectedRevision=1 ");let server=http_fixture(vec![(&put,Value::Null),(&get,json!({"_httpStatus":404,"detail":"PRODUCT_PRIVATE_NOT_FOUND"})),("GET /api/v2/products/private?afterRevision=0&limit=20 ",json!({"revision":0,"nextRevision":0,"hasMore":false,"items":[]})),("GET /api/v2/products/private?afterRevision=0&limit=20 ",json!({"revision":1,"nextRevision":1,"hasMore":false,"items":[remote]})),(&delete,deleted.clone()),("GET /api/v2/products/private?afterRevision=1&limit=20 ",json!({"revision":2,"nextRevision":2,"hasMore":false,"items":[deleted]}))]);let account=AccountAccess::test_at(&server.origin);account.accept_login(&db,&json!({"user":user,"token":"a".repeat(43)}),0).unwrap();assert_eq!(account.sync(&path,1).unwrap_err(),"ACCOUNT_NETWORK_FAILED");crate::product_catalog::delete(&mut db,owner,id,1).unwrap();assert_eq!(account.sync(&path,1).unwrap()["pending"],0);assert_eq!(account.sync(&path,1).unwrap()["conflicts"],1);assert!(crate::product_catalog::read(&db,"PERSONAL",owner,id).is_err());crate::product_sync::resolve(&mut db,owner,id,2,1,"LOCAL").unwrap();assert_eq!(account.sync(&path,1).unwrap(),json!({"uploaded":1,"pending":0,"conflicts":0}));assert!(crate::product_catalog::read(&db,"PERSONAL",owner,id).is_err());
 }
 #[test]fn product_account_http_login_upload_paged_download_and_offline_reopen(){
  let path=std::env::temp_dir().join(format!("yhc-product-account-http-{}.sqlite3",uuid::Uuid::new_v4()));let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let owner=user["userId"].as_str().unwrap();let draft=json!({"name":"离线产品","category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","parameters":{"kind":"PV_MODULE"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null}});
  let local={let mut db=crate::working_draft::open_database(&path).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();crate::product_catalog::save(&mut db,owner,None,None,&draft,None).unwrap()};let id=local["productId"].as_str().unwrap();let remote=json!({"ownerUserId":owner,"productId":id,"revision":1,"syncRevision":1,"deleted":false,"draft":draft,"origin":null});let other_id=uuid::Uuid::new_v4().to_string();let mut other=remote.clone();other["productId"]=json!(other_id);other["syncRevision"]=json!(2);other["draft"]["name"]=json!("另一台设备产品");
  let upload=format!("PUT /api/v2/products/private/{id} ");let server=http_fixture(vec![("POST /api/v2/account/activate ",json!({"activated":true})),("POST /api/v2/account/login ",json!({"user":user,"token":"a".repeat(43)})),("GET /api/v2/account/session ",user.clone()),(&upload,remote.clone()),("GET /api/v2/products/private?afterRevision=0&limit=20 ",json!({"revision":2,"nextRevision":1,"hasMore":true,"items":[remote]})),("GET /api/v2/products/private?afterRevision=1&limit=20 ",json!({"revision":2,"nextRevision":2,"hasMore":false,"items":[other]}))]);let account=AccountAccess::test_at(&server.origin);let state=account.login(&path,"test-account","SYNTHETIC-native-password",Some(&"b".repeat(43))).unwrap();assert_eq!(state["epoch"],1);assert_eq!(account.sync(&path,1).unwrap(),json!({"uploaded":1,"pending":0,"conflicts":0}));
  {let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(crate::product_catalog::read(&db,"PERSONAL",owner,&other_id).unwrap()["draft"]["name"],"另一台设备产品");assert_eq!(crate::product_catalog::read(&db,"PERSONAL",owner,id).unwrap()["draft"]["price"]["unitPrice"],"0");let stored:String=db.query_row("SELECT user_json FROM product_account_local",[],|r|r.get(0)).unwrap();assert!(!stored.contains(&"a".repeat(43))&&!stored.contains("password"));let reopened=AccountAccess::test_at(&server.origin);assert_eq!(reopened.status(&db).unwrap()["connected"],false);assert_eq!(reopened.with_owner(&db,0,|v|Ok(v.to_owned())).unwrap(),owner);}
  let seen=server.seen.lock().unwrap();assert_eq!(seen.len(),6);assert!(seen[..2].iter().all(|(_,auth)|!*auth));assert!(seen[2..].iter().all(|(_,auth)|*auth));assert!(seen.iter().all(|(route,_)|!route.contains("ownerUserId")&&!route.contains("/admin/")));drop(seen);drop(account);drop(server);std::fs::remove_file(path).unwrap();
 }
 #[test]#[ignore="requires explicitly owned Backend HTTP and PostgreSQL fixture"]
 fn product_account_owned_backend_roundtrip(){
  let origin=std::env::var("YHC_PRODUCT_ACCOUNT_HTTP_ORIGIN").expect("owned HTTP origin required");let url=reqwest::Url::parse(&origin).unwrap();assert_eq!(url.scheme(),"http");assert_eq!(url.host_str(),Some("127.0.0.1"));assert_eq!(url.path(),"/");assert!(url.port().is_some_and(|p|![18005,18205,18302].contains(&p)));assert!(url.query().is_none()&&url.fragment().is_none());
  let proof=std::env::var("YHC_PRODUCT_ACCOUNT_TEST_PROOF").unwrap();let owner=std::env::var("YHC_PRODUCT_ACCOUNT_TEST_OWNER").unwrap();uuid::Uuid::parse_str(&owner).unwrap();let marker:Value=tauri::async_runtime::block_on(async{client(None).unwrap().get(format!("{origin}/__owned-product-test")).send().await.unwrap().json().await.unwrap()});assert_eq!(marker,json!({"proof":proof,"originalDatabase":false}));
  let directory=tempfile::tempdir().unwrap();let first_path=directory.path().join("first.sqlite3");let second_path=directory.path().join("second.sqlite3");{crate::working_draft::open_database(&first_path).unwrap();crate::working_draft::open_database(&second_path).unwrap();}let first=AccountAccess::test_at(&origin);let second=AccountAccess::test_at(&origin);
  let state=first.login(&first_path,"synthetic-native-http","SYNTHETIC-native-http-password",None).unwrap();assert_eq!(state["user"]["userId"],owner);let draft=json!({"name":"本机离线编辑","category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","parameters":{"kind":"PV_MODULE"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null}});
  let local={let mut db=crate::working_draft::open_initialized_database(&first_path).unwrap();crate::product_catalog::save(&mut db,&owner,None,None,&draft,None).unwrap()};let id=local["productId"].as_str().unwrap();assert_eq!(first.sync(&first_path,1).unwrap(),json!({"uploaded":1,"pending":0,"conflicts":0}));
  assert_eq!(second.login(&second_path,"synthetic-native-http","SYNTHETIC-native-http-password",None).unwrap()["user"]["userId"],owner);assert_eq!(second.sync(&second_path,1).unwrap()["conflicts"],0);
  {let mut db=crate::working_draft::open_initialized_database(&second_path).unwrap();let row=crate::product_catalog::read(&db,"PERSONAL",&owner,id).unwrap();let mut next=row["draft"].clone();assert_eq!(next["price"]["unitPrice"],"0");assert!(next["price"]["totalPrice"].is_null());next["name"]=json!("另一台设备编辑");crate::product_catalog::save(&mut db,&owner,Some(id),row["revision"].as_i64(),&next,None).unwrap();}assert_eq!(second.sync(&second_path,1).unwrap()["uploaded"],1);
  {let mut db=crate::working_draft::open_initialized_database(&first_path).unwrap();let mut next=draft.clone();next["name"]=json!("本机未覆盖的冲突编辑");crate::product_catalog::save(&mut db,&owner,Some(id),Some(1),&next,None).unwrap();}assert_eq!(first.sync(&first_path,1).unwrap()["conflicts"],1);
  {let mut db=crate::working_draft::open_initialized_database(&first_path).unwrap();assert_eq!(crate::product_catalog::read(&db,"PERSONAL",&owner,id).unwrap()["draft"]["name"],"本机未覆盖的冲突编辑");let conflict=crate::product_sync::conflicts(&db,&owner).unwrap()["items"][0].clone();assert_eq!(conflict["server"]["draft"]["name"],"另一台设备编辑");crate::product_sync::resolve(&mut db,&owner,id,conflict["localRevision"].as_i64().unwrap(),conflict["server"]["revision"].as_i64().unwrap(),"SERVER").unwrap();}
  assert_eq!(first.sync(&first_path,1).unwrap()["conflicts"],0);{let db=crate::working_draft::open_initialized_database(&first_path).unwrap();assert_eq!(crate::product_catalog::read(&db,"PERSONAL",&owner,id).unwrap()["draft"]["name"],"另一台设备编辑");assert!(first.logout(&db).unwrap()["user"].is_null());}
  let other=first.login(&first_path,"synthetic-native-other","SYNTHETIC-native-http-password",None).unwrap();assert_ne!(other["user"]["userId"],owner);assert_eq!(first.sync(&first_path,other["epoch"].as_u64().unwrap()).unwrap()["uploaded"],0);let db=crate::working_draft::open_initialized_database(&first_path).unwrap();first.with_owner(&db,other["epoch"].as_u64().unwrap(),|new_owner|{assert!(crate::product_catalog::read(&db,"PERSONAL",new_owner,id).is_err());Ok(())}).unwrap();assert!(first.with_owner(&db,1,|_|Ok(())).is_err());first.logout(&db).unwrap();
 }
 #[test] fn product_account_remembers_only_verified_metadata_and_logout_drops_partition(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});
  remember_user(&db,&user).unwrap();assert_eq!(cached_user(&db).unwrap(),Some(user.clone()));let stored:String=db.query_row("SELECT user_json FROM product_account_local",[],|r|r.get(0)).unwrap();assert!(!stored.contains("token")&&!stored.contains("password"));
  assert!(remember_user(&db,&json!({"userId":"acceptance-user","loginName":"test","displayName":"假身份"})).is_err());assert!(remember_user(&db,&json!({"userId":user["userId"],"loginName":"test","displayName":"测试","token":"must-not-store"})).is_err());assert_eq!(cached_user(&db).unwrap(),Some(user));clear_user(&db).unwrap();assert!(cached_user(&db).unwrap().is_none());
 }
 #[test] fn product_account_verified_session_is_native_only_and_old_editor_epoch_cannot_write_another_account(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();let account=AccountAccess::new();let user=json!({"userId":"00000000-0000-0000-0000-000000000001","loginName":"test-account","displayName":"测试账号"});let reply=json!({"user":user,"token":"a".repeat(43)});
  let state=account.accept_login(&db,&reply,0).unwrap();assert_eq!(state["user"],reply["user"]);assert_eq!(state["connected"],true);assert!(!state.to_string().contains(&"a".repeat(43)));assert!(account.with_owner(&db,0,|_|Ok(())).is_err());assert_eq!(account.with_owner(&db,1,|owner|Ok(owner.to_owned())).unwrap(),reply["user"]["userId"]);
  let fresh=AccountAccess::new();assert_eq!(fresh.status(&db).unwrap()["connected"],false);assert_eq!(fresh.with_owner(&db,0,|owner|Ok(owner.to_owned())).unwrap(),reply["user"]["userId"]);
 }
}

#[cfg(test)]
mod read_wait_trace_tests {
 use super::*;
 #[test]
 fn read_wait_trace_never_serializes_action_values_or_errors() {
  let secret="DO_NOT_LOG_fixture_user_token_query_or_payload";
  let mut trace=ReadTrace::configured("TEST_REFERENCE",true,false);
  let answer:Result<Value,String>=trace.step("request",||Err(secret.to_owned()));
  assert_eq!(answer,Err(secret.to_owned()));
  trace.finish(answer.is_ok());
  let row=trace.record().unwrap();
  assert_eq!(row["kind"],"COUPLED_READ_TIMING_V1");
  assert_eq!(row["scope"],"TEST_REFERENCE");
  assert_eq!(row["success"],false);
  assert_eq!(row["phases"][0]["stage"],"request");
  assert!(!row.to_string().contains(secret));
  let object=row.as_object().unwrap();
  assert_eq!(object.len(),8);
  for key in ["kind","id","thread","scope","startedMs","totalMs","success","phases"]{assert!(object.contains_key(key));}
 }
 #[test]
 fn disabled_read_wait_trace_keeps_return_and_no_measurements() {
  let mut trace=ReadTrace::configured("TEST_REFERENCE",false,false);
  let source=json!({"user":"opaque","body":[1,2,3]});
  let mut called=0;
  let answer=trace.step("lookup",||{called+=1;Ok::<_,String>(source.clone())});
  assert_eq!(answer.unwrap(),source);assert_eq!(called,1);
  trace.finish(true);assert!(trace.record().is_none());
 }
 #[test]
 fn read_wait_trace_stages_are_monotonic_and_transparent() {
  let mut trace=ReadTrace::configured("TEST_REFERENCE",true,false);
  assert_eq!(trace.step("lease",||17),17);
  assert_eq!(trace.step("response",||Err::<(),_>("EXPECTED")),Err("EXPECTED"));
  trace.finish(false);
  let row=trace.record().unwrap();let phases=row["phases"].as_array().unwrap();
  assert_eq!(phases.len(),2);
  let first=&phases[0];let second=&phases[1];
  assert!(first["startMs"].as_f64().unwrap()>=row["startedMs"].as_f64().unwrap());
  assert!(second["startMs"].as_f64().unwrap()>=first["startMs"].as_f64().unwrap()+first["durationMs"].as_f64().unwrap());
  assert!(row["totalMs"].as_f64().unwrap()>=second["startMs"].as_f64().unwrap()-row["startedMs"].as_f64().unwrap()+second["durationMs"].as_f64().unwrap());
 }
 #[test]
 fn diagnostics_keep_owner_lock_and_stale_epoch_rejection() {
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let access=AccountAccess::new();let mut called=0;
  let failed=access.with_owner(&db,1,|_|{called+=1;Ok(())});
  assert_eq!(failed,Err("ACCOUNT_STALE_OPERATION".into()));assert_eq!(called,0);
  let accepted=access.with_owner(&db,0,|owner|{
   assert_eq!(owner,"LOCAL");assert!(access.state.try_lock().is_err());Ok(37)
  });
  assert_eq!(accepted,Ok(37));assert!(access.state.try_lock().is_ok());
 }
}

#[tauri::command]
pub async fn read_knowledge_export_source(app:tauri::AppHandle, account_epoch:u64, article_id:String)->Result<Value,String>{
 if article_id.is_empty()||article_id.len()>64||!article_id.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-') {
  return Err("ACCOUNT_ENDPOINT_REFUSED".into());
 }
 command(app,move|app,_|{
  let account=app.state::<std::sync::Arc<AccountAccess>>();
  let (epoch,owner,client)=account.lease()?;
  if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let value=account.request(&client,reqwest::Method::GET,
    &format!("/api/v2/knowledge/export/{article_id}"),None,&[])?;
  account.with_lease(epoch,&owner,||Ok(value))
 }).await
}

#[tauri::command]
pub async fn read_member_knowledge_articles(app:tauri::AppHandle,account_epoch:u64)->Result<Value,String>{
 command(app,move|app,_|{
  let account=app.state::<std::sync::Arc<AccountAccess>>();let (epoch,owner,client)=account.lease()?;
  if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let value=account.request(&client,reqwest::Method::GET,"/api/v2/knowledge/member-articles",None,&[])?;
  account.with_lease(epoch,&owner,||Ok(value))
 }).await
}

#[tauri::command]
pub async fn read_member_knowledge_image(app:tauri::AppHandle,account_epoch:u64,article_id:String,article_version:u64,size:String)->Result<tauri::ipc::Response,String>{
 command(app,move|app,_|{
  let account=app.state::<std::sync::Arc<AccountAccess>>();let (epoch,owner,client)=account.lease()?;
  if epoch!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
  let value=account.request(&client,reqwest::Method::GET,&format!("/api/v2/knowledge/member-image/{article_id}/{article_version}/{size}"),None,&[])?;
  let encoded=value["contentBase64"].as_str().filter(|s|s.len()<=1_398_104).ok_or("KNOWLEDGE_IMAGE_INVALID")?;
  use base64::Engine as _;use sha2::{Digest,Sha256};
  let bytes=base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_|"KNOWLEDGE_IMAGE_INVALID")?;
  if bytes.len()>1024*1024||!bytes.starts_with(b"\xff\xd8\xff")||value["sha256"].as_str()!=Some(format!("{:x}",Sha256::digest(&bytes)).as_str()) {return Err("KNOWLEDGE_IMAGE_INVALID".into());}
  account.with_lease(epoch,&owner,||Ok(tauri::ipc::Response::new(bytes)))
 }).await
}

pub(crate) fn member_demo_media(app:&tauri::AppHandle,expected_epoch:u64,id:&str,version:u64,relative:&str)->Result<Option<(Vec<u8>,String)>,String>{
 let account=app.state::<std::sync::Arc<AccountAccess>>();let(epoch,owner,client)=account.lease()?;
 if epoch!=expected_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
 let kind=match relative{"runtime/runtime.js"=>"script","runtime/runtime.css"=>"style",_ if relative.starts_with("visual-v62/")=>"access",_=>"document"};
 let value=account.request(&client,reqwest::Method::GET,&format!("/api/v2/knowledge/member-demo/{id}/{version}/{kind}"),None,&[])?;
 account.with_lease(epoch,&owner,||Ok(()))?;
 if kind=="access"{return Ok(None);}
 if kind=="document"&&value["declaredPath"].as_str().and_then(|p|p.strip_prefix("/knowledge-v2/"))!=Some(relative){return Err("KNOWLEDGE_MEDIA_VERSION_MISMATCH".into());}
 let encoded=value["contentBase64"].as_str().filter(|v|v.len()<=4*1024*1024).ok_or("KNOWLEDGE_MEDIA_INVALID")?;
 use base64::Engine as _;use sha2::{Digest,Sha256};
 let bytes=base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_|"KNOWLEDGE_MEDIA_INVALID")?;
 if bytes.len()>3*1024*1024||value["byteLength"].as_u64()!=Some(bytes.len()as u64)||value["sha256"].as_str()!=Some(format!("{:x}",Sha256::digest(&bytes)).as_str()){return Err("KNOWLEDGE_MEDIA_INVALID".into());}
 let expected=match kind{"document"=>"text/html","script"=>"text/javascript","style"=>"text/css",_=>return Err("KNOWLEDGE_MEDIA_INVALID".into())};
 let mime=value["mime"].as_str().filter(|m|*m==expected).ok_or("KNOWLEDGE_MEDIA_INVALID")?.to_string();
 account.with_lease(epoch,&owner,||Ok(Some((bytes,mime))))
}
