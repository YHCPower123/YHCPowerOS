from __future__ import annotations

import re
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any, Literal, Self
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from yhcpower_platform.catalog_core import (
    CatalogErrorCode,
    CatalogErrorResponse,
    CatalogReleaseEnvelope,
    ReleaseStatus,
    ScopeType,
)


CATEGORY_CODE_PATTERN = r"^[A-Z][A-Z0-9_]{1,63}$"
RFC3339_UTC_PATTERN = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$"
)


def resolve_actual_price_area(
    *,
    province_object_id: str,
    city_object_id: str | None,
    county_object_id: str | None,
    grid_area_object_id: str | None,
    effective_at: str,
    admin_regions: list[dict[str, Any]],
    price_areas: list[dict[str, Any]],
    bindings: list[dict[str, Any]],
    absences: list[dict[str, Any]] | None = None,
    grid_areas: list[dict[str, Any]] | None = None,
    region_grid_bindings: list[dict[str, Any]] | None = None,
    requested_price_area_object_id: str | None = None,
    scope_type: str = "GLOBAL",
    owner_oem_id: str | None = None,
    business_month: str | None = None,
    available_price_area_object_ids: set[str] | None = None,
) -> dict[str, Any]:
    """Resolve one published price-area identity before reading any TOU or price value.

    V1 release-anchored GEO relations are intentionally excluded from this new
    selection. They remain available only through the V1 location resolver.
    """

    instant = datetime.fromisoformat(effective_at.replace("Z", "+00:00"))

    def active_business_window(record: dict[str, Any]) -> bool:
        if business_month is None:
            return True
        release = record['release']
        start = release.get('businessMonth')
        return (start is None or start <= business_month) and all(
            release.get(key) is None or business_month < release[key]
            for key in ('businessEndMonth', 'stoppedFromMonth'))

    def active_gap_reason(record: dict[str, Any], category: str) -> str | None:
        release, data = record["release"], record["data"]
        if business_month is not None and release.get('stoppedFromMonth') is not None and business_month >= release['stoppedFromMonth']:
            return 'STOPPED'
        for gap in absences or []:
            if (gap.get("categoryCode"), gap.get("scopeType"), gap.get("ownerOemId")) != (
                category, scope_type, owner_oem_id
            ):
                continue
            if category == "REGION_PRICE_AREA_BINDING" and (
                gap.get("regionObjectId"), gap.get("coverageType")
            ) != (data.get("regionObjectId"), data.get("coverageType")):
                continue
            if category == "PRICE_AREA" and gap.get("priceAreaCode") != data.get("priceAreaCode"):
                continue
            if category == "ADMIN_REGION" and gap.get("regionCode") != data.get("regionCode"):
                continue
            start = datetime.fromisoformat(gap["validFrom"].replace("Z", "+00:00"))
            end_value = gap.get("validTo")
            end = None if end_value is None else datetime.fromisoformat(end_value.replace("Z", "+00:00"))
            record_start = datetime.fromisoformat(release["validFrom"].replace("Z", "+00:00"))
            deleted_at_value = gap.get("deletedAt")
            published_at_value = release.get("publishedAt")
            published_after_boundary = (deleted_at_value is not None and published_at_value is not None
                and datetime.fromisoformat(published_at_value.replace("Z", "+00:00"))
                    > datetime.fromisoformat(deleted_at_value.replace("Z", "+00:00")))
            reason = gap.get("reason", "DELETED")
            explicitly_republished = published_after_boundary and (reason != "STOPPED" or record_start >= start)
            if business_month is not None:
                explicitly_republished = (release.get('businessMonth') is not None
                    and release['businessMonth']>=gap['validFrom'][:7]
                    and gap.get('deletedReleaseId') is not None
                    and release['releaseId']!=gap['deletedReleaseId'])
            if (start <= instant and (end is None or instant < end)
                    and record_start <= start and not explicitly_republished):
                return reason
        return None

    def erased_by_gap(record: dict[str, Any], category: str) -> bool:
        return active_gap_reason(record, category) is not None

    def effective(record: dict[str, Any]) -> bool:
        release = record["release"]
        if release.get("status") not in ("PUBLISHED", "INACTIVE"):
            return False
        if release.get("scopeType") != scope_type or release.get("ownerOemId") != owner_oem_id:
            return False
        start = datetime.fromisoformat(release["validFrom"].replace("Z", "+00:00"))
        end_value = release.get("validTo")
        end = None if end_value is None else datetime.fromisoformat(end_value.replace("Z", "+00:00"))
        return start <= instant and (end is None or instant < end)

    def newest(records: list[dict[str, Any]]) -> dict[str, Any] | None:
        if not records:
            return None
        return max(
            records,
            key=lambda item: (
                int(item["release"]["version"]),
                str(item["release"].get("publishedAt") or ""),
                item["release"]["releaseId"],
            ),
        )

    def unique_latest(records: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, bool]:
        if not records:
            return None, False
        highest_version = max(int(item["release"]["version"]) for item in records)
        latest = [item for item in records if int(item["release"]["version"]) == highest_version]
        if len(latest) != 1:
            return None, True
        selected = latest[0]
        if selected["release"]["status"] == "PUBLISHED" and any(
            item is not selected
            and item["release"]["status"] == "PUBLISHED"
            and item["release"]["validFrom"] == selected["release"]["validFrom"]
            for item in records
        ):
            return None, True
        return selected, False

    def unresolved(status: str) -> dict[str, str | None]:
        return {"status": status, "provinceReleaseId": None, "cityReleaseId": None, "countyReleaseId": None, "priceAreaObjectId": None, "priceAreaReleaseId": None, "origin": None, "bindingReleaseId": None}

    if (requested_price_area_object_id is not None
            and not any(item["release"].get("objectId") == requested_price_area_object_id
                        for item in price_areas)):
        return unresolved("MISSING")

    regions_by_release = {item["release"]["releaseId"]: item for item in admin_regions}

    def region_candidates(object_id: str | None, level: str) -> list[dict[str, Any]]:
        return [
            item for item in admin_regions
            # ADMIN_REGION validFrom records technical catalog ingestion, not
            # the business-effective start of an otherwise stable identity.
            if item["release"].get("status") in ("PUBLISHED", "INACTIVE")
            and item["release"].get("scopeType") == scope_type
            and item["release"].get("ownerOemId") == owner_oem_id
            and item["release"]["objectId"] == object_id
            and item["data"]["level"] == level
            and active_business_window(item)
            and not erased_by_gap(item, "ADMIN_REGION")
        ]

    province_candidates = region_candidates(province_object_id, "PROVINCE")
    city_candidates = region_candidates(city_object_id, "CITY") if city_object_id else []
    county_candidates = region_candidates(county_object_id, "COUNTY") if county_object_id else []
    province, province_ambiguous = unique_latest(province_candidates)
    city, city_ambiguous = unique_latest(city_candidates)
    county, county_ambiguous = unique_latest(county_candidates)
    if province_ambiguous or city_ambiguous or county_ambiguous:
        return unresolved("AMBIGUOUS_MATCH")
    if province is None or (city_object_id and city is None) or (county_object_id and county is None) or any(
        item is not None and (item["release"]["status"] != "PUBLISHED" or item["data"].get("active") is not True)
        for item in (province, city, county)
    ):
        stopped_regions = [item for item in admin_regions
                           if item["release"].get("objectId") in
                           {province_object_id, city_object_id, county_object_id}
                           and active_gap_reason(item, "ADMIN_REGION") == "STOPPED"]
        if stopped_regions:
            return unresolved("STOPPED")
        return unresolved("NO_EFFECTIVE_RELEASE")

    def parent_object_id(item: dict[str, Any]) -> str | None:
        parent = regions_by_release.get(item["data"].get("parentRegionReleaseId"))
        return None if parent is None else parent["release"]["objectId"]

    if (city is not None and parent_object_id(city) != province_object_id) or (
        county is not None and (city is None or parent_object_id(county) != city_object_id)
    ):
        return unresolved("INCOMPATIBLE_ADMIN_PATH")

    raw_bindings = [
        item for item in bindings
        if item["release"].get("status") in ("PUBLISHED", "INACTIVE")
        and item["release"].get("scopeType") == scope_type
        and item["release"].get("ownerOemId") == owner_oem_id
        and datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00")) <= instant
        and item["release"].get("schemaVersion") == "2.0.0"
        and item["release"].get("categoryCode") == "REGION_PRICE_AREA_BINDING"
        and not erased_by_gap(item, "REGION_PRICE_AREA_BINDING")
    ]
    binding_objects = {item["release"]["objectId"] for item in raw_bindings}
    selected_bindings: list[dict[str, Any]] = []
    for object_id in binding_objects:
        revisions = [item for item in raw_bindings if item["release"]["objectId"] == object_id]
        latest_start = max(datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00")) for item in revisions)
        current, ambiguous = unique_latest([item for item in revisions
                                            if datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00")) == latest_start])
        if ambiguous:
            return unresolved("AMBIGUOUS_MATCH")
        if current is not None:
            selected_bindings.append(current)
    # A later policy can supersede the same administrative coverage while the
    # earlier binding remains available for its historical effective months.
    latest_start_by_coverage: dict[tuple[str, str], datetime] = {}
    for item in raw_bindings:
        key = (item["data"]["regionObjectId"], item["data"]["coverageType"])
        start = datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00"))
        latest_start_by_coverage[key] = max(start, latest_start_by_coverage.get(key, start))
    current_bindings = [item for item in selected_bindings
                        if item["release"]["status"] == "PUBLISHED"
                        and (item["release"].get("validTo") is None
                             or instant < datetime.fromisoformat(item["release"]["validTo"].replace("Z", "+00:00")))
                        and datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00"))
                        == latest_start_by_coverage[(item["data"]["regionObjectId"], item["data"]["coverageType"])]]

    if available_price_area_object_ids is not None:
        # Availability is from the same formal snapshot and explicit price month.
        # A zero rate is available; only this selected administrative ancestry is used.
        usable_areas = {area['release']['objectId'] for area in price_areas
                        if area['release']['status'] == 'PUBLISHED' and effective(area)
                        and active_business_window(area) and not erased_by_gap(area, 'PRICE_AREA')}
        current_bindings = [item for item in current_bindings
                            if item['data']['priceAreaObjectId'] in available_price_area_object_ids & usable_areas]

    # A province or city is not precise enough when a currently effective
    # descendant combination can select a different actual price area. This
    # applies to every province, not just historical Beijing tariffs.
    region_versions: dict[str, list[dict[str, Any]]] = {}
    for item in admin_regions:
        release = item["release"]
        if (release.get("scopeType") == scope_type and release.get("ownerOemId") == owner_oem_id
                and release.get("status") in ("PUBLISHED", "INACTIVE")
                and active_business_window(item)
                and not erased_by_gap(item, "ADMIN_REGION")):
            region_versions.setdefault(release["objectId"], []).append(item)
    region_by_object = {object_id: newest(items) for object_id, items in region_versions.items()}

    def descendant_of(region_object_id: str | None, ancestor_object_id: str) -> bool:
        visited: set[str] = set()
        while region_object_id is not None and region_object_id not in visited:
            if region_object_id == ancestor_object_id:
                return True
            visited.add(region_object_id)
            current_region = region_by_object.get(region_object_id)
            region_object_id = None if current_region is None or current_region["release"].get("status") != "PUBLISHED" or current_region["data"].get("active") is not True else parent_object_id(current_region)
        return False

    selected_region_id = county_object_id or city_object_id or province_object_id
    descendant_bindings = [
        item for item in current_bindings
        if item["data"].get("coverageType") == "COMBINATION"
        and item["data"].get("regionObjectId") != selected_region_id
        and descendant_of(item["data"].get("regionObjectId"), selected_region_id)
    ]

    def at_region(object_id: str | None, coverage: str) -> list[dict[str, Any]]:
        return [
            item for item in current_bindings
            if item["data"].get("regionObjectId") == object_id
            and item["data"].get("coverageType") == coverage
        ]

    def active_binding_gap(object_id: str, coverage: str) -> str | None:
        for gap in absences or []:
            if (gap.get("categoryCode"), gap.get("scopeType"), gap.get("ownerOemId"),
                gap.get("regionObjectId"), gap.get("coverageType")) != (
                "REGION_PRICE_AREA_BINDING", scope_type, owner_oem_id, object_id, coverage
            ):
                continue
            start = datetime.fromisoformat(gap["validFrom"].replace("Z", "+00:00"))
            end_value = gap.get("validTo")
            end = None if end_value is None else datetime.fromisoformat(end_value.replace("Z", "+00:00"))
            if start <= instant and (end is None or instant < end):
                return gap.get("reason", "DELETED")
        return None

    combination: list[dict[str, Any]] = []
    for object_id in (county_object_id, city_object_id, province_object_id):
        if object_id is None:
            continue
        combination = at_region(object_id, "COMBINATION")
        if combination:
            break
        if available_price_area_object_ids is None and (gap_reason := active_binding_gap(object_id, "COMBINATION")):
            return unresolved("STOPPED" if gap_reason == "STOPPED" else "NO_EFFECTIVE_RELEASE")
    if (not combination and not at_region(province_object_id, "PROVINCE_DEFAULT")
            and (gap_reason := active_binding_gap(province_object_id, "PROVINCE_DEFAULT"))):
        return unresolved("STOPPED" if gap_reason == "STOPPED" else "NO_EFFECTIVE_RELEASE")
    candidates = combination or at_region(province_object_id, "PROVINCE_DEFAULT")
    origin = "COMBINATION" if combination else "PROVINCE_DEFAULT"
    if len(candidates) > 1:
        return unresolved("AMBIGUOUS_MATCH")
    descendant_only_selection = False
    if requested_price_area_object_id is not None:
        direct_matches = [item for item in candidates
                          if item["data"].get("priceAreaObjectId") == requested_price_area_object_id]
        descendant_matches = [item for item in descendant_bindings
                              if item["data"].get("priceAreaObjectId") == requested_price_area_object_id]
        candidates = direct_matches or descendant_matches
        if candidates and not direct_matches:
            origin = "COMBINATION"
            descendant_only_selection = True
    elif any(item["data"].get("priceAreaObjectId") not in {
        candidate["data"].get("priceAreaObjectId") for candidate in candidates
    } for item in descendant_bindings):
        return unresolved("AMBIGUOUS_MATCH")
    area_ids = {item["data"].get("priceAreaObjectId") for item in candidates}
    if not candidates:
        status = "EXPLICIT_PRICE_AREA_INCOMPATIBLE" if requested_price_area_object_id else "NO_EFFECTIVE_RELEASE"
        return unresolved(status)
    if len(area_ids) != 1 or (len(candidates) != 1 and not descendant_only_selection):
        return unresolved("AMBIGUOUS_MATCH")
    area_id = next(iter(area_ids))
    area_revisions = [
        item for item in price_areas
        if item["release"].get("status") in ("PUBLISHED", "INACTIVE")
        and item["release"].get("scopeType") == scope_type
        and item["release"].get("ownerOemId") == owner_oem_id
        and datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00")) <= instant
        and item["release"].get("categoryCode") == "PRICE_AREA"
        and active_business_window(item)
        and item["release"].get("objectId") == area_id
        and not erased_by_gap(item, "PRICE_AREA")
    ]
    latest_area_start = max((datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00"))
                             for item in area_revisions), default=None)
    area_candidates = [item for item in area_revisions
                       if datetime.fromisoformat(item["release"]["validFrom"].replace("Z", "+00:00")) == latest_area_start]
    area, area_ambiguous = unique_latest(area_candidates)
    if area_ambiguous:
        return unresolved("AMBIGUOUS_MATCH")
    if area is None or area["release"]["status"] != "PUBLISHED" or not effective(area):
        if any(item["release"].get("objectId") == area_id
               and active_gap_reason(item, "PRICE_AREA") == "STOPPED"
               for item in price_areas):
            return unresolved("STOPPED")
        return unresolved("NO_EFFECTIVE_RELEASE")
    binding = newest(candidates)
    assert binding is not None
    inheritance = {}
    source_region = binding['data'].get('regionObjectId')
    if (available_price_area_object_ids is not None and not descendant_only_selection
            and source_region != selected_region_id and source_region in {province_object_id,city_object_id}):
        inheritance = {'inheritance': {'reason':'SYSTEM_PARENT_PRICE_INHERITANCE',
            'selectedRegionObjectId':selected_region_id,'sourceRegionObjectId':source_region,
            'sourcePriceAreaObjectId':area_id,'bindingReleaseId':binding['release']['releaseId']}}
    return {**inheritance,
        "status": "RESOLVED",
        "provinceReleaseId": province["release"]["releaseId"],
        "cityReleaseId": None if city is None else city["release"]["releaseId"],
        "countyReleaseId": None if county is None else county["release"]["releaseId"],
        "priceAreaObjectId": area_id,
        "priceAreaReleaseId": area["release"]["releaseId"],
        "origin": origin,
        # A direct binding is exact evidence. An explicit area chosen only via
        # compatible descendant memberships does not identify which city/county
        # the user meant, so no arbitrary child binding is reported as fact.
        "bindingReleaseId": None if descendant_only_selection else binding["release"]["releaseId"],
    }


def _validate_utc_timestamp(value: object, field: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"SCHEMA_INVALID:{field}")
    match = RFC3339_UTC_PATTERN.fullmatch(value)
    if match is None:
        raise ValueError(f"SCHEMA_INVALID:{field}")
    try:
        parsed = datetime.fromisoformat(value.removesuffix("Z") + "+00:00")
    except ValueError as error:
        raise ValueError(f"SCHEMA_INVALID:{field}") from error
    expected = tuple(int(part) for part in match.groups()[:6])
    actual = (
        parsed.year,
        parsed.month,
        parsed.day,
        parsed.hour,
        parsed.minute,
        parsed.second,
    )
    if actual != expected:
        raise ValueError(f"SCHEMA_INVALID:{field}")
    return value


class GeoGridModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=False,
        serialize_by_alias=True,
        extra="forbid",
        frozen=True,
    )


class AdminRegionLevel(StrEnum):
    COUNTRY = "COUNTRY"
    PROVINCE = "PROVINCE"
    CITY = "CITY"
    COUNTY = "COUNTY"


class DefaultPathType(StrEnum):
    PROVINCE_TO_DEFAULT_CITY = "PROVINCE_TO_DEFAULT_CITY"
    CITY_TO_DEFAULT_COUNTY = "CITY_TO_DEFAULT_COUNTY"


class ResolutionOrigin(StrEnum):
    USER = "USER"
    SYSTEM_DEFAULT = "SYSTEM_DEFAULT"
    SYSTEM_UNIQUE_MATCH = "SYSTEM_UNIQUE_MATCH"


class AdminRegionData(GeoGridModel):
    region_code: str = Field(pattern=CATEGORY_CODE_PATTERN)
    display_name: str
    level: AdminRegionLevel
    parent_region_release_id: UUID | None
    active: bool

    @model_validator(mode="after")
    def validate_parent_shape(self) -> Self:
        if (self.level is AdminRegionLevel.COUNTRY) != (
            self.parent_region_release_id is None
        ):
            raise ValueError("SCHEMA_INVALID:parentRegionReleaseId")
        return self


class CountryAdminRegionDataV2(AdminRegionData):
    level: Literal[AdminRegionLevel.COUNTRY]
    parent_region_release_id: None
    time_zone: str | None = None

    @field_validator("time_zone")
    @classmethod
    def validate_time_zone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as error:
            raise ValueError("SCHEMA_INVALID:timeZone") from error
        return value


class RegionDefaultPathData(GeoGridModel):
    path_type: DefaultPathType
    source_region_release_id: UUID
    target_region_release_id: UUID

    @model_validator(mode="after")
    def validate_distinct_target(self) -> Self:
        if self.source_region_release_id == self.target_region_release_id:
            raise ValueError("SCHEMA_INVALID:targetRegionReleaseId")
        return self


class GridAreaData(GeoGridModel):
    grid_area_code: str = Field(pattern=CATEGORY_CODE_PATTERN)
    display_name: str = Field(min_length=1, pattern=r"\S")


class RegionGridBindingData(GeoGridModel):
    region_release_id: UUID
    grid_area_release_id: UUID
    is_default: bool


class PriceAreaData(GeoGridModel):
    price_area_code: str = Field(pattern=CATEGORY_CODE_PATTERN)
    display_name: str = Field(min_length=1, pattern=r"\S")


class RegionPriceAreaBindingData(GeoGridModel):
    region_release_id: UUID | None
    grid_area_release_id: UUID | None
    price_area_release_id: UUID
    is_default: bool

    @model_validator(mode="after")
    def validate_exactly_one_source(self) -> Self:
        if (self.region_release_id is None) == (self.grid_area_release_id is None):
            raise ValueError("SCHEMA_INVALID:regionOrGridReleaseId")
        return self


class RegionPriceAreaBindingV2Data(GeoGridModel):
    region_object_id: UUID
    grid_area_object_id: None = None
    price_area_object_id: UUID
    coverage_type: Literal["PROVINCE_DEFAULT", "COMBINATION"]
    is_default: bool

    @model_validator(mode="after")
    def validate_source_and_default(self) -> Self:
        if self.coverage_type == "PROVINCE_DEFAULT" and (
            not self.is_default
        ):
            raise ValueError("SCHEMA_INVALID:provinceDefaultSource")
        if self.coverage_type == "COMBINATION" and self.is_default:
            raise ValueError("SCHEMA_INVALID:combinationCannotBeDefault")
        return self


class RepresentativeLocationTarget(GeoGridModel):
    target_type: Literal["REPRESENTATIVE_LOCATION"]
    locator: str = Field(min_length=1, pattern=r"\S")
    resource_area_object_id: None
    resource_area_release_id: None


class ResourceAreaTarget(GeoGridModel):
    target_type: Literal["RESOURCE_AREA"]
    locator: None
    resource_area_object_id: UUID
    resource_area_release_id: UUID


ResourceTarget = Annotated[
    RepresentativeLocationTarget | ResourceAreaTarget,
    Field(discriminator="target_type"),
]


class RegionResourceBindingData(GeoGridModel):
    region_release_id: UUID
    resource_type_code: str = Field(pattern=CATEGORY_CODE_PATTERN)
    target: ResourceTarget
    is_default: bool


GeoGridData = (
    AdminRegionData
    | RegionDefaultPathData
    | GridAreaData
    | RegionGridBindingData
    | PriceAreaData
    | RegionPriceAreaBindingData
    | RegionResourceBindingData
)


CATEGORY_DATA_TYPES: dict[str, type[GeoGridModel]] = {
    "ADMIN_REGION": AdminRegionData,
    "REGION_DEFAULT_PATH": RegionDefaultPathData,
    "GRID_AREA": GridAreaData,
    "REGION_GRID_BINDING": RegionGridBindingData,
    "PRICE_AREA": PriceAreaData,
    "REGION_PRICE_AREA_BINDING": RegionPriceAreaBindingData,
    "REGION_RESOURCE_BINDING": RegionResourceBindingData,
}


class GeoGridReleaseRecord(GeoGridModel):
    release: CatalogReleaseEnvelope
    data: GeoGridData

    @model_validator(mode="after")
    def validate_category_data_pair(self) -> Self:
        expected = CATEGORY_DATA_TYPES.get(self.release.category_code)
        if self.release.schema_version != "1.0.0" or expected is None or not isinstance(self.data, expected):
            raise ValueError("SCHEMA_INVALID:categoryDataMismatch")
        return self


class RegionPriceAreaBindingReleaseRecordV2(GeoGridModel):
    release: CatalogReleaseEnvelope
    data: RegionPriceAreaBindingV2Data

    @model_validator(mode="after")
    def validate_category_data_pair(self) -> Self:
        if (
            self.release.category_code != "REGION_PRICE_AREA_BINDING"
            or self.release.schema_version != "2.0.0"
        ):
            raise ValueError("SCHEMA_INVALID:categoryDataMismatch")
        return self


class CountryAdminRegionReleaseRecordV2(GeoGridModel):
    release: CatalogReleaseEnvelope
    data: CountryAdminRegionDataV2

    @model_validator(mode="after")
    def validate_category_data_pair(self) -> Self:
        if self.release.category_code != "ADMIN_REGION" or self.release.schema_version != "2.0.0":
            raise ValueError("SCHEMA_INVALID:categoryDataMismatch")
        if self.release.scope_type is not ScopeType.GLOBAL or self.release.owner_oem_id is not None:
            raise ValueError("SCHEMA_INVALID:countryScope")
        return self


class ResolutionScope(GeoGridModel):
    scope_type: ScopeType
    owner_oem_id: UUID | None

    @model_validator(mode="after")
    def validate_scope_owner(self) -> Self:
        if (self.scope_type is ScopeType.GLOBAL) != (self.owner_oem_id is None):
            raise ValueError("SCOPE_OWNER_MISMATCH")
        return self


class PriceAreaResolutionRequestV2(GeoGridModel):
    contract_version: Literal["2.0.0"]
    business_month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    business_months: list[str] | None = Field(default=None, min_length=1, max_length=12)
    effective_at: str | None = None
    scope: ResolutionScope
    country_code: str = Field(..., pattern=r"^[A-Z]{2}$")
    province_object_id: UUID
    city_object_id: UUID | None
    county_object_id: UUID | None
    grid_area_object_id: UUID | None = None
    price_area_object_id: UUID | None

    @model_validator(mode='after')
    def explicit_months(self) -> Self:
        if (len(self.model_fields_set & {'business_month', 'business_months'}) != 1
                or (self.business_month is None) == (self.business_months is None)):
            raise ValueError('Choose businessMonth or businessMonths, exclusively.')
        months = self.business_months if self.business_months is not None else [self.business_month]
        if any(not re.fullmatch(r'[0-9]{4}-(0[1-9]|1[0-2])', m) or m[:4] == '0000' for m in months):
            raise ValueError('Business months must use YYYY-MM.')
        if len(set(months)) != len(months) or len({m[:4] for m in months}) != 1:
            raise ValueError('A batch requires distinct months in one year.')
        return self

    @field_validator("effective_at")
    @classmethod
    def validate_effective_at(cls, value: str | None) -> str | None:
        return None if value is None else _validate_utc_timestamp(value, "effectiveAt")


class LocationResolutionRequest(GeoGridModel):
    contract_version: Literal["1.0.0"]
    effective_at: str
    scope: ResolutionScope
    province_object_id: UUID
    city_object_id: UUID | None
    county_object_id: UUID | None
    grid_area_object_id: UUID | None
    price_area_object_id: UUID | None
    resource_selections: dict[str, UUID | None]

    @field_validator("effective_at", mode="before")
    @classmethod
    def validate_effective_at(cls, value: object) -> str:
        return _validate_utc_timestamp(value, "effectiveAt")

    @field_validator("resource_selections")
    @classmethod
    def validate_resource_selection_keys(
        cls, value: dict[str, UUID | None]
    ) -> dict[str, UUID | None]:
        for key in value:
            if re.fullmatch(CATEGORY_CODE_PATTERN, key) is None:
                raise ValueError("SCHEMA_INVALID:resourceSelections")
        return dict(value)


class ResolvedEntityRef(GeoGridModel):
    object_id: UUID
    release_id: UUID
    version: int = Field(ge=1)
    origin: ResolutionOrigin
    relation_release_id: UUID | None


class ResolvedResourceRef(GeoGridModel):
    binding_object_id: UUID
    binding_release_id: UUID
    binding_version: int = Field(ge=1)
    resource_type_code: str = Field(pattern=CATEGORY_CODE_PATTERN)
    origin: ResolutionOrigin
    target: ResourceTarget


class AdministrativePath(GeoGridModel):
    province: ResolvedEntityRef | None
    city: ResolvedEntityRef | None
    county: ResolvedEntityRef | None


class LocationResolutionResult(GeoGridModel):
    contract_version: Literal["1.0.0"]
    effective_at: str
    scope: ResolutionScope
    administrative_path: AdministrativePath
    grid_area: ResolvedEntityRef | None
    price_area: ResolvedEntityRef | None
    resources: tuple[ResolvedResourceRef, ...]
    issues: tuple[CatalogErrorResponse, ...]


class GeoGridPublishedView(GeoGridModel):
    admin_regions: tuple[GeoGridReleaseRecord, ...]
    default_paths: tuple[GeoGridReleaseRecord, ...]
    grid_areas: tuple[GeoGridReleaseRecord, ...]
    region_grid_bindings: tuple[GeoGridReleaseRecord, ...]
    price_areas: tuple[GeoGridReleaseRecord, ...]
    region_price_area_bindings: tuple[GeoGridReleaseRecord, ...]
    region_resource_bindings: tuple[GeoGridReleaseRecord, ...]


def _effective(
    record: GeoGridReleaseRecord,
    request: LocationResolutionRequest,
) -> bool:
    release = record.release
    if (
        release.status is not ReleaseStatus.PUBLISHED
        or release.scope_type is not request.scope.scope_type
        or release.owner_oem_id != request.scope.owner_oem_id
    ):
        return False
    effective_at = datetime.fromisoformat(
        request.effective_at.removesuffix("Z") + "+00:00"
    )
    valid_from = datetime.fromisoformat(
        release.valid_from.removesuffix("Z") + "+00:00"
    )
    if effective_at < valid_from:
        return False
    if release.valid_to is None:
        return True
    valid_to = datetime.fromisoformat(
        release.valid_to.removesuffix("Z") + "+00:00"
    )
    return effective_at < valid_to


def _category(
    records: tuple[GeoGridReleaseRecord, ...],
    category_code: str,
    request: LocationResolutionRequest,
) -> list[GeoGridReleaseRecord]:
    return [
        record
        for record in records
        if record.release.category_code == category_code
        and _effective(record, request)
    ]


def _issue(
    request: LocationResolutionRequest,
    code: CatalogErrorCode,
    category_code: str,
    field_path: str,
    detail_code: str,
) -> CatalogErrorResponse:
    messages = {
        CatalogErrorCode.AMBIGUOUS_MATCH: (
            "Multiple compatible records exist and no unique default is published."
        ),
        CatalogErrorCode.NO_EFFECTIVE_RELEASE: (
            "No compatible effective record is published."
        ),
        CatalogErrorCode.REGION_GRID_INCOMPATIBLE: (
            "The explicit grid selection is incompatible with the resolved region."
        ),
    }
    return CatalogErrorResponse.model_validate(
        {
            "contractVersion": "1.0.0",
            "code": code.value,
            "message": messages.get(code, "The selected relationship is incompatible."),
            "categoryCode": category_code,
            "fieldPath": field_path,
            "scope": request.scope.model_dump(by_alias=True, mode="json"),
            "details": [
                {
                    "code": detail_code,
                    "message": "Selection was left unresolved.",
                    "fieldPath": field_path,
                }
            ],
        }
    )


def _entity(
    record: GeoGridReleaseRecord,
    origin: ResolutionOrigin,
    relation_release_id: UUID | None,
) -> ResolvedEntityRef:
    return ResolvedEntityRef.model_validate(
        {
            "objectId": record.release.object_id,
            "releaseId": record.release.release_id,
            "version": record.release.version,
            "origin": origin.value,
            "relationReleaseId": relation_release_id,
        }
    )


def _explicit_admin(
    object_id: UUID,
    expected_level: AdminRegionLevel,
    parent_release_id: UUID | None,
    field_path: str,
    admins: list[GeoGridReleaseRecord],
    request: LocationResolutionRequest,
    issues: list[CatalogErrorResponse],
) -> GeoGridReleaseRecord | None:
    matches = [item for item in admins if item.release.object_id == object_id]
    if not matches:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.NO_EFFECTIVE_RELEASE,
                "ADMIN_REGION",
                field_path,
                "NO_EFFECTIVE_RELEASE",
            )
        )
        return None
    if len(matches) > 1:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.AMBIGUOUS_MATCH,
                "ADMIN_REGION",
                field_path,
                "MULTIPLE_MATCHES_NO_DEFAULT",
            )
        )
        return None
    match = matches[0]
    data = match.data
    if not isinstance(data, AdminRegionData) or data.level is not expected_level:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.SCHEMA_INVALID,
                "ADMIN_REGION",
                field_path,
                "REGION_HIERARCHY_INCOMPATIBLE",
            )
        )
        return None
    if parent_release_id is not None and data.parent_region_release_id != parent_release_id:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.SCHEMA_INVALID,
                "ADMIN_REGION",
                field_path,
                "REGION_HIERARCHY_INCOMPATIBLE",
            )
        )
        return None
    return match


