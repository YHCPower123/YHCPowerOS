"""What the staff upload: a spreadsheet of points, one of regional totals, or a package made from a public dataset."""
from __future__ import annotations

from datetime import date
from decimal import Decimal
import gzip
import json
import math
import re
import zlib

from pydantic import ValidationError

from ..data_import import workbook
from ..data_import.kinds import Column, ImportError_, Kind
from . import regions
from .models import CATEGORIES, FIGURES, KINDS, LICENCES, STATUSES, Company, EnergyMapError, Figure, Item, first_problem

PACKAGE = "yhc-energy-map/1"
MAX_UPLOAD, MAX_UNPACKED, MAX_ROWS = 8 * 1024 * 1024, 64 * 1024 * 1024, 60000
POINT_KINDS = {title: (content, kind) for content, kinds in KINDS.items() if content != "LINE" for kind, title in kinds.items()}
PLACE = (Column("province", "省", identity=True, required=True), Column("city", "市", identity=True), Column("county", "区县", identity=True))
ORIGIN = (Column("source", "资料来源", required=True, note="网站、文件名称或提供单位。"),
          Column("licence", "许可类别", note="、".join(title for key, title in LICENCES.items() if key != "OPEN_LINES") + "，不填按公开来源。"))


class Points(Kind):
    key, title = "points", "电站、变电站、储能和负荷"
    columns = (
        Column("kind", "类型", identity=True, required=True, note="、".join(POINT_KINDS) + "。"),
        Column("name", "名称", identity=True), *PLACE,
        Column("longitude", "经度", "number", note="保留三位小数就够，系统也只保存三位。不知道位置时经纬度都留空，按所在地区的中心显示，并标明位置不准。"),
        Column("latitude", "纬度", "number"),
        Column("system", "坐标来自", note="天地图、GPS、高德或腾讯，不填按天地图。从高德或腾讯地图复制的一定要填写，系统会换算。"),
        Column("voltage", "电压等级（kV）", "number", note="变电站必须填写。"),
        Column("power", "功率（kW）", "number", minimum=Decimal(0), note="只给储能、负荷和工商业分布式光伏填写，变电站和电厂留空。"),
        Column("energy", "容量（kWh）", "number", minimum=Decimal(0), note="储能填写。"),
        Column("status", "状态", note="、".join(STATUSES.values()) + "，不填按运行。"),
        Column("year", "投运年份", "number"), *ORIGIN, Column("date", "资料日期", note="例如 2026-01-31。"), Column("remark", "备注"))
    notes = ("不要填写核电站和军事设施，系统不会接收。核电装机请在“地区合计”表格里按省、市、区县填写。",)


class Totals(Kind):
    key, title = "figures", "地区合计"
    columns = (*PLACE, *(Column(key, title, "number", minimum=Decimal(0)) for key, title in FIGURES.items()),
               Column("date", "资料日期", required=True, note="例如 2026-01-31。"), *ORIGIN)
    notes = ("一行是一个省、市或区县，只填有数据的列。",)


class Companies(Kind):
    key, title = "companies", "产业链公司"
    columns = (
        Column("fullName", "公司全称", identity=True, required=True), Column("creditCode", "统一社会信用代码", identity=True, note="18 位。用来认出同一家公司，尽量填写。"),
        Column("category", "分类", required=True, note="、".join(CATEGORIES.values()) + "。"), Column("products", "主要产品和服务", note="例如：逆变器、储能柜。"), *PLACE,
        Column("serves", "服务省份", note="几个省份用顿号隔开，不填表示全国。"), Column("website", "官网", note="以 https:// 或 http:// 开头。"),
        Column("phone", "公开电话", note="只填公司公开的电话，不要填写个人手机号。"), *ORIGIN, Column("date", "资料日期", note="例如 2026-01-31。"),
        Column("checked", "资料已核对", note="已经对照国家企业信用信息公示系统和官网核对过的填“是”。没有核对的不会给用户看。"))
    notes = ("公司在地图上只显示到区县。",)


# In the order in which an upload is tried: the totals ask for the fewest columns, so they come last.
SHEETS = {"points": Points(), "companies": Companies(), "figures": Totals()}


