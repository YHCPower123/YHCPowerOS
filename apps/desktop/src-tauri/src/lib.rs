#[cfg(windows)]
mod acceptance_session;
mod acceptance_profile_identity;
mod energy_lab;
#[cfg(all(windows, feature = "local-daily-designs"))]
mod energy_mqtt;

#[tauri::command]
async fn read_energy_mqtt_lab(window: tauri::WebviewWindow) -> Result<String, String> {
    let url = window.url().map_err(|_| "origin")?;
    if window.label() != "main" || !url.username().is_empty() || url.password().is_some()
        || url.origin().ascii_serialization() != "http://tauri.localhost"
    {
        return Err("local desktop only".into());
    }
    #[cfg(all(windows, feature = "local-daily-designs"))]
    {
        use tauri::Manager;
        if window.try_state::<acceptance_session::Session>().is_none() {
            return Err("simulation profile required".into());
        }
        tauri::async_runtime::spawn_blocking(energy_mqtt::sample)
            .await.map_err(|_| "worker")?.map_err(str::to_owned)
    }
    #[cfg(not(all(windows, feature = "local-daily-designs")))]
    Err("simulation build only".into())
}
#[cfg(windows)]
mod energy_collector;
mod desktop_frame;

#[tauri::command]
async fn energy_collector_control(window:tauri::WebviewWindow, op:String, arg:serde_json::Value)->Result<serde_json::Value,String>{
    let url=window.url().map_err(|_| "origin")?;
    if window.label()!="main" || !url.username().is_empty() || url.password().is_some()
        || url.origin().ascii_serialization()!="http://tauri.localhost" {
        return Err("local desktop only".into());
    }
    #[cfg(all(windows,feature="local-daily-designs"))]
    {
        use tauri::Manager;
        let scope={
            let session=window.try_state::<acceptance_session::Session>().ok_or("profile unavailable")?;
            energy_collector::scope(&session.webview)
        };
        return tauri::async_runtime::spawn_blocking(move ||{
            energy_collector::handle(scope,op,arg).map_err(|_|"本机仿真采集操作未完成".to_string())
        }).await.map_err(|_|"本机采集任务未响应".to_string())?;
    }
    #[cfg(all(windows,feature="product-https",not(feature="local-daily-designs")))]
    {
        use tauri::Manager;
        let resources=window.path().resource_dir().map_err(|_|"运行资源不可用")?;
        return tauri::async_runtime::spawn_blocking(move ||{
            energy_collector::demo(&resources,op,arg).map_err(|_|"园区数据读取失败".to_string())
        }).await.map_err(|_|"园区任务未响应".to_string())?;
    }
    #[cfg(not(all(windows,any(feature="local-daily-designs",feature="product-https"))))]
    {let _=(op,arg); Ok(serde_json::Value::Null)}
}


#[tauri::command]
async fn read_energy_lab(window: tauri::WebviewWindow, probe: bool) -> Result<Vec<u16>, String> {
    let url = window.url().map_err(|_| "origin")?;
    if window.label() != "main" || !url.username().is_empty() || url.password().is_some()
        || url.origin().ascii_serialization() != "http://tauri.localhost"
    {
        return Err("local desktop only".into());
    }
    tauri::async_runtime::spawn_blocking(move || energy_lab::read_inputs(probe))
        .await.map_err(|_| "worker")?.map_err(str::to_owned)
}

// The UI can ask one yes/no question about its own profile. No user-supplied path.
#[tauri::command]
fn energy_lab_low_space(window: tauri::WebviewWindow) -> Result<bool, String> {
    let url = window.url().map_err(|_| "origin")?;
    if window.label() != "main" || !url.username().is_empty() || url.password().is_some()
        || url.origin().ascii_serialization() != "http://tauri.localhost"
    {
        return Err("local desktop only".into());
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        let session = window.try_state::<acceptance_session::Session>().ok_or("profile unavailable")?;
        // check_space also reserves 32 MiB, for a 512 MiB low-water mark.
        return match portable::check_space(&session.webview, 480 * 1024 * 1024) {
            Ok(()) => Ok(false),
            Err(code) if code == "PORTABLE_NOT_ENOUGH_SPACE" => Ok(true),
            Err(_) => Err("unknown profile space".into()),
        };
    }
    #[cfg(not(windows))]
    Err("unknown profile space".into())
}

mod protected_data;
mod http_body;
mod knowledge_bundle;
mod knowledge_bundle_contract;
mod knowledge_basic_media;
mod knowledge_member;
mod weather_authorization;
mod local_mcp_protocol;
mod local_mcp_activation;
mod local_mcp;
mod spot_authorization;
mod weather_resource;
mod weather_coordinates;
mod catalog_business;
mod catalog_update;
mod catalog_query_cache;
mod loopback_access;
mod site;
mod site_content;
mod site_patch;
mod site_software_update;
mod bill_reader;
mod loopback_credential_store;
mod product_catalog;
mod scene_methods;
mod storage_threshold_settings;
mod simulation_preview_defaults;
mod mechanism_prices;
mod proxy_tariff_rules;
mod province_carbon_references;
mod esg_market_references;
mod storage_revenue_references;
mod simulation_presets;
mod data_recognition;
mod financial_capability;
mod coupled_parameter_suite;
#[cfg(test)]
mod coupled_parameter_suite_tests;
mod formal_runtime;
mod coupled_resident;
mod optimization_plugin;
mod coupling_optimization;
mod project_calculation_receipts;
mod project_coupling;
mod project_meter_scope;
mod project_factory_scope;
mod project_proposal;
mod proposal_export;
mod proposal_personal_companies;
mod assistant;
mod home_conversation;
mod platform_knowledge;
mod knowledge_images;
mod portable_catalog;
mod project_archive_codec;
mod project_payload_store;
mod desktop_performance;
mod wind_parameters;
mod wind_runtime;
mod product_account;
mod build_files;
mod cloud_project;
mod product_sync;
mod scene_library;
mod scene_sync;
// U40 task-only timing. Fixed enums/numbers only; never a UI or catalog contract.
pub(crate) mod price_read_timing {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Instant;
    #[derive(Clone,Copy)] pub(crate) enum Stage {Queue,Normalize,Authorize,Guard,Open,Cache,CheckBefore,Fetch,CheckAfter,Store,Installed}
    pub(crate) struct Trace {id:usize,operation:u8,started:Instant,last:Instant,stage:Stage,events:Vec<(u8,u64)>,hit:bool,records:u64,network:u8}
    impl Trace {
        pub(crate) fn start(operation:u8)->Self{
            static BUDGET:AtomicUsize=AtomicUsize::new(0);static IDS:AtomicUsize=AtomicUsize::new(0);
            let enabled=cfg!(all(debug_assertions,feature="loopback-acceptance"))&&std::env::var_os("YHC_U40_PRICE_TIMING").is_some_and(|v|v=="1");
            let mut trace=Self::test_trace();trace.id=if admit(enabled,&BUDGET){IDS.fetch_add(1,Ordering::Relaxed)+1}else{0};trace.operation=operation;trace
        }
        pub(crate) fn test_trace()->Self{let now=Instant::now();Self{id:1,operation:1,started:now,last:now,stage:Stage::Queue,events:vec![],hit:false,records:0,network:0}}
        pub(crate) fn begin(&mut self,stage:Stage){if self.id==0{return}if self.events.len()<32{self.events.push((self.stage as u8,self.last.elapsed().as_micros() as u64));}self.stage=stage;self.last=Instant::now();}
        pub(crate) fn cache_hit(&mut self){self.hit=true;}
        pub(crate) fn network_request(&mut self){self.network=self.network.saturating_add(1);}
        pub(crate) fn records(&mut self,count:usize){self.records=count as u64;}
        fn encoded(mut self,ok:bool)->Vec<u8>{
            self.begin(self.stage);
            serde_json::to_vec(&serde_json::json!({"id":self.id,"operation":self.operation,"ok":ok,"hit":self.hit,"records":self.records,"network":self.network,"elapsedUs":self.started.elapsed().as_micros() as u64,
                "events":self.events.into_iter().map(|(stage,elapsed)|serde_json::json!({"stage":stage,"elapsedUs":elapsed})).collect::<Vec<_>>()})).unwrap_or_default()
        }
        fn flush_to(self,ok:bool,writer:impl FnOnce(&[u8])->std::io::Result<()>){if self.id!=0{let _=writer(&self.encoded(ok));}}
        // Call only after the business closure has returned and dropped guards/transactions.
        pub(crate) fn finish(self,ok:bool){self.flush_to(ok,|bytes|{
            use std::io::Write;
            static SINK:std::sync::OnceLock<std::sync::Mutex<Option<std::fs::File>>>=std::sync::OnceLock::new();
            let sink=SINK.get_or_init(||std::sync::Mutex::new(open_sink()));
            if let Ok(mut lock)=sink.lock(){if let Some(file)=lock.as_mut(){let mut line=Vec::with_capacity(bytes.len()+1);line.extend_from_slice(bytes);line.push(b'\n');file.write_all(&line)?;}}
            Ok(())
        });}
    }
    fn open_sink()->Option<std::fs::File>{
        let parent=std::path::Path::new("C:/example/YHCPowerOS-Rebuild/artifacts");
        for ancestor in parent.ancestors().filter(|p|!p.as_os_str().is_empty()){
            let metadata=std::fs::symlink_metadata(ancestor).ok()?;
            if metadata.file_type().is_symlink(){return None}
            #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if metadata.file_attributes()&0x400!=0{return None}}
        }
        std::fs::OpenOptions::new().write(true).create_new(true).open(parent.join(format!("u40-price-timing-native-{}.jsonl",std::process::id()))).ok()
    }
    pub(crate) fn admit(enabled: bool, counter: &AtomicUsize) -> bool {
        enabled&&counter.fetch_update(Ordering::Relaxed,Ordering::Relaxed,|v|(v<256).then_some(v+1)).is_ok()
    }
    pub(crate) fn operation(kind:&str,installed:bool)->u8{
        let code=match kind{"geo-grid"=>1,"tou-plans"=>2,"proxy-tariffs"=>3,"retail-tou-tariffs"=>4,_=>return 0};
        if installed{code+10}else{code}
    }
    #[cfg(test)] mod tests {
        use super::*;
        #[test] fn diagnostic_category_is_fixed_numeric_not_raw_input() {
            for (kind,code) in [("geo-grid",1),("tou-plans",2),("proxy-tariffs",3),("retail-tou-tariffs",4)] {
                assert_eq!(operation(kind,false),code);
                assert_eq!(operation(kind,true),code+10);
            }
            assert_eq!(operation("SECRET-business-value",false),0);
            assert_eq!(operation("SECRET-business-value",true),0);
        }
        #[test] fn diagnostic_disabled_does_not_consume_budget() {
            let counter=AtomicUsize::new(0);
            assert!(!admit(false,&counter));assert_eq!(counter.load(Ordering::Relaxed),0);
        }
        #[test] fn diagnostic_request_budget_is_bounded_to_256() {
            let counter=AtomicUsize::new(0);
            for _ in 0..256 {assert!(admit(true,&counter));}
            assert!(!admit(true,&counter));assert!(!admit(true,&counter));
            assert_eq!(counter.load(Ordering::Relaxed),256);
        }
        #[test] fn diagnostic_stage_output_is_bounded_and_numeric() {
            let mut trace=Trace::test_trace();for _ in 0..80{trace.begin(Stage::Cache);}
            let value:serde_json::Value=serde_json::from_slice(&trace.encoded(false)).unwrap();
            assert_eq!(value["events"].as_array().unwrap().len(),32);
            let mut keys=value.as_object().unwrap().keys().map(String::as_str).collect::<Vec<_>>();keys.sort();
            assert_eq!(keys,vec!["elapsedUs","events","hit","id","network","ok","operation","records"]);
            assert!(value["events"].as_array().unwrap().iter().all(|row|row["stage"].is_number()&&row["elapsedUs"].is_number()));
        }
        #[test] fn diagnostic_writer_failure_does_not_change_result() {
            let original:Result<u8,String>=Err("synthetic original error".into());
            let calls=AtomicUsize::new(0);Trace::test_trace().flush_to(false,|_|{calls.fetch_add(1,Ordering::Relaxed);Err(std::io::Error::from_raw_os_error(5))});
            assert_eq!(original,Err("synthetic original error".into()));assert_eq!(calls.load(Ordering::Relaxed),1);
        }
    }
}
#[cfg(all(feature="loopback-acceptance",not(debug_assertions)))]
compile_error!("loopback-acceptance requires debug assertions");
#[cfg(all(feature="loopback-acceptance",feature="acceptance-debug"))]
compile_error!("real loopback credentials and synthetic TEST are mutually exclusive");
mod residential_tariff;
#[cfg(all(feature = "acceptance-debug", not(debug_assertions)))]
compile_error!("acceptance-debug requires debug assertions; release builds are forbidden");

pub mod catalog_access;
use catalog_access::{CatalogAccess, ContentScope};
pub mod catalog_package;
mod tariff_original;
pub mod spot_price;
pub mod personal_price_library;
pub mod working_draft;
pub mod load_project;
pub mod load_policy;
mod load_runtime;
mod pv_runtime;
mod storage_runtime;
mod software_update;
mod green_software_update;
mod portable;
#[cfg(windows)]
mod oem_portable;
#[cfg(windows)]
mod oem_runtime;
#[cfg(windows)]
mod oem_package;
#[cfg(windows)]
mod oem_source;
#[cfg(test)] mod portable_tests;
mod load_configurations;

#[cfg(test)] mod configuration_storage_tests {
 #[test] fn independent_configuration_storage_exists_without_a_project(){
  let mut db=rusqlite::Connection::open_in_memory().unwrap();crate::working_draft::apply_migrations(&mut db).unwrap();
  assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('personal_load_configuration','load_configuration_default')",[],|r|r.get::<_,i64>(0)).unwrap(),2);
  assert_eq!(db.query_row("SELECT count(*) FROM project",[],|r|r.get::<_,i64>(0)).unwrap(),0);
 }
}

use std::path::PathBuf;

use personal_price_library::{CopyPriceLibraryRequest, PersonalPriceCopy, PersonalPriceRecord};
use tauri::Manager;
mod bundled_projects;
use working_draft::{DraftContent, LocalUnassignedDraftContent};

#[tauri::command]
async fn read_desktop_ai_status(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
) -> Result<serde_json::Value, String> {
    let lease=state.ai_lease()?;
    let directory_epoch=lease.0;
    let account_epoch=account.epoch()?;
    let mut status=state.ai_request_with_lease(lease,"status",None,None).await?;
    if account.epoch()?!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
    let object=status.as_object_mut().ok_or("AI_RESPONSE_INVALID")?;
    object.insert("directoryEpoch".into(),directory_epoch.into());
    object.insert("accountEpoch".into(),account_epoch.into());
    Ok(status)
}

#[tauri::command]
async fn read_desktop_ai_rules(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
    account_epoch: u64,
) -> Result<serde_json::Value, String> {
    let lease=state.ai_lease()?;
    if account.epoch()?!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
    let release=state.ai_request_with_lease(lease,"rules",None,None).await?;
    if account.epoch()?!=account_epoch{return Err("ACCOUNT_STALE_OPERATION".into());}
    Ok(release)
}

#[tauri::command]
async fn request_desktop_site_visual_ai(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
    account_epoch: u64,
    operation: String,
    image: Option<String>,
    billing: Option<serde_json::Value>,
    scene_devices: Option<serde_json::Value>,
    view_context: Option<serde_json::Value>,
    framing: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let payload = match (operation.as_str(), image) {
        ("site-visual-status", None) => None,
        ("site-recognize" | "site-render", Some(image)) => {
            if image.len() > 8 * 1024 * 1024 + 32
                || !(image.starts_with("data:image/png;base64,") || image.starts_with("data:image/jpeg;base64,"))
            {
                return Err("AI_SITE_IMAGE_INVALID".into());
            }
            let mut body = if operation == "site-recognize" {
                serde_json::json!({"view": "top", "image": image})
            } else {
                serde_json::json!({"image": image})
            };
            if let Some(billing) = billing {
                body["billing"] = billing;
            }
            if operation == "site-render" {
                if let Some(devices) = scene_devices {
                    body["sceneDevices"] = devices;
                }
                if let Some(context) = view_context {
                    body["viewContext"] = context;
                }
                if let Some(framing) = framing {
                    body["framing"] = framing;
                }
            }
            Some(body)
        }
        _ => return Err("AI_OPERATION_INVALID".into()),
    };
    let lease = state.ai_lease()?;
    let token = account.consumption_token(account_epoch)?.ok_or("ACCOUNT_SESSION_REQUIRED")?;
    let result = state.metered_ai_request(lease, &operation, payload, None, Some(token)).await;
    if account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    result
}

#[tauri::command]
async fn inspect_desktop_bill_archives(app: tauri::AppHandle, archives: Vec<String>, document: Option<load_runtime::BillDocument>) -> Result<serde_json::Value, String> {
    let resources = app.path().resource_dir().map_err(|_| "BILL_ZIP_READER_UNAVAILABLE")?;
    // Text that was already taken from the file needs nothing that recognises pictures.
    let text = document.as_ref().is_some_and(load_runtime::BillDocument::has_text);
    let reader = if text { None } else { bill_reader::ready(&app, &resources).await? };
    tauri::async_runtime::spawn_blocking(move || load_runtime::inspect_bill_archives(&resources, reader, archives, document))
        .await.map_err(|_| "BILL_ZIP_INVALID")?
}

#[tauri::command]
async fn recognize_desktop_ai_bill(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
    directory_epoch: u64,
    account_epoch: u64,
    pages: serde_json::Value,
    rule_version: Option<u64>,
) -> Result<serde_json::Value, String> {
    if !pages.as_array().is_some_and(|pages| (1..=6).contains(&pages.len())) {
        return Err("AI_BILL_FORMAT".into());
    }
    let body = serde_json::json!({"pages": pages, "ruleVersion": rule_version});
    let lease = state.ai_lease()?;
    if lease.0 != directory_epoch || account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    let token = account.consumption_token(account_epoch)?;
    let result = state.metered_ai_request(lease, "bill", Some(body), None, token).await?;
    if account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    Ok(result)
}

#[tauri::command]
async fn review_desktop_bill_archive(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
    directory_epoch: u64,
    account_epoch: u64,
    review: serde_json::Value,
) -> Result<serde_json::Value, String> {
    if review.to_string().len() > 8192 {
        return Err("AI_BILL_TOO_LARGE".into());
    }
    let lease = state.ai_lease()?;
    if lease.0 != directory_epoch || account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    let token=account.consumption_token(account_epoch)?;
    let result = state.metered_ai_request(lease, "bill-archive-review", Some(review), None, token).await?;
    if account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    Ok(result)
}

#[tauri::command]
async fn recognize_desktop_ai_load(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    account: tauri::State<'_, std::sync::Arc<product_account::AccountAccess>>,
    directory_epoch: u64,
    account_epoch: u64,
    headers: Vec<String>,
    rule_version: Option<u64>,
) -> Result<serde_json::Value, String> {
    if !(2..=128).contains(&headers.len())
        || headers.iter().any(|header| header.chars().count() > 160)
        || rule_version == Some(0)
    {
        return Err("AI_LOAD_MAPPING_UNCERTAIN".into());
    }
    let lease = state.ai_lease()?;
    if lease.0 != directory_epoch || account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    let payload = serde_json::json!({"headers": headers, "ruleVersion": rule_version});
    let token=account.consumption_token(account_epoch)?;
    let result = state.metered_ai_request(lease, "load", Some(payload), None, token).await?;
    if account.epoch()? != account_epoch {
        return Err("ACCOUNT_STALE_OPERATION".into());
    }
    Ok(result)
}

#[tauri::command]
async fn read_platform_knowledge(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    store: tauri::State<'_, LocalStorePath>,
    refresh: bool,
) -> Result<Option<serde_json::Value>, String> {
    state.read_platform_knowledge(&store.0, refresh).await
}

#[tauri::command]
async fn read_public_platform_knowledge(
    store: tauri::State<'_, LocalStorePath>,
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    refresh: bool,
) -> Result<Option<serde_json::Value>, String> {
    state.read_public_platform_knowledge(&store.0, refresh).await
}

