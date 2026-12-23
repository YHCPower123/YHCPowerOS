//! Resolve a public notice by catalog identity. Never accept a URL from a conversation.
use crate::{
    LocalStorePath,
    catalog_access::{CatalogAccess, ContentScope},
    catalog_package,
};
use serde_json::Value;
#[cfg(any(feature = "loopback-acceptance", feature = "product-https"))]
use tauri::Manager;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Notice {
    kind: String,
    release_id: String,
    area_id: String,
}

impl Notice {
    fn catalog(&self) -> Option<(&'static str, &'static str)> {
        match self.kind.as_str() {
            "PROXY" => Some(("proxy-tariffs", "PROXY_TARIFF")),
            "TOU" => Some(("tou-plans", "TOU_PERIOD")),
            _ => None,
        }
    }
    fn valid(&self) -> bool {
        self.catalog().is_some()
            && uuid::Uuid::parse_str(&self.area_id).is_ok()
            && uuid::Uuid::parse_str(&self.release_id).is_ok()
    }
}

pub(crate) fn valid_refs(card: &Value) -> bool {
    let Some(items) = card.get("originals") else {
        return true;
    };
    let Some(items) = items.as_array() else {
        return false;
    };
    if !(1..=2).contains(&items.len()) {
        return false;
    }
    let mut seen = std::collections::HashSet::new();
    items.iter().all(|item| {
        let Ok(r) = serde_json::from_value::<Notice>(item.clone()) else {
            return false;
        };
        r.valid()
            && (card["kind"] == "BOTH" || card["kind"] == r.kind)
            && (r.kind != "PROXY" || card["releaseId"] == r.release_id)
            && seen.insert(r.kind)
    })
}

fn notice_url(raw: &str) -> Option<reqwest::Url> {
    if raw.len() > 1500
        || raw
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return None;
    }
    let url = reqwest::Url::parse(raw).ok()?;
    let host = url.host_str()?;
    let authority = raw.split_once("://")?.1.split('/').next()?;
    if url.scheme() != "https"
        || !host.eq_ignore_ascii_case(authority)
        || url.path() == "/"
        || !["gov.cn", "sgcc.com.cn", "csg.cn", "95598.cn"]
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
        || url.query().is_some()
        || url.fragment().is_some()
        || url.as_str() != raw
        || !(url.path().ends_with(".html") || url.path().ends_with(".htm"))
    {
        return None;
    }
    Some(url)
}

// The shared catalog and persisted chat reference keep their original wire shape.
// An explicit click needs a separate, fresh authorization for the exact document.
fn review_for(source: &Notice) -> Option<Value> {
    if source.kind != "TOU" || !source.valid() {
        return None;
    }
    let reviews: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../services/platform-api/src/yhcpower_platform/catalog_distribution/verified_tariff_notices.json"
    )).ok()?;
    let mut matches = reviews.into_iter().filter(|item| {
        item["release"]["releaseId"] == source.release_id
            && item["priceAreaObjectId"] == source.area_id
    });
    let found = matches.next()?;
    matches.next().is_none().then_some(found)
}

