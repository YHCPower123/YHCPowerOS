"""Knowledge QA uses the existing publication and authorization; all test data are synthetic."""
import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException

from test_platform_contact_settings import context
from test_platform_knowledge import published
from test_ai_models import ADMIN, ROOT, configured
from yhcpower_platform.knowledge.service import KnowledgeService
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


class KnowledgeQaStore:
    async def publication(self):
        rows = []
        for identifier, title, aliases, text in [
            ("power", "功率和电量的区别", ["功率", "kW"], "功率是能量转换速率，不能与累计电量混用。"),
            ("soc", "荷电状态与SOC", ["荷电状态", "SOC"], "SOC表示当前剩余容量相对额定容量的比例。"),
            ("inverter", "逆变器的作用", ["逆变器", "inverter"], "逆变器把直流电转换为交流电。"),
            ("pv", "光伏发电原理", ["光伏", "太阳能发电"], "光伏组件将太阳辐射转为直流电。"),
        ]:
            row = published(identifier, desktop=True, ai=True)
            row.update(title=title, aliases=aliases, reader={"order": len(rows) + 1})
            row["excerpts"][0]["text"] = text
            rows.append(row)
        private = published("member-secret", desktop=True, ai=True)
        private.update(title="会员专享合成技术", aliases=["会员专享合成技术"], visibility="MEMBER")
        private["excerpts"][0]["text"] = "SYNTHETIC_MEMBER_ONLY_TEXT"
        rows.append(private)
        return {"revision": 1, "categories": [], "articles": rows}


def test_published_synonyms_case_and_units_preserve_source_identity():
    async def run():
        service = KnowledgeService(KnowledgeQaStore())
        for question in ["荷电状态是什么意思？", "soc是什么？"]:
            rows, _ = await service.search_for_ai(question, {})
            assert rows[0]["id"] == "soc"
            assert rows[0]["excerpts"][0]["text"].startswith("SOC")
    asyncio.run(run())


def test_unique_minor_typo_matches_an_existing_published_term():
    async def run():
        rows, _ = await KnowledgeService(KnowledgeQaStore()).search_for_ai("逆变气有什么作用？", {})
        assert [row["id"] for row in rows] == ["inverter"]
    asyncio.run(run())


def test_ambiguous_typo_and_short_unknown_word_do_not_guess():
    class Ambiguous(KnowledgeQaStore):
        async def publication(self):
            value = await super().publication()
            row = published("cabinet", desktop=True, ai=True)
            row.update(title="逆变柜的区别", aliases=["逆变柜"])
            value["articles"].append(row)
            return value
    async def run():
        service = KnowledgeService(Ambiguous())
        assert await service.search("逆变气有什么作用？") == []
        assert await service.search("光优") == []
        rows, references = await service.search_for_ai("会员专享合成技木", {})
        assert rows == [] and "member-secret" not in references
    asyncio.run(run())


def make_app(tmp_path, monkeypatch, calls):
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))
    def provider(request):
        role = request.headers.get("x-test-role")
        return context(admin=role == "admin") if role else None
    app = create_app(settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
                     catalog_access_provider=provider, catalog_access_test_mode=True,
                     knowledge_repository=KnowledgeQaStore())
    from yhcpower_platform import ai_models
    async def complete(url, key, payload):
        calls.append(payload)
        content = json.loads(payload["messages"][-1]["content"])
        if "articles" in content:
            return '{"articles":[],"question":""}'
        if content["excerpts"]:
            return json.dumps({"kind": "KNOWLEDGE", "text": content["excerpts"][0]["text"], "citations": [1]})
        return '{"kind":"ANSWER","text":"这是没有知识来源的合成回答。","citations":[]}'
    monkeypatch.setattr(ai_models, "complete", complete)
    return httpx.ASGITransport(app=app)


def answered(calls):
    """The calls that wrote an answer, without the ones that only looked for an article."""
    return [call for call in calls if "articles" not in json.loads(call["messages"][-1]["content"])]


async def ask(transport, body, configuration=None):
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.put(ADMIN, json=configuration or configured(), headers={"x-test-role": "admin"})).status_code == 200
        response = await client.post(ROOT + "/chat", json=body, headers={"x-test-role": "member"})
        assert response.status_code == 200, response.text
        return response.json()


