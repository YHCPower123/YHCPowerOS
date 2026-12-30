"""The workbook: one row for each season of each place, the same columns out and in."""
from __future__ import annotations

from io import BytesIO
import re
import zipfile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from pydantic import ValidationError

from .format import BAND_NAMES, BANDS, MAX_TIERS, BookError, Price, check, season_name

MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 3000
SHEET = "居民电价"
BASIS = {"YEAR": "按年", "MONTH": "按月"}
TIME_OF_USE = {"YES": "有", "NONE": "没有", "UNKNOWN": "暂未收录"}
TIER_NAMES = "一二三四"

NAME, AREA, CITIES, FROM, TO, BASIS_COLUMN, SEASON, TOU = "名称", "电价区域", "适用城市", "生效月份", "结束月份", "计档方式", "适用月份", "峰谷电价"
LIMITS = [f"{name}档上限（度）" for name in TIER_NAMES[:-1]]
PRICES = [f"{name}档电价" for name in TIER_NAMES]
HOURS = {band: f"{BAND_NAMES[band]}时段" for band in BANDS}
BAND_PRICES = {band: [f"{name}档{BAND_NAMES[band]}价" for name in TIER_NAMES] for band in BANDS}
SOURCE, URL, NOTE = "来源", "来源链接", "备注"
COLUMNS = [NAME, AREA, CITIES, FROM, TO, BASIS_COLUMN, SEASON, *LIMITS, *PRICES, TOU, *HOURS.values(),
           *(title for band in BANDS for title in BAND_PRICES[band]), SOURCE, URL, NOTE]
REQUIRED = [AREA, FROM, SEASON, LIMITS[0], PRICES[0]]
WIDTHS = {NAME: 22, AREA: 20, CITIES: 28, SEASON: 22, SOURCE: 34, URL: 34, NOTE: 40, **{title: 24 for title in HOURS.values()}}
HELP = ["每个地区一行；一年里分季节定价的，每个季节一行。电价单位都是 元/度，含税。",
        "电价区域：填总后台里的名称。适用城市：只有这个区域里的部分城市单独定价时才填，几个城市用顿号隔开；不填就是整个区域。",
        "结束月份：还没有新价格时留空。计档方式：按年或按月。",
        "适用月份：填“全年”，或者 5-10 这样的月份。同一地区各行的月份合起来要满 12 个月。",
        "每档上限填这一档最多用到多少度，最后一档不填。只有一个价格的地区只填一档电价。",
        "峰谷电价：有、没有、暂未收录。选“有”时，填时段（如 08:00-22:00）和各档的峰、平、谷价。",
        "备注和来源只在总后台显示，用户看不到。"]


def clock(minute: int) -> str:
    return f"{minute // 60:02d}:{minute % 60:02d}"


def hours_text(spans) -> str:
    return "、".join(f"{clock(a)}-{clock(b)}" for a, b in spans)


def read_hours(text: str, name: str) -> list[tuple[int, int]]:
    result = []
    for part in re.split(r"[、,，;；\s]+", text):
        if not part:
            continue
        match = re.fullmatch(r"(\d{1,2})[:：](\d{2})[-–—~至](\d{1,2})[:：](\d{2})", part)
        if not match:
            raise BookError(f"{name}要写成 08:00-22:00 的样子")
        a, b, c, d = map(int, match.groups())
        start, end = a * 60 + b, c * 60 + d
        if b > 59 or d > 59 or start >= 1440 or end > 1440:
            raise BookError(f"{name}里有不存在的时间")
        # A span over midnight is two spans of the same day.
        result += [(start, end)] if start < end else [(start, 1440), *([(0, end)] if end else [])]
    return result


def read_months(text: str) -> list[int]:
    plain = re.sub(r"[月\s]", "", text)
    if plain in ("全年", ""):
        return list(range(1, 13))
    result = []
    for part in re.split(r"[、,，;；]+", plain):
        match = re.fullmatch(r"(\d{1,2})(?:[-–—~至](\d{1,2}))?", part)
        if not match or not all(1 <= int(value) <= 12 for value in match.groups() if value):
            raise BookError("适用月份要写成“全年”或 5-10 的样子")
        first, last = int(match[1]), int(match[2] or match[1])
        result += range(first, last + 1) if first <= last else [*range(first, 13), *range(1, last + 1)]
    return result


