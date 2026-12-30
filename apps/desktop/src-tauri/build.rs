use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use std::io::Read;
#[path="src/knowledge_bundle_contract.rs"]mod knowledge_bundle_contract;

fn basic_knowledge_bundle(){
 println!("cargo:rerun-if-env-changed=YHC_KNOWLEDGE_BASIC_FILE");
 println!("cargo:rerun-if-env-changed=YHC_KNOWLEDGE_BASIC_SHA256");
 let file=std::env::var_os("YHC_KNOWLEDGE_BASIC_FILE");let expected=std::env::var("YHC_KNOWLEDGE_BASIC_SHA256").ok();
 let bytes=match (file,expected){
  (None,None)=>Vec::new(),
  (Some(file),Some(expected))=>{
   let file=std::path::PathBuf::from(file);assert!(file.is_absolute(),"Basic knowledge input must be absolute");
   assert!(file.metadata().is_ok_and(|m|m.is_file()&&m.len()<=8*1024*1024),"Basic knowledge size limit");
   let mut bytes=Vec::new();fs::File::open(&file).expect("Read approved basic knowledge input").take(8*1024*1024+1).read_to_end(&mut bytes).unwrap();assert!(bytes.len()<=8*1024*1024,"Basic knowledge size limit");assert_eq!(sha(&bytes),expected,"Basic knowledge digest changed");
   let value=serde_json::from_slice(&bytes).expect("Basic knowledge JSON");knowledge_bundle_contract::validate(&value).expect("Free basic projection only");
   println!("cargo:rerun-if-changed={}",file.display());bytes
  },_=>panic!("Basic knowledge file and SHA are required together")
 };
 let enabled=!bytes.is_empty();
 fs::write(std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("knowledge-basic.json"),bytes).expect("Stage basic knowledge input");
 println!("cargo:rerun-if-env-changed=YHC_KNOWLEDGE_BASIC_MEDIA_FILE");println!("cargo:rerun-if-env-changed=YHC_KNOWLEDGE_BASIC_MEDIA_SHA256");
 let media=match(std::env::var_os("YHC_KNOWLEDGE_BASIC_MEDIA_FILE"),std::env::var("YHC_KNOWLEDGE_BASIC_MEDIA_SHA256").ok()){
  (None,None)if !enabled=>Vec::new(),
  (Some(file),Some(expected))if enabled=>{
   let file=std::path::PathBuf::from(file);assert!(file.is_absolute(),"Media input must be absolute");let mut bytes=Vec::new();
   fs::File::open(&file).expect("Read approved media pack").take(80*1024*1024+1).read_to_end(&mut bytes).unwrap();assert!(bytes.len()<=80*1024*1024,"Media pack budget");assert_eq!(sha(&bytes),expected,"Media pack digest changed");
   println!("cargo:rerun-if-changed={}",file.display());bytes
  },_=>panic!("Basic source and protected media input/pins are required together")
 };
 fs::write(std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("knowledge-basic-media.zip"),media).expect("Stage protected basic media");
}

