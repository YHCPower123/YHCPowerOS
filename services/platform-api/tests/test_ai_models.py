import asyncio
import json
from pathlib import Path

import httpx

from test_platform_contact_settings import context
from test_platform_knowledge import PublishedStore, published
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


ADMIN = "/api/v2/admin/system/ai-models"
ROOT = "/api/v2/ai"


def app_and_transport(tmp_path, monkeypatch, calls, article_state=None):
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))

    def provider(request):
        role = request.headers.get("x-test-role")
        return context(admin=role == "admin") if role else None

    class Store(PublishedStore):
        async def publication(self):
            result = await super().publication()
            if article_state is not None and article_state.get("withdrawn"):
                result["articles"] = [row for row in result["articles"] if row["id"] != "both"]
            if article_state is not None and article_state.get("withdrawn_related"):
                result["articles"] = [row for row in result["articles"] if row["id"] != "retrieval"]
            if article_state is not None and article_state.get("visual"):
                visual = published("SG-SERIES-PV", desktop=True, ai=True)
                visual.update(title="光伏系统：从入门到精通", aliases=["光伏入门"])
                result["articles"].append(visual)
            if article_state is not None and article_state.get("overview"):
                guide = published("PV-ARTICLE-20", desktop=True, ai=True)
                guide.update(title="光伏系统由什么组成，户用、工商业和集中式有什么不同", version=1, reader={
                    "order": 21,
                    "thumbnail": "/knowledge-v2/assets/thumbs/pv-20-landscape.jpg",
                    "image": "/knowledge-v2/assets/covers/pv-20-landscape.jpg",
                })
                result["articles"].append(guide)
            if article_state is not None and article_state.get("image_only"):
                finance = published("SG-FINANCE", desktop=True, ai=True)
                finance.update(title="财务分析说明", reader={
                    "order": 20,
                    "thumbnail": "/knowledge-v2/assets/thumbs/system-sg-finance-landscape.jpg",
                    "image": "/knowledge-v2/assets/covers/system-sg-finance-landscape.jpg",
                })
                result["articles"].append(finance)
            restricted = published("oem", desktop=True, ai=True)
            restricted.update(visibility="OEM", excerpts=[{
                "id": "private", "section": "PRIVATE", "text": "OEM SECRET MARKER", "sources": [],
            }])
            result["articles"].append(restricted)
            return result

    app = create_app(
        settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
        catalog_access_provider=provider, catalog_access_test_mode=True,
        knowledge_repository=Store(),
    )

    async def complete(url, key, payload):
        calls.append((url, key, payload))
        if isinstance(payload["messages"][-1]["content"], list):
            return '{"month":"2026-03","totalKwh":"1200","bandKwh":["12",null,null,null,null],"bandPrices":[null,null,null,null,null]}'
        return '{"kind":"KNOWLEDGE","text":"功率表示能量转换的速率。","citations":[1,999]}'

    return httpx.ASGITransport(app=app), complete


def configured():
    return {
        "expectedRevision": 0, "chatEnabled": True, "knowledgeEnabled": True,
        "billEnabled": True, "chatProvider": "deepseek",
        "deepseek": {"model": "deepseek-flash", "apiKey": "synthetic-deepseek-key"},
        "qwen": {"model": "qwen3.8-flash", "apiKey": "synthetic-qwen-key", "workspace": ""},
    }


