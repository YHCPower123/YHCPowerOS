//! Model preview-default replicas. Personal and project values are not installed here.
use rusqlite::{Connection,OptionalExtension,TransactionBehavior,params};
use serde_json::{json,Value};
const SAFE:i64=9_007_199_254_740_991;
fn invalid()->String{"SIMULATION_DEFAULTS_RESPONSE_INVALID".into()}
#[cfg(test)]mod household_voltage_tests{
 use super::*;
 #[test]fn household_voltage_is_explicit_strict_and_roundtrips(){
  for voltage in ["110","220","380"]{
   let row=json!({"modelCode":"PV","revision":1,"defaults":{"householdVoltageV":voltage},"threshold":null});
   assert!(validate(&row,"PV").is_ok());
  }
  for voltage in [json!("230"),json!("0.22"),json!(220),json!("")]{
   let row=json!({"modelCode":"PV","revision":1,"defaults":{"householdVoltageV":voltage},"threshold":null});
   assert!(validate(&row,"PV").is_err());
  }
 }
}
#[cfg(test)]mod diesel_tests {
 use super::*;
 #[test]fn diesel_explicit_simulation_rating_and_assumption_remain_closed_and_typed(){
  let good=json!({"modelCode":"DIESEL","revision":7,"defaults":{"equipmentProfiles":{"DG":{"configurationVersion":"V2","ratedPowerKw":"30"}},"sceneProfiles":{"S":{"noOutageAssumption":true}}},"threshold":null});
  assert!(validate(&good,"DIESEL").is_ok());
  for d in [json!({"equipmentProfiles":{"DG":{"ratedPowerKw":"0"}}}),json!({"sceneProfiles":{"S":{"noOutageAssumption":"true"}}}),json!({"sceneProfiles":{"S":{"userConfirmedNoOutage":true}}})]{let mut bad=good.clone();bad["defaults"]=d;assert!(validate(&bad,"DIESEL").is_err());}
 }
 #[test]fn diesel_defaults_keep_nulls_and_reject_unapproved_inventory_or_ranges(){
  let good=json!({"modelCode":"DIESEL","revision":0,"defaults":{"strategy":"EMERGENCY_BACKUP","fuelSupplyMode":"CONTINUOUS","equipmentProfiles":{"test":{"configurationVersion":"v1","fuelSlopeLPerKwh":null}}},"threshold":null});assert!(validate(&good,"DIESEL").is_ok());
  for d in [json!({"initialFuelLiters":"100"}),json!({"equipmentProfiles":{"test":{"fuelSlopeLPerKwh":"0"}}}),json!({"sceneProfiles":{"s":{"initialOnlineUnits":-1}}}),json!({"equipmentProfiles":{"p":{"minStableLoadRatio":"0.9","maxOutputRatio":"0.8"}}})]{let mut bad=good.clone();bad["defaults"]=d;assert!(validate(&bad,"DIESEL").is_err());}
 }
}
fn exact(value:&Value,names:&[&str])->bool{value.as_object().is_some_and(|map|map.len()==names.len()&&names.iter().all(|key|map.contains_key(*key)))}
// Fixed decimal strings are compared without float parsing, rounding or overflow.
fn decimal(value:&Value)->Result<(String,String),String>{
 let value=value.as_str().filter(|text|text.len()<=160).ok_or_else(invalid)?;let pieces:Vec<_>=value.split('.').collect();
 if pieces.is_empty()||pieces.len()>2||pieces[0].is_empty()||pieces[0].len()>30||!pieces[0].bytes().all(|b|b.is_ascii_digit())
  ||pieces.len()==2&&(pieces[1].is_empty()||pieces[1].len()>24||!pieces[1].bytes().all(|b|b.is_ascii_digit())){return Err(invalid());}
 let whole=pieces[0].trim_start_matches('0');let fraction=format!("{:0<24}",pieces.get(1).copied().unwrap_or(""));
 Ok((if whole.is_empty(){"0"}else{whole}.into(),fraction))
}
fn compare(left:&(String,String),right:&(String,String))->std::cmp::Ordering{left.0.len().cmp(&right.0.len()).then(left.0.cmp(&right.0)).then(left.1.cmp(&right.1))}
fn upper(value:&(String,String),limit:u16)->bool{compare(value,&(limit.to_string(),"0".repeat(24))).is_le()}
fn zero(value:&(String,String))->bool{value.0=="0"&&value.1.bytes().all(|b|b==b'0')}
fn charging_defaults(defaults:&serde_json::Map<String,Value>)->Result<(),String>{
 for(key,value)in defaults{
  if key=="economicProfiles"{economic_profiles(value)?;continue;}
  if !["strategy","auxiliaryEnabled","auxiliaryPowerKw","importLimitKw","connectionSource","sceneProfiles","equipmentProfiles"].contains(&key.as_str()){return Err(invalid());}
  if value.is_null(){continue;}
  match key.as_str(){
   "strategy"=>{if !matches!(value.as_str(),Some("IMMEDIATE"|"LOW_PRICE_FIRST"|"PEAK_SHAVING")){return Err(invalid());}},
   "auxiliaryEnabled"=>{if !value.is_boolean(){return Err(invalid());}},
   "connectionSource"=>{if !value.as_str().is_some_and(|s|s.chars().count()<=1000){return Err(invalid());}},
   "importLimitKw"|"auxiliaryPowerKw"=>{decimal(value)?;},
   _=>{for(id,profile)in value.as_object().ok_or_else(invalid)?{
    if id.is_empty()||id.chars().count()>160||key=="equipmentProfiles"&&!["SUPER","FAST","SLOW"].contains(&id.as_str()){return Err(invalid());}
    let scene=["source","kind","count","ratedPowerKw","powerSide","areaPerEquipmentM2","averageDailySessions","averageDailySessionsPerPile","averageRequestedEnergyKwhPerSession","weekdayDemandWeights","weekendDemandWeights","weekdayAvailability","weekendAvailability"];
    let equipment=["source","equivalentEfficiency","effectivePowerRatio","availability"];
    for(field,v)in profile.as_object().ok_or_else(invalid)?{
     if !(if key=="equipmentProfiles"{&equipment[..]}else{&scene[..]}).contains(&field.as_str()){return Err(invalid());}
     if v.is_null(){continue;}
     if field=="source"{if !v.as_str().is_some_and(|s|s.chars().count()<=1000){return Err(invalid());}continue;}
     if field=="kind"{if !matches!(v.as_str(),Some("SUPER"|"FAST"|"SLOW")){return Err(invalid());}continue;}
     if field=="powerSide"{if !matches!(v.as_str(),Some("GRID"|"BATTERY")){return Err(invalid());}continue;}
     if field=="count"{if !v.as_u64().is_some_and(|n|n<=SAFE as u64){return Err(invalid());}continue;}
     if field=="ratedPowerKw"{if zero(&decimal(v)?){return Err(invalid());}continue;}
     if field.starts_with("weekday")||field.starts_with("weekend"){
      let values=v.as_array().filter(|v|v.len()==24).ok_or_else(invalid)?;let mut sum=0u128;let unit=10u128.pow(24);
      for entry in values{let n=decimal(entry)?;if !upper(&n,1){return Err(invalid());}sum+=n.0.parse::<u128>().map_err(|_|invalid())?*unit+n.1.parse::<u128>().map_err(|_|invalid())?;}
      if field.ends_with("Weights")&&sum!=unit{return Err(invalid());}
     }else{let n=decimal(v)?;if key=="equipmentProfiles"&&(!upper(&n,1)||field=="equivalentEfficiency"&&zero(&n)){return Err(invalid());}}
    }
   }}
  }
 }
 Ok(())
}
fn diesel_defaults(defaults:&serde_json::Map<String,Value>)->Result<(),String>{
 for(key,value)in defaults{
  if key=="economicProfiles"{economic_profiles(value)?;continue;}
  if !["strategy","fuelSupplyMode","equipmentProfiles","sceneProfiles"].contains(&key.as_str()){return Err(invalid());}if value.is_null(){continue;}
  if key=="strategy"{if !matches!(value.as_str(),Some("EMERGENCY_BACKUP"|"PEAK_SHAVING")){return Err(invalid());}continue;}
  if key=="fuelSupplyMode"{if value!="CONTINUOUS"{return Err(invalid());}continue;}
  for(id,p)in value.as_object().ok_or_else(invalid)?{
   if id.is_empty()||id.chars().count()>160{return Err(invalid());}
   let equipment=["source","configurationVersion","ratedPowerKw","minStableLoadRatio","maxOutputRatio","capacityDerateFactor","availabilityFactor","reserveRatio","fuelSlopeLPerKwh","fuelInterceptLPerHourPerOnlineUnit","startupFuelLPerStart"];
   let scene=["source","noOutageAssumption","criticalLoadRatio","peakShavingLimitKw","initialOnlineUnits"];
   for(field,v)in p.as_object().ok_or_else(invalid)?{
    if !(if key=="equipmentProfiles"{&equipment[..]}else{&scene[..]}).contains(&field.as_str()){return Err(invalid());}if v.is_null(){continue;}
    if field=="source"||field=="configurationVersion"{if !v.as_str().is_some_and(|s|s.chars().count()<=if field=="source"{1000}else{160}&&(field=="source"||!s.is_empty())){return Err(invalid());}continue;}
    if field=="initialOnlineUnits"{if !v.as_i64().is_some_and(|n|(0..=SAFE).contains(&n)){return Err(invalid());}continue;}
    if field=="noOutageAssumption"{if !v.is_boolean(){return Err(invalid());}continue;}
    let n=decimal(v)?;
    if ["minStableLoadRatio","maxOutputRatio","capacityDerateFactor","availabilityFactor","reserveRatio","criticalLoadRatio"].contains(&field.as_str())&&!upper(&n,1){return Err(invalid());}
    if ["ratedPowerKw","minStableLoadRatio","maxOutputRatio","fuelSlopeLPerKwh"].contains(&field.as_str())&&zero(&n){return Err(invalid());}
   }
   if !p["minStableLoadRatio"].is_null()&&!p["maxOutputRatio"].is_null()&&compare(&decimal(&p["minStableLoadRatio"] )?,&decimal(&p["maxOutputRatio"])?).is_gt(){return Err(invalid());}
  }
 }Ok(())
}
fn economic_node(path:&str,value:&Value)->Result<(),String>{
 if path=="source"{if value.is_null()||value.as_str().is_some_and(|s|s.chars().count()<=1000){return Ok(());}return Err(invalid());}
 match path{
  "carbon.sourceMode"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("PROVINCE"|"EXPLICIT")){return Err(invalid());}}
  "carbon.emissionFactorKgCo2PerKwh"|"carbon.priceCnyPerTonne"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "financing.loanRatio"|"financing.annualInterestRate"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "financing.constructionMonths"=>{if value.is_null(){return Ok(());}if !value.as_u64().is_some_and(|n|n<=9999){return Err(invalid());}}
  "financing.loanYears"|"projection.operatingYears"=>{if value.is_null(){return Ok(());}if !value.as_u64().is_some_and(|n|(1..=9999).contains(&n)){return Err(invalid());}}
  "financing.repaymentMode"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("EQUAL_PRINCIPAL"|"ANNUITY")){return Err(invalid());}}
  "income.auxiliaryIncomeTreatment"|"income.capacityIncomeTreatment"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("ACTUAL"|"POTENTIAL")){return Err(invalid());}}
  "income.storageCooperationMode"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("AUTO"|"RENEWABLE_PAIRING"|"FIXED_PRICE"|"EMC"|"SELF_INVESTMENT")){return Err(invalid());}}
  "income.demandResponseAnnualCount"=>{if value.is_null(){return Ok(());}if !value.as_u64().is_some_and(|n|n<=9999){return Err(invalid());}}
  "income.settlementMode"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("FIXED_PRICE"|"EMC"|"SELF_INVESTMENT")){return Err(invalid());}}
  "income.fixedPriceCnyPerKwh"=>{if value.is_null(){return Ok(());}let s=value.as_str().ok_or_else(invalid)?;decimal(&json!(s.strip_prefix('-').unwrap_or(s)))?;}
  "income.emcOwnerRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "income.investorThirdPartyRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "income.ownerThirdPartyRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "income.electricityChargeCnyPerKwh"=>{if value.is_null(){return Ok(());}let s=value.as_str().ok_or_else(invalid)?;decimal(&json!(s.strip_prefix('-').unwrap_or(s)))?;}
  "income.serviceFeeCnyPerKwh"|"income.serviceFeeSharpPeakCnyPerKwh"|"income.serviceFeePeakCnyPerKwh"|"income.serviceFeeValleyCnyPerKwh"|"income.serviceFeeDeepValleyCnyPerKwh"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "income.dieselSaleEnabled"=>{if value.is_null(){return Ok(());}if !value.is_boolean(){return Err(invalid());}}
  "income.dieselSaleCnyPerKwh"=>{if value.is_null(){return Ok(());}let s=value.as_str().ok_or_else(invalid)?;decimal(&json!(s.strip_prefix('-').unwrap_or(s)))?;}
  "income.mechanismEnabled"=>{if value.is_null(){return Ok(());}if !value.is_boolean(){return Err(invalid());}}
  "expense.investmentMode"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("LEGACY_TOTAL"|"THREE_PART")){return Err(invalid());}}
  "expense.engineeringCnyPerUnit"|"expense.designCnyPerUnit"|"expense.serviceCnyPerUnit"|"expense.constructionCnyPerUnit"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.operationCnyPerUnitYear"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.annualFixedCny"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.rentAreaM2"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.rentCnyPerM2Year"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.rentFreeYears"=>{if value.is_null(){return Ok(());}if !value.as_u64().is_some_and(|n|(0..=9999).contains(&n)){return Err(invalid());}}
  "expense.fuelPriceCnyPerL"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.replacementCny"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.disposalCny"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "expense.insuranceRatio"|"expense.managementRatio"|"expense.residualRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.smallEnterprise"=>{if value.is_null(){return Ok(());}if !value.is_boolean(){return Err(invalid());}}
  "taxParameters.materialTaxInclusive"|"taxParameters.engineeringTaxInclusive"|"taxParameters.designServiceTaxInclusive"=>{if value.is_null(){return Ok(());}if !value.is_boolean(){return Err(invalid());}}
  "taxParameters.materialInputVatRatio"|"taxParameters.engineeringInputVatRatio"|"taxParameters.designServiceInputVatRatio"|"taxParameters.constructionInputVatRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.buildingAreaM2"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "taxParameters.landAreaM2"=>{if value.is_null(){return Ok(());}decimal(value)?;}
  "taxParameters.depreciationYears"=>{if value.is_null(){return Ok(());}if !value.as_u64().is_some_and(|n|(1..=9999).contains(&n)){return Err(invalid());}}
  "taxParameters.annualMapping"=>{if value.is_null(){return Ok(());}if !matches!(value.as_str(),Some("FIRST_YEAR")){return Err(invalid());}}
  "taxParameters.pricesTaxInclusive"=>{if value.is_null(){return Ok(());}if !value.is_boolean(){return Err(invalid());}}
  "taxParameters.tiers.LOW.vatRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.localEducationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.cityConstructionRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.educationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.propertyRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.landUseRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.LOW.incomeTaxRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.vatRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.localEducationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.cityConstructionRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.educationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.propertyRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.landUseRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.MIDDLE.incomeTaxRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.vatRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.localEducationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.cityConstructionRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.educationRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.propertyRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.landUseRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "taxParameters.tiers.HIGH.incomeTaxRatio"=>{if value.is_null(){return Ok(());}if !upper(&decimal(value)?,1){return Err(invalid());}}
  "projection"|"carbon"|"income"|"expense"|"financing"|"taxParameters"|"taxParameters.tiers"|"taxParameters.tiers.LOW"|"taxParameters.tiers.MIDDLE"|"taxParameters.tiers.HIGH"=>{if value.is_null(){return Ok(());}for(key,v)in value.as_object().ok_or_else(invalid)?{economic_node(&format!("{path}.{key}"),v)?;}},
  _=>return Err(invalid()),
 }Ok(())
}
fn economic_profiles(value:&Value)->Result<(),String>{
 if value.is_null(){return Ok(());}for(kind,profile)in value.as_object().ok_or_else(invalid)?{
 if !matches!(kind.as_str(),"RESIDENTIAL"|"COMMERCIAL_INDUSTRIAL"|"UTILITY_SCALE"){return Err(invalid());}
 for(key,v)in profile.as_object().ok_or_else(invalid)?{economic_node(key,v)?;}
 if profile["income"]["settlementMode"]=="SELF_INVESTMENT"{
 let mut sum=0u128;let scale=10u128.pow(24);
 for key in ["investorThirdPartyRatio","ownerThirdPartyRatio"]{let v=&profile["income"][key];if !v.is_null(){let n=decimal(v)?;if !upper(&n,1){return Err(invalid());}sum+=n.0.parse::<u128>().map_err(|_|invalid())?*scale+n.1.parse::<u128>().map_err(|_|invalid())?;}}
 if sum>scale{return Err(invalid());}
 }}Ok(())
}
#[cfg(test)]mod carbon_tests{
 use super::*;
 #[test]fn nullable_carbon_defaults_are_strict(){
  assert!(economic_profiles(&json!({"RESIDENTIAL":{"carbon":{"sourceMode":"PROVINCE","emissionFactorKgCo2PerKwh":null,"priceCnyPerTonne":"0"}}})).is_ok());
  for v in [json!({"sourceMode":"AUTO"}),json!({"emissionFactorKgCo2PerKwh":"-1"}),json!({"priceCnyPerTonne":1}),json!({"extra":null})]{
   assert!(economic_profiles(&json!({"RESIDENTIAL":{"carbon":v}})).is_err());
  }
 }
}

