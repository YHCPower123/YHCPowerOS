import asyncio
from pathlib import Path

import httpx

from test_platform_contact_settings import JPEG, PNG, context
from yhcpower_platform.knowledge.service import KnowledgeService, chapter_excerpts, select_answer_media
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

COVER = PNG


def test_answer_media_ranks_the_specific_matching_scene_and_omits_unavailable_media():
    citations = [{"articleId": "PV-ARTICLE-20", "version": 1, "excerptId": "overview",
                  "title": "光伏系统由什么组成", "section": "设备与场景"}]
    image = {"articleId": "PV-ARTICLE-20", "version": 1, "excerptId": "overview"}
    commercial = {"label": "工商业光伏并网"}
    asset_guide = {"label": "光伏资产导览"}
    assert select_answer_media("光伏系统", citations, [image], [commercial, asset_guide]) == {"knowledgeMedia": [image]}
    assert select_answer_media("怎么看光伏资产导览", citations, [image], [commercial, asset_guide]) == {
        "visualReferences": [asset_guide],
    }
    assert select_answer_media("光伏系统", citations, [], []) == {}


def published(identifier, *, desktop, ai):
    return {
        "id": identifier, "version": 2, "publishedAt": "2026-11-09T00:00:00+00:00",
        "categoryId": "CH-01", "title": "功率是什么", "summary": "基础概念",
        "aliases": ["功率", "kW"], "kind": "KNOWLEDGE", "sourceVersion": "1.0.1",
        "layers": [{"id": "A", "text": "完整正文"}], "externalSource": None, "sources": [],
        "desktop": desktop, "ai": ai,
        "excerpts": [{"id": "KN-01-0001-C01", "section": "A层｜先看懂", "text": "功率是能量转换速率。",
                      "sources": [{"id": "SRC-0001", "title": "国际单位制手册", "locator": "表 4", "url": None}]}],
    }


class PublishedStore:
    async def publication(self):
        return {
            "revision": 4,
            "categories": [{"id": "CH-01", "label": "基础知识", "position": 1}],
            "articles": [
                published("display", desktop=True, ai=False),
                published("retrieval", desktop=False, ai=True),
                published("both", desktop=True, ai=True),
            ],
        }


def test_curated_articles_inherit_legacy_topics_without_duplicating_search_results():
    class EditorialStore(PublishedStore):
        async def publication(self):
            current = await super().publication()
            old = published("KN-01-0003", desktop=True, ai=True)
            old.update(title="MW和MWh有什么区别", aliases=[])
            retained = published("KB-BASIC-TARIFF", desktop=True, ai=True)
            retained.update(title="分时电价和峰谷价差", aliases=[])
            guide = published("BF-ARTICLE-01", desktop=True, ai=True)
            guide.update(title="必须记住的单位和名词", aliases=[], reader={"order": 1})
            current["articles"] = [old, retained, guide]
            return current

    async def run():
        service = KnowledgeService(EditorialStore())
        assert [row["id"] for row in await service.search("MW和MWh有什么区别")] == ["BF-ARTICLE-01"]
        assert [row["id"] for row in await service.search("分时电价和峰谷价差")] == ["KB-BASIC-TARIFF"]
        assert {row["id"] for row in (await service.snapshot())["cards"]} == {
            "BF-ARTICLE-01", "KN-01-0003", "KB-BASIC-TARIFF",
        }

    asyncio.run(run())


def test_ai_picks_table_and_later_chapter_steps_instead_of_always_using_the_first_two_excerpts():
    class ChapterStore:
        async def publication(self):
            row = published("tutorial", desktop=True, ai=True)
            row["title"] = "源和储使用教程"
            source = row["excerpts"][0]["sources"]
            row["excerpts"] = [
                {"id": key, "section": heading, "text": text, "sources": source}
                for key, heading, text in [
                    ("intro", "项目介绍", "从工作台建项。"),
                    ("bill", "电费单", "先核对账单月份。"),
                    ("table", "仿真和财务 · 对照表", "财务分析：总投资和回收期。"),
                    ("steps", "交付前复核 · 步骤", "核对项目地区、资料来源和方案版本。"),
                ]
            ]
            return {"revision": 1, "categories": [], "articles": [row]}

    async def run():
        service = KnowledgeService(ChapterStore())
        for question, expected in [("源和储使用教程里的财务对照表", "table"),
                                   ("源和储使用教程中交付前复核步骤是什么？", "steps")]:
            rows, _ = await service.search_for_ai(question, {})
            assert rows[0]["excerpts"][0]["id"] == expected
            assert rows[0]["excerpts"][0]["sources"][0]["id"] == "SRC-0001"

    asyncio.run(run())