#[tauri::command]
async fn read_knowledge_image(
    store: tauri::State<'_, LocalStorePath>,
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    article_id: String, article_version: u64, size: String,
) -> Result<tauri::ipc::Response, String> {
    state.read_knowledge_image(&store.0, &article_id, article_version, &size).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn read_models_3d(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.read_models_3d().await
}

#[tauri::command]
async fn read_model_3d_file(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    file: String,
) -> Result<tauri::ipc::Response, String> {
    state.read_model_3d_file(&file).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn read_publication_heads(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.read_publication_heads().await
}

#[tauri::command]
async fn read_desktop_home_info(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
    country_code: String,
) -> Result<serde_json::Value, String> {
    state.read_desktop_home_info(&country_code).await
}

#[tauri::command]
async fn read_map_source(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.read_map_source().await
}

#[tauri::command]
async fn report_map_refused(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.report_map_refused().await
}

#[tauri::command]
async fn read_login_announcement(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.read_login_announcement().await
}

#[tauri::command]
async fn read_platform_contact(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,country_code:String)->Result<serde_json::Value,String>{
 state.read_platform_contact(&country_code).await
}
#[tauri::command]
async fn read_wechat_support(
    state: tauri::State<'_, std::sync::Arc<loopback_access::LoopbackAccess>>,
) -> Result<serde_json::Value, String> {
    state.read_wechat_support().await
}

fn is_wechat_support_url(url: &str) -> bool {
    if url.len() > 512 {
        return false;
    }
    let Some(route) = url.strip_prefix("https://work.weixin.qq.com/") else {
        return false;
    };
    let (path, query) = route.split_once('?').map_or((route, None), |(path, query)| (path, Some(query)));
    let Some(id) = path.strip_prefix("kfid/").or_else(|| path.strip_prefix("kf/")) else {
        return false;
    };
    !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        && query.is_none_or(|query| query.split('&').all(|item| {
            item.split_once('=').is_some_and(|(name, value)| {
                matches!(name, "id" | "enc_scene" | "encScene" | "scene_param")
                    && !value.is_empty()
                    && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.~%+=-".contains(&byte))
            })
        }))
}

#[tauri::command]
fn open_wechat_support(url: String) -> Result<(), String> {
    if !is_wechat_support_url(&url) {
        return Err("WECHAT_SUPPORT_URL_INVALID".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "WECHAT_SUPPORT_BROWSER_OPEN_FAILED".into())
    }
    #[cfg(not(windows))]
    Err("WECHAT_SUPPORT_BROWSER_OPEN_UNAVAILABLE".into())
}

#[test]
fn wechat_support_opener_only_accepts_official_contact_paths() {
    assert!(is_wechat_support_url("https://work.weixin.qq.com/kfid/KfExample_-1"));
    assert!(is_wechat_support_url("https://work.weixin.qq.com/kf/KfExample?enc_scene=scene&scene_param=a%3D1%26b%3D2"));
    for invalid in [
        "http://work.weixin.qq.com/kfid/KfExample",
        "https://work.weixin.qq.com.evil.test/kfid/KfExample",
        "https://work.weixin.qq.com@evil.test/kfid/KfExample",
        "https://work.weixin.qq.com:443/kfid/KfExample",
        "https://work.weixin.qq.com/ca/KfExample",
        "https://work.weixin.qq.com/kfid/KfExample?redirect=evil",
        "https://work.weixin.qq.com/kfid/KfExample#fragment",
        "https://work.weixin.qq.com/kfid/KfExample\n",
    ] {
        assert_eq!(open_wechat_support(invalid.into()).unwrap_err(), "WECHAT_SUPPORT_URL_INVALID");
    }
}

#[tauri::command]
async fn read_proposal_catalog(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,country_code:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 if bundled_catalog_project(&window,sample_project_id.as_deref(),&country_code)?{return state.sample_proposal_catalog(&country_code);}
 state.read_proposal_catalog(&country_code).await
}
#[tauri::command]
async fn loopback_status(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>)->Result<loopback_access::Status,String>{
    let _software_activity = software_update::enter_operation()?;
    let access=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||access.status()).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
async fn loopback_connect(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,jobs:tauri::State<'_,std::sync::Arc<formal_runtime::FormalJobs>>,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,resident:tauri::State<'_,std::sync::Arc<coupled_resident::ResidentJobs>>,analysis:tauri::State<'_,std::sync::Arc<coupling_optimization::AnalysisJobs>>,secret:Option<String>,remember:Option<bool>)->Result<loopback_access::Status,String>{
    let _software_activity = software_update::enter_operation()?;

    jobs.cancel_all()?;resident.cancel_all();analysis.cancel_all();inputs.clear_all();let state=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||state.connect_with_saved(secret,remember.unwrap_or(false))).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
async fn loopback_logout(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,jobs:tauri::State<'_,std::sync::Arc<formal_runtime::FormalJobs>>,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,resident:tauri::State<'_,std::sync::Arc<coupled_resident::ResidentJobs>>,analysis:tauri::State<'_,std::sync::Arc<coupling_optimization::AnalysisJobs>>)->Result<loopback_access::Status,String>{
    let _software_activity = software_update::enter_operation()?;
jobs.cancel_all()?;resident.cancel_all();analysis.cancel_all();inputs.clear_all();let state=state.inner().clone();tauri::async_runtime::spawn_blocking(move||state.logout()).await.map_err(|_|"LOOPBACK_TASK_FAILED")?}

#[tauri::command]
async fn read_data_recognition_plugin(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,project_type:String,refresh:bool)->Result<serde_json::Value,String>{
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.data_recognition_cached(&path,&country,&project_type,refresh)).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_data_recognition_plugin_release(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,release_id:String)->Result<serde_json::Value,String>{
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.data_recognition_release_cached(&path,&country,&release_id)).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_financial_capability(window:tauri::Window,app:tauri::AppHandle,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,refresh:bool,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 let state=state.inner().clone();let path=store.0.clone();let resources=app.path().resource_dir().map_err(|_|"FORMAL_RUNTIME_MISSING")?;tauri::async_runtime::spawn_blocking(move||{let snapshot=if sample{financial_capability::read(&working_draft::open_initialized_database(&path)?,&country)?.ok_or("FINANCIAL_CAPABILITY_NOT_INSTALLED")?}else{state.financial_capability_cached(&path,&country,refresh)?};let manifest=formal_runtime::resident_runtime_manifest(&resources)?;Ok(serde_json::json!({"snapshot":snapshot,"runtimeIdentity":financial_capability::digest(&manifest)?}))}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn bind_financial_capability(window:tauri::Window,app:tauri::AppHandle,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,binding:serde_json::Value,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),binding["countryCode"].as_str().unwrap_or(""))?;
 let state=state.inner().clone();let path=store.0.clone();let resources=app.path().resource_dir().map_err(|_|"FORMAL_RUNTIME_MISSING")?;
 tauri::async_runtime::spawn_blocking(move||{financial_capability::validate_binding_shape(&binding)?;let country=binding["countryCode"].as_str().ok_or("FINANCIAL_CAPABILITY_INVALID")?;let release=binding["reference"]["releaseId"].as_str().ok_or("FINANCIAL_CAPABILITY_INVALID")?;
 if !sample{state.financial_capability_release_cached(&path,country,release)?;}let db=working_draft::open_initialized_database(&path)?;financial_capability::verify_binding(&db,country,&binding)?;
 let mut bound=binding;bound["runtimeIdentity"]=serde_json::json!(financial_capability::digest(&formal_runtime::resident_runtime_manifest(&resources)?)?);Ok(bound)
 }).await.map_err(|_|"FINANCIAL_CAPABILITY_TASK_FAILED")?
}
#[tauri::command]
async fn read_financial_capability_release(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,release_id:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||if sample{financial_capability::read_release(&working_draft::open_initialized_database(&path)?,&country,&release_id)}else{state.financial_capability_release_cached(&path,&country,&release_id)}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_simulation_presets(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,category:String,project_type:String,refresh:bool,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;let state=state.inner().clone();let path=store.0.clone();
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 tauri::async_runtime::spawn_blocking(move||if sample{simulation_presets::read_current(&working_draft::open_initialized_database(&path)?,&country,&category,&project_type)}else{state.simulation_presets_cached(&path,&country,&category,&project_type,refresh)}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_simulation_preset_release(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,category:String,release_id:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;let state=state.inner().clone();let path=store.0.clone();
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 tauri::async_runtime::spawn_blocking(move||if sample{simulation_presets::read_release(&working_draft::open_initialized_database(&path)?,&country,&category,&release_id)}else{state.simulation_preset_release_cached(&path,&country,&category,&release_id)}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_coupled_parameter_suite(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,project_type:String,refresh:bool,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;let state=state.inner().clone();let path=store.0.clone();
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 tauri::async_runtime::spawn_blocking(move||if sample{coupled_parameter_suite::scope(&country,&project_type)?;coupled_parameter_suite::read(&working_draft::open_initialized_database(&path)?,&country,&project_type)}else{state.coupled_parameter_suite_cached(&path,&country,&project_type,refresh)}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_coupled_parameter_suite_release(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,project_type:String,release_id:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;let state=state.inner().clone();let path=store.0.clone();
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 tauri::async_runtime::spawn_blocking(move||if sample{
    let value=coupled_parameter_suite::read_release(&working_draft::open_initialized_database(&path)?,&country,&release_id)?;
    coupled_parameter_suite::validate_pair(&country,&project_type,&value)?;Ok(value)
 }else{state.coupled_parameter_suite_release_cached(&path,&country,&project_type,&release_id)}).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED")?
}
#[tauri::command]
fn cancel_formal_calculation(window:tauri::Window,jobs:tauri::State<'_,std::sync::Arc<formal_runtime::FormalJobs>>,receipts:tauri::State<'_,ProjectReceipts>,resident:tauri::State<'_,std::sync::Arc<coupled_resident::ResidentJobs>>,request_id:Option<String>)->Result<(),String>{
 if request_id.is_none(){receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.cancel(window.label());}
 resident.cancel(window.label(),request_id.as_deref());jobs.cancel(window.label(),request_id.as_deref())
}
#[tauri::command]
async fn execute_coupled_resident(app:tauri::AppHandle,window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,jobs:tauri::State<'_,std::sync::Arc<formal_runtime::FormalJobs>>,resident:tauri::State<'_,std::sync::Arc<coupled_resident::ResidentJobs>>,receipts:tauri::State<'_,ProjectReceipts>,store:tauri::State<'_,LocalStorePath>,action:String,payload:serde_json::Value,project_run_token:Option<String>)->Result<coupled_resident::ResidentReply,String>{
 let trace_started=std::time::Instant::now();let _software_activity=software_update::enter_operation()?;coupled_resident::validate_action(&action,&payload)?;
 let owner=window.label().to_owned();let resident=resident.inner().clone();
 if action=="dispose"||action=="cancel"{return resident.cleanup(&owner,payload["sessionId"].as_str().unwrap(),&action,&payload).map(Into::into);}
 let project=if let Some(token)=&project_run_token{Some(receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.project_for(&owner,token)?)}else{None};
 let sample=sample_project(&window,project.as_deref());
 let access=state.inner().clone();
 if action=="prepare"{
  let validation_started=std::time::Instant::now();let raw=&payload["request"];let original=serde_json::json!({"protocolVersion":1,"operation":"COUPLED_FORMAL_FIRST_YEAR_V1","requestId":raw["requestId"],"payload":raw});formal_runtime::validate_envelope(&original)?;coupled_resident::trace_timing("native_prepare_validation",1,"prepare",serde_json::json!({"wallMs":validation_started.elapsed().as_secs_f64()*1000.}));
  let country=raw["context"]["countryCode"].as_str().ok_or("FORMAL_REQUEST_INVALID")?.to_owned();
  let jobs=jobs.inner().clone();let flag=jobs.begin(&owner,raw["requestId"].as_str().unwrap())?;
  let expected=country.clone();let verifying=access.clone();let capture=original.clone();let path=store.0.clone();
  let project_history=project.is_some();let prepared_project=project.clone();
  let binding_enqueued=std::time::Instant::now();
  let verified=tauri::async_runtime::spawn_blocking(move||{
   let queue_ms=binding_enqueued.elapsed().as_secs_f64()*1000.;let gate_started=std::time::Instant::now();let _gate=verifying.guard()?;let ticket=verifying.project_formal_epoch(&expected,sample,None)?;let gate_ms=gate_started.elapsed().as_secs_f64()*1000.;
   let source_started=std::time::Instant::now();let db=working_draft::open_initialized_database(&path)?;if (if project_history{simulation_presets::verify_bound_project_releases(&db,&capture)}else{simulation_presets::verify_bound_releases(&db,&capture)})?!=expected{return Err("FORMAL_REQUEST_INVALID".into());}let sources_ms=source_started.elapsed().as_secs_f64()*1000.;
   let geometry_started=std::time::Instant::now();let mut bound=capture;formal_runtime::bind_execution_sources(&db,&mut bound)?;
   coupled_resident::trace_timing("native_prepare_binding",1,"prepare",serde_json::json!({"queueMs":queue_ms,"accessMs":gate_ms,"publishedSourcesMs":sources_ms,"bindingMs":geometry_started.elapsed().as_secs_f64()*1000.}));Ok::<_,String>((ticket,bound))
  }).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED".to_owned()).and_then(|v|v);
  let result=match verified{Err(e)=>Err(e),Ok((ticket,bound))=>{
   let resources=app.path().resource_dir().map_err(|_|"FORMAL_RUNTIME_MISSING".to_owned())?;let r=resident.clone();let o=owner.clone();let c=country.clone();let a=payload["adoptionSha256"].as_str().unwrap().to_owned();let f=flag.clone();
   let seed_started=std::time::Instant::now();let seed=if bound["payload"]["models"].as_array().is_some_and(|m|m.len()==1){if let Some(project)=project.as_deref(){receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.saved_first(&owner,project,&bound["payload"])?}else{None}}else{None};coupled_resident::trace_timing("native_prepare_seed",1,"prepare",serde_json::json!({"wallMs":seed_started.elapsed().as_secs_f64()*1000.,"reused":seed.is_some()}));
   let value=tauri::async_runtime::spawn_blocking(move||r.prepare_with_saved(resources,o,project,c,ticket,original,bound,a,f,seed)).await.map_err(|_|"COUPLED_RESIDENT_TASK_FAILED".to_owned()).and_then(|v|v);
   let checked=(||{let _gate=access.guard()?;access.project_formal_epoch(&country,sample,Some(ticket))?;if let Some(project)=&prepared_project{receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.project_active(&owner,project)?;}if !jobs.current(&owner,&flag)?{return Err("FORMAL_CANCELLED".into());}Ok(())})();
   if let Err(e)=checked{resident.cancel(&owner,None);Err(e)}else{value}
  }};
  jobs.finish(&owner,&flag)?;coupled_resident::trace_timing("native_prepare_ready",1,"prepare",serde_json::json!({"wallMs":trace_started.elapsed().as_secs_f64()*1000.,"ready":result.is_ok()}));return result.map(Into::into);
 }
 let session=resident.get(&owner,project.as_deref(),payload["sessionId"].as_str().unwrap())?;
 let access_started=std::time::Instant::now();{let _gate=access.guard()?;access.project_formal_epoch(&session.country,sample,Some(session.ticket))?;}coupled_resident::trace_timing("native_access",payload["generation"].as_u64().unwrap_or(0),&action,serde_json::json!({"wallMs":access_started.elapsed().as_secs_f64()*1000.}));
 if action=="delta"||action=="finance"{jobs.cancel(&owner,None)?;}
 if action=="finance"{let path=store.0.clone();let request=serde_json::json!({"operation":"MODEL_FINANCIAL_STATEMENTS_V1","payload":payload["request"],"financialBinding":payload.get("financialBinding")});if payload.get("financialBinding").is_some(){tauri::async_runtime::spawn_blocking(move||{let db=working_draft::open_initialized_database(&path)?;financial_capability::verify_request(&db,&request)}).await.map_err(|_|"FINANCIAL_CAPABILITY_TASK_FAILED")??;}}
 let s=session.clone();let a=action.clone();let p=payload.clone();let task_enqueued=std::time::Instant::now();
 let outcome=tauri::async_runtime::spawn_blocking(move||{coupled_resident::trace_timing("native_queue",p["generation"].as_u64().unwrap_or(0),&a,serde_json::json!({"waitMs":task_enqueued.elapsed().as_secs_f64()*1000.}));s.execute(&a,&p)}).await.map_err(|_|"COUPLED_RESIDENT_TASK_FAILED".to_owned())??;
 let _gate=access.guard()?;access.project_formal_epoch(&session.country,sample,Some(session.ticket))?;
 session.current_operation(&action,&payload)?;
 if let Some(token)=project_run_token{let mut r=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;r.active(&owner,&token)?;if let Some(record)=outcome.record{r.capture(&owner,&token,record)?;}}
 coupled_resident::trace_timing("native_ready",payload["generation"].as_u64().unwrap_or(0),&action,serde_json::json!({"wallMs":trace_started.elapsed().as_secs_f64()*1000.}));Ok(outcome.value)
}

#[tauri::command]
async fn read_optimization_plugin(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,refresh:bool,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _activity=software_update::enter_operation()?;let access=state.inner().clone();let path=store.0.clone();
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 tauri::async_runtime::spawn_blocking(move||if sample{optimization_plugin::read(&working_draft::open_initialized_database(&path)?,&country)?.ok_or_else(||"OPTIMIZATION_PLUGIN_NOT_INSTALLED".into())}else{access.optimization_plugin_cached(&path,&country,refresh)}).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
async fn execute_coupling_optimization(app:tauri::AppHandle,window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,analysis:tauri::State<'_,std::sync::Arc<coupling_optimization::AnalysisJobs>>,store:tauri::State<'_,LocalStorePath>,action:String,payload:serde_json::Value,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;coupling_optimization::validate(&action,&payload)?;
 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),if action=="open"{payload["countryCode"].as_str().unwrap_or("")}else{"CN"})?;
 let owner=sample_project_id.as_ref().map_or_else(||window.label().to_owned(),|id|format!("{}:{id}",window.label()));let jobs=analysis.inner().clone();let access=state.inner().clone();
 if action=="dispose"{return jobs.dispose(&owner,payload["sessionId"].as_str().unwrap());}
 if action=="open"{
  let country=payload["countryCode"].as_str().unwrap().to_owned();let ticket={let _guard=access.guard()?;access.project_formal_epoch(&country,sample,None)?};
  let release=payload["pluginReleaseId"].as_str().unwrap().to_owned();let sha=payload["pluginSha256"].as_str().unwrap().to_owned();let path=store.0.clone();let c=country.clone();let r=release.clone();let h=sha.clone();
  tauri::async_runtime::spawn_blocking(move||{let db=rusqlite::Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_|"OPTIMIZATION_SOURCE_UNAVAILABLE")?;optimization_plugin::verify_active(&db,&c,&r,&h,None)}).await.map_err(|_|"OPTIMIZATION_TASK_FAILED")??;
  let resources=app.path().resource_dir().map_err(|_|"FORMAL_RUNTIME_MISSING")?;let j=jobs.clone();let o=owner.clone();let c=country.clone();
  let value=tauri::async_runtime::spawn_blocking(move||j.open(&resources,&o,&c,ticket,&release,&sha)).await.map_err(|_|"OPTIMIZATION_TASK_FAILED")??;
  let check=(||{let _guard=access.guard()?;access.project_formal_epoch(&country,sample,Some(ticket))?;Ok::<_,String>(())})();
  if let Err(e)=check{let _=jobs.dispose(&owner,value["sessionId"].as_str().unwrap());return Err(e);}return Ok(value);
 }
 let session=jobs.get(&owner,payload["sessionId"].as_str().unwrap())?;{let _guard=access.guard()?;access.project_formal_epoch(&session.country,sample,Some(session.ticket))?;}
 let operation=if action=="physical"{"COUPLED_FORMAL_FIRST_YEAR_V1"}else{"MODEL_FINANCIAL_STATEMENTS_V1"};
 let mut envelope=serde_json::json!({"protocolVersion":1,"operation":operation,"requestId":payload["request"]["requestId"],"payload":payload["request"]});
 if action=="finance"{if let Some(b)=payload.get("financialBinding"){envelope["financialBinding"]=b.clone();}}
 formal_runtime::validate_envelope(&envelope)?;if envelope["payload"]["context"]["countryCode"]!=session.country{return Err("OPTIMIZATION_SCOPE_INVALID".into());}
 let path=store.0.clone();let country=session.country.clone();let physical=action=="physical";
 let release=session.plugin_release.clone();let sha=session.plugin_sha.clone();
 let bound=tauri::async_runtime::spawn_blocking(move||{let db=rusqlite::Connection::open_with_flags(&path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY|rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|_|"OPTIMIZATION_SOURCE_UNAVAILABLE")?;db.busy_timeout(std::time::Duration::from_secs(5)).map_err(|_|"OPTIMIZATION_SOURCE_UNAVAILABLE")?;
  optimization_plugin::verify_active(&db,&country,&release,&sha,if physical{Some(&envelope["payload"]["models"])}else{None})?;
  if physical{if simulation_presets::verify_bound_project_releases(&db,&envelope)?!=country{return Err("FORMAL_REQUEST_INVALID".into());}formal_runtime::bind_execution_sources(&db,&mut envelope)?;}
  else{financial_capability::verify_request(&db,&envelope)?;}
  Ok::<_,String>(envelope)
 }).await.map_err(|_|"OPTIMIZATION_BINDING_FAILED")??;
 let mut p=payload;p["request"]=bound["payload"].clone();let g=p["generation"].as_u64().unwrap();let s=session.clone();
 let value=tauri::async_runtime::spawn_blocking(move||s.execute(&action,&p)).await.map_err(|_|"OPTIMIZATION_TASK_FAILED")??;
 {let _guard=access.guard()?;access.project_formal_epoch(&session.country,sample,Some(session.ticket))?;}session.current(g)?;
 let path=store.0.clone();let s=session.clone();tauri::async_runtime::spawn_blocking(move||{let db=rusqlite::Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_|"OPTIMIZATION_SOURCE_UNAVAILABLE")?;optimization_plugin::verify_active(&db,&s.country,&s.plugin_release,&s.plugin_sha,None)}).await.map_err(|_|"OPTIMIZATION_TASK_FAILED")??;Ok(value)
}

#[tauri::command]
async fn calculate_formal_simulation(app:tauri::AppHandle,window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,jobs:tauri::State<'_,std::sync::Arc<formal_runtime::FormalJobs>>,receipts:tauri::State<'_,ProjectReceipts>,store:tauri::State<'_,LocalStorePath>,request:serde_json::Value,project_run_token:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;
 formal_runtime::validate_envelope(&request)?;
 let original=request.clone();
 let project=if let Some(token)=&project_run_token{Some(receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.project_for(window.label(),token)?)}else{None}; let sample=sample_project(&window,project.as_deref());
 let country=if request["operation"]=="CABLE_LOSS_REFERENCE_V1"{request["payload"]["profile"]["countryCode"].as_str()}else{request["payload"]["context"]["countryCode"].as_str()}.ok_or("FORMAL_REQUEST_INVALID")?.to_owned();
 let jobs=jobs.inner().clone();let owner=window.label().to_owned();let flag=jobs.begin(&owner,request["requestId"].as_str().unwrap())?;
 let access=state.inner().clone();let verifying=access.clone();let path=store.0.clone();let capture=request.clone();let expected_country=country.clone();let project_history=project_run_token.is_some();
 let verified=tauri::async_runtime::spawn_blocking(move||{
  let _gate=verifying.guard()?;let ticket=verifying.project_formal_epoch(&expected_country,sample,None)?;
  let db=working_draft::open_initialized_database(&path)?;
  if (if project_history{simulation_presets::verify_bound_project_releases(&db,&capture)}else{simulation_presets::verify_bound_releases(&db,&capture)})?!=expected_country{return Err("FORMAL_REQUEST_INVALID".to_owned());}
  let mut bound=capture;formal_runtime::bind_execution_sources(&db,&mut bound)?;
  Ok((ticket,bound))
 }).await.map_err(|_|"FORMAL_CATALOG_TASK_FAILED".to_owned()).and_then(|value|value);
 let (ticket,request)=match verified{Ok(value)=>value,Err(error)=>{jobs.finish(&owner,&flag)?;return Err(error);}};
 let resources=match app.path().resource_dir(){Ok(path)=>path,Err(_)=>{jobs.finish(&owner,&flag)?;return Err("FORMAL_RUNTIME_MISSING".into());}};
 if let Some(token)=project_run_token {
  let record=formal_runtime::compute_started_record(resources,original,request,jobs,owner.clone(),flag).await?;
  let _gate=access.guard()?;access.project_formal_epoch(&country,sample,Some(ticket))?;
  let result=record.result().clone();receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.capture(&owner,&token,record)?;Ok(result)
 }else{
  let result=formal_runtime::compute_started(resources,request,jobs,owner,flag).await?;
  let _gate=access.guard()?;access.project_formal_epoch(&country,sample,Some(ticket))?;Ok(result)
 }
}

#[tauri::command]
async fn read_load_policy(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String)->Result<load_policy::CurrentPolicy,String>{
    let _software_activity = software_update::enter_operation()?;

    let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.load_policy_cached(&path,&country,false)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}

#[tauri::command]
async fn read_calculation_rules(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country_code:String)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

    let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.calculation_rules_cached(&path,&country_code)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}

#[tauri::command]
async fn read_device_templates(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,country_code:String)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;
    let state=state.inner().clone();tauri::async_runtime::spawn_blocking(move||state.device_templates(&country_code)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}

struct LocalStorePath(PathBuf);
fn sample_project(window: &tauri::Window, id: Option<&str>) -> bool {
    window.try_state::<bundled_projects::Access>()
        .is_some_and(|samples| id.is_some_and(|id| samples.includes(id)))
}
fn bundled_catalog_project(window: &tauri::Window, id: Option<&str>, country: &str) -> Result<bool, String> {
    match id {
        None => Ok(false),
        Some(id) if country == "CN" && sample_project(window, Some(id)) => Ok(true),
        Some(_) => Err("PROJECT_SAMPLE_SCOPE_INVALID".into()),
    }
}

#[tauri::command]
async fn execute_project_coupling_input(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,receipts:tauri::State<'_,ProjectReceipts>,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,payload:serde_json::Value)->Result<serde_json::Value,String>{
 let _activity=software_update::enter_operation()?;project_coupling::validate_input_transport(&payload)?;
 let owner=window.label().to_owned();let client=payload["clientId"].as_str().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;let id=payload["inputOwnerId"].as_str().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;
 if payload["action"]=="dispose"{inputs.dispose(&owner,client,id);return Ok(serde_json::Value::Null)}
 let sequence=payload["sequence"].as_u64().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;let project=payload["projectId"].as_str().ok_or("PROJECT_INPUT_REQUEST_INVALID")?;
 let sample=sample_project(&window,Some(project));
 let access=state.inner().clone();let epoch={let _gate=access.guard()?;access.project_formal_epoch("CN",sample,None)?};
 let ticket=if payload["action"]=="adopt-opened"{inputs.reserve_opened(&owner,client,id,sequence,project,"CN",epoch,payload["openedToken"].as_str().ok_or("PROJECT_INPUT_REQUEST_INVALID")?)?}else{inputs.reserve(&owner,client,id,sequence,project,"CN",epoch,payload["action"]=="prepare")?};
 let path=store.0.clone();let receipts=receipts.inner().clone();
 tauri::async_runtime::spawn_blocking(move||{let _gate=access.guard()?;access.project_formal_epoch("CN",sample,Some(epoch))?;let mut db=working_draft::open_initialized_database(&path)?;let value=project_coupling::save_bound_input(&mut db,&receipts,&owner,&ticket,&payload)?;access.project_formal_epoch("CN",sample,Some(epoch))?;ticket.check()?;Ok(value)}).await.map_err(|_|"PROJECT_INPUT_TASK_FAILED".to_owned())?
}

type ProjectReceipts=std::sync::Arc<std::sync::Mutex<project_calculation_receipts::ProjectCalculationReceipts>>;
#[tauri::command]
fn list_project_meter_scopes(store:tauri::State<'_,LocalStorePath>,project_id:String)->Result<Vec<project_meter_scope::MeterScope>,String>{
 project_meter_scope::list(&working_draft::open_initialized_database(&store.0)?,&project_id)
}
#[tauri::command]
fn read_project_factory_scope(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String)->Result<Option<project_factory_scope::FactoryScope>,String>{
 let _gate=state.guard()?;state.project_session()?;
 project_factory_scope::get(&working_draft::open_initialized_database(&store.0)?,&project_id)
}
#[tauri::command]
fn ensure_project_factory_scope(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String,expected_revision:i64)->Result<project_factory_scope::FactoryScope,String>{
 let _activity=software_update::enter_operation()?;let _gate=state.guard()?;state.project_session()?;
 project_factory_scope::ensure(&mut working_draft::open_initialized_database(&store.0)?,&project_id,expected_revision)
}
#[tauri::command]
async fn read_project_factory_workspace(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String,workspace_id:String,page:String,include_partition:Option<bool>)->Result<serde_json::Value,String>{
 let login=state.project_session()?;let path=store.0.clone();
 let value=tauri::async_runtime::spawn_blocking(move||{
  let db=working_draft::open_initialized_database(&path)?;
  if !project_factory_scope::get(&db,&project_id)?.is_some_and(|s|s.workspace_id==workspace_id){return Err("PROJECT_FACTORY_NOT_IN_PROJECT".into())}
  project_meter_scope::read_owned(&db,&workspace_id,&page,include_partition.unwrap_or(false))
 }).await.map_err(|_|"PROJECT_FACTORY_READ_FAILED".to_owned())??;
 if state.project_session()?!=login{return Err("PROJECT_SIGN_IN_REQUIRED".into())}Ok(value)
}
#[tauri::command]
fn add_project_meter_scope(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String,number:Option<String>,first_number:Option<String>,setup:Option<project_meter_scope::MeterSetup>)->Result<Vec<project_meter_scope::MeterScope>,String>{
 let _activity=software_update::enter_operation()?;let _gate=state.guard()?;state.project_session()?;
 project_meter_scope::add(&mut working_draft::open_initialized_database(&store.0)?,&project_id,number.as_deref(),first_number.as_deref(),setup)
}
#[tauri::command]
fn remove_project_meter_scope(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String,workspace_id:String)->Result<Vec<project_meter_scope::MeterScope>,String>{
 let _activity=software_update::enter_operation()?;let _gate=state.guard()?;state.project_session()?;
 project_meter_scope::remove(&mut working_draft::open_initialized_database(&store.0)?,&project_id,&workspace_id)
}
#[tauri::command]
async fn read_project_meter_scope(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,project_id:String,workspace_id:String,page:String,include_partition:Option<bool>)->Result<serde_json::Value,String>{
 let sample=project_id==workspace_id&&sample_project(&window,Some(&project_id));
 let login=if sample{None}else{Some(state.project_session()?)};let path=store.0.clone();
 let value=tauri::async_runtime::spawn_blocking(move||project_meter_scope::read(&working_draft::open_initialized_database(&path)?,&project_id,&workspace_id,&page,include_partition.unwrap_or(false))).await.map_err(|_|"PROJECT_METER_READ_FAILED".to_owned())??;
 if let Some(login)=login{if state.project_session()?!=login{return Err("PROJECT_SIGN_IN_REQUIRED".into());}}
 Ok(value)
}
#[tauri::command]
fn remove_project_coupling(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,receipts:tauri::State<'_,ProjectReceipts>,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,project_id:String,expected_revision:i64)->Result<project_coupling::RemovalReceipt,String>{
 let _activity=software_update::enter_operation()?;
 let mut db=working_draft::open_initialized_database(&store.0)?;
 let _gate=state.guard()?;
 state.project_session()?;
 let mut records=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;
 let removed=project_coupling::remove_project(&mut db,&project_id,expected_revision)?;
 records.cancel(window.label());inputs.clear(window.label());
 Ok(removed)
}
#[tauri::command]
async fn open_project_coupling(window:tauri::Window,store:tauri::State<'_,LocalStorePath>,receipts:tauri::State<'_,ProjectReceipts>,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,project_id:String,view:Option<String>,read_token:Option<String>,transport:Option<String>,record_scope:Option<String>)->Result<serde_json::Value,String>{
 let _activity=software_update::enter_operation()?;let started=std::time::Instant::now();
 let sample=sample_project(&window,Some(&project_id));
 let login=if sample{None}else{Some(state.project_session()?)};
 let reply=async {
 if uuid::Uuid::parse_str(&project_id).is_err(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
 if transport.as_deref().is_some_and(|v|!matches!(v,"HEAD"|"INPUT"|"SHARED"))||transport.is_some()&&view.as_deref()!=Some("METRICS"){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
 if record_scope.as_deref().is_some_and(|s|!matches!(s,"ALL"|"ACTUAL"|"PV"|"WIND"|"STORAGE"|"CHARGING"|"DIESEL"))||record_scope.is_some()&&!matches!(view.as_deref(),Some("FINANCE"|"ANALYSIS")){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
 if transport.as_deref()==Some("HEAD"){if read_token.is_some(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}let path=store.0.clone();return tauri::async_runtime::spawn_blocking(move||project_payload_store::open_head(&working_draft::open_initialized_database(&path)?,&project_id)).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())?;}
 if transport.as_deref()==Some("INPUT"){if read_token.is_some(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}let path=store.0.clone();return tauri::async_runtime::spawn_blocking(move||project_payload_store::open_input(&working_draft::open_initialized_database(&path)?,&project_id)).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())?;}
 let shared_transport=transport.as_deref()==Some("SHARED");
 let owner=window.label().to_owned();let records=receipts.inner().clone();let path=store.0.clone();
 match view.as_deref(){
  Some("RECEIPT")=>{
   if read_token.is_some(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
   // Read-only qualification. Never begin/publish an opening or clear input/read owners.
   tauri::async_runtime::spawn_blocking(move||{
    let db=working_draft::open_initialized_database(&path)?;
    let opened=project_coupling::open_project(&db,&project_id)?;
    let qualified=project_calculation_receipts::ProjectCalculationReceipts::prepare_opened("receipt-check",opened)?;
    project_coupling::verify_opened_source(&db,qualified.source())?;
    project_calculation_receipts::current_saved_receipt(qualified.source())
   }).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())?
  },
  Some("RELEASE")=>{let token=read_token.as_deref().ok_or("PROJECT_WORKSPACE_REQUEST_INVALID")?;records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.release_opened(&owner,&project_id,token)?;Ok(serde_json::json!({"released":true}))},
  Some("FINANCE"|"ANALYSIS")=>{
   let page=view.clone().unwrap();let token=read_token.ok_or("PROJECT_WORKSPACE_REQUEST_INVALID")?;
   let owned={let guard=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;guard.owned_saved_read(&owner,&project_id,&token)?};
   let value=tauri::async_runtime::spawn_blocking(move||{let db=working_draft::open_initialized_database(&path)?;let value=project_coupling::read_saved_partition_owned(&db,&owned,&page,record_scope.as_deref().unwrap_or("ALL"))?;let wire=project_payload_store::wire_value(&db,&value,"PROJECT_PARTITION_WIRE_V1")?;project_coupling::verify_opened_source_checked(&db,owned.source(),owned.draft_source())?;Ok::<_,String>(wire)}).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())??;
   records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.opened_read(&owner,&project_id,&token)?;Ok(value)
  },
  Some("COMPLETE")=>{
   let token=read_token.ok_or("PROJECT_WORKSPACE_REQUEST_INVALID")?;
   let (opened,source)={let guard=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;(guard.opened_read(&owner,&project_id,&token)?,guard.opened_draft_source(&owner,&project_id,&token)?)};
   let value=tauri::async_runtime::spawn_blocking(move||{let db=working_draft::open_initialized_database(&path)?;project_coupling::verify_opened_source_checked(&db,&opened,source.as_ref())?;
    if opened.get("_fastRead").is_some(){let project=opened["draft"]["projectId"].as_str().ok_or("PROJECT_ARCHIVE_CORRUPT")?;let complete=project_coupling::open_project(&db,project)?;let qualified=project_calculation_receipts::ProjectCalculationReceipts::prepare_opened("complete-check",complete)?;project_coupling::verify_opened_source(&db,qualified.source())?;if qualified.source()["archiveSha256"]!=opened["archiveSha256"]||qualified.source()["draft"]["revision"]!=opened["draft"]["revision"]{return Err("PROJECT_SAVED_READ_STALE".into());}Ok::<_,String>(qualified.source().clone())}else{Ok::<_,String>((*opened).clone())}}).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())??;
   records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.opened_read(&owner,&project_id,&token)?;
   coupled_resident::trace_timing("saved_native_ready",0,"COMPLETE",serde_json::json!({"wallMs":started.elapsed().as_secs_f64()*1000.}));Ok(value)
  },
  Some("METRICS")=>{
   if read_token.is_some(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
   inputs.clear(&owner);let input_epoch=(||{let _gate=state.guard()?;state.project_formal_epoch("CN",sample,None)})().ok();
   let token=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.begin_open(&owner);let read_id=token.clone();
   let (prepared,input,wire)=tauri::async_runtime::spawn_blocking(move||{let db=working_draft::open_initialized_database(&path)?;let(opened,checked)=project_coupling::open_project_metrics_owned(&db,&project_id)?;let mut prepared=project_calculation_receipts::ProjectCalculationReceipts::prepare_opened(&read_id,opened)?;
    if let Some(row)=checked.as_ref(){prepared.bind_draft_source(row)?;}
    let input=match(input_epoch,checked){(Some(epoch),Some(row))=>project_coupling::prepare_owned_opened_input(row,epoch)?,(Some(epoch),None)=>project_coupling::prepare_opened_input(&db,prepared.source(),epoch)?,_=>None};project_coupling::verify_opened_source_checked(&db,prepared.source(),prepared.draft_source())?;let wire=if shared_transport{Some({let h=working_draft::stored_draft_header(&db,&project_id)?.ok_or("PROJECT_WORKSPACE_REQUIRED")?;
     if prepared.source()["draft"]["revision"]!=h.revision{return Err("PROJECT_SAVED_READ_STALE".into());}
     project_payload_store::wire_stored_draft(&db,&project_id,h.revision,&h.body_sha256,prepared.draft_content())?})}else{None};Ok::<_,String>((prepared,input,wire))}).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())??;
   let input=input_epoch.zip(input);
   // A bound save acquires the session gate before the receipts registry.
   let gate=input.as_ref().and_then(|_|state.guard().ok());
   let mut guard=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;let mut value=guard.publish_opened(&owner,&token,prepared)?;if let Some(wire)=wire{value["draft"].as_object_mut().ok_or("PROJECT_ARCHIVE_CORRUPT")?.remove("content");value["draft"]["contentWire"]=wire;}
   if let (Some(_),Some((epoch,input)))=(gate.as_ref(),input){if state.project_formal_epoch("CN",sample,Some(epoch)).is_ok(){value["openedInput"]=inputs.publish_opened(&owner,input)?;}}
   drop(guard);drop(gate);
   coupled_resident::trace_timing("saved_native_ready",0,"METRICS",serde_json::json!({"wallMs":started.elapsed().as_secs_f64()*1000.}));Ok(value)
  },
  None=>{
   if read_token.is_some(){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
   let token=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?.begin_open(&owner);
   let opened=tauri::async_runtime::spawn_blocking(move||project_coupling::open_project(&working_draft::open_initialized_database(&path)?,&project_id)).await.map_err(|_|"PROJECT_SAVED_READ_FAILED".to_owned())??;
   let mut guard=records.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;guard.opening_current(&owner,&token)?;guard.register_opened_first(&owner,&opened)?;Ok(opened)
  },
  _=>Err("PROJECT_WORKSPACE_REQUEST_INVALID".into())
 }
 }.await;
 if let Some(login)=login{if state.project_session()?!=login{return Err("PROJECT_SIGN_IN_REQUIRED".into());}}
 reply
}
#[tauri::command]
async fn begin_project_coupling_run(window:tauri::Window,store:tauri::State<'_,LocalStorePath>,receipts:tauri::State<'_,ProjectReceipts>,project_id:String,expected_revision:i64,content:DraftContent)->Result<serde_json::Value,String>{
 let _activity=software_update::enter_operation()?;
 let owner=window.label().to_owned();let path=store.0.clone();let receipts=receipts.inner().clone();
 tauri::async_runtime::spawn_blocking(move||{
  let db=working_draft::open_initialized_database(&path)?;let mut records=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;
  project_coupling::begin_run(&db,&mut records,&owner,&project_id,expected_revision,&content)
 }).await.map_err(|_|"PROJECT_RUN_UNAVAILABLE".to_owned())?
}
#[tauri::command]
async fn save_project_coupling(window:tauri::Window,store:tauri::State<'_,LocalStorePath>,receipts:tauri::State<'_,ProjectReceipts>,project_id:String,expected_revision:i64,content:DraftContent,inputs:tauri::State<'_,std::sync::Arc<project_coupling::InputRegistry>>,calculation_receipt:Option<project_coupling::CalculationSave>)->Result<project_coupling::SaveReceipt,String>{
 let _activity=software_update::enter_operation()?;let owner=window.label().to_owned();let path=store.0.clone();let receipts=receipts.inner().clone();let inputs=inputs.inner().clone();
 tauri::async_runtime::spawn_blocking(move||{
   let save_clock=std::time::Instant::now();
  let mut db=working_draft::open_initialized_database(&path)?;
  let prepared={let records=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;project_coupling::prepare_record(&db,&records,&owner,&project_id,expected_revision,&content,calculation_receipt.as_ref())?};
   let prepare_ms=save_clock.elapsed().as_secs_f64()*1000.;
  let packed=prepared.pack(&db)?;
   let pack_ms=save_clock.elapsed().as_secs_f64()*1000.;
  let result={let mut records=receipts.lock().map_err(|_|"PROJECT_RUN_UNAVAILABLE")?;project_coupling::save_prepared_record(&mut db,&mut records,&owner,&project_id,expected_revision,&content,packed)};
   let persist_ms=save_clock.elapsed().as_secs_f64()*1000.;
  if let Ok(receipt)=&result{let fingerprint=project_coupling::input_fingerprint(&content)?;if let Some(head)=working_draft::stored_draft_header(&db,&receipt.project_id)?{if head.revision==receipt.draft_revision&&head.logical_sha256==fingerprint{inputs.reconcile(&owner,&receipt.project_id,receipt.draft_revision,&fingerprint,&head.body_sha256);}}}
   coupled_resident::trace_timing("archive_save",0,"native_save_total",serde_json::json!({"prepareMs":prepare_ms,"packMs":pack_ms-prepare_ms,"persistMs":persist_ms-pack_ms,"reconcileMs":save_clock.elapsed().as_secs_f64()*1000.-persist_ms,"totalMs":save_clock.elapsed().as_secs_f64()*1000.}));result
  }).await.map_err(|_|"PROJECT_SAVE_FAILED".to_owned())?
}
#[tauri::command]
async fn read_catalog_update_state(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,scope:ContentScope)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let state=state.inner().clone();let path=store.0.clone();
 tauri::async_runtime::spawn_blocking(move||state.update_bootstrap(&path,&scope)).await.map_err(|_|"CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn query_catalog(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,scope:ContentScope,query:catalog_query_cache::Query,local_only:Option<bool>)->Result<catalog_query_cache::Entry,String>{
    let _software_activity = software_update::enter_operation()?;

 let state=state.inner().clone();let path=store.0.clone();
 let mut timing=price_read_timing::Trace::start(price_read_timing::operation(&query.catalog_type,false));
 tauri::async_runtime::spawn_blocking(move||{timing.begin(price_read_timing::Stage::Normalize);let result=if local_only.unwrap_or(false){state.query_catalog_local(&path,&scope,&query)}else{state.query_catalog_profiled(&path,&scope,&query,&mut timing)};timing.finish(result.is_ok());result}).await.map_err(|_|"CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn check_catalog_updates(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,scope:ContentScope,session_epoch:u64)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let state=state.inner().clone();let path=store.0.clone();
 tauri::async_runtime::spawn_blocking(move||state.check_updates(&path,&scope,session_epoch)).await.map_err(|_|"CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn apply_catalog_updates(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,scope:ContentScope,session_epoch:u64,target_package_id:String)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let state=state.inner().clone();let path=store.0.clone();
 tauri::async_runtime::spawn_blocking(move||state.apply_all_updates(&path,&scope,session_epoch,&target_package_id)).await.map_err(|_|"CATALOG_TASK_FAILED")?
}
#[tauri::command]
async fn read_spot_library(app:tauri::AppHandle,access:tauri::State<'_,CatalogAccess>,store:tauri::State<'_,LocalStorePath>,request:spot_price::LibraryRequest)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let access=CatalogAccess(access.0.clone());let path=store.0.clone();
 tauri::async_runtime::spawn_blocking(move||{
  if request.source=="platform" {
   #[cfg(any(feature="loopback-acceptance",feature="product-https"))] {let state=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();state.spot_library(&path,&request)}
   #[cfg(not(any(feature="loopback-acceptance",feature="product-https")))] {let mut scope=request.scope.as_ref().ok_or("SPOT_SCOPE_REQUIRED")?.clone();scope.feature_codes=vec!["REALTIME_TARIFF".into()];access.require(&scope,"READ")?;let db=working_draft::open_initialized_database(&path)?;spot_price::read_local_library(&db,&request)}
  }else{let db=working_draft::open_initialized_database(&path)?;spot_price::read_local_library(&db,&request)}
 }).await.map_err(|_|"SPOT_TASK_FAILED")?
}
#[tauri::command]
async fn refresh_spot_library(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,request:spot_price::LibraryRequest)->Result<bool,String>{
    let _software_activity = software_update::enter_operation()?;

 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.refresh_spot_library(&path,&request)).await.map_err(|_|"SPOT_TASK_FAILED")?
}
#[tauri::command]
async fn import_personal_spot(app:tauri::AppHandle,store:tauri::State<'_,LocalStorePath>,metadata:serde_json::Value,file_base64:String)->Result<String,String>{
    let _software_activity = software_update::enter_operation()?;

 let path=store.0.clone();let resources=app.path().resource_dir().map_err(|_|"SPOT_RUNTIME_MISSING")?;
 tauri::async_runtime::spawn_blocking(move||{let mut db=working_draft::open_initialized_database(&path)?;spot_price::import_personal_file(&mut db,&resources,&metadata,&file_base64)}).await.map_err(|_|"SPOT_TASK_FAILED")?
}
#[tauri::command]
async fn preview_project_spot(app:tauri::AppHandle,file_base64:String,unit:String,period:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity=software_update::enter_operation()?;
    let resources=app.path().resource_dir().map_err(|_|"SPOT_RUNTIME_MISSING")?;
    tauri::async_runtime::spawn_blocking(move||spot_price::preview_project_file(&resources,&file_base64,&unit,&period)).await.map_err(|_|"SPOT_TASK_FAILED")?
}
#[tauri::command]
async fn list_load_configurations(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 if bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?{return state.sample_load_configuration(&country,"configurations",None);}
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.load_configurations_cached(&path,&country,false)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
async fn read_load_calendar_preset(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,year:u16,sample_project_id:Option<String>)->Result<Option<load_policy::ProductionCalendar>,String>{
    let _software_activity = software_update::enter_operation()?;

 if bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?{return load_policy::parse_calendar_preset(&state.sample_load_configuration(&country,"calendar",Some(year))?,&country,year);}
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.load_calendar_cached(&path,&country,year,false)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
fn list_personal_load_configurations(store:tauri::State<'_,LocalStorePath>,country:String)->Result<Vec<load_configurations::PersonalConfiguration>,String>{
    let _software_activity = software_update::enter_operation()?;

 load_configurations::list(&working_draft::open_initialized_database(&store.0)?,&country)
}
#[tauri::command]
fn save_personal_load_configuration(store:tauri::State<'_,LocalStorePath>,country:String,id:Option<String>,expected_revision:Option<i64>,name:String,current:serde_json::Value)->Result<load_configurations::PersonalConfiguration,String>{
    let _software_activity = software_update::enter_operation()?;

 load_configurations::save(&mut working_draft::open_initialized_database(&store.0)?,&country,id.as_deref(),expected_revision,&name,&current)
}
#[tauri::command]
fn delete_personal_load_configuration(store:tauri::State<'_,LocalStorePath>,country:String,id:String,expected_revision:i64)->Result<(),String>{
    let _software_activity = software_update::enter_operation()?;

 load_configurations::delete(&mut working_draft::open_initialized_database(&store.0)?,&country,&id,expected_revision)
}
#[tauri::command]
fn set_load_configuration_default(store:tauri::State<'_,LocalStorePath>,country:String,name:String,current:serde_json::Value)->Result<(),String>{
    let _software_activity = software_update::enter_operation()?;

 load_configurations::select_default(&mut working_draft::open_initialized_database(&store.0)?,&country,&name,&current)
}
#[tauri::command]
async fn read_load_configuration_default(window:tauri::Window,store:tauri::State<'_,LocalStorePath>,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,country:String,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?;
 let local=if sample{None}else{load_configurations::default(&working_draft::open_initialized_database(&store.0)?,&country)?};
 if let Some(local)=local{return Ok(local);}
 let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||{
  let catalog=if sample{state.sample_load_configuration(&country,"configurations",None)?}else{state.load_configurations_cached(&path,&country,false)?};
  if let Some(id)=catalog["systemDefaultId"].as_str(){
   let row=catalog["items"].as_array().unwrap().iter().find(|row|row["policyId"]==id).ok_or("LOAD_POLICY_RESPONSE_INVALID")?;
   return Ok(serde_json::json!({"name":row["name"],"current":row["current"]}));
  }
  let current=if sample{load_policy::parse_current(&state.sample_load_configuration(&country,"current",None)?,&country)?}else{state.load_policy_cached(&path,&country,false)?};
  Ok(serde_json::json!({"name":"","current":current}))
 }).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}
#[tauri::command]
async fn preview_load_configuration(app:tauri::AppHandle,store:tauri::State<'_,LocalStorePath>,request:load_configurations::ConfigurationRequest)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

 let resources=app.path().resource_dir().map_err(|e|e.to_string())?;load_configurations::execute_with_cache(resources,store.0.clone(),request).await
}
#[tauri::command]
async fn scene_pv_preview(app:tauri::AppHandle,request:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity=software_update::enter_operation()?;
    let resources=app.path().resource_dir().map_err(|_|"PV_RUNTIME_MISSING")?;
    pv_runtime::compute(resources,request).await
}
#[tauri::command]
async fn scene_wind_preview(app:tauri::AppHandle,request:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity=software_update::enter_operation()?;
    let resources=app.path().resource_dir().map_err(|_|"WIND_RUNTIME_MISSING")?;
    wind_runtime::compute(resources,request).await
}
#[tauri::command]
async fn compute_storage_scene_sizing(app:tauri::AppHandle,request:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity=software_update::enter_operation()?;
    let resources=app.path().resource_dir().map_err(|_|"STORAGE_RUNTIME_MISSING")?;
    storage_runtime::compute(resources,request).await
}
#[tauri::command]
async fn compute_storage_window_budget(app:tauri::AppHandle,request:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity=software_update::enter_operation()?;
    let resources=app.path().resource_dir().map_err(|_|"STORAGE_RUNTIME_MISSING")?;
    storage_runtime::compute_estimate(resources,request).await
}
#[tauri::command]
async fn fetch_meter_load_tou(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,request:serde_json::Value)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;

    let state=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||state.fetch_load_tou(&request)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?
}

#[cfg(test)]
mod meter_load_result_workflow_tests {
    use super::*;
    use load_project::{MeterLoadResultStatus, MeterLoadState, result_tests};
    use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
    fn month_request()->load_policy::PublishedLoadInitializationRequest {
        let fixture:serde_json::Value=serde_json::from_str(include_str!("../../../../tests/fixtures/load-policy-boundary.json")).unwrap();
        let current=load_policy::parse_current(&fixture["currents"][1],"CN").unwrap();
        let mut defaults=current.default_parameters.unwrap();
        defaults.monthly_profile=Some(load_policy::MonthlyProfile{profile_id:"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1".into(),base_ratios_percent:["85","70","95","100","105","110","115","115","110","100","95","100"].map(str::to_string).to_vec(),new_project_random_amplitude_percent:None});
        load_policy::PublishedLoadInitializationRequest{operation_id:uuid::Uuid::new_v4().to_string(),country_code:"CN".into(),policy_snapshot:current.policy_snapshot.unwrap(),default_parameters:defaults}
    }
    #[test]
    fn percentage_capture_actual_plugin_is_atomic_reopen_retry_and_meter_morning_are_exact(){
        let root=PathBuf::from(std::env::var("YHC_LOAD_CONFIGURATION_RESOURCES").unwrap());
        let path=std::env::temp_dir().join(format!("yhc-percentage-capture-{}.sqlite3",uuid::Uuid::new_v4()));
        drop(working_draft::open_database(&path).unwrap());let mut request=month_request();
        request.default_parameters.monthly_profile.as_mut().unwrap().base_ratios_percent=vec!["90".into();12];
        request.default_parameters.monthly_profile.as_mut().unwrap().new_project_random_amplitude_percent=Some(vec!["10".into();12]);
        request.default_parameters.production_schedule.non_production_load_ratio="0".into();
        request.default_parameters.production_settings=Some(serde_json::json!({"shiftType":"白班","restLoadRatio":"0.7","weekendRatio":"0.6","statutoryHolidayRatio":"0.3","statutoryHolidayEnabled":true,"weeklyRestType":"双休","shifts":[{"id":"morning","enabled":true,"startHour":8,"endHour":12,"baseLoadRatioPercent":"105","newProjectRandomAmplitudePercent":"0"},{"id":"afternoon","enabled":true,"startHour":13,"endHour":18,"baseLoadRatioPercent":"100","newProjectRandomAmplitudePercent":"10"},{"id":"evening","enabled":false,"startHour":19,"endHour":23,"baseLoadRatioPercent":"80","newProjectRandomAmplitudePercent":"10"},{"id":"night","enabled":false,"startHour":0,"endHour":6,"baseLoadRatioPercent":"70","newProjectRandomAmplitudePercent":"10"}]}));
        let failed=tauri::async_runtime::block_on(create_published_percentage_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request.clone(),|_|async{Err("CAPTURE_TEST_FAILED".into())})).unwrap_err();assert_eq!(failed,"CAPTURE_TEST_FAILED");
        {let db=working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM project",[],|r|r.get::<_,i64>(0)).unwrap(),0);}
        let project=tauri::async_runtime::block_on(create_published_percentage_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request.clone(),move |input|load_runtime::configuration_percentages(root,input))).unwrap();
        let mut db=working_draft::open_initialized_database(&path).unwrap();let initial=load_project::read_initialization(&db,&project.project_id).unwrap().unwrap();
        assert!(initial.monthly_multipliers.is_none());assert_eq!(initial.base_ratios.morning,"1.05");assert_eq!(initial.percentage_capture.as_ref().unwrap().method,"ADDITIVE_PERCENTAGE_POINTS_V1");
        assert_eq!(load_project::read_defaults(&db,&project.project_id).unwrap().unwrap().default_parameters,request.default_parameters);
        let meter=load_project::save_meter(&mut db,&project.project_id,"new-meter",None,&load_project::MeterLoadContent{parameters:serde_json::json!({"year":2026}),ratio_overrides:Default::default(),legacy_base_ratios:None}).unwrap();
        assert_eq!(meter.effective_ratios.morning,initial.base_ratios.morning);assert_eq!(meter.content.parameters["productionSchedule"]["nonProductionLoadRatio"],"0");
        assert_eq!(meter.content.parameters["monthlyRatiosPercent"],serde_json::json!(initial.monthly_weight_profile.as_ref().unwrap().effective_ratios_percent));
        drop(db);
        let retry=tauri::async_runtime::block_on(create_published_percentage_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request.clone(),|_|async{panic!("existing operation must not resample") })).unwrap();assert_eq!(retry,project);
        let db=working_draft::open_initialized_database(&path).unwrap();assert_eq!(load_project::read_initialization(&db,&project.project_id).unwrap(),Some(initial));assert_eq!(load_project::read_meter(&db,&project.project_id,"new-meter").unwrap(),Some(meter));drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn month_ipc_rejects_explicit_null_but_creates_legacy_missing_field() {
        let mut raw=serde_json::to_value(month_request()).unwrap();
        raw["defaultParameters"]["monthlyProfile"]=serde_json::Value::Null;
        assert!(serde_json::from_value::<load_policy::PublishedLoadInitializationRequest>(raw.clone()).is_err(),"create_local_project typed IPC must reject explicit null before writing");
        raw["defaultParameters"].as_object_mut().unwrap().remove("monthlyProfile");
        let request=serde_json::from_value::<load_policy::PublishedLoadInitializationRequest>(raw).unwrap();
        let path=std::env::temp_dir().join(format!("yhc-month-legacy-ipc-{}.sqlite",uuid::Uuid::new_v4()));
        drop(working_draft::open_database(&path).unwrap());
        let project=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request,|_,_| async {panic!("legacy missing profile must not compose")})).unwrap();
        let db=working_draft::open_initialized_database(&path).unwrap();
        assert!(load_project::read_defaults(&db,&project.project_id).unwrap().unwrap().default_parameters.monthly_profile.is_none());
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn month_preparation_failure_is_atomic_and_retry_reopen_preserves_profile() {
        let path=std::env::temp_dir().join(format!("yhc-month-flow-{}.sqlite",uuid::Uuid::new_v4()));
        drop(working_draft::open_database(&path).unwrap());let request=month_request();
        let error=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request.clone(),|_,_| async {Err("TEST_COMPOSE_FAILED".into())})).unwrap_err();
        assert_eq!(error,"TEST_COMPOSE_FAILED");
        {let db=working_draft::open_initialized_database(&path).unwrap();assert_eq!(db.query_row("SELECT count(*) FROM project",[],|r|r.get::<_,i64>(0)).unwrap(),0);}
        let project=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request.clone(),|base,factors| async move {
            assert_eq!(base.len(),12);assert_eq!(factors.len(),12);
            Ok(vec!["101.2345".to_string();12]) // Explicit seam fixture, not product default supply.
        })).unwrap();
        let mut db=working_draft::open_initialized_database(&path).unwrap();
        let first=load_project::read_initialization(&db,&project.project_id).unwrap().unwrap();
        let profile=first.monthly_weight_profile.clone().unwrap();
        assert_eq!(profile.profile_id,"NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1");
        assert_eq!(profile.base_ratios_percent,request.default_parameters.monthly_profile.as_ref().unwrap().base_ratios_percent);
        assert_eq!(profile.policy_id,request.policy_snapshot.policy_id);
        let retry=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request,|_,_| async {panic!("retry must not compose or sample")})).unwrap();
        assert_eq!(retry,project);
        let content:load_project::MeterLoadContent=serde_json::from_value(serde_json::json!({"parameters":{"year":2026},"ratioOverrides":{},"legacyBaseRatios":null})).unwrap();
        let saved=load_project::save_meter(&mut db,&project.project_id,"default",None,&content).unwrap();
        assert_eq!(saved.content.parameters["monthlyRatiosPercent"],serde_json::json!(profile.effective_ratios_percent));
        assert!(saved.content.parameters.get("monthlyWeightSource").is_some());
        let mut manual=content.clone();manual.parameters["monthlyRatiosPercent"]=serde_json::json!(vec!["100";12]);
        let edited=load_project::save_meter(&mut db,&project.project_id,"manual",None,&manual).unwrap();
        assert_eq!(edited.content.parameters["monthlyRatiosPercent"],manual.parameters["monthlyRatiosPercent"]);
        assert!(edited.content.parameters.get("monthlyWeightSource").is_none());
        drop(db);let db=working_draft::open_initialized_database(&path).unwrap();let before=db.total_changes();
        assert_eq!(load_project::read_initialization(&db,&project.project_id).unwrap(),Some(first));
        assert_eq!(load_project::read_meter(&db,&project.project_id,"default").unwrap(),Some(saved));assert_eq!(db.total_changes(),before);
        drop(db);std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn month_real_bundled_helper_and_saved_recompute_are_exact() {
        real_month_bundled_saved_recompute(false);
    }
    #[test]
    fn month_small_weight_real_bundled_create_save_reopen_and_recompute() {
        real_month_bundled_saved_recompute(true);
    }
    #[test]
    fn month_async_same_operation_race_returns_one_fixed_saved_profile() {
        let path=std::env::temp_dir().join(format!("yhc-month-race-{}.sqlite",uuid::Uuid::new_v4()));
        drop(working_draft::open_database(&path).unwrap());
        drop(working_draft::open_initialized_database(&path).unwrap());
        let request=month_request();
        let barrier=Arc::new(std::sync::Barrier::new(2));let mut workers=Vec::new();
        for _ in 0..2 {
            let path=path.clone();let request=request.clone();let barrier=barrier.clone();
            workers.push(std::thread::spawn(move||tauri::async_runtime::block_on(create_published_project_with(path,"SINGLE_ENTERPRISE".into(),request,move |base,_| async move {
                // Both preparations finish before either write transaction; explicit seam only.
                barrier.wait();Ok(base)
            })).unwrap()));
        }
        let first=workers.remove(0).join().unwrap();assert_eq!(workers.remove(0).join().unwrap(),first);
        let db=working_draft::open_initialized_database(&path).unwrap();
        for table in ["project","project_load_initialization","project_load_defaults","project_working_draft"] {
            assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),1);
        }
        let saved=load_project::read_initialization(&db,&first.project_id).unwrap().unwrap();drop(db);
        let retried=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request,|_,_| async {panic!("committed retry must not compose")})).unwrap();
        assert_eq!(retried,first);
        let db=working_draft::open_initialized_database(&path).unwrap();assert_eq!(load_project::read_initialization(&db,&first.project_id).unwrap(),Some(saved));
        drop(db);std::fs::remove_file(path).unwrap();
    }
    fn real_month_bundled_saved_recompute(small:bool) {
        let resources=std::env::temp_dir().join(format!("yhc-month-runtime-{}",uuid::Uuid::new_v4()));
        let source=PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        for (origin,target) in [(source.join("resources/load-runtime"),resources.join("resources/load-runtime")),(source.join("../load-engine/yhc_load"),resources.join("resources/load-engine/yhc_load"))] {
            std::fs::create_dir_all(&target).unwrap();
            for entry in std::fs::read_dir(origin).unwrap(){let entry=entry.unwrap();if entry.file_type().unwrap().is_file(){std::fs::copy(entry.path(),target.join(entry.file_name())).unwrap();}}
        }
        let path=resources.join("test-only.sqlite");drop(working_draft::open_database(&path).unwrap());
        let mut request=month_request();let root=resources.clone();
        if small {
            let exact=tauri::async_runtime::block_on(load_runtime::compose_monthly(root.clone(),vec!["0.000001".into();12],vec!["0.900000".into();12])).unwrap();
            assert_eq!(exact,vec!["0.000000900000";12]);
            request.default_parameters.monthly_profile.as_mut().unwrap().base_ratios_percent=vec!["0.000001".into();12];
        }
        let project=tauri::async_runtime::block_on(create_published_project_with(path.clone(),"SINGLE_ENTERPRISE".into(),request,move |base,factors|load_runtime::compose_monthly(root,base,factors))).unwrap();
        let mut db=working_draft::open_initialized_database(&path).unwrap();
        let initial=load_project::read_initialization(&db,&project.project_id).unwrap().unwrap();
        let profile=initial.monthly_weight_profile.as_ref().unwrap();assert_eq!(profile.effective_ratios_percent.len(),12);
        if small {
            let expected:Vec<String>=initial.monthly_multipliers.as_ref().unwrap().iter().map(|v|format!("0.00000{}",v.replace('.',""))).collect();
            assert_eq!(profile.effective_ratios_percent,expected);
        }
        let gold:serde_json::Value=serde_json::from_slice(&std::fs::read(source.join("../../../artifacts/verification/load-takeover-20261007/run-3/inputs.json")).unwrap()).unwrap();
        let mut parameters=gold["annual"].clone();parameters.as_object_mut().unwrap().remove("monthlyRatiosPercent");
        let content=load_project::MeterLoadContent{parameters,ratio_overrides:Default::default(),legacy_base_ratios:None};
        let saved=load_project::save_meter(&mut db,&project.project_id,"m",None,&content).unwrap();
        drop(db);
        let root=resources.clone();let first=tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(),project.project_id.clone(),"m".into(),saved.revision,move |input|load_runtime::compute_saved(root,input))).unwrap();
        let root=resources.clone();let second=tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(),project.project_id.clone(),"m".into(),saved.revision,move |input|load_runtime::compute_saved(root,input))).unwrap();
        assert_eq!(first,second);
        let db=working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(load_project::read_initialization(&db,&project.project_id).unwrap(),Some(initial));
        assert_eq!(load_project::read_meter(&db,&project.project_id,"m").unwrap(),Some(saved));
        assert_eq!(load_project::read_result(&db,&project.project_id,"m").unwrap(),first);
        drop(db);
        // Only this UUID-owned temporary installation; never the accepted program or user DB.
        assert!(resources.parent()==Some(std::env::temp_dir().as_path()));
        assert!(resources.file_name().unwrap().to_string_lossy().starts_with("yhc-month-runtime-"));
        std::fs::remove_dir_all(resources).unwrap();
    }

    fn prepared() -> (PathBuf, MeterLoadState) {
        let path = result_tests::temporary_path();
        let mut db = working_draft::open_database(&path).unwrap();
        let saved = result_tests::prepare(&mut db);
        (path, saved)
    }
    #[test]
    fn stage4e_monthly_input_is_saved_atomically_and_reopened_without_catalog_access() {
        let path=std::env::temp_dir().join(format!("yhc-stage4e-months-{}.sqlite",uuid::Uuid::new_v4()));
        let mut db=working_draft::open_database(&path).unwrap();
        working_draft::apply_migrations(&mut db).unwrap();
        let project=working_draft::create_local_project(&mut db,"SINGLE_ENTERPRISE").unwrap();
        let initial:load_project::MeterLoadContent=serde_json::from_value(serde_json::json!({
            "parameters":{"other":{"keep":"exact"}},"ratioOverrides":{"afternoon":null,"evening":null,"night":null},
            "legacyBaseRatios":{"morning":"1","afternoon":"0.9","evening":"0.8","night":"0.7"}
        })).unwrap();
        let saved=load_project::save_meter(&mut db,&project.project_id,"meter",None,&initial).unwrap();
        let mut content = saved.content.clone();
        let input = serde_json::json!({"countryCode":"CN","source":"PLATFORM","months":[{"businessMonth":"2026-01","location":{"status":"MISSING"},"response":null}]});
        content.parameters["tou"] = serde_json::json!({"monthlyInput":input});
        let next = load_project::save_meter(&mut db,&saved.project_id,&saved.meter_id,Some(saved.revision),&content).unwrap();
        let mut rejected=content.clone();rejected.parameters["tou"]=serde_json::json!({"bad":"must-not-save"});
        assert!(load_project::save_meter(&mut db,&saved.project_id,&saved.meter_id,Some(saved.revision),&rejected).is_err());
        drop(db);
        let db=working_draft::open_initialized_database(&path).unwrap();
        let reopened=load_project::read_meter(&db,&saved.project_id,&saved.meter_id).unwrap().unwrap();
        assert_eq!(reopened,next);assert_eq!(reopened.content,content);
        drop(db);std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn incorrect_revision_or_missing_meter_never_calls_calculation() {
        let (path, saved) = prepared();
        for (meter_id, revision) in [(saved.meter_id.clone(), saved.revision + 1), (saved.meter_id.clone(), 0), ("absent".into(), 1)] {
            let called = Arc::new(AtomicBool::new(false));
            let flag = called.clone();
            let result = tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(), saved.project_id.clone(), meter_id, revision, move |_| async move {
                flag.store(true, Ordering::SeqCst);
                Err("TEST_MUST_NOT_CALCULATE".into())
            }));
            assert!(result.is_err());
            assert!(!called.load(Ordering::SeqCst));
        }
    }

    #[test]
    fn calculation_failure_keeps_saved_parameters_and_old_success() {
        let (path, saved) = prepared();
        let mut db = working_draft::open_initialized_database(&path).unwrap();
        let old = load_project::save_result(&mut db, &saved, &result_tests::output(&saved)).unwrap();
        drop(db);
        let expected = saved.clone();
        let error = tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(), saved.project_id.clone(), saved.meter_id.clone(), saved.revision, move |input| async move {
            assert_eq!(input, expected);
            Err("TEST_CALCULATION_FAILED".into())
        })).unwrap_err();
        assert_eq!(error, "TEST_CALCULATION_FAILED");
        let db = working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(load_project::read_meter(&db, &saved.project_id, &saved.meter_id).unwrap(), Some(saved.clone()));
        assert_eq!(load_project::read_result(&db, &saved.project_id, &saved.meter_id).unwrap(), old);
    }

    #[test]
    fn modified_or_deleted_during_compute_rejects_writeback_without_holding_database_lock() {
        for delete in [false, true] {
            let (path, saved) = prepared();
            let mut db = working_draft::open_initialized_database(&path).unwrap();
            let old = load_project::save_result(&mut db, &saved, &result_tests::output(&saved)).unwrap().last_success;
            drop(db);
            let edit_path = path.clone();
            let error = tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(), saved.project_id.clone(), saved.meter_id.clone(), saved.revision, move |input| async move {
                // A second connection writes successfully during computation: no DB lock is held.
                let mut db = working_draft::open_initialized_database(&edit_path).unwrap();
                if delete {
                    db.execute("DELETE FROM project_meter_load WHERE project_id=?1 AND meter_id=?2", rusqlite::params![input.project_id, input.meter_id]).unwrap();
                } else {
                    let mut next = input.content.clone();
                    next.parameters["annualEnergyKwh"] = "1300000".into();
                    load_project::save_meter(&mut db, &input.project_id, &input.meter_id, Some(input.revision), &next).unwrap();
                }
                Ok(result_tests::output(&input))
            })).unwrap_err();
            assert_eq!(error, "LOAD_RESULT_REVISION_CONFLICT");
            let db = working_draft::open_initialized_database(&path).unwrap();
            let view = load_project::read_result(&db, &saved.project_id, &saved.meter_id).unwrap();
            assert_eq!(view.status, MeterLoadResultStatus::Stale);
            assert_eq!(view.last_success, old);
        }
    }

    #[test]
    fn same_saved_revision_retry_preserves_initialization_and_exact_meter_state() {
        let (path, saved) = prepared();
        let db = working_draft::open_initialized_database(&path).unwrap();
        let before = load_project::read_initialization(&db, &saved.project_id).unwrap();
        drop(db);
        let mut previous = None;
        for _ in 0..2 {
            let expected = saved.clone();
            let view = tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(), saved.project_id.clone(), saved.meter_id.clone(), saved.revision, move |input| async move {
                assert_eq!(input, expected);
                Ok(result_tests::output(&input))
            })).unwrap();
            if let Some(old) = previous { assert_eq!(view, old); }
            previous = Some(view);
        }
        let db = working_draft::open_initialized_database(&path).unwrap();
        assert_eq!(load_project::read_initialization(&db, &saved.project_id).unwrap(), before);
        assert_eq!(load_project::read_meter(&db, &saved.project_id, &saved.meter_id).unwrap(), Some(saved));
    }

    #[test]
    fn real_bundled_runtime_persists_and_reopens_exact_native_response() {
        let (path, saved) = prepared();
        let installed = PathBuf::from(std::env::var("YHC_LOAD_RUNTIME_EVIDENCE").unwrap()).join("install");
        let view = tauri::async_runtime::block_on(generate_saved_meter_with(path.clone(), saved.project_id.clone(), saved.meter_id.clone(), saved.revision, move |input| {
            load_runtime::compute_saved(installed, input)
        })).unwrap();
        assert_eq!(view.status, MeterLoadResultStatus::Current);
        let success = view.last_success.as_ref().unwrap();
        assert_eq!(success.source_revision, saved.revision);
        assert_eq!(success.algorithm_version, "5.0.0");
        assert_eq!(success.output["result"]["hours"].as_array().unwrap().len(), 8760);
        assert_eq!(success.output["result"]["monthlyTargets"].as_array().unwrap().len(), 12);
        let db = working_draft::open_initialized_database(&path).unwrap();
        let reopened = load_project::read_result(&db, &saved.project_id, &saved.meter_id).unwrap();
        assert_eq!(reopened, view);
        assert_eq!(serde_json::to_vec(&reopened).unwrap(), serde_json::to_vec(&view).unwrap());
        assert_eq!(load_project::read_meter(&db, &saved.project_id, &saved.meter_id).unwrap(), Some(saved));
        std::fs::write(PathBuf::from(std::env::var("YHC_LOAD_RESULT_EVIDENCE").unwrap()).join("runtime-readback.json"), serde_json::to_vec(&reopened).unwrap()).unwrap();
    }
}