def _default_admin(
    source: GeoGridReleaseRecord,
    path_type: DefaultPathType,
    expected_level: AdminRegionLevel,
    field_path: str,
    paths: list[GeoGridReleaseRecord],
    admins: list[GeoGridReleaseRecord],
    request: LocationResolutionRequest,
    issues: list[CatalogErrorResponse],
) -> tuple[GeoGridReleaseRecord, UUID] | None:
    matches = [
        path
        for path in paths
        if isinstance(path.data, RegionDefaultPathData)
        and path.data.path_type is path_type
        and path.data.source_region_release_id == source.release.release_id
    ]
    if not matches:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.NO_EFFECTIVE_RELEASE,
                "REGION_DEFAULT_PATH",
                field_path,
                "DEFAULT_PATH_MISSING",
            )
        )
        return None
    if len(matches) > 1:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.AMBIGUOUS_MATCH,
                "REGION_DEFAULT_PATH",
                field_path,
                "MULTIPLE_MATCHES_NO_DEFAULT",
            )
        )
        return None
    path = matches[0]
    path_data = path.data
    assert isinstance(path_data, RegionDefaultPathData)
    target = next(
        (
            admin
            for admin in admins
            if admin.release.release_id == path_data.target_region_release_id
        ),
        None,
    )
    valid_target = target is not None and isinstance(target.data, AdminRegionData)
    if (
        not valid_target
        or target.data.level is not expected_level
        or target.data.parent_region_release_id != source.release.release_id
    ):
        issues.append(
            _issue(
                request,
                CatalogErrorCode.SCHEMA_INVALID,
                "REGION_DEFAULT_PATH",
                field_path,
                "DEFAULT_PATH_CROSS_PROVINCE",
            )
        )
        return None
    return target, path.release.release_id


