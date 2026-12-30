from __future__ import annotations

from decimal import Decimal
from typing import Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from .catalog_core import CatalogReleaseEnvelope
from .tou_period import CatalogBoundaryModel, CatalogValidationIssue, TierCode, TouPlanReleaseRecord, TouPlanReleaseRecordV2, TouPlanReleaseRecordV3


class ProxyTariffRate(CatalogBoundaryModel):
    tier_code: TierCode
    energy_price: Decimal = Field(ge=0)


class ProxyTariffRateV3(CatalogBoundaryModel):
    tier_code: TierCode
    energy_price: Decimal = Field(allow_inf_nan=False)


class ProxyTariffData(CatalogBoundaryModel):
    region_release_id: UUID
    grid_area_release_id: UUID | None
    user_category_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    voltage_level_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    billing_period: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    tou_plan_release_id: UUID
    currency: Literal["CNY"]
    energy_unit: Literal["CNY/kWh"]
    tax_included: bool
    rates: tuple[ProxyTariffRate, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_unique_tiers(self) -> Self:
        if len({rate.tier_code for rate in self.rates}) != len(self.rates):
            raise ValueError("SCHEMA_INVALID:duplicateTierCode")
        return self


class ProxyTariffReleaseRecord(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: ProxyTariffData

    @model_validator(mode="after")
    def validate_category(self) -> Self:
        if self.release.category_code != "PROXY_TARIFF" or self.release.schema_version != "1.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


class ProxyTariffComponent(CatalogBoundaryModel):
    component_code: str = Field(min_length=1, pattern=r"\S")
    energy_price: Decimal


class ProxyTariffDataV2(CatalogBoundaryModel):
    region_release_id: UUID
    grid_area_release_id: UUID | None
    city: str | None = Field(default=None, min_length=1, pattern=r"\S")
    grid_zone: str | None = Field(default=None, min_length=1, pattern=r"\S")
    user_category: str | None = Field(default=None, min_length=1, pattern=r"\S")
    user_type: str | None = Field(default=None, min_length=1, pattern=r"\S")
    voltage_level: str | None = Field(default=None, min_length=1, pattern=r"\S")
    billing_mode: str | None = Field(default=None, min_length=1, pattern=r"\S")
    capacity_band: str | None = Field(default=None, min_length=1, pattern=r"\S")
    billing_period: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    tou_plan_release_id: UUID | None
    currency: Literal["CNY"]
    energy_unit: Literal["CNY/kWh"]
    tax_included: bool
    rates: tuple[ProxyTariffRate, ...]
    capacity_price_cny_per_kva_month: Decimal | None = Field(ge=0)
    demand_price_cny_per_kw_month: Decimal | None = Field(ge=0)
    components: tuple[ProxyTariffComponent, ...]
    price_component: str | None = Field(default=None, min_length=1, pattern=r"\S")
    data_status: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_level: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_name: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_url: str | None = Field(default=None, min_length=1, pattern=r"\S")
    publish_date: str | None = Field(default=None, min_length=1, pattern=r"\S")
    collect_date: str | None = Field(default=None, min_length=1, pattern=r"\S")

    @model_validator(mode="after")
    def validate_unique_prices(self) -> Self:
        if len({rate.tier_code for rate in self.rates}) != len(self.rates):
            raise ValueError("SCHEMA_INVALID:duplicateTierCode")
        if len({component.component_code for component in self.components}) != len(self.components):
            raise ValueError("SCHEMA_INVALID:duplicateComponentCode")
        return self


class ProxyTariffReleaseRecordV2(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: ProxyTariffDataV2

    @model_validator(mode="after")
    def validate_contract(self) -> Self:
        if self.release.category_code != "PROXY_TARIFF" or self.release.schema_version != "2.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


class ProxyTariffDataV3(CatalogBoundaryModel):
    price_area_object_id: UUID
    price_area_release_id: UUID
    city: str | None = Field(default=None, min_length=1, pattern=r"\S")
    grid_zone: str | None = Field(default=None, min_length=1, pattern=r"\S")
    user_category: str | None = Field(default=None, min_length=1, pattern=r"\S")
    user_type: str | None = Field(default=None, min_length=1, pattern=r"\S")
    voltage_level: str | None = Field(default=None, min_length=1, pattern=r"\S")
    billing_mode: str | None = Field(default=None, min_length=1, pattern=r"\S")
    capacity_band: str | None = Field(default=None, min_length=1, pattern=r"\S")
    billing_period: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    tou_plan_release_id: UUID | None
    currency: Literal["CNY"]
    energy_unit: Literal["CNY/kWh"]
    tax_included: bool
    rates: tuple[ProxyTariffRateV3, ...]
    capacity_price_cny_per_kva_month: Decimal | None = Field(ge=0)
    demand_price_cny_per_kw_month: Decimal | None = Field(ge=0)
    components: tuple[ProxyTariffComponent, ...]
    pending_component_codes: tuple[str, ...] = ()
    price_component: str | None = Field(default=None, min_length=1, pattern=r"\S")
    data_status: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_level: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_name: str | None = Field(default=None, min_length=1, pattern=r"\S")
    source_url: str | None = Field(default=None, min_length=1, pattern=r"\S")
    publish_date: str | None = Field(default=None, min_length=1, pattern=r"\S")
    collect_date: str | None = Field(default=None, min_length=1, pattern=r"\S")

    @model_validator(mode="after")
    def validate_unique_prices(self) -> Self:
        if len({rate.tier_code for rate in self.rates}) != len(self.rates):
            raise ValueError("SCHEMA_INVALID:duplicateTierCode")
        if len({component.component_code for component in self.components}) != len(self.components):
            raise ValueError("SCHEMA_INVALID:duplicateComponentCode")
        if len(set(self.pending_component_codes)) != len(self.pending_component_codes) or any(
            not code.strip() for code in self.pending_component_codes
        ):
            raise ValueError("SCHEMA_INVALID:pendingComponentCodes")
        if set(self.pending_component_codes) & {component.component_code for component in self.components}:
            raise ValueError("SCHEMA_INVALID:pendingComponentAlreadyPriced")
        return self


class ProxyTariffReleaseRecordV3(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: ProxyTariffDataV3

    @model_validator(mode="after")
    def validate_contract(self) -> Self:
        if self.release.category_code != "PROXY_TARIFF" or self.release.schema_version != "3.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        return self


def validate_proxy_tariff(tariff: ProxyTariffReleaseRecord | ProxyTariffReleaseRecordV2 | ProxyTariffReleaseRecordV3, tou: TouPlanReleaseRecord | TouPlanReleaseRecordV2 | TouPlanReleaseRecordV3 | None) -> tuple[CatalogValidationIssue, ...]:
    is_partial = isinstance(tariff, (ProxyTariffReleaseRecordV2, ProxyTariffReleaseRecordV3))
    if tou is None or tariff.data.tou_plan_release_id != tou.release.release_id:
        severity = "WARNING" if is_partial else "BLOCK"
        missing_link = CatalogValidationIssue(severity=severity, code="TOU_RELEASE_NOT_LINKED" if is_partial else "TOU_RELEASE_NOT_FOUND", message="No exact TOU release is linked; the published tariff remains available as partial catalog data." if is_partial else "The exact referenced TOU release is unavailable.", fieldPath="/data/touPlanReleaseId")
        if not is_partial:
            return (missing_link,)
        issues = [missing_link]
        missing_dimensions = [name for name in ("city", "grid_zone", "user_category", "user_type", "voltage_level", "billing_mode", "billing_period") if getattr(tariff.data, name) is None]
        for name in missing_dimensions:
            field = "".join([name.split("_")[0], *(part.title() for part in name.split("_")[1:])])
            issues.append(CatalogValidationIssue(severity="WARNING", code="TARIFF_DIMENSION_UNSPECIFIED", message=f"{field} is not supplied in this published partial tariff.", fieldPath=f"/data/{field}"))
        if not tariff.data.rates:
            issues.append(CatalogValidationIssue(severity="WARNING", code="TARIFF_RATE_NOT_PROVIDED", message="No energy-price tier is supplied in this published partial tariff.", fieldPath="/data/rates"))
        return tuple(issues)
    issues: list[CatalogValidationIssue] = []
    scope_mismatch = tariff.release.scope_type != tou.release.scope_type or tariff.release.owner_oem_id != tou.release.owner_oem_id
    if isinstance(tariff, ProxyTariffReleaseRecord) and isinstance(tou, TouPlanReleaseRecord):
        scope_mismatch = scope_mismatch or tariff.data.region_release_id != tou.data.region_release_id or tariff.data.grid_area_release_id != tou.data.grid_area_release_id or tariff.data.user_category_code != tou.data.user_category_code or tariff.data.voltage_level_code != tou.data.voltage_level_code
    elif isinstance(tariff, ProxyTariffReleaseRecordV2) and isinstance(tou, TouPlanReleaseRecordV2):
        scope_mismatch = scope_mismatch or tariff.data.region_release_id != tou.data.region_release_id or tariff.data.grid_area_release_id != tou.data.grid_area_release_id or tariff.data.user_category not in tou.data.applicable_user_categories or tariff.data.user_type not in tou.data.applicable_user_types
    elif isinstance(tariff, ProxyTariffReleaseRecordV3) and isinstance(tou, TouPlanReleaseRecordV3):
        scope_mismatch = scope_mismatch or tariff.data.price_area_object_id != tou.data.price_area_object_id or tariff.data.user_category not in tou.data.applicable_user_categories or tariff.data.user_type not in tou.data.applicable_user_types
    else:
        scope_mismatch = True
    severity = "WARNING" if is_partial else "BLOCK"
    if scope_mismatch:
        issues.append(CatalogValidationIssue(severity=severity, code="CATALOG_SCOPE_MISMATCH", message="Tariff and TOU applicability do not match.", fieldPath="/data/touPlanReleaseId"))
    if is_partial:
        missing_dimensions = [name for name in ("city", "grid_zone", "user_category", "user_type", "voltage_level", "billing_mode", "billing_period") if getattr(tariff.data, name) is None]
        for name in missing_dimensions:
            field = "".join([name.split("_")[0], *(part.title() for part in name.split("_")[1:])])
            issues.append(CatalogValidationIssue(severity="WARNING", code="TARIFF_DIMENSION_UNSPECIFIED", message=f"{field} is not supplied in this published partial tariff.", fieldPath=f"/data/{field}"))
        if not tariff.data.rates:
            issues.append(CatalogValidationIssue(severity="WARNING", code="TARIFF_RATE_NOT_PROVIDED", message="No energy-price tier is supplied in this published partial tariff.", fieldPath="/data/rates"))
    if tariff.data.billing_period is None:
        return tuple(issues)
    month = int(tariff.data.billing_period[5:])
    required = {period.tier_code for period in tou.data.periods if period.month == month}
    if not required:
        issues.append(CatalogValidationIssue(severity=severity, code="TOU_BILLING_MONTH_UNCOVERED", message="Referenced TOU has no periods for the tariff billing month.", fieldPath="/data/billingPeriod"))
    available = {rate.tier_code for rate in tariff.data.rates}
    for tier in sorted(required - available):
        issues.append(CatalogValidationIssue(severity=severity, code="TARIFF_RATE_MISSING", message=f"Missing rate for {tier}.", fieldPath="/data/rates"))
    return tuple(issues)
