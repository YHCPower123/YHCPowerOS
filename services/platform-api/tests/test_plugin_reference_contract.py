from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.plugin_reference import ModelPluginReleaseReference


EXAMPLE_PATH = (
    Path(__file__).parents[3]
    / "contracts"
    / "plugins"
    / "v1"
    / "example.model-plugin-release-reference.json"
)


def load_example() -> dict[str, Any]:
    return json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))


def test_approved_example_round_trips_with_camel_case_aliases() -> None:
    example = load_example()
    model = ModelPluginReleaseReference.model_validate(example)
    assert model.model_dump(by_alias=True, mode="json") == example


def test_snake_case_generic_and_substituted_identity_fields_are_rejected() -> None:
    example = load_example()
    candidates = (
        {**example, "pluginId": None, "plugin_id": example["pluginId"]},
        {**example, "pluginId": None, "objectId": example["pluginId"]},
        {
            **example,
            "pluginReleaseId": None,
            "releaseId": example["pluginReleaseId"],
        },
        {**example, "pluginId": None, "referenceId": example["pluginId"]},
    )
    for candidate in candidates:
        with pytest.raises(ValidationError):
            ModelPluginReleaseReference.model_validate(candidate)


def test_invalid_uuid_values_are_rejected() -> None:
    example = load_example()
    for field in ("pluginId", "pluginReleaseId"):
        for invalid_value in ("not-a-uuid", "", None):
            with pytest.raises(ValidationError):
                ModelPluginReleaseReference.model_validate(
                    {**example, field: invalid_value}
                )


def test_plugin_code_and_version_are_strict() -> None:
    example = load_example()
    for plugin_code in ("", "synthetic_model", "1MODEL", "MODEL-PLUGIN"):
        with pytest.raises(ValidationError):
            ModelPluginReleaseReference.model_validate(
                {**example, "pluginCode": plugin_code}
            )
    for version in (0, -1, 1.5, "1", True):
        with pytest.raises(ValidationError):
            ModelPluginReleaseReference.model_validate({**example, "version": version})


def test_unknown_version_runtime_fields_and_mutation_are_rejected() -> None:
    example = load_example()
    with pytest.raises(ValidationError):
        ModelPluginReleaseReference.model_validate(
            {**example, "contractVersion": "2.0.0"}
        )
    for field in (
        "latest",
        "status",
        "grant",
        "artifactSha256",
        "executionTarget",
        "presetReleaseId",
        "dataRequirements",
    ):
        with pytest.raises(ValidationError):
            ModelPluginReleaseReference.model_validate({**example, field: "forbidden"})
    model = ModelPluginReleaseReference.model_validate(example)
    with pytest.raises(ValidationError):
        model.version = 2
