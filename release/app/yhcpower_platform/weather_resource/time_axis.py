from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from math import isfinite
import re
from typing import Mapping

from .models import AnnualSeries, CalculationSeries, Coverage, FIELDS


@dataclass(frozen=True, slots=True)
class TimeEvidence:
    """Offset supplied by a separately verified exact-location UTC/LST proof.

    A valid digest is an identity, not proof of correctness. Import publication
    must load and validate the referenced evidence; this pure core cannot infer
    an offset from longitude or a hash.
    """
    location_key: str
    offset_hours: int
    proof_sha256: str

    def __post_init__(self):
        if not self.location_key:
            raise ValueError("location is required")
        if type(self.offset_hours) is not int or not -12 <= self.offset_hours <= 14:
            raise ValueError("offset must be a verified integer UTC hour offset")
        if re.fullmatch(r"[0-9a-f]{64}", self.proof_sha256) is None:
            raise ValueError("proof SHA256 is required")


@dataclass(frozen=True, slots=True)
class FieldTimeEvidence:
    location_key: str
    offset_hours_by_field: Mapping[str,int]
    proof_sha256: str

    def __post_init__(self):
        from types import MappingProxyType
        TimeEvidence(self.location_key,0,self.proof_sha256)
        if set(self.offset_hours_by_field)!=set(FIELDS) or any(type(v) is not int or not -12<=v<=14 for v in self.offset_hours_by_field.values()):
            raise ValueError("seven verified integer field offsets are required")
        object.__setattr__(self,"offset_hours_by_field",MappingProxyType(dict(self.offset_hours_by_field)))


def evidence_from_proof(location_key,proof_hash,proof):
    if proof.get("offsetHoursByField") is not None:
        return FieldTimeEvidence(location_key,proof["offsetHoursByField"],proof_hash)
    return TimeEvidence(location_key,proof["offsetHours"],proof_hash)


def year_hours(year: int) -> tuple[datetime, ...]:
    start, end = datetime(year, 1, 1), datetime(year + 1, 1, 1)
    return tuple(start + timedelta(hours=i) for i in range((end - start).days * 24))


def normalize_bjt(year: int, location_key: str,
                  source_hours: Mapping[datetime, Mapping[str, float | None]],
                  evidence: TimeEvidence | FieldTimeEvidence) -> AnnualSeries:
    if evidence.location_key != location_key:
        raise ValueError("time evidence location does not match source location")
    hours = year_hours(year)
    offsets = evidence.offset_hours_by_field if isinstance(evidence,FieldTimeEvidence) else {f:evidence.offset_hours for f in FIELDS}
    for timestamp, row in source_hours.items():
        if timestamp.tzinfo is not None or timestamp.minute or timestamp.second or timestamp.microsecond:
            raise ValueError("source timestamp must be a naive integral LST hour")
        if set(row) != set(FIELDS):
            raise ValueError("source row must contain exactly seven weather fields")
        if any(v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or not isfinite(v)) for v in row.values()):
            raise ValueError("source values must be finite numbers or missing")
    values, coverage = {}, {}
    good, missing = Coverage(1, 1, 1, 1), Coverage(0, 1, 0, 1)
    for field in FIELDS:
        shift=timedelta(hours=8-offsets[field])
        normalized={timestamp+shift:row[field] for timestamp,row in source_hours.items()}
        data=tuple(None if normalized.get(h) is None else float(normalized[h]) for h in hours)
        values[field] = data
        coverage[field] = tuple(missing if value is None else good for value in data)
    return AnnualSeries(location_key, "COUNTY", year, hours, values, coverage, frozenset((location_key,)))


def derive_8760(standard: AnnualSeries) -> CalculationSeries:
    if standard.time_standard != "BJT" or standard.hours != year_hours(standard.year):
        raise ValueError("computation needs a complete BJT year axis")
    indices = tuple(i for i, hour in enumerate(standard.hours) if (hour.month, hour.day) != (2, 29))
    hours = tuple(standard.hours[i] for i in indices)
    if len(hours) != 8760:
        raise ValueError("365 day calculation axis must have 8760 hours")
    values = {field: tuple(0.0 if standard.values[field][i] is None else standard.values[field][i] for i in indices) for field in FIELDS}
    flags = {field: tuple(standard.values[field][i] is None for i in indices) for field in FIELDS}
    return CalculationSeries(hours, values, flags)


