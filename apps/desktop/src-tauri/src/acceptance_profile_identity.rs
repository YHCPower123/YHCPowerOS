//! Fixed acceptance identities only; no network, filesystem or credential reads.
#[derive(Clone,Copy,PartialEq,Eq)]
pub struct Profile {pub environment:&'static str,pub origin:&'static str,pub client:&'static str,pub credential:&'static str,pub identifier:&'static str}
impl Profile {
 pub fn named(name:&str)->Result<Self,String>{match name {
  "local"=>Ok(Self{environment:"local",origin:"http://127.0.0.1:18205",client:"desktop-local-acceptance",credential:"accept-20261003-local-desktop",identifier:"com.yhcpoweros.rebuild.loopback.local"}),
  "staging"=>Ok(Self{environment:"staging",origin:"http://localhost:18302",client:"desktop-staging-acceptance",credential:"accept-20261003-staging-desktop",identifier:"com.yhcpoweros.rebuild.loopback.staging"}),
  "local-knowledge"=>Ok(Self{environment:"local",origin:"http://127.0.0.1:18458",client:"desktop-local-knowledge-acceptance",credential:"accept-20261003-local-knowledge-desktop",identifier:"com.yhcpoweros.rebuild.loopback.local.knowledge"}),
  _=>Err("LOOPBACK_PROFILE_REFUSED".into())}}
 pub fn acceptance_key(self)->Result<&'static str,String>{
  for key in ["local","staging","local-knowledge"] {if Self::named(key).is_ok_and(|p|p==self){return Ok(key);}}
  Err("LOOPBACK_PROFILE_REFUSED".into())
 }
 pub fn admin_client_id(self)->Result<String,String>{Ok(format!("admin-{}-acceptance",self.acceptance_key()?))}
 pub fn admin_credential_id(self)->Result<String,String>{Ok(format!("accept-20261003-{}-admin",self.acceptance_key()?))}
 pub fn session_marker(self)->Result<String,String>{Ok(format!("YHC LOOPBACK {} SESSION v1\n",self.acceptance_key()?))}
 pub fn wechat_vault_key(self)->Result<&'static str,String>{
  if self.client=="desktop-product" {
   if let Some(site)=crate::site::current() {return Ok(site.vault_key);}
   return match self.environment {
   "staging" if self.identifier.contains(".installer-trial-")=>option_env!("YHC_DESKTOP_TRIAL_SIGN_IN").ok_or_else(||"ACCOUNT_ENDPOINT_REFUSED".into()),
   "staging"=>Ok("YHCPowerOS:Desktop:WeChat:v1:product:staging"),
   "production"=>Ok("YHCPowerOS:Desktop:WeChat:v1:product:production"),_=>Err("ACCOUNT_ENDPOINT_REFUSED".into())};}
  match self.acceptance_key()? {
   "local"=>Ok("YHCPowerOS:Desktop:WeChat:v1:local:127.0.0.1:18205"),
   "staging"=>Ok("YHCPowerOS:Desktop:WeChat:v1:staging:localhost:18302"),
   "local-knowledge"=>Ok("YHCPowerOS:Desktop:WeChat:v1:local-knowledge:127.0.0.1:18458"),_=>Err("ACCOUNT_ENDPOINT_REFUSED".into())}
 }
}

#[cfg(test)]
mod tests {
 use super::Profile;
 #[test]fn knowledge_identity_never_reuses_local_admin_marker_or_vault(){
  let local=Profile::named("local").unwrap();let isolated=Profile::named("local-knowledge").unwrap();
  assert_eq!(isolated.environment,"local");assert_eq!(isolated.origin,"http://127.0.0.1:18458");
  assert_eq!(isolated.admin_client_id().unwrap(),"admin-local-knowledge-acceptance");
  assert_eq!(isolated.admin_credential_id().unwrap(),"accept-20261003-local-knowledge-admin");
  assert_eq!(isolated.session_marker().unwrap(),"YHC LOOPBACK local-knowledge SESSION v1\n");
  assert_ne!(isolated.wechat_vault_key().unwrap(),local.wechat_vault_key().unwrap());
  assert_ne!(isolated.identifier,local.identifier);
 }
 #[test]fn original_local_staging_and_product_identity_stays_exact(){
  let local=Profile::named("local").unwrap();let staging=Profile::named("staging").unwrap();
  assert_eq!(local.session_marker().unwrap(),"YHC LOOPBACK local SESSION v1\n");
  assert_eq!(staging.admin_client_id().unwrap(),"admin-staging-acceptance");
  assert_eq!(local.wechat_vault_key().unwrap(),"YHCPowerOS:Desktop:WeChat:v1:local:127.0.0.1:18205");
  assert_eq!(staging.wechat_vault_key().unwrap(),"YHCPowerOS:Desktop:WeChat:v1:staging:localhost:18302");
  let product=Profile{environment:"production",origin:"https://yhcpower.com",client:"desktop-product",credential:"wechat-product-session",identifier:"com.yhcpoweros.product.production"};
  assert_eq!(product.wechat_vault_key().unwrap(),"YHCPowerOS:Desktop:WeChat:v1:product:production");
  let staging=Profile{environment:"staging",identifier:"com.yhcpoweros.product.staging",..product};
  assert_eq!(staging.wechat_vault_key().unwrap(),"YHCPowerOS:Desktop:WeChat:v1:product:staging");
  let trial=Profile{origin:"http://127.0.0.1:18480",identifier:"com.yhcpoweros.product.staging.installer-trial-18480",..staging};
  assert_ne!(trial.wechat_vault_key(),staging.wechat_vault_key());
 }
 #[test]fn mixed_knowledge_identity_is_refused_instead_of_falling_back_to_daily(){
  let isolated=Profile::named("local-knowledge").unwrap();
  let mixed=Profile{origin:"http://127.0.0.1:18205",..isolated};
  assert!(mixed.acceptance_key().is_err());assert!(mixed.wechat_vault_key().is_err());
 }
}
