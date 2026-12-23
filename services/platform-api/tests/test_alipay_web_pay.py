import asyncio
from base64 import b64decode, b64encode
from datetime import datetime, timedelta, timezone
import json
import os
from urllib.parse import parse_qsl, urlencode, urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
import pytest


APP_ID = "2021000100000001"
SELLER_ID = "2088000000000001"
NOTIFY_URL = "https://staging.example.com/api/alipay/notify"
TRADE_NO = "YHC20261120000000000001"
TRANSACTION_ID = "202611202200000000000001"
LOCAL_TIME = timezone(timedelta(hours=8))
NOW = datetime(2026, 11, 20, 17, 30, tzinfo=LOCAL_TIME)


@pytest.fixture(scope="module")
def keys():
    return tuple(rsa.generate_private_key(public_exponent=65537, key_size=2048) for _ in range(2))


@pytest.fixture
def config_file(tmp_path, keys):
    application, platform = keys
    app_file = tmp_path / "app.pem"
    app_file.write_bytes(application.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    ))
    public_file = tmp_path / "alipay.pem"
    public_file.write_bytes(platform.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
    ))
    config = tmp_path / "payment.json"
    config.write_text(json.dumps({
        "mode": "sandbox",
        "appId": APP_ID,
        "sellerId": SELLER_ID,
        "appPrivateKeyFile": app_file.name,
        "alipayPublicKeyFile": public_file.name,
        "notifyUrl": NOTIFY_URL,
    }), encoding="utf-8")
    app_file.chmod(0o600)
    config.chmod(0o600)
    return config


def _provider(config_file, transport=None, environment="staging"):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayWebPay

    kwargs = {} if transport is None else {"transport": transport}
    return AlipayWebPay.from_file(config_file, environment=environment, clock=NOW.timestamp, **kwargs)


def _sign(key, message):
    return b64encode(key.sign(message.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())).decode("ascii")


def _reply(key, method, payload, *, signed=None):
    node = method.replace(".", "_") + "_response"
    raw = json.dumps(payload, ensure_ascii=False, indent=1) if isinstance(payload, dict) else payload
    signature = _sign(key, raw if signed is None else signed)
    return ('{"' + node + '":' + raw + ',"sign":' + json.dumps(signature) + '}').encode("utf-8")


def _form(key, **updates):
    fields = {
        "app_id": APP_ID,
        "seller_id": SELLER_ID,
        "notify_type": "trade_status_sync",
        "out_trade_no": TRADE_NO,
        "trade_no": TRANSACTION_ID,
        "trade_status": "TRADE_SUCCESS",
        "total_amount": "9.90",
        "gmt_payment": "2026-11-20 17:31:00",
        "subject": "个人版 OEM 月费",
    } | updates
    fields = {key: value for key, value in fields.items() if value is not None}
    content = "&".join(f"{name}={value}" for name, value in sorted(fields.items()) if value)
    return urlencode(fields | {"sign_type": "RSA2", "sign": _sign(key, content)}).encode("ascii")


def test_page_pay_creates_a_signed_browser_checkout(config_file, keys):
    def no_api_call(_url, _body):
        pytest.fail("Browser checkout must be opened by the buyer")

    provider = _provider(config_file, no_api_call)
    url = asyncio.run(provider.create(
        TRADE_NO, 990, "个人版 OEM 月费", expires_at=(NOW + timedelta(minutes=15)).astimezone(timezone.utc),
    ))
    gateway = urlsplit(url)
    assert (gateway.scheme, gateway.netloc, gateway.path) == (
        "https", "openapi-sandbox.dl.alipaydev.com", "/gateway.do",
    )
    params = dict(parse_qsl(gateway.query))
    signature = b64decode(params.pop("sign"))
    content = "&".join(f"{key}={value}" for key, value in sorted(params.items()))
    keys[0].public_key().verify(signature, content.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())
    assert params["method"] == "alipay.trade.page.pay"
    assert params["notify_url"] == NOTIFY_URL
    assert params["app_id"] == APP_ID
    assert params["timestamp"] == "2026-11-20 17:30:00"
    assert params["sign_type"] == "RSA2"
    assert json.loads(params["biz_content"]) == {
        "out_trade_no": TRADE_NO,
        "total_amount": "9.90",
        "subject": "个人版 OEM 月费",
        "time_expire": "2026-11-20 17:45:00",
        "product_code": "FAST_INSTANT_TRADE_PAY",
        "qr_pay_mode": "2",
        "goods_type": "0",
    }


def test_production_configuration_cannot_use_sandbox_keys(config_file):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        _provider(config_file, environment="production")


