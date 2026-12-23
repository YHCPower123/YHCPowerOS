import asyncio
from base64 import b64decode, b64encode
from datetime import datetime, timezone
import json
import re

import pytest


NOW = 1_800_000_000
TRADE = "test-merchant-order-15"
MCH = "1234567890"
APP = "wx1234567890abcdef"
KEY_ID = "PUB_KEY_ID_100000001"
MERCHANT_SERIAL = "ABC123DEF456"
API_KEY = b"A" * 32
CALLBACK = "https://payment.test/api/v2/payment/wechat/notify"


@pytest.fixture
def merchant(tmp_path):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    merchant_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    wechat_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_file = tmp_path / "merchant.pem"
    private_file.write_bytes(merchant_key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ))
    private_file.chmod(0o600)
    (tmp_path / "wechat-public.pem").write_bytes(wechat_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ))
    settings = tmp_path / "merchant.json"
    settings.write_text(json.dumps({
        "mchid": MCH,
        "appid": APP,
        "merchantSerial": MERCHANT_SERIAL,
        "merchantPrivateKeyFile": "merchant.pem",
        "platformPublicKeyId": KEY_ID,
        "platformPublicKeyFile": "wechat-public.pem",
        "apiV3Key": API_KEY.decode(),
        "notifyUrl": CALLBACK,
    }), encoding="utf-8")
    settings.chmod(0o600)
    return settings, merchant_key.public_key(), wechat_key


def signed_header(private_key, body, *, timestamp=NOW, key_id=KEY_ID):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    nonce = "wechat-test-nonce"
    signature = private_key.sign(
        f"{timestamp}\n{nonce}\n".encode() + body + b"\n", padding.PKCS1v15(), hashes.SHA256()
    )
    return {
        "Wechatpay-Timestamp": str(timestamp),
        "Wechatpay-Nonce": nonce,
        "Wechatpay-Serial": key_id,
        "Wechatpay-Signature": b64encode(signature).decode(),
    }


def transaction(**overrides):
    return {
        "mchid": MCH,
        "appid": APP,
        "out_trade_no": TRADE,
        "trade_type": "NATIVE",
        "trade_state": "SUCCESS",
        "transaction_id": "100000001234567",
        "amount": {"total": 98000, "currency": "CNY", "payer_total": 97999, "payer_currency": "CNY"},
        **overrides,
    }


def test_create_query_close_check_the_signed_wire_requests_and_return_verified_data(merchant):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayment

    settings, merchant_public, wechat_key = merchant
    order_path = f"/v3/pay/transactions/out-trade-no/{TRADE}"
    responses = iter([
        ("POST", "/v3/pay/transactions/native", 200, b'{"code_url":"weixin://wxpay/bizpayurl?pr=abc123"}'),
        ("GET", order_path + f"?mchid={MCH}", 200, json.dumps(transaction()).encode()),
        ("POST", order_path + "/close", 204, b""),
    ])

    def transport(method, path, headers, body):
        expected_method, expected_path, status, data = next(responses)
        assert (method, path) == (expected_method, expected_path)
        assert headers["Wechatpay-Serial"] == KEY_ID
        auth = dict(re.findall(r'(\w+)="([^"]*)"', headers["Authorization"]))
        assert headers["Authorization"].startswith("WECHATPAY2-SHA256-RSA2048 ")
        assert auth["mchid"] == MCH and auth["serial_no"] == MERCHANT_SERIAL
        merchant_public.verify(
            b64decode(auth["signature"]),
            f"{method}\n{path}\n{auth['timestamp']}\n{auth['nonce_str']}\n".encode()
            + body + b"\n", padding.PKCS1v15(), hashes.SHA256(),
        )
        if path.endswith("/native"):
            assert json.loads(body) == {
                "appid": APP, "mchid": MCH, "out_trade_no": TRADE, "notify_url": CALLBACK,
                "description": "个人定制版", "amount": {"total": 98000, "currency": "CNY"},
                "time_expire": datetime.fromtimestamp(NOW + 600, timezone.utc).isoformat(),
            }
        elif method == "GET":
            assert body == b""
        else:
            assert json.loads(body) == {"mchid": MCH}
        return status, signed_header(wechat_key, data), data

    client = WechatNativePay.from_file(settings, transport=transport, clock=lambda: NOW)

    async def calls():
        qr = await client.create(
            TRADE, 98000, "个人定制版", expires_at=datetime.fromtimestamp(NOW + 600, timezone.utc)
        )
        assert qr == "weixin://wxpay/bizpayurl?pr=abc123"
        assert await client.query(TRADE) == WechatPayment(TRADE, "SUCCESS", 98000, "100000001234567")
        await client.close(TRADE)

    asyncio.run(calls())


def test_query_distinguishes_verified_not_found_from_untrusted_status(merchant):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayError

    settings, _, wechat_key = merchant
    data = b'{"code":"ORDER_NOT_EXIST"}'
    verified = signed_header(wechat_key, data)
    client = WechatNativePay.from_file(
        settings, clock=lambda: NOW, transport=lambda *_: (404, verified, data)
    )
    with pytest.raises(WechatPayError, match="^WECHAT_PAY_ORDER_NOT_FOUND$"):
        asyncio.run(client.query(TRADE))
    client = WechatNativePay.from_file(
        settings, clock=lambda: NOW, transport=lambda *_: (404, {}, data)
    )
    with pytest.raises(WechatPayError, match="^WECHAT_PAY_UNAVAILABLE$"):
        asyncio.run(client.query(TRADE))