def test_chapter_excerpts_share_reader_text_and_update_when_a_table_is_edited():
    content = {"kind": "KNOWLEDGE", "title": "测试教程", "layers": [{"text":
        "## 建项\n\n1. 选择地区。\n2. 核对资料。\n\n- [延伸阅读](knowledge:related)\n\n"
        "## 财务\n\n| 指标 | 数值 |\n| --- | --- |\n| 回收期 | 5 年 |\n\n> 同一口径才可对比。"}]}
    parts = chapter_excerpts("tutorial", content)
    assert [row["section"] for row in parts] == ["建项 · 步骤", "财务 · 对照表", "财务 · 提示"]
    assert parts[0]["text"] == "1. 选择地区。\n2. 核对资料。"
    assert parts[1]["sources"][0]["locator"] == "第 2 节 · 财务 · 对照表"
    content["layers"][0]["text"] = content["layers"][0]["text"].replace("5 年", "6 年")
    assert "6 年" in chapter_excerpts("tutorial", content)[1]["text"]


def test_projection_keeps_display_and_retrieval_permissions_separate():
    async def run():
        service = KnowledgeService(PublishedStore())
        snapshot = await service.snapshot()
        assert [item["id"] for item in snapshot["cards"]] == ["display", "both"]
        assert [item["id"] for item in snapshot["retrieval"]] == ["retrieval", "both"]
        assert all("excerpts" not in item for item in snapshot["cards"])
        assert all("layers" not in item for item in snapshot["retrieval"])
        assert [item["id"] for item in await service.search("功率是什么")] == ["both", "retrieval"]
        assert await service.search("当地现行电价是多少") == []
    asyncio.run(run())


def test_release_media_projects_a_small_public_cover_without_exposing_restricted_reader():
    class ReleaseStore(PublishedStore):
        async def publication(self):
            data = await super().publication()
            row = data["articles"][0]
            row.update(visibility="LOGIN", coverImage=COVER, reader={
                "order": 1,
                "thumbnail": "/knowledge-v2/assets/thumbs/system-sg-finance-landscape.jpg",
                "image": "/knowledge-v2/assets/covers/system-sg-finance-landscape.jpg",
                "demo": {"path": "/knowledge-v2/demos/11-financial-analysis.html", "inline": []},
            })
            return data

    async def run():
        service = KnowledgeService(ReleaseStore())
        guest = (await service.snapshot(False))["cards"][0]
        assert guest["reader"] == {"order": 1, "thumbnail": "/knowledge-v2/assets/thumbs/system-sg-finance-landscape.jpg"}
        assert guest["layers"] == [] and "coverImage" not in guest
        member = (await service.snapshot())["cards"][0]
        assert member["reader"]["demo"]["path"].endswith("11-financial-analysis.html")
        assert member["reader"]["image"].endswith("system-sg-finance-landscape.jpg")
        assert "coverImage" not in member

    asyncio.run(run())


def test_answer_media_requires_a_current_readable_excerpt_and_returns_its_exact_identity():
    class MediaStore:
        async def publication(self):
            active = published("storage", desktop=True, ai=True)
            active["reader"] = {
                "thumbnail": "/knowledge-v2/assets/thumbs/es-04-landscape.jpg",
                "image": "/knowledge-v2/assets/covers/es-04-landscape.jpg",
            }
            locked = {**active, "id": "locked", "visibility": "OEM"}
            return {"revision": 1, "articles": [active, locked], "categories": []}

    async def run():
        service = KnowledgeService(MediaStore())
        citation = {"articleId": "storage", "version": 2, "excerptId": "KN-01-0001-C01"}
        cards = await service.answer_media([citation, {**citation, "version": 1},
                                            {**citation, "articleId": "locked"}, {**citation, "excerptId": "unknown"}])
        assert cards == [{**citation, "thumbnail": "/knowledge-v2/assets/thumbs/es-04-landscape.jpg",
                          "image": "/knowledge-v2/assets/covers/es-04-landscape.jpg"}]

    asyncio.run(run())