def test_grounded_knowledge_does_not_send_unrelated_project_history(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "功率是什么意思？", "history": [
        {"question": "SYNTHETIC_PROJECT_PRIVATE 我工厂的地址和账单", "answer": "SYNTHETIC_PROJECT_RESULT"}]}))
    assert answer["kind"] == "KNOWLEDGE"
    assert all("SYNTHETIC_PROJECT_" not in json.dumps(call, ensure_ascii=False) for call in calls)


def test_explicit_knowledge_question_without_evidence_has_no_invented_answer(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "请依据知识库回答：月球绝热蓄电的寿命是多少？", "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert not answered(calls)


def test_current_known_topic_does_not_retrieve_previous_topic(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "那光伏发电原理呢？", "relatedQuestion": "SOC是什么意思？", "history": []}))
    assert answer["kind"] == "KNOWLEDGE"
    assert {row["articleId"] for row in answer["citations"]} == {"pv"}
    assert all("SOC" not in json.dumps(call, ensure_ascii=False) for call in calls)


def test_explicit_knowledge_request_is_not_sent_to_general_model_when_knowledge_is_disabled(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "请依据知识库解释功率。", "history": []}, {**configured(), "knowledgeEnabled": False}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert calls == []


def test_short_follow_up_keeps_only_its_knowledge_topic(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "那它表示什么？", "relatedQuestion": "SOC是什么意思？", "history": [
        {"question": "SYNTHETIC_PROJECT_PRIVATE 这是无关项目资料"}]}))
    assert answer["kind"] == "KNOWLEDGE"
    assert {row["articleId"] for row in answer["citations"]} == {"soc"}
    assert all("SYNTHETIC_PROJECT_" not in json.dumps(call, ensure_ascii=False) for call in calls)


