from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.catalog_core import (
    CatalogErrorResponse,
    CatalogReleaseEnvelope,
    ReleaseStatus,
    validate_catalog_release_transition,
)


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
DRAFT_PATH = REPOSITORY_ROOT / "contracts/catalog/release/v1/example.draft.json"
PUBLISHED_PATH = (
    REPOSITORY_ROOT / "contracts/catalog/release/v1/example.published.json"
)
ERROR_PATH = REPOSITORY_ROOT / "contracts/common/error/v1/example.json"
RELEASE_SCHEMA_PATH = REPOSITORY_ROOT / "contracts/catalog/release/v1/schema.json"


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def test_models_round_trip_approved_json_examples() -> None:
    for path in (DRAFT_PATH, PUBLISHED_PATH):
        example = load_json(path)
        assert "version" in example["sourceRefs"][0]
        assert "sha256" in example["sourceRefs"][0]
        model = CatalogReleaseEnvelope.model_validate(example)
        assert model.model_dump(
            by_alias=True,
            mode="json",
            exclude_none=False,
        ) == example

    error_example = load_json(ERROR_PATH)
    error_model = CatalogErrorResponse.model_validate(error_example)
    assert error_model.model_dump(
        by_alias=True,
        mode="json",
        exclude_none=True,
    ) == error_example


def test_release_envelope_accepts_new_payload_schema_version_without_changing_legacy_versions() -> None:
    draft = load_json(DRAFT_PATH)
    schema = load_json(RELEASE_SCHEMA_PATH)
    assert schema["properties"]["schemaVersion"]["enum"] == ["1.0.0", "2.0.0", "3.0.0", "4.0.0"]
    for version in ("1.0.0", "2.0.0", "3.0.0", "4.0.0"):
        value = {**draft, "schemaVersion": version}
        assert CatalogReleaseEnvelope.model_validate(value).model_dump(by_alias=True, mode="json")["schemaVersion"] == version
    with pytest.raises(ValidationError):
        CatalogReleaseEnvelope.model_validate({**draft, "schemaVersion": "5.0.0"})


def test_release_rejects_scope_owner_mismatches() -> None:
    draft = load_json(DRAFT_PATH)
    published = load_json(PUBLISHED_PATH)
    invalid_cases = (
        {**draft, "ownerOemId": published["ownerOemId"]},
        {**published, "ownerOemId": None},
    )
    for candidate in invalid_cases:
        with pytest.raises(ValidationError):
            CatalogReleaseEnvelope.model_validate(candidate)


def test_release_rejects_invalid_utc_intervals_and_dates() -> None:
    draft = load_json(DRAFT_PATH)
    invalid_cases = (
        {**draft, "validTo": draft["validFrom"]},
        {**draft, "validTo": "2026-09-20T23:59:59Z"},
        {**draft, "validFrom": "2026-09-21T08:00:00+08:00"},
        {**draft, "validFrom": "2026-02-30T00:00:00Z"},
    )
    for candidate in invalid_cases:
        with pytest.raises(ValidationError):
            CatalogReleaseEnvelope.model_validate(candidate)


def test_release_rejects_missing_sources_and_extra_fields() -> None:
    draft = load_json(DRAFT_PATH)
    without_sources = {**draft, "sourceRefs": []}
    with_extra_field = {**draft, "payload": {}}
    with_invalid_source = copy.deepcopy(draft)
    with_invalid_source["sourceRefs"][0]["databaseUrl"] = "postgresql://secret"

    for candidate in (without_sources, with_extra_field, with_invalid_source):
        with pytest.raises(ValidationError):
            CatalogReleaseEnvelope.model_validate(candidate)


def test_transition_validator_allows_only_forward_lifecycle() -> None:
    allowed = (
        (ReleaseStatus.DRAFT, ReleaseStatus.DRAFT),
        (ReleaseStatus.DRAFT, ReleaseStatus.PUBLISHED),
        (ReleaseStatus.PUBLISHED, ReleaseStatus.PUBLISHED),
        (ReleaseStatus.PUBLISHED, ReleaseStatus.INACTIVE),
        (ReleaseStatus.INACTIVE, ReleaseStatus.INACTIVE),
    )
    rejected = (
        (ReleaseStatus.DRAFT, ReleaseStatus.INACTIVE),
        (ReleaseStatus.PUBLISHED, ReleaseStatus.DRAFT),
        (ReleaseStatus.INACTIVE, ReleaseStatus.DRAFT),
        (ReleaseStatus.INACTIVE, ReleaseStatus.PUBLISHED),
    )

    for previous, next_status in allowed:
        validate_catalog_release_transition(previous, next_status)
    for previous, next_status in rejected:
        with pytest.raises(ValueError, match="ILLEGAL_STATE_TRANSITION"):
            validate_catalog_release_transition(previous, next_status)