def _choose_grid(
    requested_object_id: UUID | None,
    region_release_id: UUID,
    grids: list[GeoGridReleaseRecord],
    bindings: list[GeoGridReleaseRecord],
    request: LocationResolutionRequest,
    issues: list[CatalogErrorResponse],
) -> ResolvedEntityRef | None:
    candidates: list[tuple[GeoGridReleaseRecord, GeoGridReleaseRecord]] = []
    for binding in bindings:
        data = binding.data
        if not isinstance(data, RegionGridBindingData) or data.region_release_id != region_release_id:
            continue
        target = next(
            (grid for grid in grids if grid.release.release_id == data.grid_area_release_id),
            None,
        )
        if target is not None:
            candidates.append((binding, target))
    if requested_object_id is not None:
        matches = [item for item in candidates if item[1].release.object_id == requested_object_id]
        if len(matches) != 1:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.REGION_GRID_INCOMPATIBLE,
                    "REGION_GRID_BINDING",
                    "/gridArea",
                    "EXPLICIT_GRID_INCOMPATIBLE",
                )
            )
            return None
        binding, target = matches[0]
        return _entity(target, ResolutionOrigin.USER, binding.release.release_id)
    defaults = [
        item
        for item in candidates
        if isinstance(item[0].data, RegionGridBindingData)
        and item[0].data.is_default
    ]
    if len(defaults) == 1:
        binding, target = defaults[0]
        return _entity(
            target, ResolutionOrigin.SYSTEM_DEFAULT, binding.release.release_id
        )
    if len(defaults) > 1 or len(candidates) > 1:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.AMBIGUOUS_MATCH,
                "REGION_GRID_BINDING",
                "/gridArea",
                "MULTIPLE_MATCHES_NO_DEFAULT",
            )
        )
        return None
    if len(candidates) == 1:
        binding, target = candidates[0]
        return _entity(
            target, ResolutionOrigin.SYSTEM_UNIQUE_MATCH, binding.release.release_id
        )
    issues.append(
        _issue(
            request,
            CatalogErrorCode.NO_EFFECTIVE_RELEASE,
            "REGION_GRID_BINDING",
            "/gridArea",
            "NO_EFFECTIVE_RELEASE",
        )
    )
    return None