def _shift(x: float, y: float) -> tuple[float, float]:
    u, v = x - 105, y - 35
    wave = lambda k: math.sin(k * math.pi)
    both = (20 * wave(6 * u) + 20 * wave(2 * u)) * 2 / 3
    north = -100 + 2 * u + 3 * v + .2 * v * v + .1 * u * v + .2 * math.sqrt(abs(u)) + both + (20 * wave(v) + 40 * wave(v / 3)) * 2 / 3 + (160 * wave(v / 12) + 320 * wave(v / 30)) * 2 / 3
    east = 300 + u + 2 * v + .1 * u * u + .1 * u * v + .1 * math.sqrt(abs(u)) + both + (20 * wave(u) + 40 * wave(u / 3)) * 2 / 3 + (150 * wave(u / 12) + 300 * wave(u / 30)) * 2 / 3
    a, ee, s = 6378245, 0.006693421622965943, math.sin(math.radians(y))
    magic = 1 - ee * s * s
    return east / math.radians(a / math.sqrt(magic) * math.cos(math.radians(y))), north / math.radians(a * (1 - ee) / (magic * math.sqrt(magic)))


def from_gcj02(x: float, y: float) -> tuple[float, float]:
    """高德 and 腾讯 maps to WGS 84; the same formula as packages/ui-components/src/map/coordinates.ts."""
    at = x, y
    for _ in range(4):
        dx, dy = _shift(*at)
        at = x - dx, y - dy
    return at


def _whole(text: str) -> int | None:
    return round(float(text)) if text else None


def _choice(names: dict[str, str], text: str, label: str, usual: str) -> str:
    if not text:
        return usual
    found = next((key for key, title in names.items() if title == text), None)
    if found is None:
        raise ValueError(f"“{label}”没有“{text}”这一项，请填" + "、".join(names.values()))
    return found


def _day(text: str) -> date | None:
    try:
        return date.fromisoformat(text[:10].replace("/", "-").replace(".", "-")) if text else None
    except ValueError:
        raise ValueError("“资料日期”请填成 2026-01-31 这样") from None


def point(values: dict[str, str]) -> Item:
    if values["kind"] not in POINT_KINDS:
        raise ValueError(f"没有“{values['kind']}”这个类型，请填" + "、".join(POINT_KINDS))
    content, kind = POINT_KINDS[values["kind"]]
    x, y = values.get("longitude", ""), values.get("latitude", "")
    if bool(x) != bool(y):
        raise ValueError("经度和纬度要一起填写")
    at = (float(x), float(y)) if x else None
    system = values.get("system", "")
    if system not in ("", "天地图", "GPS", "高德", "腾讯"):
        raise ValueError(f"“坐标来自”没有“{system}”，请填天地图、GPS、高德或腾讯")
    if at and system in ("高德", "腾讯"):
        at = from_gcj02(*at)
    return Item(content=content, kind=kind, name=values.get("name", ""), region=regions.locate(values["province"], values.get("city", ""), values.get("county", "")),
                x=round(at[0] * 1000) if at else None, y=round(at[1] * 1000) if at else None, voltageKv=_whole(values.get("voltage", "")),
                powerKw=float(values["power"]) if values.get("power") else None, energyKwh=float(values["energy"]) if values.get("energy") else None,
                status=_choice(STATUSES, values.get("status", ""), "状态", "RUNNING"), startYear=_whole(values.get("year", "")), remark=values.get("remark", ""),
                source=values["source"], sourceDate=_day(values.get("date", "")), licence=_choice(LICENCES, values.get("licence", ""), "许可类别", "PUBLIC"))


def totals(values: dict[str, str]) -> list[Figure]:
    region = regions.locate(values["province"], values.get("city", ""), values.get("county", ""))
    found = [Figure(region=region, figure=key, value=float(values[key]), asOf=_day(values["date"]), source=values["source"],
                    licence=_choice(LICENCES, values.get("licence", ""), "许可类别", "PUBLIC")) for key in FIGURES if values.get(key)]
    if not found:
        raise ValueError("这一行没有填写任何数据")
    return found


