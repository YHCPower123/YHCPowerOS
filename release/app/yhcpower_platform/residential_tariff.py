"""Residential facts in retail v2. No billing, TOU inheritance or override evaluation."""
from __future__ import annotations

from copy import deepcopy
from datetime import date
import json
import re
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID, uuid4

from pydantic import Field, AfterValidator, model_validator, model_serializer
from .catalog_core import CatalogReleaseEnvelope
from .tou_period import CatalogBoundaryModel

DecimalText = Annotated[str, Field(strict=True, pattern=r'^[0-9]+(?:\.[0-9]+)?$')]


def calendar_date(value: str) -> str:
    if len(value) != 10 or date.fromisoformat(value).isoformat() != value:
        raise ValueError('SCHEMA_INVALID:calendarDate')
    return value


def month_day(value: str) -> str:
    calendar_date('2000-'+value)
    return value

DateText = Annotated[str, AfterValidator(calendar_date)]
MonthDay = Annotated[str, AfterValidator(month_day)]
YearMonth = Annotated[str, Field(strict=True, pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')]


class PriceFact(CatalogBoundaryModel):
    status: Literal['KNOWN', 'UNKNOWN', 'NOT_APPLICABLE']
    value: DecimalText | None

    @model_validator(mode='after')
    def consistent(self) -> Self:
        if (self.status == 'KNOWN') != (self.value is not None):
            raise ValueError('SCHEMA_INVALID:priceStatusValue')
        return self


class PeriodPrices(CatalogBoundaryModel):
    peak: PriceFact = Field(alias='PEAK')
    flat: PriceFact = Field(alias='FLAT')
    valley: PriceFact = Field(alias='VALLEY')


class TimeInterval(CatalogBoundaryModel):
    start_minute: int = Field(ge=0, lt=1440, strict=True)
    end_minute: int = Field(gt=0, le=1440, strict=True)

    @model_validator(mode='after')
    def ordered(self) -> Self:
        if self.start_minute >= self.end_minute:
            raise ValueError('SCHEMA_INVALID:periodInterval')
        return self


class PeriodFact(CatalogBoundaryModel):
    status: Literal['KNOWN', 'UNKNOWN', 'NOT_APPLICABLE']
    intervals: tuple[TimeInterval, ...]

    @model_validator(mode='after')
    def consistent(self) -> Self:
        if (self.status == 'KNOWN') != bool(self.intervals):
            raise ValueError('SCHEMA_INVALID:periodStatusValue')
        ordered = sorted(self.intervals, key=lambda x: x.start_minute)
        if any(a.end_minute > b.start_minute for a, b in zip(ordered, ordered[1:])):
            raise ValueError('SCHEMA_INVALID:overlappingIntervals')
        return self


class PeriodFacts(CatalogBoundaryModel):
    peak: PeriodFact = Field(alias='PEAK')
    flat: PeriodFact = Field(alias='FLAT')
    valley: PeriodFact = Field(alias='VALLEY')


class CalendarYear(CatalogBoundaryModel):
    kind: Literal['CALENDAR_YEAR']


class Unknown(CatalogBoundaryModel):
    kind: Literal['UNKNOWN']


class NotApplicable(CatalogBoundaryModel):
    kind: Literal['NOT_APPLICABLE']


class MeteringYear(CatalogBoundaryModel):
    kind: Literal['METERING_YEAR']
    anchor_month_day: MonthDay | None
    boundary_description: str = Field(min_length=1)


class BillingMonth(CatalogBoundaryModel):
    kind: Literal['BILLING_MONTH']
    boundary_description: str = Field(min_length=1)

Cycle = Annotated[CalendarYear | MeteringYear | BillingMonth | Unknown | NotApplicable, Field(discriminator='kind')]


class AllYear(CatalogBoundaryModel):
    kind: Literal['ALL_YEAR']


class Months(CatalogBoundaryModel):
    kind: Literal['MONTHS']
    months: tuple[Annotated[int, Field(strict=True, ge=1, le=12)], ...] = Field(min_length=1, max_length=12)

    @model_validator(mode='after')
    def unique(self) -> Self:
        if len(set(self.months)) != len(self.months):
            raise ValueError('SCHEMA_INVALID:duplicateMonths')
        return self


class DateRange(CatalogBoundaryModel):
    kind: Literal['DATE_RANGE']
    start_month_day: MonthDay
    end_month_day_exclusive: MonthDay

    @model_validator(mode='after')
    def nonempty(self) -> Self:
        if self.start_month_day == self.end_month_day_exclusive:
            raise ValueError('SCHEMA_INVALID:emptySeasonRange')
        return self

SeasonRule = Annotated[AllYear | Months | DateRange | Unknown, Field(discriminator='kind')]


class ResidentialTier(CatalogBoundaryModel):
    lower_exclusive_kwh: DecimalText | Literal['UNKNOWN']
    upper_inclusive_kwh: DecimalText | Literal['UNKNOWN'] | None
    all_day_price: PriceFact
    prices: PeriodPrices

    @model_validator(mode='after')
    def bounds(self) -> Self:
        if self.upper_inclusive_kwh not in (None, 'UNKNOWN') and self.lower_exclusive_kwh != 'UNKNOWN' and Decimal(self.upper_inclusive_kwh) <= Decimal(self.lower_exclusive_kwh):
            raise ValueError('SCHEMA_INVALID:tierBounds')
        return self


class ResidentialSeason(CatalogBoundaryModel):
    season_id: str = Field(min_length=1, max_length=128)
    applicability: SeasonRule
    periods: PeriodFacts
    tiers: tuple[ResidentialTier, ...] = Field(min_length=1)

    @model_validator(mode='after')
    def bounds(self) -> Self:
        # L1 < U1 <= L2 < U2 ... . Unknown endpoints do not erase
        # inequalities between the endpoints that are actually known.
        previous = None
        strict = False
        for index, tier in enumerate(self.tiers):
            if tier.upper_inclusive_kwh is None and index != len(self.tiers)-1:
                raise ValueError('SCHEMA_INVALID:overlappingTiers')
            for position, boundary in enumerate((tier.lower_exclusive_kwh,tier.upper_inclusive_kwh)):
                strict = strict or position == 1
                if boundary in (None, 'UNKNOWN'):continue
                value = Decimal(boundary)
                if previous is not None and (value < previous or (strict and value == previous)):
                    raise ValueError('SCHEMA_INVALID:overlappingTiers')
                previous = value
                strict = False
        return self


class SyntheticProvenance(CatalogBoundaryModel):
    kind: Literal['SYNTHETIC']
    record_id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    field_paths: dict[str, str]


class SourceProvenance(CatalogBoundaryModel):
    kind: Literal['SOURCE_REVIEW']
    library_file_id: str = Field(pattern=r'^libfile_')
    record_id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    research_cutoff: DateText
    ready_for_production_import: Literal[False]
    field_paths: dict[str, str]

class FileProvenance(CatalogBoundaryModel):
    """User supplied values: identifies the workbook, never an official source."""
    kind: Literal['USER_FILE']
    record_id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    file_sha256: str = Field(pattern=r'^[0-9a-f]{64}$')
    field_paths: dict[str, str]


Provenance = Annotated[SyntheticProvenance | SourceProvenance | FileProvenance, Field(discriminator='kind')]


class PriceAreaReference(CatalogBoundaryModel):
    from_month: YearMonth
    to_month_exclusive: YearMonth | None
    price_area_release_id: UUID

    @model_validator(mode='after')
    def window(self) -> Self:
        if self.to_month_exclusive is not None and self.to_month_exclusive <= self.from_month:
            raise ValueError('SCHEMA_INVALID:priceAreaReferenceWindow')
        return self


class ResidentialTariffData(CatalogBoundaryModel):
    country_code: str = Field(pattern=r'^[A-Z]{2}$')
    price_area_object_id: UUID
    price_area_release_id: UUID
    price_area_references: tuple[PriceAreaReference, ...] = Field(default_factory=tuple, min_length=1)
    use_purpose: Literal['RESIDENTIAL']
    voltage_band: Literal['LT_1_KV']
    scheme_code: str = Field(pattern=r'^[A-Z][A-Z0-9_]{1,63}$')
    display_name: str = Field(min_length=1, max_length=256)
    effective_from_month: YearMonth
    effective_to_month_exclusive: YearMonth | None
    currency: str = Field(pattern=r'^[A-Z]{3}$')
    energy_unit: str
    tax_treatment: Literal['INCLUDED', 'EXCLUDED', 'UNKNOWN']
    cycle: Cycle
    seasons: tuple[ResidentialSeason, ...] = Field(min_length=1)
    provenance: Provenance
    source_notes: str = ''

    @model_serializer(mode='wrap')
    def omit_legacy_map(self, handler, info):
        value=handler(self)
        if not self.price_area_references:
            value.pop('priceAreaReferences' if info.by_alias else 'price_area_references',None)
        return value

    @model_validator(mode='after')
    def consistent(self) -> Self:
        refs=self.price_area_references
        if refs:
            if refs[0].price_area_release_id!=self.price_area_release_id or refs[0].from_month>self.effective_from_month:
                raise ValueError('SCHEMA_INVALID:priceAreaReferenceCoverage')
            if any(a.to_month_exclusive!=b.from_month for a,b in zip(refs,refs[1:])):
                raise ValueError('SCHEMA_INVALID:priceAreaReferenceContinuity')
            if refs[-1].to_month_exclusive is not None and (self.effective_to_month_exclusive is None or refs[-1].to_month_exclusive<self.effective_to_month_exclusive):
                raise ValueError('SCHEMA_INVALID:priceAreaReferenceCoverage')
        if self.effective_from_month < '2023-01':
            raise ValueError('SCHEMA_INVALID:policyMonthBeforeDataset')
        if self.country_code in ('CN','VN') and self.currency != {'CN':'CNY','VN':'VND'}[self.country_code]:
            raise ValueError('SCHEMA_INVALID:countryCurrency')
        if self.energy_unit != f'{self.currency}/kWh':
            raise ValueError('SCHEMA_INVALID:currencyEnergyUnit')
        if len({x.season_id for x in self.seasons}) != len(self.seasons):
            raise ValueError('SCHEMA_INVALID:duplicateSeasons')
        return self


def residential_price_area_reference(data: dict, business_month: str) -> dict:
    """Select immutable GEO evidence; never rewrite the policy or scalar anchor."""
    from .catalog_runtime.monthly_catalog import require_month
    require_month(business_month)
    ResidentialTariffData.model_validate(data)
    if business_month<data['effectiveFromMonth'] or (data['effectiveToMonthExclusive'] is not None and business_month>=data['effectiveToMonthExclusive']):
        raise ValueError('SCHEMA_INVALID:priceAreaReferenceOutsidePolicy')
    refs=data.get('priceAreaReferences') or [{'fromMonth':data['effectiveFromMonth'],
        'toMonthExclusive':data['effectiveToMonthExclusive'],'priceAreaReleaseId':data['priceAreaReleaseId']}]
    return deepcopy(next(r for r in refs if r['fromMonth']<=business_month and
        (r['toMonthExclusive'] is None or business_month<r['toMonthExclusive'])))


class ResidentialTariffReleaseRecord(CatalogBoundaryModel):
    release: CatalogReleaseEnvelope
    data: ResidentialTariffData

    @model_validator(mode='after')
    def identity(self) -> Self:
        r, d = self.release, self.data
        if r.category_code != 'RETAIL_TOU_TARIFF' or r.schema_version != '2.0.0':
            raise ValueError('SCHEMA_INVALID:residentialSchema')
        if r.scope_type != 'GLOBAL' or r.owner_oem_id is not None:
            raise ValueError('SCHEMA_INVALID:residentialGlobalScope')
        boundary_end = d.effective_to_month_exclusive
        if boundary_end is not None and boundary_end <= d.effective_from_month:
            if r.status != 'DRAFT':
                raise ValueError('SCHEMA_INVALID:policyMonthReviewRequired')
            boundary_end = None  # Technical draft envelope; unresolved source window remains in data.
        if r.business_month != d.effective_from_month or r.business_end_month != boundary_end or r.stopped_from_month is not None:
            raise ValueError('SCHEMA_INVALID:residentialMonthEnvelope')
        # User-authoritative policy months; audit timestamps only encode month starts.
        if r.valid_from != d.effective_from_month+'-01T00:00:00Z' or r.valid_to != (boundary_end+'-01T00:00:00Z' if boundary_end else None):
            raise ValueError('SCHEMA_INVALID:residentialMonthEnvelope')
        return self


def residential_key(record: dict) -> tuple:
    r, d = record['release'], record['data']
    return r['scopeType'], r.get('ownerOemId'), d['countryCode'], d['priceAreaObjectId'], d['schemeCode']


def normalize_policy_month(value: str | None, *, start: bool) -> str | None:
    """Day precision is not a business validation requirement for this dataset."""
    if value is None or value == '':
        return '2023-01' if start else None
    if not isinstance(value, str) or re.fullmatch(r'[0-9]{4}-(0[1-9]|1[0-2])(?:-[0-9]{2})?', value) is None or value[:4] == '0000':
        from .catalog_runtime.models import CatalogRuntimeError
        raise CatalogRuntimeError('SCHEMA_INVALID', 'Policy month must be YYYY-MM.', status_code=422)
    month = value[:7]
    return max('2023-01', month) if start else month


def normalize_residential_draft(record: dict) -> dict:
    result = deepcopy(record)
    d, r = result['data'], result['release']
    # 2026-10-06 confirmed CN business policy; original source wording stays intact.
    if d.get('countryCode') == 'CN':
        d['taxTreatment'] = 'INCLUDED'
    d.setdefault('sourceNotes', '')
    raw_start, raw_end = d.get('effectiveFromMonth'), d.get('effectiveToMonthExclusive')
    start, end = normalize_policy_month(raw_start, start=True), normalize_policy_month(raw_end, start=False)
    d.update(effectiveFromMonth=start, effectiveToMonthExclusive=end)
    if (raw_start, raw_end) != (start, end):
        note = {'原输入开始': raw_start, '原输入结束（右开）': raw_end, '系统开始月': start, '系统结束月（右开）': end,
                '规则': '2026-10-03用户修订：缺开始或早于2023归2023-01；其他取明确月份，原政策日不改。'}
        d['sourceNotes'] = d.get('sourceNotes', '')+'\n政策月份归一化：'+json.dumps(note, ensure_ascii=False)
    boundary_end = end if end is None or end > start else None
    r.update(businessMonth=start, businessEndMonth=boundary_end, stoppedFromMonth=None,
             validFrom=start+'-01T00:00:00Z', validTo=boundary_end+'-01T00:00:00Z' if boundary_end else None)
    return result


def residential_consumer_record(record: dict) -> dict:
    """Backend-only trace notes never enter consumer APIs or distribution chunks."""
    result = deepcopy(record)
    if result['release']['categoryCode'] == 'RETAIL_TOU_TARIFF' and result['release']['schemaVersion'] == '2.0.0':
        result['data'].pop('sourceNotes', None)
    return result


def plan_residential_publication(draft: dict, records: list[dict]) -> dict:
    """Replace this object's months; keep the next explicit policy and prior facts."""
    from .catalog_runtime.models import CatalogRuntimeError
    planned = deepcopy(draft)
    d = planned['data']
    if d.get('countryCode') == 'CN':
        d['taxTreatment'] = 'INCLUDED'
    siblings = [r for r in records if r['release']['schemaVersion'] == '2.0.0' and
                r['release']['status'] == 'PUBLISHED' and residential_key(r) == residential_key(draft)]
    if d['effectiveToMonthExclusive'] is not None and d['effectiveToMonthExclusive'] <= d['effectiveFromMonth']:
        raise CatalogRuntimeError('RESIDENTIAL_MONTH_REVIEW_REQUIRED', 'Policy has no unique usable month window; keep this draft for Admin review.', status_code=409)
    for other in siblings:
        if other['data']['effectiveFromMonth'] == d['effectiveFromMonth'] and other['data']['provenance']['recordId'] != d['provenance']['recordId']:
            raise CatalogRuntimeError('RESIDENTIAL_MONTH_REVIEW_REQUIRED', 'Different policies start in the same month; keep this draft for Admin review.', status_code=409)
    future = [r['data']['effectiveFromMonth'] for r in siblings if r['data']['effectiveFromMonth'] > d['effectiveFromMonth']]
    if d['effectiveToMonthExclusive'] is None and future:
        d['effectiveToMonthExclusive'] = min(future)
        planned['release'].update(validTo=min(future)+'-01T00:00:00Z', businessEndMonth=min(future))
        d['sourceNotes'] = d.get('sourceNotes','')+'\n政策月份归一化：未明确截止，系统范围延续至下一明确政策月 '+min(future)+'（不含）；原政策来源不变。'
    replaced, retained = [], []
    for other in siblings:
        p = other['data']
        if not ((p['effectiveToMonthExclusive'] is None or d['effectiveFromMonth'] < p['effectiveToMonthExclusive']) and
                (d['effectiveToMonthExclusive'] is None or p['effectiveFromMonth'] < d['effectiveToMonthExclusive'])):
            continue
        if other['release']['objectId'] != draft['release']['objectId']:
            raise CatalogRuntimeError('CURRENT_FORMAL_VALUE_CONFLICT', 'Residential policy months overlap; copy the existing object to maintain it.', status_code=409)
        replaced.append(other['release']['releaseId'])
        windows = []
        if p['effectiveFromMonth'] < d['effectiveFromMonth']:
            windows.append((p['effectiveFromMonth'], d['effectiveFromMonth']))
        if d['effectiveToMonthExclusive'] is not None and (p['effectiveToMonthExclusive'] is None or d['effectiveToMonthExclusive'] < p['effectiveToMonthExclusive']):
            windows.append((d['effectiveToMonthExclusive'], p['effectiveToMonthExclusive']))
        for start, end in windows:
            kept = deepcopy(other)
            kept['data'].update(effectiveFromMonth=start, effectiveToMonthExclusive=end)
            kept['release'].update(releaseId=str(uuid4()), status='DRAFT', validFrom=start+'-01T00:00:00Z',
                validTo=end+'-01T00:00:00Z' if end else None, businessMonth=start, businessEndMonth=end,
                publishedAt=None, publishedBy=None, createdAt=draft['release']['createdAt'], createdBy=draft['release']['createdBy'])
            for source in kept['release']['sourceRefs']:
                source['sourceId'] = str(uuid4())
            retained.append(kept)
    return {'record': planned, 'replaceReleaseIds': replaced, 'boundaryUpdates': [], 'residentialRetainedRecords': retained}


def select_automatic_residential(records, business_month, *, time_of_use=False, region_object_id=None, regions=(), bindings=()):
    """User-confirmed baseline/explicit TOU; retain exact records and unknown facts."""
    if not records:return {'status':'MISSING','record':None}
    ids={r['release']['releaseId']:r['release']['objectId'] for r in regions}
    parents={r['release']['objectId']:ids.get(r['data'].get('parentRegionReleaseId')) for r in regions}
    def contains(parent, child):
        seen=set()
        while child and child not in seen:
            if child==parent:return True
            seen.add(child);child=parents.get(child)
        return False
    def explicit(record):
        b=next((b for b in bindings if b['countryCode']==record['data']['countryCode'] and b['objectId']==record['release']['objectId']),None)
        return b and any(contains(id,region_object_id) for id in b['regionObjectIds']) and not any(contains(id,region_object_id) for id in b['excludedRegionObjectIds'])
    bound={b['objectId'] for b in bindings if b['countryCode']==records[0]['data']['countryCode']}
    own=[r for r in records if explicit(r)] if region_object_id else []
    # A city with its own price uses that one; every other place uses the price of the whole area.
    scoped=own or [r for r in records if r['release']['objectId'] not in bound] or records
    def mode_seasons(record):
        return [s for s in record['data']['seasons'] if any(any(f['status']!='NOT_APPLICABLE' for f in t['prices'].values()) if time_of_use else t['allDayPrice']['status']!='NOT_APPLICABLE' for t in s['tiers'])]
    mode=[r for r in scoped if mode_seasons(r)]
    reason=None
    if not mode:reason='RESIDENTIAL_TOU_NOT_AVAILABLE' if time_of_use else 'RESIDENTIAL_BASELINE_NOT_AVAILABLE'
    month=int(business_month[5:]);unknown=False;date_required=False;rows=[]
    for record in mode:
        applicable=False
        for season in mode_seasons(record):
            a=season['applicability'];unknown|=a['kind']=='UNKNOWN';date_required|=a['kind']=='DATE_RANGE'
            applicable|=a['kind']=='ALL_YEAR' or (a['kind']=='MONTHS' and month in a['months'])
        if applicable:rows.append(record)
    if reason is None:
        if date_required:reason='RESIDENTIAL_DATE_REQUIRED'
        elif unknown:reason='RESIDENTIAL_SEASON_REQUIRED'
        elif not rows:reason='RESIDENTIAL_SEASON_NOT_COVERED'
        elif len(rows)>1:
            regional=any(any(b['countryCode']==r['data']['countryCode'] and b['objectId']==r['release']['objectId'] for b in bindings) for r in rows)
            reason='RESIDENTIAL_REGION_REQUIRED' if regional else 'RESIDENTIAL_APPLICABILITY_UNRESOLVED'
    return {'status':'UNRESOLVED','reason':reason,'record':None} if reason else {'status':'RESOLVED','record':residential_consumer_record(rows[0])}
