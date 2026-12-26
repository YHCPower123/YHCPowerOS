"""WIND catalog data boundary and explicit selection policy.

These are module-boundary DTOs, not new Stable Product contracts. Regional
coefficients and calculation profiles are platform data, never product facts.
"""
from decimal import Decimal,ROUND_HALF_UP
from typing import Annotated,Literal
from uuid import UUID
import re

from pydantic import BaseModel,ConfigDict,Field,TypeAdapter,field_validator,model_validator

Quantity=Annotated[str,Field(pattern=r'^(0|[1-9][0-9]{0,29})(\.[0-9]{1,24})?$')]
Identity=Annotated[str,Field(min_length=36,max_length=36)]
ProductIdentity=Annotated[str,Field(min_length=1,max_length=160)]
Sha=Annotated[str,Field(pattern=r'^[a-f0-9]{64}$')]


class WindParametersError(ValueError):
    def __init__(self,code,status=409):
        super().__init__(code)
        self.code,self.status=code,status


class ParameterSource(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    sourceRef: str=Field(min_length=1,max_length=1000)
    sourceSha256: Sha


def _identity(value):
    if str(UUID(value))!=value:raise ValueError('canonical identity required')
    return value


def _product_identity(value):
    if value!=value.strip() or any(ord(c)<32 for c in value):raise ValueError('product identity required')
    return value


class RegionalParameter(ParameterSource):
    kind: Literal['REGIONAL']
    regionObjectId: Identity
    regionCode: str=Field(min_length=1,max_length=32,pattern=r'^[A-Za-z0-9_-]+$')
    regionLevel: Literal['PROVINCE','CITY','COUNTY']
    sourceCoefficient: str=Field(pattern=r'^(0|[1-9][0-9]?)\.[0-9]{6}$')
    referenceRegionName: str | None = Field(default=None, min_length=1, max_length=100)
    referenceHours: str | None = Field(default=None, pattern=r'^[0-9]+(?:\.[0-9]{1,24})?$')
    referenceStatisticsYear: int | None = Field(default=None, ge=1, le=9999)
    referencePrecision: str | None = Field(default=None, min_length=1, max_length=200)
    referenceHoursRange: str | None = Field(default=None, min_length=1, max_length=200)
    referenceRangeSource: str | None = Field(default=None, min_length=1, max_length=1000)
    _region=field_validator('regionObjectId')(_identity)

    @model_validator(mode='after')
    def validate_reference(self):
        point = (self.referenceRegionName, self.referenceHours, self.referenceStatisticsYear, self.referencePrecision)
        interval = (self.referenceHoursRange, self.referenceRangeSource)
        if any(value is not None for value in point) and any(value is None for value in point):
            raise ValueError('incomplete regional reference hours')
        if self.referenceHours is not None and not 0 < Decimal(self.referenceHours) <= 8760:
            raise ValueError('regional reference hours outside the published range')
        if any(value is not None for value in interval) and (any(value is None for value in interval) or self.referenceHours is None):
            raise ValueError('incomplete regional reference range')
        for value in (self.referenceRegionName, self.referencePrecision, *interval):
            if value is not None and (not value.strip() or value != value.strip()):
                raise ValueError('invalid regional reference text')
        return self


class ProductProfile(ParameterSource):
    kind: Literal['PROFILE']
    productId: ProductIdentity
    productConfigurationCode: str=Field(min_length=1,max_length=100)
    productConfigurationVersion: ProductIdentity
    profileVersion: str=Field(min_length=1,max_length=100)
    hubHeightM: Quantity
    hubHeightStatus: Literal['EXACT','APPROXIMATE_SOURCE_HEIGHT']
    terrainCode: Literal['DISTRIBUTED_COMPOSITE_TERRAIN','CENTRALIZED_COMPOSITE_TERRAIN']
    influenceFactor: str=Field(pattern=r'^(0|[1-9][0-9]?)\.[0-9]{4}$')
    provincesPassed: int=Field(ge=0)
    provincesTotal: int=Field(gt=0)
    maxAbsRelativeError: Quantity
    _product=field_validator('productId')(_product_identity)

    @model_validator(mode='after')
    def valid(self):
        if (Decimal(self.hubHeightM)<=0 or Decimal(self.influenceFactor)<=0
                or self.provincesPassed>self.provincesTotal):raise ValueError('invalid profile quantities')
        return self


class CurvePoint(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    windSpeedMS: Quantity
    powerKw: Quantity


class PowerCurve(ParameterSource):
    kind: Literal['CURVE']
    productId: ProductIdentity
    productConfigurationCode: str=Field(min_length=1,max_length=100)
    productConfigurationVersion: ProductIdentity
    curveVersion: str=Field(min_length=1,max_length=100)
    ratedPowerKw: Quantity
    cutInMS: Quantity
    ratedMS: Quantity
    cutOutMS: Quantity
    evidenceGrade: Literal['A','B','C','D']
    generationMethod: str=Field(min_length=1,max_length=200)
    points: list[CurvePoint]=Field(min_length=2,max_length=10000)
    _product=field_validator('productId')(_product_identity)

    @model_validator(mode='after')
    def valid(self):
        ci,rated,co,power=map(Decimal,(self.cutInMS,self.ratedMS,self.cutOutMS,self.ratedPowerKw))
        if not 0<=ci<rated<co or power<=0:raise ValueError('invalid curve boundary')
        last=None;points=[]
        for row in self.points:
            speed,p=Decimal(row.windSpeedMS),Decimal(row.powerKw)
            if (last is not None and speed<=last or p>power or speed>=co and p!=0):
                raise ValueError('invalid curve points')
            last=speed
            if speed<co:points.append((speed,p))
        if not points or points[0][0]>ci or (rated,power) not in points or points[-1][1]!=power:
            raise ValueError('incomplete curve')
        return self


Parameter=Annotated[RegionalParameter|ProductProfile|PowerCurve,Field(discriminator='kind')]
_adapter=TypeAdapter(Parameter)


def normalize_parameter(value):
    result=_adapter.validate_python(value).model_dump(mode='json', exclude_none=True)
    if result['kind']=='REGIONAL':
        result['calculationCoefficient']=format(Decimal(result['sourceCoefficient']).quantize(Decimal('0.0001'),rounding=ROUND_HALF_UP),'f')
    return result


def resolve_regional_parameter(records,country,location):
    """Only explicit verified ancestors; never guess parent IDs from prefixes."""
    if (type(country) is not str or len(country)!=2 or not country.isascii() or not country.isupper()
            or type(location) is not dict or set(location)!={'provinceObjectId','cityObjectId','countyObjectId'}):
        raise WindParametersError('WIND_LOCATION_INVALID',422)
    for level,key in (('COUNTY','countyObjectId'),('CITY','cityObjectId'),('PROVINCE','provinceObjectId')):
        region=location[key]
        if region is None:continue
        try:_identity(region)
        except (ValueError,TypeError,AttributeError):raise WindParametersError('WIND_LOCATION_INVALID',422) from None
        rows=[row for row in records if row['countryCode']==country and row['status']=='PUBLISHED'
            and row['configuration']['kind']=='REGIONAL' and row['configuration']['regionObjectId']==region
            and row['configuration']['regionLevel']==level]
        if len(rows)>1:raise WindParametersError('WIND_REGIONAL_PARAMETER_AMBIGUOUS')
        if rows:return rows[0]
    raise WindParametersError('WIND_REGIONAL_PARAMETER_MISSING',422)


def resolve_product_profile(records,country,product_id,parameter_id):
    rows=[r for r in records if r['countryCode']==country and r['status']=='PUBLISHED'
        and r['configuration']['kind']=='PROFILE' and r['configuration']['productId']==product_id]
    if parameter_id is not None:rows=[r for r in rows if r['parameterId']==parameter_id]
    if not rows:raise WindParametersError('WIND_PRODUCT_PROFILE_MISSING',422)
    if len(rows)>1:raise WindParametersError('WIND_HEIGHT_SELECTION_REQUIRED',422)
    return rows[0]


class WindParametersService:
    """Owned catalog actions; persistence alone cannot choose fallback values."""
    def __init__(self,repository,products=None,catalog=None):self.repository,self.products,self.catalog=repository,products,catalog

    async def _region_options(self,country):
        if self.catalog is None:raise WindParametersError('WIND_REGION_LOOKUP_UNAVAILABLE',503)
        # Identity-only current GEO lookup: this fixed technical date does not
        # select a tariff/business period. metadata_only owns that distinction.
        return await self.catalog.list_published_geo_options(country,'0001-01-01T00:00:00Z',metadata_only=True)

    async def _reference(self,country,configuration,regions=None):
        if configuration['kind']!='REGIONAL':return await self._product_reference(configuration)
        options=await self._region_options(country) if regions is None else regions
        if options.get('countryCode')!=country:raise WindParametersError('WIND_REGION_REFERENCE_INVALID',422)
        rows=[r for r in options['regions'] if r['regionObjectId']==configuration['regionObjectId']]
        if len(rows)!=1 or rows[0]['regionCode']!=configuration['regionCode'] or rows[0]['level']!=configuration['regionLevel']:
            raise WindParametersError('WIND_REGION_REFERENCE_INVALID',422)

    async def _product_reference(self,configuration):
        if configuration['kind']=='REGIONAL':return
        if self.products is None:raise WindParametersError('WIND_PRODUCT_LOOKUP_UNAVAILABLE',503)
        from ..product_catalog.service import ProductError
        try:product=await self.products.current(configuration['productId'])
        except ProductError as error:
            if error.status>=500:raise WindParametersError('WIND_PRODUCT_LOOKUP_UNAVAILABLE',503) from None
            raise WindParametersError('WIND_PRODUCT_REFERENCE_INVALID',422) from None
        draft=product.get('draft',{});facts=draft.get('parameters',{})
        if (product.get('productId')!=configuration['productId']
                or product.get('configurationVersion')!=configuration['productConfigurationVersion']
                or product.get('status')!='PUBLISHED' or product.get('ownership')!='PLATFORM'
                or draft.get('category')!='WIND' or facts.get('kind')!='WIND'
                or draft.get('model')!=configuration['productConfigurationCode']):
            raise WindParametersError('WIND_PRODUCT_REFERENCE_INVALID',422)
        if configuration['kind']=='CURVE':
            for parameter,fact in (('ratedPowerKw','ratedPowerKw'),('cutInMS','cutInSpeedMps'),
                    ('ratedMS','ratedSpeedMps'),('cutOutMS','cutOutSpeedMps')):
                raw=facts.get(fact)
                if not isinstance(raw,str):raise WindParametersError('WIND_PRODUCT_REFERENCE_INVALID',422)
                try:matches=Decimal(raw)==Decimal(configuration[parameter])
                except ArithmeticError:matches=False
                if not matches:raise WindParametersError('WIND_PRODUCT_REFERENCE_INVALID',422)

    @staticmethod
    def _scope(country,parameter_id=None):
        if type(country) is not str or re.fullmatch(r'[A-Z]{2}',country) is None:
            raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)
        if parameter_id is not None and (type(parameter_id) is not str or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_:.-]{0,119}',parameter_id) is None):
            raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)

    @staticmethod
    def _expected(value):
        if type(value) is not int or not 0<=value<9007199254740991:
            raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)

    async def state(self,country,parameter_id):
        self._scope(country,parameter_id)
        return await self.repository.state(country,parameter_id)

    async def list(self,country,kind,limit,offset):
        self._scope(country)
        if kind not in ('REGIONAL','PROFILE','CURVE') or type(limit) is not int or not 1<=limit<=200 or type(offset) is not int or not 0<=offset<=10000:
            raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)
        return await self.repository.list(country,kind,limit,offset)

    async def preview_delete(self,country,parameter_id):
        from .wind_repository import content_sha256
        state=await self.state(country,parameter_id)
        if state['revision']==0:raise WindParametersError('WIND_PARAMETER_NOT_FOUND',404)
        return dict(countryCode=country,parameterId=parameter_id,expectedRevision=state['revision'],fingerprint=content_sha256(state))

    async def delete(self,country,parameter_id,expected,fingerprint,actor):
        self._expected(expected);_identity(actor)
        preview=await self.preview_delete(country,parameter_id)
        if preview['expectedRevision']!=expected:raise WindParametersError('WIND_PARAMETER_REVISION_CONFLICT')
        if preview['fingerprint']!=fingerprint:raise WindParametersError('WIND_PARAMETER_DELETE_CONFIRMATION_REQUIRED',422)
        await self.repository.write('delete',country,parameter_id,expected,None,actor)
        return dict(deleted=True)

    async def current(self,country,parameter_id):
        record=(await self.state(country,parameter_id))['current']
        if record is None:raise WindParametersError('WIND_PARAMETER_NOT_FOUND',404)
        return record

    async def save(self,country,parameter_id,value,expected_revision,actor):
        self._scope(country,parameter_id);self._expected(expected_revision)
        _identity(actor)
        configuration=normalize_parameter(value)
        await self._reference(country,configuration)
        return await self.repository.write('save',country,parameter_id,expected_revision,configuration,actor)

    async def publish(self,country,parameter_id,expected_revision,actor):
        self._scope(country,parameter_id);self._expected(expected_revision);_identity(actor)
        state=await self.repository.state(country,parameter_id)
        if state['revision']!=expected_revision:raise WindParametersError('WIND_PARAMETER_REVISION_CONFLICT')
        if state['draft'] is None:raise WindParametersError('WIND_PARAMETER_DRAFT_MISSING',422)
        # Revalidate stored draft; never trust a derived value supplied by a client.
        source={k:v for k,v in state['draft'].items() if k!='calculationCoefficient'}
        if normalize_parameter(source)!=state['draft']:raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)
        await self._reference(country,state['draft'])
        return await self.repository.write('publish',country,parameter_id,expected_revision,None,actor)

    async def stop(self,country,parameter_id,expected_revision,actor):
        self._scope(country,parameter_id);self._expected(expected_revision);_identity(actor)
        return await self.repository.write('stop',country,parameter_id,expected_revision,None,actor)

    async def head(self,country):
        self._scope(country)
        return await self.repository.head(country)

    async def changes(self,country,after,through,limit):
        self._scope(country)
        if (any(type(v) is not int for v in (after,through,limit))
                or not 0<=after<=through<=9007199254740991 or not 1<=limit<=200):
            raise WindParametersError('WIND_PARAMETER_INPUT_INVALID',422)
        return await self.repository.changes(country,after,through,limit)

    async def records(self,country):
        """One pinned published projection via the same bounded distribution read."""
        target=(await self.head(country))['windRevision'];after=0;records=[]
        while after<target:
            page=await self.changes(country,after,target,200)
            if len(records)+len(page['items'])>10000:raise WindParametersError('WIND_PARAMETERS_RESPONSE_TOO_LARGE',503)
            records.extend(r['record'] for r in page['items'] if r['record'] is not None)
            if page['nextRevision']<=after:raise WindParametersError('WIND_PARAMETERS_STORAGE_UNAVAILABLE',503)
            after=page['nextRevision']
        if (await self.head(country))['windRevision']!=target:raise WindParametersError('WIND_PARAMETERS_TARGET_CHANGED')
        return records

    async def import_records(self,country,records,actor):
        """Explicit initial-source use case only, no HTTP bulk-write endpoint."""
        self._scope(country);_identity(actor)
        if type(records) is not list or not 1<=len(records)<=200:
            raise WindParametersError('WIND_PARAMETER_IMPORT_INVALID',422)
        normalized=[];seen=set();regions=None
        for record in records:
            if type(record) is not dict or set(record)!={'parameterId','configuration'}:
                raise WindParametersError('WIND_PARAMETER_IMPORT_INVALID',422)
            identity=record['parameterId'];self._scope(country,identity)
            if identity in seen:raise WindParametersError('WIND_PARAMETER_IMPORT_INVALID',422)
            seen.add(identity)
            configuration=record['configuration']
            if type(configuration) is not dict:raise WindParametersError('WIND_PARAMETER_IMPORT_INVALID',422)
            source={k:v for k,v in configuration.items() if k!='calculationCoefficient'}
            value=normalize_parameter(source)
            if value!=configuration:raise WindParametersError('WIND_PARAMETER_IMPORT_INVALID',422)
            if value['kind']=='REGIONAL' and regions is None:regions=await self._region_options(country)
            await self._reference(country,value,regions)
            normalized.append(dict(parameterId=identity,configuration=value))
        # Every item is validated before the owned adapter opens one transaction.
        return await self.repository.import_records(country,normalized,actor)