def company(values: dict[str, str]) -> Company:
    if values.get("checked", "") not in ("", "是", "否"):
        raise ValueError("“资料已核对”请填是或否")
    serves = [regions.locate(part) for part in re.split(r"[、，,;；\s]+", values.get("serves", "")) if part and part != "全国"]
    return Company(fullName=values["fullName"], creditCode=values.get("creditCode", ""), category=_choice(CATEGORIES, values["category"], "分类", ""),
                   products=values.get("products", ""), region=regions.locate(values["province"], values.get("city", ""), values.get("county", "")), serves=serves,
                   website=values.get("website", ""), phone=values.get("phone", ""), source=values["source"], sourceDate=_day(values.get("date", "")),
                   licence=_choice(LICENCES, values.get("licence", ""), "许可类别", "PUBLIC"), checked=values.get("checked") == "是")


def _told(error: Exception) -> str:
    return first_problem(error) if isinstance(error, ValidationError) else str(error)


def read_sheet(raw: bytes) -> list[dict]:
    """Which of the sheets it is shows in its header."""
    for kind in SHEETS:
        try:
            rows = workbook.read(SHEETS[kind], raw)
            break
        except ImportError_ as error:
            if error.code != "IMPORT_HEADER_MISMATCH" or kind == list(SHEETS)[-1]:
                raise EnergyMapError(error.code, error.status, error.message) from None
    result = []
    for row in rows:
        values, line = row["values"], row["line"]
        shown = {"name": values.get("name") or values.get("fullName") or "".join(values.get(key, "") for key in ("province", "city", "county"))}
        try:
            if "error" in row:
                raise ValueError(row["error"])
            entries = [("item", point(values))] if kind == "points" else [("company", company(values))] if kind == "companies" else [("figure", figure) for figure in totals(values)]
        except ValueError as error:     # pydantic's own error is one too
            result.append({"line": line, "problem": _told(error), "shown": shown})
            continue
        result += [{"line": line, what: entry} for what, entry in entries]
    return result


def read_package(raw: bytes) -> list[dict]:
    try:
        if raw[:2] == b"\x1f\x8b":
            unpack = zlib.decompressobj(31)
            raw = unpack.decompress(raw, MAX_UNPACKED)
            if not unpack.eof:
                raise EnergyMapError("ENERGY_MAP_FILE_TOO_LARGE", 413, "文件展开后太大，请分成几个文件。")
        value = json.loads(raw)
        records = value["records"]
        if value["format"] != PACKAGE or not isinstance(records, list):
            raise ValueError
    except (ValueError, KeyError, TypeError, zlib.error, gzip.BadGzipFile, RecursionError):
        raise EnergyMapError("ENERGY_MAP_FILE_INVALID", 422, "这个文件打不开。请上传本页下载的 Excel 表格，或者整理好的地图数据包。") from None
    if len(records) > MAX_ROWS:
        raise EnergyMapError("ENERGY_MAP_TOO_MANY_ROWS", 422, f"一次最多导入 {MAX_ROWS} 条，请分成几个文件。")
    common = {key: value[key] for key in ("source", "sourceDate", "licence") if key in value}
    result = []
    for line, record in enumerate(records, 1):
        try:
            if not isinstance(record, dict):
                raise ValueError("这一条的格式不对")
            record = {**common, **record}
            if "figure" in record:
                entry = {"figure": Figure.model_validate(record)}
            else:
                key = record.pop("key", None)
                if key is not None and not (isinstance(key, str) and 1 <= len(key) <= 80):
                    raise ValueError("来源编号不对")
                entry = {"item": Item.model_validate(record), "key": key}
        except ValueError as error:
            result.append({"line": line, "problem": _told(error), "shown": {"name": str(record.get("name", ""))[:80] if isinstance(record, dict) else ""}})
            continue
        result.append({"line": line, **entry})
    return result


def read(raw: bytes) -> list[dict]:
    rows = read_sheet(raw) if raw[:2] == b"PK" else read_package(raw)
    if not rows:
        raise EnergyMapError("ENERGY_MAP_FILE_EMPTY", 422, "文件里没有可以导入的内容。")
    return rows


def template(kind: str) -> tuple[str, bytes]:
    sheet = SHEETS[kind]
    return f"电力地图-{sheet.title}.xlsx", workbook.write(sheet, [])


