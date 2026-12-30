from __future__ import annotations

import json
import logging
from uuid import UUID, uuid4

from ..catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from ..database import connect as pooled_connect
from . import workbook
from .format import SCHEME, BookError, Price, check, from_record, scheme, to_record

CATALOG = "retail-tou-tariffs"
REASONS = {"VERSION_CONFLICT": "刚刚有人改过这条价格，请刷新后再保存", "CURRENT_FORMAL_VALUE_CONFLICT": "这个地区的月份和已有价格重叠，请刷新后再保存",
           "IMPORT_PREVIEW_STALE": "刚刚有人改过价格，请刷新后再保存"}


class PostgresBookStore:
    """Reads the whole book at once; publishing goes through the catalog service."""

    def __init__(self, database_url: str):
        self.database_url = database_url

    async def records(self) -> list[dict]:
        connection = await pooled_connect(self.database_url)
        try:
            rows = await connection.fetch(
                """SELECT r.release_id,r.object_id,r.status,r.created_at,r.published_at,t.payload
                   FROM public.residential_tariff t JOIN public.catalog_release r USING(release_id)
                   JOIN public.catalog_object o USING(object_id)
                   WHERE r.schema_version='2.0.0' AND o.scope_type='GLOBAL' AND t.country_code='CN'
                   ORDER BY t.effective_from,r.created_at""")
        finally:
            await connection.close()
        return [{"releaseId": str(row["release_id"]), "objectId": str(row["object_id"]), "status": row["status"],
                 "changedAt": (row["published_at"] or row["created_at"]).isoformat(),
                 "data": json.loads(row["payload"]) if isinstance(row["payload"], str) else row["payload"]} for row in rows]

    async def places(self) -> list[tuple[str, str]]:
        """Which regions use which price area, in any month."""
        connection = await pooled_connect(self.database_url)
        try:
            rows = await connection.fetch(
                """SELECT DISTINCT b.price_area_object_id,b.region_object_id FROM public.region_price_area_binding_v2 b
                   JOIN public.catalog_release r USING(release_id) WHERE r.status='PUBLISHED' AND b.region_object_id IS NOT NULL""")
        finally:
            await connection.close()
        return [(str(row["price_area_object_id"]), str(row["region_object_id"])) for row in rows]

    async def settle(self, object_id: str | None, regions: list[str], retired: list[str]) -> None:
        connection = await pooled_connect(self.database_url)
        try:
            await connection.execute("SELECT public.catalog_settle_residential_price($1::uuid,$2::uuid[],$3::uuid[])",
                object_id and UUID(object_id), [UUID(item) for item in regions], [UUID(item) for item in retired])
        finally:
            await connection.close()

    async def discard(self, release_id: str) -> bool:
        connection = await pooled_connect(self.database_url)
        try:
            return await connection.fetchval("SELECT public.catalog_discard_residential_draft($1::uuid)", UUID(release_id))
        finally:
            await connection.close()


