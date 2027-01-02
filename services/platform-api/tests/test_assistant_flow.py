"""AI 办事流程: the program's own list, what the admin may change in it, and how it reaches the program."""
import asyncio
import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from yhcpower_platform.assistant_flow import models
from yhcpower_platform.assistant_flow.repository import assistant_flow_service, create_assistant_flow_router

ROOT = Path(__file__).parents[3]
ACTOR = "11111111-1111-4111-8111-111111111111"
ITEM, Q = f"/api/v2/admin/system/assistant-flows/{models.KEY}", "?countryCode=CN"


class Gate:
    async def require(self, request, feature, operation, country):
        return {"subject": {"user": {"userId": ACTOR}}}

    async def require_platform_administrator(self, request):
        return None


def changed(**step):
    value = models.initial_template("CN")
    for row in value["parameters"]["flows"][0]["steps"]:
        row.update({key: text for key, text in step.items() if row["action"] == "calculation_fill"})
    return value


def test_the_program_and_the_server_start_from_the_same_list():
    assert models.DEFAULT == json.loads((ROOT / "contracts/assistant-flow/v1/default.json").read_text(encoding="utf-8"))
    template = models.initial_template("CN")
    assert models.normalize_configuration(template) == template and models.publication_missing_fields(template) == []


def test_words_can_be_changed_and_steps_left_out_but_not_what_a_flow_rests_on():
    steps = models.initial_template("CN")["parameters"]["flows"][0]["steps"]

    def with_steps(rows, **flow):
        value = models.initial_template("CN")
        value["parameters"]["flows"][0].update(steps=rows, **flow)
        return value
    models.normalize_configuration(changed(title="先把资料补齐", ask="请告诉我用电量和地点。"))
    models.normalize_configuration(with_steps([row for row in steps if row["action"] not in ("bill_read", "bill_use", "proposal_make")]))
    for wrong in (list(reversed(steps)), [row for row in steps if row["action"] != "calculation_run"], [*steps, steps[0]],
                  [*steps, {"action": "account_pay", "title": "付款", "ask": ""}], [{**steps[0], "confirm": False}, *steps[1:]]):
        with pytest.raises(ValidationError):
            models.normalize_configuration(with_steps(wrong))
    with pytest.raises(ValidationError):
        models.normalize_configuration(with_steps(steps, key="something_else"))
    assert models.publication_missing_fields(with_steps(steps, begins=[])) == ["flows.0.begins"]
    assert models.publication_missing_fields(with_steps(steps, begins=[], enabled=False)) == []


def test_the_program_gets_what_is_published_and_nothing_when_it_is_stopped():
    service = assistant_flow_service(memory=True)
    app = FastAPI()
    app.include_router(create_assistant_flow_router(service, Gate()))
    client, seen = TestClient(app), lambda: asyncio.run(service.published("CN"))
    assert seen() == {"status": "MISSING", "flows": []}

    def publish(revision, value):
        assert client.put(ITEM + Q, json={"expectedRevision": revision, "configuration": value}).json()["status"] in ("DRAFT", "PUBLISHED", "STOPPED")
        proof = client.post(ITEM + "/validate" + Q, json={"expectedRevision": revision + 1}).json()["validationFingerprint"]
        return client.post(ITEM + "/publish" + Q, json={"expectedRevision": revision + 1, "validationFingerprint": proof}).json()
    first = publish(0, models.initial_template("CN"))
    assert seen()["flows"][0]["steps"][2]["title"] == "补齐测算资料"
    # Programs up to 0.2.86 do not know the last step, and read only the first list.
    assert [[step["action"] for step in seen()[key][0]["steps"]][-1] for key in ("flows", "complete")] == ["proposal_make", "proposal_words"]
    second = publish(2, changed(title="先把资料补齐"))
    assert seen()["flows"][0]["steps"][2]["title"] == "先把资料补齐"
    # An earlier one is read back and published again.
    old = client.get(f"/api/v2/system/assistant-flows/releases/{first['current']['releaseId']}{Q}").json()["configuration"]
    third = publish(4, old)
    assert seen()["flows"][0]["steps"][2]["title"] == "补齐测算资料" and third["current"]["version"] == second["current"]["version"] + 1
    assert client.post(ITEM + "/stop" + Q, json={"expectedRevision": 6, "expectedReleaseId": third["current"]["releaseId"]}).json()["status"] == "STOPPED"
    assert seen() == {"status": "STOPPED", "flows": []}
    publish(7, old)
    assert seen()["status"] == "PUBLISHED"