def test_knowledge_follow_up_never_transmits_the_previous_raw_question(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(ask(transport, {"message": "那它表示什么？", "relatedQuestion": "SYNTHETIC_CUSTOMER_PRIVATE 厂在某地，SOC是什么意思？", "history": []}))
    assert answer["kind"] == "KNOWLEDGE"
    assert all("SYNTHETIC_CUSTOMER_PRIVATE" not in json.dumps(call, ensure_ascii=False) for call in calls)


@pytest.mark.parametrize("response", [
    '{"kind":"ANSWER","text":"合成无引用回答","citations":[]}',
    '{"kind":"KNOWLEDGE","text":"合成错误引用","citations":[{"number":1}]}',
    '{"kind":"INSUFFICIENT","text":"合成缺依据","citations":[]}',
])
def test_explicit_knowledge_never_retries_as_an_uncited_general_answer(tmp_path, monkeypatch, response):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    from yhcpower_platform import ai_models
    async def incomplete(url, key, payload):
        calls.append(payload)
        return response if len(answered(calls)) == 1 else '{"kind":"ANSWER","text":"合成通用补答","citations":[]}'
    monkeypatch.setattr(ai_models, "complete", incomplete)
    answer = asyncio.run(ask(transport, {"message": "只按知识库回答：SOC是什么意思？", "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert len(answered(calls)) == 1


def test_same_spelling_alias_on_two_articles_does_not_silently_choose():
    class Duplicate(KnowledgeQaStore):
        async def publication(self):
            value = await super().publication()
            row = published("other-inverter", desktop=True, ai=True)
            row.update(title="另一种逆变器的限制", aliases=["逆变器"])
            value["articles"].append(row)
            return value
    assert asyncio.run(KnowledgeService(Duplicate()).search("逆变气有什么作用？")) == []


def test_short_ascii_abbreviation_is_not_spell_corrected():
    assert asyncio.run(KnowledgeService(KnowledgeQaStore()).search("SOD是什么意思？")) == []


@pytest.mark.parametrize("kind", ["CREATE_PROJECT", "CLARIFY"])
def test_explicit_knowledge_request_never_returns_a_project_action(tmp_path, monkeypatch, kind):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    from yhcpower_platform import ai_models
    async def wrong_intent(url, key, payload):
        calls.append(payload)
        return json.dumps({"kind": kind, "text": "合成错误动作", "citations": []})
    monkeypatch.setattr(ai_models, "complete", wrong_intent)
    answer = asyncio.run(ask(transport, {"message": "只按知识库回答：SOC是什么？", "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert len(answered(calls)) == 1


def choosing(monkeypatch, calls, choice):
    from yhcpower_platform import ai_models
    async def complete(url, key, payload):
        calls.append(payload)
        content = json.loads(payload["messages"][-1]["content"])
        if "articles" in content:
            if isinstance(choice, Exception):
                raise choice
            return choice(content["articles"]) if callable(choice) else choice
        if content["excerpts"]:
            return json.dumps({"kind": "KNOWLEDGE", "text": content["excerpts"][0]["text"], "citations": [1]})
        return '{"kind":"ANSWER","text":"合成的一般回答。","citations":[]}'
    monkeypatch.setattr(ai_models, "complete", complete)


def pick(title):
    return lambda articles: json.dumps({"articles": [next(int(row.split(" ")[0]) for row in articles if title in row)],
                                        "question": "逆变器的作用"}, ensure_ascii=False)


def test_everyday_question_reaches_the_article_the_ai_picked(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    choosing(monkeypatch, calls, pick("逆变器的作用"))
    answer = asyncio.run(ask(transport, {"message": "屋顶下来那个白盒子是干嘛的？", "history": []}))
    assert answer["kind"] == "KNOWLEDGE" and [row["articleId"] for row in answer["citations"]] == ["inverter"]
    assert len(calls) == 2 and "SYNTHETIC_MEMBER_ONLY" not in json.dumps(calls)
    assert "会员专享" not in calls[0]["messages"][-1]["content"]


def test_a_question_that_names_an_article_is_not_looked_up_twice(tmp_path, monkeypatch):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    choosing(monkeypatch, calls, pick("逆变器的作用"))
    answer = asyncio.run(ask(transport, {"message": "光伏发电原理", "history": []}))
    assert [row["articleId"] for row in answer["citations"]] == ["pv"] and len(calls) == 1


@pytest.mark.parametrize("choice", ["not json", '{"articles":[99],"question":""}', '{"articles":[],"question":""}',
                                    HTTPException(504, "AI_PROVIDER_UNAVAILABLE")])
def test_a_failed_lookup_keeps_the_ordinary_search(tmp_path, monkeypatch, choice):
    calls = []
    transport = make_app(tmp_path, monkeypatch, calls)
    choosing(monkeypatch, calls, choice)
    answer = asyncio.run(ask(transport, {"message": "功率是什么意思？", "history": []}))
    assert answer["kind"] == "KNOWLEDGE" and [row["articleId"] for row in answer["citations"]] == ["power"]


def test_an_order_or_a_request_without_the_library_is_not_looked_up():
    from yhcpower_platform.ai_models import asks_for_information
    assert not asks_for_information("帮我新建项目", None)
    assert not asks_for_information("不用知识库，解释怎样分步说明。", None)
    assert asks_for_information("请问光伏板怕热吗", None)


def test_marks_in_the_text_stand_in_for_a_missing_list_and_follow_the_articles():
    from yhcpower_platform.ai_models import Answer, mark_articles, validated
    answer = validated(json.dumps({"kind": "KNOWLEDGE", "text": "要先复核。[4] 每个项目 12 张。[2,4]"}), Answer)
    assert answer.citations == [4, 2]
    assert validated('{"kind":"ANSWER","text":"没有资料。"}', Answer).citations == []
    assert validated('{"kind":"KNOWLEDGE","text":"按资料。[3]","citations":[1]}', Answer).citations == [1]
    sources = [{"articleId": name} for name in ("甲", "甲", "乙", "丙")]
    cited = [sources[3], sources[1]]
    assert mark_articles("要先复核。[4] 每个项目 12 张。 [2][4]，别的[3]，第 [9] 条", sources, cited) == "要先复核。[1] 每个项目 12 张。[1][2]，别的，第 条"
    assert mark_articles("容量 [2026] 年", sources, cited) == "容量 [2026] 年"


def test_the_company_s_own_articles_stand_first_only_when_it_is_about_the_company():
    class Library(KnowledgeQaStore):
        async def team_articles(self, team):
            row = published("TEAM-1", desktop=True, ai=True)
            return [{**row, "title": "储能项目内部评审规定", "aliases": [], "visibility": "TEAM", "reader": None}]
    service = KnowledgeService(Library())
    own = asyncio.run(service.titles_to_choose_from("光伏发电原理，我们公司要怎么评审？", {}, member=True, team="t"))
    assert own[0] == {"id": "TEAM-1", "title": "团队自己的：储能项目内部评审规定"} and [row["id"] for row in own].count("TEAM-1") == 1
    assert asyncio.run(service.titles_to_choose_from("光伏发电原理", {}, member=True, team="t")) == []
    assert all("团队自己的" not in row["title"] for row in asyncio.run(service.titles_to_choose_from("储能要注意什么", {}, member=True, team="t")))
