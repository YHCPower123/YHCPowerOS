use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{de::Error as _, Deserialize, Deserializer, Serialize};

const MIGRATION_000001: &str =
    include_str!("../../../../database/sqlite/migrations/000001_local_project_initial.up.sql");
const MIGRATION_000002: &str =
    include_str!("../../../../database/sqlite/migrations/000002_project_working_draft.up.sql");
const MIGRATION_000003: &str = include_str!(
    "../../../../database/sqlite/migrations/000003_local_working_draft_constraints.up.sql"
);
const MIGRATION_000004: &str =
    include_str!("../../../../database/sqlite/migrations/000004_platform_catalog_replica.up.sql");
const MIGRATION_000005: &str =
    include_str!("../../../../database/sqlite/migrations/000005_personal_price_library.up.sql");
const MIGRATION_000006: &str =
    include_str!("../../../../database/sqlite/migrations/000006_catalog_v2_relations.up.sql");
const MIGRATION_000007: &str =
    include_str!("../../../../database/sqlite/migrations/000007_catalog_v3_replica.up.sql");
const MIGRATION_000008: &str =
    include_str!("../../../../database/sqlite/migrations/000008_catalog_source_issues.up.sql");
const MIGRATION_000009: &str =
    include_str!("../../../../database/sqlite/migrations/000009_catalog_source_issues_repair.up.sql");

const MIGRATION_000010: &str = include_str!("../../../../database/sqlite/migrations/000010_catalog_business_projection.up.sql");
const MIGRATION_000011: &str = include_str!("../../../../database/sqlite/migrations/000011_residential_group_geo_scope.up.sql");

const MIGRATION_000012: &str = include_str!("../../../../database/sqlite/migrations/000012_weather_resource_cache.up.sql");
const MIGRATION_000013: &str = include_str!("../../../../database/sqlite/migrations/000013_project_load_initialization.up.sql");
const MIGRATION_000014: &str = include_str!("../../../../database/sqlite/migrations/000014_project_load_defaults.up.sql");
const MIGRATION_000015: &str = include_str!("../../../../database/sqlite/migrations/000015_project_meter_load_result.up.sql");
const MIGRATION_000016: &str = include_str!("../../../../database/sqlite/migrations/000016_project_load_monthly_multipliers.up.sql");
const MIGRATION_000017: &str = include_str!("../../../../database/sqlite/migrations/000017_personal_load_configuration.up.sql");
const MIGRATION_000018: &str = include_str!("../../../../database/sqlite/migrations/000018_spot_price.up.sql");
const MIGRATION_000019: &str = include_str!("../../../../database/sqlite/migrations/000019_spot_price_cache.up.sql");
const MIGRATION_000020: &str = include_str!("../../../../database/sqlite/migrations/000020_catalog_update_state.up.sql");
const MIGRATION_000021: &str = include_str!("../../../../database/sqlite/migrations/000021_product_catalog.up.sql");
const MIGRATION_000022: &str = include_str!("../../../../database/sqlite/migrations/000022_scene_methods.up.sql");
const MIGRATION_000023: &str = include_str!("../../../../database/sqlite/migrations/000023_storage_threshold_settings.up.sql");
const MIGRATION_000024: &str = include_str!("../../../../database/sqlite/migrations/000024_scene_configuration_private.up.sql");
const MIGRATION_000025: &str = include_str!("../../../../database/sqlite/migrations/000025_simulation_preview_defaults.up.sql");
const MIGRATION_000026: &str = include_str!("../../../../database/sqlite/migrations/000026_wind_parameters.up.sql");
const MIGRATION_000027: &str = include_str!("../../../../database/sqlite/migrations/000027_wind_preview_defaults.up.sql");
const MIGRATION_000028: &str = include_str!("../../../../database/sqlite/migrations/000028_simulation_presets.up.sql");
const MIGRATION_000029: &str = include_str!("../../../../database/sqlite/migrations/000029_charging_preview_defaults.up.sql");
const MIGRATION_000030: &str = include_str!("../../../../database/sqlite/migrations/000030_diesel_preview_defaults.up.sql");
const MIGRATION_000031: &str = include_str!("../../../../database/sqlite/migrations/000031_coupled_simulation_profile.up.sql");

#[cfg(test)]mod wind_migration_tests {
 use super::*;
 #[test]fn diesel_migration_keeps_all_four_default_rows_and_guards_down(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
  let down=include_str!("../../../../database/sqlite/migrations/000030_diesel_preview_defaults.down.sql");db.execute_batch(down).unwrap();
  for model in ["PV","STORAGE","WIND","CHARGING"]{db.execute("INSERT INTO platform_simulation_preview_default VALUES(?1,7,'{\"source\":null}')",[model]).unwrap();}
  let read=|db:&Connection|{let mut q=db.prepare("SELECT model_code,revision,defaults_json FROM platform_simulation_preview_default ORDER BY model_code").unwrap();q.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,String>(2)?))).unwrap().collect::<Result<Vec<_>,_>>().unwrap()};
  let before=read(&db);apply_migrations(&mut db).unwrap();apply_migrations(&mut db).unwrap();assert_eq!(read(&db),before);
  db.execute("INSERT INTO platform_simulation_preview_default VALUES('DIESEL',1,'{}')",[]).unwrap();assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK;").unwrap();assert_eq!(read(&db).len(),5);
 }
 #[test]fn charging_migration_keeps_bytes_and_refuses_nonempty_downgrade(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
  let down=include_str!("../../../../database/sqlite/migrations/000029_charging_preview_defaults.down.sql");
  db.execute_batch(down).unwrap();
  for model in ["PV","STORAGE","WIND"]{db.execute("INSERT INTO platform_simulation_preview_default VALUES(?1,7,'{\"source\":null}')",[model]).unwrap();}
  let read=|db:&Connection|{let mut q=db.prepare("SELECT model_code,revision,defaults_json FROM platform_simulation_preview_default ORDER BY model_code").unwrap();q.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,String>(2)?))).unwrap().collect::<Result<Vec<_>,_>>().unwrap()};
  let before=read(&db);apply_migrations(&mut db).unwrap();apply_migrations(&mut db).unwrap();assert_eq!(read(&db),before);
  db.execute("INSERT INTO platform_simulation_preview_default VALUES('CHARGING',1,'{}')",[]).unwrap();
  assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK;").unwrap();assert_eq!(read(&db).len(),4);
 }
 #[test]fn wind_migrations_register_and_keep_pv_storage_default_bytes_unchanged(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
  assert!(migration_applied(&db,"000026_wind_parameters").unwrap(),"Approved WIND local replica migration missing");
  assert!(migration_applied(&db,"000027_wind_preview_defaults").unwrap(),"Approved WIND defaults migration missing");
  let down=include_str!("../../../../database/sqlite/migrations/000027_wind_preview_defaults.down.sql");
  db.execute_batch(down).unwrap();
  db.execute("INSERT INTO platform_simulation_preview_default(model_code,revision,defaults_json) VALUES('PV',7,'{\"groundAlbedo\":\"0\",\"tiltDeg\":null}')",[]).unwrap();
  db.execute("INSERT INTO platform_simulation_preview_default(model_code,revision,defaults_json) VALUES('STORAGE',8,'{\"soh\":\"0.95\"}')",[]).unwrap();
  let read=|db:&Connection|{let mut query=db.prepare("SELECT model_code,revision,defaults_json FROM platform_simulation_preview_default ORDER BY model_code").unwrap();query.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,String>(2)?))).unwrap().collect::<Result<Vec<_>,_>>().unwrap()};
  let before=read(&db);apply_migrations(&mut db).unwrap();assert_eq!(read(&db),before);
  assert_eq!(db.query_row("SELECT count(*) FROM platform_wind_parameter",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  db.execute("INSERT INTO platform_simulation_preview_default(model_code,revision,defaults_json) VALUES('WIND',1,'{\"generationUtilizationRatio\":\"0.8\"}')",[]).unwrap();
  assert!(db.execute_batch(down).is_err());db.execute_batch("ROLLBACK;").unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preview_default WHERE model_code='WIND'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
 }
}

#[cfg(test)]mod pv_advanced_working_tests {
 use super::*;
 use serde_json::json;
 fn input()->serde_json::Value{json!({"countryCode":"CN","sceneId":"PV-TEST","installationMode":"CUSTOM",
  "tiltDeg":"0","azimuthDeg":"180","groundAlbedo":null,"modulesPerString":"20","dcLengthM":"0","acLengthM":null,
  "powerFactor":null,"dcCable":null,"acCable":null,"sceneMethods":{"countryCode":"CN","sceneId":"PV-TEST","revision":3,
   "configurationVersion":"11111111-1111-4111-8111-111111111111","configuration":{"methods":[],"pvGeneration":{
    "systemEfficiencyRatio":"0.82","firstYearLidRatio":"0","dcAcRatio":"1.3","balancedTiltDeg":"6","roofTiltDeg":"31"}}}})}
 #[test]fn pv_advanced_ordinary_save_reopens_project_and_separate_local_inputs_with_cas(){
  let directory=tempfile::tempdir().unwrap();let path=directory.path().join("pv-working.sqlite3");
  let mut db=open_database(&path).unwrap();let project=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let mut raw=serde_json::to_value(creation_country_draft("CN")).unwrap();raw["pvAdvanced"]=input();
  let content:DraftContent=serde_json::from_value(raw).expect("Missing optional PV advanced field");
  let saved=save_working_draft(&mut db,&project.project_id,None,&content).unwrap();
  let mut local=serde_json::to_value(creation_country_draft("CN")).unwrap();local["pvAdvanced"]=input();
  local["pvAdvanced"]["groundAlbedo"]=json!("0");local["pvAdvanced"]["modulesPerString"]=serde_json::Value::Null;
  let scratch=save_unassigned_content(&mut db,None,&serde_json::from_value(local).unwrap()).unwrap();drop(db);
  let mut db=open_initialized_database(&path).unwrap();
  assert_eq!(open_working_draft(&db,&project.project_id).unwrap().unwrap(),saved);
  assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(),scratch);
  assert_eq!(serde_json::to_value(&saved.content).unwrap()["pvAdvanced"]["sceneMethods"]["configuration"]["pvGeneration"]["firstYearLidRatio"],"0");
  let next=save_working_draft(&mut db,&project.project_id,Some(1),&content).unwrap();assert_eq!(next.revision,2);
  assert_eq!(save_working_draft(&mut db,&project.project_id,Some(1),&content).unwrap_err(),"DRAFT_REVISION_CONFLICT");
  assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(),scratch);
  let other=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  assert!(open_working_draft(&db,&other.project_id).unwrap().is_none());
 }
 #[test]fn pv_advanced_invalid_write_is_atomic_and_old_v4_never_backfills(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
  let old=creation_country_draft("CN");let old_json=serde_json::to_value(&old).unwrap();
  assert_eq!(decode_content(&old_json.to_string()).unwrap(),old);
  assert!(serde_json::to_value(&old).unwrap().get("pvAdvanced").is_none());
  let mut raw=old_json;raw["pvAdvanced"]=input();let content=serde_json::from_value(raw.clone()).expect("Missing optional PV advanced field");
  let saved=save_unassigned_content(&mut db,None,&content).unwrap();
  for(key,value)in [("countryCode",json!("VN")),("sceneId",json!("OTHER")),("installationMode",json!("GUESS")),
   ("tiltDeg",json!("180.000000000001")),("azimuthDeg",json!("360.000000000001")),("groundAlbedo",json!("1.000000000001")),
   ("powerFactor",json!("0")),("powerFactor",json!("1.000000000001")),("modulesPerString",json!("0")),
   ("modulesPerString",json!("1.5")),("dcLengthM",json!("-1")),("acLengthM",json!(0)),("fakeResult",json!(1)),
   ("dcCable",json!({"role":"PV_MODULE"}))]{
    let mut wrong=raw.clone();wrong["pvAdvanced"][key]=value;
    match serde_json::from_value::<DraftContent>(wrong){Ok(decoded)=>assert!(save_unassigned_content(&mut db,Some(1),&decoded).is_err()),Err(_)=>{}}
    assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(),saved);
  }
  for advanced in [serde_json::Value::Null,json!({})]{
    let mut wrong=raw.clone();wrong["pvAdvanced"]=advanced;
    match serde_json::from_value::<DraftContent>(wrong){Ok(decoded)=>assert!(save_unassigned_content(&mut db,Some(1),&decoded).is_err()),Err(_)=>{}}
    assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(),saved);
  }
 }
}

#[cfg(test)]mod storage_threshold_migration_tests {
 use super::*;
 #[test]fn storage_threshold_migration_registers_atomic_empty_personal_and_default_tables(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
  assert!(migration_applied(&db,"000023_storage_threshold_settings").unwrap(),"Missing approved storage threshold registration");
  assert_eq!(db.query_row("SELECT count(*) FROM platform_storage_threshold_default",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  assert_eq!(db.query_row("SELECT count(*) FROM personal_storage_threshold",[],|r|r.get::<_,i64>(0)).unwrap(),0);
  apply_migrations(&mut db).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM schema_migration WHERE version='000023_storage_threshold_settings'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
 }
 #[test]fn storage_threshold_project_exact_snapshot_file_reopen_and_invalid_write_are_atomic(){
  let temp=tempfile::tempdir().unwrap();let path=temp.path().join("project.sqlite3");
  let mut db=Connection::open(&path).unwrap();apply_migrations(&mut db).unwrap();let project=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let mut content=serde_json::to_value(creation_country_draft("CN")).unwrap();
  content["storageThreshold"]=serde_json::json!({"context":{"countryCode":"CN","provinceObjectId":"TEST-PROVINCE","priceAreaObjectId":"TEST-AREA","scopeType":"GLOBAL","ownerOemId":null,
   "dimensions":{"userCategory":"INDUSTRIAL_COMMERCIAL","userType":"REGULAR_AGENT","billingMode":"TWO_PART","voltageLevel":"1_10_KV","priceComponent":"TOTAL","taxIncluded":true}},
   "ratio":"0.6","amount":"0","reference":null,"defaultRevision":1,"lastAction":"AMOUNT"});
  let decoded:DraftContent=serde_json::from_value(content.clone()).expect("Missing approved optional project threshold field");
  let saved=save_working_draft(&mut db,&project.project_id,None,&decoded).unwrap();drop(db);
  let mut db=open_initialized_database(&path).unwrap();assert_eq!(open_working_draft(&db,&project.project_id).unwrap().unwrap(),saved);
  content["storageThreshold"]["context"]["countryCode"]=serde_json::json!("VN");
  let wrong:DraftContent=serde_json::from_value(content.clone()).unwrap();
  assert_eq!(save_working_draft(&mut db,&project.project_id,Some(saved.revision),&wrong).unwrap_err(),"DRAFT_STORAGE_THRESHOLD_CONTEXT_MISMATCH");
  assert_eq!(open_working_draft(&db,&project.project_id).unwrap().unwrap(),saved);
  content["storageThreshold"]["context"]["countryCode"]=serde_json::json!("CN");content["storageThreshold"]["amount"]=serde_json::json!("NaN");
  let invalid:DraftContent=serde_json::from_value(content).unwrap();assert!(save_working_draft(&mut db,&project.project_id,Some(saved.revision),&invalid).is_err());
  assert_eq!(open_working_draft(&db,&project.project_id).unwrap().unwrap(),saved);
 }
}

