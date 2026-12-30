"""Explicit method parameters, separate from product facts and plugin identities."""
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

class MethodValue(BaseModel):
    model_config=ConfigDict(extra="forbid")

class PvAreaParameters(MethodValue):
    areaUtilizationRatio: str=Field(pattern=r"^\d{1,30}(?:\.\d{1,12})?$")
    projectionFactor: str=Field(pattern=r"^\d{1,30}(?:\.\d{1,12})?$")

    @model_validator(mode="after")
    def coefficients(self):
        if not 0<Decimal(self.areaUtilizationRatio)<=1 or Decimal(self.projectionFactor)<=0:
            raise ValueError("SCENE_METHOD_PARAMETERS_INVALID")
        return self

class PvAreaMethod(MethodValue):
    methodId: Literal["PV_AREA"]
    parameters: PvAreaParameters

class PvGenerationParameters(MethodValue):
    """PV V1 confirmed recommendations, owned here rather than UI constants.

    Not a plugin publication or area method. No default coordinates, albedo,
    installation circuit or missing product facts are invented here.
    """
    systemEfficiencyRatio:str=Field(default='0.85',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')
    firstYearLidRatio:str=Field(default='0.015',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')
    dcAcRatio:str=Field(default='1.2',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')
    balancedTiltDeg:str=Field(default='5',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')
    roofTiltDeg:str=Field(default='30',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')

    @model_validator(mode='after')
    def physical_parameters(self):
        if (not 0<Decimal(self.systemEfficiencyRatio)<=1 or not 0<=Decimal(self.firstYearLidRatio)<=1
                or Decimal(self.dcAcRatio)<=0 or not 0<=Decimal(self.balancedTiltDeg)<=180
                or not 0<=Decimal(self.roofTiltDeg)<=180):
            raise ValueError('SCENE_METHOD_PARAMETERS_INVALID')
        return self

class PvTierParameters(MethodValue):
    """Maintenance recommendation only; absent publication is not enabled."""
    totalEfficiencyRatio:str=Field(default='0.82',pattern=r'^\d{1,30}(?:\.\d{1,12})?$')

    @model_validator(mode='after')
    def efficiency(self):
        if not 0<Decimal(self.totalEfficiencyRatio)<=1:
            raise ValueError('SCENE_METHOD_PARAMETERS_INVALID')
        return self

class MethodConfiguration(MethodValue):
    methods:list[PvAreaMethod]=Field(max_length=1)
    pvGeneration:PvGenerationParameters|None=None
    pvTier:PvTierParameters|None=None

class SaveMethods(MethodValue):
    expectedRevision:int|None=Field(default=None,ge=1,strict=True)
    configuration:MethodConfiguration

class PublishMethods(MethodValue):
    expectedRevision:int=Field(ge=1,strict=True)

class MethodHead(MethodValue):
    countryCode: Literal["CN","VN"]
    methodRevision: int=Field(ge=0,le=9007199254740991,strict=True)
