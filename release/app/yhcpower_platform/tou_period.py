from __future__ import annotations

from collections import defaultdict
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

from .catalog_core import CatalogReleaseEnvelope

TierCode = Literal["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"]


class CatalogBoundaryModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, serialize_by_alias=True, extra="forbid", frozen=True)


class CatalogValidationIssue(CatalogBoundaryModel):
    severity: Literal["BLOCK", "WARNING", "INFO"]
    code: str
    message: str
    field_path: str


class TouPeriod(CatalogBoundaryModel):
    month: int = Field(ge=1, le=12)
    day_type_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    start_minute: int = Field(ge=0, le=1439)
    end_minute: int = Field(ge=1, le=1440)
    tier_code: TierCode
    order: int = Field(ge=1)

    @model_validator(mode="after")
    def validate_window(self) -> Self:
        if self.end_minute <= self.start_minute:
            raise ValueError("SCHEMA_INVALID:endMinute")
        return self


class TouPlanData(CatalogBoundaryModel):
    region_release_id: UUID
    grid_area_release_id: UUID | None
    display_name: str = Field(min_length=1, pattern=r"\S")
    user_category_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    voltage_level_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    periods: tuple[TouPeriod, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_period_order(self) -> Self:
        orders = [period.order for period in self.periods]
        if len(orders) != len(set(orders)):
            raise ValueError("SCHEMA_INVALID:periodOrder")
        return self


class TouPlanReleaseRecord(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: TouPlanData

    @model_validator(mode="after")
    def validate_category(self) -> Self:
        if self.release.category_code != "TOU_PLAN" or self.release.schema_version != "1.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


class TouPlanDataV2(CatalogBoundaryModel):
    region_release_id: UUID
    grid_area_release_id: UUID | None
    display_name: str = Field(min_length=1, pattern=r"\S")
    applicable_cities: tuple[str, ...]
    applicable_user_categories: tuple[str, ...]
    applicable_user_types: tuple[str, ...]
    periods: tuple[TouPeriod, ...]

    @model_validator(mode="after")
    def validate_unique_values(self) -> Self:
        dimensions = (self.applicable_cities, self.applicable_user_categories, self.applicable_user_types)
        if any(any(not value.strip() for value in values) or len(values) != len(set(values)) for values in dimensions):
            raise ValueError("SCHEMA_INVALID:applicability")
        orders = [period.order for period in self.periods]
        if len(orders) != len(set(orders)):
            raise ValueError("SCHEMA_INVALID:periodOrder")
        return self


class TouPlanReleaseRecordV2(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: TouPlanDataV2

    @model_validator(mode="after")
    def validate_contract(self) -> Self:
        if self.release.category_code != "TOU_PLAN" or self.release.schema_version != "2.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


class TouPlanDataV3(CatalogBoundaryModel):
    price_area_object_id: UUID
    price_area_release_id: UUID
    display_name: str = Field(min_length=1, pattern=r"\S")
    applicable_cities: tuple[str, ...]
    applicable_user_categories: tuple[str, ...]
    applicable_user_types: tuple[str, ...]
    periods: tuple[TouPeriod, ...]

    @model_validator(mode="after")
    def validate_unique_values(self) -> Self:
        dimensions = (self.applicable_cities, self.applicable_user_categories, self.applicable_user_types)
        if any(any(not value.strip() for value in values) or len(values) != len(set(values)) for values in dimensions):
            raise ValueError("SCHEMA_INVALID:applicability")
        orders = [period.order for period in self.periods]
        if len(orders) != len(set(orders)):
            raise ValueError("SCHEMA_INVALID:periodOrder")
        return self


class TouPlanReleaseRecordV3(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: TouPlanDataV3

    @model_validator(mode="after")
    def validate_contract(self) -> Self:
        if self.release.category_code != "TOU_PLAN" or self.release.schema_version != "3.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


class TouPlanDataV4(CatalogBoundaryModel):
    price_area_object_id: UUID
    price_area_release_id: UUID
    display_name: str = Field(min_length=1, pattern=r"\S")
    user_category: str = Field(min_length=1, pattern=r"\S")
    user_type: str = Field(min_length=1, pattern=r"\S")
    billing_mode: str = Field(min_length=1, pattern=r"\S")
    voltage_level: str = Field(min_length=1, pattern=r"\S")
    periods: tuple[TouPeriod, ...]

    @model_validator(mode="after")
    def validate_period_order(self) -> Self:
        exact_key = (self.user_category, self.user_type, self.billing_mode, self.voltage_level)
        if any(value != value.strip() for value in exact_key):
            raise ValueError("SCHEMA_INVALID:exactApplicabilityWhitespace")
        orders = [period.order for period in self.periods]
        if len(orders) != len(set(orders)):
            raise ValueError("SCHEMA_INVALID:periodOrder")
        return self


class TouPlanReleaseRecordV4(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: TouPlanDataV4

    @model_validator(mode="after")
    def validate_contract(self) -> Self:
        if self.release.category_code != "TOU_PLAN" or self.release.schema_version != "4.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


def validate_tou_plan(record: TouPlanReleaseRecord | TouPlanReleaseRecordV2 | TouPlanReleaseRecordV3 | TouPlanReleaseRecordV4) -> tuple[CatalogValidationIssue, ...]:
    issues: list[CatalogValidationIssue] = []
    if isinstance(record, (TouPlanReleaseRecordV2, TouPlanReleaseRecordV3, TouPlanReleaseRecordV4)):
        if not record.data.periods:
            issues.append(CatalogValidationIssue(severity="WARNING", code="TOU_PERIOD_NOT_PROVIDED", message="The administrator published an explicit empty TOU table.", fieldPath="/data/periods"))
        if isinstance(record, (TouPlanReleaseRecordV2, TouPlanReleaseRecordV3)) and (not record.data.applicable_cities or not record.data.applicable_user_categories or not record.data.applicable_user_types):
            issues.append(CatalogValidationIssue(severity="WARNING", code="TOU_APPLICABILITY_UNSPECIFIED", message="One or more TOU applicability dimensions were published empty.", fieldPath="/data"))
    if len({p.month for p in record.data.periods}) < 12:
        issues.append(CatalogValidationIssue(severity="WARNING", code="TOU_MONTH_COVERAGE_PARTIAL", message="TOU plan covers fewer than twelve months.", fieldPath="/data/periods"))
    groups: dict[tuple[int, str], list[TouPeriod]] = defaultdict(list)
    for period in record.data.periods:
        groups[(period.month, period.day_type_code)].append(period)
    for periods in groups.values():
        cursor = 0
        for period in sorted(periods, key=lambda item: (item.start_minute, item.order)):
            if period.start_minute < cursor:
                issues.append(CatalogValidationIssue(severity="WARNING" if isinstance(record, (TouPlanReleaseRecordV3, TouPlanReleaseRecordV4)) else "BLOCK", code="TOU_PERIOD_OVERLAP", message="TOU periods overlap for the same month and day type; the submitted intervals remain unchanged.", fieldPath="/data/periods"))
            if period.start_minute > cursor:
                issues.append(CatalogValidationIssue(severity="WARNING", code="TOU_PERIOD_GAP", message="TOU periods do not cover the full day.", fieldPath="/data/periods"))
            cursor = max(cursor, period.end_minute)
        if cursor < 1440:
            issues.append(CatalogValidationIssue(severity="WARNING", code="TOU_PERIOD_GAP", message="TOU periods do not cover the full day.", fieldPath="/data/periods"))
    return tuple(issues)
