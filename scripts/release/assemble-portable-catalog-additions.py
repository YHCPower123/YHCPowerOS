"""Bind consumer snapshots to an existing portable seed and a target environment."""
import argparse
import hashlib
import json
from pathlib import Path


def encode(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode()


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("environment", choices=("staging", "production"))
    for name in ("seed", "tariffs", "plugins", "templates"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--compare-tariffs", type=Path)
    args = parser.parse_args()

    tariffs = read(args.tariffs)
    if args.compare_tariffs and tariffs != read(args.compare_tariffs):
        raise ValueError("the two tariff projections differ")
    templates = read(args.templates)
    if any(country["companies"] for country in templates.values()):
        raise ValueError("company material requires the authenticated server read")
    plugins = read(args.plugins)
    for country, data in plugins.items():
        wind = data["windParameters"]
        mismatches = []
        for row in wind["rows"]:
            record = row["record"]
            if record is None:
                continue
            canonical = json.dumps(record["configuration"], ensure_ascii=False, sort_keys=True,
                                   separators=(",", ":"), allow_nan=False).encode()
            if hashlib.sha256(canonical).hexdigest() != record["contentSha256"]:
                mismatches.append(row["parameterId"])
        if mismatches:
            print(f"{country}: {len(mismatches)}/{len(wind['rows'])} wind parameter hashes mismatched")
            raise ValueError("published wind parameters require source reconciliation")
    raw = encode(dict(environment=args.environment, tariffs=tariffs, plugins=plugins,
                      proposal_templates=templates))
    manifest_path = args.seed / "manifest.json"
    manifest = read(manifest_path)
    manifest["additionsSha256"] = hashlib.sha256(raw).hexdigest()
    manifest_bytes = encode(manifest)
    (args.seed / "additions.json").write_bytes(raw)
    manifest_path.write_bytes(manifest_bytes)
    print(hashlib.sha256(manifest_bytes).hexdigest())


if __name__ == "__main__":
    main()
