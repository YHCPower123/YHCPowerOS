"""Writing monthly price data through the same month routes as the admin pages, many rows in one go."""
from __future__ import annotations

from ..catalog_runtime.models import CatalogMonthRangeRequest, CatalogRuntimeError
from ..database import connect as pooled_connect
from .kinds import ImportError_

MESSAGES = {
    "VERSION_CONFLICT": "导入过程中这个月的数据被别人改过，本次没有发布。请重新上传。",
    "CURRENT_FORMAL_VALUE_CONFLICT": "表里要新增的行，这个月已经有相同的数据（可能已停用）。请在页面上恢复或修改原来那条。",
    "AMBIGUOUS_EFFECTIVE_RELEASE": "这个月有重复的数据，请先在页面上核对，只保留一条。",
    "SCHEMA_INVALID": "有数据不符合要求，本次没有发布。请检查表格内容。",
}


def areas_reader(database_url: str):
    async def read() -> list[dict]:
        connection = await pooled_connect(database_url)
        try:
            rows = await connection.fetch(
                """SELECT r.object_id::text AS object_id,r.release_id::text AS release_id,p.display_name,
                          m.business_month,m.business_end_month
                   FROM price_area p JOIN catalog_release r USING(release_id) JOIN catalog_object o USING(object_id)
                   LEFT JOIN catalog_release_business_month m USING(release_id)
                   WHERE r.status='PUBLISHED' AND o.scope_type='GLOBAL'""")
        finally:
            await connection.close()
        return [dict(row) for row in rows]
    return read


class MonthRange:
    def __init__(self, catalog, areas, catalog_type: str, country_code: str = "CN"):
        self.catalog, self.areas, self.type, self.country_code = catalog, areas, catalog_type, country_code

    def request(self, month: str, area_ids=()) -> CatalogMonthRangeRequest:
        return CatalogMonthRangeRequest.model_validate(dict(countryCode=self.country_code, month=month, scopeType="GLOBAL",
            ownerOemId=None, priceAreaObjectIds=sorted(area_ids), dimensions={}))

    async def areas_of(self, month: str) -> dict[str, dict]:
        """name -> the price area as it stands in that month."""
        chosen: dict[str, dict] = {}
        for area in await self.areas():
            start, end = area.get("business_month") or "0001-01", area.get("business_end_month")
            if start <= month and (end is None or month < end):
                chosen[area["display_name"]] = area
        return chosen

    async def records(self, month: str) -> list[dict]:
        return await self.catalog.month_records(self.type, self.request(month))

    @staticmethod
    def stopped(record: dict, month: str) -> bool:
        stop = record["release"].get("stoppedFromMonth")
        return record["release"]["status"] != "PUBLISHED" or (stop is not None and month >= stop)

    async def write(self, action) -> None:
        try:
            await action
        except CatalogRuntimeError as error:
            issue = next((item.message for item in error.issues if any("\u4e00" <= ch <= "\u9fff" for ch in item.message)), None)
            raise ImportError_(error.code, issue or MESSAGES.get(error.code, "本次没有发布，请稍后重试。如果反复出现，请联系技术支持。"),
                               error.status_code if error.status_code in (404, 409) else 422) from error

    async def _publish(self, group: dict, actor_id: str) -> None:
        try:
            review = await self.catalog.preview_month_range_draft_publication(self.type, group["groupId"])
            await self.catalog.publish_month_range_draft(self.type, group["groupId"], review["fingerprint"], actor_id)
        except Exception:
            await self._abandon(group)
            raise

    async def _abandon(self, group: dict) -> None:
        # Leave no half-finished draft behind; the first error is the one that matters.
        try:
            latest = await self.catalog.get_month_range_draft(self.type, group["groupId"])
            await self.catalog.abandon_month_range_draft(self.type, group["groupId"], latest["fingerprint"])
        except Exception:
            pass

    async def change(self, month: str, area_ids, patches: dict, actor_id: str) -> None:
        """patches: published release id -> function(the row's data) -> the fields to change."""
        request = self.request(month, area_ids)
        target = await self.catalog.preview_month_range(self.type, request, "UPDATE", {})
        group = await self.catalog.save_month_range_draft(self.type, request, {}, target["fingerprint"], actor_id)
        try:
            members, found = {}, set()
            for member in group["members"]:
                patch = patches.get(member["sourceReleaseId"])
                if patch is not None:
                    found.add(member["sourceReleaseId"])
                members[member["record"]["release"]["releaseId"]] = {} if patch is None else patch(member["record"]["data"])
            if found != set(patches):
                raise CatalogRuntimeError("VERSION_CONFLICT", "The rows changed since the comparison.", status_code=409)
            group = await self.catalog.save_month_range_draft(self.type, request, {}, group["fingerprint"], actor_id,
                                                               group_id=group["groupId"], member_patches=members)
        except Exception:
            await self._abandon(group)
            raise
        await self._publish(group, actor_id)

    async def add(self, month: str, rows: list[dict], actor_id: str) -> None:
        """rows: [{'schemaVersion', 'draft': CatalogDraftRequest}], each for this month only."""
        request = self.request(month, {row["draft"].data["priceAreaObjectId"] for row in rows})
        group = await self.catalog.create_month_range_draft(self.type, request, rows, actor_id)
        await self._publish(group, actor_id)
