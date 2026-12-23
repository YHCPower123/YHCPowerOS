"""Build the approved CN 2024 weather snapshot from exact published records."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import shutil
import tarfile


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def prepare(base_path, counties_path, archive_path, output):
    manifest = json.loads(base_path.read_bytes())
    counties = [json.loads(line) for line in counties_path.read_bytes().splitlines()]
    rows = sorted(manifest["baseResources"] + counties, key=lambda row: row["regionObjectId"])
    regions = {row["regionObjectId"]: row for row in manifest["regions"]}
    if Counter(row["level"] for row in rows) != {"PROVINCE": 34, "CITY": 392, "COUNTY": 3209}:
        raise ValueError("unexpected wind and solar coverage")
    if len({row["regionObjectId"] for row in rows}) != len(rows):
        raise ValueError("duplicate weather region")

    metadata = {}
    descriptors = []
    hashes = set()
    for row in rows:
        identity = row["regionObjectId"]
        region = regions[identity]
        if (row["countryCode"], row["year"], row["level"], row["regionReleaseId"]) != (
            "CN", 2024, region["level"], region["regionReleaseId"],
        ):
            raise ValueError(f"region mismatch: {identity}")
        body = canonical({key: value for key, value in row.items() if key != "resourceVersion"})
        if hashlib.sha256(body.encode()).hexdigest() != row["resourceVersion"]:
            raise ValueError(f"metadata mismatch: {identity}")
        digest = row["artifactSha256"]
        if not re.fullmatch(r"[0-9a-f]{64}", digest) or digest in hashes:
            raise ValueError(f"invalid or duplicate annual digest: {identity}")
        hashes.add(digest)
        metadata[identity] = body
        descriptor = {key: row[key] for key in ("regionObjectId", "year", "level", "resourceVersion", "displayName")}
        qualities = {row["summary"][field["code"]]["quality"] for field in manifest["fields"]}
        descriptor["quality"] = "BLOCK" if "BLOCK" in qualities else "WARNING" if "WARNING" in qualities else "INFO"
        descriptors.append(descriptor)

    annual = output / "annual"
    annual.mkdir(parents=True, exist_ok=False)
    sizes = {}
    with tarfile.open(archive_path, "r:") as archive:
        for entry in archive:
            match = re.fullmatch(r"annual/([0-9a-f]{64})\.json\.gz", entry.name)
            if entry.isdir() and entry.name == "annual":
                continue
            if not entry.isfile() or not match or not 0 < entry.size <= 2_000_000:
                raise ValueError(f"unexpected artifact: {entry.name}")
            digest = match.group(1)
            if digest not in hashes or digest in sizes:
                raise ValueError(f"unexpected or duplicate artifact: {digest}")
            with archive.extractfile(entry) as stream:
                data = stream.read()
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"annual digest mismatch: {digest}")
            with (annual / f"{digest}.json.gz").open("xb") as stream:
                stream.write(data)
            sizes[digest] = len(data)
    if set(sizes) != hashes:
        raise ValueError("weather annual artifact missing")

    manifest.update(baseResources=rows, resources=descriptors,
                    baseMetadataCanonicalJson=metadata, artifactByteLengths=sizes)
    path = output / "manifest.json"
    path.write_bytes((canonical(manifest) + "\n").encode())
    print(json.dumps({"regions": len(rows), "annualBytes": sum(sizes.values()),
                      "manifestSha256": hashlib.sha256(path.read_bytes()).hexdigest()}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("base", "counties", "archive", "output"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    prepare(args.base, args.counties, args.archive, args.output)
