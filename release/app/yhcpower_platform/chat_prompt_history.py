"""Context for ordinary chat. The saved transcript and project records stay on Desktop."""

import json
import re

# Provisional interactive budgets, well below the provider windows. These can
# be tuned using provider-reported input usage and elapsed time.
INPUT_BUDGETS = {
    "deepseek-flash": 16000,
    "deepseek-v4-pro": 16000,
    "qwen3.8-flash": 12000,
    "qwen3.8-max": 12000,
    "qwen3.8-max-0902": 12000,
    "qwen3.8-27b": 12000,
}
HISTORY_WIRE_BYTES = 384 * 1024


def estimate(text):
    # A conservative bound for the routed BPE tokenizers. It also accounts
    # for the chat envelope; usage returned by the provider remains authoritative.
    return len(text.encode("utf-8")) + 16


def terms(text):
    values = set(re.findall(r"[a-z0-9]+", text.lower()))
    for segment in re.findall(r"[\u3400-\u9fff]+", text):
        values.update(segment[i:i + 2] for i in range(len(segment) - 1))
    return values


def budget_grounding(content, model, prompt, output_tokens):
    excerpts = content["excerpts"]
    if not excerpts:
        return
    allowance = (INPUT_BUDGETS[model] - output_tokens) * 2 // 3
    if estimate(prompt) + estimate(json.dumps(content, ensure_ascii=False)) <= allowance:
        return
    metadata = {**content, "excerpts": [{**item, "text": ""} for item in excerpts]}
    remaining = max(0, allowance - estimate(prompt) - estimate(json.dumps(metadata, ensure_ascii=False)))
    each = remaining // len(excerpts)
    for item in excerpts:
        # Keep all citation indices stable, including the titles of excerpts
        # that have no room left for body text.
        item["text"] = item["text"].encode("utf-8")[:each].decode("utf-8", errors="ignore")


def assemble(history, question, model, prompt, content, output_tokens):
    remaining = max(0, INPUT_BUDGETS[model] - output_tokens - estimate(prompt) - estimate(content))
    recent_budget = remaining * 2 // 3
    recent = []
    for turn in reversed(history):
        excerpt = {"question": turn.question}
        if turn.answer:
            excerpt["answer"] = turn.answer
        cost = estimate(json.dumps(excerpt, ensure_ascii=False))
        if cost > recent_budget:
            break
        recent.append(excerpt)
        recent_budget -= cost
        remaining -= cost

    earlier = history[:len(history) - len(recent)]
    query = terms(question)
    ranked = sorted(enumerate(earlier),
                    key=lambda item: (len(query & terms(item[1].question + (item[1].answer or ""))), item[0]),
                    reverse=True)
    related = []
    used = set()
    related_budget = remaining * 2 // 3
    for index, turn in ranked:
        if not query & terms(turn.question + (turn.answer or "")):
            continue
        excerpt = {"question": turn.question[:450]}
        if turn.answer:
            excerpt["answer"] = turn.answer[:450]
        cost = sum(map(estimate, excerpt.values())) + 40
        if cost > related_budget:
            continue
        related.append((index, excerpt))
        used.add(index)
        related_budget -= cost
        remaining -= cost

    # Extractive stage notes from the user's own wording only. Spread the
    # selection over the previous conversation so old milestones survive.
    summary = []
    candidates = [turn.question for index, turn in enumerate(earlier) if index not in used]
    stride = max(1, (len(candidates) + 7) // 8)
    remaining -= 120
    for start in range(0, len(candidates), stride):
        stage = candidates[start:start + stride]
        anchor = next((line for line in stage if re.search(r"决定|确认|约定|采用|保留|记住", line)), stage[0])
        excerpt = anchor[:150]
        cost = estimate(excerpt)
        if cost <= remaining:
            summary.append(excerpt)
            remaining -= cost

    return {
        "近期对话": list(reversed(recent)),
        "阶段摘要": summary,
        "相关历史": [excerpt for _, excerpt in sorted(related)],
    }
