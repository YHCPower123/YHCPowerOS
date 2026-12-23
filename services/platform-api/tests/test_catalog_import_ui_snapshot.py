from __future__ import annotations

import asyncio
import hashlib
import json

import pytest

from yhcpower_platform.catalog_import.ui_snapshot import CatalogUiSnapshotCache


def test_snapshot_is_deterministic_single_flight_and_strong_etag() -> None:
    async def scenario() -> None:
        cache = CatalogUiSnapshotCache()
        builds = 0

        async def generation(_: str) -> tuple[int, str]:
            return 7, "2026-09-24T00:00:00Z"

        async def build(catalog_type: str, value: int, updated_at: str) -> dict[str, object]:
            nonlocal builds
            builds += 1
            await asyncio.sleep(0.01)
            return {"sourceUpdatedAt": updated_at, "generation": value, "catalogType": catalog_type, "values": [0, None, ""]}

        results = await asyncio.gather(*(cache.get("tou-plans", generation, build) for _ in range(12)))
        assert builds == 1
        assert len({result.body for result in results}) == 1
        assert results[0].etag == f'"{hashlib.sha256(results[0].body).hexdigest()}"'
        assert json.loads(results[0].body) == {
            "catalogType": "tou-plans",
            "generation": 7,
            "sourceUpdatedAt": "2026-09-24T00:00:00Z",
            "values": [0, None, ""],
        }

    asyncio.run(scenario())


def test_only_one_snapshot_rebuild_runs_globally_and_generation_cas_retries_once() -> None:
    async def scenario() -> None:
        cache = CatalogUiSnapshotCache()
        generations = {key: 1 for key in ("geo-grid", "tou-plans", "proxy-tariffs")}
        active = 0
        max_active = 0
        geo_builds = 0

        async def generation(catalog_type: str) -> tuple[int, str]:
            value = generations[catalog_type]
            return value, f"2026-09-24T00:00:0{value}Z"

        async def build(catalog_type: str, value: int, updated_at: str) -> dict[str, object]:
            nonlocal active, max_active, geo_builds
            active += 1
            max_active = max(max_active, active)
            await asyncio.sleep(0.01)
            active -= 1
            if catalog_type == "geo-grid":
                geo_builds += 1
                if geo_builds == 1:
                    generations[catalog_type] = 2
            return {"catalogType": catalog_type, "generation": value, "sourceUpdatedAt": updated_at}

        results = await asyncio.gather(*(cache.get(key, generation, build) for key in generations))
        assert max_active == 1
        assert geo_builds == 2
        geo = next(result for result in results if json.loads(result.body)["catalogType"] == "geo-grid")
        assert geo.generation == 2
        assert json.loads(geo.body)["generation"] == 2

    asyncio.run(scenario())


def test_failed_refresh_serves_previous_bytes_and_capacity_stays_bounded() -> None:
    async def scenario() -> None:
        cache = CatalogUiSnapshotCache(
            max_snapshot_bytes_per_key=256,
            max_snapshot_bytes=768,
            max_replacement_peak_bytes=1024,
            max_region_entries=3,
            max_region_bytes_per_entry=32,
            max_region_bytes=64,
        )
        state = {"generation": 1, "fail": False}

        async def generation(_: str) -> tuple[int, str]:
            return state["generation"], f"2026-09-24T00:00:0{state['generation']}Z"

        async def build(catalog_type: str, value: int, updated_at: str) -> dict[str, object]:
            if state["fail"]:
                raise RuntimeError("refresh failed")
            return {"catalogType": catalog_type, "generation": value, "sourceUpdatedAt": updated_at, "payload": "x" * 32}

        original = await cache.get("geo-grid", generation, build)
        state.update(generation=2, fail=True)
        stale = await cache.get("geo-grid", generation, build)
        assert stale.stale and stale.refresh_failed
        assert stale.body == original.body and stale.etag == original.etag

        for index in range(5):
            await cache.put_region(f"region-{index}", b"x" * 24)
        assert await cache.get_region("region-0") is None
        assert cache.region_bytes <= 64
        assert cache.snapshot_bytes <= 768
        assert cache.max_observed_replacement_peak <= 1024
        assert cache.total_bytes <= 832

    asyncio.run(scenario())


def test_oversize_snapshot_bypasses_storage_and_reports_a_monotonic_counter() -> None:
    async def scenario() -> None:
        cache = CatalogUiSnapshotCache(max_snapshot_bytes_per_key=32)

        async def generation(_: str) -> tuple[int, str]:
            return 1, "2026-09-24T00:00:00Z"

        async def build(catalog_type: str, value: int, updated_at: str) -> dict[str, object]:
            return {"catalogType": catalog_type, "generation": value, "sourceUpdatedAt": updated_at, "payload": "x" * 64}

        first = await cache.get("geo-grid", generation, build)
        second = await cache.get("geo-grid", generation, build)
        assert first.cache_status == second.cache_status == "bypass"
        assert first.snapshot_cache_bytes == second.snapshot_cache_bytes == 0
        assert first.snapshot_bypass_count == 1
        assert second.snapshot_bypass_count == 2

    asyncio.run(scenario())


def test_invalid_key_and_request_time_timestamp_are_rejected() -> None:
    async def scenario() -> None:
        cache = CatalogUiSnapshotCache()

        async def generation(_: str) -> tuple[int, str]:
            return 1, "2026-09-24T00:00:00Z"

        async def build(catalog_type: str, value: int, updated_at: str) -> dict[str, object]:
            return {"catalogType": catalog_type, "generation": value, "sourceUpdatedAt": updated_at, "generatedAt": updated_at}

        with pytest.raises(ValueError):
            await cache.get("other", generation, build)
        with pytest.raises(ValueError, match="request-time timestamps"):
            await cache.get("geo-grid", generation, build)

    asyncio.run(scenario())