def test_authenticated_reader_and_administrator_are_distinct():
    async def run():
        def provider(request):
            role = request.headers.get("x-test-role")
            return context(admin=role == "admin") if role else None

        app = create_app(settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
                         catalog_access_provider=provider, catalog_access_test_mode=True,
                         knowledge_repository=PublishedStore())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            route = "/api/v2/knowledge/snapshot"
            assert (await client.get(route)).status_code == 403
            result = await client.get(route, headers={"x-test-role": "member"})
            assert result.status_code == 200
            assert result.headers["cache-control"] == "no-store"
            assert result.json()["revision"] == 4
            assert (await client.get("/api/v2/admin/knowledge", headers={"x-test-role": "member"})).status_code == 403
    asyncio.run(run())


def test_guest_sees_all_cards_but_only_public_details_and_members_never_receive_oem_content():
    class AudienceStore(PublishedStore):
        async def publication(self):
            snapshot = await super().publication()
            snapshot["articles"] = [
                {**published("guest", desktop=True, ai=True), "visibility": "GUEST"},
                published("legacy-login", desktop=True, ai=True),
                {**published("oem", desktop=True, ai=True), "visibility": "OEM", "coverImage": COVER},
            ]
            return snapshot

    async def run():
        def provider(request):
            return context() if request.headers.get("x-test-role") == "member" else None

        app = create_app(settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
                         catalog_access_provider=provider, catalog_access_test_mode=True,
                         knowledge_repository=AudienceStore())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v2/knowledge/public-snapshot")
            assert response.status_code == 200
            guest = response.json()
            assert guest["audience"] == "GUEST"
            assert [card["id"] for card in guest["cards"]] == ["guest", "legacy-login", "oem"]
            assert [item["id"] for item in guest["retrieval"]] == ["guest"]
            assert guest["cards"][0]["canRead"] and guest["cards"][0]["layers"]
            for card in guest["cards"][1:]:
                assert not card["canRead"] and not card["layers"] and not card["sources"]
                assert card["externalSource"] is None and card["sourceVersion"] is None
            assert guest["cards"][2]["coverImage"] == COVER
            assert "coverImage" not in guest["cards"][1]

            headers = {"x-test-role": "member"}
            member = (await client.get("/api/v2/knowledge/snapshot", headers=headers)).json()
            assert member["cards"][1]["layers"]
            assert member["cards"][2]["canRead"] is False and member["cards"][2]["layers"] == []
            assert member["cards"][2]["coverImage"] == COVER
            assert all("coverImage" not in item for item in member["retrieval"])
            result = await client.get("/api/v2/knowledge/search", params={"q": "功率"}, headers=headers)
            assert {item["id"] for item in result.json()} == {"guest", "legacy-login"}
    asyncio.run(run())


def test_admin_draft_can_store_each_visibility_without_changing_reader_auth():
    class DraftStore:
        async def save_article(self, identifier, content, expected, external_key, actor):
            self.saved = (identifier, content["visibility"], expected, external_key)
            self.content = content

    async def run():
        def provider(request):
            return context(admin=request.headers.get("x-test-role") == "admin")

        store = DraftStore()
        app = create_app(settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
                         catalog_access_provider=provider, catalog_access_test_mode=True,
                         knowledge_repository=store)
        body = {
            "expectedRevision": 0, "categoryId": "CH-01", "title": "测试知识", "summary": "公开摘要",
            "kind": "KNOWLEDGE", "layers": [{"id": name, "text": "测试正文"} for name in ("A", "B", "C")],
        }
        route = "/api/v2/admin/knowledge/articles/visibility-test"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.put(route, json=body)).status_code == 403
            headers = {"x-test-role": "admin"}
            for visibility in ("GUEST", "LOGIN", "OEM"):
                assert (await client.put(route, json={**body, "visibility": visibility}, headers=headers)).status_code == 200
                assert store.saved == ("visibility-test", visibility, 0, None)
            assert (await client.put(route, json={**body, "visibility": "PUBLIC_ALL"}, headers=headers)).status_code == 422
            for image in (COVER, JPEG):
                assert (await client.put(route, json={**body, "coverImage": image}, headers=headers)).status_code == 200
                assert store.content["coverImage"] == image
            for invalid in ("https://example.test/cover.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpeg;base64,YWJj"):
                assert (await client.put(route, json={**body, "coverImage": invalid}, headers=headers)).status_code == 422
            assert (await client.put(route, json={**body, "coverImage": None}, headers=headers)).status_code == 200
            assert "coverImage" not in store.content
    asyncio.run(run())


