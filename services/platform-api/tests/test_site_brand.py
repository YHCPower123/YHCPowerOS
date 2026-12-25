from fastapi import FastAPI
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from yhcpower_platform.site_brand import BrandedPages, SaveBrand, SiteBrand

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
