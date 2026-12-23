"""Reference values kept per province and start month: carbon factors and storage revenue."""
from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

from ..catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from .kinds import Column, ImportError_, Kind, number_text

ZERO = Decimal(0)


class ProvinceReference(Kind):
    """Rows are (province, start month). A changed row becomes the next version of the same record."""
    catalog_type: str
    category: str
    schema_version: str
    numbers: tuple[tuple[str, str, str], ...]       # field, header, note
    texts: tuple[tuple[str, str, bool], ...] = ()   # field, header, required
    integers: tuple[str, ...] = ()
    blank: dict                                    # the other stored fields of a new record
    closes_previous = False                        # True when publishing does not end the earlier record by itself
    unknown = None

    def __init_subclass__(cls):
        if not hasattr(cls, "numbers") or "columns" in cls.__dict__:
            return
        cls.columns = (
            Column("province", "省", identity=True, required=True),
            Column("effectiveFromMonth", "开始月份", kind="month", identity=True, required=True, note="从这个月起使用，例如 2026-01。"),
            Column("displayName", "名称", required=True),
            *(Column(field, header, kind="number", minimum=ZERO, note=note) for field, header, note in cls.numbers),
            *(Column(field, header, required=required) for field, header, required in cls.texts),
        )

    def __init__(self, catalog, *, country_code: str = "CN"):
        self.catalog, self.country_code = catalog, country_code

    async def _provinces(self) -> dict[str, str]:
        """name -> region id, as published now."""
        geo = await self.catalog.list_published_geo_options(self.country_code, "0001-01-01T00:00:00Z", metadata_only=True)
        return {region["displayName"]: region["regionObjectId"] for region in geo["regions"] if region["level"] == "PROVINCE"}

    def values_of(self, record: dict, province: str) -> dict[str, str]:
        data = record["data"]
        values = {"province": province, "effectiveFromMonth": data["effectiveFromMonth"], "displayName": data.get("displayName") or ""}
        for field, _, _ in self.numbers:
            values[field] = number_text(data.get(field))
        for field, _, _ in self.texts:
            values[field] = "" if data.get(field) is None else str(data[field]).strip()
        return values

    async def current(self, parameters):
        names = {identity: name for name, identity in (await self._provinces()).items()}
        latest: dict[str, dict] = {}
        for record in await self.catalog.repository.list(self.catalog_type):
            release = record["release"]
            if release["status"] not in ("PUBLISHED", "INACTIVE") or release["scopeType"] != "GLOBAL" or release.get("ownerOemId"):
                continue
            if release["objectId"] not in latest or release["version"] > latest[release["objectId"]]["release"]["version"]:
                latest[release["objectId"]] = record
        rows = []
        for record in latest.values():
            name = names.get(record["data"].get("regionObjectId"))
            if name is None or record["data"].get("countryCode") != self.country_code:
                continue
            stopped = record["release"]["status"] != "PUBLISHED" or record["release"].get("stoppedFromMonth") is not None
            rows.append({"values": self.values_of(record, name), "ref": record["release"]["releaseId"],
                         **({"blocked": "这条数据已停用，请先在页面上处理"} if stopped else {})})
        return rows

    async def checker(self, parameters):
        known = await self._provinces()
        starts: dict[str, set[str]] = {}
        for row in await self.current(parameters):
            starts.setdefault(row["values"]["province"], set()).add(row["values"]["effectiveFromMonth"])

        def check(values):
            if values["province"] not in known:
                return f"找不到“{values['province']}”，请与下载表格里的省份名称保持一致"
            existing = starts.get(values["province"], set())
            month = values["effectiveFromMonth"]
            if month not in existing and any(start > month for start in existing):
                return f"这个省已有从 {max(existing)} 开始的数据，不能再添加更早的开始月份。要改数值请直接修改已有的行"
            for field in self.integers:
                if values.get(field) and not values[field].isdigit():
                    return "年份请填 4 位数字，例如 2023"
            return self.problem(values)
        return check

    def problem(self, values: dict[str, str]) -> str | None:
        return None

    def data_of(self, values: dict[str, str], base: dict, before: dict[str, str]) -> dict:
        """The stored record: only fields whose value changed are rewritten."""
        data = dict(base)
        for field, after in values.items():
            if field in ("province", "effectiveFromMonth") or before.get(field, "") == after:
                continue
            data[field] = (int(after) if field in self.integers else after) if after else None
        return data

    def envelope(self, month: str) -> dict:
        return dict(validFrom=f"{month}-01T00:00:00Z", validTo=None)

    async def apply(self, parameters, added, changed, *, source, actor_id):
        provinces = await self._provinces()
        records = {record["release"]["releaseId"]: record for record in await self.catalog.repository.list(self.catalog_type)}
        plans = []
        for row in changed:
            record = records.get(row["ref"])
            if record is None:
                raise ImportError_("VERSION_CONFLICT", "导入过程中数据被别人改过，本次没有发布。请重新上传。", 409)
            plans.append((record["release"]["objectId"], row["values"], self.data_of(row["values"], record["data"], row["before"])))
        for row in added:
            values = row["values"]
            if self.closes_previous:
                # The record in force until now ends where the new one starts, so a month never has two answers.
                region, month = provinces[values["province"]], values["effectiveFromMonth"]
                newest: dict[str, dict] = {}
                for record in records.values():
                    release = record["release"]
                    if release["status"] == "PUBLISHED" and (release["objectId"] not in newest
                            or release["version"] > newest[release["objectId"]]["release"]["version"]):
                        newest[release["objectId"]] = record
                for record in newest.values():
                    data = record["data"]
                    end = data.get("effectiveToMonthExclusive")
                    if str(data.get("regionObjectId")) == region and data["effectiveFromMonth"] < month and (end is None or end > month):
                        plans.append((record["release"]["objectId"], {**values, "effectiveFromMonth": data["effectiveFromMonth"]},
                                      {**data, "effectiveToMonthExclusive": month}))
            base = {**self.blank, "countryCode": self.country_code, "regionObjectId": provinces[values["province"]],
                    "effectiveFromMonth": values["effectiveFromMonth"], "effectiveToMonthExclusive": None}
            plans.append((None, values, self.data_of(values, base, {})))
        done = 0
        for object_id, values, data in plans:
            month = data["effectiveFromMonth"]
            try:
                draft = await self.catalog.create_draft(self.catalog_type, CatalogDraftRequest.model_validate(dict(
                    categoryCode=self.category, objectId=object_id, scopeType="GLOBAL", ownerOemId=None,
                    **self.envelope(month),
                    sourceRefs=[dict(sourceId=str(uuid4()), sourceTypeCode="ADMIN_CONFIRMED", locator=source)], data=data,
                    **({"countryCode": self.country_code} if self.category == "STORAGE_REVENUE_REFERENCE" else {}))),
                    actor_id, schema_version=self.schema_version)
                await self.catalog.publish(self.catalog_type, draft["release"]["releaseId"], actor_id)
            except CatalogRuntimeError as error:
                issue = next((item.message for item in error.issues if any("\u4e00" <= ch <= "\u9fff" for ch in item.message)), None)
                where = f"{values['province']} {month}" + (f"（前 {done} 行已发布）" if done else "")
                raise ImportError_(error.code, f"{where}：{issue or '这一行没有通过检查，本行及之后的行没有发布。请核对后重新上传'}",
                                   409 if error.status_code == 409 else 422) from error
            done += 1


