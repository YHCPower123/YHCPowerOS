//! Geometry provenance only. Never changes a weather observation, reference or cache.
use serde_json::{Value,json};

const RECORDS:&str=include_str!("../../shared/government-seat-coordinates.v1.json");
const METHOD:&str="VERIFIED_GOVERNMENT_SEAT_COORDINATES_V1";
const UNAVAILABLE:&str="WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE";
fn point(value:&Value)->Option<[f64;2]>{
 let a=value.as_array().filter(|a|a.len()==2)?;
 let lat=a[0].as_f64().filter(|x|x.is_finite()&&(-90.0..=90.0).contains(x))?;
 let lon=a[1].as_f64().filter(|x|x.is_finite()&&(-180.0..=180.0).contains(x))?;Some([lat,lon])
}
fn text(value:&Value)->Option<&str>{value.as_str().filter(|s|!s.trim().is_empty())}

pub(crate) fn government_seat(metadata:&Value)->Result<Option<Value>,String>{
 if !matches!(metadata["level"].as_str(),Some("CITY"|"PROVINCE")){return Ok(None);}
 let data:Value=serde_json::from_str(RECORDS).map_err(|_|"WEATHER_COORDINATE_REGISTRY_INVALID")?;
 if data["schemaVersion"]!=1||data["methodVersion"]!=METHOD{return Err("WEATHER_COORDINATE_REGISTRY_INVALID".into());}
 let records=data["records"].as_array().ok_or("WEATHER_COORDINATE_REGISTRY_INVALID")?;
 let matches:Vec<_>=records.iter().filter(|row|row["countryCode"]==metadata["countryCode"]&&row["regionObjectId"]==metadata["regionObjectId"]&&row["regionLevel"]==metadata["level"]).collect();
 if matches.is_empty(){return Ok(None);}if matches.len()!=1{return Err("WEATHER_COORDINATE_REGISTRY_INVALID".into());}
 let row=matches[0];point(&row["coordinates"]).ok_or("WEATHER_COORDINATE_REGISTRY_INVALID")?;
 if row["methodVersion"]!=METHOD||row["coordinateSystem"]!="WGS84"||text(&row["recordId"]).is_none()||text(&row["seatName"]).is_none()
  ||text(&row["pointScope"]).is_none()||text(&row["attribution"]).is_none()||row["sources"].as_array().is_none_or(|r|r.is_empty()){
  return Err("WEATHER_COORDINATE_REGISTRY_INVALID".into());
 }
 Ok(Some(row.clone()))
}
pub(crate) fn resolve(metadata:&Value)->Result<Value,String>{
 if !metadata["coordinates"].is_null(){
  let [lat,lon]=point(&metadata["coordinates"]).ok_or("WEATHER_COORDINATES_INVALID")?;
  let source=text(&metadata["coordinateSource"]).ok_or("WEATHER_COORDINATES_INVALID")?;
  return Ok(json!({"kind":"RESOURCE","latitudeDeg":lat,"longitudeDeg":lon,"coordinateSource":source,"coordinateVersion":metadata["resourceVersion"]}));
 }
 let row=government_seat(metadata)?.ok_or(UNAVAILABLE)?;
 let [lat,lon]=point(&row["coordinates"]).ok_or("WEATHER_COORDINATE_REGISTRY_INVALID")?;
 let source=text(&row["coordinateSource"]).ok_or("WEATHER_COORDINATE_REGISTRY_INVALID")?;
 let version=crate::weather_resource::sha(&serde_json::to_vec(&row).map_err(|_|"WEATHER_COORDINATE_REGISTRY_INVALID")?);
 Ok(json!({"kind":"GOVERNMENT_SEAT","latitudeDeg":lat,"longitudeDeg":lon,"coordinateSource":source,"coordinateVersion":version,"governmentSeat":row}))
}
pub(crate) fn project(metadata:&Value,reference:&crate::weather_resource::ResourceReference)->Result<Value,String>{
 let mut result=resolve(metadata)?;result["sequenceReference"]=serde_json::to_value(reference).map_err(|_|"WEATHER_COORDINATES_INVALID")?;Ok(result)
}

#[cfg(test)] mod tests{
 use super::*;
 #[test] fn verified_seat_mapping_does_not_depend_on_missing_resource_coordinates(){
  let metadata=json!({"countryCode":"CN","regionObjectId":"34b73c75-559b-5810-bedc-d455366112ba","level":"CITY","coordinates":[23.0,113.0],"coordinateSource":"SYNTHETIC_VALID_RESOURCE","resourceVersion":"a".repeat(64)});
  assert_eq!(resolve(&metadata).unwrap()["kind"],"RESOURCE");
  assert_eq!(government_seat(&metadata).unwrap().unwrap()["seatName"],"南城街道");
  let mut unrelated=metadata.clone();unrelated["regionObjectId"]=json!("unrelated-region");
  assert!(government_seat(&unrelated).unwrap().is_none());
 }
 #[test] fn zhongshan_city_keeps_its_series_and_uses_verified_seat_only_if_missing(){
  let mut city=json!({"countryCode":"CN","regionObjectId":"1bd58b71-c969-518a-9ffe-29c032cc163a","level":"CITY","coordinates":null,"resourceVersion":"f".repeat(64)});
  let selected=resolve(&city).unwrap();
  assert_eq!(selected["kind"],"GOVERNMENT_SEAT");
  assert_eq!(selected["governmentSeat"]["seatName"],"东区街道");
  assert_eq!(selected["governmentSeat"]["geonames"]["parentADM2"],"1784313");
  assert_eq!(selected["latitudeDeg"],22.51694);
  assert_eq!(selected["longitudeDeg"],113.40426);
  assert_eq!(selected["coordinateVersion"].as_str().unwrap().len(),64);
  let mut county=city.clone();
  county["level"]=json!("COUNTY");
  county["regionObjectId"]=json!("43a6624e-2c9b-5f72-9a89-9c16f304b897");
  assert_eq!(resolve(&county).unwrap_err(),UNAVAILABLE);
  city["coordinates"]=json!([22.5,113.4]);
  city["coordinateSource"]=json!("VALID_RESOURCE");
  assert_eq!(resolve(&city).unwrap()["kind"],"RESOURCE");
 }
}
