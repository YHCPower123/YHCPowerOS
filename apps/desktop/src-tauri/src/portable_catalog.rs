use rusqlite::{Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::Path;

const ORIGIN: &str = "https://yhcpower.com";
const PRODUCT_DATA_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    origin: String,
    knowledge_sha256: String,
    products_sha256: String,
    tariff_manifest_sha256: String,
    #[serde(default)]
    additions_sha256: Option<String>,
}

/// The base data in the package of one website (`desktop_data.py`), read from its `site-data/catalog`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SiteManifest {
    origin: String,
    knowledge_sha256: String,
    products_sha256: String,
    additions_sha256: String,
    countries: Vec<SiteCountry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SiteCountry {
    country_code: String,
    tariff_manifest_sha256: String,
    weather_manifest_sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Additions {
    environment: String,
    pub tariffs: std::collections::BTreeMap<String, TariffAdditions>,
    pub plugins: std::collections::BTreeMap<String, PluginAdditions>,
    pub proposal_templates: std::collections::BTreeMap<String, Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TariffAdditions {
    pub formal_revision: u64,
    pub spot: Vec<Value>,
    pub rules: Value,
    pub mechanisms: std::collections::BTreeMap<String, Value>,
    #[serde(default)]
    market_references: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PluginAdditions {
    pub(crate) financial: Value,
    optimization: Value,
    recognition: std::collections::BTreeMap<String, Value>,
    presets: Vec<PresetAddition>,
    suites: std::collections::BTreeMap<String, Value>,
    pub load: std::collections::BTreeMap<String, Value>,
    #[serde(default)]
    pub load_calendars: std::collections::BTreeMap<u16, Value>,
    scene_methods: ChangeSnapshot,
    wind_parameters: Option<ChangeSnapshot>,
    #[serde(default)]
    preview_defaults: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PresetAddition {
    snapshot: Value,
    dependencies: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangeSnapshot {
    head: Value,
    rows: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Products {
    product_revision: i64,
    scene_revision: i64,
    items: Vec<Value>,
    scenes: Vec<Value>,
    references: Vec<Value>,
    configurations: Vec<Value>,
}

fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|_| "PORTABLE_CATALOG_ASSET_MISSING")?;
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "PORTABLE_CATALOG_ASSET_UNREADABLE")?;
    if bytes.len() as u64 > limit {
        return Err("PORTABLE_CATALOG_ASSET_TOO_LARGE".into());
    }
    Ok(bytes)
}

fn read_verified(path: &Path, expected: &str, limit: u64) -> Result<Vec<u8>, String> {
    let bytes = read_bounded(path, limit)?;
    if format!("{:x}", Sha256::digest(&bytes)) != expected {
        return Err("PORTABLE_CATALOG_ASSET_HASH_MISMATCH".into());
    }
    Ok(bytes)
}

pub(crate) fn load_additions(root: &Path) -> Result<Option<Additions>, String> {
    let Some(expected) = option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256") else {
        return Ok(None);
    };
    let bytes = read_verified(&root.join("manifest.json"), expected, 4096)?;
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_CATALOG_MANIFEST_INVALID")?;
    let Some(digest) = manifest.additions_sha256 else {
        return Ok(None);
    };
    read_additions(root, &digest).map(Some)
}

fn read_additions(root: &Path, digest: &str) -> Result<Additions, String> {
    let bytes = read_verified(&root.join("additions.json"), digest, 32 * 1024 * 1024)?;
    let additions: Additions = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_CATALOG_ADDITIONS_INVALID")?;
    let profile = crate::loopback_access::Profile::compiled()?;
    if additions.environment != profile.environment {
        return Err("PORTABLE_ADDITIONS_ENVIRONMENT_INVALID".into());
    }
    Ok(additions)
}

/// Fills what is still empty and brings older prices up to the ones in the package. Everything newer stays.
pub(crate) fn install_site(root: &Path, database_path: &Path, db: &mut Connection, origin: &str) -> Result<Additions, String> {
    let bytes = read_bounded(&root.join("manifest.json"), 16 * 1024)?;
    let manifest: SiteManifest = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_CATALOG_MANIFEST_INVALID")?;
    if manifest.origin != origin {
        return Err("PORTABLE_CATALOG_ORIGIN_MISMATCH".into());
    }
    // The last one is the catalogue that is open at the start.
    for country in manifest.countries.iter().rev() {
        if !matches!(country.country_code.as_str(), "CN" | "VN") {
            return Err("PORTABLE_CATALOG_MANIFEST_INVALID".into());
        }
        let tariff = root.join("tariff").join(&country.country_code);
        let bytes = read_verified(&tariff.join("manifest.json"), &country.tariff_manifest_sha256, 128 * 1024)?;
        crate::catalog_package::install_bundled_scope(db, &bytes, |name| read_bounded(&tariff.join(name), 256 * 1024 * 1024))?;
    }
    install_products(&root.join("products.json"), &manifest.products_sha256, db)?;
    install_knowledge(&root.join("knowledge-public.json"), &manifest.knowledge_sha256, database_path)?;
    for country in &manifest.countries {
        crate::weather_resource::install_site(db, &root.join("weather"), &country.country_code, &country.weather_manifest_sha256)?;
    }
    let additions = read_additions(root, &manifest.additions_sha256)?;
    additions.install(db)?;
    Ok(additions)
}

impl Additions {
    pub(crate) fn install(&self, db: &mut Connection) -> Result<(), String> {
        for (country, tariffs) in &self.tariffs {
            let scope = crate::catalog_access::ContentScope {
                country_code: country.clone(), scope_type: "GLOBAL".into(), owner_oem_id: None,
                feature_codes: vec!["REALTIME_TARIFF".into()],
            };
            crate::spot_price::seed_portable(db, &scope, &tariffs.spot)?;
        }
        for (country, plugin) in &self.plugins {
            for value in &plugin.preview_defaults {
                let model = value["modelCode"].as_str().ok_or("PORTABLE_PRESET_INVALID")?;
                if crate::simulation_preview_defaults::read(db, model)?.is_null() {
                    crate::simulation_preview_defaults::install(db, value)?;
                }
            }
            if plugin.financial["status"] == "PUBLISHED" && crate::financial_capability::read(db, country)?.is_none() {
                crate::financial_capability::install(db, country, None, &plugin.financial)?;
            }
            if plugin.optimization["status"] == "PUBLISHED" && crate::optimization_plugin::read(db, country)?.is_none() {
                crate::optimization_plugin::install(db, country, None, &plugin.optimization)?;
            }
            for (project, record) in &plugin.recognition {
                if record["status"] == "PUBLISHED" && crate::data_recognition::read(db, country, project)?.is_none() {
                    crate::data_recognition::install(db, country, project, None, record)?;
                }
            }
            for preset in &plugin.presets {
                let category = preset.snapshot["category"].as_str().ok_or("PORTABLE_PRESET_INVALID")?;
                let project = preset.snapshot["projectType"].as_str().ok_or("PORTABLE_PRESET_INVALID")?;
                if crate::simulation_presets::head(db, country, category, project)?.is_none() {
                    crate::simulation_presets::install_current(db, country, category, project, None, &preset.snapshot, &preset.dependencies)?;
                }
            }
            for (project, suite) in &plugin.suites {
                if suite["status"] == "PUBLISHED" {
                    let prior = crate::coupled_parameter_suite::head(db, country, project)?;
                    if prior.as_ref().is_none_or(|head| head["coupledSuiteStatus"].is_null()) {
                        crate::coupled_parameter_suite::install(db, country, project, prior.as_ref(), suite)?;
                    }
                }
            }
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|error| error.to_string())?;
            if crate::scene_methods::state(&tx, country)?.is_none() {
                let snapshot = &plugin.scene_methods;
                let head = serde_json::json!({"countryCode":country, "support":"SUPPORTED",
                    "methodRevision":snapshot.head["methodRevision"]});
                crate::scene_methods::apply(&tx, &crate::scene_methods::StagedUpdate {
                    country: country.clone(), previous: None, head, rows: snapshot.rows.clone(),
                })?;
            }
            if let Some(snapshot) = &plugin.wind_parameters {
                if crate::wind_parameters::head(&tx, country)?.is_none() {
                    crate::wind_parameters::apply(&tx, &crate::wind_parameters::StagedUpdate {
                        country: country.clone(), previous: None, head: snapshot.head.clone(), rows: snapshot.rows.clone(),
                    })?;
                }
            }
            tx.commit().map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    pub(crate) fn seed_reference(&self, db: &Connection, context: &crate::catalog_update::UpdateContext,
        query: &crate::catalog_query_cache::Query) -> Result<(), String> {
        let country = &context.scope.country_code;
        let Some(tariffs) = self.tariffs.get(country) else { return Ok(()); };
        let scoped_market;
        let (category, body) = match query.catalog_type.as_str() {
            "proxy-tariff-rules" => ("PROXY_TARIFF_RULE", &tariffs.rules),
            "mechanism-prices" => {
                let Some(body) = query.dimensions["regionObjectId"].as_str().and_then(|region| tariffs.mechanisms.get(region))
                    else { return Ok(()); };
                ("MECHANISM_PRICE", body)
            }
            "esg-market-references" => {
                let Some(mut body) = tariffs.market_references.clone() else { return Ok(()); };
                crate::esg_market_references::validate(&body, country, None)?;
                if let Some(region) = query.dimensions.get("regionObjectId").and_then(Value::as_str) {
                    body["records"].as_array_mut().ok_or("PORTABLE_MARKET_REFERENCE_INVALID")?.retain(|row| {
                        let scope = &row["data"]["regionObjectId"];
                        scope.is_null() || scope.as_str() == Some(region)
                    });
                }
                scoped_market = body;
                ("ESG_MARKET_REFERENCE", &scoped_market)
            }
            _ => return Ok(()),
        };
        let observed = crate::catalog_update::independent_heads(db, context, false)?;
        if observed[category]["formalRevision"].as_u64().is_some_and(|revision| revision > tariffs.formal_revision) {
            return Ok(());
        }
        let head = serde_json::json!({"contractVersion":"1.0.0", "countryCode":country, "scopeType":"GLOBAL",
            "ownerOemId":null, "formalRevision":tariffs.formal_revision});
        crate::catalog_query_cache::write_reference(db, context, query, &head, body, &head)
    }
}

pub(crate) fn install(root: &Path, database_path: &Path, db: &mut Connection) -> Result<(), String> {
    let Some(expected) = option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256") else {
        return Ok(());
    };
    let bytes = read_verified(&root.join("manifest.json"), expected, 4096)?;
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_CATALOG_MANIFEST_INVALID")?;
    if manifest.origin != ORIGIN {
        return Err("PORTABLE_CATALOG_ORIGIN_MISMATCH".into());
    }

    let tariff = root.join("tariff");
    let manifest_bytes = read_verified(&tariff.join("manifest.json"), &manifest.tariff_manifest_sha256, 128 * 1024)?;
    crate::catalog_package::install_bundled_manifest(db, &manifest_bytes, |name| {
        read_bounded(&tariff.join(name), 256 * 1024 * 1024)
    })?;

    install_products(&root.join("products.json"), &manifest.products_sha256, db)?;
    install_knowledge(&root.join("knowledge-public.json"), &manifest.knowledge_sha256, database_path)?;
    crate::weather_resource::install_portable(db, &root.join("weather"))?;
    Ok(())
}

fn install_products(path: &Path, digest: &str, db: &mut Connection) -> Result<(), String> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|error| error.to_string())?;
    if !crate::product_catalog::installed(&tx)? {
        let bytes = read_verified(path, digest, PRODUCT_DATA_LIMIT)?;
        let products: Products = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_PRODUCTS_INVALID")?;
        let previous = crate::scene_library::metadata_state(&tx)?;
        crate::product_catalog::apply_platform_in_transaction(
            &tx, 0, products.product_revision, &products.items, products.scene_revision, &products.scenes,
        )?;
        crate::scene_library::apply_metadata_in_transaction(
            &tx, &previous, products.scene_revision, &products.references, &products.configurations,
        )?;
    }
    tx.commit().map_err(|error| error.to_string())
}

