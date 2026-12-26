"""Empirical PV calibration metadata; never rewrites observations or runs PV on the server."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation, localcontext, ROUND_HALF_UP
from hashlib import sha256
import json
import re

METHOD = "PV_IRRADIANCE_EMPIRICAL_V1"
CITY_METHOD = "PV_IRRADIANCE_CITY_ESTIMATE_V1"
REFERENCE_METHOD = "PV_IRRADIANCE_PUBLIC_REFERENCE_V1"
MANUAL_METHOD = "PV_IRRADIANCE_MANUAL_V1"
RESOURCE_CLASSES = (1, 2, 3, 4)
# Historical city references raised the hours by a small ratio of their own; new ones never do.
HISTORICAL_UPLIFT = re.compile(r"0\.[0-9]{1,2}")


def positive(value):
    if type(value) is not str or re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.[0-9]+)?", value) is None:
        raise ValueError("IRRADIANCE_DECIMAL_INVALID")
    try:
        number = Decimal(value)
    except InvalidOperation as error:
        raise ValueError("IRRADIANCE_DECIMAL_INVALID") from error
    if not number.is_finite() or number <= 0:
        raise ValueError("IRRADIANCE_DECIMAL_INVALID")
    return number


def decimal_text(value):
    result = format(value, "f")
    return result.rstrip("0").rstrip(".") if "." in result else result


def sample_statistics(samples, *, baseline_hours):
    """Only explicit exclusions apply. A high sample is retained as evidence, not capped."""
    baseline = positive(baseline_hours)
    if type(samples) is not list:
        raise ValueError("IRRADIANCE_SAMPLES_INVALID")
    seen, included, above = set(), [], []
    for sample in samples:
        if type(sample) is not dict or not isinstance(sample.get("sampleId"), str) or not sample["sampleId"].strip():
            raise ValueError("IRRADIANCE_SAMPLE_ID_REQUIRED")
        if sample["sampleId"] in seen:
            raise ValueError("IRRADIANCE_SAMPLE_DUPLICATE")
        seen.add(sample["sampleId"])
        hours = positive(sample.get("hours"))
        if type(sample.get("included")) is not bool:
            raise ValueError("IRRADIANCE_SAMPLE_DECISION_REQUIRED")
        if sample["included"]:
            included.append(hours)
        elif not isinstance(sample.get("exclusionReason"), str) or not sample["exclusionReason"].strip():
            raise ValueError("IRRADIANCE_EXCLUSION_REASON_REQUIRED")
        if hours > baseline:
            above.append(sample["sampleId"])
    included.sort()
    with localcontext() as context:
        context.prec = 50
        middle = len(included) // 2
        median = (included[middle] if len(included) % 2 else (included[middle-1] + included[middle]) / 2) if included else None
        ratio = (median / baseline).quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP) if median is not None else None
    return dict(status="AVAILABLE" if included else "NO_SAMPLES", ratio=decimal_text(ratio) if ratio is not None else None,
                medianHours=decimal_text(median) if median is not None else None, sampleCount=len(included),
                samples=deepcopy(samples), aboveBaselineSampleIds=above,
                aboveOne=bool(ratio is not None and ratio > 1))


def validate_correction(value):
    if type(value) is not dict or value.get("methodVersion") not in (METHOD, CITY_METHOD, REFERENCE_METHOD, MANUAL_METHOD):
        raise ValueError("IRRADIANCE_CALIBRATION_INVALID")
    if value["methodVersion"] == MANUAL_METHOD:
        ratio = positive(value.get("ratio"))
        manual = value.get("manual")
        if (re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.[0-9]{1,12})?", value["ratio"]) is None
                or type(manual) is not dict or type(manual.get("reason")) is not str
                or not manual["reason"].strip() or len(manual["reason"]) > 1000
                or value.get("status") != "AVAILABLE" or type(value.get("sampleCount")) is not int
                or value["sampleCount"] != 0 or value.get("samples") != []
                or value.get("medianHours") is not None or value.get("aboveBaselineSampleIds") != []
                or type(value.get("aboveOne")) is not bool or value["aboveOne"] != (ratio > 1)):
            raise ValueError("IRRADIANCE_MANUAL_INVALID")
        return value
    baseline = value.get("baseline")
    if type(baseline) is not dict or baseline.get("efficiencyRatio") != "0.82":
        raise ValueError("IRRADIANCE_BASELINE_INVALID")
    for key in ("sourceArtifactSha256", "sourceResourceVersion", "solarSourceSha256"):
        if type(baseline.get(key)) is not str or re.fullmatch("[a-f0-9]{64}", baseline[key]) is None:
            raise ValueError("IRRADIANCE_BASELINE_IDENTITY_INVALID")
    if (type(baseline.get("referenceYear")) is not int or baseline.get("hourCount") != 8760
            or baseline.get("azimuthDeg") != "180" or baseline.get("includesFirstYearLid") is not True):
        raise ValueError("IRRADIANCE_BASELINE_INVALID")
    if value["methodVersion"] == REFERENCE_METHOD:
        expected = reference_statistics(value.get("reference"), baseline_hours=baseline.get("generationHours"))
    elif value["methodVersion"] == CITY_METHOD:
        expected = city_statistics(value.get("estimate"), baseline_hours=baseline.get("generationHours"))
    else:
        expected = sample_statistics(value.get("samples"), baseline_hours=baseline.get("generationHours"))
    for key, item in expected.items():
        if value.get(key) != item:
            raise ValueError("IRRADIANCE_STATISTICS_MISMATCH")
    validate_sample_sources(value["samples"])
    return value


def prepare_manual_correction(row, *, ratio, reason):
    """Explicit stored coefficient; retain the old source without inventing hours."""
    number = positive(ratio)
    value = dict(methodVersion=MANUAL_METHOD, status="AVAILABLE", ratio=ratio,
                 manual=dict(reason=reason), previousCorrection=deepcopy(row.get("pvIrradianceCorrection")),
                 medianHours=None, sampleCount=0, samples=[], aboveBaselineSampleIds=[], aboveOne=number > 1)
    validate_correction(value)
    return seal_metadata({**row, "pvIrradianceCorrection": value})


def reference_statistics(reference, *, baseline_hours):
    """Published engineering references are not observations; no invented observation year."""
    if type(reference) is not dict or reference.get("level") not in ("COUNTY", "CITY", "PROVINCE"):
        raise ValueError("IRRADIANCE_REFERENCE_LEVEL_INVALID")
    if any(type(reference.get(k)) is not str or not reference[k].strip() for k in ("regionId", "regionName")):
        raise ValueError("IRRADIANCE_REFERENCE_REGION_REQUIRED")
    year = reference.get("year")
    if year is not None and (type(year) is not int or not 1900 <= year <= 2200):
        raise ValueError("IRRADIANCE_REFERENCE_YEAR_INVALID")
    refs = reference.get("sourceRefs")
    if (type(refs) is not list or not refs or any(type(s) is not dict
            or any(type(s.get(k)) is not str or not s[k].strip() for k in ("title", "locator"))
            or (s.get("url") is not None and (type(s["url"]) is not str or not s["url"].startswith("https://"))) for s in refs)):
        raise ValueError("IRRADIANCE_REFERENCE_SOURCE_REQUIRED")
    category = reference.get("resourceClass")
    if category is not None and (type(category) is not int or category not in RESOURCE_CLASSES):
        raise ValueError("IRRADIANCE_RESOURCE_CLASS_INVALID")
    if reference["level"] == "CITY" and category is None:
        raise ValueError("IRRADIANCE_RESOURCE_CLASS_REQUIRED")
    # Current references use city hours directly; retain exact historical snapshots.
    uplift = reference.get("upliftRatio")
    if uplift != "0" and (reference["level"] != "CITY" or type(uplift) is not str or HISTORICAL_UPLIFT.fullmatch(uplift) is None):
        raise ValueError("IRRADIANCE_REFERENCE_STATISTICS_MISMATCH")
    with localcontext() as context:
        context.prec = 50
        target = positive(reference.get("hours")) * (1 + Decimal(uplift))
        ratio = (target / positive(baseline_hours)).quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP)
    if reference.get("upliftRatio") != uplift or reference.get("targetHours") != decimal_text(target):
        raise ValueError("IRRADIANCE_REFERENCE_STATISTICS_MISMATCH")
    return dict(status="AVAILABLE", ratio=decimal_text(ratio), medianHours=None, sampleCount=0,
                samples=[], aboveBaselineSampleIds=[], aboveOne=ratio > 1)


def prepare_public_reference(row, *, baseline, reference, notes):
    # Reuse exact source identity checks; do not change any original observations.
    empty = prepare_county(row, baseline=baseline, samples=[], notes=notes)
    ref = deepcopy(reference)
    if ref.get("level") == "CITY" and (type(ref.get("resourceClass")) is not int or ref["resourceClass"] not in RESOURCE_CLASSES):
        raise ValueError("IRRADIANCE_RESOURCE_CLASS_REQUIRED")
    ref["upliftRatio"] = "0"
    with localcontext() as context:
        context.prec = 50
        ref["targetHours"] = decimal_text(positive(ref.get("hours")) * (1 + Decimal(ref["upliftRatio"])))
    value = dict(methodVersion=REFERENCE_METHOD, baseline=deepcopy(baseline), notes=deepcopy(notes), reference=ref,
                 **reference_statistics(ref, baseline_hours=baseline["generationHours"]))
    validate_correction(value)
    return seal_metadata({**row, "pvIrradianceCorrection": value})


def prepare_city_reference_copy(row, city):
    """Materialize the city's coefficient, not city hours divided by county radiation."""
    if (row.get("level") != "COUNTY" or city.get("level") != "CITY"
            or row.get("countryCode") != city.get("countryCode") or row.get("year") != city.get("year")):
        raise ValueError("IRRADIANCE_CITY_SOURCE_INVALID")
    source = validate_correction(city.get("pvIrradianceCorrection"))
    if source["status"] != "AVAILABLE":
        raise ValueError("IRRADIANCE_CITY_SOURCE_UNAVAILABLE")
    reference = deepcopy(source.get("reference"))
    if source["methodVersion"] == METHOD:
        reference = dict(hours=source["medianHours"], year=None, sourceRefs=[
            dict(title=sample["plantName"], **ref)
            for sample in source["samples"] for ref in sample["sourceRefs"]])
    elif source["methodVersion"] != REFERENCE_METHOD or reference.get("upliftRatio") != "0":
        raise ValueError("IRRADIANCE_CITY_SOURCE_MUST_BE_DIRECT")
    category = row.get("pvIrradianceCorrection", {}).get("reference", {}).get("resourceClass")
    reference.update(level="CITY", regionId=city["regionObjectId"], regionName=city["displayName"],
                     resourceClass=category, upliftRatio="0", targetHours=reference["hours"])
    # Keep the city's calibration basis as provenance. The county's weather and tilt stay untouched.
    value = dict(methodVersion=REFERENCE_METHOD, baseline=deepcopy(source["baseline"]), reference=reference,
        notes=["直接采用本市已保存修正系数，不上浮，不按本区县基准小时重新换算；基准及来源说明属于市级系数依据。"],
        sourceReference=dict(countryCode=city["countryCode"], regionObjectId=city["regionObjectId"],
            sourceYear=city["year"], resourceVersion=city["resourceVersion"], artifactSha256=city["artifactSha256"]),
        **reference_statistics(reference, baseline_hours=source["baseline"]["generationHours"]))
    if value["ratio"] != source["ratio"]:
        raise ValueError("IRRADIANCE_CITY_RATIO_MISMATCH")
    validate_correction(value)
    return seal_metadata({**row, "pvIrradianceCorrection": value})


