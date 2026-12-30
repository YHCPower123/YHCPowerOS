"""Country-scoped retail TOU price, independent of proxy-purchase prices."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
import re
from typing import Literal, Self
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import Field, field_validator, model_validator

from .catalog_core import CatalogReleaseEnvelope
from .tou_period import CatalogBoundaryModel


class RetailTouRate(CatalogBoundaryModel):
    tier_code: Literal["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"]
    energy_price: Decimal = Field(ge=0, allow_inf_nan=False)

    @field_validator("energy_price", mode="before")
    @classmethod
    def require_exact_decimal_text(cls, value: object) -> str:
        if not isinstance(value, str) or re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value) is None:
            raise ValueError("SCHEMA_INVALID:energyPriceDecimalText")
        return value


class RetailTouTariffData(CatalogBoundaryModel):
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    price_area_object_id: UUID
    price_area_release_id: UUID
    billing_period: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    use_purpose: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    voltage_band: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    voltage_band_label: str = Field(min_length=1, max_length=128)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    energy_unit: str = Field(pattern=r"^[A-Z]{3}/kWh$")
    tax_included: bool
    rates: tuple[RetailTouRate, ...] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def validate_complete_tiers(self) -> Self:
        if len({rate.tier_code for rate in self.rates}) != len(self.rates):
            raise ValueError("SCHEMA_INVALID:retailTouTiers")
        if not self.voltage_band_label.strip():
            raise ValueError("SCHEMA_INVALID:voltageBandLabel")
        if self.energy_unit != f"{self.currency}/kWh":
            raise ValueError("SCHEMA_INVALID:currencyEnergyUnit")
        if self.billing_period.startswith("0000-") or self.billing_period == "9999-12":
            raise ValueError("SCHEMA_INVALID:billingPeriod")
        return self


class RetailTouTariffReleaseRecord(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: RetailTouTariffData

    @model_validator(mode="after")
    def validate_identity_and_month(self) -> Self:
        if self.release.category_code != "RETAIL_TOU_TARIFF" or self.release.schema_version != "1.0.0":
            raise ValueError("SCHEMA_INVALID:categoryOrSchemaVersion")
        if self.release.scope_type != "GLOBAL" or self.release.owner_oem_id is not None:
            raise ValueError("SCHEMA_INVALID:retailGlobalScopeOnly")
        if self.release.business_month is not None:
            year, month = map(int, self.data.billing_period.split("-"))
            end_month = f"{year + (month == 12):04d}-{(month % 12) + 1:02d}"
            if (self.release.business_month != self.data.billing_period or
                self.release.business_end_month != end_month):
                raise ValueError("SCHEMA_INVALID:retailTouBusinessMonthWindow")
            return self
        # Historical Vietnam records can still be decoded for pinned projects.
        # Current selection requires explicit month fields and never calls this
        # timestamp decoder to determine an applicable month.
        if self.data.country_code != "VN":
            raise ValueError("SCHEMA_INVALID:retailTouBusinessMonthRequired")
        self._validate_legacy_vietnam_window()
        return self

    def _validate_legacy_vietnam_window(self) -> None:
        zone = ZoneInfo("Asia/Ho_Chi_Minh")
        start = datetime.fromisoformat(self.release.valid_from.replace("Z", "+00:00"))
        end_raw = self.release.valid_to
        if end_raw is None:
            raise ValueError("SCHEMA_INVALID:retailTouMonthEnd")
        end = datetime.fromisoformat(end_raw.replace("Z", "+00:00"))
        year, month = map(int, self.data.billing_period.split("-"))
        local_start = datetime(year, month, 1, tzinfo=zone)
        local_end = datetime(year + (month == 12), (month % 12) + 1, 1, tzinfo=zone)
        if start.astimezone(timezone.utc) != local_start.astimezone(timezone.utc) or end.astimezone(timezone.utc) != local_end.astimezone(timezone.utc):
            raise ValueError("SCHEMA_INVALID:retailTouMonthWindow")