def _choose_price(
    requested_object_id: UUID | None,
    region_release_id: UUID,
    grid_release_id: UUID | None,
    prices: list[GeoGridReleaseRecord],
    bindings: list[GeoGridReleaseRecord],
    request: LocationResolutionRequest,
    issues: list[CatalogErrorResponse],
) -> ResolvedEntityRef | None:
    candidates: list[tuple[GeoGridReleaseRecord, GeoGridReleaseRecord]] = []
    for binding in bindings:
        data = binding.data
        if not isinstance(data, RegionPriceAreaBindingData):
            continue
        if not (
            data.region_release_id == region_release_id
            or (
                grid_release_id is not None
                and data.grid_area_release_id == grid_release_id
            )
        ):
            continue
        target = next(
            (price for price in prices if price.release.release_id == data.price_area_release_id),
            None,
        )
        if target is not None:
            candidates.append((binding, target))

    groups: dict[UUID, list[tuple[GeoGridReleaseRecord, GeoGridReleaseRecord]]] = {}
    for candidate in candidates:
        groups.setdefault(candidate[1].release.release_id, []).append(candidate)

    def pick_relation(
        group: list[tuple[GeoGridReleaseRecord, GeoGridReleaseRecord]],
    ) -> tuple[GeoGridReleaseRecord, GeoGridReleaseRecord] | None:
        defaults = [
            item
            for item in group
            if isinstance(item[0].data, RegionPriceAreaBindingData)
            and item[0].data.is_default
        ]
        if len(defaults) == 1:
            return defaults[0]
        return group[0] if len(group) == 1 else None

    if requested_object_id is not None:
        matching = [
            group
            for group in groups.values()
            if group[0][1].release.object_id == requested_object_id
        ]
        selected = pick_relation(matching[0]) if len(matching) == 1 else None
        if selected is None:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.SCHEMA_INVALID,
                    "REGION_PRICE_AREA_BINDING",
                    "/priceArea",
                    "EXPLICIT_PRICE_AREA_INCOMPATIBLE",
                )
            )
            return None
        binding, target = selected
        return _entity(target, ResolutionOrigin.USER, binding.release.release_id)

    default_groups = [
        group
        for group in groups.values()
        if any(
            isinstance(item[0].data, RegionPriceAreaBindingData)
            and item[0].data.is_default
            for item in group
        )
    ]
    if len(default_groups) == 1:
        selected = pick_relation(default_groups[0])
        if selected is not None:
            binding, target = selected
            return _entity(
                target,
                ResolutionOrigin.SYSTEM_DEFAULT,
                binding.release.release_id,
            )
    if len(default_groups) > 1 or len(groups) > 1:
        issues.append(
            _issue(
                request,
                CatalogErrorCode.AMBIGUOUS_MATCH,
                "REGION_PRICE_AREA_BINDING",
                "/priceArea",
                "MULTIPLE_MATCHES_NO_DEFAULT",
            )
        )
        return None
    if len(groups) == 1:
        selected = pick_relation(next(iter(groups.values())))
        if selected is not None:
            binding, target = selected
            return _entity(
                target,
                ResolutionOrigin.SYSTEM_UNIQUE_MATCH,
                binding.release.release_id,
            )
        issues.append(
            _issue(
                request,
                CatalogErrorCode.AMBIGUOUS_MATCH,
                "REGION_PRICE_AREA_BINDING",
                "/priceArea",
                "MULTIPLE_MATCHES_NO_DEFAULT",
            )
        )
        return None
    issues.append(
        _issue(
            request,
            CatalogErrorCode.NO_EFFECTIVE_RELEASE,
            "REGION_PRICE_AREA_BINDING",
            "/priceArea",
            "NO_EFFECTIVE_RELEASE",
        )
    )
    return None


