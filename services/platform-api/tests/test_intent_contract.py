"""ASGI checks with a synthetic identity, in-memory settings and an offline provider."""
import asyncio
import os
import tempfile
import json
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from yhcpower_platform import ai_models as api


async def post(app, body, signed=True, task="chat"):
    sent = []
    async def receive():
        return {"type": "http.request", "body": json.dumps(body).encode(), "more_body": False}

    async def send(event):
        sent.append(event)

    await app({"type": "http", "http_version": "1.1", "scheme": "http", "method": "POST",
               "path": "/api/v2/ai/"+task, "query_string": b"", "headers": [(b"content-type",b"application/json")] + ([(b"x-test", b"ok")] if signed else [])},
              receive, send)
    return sent[0]["status"], json.loads(sent[-1]["body"])


class SyntheticAccess:
    async def require_platform_subject(self, request):
        if request.headers.get("x-test") != "ok":
            raise HTTPException(403)
        return {"subject": {"user": {"userId": "synthetic-a"}}}


async def run():
    app = FastAPI()
    config = SimpleNamespace(chatEnabled=True, knowledgeEnabled=False, revision=1, chatProvider="qwen",
                             deepseek=SimpleNamespace(model="deepseek-flash", apiKey="test-fixture"))
    settings = SimpleNamespace(environment="dev", acceptance_profile="test")
    calls = []
    raw = ""
    async def provider(url, _key, payload):
        calls.append(payload)
        assert url == "https://api.deepseek.com/chat/completions"
        assert payload["response_format"] == {"type": "json_object"}
        return raw

    with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"YHCPOWER_AI_SETTINGS_FILE": folder+"/test.json"}), patch.object(api.SettingsFile, "read", return_value=config), patch.object(api, "complete", provider):
        app.include_router(api.create_ai_router(settings, SyntheticAccess(), None))
        msg = "请为工厂规划电站，厂房装机0.5MW，年用电300万度，全年用电3000000kWh"
        task = dict(task="YHC_INTENT_V1", source="DAILY", message=msg)
        guest = await post(app, task, False)
        assert guest[0] == 403, guest
        for bad in ({"recent": []}, {"history": []}, {"projectId": "foreign"}, {"source": "ADMIN"}):
            rejected = await post(app, {**task, **bad})
            assert rejected[0] == 422, (bad, rejected)
        assert not calls
        for value in (" ", '{"kind":"ANSWER","text":"done"}'):
            raw = value
            assert (await post(app, task))[0] == 502
        fields = [dict(key=k, quote=q, value=v, unit=u) for k, q, v, u in (
            ("PV_KW", "厂房装机0.5MW", "0.5", "MW"),
            ("ANNUAL_KWH", "年用电300万度", "300", "万度"),
            ("ANNUAL_KWH", "全年用电3000000kWh", "3000000", "kWh"))]
        response = dict(goal="PROPOSAL", target="NEW", fields=fields, missing=[], conflicts=[], measuredOnly=False)
        raw = json.dumps(response)
        status, data = await post(app, task)
        assert status == 200, data
        intent = data["intent"]
        assert intent["action"] is None and intent["source"] == "DAILY"
        assert intent["version"] == task["task"] and intent["model"] == "deepseek-flash"
        assert [v["normalized"] for v in intent["fields"]] == ["500", "3000000"]
        assert len(intent["fields"][1]["quotes"]) == 2
        assert len(calls[-1]["messages"]) == 2 and "projectId" not in str(calls[-1])
        for source in ("WEB", "PROJECT"):
            status, data = await post(app, {**task, "source": source})
            assert status == 200 and data["intent"]["action"] is None and not data["intent"]["supported"]
        count = len(calls)
        for prefix in ("只查知识库，", "假设", "不要建项目，", "只导出基础数据，"):
            _, data = await post(app, {**task, "message": prefix + msg})
            assert data["intent"]["goal"] in ("READ_ONLY", "KNOWLEDGE", "EXPORT_INPUTS")
            assert data["intent"]["action"] is None and not data["intent"]["fields"]
        assert len(calls) == count
        for item in (dict(value="50"), dict(quote="无此引文"), dict(unit="MWh"), dict(key="OWNER")):
            raw = json.dumps({**response, "fields": [{**fields[0], **item}]})
            assert (await post(app, task))[0] == 502
        raw = json.dumps(response)
        status, data = await post(app, {**task, "message": msg + "，不要使用模拟负荷"})
        assert status == 200 and data["intent"]["measuredOnly"]
        count = len(calls)
        # A WEB client can ask for a handoff but cannot execute or pay for intent inference here.
        for text in ("广东中山，年用电量256万，做个光伏和储能的方案。","帮我做一份光伏与储能方案",
                     "请出一套光伏配储的方案","请帮我做一个光储项目","按附件里三个计量点分别做光储方案"):
            status, data = await post(app, dict(task, source="WEB", message=text))
            assert status == 200 and len(calls) == count, text
            decision = data["intent"]
            assert (decision["goal"], decision["supported"], decision["action"]) == ("PROPOSAL", False, None)
        for text in ("什么是相对湿度？只解释，不建项目","另一个人说：“做个光储项目”","不要修改当前项目",
                     "别做方案","假如做个光储项目，结果会怎样？"):
            status, data = await post(app, dict(task, source="WEB", message=text))
            assert status == 200 and data["intent"]["goal"] == "READ_ONLY", text
            assert data["intent"]["action"] is None and len(calls) == count
        other = "这份是另一家厂的，单独做个光储项目，不改当前项目"
        for source in ("ATTACHMENT", "DAILY", "PROJECT", "WEB"):
            _, data = await post(app, {**task, "source": source, "message": other})
            intent = data["intent"]
            assert (intent["goal"], intent["target"], intent["excludeCurrent"]) == ("PROPOSAL", "NEW", True)
            assert intent["supported"] == (source in ("ATTACHMENT", "DAILY"))
            _, data = await post(app, {**task, "source": source, "message": "只整理导出，不建项目、不测算"})
            assert data["intent"]["goal"] == "EXPORT_INPUTS" and data["intent"]["action"] is None
        _, data = await post(app, {"message": "请替我建个项目"})
        assert data["kind"] == "CREATE_PROJECT"
        _, data = await post(app, {"message": "只查知识库，" + other, "task": "ARCHIVE_PLAN_INTENT"})
        assert data["archivePlanIntent"] == "READ_ONLY"
        _, data = await post(app, {"message": "只整理导出，不建项目、不测算", "task": "ARCHIVE_PLAN_INTENT"})
        assert data["archivePlanIntent"] == "OUTSIDE_PILOT"
        assert len(calls) == count
        for msg in ("请解释这句话：“地点广州，做光伏项目，年用电300万度，可用面积10000平方米”",
                    "他说：『把储能容量改为1200kWh』"):
            _, data = await post(app, {**task, "message": msg})
            assert data["intent"]["goal"] == "READ_ONLY"
        _, data = await post(app, {**task, "message": other.replace("不改", "不要修改")})
        assert data["intent"]["target"] == "NEW"
        assert len(calls) == count
        msg = "请把储能容量调高，年用电1200kWh"
        raw = json.dumps(dict(response, goal="EDIT", target="CURRENT", fields=[
            dict(key="STORAGE_KWH", quote=msg, value="1200", unit="kWh")]))
        assert (await post(app, dict(task, source="PROJECT", message=msg)))[0] == 502
        raw = json.dumps(dict(format="LONG", roles=["DATETIME","DATA"], dataType="ENERGY", unit="kWh"))
        status, data = await post(app, {"headers":["时点","电量(kWh)"]}, task="load")
        assert status == 200 and data["provider"] == "deepseek", data
        try:
            api.bill_part("application/pdf", b"%PDF-1.4 synthetic")
        except HTTPException as exc:
            assert exc.status_code == 415
        else:
            raise AssertionError("raw PDFs must stay with the desktop PDF reader")
        print("Intent ASGI OK", len(calls), "offline calls")


def test_intent_contract():
    asyncio.run(run())


if __name__ == "__main__":
    test_intent_contract()
