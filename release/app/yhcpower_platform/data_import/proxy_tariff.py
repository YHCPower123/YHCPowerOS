"""代理购电价, one whole month at a time. Writes go through the same month routes as the page's row editor."""
from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

from ..catalog_runtime.models import CatalogDraftRequest
from .kinds import Column, Kind, Parameter, number_text
from .month_range import MonthRange

TYPE = "proxy-tariffs"
TIERS = (("SHARP", "尖价"), ("PEAK", "峰价"), ("FLAT", "平价"), ("VALLEY", "谷价"), ("DEEP_VALLEY", "深谷价"))
COMPONENTS = (
    ("TRANSMISSION_DISTRIBUTION_FEE", "输配电费"), ("LINE_LOSS_FEE", "上网环节线损费用"), ("SYSTEM_OPERATION_FEE", "系统运行费用"),
    ("GOVERNMENT_FUND_SURCHARGE", "政府性基金及附加"), ("COAL_CAPACITY_FEE", "煤电容量费用"),
    ("PUMPED_STORAGE_CAPACITY_FEE", "抽水蓄能容量费用"), ("RENEWABLE_ENERGY_FEE", "可再生能源费用"),
    ("ANCILLARY_SERVICE_FEE", "辅助服务费用"), ("DEVIATION_FEE", "偏差费用"),
    ("CROSS_SUBSIDY_ADJUSTMENT", "交叉补贴损益调整"), ("LINE_LOSS_PURCHASE_ADJUSTMENT", "线损采购损益调整"))
AGENCY, AGENCY_COMPONENT = "agencyPurchasePriceCnyPerKwh", "AGENCY_PURCHASE_PRICE"
BASIC = (("capacityPriceCnyPerKvaMonth", "容量费用（元/千伏安·月）"), ("demandPriceCnyPerKwMonth", "需量费用（元/千瓦·月）"))
TEXTS = (("pendingAgencyPriceText", "代理购电价待选文本"), ("otherAreaMonthCategoryText", "其他区域月度分类_原名数值"))


def record_values(record: dict, area_name: str) -> dict[str, str]:
    data = record["data"]
    rates = {item["tierCode"]: item["energyPrice"] for item in data.get("rates") or ()}
    parts = {item["componentCode"]: item["energyPrice"] for item in data.get("components") or ()}
    values = {"area": area_name, "taxIncluded": "否" if data.get("taxIncluded") is False else "是"}
    for field in ("userCategory", "userType", "billingMode", "voltageLevel", *(name for name, _ in TEXTS)):
        values[field] = "" if data.get(field) is None else str(data[field]).strip()
    values[AGENCY] = number_text(data.get(AGENCY) if "sourceWorkbookSha256" in data else parts.get(AGENCY_COMPONENT))
    for code, _ in TIERS:
        values[code] = number_text(rates.get(code))
    for field, _ in BASIC:
        values[field] = number_text(data.get(field))
    for code, _ in COMPONENTS:
        values[code] = number_text(parts.get(code))
    return values


def data_patch(data: dict, before: dict[str, str], values: dict[str, str]) -> dict:
    """Only what changed, so every untouched field keeps its exact stored text."""
    patch, rates, parts = {}, [], []
    tiers, components = {code for code, _ in TIERS}, {code for code, _ in COMPONENTS}
    for field, after in values.items():
        if before.get(field, "") == after or field in ("area", "userCategory", "userType", "billingMode", "voltageLevel", "taxIncluded"):
            continue
        value = after or None
        if field in tiers:
            rates.append({"tierCode": field, "energyPrice": value})
        elif field in components:
            parts.append({"componentCode": field, "energyPrice": value})
        elif field == AGENCY and "sourceWorkbookSha256" not in data:
            parts.append({"componentCode": AGENCY_COMPONENT, "energyPrice": value})
        else:
            patch[field] = value
    if rates:
        patch["rates"] = rates
    if parts:
        patch["components"] = parts
        priced = {item["componentCode"] for item in parts if item["energyPrice"] is not None}
        pending = list(data.get("pendingComponentCodes") or ())
        if priced & set(pending):
            patch["pendingComponentCodes"] = [code for code in pending if code not in priced]
    return patch


