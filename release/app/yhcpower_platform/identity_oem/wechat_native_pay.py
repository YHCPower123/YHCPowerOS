"""WeChat Pay v3 Native gateway. The order service owns pricing and settlement."""

import asyncio
from base64 import b64decode, b64encode
from dataclasses import dataclass
from datetime import datetime
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from cryptography.exceptions import InvalidSignature, InvalidTag, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


_ORIGIN = "https://api.mch.weixin.qq.com"
_NATIVE = "/v3/pay/transactions/native"
_BY_TRADE = "/v3/pay/transactions/out-trade-no/"
_AUTH_SCHEME = "WECHATPAY2-SHA256-RSA2048"
_TRADE_NUMBER = r"[A-Za-z0-9_\-|*]{6,32}"
_TRADE_STATES = {"SUCCESS", "REFUND", "NOTPAY", "CLOSED"}
_MAX_ORDER_AMOUNT = 2_147_483_647  # WeChat integer field, in fen.
_RESPONSE_LIMIT = 65_536
MAX_NOTIFY_BYTES = 1_100_000
_UNAVAILABLE = "WECHAT_PAY_UNAVAILABLE"
_REJECTED = "WECHAT_PAY_REJECTED"
_INVALID_NOTIFICATION = "WECHAT_PAY_INVALID_NOTIFICATION"
_CONFIG_FIELDS = {
    "mchid", "appid", "merchantSerial", "merchantPrivateKeyFile",
    "platformPublicKeyId", "platformPublicKeyFile", "apiV3Key", "notifyUrl",
}


