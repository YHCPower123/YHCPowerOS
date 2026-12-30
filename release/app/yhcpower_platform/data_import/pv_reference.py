"""光伏参考小时数 for provinces, cities and counties. Saved and published through the page's own service."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal

from ..database import connect as pooled_connect
from ..weather_resource.reference_hours import ReferenceHoursError
from .kinds import Column, ImportError_, Kind, Parameter, number_text

ORDER = {"PROVINCE": 0, "CITY": 1, "COUNTY": 2}
MESSAGES = {
    "WEATHER_REFERENCE_RESOURCE_MISSING": "还没有气候资料，不能设置参考值",
    "WEATHER_REFERENCE_BASELINE_MISSING": "还没有资源计算值，服务器暂时无法计算，不能设置参考值",
    "WEATHER_REFERENCE_REVISION_CHANGED": "导入过程中数据被别人改过",
    "WEATHER_REFERENCE_HOURS_INVALID": "参考小时数不符合要求",
    "WEATHER_REFERENCE_GEO_UNAVAILABLE": "行政区数据暂时读不到",
}


def latest_year_reader(database_url: str, country_code: str = "CN"):
    async def read() -> str:
        connection = await pooled_connect(database_url)
        try:
            year = await connection.fetchval("SELECT max(source_year) FROM weather_resource_current WHERE country_code=$1", country_code)
        finally:
            await connection.close()
        return "" if year is None else str(year)
    return read


def business_month() -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m")


class PvReferenceHours(Kind):
    key = "pv-reference-hours"
    title = "光伏参考小时数"
    page = "weather"
    parameters = (Parameter("year", "气候资料年份", r"(19|20|21)[0-9]{2}", "2024"),)
    notes = ("只填要设置或修改的地区，“参考小时数”留空的行不会导入。",
             "修正系数由系统按“参考小时数 ÷ 资源计算值”算出，不需要填。",
             "给省或市设置参考值时，下级市县自己设置过的值保持不变。")
    unknown = "找不到这个地区，请与下载表格里的省、市、区县名称保持一致"
    columns = (
        Column("province", "省", identity=True, required=True),
        Column("city", "市", identity=True),
        Column("county", "区县", identity=True),
        Column("hours", "参考小时数", kind="number", minimum=Decimal("0.000001")),
        Column("sourceNote", "来源说明"),
        Column("resourceHours", "资源计算值", readonly=True),
        Column("ratio", "修正系数", readonly=True),
        Column("state", "现状", readonly=True),
    )

    def __init__(self, service, *, latest_year=None, country_code: str = "CN", month=business_month):
        self.service, self.latest_year, self.country_code, self.month = service, latest_year, country_code, month

    def skip(self, values):
        return not values.get("hours")

    async def defaults(self):
        return {"year": await self.latest_year()} if self.latest_year else {}

    async def checker(self, parameters):
        def check(values):
            if Decimal(values["hours"]) > 8760:
                return "“参考小时数”不能超过 8760"
            if not values.get("sourceNote"):
                return "请填写“来源说明”，说明这个参考值的依据"
            if len(values["sourceNote"]) > 2000:
                return "“来源说明”太长，请控制在 2000 字以内"
            return None
        return check

    async def _call(self, action, where: str = ""):
        try:
            return await action
        except ReferenceHoursError as error:
            raise ImportError_(error.code, (where + "：" if where else "") + MESSAGES.get(error.code, "暂时无法处理，请稍后重试"),
                               409 if error.status == 409 else 422) from error

    async def _listings(self, year: int) -> list[dict]:
        month = self.month()
        top = await self._call(self.service.list(self.country_code, year, month))
        return [await self._call(self.service.list(self.country_code, year, month, item["regionObjectId"])) for item in top["items"]]

    async def current(self, parameters):
        rows = []
        for listing in await self._listings(int(parameters["year"])):
            items = {item["regionObjectId"]: item for item in listing["items"]}
            for item in listing["items"]:
                names, cursor = {}, item
                while cursor is not None:
                    names[cursor["level"]] = cursor["displayName"]
                    cursor = items.get(cursor.get("parentRegionObjectId"))
                own = item["sourceKind"] != "MISSING" and item["inheritedFrom"] is None and item["referenceHours"] is not None
                state = ("已设置" if own else f"沿用{item['inheritedFrom']['displayName']}" if item["inheritedFrom"]
                         else "没有气候资料" if item["resourceVersion"] is None else "未设置")
                rows.append({
                    "values": {"province": names.get("PROVINCE", ""), "city": names.get("CITY", ""), "county": names.get("COUNTY", ""),
                               "hours": number_text(item["referenceHours"]) if own else "", "sourceNote": item["sourceNote"] if own else "",
                               "resourceHours": number_text(item["resourceHours"])[:10] if item["resourceHours"] else "",
                               "ratio": number_text(item["correctionRatio"])[:8] if item["correctionRatio"] else "", "state": state},
                    "ref": {"region": item["regionObjectId"], "level": item["level"]},
                    **({"blocked": "这个地区还没有气候资料，不能设置参考值"} if item["resourceVersion"] is None else {})})
        return rows

    async def apply(self, parameters, added, changed, *, source, actor_id):
        year, month = int(parameters["year"]), self.month()
        drafts, revision = {}, None
        for listing in await self._listings(year):
            revision = listing["revision"]
            drafts.update({item["regionObjectId"]: item["draftRevision"] for item in listing["items"]})
        finished = 0
        for row in sorted(changed, key=lambda item: ORDER[item["ref"]["level"]]):
            region, values = row["ref"]["region"], row["values"]
            where = " ".join(filter(None, (values.get(f) for f in ("province", "city", "county"))))
            if finished:
                where = f"前 {finished} 个地区已发布；{where}"
            saved = await self._call(self.service.save(self.country_code, year, month, region, revision, drafts.get(region, 0),
                {"hours": values["hours"], "sourceNote": values["sourceNote"]}, actor_id), where)
            done = await self._call(self.service.publish(self.country_code, year, month, region, saved["revision"],
                saved["item"]["draftRevision"], actor_id), where)
            revision, drafts[region] = done["revision"], done["item"]["draftRevision"]
            finished += 1
