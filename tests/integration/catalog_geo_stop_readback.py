"""Isolated PostgreSQL GEO stop readback through the production service path."""

from __future__ import annotations

import asyncio
import base64
import json
from copy import deepcopy
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "platform-api" / "src"))

from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_access import CatalogAccessGate
from yhcpower_platform.catalog_runtime.routes import create_catalog_router
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.local_delete_auth import LocalCatalogDeleteGate
from fastapi import FastAPI
import httpx


def uid(number: int) -> str:
    return f"00000000-0000-4000-8000-{number:012d}"


async def main() -> None:
    service = CatalogService(PostgresCatalogRepository(os.environ["CATALOG_TEST_URL"]))

    async def read(month: str) -> dict:
        return await service.resolve_price_area(
            country_code="CN", province_object_id=uid(11), city_object_id=None,
            county_object_id=None, grid_area_object_id=None,
            requested_price_area_object_id=uid(1), effective_at="2099-12-17T14:23:00Z", business_month=month,
        )

    january = await read("2026-01")
    february = await read("2026-02")
    assert january["status"] == "RESOLVED", january
    assert january["priceAreaObjectId"] == uid(1), january
    assert february["status"] == "STOPPED", february
    options = await service.list_published_geo_options("CN", "2099-12-17T14:23:00Z", business_month="2026-02")
    assert all(item["priceAreaObjectId"] != uid(1) for item in options["priceAreas"]), options
    if os.environ.get("CATALOG_TEST_EXPECT_MARCH") == "1":
        march = await read("2026-03")
        assert march["status"] == "RESOLVED", march
        assert march["priceAreaReleaseId"] == uid(104), march
        return

    # Exercise the exact Admin route with the restricted deletion role, not
    # postgres/superuser. The same local unlock must protect preview and POST.
    with tempfile.TemporaryDirectory(prefix="yhcpower-geo-stop-") as directory:
        secret = Path(directory) / "unlock.txt"
        secret.write_text("local-administrator-unlock-for-isolated-stop-test", encoding="utf-8")
        restricted = CatalogService(PostgresCatalogRepository(
            os.environ["CATALOG_TEST_URL"],
            local_delete_database_url=os.environ["CATALOG_DELETE_TEST_URL"],
        ))
        app = FastAPI()
        context=deepcopy(json.loads((ROOT/'tests/fixtures/catalog-access-behavior.json').read_text())['cases'][0]['input']['context'])
        context['grants']=[{'grantRef':'TEST:isolated-geo-stop','countryCodes':['CN'],'featureCodes':['GEO_GRID'],
          'operations':['MAINTAIN'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]
        app.include_router(create_catalog_router(restricted, LocalCatalogDeleteGate("dev", secret),access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
        path = f"/api/v2/admin/catalog/geo-grid/{uid(106)}/monthly-stop"
        audit = {"X-YHCPower-Actor-Id": uid(999)}
        encoded = base64.b64encode(
            b"local-admin:local-administrator-unlock-for-isolated-stop-test").decode("ascii")
        headers = {**audit, "Authorization": f"Basic {encoded}"}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            denied = await client.get(f"{path}/preview", params={"effectiveMonth": "2026-02"}, headers=audit)
            assert denied.status_code == 401, denied.text
            preview = await client.get(f"{path}/preview", params={"effectiveMonth": "2026-02"}, headers=headers)
            assert preview.status_code == 200, preview.text
            assert preview.json()["blocked"] is False, preview.json()
            applied = await client.post(path, headers=headers, json={
                "effectiveMonth": "2026-02", "expectedFingerprint": preview.json()["fingerprint"]})
            assert applied.status_code == 200, applied.text
            assert applied.json()["status"] == "STOPPED", applied.json()


if __name__ == "__main__":
    asyncio.run(main())