def test_archive_review_preserves_provider_usage_and_detects_disagreement(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        async def complete(url, key, payload):
            assert json.loads(payload["messages"][-1]["content"]) == [{
                "month": "2025-03", "bandKwh": ["0", "10", "20", "40", "0"], "maxDemandKw": "80",
            }]
            ai_models.observe_provider_usage({"id": "provider-123", "model": "deepseek-flash", "usage": {
                "prompt_tokens": 29, "completion_tokens": 11, "total_tokens": 40,
                "prompt_cache_hit_tokens": 12, "prompt_cache_miss_tokens": 17,
                "arbitraryField": "do not persist",
            }})
            return '{"totals":[{"month":"2025-03","totalKwh":"70.00"}],"maxDemandKw":"80"}'

        monkeypatch.setattr(ai_models, "complete", complete)
        body = {"runId": "test-run", "months": [{"month": "2025-03", "totalKwh": "70", "maxDemandKw": "80",
                                                "bandKwh": ["0", "10", "20", "40", "0"]}]}
        member = {"x-test-role": "member"}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/bill-archive-review"
            assert (await client.post(route, json=body)).status_code == 403
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            invalid = {"runId": "test-run", "months": [{**body["months"][0], "meterNumber": "sensitive"}]}
            assert (await client.post(route, json=invalid, headers=member)).status_code == 422
            success = await client.post(route, json=body, headers=member)
            assert success.status_code == 200
            assert success.json()["outcome"] == "MATCHED"
            body["months"][0]["totalKwh"] = "71"
            mismatch = await client.post(route, json=body, headers=member)
            assert mismatch.json()["outcome"] == "MISMATCH"
        receipts = [json.loads(line) for line in (tmp_path / "ai.bill-usage.jsonl").read_text().splitlines()]
        assert [receipt["outcome"] for receipt in receipts] == ["MATCHED", "MISMATCH"]
        assert receipts[0]["providerRequestId"] == "provider-123"
        assert receipts[0]["usage"] == {"prompt_tokens": 29, "completion_tokens": 11, "total_tokens": 40,
                                        "prompt_cache_hit_tokens": 12, "prompt_cache_miss_tokens": 17}
        assert "months" not in receipts[0]

    asyncio.run(run())


def test_load_ai_recognizes_column_roles_without_receiving_workbook_values(tmp_path, monkeypatch):
    async def run():
        calls = []
        transport, _ = app_and_transport(tmp_path, monkeypatch, calls)
        from yhcpower_platform import ai_models

        async def complete(url, key, payload):
            calls.append(payload)
            return '{"format":"LONG","roles":["DATETIME","DATA"],"dataType":"POWER","unit":"kW"}'

        monkeypatch.setattr(ai_models, "complete", complete)
        headers = {"x-test-role": "member"}
        body = {"headers": ["采集时间", "实测有功负荷（kW）"]}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.post(ROOT + "/load", json=body)).status_code == 403
            assert (await client.post(ROOT + "/load", json=body, headers=headers)).status_code == 503
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            assert (await client.post(ROOT + "/load", json={**body, "rows": [[1, 12345]]}, headers=headers)).status_code == 422
            parsed = await client.post(ROOT + "/load", json=body, headers=headers)
            assert parsed.status_code == 200
            assert parsed.json() == {"format": "LONG", "roles": ["DATETIME", "DATA"],
                                     "dataType": "POWER", "unit": "kW",
                                     "provider": "deepseek", "model": "deepseek-flash", "ruleVersion": 1}
            assert len(calls) == 1
            assert json.loads(calls[0]["messages"][-1]["content"]) == body

    asyncio.run(run())


def test_only_admin_can_write_and_read_settings_never_returns_keys(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            admin = {"x-test-role": "admin"}
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "member"})).status_code == 403
            saved = await client.put(ADMIN, json=configured(), headers=admin)
            assert saved.status_code == 200
            assert saved.json()["deepseek"]["keyConfigured"] is True
            assert "synthetic-" not in saved.text
            assert "synthetic-" not in (await client.get(ADMIN, headers=admin)).text
            assert (await client.put(ADMIN, json=configured(), headers=admin)).status_code == 409
            edited = configured()
            edited["expectedRevision"] = 1
            edited["deepseek"].pop("apiKey")
            edited["qwen"].pop("apiKey")
            assert (await client.put(ADMIN, json=edited, headers=admin)).json()["deepseek"]["keyConfigured"]
            edited["qwen"]["workspace"] = "https://other.example/"
            invalid = await client.put(ADMIN, json=edited, headers=admin)
            assert invalid.status_code == 422
            assert "other.example" not in invalid.text
    asyncio.run(run())


