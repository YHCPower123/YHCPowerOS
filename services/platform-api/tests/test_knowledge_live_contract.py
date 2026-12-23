"""Synthetic regressions for the live R5 retrieval and answer-origin findings."""
import asyncio
import json

import pytest

import test_knowledge_ai_answers as qa
from test_platform_knowledge import published
from yhcpower_platform.knowledge.service import KnowledgeService


class RatioStore(qa.KnowledgeQaStore):
    async def publication(self):
        data = await super().publication()
        row = published("synthetic-ratios", desktop=True, ai=True)
        row.update(title="发电时序与消纳怎么看，自用率高就一定更好吗", aliases=[],
                   visibility="LOGIN", reader={"order": 12})
        row["excerpts"] = [
            {**row["excerpts"][0], "id": "irrelevant", "section": "发电时序", "text": "先看逐时发电。"},
            {**row["excerpts"][0], "id": "denominators", "section": "03 自用率与覆盖率，分母差在哪里",
             "text": "光伏自用率是现场使用的光伏电量÷光伏发电量；用电覆盖率是光伏供给负荷的电量÷总负荷。"},
            {**row["excerpts"][0], "id": "other", "section": "其他注意事项", "text": "还需核对余电上网边界。"},
        ]
        data["articles"].append(row)
        return data


def test_natural_coverage_question_finds_published_denominators_without_rewriting_source():
    question = "只按知识库回答：工厂用电100 MWh，光伏发电40 MWh，其中厂内用了30 MWh，消纳率和覆盖全厂用电的比例分别是多少？"
    rows = asyncio.run(KnowledgeService(RatioStore()).search(question))
    assert rows[0]["id"] == "synthetic-ratios"
    assert rows[0]["excerpts"][0]["id"] == "denominators"
    assert "÷总负荷" in rows[0]["excerpts"][0]["text"]


@pytest.mark.parametrize("question", [
    "光伏消纳率的公式是什么？",
    "光伏消纳率的公式是什么？另外，东莞市2027年1月10kV大工业两部制的尖峰电价是多少？",
])
def test_pv_consumption_question_retrieves_formula_even_with_an_unavailable_price(question):
    rows = asyncio.run(KnowledgeService(RatioStore()).search(question))
    assert rows[0]["id"] == "synthetic-ratios"
    assert rows[0]["excerpts"][0]["id"] == "denominators"
    assert "光伏自用率" in rows[0]["excerpts"][0]["text"]


def test_non_pv_consumption_does_not_borrow_the_pv_ratio_definition():
    rows = asyncio.run(KnowledgeService(RatioStore()).search("风电消纳率的公式是什么？"))
    assert not any(row["id"] == "synthetic-ratios" for row in rows)


def test_general_answer_is_labeled_without_a_decorative_source(tmp_path, monkeypatch):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(qa.ask(transport, {"message": "怎样把复杂问题分步说明？", "history": []}))
    assert answer["kind"] == "ANSWER" and answer["citations"] == []
    assert answer["text"].startswith("通用解答\n\n")
    assert len(qa.answered(calls)) == 1


def test_published_answer_uses_knowledge_materials_label(tmp_path, monkeypatch):
    transport = qa.make_app(tmp_path, monkeypatch, [])
    answer = asyncio.run(qa.ask(transport, {"message": "SOC是什么意思？", "history": []}))
    assert answer["kind"] == "KNOWLEDGE" and answer["citations"]
    assert answer["text"].startswith("知识库资料\n\n")
    assert "源和储资料" not in answer["text"]


