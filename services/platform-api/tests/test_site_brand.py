from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from yhcpower_platform import site_brand
from yhcpower_platform.site_brand import AUTHOR_FILING, FILING_PLACE, BrandedPages, SaveBrand, SiteBrand, filing_number

SHIPPED_LOGO = "/brand/源和储_注册商标_用户提供原图.png"


def client(brand):
    app = FastAPI()
    app.add_middleware(BrandedPages, brand=brand)

    @app.get("/")
    def page():
        return HTMLResponse(f'<html><head><link href="{SHIPPED_LOGO}"></head>登录源和储</html>', headers={"ETag": "x"})

    @app.get("/data")
    def data():
        return JSONResponse({"name": "源和储"})

    @app.get("/brand/{name}")
    def picture(name: str):
        return HTMLResponse("shipped", media_type="image/png")
    return TestClient(app)


def test_pages_show_the_name_and_logo_of_the_site():
    brand = SiteBrand()
    page = client(brand)
    assert "登录源和储" in page.get("/").text and page.get(SHIPPED_LOGO).text == "shipped"
    brand.name, brand.logo = "绿能通", b"own"
    answer = page.get("/")
    assert "登录绿能通" in answer.text and '<meta name="site-brand" content="绿能通">' in answer.text and SHIPPED_LOGO not in answer.text
    assert '<link href="/workspace/brand.png">' in answer.text and '<meta name="site-logo" content="/workspace/brand.png">' in answer.text
    assert int(answer.headers["content-length"]) == len(answer.content) and "etag" not in answer.headers
    assert page.get("/data").json() == {"name": "源和储"}
    assert page.get(SHIPPED_LOGO).content == b"own"
    assert page.head("/").status_code in (200, 405)


@pytest.mark.parametrize("name", ["", "a<b", "x'y", 'x"y', "x\\y", "a\nb", "长" * 41])
def test_a_name_cannot_carry_markup(name):
    with pytest.raises(ValidationError):
        SaveBrand(expectedRevision=1, name=name)


@pytest.mark.parametrize("environment, number", [
    ({"YHCPOWER_PRODUCT_WEB_ORIGIN": "https://yhcpower.com"}, AUTHOR_FILING),
    ({"YHCPOWER_WECHAT_LOGIN_ORIGIN": "https://staging.example.com"}, AUTHOR_FILING),
    ({"YHCPOWER_PRODUCT_WEB_ORIGIN": "https://yhcpower.com", "YHCPOWER_ICP_NUMBER": "京ICP备12345678号-1"}, "京ICP备12345678号-1"),
    ({"YHCPOWER_PRODUCT_WEB_ORIGIN": "https://www.example.com"}, None),
    ({"YHCPOWER_PRODUCT_WEB_ORIGIN": "https://yhcpower.com.example.com"}, None),
    ({}, None)])
def test_the_filing_number_belongs_to_the_address(environment, number):
    assert filing_number(environment) == number


def test_every_public_page_shows_the_filing_number_of_the_site():
    folder = Path(site_brand.__file__).parent / "identity_oem"
    for name in ("product_web_about.html", "product_web_download.html"):
        source = (folder / name).read_text(encoding="utf-8")
        assert source.count(FILING_PLACE) == 1 and "ICP备" not in source
        app = FastAPI()
        app.add_middleware(BrandedPages, brand=SiteBrand(), filing="京ICP备12345678号-1")
        app.get("/")(lambda: HTMLResponse(source))
        page = TestClient(app).get("/").text
        assert '<meta name="site-icp" content="京ICP备12345678号-1">' in page and page.count(">京ICP备12345678号-1</a>") == 1
