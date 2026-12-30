"""Monthly market facts; the existing catalog remains the authority."""
from copy import deepcopy
from typing import Annotated, Literal
from uuid import UUID
from pydantic import Field, model_validator
from .catalog_core import CatalogModel, CatalogReleaseEnvelope
from .mechanism_price import Month, Text
from .system_settings.economic_defaults import Price

class EsgMarketReferenceData(CatalogModel):
    countryCode: Annotated[str,Field(strict=True,pattern=r'^[A-Z]{2}$')]
    regionObjectId: UUID | None
    displayName: Text
    referenceKind: Literal['CARBON_CEA','EXPORT_POWER']
    referenceMonth: Month
    modelCode: Literal['PV','WIND'] | None
    marketName: Text
    price: Price | None
    unit: Literal['CNY/tCO2','CNY/kWh']
    taxIncluded: Annotated[bool,Field(strict=True)] | None
    priceBasis: Literal['TURNOVER_VOLUME','OFFICIAL_PUBLISHED_AVERAGE']
    @model_validator(mode='after')
    def market_scope(self):
        from decimal import Decimal
        if self.referenceKind=='CARBON_CEA':
            if self.countryCode!='CN' or self.regionObjectId is not None or self.modelCode is not None or self.unit!='CNY/tCO2' or self.priceBasis!='TURNOVER_VOLUME':
                raise ValueError('National CEA must retain national scope and carbon unit')
            if self.price is not None and Decimal(self.price)<0:raise ValueError('CEA price cannot be negative')
        elif self.regionObjectId is None or self.modelCode is None or self.unit!='CNY/kWh' or self.priceBasis!='OFFICIAL_PUBLISHED_AVERAGE':
            raise ValueError('Power export reference requires province and technology')
        return self

class EsgMarketReferenceDataV2(EsgMarketReferenceData):
    priceBasis: Literal['USER_SPECIFIED_REFERENCE']

    @model_validator(mode='after')
    def market_scope(self):
        values=self.model_dump()
        values['priceBasis']='TURNOVER_VOLUME' if self.referenceKind=='CARBON_CEA' else 'OFFICIAL_PUBLISHED_AVERAGE'
        EsgMarketReferenceData.model_validate(values)
        return self

class EsgMarketReferenceRecord(CatalogModel):
    release: CatalogReleaseEnvelope
    data: EsgMarketReferenceData
    @model_validator(mode='after')
    def identity(self):
        manual=isinstance(self.data,EsgMarketReferenceDataV2)
        if self.release.category_code!='ESG_MARKET_REFERENCE' or self.release.schema_version!=('2.0.0' if manual else '1.0.0'):
            raise ValueError('Market reference category/schema mismatch')
        if manual and not any(s.source_type_code=='USER_PROVIDED_REFERENCE' for s in self.release.source_refs):
            raise ValueError('Manual reference must retain explicit user-provided source')
        return self

class EsgMarketReferenceRecordV2(EsgMarketReferenceRecord):
    data: EsgMarketReferenceDataV2

def previous_month(month):
    if not isinstance(month,str) or len(month)!=7 or month[4]!='-' or not month[:4].isdigit() or month[5:] not in [f'{n:02}' for n in range(1,13)]:
        raise ValueError('Invalid business month')
    y,m=map(int,month.split('-'))
    if y<2 and m==1:raise ValueError('Previous month unavailable')
    return f'{y-1:04}-12' if m==1 else f'{y:04}-{m-1:02}'

def current_market_records(records):
    latest={}
    for row in records:
        r=row['release']
        if r['status'] not in ('PUBLISHED','INACTIVE'):continue
        key=r['objectId']
        if key not in latest or r['version']>latest[key]['release']['version']:latest[key]=row
    return [r for r in latest.values() if r['release']['status']=='PUBLISHED']

def select_market_reference(records,*,country,region,kind,month,model):
    rows=[r for r in current_market_records(records) if
        (r['data']['countryCode'],r['data']['regionObjectId'],r['data']['referenceKind'],r['data']['referenceMonth'],r['data']['modelCode'])==
        (country,region,kind,month,model) and r['release']['scopeType']=='GLOBAL' and r['release'].get('ownerOemId') is None]
    return dict(status='AVAILABLE' if len(rows)==1 else 'AMBIGUOUS' if rows else 'MISSING',record=deepcopy(rows[0]) if len(rows)==1 else None)

def plan_market_publication(record,records):
    keys=('countryCode','regionObjectId','referenceKind','referenceMonth','modelCode')
    if record['data']['referenceKind']=='EXPORT_POWER':
        keys+=('marketName',)
    replaced=[r['release']['releaseId'] for r in current_market_records(records)
        if all(r['data'][k]==record['data'][k] for k in keys)
        and all(r['release'].get(k)==record['release'].get(k) for k in ('scopeType','ownerOemId'))
        and r['release']['objectId']!=record['release']['objectId']]
    return dict(record=deepcopy(record),replaceReleaseIds=replaced,boundaryUpdates=[])
