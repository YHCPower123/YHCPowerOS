"""Packs the published data of this site for others: python -m yhcpower_platform.data_supply.build

Runs as a process of its own, because it holds a lot in memory for a few minutes. The result is a folder with one file
per kind and scope (kinds.py), named after its content, and index.json, which is replaced last.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
import time

import asyncpg

from .content import ALLOWED, MEMBERS, RETIRED
from .kinds import CLIMATE_TABLE, EVERYONE, KINDS, Places, dumps, read_units

FOLDER = "YHCPOWER_DATA_SUPPLY_DIR"
FORMAT = 2  # 1 knew only one country
LAYOUT = 3  # of index.json, which only this program reads; 3 has the parts without what is for members
KEEP_SECONDS = 2 * 86400  # A site may still be loading the parts of the index before this one.
CLIMATE_FOLDER = "climate"


def content_roots(environment=os.environ) -> dict[str, Path]:
    """Where the pictures and 3D files of this site lie. The names are the ones used between sites."""
    from ..models3d.service import INTERIORS
    release = Path(environment.get("YHCPOWER_VERSION_MANIFEST") or "/nonexistent/manifest.json").parent
    knowledge = environment.get("YHCPOWER_KNOWLEDGE_MEDIA_ROOT")
    return {"web/models3d": release / "web/models3d", "web/visual-v62": release / "web/visual-v62", "interior": INTERIORS,
            "knowledge-v2": Path(knowledge) if knowledge else release / "knowledge-v2"}


def climate_root(environment=os.environ) -> Path:
    return Path(environment.get("YHCPOWER_CATALOG_ARTIFACT_DIR") or "/nonexistent") / "weather-resource" / "annual"


def program(environment=os.environ) -> str:
    """The installed version; a new one may bring other pictures or read the data differently."""
    try:
        return str(json.loads(Path(environment["YHCPOWER_VERSION_MANIFEST"]).read_text(encoding="utf-8"))["gitCommit"])
    except (OSError, ValueError, KeyError, TypeError):
        return ""


class Hashes:
    """Reading hundreds of MB again every time would take minutes; a file with the same size and time is the same."""

    def __init__(self, path: Path):
        self.path, self.now = path, {}
        try:
            self.before = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.before = {}

    def of(self, name: str, path: Path) -> tuple[str, int]:
        info = path.stat()
        stamp = [info.st_size, info.st_mtime_ns]
        known = self.before.get(name)
        value = known[2] if known and known[:2] == stamp else hashlib.sha256(path.read_bytes()).hexdigest()
        self.now[name] = [*stamp, value]
        return value, info.st_size


def write(path: Path, data: bytes) -> None:
    temporary = path.with_name(path.name + ".new")
    temporary.write_bytes(data)
    os.replace(temporary, path)


async def build(connection, folder: Path, roots: dict[str, Path], climate: Path) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    hashes, parts, files = Hashes(folder / "hashes.json"), {}, {}
    # One moment for everything, so that prices and the areas they belong to fit together.
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        sequence = await clock(connection)
        schema = await connection.fetchval("SELECT max(version) FROM public.schema_migration")
        places = await Places.read(connection)
        for kind in KINDS:
            for scope in (*places.countries, *(sorted(places.names) if kind.regional else [EVERYONE])):
                units = await read_units(connection, kind, places, scope)
                listed = []
                if kind.key == "climate":
                    for unit, tables in list(units.items()):
                        name = tables[CLIMATE_TABLE][0]["artifactSha256"]
                        path = climate / f"{name}.json.gz"
                        if not path.is_file():
                            del units[unit]  # Without its hours the description is of no use.
                            continue
                        value, size = hashes.of(f"{CLIMATE_FOLDER}/{path.name}", path)
                        listed.append({"path": f"{CLIMATE_FOLDER}/{path.name}", "sha256": value, "bytes": size})
                        files[value] = [str(path), size]
                for prefix in kind.files if scope == EVERYONE else ():
                    root = roots[prefix]
                    for path in sorted(item for item in root.rglob("*") if item.is_file()) if root.is_dir() else ():
                        name = f"{prefix}/{path.relative_to(root).as_posix()}"
                        if not ALLOWED.fullmatch(name) or RETIRED.match(name):
                            continue
                        value, size = hashes.of(name, path)
                        listed.append({"path": name, "sha256": value, "bytes": size})
                        files[value] = [str(path), size]
                if not units and not listed:
                    continue

                async def pack(rows) -> dict:
                    body = dumps({"kind": kind.key, "province": scope, "units": units, "files": rows}, sort_keys=True, separators=(",", ":")).encode()
                    packed = await asyncio.to_thread(gzip.compress, body, 6, mtime=0)
                    name = hashlib.sha256(packed).hexdigest()
                    if not (folder / f"{name}.gz").is_file():
                        write(folder / f"{name}.gz", packed)
                    return {"sha256": name, "bytes": len(packed), "units": len(units), "files": sorted({row["sha256"] for row in rows}),
                            "fileBytes": sum(row["bytes"] for row in rows)}
                parts[f"{kind.key}/{scope}"] = part = await pack(listed)
                free = [row for row in listed if not row["path"].startswith(MEMBERS)]
                if len(free) < len(listed):
                    part["sample"] = await pack(free)
    index = {"format": FORMAT, "layout": LAYOUT, "schema": schema, "sequence": sequence, "program": program(), "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "provinces": places.names, "countries": places.countries, "country": places.country, "parts": parts, "files": files}
    write(folder / "hashes.json", json.dumps(hashes.now).encode())
    write(folder / "index.json", json.dumps(index, ensure_ascii=False).encode())
    used = {row["sha256"] for part in parts.values() for row in (part, part.get("sample", part))}
    for path in folder.glob("*.gz"):
        if path.stem not in used and path.stat().st_mtime < time.time() - KEEP_SECONDS:
            path.unlink(missing_ok=True)
    return index


async def clock(connection) -> int:
    """Grows with every publication. Products and the like have it through their own counters (migration 000143)."""
    return int(await connection.fetchval("SELECT coalesce(sum(sequence),0) FROM public.publication_clock"))


async def main() -> None:
    connection = await asyncpg.connect(os.environ["DATABASE_URL"])
    try:
        index = await build(connection, Path(os.environ[FOLDER]), content_roots(), climate_root())
    finally:
        await connection.close()
    print(f"{len(index['parts'])} parts, {len(index['files'])} files")


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