#[cfg(test)]
#[test]
fn three_part_defaults_strict_nullable_and_legacy_retained(){
 let v=json!({"RESIDENTIAL":{"expense":{"investmentMode":"THREE_PART","constructionCnyPerUnit":"2","engineeringCnyPerUnit":"0","designCnyPerUnit":null,"serviceCnyPerUnit":"0.1"},"taxParameters":{"materialTaxInclusive":true,"materialInputVatRatio":"0.13","engineeringTaxInclusive":false,"engineeringInputVatRatio":"0.09","designServiceTaxInclusive":null,"designServiceInputVatRatio":null}}});
 assert!(economic_profiles(&v).is_ok());
 let mut bad=v.clone();bad["RESIDENTIAL"]["taxParameters"]["materialInputVatRatio"]=json!("1.01");assert!(economic_profiles(&bad).is_err());
 bad=v.clone();bad["RESIDENTIAL"]["expense"]["investmentMode"]=json!("BOTH");assert!(economic_profiles(&bad).is_err());
}

pub(crate) fn validate(value:&Value,model:&str)->Result<(),String>{
 if !matches!(model,"PV"|"STORAGE"|"WIND"|"CHARGING"|"DIESEL")||!exact(value,&["modelCode","revision","defaults","threshold"])||value["modelCode"]!=model||!value["revision"].as_i64().is_some_and(|n|(0..=SAFE).contains(&n))||value.to_string().len()>if model=="CHARGING"{65_536}else{16_384}{return Err(invalid());}
 let defaults=value["defaults"].as_object().ok_or_else(invalid)?;
 if model=="DIESEL"{if !value["threshold"].is_null(){return Err(invalid());}return diesel_defaults(defaults);}
 if model=="CHARGING"{if !value["threshold"].is_null(){return Err(invalid());}return charging_defaults(defaults);}
 let pv=["roof","availableAreaM2","ratedCapacityKva","safetyRatio","areaUtilizationRatio","projectionFactor","totalEfficiencyRatio","installationMode","tiltDeg","azimuthDeg","groundAlbedo","modulesPerString","dcLengthM","acLengthM","powerFactor","householdVoltageV"];
 let storage=["chargingStrategy","ratedCapacityKva","safetyRatio","minSoc","maxSoc","initialSoc","soh","chargeEfficiency","dischargeEfficiency","dischargeLoadReserveKw","minimumSpreadMode","minimumSpreadCnyPerKwh","equipmentOverrides","operatingYears","replacementMode","sohThreshold","confidenceRatio"];
 let wind=["ratedCapacityKva","safetyRatio","generationUtilizationRatio","formalProfiles"];
 for(key,field)in defaults{
  if key=="economicProfiles"{economic_profiles(field)?;continue;}
  if !(match model{"PV"=>&pv[..],"WIND"=>&wind[..],_=>&storage[..]}).contains(&key.as_str()){return Err(invalid());}if field.is_null(){continue;}
  match key.as_str(){
   "householdVoltageV"=>{if !matches!(field.as_str(),Some("110"|"220"|"380")){return Err(invalid());}},
   "formalProfiles"=>{for(kind,profile)in field.as_object().ok_or_else(invalid)?{
    if !["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"].contains(&kind.as_str()){return Err(invalid());}
    for(name,v)in profile.as_object().ok_or_else(invalid)?{
     if !["generationUtilizationRatio","operatingYears","annualDegradationRatio","confidenceRatio"].contains(&name.as_str()){return Err(invalid());}
     if v.is_null(){continue;}
     if name=="operatingYears"{if !v.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=4&&s.as_bytes()[0]!=b'0'&&s.bytes().all(|b|b.is_ascii_digit())){return Err(invalid());}}
     else{let n=decimal(v)?;if !upper(&n,1)||name=="generationUtilizationRatio"&&zero(&n)||name=="annualDegradationRatio"&&compare(&n,&("1".into(),"0".repeat(24))).is_ge(){return Err(invalid());}}
    }
   }},
   "operatingYears"=>{if !field.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=4&&s.as_bytes()[0]!=b'0'&&s.bytes().all(|b|b.is_ascii_digit())){return Err(invalid());}},
   "chargingStrategy"=>{if !matches!(field.as_str(),Some("AUTO"|"RENEWABLE_FIRST"|"ARBITRAGE_FIRST"|"VPP_FIRST")){return Err(invalid());}},
   "replacementMode"=>{if !matches!(field.as_str(),Some("SOH_THRESHOLD"|"CUMULATIVE_EFC")){return Err(invalid());}},
   "sohThreshold"|"confidenceRatio"=>{let n=decimal(field)?;if !upper(&n,1)||key=="sohThreshold"&&zero(&n){return Err(invalid());}},
   "roof"=>{if !matches!(field.as_str(),Some("FLAT"|"SLOPED"|"COLOR_STEEL")){return Err(invalid());}},
   "installationMode"=>{if !matches!(field.as_str(),Some("CUSTOM"|"FLAT"|"BALANCED"|"ROOF")){return Err(invalid());}},
   "minimumSpreadMode"=>{if !matches!(field.as_str(),Some("REFERENCE_RATIO"|"EXPLICIT_AMOUNT")){return Err(invalid());}},
   "equipmentOverrides"=>{for(name,entry)in field.as_object().ok_or_else(invalid)?{
    if !["ratedEnergyKwh","ratedChargePowerKw","ratedDischargePowerKw"].contains(&name.as_str()){return Err(invalid());}if entry.is_null(){continue;}
    match entry["mode"].as_str(){Some("PRODUCT") if exact(entry,&["mode"])=>{},Some("PREVIEW_OVERRIDE") if exact(entry,&["mode","value"])=>{if !entry["value"].is_null(){decimal(&entry["value"])?;}},_=>return Err(invalid())}
   }},
   "modulesPerString"=>{if !field.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=30&&s.as_bytes()[0]!=b'0'&&s.bytes().all(|b|b.is_ascii_digit())){return Err(invalid());}},
   _=>{let n=decimal(field)?;
    if ["safetyRatio","areaUtilizationRatio","totalEfficiencyRatio","powerFactor","soh","chargeEfficiency","dischargeEfficiency","generationUtilizationRatio"].contains(&key.as_str())&&(zero(&n)||!upper(&n,1)){return Err(invalid());}
    if ["groundAlbedo","minSoc","maxSoc","initialSoc"].contains(&key.as_str())&&!upper(&n,1){return Err(invalid());}
    if ["availableAreaM2","ratedCapacityKva","projectionFactor"].contains(&key.as_str())&&zero(&n){return Err(invalid());}
    if key=="tiltDeg"&&!upper(&n,180)||key=="azimuthDeg"&&!upper(&n,360){return Err(invalid());}
   }
  }
 }
 if model!="STORAGE"{if !value["threshold"].is_null(){return Err(invalid());}}
 else{
  crate::storage_threshold_settings::validate_default(&value["threshold"])?;
  if defaults.contains_key("minimumSpreadCnyPerKwh")&&value["defaults"]["minimumSpreadMode"]!="EXPLICIT_AMOUNT"||value["defaults"]["minimumSpreadMode"]=="EXPLICIT_AMOUNT"&&!defaults.contains_key("minimumSpreadCnyPerKwh"){return Err(invalid());}
  if let(Some(min),Some(max))=(defaults.get("minSoc").filter(|v|!v.is_null()),defaults.get("maxSoc").filter(|v|!v.is_null())){if !compare(&decimal(min)?,&decimal(max)?).is_lt(){return Err(invalid());}}
 }
 Ok(())
}
fn read_profile(db:&Connection,model:&str)->Result<Option<Value>,String>{
 if !matches!(model,"PV"|"STORAGE"|"WIND"|"CHARGING"|"DIESEL"){return Err(invalid());}
 let row:Option<(i64,String)>=db.query_row("SELECT revision,defaults_json FROM platform_simulation_preview_default WHERE model_code=?1",[model],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|_|"SIMULATION_DEFAULTS_LOCAL_READ_FAILED")?;
 row.map(|(revision,raw)|{if raw.len()>if model=="CHARGING"{65_536}else{16_384}{return Err(invalid());}let defaults:Value=serde_json::from_str(&raw).map_err(|_|invalid())?;Ok(json!({"modelCode":model,"revision":revision,"defaults":defaults,"threshold":null}))}).transpose()
}
pub(crate) fn read(db:&Connection,model:&str)->Result<Value,String>{
 // Both owner reads observe one SQLite snapshot, including concurrent legacy updates.
 let tx=db.unchecked_transaction().map_err(|_|"SIMULATION_DEFAULTS_LOCAL_READ_FAILED")?;
 let value=match read_profile(&tx,model)?{None=>Value::Null,Some(mut value)=>{
  if model=="STORAGE"{value["threshold"]=crate::storage_threshold_settings::read_default(&tx)?.ok_or("SIMULATION_DEFAULTS_LOCAL_READ_FAILED")?;}
  validate(&value,model)?;value
 }};tx.commit().map_err(|_|"SIMULATION_DEFAULTS_LOCAL_READ_FAILED")?;Ok(value)
}
pub(crate) fn install(db:&mut Connection,record:&Value)->Result<(),String>{
 let model=record["modelCode"].as_str().ok_or_else(invalid)?;validate(record,model)?;
 let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_|"SIMULATION_DEFAULTS_LOCAL_SAVE_FAILED")?;
 if let Some(previous)=read_profile(&tx,model)?{let old=previous["revision"].as_i64().ok_or_else(invalid)?;let next=record["revision"].as_i64().unwrap();
  if next<old||next==old&&record["defaults"]!=previous["defaults"]{return Err("SIMULATION_DEFAULTS_REVISION_CONFLICT".into());}}
 if model=="STORAGE"{crate::storage_threshold_settings::save_default_in_transaction(&tx,&record["threshold"])?;}
 tx.execute("INSERT INTO platform_simulation_preview_default(model_code,revision,defaults_json) VALUES(?1,?2,?3) ON CONFLICT(model_code) DO UPDATE SET revision=excluded.revision,defaults_json=excluded.defaults_json",params![model,record["revision"].as_i64().unwrap(),record["defaults"].to_string()]).map_err(|_|"SIMULATION_DEFAULTS_LOCAL_SAVE_FAILED")?;
 tx.commit().map_err(|_|"SIMULATION_DEFAULTS_LOCAL_SAVE_FAILED")?;Ok(())
}
fn current_account_read(path:&std::path::Path,account:&crate::product_account::AccountAccess,epoch:u64,read:impl FnOnce()->Result<Value,String>)->Result<Value,String>{
 let check=crate::working_draft::open_initialized_database(path)?;account.read_reference(&check,epoch,read)
}
use tauri::Manager;
#[tauri::command]
pub async fn read_simulation_preview_defaults(window:tauri::Window,app:tauri::AppHandle,account_epoch:u64,country_code:String,model_code:String,refresh:bool,sample_project_id:Option<String>)->Result<Value,String>{
 let _activity=crate::software_update::enter_operation()?;let path=app.state::<crate::LocalStorePath>().0.clone();
 let sample=crate::bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?;
 tauri::async_runtime::spawn_blocking(move||{
  if sample{return read(&crate::working_draft::open_initialized_database(&path)?,&model_code);}
  current_account_read(&path,&app.state::<std::sync::Arc<crate::product_account::AccountAccess>>(),account_epoch,||{
   app.try_state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>().ok_or("CATALOG_READ_AUTHORIZATION_REQUIRED")?.simulation_preview_defaults_cached(&path,&country_code,&model_code,refresh)
  })
 }).await.map_err(|_|"SIMULATION_DEFAULTS_TASK_FAILED")?
}

