"""Alipay RSA2 website payment gateway. The order service owns pricing and settlement."""

import asyncio
from base64 import b64decode, b64encode
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from http.client import HTTPException
import json
from pathlib import Path
import re
import time
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import Request, build_opener

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from .wechat_native_pay import _NoRedirect, _json_object, _matches, _read_config_file


_GATEWAYS = {
    "sandbox": "https://openapi-sandbox.dl.alipaydev.com/gateway.do",
    "production": "https://openapi.alipay.com/gateway.do",
}
_DEPLOYMENT_MODES = {"dev": "sandbox", "staging": "sandbox", "production": "production"}
_CHINA_TIME = timezone(timedelta(hours=8))
_TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
_TRADE_NUMBER = r"[A-Za-z0-9_-]{1,64}"
_PLATFORM_TRADE_NUMBER = r"[0-9]{1,64}"
_MAX_AMOUNT_FEN = 10_000_000_000
_RESPONSE_LIMIT = 65_536
MAX_NOTIFY_BYTES = 65_536
_PAGE_PAY = "alipay.trade.page.pay"
_QUERY = "alipay.trade.query"
_CLOSE = "alipay.trade.close"
_UNAVAILABLE = "ALIPAY_PAY_UNAVAILABLE"
_REJECTED = "ALIPAY_PAY_REJECTED"
_INVALID_NOTIFICATION = "ALIPAY_PAY_INVALID_NOTIFICATION"
_CONFIG_FIELDS = {"mode", "appId", "sellerId", "appPrivateKeyFile", "alipayPublicKeyFile", "notifyUrl"}
_PAID_STATES = {"TRADE_SUCCESS", "TRADE_FINISHED"}
_STATES = {
    "TRADE_SUCCESS": "SUCCESS",
    "TRADE_FINISHED": "SUCCESS",
    "WAIT_BUYER_PAY": "NOTPAY",
    "TRADE_CLOSED": "CLOSED",
}
_FORM_CONTENT_TYPE = re.compile(r"application/x-www-form-urlencoded(?:\s*;\s*charset=(?:utf-8|\"utf-8\"))?", re.I)
_JSON_WHITESPACE = re.compile(r"[ \t\n\r]*")


