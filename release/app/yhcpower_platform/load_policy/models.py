from __future__ import annotations

import re
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt, StrictStr, Field, ValidationInfo, field_validator, model_validator, model_serializer


class LoadPolicyError(Exception):
    def __init__(self, code: str, status: int = 409):
        self.code, self.status = code, status
        super().__init__(code)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


def decimal_value(value: str) -> Decimal:
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,6})?", value):
        raise ValueError("Plain decimal string with at most six decimal places required")
    return Decimal(value)


class RatioRange(StrictModel):
    low: StrictStr
    high: StrictStr

    @field_validator("low", "high")
    @classmethod
    def plain_decimal(cls, value):
        decimal_value(value)
        return value

    @model_validator(mode="after")
    def ordered(self):
        if decimal_value(self.low) > decimal_value(self.high):
            raise ValueError("Ordered range required")
        return self


class PolicyConfig(StrictModel):
    loadAlgorithmVersion: Literal["5.0.0"]
    initializationAlgorithm: Literal["SHA256_TRIANGLE_V1"]
    distribution: Literal["SYMMETRIC_TRIANGLE"]
    ratioDecimalPlaces: StrictInt
    afternoon: RatioRange
    evening: RatioRange
    night: RatioRange
    monthly: RatioRange | None = None

    @model_serializer(mode="wrap")
    def retain_saved_shape(self, handler):
        value = handler(self)
        if self.monthly is None:
            value.pop("monthly", None)
        return value

    @model_validator(mode="after")
    def supported_configuration(self):
        if self.ratioDecimalPlaces != 6:
            raise ValueError("Unsupported precision")
        if self.monthly is not None and decimal_value(self.monthly.low) <= 0:
            raise ValueError("Month weights must remain positive")
        return self


class ProductionSchedule(StrictModel):
    normalDailyVariation: StrictStr
    normalHourlyVariation: StrictStr
    holidayDailyVariation: StrictStr
    holidayHourlyVariation: StrictStr
    nonProductionLoadRatio: StrictStr

    @field_validator("*")
    @classmethod
    def permitted_ratio(cls, value, info):
        upper = Decimal("1") if info.field_name == "nonProductionLoadRatio" else Decimal("0.5")
        if not Decimal("0") <= decimal_value(value) <= upper:
            raise ValueError("Ratio outside supported bounds")
        return value


class MonthlyProfile(StrictModel):
    profileId: Literal['NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1']
    baseRatiosPercent: Annotated[list[Annotated[StrictStr, Field(max_length=64)]], Field(min_length=12, max_length=12)]
    newProjectRandomAmplitudePercent: Annotated[list[Annotated[StrictStr, Field(max_length=64)]], Field(min_length=12, max_length=12)] | None = None

    @field_validator('newProjectRandomAmplitudePercent', mode='before')
    @classmethod
    def explicit_amplitudes_not_null(cls, value):
        if value is None:
            raise ValueError('Explicit monthly amplitudes must contain twelve values')
        return value

    @field_validator('newProjectRandomAmplitudePercent')
    @classmethod
    def nonnegative_monthly_amplitudes(cls, values):
        if values is not None:
            for value in values:
                decimal_value(value)
        return values

    @model_serializer(mode='wrap')
    def preserve_legacy_amplitude_absence(self, handler):
        value=handler(self)
        if self.newProjectRandomAmplitudePercent is None:
            value.pop('newProjectRandomAmplitudePercent', None)
        return value

    @field_validator('baseRatiosPercent')
    @classmethod
    def positive_calendar_weights(cls, values):
        if any(decimal_value(value) <= 0 for value in values):
            raise ValueError('Positive monthly weights required')
        return values



class HolidayGroup(StrictModel):
    id: Annotated[StrictStr, Field(min_length=1)]
    name: Annotated[StrictStr, Field(min_length=1)]
    year: StrictInt
    startDate: StrictStr
    endDate: StrictStr
    dates: Annotated[list[StrictStr], Field(min_length=1)]