#[tauri::command]
async fn weather_distribution(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,relation_month:String,refresh:bool,sample_project_id:Option<String>)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;
 if bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?{
    let path=store.0.clone();
    return tauri::async_runtime::spawn_blocking(move||{
        let db=working_draft::open_initialized_database(&path)?;
        let mut value=weather_resource::distribution_for_month(&db,&country,2024,&relation_month)?.ok_or("PROJECT_SAMPLE_WEATHER_UNAVAILABLE")?;
        value["navigationProjectionStatus"]=serde_json::json!("CURRENT_MONTH");
        Ok(weather_resource::distribution_view(value))
    }).await.map_err(|_|"WEATHER_TASK_FAILED")?;
 }
let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.weather_distribution(&path,&country,&relation_month,refresh).map(weather_resource::distribution_view)).await.map_err(|_|"WEATHER_TASK_FAILED")?}
#[tauri::command]
async fn weather_month(state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,region:String,year:i32,version:String,month:u32,field:String)->Result<serde_json::Value,String>{
    let _software_activity = software_update::enter_operation()?;
let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.weather_month(&path,&country,&region,year,&version,month,&field)).await.map_err(|_|"WEATHER_TASK_FAILED")?}
#[tauri::command]
async fn weather_months(window:tauri::Window,state:tauri::State<'_,std::sync::Arc<loopback_access::LoopbackAccess>>,store:tauri::State<'_,LocalStorePath>,country:String,region:String,year:i32,version:String,requests:Vec<weather_resource::MonthRequest>,sample_project_id:Option<String>)->Result<Vec<Result<serde_json::Value,String>>,String>{
    let _software_activity = software_update::enter_operation()?;
 if bundled_catalog_project(&window,sample_project_id.as_deref(),&country)?{
    let path=store.0.clone();let bundle=state.bundled_weather_path().ok_or("PROJECT_SAMPLE_WEATHER_UNAVAILABLE")?.to_owned();
    return tauri::async_runtime::spawn_blocking(move||{
        let db=working_draft::open_initialized_database(&path)?;
        let root=weather_resource::cache_root(&path)?;
        weather_resource::read_months_with_bundle(&db,&root,Some(&bundle),&country,&region,year,&version,&requests)
    }).await.map_err(|_|"WEATHER_TASK_FAILED")?;
 }
let state=state.inner().clone();let path=store.0.clone();tauri::async_runtime::spawn_blocking(move||state.weather_months(&path,&country,&region,year,&version,&requests)).await.map_err(|_|"WEATHER_TASK_FAILED")?}


