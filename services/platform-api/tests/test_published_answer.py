"""Large published answers are prepared once, and knowledge is read as a list first and one article at a time."""
import asyncio
import json
from types import SimpleNamespace

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.product_web_login import WebLogin
from yhcpower_platform.knowledge.routes import create_knowledge_router
from yhcpower_platform.knowledge.service import KnowledgeService
from yhcpower_platform.published_answer import PublishedAnswers


def test_an_answer_is_prepared_once_per_publication_and_not_sent_twice():
    state = {"revision": 1, "prepared": 0}

    async def mark():
        return state["revision"]
    service = SimpleNamespace(keeps_published_reads=lambda: True, mark=mark)
    answers = PublishedAnswers(service, "mark", size=2)
    app = FastAPI()

    @app.get("/{place}")
    async def read(place: str, request: Request):
        async def compute():
            state["prepared"] += 1
            return {"place": place, "revision": state["revision"], "rows": ["北京"] * 500}
        return await answers.respond(request, place, compute)

    client = TestClient(app)
    first = client.get("/a")
    assert first.headers["content-encoding"] == "gzip" and first.json()["rows"][0] == "北京"
    tag = first.headers["etag"]
    unchanged = client.get("/a", headers={"if-none-match": tag})
    assert unchanged.status_code == 304 and unchanged.content == b"" and state["prepared"] == 1
    plain = client.get("/a", headers={"accept-encoding": "identity"})
    assert "content-encoding" not in plain.headers and plain.json() == first.json()
    assert client.get("/b").json()["place"] == "b" and state["prepared"] == 2
    state["revision"] = 2
    changed = client.get("/a", headers={"if-none-match": tag})
    assert changed.status_code == 200 and changed.json()["revision"] == 2


def article(identifier, visibility, text):
    return {"id": identifier, "version": 3, "title": identifier, "summary": "摘要", "categoryId": "PV", "sourceVersion": None, "kind": "KNOWLEDGE",
            "layers": [{"id": "A", "text": text}], "publishedAt": "2026-12-01", "externalSource": None, "sources": [{"id": "S1"}],
            "visibility": visibility, "desktop": True, "ai": True, "aliases": ["别名"], "excerpts": [{"id": "C1", "text": text}],
            "reader": {"order": 1, "image": "/knowledge-v2/assets/covers/a-landscape.jpg", "figure": {"title": "图"}}}


def test_the_list_has_no_text_and_an_article_follows_the_same_reading_rights():
    publication = {"revision": 7, "featured": [], "categories": [{"id": "PV", "label": "光伏", "position": 1}],
                   "articles": [article("LOGIN-1", "LOGIN", "逆变器 MPPT 怎么工作"), article("MEMBER-1", "MEMBER", "会员 逆变器 正文")]}

    async def read():
        return publication

    async def head():
        return publication["revision"]
    service = KnowledgeService(SimpleNamespace(publication=read, head_revision=head))
    subject = {"value": {"provenanceRef": "desktop"}}

    async def signed_in(_request):
        return subject["value"]
    app = FastAPI()
    app.include_router(create_knowledge_router(service, SimpleNamespace(require_platform_subject=signed_in), None))
    client = TestClient(app)

    outline = client.get("/api/v2/knowledge/outline")
    assert "正文" not in outline.text and "怎么工作" not in outline.text and outline.headers["cache-control"] == "no-store"
    cards = {card["id"]: card for card in outline.json()["cards"]}
    assert cards["LOGIN-1"]["contents"] == "OUTLINE" and cards["LOGIN-1"]["reader"]["order"] == 1 and "figure" not in cards["LOGIN-1"]["reader"]
    assert cards["MEMBER-1"]["canRead"] is False and "contents" not in cards["MEMBER-1"]
    assert outline.json()["retrieval"] == [{"id": "LOGIN-1", "aliases": ["别名"]}]

    whole = {card["id"]: card for card in client.get("/api/v2/knowledge/snapshot").json()["cards"]}
    assert client.get("/api/v2/knowledge/articles/LOGIN-1").json() == {"schemaVersion": 1, "revision": 7, "card": whole["LOGIN-1"]}
    assert client.get("/api/v2/knowledge/articles/MEMBER-1").status_code == 404
    assert client.get("/api/v2/knowledge/matches", params={"q": " mppt "}).json()["articles"] == ["LOGIN-1"]
    assert client.get("/api/v2/knowledge/matches", params={"q": "逆变器"}).json()["articles"] == ["LOGIN-1"]

    publication["revision"] = 8
    publication["articles"][0]["layers"][0]["text"] = "新的正文"
    assert client.get("/api/v2/knowledge/articles/LOGIN-1").json()["card"]["layers"][0]["text"] == "新的正文"
    assert asyncio.run(service.reading(member=True))["articles"].keys() == {"LOGIN-1", "MEMBER-1"}
    json.dumps(asyncio.run(service.reading())["outline"])


def test_the_web_gate_lets_these_reads_through():
    def allowed(path, method="GET"):
        return bool(WebLogin.consumer_route(SimpleNamespace(method=method, url=SimpleNamespace(path=path))))
    assert allowed("/api/v2/knowledge/outline") and allowed("/api/v2/knowledge/matches") and allowed("/api/v2/knowledge/articles/ES-04")
    assert not allowed("/api/v2/knowledge/articles/ES-04/x") and not allowed("/api/v2/knowledge/articles/ES-04", "POST")
