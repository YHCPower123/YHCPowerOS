"""The archive-plan decision is not a generic answer or user/project data."""
import asyncio
import json

import httpx

from test_ai_models import ADMIN, ROOT, app_and_transport, configured
from yhcpower_platform import ai_models


def test_generic_answer_text_is_not_a_classifier_contract(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        async def complete(*_):
            return '{"kind":"ANSWER","text":"PRELIMINARY","citations":[]}'
        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            result = await client.post(ROOT + "/chat", json={"message": "合成分类探针", "history": []},
                                       headers={"x-test-role": "member"})
            assert result.status_code == 200
            assert result.json()["kind"] == "ANSWER"
            assert "通用解答" in result.json()["text"]
            assert result.json()["text"] != "PRELIMINARY"
            assert "archivePlanIntent" not in result.json()
    asyncio.run(run())


def test_archive_intent_uses_authorized_official_json_and_rejects_extra_context(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        objective = "做光储项目"
        body = {"task": "ARCHIVE_PLAN_INTENT", "message": objective}
        raw = '{"intent":"PRELIMINARY"}'
        calls = []

        async def complete(url, _key, payload):
            calls.append(payload)
            assert url == "https://api.deepseek.com/chat/completions"
            assert payload["response_format"] == {"type": "json_object"}
            assert len(payload["messages"]) == 2
            assert payload["messages"][0]["role"] == "system"
            assert payload["messages"][1] == {"role": "user", "content": objective}
            assert "tools" not in payload
            return raw

        monkeypatch.setattr(ai_models, "complete", complete)
        member = {"x-test-role": "member"}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/chat"
            settings = configured()
            settings["chatProvider"] = "qwen"
            assert (await client.put(ADMIN, json=settings, headers={"x-test-role": "admin"})).status_code == 200
            assert (await client.post(route, json=body)).status_code == 403
            for extra in ({"history": []}, {"recent": []}, {"relatedQuestion": "上一次消息"},
                          {"archive": "合成文本"}, {"message": "x" * 461}, {"message": "x\u0000z"}):
                assert (await client.post(route, json={**body, **extra}, headers=member)).status_code == 422
            assert calls == []
            for decision in ("PRELIMINARY", "MEASURED_ONLY", "READ_ONLY", "OUTSIDE_PILOT"):
                raw = json.dumps({"intent": decision})
                accepted = await client.post(route, json=body, headers=member)
                assert accepted.status_code == 200, accepted.json()
                assert accepted.json()["archivePlanIntent"] == decision
                assert accepted.json()["kind"] == "ANSWER"
                assert accepted.json()["citations"] == []
                assert accepted.json()["text"] != decision
            for invalid in ('"PRELIMINARY"', '{"intent":"PRELIMINARY","projectId":"wrong"}',
                            '{"intent":"PRELIMINARY。"}', '{"kind":"ANSWER","text":"PRELIMINARY"}', '{}', ''):
                raw = invalid
                rejected = await client.post(route, json=body, headers=member)
                assert rejected.status_code == 502
                assert rejected.json()["detail"] == "AI_PROVIDER_RESPONSE_INVALID"
            assert len(calls) == 10
    asyncio.run(run())