def _choose_resource(
    resource_type_code: str,
    requested_binding_object_id: UUID | None,
    region_release_id: UUID,
    bindings: list[GeoGridReleaseRecord],
    request: LocationResolutionRequest,
    issues: list[CatalogErrorResponse],
) -> ResolvedResourceRef | None:
    field_path = f"/resources/{resource_type_code}"
    candidates = [
        binding
        for binding in bindings
        if isinstance(binding.data, RegionResourceBindingData)
        and binding.data.region_release_id == region_release_id
        and binding.data.resource_type_code == resource_type_code
    ]
    selected: GeoGridReleaseRecord | None = None
    origin: ResolutionOrigin
    if requested_binding_object_id is not None:
        matches = [
            binding
            for binding in candidates
            if binding.release.object_id == requested_binding_object_id
        ]
        if len(matches) != 1:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.SCHEMA_INVALID,
                    "REGION_RESOURCE_BINDING",
                    field_path,
                    "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE",
                )
            )
            return None
        selected = matches[0]
        origin = ResolutionOrigin.USER
    else:
        defaults = [
            binding
            for binding in candidates
            if isinstance(binding.data, RegionResourceBindingData)
            and binding.data.is_default
        ]
        if len(defaults) == 1:
            selected = defaults[0]
            origin = ResolutionOrigin.SYSTEM_DEFAULT
        elif not defaults and len(candidates) == 1:
            selected = candidates[0]
            origin = ResolutionOrigin.SYSTEM_UNIQUE_MATCH
        else:
            missing = not candidates
            issues.append(
                _issue(
                    request,
                    (
                        CatalogErrorCode.NO_EFFECTIVE_RELEASE
                        if missing
                        else CatalogErrorCode.AMBIGUOUS_MATCH
                    ),
                    "REGION_RESOURCE_BINDING",
                    field_path,
                    (
                        "NO_EFFECTIVE_RELEASE"
                        if missing
                        else "MULTIPLE_MATCHES_NO_DEFAULT"
                    ),
                )
            )
            return None
    assert selected is not None
    data = selected.data
    assert isinstance(data, RegionResourceBindingData)
    return ResolvedResourceRef.model_validate(
        {
            "bindingObjectId": selected.release.object_id,
            "bindingReleaseId": selected.release.release_id,
            "bindingVersion": selected.release.version,
            "resourceTypeCode": resource_type_code,
            "origin": origin.value,
            "target": data.target.model_dump(by_alias=True, mode="json"),
        }
    )