#[cfg(test)]
pub(crate) mod spot_cache_migration_tests {
    use super::*;
    #[test]
    fn spot_cache_migration_production_registration_is_complete_and_idempotent(){
        let mut db=Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db,"000018_spot_price").unwrap());
        assert!(migration_applied(&db,"000019_spot_price_cache").unwrap());
        let protected=protected_values(&db);
        apply_migrations(&mut db).unwrap();
        assert_eq!(protected_values(&db),protected);
        assert_eq!(db.query_row("SELECT count(*) FROM schema_migration",[],|r|r.get::<_,u32>(0)).unwrap(),23);
        assert_eq!(db.query_row("SELECT count(*) FROM pragma_table_info('platform_spot_month') WHERE name='scope_key'",[],|r|r.get::<_,u32>(0)).unwrap(),1);
    }
    // Fixtures use the same production registration; legacy cases reconstruct
    // the pre-cache platform tables without changing personal/project values.
    pub(crate) fn apply_fixture(db:&mut Connection)->Result<(),String>{
        apply_migrations(db)?;
        if !migration_applied(db,"000018_spot_price")?{execute_migration(db,MIGRATION_000018)?;}
        if !migration_applied(db,"000019_spot_price_cache")?{execute_migration(db,MIGRATION_000019)?;}
        Ok(())
    }
    fn legacy_database()->Connection {
        let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
        create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        if !migration_applied(&db,"000018_spot_price").unwrap(){execute_migration(&mut db,MIGRATION_000018).unwrap();}
        db.execute("INSERT INTO personal_spot_node(node_id,country_code,region_object_id,display_name,metadata_json) VALUES ('personal','CN','region','个人','{}')",[]).unwrap();
        if migration_applied(&db,"000019_spot_price_cache").unwrap(){
            db.execute_batch("DROP TABLE platform_spot_hour;DROP TABLE platform_spot_month;DROP TABLE platform_spot_navigation;DROP TABLE platform_spot_removed_node;DELETE FROM schema_migration WHERE version='000019_spot_price_cache';").unwrap();
            let old_platform=MIGRATION_000018.split("CREATE TABLE personal_spot_node").next().unwrap();
            db.execute_batch(&format!("{old_platform}\nCOMMIT;")).unwrap();
        }
        let cases:serde_json::Value=serde_json::from_str(include_str!("../../../../contracts/catalog/spot-price/v1/banding-cases.json")).unwrap();
        let fixture=&cases["packageFixture"];let record=&fixture["chunks"].as_object().unwrap().iter().find(|(name,_)|name.starts_with("realtime-")).unwrap().1["records"][0];
        let package=fixture["manifest"]["packageId"].as_str().unwrap();
        db.execute("INSERT INTO platform_catalog_package VALUES (?1,7,?2,'now',0)",params![package,fixture["manifest"].to_string()]).unwrap();
        for (index,kind) in ["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"].iter().enumerate(){
            db.execute("INSERT INTO platform_catalog_record(package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES (?1,?2,?3,?4,'protected-object','protected-category','1.0.0','PUBLISHED','2026-01-01',NULL,'{\"source\":\"protected\"}','{\"price\":0}')",params![package,kind,format!("protected-{index}"),index as i64]).unwrap();
        }
        let mut metadata=record.clone();metadata["data"].as_object_mut().unwrap().remove("hourly");
        db.execute("INSERT INTO platform_spot_month VALUES (?1,?2,?3,?4,?5,?6,?7)",params![package,record["data"]["nodeId"].as_str(),record["data"]["billingPeriod"].as_str(),record["release"]["releaseId"].as_str(),record["data"]["countryCode"].as_str(),record["data"]["regionObjectId"].as_str(),metadata.to_string()]).unwrap();
        for hour in record["data"]["hourly"].as_array().unwrap(){db.execute("INSERT INTO platform_spot_hour VALUES (?1,?2,?3,?4,?5)",params![package,record["data"]["nodeId"].as_str(),record["data"]["billingPeriod"].as_str(),hour["timestamp"].as_str(),hour.to_string()]).unwrap();}
        db
    }
    fn protected_values(db:&Connection)->Vec<(String,Vec<Vec<String>>)>{
        let tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'platform_spot_%' AND name<>'schema_migration' ORDER BY name").unwrap()
            .query_map([],|r|r.get::<_,String>(0)).unwrap().map(Result::unwrap).collect::<Vec<_>>();
        tables.into_iter().map(|table|{
            let mut statement=db.prepare(&format!("SELECT * FROM {table} ORDER BY rowid")).unwrap();let count=statement.column_count();
            let rows=statement.query_map([],|r|Ok((0..count).map(|i|format!("{:?}",r.get_ref(i).unwrap())).collect::<Vec<_>>())).unwrap().map(Result::unwrap).collect();
            (table,rows)
        }).collect()
    }
    #[test]
    fn spot_cache_migration_preserves_original_bytes_personal_and_projects(){
        let mut db=legacy_database();
        let original:String=db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get(0)).unwrap();
        let hours:String=db.query_row("SELECT json_group_array(payload_json) FROM (SELECT payload_json FROM platform_spot_hour ORDER BY timestamp)",[],|r|r.get(0)).unwrap();
        let protected=protected_values(&db);
        apply_fixture(&mut db).unwrap();apply_fixture(&mut db).unwrap();
        assert_eq!(protected_values(&db),protected);
        assert_eq!(db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get::<_,String>(0)).unwrap(),original);
        assert_eq!(db.query_row("SELECT json_group_array(payload_json) FROM (SELECT payload_json FROM platform_spot_hour ORDER BY timestamp)",[],|r|r.get::<_,String>(0)).unwrap(),hours);
        assert_eq!(db.query_row("SELECT scope_key FROM platform_spot_month",[],|r|r.get::<_,String>(0)).unwrap(),"{\"countryCode\":\"CN\",\"ownerOemId\":null,\"scopeType\":\"GLOBAL\"}");
        for table in ["personal_spot_node","project"]{assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,u32>(0)).unwrap(),1);}
    }
    #[test]
    fn spot_cache_migration_late_marker_failure_restores_old_tables_and_rows(){
        let mut db=legacy_database();let original:String=db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get(0)).unwrap();
        db.execute_batch("CREATE TRIGGER fail_spot_cache_marker BEFORE INSERT ON schema_migration WHEN NEW.version='000019_spot_price_cache' BEGIN SELECT RAISE(ABORT,'SPOT_CACHE_MIGRATION_LATE_FAILURE'); END;").unwrap();
        assert!(apply_fixture(&mut db).unwrap_err().contains("SPOT_CACHE_MIGRATION_LATE_FAILURE"));
        assert!(db.is_autocommit());assert!(!migration_applied(&db,"000019_spot_price_cache").unwrap());
        assert_eq!(db.query_row("SELECT count(*) FROM pragma_table_info('platform_spot_month') WHERE name='scope_key'",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        assert_eq!(db.query_row("SELECT record_json FROM platform_spot_month",[],|r|r.get::<_,String>(0)).unwrap(),original);
        assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE name IN ('platform_spot_navigation','platform_spot_removed_node')",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        db.execute_batch("DROP TRIGGER fail_spot_cache_marker").unwrap();apply_fixture(&mut db).unwrap();
    }
    #[test] fn spot_cache_migration_duplicate_identity_rolls_back_without_selecting_an_old_package(){
        let mut db=legacy_database();let other="f".repeat(64);
        db.execute("INSERT INTO platform_catalog_package VALUES (?1,7,'{}','now',0)",[&other]).unwrap();
        db.execute("INSERT INTO platform_spot_month SELECT ?1,node_id,business_month,release_id,country_code,region_object_id,record_json FROM platform_spot_month",[&other]).unwrap();
        let before=protected_values(&db);
        assert!(apply_fixture(&mut db).unwrap_err().contains("UNIQUE constraint"));
        assert!(db.is_autocommit());assert!(!migration_applied(&db,"000019_spot_price_cache").unwrap());
        assert_eq!(db.query_row("SELECT count(*) FROM platform_spot_month",[],|r|r.get::<_,u32>(0)).unwrap(),2);
        assert_eq!(db.query_row("SELECT count(*) FROM pragma_table_info('platform_spot_month') WHERE name='scope_key'",[],|r|r.get::<_,u32>(0)).unwrap(),0);
        assert_eq!(protected_values(&db),before);
    }
}


