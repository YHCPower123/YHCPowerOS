"""Provincial reference facts, not certified carbon credits or cash revenue."""
from copy import deepcopy
from typing import Annotated, Literal
from uuid import UUID
from pydantic import Field, model_validator
from .catalog_core import CatalogModel, CatalogReleaseEnvelope
from .system_settings.economic_defaults import Amount

Month = Annotated[str, Field(strict=True, pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')]
Text = Annotated[str, Field(strict=True, min_length=1, max_length=2000, pattern=r'\S')]

class ProvinceCarbonReferenceData(CatalogModel):
    countryCode: Annotated[str, Field(strict=True, pattern=r'^[A-Z]{2}$')]
    regionObjectId: UUID
    displayName: Text
    effectiveFromMonth: Month
    effectiveToMonthExclusive: Month | None
    emissionFactorKgCo2PerKwh: Amount | None
    priceCnyPerTonne: Amount | None
    factorSource: Text | None
    priceSource: Text | None
    factorUnit: Literal['kgCO2/kWh']
    priceUnit: Literal['CNY/tCO2']

    @model_validator(mode='after')
    def boundaries(self):
        if self.effectiveToMonthExclusive is not None and self.effectiveToMonthExclusive <= self.effectiveFromMonth:
            raise ValueError('effective end must be after start')
        for value, source in [(self.emissionFactorKgCo2PerKwh,self.factorSource), (self.priceCnyPerTonne,self.priceSource)]:
            if value is not None and source is None:
                raise ValueError('each reference value requires its source')
        return self

class ProvinceCarbonReferenceDataV2(ProvinceCarbonReferenceData):
    factorYear: Annotated[int, Field(strict=True, ge=1900, le=9999)] | None = None
    priceSourceMode: Literal['RECORD_VALUE', 'NATIONAL_CEA_MONTHLY'] = 'RECORD_VALUE'

    @model_validator(mode='after')
    def price_authority(self):
        if self.priceSourceMode == 'NATIONAL_CEA_MONTHLY' and self.priceCnyPerTonne is not None:
            raise ValueError('National CEA is referenced, not copied into a province price')
        return self

class ProvinceCarbonReferenceRecord(CatalogModel):
    release: CatalogReleaseEnvelope
    data: ProvinceCarbonReferenceData

    @model_validator(mode='after')
    def identity(self):
        expected = '2.0.0' if isinstance(self.data, ProvinceCarbonReferenceDataV2) else '1.0.0'
        if self.release.category_code != 'PROVINCE_CARBON_REFERENCE' or self.release.schema_version != expected:
            raise ValueError('carbon reference category/schema mismatch')
        return self

class ProvinceCarbonReferenceRecordV2(ProvinceCarbonReferenceRecord):
    data: ProvinceCarbonReferenceDataV2

def current_carbon_records(records):
    latest = {}
    for record in records:
        r = record['release']
        if r['status'] not in ('PUBLISHED','INACTIVE'):
            continue
        key = r['objectId']
        if key not in latest or r['version'] > latest[key]['release']['version']:
            latest[key] = record
    return [r for r in latest.values() if r['release']['status']=='PUBLISHED']

def select_carbon_reference(records, *, country_code, region_object_id, month, scope_type='GLOBAL', owner_oem_id=None):
    candidates = []
    for record in current_carbon_records(records):
        r,d = record['release'],record['data']
        if (r['scopeType'],r.get('ownerOemId')) != (scope_type,owner_oem_id):
            continue
        if (d['countryCode'],d['regionObjectId']) != (country_code,region_object_id):
            continue
        if month < d['effectiveFromMonth'] or (d['effectiveToMonthExclusive'] is not None and month >= d['effectiveToMonthExclusive']):
            continue
        candidates.append(record)
    return dict(status='AVAILABLE' if len(candidates)==1 else 'AMBIGUOUS' if candidates else 'MISSING',
                record=deepcopy(candidates[0]) if len(candidates)==1 else None)

def plan_carbon_publication(record):
    return dict(record=deepcopy(record),replaceReleaseIds=[],boundaryUpdates=[])
