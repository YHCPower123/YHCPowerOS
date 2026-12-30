"""Small calculation rules that business staff maintain. Numbers only, never formulas."""
from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

from ..account_access.models import AccountAccessRule
from ..device_templates.models import KEY as DEVICE_TEMPLATES, DeviceTemplateRule
from ..models3d.models import MODELS, SCENES_KEY, TWINS, VISUAL, ModelLibraryRule, SceneRule, TwinRule, VisualRule

Number = Annotated[str, Field(strict=True, pattern=r"^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,4})?$")]
Tiers = Annotated[list[Number], Field(min_length=1, max_length=60)]
RegionCode = Annotated[str, Field(strict=True, pattern=r"^[A-Z]{2}_[A-Z]_[0-9]{2,12}$")]
RuleKey = Literal["GRID_CAPACITY", "REGION_DATA", "ACCOUNT_ACCESS", "MODELS_3D", "SCENES_3D", "VISUAL_3D", "TWINS_3D",
                  "DEVICE_TEMPLATES"]


class CalculationRuleError(Exception):
    def __init__(self, code: str, status: int = 409):
        super().__init__(code)
        self.code = code
        self.status = status


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def check_sizes(tiers: list[str], step: str) -> None:
    values = [Decimal(value) for value in tiers]
    if values[0] <= 0 or any(b <= a for a, b in zip(values, values[1:])):
        raise ValueError("档位必须大于 0，并从小到大排列，不能重复")
    if Decimal(step) <= 0:
        raise ValueError("超出最大档位后的递增值必须大于 0")


class RatedRule(Strict):
    enabled: StrictBool
    safetyRatio: Number

    @model_validator(mode="after")
    def ratio(self):
        if not 0 < Decimal(self.safetyRatio) <= 1:
            raise ValueError("安全比例必须大于 0，且不超过 100%")
        return self


class EnergyCapacityRule(RatedRule):
    """Size = yearly use (10,000 kWh) x factor, rounded up to a listed size."""
    factor: Number
    tiers: Tiers
    step: Number

    @model_validator(mode="after")
    def sizes(self):
        if Decimal(self.factor) <= 0:
            raise ValueError("系数必须大于 0")
        check_sizes(self.tiers, self.step)
        return self


class StationLine(Strict):
    """One grid voltage and the installed power it serves; the last line has no upper bound."""
    upperMw: Number | None
    upperIncluded: StrictBool
    voltageKv: Number
    alternativeVoltageKv: Number | None
    tiers: Tiers
    step: Number

    @model_validator(mode="after")
    def sizes(self):
        check_sizes(self.tiers, self.step)
        return self


class StationRule(RatedRule):
    """Size = installed power / safety ratio, rounded up to a size of that line."""
    lines: Annotated[list[StationLine], Field(min_length=1, max_length=10)]

    @model_validator(mode="after")
    def bounds(self):
        uppers = [line.upperMw for line in self.lines]
        if uppers[-1] is not None or None in uppers[:-1]:
            raise ValueError("只有最后一行可以不设装机上限")
        values = [Decimal(value) for value in uppers[:-1]]
        if any(value <= 0 for value in values) or any(b <= a for a, b in zip(values, values[1:])):
            raise ValueError("装机上限必须大于 0，并从小到大排列")
        return self


class GridCapacityRule(Strict):
    COMMERCIAL_INDUSTRIAL: EnergyCapacityRule
    RESIDENTIAL: EnergyCapacityRule
    UTILITY_SCALE: StationRule


class RegionDataRule(Strict):
    """Which county stands for a province or city when the data is kept per county."""
    weatherBasis: Literal["GOVERNMENT_SEAT"]
    seats: Annotated[dict[RegionCode, RegionCode], Field(max_length=2000)]


RULES: dict[str, type[Strict]] = {"GRID_CAPACITY": GridCapacityRule, "REGION_DATA": RegionDataRule,
                                "ACCOUNT_ACCESS": AccountAccessRule,
                                MODELS: ModelLibraryRule, SCENES_KEY: SceneRule, VISUAL: VisualRule, TWINS: TwinRule,
                                DEVICE_TEMPLATES: DeviceTemplateRule}


class SaveDraft(Strict):
    expectedRevision: Annotated[StrictInt, Field(ge=0)]
    content: dict


class Publish(Strict):
    expectedRevision: Annotated[StrictInt, Field(ge=1)]
    note: Annotated[str, Field(strict=True, max_length=500)] = ""


class Restore(Strict):
    expectedRevision: Annotated[StrictInt, Field(ge=1)]
    publishedRevision: Annotated[StrictInt, Field(ge=1)]


class DiscardDraft(Strict):
    expectedRevision: Annotated[StrictInt, Field(ge=1)]
