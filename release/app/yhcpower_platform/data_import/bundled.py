"""Sheets that come with a site update: python -m yhcpower_platform.data_import.bundled <folder>

`index.json` in the folder lists them in order: [{"file": "...", "kind": "proxy-tariffs", "parameters": {"month": "2026-10"}}].
They go through the same checks and the same records as an upload in the admin. Each sheet is published once per site.
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys

from ..admin_staff.policy import Person
from .kinds import ImportError_

# The author the base data of a new site is published under; no signed-in person does this.
SITE = Person("00000000-0000-4000-8000-000000000001", "更新包", owner=True)


async def install(service, folder: Path) -> bool:
    complete = True
    for item in json.loads((folder / "index.json").read_text(encoding="utf-8")):
        name = item["file"]
        try:
            batch = await service.install(item["kind"], item["parameters"], (folder / name).read_bytes(), name, SITE)
        except ImportError_ as error:
            complete = False
            print(f"   没有导入 {name}：{error.message}")
            continue
        if batch is None:
            print(f"   以前已导入，保持现在的数据：{name}")
        else:
            tally = batch["counts"]
            print(f"   已导入 {name}：新增 {tally['added']}，修改 {tally['changed']}，相同 {tally['same']}")
    return complete


def main() -> None:
    from ..main import create_app
    if not asyncio.run(install(create_app().state.data_imports, Path(sys.argv[1]))):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
