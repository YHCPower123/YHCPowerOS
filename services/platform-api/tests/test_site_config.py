"""Settings made in the admin: kept encrypted, handed to the same readers as files put there by hand."""
from base64 import b64encode
import json

from cryptography.hazmat.primitives import serialization as s
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.identity_oem.alipay_web_pay import AlipayWebPay
from yhcpower_platform.identity_oem.aliyun_sms import AliyunSms
from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay
from yhcpower_platform.site_config import ConfigError, Store, overlay
from yhcpower_platform.site_config_routes import PREFIX, create_site_config_router, create_verification_router

ORIGIN = "https://www.example.com"
SECRET = "S" * 32
OFFICIAL = {"appId": "wx" + "a" * 16, "appSecret": SECRET}


@pytest.fixture
def site(tmp_path):
    credentials, data = tmp_path / "wechat", tmp_path / "data"
    credentials.mkdir()
    data.mkdir()
    (credentials / "mini-program.json").write_text(json.dumps({"appId": "wx" + "b" * 16, "appSecret": "B" * 32}))
    (tmp_path / "key").write_text("ab" * 32)
    return {"YHCPOWER_ENVIRONMENT": "production", "YHCPOWER_PRODUCT_WEB_ORIGIN": ORIGIN, "YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR": str(credentials),
            "YHCPOWER_SITE_CONFIG_DIR": str(data), "YHCPOWER_SITE_CONFIG_KEY_FILE": str(tmp_path / "key")}


def admin(environment):
    app = FastAPI()

    @app.middleware("http")
    async def owner(request, call_next):
        request.state.admin_person = Person("1", "负责人", owner=True)
        return await call_next(request)
    app.include_router(create_site_config_router(environment))
    return TestClient(app)


def save(client, section, values, revision):
    return client.put(f"{PREFIX}/{section}", json={"expectedRevision": revision, "values": values})


def started(site, tmp_path, name="run"):
    folder = tmp_path / name
    folder.mkdir()
    return folder, overlay(folder, site)


def test_a_saved_section_replaces_the_file_and_never_comes_back_out(site, tmp_path):
    client = admin({**site, "YHCPOWER_SITE_CONFIG_ON_SERVER": "mini"})
    assert {name: part["source"] for name, part in client.get(PREFIX).json()["sections"].items() if part["source"] != "NONE"} == {"mini": "SERVER"}
    answer = save(client, "official", OFFICIAL, 0)
    assert answer.status_code == 200 and SECRET not in answer.text
    part = answer.json()["sections"]["official"]
    assert part == {"source": "ADMIN", "values": {"appId": OFFICIAL["appId"]}, "kept": ["appSecret"]}
    stored = (tmp_path / "data/store.json").read_text()
    assert SECRET not in stored and OFFICIAL["appId"] not in stored
    folder, names = started(site, tmp_path)
    assert names["YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR"] == str(folder) and names["YHCPOWER_SITE_CONFIG_REVISION"] == "1"
    assert json.loads((folder / "official-account.json").read_text()) == OFFICIAL
    assert json.loads((folder / "mini-program.json").read_text())["appSecret"] == "B" * 32  # still the one from the server


def test_an_empty_secret_keeps_the_saved_one_and_removing_goes_back_to_the_server(site, tmp_path):
    client = admin(site)
    save(client, "mini", {"appId": "wx" + "c" * 16, "appSecret": SECRET}, 0)
    assert save(client, "mini", {"appId": "wx" + "d" * 16, "appSecret": ""}, 0).status_code == 409
    assert save(client, "mini", {"appId": "wx" + "d" * 16, "appSecret": ""}, 1).status_code == 200
    folder, names = started(site, tmp_path)
    assert json.loads((folder / "mini-program.json").read_text()) == {"appId": "wx" + "d" * 16, "appSecret": SECRET}
    assert names["YHCPOWER_PRODUCTION_MINI_PRODUCT"] == "1"
    assert client.delete(f"{PREFIX}/mini?expectedRevision=2").json()["sections"]["mini"]["source"] == "NONE"
    folder, names = started(site, tmp_path, "again")
    assert json.loads((folder / "mini-program.json").read_text())["appSecret"] == "B" * 32
    assert "YHCPOWER_PRODUCTION_MINI_PRODUCT" not in names


def test_the_address_of_the_test_site(site):
    private = rsa.generate_private_key(65537, 2048).private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()).decode()
    client = admin(site)
    for address in (ORIGIN, ORIGIN + "/", "http://test.example.com", "https://test.example.com/path", "test.example.com"):
        assert save(client, "miniUpload", {"privateKey": private, "testOrigin": address}, 0).json()["detail"] == "SITE_CONFIG_INPUT:testOrigin"
    answer = save(client, "miniUpload", {"privateKey": private, "testOrigin": "https://test.example.com/"}, 0).json()
    assert answer["sections"]["miniUpload"] == {"source": "ADMIN", "values": {"testOrigin": "https://test.example.com"}, "kept": ["privateKey"]}
    answer = save(client, "miniUpload", {"privateKey": "", "testOrigin": ""}, 1).json()
    assert answer["sections"]["miniUpload"] == {"source": "ADMIN", "values": {}, "kept": ["privateKey"]}


