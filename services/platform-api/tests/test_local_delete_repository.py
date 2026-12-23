from __future__ import annotations

import asyncio

from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository


def test_geo_exact_delete_uses_only_separate_connection_and_closes_it() -> None:
    repo = PostgresCatalogRepository("postgresql://ordinary", "postgresql://local-delete")
    calls: list[str] = []

    class LocalDeleteConnection:
        async def fetchval(self, statement, *args):
            calls.append(statement)
            return {"status": "DELETED", "targetReleaseId": str(args[0])}

        async def close(self):
            calls.append("close")

    async def delete_connection():
        calls.append("dedicated connection")
        return LocalDeleteConnection()

    async def ordinary_connection():
        raise AssertionError("An exact delete must never use the ordinary runtime DSN")

    repo._delete_connection = delete_connection  # type: ignore[method-assign]
    repo._connection = ordinary_connection  # type: ignore[method-assign]
    result = asyncio.run(repo.delete_geo_binding_current_exact(
        "11111111-1111-4111-8111-111111111111", "a" * 32,
        "22222222-2222-4222-8222-222222222222"))
    assert result["status"] == "DELETED"
    assert calls[0] == "dedicated connection"
    assert "catalog_delete_geo_binding_exact" in calls[1]
    assert calls[2] == "close"


def test_geo_base_preview_and_exact_delete_use_only_local_delete_connection() -> None:
    repo = PostgresCatalogRepository("postgresql://ordinary", "postgresql://local-delete")
    statements: list[str] = []

    class LocalDeleteConnection:
        async def fetchval(self, statement, *args):
            statements.append(statement)
            return {"fingerprint": "a" * 32} if "preview" in statement else {"status": "DELETED"}

        async def close(self):
            statements.append("close")

    async def delete_connection():
        return LocalDeleteConnection()

    async def ordinary_connection():
        raise AssertionError("GEO base deletion must not use the ordinary runtime DSN")

    repo._delete_connection = delete_connection  # type: ignore[method-assign]
    repo._connection = ordinary_connection  # type: ignore[method-assign]
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    assert asyncio.run(repo.preview_geo_base_current_delete(release))["fingerprint"] == "a" * 32
    assert asyncio.run(repo.delete_geo_base_current_exact(release, "a" * 32, actor))["status"] == "DELETED"
    assert statements == [
        "SELECT public.catalog_geo_base_delete_preview($1::uuid)", "close",
        "SELECT public.catalog_delete_geo_base_exact($1::uuid,$2::text,$3::uuid)", "close",
    ]
