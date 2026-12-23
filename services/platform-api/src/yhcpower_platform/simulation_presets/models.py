"""Explicit classified parameter boundary. No production defaults or calculation."""
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr, model_validator

from ..catalog_core import SourceRef

DecimalText = Annotated[str, Field(strict=True, pattern=r'^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$')]
# Four places in the approved percentage business unit; ratio transport divides by 100 exactly.
ReferenceLossRatioText = Annotated[str, Field(strict=True, pattern=r'^0(?:\.[0-9]{1,6})?$')]
NonemptyText = Annotated[str, Field(strict=True, min_length=1, max_length=1000, pattern=r'\S')]
ProjectType = Literal['RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE']


class SimulationPresetError(ValueError):
    def __init__(self, code: str, status: int = 409, missing_fields: list[str] | None = None):
        super().__init__(code)
        self.code, self.status = code, status
        self.missing_fields = list(missing_fields or [])


class PresetValue(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True)


class ProductReference(PresetValue):
    productId: NonemptyText
    configurationVersion: NonemptyText
    parameters: dict[str, StrictStr | StrictInt | None]


class CableParameters(PresetValue):
    currentKind: Literal['DC', 'AC'] | None = None
    phase: Literal['DC', 'SINGLE_PHASE', 'THREE_PHASE_BALANCED'] | None = None
    connectionClass: Literal['LOW_VOLTAGE', 'KV_10', 'KV_35_110'] | None = None
    operatingVoltageV: DecimalText | None = None
    referenceInputKw: DecimalText | None = None
    referenceCurrentMode: Literal['POWER_DERIVED', 'DIRECT'] | None = None
    referenceCurrentA: DecimalText | None = None
    powerFactor: DecimalText | None = None
    material: NonemptyText | None = None
    sectionMm2: DecimalText | None = None
    resistanceOhmPerKm: DecimalText | None = None
    resistanceBasis: NonemptyText | None = None
    parallelCount: Annotated[int, Field(strict=True, ge=1)] | None = None
    oneWayLengthM: DecimalText | None = None
    productReferences: list[ProductReference] | None = None

    @model_validator(mode='after')
    def defined_values(self):
        for name in ('operatingVoltageV', 'sectionMm2'):
            value = getattr(self, name)
            if value is not None and Decimal(value) <= 0:
                raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:' + name)
        if self.powerFactor is not None and not 0 < Decimal(self.powerFactor) <= 1:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:powerFactor')
        if self.currentKind == 'DC':
            if self.phase not in (None, 'DC') or self.powerFactor is not None or self.connectionClass is not None:
                raise ValueError('SIMULATION_PRESET_CIRCUIT_MISMATCH')
        if self.currentKind == 'AC' and self.phase == 'DC':
            raise ValueError('SIMULATION_PRESET_CIRCUIT_MISMATCH')
        if self.currentKind == 'AC' and self.connectionClass and self.operatingVoltageV is not None:
            voltage = Decimal(self.operatingVoltageV)
            valid = {'LOW_VOLTAGE': 0 < voltage < 1000, 'KV_10': voltage == 10000,
                'KV_35_110': 35000 <= voltage <= 110000}[self.connectionClass]
            if not valid:
                raise ValueError('SIMULATION_PRESET_VOLTAGE_CLASS_MISMATCH')
        return self


class PvParameters(PresetValue):
    baselineEfficiencyRatio: DecimalText | None = None
    baselineDcProfileReleaseId: UUID | None = None
    baselineAcProfileReleaseId: UUID | None = None
    baselineDcLossRatio: ReferenceLossRatioText | None = None
    baselineAcLossRatio: ReferenceLossRatioText | None = None
    includedCableSegments: list[Literal['DC', 'AC']] | None = None
    installationType: NonemptyText | None = None
    tiltStrategy: Literal['EXPLICIT', 'RESOURCE_REFERENCE'] | None = None
    tiltDeg: DecimalText | None = None
    azimuthDeg: Annotated[str, Field(strict=True, pattern=r'^-?(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$')] | None = None
    groundAlbedoRatio: DecimalText | None = None
    referenceIrradianceKwPerM2: DecimalText | None = None
    dcAcRatio: DecimalText | None = None
    firstYearLidRatio: DecimalText | None = None
    baselineIncludesFirstYearLid: StrictBool | None = None
    inverterClippingRule: Literal['PRODUCT_LIMIT'] | None = None

    @model_validator(mode='after')
    def defined_values(self):
        for name in ('baselineEfficiencyRatio', 'referenceIrradianceKwPerM2', 'dcAcRatio'):
            value = getattr(self, name)
            if value is not None and Decimal(value) <= 0:
                raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:' + name)
        for name in ('baselineEfficiencyRatio', 'firstYearLidRatio', 'groundAlbedoRatio'):
            value = getattr(self, name)
            if value is not None and Decimal(value) > 1:
                raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:' + name)
        for name in ('baselineDcLossRatio', 'baselineAcLossRatio'):
            value = getattr(self, name)
            if value is not None and Decimal(value) >= 1:
                raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:' + name)
        if self.tiltDeg is not None and Decimal(self.tiltDeg) > 180:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:tiltDeg')
        if self.azimuthDeg is not None and not -180 <= Decimal(self.azimuthDeg) <= 180:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:azimuthDeg')
        if self.includedCableSegments is not None and len(set(self.includedCableSegments)) != len(self.includedCableSegments):
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:includedCableSegments')
        return self