def test_payment_keys_are_taken_with_or_without_a_frame(site, tmp_path):
    ours, theirs = rsa.generate_private_key(65537, 2048), rsa.generate_private_key(65537, 2048)
    private = ours.private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()).decode()
    bare = b64encode(ours.private_bytes(s.Encoding.DER, s.PrivateFormat.TraditionalOpenSSL, s.NoEncryption())).decode()
    public = theirs.public_key().public_bytes(s.Encoding.PEM, s.PublicFormat.SubjectPublicKeyInfo).decode()
    bare_public = b64encode(theirs.public_key().public_bytes(s.Encoding.DER, s.PublicFormat.SubjectPublicKeyInfo)).decode()
    client = admin(site)
    wechat = {"mchid": "1900000001", "appid": OFFICIAL["appId"], "merchantSerial": "AB12", "platformPublicKeyId": "PUB_KEY_ID_123", "apiV3Key": "k" * 32,
              "merchantPrivateKey": private, "platformPublicKey": public}
    assert save(client, "wechatPay", {**wechat, "merchantPrivateKey": "not a key"}, 0).json()["detail"] == "SITE_CONFIG_INPUT:merchantPrivateKey"
    assert save(client, "wechatPay", wechat, 0).status_code == 200
    assert save(client, "alipay", {"appId": "2" * 16, "sellerId": "2088" + "1" * 12, "appPrivateKey": bare, "alipayPublicKey": bare_public}, 1).status_code == 200
    # The own public key in place of the platform's is the usual mistake.
    own = b64encode(ours.public_key().public_bytes(s.Encoding.DER, s.PublicFormat.SubjectPublicKeyInfo)).decode()
    assert save(client, "alipay", {"appId": "2" * 16, "sellerId": "2088" + "1" * 12, "alipayPublicKey": own}, 2).json()["detail"] == "SITE_CONFIG_REFUSED"
    _, names = started(site, tmp_path)
    assert WechatNativePay.from_file(names["YHCPOWER_WECHAT_PAY_CONFIG_FILE"]).notify_url == ORIGIN + "/api/v2/payments/wechat/notify"
    assert AlipayWebPay.from_file(names["YHCPOWER_ALIPAY_PAY_CONFIG_FILE"], environment="production").notify_url == ORIGIN + "/api/v2/payments/alipay/notify"


def test_text_messages_use_the_signature_of_the_site(site, tmp_path, monkeypatch):
    client = admin(site)
    assert save(client, "sms", {"accessKeyId": "I" * 16, "accessKeySecret": "K" * 30, "signName": "绿能通科技", "templateCode": "SMS_1"}, 0).status_code == 200
    folder, _ = started(site, tmp_path)
    sent = {}
    monkeypatch.setattr(AliyunSms, "_call", lambda self, action, values: sent.update(values) or {"Success": True, "Code": "OK"})
    AliyunSms(folder).send("13800000000", "1")
    assert (sent["SignName"], sent["TemplateCode"]) == ("绿能通科技", "SMS_1")


def test_a_damaged_file_is_never_overwritten(site, tmp_path):
    client = admin(site)
    save(client, "official", OFFICIAL, 0)
    (tmp_path / "key").write_text("cd" * 32)
    before = (tmp_path / "data/store.json").read_text()
    assert client.get(PREFIX).json()["detail"] == save(client, "official", OFFICIAL, 0).json()["detail"] == "SITE_CONFIG_UNREADABLE"
    assert (tmp_path / "data/store.json").read_text() == before
    with pytest.raises(ConfigError):
        overlay(tmp_path, site)


@pytest.mark.parametrize("section,values", [
    ("official", {"appId": "wx1"}), ("official", {**OFFICIAL, "token": "abc"}), ("official", {**OFFICIAL, "other": "x"}),
    ("sms", {"accessKeyId": "I" * 16, "accessKeySecret": "K" * 30, "signName": 'a"b', "templateCode": "1000"}), ("verification", {"../a.txt": "x"})])
def test_wrong_values_are_named_and_not_saved(site, tmp_path, section, values):
    answer = save(admin(site), section, values, 0)
    assert answer.status_code == 422 and answer.json()["detail"].startswith("SITE_CONFIG_INPUT:")
    assert not (tmp_path / "data/store.json").exists()


def test_verification_files_are_served(site, tmp_path):
    client = admin(site)
    assert save(client, "verification", {"MP_verify_abc.txt": "abc\n"}, 0).json()["sections"]["verification"]["values"] == {"MP_verify_abc.txt": "abc"}
    _, names = started(site, tmp_path)
    app = FastAPI()
    app.include_router(create_verification_router({**site, **names}))
    page = TestClient(app)
    assert page.get("/MP_verify_abc.txt").text == "abc" and page.get("/other.txt").status_code == 404