def test_staging_configuration_cannot_use_production_keys(config_file):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    config = json.loads(config_file.read_text(encoding="utf-8"))
    config_file.write_text(json.dumps(config | {"mode": "production"}), encoding="utf-8")
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        _provider(config_file)


def test_production_credentials_select_production_gateway(config_file, keys):
    config = json.loads(config_file.read_text(encoding="utf-8"))
    config_file.write_text(json.dumps(config | {"mode": "production"}), encoding="utf-8")

    def transport(url, body):
        gateway = urlsplit(url)
        assert (gateway.scheme, gateway.netloc, gateway.path) == (
            "https", "openapi.alipay.com", "/gateway.do",
        )
        return 200, _reply(keys[1], "alipay.trade.close", {
            "code": "10000", "out_trade_no": TRADE_NO, "trade_no": TRANSACTION_ID,
        })

    assert asyncio.run(_provider(config_file, transport, environment="production").close(TRADE_NO)) is None


def test_private_key_cannot_point_outside_credential_directory(config_file):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    sibling_dir = config_file.parent / "config"
    sibling_dir.mkdir()
    config = json.loads(config_file.read_text(encoding="utf-8"))
    nested = sibling_dir / config_file.name
    nested.write_text(json.dumps(config | {
        "appPrivateKeyFile": "../app.pem", "alipayPublicKeyFile": "../alipay.pem",
    }), encoding="utf-8")
    nested.chmod(0o600)
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        _provider(nested)


@pytest.mark.skipif(os.name != "posix", reason="POSIX file mode check")
def test_private_key_cannot_be_readable_to_other_users(config_file):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    config_file.with_name("app.pem").chmod(0o644)
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        _provider(config_file)


@pytest.mark.parametrize("wire_state,state,extra", [
    ("TRADE_SUCCESS", "SUCCESS", {}),
    ("TRADE_FINISHED", "SUCCESS", {}),
    ("WAIT_BUYER_PAY", "NOTPAY", {}),
    ("TRADE_SUCCESS", "USERPAYING", {"additional_status": "SELLER_NOT_RECEIVED"}),
    ("TRADE_CLOSED", "CLOSED", {}),
    ("TRADE_CLOSED", "REFUND", {"send_pay_date": "2026-11-20 17:31:00"}),
    ("OTHER_STATE", "UNKNOWN", {}),
])
def test_signed_query_maps_only_documented_states(config_file, keys, wire_state, state, extra):
    paid_fields = {"send_pay_date": "2026-11-20 17:31:00"} if state == "SUCCESS" else {}
    payload = {
        "code": "10000", "out_trade_no": TRADE_NO, "trade_no": TRANSACTION_ID,
        "total_amount": "9.90", "trade_status": wire_state,
    } | paid_fields | extra
    provider = _provider(config_file, lambda url, body: (200, _reply(keys[1], "alipay.trade.query", payload)))
    payment = asyncio.run(provider.query(TRADE_NO))
    assert (payment.trade_no, payment.state, payment.amount_fen, payment.transaction_id) == (
        TRADE_NO, state, 990, TRANSACTION_ID,
    )
    if state == "SUCCESS":
        assert payment.successful_at == NOW + timedelta(minutes=1)
        assert payment.successful_at.utcoffset() == timedelta(hours=8)


def test_query_handles_exact_numeric_amount_and_signed_source_bytes(config_file, keys):
    raw = ('{ "code":"10000", "out_trade_no":"' + TRADE_NO + '", "trade_no":"' + TRANSACTION_ID
           + '", "total_amount":9.90, "trade_status":"TRADE_SUCCESS", "send_pay_date":"2026-11-20 17:31:00",'
           + r' "nested":{"text":"嵌套}引号\"、转义\\/"} }')
    provider = _provider(config_file, lambda url, body: (200, _reply(keys[1], "alipay.trade.query", raw)))
    assert asyncio.run(provider.query(TRADE_NO)).amount_fen == 990


@pytest.mark.parametrize("changes", [
    {"app_id": "2021000100000002"},
    {"seller_id": "2088000000000002"},
    {"out_trade_no": TRADE_NO + "X"},
    {"total_amount": "9.901"},
    {"trade_no": None},
    {"send_pay_date": None},
    {"send_pay_date": "2026-11-20 17:31:00+00:00"},
    {"trans_currency": "USD"},
])
def test_signed_query_rejects_mismatched_or_invalid_payment(config_file, keys, changes):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    payload = {
        "code": "10000", "out_trade_no": TRADE_NO, "trade_no": TRANSACTION_ID,
        "total_amount": "9.90", "trade_status": "TRADE_SUCCESS", "send_pay_date": "2026-11-20 17:31:00",
    } | changes
    provider = _provider(config_file, lambda url, body: (200, _reply(keys[1], "alipay.trade.query", payload)))
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        asyncio.run(provider.query(TRADE_NO))