#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftContentV1 {
    pub schema_version: i64,
    pub objective_text: String,
    pub project_name: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectedCatalogValue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub business: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub residential: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection_context: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_oem_id: Option<String>,
    pub source: String,
    pub package_id: String,
    pub object_id: String,
    pub release_id: String,
    pub schema_version: String,
    pub category_code: String,
    pub scope_type: String,
    pub valid_from: String,
    pub valid_to: Option<String>,
    pub source_refs: Vec<serde_json::Value>,
    pub content_hash: String,
    pub data: serde_json::Value,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftContentV2 {
    pub schema_version: i64,
    pub objective_text: String,
    pub project_name: String,
    pub geo_selection: Option<SelectedCatalogValue>,
    pub tou_selection: Option<SelectedCatalogValue>,
    pub tariff_selection: Option<SelectedCatalogValue>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectedPersonalPriceValue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_oem_id: Option<String>,
    pub source: String,
    pub copy_id: String,
    pub copy_revision: i64,
    #[serde(default)]
    pub price_area_object_id: String,
    pub month: String,
    pub package_id: String,
    pub object_id: String,
    pub release_id: String,
    pub schema_version: String,
    pub category_code: String,
    pub scope_type: String,
    pub valid_from: String,
    pub valid_to: Option<String>,
    pub source_refs: Vec<serde_json::Value>,
    pub source_release: serde_json::Value,
    pub content_hash: String,
    pub data: serde_json::Value,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
pub enum SelectedPriceValue {
    Platform(SelectedCatalogValue),
    Personal(SelectedPersonalPriceValue),
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftContentV3 {
    pub schema_version: i64,
    pub objective_text: String,
    pub project_name: String,
    pub geo_selection: Option<SelectedCatalogValue>,
    pub tou_selection: Option<SelectedPriceValue>,
    pub tariff_selection: Option<SelectedPriceValue>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftContentV4 {
    pub schema_version: i64,
    pub country_code: String,
    pub objective_text: String,
    pub project_name: String,
    pub geo_selection: Option<SelectedCatalogValue>,
    pub tou_selection: Option<SelectedPriceValue>,
    pub tariff_selection: Option<SelectedPriceValue>,
    pub retail_selection: Option<SelectedCatalogValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub residential_overrides: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather_resource_reference: Option<crate::weather_resource::ResourceReference>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_products: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_threshold: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_pv_advanced")]
    pub pv_advanced: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_pv_advanced")]
    pub coupling_workspace: Option<serde_json::Value>,
}

fn deserialize_pv_advanced<'de,D:Deserializer<'de>>(deserializer:D)->Result<Option<serde_json::Value>,D::Error>{
    // Preserve present null so validation rejects it; only an absent field is old-V4 compatibility.
    serde_json::Value::deserialize(deserializer).map(Some)
}

fn validate_pv_advanced(value:&serde_json::Value,country:&str)->Result<(),String>{
    let invalid=||"DRAFT_PV_ADVANCED_INVALID".to_owned();
    let fields=["countryCode","sceneId","installationMode","tiltDeg","azimuthDeg","groundAlbedo","modulesPerString",
        "dcLengthM","acLengthM","powerFactor","dcCable","acCable","sceneMethods"];
    if value.as_object().is_none_or(|o|o.len()!=fields.len()||fields.iter().any(|key|!o.contains_key(*key)))
        ||value["countryCode"]!=country||value["sceneId"].as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>160)
        ||!value["installationMode"].as_str().is_some_and(|s|["FLAT","BALANCED","ROOF","CUSTOM"].contains(&s)){return Err(invalid());}
    let decimal=|v:&serde_json::Value,maximum:Option<u16>,positive:bool|{
        if v.is_null(){return true;}
        let Some(raw)=v.as_str()else{return false;};let parts:Vec<_>=raw.split('.').collect();
        if parts.len()>2||parts[0].is_empty()||parts[0].len()>30||!parts[0].bytes().all(|b|b.is_ascii_digit())
            ||parts.len()==2&&(parts[1].is_empty()||parts[1].len()>12||!parts[1].bytes().all(|b|b.is_ascii_digit()))
            ||positive&&!raw.bytes().any(|b|matches!(b,b'1'..=b'9')){return false;}
        match maximum{None=>true,Some(max)=>{
            let whole=parts[0].trim_start_matches('0');let n=if whole.is_empty(){Some(0)}else{whole.parse::<u16>().ok()};
            n.is_some_and(|n|n<max||n==max&&(parts.len()==1||parts[1].bytes().all(|b|b==b'0')))
        }}
    };
    for (field,max,positive)in [("tiltDeg",Some(180),false),("azimuthDeg",Some(360),false),("groundAlbedo",Some(1),false),
        ("dcLengthM",None,false),("acLengthM",None,false),("powerFactor",Some(1),true)]{
        if !decimal(&value[field],max,positive){return Err(invalid());}
    }
    let count=&value["modulesPerString"];
    if !count.is_null()&&count.as_str().is_none_or(|s|s.is_empty()||s.len()>30||!s.bytes().all(|b|b.is_ascii_digit())
        ||!s.bytes().any(|b|matches!(b,b'1'..=b'9'))){return Err(invalid());}
    for field in ["dcCable","acCable"]{
        if value[field].is_null(){continue;}
        if value[field]["role"]!="MATERIAL"{return Err(invalid());}
        crate::product_catalog::validate_project_products(&serde_json::json!({"scenes":[],"products":[value[field]]}))?;
    }
    let methods=&value["sceneMethods"];
    if !methods.is_null(){
        crate::scene_methods::validate_record(country,methods)?;
        if methods["sceneId"]!=value["sceneId"]{return Err(invalid());}
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum DraftContent {
    V1(DraftContentV1),
    V2(DraftContentV2),
    V3(DraftContentV3),
    V4(DraftContentV4),
}

impl<'de> Deserialize<'de> for DraftContent {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        match value["schemaVersion"].as_i64() {
            Some(1) => serde_json::from_value(value)
                .map(Self::V1)
                .map_err(D::Error::custom),
            Some(2) => serde_json::from_value(value)
                .map(Self::V2)
                .map_err(D::Error::custom),
            Some(3) => serde_json::from_value(value)
                .map(Self::V3)
                .map_err(D::Error::custom),
            Some(4) => serde_json::from_value(value)
                .map(Self::V4)
                .map_err(D::Error::custom),
            _ => Err(D::Error::custom("DRAFT_CONTENT_VERSION_UNSUPPORTED")),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalUnassignedDraftContent {
    pub scratch_id: String,
    pub revision: i64,
    pub saved_at: String,
    pub content: DraftContent,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorkingDraft {
    pub project_id: String,
    pub revision: i64,
    pub saved_at: String,
    pub content: DraftContent,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalProject {
    pub project_id: String,
    pub project_kind: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachReceipt {
    pub project_revision: i64,
    pub attached_at: String,
}

pub(crate) fn validate_content(content: &DraftContent) -> Result<(), String> {
    fn platform(selected: &SelectedCatalogValue, kind: &str) -> bool {
        serde_json::to_value(selected).ok().is_some_and(|v|crate::catalog_business::validate_selection(&v).is_ok()) && (if selected.residential.is_some() || (selected.category_code == "RETAIL_TOU_TARIFF" && selected.schema_version == "2.0.0") {
            serde_json::to_value(selected).ok().is_some_and(|v|crate::residential_tariff::validate_selection(&v).is_ok())
        } else { true }) && selected.source == "PLATFORM"
            && ((selected.scope_type == "GLOBAL" && selected.owner_oem_id.is_none())
                || (selected.scope_type == "OEM" && selected.owner_oem_id.as_ref().is_some_and(|s| !s.is_empty())))
            && selected.category_code == kind
            && !selected.object_id.is_empty()
            && !selected.release_id.is_empty()
            && !selected.valid_from.is_empty()
            && selected.package_id.len() == 64
            && selected.content_hash.len() == 64
            && selected
                .package_id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
            && selected
                .content_hash
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
            && selected.data.is_object()
            && selected
                .source_refs
                .iter()
                .all(serde_json::Value::is_object)
    }
    fn personal(selected: &SelectedPersonalPriceValue, kind: &str) -> bool {
        selected.source == "PERSONAL"
            && selected.category_code == kind
            && ((selected.scope_type == "GLOBAL" && selected.owner_oem_id.is_none())
                || (selected.scope_type == "OEM" && selected.owner_oem_id.as_ref().is_some_and(|s|!s.is_empty())))
            && !selected.copy_id.is_empty()
            && selected.copy_revision >= 1
            && selected.month.len() == 7
            && selected.month.as_bytes().get(4) == Some(&b'-')
            && matches!(
                selected
                    .month
                    .get(5..7)
                    .and_then(|month| month.parse::<u8>().ok()),
                Some(1..=12)
            )
            && !selected.object_id.is_empty()
            && !selected.release_id.is_empty()
            && !selected.schema_version.is_empty()
            && !selected.valid_from.is_empty()
            && selected.package_id.len() == 64
            && selected.content_hash.len() == 64
            && selected
                .package_id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
            && selected
                .content_hash
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
            && selected
                .source_refs
                .iter()
                .all(serde_json::Value::is_object)
            && selected.source_release.is_object()
            && selected.source_release["releaseId"] == selected.release_id
            && selected.source_release["categoryCode"] == kind
            && selected.data.is_object()
    }
    match content {
        DraftContent::V1(value) if value.schema_version == 1 => Ok(()),
        DraftContent::V2(value) if value.schema_version == 2 => {
            for (kind, selected) in [
                ("REGION_PRICE_AREA_BINDING", &value.geo_selection),
                ("TOU_PLAN", &value.tou_selection),
                ("PROXY_TARIFF", &value.tariff_selection),
            ] {
                if let Some(selected) = selected {
                    if !platform(selected, kind) {
                        return Err("DRAFT_CONTENT_INVALID".to_owned());
                    }
                }
            }
            Ok(())
        }
        DraftContent::V3(value) if value.schema_version == 3 => {
            if value
                .geo_selection
                .as_ref()
                .is_some_and(|selected| !platform(selected, "REGION_PRICE_AREA_BINDING"))
            {
                return Err("DRAFT_CONTENT_INVALID".to_owned());
            }
            let geo_area = value
                .geo_selection
                .as_ref()
                .and_then(|selected| selected.data["priceAreaObjectId"].as_str());
            for (kind, selected) in [
                ("TOU_PLAN", &value.tou_selection),
                ("PROXY_TARIFF", &value.tariff_selection),
            ] {
                if let Some(selected) = selected {
                    let valid = match selected {
                        SelectedPriceValue::Platform(value) => platform(value, kind),
                        SelectedPriceValue::Personal(value) => {
                            personal(value, kind)
                                && (value.price_area_object_id.is_empty()
                                    || geo_area
                                        .is_none_or(|area| area == value.price_area_object_id))
                        }
                    };
                    if !valid {
                        return Err("DRAFT_CONTENT_INVALID".to_owned());
                    }
                }
            }
            Ok(())
        }
        DraftContent::V4(value) if value.schema_version == 4 => {
            if value.country_code.len() != 2
                || !value.country_code.bytes().all(|byte| byte.is_ascii_uppercase())
                || value.geo_selection.as_ref().is_some_and(|selected| !platform(selected, "REGION_PRICE_AREA_BINDING"))
            {
                return Err("DRAFT_CONTENT_INVALID".to_owned());
            }
            let geo_area = value.geo_selection.as_ref()
                .and_then(|selected| selected.data["priceAreaObjectId"].as_str());
            for (kind, selected) in [
                ("TOU_PLAN", &value.tou_selection),
                ("PROXY_TARIFF", &value.tariff_selection),
            ] {
                if let Some(selected) = selected {
                    let valid = match selected {
                        SelectedPriceValue::Platform(value) => platform(value, kind),
                        SelectedPriceValue::Personal(value) => personal(value, kind)
                            && (value.price_area_object_id.is_empty()
                                || geo_area.is_none_or(|area| area == value.price_area_object_id)),
                    };
                    if !valid || (kind == "PROXY_TARIFF" && value.country_code != "CN") {
                        return Err("DRAFT_CONTENT_INVALID".to_owned());
                    }
                }
            }
            if value.retail_selection.as_ref().is_some_and(|selected| {
                !platform(selected, "RETAIL_TOU_TARIFF")
                    || (selected.schema_version != "2.0.0" && value.country_code != "VN")
                    || selected.data["countryCode"].as_str() != Some(value.country_code.as_str())
                    || geo_area.is_some_and(|area| selected.data["priceAreaObjectId"].as_str() != Some(area))
            }) {
                return Err("DRAFT_CONTENT_INVALID".to_owned());
            }
            if let Some(reference)=&value.weather_resource_reference {
                if reference.country_code!=value.country_code || uuid::Uuid::parse_str(&reference.region_object_id).is_err()
                    || !(1900..=2200).contains(&reference.source_year)
                    || [&reference.resource_version,&reference.artifact_sha256].iter().any(|hash|hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))) {return Err("DRAFT_WEATHER_REFERENCE_INVALID".into());}
            }
            if let Some(overrides) = &value.residential_overrides {
                crate::residential_tariff::validate_overrides(overrides, &serde_json::to_value(&value.retail_selection).map_err(|e|e.to_string())?)?;
            }
            if let Some(products)=&value.project_products {crate::product_catalog::validate_project_products(products)?;}
            if let Some(advanced)=&value.pv_advanced {validate_pv_advanced(advanced,&value.country_code)?;}
            if let Some(workspace)=&value.coupling_workspace {crate::project_coupling::validate_workspace(workspace)?;}
            if let Some(threshold)=&value.storage_threshold {
                crate::storage_threshold_settings::validate_value(threshold,&threshold["context"])?;
                if threshold["context"]["countryCode"].as_str()!=Some(value.country_code.as_str())
                    ||geo_area.is_some_and(|area|threshold["context"]["priceAreaObjectId"].as_str()!=Some(area)) {
                    return Err("DRAFT_STORAGE_THRESHOLD_CONTEXT_MISMATCH".into());
                }
            }
            Ok(())
        }
        _ => Err("DRAFT_CONTENT_VERSION_UNSUPPORTED".to_owned()),
    }
}

// Read compatibility is separate from mutation validation: old exact selections remain readable.
pub fn validate_transition(next: &serde_json::Value, old: Option<&serde_json::Value>) -> Result<(), String> {
    if let Some(old) = old {
        crate::project_coupling::validate_metering_transition(&next["couplingWorkspace"], &old["couplingWorkspace"])?;
    }
    let country = next["countryCode"].as_str().unwrap_or("CN");
    let area = &next["geoSelection"]["data"]["priceAreaObjectId"];
    let same_location = old.is_some_and(|o| o["countryCode"].as_str().unwrap_or("CN") == country
        && &o["geoSelection"]["data"]["priceAreaObjectId"] == area);
    for field in ["geoSelection", "touSelection", "tariffSelection", "retailSelection"] {
        let value = &next[field];
        if value.is_null() || (same_location && old.is_some_and(|o| &o[field] == value)) { continue; }
        if value["source"] == "PERSONAL" {
            if value["priceAreaObjectId"].as_str().is_none_or(|s|s.is_empty()) || (!area.is_null() && &value["priceAreaObjectId"] != area) { return Err("DRAFT_SELECTION_CONTEXT_MISMATCH".into()); }
            continue;
        }
        let c = &value["selectionContext"];
        let month = c["month"].as_str().unwrap_or("");
        if c.as_object().is_none_or(|o| o.len() != if o.contains_key("selectedRegionObjectId") {5} else {4})
            || (c.get("selectedRegionObjectId").is_some() && (field != "geoSelection" || c["selectedRegionObjectId"].as_str().is_none_or(|s|s.is_empty())))
            || c["countryCode"].as_str() != Some(country)
            || c["targetPriceAreaObjectId"].as_str().is_none_or(|s|s.is_empty()) || (!area.is_null() && &c["targetPriceAreaObjectId"] != area)
            || c["sourcePriceAreaObjectId"] != value["data"]["priceAreaObjectId"]
            || (field != "touSelection" && c["sourcePriceAreaObjectId"] != c["targetPriceAreaObjectId"])
            || month.len() != 7 || month.as_bytes().get(4) != Some(&b'-')
            || !month.get(..4).is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit()))
            || !matches!(month.get(5..).and_then(|s| s.parse::<u8>().ok()), Some(1..=12))
            || (value["data"]["billingPeriod"].is_string() && value["data"]["billingPeriod"] != c["month"])
        { return Err("DRAFT_SELECTION_CONTEXT_MISMATCH".into()); }
    }
    Ok(())
}

fn validate_stored_transition(tx: &Connection, content: &DraftContent, project_id: Option<&str>) -> Result<(), String> {
    let clock=std::time::Instant::now();
    if let DraftContent::V4(v)=content { if let Some(w)=&v.coupling_workspace{crate::data_recognition::verify_workspace(tx,&v.country_code,w)?;crate::financial_capability::verify_workspace(tx,&v.country_code,w)?;} }
    let source_ms=clock.elapsed().as_secs_f64()*1000.;
    let old: Option<String> = if let Some(id) = project_id {
        tx.query_row("SELECT draft_json FROM project_working_draft WHERE project_id = ?1",[id],|r| r.get(0)).optional()
    } else {
        tx.query_row("SELECT draft_json FROM local_unassigned_draft WHERE slot = 'active'",[],|r| r.get(0)).optional()
    }.map_err(|e| e.to_string())?;
    // Compare the same decoded historical representation on both sides. Optional defaults
    // (for example a legacy PERSONAL area omitted in storage) are not a new selection.
    let decoded_previous = old.as_deref().map(|raw|decode_repository_content(tx,raw)).transpose()?;
    let decode_ms=clock.elapsed().as_secs_f64()*1000.;
    let previous = decoded_previous.as_ref().map(serde_json::to_value).transpose().map_err(|e| e.to_string())?;
    validate_transition(&serde_json::to_value(content).map_err(|e| e.to_string())?, previous.as_ref())?;
    crate::coupled_resident::trace_timing("archive_save",0,"validate_transition",serde_json::json!({"sourceMs":source_ms,"decodePriorMs":decode_ms-source_ms,"valueAndTransitionMs":clock.elapsed().as_secs_f64()*1000.-decode_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok(())
}

fn decode_content(json: &str) -> Result<DraftContent, String> {
    let content: DraftContent = serde_json::from_str(json).map_err(|error| error.to_string())?;
    validate_content(&content)?;
    Ok(content)
}

/// A draft this process already decoded and fully validated. One save or open
/// needs the same stored draft several times, so the last few are kept. They are
/// found only by the hash of the stored text that was just read, and every block
/// is read and checked again, so a changed database never gets an old answer.
struct DecodedDraft{body_sha256:String,blocks:Vec<String>,content:DraftContent,fingerprint:String}
static DECODED_DRAFTS:std::sync::Mutex<Vec<std::sync::Arc<DecodedDraft>>>=std::sync::Mutex::new(Vec::new());
const DECODED_DRAFT_LIMIT:usize=2;

fn decode_repository_content(db:&Connection,json:&str)->Result<DraftContent,String>{decode_repository_draft(db,json).map(|(content,_)|content)}
/// The stored content with the fingerprint of its current serialization.
fn decode_repository_draft(db:&Connection,json:&str)->Result<(DraftContent,String),String>{
 if !crate::project_archive_codec::is_shared(json){let content=decode_content(json)?;let fingerprint=crate::project_coupling::input_fingerprint(&content)?;return Ok((content,fingerprint));}
 let body_sha256=crate::portable::digest(json.as_bytes());
 let known=DECODED_DRAFTS.lock().ok().and_then(|rows|rows.iter().find(|row|row.body_sha256==body_sha256).cloned());
 let blocks=crate::project_payload_store::stored_block_hashes(db,json)?;
 if let Some(row)=known.filter(|row|row.blocks==blocks){return Ok((row.content.clone(),row.fingerprint.clone()));}
 let content=decode_shared_content(db,json)?;let fingerprint=crate::project_coupling::input_fingerprint(&content)?;
 if let Ok(mut rows)=DECODED_DRAFTS.lock(){
  rows.retain(|row|row.body_sha256!=body_sha256);if rows.len()>=DECODED_DRAFT_LIMIT{rows.remove(0);}
  rows.push(std::sync::Arc::new(DecodedDraft{body_sha256,blocks,content:content.clone(),fingerprint:fingerprint.clone()}));
 }
 Ok((content,fingerprint))
}
fn decode_shared_content(db:&Connection,json:&str)->Result<DraftContent,String>{
 let value=crate::project_payload_store::decode(db,json)?;
 let summary=crate::project_payload_store::summary(&value);let content:DraftContent=serde_json::from_value(value).map_err(|e|e.to_string())?;validate_content(&content)?;let binding=crate::project_payload_store::projection(json)?.ok_or("PROJECT_ARCHIVE_CORRUPT")?;if binding["kind"]!="PROJECT_INPUT_BINDING_V1"||binding["inputFingerprint"]!=crate::project_coupling::input_fingerprint(&content)?||binding["summary"]!=summary{return Err("PROJECT_ARCHIVE_CORRUPT".into());}Ok(content)
}
fn encode_repository_content(db:&Connection,content:&DraftContent,json:&str)->Result<Option<crate::project_archive_codec::SharedEncoded>,String>{
 if !matches!(content,DraftContent::V4(v)if v.coupling_workspace.is_some()){return Ok(None);}
 let value=serde_json::from_str(json).map_err(|e|e.to_string())?;crate::project_payload_store::prepare_draft(db,&value,&crate::portable::digest(json.as_bytes())).map(Some)
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalUnassignedDraft {
    pub scratch_id: String,
    pub revision: i64,
    pub saved_at: String,
    pub content: DraftContentV1,
}

fn migration_applied(db: &Connection, version: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT 1 FROM schema_migration WHERE version = ?1",
        [version],
        |row| row.get::<_, i64>(0),
    )
    .optional()
    .map(|row| row.is_some())
    .map_err(|error| error.to_string())
}

fn execute_migration(db: &mut Connection, sql: &str) -> Result<(), String> {
    db.execute_batch(sql).map_err(|error| {
        if !db.is_autocommit() {
            let _ = db.execute_batch("ROLLBACK;");
        }
        error.to_string()
    })
}

pub fn apply_migrations(db: &mut Connection) -> Result<(), String> {
    db.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|error| error.to_string())?;
    let has_migrations = db
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .is_some();
    if !has_migrations {
        execute_migration(db, MIGRATION_000001)?;
    } else if !migration_applied(db, "000001_local_project_initial")? {
        return Err("LOCAL_PROJECT_MIGRATION_BASE_MISSING".to_owned());
    }
    if !migration_applied(db, "000002_project_working_draft")? {
        execute_migration(db, MIGRATION_000002)?;
    }
    if !migration_applied(db, "000003_local_working_draft_constraints")? {
        execute_migration(db, MIGRATION_000003)?;
    }
    if !migration_applied(db, "000004_platform_catalog_replica")? {
        execute_migration(db, MIGRATION_000004)?;
    }
    if !migration_applied(db, "000005_personal_price_library")? {
        execute_migration(db, MIGRATION_000005)?;
    }
    if !migration_applied(db, "000006_catalog_v2_relations")? {
        execute_migration(db, MIGRATION_000006)?;
    }
    if !migration_applied(db, "000007_catalog_v3_replica")? {
        execute_migration(db, MIGRATION_000007)?;
    }
    if !migration_applied(db, "000008_catalog_source_issues")? {
        execute_migration(db, MIGRATION_000008)?;
    }
    if !migration_applied(db, "000009_catalog_source_issues_repair")? {
        execute_migration(db, MIGRATION_000009)?;
    }
    if !migration_applied(db, "000010_catalog_business_projection")? { execute_migration(db, MIGRATION_000010)?; }
    if !migration_applied(db, "000011_residential_group_geo_scope")? { execute_migration(db, MIGRATION_000011)?; }
    if !migration_applied(db, "000012_weather_resource_cache")? { execute_migration(db, MIGRATION_000012)?; }
    if !migration_applied(db, "000013_project_load_initialization")? { execute_migration(db, MIGRATION_000013)?; }
    if !migration_applied(db, "000014_project_load_defaults")? { execute_migration(db, MIGRATION_000014)?; }
    if !migration_applied(db, "000015_project_meter_load_result")? { execute_migration(db, MIGRATION_000015)?; }
    if !migration_applied(db, "000016_project_load_monthly_multipliers")? { execute_migration(db, MIGRATION_000016)?; }
    if !migration_applied(db, "000017_personal_load_configuration")? { execute_migration(db, MIGRATION_000017)?; }
    if !migration_applied(db, "000018_spot_price")? { execute_migration(db, MIGRATION_000018)?; }
    if !migration_applied(db, "000019_spot_price_cache")? { execute_migration(db, MIGRATION_000019)?; }
    if !migration_applied(db, "000020_catalog_update_state")? { execute_migration(db, MIGRATION_000020)?; }
    if !migration_applied(db, "000021_product_catalog")? { execute_migration(db, MIGRATION_000021)?; }
    if !migration_applied(db, "000022_scene_methods")? { execute_migration(db, MIGRATION_000022)?; }
    if !migration_applied(db, "000023_storage_threshold_settings")? { execute_migration(db, MIGRATION_000023)?; }
    if !migration_applied(db, "000024_scene_configuration_private")? { execute_migration(db, MIGRATION_000024)?; }
    if !migration_applied(db, "000025_simulation_preview_defaults")? { execute_migration(db, MIGRATION_000025)?; }
    if !migration_applied(db, "000026_wind_parameters")? { execute_migration(db, MIGRATION_000026)?; }
    if !migration_applied(db, "000027_wind_preview_defaults")? { execute_migration(db, MIGRATION_000027)?; }
    if !migration_applied(db, "000028_simulation_presets")? { execute_migration(db, MIGRATION_000028)?; }
    if !migration_applied(db, "000029_charging_preview_defaults")? { execute_migration(db, MIGRATION_000029)?; }
    if !migration_applied(db, "000030_diesel_preview_defaults")? { execute_migration(db, MIGRATION_000030)?; }
    if !migration_applied(db, "000031_coupled_simulation_profile")? { execute_migration(db, MIGRATION_000031)?; }
    if !migration_applied(db, "000032_project_coupling_archive")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000032_project_coupling_archive.up.sql"))?; }
    if !migration_applied(db, "000033_project_removal")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000033_project_removal.up.sql"))?; }
    if !migration_applied(db, "000034_coupled_parameter_suite")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000034_coupled_parameter_suite.up.sql"))?; }
    if !migration_applied(db, "000035_project_payload_block")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000035_project_payload_block.up.sql"))?; }
    if !migration_applied(db, "000036_data_recognition_plugin")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000036_data_recognition_plugin.up.sql"))?; }
    if !migration_applied(db, "000037_financial_capability")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000037_financial_capability.up.sql"))?; }
    if !migration_applied(db, "000038_optimization_plugin")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000038_optimization_plugin.up.sql"))?; }
    if !migration_applied(db, "000039_project_proposal")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000039_project_proposal.up.sql"))?; }
    if !migration_applied(db, "000040_personal_proposal_company")? { execute_migration(db, include_str!("../../../../database/sqlite/migrations/000040_personal_proposal_company.up.sql"))?; }
    if !migration_applied(db, "000041_home_conversation")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000041_home_conversation.up.sql"))?;
    }
    if !migration_applied(db, "000042_home_ai_answer")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.up.sql"))?;
    }
    if !migration_applied(db, "000043_project_meter_scope")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000043_project_meter_scope.up.sql"))?;
    }
    if !migration_applied(db, "000044_project_meter_proposal")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000044_project_meter_proposal.up.sql"))?;
    }
    if !migration_applied(db, "000045_local_preset_release_identity")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000045_local_preset_release_identity.up.sql"))?;
    }
    if !migration_applied(db, "000046_project_attachment")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000046_project_attachment.up.sql"))?;
    }
    if !migration_applied(db, "000047_project_factory_scope")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000047_project_factory_scope.up.sql"))?;
    }
    if !migration_applied(db, "000048_desktop_conversation_draft")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000048_desktop_conversation_draft.up.sql"))?;
    }
    if !migration_applied(db, "000049_assistant_document")? {
        execute_migration(db, include_str!("../../../../database/sqlite/migrations/000049_assistant_document.up.sql"))?;
    }
    Ok(())
}

/// Runtime connections to the already initialized app store. Never creates a missing file
/// or reruns migration discovery; each connection retains its own mandatory settings.
pub fn open_initialized_database(path:&Path)->Result<Connection,String>{
    let db=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|error|error.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(5)).map_err(|error|error.to_string())?;
    db.execute_batch("PRAGMA foreign_keys = ON;").map_err(|error|error.to_string())?;
    Ok(db)
}

pub fn open_database(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut db = Connection::open(path).map_err(|error| error.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    apply_migrations(&mut db)?;
    Ok(db)
}

pub fn open_active_unassigned_content(
    db: &Connection,
) -> Result<Option<LocalUnassignedDraftContent>, String> {
    let row: Option<(String, i64, String, String)> = db
        .query_row(
            "SELECT scratch_id, revision, saved_at, draft_json FROM local_unassigned_draft WHERE slot = 'active'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    row.map(|(scratch_id, revision, saved_at, json)| {
        let content = decode_content(&json)?;
        Ok(LocalUnassignedDraftContent {
            scratch_id,
            revision,
            saved_at,
            content,
        })
    })
    .transpose()
}