#[cfg(test)]
mod weather_command_activity_tests {
    #[test]
    fn weather_commands_keep_native_update_activity_until_completion() {
        let source = include_str!("lib.rs");
        for name in ["weather_month", "weather_months"] {
            let signature = format!("async fn {name}(");
            let body = source.split_once(&signature).unwrap().1.split_once("#[tauri::command]").unwrap().0;
            let guard = body.find("let _software_activity = software_update::enter_operation()?;")
                .expect("weather command must retain the native update activity guard");
            assert!(guard < body.find("spawn_blocking").unwrap());
        }
    }
}

#[tauri::command]
async fn available_catalog_scopes(app: tauri::AppHandle, access: tauri::State<'_, CatalogAccess>) -> Result<Vec<ContentScope>,String> {
    let _software_activity = software_update::enter_operation()?;

    let access=CatalogAccess(access.0.clone());
    tauri::async_runtime::spawn_blocking(move || {
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    access.available_scopes()

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
fn open_active_unassigned_draft(
    store: tauri::State<'_, LocalStorePath>,
) -> Result<Option<LocalUnassignedDraftContent>, String> {
    let _software_activity = software_update::enter_operation()?;

    let db = working_draft::open_initialized_database(&store.0)?;
    working_draft::open_active_unassigned_content(&db)
}

#[tauri::command]
async fn save_unassigned_draft(app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    store: tauri::State<'_, LocalStorePath>,
    expected_revision: Option<i64>,
    content: DraftContent,
) -> Result<LocalUnassignedDraftContent, String> {
    let _software_activity = software_update::enter_operation()?;

    let access=CatalogAccess(access.0.clone());
    let store=LocalStorePath(store.0.clone());
    tauri::async_runtime::spawn_blocking(move || {
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    let old = working_draft::open_active_unassigned_content(&db)?.map(|v| v.content);
    let previous=old.as_ref().map(serde_json::to_value).transpose().map_err(|e|e.to_string())?;
    catalog_access::verify_new_selections(&db,&serde_json::to_value(&content).map_err(|e|e.to_string())?,previous.as_ref(),&access)?;
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    verify_weather_reference(&db,&content,previous.as_ref(),&loopback)?;
    working_draft::save_unassigned_content(&mut db, expected_revision, &content)

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
async fn create_local_project(
    app: tauri::AppHandle,
    store: tauri::State<'_, LocalStorePath>,
    project_kind: String,
    load_initialization: Option<load_project::LoadInitializationRequest>,
    published_load: Option<load_policy::PublishedLoadInitializationRequest>,
    workspace_kind: Option<String>,
) -> Result<working_draft::LocalProject, String> {
    let _software_activity = software_update::enter_operation()?;

    if load_initialization.is_some()&&published_load.is_some(){return Err("LOAD_INITIALIZATION_CONFLICT".into());}
    let workspace=match workspace_kind.as_deref(){None=>false,Some("COUPLED") if project_kind=="SINGLE_ENTERPRISE"&&published_load.is_some()=>true,_=>return Err("PROJECT_WORKSPACE_KIND_INVALID".into())};
    if let Some(request)=published_load {
        let resource_root=app.path().resource_dir().map_err(|_|"LOAD_RUNTIME_MISSING")?;
        if request.default_parameters.monthly_profile.as_ref().is_some_and(|profile|profile.new_project_random_amplitude_percent.is_some())||request.default_parameters.production_settings.as_ref().is_some_and(|settings|settings["shifts"].as_array().is_some_and(|rows|rows.iter().any(|row|row.get("baseLoadRatioPercent").is_some()))){
            return create_published_percentage_project_mode(store.0.clone(),project_kind,request,workspace,move |input|load_runtime::configuration_percentages(resource_root,input)).await;
        }
        return create_published_project_mode(store.0.clone(),project_kind,request,workspace,move |base,factors|load_runtime::compose_monthly(resource_root,base,factors)).await;
    }
    let mut db = working_draft::open_initialized_database(&store.0)?;
    working_draft::create_local_project_with_load(&mut db, &project_kind,load_initialization.as_ref())
}

// Workflow prepares using the single professional helper before opening a write transaction.
async fn create_published_percentage_project_with<F,Fut>(path:PathBuf,kind:String,request:load_policy::PublishedLoadInitializationRequest,compose:F)->Result<working_draft::LocalProject,String>
where F:FnOnce(serde_json::Value)->Fut,Fut:std::future::Future<Output=Result<serde_json::Value,String>>{
 create_published_percentage_project_mode(path,kind,request,false,compose).await
}
async fn create_published_percentage_project_mode<F,Fut>(path:PathBuf,kind:String,request:load_policy::PublishedLoadInitializationRequest,workspace:bool,compose:F)->Result<working_draft::LocalProject,String>
where F:FnOnce(serde_json::Value)->Fut,Fut:std::future::Future<Output=Result<serde_json::Value,String>>{
 request.validate()?;
 {let mut db=working_draft::open_initialized_database(&path)?;if load_project::existing_creation(&db,&kind,&request.initialization())?.is_some(){return if workspace{working_draft::create_project_workspace(&mut db,&kind,&request,None)}else{working_draft::create_local_project_with_defaults(&mut db,&kind,&request)};}}
 let seed=uuid::Uuid::new_v4().to_string();
 let input=load_policy::percentage_input(&request.default_parameters,Some(&seed))?;
 let response=compose(input).await?;
 if response["seed"]!=seed||response["operation"]!="CAPTURE_CONFIGURATION_PERCENTAGES"{return Err("LOAD_RESPONSE_INVALID".into());}
 let capture:load_project::PercentageCapture=serde_json::from_value(serde_json::json!({"method":response["method"],"monthly":response["monthly"],"shifts":response["shifts"]})).map_err(|_|"LOAD_RESPONSE_INVALID")?;
 if !load_project::capture_valid(&capture){return Err("LOAD_RESPONSE_INVALID".into());}
 let ratios=capture.shifts.effective_ratios.as_ref().ok_or("LOAD_RESPONSE_INVALID")?;
 let base=request.default_parameters.monthly_profile.as_ref().ok_or("LOAD_MONTHLY_PROFILE_REQUIRED")?;
 let prepared=load_project::ProjectLoadInitialization{project_id:String::new(),operation_id:request.operation_id.clone(),seed,policy_snapshot:request.policy_snapshot.clone(),base_ratios:load_project::ShiftRatios{morning:ratios[0].clone(),afternoon:ratios[1].clone(),evening:ratios[2].clone(),night:ratios[3].clone()},monthly_multipliers:None,
  monthly_weight_profile:Some(load_project::MonthlyWeightProfile{profile_id:base.profile_id.clone(),policy_id:request.policy_snapshot.policy_id.clone(),policy_version:request.policy_snapshot.policy_version.clone(),base_ratios_percent:capture.monthly.base_ratios_percent.clone(),effective_ratios_percent:capture.monthly.effective_ratios_percent.clone()}),percentage_capture:Some(capture),copied_from_project_id:None};
 let mut db=working_draft::open_initialized_database(&path)?;
 if workspace{working_draft::create_project_workspace(&mut db,&kind,&request,Some(&prepared))}else{working_draft::create_project_with_prepared_defaults(&mut db,&kind,&request,&prepared)}
}
async fn create_published_project_with<F,Fut>(path:PathBuf,kind:String,request:load_policy::PublishedLoadInitializationRequest,compose:F)->Result<working_draft::LocalProject,String>
where F:FnOnce(Vec<String>,Vec<String>)->Fut,Fut:std::future::Future<Output=Result<Vec<String>,String>> {
    create_published_project_mode(path,kind,request,false,compose).await
}
async fn create_published_project_mode<F,Fut>(path:PathBuf,kind:String,request:load_policy::PublishedLoadInitializationRequest,workspace:bool,compose:F)->Result<working_draft::LocalProject,String>
where F:FnOnce(Vec<String>,Vec<String>)->Fut,Fut:std::future::Future<Output=Result<Vec<String>,String>> {
    request.validate()?;
    {
        let mut db=working_draft::open_initialized_database(&path)?;
        if request.default_parameters.monthly_profile.is_none() || load_project::existing_creation(&db,&kind,&request.initialization())?.is_some(){
            return if workspace{working_draft::create_project_workspace(&mut db,&kind,&request,None)}else{working_draft::create_local_project_with_defaults(&mut db,&kind,&request)};
        }
    }
    let base=request.default_parameters.monthly_profile.as_ref().ok_or("LOAD_MONTHLY_PREPARATION_REQUIRED")?;
    let mut prepared=load_project::prepare_new_initialization(&request.initialization())?;
    let factors=prepared.monthly_multipliers.clone().ok_or("LOAD_INITIALIZATION_CORRUPT")?;
    let effective=compose(base.base_ratios_percent.clone(),factors).await?;
    prepared.monthly_weight_profile=Some(load_project::MonthlyWeightProfile{profile_id:base.profile_id.clone(),policy_id:request.policy_snapshot.policy_id.clone(),policy_version:request.policy_snapshot.policy_version.clone(),base_ratios_percent:base.base_ratios_percent.clone(),effective_ratios_percent:effective});
    let mut db=working_draft::open_initialized_database(&path)?;
    if workspace{working_draft::create_project_workspace(&mut db,&kind,&request,Some(&prepared))}else{working_draft::create_project_with_prepared_defaults(&mut db,&kind,&request,&prepared)}
}

#[tauri::command]
fn read_project_load_initialization(store:tauri::State<'_,LocalStorePath>,project_id:String)->Result<Option<load_project::ProjectLoadInitialization>,String> {
    let _software_activity = software_update::enter_operation()?;

    let db=working_draft::open_initialized_database(&store.0)?;
    load_project::read_initialization(&db,&project_id)
}
#[tauri::command]
fn read_meter_load(store:tauri::State<'_,LocalStorePath>,project_id:String,meter_id:String)->Result<Option<load_project::MeterLoadState>,String> {
    let _software_activity = software_update::enter_operation()?;

    let db=working_draft::open_initialized_database(&store.0)?;
    load_project::read_meter(&db,&project_id,&meter_id)
}
#[tauri::command]
fn read_project_load_defaults(store:tauri::State<'_,LocalStorePath>,project_id:String)->Result<Option<load_project::ProjectLoadDefaults>,String> {
    let _software_activity = software_update::enter_operation()?;

    let db=working_draft::open_initialized_database(&store.0)?;
    load_project::read_defaults(&db,&project_id)
}
#[tauri::command]
fn list_meter_loads(store:tauri::State<'_,LocalStorePath>,project_id:String)->Result<Vec<load_project::MeterLoadState>,String> {
    let _software_activity = software_update::enter_operation()?;

    let db=working_draft::open_initialized_database(&store.0)?;
    load_project::list_meters(&db,&project_id)
}
#[tauri::command]
fn save_meter_load(store:tauri::State<'_,LocalStorePath>,project_id:String,meter_id:String,expected_revision:Option<i64>,content:load_project::MeterLoadContent)->Result<load_project::MeterLoadState,String> {
    let _software_activity = software_update::enter_operation()?;

    let mut db=working_draft::open_initialized_database(&store.0)?;
    load_project::save_meter(&mut db,&project_id,&meter_id,expected_revision,&content)
}

#[tauri::command]
async fn read_meter_load_result(
    store: tauri::State<'_, LocalStorePath>, project_id: String, meter_id: String,
) -> Result<load_project::MeterLoadResultView, String> {
    let _software_activity = software_update::enter_operation()?;

    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let db = working_draft::open_initialized_database(&path)?;
        load_project::read_result(&db, &project_id, &meter_id)
    }).await.map_err(|_| "LOAD_RESULT_TASK_FAILED")?
}

#[tauri::command]
async fn generate_meter_load(
    app: tauri::AppHandle, store: tauri::State<'_, LocalStorePath>,
    project_id: String, meter_id: String, expected_revision: i64, generation:Option<load_runtime::GenerationRequest>,
) -> Result<load_project::MeterLoadResultView, String> {
    let _software_activity = software_update::enter_operation()?;

    let resource_root = app.path().resource_dir().map_err(|_| "LOAD_RUNTIME_MISSING")?;
    if let Some(generation)=generation{return generate_meter_action(store.0.clone(),project_id,meter_id,expected_revision,resource_root,generation).await;}
    generate_saved_meter_with(store.0.clone(), project_id, meter_id, expected_revision, move |saved| {
        load_runtime::compute_saved(resource_root, saved)
    }).await
}

async fn generate_meter_action(path:PathBuf,project_id:String,meter_id:String,revision:i64,resources:PathBuf,generation:load_runtime::GenerationRequest)->Result<load_project::MeterLoadResultView,String>{
 let read_path=path.clone();
 let (saved,previous)=tauri::async_runtime::spawn_blocking(move||{
  let db=working_draft::open_initialized_database(&read_path)?;
  load_project::read_action_state(&db,&project_id,&meter_id,revision)
 }).await.map_err(|_|"LOAD_RESULT_TASK_FAILED")??;
 let complete=generation.action=="COMPLETE";
 let old=previous.last_success.as_ref().map(|row|row.output["result"].clone());
 let output=load_runtime::compute_action(resources,saved.clone(),generation,old).await?;
 tauri::async_runtime::spawn_blocking(move||{
  let mut db=working_draft::open_initialized_database(&path)?;
  load_project::save_result_guarded(&mut db,&saved,&output,Some(&previous),complete)
 }).await.map_err(|_|"LOAD_RESULT_TASK_FAILED")?
}

// Private compute seam for fault/concurrent-edit tests. Production always uses compute_saved.
async fn generate_saved_meter_with<F, Fut>(
    path: PathBuf, project_id: String, meter_id: String, expected_revision: i64, compute: F,
) -> Result<load_project::MeterLoadResultView, String>
where
    F: FnOnce(load_project::MeterLoadState) -> Fut,
    Fut: std::future::Future<Output = Result<serde_json::Value, String>>,
{
    let read_path = path.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let db = working_draft::open_initialized_database(&read_path)?;
        load_project::read_generation_state(&db, &project_id, &meter_id, expected_revision)
    }).await.map_err(|_| "LOAD_RESULT_TASK_FAILED")??;
    // The read connection/transaction has been dropped before the interpreter starts.
    let output = compute(saved.clone()).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = working_draft::open_initialized_database(&path)?;
        load_project::save_result(&mut db, &saved, &output)
    }).await.map_err(|_| "LOAD_RESULT_TASK_FAILED")?
}