fn install_knowledge(path: &Path, digest: &str, database_path: &Path) -> Result<(), String> {
    let profile = crate::loopback_access::Profile::compiled()?;
    let origin = format!("{}#public-knowledge", profile.origin);
    if crate::platform_knowledge::read(database_path, &origin)?.is_none() {
        let bytes = read_verified(path, digest, crate::platform_knowledge::LIMIT as u64)?;
        let snapshot: Value = serde_json::from_slice(&bytes).map_err(|_| "PORTABLE_KNOWLEDGE_INVALID")?;
        if snapshot["audience"] != "GUEST" {
            return Err("PORTABLE_KNOWLEDGE_INVALID".into());
        }
        crate::platform_knowledge::save(database_path, &origin, &snapshot)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[ignore = "requires site.json and the data of a website beside the test program, as in an installed copy"]
    fn the_data_of_a_website_fills_a_new_copy_and_is_not_read_twice() {
        let site = crate::site::current().unwrap();
        let root = crate::site::data("catalog").unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-local.sqlite3");
        let mut db = crate::working_draft::open_database(&path).unwrap();
        let additions = install_site(&root, &path, &mut db, site.origin).unwrap();
        let manifest: Value = serde_json::from_slice(&std::fs::read(root.join("manifest.json")).unwrap()).unwrap();
        for country in manifest["countries"].as_array().unwrap() {
            let code = country["countryCode"].as_str().unwrap();
            let prices: Value = serde_json::from_slice(&std::fs::read(root.join("tariff").join(code).join("manifest.json")).unwrap()).unwrap();
            let scope = serde_json::from_value(prices["contentScope"].clone()).unwrap();
            assert_eq!(crate::catalog_package::scoped_installed_manifest(&db, &scope).unwrap().unwrap()["packageId"], prices["packageId"]);
            assert!(additions.plugins.contains_key(code));
            let climate: Value = serde_json::from_slice(&std::fs::read(root.join("weather").join(format!("{code}.json"))).unwrap()).unwrap();
            for row in climate["baseResources"].as_array().unwrap() {
                let (region, year, version) = (row["regionObjectId"].as_str().unwrap(), row["year"].as_i64().unwrap() as i32, row["resourceVersion"].as_str().unwrap());
                let (envelope, bytes) = crate::weather_resource::portable_source(&root.join("weather/annual"), code, region, year, version).unwrap().unwrap();
                crate::weather_resource::validate_annual(&bytes, &envelope).unwrap();
                assert!(crate::weather_resource::cached_metadata(&db, code, region, year, version).unwrap().is_some());
            }
        }
        assert!(crate::product_catalog::installed(&db).unwrap());
        // At the next start nothing is written again, and the data of another website is refused.
        let before = db.total_changes();
        install_site(&root, &path, &mut db, site.origin).unwrap();
        assert_eq!(db.total_changes(), before);
        assert_eq!(install_site(&root, &path, &mut db, "https://other.example.com").err().unwrap(), "PORTABLE_CATALOG_ORIGIN_MISMATCH");
    }

    #[test]
    #[ignore = "requires the exact first-release seed and its compile-time digest"]
    fn complete_portable_package_upgrades_an_existing_catalog_and_preserves_newer_catalog() {
        use crate::catalog_package::{active_identity, install_bundled_if_needed, verify_and_install_package};

        let root = std::path::PathBuf::from(std::env::var_os("YHC_PORTABLE_CATALOG_TEST_ROOT").unwrap());
        let manifest: Value = serde_json::from_slice(&std::fs::read(root.join("tariff/manifest.json")).unwrap()).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-local.sqlite3");
        let mut db = crate::working_draft::open_database(&path).unwrap();
        let previous_root = std::path::PathBuf::from(std::env::var_os("YHC_PORTABLE_PREVIOUS_CATALOG").unwrap());
        let previous_manifest = std::fs::read(previous_root.join("manifest.json")).unwrap();
        let previous_chunks: Vec<_> = ["geo-grid.json", "tou-plans.json", "proxy-tariffs.json", "retail-tou-tariffs.json"].iter()
            .map(|name| (name.to_string(), std::fs::read(previous_root.join(name)).unwrap()))
            .collect();
        let previous = install_bundled_if_needed(&mut db, &previous_root).unwrap();
        assert_eq!(previous.content_scope.as_ref(), manifest.get("contentScope"));
        let bundled_revision = manifest["formalRevision"].as_i64().unwrap();
        assert!(previous.formal_revision < bundled_revision);

        install(&root, &path, &mut db).unwrap();
        assert_eq!(active_identity(&db).unwrap().unwrap().formal_revision, bundled_revision);
        assert_eq!(verify_and_install_package(&mut db, &previous_manifest, &previous_chunks).unwrap_err(), "CATALOG_DOWNGRADE_REFUSED");
        drop(db);

        let mut reopened = crate::working_draft::open_database(&path).unwrap();
        let from_old_bundle = install_bundled_if_needed(&mut reopened, &previous_root).unwrap();
        assert_eq!(from_old_bundle.formal_revision, bundled_revision);
        install(&root, &path, &mut reopened).unwrap();
        assert_eq!(active_identity(&reopened).unwrap().unwrap().package_id, manifest["packageId"].as_str().unwrap());
    }

    #[test]
    fn seeds_market_references_with_or_without_a_region_and_preserves_the_valid_revision() {
        let province = "00000000-0000-4000-8000-000000000001";
        let other_province = "00000000-0000-4000-8000-000000000002";
        let records = [province, other_province].map(|id| json!({
            "release": {"releaseId":id,"objectId":id,"categoryCode":"ESG_MARKET_REFERENCE",
                "schemaVersion":"1.0.0","scopeType":"GLOBAL","ownerOemId":null,"status":"PUBLISHED",
                "version":1,"sourceRefs":[{"sourceId":id,"sourceTypeCode":"TEST_SOURCE","locator":"synthetic://market"}]},
            "data":{"countryCode":"CN","regionObjectId":id,"displayName":"Test market reference",
                "referenceKind":"EXPORT_POWER","referenceMonth":"2026-09","modelCode":"PV","marketName":"Test",
                "price":"0.1","unit":"CNY/kWh","taxIncluded":null,"priceBasis":"OFFICIAL_PUBLISHED_AVERAGE"}
        }));
        let mut bundle: Additions = serde_json::from_value(json!({
            "environment":"staging","plugins":{},"proposal_templates":{},
            "tariffs":{"CN":{"formalRevision":12,"spot":[],"rules":null,"mechanisms":{},
                "marketReferences":{"contractVersion":"1.0.0","formalRevision":12,"records":records}}}
        })).unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        let context = crate::catalog_update::UpdateContext {environment:"staging".into(),
            origin:"https://example.test".into(),subject_id:province.into(),scope:crate::catalog_access::ContentScope {
                country_code:"CN".into(),scope_type:"GLOBAL".into(),owner_oem_id:None,feature_codes:vec!["TOU_PERIOD".into()],
            }};
        let national = crate::catalog_query_cache::reference_query("esg-market-references", None).unwrap();
        bundle.seed_reference(&db, &context, &national).unwrap();
        let (_, national_mirror) = crate::catalog_query_cache::read_reference(&db, &context, &national).unwrap().unwrap();
        assert_eq!(national_mirror["records"], json!(records));

        let query = crate::catalog_query_cache::reference_query("esg-market-references",Some(province)).unwrap();
        bundle.seed_reference(&db,&context,&query).unwrap();
        let (_, mirror) = crate::catalog_query_cache::read_reference(&db,&context,&query).unwrap().unwrap();
        assert_eq!(mirror["records"],json!([records[0]]));

        bundle.tariffs.get_mut("CN").unwrap().market_references.as_mut().unwrap()["formalRevision"] = json!(13);
        assert!(bundle.seed_reference(&db,&context,&query).is_err());
        assert_eq!(crate::catalog_query_cache::read_reference(&db,&context,&query).unwrap().unwrap().1,mirror);
    }

    #[test]
    #[ignore = "requires the exact first-release seed and its compile-time digest"]
    fn portable_release_initializes_three_catalogs_and_reopens() {
        assert!(option_env!("YHC_PORTABLE_CATALOG_MANIFEST_SHA256").is_some());
        let root = std::path::PathBuf::from(std::env::var_os("YHC_PORTABLE_CATALOG_TEST_ROOT").unwrap());
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-local.sqlite3");
        let mut db = crate::working_draft::open_database(&path).unwrap();
        let additions = load_additions(&root).unwrap();
        for _ in 0..2 {
            install(&root, &path, &mut db).unwrap();
            if let Some(additions) = &additions {
                additions.install(&mut db).unwrap();
            }
            assert!(crate::catalog_package::active_identity(&db).unwrap().is_some());
            let products = crate::product_catalog::list(&db, "PLATFORM", "LOCAL", Some("WIND"), "", 50, 0).unwrap();
            assert_eq!(products["total"], 8);
            assert_eq!(crate::product_catalog::scenes(&db).unwrap().len(), 54);
            let profile = crate::loopback_access::Profile::compiled().unwrap();
            let guest = crate::platform_knowledge::read(&path, &format!("{}#public-knowledge", profile.origin))
                .unwrap().unwrap();
            let cards = guest["cards"].as_array().unwrap();
            assert_eq!(cards.len(), 50);
            assert_eq!(cards.iter().filter(|card| card["canRead"] == true).count(), 33);
            assert!(cards.iter().filter(|card| card["canRead"] == false)
                .all(|card| card["layers"].as_array().is_some_and(Vec::is_empty)));
        }

        if let Some(additions) = &additions {
            let cn = &additions.tariffs["CN"];
            assert_eq!(cn.spot.len(), 434);
            assert_eq!(cn.rules["records"].as_array().unwrap().len(), 33);
            assert_eq!(cn.mechanisms.values().map(|body| body["records"].as_array().unwrap().len()).sum::<usize>(), 250);
            let row = &cn.spot[0];
            let scope = crate::catalog_access::ContentScope {
                country_code: "CN".into(), scope_type: "GLOBAL".into(), owner_oem_id: None,
                feature_codes: vec!["REALTIME_TARIFF".into()],
            };
            let month = crate::spot_price::read_cached_month(&db, &scope, row["data"]["nodeId"].as_str().unwrap(),
                row["data"]["billingPeriod"].as_str().unwrap(), row["release"]["releaseId"].as_str()).unwrap().unwrap();
            assert_eq!(month["data"]["curve"], row["data"]["curve"]);
            let profile = crate::loopback_access::Profile::compiled().unwrap();
            let context = crate::catalog_update::UpdateContext { environment: profile.environment.into(),
                origin: profile.origin.into(), scope: profile.scope("CN"), subject_id:"00000000-0000-4000-8000-000000000001".into() };
            for (kind, region) in [("proxy-tariff-rules", None), ("mechanism-prices",
                cn.mechanisms.iter().find(|(_, body)| !body["records"].as_array().unwrap().is_empty()).map(|(region, _)| region.as_str()))] {
                let query = crate::catalog_query_cache::reference_query(kind, region).unwrap();
                assert!(crate::catalog_query_cache::read_reference(&db, &context, &query).unwrap().is_none());
                additions.seed_reference(&db, &context, &query).unwrap();
                assert!(crate::catalog_query_cache::read_reference(&db, &context, &query).unwrap().is_some());
            }
            assert_eq!(crate::financial_capability::read(&db, "CN").unwrap().unwrap()["status"], "PUBLISHED");
            assert_eq!(crate::optimization_plugin::read(&db, "CN").unwrap().unwrap()["status"], "PUBLISHED");
            assert_eq!(crate::data_recognition::read(&db, "CN", "COMMERCIAL_INDUSTRIAL").unwrap().unwrap()["status"], "PUBLISHED");
            assert_eq!(crate::simulation_presets::read_current(&db, "CN", "PV_FORMAL_DEFAULTS", "COMMERCIAL_INDUSTRIAL").unwrap()["status"], "PUBLISHED");
            assert_eq!(crate::coupled_parameter_suite::read(&db, "CN", "COMMERCIAL_INDUSTRIAL").unwrap()["status"], "PUBLISHED");
            assert_eq!(crate::scene_methods::state(&db, "CN").unwrap().unwrap()["methodRevision"], 1);
            if let Some(wind) = &additions.plugins["CN"].wind_parameters {
                assert_eq!(crate::wind_parameters::head(&db, "CN").unwrap().unwrap(), wind.head);
            }
            assert_eq!(additions.plugins["CN"].load["configurations"]["items"].as_array().unwrap().len(), 4);
            assert_eq!(additions.proposal_templates["CN"]["templateGroups"].as_array().unwrap().len(), 2);
            assert!(additions.proposal_templates["CN"]["companies"].as_array().unwrap().is_empty());
        }

        let manifest = crate::weather_resource::distribution(&db, "CN", 2024).unwrap().unwrap();
        let rows = manifest["resources"].as_array().unwrap();
        assert_eq!(rows.len(), 3635);
        for (level, count) in [("PROVINCE", 34), ("CITY", 392), ("COUNTY", 3209)] {
            assert_eq!(rows.iter().filter(|row| row["level"] == level).count(), count);
        }
        assert_eq!(db.query_row("SELECT count(*) FROM weather_resource_cache", [], |row| row.get::<_, i64>(0)).unwrap(), 3635);
        let city = rows.iter().find(|row| row["displayName"] == "广州市" && row["level"] == "CITY").unwrap();
        let region = city["regionObjectId"].as_str().unwrap();
        let version = city["resourceVersion"].as_str().unwrap();
        let county = rows.iter().find(|row| row["displayName"] == "天河区" && row["level"] == "COUNTY").unwrap();
        let city_metadata = crate::weather_resource::cached_metadata(&db, "CN", region, 2024, version).unwrap().unwrap();
        let county_metadata = crate::weather_resource::cached_metadata(
            &db, "CN", county["regionObjectId"].as_str().unwrap(), 2024,
            county["resourceVersion"].as_str().unwrap(),
        ).unwrap().unwrap();
        let mut rejected = county_metadata.clone();
        rejected["metadata"]["displayName"] = serde_json::json!("damaged local metadata");
        db.execute(
            "UPDATE weather_resource_cache SET metadata_json=?1 WHERE country_code='CN' AND region_object_id=?2 AND source_year=2024 AND resource_version=?3",
            rusqlite::params![rejected.to_string(), county["regionObjectId"].as_str(), county["resourceVersion"].as_str()],
        ).unwrap();
        drop(db);

        let profile = crate::loopback_access::Profile::compiled().unwrap();
        let cache = crate::weather_resource::cache_root(&path).unwrap();
        let access = crate::loopback_access::LoopbackAccess::new(profile);
        access.configure_weather(&path).unwrap();
        assert_eq!(
            access.weather_month(&path, "CN", region, 2024, version, 2, "temp_c").unwrap_err(),
            "WEATHER_AUTHORIZATION_REQUIRED",
        );
        let issued = crate::weather_authorization::now().unwrap();
        let receipt = serde_json::json!({
            "contractVersion":"1.0.0","environment":profile.environment,"origin":profile.origin,
            "clientId":profile.client,"credentialId":profile.credential,
            "featureCode":"WEATHER_RESOURCE","operation":"READ","countryCode":"CN",
            "scope":{"scopeType":"GLOBAL","ownerOemId":null},
            "subjectId":"00000000-0000-4000-8000-000000000001",
            "issuedAtEpochSeconds":issued,"expiresAtEpochSeconds":issued+28800,
        });
        crate::weather_authorization::store(&cache, "CN", &receipt, 1, profile).unwrap();
        let reopened = crate::loopback_access::LoopbackAccess::with_weather_bundle(profile, root.join("weather/annual"));
        reopened.configure_weather(&path).unwrap();
        assert!(!reopened.status().unwrap().connected);
        assert!(!cache.join("annual").exists());
        for field in ["temp_c", "ghi_w_m2", "wind_10m_m_s"] {
            let result = reopened.weather_month(&path, "CN", region, 2024, version, 2, field).unwrap();
            assert_eq!(result["values"].as_array().unwrap().len(), 696);
            assert_eq!(result["reference"]["artifactSha256"], city_metadata["metadata"]["artifactSha256"]);
            assert_eq!(result["reference"]["resourceVersion"], version);
            let result = reopened.weather_month(
                &path, "CN", county["regionObjectId"].as_str().unwrap(), 2024,
                county["resourceVersion"].as_str().unwrap(), 2, field,
            ).unwrap();
            assert_eq!(result["values"].as_array().unwrap().len(), 696);
            assert_eq!(result["reference"]["artifactSha256"], county_metadata["metadata"]["artifactSha256"]);
            assert_eq!(result["reference"]["resourceVersion"], county["resourceVersion"]);
        }
        assert_eq!(reopened.weather_distribution(&path, "CN", "2026-11", false).unwrap()["sourceYear"], 2024);
    }
}
