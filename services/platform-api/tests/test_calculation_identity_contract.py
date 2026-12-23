from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.calculation_identity import (
    CalculationCoreReference,
    CalculationResultReference,
    CalculationRunIdentity,
)


EXAMPLE_PATH = (
    Path(__file__).parents[3]
    / "contracts"
    / "calculation"
    / "v1"
    / "example.calculation-identities.json"
)


def load_example() -> dict[str, Any]:
    return json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))


def test_three_objects_round_trip_with_camel_case_aliases() -> None:
    example = load_example()
    cases = (
        (CalculationCoreReference, example["calculationCore"]),
        (CalculationRunIdentity, example["runIdentity"]),
        (CalculationResultReference, example["resultReference"]),
    )
    for model_type, value in cases:
        model = model_type.model_validate(value)
        assert model.model_dump(by_alias=True, mode="json") == value


def test_snake_case_substituted_and_unknown_fields_are_rejected() -> None:
    example = load_example()
    with pytest.raises(ValidationError):
        CalculationCoreReference.model_validate(
            {
                "contract_version": "1.0.0",
                "calculation_core_version": "core-1",
            }
        )
    result = example["resultReference"]
    without_run_id = {key: value for key, value in result.items() if key != "runId"}
    with pytest.raises(ValidationError):
        CalculationResultReference.model_validate(
            {**without_run_id, "referenceId": result["runId"]}
        )
    with pytest.raises(ValidationError):
        CalculationResultReference.model_validate({**result, "resultContent": {}})


def test_calculation_core_rejects_blank_and_dynamic_versions() -> None:
    core = load_example()["calculationCore"]
    for calculation_core_version in ("", "   ", "latest", "current"):
        with pytest.raises(ValidationError):
            CalculationCoreReference.model_validate(
                {**core, "calculationCoreVersion": calculation_core_version}
            )


def test_run_requires_four_uuid_references_and_rejects_parameter_values() -> None:
    run = load_example()["runIdentity"]
    fields = (
        "projectVersionId",
        "locationSnapshotId",
        "snapshotId",
        "parameterSnapshotId",
    )
    for field in fields:
        missing = {key: value for key, value in run.items() if key != field}
        with pytest.raises(ValidationError):
            CalculationRunIdentity.model_validate(missing)
        with pytest.raises(ValidationError):
            CalculationRunIdentity.model_validate({**run, field: "not-a-uuid"})
    without_parameter_snapshot = {
        key: value for key, value in run.items() if key != "parameterSnapshotId"
    }
    with pytest.raises(ValidationError):
        CalculationRunIdentity.model_validate(
            {**without_parameter_snapshot, "parameterSnapshot": {"values": {}}}
        )
    with pytest.raises(ValidationError):
        CalculationRunIdentity.model_validate(
            {**without_parameter_snapshot, "currentParameterValues": {}}
        )


def test_run_rejects_invalid_empty_duplicate_plugins_and_execution_fields() -> None:
    run = load_example()["runIdentity"]
    with pytest.raises(ValidationError):
        CalculationRunIdentity.model_validate({**run, "modelPluginReleases": []})
    plugin = run["modelPluginReleases"][0]
    with pytest.raises(ValidationError):
        CalculationRunIdentity.model_validate(
            {**run, "modelPluginReleases": [plugin, plugin]}
        )
    with pytest.raises(ValidationError):
        CalculationRunIdentity.model_validate(
            {
                **run,
                "modelPluginReleases": [{**plugin, "pluginCode": "invalid"}],
            }
        )
    for field in ("executionTarget", "owner", "status", "inputDigest"):
        with pytest.raises(ValidationError):
            CalculationRunIdentity.model_validate({**run, field: "forbidden"})


def test_relationships_models_and_plugin_tuple_are_immutable() -> None:
    example = load_example()
    core = CalculationCoreReference.model_validate(example["calculationCore"])
    run = CalculationRunIdentity.model_validate(example["runIdentity"])
    result = CalculationResultReference.model_validate(example["resultReference"])
    assert run.calculation_core == core
    assert result.run_id == run.run_id
    assert isinstance(run.model_plugin_releases, tuple)
    with pytest.raises(ValidationError):
        run.parameter_snapshot_id = None  # type: ignore[assignment]
    with pytest.raises(TypeError):
        run.model_plugin_releases[0] = run.model_plugin_releases[0]  # type: ignore[index]