def test_without_a_key_on_the_server_nothing_changes(site, tmp_path):
    (tmp_path / "key").unlink()
    assert Store.from_environment(site) is None and overlay(tmp_path, site) == {}
    assert admin(site).get(PREFIX).status_code == 503


def test_only_the_owner_may_open_it():
    everybody = Person("2", "同事", roles=("DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS"))
    assert refusal(everybody, "GET", PREFIX) == refusal(everybody, "PUT", PREFIX + "/sms") == "ADMIN_OWNER_REQUIRED"


def test_only_the_production_site_can_switch_its_sign_in_codes(site, tmp_path):
    client = admin(site)
    link = client.get(PREFIX).json()["loginLink"]
    assert link["prefix"] == ORIGIN + "/auth/wechat/go/main/" and link["trial"].startswith("data:image/png;base64,")
    assert save(client, "loginCode", {"way": "link"}, 0).status_code == 200
    assert started(site, tmp_path)[1]["YHCPOWER_LOGIN_LINK"] == "1"
    trial = {**site, "YHCPOWER_ENVIRONMENT": "staging"}
    assert "YHCPOWER_LOGIN_LINK" not in started(trial, tmp_path, "trial")[1] and admin(trial).get(PREFIX).json()["loginLink"] is None
    assert save(client, "loginCode", {"way": "other"}, 1).status_code == 422
    assert save(client, "loginCode", {"way": "mini"}, 1).status_code == 200
    assert "YHCPOWER_LOGIN_LINK" not in started(site, tmp_path, "back")[1]


def test_the_key_for_payment_in_the_mini_program_is_checked_with_the_saved_mini_program(site, monkeypatch):
    from yhcpower_platform.identity_oem.wechat_identity import WechatIdentityClient
    from yhcpower_platform.identity_oem.wechat_virtual_pay import WechatVirtualPay
    monkeypatch.setattr(WechatIdentityClient, "mini_program_payment", lambda self, path, body, signature: {"errcode": 0})
    client = admin(site)
    assert client.post(f"{PREFIX}/virtualPay/validate").status_code == 409
    assert save(client, "virtualPay", {"offerId": "1450000001", "appKey": "k" * 32, "environment": "sandbox"}, 0).status_code == 200
    assert client.post(f"{PREFIX}/virtualPay/validate").json() == {"result": "VIRTUAL_OK"}
    empty = admin({**site, "YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR": "/nonexistent"})
    assert empty.post(f"{PREFIX}/virtualPay/validate").json() == {"result": "VIRTUAL_MINI_MISSING"}
    assert WechatVirtualPay.pause > 0


def test_the_filing_number_of_the_site(site, tmp_path):
    client = admin(site)
    assert client.get(PREFIX).json()["sections"]["filing"] == {"source": "NONE", "values": {}, "kept": []}
    for wrong in ("12345678", "<b>京ICP备12345678号", "京ICP备12345678"):
        assert save(client, "filing", {"number": wrong}, 0).json()["detail"] == "SITE_CONFIG_INPUT:number"
    assert save(client, "filing", {"number": " 京ICP备12345678号-1 "}, 0).status_code == 200
    assert started(site, tmp_path)[1]["YHCPOWER_ICP_NUMBER"] == "京ICP备12345678号-1"
    ours = admin({**site, "YHCPOWER_PRODUCT_WEB_ORIGIN": "https://yhcpower.com"})
    assert ours.get(PREFIX).json()["sections"]["filing"]["values"] == {"number": "京ICP备12345678号-1"}
    ours.delete(f"{PREFIX}/filing?expectedRevision=1")
    assert ours.get(PREFIX).json()["sections"]["filing"] == {"source": "NONE", "values": {"number": "粤ICP备2025476984号"}, "kept": []}


def test_the_base_map_of_the_site(site, tmp_path):
    from yhcpower_platform.system_settings.map_source import PATH, create_map_source_router
    client, key = admin(site), "0123456789abcdef" * 2
    assert save(client, "map", {"key": key, "approval": ""}, 0).json()["detail"] == "SITE_CONFIG_INPUT:approval"
    assert save(client, "map", {"key": "中" * 32, "approval": "GS(2024)1号"}, 0).json()["detail"] == "SITE_CONFIG_INPUT:key"
    assert save(client, "map", {"key": key, "approval": "GS（2024） 1234号"}, 0).status_code == 200

    def read(environment):
        app = FastAPI()
        app.include_router(create_map_source_router(environment))
        return TestClient(app).get(PATH).json()
    assert read(started(site, tmp_path)[1]) == {"source": {"provider": "tianditu", "key": key, "approval": "GS(2024)1234号"}}
    assert read({"YHCPOWER_MAP_KEY": key}) == {"source": None}
