from copy import deepcopy
from typing import Annotated,Literal
from uuid import UUID
import hashlib,json
from pydantic import BaseModel,ConfigDict,Field,StrictBool,StrictInt,model_validator
from ..catalog_core import SourceRef

CATEGORY='DATA_RECOGNITION_PLUGIN'
KEY='LOAD_BILL_RECOGNITION'
PROJECTS=['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']
Text=Annotated[str,Field(strict=True,min_length=1,max_length=1000,pattern=r'\S')]
Hash=Annotated[str,Field(strict=True,pattern=r'^[a-f0-9]{64}$')]
Country=Annotated[str,Field(strict=True,pattern=r'^[A-Z]{2}$')]
Positive=Annotated[int,Field(strict=True,ge=1)]
Revision=Annotated[int,Field(strict=True,ge=0,le=9007199254740991)]
Project=Literal['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']
Role=Literal['DATETIME','DATE','TIME','DATA']
DataType=Literal['CUMULATIVE','POWER','ENERGY']
BillField=Literal['month','totalKwh','bandKwh','bandPrices','basicChargeMethod','maximumDemandKw','tariffScope','loadPolicy','spotNodeId','touPlan']

class RecognitionError(ValueError):
 def __init__(self,code,status=409,missing=None):super().__init__(code);self.code=code;self.status=status;self.missing=list(missing or [])
class Closed(BaseModel):model_config=ConfigDict(extra='forbid',strict=True,frozen=True)
class LoadField(Closed):
 key:Role
 label:Text
 aliases:Annotated[list[Text],Field(max_length=30)]
 required:StrictBool
class BillFieldRule(Closed):
 key:BillField
 label:Text
 aliases:Annotated[list[Text],Field(max_length=30)]
 required:StrictBool
class LoadRules(Closed):
 enabled:StrictBool
 method:Literal['LOAD_IMPORT_HOURLY_V1']
 inputTypes:Annotated[list[DataType],Field(min_length=1,max_length=3)]
 formats:Annotated[list[Literal['WIDE','LONG']],Field(min_length=1,max_length=2)]
 intervals:Annotated[list[Literal[15,30,60]],Field(min_length=1,max_length=3)]
 defaultType:DataType
 defaultFormat:Literal['WIDE','LONG']
 defaultInterval:Literal[15,30,60]
 maxFileBytes:Annotated[int,Field(strict=True,ge=1,le=33554432)]
 maxRows:Annotated[int,Field(strict=True,ge=2,le=100000)]
 maxColumns:Annotated[int,Field(strict=True,ge=2,le=128)]
 maxCells:Annotated[int,Field(strict=True,ge=4,le=2000000)]
 maxExpandedBytes:Annotated[int,Field(strict=True,ge=1,le=268435456)]
 previewRows:Literal[50]
 fields:Annotated[list[LoadField],Field(min_length=4,max_length=4)]
 @model_validator(mode='after')
 def closed_choices(self):
  for values,default in [(self.inputTypes,self.defaultType),(self.formats,self.defaultFormat),(self.intervals,self.defaultInterval)]:
   if len(set(values))!=len(values) or default not in values:raise ValueError('RECOGNITION_RULE_CHOICES_INVALID')
  if set(f.key for f in self.fields)!=set(['DATETIME','DATE','TIME','DATA']):raise ValueError('RECOGNITION_LOAD_FIELDS_INVALID')
  aliases={}
  for f in self.fields:
   for alias in f.aliases:
    key=alias.strip().lower().replace(' ','')
    if key in aliases and aliases[key]!=f.key:raise ValueError('RECOGNITION_ALIAS_CONFLICT')
    aliases[key]=f.key
  return self
class BillRules(Closed):
 enabled:StrictBool
 method:Literal['BILL_ENTRY_NORMALIZATION_V1']
 fields:Annotated[list[BillFieldRule],Field(min_length=10,max_length=10)]
 @model_validator(mode='after')
 def closed_fields(self):
  if len(set(f.key for f in self.fields))!=10:raise ValueError('RECOGNITION_BILL_FIELDS_INVALID')
  return self
class AiStage(Closed):
 role:Literal['VISION','STRUCTURE']
 provider:Literal['QWEN','DEEPSEEK']
 modelVersion:Text|None
 @model_validator(mode='after')
 def route(self):
  if (self.role,self.provider) not in [('VISION','QWEN'),('STRUCTURE','DEEPSEEK')]:raise ValueError('RECOGNITION_AI_ROUTE_INVALID')
  return self
class AiRules(Closed):
 state:Literal['DISCONNECTED']
 stages:Annotated[list[AiStage],Field(min_length=2,max_length=2)]
 loadPrompt:Annotated[str,Field(strict=True,max_length=16000)]|None
 billPrompt:Annotated[str,Field(strict=True,max_length=16000)]|None
 candidateVersion:Literal['1.0.0']
 requireConfirmation:Literal[True]
 @model_validator(mode='after')
 def stages_unique(self):
  if [s.role for s in self.stages]!=['VISION','STRUCTURE']:raise ValueError('RECOGNITION_AI_ROUTE_INVALID')
  return self
class Parameters(Closed):
 pluginCode:Literal['LOAD_BILL_RECOGNITION']
 load:LoadRules
 bill:BillRules
 ai:AiRules
