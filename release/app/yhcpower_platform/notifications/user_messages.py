"""Notifications to registered users, through the mini program or the service account."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import re
import time

from ..identity_oem.wechat_identity import WechatIdentityError, _request
from ..site_identity import MINI_APP

BEIJING = timezone(timedelta(hours=8))
TOPICS = {"account": "充值与套餐", "project": "项目到期提醒", "article": "文章与公告", "alarm": "设备告警"}
SOURCES = ("title", "detail", "time", "amount", "topic")
# WeChat's limits for each kind of template field.
LENGTHS = {"thing": 20, "phrase": 5, "const": 20, "character_string": 32, "name": 10}
PER_ROUND = 200


class ProviderError(Exception):
    pass


def read_fields(content: str) -> list[dict]:
    """The named slots of a template, in order: [{key, label}]."""
    return [{"key": key, "label": label.strip(" :：") or key}
            for label, key in re.findall(r"([^\n{}]*)\{\{([a-z_]+[0-9]+)\.DATA\}\}", content)]


def guess(fields: list[dict]) -> dict[str, str]:
    """A first proposal for what goes where; the administrator can change it."""
    order, out = iter(("title", "detail", "topic", "topic", "topic")), {}
    for field in fields:
        kind = field["key"].rstrip("0123456789")
        out[field["key"]] = ("time" if kind in ("time", "date") else "amount" if kind == "amount" else
                             "topic" if kind in ("phrase", "const") else next(order, "topic"))
    return out


def fill(fields: dict[str, str], message: dict) -> dict[str, dict]:
    when = datetime.fromtimestamp(float(message["at"]), BEIJING)
    values = {"title": message["title"], "detail": message["detail"] or message["title"], "topic": TOPICS[message["topic"]]}
    out = {}
    for key, source in fields.items():
        kind = key.rstrip("0123456789")
        if source == "time":
            value = when.strftime("%Y-%m-%d" if kind == "date" else "%Y-%m-%d %H:%M")
        elif source == "amount":
            value = f"¥{(message['amountFen'] or 0) / 100:.2f}"
        else:
            value = source[5:] if source.startswith("text:") else values[source]
            limit = LENGTHS.get(kind, 20)
            value = value if len(value) <= limit else value[:limit - 1] + "…" if limit > 5 else value[:limit]
        out[key] = {"value": value}
    return out


class WechatSender:
    """Both accounts' notification calls. Tokens are kept for a while instead of being asked for with every message."""

    def __init__(self, client):
        self.client, self._tokens = client, {}

    def _call(self, channel: str, path: str, body: dict | None = None) -> dict:
        provider = "mini-program" if channel == "mini" else "official-account"
        for fresh in (False, True):
            held = self._tokens.get(channel)
            if fresh or held is None or held[0] < time.monotonic():
                app_id, secret = self.client._credential(provider)
                reply = _request("/cgi-bin/stable_token", body={"appid": app_id, "secret": secret, "grant_type": "client_credential",
                                                                "force_refresh": False}, timeout=5)
                held = self._tokens[channel] = (time.monotonic() + min(max(int(reply.get("expires_in", 0)) - 300, 0), 3600), reply["access_token"])
            try:
                return _request(path, query={"access_token": held[1]}, body=body, timeout=8)
            except WechatIdentityError as error:
                if fresh or str(error) not in ("WECHAT_IDENTITY_API_40001", "WECHAT_IDENTITY_API_42001", "WECHAT_IDENTITY_API_40014"):
                    raise
        raise AssertionError

    def templates(self, channel: str) -> list[dict]:
        try:
            if channel == "mini":
                rows = [(row["priTmplId"], row["title"], row["content"]) for row in self._call(channel, "/wxaapi/newtmpl/gettemplate")["data"]]
            else:
                rows = [(row["template_id"], row["title"], row["content"]) for row in
                        self._call(channel, "/cgi-bin/template/get_all_private_template")["template_list"]]
        except (WechatIdentityError, KeyError, TypeError) as error:
            raise ProviderError(str(error)) from None
        return [{"templateId": key, "title": title, "fields": fields, "proposal": guess(fields)}
                for key, title, content in rows if (fields := read_fields(content))]

    def send(self, message: dict) -> tuple[str, str]:
        """(outcome, code) for user_message_finish."""
        channel, article = message["channel"], message.get("article")
        page = f"pages/workspace/index?article={article}" if article else "pages/messages/index"
        body = {"touser": message["to"], "template_id": message["template"], "data": fill(message["fields"], message)}
        try:
            if channel == "mini":
                self._call(channel, "/cgi-bin/message/subscribe/send",
                           {**body, "page": page, "lang": "zh_CN",
                            "miniprogram_state": "formal" if self.client._mini_version == "release" else "trial"})
            else:
                self._call(channel, "/cgi-bin/message/template/send",
                           {**body, "miniprogram": {"appid": MINI_APP, "pagepath": page}, "client_msg_id": f"yhc-{message['id']}"})
        except WechatIdentityError as error:
            code = str(error)
            number = code.removeprefix("WECHAT_IDENTITY_API_")
            if number == "43101":
                return "REFUSED", code
            if channel == "service" and number in ("43004", "40003"):
                return "UNFOLLOWED", code
            if number in ("-1", "45009", "45011"):
                return "RETRY", code
            # No clear answer: the user may already have it, so it is not sent again.
            return ("FAILED" if number != code or code.endswith("NOT_CONFIGURED") else "UNKNOWN"), code
        return "SENT", ""


async def collect(connection) -> int:
    return await connection.fetchval("SELECT public.user_message_collect()")


async def deliver(connection, sender) -> int:
    """Send what is due, one at a time. Returns how many were handed to WeChat."""
    count = 0
    while count < PER_ROUND:
        message = json.loads(await connection.fetchval("SELECT public.user_message_claim()"))
        if not message:
            break
        outcome, code = await asyncio.to_thread(sender.send, message)
        await connection.execute("SELECT public.user_message_finish($1,$2,$3)", message["id"], outcome, code)
        count += 1
    return count
