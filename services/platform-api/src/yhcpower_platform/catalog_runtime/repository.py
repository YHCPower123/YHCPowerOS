from __future__ import annotations
from ..database import connect as pooled_connect

from copy import deepcopy
import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Protocol
from uuid import UUID, uuid4

from ..tou_period import CatalogValidationIssue
from .models import CatalogRuntimeError
from .monthly_catalog import business_key
from .v22_projection import project_v22_catalog_record, hydrate_v22_catalog_record, v22_proxy_validation_record


_CATALOG_UI_TYPE_ORDER = ("geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs", "realtime-tariffs")
_SHARED_GEO_CATEGORIES = {"ADMIN_REGION", "GRID_AREA", "REGION_GRID_BINDING", "PRICE_AREA", "REGION_PRICE_AREA_BINDING"}


def _db_decimal(value: Any) -> Decimal | None:
    return None if value is None else Decimal(str(value))


def _current_formal_key(record: dict[str, Any]) -> tuple[Any, ...] | None:
    release, data = record["release"], record["data"]
    common = (release["scopeType"], release.get("ownerOemId"), release["categoryCode"])
    if release["categoryCode"] == "REALTIME_TARIFF":
        return (*common, data.get("countryCode"), data.get("nodeId"), data.get("billingPeriod"))
    if release["categoryCode"] == "PRICE_AREA":
        return (*common, release["objectId"], release["validFrom"])
    if release.get("schemaVersion") == "3.0.0" and release["categoryCode"] == "TOU_PLAN":
        base = (*common, data.get("priceAreaObjectId"), release["validFrom"])
        if any(source.get("sourceTypeCode") == "APPROVED_BASE_TABLE" for source in release.get("sourceRefs", [])):
            return base
        return (*base, *(tuple(sorted(data.get(key) or [])) for key in
                         ("applicableCities", "applicableUserCategories", "applicableUserTypes")))
    if release.get("schemaVersion") == "4.0.0" and release["categoryCode"] == "TOU_PLAN":
        month = datetime.fromisoformat(release["validFrom"].replace("Z", "+00:00")).astimezone(
            timezone(timedelta(hours=8))).strftime("%Y-%m")
        return (*common, "EXACT_COMBINATION", data.get("priceAreaObjectId"), month,
                *(data.get(key) for key in ("userCategory", "userType", "billingMode", "voltageLevel")))
    if release.get("schemaVersion") == "3.0.0" and release["categoryCode"] == "PROXY_TARIFF":
        # The resolved price area, not source city/grid/capacity, is the location key.
        return (*common, *(data.get(key) for key in
                  ("priceAreaObjectId", "billingPeriod", "userCategory", "userType",
                   "billingMode", "voltageLevel", "taxIncluded")))
    if release["categoryCode"] == "RETAIL_TOU_TARIFF":
        return (*common, *(data.get(key) for key in
                  ("priceAreaObjectId", "billingPeriod", "usePurpose", "voltageBand")))
    if release.get("schemaVersion") == "2.0.0" and release["categoryCode"] == "REGION_PRICE_AREA_BINDING":
        return (*common, data.get("regionObjectId"), data.get("coverageType"), release["validFrom"])
    return None


def _same_current_formal_key(left: dict[str, Any], right: dict[str, Any]) -> bool:
    left_key, right_key = _current_formal_key(left), _current_formal_key(right)
    if left_key is None or right_key is None:
        return False
    if (left["release"]["categoryCode"] == right["release"]["categoryCode"] == "TOU_PLAN"
            and left["release"].get("schemaVersion") == right["release"].get("schemaVersion") == "3.0.0"
            and left_key[:5] == right_key[:5]):
        # An approved ordinary-day base covers the whole actual price area;
        # ordinary TOU sources retain their disjoint applicability dimensions.
        return len(left_key) == 5 or len(right_key) == 5 or left_key == right_key
    return left_key == right_key


def _raise_current_formal_conflict(error: Exception) -> None:
    country_code = getattr(error, "message", None)
    if country_code in ("COUNTRY_SCOPE_CONFLICT", "COUNTRY_SCOPE_UNRESOLVED", "COUNTRY_SCOPE_EXISTING_BINDING_CONFLICT"):
        raise CatalogRuntimeError(country_code, "The catalog country identity or administrative binding conflicts with the published region.", status_code=409) from error
    if getattr(error, "sqlstate", None) == "23505" and getattr(error, "message", None) == "CURRENT_FORMAL_VALUE_CONFLICT":
        raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "A current formal value already exists for this business key.", status_code=409) from error


def _effective_now(release: dict[str, Any], now: datetime) -> bool:
    start = release.get("validFrom")
    end = release.get("validTo")
    if start is not None and datetime.fromisoformat(start.replace("Z", "+00:00")) > now:
        return False
    if end is not None and now >= datetime.fromisoformat(end.replace("Z", "+00:00")):
        return False
    return True


def _current_geo_revision_key(record: dict[str, Any]) -> tuple[Any, ...]:
    release = record["release"]
    if release["categoryCode"] in {"PRICE_AREA", "REGION_PRICE_AREA_BINDING"}:
        return (release.get("validFrom") or "", release["version"], release["releaseId"])
    return (release["version"], release["releaseId"])


def _choose_current_geo_revision(records: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not records:
        return None
    current = max(records, key=_current_geo_revision_key)
    release = current["release"]
    if release["categoryCode"] in {"PRICE_AREA", "REGION_PRICE_AREA_BINDING"} and sum(
        item["release"]["status"] == "PUBLISHED"
        and item["release"].get("validFrom") == release.get("validFrom")
        for item in records
    ) > 1:
        return None
    return current


def _project_ui_price_areas(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
    now = datetime.now(timezone.utc)
    for record in records:
        release = record["release"]
        if release.get("scopeType") != "GLOBAL" or release.get("ownerOemId") is not None:
            continue
        if release.get("validFrom") and datetime.fromisoformat(release["validFrom"].replace("Z", "+00:00")) > now:
            continue
        key = (release["categoryCode"], release["objectId"])
        grouped.setdefault(key, []).append(record)
    latest: dict[tuple[str, str], dict[str, Any]] = {}
    for key, items in grouped.items():
        selected = _choose_current_geo_revision(items)
        if selected is not None:
            latest[key] = selected
    regions = {key[1]: item for key, item in latest.items() if key[0] == "ADMIN_REGION" and item["release"]["status"] == "PUBLISHED" and _effective_now(item["release"], now) and item["data"].get("active", True)}
    areas = {key[1]: item for key, item in latest.items() if key[0] == "PRICE_AREA" and item["release"]["status"] == "PUBLISHED" and _effective_now(item["release"], now)}
    result: dict[tuple[str, str], dict[str, Any]] = {}
    bound_city_ids: set[str] = set()
    binding_groups: dict[tuple[str | None, str | None], list[dict[str, Any]]] = {}
    for (category, _), revisions in grouped.items():
        if category == "REGION_PRICE_AREA_BINDING":
            for binding in revisions:
                data = binding["data"]
                binding_groups.setdefault((data.get("regionObjectId"), data.get("coverageType")), []).append(binding)
    selected_binding_ids = {binding["release"]["releaseId"] for (category, _), binding in latest.items()
                            if category == "REGION_PRICE_AREA_BINDING"}
    current_bindings: set[str] = set()
    for choices in binding_groups.values():
        latest_start = max(item["release"].get("validFrom") or "" for item in choices)
        at_start = [item for item in choices if (item["release"].get("validFrom") or "") == latest_start]
        published = [item for item in at_start if item["release"]["status"] == "PUBLISHED"]
        if len(published) == 1 and published[0]["release"]["releaseId"] in selected_binding_ids:
            current_bindings.add(published[0]["release"]["releaseId"])
    for (category, _), binding in latest.items():
        if category != "REGION_PRICE_AREA_BINDING" or binding["release"].get("schemaVersion") != "2.0.0" or binding["release"]["releaseId"] not in current_bindings or not _effective_now(binding["release"], now):
            continue
        region = regions.get(binding["data"].get("regionObjectId"))
        area_id = binding["data"].get("priceAreaObjectId")
        area = areas.get(area_id)
        if region is None or area is None:
            continue
        code = str(region["data"].get("regionCode", ""))
        match = re.match(r"^CN_[PCD]_(\d{2})", code)
        if match is None:
            continue
        province_code = match.group(1)
        key = (province_code, area_id)
        entry = result.setdefault(key, {"provinceCode": province_code, "objectId": area_id, "displayName": area["data"]["displayName"], "cityNames": [], "isDefault": False})
        entry["isDefault"] = entry["isDefault"] or binding["data"].get("isDefault") is True
        if region["data"].get("level") == "CITY":
            bound_city_ids.add(binding["data"]["regionObjectId"])
            name = region["data"]["displayName"]
            if name not in entry["cityNames"]:
                entry["cityNames"].append(name)
    # An explicitly selected actual price area may have V22 prices without a
    # safely inferable administrative address boundary (e.g. 深汕). Show it in
    # Admin using the province attached to its approved tariff rows, but do
    # not invent a region-to-area binding for address resolution.
    for area_id, area in areas.items():
        source_province = area["data"].get("sourceProvinceCode")
        match = re.fullmatch(r"CN_P_(\d{2})",str(source_province or ""))
        if match and (match.group(1),area_id) not in result:
            result[(match.group(1),area_id)] = {"provinceCode":match.group(1),
                "objectId":area_id,"displayName":area["data"]["displayName"],
                "cityNames":[],"isDefault":False}
    # Keep the city membership visible for a historical combination area
    # even after every city has moved to a successor area. These labels are
    # display metadata only; address resolution above still uses current
    # PUBLISHED bindings, never the historical ones.
    for (_, area_id), entry in result.items():
        if entry["cityNames"]:
            continue
        for choices in binding_groups.values():
            for binding in choices:
                if (binding["release"].get("status") != "PUBLISHED"
                        or binding["data"].get("coverageType") != "COMBINATION"
                        or binding["data"].get("priceAreaObjectId") != area_id):
                    continue
                region = regions.get(binding["data"].get("regionObjectId"))
                if region is not None and region["data"].get("level") == "CITY":
                    name = region["data"]["displayName"]
                    if name not in entry["cityNames"]:
                        entry["cityNames"].append(name)
    defaults = {province_code: entry for (province_code, _), entry in result.items() if entry["isDefault"]}
    for region_id, region in regions.items():
        if region_id in bound_city_ids or region["data"].get("level") != "CITY":
            continue
        match = re.match(r"^CN_C_(\d{2})", str(region["data"].get("regionCode", "")))
        entry = defaults.get(match.group(1)) if match else None
        if entry is not None and region["data"]["displayName"] not in entry["cityNames"]:
            entry["cityNames"].append(region["data"]["displayName"])
    for entry in result.values():
        entry["cityNames"].sort()
    return sorted(result.values(), key=lambda item: (item["provinceCode"], item["displayName"], item["objectId"]))


def _resolved_combination_area(region_ids: list[Any], bindings: list[Any], month_start: datetime) -> str | None:
    """Use one current published area for every member of an explicit region combination."""
    if not region_ids:
        return None
    target_areas: set[str] = set()
    for region_id in region_ids:
        revisions = [item for item in bindings
                     if item["region_object_id"] == region_id and item["valid_from"] <= month_start]
        if not revisions:
            return None
        newest = max(item["valid_from"] for item in revisions)
        current = [item for item in revisions if item["valid_from"] == newest
                   and item["status"] == "PUBLISHED"
                   and (item.get("valid_to") is None or item["valid_to"] > month_start)]
        if len(current) != 1:
            return None
        target_areas.add(str(current[0]["price_area_object_id"]))
    return next(iter(target_areas)) if len(target_areas) == 1 else None


def _catalog_ui_types_for_records(records: list[dict[str, Any]]) -> list[str]:
    affected: set[str] = set()
    for record in records:
        category = record["release"]["categoryCode"]
        if category in _SHARED_GEO_CATEGORIES:
            affected.update(_CATALOG_UI_TYPE_ORDER)
        elif category in ("TOU_PLAN", "MECHANISM_PRICE", "PROVINCE_CARBON_REFERENCE", "ESG_MARKET_REFERENCE", "STORAGE_REVENUE_REFERENCE"):
            affected.add("tou-plans")
        elif category in ("PROXY_TARIFF", "PROXY_TARIFF_RULE"):
            affected.add("proxy-tariffs")
        elif category == "RETAIL_TOU_TARIFF":
            affected.add("retail-tou-tariffs")
        elif category == "REALTIME_TARIFF":
            affected.add("realtime-tariffs")
        else:
            affected.add("geo-grid")
    return [catalog_type for catalog_type in _CATALOG_UI_TYPE_ORDER if catalog_type in affected]


async def _bump_catalog_ui_generation(connection: Any, catalog_types: list[str]) -> None:
    if catalog_types:
        await connection.fetch(
            "SELECT * FROM public.bump_catalog_ui_generation($1::text[])",
            catalog_types,
        )


def _month_storage_records(plan: dict[str, Any], actor_id: str) -> list[dict[str, Any]]:
    """Assign storage identities to Domain templates, without selecting values."""
    records = []
    now = datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
    actor_id = str(UUID(actor_id))
    for segment in plan["segments"]:
        stored = deepcopy(segment["recordTemplate"])
        release = stored["release"]
        existing_draft = release.get("releaseId") is not None
        release["releaseId"] = release.get("releaseId") or str(uuid4())
        if segment["kind"] == "UPDATED":
            if not existing_draft:
                release.update(createdAt=now, createdBy=actor_id)
            release.update(publishedAt=now, publishedBy=actor_id)
        records.append(stored)
    return records


class CatalogRepository(Protocol):
    async def archive_proxy_tariff_rule(self, record: dict[str,Any], revision: int, actor_id: str) -> None: ...
    async def storage_maintenance_state(self, release_id: str) -> dict[str, Any]: ...
    async def set_stopped_month(self, catalog_type: str, expected_record: dict[str, Any], month: str | None, actor_id: str) -> None: ...
    async def stopped_with(self, price_area_object_id: str) -> list[str]: ...
    async def apply_storage_maintenance(self, state: dict[str, Any], operation: str, month: str | None, actor_id: str) -> dict[str, Any]: ...
    async def proxy_tariff_rule_records(self, *, country_code: str, region_object_id: str, scope_type: str, owner_oem_id: str | None, include_drafts: bool = False) -> list[dict[str, Any]]: ...
    async def carbon_records(self, *, country_code: str, region_object_id: str, scope_type: str, owner_oem_id: str | None, include_drafts: bool = False) -> list[dict[str, Any]]: ...
    async def mechanism_records(self, *, country_code: str, region_object_id: str, scope_type: str, owner_oem_id: str | None, include_drafts: bool = False) -> list[dict[str, Any]]: ...
    async def current_publication_revision(self) -> int: ...
    async def published_spot_heads(self, *, country_code: str, scope_type: str, owner_oem_id: str | None) -> list[dict[str, Any]]: ...
    async def rename_spot_node(self, display_name: str, state: dict[str, Any], actor_id: str) -> dict[str, Any]: ...
    async def read_spot_node_state(self, *, country_code: str, node_id: str, scope_type: str = "GLOBAL", owner_oem_id: str | None = None) -> dict[str, Any]: ...
    async def apply_spot_maintenance(self, plan: dict[str, Any], state: dict[str, Any], actor_id: str) -> dict[str, Any]: ...
    async def save_spot_drafts(self, records: list[dict[str, Any]], *, expected_drafts: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]: ...
    async def publish_spot_batch(self, plans: list[dict[str, Any]], drafts: list[dict[str, Any]], expected_revision: int) -> list[dict[str, Any]]: ...
    async def list_spot_months(self, *, country_code: str, node_id: str | None = None,
                               region_ids: list[str] | None = None, year: int | None = None,
                               month: str | None = None, admin_view: bool = False,
                               include_hourly: bool = False, scope_type: str = "GLOBAL",
                               owner_oem_id: str | None = None) -> list[dict[str, Any]]: ...
    async def list_residential_geo_scopes(self, country_code: str | None) -> list[dict[str, Any]]: ...
    async def read_geo_snapshot(self, *, country_code: str | None = None, selection_only: bool = False, region_object_ids=(), price_area_object_ids=()) -> Any: ...
    async def maintenance_group_for_draft(self, release_id: str) -> str | None: ...
    async def abandon_maintenance_draft_group(self, expected_group: dict[str, Any]) -> None: ...
    async def get_maintenance_draft_group(self, group_id: str) -> dict[str, Any] | None: ...
    async def save_maintenance_draft_group(self, group: dict[str, Any], members: list[dict[str, Any]], expected_group: dict[str, Any] | None, expected_sources: list[dict[str, Any]], expected_revision: int) -> dict[str, Any]: ...
    async def month_range_keys(self, catalog_type: str, country_code: str) -> dict[str, Any]: ...
    async def month_range_values(self, catalog_type: str, release_ids: list[str], expected_revision: int) -> list[dict[str, Any]]: ...
    async def publication_snapshot(self, catalog_type: str, release_id: str, *, policy_source_id: str | None = None) -> dict[str, Any]: ...
    async def apply_publication(self, catalog_type: str, plan: dict[str, Any], expected_draft: dict[str, Any], expected_revision: int) -> dict[str, Any]: ...
    async def apply_month_maintenance(self, catalog_type: str, plan: dict[str, Any], expected_records: list[dict[str, Any]], expected_revision: int, actor_id: str, *, expected_group: dict[str, Any] | None = None) -> dict[str, Any]: ...
    async def save(self, catalog_type: str, record: dict[str, Any], *, country_code: str | None = None) -> dict[str, Any]: ...
    async def replace(self, catalog_type: str, record: dict[str, Any], *, expected_record: dict[str, Any] | None = None) -> None: ...
    async def get(self, release_id: str, *, include_trace: bool = True) -> tuple[str, dict[str, Any]] | None: ...
    async def get_latest_published_geo_object(self, object_id: str) -> dict[str, Any] | None: ...
    async def list(self, catalog_type: str, *, include_trace: bool = True) -> list[dict[str, Any]]: ...
    async def list_scoped(self, catalog_type: str, *, price_area_object_id: str, schema_version: str | None = None, from_month: str | None = None, to_month_exclusive: str | None = None, scope_type: str = "GLOBAL", owner_oem_id: str | None = None, statuses: tuple[str, ...] | None = None, scheme_code: str | None = None, include_trace: bool = True, latest_valid_month: bool = False, tariff_dimensions: dict[str, Any] | None = None) -> list[dict[str, Any]]: ...
    async def list_geo_current_absences(self, effective_at: str) -> list[dict[str, Any]]: ...
    async def get_region_country_code(self, region_object_id: str) -> str | None: ...
    async def get_historical_region_country(self, release_id: str) -> str | None: ...
    async def get_region_country_facts(self, object_ids, release_ids): ...
    async def get_price_area_countries(self, object_ids: list[str] | None = None) -> dict[str, str]: ...
    async def get_price_area_locale(self, price_area_object_id: str) -> dict[str, str] | None: ...
    async def get_country_time_zone(self, country_code: str) -> str | None: ...
    async def get_price_area_resolution_records(self, region_object_ids: list[str], grid_area_object_id: str | None) -> dict[str, list[dict[str, Any]]]: ...
    async def resolve_tou_source_area(self, price_area_object_id: str) -> str: ...
    async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, Any]]: ...
    async def list_tou_exact_boundaries(self, price_area_object_id: str) -> list[dict[str, Any]]: ...
    async def get_tou_effective_snapshot(self, price_area_object_id: str) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]: ...
    async def preview_tou_current_delete(self, release_id: str) -> dict[str, Any]: ...
    async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def preview_retail_tou_current_delete(self, release_id: str) -> dict[str, Any]: ...
    async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def preview_tou_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]: ...
    async def stop_tou_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def preview_geo_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]: ...
    async def stop_geo_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def preview_geo_binding_current_delete(self, release_id: str) -> dict[str, Any]: ...
    async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def preview_geo_base_current_delete(self, release_id: str) -> dict[str, Any]: ...
    async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]: ...
    async def list_published_price_area_records(self, catalog_type: str, price_area_object_id: str, simulation_month: str) -> list[dict[str, Any]]: ...
    async def list_published_price_area_year_records(self, price_area_object_id: str, year: int) -> list[dict[str, Any]]: ...
    async def get_review_publication(self, publication_id: str) -> dict[str, Any] | None: ...
    async def get_review_publication_for_candidate(self, candidate_id: str, candidate_revision: int, draft_revision: int | None) -> dict[str, Any] | None: ...
    async def get_latest_review_releases_for_candidates(self, candidate_ids: list[str]) -> dict[str, dict[str, str]]: ...
    async def get_review_publication_candidate_release(self, publication_id: str, candidate_id: str) -> dict[str, str] | None: ...
    async def publish_review_batch(self, publication: dict[str, Any], records: list[dict[str, Any]]) -> dict[str, Any]: ...
    async def publish_province_price_area_baseline(self, records: list[dict[str, Any]], province_release_ids: list[str]) -> None: ...
    async def list_ui_region_group_records(self) -> list[dict[str, Any]]: ...
    async def list_ui_price_area_options(self) -> list[dict[str, Any]]: ...


