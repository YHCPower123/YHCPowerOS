from __future__ import annotations

import re
from copy import deepcopy
from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    JsonValue,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from yhcpower_platform.identity_reference import UserReference


RFC3339_UTC_PATTERN = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$"
)
JSON_POINTER_PATTERN = r"^(?:/(?:[^~/]|~0|~1)*)+$"
CANONICAL_UUID_PATTERN = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


def _validate_utc_timestamp(value: object, field: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"SCHEMA_INVALID:{field}")
    match = RFC3339_UTC_PATTERN.fullmatch(value)
    if match is None:
        raise ValueError(f"SCHEMA_INVALID:{field}")
    try:
        parsed = datetime.fromisoformat(value.removesuffix("Z") + "+00:00")
    except ValueError as error:
        raise ValueError(f"SCHEMA_INVALID:{field}") from error
    expected = tuple(int(part) for part in match.groups()[:6])
    actual = (
        parsed.year,
        parsed.month,
        parsed.day,
        parsed.hour,
        parsed.minute,
        parsed.second,
    )
    if actual != expected:
        raise ValueError(f"SCHEMA_INVALID:{field}")
    return value


def _validate_canonical_uuid(value: object) -> str:
    if not isinstance(value, str) or CANONICAL_UUID_PATTERN.fullmatch(value) is None:
        raise ValueError("SCHEMA_INVALID:uuid")
    return value


CanonicalUuid = Annotated[UUID, BeforeValidator(_validate_canonical_uuid)]


class SyncDifferenceModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=False,
        serialize_by_alias=True,
        extra="forbid",
        frozen=True,
        allow_inf_nan=False,
    )


class MissingSyncFieldValue(SyncDifferenceModel):
    presence: Literal["MISSING"]


class PresentSyncFieldValue(SyncDifferenceModel):
    presence: Literal["PRESENT"]
    value: JsonValue

    @field_validator("value", mode="before")
    @classmethod
    def detach_json_input(cls, value: Any) -> Any:
        return deepcopy(value)


SyncFieldValue = Annotated[
    MissingSyncFieldValue | PresentSyncFieldValue,
    Field(discriminator="presence"),
]


def _json_equal(left: JsonValue, right: JsonValue) -> bool:
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left is right
    if isinstance(left, (int, float)) or isinstance(right, (int, float)):
        return (
            isinstance(left, (int, float))
            and not isinstance(left, bool)
            and isinstance(right, (int, float))
            and not isinstance(right, bool)
            and left == right
        )
    if left is None or right is None:
        return left is None and right is None
    if isinstance(left, str) or isinstance(right, str):
        return isinstance(left, str) and isinstance(right, str) and left == right
    if isinstance(left, list) or isinstance(right, list):
        return (
            isinstance(left, list)
            and isinstance(right, list)
            and len(left) == len(right)
            and all(_json_equal(a, b) for a, b in zip(left, right, strict=True))
        )
    if isinstance(left, dict) or isinstance(right, dict):
        return (
            isinstance(left, dict)
            and isinstance(right, dict)
            and left.keys() == right.keys()
            and all(_json_equal(left[key], right[key]) for key in left)
        )
    return False


def _field_value_equal(left: SyncFieldValue, right: SyncFieldValue) -> bool:
    if isinstance(left, MissingSyncFieldValue):
        return isinstance(right, MissingSyncFieldValue)
    return isinstance(right, PresentSyncFieldValue) and _json_equal(
        left.value,
        right.value,
    )


class LocalProjectVersionReference(SyncDifferenceModel):
    contract_version: Literal["1.0.0"]
    endpoint: Literal["LOCAL"]
    local_project_version_id: CanonicalUuid


class CloudProjectVersionReference(SyncDifferenceModel):
    contract_version: Literal["1.0.0"]
    endpoint: Literal["CLOUD"]
    cloud_project_version_id: CanonicalUuid


SyncProjectVersionReference = Annotated[
    LocalProjectVersionReference | CloudProjectVersionReference,
    Field(discriminator="endpoint"),
]


class ProjectSyncLinkState(SyncDifferenceModel):
    contract_version: Literal["1.0.0"]
    local_project_id: CanonicalUuid
    cloud_project_id: CanonicalUuid
    base_local_project_version_id: CanonicalUuid
    base_cloud_project_version_id: CanonicalUuid
    last_synchronized_at: str
    conflict_state: Literal["CLEAN", "CONFLICTS_PENDING"]

    @field_validator("last_synchronized_at", mode="before")
    @classmethod
    def validate_last_synchronized_at(cls, value: object) -> str:
        return _validate_utc_timestamp(value, "lastSynchronizedAt")