class Configuration(Closed):
 category:Literal['DATA_RECOGNITION_PLUGIN']
 countryCode:Country
 presetKey:Literal['LOAD_BILL_RECOGNITION']
 name:Text
 projectTypes:Annotated[list[Project],Field(min_length=3,max_length=3)]
 contractVersion:Literal['1.0.0']
 methodVersion:Literal['DATA_RECOGNITION_V1']
 sourceRefs:Annotated[list[SourceRef],Field(max_length=100)]
 parameters:Parameters
 @model_validator(mode='after')
 def types(self):
  if set(self.projectTypes)!=set(PROJECTS):raise ValueError('RECOGNITION_PROJECT_TYPES_INVALID')
  return self
class PluginReference(Closed):
 objectId:UUID
 releaseId:UUID
 version:Annotated[int,Field(strict=True,ge=1,le=9007199254740991)]
 countryCode:Country
 presetKey:Literal['LOAD_BILL_RECOGNITION']
 contractVersion:Literal['1.0.0']
 methodVersion:Literal['DATA_RECOGNITION_V1']
 contentSha256:Hash
class BusinessPeriod(Closed):
 start:Annotated[str,Field(strict=True,pattern=r'^\d{4}-\d{2}-\d{2}$')]
 endExclusive:Annotated[str,Field(strict=True,pattern=r'^\d{4}-\d{2}-\d{2}$')]
class LoadSettings(Closed):
 dataType:DataType
 unit:Literal['kWh','kW','MWh']
 minutes:Literal[15,30,60]
 multiplier:Annotated[str,Field(strict=True,pattern=r'^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,24})?$')]
 format:Literal['WIDE','LONG']
 headerRow:Annotated[int,Field(strict=True,ge=0,le=99999)]
 roles:Annotated[list[Literal['IGNORE','DATETIME','DATE','TIME','DATA']],Field(min_length=2,max_length=128)]
 period:BusinessPeriod
class ImportSource(Closed):
 kind:Literal['FILE','MANUAL']
 fileName:Annotated[str,Field(strict=True,min_length=1,max_length=500)]|None
 fileSha256:Hash|None
 sheetName:Annotated[str,Field(strict=True,min_length=1,max_length=1000)]|None
 settings:LoadSettings|None
class ImportReceipt(Closed):
 schemaVersion:Literal[1]
 capability:Literal['LOAD','BILL']
 reference:PluginReference
 method:Literal['LOAD_IMPORT_HOURLY_V1','BILL_ENTRY_NORMALIZATION_V1']
 appliedAt:Annotated[str,Field(strict=True,pattern=r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')]
 source:ImportSource
 outputSha256:Hash
class CandidateField(Closed):
 path:Annotated[str,Field(strict=True,min_length=1,max_length=300)]
 value:str|None
 unit:Text|None
 sourceLocator:Text|None
 status:Literal['CANDIDATE','MISSING','CONFLICT']
class AiCandidate(Closed):
 contractVersion:Literal['1.0.0']
 capability:Literal['LOAD','BILL']
 fields:Annotated[list[CandidateField],Field(max_length=200000)]
 confirmed:Literal[False]

def normalize_configuration(raw):return Configuration.model_validate(raw).model_dump(mode='json',by_alias=True)
def publication_missing_fields(raw):
 value=normalize_configuration(raw);return [] if value['sourceRefs'] else ['sourceRefs']
def canonical(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
def content_sha256(value):return hashlib.sha256(canonical(value).encode('utf8')).hexdigest()
def initial_template(country):
 # Admin-only explicit new-draft template; never a published-current fallback.
 if type(country) is not str or len(country)!=2 or not country.isascii() or not country.isupper() or not country.isalpha():raise RecognitionError('RECOGNITION_SCOPE_INVALID',422)
 fields=[('DATETIME','日期+时间',['日期时间','日期+时间','时间戳','timestamp','datetime']),('DATE','日期',['日期','date']),('TIME','时间',['时间','时刻','time']),('DATA','数据',['数据','负荷','功率','电量','读数','load_kw','load','power','energy','value'])]
 bill=[('month','月份'),('totalKwh','总用电量'),('bandKwh','分时电量'),('bandPrices','分时单价'),('basicChargeMethod','计费类型'),('maximumDemandKw','最大需量'),('tariffScope','用电类别'),('loadPolicy','生产排班'),('spotNodeId','交易节点'),('touPlan','分时时段')]
 return dict(category=CATEGORY,countryCode=country,presetKey=KEY,name='负荷数据/电费单识别插件',projectTypes=list(PROJECTS),contractVersion='1.0.0',methodVersion='DATA_RECOGNITION_V1',sourceRefs=[],parameters=dict(pluginCode=KEY,
  load=dict(enabled=True,method='LOAD_IMPORT_HOURLY_V1',inputTypes=['CUMULATIVE','POWER','ENERGY'],formats=['WIDE','LONG'],intervals=[15,30,60],defaultType='POWER',defaultFormat='LONG',defaultInterval=60,maxFileBytes=33554432,maxRows=100000,maxColumns=128,maxCells=2000000,maxExpandedBytes=268435456,previewRows=50,fields=[dict(key=k,label=label,aliases=aliases,required=False) for k,label,aliases in fields]),
  bill=dict(enabled=True,method='BILL_ENTRY_NORMALIZATION_V1',fields=[dict(key=k,label=label,aliases=[label],required=k in ['month','bandKwh']) for k,label in bill]),
  ai=dict(state='DISCONNECTED',stages=[dict(role='VISION',provider='QWEN',modelVersion=None),dict(role='STRUCTURE',provider='DEEPSEEK',modelVersion=None)],loadPrompt=None,billPrompt=None,candidateVersion='1.0.0',requireConfirmation=True)))
