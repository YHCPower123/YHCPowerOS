"""Current catalog business months. No timestamp, timezone or revision guessing.

Import adapters normalize legacy storage once. These functions consume only
explicit left-closed/right-open business boundaries and never extend a segment
because a successor was deleted. Monetary payloads pass through unchanged.
"""
from __future__ import annotations

from copy import deepcopy
import re
from uuid import NAMESPACE_URL, uuid5
from typing import Any

from .models import CatalogRuntimeError


MONTH = re.compile(r"[0-9]{4}-(0[1-9]|1[0-2])")


def require_month(value: Any) -> str:
    if not isinstance(value, str) or MONTH.fullmatch(value) is None or value[:4] == "0000":
        raise CatalogRuntimeError("SCHEMA_INVALID", "Business month must be YYYY-MM.")
    return value


def next_month(month: str) -> str:
    require_month(month)
    year, number = map(int, month.split("-"))
    if number == 12:
        if year == 9999:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Business month exceeds supported calendar.")
        year, number = year + 1, 0
    return f"{year:04d}-{number + 1:02d}"


def _by_business_key(records) -> dict[tuple[Any, ...], list[dict[str, Any]]]:
    """Whole-month imports compare hundreds of rows with every published price; look them up instead of scanning."""
    groups: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for record in records:
        groups.setdefault(business_key(record), []).append(record)
    return groups


def business_key(record: dict[str, Any]) -> tuple[Any, ...]:
    release, data = record["release"], record["data"]
    category = release["categoryCode"]
    key = (release["scopeType"], release.get("ownerOemId"), category)
    if category == "TOU_PLAN":
        return (*key, data["priceAreaObjectId"])
    if category == "PROXY_TARIFF":
        return (*key, *(data.get(field) for field in (
            "priceAreaObjectId", "billingPeriod", "userCategory", "userType", "billingMode", "voltageLevel", "taxIncluded")))
    if category == "RETAIL_TOU_TARIFF":
        return (*key, *(data.get(field) for field in (
            "countryCode", "priceAreaObjectId", "billingPeriod", "usePurpose", "voltageBand")))
    if category == "REALTIME_TARIFF":
        return (*key, data["countryCode"], data["nodeId"], data["billingPeriod"])
    if category == "REGION_PRICE_AREA_BINDING":
        return (*key, data["regionObjectId"], data["coverageType"])
    return (*key, release["objectId"])


def plan_geo_base_publication(draft: dict[str, Any], records: list[dict[str, Any]]) -> dict[str, Any]:
    """Correct one base identity/start without assigning it a price month."""
    release = draft['release']
    if release['status'] != 'DRAFT':
        raise CatalogRuntimeError('ILLEGAL_STATE_TRANSITION', 'Only drafts can be published.', status_code=409)
    replaced = [r for r in records if r['release']['status'] in ('PUBLISHED','INACTIVE')
                and r['release']['categoryCode'] == release['categoryCode']
                and business_key(r) == business_key(draft)
                and r['release']['validFrom'] == release['validFrom']]
    planned = deepcopy(draft)
    for old in replaced:
        if any(old['release'].get(key) != release.get(key) for key in ('validTo', 'businessMonth', 'businessEndMonth')):
            raise CatalogRuntimeError('GEO_IDENTITY_CONFLICT', 'A base correction must retain its existing business window.', status_code=409)
        planned['release']['stoppedFromMonth'] = old['release'].get('stoppedFromMonth')
        # Codes and hierarchy are identity facts, not display-name corrections.
        fields = ('regionCode','level','parentRegionReleaseId') if release['categoryCode']=='ADMIN_REGION' else ('priceAreaCode',)
        if any(old['data'].get(k) != draft['data'].get(k) for k in fields):
            raise CatalogRuntimeError('GEO_IDENTITY_CONFLICT', 'A correction must retain its geographic identity.', status_code=409)
    return {'record':planned, 'replaceReleaseIds':[r['release']['releaseId'] for r in replaced], 'boundaryUpdates':[]}