class ProjectSyncFieldDifference(SyncDifferenceModel):
    field_path: str = Field(pattern=JSON_POINTER_PATTERN)
    kind: Literal["SOURCE_ONLY", "TARGET_ONLY", "CONFLICT"]
    base_value: SyncFieldValue
    source_value: SyncFieldValue
    target_value: SyncFieldValue

    @model_validator(mode="after")
    def validate_three_way_kind(self) -> Self:
        source_changed = not _field_value_equal(self.source_value, self.base_value)
        target_changed = not _field_value_equal(self.target_value, self.base_value)
        endpoints_equal = _field_value_equal(self.source_value, self.target_value)
        valid = (
            source_changed and not target_changed
            if self.kind == "SOURCE_ONLY"
            else not source_changed and target_changed
            if self.kind == "TARGET_ONLY"
            else source_changed and target_changed and not endpoints_equal
        )
        if not valid:
            raise ValueError("SCHEMA_INVALID:kind")
        return self


class ProjectSyncDifferenceSet(SyncDifferenceModel):
    contract_version: Literal["1.0.0"]
    difference_set_id: CanonicalUuid
    direction: Literal["PUSH_LOCAL_TO_CLOUD", "PULL_CLOUD_TO_LOCAL"]
    link: ProjectSyncLinkState
    source_version: SyncProjectVersionReference
    target_version: SyncProjectVersionReference
    differences: tuple[ProjectSyncFieldDifference, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_direction_paths_and_conflict_state(self) -> Self:
        if self.direction == "PUSH_LOCAL_TO_CLOUD":
            endpoints_valid = (
                isinstance(self.source_version, LocalProjectVersionReference)
                and isinstance(self.target_version, CloudProjectVersionReference)
            )
        else:
            endpoints_valid = (
                isinstance(self.source_version, CloudProjectVersionReference)
                and isinstance(self.target_version, LocalProjectVersionReference)
            )
        if not endpoints_valid:
            raise ValueError("SCHEMA_INVALID:direction")
        field_paths = tuple(difference.field_path for difference in self.differences)
        if len(set(field_paths)) != len(field_paths):
            raise ValueError("SCHEMA_INVALID:differences")
        has_conflict = any(
            difference.kind == "CONFLICT" for difference in self.differences
        )
        if (
            has_conflict and self.link.conflict_state != "CONFLICTS_PENDING"
        ) or (not has_conflict and self.link.conflict_state != "CLEAN"):
            raise ValueError("SCHEMA_INVALID:conflictState")
        return self


class ProjectSyncConflictResolution(SyncDifferenceModel):
    field_path: str = Field(pattern=JSON_POINTER_PATTERN)
    choice: Literal["USE_SOURCE", "USE_TARGET"]
    resolved_by: UserReference
    resolved_at: str

    @model_validator(mode="before")
    @classmethod
    def validate_resolved_by_uuid_shape(cls, value: Any) -> Any:
        if isinstance(value, dict):
            resolved_by = value.get("resolvedBy")
            if isinstance(resolved_by, dict):
                for field in ("userId", "roleId"):
                    if field in resolved_by:
                        _validate_canonical_uuid(resolved_by[field])
        return value

    @field_validator("resolved_at", mode="before")
    @classmethod
    def validate_resolved_at(cls, value: object) -> str:
        return _validate_utc_timestamp(value, "resolvedAt")


class ProjectSyncResolutionSet(SyncDifferenceModel):
    contract_version: Literal["1.0.0"]
    difference_set_id: CanonicalUuid
    resolutions: tuple[ProjectSyncConflictResolution, ...] = Field(min_length=1)


def validate_project_sync_resolution_set(
    difference_set: ProjectSyncDifferenceSet,
    resolution_set: ProjectSyncResolutionSet,
) -> ProjectSyncResolutionSet:
    if resolution_set.difference_set_id != difference_set.difference_set_id:
        raise ValueError("SCHEMA_INVALID:differenceSetId")
    resolution_paths = tuple(
        resolution.field_path for resolution in resolution_set.resolutions
    )
    if len(set(resolution_paths)) != len(resolution_paths):
        raise ValueError("SCHEMA_INVALID:resolutions")
    conflict_paths = tuple(
        difference.field_path
        for difference in difference_set.differences
        if difference.kind == "CONFLICT"
    )
    if not conflict_paths or set(resolution_paths) != set(conflict_paths):
        raise ValueError("SCHEMA_INVALID:resolutions")
    return resolution_set
