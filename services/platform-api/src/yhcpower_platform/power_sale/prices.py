"""The published prices and periods of the place of a project in one month. Reads the catalogue; never changes it."""
from __future__ import annotations

import logging

import asyncpg

from ..catalog_runtime.models import CatalogRuntimeError
from .rules import TIERS

LOG = logging.getLogger(__name__)
KEY = ("userCategory", "userType", "voltageLevel", "billingMode", "priceComponent", "taxIncluded")
SCOPE = dict(country_code="CN", scope_type="GLOBAL", owner_oem_id=None)


def six(code: str) -> str:
    return code.rsplit("_", 1)[-1][:6].ljust(6, "0")


class PublishedPrices:
    def __init__(self, catalog):
        self.catalog = catalog

    async def _place(self, region: str) -> dict | None:
        """The object ids of the province, city and county of a region code. A code the catalogue lacks counts as the place above it."""
        options = await self.catalog.list_published_geo_options("CN", "0001-01-01T00:00:00Z", metadata_only=True)
        # The catalogue writes CN_P_44, CN_C_4401 and CN_D_440104000000; a project keeps the six digits of the map.
        by_code, by_id = {six(row["regionCode"]): row for row in options["regions"]}, {row["regionObjectId"]: row for row in options["regions"]}
        code = six(region)
        row = next((by_code[one] for one in (code, code[:4] + "00", code[:2] + "0000") if one in by_code), None)
        place = {"province_object_id": None, "city_object_id": None, "county_object_id": None}
        while row is not None:
            name = {"PROVINCE": "province_object_id", "CITY": "city_object_id", "COUNTY": "county_object_id", "DISTRICT": "county_object_id"}.get(row["level"])
            if name:
                place[name] = row["regionObjectId"]
            row = by_id.get(row["parentRegionObjectId"])
        return place if place["province_object_id"] else None

    async def _area(self, kind: str, place: dict, month: str) -> str | None:
        found = await self.catalog.resolve_price_area_month(
            include_selection_record=False, catalog_type=kind, grid_area_object_id=None, requested_price_area_object_id=None,
            **place, **SCOPE, effective_at=f"{month}-01T00:00:00Z", business_month=month)
        return found["priceAreaObjectId"] if found["status"] == "RESOLVED" else None

    async def month(self, region: str | None, month: str) -> dict:
        """{"periods": of the day or None, "choices": [{"key", "rates"}]}. Nothing published is an empty answer, never an error: a bill can be made by hand."""
        empty = {"periods": None, "choices": []}
        if region is None:
            return empty
        try:
            place = await self._place(region)
            if place is None:
                return empty
            periods, choices = None, []
            if area := await self._area("tou-plans", place, month):
                found = await self.catalog.select_price_area_effective("tou-plans", area, month, country_code="CN")
                if found["status"] == "RESOLVED" and found["record"]:
                    periods = [row for row in found["record"]["data"]["periods"] if row["month"] == int(month[5:])]
            if area := await self._area("proxy-tariffs", place, month):
                for item in (await self.catalog.read_current_tariff_range(area, business_month=month, **SCOPE))["items"]:
                    if item["status"] != "RESOLVED" or not item["record"]:
                        continue
                    rates = {rate["tierCode"]: str(rate["energyPrice"]) for rate in item["record"]["data"]["rates"] if rate["tierCode"] in TIERS and rate["energyPrice"] is not None}
                    if rates:
                        choices.append({"key": {name: item["dimensions"].get(name) for name in KEY}, "rates": rates, "release": item["record"]["release"]["releaseId"]})
            return {"periods": periods, "choices": choices}
        except (CatalogRuntimeError, asyncpg.PostgresError, OSError, TimeoutError) as error:
            LOG.warning("published prices: %s", type(error).__name__)
            return empty