fn resolve(records: &Value, source: &Notice, month: &str, detail: &Value) -> Option<reqwest::Url> {
    let review = review_for(source)?;
    let mut rows = records
        .as_array()?
        .iter()
        .filter(|r| r["release"]["releaseId"] == source.release_id);
    let row = rows.next()?;
    let release = &row["release"];
    let data = &row["data"];
    if rows.next().is_some()
        || release["status"] != "PUBLISHED"
        || data["priceAreaObjectId"] != source.area_id
        || release["businessMonth"]
            .as_str()
            .is_some_and(|start| start > month)
        || ["businessEndMonth", "stoppedFromMonth"]
            .iter()
            .any(|k| release[*k].as_str().is_some_and(|end| month >= end))
    {
        return None;
    }
    let note = &detail["publicNotice"];
    if detail["projection"] != "business-1"
        || detail["record"] != *row
        || row["projection"] != "business-1"
        || release.get("publicNotice").is_some()
        || release["scopeType"] != "GLOBAL"
        || !release["ownerOemId"].is_null()
        || release["categoryCode"] != "TOU_PLAN"
        || !data["periods"]
            .as_array()?
            .iter()
            .any(|p| p["month"].as_u64() == month.get(5..).and_then(|m| m.parse().ok()))
        || note["kind"] != "IMPLEMENTATION_NOTICE"
        || review["publicNotice"] != *note
    {
        return None;
    }
    let mut refs = release["sourceRefs"]
        .as_array()?
        .iter()
        .filter(|r| r["sourceId"] == note["sourceId"]);
    let reference = refs.next()?;
    if refs.next().is_some() {
        return None;
    }
    if reference.as_object()?.len() != 2
        || review["sourceTypeCode"] != reference["sourceTypeCode"]
        || !review["release"]
            .as_object()?
            .iter()
            .all(|(k, v)| release.get(k) == Some(v))
    {
        return None;
    }
    notice_url(note["url"].as_str()?)
}

