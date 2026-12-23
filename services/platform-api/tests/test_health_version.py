from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI
from pydantic import SecretStr

from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


VALID_MANIFEST: dict[str, str] = {
    "contractVersion": "1.0.0",
    "applicationVersion": "0.1.0",
    "gitCommit": "20c70f019601353bcf0cf7df940cfe0a5e732d02",
    "buildId": "build-20260921-001",
    "artifactSha256": "34f4afef47b9f5f5008936390948c36e32d79bd6fea39a80dceecf2991b594d2",
    "builtAt": "2026-09-21T00:00:00Z",
    "schemaVersion": "0001",
}


def write_manifest(path: Path, manifest: dict[str, Any] | None = None) -> Path:
    path.write_text(json.dumps(manifest or VALID_MANIFEST), encoding="utf-8")
    return path


def make_settings(manifest_path: Path) -> Settings:
    return Settings(
        environment="dev",
        version_manifest_path=manifest_path,
        database_url=SecretStr("postgresql://app:top-secret@db.internal/yhcpower"),
    )


def get(app: FastAPI, path: str) -> httpx.Response:
    async def send_request() -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            return await client.get(path)

    return asyncio.run(send_request())


def test_live_is_process_only_and_never_calls_database(tmp_path: Path) -> None:
    calls = 0

    async def database_probe() -> None:
        nonlocal calls
        calls += 1
        raise AssertionError("live endpoint must not call the database")

    app = create_app(
        settings=make_settings(write_manifest(tmp_path / "version.json")),
        database_probe=database_probe,
    )
    response = get(app, "/health/live")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "platform-api",
        "environment": "dev",
    }
    assert calls == 0


def test_ready_reports_database_success(tmp_path: Path) -> None:
    async def database_probe() -> None:
        return None

    app = create_app(
        settings=make_settings(write_manifest(tmp_path / "version.json")),
        database_probe=database_probe,
    )
    response = get(app, "/health/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "service": "platform-api",
        "environment": "dev",
        "database": "ready",
    }


def test_ready_sanitizes_database_failures(tmp_path: Path) -> None:
    async def database_probe() -> None:
        raise RuntimeError(
            "could not connect to postgresql://app:top-secret@db.internal/yhcpower"
        )

    app = create_app(
        settings=make_settings(write_manifest(tmp_path / "version.json")),
        database_probe=database_probe,
    )
    response = get(app, "/health/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "not_ready",
        "service": "platform-api",
        "environment": "dev",
        "database": "unavailable",
    }
    for sensitive_text in (
        "postgresql://",
        "top-secret",
        "db.internal",
        "RuntimeError",
        "traceback",
    ):
        assert sensitive_text not in response.text


def test_version_combines_deployment_environment_with_one_manifest(tmp_path: Path) -> None:
    manifest_path = write_manifest(tmp_path / "version.json")
    app = create_app(settings=make_settings(manifest_path))

    response = get(app, "/version")

    assert response.status_code == 200
    assert response.json() == {**VALID_MANIFEST, "environment": "dev"}
    assert set(response.json()) == {
        "contractVersion",
        "applicationVersion",
        "environment",
        "gitCommit",
        "buildId",
        "artifactSha256",
        "builtAt",
        "schemaVersion",
    }


def test_version_does_not_fake_success_when_manifest_is_missing(tmp_path: Path) -> None:
    app = create_app(settings=make_settings(tmp_path / "missing.json"))

    response = get(app, "/version")

    assert response.status_code == 503
    assert response.json() == {"detail": "version manifest unavailable"}


def test_version_rejects_invalid_semver_and_non_timestamp_dates(tmp_path: Path) -> None:
    for field, invalid_value in (
        ("applicationVersion", "0.1.0-01"),
        ("builtAt", "2026-09-21Z"),
    ):
        invalid_manifest = {**VALID_MANIFEST, field: invalid_value}
        app = create_app(
            settings=make_settings(
                write_manifest(tmp_path / f"invalid-{field}.json", invalid_manifest)
            )
        )

        response = get(app, "/version")

        assert response.status_code == 503
        assert response.json() == {"detail": "version manifest unavailable"}


def test_version_rejects_invalid_manifest_without_leaking_it(tmp_path: Path) -> None:
    invalid = {
        **VALID_MANIFEST,
        "artifactSha256": "not-a-digest",
        "databaseUrl": "postgresql://app:top-secret@db.internal/yhcpower",
    }
    app = create_app(
        settings=make_settings(write_manifest(tmp_path / "version.json", invalid))
    )

    response = get(app, "/version")

    assert response.status_code == 503
    assert response.json() == {"detail": "version manifest unavailable"}
    for sensitive_text in ("postgresql://", "top-secret", "db.internal", "not-a-digest"):
        assert sensitive_text not in response.text
