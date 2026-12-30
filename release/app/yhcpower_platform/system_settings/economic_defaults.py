"""Nullable, explicit model economic configuration; no physical calculation."""
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Amount = Annotated[str, Field(strict=True, max_length=64, pattern=r'^[0-9]{1,30}(?:\.[0-9]{1,24})?$')]
Price = Annotated[str, Field(strict=True, max_length=65, pattern=r'^-?[0-9]{1,30}(?:\.[0-9]{1,24})?$')]
ProjectType = Literal['RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE']


class EconomicValues(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class EconomicIncome(EconomicValues):
    auxiliaryIncomeTreatment: Literal['ACTUAL','POTENTIAL'] | None = None
    capacityIncomeTreatment: Literal['ACTUAL','POTENTIAL'] | None = None
    storageCooperationMode: Literal['AUTO','RENEWABLE_PAIRING','FIXED_PRICE','EMC','SELF_INVESTMENT'] | None = None
    demandResponseAnnualCount: Annotated[int,Field(strict=True,ge=0,le=9999)] | None = None
    settlementMode: Literal['FIXED_PRICE', 'EMC', 'SELF_INVESTMENT'] | None = None
    fixedPriceCnyPerKwh: Price | None = None
    emcOwnerRatio: Amount | None = None
    investorThirdPartyRatio: Amount | None = None
    ownerThirdPartyRatio: Amount | None = None
    electricityChargeCnyPerKwh: Price | None = None
    serviceFeeCnyPerKwh: Amount | None = None
    serviceFeeSharpPeakCnyPerKwh: Amount | None = None
    serviceFeePeakCnyPerKwh: Amount | None = None
    serviceFeeValleyCnyPerKwh: Amount | None = None
    serviceFeeDeepValleyCnyPerKwh: Amount | None = None
    dieselSaleEnabled: bool | None = None
    dieselSaleCnyPerKwh: Price | None = None
    mechanismEnabled: bool | None = None

    @model_validator(mode='after')
    def ratios(self):
        for key in ('emcOwnerRatio', 'investorThirdPartyRatio', 'ownerThirdPartyRatio'):
            value = getattr(self, key)
            if value is not None and Decimal(value) > 1:
                raise ValueError(key + ' must be in [0,1]')
        if self.settlementMode == 'SELF_INVESTMENT':
            values = (self.investorThirdPartyRatio, self.ownerThirdPartyRatio)
            if all(v is not None for v in values) and sum(map(Decimal, values)) > 1:
                raise ValueError('same-owner third-party ratios must total at most one')
        return self


class EconomicExpense(EconomicValues):
    investmentMode: Literal['LEGACY_TOTAL', 'THREE_PART'] | None = None
    engineeringCnyPerUnit: Amount | None = None
    designCnyPerUnit: Amount | None = None
    serviceCnyPerUnit: Amount | None = None
    constructionCnyPerUnit: Amount | None = None
    operationCnyPerUnitYear: Amount | None = None
    annualFixedCny: Amount | None = None
    insuranceRatio: Amount | None = None
    managementRatio: Amount | None = None
    rentAreaM2: Amount | None = None
    rentCnyPerM2Year: Amount | None = None
    rentFreeYears: Annotated[int, Field(strict=True, ge=0, le=9999)] | None = None
    fuelPriceCnyPerL: Amount | None = None
    replacementCny: Amount | None = None
    disposalCny: Amount | None = None
    residualRatio: Amount | None = None

    @model_validator(mode='after')
    def ratios(self):
        for key in ('residualRatio','insuranceRatio','managementRatio'):
            value = getattr(self,key)
            if value is not None and Decimal(value) > 1:
                raise ValueError(key + ' must be in [0,1]')
        return self


class EconomicTaxTier(EconomicValues):
    vatRatio: Amount | None = None
    localEducationRatio: Amount | None = None
    cityConstructionRatio: Amount | None = None
    educationRatio: Amount | None = None
    propertyRatio: Amount | None = None
    landUseRatio: Amount | None = None
    incomeTaxRatio: Amount | None = None

    @model_validator(mode='after')
    def ratios(self):
        for key in self.model_fields_set:
            value = getattr(self, key)
            if value is not None and Decimal(value) > 1:
                raise ValueError(key + ' must be in [0,1]')
        return self


class EconomicTax(EconomicValues):
    materialTaxInclusive: bool | None = None
    materialInputVatRatio: Amount | None = None
    engineeringTaxInclusive: bool | None = None
    engineeringInputVatRatio: Amount | None = None
    designServiceTaxInclusive: bool | None = None
    designServiceInputVatRatio: Amount | None = None
    smallEnterprise: bool | None = None
    tiers: dict[Literal['LOW', 'MIDDLE', 'HIGH'], EconomicTaxTier] | None = None
    constructionInputVatRatio: Amount | None = None
    buildingAreaM2: Amount | None = None
    landAreaM2: Amount | None = None
    depreciationYears: Annotated[int, Field(strict=True, ge=1, le=9999)] | None = None
    annualMapping: Literal['FIRST_YEAR'] | None = None
    pricesTaxInclusive: bool | None = None

    @model_validator(mode='after')
    def ratios(self):
        for key in ('constructionInputVatRatio', 'materialInputVatRatio',
                    'engineeringInputVatRatio', 'designServiceInputVatRatio'):
            value = getattr(self, key)
            if value is not None and Decimal(value) > 1:
                raise ValueError(key + ' must be in [0,1]')
        return self


class EconomicFinancing(EconomicValues):
    constructionMonths: Annotated[int, Field(strict=True, ge=0, le=9999)] | None = None
    loanRatio: Amount | None = None
    loanYears: Annotated[int, Field(strict=True, ge=1, le=9999)] | None = None
    annualInterestRate: Amount | None = None
    repaymentMode: Literal['EQUAL_PRINCIPAL', 'ANNUITY'] | None = None

    @model_validator(mode='after')
    def ratios(self):
        for key in ('loanRatio', 'annualInterestRate'):
            value = getattr(self, key)
            if value is not None and Decimal(value) > 1:
                raise ValueError(key + ' must be in [0,1]')
        return self


class EconomicCarbon(EconomicValues):
    sourceMode: Literal['PROVINCE', 'EXPLICIT'] | None = None
    emissionFactorKgCo2PerKwh: Amount | None = None
    priceCnyPerTonne: Amount | None = None


class EconomicProjection(EconomicValues):
    operatingYears: Annotated[int, Field(strict=True, ge=1, le=9999)] | None = None


class EconomicProfile(EconomicValues):
    projection: EconomicProjection | None = None
    carbon: EconomicCarbon | None = None
    income: EconomicIncome | None = None
    expense: EconomicExpense | None = None
    taxParameters: EconomicTax | None = None
    financing: EconomicFinancing | None = None
    source: Annotated[str, Field(max_length=1000)] | None = None


class ModelEconomicDefaults(EconomicValues):
    economicProfiles: dict[ProjectType, EconomicProfile] | None = None

    @model_validator(mode='after')
    def storage_fields_belong_to_storage(self):
        if type(self).__name__ not in ('ModelEconomicDefaults','StoragePreviewDefaults'):
            for profile in (self.economicProfiles or {}).values():
                if profile.income and any(key in profile.income.model_fields_set for key in ('storageCooperationMode','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment')):
                    raise ValueError('Storage cooperation belongs to STORAGE')
        return self