def validate_sample_sources(samples):
    for sample in samples:
        sources = sample.get("sourceRefs")
        if (type(sample.get("year")) is not int or not isinstance(sample.get("plantName"), str)
                or not sample["plantName"].strip() or not isinstance(sources, list) or not sources
                or any(type(s) is not dict or not isinstance(s.get("url"), str)
                       or not s["url"].startswith("https://") or not s.get("locator") for s in sources)):
            raise ValueError("IRRADIANCE_SAMPLE_SOURCE_REQUIRED")


def snapshot_hash(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def city_statistics(estimate, *, baseline_hours):
    """A city observed pool is evidence, not a substitute county observation."""
    if type(estimate) is not dict:
        raise ValueError("IRRADIANCE_CITY_SOURCE_REQUIRED")
    for key in ("sourceCityId", "sourceCityName"):
        if type(estimate.get(key)) is not str or not estimate[key].strip():
            raise ValueError("IRRADIANCE_CITY_SOURCE_REQUIRED")
    if type(estimate.get("sourceYear")) is not int:
        raise ValueError("IRRADIANCE_CITY_SOURCE_REQUIRED")
    uplift = positive(estimate.get("upliftRatio"))
    if not Decimal("0.03") <= uplift <= Decimal("0.08"):
        raise ValueError("IRRADIANCE_UPLIFT_INVALID")
    evidence = estimate.get("adjustmentEvidence")
    if (type(evidence) is not list or (uplift != Decimal("0.05") and not evidence)
            or any(type(s) is not dict or not isinstance(s.get("url"), str)
                   or not s["url"].startswith("https://") or not s.get("locator") for s in evidence)):
        raise ValueError("IRRADIANCE_ADJUSTMENT_EVIDENCE_REQUIRED")
    samples = estimate.get("samples")
    stats = sample_statistics(samples, baseline_hours=baseline_hours)
    validate_sample_sources(samples)
    if any(s.get("methodVersion", METHOD) != METHOD or s["year"] != estimate["sourceYear"] for s in samples):
        raise ValueError("IRRADIANCE_OBSERVED_CITY_SAMPLES_REQUIRED")
    snapshot = {key: estimate[key] for key in ("sourceCityId", "sourceCityName", "sourceYear", "samples")}
    if estimate.get("sourceSnapshotSha256") != snapshot_hash(snapshot):
        raise ValueError("IRRADIANCE_CITY_SNAPSHOT_MISMATCH")
    if not stats["sampleCount"]:
        raise ValueError("IRRADIANCE_CITY_SAMPLES_MISSING")
    with localcontext() as context:
        context.prec = 50
        target = positive(stats["medianHours"]) * (1 + uplift)
        ratio = (target / positive(baseline_hours)).quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP)
    if (estimate.get("sourceMedianHours") != stats["medianHours"]
            or type(estimate.get("sourceSampleCount")) is not int or estimate["sourceSampleCount"] != stats["sampleCount"]
            or estimate.get("targetHours") != decimal_text(target)):
        raise ValueError("IRRADIANCE_CITY_STATISTICS_MISMATCH")
    return dict(status="AVAILABLE", ratio=decimal_text(ratio), medianHours=None, sampleCount=0,
                samples=[], aboveBaselineSampleIds=[], aboveOne=ratio > 1)