class ResidentialBook:
    def __init__(self, store, catalog):
        self.store, self.catalog = store, catalog

    async def places(self) -> dict:
        """Price areas with their province, and the cities and counties that a price can name."""
        options = await self.catalog.list_published_geo_options("CN", "0001-01-01T00:00:00Z", metadata_only=True)
        regions = {row["regionObjectId"]: row for row in options["regions"]}

        def province(identity):
            seen = set()
            while identity in regions and identity not in seen:
                if regions[identity]["level"] == "PROVINCE":
                    return identity
                seen.add(identity)
                identity = regions[identity].get("parentRegionObjectId")
            return None

        provinces: dict[str, set[str]] = {}
        for area, region in await self.store.places():
            found = province(region)
            if found:
                provinces.setdefault(area, set()).add(found)

        def full_name(row):
            parent = regions.get(row.get("parentRegionObjectId") or "")
            return (parent["displayName"] if parent and parent["level"] == "CITY" else "") + row["displayName"]

        areas = [{"id": row["priceAreaObjectId"], "releaseId": row["priceAreaReleaseId"], "name": row["displayName"],
                  "code": row["priceAreaCode"], "provinces": sorted(provinces.get(row["priceAreaObjectId"], ()))}
                 for row in options["priceAreas"]]
        below = [{"id": key, "name": full_name(row), "level": row["level"], "province": province(key)}
                 for key, row in regions.items() if row["level"] not in ("COUNTRY", "PROVINCE")]
        return {"areas": areas, "regions": below,
                "provinces": [{"id": key, "name": row["displayName"], "code": row["regionCode"]}
                              for key, row in regions.items() if row["level"] == "PROVINCE"]}

    @staticmethod
    def _own(records):
        return [row for row in records if SCHEME.match(row["data"]["schemeCode"])]

    @staticmethod
    def _view(row):
        return {"id": row["releaseId"], "objectId": row["objectId"], "status": row["status"], "changedAt": row["changedAt"],
                "price": from_record(row["data"])}

    async def listing(self) -> dict:
        records, places = await self.store.records(), await self.places()
        own = self._own(records)
        live = {row["objectId"] for row in own if row["status"] == "PUBLISHED"}
        # A stopped price is listed only while nothing else applies to its place.
        stopped = {}
        for row in own:
            if row["status"] == "INACTIVE" and row["objectId"] not in live:
                stopped[(row["objectId"], row["data"]["effectiveFromMonth"])] = row["releaseId"]
        shown = [row for row in own if row["status"] != "INACTIVE" or row["releaseId"] in stopped.values()]
        return {"items": [self._view(row) for row in shown], **places,
                "earlier": sum(1 for row in records if row["status"] == "PUBLISHED" and not SCHEME.match(row["data"]["schemeCode"]))}

    async def save(self, price: Price, actor: str, *, publish: bool) -> dict:
        try:
            price = check(price)
        except BookError as error:
            raise CatalogRuntimeError("PRICE_NOT_COMPLETE", str(error), status_code=422) from None
        places, records = await self.places(), await self.store.records()
        area = next((row for row in places["areas"] if row["id"] == price.priceAreaObjectId), None)
        if area is None:
            raise CatalogRuntimeError("PRICE_NOT_COMPLETE", "请选择电价区域", status_code=422)
        known = {row["id"] for row in places["regions"] if row["province"] in area["provinces"]}
        if not set(price.regionObjectIds) <= known:
            raise CatalogRuntimeError("PRICE_NOT_COMPLETE", "适用城市不在这个电价区域所在的省份里", status_code=422)
        code, same_area = scheme(price), [row for row in records if row["data"]["priceAreaObjectId"] == price.priceAreaObjectId]
        for row in self._own(same_area):
            if row["status"] == "PUBLISHED" and row["data"]["schemeCode"] != code and set(from_record(row["data"])["regionObjectIds"]) & set(price.regionObjectIds):
                raise CatalogRuntimeError("PRICE_NOT_COMPLETE", f"“{row['data']['displayName']}”已经包含其中的城市，请先停用它", status_code=409)
        series = [row for row in same_area if row["data"]["schemeCode"] == code]
        draft = next((row for row in series if row["status"] == "DRAFT" and row["data"]["effectiveFromMonth"] == price.fromMonth), None)
        data = to_record(price, area["releaseId"])
        request = CatalogDraftRequest.model_validate({
            "categoryCode": "RETAIL_TOU_TARIFF", "scopeType": "GLOBAL", "ownerOemId": None,
            "objectId": series[0]["objectId"] if series else str(uuid4()),
            "validFrom": price.fromMonth + "-01T00:00:00Z", "validTo": None, "businessMonth": price.fromMonth,
            "sourceRefs": [{"sourceId": str(uuid4()), "sourceTypeCode": "ADMIN_INPUT", "locator": price.sourceUrl or price.source or "总后台填写"}],
            "data": data})
        try:
            if draft:
                record = await self.catalog.update_draft(CATALOG, draft["releaseId"], request, actor)
            else:
                record = await self.catalog.create_draft(CATALOG, request, actor, schema_version="2.0.0")
            if publish:
                record = await self.catalog.publish(CATALOG, record["release"]["releaseId"], actor)
                await self.store.settle(record["release"]["objectId"], price.regionObjectIds, [row["releaseId"] for row in same_area
                    if row["status"] == "PUBLISHED" and not SCHEME.match(row["data"]["schemeCode"])])
        except CatalogRuntimeError as error:
            if error.code not in REASONS:
                logging.getLogger(__name__).error("residential price refused: %s %s %s", error.code, error.message, error.issues)
            raise CatalogRuntimeError(error.code, REASONS.get(error.code, "没有保存成功，请刷新后再试"), status_code=error.status_code) from None
        return {"id": record["release"]["releaseId"], "status": record["release"]["status"]}

    async def stop(self, object_id: str) -> None:
        """Every month of one place. The price stays listed as stopped and can be published again."""
        rows = [row for row in self._own(await self.store.records()) if row["objectId"] == object_id and row["status"] == "PUBLISHED"]
        if not rows:
            raise CatalogRuntimeError("NOT_FOUND", "这条价格已经停用", status_code=404)
        await self.store.settle(None, [], [row["releaseId"] for row in rows])

    async def discard(self, release_id: str) -> None:
        if not await self.store.discard(release_id):
            raise CatalogRuntimeError("NOT_FOUND", "这份草稿已经发布或撤回，请刷新", status_code=404)

    async def workbook(self) -> bytes:
        listing = await self.listing()
        areas = {row["id"]: row["name"] for row in listing["areas"]}
        order = {row["id"]: row["code"] for row in listing["areas"]}
        prices = sorted((row["price"] for row in listing["items"] if row["status"] == "PUBLISHED"),
                        key=lambda price: (order.get(price["priceAreaObjectId"], ""), len(price["regionObjectIds"]), price["name"], price["fromMonth"]))
        return workbook.write(prices, areas, {row["id"]: row["name"] for row in listing["regions"]})

    async def compare(self, raw: bytes) -> list[dict]:
        """What the workbook would change; nothing is stored."""
        listing = await self.listing()
        regions: dict[str, list[str]] = {}
        for row in listing["regions"]:
            regions.setdefault(row["name"], []).append(row["id"])
        try:
            found = workbook.read(raw, {row["name"]: row["id"] for row in listing["areas"]}, regions)
        except BookError as error:
            raise CatalogRuntimeError("PRICE_NOT_COMPLETE", str(error), status_code=422) from None
        current = {self._key(row["price"]): row["price"] for row in listing["items"] if row["status"] == "PUBLISHED"}
        for item in found:
            old = current.get(self._key(item["price"])) if item["price"] else None
            item["change"] = ("PROBLEM" if item["price"] is None else "NEW" if old is None else
                              "SAME" if self._plain(old) == self._plain(item["price"]) else "CHANGED")
        return found

    @staticmethod
    def _key(price):
        return price["priceAreaObjectId"], tuple(price["regionObjectIds"]), price["fromMonth"]

    @staticmethod
    def _plain(price):
        return json.dumps(price, sort_keys=True)