def test_query_checks_order_identity_and_permits_unpaid_response_without_payment_fields(merchant):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayment, WechatPayError

    settings, _, wechat_key = merchant
    unpaid = {"mchid": MCH, "appid": APP, "out_trade_no": TRADE, "trade_state": "NOTPAY"}
    data = json.dumps(unpaid).encode()
    client = WechatNativePay.from_file(
        settings, clock=lambda: NOW, transport=lambda *_: (200, signed_header(wechat_key, data), data)
    )
    assert asyncio.run(client.query(TRADE)) == WechatPayment(TRADE, "NOTPAY", None, None)
    with pytest.raises(WechatPayError, match="^WECHAT_PAY_UNAVAILABLE$"):
        asyncio.run(client.query("test-wrong-order"))


def test_wallet_refund_requires_signed_success_on_the_original_route(merchant):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayError

    settings, _, wechat_key = merchant
    refund_number, transaction_id = "test-refund-15", "100000001234567"
    result = {
        "refund_id": "501230000000000",
        "out_refund_no": refund_number,
        "out_trade_no": TRADE,
        "transaction_id": transaction_id,
        "status": "SUCCESS",
        "channel": "ORIGINAL",
        "amount": {"total": 500, "refund": 100, "currency": "CNY"},
    }
    responses = iter([
        (result, True),
        ({**result, "channel": "OTHER_BALANCE"}, True),
        ({**result, "status": "PROCESSING"}, True),
        ({**result, "transaction_id": "100000001234568"}, True),
        (result, False),
    ])

    def transport(method, path, _headers, body):
        assert (method, path, body) == ("GET", "/v3/refund/domestic/refunds/" + refund_number, b"")
        data, signed = next(responses)
        raw = json.dumps(data).encode()
        return 200, signed_header(wechat_key, raw) if signed else {}, raw

    client = WechatNativePay.from_file(settings, clock=lambda: NOW, transport=transport)

    async def verify():
        async def reconcile():
            return await client.confirmed_refund_amount(refund_number, TRADE, transaction_id, 500, require_original=True)

        assert await reconcile() == 100
        assert await reconcile() is None
        assert await reconcile() is None
        for _ in range(2):
            with pytest.raises(WechatPayError, match="^WECHAT_PAY_UNAVAILABLE$"):
                await reconcile()

    asyncio.run(verify())


def _notification(payment, key=API_KEY):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = b"012345678901"
    ciphertext = AESGCM(key).encrypt(nonce, json.dumps(payment).encode(), b"transaction")
    return json.dumps({
        "id": "test-notification-1",
        "event_type": "TRANSACTION.SUCCESS",
        "resource_type": "encrypt-resource",
        "resource": {
            "algorithm": "AEAD_AES_256_GCM", "original_type": "transaction",
            "nonce": nonce.decode(), "associated_data": "transaction",
            "ciphertext": b64encode(ciphertext).decode(),
        },
    }).encode()


def test_success_callback_rejects_tampering_unknown_signer_stale_signature_and_wrong_key(merchant):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayment, WechatPayError

    settings, _, wechat_key = merchant
    client = WechatNativePay.from_file(settings, clock=lambda: NOW)
    data = _notification(transaction())
    headers = signed_header(wechat_key, data)
    assert client.decode_notification(headers, data) == WechatPayment(TRADE, "SUCCESS", 98000, "100000001234567")
    wrong_key = _notification(transaction(), b"B" * 32)
    for altered_headers, altered_body in [
        (headers, data + b" "),
        (signed_header(wechat_key, data, timestamp=NOW - 301), data),
        (signed_header(wechat_key, data, key_id="PUB_KEY_ID_200000002"), data),
        ({**headers, "wechatpay-Nonce": headers["Wechatpay-Nonce"]}, data),
        (signed_header(wechat_key, wrong_key), wrong_key),
    ]:
        with pytest.raises(WechatPayError, match="^WECHAT_PAY_INVALID_NOTIFICATION$"):
            client.decode_notification(altered_headers, altered_body)


@pytest.mark.parametrize("overrides", [
    {"mchid": "999999999"},
    {"appid": "wx0000000000000000"},
    {"trade_type": "JSAPI"},
    {"trade_state": "NOTPAY"},
    {"amount": {"total": True, "currency": "CNY"}},
    {"amount": {"total": 98000, "currency": "USD"}},
    {"amount": {"total": 98000}},
    {"transaction_id": None},
])
def test_signed_callback_still_requires_matching_merchant_native_type_and_paid_amount(merchant, overrides):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatNativePay, WechatPayError

    settings, _, wechat_key = merchant
    client = WechatNativePay.from_file(settings, clock=lambda: NOW)
    data = _notification(transaction(**overrides))
    with pytest.raises(WechatPayError, match="^WECHAT_PAY_INVALID_NOTIFICATION$"):
        client.decode_notification(signed_header(wechat_key, data), data)