def verify_power_response_point(response: dict, *, request_latitude: float, request_longitude: float) -> None:
    """Same POWER response-point precision check for paired and explicit UTC sources."""
    coordinates = response.get("geometry", {}).get("coordinates", [])
    # The retained responses in this batch report the point to three decimals; exact
    # request URLs below preserve full precision. This is not a source-grid claim.
    if len(coordinates) < 2 or any(isinstance(v,bool) or not isinstance(v,(int,float)) or not isfinite(v) for v in coordinates[:2]):
        raise ValueError("response coordinate is invalid")
    if abs(coordinates[0]-request_longitude) > .000500001 or abs(coordinates[1]-request_latitude) > .000500001:
        raise ValueError("response coordinate does not match requested point at POWER display precision")


def verify_power_pair(utc_body: bytes, lst_body: bytes, *, source,
                      request_latitude: float, request_longitude: float) -> dict:
    """Validate a collector's same-request-point short pair against the old source.

    The collector must preserve the exact request URLs and raw responses alongside
    this proof. Geometry may be rounded; it is never treated as source grid longitude.
    Constant parameters can confirm compatibility but cannot establish a unique shift.
    """
    import hashlib
    import json
    from .importer import PARAMS
    if (request_latitude, request_longitude) != (source.latitude, source.longitude):
        raise ValueError("request coordinate does not match source coordinate")
    utc, lst = json.loads(utc_body), json.loads(lst_body)
    uh, lh = utc["header"], lst["header"]
    if (uh["time_standard"], lh["time_standard"]) != ("UTC", "LST"):
        raise ValueError("UTC and LST responses are required")
    if (uh["api"], uh["start"], uh["end"], utc["geometry"]) != (lh["api"], lh["start"], lh["end"], lst["geometry"]):
        raise ValueError("pair API/date/coordinate metadata differ")
    verify_power_response_point(utc,request_latitude=request_latitude,request_longitude=request_longitude)
    api_units = dict(zip(FIELDS, ("Wh/m^2", "Wh/m^2", "Wh/m^2", "C", "m/s", "%", "kPa")))
    candidates = set(range(-12, 15))
    details = {}
    for field, parameter in PARAMS.items():
        if utc["parameters"][parameter]["units"] != api_units[field] or lst["parameters"][parameter]["units"] != api_units[field]:
            raise ValueError("unsupported API source unit")
        def values(payload, fill):
            result = {}
            for key, value in payload["properties"]["parameter"][parameter].items():
                stamp = datetime.strptime(key, "%Y%m%d%H")
                if value is not None and value != fill and (isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value)):
                    raise ValueError("invalid API observation")
                result[stamp] = None if value is None or value == fill else value
            return result
        ud, ld = values(utc, uh["fill_value"]), values(lst, lh["fill_value"])
        compatible = {}
        for offset in range(-12, 15):
            shift = timedelta(hours=offset)
            pairs = [(value, ud[stamp - shift]) for stamp, value in ld.items()
                     if value is not None and stamp - shift in ud and ud[stamp - shift] is not None]
            if len(pairs) >= 24 and all(a == b for a, b in pairs): compatible[offset] = len(pairs)
        candidates.intersection_update(compatible)
        details[field] = {"offsetCandidates": compatible, "apiUnit": api_units[field],
                          "sourceCompared": 0, "sourceMatches": 0}
    if len(candidates)==1:
        offset=next(iter(candidates));field_offsets={f:offset for f in FIELDS}
    elif all(len(details[f]["offsetCandidates"])==1 for f in FIELDS):
        field_offsets={f:next(iter(details[f]["offsetCandidates"])) for f in FIELDS}
        offset=None
    else:
        raise ValueError("pair does not establish unique proven integer offsets for all fields")
    for field, parameter in PARAMS.items():
        ld = lst["properties"]["parameter"][parameter]
        compared = 0
        for key, value in ld.items():
            stamp = datetime.strptime(key, "%Y%m%d%H")
            if stamp not in source.rows: continue
            normalized = None if value == lh["fill_value"] or value is None else value
            if source.rows[stamp][field] != normalized: raise ValueError("old source values do not match exact-point LST response")
            compared += 1
        if compared < 24: raise ValueError("old source slice has too few comparable hours")
        details[field]["sourceCompared"] = details[field]["sourceMatches"] = compared
    proof = {"schemaVersion": 1, "locationKey": source.admin_code, "sourceSha256": source.source_sha256,
            "sourceYear": source.year, "requestCoordinates": [request_latitude, request_longitude],
            "apiVersion": lh["api"]["version"], "start": lh["start"], "end": lh["end"],
            "utcResponseSha256": hashlib.sha256(utc_body).hexdigest(),
            "lstResponseSha256": hashlib.sha256(lst_body).hexdigest(),
            "offsetHours": offset, "hourLabelConvention": "START_0_23", "checks": details,
            "evidenceLevel": "EXACT_POINT_SHORT_PAIR_AND_SOURCE_SLICE",
            "radiationUnitInterpretation": "Hourly Wh/m2 / 1h = interval mean W/m2; numeric value unchanged, not instantaneous."}
    if offset is None:
        proof["offsetHoursByField"]=field_offsets
        proof["offsetMethod"]="EACH_FIELD_UNIQUE_EXACT_UTC_LST_PAIR"
    return proof