// Curves of the example sites on the energy page. Base data, kept out of Git:
// YHC_ENERGY_SAMPLE_DIR names the folder that holds the three files.
fn energy_sample(){
 println!("cargo:rerun-if-env-changed=YHC_ENERGY_SAMPLE_DIR");
 let folder=std::env::var_os("YHC_ENERGY_SAMPLE_DIR").map(std::path::PathBuf::from);
 let product=std::env::var_os("CARGO_FEATURE_PRODUCT_HTTPS").is_some();
 if product&&folder.is_none(){
  assert!(std::env::var_os("YHC_SOFTWARE_UPDATER_PUBKEY").is_none(),"online desktop releases include the example energy data (YHC_ENERGY_SAMPLE_DIR)");
  println!("cargo:warning=YHC_ENERGY_SAMPLE_DIR is not set: the energy page will have no example readings");
 }
 for (name,digest) in [("public-4.dat.gz","e0e57aa21f3995dd080c139d83202f78afc64cdfd99557e53c707760db28b3aa"),
  ("reference.gz","0cec958d370e34a4d322da4017a9b25f1170bf405488db6aceb610f6f3370c6a"),
  ("sites.gz","b7da9fcaa0c6fe1fd1e080983fc083c7317fafb46fd618bdff2c942c0377c190")]{
  let bytes=folder.as_ref().map(|dir|{
   let path=dir.join(name);let bytes=fs::read(&path).unwrap_or_else(|e|panic!("read {}: {e}",path.display()));
   assert_eq!(sha(&bytes),digest,"example energy data changed: {name}");println!("cargo:rerun-if-changed={}",path.display());bytes
  }).unwrap_or_default();
  fs::write(std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join(format!("energy-sample-{name}")),bytes).expect("Stage example energy data");
 }
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn check_catalog_bundle(root: &Path, country: &str) -> Result<(), String> {
    let manifest: serde_json::Value = serde_json::from_slice(
        &fs::read(root.join("manifest.json"))
            .map_err(|error| format!("missing GLOBAL manifest: {error}"))?,
    )
    .map_err(|error| format!("invalid GLOBAL manifest JSON: {error}"))?;
    let contract_version = manifest["contractVersion"].as_str();
    if contract_version != Some("3.0.0")
        || manifest["contentScope"]["countryCode"] != country
        || manifest["contentScope"]["scopeType"] != "GLOBAL"
        || !manifest["contentScope"]["ownerOemId"].is_null()
        || manifest["scopeType"] != "GLOBAL"
        || !manifest["ownerOemId"].is_null()
        || manifest["formalRevision"].as_i64().unwrap_or(0) < 1
    {
        return Err("GLOBAL manifest identity/scope invalid".to_owned());
    }
    let chunks = manifest["chunks"]
        .as_array()
        .ok_or("GLOBAL chunk list missing")?;
    if chunks.len() != 4 {
        return Err("GLOBAL package must contain exactly four chunks".to_owned());
    }
    let identity = serde_json::json!({
        "contractVersion": manifest["contractVersion"],
        "formalRevision": manifest["formalRevision"],
        "scopeType": manifest["scopeType"],
        "contentScope": manifest["contentScope"],
        "coverage": manifest["coverage"],
        "chunks": chunks,
    });
    let mut canonical = serde_json::to_vec(&identity).map_err(|error| error.to_string())?;
    canonical.push(b'\n');
    let package_id = manifest["packageId"]
        .as_str()
        .ok_or("GLOBAL packageId missing")?;
    if sha(&canonical) != package_id {
        return Err("GLOBAL packageId digest mismatch".to_owned());
    }
    for catalog_type in ["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"] {
        let name = format!("{catalog_type}.json");
        let entry = chunks
            .iter()
            .filter(|entry| entry["chunkId"] == name && entry["catalogType"] == catalog_type)
            .collect::<Vec<_>>();
        if entry.len() != 1 {
            return Err(format!("GLOBAL {name} entry missing or duplicated"));
        }
        let bytes = fs::read(root.join(&name))
            .map_err(|error| format!("GLOBAL {name} missing: {error}"))?;
        if entry[0]["byteLength"].as_u64() != Some(bytes.len() as u64)
            || entry[0]["sha256"].as_str() != Some(sha(&bytes).as_str())
        {
            return Err(format!("GLOBAL {name} byte length/SHA-256 mismatch"));
        }
        let chunk: serde_json::Value = serde_json::from_slice(&bytes)
            .map_err(|error| format!("GLOBAL {name} JSON invalid: {error}"))?;
        if chunk["contractVersion"].as_str() != contract_version
            || chunk["catalogType"] != catalog_type
            || chunk["formalRevision"] != manifest["formalRevision"]
            || chunk["records"]
                .as_array()
                .map(|records| records.len() as u64)
                != entry[0]["recordCount"].as_u64()
        {
            return Err(format!("GLOBAL {name} contract/revision/count mismatch"));
        }
    }
    println!("cargo:rustc-env=YHC_CATALOG_ENABLED=1");
    println!("cargo:rustc-env=YHC_CATALOG_PACKAGE_ID={package_id}");
    Ok(())
}

fn main() {
    basic_knowledge_bundle();
    energy_sample();
    println!("cargo:rerun-if-env-changed=YHC_BILL_OCR_BUNDLE");
    println!("cargo:rustc-check-cfg=cfg(yhc_bill_ocr)");
    let bill_ocr = std::env::var_os("YHC_BILL_OCR_BUNDLE").map(|path| {
        let path = std::path::PathBuf::from(path).canonicalize().expect("read local OCR bundle");
        let bytes = path.metadata().expect("read local OCR bundle size").len();
        assert!(path.is_file() && (1..=180 * 1024 * 1024).contains(&bytes), "invalid OCR bundle size");
        println!("cargo:rerun-if-changed={}", path.display());
        println!("cargo:rustc-env=YHC_BILL_OCR_BUNDLE={}", path.display());
        println!("cargo:rustc-cfg=yhc_bill_ocr");
    });
    let loopback = std::env::var_os("CARGO_FEATURE_LOOPBACK_ACCEPTANCE").is_some();
    println!("cargo:rerun-if-env-changed=YHC_LOOPBACK_ENVIRONMENT");
    if loopback {
        assert!(std::env::var("PROFILE").as_deref()==Ok("debug"),"loopback acceptance requires debug");
        let environment=std::env::var("YHC_LOOPBACK_ENVIRONMENT").expect("fixed local/staging profile required");
        assert!(matches!(environment.as_str(),"local"|"staging"|"local-knowledge"),"invalid loopback profile");
        println!("cargo:rustc-env=YHC_LOOPBACK_ENVIRONMENT={environment}");
    }
    let product = std::env::var_os("CARGO_FEATURE_PRODUCT_HTTPS").is_some();
    println!("cargo:rerun-if-env-changed=YHC_OEM_PUBLIC_KEY_DER");
    if let Ok(key) = std::env::var("YHC_OEM_PUBLIC_KEY_DER") {
        assert!(product && (300..=800).contains(&key.len())
            && key.bytes().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b)),
            "OEM brand verification requires a base64 PKCS#1 RSA public key for this product environment");
        println!("cargo:rustc-env=YHC_OEM_PUBLIC_KEY_DER={key}");
    }
    println!("cargo:rerun-if-env-changed=YHC_PRODUCT_ENVIRONMENT");
    println!("cargo:rerun-if-env-changed=YHC_PORTABLE_CATALOG_MANIFEST_SHA256");
    println!("cargo:rerun-if-env-changed=YHC_PORTABLE_WEATHER_MANIFEST_SHA256");
    println!("cargo:rerun-if-env-changed=YHC_BUNDLED_PROJECTS_SHA256");
    if let Ok(digest) = std::env::var("YHC_BUNDLED_PROJECTS_SHA256") {
        assert!(product && digest.len() == 64
            && digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
            "sample projects require an exact SHA-256 in a product build");
        println!("cargo:rustc-env=YHC_BUNDLED_PROJECTS_SHA256={digest}");
    }
    let product_environment = product.then(|| {
        let environment = std::env::var("YHC_PRODUCT_ENVIRONMENT").expect("product environment required");
        assert!(matches!(environment.as_str(), "staging" | "production"), "invalid product environment");
        println!("cargo:rustc-env=YHC_PRODUCT_ENVIRONMENT={environment}");
        environment
    });
    // One program for every self-hosted website: address, name and logo come with its installer (src/site.rs).
    println!("cargo:rerun-if-env-changed=YHC_DESKTOP_SITE");
    let site = std::env::var("YHC_DESKTOP_SITE").as_deref() == Ok("1");
    if site {
        assert!(product_environment.as_deref() == Some("production")
            && ["YHC_SOFTWARE_UPDATER_PUBKEY", "YHC_OEM_PUBLIC_KEY_DER", "YHC_OEM_PROGRAM_PUBKEY", "YHC_BILL_OCR_BUNDLE",
                "YHC_PORTABLE_CATALOG_MANIFEST_SHA256", "YHC_BUNDLED_PROJECTS_SHA256", "YHC_ENERGY_SAMPLE_DIR", "YHC_KNOWLEDGE_BASIC_FILE",
                "YHC_DESKTOP_ISOLATED_ACCEPTANCE"].iter().all(|name| std::env::var_os(name).is_none()),
            "the site edition holds no data, keys or address of one website");
        println!("cargo:rustc-env=YHC_DESKTOP_SITE=1");
    }
    let acceptance = std::env::var_os("CARGO_FEATURE_ACCEPTANCE_DEBUG").is_some();
    assert!(!(product && (acceptance || loopback)), "product HTTPS must be built separately");
    assert!(!(acceptance && loopback),"TEST and loopback acceptance are mutually exclusive");
    if acceptance && std::env::var("PROFILE").as_deref() != Ok("debug") {
        panic!("acceptance-debug is restricted to the debug profile");
    }
    println!("cargo:rerun-if-env-changed=VITE_DESKTOP_EDITION");
    println!("cargo:rerun-if-env-changed=YHC_KNOWLEDGE_ASSET_DIR");
    if let Some(asset_dir) = std::env::var_os("YHC_KNOWLEDGE_ASSET_DIR") {
        println!("cargo:rerun-if-changed={}", std::path::Path::new(&asset_dir).display());
    }
    println!("cargo:rerun-if-changed=../editions");
    let edition_id=std::env::var("VITE_DESKTOP_EDITION").unwrap_or_else(|_|"cn".into());
    let edition=match edition_id.as_str() {"cn"=>include_str!("../editions/cn.json"),"vn"=>include_str!("../editions/vn.json"),_=>panic!("invalid Desktop edition")};
    let config:serde_json::Value=serde_json::from_str(edition).expect("invalid edition configuration");
    let country=config["defaultCountry"].as_str().expect("edition country missing");
    println!("cargo:rustc-env=YHC_DESKTOP_COUNTRY={country}");
    let portable_weather = std::env::var_os("YHC_PORTABLE_CATALOG_MANIFEST_SHA256").map(|_| {
        assert!(product && country == "CN", "portable weather requires a CN product build");
        std::env::var("YHC_PORTABLE_WEATHER_MANIFEST_SHA256")
            .expect("exact portable weather manifest SHA-256 required")
    });

    if acceptance || loopback || product {
        let software = std::env::var("YHC_SOFTWARE_RELEASE").as_deref() == Ok("local-cn");
        if std::env::var_os("CARGO_FEATURE_LOCAL_PERSISTENT_UI").is_some() {
            assert!(loopback && !acceptance && !product && !software && edition_id=="cn"
                && std::env::var("YHC_LOOPBACK_ENVIRONMENT").as_deref()==Ok("local")
                && std::env::var_os("YHC_SOFTWARE_UPDATER_PUBKEY").is_none(),
                "persistent UI is an isolated LOCAL/CN candidate, never a release or HTTPS channel");
        }
        let software_overlay = if software {
            assert!(loopback && !acceptance && edition_id == "cn"
                && std::env::var("YHC_LOOPBACK_ENVIRONMENT").as_deref() == Ok("local"), "software release is LOCAL/CN only");
            let version = std::env::var("YHC_SOFTWARE_RELEASE_VERSION").expect("exact software version required");
            assert!(version.split('.').count() == 3 && version.split('.').all(|part|part.parse::<u32>().is_ok()), "software version invalid");
            let key = std::env::var("YHC_SOFTWARE_UPDATER_PUBKEY").expect("public updater key required");
            assert!(!key.is_empty() && key.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'+'||b==b'/'||b==b'='), "public key invalid");
            assert!(std::env::var_os("TAURI_CONFIG").is_none(), "portable release refuses external config overrides");
            let expected = serde_json::json!({"version":version,"identifier":"com.yhcpoweros.rebuild.loopback.local",
                "bundle":{"active":false,"resources":{"resources/catalog/global/*":null,"resources/load-runtime/*":"resources/load-runtime/","resources/spot-price/*":"resources/spot-price/","../load-engine/yhc_load/*.py":"resources/load-engine/yhc_load/"}}});
            println!("cargo:rustc-env=YHC_SOFTWARE_RELEASE=local-cn");
            println!("cargo:rustc-env=YHC_SOFTWARE_RELEASE_VERSION={version}");
            println!("cargo:rustc-env=YHC_SOFTWARE_UPDATER_PUBKEY={key}");
            Some(expected)
        } else { None };
        let product_updates = product_environment.is_some() && std::env::var_os("YHC_SOFTWARE_UPDATER_PUBKEY").is_some();
        println!("cargo:rerun-if-env-changed=YHC_DESKTOP_ISOLATED_ACCEPTANCE");
        println!("cargo:rerun-if-env-changed=YHC_DESKTOP_AI_CONTINUITY_CHECK");
        let isolated = std::env::var("YHC_DESKTOP_ISOLATED_ACCEPTANCE").as_deref() == Ok("1");
        if isolated {
            assert!(product_environment.as_deref() == Some("staging") && !product_updates,
                "the isolated desktop uses the staging data profile and no online updater");
            println!("cargo:rustc-env=YHC_DESKTOP_ISOLATED_ACCEPTANCE=1");
        }
        // Installer trial on one computer: only a server on this computer. Its port names the trial, so every
        // trial has its own data folder and sign-in, apart from the installed test version and other trials.
        println!("cargo:rerun-if-env-changed=YHC_DESKTOP_TRIAL_ORIGIN");
        let trial_origin = std::env::var("YHC_DESKTOP_TRIAL_ORIGIN").ok();
        if let Some(origin) = &trial_origin {
            assert!(isolated && origin.strip_prefix("http://127.0.0.1:").is_some_and(|port| port.parse::<u16>().is_ok_and(|port| port >= 1024)),
                "an installer trial uses the isolated desktop and a server on this computer");
            println!("cargo:rustc-env=YHC_DESKTOP_TRIAL_ORIGIN={origin}");
            let trial = format!("installer-trial-{}", origin.trim_start_matches("http://127.0.0.1:"));
            println!("cargo:rustc-env=YHC_DESKTOP_TRIAL_IDENTIFIER=com.yhcpoweros.product.staging.{trial}");
            println!("cargo:rustc-env=YHC_DESKTOP_TRIAL_SIGN_IN=YHCPowerOS:Desktop:WeChat:v1:product:staging:{trial}");
        }
        // Builds without online updates still check the packaged program, with a key that never enables updates.
        println!("cargo:rerun-if-env-changed=YHC_OEM_PROGRAM_PUBKEY");
        if let Ok(key) = std::env::var("YHC_OEM_PROGRAM_PUBKEY") {
            assert!(product_environment.as_deref() == Some("staging") && !product_updates,
                "releases check packaged programs with the online update key");
            assert!(!key.is_empty() && key.bytes().all(|b|b.is_ascii_alphanumeric()||b"+/=".contains(&b)), "public key invalid");
            println!("cargo:rustc-env=YHC_OEM_PROGRAM_PUBKEY={key}");
            println!("cargo:rustc-env=YHC_SOFTWARE_RELEASE_VERSION={}", env!("CARGO_PKG_VERSION"));
        }
        if product_updates {
            assert!(bill_ocr.is_some(), "online desktop releases include the offline bill reader");
            assert!(edition_id == "cn", "product software update requires the CN edition");
            assert!(std::env::var_os("YHC_PORTABLE_CATALOG_MANIFEST_SHA256").is_some(), "green release resources required");
            let version = std::env::var("YHC_SOFTWARE_RELEASE_VERSION").expect("exact product software version required");
            assert!(version.split('.').count() == 3 && version.split('.').all(|part|part.parse::<u32>().is_ok()), "software version invalid");
            let key = std::env::var("YHC_SOFTWARE_UPDATER_PUBKEY").expect("public updater key required");
            assert!(!key.is_empty() && key.bytes().all(|b|b.is_ascii_alphanumeric()||b"+/=".contains(&b)), "public key invalid");
            println!("cargo:rustc-env=YHC_SOFTWARE_RELEASE_VERSION={version}");
            println!("cargo:rustc-env=YHC_SOFTWARE_UPDATER_PUBKEY={key}");
        }
        let frontend_dist=build_desktop_frontend(&edition_id, loopback, product, product_updates || site);
        // Only this exact internal overlay is allowed. Both tauri-build (resource
        // copying) and generate_context! (embedded config) must receive it.
        const ACCEPTANCE_CONFIG: &str = r#"{"bundle":{"resources":{"resources/catalog/global/*":null,"resources/load-runtime/*":"resources/load-runtime/","resources/spot-price/*":"resources/spot-price/","../load-engine/yhc_load/*.py":"resources/load-engine/yhc_load/"}}}"#;
        // SAFETY: this build-script process is single-threaded; the frontend
        // child has already exited, and tauri-build has not been called yet.
        let mut overlay=software_overlay.unwrap_or_else(||serde_json::from_str(ACCEPTANCE_CONFIG).expect("internal acceptance config"));
        if let Some(path)=frontend_dist{overlay["build"]=serde_json::json!({"frontendDist":path});}
        if let Some(environment) = product_environment {
            if let Ok(digest) = std::env::var("YHC_PORTABLE_CATALOG_MANIFEST_SHA256") {
                assert!(digest.len() == 64
                    && digest.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)),
                    "portable catalog manifest requires an exact SHA-256");
                println!("cargo:rustc-env=YHC_PORTABLE_CATALOG_MANIFEST_SHA256={digest}");
            }
            overlay["identifier"] = serde_json::json!(format!("com.yhcpoweros.product.{}", if site { "site" } else { &environment }));
            if let Some(origin) = &trial_origin {
                overlay["identifier"] = serde_json::json!(format!("com.yhcpoweros.product.staging.installer-trial-{}", origin.trim_start_matches("http://127.0.0.1:")));
            } else if isolated {
                let continuity = std::env::var("YHC_DESKTOP_AI_CONTINUITY_CHECK").as_deref() == Ok("1");
                if continuity {
                    println!("cargo:rustc-env=YHC_DESKTOP_AI_CONTINUITY_CHECK=1");
                }
                overlay["identifier"] = serde_json::json!(if continuity {
                    "com.yhcpoweros.product.staging.ai-continuity-acceptance"
                } else {
                    "com.yhcpoweros.product.staging.storage-acceptance"
                });
                overlay["version"] = serde_json::json!("0.1.46");
            }
            if product_updates {
                overlay["version"] = serde_json::json!(std::env::var("YHC_SOFTWARE_RELEASE_VERSION").expect("release version"));
            }
            let title = if environment == "staging" { "源和储 · staging HTTPS" } else { "源和储" };
            overlay["productName"] = serde_json::json!(title);
            let config: serde_json::Value = serde_json::from_str(include_str!("tauri.conf.json"))
                .expect("desktop window configuration");
            let mut windows = config["app"]["windows"].clone();
            windows[0]["title"] = serde_json::json!(if environment == "staging" {
                "源和储 · YHCPowerOS 测试版"
            } else {
                "源和储 · YHCPowerOS"
            });
            if isolated && trial_origin.is_none() {
                windows[0]["title"] = serde_json::json!("源和储 · 储能隔离验收版");
            }
            overlay["app"] = serde_json::json!({"windows": windows});
            overlay["build"]["devUrl"] = serde_json::Value::Null;
        }
        let overlay=overlay.to_string();
        unsafe { std::env::set_var("TAURI_CONFIG", &overlay); }
        println!("cargo:rustc-env=TAURI_CONFIG={overlay}");
    }

    println!("cargo:rerun-if-changed=resources/load-runtime");
    println!("cargo:rerun-if-changed=resources/spot-price");
    println!("cargo:rerun-if-changed=../load-engine/yhc_load");
    println!("cargo:rerun-if-env-changed=YHC_CATALOG_ENABLED");
    println!("cargo:rerun-if-env-changed=YHC_SOFTWARE_RELEASE");
    println!("cargo:rerun-if-env-changed=YHC_SOFTWARE_RELEASE_VERSION");
    println!("cargo:rerun-if-env-changed=YHC_SOFTWARE_UPDATER_PUBKEY");
    println!("cargo:rerun-if-changed=resources/catalog/global");
    let enabled = std::env::var("YHC_CATALOG_ENABLED").as_deref() == Ok("1")
        || std::env::var("PROFILE").as_deref() == Ok("release");
    if enabled && !acceptance && !loopback && !product {
        check_catalog_bundle(Path::new("resources/catalog/global"), country)
            .unwrap_or_else(|error| panic!("catalog-enabled Desktop build refused: {error}"));
    }
    build_weather_bundle(
        loopback && matches!(std::env::var("YHC_LOOPBACK_ENVIRONMENT").as_deref(),Ok("local"|"local-knowledge")) || portable_weather.is_some(),
        portable_weather.as_deref(),
    );
    if let Some(digest) = portable_weather {
        println!("cargo:rustc-env=YHC_PORTABLE_WEATHER_MANIFEST_SHA256={digest}");
    }
    tauri_build::build();
}

