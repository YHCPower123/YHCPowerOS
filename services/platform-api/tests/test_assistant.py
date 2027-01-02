import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from typing import Literal

import httpx
import pytest
from fastapi import APIRouter, FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from test_ai_models import ADMIN, ROOT, app_and_transport, configured
from yhcpower_platform import ai_models, assistant
from yhcpower_platform.consumption_billing import metered_ai_route

TOOL = {"name": "project_list", "description": "查看项目", "parameters": {"type": "object", "properties": {}}}
STEP = {"task": "ASSISTANT_STEP", "messages": [{"role": "user", "content": "我有哪些项目"}], "tools": [TOOL]}
USAGE = {"usage": {"prompt_tokens": 20, "completion_tokens": 5, "total_tokens": 25}, "choices": []}


def delta(finish=None, **values):
    return {"choices": [{"delta": values, "finish_reason": finish}]}


@pytest.fixture
def model(monkeypatch):
    """A model on this computer that streams what the test tells it to."""
    state = SimpleNamespace(events=[], seen=[], status=200, gate=None)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            state.seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(state.status)
            self.end_headers()
            for number, event in enumerate(state.events):
                if number == 1 and state.gate is not None:
                    state.gate.wait(10)
                self.wfile.write(b"data: " + (event if isinstance(event, bytes) else json.dumps(event).encode()) + b"\n\n")
                self.wfile.flush()

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(ai_models, "provider_address", lambda config, provider: (f"http://127.0.0.1:{server.server_port}", "key"))
    yield state
    server.shutdown()
    server.server_close()


def ask(tmp_path, monkeypatch, body=STEP, **settings):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            saved = await client.put(ADMIN, json={**configured(), "assistantEnabled": True, **settings}, headers={"x-test-role": "admin"})
            assert saved.status_code == 200
            status = (await client.get(ROOT + "/status", headers={"x-test-role": "user"})).json()
            return status, await client.post(ROOT + "/chat", json=body, headers={"x-test-role": "user"})
    return asyncio.run(run())


def events(response):
    return [json.loads(row) for row in response.text.splitlines()]


def test_the_switch_is_off_until_the_admin_turns_it_on(tmp_path, monkeypatch, model):
    status, answer = ask(tmp_path, monkeypatch, assistantEnabled=False)
    assert status["assistant"] is False and answer.status_code == 503 and answer.json()["detail"] == "AI_ASSISTANT_DISABLED"
    assert model.seen == []


class OldStored(BaseModel):
    """The settings as version 0.2.82 knows them. Do not add to it: this is what a rollback has to read."""
    model_config = ConfigDict(extra="forbid")

    class DeepSeek(BaseModel):
        model_config = ConfigDict(extra="forbid")
        model: Literal["deepseek-flash", "deepseek-v4-pro"] = "deepseek-flash"
        apiKey: str | None = None

    class Qwen(BaseModel):
        model_config = ConfigDict(extra="forbid")
        model: Literal["qwen3.8-flash", "qwen3.8-max", "qwen3.8-max-0902", "qwen3.8-27b"] = "qwen3.8-flash"
        workspace: str = ""
        apiKey: str | None = None

    chatEnabled: bool = False
    knowledgeEnabled: bool = False
    billEnabled: bool = False
    chatProvider: Literal["deepseek", "qwen"] = "deepseek"
    deepseek: DeepSeek = DeepSeek()
    qwen: Qwen = Qwen()
    revision: int = 0


def change(**settings):
    return ai_models.Update(chatEnabled=True, deepseek={"apiKey": "sample-key-for-test"}, **settings)


def test_the_version_before_reads_what_this_one_wrote_and_back(tmp_path):
    path = tmp_path / "settings.json"
    store = ai_models.SettingsFile(path)
    assert store.update(change(assistantEnabled=True, memoryDailyLimit=5, expectedRevision=0)).assistantEnabled and store.read().assistantEnabled
    old = OldStored.model_validate_json(path.read_bytes())
    assert old.chatEnabled and old.deepseek.apiKey == "sample-key-for-test" and old.revision == 1
    # After a rollback the older version saves in its own way; the switch is still known when the update comes back.
    path.write_text(old.model_copy(update={"revision": 2, "billEnabled": True}).model_dump_json(), "utf-8")
    again = ai_models.SettingsFile(path).read()
    assert again.assistantEnabled and again.memoryDailyLimit == 5 and again.billEnabled and again.revision == 2
    assert store.update(change(expectedRevision=2)).assistantEnabled  # an admin page that does not know the switch
    assert not store.update(change(assistantEnabled=False, expectedRevision=3)).assistantEnabled and not store.read().assistantEnabled
    OldStored.model_validate_json(path.read_bytes())