def _legacy_binding_shadows(records: list[dict[str, Any]]) -> set[str]:
    """Recognize the immutable output of replace_proxy_tariffs_v22._shadow_binding.

    These rows invalidated a replaced relationship, not a user stop action.
    Only omit them when the real predecessor already has the exact end boundary.
    Raw/exact/Admin records are never modified and unknown inactive rows stay errors.
    """
    workbook = '82e53ee04c2b9de735258bf883e2ae458af3ad2a3e6ff29126911433aa1ec8d5'
    groups: dict[str, list[dict[str, Any]]] = {}
    region_codes = {}
    for row in records:
        groups.setdefault(row['release']['objectId'], []).append(row)
        if (row['release']['categoryCode'] == 'ADMIN_REGION'
                and row['release']['status'] in ('PUBLISHED', 'INACTIVE')):
            region_codes[row['release']['objectId']] = row['data'].get('regionCode')
    proven = set()
    for row in records:
        r, data = row['release'], row['data']
        if (r['categoryCode'] != 'REGION_PRICE_AREA_BINDING' or r.get('schemaVersion') != '2.0.0'
                or r['status'] != 'INACTIVE' or r['version'] != 2 or r['scopeType'] != 'GLOBAL'
                or r.get('ownerOemId') is not None or not r.get('businessMonth')
                or r.get('businessEndMonth') is not None or r.get('stoppedFromMonth') is not None
                or data.get('coverageType') != 'COMBINATION' or data.get('isDefault') is not False
                or data.get('gridAreaObjectId') is not None):
            continue
        prior = [p for p in groups[r['objectId']] if p['release']['version'] == 1
                 and p['release']['status'] == 'PUBLISHED'
                 and p['release'].get('schemaVersion') == '2.0.0'
                 and p['release'].get('businessEndMonth') == r['businessMonth']
                 and isinstance(p['release'].get('businessMonth'), str)
                 and MONTH.fullmatch(p['release']['businessMonth']) is not None
                 and p['release']['businessMonth'][:4] != '0000'
                 and p['release']['businessMonth'] < r['businessMonth']
                 and p['release'].get('stoppedFromMonth') is None
                 and all(p['data'].get(k) == data.get(k) for k in
                         ('regionObjectId', 'priceAreaObjectId', 'gridAreaObjectId', 'coverageType'))]
        if len(prior) != 1:
            continue
        for source in r.get('sourceRefs', []):
            locator = source.get('locator', '')
            prefix = 'approved-v22:binding-shadow:'
            if (source.get('sourceTypeCode') != 'APPROVED_V22_WORKBOOK_ROW'
                    or source.get('version') != 'V22-20260927' or source.get('sha256') != workbook
                    or not locator.startswith(prefix)):
                continue
            identity = locator[len(prefix):]
            fields = identity.rsplit(':', 2)
            if (len(fields) == 3 and fields[0] and fields[1] == region_codes.get(data.get('regionObjectId'))
                    and fields[2] == r['businessMonth']
                    and str(uuid5(NAMESPACE_URL, f'yhcpower:V22-20260927:{workbook}:binding-shadow:{identity}')) == r['releaseId']):
                proven.add(r['releaseId'])
    return proven


def geo_month_selection_records(records: list[dict[str, Any]], month: str) -> list[dict[str, Any]]:
    """Adapt explicit business boundaries for the existing GEO relationship selector.

    Copies are read-only selection inputs; only release boundary fields change.
    Payload/source values are shared with this operation's snapshot, never edited
    or returned as mutable drafts. Base identities have no price-month requirement.
    """
    require_month(month)
    shadows = _legacy_binding_shadows(records)
    result=[{**r, 'release':dict(r['release'])} for r in records
            if r['release']['releaseId'] not in shadows]
    for record in result:
        release=record['release']
        if release['categoryCode']=='REGION_PRICE_AREA_BINDING' and release.get('schemaVersion')=='2.0.0' and release['status'] in ('PUBLISHED','INACTIVE'):
            start,end,stop=window(record)
            release['validFrom']=f'{start}-01T00:00:00Z'
            release['validTo']=f'{end}-01T00:00:00Z' if end else None
            release['status']='INACTIVE' if stop and month>=stop else 'PUBLISHED'
        elif release['categoryCode'] in ('ADMIN_REGION','PRICE_AREA','GRID_AREA','REGION_GRID_BINDING'):
            release['validFrom']=f"{require_month(release['businessMonth'])}-01T00:00:00Z" if release.get('businessMonth') else '0001-01-01T00:00:00Z'
            ends = [require_month(release[key]) for key in ('businessEndMonth', 'stoppedFromMonth') if release.get(key)]
            release['validTo']=f'{min(ends)}-01T00:00:00Z' if ends else None
    return result


