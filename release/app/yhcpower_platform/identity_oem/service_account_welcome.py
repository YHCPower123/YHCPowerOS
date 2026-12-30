"""Verified official-account messages: a welcome for new followers, one pointer a day for people who write.

Neither reply participates in sign-in."""

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from xml.etree import ElementTree as xml

import asyncpg
from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from ..database import connect as pooled_connect
from ..site_brand import branded
from ..system_settings.content import PostgresContentRepository
from ..system_settings.models import SystemSettingsError

MAX_EVENT_BYTES = 16 * 1024
CALLBACK = "/auth/service-account/events"
# The address may be entered in the WeChat console without the final "s".
CALLBACK_WITHOUT_S = CALLBACK.removesuffix("s")


def payload(tag, fields):
    root = xml.Element(tag)
    for name, value in fields.items():
        xml.SubElement(root, name).text = value
    return xml.tostring(root, encoding="utf-8")


def safe_xml(source):
    if b"<!DOCTYPE" in source.upper() or b"<!ENTITY" in source.upper() or b"\x00" in source:
        raise ValueError("unsupported XML")
    return xml.fromstring(source.decode("utf-8"))


class WechatEventCodec:
    def __init__(self, app_id, token, key):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", app_id) or not 3 <= len(token) <= 128 or len(key) != 32:
            raise ValueError("invalid callback credentials")
        self.app_id = app_id
        self.token = token
        self.cipher = Cipher(algorithms.AES(key), modes.CBC(key[:16]))

    def signature(self, timestamp, nonce, encrypted=""):
        if (not re.fullmatch(r"[0-9]{1,12}", timestamp or "")
                or abs(int(timestamp) - time.time()) > 300
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", nonce or "")):
            raise ValueError("invalid callback parameters")
        return hashlib.sha1("".join(sorted([self.token, timestamp, nonce, encrypted])).encode()).hexdigest()

    def verify(self, timestamp, nonce, signature, encrypted=""):
        if not isinstance(signature, str) or not signature.isascii() or not hmac.compare_digest(
                self.signature(timestamp, nonce, encrypted), signature):
            raise ValueError("invalid callback signature")

    def unwrap(self, event, timestamp, nonce, signature):
        outer = safe_xml(event)
        encrypted = outer.findtext("Encrypt")
        if outer.tag != "xml" or not encrypted:
            raise ValueError("expected encrypted message")
        self.verify(timestamp, nonce, signature, encrypted)
        decryptor, unpadder = self.cipher.decryptor(), padding.PKCS7(256).unpadder()
        data = unpadder.update(decryptor.update(base64.b64decode(encrypted, validate=True)) + decryptor.finalize()) + unpadder.finalize()
        if len(data) < 20:
            raise ValueError("invalid encrypted frame")
        size = int.from_bytes(data[16:20], "big")
        if not hmac.compare_digest(data[20 + size:], self.app_id.encode()):
            raise ValueError("invalid recipient")
        return data[20:20 + size]

    def wrap(self, message, timestamp, nonce):
        frame = secrets.token_bytes(16) + len(message).to_bytes(4, "big") + message + self.app_id.encode()
        padder, encryptor = padding.PKCS7(256).padder(), self.cipher.encryptor()
        encrypted = base64.b64encode(encryptor.update(padder.update(frame) + padder.finalize()) + encryptor.finalize()).decode()
        return payload("xml", {
            "Encrypt": encrypted, "MsgSignature": self.signature(timestamp, nonce, encrypted),
            "TimeStamp": timestamp, "Nonce": nonce,
        })


class ServiceAccountWelcome:
    def __init__(self, codec, origin, claim, texts):
        self.codec = codec
        self.links = f'<a href="{origin}/about">了解源和储</a>\n<a href="{origin}/download">下载桌面端</a>'
        self.claim = claim
        self.texts = texts

    async def reply(self, event, timestamp, nonce, signature):
        message = safe_xml(self.codec.unwrap(event, timestamp, nonce, signature))
        kind = message.findtext("MsgType")
        written = kind == "text"
        if message.tag != "xml" or not written and (kind != "event" or message.findtext("Event") != "subscribe"):
            return None
        sender = message.findtext("FromUserName", "")
        recipient = message.findtext("ToUserName", "")
        if not all(re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value) for value in (sender, recipient)):
            raise ValueError("invalid event participants")
        texts = await self.texts()
        if written and not texts["answerEnabled"]:
            return None
        # A second message on the same day (Beijing time) stays unanswered, so a person can take over in the WeChat console.
        occasion = time.strftime(":%Y-%m-%d", time.gmtime(time.time() + 8 * 3600)) if written else ""
        subject = hashlib.sha256((self.codec.app_id + ":" + sender + occasion).encode()).hexdigest()
        if not await self.claim(subject):
            return None
        reply = payload("xml", {
            "ToUserName": sender, "FromUserName": recipient,
            "CreateTime": str(int(time.time())), "MsgType": "text",
            "Content": texts["answer" if written else "welcome"] + "\n" + branded(self.links),
        })
        return self.codec.wrap(reply, str(int(time.time())), secrets.token_hex(12))


def create_service_account_welcome_router(credentials_dir, database_url, origin):
    replies = PostgresContentRepository(database_url, "service_account_replies", "SERVICE_ACCOUNT_REPLIES")
    router = APIRouter()

    def configured_codec():
        try:
            credentials = json.loads((credentials_dir / "official-account-events.json").read_text(encoding="utf-8"))
            return WechatEventCodec(credentials["appId"], credentials["token"],
                                    base64.b64decode(credentials["encodingAesKey"] + "=", validate=True))
        except (OSError, ValueError, KeyError, TypeError):
            return None

    async def claim(subject):
        connection = await pooled_connect(database_url, timeout=2, command_timeout=2)
        try:
            return await connection.fetchval(
                "INSERT INTO public.service_account_welcome(subject) VALUES($1) ON CONFLICT DO NOTHING RETURNING TRUE", subject)
        finally:
            await connection.close()

    def plain(text):
        return Response(text, media_type="text/plain", headers={"Cache-Control": "no-store"})

    @router.get(CALLBACK_WITHOUT_S, include_in_schema=False)
    @router.get(CALLBACK, include_in_schema=False)
    async def verify(request: Request):
        codec = configured_codec()
        if codec is None:
            raise HTTPException(404)
        query = request.query_params
        echo = query.get("echostr", "")
        try:
            codec.verify(query.get("timestamp"), query.get("nonce"), query.get("signature"))
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", echo):
                raise ValueError("invalid echo")
        except ValueError:
            raise HTTPException(403) from None
        return plain(echo)

    @router.post(CALLBACK_WITHOUT_S, include_in_schema=False)
    @router.post(CALLBACK, include_in_schema=False)
    async def receive(request: Request):
        event = bytearray()
        async for chunk in request.stream():
            event.extend(chunk)
            if len(event) > MAX_EVENT_BYTES:
                raise HTTPException(413)
        codec = configured_codec()
        if codec is None:
            # WeChat shows followers an error unless every message is acknowledged.
            return plain("success")
        query = request.query_params
        try:
            reply = await ServiceAccountWelcome(codec, origin, claim, replies.get).reply(
                bytes(event), query.get("timestamp"), query.get("nonce"), query.get("msg_signature"))
        except (ValueError, xml.ParseError):
            raise HTTPException(403) from None
        except (SystemSettingsError, asyncpg.PostgresError, OSError, TimeoutError):
            return plain("success")
        return Response(reply, media_type="application/xml", headers={"Cache-Control": "no-store"}) if reply else plain("success")

    return router