def test_old_settings_load_with_the_switch_off_and_a_broken_switch_disturbs_nothing(tmp_path):
    path = tmp_path / "settings.json"
    path.write_text(OldStored(chatEnabled=True, revision=7).model_dump_json(), "utf-8")
    path.chmod(0o600)
    tmp_path.chmod(0o700)
    store = ai_models.SettingsFile(path)
    assert store.read().chatEnabled and store.read().revision == 7 and not store.read().assistantEnabled
    store.update(change(assistantEnabled=True, expectedRevision=7))
    store.later.write_text("{", "utf-8")
    assert store.read().chatEnabled and not store.read().assistantEnabled


def test_a_half_written_change_leaves_the_switch_off(tmp_path, monkeypatch):
    store, save = ai_models.SettingsFile(tmp_path / "settings.json"), ai_models.SettingsFile._save
    done = []
    def second_fails(path, content):
        if done:
            raise ai_models.HTTPException(503, "AI_SETTINGS_UNAVAILABLE")
        done.append(path)
        save(path, content)
    monkeypatch.setattr(ai_models.SettingsFile, "_save", staticmethod(second_fails))
    with pytest.raises(ai_models.HTTPException):
        store.update(change(assistantEnabled=True, expectedRevision=0))
    assert not store.read().assistantEnabled


def test_text_arrives_in_parts_and_numbers_stay_references(tmp_path, monkeypatch, model):
    model.events = [delta(content="共有 "), delta(content="{{a1}}。"), delta("stop"), USAGE, b"[DONE]"]
    status, answer = ask(tmp_path, monkeypatch, {**STEP, "context": {"今天": "2027-01-02"}})
    assert status["assistant"] is True and answer.status_code == 200
    assert events(answer) == [{"text": "共有 "}, {"text": "{{a1}}。"}, {"done": {"text": "共有 {{a1}}。", "calls": []}}]
    sent = model.seen[0]
    assert sent["model"] == "deepseek-flash" and sent["stream"] and sent["tools"][0]["function"]["name"] == "project_list"
    assert "只写 {{a1}}" in sent["messages"][0]["content"] and "2027-01-02" in sent["messages"][1]["content"]


def test_a_call_in_pieces_is_put_together_and_its_answer_goes_back(tmp_path, monkeypatch, model):
    model.events = [delta(tool_calls=[{"index": 0, "id": "c1", "function": {"name": "project_list", "arguments": "{\"s"}}]),
                    delta(tool_calls=[{"index": 0, "function": {"arguments": "tage\":\"RUN\"}"}}]), delta("tool_calls"), USAGE]
    call = {"id": "c0", "name": "project_list", "arguments": "{}"}
    body = {**STEP, "messages": [*STEP["messages"], {"role": "assistant", "calls": [call]}, {"role": "tool", "callId": "c0", "content": "{}"}]}
    _, answer = ask(tmp_path, monkeypatch, body, chatProvider="qwen")
    assert events(answer)[-1]["done"]["calls"] == [{"id": "c1", "name": "project_list", "arguments": "{\"stage\":\"RUN\"}"}]
    sent = model.seen[0]
    assert sent["model"] == "qwen3.8-flash" and sent["enable_thinking"] is False
    assert sent["messages"][-1] == {"role": "tool", "tool_call_id": "c0", "content": "{}"}


@pytest.mark.parametrize("status,parts,code,detail", [
    (429, [], 502, "AI_PROVIDER_LIMIT"), (200, [delta("length", content="")], 502, "AI_PROVIDER_RESPONSE_INVALID"),
    (200, [b"not json"], 502, "AI_PROVIDER_RESPONSE_INVALID")])
def test_what_fails_before_the_first_word_is_an_ordinary_refusal(tmp_path, monkeypatch, model, status, parts, code, detail):
    model.status, model.events = status, parts
    _, answer = ask(tmp_path, monkeypatch)
    assert answer.status_code == code and answer.json()["detail"] == detail


def test_an_answer_that_breaks_off_says_so(tmp_path, monkeypatch, model):
    model.events = [delta(content="共有"), delta("length")]
    _, answer = ask(tmp_path, monkeypatch)
    assert events(answer) == [{"text": "共有"}, {"error": "AI_PROVIDER_RESPONSE_INVALID"}]


@pytest.mark.parametrize("change", [
    {"messages": []}, {"messages": [{"role": "assistant", "content": "x"}]}, {"messages": [{"role": "tool", "content": "x"}]},
    {"messages": [{"role": "system", "content": "x"}]}, {"tools": [{**TOOL, "name": "Bad Name"}]},
    {"messages": [{"role": "user", "content": "长" * 15000}] * 3}, {"prompt": "x"}])
def test_a_step_is_bounded(tmp_path, monkeypatch, model, change):
    _, answer = ask(tmp_path, monkeypatch, {**STEP, **change})
    assert answer.status_code == 422 and model.seen == []


