from __future__ import annotations

from datetime import date
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, field_validator, model_validator

from ..account_access.models import OEM, REGISTERED, TEAM_OEM, TIERS, VISITOR
from . import regions

MODULE = "energy-map"
CONTENTS = {"LINE": "输电线路", "STATION": "变电站", "PLANT": "发电站", "STORAGE": "储能", "LOAD": "负荷"}
# There is no nuclear power here on purpose: a public map may not show where such a plant is, nor may its data hold it. FIGURES has its size by region.
KINDS = {
    "LINE": {"LINE": "输电线路"}, "STATION": {"STATION": "变电站"},
    "PLANT": {"COAL": "火电", "GAS": "燃气发电", "HYDRO": "水电", "WIND": "风电", "SOLAR": "集中式光伏", "CI_SOLAR": "工商业分布式光伏",
              "BIOMASS": "生物质发电", "WASTE": "垃圾发电", "OTHER": "其他发电"},
    "STORAGE": {"GRID_STORAGE": "集中式储能", "CI_STORAGE": "工商业储能"},
    "LOAD": {"CI_LOAD": "工商业用电户", "CHARGER": "充电站"},
}
STATUSES = {"RUNNING": "运行", "BUILDING": "在建", "PLANNED": "规划", "STOPPED": "停运"}
LICENCES = {"PUBLIC": "公开来源", "OPEN_LINES": "开放线路", "USER": "用户贡献", "PARTNER": "合作方提供"}
RELIABILITIES = {"CHECKED": "已核对", "SOURCE": "来自来源，未核对", "ESTIMATE": "估计"}
FIGURES = {"PV_CI_KW": "工商业分布式光伏装机（kW）", "PV_HOME_COUNT": "户用光伏户数（户）", "PV_HOME_KW": "户用光伏装机（kW）",
           "WIND_DISTRIBUTED_KW": "分散式风电装机（kW）", "STORAGE_HOME_KWH": "户用储能容量（kWh）", "POPULATION": "常住人口（人）",
           "POWER_USE_KWH": "全年用电量（kWh）", "HOME_USE_KWH": "全年居民用电量（kWh）", "CHARGER_COUNT": "充电桩数量（个）", "NUCLEAR_KW": "核电在运装机（kW）", "NUCLEAR_PLANNED_KW": "核电在建和已核准装机（kW）"}
NUCLEAR = ("NUCLEAR_KW", "NUCLEAR_PLANNED_KW")
CATEGORIES = {"MAKING": "设备制造", "INVESTING": "开发和投资", "BUILDING": "设计和施工", "SERVICE": "运行服务"}
FORBIDDEN = re.compile(r"核电|核能|核岛|nuclear|军用|军事|部队|营区|武警|弹药", re.I)
SIZED = ("STORAGE", "LOAD")
# How much one kind of user sees, from least to most.
VIEWS = {"TOTALS": 0, "BACKBONE": 1, "FULL": 2}
FILES_A_DAY, DETAILS_A_DAY = 400, 300

Content = Literal["LINE", "STATION", "PLANT", "STORAGE", "LOAD"]
View = Literal["TOTALS", "BACKBONE", "FULL"]
Province = Annotated[str, Field(pattern=r"^[0-9]{2}0000$")]
Code = Annotated[str, Field(pattern=r"^[0-9]{6}$")]