class WechatPayError(Exception):
    """A stable code safe to expose without payment data or credentials."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class WechatPayment:
    trade_no: str
    state: str
    amount_fen: int | None
    transaction_id: str | None
    successful_at: datetime | None = None


def _read_config_file(path: Path, *, private: bool) -> bytes:
    if path.is_symlink():
        raise ValueError
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    with os.fdopen(descriptor, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError
        if os.name == "posix" and (
            info.st_uid not in (0, os.geteuid()) or stat.S_IMODE(info.st_mode) & (0o037 if private else 0o022)
        ):
            raise ValueError
        value = file.read(16_385)
    if len(value) > 16_384:
        raise ValueError
    return value


def _json_object(raw: bytes) -> dict:
    def unique_keys(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError
            result[key] = value
        return result

    value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys)
    if not isinstance(value, dict):
        raise ValueError
    return value


def _matches(value, pattern: str) -> bool:
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def _is_amount(value) -> bool:
    return type(value) is int and 0 < value <= _MAX_ORDER_AMOUNT


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request(method: str, path: str, headers: dict, body: bytes):
    outgoing = Request(_ORIGIN + path, headers=headers, data=body or None, method=method)
    try:
        response = build_opener(_NoRedirect()).open(outgoing, timeout=10)
    except HTTPError as error:
        response = error
    with response:
        return response.code, response.headers, response.read(_RESPONSE_LIMIT + 1)


class WechatNativePay:
    @property
    def notify_url(self) -> str:
        return self._notify_url

    @classmethod
    def from_file(cls, path: str | Path, *, transport=_request, clock=time.time):
        """Read the merchant JSON and key files from a private deployment directory."""
        try:
            path = Path(path)
            config = _json_object(_read_config_file(path, private=True))
            if set(config) != _CONFIG_FIELDS or any(type(value) is not str or not value
                                                     for value in config.values()):
                raise ValueError
            if not (_matches(config["mchid"], r"[0-9]{1,32}")
                    and _matches(config["appid"], r"wx[0-9a-f]{16}")
                    and _matches(config["merchantSerial"], r"[A-Fa-f0-9]{1,64}")
                    and _matches(config["platformPublicKeyId"], r"PUB_KEY_ID_[0-9]{1,64}")
                    and _matches(config["apiV3Key"], r"[!-~]{32}")):
                raise ValueError
            notify = urlsplit(config["notifyUrl"])
            if (not _matches(config["notifyUrl"], r"https://[!-~]{1,247}")
                    or not notify.hostname or not notify.path.startswith("/")
                    or notify.username is not None or notify.password is not None
                    or "?" in config["notifyUrl"] or "#" in config["notifyUrl"] or "\\" in config["notifyUrl"]):
                raise ValueError
            merchant_key = serialization.load_pem_private_key(
                _read_config_file(path.parent / config["merchantPrivateKeyFile"], private=True), password=None
            )
            platform_key = serialization.load_pem_public_key(
                _read_config_file(path.parent / config["platformPublicKeyFile"], private=False)
            )
            if not isinstance(merchant_key, rsa.RSAPrivateKey) or merchant_key.key_size != 2048:
                raise ValueError
            if not isinstance(platform_key, rsa.RSAPublicKey) or platform_key.key_size != 2048:
                raise ValueError
        except (OSError, TypeError, ValueError, RecursionError, UnsupportedAlgorithm):
            raise WechatPayError(_UNAVAILABLE) from None
        return cls(config, merchant_key, platform_key, transport, clock)

    def __init__(self, config, merchant_key, platform_key, transport, clock):
        self._merchant_id = config["mchid"]
        self._app_id = config["appid"]
        self._merchant_serial = config["merchantSerial"].upper()
        self._key_id = config["platformPublicKeyId"]
        self._notify_url = config["notifyUrl"]
        self._merchant_key = merchant_key
        self._platform_key = platform_key
        self._decryptor = AESGCM(config["apiV3Key"].encode("ascii"))
        self._transport = transport
        self._clock = clock

    def _verify(self, headers, body: bytes) -> None:
        fields = {"wechatpay-timestamp", "wechatpay-nonce", "wechatpay-serial", "wechatpay-signature"}
        found = {}
        for key, value in headers.items():
            key = key.lower()
            if key in fields:
                if key in found:
                    raise ValueError
                found[key] = value
        if found.keys() != fields or found["wechatpay-serial"] != self._key_id:
            raise ValueError
        timestamp, nonce = found["wechatpay-timestamp"], found["wechatpay-nonce"]
        if (not _matches(timestamp, r"[0-9]{1,12}") or abs(self._clock() - int(timestamp)) > 300
                or not _matches(nonce, r"[!-~]{1,128}")):
            raise ValueError
        signature = found["wechatpay-signature"]
        if not _matches(signature, r"[A-Za-z0-9+/]{342}=="):
            raise ValueError
        message = f"{timestamp}\n{nonce}\n".encode("ascii") + body + b"\n"
        self._platform_key.verify(b64decode(signature, validate=True), message, padding.PKCS1v15(), hashes.SHA256())

    async def _call(self, method: str, path: str, payload=None, *, expected=200, query=False):
        body = b"" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        timestamp, nonce = int(self._clock()), secrets.token_hex(16)
        message = f"{method}\n{path}\n{timestamp}\n{nonce}\n".encode("ascii") + body + b"\n"
        signature = b64encode(self._merchant_key.sign(message, padding.PKCS1v15(), hashes.SHA256())).decode("ascii")
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Wechatpay-Serial": self._key_id,
            "Authorization": (
                f'{_AUTH_SCHEME} mchid="{self._merchant_id}",nonce_str="{nonce}",timestamp="{timestamp}",'
                f'serial_no="{self._merchant_serial}",signature="{signature}"'
            ),
        }
        try:
            status, response_headers, raw = await asyncio.to_thread(self._transport, method, path, headers, body)
            if len(raw) > _RESPONSE_LIMIT:
                raise ValueError
            self._verify(response_headers, raw)
            if status == expected == 204:
                if raw:
                    raise ValueError
                return None
            response = _json_object(raw)
        except (OSError, HTTPException, ValueError, RecursionError, InvalidSignature):
            raise WechatPayError(_UNAVAILABLE) from None
        if status == expected:
            return response
        if query and status == 404 and response.get("code") == "ORDER_NOT_EXIST":
            raise WechatPayError("WECHAT_PAY_ORDER_NOT_FOUND")
        raise WechatPayError(_UNAVAILABLE if status >= 500 or status == 429 else _REJECTED)

    async def create(self, trade_no: str, amount_fen: int, description: str, *, expires_at: datetime | None = None) -> str:
        if (not _matches(trade_no, _TRADE_NUMBER) or not _is_amount(amount_fen)
                or not isinstance(description, str) or not description.strip() or len(description) > 127):
            raise WechatPayError(_REJECTED)
        payload = {
            "appid": self._app_id, "mchid": self._merchant_id, "description": description,
            "out_trade_no": trade_no, "notify_url": self._notify_url,
            "amount": {"total": amount_fen, "currency": "CNY"},
        }
        if expires_at is not None:
            if (not isinstance(expires_at, datetime) or expires_at.utcoffset() is None
                    or expires_at.timestamp() <= self._clock()):
                raise WechatPayError(_REJECTED)
            payload["time_expire"] = expires_at.isoformat(timespec="seconds")
        response = await self._call("POST", _NATIVE, payload)
        code = response.get("code_url")
        if not _matches(code, r"weixin://wxpay/[!-~]{1,512}"):
            raise WechatPayError(_UNAVAILABLE)
        return code

    async def query(self, trade_no: str) -> WechatPayment:
        path = self._order_path(trade_no)
        response = await self._call("GET", f"{path}?mchid={self._merchant_id}", query=True)
        try:
            payment = self._payment(response)
            if payment.trade_no != trade_no:
                raise ValueError
            return payment
        except ValueError:
            raise WechatPayError(_UNAVAILABLE) from None

    async def confirmed_refund_amount(self, refund_number, trade_no, transaction_id, total_fen, *, require_original=False):
        if not _matches(refund_number, r"[A-Za-z0-9_-]{1,64}"):
            raise WechatPayError(_REJECTED)
        path = "/v3/refund/domestic/refunds/" + quote(refund_number, safe="")
        result = await self._call("GET", path)
        amount = result.get("amount")
        if (result.get("out_refund_no") != refund_number or result.get("out_trade_no") != trade_no
                or result.get("transaction_id") != transaction_id or not isinstance(amount, dict)
                or amount.get("currency") != "CNY" or amount.get("total") != total_fen):
            raise WechatPayError(_UNAVAILABLE)
        if result.get("status") != "SUCCESS" or (require_original and result.get("channel") != "ORIGINAL"):
            return None
        refunded = amount.get("refund")
        if not _is_amount(refunded) or refunded > total_fen:
            raise WechatPayError(_UNAVAILABLE)
        return refunded

    async def close(self, trade_no: str) -> None:
        await self._call("POST", self._order_path(trade_no) + "/close", {"mchid": self._merchant_id}, expected=204)

    @staticmethod
    def _order_path(trade_no: str) -> str:
        if not _matches(trade_no, _TRADE_NUMBER):
            raise WechatPayError(_REJECTED)
        return _BY_TRADE + quote(trade_no, safe="")

    def decode_notification(self, headers, body: bytes) -> WechatPayment:
        try:
            if not 0 < len(body) <= MAX_NOTIFY_BYTES:
                raise ValueError
            self._verify(headers, body)
            event = _json_object(body)
            resource = event.get("resource")
            if (event.get("event_type") != "TRANSACTION.SUCCESS"
                    or event.get("resource_type") != "encrypt-resource"
                    or not isinstance(resource, dict)
                    or resource.get("algorithm") != "AEAD_AES_256_GCM"
                    or resource.get("original_type") != "transaction"):
                raise ValueError
            nonce, data, ciphertext = resource.get("nonce"), resource.get("associated_data", ""), resource.get("ciphertext")
            if not _matches(nonce, r"[!-~]{12}") or not isinstance(data, str) or not isinstance(ciphertext, str):
                raise ValueError
            plaintext = self._decryptor.decrypt(nonce.encode("ascii"), b64decode(ciphertext, validate=True), data.encode("utf-8"))
            payment = self._payment(_json_object(plaintext), notification=True)
            if payment.state != "SUCCESS":
                raise ValueError
            return payment
        except (ValueError, RecursionError, InvalidTag, InvalidSignature):
            raise WechatPayError(_INVALID_NOTIFICATION) from None

    def _payment(self, body: dict, *, notification=False) -> WechatPayment:
        trade_no, state = body.get("out_trade_no"), body.get("trade_state")
        trade_type, transaction = body.get("trade_type"), body.get("transaction_id")
        amount = body.get("amount")
        if (body.get("appid") != self._app_id or body.get("mchid") != self._merchant_id
                or not _matches(trade_no, _TRADE_NUMBER) or not isinstance(state, str) or state not in _TRADE_STATES
                or trade_type not in ("NATIVE", None)):
            raise ValueError
        total = None
        if amount is not None:
            if (not isinstance(amount, dict) or amount.get("currency", None if notification else "CNY") != "CNY"
                    or amount.get("payer_currency", "CNY") != "CNY"):
                raise ValueError
            total = amount.get("total")
            if total is not None and not _is_amount(total):
                raise ValueError
        if transaction is not None and not _matches(transaction, r"[0-9]{1,32}"):
            raise ValueError
        if state == "SUCCESS" and (trade_type != "NATIVE" or total is None or transaction is None):
            raise ValueError
        successful_at = None
        if state == "SUCCESS" and "success_time" in body:
            value = body["success_time"]
            if not isinstance(value, str) or len(value) > 64 or "T" not in value:
                raise ValueError
            successful_at = datetime.fromisoformat(value)
            if successful_at.utcoffset() is None:
                raise ValueError
        return WechatPayment(trade_no, state, total, transaction, successful_at)
