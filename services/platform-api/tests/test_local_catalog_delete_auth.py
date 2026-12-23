from __future__ import annotations

import base64

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.catalog_runtime.local_delete_auth import LocalCatalogDeleteGate


def _app(gate: LocalCatalogDeleteGate) -> TestClient:
    app = FastAPI()

    @app.delete("/catalog/delete", dependencies=[Depends(gate)])
    def delete() -> dict[str, str]:
        return {"status": "DELETED"}

    return TestClient(app)


def _authorization(password: str, username: str = "local-admin") -> str:
    value = base64.b64encode(f"{username}:{password}".encode()).decode()
    return f"Basic {value}"


def test_local_delete_is_closed_without_dev_secret(tmp_path) -> None:
    missing = tmp_path / "missing.secret"
    for environment, secret in [("dev", None), ("dev", missing),
                                ("staging", tmp_path / "present.secret"),
                                ("production", tmp_path / "present.secret")]:
        if secret is not None and secret.name == "present.secret":
            secret.write_text("a-long-local-only-administrator-password", encoding="utf-8")
        response = _app(LocalCatalogDeleteGate(environment, secret)).delete(
            "/catalog/delete", headers={"Authorization": _authorization("a-long-local-only-administrator-password")})
        assert response.status_code == 404


def test_local_delete_requires_real_secret_not_actor_header(tmp_path) -> None:
    secret = tmp_path / "admin.secret"
    secret.write_text("a-long-local-only-administrator-password\n", encoding="utf-8")
    client = _app(LocalCatalogDeleteGate("dev", secret))
    assert client.delete("/catalog/delete", headers={"X-YHCPower-Actor-Id": "22222222-2222-4222-8222-222222222222"}).status_code == 401
    assert client.delete("/catalog/delete", headers={"Authorization": _authorization("wrong")}).status_code == 401
    assert client.delete("/catalog/delete", headers={"Authorization": _authorization("a-long-local-only-administrator-password", "actor")}).status_code == 401
    result = client.delete("/catalog/delete", headers={"Authorization": _authorization("a-long-local-only-administrator-password")})
    assert result.status_code == 200
    assert result.json() == {"status": "DELETED"}


def test_short_secret_does_not_enable_delete(tmp_path) -> None:
    secret = tmp_path / "admin.secret"
    secret.write_text("short", encoding="utf-8")
    assert _app(LocalCatalogDeleteGate("dev", secret)).delete("/catalog/delete").status_code == 404