def verify_request_urls(urls, *, source, start: str, end: str) -> None:
    """Bind saved requests to the original point, exact short dates and all fields."""
    from urllib.parse import urlsplit,parse_qs
    from .importer import PARAMS
    if not isinstance(urls,list) or len(urls)!=2:
        raise ValueError("exact UTC/LST request URLs are required")
    if not (start.startswith(str(source.year)) and end.startswith(str(source.year))):
        raise ValueError("request dates exceed the approved source year")
    for url,standard in zip(urls,("UTC","LST")):
        parts=urlsplit(url)
        if parts.scheme!="https" or parts.netloc!="power.larc.nasa.gov" or parts.path!="/api/temporal/hourly/point" or parts.fragment:
            raise ValueError("unsupported official POWER request URL")
        query=parse_qs(parts.query,strict_parsing=True)
        if any(len(v)!=1 for v in query.values()):raise ValueError("ambiguous request parameters")
        try:
            if (float(query["latitude"][0]),float(query["longitude"][0]))!=(source.latitude,source.longitude):
                raise ValueError("request URL coordinate does not match source coordinate")
            if query["time-standard"]!=[standard] or query["start"]!=[start] or query["end"]!=[end] or query["community"]!=["RE"] or query["format"]!=["JSON"]:
                raise ValueError("request dates, community, format or time standard disagree")
            parameters=query["parameters"][0].split(",")
            if len(parameters)!=len(PARAMS) or set(parameters)!=set(PARAMS.values()):
                raise ValueError("request does not contain exactly seven approved POWER parameters")
        except KeyError as error:raise ValueError("incomplete POWER request URL") from error


def boundary_gap_evidence(year: int, verified_offset: int) -> list[dict]:
    """Missing adjacent source-year hours remain explicit empty standard slots."""
    shift=8-verified_offset
    if shift==0:return []
    hours=year_hours(year)
    return [{"start":hours[0 if shift>0 else shift].isoformat(timespec="minutes"),"hours":abs(shift),
             "reason":"ADJACENT_PREVIOUS_SOURCE_YEAR_NOT_PROVIDED" if shift>0 else "ADJACENT_NEXT_SOURCE_YEAR_NOT_PROVIDED",
             "requiredSourceYear":year-1 if shift>0 else year+1}]


def boundary_gaps_from_proof(year,proof):
    if proof.get("offsetHoursByField") is None:return boundary_gap_evidence(year,proof["offsetHours"])
    grouped={}
    for field in FIELDS:
        for gap in boundary_gap_evidence(year,proof["offsetHoursByField"][field]):
            key=(gap["start"],gap["hours"],gap["reason"],gap["requiredSourceYear"])
            grouped.setdefault(key,{**gap,"fields":[]})["fields"].append(field)
    return list(grouped.values())
