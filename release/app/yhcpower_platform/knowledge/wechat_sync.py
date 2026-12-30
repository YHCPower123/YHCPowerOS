import asyncio
from datetime import UTC, datetime, timedelta, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
import logging
import re
from typing import Literal
from urllib.error import URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from pydantic import Field, ValidationError

from .models import Article, Identifier, Input, KnowledgeError, Revision, ShortText
from .service import wechat_identity


class SaveWechatSettings(Input):
    expectedRevision: Revision
    account: ShortText
    categoryId: Identifier
    visibility: Literal["GUEST", "LOGIN", "OEM"]
    enabled: bool = Field(strict=True)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class WechatClient:
    def __init__(self, app_id, secret):
        self.app_id = app_id
        self.secret = secret

    def post(self, path, body, token=None):
        url = "https://api.weixin.qq.com" + path
        if token:
            url += "?" + urlencode({"access_token": token})
        request = Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        limit = 8 * 1024 * 1024
        try:
            with build_opener(NoRedirect()).open(request, timeout=12) as response:
                raw = response.read(limit + 1)
            if len(raw) > limit:
                raise ValueError
            payload = json.loads(raw)
        except (URLError, OSError, ValueError):
            raise KnowledgeError("KNOWLEDGE_WECHAT_UPSTREAM_FAILED", 502) from None
        if not isinstance(payload, dict):
            raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
        code = payload.get("errcode", 0)
        if type(code) is not int:
            raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
        if code:
            raise KnowledgeError(f"KNOWLEDGE_WECHAT_API_{code}", 502)
        return payload

    async def articles(self):
        auth = await asyncio.to_thread(self.post, "/cgi-bin/stable_token", {
            "grant_type": "client_credential", "appid": self.app_id,
            "secret": self.secret, "force_refresh": False,
        })
        token = auth.get("access_token")
        if not isinstance(token, str) or not token:
            raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
        offset, result = 0, []
        for _ in range(100):
            page = await asyncio.to_thread(self.post, "/cgi-bin/freepublish/batchget",
                                           {"offset": offset, "count": 20, "no_content": 0}, token)
            items, total = page.get("item", []), page.get("total_count")
            count = page.get("item_count")
            if (not isinstance(items, list) or type(total) is not int or total < 0
                    or type(count) is not int or count != len(items) or not 0 <= count <= 20):
                raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
            for item in items:
                content = item.get("content") if isinstance(item, dict) else None
                news = content.get("news_item") if isinstance(content, dict) else None
                if not isinstance(news, list):
                    raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
                result.extend(news)
            offset += count
            if offset >= total:
                return result
            if not count:
                raise KnowledgeError("KNOWLEDGE_WECHAT_RESPONSE_INVALID", 502)
        raise KnowledgeError("KNOWLEDGE_WECHAT_PAGE_LIMIT", 502)


class ArticleText(HTMLParser):
    BLOCKS = frozenset({"p", "div", "section", "article", "li", "blockquote", "tr", "br", "h1", "h2", "h3", "h4", "h5", "h6"})
    HIDDEN = frozenset({"script", "style", "iframe", "svg", "template", "object", "noscript", "head"})

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN:
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag in self.BLOCKS:
            self.parts.append("\n")
        if tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self.parts.append("## ")
        elif tag == "li":
            self.parts.append("- ")
        elif tag == "blockquote":
            self.parts.append("> ")

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag in self.BLOCKS:
            self.parts.append("\n")
        elif tag in {"td", "th"}:
            self.parts.append("　")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(re.sub(r"\s+", " ", data))

    def text(self):
        return "\n\n".join(line.strip() for line in "".join(self.parts).splitlines()
                           if line.strip() not in {"", "##", "-", ">"})


def article_draft(news, settings):
    if not isinstance(news, dict) or news.get("is_deleted"):
        return None
    title, html = news.get("title"), news.get("content")
    url = news.get("article_url") or news.get("url")
    if not all(isinstance(item, str) and item.strip() for item in (title, html, url)):
        return None
    try:
        url_parts = urlsplit(url)
        if {"tempkey", "preview", "is_temp_url"} & parse_qs(url_parts.query, keep_blank_values=True).keys():
            return None
        parser = ArticleText()
        parser.feed(html)
        parser.close()
        body = parser.text()
        digest = news.get("digest")
        summary = digest.strip() if isinstance(digest, str) else ""
        timestamp = news.get("publish_time")
        published_on = (datetime.fromtimestamp(timestamp, timezone(timedelta(hours=8))).date()
                        if type(timestamp) is int and 0 < timestamp < 4_102_444_800 else None)
        return Article(categoryId=settings["categoryId"], visibility=settings["visibility"], kind="WECHAT",
                       title=title, summary=(summary or body.replace("\n", " "))[:500],
                       layers=[{"id": "ARTICLE", "text": body}],
                       externalSource={"account": settings["account"], "originalUrl": url,
                                       "publishedOn": published_on})
    except (ValidationError, ValueError):
        return None


SOURCE_FIELDS = ("title", "summary", "layers", "externalSource")


def source_digest(content):
    return sha256(json.dumps({key: content[key] for key in SOURCE_FIELDS}, sort_keys=True,
                             ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


class WechatSync:
    def __init__(self, repository, client, clock=lambda: datetime.now(UTC)):
        self.repository = repository
        self.client = client
        self.clock = clock

    async def status(self):
        return {**await self.repository.wechat_settings(), "credentialsConfigured": self.client is not None}

    async def save(self, value, actor):
        await self.repository.save_wechat_settings(value, actor)
        return await self.status()

    async def run(self, actor=None):
        if self.client is None:
            raise KnowledgeError("KNOWLEDGE_WECHAT_CREDENTIALS_REQUIRED", 409)
        async with self.repository.wechat_run() as connection:
            settings = await self.repository.wechat_settings()
            now = self.clock()
            if actor is None and (not settings["enabled"] or settings["lastAttemptAt"]
                                  and now - datetime.fromisoformat(settings["lastAttemptAt"]) < timedelta(days=1)):
                return None
            if not settings["categoryId"] or not settings["account"]:
                raise KnowledgeError("KNOWLEDGE_WECHAT_SETTINGS_REQUIRED", 409)
            await self.repository.record_wechat_run(connection, now, {"state": "RUNNING"})
            try:
                async with asyncio.timeout(90):
                    news = await self.client.articles()
                drafts = {}
                skipped = 0
                for item in news:
                    if draft := article_draft(item, settings):
                        content = draft.model_dump(mode="json", exclude={"coverImage"})
                        try:
                            key = wechat_identity(content["externalSource"])
                        except KnowledgeError:
                            skipped += 1
                            continue
                        drafts.setdefault(key, content)
                    else:
                        skipped += 1
                counts = await self.repository.apply_wechat_drafts(settings["revision"], drafts, actor or settings["actor"])
                result = {"state": "SUCCEEDED", **counts, "skipped": skipped}
            except TimeoutError:
                result = {"state": "FAILED", "error": "KNOWLEDGE_WECHAT_TIMEOUT"}
            except KnowledgeError as error:
                result = {"state": "FAILED", "error": error.code}
            await self.repository.record_wechat_run(connection, now, result)
            return result

    async def schedule(self):
        while True:
            try:
                await self.run()
            except KnowledgeError as error:
                if error.code not in {"KNOWLEDGE_WECHAT_BUSY", "KNOWLEDGE_WECHAT_SETTINGS_REQUIRED"}:
                    logging.getLogger(__name__).warning("WeChat sync check failed: %s", error.code)
            await asyncio.sleep(60)
