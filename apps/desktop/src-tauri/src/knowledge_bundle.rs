use serde_json::{Value,json};
/// The free articles: compiled in, or brought by the installer of a website.
fn bytes()->&'static [u8]{
 static BYTES:std::sync::OnceLock<Vec<u8>>=std::sync::OnceLock::new();
 BYTES.get_or_init(||crate::site_content::installed_file("knowledge-basic.json")
  .filter(|bytes|serde_json::from_slice(bytes).is_ok_and(|value|crate::knowledge_bundle_contract::validate(&value).is_ok()))
  .unwrap_or_else(||include_bytes!(concat!(env!("OUT_DIR"),"/knowledge-basic.json")).to_vec()))
}
pub(crate) fn enabled()->bool{!bytes().is_empty()}
pub(crate) fn source_sha()->Option<String>{use sha2::{Digest,Sha256};enabled().then(||format!("{:x}",Sha256::digest(bytes())))}
pub(crate) fn basic()->Result<Option<Value>,String>{
 if !enabled(){return Ok(None);}
 let value:Value=serde_json::from_slice(bytes()).map_err(|_|"KNOWLEDGE_BUNDLE_INVALID")?;
 crate::knowledge_bundle_contract::validate(&value)?;Ok(Some(value))
}
fn public_projection(mut snapshot:Value)->Value{
 let mut readable=std::collections::HashSet::new();
 for card in snapshot["cards"].as_array_mut().unwrap(){
  if card["visibility"]=="GUEST"{readable.insert(card["id"].as_str().unwrap().to_string());continue;}
  card["canRead"]=json!(false);card["layers"]=json!([]);card["sources"]=json!([]);card["externalSource"]=Value::Null;card["sourceVersion"]=Value::Null;
  if let Some(row)=card.as_object_mut(){row.remove("coverImage");row.remove("visualReferences");}
  if let Some(reader)=card["reader"].as_object_mut(){reader.retain(|key,_|matches!(key.as_str(),"order"|"thumbnail"));}
 }
 snapshot["retrieval"].as_array_mut().unwrap().retain(|row|row["id"].as_str().is_some_and(|id|readable.contains(id)));
 snapshot["audience"]=json!("GUEST");snapshot
}
pub(crate) fn public()->Result<Option<Value>,String>{Ok(basic()?.map(public_projection))}
#[cfg(test)]mod tests{
 use super::*;
 #[test]
 #[ignore="requires the approved R81 basic input"]
 fn compiled_r81_basic_and_guest_counts_are_distinct(){
  let basic=basic().unwrap().unwrap();let public=public().unwrap().unwrap();
  assert_eq!(basic["cards"].as_array().unwrap().len(),192);
  assert_eq!(basic["cards"].as_array().unwrap().iter().filter(|card|card["layers"].as_array().is_some_and(|v|!v.is_empty())).count(),192);
  assert_eq!(public["cards"].as_array().unwrap().iter().filter(|card|card["layers"].as_array().is_some_and(|v|!v.is_empty())).count(),33);
 }
 #[test]fn guest_bundle_never_projects_login_body_sources_or_original_image(){
  let value=json!({"schemaVersion":1,"revision":81,"categories":[],"cards":[{"id":"G","visibility":"GUEST","layers":[{"text":"free"}]},{"id":"L","visibility":"LOGIN","canRead":true,"layers":[{"text":"signed-in"}],"sources":[{"title":"private"}],"coverImage":"private","reader":{"thumbnail":"public","image":"private"}}],"retrieval":[{"id":"L","excerpts":[{"text":"private"}]}]});
  let public=public_projection(value);assert_eq!(public["cards"][1]["layers"],json!([]));assert!(public["cards"][1]["coverImage"].is_null());assert!(public["cards"][1]["reader"]["image"].is_null());assert_eq!(public["retrieval"],json!([]));
 }
 #[test]fn member_content_cannot_enter_the_basic_bundle(){
  let mut value=json!({"schemaVersion":1,"revision":1,"categories":[],"cards":[{"id":"M","version":1,"visibility":"MEMBER","canRead":false,"layers":[],"sources":[],"externalSource":null}],"retrieval":[]});
  assert!(crate::knowledge_bundle_contract::validate(&value).is_ok());value["cards"][0]["layers"]=json!([{"text":"paid"}]);assert!(crate::knowledge_bundle_contract::validate(&value).is_err());
 }
 #[test]fn bundled_identity_visibility_and_retrieval_version_are_unambiguous(){
  let base=json!({"schemaVersion":1,"revision":1,"categories":[],"cards":[{"id":"A","version":1,"visibility":"LOGIN"}],"retrieval":[{"id":"A","version":1}]});
  assert!(crate::knowledge_bundle_contract::validate(&base).is_ok());
  let mut duplicate=base.clone();duplicate["cards"].as_array_mut().unwrap().push(json!({"id":"A","version":2,"visibility":"MEMBER","canRead":false,"layers":[],"sources":[]}));assert!(crate::knowledge_bundle_contract::validate(&duplicate).is_err());
  let mut typed=base.clone();typed["cards"][0]["visibility"]=json!(true);assert!(crate::knowledge_bundle_contract::validate(&typed).is_err());
  let mut stale=base.clone();stale["retrieval"][0]["version"]=json!(2);assert!(crate::knowledge_bundle_contract::validate(&stale).is_err());
 }
}
