from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ..catalog_core import ScopeType, SourceRef
from ..tou_period import CatalogValidationIssue


CATALOG_TYPES = ("proxy-tariff-rules", "geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs", "realtime-tariffs", "mechanism-prices", "province-carbon-references", "esg-market-references", "storage-revenue-references")
CATEGORY_TYPES = {
    "PROXY_TARIFF_RULE": "proxy-tariff-rules",
    "ADMIN_REGION": "geo-grid", "REGION_DEFAULT_PATH": "geo-grid", "GRID_AREA": "geo-grid",
    "REGION_GRID_BINDING": "geo-grid", "PRICE_AREA": "geo-grid",
    "REGION_PRICE_AREA_BINDING": "geo-grid", "REGION_RESOURCE_BINDING": "geo-grid",
    "TOU_PLAN": "tou-plans", "PROXY_TARIFF": "proxy-tariffs",
    "RETAIL_TOU_TARIFF": "retail-tou-tariffs",
    "REALTIME_TARIFF": "realtime-tariffs",
    "MECHANISM_PRICE": "mechanism-prices",
    "PROVINCE_CARBON_REFERENCE": "province-carbon-references",
    "ESG_MARKET_REFERENCE": "esg-market-references",
    "STORAGE_REVENUE_REFERENCE": "storage-revenue-references",
}


class RuntimeModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, serialize_by_alias=True, extra="forbid", frozen=True)


class CatalogDraftRequest(RuntimeModel):
    category_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    country_code: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    object_id: UUID | None
    scope_type: ScopeType
    owner_oem_id: UUID | None
    valid_from: str
    valid_to: str | None
    business_month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    business_end_month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    source_refs: tuple[SourceRef, ...] = Field(min_length=1)
    data: dict[str, Any]


class CatalogMonthRangeRequest(RuntimeModel):
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    month: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    scope_type: ScopeType
    owner_oem_id: UUID | None
    price_area_object_ids: tuple[UUID, ...] = ()
    dimensions: dict[str, tuple[Any, ...]] = Field(default_factory=dict)


class CatalogPolicyPublicationContext(RuntimeModel):
    """Optional intent/CAS input on the existing action, not stored catalog data."""
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    operation: Literal['NEW','CORRECTION']
    expected_source: dict[str, Any] | None


class CatalogMonthRangePreviewRequest(RuntimeModel):
    range: CatalogMonthRangeRequest
    operation: Literal["UPDATE", "DELETE", "STOP", "RESTORE"]
    patch: dict[str, Any] = Field(default_factory=dict)


class CatalogMonthRangeSaveRequest(RuntimeModel):
    range: CatalogMonthRangeRequest
    expected_fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")
    group_id: UUID | None = None
    patch: dict[str, Any] = Field(default_factory=dict)
    member_patches: dict[UUID, dict[str, Any]] | None = None


class CatalogGroupConfirmRequest(RuntimeModel):
    expected_fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")


class CatalogStopRequest(RuntimeModel):
    effective_month: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")


class CatalogMonthRangeConfirmRequest(CatalogGroupConfirmRequest):
    range: CatalogMonthRangeRequest


class CatalogMonthCreateRow(RuntimeModel):
    schema_version: Literal["1.0.0", "3.0.0", "4.0.0"]
    draft: CatalogDraftRequest


class CatalogMonthRangeCreateRequest(RuntimeModel):
    range: CatalogMonthRangeRequest
    rows: tuple[CatalogMonthCreateRow, ...] = Field(min_length=1)


class CatalogRuntimeError(Exception):
    def __init__(self, code: str, message: str, *, status_code: int = 422, issues: tuple[CatalogValidationIssue, ...] = ()) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.issues = issues