class PvParametersV11(PvParameters):
    annualDegradationRatio: DecimalText | None = None
    confidenceRatio: DecimalText | None = None

    @model_validator(mode='after')
    def defined_projection_values(self):
        for name in ('firstYearLidRatio', 'annualDegradationRatio'):
            value = getattr(self, name)
            if value is not None and Decimal(value) >= 1:
                raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:' + name)
        if self.confidenceRatio is not None and Decimal(self.confidenceRatio) > 1:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:confidenceRatio')
        return self


class PvParametersV12(PvParametersV11):
    operatingYears: Annotated[int, Field(strict=True, ge=1, le=9007199254740991)] | None = None


class CoupledParameters(PresetValue):
    """Published common rules only; no model/product/price defaults are copied."""
    operatingYears: Annotated[int, Field(strict=True, ge=1, le=9007199254740991)] | None = None
    discountRate: DecimalText | None = None
    sourceAllocation: Literal['WIND_FIRST', 'PV_FIRST', 'BALANCED'] | None = None
    financeMethodVersion: Literal['MODEL_FINANCIAL_STATEMENTS_V1'] | None = None
    cashTurnoverDays: DecimalText | None = None
    receivableTurnoverDays: DecimalText | None = None
    inventoryTurnoverDays: DecimalText | None = None
    payableTurnoverDays: DecimalText | None = None
    workingCapitalDaysPerYear: DecimalText | None = None

    @model_validator(mode='after')
    def defined_values(self):
        if self.discountRate is not None and Decimal(self.discountRate) > 1:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:discountRate')
        if self.workingCapitalDaysPerYear is not None and Decimal(self.workingCapitalDaysPerYear) <= 0:
            raise ValueError('SIMULATION_PRESET_PARAMETER_INVALID:workingCapitalDaysPerYear')
        return self


def parameters_model(category, version):
    if category == 'COUPLED_SIMULATION_PROFILE':
        if version != '1.0.0':
            raise ValueError('SIMULATION_PRESET_CATEGORY_MISMATCH')
        return CoupledParameters
    if category == 'CABLE_LOSS_PROFILE':
        if version != '1.0.0':
            raise ValueError('SIMULATION_PRESET_CATEGORY_MISMATCH')
        return CableParameters
    return PvParametersV12 if version == '1.2.0' else PvParametersV11 if version == '1.1.0' else PvParameters


class PresetConfiguration(PresetValue):
    category: Literal['CABLE_LOSS_PROFILE', 'PV_FORMAL_DEFAULTS', 'COUPLED_SIMULATION_PROFILE']
    countryCode: Annotated[str, Field(strict=True, pattern=r'^[A-Z]{2}$')]
    presetKey: Annotated[str, Field(strict=True, min_length=1, max_length=160, pattern=r'\S')]
    name: NonemptyText
    projectTypes: Annotated[list[ProjectType], Field(min_length=1, max_length=3)]
    contractVersion: Literal['1.0.0', '1.1.0', '1.2.0']
    methodVersion: Literal['CABLE_LOSS_REFERENCE_V1', 'PV_FORMAL_FIRST_YEAR_V1', 'COUPLED_FORMAL_FIRST_YEAR_V1']
    sourceRefs: list[SourceRef]
    parameters: dict

    @model_validator(mode='after')
    def classified(self):
        expected = {'CABLE_LOSS_PROFILE': 'CABLE_LOSS_REFERENCE_V1',
            'PV_FORMAL_DEFAULTS': 'PV_FORMAL_FIRST_YEAR_V1',
            'COUPLED_SIMULATION_PROFILE': 'COUPLED_FORMAL_FIRST_YEAR_V1'}[self.category]
        if self.methodVersion != expected or len(set(self.projectTypes)) != len(self.projectTypes):
            raise ValueError('SIMULATION_PRESET_CATEGORY_MISMATCH')
        parameter_model = parameters_model(self.category, self.contractVersion)
        parameter_model.model_validate(self.parameters)
        return self


