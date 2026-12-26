"""Published settings for the fixed, in-memory analysis implementation."""
from typing import Annotated,Literal
from decimal import Decimal
from pydantic import BaseModel,ConfigDict,Field,model_validator
from ..catalog_core import SourceRef
import hashlib,json
CATEGORY='OPTIMIZATION_ANALYSIS_PLUGIN'
KEY='OPTIMIZATION_SENSITIVITY'
PROJECTS=['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']
class OptimizationError(ValueError):
 def __init__(self,code,status=409,missing=None):super().__init__(code);self.code=code;self.status=status;self.missing=list(missing or [])
class Closed(BaseModel):model_config=ConfigDict(extra='forbid',strict=True,frozen=True)
Text=Annotated[str,Field(min_length=1,max_length=1000,pattern=r'\S')]
class Parameters(Closed):
 pluginCode:Literal['OPTIMIZATION_SENSITIVITY']
 defaultStepPercent:Annotated[str,Field(pattern=r'^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,4})?$',max_length=16)]
 stepsEachSide:Literal[3]
 defaultMetric:Literal['IRR']
 supportedModels:Annotated[list[Literal['PV','WIND','STORAGE','CHARGING','DIESEL']],Field(min_length=1,max_length=5)]
 notes:Annotated[str,Field(max_length=2000)]
 @model_validator(mode='after')
 def bounds(self):
  if not Decimal('0')<Decimal(self.defaultStepPercent)<=Decimal('33.3333') or len(set(self.supportedModels))!=len(self.supportedModels):raise ValueError('OPTIMIZATION_PLUGIN_PARAMETERS_INVALID')
  return self
class Configuration(Closed):
 category:Literal['OPTIMIZATION_ANALYSIS_PLUGIN']
 countryCode:Annotated[str,Field(pattern='^[A-Z]{2}$')]
 presetKey:Literal['OPTIMIZATION_SENSITIVITY']
 name:Text
 projectTypes:Annotated[list[Literal['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']],Field(min_length=3,max_length=3)]
 contractVersion:Literal['1.0.0']
 methodVersion:Literal['OPTIMIZATION_MEMORY_V1']
 sourceRefs:Annotated[list[SourceRef],Field(max_length=100)]
 parameters:Parameters
 @model_validator(mode='after')
 def scope(self):
  if set(self.projectTypes)!=set(PROJECTS):raise ValueError('OPTIMIZATION_PLUGIN_SCOPE_INVALID')
  return self
def normalize_configuration(raw):return Configuration.model_validate(raw).model_dump(mode='json',by_alias=True)
def publication_missing_fields(raw):return [] if normalize_configuration(raw)['sourceRefs'] else ['sourceRefs']
def canonical(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
def content_sha256(value):return hashlib.sha256(canonical(value).encode('utf8')).hexdigest()
def initial_template(country):
 import re
 if type(country)is not str or not re.fullmatch('[A-Z]{2}',country):raise OptimizationError('OPTIMIZATION_PLUGIN_SCOPE_INVALID',422)
 return dict(category=CATEGORY,countryCode=country,presetKey=KEY,name='寻优&敏感性分析',projectTypes=list(PROJECTS),contractVersion='1.0.0',methodVersion='OPTIMIZATION_MEMORY_V1',sourceRefs=[],parameters=dict(pluginCode=KEY,defaultStepPercent='10',stepsEachSide=3,defaultMetric='IRR',supportedModels=['PV','WIND','STORAGE','CHARGING','DIESEL'],notes=''))