def test_knowledge_cites_only_authorized_excerpts_and_bills_follow_mime(tmp_path, monkeypatch):
    async def run():
        calls = []
        transport, complete = app_and_transport(tmp_path, monkeypatch, calls)
        from yhcpower_platform import ai_models
        monkeypatch.setattr(ai_models, "complete", complete)
        member = {"x-test-role": "member"}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.post(ROOT + "/chat", json={"message": "什么是功率"}, headers=member)).status_code == 503
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            chat = await client.post(ROOT + "/chat", json={"message": "什么是功率"}, headers=member)
            assert chat.status_code == 200
            assert [row["articleId"] for row in chat.json()["citations"]] == ["both"]
            assert chat.json()["citations"][0]["version"] == 2
            assert "OEM SECRET MARKER" not in str(calls[0])
            assert "完整正文" not in str(calls[0])
            parsed = await client.post(ROOT + "/bill", content=b"\x89PNG\r\n\x1a\nsynthetic",
                                       headers={**member, "content-type": "image/png"})
            assert parsed.status_code == 200 and parsed.json()["bandKwh"][1] is None
            pdf = await client.post(ROOT + "/bill", content=b"%PDF-1.4\nsynthetic",
                                    headers={**member, "content-type": "application/pdf"})
            assert pdf.status_code == 415 and pdf.json()["detail"] == "AI_BILL_LOCAL_PDF_REQUIRED"
            assert calls[1][0] == "https://api.deepseek.com/chat/completions"
            assert calls[1][2]["messages"][-1]["content"][1]["type"] == "image_url"
            invalid = await client.post(ROOT + "/bill", content=b"fake", headers={**member, "content-type": "image/png"})
            assert invalid.status_code == 415
            assert len(calls) == 2
    asyncio.run(run())


