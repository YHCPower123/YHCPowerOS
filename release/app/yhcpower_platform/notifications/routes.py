"""The admin pages "企业微信通知" and "用户消息"."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import time
import json
import re
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from ..database import connect
from . import user_messages, wecom, work_notices

PREFIX = "/api/v2/admin"
Kind = Literal["DAILY", "PAYMENT", "WITHDRAWAL", "REGISTRATION", "SYSTEM", "ENQUIRY"]
Topic = Literal["account", "project", "article", "alarm"]
Channel = Literal["mini", "service"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)


class WorkSettings(Input):
    expectedRevision: Annotated[int, Field(strict=True, ge=1)]
    enabled: StrictBool
    kinds: Annotated[list[Kind], Field(max_length=6)]
    dailyTime: Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]
    # Left out or empty keeps the saved address. Checked in the route: the framework's own refusal would repeat the value.
    webhook: str | None = Field(None, repr=False)


class TopicSettings(Input):
    enabled: StrictBool
    daysBefore: Annotated[int, Field(strict=True, ge=1, le=7)] | None = None


class Template(Input):
    templateId: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{6,128}$")]
    fields: Annotated[dict[str, str], Field(min_length=1, max_length=10)]


class Broadcast(Input):
    key: UUID
    title: Annotated[str, Field(min_length=1, max_length=20)]
    detail: Annotated[str, Field(max_length=300)] = ""
    articleId: Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")] | None = None


def create_message_router(database_url: str | None, access, sender=None, post=wecom.post) -> APIRouter:
    router = APIRouter(prefix=PREFIX)

    @asynccontextmanager
    async def admitted(request: Request, response: Response):
        """Who may do what is decided in admin_staff/policy.py; here only the platform administrator site gets in."""
        context = await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        if database_url is None:
            raise HTTPException(503, "MESSAGE_STORAGE_UNAVAILABLE")
        connection = None
        try:
            connection = await connect(database_url, timeout=5, command_timeout=20)
            yield connection, UUID(context["subject"]["user"]["userId"])
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "MESSAGE_STORAGE_UNAVAILABLE") from None
        finally:
            if connection is not None:
                await connection.close()

    async def work_view(connection):
        row = await connection.fetchrow("SELECT * FROM public.admin_notice_settings")
        records = await connection.fetch("SELECT * FROM public.admin_notice ORDER BY notice_id DESC LIMIT 50")
        return {"revision": row["revision"], "enabled": row["enabled"], "kinds": [*row["kinds"], *(["ENQUIRY"] if row["enquiries"] else [])], "dailyTime": row["daily_time"].strftime("%H:%M"),
                "robotConfigured": bool(row["webhook"]),
                "records": [{"id": item["notice_id"], "kind": item["kind"], "content": item["content"], "state": item["state"],
                             "reason": item["reason"], "at": item["created_at"].isoformat()} for item in records]}

    @router.get("/work-notices")
    async def work_read(request: Request, response: Response):
        async with admitted(request, response) as (connection, _):
            return await work_view(connection)

    @router.put("/work-notices")
    async def work_save(request: Request, response: Response, body: WorkSettings):
        if body.webhook and not wecom.ADDRESS.fullmatch(body.webhook):
            raise HTTPException(422, "WECOM_ADDRESS_INVALID")
        async with admitted(request, response) as (connection, person):
            async with connection.transaction():
                row = await connection.fetchrow("SELECT * FROM public.admin_notice_settings FOR UPDATE")
                if row["revision"] != body.expectedRevision:
                    raise HTTPException(409, "WORK_NOTICE_CHANGED")
                webhook = body.webhook or row["webhook"]
                if body.enabled and not webhook:
                    raise HTTPException(422, "WECOM_ADDRESS_REQUIRED")
                # Switching on starts from now; earlier payments are not announced.
                await connection.execute(
                    "UPDATE public.admin_notice_settings SET revision=revision+1,enabled=$1,kinds=$2,enquiries=$6,daily_time=$3,webhook=$4,updated_by=$5,updated_at=now(),"
                    "started_at=CASE WHEN $1 AND NOT enabled THEN now() ELSE started_at END", body.enabled, sorted(set(body.kinds) - {"ENQUIRY"}),
                    time.fromisoformat(body.dailyTime), webhook, person, "ENQUIRY" in body.kinds)
            return await work_view(connection)

    @router.get("/work-notices/daily")
    async def work_daily(request: Request, response: Response):
        async with admitted(request, response) as (connection, _):
            return {"content": await work_notices.daily_content(connection)}

    @router.post("/work-notices/test")
    async def work_test(request: Request, response: Response):
        async with admitted(request, response) as (connection, _):
            if not await connection.fetchval("SELECT webhook FROM public.admin_notice_settings"):
                raise HTTPException(422, "WECOM_ADDRESS_REQUIRED")
            notice = await work_notices.add(connection, "TEST", "【测试】" + await work_notices.daily_content(connection))
            await work_notices.deliver(connection, only=notice, post=post)
            return await work_view(connection)

    async def user_view(connection, before=None):
        report = json.loads(await connection.fetchval("SELECT public.user_message_report($1,50)", before))
        topics = {row["topic"]: row["enabled"] for row in await connection.fetch("SELECT topic,enabled FROM public.user_message_topic")}
        templates = await connection.fetch("SELECT * FROM public.user_message_template")
        return {**report, "daysBefore": await connection.fetchval("SELECT days_before FROM public.cloud_temporary_message_settings"),
                "topics": [{"topic": topic, "title": title, "enabled": topics[topic],
                            "templates": {row["channel"]: {"templateId": row["template_id"], "title": row["title"], "fields": json.loads(row["fields"])}
                                          for row in templates if row["topic"] == topic}} for topic, title in user_messages.TOPICS.items()],
                "wechatConfigured": sender is not None}

    @router.get("/user-messages")
    async def user_read(request: Request, response: Response, before: Annotated[int | None, Query(ge=1)] = None):
        async with admitted(request, response) as (connection, _):
            return await user_view(connection, before)

    @router.put("/user-messages/topics/{topic}")
    async def topic_save(request: Request, response: Response, topic: Topic, body: TopicSettings):
        async with admitted(request, response) as (connection, person):
            async with connection.transaction():
                # Events that happened while the topic was off are not sent later.
                await connection.execute("UPDATE public.user_message_topic SET since=CASE WHEN $2 AND NOT enabled THEN now() ELSE since END,enabled=$2 "
                                         "WHERE topic=$1", topic, body.enabled)
                if topic == "project" and body.daysBefore is not None:
                    await connection.execute("UPDATE public.cloud_temporary_message_settings SET days_before=$1,updated_at=now(),updated_by=$2",
                                             body.daysBefore, person)
            return await user_view(connection)

    async def provider_templates(channel):
        if sender is None:
            raise HTTPException(503, "WECHAT_NOT_CONFIGURED")
        try:
            return await asyncio.to_thread(sender.templates, channel)
        except user_messages.ProviderError as error:
            raise HTTPException(502, "WECHAT_NOT_CONFIGURED" if str(error).endswith("NOT_CONFIGURED") else "WECHAT_UNAVAILABLE") from None

    @router.get("/user-messages/templates/{channel}")
    async def templates(request: Request, response: Response, channel: Channel):
        async with admitted(request, response):
            return {"items": await provider_templates(channel)}

    @router.put("/user-messages/templates/{channel}/{topic}")
    async def template_save(request: Request, response: Response, channel: Channel, topic: Topic, body: Template):
        async with admitted(request, response) as (connection, person):
            if channel == "service" and topic == "article":
                raise HTTPException(422, "SERVICE_ARTICLE_NOT_ALLOWED")
            chosen = next((row for row in await provider_templates(channel) if row["templateId"] == body.templateId), None)
            valid = lambda source: source in user_messages.SOURCES or re.fullmatch(r"text:[^\x00-\x1f]{1,20}", source)
            if (chosen is None or {field["key"] for field in chosen["fields"]} != set(body.fields)
                    or not all(valid(source) for source in body.fields.values())):
                raise HTTPException(422, "MESSAGE_TEMPLATE_INVALID")
            await connection.execute(
                "INSERT INTO public.user_message_template(channel,topic,template_id,title,fields,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,$6) "
                "ON CONFLICT(channel,topic) DO UPDATE SET template_id=$3,title=$4,fields=$5::jsonb,updated_by=$6,updated_at=now()",
                channel, topic, body.templateId, chosen["title"], json.dumps(body.fields, ensure_ascii=False), person)
            return await user_view(connection)

    @router.delete("/user-messages/templates/{channel}/{topic}")
    async def template_remove(request: Request, response: Response, channel: Channel, topic: Topic):
        async with admitted(request, response) as (connection, _):
            await connection.execute("DELETE FROM public.user_message_template WHERE channel=$1 AND topic=$2", channel, topic)
            return await user_view(connection)

    @router.post("/user-messages/broadcast")
    async def broadcast(request: Request, response: Response, body: Broadcast):
        async with admitted(request, response) as (connection, _):
            if body.articleId and not await connection.fetchval(
                    "SELECT desktop FROM public.platform_knowledge_version v JOIN public.platform_knowledge_article a "
                    "ON a.id=v.article_id AND a.active_version=v.version WHERE a.id=$1", body.articleId):
                raise HTTPException(422, "MESSAGE_ARTICLE_NOT_PUBLISHED")
            count = await connection.fetchval("SELECT public.user_message_broadcast($1,$2,$3,$4)", str(body.key), body.title, body.detail, body.articleId)
            return {**await user_view(connection), "queued": count}

    return router