class CalendarYear(StrictModel):
    year: Annotated[StrictInt, Field(ge=1, le=9999)]
    sourceKind: Literal["MANUAL", "SIMULATED"] | None = None
    documentNumber: StrictStr
    publishedDate: StrictStr | None
    sourceUrl: Annotated[StrictStr, Field(pattern=r"^https://\S+$")] | None
    evidenceUrl: Annotated[StrictStr, Field(pattern=r"^https://\S+$")] | None
    coverageStatus: Literal["COMPLETE"]
    holidays: list[StrictStr]
    adjustedWorkdays: list[StrictStr]
    holidayGroups: list[HolidayGroup]

    @field_validator("sourceKind", mode="before")
    @classmethod
    def manual_kind_not_null(cls, value):
        if value is None:
            raise ValueError("A present sourceKind must be MANUAL")
        return value

    @model_serializer(mode="wrap")
    def preserve_imported_shape(self, handler):
        value=handler(self)
        if self.sourceKind is None:
            value.pop("sourceKind",None)
        return value

    @model_validator(mode="after")
    def consistent_dates(self):
        from datetime import date
        def parsed(value):
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
                raise ValueError("ISO calendar date required")
            return date.fromisoformat(value)
        if self.sourceKind is None and (not self.documentNumber or self.publishedDate is None or self.sourceUrl is None or self.evidenceUrl is None):
            raise ValueError("Imported source reference required")
        if self.publishedDate is not None:
            parsed(self.publishedDate)
        for values in (self.holidays, self.adjustedWorkdays):
            if len(values) != len(set(values)) or any(parsed(v).year != self.year for v in values):
                raise ValueError("Unique dates in the source year required")
        if set(self.holidays) & set(self.adjustedWorkdays):
            raise ValueError("Holiday/workday conflict")
        groups=set(); ids=set()
        for group in self.holidayGroups:
            if (group.year != self.year or group.id in ids or len(group.dates) != len(set(group.dates))):
                raise ValueError("Invalid holiday group identity")
            ids.add(group.id)
            if any(parsed(v).year != self.year for v in group.dates):
                raise ValueError("Group date outside source year")
            if group.startDate != min(group.dates) or group.endDate != max(group.dates):
                raise ValueError("Group bounds differ from its dates")
            if groups & set(group.dates):
                raise ValueError("Overlapping holiday groups")
            groups.update(group.dates)
        if groups != set(self.holidays):
            raise ValueError("Groups must cover the explicit holidays exactly")
        return self


class ProductionCalendar(StrictModel):
    countryCode: Annotated[StrictStr, Field(pattern=r"^[A-Z]{2}$")]
    calendarVersion: Annotated[StrictStr, Field(min_length=1)]
    years: Annotated[list[CalendarYear], Field(min_length=1)]

    @model_validator(mode="after")
    def source_years(self):
        if len({row.year for row in self.years}) != len(self.years):
            raise ValueError("Unique source years required")
        if self.calendarVersion == "CN_PUBLIC_HOLIDAYS_2025_2026_V1" and (self.countryCode != "CN" or {row.year for row in self.years} != {2025,2026}):
            raise ValueError("Original CN source identity differs")
        for row in self.years:
            if row.sourceKind == "MANUAL" and self.calendarVersion != "USER_PRODUCTION_CALENDAR_V1":
                raise ValueError("A maintained calendar cannot claim an unchanged source identity")
            if row.sourceKind == 'SIMULATED' and (self.calendarVersion not in ('SIMULATED_CN_FIXED_V1','USER_PRODUCTION_CALENDAR_V1') or self.countryCode!='CN' or row.documentNumber or any(v is not None for v in (row.publishedDate,row.sourceUrl,row.evidenceUrl))):
                raise ValueError('Simulated calendar cannot claim official provenance')
            if any(not group.id.startswith(f"{self.countryCode}-{row.year}-") for group in row.holidayGroups):
                raise ValueError("Holiday group country differs")
        return self