def normalize_configuration(value: dict) -> dict:
    if type(value) is not dict:
        raise ValueError('SIMULATION_PRESET_INPUT_INVALID')
    for source in value.get('sourceRefs', []) if type(value.get('sourceRefs')) is list else []:
        if type(source) is not dict or set(source) - {'sourceId', 'sourceTypeCode', 'locator', 'version', 'sha256'}:
            raise ValueError('SIMULATION_PRESET_SOURCE_INVALID')
    parsed = PresetConfiguration.model_validate(value)
    result = parsed.model_dump(mode='json', by_alias=True)
    parameter_model = parameters_model(parsed.category, parsed.contractVersion)
    result['parameters'] = parameter_model.model_validate(parsed.parameters).model_dump(mode='json')
    return result


def publication_missing_fields(value: dict) -> list[str]:
    """Report this preset's necessary gaps; never choose or synthesize a value."""
    configuration = normalize_configuration(value)
    p = configuration['parameters']
    missing = [] if configuration['sourceRefs'] else ['sourceRefs']
    if configuration['category'] == 'COUPLED_SIMULATION_PROFILE':
        required = ['operatingYears', 'discountRate', 'sourceAllocation', 'financeMethodVersion']
    elif configuration['category'] == 'CABLE_LOSS_PROFILE':
        required = ['currentKind', 'phase', 'operatingVoltageV', 'referenceInputKw', 'referenceCurrentMode',
            'material', 'sectionMm2', 'resistanceOhmPerKm', 'resistanceBasis', 'parallelCount',
            'oneWayLengthM', 'productReferences']
        if p['currentKind'] == 'AC':
            required += ['connectionClass', 'powerFactor']
        if p['referenceCurrentMode'] == 'DIRECT':
            required += ['referenceCurrentA']
    else:
        required = ['baselineEfficiencyRatio', 'includedCableSegments', 'installationType', 'tiltStrategy',
            'azimuthDeg', 'groundAlbedoRatio', 'referenceIrradianceKwPerM2',
            'baselineIncludesFirstYearLid', 'inverterClippingRule']
        if configuration['contractVersion'] in ('1.1.0', '1.2.0'):
            required += ['firstYearLidRatio', 'annualDegradationRatio', 'confidenceRatio']
        if configuration['contractVersion'] == '1.2.0':
            required += ['operatingYears']
        if p['tiltStrategy'] != 'RESOURCE_REFERENCE':
            required += ['tiltDeg']
        for segment, prefix in [('DC', 'baselineDc'), ('AC', 'baselineAc')]:
            if segment in (p['includedCableSegments'] or []):
                required += [prefix + 'ProfileReleaseId', prefix + 'LossRatio']
    for name in required:
        if p[name] is None or (name == 'productReferences' and not p[name]):
            missing.append('parameters.' + name)
    return missing


def verify_baseline_references(configuration: dict, records: dict) -> None:
    """Reference identity/applicability, not a backend numerical calculation."""
    if configuration['category'] != 'PV_FORMAL_DEFAULTS':
        return
    parameters = configuration['parameters']
    for segment in parameters['includedCableSegments'] or []:
        identity = parameters['baseline' + ('Dc' if segment == 'DC' else 'Ac') + 'ProfileReleaseId']
        record = records.get(identity)
        body = record.get('configuration', {}) if isinstance(record, dict) else {}
        if (not isinstance(record, dict) or record.get('releaseId') != identity
                or record.get('status') != 'PUBLISHED' or record.get('countryCode') != configuration['countryCode']
                or record.get('category') != 'CABLE_LOSS_PROFILE' or body.get('category') != 'CABLE_LOSS_PROFILE'
                or body.get('countryCode') != configuration['countryCode']
                or body.get('parameters', {}).get('currentKind') != segment
                or not set(configuration['projectTypes']).issubset(body.get('projectTypes', []))):
            raise SimulationPresetError('SIMULATION_PRESET_BASELINE_REFERENCE_INVALID', 422)


def verify_publication_policy(configuration: dict) -> None:
    # User decision 01a143f1-92ab-7132-a8c2-5251701cc751 applies only to this new entry.
    if (configuration['category'] == 'PV_FORMAL_DEFAULTS'
            and configuration['parameters']['baselineIncludesFirstYearLid'] is not True):
        raise SimulationPresetError('SIMULATION_PRESET_LID_POLICY_MISMATCH', 422)
