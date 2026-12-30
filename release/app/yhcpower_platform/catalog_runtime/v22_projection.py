"""Formal V22 tariff row serialization shared by Admin and consumer queries."""

from __future__ import annotations

from typing import Any, Mapping
from uuid import UUID

from .models import CatalogRuntimeError


def _instant(value: Any) -> str | None:
    return None if value is None else value.isoformat().replace("+00:00", "Z")


def _number(value: Any) -> str | None:
    """One exact text representation for Admin, API and package consumers."""
    return None if value is None else str(value)


def project_v22_catalog_record(row: Mapping[str, Any]) -> dict[str, Any]:
    source = {
        "sourceId": str(row["source_id"]),
        "sourceTypeCode": row["source_type_code"],
        "locator": row["source_ref_locator"],
        "version": row["source_version"],
        "sha256": row["source_sha256"],
    }
    release = {
        "contractVersion": "1.0.0", "categoryCode": "PROXY_TARIFF",
        "objectId": str(row["object_id"]), "releaseId": str(row["release_id"]),
        "version": row["version"], "scopeType": row["scope_type"],
        "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
        "status": row["status"], "validFrom": _instant(row["valid_from"]),
        "validTo": _instant(row["valid_to"]), "sourceRefs": [source],
        "createdAt": _instant(row["created_at"]), "createdBy": str(row["created_by"]),
        "publishedAt": _instant(row["published_at"]),
        "publishedBy": None if row["published_by"] is None else str(row["published_by"]),
        "schemaVersion": row["schema_version"],
        "businessMonth": row.get("business_month"),
        "businessEndMonth": row.get("business_end_month"),
        "stoppedFromMonth": row.get("stopped_from_month"),
    }
    data = {
        "priceAreaObjectId": str(row["price_area_object_id"]),
        "priceAreaReleaseId": str(row["price_area_release_id"]),
        "touPlanReleaseId": None if row.get("tou_plan_release_id") is None else str(row["tou_plan_release_id"]),
        "pendingComponentCodes": list(row.get("pending_component_codes", [])),
        "sourcePriceAreaName": row["source_price_area_name"],
        "provinceCode": row["province_code"],
        "billingPeriod": row["billing_period"],
        "userCategory": row["user_category"], "userType": row["user_type"],
        "billingMode": row["billing_mode"], "voltageLevel": row["voltage_level"],
        "city": None, "gridZone": None, "capacityBand": None,
        "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": row["tax_included"],
        "agencyPurchasePriceCnyPerKwh": _number(row["agency_price_cny_kwh"]),
        "pendingAgencyPriceText": row["pending_agency_price_text"],
        "rates": [{"tierCode": item["tierCode"], "energyPrice": _number(item["energyPrice"])} for item in row["rates_json"]],
        "components": [{"componentCode": item["componentCode"], "energyPrice": _number(item["energyPrice"])} for item in row["components_json"]],
        "otherAreaMonthCategoryText": row["other_area_month_category_text"],
        "demandPriceCnyPerKwMonth": _number(row["demand_price_cny_per_kw_month"]),
        "capacityPriceCnyPerKvaMonth": _number(row["capacity_price_cny_per_kva_month"]),
        "sourceWorkbookSha256": row["workbook_sha256"],
        "sourceSheetRow": row["sheet_row"], "sourceLocator": row["source_locator"],
        "baseReleaseId": None if row.get("base_release_id") is None else str(row["base_release_id"]),
        "draftRevision": row.get("draft_revision", 1),
        "priceComponent": "TOTAL_RETAIL_TOU",
        "dataStatus": ("V22_ADMIN_CORRECTION"
            if row.get("base_release_id") or (row.get("draft_revision") or 1) > 1
            else row["data_status"] if row.get("data_status") in ("V22_APPROVED", "V22_ADMIN_CORRECTION")
            else "V22_APPROVED"),
    }
    return {"release": release, "data": data}


def v22_proxy_validation_record(record: dict[str, Any]) -> dict[str, Any]:
    """Validate the existing Proxy business payload without its V22 view metadata.

    This is an internal DTO adapter, not another stored value or supply path.
    The full A-AA projection remains the record returned to consumers.
    """
    from ..proxy_tariff import ProxyTariffDataV3
    aliases = {field.alias for field in ProxyTariffDataV3.model_fields.values()}
    data = {name: value for name, value in record["data"].items() if name in aliases}
    data.setdefault("touPlanReleaseId", None)
    return {"release": record["release"], "data": data}


async def hydrate_v22_catalog_record(connection: Any, release_id: str) -> dict[str, Any]:
    row = await connection.fetchrow("""SELECT cr.release_id,cr.object_id,cr.version,cr.status,
            cr.valid_from,cr.valid_to,cr.created_at,cr.created_by,cr.published_at,cr.published_by,
            cr.schema_version,co.scope_type,co.owner_oem_id,
            p.price_area_object_id,p.price_area_release_id,p.billing_period,p.user_category,
            p.user_type,p.billing_mode,p.voltage_level,p.tax_included,p.tou_plan_release_id,p.pending_component_codes,
            p.demand_price_cny_per_kw_month,p.capacity_price_cny_per_kva_month,p.data_status,
            d.source_price_area_name,d.province_code,d.agency_price_cny_kwh,
            d.pending_agency_price_text,d.other_area_month_category_text,
            d.workbook_sha256,d.sheet_row,d.source_locator,d.base_release_id,d.draft_revision,
            month.business_month,month.business_end_month,month.stopped_from_month
        FROM proxy_tariff_v22_detail d JOIN proxy_tariff_v3 p USING(release_id)
        JOIN catalog_release cr USING(release_id) JOIN catalog_object co USING(object_id)
        LEFT JOIN public.catalog_release_business_month month ON month.release_id=cr.release_id
        WHERE d.release_id=$1::uuid AND co.category_code='PROXY_TARIFF'""", UUID(release_id))
    if row is None:
        raise CatalogRuntimeError("NOT_FOUND", "V22 tariff release was not found.", status_code=404)
    rates = await connection.fetch("SELECT tier_code,energy_price FROM proxy_tariff_rate_v3 WHERE release_id=$1::uuid ORDER BY tier_code", UUID(release_id))
    components = await connection.fetch("SELECT component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$1::uuid ORDER BY component_code", UUID(release_id))
    source = await connection.fetchrow("""SELECT source_id,source_type_code,locator,source_version,sha256
        FROM catalog_release_source WHERE release_id=$1::uuid
        ORDER BY CASE WHEN source_type_code='APPROVED_V22_WORKBOOK_ROW' THEN 0 ELSE 1 END,source_id LIMIT 1""", UUID(release_id))
    if source is None:
        raise CatalogRuntimeError("SOURCE_REQUIRED", "V22 tariff release has no source reference.", status_code=500)
    projected = project_v22_catalog_record({**dict(row), "source_id": source["source_id"],
        "source_type_code": source["source_type_code"], "source_ref_locator": source["locator"],
        "source_version": source["source_version"], "source_sha256": source["sha256"],
        "rates_json": [{"tierCode": item["tier_code"], "energyPrice": item["energy_price"]} for item in rates],
        "components_json": [{"componentCode": item["component_code"], "energyPrice": item["energy_price"]} for item in components]})
    return projected
