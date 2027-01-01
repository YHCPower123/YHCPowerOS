"""The arithmetic and the words of the hall. No database, no clock, and no ratio or price: those are typed in the admin."""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

from ..energy_map.regions import name, path, regions
from ..power_sale.rules import split
from ..settlement.rules import fee

US = "OPERATOR"   # 运营机构: our company, in every project.
# The names of the roles as they are offered in an empty rule. Ratios are not known here.
ROLES = (("FIRST_RECORD", "项目首录"), ("MATERIAL", "资料完善"), ("SURVEY", "现场勘察"), ("AERIAL", "现场航拍"), ("SIGNATORY", "授权签约人"), ("PRESALES", "售前方案设计"),
         ("CONSTRUCTION", "施工方案设计"), ("REFERRER", "推荐人"), ("CLOSER", "签约成交人"), ("FILING", "手续备案"), (US, "运营机构"))
KINDS = {"CI": "工商业光伏", "GROUND": "地面电站", "WIND": "风电", "STORAGE": "储能", "CHARGING": "充电站", "HOUSEHOLD": "户用光伏", "MIXED": "多种组合"}


def problems(content: dict) -> list[str]:
    """What is missing before a rule can be published."""
    roles, bands, found = content["roles"], content["bands"], []
    keys = [role["key"] for role in roles]
    if len(set(keys)) != len(keys) or US not in keys or len({role["name"] for role in roles}) != len(roles):
        found.append("ROLES")
    if any(role["bps"] is None for role in roles) or sum(role["bps"] or 0 for role in roles) != 10000:
        found.append("RATIOS")
    if content["fallback"] not in keys:
        found.append("FALLBACK")
    if None in (*bands["upToFen"], *bands["bps"]) or not 0 < bands["upToFen"][0] < bands["upToFen"][1]:
        found.append("BANDS")
    if not content["payDays"]:
        found.append("DAYS")
    if not all(content["account"][key] for key in ("bank", "name", "number")):
        found.append("ACCOUNT")
    return found


def fee_bps(bands: dict, brokerage: int) -> int:
    """The whole 居间费 decides about one rate; a boundary belongs to the band below it."""
    first, second = bands["upToFen"]
    return bands["bps"][0 if brokerage <= first else 1 if brokerage <= second else 2]


def shares(content: dict, brokerage: int, received: int, taken: int, amount: int, held: set[str]) -> tuple[int, list[tuple[str, str, int]]]:
    """One receipt: the platform fee, and (whose ratio, who gets it, 分). `received` and `taken` are what came in and was kept before.

    The fee is worked out on everything received, so that several receipts together give the fee of the whole."""
    cut = fee(received + amount, fee_bps(content["bands"], brokerage)) - taken
    parts = split(amount - cut, [(role["key"], role["bps"]) for role in content["roles"]])
    return cut, [(key, key if key in held or key == US else content["fallback"], fen) for key, fen in parts if fen]


def _short(value, unit: str, large: str) -> str:
    """Three figures are enough to judge the size of a project."""
    value, unit = (Decimal(value) / 1000, large) if value >= 1000 else (Decimal(value), unit)
    digits = Decimal("0.1") if value < 100 and unit == large else Decimal(1)
    return f"{value.quantize(digits, rounding=ROUND_HALF_UP).normalize():f} {unit}"


def size(pv_kw, wind_kw, storage_kwh) -> str:
    power, parts = Decimal(pv_kw) + Decimal(wind_kw), []
    if power > 0:
        parts.append(_short(power, "kW", "MW"))
    if storage_kwh > 0:
        parts.append(_short(Decimal(storage_kwh), "kWh", "MWh"))
    return " / ".join(parts)


def district(code: str | None) -> str:
    """The county of a place; a city without counties counts as one. '' when it is not known so exactly."""
    code = (code or "")[:6]
    return code if code in regions() and not any(region.parent == code for region in regions().values()) else ""


def generated(code: str, kind: str, capacity: str) -> str:
    """What a stranger reads instead of the name: 地区 + 类型 + 容量."""
    province, city, county = path(code)
    return " ".join(part for part in ((name(city) or name(province)) + name(county), KINDS[kind], capacity) if part)