#[tauri::command]
fn list_local_projects(app:tauri::AppHandle,store:tauri::State<'_,LocalStorePath>,view:Option<String>)->Result<serde_json::Value,String>{
 let _software_activity=software_update::enter_operation()?;
 if view.as_deref().is_some_and(|v|v!="SUMMARY"&&v!="MATERIAL_HINTS"){return Err("PROJECT_WORKSPACE_REQUEST_INVALID".into());}
 let access=app.try_state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
 let _guard=access.as_ref().map(|access|access.guard()).transpose()?;
 let db=working_draft::open_initialized_database(&store.0)?;
 let samples=app.try_state::<bundled_projects::Access>();
 let guest=access.as_ref().is_some_and(|access|access.project_session().is_err());
 if guest&&view.as_deref()==Some("MATERIAL_HINTS"){return Err("PROJECT_SIGN_IN_REQUIRED".into());}
 if guest && samples.as_ref().is_none_or(|samples|!samples.enabled()){return Err("PROJECT_SIGN_IN_REQUIRED".into());}
 let mut rows=if view.is_some(){project_payload_store::list_summaries(&db)?}else{serde_json::to_value(working_draft::list_local_projects(&db)?).map_err(|e|e.to_string())?};
 let rows=rows.as_array_mut().ok_or("PROJECT_LIST_INVALID")?;
 let owner=app.try_state::<std::sync::Arc<product_account::AccountAccess>>().and_then(|access|access.lease().ok()).map(|(_,owner,_)|owner);
 let mut visible = Vec::with_capacity(rows.len());
  for mut row in rows.drain(..) {
     let id = row["projectId"].as_str().ok_or("PROJECT_LIST_INVALID")?;
     match cloud_project::cloud_project_access(&db,id,owner.as_deref()) {
          Ok(()) => {
              if view.as_deref()==Some("MATERIAL_HINTS") {
                  if let Some(saved_at)=row["savedAt"].as_str() {
                      row["materialHints"]=project_payload_store::read_material_hints(&db,id,saved_at)?.unwrap_or(serde_json::Value::Null);
                  }
              }
              visible.push(row)
          },
         Err(error) if error=="PROJECT_SIGN_IN_REQUIRED" => {}
         Err(error) => return Err(error),
     }
 }
 *rows = visible;
 if guest{rows.retain(|row|row["projectId"].as_str().is_some_and(|id|samples.as_ref().is_some_and(|s|s.includes(id))));}
 for row in rows.iter_mut(){if row["projectId"].as_str().is_some_and(|id|samples.as_ref().is_some_and(|s|s.includes(id))){row["bundledSample"]=serde_json::Value::Bool(true);}}
 Ok(serde_json::Value::Array(std::mem::take(rows)))
}