def normalize_draft_month(record: dict[str, Any]) -> dict[str, Any]:
    """Normalize explicit draft facts; technical timestamps are not inputs."""
    normalized = deepcopy(record)
    release, data = normalized["release"], normalized["data"]
    start, end = release.get("businessMonth"), release.get("businessEndMonth")
    if release["categoryCode"] in ("PROXY_TARIFF", "RETAIL_TOU_TARIFF", "REALTIME_TARIFF") and data.get("billingPeriod"):
        month = require_month(data["billingPeriod"])
        if start is not None and require_month(start) != month:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Business month must match the billing period.")
        expected_end = next_month(month)
        if end is not None and require_month(end) != expected_end:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Monthly price end must follow its billing period.")
        release.update(businessMonth=month, businessEndMonth=expected_end)
        if release["categoryCode"] == "REALTIME_TARIFF":
            release.setdefault("stoppedFromMonth", None)
    elif start is not None:
        window(normalized)
    elif end is not None:
        raise CatalogRuntimeError("SCHEMA_INVALID", "An end month requires an explicit start month.")
    return normalized


def window(record: dict[str, Any]) -> tuple[str, str | None, str | None]:
    release = record["release"]
    if not release.get("businessMonth"):
        raise CatalogRuntimeError("FORMAL_MONTH_UNNORMALIZED",
                                  "Formal catalog business month has not been normalized.", status_code=409)
    start = require_month(release["businessMonth"])
    end, stopped = release.get("businessEndMonth"), release.get("stoppedFromMonth")
    if release["status"] == "INACTIVE" and stopped is None:
        raise CatalogRuntimeError("FORMAL_MONTH_UNNORMALIZED",
                                  "Inactive formal record has no normalized stop month.", status_code=409)
    if end is not None and require_month(end) <= start:
        raise CatalogRuntimeError("SCHEMA_INVALID", "Business end month must follow start month.")
    if stopped is not None and require_month(stopped) < start:
        raise CatalogRuntimeError("SCHEMA_INVALID", "Stop month cannot precede start month.")
    return start, end, stopped


def select_month(records: list[dict[str, Any]], month: str) -> dict[str, Any]:
    """Select from an already scope/key-filtered projection, never from candidates."""
    require_month(month)
    active, stopped = [], []
    for record in records:
        release, data = record["release"], record["data"]
        if release["status"] not in ("PUBLISHED", "INACTIVE"):
            continue
        start, end, stop = window(record)
        if month < start or end is not None and month >= end:
            continue
        if release.get("categoryCode") in ("PROXY_TARIFF", "RETAIL_TOU_TARIFF", "REALTIME_TARIFF") and data.get("billingPeriod") != month:
            continue
        if stop is not None and month >= stop:
            stopped.append(record)
        elif release["status"] == "PUBLISHED" or stop is not None:
            # An explicit future stop retains its genuine prior applicable months.
            active.append(record)
    if len(active) + len(stopped) > 1:
        raise CatalogRuntimeError("AMBIGUOUS_EFFECTIVE_RELEASE",
                                  "Multiple formal segments overlap this business key and month.", status_code=409)
    if not active:
        return {"status": "STOPPED" if stopped else "MISSING", "record": None}
    selected = active[0]
    if selected["release"].get("categoryCode") == "TOU_PLAN" and not any(
        period["month"] == int(month[5:]) for period in selected["data"].get("periods", [])
    ):
        return {"status": "MISSING", "record": selected}
    return {"status": "RESOLVED", "record": selected}


def plan_stop(record: dict[str, Any], effective_month: str) -> dict[str, Any]:
    """Stop the selected formal segment without changing its earlier months."""
    month = require_month(effective_month)
    if record["release"]["status"] not in ("PUBLISHED", "INACTIVE"):
        raise CatalogRuntimeError("CATALOG_STOP_TARGET_NOT_PUBLISHED", "Select a formal segment.", status_code=409)
    start, end, stopped = window(record)
    if month < start or end is not None and month >= end:
        raise CatalogRuntimeError("CATALOG_STOP_TARGET_NOT_CURRENT", "Stop month is outside the selected segment.", status_code=409)
    if stopped is not None and month >= stopped:
        raise CatalogRuntimeError("CATALOG_STOP_ALREADY_EXISTS", "The segment is already stopped from this month.", status_code=409)
    proposed = deepcopy(record)
    proposed["release"]["stoppedFromMonth"] = month
    return proposed