def resolve_geo_grid_location(
    request: LocationResolutionRequest,
    view: GeoGridPublishedView,
) -> LocationResolutionResult:
    issues: list[CatalogErrorResponse] = []
    admins = [
        record
        for record in _category(view.admin_regions, "ADMIN_REGION", request)
        if isinstance(record.data, AdminRegionData) and record.data.active
    ]
    paths = _category(view.default_paths, "REGION_DEFAULT_PATH", request)
    grids = _category(view.grid_areas, "GRID_AREA", request)
    grid_bindings = _category(
        view.region_grid_bindings, "REGION_GRID_BINDING", request
    )
    prices = _category(view.price_areas, "PRICE_AREA", request)
    price_bindings = _category(
        view.region_price_area_bindings,
        "REGION_PRICE_AREA_BINDING",
        request,
    )
    resource_bindings = _category(
        view.region_resource_bindings,
        "REGION_RESOURCE_BINDING",
        request,
    )

    province_record = _explicit_admin(
        request.province_object_id,
        AdminRegionLevel.PROVINCE,
        None,
        "/administrativePath/province",
        admins,
        request,
        issues,
    )
    province = (
        None
        if province_record is None
        else _entity(province_record, ResolutionOrigin.USER, None)
    )

    city_record: GeoGridReleaseRecord | None = None
    city: ResolvedEntityRef | None = None
    if province_record is not None:
        if request.city_object_id is not None:
            city_record = _explicit_admin(
                request.city_object_id,
                AdminRegionLevel.CITY,
                province_record.release.release_id,
                "/administrativePath/city",
                admins,
                request,
                issues,
            )
            if city_record is not None:
                city = _entity(city_record, ResolutionOrigin.USER, None)
        else:
            selected = _default_admin(
                province_record,
                DefaultPathType.PROVINCE_TO_DEFAULT_CITY,
                AdminRegionLevel.CITY,
                "/administrativePath/city",
                paths,
                admins,
                request,
                issues,
            )
            if selected is not None:
                city_record, relation_id = selected
                city = _entity(
                    city_record, ResolutionOrigin.SYSTEM_DEFAULT, relation_id
                )
    elif request.city_object_id is not None:
        unresolved_city = _explicit_admin(
            request.city_object_id,
            AdminRegionLevel.CITY,
            None,
            "/administrativePath/city",
            admins,
            request,
            issues,
        )
        if unresolved_city is not None:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.SCHEMA_INVALID,
                    "ADMIN_REGION",
                    "/administrativePath/city",
                    "REGION_HIERARCHY_INCOMPATIBLE",
                )
            )

    county_record: GeoGridReleaseRecord | None = None
    county: ResolvedEntityRef | None = None
    if city_record is not None:
        if request.county_object_id is not None:
            county_record = _explicit_admin(
                request.county_object_id,
                AdminRegionLevel.COUNTY,
                city_record.release.release_id,
                "/administrativePath/county",
                admins,
                request,
                issues,
            )
            if county_record is not None:
                county = _entity(county_record, ResolutionOrigin.USER, None)
        else:
            selected = _default_admin(
                city_record,
                DefaultPathType.CITY_TO_DEFAULT_COUNTY,
                AdminRegionLevel.COUNTY,
                "/administrativePath/county",
                paths,
                admins,
                request,
                issues,
            )
            if selected is not None:
                county_record, relation_id = selected
                county = _entity(
                    county_record, ResolutionOrigin.SYSTEM_DEFAULT, relation_id
                )
    elif request.county_object_id is not None:
        unresolved_county = _explicit_admin(
            request.county_object_id,
            AdminRegionLevel.COUNTY,
            None,
            "/administrativePath/county",
            admins,
            request,
            issues,
        )
        if unresolved_county is not None:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.SCHEMA_INVALID,
                    "ADMIN_REGION",
                    "/administrativePath/county",
                    "REGION_HIERARCHY_INCOMPATIBLE",
                )
            )

    deepest = county_record or city_record or province_record
    grid_area: ResolvedEntityRef | None = None
    price_area: ResolvedEntityRef | None = None
    resources: list[ResolvedResourceRef] = []
    if deepest is not None:
        grid_area = _choose_grid(
            request.grid_area_object_id,
            deepest.release.release_id,
            grids,
            grid_bindings,
            request,
            issues,
        )
        price_area = _choose_price(
            request.price_area_object_id,
            deepest.release.release_id,
            None if grid_area is None else grid_area.release_id,
            prices,
            price_bindings,
            request,
            issues,
        )
        for resource_type_code, binding_object_id in request.resource_selections.items():
            resource = _choose_resource(
                resource_type_code,
                binding_object_id,
                deepest.release.release_id,
                resource_bindings,
                request,
                issues,
            )
            if resource is not None:
                resources.append(resource)
    else:
        if request.grid_area_object_id is not None:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.REGION_GRID_INCOMPATIBLE,
                    "REGION_GRID_BINDING",
                    "/gridArea",
                    "EXPLICIT_GRID_INCOMPATIBLE",
                )
            )
        if request.price_area_object_id is not None:
            issues.append(
                _issue(
                    request,
                    CatalogErrorCode.SCHEMA_INVALID,
                    "REGION_PRICE_AREA_BINDING",
                    "/priceArea",
                    "EXPLICIT_PRICE_AREA_INCOMPATIBLE",
                )
            )
        for resource_type_code, binding_object_id in request.resource_selections.items():
            missing = binding_object_id is None
            issues.append(
                _issue(
                    request,
                    (
                        CatalogErrorCode.NO_EFFECTIVE_RELEASE
                        if missing
                        else CatalogErrorCode.SCHEMA_INVALID
                    ),
                    "REGION_RESOURCE_BINDING",
                    f"/resources/{resource_type_code}",
                    (
                        "NO_EFFECTIVE_RELEASE"
                        if missing
                        else "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE"
                    ),
                )
            )

    return LocationResolutionResult.model_validate(
        {
            "contractVersion": "1.0.0",
            "effectiveAt": request.effective_at,
            "scope": request.scope.model_dump(by_alias=True, mode="json"),
            "administrativePath": {
                "province": province,
                "city": city,
                "county": county,
            },
            "gridArea": grid_area,
            "priceArea": price_area,
            "resources": resources,
            "issues": issues,
        }
    )
