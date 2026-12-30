from __future__ import annotations

import re
from datetime import datetime
from enum import StrEnum
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


CATEGORY_CODE_PATTERN = r"^[A-Z][A-Z0-9_]{1,63}$"
LOWER_HEX_64_PATTERN = r"^[0-9a-f]{64}$"
RFC3339_UTC_PATTERN = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$"
)


class ScopeType(StrEnum):
    GLOBAL = "GLOBAL"
    OEM = "OEM"


class ReleaseStatus(StrEnum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    INACTIVE = "INACTIVE"


class CatalogErrorCode(StrEnum):
    SCHEMA_INVALID = "SCHEMA_INVALID"
    SCOPE_OWNER_MISMATCH = "SCOPE_OWNER_MISMATCH"
    VERSION_CONFLICT = "VERSION_CONFLICT"
    ILLEGAL_STATE_TRANSITION = "ILLEGAL_STATE_TRANSITION"
    PUBLISHED_RELEASE_IMMUTABLE = "PUBLISHED_RELEASE_IMMUTABLE"
    SOURCE_REQUIRED = "SOURCE_REQUIRED"
    NO_EFFECTIVE_RELEASE = "NO_EFFECTIVE_RELEASE"
    COVERAGE_INSUFFICIENT = "COVERAGE_INSUFFICIENT"
    AMBIGUOUS_MATCH = "AMBIGUOUS_MATCH"
    REGION_GRID_INCOMPATIBLE = "REGION_GRID_INCOMPATIBLE"
    CONTRACT_VERSION_INCOMPATIBLE = "CONTRACT_VERSION_INCOMPATIBLE"


class CatalogModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=True,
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


class SourceRef(CatalogModel):
    source_id: UUID = Field(alias="sourceId")
    source_type_code: str = Field(alias="sourceTypeCode", pattern=CATEGORY_CODE_PATTERN)
    locator: str = Field(min_length=1, pattern=r"\S")
    version: str | None = Field(default=None, min_length=1, pattern=r"\S")
    sha256: str | None = Field(default=None, pattern=LOWER_HEX_64_PATTERN)


class CatalogReleaseEnvelope(CatalogModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    category_code: str = Field(alias="categoryCode", pattern=CATEGORY_CODE_PATTERN)
    object_id: UUID = Field(alias="objectId")
    release_id: UUID = Field(alias="releaseId")
    version: int = Field(ge=1)
    scope_type: ScopeType = Field(alias="scopeType")
    owner_oem_id: UUID | None = Field(alias="ownerOemId")
    status: ReleaseStatus
    valid_from: str = Field(alias="validFrom")
    valid_to: str | None = Field(alias="validTo")
    business_month: str | None = Field(default=None, alias="businessMonth",
                                        pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$",
                                        exclude_if=lambda value: value is None)
    business_end_month: str | None = Field(default=None, alias="businessEndMonth",
        pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$", exclude_if=lambda value: value is None)
    stopped_from_month: str | None = Field(default=None, alias="stoppedFromMonth",
        pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$", exclude_if=lambda value: value is None)
    source_refs: tuple[SourceRef, ...] = Field(alias="sourceRefs", min_length=1)
    created_at: str = Field(alias="createdAt")
    created_by: UUID = Field(alias="createdBy")
    published_at: str | None = Field(alias="publishedAt")
    published_by: UUID | None = Field(alias="publishedBy")
    schema_version: Literal["1.0.0", "2.0.0", "3.0.0", "4.0.0"] = Field(alias="schemaVersion")

    @field_validator("valid_from", "created_at", mode="before")
    @classmethod
    def validate_required_timestamps(cls, value: object, info: object) -> str:
        return _validate_utc_timestamp(value, getattr(info, "field_name"))

    @field_validator("valid_to", "published_at", mode="before")
    @classmethod
    def validate_nullable_timestamps(
        cls,
        value: object,
        info: object,
    ) -> str | None:
        if value is None:
            return None
        return _validate_utc_timestamp(value, getattr(info, "field_name"))

    @model_validator(mode="after")
    def validate_release_invariants(self) -> Self:
        if (
            self.scope_type is ScopeType.GLOBAL
            and self.owner_oem_id is not None
        ) or (
            self.scope_type is ScopeType.OEM
            and self.owner_oem_id is None
        ):
            raise ValueError("SCOPE_OWNER_MISMATCH")
        if self.valid_to is not None:
            valid_from = datetime.fromisoformat(
                self.valid_from.removesuffix("Z") + "+00:00"
            )
            valid_to = datetime.fromisoformat(
                self.valid_to.removesuffix("Z") + "+00:00"
            )
            if valid_to <= valid_from:
                raise ValueError("SCHEMA_INVALID:validTo")
        if len(set(self.source_refs)) != len(self.source_refs):
            raise ValueError("SCHEMA_INVALID:sourceRefs")
        if self.status is ReleaseStatus.DRAFT:
            if self.published_at is not None or self.published_by is not None:
                raise ValueError("SCHEMA_INVALID:publicationAudit")
        elif self.published_at is None or self.published_by is None:
            raise ValueError("SCHEMA_INVALID:publicationAudit")
        return self


class CatalogErrorDetail(CatalogModel):
    code: str = Field(min_length=1, pattern=r"\S")
    message: str = Field(min_length=1, pattern=r"\S")
    field_path: str | None = Field(default=None, alias="fieldPath", pattern=r"^/")


class CatalogScopeContext(CatalogModel):
    scope_type: ScopeType = Field(alias="scopeType")
    owner_oem_id: UUID | None = Field(alias="ownerOemId")

    @model_validator(mode="after")
    def validate_scope_owner(self) -> Self:
        if (
            self.scope_type is ScopeType.GLOBAL
            and self.owner_oem_id is not None
        ) or (
            self.scope_type is ScopeType.OEM
            and self.owner_oem_id is None
        ):
            raise ValueError("SCOPE_OWNER_MISMATCH")
        return self


class CatalogCoverageContext(CatalogModel):
    requested_from: str | None = Field(alias="requestedFrom")
    requested_to: str | None = Field(alias="requestedTo")
    available_from: str | None = Field(alias="availableFrom")
    available_to: str | None = Field(alias="availableTo")

    @field_validator(
        "requested_from",
        "requested_to",
        "available_from",
        "available_to",
        mode="before",
    )
    @classmethod
    def validate_coverage_timestamps(
        cls,
        value: object,
        info: object,
    ) -> str | None:
        if value is None:
            return None
        return _validate_utc_timestamp(value, getattr(info, "field_name"))


class CatalogErrorResponse(CatalogModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    code: CatalogErrorCode
    message: str = Field(min_length=1, pattern=r"\S")
    category_code: str | None = Field(
        default=None,
        alias="categoryCode",
        pattern=CATEGORY_CODE_PATTERN,
    )
    field_path: str | None = Field(default=None, alias="fieldPath", pattern=r"^/")
    scope: CatalogScopeContext | None = None
    coverage: CatalogCoverageContext | None = None
    details: tuple[CatalogErrorDetail, ...]
    trace_id: UUID | None = Field(default=None, alias="traceId")


def validate_catalog_release_transition(
    previous: ReleaseStatus,
    next_status: ReleaseStatus,
) -> None:
    allowed = {
        ReleaseStatus.DRAFT: {ReleaseStatus.DRAFT, ReleaseStatus.PUBLISHED},
        ReleaseStatus.PUBLISHED: {
            ReleaseStatus.PUBLISHED,
            ReleaseStatus.INACTIVE,
        },
        ReleaseStatus.INACTIVE: {ReleaseStatus.INACTIVE},
    }
    if next_status not in allowed[previous]:
        raise ValueError(
            f"ILLEGAL_STATE_TRANSITION:{previous.value}->{next_status.value}"
        )
