import hashlib
import json
import re
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..catalog_core import SourceRef

CATEGORY = "ASSISTANT_FLOW_PACK"
KEY = "ASSISTANT_FLOWS"
PROJECTS = ["RESIDENTIAL", "COMMERCIAL_INDUSTRIAL", "UTILITY_SCALE"]
DEFAULT = json.loads((Path(__file__).parent / "default.json").read_text(encoding="utf-8"))
# Without these a flow comes to no result; the others can be left out.
NEEDED = {"calculation_proposal": ("calculation_fill", "calculation_start", "calculation_run")}


# Every publication names where it comes from. These words are our own, so there is nothing for the admin to fill in.
SOURCE = {"sourceId": "00000000-0000-4000-8000-0000000a1f10", "sourceTypeCode": "ADMIN_CONFIRMED", "locator": "平台自己编写的办事流程", "version": None, "sha256": None}


class AssistantFlowError(ValueError):
    def __init__(self, code, status=409, missing=None):
        super().__init__(code)
        self.code, self.status, self.missing = code, status, list(missing or [])


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


Words = Annotated[str, StringConstraints(min_length=1, max_length=30, pattern=r"\S")]


class Step(Closed):
    action: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{2,47}$")]
    title: Words
    # What is said when something is missing; for the explanation of a result: what it should go into.
    ask: Annotated[str, Field(max_length=200)]


class Flow(Closed):
    key: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{2,47}$")]
    name: Words
    enabled: bool
    begins: Annotated[list[Annotated[str, StringConstraints(min_length=2, max_length=20, pattern=r"\S")]], Field(max_length=40)]
    steps: Annotated[list[Step], Field(min_length=1, max_length=20)]


class Parameters(Closed):
    flows: Annotated[list[Flow], Field(min_length=1, max_length=20)]


class Configuration(Closed):
    category: Literal["ASSISTANT_FLOW_PACK"]
    countryCode: Annotated[str, Field(pattern="^[A-Z]{2}$")]
    presetKey: Literal["ASSISTANT_FLOWS"]
    name: Words
    projectTypes: Annotated[list[Literal["RESIDENTIAL", "COMMERCIAL_INDUSTRIAL", "UTILITY_SCALE"]], Field(min_length=3, max_length=3)]
    contractVersion: Literal["1.0.0"]
    methodVersion: Literal["ASSISTANT_FLOW_V1"]
    sourceRefs: Annotated[list[SourceRef], Field(max_length=100)]
    parameters: Parameters

    @model_validator(mode="after")
    def known(self):
        """Only flows that the program has, with its own steps in their order: a step builds on the one before."""
        if set(self.projectTypes) != set(PROJECTS):
            raise ValueError("ASSISTANT_FLOW_SCOPE_INVALID")
        flows = {flow["key"]: [step["action"] for step in flow["steps"]] for flow in DEFAULT["flows"]}
        keys = [flow.key for flow in self.parameters.flows]
        if len(set(keys)) != len(keys) or any(key not in flows for key in keys):
            raise ValueError("ASSISTANT_FLOW_UNKNOWN")
        for flow in self.parameters.flows:
            steps, rest = [step.action for step in flow.steps], iter(flows[flow.key])
            if not all(step in rest for step in steps) or any(step not in steps for step in NEEDED[flow.key]):
                raise ValueError("ASSISTANT_FLOW_STEPS_INVALID")
        return self


def normalize_configuration(raw):
    return Configuration.model_validate(raw).model_dump(mode="json", by_alias=True)


def publication_missing_fields(raw):
    """A flow that is on needs words to begin with."""
    value = normalize_configuration(raw)
    flows = value["parameters"]["flows"]
    return ([] if value["sourceRefs"] else ["sourceRefs"]) + [f"flows.{i}.begins" for i, flow in enumerate(flows) if flow["enabled"] and not flow["begins"]]


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def content_sha256(value):
    return hashlib.sha256(canonical(value).encode("utf8")).hexdigest()


def initial_template(country):
    if type(country) is not str or not re.fullmatch("[A-Z]{2}", country):
        raise AssistantFlowError("ASSISTANT_FLOW_SCOPE_INVALID", 422)
    return {"category": CATEGORY, "countryCode": country, "presetKey": KEY, "name": "AI 办事流程", "projectTypes": list(PROJECTS),
            "contractVersion": "1.0.0", "methodVersion": "ASSISTANT_FLOW_V1", "sourceRefs": [dict(SOURCE)], "parameters": json.loads(json.dumps(DEFAULT))}
