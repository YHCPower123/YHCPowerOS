from __future__ import annotations

from enum import Enum
from decimal import Decimal, InvalidOperation
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel


class ImportModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, serialize_by_alias=True, extra="forbid", frozen=True)


class Classification(str, Enum):
    VERIFIED_PUBLISHABLE = "VERIFIED_PUBLISHABLE"
    PENDING_REVIEW = "PENDING_REVIEW"
    MISSING = "MISSING"


class IssueSeverity(str, Enum):
    BLOCK = "BLOCK"
    WARNING = "WARNING"
    INFO = "INFO"


class ImportIssue(ImportModel):
    severity: IssueSeverity
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    field_path: str = Field(pattern=r"^/")


class ImportCandidateInput(ImportModel):
    candidate_id: UUID
    target_catalog_type: Literal["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"]
    target_category_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    source_asset_id: str = Field(min_length=1)
    source_locator: str = Field(min_length=1)
    source_version: str = Field(min_length=1)
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    source_record_key: str = Field(min_length=1)
    province_code: str | None
    grid_area_code: str | None
    classification: Classification
    raw_payload: dict[str, Any]
    mapped_payload: dict[str, Any] | None
    conflict_group: str | None
    blocker_codes: tuple[str, ...]
    issues: tuple[ImportIssue, ...]


class ImportBatchApplyRequest(ImportModel):
    batch_id: UUID
    source_manifest_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    importer_version: str = Field(min_length=1)
    summary: dict[str, Any]
    candidates: tuple[ImportCandidateInput, ...] = Field(min_length=1)


class RollbackRequest(ImportModel):
    reason: str = Field(min_length=1)


class TouTier(str, Enum):
    SHARP = "SHARP"
    PEAK = "PEAK"
    FLAT = "FLAT"
    VALLEY = "VALLEY"
    DEEP_VALLEY = "DEEP_VALLEY"


class TouIntervalDraft(ImportModel):
    month: int = Field(ge=1, le=12)
    day_type_code: str = Field(min_length=1)
    start_minute: int = Field(ge=0, le=1439)
    end_minute: int = Field(ge=1, le=1440)
    tier_code: TouTier
    order: int = Field(ge=1)
    condition: str | None = None

    @model_validator(mode="after")
    def validate_window(self):
        if self.start_minute >= self.end_minute:
            raise ValueError("startMinute must be before endMinute")
        return self


class TouMatrixReviewDraft(ImportModel):
    catalog_type: Literal["tou-plans"]
    schedule_representation: Literal["MONTH_HOUR_12X24"]
    province_code: str = Field(min_length=1)
    grid_area_code: str | None
    price_area_object_id: UUID | None = None
    effective_from: str | None
    effective_to: str | None
    applicable_cities: tuple[str, ...]
    applicable_user_categories: tuple[str, ...]
    applicable_user_types: tuple[str, ...]
    months: tuple[tuple[TouTier | None, ...], ...]

    @field_validator("months")
    @classmethod
    def validate_matrix(cls, value: tuple[tuple[TouTier | None, ...], ...]):
        if len(value) != 12 or any(len(month) != 24 for month in value):
            raise ValueError("months must be an exact 12 by 24 matrix")
        return value


class TouIntervalReviewDraft(ImportModel):
    catalog_type: Literal["tou-plans"]
    schedule_representation: Literal["MINUTE_INTERVALS"]
    province_code: str = Field(min_length=1)
    grid_area_code: str | None
    price_area_object_id: UUID | None = None
    effective_from: str | None
    effective_to: str | None
    applicable_cities: tuple[str, ...]
    applicable_user_categories: tuple[str, ...]
    applicable_user_types: tuple[str, ...]
    periods: tuple[TouIntervalDraft, ...]


class TariffTierPrices(ImportModel):
    sharp: str | None
    peak: str | None
    flat: str | None
    valley: str | None
    deep_valley: str | None

    @field_validator("sharp", "peak", "flat", "valley", "deep_valley")
    @classmethod
    def validate_nonnegative_decimal(cls, value: str | None):
        if value is None:
            return value
        try:
            parsed = Decimal(value)
        except InvalidOperation as error:
            raise ValueError("price must be a decimal string") from error
        if not parsed.is_finite() or parsed < 0:
            raise ValueError("price must be a finite nonnegative decimal string")
        return value


