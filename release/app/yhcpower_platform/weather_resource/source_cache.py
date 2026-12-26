"""Owned, integrity-checked reception cache. Never a runtime data fallback."""
from __future__ import annotations
import gzip
import hashlib
import json
from math import isfinite
from pathlib import Path
import re
from types import MappingProxyType
from zipfile import BadZipFile
from xml.etree.ElementTree import ParseError

from .importer import SourceCounty, source_array_sha256
from .models import FIELDS, UNITS
from .time_axis import year_hours


def write_source_cache(source: SourceCounty, root: Path) -> dict:
    hours = year_hours(source.year)
    payload = {"schemaVersion": 1, "groupAlgorithm": "EXACT_SOURCE_ARRAY_V2", "timeStandard": "LST",
        "hourLabelConvention": "START_0_23", "units": dict(UNITS),
        "metadata": {"adminCode": source.admin_code, "province": source.province,
            "sourceCityGroup": source.source_city_group, "district": source.district,
            "latitude": source.latitude, "longitude": source.longitude, "coordinateSource": source.coord_source,
            "year": source.year, "sourceSha256": source.source_sha256, "sourceSheet": source.source_sheet},
        "present": [i for i, h in enumerate(hours) if h in source.rows],
        "values": {f: [source.rows.get(h, {}).get(f) for h in hours] for f in FIELDS},
        "sourceArraySha256": source_array_sha256(source), "missingByField": dict(source.missing_by_field)}
    data = gzip.compress(json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8"), compresslevel=5, mtime=0)
    digest = hashlib.sha256(data).hexdigest()
    root = Path(root); root.mkdir(parents=True, exist_ok=True)
    target = root / (digest + ".source.json.gz")
    if target.exists():
        if target.read_bytes() != data: raise ValueError("source cache hash collision or corruption")
    else: target.write_bytes(data)
    return {**payload["metadata"], "sourceArraySha256": payload["sourceArraySha256"],
            "sourceCacheSha256": digest, "sourceCachePath": str(target), "missingByField": payload["missingByField"],
            "quality": "WARNING" if any(payload["missingByField"].values()) else "INFO"}


def read_source_cache(path: Path) -> SourceCounty:
    path = Path(path)
    match = re.fullmatch(r"([0-9a-f]{64})\.source\.json\.gz", path.name)
    if match is None: raise ValueError("source cache hash filename is invalid")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != match[1]: raise ValueError("source cache hash mismatch")
    payload = json.loads(gzip.decompress(data)); meta = payload["metadata"]
    if payload.get("schemaVersion") != 1 or payload.get("timeStandard") != "LST" or payload.get("hourLabelConvention") != "START_0_23" or payload.get("groupAlgorithm") != "EXACT_SOURCE_ARRAY_V2" or payload.get("units") != dict(UNITS):
        raise ValueError("unsupported source cache semantics")
    hours = year_hours(meta["year"])
    present = payload["present"]
    if len(set(present)) != len(present) or any(type(i) is not int or not 0 <= i < len(hours) for i in present):
        raise ValueError("invalid source hour presence")
    if set(payload["values"]) != set(FIELDS) or any(len(payload["values"][f]) != len(hours) for f in FIELDS):
        raise ValueError("invalid source cache fields or annual length")
    for field in FIELDS:
        if any(v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or not isfinite(v)) for v in payload["values"][field]):
            raise ValueError("invalid source observation")
    rows = {hours[i]: MappingProxyType({f: payload["values"][f][i] for f in FIELDS}) for i in present}
    missing = {f: len(hours) - sum(row[f] is not None for row in rows.values()) for f in FIELDS}
    if missing != payload["missingByField"]: raise ValueError("source missing coverage disagrees")
    result = SourceCounty(meta["adminCode"], meta["province"], meta["sourceCityGroup"], meta["district"],
        meta["latitude"], meta["longitude"], meta["coordinateSource"], meta["year"], MappingProxyType(rows),
        meta["sourceSha256"], meta["sourceSheet"], MappingProxyType(missing), "WARNING" if any(missing.values()) else "INFO")
    if source_array_sha256(result) != payload["sourceArraySha256"]: raise ValueError("source annual array hash mismatch")
    return result


def receive_workbook(path_string: str, year: int, output_string: str) -> dict:
    """One workbook worker; writes only its owned receipt and disjoint source cache files."""
    import time
    from .importer import read_source_counties
    path, output = Path(path_string), Path(output_string)
    receipts = output / "workbook-receipts"; receipts.mkdir(parents=True, exist_ok=True)
    with path.open("rb") as stream: original_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    receipt = receipts / (original_hash + ".json")
    if receipt.exists():
        old = json.loads(receipt.read_bytes())
        if old.get("status") == "SOURCE_QC_RECEIVED" and all(Path(r["sourceCachePath"]).is_file() for r in old["counties"]):
            for record in old["counties"]:
                with Path(record["sourceCachePath"]).open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != record["sourceCacheSha256"]:
                        raise ValueError("resume source cache hash mismatch")
            return {**old, "resumed": True}
    start = time.perf_counter()
    records = []
    try:
        for source in read_source_counties(path, year):
            records.append(write_source_cache(source, output / "source-counties"))
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != original_hash:
                raise ValueError("source workbook changed while being received")
        result = {"status": "SOURCE_QC_RECEIVED", "source": str(path), "sourceSha256": original_hash,
                  "seconds": round(time.perf_counter() - start, 3), "counties": records, "resumed": False}
    except (OSError, ValueError, KeyError, TypeError, BadZipFile, ParseError) as error:
        result = {"status": "SOURCE_QC_FAILED", "source": str(path), "sourceSha256": original_hash,
                  "seconds": round(time.perf_counter() - start, 3), "counties": [],
                  "errorType": type(error).__name__, "error": str(error), "resumed": False}
    receipt.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    return result