class ShiftWindow(StrictModel):
    id: Literal["morning", "afternoon", "evening", "night"]
    enabled: StrictBool
    startHour: Annotated[StrictInt, Field(ge=0, le=24)]
    endHour: Annotated[StrictInt, Field(ge=0, le=24)]
    baseLoadRatioPercent: Annotated[StrictStr, Field(max_length=64)] | None = None
    newProjectRandomAmplitudePercent: Annotated[StrictStr, Field(max_length=64)] | None = None

    @field_validator('baseLoadRatioPercent','newProjectRandomAmplitudePercent',mode='before')
    @classmethod
    def explicit_percentage_not_null(cls,value):
        if value is None:
            raise ValueError('Explicit shift percentages cannot be null')
        return value

    @field_validator('baseLoadRatioPercent','newProjectRandomAmplitudePercent')
    @classmethod
    def plain_shift_percentage(cls,value):
        if value is not None:
            decimal_value(value)
        return value

    @model_serializer(mode='wrap')
    def retain_legacy_shift_shape(self,handler):
        value=handler(self)
        for key in ('baseLoadRatioPercent','newProjectRandomAmplitudePercent'):
            if getattr(self,key) is None:
                value.pop(key,None)
        return value

    @model_validator(mode="after")
    def interval(self):
        if (self.baseLoadRatioPercent is None)!=(self.newProjectRandomAmplitudePercent is None):
            raise ValueError('Shift base and amplitude must be supplied together')
        if self.startHour == self.endHour or (self.startHour == 24 and self.endHour == 0):
            raise ValueError("Nonempty shift interval required")
        return self


class ProductionSettings(StrictModel):
    shiftType: StrictStr
    restLoadRatio: StrictStr
    weekendRatio: StrictStr
    statutoryHolidayRatio: StrictStr
    statutoryHolidayEnabled: StrictBool
    weeklyRestType: Literal["无休", "单休", "双休"]
    shifts: Annotated[list[ShiftWindow], Field(min_length=4, max_length=4)]
    holidaySelections: dict[Annotated[StrictStr,Field(pattern=r'^[A-Z]{2}-[0-9]{1,4}-.+$')],StrictBool] | None = None

    @field_validator('holidaySelections',mode='before')
    @classmethod
    def selections_not_null(cls,value):
        if value is None:
            raise ValueError('Explicit holiday choices must be an object')
        return value

    @model_serializer(mode='wrap')
    def preserve_selections_absence(self,handler):
        value=handler(self)
        if self.holidaySelections is None:value.pop('holidaySelections',None)
        return value

    @field_validator("restLoadRatio", "weekendRatio", "statutoryHolidayRatio")
    @classmethod
    def valid_ratio(cls, value):
        if not Decimal(0) <= decimal_value(value) <= Decimal(1):
            raise ValueError("Load ratio outside supported bounds")
        return value

    @model_validator(mode="after")
    def unique_nonoverlapping_shifts(self):
        if {row.id for row in self.shifts} != {"morning", "afternoon", "evening", "night"}:
            raise ValueError("Four distinct shifts required")
        occupied = set()
        for row in self.shifts:
            if not row.enabled:
                continue
            hours = set(range(row.startHour, row.endHour)) if row.startHour < row.endHour else set(range(row.startHour, 24)) | set(range(row.endHour))
            if occupied & hours:
                raise ValueError("Production shifts overlap")
            occupied |= hours
        return self



class ConfigurationInfo(StrictModel):
    description: Annotated[StrictStr, Field(max_length=1000)]
    shiftCategory: Literal["正常白班", "白班+晚班", "晚班+夜班", "三班两倒", "其他排班"]


class DefaultParameters(StrictModel):
    productionSchedule: ProductionSchedule
    monthlyProfile: MonthlyProfile | None = None
    productionCalendar: ProductionCalendar | None = None
    productionSettings: ProductionSettings | None = None
    configurationInfo: ConfigurationInfo | None = None

    @field_validator('monthlyProfile', 'productionCalendar', 'productionSettings', 'configurationInfo', mode='before')
    @classmethod
    def explicit_profile_must_not_be_null(cls, value):
        if value is None:
            raise ValueError('Explicit monthly profile must be an object')
        return value

    @model_serializer(mode='wrap')
    def preserve_legacy_absence(self, handler):
        value=handler(self)
        if self.monthlyProfile is None:
            value.pop('monthlyProfile',None)
        if self.productionCalendar is None:
            value.pop('productionCalendar',None)
        if self.productionSettings is None:
            value.pop('productionSettings',None)
        if self.configurationInfo is None:
            value.pop('configurationInfo',None)
        return value