fn build_desktop_frontend(edition_id: &str, loopback: bool, product: bool, product_updates: bool) -> Option<std::path::PathBuf> {
    // Build this worktree's frontend before generate_context! embeds it. Never
    // connect to an existing Vite process or continue with stale output on error.
    if std::env::var_os("TAURI_CONFIG").is_some() {
        panic!("acceptance frontend refuses TAURI_CONFIG overrides");
    }
    let config: serde_json::Value = serde_json::from_slice(&fs::read("tauri.conf.json").expect("read Tauri config"))
        .expect("parse Tauri config");
    if config["build"]["frontendDist"] != "../frontend/dist" {
        panic!("acceptance frontend requires the worktree's local frontend/dist");
    }
    // Local CN development embeds only this completed source build. Cargo owns
    // OUT_DIR, so a D: target also keeps frontend artifacts off the source drive.
    // Published/software release paths retain their existing configuration.
    let on_target=product || loopback&&edition_id=="cn"
        &&std::env::var("PROFILE").as_deref()==Ok("debug")
        &&matches!(std::env::var("YHC_LOOPBACK_ENVIRONMENT").as_deref(),Ok("local"|"local-knowledge"))
        &&std::env::var_os("YHC_SOFTWARE_RELEASE").is_none();
    let output=on_target.then(||{
        let owned=std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("Cargo output required"));
        assert!(owned.is_absolute(),"Cargo output must be absolute");
        let path=owned.join("acceptance-frontend");
        fs::create_dir_all(&path).expect("create owned frontend output");
        assert_eq!(fs::canonicalize(&path).expect("resolve frontend output").parent(),Some(fs::canonicalize(&owned).expect("resolve Cargo output").as_path()),"frontend output must remain inside Cargo output");
        path
    });
    for path in ["src", "../frontend/src", "../frontend/public", "../frontend/index.html",
        "../frontend/vite.config.ts", "../frontend/tsconfig.json", "../frontend/package.json",
        "../../../services/platform-api/src/yhcpower_platform/identity_oem/ai_conversation_access.js",
        "../../../packages/ui-components/tsconfig.json", "../../../packages/ui-components/src", "../../../packages/domain/src", "../../../pnpm-lock.yaml",
        "../frontend/.env", "../frontend/.env.local", "../frontend/.env.production", "../frontend/.env.production.local"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let mut command = if cfg!(windows) {
        let mut command = std::process::Command::new("cmd");
        command.args(["/D", "/C", "npm.cmd", "run", "build", "--", "--emptyOutDir"]);
        command
    } else {
        let mut command = std::process::Command::new("npm");
        command.args(["run", "build", "--", "--emptyOutDir"]);
        command
    };
    if let Some(path)=&output{command.arg("--outDir").arg(path);}
    let status = command.current_dir("../frontend")
        .env("VITE_DESKTOP_EDITION", edition_id)
        .env("VITE_PRODUCT_HTTPS", if product {"1"} else {""})
        .env("VITE_PRODUCT_SOFTWARE_UPDATE", if product_updates {"1"} else {""})
        .env("VITE_RESIDENTIAL_ACCEPTANCE", if loopback || product {""} else {"1"})
        .env("VITE_LOOPBACK_ACCEPTANCE", if loopback {"1"} else {""})
        .env("VITE_CATALOG_ORIGIN", if loopback || product {""} else {"http://127.0.0.1:18009"})
        .env("npm_config_offline", "true")
        .status().expect("acceptance frontend build requires installed Node/npm dependencies");
    if !status.success() { panic!("acceptance frontend build failed; stale assets will not be embedded"); }
    let index = fs::read(output.as_deref().unwrap_or(Path::new("../frontend/dist")).join("index.html")).expect("acceptance frontend index missing");
    if !String::from_utf8_lossy(&index).contains("id=\"app\"") {
        panic!("acceptance frontend index has no app root");
    }
    // On Windows, a bare drive prefix is parsed by FrontendDist's untagged
    // URL-first enum as scheme "d". The canonical verbatim path remains an
    // unambiguous local directory, so Tauri embeds these freshly built assets.
    output.map(|path|fs::canonicalize(path).expect("resolve embedded frontend directory"))
}

