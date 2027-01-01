"""Bounded XLSX reader using only Python stdlib; no network or file writes.

Excel numeric <v> text is parsed directly, avoiding float loss. User files use
one sheet and the approved three columns. The D9 importer explicitly supplies
the source classification already fixed by its source manifest.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath
from typing import Any
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile
import re

try:
    from .spot_banding import SpotPriceError, exact_price, fixed6
except ImportError:  # Byte-identical files are standalone in the local runtime.
    from spot_banding import SpotPriceError, exact_price, fixed6

_NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_EXPANDED_BYTES = 256 * 1024 * 1024
MAX_ROWS = 300_000


class SpotFileError(ValueError):
    def __init__(self, code: str, row: int = 0, column: int = 0, detail: str = ""):
        self.code, self.row, self.column = code, row, column
        super().__init__(f"{code}: row {row}, column {column} {detail}")


def _column(reference: str) -> int:
    match = re.fullmatch(r"([A-Z]+)[1-9]\d*", reference)
    if not match:
        raise SpotFileError("INVALID_CELL_REFERENCE")
    result = 0
    for char in match.group(1):
        result = result * 26 + ord(char) - 64
    return result


def _cell(cell: ET.Element, shared: list[str], row: int, column: int) -> str | None:
    if cell.find("s:f", _NS) is not None:
        raise SpotFileError("FORMULA_NOT_ALLOWED", row, column)
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        return "".join(item.text or "" for item in cell.findall("s:is//s:t", _NS))
    value = cell.findtext("s:v", namespaces=_NS)
    if value is None:
        return None
    if kind == "s":
        try:
            return shared[int(value)]
        except (ValueError, IndexError) as error:
            raise SpotFileError("INVALID_SHARED_STRING", row, column) from error
    if kind in ("b", "e"):
        raise SpotFileError("INVALID_CELL_TYPE", row, column)
    return value


def _date(value: str | None, epoch_1904: bool, row: int) -> str:
    try:
        if value is None or not value.strip():
            raise ValueError()
        text = value.strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            return date.fromisoformat(text).isoformat()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?", text):
            return date.fromisoformat(text[:10]).isoformat()
        number = exact_price(text)
        if number != int(number) or (not epoch_1904 and number == 60):
            raise ValueError()
        origin = datetime(1904, 1, 1) if epoch_1904 else datetime(1899, 12, 30)
        # Excel serials 1..59 precede its fictitious 1900 leap day.
        adjustment = 1 if not epoch_1904 and 0 < number < 60 else 0
        return (origin + timedelta(days=int(number) + adjustment)).date().isoformat()
    except (ValueError, OverflowError, SpotPriceError) as error:
        raise SpotFileError("INVALID_DATE", row, 1) from error


def _hour(value: str | None, layout: str, row: int) -> int:
    try:
        text = (value or "").strip()
        if layout == "d9":
            number = exact_price(text)
            if number == int(number) and 0 <= number <= 23:
                return int(number)
        elif re.fullmatch(r"(?:[01]\d|2[0-3]):00(?::00(?:\.0+)?)?", text):
            return int(text[:2])
        elif re.fullmatch(r"\d+(?:\.\d+)?", text):
            # Excel time serials are binary approximations of hour/24. Permit
            # only their tiny serialization error, never an actual half hour.
            minute = exact_price(text) * 1440
            rounded = round(minute)
            if 0 <= rounded <= 1380 and rounded % 60 == 0 and abs(minute - rounded) <= Decimal("0.000000001"):
                return rounded // 60
        raise ValueError()
    except (ValueError, SpotPriceError) as error:
        raise SpotFileError("INVALID_HOUR", row, 2) from error


def read_spot_xlsx(blob: bytes, *, layout: str = "personal",
                   province_source_kind: str | None = None) -> dict[str, Any]:
    if layout not in ("personal", "d9"):
        raise SpotFileError("INVALID_LAYOUT")
    if layout == "d9" and province_source_kind not in ("CLEANED_REFERENCE", "SIMULATED_REFERENCE"):
        raise SpotFileError("SOURCE_KIND_REQUIRED")
    if not blob or len(blob) > MAX_FILE_BYTES:
        raise SpotFileError("INVALID_FILE_SIZE")
    try:
        with ZipFile(BytesIO(blob)) as archive:
            members = archive.infolist()
            if len(members) > 500 or sum(item.file_size for item in members) > MAX_EXPANDED_BYTES:
                raise SpotFileError("EXPANDED_FILE_TOO_LARGE")
            if any(".." in PurePosixPath(item.filename).parts or item.flag_bits & 1 for item in members):
                raise SpotFileError("UNSAFE_ARCHIVE")
            workbook = ET.fromstring(archive.read("xl/workbook.xml"))
            sheets = workbook.findall("s:sheets/s:sheet", _NS)
            if not sheets or (layout == "personal" and len(sheets) != 1):
                raise SpotFileError("INVALID_SHEET_COUNT")
            properties = workbook.find("s:workbookPr", _NS)
            epoch_1904 = properties is not None and properties.get("date1904") in ("1", "true")
            relations = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
            relation_id = sheets[0].get(f"{{{_REL}}}id")
            target = next((item.get("Target", "") for item in relations if item.get("Id") == relation_id), "")
            if ".." in PurePosixPath(target).parts or not target:
                raise SpotFileError("INVALID_SHEET_TARGET")
            sheet_path = target.lstrip("/") if target.startswith("/") else str(PurePosixPath("xl") / target)
            shared = []
            if "xl/sharedStrings.xml" in archive.namelist():
                root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
                shared = ["".join(t.text or "" for t in item.findall(".//s:t", _NS)) for item in root]
            series = []
            seen: list[dict[str, str | None]] = []
            row_count = 0
            with archive.open(sheet_path) as source:
                for _, element in ET.iterparse(source, events=("end",)):
                    if element.tag != f"{{{_NS['s']}}}row":
                        continue
                    row_count += 1
                    row_number = int(element.get("r", row_count))
                    if row_count > MAX_ROWS:
                        raise SpotFileError("TOO_MANY_ROWS", row_number)
                    cells = {_column(c.get("r", "")): _cell(c, shared, row_number, _column(c.get("r", "")))
                             for c in element.findall("s:c", _NS)}
                    element.clear()
                    if not any(value is not None and value.strip() for value in cells.values()):
                        continue
                    if not series:
                        headers = [cells.get(col) for col in range(1, max(cells) + 1)]
                        if layout == "personal":
                            if headers != ["日期", "时间", "实时电价"]:
                                raise SpotFileError("INVALID_HEADERS", row_number)
                        elif len(headers) < 3 or headers[:2] != ["日期", "小时起点"] or any(not h for h in headers[2:]):
                            raise SpotFileError("INVALID_HEADERS", row_number)
                        for col, name in enumerate(headers[2:], 3):
                            kind = "USER_UPLOADED" if layout == "personal" else (province_source_kind if col == 3 else "SIMULATED_REFERENCE")
                            series.append({"column": col, "name": name, "sourceKind": kind, "hourly": []})
                            seen.append({})
                        continue
                    if layout == "personal" and any(col > 3 and value not in (None, "") for col, value in cells.items()):
                        raise SpotFileError("EXTRA_COLUMN", row_number)
                    stamp = f"{_date(cells.get(1), epoch_1904, row_number)}T{_hour(cells.get(2), layout, row_number):02d}:00:00"
                    for index, item in enumerate(series):
                        col = item["column"]
                        raw = cells.get(col)
                        try:
                            exact = exact_price(raw) if raw is not None and raw.strip() else None
                        except SpotPriceError as error:
                            raise SpotFileError("INVALID_PRICE", row_number, col) from error
                        normalized = str(exact) if exact is not None else None
                        if stamp in seen[index]:
                            previous = seen[index][stamp]
                            if (previous is None) != (normalized is None) or (previous is not None and Decimal(previous) != exact):
                                raise SpotFileError("CONFLICTING_HOUR", row_number, col, stamp)
                            continue
                        seen[index][stamp] = normalized
                        item["hourly"].append({"timestamp": stamp, "priceCnyPerKwh": fixed6(exact) if exact is not None else None,
                                               "sourcePriceText": raw.strip() if exact is not None else None,
                                               "sourceRow": row_number})
            if not series or not any(item["hourly"] for item in series):
                raise SpotFileError("NO_HOURLY_ROWS")
            for item in series:
                item["hourly"].sort(key=lambda row: row["timestamp"])
            return {"sourceSha256": sha256(blob).hexdigest(), "series": series}
    except SpotFileError:
        raise
    except (BadZipFile, KeyError, ET.ParseError, ValueError, OSError) as error:
        raise SpotFileError("INVALID_XLSX", detail=type(error).__name__) from error