def test_ordinary_insufficient_match_can_use_general_knowledge_without_old_project_data(tmp_path, monkeypatch):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    from yhcpower_platform import ai_models

    async def complete(url, key, payload):
        if "articles" in json.loads(payload["messages"][-1]["content"]):
            return '{"articles":[],"question":""}'
        calls.append(payload)
        if len(calls) == 1:
            return '{"kind":"INSUFFICIENT","text":"不相关","citations":[]}'
        return '{"kind":"ANSWER","text":"这里只解释一般原理。","citations":[]}'

    monkeypatch.setattr(ai_models, "complete", complete)
    answer = asyncio.run(qa.ask(transport, {"message": "SOC在这个场景下有什么局限？", "history": [
        {"question": "OTHER_PROJECT_PRIVATE 原项目的地址、账单和结果"}]}))
    assert answer["kind"] == "ANSWER" and answer["citations"] == []
    assert answer["text"] == "通用解答\n\n这里只解释一般原理。"
    assert len(calls) == 2
    assert json.loads(calls[1]["messages"][-1]["content"])["excerpts"] == []
    assert "OTHER_PROJECT_PRIVATE" not in json.dumps(calls, ensure_ascii=False)


@pytest.mark.parametrize("question", ["只按知识库回答：SOC是什么？", "请依据知识库说明SOC。"])
def test_restricted_source_request_never_falls_back_to_general(tmp_path, monkeypatch, question):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    from yhcpower_platform import ai_models

    async def complete(url, key, payload):
        calls.append(payload)
        return '{"kind":"INSUFFICIENT","text":"不够","citations":[]}'

    monkeypatch.setattr(ai_models, "complete", complete)
    answer = asyncio.run(qa.ask(transport, {"message": question, "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert len(qa.answered(calls)) == 1


def test_member_denial_is_not_a_general_knowledge_fallback(tmp_path, monkeypatch):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(qa.ask(transport, {"message": "会员专享合成技术是什么？", "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and answer["citations"] == []
    assert "权限" in answer["text"] and "SYNTHETIC_MEMBER_ONLY_TEXT" not in answer["text"]
    assert calls == []


def test_member_unique_typo_is_still_an_access_boundary(tmp_path, monkeypatch):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(qa.ask(transport, {"message": "会员专享合成技木", "history": []}))
    assert answer["kind"] == "INSUFFICIENT" and "权限" in answer["text"]
    assert calls == []


@pytest.mark.parametrize("question", ["怎样把复杂问题分步说明？", "怎样决定复杂问题的处理顺序？", "操作之前应该注意什么？"])
def test_no_match_general_answer_does_not_receive_unrelated_history_or_recent(tmp_path, monkeypatch, question):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    asyncio.run(qa.ask(transport, {"message": question, "history": [
        {"question": "OTHER_PROJECT_PRIVATE 地址和账单"}], "recent": [
        {"question": "OTHER_PROJECT_PRIVATE 参数", "answer": "OTHER_PROJECT_PRIVATE 结果"}]}))
    assert "OTHER_PROJECT_PRIVATE" not in json.dumps(calls, ensure_ascii=False)


@pytest.mark.parametrize("message", [
    "知识库没有的话，就按通用原理解释怎样把复杂问题分步说明。",
    "不用知识库，解释怎样把复杂问题分步说明。",
])
def test_mentioning_library_does_not_override_explicit_general_permission(tmp_path, monkeypatch, message):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    answer = asyncio.run(qa.ask(transport, {"message": message, "history": []}))
    assert answer["kind"] == "ANSWER" and answer["text"].startswith("通用解答")
    assert len(calls) == 1


def test_mixed_explanation_keeps_distinct_labels_and_source_identity(tmp_path, monkeypatch):
    calls = []
    transport = qa.make_app(tmp_path, monkeypatch, calls)
    from yhcpower_platform import ai_models

    async def complete(url, key, payload):
        calls.append(payload)
        return json.dumps({"kind": "KNOWLEDGE", "text": "知识库资料\n\nSOC描述剩余电量比例。\n\n通用解答\n\n实际项目需结合使用边界。", "citations": [1]})

    monkeypatch.setattr(ai_models, "complete", complete)
    answer = asyncio.run(qa.ask(transport, {"message": "SOC是什么意思？", "history": []}))
    assert answer["text"].count("知识库资料") == 1
    assert "通用解答" in answer["text"]
    assert answer["citations"][0]["articleId"] == "soc"
