"""机制电价: one row per policy record of a province, known by its name."""
from __future__ import annotations

from decimal import Decimal

from .kinds import Column
from .province_reference import ZERO, ProvinceReference

MODELS = {"光伏": "PV", "风电": "WIND"}
PROJECTS = {"户用": "RESIDENTIAL", "工商业": "COMMERCIAL_INDUSTRIAL", "集中式": "UTILITY_SCALE"}
MODEL_NAMES = {code: name for name, code in MODELS.items()}
PROJECT_NAMES = {code: name for name, code in PROJECTS.items()}
FIXED = (("modelCode", "发电类型"), ("projectType", "项目类型"), ("effectiveFromMonth", "开始月份"))


class MechanismPrice(ProvinceReference):
    key = "mechanism-prices"
    title = "机制电价"
    page = "grid-prices"
    catalog_type, category, schema_version = "mechanism-prices", "MECHANISM_PRICE", "5.0.0"
    numbers = (("mechanismPriceCnyPerKwh", "机制电价", "元/千瓦时"), ("eligibleRatio", "机制电量比例", "0 到 1 之间，例如 0.8"),
               ("coalBenchmarkCnyPerKwh", "燃煤基准价", "元/千瓦时，仅作参考"))
    texts = (("executionYears", "执行年限", False), ("notes", "备注", False))
    integers = ("executionYears",)
    notes = ("一个省可以有多条，靠“名称”区分，名称不要重复。", "已有数据的发电类型、项目类型、开始月份不能在表格里改；要改请在页面上停用后新增。")
    blank = dict(displayName=None, modelCode=None, projectType=None, projectBatch=None, applicableCondition=None,
                 mechanismPriceCnyPerKwh=None, marketReferenceCnyPerKwh=None, eligibleRatio=None, eligibleLimitKwh=None,
                 currency="CNY", taxIncluded=None, executionYears=None, executionStartRule=None, coalBenchmarkCnyPerKwh=None, notes=None)
    columns = (
        Column("province", "省", identity=True, required=True),
        Column("displayName", "名称", identity=True, required=True, note="同一个省内不要重复。"),
        Column("modelCode", "发电类型", required=True, note="光伏 或 风电"),
        Column("projectType", "项目类型", required=True, note="户用、工商业 或 集中式"),
        Column("effectiveFromMonth", "开始月份", kind="month", required=True, note="从这个月起使用，例如 2026-03。"),
        Column("effectiveToMonthExclusive", "结束月份", kind="month", note="到这个月之前有效；一直有效就留空。"),
        Column("mechanismPriceCnyPerKwh", "机制电价", kind="number", minimum=ZERO, note="元/千瓦时"),
        Column("eligibleRatio", "机制电量比例", kind="number", minimum=ZERO, note="0 到 1 之间，例如 0.8"),
        Column("executionYears", "执行年限", note="年，整数"),
        Column("coalBenchmarkCnyPerKwh", "燃煤基准价", kind="number", minimum=ZERO, note="元/千瓦时，仅作参考"),
        Column("notes", "备注"),
    )

    def values_of(self, record, province):
        data = record["data"]
        values = super().values_of(record, province)
        values.update(modelCode=MODEL_NAMES.get(data.get("modelCode"), ""), projectType=PROJECT_NAMES.get(data.get("projectType"), ""),
                      effectiveToMonthExclusive=data.get("effectiveToMonthExclusive") or "")
        return values

    async def checker(self, parameters):
        known = await self._provinces()
        existing = {(row["values"]["province"], row["values"]["displayName"]): row["values"] for row in await self.current(parameters)}

        def check(values):
            if values["province"] not in known:
                return f"找不到“{values['province']}”，请与下载表格里的省份名称保持一致"
            if values.get("modelCode") not in MODELS:
                return "“发电类型”请填 光伏 或 风电"
            if values.get("projectType") not in PROJECTS:
                return "“项目类型”请填 户用、工商业 或 集中式"
            before = existing.get((values["province"], values["displayName"]))
            if before is not None:
                for field, header in FIXED:
                    if values[field] != before[field]:
                        return f"已有数据的“{header}”不能在表格里改。要改请在页面上停用这条后新增"
            end = values.get("effectiveToMonthExclusive")
            if end and end <= values["effectiveFromMonth"]:
                return "“结束月份”必须晚于“开始月份”"
            if values.get("eligibleRatio") and Decimal(values["eligibleRatio"]) > 1:
                return "“机制电量比例”不能大于 1"
            years = values.get("executionYears")
            if years and not (years.isdigit() and int(years) >= 1):
                return "“执行年限”请填整数年，例如 12"
            return None
        return check

    def data_of(self, values, base, before):
        translated = {**values, "modelCode": MODELS.get(values.get("modelCode"), values.get("modelCode")),
                      "projectType": PROJECTS.get(values.get("projectType"), values.get("projectType"))}
        earlier = {**before, **({"modelCode": MODELS.get(before["modelCode"], "")} if "modelCode" in before else {}),
                   **({"projectType": PROJECTS.get(before["projectType"], "")} if "projectType" in before else {})}
        data = super().data_of(translated, base, earlier)
        # Records written before regions could be listed apply to their own province.
        if not data.get("applicableRegionObjectIds"):
            data["applicableRegionObjectIds"] = [str(data["regionObjectId"])]
        for field in ("projectBatch", "applicableCondition", "marketReferenceCnyPerKwh", "eligibleLimitKwh", "notes"):
            data.setdefault(field, None)
        return data