def test_memory_keeps_only_what_may_be_kept(tmp_path, monkeypatch, model):
    async def complete(url, key, payload):
        return json.dumps({"entries": [{"layer": "USER", "text": "方案先写收益，再写技术"}, {"layer": "PROJECT", "text": "业主不同意用二期屋顶"},
                                       {"layer": "USER", "text": "网关密码是六个八，要记住"}]}, ensure_ascii=False)
    monkeypatch.setattr(ai_models, "complete", complete)
    _, answer = ask(tmp_path, monkeypatch, {"task": "ASSISTANT_MEMORY", "said": ["以后方案先写收益"]})
    assert answer.json() == {"entries": [{"layer": "USER", "text": "方案先写收益，再写技术"}]}


def test_memories_are_looked_for_only_so_often_a_day(tmp_path, monkeypatch):
    asked = []
    async def complete(url, key, payload):
        asked.append(1)
        return '{"entries": []}'
    monkeypatch.setattr(ai_models, "complete", complete)
    _, answer = ask(tmp_path, monkeypatch, {"task": "ASSISTANT_MEMORY", "said": ["以后方案先写收益"]}, memoryDailyLimit=0)
    assert answer.status_code == 200 and answer.json() == {"entries": []} and not asked
    day = ["2027-01-02"]
    use = assistant.DailyUse(lambda: day[0])
    assert [use.take("one", 2), use.take("one", 2), use.take("one", 2), use.take("two", 2)] == [True, True, False, True]
    day[0] = "2027-01-03"
    assert use.take("one", 2)


def test_the_flows_come_without_a_model_and_only_while_the_assistant_is_on(tmp_path, monkeypatch):
    async def complete(url, key, payload):
        raise AssertionError("no model is asked")
    monkeypatch.setattr(ai_models, "complete", complete)
    _, answer = ask(tmp_path, monkeypatch, {"task": "ASSISTANT_FLOWS", "country": "CN"})
    assert answer.status_code == 200 and answer.json() == {"status": "MISSING", "flows": []}
    (tmp_path / "off").mkdir(mode=0o700)
    _, answer = ask(tmp_path / "off", monkeypatch, {"task": "ASSISTANT_FLOWS", "country": "CN"}, assistantEnabled=False)
    assert answer.status_code == 503


class Wallet:
    def __init__(self, left=5000):
        self.finished, self.left = [], left

    async def begin_chat(self, token, operation):
        return "hold"

    async def finish_chat(self, hold, calls, *, delivered):
        self.finished.append((list(calls), delivered))
        return self.left


def metered(wallet, model_events, gate=None):
    """The charging route around a model that says `model_events`."""
    router = APIRouter(route_class=metered_ai_route(SimpleNamespace(live_wallet=wallet)))

    @router.post("/api/v2/ai/chat")
    async def chat(request: Request):
        async def run(say, stop):
            for text in model_events:
                say(text)
                if gate is not None:
                    await gate.wait()
            request.state.billing_model_calls.append({"usage": {}})
            if model_events[-1] == "broken":
                raise HTTPException(502, "AI_PROVIDER_RESPONSE_INVALID")
            return {"text": "".join(model_events), "calls": []}
        return await assistant.open_step(run)
    app = FastAPI()
    app.include_router(router)
    return app


def test_points_are_settled_when_the_last_word_has_arrived():
    async def run():
        for left, parts, delivered in ((5000, ["一", "二"], True), (1, ["一"], True), (5000, ["broken"], False)):
            wallet = Wallet(left)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=metered(wallet, parts)), base_url="http://test") as client:
                last = json.loads((await client.post("/api/v2/ai/chat")).text.splitlines()[-1])
            assert wallet.finished == [([{"usage": {}}], delivered)]
            assert last.get("sourcePointsLow", False) is (left == 1) and ("error" in last) is not delivered
    asyncio.run(run())


def test_who_stops_after_the_first_word_still_pays_for_what_was_written():
    async def run():
        wallet, gate = Wallet(), asyncio.Event()
        app, sent, gone = metered(wallet, ["一", "二"], gate), [], asyncio.Event()
        scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}, "http_version": "1.1", "method": "POST",
                 "path": "/api/v2/ai/chat", "raw_path": b"/api/v2/ai/chat", "query_string": b"", "headers": [], "scheme": "http",
                 "server": ("test", 80), "client": ("test", 1), "root_path": ""}
        first = True

        async def receive():
            nonlocal first
            if first:
                first = False
                return {"type": "http.request", "body": b"", "more_body": False}
            await gone.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            sent.append(message)
            if message.get("body"):
                gone.set()
        await asyncio.wait_for(app(scope, receive, send), 5)
        assert wallet.finished == []
        gate.set()
        for _ in range(50):
            await asyncio.sleep(0.01)
            if wallet.finished:
                break
        assert wallet.finished == [([{"usage": {}}], True)]
    asyncio.run(run())