pub fn open_active_unassigned(db: &Connection) -> Result<Option<LocalUnassignedDraft>, String> {
    open_active_unassigned_content(db)?
        .map(|draft| {
            let DraftContent::V1(content) = draft.content else {
                return Err("DRAFT_CONTENT_VERSION_UNSUPPORTED".to_owned());
            };
            Ok(LocalUnassignedDraft {
                scratch_id: draft.scratch_id,
                revision: draft.revision,
                saved_at: draft.saved_at,
                content,
            })
        })
        .transpose()
}

pub fn save_unassigned_content(
    db: &mut Connection,
    expected_revision: Option<i64>,
    content: &DraftContent,
) -> Result<LocalUnassignedDraftContent, String> {
    validate_content(content)?;
    let json = serde_json::to_string(content).map_err(|error| error.to_string())?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    validate_stored_transition(&tx, content, None)?;
    let existing: Option<(String, i64)> = tx
        .query_row(
            "SELECT scratch_id, revision FROM local_unassigned_draft WHERE slot = 'active'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let (scratch_id, revision) = match (existing, expected_revision) {
        (None, None) => (uuid::Uuid::new_v4().to_string(), 1),
        (Some((id, current)), Some(expected)) if current == expected => (id, current + 1),
        _ => return Err("DRAFT_REVISION_CONFLICT".to_owned()),
    };
    let saved_at: String = tx
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO local_unassigned_draft (slot, scratch_id, revision, draft_json, saved_at) \
         VALUES ('active', ?1, ?2, ?3, ?4) \
         ON CONFLICT(slot) DO UPDATE SET revision = excluded.revision, draft_json = excluded.draft_json, saved_at = excluded.saved_at",
        params![scratch_id, revision, json, saved_at],
    )
    .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(LocalUnassignedDraftContent {
        scratch_id,
        revision,
        saved_at,
        content: content.clone(),
    })
}

pub fn save_unassigned(
    db: &mut Connection,
    expected_revision: Option<i64>,
    content: &DraftContentV1,
) -> Result<LocalUnassignedDraft, String> {
    let saved = save_unassigned_content(db, expected_revision, &DraftContent::V1(content.clone()))?;
    Ok(LocalUnassignedDraft {
        scratch_id: saved.scratch_id,
        revision: saved.revision,
        saved_at: saved.saved_at,
        content: content.clone(),
    })
}

pub fn create_local_project(
    db: &mut Connection,
    project_kind: &str,
) -> Result<LocalProject, String> {
    create_local_project_with_load(db, project_kind, None)
}

