from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.sync_difference import (
    ProjectSyncDifferenceSet,
    ProjectSyncResolutionSet,
    validate_project_sync_resolution_set,
)


EXAMPLE_PATH = (
    Path(__file__).parents[3]
    / "contracts"
    / "sync"
    / "v1"
    / "example.project-sync-difference.json"
)


def load_example() -> dict[str, Any]:
    return json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))


def present(value: Any) -> dict[str, Any]:
    return {"presence": "PRESENT", "value": value}


MISSING = {"presence": "MISSING"}


def difference_set_with(
    differences: list[dict[str, Any]],
    conflict_state: str,
) -> dict[str, Any]:
    value = load_example()["differenceSet"]
    value["link"]["conflictState"] = conflict_state
    value["differences"] = differences
    return value


def test_camel_case_example_round_trips_with_tuple_collections() -> None:
    example = load_example()
    difference_set = ProjectSyncDifferenceSet.model_validate(example["differenceSet"])
    resolution_set = ProjectSyncResolutionSet.model_validate(example["resolutionSet"])
    validated = validate_project_sync_resolution_set(difference_set, resolution_set)
    assert difference_set.model_dump(by_alias=True, mode="json") == example["differenceSet"]
    assert validated.model_dump(by_alias=True, mode="json") == example["resolutionSet"]
    assert isinstance(difference_set.differences, tuple)
    assert isinstance(validated.resolutions, tuple)


def test_snake_case_extra_direction_endpoint_baseline_and_utc_inputs_are_rejected() -> None:
    approved = load_example()["differenceSet"]
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(
            {"contract_version": "1.0.0", "difference_set_id": approved["differenceSetId"]}
        )
    for field in (
        "lastWriteWins",
        "winnerTimestamp",
        "autoResolve",
        "mergedPayload",
        "projectPayload",
    ):
        with pytest.raises(ValidationError):
            ProjectSyncDifferenceSet.model_validate({**approved, field: True})
    wrong_source = deepcopy(approved)
    wrong_source["sourceVersion"] = deepcopy(approved["targetVersion"])
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(wrong_source)
    missing_baseline = deepcopy(approved)
    del missing_baseline["link"]["baseLocalProjectVersionId"]
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(missing_baseline)
    non_utc = deepcopy(approved)
    non_utc["link"]["lastSynchronizedAt"] = "2026-09-22T09:30:00+08:00"
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(non_utc)
    compact_difference_set_id = deepcopy(approved)
    compact_difference_set_id["differenceSetId"] = approved[
        "differenceSetId"
    ].replace("-", "")
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(compact_difference_set_id)
    uppercase_difference_set_id = deepcopy(approved)
    uppercase_difference_set_id["differenceSetId"] = approved[
        "differenceSetId"
    ].upper()
    assert ProjectSyncDifferenceSet.model_validate(
        uppercase_difference_set_id
    ).difference_set_id
    for field in (
        "localProjectId",
        "cloudProjectId",
        "baseLocalProjectVersionId",
        "baseCloudProjectVersionId",
    ):
        compact_link_id = deepcopy(approved)
        compact_link_id["link"][field] = approved["link"][field].replace("-", "")
        with pytest.raises(ValidationError):
            ProjectSyncDifferenceSet.model_validate(compact_link_id)
    for reference_name, id_field in (
        ("sourceVersion", "cloudProjectVersionId"),
        ("targetVersion", "localProjectVersionId"),
    ):
        compact_version_id = deepcopy(approved)
        compact_version_id[reference_name][id_field] = approved[reference_name][
            id_field
        ].replace("-", "")
        with pytest.raises(ValidationError):
            ProjectSyncDifferenceSet.model_validate(compact_version_id)
    resolution_set = load_example()["resolutionSet"]
    compact_resolution_set_id = deepcopy(resolution_set)
    compact_resolution_set_id["differenceSetId"] = resolution_set[
        "differenceSetId"
    ].replace("-", "")
    with pytest.raises(ValidationError):
        ProjectSyncResolutionSet.model_validate(compact_resolution_set_id)
    compact_user_id = deepcopy(resolution_set)
    compact_user_id["resolutions"][0]["resolvedBy"]["userId"] = resolution_set[
        "resolutions"
    ][0]["resolvedBy"]["userId"].replace("-", "")
    with pytest.raises(ValidationError):
        ProjectSyncResolutionSet.model_validate(compact_user_id)
    compact_role_id = deepcopy(resolution_set)
    compact_role_id["resolutions"][0]["resolvedBy"] = {
        "contractVersion": "1.0.0",
        "roleId": resolution_set["resolutions"][0]["resolvedBy"]["userId"].replace(
            "-", ""
        ),
    }
    with pytest.raises(ValidationError):
        ProjectSyncResolutionSet.model_validate(compact_role_id)


