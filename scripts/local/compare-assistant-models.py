"""Compare how well the configured models choose the right action for the sample requests.

Uses the same instructions, request and reader as the server, and the action list of the program itself:

  1. In apps/desktop/frontend, with YHC_ASSISTANT_TOOLS_OUT set to a file outside the repository:
     node node_modules/vitest/vitest.mjs run --configLoader runner --config vitest.config.ts src/application/assistant/requests.test.ts
  2. With PYTHONPATH=services/platform-api/src:
     python scripts/local/compare-assistant-models.py --tools FILE --settings FILE [--provider deepseek] [--rates FILE]

--settings is an AI settings file of a local test installation. Keys are only read, never printed. This costs real tokens:
All sample requests for each model. --rates is an optional JSON file outside the repository, per million tokens:
{"deepseek": {"input": 0, "output": 0}, "qwen": {...}}. Nothing is executed: only the first step of each request is judged.
"""

import argparse
import json
import statistics
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from time import monotonic

ROOT = Path(__file__).resolve().parents[2]
# Only looks; asking for it first costs a moment but changes nothing.
LOOKING = {"project_list", "project_read", "calculation_read", "knowledge_ask"}
REQUESTS = ROOT / "contracts/assistant/v1/requests.json"


def body_of(row: dict, project: dict, tools: list) -> dict:
    inside = row.get("in") == "project"
    context = {"今天": "2027-01-02", "对话": "项目对话" if inside else "主对话"}
    if inside:
        context["项目"] = {**project, "新测算的草稿": project["新测算的草稿"][row.get("draft", "空")]}
    if row.get("file"):
        context["附件"] = [{"编号": "f1", "名称": row["file"]}]
    return {"task": "ASSISTANT_STEP", "context": context, "messages": [{"role": "user", "content": row["say"]}], "tools": tools}


def same(wanted, got) -> bool:
    if isinstance(wanted, list):
        return isinstance(got, list) and sorted(map(str, wanted)) == sorted(map(str, got))
    if isinstance(wanted, bool) or isinstance(got, bool):
        return wanted is got
    return wanted == got


def judge(row: dict, calls: list[dict]) -> tuple[bool, bool, str]:
    """Right action, right arguments, and what was wrong in a few words."""
    wanted = row["action"]
    if not wanted:
        names = "、".join(call["name"] for call in calls)
        return not calls, not calls, f"不该调用：{names}" if calls else ""
    call = next((item for item in calls if item["name"] in wanted), None)
    extra = [item["name"] for item in calls if item["name"] not in wanted]
    if call is None or extra:
        return False, False, f"选了 {'、'.join(item['name'] for item in calls) or '没有调用'}"
    try:
        given = json.loads(call["arguments"] or "{}")
    except ValueError:
        given = None
    if not isinstance(given, dict):
        return True, False, "参数不是对象"
    wrong = [key for key, value in row.get("args", {}).items() if not same(value, given.get(key))]
    wrong += [keys for keys, text in row.get("contains", {}).items()
              if not any(text in str(given.get(key, "")) for key in keys.split("|"))]
    wrong += [f"多填 {key}" for key in row.get("absent", []) if given.get(key) not in (None, 0, "")]
    return True, not wrong, "、".join(wrong)


def mended(row: dict, calls: list[dict], right: bool) -> bool:
    """Whether the right thing happens in the end: the program itself puts some answers of the model right."""
    did = "none" if not calls else calls[0]["name"] if len(calls) == 1 else ""
    return right or did in row.get("program", "").split("|") and bool(did)


def measure(config, provider: str, data: dict, tools: list, workers: int) -> list[dict]:
    from yhcpower_platform import ai_models, assistant
    url, key = ai_models.provider_address(config, provider)
    model = getattr(config, provider).model

    def one(row: dict) -> dict:
        usage: dict = {}
        first: list[float] = []
        payload = assistant.step_payload(assistant.AssistantStep(**body_of(row, data["project"], tools)), provider, model, "用户")
        start = monotonic()
        try:
            answer = assistant.read_stream(url, key, payload, lambda _: first or first.append(monotonic() - start), Event(),
                                           lambda body: usage.update(body["usage"]), None, ai_models.provider_failure)
        except Exception as error:  # noqa: BLE001 - one failed request must not end the comparison
            detail = getattr(error, "detail", None)
            return {"say": row["say"], "fault": str(detail or type(error).__name__)[:120], "seconds": monotonic() - start}
        action, arguments, why = judge(row, answer["calls"])
        return {"say": row["say"], "calls": answer["calls"], "text": answer["text"], "action": action, "arguments": arguments, "why": why, "mended": mended(row, answer["calls"], arguments), "seconds": monotonic() - start,
                "input": usage.get("prompt_tokens", 0), "output": usage.get("completion_tokens", 0)}

    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(one, data["requests"]))


def table(results: dict[str, list[dict]], rates: dict) -> str:
    def kind(row):
        names = [call["name"] for call in row["calls"]]
        return "none" if not names else "look" if all(name in LOOKING for name in names) else "other"

    lines = ["| 模型 | 功能选对 | 资料也填对 | 加上程序改正 | 先去查资料 | 没有去办 | 选错功能 | 没有回答 | 一般用时 | 最慢 | 每次输入/输出 | 100 句费用 |", "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for name, rows in results.items():
        good = [row for row in rows if "fault" not in row]
        tokens = [sum(row[key] for row in good) for key in ("input", "output")]
        rate = rates.get(name.split("/")[0])
        cost = f"{(tokens[0] * rate['input'] + tokens[1] * rate['output'])  / 1e6 / max(len(good), 1) * 100:.3f} 元" if rate else "没有给单价"
        each = max(len(good), 1)
        missed = Counter(kind(row) for row in good if not row["action"])
        times = [row["seconds"] for row in good] or [0]
        lines.append(f"| {name} | {sum(row['action'] for row in good)}/{len(rows)} | {sum(row['arguments'] for row in good)}/{len(rows)} | {sum(row['mended'] for row in good)}/{len(rows)} "
                     f"| {missed['look']} | {missed['none']} | {missed['other']} | {len(rows) - len(good)} | {statistics.median(times):.1f} 秒 | {max(times):.1f} 秒 "
                     f"| {tokens[0] // each}/{tokens[1] // each} | {cost} |")
    for name, rows in results.items():
        wrong = [row for row in rows if row.get("fault") or not row.get("arguments")]
        lines += ["", f"{name} 不对的："] + ([f"- {row['say']} → {row.get('fault') or row['why']}{'（程序会改正）' if row.get('mended') else ''}" for row in wrong] or ["- 没有"])
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tools", type=Path, required=True)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--provider", choices=("deepseek", "qwen"), action="append")
    parser.add_argument("--rates", type=Path)
    parser.add_argument("--workers", type=int, default=4)
    given = parser.parse_args()
    from yhcpower_platform.ai_models import Stored
    config = Stored.model_validate_json(given.settings.read_text("utf-8"))
    data, tools = json.loads(REQUESTS.read_text("utf-8")), json.loads(given.tools.read_text("utf-8"))
    rates = json.loads(given.rates.read_text("utf-8")) if given.rates else {}
    results = {}
    for provider in given.provider or ("deepseek", "qwen"):
        if not getattr(config, provider).apiKey:
            print(f"{provider}：没有配置密钥，跳过。", file=sys.stderr)
            continue
        results[f"{provider}/{getattr(config, provider).model}"] = measure(config, provider, data, tools, given.workers)
    if not results:
        return 1
    print(table(results, rates))
    return 0


if __name__ == "__main__":
    sys.exit(main())