#[tauri::command]
pub(crate) async fn open_tariff_original(
    app: tauri::AppHandle,
    access: tauri::State<'_, CatalogAccess>,
    store: tauri::State<'_, LocalStorePath>,
    scope: ContentScope,
    source: Notice,
    month: String,
) -> Result<(), String> {
    let _activity = crate::software_update::enter_operation()?;
    let (catalog, feature) = source.catalog().ok_or("TARIFF_SOURCE_INVALID")?;
    if !source.valid()
        || scope.country_code != "CN"
        || scope.scope_type != "GLOBAL"
        || scope.owner_oem_id.is_some()
        || review_for(&source).is_none()
        || !scope.feature_codes.iter().any(|f| f == feature)
        || month.len() != 7
        || !month.is_ascii()
        || month.as_bytes()[4] != b'-'
        || !month[..4].bytes().all(|b| b.is_ascii_digit())
        || !matches!(
            month.get(5..).and_then(|m| m.parse::<u8>().ok()),
            Some(1..=12)
        )
    {
        return Err("TARIFF_SOURCE_INVALID".into());
    }
    let gate = CatalogAccess(access.0.clone());
    let path = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(any(feature = "loopback-acceptance", feature = "product-https"))]
        let account = app.state::<std::sync::Arc<crate::loopback_access::LoopbackAccess>>();
        #[cfg(any(feature = "loopback-acceptance", feature = "product-https"))]
        let (_guard, detail) = account.tariff_notice_detail(&scope, &source.release_id)?;
        #[cfg(not(any(feature = "loopback-acceptance", feature = "product-https")))]
        let detail = Value::Null;
        gate.require(&scope, "READ")?;
        let db = crate::working_draft::open_initialized_database(&path)?;
        let active = catalog_package::active_identity(&db)?.ok_or("CATALOG_SOURCE_CHANGED")?;
        let selection = catalog_package::ReadSelection {
            package_id: active.package_id,
            formal_revision: active.formal_revision,
            price_area_object_ids: vec![source.area_id.clone()],
            months: vec![month.clone()],
        };
        let current = catalog_package::read_selected_catalog_in_scope(
            &db,
            catalog,
            &selection,
            Some(&scope),
        )?
        .ok_or("CATALOG_SOURCE_CHANGED")?;
        let url = resolve(&current.content["records"], &source, &month, &detail)
            .ok_or("CATALOG_SOURCE_CHANGED")?;
        #[cfg(windows)]
        {
            std::process::Command::new("explorer.exe")
                .arg(url.as_str())
                .spawn()
                .map(|_| ())
                .map_err(|_| String::from("TARIFF_SOURCE_OPEN_FAILED"))
        }
        #[cfg(not(windows))]
        {
            let _ = url;
            Err(String::from("TARIFF_SOURCE_OPEN_UNAVAILABLE"))
        }
    })
    .await
    .map_err(|_| String::from("TARIFF_SOURCE_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    // Only the manual regression runner supplies public catalog folders. The real
    // profile and its project database are never opened here.
    #[test]
    #[ignore = "requires old, forward, and withdrawal catalog fixtures"]
    fn project_retention_through_notice_withdrawal() {
        use crate::working_draft as drafts;
        let root = std::path::PathBuf::from(std::env::var_os("YHC_NOTICE_REHEARSAL").unwrap());
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        drafts::apply_migrations(&mut db).unwrap();
        let mut saved = Vec::new();
        for step in ["old", "forward", "withdraw"] {
            let folder = root.join(step);
            let manifest = std::fs::read(folder.join("manifest.json")).unwrap();
            let chunks: Vec<_> = [
                "geo-grid",
                "tou-plans",
                "proxy-tariffs",
                "retail-tou-tariffs",
            ]
            .iter()
            .map(|name| {
                let file = format!("{name}.json");
                let body = std::fs::read(folder.join(&file)).unwrap();
                (file, body)
            })
            .collect();
            let active =
                catalog_package::verify_and_install_package(&mut db, &manifest, &chunks).unwrap();
            let records = catalog_package::read_active_catalog(&db, "tou-plans")
                .unwrap()
                .unwrap()
                .content;
            let fixture: Value = serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/tests/shandong-implementation.json")).unwrap();
            let row = records["records"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["release"]["releaseId"] == fixture["release"]["releaseId"])
                .unwrap();
            let release = &row["release"];
            assert!(release.get("publicNotice").is_none());
            let click: Notice =
                serde_json::from_value(json!({"kind":"TOU","releaseId":release["releaseId"],
                "areaId":row["data"]["priceAreaObjectId"]}))
                .unwrap();
            let answer: Value =
                serde_json::from_slice(&std::fs::read(folder.join("detail-reply.json")).unwrap())
                    .unwrap();
            let opened = resolve(&records["records"], &click, "2026-10", &answer);
            assert_eq!(opened.is_some(), step == "forward");
            // The compact checked-in fixture covers October; the full package and
            // authorized response must agree exactly, including all other months.
            assert_eq!(row, &answer["record"]);
            let mut october = row.clone();
            october["data"]["periods"]
                .as_array_mut()
                .unwrap()
                .retain(|p| p["month"] == 10);
            assert_eq!(october, fixture);
            if let Some(url) = opened {
                println!("PUBLIC_DOCUMENT={}", url.as_str());
            }
            let periods = row["data"]["periods"].as_array().unwrap();
            for (minute, code) in [(720, "DEEP_VALLEY"), (1080, "SHARP")] {
                let hit = periods
                    .iter()
                    .filter(|p| {
                        p["month"] == 10
                            && p["startMinute"].as_i64().unwrap() <= minute
                            && minute < p["endMinute"].as_i64().unwrap()
                    })
                    .collect::<Vec<_>>();
                assert_eq!(hit.len(), 1);
                assert_eq!(hit[0]["tierCode"], code);
            }
            let prices = catalog_package::read_active_catalog(&db, "proxy-tariffs")
                .unwrap()
                .unwrap()
                .content;
            let dg = prices["records"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["release"]["releaseId"] == "a87904b0-e5e2-5bcb-8257-6b2d3cb5f92e")
                .unwrap();
            assert_eq!(dg["data"]["agencyPurchasePriceCnyPerKwh"], "0.4962");
            assert_eq!(dg["data"]["billingPeriod"], "2026-07");
            assert!(dg["release"].get("publicNotice").is_none());
            assert!(
                dg["release"]["sourceRefs"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|r| r.get("locator").is_none())
            );
            println!(
                "dongguan bill={} version={} source={}",
                dg["data"]["billingPeriod"],
                dg["release"]["version"],
                dg["release"]["sourceRefs"][0]["sourceTypeCode"]
            );
            let mut selection = json!({"source":"PLATFORM", "packageId":active.package_id,
                "business":{"projection":"business-1","formalRevision":active.formal_revision,"record":row},
                "data":row["data"],
                "contentHash":format!("{:x}",<sha2::Sha256 as sha2::Digest>::digest(serde_json::to_vec(&row["data"]).unwrap())),
                "selectionContext":{"countryCode":"CN","month":"2026-10","targetPriceAreaObjectId":row["data"]["priceAreaObjectId"],
                    "sourcePriceAreaObjectId":row["data"]["priceAreaObjectId"]}});
            for field in [
                "objectId",
                "releaseId",
                "schemaVersion",
                "categoryCode",
                "scopeType",
                "validFrom",
                "validTo",
                "sourceRefs",
            ] {
                selection[field] = release[field].clone();
            }
            crate::catalog_business::validate_selection(&selection).unwrap();
            let draft = json!({"schemaVersion":4,"countryCode":"CN","objectiveText":"","projectName":step,
                "geoSelection":null,"touSelection":selection,"tariffSelection":null,"retailSelection":null});
            let project = drafts::create_local_project(&mut db, "SINGLE_ENTERPRISE").unwrap();
            let content = serde_json::from_value(draft.clone()).unwrap();
            let result =
                drafts::save_working_draft(&mut db, &project.project_id, None, &content).unwrap();
            saved.push((project.project_id, result.revision, draft));
            for (id, revision, expected) in &saved {
                let reopened = drafts::open_working_draft(&db, id).unwrap().unwrap();
                assert_eq!(&reopened.revision, revision);
                assert_eq!(&serde_json::to_value(reopened.content).unwrap(), expected);
            }
            println!(
                "catalog={step} revision={} retained={}",
                active.formal_revision,
                saved.len()
            );
        }
    }

    /// Manual, local integration fixture from the offline publisher. This test never opens
    /// a browser, reads an account or accesses an installed database.
    #[test]
    #[ignore = "requires an isolated CN catalog package and a click payload"]
    fn offline_publication_click() {
        let input: Value = serde_json::from_slice(
            &std::fs::read(std::env::var_os("YHC_NOTICE_FIXTURE").unwrap()).unwrap(),
        )
        .unwrap();
        let args = &input["click"];
        let src: Notice = serde_json::from_value(args["source"].clone()).unwrap();
        let scope: ContentScope = serde_json::from_value(args["scope"].clone()).unwrap();
        let month = args["month"].as_str().unwrap();
        scope.validate().unwrap();
        assert!(src.valid() && scope.country_code == "CN" && scope.scope_type == "GLOBAL");
        let (catalog, feature) = src.catalog().unwrap();
        assert!(scope.feature_codes.iter().any(|code| code == feature));
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        let chunks: Vec<_> = input["chunks"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(name, bytes)| (name.clone(), bytes.as_str().unwrap().as_bytes().to_vec()))
            .collect();
        let active = catalog_package::verify_and_install_package(
            &mut db,
            input["manifest"].as_str().unwrap().as_bytes(),
            &chunks,
        )
        .unwrap();
        let selection = catalog_package::ReadSelection {
            package_id: active.package_id,
            formal_revision: active.formal_revision,
            price_area_object_ids: vec![src.area_id.clone()],
            months: vec![month.to_owned()],
        };
        let current =
            catalog_package::read_selected_catalog_in_scope(&db, catalog, &selection, Some(&scope))
                .unwrap()
                .unwrap();
        let url = resolve(&current.content["records"], &src, month, &input["detail"]).unwrap();
        println!("PUBLIC_DOCUMENT={}", url.as_str());
    }
    #[test]
    fn reviewed_implementation_is_bound_to_the_original_release() {
        let row: Value = serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/tests/shandong-implementation.json")).unwrap();
        let r = &row["release"];
        let source = json!({"kind":"TOU","areaId":row["data"]["priceAreaObjectId"],
            "releaseId":r["releaseId"]});
        let src: Notice = serde_json::from_value(source.clone()).unwrap();
        let rows = json!([row]);
        let review = review_for(&src).unwrap();
        let detail =
            json!({"projection":"business-1","record":row,"publicNotice":review["publicNotice"]});
        assert_eq!(
            resolve(&rows, &src, "2026-10", &detail).unwrap().as_str(),
            review["publicNotice"]["url"]
        );
        assert!(valid_refs(&json!({"kind":"TOU","originals":[source]})));
        assert!(resolve(&rows, &src, "2026-09", &detail).is_none());
        assert!(resolve(&json!([row, row]), &src, "2026-10", &detail).is_none());
        for key in ["publicNotice", "record", "projection"] {
            let mut old = detail.clone();
            old.as_object_mut().unwrap().remove(key);
            assert!(resolve(&rows, &src, "2026-10", &old).is_none());
        }
        for (path, value) in [
            ("/record/release/status", json!("INACTIVE")),
            ("/record/release/version", json!(3)),
            (
                "/record/release/sourceRefs/0/sourceTypeCode",
                json!("PUBLIC_REPUBLICATION_GRID_SCAN"),
            ),
            (
                "/publicNotice/url",
                json!("https://www.nea.gov.cn/example/notice.html"),
            ),
            ("/publicNotice/kind", json!("OTHER")),
            ("/publicNotice/sourceId", json!("other")),
            ("/publicNotice", Value::Null),
            ("/record/release/stoppedFromMonth", json!("2026-10")),
            ("/record/data/priceAreaObjectId", json!("other")),
        ] {
            let mut changed = detail.clone();
            *changed.pointer_mut(path).unwrap() = value;
            assert!(
                resolve(&rows, &src, "2026-10", &changed).is_none(),
                "{path}"
            );
            assert!(
                resolve(&json!([changed["record"]]), &src, "2026-10", &changed).is_none(),
                "{path}"
            );
        }
    }
    #[test]
    fn legacy_references_remain_readable_but_do_not_authorize_arbitrary_urls() {
        let src = Notice {
            kind: "PROXY".into(),
            release_id: uuid::Uuid::new_v4().to_string(),
            area_id: uuid::Uuid::new_v4().to_string(),
        };
        let url = "https://www.nea.gov.cn/example/notice.html";
        let mut rows = json!([{"release":{"categoryCode":"PROXY_TARIFF","status":"PUBLISHED","releaseId":src.release_id},
           "data":{"priceAreaObjectId":src.area_id,"billingPeriod":"2026-07","sourceUrl":url}}]);
        assert!(valid_refs(
            &json!({"kind":"PROXY","releaseId":src.release_id,
            "originals":[{"kind":"PROXY","releaseId":src.release_id,"areaId":src.area_id}]})
        ));
        assert!(resolve(&rows, &src, "2026-07", &Value::Null).is_none());
        assert!(resolve(&rows, &src, "2026-08", &Value::Null).is_none());
        rows[0]["data"]["sourceUrl"] = Value::Null;
        assert!(resolve(&rows, &src, "2026-07", &Value::Null).is_none());
        rows[0]["release"]["sourceRefs"] =
            json!([{"sourceTypeCode":"OFFICIAL_PUBLICATION","locator":url}]);
        assert!(resolve(&rows, &src, "2026-07", &Value::Null).is_none());
        rows[0]["release"]["status"] = json!("INACTIVE");
        assert!(resolve(&rows, &src, "2026-07", &Value::Null).is_none());
        rows[0]["release"]["status"] = json!("PUBLISHED");
        rows[0]["release"]["releaseId"] = json!("another");
        assert!(resolve(&rows, &src, "2026-07", &Value::Null).is_none());
        for invalid in [
            "file:///notice.pdf",
            "https://example.test/notice",
            "http://www.nea.gov.cn/test",
            "https://www.nea.gov.cn/",
            "https://www.nea.gov.cn/doc.html?key=private",
            "https://www.nea.gov.cn/doc.html#private",
        ] {
            assert!(notice_url(invalid).is_none());
        }
    }
}
