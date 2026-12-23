from __future__ import annotations

import asyncio

from yhcpower_platform.catalog_import.repository import InMemoryCatalogImportRepository
from yhcpower_platform.catalog_import.service import CatalogImportService
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository


def record(category: str, release_id: str, object_id: str, version: int, status: str, data: dict[str, object]) -> dict[str, object]:
    return {"release": {"categoryCode": category, "releaseId": release_id, "objectId": object_id, "version": version, "status": status}, "data": data}


def test_published_region_group_catalog_overrides_seed_mapping_but_draft_does_not() -> None:
    async def scenario() -> None:
        catalog = InMemoryCatalogRepository()
        city_release = "00000000-0000-4000-8000-000000001301"
        grid_release = "00000000-0000-4000-8000-000000009999"
        await catalog.save("geo-grid", record("ADMIN_REGION", city_release, "00000000-0000-4000-8000-000000001300", 1, "PUBLISHED", {"regionCode": "CN_C_1301", "displayName": "石家庄市", "level": "CITY"}))
        await catalog.save("geo-grid", record("GRID_AREA", grid_release, "00000000-0000-4000-8000-000000009900", 1, "PUBLISHED", {"gridAreaCode": "CN_RG_13_SOUTH", "displayName": "河北南部地区"}))
        await catalog.save("geo-grid", record("REGION_GRID_BINDING", "00000000-0000-4000-8000-000000008001", "00000000-0000-4000-8000-000000008000", 1, "PUBLISHED", {"regionReleaseId": city_release, "gridAreaReleaseId": grid_release, "isDefault": False}))
        await catalog.save("geo-grid", record("GRID_AREA", "00000000-0000-4000-8000-000000009998", "00000000-0000-4000-8000-000000009901", 1, "DRAFT", {"gridAreaCode": "CN_RG_13_SOUTH", "displayName": "未发布草稿名称"}))

        result = await CatalogImportService(InMemoryCatalogImportRepository(), catalog).list_region_groups("13")
        groups = {item["groupCode"]: item for item in result["items"]}
        assert groups["CN_RG_13_SOUTH"]["displayName"] == "河北南部地区"
        assert groups["CN_RG_13_SOUTH"]["cityRegionCodes"] == ["CN_C_1301"]
        assert groups["CN_RG_13_SOUTH"]["cityNames"] == ["石家庄市"]
        assert groups["CN_RG_13_SOUTH"]["mappingStatus"] == "USER_CONFIRMED_REVIEW_ASSOCIATION"

    asyncio.run(scenario())