def locate_month_targets(metadata: dict[str, Any], catalog_type: str, *, country_code: str,
                         month: str, scope_type: str, owner_oem_id: str | None,
                         price_area_ids: list[str], dimensions: dict[str, Any]) -> dict[str, Any]:
    """Resolve the business range from one formal identity/key snapshot.

    TOU targets are shared source areas, not enterprise price combinations.
    A null filter selects genuinely blank values; absent filters mean all.
    Lightweight destination records stay outside the selected mutation set.
    """
    require_month(month)
    allowed = {"tou-plans": (), "proxy-tariffs": (
        "userCategory", "userType", "billingMode", "voltageLevel", "taxIncluded"),
        "retail-tou-tariffs": ("usePurpose", "voltageBand")}
    if catalog_type not in allowed or re.fullmatch(r"[A-Z]{2}", country_code) is None:
        raise CatalogRuntimeError("SCHEMA_INVALID", "Choose a monthly catalog and an explicit country.")
    for field, values in dimensions.items():
        if field not in allowed[catalog_type]:
            raise CatalogRuntimeError("CATALOG_DIMENSION_NOT_APPLICABLE", "The dimension does not belong to this catalog.")
        if not isinstance(values, (list, tuple)) or not values or any(
            value is not None and not isinstance(value, (str, bool)) for value in values
        ):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Each filter needs explicit values; omit unused filters.")
    countries, mappings = metadata["areaCountries"], metadata.get("touSources", {})
    requested = sorted(set(price_area_ids) or {area for area, country in countries.items() if country == country_code})
    if any(countries.get(area) != country_code for area in requested):
        raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "A selected area does not belong to this country.", status_code=409)
    sources = sorted({mappings.get(area, area) if catalog_type == "tou-plans" else area for area in requested})
    if any(countries.get(area) not in (None, country_code) for area in sources):
        raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "A shared source belongs to another country.", status_code=409)
    targets, keys, target_areas = [], set(), set()
    for record in metadata["records"]:
        release, data = record["release"], record["data"]
        if (release["scopeType"], release.get("ownerOemId")) != (scope_type, owner_oem_id):
            continue
        if data.get("priceAreaObjectId") not in sources or release["status"] not in ("PUBLISHED", "INACTIVE"):
            continue
        if any(data.get(field) not in values for field, values in dimensions.items()):
            continue
        start, end, _ = window(record)
        if month < start or end is not None and month >= end:
            continue
        if catalog_type != "tou-plans" and data.get("billingPeriod") != month:
            continue
        key = business_key(record)
        if key in keys:
            raise CatalogRuntimeError("AMBIGUOUS_EFFECTIVE_RELEASE", "Multiple formal values overlap a selected key.", status_code=409)
        keys.add(key)
        targets.append(release["releaseId"])
        target_areas.add(data["priceAreaObjectId"])
    impacted = set(target_areas)
    if catalog_type == "tou-plans":
        impacted.update(area for area, source in mappings.items() if source in target_areas)
        if any(countries.get(area) not in (None, country_code) for area in impacted):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "A shared source affects another country.", status_code=409)
    return {"targetReleaseIds": sorted(set(targets)), "requestedPriceAreaIds": requested,
            "sourcePriceAreaIds": sources, "impactedPriceAreaIds": sorted(impacted),
            "missingPriceAreaIds": [area for area in requested
                if (mappings.get(area, area) if catalog_type == "tou-plans" else area) not in target_areas]}


def _month_segment(record: dict[str, Any], start: str, end: str | None) -> dict[str, Any]:
    """A storage template, not a second formal value or a user-facing version."""
    template = deepcopy(record)
    release = template["release"]
    stop = release.get("stoppedFromMonth")
    if stop is not None:
        stop = max(stop, start)
        if end is not None and stop >= end:
            stop = None
    release.update(businessMonth=start, businessEndMonth=end, stoppedFromMonth=stop)
    # Current segments express availability by the explicit stop boundary.
    # A normalized legacy INACTIVE source must not require a delete/downgrade
    # ticket for every retained slice; this keeps STOPPED, not a restoration.
    release["status"] = "PUBLISHED"
    release["releaseId"] = None
    return template


def _price_items_patch(original: list[dict[str, Any]], patch: Any, key: str) -> list[dict[str, Any]]:
    if not isinstance(patch, list):
        raise CatalogRuntimeError("SCHEMA_INVALID", "Price edits must identify their tier or component.")
    values = {item[key]: deepcopy(item) for item in original}
    seen = set()
    for item in patch:
        if not isinstance(item, dict) or not item.get(key) or item[key] in seen:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Each submitted price item needs one distinct identity.")
        seen.add(item[key])
        if "energyPrice" not in item:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Submit an explicit price, null to clear, or zero.")
        if item["energyPrice"] is None:
            values.pop(item[key], None)
        else:
            values[item[key]] = {**values.get(item[key], {}), **deepcopy(item)}
    return list(values.values())


