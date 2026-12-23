import {assistantBoundary,quantityUnits} from './assistantIntent';
import {Exact} from './economicDecimal';
import {readCapacityInputs,validManualCapacity,type CapacityValues} from './intakeCapacity';
import {parameterText} from './projectParameterEdit';
import {readPvAssessmentEnergy} from './consumptionIntake';

type Key=keyof typeof quantityUnits;
type Source='DAILY'|'PROJECT'|'ATTACHMENT';
interface Quote {quote:string;value:string;unit:string}
interface Field {key:Key;normalized:string;quotes:Quote[]}
interface Candidate {
 version:string;source:Source;goal:string;target:string;action:null;model:string;supported:boolean;
 fields:Field[];missing:string[];conflicts:string[];measuredOnly:boolean;
}
const definitions:Record<Key,[string,string,RegExp]>={
 PV_KW:['光伏容量','kWp',/光伏|电站|装机|PV/iu],
 STORAGE_KWH:['储能容量','kWh',/储能|电池/iu],
 ANNUAL_KWH:['年用电量','kWh',/年/],
 MONTHLY_KWH:['典型月用电量','kWh',/月/],
 AREA_M2:['可用面积','m²',/可用|可安装|可铺设/],
 TRANSFORMER_KVA:['变压器容量','kVA',/变压器/],
};

function verifiedField(message:string,field:Field){
 if(!Object.hasOwn(definitions,field.key)||!Array.isArray(field.quotes)||!field.quotes.length)throw Error('AI_FIELD');
 const [label,unit,context]=definitions[field.key];
 for(const q of field.quotes){
  if(!message.includes(q.quote)||!context.test(q.quote)||!/^\d{1,12}(?:\.\d{1,10})?$/u.test(q.value)||
    !Object.hasOwn(quantityUnits[field.key],q.unit.toLowerCase()))throw Error('AI_QUOTE');
  const qty=new RegExp('(?<![0-9.+-])'+q.value.replace('.','\\.')+'\\s*'+q.unit+'(?![a-zA-Z时])','u');
  const spans=q.quote.split(/[，,；;。！？、\n]/u).filter(part=>context.test(part)&&qty.test(part));
  if(spans.length!==1||!qty.test(message))throw Error('AI_QUOTE');
  const span=spans[0]!;
  if((field.key==='STORAGE_KWH'||field.key==='PV_KW')&&
   /(?:耗电|用电|发电|变压器|需量|负荷)/u.test(span))throw Error('AI_FIELD');
  const offset=message.indexOf(q.quote)+q.quote.indexOf(span)+span.search(qty);
  if(/[\d.+-]/u.test(message[offset-1]??''))throw Error('AI_QUOTE');
  const parsed=Exact.of(parameterText(q.value+q.unit,unit,'amount')).text();
  if(parsed!==field.normalized||!validManualCapacity(parsed))throw Error('AI_QUANTITY');
 }
 return label+'改为'+field.normalized+unit;
}

/** The only wire-to-expert adapter. No project, meter, version or mutation comes from a model. */
export function verifiedInterpretation(message:string,source:Source,wire:unknown){
 const intent=wire as Candidate;
 const guard=assistantBoundary(message,source);
 if(!intent||intent.version!==guard.version||intent.source!==source||intent.action!==null||
    !guard.interpret||!guard.allowed.includes(intent.goal)||intent.supported!==true||
    !['deepseek-flash','deepseek-v4-pro'].includes(intent.model)||
    ![intent.fields,intent.missing,intent.conflicts].every(Array.isArray))throw Error('AI_SCOPE');
 const inputs:CapacityValues={};
 const result={goal:intent.goal,inputs,edit:'',fields:{} as Partial<Record<Key,string>>,
  measuredOnly:guard.measuredOnly||intent.measuredOnly};
 if(['READ_ONLY','CHAT','KNOWLEDGE'].includes(intent.goal))return result;
 if(intent.goal==='EDIT'){
  if(intent.target!=='CURRENT'||intent.fields.length!==1||!/改|调|换|设|采用|更新/u.test(message)||
    /另一个|所有|全部|其他|其它|计量点|表号/u.test(message))throw Error('AI_EDIT_SCOPE');
 }else if(intent.goal==='EXPORT_INPUTS'){
  if(!/导出|下载/u.test(message))throw Error('AI_EXPORT_SCOPE');
  return result;
 }else if(intent.target!=='NEW'||/原项目|本项目|已建|已有|当前项目|计量点|表号/u.test(message)||
   !/建|出|规划|生成|安排|测算|做|设计|编制|启动|算|拟定|配一套/u.test(message))throw Error('AI_NEW_SCOPE');
 const local=readCapacityInputs(message),consumption=readPvAssessmentEnergy(message);
 for(const field of intent.fields){
  const command=verifiedField(message,field);
  if(result.fields[field.key]!==undefined)throw Error('AI_CONFLICT');
  result.fields[field.key]=field.normalized;
  if(intent.goal==='EDIT')result.edit=command;
  const model=field.key==='PV_KW'?'PV':field.key==='STORAGE_KWH'?'STORAGE':null;
  if(model){
   if(local[model]!==undefined&&local[model]!==field.normalized)throw Error('AI_CONFLICT');
   inputs[model]=field.normalized;
  }
  if(consumption&&['ANNUAL_KWH','MONTHLY_KWH'].includes(field.key)&&(consumption.kwh!==field.normalized||consumption.period&&field.key!==consumption.period+'_KWH'))throw Error('AI_CONFLICT');
 }
 if(intent.conflicts.length||result.fields.ANNUAL_KWH&&result.fields.MONTHLY_KWH)throw Error('AI_CONFLICT');
 return result;
}
export type SemanticInput=ReturnType<typeof verifiedInterpretation>;
