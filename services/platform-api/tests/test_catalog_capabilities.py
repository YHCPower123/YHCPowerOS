from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx

from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

from test_catalog_distribution import snapshot


def _manifest(tmp_path: Path) -> Path:
    path = tmp_path / "version.json"
    path.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0",
        "gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,
        "builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0030"}), encoding="utf-8")
    return path


def test_capabilities_are_three_non_data_descriptors(tmp_path: Path) -> None:
    app = create_app(settings=Settings(environment="dev", version_manifest_path=_manifest(tmp_path)),
                     catalog_data_revision=lambda: 7)

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v1/admin/data-capabilities")
            assert response.status_code == 200, response.text
            body = response.json()
            assert [item["capabilityId"] for item in body["capabilities"]] == ["GEO", "TOU", "PROXY_TARIFF"]
            assert all(item["version"] == "1.0.0" for item in body["capabilities"])
            assert all(item["compatibleDataContractVersions"] == ["1.0.0", "2.0.0", "3.0.0"]
                       for item in body["capabilities"])
            assert all("records" not in item and "prices" not in item for item in body["capabilities"])
            assert all(item["runtimeTargets"] == ["PLATFORM_API"] for item in body["capabilities"])
            assert all(item["plannedRuntimeTargets"] == ["DESKTOP_LOCAL", "MINI_APP_CACHE"]
                       for item in body["capabilities"])
            assert body["dataContent"]["formalRevision"] == 7
            assert body["dataContent"]["status"] == "PENDING"

    asyncio.run(scenario())


def test_distribution_requires_ready_revision_and_rejects_oem(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "artifacts")
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    revision = 7

    async def read_revision() -> int:
        return revision

    app = create_app(settings=Settings(environment="dev", version_manifest_path=_manifest(tmp_path)),
                     catalog_data_store=store, catalog_data_revision=read_revision)

    async def scenario() -> None:
        nonlocal revision
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            status = await client.get("/api/v1/catalog-data/status")
            assert status.json()["status"] == "READY"
            current = await client.get("/api/v1/catalog-data/manifest")
            assert current.status_code == 200 and current.json()["packageId"] == manifest["packageId"]
            assert current.headers["etag"] == f'"{manifest["packageId"]}"'
            chunk = await client.get(f'/api/v1/catalog-data/packages/{manifest["packageId"]}/chunks/geo-grid.json')
            assert chunk.status_code == 200 and chunk.content == store.chunk(manifest["packageId"], "geo-grid.json")
            assert (await client.get("/api/v1/catalog-data/manifest?scopeType=OEM")).status_code == 403
            revision = 8
            assert (await client.get("/api/v1/catalog-data/status")).json()["status"] == "PENDING"
            assert (await client.get("/api/v1/catalog-data/manifest")).status_code == 409
            assert (await client.get(f'/api/v1/catalog-data/packages/{manifest["packageId"]}/chunks/geo-grid.json')).status_code == 409

    asyncio.run(scenario())


def test_production_distribution_is_closed_without_real_auth(tmp_path: Path) -> None:
    app = create_app(settings=Settings(environment="production", version_manifest_path=_manifest(tmp_path)),
                     catalog_data_revision=lambda: 7)

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get("/api/v1/catalog-data/status")).status_code == 503
            assert (await client.get("/api/v1/catalog-data/manifest")).status_code == 503

    asyncio.run(scenario())


def test_corrupt_artifact_reports_failed_but_never_downloads(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "artifacts")
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    corrupt = store.root / manifest["packageId"] / "geo-grid.json"
    corrupt.write_bytes(b"tampered")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=_manifest(tmp_path)),
                     catalog_data_store=store, catalog_data_revision=lambda: 7)

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            status = await client.get("/api/v1/catalog-data/status")
            assert status.status_code == 200 and status.json()["status"] == "FAILED"
            assert status.json()["error"] == "ARTIFACT_STORE_INVALID"
            admin = await client.get("/api/v1/admin/data-capabilities")
            assert admin.status_code == 200 and admin.json()["dataContent"]["status"] == "FAILED"
            assert (await client.get("/api/v1/catalog-data/manifest")).status_code == 409
            assert (await client.get(f'/api/v1/catalog-data/packages/{manifest["packageId"]}/chunks/geo-grid.json')).status_code == 409

    asyncio.run(scenario())
    assert corrupt.read_bytes() == b"tampered"
