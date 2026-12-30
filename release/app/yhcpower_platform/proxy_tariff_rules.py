"""Published provincial component rules; missing policy values never become defaults."""
from copy import deepcopy
from decimal import Decimal, localcontext
from typing import Annotated, Literal
from uuid import UUID
from pydantic import Field, model_validator
from .catalog_core import CatalogModel, CatalogReleaseEnvelope

TIERS=('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')
COMPONENTS=('transmissionDistribution','lineLoss','systemOperation','governmentFund','otherFees')
Month=Annotated[str,Field(strict=True,pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')]
Text=Annotated[str,Field(strict=True,min_length=1,max_length=2000)]
Ratio=Annotated[str,Field(strict=True,pattern=r'^[0-9]{1,2}(\.[0-9]{1,8})?$')]

class ComponentParticipation(CatalogModel):
    transmissionDistribution: bool | None = None
    lineLoss: bool | None = None
    systemOperation: bool | None = None
    governmentFund: bool | None = None
    otherFees: bool | None = None

class RuleCalculation(CatalogModel):
    peakUpliftRatio: Ratio | None = None
    sharpEnabled: bool | None = None
    sharpUpliftRatio: Ratio | None = None
    sharpBase: Literal['PEAK','FLAT'] | None = None
    valleyReductionRatio: Ratio | None = None
    deepValleyEnabled: bool | None = None
    deepValleyReductionRatio: Ratio | None = None
    deepValleyBase: Literal['VALLEY','FLAT'] | None = None
    componentParticipation: ComponentParticipation
    @model_validator(mode='after')
    def limits(self):
        for k in ('peakUpliftRatio','sharpUpliftRatio','valleyReductionRatio','deepValleyReductionRatio'):
            value=getattr(self,k)
            if value is not None and Decimal(value)>(Decimal('1') if 'Reduction' in k else Decimal('10')):raise ValueError('浮动比例超出允许范围')
        return self
    def complete(self):
        return self.peakUpliftRatio is not None and self.valleyReductionRatio is not None and self.sharpEnabled is not None and self.deepValleyEnabled is not None and all(getattr(self.componentParticipation,k) is not None for k in COMPONENTS) and (not self.sharpEnabled or self.sharpUpliftRatio is not None and self.sharpBase is not None) and (not self.deepValleyEnabled or self.deepValleyReductionRatio is not None and self.deepValleyBase is not None)

def calculate_prices(calculation,components):
    """One component ledger, chained floating factors; no final-price multiplication."""
    c=calculation if isinstance(calculation,RuleCalculation) else RuleCalculation.model_validate(calculation)
    if not c.complete():raise ValueError('浮动比例、基准或费用参与条件尚未补齐')
    values={}
    import re
    for key in ('agencyPurchase',*COMPONENTS):
        raw=components.get(key)
        if not isinstance(raw,str) or not re.fullmatch(r'-?[0-9]{1,12}(\.[0-9]{1,12})?',raw):raise ValueError('需要明确的价格分项：'+key)
        values[key]=Decimal(raw)
    with localcontext() as ctx:
        ctx.prec=50
        floating=values['agencyPurchase']+sum((values[k] for k in COMPONENTS if getattr(c.componentParticipation,k)),Decimal(0))
        fixed=sum((values[k] for k in COMPONENTS if not getattr(c.componentParticipation,k)),Decimal(0))
        peak=Decimal(1)+Decimal(c.peakUpliftRatio);valley=Decimal(1)-Decimal(c.valleyReductionRatio)
        return dict(FLAT=floating+fixed,PEAK=floating*peak+fixed,VALLEY=floating*valley+fixed,
                    SHARP=floating*(peak if c.sharpBase=='PEAK' else 1)*(1+Decimal(c.sharpUpliftRatio))+fixed if c.sharpEnabled else None,
                    DEEP_VALLEY=floating*(valley if c.deepValleyBase=='VALLEY' else 1)*(1-Decimal(c.deepValleyReductionRatio))+fixed if c.deepValleyEnabled else None)

class RuleApplicability(CatalogModel):
    priceAreaObjectId: UUID | None = None
    userCategory: Text | None = None
    userType: Text | None = None
    voltageLevel: Text | None = None
    billingMode: Text | None = None
    taxIncluded: bool | None = None

class ProxyTariffRuleData(CatalogModel):
    countryCode: Annotated[str,Field(strict=True,pattern=r'^[A-Z]{2}$')]
    regionObjectId: UUID
    displayName: Text
    effectiveFromMonth: Month
    effectiveToMonthExclusive: Month | None
    applicability: RuleApplicability
    ruleDescription: Text | None
    calculation: RuleCalculation
    @model_validator(mode='after')
    def boundaries(self):
        if self.effectiveFromMonth.startswith('0000') or (self.effectiveToMonthExclusive or '').startswith('0000'):raise ValueError('月份年份无效')
        if self.effectiveToMonthExclusive and self.effectiveToMonthExclusive<=self.effectiveFromMonth:raise ValueError('截止月份必须晚于生效月份')
        return self

class ProxyTariffRuleRecord(CatalogModel):
    release: CatalogReleaseEnvelope
    data: ProxyTariffRuleData
    @model_validator(mode='after')
    def identity(self):
        if self.release.category_code!='PROXY_TARIFF_RULE' or self.release.schema_version!='1.0.0':raise ValueError('规则类别或版本不匹配')
        if self.release.business_month!=self.data.effectiveFromMonth or self.release.business_end_month!=self.data.effectiveToMonthExclusive:raise ValueError('生效月份不匹配')
        if self.release.valid_from!=self.data.effectiveFromMonth+'-01T00:00:00Z' or self.release.valid_to!=(self.data.effectiveToMonthExclusive+'-01T00:00:00Z' if self.data.effectiveToMonthExclusive else None):raise ValueError('发布有效期不匹配')
        if self.release.status.value=='PUBLISHED' and (not self.data.ruleDescription or not self.data.calculation.complete()):raise ValueError('规则说明及浮动设置尚未补齐')
        return self

def calculate_main_rule(record,components,requested_tiers):
    """The caller names actual TOU bands; unknown ratios never become zero."""
    import re
    if not requested_tiers or set(requested_tiers)-set(TIERS):raise ValueError('请求价档无效')
    coverage=rule_coverage(record)
    if record['data'].get('pricingMode','RATIO')!='RATIO' or set(requested_tiers)-set(coverage['availableTiers']):raise ValueError('所需价档比例或基准未提供，不能自动换算')
    c=MainRuleCalculation.model_validate(record['data']['calculation'])
    values={}
    for k in ('agencyPurchase',*COMPONENTS):
        value=components.get(k)
        if not isinstance(value,str) or not re.fullmatch(r'-?[0-9]{1,12}(\.[0-9]{1,12})?',value):raise ValueError('需要明确的价格分项：'+k)
        values[k]=Decimal(value)
    with localcontext() as ctx:
        ctx.prec=50
        floating=values['agencyPurchase']+sum((values[k] for k in COMPONENTS if getattr(c.componentParticipation,k)),Decimal(0))
        fixed=sum((values[k] for k in COMPONENTS if not getattr(c.componentParticipation,k)),Decimal(0))
        output={}
        for tier in requested_tiers:
            factor=Decimal(1)
            if tier in ('PEAK','SHARP') and (tier=='PEAK' or c.sharpBase=='PEAK'):factor*=1+Decimal(c.peakUpliftRatio)
            if tier in ('VALLEY','DEEP_VALLEY') and (tier=='VALLEY' or c.deepValleyBase=='VALLEY'):factor*=1-Decimal(c.valleyReductionRatio)
            if tier=='SHARP':factor*=1+Decimal(c.sharpUpliftRatio)
            if tier=='DEEP_VALLEY':factor*=1-Decimal(c.deepValleyReductionRatio)
            output[tier]=floating*factor+fixed
        return output


class MainRuleCalculation(RuleCalculation):
    @model_validator(mode='before')
    @classmethod
    def normalize_fee_switches(cls,value):
        # User decision 2026-10-31 applies only to the new current-main-rule contract.
        if not isinstance(value,dict):return value
        parts=value.get('componentParticipation',{})
        if not isinstance(parts,dict):return value
        if set(parts)-set(COMPONENTS):return value
        return {**value,'componentParticipation':{k:False if parts.get(k) is None else parts[k] for k in COMPONENTS}}

class MainRuleApplicability(RuleApplicability):
    # Existing city -> actual price-area records remain the geographic authority.
    priceAreaObjectIds: Annotated[list[UUID], Field(max_length=1000)] = Field(default_factory=list)
    @model_validator(mode='after')
    def distinct_areas(self):
        if len(set(self.priceAreaObjectIds)) != len(self.priceAreaObjectIds):raise ValueError('适用价区不可重复')
        if self.priceAreaObjectId is not None and self.priceAreaObjectIds:raise ValueError('单价区与多价区绑定只能选择一种')
        return self

class ProxyTariffMainRuleData(ProxyTariffRuleData):
    applicability: MainRuleApplicability
    areaKey: Annotated[str,Field(strict=True,pattern=r'^[A-Z0-9][A-Z0-9_-]{0,63}$')]
    areaName: Text
    sourceMonth: Month | None
    pricingMode: Literal['RATIO','MARKET','DIRECT_ANNOUNCED_PRICES','UNRESOLVED']
    archiveNotes: Annotated[str,Field(strict=True,max_length=20000)]
    calculation: MainRuleCalculation

class ProxyTariffMainRuleRecord(ProxyTariffRuleRecord):
    data: ProxyTariffMainRuleData
    @model_validator(mode='after')
    def identity(self):
        if self.release.category_code!='PROXY_TARIFF_RULE' or self.release.schema_version!='2.0.0':raise ValueError('区域主规则类别或版本不匹配')
        if self.release.business_month!=self.data.effectiveFromMonth or self.release.business_end_month!=self.data.effectiveToMonthExclusive:raise ValueError('发布月份不匹配')
        if self.release.valid_from!=self.data.effectiveFromMonth+'-01T00:00:00Z' or self.release.valid_to!=(self.data.effectiveToMonthExclusive+'-01T00:00:00Z' if self.data.effectiveToMonthExclusive else None):raise ValueError('发布有效期不匹配')
        if self.release.status.value=='PUBLISHED' and not self.data.ruleDescription:raise ValueError('请填写主规则说明')
        return self

def rule_coverage(record):
    """Published parameters and executable coefficients are explicitly distinct."""
    d=record['data'];c=d['calculation'];mode=d.get('pricingMode','RATIO')
    if mode!='RATIO':return dict(calculationStatus='EXTERNAL_PRICES_REQUIRED' if mode in ('MARKET','DIRECT_ANNOUNCED_PRICES') else 'INCOMPLETE',availableTiers=[],missingFields=['pricingMode' if mode=='UNRESOLVED' else 'externalTierPrices'])
    missing=[];tiers=['FLAT']
    for tier,key in [('PEAK','peakUpliftRatio'),('VALLEY','valleyReductionRatio')]:
        if c.get(key) is None:missing.append(key)
        else:tiers.append(tier)
    for tier,enabled,ratio,base,parent in [('SHARP','sharpEnabled','sharpUpliftRatio','sharpBase','PEAK'),('DEEP_VALLEY','deepValleyEnabled','deepValleyReductionRatio','deepValleyBase','VALLEY')]:
        if c.get(enabled) is None:missing.append(enabled)
        elif c[enabled]:
            fields=[k for k in (ratio,base) if c.get(k) is None];missing.extend(fields)
            if not fields and (c[base]=='FLAT' or parent in tiers):tiers.append(tier)
    missing.extend('componentParticipation.'+k for k in COMPONENTS if c['componentParticipation'].get(k) is None)
    return dict(calculationStatus='PARTIAL' if missing else 'READY',availableTiers=tiers,missingFields=missing)


def current_heads(records):
    heads={}
    for r in records:
        x=r['release']
        if x['status'] not in ('PUBLISHED','INACTIVE'):continue
        if x['objectId'] not in heads or heads[x['objectId']]['release']['version']<x['version']:heads[x['objectId']]=r
    return list(heads.values())

def select_rule(records,*,country,province,month,dimensions,scope_type='GLOBAL',owner_oem_id=None):
    matches=[]
    for r in current_heads(records):
        x,d=r['release'],r['data']
        if x['status']!='PUBLISHED' or (x['scopeType'],x.get('ownerOemId'))!=(scope_type,owner_oem_id):continue
        if (d['countryCode'],d['regionObjectId'])!=(country,province):continue
        if x.get('schemaVersion')=='2.0.0':
            if dimensions.get('areaKey') is not None and dimensions['areaKey']!=d['areaKey']:continue
        elif month<d['effectiveFromMonth'] or d['effectiveToMonthExclusive'] is not None and month>=d['effectiveToMonthExclusive']:continue
        applicability=d['applicability'];areas=applicability.get('priceAreaObjectIds',[])
        if areas and dimensions.get('priceAreaObjectId') is not None and dimensions['priceAreaObjectId'] not in areas:continue
        if any(v is not None and str(dimensions.get(k))!=str(v) for k,v in applicability.items() if k!='priceAreaObjectIds'):continue
        matches.append(r)
    return {'status':'AVAILABLE' if len(matches)==1 else 'AMBIGUOUS' if matches else 'MISSING','record':deepcopy(matches[0]) if len(matches)==1 else None}

def plan_rule_publication(record,records):
    d=record['data'];replace=[]
    for old in current_heads(records):
        r,x=old['release'],old['data']
        if r['status']!='PUBLISHED' or (r['scopeType'],r.get('ownerOemId'))!=(record['release']['scopeType'],record['release'].get('ownerOemId')):continue
        if (x['countryCode'],x['regionObjectId'])!=(d['countryCode'],d['regionObjectId']):continue
        if r.get('schemaVersion')=='2.0.0' and record['release'].get('schemaVersion')=='2.0.0':
            if x['areaKey']!=d['areaKey']:continue
            if r['objectId']!=record['release']['objectId']:raise ValueError('该区域已有当前主规则，请修订原规则')
            replace.append(r['releaseId']);continue
        overlap=all(a is None or b is None or str(a)==str(b) for k in set(x['applicability'])|set(d['applicability']) for a,b in [(x['applicability'].get(k),d['applicability'].get(k))])
        if not overlap or (x['effectiveToMonthExclusive'] or '9999-12')<=d['effectiveFromMonth'] or (d['effectiveToMonthExclusive'] or '9999-12')<=x['effectiveFromMonth']:continue
        if r['objectId']!=record['release']['objectId']:raise ValueError('同一省份、适用条件及有效期已有规则，请修订原规则或调整适用期')
        replace.append(r['releaseId'])
    return {'record':deepcopy(record),'replaceReleaseIds':replace,'boundaryUpdates':[]}