def test_deepseek_bill_omits_provider_type_but_rejects_malformed_values(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        candidate = {"month": "2026-11", "totalKwh": "2711",
                     "bandKwh": [None, "1103", "907", "701", None],
                     "bandPrices": [None, "0.9231", "0.6142", "0.3283", None]}
        upstream = {"type": "electricity_bill", **candidate,
                    "bandKwh": ["null", "1103", "907", "701", ""],
                    "bandPrices": ["", "0.9231", "0.6142", "0.3283", "null"]}

        async def complete(*args):
            return json.dumps(upstream)

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200

            async def recognize():
                return await client.post(ROOT + "/bill", content=b"\x89PNG\r\n\x1a\nsynthetic",
                                         headers={"x-test-role": "member", "content-type": "image/png"})

            parsed = await recognize()
            assert parsed.status_code == 200
            assert parsed.json() == {**candidate, "provider": "deepseek", "model": "deepseek-flash", "ruleVersion": 1}

            upstream["bandKwh"][0] = "0"
            assert (await recognize()).json()["bandKwh"][0] == "0"

            upstream["bandKwh"] = [None, "1103 kWh", "907", "701", None]
            invalid = await recognize()
            assert invalid.status_code == 502
            assert invalid.json()["detail"] == "AI_PROVIDER_RESPONSE_INVALID"
    asyncio.run(run())


def test_withdrawal_during_generation_hides_the_answer_and_its_historical_reference(tmp_path, monkeypatch):
    async def run():
        state = {}
        transport, _ = app_and_transport(tmp_path, monkeypatch, [], state)
        from yhcpower_platform import ai_models

        async def withdraw_during_request(url, key, payload):
            state["withdrawn"] = True
            return '{"kind":"KNOWLEDGE","text":"正文含有已撤回的片段。","citations":[1]}'

        monkeypatch.setattr(ai_models, "complete", withdraw_during_request)
        member = {"x-test-role": "member"}
        reference = {"articleId": "both", "version": 2, "excerptId": "KN-01-0001-C01"}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            target = ROOT + "/knowledge/check"
            assert (await client.post(target, json={"references": [reference]}, headers=member)).json() == [reference]
            answer = await client.post(ROOT + "/chat", json={"message": "什么是功率"}, headers=member)
            assert answer.json()["kind"] == "INSUFFICIENT"
            assert "正文含有已撤回" not in answer.text
            assert (await client.post(target, json={"references": [reference]}, headers=member)).json() == []
    asyncio.run(run())


def test_ordinary_insufficient_knowledge_can_fall_back_but_explicit_request_stays_restricted(tmp_path, monkeypatch):
    async def run():
        calls = []
        transport, _ = app_and_transport(tmp_path, monkeypatch, calls)
        from yhcpower_platform import ai_models

        async def complete(url, key, payload):
            inputs = json.loads(payload["messages"][-1]["content"])
            calls.append(inputs)
            if inputs["excerpts"] or "通用" not in payload["messages"][0]["content"]:
                return '{"kind":"INSUFFICIENT","text":"没有匹配的资料。","citations":[]}'
            return '{"kind":"ANSWER","text":"先核对屋顶和用电曲线，可以使用工作台快速做项目方案。","citations":[]}'

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            member = {"x-test-role": "member"}
            for message in ("光伏项目要如何做", "什么是功率，如何做项目方案", "只按知识库回答：什么是功率，如何做项目方案"):
                answer = await client.post(ROOT + "/chat", json={"message": message}, headers=member)
                if "知识库" not in message:
                    assert answer.json() == {"kind": "ANSWER",
                                             "text": "通用解答\n\n先核对屋顶和用电曲线，可以使用工作台快速做项目方案。",
                                             "citations": [], "ruleVersion": 1}
                else:
                    assert answer.json() == {"kind": "INSUFFICIENT", "text": "当前知识库没有足够依据回答这个问题。",
                                             "citations": [], "ruleVersion": 1}
            assert len(calls) == 4 and not calls[0]["excerpts"] and calls[1]["excerpts"]
            assert not calls[2]["excerpts"] and calls[3]["excerpts"]
    asyncio.run(run())


def test_named_visual_article_survives_missing_or_invalid_model_citations(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [], {"visual": True})
        from yhcpower_platform import ai_models

        responses = iter([
            '{"kind":"ANSWER","text":"这是两个常见的概念。","citations":[]}',
            '{"kind":"INSUFFICIENT","text":"无法引用。","citations":[]}',
            '{"kind":"KNOWLEDGE","text":"未按约定引用。","citations":[{"index":1}]}',
        ])

        async def complete(url, key, payload):
            inputs = json.loads(payload["messages"][-1]["content"])
            assert inputs["excerpts"][0]["title"] == "光伏系统：从入门到精通"
            return next(responses)

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            for message in ("我想知道装机功率、发电量是怎么回事",
                            "请依据《光伏系统：从入门到精通》说明装机功率。",
                            "请看《光伏系统: 从入门到精通》的 3D 场景。"):
                reply = await client.post(ROOT + "/chat", json={"message": message}, headers={"x-test-role": "member"})
                assert reply.status_code == 200
                body = reply.json()
                assert body["kind"] == "KNOWLEDGE"
                assert "功率是能量转换速率。" in body["text"]
                assert {row["articleId"] for row in body["citations"]} == {"SG-SERIES-PV"}
                assert body["visualReferences"][0]["assetId"] == "commercial-lv"

    asyncio.run(run())


def test_short_pv_topic_returns_the_published_overview_and_media(tmp_path, monkeypatch):
    async def run():
        calls = []
        transport, complete = app_and_transport(tmp_path, monkeypatch, calls, {"overview": True})
        from yhcpower_platform import ai_models
        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            reply = await client.post(ROOT + "/chat", json={"message": "光伏系统"}, headers={"x-test-role": "member"})
            assert reply.status_code == 200
            body = reply.json()
            assert body["kind"] == "KNOWLEDGE"
            assert body["citations"][0]["articleId"] == "PV-ARTICLE-20"
            assert len(body["knowledgeMedia"]) == 1
            assert body["knowledgeMedia"][0]["thumbnail"].endswith("/pv-20-landscape.jpg")
            assert "visualReferences" not in body
            reply = await client.post(ROOT + "/chat", json={"message": "光伏系统的3D"}, headers={"x-test-role": "member"})
            assert reply.status_code == 200
            assert [item["assetId"] for item in reply.json()["visualReferences"]] == ["commercial-lv"]
            assert "knowledgeMedia" not in reply.json()
            assert not calls

    asyncio.run(run())


def test_exact_knowledge_title_with_only_a_picture_survives_an_uncited_reply(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [], {"image_only": True})
        from yhcpower_platform import ai_models

        async def complete(*args):
            return '{"kind":"ANSWER","text":"请查看财务资料。","citations":[]}'

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            reply = await client.post(ROOT + "/chat", json={"message": "请解释财务分析说明"},
                                      headers={"x-test-role": "member"})
            assert reply.status_code == 200
            body = reply.json()
            assert body["kind"] == "KNOWLEDGE" and body["citations"][0]["articleId"] == "SG-FINANCE"
            assert len(body["knowledgeMedia"]) == 1 and "visualReferences" not in body

    asyncio.run(run())


def test_chat_assessment_reuses_authorized_deepseek_route_and_rejects_financial_output(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        candidate = {"intent": "ASSESS", "model": "STORAGE", "location": "东莞",
                     "period": "ANNUAL", "energyKwh": "1000000"}
        body = {"task": "STORAGE_ASSESSMENT", "message": "东莞，年用电100万度，帮我算一下储能"}

        async def complete(url, _key, payload):
            assert url == "https://api.deepseek.com/chat/completions"
            assert payload["response_format"] == {"type": "json_object"}
            assert payload["messages"][-1] == {"role": "user", "content": body["message"]}
            assert "tools" not in payload
            return json.dumps(candidate)

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/chat"
            assert (await client.post(route, json=body)).status_code == 403
            admin = {"x-test-role": "admin"}
            member = {"x-test-role": "member"}
            assert (await client.put(ADMIN, json=configured(), headers=admin)).status_code == 200
            accepted = await client.post(route, json=body, headers=member)
            assert accepted.status_code == 200
            assert accepted.json()["storageAssessment"]["energyKwh"] == "1000000"
            assert accepted.json()["storageAssessment"]["transformerKva"] is None
            candidate["profit"] = "99999"
            rejected = await client.post(route, json=body, headers=member)
            assert rejected.status_code == 502

    asyncio.run(run())


def test_proposal_copy_sends_only_approved_context_and_rejects_numeric_prose(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        context = {"models": ["PV", "STORAGE"], "transformerEstimated": True}
        draft = {"introduction": "本方案概述光伏发电、储能运行及合作收益，变压器容量需核实。",
                 "highlights": ["operations", "cooperation"]}
        body = {"task": "PROPOSAL_COPY", "message": json.dumps(context)}

        async def complete(_url, _key, payload):
            assert json.loads(payload["messages"][-1]["content"]) == context
            return json.dumps(draft)

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/chat"
            member = {"x-test-role": "member"}
            assert (await client.post(route, json=body)).status_code == 403
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            assert (await client.post(route, json=body, headers=member)).json()["proposalCopy"] == draft
            draft["introduction"] = "回收期 2 年。"
            assert (await client.post(route, json=body, headers=member)).status_code == 502

    asyncio.run(run())


def test_company_lookup_requires_a_completed_search_source_for_the_exact_company(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        name = "东莞发展控股股份有限公司"
        source = "https://www.cninfo.com.cn/company"
        reply = {"status": "MATCHED", "company": name, "industry": "高速公路运营",
                 "introduction": "公开资料显示该公司从事高速公路运营。", "source": source.replace("https://", "http://")}
        calls = [{"status": "completed", "type": "deepseek_web_search", "sources": [
            {"url": source + "#1#2#3", "title": name + " 年度报告", "snippet": "高速公路运营"}]}]

        async def complete_web(url, _key, payload):
            assert url == "https://api.deepseek.com/chat/completions"
            assert payload["tools"] == [{"type": "deepseek_web_search"}]
            assert "response_format" not in payload
            assert json.loads(payload["messages"][-1]["content"]) == {"company": name}
            return {"content": json.dumps(reply), "server_tool_calls": [{"calls": calls}]}

        monkeypatch.setattr(ai_models, "complete_web", complete_web, raising=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/chat"
            member = {"x-test-role": "member"}
            body = {"task": "PROJECT_COMPANY_LOOKUP", "message": name}
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            profile = (await client.post(route, json=body, headers=member)).json()["companyProfile"]
            assert profile["industry"] == "高速公路运营" and profile["source"] == source
            calls[0]["sources"][0]["title"] = "其他企业 年度报告"
            rejected = (await client.post(route, json=body, headers=member)).json()["companyProfile"]
            assert rejected == {"status": "NOT_FOUND"}
            reply.update(status="AMBIGUOUS", company=None, industry=None, introduction=None, source=None)
            ambiguous = (await client.post(route, json=body, headers=member)).json()["companyProfile"]
            assert ambiguous == {"status": "AMBIGUOUS"}

    asyncio.run(run())

def test_chat_route_recalls_early_decision_after_fifty_turns(tmp_path, monkeypatch):
    async def run():
        calls = []
        transport, _ = app_and_transport(tmp_path, monkeypatch, calls)
        from yhcpower_platform import ai_models

        async def complete(url, key, payload):
            calls.append(payload)
            sent = json.dumps(payload["messages"], ensure_ascii=False)
            assert "北门消防通道保留五米" in sent
            assert "阶段摘要" in sent and "相关历史" in sent
            assert "绝密，仅在中段出现" not in sent
            return '{"kind":"ANSWER","text":"北门消防通道保留五米。","citations":[]}'

        monkeypatch.setattr(ai_models, "complete", complete)
        configuration = configured()
        configuration["knowledgeEnabled"] = False
        history = [{"question": "我们已经决定北门消防通道保留五米"}]
        history.extend({"question": f"轮次{i} " + "一般话题" * 240,
                        "answer": "另一件事" * 220} for i in range(1, 60))
        history[30] = {"question": "绝密，仅在中段出现" + "无关内容" * 450}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.put(ADMIN, json=configuration, headers={"x-test-role": "admin"})).status_code == 200
            result = await client.post(ROOT + "/chat", json={"message": "北门消防通道之前决定保留多少？",
                                       "history": history}, headers={"x-test-role": "member"})
            assert result.status_code == 200, result.text
            assert result.json()["text"] == "北门消防通道保留五米。"
        assert len(calls) == 1 and calls[0]["model"] == "deepseek-flash"

    asyncio.run(run())


def test_continuity_knowledge_rejects_malformed_citations_without_general_regeneration(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        calls = []

        async def complete(url, key, payload):
            content = json.loads(payload["messages"][-1]["content"])
            calls.append(content)
            if content["excerpts"]:
                return '{"kind":"KNOWLEDGE","text":"无效引用。","citations":[{"number":1}]}'
            return '{"kind":"ANSWER","text":"功率表示能量转换的速率。","citations":[]}'

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            saved = await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})
            assert saved.status_code == 200
            result = await client.post(ROOT + "/chat", json={"message": "什么是功率", "history": []},
                                       headers={"x-test-role": "member"})
        assert result.status_code == 200, result.text
        assert result.json()["kind"] == "INSUFFICIENT"
        assert result.json()["citations"] == []
        assert len(calls) == 1 and calls[0]["excerpts"]

    asyncio.run(run())


def test_continuity_chat_sends_one_current_question_with_history_as_data(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        from yhcpower_platform import ai_models

        async def complete(url, key, payload):
            system, current = payload["messages"]
            assert system["role"] == "system" and current["role"] == "user"
            content = json.loads(current["content"])
            assert content["question"] == "回顾我们之前的问题，光伏逆变器有什么作用？"
            assert content["对话回顾"]["近期对话"] == [{"question": "装机功率和发电量有什么区别？"}]
            return '{"kind":"ANSWER","text":"逆变器把直流电转换为交流电。","citations":[]}'

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            config = {**configured(), "knowledgeEnabled": False}
            saved = await client.put(ADMIN, json=config, headers={"x-test-role": "admin"})
            assert saved.status_code == 200
            result = await client.post(ROOT + "/chat", json={"message": "回顾我们之前的问题，光伏逆变器有什么作用？",
                                       "history": [{"question": "装机功率和发电量有什么区别？"}]},
                                       headers={"x-test-role": "member"})
        assert result.status_code == 200, result.text
        assert "逆变器" in result.json()["text"]

    asyncio.run(run())