fn build_weather_bundle(enabled:bool, expected_manifest:Option<&str>){
 let root=Path::new("resources/weather/CN");println!("cargo:rerun-if-changed=resources/weather");
 let mut source=String::from("pub static WEATHER_CN_MANIFEST:&[u8]=");
 let mut assets=Vec::new();
 if enabled && expected_manifest.is_none(){
  let manifest=fs::read(root.join("manifest.json")).expect("approved CN Weather bundle required");
  let value:serde_json::Value=serde_json::from_slice(&manifest).expect("weather manifest");
  let rows=value["baseResources"].as_array().expect("weather base rows");
  assert_eq!(value["countryCode"],"CN","weather bundle country");
  assert_eq!(value["sourceYear"],2024,"weather bundle source year");
  assert_eq!(rows.len(),426,"34 provinces and 392 cities required");
  assert_eq!(rows.iter().filter(|row|row["level"]=="PROVINCE").count(),34);
  assert_eq!(rows.iter().filter(|row|row["level"]=="CITY").count(),392);
  source.push_str(&format!("include_bytes!({:?});\n",root.join("manifest.json").canonicalize().unwrap()));
  for row in rows{let digest=row["artifactSha256"].as_str().unwrap();let path=root.join("annual").join(format!("{digest}.json.gz"));let bytes=fs::read(&path).expect("base annual block");assert_eq!(sha(&bytes),digest,"weather annual SHA");assert_eq!(value["artifactByteLengths"][digest].as_u64(),Some(bytes.len() as u64));assets.push(format!("({:?},include_bytes!({:?}) as &[u8])",digest,path.canonicalize().unwrap()));}
 }else{source.push_str("&[];\n");}
 source.push_str(&format!("pub static WEATHER_CN_ASSETS:&[(&str,&[u8])]=&[{}];\n",assets.join(",")));
 fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("weather_bundle.rs"),source).unwrap();
}