def write(prices: list[dict], area_names: dict[str, str], region_names: dict[str, str]) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = SHEET
    sheet.append(COLUMNS)
    for price in prices:
        for season in price["seasons"]:
            tiers = season["tiers"]
            row = {NAME: price["name"], AREA: area_names.get(price["priceAreaObjectId"], ""),
                   CITIES: "、".join(region_names.get(item, "") for item in price["regionObjectIds"]),
                   FROM: price["fromMonth"], TO: price["toMonth"], BASIS_COLUMN: BASIS[price["tierBasis"]],
                   SEASON: season_name(season["months"]).removesuffix("月"), TOU: TIME_OF_USE[price["timeOfUse"]],
                   SOURCE: price["source"], URL: price["sourceUrl"], NOTE: price["note"]}
            for position, tier in enumerate(tiers):
                if tier["upTo"] is not None:
                    row[LIMITS[position]] = float(tier["upTo"])
                row[PRICES[position]] = float(tier["price"]) if tier["price"] is not None else None
                for band in BANDS:
                    row[BAND_PRICES[band][position]] = float(tier[band]) if tier[band] is not None else None
            for band, spans in season["hours"].items():
                row[HOURS[band]] = hours_text(spans)
            sheet.append([row.get(column) for column in COLUMNS])
    for index, column in enumerate(COLUMNS, 1):
        cell = sheet.cell(1, index)
        cell.font, cell.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F4E79")
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        sheet.column_dimensions[get_column_letter(index)].width = WIDTHS.get(column, 11)
    sheet.row_dimensions[1].height = 32
    sheet.freeze_panes = "D2"
    sheet.auto_filter.ref = sheet.dimensions
    for column, values in ((BASIS_COLUMN, BASIS), (TOU, TIME_OF_USE)):
        choice = DataValidation(type="list", formula1='"' + ",".join(values.values()) + '"', allow_blank=True)
        sheet.add_data_validation(choice)
        letter = get_column_letter(COLUMNS.index(column) + 1)
        choice.add(f"{letter}2:{letter}{MAX_ROWS}")
    for column in (FROM, TO, SEASON):  # Text, or Excel turns 2026-10 and 5-10 into dates.
        letter = get_column_letter(COLUMNS.index(column) + 1)
        for row_number in range(2, max(sheet.max_row, 200) + 1):
            sheet[f"{letter}{row_number}"].number_format = "@"
    guide = book.create_sheet("填写说明")
    guide.column_dimensions["A"].width = 110
    for line in HELP:
        guide.append([line])
        guide.cell(guide.max_row, 1).alignment = Alignment(wrap_text=True)
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def text(value) -> str:
    if value is None:
        return ""
    if hasattr(value, "strftime"):
        return value.strftime("%Y-%m")
    if isinstance(value, float):
        return format(value, ".10g") if abs(value) < 1e10 else str(value)
    return str(value).strip()


def read(raw: bytes, areas: dict[str, str], regions: dict[str, list[str]]) -> list[dict]:
    """Each place with its rows: a price, or a sentence that says what is wrong.

    `areas`: name to price area. `regions`: name to the regions that carry it.
    """
    try:
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 20 * MAX_BYTES:
                raise BookError("表格太大")
        book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError):
        raise BookError("打不开这个文件，请上传 .xlsx 表格") from None
    sheet = book[SHEET] if SHEET in book.sheetnames else book.worksheets[0]
    rows = sheet.iter_rows(values_only=True)
    header = [text(value) for value in next(rows, ())]
    missing = [column for column in REQUIRED if column not in header]
    if missing:
        raise BookError(f"表格缺少这些列：{'、'.join(missing)}。请先下载现有表格，在里面修改")
    groups: dict[tuple, dict] = {}
    for line, values in enumerate(rows, 2):
        if line > MAX_ROWS:
            raise BookError(f"一次最多 {MAX_ROWS} 行")
        row = {column: text(value) for column, value in zip(header, values) if column in COLUMNS}
        if not any(row.values()):
            continue
        cities = tuple(sorted(filter(None, re.split(r"[、,，;；]+", row.get(CITIES, "")))))
        group = groups.setdefault((row.get(AREA, ""), cities, row.get(FROM, "")[:7]), {"lines": [], "rows": []})
        group["lines"].append(line)
        group["rows"].append(row)
    if not groups:
        raise BookError("表格里没有数据")
    return [_place(key, group, areas, regions) for key, group in groups.items()]


def _place(key, group, areas, regions) -> dict:
    area, cities, month = key
    rows = group["rows"]
    first = lambda column: next((row[column] for row in rows if row.get(column)), "")
    label = first(NAME) or "、".join(cities) or area
    result = {"lines": group["lines"], "name": label, "price": None, "problem": None}
    try:
        if area not in areas:
            raise BookError(f"没有叫“{area}”的电价区域" if area else "没有填电价区域")
        region_ids = []
        for city in cities:
            found = regions.get(city, [])
            if len(found) != 1:
                raise BookError(f"{'有几个地方都叫' if found else '找不到'}“{city}”{'，请写上所在的市' if found else ''}")
            region_ids += found
        basis = {name: code for code, name in BASIS.items()}.get(first(BASIS_COLUMN) or "按年")
        tou = {name: code for code, name in TIME_OF_USE.items()}.get(first(TOU) or "暂未收录")
        if basis is None or tou is None:
            raise BookError("计档方式只能填按年或按月" if basis is None else "峰谷电价只能填有、没有或暂未收录")
        seasons = []
        for row in rows:
            cell = lambda column: row.get(column) or None
            count = max((index + 1 for index in range(MAX_TIERS) if cell(PRICES[index])), default=1)
            if any(cell(limit) for limit in LIMITS[count:]):
                raise BookError("填了电量上限的档位没有填电价")
            seasons.append({"months": read_months(row.get(SEASON, "")),
                "tiers": [{"upTo": cell(LIMITS[index]) if index < len(LIMITS) else None, "price": cell(PRICES[index]),
                           **{band: cell(BAND_PRICES[band][index]) for band in BANDS}} for index in range(count)],
                "hours": {band: read_hours(row[HOURS[band]], HOURS[band]) for band in BANDS if row.get(HOURS[band])}})
        result["price"] = check(Price.model_validate({"name": label, "priceAreaObjectId": areas[area], "regionObjectIds": region_ids,
            "fromMonth": month, "toMonth": first(TO)[:7] or None, "tierBasis": basis, "timeOfUse": tou, "seasons": seasons,
            "source": first(SOURCE), "sourceUrl": first(URL), "note": first(NOTE)})).model_dump()
    except BookError as error:
        result["problem"] = str(error)
    except ValidationError as error:
        field = str(error.errors()[0]["loc"][0])
        result["problem"] = {"fromMonth": "生效月份要写成 2026-01 的样子", "toMonth": "结束月份要写成 2026-12 的样子"}.get(field, "这一行有内容填得不对")
    return result