def prepare_city_estimate(row, *, baseline, city, samples, notes, uplift_ratio="0.05", adjustment_evidence=None):
    """Pure preparation; publishing remains an explicit, separate data operation."""
    current = row.get("pvIrradianceCorrection")
    if current and current.get("methodVersion") == METHOD:
        validate_correction(current)
        if current["status"] == "AVAILABLE":
            return deepcopy(row)
    empty = prepare_county(row, baseline=baseline, samples=[], notes=notes)
    stats = sample_statistics(samples, baseline_hours=baseline["generationHours"])
    validate_sample_sources(samples)
    if not stats["sampleCount"]:
        return empty
    estimate = dict(sourceCityId=city["regionObjectId"], sourceCityName=city["regionName"], sourceYear=city["year"], samples=deepcopy(samples))
    estimate["sourceSnapshotSha256"] = snapshot_hash(estimate)
    with localcontext() as context:
        context.prec = 50
        target = positive(stats["medianHours"]) * (1 + positive(uplift_ratio))
    estimate.update(sourceMedianHours=stats["medianHours"], sourceSampleCount=stats["sampleCount"],
                    targetHours=decimal_text(target), upliftRatio=uplift_ratio, adjustmentEvidence=deepcopy(adjustment_evidence or []))
    value = dict(methodVersion=CITY_METHOD, baseline=deepcopy(baseline), notes=deepcopy(notes), estimate=estimate,
                 **city_statistics(estimate, baseline_hours=baseline["generationHours"]))
    validate_correction(value)
    return seal_metadata({**row, "pvIrradianceCorrection": value})


