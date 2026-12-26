"""Read published supplemental desktop data through the release API image."""
import argparse
import asyncio
import json
import os

from yhcpower_platform.desktop_data import COUNTRIES, export_plugins, export_tariffs, export_templates


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("tariffs", "plugins", "templates"))
    parser.add_argument("--month", default="2026-11", help="the business month of the price areas")
    args = parser.parse_args()
    database = os.environ.get("DATABASE_URL")
    if not database:
        with open("/proc/1/environ", "rb") as process:
            database = next(entry.split(b"=", 1)[1].decode() for entry in process.read().split(b"\0")
                            if entry.startswith(b"DATABASE_URL="))
    extra = (args.month,) if args.kind == "tariffs" else ()
    export = {"tariffs": export_tariffs, "plugins": export_plugins, "templates": export_templates}
    print(json.dumps(asyncio.run(export[args.kind](database, tuple(COUNTRIES), *extra)), ensure_ascii=True, separators=(",", ":")))