class TariffReviewRow(ImportModel):
    row_key: str = Field(min_length=1)
    city: str | None = Field(default=None, min_length=1)
    grid_zone: str | None = Field(default=None, min_length=1)
    price_area_object_id: UUID | None = None
    billing_period: str | None = Field(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    user_category: str | None = Field(default=None, min_length=1)
    user_type: str | None = Field(default=None, min_length=1)
    voltage_level: str | None = Field(default=None, min_length=1)
    billing_mode: str | None = Field(default=None, min_length=1)
    capacity_band: str | None = Field(default=None, min_length=1, pattern=r"\S")
    prices_cny_per_kwh: TariffTierPrices
    capacity_price_cny_per_kva_month: str | None
    demand_price_cny_per_kw_month: str | None
    components_cny_per_kwh: dict[str, str | None]
    tax_included: bool = True
    price_component: str | None = Field(default=None, min_length=1, pattern=r"\S")
    data_status: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_level: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_name: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_url: str | None = Field(default=None, min_length=1, pattern=r"\S")
    publish_date: str | None = Field(default=None, min_length=1, pattern=r"\S")
    collect_date: str | None = Field(default=None, min_length=1, pattern=r"\S")

    @field_validator("tax_included", mode="before")
    @classmethod
    def default_tax_included(cls, value: bool | None):
        return True if value is None else value

    @field_validator("capacity_price_cny_per_kva_month", "demand_price_cny_per_kw_month")
    @classmethod
    def validate_capacity_decimal(cls, value: str | None):
        return TariffTierPrices.validate_nonnegative_decimal(value)

    @field_validator("components_cny_per_kwh")
    @classmethod
    def validate_components(cls, value: dict[str, str | None]):
        for component in value.values():
            if component is None:
                continue
            try:
                parsed = Decimal(component)
            except InvalidOperation as error:
                raise ValueError("tariff component must be a decimal string") from error
            if not parsed.is_finite():
                raise ValueError("tariff component must be a finite decimal string")
        return value


class TariffReviewDraft(ImportModel):
    catalog_type: Literal["proxy-tariffs"]
    province_code: str = Field(min_length=1)
    grid_area_code: str | None
    price_area_object_id: UUID | None = None
    effective_from: str | None
    effective_to: str | None
    rows: tuple[TariffReviewRow, ...]


class GeoReviewDraft(ImportModel):
    catalog_type: Literal["geo-grid"]
    region_code: str = Field(min_length=1)
    display_name: str
    level: Literal["COUNTRY", "PROVINCE", "CITY", "COUNTY"]
    parent_region_code: str | None
    active: bool


class SaveReviewDraftRequest(ImportModel):
    base_candidate_revision: int = Field(ge=1)
    expected_draft_revision: int = Field(ge=0)
    draft_payload: dict[str, Any]
    review_note: str | None = Field(default=None, max_length=2000)

    @field_validator("draft_payload")
    @classmethod
    def validate_draft_payload(cls, value: dict[str, Any]):
        catalog_type = value.get("catalogType")
        if catalog_type == "tou-plans":
            representation = value.get("scheduleRepresentation")
            model = TouMatrixReviewDraft if representation == "MONTH_HOUR_12X24" else TouIntervalReviewDraft
        elif catalog_type == "proxy-tariffs":
            model = TariffReviewDraft
        elif catalog_type == "geo-grid":
            model = GeoReviewDraft
        else:
            raise ValueError("review draft catalogType is not supported")
        return model.model_validate(value).model_dump(by_alias=True, mode="json")


class PublishReviewCandidateRequest(ImportModel):
    candidate_revision: int = Field(ge=1)
    draft_revision: int | None = Field(default=None, ge=1)
    validation_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class CandidateCapabilities(ImportModel):
    can_edit_draft: bool
    can_publish: bool


class CatalogImportCandidateSummary(ImportModel):
    candidate_id: UUID
    target_catalog_type: Literal["geo-grid", "tou-plans", "proxy-tariffs"]
    target_category_code: str
    region_code: str
    region_display_name: str
    province_code: str | None
    grid_area_code: str | None
    classification: Classification
    candidate_status: Literal["ACTIVE", "INVALIDATED"]
    review_state: Literal["SOURCE_CANDIDATE", "DRAFT_PENDING", "PUBLISHED"]
    highest_issue_severity: IssueSeverity | None
    source_version: str
    candidate_revision: int = Field(ge=1)
    draft_revision: int | None = Field(default=None, ge=1)
    scope_label: str
    capabilities: CandidateCapabilities


class CatalogImportSummary(ImportModel):
    candidate_count: int = Field(ge=0)
    classification_counts: dict[str, int]
    catalog_type_counts: dict[str, int]
    issue_severity_counts: dict[str, int]
    review_state_counts: dict[str, int] = Field(default_factory=dict)
    province_code_counts: dict[str, int]


class CatalogImportCandidatePage(ImportModel):
    items: tuple[CatalogImportCandidateSummary, ...]
    total: int = Field(ge=0)
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=100)
    summary: CatalogImportSummary
    list_generation: str = Field(min_length=1)
    selected_region: dict[str, Any] | None = None