def test_order_not_found_is_reported_only_for_signed_query_result(config_file, keys):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    payload = {"code": "40004", "sub_code": "ACQ.TRADE_NOT_EXIST"}
    for signer, expected_code in ((keys[1], "ALIPAY_ORDER_NOT_FOUND"), (keys[0], "ALIPAY_PAY_UNAVAILABLE")):
        provider = _provider(config_file, lambda url, body: (200, _reply(signer, "alipay.trade.query", payload)))
        with pytest.raises(AlipayPayError) as error:
            asyncio.run(provider.query(TRADE_NO))
        assert error.value.code == expected_code


def test_duplicate_response_fields_do_not_settle(config_file, keys):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    payload = '{"code":"40004","code":"10000","sub_code":"ACQ.TRADE_NOT_EXIST"}'
    provider = _provider(config_file, lambda url, body: (200, _reply(keys[1], "alipay.trade.query", payload)))
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        asyncio.run(provider.query(TRADE_NO))


def test_response_tampering_cannot_promote_unpaid_order(config_file, keys):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    paid = json.dumps({
        "code": "10000", "out_trade_no": TRADE_NO, "trade_no": TRANSACTION_ID, "total_amount": "9.90",
        "trade_status": "TRADE_SUCCESS", "send_pay_date": "2026-11-20 17:31:00",
    })
    raw = _reply(keys[1], "alipay.trade.query", paid, signed=paid.replace("TRADE_SUCCESS", "WAIT_BUYER_PAY"))
    provider = _provider(config_file, lambda url, body: (200, raw))
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_UNAVAILABLE"):
        asyncio.run(provider.query(TRADE_NO))


@pytest.mark.parametrize("changes,success", [
    ({}, True),
    ({"out_trade_no": TRADE_NO + "X"}, False),
    ({"trade_no": None}, False),
    ({"code": "40004", "sub_code": "ACQ.TRADE_HAS_SUCCESS"}, False),
    ({"code": "40004", "sub_code": "ACQ.TRADE_HAS_CLOSE"}, False),
    ({"code": "40004", "sub_code": "ACQ.TRADE_NOT_EXIST"}, False),
])
def test_close_requires_unambiguous_signed_success_for_requested_order(config_file, keys, changes, success):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    payload = {"code": "10000", "out_trade_no": TRADE_NO, "trade_no": TRANSACTION_ID} | changes
    provider = _provider(config_file, lambda url, body: (200, _reply(keys[1], "alipay.trade.close", payload)))
    if success:
        assert asyncio.run(provider.close(TRADE_NO)) is None
    else:
        with pytest.raises(AlipayPayError):
            asyncio.run(provider.close(TRADE_NO))


def test_notification_parses_form_signed_over_decoded_values(config_file, keys):
    provider = _provider(config_file)
    payment = provider.decode_notification(
        {"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"}, _form(keys[1]),
    )
    assert (payment.trade_no, payment.state, payment.amount_fen, payment.transaction_id) == (
        TRADE_NO, "SUCCESS", 990, TRANSACTION_ID,
    )
    assert payment.successful_at == NOW + timedelta(minutes=1)


@pytest.mark.parametrize("fields", [
    {"app_id": "2021000100000002"},
    {"seller_id": None},
    {"seller_id": "2088000000000002"},
    {"total_amount": "9.999"},
    {"gmt_payment": None},
    {"trade_status": "SUCCESS"},
    {"notify_type": "external_event"},
    {"subject": "个人版&oem_id=override"},
])
def test_notification_rejects_signed_invalid_payload(config_file, keys, fields):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    provider = _provider(config_file)
    with pytest.raises(AlipayPayError, match="ALIPAY_PAY_INVALID_NOTIFICATION"):
        provider.decode_notification({"content-type": "application/x-www-form-urlencoded"}, _form(keys[1], **fields))


def test_notification_rejects_wrong_signer_tampering_and_duplicates(config_file, keys):
    from yhcpower_platform.identity_oem.alipay_web_pay import AlipayPayError

    provider = _provider(config_file)
    valid = _form(keys[1])
    for body in (_form(keys[0]), valid.replace(b"total_amount=9.90", b"total_amount=8.90"),
                 valid + b"&app_id=" + APP_ID.encode("ascii"), valid.replace(b"sign_type=RSA2", b"sign_type=RSA")):
        with pytest.raises(AlipayPayError, match="ALIPAY_PAY_INVALID_NOTIFICATION"):
            provider.decode_notification({"content-type": "application/x-www-form-urlencoded"}, body)