def test_three_way_kinds_use_object_key_insensitive_and_array_ordered_equality() -> None:
    valid = difference_set_with(
        [
            {
                "fieldPath": "/source",
                "kind": "SOURCE_ONLY",
                "baseValue": present({"a": 1, "b": 2}),
                "sourceValue": present({"a": 2, "b": 2}),
                "targetValue": present({"b": 2, "a": 1}),
            },
            {
                "fieldPath": "/target",
                "kind": "TARGET_ONLY",
                "baseValue": present([1, 2]),
                "sourceValue": present([1, 2]),
                "targetValue": present([2, 1]),
            },
            {
                "fieldPath": "/conflict",
                "kind": "CONFLICT",
                "baseValue": present("base"),
                "sourceValue": present("source"),
                "targetValue": present("target"),
            },
            {
                "fieldPath": "/null",
                "kind": "SOURCE_ONLY",
                "baseValue": MISSING,
                "sourceValue": present(None),
                "targetValue": MISSING,
            },
            {
                "fieldPath": "/bool-vs-number-source",
                "kind": "SOURCE_ONLY",
                "baseValue": present(True),
                "sourceValue": present(1),
                "targetValue": present(True),
            },
            {
                "fieldPath": "/bool-vs-number-target",
                "kind": "TARGET_ONLY",
                "baseValue": present(False),
                "sourceValue": present(False),
                "targetValue": present(0),
            },
        ],
        "CONFLICTS_PENDING",
    )
    assert len(ProjectSyncDifferenceSet.model_validate(valid).differences) == 6
    invalid = difference_set_with(
        [
            {
                "fieldPath": "/wrong",
                "kind": "TARGET_ONLY",
                "baseValue": present(1),
                "sourceValue": present(2),
                "targetValue": present(1),
            }
        ],
        "CLEAN",
    )
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(invalid)


def test_converged_unchanged_duplicate_paths_and_conflict_state_are_rejected() -> None:
    for difference, state in (
        (
            {
                "fieldPath": "/same",
                "kind": "CONFLICT",
                "baseValue": present(1),
                "sourceValue": present(2),
                "targetValue": present(2),
            },
            "CONFLICTS_PENDING",
        ),
        (
            {
                "fieldPath": "/unchanged",
                "kind": "SOURCE_ONLY",
                "baseValue": present(1),
                "sourceValue": present(1),
                "targetValue": present(1),
            },
            "CLEAN",
        ),
    ):
        with pytest.raises(ValidationError):
            ProjectSyncDifferenceSet.model_validate(difference_set_with([difference], state))
    differences = load_example()["differenceSet"]["differences"]
    duplicate = deepcopy(differences[1])
    duplicate["fieldPath"] = differences[0]["fieldPath"]
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(
            difference_set_with([differences[0], duplicate], "CONFLICTS_PENDING")
        )
    with pytest.raises(ValidationError):
        ProjectSyncDifferenceSet.model_validate(
            difference_set_with([differences[0]], "CLEAN")
        )


