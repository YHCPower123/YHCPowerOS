"""Country-owned financial rule; no executable formula or current-value fallback."""
from typing import Annotated,Literal
from decimal import Decimal
from pydantic import BaseModel,ConfigDict,Field,model_validator
from ..catalog_core import SourceRef
import hashlib,json

CATEGORY='FINANCIAL_CALCULATION_PLUGIN'
KEY='COUNTRY_FINANCE_DEFAULT'
PROJECTS=['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']
TAX_FIELDS=['vatRatio','localEducationRatio','cityConstructionRatio','educationRatio','propertyRatio','landUseRatio','incomeTaxRatio']
class FinancialError(ValueError):
 def __init__(self,code,status=409,missing=None):super().__init__(code);self.code=code;self.status=status;self.missing=list(missing or [])
class Closed(BaseModel):model_config=ConfigDict(extra='forbid',strict=True,frozen=True)
Text=Annotated[str,Field(strict=True,min_length=1,max_length=1000,pattern=r'\S')]
Hash=Annotated[str,Field(strict=True,pattern=r'^[a-f0-9]{64}$')]
Country=Annotated[str,Field(strict=True,pattern=r'^[A-Z]{2}$')]
Ratio=Annotated[str,Field(strict=True,max_length=64,pattern=r'^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,24})?$')]
class TaxRates(Closed):
 vatRatio:Ratio|None
 localEducationRatio:Ratio|None
 cityConstructionRatio:Ratio|None
 educationRatio:Ratio|None
 propertyRatio:Ratio|None
 landUseRatio:Ratio|None
 incomeTaxRatio:Ratio|None
 @model_validator(mode='after')
 def bounds(self):
  if any(v is not None and Decimal(v)>1 for v in self.model_dump().values()):raise ValueError('FINANCIAL_TAX_RATIO_INVALID')
  return self
class TaxTiers(Closed):
 LOW:TaxRates
 MIDDLE:TaxRates
 HIGH:TaxRates
class Parameters(Closed):
 pluginCode:Literal['COUNTRY_FINANCE_DEFAULT']
 taxMethodVersion:Literal['CN_FIRST_YEAR_PROFIT_TIERS_V1']|None
 tiers:TaxTiers
class Configuration(Closed):
 category:Literal['FINANCIAL_CALCULATION_PLUGIN']
 countryCode:Country
 presetKey:Literal['COUNTRY_FINANCE_DEFAULT']
 name:Text
 projectTypes:Annotated[list[Literal['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']],Field(min_length=3,max_length=3)]
 contractVersion:Literal['1.0.0']
 methodVersion:Literal['MODEL_FINANCIAL_STATEMENTS_V1']
 sourceRefs:Annotated[list[SourceRef],Field(max_length=100)]
 parameters:Parameters
 @model_validator(mode='after')
 def scope(self):
  if set(self.projectTypes)!=set(PROJECTS):raise ValueError('FINANCIAL_PROJECT_SCOPE_INVALID')
  if self.parameters.taxMethodVersion=='CN_FIRST_YEAR_PROFIT_TIERS_V1' and self.countryCode!='CN':raise ValueError('FINANCIAL_COUNTRY_METHOD_INVALID')
  return self
class FinancialReference(Closed):
 objectId:Annotated[str,Field(pattern=r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')]
 releaseId:Annotated[str,Field(pattern=r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')]
 version:Annotated[int,Field(strict=True,ge=1,le=9007199254740991)]
 countryCode:Country
 presetKey:Literal['COUNTRY_FINANCE_DEFAULT']
 name:Text
 contractVersion:Literal['1.0.0']
 methodVersion:Literal['MODEL_FINANCIAL_STATEMENTS_V1']
 contentSha256:Hash
class FinancialBinding(Closed):
 schemaVersion:Literal[1]
 countryCode:Country
 reference:FinancialReference
 taxMethodVersion:Literal['CN_FIRST_YEAR_PROFIT_TIERS_V1']
 financeMethodVersion:Literal['MODEL_FINANCIAL_STATEMENTS_V1']
 runtimeIdentity:Hash
 adoptionRevision:Annotated[int,Field(strict=True,ge=1,le=9007199254740991)]
 @model_validator(mode='after')
 def scope(self):
  if self.countryCode!=self.reference.countryCode or self.countryCode!='CN':raise ValueError('FINANCIAL_BINDING_SCOPE_INVALID')
  return self
def normalize_configuration(raw):return Configuration.model_validate(raw).model_dump(mode='json',by_alias=True)
def publication_missing_fields(raw):
 v=normalize_configuration(raw);missing=[] if v['sourceRefs'] else ['sourceRefs']
 if v['parameters']['taxMethodVersion'] is None:missing.append('parameters.taxMethodVersion')
 for band in ['LOW','MIDDLE','HIGH']:
  for key in TAX_FIELDS:
   if v['parameters']['tiers'][band][key] is None:missing.append('parameters.tiers.'+band+'.'+key)
 return missing
def canonical(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
def content_sha256(value):return hashlib.sha256(canonical(value).encode('utf8')).hexdigest()
def initial_template(country):
 if type(country) is not str or len(country)!=2 or not country.isascii() or not country.isupper() or not country.isalpha():raise FinancialError('FINANCIAL_SCOPE_INVALID',422)
 return dict(category=CATEGORY,countryCode=country,presetKey=KEY,name='中国税率' if country=='CN' else country+'税率',projectTypes=list(PROJECTS),contractVersion='1.0.0',methodVersion='MODEL_FINANCIAL_STATEMENTS_V1',sourceRefs=[],parameters=dict(pluginCode=KEY,taxMethodVersion='CN_FIRST_YEAR_PROFIT_TIERS_V1' if country=='CN' else None,tiers={b:{k:None for k in TAX_FIELDS} for b in ['LOW','MIDDLE','HIGH']}))