def apply_month_data_patch(record: dict[str, Any], month: str, patch: dict[str, Any]) -> dict[str, Any]:
    """The same sparse edit for formal planning and the existing mutable draft."""
    require_month(month)
    if not isinstance(patch, dict):
        raise CatalogRuntimeError("SCHEMA_INVALID", "Submit only the fields being edited.")
    updated = deepcopy(record["data"])
    for name, value in patch.items():
        if name == "periods" and record["release"]["categoryCode"] == "TOU_PLAN":
            if not isinstance(value, list) or any(
                not isinstance(period, dict) or period.get("month") != int(month[5:]) for period in value
            ):
                raise CatalogRuntimeError("CATALOG_MONTH_SCOPE_MISMATCH", "Edit periods only for the selected month.")
            if value == [period for period in updated.get(name, []) if period["month"] == int(month[5:])]:
                continue
            updated[name] = [deepcopy(period) for period in updated.get(name, [])
                             if period["month"] != int(month[5:])] + deepcopy(value)
        elif name in ("rates", "components") and record["release"]["categoryCode"] != "TOU_PLAN":
            updated[name] = _price_items_patch(updated.get(name, []), value,
                                              "tierCode" if name == "rates" else "componentCode")
        else:
            updated[name] = deepcopy(value)
    if updated != record["data"] and "sourceWorkbookSha256" in updated:
        updated.update(dataStatus="V22_ADMIN_CORRECTION", baseReleaseId=None,
                       draftRevision=record["data"].get("draftRevision", 1) + 1)
    return updated


def plan_month_stop(records: list[dict[str, Any]], month: str) -> dict[str, Any]:
    """Stop each selected policy from this month; already stopped is a no-op."""
    # Apply the same exact-target, month and uniqueness validation as edits.
    plan_month_maintenance(records, month, "UPDATE", {})
    result = {"month": month, "replaceReleaseIds": [], "segments": []}
    for identity, record in sorted({item["release"]["releaseId"]: item for item in records}.items()):
        start, end, stop = window(record)
        if month < start or end is not None and month >= end:
            continue
        if record["release"]["categoryCode"] != "TOU_PLAN" and record["data"].get("billingPeriod") != month:
            continue
        if stop is not None and stop <= month:
            continue
        changed = _month_segment(plan_stop(record, month), start, end)
        result["replaceReleaseIds"].append(identity)
        result["segments"].append({"sourceReleaseId": identity, "kind": "UPDATED", "recordTemplate": changed})
    return result


def plan_month_restore(records: list[dict[str, Any]], month: str) -> dict[str, Any]:
    """Make stopped single-month proxy tariffs available again, prices unchanged.

    Continuous policies are excluded: clearing their stop would also restore
    later months that the administrator did not select.
    """
    plan_month_maintenance(records, month, "UPDATE", {})
    result = {"month": month, "replaceReleaseIds": [], "segments": []}
    for identity, record in sorted({item["release"]["releaseId"]: item for item in records}.items()):
        if record["release"]["categoryCode"] != "PROXY_TARIFF":
            raise CatalogRuntimeError("SCHEMA_INVALID", "Only monthly proxy tariffs can be restored.")
        start, end, stop = window(record)
        if month < start or end is not None and month >= end or record["data"].get("billingPeriod") != month:
            continue
        if stop is None or stop > month:
            continue
        restored = _month_segment(record, start, end)
        restored["release"]["stoppedFromMonth"] = None
        result["replaceReleaseIds"].append(identity)
        result["segments"].append({"sourceReleaseId": identity, "kind": "UPDATED", "recordTemplate": restored})
    return result