#[cfg(test)]mod tests{
 use super::*;

 #[test]fn current_defaults_account_read_does_not_block_status_and_rejects_account_change(){
  use std::sync::{Arc,mpsc};use std::time::Duration;
  let root=std::env::temp_dir().join(format!("yhc-defaults-account-read-{}",uuid::Uuid::new_v4()));std::fs::create_dir(&root).unwrap();
  let path=root.join("fixture.sqlite3");drop(crate::working_draft::open_database(&path).unwrap());
  let account=Arc::new(crate::product_account::AccountAccess::new());let shared=account.clone();let target=path.clone();
  let(entered_tx,entered_rx)=mpsc::channel();let(release_tx,release_rx)=mpsc::channel();
  let reader=std::thread::spawn(move||current_account_read(&target,&shared,0,||{entered_tx.send(()).unwrap();release_rx.recv_timeout(Duration::from_secs(10)).unwrap();Ok(json!({"synthetic":"CURRENT_DEFAULT"}))}));
  entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
  let(status_tx,status_rx)=mpsc::channel();let checked=account.clone();let status_path=path.clone();
  let status=std::thread::spawn(move||{let db=crate::working_draft::open_initialized_database(&status_path).unwrap();status_tx.send(checked.logout(&db)).unwrap();});
  let changed=status_rx.recv_timeout(Duration::from_secs(1)).ok();
  release_tx.send(()).unwrap();let result=reader.join().unwrap();status.join().unwrap();
  std::fs::remove_dir_all(root).unwrap();
  assert!(changed.is_some(),"default network read must not block account logout/status");
  assert_eq!(result.unwrap_err(),"ACCOUNT_STALE_OPERATION");
 }
 #[test]fn charging_financial_years_roundtrip_and_reject_invalid(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let v=json!({"modelCode":"CHARGING","revision":1,"threshold":null,"defaults":{"economicProfiles":{
   "RESIDENTIAL":{"projection":{"operatingYears":null}},"COMMERCIAL_INDUSTRIAL":{"projection":{"operatingYears":12}},"UTILITY_SCALE":{"projection":{"operatingYears":25}}
  }}});
  install(&mut db,&v).unwrap();assert_eq!(read(&db,"CHARGING").unwrap(),v);
  for bad in [json!(0),json!(-1),json!(1.5),json!(true),json!("12"),json!(10000)]{
   let mut candidate=v.clone();candidate["defaults"]["economicProfiles"]["RESIDENTIAL"]["projection"]["operatingYears"]=bad;
   assert!(validate(&candidate,"CHARGING").is_err());assert_eq!(read(&db,"CHARGING").unwrap(),v);
  }
  let mut unknown=v.clone();unknown["defaults"]["economicProfiles"]["RESIDENTIAL"]["projection"]["growth"]="0.1".into();
  assert!(validate(&unknown,"CHARGING").is_err());
 }
 #[test]fn financing_defaults_roundtrip_and_strict_validation(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  for model in ["PV","WIND","STORAGE","CHARGING","DIESEL"]{
   let mut v=json!({"modelCode":model,"revision":2,"defaults":{"economicProfiles":{
    "RESIDENTIAL":{"financing":{"loanRatio":"0.8","loanYears":5,"annualInterestRate":"0.038","repaymentMode":"EQUAL_PRINCIPAL"}},
    "COMMERCIAL_INDUSTRIAL":{"financing":{"loanRatio":"0","loanYears":null,"annualInterestRate":"0","repaymentMode":"ANNUITY"}},
    "UTILITY_SCALE":{"financing":null}
   }},"threshold":null});
   if model=="STORAGE"{v["threshold"]=json!({"revision":1,"defaultRatio":"0.3"});}
   install(&mut db,&v).unwrap();assert_eq!(read(&db,model).unwrap(),v);
   for bad in [json!({"loanRatio":"1.01"}),json!({"loanYears":0}),json!({"loanYears":true}),
    json!({"annualInterestRate":0.038}),json!({"repaymentMode":"OTHER"}),json!({"unknown":"1"})]{
    let mut invalid=v.clone();invalid["defaults"]["economicProfiles"]["RESIDENTIAL"]["financing"]=bad;
    assert!(validate(&invalid,model).is_err());assert_eq!(read(&db,model).unwrap(),v);
   }
  }
 }
 #[test]fn economic_defaults_three_types_roundtrip_without_physical_overwrites(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  for model in ["PV","WIND","STORAGE","CHARGING","DIESEL"]{
   let mut v=json!({"modelCode":model,"revision":1,"defaults":{"economicProfiles":{}},"threshold":null});
   if model=="STORAGE"{v["threshold"]=json!({"revision":1,"defaultRatio":"0.3"});}
   for kind in ["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"]{
    v["defaults"]["economicProfiles"][kind]=json!({"income":{"fixedPriceCnyPerKwh":"-0.123456789012345678901234"},"expense":{"annualFixedCny":"0","fuelPriceCnyPerL":null},"taxParameters":{"pricesTaxInclusive":true,"tiers":{"LOW":{"vatRatio":"0.06"}}}});
   }
   install(&mut db,&v).unwrap();assert_eq!(read(&db,model).unwrap(),v);
   let mut bad=v.clone();bad["defaults"]["economicProfiles"]["RESIDENTIAL"]["expense"]["fuelPriceCnyPerL"]=json!("-1");
   assert!(validate(&bad,model).is_err());assert_eq!(read(&db,model).unwrap(),v);
   let mut unknown=v.clone();unknown["defaults"]["economicProfiles"]["RESIDENTIAL"]["taxParameters"]["unapproved"]=json!("1");assert!(validate(&unknown,model).is_err());
  }
 }
 #[test]fn charging_defaults_preserve_missing_fields_and_reject_invalid_curves(){
  let v=json!({"modelCode":"CHARGING","revision":1,"defaults":{"strategy":"IMMEDIATE","auxiliaryEnabled":false,"importLimitKw":null,"sceneProfiles":{"scene-test":{"weekdayDemandWeights":null,"source":"TEST_ONLY"}},"equipmentProfiles":{"SLOW":{"equivalentEfficiency":null}}},"threshold":null});
  validate(&v,"CHARGING").unwrap();
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  install(&mut db,&v).unwrap();assert_eq!(read(&db,"CHARGING").unwrap(),v);
  for d in [json!({"strategy":"OTHER"}),json!({"auxiliaryEnabled":0}),json!({"sceneProfiles":{"x":{"weekdayDemandWeights":vec!["0";24]}}}),json!({"equipmentProfiles":{"FAST":{"equivalentEfficiency":"0"}}}),json!({"equipmentProfiles":{"FAST":{"availability":"1.000000000000000000000001"}}})]{
   let mut bad=v.clone();bad["defaults"]=d;assert!(validate(&bad,"CHARGING").is_err());
  }
  assert!(read(&db,"PV").unwrap().is_null());
 }
 #[test]fn wind_formal_profiles_roundtrip_preserves_sizing_and_rejects_invalid(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  let v=json!({"modelCode":"WIND","revision":1,"defaults":{"ratedCapacityKva":"630","formalProfiles":{"RESIDENTIAL":{"generationUtilizationRatio":"0.8","annualDegradationRatio":"0.007","operatingYears":"25","confidenceRatio":"0.95"},"COMMERCIAL_INDUSTRIAL":{"annualDegradationRatio":"0.005"},"UTILITY_SCALE":{"annualDegradationRatio":"0.005"}}},"threshold":null});
  install(&mut db,&v).unwrap();assert_eq!(read(&db,"WIND").unwrap(),v);
  for(key,value)in [("operatingYears","0"),("confidenceRatio","1.01"),("annualDegradationRatio","1"),("generationUtilizationRatio","0"),("price","1")]{
   let mut bad=v.clone();bad["defaults"]["formalProfiles"]["RESIDENTIAL"][key]=json!(value);assert!(validate(&bad,"WIND").is_err());
  }assert_eq!(read(&db,"WIND").unwrap(),v);assert!(read(&db,"PV").unwrap().is_null());
 }
 #[test]fn formal_lifecycle_defaults_preserve_exact_fields_and_reject_invalid_values(){
  let v=json!({"modelCode":"STORAGE","revision":1,"defaults":{"operatingYears":"25","replacementMode":"SOH_THRESHOLD","sohThreshold":"0.8","confidenceRatio":"0.95"},"threshold":{"revision":1,"defaultRatio":"0.3"}});
  validate(&v,"STORAGE").unwrap();
  for(k,n)in [("operatingYears","0"),("operatingYears","1.5"),("replacementMode","UNKNOWN"),("sohThreshold","0"),("confidenceRatio","1.01")]{
   let mut bad=v.clone();bad["defaults"][k]=json!(n);assert!(validate(&bad,"STORAGE").is_err());
  }
 }
 #[test]fn wind_preview_default_validation_is_separate_from_storage_and_product_facts(){
  let value=json!({"modelCode":"WIND","revision":1,"defaults":{"ratedCapacityKva":"630","safetyRatio":"0.9","generationUtilizationRatio":"0.8"},"threshold":null});
  validate(&value,"WIND").expect("Approved WIND default model is missing");
  for(key,bad)in [("generationUtilizationRatio",json!("1.01")),("generationUtilizationRatio",json!("٠.٨")),("safetyRatio",json!("0")),("regionObjectId",json!("somewhere")),("energy",json!("100")),("load",json!([])),("result",json!({})),("ratedPowerKw",json!("100")),("influenceFactor",json!("1"))]{
   let mut wrong=value.clone();wrong["defaults"][key]=bad;assert!(validate(&wrong,"WIND").is_err(),"{key}");
  }
  let mut wrong=value.clone();wrong["threshold"]=json!({"revision":1,"defaultRatio":"0.3"});assert!(validate(&wrong,"WIND").is_err());
 }
 fn storage(revision:i64,threshold_revision:i64,ratio:&str)->Value{json!({"modelCode":"STORAGE","revision":revision,"defaults":{"minSoc":"0","maxSoc":"1","soh":"0.95","minimumSpreadMode":"EXPLICIT_AMOUNT","minimumSpreadCnyPerKwh":null,"equipmentOverrides":{"ratedEnergyKwh":{"mode":"PRODUCT"},"ratedChargePowerKw":{"mode":"PREVIEW_OVERRIDE","value":"0"}}},"threshold":{"revision":threshold_revision,"defaultRatio":ratio}})}
 #[test]fn simulation_defaults_real_file_reopen_preserves_zero_null_and_same_model_new_ratio(){
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("defaults.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();assert!(read(&db,"STORAGE").unwrap().is_null());
   install(&mut db,&storage(1,1,"0.6")).unwrap();install(&mut db,&storage(1,2,"0.3")).unwrap();
   let pv=json!({"modelCode":"PV","revision":1,"defaults":{"groundAlbedo":"0","tiltDeg":null,"roof":"FLAT"},"threshold":null});install(&mut db,&pv).unwrap();assert_eq!(read(&db,"PV").unwrap(),pv);}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"STORAGE").unwrap(),storage(1,2,"0.3"));
 }
 #[test]fn simulation_defaults_two_revision_conflicts_and_mid_install_fault_are_atomic(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();install(&mut db,&storage(2,2,"0.6")).unwrap();
  for record in [storage(1,3,"0.3"),storage(3,1,"0.3"),storage(2,2,"0.3")]{assert!(install(&mut db,&record).is_err());assert_eq!(read(&db,"STORAGE").unwrap(),storage(2,2,"0.6"));}
  let mut changed=storage(2,3,"0.3");changed["defaults"]["soh"]=json!("0.9");assert!(install(&mut db,&changed).is_err());
  db.execute_batch("CREATE TRIGGER test_fail_default_profile BEFORE UPDATE ON platform_simulation_preview_default BEGIN SELECT RAISE(ABORT,'TEST_AFTER_RATIO'); END;").unwrap();
  assert!(install(&mut db,&storage(3,3,"0.3")).is_err());assert_eq!(read(&db,"STORAGE").unwrap(),storage(2,2,"0.6"));
  assert_eq!(crate::storage_threshold_settings::read_default(&db).unwrap().unwrap(),json!({"revision":2,"defaultRatio":"0.6"}));
 }
 #[test]fn simulation_defaults_strict_payload_forbids_extra_truth_and_keeps_null_distinct(){
  let pv=json!({"modelCode":"PV","revision":0,"defaults":{},"threshold":null});validate(&pv,"PV").unwrap();validate(&storage(1,1,"0.3"),"STORAGE").unwrap();
  for(key,value)in [("country",json!("CN")),("fakeResult",json!(1)),("groundAlbedo",json!("1.01")),("tiltDeg",json!("180.000000000000000000000001")),("powerFactor",json!("0")),("ratedCapacityKva",json!("0")),("modulesPerString",json!("1.5")),("safetyRatio",json!(0.9))]{let mut invalid=pv.clone();invalid["defaults"][key]=value;assert!(validate(&invalid,"PV").is_err(),"{key}");}
  let mut invalid=storage(1,1,"0.3");invalid["defaults"]["defaultRatio"]=json!("0.3");assert!(validate(&invalid,"STORAGE").is_err());
  invalid=storage(1,1,"0.3");invalid["defaults"]["minimumSpreadMode"]=json!("REFERENCE_RATIO");assert!(validate(&invalid,"STORAGE").is_err());
 }
 #[test]fn simulation_defaults_migration_idempotent_empty_and_down_refuses_installed_values(){
  let mut db=Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version='000025_simulation_preview_defaults'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
  assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preview_default",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  let down=include_str!("../../../../database/sqlite/migrations/000025_simulation_preview_defaults.down.sql");db.execute_batch(down).unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();install(&mut db,&storage(1,1,"0.3")).unwrap();
  assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK;").unwrap();assert_eq!(read(&db,"STORAGE").unwrap(),storage(1,1,"0.3"));
 }
}

