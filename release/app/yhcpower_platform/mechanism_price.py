"""Mechanism-policy facts and exact selection; no server-side money calculation."""
from copy import deepcopy
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from .catalog_core import CatalogModel, CatalogReleaseEnvelope
from .system_settings.economic_defaults import Amount, Price, ProjectType

Month = Annotated[str, Field(strict=True, pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')]
Text = Annotated[str, Field(strict=True, min_length=1, max_length=2000, pattern=r'\S')]


class MechanismPriceData(CatalogModel):
    countryCode: Annotated[str, Field(strict=True, pattern=r'^[A-Z]{2}$')]
    regionObjectId: UUID
    displayName: Text
    modelCode: Literal['PV', 'WIND']
    projectType: ProjectType
    projectBatch: Text
    applicableCondition: Text
    effectiveFromMonth: Month
    effectiveToMonthExclusive: Month | None
    mechanismPriceCnyPerKwh: Price | None
    marketReferenceCnyPerKwh: Price | None
    eligibleRatio: Amount | None
    eligibleLimitKwh: Amount | None
    currency: Literal['CNY']
    taxIncluded: Annotated[bool, Field(strict=True)] | None

    @model_validator(mode='after')
    def boundaries(self):
        if self.effectiveToMonthExclusive is not None and self.effectiveToMonthExclusive <= self.effectiveFromMonth:
            raise ValueError('effective end must be after start')
        if self.eligibleRatio is not None and Decimal(self.eligibleRatio) > 1:
            raise ValueError('eligibleRatio must be in [0,1]')
        return self


class MechanismPriceDataV2(MechanismPriceData):
    executionYears: Annotated[int, Field(strict=True, ge=1, le=9999)] | None = None
    executionStartRule: Text | None = None


class MechanismPriceDataV3(MechanismPriceDataV2):
    # Independent benchmark, never a policy or market settlement-price fallback.
    coalBenchmarkCnyPerKwh: Amount | None


class MechanismApplicability(CatalogModel):
    regionObjectIds: Annotated[list[UUID], Field(min_length=1, max_length=10000)]
    priceAreaObjectIds: Annotated[list[UUID], Field(max_length=100)]
    policyYearFrom: Annotated[int, Field(strict=True, ge=1, le=9999)] | None
    policyYearTo: Annotated[int, Field(strict=True, ge=1, le=9999)] | None
    installationScope: Literal['ANY', 'ONSHORE', 'OFFSHORE']
    competitionCategory: Literal['ANY', 'INDEPENDENT', 'UNIFIED']

    @model_validator(mode='after')
    def boundaries(self):
        for ids in (self.regionObjectIds, self.priceAreaObjectIds):
            if len(set(ids)) != len(ids):
                raise ValueError('applicability references must be unique')
        if (self.policyYearFrom is None) != (self.policyYearTo is None) or (
                self.policyYearFrom is not None and self.policyYearFrom > self.policyYearTo):
            raise ValueError('policy years must be a complete ordered pair')
        return self


class MechanismPriceDataV4(MechanismPriceDataV3):
    applicability: MechanismApplicability


class MechanismPriceDataV5(MechanismPriceDataV3):
    # Legacy payload slots stay nullable for exact historical consumers; they
    # are not applicability inputs in the simplified current-data contract.
    projectBatch: Text | None = None
    applicableCondition: Text | None = None
    marketReferenceCnyPerKwh: Price | None = None
    eligibleLimitKwh: Amount | None = None
    coalBenchmarkCnyPerKwh: Amount | None = None
    applicableRegionObjectIds: Annotated[list[UUID], Field(min_length=1, max_length=10000)]
    notes: Annotated[str, Field(strict=True, max_length=10000)] | None = None

    @model_validator(mode='after')
    def unique_regions(self):
        if len(set(self.applicableRegionObjectIds)) != len(self.applicableRegionObjectIds):
            raise ValueError('applicable regions must be unique')
        return self


class MechanismPriceRecord(CatalogModel):
    release: CatalogReleaseEnvelope
    data: MechanismPriceData

    @model_validator(mode='after')
    def identity(self):
        expected = ('5.0.0' if isinstance(self.data, MechanismPriceDataV5) else
                    '4.0.0' if isinstance(self.data, MechanismPriceDataV4) else
                    '3.0.0' if isinstance(self.data, MechanismPriceDataV3) else
                    '2.0.0' if isinstance(self.data, MechanismPriceDataV2) else '1.0.0')
        if self.release.category_code != 'MECHANISM_PRICE' or self.release.schema_version != expected:
            raise ValueError('mechanism category/schema mismatch')
        return self


class MechanismPriceRecordV2(MechanismPriceRecord):
    data: MechanismPriceDataV2


class MechanismPriceRecordV3(MechanismPriceRecord):
    data: MechanismPriceDataV3


class MechanismPriceRecordV4(MechanismPriceRecord):
    data: MechanismPriceDataV4


class MechanismPriceReleaseV5(CatalogReleaseEnvelope):
    # This version is category-local; do not widen the shared legacy envelope.
    schema_version: Literal['5.0.0'] = Field(alias='schemaVersion')


class MechanismPriceRecordV5(MechanismPriceRecord):
    release: MechanismPriceReleaseV5
    data: MechanismPriceDataV5


def current_mechanism_records(records):
    """Latest published/inactive revision per object, never fallback past a stop."""
    latest = {}
    for record in records:
        release = record['release']
        if release['status'] not in ('PUBLISHED', 'INACTIVE'):
            continue
        key = release['objectId']
        if key not in latest or release['version'] > latest[key]['release']['version']:
            latest[key] = record
    return [r for r in latest.values() if r['release']['status'] == 'PUBLISHED']


def select_mechanism(records, *, country_code, region_object_id, model_code,
                     project_type, project_batch, month, scope_type='GLOBAL', owner_oem_id=None):
    candidates = []
    for record in current_mechanism_records(records):
        release, data = record['release'], record['data']
        if (release['scopeType'], release.get('ownerOemId')) != (scope_type, owner_oem_id):
            continue
        if (data['countryCode'], data['regionObjectId'], data['modelCode'], data['projectType'], data['projectBatch']) != (
                country_code, region_object_id, model_code, project_type, project_batch):
            continue
        if month < data['effectiveFromMonth'] or (
                data['effectiveToMonthExclusive'] is not None and month >= data['effectiveToMonthExclusive']):
            continue
        candidates.append(record)
    status = 'AVAILABLE' if len(candidates) == 1 else 'AMBIGUOUS' if candidates else 'MISSING'
    return dict(status=status, record=deepcopy(candidates[0]) if len(candidates) == 1 else None)


def select_effective_mechanism(records, *, country_code, region_object_id, region_path,
        model_code, project_type, month, price_area_object_id=None, installation_scope=None,
        competition_category=None, scope_type='GLOBAL', owner_oem_id=None):
    """V4 only. Input path is a verified county/city/province chain, most local first.

    Missing project facts are not inferred from names or hidden batch choices.
    Different policy objects with equal priority remain ambiguous.
    """
    simplified = [r for r in records if r['release'].get('schemaVersion') == '5.0.0'
        and r['release']['status'] in ('PUBLISHED', 'INACTIVE')
        and (r['release']['scopeType'],r['release'].get('ownerOemId')) == (scope_type,owner_oem_id)
        and (r['data']['countryCode'],r['data']['regionObjectId'],r['data']['modelCode'],r['data']['projectType']) ==
            (country_code,region_object_id,model_code,project_type)
        and r['data']['effectiveFromMonth'] <= month
        and any(identity in region_path for identity in r['data']['applicableRegionObjectIds'])]
    if simplified:
        # V5 is an explicit published replacement, never inferred from note text.
        candidates=[]
        for record in current_mechanism_records(simplified):
            d=record['data']
            if d['effectiveToMonthExclusive'] is not None and month >= d['effectiveToMonthExclusive']:
                continue
            position=min(region_path.index(identity) for identity in d['applicableRegionObjectIds'] if identity in region_path)
            candidates.append(((-position,d['effectiveFromMonth']),record))
        if not candidates:
            return dict(status='MISSING',record=None,missingConditions=[])
        priority=max(row[0] for row in candidates)
        rows=[row[1] for row in candidates if row[0]==priority]
        known=[Decimal(row['data']['mechanismPriceCnyPerKwh']) for row in rows if row['data']['mechanismPriceCnyPerKwh'] is not None]
        if known:
            low=min(known)
            rows=[row for row in rows if row['data']['mechanismPriceCnyPerKwh'] is not None and Decimal(row['data']['mechanismPriceCnyPerKwh'])==low]
        return dict(status='AVAILABLE' if len(rows)==1 else 'AMBIGUOUS',record=deepcopy(rows[0]) if len(rows)==1 else None,missingConditions=[])
    candidates = []
    for record in current_mechanism_records(records):
        release, data = record['release'], record['data']
        app = data.get('applicability')
        if release.get('schemaVersion') != '4.0.0' or app is None:
            continue
        if (release['scopeType'], release.get('ownerOemId')) != (scope_type, owner_oem_id):
            continue
        if (data['countryCode'], data['regionObjectId'], data['modelCode'], data['projectType']) != (
                country_code, region_object_id, model_code, project_type):
            continue
        if month < data['effectiveFromMonth'] or (
                data['effectiveToMonthExclusive'] is not None and month >= data['effectiveToMonthExclusive']):
            continue
        if app['policyYearFrom'] is not None and app['policyYearFrom'] > int(month[:4]):
            continue
        positions = [region_path.index(r) for r in app['regionObjectIds'] if r in region_path]
        if not positions:
            continue
        missing = []
        if app['priceAreaObjectIds']:
            if price_area_object_id is None: missing.append('priceAreaObjectId')
            elif price_area_object_id not in app['priceAreaObjectIds']: continue
        reject = False
        for key, supplied in (('installationScope', installation_scope), ('competitionCategory', competition_category)):
            if app[key] != 'ANY':
                if supplied is None: missing.append(key)
                elif supplied != app[key]: reject = True
        if reject:
            continue
        candidates.append(((-min(positions), app['policyYearFrom'] or 0, data['effectiveFromMonth']), record, missing))
    if not candidates:
        return dict(status='MISSING', record=None, missingConditions=[])
    # Determine geographical/policy priority before requiring facts from a superseded cohort.
    priority = max(row[0] for row in candidates)
    selected = [row for row in candidates if row[0] == priority]
    missing = sorted({key for row in selected for key in row[2]})
    if missing:
        return dict(status='NEEDS_CONDITIONS', record=None, missingConditions=missing)
    return dict(status='AVAILABLE' if len(selected) == 1 else 'AMBIGUOUS',
                record=deepcopy(selected[0][1]) if len(selected) == 1 else None, missingConditions=[])


def plan_mechanism_publication(record):
    # Keep all historical releases. Current reads resolve by object revision;
    # distinct policy/cohort objects must never silently overwrite each other.
    return dict(record=deepcopy(record), replaceReleaseIds=[], boundaryUpdates=[])