def test_v62_visual_links_follow_the_readable_article_and_exact_published_version():
    class VisualStore(PublishedStore):
        async def publication(self):
            snapshot = await super().publication()
            snapshot["articles"] = [
                {**published("SG-SERIES-PV", desktop=True, ai=True), "visibility": "GUEST"},
                {**published("SG-SERIES-STORAGE", desktop=True, ai=True), "visibility": "LOGIN"},
                {**published("SG-SERIES-CHARGE", desktop=True, ai=True), "visibility": "OEM"},
                {**published("SG-SERIES-WIND", desktop=True, ai=True), "version": 3, "visibility": "GUEST"},
                published("unmapped", desktop=True, ai=True),
            ]
            return snapshot

    async def run():
        def provider(request):
            return context() if request.headers.get("x-test-role") == "member" else None

        app = create_app(settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
                         catalog_access_provider=provider, catalog_access_test_mode=True,
                         knowledge_repository=VisualStore())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            guest = (await client.get("/api/v2/knowledge/public-snapshot")).json()
            assert [card["id"] for card in guest["cards"] if "visualReferences" in card] == ["SG-SERIES-PV"]
            visual = guest["cards"][0]["visualReferences"][0]
            assert visual == {
                "articleId": "SG-SERIES-PV", "articleVersion": 2, "assetId": "commercial-lv", "assetVersion": "V62",
                "label": "工商业屋顶光伏", "path": "/visual-v62/typical-scenes.html?scene=roof",
            }
            assert guest["cards"][0]["layers"] == [{"id": "A", "text": "完整正文"}]
            member = (await client.get("/api/v2/knowledge/snapshot", headers={"x-test-role": "member"})).json()
            assert [card["id"] for card in member["cards"] if "visualReferences" in card] == [
                "SG-SERIES-PV", "SG-SERIES-STORAGE",
            ]
            assert all("visualReferences" not in item for item in member["retrieval"])

    asyncio.run(run())


def test_v62_visual_references_recheck_ai_channel_excerpt_and_publication():
    class VisualStore:
        def __init__(self):
            self.pv = published("SG-SERIES-PV", desktop=True, ai=True)

        async def publication(self):
            return {"articles": [
                self.pv,
                published("SG-SERIES-STORAGE", desktop=True, ai=False),
                {**published("SG-SERIES-WIND", desktop=True, ai=True), "visibility": "OEM"},
            ] if self.pv is not None else []}

    async def run():
        store = VisualStore()
        service = KnowledgeService(store)
        valid = {"articleId": "SG-SERIES-PV", "version": 2, "excerptId": "KN-01-0001-C01",
                 "path": "https://example.com/extra"}
        invalid = [
            {**valid, "version": 1},
            {**valid, "excerptId": "invented"},
            {**valid, "articleId": "SG-SERIES-STORAGE"},
            {**valid, "articleId": "SG-SERIES-WIND"},
            {**valid, "articleId": "unpublished"},
        ]
        assert await service.visual_references_for_citations(invalid) == []
        references = await service.visual_references_for_citations([*invalid, valid, valid])
        assert [row["path"] for row in references] == [
            "/visual-v62/typical-scenes.html?scene=roof", "/visual-v62/typical-scenes.html?scene=field",
        ]
        store.pv["version"] = 3
        assert await service.visual_references_for_citations([valid, {**valid, "version": 3}]) == []
        store.pv = None
        assert await service.visual_references_for_citations([valid]) == []

    asyncio.run(run())