#[cfg(test)]mod annual_fee_ratio_tests{
 use super::*;
 #[test]fn approved_optional_fee_ratios_accept_all_models_types_and_preserve_payload(){
  for model in ["PV","WIND","STORAGE","CHARGING","DIESEL"]{
   let mut v=json!({"modelCode":model,"revision":1,"defaults":{"economicProfiles":{}},"threshold":null});
   if model=="STORAGE"{v["threshold"]=json!({"revision":1,"defaultRatio":"0.3"});}
   for kind in ["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"]{
    v["defaults"]["economicProfiles"][kind]=json!({"expense":{"insuranceRatio":"0.0015","managementRatio":"0.0002"}});
   }
   let before=v.clone();assert_eq!(validate(&v,model),Ok(()));assert_eq!(v,before);
   for field in ["insuranceRatio","managementRatio"]{
    for value in [json!(null),json!("0"),json!("1"),json!("0.123456789012345678901234")]{
     let mut boundary=v.clone();boundary["defaults"]["economicProfiles"]["RESIDENTIAL"]["expense"][field]=value;
     assert_eq!(validate(&boundary,model),Ok(()));
    }
   }
   let mut absent=v.clone();absent["defaults"]["economicProfiles"]=json!({"RESIDENTIAL":{"expense":{"annualFixedCny":"0"}}});assert!(validate(&absent,model).is_ok());
  }
 }
 #[test]fn fee_ratios_reject_invalid_values_and_unknown_fields(){
  for field in ["insuranceRatio","managementRatio"]{
   for value in [json!("-0.1"),json!("1.000000000000000000000001"),json!(0.0015),json!(true),json!("NaN"),json!("1e-3"),json!(""),json!("0.1234567890123456789012345")]{
    let mut v=json!({"modelCode":"PV","revision":1,"defaults":{"economicProfiles":{"COMMERCIAL_INDUSTRIAL":{"expense":{}}}},"threshold":null});
    v["defaults"]["economicProfiles"]["COMMERCIAL_INDUSTRIAL"]["expense"][field]=value;
    assert_eq!(validate(&v,"PV"),Err(invalid()));
   }
  }
  let v=json!({"modelCode":"PV","revision":1,"defaults":{"economicProfiles":{"COMMERCIAL_INDUSTRIAL":{"expense":{"unapprovedFeeRatio":"0.0015"}}}},"threshold":null});
  assert_eq!(validate(&v,"PV"),Err(invalid()));
 }
}

