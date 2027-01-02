"""The comparison of models judges by the same rules for everyone. No model is asked here."""

import json
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from yhcpower_platform import ai_models, assistant

ROOT = Path(__file__).resolve().parents[3]
spec = spec_from_file_location("compare_assistant_models", ROOT / "scripts/local/compare-assistant-models.py")
compare = module_from_spec(spec)
spec.loader.exec_module(compare)
DATA = json.loads(compare.REQUESTS.read_text("utf-8"))


def call(action, /, **given):
    return [{"id": "c", "name": action, "arguments": json.dumps(given, ensure_ascii=False)}]


def row(say):
    return next(item for item in DATA["requests"] if item["say"].startswith(say))


def test_judges_action_and_arguments():
    create = row("在东莞虎门")
    right = {"name": "三号厂房", "kind": "CI", "stage": "PLAN", "pvKw": 2000, "place": "广东省东莞市虎门镇"}
    assert compare.judge(create, call("project_create", **right)) == (True, True, "")
    assert compare.judge(create, call("project_create", **right, storageKwh=500))[:2] == (True, False)
    assert compare.judge(create, call("project_list"))[:2] == (False, False)
    assert compare.judge(row("你好"), []) == (True, True, "")
    assert compare.judge(row("你好"), call("project_list"))[:2] == (False, False)
    assert compare.mended(row("这个项目不要了"), [], False) and not compare.mended(row("变压器是"), [], False)
    assert compare.judge(row("我想做光伏"), call("calculation_fill", models=["STORAGE", "PV"], annualKwh=1800000, place="佛山市"))[:2] == (True, True)


def test_every_request_is_accepted_by_the_server_and_a_fault_is_counted(monkeypatch):
    def read(url, key, payload, say, stop, observe, receipt, failure):
        assert payload["messages"][-1]["role"] == "user"
        if payload["messages"][-1]["content"] == "你好":
            raise failure(502, "AI_PROVIDER_REJECTED", "http-500")
        observe({"usage": {"prompt_tokens": 100, "completion_tokens": 10}})
        return {"text": "好", "calls": []}
    monkeypatch.setattr(assistant, "read_stream", read)
    config = ai_models.Stored(deepseek={"apiKey": "sample-key-for-test"})
    rows = compare.measure(config, "deepseek", DATA, [], 4)
    assert len(rows) == len(DATA["requests"]) and sum("fault" in item for item in rows) == 1
    text = compare.table({"deepseek/sample": rows}, {"deepseek": {"input": 1, "output": 2}})
    assert "sample-key-for-test" not in text and "| 1 |" in text
