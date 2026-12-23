//! Shared build/runtime guard for the free basic release, not a membership grant.
use serde_json::Value;
pub fn projection_fingerprint(snapshot:&Value)->Result<String,String>{
 use sha2::{Digest,Sha256};
 fn canonical(value:Value)->Value{match value{Value::Object(map)=>{let mut rows:Vec<_>=map.into_iter().collect();rows.sort_by(|a,b|a.0.cmp(&b.0));Value::Object(rows.into_iter().map(|(key,value)|(key,canonical(value))).collect())},Value::Array(rows)=>Value::Array(rows.into_iter().map(canonical).collect()),v=>v}}
 let mut ids=std::collections::HashSet::new();let mut readable=std::collections::HashSet::new();let mut cards=Vec::new();
 for card in snapshot["cards"].as_array().ok_or("KNOWLEDGE_SNAPSHOT_INVALID")?{
  let id=card["id"].as_str().ok_or("KNOWLEDGE_SNAPSHOT_INVALID")?;let version=card["version"].as_u64().ok_or("KNOWLEDGE_SNAPSHOT_INVALID")?;
  if !ids.insert(id)||card.get("visibility").is_some_and(|v|!v.is_string())||card.get("canRead").is_some_and(|v|!v.is_boolean()){return Err("KNOWLEDGE_SNAPSHOT_INVALID".into());}
  let visibility=card["visibility"].as_str().unwrap_or("LOGIN");
  if !matches!(visibility,"GUEST"|"LOGIN")||card["canRead"]==false{continue;}
  let mut item=serde_json::Map::new();for key in ["id","version","title","categoryId","sourceVersion","kind","summary","layers","sources","externalSource","reader","coverImage","visualReferences"]{item.insert(key.into(),card.get(key).cloned().unwrap_or(Value::Null));}
  item.insert("visibility".into(),Value::String(visibility.into()));item.insert("canRead".into(),Value::Bool(true));cards.push(Value::Object(item));readable.insert((id,version));
 }
 cards.sort_by(|a,b|a["id"].as_str().cmp(&b["id"].as_str()));
 let mut retrieval=Vec::new();let mut retrieval_ids=std::collections::HashSet::new();
 for row in snapshot["retrieval"].as_array().ok_or("KNOWLEDGE_SNAPSHOT_INVALID")?{
  let key=row["id"].as_str().zip(row["version"].as_u64()).ok_or("KNOWLEDGE_SNAPSHOT_INVALID")?;
  if !readable.contains(&key)||!retrieval_ids.insert(key){return Err("KNOWLEDGE_SNAPSHOT_INVALID".into());}retrieval.push(row.clone());
 }
 retrieval.sort_by(|a,b|a["id"].as_str().cmp(&b["id"].as_str()));
 let bytes=serde_json::to_vec(&canonical(serde_json::json!({"cards":cards,"retrieval":retrieval}))).map_err(|_|"KNOWLEDGE_SNAPSHOT_INVALID")?;
 Ok(format!("{:x}",Sha256::digest(bytes)))
}
pub fn validate(snapshot:&Value)->Result<(),String>{
 if snapshot["schemaVersion"]!=1||!snapshot["revision"].as_u64().is_some_and(|v|v>0&&v<9_007_199_254_740_991)
  ||!["cards","categories","retrieval"].iter().all(|key|snapshot[*key].as_array().is_some_and(|v|v.len()<=1000)){
  return Err("KNOWLEDGE_BUNDLE_INVALID".into());
 }
 let mut readable=std::collections::HashSet::new();
 let mut identities=std::collections::HashSet::new();
 for card in snapshot["cards"].as_array().unwrap(){
  let id=card["id"].as_str().ok_or("KNOWLEDGE_BUNDLE_INVALID")?;
  let version=card["version"].as_u64().filter(|v|*v>0&&*v<9_007_199_254_740_991).ok_or("KNOWLEDGE_BUNDLE_INVALID")?;
  if !identities.insert(id)||card.get("visibility").is_some_and(|v|!v.is_string()){return Err("KNOWLEDGE_BUNDLE_INVALID".into());}
  match card["visibility"].as_str().unwrap_or("LOGIN"){
   "GUEST"|"LOGIN"=>{readable.insert((id,version));},
   "MEMBER"|"OEM"=>{
    if card["canRead"]!=false||!card["layers"].as_array().is_some_and(Vec::is_empty)
     ||!card["sources"].as_array().is_some_and(Vec::is_empty)||!card["externalSource"].is_null()
     ||!card["coverImage"].is_null()||card["visualReferences"].as_array().is_some_and(|v|!v.is_empty())
     ||card["reader"].as_object().is_some_and(|r|r.keys().any(|key|!matches!(key.as_str(),"order"|"thumbnail"))){return Err("KNOWLEDGE_BUNDLE_PREMIUM_BODY_REFUSED".into());}
   },
   _=>return Err("KNOWLEDGE_BUNDLE_INVALID".into())
  }
 }
 if snapshot["retrieval"].as_array().unwrap().iter().any(|r|!r["id"].as_str().zip(r["version"].as_u64()).is_some_and(|key|readable.contains(&key))){return Err("KNOWLEDGE_BUNDLE_PREMIUM_BODY_REFUSED".into());}
 Ok(())
}