#[cfg(test)]mod construction_period_tests{use super::*;#[test]fn construction_months_closed_defaults(){for v in [serde_json::json!(null),serde_json::json!(0),serde_json::json!(6),serde_json::json!(9999)]{assert!(economic_node("financing.constructionMonths",&v).is_ok());}for v in [serde_json::json!(-1),serde_json::json!(true),serde_json::json!(1.5),serde_json::json!(10000),serde_json::json!("6")]{assert!(economic_node("financing.constructionMonths",&v).is_err());}}}

#[cfg(test)]mod charging_scene_recovery_tests{
 use super::*;
 #[test]fn ten_scene_presets_install_reopen_and_keep_exact_fee_and_area_values(){
  let scene=json!({"source":"假".repeat(1000),"kind":"FAST","count":2,"ratedPowerKw":"120","powerSide":"BATTERY","areaPerEquipmentM2":"45"});
  let mut scenes=serde_json::Map::new();for i in 0..10{scenes.insert(format!("SCENE{i}"),scene.clone());}
  let mut row=json!({"modelCode":"CHARGING","revision":5,"threshold":null,"defaults":{"sceneProfiles":scenes,"economicProfiles":{"COMMERCIAL_INDUSTRIAL":{"income":{"serviceFeeCnyPerKwh":"0.15","serviceFeeSharpPeakCnyPerKwh":"0.10","serviceFeePeakCnyPerKwh":"0.12","serviceFeeValleyCnyPerKwh":"0.18","serviceFeeDeepValleyCnyPerKwh":"0.20"},"expense":{"rentCnyPerM2Year":"9.6"}}}}});
  assert!(row.to_string().len()>16_384);validate(&row,"CHARGING").unwrap();
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("charging-scenes.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();install(&mut db,&row).unwrap();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"CHARGING").unwrap(),row);
  for(key,value)in [("kind",json!("OTHER")),("count",json!(1.5)),("ratedPowerKw",json!("0")),("powerSide",json!("OTHER")),("areaPerEquipmentM2",json!("-1"))]{let mut bad=row.clone();bad["defaults"]["sceneProfiles"]["SCENE0"][key]=value;assert!(validate(&bad,"CHARGING").is_err());}
  for i in 10..24{row["defaults"]["sceneProfiles"][format!("SCENE{i}")]=scene.clone();}
  assert!(validate(&row,"CHARGING").is_err());
 }
}

#[cfg(test)]mod charging_per_pile_tests{
 use super::*;
 #[test]fn charging_integrated_per_pile_defaults_install_reopen_without_replacing_legacy_totals(){
  let row=json!({"modelCode":"CHARGING","revision":17,"threshold":null,"defaults":{"sceneProfiles":{"S":{"averageDailySessions":"74.34","averageDailySessionsPerPile":"3.6","averageRequestedEnergyKwhPerSession":"18.9317"}}}});
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("per-pile.sqlite3");
  {let mut db=crate::working_draft::open_database(&path).unwrap();install(&mut db,&row).unwrap();}
  let db=crate::working_draft::open_initialized_database(&path).unwrap();assert_eq!(read(&db,"CHARGING").unwrap(),row);
  for value in [json!("-1"),json!(3.6),json!("bad"),json!("0.1234567890123456789012345")]{let mut bad=row.clone();bad["defaults"]["sceneProfiles"]["S"]["averageDailySessionsPerPile"]=value;assert!(validate(&bad,"CHARGING").is_err());}
 }
}