class InMemoryCatalogRepository:
    async def archive_proxy_tariff_rule(self, record, revision, actor_id):
        async with self._lock:
            if self._formal_revision!=revision or self._records.get(record['release']['releaseId'])!=('proxy-tariff-rules',record):raise CatalogRuntimeError('VERSION_CONFLICT','规则已变化，请重新读取。',status_code=409)
            self._proxy_archived=getattr(self,'_proxy_archived',set())|{record['release']['objectId']}
            self._formal_revision+=1

    async def proxy_tariff_rule_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        from ..proxy_tariff_rules import current_heads
        rows=await self.list('proxy-tariff-rules')
        rows=[r for r in rows if r['release']['objectId'] not in getattr(self,'_proxy_archived',set())]
        if not include_drafts: rows=[r for r in current_heads(rows) if r['release']['status']=='PUBLISHED']
        return [r for r in rows if (r['data']['countryCode'],r['release']['scopeType'],r['release'].get('ownerOemId')) == (country_code,scope_type,owner_oem_id) and (region_object_id is None or r['data']['regionObjectId']==region_object_id)]

    async def carbon_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        from ..province_carbon_reference import current_carbon_records
        rows=await self.list('province-carbon-references')
        if not include_drafts: rows=current_carbon_records(rows)
        return [r for r in rows if (r['data']['countryCode'],r['data']['regionObjectId'],r['release']['scopeType'],r['release'].get('ownerOemId')) == (country_code,region_object_id,scope_type,owner_oem_id)]

    async def mechanism_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        from ..mechanism_price import current_mechanism_records
        rows = await self.list("mechanism-prices")
        if not include_drafts:
            rows = current_mechanism_records(rows)
        return [r for r in rows if
            (r["data"]["countryCode"], r["data"]["regionObjectId"], r["release"]["scopeType"], r["release"].get("ownerOemId")) ==
            (country_code, region_object_id, scope_type, owner_oem_id)]

    async def current_publication_revision(self):
        async with self._lock:
            return self._formal_revision

    async def published_spot_heads(self, *, country_code, scope_type, owner_oem_id):
        async with self._lock:
            heads=[]
            for kind,record in self._records.values():
                if kind!='realtime-tariffs':continue
                release,data=record['release'],record['data']
                if (data['countryCode']!=country_code or release['status']!='PUBLISHED'
                    or (release['scopeType'],release.get('ownerOemId'))!=(scope_type,owner_oem_id)
                    or release.get('stoppedFromMonth') is not None and data['billingPeriod']>=release['stoppedFromMonth']):continue
                heads.append({**{key:data[key] for key in ('nodeId','regionObjectId','billingPeriod','displayName','inputSha256')},
                              'releaseId':release['releaseId']})
            return sorted(heads,key=lambda row:(row['nodeId'],row['billingPeriod'],row['releaseId']))

    async def rename_spot_node(self, display_name, state, actor_id):
        async with self._lock:
            if (self._formal_revision!=state['revision'] or
                await self.list_spot_months(**state['selection'],admin_view=True)!=state['records']):
                raise CatalogRuntimeError("VERSION_CONFLICT","The selected node changed.",status_code=409)
            if not state['records'] or not 1<=len(display_name.strip())<=200:
                raise CatalogRuntimeError("SCHEMA_INVALID","Choose an exact node and nonempty name.")
            staged=deepcopy(self._records);changed=0
            for row in state['records']:
                record=staged[row['release']['releaseId']][1]
                if record['data']['displayName']!=display_name:
                    record['data']['displayName']=display_name;changed+=1
            self._records=staged
            if changed:self._formal_revision+=1
            return {'nodeId':state['selection']['node_id'],'changedCount':changed,'revision':self._formal_revision}

    async def read_spot_node_state(self, **selection):
        async with self._lock:
            return {"selection":selection,"revision":self._formal_revision,
                    "records":await self.list_spot_months(**selection,admin_view=True)}

    async def apply_spot_maintenance(self, plan, state, actor_id):
        async with self._lock:
            if (self._formal_revision != state["revision"] or
                await self.list_spot_months(**state["selection"],admin_view=True) != state["records"]):
                raise CatalogRuntimeError("VERSION_CONFLICT","The selected node changed.",status_code=409)
            staged = deepcopy(self._records)
            for step in plan["steps"]:
                identity = step["releaseId"]
                if plan["operation"] == "DELETE": del staged[identity]
                else: staged[identity][1]["release"]["stoppedFromMonth"] = step["stoppedFromMonth"]
            self._records = staged
            if plan["steps"]: self._formal_revision += 1
            return {"operation":plan["operation"],"changedCount":len(plan["steps"]),"revision":self._formal_revision}

    async def save_spot_drafts(self, records, *, expected_drafts=None):
        async with self._lock:
            staged = deepcopy(self._records)
            result = deepcopy(records)
            expected = {row["release"]["releaseId"]: row for row in expected_drafts or []}
            for record in result:
                release = record["release"]
                if release["categoryCode"] != "REALTIME_TARIFF" or release["status"] != "DRAFT":
                    raise CatalogRuntimeError("SCHEMA_INVALID", "Only realtime drafts belong to this batch.")
                if release["releaseId"] in staged:
                    if staged[release["releaseId"]] != ("realtime-tariffs",expected.get(release["releaseId"])):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Draft changed.", status_code=409)
                    if expected[release["releaseId"]]["release"]["status"] != "DRAFT":
                        raise CatalogRuntimeError("PUBLISHED_RELEASE_IMMUTABLE", "Only a mutable draft may be saved.")
                elif release["releaseId"] in expected:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Draft was removed.",status_code=409)
                else:
                    release["version"] = 1 + max((item["release"]["version"] for _, item in staged.values()
                        if item["release"]["objectId"] == release["objectId"]), default=0)
                staged[release["releaseId"]] = ("realtime-tariffs",record)
            self._records = staged
            return deepcopy(result)

    async def publish_spot_batch(self, plans, drafts, expected_revision):
        if len(plans) != len(drafts) or not plans:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Choose a nonempty node draft batch.")
        async with self._lock:
            if self._formal_revision != expected_revision:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Formal catalog changed.", status_code=409)
            staged = InMemoryCatalogRepository()
            staged._records = deepcopy(self._records)
            staged._formal_revision = self._formal_revision
            result = []
            for plan,draft in zip(plans,drafts):
                if draft["release"]["categoryCode"] != "REALTIME_TARIFF":
                    raise CatalogRuntimeError("SCHEMA_INVALID", "Only realtime drafts belong to this batch.")
                result.append(await staged.apply_publication("realtime-tariffs",plan,draft,staged._formal_revision))
            self._records, self._formal_revision = staged._records, staged._formal_revision
            return result

    async def list_spot_months(self, *, country_code, node_id=None, region_ids=None, year=None,
                               month=None, admin_view=False, include_hourly=False,
                               scope_type="GLOBAL", owner_oem_id=None):
        if include_hourly and (node_id is None or month is None):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Hourly reads require one node and exact month.")
        result = []
        for kind, record in self._records.values():
            if kind != "realtime-tariffs": continue
            release, data = record["release"], record["data"]
            if (data["countryCode"] != country_code
                or (release["scopeType"], release.get("ownerOemId")) != (scope_type, owner_oem_id)
                or node_id is not None and data["nodeId"] != node_id
                or region_ids is not None and data["regionObjectId"] not in region_ids
                or year is not None and not data["billingPeriod"].startswith(f"{year:04d}-")
                or month is not None and data["billingPeriod"] != month): continue
            if not admin_view and (release["status"] != "PUBLISHED" or
                release.get("stoppedFromMonth") is not None and data["billingPeriod"] >= release["stoppedFromMonth"]): continue
            copy = deepcopy(record)
            if not include_hourly: copy["data"].pop("hourly", None)
            result.append(copy)
        return sorted(result, key=lambda r: (r["data"]["nodeId"], r["data"]["billingPeriod"], r["release"]["releaseId"]))

    async def list_residential_geo_scopes(self, country_code):
        return deepcopy([r for r in getattr(self,'_residential_geo_scopes',[]) if country_code is None or r['countryCode']==country_code])

    def __init__(self, *, country_time_zones: dict[str, str] | None = None) -> None:
        self._records: dict[str, tuple[str, dict[str, Any]]] = {}
        self._price_area_countries: dict[str, str] = {}
        self._historical_region_countries: dict[str, str] = {}
        self._geo_absences: list[dict[str, Any]] = []
        self._country_time_zones = dict(country_time_zones or {})
        self._review_publications: dict[str, dict[str, Any]] = {}
        self._lock = asyncio.Lock()
        self._formal_revision = 0
        self._maintenance_groups: dict[str, dict[str, Any]] = {}

    def _maintenance_group_value(self, group_id: str) -> dict[str, Any] | None:
        metadata = self._maintenance_groups.get(group_id)
        if metadata is None:
            return None
        result = deepcopy(metadata)
        result["members"] = [{"sourceReleaseId": member["sourceReleaseId"],
                              "record": deepcopy(self._records[member["draftReleaseId"]][1])}
                             for member in result["members"]]
        return result

    async def get_maintenance_draft_group(self, group_id: str) -> dict[str, Any] | None:
        async with self._lock:
            return self._maintenance_group_value(group_id)

    async def maintenance_group_for_draft(self, release_id: str) -> str | None:
        async with self._lock:
            return next((identity for identity, group in self._maintenance_groups.items()
                         if any(member["draftReleaseId"] == release_id for member in group["members"])), None)

    async def abandon_maintenance_draft_group(self, expected_group: dict[str, Any]) -> None:
        async with self._lock:
            if self._maintenance_group_value(expected_group["groupId"]) != expected_group:
                raise CatalogRuntimeError("VERSION_CONFLICT", "The saved group changed; reload it.", status_code=409)
            for member in expected_group["members"]:
                if member["record"]["release"]["status"] != "DRAFT":
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Only this group's mutable drafts can be abandoned.", status_code=409)
            for member in expected_group["members"]:
                del self._records[member["record"]["release"]["releaseId"]]
            del self._maintenance_groups[expected_group["groupId"]]

    async def save_maintenance_draft_group(self, group: dict[str, Any], members: list[dict[str, Any]],
                                          expected_group: dict[str, Any] | None,
                                          expected_sources: list[dict[str, Any]], expected_revision: int) -> dict[str, Any]:
        async with self._lock:
            if self._formal_revision != expected_revision or any(
                self._records.get(source["release"]["releaseId"]) != (group["catalogType"], source) for source in expected_sources
            ):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The saved range source changed.", status_code=409)
            actual = self._maintenance_group_value(group["groupId"])
            if expected_group is None and actual is not None:
                if (actual["catalogType"], actual["range"], actual["createdBy"]) != (
                    group["catalogType"], group["range"], group["createdBy"]):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Draft group identity changed.", status_code=409)
                return actual  # An identical initial Save retry never creates or overwrites a group.
            if actual != expected_group:
                raise CatalogRuntimeError("VERSION_CONFLICT", "A group draft changed; reload it.", status_code=409)
            if (group["operation"] == "CREATE" and (expected_sources or any(item["sourceReleaseId"] is not None for item in members)) or
                    group["operation"] == "UPDATE" and {item["sourceReleaseId"] for item in members} != {item["release"]["releaseId"] for item in expected_sources}):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Draft members do not match the located sources.", status_code=409)
            staged = deepcopy(self._records)
            for member in members:
                value = deepcopy(member["record"])
                identity = value["release"]["releaseId"]
                if identity not in staged:
                    value["release"]["version"] = max((item[1]["release"]["version"] for item in staged.values()
                        if item[1]["release"]["objectId"] == value["release"]["objectId"]), default=0) + 1
                elif staged[identity][1]["release"]["status"] != "DRAFT":
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Select a mutable draft.", status_code=409)
                staged[identity] = (group["catalogType"], value)
            stored = deepcopy(group)
            stored["members"] = [{"sourceReleaseId": member["sourceReleaseId"],
                                  "draftReleaseId": member["record"]["release"]["releaseId"]} for member in members]
            self._records = staged
            self._maintenance_groups[group["groupId"]] = stored
            return self._maintenance_group_value(group["groupId"])

    async def month_range_keys(self, catalog_type: str, country_code: str) -> dict[str, Any]:
        async with self._lock:
            return {"revision": self._formal_revision, "areaCountries": dict(self._price_area_countries),
                    "touSources": dict(getattr(self, "_tou_sources", {})),
                    "records": [deepcopy(record) for kind, record in self._records.values()
                        if kind == catalog_type and record["release"]["status"] in ("PUBLISHED", "INACTIVE")
                        and (self._price_area_countries.get(record["data"].get("priceAreaObjectId")) == country_code
                             or catalog_type == "tou-plans"
                             and record["data"].get("priceAreaObjectId") not in self._price_area_countries
                             and any(source == record["data"].get("priceAreaObjectId")
                                     and self._price_area_countries.get(target) == country_code
                                     for target, source in getattr(self, "_tou_sources", {}).items()))
                        and (catalog_type != "tou-plans" or record["release"]["schemaVersion"] in ("3.0.0", "4.0.0"))
                        and (catalog_type != "proxy-tariffs" or record["release"]["schemaVersion"] == "3.0.0")]}

    async def month_range_values(self, catalog_type: str, release_ids: list[str], expected_revision: int) -> list[dict[str, Any]]:
        async with self._lock:
            if self._formal_revision != expected_revision or any(
                identity not in self._records or self._records[identity][0] != catalog_type
                or self._records[identity][1]["release"]["status"] not in ("PUBLISHED", "INACTIVE")
                for identity in release_ids
            ):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The range changed; preview it again.", status_code=409)
            return [deepcopy(self._records[identity][1]) for identity in sorted(set(release_ids))]

    async def publication_snapshot(self, catalog_type: str, release_id: str, *, policy_source_id: str | None = None) -> dict[str, Any]:
        async with self._lock:
            return {"revision": self._formal_revision,
                    "records": [deepcopy(item) for kind, item in self._records.values() if kind == catalog_type
                                and (catalog_type != "tou-plans" or item["release"].get("schemaVersion") in ("3.0.0", "4.0.0"))
                                and (catalog_type != "proxy-tariffs" or item["release"].get("schemaVersion") == "3.0.0")
                                and (item["release"]["status"] in ("PUBLISHED", "INACTIVE")
                                     or item["release"]["releaseId"] == release_id)]}

    async def storage_maintenance_state(self, release_id):
        async with self._lock:
            entry=self._records.get(release_id)
            if entry is None or entry[0]!='storage-revenue-references':
                raise CatalogRuntimeError('NOT_FOUND','Storage rule was not found.',status_code=404)
            return dict(revision=self._formal_revision,record=deepcopy(entry[1]),blockingReferences=[],deleteFingerprint=None)

    async def set_stopped_month(self, catalog_type, expected_record, month, actor_id):
        async with self._lock:
            identity = expected_record['release']['releaseId']
            if self._records.get(identity) != (catalog_type, expected_record):
                raise CatalogRuntimeError('VERSION_CONFLICT', 'The record changed; read it again.', status_code=409)
            self._records[identity][1]['release']['stoppedFromMonth'] = month
            self._formal_revision += 1

    async def stopped_with(self, price_area_object_id):
        return []

    async def apply_storage_maintenance(self, state, operation, month, actor_id):
        async with self._lock:
            identity=state['record']['release']['releaseId']
            if self._formal_revision!=state['revision'] or self._records.get(identity)!=('storage-revenue-references',state['record']):
                raise CatalogRuntimeError('VERSION_CONFLICT','Storage rule changed; preview it again.',status_code=409)
            if operation=='DELETE': del self._records[identity]
            else:
                record=deepcopy(state['record']); record['release']['stoppedFromMonth']=month
                self._records[identity]=('storage-revenue-references',record)
            self._formal_revision+=1
            return dict(status='DELETED' if operation=='DELETE' else 'STOPPED',targetReleaseId=identity,formalRevision=self._formal_revision)

    async def apply_publication(self, catalog_type: str, plan: dict[str, Any], expected_draft: dict[str, Any], expected_revision: int) -> dict[str, Any]:
        async with self._lock:
            release_id = expected_draft["release"]["releaseId"]
            if (self._formal_revision != expected_revision or
                    self._records.get(release_id) != (catalog_type, expected_draft)):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Catalog changed; review the draft again.", status_code=409)
            updated = deepcopy(self._records)
            historical_countries = dict(self._historical_region_countries)
            for replaced in plan["replaceReleaseIds"]:
                if catalog_type == 'geo-grid':
                    prior = updated[replaced][1]
                    if prior['release']['categoryCode'] == 'ADMIN_REGION':
                        country = await self.get_region_country_code(prior['release']['objectId'])
                        if country is not None:
                            historical_countries[replaced] = country
                    for kind, child in updated.values():
                        if kind != 'geo-grid':
                            continue
                        for field in ('parentRegionReleaseId','sourceRegionReleaseId','targetRegionReleaseId','regionReleaseId','priceAreaReleaseId'):
                            if child['data'].get(field) == replaced:
                                child['data'][field] = release_id
                if catalog_type=='proxy-tariff-rules':updated[replaced][1]['release']['status']='INACTIVE'
                else:del updated[replaced]
            for boundary in plan["boundaryUpdates"]:
                updated[boundary["releaseId"]][1]["release"]["businessEndMonth"] = boundary["businessEndMonth"]
            published = deepcopy(plan["record"])
            if catalog_type == 'geo-grid':
                self._register_published_country_time_zone(published)
            if "baseReleaseId" in published["data"]:
                published["data"]["baseReleaseId"] = None
            updated[release_id] = (catalog_type, published)
            next_version = max((r['release']['version'] for _, r in self._records.values()
                                if r['release']['objectId'] == published['release']['objectId']), default=0)
            for template in plan.get('residentialRetainedRecords', []):
                kept = deepcopy(template)
                next_version += 1
                kept['release'].update(version=next_version, status='PUBLISHED',
                    publishedAt=published['release']['publishedAt'], publishedBy=published['release']['publishedBy'])
                updated[kept['release']['releaseId']] = (catalog_type, kept)
            self._records = updated
            self._historical_region_countries = historical_countries
            self._formal_revision += 1
            return deepcopy(published)

    async def apply_month_maintenance(self, catalog_type: str, plan: dict[str, Any], expected_records: list[dict[str, Any]], expected_revision: int, actor_id: str, *, expected_group: dict[str, Any] | None = None) -> dict[str, Any]:
        async with self._lock:
            expected = {item["release"]["releaseId"]: item for item in expected_records}
            if self._formal_revision != expected_revision or any(
                self._records.get(identity) != (catalog_type, record) for identity, record in expected.items()
            ) or any(identity not in expected for identity in plan["replaceReleaseIds"]):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The maintenance range changed; review it again.", status_code=409)
            if expected_group is not None and (expected_group["catalogType"] != catalog_type or
                    self._maintenance_group_value(expected_group["groupId"]) != expected_group):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The saved group changed; reload it.", status_code=409)
            draft_ids = {member["record"]["release"]["releaseId"] for member in (expected_group or {}).get("members", [])}
            if any(segment["recordTemplate"]["release"].get("releaseId") not in draft_ids
                   for segment in plan["segments"] if segment["recordTemplate"]["release"].get("releaseId")):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Publication must use this group's owned drafts.", status_code=409)
            stored = _month_storage_records(plan, actor_id)
            staged = deepcopy(self._records)
            for record in stored:
                release = record["release"]
                if release["releaseId"] not in draft_ids:
                    release["version"] = max((item[1]["release"].get("version", 0) for item in staged.values()
                                               if item[1]["release"]["objectId"] == release["objectId"]), default=0) + 1
                staged[release["releaseId"]] = (catalog_type, record)
            for identity in plan["replaceReleaseIds"]:
                del staged[identity]
            for identity in draft_ids - {record["release"]["releaseId"] for record in stored}:
                del staged[identity]
            self._records = staged
            if expected_group is not None:
                del self._maintenance_groups[expected_group["groupId"]]
            if plan["replaceReleaseIds"] or stored:
                self._formal_revision += 1
            return {"records": deepcopy(stored), "revision": self._formal_revision}

    async def read_geo_snapshot(self, *, country_code: str | None = None, selection_only: bool = False, region_object_ids=(), price_area_object_ids=(), include_price_availability=False, include_unpriced_months=False):
        from .geo_read import GeoReadSnapshot
        availability = None
        if include_price_availability and country_code == 'CN':
            availability = {}
            for item in await self.list('proxy-tariffs'):
                release, data = item['release'], item['data']
                month = data.get('billingPeriod')
                if include_unpriced_months:
                    if release['status'] in ('PUBLISHED', 'INACTIVE') and month is not None:
                        availability.setdefault((month,release['scopeType'],release.get('ownerOemId')),set()).add(data['priceAreaObjectId'])
                elif (release['status'] == 'PUBLISHED' and release.get('businessMonth') is not None
                        and month is not None and release['businessMonth'] <= month
                        and all(release.get(k) is None or month < release[k] for k in ('businessEndMonth','stoppedFromMonth'))
                        and any(rate.get('energyPrice') is not None for rate in data.get('rates', []))):
                    availability.setdefault((month,release['scopeType'],release.get('ownerOemId')),set()).add(data['priceAreaObjectId'])
        return GeoReadSnapshot(await self.list('geo-grid'),
                               deepcopy(self._geo_absences),
                               await self.get_price_area_countries(), price_availability=availability, residential_geo_scopes=await self.list_residential_geo_scopes(country_code))

    async def list_geo_current_absences(self, effective_at: str) -> list[dict[str, Any]]:
        from .geo_read import GeoReadSnapshot
        return await GeoReadSnapshot([], deepcopy(self._geo_absences), {}).list_geo_current_absences(effective_at)

    async def get_region_country_facts(self, object_ids, release_ids):
        return ({v:await self.get_region_country_code(v) for v in object_ids},
                {v:await self.get_historical_region_country(v) for v in release_ids})

    async def get_historical_region_country(self, release_id: str) -> str | None:
        found=self._records.get(release_id)
        if found and found[1]['release']['categoryCode']=='ADMIN_REGION':
            return await self.get_region_country_code(found[1]['release']['objectId'])
        return self._historical_region_countries.get(release_id)

    async def get_region_country_code(self, region_object_id: str) -> str | None:
        from .geo_read import region_country
        return region_country(self._records, region_object_id)

    async def get_price_area_countries(self, object_ids: list[str] | None = None) -> dict[str, str]:
        return {k:v for k,v in self._price_area_countries.items() if object_ids is None or k in object_ids}

    async def get_price_area_locale(self, price_area_object_id: str) -> dict[str, str] | None:
        country_code = self._price_area_countries.get(price_area_object_id)
        time_zone = self._country_time_zones.get(country_code)
        return ({"countryCode": country_code, **({"timeZone": time_zone} if time_zone else {})}
                if country_code else None)

    async def get_country_time_zone(self, country_code: str) -> str | None:
        return self._country_time_zones.get(country_code)

    def _register_published_country_time_zone(self, record: dict[str, Any]) -> None:
        release, data = record["release"], record["data"]
        if (release["categoryCode"], release.get("schemaVersion"), release["status"]) != (
            "ADMIN_REGION", "2.0.0", "PUBLISHED"
        ):
            return
        if release["scopeType"] != "GLOBAL" or release["ownerOemId"] is not None:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Country time zone requires global scope.", status_code=422)
        country_code, time_zone = data["regionCode"], data["timeZone"]
        previous = self._country_time_zones.get(country_code)
        if previous is not None and previous != time_zone and any(
            item["release"]["categoryCode"] in ("TOU_PLAN", "RETAIL_TOU_TARIFF")
            and item["release"]["status"] in ("PUBLISHED", "INACTIVE")
            and self._price_area_countries.get(item["data"].get("priceAreaObjectId")) == country_code
            for _, item in self._records.values()
        ):
            raise CatalogRuntimeError("COUNTRY_TIME_ZONE_IN_USE", "Published monthly catalog data fixes the country time zone.", status_code=409)
        self._country_time_zones[country_code] = time_zone

    async def save(self, catalog_type: str, record: dict[str, Any], *, country_code: str | None = None) -> dict[str, Any]:
        async with self._lock:
            release = record["release"]
            release_id = release["releaseId"]
            if release_id in self._records:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Release identity already exists.", status_code=409)
            siblings = [item for _, item in self._records.values() if item["release"]["objectId"] == release["objectId"]]
            for sibling in siblings:
                identity = sibling["release"]
                if (identity["categoryCode"], identity["scopeType"], identity["ownerOemId"]) != (release["categoryCode"], release["scopeType"], release["ownerOemId"]):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Catalog object identity cannot change across releases.", status_code=409)
            if country_code is not None:
                if release['categoryCode']!='PRICE_AREA' or release['scopeType']!='GLOBAL' or release['status']!='DRAFT':
                    raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Only a new global price area may capture its country.',status_code=409)
                if not any(r['release']['categoryCode']=='ADMIN_REGION' and r['release']['status']=='PUBLISHED'
                    and r['data'].get('level')=='COUNTRY' and r['data'].get('regionCode')==country_code for _,r in self._records.values()):
                    raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Target country must exist.',status_code=409)
                if self._price_area_countries.get(release['objectId'],country_code)!=country_code:
                    raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Price area country cannot change.',status_code=409)
            stored = deepcopy(record)
            stored["release"]["version"] = max((item["release"]["version"] for item in siblings), default=0) + 1
            self._register_published_country_time_zone(stored)
            self._records[release_id] = (catalog_type, stored)
            if country_code is not None:
                self._price_area_countries[release["objectId"]]=country_code
            if release["status"] in ("PUBLISHED", "INACTIVE"):
                self._formal_revision += 1
            if release["categoryCode"] == "REGION_PRICE_AREA_BINDING" and release["status"] == "PUBLISHED":
                country = await self.get_region_country_code(stored["data"]["regionObjectId"])
                if country is not None:
                    self._price_area_countries.setdefault(stored["data"]["priceAreaObjectId"], country)
            return deepcopy(stored)

    async def replace(self, catalog_type: str, record: dict[str, Any], *, expected_record: dict[str, Any] | None = None) -> None:
        release_id = record["release"]["releaseId"]
        async with self._lock:
            if release_id not in self._records:
                raise KeyError(release_id)
            if expected_record is not None and self._records[release_id] != (catalog_type, expected_record):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The authorized draft changed; reload before saving.", status_code=409)
            previous = self._records[release_id][1]["release"]
            release = record["release"]
            if previous["status"] == "DRAFT" and release["status"] == "PUBLISHED":
                self._register_published_country_time_zone(record)
                proposed_key = _current_formal_key(record)
                if proposed_key is not None and any(
                    sibling_id != release_id
                    and sibling["release"]["status"] == "PUBLISHED"
                    and _same_current_formal_key(sibling, record)
                    and not (sibling["release"]["objectId"] == release["objectId"]
                             and sibling["release"]["validFrom"] == release["validFrom"])
                    for sibling_id, (_, sibling) in self._records.items()
                ):
                    raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "A current formal value already exists for this business key.", status_code=409)
                for sibling_id, (sibling_type, sibling) in list(self._records.items()):
                    sibling_release = sibling["release"]
                    if sibling_id != release_id and sibling_release["objectId"] == release["objectId"] and sibling_release["validFrom"] == release["validFrom"] and sibling_release["status"] == "PUBLISHED":
                        inactive = deepcopy(sibling)
                        inactive["release"]["status"] = "INACTIVE"
                        self._records[sibling_id] = (sibling_type, inactive)
            self._records[release_id] = (catalog_type, deepcopy(record))
            if previous["status"] in ("PUBLISHED", "INACTIVE") or release["status"] in ("PUBLISHED", "INACTIVE"):
                self._formal_revision += 1
            if (previous["status"] == "DRAFT" and release["status"] == "PUBLISHED"
                    and release["categoryCode"] == "REGION_PRICE_AREA_BINDING"):
                country = await self.get_region_country_code(record["data"]["regionObjectId"])
                if country is not None:
                    self._price_area_countries.setdefault(record["data"]["priceAreaObjectId"], country)

    async def get(self, release_id: str, *, include_trace: bool = True) -> tuple[str, dict[str, Any]] | None:
        value = self._records.get(release_id)
        if value is None:return None
        from ..residential_tariff import residential_consumer_record
        return value[0],deepcopy(value[1]) if include_trace else residential_consumer_record(value[1])

    async def get_latest_published_geo_object(self, object_id: str) -> dict[str, Any] | None:
        now = datetime.now(timezone.utc)
        matches = [
            record for kind, record in self._records.values()
            if kind == "geo-grid"
            and record["release"]["objectId"] == object_id
            and record["release"]["status"] in ("PUBLISHED", "INACTIVE")
            and (record["release"].get("validFrom") is None
                 or datetime.fromisoformat(record["release"]["validFrom"].replace("Z", "+00:00")) <= now)
        ]
        if not matches:
            return None
        current = _choose_current_geo_revision(matches)
        return deepcopy(current) if current is not None and current["release"]["status"] == "PUBLISHED" and _effective_now(current["release"], now) else None

    async def list(self, catalog_type: str, *, include_trace: bool = True) -> list[dict[str, Any]]:
        values = [deepcopy(record) for kind, record in self._records.values() if kind == catalog_type and (kind!='proxy-tariff-rules' or record['release']['objectId'] not in getattr(self,'_proxy_archived',set()))]
        if not include_trace:
            from ..residential_tariff import residential_consumer_record
            values=[residential_consumer_record(v) for v in values]
        return sorted(values, key=lambda item: (item["release"]["objectId"], item["release"]["version"], item["release"]["releaseId"]))

    async def list_scoped(self, catalog_type: str, *, price_area_object_id: str, schema_version: str | None = None, from_month: str | None = None, to_month_exclusive: str | None = None, scope_type: str = "GLOBAL", owner_oem_id: str | None = None, statuses: tuple[str, ...] | None = None, scheme_code: str | None = None, include_trace: bool = True, latest_valid_month: bool = False, tariff_dimensions: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        if latest_valid_month and catalog_type != 'proxy-tariffs':
            raise CatalogRuntimeError('SCHEMA_INVALID','Latest month requires proxy tariffs.')
        values=[]
        for kind,record in self._records.values():
            r,d=record['release'],record['data']
            if kind!=catalog_type or d.get('priceAreaObjectId')!=price_area_object_id:continue
            if schema_version is not None and r['schemaVersion']!=schema_version:continue
            if (r['scopeType'],r.get('ownerOemId'))!=(scope_type,owner_oem_id):continue
            if statuses is not None and r['status'] not in statuses:continue
            if scheme_code is not None and d.get('schemeCode')!=scheme_code:continue
            if latest_valid_month and any(d.get(key) != value for key,value in (tariff_dimensions or {}).items()):continue
            start=d.get('effectiveFromMonth') or d.get('billingPeriod') or r.get('businessMonth')
            end=d.get('effectiveToMonthExclusive') if 'effectiveFromMonth' in d else r.get('businessEndMonth')
            if 'billingPeriod' in d:
                from .monthly_catalog import next_month
                end=next_month(d['billingPeriod'])
            if from_month and end and end<=from_month:continue
            if to_month_exclusive and start and start>=to_month_exclusive:continue
            values.append(deepcopy(record))
        if latest_valid_month:
            latest=max((value['data']['billingPeriod'] for value in values),default=None)
            values=[value for value in values if value['data']['billingPeriod']==latest]
        if not include_trace:
            from ..residential_tariff import residential_consumer_record
            values=[residential_consumer_record(v) for v in values]
        return sorted(values,key=lambda x:(x['release']['objectId'],x['release']['version'],x['release']['releaseId']))

    async def get_price_area_resolution_records(self, region_object_ids: list[str], grid_area_object_id: str | None) -> dict[str, list[dict[str, Any]]]:
        from .geo_read import geo_resolution_records
        return geo_resolution_records(await self.list('geo-grid'), region_object_ids, grid_area_object_id)

    async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
        return price_area_object_id

    async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, Any]]:
        return []

    async def list_tou_exact_boundaries(self, price_area_object_id: str) -> list[dict[str, Any]]:
        return []

    async def get_tou_effective_snapshot(self, price_area_object_id: str) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
        source_area_id = await self.resolve_tou_source_area(price_area_object_id)
        source_records = await self.list_published_price_area_records("tou-plans", source_area_id, "0001-01")
        target_records = (await self.list_published_price_area_records("tou-plans", price_area_object_id, "0001-01")
                          if source_area_id != price_area_object_id else [])
        records = list({record["release"]["releaseId"]: record for record in [*source_records, *target_records]}.values())
        source_absences = await self.list_tou_current_absences(source_area_id)
        absences = [*source_absences, *(await self.list_tou_exact_boundaries(price_area_object_id))]
        return source_area_id, records, absences

    async def preview_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current TOU deletion requires PostgreSQL.", status_code=503)

    async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current TOU deletion requires PostgreSQL.", status_code=503)

    async def preview_retail_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Retail TOU deletion requires PostgreSQL.", status_code=503)

    async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Retail TOU deletion requires PostgreSQL.", status_code=503)

    async def preview_tou_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Monthly TOU stop requires PostgreSQL.", status_code=503)

    async def stop_tou_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Monthly TOU stop requires PostgreSQL.", status_code=503)

    async def preview_geo_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Monthly GEO stop requires PostgreSQL.", status_code=503)

    async def stop_geo_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Monthly GEO stop requires PostgreSQL.", status_code=503)

    async def preview_geo_binding_current_delete(self, release_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current GEO binding deletion requires PostgreSQL.", status_code=503)

    async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current GEO binding deletion requires PostgreSQL.", status_code=503)

    async def preview_geo_base_current_delete(self, release_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current GEO base deletion requires PostgreSQL.", status_code=503)

    async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Current GEO base deletion requires PostgreSQL.", status_code=503)

    async def list_published_price_area_records(self, catalog_type: str, price_area_object_id: str, simulation_month: str) -> list[dict[str, Any]]:
        target_objects = {record["release"]["objectId"] for kind, record in self._records.values() if kind == catalog_type and record["release"].get("schemaVersion") in ("3.0.0", "4.0.0") and record["data"].get("priceAreaObjectId") == price_area_object_id}
        return [deepcopy(record) for kind, record in self._records.values() if kind == catalog_type and record["release"].get("schemaVersion") in ("3.0.0", "4.0.0") and record["release"]["status"] in ("PUBLISHED", "INACTIVE") and record["release"]["objectId"] in target_objects]

    async def list_published_price_area_year_records(self, price_area_object_id: str, year: int) -> list[dict[str, Any]]:
        return [deepcopy(record) for kind, record in self._records.values()
                if kind == "proxy-tariffs" and record["release"].get("schemaVersion") == "3.0.0"
                and record["release"]["status"] in ("PUBLISHED", "INACTIVE")
                and record["data"].get("priceAreaObjectId") == price_area_object_id
                and str(record["data"].get("billingPeriod") or "").startswith(f"{year}-")]

    async def list_ui_region_group_records(self) -> list[dict[str, Any]]:
        categories = {"ADMIN_REGION", "GRID_AREA", "REGION_GRID_BINDING"}
        return [
            deepcopy(record) for catalog_type, record in self._records.values()
            if catalog_type == "geo-grid"
            and record.get("release", {}).get("status") == "PUBLISHED"
            and record.get("release", {}).get("categoryCode") in categories
        ]

    async def list_ui_price_area_options(self) -> list[dict[str, Any]]:
        records = [deepcopy(record) for kind, record in self._records.values() if kind == "geo-grid" and record["release"]["categoryCode"] in ("ADMIN_REGION", "PRICE_AREA", "REGION_PRICE_AREA_BINDING")]
        return _project_ui_price_areas(records)

    async def publish_province_price_area_baseline(self, records: list[dict[str, Any]], province_release_ids: list[str]) -> None:
        async with self._lock:
            for release_id in province_release_ids:
                existing = self._records.get(release_id)
                if existing is None or existing[1]["release"]["categoryCode"] != "ADMIN_REGION" or existing[1]["release"]["status"] != "PUBLISHED":
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Province baseline changed after preview.", status_code=409)
            existing_object_ids = {record["release"]["objectId"] for _, record in self._records.values()}
            for record in records:
                if record["release"]["objectId"] in existing_object_ids or record["release"]["releaseId"] in self._records:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Province price-area identity already exists.", status_code=409)
            self._records.update({record["release"]["releaseId"]: ("geo-grid", deepcopy(record)) for record in records})

    async def get_review_publication(self, publication_id: str) -> dict[str, Any] | None:
        value = self._review_publications.get(publication_id)
        if value is None:
            return None
        keys = ["publicationId", "releaseIds", "releaseCount", "status", "publishedAt", "publishedBy", "resolvedBlockerCodes"]
        if value.get("publicationScope") in ("ADMIN_REGION_SUBTREE", "HIERARCHY_SEMANTICS_RECONCILIATION"):
            keys.extend(("publicationScope", "scopeRootRegionCode", "candidateCount", "draftCount", "descendantDraftCount"))
        if value.get("sourcePublicationId") is not None:
            keys.extend(("sourcePublicationId", "operationCode"))
        return deepcopy({key: value[key] for key in keys})

    async def get_review_publication_for_candidate(self, candidate_id: str, candidate_revision: int, draft_revision: int | None) -> dict[str, Any] | None:
        for publication in reversed(list(self._review_publications.values())):
            if (
                publication["candidateId"] == candidate_id
                and publication["candidateRevision"] == candidate_revision
                and publication["draftRevision"] == draft_revision
            ):
                return await self.get_review_publication(publication["publicationId"])
            snapshots = publication.get("candidateSnapshots") or []
            if any(snapshot["candidateId"] == candidate_id and snapshot["candidateRevision"] == candidate_revision and snapshot["draftRevision"] == draft_revision for snapshot in snapshots):
                return await self.get_review_publication(publication["publicationId"])
        return None

    async def get_latest_review_releases_for_candidates(self, candidate_ids: list[str]) -> dict[str, dict[str, str]]:
        wanted = set(candidate_ids)
        matches: dict[str, tuple[tuple[str, str], str]] = {}
        for publication in self._review_publications.values():
            order = (str(publication["publishedAt"]), str(publication["publicationId"]))
            for snapshot in publication.get("candidateSnapshots") or []:
                candidate_id = snapshot["candidateId"]
                if candidate_id in wanted and (candidate_id not in matches or order > matches[candidate_id][0]):
                    matches[candidate_id] = (order, snapshot["releaseId"])
        result: dict[str, dict[str, str]] = {}
        for candidate_id, (_, release_id) in matches.items():
            stored = self._records.get(release_id)
            if stored is not None:
                result[candidate_id] = {"releaseId": release_id, "objectId": stored[1]["release"]["objectId"]}
        return result

    async def get_review_publication_candidate_release(self, publication_id: str, candidate_id: str) -> dict[str, str] | None:
        publication = self._review_publications.get(publication_id)
        if publication is None:
            return None
        snapshot = next((item for item in publication.get("candidateSnapshots") or [] if item["candidateId"] == candidate_id), None)
        if snapshot is None:
            return None
        stored = self._records.get(snapshot["releaseId"])
        return None if stored is None else {"releaseId": snapshot["releaseId"], "objectId": stored[1]["release"]["objectId"]}

    async def publish_review_batch(self, publication: dict[str, Any], records: list[dict[str, Any]]) -> dict[str, Any]:
        async with self._lock:
            publication_id = publication["publicationId"]
            existing = self._review_publications.get(publication_id)
            if existing is not None:
                return {key: value for key, value in {**deepcopy(existing), "idempotent": True}.items() if key not in ("candidateSnapshots", "resolvedBlockers", "activeAdminRegionCandidateCount")}
            staged: dict[str, tuple[str, dict[str, Any]]] = {}
            for record in records:
                release = record["release"]
                release_id = release["releaseId"]
                if release_id in self._records or release_id in staged:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Release identity already exists.", status_code=409)
                proposed_key = _current_formal_key(record)
                if proposed_key is not None and any(
                    prior["release"]["status"] == "PUBLISHED"
                    and _same_current_formal_key(prior, record)
                    for _, prior in [*self._records.values(), *staged.values()]
                ):
                    raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "A current formal value already exists for this business key.", status_code=409)
                siblings = [item for _, item in [*self._records.values(), *staged.values()] if item["release"]["objectId"] == release["objectId"]]
                stored = deepcopy(record)
                stored["release"]["version"] = max((item["release"]["version"] for item in siblings), default=0) + 1
                staged[release_id] = (publication["targetCatalogType"], stored)
            self._records.update(staged)
            result = {**deepcopy(publication), "releaseIds": list(staged), "releaseCount": len(staged), "status": "PUBLISHED", "idempotent": False}
            self._review_publications[publication_id] = deepcopy(result)
            return {key: value for key, value in result.items() if key not in ("candidateSnapshots", "resolvedBlockers", "activeAdminRegionCandidateCount")}


class PostgresCatalogRepository:
    async def archive_proxy_tariff_rule(self, record, revision, actor_id):
        connection=await self._connection()
        try:
            async with connection.transaction():
                actual=await connection.fetchval('SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE')
                row=await connection.fetchrow('SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::uuid FOR UPDATE OF cr',UUID(record['release']['releaseId']))
                if actual!=revision or row is None or await self._hydrate(connection,row)!=record:raise CatalogRuntimeError('VERSION_CONFLICT','规则已变化，请重新读取。',status_code=409)
                await connection.execute('UPDATE proxy_tariff_rule p SET archived_at=now(),archived_by=$2::uuid FROM catalog_release r WHERE p.release_id=r.release_id AND r.object_id=$1::uuid AND p.archived_at IS NULL',UUID(record['release']['objectId']),UUID(actor_id))
                await connection.execute('UPDATE public.catalog_formal_data_revision SET revision=revision+1 WHERE singleton=true')
                await _bump_catalog_ui_generation(connection,['proxy-tariffs'])
        finally:await connection.close()

    async def proxy_tariff_rule_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        connection=await self._connection()
        try:
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                rows=await connection.fetch('''
                    SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    JOIN proxy_tariff_rule p USING(release_id)
                    WHERE p.archived_at IS NULL AND p.country_code=$1 AND ($2::uuid IS NULL OR p.region_object_id=$2::uuid)
                      AND co.scope_type=$3 AND co.owner_oem_id IS NOT DISTINCT FROM $4::uuid
                      AND ($5 OR (cr.status='PUBLISHED' AND NOT EXISTS(
                        SELECT 1 FROM catalog_release newer WHERE newer.object_id=cr.object_id
                        AND newer.status IN ('PUBLISHED','INACTIVE') AND newer.version>cr.version)))
                    ORDER BY cr.object_id,cr.version,cr.release_id''',country_code,None if region_object_id is None else UUID(region_object_id),
                    scope_type,None if owner_oem_id is None else UUID(owner_oem_id),include_drafts)
                return await self._hydrate_many(connection,rows)
        finally: await connection.close()

    async def carbon_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        connection=await self._connection()
        try:
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                rows=await connection.fetch('''
                    SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    JOIN province_carbon_reference p USING(release_id)
                    WHERE p.country_code=$1 AND p.region_object_id=$2::uuid
                      AND co.scope_type=$3 AND co.owner_oem_id IS NOT DISTINCT FROM $4::uuid
                      AND ($5 OR (cr.status='PUBLISHED' AND NOT EXISTS(
                        SELECT 1 FROM catalog_release newer WHERE newer.object_id=cr.object_id
                        AND newer.status IN ('PUBLISHED','INACTIVE') AND newer.version>cr.version)))
                    ORDER BY cr.object_id,cr.version,cr.release_id''',country_code,UUID(region_object_id),
                    scope_type,None if owner_oem_id is None else UUID(owner_oem_id),include_drafts)
                return await self._hydrate_many(connection,rows)
        finally: await connection.close()

    async def mechanism_records(self, *, country_code, region_object_id, scope_type, owner_oem_id, include_drafts=False):
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                rows = await connection.fetch("""
                    SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    JOIN mechanism_price p USING(release_id)
                    WHERE p.country_code=$1 AND p.region_object_id=$2::uuid
                      AND co.scope_type=$3 AND co.owner_oem_id IS NOT DISTINCT FROM $4::uuid
                      AND ($5 OR (cr.status='PUBLISHED' AND NOT EXISTS(
                          SELECT 1 FROM catalog_release newer WHERE newer.object_id=cr.object_id
                            AND newer.status IN ('PUBLISHED','INACTIVE') AND newer.version>cr.version)))
                    ORDER BY cr.object_id,cr.version,cr.release_id""",
                    country_code, UUID(region_object_id), scope_type,
                    None if owner_oem_id is None else UUID(owner_oem_id), include_drafts)
                return await self._hydrate_many(connection, rows)
        finally:
            await connection.close()

    async def current_publication_revision(self):
        connection=await self._connection()
        try:
            return await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
        finally:
            await connection.close()

    async def published_spot_heads(self, *, country_code, scope_type, owner_oem_id):
        connection=await self._connection()
        try:
            rows=await connection.fetch("""SELECT p.node_id,p.region_object_id,p.billing_period,cr.release_id,
                p.payload->>'displayName' AS display_name,p.payload->>'inputSha256' AS input_sha256
                FROM realtime_price_month p JOIN catalog_release cr USING(release_id)
                JOIN catalog_object co USING(object_id) JOIN catalog_release_business_month m USING(release_id)
                WHERE p.country_code=$1 AND co.scope_type=$2 AND co.owner_oem_id IS NOT DISTINCT FROM $3::uuid
                  AND cr.status='PUBLISHED' AND (m.stopped_from_month IS NULL OR p.billing_period<m.stopped_from_month)
                ORDER BY p.node_id,p.billing_period,cr.release_id""",country_code,scope_type,UUID(owner_oem_id) if owner_oem_id else None)
            return [{'nodeId':str(row['node_id']),'regionObjectId':str(row['region_object_id']),
                     'billingPeriod':row['billing_period'],'releaseId':str(row['release_id']),
                     'displayName':row['display_name'],'inputSha256':row['input_sha256']} for row in rows]
        finally:
            await connection.close()

    async def rename_spot_node(self, display_name, state, actor_id):
        connection=await self._connection()
        try:
            async with connection.transaction():
                revision=await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                actual=await self._spot_months_on_connection(connection,**state['selection'],admin_view=True)
                if revision!=state['revision'] or actual!=state['records']:
                    raise CatalogRuntimeError("VERSION_CONFLICT","The selected node changed.",status_code=409)
                selection=state['selection']
                changed=await connection.fetchval("SELECT public.catalog_rename_spot_node($1,$2::uuid,$3,$4::uuid,$5,$6::uuid[],$7,$8::uuid)",
                    selection['country_code'],UUID(selection['node_id']),selection.get('scope_type','GLOBAL'),
                    None if selection.get('owner_oem_id') is None else UUID(selection['owner_oem_id']),
                    revision,[UUID(row['release']['releaseId']) for row in actual],display_name,UUID(actor_id))
                if changed:await _bump_catalog_ui_generation(connection,['realtime-tariffs'])
                return {'nodeId':selection['node_id'],'changedCount':changed,
                    'revision':await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")}
        finally:
            await connection.close()

    async def save_spot_drafts(self, records, *, expected_drafts=None):
        if not records or any(record["release"]["categoryCode"] != "REALTIME_TARIFF"
                              or record["release"]["status"] != "DRAFT" for record in records):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Choose a nonempty realtime draft batch.")
        stored = deepcopy(records)
        expected = {row["release"]["releaseId"]: row for row in expected_drafts or []}
        connection = await self._connection()
        try:
            async with connection.transaction():
                await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                for record in stored:
                    identity = record["release"]["releaseId"]
                    if identity in expected:
                        row = await connection.fetchrow("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                            FROM catalog_release cr JOIN catalog_object co USING(object_id)
                            WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""",UUID(identity))
                        if row is None or row["status"] != "DRAFT" or await self._hydrate(connection,row) != expected[identity]:
                            raise CatalogRuntimeError("VERSION_CONFLICT","Mutable draft changed.",status_code=409)
                        if record["release"] != expected[identity]["release"]:
                            # Sources are mutable, other envelope/identity facts
                            # are retained exactly by the existing-node Workflow.
                            before = {k:v for k,v in expected[identity]["release"].items() if k != "sourceRefs"}
                            after = {k:v for k,v in record["release"].items() if k != "sourceRefs"}
                            if before != after:
                                raise CatalogRuntimeError("VERSION_CONFLICT","Draft envelope identity changed.")
                        await self._delete_payload(connection,"REALTIME_TARIFF",identity,"1.0.0")
                        await connection.execute("DELETE FROM catalog_release_source WHERE release_id=$1::uuid",UUID(identity))
                        for source in record["release"]["sourceRefs"]:
                            await connection.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6)",
                                UUID(source["sourceId"]),UUID(identity),source["sourceTypeCode"],source["locator"],source.get("version"),source.get("sha256"))
                        await self._insert_payload(connection,record)
                    else:
                        await self._save_in_transaction(connection,record)
                await _bump_catalog_ui_generation(connection,["realtime-tariffs"])
                return stored
        finally:
            await connection.close()

    async def publish_spot_batch(self, plans, drafts, expected_revision):
        if len(plans) != len(drafts) or not plans or any(
            draft["release"]["categoryCode"] != "REALTIME_TARIFF" for draft in drafts):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Choose a nonempty realtime node draft batch.")
        connection = await self._connection()
        try:
            async with connection.transaction():
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                if revision != expected_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Formal catalog changed.", status_code=409)
                result = []
                for plan,draft in zip(plans,drafts):
                    # The outer transaction holds the revision row throughout.
                    # Advance its own check after each mutation, not a competing
                    # writer's revision, and reuse the existing guarded action.
                    revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")
                    result.append(await self.apply_publication_in_transaction(connection,"realtime-tariffs",plan,draft,revision))
                return result
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    async def list_residential_geo_scopes(self, country_code):
        from .residential_geo_scope import read_residential_geo_scopes
        connection=await self._connection()
        try:return await read_residential_geo_scopes(connection,country_code)
        finally:await connection.close()

    async def maintenance_group_for_draft(self, release_id: str) -> str | None:
        connection = await self._connection()
        try:
            identity = await connection.fetchval("SELECT group_id FROM catalog_maintenance_draft_member WHERE draft_release_id=$1::uuid", UUID(release_id))
            return None if identity is None else str(identity)
        finally:
            await connection.close()

    async def _delete_mutable_group_draft(self, connection: Any, record: dict[str, Any]) -> None:
        release = record["release"]
        if release["status"] != "DRAFT":
            raise CatalogRuntimeError("VERSION_CONFLICT", "Only this group's mutable drafts can be abandoned.", status_code=409)
        identity = UUID(release["releaseId"])
        await self._delete_payload(connection, release["categoryCode"], release["releaseId"], release["schemaVersion"])
        await connection.execute("DELETE FROM catalog_release_source WHERE release_id=$1::uuid", identity)
        await connection.execute("DELETE FROM catalog_release_business_month WHERE release_id=$1::uuid", identity)
        await connection.execute("DELETE FROM catalog_release WHERE release_id=$1::uuid AND status='DRAFT'", identity)

    async def abandon_maintenance_draft_group(self, expected_group: dict[str, Any]) -> None:
        connection = await self._connection()
        try:
            async with connection.transaction():
                # Same write lock order as Save/Publish, not a formal mutation.
                await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                actual = await self._maintenance_group_on_connection(connection, expected_group["groupId"], lock=True)
                if actual != expected_group:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The saved group changed; reload it.", status_code=409)
                await connection.execute("DELETE FROM catalog_maintenance_draft_group WHERE group_id=$1::uuid", UUID(expected_group["groupId"]))
                for member in expected_group["members"]:
                    await self._delete_mutable_group_draft(connection, member["record"])
                await _bump_catalog_ui_generation(connection, [expected_group["catalogType"]])
        finally:
            await connection.close()

    async def _maintenance_group_on_connection(self, connection: Any, group_id: str, *, lock: bool = False) -> dict[str, Any] | None:
        row = await connection.fetchrow("SELECT * FROM catalog_maintenance_draft_group WHERE group_id=$1::uuid" +
                                         (" FOR UPDATE" if lock else ""), UUID(group_id))
        if row is None:
            return None
        context = json.loads(row["range_request"]) if isinstance(row["range_request"], str) else row["range_request"]
        result = dict(groupId=str(row["group_id"]), catalogType=row["catalog_type"], operation=row["operation"], range=context,
            resolvedPriceAreaObjectIds=[str(identity) for identity in row["resolved_price_area_object_ids"]],
            draftRevision=row["draft_revision"], createdAt=row["created_at"].isoformat().replace("+00:00", "Z"),
            createdBy=str(row["created_by"]), updatedAt=row["updated_at"].isoformat().replace("+00:00", "Z"),
            updatedBy=str(row["updated_by"]))
        rows = await connection.fetch("""SELECT member.source_release_id,cr.*,co.category_code,co.scope_type,co.owner_oem_id
            FROM catalog_maintenance_draft_member member JOIN catalog_release cr ON cr.release_id=member.draft_release_id
            JOIN catalog_object co USING(object_id) WHERE member.group_id=$1::uuid ORDER BY member.source_release_id,member.draft_release_id""" +
            (" FOR UPDATE OF cr" if lock else ""),
            UUID(group_id))
        if any(row["status"] != "DRAFT" for row in rows):
            raise CatalogRuntimeError("VERSION_CONFLICT", "A member is no longer a mutable draft.", status_code=409)
        result["members"] = [{"sourceReleaseId": None if row["source_release_id"] is None else str(row["source_release_id"]),
                              "record": await self._hydrate(connection, row)} for row in rows]
        return result

    async def get_maintenance_draft_group(self, group_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                return await self._maintenance_group_on_connection(connection, group_id)
        finally:
            await connection.close()

    async def _replace_draft_payload(self, connection: Any, record: dict[str, Any]) -> None:
        """Caller has locked and compared this existing mutable draft."""
        release = record["release"]
        await self._delete_payload(connection, release["categoryCode"], release["releaseId"], release["schemaVersion"])
        await connection.execute("DELETE FROM catalog_release_source WHERE release_id=$1::uuid", UUID(release["releaseId"]))
        await connection.execute("UPDATE catalog_release SET valid_from=$2::text::timestamptz,valid_to=$3::text::timestamptz WHERE release_id=$1::uuid",
                                 UUID(release["releaseId"]), release["validFrom"], release["validTo"])
        await connection.execute("DELETE FROM catalog_release_business_month WHERE release_id=$1::uuid", UUID(release["releaseId"]))
        if release.get("businessMonth") is not None:
            await connection.execute("INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month,stopped_from_month) VALUES($1::uuid,$2,$3,$4)",
                UUID(release["releaseId"]), release["businessMonth"], release.get("businessEndMonth"), release.get("stoppedFromMonth"))
        for source in release["sourceRefs"]:
            await connection.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)",
                source["sourceId"], release["releaseId"], source["sourceTypeCode"], source["locator"], source.get("version"), source.get("sha256"))
        await self._insert_payload(connection, record)

    async def save_maintenance_draft_group(self, group: dict[str, Any], members: list[dict[str, Any]],
                                          expected_group: dict[str, Any] | None,
                                          expected_sources: list[dict[str, Any]], expected_revision: int) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                if revision != expected_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The source range changed; reload it.", status_code=409)
                for source in sorted(expected_sources, key=lambda item: item["release"]["releaseId"]):
                    row = await connection.fetchrow("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr
                        JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""",
                        UUID(source["release"]["releaseId"]))
                    if row is None or await self._hydrate(connection, row) != source:
                        raise CatalogRuntimeError("VERSION_CONFLICT", "A source value changed; reload the range.", status_code=409)
                actual = await self._maintenance_group_on_connection(connection, group["groupId"], lock=True)
                if expected_group is None and actual is not None:
                    if (actual["catalogType"], actual["range"], actual["createdBy"]) != (
                        group["catalogType"], group["range"], group["createdBy"]):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Draft group identity changed.", status_code=409)
                    return actual
                if actual != expected_group:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "A group draft changed; reload it.", status_code=409)
                if (group["operation"] == "CREATE" and (expected_sources or any(member["sourceReleaseId"] is not None for member in members)) or
                        group["operation"] == "UPDATE" and {member["sourceReleaseId"] for member in members} != {source["release"]["releaseId"] for source in expected_sources}):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Draft members do not match their sources.", status_code=409)
                if actual is None:
                    await connection.execute("""INSERT INTO catalog_maintenance_draft_group
                        (group_id,catalog_type,country_code,business_month,range_request,draft_revision,created_at,created_by,updated_at,updated_by,resolved_price_area_object_ids,operation)
                        VALUES($1::uuid,$2,$3,$4,$5::jsonb,$6,$7::text::timestamptz,$8::uuid,$9::text::timestamptz,$10::uuid,$11::uuid[],$12)""",
                        UUID(group["groupId"]), group["catalogType"], group["range"]["countryCode"], group["range"]["month"],
                        json.dumps(group["range"]), group["draftRevision"], group["createdAt"], UUID(group["createdBy"]),
                        group["updatedAt"], UUID(group["updatedBy"]), [UUID(identity) for identity in group["resolvedPriceAreaObjectIds"]], group["operation"])
                old = {member["record"]["release"]["releaseId"]: member["record"] for member in (expected_group or {}).get("members", [])}
                for member in members:
                    record = deepcopy(member["record"])
                    release = record["release"]
                    if release["releaseId"] in old:
                        row = await connection.fetchrow("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr
                            JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""", UUID(release["releaseId"]))
                        if row is None or await self._hydrate(connection, row) != old[release["releaseId"]] or row["status"] != "DRAFT":
                            raise CatalogRuntimeError("VERSION_CONFLICT", "A member draft changed; reload the group.", status_code=409)
                        await self._replace_draft_payload(connection, record)
                    else:
                        await self._save_in_transaction(connection, record)
                        await connection.execute("INSERT INTO catalog_maintenance_draft_member(group_id,source_release_id,draft_release_id) VALUES($1::uuid,$2::uuid,$3::uuid)",
                            UUID(group["groupId"]), None if member["sourceReleaseId"] is None else UUID(member["sourceReleaseId"]), UUID(release["releaseId"]))
                await connection.execute("UPDATE catalog_maintenance_draft_group SET draft_revision=$2,updated_at=$3::text::timestamptz,updated_by=$4::uuid WHERE group_id=$1::uuid",
                    UUID(group["groupId"]), group["draftRevision"], group["updatedAt"], UUID(group["updatedBy"]))
                await _bump_catalog_ui_generation(connection, [group["catalogType"]])
                return await self._maintenance_group_on_connection(connection, group["groupId"])
        finally:
            await connection.close()

    async def month_range_keys(self, catalog_type: str, country_code: str) -> dict[str, Any]:
        """Read only identities and business keys, not nationwide monetary payloads."""
        projections = {
            "proxy-tariffs": ("JOIN proxy_tariff_v3 p USING(release_id)", "p.price_area_object_id",
                "cr.schema_version='3.0.0'", """jsonb_build_object('priceAreaObjectId',p.price_area_object_id::text,
                    'billingPeriod',p.billing_period,'userCategory',p.user_category,'userType',p.user_type,
                    'billingMode',p.billing_mode,'voltageLevel',p.voltage_level,'taxIncluded',p.tax_included)"""),
            "retail-tou-tariffs": ("JOIN retail_tou_tariff p USING(release_id)", "p.price_area_object_id",
                "cr.schema_version='1.0.0'", """jsonb_build_object('countryCode',p.country_code,
                    'priceAreaObjectId',p.price_area_object_id::text,'billingPeriod',p.billing_period,
                    'usePurpose',p.use_purpose,'voltageBand',p.voltage_band)"""),
            "tou-plans": ("LEFT JOIN tou_plan_v3 p3 USING(release_id) LEFT JOIN tou_plan_v4 p4 USING(release_id)",
                "COALESCE(p3.price_area_object_id,p4.price_area_object_id)",
                "cr.schema_version IN ('3.0.0','4.0.0')",
                "jsonb_build_object('priceAreaObjectId',COALESCE(p3.price_area_object_id,p4.price_area_object_id)::text)"),
        }
        if catalog_type not in projections:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Choose a monthly catalog.")
        joins, area_sql, schema_sql, data_sql = projections[catalog_type]
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")
                countries = await connection.fetch("SELECT price_area_object_id,country_code FROM catalog_price_area_country")
                mappings = (await connection.fetch("SELECT target_price_area_object_id,source_price_area_object_id FROM tou_effective_area_source")
                            if catalog_type == "tou-plans" else [])
                rows = await connection.fetch(f"""SELECT cr.release_id,cr.object_id,cr.status,cr.schema_version,
                    co.category_code,co.scope_type,co.owner_oem_id,
                    m.business_month,m.business_end_month,m.stopped_from_month,{data_sql} AS key_data
                    FROM catalog_release cr JOIN catalog_object co USING(object_id) {joins}
                    LEFT JOIN catalog_price_area_country area ON area.price_area_object_id={area_sql}
                    LEFT JOIN catalog_release_business_month m USING(release_id)
                    WHERE (area.country_code=$1 OR ($3::boolean AND area.country_code IS NULL AND EXISTS (
                        SELECT 1 FROM tou_effective_area_source mapping
                        JOIN catalog_price_area_country target ON target.price_area_object_id=mapping.target_price_area_object_id
                        WHERE mapping.source_price_area_object_id={area_sql} AND target.country_code=$1)))
                    AND co.category_code=ANY($2::text[])
                    AND cr.status IN ('PUBLISHED','INACTIVE') AND {schema_sql} ORDER BY cr.release_id""",
                    country_code, list(self._categories(catalog_type)), catalog_type == "tou-plans")
                records = [{"release": {"releaseId": str(row["release_id"]), "objectId": str(row["object_id"]),
                    "status": row["status"], "schemaVersion": row["schema_version"], "categoryCode": row["category_code"],
                    "scopeType": row["scope_type"], "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                    "businessMonth": row["business_month"], "businessEndMonth": row["business_end_month"],
                    "stoppedFromMonth": row["stopped_from_month"]},
                    "data": json.loads(row["key_data"]) if isinstance(row["key_data"], str) else row["key_data"]} for row in rows]
                return {"revision": revision, "records": records,
                    "areaCountries": {str(row["price_area_object_id"]): row["country_code"] for row in countries},
                    "touSources": {str(row["target_price_area_object_id"]): str(row["source_price_area_object_id"]) for row in mappings}}
        finally:
            await connection.close()

    async def month_range_values(self, catalog_type: str, release_ids: list[str], expected_revision: int) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")
                if revision != expected_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The range changed; preview it again.", status_code=409)
                rows = await connection.fetch("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                    m.business_month,m.business_end_month,m.stopped_from_month
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    LEFT JOIN catalog_release_business_month m USING(release_id)
                    WHERE cr.release_id=ANY($1::uuid[]) AND co.category_code=ANY($2::text[])
                    AND cr.status IN ('PUBLISHED','INACTIVE') ORDER BY cr.release_id""",
                    [UUID(identity) for identity in sorted(set(release_ids))], list(self._categories(catalog_type)))
                if len(rows) != len(set(release_ids)):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "A range target changed; preview it again.", status_code=409)
                return [await self._hydrate(connection, row) for row in rows]
        finally:
            await connection.close()

    """Typed PostgreSQL repository; it never creates defaults or selects an implicit latest release."""

    def __init__(self, database_url: str, local_delete_database_url: str | None = None) -> None:
        self._database_url = database_url
        self._local_delete_database_url = local_delete_database_url

    async def _connection(self):
        import asyncpg
        return await pooled_connect(self._database_url)

    async def _delete_connection(self):
        if self._local_delete_database_url is None:
            raise CatalogRuntimeError("NOT_AVAILABLE", "Local catalog deletion is not configured.", status_code=503)
        import asyncpg
        return await pooled_connect(self._local_delete_database_url)

    async def publication_records(self, connection: Any, catalog_type: str, release_id: str) -> list[dict[str, Any]]:
        if catalog_type in ("proxy-tariffs", "retail-tou-tariffs", "tou-plans", "realtime-tariffs"):
            selected_row = await connection.fetchrow(
                """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                   FROM catalog_release cr JOIN catalog_object co USING(object_id)
                   WHERE cr.release_id=$1::uuid AND co.category_code=ANY($2::text[])""",
                UUID(release_id), list(self._categories(catalog_type)))
            if selected_row is None:
                return []
            selected = await self._hydrate(connection, selected_row)
            if catalog_type == "retail-tou-tariffs" and selected_row["schema_version"] == "2.0.0":
                rows = await connection.fetch("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM residential_tariff p JOIN catalog_release cr USING(release_id)
                    JOIN catalog_object co USING(object_id)
                    WHERE p.country_code=$1 AND p.price_area_object_id=$2::uuid AND p.scheme_code=$3
                      AND cr.status='PUBLISHED' ORDER BY cr.release_id""",
                    selected['data']['countryCode'], UUID(selected['data']['priceAreaObjectId']), selected['data']['schemeCode'])
                return [selected, *[await self._hydrate(connection, row) for row in rows]]
            # Domain supplies the key; Repository reads only its exact siblings
            # plus the explicitly selected original for a key-moving edit.
            # Full values/sources are needed only for the selected draft.
            if catalog_type == "realtime-tariffs":
                joins = "JOIN realtime_price_month p USING(release_id)"
                key_sql = "jsonb_build_array(p.country_code,p.node_id::text,p.billing_period)"
                data_sql = "jsonb_build_object('countryCode',p.country_code,'nodeId',p.node_id::text,'billingPeriod',p.billing_period)"
                schema_sql = "cr.schema_version='1.0.0'"
            elif catalog_type == "proxy-tariffs":
                joins = "JOIN proxy_tariff_v3 p USING(release_id)"
                key_sql = """jsonb_build_array(p.price_area_object_id::text,p.billing_period,
                    p.user_category,p.user_type,p.billing_mode,p.voltage_level,p.tax_included)"""
                data_sql = """jsonb_build_object('priceAreaObjectId',p.price_area_object_id::text,
                    'billingPeriod',p.billing_period,'userCategory',p.user_category,'userType',p.user_type,
                    'billingMode',p.billing_mode,'voltageLevel',p.voltage_level,'taxIncluded',p.tax_included)"""
                schema_sql = "cr.schema_version='3.0.0'"
            elif catalog_type == "retail-tou-tariffs":
                joins = "JOIN retail_tou_tariff p USING(release_id)"
                key_sql = """jsonb_build_array(p.country_code,p.price_area_object_id::text,
                    p.billing_period,p.use_purpose,p.voltage_band)"""
                data_sql = """jsonb_build_object('countryCode',p.country_code,
                    'priceAreaObjectId',p.price_area_object_id::text,'billingPeriod',p.billing_period,
                    'usePurpose',p.use_purpose,'voltageBand',p.voltage_band)"""
                schema_sql = "cr.schema_version='1.0.0'"
            else:
                joins = "LEFT JOIN tou_plan_v3 p3 USING(release_id) LEFT JOIN tou_plan_v4 p4 USING(release_id)"
                area_sql = "COALESCE(p3.price_area_object_id,p4.price_area_object_id)::text"
                key_sql = f"jsonb_build_array({area_sql})"
                data_sql = f"jsonb_build_object('priceAreaObjectId',{area_sql})"
                schema_sql = "cr.schema_version IN ('3.0.0','4.0.0')"
            rows = await connection.fetch(
                f"""SELECT cr.release_id,cr.object_id,cr.status,cr.schema_version,
                    co.category_code,co.scope_type,co.owner_oem_id,
                    m.business_month,m.business_end_month,m.stopped_from_month,{data_sql} AS key_data
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    {joins} LEFT JOIN catalog_release_business_month m USING(release_id)
                    WHERE cr.status IN ('PUBLISHED','INACTIVE') AND cr.release_id<>$1::uuid
                    AND co.category_code=$2 AND co.scope_type=$3
                    AND co.owner_oem_id IS NOT DISTINCT FROM $4::uuid AND {schema_sql}
                    AND ({key_sql}=$5::jsonb OR cr.release_id=$6::uuid)
                    ORDER BY cr.release_id""",
                UUID(release_id), selected["release"]["categoryCode"], selected["release"]["scopeType"],
                None if selected["release"]["ownerOemId"] is None else UUID(selected["release"]["ownerOemId"]),
                json.dumps(business_key(selected)[3:]),
                None if selected["data"].get("baseReleaseId") is None else UUID(selected["data"]["baseReleaseId"]))
            records = []
            for row in rows:
                records.append({"release": {
                    "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]),
                    "categoryCode": row["category_code"], "scopeType": row["scope_type"],
                    "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                    "status": row["status"], "schemaVersion": row["schema_version"],
                    "businessMonth": row["business_month"], "businessEndMonth": row["business_end_month"],
                    "stoppedFromMonth": row["stopped_from_month"],
                }, "data": json.loads(row["key_data"]) if isinstance(row["key_data"], str) else row["key_data"]})
            return [selected, *records]
        rows = await connection.fetch(
            """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
               FROM catalog_release cr JOIN catalog_object co USING(object_id)
               WHERE co.category_code=ANY($1::text[])
                 AND (cr.status IN ('PUBLISHED','INACTIVE') OR cr.release_id=$2::uuid)
                 AND (NOT $3::boolean OR cr.schema_version IN ('3.0.0','4.0.0'))
                 AND (NOT $4::boolean OR cr.schema_version='3.0.0')
               ORDER BY cr.release_id""",
            list(self._categories(catalog_type)), UUID(release_id), catalog_type == "tou-plans", catalog_type == "proxy-tariffs")
        return [await self._hydrate(connection, row) for row in rows]

    async def list_spot_months(self, *, country_code, node_id=None, region_ids=None, year=None,
                               month=None, admin_view=False, include_hourly=False,
                               scope_type="GLOBAL", owner_oem_id=None):
        if include_hourly and (node_id is None or month is None):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Hourly reads require one node and exact month.")
        connection = await self._connection()
        try:
            return await self._spot_months_on_connection(connection,country_code=country_code,node_id=node_id,
                region_ids=region_ids,year=year,month=month,admin_view=admin_view,include_hourly=include_hourly,
                scope_type=scope_type,owner_oem_id=owner_oem_id)
        finally:
            await connection.close()

    async def _spot_months_on_connection(self, connection, *, country_code, node_id=None, region_ids=None,year=None,
        month=None,admin_view=False,include_hourly=False,scope_type="GLOBAL",owner_oem_id=None):
        # Exclude the hourly JSON in SQL, not after transferring all nodes
        # to Python or Vue. One curve reads exactly one node/month.
        fields = "p.payload" if include_hourly else "p.payload - 'hourly'"
        rows = await connection.fetch(f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                m.business_month,m.business_end_month,m.stopped_from_month,{fields} AS selected_payload
                FROM realtime_price_month p JOIN catalog_release cr USING(release_id)
                JOIN catalog_object co USING(object_id)
                JOIN catalog_release_business_month m USING(release_id)
                WHERE p.country_code=$1 AND co.scope_type=$2 AND co.owner_oem_id IS NOT DISTINCT FROM $3::uuid
                  AND ($4::uuid IS NULL OR p.node_id=$4::uuid)
                  AND ($5::uuid[] IS NULL OR p.region_object_id=ANY($5::uuid[]))
                  AND ($6::text IS NULL OR p.billing_period >= $6::text AND p.billing_period < $7::text)
                  AND ($8::text IS NULL OR p.billing_period=$8::text)
                  AND ($9::boolean OR cr.status='PUBLISHED' AND
                    (m.stopped_from_month IS NULL OR p.billing_period<m.stopped_from_month))
                ORDER BY p.node_id,p.billing_period,cr.release_id""",
                country_code,scope_type,None if owner_oem_id is None else UUID(owner_oem_id),
                None if node_id is None else UUID(node_id),
                None if region_ids is None else [UUID(identity) for identity in region_ids],
                None if year is None else f"{year:04d}-01",None if year is None else f"{year+1:04d}-01",
                month,admin_view)
        result = []
        for row in rows:
            data = row["selected_payload"]
            result.append(await self._hydrate(connection,row,data=json.loads(data) if isinstance(data,str) else data,
                sources=None if admin_view else []))
        return result

    async def read_spot_node_state(self, **selection):
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read",readonly=True):
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")
                return {"selection":selection,"revision":revision,
                    "records":await self._spot_months_on_connection(connection,**selection,admin_view=True)}
        finally:
            await connection.close()

    async def apply_spot_maintenance(self, plan, state, actor_id):
        connection = await self._connection()
        try:
            async with connection.transaction():
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                actual = await self._spot_months_on_connection(connection,**state["selection"],admin_view=True)
                if revision != state["revision"] or actual != state["records"]:
                    raise CatalogRuntimeError("VERSION_CONFLICT","The selected node changed.",status_code=409)
                for step in plan["steps"]:
                    if plan["operation"] == "DELETE":
                        await self._delete_owned_in_transaction(connection,"realtime-tariffs",step["releaseId"],actor_id)
                    else:
                        await connection.execute("UPDATE catalog_release_business_month SET stopped_from_month=$2 WHERE release_id=$1::uuid",
                            UUID(step["releaseId"]),step["stoppedFromMonth"])
                if plan["steps"]: await _bump_catalog_ui_generation(connection,["realtime-tariffs"])
                return {"operation":plan["operation"],"changedCount":len(plan["steps"]),
                    "revision":await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true")}
        finally:
            await connection.close()

    async def publication_snapshot(self, catalog_type: str, release_id: str, *, policy_source_id: str | None = None) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                revision = await connection.fetchval(
                    "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
                records = await self.publication_records(connection, catalog_type, release_id)
                # Policy CAS needs the reviewed source's exact content, not the
                # normal key-only sibling projection. Read just that sibling in
                # this same repeatable-read snapshot; unrelated rows stay light.
                if catalog_type == 'tou-plans' and policy_source_id is not None:
                    index = next((i for i, record in enumerate(records)
                        if record['release']['releaseId'] == policy_source_id
                        and policy_source_id != release_id), None)
                    if index is not None:
                        row = await connection.fetchrow("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                            FROM catalog_release cr JOIN catalog_object co USING(object_id)
                            WHERE cr.release_id=$1::uuid""", UUID(policy_source_id))
                        records[index] = await self._hydrate(connection, row)
                return {"revision": revision, "records": records}
        finally:
            await connection.close()

    async def _delete_owned_in_transaction(self, connection: Any, catalog_type: str, release_id: str, actor_id: str) -> None:
        if catalog_type=='storage-revenue-references':
            preview=await connection.fetchval('SELECT public.storage_revenue_delete_preview($1::uuid)',UUID(release_id))
            if isinstance(preview,str): preview=json.loads(preview)
            if preview is None: raise CatalogRuntimeError('VERSION_CONFLICT','Storage deletion target changed.',status_code=409)
            await connection.fetchval('SELECT public.storage_revenue_delete_exact($1::uuid,$2,$3::uuid)',UUID(release_id),preview['fingerprint'],UUID(actor_id))
            return
        if catalog_type != 'realtime-tariffs':
            # The API role may not delete; the database replaces a version only while its successor waits.
            if not await connection.fetchval("SELECT public.catalog_replace_superseded_release($1::uuid,$2::uuid)",
                                             UUID(release_id), UUID(actor_id)):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Maintenance target changed.", status_code=409)
            return
        preview = await connection.fetchval("SELECT public.catalog_spot_delete_preview($1::uuid)", UUID(release_id))
        if isinstance(preview, str):
            preview = json.loads(preview)
        if preview is None:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Maintenance target changed.", status_code=409)
        await connection.fetchval("SELECT public.catalog_delete_spot_exact($1::uuid,$2::text,$3::uuid)",
                                  UUID(release_id), preview["fingerprint"], UUID(actor_id))

    async def apply_month_maintenance(self, catalog_type: str, plan: dict[str, Any], expected_records: list[dict[str, Any]], expected_revision: int, actor_id: str, *, expected_group: dict[str, Any] | None = None) -> dict[str, Any]:
        """Apply a located Domain range as one atomic owned-data mutation."""
        connection = await self._connection()
        try:
            async with connection.transaction():
                revision = await connection.fetchval(
                    "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                if revision != expected_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The maintenance range changed; review it again.", status_code=409)
                expected = {item["release"]["releaseId"]: item for item in expected_records}
                if any(identity not in expected for identity in plan["replaceReleaseIds"]):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The maintenance targets changed.", status_code=409)
                for identity, original in sorted(expected.items()):
                    row = await connection.fetchrow(
                        """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                           FROM catalog_release cr JOIN catalog_object co USING(object_id)
                           WHERE cr.release_id=$1::uuid AND co.category_code=ANY($2::text[]) FOR UPDATE OF cr""",
                        UUID(identity), list(self._categories(catalog_type)))
                    if row is None or await self._hydrate(connection, row) != original:
                        raise CatalogRuntimeError("VERSION_CONFLICT", "A range value changed; review it again.", status_code=409)
                if expected_group is not None and (expected_group["catalogType"] != catalog_type or
                        await self._maintenance_group_on_connection(connection, expected_group["groupId"], lock=True) != expected_group):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The saved group changed; reload it.", status_code=409)
                draft_ids = {member["record"]["release"]["releaseId"] for member in (expected_group or {}).get("members", [])}
                if any(segment["recordTemplate"]["release"].get("releaseId") not in draft_ids
                       for segment in plan["segments"] if segment["recordTemplate"]["release"].get("releaseId")):
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Publication must use this group's owned drafts.", status_code=409)
                records = _month_storage_records(plan, actor_id)
                for record in records:
                    draft = deepcopy(record)
                    draft["release"].update(status="DRAFT", publishedAt=None, publishedBy=None)
                    if draft["release"]["releaseId"] in draft_ids:
                        await self._replace_draft_payload(connection, draft)
                    else:
                        await self._save_in_transaction(connection, draft)
                    record["release"]["version"] = draft["release"]["version"]
                for identity in plan["replaceReleaseIds"]:
                    await self._delete_owned_in_transaction(connection, catalog_type, identity, actor_id)
                for record in records:
                    release = record["release"]
                    await connection.execute(
                        "UPDATE catalog_release SET status='PUBLISHED',published_at=$2::text::timestamptz,published_by=$3::uuid WHERE release_id=$1::uuid",
                        UUID(release["releaseId"]), release["publishedAt"], UUID(release["publishedBy"]))
                if expected_group is not None:
                    # Consumed group metadata is never a historical supply path.
                    await connection.execute("DELETE FROM catalog_maintenance_draft_group WHERE group_id=$1::uuid", UUID(expected_group["groupId"]))
                    for identity in draft_ids - {record["release"]["releaseId"] for record in records}:
                        original = next(member["record"] for member in expected_group["members"] if member["record"]["release"]["releaseId"] == identity)
                        await self._delete_mutable_group_draft(connection, original)
                if plan["replaceReleaseIds"] or records or expected_group is not None:
                    await _bump_catalog_ui_generation(connection, [catalog_type])
                result = []
                for record in records:
                    row = await connection.fetchrow(
                        """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                           FROM catalog_release cr JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::uuid""",
                        UUID(record["release"]["releaseId"]))
                    result.append(await self._hydrate(connection, row))
                return {"records": result, "revision": await connection.fetchval(
                    "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")}
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    async def apply_publication_in_transaction(self, connection: Any, catalog_type: str, plan: dict[str, Any], expected_draft: dict[str, Any], expected_revision: int) -> dict[str, Any]:
        """Execute the Domain plan in the caller's transaction; no business selection."""
        revision = await connection.fetchval(
            "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
        if revision != expected_revision:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Formal catalog changed; review the draft again.", status_code=409)
        release = plan["record"]["release"]
        row = await connection.fetchrow(
            """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
               FROM catalog_release cr JOIN catalog_object co USING(object_id)
               WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""", UUID(release["releaseId"]))
        if row is None or await self._hydrate(connection, row) != expected_draft:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Draft changed; review it again.", status_code=409)
        if catalog_type == 'retail-tou-tariffs' and release['schemaVersion'] == '2.0.0':
            # A missing end follows the next explicit policy month, in this same transaction.
            await connection.execute('UPDATE residential_tariff SET payload=$2::jsonb WHERE release_id=$1::uuid',
                UUID(release['releaseId']), json.dumps(plan['record']['data']))
            await connection.execute('UPDATE catalog_release SET valid_from=$2::text::timestamptz,valid_to=$3::text::timestamptz WHERE release_id=$1::uuid',
                UUID(release['releaseId']), release['validFrom'], release['validTo'])
            await connection.execute('UPDATE catalog_release_business_month SET business_month=$2,business_end_month=$3 WHERE release_id=$1::uuid',
                UUID(release['releaseId']), release['businessMonth'], release['businessEndMonth'])
            retained = deepcopy(plan.get('residentialRetainedRecords', []))
            for record in retained:
                await self._save_in_transaction(connection, record)
            await connection.execute(
                'SELECT public.catalog_publish_residential($1::uuid,$2::uuid[],$3::uuid[],$4::uuid,$5::text::timestamptz)',
                UUID(release['releaseId']), [UUID(x) for x in plan['replaceReleaseIds']],
                [UUID(x['release']['releaseId']) for x in retained], UUID(release['publishedBy']), release['publishedAt'])
            await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records([plan['record']]))
            return deepcopy(plan['record'])
        if "baseReleaseId" in expected_draft["data"]:
            await connection.execute(
                "UPDATE proxy_tariff_v22_detail SET base_release_id=NULL WHERE release_id=$1::uuid",
                UUID(release["releaseId"]))
        await connection.execute(
            "UPDATE public.catalog_release_business_month SET business_end_month=$2,stopped_from_month=$3 WHERE release_id=$1::uuid",
            UUID(release["releaseId"]), release.get("businessEndMonth"), release.get("stoppedFromMonth"))
        for replaced in plan["replaceReleaseIds"]:
            # Execute the selected release's owned-row action, not a
            # GEO area deletion set that removes independent data.
            if catalog_type == 'geo-grid' and release['categoryCode'] in ('ADMIN_REGION','PRICE_AREA'):
                await connection.execute('SELECT public.catalog_correct_geo_base($1::uuid,$2::uuid,$3::uuid,$4::text::timestamptz)',UUID(replaced),UUID(release['releaseId']),UUID(release['publishedBy']),release['publishedAt'])
            elif catalog_type in ('esg-market-references','proxy-tariff-rules'):
                # ESG references retain immutable published payload history;
                # their Domain plan replaces only the exact monthly identity.
                await connection.execute("UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=$1::uuid AND status='PUBLISHED'",UUID(replaced))
            else:
                await self._delete_owned_in_transaction(connection, catalog_type, replaced, release["publishedBy"])
        for boundary in plan["boundaryUpdates"]:
            await connection.execute(
                "UPDATE public.catalog_release_business_month SET business_end_month=$2 WHERE release_id=$1::uuid",
                UUID(boundary["releaseId"]), boundary["businessEndMonth"])
        await connection.execute(
            "UPDATE catalog_release SET status='PUBLISHED',published_at=$2::text::timestamptz,published_by=$3::uuid WHERE release_id=$1::uuid",
            UUID(release["releaseId"]), release["publishedAt"], UUID(release["publishedBy"]))
        await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records([plan["record"]]))
        if "sourceWorkbookSha256" in expected_draft["data"]:
            # Return the canonical stored projection inside this same transaction.
            # No post-commit query can race a subsequent maintenance action.
            return await hydrate_v22_catalog_record(connection, release["releaseId"])
        return deepcopy(plan["record"])

    async def storage_maintenance_state(self, release_id):
        connection=await self._connection()
        try:
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                revision=await connection.fetchval('SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true')
                row=await connection.fetchrow('''SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
                    WHERE cr.release_id=$1::uuid AND co.category_code='STORAGE_REVENUE_REFERENCE' ''',UUID(release_id))
                if row is None: raise CatalogRuntimeError('NOT_FOUND','Storage rule was not found.',status_code=404)
                preview=await connection.fetchval('SELECT public.storage_revenue_delete_preview($1::uuid)',UUID(release_id))
                if isinstance(preview,str): preview=json.loads(preview)
                if preview is None: raise CatalogRuntimeError('VERSION_CONFLICT','Storage rule changed.',status_code=409)
                return dict(revision=revision,record=await self._hydrate(connection,row),
                    blockingReferences=preview['blockingReferences'],deleteFingerprint=preview['fingerprint'])
        finally: await connection.close()

    async def set_stopped_month(self, catalog_type, expected_record, month, actor_id):
        release = expected_record['release']
        connection = await self._connection()
        try:
            async with connection.transaction():
                await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                changed = await connection.fetchval("""UPDATE public.catalog_release_business_month boundary
                    SET stopped_from_month=$2,stopped_by=CASE WHEN $2::text IS NULL THEN NULL ELSE $3::uuid END,
                        stopped_at=CASE WHEN $2::text IS NULL THEN NULL ELSE statement_timestamp() END
                    FROM public.catalog_release release
                    WHERE boundary.release_id=$1::uuid AND release.release_id=boundary.release_id AND release.status='PUBLISHED'
                      AND boundary.stopped_from_month IS NOT DISTINCT FROM $4
                      AND boundary.business_end_month IS NOT DISTINCT FROM $5 RETURNING true""",
                    UUID(release['releaseId']), month, UUID(actor_id), release.get('stoppedFromMonth'), release.get('businessEndMonth'))
                if not changed:
                    raise CatalogRuntimeError('VERSION_CONFLICT', 'The record changed; read it again.', status_code=409)
                await _bump_catalog_ui_generation(connection, ['tou-plans'])
        finally:
            await connection.close()

    async def stopped_with(self, price_area_object_id):
        """The other areas that use the same time-of-use periods."""
        connection = await self._connection()
        try:
            rows = await connection.fetch("""SELECT target_price_area_object_id area FROM public.tou_effective_area_source
                WHERE source_price_area_object_id=$1::uuid AND target_price_area_object_id<>$1::uuid ORDER BY 1""", UUID(price_area_object_id))
            return [str(row['area']) for row in rows]
        finally:
            await connection.close()

    async def apply_storage_maintenance(self, state, operation, month, actor_id):
        connection=await self._connection(); identity=state['record']['release']['releaseId']
        try:
            async with connection.transaction():
                revision=await connection.fetchval('SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE')
                row=await connection.fetchrow('''SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                    FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
                    WHERE cr.release_id=$1::uuid AND co.category_code='STORAGE_REVENUE_REFERENCE' FOR UPDATE OF cr''',UUID(identity))
                if revision!=state['revision'] or row is None or await self._hydrate(connection,row)!=state['record']:
                    raise CatalogRuntimeError('VERSION_CONFLICT','Storage rule changed; preview it again.',status_code=409)
                if operation=='DELETE':
                    await connection.fetchval('SELECT public.storage_revenue_delete_exact($1::uuid,$2,$3::uuid)',UUID(identity),state['deleteFingerprint'],UUID(actor_id))
                else:
                    await connection.execute('UPDATE public.catalog_release_business_month SET stopped_from_month=$2 WHERE release_id=$1::uuid',UUID(identity),month)
                await _bump_catalog_ui_generation(connection,['tou-plans'])
                return dict(status='DELETED' if operation=='DELETE' else 'STOPPED',targetReleaseId=identity,
                    formalRevision=await connection.fetchval('SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true'))
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally: await connection.close()

    async def apply_publication(self, catalog_type: str, plan: dict[str, Any], expected_draft: dict[str, Any], expected_revision: int) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                return await self.apply_publication_in_transaction(connection, catalog_type, plan, expected_draft, expected_revision)
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    async def read_geo_snapshot(self, *, country_code: str | None = None, selection_only: bool = False, region_object_ids=(), price_area_object_ids=(), include_price_availability=False, include_unpriced_months=False):
        from .geo_read import GeoReadSnapshot
        connection = await self._connection()
        try:
            async with connection.transaction(isolation='repeatable_read', readonly=True):
                records = await self._list_geo_on_connection(connection,country_code=country_code,selection_only=selection_only)
                gaps = await connection.fetch("""SELECT category_code,scope_type,owner_oem_id,business_key,
                    valid_from,valid_to,deleted_at,deleted_release_id,reason FROM catalog_current_absence
                    WHERE category_code IN ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING')""")
                countries = await connection.fetch('SELECT price_area_object_id,country_code FROM catalog_price_area_country WHERE ($1::text IS NULL OR country_code=$1 OR price_area_object_id=ANY($2::text[]::uuid[]))',country_code,[str(UUID(v)) for v in price_area_object_ids])
                region_countries=await self._snapshot_region_country_facts(connection,region_object_ids) if region_object_ids else {}
                availability = None
                if include_price_availability and country_code == 'CN':
                    availability = {}
                    priced = await connection.fetch("""SELECT DISTINCT p.billing_period, p.price_area_object_id,
                        co.scope_type, co.owner_oem_id FROM proxy_tariff_v3 p
                        JOIN catalog_release cr USING(release_id) JOIN catalog_object co USING(object_id)
                        JOIN catalog_release_business_month bm USING(release_id)
                        JOIN catalog_price_area_country ac ON ac.price_area_object_id=p.price_area_object_id
                        WHERE ac.country_code='CN' AND cr.status='PUBLISHED' AND cr.schema_version='3.0.0'
                          AND bm.business_month <= p.billing_period
                          AND (bm.business_end_month IS NULL OR p.billing_period < bm.business_end_month)
                          AND (bm.stopped_from_month IS NULL OR p.billing_period < bm.stopped_from_month)
                          AND EXISTS (SELECT 1 FROM proxy_tariff_rate_v3 rate WHERE rate.release_id=p.release_id
                                      AND rate.energy_price IS NOT NULL)""" if not include_unpriced_months else
                        # Maintenance shows every recorded row: without time-of-use prices yet, or stopped.
                        """SELECT DISTINCT p.billing_period, p.price_area_object_id,
                        co.scope_type, co.owner_oem_id FROM proxy_tariff_v3 p
                        JOIN catalog_release cr USING(release_id) JOIN catalog_object co USING(object_id)
                        JOIN catalog_price_area_country ac ON ac.price_area_object_id=p.price_area_object_id
                        WHERE ac.country_code='CN' AND cr.status IN ('PUBLISHED','INACTIVE') AND cr.schema_version='3.0.0'""")
                    for row in priced:
                        availability.setdefault((row['billing_period'],row['scope_type'],None if row['owner_oem_id'] is None else str(row['owner_oem_id'])),set()).add(str(row['price_area_object_id']))
                from .residential_geo_scope import read_residential_geo_scopes
                residential_scopes=await read_residential_geo_scopes(connection,country_code)
                return GeoReadSnapshot(records, self._geo_absence_records(gaps),
                    {str(row['price_area_object_id']):row['country_code'] for row in countries},region_countries=region_countries,price_availability=availability,residential_geo_scopes=residential_scopes)
        finally:
            await connection.close()

    async def list_geo_current_absences(self, effective_at: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            effective_instant = datetime.fromisoformat(effective_at.replace("Z", "+00:00"))
            rows = await connection.fetch(
                """SELECT category_code,scope_type,owner_oem_id,business_key,valid_from,valid_to,deleted_at,deleted_release_id,reason
                   FROM public.catalog_current_absence
                   WHERE category_code IN ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING')
                     AND valid_from <= $1::timestamptz
                     AND (valid_to IS NULL OR $1::timestamptz < valid_to)""",
                effective_instant,
            )
            return self._geo_absence_records(rows)
        finally:
            await connection.close()

    @staticmethod
    def _geo_absence_records(rows):
        result: list[dict[str, Any]] = []
        for row in rows:
            key = row["business_key"]
            if isinstance(key, str):
                key = json.loads(key)
            result.append({"categoryCode": row["category_code"], "scopeType": row["scope_type"],
                           "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                           "validFrom": row["valid_from"].isoformat(),
                           "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat(),
                           "deletedAt": row["deleted_at"].isoformat(),
                           "deletedReleaseId": None if row.get("deleted_release_id") is None else str(row["deleted_release_id"]),
                                 "reason": row.get("reason", "DELETED"), **key})
        return result

    async def get_region_country_facts(self, object_ids, release_ids):
        if not object_ids and not release_ids:
            return {},{}
        connection=await self._connection()
        try:
            return await self._region_country_facts(connection,object_ids,release_ids)
        finally:
            await connection.close()

    async def current_region_countries(self, region_object_ids) -> dict[str, str | None]:
        connection = await self._connection()
        try:
            return await self._snapshot_region_country_facts(connection, region_object_ids)
        finally:
            await connection.close()

    @staticmethod
    async def _snapshot_region_country_facts(connection, object_ids):
        # Navigation historically follows the current revision at EACH ancestor
        # object (geo_read.region_country). Maintenance authorization above uses
        # exact release ancestry instead. Keep these existing semantics separate.
        rows=await connection.fetch("""WITH RECURSIVE chain AS (
            SELECT requested.id AS root,node.*,ARRAY[requested.id] AS seen
            FROM unnest($1::text[]::uuid[]) requested(id)
            CROSS JOIN LATERAL (
                SELECT cr.object_id,cr.status,ar.parent_region_release_id,ar.region_level,ar.region_code
                FROM catalog_release cr JOIN admin_region ar USING(release_id)
                WHERE cr.object_id=requested.id AND cr.status IN ('PUBLISHED','INACTIVE')
                ORDER BY cr.version DESC,cr.release_id DESC LIMIT 1
            ) node
            UNION ALL
            SELECT child.root,node.*,child.seen||node.object_id
            FROM chain child JOIN catalog_release link ON link.release_id=child.parent_region_release_id
            CROSS JOIN LATERAL (
                SELECT cr.object_id,cr.status,ar.parent_region_release_id,ar.region_level,ar.region_code
                FROM catalog_release cr JOIN admin_region ar USING(release_id)
                WHERE cr.object_id=link.object_id AND cr.status IN ('PUBLISHED','INACTIVE')
                ORDER BY cr.version DESC,cr.release_id DESC LIMIT 1
            ) node
            WHERE child.status='PUBLISHED' AND child.region_level<>'COUNTRY'
              AND NOT node.object_id=ANY(child.seen)
        ) SELECT root,region_code FROM chain WHERE region_level='COUNTRY' AND status='PUBLISHED'""",
            [str(UUID(v)) for v in object_ids])
        return {**dict.fromkeys(object_ids),**{str(r['root']):r['region_code'] for r in rows}}

    @staticmethod
    async def _region_country_facts(connection, object_ids, release_ids):
        # Preserve the existing SQL authority: current object vs exact historical
        # release ancestry (including archived references) are different facts.
        rows=await connection.fetch("""SELECT id,'object' AS kind,
            public.catalog_country_code_for_region(id) AS country
            FROM unnest($1::text[]::uuid[]) id
            UNION ALL SELECT id,'release' AS kind,
            public.catalog_country_for_historical_region_release(id) AS country
            FROM unnest($2::text[]::uuid[]) id""",
            [str(UUID(v)) for v in object_ids],[str(UUID(v)) for v in release_ids])
        return ({str(r['id']):r['country'] for r in rows if r['kind']=='object'},
                {str(r['id']):r['country'] for r in rows if r['kind']=='release'})

    async def get_historical_region_country(self, release_id: str) -> str | None:
        connection=await self._connection()
        try:
            return await connection.fetchval('SELECT public.catalog_country_for_historical_region_release($1::uuid)', UUID(release_id))
        finally:
            await connection.close()

    async def get_region_country_code(self, region_object_id: str) -> str | None:
        connection = await self._connection()
        try:
            return await connection.fetchval(
                "SELECT public.catalog_country_code_for_region($1::uuid)", region_object_id)
        finally:
            await connection.close()

    async def get_price_area_countries(self, object_ids: list[str] | None = None) -> dict[str, str]:
        if object_ids==[]:return {}
        connection=await self._connection()
        try:
            if object_ids is None:
                rows=await connection.fetch('SELECT price_area_object_id,country_code FROM public.catalog_price_area_country')
            elif len(object_ids)==1:
                rows=await connection.fetch('SELECT price_area_object_id,country_code FROM public.catalog_price_area_country WHERE price_area_object_id=$1::uuid',UUID(object_ids[0]))
            else:
                rows=await connection.fetch('SELECT price_area_object_id,country_code FROM public.catalog_price_area_country WHERE price_area_object_id=ANY($1::text[]::uuid[])',[str(UUID(v)) for v in object_ids])
            return {str(row['price_area_object_id']):row['country_code'] for row in rows}
        finally:await connection.close()

    async def get_price_area_locale(self, price_area_object_id: str) -> dict[str, str] | None:
        connection = await self._connection()
        try:
            row = await connection.fetchrow(
                """SELECT area.country_code, country.default_time_zone AS time_zone
                   FROM public.catalog_price_area_country area
                   LEFT JOIN public.catalog_country_time_zone country USING (country_code)
                   WHERE area.price_area_object_id = $1::uuid""",
                price_area_object_id,
            )
            return ({"countryCode": row["country_code"],
                     **({"timeZone": row["time_zone"]} if row["time_zone"] else {})}
                    if row else None)
        finally:
            await connection.close()

    async def get_country_time_zone(self, country_code: str) -> str | None:
        connection = await self._connection()
        try:
            return await connection.fetchval(
                "SELECT default_time_zone FROM public.catalog_country_time_zone WHERE country_code=$1",
                country_code,
            )
        finally:
            await connection.close()

    async def _save_in_transaction(self, connection: Any, record: dict[str, Any]) -> None:
        """Existing owned-record insertion shared by draft and group transactions."""
        release = record["release"]
        await connection.execute(
            """INSERT INTO catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
            VALUES($1::text::uuid,$2,$3,$4::text::uuid,$5::text::timestamptz,$6::text::uuid) ON CONFLICT (object_id) DO NOTHING""",
            release["objectId"], release["categoryCode"], release["scopeType"], release["ownerOemId"], release["createdAt"], release["createdBy"],
        )
        identity = await connection.fetchrow("SELECT category_code,scope_type,owner_oem_id FROM catalog_object WHERE object_id=$1::text::uuid FOR UPDATE", release["objectId"])
        actual_owner = None if identity["owner_oem_id"] is None else str(identity["owner_oem_id"])
        if (identity["category_code"], identity["scope_type"], actual_owner) != (release["categoryCode"], release["scopeType"], release["ownerOemId"]):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Catalog object identity cannot change across releases.", status_code=409)
        release["version"] = await connection.fetchval("SELECT COALESCE(MAX(version),0)+1 FROM catalog_release WHERE object_id=$1::text::uuid", release["objectId"])
        await connection.execute(
            """INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version)
            VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5::text::timestamptz,$6::text::timestamptz,$7::text::timestamptz,$8::text::uuid,$9::text::timestamptz,$10::text::uuid,$11)""",
            release["releaseId"], release["objectId"], release["version"], release["status"], release["validFrom"], release["validTo"], release["createdAt"], release["createdBy"], release["publishedAt"], release["publishedBy"], release["schemaVersion"],
        )
        if release.get("businessMonth") is not None:
            await connection.execute(
                "INSERT INTO public.catalog_release_business_month(release_id,business_month,business_end_month,stopped_from_month) VALUES($1::text::uuid,$2,$3,$4)",
                release["releaseId"], release["businessMonth"], release.get("businessEndMonth"), release.get("stoppedFromMonth"),
            )
        for source in release["sourceRefs"]:
            await connection.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)", source["sourceId"], release["releaseId"], source["sourceTypeCode"], source["locator"], source.get("version"), source.get("sha256"))
        await self._insert_payload(connection, record)

    async def save(self, catalog_type: str, record: dict[str, Any], *, country_code: str | None = None) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                await self._save_in_transaction(connection, record)
                if country_code is not None:
                    await connection.execute("SELECT public.catalog_assign_new_price_area_country($1::uuid,$2::text)",UUID(record["release"]["objectId"]),country_code)
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records([record]))
            return record
        finally:
            await connection.close()


    async def replace(self, catalog_type: str, record: dict[str, Any], *, expected_record: dict[str, Any] | None = None) -> None:
        current = await self.get(record["release"]["releaseId"])
        if current is None:
            raise KeyError(record["release"]["releaseId"])
        connection = await self._connection()
        try:
            async with connection.transaction():
                release = record["release"]
                if current[1]["release"]["status"] != "DRAFT" or release["status"] != "DRAFT":
                    await connection.fetchval(
                        "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                status = await connection.fetchval(
                    "SELECT status FROM catalog_release WHERE release_id=$1::uuid FOR UPDATE", UUID(release["releaseId"]))
                if expected_record is not None:
                    row = await connection.fetchrow(
                        "SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::uuid", UUID(release["releaseId"]))
                    if row is None or await self._hydrate(connection, row) != expected_record:
                        raise CatalogRuntimeError("VERSION_CONFLICT", "The authorized draft changed; reload before saving.", status_code=409)
                if status != current[1]["release"]["status"]:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Catalog changed; reload before saving.", status_code=409)
                if current[1]["release"]["status"] == "DRAFT" and release["status"] == "DRAFT":
                    await self._delete_payload(connection, release["categoryCode"], release["releaseId"], release["schemaVersion"])
                    if release["schemaVersion"] != current[1]["release"]["schemaVersion"]:
                        previous = current[1]["release"]["schemaVersion"]
                        mechanism_upgrade = (release['categoryCode']=='MECHANISM_PRICE'
                            and previous in ('1.0.0','2.0.0','3.0.0','4.0.0')
                            and release['schemaVersion'] in ('2.0.0','3.0.0','4.0.0','5.0.0')
                            and int(previous[0]) < int(release['schemaVersion'][0]))
                        carbon_upgrade = release['categoryCode']=='PROVINCE_CARBON_REFERENCE' and previous=='1.0.0' and release['schemaVersion']=='2.0.0'
                        if not (mechanism_upgrade or carbon_upgrade):
                            raise CatalogRuntimeError("VERSION_CONFLICT", "Unsupported draft schema transition.", status_code=409)
                        # Within this same locked draft transaction: never alter a
                        # published release or leave V2 data under a V1 envelope.
                        await connection.execute(
                            "UPDATE catalog_release SET schema_version=$2 WHERE release_id=$1::text::uuid",
                            release["releaseId"], release["schemaVersion"])
                    await connection.execute("DELETE FROM catalog_release_source WHERE release_id=$1::text::uuid", release["releaseId"])
                    await connection.execute("UPDATE catalog_release SET valid_from=$2::text::timestamptz,valid_to=$3::text::timestamptz WHERE release_id=$1::text::uuid", release["releaseId"], release["validFrom"], release["validTo"])
                    await connection.execute(
                        "DELETE FROM public.catalog_release_business_month WHERE release_id=$1::text::uuid",
                        release["releaseId"],
                    )
                    if release.get("businessMonth") is not None:
                        await connection.execute(
                            "INSERT INTO public.catalog_release_business_month(release_id,business_month,business_end_month,stopped_from_month) VALUES($1::text::uuid,$2,$3,$4)",
                            release["releaseId"], release["businessMonth"], release.get("businessEndMonth"), release.get("stoppedFromMonth"),
                        )
                    for source in release["sourceRefs"]:
                        await connection.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)", source["sourceId"], release["releaseId"], source["sourceTypeCode"], source["locator"], source.get("version"), source.get("sha256"))
                    await self._insert_payload(connection, record)
                else:
                    if release.get("businessMonth") is not None:
                        await connection.execute(
                            "UPDATE public.catalog_release_business_month SET business_end_month=$2,stopped_from_month=$3 WHERE release_id=$1::text::uuid",
                            release["releaseId"], release.get("businessEndMonth"), release.get("stoppedFromMonth"),
                        )
                    if current[1]["release"]["status"] == "DRAFT" and release["status"] == "PUBLISHED":
                        await connection.execute(
                            "UPDATE catalog_release SET status='INACTIVE' WHERE object_id=$1::text::uuid AND valid_from=$2::text::timestamptz AND status='PUBLISHED' AND release_id<>$3::text::uuid",
                            release["objectId"], release["validFrom"], release["releaseId"],
                        )
                    await connection.execute("UPDATE catalog_release SET status=$2,published_at=$3::text::timestamptz,published_by=$4::text::uuid WHERE release_id=$1::text::uuid", release["releaseId"], release["status"], release["publishedAt"], release["publishedBy"])
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records([record]))
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    async def get(self, release_id: str, *, include_trace: bool = True) -> tuple[str, dict[str, Any]] | None:
        connection = await self._connection()
        try:
            row = await connection.fetchrow("""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr JOIN catalog_object co USING(object_id) WHERE cr.release_id=$1::text::uuid""", release_id)
            if row is None: return None
            if row["category_code"] == "PROXY_TARIFF" and row["schema_version"] == "3.0.0":
                is_v22 = await connection.fetchval("SELECT EXISTS(SELECT 1 FROM proxy_tariff_v22_detail WHERE release_id=$1::text::uuid)", release_id)
                if is_v22:
                    return "proxy-tariffs", await hydrate_v22_catalog_record(connection, release_id)
            record = await self._hydrate(connection, row, include_trace=include_trace)
            return self._type_for(row["category_code"]), record
        finally:
            await connection.close()

    async def get_latest_published_geo_object(self, object_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                rows = await connection.fetch(
                """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                          area.price_area_code
                   FROM catalog_release cr JOIN catalog_object co USING(object_id)
                   LEFT JOIN price_area area ON area.release_id=cr.release_id
                   WHERE cr.object_id=$1::text::uuid AND cr.status IN ('PUBLISHED','INACTIVE')
                     AND cr.valid_from<=now()
                     AND co.category_code=ANY($2::text[])
                   ORDER BY CASE WHEN co.category_code IN ('PRICE_AREA','REGION_PRICE_AREA_BINDING')
                                 THEN cr.valid_from END DESC NULLS LAST,
                            cr.version DESC,cr.release_id DESC""",
                object_id, list(self._categories("geo-grid")),
                )
                if not rows:
                    return None
                row = rows[0]
                if (row["category_code"] in ("PRICE_AREA", "REGION_PRICE_AREA_BINDING")
                        and sum(item["status"] == "PUBLISHED" and item["valid_from"] == row["valid_from"] for item in rows) > 1):
                    return None
                if row["status"] != "PUBLISHED" or (row["valid_to"] is not None and row["valid_to"] <= datetime.now(timezone.utc)):
                    return None
                if row["category_code"] == "PRICE_AREA" and await connection.fetchval(
                    """SELECT EXISTS (SELECT 1 FROM public.catalog_current_absence gap
                       WHERE gap.category_code='PRICE_AREA'
                         AND gap.scope_type=$1 AND gap.owner_oem_id IS NOT DISTINCT FROM $2::uuid
                         AND gap.business_key->>'priceAreaCode'=$3
                         AND gap.valid_from<=now() AND (gap.valid_to IS NULL OR now()<gap.valid_to)
                         AND $4::timestamptz<=gap.valid_from
                         AND ($5::timestamptz IS NULL OR $5::timestamptz<=gap.deleted_at))""",
                    row["scope_type"], row["owner_oem_id"], row["price_area_code"],
                    row["valid_from"], row["published_at"],
                ):
                    return None
                return await self._hydrate(connection, row)
        finally:
            await connection.close()

    async def list(self, catalog_type: str, *, include_trace: bool = True) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            if catalog_type == "geo-grid":
                async with connection.transaction(isolation="repeatable_read", readonly=True):
                    return await self._list_geo_on_connection(connection)
            categories = [category for category in self._categories(catalog_type)]
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                archive_filter = " AND NOT EXISTS(SELECT 1 FROM proxy_tariff_rule archive WHERE archive.release_id=cr.release_id AND archive.archived_at IS NOT NULL)" if catalog_type=='proxy-tariff-rules' else ''
                rows = await connection.fetch(f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                    m.business_month,m.business_end_month,m.stopped_from_month
                    FROM catalog_release cr JOIN catalog_object co USING(object_id)
                    LEFT JOIN catalog_release_business_month m USING(release_id)
                    WHERE co.category_code=ANY($1::text[]){archive_filter} ORDER BY cr.object_id,cr.version,cr.release_id""", categories)
                return await self._hydrate_many(connection, rows, include_trace=include_trace)
        finally:
            await connection.close()

    async def list_scoped(self, catalog_type: str, *, price_area_object_id: str, schema_version: str | None = None, from_month: str | None = None, to_month_exclusive: str | None = None, scope_type: str = "GLOBAL", owner_oem_id: str | None = None, statuses: tuple[str, ...] | None = None, scheme_code: str | None = None, include_trace: bool = True, latest_valid_month: bool = False, tariff_dimensions: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        if latest_valid_month and catalog_type != 'proxy-tariffs':
            raise CatalogRuntimeError('SCHEMA_INVALID','Latest month requires proxy tariffs.')
        projections={
            'retail-tou-tariffs': {'1.0.0':('retail_tou_tariff','p.billing_period','NULL::text'),
                                  '2.0.0':('residential_tariff','p.effective_from','p.effective_to_exclusive')},
            'tou-plans': {'3.0.0':('tou_plan_v3','m.business_month','m.business_end_month'),
                          '4.0.0':('tou_plan_v4','m.business_month','m.business_end_month')},
            'proxy-tariffs': {'3.0.0':('proxy_tariff_v3','p.billing_period','NULL::text')},
        }
        choices=projections.get(catalog_type,{})
        if schema_version is not None:choices={k:v for k,v in choices.items() if k==schema_version}
        if not choices:raise CatalogRuntimeError('SCHEMA_INVALID','This format has no price-area scoped read.')
        queries=[]
        for version,(table,start,end) in choices.items():
            scheme='p.scheme_code' if table=='residential_tariff' else 'NULL::text'
            latest_projection=',p.billing_period AS selected_billing_period' if latest_valid_month else ''
            latest_filter="AND jsonb_build_object('userCategory',p.user_category,'userType',p.user_type,'voltageLevel',p.voltage_level,'billingMode',p.billing_mode,'priceComponent',p.price_component,'taxIncluded',p.tax_included) @> $9::jsonb" if latest_valid_month else ''
            queries.append(f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id{latest_projection},
                m.business_month,m.business_end_month,m.stopped_from_month
                FROM {table} p JOIN catalog_release cr USING(release_id) JOIN catalog_object co USING(object_id)
                LEFT JOIN catalog_release_business_month m USING(release_id)
                WHERE p.price_area_object_id=$1::uuid AND cr.schema_version='{version}'
                AND co.category_code=ANY($2::text[]) AND co.scope_type=$3
                AND co.owner_oem_id IS NOT DISTINCT FROM $4::uuid
                AND ($5::text[] IS NULL OR cr.status=ANY($5::text[]))
                AND ($6::text IS NULL OR {('p.billing_period >= $6' if table in ('retail_tou_tariff','proxy_tariff_v3') else f'({end} IS NULL OR {end}>$6)')})
                AND ($7::text IS NULL OR {start} IS NULL OR {start}<$7)
                AND ($8::text IS NULL OR {scheme}=$8) {latest_filter}""")
        connection=await self._connection()
        try:
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                joined=' UNION ALL '.join(queries)
                sql=(f'WITH scoped AS ({joined}) SELECT * FROM scoped WHERE selected_billing_period=(SELECT max(selected_billing_period) FROM scoped) ORDER BY object_id,version,release_id'
                     if latest_valid_month else 'SELECT * FROM ('+joined+') selected ORDER BY object_id,version,release_id')
                rows=await connection.fetch(sql,
                    UUID(price_area_object_id),list(self._categories(catalog_type)),scope_type,
                    UUID(owner_oem_id) if owner_oem_id else None,list(statuses) if statuses is not None else None,
                    from_month,to_month_exclusive,scheme_code,
                    *([json.dumps(tariff_dimensions or {},ensure_ascii=False)] if latest_valid_month else []))
                return await self._hydrate_many(connection,rows,include_trace=include_trace)
        finally:await connection.close()

    async def _list_geo_on_connection(self, connection: Any, *, country_code=None, selection_only=False) -> list[dict[str, Any]]:
        # Country ancestry includes every historical version. Include all versions
        # of matching objects so a later move/stop cannot resurrect an older row.
        prefix="""WITH RECURSIVE country_regions AS (
            SELECT cr.object_id,cr.release_id FROM admin_region ar JOIN catalog_release cr USING(release_id)
            WHERE ar.region_level='COUNTRY' AND ar.region_code=$2
            UNION
            SELECT cr.object_id,cr.release_id FROM admin_region ar JOIN catalog_release cr USING(release_id)
            JOIN country_regions parent ON ar.parent_region_release_id=parent.release_id
        ), selected_objects AS (
            SELECT object_id FROM country_regions
            UNION SELECT cr.object_id FROM admin_region ar JOIN catalog_release cr USING(release_id) WHERE ar.region_level='COUNTRY'
            UNION SELECT price_area_object_id FROM catalog_price_area_country WHERE country_code=$2
            UNION SELECT cr.object_id FROM region_price_area_binding_v2 b JOIN catalog_release cr USING(release_id)
                WHERE b.region_object_id IN (SELECT object_id FROM country_regions)
            UNION SELECT cr.object_id FROM region_price_area_binding b JOIN catalog_release cr USING(release_id)
                WHERE b.region_release_id IN (SELECT release_id FROM country_regions)
        ) """ if country_code is not None else ''
        country_filter="AND (co.object_id IN (SELECT object_id FROM selected_objects) OR co.category_code NOT IN ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING'))" if country_code is not None else ''
        rows = await connection.fetch(prefix+f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
            m.business_month,m.business_end_month,m.stopped_from_month
            FROM catalog_release cr JOIN catalog_object co USING(object_id)
            LEFT JOIN catalog_release_business_month m USING(release_id)
            WHERE co.category_code=ANY($1::text[]) {country_filter} ORDER BY cr.object_id,cr.version,cr.release_id""",
            list(self._categories('geo-grid')), *([country_code] if country_code is not None else []))
        ids = [row['release_id'] for row in rows]
        sources: dict[Any, list[Any]] = {}
        # These candidate sources are selection evidence, not display metadata:
        # _legacy_binding_shadows still verifies the exact V22 signature, RID and
        # predecessor boundary. Keep that authority; omit all unrelated sources.
        source_ids = [row['release_id'] for row in rows
            if row['category_code']=='REGION_PRICE_AREA_BINDING' and row['schema_version']=='2.0.0'
            and row['status']=='INACTIVE' and row['version']==2] if selection_only else ids
        source_filter = " AND source_type_code='APPROVED_V22_WORKBOOK_ROW'" if selection_only else ''
        source_rows = await connection.fetch(
            'SELECT * FROM catalog_release_source WHERE release_id=ANY($1::text[]::uuid[])'+source_filter+' ORDER BY source_id',
            [str(v) for v in source_ids]) if source_ids else []
        for row in source_rows:
            sources.setdefault(row['release_id'], []).append(row)
        payloads = {}
        for category, version in sorted({(r['category_code'],r['schema_version']) for r in rows}):
            table = self._geo_table(category, version)
            selected = [r['release_id'] for r in rows if (r['category_code'],r['schema_version']) == (category,version)]
            for payload in await connection.fetch(f'SELECT * FROM {table} WHERE release_id=ANY($1::text[]::uuid[])', [str(v) for v in selected]):
                payloads[payload['release_id']] = self._geo_data(category, payload, version)
        return [await self._hydrate(connection, row, sources=sources.get(row['release_id'], []),
                                    data=payloads[row['release_id']]) for row in rows]

    async def get_price_area_resolution_records(self, region_object_ids: list[str], grid_area_object_id: str | None) -> dict[str, list[dict[str, Any]]]:
        connection = await self._connection()
        try:
            region_ids = [UUID(value) for value in region_object_ids]
            grid_id = None if grid_area_object_id is None else UUID(grid_area_object_id)
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                descendant_rows = await connection.fetch(
                    """WITH RECURSIVE subtree AS (
                         SELECT cr.release_id,cr.object_id FROM catalog_release cr
                         JOIN catalog_object co ON co.object_id=cr.object_id
                         JOIN admin_region ar ON ar.release_id=cr.release_id
                         WHERE co.category_code='ADMIN_REGION' AND cr.object_id=$1::uuid
                           AND cr.status IN ('PUBLISHED','INACTIVE')
                         UNION
                         SELECT child.release_id,child.object_id FROM catalog_release child
                         JOIN catalog_object co ON co.object_id=child.object_id
                         JOIN admin_region ar ON ar.release_id=child.release_id
                         JOIN subtree parent ON ar.parent_region_release_id=parent.release_id
                         WHERE co.category_code='ADMIN_REGION' AND child.status IN ('PUBLISHED','INACTIVE')
                       ) SELECT DISTINCT object_id FROM subtree""",
                    region_ids[0],
                )
                descendant_ids = list({row["object_id"] for row in descendant_rows} | set(region_ids))
                binding_rows = await connection.fetch(
                    """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM region_price_area_binding_v2 b
                       JOIN catalog_release cr ON cr.release_id=b.release_id
                       JOIN catalog_object co ON co.object_id=cr.object_id
                        WHERE cr.status IN ('PUBLISHED','INACTIVE') AND EXISTS (
                          SELECT 1 FROM region_price_area_binding_v2 b2
                          JOIN catalog_release cr2 ON cr2.release_id=b2.release_id
                          WHERE cr2.object_id=cr.object_id AND b2.region_object_id=ANY($1::uuid[])
                        )""",
                    descendant_ids,
                )
                bindings = [await self._hydrate(connection, row) for row in binding_rows]
                relevant_region_ids = list(set(region_ids) | {UUID(record["data"]["regionObjectId"]) for record in bindings if record["data"].get("regionObjectId")})
                region_rows = await connection.fetch(
                    """WITH RECURSIVE ancestry AS (
                         SELECT cr.release_id,cr.object_id,ar.parent_region_release_id
                         FROM catalog_release cr JOIN catalog_object co ON co.object_id=cr.object_id
                         JOIN admin_region ar ON ar.release_id=cr.release_id
                         WHERE co.category_code='ADMIN_REGION' AND cr.object_id=ANY($1::uuid[])
                           AND cr.status IN ('PUBLISHED','INACTIVE')
                         UNION
                         SELECT parent.release_id,parent.object_id,ar.parent_region_release_id
                         FROM catalog_release parent JOIN catalog_object co ON co.object_id=parent.object_id
                         JOIN admin_region ar ON ar.release_id=parent.release_id
                         JOIN ancestry child ON child.parent_region_release_id=parent.release_id
                         WHERE co.category_code='ADMIN_REGION'
                       )
                       SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM catalog_release cr JOIN catalog_object co USING(object_id)
                       WHERE co.category_code='ADMIN_REGION'
                         AND cr.object_id IN (SELECT object_id FROM ancestry UNION SELECT unnest($1::uuid[]))""",
                    relevant_region_ids,
                )
                area_ids = list({UUID(record["data"]["priceAreaObjectId"]) for record in bindings})
                area_rows = await connection.fetch(
                    """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM catalog_release cr JOIN catalog_object co USING(object_id)
                       WHERE co.category_code='PRICE_AREA' AND cr.status IN ('PUBLISHED','INACTIVE') AND cr.object_id=ANY($1::uuid[])""",
                    area_ids,
                )
                area_records = [await self._hydrate(connection, row) for row in area_rows]
                area_codes = list({record["data"]["priceAreaCode"] for record in area_records})
                grid_rows = await connection.fetch(
                    """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM catalog_release cr JOIN catalog_object co USING(object_id)
                       WHERE co.category_code='GRID_AREA' AND cr.object_id=$1::uuid""",
                    grid_id,
                ) if grid_id is not None else []
                grid_release_ids = [row["release_id"] for row in grid_rows]
                grid_binding_rows = await connection.fetch(
                    """SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM region_grid_binding b JOIN catalog_release cr ON cr.release_id=b.release_id
                       JOIN catalog_object co ON co.object_id=cr.object_id
                       WHERE cr.status='PUBLISHED' AND b.grid_area_release_id=ANY($1::uuid[])""",
                    grid_release_ids,
                ) if grid_release_ids else []
                gap_rows = await connection.fetch(
                    """SELECT category_code,scope_type,owner_oem_id,business_key,valid_from,valid_to,deleted_at,deleted_release_id,reason
                       FROM public.catalog_current_absence gap
                       WHERE (category_code='REGION_PRICE_AREA_BINDING'
                              AND business_key->>'regionObjectId'=ANY($1::text[]))
                          OR (category_code='PRICE_AREA'
                              AND business_key->>'priceAreaCode'=ANY($2::text[]))
                          OR (category_code='ADMIN_REGION' AND EXISTS (
                              SELECT 1 FROM public.admin_region region
                              JOIN public.catalog_release release USING(release_id)
                              WHERE release.object_id::text=ANY($3::text[])
                                AND region.region_code=gap.business_key->>'regionCode'))""",
                    [str(value) for value in relevant_region_ids], area_codes,
                    [str(row["object_id"]) for row in region_rows],
                )
                absences = []
                for row in gap_rows:
                    key = row["business_key"]
                    if isinstance(key, str):
                        key = json.loads(key)
                    absences.append({"categoryCode": row["category_code"],
                                     "scopeType": row["scope_type"],
                                     "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                                     "validFrom": row["valid_from"].isoformat().replace("+00:00", "Z"),
                                     "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat().replace("+00:00", "Z"),
                                     "deletedAt": row["deleted_at"].isoformat().replace("+00:00", "Z"),
                                     "deletedReleaseId": None if row.get("deleted_release_id") is None else str(row["deleted_release_id"]),
                                     "reason": row.get("reason", "DELETED"),
                                     **key})
                return {
                    "adminRegions": [await self._hydrate(connection, row) for row in region_rows],
                    "priceAreas": area_records,
                    "bindings": bindings,
                    "gridAreas": [await self._hydrate(connection, row) for row in grid_rows],
                    "regionGridBindings": [await self._hydrate(connection, row) for row in grid_binding_rows],
                    "absences": absences,
                }
        finally:
            await connection.close()

    async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
        connection = await self._connection()
        try:
            row = await connection.fetchrow(
                "SELECT source_price_area_object_id FROM tou_effective_area_source "
                "WHERE target_price_area_object_id=$1::text::uuid", price_area_object_id,
            )
            return str(row["source_price_area_object_id"]) if row is not None else price_area_object_id
        finally:
            await connection.close()

    async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            return await self._tou_current_absences_on_connection(connection, price_area_object_id)
        finally:
            await connection.close()

    async def list_tou_exact_boundaries(self, price_area_object_id: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            return await self._tou_exact_boundaries_on_connection(connection, price_area_object_id)
        finally:
            await connection.close()

    async def _tou_exact_boundaries_on_connection(self, connection: Any, price_area_object_id: str) -> list[dict[str, Any]]:
        rows = await connection.fetch(
            """SELECT target_price_area_object_id,scope_type,owner_oem_id,user_category,user_type,
                      billing_mode,voltage_level,valid_from,valid_to,boundary_reason,event_order
               FROM public.tou_v4_boundary WHERE target_price_area_object_id=$1::uuid""",
            UUID(price_area_object_id),
        )
        return [{"matchType": "EXACT_COMBINATION", "reason": row["boundary_reason"],
                 "targetPriceAreaObjectId": str(row["target_price_area_object_id"]),
                 "scopeType": row["scope_type"],
                 "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                 "userCategory": row["user_category"], "userType": row["user_type"],
                 "billingMode": row["billing_mode"], "voltageLevel": row["voltage_level"],
                 "validFrom": row["valid_from"].isoformat().replace("+00:00", "Z"),
                 "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat().replace("+00:00", "Z"),
                 "stopOrder": row["event_order"]} for row in rows]

    async def _tou_current_absences_on_connection(self, connection: Any, price_area_object_id: str) -> list[dict[str, Any]]:
        rows = await connection.fetch(
            """SELECT scope_type,owner_oem_id,valid_from,valid_to,deleted_at
               FROM public.catalog_current_absence
               WHERE category_code='TOU_PLAN'
                 AND business_key->>'sourcePriceAreaObjectId'=$1""",
            price_area_object_id,
        )
        deleted = [{"scopeType": row["scope_type"],
                 "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                 "validFrom": row["valid_from"].isoformat().replace("+00:00", "Z"),
                 "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat().replace("+00:00", "Z"),
                 "deletedAt": row["deleted_at"].isoformat().replace("+00:00", "Z")}
                for row in rows]
        stop_rows = await connection.fetch(
            """SELECT scope_type,owner_oem_id,valid_from,stopped_at,stop_order
               FROM public.catalog_tou_monthly_stop
               WHERE source_price_area_object_id=$1::uuid""",
            UUID(price_area_object_id),
        )
        return deleted + [{"categoryCode": "TOU_PLAN", "reason": "STOPPED",
                           "scopeType": row["scope_type"],
                           "ownerOemId": None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),
                           "validFrom": row["valid_from"].isoformat().replace("+00:00", "Z"),
                           "validTo": None,
                           "stoppedAt": row["stopped_at"].isoformat().replace("+00:00", "Z"),
                           "stopOrder": row["stop_order"]}
                          for row in stop_rows]

    async def get_tou_effective_snapshot(self, price_area_object_id: str) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
        connection = await self._connection()
        try:
            # Mapping, formal releases and negative boundaries must come from
            # one MVCC snapshot. A delete/publish between separate reads could
            # otherwise resurrect a former release in the same response.
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                mapping = await connection.fetchrow(
                    "SELECT source_price_area_object_id FROM tou_effective_area_source "
                    "WHERE target_price_area_object_id=$1::text::uuid", price_area_object_id,
                )
                source_area_id = str(mapping["source_price_area_object_id"]) if mapping else price_area_object_id
                if source_area_id != price_area_object_id and await connection.fetchval(
                    "SELECT to_regclass('public.catalog_price_area_country')"
                ) is not None:
                    source_is_live = await connection.fetchval(
                        "SELECT EXISTS (SELECT 1 FROM public.catalog_object "
                        "WHERE object_id=$1::uuid AND category_code='PRICE_AREA')",
                        UUID(source_area_id),
                    )
                    identities = await connection.fetch(
                        """SELECT price_area_object_id,country_code
                           FROM public.catalog_price_area_country
                           WHERE price_area_object_id=ANY($1::uuid[])""",
                        [UUID(price_area_object_id), UUID(source_area_id)],
                    )
                    if source_is_live and (len(identities) != 2 or len({row["country_code"] for row in identities}) != 1):
                        raise CatalogRuntimeError(
                            "COUNTRY_SCOPE_CONFLICT",
                            "TOU source and requested price area do not share one formal country.",
                            status_code=409,
                        )
                rows = await connection.fetch(
                    """WITH target_objects AS (
                         SELECT cr.object_id FROM tou_plan_v3 p
                         JOIN catalog_release cr ON cr.release_id=p.release_id
                         WHERE p.price_area_object_id=$1::text::uuid AND cr.schema_version='3.0.0'
                         UNION
                         SELECT cr.object_id FROM tou_plan_v4 p
                         JOIN catalog_release cr ON cr.release_id=p.release_id
                         WHERE p.price_area_object_id=$2::text::uuid AND cr.schema_version='4.0.0'
                       )
                       SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM catalog_release cr JOIN target_objects target ON target.object_id=cr.object_id
                       JOIN catalog_object co ON co.object_id=cr.object_id
                       WHERE cr.status IN ('PUBLISHED','INACTIVE') AND cr.schema_version IN ('3.0.0','4.0.0')
                         AND co.category_code='TOU_PLAN'""",
                    source_area_id, price_area_object_id,
                )
                records = await self._hydrate_many(connection, rows)
                for record, row in zip(records, rows):
                    record["release"]["touPublishOrder"] = row["tou_publish_order"]
                absences = await self._tou_current_absences_on_connection(connection, source_area_id)
                absences.extend(await self._tou_exact_boundaries_on_connection(connection, price_area_object_id))
                return source_area_id, records, absences
        finally:
            await connection.close()

    async def preview_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            version = await connection.fetchval(
                "SELECT schema_version FROM public.catalog_release WHERE release_id=$1::uuid",
                UUID(release_id))
            preview_function = (
                "public.catalog_tou_v4_current_delete_preview" if version == "4.0.0"
                else "public.catalog_tou_current_delete_preview"
            )
            value = await connection.fetchval(
                f"SELECT {preview_function}($1::uuid)", UUID(release_id))
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published TOU release was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                version = await connection.fetchval(
                    "SELECT schema_version FROM public.catalog_release WHERE release_id=$1::uuid",
                    UUID(release_id))
                delete_function = (
                    "public.catalog_delete_tou_v4_current_exact" if version == "4.0.0"
                    else "public.catalog_delete_tou_current_exact"
                )
                value = await connection.fetchval(
                    f"SELECT {delete_function}($1::uuid,$2::text,$3::uuid)",
                    UUID(release_id), fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code == "CATALOG_DELETE_TARGET_NOT_FOUND":
                    raise CatalogRuntimeError("NOT_FOUND", "The published TOU release was not found.", status_code=404) from error
                if code == "CATALOG_DELETE_SELECTION_CHANGED":
                    raise CatalogRuntimeError(code, "The deletion set changed; reopen the preview.", status_code=409) from error
                if code in {"CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION",
                            "CATALOG_DELETE_DEPENDENCIES_OUTSIDE_EXACT_SCOPE"}:
                    raise CatalogRuntimeError(code, "Dependent formal data must be handled in the same deletion transaction.", status_code=409) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def preview_retail_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            value = await connection.fetchval(
                "SELECT public.catalog_retail_tou_delete_preview($1::uuid)", UUID(release_id))
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published retail TOU release was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                value = await connection.fetchval(
                    "SELECT public.catalog_delete_retail_tou_exact($1::uuid,$2::text,$3::uuid)",
                    UUID(release_id), fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code == "CATALOG_DELETE_TARGET_NOT_FOUND":
                    raise CatalogRuntimeError("NOT_FOUND", "The published retail TOU release was not found.", status_code=404) from error
                if code == "CATALOG_DELETE_SELECTION_CHANGED":
                    raise CatalogRuntimeError(code, "The deletion set changed; reopen the preview.", status_code=409) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def preview_tou_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            schema_version = await connection.fetchval(
                "SELECT schema_version FROM public.catalog_release WHERE release_id=$1::uuid", UUID(release_id))
            function_name = ("catalog_tou_v4_monthly_stop_preview" if schema_version == "4.0.0"
                             else "catalog_tou_monthly_stop_preview")
            value = await connection.fetchval(
                f"SELECT public.{function_name}($1::uuid,$2::text)",
                UUID(release_id), effective_month,
            )
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published TOU release was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def stop_tou_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                schema_version = await connection.fetchval(
                    "SELECT schema_version FROM public.catalog_release WHERE release_id=$1::uuid", UUID(release_id))
                function_name = ("catalog_stop_tou_v4_monthly" if schema_version == "4.0.0"
                                 else "catalog_stop_tou_monthly")
                value = await connection.fetchval(
                    f"SELECT public.{function_name}($1::uuid,$2::text,$3::text,$4::uuid)",
                    UUID(release_id), effective_month, fingerprint, UUID(actor_id),
                )
            except Exception as error:
                code = str(error).splitlines()[0]
                if code in {"CATALOG_STOP_TARGET_NOT_PUBLISHED", "CATALOG_STOP_SELECTION_CHANGED",
                            "CATALOG_STOP_TARGET_NOT_CURRENT", "CATALOG_STOP_ALREADY_EXISTS"}:
                    raise CatalogRuntimeError(code, "Monthly stop selection changed; reload the formal release.", status_code=409) from error
                if code == "CATALOG_STOP_INVALID_MONTH":
                    raise CatalogRuntimeError(code, "The effective month is invalid.", status_code=422) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def preview_geo_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            value = await connection.fetchval(
                "SELECT public.catalog_geo_monthly_stop_preview($1::uuid,$2::text)",
                UUID(release_id), effective_month)
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published GEO release was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def stop_geo_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                value = await connection.fetchval(
                    "SELECT public.catalog_stop_geo_monthly($1::uuid,$2::text,$3::text,$4::uuid)",
                    UUID(release_id), effective_month, fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code in {"CATALOG_STOP_TARGET_NOT_PUBLISHED", "CATALOG_STOP_SELECTION_CHANGED",
                            "CATALOG_STOP_TARGET_NOT_CURRENT"}:
                    raise CatalogRuntimeError(code, "GEO stop selection changed; reopen the preview.", status_code=409) from error
                if code == "CATALOG_STOP_INVALID_MONTH":
                    raise CatalogRuntimeError(code, "The effective month is invalid.", status_code=422) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def preview_geo_binding_current_delete(self, release_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            value = await connection.fetchval(
                "SELECT public.catalog_geo_binding_delete_preview($1::uuid)", UUID(release_id))
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published GEO binding was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                value = await connection.fetchval(
                    "SELECT public.catalog_delete_geo_binding_exact($1::uuid,$2::text,$3::uuid)",
                    UUID(release_id), fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code == "CATALOG_DELETE_TARGET_NOT_FOUND":
                    raise CatalogRuntimeError("NOT_FOUND", "The published GEO binding was not found.", status_code=404) from error
                if code == "CATALOG_DELETE_SELECTION_CHANGED":
                    raise CatalogRuntimeError(code, "The deletion set changed; reopen the preview.", status_code=409) from error
                if code == "CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION":
                    raise CatalogRuntimeError(code, "Dependent formal data must be handled in the same deletion transaction.", status_code=409) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def preview_geo_base_current_delete(self, release_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            value = await connection.fetchval(
                "SELECT public.catalog_geo_base_delete_preview($1::uuid)", UUID(release_id))
        finally:
            await connection.close()
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published GEO base record was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        connection = await self._delete_connection()
        try:
            try:
                value = await connection.fetchval(
                    "SELECT public.catalog_delete_geo_base_exact($1::uuid,$2::text,$3::uuid)",
                    UUID(release_id), fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code == "CATALOG_DELETE_TARGET_NOT_FOUND":
                    raise CatalogRuntimeError("NOT_FOUND", "The published GEO base record was not found.", status_code=404) from error
                if code == "CATALOG_DELETE_SELECTION_CHANGED":
                    raise CatalogRuntimeError(code, "The deletion set changed; reopen the preview.", status_code=409) from error
                if code == "CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION":
                    raise CatalogRuntimeError(code, "Dependent formal data must be handled in the same deletion transaction.", status_code=409) from error
                raise
        finally:
            await connection.close()
        return json.loads(value) if isinstance(value, str) else value

    async def list_published_price_area_records(self, catalog_type: str, price_area_object_id: str, simulation_month: str) -> list[dict[str, Any]]:
        if catalog_type not in ("tou-plans", "proxy-tariffs"):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported price-area catalog type.", status_code=422)
        is_tariff = catalog_type == "proxy-tariffs"
        connection = await self._connection()
        try:
            if is_tariff:
                return await self._list_current_proxy_records(connection,price_area_object_id,simulation_month,f"{simulation_month}~",include_inactive=True)
            table = "proxy_tariff_v3" if is_tariff else "tou_plan_v3"
            category = "PROXY_TARIFF" if is_tariff else "TOU_PLAN"
            # A national tariff baseline has many monthly keys per area. Keep
            # unrelated months out of the hydration path (which reads sources,
            # rates and components for each selected release).
            month_clause = "AND (p.billing_period=$2 OR p.billing_period IS NULL)" if is_tariff else ""
            query = f"""WITH target_objects AS (
                         SELECT DISTINCT cr.object_id FROM {table} p
                         JOIN catalog_release cr ON cr.release_id=p.release_id
                         WHERE p.price_area_object_id=$1::text::uuid AND cr.schema_version='3.0.0'
                           {month_clause}
                       )
                       SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id
                       FROM catalog_release cr JOIN target_objects target ON target.object_id=cr.object_id
                       JOIN catalog_object co ON co.object_id=cr.object_id
                       WHERE cr.status IN ('PUBLISHED','INACTIVE') AND cr.schema_version='3.0.0'
                         AND co.category_code='{category}'"""
            rows = await connection.fetch(query, price_area_object_id, simulation_month) if is_tariff else await connection.fetch(query, price_area_object_id)
            return [await self._hydrate(connection, row) for row in rows]
        finally:
            await connection.close()

    async def list_published_price_area_year_records(self, price_area_object_id: str, year: int) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            return await self._list_current_proxy_records(connection,price_area_object_id,f"{year}-01",f"{year + 1}-01",include_inactive=True)
        finally:
            await connection.close()

    async def _list_current_proxy_records(self, connection: Any, price_area_object_id: str,
                                     first_month: str, after_last_month: str,
                                     *, include_inactive: bool = False) -> list[dict[str, Any]]:
        # Four bounded reads replace one hydrate trip per row. Current records
        # retain V22 row provenance alongside explicit administrator revisions.
        async with connection.transaction(isolation="repeatable_read",readonly=True):
            status_filter = "cr.status IN ('PUBLISHED','INACTIVE')" if include_inactive else "cr.status='PUBLISHED'"
            rows = await connection.fetch(f"""SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id,
                    p.price_area_object_id,p.price_area_release_id,p.billing_period,p.user_category,
                    p.user_type,p.billing_mode,p.voltage_level,p.tax_included,p.tou_plan_release_id,p.pending_component_codes,
                    p.demand_price_cny_per_kw_month,p.capacity_price_cny_per_kva_month,p.data_status,
                    d.source_price_area_name,d.province_code,d.agency_price_cny_kwh,
                    d.pending_agency_price_text,d.other_area_month_category_text,
                    d.workbook_sha256,d.sheet_row,d.source_locator,d.base_release_id,d.draft_revision,
                    month.business_month,month.business_end_month,month.stopped_from_month
                FROM proxy_tariff_v3 p LEFT JOIN proxy_tariff_v22_detail d USING(release_id)
                JOIN catalog_release cr USING(release_id) JOIN catalog_object co USING(object_id)
                LEFT JOIN public.catalog_release_business_month month ON month.release_id=cr.release_id
                WHERE p.price_area_object_id=$1::text::uuid
                  AND p.billing_period >= $2 AND p.billing_period < $3
                  AND {status_filter} AND cr.schema_version='3.0.0'
                  AND co.category_code='PROXY_TARIFF'
                ORDER BY p.billing_period,d.sheet_row""",
                price_area_object_id,first_month,after_last_month)
            ids = [row["release_id"] for row in rows]
            if not ids:
                return []
            # New v3 formal rows need no historical workbook metadata. Keep
            # all hydration in this same repeatable-read snapshot.
            generic_rows = [row for row in rows if row["workbook_sha256"] is None]
            generic_values = await self._hydrate_many(connection, generic_rows)
            if len(generic_rows) == len(rows):
                return generic_values
            generic = {row["release_id"]: value for row,value in zip(generic_rows,generic_values)}
            rates = await connection.fetch("""SELECT release_id,tier_code,energy_price FROM proxy_tariff_rate_v3
                WHERE release_id=ANY($1::uuid[]) ORDER BY release_id,tier_code""",ids)
            components = await connection.fetch("""SELECT release_id,component_code,energy_price FROM proxy_tariff_component_v3
                WHERE release_id=ANY($1::uuid[]) ORDER BY release_id,component_code""",ids)
            sources = await connection.fetch("""SELECT release_id,source_id,source_type_code,locator,
                source_version,sha256 FROM catalog_release_source WHERE release_id=ANY($1::uuid[])""",ids)
        rate_map: dict[UUID,list[dict[str,Any]]] = {}
        component_map: dict[UUID,list[dict[str,Any]]] = {}
        source_map = {}
        for item in sources:
            prior = source_map.get(item["release_id"])
            if prior is None or item["source_type_code"] == "APPROVED_V22_WORKBOOK_ROW":
                source_map[item["release_id"]] = item
        for item in rates:
            rate_map.setdefault(item["release_id"],[]).append({"tierCode":item["tier_code"],"energyPrice":item["energy_price"]})
        for item in components:
            component_map.setdefault(item["release_id"],[]).append({"componentCode":item["component_code"],"energyPrice":item["energy_price"]})
        result = []
        for item in rows:
            release_id = item["release_id"]
            if release_id in generic:
                result.append(generic[release_id])
                continue
            source = source_map.get(release_id)
            if source is None:
                raise CatalogRuntimeError("SOURCE_REQUIRED","V22 formal tariff lacks its source row.",status_code=500)
            data = dict(item)
            data.update({"rates_json":rate_map.get(release_id,[]),"components_json":component_map.get(release_id,[]),
                         "source_id":source["source_id"],"source_type_code":source["source_type_code"],
                         "source_ref_locator":source["locator"],"source_version":source["source_version"],
                         "source_sha256":source["sha256"]})
            projected = project_v22_catalog_record(data)
            result.append(projected)
        return result

    async def list_ui_price_area_options(self) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                area_rows = await connection.fetch("""SELECT cr.release_id,cr.object_id,cr.version,cr.status,cr.valid_from,cr.valid_to,pa.display_name,
                    (SELECT d.province_code FROM proxy_tariff_v22_detail d
                     JOIN proxy_tariff_v3 p USING(release_id)
                     WHERE p.price_area_object_id=cr.object_id LIMIT 1) AS source_province_code
                    FROM public.price_area pa JOIN public.catalog_release cr USING(release_id)
                    JOIN public.catalog_object co USING(object_id)
                    WHERE cr.status IN ('PUBLISHED','INACTIVE') AND co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL""")
                binding_rows = await connection.fetch("""SELECT cr.release_id,cr.object_id,cr.version,cr.status,cr.valid_from,cr.valid_to,cr.schema_version,b.region_object_id,b.price_area_object_id,b.coverage_type,b.is_default
                    FROM public.region_price_area_binding_v2 b JOIN public.catalog_release cr USING(release_id)
                    JOIN public.catalog_object co USING(object_id)
                    WHERE cr.status IN ('PUBLISHED','INACTIVE') AND b.region_object_id IS NOT NULL
                      AND co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL""")
                region_ids = list({row["region_object_id"] for row in binding_rows})
                region_rows = await connection.fetch("""SELECT cr.release_id,cr.object_id,cr.version,cr.status,cr.valid_from,cr.valid_to,ar.region_code,ar.display_name,ar.region_level,ar.active
                    FROM public.admin_region ar JOIN public.catalog_release cr USING(release_id)
                    JOIN public.catalog_object co USING(object_id)
                    WHERE cr.status IN ('PUBLISHED','INACTIVE') AND (ar.region_level='CITY' OR cr.object_id=ANY($1::uuid[]))
                      AND co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL""", region_ids)
            records = [
                {"release": {"categoryCode": "PRICE_AREA", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": row["status"], "scopeType": "GLOBAL", "ownerOemId": None, "validFrom": row["valid_from"].isoformat(), "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat()}, "data": {"displayName": row["display_name"], "sourceProvinceCode": row["source_province_code"]}}
                for row in area_rows
            ]
            records.extend({"release": {"categoryCode": "REGION_PRICE_AREA_BINDING", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": row["status"], "validFrom": row["valid_from"].isoformat(), "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat(), "schemaVersion": row["schema_version"], "scopeType": "GLOBAL", "ownerOemId": None}, "data": {"regionObjectId": str(row["region_object_id"]), "priceAreaObjectId": str(row["price_area_object_id"]), "coverageType": row["coverage_type"], "isDefault": row["is_default"]}} for row in binding_rows)
            records.extend({"release": {"categoryCode": "ADMIN_REGION", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": row["status"], "validFrom": row["valid_from"].isoformat(), "validTo": None if row["valid_to"] is None else row["valid_to"].isoformat(), "scopeType": "GLOBAL", "ownerOemId": None}, "data": {"regionCode": row["region_code"], "displayName": row["display_name"], "level": row["region_level"], "active": row["active"]}} for row in region_rows)
            return _project_ui_price_areas(records)
        finally:
            await connection.close()

    async def list_ui_region_group_records(self) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                grid_rows = await connection.fetch(
                    """SELECT cr.release_id,cr.object_id,cr.version,ga.grid_area_code,ga.display_name
                       FROM public.grid_area ga
                       JOIN public.catalog_release cr USING(release_id)
                       WHERE cr.status='PUBLISHED' AND ga.grid_area_code LIKE 'CN_RG_%'
                       ORDER BY ga.grid_area_code,cr.version,cr.release_id"""
                )
                binding_rows = await connection.fetch(
                    """SELECT br.release_id,br.object_id,br.version,b.region_release_id,b.grid_area_release_id,b.is_default
                       FROM public.region_grid_binding b
                       JOIN public.catalog_release br ON br.release_id=b.release_id AND br.status='PUBLISHED'
                       JOIN public.grid_area ga ON ga.release_id=b.grid_area_release_id AND ga.grid_area_code LIKE 'CN_RG_%'
                       JOIN public.catalog_release gr ON gr.release_id=ga.release_id AND gr.status='PUBLISHED'
                       ORDER BY b.grid_area_release_id,b.region_release_id,br.release_id"""
                )
                city_rows = await connection.fetch(
                    """SELECT DISTINCT ar.release_id,cr.object_id,cr.version,ar.region_code,ar.display_name,ar.region_level
                       FROM public.region_grid_binding b
                       JOIN public.catalog_release br ON br.release_id=b.release_id AND br.status='PUBLISHED'
                       JOIN public.grid_area ga ON ga.release_id=b.grid_area_release_id AND ga.grid_area_code LIKE 'CN_RG_%'
                       JOIN public.catalog_release gr ON gr.release_id=ga.release_id AND gr.status='PUBLISHED'
                       JOIN public.admin_region ar ON ar.release_id=b.region_release_id AND ar.region_level='CITY'
                       JOIN public.catalog_release cr ON cr.release_id=ar.release_id AND cr.status='PUBLISHED'
                       ORDER BY ar.region_code,ar.release_id"""
                )
            records: list[dict[str, Any]] = []
            for row in city_rows:
                records.append({"release": {"categoryCode": "ADMIN_REGION", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": "PUBLISHED"}, "data": {"regionCode": row["region_code"], "displayName": row["display_name"], "level": row["region_level"]}})
            for row in grid_rows:
                records.append({"release": {"categoryCode": "GRID_AREA", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": "PUBLISHED"}, "data": {"gridAreaCode": row["grid_area_code"], "displayName": row["display_name"]}})
            for row in binding_rows:
                records.append({"release": {"categoryCode": "REGION_GRID_BINDING", "releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "version": row["version"], "status": "PUBLISHED"}, "data": {"regionReleaseId": str(row["region_release_id"]), "gridAreaReleaseId": str(row["grid_area_release_id"]), "isDefault": row["is_default"]}})
            return records
        finally:
            await connection.close()

    async def publish_province_price_area_baseline(self, records: list[dict[str, Any]], province_release_ids: list[str]) -> None:
        connection = await self._connection()
        try:
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('catalog:province-price-area-baseline',0))")
                for province_release_id in province_release_ids:
                    province = await connection.fetchrow(
                        """SELECT co.object_id,co.category_code,co.scope_type,cr.status,ar.region_level
                           FROM catalog_release cr JOIN catalog_object co USING(object_id)
                           JOIN admin_region ar USING(release_id)
                           WHERE cr.release_id=$1::text::uuid FOR UPDATE OF co""",
                        province_release_id,
                    )
                    if province is None or (province["category_code"], province["scope_type"], province["status"], province["region_level"]) != ("ADMIN_REGION", "GLOBAL", "PUBLISHED", "PROVINCE"):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Province baseline changed after preview.", status_code=409)
                    newest = await connection.fetchval(
                        "SELECT release_id FROM catalog_release WHERE object_id=$1::uuid AND status='PUBLISHED' ORDER BY version DESC LIMIT 1",
                        province["object_id"],
                    )
                    if str(newest) != province_release_id:
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Province release changed after preview.", status_code=409)
                for record in records:
                    release = record["release"]
                    if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM catalog_object WHERE object_id=$1::text::uuid)", release["objectId"]):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Province price-area identity already exists.", status_code=409)
                    await connection.execute(
                        """INSERT INTO catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
                           VALUES($1::text::uuid,$2,'GLOBAL',NULL,$3::text::timestamptz,$4::text::uuid)""",
                        release["objectId"], release["categoryCode"], release["createdAt"], release["createdBy"],
                    )
                    await connection.execute(
                        """INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version)
                           VALUES($1::text::uuid,$2::text::uuid,1,'DRAFT',$3::text::timestamptz,NULL,$4::text::timestamptz,$5::text::uuid,NULL,NULL,$6)""",
                        release["releaseId"], release["objectId"], release["validFrom"], release["createdAt"], release["createdBy"], release["schemaVersion"],
                    )
                    for source in release["sourceRefs"]:
                        await connection.execute(
                            "INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES($1::text::uuid,$2::text::uuid,$3,$4)",
                            source["sourceId"], release["releaseId"], source["sourceTypeCode"], source["locator"],
                        )
                    await self._insert_payload(connection, record)
                    await connection.execute(
                        "UPDATE catalog_release SET status='PUBLISHED',published_at=$2::text::timestamptz,published_by=$3::text::uuid WHERE release_id=$1::text::uuid",
                        release["releaseId"], release["publishedAt"], release["publishedBy"],
                    )
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records(records))
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    async def get_review_publication(self, publication_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            existing = await connection.fetchrow("SELECT * FROM catalog_review_publication WHERE publication_id=$1::text::uuid", publication_id)
            if existing is None:
                return None
            release_ids = await connection.fetch("SELECT release_id FROM catalog_review_publication_release WHERE publication_id=$1::text::uuid ORDER BY release_order", publication_id)
            resolutions = await connection.fetch("SELECT DISTINCT blocker_code FROM catalog_review_issue_resolution WHERE publication_id=$1::text::uuid ORDER BY blocker_code", publication_id)
            return {
                "publicationId": str(existing["publication_id"]), "releaseIds": [str(row["release_id"]) for row in release_ids],
                "releaseCount": existing["release_count"], "status": "PUBLISHED",
                "publishedAt": existing["published_at"].isoformat().replace("+00:00", "Z"), "publishedBy": str(existing["published_by"]),
                "resolvedBlockerCodes": [row["blocker_code"] for row in resolutions],
                **({
                    "publicationScope": existing["publication_scope"],
                    "scopeRootRegionCode": existing["scope_root_region_code"],
                    "candidateCount": existing["candidate_count"],
                    "draftCount": existing["draft_count"],
                    "descendantDraftCount": existing["descendant_draft_count"],
                } if existing["publication_scope"] != "CANDIDATE" else {}),
                **({
                    "sourcePublicationId": str(existing["source_publication_id"]),
                    "operationCode": existing["operation_code"],
                } if existing["source_publication_id"] is not None else {}),
            }
        finally:
            await connection.close()

    async def get_review_publication_for_candidate(self, candidate_id: str, candidate_revision: int, draft_revision: int | None) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            publication_id = await connection.fetchval(
                """SELECT publication_id
                   FROM (
                     SELECT p.publication_id,p.published_at
                     FROM catalog_review_publication p
                     WHERE p.candidate_id=$1::text::uuid
                       AND p.candidate_revision=$2
                       AND p.draft_revision IS NOT DISTINCT FROM $3::integer
                     UNION ALL
                     SELECT pc.publication_id,p.published_at
                     FROM catalog_review_publication_candidate pc
                     JOIN catalog_review_publication p USING(publication_id)
                     WHERE pc.candidate_id=$1::text::uuid
                       AND pc.candidate_revision=$2
                       AND pc.draft_revision IS NOT DISTINCT FROM $3::integer
                   ) candidates
                   ORDER BY published_at DESC
                   LIMIT 1""",
                candidate_id, candidate_revision, draft_revision,
            )
        finally:
            await connection.close()
        return None if publication_id is None else await self.get_review_publication(str(publication_id))

    async def get_latest_review_releases_for_candidates(self, candidate_ids: list[str]) -> dict[str, dict[str, str]]:
        if not candidate_ids:
            return {}
        connection = await self._connection()
        try:
            rows = await connection.fetch(
                """SELECT DISTINCT ON (pc.candidate_id)
                          pc.candidate_id,pc.release_id,cr.object_id
                   FROM catalog_review_publication_candidate pc
                   JOIN catalog_review_publication p USING(publication_id)
                   JOIN catalog_release cr USING(release_id)
                   WHERE pc.candidate_id=ANY($1::uuid[])
                   ORDER BY pc.candidate_id,p.published_at DESC,p.publication_id DESC""",
                [UUID(value) for value in candidate_ids],
            )
            return {str(row["candidate_id"]): {"releaseId": str(row["release_id"]), "objectId": str(row["object_id"])} for row in rows}
        finally:
            await connection.close()

    async def get_review_publication_candidate_release(self, publication_id: str, candidate_id: str) -> dict[str, str] | None:
        connection = await self._connection()
        try:
            row = await connection.fetchrow(
                """SELECT pc.release_id,cr.object_id
                   FROM catalog_review_publication_candidate pc
                   JOIN catalog_release cr USING(release_id)
                   WHERE pc.publication_id=$1::text::uuid AND pc.candidate_id=$2::text::uuid""",
                publication_id, candidate_id,
            )
            return None if row is None else {"releaseId": str(row["release_id"]), "objectId": str(row["object_id"])}
        finally:
            await connection.close()

    async def publish_review_batch(self, publication: dict[str, Any], records: list[dict[str, Any]]) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", publication["publicationId"])
                if publication.get("publicationScope") in ("ADMIN_REGION_SUBTREE", "HIERARCHY_SEMANTICS_RECONCILIATION"):
                    await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('catalog-import:active-admin-region-set',0))")
                    actual_count = await connection.fetchval(
                        """SELECT count(*) FROM catalog_import_candidate
                           WHERE candidate_status='ACTIVE'
                             AND target_catalog_type='geo-grid'
                             AND target_category_code='ADMIN_REGION'"""
                    )
                    if actual_count != publication.get("activeAdminRegionCandidateCount"):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Administrative region candidate set changed after publication preview.", status_code=409)
                existing = await connection.fetchrow(
                    "SELECT * FROM catalog_review_publication WHERE publication_id=$1::text::uuid FOR UPDATE",
                    publication["publicationId"],
                )
                if existing is not None:
                    release_ids = await connection.fetch(
                        "SELECT release_id FROM catalog_review_publication_release WHERE publication_id=$1::text::uuid ORDER BY release_order",
                        publication["publicationId"],
                    )
                    resolutions = await connection.fetch(
                        "SELECT DISTINCT blocker_code FROM catalog_review_issue_resolution WHERE publication_id=$1::text::uuid ORDER BY blocker_code",
                        publication["publicationId"],
                    )
                    return {
                        "publicationId": str(existing["publication_id"]),
                        "candidateId": str(existing["candidate_id"]),
                        "candidateRevision": existing["candidate_revision"],
                        "draftRevision": existing["draft_revision"],
                        "sourceSha256": existing["source_sha256"],
                        "targetCatalogType": existing["target_catalog_type"],
                        "validationSha256": existing["validation_sha256"],
                        "publishedAt": existing["published_at"].isoformat().replace("+00:00", "Z"),
                        "publishedBy": str(existing["published_by"]),
                        "releaseIds": [str(row["release_id"]) for row in release_ids],
                        "releaseCount": existing["release_count"],
                        "status": "PUBLISHED",
                        "idempotent": True,
                        "resolvedBlockerCodes": [row["blocker_code"] for row in resolutions],
                        **({
                            "publicationScope": existing["publication_scope"],
                            "scopeRootRegionCode": existing["scope_root_region_code"],
                            "candidateCount": existing["candidate_count"],
                            "draftCount": existing["draft_count"],
                            "descendantDraftCount": existing["descendant_draft_count"],
                        } if existing["publication_scope"] != "CANDIDATE" else {}),
                        **({
                            "sourcePublicationId": str(existing["source_publication_id"]),
                            "operationCode": existing["operation_code"],
                        } if existing["source_publication_id"] is not None else {}),
                    }
                candidate_snapshots = publication.get("candidateSnapshots") or [{
                    "candidateId": publication["candidateId"],
                    "candidateRevision": publication["candidateRevision"],
                    "draftRevision": publication["draftRevision"],
                    "sourceSha256": publication["sourceSha256"],
                }]
                for snapshot in candidate_snapshots:
                    candidate = await connection.fetchrow(
                        "SELECT revision,candidate_status,source_sha256,target_catalog_type FROM catalog_import_candidate WHERE candidate_id=$1::text::uuid FOR UPDATE",
                        snapshot["candidateId"],
                    )
                    draft = await connection.fetchrow(
                        "SELECT revision,base_candidate_revision FROM catalog_import_review_draft WHERE candidate_id=$1::text::uuid FOR UPDATE",
                        snapshot["candidateId"],
                    )
                    actual_draft_revision = None if draft is None else draft["revision"]
                    if (
                        candidate is None
                        or candidate["candidate_status"] != "ACTIVE"
                        or candidate["revision"] != snapshot["candidateRevision"]
                        or candidate["source_sha256"] != snapshot["sourceSha256"]
                        or candidate["target_catalog_type"] != publication["targetCatalogType"]
                        or actual_draft_revision != snapshot["draftRevision"]
                        or draft is not None and draft["base_candidate_revision"] != snapshot["candidateRevision"]
                    ):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Candidate or review draft changed after publication preview.", status_code=409)
                for record in records:
                    release = record["release"]
                    if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM catalog_release WHERE release_id=$1::text::uuid)", release["releaseId"]):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Release identity already exists.", status_code=409)
                    await connection.execute(
                        """INSERT INTO catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
                        VALUES($1::text::uuid,$2,$3,$4::text::uuid,$5::text::timestamptz,$6::text::uuid) ON CONFLICT (object_id) DO NOTHING""",
                        release["objectId"], release["categoryCode"], release["scopeType"], release["ownerOemId"], release["createdAt"], release["createdBy"],
                    )
                    identity = await connection.fetchrow("SELECT category_code,scope_type,owner_oem_id FROM catalog_object WHERE object_id=$1::text::uuid FOR UPDATE", release["objectId"])
                    actual_owner = None if identity["owner_oem_id"] is None else str(identity["owner_oem_id"])
                    if (identity["category_code"], identity["scope_type"], actual_owner) != (release["categoryCode"], release["scopeType"], release["ownerOemId"]):
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Catalog object identity cannot change across releases.", status_code=409)
                    release["version"] = await connection.fetchval("SELECT COALESCE(MAX(version),0)+1 FROM catalog_release WHERE object_id=$1::text::uuid", release["objectId"])
                    await connection.execute(
                        """INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version)
                        VALUES($1::text::uuid,$2::text::uuid,$3,'DRAFT',$4::text::timestamptz,$5::text::timestamptz,$6::text::timestamptz,$7::text::uuid,NULL,NULL,$8)""",
                        release["releaseId"], release["objectId"], release["version"], release["validFrom"], release["validTo"], release["createdAt"], release["createdBy"], release["schemaVersion"],
                    )
                    for source in release["sourceRefs"]:
                        await connection.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6)", source["sourceId"], release["releaseId"], source["sourceTypeCode"], source["locator"], source.get("version"), source.get("sha256"))
                    await self._insert_payload(connection, record)
                    await connection.execute(
                        "UPDATE catalog_release SET status='PUBLISHED',published_at=$2::text::timestamptz,published_by=$3::text::uuid WHERE release_id=$1::text::uuid",
                        release["releaseId"], release["publishedAt"], release["publishedBy"],
                    )
                await connection.execute(
                    """INSERT INTO catalog_review_publication(publication_id,candidate_id,candidate_revision,draft_revision,source_sha256,target_catalog_type,status,release_count,validation_sha256,published_at,published_by,publication_scope,scope_root_region_code,candidate_count,draft_count,descendant_draft_count,operation_code,source_publication_id)
                    VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6,'PUBLISHED',$7,$8,$9::text::timestamptz,$10::text::uuid,$11,$12,$13,$14,$15,$16,$17::text::uuid)""",
                    publication["publicationId"], publication["candidateId"], publication["candidateRevision"], publication["draftRevision"], publication["sourceSha256"], publication["targetCatalogType"], len(records), publication["validationSha256"], publication["publishedAt"], publication["publishedBy"], publication.get("publicationScope", "CANDIDATE"), publication.get("scopeRootRegionCode"), publication.get("candidateCount", 1), publication.get("draftCount", 0 if publication["draftRevision"] is None else 1), publication.get("descendantDraftCount", 0), publication.get("operationCode"), publication.get("sourcePublicationId"),
                )
                for order, record in enumerate(records, start=1):
                    await connection.execute("INSERT INTO catalog_review_publication_release(publication_id,release_id,release_order) VALUES($1::text::uuid,$2::text::uuid,$3)", publication["publicationId"], record["release"]["releaseId"], order)
                for order, snapshot in enumerate(publication.get("candidateSnapshots") or [], start=1):
                    await connection.execute(
                        """INSERT INTO catalog_review_publication_candidate(publication_id,candidate_id,candidate_revision,draft_revision,source_sha256,release_id,publication_order,used_draft)
                        VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,$6::text::uuid,$7,$8)""",
                        publication["publicationId"], snapshot["candidateId"], snapshot["candidateRevision"], snapshot["draftRevision"], snapshot["sourceSha256"], snapshot["releaseId"], order, snapshot.get("usedDraft", snapshot["draftRevision"] is not None),
                    )
                resolution_rows = publication.get("resolvedBlockers") or [{
                    "candidateId": publication["candidateId"],
                    "candidateRevision": publication["candidateRevision"],
                    "draftRevision": publication["draftRevision"],
                    "blockerCode": blocker_code,
                } for blocker_code in publication.get("resolvedBlockerCodes", [])]
                for resolution in resolution_rows:
                    await connection.execute(
                        """INSERT INTO catalog_review_issue_resolution(publication_id,candidate_id,candidate_revision,draft_revision,blocker_code,resolution_code,resolved_at,resolved_by)
                        VALUES($1::text::uuid,$2::text::uuid,$3,$4,$5,'ADMIN_ACCEPTED_PARTIAL_PUBLICATION',$6::text::timestamptz,$7::text::uuid)""",
                        publication["publicationId"], resolution["candidateId"], resolution["candidateRevision"], resolution["draftRevision"], resolution["blockerCode"], publication["publishedAt"], publication["publishedBy"],
                    )
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_records(records))
                return {key: value for key, value in {**publication, "releaseIds": [record["release"]["releaseId"] for record in records], "releaseCount": len(records), "status": "PUBLISHED", "idempotent": False}.items() if key not in ("candidateSnapshots", "resolvedBlockers", "activeAdminRegionCandidateCount")}
        except Exception as error:
            _raise_current_formal_conflict(error)
            raise
        finally:
            await connection.close()

    @staticmethod
    def _type_for(category: str) -> str:
        if category == "PROXY_TARIFF_RULE": return "proxy-tariff-rules"
        if category == "STORAGE_REVENUE_REFERENCE": return "storage-revenue-references"
        if category == "REALTIME_TARIFF": return "realtime-tariffs"
        if category == "TOU_PLAN": return "tou-plans"
        if category == "PROXY_TARIFF": return "proxy-tariffs"
        if category == "RETAIL_TOU_TARIFF": return "retail-tou-tariffs"
        if category == "ESG_MARKET_REFERENCE": return "esg-market-references"
        if category == "MECHANISM_PRICE": return "mechanism-prices"
        if category == "PROVINCE_CARBON_REFERENCE": return "province-carbon-references"
        return "geo-grid"

    @staticmethod
    def _categories(catalog_type: str) -> tuple[str, ...]:
        if catalog_type == "proxy-tariff-rules": return ("PROXY_TARIFF_RULE",)
        if catalog_type == "storage-revenue-references": return ("STORAGE_REVENUE_REFERENCE",)
        if catalog_type == "esg-market-references": return ("ESG_MARKET_REFERENCE",)
        if catalog_type == "mechanism-prices": return ("MECHANISM_PRICE",)
        if catalog_type == "province-carbon-references": return ("PROVINCE_CARBON_REFERENCE",)
        if catalog_type == "realtime-tariffs": return ("REALTIME_TARIFF",)
        if catalog_type == "tou-plans": return ("TOU_PLAN",)
        if catalog_type == "proxy-tariffs": return ("PROXY_TARIFF",)
        if catalog_type == "retail-tou-tariffs": return ("RETAIL_TOU_TARIFF",)
        return ("ADMIN_REGION","REGION_DEFAULT_PATH","GRID_AREA","REGION_GRID_BINDING","PRICE_AREA","REGION_PRICE_AREA_BINDING","REGION_RESOURCE_BINDING")

    async def _insert_payload(self, connection: Any, record: dict[str, Any]) -> None:
        release_id, category, data = record["release"]["releaseId"], record["release"]["categoryCode"], record["data"]
        schema_version = record["release"].get("schemaVersion")
        v22_data = None
        if category == "PROXY_TARIFF" and schema_version == "3.0.0" and "sourceWorkbookSha256" in data:
            from ..proxy_tariff import ProxyTariffDataV3
            v22_data = data
            data = ProxyTariffDataV3.model_validate(v22_proxy_validation_record(record)["data"]).model_dump(by_alias=True, mode="json")
        if category == "PROXY_TARIFF_RULE":
            await connection.execute("INSERT INTO proxy_tariff_rule(release_id,payload) VALUES($1::uuid,$2::jsonb)",UUID(release_id),json.dumps(data))
        elif category == "STORAGE_REVENUE_REFERENCE":
            await connection.execute("INSERT INTO storage_revenue_reference(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "ESG_MARKET_REFERENCE":
            await connection.execute("INSERT INTO esg_market_reference(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "PROVINCE_CARBON_REFERENCE":
            await connection.execute("INSERT INTO province_carbon_reference(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "MECHANISM_PRICE":
            await connection.execute("INSERT INTO mechanism_price(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "REALTIME_TARIFF":
            await connection.execute("INSERT INTO realtime_price_month(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "TOU_PLAN" and schema_version == "4.0.0":
            await connection.execute("INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,user_category,user_type,billing_mode,voltage_level) VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5,$6,$7,$8)", release_id,data["priceAreaObjectId"],data["priceAreaReleaseId"],data["displayName"],data["userCategory"],data["userType"],data["billingMode"],data["voltageLevel"])
            for p in data["periods"]: await connection.execute("INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order) VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7)", release_id,p["month"],p["dayTypeCode"],p["startMinute"],p["endMinute"],p["tierCode"],p["order"])
        elif category == "TOU_PLAN" and schema_version == "3.0.0":
            await connection.execute("INSERT INTO tou_plan_v3 VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5::text[],$6::text[],$7::text[])", release_id,data["priceAreaObjectId"],data["priceAreaReleaseId"],data["displayName"],data["applicableCities"],data["applicableUserCategories"],data["applicableUserTypes"])
            for p in data["periods"]: await connection.execute("INSERT INTO tou_period_v3 VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7)", release_id,p["month"],p["dayTypeCode"],p["startMinute"],p["endMinute"],p["tierCode"],p["order"])
        elif category == "TOU_PLAN" and schema_version == "2.0.0":
            await connection.execute("INSERT INTO tou_plan_v2 VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5::text[],$6::text[],$7::text[])", release_id,data["regionReleaseId"],data["gridAreaReleaseId"],data["displayName"],data["applicableCities"],data["applicableUserCategories"],data["applicableUserTypes"])
            for p in data["periods"]: await connection.execute("INSERT INTO tou_period_v2 VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7)", release_id,p["month"],p["dayTypeCode"],p["startMinute"],p["endMinute"],p["tierCode"],p["order"])
        elif category == "TOU_PLAN":
            await connection.execute("INSERT INTO tou_plan VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5,$6)", release_id,data["regionReleaseId"],data["gridAreaReleaseId"],data["displayName"],data["userCategoryCode"],data["voltageLevelCode"])
            for p in data["periods"]: await connection.execute("INSERT INTO tou_period VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7)", release_id,p["month"],p["dayTypeCode"],p["startMinute"],p["endMinute"],p["tierCode"],p["order"])
        elif category == "RETAIL_TOU_TARIFF" and schema_version == "2.0.0":
            await connection.execute("INSERT INTO residential_tariff(release_id,payload) VALUES($1::uuid,$2::jsonb)", UUID(release_id), json.dumps(data))
        elif category == "RETAIL_TOU_TARIFF":
            await connection.execute("""INSERT INTO retail_tou_tariff
                (release_id,country_code,price_area_object_id,price_area_release_id,billing_period,
                 use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
                VALUES($1::text::uuid,$2,$3::text::uuid,$4::text::uuid,$5,$6,$7,$8,$9,$10,$11)""",
                release_id,data["countryCode"],data["priceAreaObjectId"],data["priceAreaReleaseId"],
                data["billingPeriod"],data["usePurpose"],data["voltageBand"],data["voltageBandLabel"],data["currency"],
                data["energyUnit"],data["taxIncluded"])
            for rate in data["rates"]:
                await connection.execute("INSERT INTO retail_tou_rate(release_id,tier_code,energy_price) VALUES($1::text::uuid,$2,$3)",
                                         release_id,rate["tierCode"],rate["energyPrice"])
        elif category == "PROXY_TARIFF" and schema_version == "3.0.0":
            await connection.execute("INSERT INTO proxy_tariff_v3 VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12::text::uuid,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25::text[])", release_id,data["priceAreaObjectId"],data["priceAreaReleaseId"],data["city"],data["gridZone"],data["userCategory"],data["userType"],data["voltageLevel"],data["billingMode"],data["capacityBand"],data["billingPeriod"],data["touPlanReleaseId"],data["currency"],data["energyUnit"],data["taxIncluded"],_db_decimal(data["capacityPriceCnyPerKvaMonth"]),_db_decimal(data["demandPriceCnyPerKwMonth"]),data["priceComponent"],data["dataStatus"],data["sourceLevel"],data["sourceName"],data["sourceUrl"],data["publishDate"],data["collectDate"],data.get("pendingComponentCodes", []))
            for rate in data["rates"]: await connection.execute("INSERT INTO proxy_tariff_rate_v3 VALUES($1::text::uuid,$2,$3)", release_id,rate["tierCode"],_db_decimal(rate["energyPrice"]))
            for component in data["components"]: await connection.execute("INSERT INTO proxy_tariff_component_v3 VALUES($1::text::uuid,$2,$3)", release_id,component["componentCode"],_db_decimal(component["energyPrice"]))
            if v22_data is not None:
                await connection.execute("""INSERT INTO proxy_tariff_v22_detail
                    (release_id,source_price_area_name,province_code,agency_price_cny_kwh,
                     pending_agency_price_text,other_area_month_category_text,workbook_sha256,
                     sheet_row,source_locator,base_release_id,draft_revision)
                    VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10::text::uuid,$11)""",
                    release_id,v22_data["sourcePriceAreaName"],v22_data["provinceCode"],
                    _db_decimal(v22_data["agencyPurchasePriceCnyPerKwh"]),v22_data["pendingAgencyPriceText"],
                    v22_data["otherAreaMonthCategoryText"],v22_data["sourceWorkbookSha256"],
                    v22_data["sourceSheetRow"],v22_data["sourceLocator"],
                    v22_data.get("baseReleaseId"),v22_data.get("draftRevision", 1))
        elif category == "PROXY_TARIFF" and schema_version == "2.0.0":
            await connection.execute("INSERT INTO proxy_tariff_v2 VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12::text::uuid,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)", release_id,data["regionReleaseId"],data["gridAreaReleaseId"],data["city"],data["gridZone"],data["userCategory"],data["userType"],data["voltageLevel"],data["billingMode"],data["capacityBand"],data["billingPeriod"],data["touPlanReleaseId"],data["currency"],data["energyUnit"],data["taxIncluded"],data["capacityPriceCnyPerKvaMonth"],data["demandPriceCnyPerKwMonth"],data["priceComponent"],data["dataStatus"],data["sourceLevel"],data["sourceName"],data["sourceUrl"],data["publishDate"],data["collectDate"])
            for rate in data["rates"]: await connection.execute("INSERT INTO proxy_tariff_rate_v2 VALUES($1::text::uuid,$2,$3)", release_id,rate["tierCode"],rate["energyPrice"])
            for component in data["components"]: await connection.execute("INSERT INTO proxy_tariff_component_v2 VALUES($1::text::uuid,$2,$3)", release_id,component["componentCode"],component["energyPrice"])
        elif category == "PROXY_TARIFF":
            await connection.execute("INSERT INTO proxy_tariff VALUES($1::text::uuid,$2::text::uuid,$3::text::uuid,$4,$5,$6,$7::text::uuid,$8,$9,$10)", release_id,data["regionReleaseId"],data["gridAreaReleaseId"],data["userCategoryCode"],data["voltageLevelCode"],data["billingPeriod"],data["touPlanReleaseId"],data["currency"],data["energyUnit"],data["taxIncluded"])
            for rate in data["rates"]: await connection.execute("INSERT INTO proxy_tariff_rate VALUES($1::text::uuid,$2,$3)", release_id,rate["tierCode"],rate["energyPrice"])
        else:
            await self._insert_geo(connection, category, release_id, data, schema_version)

    async def _delete_payload(self, connection: Any, category: str, release_id: str, schema_version: str) -> None:
        if category == 'PROXY_TARIFF_RULE':
            await connection.execute('DELETE FROM proxy_tariff_rule WHERE release_id=$1::uuid',UUID(release_id))
            return
        if category == 'STORAGE_REVENUE_REFERENCE':
            await connection.execute('DELETE FROM storage_revenue_reference WHERE release_id=$1::uuid',UUID(release_id))
            return
        if category == "ESG_MARKET_REFERENCE":
            await connection.execute("DELETE FROM esg_market_reference WHERE release_id=$1::uuid", UUID(release_id))
            return
        if category == "PROVINCE_CARBON_REFERENCE":
            await connection.execute("DELETE FROM province_carbon_reference WHERE release_id=$1::uuid", UUID(release_id))
            return
        if category == "MECHANISM_PRICE":
            await connection.execute("DELETE FROM mechanism_price WHERE release_id=$1::uuid", UUID(release_id))
            return
        if category == "REALTIME_TARIFF":
            await connection.execute("DELETE FROM realtime_price_month WHERE release_id=$1::uuid", UUID(release_id))
            return
        if category == "RETAIL_TOU_TARIFF" and schema_version == "2.0.0":
            await connection.execute("DELETE FROM residential_tariff WHERE release_id=$1::uuid", UUID(release_id))
            return
        table = {"TOU_PLAN":"tou_plan","PROXY_TARIFF":"proxy_tariff","RETAIL_TOU_TARIFF":"retail_tou_tariff","ADMIN_REGION":"admin_region","REGION_DEFAULT_PATH":"region_default_path","GRID_AREA":"grid_area","REGION_GRID_BINDING":"region_grid_binding","PRICE_AREA":"price_area","REGION_PRICE_AREA_BINDING":"region_price_area_binding","REGION_RESOURCE_BINDING":"region_resource_binding"}[category]
        if category == "TOU_PLAN" and schema_version == "4.0.0":
            await connection.execute("DELETE FROM tou_period_v4 WHERE release_id=$1::text::uuid", release_id)
            table = "tou_plan_v4"
        elif category == "TOU_PLAN" and schema_version == "3.0.0":
            await connection.execute("DELETE FROM tou_period_v3 WHERE release_id=$1::text::uuid", release_id)
            table = "tou_plan_v3"
        elif category == "PROXY_TARIFF" and schema_version == "3.0.0":
            await connection.execute("DELETE FROM proxy_tariff_v22_detail WHERE release_id=$1::text::uuid", release_id)
            await connection.execute("DELETE FROM proxy_tariff_rate_v3 WHERE release_id=$1::text::uuid", release_id)
            await connection.execute("DELETE FROM proxy_tariff_component_v3 WHERE release_id=$1::text::uuid", release_id)
            table = "proxy_tariff_v3"
        elif category == "RETAIL_TOU_TARIFF":
            await connection.execute("DELETE FROM retail_tou_rate WHERE release_id=$1::text::uuid", release_id)
        if category == "REGION_PRICE_AREA_BINDING" and schema_version == "2.0.0":
            table = "region_price_area_binding_v2"
        await connection.execute(f"DELETE FROM {table} WHERE release_id=$1::text::uuid", release_id)

    async def _insert_geo(self, connection: Any, category: str, release_id: str, d: dict[str, Any], schema_version: str) -> None:
        as_uuid = lambda value: None if value is None else UUID(value)
        if category == "ADMIN_REGION" and schema_version == "2.0.0":
            query = "INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone) VALUES($1,$2,$3,$4,$5,$6,$7)"
            values = [d["regionCode"], d["displayName"], d["level"], as_uuid(d["parentRegionReleaseId"]), d["active"], d.get("timeZone")]
        elif category == "ADMIN_REGION":
            query, values = "INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES($1,$2,$3,$4,$5,$6)", [d["regionCode"], d["displayName"], d["level"], as_uuid(d["parentRegionReleaseId"]), d["active"]]
        elif category == "REGION_DEFAULT_PATH":
            query, values = "INSERT INTO region_default_path VALUES($1,$2,$3,$4)", [d["pathType"], as_uuid(d["sourceRegionReleaseId"]), as_uuid(d["targetRegionReleaseId"])]
        elif category == "GRID_AREA":
            query, values = "INSERT INTO grid_area VALUES($1,$2,$3)", [d["gridAreaCode"], d["displayName"]]
        elif category == "REGION_GRID_BINDING":
            query, values = "INSERT INTO region_grid_binding VALUES($1,$2,$3,$4)", [as_uuid(d["regionReleaseId"]), as_uuid(d["gridAreaReleaseId"]), d["isDefault"]]
        elif category == "PRICE_AREA":
            query, values = "INSERT INTO price_area VALUES($1,$2,$3)", [d["priceAreaCode"], d["displayName"]]
        elif category == "REGION_PRICE_AREA_BINDING" and schema_version == "2.0.0":
            query, values = "INSERT INTO region_price_area_binding_v2 VALUES($1,$2,$3,$4,$5,$6)", [as_uuid(d["regionObjectId"]), as_uuid(d["gridAreaObjectId"]), as_uuid(d["priceAreaObjectId"]), d["coverageType"], d["isDefault"]]
        elif category == "REGION_PRICE_AREA_BINDING":
            query, values = "INSERT INTO region_price_area_binding VALUES($1,$2,$3,$4,$5)", [as_uuid(d["regionReleaseId"]), as_uuid(d["gridAreaReleaseId"]), as_uuid(d["priceAreaReleaseId"]), d["isDefault"]]
        else:
            target = d["target"]
            query, values = "INSERT INTO region_resource_binding VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [as_uuid(d["regionReleaseId"]), d["resourceTypeCode"], target["targetType"], target["locator"], as_uuid(target["resourceAreaObjectId"]), as_uuid(target["resourceAreaReleaseId"]), d["isDefault"]]
        await connection.execute(query.replace("VALUES($1", "VALUES($1::text::uuid"), release_id, *values)

    async def _hydrate(self, connection: Any, row: Any, *, sources: list[Any] | None = None, data: dict[str, Any] | None = None, v22_checked: bool = False, include_trace: bool = True) -> dict[str, Any]:
        category, release_id = row["category_code"], str(row["release_id"])
        if data is None and not include_trace and category=='RETAIL_TOU_TARIFF' and row['schema_version']=='2.0.0':
            payload=await connection.fetchval("SELECT payload - 'sourceNotes' FROM residential_tariff WHERE release_id=$1::text::uuid",release_id)
            data=json.loads(payload) if isinstance(payload,str) else payload

        if not v22_checked and category == "PROXY_TARIFF" and row["schema_version"] == "3.0.0" and await connection.fetchval(
            "SELECT EXISTS(SELECT 1 FROM proxy_tariff_v22_detail WHERE release_id=$1::uuid)", UUID(release_id)):
            return await hydrate_v22_catalog_record(connection, release_id)
        if sources is None:
            sources = await connection.fetch("SELECT * FROM catalog_release_source WHERE release_id=$1::text::uuid ORDER BY source_id", release_id)
        release = {"contractVersion":"1.0.0","categoryCode":category,"objectId":str(row["object_id"]),"releaseId":release_id,"version":row["version"],"scopeType":row["scope_type"],"ownerOemId":None if row["owner_oem_id"] is None else str(row["owner_oem_id"]),"status":row["status"],"validFrom":row["valid_from"].isoformat().replace("+00:00","Z"),"validTo":None if row["valid_to"] is None else row["valid_to"].isoformat().replace("+00:00","Z"),"sourceRefs":[{"sourceId":str(s["source_id"]),"sourceTypeCode":s["source_type_code"],"locator":s["locator"],**({"version":s["source_version"]} if s["source_version"] else {}),**({"sha256":s["sha256"]} if s["sha256"] else {})} for s in sources],"createdAt":row["created_at"].isoformat().replace("+00:00","Z"),"createdBy":str(row["created_by"]),"publishedAt":None if row["published_at"] is None else row["published_at"].isoformat().replace("+00:00","Z"),"publishedBy":None if row["published_by"] is None else str(row["published_by"]),"schemaVersion":row["schema_version"]}
        boundary = row if all(key in row.keys() for key in (
            "business_month", "business_end_month", "stopped_from_month")) else await connection.fetchrow(
                "SELECT business_month,business_end_month,stopped_from_month "
                "FROM public.catalog_release_business_month WHERE release_id=$1::text::uuid", release_id)
        for field, column in (("businessMonth", "business_month"),
                              ("businessEndMonth", "business_end_month"),
                              ("stoppedFromMonth", "stopped_from_month")):
            release[field] = boundary[column] if boundary is not None else None
        if data is None:
            data = await self._hydrate_payload(connection, category, release_id, row["schema_version"])
        return {"release":release,"data":data}

    # Bounded to this operation's selected release IDs. No process-wide cache.
    _PAYLOAD_TABLES = {
        ('PROXY_TARIFF_RULE','1.0.0'): ('proxy_tariff_rule',),
        ('PROXY_TARIFF_RULE','2.0.0'): ('proxy_tariff_rule',),
        ('STORAGE_REVENUE_REFERENCE','1.0.0'): ('storage_revenue_reference',),
        ('MECHANISM_PRICE','5.0.0'): ('mechanism_price',),
        ('MECHANISM_PRICE','4.0.0'): ('mechanism_price',),
        ('MECHANISM_PRICE','3.0.0'): ('mechanism_price',),
        ('ESG_MARKET_REFERENCE','1.0.0'): ('esg_market_reference',),
        ('ESG_MARKET_REFERENCE','2.0.0'): ('esg_market_reference',),
        ('MECHANISM_PRICE','2.0.0'): ('mechanism_price',),
        ('PROVINCE_CARBON_REFERENCE','2.0.0'): ('province_carbon_reference',),
        ('MECHANISM_PRICE','1.0.0'): ('mechanism_price',),
        ('PROVINCE_CARBON_REFERENCE','1.0.0'): ('province_carbon_reference',),
        ('REALTIME_TARIFF','1.0.0'): ('realtime_price_month',),
        ('RETAIL_TOU_TARIFF','2.0.0'): ('residential_tariff',),
        ('RETAIL_TOU_TARIFF','1.0.0'): ('retail_tou_tariff','retail_tou_rate'),
        ('TOU_PLAN','4.0.0'): ('tou_plan_v4','tou_period_v4'),
        ('TOU_PLAN','3.0.0'): ('tou_plan_v3','tou_period_v3'),
        ('TOU_PLAN','2.0.0'): ('tou_plan_v2','tou_period_v2'),
        ('TOU_PLAN','1.0.0'): ('tou_plan','tou_period'),
        ('PROXY_TARIFF','3.0.0'): ('proxy_tariff_v3','proxy_tariff_rate_v3','proxy_tariff_component_v3'),
        ('PROXY_TARIFF','2.0.0'): ('proxy_tariff_v2','proxy_tariff_rate_v2','proxy_tariff_component_v2'),
        ('PROXY_TARIFF','1.0.0'): ('proxy_tariff','proxy_tariff_rate'),
    }

    @staticmethod
    def _payload_order(table):
        return 'period_order' if 'period' in table else 'tier_code' if 'rate' in table and table!='residential_tariff' else 'component_code' if 'component' in table else 'release_id'

    async def _payload_rows(self, connection, table, release_id, prefetched):
        if prefetched is not None:
            return prefetched[table].get(UUID(release_id), [])
        if self._payload_order(table)=='release_id':
            row=await connection.fetchrow(f'SELECT * FROM {table} WHERE release_id=$1::uuid',UUID(release_id))
            return [row] if row is not None else []
        return await connection.fetch(f'SELECT * FROM {table} WHERE release_id=$1::uuid ORDER BY {self._payload_order(table)}', UUID(release_id))

    async def _hydrate_many(self, connection, rows, *, include_trace=True):
        if not rows:
            return []
        ids=[r['release_id'] for r in rows];sources={};boundaries={};payloads={}
        for source in await connection.fetch('SELECT * FROM catalog_release_source WHERE release_id=ANY($1::text[]::uuid[]) ORDER BY source_id',[str(v) for v in ids]):
            sources.setdefault(source['release_id'],[]).append(source)
        if any('business_month' not in row.keys() for row in rows):
            for row in await connection.fetch('SELECT * FROM catalog_release_business_month WHERE release_id=ANY($1::text[]::uuid[])',[str(v) for v in ids]):
                boundaries[row['release_id']]=dict(row)
        tables={}
        for row in rows:
            for table in self._PAYLOAD_TABLES.get((row['category_code'],row['schema_version']),()):
                tables.setdefault(table,[]).append(row['release_id'])
        for table,selected in tables.items():
            mapped={};payloads[table]=mapped
            fields="release_id,payload - 'sourceNotes' AS payload" if table=='residential_tariff' and not include_trace else '*'
            for value in await connection.fetch(f'SELECT {fields} FROM {table} WHERE release_id=ANY($1::text[]::uuid[]) ORDER BY {self._payload_order(table)}',[str(v) for v in selected]):
                mapped.setdefault(value['release_id'],[]).append(value)
        proxy_ids=[r['release_id'] for r in rows if (r['category_code'],r['schema_version'])==('PROXY_TARIFF','3.0.0')
            and not ('workbook_sha256' in r.keys() and r['workbook_sha256'] is None)]
        v22={row['release_id']:row for row in await connection.fetch('SELECT * FROM proxy_tariff_v22_detail WHERE release_id=ANY($1::text[]::uuid[])',[str(v) for v in proxy_ids])} if proxy_ids else {}
        result=[]
        for row in rows:
            value=dict(row)
            if 'business_month' not in value:
                value.update(business_month=None,business_end_month=None,stopped_from_month=None)
                value.update(boundaries.get(row['release_id'],{}))
            if row['release_id'] in v22:
                identity=row['release_id'];refs=sources.get(identity,[])
                refs=sorted(refs,key=lambda r:(r['source_type_code']!='APPROVED_V22_WORKBOOK_ROW',str(r['source_id'])))
                if not refs:raise CatalogRuntimeError('SOURCE_REQUIRED','V22 tariff release has no source reference.',status_code=500)
                source=refs[0]
                projected={**value,**dict(payloads['proxy_tariff_v3'][identity][0]),**dict(v22[identity]),
                    'source_id':source['source_id'],'source_type_code':source['source_type_code'],'source_ref_locator':source['locator'],
                    'source_version':source['source_version'],'source_sha256':source['sha256'],
                    'rates_json':[{'tierCode':r['tier_code'],'energyPrice':r['energy_price']} for r in payloads['proxy_tariff_rate_v3'].get(identity,[])],
                    'components_json':[{'componentCode':r['component_code'],'energyPrice':r['energy_price']} for r in payloads['proxy_tariff_component_v3'].get(identity,[])]}
                result.append(project_v22_catalog_record(projected));continue
            data=await self._hydrate_payload(connection,row['category_code'],str(row['release_id']),row['schema_version'],prefetched=payloads)
            result.append(await self._hydrate(connection,value,sources=sources.get(row['release_id'],[]),data=data,v22_checked=True))
        return result

    async def _hydrate_payload(self, connection: Any, category: str, release_id: str, schema_version: str, *, prefetched=None) -> dict[str, Any]:
        if category == 'PROXY_TARIFF_RULE':
            rows=await self._payload_rows(connection,'proxy_tariff_rule',release_id,prefetched)
            if not rows:raise CatalogRuntimeError('SCHEMA_INVALID','省级公式载荷缺失。')
            payload=rows[0]['payload']
            return json.loads(payload) if isinstance(payload,str) else payload
        if category == 'STORAGE_REVENUE_REFERENCE':
            rows=await self._payload_rows(connection,'storage_revenue_reference',release_id,prefetched)
            if not rows: raise CatalogRuntimeError('SCHEMA_INVALID','Storage revenue payload missing.')
            payload=rows[0]['payload']
            return json.loads(payload) if isinstance(payload,str) else payload
        if category == "ESG_MARKET_REFERENCE":
            rows=await self._payload_rows(connection,'esg_market_reference',release_id,prefetched)
            if not rows: raise CatalogRuntimeError('SCHEMA_INVALID','Market reference payload missing.')
            payload=rows[0]['payload']
            return json.loads(payload) if isinstance(payload,str) else payload
        if category == "PROVINCE_CARBON_REFERENCE":
            rows=await self._payload_rows(connection,'province_carbon_reference',release_id,prefetched)
            if not rows: raise CatalogRuntimeError('SCHEMA_INVALID','Carbon reference payload missing.')
            payload=rows[0]['payload']
            return json.loads(payload) if isinstance(payload,str) else payload
        if category == "MECHANISM_PRICE":
            rows = await self._payload_rows(connection, "mechanism_price", release_id, prefetched)
            if not rows:
                raise CatalogRuntimeError("SCHEMA_INVALID", "Mechanism payload missing.")
            payload = rows[0]["payload"]
            return json.loads(payload) if isinstance(payload, str) else payload
        if category == "REALTIME_TARIFF":
            rows = await self._payload_rows(connection, "realtime_price_month", release_id, prefetched)
            if not rows:
                raise CatalogRuntimeError("SCHEMA_INVALID", "Realtime payload missing.")
            payload = rows[0]["payload"]
            return json.loads(payload) if isinstance(payload, str) else payload
        if category == "RETAIL_TOU_TARIFF" and schema_version == "2.0.0":
            rows = await self._payload_rows(connection, "residential_tariff", release_id, prefetched)
            payload = rows[0]["payload"] if rows else None
            if payload is None:
                raise CatalogRuntimeError("SCHEMA_INVALID", "Residential payload missing.")
            return json.loads(payload) if isinstance(payload, str) else payload
        if category == "RETAIL_TOU_TARIFF":
            p = (await self._payload_rows(connection, "retail_tou_tariff", release_id, prefetched))[0]
            rates = await self._payload_rows(connection, "retail_tou_rate", release_id, prefetched)
            return {"countryCode": p["country_code"], "priceAreaObjectId": str(p["price_area_object_id"]),
                    "priceAreaReleaseId": str(p["price_area_release_id"]), "billingPeriod": p["billing_period"],
                    "usePurpose": p["use_purpose"], "voltageBand": p["voltage_band"],
                    "voltageBandLabel": p["voltage_band_label"],
                    "currency": p["currency"], "energyUnit": p["energy_unit"],
                    "taxIncluded": p["tax_included"],
                    "rates": [{"tierCode": r["tier_code"], "energyPrice": str(r["energy_price"])} for r in rates]}
        if category == "TOU_PLAN" and schema_version == "4.0.0":
            p=(await self._payload_rows(connection, "tou_plan_v4", release_id, prefetched))[0]; periods=await self._payload_rows(connection, "tou_period_v4", release_id, prefetched)
            return {"priceAreaObjectId":str(p["price_area_object_id"]),"priceAreaReleaseId":str(p["price_area_release_id"]),"displayName":p["display_name"],"userCategory":p["user_category"],"userType":p["user_type"],"billingMode":p["billing_mode"],"voltageLevel":p["voltage_level"],"periods":[{"month":x["month"],"dayTypeCode":x["day_type_code"],"startMinute":x["start_minute"],"endMinute":x["end_minute"],"tierCode":x["tier_code"],"order":x["period_order"]} for x in periods]}
        if category == "TOU_PLAN" and schema_version == "3.0.0":
            p=(await self._payload_rows(connection, "tou_plan_v3", release_id, prefetched))[0]; periods=await self._payload_rows(connection, "tou_period_v3", release_id, prefetched)
            return {"priceAreaObjectId":str(p["price_area_object_id"]),"priceAreaReleaseId":str(p["price_area_release_id"]),"displayName":p["display_name"],"applicableCities":list(p["applicable_cities"]),"applicableUserCategories":list(p["applicable_user_categories"]),"applicableUserTypes":list(p["applicable_user_types"]),"periods":[{"month":x["month"],"dayTypeCode":x["day_type_code"],"startMinute":x["start_minute"],"endMinute":x["end_minute"],"tierCode":x["tier_code"],"order":x["period_order"]} for x in periods]}
        if category == "TOU_PLAN" and schema_version == "2.0.0":
            p=(await self._payload_rows(connection, "tou_plan_v2", release_id, prefetched))[0]; periods=await self._payload_rows(connection, "tou_period_v2", release_id, prefetched)
            return {"regionReleaseId":str(p["region_release_id"]),"gridAreaReleaseId":None if p["grid_area_release_id"] is None else str(p["grid_area_release_id"]),"displayName":p["display_name"],"applicableCities":list(p["applicable_cities"]),"applicableUserCategories":list(p["applicable_user_categories"]),"applicableUserTypes":list(p["applicable_user_types"]),"periods":[{"month":x["month"],"dayTypeCode":x["day_type_code"],"startMinute":x["start_minute"],"endMinute":x["end_minute"],"tierCode":x["tier_code"],"order":x["period_order"]} for x in periods]}
        if category == "TOU_PLAN":
            p=(await self._payload_rows(connection, "tou_plan", release_id, prefetched))[0]; periods=await self._payload_rows(connection, "tou_period", release_id, prefetched)
            return {"regionReleaseId":str(p["region_release_id"]),"gridAreaReleaseId":None if p["grid_area_release_id"] is None else str(p["grid_area_release_id"]),"displayName":p["display_name"],"userCategoryCode":p["user_category_code"],"voltageLevelCode":p["voltage_level_code"],"periods":[{"month":x["month"],"dayTypeCode":x["day_type_code"],"startMinute":x["start_minute"],"endMinute":x["end_minute"],"tierCode":x["tier_code"],"order":x["period_order"]} for x in periods]}
        if category == "PROXY_TARIFF" and schema_version == "3.0.0":
            p=(await self._payload_rows(connection, "proxy_tariff_v3", release_id, prefetched))[0]; rates=await self._payload_rows(connection, "proxy_tariff_rate_v3", release_id, prefetched); components=await self._payload_rows(connection, "proxy_tariff_component_v3", release_id, prefetched)
            return {"priceAreaObjectId":str(p["price_area_object_id"]),"priceAreaReleaseId":str(p["price_area_release_id"]),"city":p["city"],"gridZone":p["grid_zone"],"userCategory":p["user_category"],"userType":p["user_type"],"voltageLevel":p["voltage_level"],"billingMode":p["billing_mode"],"capacityBand":p["capacity_band"],"billingPeriod":p["billing_period"],"touPlanReleaseId":None if p["tou_plan_release_id"] is None else str(p["tou_plan_release_id"]),"currency":p["currency"],"energyUnit":p["energy_unit"],"taxIncluded":p["tax_included"],"rates":[{"tierCode":x["tier_code"],"energyPrice":str(x["energy_price"])} for x in rates],"capacityPriceCnyPerKvaMonth":None if p["capacity_price_cny_per_kva_month"] is None else str(p["capacity_price_cny_per_kva_month"]),"demandPriceCnyPerKwMonth":None if p["demand_price_cny_per_kw_month"] is None else str(p["demand_price_cny_per_kw_month"]),"components":[{"componentCode":x["component_code"],"energyPrice":str(x["energy_price"])} for x in components],"pendingComponentCodes":list(p["pending_component_codes"]),"priceComponent":p["price_component"],"dataStatus":p["data_status"],"sourceLevel":p["source_level"],"sourceName":p["source_name"],"sourceUrl":p["source_url"],"publishDate":p["publish_date"],"collectDate":p["collect_date"]}
        if category == "PROXY_TARIFF" and schema_version == "2.0.0":
            p=(await self._payload_rows(connection, "proxy_tariff_v2", release_id, prefetched))[0]; rates=await self._payload_rows(connection, "proxy_tariff_rate_v2", release_id, prefetched); components=await self._payload_rows(connection, "proxy_tariff_component_v2", release_id, prefetched)
            return {"regionReleaseId":str(p["region_release_id"]),"gridAreaReleaseId":None if p["grid_area_release_id"] is None else str(p["grid_area_release_id"]),"city":p["city"],"gridZone":p["grid_zone"],"userCategory":p["user_category"],"userType":p["user_type"],"voltageLevel":p["voltage_level"],"billingMode":p["billing_mode"],"capacityBand":p["capacity_band"],"billingPeriod":p["billing_period"],"touPlanReleaseId":None if p["tou_plan_release_id"] is None else str(p["tou_plan_release_id"]),"currency":p["currency"],"energyUnit":p["energy_unit"],"taxIncluded":p["tax_included"],"rates":[{"tierCode":x["tier_code"],"energyPrice":float(x["energy_price"])} for x in rates],"capacityPriceCnyPerKvaMonth":None if p["capacity_price_cny_per_kva_month"] is None else float(p["capacity_price_cny_per_kva_month"]),"demandPriceCnyPerKwMonth":None if p["demand_price_cny_per_kw_month"] is None else float(p["demand_price_cny_per_kw_month"]),"components":[{"componentCode":x["component_code"],"energyPrice":float(x["energy_price"])} for x in components],"priceComponent":p["price_component"],"dataStatus":p["data_status"],"sourceLevel":p["source_level"],"sourceName":p["source_name"],"sourceUrl":p["source_url"],"publishDate":p["publish_date"],"collectDate":p["collect_date"]}
        if category == "PROXY_TARIFF":
            p=(await self._payload_rows(connection, "proxy_tariff", release_id, prefetched))[0]; rates=await self._payload_rows(connection, "proxy_tariff_rate", release_id, prefetched)
            return {"regionReleaseId":str(p["region_release_id"]),"gridAreaReleaseId":None if p["grid_area_release_id"] is None else str(p["grid_area_release_id"]),"userCategoryCode":p["user_category_code"],"voltageLevelCode":p["voltage_level_code"],"billingPeriod":p["billing_period"],"touPlanReleaseId":str(p["tou_plan_release_id"]),"currency":p["currency"],"energyUnit":p["energy_unit"],"taxIncluded":p["tax_included"],"rates":[{"tierCode":x["tier_code"],"energyPrice":float(x["energy_price"])} for x in rates]}
        return await self._hydrate_geo(connection, category, release_id, schema_version)

    @staticmethod
    def _geo_table(category: str, schema_version: str) -> str:
        if category == "REGION_PRICE_AREA_BINDING" and schema_version == "2.0.0":
            return 'region_price_area_binding_v2'
        return {"ADMIN_REGION":"admin_region","REGION_DEFAULT_PATH":"region_default_path","GRID_AREA":"grid_area","REGION_GRID_BINDING":"region_grid_binding","PRICE_AREA":"price_area","REGION_PRICE_AREA_BINDING":"region_price_area_binding","REGION_RESOURCE_BINDING":"region_resource_binding"}[category]

    async def _hydrate_geo(self, connection: Any, category: str, release_id: str, schema_version: str) -> dict[str, Any]:
        table = self._geo_table(category, schema_version)
        payload = await connection.fetchrow(f'SELECT * FROM {table} WHERE release_id=$1::text::uuid', release_id)
        return self._geo_data(category, payload, schema_version)

    @staticmethod
    def _geo_data(category: str, p: Any, schema_version: str) -> dict[str, Any]:
        if category == "REGION_PRICE_AREA_BINDING" and schema_version == "2.0.0":
            row = p
            return {"regionObjectId": None if row["region_object_id"] is None else str(row["region_object_id"]), "gridAreaObjectId": None if row["grid_area_object_id"] is None else str(row["grid_area_object_id"]), "priceAreaObjectId": str(row["price_area_object_id"]), "coverageType": row["coverage_type"], "isDefault": row["is_default"]}
        maps={"ADMIN_REGION":{"regionCode":"region_code","displayName":"display_name","level":"region_level","parentRegionReleaseId":"parent_region_release_id","active":"active"},"REGION_DEFAULT_PATH":{"pathType":"path_type","sourceRegionReleaseId":"source_region_release_id","targetRegionReleaseId":"target_region_release_id"},"GRID_AREA":{"gridAreaCode":"grid_area_code","displayName":"display_name"},"REGION_GRID_BINDING":{"regionReleaseId":"region_release_id","gridAreaReleaseId":"grid_area_release_id","isDefault":"is_default"},"PRICE_AREA":{"priceAreaCode":"price_area_code","displayName":"display_name"},"REGION_PRICE_AREA_BINDING":{"regionReleaseId":"region_release_id","gridAreaReleaseId":"grid_area_release_id","priceAreaReleaseId":"price_area_release_id","isDefault":"is_default"}}
        if category == "ADMIN_REGION" and schema_version == "2.0.0":
            maps["ADMIN_REGION"] = {**maps["ADMIN_REGION"], "timeZone": "time_zone"}
        if category=="REGION_RESOURCE_BINDING": return {"regionReleaseId":str(p["region_release_id"]),"resourceTypeCode":p["resource_type_code"],"target":{"targetType":p["target_type"],"locator":p["locator"],"resourceAreaObjectId":None if p["resource_area_object_id"] is None else str(p["resource_area_object_id"]),"resourceAreaReleaseId":None if p["resource_area_release_id"] is None else str(p["resource_area_release_id"])},"isDefault":p["is_default"]}
        return {key:(str(p[column]) if column.endswith("_id") and p[column] is not None else p[column]) for key,column in maps[category].items()}


class UnavailableCatalogRepository:
    async def archive_proxy_tariff_rule(self, *args, **kwargs):
        raise self._error()
    async def storage_maintenance_state(self, *args, **kwargs):
        raise self._error()

    async def set_stopped_month(self, *args, **kwargs):
        raise self._error()

    async def stopped_with(self, *args, **kwargs):
        raise self._error()

    async def apply_storage_maintenance(self, *args, **kwargs):
        raise self._error()
    async def proxy_tariff_rule_records(self, **kwargs):
        raise self._error()

    async def carbon_records(self, **kwargs):
        raise self._error()

    async def mechanism_records(self, **kwargs):
        raise self._error()

    async def current_publication_revision(self):
        raise self._error()

    async def published_spot_heads(self, **selection):
        raise self._error()

    async def rename_spot_node(self, display_name, state, actor_id):
        raise self._error()

    async def read_spot_node_state(self, **selection):
        raise self._error()

    async def apply_spot_maintenance(self, plan, state, actor_id):
        raise self._error()
    async def save_spot_drafts(self, records, *, expected_drafts=None):
        raise self._error()

    async def publish_spot_batch(self, plans, drafts, expected_revision):
        raise self._error()
    async def list_spot_months(self, **selection):
        raise self._error()
    async def list_residential_geo_scopes(self, country_code):
        return []

    async def read_geo_snapshot(self, *, country_code: str | None = None, selection_only: bool = False, region_object_ids=(), price_area_object_ids=(), include_price_availability=False, include_unpriced_months=False):
        raise self._error()

    async def get_region_country_facts(self, object_ids, release_ids):
        raise self._error()

    @staticmethod
    def _error() -> CatalogRuntimeError:
        return CatalogRuntimeError(
            "NO_EFFECTIVE_RELEASE",
            "Platform Catalog storage is not configured.",
            status_code=503,
            issues=(
                CatalogValidationIssue(
                    severity="BLOCK",
                    code="SERVICE_NOT_READY",
                    message="PostgreSQL is required for Platform Catalog writes and reads.",
                    fieldPath="/",
                ),
            ),
        )

    async def maintenance_group_for_draft(self, release_id: str) -> str | None:
        raise self._error()

    async def abandon_maintenance_draft_group(self, expected_group: dict[str, Any]) -> None:
        raise self._error()

    async def get_maintenance_draft_group(self, group_id: str) -> dict[str, Any] | None:
        raise self._error()

    async def save_maintenance_draft_group(self, group: dict[str, Any], members: list[dict[str, Any]], expected_group: dict[str, Any] | None, expected_sources: list[dict[str, Any]], expected_revision: int) -> dict[str, Any]:
        raise self._error()

    async def month_range_keys(self, catalog_type: str, country_code: str) -> dict[str, Any]:
        raise self._error()

    async def month_range_values(self, catalog_type: str, release_ids: list[str], expected_revision: int) -> list[dict[str, Any]]:
        raise self._error()

    async def publication_snapshot(self, catalog_type: str, release_id: str, *, policy_source_id: str | None = None) -> dict[str, Any]:
        raise self._error()

    async def apply_publication(self, catalog_type: str, plan: dict[str, Any], expected_draft: dict[str, Any], expected_revision: int) -> dict[str, Any]:
        raise self._error()

    async def apply_month_maintenance(self, catalog_type: str, plan: dict[str, Any], expected_records: list[dict[str, Any]], expected_revision: int, actor_id: str, *, expected_group: dict[str, Any] | None = None) -> dict[str, Any]:
        raise self._error()

    async def save(self, catalog_type: str, record: dict[str, Any], *, country_code: str | None = None) -> dict[str, Any]:
        raise self._error()

    async def replace(self, catalog_type: str, record: dict[str, Any], *, expected_record: dict[str, Any] | None = None) -> None:
        raise self._error()

    async def get(self, release_id: str, *, include_trace: bool = True) -> tuple[str, dict[str, Any]] | None:
        raise self._error()

    async def get_latest_published_geo_object(self, object_id: str) -> dict[str, Any] | None:
        raise self._error()

    async def list(self, catalog_type: str, *, include_trace: bool = True) -> list[dict[str, Any]]:
        raise self._error()

    async def list_scoped(self, catalog_type: str, *, price_area_object_id: str, schema_version: str | None = None, from_month: str | None = None, to_month_exclusive: str | None = None, scope_type: str = "GLOBAL", owner_oem_id: str | None = None, statuses: tuple[str, ...] | None = None, scheme_code: str | None = None, include_trace: bool = True, latest_valid_month: bool = False, tariff_dimensions: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        raise CatalogRuntimeError("NOT_AVAILABLE", "Catalog storage is unavailable.", status_code=503)

    async def list_geo_current_absences(self, effective_at: str) -> list[dict[str, Any]]:
        raise self._error()

    async def get_price_area_resolution_records(self, region_object_ids: list[str], grid_area_object_id: str | None) -> dict[str, list[dict[str, Any]]]:
        raise self._error()

    async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
        raise self._error()

    async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, Any]]:
        raise self._error()

    async def list_tou_exact_boundaries(self, price_area_object_id: str) -> list[dict[str, Any]]:
        raise self._error()

    async def get_tou_effective_snapshot(self, price_area_object_id: str) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
        raise self._error()

    async def preview_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        raise self._error()

    async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise self._error()

    async def preview_retail_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        raise self._error()

    async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise self._error()

    async def preview_geo_binding_current_delete(self, release_id: str) -> dict[str, Any]:
        raise self._error()

    async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise self._error()

    async def preview_geo_base_current_delete(self, release_id: str) -> dict[str, Any]:
        raise self._error()

    async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        raise self._error()

    async def list_published_price_area_records(self, catalog_type: str, price_area_object_id: str, simulation_month: str) -> list[dict[str, Any]]:
        raise self._error()

    async def list_published_price_area_year_records(self, price_area_object_id: str, year: int) -> list[dict[str, Any]]:
        raise self._error()

    async def get_review_publication(self, publication_id: str) -> dict[str, Any] | None:
        raise self._error()

    async def get_review_publication_for_candidate(self, candidate_id: str, candidate_revision: int, draft_revision: int | None) -> dict[str, Any] | None:
        raise self._error()

    async def get_latest_review_releases_for_candidates(self, candidate_ids: list[str]) -> dict[str, dict[str, str]]:
        raise self._error()

    async def get_review_publication_candidate_release(self, publication_id: str, candidate_id: str) -> dict[str, str] | None:
        raise self._error()

    async def publish_review_batch(self, publication: dict[str, Any], records: list[dict[str, Any]]) -> dict[str, Any]:
        raise self._error()

    async def publish_province_price_area_baseline(self, records: list[dict[str, Any]], province_release_ids: list[str]) -> None:
        raise self._error()

    async def list_ui_region_group_records(self) -> list[dict[str, Any]]:
        raise self._error()

    async def list_ui_price_area_options(self) -> list[dict[str, Any]]:
        raise self._error()