#[tauri::command]
async fn read_project_library_sources(
    store: tauri::State<'_, LocalStorePath>,
    project_id: String,
    saved_at: String,
) -> Result<Option<serde_json::Value>, String> {
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _software_activity = software_update::enter_operation()?;
        let db = working_draft::open_initialized_database(&path)?;
        project_payload_store::read_library_sources(&db, &project_id, &saved_at)
    }).await.map_err(|_| "PROJECT_LIBRARY_READ_FAILED".to_owned())?
}

#[tauri::command]
fn open_working_draft(
    store: tauri::State<'_, LocalStorePath>,
    project_id: String,
    resume_workspace_country: Option<String>,
) -> Result<Option<working_draft::ProjectWorkingDraft>, String> {
    let _software_activity = software_update::enter_operation()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    if let Some(country) = resume_workspace_country.as_deref() {
        use rusqlite::OptionalExtension;
        let relay:Option<(String,String)>=db.query_row("SELECT owner_user_id,package_sha256 FROM project_cloud_owner WHERE project_id=?1",[&project_id],|row|Ok((row.get(0)?,row.get(1)?))).optional().map_err(|error|error.to_string())?;
        return working_draft::resume_empty_enterprise_workspace_observed(&mut db,&project_id,country,|source,target|{
            if let Some((owner,digest))=relay.as_ref(){let _=cloud_project::record_temporary_resume(&store.0,owner,&project_id,digest,source,target);}
        });
    }
    working_draft::open_working_draft(&db, &project_id)
}

