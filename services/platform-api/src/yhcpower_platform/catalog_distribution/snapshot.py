"""One MVCC read of the GLOBAL formal catalog for immutable distribution."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from ..catalog_runtime.repository import PostgresCatalogRepository
from ..residential_tariff import residential_consumer_record


_REPOSITORY = PostgresCatalogRepository("")
_GEO_CATEGORIES = frozenset(_REPOSITORY._categories("geo-grid"))


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat().replace("+00:00", "Z")


async def _hydrate_record(connection: Any, row: Any) -> dict[str, Any]:
    # Consumer bytes stay identical; SQL does not transfer backend-only notes.
    record = await _REPOSITORY._hydrate(connection, row, include_trace=False)
    if row["category_code"] == "PROXY_TARIFF":
        record["data"] = await exact_tariff_data(
            connection, str(row["release_id"]), row["schema_version"], record["data"]
        )
    if row["category_code"] == "TOU_PLAN" and row["schema_version"] in ("3.0.0", "4.0.0"):
        record["release"]["touPublishOrder"] = row["tou_publish_order"]
    return residential_consumer_record(record)


def _overlay_v22_detail(data: dict[str, Any], detail: dict[str, Any]) -> None:
    for key, column in (
        ("sourcePriceAreaName", "source_price_area_name"),
        ("provinceCode", "province_code"),
        ("agencyPurchasePriceCnyPerKwh", "agency_price_cny_kwh"),
        ("pendingAgencyPriceText", "pending_agency_price_text"),
        ("otherAreaMonthCategoryText", "other_area_month_category_text"),
        ("sourceWorkbookSha256", "workbook_sha256"),
        ("sourceSheetRow", "sheet_row"),
        ("sourceLocator", "source_locator"),
        ("baseReleaseId", "base_release_id"),
        ("draftRevision", "draft_revision"),
    ):
        if column in detail:
            value = detail[column]
            data[key] = str(value) if column == "base_release_id" and value is not None else value
    data.update(city=None, gridZone=None, capacityBand=None,
                priceComponent="TOTAL_RETAIL_TOU",
                dataStatus=("V22_ADMIN_CORRECTION" if detail.get("base_release_id")
                            or (detail.get("draft_revision") or 1) > 1 else "V22_APPROVED"))


async def exact_tariff_data(connection: Any, release_id: str, schema_version: str,
                            hydrated: dict[str, Any]) -> dict[str, Any]:
    """Replace every monetary float produced by the legacy UI hydrator with DB Decimal."""
    data = dict(hydrated)
    suffix = "_v3" if schema_version == "3.0.0" else "_v2" if schema_version == "2.0.0" else ""
    rates = await connection.fetch(
        f"SELECT tier_code,energy_price FROM proxy_tariff_rate{suffix} "
        "WHERE release_id=$1::text::uuid ORDER BY tier_code", release_id
    )
    data["rates"] = [{"tierCode": item["tier_code"], "energyPrice": item["energy_price"]}
                     for item in rates]
    if schema_version in ("2.0.0", "3.0.0"):
        components = await connection.fetch(
            f"SELECT component_code,energy_price FROM proxy_tariff_component{suffix} "
            "WHERE release_id=$1::text::uuid ORDER BY component_code", release_id
        )
        data["components"] = [{"componentCode": item["component_code"],
                               "energyPrice": item["energy_price"]} for item in components]
        price = await connection.fetchrow(
            f"SELECT capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month "
            f"FROM proxy_tariff{suffix} WHERE release_id=$1::text::uuid", release_id
        )
        if price is None:
            raise RuntimeError(f"FORMAL_TARIFF_PAYLOAD_MISSING:{release_id}")
        data["capacityPriceCnyPerKvaMonth"] = price["capacity_price_cny_per_kva_month"]
        data["demandPriceCnyPerKwMonth"] = price["demand_price_cny_per_kw_month"]
    if schema_version == "3.0.0":
        detail = await connection.fetchrow(
            "SELECT * FROM proxy_tariff_v22_detail WHERE release_id=$1::text::uuid", release_id
        )
        if detail is not None:
            _overlay_v22_detail(data, dict(detail))
    return data


async def _hydrate_v3_tariffs(connection: Any, rows: list[Any]) -> list[dict[str, Any]]:
    """Hydrate all V3 tariffs in five bounded reads instead of per-release round trips."""
    if not rows:
        return []
    ids = [row["release_id"] for row in rows]
    payloads = await connection.fetch(
        "SELECT * FROM proxy_tariff_v3 WHERE release_id=ANY($1::uuid[]) ORDER BY release_id", ids)
    rates = await connection.fetch(
        "SELECT release_id,tier_code,energy_price FROM proxy_tariff_rate_v3 "
        "WHERE release_id=ANY($1::uuid[]) ORDER BY release_id,tier_code", ids)
    components = await connection.fetch(
        "SELECT release_id,component_code,energy_price FROM proxy_tariff_component_v3 "
        "WHERE release_id=ANY($1::uuid[]) ORDER BY release_id,component_code", ids)
    details = await connection.fetch(
        "SELECT * FROM proxy_tariff_v22_detail WHERE release_id=ANY($1::uuid[]) ORDER BY release_id", ids)
    sources = await connection.fetch(
        "SELECT * FROM catalog_release_source WHERE release_id=ANY($1::uuid[]) ORDER BY release_id,source_id", ids)
    by_id = {item["release_id"]: item for item in payloads}
    detail_by_id = {item["release_id"]: dict(item) for item in details}
    rates_by_id: dict[Any, list[dict[str, Any]]] = {}
    components_by_id: dict[Any, list[dict[str, Any]]] = {}
    sources_by_id: dict[Any, list[dict[str, Any]]] = {}
    for item in rates:
        rates_by_id.setdefault(item["release_id"], []).append({
            "tierCode": item["tier_code"], "energyPrice": item["energy_price"]})
    for item in components:
        components_by_id.setdefault(item["release_id"], []).append({
            "componentCode": item["component_code"], "energyPrice": item["energy_price"]})
    for item in sources:
        source = {"sourceId": str(item["source_id"]), "sourceTypeCode": item["source_type_code"],
                  "locator": item["locator"]}
        if item["source_version"] is not None:
            source["version"] = item["source_version"]
        if item["sha256"] is not None:
            source["sha256"] = item["sha256"]
        sources_by_id.setdefault(item["release_id"], []).append(source)
    records: list[dict[str, Any]] = []
    for row in rows:
        release_id = row["release_id"]
        p = by_id.get(release_id)
        if p is None:
            raise RuntimeError(f"FORMAL_TARIFF_PAYLOAD_MISSING:{release_id}")
        release = {
            "contractVersion": "1.0.0", "categoryCode": "PROXY_TARIFF",
            "objectId": str(row["object_id"]), "releaseId": str(release_id),
            "version": row["version"], "scopeType": row["scope_type"],
            "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
            "status": row["status"], "validFrom": _iso(row["valid_from"]),
            "validTo": _iso(row["valid_to"]), "sourceRefs": sources_by_id.get(release_id, []),
            "createdAt": _iso(row["created_at"]), "createdBy": str(row["created_by"]),
            "publishedAt": _iso(row["published_at"]),
            "publishedBy": None if row["published_by"] is None else str(row["published_by"]),
            "schemaVersion": row["schema_version"],
            "businessMonth": row["business_month"],
            "businessEndMonth": row["business_end_month"],
            "stoppedFromMonth": row["stopped_from_month"],
        }
        data = {
            "priceAreaObjectId": str(p["price_area_object_id"]),
            "priceAreaReleaseId": str(p["price_area_release_id"]),
            "city": p["city"], "gridZone": p["grid_zone"],
            "userCategory": p["user_category"], "userType": p["user_type"],
            "voltageLevel": p["voltage_level"], "billingMode": p["billing_mode"],
            "capacityBand": p["capacity_band"], "billingPeriod": p["billing_period"],
            "touPlanReleaseId": None if p["tou_plan_release_id"] is None else str(p["tou_plan_release_id"]),
            "currency": p["currency"], "energyUnit": p["energy_unit"],
            "taxIncluded": p["tax_included"],
            "rates": rates_by_id.get(release_id, []),
            "components": components_by_id.get(release_id, []),
            "capacityPriceCnyPerKvaMonth": p["capacity_price_cny_per_kva_month"],
            "demandPriceCnyPerKwMonth": p["demand_price_cny_per_kw_month"],
            "pendingComponentCodes": list(p["pending_component_codes"]),
            "priceComponent": p["price_component"], "dataStatus": p["data_status"],
            "sourceLevel": p["source_level"], "sourceName": p["source_name"],
            "sourceUrl": p["source_url"], "publishDate": p["publish_date"],
            "collectDate": p["collect_date"],
        }
        if release_id in detail_by_id:
            _overlay_v22_detail(data, detail_by_id[release_id])
        records.append({"release": release, "data": data})
    return records


async def read_formal_snapshot(connection: Any, *, scope_type: str = "GLOBAL", owner_oem_id: str | None = None, include_country_index: bool = False, country_code: str | None = None,
                               feature_codes: list[str] | None = None) -> dict[str, Any]:
    """Read releases, relations and revision under precisely one repeatable-read snapshot."""
    # RT is read by exact node/month; immutable legacy packages are not rebuilt.
    if 'REALTIME_TARIFF' in (feature_codes or []):
        raise ValueError('REALTIME_BULK_DISTRIBUTION_RETIRED')
    if country_code is not None:
        from .artifacts import _validate_content_scope
        _validate_content_scope({'countryCode': country_code, 'scopeType': scope_type,
            'ownerOemId': owner_oem_id, 'featureCodes': sorted(set(feature_codes or []))})
        if not include_country_index:
            raise ValueError('COUNTRY_INDEX_REQUIRED')
    catalogs: dict[str, dict[str, Any]] = {
        "geo-grid": {"records": [], "absences": []},
        "tou-plans": {"records": [], "sourceMappings": [], "absences": [], "monthlyStops": [], "v4Boundaries": []},
        "proxy-tariffs": {"records": []},
    }
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        has_retail = await connection.fetchval("""SELECT EXISTS (
            SELECT 1 FROM public.schema_migration
            WHERE version='000035_retail_tou_tariff')""")
        if has_retail:
            catalogs["retail-tou-tariffs"] = {"records": []}
        revision = await connection.fetchval(
            "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true"
        )
        if revision is None:
            raise RuntimeError("FORMAL_REVISION_UNAVAILABLE")
        categories = sorted((*_GEO_CATEGORIES, "TOU_PLAN", "PROXY_TARIFF",
                             *(("RETAIL_TOU_TARIFF",) if has_retail else ())))
        prefix, joins, predicate = '', '', ''
        args: list[Any] = [categories, scope_type, owner_oem_id]
        if country_code is not None:
            from ..catalog_access import FEATURES
            # GEO ancestry is scope context even when no GEO chunk is requested.
            categories = sorted(_GEO_CATEGORIES | {
                category for kind, category in (("tou-plans", "TOU_PLAN"),
                    ("proxy-tariffs", "PROXY_TARIFF"), ("retail-tou-tariffs", "RETAIL_TOU_TARIFF"))
                if FEATURES[kind] in (feature_codes or [])
                and (category != "RETAIL_TOU_TARIFF" or has_retail)})
            args = [categories, scope_type, owner_oem_id, country_code, sorted(_GEO_CATEGORIES)]
            prefix = """WITH RECURSIVE country_regions AS (
                SELECT cr.object_id,cr.release_id FROM admin_region ar JOIN catalog_release cr USING(release_id)
                WHERE ar.region_level='COUNTRY' AND ar.region_code=$4
                UNION
                SELECT cr.object_id,cr.release_id FROM admin_region ar JOIN catalog_release cr USING(release_id)
                JOIN country_regions parent ON ar.parent_region_release_id=parent.release_id
            ), selected_geo AS (
                SELECT object_id FROM country_regions
                UNION SELECT price_area_object_id FROM catalog_price_area_country WHERE country_code=$4
                UNION SELECT cr.object_id FROM region_price_area_binding_v2 b JOIN catalog_release cr USING(release_id)
                    WHERE b.region_object_id IN (SELECT object_id FROM country_regions)
                UNION SELECT cr.object_id FROM region_price_area_binding b JOIN catalog_release cr USING(release_id)
                    WHERE b.region_release_id IN (SELECT release_id FROM country_regions)
            ) """
            # Current scoped distribution excludes legacy tariffs without an actual
            # price-area identity, exactly as restrict_snapshot does for legacy.
            joins = """LEFT JOIN tou_plan_v3 t3 ON t3.release_id=cr.release_id
                LEFT JOIN tou_plan_v4 t4 ON t4.release_id=cr.release_id
                LEFT JOIN proxy_tariff_v3 p3 ON p3.release_id=cr.release_id
                LEFT JOIN retail_tou_tariff rt ON rt.release_id=cr.release_id
                LEFT JOIN residential_tariff res ON res.release_id=cr.release_id
                LEFT JOIN catalog_price_area_country area ON area.price_area_object_id=
                    COALESCE(t3.price_area_object_id,t4.price_area_object_id,p3.price_area_object_id,
                             rt.price_area_object_id,res.price_area_object_id)"""
            predicate = f"""AND ((co.category_code=ANY($5::text[]) AND co.scope_type='GLOBAL'
                    AND co.owner_oem_id IS NULL AND (co.object_id IN (SELECT object_id FROM selected_geo)
                        OR co.category_code NOT IN ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING')))
                OR (NOT co.category_code=ANY($5::text[]) AND area.country_code=$4
                    AND co.scope_type=$2 AND co.owner_oem_id::text IS NOT DISTINCT FROM $3))"""
        rows = await connection.fetch(prefix + f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                month.business_month,month.business_end_month,month.stopped_from_month
            FROM catalog_release cr JOIN catalog_object co USING(object_id)
            LEFT JOIN public.catalog_release_business_month month ON month.release_id=cr.release_id
            {joins}
            WHERE cr.status IN ('PUBLISHED','INACTIVE') AND co.category_code=ANY($1::text[])
              -- A residential price that was replaced is out of use; desktops refuse a package that still has it.
              AND NOT (cr.status='INACTIVE' AND co.category_code='RETAIL_TOU_TARIFF' AND cr.schema_version='2.0.0')
              AND ((co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL)
                   OR (co.scope_type=$2 AND co.owner_oem_id::text=$3))
              {predicate}
            ORDER BY co.category_code,cr.object_id,cr.valid_from,cr.version,cr.release_id""", *args)
        v3_tariffs: list[Any] = []
        for row in rows:
            category = row["category_code"]
            catalog_type = ("geo-grid" if category in _GEO_CATEGORIES
                            else "tou-plans" if category == "TOU_PLAN"
                            else "proxy-tariffs" if category == "PROXY_TARIFF"
                            else "retail-tou-tariffs" if category == "RETAIL_TOU_TARIFF" else None)
            if catalog_type is None:
                raise RuntimeError(f"UNKNOWN_FORMAL_CATEGORY:{category}")
            if category == "PROXY_TARIFF" and row["schema_version"] == "3.0.0":
                v3_tariffs.append(row)
                continue
            catalogs[catalog_type]["records"].append(await _hydrate_record(connection, row))
        catalogs["proxy-tariffs"]["records"].extend(await _hydrate_v3_tariffs(connection, v3_tariffs))
        mappings = await connection.fetch("""SELECT mapping.target_price_area_object_id,
                   mapping.source_price_area_object_id
            FROM public.tou_effective_area_source mapping
            JOIN public.catalog_object target ON target.object_id=mapping.target_price_area_object_id
            WHERE target.scope_type='GLOBAL' AND target.owner_oem_id IS NULL
            ORDER BY mapping.target_price_area_object_id""")
        catalogs["tou-plans"]["sourceMappings"] = [
            {"targetPriceAreaObjectId": str(item["target_price_area_object_id"]),
             "sourcePriceAreaObjectId": str(item["source_price_area_object_id"])} for item in mappings
        ]
        absences = await connection.fetch("""SELECT * FROM public.catalog_current_absence
            WHERE (scope_type='GLOBAL' AND owner_oem_id IS NULL)
               OR (scope_type=$1 AND owner_oem_id::text=$2)
            ORDER BY category_code,valid_from,absence_id""", scope_type, owner_oem_id)
        for item in absences:
            target = "tou-plans" if item["category_code"] == "TOU_PLAN" else "geo-grid"
            catalogs[target]["absences"].append({
                "absenceId": str(item["absence_id"]), "categoryCode": item["category_code"],
                "businessKey": (json.loads(item["business_key"])
                                if isinstance(item["business_key"], str) else item["business_key"]),
                "validFrom": _iso(item["valid_from"]),
                "validTo": _iso(item["valid_to"]), "deletedAt": _iso(item["deleted_at"]),
                "deletedReleaseId": str(item["deleted_release_id"]),
                "reason": item.get("reason", "DELETED"),
                **({"scopeType": item["scope_type"], "ownerOemId": str(item["owner_oem_id"]) if item["owner_oem_id"] else None} if include_country_index else {}),
            })
        stops = await connection.fetch("""SELECT * FROM public.catalog_tou_monthly_stop
            WHERE (scope_type='GLOBAL' AND owner_oem_id IS NULL)
               OR (scope_type=$1 AND owner_oem_id::text=$2)
            ORDER BY source_price_area_object_id,valid_from,stop_order""", scope_type, owner_oem_id)
        catalogs["tou-plans"]["monthlyStops"] = [{
            "stopId": str(item["stop_id"]), "targetReleaseId": str(item["target_release_id"]),
            "sourcePriceAreaObjectId": str(item["source_price_area_object_id"]),
            "validFrom": _iso(item["valid_from"]), "stopOrder": item["stop_order"],
            **({"scopeType": item["scope_type"], "ownerOemId": str(item["owner_oem_id"]) if item["owner_oem_id"] else None} if include_country_index else {}),
        } for item in stops]
        boundaries = await connection.fetch("""SELECT * FROM public.tou_v4_boundary
            WHERE (scope_type='GLOBAL' AND owner_oem_id IS NULL)
               OR (scope_type=$1 AND owner_oem_id::text=$2)
            ORDER BY target_price_area_object_id,user_category,user_type,billing_mode,
                     voltage_level,valid_from,event_order,boundary_id""", scope_type, owner_oem_id)
        catalogs["tou-plans"]["v4Boundaries"] = [{
            "boundaryId": str(item["boundary_id"]),
            "targetReleaseId": str(item["target_release_id"]),
            "targetPriceAreaObjectId": str(item["target_price_area_object_id"]),
            "scopeType": item["scope_type"], "ownerOemId": str(item["owner_oem_id"]) if item.get("owner_oem_id") else None,
            "userCategory": item["user_category"], "userType": item["user_type"],
            "billingMode": item["billing_mode"], "voltageLevel": item["voltage_level"],
            "validFrom": _iso(item["valid_from"]), "validTo": _iso(item["valid_to"]),
            "reason": item["boundary_reason"], "matchType": "EXACT_COMBINATION",
            "stopOrder": item["event_order"],
        } for item in boundaries]
        from ..catalog_runtime.residential_geo_scope import read_residential_geo_scopes
        group_ids={record['release']['objectId'] for record in catalogs.get('retail-tou-tariffs',{}).get('records',[]) if record['release']['schemaVersion']=='2.0.0'}
        group_bindings=[item for item in await read_residential_geo_scopes(connection,country_code) if item['objectId'] in group_ids]
        if group_bindings:catalogs['geo-grid']['residentialGroupBindings']=group_bindings
        countries = (await connection.fetch("SELECT price_area_object_id,country_code FROM catalog_price_area_country") if include_country_index else [])
    return {"revision": revision, "catalogs": catalogs, **({"priceAreaCountries": {str(row["price_area_object_id"]): row["country_code"] for row in countries}} if include_country_index else {})}


def restrict_snapshot(snapshot: dict[str, Any], *, country_code: str,
                      feature_codes: list[str], scope_type: str = 'GLOBAL',
                      owner_oem_id: str | None = None) -> dict[str, Any]:
    """Scope immutable bytes before distribution, including relationship metadata."""
    from copy import deepcopy
    import re
    from uuid import UUID
    from ..catalog_access import FEATURES
    if not re.fullmatch('[A-Z]{2}', country_code) or not feature_codes or set(feature_codes) - set(FEATURES.values()):
        raise ValueError('INVALID_CONTENT_SCOPE')
    if scope_type not in ('GLOBAL', 'OEM') or (scope_type == 'GLOBAL' and owner_oem_id is not None):
        raise ValueError('INVALID_CONTENT_SCOPE')
    if scope_type == 'OEM':
        UUID(owner_oem_id)
    # The source is an immutable MVCC snapshot. Do not duplicate millions of
    # realtime hourly objects just to select references by country/owner.
    result = deepcopy({**snapshot,'catalogs':{kind:part for kind,part in snapshot['catalogs'].items() if kind!='realtime-tariffs'}})
    if 'realtime-tariffs' in snapshot['catalogs']:
        result['catalogs']['realtime-tariffs'] = {**snapshot['catalogs']['realtime-tariffs']}
    countries = snapshot.get('priceAreaCountries', {})
    geo = snapshot['catalogs']['geo-grid']['records']
    regions = {r['release']['releaseId']: r for r in geo if r['release'].get('categoryCode') == 'ADMIN_REGION'}
    def region_country(identity):
        seen = set()
        while identity in regions and identity not in seen:
            seen.add(identity)
            data = regions[identity]['data']
            if data.get('level') == 'COUNTRY':
                return data['regionCode']
            identity = data.get('parentRegionReleaseId')
        return None
    allowed_regions = {key for key in regions if region_country(key) == country_code}
    region_objects = {regions[key]['release']['objectId'] for key in allowed_regions}
    area_objects = {key for key, value in countries.items() if value == country_code}
    grid_releases = {r['data'].get('gridAreaReleaseId') for r in geo
                     if r['release'].get('categoryCode') == 'REGION_GRID_BINDING'
                     and r['data'].get('regionReleaseId') in allowed_regions}
    def keep_geo(r):
        category, data = r['release'].get('categoryCode'), r['data']
        if category == 'ADMIN_REGION': return r['release']['releaseId'] in allowed_regions
        if category == 'PRICE_AREA': return r['release']['objectId'] in area_objects
        if category == 'GRID_AREA': return r['release']['releaseId'] in grid_releases
        if category == 'REGION_DEFAULT_PATH': return data.get('sourceRegionReleaseId') in allowed_regions and data.get('targetRegionReleaseId') in allowed_regions
        if category == 'REGION_PRICE_AREA_BINDING' and 'regionObjectId' in data:
            return data['regionObjectId'] in region_objects and data.get('priceAreaObjectId') in area_objects
        return data.get('regionReleaseId') in allowed_regions
    allowed_keys = area_objects | region_objects | allowed_regions
    for r in geo:
        if keep_geo(r):
            allowed_keys.update(str(v) for k, v in r['data'].items() if k in ('regionCode','priceAreaCode','gridAreaCode'))
            allowed_keys.add(r['release']['releaseId'])
    def relation_allowed(item):
        # Known references must all be inside the selected country. Unknown
        # metadata is excluded, never forwarded from the world snapshot.
        refs = [str(v) for k,v in item.items() if k in ('targetPriceAreaObjectId','sourcePriceAreaObjectId','priceAreaObjectId','regionObjectId','regionCode','priceAreaCode') and v is not None]
        if isinstance(item.get('businessKey'), dict):
            return relation_allowed(item['businessKey'])
        return bool(refs) and all(v in allowed_keys for v in refs)
    for catalog_type, part in result['catalogs'].items():
        enabled = FEATURES[catalog_type] in feature_codes
        part['records'] = [r for r in part['records'] if enabled
            and ((catalog_type == 'geo-grid' and r['release'].get('scopeType') == 'GLOBAL' and keep_geo(r))
                 or (catalog_type != 'geo-grid' and r['release'].get('scopeType') == scope_type
                     and r['release'].get('ownerOemId') == owner_oem_id
                     and ((catalog_type=='realtime-tariffs' and r['data'].get('countryCode')==country_code
                           and r['data'].get('regionObjectId') in region_objects
                           and r['release'].get('status') == 'PUBLISHED'
                           and r['release'].get('stoppedFromMonth') is None)
                          or (catalog_type!='realtime-tariffs' and r['data'].get('priceAreaObjectId') in area_objects))))]
        for key in ('sourceMappings','absences','monthlyStops','v4Boundaries'):
            if key in part:
                part[key] = [item for item in part[key] if enabled and relation_allowed(item)
                             and (key == 'sourceMappings' or
                                  (item.get('scopeType', 'GLOBAL') == ('GLOBAL' if catalog_type == 'geo-grid' else scope_type)
                                   and item.get('ownerOemId') == (None if catalog_type == 'geo-grid' else owner_oem_id)))]
        if 'countryTimeZones' in part:
            part['countryTimeZones'] = [x for x in part['countryTimeZones'] if x['countryCode'] == country_code]
    geo_part=result['catalogs']['geo-grid']
    if 'residentialGroupBindings' in geo_part:
        group_ids={r['release']['objectId'] for r in result['catalogs'].get('retail-tou-tariffs',{}).get('records',[]) if r['release'].get('schemaVersion')=='2.0.0'}
        kept_regions={r['release']['objectId'] for r in geo_part['records'] if r['release'].get('categoryCode')=='ADMIN_REGION'}
        geo_part['residentialGroupBindings']=[b for b in geo_part['residentialGroupBindings']
            if b['countryCode']==country_code and b['objectId'] in group_ids
            and set(b['regionObjectIds'])<=kept_regions and set(b['excludedRegionObjectIds'])<=kept_regions]
    result.pop('priceAreaCountries', None)
    result['contentScope'] = {'countryCode': country_code, 'scopeType': scope_type,
                              'ownerOemId': owner_oem_id, 'featureCodes': sorted(set(feature_codes))}
    return result