class PolicyDraft(StrictModel):
    policy: PolicyConfig
    defaultParameters: DefaultParameters
    name: Annotated[StrictStr, Field(min_length=1, max_length=120)] | None = None
    systemDefault: StrictBool | None = None

    @model_validator(mode="after")
    def named_configuration(self):
        if (self.name is None) != (self.systemDefault is None):
            raise ValueError("Configuration name and explicit default designation required together")
        if self.name is not None and self.name != self.name.strip():
            raise ValueError("Nonblank configuration name required")
        return self

    @model_serializer(mode="wrap")
    def retain_existing_draft_shape(self, handler):
        value = handler(self)
        if self.name is None:
            value.pop("name", None)
            value.pop("systemDefault", None)
        return value

    @model_validator(mode="after")
    def calendar_matches_explicit_directory(self, info: ValidationInfo):
        source = self.defaultParameters.productionCalendar
        country = (info.context or {}).get("countryCode")
        if source and country is not None and source.countryCode != country:
            raise ValueError("Calendar country differs from the explicit target directory")
        settings=self.defaultParameters.productionSettings
        if settings and settings.holidaySelections and country and any(not k.startswith(country+'-') for k in settings.holidaySelections):
            raise ValueError('Holiday choice country differs')
        return self


class ExpectedVersion(StrictModel):
    expectedPolicyId: UUID
    expectedRevision: Annotated[StrictInt, Field(ge=1)]


class PreviewRequest(StrictModel):
    draft: PolicyDraft
    year: Annotated[StrictInt, Field(ge=1, le=9999)]
    inputMode: Literal["ANNUAL_ENERGY", "MONTHLY_ENERGY"]
    energy: Annotated[StrictStr, Field(max_length=40)]
    billingMonth: StrictStr | None = None
    historyWindowStart: Annotated[StrictStr, Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])-01$")] | None = None
    historyWindowEndExclusive: Annotated[StrictStr, Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])-01$")] | None = None


class SaveRequest(PolicyDraft, ExpectedVersion):
    pass


class DeleteRequest(ExpectedVersion):
    previewDigest: Annotated[StrictStr, Field(pattern=r"^[a-f0-9]{64}$")]


class PolicySnapshot(PolicyConfig):
    policyId: UUID
    policyVersion: Annotated[StrictStr, Field(pattern=r"^[1-9][0-9]*$")]


def validate_current(value: dict, country: str) -> dict:
    """Reject corrupt storage, never turn it into a fabricated missing result."""
    required = {"contractVersion", "countryCode", "scope", "status", "revision",
                "policySnapshot", "defaultParameters"}
    try:
        if set(value) != required or value["contractVersion"] != "1.0.0" or value["countryCode"] != country:
            raise ValueError()
        if value["scope"] != {"scopeType": "GLOBAL", "ownerOemId": None}:
            raise ValueError()
        if type(value["revision"]) is not int or value["revision"] < 0:
            raise ValueError()
        if value["status"] == "MISSING":
            if value["policySnapshot"] is not None or value["defaultParameters"] is not None:
                raise ValueError()
        elif value["status"] == "PUBLISHED":
            snapshot = PolicySnapshot.model_validate(value["policySnapshot"])
            defaults = DefaultParameters.model_validate(value["defaultParameters"])
            if defaults.productionCalendar and defaults.productionCalendar.countryCode != country:
                raise ValueError()
            if defaults.productionSettings and any(not k.startswith(country+'-') for k in (defaults.productionSettings.holidaySelections or {})):
                raise ValueError()
            if snapshot.policyVersion != str(value["revision"]):
                raise ValueError()
        else:
            raise ValueError()
    except (ValueError, TypeError, KeyError):
        raise LoadPolicyError("LOAD_POLICY_STORAGE_INVALID", 503) from None
    return value
