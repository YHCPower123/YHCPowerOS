"""Read a disposable PostgreSQL TOU fixture through the real repository/service."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService


async def main() -> None:
    class PreCountryMigrationRepository(PostgresCatalogRepository):
        # This script is invoked only against migration 000022–000031 replay
        # checkpoints. Their approved catalog is Chinese and predates the
        # formal country identity tables. Production repository never guesses.
        async def get_price_area_locale(self, price_area_object_id: str) -> dict[str, str]:
            return {"countryCode": "CN", "timeZone": "Asia/Shanghai"}

    repository = PreCountryMigrationRepository(os.environ["CATALOG_TEST_DSN"])
    result = await CatalogService(repository).select_price_area_effective(
        "tou-plans", os.environ["CATALOG_TEST_AREA_ID"], "2026-07", country_code="CN"
    )
    expected_status = os.environ["CATALOG_TEST_EXPECTED_STATUS"]
    assert result["status"] == expected_status, (expected_status, result)
    if expected_status == "RESOLVED":
        release = result["record"]["release"]
        assert release["releaseId"] == os.environ["CATALOG_TEST_EXPECTED_RELEASE_ID"]
        release_schema = json.loads(
            (Path(__file__).resolve().parents[2] / "contracts/catalog/release/v1/schema.json").read_text(encoding="utf-8")
        )
        assert not (set(release) - set(release_schema["properties"])), release
    else:
        assert result["record"] is None, result


if __name__ == "__main__":
    asyncio.run(main())