class ProvinceCarbon(ProvinceReference):
    key = "province-carbon"
    title = "省级碳排放因子"
    page = "carbon"
    catalog_type, category, schema_version = "province-carbon-references", "PROVINCE_CARBON_REFERENCE", "2.0.0"
    numbers = (("emissionFactorKgCo2PerKwh", "碳排放因子", "千克二氧化碳/千瓦时"),)
    texts = (("factorYear", "因子年份", False), ("factorSource", "因子来源", True))
    integers = ("factorYear",)
    closes_previous = True
    notes = ("碳价按全国碳市场每月成交价自动取用，不在这张表里填写。",)
    blank = dict(displayName=None, emissionFactorKgCo2PerKwh=None, priceCnyPerTonne=None, factorSource=None, priceSource=None,
                 factorUnit="kgCO2/kWh", priceUnit="CNY/tCO2", factorYear=None, priceSourceMode="NATIONAL_CEA_MONTHLY")

    def problem(self, values):
        return "请填写“碳排放因子”" if "emissionFactorKgCo2PerKwh" in values and not values["emissionFactorKgCo2PerKwh"] else None


class StorageRevenue(ProvinceReference):
    key = "storage-revenue"
    title = "独立储能收益参考"
    page = "carbon"
    catalog_type, category, schema_version = "storage-revenue-references", "STORAGE_REVENUE_REFERENCE", "1.0.0"
    numbers = (("capacityPriceCnyPerKwYear", "容量电价", "元/千瓦·年"), ("peakReferenceDurationHours", "调峰参考时长", "小时，必须大于 0"),
               ("leasePriceCnyPerKwhYear", "容量租赁价", "元/千瓦时·年"), ("peakServicePriceCnyPerKwh", "调峰服务价", "元/千瓦时"),
               ("frequencyMileagePriceCnyPerKw", "调频里程价", "元/千瓦"))
    notes = ("调频是否计性能、能否叠加等规则不在这张表里，请在页面上维护。",)
    blank = dict(displayName=None, projectType="UTILITY_SCALE", capacityPriceCnyPerKwYear=None, peakReferenceDurationHours=None,
                 leasePriceCnyPerKwhYear=None, peakServicePriceCnyPerKwh=None, frequencyMileagePriceCnyPerKw=None,
                 frequencyPerformanceMode=None, leasedCapacityPaymentRule=None, peakServiceResourceRule=None,
                 frequencyServiceResourceRule=None, peakServiceStackingRule=None, frequencyServiceStackingRule=None)

    def problem(self, values):
        hours = values.get("peakReferenceDurationHours")
        return "“调峰参考时长”必须大于 0" if hours and Decimal(hours) <= 0 else None

    def envelope(self, month):
        return dict(validFrom=f"{month}-01T00:00:00Z", validTo=None, businessMonth=month)
