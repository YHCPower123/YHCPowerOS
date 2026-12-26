"""Realtime selection domain rules; storage supplies explicit monthly availability."""
from __future__ import annotations

from typing import Any, Mapping, Sequence
from datetime import date
from calendar import monthrange
from copy import deepcopy
import re

from collections import defaultdict
from hashlib import sha256
import json
from typing import Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from ..catalog_core import CatalogReleaseEnvelope
from ..tou_period import CatalogBoundaryModel
from .spot_banding import derive_spot_price_bands


def hourly_input_sha256(hourly: Sequence[Mapping[str, Any]]) -> str:
    # Source row numbers are trace information, not a price or business clock.
    facts = [{"timestamp": row["timestamp"], "priceCnyPerKwh": row["priceCnyPerKwh"],
              "sourcePriceText": row.get("sourcePriceText")} for row in hourly]
    return sha256(json.dumps(facts, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def compact_spot_record(record: Mapping[str, Any]) -> dict[str, Any]:
    """Read-only consumer DTO: retain accepted bands/summary, never re-derive them.

    Original inputSha256 still identifies the source facts held by the backend.
    representationSha256 separately authenticates the compact consumer bytes.
    """
    original = record["data"]
    data = {key: deepcopy(original[key]) for key in (
        "nodeId", "countryCode", "regionObjectId", "displayName", "sourceKind",
        "sourceSha256", "inputSha256", "billingPeriod",
        "energyUnit", "policyVersion", "rounding", "summary") if key in original}
    if "hourly" in original:
        period = data["billingPeriod"]
        year, month = map(int, period.split("-"))
        slots = monthrange(year, month)[1] * 24
        prices: list[str | None] = [None] * slots
        bands: list[int | None] = [None] * slots
        seen: set[int] = set()
        for row in original["hourly"]:
            timestamp = row["timestamp"]
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:00:00", timestamp) or timestamp[:7] != period:
                raise ValueError("SPOT_COMPACT_INVALID_SLOT")
            business_date = date.fromisoformat(timestamp[:10])
            hour = int(timestamp[11:13])
            slot = (business_date.day - 1) * 24 + hour
            if hour > 23 or slot >= slots or slot in seen:
                raise ValueError("SPOT_COMPACT_INVALID_SLOT")
            price, band = row["priceCnyPerKwh"], row["band"]
            if (price is not None and (not isinstance(price, str) or not re.fullmatch(r"-?\d+\.\d{6}", price))
                    or (price is None) != (band is None)
                    or (band is not None and (type(band) is not int or not 1 <= band <= 5))
                    or row.get("durationMinutes", 60) != 60):
                raise ValueError("SPOT_COMPACT_INVALID_VALUE")
            seen.add(slot)
            prices[slot], bands[slot] = price, band
        data["curve"] = {"start": period + "-01T00:00:00", "stepMinutes": 60,
                         "slots": slots, "prices": prices, "bands": bands}
    result = {"representation": "SPOT_MONTH_COMPACT_V1",
              "release": {key: deepcopy(value) for key, value in record["release"].items() if key != "sourceRefs"},
              "data": data}
    result["representationSha256"] = sha256(json.dumps(result, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    return result


def prepare_spot_months(metadata: Mapping[str, Any], hourly: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    metadata = {key: value for key, value in metadata.items() if key != "priceAreaObjectIds"}
    derived = derive_spot_price_bands(hourly)
    by_month: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for day in derived["daily"]:
        by_month[day["date"][:7]].extend(day["assignments"])
    result = []
    for summary in derived["monthly"]:
        period = summary["yearMonth"]
        rows = by_month[period]
        # Price identity is the same canonical original-hour list used by all
        # readers, not a second algorithm applied in a chart or project.
        data = {**metadata, "billingPeriod": period, "policyVersion": derived["policyVersion"],
                "rounding": derived["rounding"], "energyUnit": "CNY/kWh", "hourly": rows,
                "summary": summary, "inputSha256": hourly_input_sha256(rows)}
        result.append(data)
    return result


class SpotHourly(CatalogBoundaryModel):
    timestamp: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:00:00$")
    price_cny_per_kwh: str | None = Field(pattern=r"^-?\d+\.\d{6}$")
    source_price_text: str | None = None
    source_row: int | None = Field(default=None, ge=1)
    band: int | None = Field(default=None, ge=1, le=5)
    duration_minutes: Literal[60] = 60


class SpotBand(CatalogBoundaryModel):
    band: int = Field(ge=1, le=5)
    source_hour_count: int = Field(ge=0)
    duration_minutes: int = Field(ge=0)
    average_price_cny_per_kwh: str | None = Field(pattern=r"^-?\d+\.\d{6}$")


class SpotMonthSummary(CatalogBoundaryModel):
    year_month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    source_hour_count: int = Field(ge=0)
    missing_hour_count: int = Field(ge=0)
    bands: tuple[SpotBand, ...] = Field(min_length=5, max_length=5)
    minimum_price_cny_per_kwh: str | None = Field(pattern=r"^-?\d+\.\d{6}$")
    maximum_price_cny_per_kwh: str | None = Field(pattern=r"^-?\d+\.\d{6}$")


class SpotPriceMonthData(CatalogBoundaryModel):
    node_id: UUID
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    region_object_id: UUID
    display_name: str = Field(min_length=1, max_length=200)
    source_kind: Literal["SIMULATED_REFERENCE", "CLEANED_REFERENCE", "USER_UPLOADED"]
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    input_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    billing_period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    energy_unit: Literal["CNY/kWh"]
    policy_version: Literal["SPOT_BANDING_V1"]
    rounding: Literal["HALF_UP_6"]
    hourly: tuple[SpotHourly, ...] = Field(min_length=1, max_length=744)
    summary: SpotMonthSummary

    @model_validator(mode="before")
    @classmethod
    def discard_legacy_area_metadata(cls, value: Any) -> Any:
        # Historical payloads remain immutable; this obsolete field has no RT
        # selection meaning. Do not write it or mutate the stored input.
        if isinstance(value, Mapping):
            return {key: item for key, item in value.items() if key != "priceAreaObjectIds"}
        return value

    @model_validator(mode="after")
    def same_original_input_and_summary(self) -> Self:
        facts = [row.model_dump(by_alias=True, mode="json", exclude_none=False) for row in self.hourly]
        # Normalize optional trace absence without including it in price identity.
        if any(row["timestamp"][:7] != self.billing_period for row in facts):
            raise ValueError("SPOT_MONTH_MISMATCH")
        if hourly_input_sha256(facts) != self.input_sha256:
            raise ValueError("SPOT_INPUT_HASH_MISMATCH")
        derived = derive_spot_price_bands(facts)
        if derived["monthly"] != [self.summary.model_dump(by_alias=True, mode="json")]:
            raise ValueError("SPOT_SUMMARY_MISMATCH")
        expected = {row["timestamp"]: row for day in derived["daily"] for row in day["assignments"]}
        if any(row["band"] != expected[row["timestamp"]]["band"] or
               row["priceCnyPerKwh"] != expected[row["timestamp"]]["priceCnyPerKwh"] for row in facts):
            raise ValueError("SPOT_HOURLY_IDENTITY_MISMATCH")
        return self


class SpotPriceReleaseRecord(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: SpotPriceMonthData

    @model_validator(mode="after")
    def same_node_and_month(self) -> Self:
        from .monthly_catalog import next_month
        if (self.release.category_code != "REALTIME_TARIFF" or self.release.schema_version != "1.0.0"
                or self.release.object_id != self.data.node_id
                or self.release.business_month != self.data.billing_period
                or self.release.business_end_month != next_month(self.data.billing_period)):
            raise ValueError("SPOT_RELEASE_IDENTITY_MISMATCH")
        return self


class SpotSelectionError(ValueError):
    pass


class SpotNodeUpload(CatalogBoundaryModel):
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    province_object_id: UUID
    city_object_id: UUID | None = None
    county_object_id: UUID | None = None
    node_id: UUID | None = None
    display_name: str = Field(min_length=1, max_length=200)
    file_base64: str = Field(min_length=1, max_length=89478488)
    scope_type: Literal["GLOBAL", "OEM"] = "GLOBAL"
    owner_oem_id: UUID | None = None


def select_month_nodes(country_code: str, region_id: str, year_month: str,
                       regions: Mapping[str, Mapping[str, Any]],
                       nodes: Sequence[Mapping[str, Any]], *,
                       explicit_node_id: str | None = None) -> list[dict[str, Any]]:
    """Return candidates at the first available true level, never pick a hidden node.

    An available month means at least one actual price, including zero/negative.
    All-missing months are excluded by the repository, not by price truthiness.
    Multiple nodes remain selectable. Hourly facts are never merged here.
    """
    if not country_code or not re.fullmatch(r"\d{4}-\d{2}", year_month):
        raise SpotSelectionError("COUNTRY_AND_MONTH_REQUIRED")
    try:
        date.fromisoformat(year_month + "-01")
    except ValueError as error:
        raise SpotSelectionError("INVALID_MONTH") from error
    chain = []
    current = region_id
    seen = set()
    while current is not None:
        if current in seen or current not in regions:
            raise SpotSelectionError("INVALID_ADMIN_PARENT_CHAIN")
        seen.add(current)
        region = regions[current]
        if region.get("countryCode") != country_code:
            raise SpotSelectionError("REGION_COUNTRY_MISMATCH")
        if region.get("level") in ("COUNTY", "DISTRICT", "CITY", "PROVINCE"):
            chain.append(current)
        current = region.get("parentId")
    if not chain or chain[0] != region_id:
        raise SpotSelectionError("UNSUPPORTED_REGION_LEVEL")
    if explicit_node_id is not None:
        return [dict(node) for node in nodes if node.get("nodeId") == explicit_node_id
                and node.get("regionId") in chain and year_month in node.get("availableMonths", [])]
    for region in chain:
        matching = [dict(node) for node in nodes if node.get("regionId") == region
                    and year_month in node.get("availableMonths", [])]
        if matching:
            return sorted(matching, key=lambda node: node["nodeId"])
    return []