def seal_metadata(row):
    result = deepcopy(row)
    result.pop("resourceVersion", None)
    result["resourceVersion"] = sha256(json.dumps(result, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()).hexdigest()
    return result


def prepare_county(row, *, baseline, samples, notes):
    if row.get("level") != "COUNTY" or baseline.get("sourceArtifactSha256") != row.get("artifactSha256") or baseline.get("sourceResourceVersion") != row.get("resourceVersion"):
        raise ValueError("IRRADIANCE_SOURCE_CHANGED")
    value = dict(methodVersion=METHOD, baseline=deepcopy(baseline), notes=deepcopy(notes),
                 **sample_statistics(samples, baseline_hours=baseline["generationHours"]))
    validate_correction(value)
    return seal_metadata({**row, "pvIrradianceCorrection": value})


def prepare_parent(row, county):
    """Reuse the already published seat identity, not a fresh geographic inference."""
    seat = row.get("pvReferenceTilt") or {}
    if (row.get("level") not in ("PROVINCE", "CITY") or county.get("level") != "COUNTY"
            or seat.get("sourceArtifactSha256") != county.get("artifactSha256") or seat.get("referenceYear") != county.get("year")
            or not isinstance(county.get("coordinates"), list) or row.get("coordinates") != county["coordinates"]
            or row.get("countryCode") != county.get("countryCode") or row.get("year") != county.get("year")):
        raise ValueError("IRRADIANCE_SEAT_IDENTITY_INVALID")
    value = deepcopy(validate_correction(county.get("pvIrradianceCorrection")))
    value["sourceReference"] = {"countryCode": county["countryCode"], "regionObjectId": county["regionObjectId"],
                                "sourceYear": county["year"], "resourceVersion": county["resourceVersion"], "artifactSha256": county["artifactSha256"]}
    return seal_metadata({**row, "pvIrradianceCorrection": value})