class ProxyTariffMonth(Kind):
    key = TYPE
    title = "代理购电价"
    page = "proxy-tariffs"
    parameters = (Parameter("month", "月份", r"[0-9]{4}-(0[1-9]|1[0-2])", "2026-09"),)
    notes = ("价区名称请与下载的表格保持一致。一个文件只导入一个月份。",
             "已停用的电价不会出现在下载的表格里，也不能通过表格恢复，请在页面上操作。")
    columns = (
        Column("area", "价区", identity=True, required=True),
        Column("userCategory", "用电分类", identity=True, required=True),
        Column("userType", "代理购电类型", identity=True),
        Column("billingMode", "计价方式", identity=True),
        Column("voltageLevel", "电压等级", identity=True, required=True),
        Column("taxIncluded", "是否含税", kind="yesno", identity=True, note="填“是”或“否”，不填按“是”。"),
        Column(AGENCY, "代理购电价", kind="number", note="元/千瓦时"),
        *(Column(code, label, kind="number", note="元/千瓦时") for code, label in TIERS),
        *(Column(field, label, kind="number", minimum=Decimal(0)) for field, label in BASIC),
        *(Column(code, label, kind="number", note="元/千瓦时") for code, label in COMPONENTS),
        *(Column(field, label) for field, label in TEXTS),
    )

    def __init__(self, catalog, areas, *, country_code: str = "CN"):
        self.months = MonthRange(catalog, areas, TYPE, country_code)

    async def checker(self, parameters):
        known = set(await self.months.areas_of(parameters["month"]))

        def check(values):
            if values["area"] not in known:
                return f"价区“{values['area']}”在这个月份不存在，请与下载表格里的名称保持一致"
            if values.get(AGENCY) and values.get("pendingAgencyPriceText"):
                return "已填写代理购电价数值，请清空“代理购电价待选文本”，两者只能保留一个"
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
            rows.append({"values": record_values(record, name), "ref": record["release"]["releaseId"],
                         **({"blocked": "这条电价已停用，请先在页面上恢复，再导入修改"} if self.months.stopped(record, month) else {})})
        return rows

    async def apply(self, parameters, added, changed, *, source, actor_id):
        month = parameters["month"]
        areas = await self.months.areas_of(month)
        if changed:
            patches = {row["ref"]: (lambda data, row=row: data_patch(data, row["before"], row["values"])) for row in changed}
            await self.months.write(self.months.change(
                month, {areas[row["values"]["area"]]["object_id"] for row in changed}, patches, actor_id))
        if added:
            await self.months.write(self.months.add(month, [self._new(month, areas, row["values"], source) for row in added], actor_id))

    @staticmethod
    def _new(month, areas, values, source):
        area = areas[values["area"]]
        empty = dict(priceAreaObjectId=area["object_id"], priceAreaReleaseId=area["release_id"], city=None, gridZone=None,
            userCategory=values["userCategory"] or None, userType=values.get("userType") or None,
            voltageLevel=values["voltageLevel"] or None, billingMode=values.get("billingMode") or None, capacityBand=None,
            billingPeriod=month, touPlanReleaseId=None, currency="CNY", energyUnit="CNY/kWh",
            taxIncluded=values.get("taxIncluded") != "否", rates=[], capacityPriceCnyPerKvaMonth=None,
            demandPriceCnyPerKwMonth=None, components=[], pendingComponentCodes=[], priceComponent="TOTAL_RETAIL_TOU",
            dataStatus=None, sourceLevel=None, sourceName=None, sourceUrl=None, publishDate=None, collectDate=None)
        patch = data_patch(empty, {}, {field: text for field, text in values.items() if text})
        # The two source texts belong only to rows restored from the approved workbook.
        patch.pop("pendingAgencyPriceText", None), patch.pop("otherAreaMonthCategoryText", None)
        return dict(schemaVersion="3.0.0", draft=CatalogDraftRequest.model_validate(dict(
            categoryCode="PROXY_TARIFF", objectId=None, scopeType="GLOBAL", ownerOemId=None,
            validFrom=f"{month}-01T00:00:00Z", validTo=None, businessMonth=month,
            sourceRefs=[dict(sourceId=str(uuid4()), sourceTypeCode="ADMIN_CONFIRMED", locator=source)],
            data={**empty, **patch})))