def plan_month_maintenance(records: list[dict[str, Any]], month: str, operation: str,
                           data_patch: dict[str, Any] | None = None, *,
                           occupied_records: list[dict[str, Any]] | None = None,
                           member_patches: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    """Plan one selected month's data maintenance on already located snapshots.

    Workflow resolves country/area/dimensions and shared source identities.
    Repository assigns identities to these templates in one group transaction.
    Only required left/right slices are retained; history is not materialized
    month by month. This is distinct from a new policy or a stop-from action.
    """
    month = require_month(month)
    if operation not in ("UPDATE", "DELETE") or data_patch is not None and not isinstance(data_patch, dict):
        raise CatalogRuntimeError("SCHEMA_INVALID", "Invalid month maintenance action.")
    if operation == "DELETE" and data_patch:
        raise CatalogRuntimeError("SCHEMA_INVALID", "Deletion does not accept an edit patch.")
    if member_patches is not None and (operation != "UPDATE" or data_patch or
            any(not isinstance(patch, dict) for patch in member_patches.values())):
        raise CatalogRuntimeError("SCHEMA_INVALID", "Member edits belong to one located update group.")
    result = {"month": month, "replaceReleaseIds": [], "segments": []}
    unique = {}
    for record in records:
        release_id = record["release"]["releaseId"]
        if release_id in unique and unique[release_id] != record:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Shared target snapshots disagree.", status_code=409)
        unique[release_id] = record
    if member_patches is not None and set(member_patches) != set(unique):
        raise CatalogRuntimeError("VERSION_CONFLICT", "Member edits do not match captured sources.", status_code=409)
    targets, keys = [], set()
    for release_id, record in sorted(unique.items()):
        release, data = record["release"], record["data"]
        if release["status"] not in ("PUBLISHED", "INACTIVE"):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Month maintenance requires formal targets.", status_code=409)
        start, end, _ = window(record)
        if month < start or end is not None and month >= end:
            continue
        if release["categoryCode"] not in ("TOU_PLAN", "PROXY_TARIFF", "RETAIL_TOU_TARIFF"):
            raise CatalogRuntimeError("SCHEMA_INVALID", "This category is not monthly data.")
        if release["categoryCode"] != "TOU_PLAN" and data.get("billingPeriod") != month:
            continue
        key = business_key(record)
        if key in keys:
            raise CatalogRuntimeError("AMBIGUOUS_EFFECTIVE_RELEASE", "Multiple formal targets overlap this month.", status_code=409)
        keys.add(key)
        targets.append((release_id, record, start, end))
    for release_id, record, start, end in targets:
        updated_data = deepcopy(record["data"])
        if operation == "UPDATE":
            updated_data = apply_month_data_patch(record, month,
                member_patches[release_id] if member_patches is not None else data_patch or {})
            if updated_data == record["data"]:
                continue
        after_month = next_month(month)
        result["replaceReleaseIds"].append(release_id)
        if start < month:
            result["segments"].append({"sourceReleaseId": release_id, "kind": "PRESERVED",
                                       "recordTemplate": _month_segment(record, start, month)})
        if operation == "UPDATE":
            changed = _month_segment(record, month, after_month)
            changed["data"] = updated_data
            if record["release"]["categoryCode"] != "TOU_PLAN":
                destination = require_month(updated_data["billingPeriod"])
                changed["release"].update(businessMonth=destination, businessEndMonth=next_month(destination))
                if destination != month:
                    # Same-month correction keeps STOPPED; an explicit move to
                    # a new billing month does not copy the old month's stop.
                    changed["release"].update(stoppedFromMonth=None, status="PUBLISHED")
            result["segments"].append({"sourceReleaseId": release_id, "kind": "UPDATED", "recordTemplate": changed})
        if end is None or after_month < end:
            result["segments"].append({"sourceReleaseId": release_id, "kind": "PRESERVED",
                                       "recordTemplate": _month_segment(record, after_month, end)})
    # A dimension edit must not merge two different formal values or overwrite
    # an untouched destination. Workflow includes occupied destination snapshots.
    remaining_by_id = {item["release"]["releaseId"]: item for item in (occupied_records or [])}
    remaining_by_id.update(unique)
    replaced = set(result["replaceReleaseIds"])
    remaining = _by_business_key(item for identity, item in remaining_by_id.items() if identity not in replaced)
    for segment in result["segments"]:
        proposed = segment["recordTemplate"]
        start, end, _ = window(proposed)
        same_key = remaining.setdefault(business_key(proposed), [])
        for existing in same_key:
            existing_start, existing_end, _ = window(existing)
            if (end is None or existing_start < end) and (existing_end is None or start < existing_end):
                raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT",
                                          "The edited dimensions overlap another formal value.", status_code=409)
        same_key.append(proposed)
    return result


