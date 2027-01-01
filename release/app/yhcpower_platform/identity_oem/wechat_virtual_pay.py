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
_KEY_REFUSED = "268490003"
_BUSY = {"268490011", "268490012", "268490015"}
_REFUNDED = {5, 8, 9, 10}
_PAID = {2: "SUCCESS", 3: "SUCCESS", 4: "SUCCESS", 5: "REFUND", 7: "REFUND", 8: "REFUND", 9: "REFUND", 10: "REFUND", 6: "CLOSED"}


@dataclass(frozen=True)
class VirtualPayment(WechatPayment):
    delivered: bool = False


def _article(sku):
    """WeChat allows 20 characters for the id of an article. A longer one is cut and marked, so that it stays unique."""
    return sku if len(sku) <= 20 else f"{sku[:11]}-{hashlib.sha256(sku.encode()).hexdigest()[:8]}"


def goods(sku, amount_fen):
    """The article to set up in WeChat for a SKU: its id, the number bought and the price of one."""
    if sku.startswith("CASH-"):
        if amount_fen % 100:
            raise WechatPayError("WECHAT_PAY_REJECTED")
        return "CASH", amount_fen // 100, 100
    return _article(sku.removesuffix("-RENEW") if sku.startswith(("PROJECTS-", "SPACE-")) else sku), 1, amount_fen


def _sign(key, message):
    return hmac.new(key.encode(), message.encode(), hashlib.sha256).hexdigest()


class WechatVirtualPay:
    pause = 1.0  # Seconds between two questions about an article.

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
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return await asyncio.to_thread(self._client.mini_program_payment, path, body, _sign(self._app_key, path + "&" + body))

    async def check(self):
        """VIRTUAL_OK, or why WeChat refuses the key. WeChat offers no way to check the OfferID."""
        try:
            await self._call("/xpay/query_upload_goods", {"env": self._env})
        except WechatIdentityError as error:
            code = str(error).removeprefix(_API_ERROR)
            if code == _KEY_REFUSED:
                return "VIRTUAL_KEY"
            if code == "268490021":
                return "VIRTUAL_NOT_OPEN"
            # WeChat checks the signature first, so these answers also prove the key.
            return "VIRTUAL_OK" if code in _BUSY or code == "268490002" else "NO_ANSWER"
        return "VIRTUAL_OK"

    async def set_up(self, article, name, price_fen, picture):
        """Creates an article in WeChat and releases it. WeChat works on one article at a time.

        READY; EXISTS: WeChat has had this article before and may keep its old price; KEY, BUSY, FAILED or NO_ANSWER.
        """
        item = {"id": article, "name": name[:20], "price": price_fen, "remark": name, "item_url": picture}
        try:
            existed = False
            for step, body in (("upload", item), ("publish", {"id": article})):
                await self._call(f"/xpay/start_{step}_goods", {f"{step}_item": [body], "env": self._env})
                state = await self._finished(step, article)
                if state not in (1, 2):
                    return "BUSY" if state is None else "FAILED"
                existed |= state == 1
        except WechatIdentityError as error:
            code = str(error).removeprefix(_API_ERROR)
            return "KEY" if code == _KEY_REFUSED else "BUSY" if code in _BUSY else "NO_ANSWER" if code == str(error) else "FAILED"
        return "EXISTS" if existed else "READY"

    async def _finished(self, step, article, attempts=12):
        """How WeChat finished with this article: 1 existed before, 2 done, 3 failed. None: still working."""
        for _ in range(attempts):
            await asyncio.sleep(self.pause)
            reply = await self._call(f"/xpay/query_{step}_goods", {"env": self._env})
            items = reply.get(f"{step}_item")
            for item in items if isinstance(items, list) else ():
                if isinstance(item, dict) and item.get("id") == article and item.get(f"{step}_status") in (1, 2, 3):
                    return item[f"{step}_status"]
        return None

    async def refunded(self, trade_no, payer):
        """What WeChat has given back of an order so far, in fen."""
        try:
            reply = await self._call("/xpay/query_order", {"openid": payer, "env": self._env, "order_id": trade_no})
        except WechatIdentityError:
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE") from None
        order = reply.get("order")
        if not isinstance(order, dict) or order.get("order_id") != trade_no:
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
        total, left, status = order.get("order_fee"), order.get("left_fee"), order.get("status")
        if type(total) is not int or type(left) is not int or not 0 <= left <= total:
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
        # Nothing left counts only together with a refund: an order without one could show it as empty.
        return total - left if left or status in _REFUNDED else 0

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
