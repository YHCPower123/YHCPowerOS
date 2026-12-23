use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CopyFilter {
    pub city: Option<String>,
    pub user_category: Option<String>,
    pub user_type: Option<String>,
    pub voltage_level: Option<String>,
    pub billing_mode: Option<String>,
    pub tax_included: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectedFormalRecord {
    pub catalog_type: String,
    pub release_id: String,
    pub month: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CopyPriceLibraryRequest {
    pub source_package_id: String,
    pub region_object_id: String,
    pub price_area_object_id: String,
    pub year: i64,
    pub month: Option<String>,
    pub display_name: String,
    pub filter: CopyFilter,
    pub selected: Vec<SelectedFormalRecord>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PersonalPriceRecord {
    pub catalog_type: String,
    pub month: String,
    pub source_release: Value,
    pub data: Value,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PersonalPriceCopy {
    pub copy_id: String,
    pub revision: i64,
    pub display_name: String,
    pub source_package_id: String,
    pub region_object_id: String,
    pub price_area_object_id: String,
    pub filter: Value,
    pub records: Vec<PersonalPriceRecord>,
    pub created_at: String,
    pub updated_at: String,
}

fn month_window(db: &Connection, month: &str) -> Result<(String, String), String> {
    if month.len() != 7
        || month.as_bytes()[4] != b'-'
        || month[0..4].parse::<i64>().is_err()
        || !matches!(month[5..7].parse::<u8>(), Ok(1..=12))
    {
        return Err("PRICE_LIBRARY_MONTH_INVALID".to_owned());
    }
    db.query_row("SELECT ?1, strftime('%Y-%m',date(?1 || '-01','+1 month'))", [month],
        |row| Ok((row.get(0)?, row.get(1)?))).map_err(|error| error.to_string())
}

fn covers(release: &Value, start: &str, _end: &str) -> bool {
    release["businessMonth"].as_str().is_some_and(|from| from <= start)
        && release["businessEndMonth"].as_str().is_none_or(|to| start < to)
        && release["stoppedFromMonth"].as_str().is_none_or(|stop| start < stop)
        && release["status"] == "PUBLISHED"
}

fn records_for(
    db: &Connection,
    package: &str,
    catalog_type: &str,
    release_id: &str,
) -> Result<(Value, Value), String> {
    let values: Option<(String, String)> = db.query_row(
        "SELECT release_json,data_json FROM platform_catalog_record WHERE package_id = ?1 AND catalog_type = ?2 AND release_id = ?3",
        params![package, catalog_type, release_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional().map_err(|error| error.to_string())?;
    let (release, data) = values.ok_or("PRICE_LIBRARY_FORMAL_RECORD_MISSING")?;
    Ok((
        serde_json::from_str(&release).map_err(|_| "PRICE_LIBRARY_FORMAL_RECORD_INVALID")?,
        serde_json::from_str(&data).map_err(|_| "PRICE_LIBRARY_FORMAL_RECORD_INVALID")?,
    ))
}

fn relation_values(
    db: &Connection,
    package: &str,
    catalog_type: &str,
    relation_type: &str,
) -> Result<Vec<Value>, String> {
    let mut stmt = db.prepare("SELECT payload_json FROM platform_catalog_relation WHERE package_id = ?1 AND catalog_type = ?2 AND relation_type = ?3")
        .map_err(|error| error.to_string())?;
    stmt.query_map(params![package, catalog_type, relation_type], |row| {
        row.get::<_, String>(0)
    })
    .map_err(|error| error.to_string())?
    .map(|value| {
        serde_json::from_str(&value.map_err(|error| error.to_string())?)
            .map_err(|_| "PRICE_LIBRARY_RELATION_INVALID".to_owned())
    })
    .collect()
}

fn is_latest_release(
    db: &Connection,
    package_id: &str,
    catalog_type: &str,
    release: &Value,
    start: &str,
    end: &str,
) -> Result<bool, String> {
    let object_id = release["objectId"]
        .as_str()
        .ok_or("PRICE_LIBRARY_FORMAL_RECORD_INVALID")?;
    let _ = end;
    let mut stmt = db.prepare("SELECT release_json FROM platform_catalog_record WHERE package_id=?1 AND catalog_type=?2 AND object_id=?3")
        .map_err(|e|e.to_string())?;
    let rows=stmt.query_map(params![package_id,catalog_type,object_id],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    let excluded=if catalog_type=="geo-grid" {relation_values(db,package_id,"geo-grid","selectionExclusions")?}else{Vec::new()};
    let mut current=Vec::new();
    for row in rows {
        let value:Value=serde_json::from_str(&row.map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        if covers(&value,start,end) && !excluded.iter().any(|r|r["releaseId"]==value["releaseId"]) {current.push(value);}
    }
    Ok(current.len()==1 && current[0]["releaseId"]==release["releaseId"])

}

fn has_geo_binding(
    db: &Connection,
    input: &CopyPriceLibraryRequest,
    month: &str,
) -> Result<bool, String> {
    let (start, end) = month_window(db, month)?;
    let absences = relation_values(db, &input.source_package_id, "geo-grid", "absences")?;
    let excluded=relation_values(db,&input.source_package_id,"geo-grid","selectionExclusions")?;
    let mut all_stmt=db.prepare("SELECT release_json,data_json FROM platform_catalog_record WHERE package_id=?1 AND catalog_type='geo-grid'").map_err(|e|e.to_string())?;
    let raw=all_stmt.query_map([&input.source_package_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
    let mut records=Vec::new();
    for item in raw {
        let (release,data)=item.map_err(|e|e.to_string())?;
        records.push(serde_json::json!({"release":serde_json::from_str::<Value>(&release).map_err(|e|e.to_string())?,
            "data":serde_json::from_str::<Value>(&data).map_err(|e|e.to_string())?}));
    }
    let manifest_text:String=db.query_row("SELECT manifest_json FROM platform_catalog_package WHERE package_id=?1",[&input.source_package_id],|r|r.get(0)).map_err(|e|e.to_string())?;
    let manifest:Value=serde_json::from_str(&manifest_text).map_err(|e|e.to_string())?;
    if manifest["contractVersion"]=="3.0.0" || manifest["projection"]=="business-1" {
        return Ok(crate::catalog_access::geo_binding_for_region(&records,&absences,&excluded,&input.region_object_id,month,None)
            .is_ok_and(|r|r["data"]["priceAreaObjectId"]==input.price_area_object_id));
    }

    let mut stmt = db.prepare("SELECT release_json,data_json FROM platform_catalog_record WHERE package_id = ?1 AND catalog_type = 'geo-grid' AND category_code = 'REGION_PRICE_AREA_BINDING'")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([&input.source_package_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (release, data) = row.map_err(|error| error.to_string())?;
        let release: Value =
            serde_json::from_str(&release).map_err(|_| "PRICE_LIBRARY_FORMAL_RECORD_INVALID")?;
        let data: Value =
            serde_json::from_str(&data).map_err(|_| "PRICE_LIBRARY_FORMAL_RECORD_INVALID")?;
        if !excluded.iter().any(|r|r["releaseId"]==release["releaseId"]) && covers(&release, &start, &end)
            && is_latest_release(
                db,
                &input.source_package_id,
                "geo-grid",
                &release,
                &start,
                &end,
            )?
            && data["regionObjectId"] == input.region_object_id
            && data["priceAreaObjectId"] == input.price_area_object_id
        {
            let deleted = absences.iter().any(|absence| {
                absence["categoryCode"] == "REGION_PRICE_AREA_BINDING"
                    && absence["businessKey"]["regionObjectId"] == input.region_object_id
                    && absence["businessKey"]["coverageType"] == data["coverageType"]
                    && absence["validFrom"]
                        .as_str()
                        .is_some_and(|from| from <= start.as_str())
                    && absence["validTo"]
                        .as_str()
                        .is_none_or(|to| to > start.as_str())
            });
            if !deleted {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn matches_text(filter: &Option<String>, value: &Value) -> bool {
    filter
        .as_ref()
        .is_none_or(|expected| value.as_str() == Some(expected.as_str()))
}

fn matches_list(filter: &Option<String>, value: &Value) -> bool {
    filter.as_ref().is_none_or(|expected| {
        value.as_array().is_some_and(|list| {
            list.is_empty() || list.iter().any(|entry| entry == expected || entry == "ALL")
        })
    })
}

fn valid_decimal(value: &Value) -> bool {
    if value.is_null() {
        return true;
    }
    let Some(text) = value.as_str() else {
        return false;
    };
    if text.is_empty() {
        return true;
    }
    let digits = text.strip_prefix('-').unwrap_or(text);
    let (whole, fraction) = digits
        .split_once('.')
        .map_or((digits, None), |(a, b)| (a, Some(b)));
    !whole.is_empty()
        && whole.bytes().all(|byte| byte.is_ascii_digit())
        && fraction
            .is_none_or(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn valid_price_fields(data: &Value) -> bool {
    for key in [
        "agencyPurchasePriceCnyPerKwh",
        "capacityPriceCnyPerKvaMonth",
        "demandPriceCnyPerKwMonth",
    ] {
        if let Some(value) = data.get(key) {
            if !valid_decimal(value) {
                return false;
            }
        }
    }
    for key in ["rates", "components"] {
        if let Some(values) = data.get(key) {
            let Some(values) = values.as_array() else {
                return false;
            };
            if values.iter().any(|value| {
                value
                    .get("energyPrice")
                    .is_some_and(|price| !valid_decimal(price))
            }) {
                return false;
            }
        }
    }
    true
}

fn copy_record(
    tx: &Transaction<'_>,
    input: &CopyPriceLibraryRequest,
    item: &SelectedFormalRecord,
) -> Result<PersonalPriceRecord, String> {
    if item.catalog_type != "tou-plans" && item.catalog_type != "proxy-tariffs" {
        return Err("PRICE_LIBRARY_CATEGORY_UNSUPPORTED".to_owned());
    }
    if item
        .month
        .get(0..4)
        .and_then(|value| value.parse::<i64>().ok())
        != Some(input.year)
        || input
            .month
            .as_ref()
            .is_some_and(|month| month != &item.month)
    {
        return Err("PRICE_LIBRARY_MONTH_OUTSIDE_FILTER".to_owned());
    }
    let (start, end) = month_window(tx, &item.month)?;
    if !has_geo_binding(tx, input, &item.month)? {
        return Err("PRICE_LIBRARY_GEO_MISMATCH".to_owned());
    }
    let (release, mut data) = records_for(
        tx,
        &input.source_package_id,
        &item.catalog_type,
        &item.release_id,
    )?;
    if !covers(&release, &start, &end) || !matches!(release["schemaVersion"].as_str(),Some("3.0.0"|"4.0.0")) {
        return Err("PRICE_LIBRARY_FORMAL_RELEASE_NOT_CURRENT".to_owned());
    }
    if !is_latest_release(
        tx,
        &input.source_package_id,
        &item.catalog_type,
        &release,
        &start,
        &end,
    )? {
        return Err("PRICE_LIBRARY_FORMAL_RELEASE_SUPERSEDED".to_owned());
    }
    if item.catalog_type == "tou-plans" {
        let mappings =
            relation_values(tx, &input.source_package_id, "tou-plans", "sourceMappings")?;
        let sources: Vec<&Value> = mappings
            .iter()
            .filter(|value| value["targetPriceAreaObjectId"] == input.price_area_object_id)
            .collect();
        if sources.len() > 1 {
            return Err("PRICE_LIBRARY_TOU_SOURCE_AMBIGUOUS".to_owned());
        }
        let source = sources
            .first()
            .and_then(|value| value["sourcePriceAreaObjectId"].as_str())
            .unwrap_or(&input.price_area_object_id);
        if data["priceAreaObjectId"] != source {
            return Err("PRICE_LIBRARY_PRICE_AREA_MISMATCH".to_owned());
        }
        let month_number = item.month[5..7]
            .parse::<i64>()
            .map_err(|_| "PRICE_LIBRARY_MONTH_INVALID")?;
        let periods = data["periods"]
            .as_array()
            .ok_or("PRICE_LIBRARY_TOU_PERIODS_INVALID")?;
        let selected: Vec<Value> = periods
            .iter()
            .filter(|period| period["month"] == month_number)
            .cloned()
            .collect();
        if selected.is_empty() {
            return Err("PRICE_LIBRARY_TOU_MONTH_MISSING".to_owned());
        }
        data["periods"] = Value::Array(selected);
    } else {
        if data["priceAreaObjectId"] != input.price_area_object_id
            || data["billingPeriod"] != item.month
            || !matches_text(&input.filter.user_category, &data["userCategory"])
            || !matches_text(&input.filter.user_type, &data["userType"])
            || !matches_text(&input.filter.voltage_level, &data["voltageLevel"])
            || !matches_text(&input.filter.billing_mode, &data["billingMode"])
            || input
                .filter
                .tax_included
                .is_some_and(|expected| data["taxIncluded"] != expected)
        {
            return Err("PRICE_LIBRARY_FILTER_MISMATCH".to_owned());
        }
    }
    Ok(PersonalPriceRecord {
        catalog_type: item.catalog_type.clone(),
        month: item.month.clone(),
        source_release: release,
        data,
    })
}

fn current_filtered_selection(
    tx: &Transaction<'_>,
    input: &CopyPriceLibraryRequest,
) -> Result<HashSet<(String, String, String)>, String> {
    let months = match &input.month {
        Some(month) => vec![month.clone()],
        None => (1..=12)
            .map(|number| format!("{}-{number:02}", input.year))
            .collect(),
    };
    let mappings = relation_values(tx, &input.source_package_id, "tou-plans", "sourceMappings")?;
    let sources: Vec<&Value> = mappings
        .iter()
        .filter(|value| value["targetPriceAreaObjectId"] == input.price_area_object_id)
        .collect();
    if sources.len() > 1 {
        return Err("PRICE_LIBRARY_TOU_SOURCE_AMBIGUOUS".to_owned());
    }
    let tou_area = sources
        .first()
        .and_then(|value| value["sourcePriceAreaObjectId"].as_str())
        .unwrap_or(&input.price_area_object_id);
    let mut current = HashSet::new();
    for month in months {
        month_window(tx, &month)?;
        let mut tariff_keys = HashSet::new();
        let mut tou_data: Vec<Value> = Vec::new();
        for catalog_type in ["tou-plans", "proxy-tariffs"] {
            let area = if catalog_type == "tou-plans" {
                tou_area
            } else {
                &input.price_area_object_id
            };
            let mut stmt = tx.prepare("SELECT release_id FROM platform_catalog_record WHERE package_id = ?1 AND catalog_type = ?2 AND status = 'PUBLISHED' AND json_extract(data_json,'$.priceAreaObjectId') = ?3 AND (?2 = 'tou-plans' OR json_extract(data_json,'$.billingPeriod') = ?4)")
                .map_err(|error| error.to_string())?;
            let release_ids: Vec<String> = stmt
                .query_map(
                    params![
                        input.source_package_id,
                        catalog_type,
                        area,
                        month
                    ],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?
                .map(|row| row.map_err(|error| error.to_string()))
                .collect::<Result<_, _>>()?;
            drop(stmt);
            for release_id in release_ids {
                let candidate = SelectedFormalRecord {
                    catalog_type: catalog_type.to_owned(),
                    release_id,
                    month: month.clone(),
                };
                let Ok(record) = copy_record(tx, input, &candidate) else {
                    continue;
                };
                if catalog_type == "tou-plans" {
                    if !tou_data.is_empty() {
                        return Err("PRICE_LIBRARY_TOU_AMBIGUOUS".to_owned());
                    }
                    tou_data.push(record.data.clone());
                } else {
                    let dimensions = [
                        "userCategory",
                        "userType",
                        "voltageLevel",
                        "billingMode",
                        "taxIncluded",
                        "priceComponent",
                    ];
                    let key: Vec<(bool, Value)> = dimensions
                        .iter()
                        .map(|field| {
                            (
                                record.data.get(*field).is_some(),
                                record.data.get(*field).cloned().unwrap_or(Value::Null),
                            )
                        })
                        .collect();
                    let key = serde_json::to_string(&key).map_err(|error| error.to_string())?;
                    if !tariff_keys.insert(key) {
                        return Err("PRICE_LIBRARY_TARIFF_AMBIGUOUS".to_owned());
                    }
                }
                current.insert((
                    candidate.catalog_type,
                    candidate.release_id,
                    candidate.month,
                ));
            }
        }
    }
    Ok(current)
}

fn applicable_lists_overlap(left: &Value, right: &Value) -> bool {
    let values = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let left = values(left);
    let right = values(right);
    left.is_empty()
        || right.is_empty()
        || left
            .iter()
            .any(|value| value == "ALL" || right.contains(value))
        || right.iter().any(|value| value == "ALL")
}

fn decode_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PersonalPriceCopy> {
    let filter_json: String = row.get(6)?;
    let records_json: String = row.get(7)?;
    Ok(PersonalPriceCopy {
        copy_id: row.get(0)?,
        revision: row.get(1)?,
        display_name: row.get(2)?,
        source_package_id: row.get(3)?,
        region_object_id: row.get(4)?,
        price_area_object_id: row.get(5)?,
        filter: serde_json::from_str(&filter_json).map_err(|_| rusqlite::Error::InvalidQuery)?,
        records: serde_json::from_str(&records_json).map_err(|_| rusqlite::Error::InvalidQuery)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

pub fn read_personal_price_copy(
    db: &Connection,
    copy_id: &str,
) -> Result<Option<PersonalPriceCopy>, String> {
    db.query_row("SELECT copy_id,revision,display_name,source_package_id,region_object_id,price_area_object_id,filter_json,records_json,created_at,updated_at FROM personal_price_copy WHERE copy_id = ?1", [copy_id], decode_row)
        .optional().map_err(|error| error.to_string())
}

pub fn list_personal_price_copies(db: &Connection) -> Result<Vec<PersonalPriceCopy>, String> {
    let mut stmt = db.prepare("SELECT copy_id,revision,display_name,source_package_id,region_object_id,price_area_object_id,filter_json,records_json,created_at,updated_at FROM personal_price_copy ORDER BY updated_at DESC, copy_id")
        .map_err(|error| error.to_string())?;
    stmt.query_map([], decode_row)
        .map_err(|error| error.to_string())?
        .map(|row| row.map_err(|error| error.to_string()))
        .collect()
}

pub fn copy_price_library(
    db: &mut Connection,
    input: &CopyPriceLibraryRequest,
) -> Result<PersonalPriceCopy, String> {
    copy_from_source(db,input,None)
}

fn copy_from_source(db:&mut Connection,input:&CopyPriceLibraryRequest,context:Option<&crate::catalog_update::UpdateContext>)->Result<PersonalPriceCopy,String>{
    if input.source_package_id.len() != 64
        || input.year < 2000
        || input.year > 9999
        || input.selected.is_empty()
        || input.selected.len() > 1000
        || input.display_name.trim().is_empty()
        || input.display_name.chars().count() > 120
        || input.region_object_id.is_empty()
        || input.price_area_object_id.is_empty()
    {
        return Err("PRICE_LIBRARY_COPY_INVALID".to_owned());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let active: Option<String> = tx
        .query_row(
            "SELECT package_id FROM platform_catalog_active WHERE slot = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if context.is_none() && active.as_deref() != Some(input.source_package_id.as_str()) {
        return Err("PRICE_LIBRARY_PACKAGE_CHANGED".to_owned());
    }
    let mut seen = HashSet::new();
    let mut records = Vec::new();
    for item in &input.selected {
        if !seen.insert((
            item.catalog_type.as_str(),
            item.release_id.as_str(),
            item.month.as_str(),
        )) {
            return Err("PRICE_LIBRARY_DUPLICATE_SELECTION".to_owned());
        }
        if context.is_none(){records.push(copy_record(&tx, input, item)?);}
    }
    let current=if let Some(context)=context {
        records=crate::catalog_query_cache::copy_records(&tx,context,input)?;
        records.iter().map(|r|Ok((r.catalog_type.clone(),r.source_release["releaseId"].as_str().ok_or("PRICE_LIBRARY_FORMAL_RECORD_INVALID")?.to_string(),r.month.clone()))).collect::<Result<HashSet<_>,String>>()?
    }else{current_filtered_selection(&tx,input)?};
    let submitted: HashSet<(String, String, String)> = input
        .selected
        .iter()
        .map(|item| {
            (
                item.catalog_type.clone(),
                item.release_id.clone(),
                item.month.clone(),
            )
        })
        .collect();
    if submitted != current {
        return Err("PRICE_LIBRARY_SELECTION_CHANGED".to_owned());
    }
    if context.is_some() {
        // Match the original full-package copy path: preserve the submitted
        // order only after proving it is the complete current filtered set.
        let order: std::collections::HashMap<_, _> = input.selected.iter().enumerate()
            .map(|(index,item)|((item.catalog_type.as_str(),item.release_id.as_str(),item.month.as_str()),index)).collect();
        records.sort_by_key(|record| order[&(record.catalog_type.as_str(),record.source_release["releaseId"].as_str().unwrap(),record.month.as_str())]);
    }
    let copy_id = uuid::Uuid::new_v4().to_string();
    let filters = serde_json::to_string(input).map_err(|error| error.to_string())?;
    let records_json = serde_json::to_string(&records).map_err(|error| error.to_string())?;
    tx.execute("INSERT INTO personal_price_copy (copy_id,revision,display_name,source_package_id,region_object_id,price_area_object_id,filter_json,records_json,created_at,updated_at) VALUES (?1,1,?2,?3,?4,?5,?6,?7,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
        params![copy_id, input.display_name.trim(), input.source_package_id, input.region_object_id, input.price_area_object_id, filters, records_json]).map_err(|error| error.to_string())?;
    if let Some(context)=context{tx.execute("INSERT INTO personal_price_copy_source_scope(copy_id,source_scope_json) VALUES(?1,?2)",params![copy_id,serde_json::to_string(&context.scope).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;}
    let saved =
        read_personal_price_copy(&tx, &copy_id)?.ok_or("PRICE_LIBRARY_COPY_READBACK_FAILED")?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(saved)
}

pub(crate) fn copy_price_library_authenticated(db:&mut Connection,input:&CopyPriceLibraryRequest,gate:&crate::catalog_access::CatalogAccess)->Result<PersonalPriceCopy,String>{
    if let Some(active)=crate::catalog_package::active_identity(db)? {
        if active.package_id==input.source_package_id {
            let scope=serde_json::from_value(active.content_scope.ok_or("CATALOG_CONTENT_SCOPE_MISSING")?).map_err(|e|e.to_string())?;
            gate.require(&scope,"READ")?;return copy_price_library(db,input);
        }
    }
    let context=crate::catalog_query_cache::context_for_package(db,&input.source_package_id,gate)?;
    for feature in ["GEO_GRID","TOU_PERIOD","PROXY_TARIFF"] {
        if !context.scope.feature_codes.iter().any(|f|f==feature){return Err("CATALOG_CONTENT_SCOPE_MISMATCH".into());}
        let mut scope=context.scope.clone();scope.feature_codes=vec![feature.into()];gate.require(&scope,"READ")?;
    }
    copy_from_source(db,input,Some(&context))
}

pub(crate) fn personal_source_scope(db:&Connection,copy:&PersonalPriceCopy)->Result<crate::catalog_access::ContentScope,String>{
    let manifest:Option<String>=db.query_row("SELECT manifest_json FROM platform_catalog_package WHERE package_id=?1",[&copy.source_package_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let value=if let Some(raw)=manifest{serde_json::from_str::<Value>(&raw).map_err(|_|"PERSONAL_PRICE_SOURCE_SCOPE_MISSING")?["contentScope"].clone()}
        else{let raw:String=db.query_row("SELECT source_scope_json FROM personal_price_copy_source_scope WHERE copy_id=?1",[&copy.copy_id],|r|r.get(0)).map_err(|_|"PERSONAL_PRICE_SOURCE_SCOPE_MISSING")?;serde_json::from_str(&raw).map_err(|_|"PERSONAL_PRICE_SOURCE_SCOPE_MISSING")?};
    let scope:crate::catalog_access::ContentScope=serde_json::from_value(value).map_err(|_|"PERSONAL_PRICE_SOURCE_SCOPE_MISSING")?;scope.validate()?;Ok(scope)
}

pub fn save_personal_price_copy(
    db: &mut Connection,
    copy_id: &str,
    expected_revision: i64,
    display_name: &str,
    records: &[PersonalPriceRecord],
) -> Result<PersonalPriceCopy, String> {
    if display_name.trim().is_empty() || display_name.chars().count() > 120 || records.is_empty() {
        return Err("PRICE_LIBRARY_EDIT_INVALID".to_owned());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let before = read_personal_price_copy(&tx, copy_id)?.ok_or("PRICE_LIBRARY_COPY_MISSING")?;
    if before.revision != expected_revision {
        return Err("PRICE_LIBRARY_REVISION_CONFLICT".to_owned());
    }
    let mut seen = HashSet::new();
    for record in records {
        let release_id = record.source_release["releaseId"]
            .as_str()
            .ok_or("PRICE_LIBRARY_EDIT_INVALID")?;
        if !seen.insert((
            record.catalog_type.as_str(),
            release_id,
            record.month.as_str(),
        )) {
            return Err("PRICE_LIBRARY_DUPLICATE_SELECTION".to_owned());
        }
        let source = before
            .records
            .iter()
            .find(|old| {
                old.catalog_type == record.catalog_type
                    && old.month == record.month
                    && old.source_release["releaseId"] == release_id
            })
            .ok_or("PRICE_LIBRARY_EDIT_SOURCE_CHANGED")?;
        if source.source_release != record.source_release
            || !record.data.is_object()
            || record.data["priceAreaObjectId"] != source.data["priceAreaObjectId"]
            || (record.catalog_type == "proxy-tariffs"
                && record.data["billingPeriod"] != source.data["billingPeriod"])
        {
            return Err("PRICE_LIBRARY_EDIT_SOURCE_CHANGED".to_owned());
        }
        for key in [
            "sourceName",
            "sourceUrl",
            "sourceLevel",
            "sourceWorkbookSha256",
            "sourceSheetRow",
            "sourceLocator",
            "sourcePriceAreaName",
            "provinceCode",
            "publishDate",
            "collectDate",
            "baseReleaseId",
            "draftRevision",
            "currency",
            "energyUnit",
            "priceComponent",
            "dataStatus",
            "touPlanReleaseId",
        ] {
            if record.data.get(key) != source.data.get(key) {
                return Err("PRICE_LIBRARY_EDIT_SOURCE_CHANGED".to_owned());
            }
        }
        if record.catalog_type == "proxy-tariffs" && !valid_price_fields(&record.data) {
            return Err("PRICE_LIBRARY_PRICE_INVALID".to_owned());
        }
        if record.catalog_type == "tou-plans" {
            let periods = record.data["periods"]
                .as_array()
                .ok_or("PRICE_LIBRARY_TOU_PERIODS_INVALID")?;
            let month = record.month[5..7]
                .parse::<i64>()
                .map_err(|_| "PRICE_LIBRARY_MONTH_INVALID")?;
            if periods.is_empty()
                || periods.iter().any(|part| {
                    part["month"] != month
                        || !matches!(part["startMinute"].as_i64(), Some(0..=1439))
                        || !matches!(part["endMinute"].as_i64(), Some(1..=1440))
                        || part["startMinute"].as_i64() >= part["endMinute"].as_i64()
                })
            {
                return Err("PRICE_LIBRARY_TOU_PERIODS_INVALID".to_owned());
            }
            let mut by_day: HashMap<&str, Vec<(i64, i64)>> = HashMap::new();
            for part in periods {
                let day = part["dayTypeCode"]
                    .as_str()
                    .filter(|day| !day.is_empty())
                    .ok_or("PRICE_LIBRARY_TOU_DAY_TYPE_INVALID")?;
                by_day.entry(day).or_default().push((
                    part["startMinute"].as_i64().unwrap(),
                    part["endMinute"].as_i64().unwrap(),
                ));
            }
            for mut intervals in by_day.into_values() {
                intervals.sort_unstable();
                if intervals.windows(2).any(|window| window[0].1 > window[1].0) {
                    return Err("PRICE_LIBRARY_TOU_PERIODS_OVERLAP".to_owned());
                }
            }
        }
    }
    let records_json = serde_json::to_string(records).map_err(|error| error.to_string())?;
    let changed = tx.execute("UPDATE personal_price_copy SET revision = revision + 1,display_name = ?1,records_json = ?2,updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE copy_id = ?3 AND revision = ?4",
        params![display_name.trim(), records_json, copy_id, expected_revision]).map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("PRICE_LIBRARY_REVISION_CONFLICT".to_owned());
    }
    let saved =
        read_personal_price_copy(&tx, copy_id)?.ok_or("PRICE_LIBRARY_COPY_READBACK_FAILED")?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(saved)
}

pub fn delete_personal_price_copy(
    db: &mut Connection,
    copy_id: &str,
    expected_revision: i64,
) -> Result<(), String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let deleted = tx
        .execute(
            "DELETE FROM personal_price_copy WHERE copy_id = ?1 AND revision = ?2",
            params![copy_id, expected_revision],
        )
        .map_err(|error| error.to_string())?;
    if deleted != 1 {
        return Err("PRICE_LIBRARY_REVISION_CONFLICT".to_owned());
    }
    tx.commit().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::{Connection, params};
    use serde_json::json;

    const PACKAGE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const REGION: &str = "region-1";
    const AREA: &str = "area-1";
    const GEO: &str = "geo-release-1";
    const TOU: &str = "tou-release-1";
    const TARIFF: &str = "tariff-release-1";

    fn insert_record(
        db: &Connection,
        kind: &str,
        release_id: &str,
        object_id: &str,
        category: &str,
        data: serde_json::Value,
    ) {
        let schema = if kind == "geo-grid" { "2.0.0" } else { "3.0.0" };
        let release = json!({"releaseId":release_id,"objectId":object_id,"categoryCode":category,
            "schemaVersion":schema,"status":"PUBLISHED","validFrom":"2025-12-31T16:00:00Z",
            "validTo":null,"businessMonth":"2026-01",
            "businessEndMonth": if kind == "proxy-tariffs" { json!("2026-02") } else { Value::Null },
            "stoppedFromMonth":null,"scopeType":"GLOBAL","sourceRefs":[{"locator":"test/original"}],"version":1,"touPublishOrder":1});
        db.execute("INSERT INTO platform_catalog_record (package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES (?1,?2,?3,(SELECT count(*) FROM platform_catalog_record),?4,?5,?6,'PUBLISHED','2025-12-31T16:00:00Z',NULL,?7,?8)",
            params![PACKAGE, kind, release_id, object_id, category, schema, release.to_string(), data.to_string()]).unwrap();
    }

    fn db() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        db.execute("INSERT INTO platform_catalog_package (package_id,formal_revision,manifest_json,installed_at) VALUES (?1,1,'{}','2026-09-29T00:00:00Z')", [PACKAGE]).unwrap();
        db.execute(
            "INSERT INTO platform_catalog_active (slot,package_id) VALUES (1,?1)",
            [PACKAGE],
        )
        .unwrap();
        insert_record(
            &db,
            "geo-grid",
            GEO,
            "binding-1",
            "REGION_PRICE_AREA_BINDING",
            json!({"regionObjectId":REGION,"priceAreaObjectId":AREA,"coverageType":"PROVINCE_DEFAULT"}),
        );
        insert_record(
            &db,
            "tou-plans",
            TOU,
            "tou-1",
            "TOU_PLAN",
            json!({"priceAreaObjectId":AREA,"displayName":"原始分时","periods":[{"month":1,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":30,"tierCode":"VALLEY","order":1},{"month":2,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":60,"tierCode":"PEAK","order":2}]}),
        );
        insert_record(
            &db,
            "proxy-tariffs",
            TARIFF,
            "tariff-1",
            "PROXY_TARIFF",
            json!({"priceAreaObjectId":AREA,"billingPeriod":"2026-01","agencyPurchasePriceCnyPerKwh":"0","capacityPriceCnyPerKvaMonth":null,"pendingAgencyPriceText":"","rates":[{"tierCode":"FLAT","energyPrice":"0"}]}),
        );
        db
    }

    fn request() -> CopyPriceLibraryRequest {
        CopyPriceLibraryRequest {
            source_package_id: PACKAGE.to_owned(),
            region_object_id: REGION.to_owned(),
            price_area_object_id: AREA.to_owned(),
            year: 2026,
            month: Some("2026-01".to_owned()),
            display_name: "2026年1月个人电价".to_owned(),
            filter: CopyFilter::default(),
            selected: vec![
                SelectedFormalRecord {
                    catalog_type: "tou-plans".to_owned(),
                    release_id: TOU.to_owned(),
                    month: "2026-01".to_owned(),
                },
                SelectedFormalRecord {
                    catalog_type: "proxy-tariffs".to_owned(),
                    release_id: TARIFF.to_owned(),
                    month: "2026-01".to_owned(),
                },
            ],
        }
    }

    #[test]
    fn personal_price_library_rejects_missing_explicit_geo_month_without_timestamp_fallback() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET release_json=json_remove(release_json, '$.businessMonth') WHERE release_id=?1", [GEO]).unwrap();
        assert_eq!(copy_price_library(&mut db, &request()).unwrap_err(), "PRICE_LIBRARY_GEO_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_actual_cross_area_tou_without_mapping() {
        let mut db = db();
        db.execute("DELETE FROM platform_catalog_record WHERE release_id=?1", [TARIFF]).unwrap();
        db.execute("UPDATE platform_catalog_record SET data_json=json_set(data_json, '$.priceAreaObjectId', 'other-target') WHERE release_id=?1", [GEO]).unwrap();
        let mut input = request();
        input.price_area_object_id = "other-target".into();
        input.selected.retain(|item| item.catalog_type == "tou-plans");
        // GEO really applies to the target; the selected TOU still belongs to another area.
        assert!(has_geo_binding(&db, &input, "2026-01").unwrap());
        assert_eq!(copy_price_library(&mut db, &input).unwrap_err(), "PRICE_LIBRARY_PRICE_AREA_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_actual_cross_area_tariff() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET data_json=json_set(data_json, '$.priceAreaObjectId', 'other-source') WHERE release_id=?1", [TARIFF]).unwrap();
        assert!(has_geo_binding(&db, &request(), "2026-01").unwrap());
        assert_eq!(copy_price_library(&mut db, &request()).unwrap_err(), "PRICE_LIBRARY_FILTER_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_copies_shared_source_tou_only_and_preserves_real_source() {
        let fixture: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/catalog-current-behavior.json")).unwrap();
        let case = fixture["cases"].as_array().unwrap().iter()
            .find(|case| case["caseId"] == "legitimate-shared-source").unwrap();
        let context = &case["input"]["selectionContext"];
        let target = context["targetPriceAreaObjectId"].as_str().unwrap();
        let source = context["sourcePriceAreaObjectId"].as_str().unwrap();
        let month = context["month"].as_str().unwrap();
        let mut db = db();
        db.execute("DELETE FROM platform_catalog_record WHERE release_id=?1", [TARIFF]).unwrap();
        db.execute("UPDATE platform_catalog_record SET release_json=json_set(release_json, '$.businessMonth', ?1) WHERE release_id IN (?2,?3)", params![month,GEO,TOU]).unwrap();
        db.execute("UPDATE platform_catalog_record SET data_json=json_set(data_json, '$.priceAreaObjectId', ?1) WHERE release_id=?2", params![target,GEO]).unwrap();
        db.execute("UPDATE platform_catalog_record SET data_json=json_set(data_json, '$.priceAreaObjectId', ?1, '$.periods', json(?2)) WHERE release_id=?3",
            params![source,json!([{"month":7,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":60,"tierCode":"FLAT","order":1}]).to_string(),TOU]).unwrap();
        let mut input = request();
        input.price_area_object_id = target.into();
        input.year = 2031;
        input.month = Some(month.into());
        input.selected.retain(|item| item.catalog_type == "tou-plans");
        input.selected[0].month = month.into();
        assert_ne!(target, source);
        assert!(has_geo_binding(&db, &input, month).unwrap());
        assert_eq!(copy_price_library(&mut db, &input).unwrap_err(), "PRICE_LIBRARY_PRICE_AREA_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
        let mapping = json!({"targetPriceAreaObjectId":target,"sourcePriceAreaObjectId":source});
        db.execute("INSERT INTO platform_catalog_relation (package_id,catalog_type,relation_type,ordinal,payload_json) VALUES (?1,'tou-plans','sourceMappings',0,?2)", params![PACKAGE,mapping.to_string()]).unwrap();
        let copy = copy_price_library(&mut db, &input).unwrap();
        assert_eq!(copy.price_area_object_id, target);
        assert_eq!(copy.records.len(), 1);
        assert_eq!(copy.records[0].catalog_type, "tou-plans");
        assert_eq!(copy.records[0].data["priceAreaObjectId"], source);
        assert_eq!(copy.records[0].month, month);
        assert_eq!(copy.records[0].source_release["releaseId"], TOU);
        assert_eq!(read_personal_price_copy(&db, &copy.copy_id).unwrap(), Some(copy));
    }

    #[test]
    fn personal_price_library_tou_copy_ignores_tariff_enterprise_filters() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET data_json = json_set(data_json, '$.applicableUserCategories', json(?1), '$.applicableUserTypes', json(?2)) WHERE release_id = ?3",
            params![json!(["旧分类标识"]).to_string(), json!(["两部制"]).to_string(), TOU]).unwrap();
        db.execute("UPDATE platform_catalog_record SET data_json = json_set(data_json, '$.userCategory', ?1, '$.userType', ?2, '$.voltageLevel', ?3, '$.billingMode', ?4) WHERE release_id = ?5",
            params!["工商业用电", "常规代理购电", "1-10千伏", "两部制", TARIFF]).unwrap();
        let mut input = request();
        input.filter.user_category = Some("工商业用电".to_owned());
        input.filter.user_type = Some("常规代理购电".to_owned());
        input.filter.voltage_level = Some("1-10千伏".to_owned());
        input.filter.billing_mode = Some("两部制".to_owned());
        let copy = copy_price_library(&mut db, &input).unwrap();
        assert_eq!(copy.records.len(), 2);
        assert_eq!(copy.records[0].data["periods"].as_array().unwrap().len(), 1);
        assert_eq!(read_personal_price_copy(&db, &copy.copy_id).unwrap(), Some(copy));
    }

    #[test]
    fn personal_price_library_copy_single_month_is_atomic_and_exact() {
        let mut db = db();
        let copy = copy_price_library(&mut db, &request()).unwrap();
        assert_eq!(copy.revision, 1);
        assert_eq!(copy.records.len(), 2);
        assert!(copy.records.iter().all(|record| record.month == "2026-01"));
        assert_eq!(copy.records[0].data["periods"].as_array().unwrap().len(), 1);
        assert_eq!(copy.records[1].data["agencyPurchasePriceCnyPerKwh"], "0");
        assert!(copy.records[1].data["capacityPriceCnyPerKvaMonth"].is_null());
        assert_eq!(copy.records[1].data["pendingAgencyPriceText"], "");
        assert_eq!(
            read_personal_price_copy(&db, &copy.copy_id).unwrap(),
            Some(copy)
        );
    }

    #[test]
    fn personal_price_library_can_copy_only_the_available_tou_category() {
        let mut db = db();
        db.execute(
            "DELETE FROM platform_catalog_record WHERE release_id = ?1",
            [TARIFF],
        )
        .unwrap();
        let mut input = request();
        input
            .selected
            .retain(|item| item.catalog_type == "tou-plans");
        let copy = copy_price_library(&mut db, &input).unwrap();
        assert_eq!(copy.records.len(), 1);
        assert_eq!(copy.records[0].catalog_type, "tou-plans");
        assert_eq!(
            read_personal_price_copy(&db, &copy.copy_id).unwrap(),
            Some(copy)
        );
    }

    #[test]
    fn personal_price_library_rejects_partial_current_filter_results() {
        let mut db = db();
        let mut input = request();
        input.selected.pop();
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_two_current_tariffs_with_the_same_business_key() {
        let mut db = db();
        insert_record(
            &db,
            "proxy-tariffs",
            "tariff-release-2",
            "tariff-2",
            "PROXY_TARIFF",
            json!({"priceAreaObjectId":AREA,"billingPeriod":"2026-01","agencyPurchasePriceCnyPerKwh":"0.5","capacityPriceCnyPerKvaMonth":null,"pendingAgencyPriceText":"","rates":[{"tierCode":"FLAT","energyPrice":"0.5"}]}),
        );
        let mut input = request();
        input.selected.push(SelectedFormalRecord {
            catalog_type: "proxy-tariffs".to_owned(),
            release_id: "tariff-release-2".to_owned(),
            month: "2026-01".to_owned(),
        });
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_two_current_tou_even_with_disjoint_enterprise_categories() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET data_json = json_set(data_json, '$.applicableUserCategories', json('[\"INDUSTRIAL\"]')) WHERE release_id = ?1", [TOU]).unwrap();
        insert_record(
            &db,
            "tou-plans",
            "tou-release-2",
            "tou-2",
            "TOU_PLAN",
            json!({"priceAreaObjectId":AREA,"applicableUserCategories":["COMMERCIAL"],"periods":[{"month":1,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":60,"tierCode":"PEAK","order":1}]}),
        );
        let mut input = request();
        input.selected.push(SelectedFormalRecord {
            catalog_type: "tou-plans".to_owned(),
            release_id: "tou-release-2".to_owned(),
            month: "2026-01".to_owned(),
        });
        // Approved current-month TOU identity is area/month, not enterprise labels.
        assert_eq!(copy_price_library(&mut db, &input).unwrap_err(), "PRICE_LIBRARY_TOU_AMBIGUOUS");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_overlapping_tou_categories_without_partial_copy() {
        let mut db = db();
        insert_record(
            &db,
            "tou-plans",
            "tou-release-2",
            "tou-2",
            "TOU_PLAN",
            json!({"priceAreaObjectId":AREA,"periods":[{"month":1,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":60,"tierCode":"PEAK","order":1}]}),
        );
        let mut input = request();
        input.selected.push(SelectedFormalRecord {
            catalog_type: "tou-plans".to_owned(),
            release_id: "tou-release-2".to_owned(),
            month: "2026-01".to_owned(),
        });
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_copy_failure_leaves_no_half_copy() {
        let mut db = db();
        let mut input = request();
        input.selected[1].release_id = "missing".to_owned();
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_rejects_stale_package_and_nonmatching_filter() {
        let mut db = db();
        let mut input = request();
        input.source_package_id = "b".repeat(64);
        assert!(copy_price_library(&mut db, &input).is_err());
        input.source_package_id = PACKAGE.to_owned();
        input.filter.user_category = Some("居民生活用电".to_owned());
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_does_not_revive_a_deleted_geo_binding() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET release_json=json_set(release_json, '$.businessMonth', '2025-12', '$.businessEndMonth', '2026-01') WHERE release_id=?1", [GEO]).unwrap();
        let absence = json!({"categoryCode":"REGION_PRICE_AREA_BINDING","businessKey":{"regionObjectId":REGION,"coverageType":"PROVINCE_DEFAULT"},"validFrom":"2026-01-01T00:00:00Z","validTo":null});
        db.execute("INSERT INTO platform_catalog_relation (package_id,catalog_type,relation_type,ordinal,payload_json) VALUES (?1,'geo-grid','absences',0,?2)", params![PACKAGE, absence.to_string()]).unwrap();
        assert_eq!(copy_price_library(&mut db, &request()).unwrap_err(), "PRICE_LIBRARY_GEO_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_does_not_revive_a_superseded_geo_binding() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET release_json=json_set(release_json, '$.stoppedFromMonth', '2026-01') WHERE release_id=?1", [GEO]).unwrap();
        let newer = json!({"releaseId":"geo-release-inactive","objectId":"binding-1","categoryCode":"REGION_PRICE_AREA_BINDING","schemaVersion":"2.0.0","status":"INACTIVE","validFrom":"2025-12-31T16:00:00Z","validTo":null,"scopeType":"GLOBAL","businessMonth":"2026-01","businessEndMonth":null,"stoppedFromMonth":"2026-01","sourceRefs":[],"version":2});
        db.execute("INSERT INTO platform_catalog_record (package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES (?1,'geo-grid','geo-release-inactive',98,'binding-1','REGION_PRICE_AREA_BINDING','2.0.0','INACTIVE','2025-12-31T16:00:00Z',NULL,?2,?3)", params![PACKAGE, newer.to_string(), json!({"regionObjectId":REGION,"priceAreaObjectId":AREA,"coverageType":"PROVINCE_DEFAULT"}).to_string()]).unwrap();
        assert_eq!(copy_price_library(&mut db, &request()).unwrap_err(), "PRICE_LIBRARY_GEO_MISMATCH");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_does_not_revive_an_old_tariff_release() {
        let mut db = db();
        db.execute("UPDATE platform_catalog_record SET release_json=json_set(release_json, '$.stoppedFromMonth', '2026-01') WHERE release_id=?1", [TARIFF]).unwrap();
        let newer = json!({"releaseId":"tariff-release-inactive","objectId":"tariff-1","categoryCode":"PROXY_TARIFF","schemaVersion":"3.0.0","status":"INACTIVE","validFrom":"2025-12-31T16:00:00Z","validTo":null,"scopeType":"GLOBAL","businessMonth":"2026-01","businessEndMonth":null,"stoppedFromMonth":"2026-01","sourceRefs":[],"version":2});
        db.execute("INSERT INTO platform_catalog_record (package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,valid_to,release_json,data_json) VALUES (?1,'proxy-tariffs','tariff-release-inactive',99,'tariff-1','PROXY_TARIFF','3.0.0','INACTIVE','2025-12-31T16:00:00Z',NULL,?2,?3)", params![PACKAGE, newer.to_string(), json!({"priceAreaObjectId":AREA,"billingPeriod":"2026-01"}).to_string()]).unwrap();
        assert_eq!(copy_price_library(&mut db, &request()).unwrap_err(), "PRICE_LIBRARY_FORMAL_RELEASE_NOT_CURRENT");
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
    }

    #[test]
    fn personal_price_library_revision_conflict_and_delete_do_not_touch_formal_rows() {
        let mut db = db();
        let copy = copy_price_library(&mut db, &request()).unwrap();
        let mut edited = copy.records.clone();
        edited[1].data["agencyPurchasePriceCnyPerKwh"] = json!("0.234500");
        let saved =
            save_personal_price_copy(&mut db, &copy.copy_id, 1, "我的电价", &edited).unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(
            saved.records[1].data["agencyPurchasePriceCnyPerKwh"],
            "0.234500"
        );
        assert!(save_personal_price_copy(&mut db, &copy.copy_id, 1, "旧窗口", &edited).is_err());
        assert!(delete_personal_price_copy(&mut db, &copy.copy_id, 1).is_err());
        delete_personal_price_copy(&mut db, &copy.copy_id, 2).unwrap();
        assert_eq!(read_personal_price_copy(&db, &copy.copy_id).unwrap(), None);
        let formal: String = db.query_row("SELECT json_extract(data_json,'$.agencyPurchasePriceCnyPerKwh') FROM platform_catalog_record WHERE release_id = ?1", [TARIFF], |row| row.get(0)).unwrap();
        assert_eq!(formal, "0");
    }

    #[test]
    fn personal_price_library_rejects_mutating_original_source_metadata() {
        let mut db = db();
        let copy = copy_price_library(&mut db, &request()).unwrap();
        let mut edited = copy.records.clone();
        edited[1].data["sourceName"] = json!("伪造来源");
        assert!(save_personal_price_copy(&mut db, &copy.copy_id, 1, "我的电价", &edited).is_err());
        assert_eq!(
            read_personal_price_copy(&db, &copy.copy_id)
                .unwrap()
                .unwrap()
                .revision,
            1
        );
    }

    #[test]
    fn personal_price_library_rejects_non_decimal_prices_without_losing_edited_copy() {
        let mut db = db();
        let copy = copy_price_library(&mut db, &request()).unwrap();
        let mut edited = copy.records.clone();
        edited[1].data["agencyPurchasePriceCnyPerKwh"] = json!("不是价格");
        assert!(save_personal_price_copy(&mut db, &copy.copy_id, 1, "我的电价", &edited).is_err());
        assert_eq!(
            read_personal_price_copy(&db, &copy.copy_id)
                .unwrap()
                .unwrap(),
            copy
        );
    }

    #[test]
    fn personal_price_library_rejects_overlapping_same_day_tou_intervals_without_full_day_gate() {
        let mut db = db();
        let copy = copy_price_library(&mut db, &request()).unwrap();
        let mut edited = copy.records.clone();
        edited[0].data["periods"] = json!([
            {"month":1,"dayTypeCode":"ORDINARY","startMinute":0,"endMinute":60,"tierCode":"VALLEY","order":1},
            {"month":1,"dayTypeCode":"ORDINARY","startMinute":30,"endMinute":90,"tierCode":"PEAK","order":2}
        ]);
        assert!(save_personal_price_copy(&mut db, &copy.copy_id, 1, "我的分时", &edited).is_err());
        assert_eq!(
            read_personal_price_copy(&db, &copy.copy_id).unwrap(),
            Some(copy.clone())
        );
        edited[0].data["periods"][1]["startMinute"] = json!(60);
        let saved =
            save_personal_price_copy(&mut db, &copy.copy_id, 1, "我的分时", &edited).unwrap();
        assert_eq!(
            saved.records[0].data["periods"].as_array().unwrap().len(),
            2
        );
    }

    #[test]
    #[ignore = "requires the exact Backend-published dev GLOBAL artifact directory in YHC_TEST_FORMAL_ARTIFACT_DIR"]
    fn personal_price_library_real_jilin_single_month_survives_reopen_and_delete() {
        let artifact_dir = std::path::PathBuf::from(
            std::env::var("YHC_TEST_FORMAL_ARTIFACT_DIR").expect("set exact artifact dir"),
        );
        let manifest = std::fs::read(artifact_dir.join("manifest.json")).unwrap();
        let chunks: Vec<(String, Vec<u8>)> =
            ["geo-grid.json", "tou-plans.json", "proxy-tariffs.json"]
                .into_iter()
                .map(|name| {
                    (
                        name.to_owned(),
                        std::fs::read(artifact_dir.join(name)).unwrap(),
                    )
                })
                .collect();
        let db_path = std::env::temp_dir().join(format!(
            "yhc-personal-price-real-test-{}.sqlite3",
            uuid::Uuid::new_v4()
        ));
        let mut db = crate::working_draft::open_database(&db_path).unwrap();
        let installed =
            crate::catalog_package::verify_and_install_package(&mut db, &manifest, &chunks)
                .unwrap();
        assert_eq!(
            installed.package_id,
            "e9a54635c7b97ed500eeefc689f894db583d46f18784e541ddda1750319592dd"
        );
        let mut input = CopyPriceLibraryRequest {
            source_package_id: installed.package_id,
            region_object_id: "c1a00517-368e-5111-82db-4c5aac9baf13".to_owned(),
            price_area_object_id: "01e45dfc-a906-5dac-a09d-e9e04a8d10ba".to_owned(),
            year: 2026,
            month: Some("2026-01".to_owned()),
            display_name: "吉林省网 2026-01 本机测试副本".to_owned(),
            filter: CopyFilter {
                voltage_level: Some("1-10千伏".to_owned()),
                billing_mode: Some("单一制".to_owned()),
                ..CopyFilter::default()
            },
            selected: vec![
                SelectedFormalRecord {
                    catalog_type: "tou-plans".to_owned(),
                    release_id: "0a88a95f-700f-5feb-8268-bdc10db08e33".to_owned(),
                    month: "2026-01".to_owned(),
                },
                SelectedFormalRecord {
                    catalog_type: "proxy-tariffs".to_owned(),
                    release_id: "ee5f50a8-6bca-59a2-94b1-ca4edf858997".to_owned(),
                    month: "2026-01".to_owned(),
                },
            ],
        };
        input.selected[1].release_id = "missing".to_owned();
        assert!(copy_price_library(&mut db, &input).is_err());
        assert!(list_personal_price_copies(&db).unwrap().is_empty());
        input.selected[1].release_id = "ee5f50a8-6bca-59a2-94b1-ca4edf858997".to_owned();
        let copied = copy_price_library(&mut db, &input).unwrap();
        assert_eq!(copied.records.len(), 2);
        assert!(
            copied
                .records
                .iter()
                .all(|record| record.month == "2026-01")
        );
        assert_eq!(
            copied.records[1].data["agencyPurchasePriceCnyPerKwh"],
            "0.34154"
        );
        let mut edited = copied.records.clone();
        edited[1].data["agencyPurchasePriceCnyPerKwh"] = json!("0.34567");
        let saved = save_personal_price_copy(
            &mut db,
            &copied.copy_id,
            copied.revision,
            &copied.display_name,
            &edited,
        )
        .unwrap();
        drop(db);
        let mut reopened = crate::working_draft::open_database(&db_path).unwrap();
        let readback = read_personal_price_copy(&reopened, &copied.copy_id)
            .unwrap()
            .unwrap();
        assert_eq!(readback, saved);
        assert_eq!(
            readback.records[1].data["agencyPurchasePriceCnyPerKwh"],
            "0.34567"
        );
        delete_personal_price_copy(&mut reopened, &copied.copy_id, saved.revision).unwrap();
        assert!(
            read_personal_price_copy(&reopened, &copied.copy_id)
                .unwrap()
                .is_none()
        );
        let formal: String = reopened.query_row("SELECT json_extract(data_json,'$.agencyPurchasePriceCnyPerKwh') FROM platform_catalog_record WHERE release_id = ?1", ["ee5f50a8-6bca-59a2-94b1-ca4edf858997"], |row| row.get(0)).unwrap();
        assert_eq!(formal, "0.34154");
        drop(reopened);
        std::fs::remove_file(db_path).unwrap();
    }
    #[test]
    fn county_copy_uses_the_current_inherited_binding_and_keeps_exact_values() {
        let mut db=db();
        db.execute("UPDATE platform_catalog_package SET manifest_json=?1 WHERE package_id=?2",params![json!({"contractVersion":"3.0.0"}).to_string(),PACKAGE]).unwrap();
        insert_record(&db,"geo-grid","province-release",REGION,"ADMIN_REGION",json!({"level":"PROVINCE","regionCode":"CN_TEST","parentRegionReleaseId":null,"active":true}));
        insert_record(&db,"geo-grid","county-release","county","ADMIN_REGION",json!({"level":"COUNTY","regionCode":"CN_TEST_COUNTY","parentRegionReleaseId":"province-release","active":true}));
        insert_record(&db,"geo-grid","area-release",AREA,"PRICE_AREA",json!({"priceAreaCode":"CN_TEST"}));
        let mut input=request();input.region_object_id="county".into();
        let copied=copy_price_library(&mut db,&input).unwrap();
        assert_eq!(copied.region_object_id,"county");
        assert_eq!(copied.records[1].data["agencyPurchasePriceCnyPerKwh"],"0");
        assert!(copied.records[1].data["capacityPriceCnyPerKvaMonth"].is_null());
        assert_eq!(read_personal_price_copy(&db,&copied.copy_id).unwrap().unwrap(),copied);
    }

    #[test]
    fn personal_copy_excludes_replaced_geo_and_accepts_valid_replacement(){
        let mut db=db();let input=request();
        db.execute("INSERT INTO platform_catalog_relation VALUES (?1,'geo-grid','selectionExclusions',0,?2)",params![PACKAGE,json!({"releaseId":GEO,"reason":"REPLACED_GEO_BINDING"}).to_string()]).unwrap();
        assert!(!has_geo_binding(&db,&input,"2026-01").unwrap());
        assert!(copy_price_library(&mut db,&input).is_err());
        insert_record(&db,"geo-grid","replacement","binding-1","REGION_PRICE_AREA_BINDING",json!({"regionObjectId":REGION,"priceAreaObjectId":AREA,"coverageType":"PROVINCE_DEFAULT"}));
        assert!(has_geo_binding(&db,&input,"2026-01").unwrap());
        copy_price_library(&mut db,&input).unwrap();
    }

    #[test]
    fn legacy_personal_copy_remains_selectable_after_business_install(){
        let mut db=db();let copy=copy_price_library(&mut db,&request()).unwrap();
        db.execute("UPDATE platform_catalog_package SET manifest_json=?1 WHERE package_id=?2",params![json!({"contentScope":{"countryCode":"CN","scopeType":"GLOBAL","ownerOemId":null,"featureCodes":["GEO_GRID","TOU_PERIOD","PROXY_TARIFF"]}}).to_string(),PACKAGE]).unwrap();
        let example:Value=serde_json::from_str(include_str!("../../../../contracts/catalog/data-distribution/business-1/examples/cn.json")).unwrap();
        let bytes=|v:&Value|{let mut b=serde_json::to_vec(v).unwrap();b.push(b'\n');b};
        let chunks:Vec<_>=example["chunks"].as_object().unwrap().iter().map(|(k,v)|(k.clone(),bytes(v))).collect();
        crate::catalog_package::verify_and_install_package(&mut db,&bytes(&example["manifest"]),&chunks).unwrap();
        assert_eq!(read_personal_price_copy(&db,&copy.copy_id).unwrap().unwrap(),copy);
        let record=copy.records.iter().find(|r|r.catalog_type=="proxy-tariffs").unwrap();let r=&record.source_release;
        use sha2::{Digest,Sha256};
        let selection=json!({"source":"PERSONAL","copyId":copy.copy_id,"copyRevision":copy.revision,"priceAreaObjectId":copy.price_area_object_id,"month":record.month,"packageId":copy.source_package_id,
          "objectId":r["objectId"],"releaseId":r["releaseId"],"categoryCode":r["categoryCode"],"schemaVersion":r["schemaVersion"],"scopeType":r["scopeType"],"validFrom":r["validFrom"],"validTo":r["validTo"],"sourceRefs":r["sourceRefs"],"sourceRelease":r,"data":record.data,"contentHash":format!("{:x}",Sha256::digest(serde_json::to_vec(&record.data).unwrap()))});
        struct Allowed;
        impl crate::catalog_access::CatalogAccessProvider for Allowed {fn decide(&self,request:&Value)->Result<Value,String>{Ok(json!({"request":request,"decision":{"contractVersion":"1.0.0","kind":"DECISION","allowed":true,"reason":"ALLOWED_EDITION"}}))}}
        let gate=crate::catalog_access::CatalogAccess(Some(std::sync::Arc::new(Allowed)));
        crate::catalog_access::verify_new_selections(&db,&json!({"countryCode":"CN","geoSelection":null,"tariffSelection":selection}),None,&gate).unwrap();
    }
}

#[cfg(test)]
mod stage3_month_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn personal_price_library_explicit_month_ignores_technical_timestamp_and_preserves_gap_stop() {
        let mut release=json!({"status":"PUBLISHED","validFrom":"2099-09-30T23:59:59Z",
            "businessMonth":"2031-06","businessEndMonth":"2031-08","stoppedFromMonth":"2031-07"});
        assert!(covers(&release,"2031-06","2031-07"));
        assert!(!covers(&release,"2031-07","2031-08"));
        release["stoppedFromMonth"]=Value::Null;
        release["businessEndMonth"]=json!("2031-07");
        assert!(!covers(&release,"2031-07","2031-08"));
    }

}
