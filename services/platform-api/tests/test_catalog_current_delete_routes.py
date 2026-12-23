from __future__ import annotations

import base64

from fastapi import FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.catalog_runtime.local_delete_auth import LocalCatalogDeleteGate
from yhcpower_platform.catalog_runtime.routes import create_catalog_router as _create_catalog_router



def create_catalog_router(service, delete_gate):
    # This suite isolates the existing local-delete gate after trusted catalog
    # MAINTAIN authorization. Negative catalog-auth cases live in test_catalog_access.
    from yhcpower_platform.catalog_access import CatalogAccessGate, FEATURES
    class AuthorizedService:
        def __getattr__(self, name): return getattr(service,name)
        async def _required(self, catalog_type, release_id):
            return {'release':{'releaseId':release_id,'scopeType':'GLOBAL','ownerOemId':None},'data':{}}
        async def record_country(self, record): return 'CN'
    context={'trustKind':'TEST','provenanceRef':'TEST:delete-gate',
        'subject':{'user':{'contractVersion':'1.0.0','userId':'22222222-2222-4222-8222-222222222222'},'organization':None},
        'edition':{'editionId':'TEST','defaultCountry':'CN','bundledCountries':['CN'],'artifactId':'TEST'},
        'grants':[{'grantRef':'TEST:maintenance','countryCodes':['CN'],'featureCodes':list(FEATURES.values()),'operations':['MAINTAIN'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]}
    return _create_catalog_router(AuthorizedService(),delete_gate,access_gate=CatalogAccessGate(lambda _:context,allow_test=True))

def _authorization(password: str) -> str:
    encoded = base64.b64encode(f"local-admin:{password}".encode()).decode()
    return f"Basic {encoded}"


def test_tou_exact_deletion_requires_local_unlock_and_fingerprint(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_tou_current_delete(self, release_id: str):
            calls.append(("preview", release_id))
            return {"targetReleaseId": release_id, "fingerprint": "a" * 32, "blocked": False}

        async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str):
            calls.append(("delete", release_id, fingerprint, actor_id))
            return {"status": "DELETED", "targetReleaseId": release_id}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/tou-plans/{release}/current-delete"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview", headers=audit).status_code == 401
    assert client.request("DELETE", path, headers=audit,
                          json={"expectedFingerprint": "a" * 32}).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.get(f"{path}/preview", headers=headers).json()["fingerprint"] == "a" * 32
    assert client.request("DELETE", path, headers=headers,
                          json={"expectedFingerprint": "a" * 32}).status_code == 200
    assert calls == [("preview", release), ("delete", release, "a" * 32, actor)]


def test_tou_exact_deletion_is_closed_in_staging(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    app = FastAPI()
    app.include_router(create_catalog_router(object(), LocalCatalogDeleteGate("staging", secret)))
    client = TestClient(app)
    headers = {"X-YHCPower-Actor-Id": "22222222-2222-4222-8222-222222222222",
               "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    path = "/api/v2/admin/catalog/tou-plans/11111111-1111-4111-8111-111111111111/current-delete"
    assert client.get(f"{path}/preview", headers=headers).status_code == 404


def test_retail_exact_delete_requires_local_unlock_and_fingerprint(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_retail_tou_current_delete(self, release_id: str):
            calls.append(("preview", release_id))
            return {"targetReleaseId": release_id, "fingerprint": "c" * 32}

        async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str):
            calls.append(("delete", release_id, fingerprint, actor_id))
            return {"status": "DELETED", "targetReleaseId": release_id}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/retail-tou-tariffs/{release}/current-delete"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview", headers=audit).status_code == 401
    assert client.request("DELETE", path, headers=audit,
                          json={"expectedFingerprint": "c" * 32}).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.get(f"{path}/preview", headers=headers).json()["fingerprint"] == "c" * 32
    assert client.request("DELETE", path, headers=headers,
                          json={"expectedFingerprint": "c" * 32}).json()["status"] == "DELETED"
    assert calls == [("preview", release), ("delete", release, "c" * 32, actor)]

    closed = FastAPI()
    closed.include_router(create_catalog_router(object(), LocalCatalogDeleteGate("staging", secret)))
    assert TestClient(closed).get(f"{path}/preview", headers=headers).status_code == 404


def test_tou_monthly_stop_requires_local_unlock_and_explicit_month(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_tou_monthly_stop(self, release_id: str, month: str):
            calls.append(("preview", release_id, month))
            return {"targetReleaseId": release_id, "effectiveMonth": month, "fingerprint": "a" * 32,
                    "sourcePriceAreaObjectId": "33333333-3333-4333-8333-333333333333",
                    "affectedTargetPriceAreaObjectIds": [], "blocked": False}

        async def stop_tou_monthly(self, release_id: str, month: str, fingerprint: str, actor_id: str):
            calls.append(("stop", release_id, month, fingerprint, actor_id))
            return {"status": "STOPPED", "targetReleaseId": release_id, "effectiveMonth": month}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/tou-plans/{release}/monthly-stop"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview?effectiveMonth=2026-07", headers=audit).status_code == 401
    assert client.post(path, headers=audit, json={"effectiveMonth": "2026-07", "expectedFingerprint": "a" * 32}).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.post(path, headers=headers, json={"effectiveMonth": "2026-13", "expectedFingerprint": "a" * 32}).status_code == 422
    assert client.get(f"{path}/preview?effectiveMonth=2026-07", headers=headers).json()["fingerprint"] == "a" * 32
    assert client.post(path, headers=headers, json={"effectiveMonth": "2026-07", "expectedFingerprint": "a" * 32}).json()["status"] == "STOPPED"
    assert calls == [("preview", release, "2026-07"), ("stop", release, "2026-07", "a" * 32, actor)]

    closed = FastAPI()
    closed.include_router(create_catalog_router(object(), LocalCatalogDeleteGate("staging", secret)))
    assert TestClient(closed).post(path, headers=headers, json={"effectiveMonth": "2026-07", "expectedFingerprint": "a" * 32}).status_code == 404


def test_geo_monthly_stop_uses_the_same_preview_unlock_and_month_contract(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_geo_monthly_stop(self, release_id: str, month: str):
            calls.append(("preview", release_id, month))
            return {"targetReleaseId": release_id, "effectiveMonth": month,
                    "fingerprint": "d" * 32, "blocked": False}

        async def stop_geo_monthly(self, release_id: str, month: str, fingerprint: str, actor_id: str):
            calls.append(("stop", release_id, month, fingerprint, actor_id))
            return {"status": "STOPPED", "targetReleaseId": release_id, "effectiveMonth": month}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/geo-grid/{release}/monthly-stop"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview?effectiveMonth=2026-07", headers=audit).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.get(f"{path}/preview?effectiveMonth=2026-07", headers=headers).json()["fingerprint"] == "d" * 32
    assert client.post(path, headers=headers, json={"effectiveMonth": "2026-13", "expectedFingerprint": "d" * 32}).status_code == 422
    assert client.post(path, headers=headers, json={"effectiveMonth": "2026-07", "expectedFingerprint": "d" * 32}).json()["status"] == "STOPPED"
    assert calls == [("preview", release, "2026-07"), ("stop", release, "2026-07", "d" * 32, actor)]

    closed = FastAPI()
    closed.include_router(create_catalog_router(object(), LocalCatalogDeleteGate("staging", secret)))
    assert TestClient(closed).post(path, headers=headers, json={"effectiveMonth": "2026-07", "expectedFingerprint": "d" * 32}).status_code == 404


def test_geo_binding_exact_deletion_requires_same_local_unlock(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_geo_binding_current_delete(self, release_id: str):
            calls.append(("preview", release_id))
            return {"targetReleaseId": release_id, "fingerprint": "b" * 32, "blocked": False}

        async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str):
            calls.append(("delete", release_id, fingerprint, actor_id))
            return {"status": "DELETED", "targetReleaseId": release_id}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/geo-grid/bindings/{release}/current-delete"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview", headers=audit).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.get(f"{path}/preview", headers=headers).json()["fingerprint"] == "b" * 32
    assert client.request("DELETE", path, headers=headers,
                          json={"expectedFingerprint": "b" * 32}).status_code == 200
    assert calls == [("preview", release), ("delete", release, "b" * 32, actor)]


def test_geo_base_exact_deletion_uses_preview_and_same_local_unlock(tmp_path) -> None:
    secret = tmp_path / "local.secret"
    secret.write_text("local-admin-password-for-catalog-tests", encoding="utf-8")
    calls: list[tuple[str, ...]] = []

    class FakeService:
        async def preview_geo_base_current_delete(self, release_id: str):
            calls.append(("preview", release_id))
            return {"targetReleaseId": release_id, "fingerprint": "c" * 32, "blocked": False}

        async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str):
            calls.append(("delete", release_id, fingerprint, actor_id))
            return {"status": "DELETED", "targetReleaseId": release_id}

    app = FastAPI()
    app.include_router(create_catalog_router(FakeService(), LocalCatalogDeleteGate("dev", secret)))
    client = TestClient(app)
    release = "11111111-1111-4111-8111-111111111111"
    actor = "22222222-2222-4222-8222-222222222222"
    path = f"/api/v2/admin/catalog/geo-grid/base/{release}/current-delete"
    audit = {"X-YHCPower-Actor-Id": actor}
    assert client.get(f"{path}/preview", headers=audit).status_code == 401
    headers = {**audit, "Authorization": _authorization("local-admin-password-for-catalog-tests")}
    assert client.get(f"{path}/preview", headers=headers).json()["fingerprint"] == "c" * 32
    assert client.request("DELETE", path, headers=headers,
                          json={"expectedFingerprint": "c" * 32}).status_code == 200
    assert calls == [("preview", release), ("delete", release, "c" * 32, actor)]
