from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.identity_reference import (
    EntitlementReference,
    MembershipReference,
    OemReference,
    RoleReference,
    UserReference,
)


CONTRACT_ROOT = Path(__file__).parents[3] / "contracts" / "identity" / "v1"
CASES = (
    (UserReference, "userId", "user_id", "example.user-reference.json"),
    (OemReference, "oemId", "oem_id", "example.oem-reference.json"),
    (RoleReference, "roleId", "role_id", "example.role-reference.json"),
    (
        MembershipReference,
        "membershipId",
        "membership_id",
        "example.membership-reference.json",
    ),
    (
        EntitlementReference,
        "entitlementId",
        "entitlement_id",
        "example.entitlement-reference.json",
    ),
)


def load_example(filename: str) -> dict[str, Any]:
    return json.loads((CONTRACT_ROOT / filename).read_text(encoding="utf-8"))


def test_five_examples_round_trip_with_camel_case_aliases() -> None:
    for model_type, _, _, filename in CASES:
        example = load_example(filename)
        model = model_type.model_validate(example)
        assert model.model_dump(by_alias=True, mode="json") == example


def test_semantic_id_substitution_and_snake_case_input_are_rejected() -> None:
    for model_type, camel_field, snake_field, filename in CASES:
        example = load_example(filename)
        identifier = example[camel_field]
        wrong_field = "oemId" if camel_field == "userId" else "userId"
        with pytest.raises(ValidationError):
            model_type.model_validate(
                {"contractVersion": "1.0.0", wrong_field: identifier}
            )
        with pytest.raises(ValidationError):
            model_type.model_validate(
                {"contractVersion": "1.0.0", snake_field: identifier}
            )


def test_invalid_empty_and_null_uuid_values_are_rejected() -> None:
    for model_type, camel_field, _, _ in CASES:
        for invalid_value in ("not-a-uuid", "", None):
            with pytest.raises(ValidationError):
                model_type.model_validate(
                    {"contractVersion": "1.0.0", camel_field: invalid_value}
                )


def test_unknown_version_and_identity_business_fields_are_rejected() -> None:
    forbidden_fields = (
        "status",
        "permissions",
        "roleCode",
        "featureCode",
        "quota",
        "expiresAt",
    )
    for model_type, _, _, filename in CASES:
        example = load_example(filename)
        with pytest.raises(ValidationError):
            model_type.model_validate({**example, "contractVersion": "2.0.0"})
        for field in forbidden_fields:
            with pytest.raises(ValidationError):
                model_type.model_validate({**example, field: "forbidden"})


def test_identity_reference_models_are_frozen() -> None:
    for model_type, _, snake_field, filename in CASES:
        model = model_type.model_validate(load_example(filename))
        with pytest.raises(ValidationError):
            setattr(model, snake_field, None)