def plan_month_creation(records: list[dict[str, Any]], month: str, *,
                        occupied_records: list[dict[str, Any]]) -> dict[str, Any]:
    """Insert supplied monthly drafts only; never correct an occupied value."""
    month = require_month(month)
    result = {"month": month, "replaceReleaseIds": [], "segments": []}
    remaining = _by_business_key(occupied_records)
    for record in records:
        release, data = record["release"], record["data"]
        if release["status"] != "DRAFT" or release["categoryCode"] not in ("TOU_PLAN", "PROXY_TARIFF", "RETAIL_TOU_TARIFF"):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Explicit monthly creation requires module-owned drafts.")
        start, end, stop = window(record)
        if (start, end, stop) != (month, next_month(month), None):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Monthly creation must use the selected month only; continuous policy creation is a different action.")
        if release["categoryCode"] == "TOU_PLAN":
            if any(period["month"] != int(month[5:]) for period in data["periods"]):
                raise CatalogRuntimeError("SCHEMA_INVALID", "Monthly creation cannot supply periods for another month.")
        elif data["billingPeriod"] != month:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Billing period must match the selected month.")
        same_key = remaining.setdefault(business_key(record), [])
        for existing in same_key:
            existing_start, existing_end, _ = window(existing)
            if existing_start < end and (existing_end is None or start < existing_end):
                raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "Explicit creation overlaps an existing or supplied monthly value.", status_code=409)
        same_key.append(record)
        proposed = deepcopy(record)
        proposed["release"]["status"] = "PUBLISHED"
        result["segments"].append({"sourceReleaseId": None, "kind": "UPDATED", "recordTemplate": proposed})
    if not records:
        raise CatalogRuntimeError("SCHEMA_INVALID", "Explicit creation requires at least one supplied row.")
    return result


def plan_month_draft_publication(records: list[dict[str, Any]], month: str,
                                 members: list[dict[str, Any]], *,
                                 occupied_records: list[dict[str, Any]]) -> dict[str, Any]:
    """Publish captured mutable values, using the same selected-month planner.

    No group snapshots are price authority. Unchanged members are consumed
    without generating formal versions; sparse clear/zero semantics survive.
    """
    sources = {record["release"]["releaseId"]: record for record in records}
    drafts = {member["sourceReleaseId"]: member["record"] for member in members}
    if len(drafts) != len(members) or set(drafts) != set(sources):
        raise CatalogRuntimeError("VERSION_CONFLICT", "The captured group members changed.", status_code=409)
    controlled = {"sourceWorkbookSha256", "sourceSheetRow", "sourceLocator", "baseReleaseId", "draftRevision", "dataStatus"}
    patches = {}
    for identity, source in sources.items():
        draft = drafts[identity]
        if draft["release"]["status"] != "DRAFT" or any(
            draft["release"].get(field) != source["release"].get(field) for field in (
                "objectId", "categoryCode", "scopeType", "ownerOemId", "schemaVersion", "contractVersion", "sourceRefs")
        ) or any(draft["data"].get(field) != source["data"].get(field)
                 for field in ("sourceWorkbookSha256", "sourceSheetRow", "sourceLocator")):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Draft source identity changed.", status_code=409)
        patch = {}
        for field in (set(source["data"]) | set(draft["data"])) - controlled:
            before, after = source["data"].get(field), draft["data"].get(field)
            if before == after:
                continue
            if field == "periods" and source["release"]["categoryCode"] == "TOU_PLAN":
                number = int(require_month(month)[5:])
                if [p for p in before if p["month"] != number] != [p for p in after if p["month"] != number]:
                    raise CatalogRuntimeError("CATALOG_MONTH_SCOPE_MISMATCH", "Draft changed periods outside its selected month.")
                patch[field] = [deepcopy(p) for p in after if p["month"] == number]
            elif field in ("rates", "components") and source["release"]["categoryCode"] != "TOU_PLAN":
                key = "tierCode" if field == "rates" else "componentCode"
                old = {item[key]: item for item in before or []}
                new = {item[key]: item for item in after or []}
                patch[field] = [deepcopy(new[code]) if code in new else {key: code, "energyPrice": None}
                                for code in sorted(set(old) | set(new)) if old.get(code) != new.get(code)]
            else:
                patch[field] = deepcopy(after)
        patches[identity] = patch
    plan = plan_month_maintenance(records, month, "UPDATE", occupied_records=occupied_records, member_patches=patches)
    for segment in plan["segments"]:
        if segment["kind"] == "UPDATED":
            draft = drafts[segment["sourceReleaseId"]]
            segment["recordTemplate"]["data"] = deepcopy(draft["data"])
            segment["recordTemplate"]["release"].update({field: deepcopy(draft["release"].get(field))
                for field in ("releaseId", "version", "createdAt", "createdBy")})
    return plan