class EnergyMapError(Exception):
    """`message`: for the person at the screen."""

    def __init__(self, code: str, status: int = 422, message: str = ""):
        super().__init__(code)
        self.code, self.status, self.message = code, status, message


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def tidy(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", text)).strip()


def clean(text: str) -> str:
    text = tidy(text)
    if FORBIDDEN.search(text):
        raise ValueError("地图上不能放核电和军事设施")
    return text


class Item(Strict):
    """One thing on the map, as it is entered, imported and kept."""
    content: Content
    kind: str
    name: Annotated[str, Field(max_length=80)] = ""
    region: Code
    alsoIn: Annotated[list[Province], Field(max_length=12)] = []
    # Thousandths of a degree in WGS 84. More is neither asked for nor kept.
    x: Annotated[StrictInt, Field(ge=70000, le=140000)] | None = None
    y: Annotated[StrictInt, Field(ge=3000, le=56000)] | None = None
    shape: Annotated[list[StrictInt], Field(min_length=4, max_length=20000)] | None = None
    exact: bool = True
    voltageKv: Annotated[StrictInt, Field(ge=1, le=1200)] | None = None
    powerKw: Annotated[float, Field(ge=0, le=1e9, allow_inf_nan=False)] | None = None
    energyKwh: Annotated[float, Field(ge=0, le=1e11, allow_inf_nan=False)] | None = None
    status: Literal["RUNNING", "BUILDING", "PLANNED", "STOPPED"] = "RUNNING"
    startYear: Annotated[StrictInt, Field(ge=1880, le=2100)] | None = None
    remark: Annotated[str, Field(max_length=200)] = ""
    source: Annotated[str, Field(min_length=1, max_length=120)]
    sourceDate: date | None = None
    licence: Literal["PUBLIC", "OPEN_LINES", "USER", "PARTNER"]
    reliability: Literal["CHECKED", "SOURCE", "ESTIMATE"] = "SOURCE"
    shown: bool = True

    @field_validator("name", "remark", "source")
    @classmethod
    def words(cls, value):
        return clean(value)

    @model_validator(mode="after")
    def fits(self):
        if self.kind not in KINDS[self.content]:
            raise ValueError("类型和内容不一致")
        if self.region not in regions.regions():
            raise ValueError("没有找到这个地区")
        if self.content == "LINE":
            if self.shape is None or len(self.shape) % 2 or self.x is not None or self.y is not None:
                raise ValueError("线路的走向不完整")
            if any(not 70000 <= value <= 140000 for value in self.shape[::2]) or any(not 3000 <= value <= 56000 for value in self.shape[1::2]):
                raise ValueError("线路的位置不在国内")
        elif self.shape is not None:
            raise ValueError("只有线路才有走向")
        elif self.x is None or self.y is None:
            center = next(region.center for code in reversed([part for part in regions.path(self.region) if part])
                          if (region := regions.regions()[code]).center)
            self.x, self.y, self.exact = round(center[0] * 1000), round(center[1] * 1000), False
        elif not regions.inside(self.region, self.x, self.y):
            raise ValueError(f"经纬度不在{regions.full_name(self.region)}")
        if self.content in ("LINE", "STATION") and self.voltageKv is None:
            raise ValueError("没有填写电压等级")
        if (self.powerKw is not None or self.energyKwh is not None) and self.content not in SIZED and self.kind != "CI_SOLAR":
            raise ValueError("变电站和电厂的容量不能放在地图上，请留空")
        return self


class Figure(Strict):
    """One total of a region."""
    region: Code
    figure: str
    value: Annotated[float, Field(ge=0, le=1e15, allow_inf_nan=False)]
    asOf: date
    source: Annotated[str, Field(min_length=1, max_length=120)]
    licence: Literal["PUBLIC", "USER", "PARTNER"] = "PUBLIC"

    @model_validator(mode="after")
    def known(self):
        if self.figure not in FIGURES or self.region not in regions.regions():
            raise ValueError("没有找到这个地区或指标")
        return self


class Company(Strict):
    """A company of the industry. Its place is only told by county."""
    fullName: Annotated[str, Field(min_length=2, max_length=120)]
    creditCode: Annotated[str, Field(pattern=r"^([0-9A-Z]{18})?$")] = ""
    category: Literal["MAKING", "INVESTING", "BUILDING", "SERVICE"]
    products: Annotated[str, Field(max_length=200)] = ""
    region: Code
    serves: Annotated[list[Province], Field(max_length=40)] = []
    website: Annotated[str, Field(max_length=200, pattern=r"^(https?://[^\s\"'<>]+)?$")] = ""
    phone: Annotated[str, Field(max_length=40, pattern=r"^[0-9+()（）、 ,，转-]*$")] = ""
    source: Annotated[str, Field(min_length=1, max_length=120)]
    sourceDate: date | None = None
    licence: Literal["PUBLIC", "USER", "PARTNER"] = "PUBLIC"
    checked: bool = False
    shown: bool = True

    @field_validator("fullName", "products", "source")
    @classmethod
    def words(cls, value):
        return tidy(value)

    @field_validator("creditCode", mode="before")
    @classmethod
    def capitals(cls, value):
        return value.strip().upper() if isinstance(value, str) else value

    @model_validator(mode="after")
    def fits(self):
        if any(code not in regions.regions() for code in (self.region, *self.serves)):
            raise ValueError("没有找到这个地区")
        if re.search(r"(?<!\d)1[3-9]\d{9}(?!\d)", re.sub(r"[ -]", "", self.phone)):
            raise ValueError("不能填写个人手机号，请填公司公开的电话")
        self.serves = sorted(set(self.serves))
        return self


class Levels(Strict):
    VISITOR: View
    REGISTERED: View
    OEM: View
    TEAM_OEM: View

    @model_validator(mode="after")
    def ordered(self):
        value = {tier: VIEWS[getattr(self, tier)] for tier in TIERS}
        if not value[VISITOR] <= value[REGISTERED] <= min(value[OEM], value[TEAM_OEM]):
            raise ValueError("权限不能越高级越少")
        return self


class MapSettings(Strict):
    exampleProvince: Province
    backboneKv: Literal[330, 500, 750]
    levels: Levels
    # Off: cities and counties say nothing about nuclear power, only the provinces do.
    localNuclear: StrictBool = True

    @model_validator(mode="after")
    def known(self):
        if self.exampleProvince not in regions.regions():
            raise ValueError("没有找到这个省份")
        return self


class SaveSettings(Strict):
    expectedRevision: StrictInt
    content: MapSettings


class ApplyBatch(Strict):
    # Rows that lie beside something that is there already are only taken when somebody says so.
    withNear: bool = False


class Find(Strict):
    content: Content
    kind: Annotated[str, Field(pattern=r"^[A-Z_]{0,20}$")] = ""
    region: Annotated[str, Field(pattern=r"^([0-9]{6})?$")] = ""
    voltageKv: Annotated[int, Field(ge=1, le=1200)] | None = None
    search: Annotated[str, Field(max_length=80)] = ""
    state: Literal["", "HIDDEN", "ROUGH", "CHANGED"] = ""
    page: Annotated[int, Field(ge=1, le=100000)] = 1


class FindCompany(Strict):
    category: Literal["", "MAKING", "INVESTING", "BUILDING", "SERVICE"] = ""
    region: Annotated[str, Field(pattern=r"^([0-9]{6})?$")] = ""
    search: Annotated[str, Field(max_length=80)] = ""
    state: Literal["", "HIDDEN", "UNCHECKED", "CHANGED"] = ""
    page: Annotated[int, Field(ge=1, le=100000)] = 1


def first_problem(error) -> str:
    """The words of the first thing that is wrong, from pydantic's list."""
    found = error.errors()[0]
    if found["type"] == "value_error":
        return str(found["ctx"]["error"])
    label = {"name": "名称", "x": "经度", "y": "纬度", "voltageKv": "电压等级", "powerKw": "功率", "energyKwh": "容量", "startYear": "投运年份",
             "source": "资料来源", "sourceDate": "资料日期", "remark": "备注", "licence": "许可类别", "value": "数值", "fullName": "公司全称", "creditCode": "统一社会信用代码", "products": "主要产品", "website": "官网", "phone": "公开电话", "asOf": "资料日期"}
    return f"“{label.get(str(found['loc'][0]) if found['loc'] else '', '内容')}”填写不对"
