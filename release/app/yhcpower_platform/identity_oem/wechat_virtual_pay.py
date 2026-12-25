"""WeChat virtual payment: what the mini program must use for points, memberships and top-ups.

Android pays with WeChat Pay and iOS with Apple. The order service owns pricing and settlement;
an order counts as paid only after WeChat confirms it to this server.
"""

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import hmac
import json
from pathlib import Path
import re

from .wechat_identity import WechatIdentityError
from .wechat_native_pay import WechatPayError, WechatPayment, _json_object, _read_config_file


_FIELDS = {"offerId", "appKey", "environment"}
_ENVIRONMENTS = {"live": 0, "sandbox": 1}
_API_ERROR = "WECHAT_IDENTITY_API_"
# Errors about our own access or signature. Any other answer to a query means there is no such paid order.
_OWN_ERRORS = {"-1", "40001", "40013", "40014", "42001", "45009", "45011", "48001", "61024", "268490003"}
_PAID = {2: "SUCCESS", 3: "SUCCESS", 4: "SUCCESS", 5: "REFUND", 7: "REFUND", 8: "REFUND", 9: "REFUND", 10: "REFUND", 6: "CLOSED"}


@dataclass(frozen=True)
class VirtualPayment(WechatPayment):
    delivered: bool = False


def goods(sku, amount_fen):
    """The article to set up in WeChat for a SKU: its id, the number bought and the price of one."""
    if sku.startswith("CASH-"):
        if amount_fen % 100:
            raise WechatPayError("WECHAT_PAY_REJECTED")
        return "CASH", amount_fen // 100, 100
    return sku.removesuffix("-RENEW") if sku.startswith("PROJECTS-") else sku, 1, amount_fen


def _sign(key, message):
    return hmac.new(key.encode(), message.encode(), hashlib.sha256).hexdigest()


class WechatVirtualPay:
    @classmethod
    def from_file(cls, path, client):
        try:
            config = _json_object(_read_config_file(Path(path), private=True))
            if (set(config) != _FIELDS or any(type(value) is not str for value in config.values())
                    or not re.fullmatch(r"[0-9A-Za-z_-]{1,64}", config["offerId"])
                    or not re.fullmatch(r"[!-~]{16,128}", config["appKey"])
                    or config["environment"] not in _ENVIRONMENTS):
                raise ValueError
        except (OSError, ValueError, RecursionError):
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE") from None
        return cls(config, client)

    def __init__(self, config, client):
        self._offer_id = config["offerId"]
        self._app_key = config["appKey"]
        self._env = _ENVIRONMENTS[config["environment"]]
        self._client = client

    @property
    def sandbox(self):
        return self._env == 1

    async def sign_in(self, code):
        """The payer and the key that signs for them. The key is used at once and never stored."""
        return await asyncio.to_thread(self._client.mini_program_session, code)

    def checkout(self, trade_no, sku, amount_fen, session_key):
        """The arguments of wx.requestVirtualPayment. WeChat accepts each trade number once."""
        product, quantity, price = goods(sku, amount_fen)
        data = json.dumps({
            "offerId": self._offer_id, "buyQuantity": quantity, "env": self._env, "currencyType": "CNY",
            "productId": product, "goodsPrice": price, "outTradeNo": trade_no, "attach": sku,
        }, separators=(",", ":"))
        return {"mode": "short_series_goods", "signData": data,
                "paySig": _sign(self._app_key, "requestVirtualPayment&" + data), "signature": _sign(session_key, data)}

    async def _call(self, path, payload):
        body = json.dumps(payload, separators=(",", ":"))
        return await asyncio.to_thread(self._client.mini_program_payment, path, body, _sign(self._app_key, path + "&" + body))

    async def query(self, trade_no, payer):
        """The state of an order, or None while WeChat knows no such order."""
        try:
            reply = await self._call("/xpay/query_order", {"openid": payer, "env": self._env, "order_id": trade_no})
        except WechatIdentityError as error:
            code = str(error).removeprefix(_API_ERROR)
            if code == str(error) or code in _OWN_ERRORS:
                raise WechatPayError("WECHAT_PAY_UNAVAILABLE") from None
            return None
        order = reply.get("order")
        if not isinstance(order, dict) or order.get("order_id") != trade_no or type(order.get("status")) is not int:
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
        state = _PAID.get(order["status"], "NOTPAY")
        if state != "SUCCESS":
            return VirtualPayment(trade_no, state, None, None)
        amount, transaction, paid = order.get("order_fee"), order.get("wx_order_id"), order.get("paid_time")
        if (type(amount) is not int or amount <= 0 or type(paid) is not int or paid <= 0
                or not isinstance(transaction, str) or not re.fullmatch(r"[!-~]{1,128}", transaction)):
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
        return VirtualPayment(trade_no, state, amount, transaction, datetime.fromtimestamp(paid, timezone.utc),
                              delivered=order["status"] == 4)

    async def deliver(self, trade_no):
        """Tell WeChat that the purchase arrived. Repeating it is harmless."""
        try:
            await self._call("/xpay/notify_provide_goods", {"env": self._env, "order_id": trade_no})
        except WechatIdentityError as error:
            if str(error) != _API_ERROR + "268490004":  # Already reported.
                raise WechatPayError("WECHAT_PAY_UNAVAILABLE") from None