class AlipayPayError(Exception):
    """A stable code safe to expose without payment data or credentials."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class AlipayPayment:
    trade_no: str
    state: str
    amount_fen: int | None
    transaction_id: str | None
    successful_at: datetime | None = None


def _request(url: str, body: bytes) -> tuple[int, bytes]:
    request = Request(url, data=body, method="POST", headers={
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        "Cache-Control": "no-cache",
    })
    with build_opener(_NoRedirect()).open(request, timeout=10) as response:
        return response.status, response.read(_RESPONSE_LIMIT + 1)


def _unique_fields(pairs):
    fields = {}
    for name, value in pairs:
        if name in fields:
            raise ValueError
        fields[name] = value
    return fields


def _reject_constant(_value):
    raise ValueError


def _signed_response(raw: bytes, method: str) -> tuple[dict, str, str]:
    """Extract the signed JSON object without reserializing its bytes."""
    source = raw.decode("utf-8")
    decoder = json.JSONDecoder(object_pairs_hook=_unique_fields, parse_float=Decimal, parse_constant=_reject_constant)

    def after_space(index):
        return _JSON_WHITESPACE.match(source, index).end()

    index = after_space(0)
    if source[index:index + 1] != "{":
        raise ValueError
    fields = {}
    while True:
        name, end = decoder.raw_decode(source, after_space(index + 1))
        colon = after_space(end)
        if not isinstance(name, str) or name in fields or source[colon:colon + 1] != ":":
            raise ValueError
        start = after_space(colon + 1)
        value, end = decoder.raw_decode(source, start)
        fields[name] = (value, source[start:end])
        index = after_space(end)
        delimiter = source[index:index + 1]
        if delimiter == "}":
            break
        if delimiter != ",":
            raise ValueError
    node = method.replace(".", "_") + "_response"
    if after_space(index + 1) != len(source) or set(fields) != {node, "sign"}:
        raise ValueError
    response, signed = fields[node]
    signature = fields["sign"][0]
    if not isinstance(response, dict):
        raise ValueError
    return response, signed, signature


def _sign_content(fields: dict[str, str]) -> bytes:
    return "&".join(f"{name}={value}" for name, value in sorted(fields.items()) if value).encode("utf-8")


def _amount_fen(value) -> int:
    if not (isinstance(value, (str, Decimal)) or type(value) is int):
        raise ValueError
    value = str(value)
    if not _matches(value, r"[0-9]{1,9}(?:\.[0-9]{1,2})?"):
        raise ValueError
    fen = int(Decimal(value) * 100)
    if not 0 < fen <= _MAX_AMOUNT_FEN:
        raise ValueError
    return fen


class AlipayWebPay:
    @property
    def notify_url(self) -> str:
        return self._notify_url

    @classmethod
    def from_file(cls, path: str | Path, *, environment: str, transport=_request, clock=time.time):
        """Load public-key mode credentials from a private deployment directory."""
        try:
            path = Path(path)
            config = _json_object(_read_config_file(path, private=True))
            mode = _DEPLOYMENT_MODES.get(environment)
            if (mode is None or set(config) != _CONFIG_FIELDS
                    or any(not isinstance(value, str) or not value for value in config.values())
                    or config["mode"] != mode
                    or not _matches(config["appId"], r"[0-9]{16,32}")
                    or not _matches(config["sellerId"], r"[0-9]{16,28}")):
                raise ValueError
            notify_url = config["notifyUrl"]
            notify = urlsplit(notify_url)
            if (not _matches(notify_url, r"https://[!-~]{1,248}")
                    or not notify.hostname or not notify.path.startswith("/")
                    or notify.username is not None or any(char in notify_url for char in "?#\\")):
                raise ValueError

            private_name, public_name = config["appPrivateKeyFile"], config["alipayPublicKeyFile"]
            if any(not _matches(name, r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}") for name in (private_name, public_name)):
                raise ValueError
            app_key = serialization.load_pem_private_key(
                _read_config_file(path.with_name(private_name), private=True), password=None,
            )
            alipay_key = serialization.load_pem_public_key(
                _read_config_file(path.with_name(public_name), private=False),
            )
            if (not isinstance(app_key, rsa.RSAPrivateKey) or app_key.key_size != 2048
                    or not isinstance(alipay_key, rsa.RSAPublicKey) or alipay_key.key_size != 2048
                    or app_key.public_key().public_numbers() == alipay_key.public_numbers()):
                raise ValueError
        except (OSError, TypeError, ValueError, RecursionError, UnsupportedAlgorithm):
            raise AlipayPayError(_UNAVAILABLE) from None
        return cls(config, _GATEWAYS[mode], app_key, alipay_key, transport, clock)

    def __init__(self, config, gateway, app_key, alipay_key, transport, clock):
        self._app_id = config["appId"]
        self._seller_id = config["sellerId"]
        self._notify_url = config["notifyUrl"]
        self._gateway = gateway
        self._app_key = app_key
        self._alipay_key = alipay_key
        self._transport = transport
        self._clock = clock

    def _verify(self, signature, content: bytes) -> None:
        if not _matches(signature, r"[A-Za-z0-9+/]{342}=="):
            raise ValueError
        self._alipay_key.verify(b64decode(signature, validate=True), content, padding.PKCS1v15(), hashes.SHA256())

    def _request_fields(self, method: str, trade_no: str, business: dict | None = None):
        if not _matches(trade_no, _TRADE_NUMBER):
            raise AlipayPayError(_REJECTED)
        common = {
            "app_id": self._app_id,
            "charset": "utf-8",
            "format": "JSON",
            "method": method,
            "sign_type": "RSA2",
            "timestamp": datetime.fromtimestamp(self._clock(), _CHINA_TIME).strftime(_TIME_FORMAT),
            "version": "1.0",
        }
        if method == _PAGE_PAY:
            common["notify_url"] = self._notify_url
        payload = {"out_trade_no": trade_no}
        if business is not None:
            payload.update(business)
        body = {"biz_content": json.dumps(payload, ensure_ascii=False, separators=(",", ":"))}
        signature = self._app_key.sign(_sign_content(common | body), padding.PKCS1v15(), hashes.SHA256())
        return common | {"sign": b64encode(signature).decode("ascii")}, body

    async def _call(self, method: str, trade_no: str, business: dict | None = None) -> dict:
        common, body_fields = self._request_fields(method, trade_no, business)
        url = self._gateway + "?" + urlencode(common)
        body = urlencode(body_fields).encode("ascii")
        try:
            status, raw = await asyncio.to_thread(self._transport, url, body)
            if status != 200 or not 0 < len(raw) <= _RESPONSE_LIMIT:
                raise ValueError
            response, signed, response_signature = _signed_response(raw, method)
            self._verify(response_signature, signed.encode("utf-8"))
            if (("app_id" in response and response["app_id"] != self._app_id)
                    or ("seller_id" in response and response["seller_id"] != self._seller_id)
                    or ("out_trade_no" in response and response["out_trade_no"] != trade_no)):
                raise ValueError
        except (OSError, HTTPException, ValueError, RecursionError, InvalidOperation, InvalidSignature):
            raise AlipayPayError(_UNAVAILABLE) from None

        code, sub_code = response.get("code"), response.get("sub_code")
        if code == "10000" and not sub_code and response.get("out_trade_no") == trade_no:
            return response
        if (method == _QUERY and code == "40004" and sub_code == "ACQ.TRADE_NOT_EXIST"
                and "trade_no" not in response and "trade_status" not in response):
            raise AlipayPayError("ALIPAY_ORDER_NOT_FOUND")
        raise AlipayPayError(_UNAVAILABLE)

    async def create(self, trade_no: str, amount_fen: int, description: str, *, expires_at: datetime) -> str:
        if (type(amount_fen) is not int or not 0 < amount_fen <= _MAX_AMOUNT_FEN
                or not isinstance(description, str) or not description.strip() or len(description) > 256
                or any(char in description for char in "/=&")
                or not isinstance(expires_at, datetime) or expires_at.utcoffset() is None
                or expires_at.replace(microsecond=0).timestamp() <= self._clock()):
            raise AlipayPayError(_REJECTED)
        common, body = self._request_fields(_PAGE_PAY, trade_no, {
            "total_amount": f"{amount_fen // 100}.{amount_fen % 100:02d}",
            "subject": description,
            "time_expire": expires_at.astimezone(_CHINA_TIME).strftime(_TIME_FORMAT),
            "product_code": "FAST_INSTANT_TRADE_PAY",
            "qr_pay_mode": "2",
            "goods_type": "0",
        })
        return self._gateway + "?" + urlencode(common | body)

    async def query(self, trade_no: str) -> AlipayPayment:
        response = await self._call(_QUERY, trade_no)
        try:
            return self._payment(response, paid_at_field="send_pay_date")
        except ValueError:
            raise AlipayPayError(_UNAVAILABLE) from None

    async def confirmed_refund_amount(self, refund_number, trade_no, transaction_id, total_fen):
        if not _matches(refund_number, _TRADE_NUMBER):
            raise AlipayPayError(_REJECTED)
        result = await self._call("alipay.trade.fastpay.refund.query", trade_no, {"out_request_no": refund_number})
        if result.get("trade_no") != transaction_id or result.get("out_request_no") != refund_number:
            raise AlipayPayError(_UNAVAILABLE)
        if result.get("refund_status") != "REFUND_SUCCESS":
            return None
        try:
            refunded = _amount_fen(result.get("refund_amount"))
            if ("total_amount" in result and _amount_fen(result["total_amount"]) != total_fen) or not 0 < refunded <= total_fen:
                raise ValueError
            return refunded
        except ValueError:
            raise AlipayPayError(_UNAVAILABLE) from None

    async def close(self, trade_no: str) -> None:
        response = await self._call(_CLOSE, trade_no)
        if not _matches(response.get("trade_no"), _PLATFORM_TRADE_NUMBER):
            raise AlipayPayError(_UNAVAILABLE)

    def decode_notification(self, headers, body: bytes) -> AlipayPayment:
        try:
            content_type = [value for name, value in headers.items() if name.lower() == "content-type"]
            if (len(content_type) != 1 or not _FORM_CONTENT_TYPE.fullmatch(content_type[0])
                    or not 0 < len(body) <= MAX_NOTIFY_BYTES):
                raise ValueError
            fields = _unique_fields(parse_qsl(
                body.decode("utf-8"), keep_blank_values=True, strict_parsing=True, errors="strict", max_num_fields=64,
            ))
            signature = fields.pop("sign", None)
            if fields.pop("sign_type", None) != "RSA2":
                raise ValueError
            # The canonical form uses unescaped delimiters, so reject ambiguous form fields.
            if any(not _matches(name, r"[A-Za-z0-9_]{1,64}") or re.search(r"&[A-Za-z0-9_]+=", value)
                   for name, value in fields.items()):
                raise ValueError
            self._verify(signature, _sign_content(fields))
            if (fields.get("app_id") != self._app_id or fields.get("seller_id") != self._seller_id
                    or fields.get("notify_type") != "trade_status_sync" or fields.get("trade_status") not in _STATES
                    or not fields.get("total_amount") or not fields.get("trade_no")):
                raise ValueError
            return self._payment(fields, paid_at_field="gmt_payment")
        except (TypeError, ValueError, InvalidSignature):
            raise AlipayPayError(_INVALID_NOTIFICATION) from None

    @staticmethod
    def _payment(fields: dict, *, paid_at_field: str) -> AlipayPayment:
        trade_no, state = fields.get("out_trade_no"), fields.get("trade_status")
        transaction, amount = fields.get("trade_no"), fields.get("total_amount")
        if (not _matches(trade_no, _TRADE_NUMBER) or not _matches(state, r"[A-Z0-9_]{1,64}")
                or (transaction is not None and not _matches(transaction, _PLATFORM_TRADE_NUMBER))
                or fields.get("trans_currency", "CNY") != "CNY"):
            raise ValueError
        total = _amount_fen(amount) if amount is not None else None
        if state in _PAID_STATES and (total is None or transaction is None):
            raise ValueError

        normalized = _STATES.get(state, "UNKNOWN")
        additional_status = fields.get("additional_status")
        if additional_status:
            normalized = "USERPAYING" if additional_status == "SELLER_NOT_RECEIVED" else "UNKNOWN"
        paid_at = fields.get(paid_at_field)
        successful_at = None
        if normalized == "SUCCESS":
            if not _matches(paid_at, r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}"):
                raise ValueError
            successful_at = datetime.strptime(paid_at, _TIME_FORMAT).replace(tzinfo=_CHINA_TIME)
        elif normalized == "CLOSED" and (paid_at or fields.get("gmt_refund")):
            # TRADE_CLOSED also covers fully refunded payments.
            normalized = "REFUND"
        return AlipayPayment(trade_no, normalized, total, transaction, successful_at)