def test_resolution_set_requires_exact_complete_conflict_paths() -> None:
    example = load_example()
    difference_set = ProjectSyncDifferenceSet.model_validate(example["differenceSet"])
    approved = example["resolutionSet"]
    resolutions = approved["resolutions"]
    cases = (
        {**approved, "differenceSetId": "29999999-9999-4999-8999-999999999999"},
        {**approved, "resolutions": [resolutions[0]]},
        {**approved, "resolutions": [resolutions[0], resolutions[0]]},
        {
            **approved,
            "resolutions": [
                *resolutions,
                {**resolutions[0], "fieldPath": "/description"},
            ],
        },
    )
    for value in cases:
        resolution_set = ProjectSyncResolutionSet.model_validate(value)
        with pytest.raises(ValueError, match="SCHEMA_INVALID"):
            validate_project_sync_resolution_set(difference_set, resolution_set)
    source_only = {
        "fieldPath": "/only-source",
        "kind": "SOURCE_ONLY",
        "baseValue": MISSING,
        "sourceValue": present("new"),
        "targetValue": MISSING,
    }
    clean = ProjectSyncDifferenceSet.model_validate(
        difference_set_with([source_only], "CLEAN")
    )
    non_conflict_resolution = ProjectSyncResolutionSet.model_validate(
        {
            "contractVersion": "1.0.0",
            "differenceSetId": str(clean.difference_set_id),
            "resolutions": [{**resolutions[0], "fieldPath": "/only-source"}],
        }
    )
    with pytest.raises(ValueError, match="SCHEMA_INVALID"):
        validate_project_sync_resolution_set(clean, non_conflict_resolution)


def test_resolution_items_keep_independent_users_times_and_frozen_models() -> None:
    example = load_example()
    difference_set = ProjectSyncDifferenceSet.model_validate(example["differenceSet"])
    resolution_set = ProjectSyncResolutionSet.model_validate(example["resolutionSet"])
    validated = validate_project_sync_resolution_set(difference_set, resolution_set)
    assert validated.resolutions[0].resolved_by != validated.resolutions[1].resolved_by
    assert validated.resolutions[0].resolved_at != validated.resolutions[1].resolved_at
    with pytest.raises(ValidationError):
        validated.difference_set_id = None  # type: ignore[assignment]
    with pytest.raises(TypeError):
        validated.resolutions[0] = validated.resolutions[0]  # type: ignore[index]
    invalid_user = deepcopy(example["resolutionSet"])
    invalid_user["resolutions"][0]["resolvedBy"]["roleId"] = (
        invalid_user["resolutions"][0]["resolvedBy"]["userId"]
    )
    with pytest.raises(ValidationError):
        ProjectSyncResolutionSet.model_validate(invalid_user)


def test_nested_json_is_input_isolated_without_claiming_dict_list_deep_freeze() -> None:
    nested = {"object": {"b": 2, "a": 1}, "array": [1, {"ok": True}]}
    value = difference_set_with(
        [
            {
                "fieldPath": "/json",
                "kind": "SOURCE_ONLY",
                "baseValue": MISSING,
                "sourceValue": present(nested),
                "targetValue": MISSING,
            }
        ],
        "CLEAN",
    )
    parsed = ProjectSyncDifferenceSet.model_validate(value)
    nested["object"]["a"] = 9
    nested["array"][1]["ok"] = False
    source_value = parsed.differences[0].source_value
    assert source_value.presence == "PRESENT"
    assert source_value.value == {
        "object": {"b": 2, "a": 1},
        "array": [1, {"ok": True}],
    }
    for invalid_value in ({1, 2}, float("nan"), float("inf"), float("-inf")):
        invalid = difference_set_with(
            [
                {
                    "fieldPath": "/invalid",
                    "kind": "SOURCE_ONLY",
                    "baseValue": MISSING,
                    "sourceValue": present(invalid_value),
                    "targetValue": MISSING,
                }
            ],
            "CLEAN",
        )
        with pytest.raises(ValidationError):
            ProjectSyncDifferenceSet.model_validate(invalid)
