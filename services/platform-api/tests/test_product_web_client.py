"""The built desktop frontend is served to browsers; the mini program keeps its own page."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_web_login import SESSION, WebLogin

ORIGIN = "https://web.example.test"


class Official:
    mini_product = False


@pytest.fixture
def folder(tmp_path):
    client = tmp_path / "client"
    for name in ("assets/app.js", "brand/logo.png", "visual-v62/vendor/three.js", "models3d/thumbs/a.webp"):
        path = client / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(name)
    (client / "index.html").write_text("<title>client</title>")
    (tmp_path / "secret.txt").write_text("secret")
    return client


def browser(client_dir):
    app = FastAPI()
    app.include_router(WebLogin(Official(), None, ORIGIN, client_dir=client_dir).router())
    return TestClient(app, base_url=ORIGIN)


def test_browser_gets_the_client_and_the_mini_program_keeps_its_page(folder):
    web = browser(folder)
    page = web.get("/")
    assert page.text == "<title>client</title>"
    assert page.headers["cache-control"] == "no-store"
    assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
    old = web.get("/workspace?entry=mini")
    assert old.status_code == 200 and old.text != page.text
    assert "<title>client</title>" not in web.get("/?entry=mini").text


def test_client_files_stay_inside_their_folders(folder):
    web = browser(folder)
    for name in ("assets/app.js", "brand/logo.png", "visual-v62/vendor/three.js", "models3d/thumbs/a.webp"):
        assert web.get("/" + name).text == name
    for name in ("assets/none.js", "visual-v62/", "visual-v62/%2e%2e/index.html", "visual-v62/%2e%2e/%2e%2e/secret.txt", "index.html"):
        assert web.get("/" + name).status_code == 404


def test_calculation_model_is_a_versioned_file_for_signed_in_users(folder):
    class Accounts:
        async def authenticate_token(self, token):
            if token != "t" * 43:
                raise AccountError("ACCOUNT_SESSION_REQUIRED", 401)
            return {"userId": "u"}

    name = "/model/0123456789abcdef/engine.json"
    (folder / name[1:]).parent.mkdir(parents=True)
    (folder / name[1:]).write_text("{}")
    app = FastAPI()
    app.include_router(WebLogin(Official(), Accounts(), ORIGIN, client_dir=folder).router())
    web = TestClient(app, base_url=ORIGIN)
    assert web.get(name).status_code == 401
    signed_in = {"cookie": f"{SESSION}={'t' * 43}"}
    reply = web.get(name, headers=signed_in)
    assert reply.text == "{}" and reply.headers["cache-control"].startswith("private")
    for other in ("/model/engine.json", "/model/0123456789abcdef/", "/model/%2e%2e/%2e%2e/secret.txt"):
        assert web.get(other, headers=signed_in).status_code == 404


def test_without_a_client_the_old_page_stays(folder):
    web = browser(None)
    assert web.get("/").status_code == 200
    assert web.get("/assets/app.js").status_code == 404


def test_simulation_reads_need_a_signed_in_user_and_stay_reads():
    from yhcpower_platform.identity_oem.product_web_login import WebLogin as Gate

    class Request:
        def __init__(self, method, path):
            self.method, self.url = method, type("Url", (), {"path": path})()

    allowed = [
        "/api/v2/catalog/product-scenes", "/api/v2/catalog/product-scenes/PV-C-1/methods",
        "/api/v2/catalog/wind-parameters/head", "/api/v2/catalog/weather-resources/annual",
        "/api/v2/catalog/load-policy/current", "/api/v2/catalog/calculation-rules/current", "/api/v2/catalog/proxy-tariff-rules",
        "/api/v2/catalog/proxy-tariffs/effective", "/api/v2/catalog/retail-tou-tariffs/residential/effective", "/api/v2/system/simulation-presets/releases/r1",
        "/api/v2/system/financial-capability", "/api/v2/system/data-recognition-plugin",
        "/api/v2/catalog/realtime-tariffs/month", "/api/v2/catalog/realtime-tariffs/year",
    ]
    for path in allowed:
        assert Gate.consumer_route(Request("GET", path)), path
        for method in ("POST", "PUT", "DELETE"):
            assert not Gate.consumer_route(Request(method, path)), (method, path)
    for path in ("/api/v2/admin/system/data-recognition-plugins", "/api/v2/admin/calculation-rules/GRID_CAPACITY", "/api/v2/catalog/load-policy/drafts",
                 "/api/v2/system/simulation-presets/PV/publish", "/api/v2/catalog/weather-resources/annual/x",
                 "/api/v2/catalog/realtime-tariffs/current"):
        assert not Gate.consumer_route(Request("GET", path)), path
