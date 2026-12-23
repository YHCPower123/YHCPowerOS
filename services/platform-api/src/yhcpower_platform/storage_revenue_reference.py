"""Provincial independent-storage revenue rules; notes never select business values."""
from copy import deepcopy
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator
from .catalog_core import CatalogModel, CatalogReleaseEnvelope
from .mechanism_price import Month, Text

Amount = Annotated[str, Field(strict=True, pattern=r'^[0-9]{1,30}(\.[0-9]{1,24})?$')]


class StorageRevenueReferenceData(CatalogModel):
    countryCode: Annotated[str, Field(strict=True, pattern=r'^[A-Z]{2}$')]
    regionObjectId: UUID
    displayName: Text
    projectType: Literal['UTILITY_SCALE']
    effectiveFromMonth: Month
    effectiveToMonthExclusive: Month | None
    capacityPriceCnyPerKwYear: Amount | None
    peakReferenceDurationHours: Amount | None
    leasePriceCnyPerKwhYear: Amount | None
    peakServicePriceCnyPerKwh: Amount | None
    frequencyMileagePriceCnyPerKw: Amount | None
    frequencyPerformanceMode: Literal['NONE', 'SEPARATE', 'INCLUDED_IN_PRICE'] | None
    leasedCapacityPaymentRule: Literal['ELIGIBLE', 'INELIGIBLE'] | None
    peakServiceResourceRule: Literal['DEDICATED'] | None
    frequencyServiceResourceRule: Literal['DEDICATED'] | None
    peakServiceStackingRule: Literal['ALLOWED', 'NOT_ALLOWED'] | None
    frequencyServiceStackingRule: Literal['ALLOWED', 'NOT_ALLOWED'] | None

    @model_validator(mode='after')
    def boundaries(self):
        if self.effectiveToMonthExclusive is not None and self.effectiveToMonthExclusive <= self.effectiveFromMonth:
            raise ValueError('Storage policy end must follow its start month')
        if self.peakReferenceDurationHours is not None and Decimal(self.peakReferenceDurationHours) <= 0:
            raise ValueError('Peak reference duration must be positive')
        return self


class StorageRevenueReferenceRecord(CatalogModel):
    release: CatalogReleaseEnvelope
    data: StorageRevenueReferenceData

    @model_validator(mode='after')
    def identity(self):
        r=self.release; d=self.data
        if r.category_code != 'STORAGE_REVENUE_REFERENCE' or r.schema_version != '1.0.0':
            raise ValueError('Storage revenue category/schema mismatch')
        if r.business_month != d.effectiveFromMonth or r.valid_from != d.effectiveFromMonth+'-01T00:00:00Z':
            raise ValueError('Storage rule requires one explicit start month')
        if r.business_end_month is not None and r.business_end_month <= d.effectiveFromMonth:
            raise ValueError('Storage rule end must follow its start month')
        if r.stopped_from_month is not None and r.stopped_from_month < d.effectiveFromMonth:
            raise ValueError('Storage stop cannot precede the rule start')
        return self


def storage_key(row):
    d=row['data']; r=row['release']
    return (d['countryCode'], str(d['regionObjectId']), d['projectType'], r['scopeType'], r.get('ownerOemId'))


def current_storage_records(records):
    latest={}
    for row in records:
        r=row['release']
        if r['status'] not in ('PUBLISHED','INACTIVE'): continue
        key=(r['objectId'],row['data']['effectiveFromMonth'])
        prior=latest.get(key)
        if prior is None or prior['release']['version'] < r['version']: latest[key]=row
    return list(latest.values())


def storage_end(row):
    ends=[v for v in (row['data'].get('effectiveToMonthExclusive'),row['release'].get('businessEndMonth')) if v]
    return min(ends) if ends else None


def select_storage_revenue_reference(records, *, country, region, month, project_type='UTILITY_SCALE', scope_type='GLOBAL', owner_oem_id=None):
    key=(country,str(region),project_type,scope_type,owner_oem_id)
    rows=[r for r in current_storage_records(records) if storage_key(r)==key
        and r['data']['effectiveFromMonth'] <= month and (storage_end(r) is None or month < storage_end(r))]
    if len(rows)>1: return dict(status='AMBIGUOUS',record=None)
    if not rows: return dict(status='MISSING',record=None)
    row=rows[0]; release=row['release']; stopped=release.get('stoppedFromMonth')
    if release['status']=='INACTIVE' or stopped is not None and stopped<=month:
        return dict(status='STOPPED',record=None)
    return dict(status='AVAILABLE',record=deepcopy(row))


def plan_storage_publication(record, records):
    """Correct only the same start; preserve real earlier/future business segments."""
    planned=deepcopy(record); start=record['data']['effectiveFromMonth']; key=storage_key(record)
    peers=[r for r in current_storage_records(records) if storage_key(r)==key]
    replaced=[]; boundaries=[]; future=[]
    for peer in peers:
        other_start=peer['data']['effectiveFromMonth']; end=storage_end(peer)
        if other_start==start:
            replaced.append(peer['release']['releaseId'])
            if end: future.append(end)
        elif other_start<start and (end is None or start<end):
            boundaries.append(dict(releaseId=peer['release']['releaseId'],businessEndMonth=start))
        elif other_start>start: future.append(other_start)
    end=planned['data'].get('effectiveToMonthExclusive')
    if future: end=min([*future,*([end] if end else [])])
    planned['release'].update(businessEndMonth=end,stoppedFromMonth=None)
    return dict(record=planned,replaceReleaseIds=replaced,boundaryUpdates=boundaries)
