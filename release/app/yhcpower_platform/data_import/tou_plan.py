"""分时时段, one month at a time: one line per price area, one cell per half hour."""
from __future__ import annotations

from uuid import uuid4

from ..catalog_runtime.models import CatalogDraftRequest
from ..catalog_runtime.monthly_catalog import next_month
from .kinds import Column, Kind, Parameter
from .month_range import MonthRange

TYPE = "tou-plans"
TIERS = {"SHARP": "尖", "PEAK": "峰", "FLAT": "平", "VALLEY": "谷", "DEEP_VALLEY": "深谷"}
CODES = {label: code for code, label in TIERS.items()} | {"尖峰": "SHARP", "高峰": "PEAK", "平段": "FLAT", "低谷": "VALLEY"}
SLOTS = tuple(f"{minute // 60:02d}:{minute % 60:02d}" for minute in range(0, 1440, 30))
OTHER_DAYS = "这个价区区分工作日和节假日，请在“分时时段”页面上维护"


def slot_values(periods: list[dict], month: int) -> dict[str, str] | None:
    """Half-hour cells of one month; None when the plan cannot be shown that way."""
    cells: dict[str, str] = {}
    for period in periods:
        if period["month"] != month:
            continue
        if period["dayTypeCode"] != "ALL_DAYS" or period["startMinute"] % 30 or period["endMinute"] % 30:
            return None
        for minute in range(period["startMinute"], period["endMinute"], 30):
            cells[SLOTS[minute // 30]] = TIERS[period["tierCode"]]
    return {slot: cells.get(slot, "") for slot in SLOTS}


def month_periods(values: dict[str, str], month: int, existing: list[dict]) -> list[dict]:
    """The cells joined back into periods; numbers of other months are never reused."""
    runs: list[list] = []
    for index, slot in enumerate(SLOTS):
        code = CODES[values[slot]]
        if runs and runs[-1][2] == code:
            runs[-1][1] = (index + 1) * 30
        else:
            runs.append([index * 30, (index + 1) * 30, code])
    own = sorted(period["order"] for period in existing if period["month"] == month)
    spare = max((period["order"] for period in existing), default=0)
    periods = []
    for position, (start, end, code) in enumerate(runs):
        if position < len(own):
            order = own[position]
        else:
            spare += 1
            order = spare
        periods.append(dict(month=month, dayTypeCode="ALL_DAYS", startMinute=start, endMinute=end, tierCode=code, order=order))
    return periods


class TouPlanMonth(Kind):
    key = TYPE
    title = "分时时段"
    page = "tou"
    parameters = (Parameter("month", "月份", r"[0-9]{4}-(0[1-9]|1[0-2])", "2026-09"),)
    notes = ("每个格子代表半小时，表头是开始时间。请填：尖、峰、平、谷、深谷。48 个格子都要填。",
             "只修改所选月份的时段，其他月份保持不变。",
             "使用全省时段的价区（如深圳、惠州、榆林）不需要单独填写，表格里也不会列出。")
    columns = (
        Column("area", "价区", identity=True, required=True),
        Column("displayName", "方案名称"),
        *(Column(slot, slot, required=True) for slot in SLOTS),
    )

    def __init__(self, catalog, areas, *, country_code: str = "CN"):
        self.catalog = catalog
        self.months = MonthRange(catalog, areas, TYPE, country_code)

    async def _shared(self) -> dict[str, str]:
        """Areas that take another area's periods."""
        keys = await self.catalog.repository.month_range_keys(TYPE, self.months.country_code)
        return {area: source for area, source in (keys.get("touSources") or {}).items() if area != source}

    async def checker(self, parameters):
        month = parameters["month"]
        areas = await self.months.areas_of(month)
        shared = await self._shared()
        planned = {record["data"]["priceAreaObjectId"] for record in await self.months.records(month)}

        def check(values):
            area = areas.get(values["area"])
            if area is None:
                return f"价区“{values['area']}”在这个月份不存在，请与下载表格里的名称保持一致"
            if area["object_id"] in shared:
                return "这个价区使用所在省的分时时段，不需要单独填写，请删除这一行"
            wrong = [slot for slot in SLOTS if values.get(slot, "") not in CODES]
            if wrong:
                return f"{wrong[0]} 等 {len(wrong)} 个时间格没有填或填的不是“尖、峰、平、谷、深谷”"
            if not values.get("displayName") and ("displayName" in values or area["object_id"] not in planned):
                return "请填写“方案名称”"
            return None
        return check

    async def current(self, parameters):
        month = parameters["month"]
        names = {area["object_id"]: name for name, area in (await self.months.areas_of(month)).items()}
        rows = []
        for record in await self.months.records(month):
            name = names.get(record["data"]["priceAreaObjectId"])
            if name is None:
                continue
            slots = slot_values(record["data"]["periods"], int(month[5:]))
            blocked = ("这个价区的分时时段已停用，请先在页面上恢复" if self.months.stopped(record, month)
                       else OTHER_DAYS if slots is None else None)
            rows.append({"values": {"area": name, "displayName": record["data"].get("displayName") or "", **(slots or {})},
                         "ref": record["release"]["releaseId"], **({"blocked": blocked} if blocked else {})})
        return rows

    async def apply(self, parameters, added, changed, *, source, actor_id):
        month = parameters["month"]
        number = int(month[5:])
        areas = await self.months.areas_of(month)

        def patch_of(row):
            def patch(data):
                result = {}
                if any(row["before"].get(slot) != row["values"][slot] for slot in SLOTS):
                    result["periods"] = month_periods(row["values"], number, data["periods"])
                name = row["values"].get("displayName")
                if name and name != row["before"].get("displayName"):
                    result["displayName"] = name
                return result
            return patch

        if changed:
            await self.months.write(self.months.change(
                month, {areas[row["values"]["area"]]["object_id"] for row in changed},
                {row["ref"]: patch_of(row) for row in changed}, actor_id))
        if added:
            rows = []
            for row in added:
                values, area = row["values"], areas[row["values"]["area"]]
                rows.append(dict(schemaVersion="3.0.0", draft=CatalogDraftRequest.model_validate(dict(
                    categoryCode="TOU_PLAN", objectId=None, scopeType="GLOBAL", ownerOemId=None,
                    validFrom=f"{month}-01T00:00:00Z", validTo=None, businessMonth=month, businessEndMonth=next_month(month),
                    sourceRefs=[dict(sourceId=str(uuid4()), sourceTypeCode="ADMIN_CONFIRMED", locator=source)],
                    data=dict(priceAreaObjectId=area["object_id"], priceAreaReleaseId=area["release_id"],
                              displayName=values["displayName"], applicableCities=[], applicableUserCategories=[],
                              applicableUserTypes=[], periods=month_periods(values, number, []))))))
            await self.months.write(self.months.add(month, rows, actor_id))