def plan_publication(record: dict[str, Any], current_records: list[dict[str, Any]], *, correction_release_id: str | None = None,
                     policy_operation: str | None = None, expected_source: dict[str, Any] | None = None) -> dict[str, Any]:
    """Domain decision; Repository applies this plan atomically with its read guard."""
    proposed = deepcopy(record)
    start, requested_end, _ = window(proposed)
    key = business_key(proposed)
    siblings = [item for item in current_records
                if item["release"]["status"] in ("PUBLISHED", "INACTIVE") and business_key(item) == key]
    if policy_operation is not None:
        if proposed['release'].get('categoryCode')!='TOU_PLAN' or proposed['release'].get('schemaVersion')!='3.0.0' or policy_operation not in ('NEW','CORRECTION'):
            raise CatalogRuntimeError('SCHEMA_INVALID','Policy intent requires the regional TOU policy contract.')
        if expected_source is not None and (type(expected_source) is not dict or type(expected_source.get('release')) is not dict):
            raise CatalogRuntimeError('SCHEMA_INVALID','Invalid expected policy identity.')
        source=next((row for row in siblings if expected_source is not None and row['release']['releaseId']==expected_source.get('release',{}).get('releaseId')),None)
        def source_identity(row):
            return {**row,'release':{**row['release'],'stoppedFromMonth':row['release'].get('stoppedFromMonth')}}
        if expected_source is not None and (source is None or source['release']['status']!='PUBLISHED' or source_identity(source)!=source_identity(expected_source)):
            raise CatalogRuntimeError('VERSION_CONFLICT','The reviewed source policy changed; reload before publishing.',status_code=409)
        if policy_operation=='NEW':
            if requested_end is not None or window(proposed)[2] is not None or (siblings and source is None):
                raise CatalogRuntimeError('SCHEMA_INVALID','A new policy is ongoing and requires its explicit predecessor.')
            if source is not None and (window(source)[1] is not None or window(source)[2] is not None or start<=window(source)[0]):
                raise CatalogRuntimeError('VERSION_CONFLICT','Select the ongoing predecessor and a later effective month.',status_code=409)
            if any(window(row)[0]>=start for row in siblings):
                raise CatalogRuntimeError('CURRENT_FORMAL_VALUE_CONFLICT','A same or later published policy exists; no history was replaced.',status_code=409)
        elif (source is None or window(source)[:2]!=window(proposed)[:2]
              or window(proposed)[2] not in (None,window(source)[2])
              or source['release']['objectId']!=proposed['release']['objectId']):
            raise CatalogRuntimeError('VERSION_CONFLICT','Historical policy dates are readonly.',status_code=409)
    same = [item for item in siblings if window(item)[0] == start]
    moved_base = None
    if correction_release_id is not None:
        base = next((item for item in current_records
                     if item["release"]["releaseId"] == correction_release_id
                     and item["release"]["status"] in ("PUBLISHED", "INACTIVE")), None)
        identity_fields = ("categoryCode", "objectId", "scopeType", "ownerOemId")
        if base is None or any(base["release"].get(field) != proposed["release"].get(field) for field in identity_fields):
            raise CatalogRuntimeError("VERSION_CONFLICT", "The selected original changed; reload the edit.", status_code=409)
        if business_key(base) != key or window(base)[0] != start:
            # An explicit edit may move its key, but must not overwrite an
            # unrelated value that already occupies the destination.
            if same:
                raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "The edited destination already has a formal value.", status_code=409)
            moved_base = correction_release_id
    if len(same) > 1:
        raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT",
                                  "Resolve existing conflicting values before correcting this segment.", status_code=409)
    boundaries = []
    if same or moved_base and window(base)[0] == start:
        # This is a correction, not a new applicability range.
        original = same[0] if same else base
        proposed["release"]["businessEndMonth"] = window(original)[1]
        proposed["release"]["stoppedFromMonth"] = window(original)[2]
    else:
        future = [window(item)[0] for item in siblings if window(item)[0] > start]
        ends = [end for end in (requested_end, min(future) if future else None) if end is not None]
        proposed["release"]["businessEndMonth"] = min(ends) if ends else None
        for sibling in siblings:
            prior_start, prior_end, _ = window(sibling)
            if prior_start < start and (prior_end is None or start < prior_end):
                boundaries.append({"releaseId": sibling["release"]["releaseId"], "businessEndMonth": start})
    return {"record": proposed, "replaceReleaseIds": ([moved_base] if moved_base else [item["release"]["releaseId"] for item in same]),
            "boundaryUpdates": boundaries}