#[tauri::command]
async fn save_working_draft(app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    store: tauri::State<'_, LocalStorePath>,
    project_id: String,
    expected_revision: Option<i64>,
    content: DraftContent,
) -> Result<working_draft::ProjectWorkingDraft, String> {
    let _software_activity = software_update::enter_operation()?;

    let access=CatalogAccess(access.0.clone());
    let store=LocalStorePath(store.0.clone());
    tauri::async_runtime::spawn_blocking(move || {
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    let old = working_draft::open_working_draft(&db, &project_id)?.map(|v| v.content);
    let previous=old.as_ref().map(serde_json::to_value).transpose().map_err(|e|e.to_string())?;
    catalog_access::verify_new_selections(&db,&serde_json::to_value(&content).map_err(|e|e.to_string())?,previous.as_ref(),&access)?;
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    verify_weather_reference(&db,&content,previous.as_ref(),&loopback)?;
    working_draft::save_working_draft(&mut db, &project_id, expected_revision, &content)

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
fn attach_unassigned_draft(
    store: tauri::State<'_, LocalStorePath>,
    scratch_id: String,
    project_id: String,
    expected_scratch_revision: i64,
) -> Result<working_draft::AttachReceipt, String> {
    let _software_activity = software_update::enter_operation()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    working_draft::attach_unassigned_draft(
        &mut db,
        &scratch_id,
        &project_id,
        expected_scratch_revision,
    )
}

#[tauri::command]
async fn read_active_catalog(window:tauri::Window,app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    scope: ContentScope,
    store: tauri::State<'_, LocalStorePath>,
    catalog_type: String,
    selection: Option<catalog_package::ReadSelection>,
    sample_project_id: Option<String>,
) -> Result<Option<catalog_package::CatalogRead>, String> {
    let _software_activity = software_update::enter_operation()?;

    let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&scope.country_code)?;
    if sample && (scope.scope_type!="GLOBAL"||scope.owner_oem_id.is_some()||!matches!(catalog_type.as_str(),"geo-grid"|"tou-plans"|"proxy-tariffs"|"retail-tou-tariffs")){return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}
    let access=CatalogAccess(access.0.clone());
    let store=LocalStorePath(store.0.clone());
    let mut timing=price_read_timing::Trace::start(price_read_timing::operation(&catalog_type,true));
    tauri::async_runtime::spawn_blocking(move || {
    let result=(||{
    timing.begin(price_read_timing::Stage::Guard);
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    timing.begin(price_read_timing::Stage::Authorize);
    if !sample{access.require(&scope,"READ")?;}
    timing.begin(price_read_timing::Stage::Open);
    let db = working_draft::open_initialized_database(&store.0)?;
    timing.begin(price_read_timing::Stage::Installed);
    if let Some(selection)=selection {
        return catalog_package::read_selected_catalog_in_scope(&db,&catalog_type,&selection,Some(&scope))
            .map(|v|v.map(catalog_package::CatalogRead::Selected));
    }
    let active=catalog_package::active_identity(&db)?;
    if active.as_ref().is_some_and(|a| !a.content_scope.as_ref().is_some_and(|v|scope.matches(v))) {
        return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());
    }
    catalog_package::read_active_catalog(&db, &catalog_type).map(|v|v.map(catalog_package::CatalogRead::Full))
    })();
    // Inner scope has dropped the shared business guard before any diagnostic I/O.
    if let Ok(Some(active))=&result{timing.records(active.content()["records"].as_array().map_or(0,Vec::len));}
    timing.finish(result.is_ok());result

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
async fn active_catalog_identity(window:tauri::Window,app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    scope: ContentScope,
    store: tauri::State<'_, LocalStorePath>,
    sample_project_id: Option<String>,
) -> Result<Option<catalog_package::PackageIdentity>, String> {
    let _software_activity = software_update::enter_operation()?;

    let sample=bundled_catalog_project(&window,sample_project_id.as_deref(),&scope.country_code)?;
    if sample && (scope.scope_type!="GLOBAL"||scope.owner_oem_id.is_some()){return Err("PROJECT_SAMPLE_SCOPE_INVALID".into());}
    let access=CatalogAccess(access.0.clone());
    let store=LocalStorePath(store.0.clone());
    tauri::async_runtime::spawn_blocking(move || {
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    if !sample{access.require(&scope,"READ")?;}
    let db = working_draft::open_initialized_database(&store.0)?;
    let active=catalog_package::active_identity(&db)?;
    if active.as_ref().is_some_and(|a| !a.content_scope.as_ref().is_some_and(|v|scope.matches(v))) {
        return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());
    }
    Ok(active)

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
async fn copy_price_library(app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    store: tauri::State<'_, LocalStorePath>,
    request: CopyPriceLibraryRequest,
) -> Result<PersonalPriceCopy, String> {
    let _software_activity = software_update::enter_operation()?;

    let access=CatalogAccess(access.0.clone());
    let store=LocalStorePath(store.0.clone());
    tauri::async_runtime::spawn_blocking(move || {
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let loopback=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>();
    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    let _gate=loopback.guard()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    personal_price_library::copy_price_library_authenticated(&mut db, &request,&access)

    }).await.map_err(|_|"CATALOG_TASK_FAILED")?
}

#[tauri::command]
fn list_personal_price_copies(
    store: tauri::State<'_, LocalStorePath>,
) -> Result<Vec<PersonalPriceCopy>, String> {
    let _software_activity = software_update::enter_operation()?;

    let db = working_draft::open_initialized_database(&store.0)?;
    personal_price_library::list_personal_price_copies(&db)
}

#[tauri::command]
fn read_personal_price_copy(
    store: tauri::State<'_, LocalStorePath>,
    copy_id: String,
) -> Result<Option<PersonalPriceCopy>, String> {
    let _software_activity = software_update::enter_operation()?;

    let db = working_draft::open_initialized_database(&store.0)?;
    personal_price_library::read_personal_price_copy(&db, &copy_id)
}

#[tauri::command]
fn save_personal_price_copy(
    store: tauri::State<'_, LocalStorePath>,
    copy_id: String,
    expected_revision: i64,
    display_name: String,
    records: Vec<PersonalPriceRecord>,
) -> Result<PersonalPriceCopy, String> {
    let _software_activity = software_update::enter_operation()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    personal_price_library::save_personal_price_copy(
        &mut db,
        &copy_id,
        expected_revision,
        &display_name,
        &records,
    )
}

#[tauri::command]
fn delete_personal_price_copy(
    store: tauri::State<'_, LocalStorePath>,
    copy_id: String,
    expected_revision: i64,
) -> Result<(), String> {
    let _software_activity = software_update::enter_operation()?;

    let mut db = working_draft::open_initialized_database(&store.0)?;
    personal_price_library::delete_personal_price_copy(&mut db, &copy_id, expected_revision)
}

#[tauri::command]
async fn sync_global_catalog(
    app: tauri::AppHandle,
    store: tauri::State<'_, LocalStorePath>,
    access: tauri::State<'_, CatalogAccess>,
    origin: String,
    scope: ContentScope,
) -> Result<catalog_package::PackageIdentity, String> {
    let _software_activity = software_update::enter_operation()?;

    #[cfg(any(feature="loopback-acceptance",feature="product-https"))]
    {
        let state=app.state::<std::sync::Arc<loopback_access::LoopbackAccess>>().inner().clone();
        let path=store.0.clone();
        return tauri::async_runtime::spawn_blocking(move||state.sync(&origin,&scope,&path)).await.map_err(|_|"LOOPBACK_TASK_FAILED")?;
    }
    #[cfg(not(any(feature="loopback-acceptance",feature="product-https")))]
    {
    access.require(&scope,"MANIFEST")?;
    access.require(&scope,"CHUNK")?;
    let path=store.0.clone();
    let current={let db=working_draft::open_initialized_database(&path)?; catalog_package::active_identity(&db)?};
    #[cfg(not(feature = "acceptance-debug"))]
    let package=catalog_package::fetch_scoped_package(&origin,current.as_ref(),&scope).await?;
    #[cfg(feature = "acceptance-debug")]
    let package=catalog_package::fetch_acceptance_package(&origin,current.as_ref(),&scope).await?;
    let Some(package)=package else {return current.ok_or("CATALOG_NO_INSTALLED_PACKAGE".into())};
    tauri::async_runtime::spawn_blocking(move || {
        let mut db=working_draft::open_initialized_database(&path)?;
        catalog_package::verify_and_install_package(&mut db,&package.manifest,&package.chunks)
    }).await.map_err(|e|format!("CATALOG_INSTALL_TASK_FAILED: {e}"))?
    }
}

pub fn run() {
    #[cfg(all(windows,feature="product-https"))]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--green-update-worker")) {
        std::process::exit(if green_software_update::run_worker().is_ok() {0} else {1});
    }
    #[cfg(not(any(feature = "acceptance-debug",feature="loopback-acceptance")))]
    run_normal();
    #[cfg(feature="loopback-acceptance")]
    if loopback_access::run().is_err() { eprintln!("LOOPBACK_ACCEPTANCE_START_REFUSED"); std::process::exit(2); }
    #[cfg(feature = "acceptance-debug")]
    if let Err(error) = acceptance::run() {
        eprintln!("TEST / 合成验收 / 非生产：验收入口已停止。{error}");
        std::process::exit(2);
    }
}

#[tauri::command]
async fn unpack_desktop_load_archive(request: tauri::ipc::Request<'_>) -> Result<Vec<load_runtime::LoadArchiveEntry>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("请选择 ZIP 文件。".into()); };
    if bytes.len() > cloud_project::MAX_LOCAL_ATTACHMENT_BYTES { return Err("负荷 ZIP 不能超过 50 MiB。".into()); }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || load_runtime::unpack_load_archive(bytes))
        .await.map_err(|_| "本机解压失败。".to_owned())?
}

fn is_project_command(command: &str) -> bool {
    matches!(command,
        "list_local_projects" | "read_project_library_sources" | "create_local_project" | "open_working_draft"
        | "inspect_cloud_project_upload" | "upload_cloud_project"
        | "list_project_attachments" | "add_project_attachments" | "read_project_attachment"
        | "sync_cloud_project_uploads" | "receive_temporary_cloud_visual" | "confirm_temporary_cloud_project"
        | "save_working_draft" | "attach_unassigned_draft"
        | "open_project_coupling" | "save_project_coupling" | "remove_project_coupling"
        | "list_project_meter_scopes" | "add_project_meter_scope" | "remove_project_meter_scope" | "read_project_meter_scope"
        | "read_project_factory_scope" | "ensure_project_factory_scope" | "read_project_factory_workspace"
        | "begin_project_coupling_run" | "execute_project_coupling_input"
        | "list_project_proposals" | "read_project_proposal" | "adopt_project_proposal" | "save_project_result_receipt" | "stage_project_result_receipt"
        | "preview_project_meter_metrics" | "list_project_meter_proposals" | "read_project_meter_proposal" | "adopt_project_meter_proposal"
        | "edit_from_project_proposal" | "read_project_proposal_settings" | "save_project_proposal_settings"
        | "read_project_load_initialization" | "read_project_load_defaults" | "list_meter_loads"
        | "read_meter_load" | "save_meter_load" | "read_meter_load_result" | "generate_meter_load"
        | "inspect_desktop_bill_archives" | "unpack_desktop_load_archive")
}
#[cfg(test)]
mod sample_access_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn visitors_can_operate_the_four_installed_samples_but_cannot_open_other_projects() {
        let sample = "50c36a00-5b7e-4185-a619-afab7afe5a9d";
        let other = "00000000-0000-4000-8000-000000000008";
        let demos = crate::bundled_projects::Access::for_test([sample]);
        assert!(demos.permits("open_project_coupling", &json!({"projectId":sample})));
        assert!(demos.permits("save_project_coupling", &json!({"projectId":sample})));
        assert!(demos.permits("execute_project_coupling_input", &json!({"payload":{"projectId":sample}})));
        assert!(!demos.permits("save_project_coupling", &json!({"projectId":other})));
        assert!(!demos.permits("create_local_project", &json!({"projectId":sample})));
        assert!(!demos.permits("remove_project_coupling", &json!({"projectId":sample})));
        assert!(!demos.permits("read_project_meter_scope", &json!({"projectId":sample,"workspaceId":other})));
        assert!(!demos.permits("attach_unassigned_draft", &json!({"projectId":sample})));
    }
}
fn desktop_builder() -> tauri::Builder<tauri::Wry> {
    let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![desktop_frame::desktop_frame,energy_collector_control,read_energy_lab,read_energy_mqtt_lab,energy_lab_low_space,local_mcp::local_mcp_status,local_mcp::take_local_mcp_request,local_mcp::complete_local_mcp_request,desktop_performance::trace_desktop_performance,read_optimization_plugin,execute_project_coupling_input,
            read_data_recognition_plugin,read_data_recognition_plugin_release,read_financial_capability,bind_financial_capability,read_financial_capability_release,read_simulation_presets,read_simulation_preset_release,read_coupled_parameter_suite,read_coupled_parameter_suite_release,calculate_formal_simulation,cancel_formal_calculation,execute_coupled_resident,execute_coupling_optimization,
            open_project_coupling,begin_project_coupling_run,save_project_coupling,remove_project_coupling,
            list_project_meter_scopes,add_project_meter_scope,remove_project_meter_scope,read_project_meter_scope,
            read_project_factory_scope,ensure_project_factory_scope,read_project_factory_workspace,
            project_proposal::list_project_proposals,project_proposal::adopt_project_proposal,project_proposal::read_project_proposal,
            project_proposal::meter::preview_project_meter_metrics,project_proposal::meter::list_project_meter_proposals,project_proposal::meter::adopt_project_meter_proposal,project_proposal::meter::read_project_meter_proposal,
            proposal_export::save_proposal_export,
            proposal_export::read_pending_project_input_export,
            proposal_export::save_project_input_export,
            product_account::read_knowledge_export_source,
            proposal_export::read_pending_knowledge_export, proposal_export::save_knowledge_export,
            knowledge_member::begin_member_knowledge_visual, product_account::read_member_knowledge_articles, product_account::read_member_knowledge_image,
            project_proposal::edit_from_project_proposal,project_proposal::read_project_proposal_settings,project_proposal::save_project_proposal_settings,
            scene_library::list_scene_configurations,scene_library::read_scene_configuration,
            scene_library::save_personal_scene_configuration,scene_library::delete_personal_scene_configuration,
            scene_library::join_scene_configuration_account,
            scene_library::list_scene_references,scene_library::list_unbound_scene_configurations,
            scene_library::sync_personal_scene_configurations,scene_library::list_scene_conflicts,scene_library::resolve_scene_conflict,
            product_account::product_account_status, product_account::energy_workspace, product_account::power_ledger, product_account::read_energy_map, product_account::submit_enquiry, product_account::account_models_3d, product_account::account_team, product_account::account_projects, build_files::account_build, build_files::build_files_here, build_files::add_build_file, build_files::send_build_file, build_files::drop_build_file, build_files::keep_build_file, build_files::read_build_file, build_files::add_hall_file, build_files::read_hall_file, build_files::add_green_file, build_files::read_green_file, build_files::add_team_file, build_files::read_team_file, product_account::product_account_profile, product_account::product_account_payment,
            product_account::open_product_alipay_checkout,
            product_account::product_oem_brand, product_account::generate_product_oem_package, product_account::cancel_product_oem_package,
            product_account::deploy_product_oem_brand, product_account::refresh_product_desktop_brand,
            product_account::select_product_oem_package_directory, product_account::open_product_oem_package_directory,
            product_account::login_product_account, product_account::local_wechat_demo,
            product_account::read_account_consumption, product_account::read_account_access,
            home_conversation::read_home_conversation,
            home_conversation::desktop_conversation_draft,
            home_conversation::ask_home_ai,
            assistant::ask_assistant,
            assistant::stop_assistant,
            assistant::list_assistant_documents,
            assistant::put_assistant_document,
            assistant::remove_assistant_documents,
            home_conversation::interpret_assistant_input,
        home_conversation::classify_archive_plan,
            home_conversation::ask_official_proposal_ai,
            home_conversation::lookup_proposal_company,
            read_desktop_ai_status,
            read_desktop_ai_rules,
            request_desktop_site_visual_ai,
            recognize_desktop_ai_bill,
            review_desktop_bill_archive,
            inspect_desktop_bill_archives,
            recognize_desktop_ai_load,unpack_desktop_load_archive,
            read_platform_knowledge,
            read_public_platform_knowledge,
            read_knowledge_image,
            home_conversation::append_home_conversation,
            home_conversation::save_daily_storage_receipt,
            home_conversation::save_project_result_receipt,
            home_conversation::stage_project_result_receipt,
            home_conversation::acknowledge_intake_modification,
            proposal_personal_companies::list_personal_proposal_companies,
            proposal_personal_companies::save_personal_proposal_company,
            proposal_personal_companies::delete_personal_proposal_company,
            product_account::read_scene_methods,
            storage_threshold_settings::read_storage_threshold_default,
            simulation_preview_defaults::read_simulation_preview_defaults,scene_wind_preview,
            mechanism_prices::read_mechanism_prices,
            proxy_tariff_rules::read_proxy_tariff_rules,
            province_carbon_references::read_province_carbon_references,
            esg_market_references::read_esg_market_references,
            storage_revenue_references::read_storage_revenue_references,
            wind_parameters::read_wind_parameters,
            storage_threshold_settings::read_storage_threshold_personal,
            storage_threshold_settings::save_storage_threshold_personal,
            product_account::logout_product_account, product_account::sync_personal_products,
            product_account::list_products,product_account::read_product,product_account::read_product_summaries,product_account::list_product_scenes,product_account::save_personal_product,
            product_account::delete_personal_product,product_account::list_unbound_products,
            product_account::join_product_account,product_account::list_product_conflicts,
            product_account::resolve_product_conflict,
            software_update::read_update_notice, software_update::open_desktop_download_page,
            software_update::read_software_update_state, software_update::check_software_updates,
            #[cfg(windows)]
            oem_source::read_desktop_brand,
            software_update::download_software_update, software_update::install_software_update,
            read_wechat_support, open_wechat_support,
            tariff_original::open_tariff_original,
            read_proposal_catalog, read_platform_contact, read_desktop_home_info, read_map_source, report_map_refused, read_publication_heads, read_models_3d, read_model_3d_file, read_login_announcement, loopback_status, loopback_connect, loopback_logout, read_catalog_update_state, check_catalog_updates, apply_catalog_updates, query_catalog, read_load_policy, read_calculation_rules, read_device_templates, read_load_calendar_preset, list_load_configurations,list_personal_load_configurations,save_personal_load_configuration,delete_personal_load_configuration,set_load_configuration_default,read_load_configuration_default,preview_load_configuration,scene_pv_preview,compute_storage_scene_sizing,compute_storage_window_budget,fetch_meter_load_tou, weather_distribution, weather_month, weather_months,
            available_catalog_scopes,
            open_active_unassigned_draft,
            save_unassigned_draft,
            create_local_project,
            read_project_load_initialization,
            read_project_load_defaults,
            list_meter_loads,
            read_meter_load,
            save_meter_load,
            read_meter_load_result,
            generate_meter_load,
            list_local_projects,
            cloud_project::read_cloud_project_state,
            cloud_project::inspect_cloud_project_upload,
            cloud_project::upload_cloud_project,
            cloud_project::list_project_attachments,
            cloud_project::add_project_attachments,
            cloud_project::read_project_attachment,
            cloud_project::sync_cloud_project_uploads,
            cloud_project::confirm_temporary_cloud_project,
            cloud_project::visual_transfer::receive_temporary_cloud_visual,
            read_project_library_sources,
            open_working_draft,
            save_working_draft,
            attach_unassigned_draft,
            read_active_catalog,
            read_spot_library,
            refresh_spot_library,
            import_personal_spot,
            preview_project_spot,
            active_catalog_identity,
            copy_price_library,
            list_personal_price_copies,
            read_personal_price_copy,
            save_personal_price_copy,
            delete_personal_price_copy,
            sync_global_catalog,
        ];
    knowledge_basic_media::register(knowledge_member::register(tauri::Builder::default()))
        .manage(std::sync::Arc::new(local_mcp::Broker::default()))
        .on_page_load(|webview,_|{if webview.label()=="main"{local_mcp::start(webview.app_handle());}})

        .manage(software_update::SoftwareUpdates::default())
        .manage(std::sync::Arc::new(formal_runtime::FormalJobs::default()))
        .manage(std::sync::Arc::new(coupled_resident::ResidentJobs::default()))
        .manage(std::sync::Arc::new(coupling_optimization::AnalysisJobs::default()))
        .manage(ProjectReceipts::default())
        .manage(std::sync::Arc::new(project_coupling::InputRegistry::default()))
        .on_window_event(|window,event|{
            if matches!(event,tauri::WindowEvent::Destroyed){if let Some(j)=window.try_state::<std::sync::Arc<coupling_optimization::AnalysisJobs>>(){
                j.cancel(window.label());
                for id in bundled_projects::IDS{j.cancel(&format!("{}:{id}",window.label()));}
            }}
            if matches!(event,tauri::WindowEvent::Destroyed){if let Some(r)=window.try_state::<std::sync::Arc<coupled_resident::ResidentJobs>>(){r.cancel(window.label(),None);}}
            if matches!(event,tauri::WindowEvent::Destroyed){if let Some(jobs)=window.try_state::<std::sync::Arc<formal_runtime::FormalJobs>>(){let _=jobs.cancel(window.label(),None);}}
            if matches!(event,tauri::WindowEvent::Destroyed){if let Some(inputs)=window.try_state::<std::sync::Arc<project_coupling::InputRegistry>>(){inputs.clear(window.label());}if let Some(receipts)=window.try_state::<ProjectReceipts>(){if let Ok(mut records)=receipts.lock(){records.cancel(window.label());}}}
        })
        .manage(std::sync::Arc::new(product_account::AccountAccess::new()))
        .invoke_handler(move |invoke| {
            if is_project_command(invoke.message.command()) {
                let webview = invoke.message.webview();
                if let tauri::ipc::InvokeBody::Json(body) = invoke.message.payload() {
                    if let Some(id) = body["projectId"].as_str() {
                        let owner=webview.try_state::<std::sync::Arc<product_account::AccountAccess>>()
                            .and_then(|access| access.lease().ok()).map(|(_,owner,_)| owner);
                        let scope=working_draft::open_initialized_database(&webview.state::<LocalStorePath>().0)
                            .and_then(|db|cloud_project::cloud_project_access(&db,id,owner.as_deref()));
                        if let Err(error)=scope {invoke.resolver.reject(error);return true;}
                    }
                }
                if let Some(access) = webview.try_state::<std::sync::Arc<loopback_access::LoopbackAccess>>() {
                    if let Err(error) = access.project_session() {
                        let allowed=webview.try_state::<bundled_projects::Access>().is_some_and(|samples|{
                            samples.enabled() && (invoke.message.command()=="list_local_projects" ||
                                matches!(invoke.message.payload(),tauri::ipc::InvokeBody::Json(body) if samples.permits(invoke.message.command(),body)))
                        });
                        if !allowed{invoke.resolver.reject(error);return true;}
                    }
                }
            }
            handler(invoke)
        })
}

#[cfg(not(any(feature = "acceptance-debug",feature="loopback-acceptance")))]
fn run_normal() {
    let mut context = tauri::generate_context!();
    let product = cfg!(feature="product-https");
    if product {
        context.config_mut().app.windows[0].create = false;
    }
    if site::edition() {
        let Some(site) = site::current() else { return site::explain_missing_files() };
        context.config_mut().identifier = site.identifier.to_owned();
        site_content::Overlay::install(&mut context);
    }
    desktop_builder()
        .setup(move |app| {
            #[cfg(windows)]
            let green_root = if green_software_update::channel().is_some() {
                let root = green_software_update::root().map_err(std::io::Error::other)?;
                app.manage(software_update::GreenApplicationLease {
                    _lease: portable::application_lease(&root).map_err(std::io::Error::other)?,
                });
                Some(root)
            } else { None };
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let path = directory.join("desktop-local.sqlite3");
            if let Err(error) = site::take_over(&directory, &path) {
                eprintln!("earlier projects: {error}");
            }
            let mut db = working_draft::open_database(&path).map_err(std::io::Error::other)?;
            if option_env!("YHC_CATALOG_ENABLED").is_some() {
                let resource_root = app.path().resource_dir()?.join("resources/catalog/global");
                catalog_package::install_bundled_if_needed(&mut db, &resource_root)
                    .map_err(std::io::Error::other)?;
            }
            if product {
                let profile = loopback_access::Profile::compiled().map_err(std::io::Error::other)?;
                let seed_root = app.path().resource_dir()?.join("resources/first-release");
                let site_data = site::data("catalog");
                // Without the data in its package the program works as well: it asks the website.
                let site_additions = site_data.as_ref().and_then(|root| {
                    portable_catalog::install_site(root, &path, &mut db, profile.origin)
                        .map_err(|error| eprintln!("site data: {error}")).ok()
                });
                portable_catalog::install(&seed_root, &path, &mut db).map_err(std::io::Error::other)?;
                let access = if let Some(root) = &site_data {
                    loopback_access::LoopbackAccess::with_weather_bundle(profile, root.join("weather/annual"))
                } else if option_env!("YHC_PORTABLE_WEATHER_MANIFEST_SHA256").is_some() {
                    loopback_access::LoopbackAccess::with_weather_bundle(profile, seed_root.join("weather/annual"))
                } else {
                    loopback_access::LoopbackAccess::new(profile)
                };
                let mut access = access;
                if let Some(additions) = site_additions {
                    access = access.with_catalog_additions(additions);
                }
                if let Some(additions) = portable_catalog::load_additions(&seed_root).map_err(std::io::Error::other)? {
                    additions.install(&mut db).map_err(std::io::Error::other)?;
                    access = access.with_catalog_additions(additions);
                }
                if let Some(root) = site::data("projects") {
                    match bundled_projects::install(&root, &mut db, bundled_projects::SITE_SHA256) {
                        Ok(samples) => { app.manage(samples); }
                        Err(error) => eprintln!("site projects: {error}"),
                    }
                }
                if let Some(sha)=option_env!("YHC_BUNDLED_PROJECTS_SHA256") {
                    let samples=bundled_projects::install(&seed_root,&mut db,sha).map_err(std::io::Error::other)?;
                    app.manage(samples);
                }
                let access = std::sync::Arc::new(access);
                access.configure_weather(&path).map_err(std::io::Error::other)?;
                site_content::keep_current(app.handle(), &directory, access.clone());
                app.manage(CatalogAccess(Some(access.clone())));
                app.manage(access);
            } else {
                app.manage(CatalogAccess::default());
            }
            app.manage(LocalStorePath(path));
            if product {
                let window = &app.config().app.windows[0];
                let mut builder = tauri::WebviewWindowBuilder::from_config(app, window)?
                    .on_navigation(|url| {
                        (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
                            || (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                    })
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
                #[cfg(windows)]
                let start_view = oem_runtime::start_view(app.handle(), &db);
                #[cfg(windows)]
                let start_brand = oem_runtime::window_identity(&start_view, &window.title);
                #[cfg(windows)]
                {
                    builder = desktop_frame::hide_until_drawn(builder, &start_view);
                }
                #[cfg(not(windows))]
                let start_brand = None;
                if let Some((title, icon)) = start_brand.or_else(|| std::env::current_exe().ok().and_then(|exe| {
                    portable::desktop_window_brand(&exe, &window.title).ok().flatten()
                })) {
                    builder = builder.title(title);
                    if let Some(icon) = icon {
                        builder = builder.icon(icon)?;
                    }
                }
                let window = builder.build()?;
                #[cfg(windows)]
                desktop_frame::show_in_time(window);
                #[cfg(not(windows))]
                let _ = window;
            }
            #[cfg(windows)]
            oem_runtime::start_expiry_checks(app.handle());
            #[cfg(windows)]
            oem_source::start_checks(app.handle());
            #[cfg(windows)]
            if let Some(root) = green_root {
                portable::report_boot(&root, option_env!("YHC_SOFTWARE_RELEASE_VERSION").unwrap_or_default())
                    .map_err(std::io::Error::other)?;
                if let Ok(desktop) = app.path().desktop_dir() {
                    tauri::async_runtime::spawn_blocking(move || {
                        if let Err(error) = oem_portable::create_first_launch_shortcut(&root, &desktop) {
                            eprintln!("OEM desktop shortcut: {error}");
                        }
                    });
                }
            }
            Ok(())
        })
        .build(context)
        .expect("failed to start YHCPowerOS Desktop")
        .run(|_, event| {
            #[cfg(windows)]
            if matches!(event, tauri::RunEvent::Exit) {
                oem_package::stop();
            }
            #[cfg(not(windows))]
            let _ = event;
        });
}

#[cfg(all(test, feature = "acceptance-debug", debug_assertions))]
mod acceptance_tests {
    use super::acceptance::*;

    #[test]
    fn acceptance_origin_is_literal_fixed_loopback() {
        assert!(check_origin("http://127.0.0.1:18009").is_ok());
        for origin in ["http://localhost:18009", "http://127.0.0.1:18010", "https://127.0.0.1:18009",
            "http://127.0.0.1:18009/", "http://127.1:18009", "http://[::1]:18009",
            "http://127.0.0.1:18009@evil.test", "http://127.0.0.1:18009?x=1"] {
            assert_eq!(check_origin(origin).unwrap_err(), "ACCEPTANCE_ORIGIN_REFUSED");
        }
    }

    #[test]
    fn acceptance_compiled_manifest_and_provider_are_exact() {
        require_manifest().unwrap();
        let mut invalid=manifest().unwrap();invalid["packages"]=serde_json::json!([]);assert!(validate_manifest(&invalid).is_err());
        let access=test_access();assert_eq!(access.available_scopes().unwrap().len(),2);
        assert!(access.require(&scope("CN"),"READ").is_ok());
        assert!(access.require(&scope("US"),"READ").is_err());
        assert!(access.require(&scope("CN"),"MAINTAIN").is_err());
    }

    #[test]
    fn acceptance_exact_builder_packages_reject_hash_scope_and_preserve_active() {
        let root=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../artifacts/residential-acceptance");
        let mut db=rusqlite::Connection::open_in_memory().unwrap();
        super::working_draft::apply_migrations(&mut db).unwrap();
        for country in ["CN","VN"] {
            let bytes=std::fs::read(root.join(country).join("manifest.json")).expect("run residential_acceptance.py generate first");
            let chunks:Vec<_>=["geo-grid","tou-plans","proxy-tariffs","retail-tou-tariffs"].iter().map(|kind| {
                let name=format!("{kind}.json");let body=std::fs::read(root.join(country).join(&name)).unwrap();(name,body)
            }).collect();
            verify_download(&scope(country),&bytes,&chunks).unwrap();
            let installed=super::catalog_package::verify_and_install_package(&mut db,&bytes,&chunks).unwrap();
            let mut changed=chunks.clone();changed[3].1.push(b' ');
            assert!(verify_download(&scope(country),&bytes,&changed).is_err());
            let other=if country=="CN" {"VN"} else {"CN"};
            assert!(verify_download(&scope(other),&bytes,&chunks).is_err());
            let mut changed_manifest=bytes.clone();changed_manifest.push(b' ');
            assert!(verify_download(&scope(country),&changed_manifest,&chunks).is_err());
            assert_eq!(super::catalog_package::active_identity(&db).unwrap().unwrap().package_id,installed.package_id);
        }
    }

    #[test]
    fn acceptance_context_does_not_autocreate_a_default_profile_window() {
        let mut config: tauri::utils::config::Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let ordinary = config.clone();
        configure(&mut config).unwrap();
        assert_eq!(config.identifier, "com.yhcpoweros.rebuild.acceptance");
        assert!(!config.app.windows[0].create);
        assert_eq!(config.app.windows[0].label, "main");
        assert_eq!(config.app.windows[0].title, TITLE);
        assert!(config.build.dev_url.is_none());
        assert!(ordinary.app.windows[0].create);
        assert_eq!(ordinary.identifier, "com.yhcpoweros.rebuild.dev");
        config.app.windows.clear();
        assert_eq!(configure(&mut config).unwrap_err(), "ACCEPTANCE_WINDOW_CONFIGURATION_REFUSED");
    }

    #[test]
    fn acceptance_overrides_navigation_and_launch_are_fail_closed() {
        assert!(check_environment_keys(["PATH", "YHC_ACCEPTANCE_SESSION"]).is_ok());
        for key in ["WEBVIEW2_USER_DATA_FOLDER", "webview2_additional_browser_arguments", "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER"] {
            assert_eq!(check_environment_keys([key]).unwrap_err(), "ACCEPTANCE_WEBVIEW_OVERRIDE_REFUSED");
        }
        for url in ["http://tauri.localhost/index.html"] {
            assert!(navigation_allowed(&url.parse().unwrap()));
        }
        for url in ["http://127.0.0.1:18133/", "https://example.com", "http://localhost:18133/", "http://127.0.0.1:18134/", "file:///C:/secret", "http://u:p@tauri.localhost/"] {
            assert!(!navigation_allowed(&url.parse().unwrap()));
        }
        // GUI is an outcome of the first launch, never a prerequisite for it.
        require_manifest().unwrap();
    }

    #[test]
    fn acceptance_frontend_is_embedded_not_a_dev_server() {
        assert!(!tauri::is_dev(), "acceptance must enable the embedded custom protocol");
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        // Tauri's BundleConfig::ToTokens deliberately omits build-only resources.
        // Check the actual compile-time input shared with tauri-build/codegen,
        // not the lossy runtime Config projection. No runtime env override here.
        let build_config: serde_json::Value = serde_json::from_str(env!("TAURI_CONFIG")).unwrap();
        assert_eq!(build_config, serde_json::json!({"bundle": {"resources": []}}));
        let ordinary_config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(ordinary_config["bundle"]["resources"], serde_json::json!(["resources/catalog/global/*"]));
        let index = context.assets().get(&"index.html".into()).expect("missing embedded frontend index");
        assert!(String::from_utf8_lossy(&index).contains("id=\"app\""));
        assert!(!String::from_utf8_lossy(&index).contains("/@vite/client"));
    }

    #[test]
    fn acceptance_download_has_no_unverified_package_fallback() {
        let scope = super::ContentScope { country_code: "CN".into(), scope_type: "GLOBAL".into(),
            owner_oem_id: None, feature_codes: vec!["GEO_GRID".into()] };
        tauri::async_runtime::block_on(async {
            let error = super::catalog_package::fetch_acceptance_package(ORIGIN, None, &scope).await.err().unwrap();
            assert_eq!(error, "ACCEPTANCE_SCOPE_REFUSED");
            let error = super::catalog_package::fetch_acceptance_package("https://example.com", None, &scope).await.err().unwrap();
            assert_eq!(error, "ACCEPTANCE_ORIGIN_REFUSED");
        });
    }

    #[test]
    fn acceptance_client_removes_proxy_and_does_not_follow_redirects() {
        use std::io::{Read, Write};
        use std::time::{Duration, Instant};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::scope(|threads| {
            let server = threads.spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(10);
                let mut stream = loop {
                    match listener.accept() {
                        Ok((stream, _)) => break stream,
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline =>
                            std::thread::sleep(Duration::from_millis(10)),
                        Err(error) => panic!("acceptance client test accept failed: {error}"),
                    }
                };
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                stream.set_write_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut bytes = Vec::new();
                while !bytes.ends_with(b"\r\n\r\n") {
                    let mut byte = [0];
                    stream.read_exact(&mut byte).unwrap();
                    bytes.push(byte[0]);
                    assert!(bytes.len() < 16384);
                }
                stream.write_all(b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9/forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            });
            // Explicit proxy is stronger than relying on ambient env variables;
            // use the same finalizer as client(), without mutating process env.
            tauri::async_runtime::block_on(async move {
                // Build and send inside the entered runtime: send() can create
                // timeout/IO state before returning its future to block_on.
                let builder = reqwest::Client::builder().proxy(reqwest::Proxy::all("http://127.0.0.1:9").unwrap());
                let client = finish_client(builder).unwrap();
                let response = client.get(url).send().await.unwrap();
                assert_eq!(response.status(), reqwest::StatusCode::FOUND);
            });
            server.join().unwrap();
        });
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_session_create_reopen_and_sentinel_are_isolated() {
        let root = std::env::temp_dir().join(format!("yhc-acceptance-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let sentinel = root.join("ordinary-user.sqlite3");
        std::fs::write(&sentinel, b"ordinary user sentinel").unwrap();
        let session_path = root.join("session");
        let session = Session::open(&session_path).unwrap();
        assert_ne!(session.database, sentinel);
        assert_eq!(session.database.parent(), Some(session_path.as_path()));
        assert_eq!(session.webview.parent(), Some(session_path.join("webview").as_path()));
        assert!(session.webview.read_dir().unwrap().next().is_none());
        let old_profile = session.webview.clone();
        std::fs::write(old_profile.join("ui-sentinel"), b"prior profile").unwrap();
        assert!(Session::open(&session_path).is_err(), "concurrent session must fail");
        {
            let db = super::working_draft::open_database(&session.database).unwrap();
            db.execute_batch("CREATE TABLE acceptance_sentinel (value TEXT); INSERT INTO acceptance_sentinel VALUES ('0.765432109876543219');").unwrap();
        }
        drop(session);
        let reopened = Session::open(&session_path).unwrap();
        assert_ne!(reopened.webview, old_profile);
        assert!(reopened.webview.read_dir().unwrap().next().is_none());
        assert_eq!(std::fs::read(old_profile.join("ui-sentinel")).unwrap(), b"prior profile");
        {
            let db = super::working_draft::open_database(&reopened.database).unwrap();
            let exact: String = db.query_row("SELECT value FROM acceptance_sentinel", [], |row| row.get(0)).unwrap();
            assert_eq!(exact, "0.765432109876543219");
        }
        drop(reopened);
        std::fs::remove_file(session_path.join("desktop-local.sqlite3")).unwrap();
        std::fs::hard_link(&sentinel, session_path.join("desktop-local.sqlite3")).unwrap();
        assert!(Session::open(&session_path).is_err(), "hard-linked user file must not be adopted");
        let unmarked = root.join("unmarked");
        std::fs::create_dir(&unmarked).unwrap();
        std::fs::write(unmarked.join("keep.txt"), b"existing directory").unwrap();
        assert!(Session::open(&unmarked).is_err());
        assert_eq!(std::fs::read(unmarked.join("keep.txt")).unwrap(), b"existing directory");
        assert!(!unmarked.join("desktop-local.sqlite3").exists());
        assert!(Session::open(std::path::Path::new("relative-session")).is_err());
        assert!(Session::open(&root.join("session/../escape")).is_err());
        let corrupt_path=root.join("corrupt-session");
        drop(Session::open(&corrupt_path).unwrap());
        std::fs::write(corrupt_path.join("SYNTHETIC-ACCEPTANCE.marker"), b"corrupt marker").unwrap();
        assert!(Session::open(&corrupt_path).is_err());
        assert_eq!(std::fs::read(&sentinel).unwrap(), b"ordinary user sentinel");
        std::fs::remove_dir_all(&root).unwrap(); // Only this test's exclusive UUID directory.
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_session_refuses_windows_junction_ancestor() {
        let root = std::env::temp_dir().join(format!("yhc-acceptance-junction-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let target = root.join("target");
        std::fs::create_dir(&target).unwrap();
        let junction = root.join("junction");
        let status = std::process::Command::new("cmd").args(["/C", "mklink", "/J"])
            .arg(&junction).arg(&target).status().unwrap();
        assert!(status.success(), "junction setup unavailable; this negative test is not a pass");
        assert!(Session::open(&junction.join("session")).is_err());
        assert!(!target.join("session").exists());
        std::fs::remove_dir(&junction).unwrap();
        std::fs::remove_dir_all(&root).unwrap();
    }
}

// Acceptance wiring remains gated on verified package evidence and GUI validation.
// Normal builds do not compile or use these overrides.
#[cfg(any(feature = "acceptance-debug",feature="loopback-acceptance"))]
#[allow(dead_code)]
mod acceptance {
    pub const ORIGIN: &str = "http://127.0.0.1:18009";
    pub const TITLE: &str = "源和储 · TEST / 合成验收 / 非生产";
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};
    const ALLOWLIST: &str = include_str!("../acceptance/residential-manifest.json");
    pub fn manifest() -> Result<Value,String> {
        let value:Value=serde_json::from_str(ALLOWLIST).map_err(|_|"ACCEPTANCE_MANIFEST_INVALID")?;
        validate_manifest(&value)?;
        Ok(value)
    }
    pub fn validate_manifest(value:&Value)->Result<(),String> {
        let packages=value["packages"].as_array().ok_or("ACCEPTANCE_MANIFEST_INVALID")?;
        if value["contractVersion"]!=1 || value["purpose"]!="RESIDENTIAL_TEST_ONLY" || value["origin"]!=ORIGIN
            || value["sampleSha256"]!=format!("{:x}",Sha256::digest(include_bytes!("../../../../tests/fixtures/residential/review-samples.json")))
            || packages.len()!=2 {return Err("ACCEPTANCE_MANIFEST_INVALID".into());}
        for (country,p) in ["CN","VN"].iter().zip(packages) {
            let scope=scope(country);
            if p["countryCode"]!=*country || !scope.matches(&p["contentScope"])
                || p["formalRevision"].as_i64().is_none_or(|n|n<1)
                || ["packageId","manifestSha256"].iter().any(|key|!p[*key].as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))))
                || p["chunks"].as_array().is_none_or(|cs|cs.len()!=4) {return Err("ACCEPTANCE_MANIFEST_INVALID".into());}
        }
        Ok(())
    }
    pub fn require_manifest() -> Result<(), String> {manifest().map(|_|())}
    pub fn scope(country:&str)->super::ContentScope {
        super::ContentScope {country_code:country.into(),scope_type:"GLOBAL".into(),owner_oem_id:None,
            feature_codes:vec!["GEO_GRID".into(),"RETAIL_TOU_TARIFF".into()]}
    }
    pub fn expected(scope:&super::ContentScope)->Result<Value,String> {
        manifest()?["packages"].as_array().and_then(|ps|ps.iter().find(|p|scope.matches(&p["contentScope"]))).cloned()
            .ok_or("ACCEPTANCE_SCOPE_REFUSED".into())
    }
    pub fn verify_download(scope:&super::ContentScope, bytes:&[u8], chunks:&[(String,Vec<u8>)])->Result<(),String> {
        let p=expected(scope)?;
        if p["manifestSha256"]!=format!("{:x}",Sha256::digest(bytes)) {return Err("ACCEPTANCE_PACKAGE_REFUSED".into());}
        let m:Value=serde_json::from_slice(bytes).map_err(|_|"ACCEPTANCE_PACKAGE_REFUSED")?;
        if m["packageId"]!=p["packageId"] || m["formalRevision"]!=p["formalRevision"] || !scope.matches(&m["contentScope"])
            || m["chunks"]!=p["chunks"] || chunks.len()!=4 {return Err("ACCEPTANCE_PACKAGE_REFUSED".into());}
        for item in p["chunks"].as_array().ok_or("ACCEPTANCE_MANIFEST_INVALID")? {
            let body=chunks.iter().find(|(name,_)|item["chunkId"]==name.as_str()).map(|(_,b)|b).ok_or("ACCEPTANCE_PACKAGE_REFUSED")?;
            if item["sha256"]!=format!("{:x}",Sha256::digest(body)) || item["byteLength"].as_u64()!=Some(body.len() as u64) {return Err("ACCEPTANCE_PACKAGE_REFUSED".into());}
        }
        Ok(())
    }
    struct ResidentialTestProvider;
    impl super::catalog_access::CatalogAccessProvider for ResidentialTestProvider {
        fn available_scopes(&self)->Result<Vec<super::ContentScope>,String> {
            require_manifest()?;Ok(vec![scope("CN"),scope("VN")])
        }
        fn decide(&self,request:&Value)->Result<Value,String> {
            require_manifest()?;
            if !matches!(request["countryCode"].as_str(),Some("CN"|"VN"))
                || !matches!(request["featureCode"].as_str(),Some("GEO_GRID"|"RETAIL_TOU_TARIFF"))
                || !matches!(request["operation"].as_str(),Some("READ"|"MANIFEST"|"CHUNK"))
                || request["scope"]!=json!({"scopeType":"GLOBAL","ownerOemId":null}) {return Err("ACCEPTANCE_SCOPE_REFUSED".into());}
            Ok(json!({"request":request,"decision":{"contractVersion":"1.0.0","kind":"DECISION","allowed":true,"reason":"ALLOWED_GRANT"}}))
        }
    }
    pub fn test_access()->super::CatalogAccess {super::CatalogAccess(Some(std::sync::Arc::new(ResidentialTestProvider)))}
    #[cfg(feature="acceptance-debug")]
    pub fn launch_preconditions() -> Result<(), String> {
        require_manifest()?;
        let access=test_access();
        tauri::async_runtime::block_on(async {
            for country in ["CN","VN"] {
                let scope=scope(country);access.require(&scope,"READ")?;
                super::catalog_package::fetch_acceptance_package(ORIGIN,None,&scope).await?.ok_or("ACCEPTANCE_PACKAGE_REFUSED")?;
            }
            Ok(())
        })
    }

    pub fn check_environment_keys<'a>(keys: impl IntoIterator<Item = &'a str>) -> Result<(), String> {
        if keys.into_iter().any(|key| key.to_ascii_uppercase().starts_with("WEBVIEW2_")) {
            return Err("ACCEPTANCE_WEBVIEW_OVERRIDE_REFUSED".into());
        }
        Ok(())
    }

    pub fn navigation_allowed(url: &reqwest::Url) -> bool {
        url.username().is_empty() && url.password().is_none()
            && url.origin().ascii_serialization() == "http://tauri.localhost"
    }

    pub fn configure(config: &mut tauri::utils::config::Config) -> Result<(), String> {
        if config.app.windows.len() != 1 || config.app.windows[0].label != "main" {
            return Err("ACCEPTANCE_WINDOW_CONFIGURATION_REFUSED".into());
        }
        config.identifier = "com.yhcpoweros.rebuild.acceptance".into();
        config.build.dev_url = None;
        config.app.windows[0].create = false;
        config.app.windows[0].title = TITLE.into();
        Ok(())
    }

    #[cfg(all(not(windows),feature="acceptance-debug"))]
    pub fn run() -> Result<(), String> { Err("ACCEPTANCE_WINDOWS_REQUIRED".into()) }

    #[cfg(all(windows,feature="acceptance-debug"))]
    pub fn run() -> Result<(), String> {
        use tauri::Manager;
        let args: Vec<_> = std::env::args_os().skip(1).collect();
        let preflight = args.len() == 1 && args[0] == "--acceptance-preflight";
        if !args.is_empty() && !preflight { return Err("ACCEPTANCE_ARGUMENT_REFUSED".into()); }
        let keys: Vec<_> = std::env::vars_os().map(|(key, _)| key.to_string_lossy().into_owned()).collect();
        check_environment_keys(keys.iter().map(String::as_str))?;
        let path = std::env::var_os("YHC_ACCEPTANCE_SESSION").filter(|path| !path.is_empty())
            .ok_or("ACCEPTANCE_SESSION_REQUIRED")?;
        validate_session_path(std::path::Path::new(&path))?;
        // Every prerequisite precedes Session::open, SQLite, and Tauri Builder.
        launch_preconditions()?;
        if preflight { println!("{TITLE}：预检通过，未打开窗口。"); return Ok(()); }
        let mut context = tauri::generate_context!();
        configure(context.config_mut())?;
        let session = Session::open(std::path::Path::new(&path))?;
        super::desktop_builder()
            .manage(test_access())
            .setup(move |app| {
                let db = super::working_draft::open_database(&session.database).map_err(std::io::Error::other)?;
                drop(db);
                app.manage(super::LocalStorePath(session.database.clone()));
                let profile = session.webview.clone();
                app.manage(session); // Hold all protective handles for the app lifetime.
                let config = app.config().app.windows[0].clone();
                tauri::WebviewWindowBuilder::from_config(app, &config)?
                    .data_directory(profile)
                    .title(TITLE)
                    .on_document_title_changed(|window, _| {
                        if window.set_title(TITLE).is_err() { window.app_handle().exit(2); }
                    })
                    .on_navigation(navigation_allowed)
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                    .build()?;
                Ok(())
            })
            .run(context).map_err(|error| format!("ACCEPTANCE_START_FAILED: {error}"))
    }

    pub fn check_origin(origin: &str) -> Result<(), String> {
        if origin != ORIGIN { return Err("ACCEPTANCE_ORIGIN_REFUSED".into()); }
        Ok(())
    }

    pub fn client() -> Result<reqwest::Client, String> {
        finish_client(reqwest::Client::builder())
    }

    pub fn finish_client(builder: reqwest::ClientBuilder) -> Result<reqwest::Client, String> {
        builder
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(15))
            .build().map_err(|error| format!("ACCEPTANCE_CLIENT_FAILED: {error}"))
    }

    #[cfg(windows)]
    pub use crate::acceptance_session::{Session,validate_session_path};
}

#[cfg(any(feature="loopback-acceptance",feature="product-https"))]
fn verify_weather_reference(db:&rusqlite::Connection,content:&DraftContent,previous:Option<&serde_json::Value>,loopback:&loopback_access::LoopbackAccess)->Result<(),String>{
 let next=serde_json::to_value(content).map_err(|_|"DRAFT_CONTENT_INVALID")?;let value=&next["weatherResourceReference"];
 if value.is_null()||previous.is_some_and(|old|old["weatherResourceReference"]==*value){return Ok(());}
 let reference:weather_resource::ResourceReference=serde_json::from_value(value.clone()).map_err(|_|"DRAFT_WEATHER_REFERENCE_INVALID")?;
 if next["countryCode"]!=reference.country_code{return Err("DRAFT_WEATHER_COUNTRY_MISMATCH".into());}
 loopback.authorize_weather_locked(&reference.country_code)?;
 let metadata=weather_resource::cached_metadata(db,&reference.country_code,&reference.region_object_id,reference.source_year,&reference.resource_version)?.ok_or("DRAFT_WEATHER_RESOURCE_NOT_CACHED")?;
 if weather_resource::validate_metadata(&metadata)?!=reference{return Err("DRAFT_WEATHER_REFERENCE_INVALID".into());}
 let root=loopback.weather_cache_root()?;
 weather_resource::read_months_with_bundle(
  db,&root,loopback.bundled_weather_path(),&reference.country_code,&reference.region_object_id,
  reference.source_year,&reference.resource_version,&[weather_resource::MonthRequest{month:1,field:"temp_c".into()}],
 )?.remove(0)?;Ok(())
}
