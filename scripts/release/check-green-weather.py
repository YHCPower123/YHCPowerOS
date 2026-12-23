"""Reject a standard green payload that does not use the compiled slim weather seed."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

HASH = re.compile(r"[a-f0-9]{64}\Z")
BLOCK = re.compile(r"[a-fA-F0-9]{64}\.json\.gz\Z")
BASE = {"PROVINCE": 34, "CITY": 392}
ALL = {**BASE, "COUNTY": 3209}
WEATHER = Path("first-release/weather")


def indexed(rows):
    result = {row["regionObjectId"]: row for row in rows}
    if len(result) != len(rows) or "" in result or None in result:
        raise ValueError("duplicate or blank weather region in release")
    return result


def verify(resources, expected_manifest_sha256):
    root = Path(resources)
    weather = root / WEATHER
    existing = [path for path in root.rglob("*") if BLOCK.fullmatch(path.name)]
    if not weather.exists() and not existing and not expected_manifest_sha256:
        return {"packaged": False}
    if not HASH.fullmatch(expected_manifest_sha256 or ""):
        raise ValueError("supply the slim weather manifest SHA-256 used for this desktop build")
    path = weather / "manifest.json"
    if path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("weather manifest exceeds limit")
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != expected_manifest_sha256:
        raise ValueError("staged weather manifest differs from the desktop build manifest")
    value = json.loads(raw)
    if (value.get("deliveryMode") != "BASE_WITH_ON_DEMAND_COUNTIES_V1"
            or not HASH.fullmatch(value.get("objectManifestSha256") or "")):
        raise ValueError("standard green packages require the slim on-demand county weather seed")
    if (value.get("contractVersion") != "1.0.0" or value.get("countryCode") != "CN"
            or value.get("sourceYear") != 2024
            or value.get("scope") != {"scopeType": "GLOBAL", "ownerOemId": None}):
        raise ValueError("wrong portable weather seed scope")
    rows, descriptors = value["baseResources"], value["resources"]
    by_id, descriptors_by_id = indexed(rows), indexed(descriptors)
    if Counter(row["level"] for row in rows) != BASE or Counter(row["level"] for row in descriptors) != ALL:
        raise ValueError("weather seed must keep province/city annual data and county directory descriptors")
    if set(value["baseMetadataCanonicalJson"]) != set(by_id):
        raise ValueError("weather seed metadata covers unexpected regions")
    annual = {}
    for identity, row in by_id.items():
        descriptor = descriptors_by_id.get(identity, {})
        if any(descriptor.get(field) != row.get(field) for field in ("level", "year", "resourceVersion")):
            raise ValueError("weather seed metadata differs from its directory descriptor")
        digest = row["artifactSha256"]
        if not HASH.fullmatch(digest) or digest in annual:
            raise ValueError("duplicate or invalid weather annual digest")
        annual[digest] = weather / "annual" / f"{digest}.json.gz"
    sizes = value["artifactByteLengths"]
    if set(sizes) != set(annual) or set(existing) != set(annual.values()):
        raise ValueError("unexpected or missing weather annual payload; county annuals must not ship")
    for digest, artifact in annual.items():
        length = sizes[digest]
        if (type(length) is not int or not 0 < length <= 2_000_000
                or not artifact.is_file() or artifact.stat().st_size != length
                or sha256(artifact.read_bytes()).hexdigest() != digest):
            raise ValueError("staged weather annual integrity differs")
    return {"packaged": True, "baseAnnualCount": len(annual),
            "countyDescriptorCount": ALL["COUNTY"], "countyAnnualCount": 0}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("resources", type=Path)
    parser.add_argument("--manifest-sha256", default="")
    args = parser.parse_args()
    print(json.dumps(verify(args.resources, args.manifest_sha256), sort_keys=True))
