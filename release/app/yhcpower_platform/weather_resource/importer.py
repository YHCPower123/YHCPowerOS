"""Read confirmed workbook assets without changing source or filling missing observations."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hashlib
from math import isfinite
from pathlib import Path, PurePosixPath
from types import MappingProxyType
from typing import Iterator, Mapping
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from .models import FIELDS
from .time_axis import year_hours

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PARAMS = dict(zip(FIELDS, ("ALLSKY_SFC_SW_DWN", "ALLSKY_SFC_SW_DIFF", "ALLSKY_SFC_SW_DNI", "T2M", "WS10M", "RH2M", "PS")))
UNIT_LABELS = dict(zip(FIELDS, ({"W/m2", "W/m²"}, {"W/m2", "W/m²"}, {"W/m2", "W/m²"}, {"C", "°C", "℃", "degC"}, {"m/s"}, {"%"}, {"kPa"})))
HEADERS = ("province", "city", "district", "admin_code", "latitude", "longitude", "datetime", "year", "month", "day", "hour", *FIELDS, "source", "coord_source")
SENTINELS = (-999, -9999)


@dataclass(frozen=True, slots=True)
class SourceCounty:
    admin_code: str
    province: str
    source_city_group: str
    district: str
    latitude: float
    longitude: float
    coord_source: str
    year: int
    rows: Mapping[datetime, Mapping[str, float | None]]
    source_sha256: str
    source_sheet: str
    missing_by_field: Mapping[str, int]
    quality: str


def _hash(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _sheet_paths(archive: ZipFile) -> dict[str, str]:
    relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    paths = {r.attrib["Id"]: r.attrib["Target"] for r in relationships}
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    result = {}
    for sheet in workbook.find(NS + "sheets"):
        target = paths[sheet.attrib[REL + "id"]]
        path = target.lstrip("/") if target.startswith("/") else str(PurePosixPath("xl") / target)
        if ".." in PurePosixPath(path).parts:
            raise ValueError("unexpected workbook sheet path")
        result[sheet.attrib["name"]] = path
    return result


def _rows(archive: ZipFile, path: str, strings: list[str]) -> Iterator[list[str | None]]:
    with archive.open(path) as stream:
        sheet_data = None
        for event, element in ET.iterparse(stream, events=("start", "end")):
            if event == "start" and element.tag == NS + "sheetData":
                sheet_data = element
            if event != "end" or element.tag != NS + "row":
                continue
            cells: dict[int, str | None] = {}
            for cell in element:
                if cell.tag != NS + "c":
                    continue
                if cell.find(NS + "f") is not None:
                    raise ValueError("formula cells are not source observations")
                letters = "".join(c for c in cell.attrib["r"] if c.isalpha())
                column = 0
                for letter in letters:
                    column = column * 26 + ord(letter) - 64
                if column < 1 or column > 256 or column in cells:
                    raise ValueError("invalid or duplicate source column")
                value = cell.findtext(NS + "v")
                kind = cell.attrib.get("t")
                if kind == "inlineStr": value = "".join(cell.itertext())
                elif kind == "s": value = strings[int(value)]
                elif kind in ("e", "b"): raise ValueError("source cell error or boolean")
                cells[column] = value
            result = [cells.get(i) for i in range(1, max(cells, default=0) + 1)]
            if sheet_data is not None: sheet_data.remove(element)
            element.clear()
            yield result


def _validate_units(archive: ZipFile, paths: dict[str, str], strings: list[str]) -> None:
    if "字段字典" not in paths or "说明" not in paths:
        raise ValueError("source unit/time documentation is required")
    labels = {}
    for row in _rows(archive, paths["字段字典"], strings):
        if row and row[0] in FIELDS:
            if row[0] in labels: raise ValueError("duplicate source unit entry")
            labels[row[0]] = row[1:3]
    for field in FIELDS:
        if field not in labels or len(labels[field]) != 2 or labels[field][0] != PARAMS[field] or labels[field][1] not in UNIT_LABELS[field]:
            raise ValueError(f"unverified source unit or parameter: {field}")
    text = " ".join(str(v) for row in _rows(archive, paths["说明"], strings) for v in row if v is not None)
    if "LST" not in text: raise ValueError("source time standard LST is not documented")


def read_source_counties(path: Path, year: int) -> Iterator[SourceCounty]:
    path = Path(path)
    if path.name.startswith("~$"): raise ValueError("Excel lock files are not source assets")
    digest = _hash(path)
    expected_hours = len(year_hours(year))
    seen_counties: set[str] = set()
    with ZipFile(path) as archive:
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            strings = ["".join(si.itertext()) for si in ET.fromstring(archive.read("xl/sharedStrings.xml"))]
        paths = _sheet_paths(archive)
        _validate_units(archive, paths, strings)
        for name, sheet_path in paths.items():
            if name in ("说明", "字段字典", "汇总"): continue
            stream = _rows(archive, sheet_path, strings)
            headers = next(stream, [])
            if len(headers) != len(HEADERS) or set(headers) != set(HEADERS):
                raise ValueError(f"unverified source header: {name}")
            identity = None
            rows = {}
            valid = {field: 0 for field in FIELDS}
            for values in stream:
                if not any(v is not None for v in values): continue
                if len(values) > len(headers): raise ValueError("unexpected source columns")
                record = dict(zip(headers, values + [None] * (len(headers) - len(values))))
                stamp = datetime.strptime(record["datetime"], "%Y-%m-%d %H:%M")
                if stamp.year != year or stamp.minute or (int(record["year"]), int(record["month"]), int(record["day"]), int(record["hour"])) != (stamp.year, stamp.month, stamp.day, stamp.hour):
                    raise ValueError("source calendar columns disagree")
                if stamp in rows: raise ValueError("duplicate source timestamp")
                latitude, longitude = float(record["latitude"]), float(record["longitude"])
                current = tuple(record[k] for k in ("admin_code", "province", "city", "district", "coord_source")) + (latitude, longitude)
                if (not all(current[:5]) or not isfinite(latitude) or not isfinite(longitude)
                        or not -90 <= latitude <= 90 or not -180 <= longitude <= 180
                        or record["source"] != "NASA_POWER" or record["district"] != name):
                    raise ValueError("invalid source identity or location")
                if identity is None: identity = current
                if identity != current: raise ValueError("source identity changes within county sheet")
                fields = {}
                for field in FIELDS:
                    raw = record[field]
                    value = None if raw is None or not str(raw).strip() else float(raw)
                    if value in SENTINELS: value = None
                    if value is not None and not isfinite(value): raise ValueError("nonfinite source observation")
                    fields[field] = value
                    valid[field] += value is not None
                rows[stamp] = MappingProxyType(fields)
            if identity is None: raise ValueError("empty county source sheet")
            code, province, city, district, coord, latitude, longitude = identity
            if code in seen_counties: raise ValueError("duplicate county source sheet")
            seen_counties.add(code)
            missing = {field: expected_hours - valid[field] for field in FIELDS}
            yield SourceCounty(code, province, city, district, latitude, longitude, coord, year,
                               MappingProxyType(rows), digest, name, MappingProxyType(missing),
                               "WARNING" if any(missing.values()) else "INFO")


def source_array_sha256(source: SourceCounty) -> str:
    """Exact annual equality grouping; excludes identity/coordinates, includes null masks.

    Metadata provenance remains separate. Equality does not claim per-location API
    measurement; any reused time proof must retain the representative location.
    """
    import json
    import struct
    from .models import UNITS
    digest = hashlib.sha256(json.dumps(["EXACT_SOURCE_ARRAY_V2", source.year, "LST", "START_0_23", list(FIELDS), dict(UNITS)], sort_keys=True).encode())
    for hour in year_hours(source.year):
        values = [source.rows.get(hour, {}).get(field) for field in FIELDS]
        digest.update(bytes((hour in source.rows,)))
        digest.update(bytes(value is not None for value in values))
        digest.update(struct.pack(">7d", *(0.0 if value is None or value == 0 else value for value in values)))
    return digest.hexdigest()