pub fn create_local_project_with_load(
    db: &mut Connection,
    project_kind: &str,
    initialization: Option<&crate::load_project::LoadInitializationRequest>,
) -> Result<LocalProject, String> {
    create_project_atomic(db,project_kind,initialization,None,None,false)
}
pub fn create_local_project_with_defaults(db:&mut Connection,project_kind:&str,request:&crate::load_policy::PublishedLoadInitializationRequest)->Result<LocalProject,String>{
    request.validate()?;
    create_project_atomic(db,project_kind,Some(&request.initialization()),Some(request),None,false)
}
pub(crate) fn create_project_with_prepared_defaults(db:&mut Connection,project_kind:&str,request:&crate::load_policy::PublishedLoadInitializationRequest,prepared:&crate::load_project::ProjectLoadInitialization)->Result<LocalProject,String>{
    request.validate()?;
    let profile=prepared.monthly_weight_profile.as_ref().ok_or("LOAD_MONTHLY_PREPARATION_REQUIRED")?;
    let base=request.default_parameters.monthly_profile.as_ref().ok_or("LOAD_MONTHLY_PREPARATION_REQUIRED")?;
    if profile.profile_id!=base.profile_id || profile.base_ratios_percent!=base.base_ratios_percent{return Err("LOAD_MONTHLY_PROFILE_INVALID".into());}
    create_project_atomic(db,project_kind,Some(&request.initialization()),Some(request),Some(prepared),false)
}
pub(crate) fn create_project_workspace(db:&mut Connection,project_kind:&str,request:&crate::load_policy::PublishedLoadInitializationRequest,prepared:Option<&crate::load_project::ProjectLoadInitialization>)->Result<LocalProject,String>{
    if project_kind!="SINGLE_ENTERPRISE"{return Err("PROJECT_WORKSPACE_KIND_INVALID".into());}
    request.validate()?;
    if let Some(prepared)=prepared{
        let profile=prepared.monthly_weight_profile.as_ref().ok_or("LOAD_MONTHLY_PREPARATION_REQUIRED")?;
        let base=request.default_parameters.monthly_profile.as_ref().ok_or("LOAD_MONTHLY_PREPARATION_REQUIRED")?;
        if profile.profile_id!=base.profile_id||profile.base_ratios_percent!=base.base_ratios_percent{return Err("LOAD_MONTHLY_PROFILE_INVALID".into());}
    }
    create_project_atomic(db,project_kind,Some(&request.initialization()),Some(request),prepared,true)
}
fn create_project_atomic(db:&mut Connection,project_kind:&str,initialization:Option<&crate::load_project::LoadInitializationRequest>,published:Option<&crate::load_policy::PublishedLoadInitializationRequest>,prepared:Option<&crate::load_project::ProjectLoadInitialization>,workspace:bool)->Result<LocalProject,String>{
    if !matches!(project_kind, "SINGLE_ENTERPRISE" | "REGIONAL") {
        return Err("PROJECT_KIND_INVALID".to_owned());
    }
    if let Some(request)=initialization {crate::load_project::validate_request(request)?;}
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    if let Some(request)=initialization {
        if let Some(project)=crate::load_project::existing_creation(&tx,project_kind,request)? {
            let existing=open_working_draft(&tx,&project.project_id)?;
            let marked=existing.is_some_and(|d|matches!(d.content,DraftContent::V4(v) if v.coupling_workspace.is_some()));
            if marked!=workspace{return Err("LOAD_OPERATION_CONFLICT".into());}
            let saved=crate::load_project::read_defaults(&tx,&project.project_id)?;
            match (saved,published) {
                (None,None)=>{},
                (Some(saved),Some(expected)) if saved.country_code==expected.country_code && saved.default_parameters==expected.default_parameters=>{},
                _=>return Err("LOAD_OPERATION_CONFLICT".into()),
            }
            tx.commit().map_err(|error|error.to_string())?;
            return Ok(project);
        }
    }
    if published.is_some_and(|r|r.default_parameters.monthly_profile.is_some()) && prepared.is_none(){return Err("LOAD_MONTHLY_PREPARATION_REQUIRED".into());}
    let project_id = uuid::Uuid::new_v4().to_string();
    let created_at: String = tx
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO project (project_id, project_kind, created_at) VALUES (?1, ?2, ?3)",
        params![project_id, project_kind, created_at],
    )
    .map_err(|error| error.to_string())?;
    if let Some(request)=initialization {
        if let Some(values)=prepared {crate::load_project::initialize_prepared_in_create(&tx,&project_id,request,values)?;}
        else {crate::load_project::initialize_in_create(&tx,&project_id,request)?;}
    }
    if let Some(request)=published {crate::load_project::store_defaults(&tx,&crate::load_project::ProjectLoadDefaults{project_id:project_id.clone(),country_code:request.country_code.clone(),policy_id:request.policy_snapshot.policy_id.clone(),policy_version:request.policy_snapshot.policy_version.clone(),default_parameters:request.default_parameters.clone()})?;}
    if let Some(request)=published {
        // Explicit creation country only; never attach or copy the unassigned draft.
        let mut content=creation_country_draft(&request.country_code);
        if workspace {
            let month:String=tx.query_row("SELECT strftime('%Y-%m',?1,'localtime','start of month','-1 month')",[&created_at],|r|r.get(0)).map_err(|e|e.to_string())?;
            if let DraftContent::V4(v)=&mut content{v.coupling_workspace=Some(crate::project_coupling::empty_workspace(&month));}
        }
        validate_content(&content)?;
        let json=serde_json::to_string(&content).map_err(|error|error.to_string())?;
        tx.execute("INSERT INTO project_working_draft(project_id,revision,draft_json,saved_at) VALUES(?1,1,?2,?3)",params![project_id,json,created_at]).map_err(|error|error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(LocalProject {
        project_id,
        project_kind: project_kind.to_owned(),
        created_at,
    })
}

pub fn list_local_projects(db: &Connection) -> Result<Vec<LocalProject>, String> {
    let mut statement = db.prepare("SELECT project_id, project_kind, created_at FROM project p WHERE NOT EXISTS(SELECT 1 FROM project_removal r WHERE r.project_id=p.project_id) AND NOT EXISTS(SELECT 1 FROM project_meter_scope m WHERE m.workspace_id=p.project_id AND m.ordinal>1) AND NOT EXISTS(SELECT 1 FROM project_factory_scope f WHERE f.workspace_id=p.project_id) ORDER BY created_at DESC, project_id")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(LocalProject {
                project_id: row.get(0)?,
                project_kind: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.map(|row| row.map_err(|error| error.to_string()))
        .collect()
}

/// Repository-owned raw header. Does not create a second saved-input authority.
#[derive(Clone)]
pub(crate) struct StoredDraftHeader{pub revision:i64,pub saved_at:String,pub body_sha256:String,pub logical_sha256:String}
pub(crate) fn stored_draft_header(db:&Connection,project_id:&str)->Result<Option<StoredDraftHeader>,String>{
 require_active_project(db,project_id)?;
 let row:Option<(i64,String,String)>=db.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 row.map(|(revision,saved_at,body)|Ok(StoredDraftHeader{revision,saved_at,body_sha256:crate::portable::digest(body.as_bytes()),logical_sha256:crate::project_payload_store::logical_sha(&body)?})).transpose()
}
// Owned, fully validated Repository row. Never deserialized or supplied by IPC.
pub(crate) struct CheckedWorkingDraft {draft:ProjectWorkingDraft,header:StoredDraftHeader,canonical_sha256:String,stored:String}
/// Private Repository proof; neither IPC nor a supplied hash can mint this.
pub(crate) struct ArchiveDraftReuse{proof:InputSaveProof,encoded:crate::project_archive_codec::SharedEncoded}
impl CheckedWorkingDraft {
  pub(crate) fn into_archive_reuse(self,db:&Connection,fingerprint:&str)->Result<Option<ArchiveDraftReuse>,String>{
   if fingerprint!=self.canonical_sha256||fingerprint!=self.header.logical_sha256{return Ok(None);}
   let Some(encoded)=crate::project_payload_store::qualify_stored_reuse(db,&self.stored)?else{return Ok(None)};
   if crate::portable::digest(encoded.manifest.as_bytes())!=self.header.body_sha256{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
   Ok(Some(ArchiveDraftReuse{proof:InputSaveProof{project_id:self.draft.project_id,revision:self.draft.revision,body_sha256:self.header.body_sha256,logical_sha256:fingerprint.into()},encoded}))
  }
 pub(crate) fn draft(&self)->&ProjectWorkingDraft{&self.draft}
 pub(crate) fn header(&self)->&StoredDraftHeader{&self.header}
 pub(crate) fn canonical_sha256(&self)->&str{&self.canonical_sha256}
 pub(crate) fn into_input_proof(self,fingerprint:&str)->Result<(ProjectWorkingDraft,InputSaveProof),String>{
  if fingerprint!=self.canonical_sha256{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
  if fingerprint!=self.header.logical_sha256{return Err("PROJECT_INPUT_CANONICAL_FALLBACK".into());}
  let proof=InputSaveProof{project_id:self.draft.project_id.clone(),revision:self.draft.revision,body_sha256:self.header.body_sha256,logical_sha256:fingerprint.into()};
  Ok((self.draft,proof))
 }
}
pub(crate) fn open_checked_working_draft(db:&Connection,project_id:&str)->Result<Option<CheckedWorkingDraft>,String>{
 require_active_project(db,project_id)?;
 let row:Option<(i64,String,String)>=db.query_row("SELECT revision,saved_at,draft_json FROM project_working_draft WHERE project_id=?1",[project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
 row.map(|(revision,saved_at,body)|{
  let (content,canonical_sha256)=decode_repository_draft(db,&body)?;
  let header=StoredDraftHeader{revision,saved_at:saved_at.clone(),body_sha256:crate::portable::digest(body.as_bytes()),logical_sha256:crate::project_payload_store::logical_sha(&body)?};
  Ok(CheckedWorkingDraft{draft:ProjectWorkingDraft{project_id:project_id.into(),revision,saved_at,content},header,canonical_sha256,stored:body})
 }).transpose()
}

pub fn open_working_draft(
    db: &Connection,
    project_id: &str,
) -> Result<Option<ProjectWorkingDraft>, String> {
    require_active_project(db,project_id)?;
    let row: Option<(i64, String, String)> = db.query_row(
        "SELECT revision, saved_at, draft_json FROM project_working_draft WHERE project_id = ?1",
        [project_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(|error| error.to_string())?;
    row.map(|(revision, saved_at, json)| {
        Ok(ProjectWorkingDraft {
            project_id: project_id.to_owned(),
            revision,
            saved_at,
            content: decode_repository_content(db,&json)?,
        })
    })
    .transpose()
}

/// Resume a basic enterprise draft in the current workspace. Historical
/// selections, metered data and frozen results need their original editor.
pub(crate) fn resume_empty_enterprise_workspace(
    db: &mut Connection,
    project_id: &str,
    default_country: &str,
) -> Result<Option<ProjectWorkingDraft>, String> {
    resume_empty_enterprise_workspace_observed(db,project_id,default_country,|_,_|{})
}
pub(crate) fn resume_empty_enterprise_workspace_observed(
    db:&mut Connection,project_id:&str,default_country:&str,mut committed:impl FnMut(&DraftContent,&DraftContent),
) -> Result<Option<ProjectWorkingDraft>,String>{
    let saved = open_working_draft(db, project_id)?;
    let source = saved.as_ref().map(|draft| serde_json::to_value(&draft.content))
        .transpose().map_err(|error| error.to_string())?;
    if source.as_ref().and_then(|value| value.as_object()).is_some_and(|fields|
        fields.iter().any(|(key, value)| !value.is_null()
            && !matches!(key.as_str(), "schemaVersion" | "countryCode" | "projectName" | "objectiveText")))
        || !is_empty_enterprise_project(db, project_id)? {
        return Ok(saved);
    }

    let country = match source.as_ref() {
        Some(value) => value["countryCode"].as_str().unwrap_or("CN"),
        None => default_country,
    };
    let mut content = creation_country_draft(country);
    let DraftContent::V4(value) = &mut content else { unreachable!() };
    if let Some(source) = source.as_ref() {
        value.project_name = source["projectName"].as_str().unwrap_or_default().to_owned();
        value.objective_text = source["objectiveText"].as_str().unwrap_or_default().to_owned();
    }
    let month: String = db.query_row("SELECT strftime('%Y-%m','now','localtime')", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    value.coupling_workspace = Some(crate::project_coupling::empty_workspace(&month));

    let expected = saved.as_ref().map(|draft| draft.revision);
    match save_working_draft_transaction(db, project_id, expected, &content, |tx, _| {
        if is_empty_enterprise_project(tx, project_id)? { Ok(()) }
        else { Err("PROJECT_RESUME_SOURCE_CHANGED".into()) }
    }) {
        Ok((draft, ())) => {if let Some(source)=saved.as_ref(){committed(&source.content,&draft.content);}Ok(Some(draft))},
        Err(error) if matches!(error.as_str(), "DRAFT_REVISION_CONFLICT" | "PROJECT_RESUME_SOURCE_CHANGED") =>
            open_working_draft(db, project_id),
        Err(error) => Err(error),
    }
}

fn is_empty_enterprise_project(db: &Connection, project_id: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1 AND project_kind='SINGLE_ENTERPRISE')
           AND NOT EXISTS(SELECT 1 FROM project_version WHERE project_id=?1)
           AND NOT EXISTS(SELECT 1 FROM project_proposal WHERE project_id=?1)
           AND NOT EXISTS(SELECT 1 FROM project_meter_load WHERE project_id=?1)
           AND NOT EXISTS(SELECT 1 FROM project_meter_load_result WHERE project_id=?1)",
        [project_id], |row| row.get(0),
    ).map_err(|error| error.to_string())
}

pub fn save_working_draft(db:&mut Connection,project_id:&str,expected_revision:Option<i64>,content:&DraftContent)->Result<ProjectWorkingDraft,String>{
    save_working_draft_transaction(db,project_id,expected_revision,content,|_,_|Ok(())).map(|(draft,_)|draft)
}

pub(crate) fn require_active_project(db:&Connection,project_id:&str)->Result<(),String>{
    let removed:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM project_removal WHERE project_id=?1)",[project_id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if removed{Err("PROJECT_REMOVED".into())}else{Ok(())}
}

// Only the Repository mints this proof after a committed save or a checked open.
// It is never deserialized, persisted as a second truth, or supplied by the UI.
pub(crate) struct InputSaveProof { project_id:String, revision:i64, body_sha256:String,logical_sha256:String }
impl InputSaveProof {
    pub(crate) fn reconcile(&mut self,revision:i64,fingerprint:&str,body_sha256:&str) {
        if self.logical_sha256==fingerprint { self.revision=revision; self.body_sha256=body_sha256.into(); }
    }
}
/// A checked Repository open can own the same process-local proof as a save.
/// It does not mint a Run or a result receipt.
pub(crate) fn qualify_opened_input(db:&Connection,project:&str,revision:i64,content:&DraftContent,fingerprint:&str)->Result<InputSaveProof,String>{
 validate_content(content)?;
 let header=stored_draft_header(db,project)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
 if header.revision!=revision{return Err("DRAFT_REVISION_CONFLICT".into());}
 if crate::portable::digest(serde_json::to_string(content).map_err(|e|e.to_string())?.as_bytes())!=fingerprint{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
 if header.logical_sha256!=fingerprint{
  let current=open_working_draft(db,project)?.ok_or("PROJECT_INPUT_SOURCE_CHANGED")?;
  if current.revision==revision&&current.content==*content{return Err("PROJECT_INPUT_CANONICAL_FALLBACK".into());}
  return Err("PROJECT_INPUT_SOURCE_CHANGED".into());
 }
 Ok(InputSaveProof{project_id:project.into(),revision,body_sha256:header.body_sha256,logical_sha256:fingerprint.into()})
}
pub(crate) struct DraftSaveStamp { pub revision:i64, pub saved_at:String }

enum StoredValidation<'a> { Full(&'a DraftContent), Input(&'a InputSaveProof), ArchivedProposal(&'a DraftContent) }

fn write_draft_row(db:&Connection,project_id:&str,revision:i64,json:&str,saved_at:&str)->Result<(),String>{
    db.execute("INSERT INTO project_working_draft(project_id,revision,draft_json,saved_at) VALUES(?1,?2,?3,?4) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision,draft_json=excluded.draft_json,saved_at=excluded.saved_at",params![project_id,revision,json,saved_at]).map_err(|e|e.to_string())?;
    Ok(())
}

fn save_meter_locations(db:&Connection,root:&str,source:&DraftContent,saved_at:&str)->Result<(),String>{
    let mut ids:Vec<String>=crate::project_meter_scope::list(db,root)?.into_iter().filter(|point|point.ordinal>1).map(|p|p.workspace_id).collect();
    if let Some(factory)=crate::project_factory_scope::get(db,root)?{ids.push(factory.workspace_id);}
    for id in &ids {
        let mut draft=open_working_draft(db,id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
        crate::project_meter_scope::inherit_location(&mut draft.content,source)?;
        validate_content(&draft.content)?;
        validate_stored_transition(db,&draft.content,Some(id))?;
        crate::project_meter_scope::validate_shared_settings(db,id,&draft.content,false)?;
        let json=serde_json::to_string(&draft.content).map_err(|e|e.to_string())?;
        let packed=encode_repository_content(db,&draft.content,&json)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
        crate::project_payload_store::install(db,&packed)?;
        write_draft_row(db,id,draft.revision+1,&packed.manifest,saved_at)?;
    }
    Ok(())
}

// Both ordinary and input-owner saves use this one transaction and writer.
fn persist_working_draft<T>(
    db:&mut Connection, project_id:&str, expected_revision:Option<i64>, json:&str,
    validation:StoredValidation<'_>, blocks:Option<&crate::project_archive_codec::SharedEncoded>, after:impl FnOnce(&Connection,&DraftSaveStamp)->Result<T,String>,
)->Result<(DraftSaveStamp,T),String>{
    let clock=std::time::Instant::now();
    let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    let begin_ms=clock.elapsed().as_secs_f64()*1000.;
    require_active_project(&tx,project_id)?;
    if let Some(blocks)=blocks{if blocks.manifest!=json{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}crate::project_payload_store::install(&tx,blocks)?;}
    let blocks_ms=clock.elapsed().as_secs_f64()*1000.;
    let relocate = match validation {
        StoredValidation::Full(content)=>{
            validate_stored_transition(&tx,content,Some(project_id))?;
            crate::project_meter_scope::validate_shared_settings(&tx,project_id,content,true)?.then_some(content)
        }
        StoredValidation::ArchivedProposal(content)=>{crate::project_meter_scope::validate_shared_settings(&tx,project_id,content,false)?;None},
        StoredValidation::Input(proof)=>{
            if proof.project_id!=project_id||Some(proof.revision)!=expected_revision{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
            let stored:Option<(i64,String)>=tx.query_row("SELECT revision,draft_json FROM project_working_draft WHERE project_id=?1",[project_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
            let Some((revision,body))=stored else{return Err("PROJECT_INPUT_SOURCE_CHANGED".into())};
            if revision!=proof.revision{return Err("DRAFT_REVISION_CONFLICT".into());}
            if crate::portable::digest(body.as_bytes())!=proof.body_sha256{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
            None
        }
    };
    let transition_ms=clock.elapsed().as_secs_f64()*1000.;
    let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?1)",[project_id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !exists{return Err("PROJECT_NOT_FOUND".into());}
    let old:Option<i64>=tx.query_row("SELECT revision FROM project_working_draft WHERE project_id=?1",[project_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let revision=match(old,expected_revision){(None,None)=>1,(Some(old),Some(expected))if old==expected=>old+1,_=>return Err("DRAFT_REVISION_CONFLICT".into())};
    let saved_at:String=tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    write_draft_row(&tx,project_id,revision,json,&saved_at)?;
    if let Some(source)=relocate{save_meter_locations(&tx,project_id,source,&saved_at)?;}
    let draft_ms=clock.elapsed().as_secs_f64()*1000.;
    let stamp=DraftSaveStamp{revision,saved_at};let receipt=after(&tx,&stamp)?;
    let after_ms=clock.elapsed().as_secs_f64()*1000.;
    tx.commit().map_err(|e|e.to_string())?;
    crate::coupled_resident::trace_timing("archive_save",0,"persist_draft",serde_json::json!({"beginMs":begin_ms,"installDraftBlocksMs":blocks_ms-begin_ms,"transitionMs":transition_ms-blocks_ms,"writeDraftMs":draft_ms-transition_ms,"afterMs":after_ms-draft_ms,"commitMs":clock.elapsed().as_secs_f64()*1000.-after_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok((stamp,receipt))
}
pub(crate) fn save_working_draft_transaction<T>(
    db:&mut Connection,project_id:&str,expected_revision:Option<i64>,content:&DraftContent,
    after:impl FnOnce(&Connection,&ProjectWorkingDraft)->Result<T,String>,
)->Result<(ProjectWorkingDraft,T),String>{
    let clock=std::time::Instant::now();
    validate_content(content)?;
    let validate_ms=clock.elapsed().as_secs_f64()*1000.;
    let json=serde_json::to_string(content).map_err(|e|e.to_string())?;
    let serialize_ms=clock.elapsed().as_secs_f64()*1000.;
    let packed=encode_repository_content(db,content,&json)?;let stored=packed.as_ref().map_or(json.as_str(),|p|p.manifest.as_str());
    let encode_ms=clock.elapsed().as_secs_f64()*1000.;
    let (stamp,(saved,receipt))=persist_working_draft(db,project_id,expected_revision,stored,StoredValidation::Full(content),packed.as_ref(),|tx,stamp|{
        let saved=ProjectWorkingDraft{project_id:project_id.into(),revision:stamp.revision,saved_at:stamp.saved_at.clone(),content:content.clone()};
        let receipt=after(tx,&saved)?;Ok((saved,receipt))
    })?;
    debug_assert_eq!(stamp.revision,saved.revision);
    crate::coupled_resident::trace_timing("archive_save",0,"save_working_draft",serde_json::json!({"validateMs":validate_ms,"serializeMs":serialize_ms-validate_ms,"encodeMs":encode_ms-serialize_ms,"persistMs":clock.elapsed().as_secs_f64()*1000.-encode_ms,"logicalBytes":json.len(),"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok((saved,receipt))
}
// The proposal workflow supplies content checked against its immutable project archive.
// Its selections were already confirmed and are preserved exactly on this explicit restore.
pub(crate) fn restore_proposal_working_draft(
    db: &mut Connection, expected_revision: i64, proposal: &crate::project_proposal::ProposalOpen,
) -> Result<ProjectWorkingDraft, String> {
    let archived = proposal.archived_draft();
    let (project_id, content) = (archived.project_id.as_str(), &archived.content);
    let json = serde_json::to_string(content).map_err(|error| error.to_string())?;
    let packed = encode_repository_content(db, content, &json)?;
    let stored = packed.as_ref().map_or(json.as_str(), |value| value.manifest.as_str());
    let (stamp, ()) = persist_working_draft(
        db, project_id, Some(expected_revision), stored, StoredValidation::ArchivedProposal(content),
        packed.as_ref(), |_, _| Ok(()),
    )?;
    Ok(ProjectWorkingDraft {
        project_id: project_id.into(), revision: stamp.revision, saved_at: stamp.saved_at,
        content: content.clone(),
    })
}

pub(crate) fn save_unchanged_archive_draft<T>(db:&mut Connection,project_id:&str,expected_revision:i64,content:&DraftContent,reuse:&ArchiveDraftReuse,after:impl FnOnce(&Connection,&ProjectWorkingDraft)->Result<T,String>)->Result<(ProjectWorkingDraft,T),String>{
 let clock=std::time::Instant::now();let proof=&reuse.proof;
 if proof.project_id!=project_id||proof.revision!=expected_revision||crate::project_coupling::input_fingerprint(content)?!=proof.logical_sha256{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
 validate_content(content)?;
 let guard_ms=clock.elapsed().as_secs_f64()*1000.;
 let (_,result)=persist_working_draft(db,project_id,Some(expected_revision),&reuse.encoded.manifest,StoredValidation::Input(proof),Some(&reuse.encoded),|tx,stamp|{
  // Preserve source checks inside the original atomic write transaction.
  if let DraftContent::V4(v)=content{if let Some(w)=&v.coupling_workspace{crate::data_recognition::verify_workspace(tx,&v.country_code,w)?;crate::financial_capability::verify_workspace(tx,&v.country_code,w)?;}}
  let saved=ProjectWorkingDraft{project_id:project_id.into(),revision:stamp.revision,saved_at:stamp.saved_at.clone(),content:content.clone()};let receipt=after(tx,&saved)?;Ok((saved,receipt))
 })?;
 crate::coupled_resident::trace_timing("archive_save",0,"reuse_working_draft",serde_json::json!({"guardMs":guard_ms,"persistMs":clock.elapsed().as_secs_f64()*1000.-guard_ms,"totalMs":clock.elapsed().as_secs_f64()*1000.}));Ok(result)
}
pub(crate) fn save_owned_input(
    db:&mut Connection,project_id:&str,expected_revision:i64,content:&DraftContent,
    fingerprint:&str,proof:Option<&InputSaveProof>,plan:&crate::project_coupling::InputFingerprint,packing:&mut Option<crate::project_archive_codec::SharedInputPlan>,check:impl FnOnce()->Result<(),String>,
)->Result<(DraftSaveStamp,InputSaveProof),String>{
    let started=std::time::Instant::now();
    if proof.is_some(){crate::project_coupling::validate_input_edit(content)?;}else{validate_content(content)?;}
    let validated=started.elapsed().as_secs_f64()*1000.;
    let json=plan.serialize(content)?;
    // Original serde byte order and fingerprint are retained by the private owner.
    if crate::portable::digest(json.as_bytes())!=fingerprint{return Err("PROJECT_INPUT_SOURCE_CHANGED".into());}
    let serialized=started.elapsed().as_secs_f64()*1000.;
    let validation=match proof{Some(p)=>StoredValidation::Input(p),None=>StoredValidation::Full(content)};
    if packing.is_none(){*packing=Some(plan.packing(db,content)?);}
    let planned=started.elapsed().as_secs_f64()*1000.;
    let packed=Some(plan.packed(packing.as_ref().ok_or("PROJECT_INPUT_SOURCE_CHANGED")?,content,fingerprint)?);let stored=packed.as_ref().map_or(json.as_str(),|p|p.manifest.as_str());
    let encoded=started.elapsed().as_secs_f64()*1000.;
    let(stamp,())=persist_working_draft(db,project_id,Some(expected_revision),stored,validation,packed.as_ref(),|_,_|check())?;
    crate::coupled_resident::trace_timing("input_repository",stamp.revision as u64,if proof.is_some(){"edit"}else{"prepare"},serde_json::json!({"validationMs":validated,"serializationHashMs":serialized-validated,"packingPlanMs":planned-serialized,"encodeMs":encoded-planned,"transactionMs":started.elapsed().as_secs_f64()*1000.-encoded,"bytes":json.len(),"manifestBytes":stored.len(),"blockCount":packed.as_ref().map_or(0,|p|p.blocks.len())}));
    let next=InputSaveProof{project_id:project_id.into(),revision:stamp.revision,body_sha256:crate::portable::digest(stored.as_bytes()),logical_sha256:fingerprint.into()};Ok((stamp,next))
}

pub(crate) fn creation_country_draft(country_code: &str) -> DraftContent {
    DraftContent::V4(DraftContentV4 {
        schema_version: 4, country_code: country_code.to_owned(),
        objective_text: String::new(), project_name: String::new(),
        geo_selection: None, tou_selection: None, tariff_selection: None, retail_selection: None,
        residential_overrides: None, weather_resource_reference: None, project_products: None, storage_threshold: None, pv_advanced: None, coupling_workspace: None,
    })
}

pub fn attach_unassigned_draft(
    db: &mut Connection,
    scratch_id: &str,
    project_id: &str,
    expected_scratch_revision: i64,
) -> Result<AttachReceipt, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let scratch: Option<(String, i64, String)> = tx.query_row(
        "SELECT scratch_id, revision, draft_json FROM local_unassigned_draft WHERE slot = 'active'",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(|error| error.to_string())?;
    let Some((current_id, revision, json)) = scratch else {
        return Err("SCRATCH_DRAFT_NOT_FOUND".to_owned());
    };
    if current_id != scratch_id || revision != expected_scratch_revision {
        return Err("DRAFT_REVISION_CONFLICT".to_owned());
    }
    decode_content(&json)?;
    let project_exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM project WHERE project_id = ?1)",
            [project_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if !project_exists {
        return Err("PROJECT_NOT_FOUND".to_owned());
    }
    let existing = open_working_draft(&tx, project_id)?;
    let project_revision = if let Some(draft) = &existing {
        // Only the untouched published-load creation draft is replaceable by explicit attach.
        let initialization = crate::load_project::read_initialization(&tx, project_id)?;
        let defaults = crate::load_project::read_defaults(&tx, project_id)?;
        let replaceable = match (initialization, defaults) {
            (Some(initialization), Some(defaults)) => initialization.copied_from_project_id.is_none()
                && draft.revision == 1 && draft.content == creation_country_draft(&defaults.country_code),
            _ => false,
        };
        if !replaceable { return Err("PROJECT_DRAFT_ALREADY_EXISTS".to_owned()); }
        draft.revision + 1
    } else { 1 };
    let attached_at: String = tx
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    if let Some(draft) = existing {
        let changed = tx.execute("UPDATE project_working_draft SET revision=?2,draft_json=?3,saved_at=?4 WHERE project_id=?1 AND revision=?5",
            params![project_id, project_revision, json, attached_at, draft.revision]).map_err(|error| error.to_string())?;
        if changed != 1 { return Err("DRAFT_REVISION_CONFLICT".to_owned()); }
    } else {
        tx.execute("INSERT INTO project_working_draft (project_id, revision, draft_json, saved_at) VALUES (?1, 1, ?2, ?3)",
            params![project_id, json, attached_at]).map_err(|error| error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(AttachReceipt {
        project_revision,
        attached_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_enterprise_draft_resumes_in_current_workspace_without_creating_a_version() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let DraftContent::V4(mut input) = creation_country_draft("VN") else { unreachable!() };
        input.project_name = "未完成项目".into();
        input.objective_text = "已有项目说明".into();
        save_working_draft(&mut db, &project.project_id, None, &DraftContent::V4(input.clone())).unwrap();

        let resumed = resume_empty_enterprise_workspace(&mut db, &project.project_id, "CN").unwrap().unwrap();
        assert_eq!(resumed.revision, 2);
        let DraftContent::V4(mut migrated) = resumed.content.clone() else { unreachable!() };
        let workspace = migrated.coupling_workspace.take().unwrap();
        assert_eq!(workspace["input"]["models"], serde_json::json!([]));
        assert_eq!(migrated, input);
        assert_eq!(resume_empty_enterprise_workspace(&mut db, &project.project_id, "CN").unwrap(), Some(resumed));
        assert_eq!(db.query_row("SELECT COUNT(*) FROM project_version", [], |row| row.get::<_, i64>(0)).unwrap(), 0);

        let regional = create_local_project(&mut db, "REGIONAL").unwrap();
        let old = save_working_draft(&mut db, &regional.project_id, None, &creation_country_draft("CN")).unwrap();
        assert_eq!(resume_empty_enterprise_workspace(&mut db, &regional.project_id, "CN").unwrap(), Some(old));
    }

    #[test]
    fn coupled_profile_migration_preserves_replicas_and_drafts_and_refuses_lossy_down() {
        let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db,"000031_coupled_simulation_profile").unwrap(),"Approved coupled local migration missing");
        // Exercise 31 at its actual historical tip, never bypass its down guard.
        for sql in [
            include_str!("../../../../database/sqlite/migrations/000049_assistant_document.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000048_desktop_conversation_draft.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000047_project_factory_scope.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000046_project_attachment.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000045_local_preset_release_identity.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000044_project_meter_proposal.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000043_project_meter_scope.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000042_home_ai_answer.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000041_home_conversation.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000040_personal_proposal_company.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000039_project_proposal.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000038_optimization_plugin.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000037_financial_capability.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000036_data_recognition_plugin.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000035_project_payload_block.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000034_coupled_parameter_suite.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000033_project_removal.down.sql"),
            include_str!("../../../../database/sqlite/migrations/000032_project_coupling_archive.down.sql"),
        ] {
            db.execute_batch(sql).unwrap();
        }

        let down=include_str!("../../../../database/sqlite/migrations/000031_coupled_simulation_profile.down.sql");
        db.execute_batch(&down).unwrap();
        let scratch=save_unassigned(&mut db,None,&content()).unwrap();
        let hash="a".repeat(64);
        let old=serde_json::json!({"releaseId":"old-release","countryCode":"CN","category":"PV_FORMAL_DEFAULTS","presetKey":"OLD","objectId":"old-object","version":2,"contentSha256":hash,"parameters":{"unmodified":null}}).to_string();
        db.execute("INSERT INTO platform_simulation_preset_release VALUES('old-release','CN','PV_FORMAL_DEFAULTS','OLD','old-object',2,?1,?2)",params![hash,old]).unwrap();
        db.execute("INSERT INTO platform_simulation_preset_head VALUES('CN','PV_FORMAL_DEFAULTS','RESIDENTIAL',4,'PUBLISHED','[\"old-release\"]',?1)",[&hash]).unwrap();
        let tables=|db:&Connection|{let mut s=db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").unwrap();s.query_map([],|r|r.get::<_,String>(0)).unwrap().collect::<Result<Vec<_>,_>>().unwrap()};
        let before=tables(&db);db.execute_batch(MIGRATION_000031).unwrap();
        assert_eq!(tables(&db),before);assert_eq!(open_active_unassigned(&db).unwrap().unwrap(),scratch);
        assert_eq!(db.query_row("SELECT record_json FROM platform_simulation_preset_release",[],|r|r.get::<_,String>(0)).unwrap(),old);
        assert_eq!(db.query_row("SELECT revision FROM platform_simulation_preset_head",[],|r|r.get::<_,i64>(0)).unwrap(),4);
        db.execute_batch(&down).unwrap();db.execute_batch(MIGRATION_000031).unwrap();
        let new=serde_json::json!({"releaseId":"new-release","countryCode":"CN","category":"COUPLED_SIMULATION_PROFILE","presetKey":"NEW","objectId":"new-object","version":1,"contentSha256":hash}).to_string();
        db.execute("INSERT INTO platform_simulation_preset_release VALUES('new-release','CN','COUPLED_SIMULATION_PROFILE','NEW','new-object',1,?1,?2)",params![hash,new]).unwrap();
        assert!(db.execute_batch(&down).is_err());db.execute_batch("ROLLBACK;").unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM platform_simulation_preset_release",[],|r|r.get::<_,i64>(0)).unwrap(),2);
        assert!(migration_applied(&db,"000031_coupled_simulation_profile").unwrap());
        assert_eq!(open_active_unassigned(&db).unwrap().unwrap(),scratch);
        db.execute("DELETE FROM platform_simulation_preset_release WHERE release_id='new-release'",[]).unwrap();
        db.execute("INSERT INTO platform_simulation_preset_head VALUES('CN','COUPLED_SIMULATION_PROFILE','RESIDENTIAL',0,'MISSING','[]',?1)",[&hash]).unwrap();
        assert!(db.execute_batch(&down).is_err());db.execute_batch("ROLLBACK;").unwrap();
    }

    #[test]fn product_project_draft_reopens_exact_values_without_current_catalog(){
        let path=std::env::temp_dir().join(format!("yhc-project-product-{}.sqlite3",uuid::Uuid::new_v4()));
        let draft=serde_json::json!({"name":"选定组件","category":"PV_MODULE","subcategory":"","brand":"","model":"","description":"","parameters":{"kind":"PV_MODULE","ratedPowerWp":"450"},"dimensions":{},"weight":{},"price":{"currency":"CNY","unitPrice":"0","totalPrice":null,"basisQuantity":null,"basisUnit":null}});
        let content:DraftContent=serde_json::from_value(serde_json::json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":"产品项目","geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":null,"projectProducts":{"scenes":[],"products":[{"role":"PV_MODULE","selectedBy":"USER","product":{"productId":"PV-S-450","revision":1,"ownership":"PLATFORM","ownerUserId":null,"configurationVersion":"original-tech","priceVersion":"original-price","draft":draft,"origin":null}}]}})).unwrap();
        let id;{let mut db=open_database(&path).unwrap();let project=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();id=project.project_id;save_working_draft(&mut db,&id,None,&content).unwrap();}
        {let db=open_initialized_database(&path).unwrap();let reopened=open_working_draft(&db,&id).unwrap().unwrap();assert_eq!(reopened.content,content);let raw=serde_json::to_value(reopened.content).unwrap();assert_eq!(raw["projectProducts"]["products"][0]["product"]["draft"]["price"]["unitPrice"],"0");assert!(raw["projectProducts"]["products"][0]["product"]["draft"]["price"]["totalPrice"].is_null());}std::fs::remove_file(path).unwrap();
    }

    // Reproduce bytes already persisted by an older Desktop, not a newly selected value.
    fn seed_historical_scratch(db: &Connection, value: &serde_json::Value) -> LocalUnassignedDraftContent {
        db.execute("INSERT OR REPLACE INTO local_unassigned_draft (slot,scratch_id,revision,draft_json,saved_at) VALUES ('active',?1,1,?2,'2026-01-01T00:00:00Z')",
            params![uuid::Uuid::new_v4().to_string(),value.to_string()]).unwrap();
        open_active_unassigned_content(db).unwrap().unwrap()
    }

    fn seed_historical_project(db: &Connection, project_id: &str, value: &serde_json::Value) {
        db.execute("INSERT INTO project_working_draft (project_id,revision,draft_json,saved_at) VALUES (?1,1,?2,'2026-01-01T00:00:00Z')",
            params![project_id,value.to_string()]).unwrap();
    }

    #[test]
    fn catalog_package_migration_creates_a_separate_replica_without_changing_drafts() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000004_platform_catalog_replica").unwrap());
        for table in [
            "platform_catalog_package",
            "platform_catalog_active",
            "platform_catalog_record",
            "platform_catalog_relation",
        ] {
            let exists: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(exists, 1, "missing {table}");
        }
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM local_unassigned_draft", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn personal_price_library_forward_migration_preserves_existing_scratch() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(MIGRATION_000001).unwrap();
        db.execute_batch(MIGRATION_000002).unwrap();
        db.execute_batch(MIGRATION_000003).unwrap();
        db.execute_batch(MIGRATION_000004).unwrap();
        let before = save_unassigned(&mut db, None, &content()).unwrap();
        apply_migrations(&mut db).unwrap();
        assert_eq!(open_active_unassigned(&db).unwrap().unwrap(), before);
        assert!(migration_applied(&db, "000005_personal_price_library").unwrap());
        assert_eq!(
            db.query_row("SELECT count(*) FROM personal_price_copy", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn catalog_v2_relation_migration_preserves_existing_v1_package_and_personal_data() {
        let mut db = Connection::open_in_memory().unwrap();
        for migration in [
            MIGRATION_000001,
            MIGRATION_000002,
            MIGRATION_000003,
            MIGRATION_000004,
            MIGRATION_000005,
        ] {
            db.execute_batch(migration).unwrap();
        }
        let package_id = "a".repeat(64);
        db.execute("INSERT INTO platform_catalog_package (package_id, formal_revision, manifest_json, installed_at) VALUES (?1, 1, '{}', '2026-09-30T00:00:00Z')", [&package_id]).unwrap();
        db.execute(
            "INSERT INTO platform_catalog_active (slot, package_id) VALUES (1, ?1)",
            [&package_id],
        )
        .unwrap();
        db.execute("INSERT INTO platform_catalog_relation (package_id, catalog_type, relation_type, ordinal, payload_json) VALUES (?1, 'tou-plans', 'sourceMappings', 0, '{}')", [&package_id]).unwrap();
        db.execute("INSERT INTO personal_price_copy (copy_id, revision, display_name, source_package_id, region_object_id, price_area_object_id, filter_json, records_json, created_at, updated_at) VALUES ('copy-1', 1, '我的电价', ?1, 'region-1', 'area-1', '{}', '[]', '2026-09-30', '2026-09-30')", [&package_id]).unwrap();

        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000006_catalog_v2_relations").unwrap());
        assert_eq!(
            db.query_row(
                "SELECT package_id FROM platform_catalog_active WHERE slot = 1",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            package_id
        );
        assert_eq!(db.query_row("SELECT payload_json FROM platform_catalog_relation WHERE relation_type = 'sourceMappings'", [], |row| row.get::<_, String>(0)).unwrap(), "{}");
        assert_eq!(
            db.query_row("SELECT count(*) FROM personal_price_copy", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        db.execute("INSERT INTO platform_catalog_relation (package_id, catalog_type, relation_type, ordinal, payload_json) VALUES (?1, 'tou-plans', 'v4Boundaries', 0, '{}')", [&package_id]).unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(execute_migration(
            &mut db,
            include_str!(
                "../../../../database/sqlite/migrations/000006_catalog_v2_relations.down.sql"
            )
        )
        .is_err());
        assert!(migration_applied(&db, "000006_catalog_v2_relations").unwrap());
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM platform_catalog_relation",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            2
        );
    }

    #[test]
    fn catalog_v3_migration_preserves_v2_records_and_personal_copy_then_accepts_new_types() {
        let mut db = Connection::open_in_memory().unwrap();
        for migration in [
            MIGRATION_000001,
            MIGRATION_000002,
            MIGRATION_000003,
            MIGRATION_000004,
            MIGRATION_000005,
            MIGRATION_000006,
        ] {
            db.execute_batch(migration).unwrap();
        }
        let package_id = "a".repeat(64);
        db.execute("INSERT INTO platform_catalog_package (package_id, formal_revision, manifest_json, installed_at) VALUES (?1, 1, '{}', '2026-09-30T00:00:00Z')", [&package_id]).unwrap();
        db.execute(
            "INSERT INTO platform_catalog_active (slot, package_id) VALUES (1, ?1)",
            [&package_id],
        )
        .unwrap();
        db.execute("INSERT INTO platform_catalog_record (package_id, catalog_type, release_id, ordinal, object_id, category_code, schema_version, status, valid_from, valid_to, release_json, data_json) VALUES (?1,'proxy-tariffs','old-tariff',0,'old-object','PROXY_TARIFF','3.0.0','PUBLISHED','2025-01-01T00:00:00Z',NULL,'{}','{}')", [&package_id]).unwrap();
        db.execute("INSERT INTO platform_catalog_relation (package_id, catalog_type, relation_type, ordinal, payload_json) VALUES (?1,'geo-grid','absences',0,'{}')", [&package_id]).unwrap();
        db.execute("INSERT INTO personal_price_copy (copy_id, revision, display_name, source_package_id, region_object_id, price_area_object_id, filter_json, records_json, created_at, updated_at) VALUES ('copy-1',1,'我的电价',?1,'region-1','area-1','{}','[]','2026-09-30','2026-09-30')", [&package_id]).unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000007_catalog_v3_replica").unwrap());
        assert_eq!(
            db.query_row(
                "SELECT release_id FROM platform_catalog_record",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "old-tariff"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM personal_price_copy", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        db.execute("INSERT INTO platform_catalog_record (package_id, catalog_type, release_id, ordinal, object_id, category_code, schema_version, status, valid_from, valid_to, release_json, data_json) VALUES (?1,'retail-tou-tariffs','new-retail',0,'new-object','RETAIL_TOU_TARIFF','1.0.0','PUBLISHED','2025-01-01T00:00:00Z',NULL,'{}','{}')", [&package_id]).unwrap();
        db.execute("INSERT INTO platform_catalog_relation (package_id, catalog_type, relation_type, ordinal, payload_json) VALUES (?1,'geo-grid','countryTimeZones',0,'{}')", [&package_id]).unwrap();
    }

    #[test]
    fn catalog_source_issues_migration_marks_existing_v3_for_exact_repair_without_changing_drafts() {
        let mut db = Connection::open_in_memory().unwrap();
        for migration in [MIGRATION_000001, MIGRATION_000002, MIGRATION_000003,
            MIGRATION_000004, MIGRATION_000005, MIGRATION_000006, MIGRATION_000007,
            MIGRATION_000008] {
            db.execute_batch(migration).unwrap();
        }
        let prior = save_unassigned_content(&mut db, None, &DraftContent::V4(DraftContentV4 {
            schema_version: 4, country_code: "VN".to_owned(), objective_text: "".to_owned(),
            project_name: "河内草稿".to_owned(), geo_selection: None, tou_selection: None,
            tariff_selection: None, retail_selection: None, residential_overrides: None, weather_resource_reference: None, project_products: None, storage_threshold: None, pv_advanced: None, coupling_workspace: None,
        })).unwrap();
        let package_id = "a".repeat(64);
        db.execute("INSERT INTO platform_catalog_package (package_id, formal_revision, manifest_json, installed_at) VALUES (?1, 11, '{\"contractVersion\":\"3.0.0\"}', '2026-10-01T00:00:00Z')", [&package_id]).unwrap();
        db.execute("INSERT INTO platform_catalog_active (slot, package_id) VALUES (1, ?1)", [&package_id]).unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(crate::catalog_package::source_issues_repair_needed(&db).unwrap());
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(), prior);
    }

    #[test]
    fn catalog_v3_down_migration_refuses_to_drop_an_installed_v3_package() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let package_id = "a".repeat(64);
        db.execute("INSERT INTO platform_catalog_package (package_id, formal_revision, manifest_json, installed_at) VALUES (?1, 1, '{\"contractVersion\":\"3.0.0\"}', '2026-09-30T00:00:00Z')", [&package_id]).unwrap();
        assert!(execute_migration(
            &mut db,
            include_str!(
                "../../../../database/sqlite/migrations/000007_catalog_v3_replica.down.sql"
            )
        )
        .is_err());
        assert!(migration_applied(&db, "000007_catalog_v3_replica").unwrap());
        assert_eq!(
            db.query_row(
                "SELECT package_id FROM platform_catalog_package",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            package_id
        );
    }

    fn content() -> DraftContentV1 {
        DraftContentV1 {
            schema_version: 1,
            objective_text: "惠州园区\n负荷与储能".to_owned(),
            project_name: "惠州园区".to_owned(),
        }
    }

    #[test]
    fn working_draft_migration_round_trip_keeps_000001() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let versions: Vec<String> = db
            .prepare("SELECT version FROM schema_migration ORDER BY version")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            versions,
            [
                "000001_local_project_initial",
                "000002_project_working_draft",
                "000003_local_working_draft_constraints",
                "000004_platform_catalog_replica",
                "000005_personal_price_library",
                "000006_catalog_v2_relations",
                "000007_catalog_v3_replica",
                "000008_catalog_source_issues",
                "000009_catalog_source_issues_repair",
                "000010_catalog_business_projection",
                "000011_residential_group_geo_scope",
                "000012_weather_resource_cache",
                "000013_project_load_initialization",
                "000014_project_load_defaults",
                "000015_project_meter_load_result",
                "000016_project_load_monthly_multipliers",
                "000017_personal_load_configuration",
                "000018_spot_price",
                "000019_spot_price_cache",
                "000020_catalog_update_state",
                "000021_product_catalog",
                "000022_scene_methods",
                "000023_storage_threshold_settings",
                "000024_scene_configuration_private",
                "000025_simulation_preview_defaults",
                "000026_wind_parameters",
                "000027_wind_preview_defaults",
                "000028_simulation_presets",
                "000029_charging_preview_defaults",
                "000030_diesel_preview_defaults",
                "000031_coupled_simulation_profile",
                "000032_project_coupling_archive",
                "000033_project_removal",
                "000034_coupled_parameter_suite",
                "000035_project_payload_block",
                "000036_data_recognition_plugin",
                "000037_financial_capability",
                "000038_optimization_plugin",
                "000039_project_proposal",
                "000040_personal_proposal_company",
                "000041_home_conversation",
                "000042_home_ai_answer",
                "000043_project_meter_scope",
                "000044_project_meter_proposal",
                "000045_local_preset_release_identity",
                "000046_project_attachment",
                "000047_project_factory_scope",
                "000048_desktop_conversation_draft",
                "000049_assistant_document"
            ]
        );
        db.execute_batch(include_str!(
            "../../../../database/sqlite/migrations/000003_local_working_draft_constraints.down.sql"
        ))
        .unwrap();
        db.execute_batch(include_str!(
            "../../../../database/sqlite/migrations/000002_project_working_draft.down.sql"
        ))
        .unwrap();
        db.execute_batch(include_str!(
            "../../../../database/sqlite/migrations/000002_project_working_draft.up.sql"
        ))
        .unwrap();
        db.execute_batch(MIGRATION_000003).unwrap();
        let reopened_versions:Vec<String>=db.prepare("SELECT version FROM schema_migration ORDER BY version").unwrap()
            .query_map([],|r|r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(reopened_versions,versions);

        assert!(migration_applied(&db,"000022_scene_methods").unwrap(),"Missing approved local method cache migration");
        assert_eq!(db.query_row("SELECT count(*) FROM platform_scene_method",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }

    #[test]
    fn working_draft_v3_personal_price_snapshot_survives_scratch_and_project_reopen() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let value = serde_json::json!({
            "schemaVersion":3,"objectiveText":"","projectName":"个人价格项目","geoSelection":null,"touSelection":null,
            "tariffSelection":{"source":"PERSONAL","copyId":"copy-1","copyRevision":2,"priceAreaObjectId":"area-1","month":"2026-01",
                "packageId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "objectId":"tariff-object","releaseId":"tariff-r1","schemaVersion":"3.0.0","categoryCode":"PROXY_TARIFF","scopeType":"GLOBAL",
                "validFrom":"2025-12-31T16:00:00Z","validTo":null,"sourceRefs":[{"locator":"source!A2"}],
                "sourceRelease":{"releaseId":"tariff-r1","categoryCode":"PROXY_TARIFF","sourceRefs":[{"locator":"source!A2"}]},
                "contentHash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                "data":{"agencyPurchasePriceCnyPerKwh":"0","capacityPriceCnyPerKvaMonth":null,"pendingAgencyPriceText":""}}
        });
        let content: DraftContent = serde_json::from_value(value.clone()).unwrap();
        let scratch = save_unassigned_content(&mut db, None, &content).unwrap();
        assert_eq!(
            open_active_unassigned_content(&db).unwrap().unwrap(),
            scratch
        );
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let saved = save_working_draft(&mut db, &project.project_id, None, &content).unwrap();
        assert_eq!(
            open_working_draft(&db, &project.project_id)
                .unwrap()
                .unwrap(),
            saved
        );
        let mut legacy = value.clone();
        legacy["tariffSelection"]
            .as_object_mut()
            .unwrap()
            .remove("priceAreaObjectId");
        let old_personal: DraftContent = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(save_unassigned_content(&mut db, Some(scratch.revision), &old_personal).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
        // The compatibility case starts with an actual stored row missing the optional field.
        let historical = seed_historical_scratch(&db, &legacy);
        let historical_project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        seed_historical_project(&db, &historical_project.project_id, &legacy);
        legacy["projectName"] = serde_json::json!("历史副本只改名");
        let renamed: DraftContent = serde_json::from_value(legacy).unwrap();
        let legacy_saved = save_unassigned_content(&mut db, Some(historical.revision), &renamed).unwrap();
        let renamed_project = save_working_draft(&mut db, &historical_project.project_id, Some(1), &renamed).unwrap();
        assert_eq!(open_working_draft(&db, &historical_project.project_id).unwrap().unwrap(), renamed_project);
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(), legacy_saved);
        let old_value = serde_json::to_value(&historical.content).unwrap();
        let next_value = serde_json::to_value(&legacy_saved.content).unwrap();
        assert_eq!(old_value["tariffSelection"], next_value["tariffSelection"]);
        assert!(crate::catalog_access::verify_new_selections(&db, &next_value, Some(&old_value), &crate::catalog_access::CatalogAccess::default()).is_ok());
        let mut mismatched = value;
        mismatched["geoSelection"] = serde_json::json!({
            "source":"PLATFORM","packageId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "objectId":"binding","releaseId":"geo-release","schemaVersion":"2.0.0",
            "categoryCode":"REGION_PRICE_AREA_BINDING","scopeType":"GLOBAL","validFrom":"2025-12-31T16:00:00Z",
            "validTo":null,"sourceRefs":[],"contentHash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            "data":{"priceAreaObjectId":"area-other"}
        });
        let invalid: DraftContent = serde_json::from_value(mismatched).unwrap();
        assert!(save_unassigned_content(&mut db, Some(legacy_saved.revision), &invalid).is_err());
    }

    #[test]
    fn working_draft_v4_country_and_retail_reopen_without_price_fallback() {
        let path = std::env::temp_dir().join(format!("yhc-v4-country-{}.sqlite3", uuid::Uuid::new_v4()));
        let geo = serde_json::json!({
            "source":"PLATFORM","packageId":"a".repeat(64),"objectId":"binding","releaseId":"geo-release",
            "schemaVersion":"2.0.0","categoryCode":"REGION_PRICE_AREA_BINDING","scopeType":"GLOBAL",
            "validFrom":"2025-06-30T17:00:00Z","validTo":null,"sourceRefs":[],"contentHash":"b".repeat(64),
            "data":{"priceAreaObjectId":"vn-area"}
        });
        let retail = serde_json::json!({
            "source":"PLATFORM","packageId":"a".repeat(64),"objectId":"retail","releaseId":"retail-release",
            "schemaVersion":"1.0.0","categoryCode":"RETAIL_TOU_TARIFF","scopeType":"GLOBAL",
            "validFrom":"2025-06-30T17:00:00Z","validTo":"2025-07-31T17:00:00Z","sourceRefs":[],
            "contentHash":"c".repeat(64),"data":{"countryCode":"VN","priceAreaObjectId":"vn-area",
                "billingPeriod":"2025-07","currency":"VND","energyUnit":"VND/kWh",
                "rates":[{"tierCode":"PEAK","energyPrice":"3640"}]}
        });
        let value = serde_json::json!({"schemaVersion":4,"countryCode":"VN","objectiveText":"",
            "projectName":"河内项目","geoSelection":geo,"touSelection":null,"tariffSelection":null,
            "retailSelection":retail});
        let content: DraftContent = serde_json::from_value(value.clone()).unwrap();
        let project_id;
        {
            let mut db = open_database(&path).unwrap();
            let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
            project_id = project.project_id;
            assert_eq!(save_working_draft(&mut db, &project_id, None, &content).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
            seed_historical_project(&db, &project_id, &value);
            save_working_draft(&mut db, &project_id, Some(1), &content).unwrap();
        }
        {
            let db = open_database(&path).unwrap();
            let reopened = open_working_draft(&db, &project_id).unwrap().unwrap();
            assert_eq!(serde_json::to_value(reopened.content).unwrap(), value);
        }
        let mut invalid = value;
        invalid["countryCode"] = serde_json::json!("CN");
        let invalid_content: DraftContent = serde_json::from_value(invalid).unwrap();
        let mut db = open_database(&path).unwrap();
        assert_eq!(save_working_draft(&mut db, &project_id, Some(2), &invalid_content).unwrap_err(), "DRAFT_CONTENT_INVALID");
        drop(db);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn residential_draft_saves_exact_record_and_separate_override_without_catalog_refresh() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let record = crate::residential_tariff::test_record(0);
        let r = &record["release"]; let area = &record["data"]["priceAreaObjectId"];
        let selection = serde_json::json!({"source":"PLATFORM","packageId":"a".repeat(64),
            "objectId":r["objectId"],"releaseId":r["releaseId"],"categoryCode":r["categoryCode"],"schemaVersion":r["schemaVersion"],
            "scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"contentHash":"b".repeat(64),
            "data":record["data"],"residential":{"record":record,"formalRevision":7,"voltageKv":"0.220"},
            "selectionContext":{"countryCode":"CN","month":"2024-01","sourcePriceAreaObjectId":area,"targetPriceAreaObjectId":area}});
        let mut value = serde_json::json!({"schemaVersion":4,"countryCode":"CN","projectName":"居民测试","objectiveText":"",
            "geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":selection,
            "residentialOverrides":{"selectionReleaseId":r["releaseId"],"fields":[{"path":"seasons/0/tiers/0/allDayPrice","value":{"status":"KNOWN","value":"0.0000"},"reason":"本项目约定"}]}});
        let saved = save_unassigned_content(&mut db,None,&serde_json::from_value(value.clone()).unwrap()).unwrap();
        value["projectName"] = serde_json::json!("只改名称");
        save_unassigned_content(&mut db,Some(saved.revision),&serde_json::from_value(value.clone()).unwrap()).unwrap();
        let reopened = open_active_unassigned_content(&db).unwrap().unwrap();
        assert_eq!(serde_json::to_value(reopened.content).unwrap(),value);
        let mut malformed=value.clone();
        malformed["residentialOverrides"]["fields"][0]["value"]["value"] = serde_json::json!(0);
        assert!(save_unassigned_content(&mut db,Some(2),&serde_json::from_value(malformed).unwrap()).is_err());
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap().revision,2);
    }

    #[test]
    fn residential_incomplete_facts_draft_reopens_without_normalization() {
        for index in 0..2 {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let record = crate::residential_tariff::test_incomplete_record(index);
        let r = &record["release"]; let area = &record["data"]["priceAreaObjectId"];
        let selection = serde_json::json!({"source":"PLATFORM","packageId":"a".repeat(64),
            "objectId":r["objectId"],"releaseId":r["releaseId"],"categoryCode":r["categoryCode"],"schemaVersion":r["schemaVersion"],
            "scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"contentHash":"b".repeat(64),
            "data":record["data"],"residential":{"record":record,"formalRevision":7,"voltageKv":"0.220"},
            "selectionContext":{"countryCode":"CN","month":"2025-05","sourcePriceAreaObjectId":area,"targetPriceAreaObjectId":area}});
        let mut value = serde_json::json!({"schemaVersion":4,"countryCode":"CN","projectName":"居民测试","objectiveText":"",
            "geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":selection,
            "residentialOverrides":{"selectionReleaseId":r["releaseId"],"fields":[{"path":"seasons/0/tiers/0/allDayPrice","value":{"status":"KNOWN","value":"0.0000"},"reason":"本项目约定"}]}});
        let saved = save_unassigned_content(&mut db,None,&serde_json::from_value(value.clone()).unwrap()).unwrap();
        value["projectName"] = serde_json::json!("只改名称");
        save_unassigned_content(&mut db,Some(saved.revision),&serde_json::from_value(value.clone()).unwrap()).unwrap();
        let reopened = open_active_unassigned_content(&db).unwrap().unwrap();
        assert_eq!(serde_json::to_value(reopened.content).unwrap(),value);
        let mut malformed=value.clone();
        malformed["residentialOverrides"]["fields"][0]["value"]["value"] = serde_json::json!(0);
        assert!(save_unassigned_content(&mut db,Some(2),&serde_json::from_value(malformed).unwrap()).is_err());
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap().revision,2);
    }
    }

    #[test]
    fn residential_geo_reference_draft_reopens_exact_selected_identity() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let example: serde_json::Value=serde_json::from_str(include_str!("../../../../tests/fixtures/residential/geo-reference-examples.json")).unwrap();
        let record=example["record"].clone();
        let r = &record["release"]; let area = &record["data"]["priceAreaObjectId"];
        let selection = serde_json::json!({"source":"PLATFORM","packageId":"a".repeat(64),
            "objectId":r["objectId"],"releaseId":r["releaseId"],"categoryCode":r["categoryCode"],"schemaVersion":r["schemaVersion"],
            "scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"contentHash":"b".repeat(64),
            "data":record["data"],"residential":{"record":record,"formalRevision":7,"voltageKv":"0.220","priceAreaReference":example["selections"][1]["priceAreaReference"]},
            "selectionContext":{"countryCode":"CN","month":"2025-01","sourcePriceAreaObjectId":area,"targetPriceAreaObjectId":area}});
        let mut value = serde_json::json!({"schemaVersion":4,"countryCode":"CN","projectName":"居民测试","objectiveText":"",
            "geoSelection":null,"touSelection":null,"tariffSelection":null,"retailSelection":selection,
            "residentialOverrides":{"selectionReleaseId":r["releaseId"],"fields":[{"path":"seasons/0/tiers/0/allDayPrice","value":{"status":"KNOWN","value":"0.0000"},"reason":"本项目约定"}]}});
        let saved = save_unassigned_content(&mut db,None,&serde_json::from_value(value.clone()).unwrap()).unwrap();
        value["projectName"] = serde_json::json!("只改名称");
        save_unassigned_content(&mut db,Some(saved.revision),&serde_json::from_value(value.clone()).unwrap()).unwrap();
        let reopened = open_active_unassigned_content(&db).unwrap().unwrap();
        assert_eq!(serde_json::to_value(reopened.content).unwrap(),value);
        let mut malformed=value.clone();
        malformed["residentialOverrides"]["fields"][0]["value"]["value"] = serde_json::json!(0);
        assert!(save_unassigned_content(&mut db,Some(2),&serde_json::from_value(malformed).unwrap()).is_err());
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap().revision,2);
    }

    #[test]
    fn working_draft_v4_country_only_reopens_without_geo_or_price() {
        let path = std::env::temp_dir().join(format!("yhc-v4-country-only-{}.sqlite3", uuid::Uuid::new_v4()));
        let value = serde_json::json!({"schemaVersion":4,"countryCode":"VN","objectiveText":"",
            "projectName":"河内待选项目","geoSelection":null,"touSelection":null,
            "tariffSelection":null,"retailSelection":null});
        let content: DraftContent = serde_json::from_value(value.clone()).unwrap();
        let project_id;
        {
            let mut db = open_database(&path).unwrap();
            project_id = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap().project_id;
            save_working_draft(&mut db, &project_id, None, &content).unwrap();
            save_unassigned_content(&mut db, None, &content).unwrap();
        }
        {
            let db = open_database(&path).unwrap();
            assert_eq!(serde_json::to_value(open_working_draft(&db, &project_id).unwrap().unwrap().content).unwrap(), value);
            assert_eq!(serde_json::to_value(open_active_unassigned_content(&db).unwrap().unwrap().content).unwrap(), value);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn working_draft_forward_constraint_upgrade_preserves_existing_scratch() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(MIGRATION_000001).unwrap();
        db.execute_batch(MIGRATION_000002).unwrap();
        let before = save_unassigned(&mut db, None, &content()).unwrap();
        apply_migrations(&mut db).unwrap();
        assert_eq!(open_active_unassigned(&db).unwrap().unwrap(), before);
        assert!(migration_applied(&db, "000003_local_working_draft_constraints").unwrap());
    }

    #[test]
    fn working_draft_rejects_null_slot_null_project_and_orphan_project() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let json = serde_json::to_string(&content()).unwrap();
        let timestamp = "2026-09-29T00:00:00.000Z";
        assert!(db.execute(
            "INSERT INTO local_unassigned_draft (slot,scratch_id,revision,draft_json,saved_at) VALUES (NULL,?1,1,?2,?3)",
            params![uuid::Uuid::new_v4().to_string(), json, timestamp],
        ).is_err());
        assert!(db.execute(
            "INSERT INTO project_working_draft (project_id,revision,draft_json,saved_at) VALUES (NULL,1,?1,?2)",
            params![json, timestamp],
        ).is_err());
        assert!(db.execute(
            "INSERT INTO project_working_draft (project_id,revision,draft_json,saved_at) VALUES (?1,1,?2,?3)",
            params![uuid::Uuid::new_v4().to_string(), json, timestamp],
        ).is_err());
        assert_eq!(
            db.query_row("SELECT count(*) FROM local_unassigned_draft", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project_working_draft", [], |row| row
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }

    #[test]
    fn working_draft_constraint_upgrade_stops_without_erasing_invalid_legacy_row() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(MIGRATION_000001).unwrap();
        db.execute_batch(MIGRATION_000002).unwrap();
        let json = serde_json::to_string(&content()).unwrap();
        db.execute(
            "INSERT INTO local_unassigned_draft (slot,scratch_id,revision,draft_json,saved_at) VALUES (NULL,?1,1,?2,'2026-09-29T00:00:00.000Z')",
            params![uuid::Uuid::new_v4().to_string(), json],
        ).unwrap();
        assert!(apply_migrations(&mut db).is_err());
        assert!(db.is_autocommit());
        assert!(!migration_applied(&db, "000003_local_working_draft_constraints").unwrap());
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM local_unassigned_draft WHERE slot IS NULL",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        db.execute("DELETE FROM local_unassigned_draft WHERE slot IS NULL", [])
            .unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000003_local_working_draft_constraints").unwrap());
    }

    #[test]
    fn working_draft_save_reopen_and_conflict_do_not_create_project() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let first = save_unassigned(&mut db, None, &content()).unwrap();
        assert_eq!(first.revision, 1);
        assert_eq!(
            open_active_unassigned(&db).unwrap().unwrap().content,
            content()
        );
        assert_eq!(
            save_unassigned(&mut db, None, &content()).unwrap_err(),
            "DRAFT_REVISION_CONFLICT"
        );
        let second = save_unassigned(&mut db, Some(1), &content()).unwrap();
        assert_eq!(second.scratch_id, first.scratch_id);
        assert_eq!(second.revision, 2);
        assert_eq!(
            save_unassigned(&mut db, Some(1), &content()).unwrap_err(),
            "DRAFT_REVISION_CONFLICT"
        );
        assert_eq!(open_active_unassigned(&db).unwrap().unwrap().revision, 2);
        assert_eq!(
            db.query_row("SELECT count(*) FROM project", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project_version", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM project_data_snapshot", [], |row| row
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }

    #[test]
    fn working_draft_two_connections_cannot_overwrite_a_stale_revision() {
        let path =
            std::env::temp_dir().join(format!("yhc-task1b-{}.sqlite3", uuid::Uuid::new_v4()));
        let mut first_window = open_database(&path).unwrap();
        let mut second_window = open_database(&path).unwrap();
        let first = save_unassigned(&mut first_window, None, &content()).unwrap();
        assert_eq!(
            open_active_unassigned(&second_window)
                .unwrap()
                .unwrap()
                .revision,
            1
        );
        let latest = save_unassigned(&mut first_window, Some(1), &content()).unwrap();
        assert_eq!(latest.scratch_id, first.scratch_id);
        assert_eq!(latest.revision, 2);
        assert_eq!(
            save_unassigned(&mut second_window, Some(1), &content()).unwrap_err(),
            "DRAFT_REVISION_CONFLICT"
        );
        assert_eq!(
            open_active_unassigned(&second_window)
                .unwrap()
                .unwrap()
                .revision,
            2
        );
        drop(first_window);
        drop(second_window);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn working_draft_failed_write_rolls_back_and_can_retry() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let first = save_unassigned(&mut db, None, &content()).unwrap();
        db.execute_batch(
            "CREATE TRIGGER fail_draft_update BEFORE UPDATE ON local_unassigned_draft \
             BEGIN SELECT RAISE(ABORT, 'TEST_INJECTED_WRITE_FAILURE'); END;",
        )
        .unwrap();
        let changed = DraftContentV1 {
            project_name: "故障后应保留".to_owned(),
            ..content()
        };
        assert!(save_unassigned(&mut db, Some(1), &changed).is_err());
        assert_eq!(open_active_unassigned(&db).unwrap().unwrap(), first);
        db.execute_batch("DROP TRIGGER fail_draft_update;").unwrap();
        let retried = save_unassigned(&mut db, Some(1), &changed).unwrap();
        assert_eq!(retried.revision, 2);
        assert_eq!(retried.content.project_name, "故障后应保留");
    }

    #[test]
    fn working_draft_is_found_after_sqlite_connection_reopen() {
        let path =
            std::env::temp_dir().join(format!("yhc-task1b-{}.sqlite3", uuid::Uuid::new_v4()));
        {
            let mut db = open_database(&path).unwrap();
            save_unassigned(&mut db, None, &content()).unwrap();
        }
        {
            let db = open_database(&path).unwrap();
            let saved = open_active_unassigned(&db).unwrap().unwrap();
            assert_eq!(saved.content.objective_text, "惠州园区\n负荷与储能");
            assert_eq!(saved.content.project_name, "惠州园区");
            assert_eq!(saved.revision, 1);
        }
        std::fs::remove_file(path).unwrap();
    }

    fn selected_v2() -> DraftContent {
        serde_json::from_value(serde_json::json!({
            "schemaVersion": 2,
            "objectiveText": "园区储能",
            "projectName": "惠州园区",
            "geoSelection": null,
            "touSelection": null,
            "tariffSelection": {
                "source": "PLATFORM", "packageId": "a".repeat(64),
                "objectId": "tariff-object", "releaseId": "tariff-release",
                "schemaVersion": "3.0.0", "categoryCode": "PROXY_TARIFF", "scopeType": "GLOBAL",
                "validFrom": "2025-12-31T16:00:00Z", "validTo": null,
                "sourceRefs": [{"locator": "official!A2"}], "contentHash": "b".repeat(64),
                "data": {"rates": [{"energyPrice": "0"}, {"energyPrice": "0.100000"}],
                    "capacityPriceCnyPerKvaMonth": null, "pendingAgencyPriceText": ""}
            }
        }))
        .unwrap()
    }

    #[test]
    fn working_draft_v2_project_and_scratch_reopen_exact_values_without_frozen_objects() {
        let path =
            std::env::temp_dir().join(format!("yhc-working-v2-{}.sqlite3", uuid::Uuid::new_v4()));
        let content = selected_v2();
        let project;
        let scratch;
        {
            let mut db = open_database(&path).unwrap();
            project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
            assert_eq!(save_unassigned_content(&mut db, None, &content).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
            let value = serde_json::to_value(&content).unwrap();
            let historical = seed_historical_scratch(&db, &value);
            scratch = save_unassigned_content(&mut db, Some(historical.revision), &content).unwrap();
            seed_historical_project(&db, &project.project_id, &value);
            let first = save_working_draft(&mut db, &project.project_id, Some(1), &content).unwrap();
            assert_eq!(first.revision, 2);
            assert_eq!(first.content, content);
            assert_eq!(
                db.query_row("SELECT COUNT(*) FROM project_version", [], |row| row
                    .get::<_, i64>(0))
                    .unwrap(),
                0
            );
            assert_eq!(
                db.query_row("SELECT COUNT(*) FROM project_data_snapshot", [], |row| row
                    .get::<_, i64>(
                    0
                ))
                .unwrap(),
                0
            );
        }
        {
            let db = open_database(&path).unwrap();
            assert_eq!(
                open_active_unassigned_content(&db)
                    .unwrap()
                    .unwrap()
                    .scratch_id,
                scratch.scratch_id
            );
            assert_eq!(
                open_active_unassigned_content(&db)
                    .unwrap()
                    .unwrap()
                    .content,
                content
            );
            let reopened = open_working_draft(&db, &project.project_id)
                .unwrap()
                .unwrap();
            assert_eq!(reopened.content, content);
            let value = serde_json::to_value(&reopened.content).unwrap();
            assert_eq!(
                value["tariffSelection"]["data"]["rates"][0]["energyPrice"],
                "0"
            );
            assert_eq!(
                value["tariffSelection"]["data"]["rates"][1]["energyPrice"],
                "0.100000"
            );
            assert!(value["tariffSelection"]["data"]["capacityPriceCnyPerKvaMonth"].is_null());
            assert_eq!(
                value["tariffSelection"]["data"]["pendingAgencyPriceText"],
                ""
            );
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn working_draft_new_platform_selection_requires_context_and_then_saves_exactly() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let mut value = serde_json::to_value(selected_v2()).unwrap();
        value["tariffSelection"]["data"]["priceAreaObjectId"] = serde_json::json!("area-1");
        let unproven: DraftContent = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(save_unassigned_content(&mut db, None, &unproven).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
        assert!(open_active_unassigned_content(&db).unwrap().is_none());
        value["tariffSelection"]["selectionContext"] = serde_json::json!({"countryCode":"CN","month":"2026-01",
            "targetPriceAreaObjectId":"area-1","sourcePriceAreaObjectId":"area-1"});
        let proven: DraftContent = serde_json::from_value(value.clone()).unwrap();
        let saved = save_unassigned_content(&mut db, None, &proven).unwrap();
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        let project_saved = save_working_draft(&mut db, &project.project_id, None, &proven).unwrap();
        assert_eq!(serde_json::to_value(&saved.content).unwrap(), value);
        assert_eq!(serde_json::to_value(&project_saved.content).unwrap(), value);
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(), saved);
    }

    #[test]
    fn working_draft_stored_legacy_platform_rename_keeps_exact_values_but_region_change_rejects() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let value = serde_json::to_value(selected_v2()).unwrap();
        let scratch = seed_historical_scratch(&db, &value);
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        seed_historical_project(&db, &project.project_id, &value);
        let mut renamed = value.clone();
        renamed["projectName"] = serde_json::json!("只改历史项目名称");
        let content: DraftContent = serde_json::from_value(renamed.clone()).unwrap();
        let saved = save_unassigned_content(&mut db, Some(scratch.revision), &content).unwrap();
        let project_saved = save_working_draft(&mut db, &project.project_id, Some(1), &content).unwrap();
        assert_eq!(serde_json::to_value(&saved.content).unwrap()["tariffSelection"], value["tariffSelection"]);
        assert_eq!(open_working_draft(&db, &project.project_id).unwrap().unwrap(), project_saved);
        assert!(crate::catalog_access::verify_new_selections(&db, &renamed, Some(&value), &crate::catalog_access::CatalogAccess::default()).is_ok());
        let mut geo = value["tariffSelection"].clone();
        geo["categoryCode"] = serde_json::json!("REGION_PRICE_AREA_BINDING");
        geo["schemaVersion"] = serde_json::json!("2.0.0");
        geo["data"] = serde_json::json!({"priceAreaObjectId":"new-area"});
        renamed["geoSelection"] = geo;
        let mixed: DraftContent = serde_json::from_value(renamed).unwrap();
        assert_eq!(save_unassigned_content(&mut db, Some(saved.revision), &mixed).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
        assert_eq!(save_working_draft(&mut db, &project.project_id, Some(project_saved.revision), &mixed).unwrap_err(), "DRAFT_SELECTION_CONTEXT_MISMATCH");
        assert_eq!(open_active_unassigned_content(&db).unwrap().unwrap(), saved);
        assert_eq!(open_working_draft(&db, &project.project_id).unwrap().unwrap(), project_saved);
    }

    #[test]
    fn working_draft_attach_is_explicit_atomic_and_does_not_overwrite_project_or_scratch() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let scratch = seed_historical_scratch(&db, &serde_json::to_value(selected_v2()).unwrap());
        let empty = create_local_project(&mut db, "REGIONAL").unwrap();
        assert_eq!(list_local_projects(&db).unwrap(), vec![empty.clone()]);
        assert!(open_working_draft(&db, &empty.project_id)
            .unwrap()
            .is_none());
        assert_eq!(
            attach_unassigned_draft(&mut db, &scratch.scratch_id, &empty.project_id, 0)
                .unwrap_err(),
            "DRAFT_REVISION_CONFLICT"
        );
        assert!(open_working_draft(&db, &empty.project_id)
            .unwrap()
            .is_none());
        let attached = attach_unassigned_draft(
            &mut db,
            &scratch.scratch_id,
            &empty.project_id,
            scratch.revision,
        )
        .unwrap();
        assert_eq!(attached.project_revision, 1);
        assert_eq!(
            open_working_draft(&db, &empty.project_id)
                .unwrap()
                .unwrap()
                .content,
            scratch.content
        );
        assert_eq!(
            open_active_unassigned_content(&db).unwrap().unwrap(),
            scratch
        );
        assert_eq!(
            attach_unassigned_draft(
                &mut db,
                &scratch.scratch_id,
                &empty.project_id,
                scratch.revision
            )
            .unwrap_err(),
            "PROJECT_DRAFT_ALREADY_EXISTS"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM project_version", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}

#[cfg(test)]
mod stage3_transition_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn geo_location_context_roundtrips_without_changing_formal_binding_data() {
        let selected=json!({"source":"PLATFORM","packageId":"a".repeat(64),"objectId":"binding","releaseId":"binding-release",
            "schemaVersion":"2.0.0","categoryCode":"REGION_PRICE_AREA_BINDING","scopeType":"GLOBAL",
            "validFrom":"2026-01-01T00:00:00Z","validTo":null,"sourceRefs":[],"contentHash":"b".repeat(64),
            "data":{"regionObjectId":"province","priceAreaObjectId":"area"},
            "selectionContext":{"countryCode":"CN","month":"2026-01","sourcePriceAreaObjectId":"area",
                "targetPriceAreaObjectId":"area","selectedRegionObjectId":"county"}});
        let decoded:SelectedCatalogValue=serde_json::from_value(selected.clone()).unwrap();
        assert_eq!(serde_json::to_value(decoded).unwrap(),selected);
        let next=json!({"countryCode":"CN","geoSelection":selected});
        assert!(validate_transition(&next,None).is_ok());
        let mut invalid=next.clone();invalid["geoSelection"]["selectionContext"]["selectedRegionObjectId"]=json!("");
        assert!(validate_transition(&invalid,None).is_err());
    }

    #[test]
    fn working_draft_legacy_rename_does_not_need_current_catalog() {
        let selected = json!({"source":"PLATFORM","packageId":"a".repeat(64),"objectId":"obj","releaseId":"rel",
            "schemaVersion":"3.0.0","categoryCode":"TOU_PLAN","scopeType":"GLOBAL","validFrom":"2026-01-01T00:00:00Z",
            "validTo":null,"sourceRefs":[],"contentHash":"b".repeat(64),"data":{"priceAreaObjectId":"A"}});
        let mut geo=selected.clone(); geo["categoryCode"]=json!("REGION_PRICE_AREA_BINDING");
        let old=json!({"schemaVersion":2,"objectiveText":"","projectName":"old","geoSelection":geo,
            "touSelection":selected,"tariffSelection":null});
        let mut next=old.clone(); next["projectName"]=json!("renamed");
        assert!(validate_transition(&next,Some(&old)).is_ok());
        next["geoSelection"]["data"]["priceAreaObjectId"]=json!("B");
        assert!(validate_transition(&next,Some(&old)).is_err());
        assert!(validate_transition(&old,None).is_err());
    }
}

#[cfg(test)]
mod initialized_connection_tests {
 use super::*;
 #[test]
 fn load_migration_has_an_explicit_marker_without_initializing_old_projects(){
  let mut db=Connection::open_in_memory().unwrap();
  apply_migrations(&mut db).unwrap();
  let project=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let has_marker:bool=db.prepare("PRAGMA table_info(project)").unwrap()
   .query_map([],|r|r.get::<_,String>(1)).unwrap().map(Result::unwrap)
   .any(|column|column=="load_initialization_operation_id");
  assert!(has_marker,"load initialization requires a persistent marker independent of its state row");
  let marker:Option<String>=db.query_row("SELECT load_initialization_operation_id FROM project WHERE project_id=?1",[&project.project_id],|r|r.get(0)).unwrap();
  assert_eq!(marker,None);
  assert_eq!(db.query_row("SELECT count(*) FROM project_load_initialization",[],|r|r.get::<_,i64>(0)).unwrap(),0);
 }
 #[test]
 fn initialized_connections_retain_settings_and_never_create_an_uninitialized_file(){
  let path=std::env::temp_dir().join(format!("yhc-read-{}.sqlite3",uuid::Uuid::new_v4()));
  assert!(open_initialized_database(&path).is_err());assert!(!path.exists());
  let initialized=open_database(&path).unwrap();
  let installed_versions:String=initialized.query_row("SELECT group_concat(version,'|') FROM (SELECT version FROM schema_migration ORDER BY version)",[],|r|r.get(0)).unwrap();
  drop(initialized);
  for _ in 0..2 {
   let db=open_initialized_database(&path).unwrap();
   assert_eq!(db.query_row("PRAGMA foreign_keys",[],|r|r.get::<_,i64>(0)).unwrap(),1);
   assert_eq!(db.query_row("PRAGMA busy_timeout",[],|r|r.get::<_,i64>(0)).unwrap(),5000);
   // Opening an initialized file must retain its exact installed markers,
   // not assume the repository will forever contain sixteen migrations.
   assert_eq!(db.query_row("SELECT group_concat(version,'|') FROM (SELECT version FROM schema_migration ORDER BY version)",[],|r|r.get::<_,String>(0)).unwrap(),installed_versions);
  }
  std::fs::remove_file(&path).unwrap();assert!(open_initialized_database(&path).is_err());assert!(!path.exists());
 }
}

#[cfg(test)]
mod meter_load_result_migration_tests {
    use super::*;
    #[test]
    fn month_migration_keeps_legacy_bytes_and_rolls_back_failed_marker() {
        let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();
        let old=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        let json="{\"legacy\":\"exact\"}";
        db.execute("INSERT INTO project_load_initialization(project_id,state_json,state_hash) VALUES(?1,?2,?3)",params![old.project_id,json,"1".repeat(64)]).unwrap();
        db.execute_batch("ALTER TABLE project_load_initialization DROP COLUMN monthly_multipliers_required;DELETE FROM schema_migration WHERE version='000016_project_load_monthly_multipliers';CREATE TRIGGER fail_month_marker BEFORE INSERT ON schema_migration WHEN NEW.version='000016_project_load_monthly_multipliers' BEGIN SELECT RAISE(ABORT,'TEST_MONTH_MIGRATION_FAILED'); END;").unwrap();
        assert!(apply_migrations(&mut db).unwrap_err().contains("TEST_MONTH_MIGRATION_FAILED"));
        assert!(db.is_autocommit());assert!(!migration_applied(&db,"000016_project_load_monthly_multipliers").unwrap());
        assert_eq!(db.query_row("SELECT count(*) FROM pragma_table_info('project_load_initialization') WHERE name='monthly_multipliers_required'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        db.execute_batch("DROP TRIGGER fail_month_marker").unwrap();apply_migrations(&mut db).unwrap();apply_migrations(&mut db).unwrap();
        let saved:(String,String,i64)=db.query_row("SELECT state_json,state_hash,monthly_multipliers_required FROM project_load_initialization WHERE project_id=?1",[old.project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(saved,(json.into(),"1".repeat(64),0));
    }

    #[test]
    fn meter_load_result_migration_is_registered_without_legacy_backfill() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000015_project_meter_load_result").unwrap());
        assert_eq!(db.query_row("SELECT count(*) FROM project_meter_load_result", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        assert!(crate::load_project::read_initialization(&db, &project.project_id).unwrap().is_none());
    }

    #[test]
    fn meter_load_result_migration_failure_rolls_back_table_and_marker() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_migrations(&mut db).unwrap();
        let project = create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
        db.execute_batch("DROP TABLE project_meter_load_result;
            DELETE FROM schema_migration WHERE version='000015_project_meter_load_result';
            CREATE TRIGGER fail_result_marker BEFORE INSERT ON schema_migration
            WHEN NEW.version='000015_project_meter_load_result'
            BEGIN SELECT RAISE(ABORT,'test marker failure'); END;").unwrap();
        assert!(apply_migrations(&mut db).is_err());
        assert!(db.is_autocommit());
        assert!(!migration_applied(&db, "000015_project_meter_load_result").unwrap());
        assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE name='project_meter_load_result'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        assert!(list_local_projects(&db).unwrap().iter().any(|p| p.project_id == project.project_id));
        db.execute_batch("DROP TRIGGER fail_result_marker").unwrap();
        apply_migrations(&mut db).unwrap();
        assert!(migration_applied(&db, "000015_project_meter_load_result").unwrap());
    }
}

#[cfg(test)]
mod input_writer_tests {
 use super::*;
 #[test]
 fn shared_repository_rolls_back_callback_failure_and_keeps_cas(){
  let mut db=Connection::open_in_memory().unwrap();apply_migrations(&mut db).unwrap();let project=create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
  let content=creation_country_draft("CN");let result:Result<(ProjectWorkingDraft,()),String>=save_working_draft_transaction(&mut db,&project.project_id,None,&content,|_,_|Err("TEST_REJECT".into()));assert_eq!(result.unwrap_err(),"TEST_REJECT");assert!(open_working_draft(&db,&project.project_id).unwrap().is_none());
  let saved=save_working_draft(&mut db,&project.project_id,None,&content).unwrap();assert_eq!(saved.revision,1);assert_eq!(save_working_draft(&mut db,&project.project_id,None,&content).unwrap_err(),"DRAFT_REVISION_CONFLICT");assert_eq!(open_working_draft(&db,&project.project_id).unwrap().unwrap().content,content);
 }
}
