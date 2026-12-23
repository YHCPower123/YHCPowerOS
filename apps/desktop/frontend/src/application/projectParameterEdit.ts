import {assistantBoundary} from './assistantIntent';
import {Exact} from './economicDecimal';
import type {CouplingParameterField, EvaluationParameters, ModelCode} from './couplingTypes';
import {couplingModelLabels} from './couplingProjection';
import type {EconomicProfile} from './modelEconomicDefaults';
import type {AnnualSettlementField} from './couplingAnnualSettlement';

export interface AnnualParameterQuestion {model:ModelCode;profile:EconomicProfile;years:number;fields:AnnualSettlementField[];electricityFromBill?:boolean;fromYear?:number;toYear?:number;input?:string;selectedKey?:string}

export interface ProjectParameterTarget {
  key: string;
  label: string;
  model?: ModelCode | undefined;
  names: string[];
  display: string;
  field?: CouplingParameterField;
  recommendations?: {value:string;label:string}[];
  annual?: AnnualParameterQuestion;
  describeChange?: (value:unknown)=>Pick<ProjectParameterChange,'affectedYears'>;
  read: (text: string) => unknown;
  format?: (value: unknown) => string;
  apply: (value: unknown) => void | Promise<void>;
}

export interface ProjectParameterChange {
  key: string;
  label: string;
  before: string;
  after: string;
  value: unknown;
  inputText?: string;
  affectedYears?: {year:number;before:string;after:string}[];
}
export interface ProjectParameterQuestion {key:string;label:string;current:string;field:CouplingParameterField;recommendations?:{value:string;label:string}[];annual?:AnnualParameterQuestion}
export type ProjectParameterReview={change:ProjectParameterChange}|{question:ProjectParameterQuestion}|{message:string};
export function prepareProjectParameterValue(targets:readonly ProjectParameterTarget[],key:string,inputText:string):ProjectParameterReview{
 const target=targets.find(row=>row.key===key);
 if(!target)return {message:'这项参数当前不可修改，请重新选择。'};
 try{
  const value=target.read(inputText),after=target.format?.(value)??(target.field?parameterDisplay(target.field,value):inputText);
  return {change:{key:target.key,label:target.label,before:target.display,after,value,inputText,...target.describeChange?.(value)}};
 }catch{return {message:'请核对「'+target.label+'」的数值、单位或可选项。'};}
}

/** The same installation limits used by the professional editor and formal overrides.
 * These are input descriptors, never geographic recommendations or defaults. */
export const pvInstallationFields:readonly CouplingParameterField[]=[
  {key:'tiltDeg',label:'安装倾角',unit:'°',kind:'amount',min:'0',max:'180'},
  {key:'azimuthDeg',label:'方位角',unit:'°',kind:'signed',min:'-180',max:'180'},
];

export function initialPvInstallation(text:string):Record<string,string>{
  const command=parameterDirective(clean(text),pvInstallationFields.map(field=>({key:field.key,names:[field.label,...modelParameterAliases('PV',field.key)]})));
  if(!command)return {};
  text=command.text;
  const result:Record<string,string>={};
  for(const field of pvInstallationFields){
    const name=field.key==='tiltDeg'?'(?:光伏)?(?:安装)?倾角':'(?:光伏)?方位角';
    const matches=[...text.matchAll(new RegExp(name+'\\s*(?:为|是|设为|采用|[:：])?\\s*([+-]?\\d+(?:\\.\\d{1,4})?)\\s*(?:°|度)(?=\\s*(?:[，,。；;！!]|$))','gu'))];
    const values=[...new Set(matches.map(m=>m[1]!))];
    if(values.length>1){result[field.key]='';continue;}
    if(values.length!==1)continue;
    try{result[field.key]=String(parameterInput(field,values[0]!));}catch{result[field.key]=values[0]!;/* Original preparation rejects this explicit invalid value; never substitute a default. */}
  }
  const areas=[...new Set([...text.matchAll(/可用(?:屋顶|安装|布置)?面积\s*(?:为|是|[:：])?\s*(\d+(?:\.\d{1,4})?)\s*(?:平方米|平米|m²|m2)(?=\s*(?:[，,。；;！!]|$))/giu)].map(m=>Exact.of(m[1]!).text()))];
  if(areas.length===1)result.availableAreaM2=areas[0]!;
  else if(areas.length>1)result.availableAreaM2='';
  return result;
}

/** Explicit equipment counts only; power is never a count. Invalid/ambiguous
 * facts remain pending so the original editor cannot silently replace them. */
export function initialChargingEquipmentCount(text:string):number|string|undefined{
  if(nonActionableParameterText(text))return undefined;
  const equipment='充电(?:设备|桩)';
  const number='(?:[+-]?\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億]+)';
  const assignment=equipment+'(?:台数|数量)?\\s*(?:为|是|[:：])?\\s*';
  const alternatives=number+'\\s*台?\\s*(?:或|或者|还是|至|到|[~～—-])\\s*'+number+'\\s*台';
  if(new RegExp('(?:'+assignment+alternatives+'|'+alternatives+'\\s*'+equipment+')','u').test(text))return '';
  const forward=[...text.matchAll(new RegExp(assignment+'('+number+')\\s*台','gu'))];
  const reverse=[...text.matchAll(new RegExp('('+number+')\\s*台\\s*'+equipment,'gu'))];
  const digits:Record<string,string>={零:'0',〇:'0',一:'1',二:'2',两:'2',三:'3',四:'4',五:'5',六:'6',七:'7',八:'8',九:'9',十:'10'};
  const values=[...new Set([...forward,...reverse].map(m=>digits[m[1]!]??m[1]!))];
  if(values.length>1)return '';
  if(!values.length)return undefined;
  const value=values[0]!;
  return /^\d+$/u.test(value)&&Number.isSafeInteger(Number(value))?Number(value):value;
}

export function modelParameterAliases(model:ModelCode,key:string):string[]{
  if(model==='PV'&&key==='tiltDeg')return ['倾角','光伏倾角'];
  if(model==='CHARGING'&&key==='count')return ['充电设备台数','充电设备数量','充电桩台数','充电桩数量','充电桩设备台数','充电桩设备数量'];
  if(model==='CHARGING'&&key==='ratedPowerKw')return ['充电设备单台功率','充电桩单台功率'];
  return [];
}

export function editorParameterInput(field: CouplingParameterField, text: string): string|number|boolean|null {
  if (!text) return null;
  if (field.kind === 'text' && text.length <= 64000) return text;
  if (field.kind === 'enum' && field.options?.some(option => option.value === text)) return text;
  if (field.kind === 'bool' && ['true','false'].includes(text)) return text === 'true';
  if (!['amount','signed','integer','ratio'].includes(field.kind)) throw Error();
  const format = field.kind === 'signed' ? /^-?\d{1,30}(?:\.\d{1,24})?$/u : /^\d{1,30}(?:\.\d{1,24})?$/u;
  if (!format.test(text)) throw Error();
  let value = Exact.of(text);
  if (field.kind === 'ratio') {
    if (value.compare('100') > 0 || field.key === 'areaUtilizationRatio' && value.compare('0') <= 0) throw Error();
    value = value.div('100');
  }
  if (field.min !== undefined && value.compare(field.min) < 0 || field.max !== undefined && value.compare(field.max) > 0) throw Error();
  if (field.kind !== 'integer') return value.text();
  if (!/^\d+$/u.test(text) || !Number.isSafeInteger(Number(text))) throw Error();
  return Number(text);
}

export function editorEvaluationInput(key: keyof EvaluationParameters, text: string) {
  if (key === 'discountRate' && text && !/^\d+(?:\.\d{1,4})?$/u.test(text)) throw Error();
  return key === 'operatingYears'
    ? editorParameterInput({key, label:'运营年限', unit:'年', kind:'integer', min:'1', max:'9999'}, text) as number|null
    : editorParameterInput({key, label:'折现率', unit:'%', kind:'ratio'}, text) as string|null;
}

const unitAliases: Record<string,string> = {
  '兆瓦时':'mwh', '千瓦时':'kwh', '度':'kwh', '兆瓦':'mw', '千瓦':'kw', '千伏安':'kva', '兆伏安':'mva',
  '千瓦峰':'kwp', '兆瓦峰':'mwp', '万度':'万kwh','度电':'kwh','万度电':'万kwh','个点':'%','平方米':'m²',
};
const unitKey = (text: string) => unitAliases[text.toLowerCase().replace(/\s/gu,'')] ?? text.toLowerCase().replace(/\s/gu,'');

export function parameterText(text: string, unit: string, kind: CouplingParameterField['kind']): string {
  if (kind === 'bool') {
    if (/^(?:true|是|启用|开启|计入|允许)$/iu.test(text)) return 'true';
    if (/^(?:false|否|停用|关闭|不计入|禁止)$/iu.test(text)) return 'false';
    throw Error();
  }
  if (kind === 'text' || kind === 'enum') return text;
  const normalized = kind==='ratio' ? text.replace(/^百分之\s*([\d.]+)$/u,'$1%') : text;
  const match = /^([+-]?\d+(?:\.\d+)?)\s*([^\d]*)$/u.exec(normalized);
  if (!match) throw Error();
  const suffix = unitKey(match[2]!.trim()), wanted = unitKey(kind === 'ratio' ? '%' : unit);
  if (!suffix || suffix === wanted || wanted==='°'&&match[2]!.trim()==='度' || wanted === 'kwp' && suffix === 'kw') return match[1]!.replace(/^\+/u,'');
  const multiplier: Record<string,string> = {'mwh:kwh':'1000','mw:kw':'1000','mwp:kwp':'1000','mw:kwp':'1000',
    'mva:kva':'1000','万kwh:kwh':'10000','万元:元':'10000','kw:mw':'0.001','kwh:mwh':'0.001'};
  const scale = multiplier[suffix+':'+wanted];
  if (!scale) throw Error();
  return Exact.of(match[1]!.replace(/^\+/u,'')).mul(scale).text();
}

export function parameterInput(field: CouplingParameterField, text: string) {
  const raw = parameterText(text, field.unit, field.kind);
  const exact=field.options?.filter(option=>option.value===raw||option.label===raw)??[];
  // Product model-only input is accepted only if it identifies exactly one real
  // option. Numeric fragments and arbitrary fuzzy substrings never select a model.
  const models=field.kind==='enum'&&/[A-Za-z]/u.test(raw)&&/\d/u.test(raw)?field.options?.filter(option=>option.label.endsWith(' '+raw))??[]:[];
  const value = field.kind === 'enum' ? (exact.length===1?exact[0]:exact.length===0&&models.length===1?models[0]:undefined)?.value : raw;
  if (value === undefined) throw Error();
  return editorParameterInput(field, value);
}

export function parameterDisplay(field: CouplingParameterField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '未设置';
  if (field.kind === 'bool') return value === true ? '是' : '否';
  if (field.kind === 'enum') return field.options?.find(option => option.value === value)?.label ?? String(value);
  if (field.kind === 'ratio') return Exact.of(String(value)).mul('100').text()+'%';
  return [String(value),field.unit].filter(Boolean).join(' ');
}

const editVerb = /(?:修改(?:为|成|到)?|更改(?:为|成|到)?|改(?:为|成|到)|调整(?:为|成|到)?|调(?:为|成|到)|设置为|设为|设成|设到|[改设](?=\s*\d)|就用|采用|换成)/u;
const clean = (text: string) => text.normalize('NFKC').trim();
/** Shared intent boundary before any preview or automatic edit. Quoted/past,
 * negated and deferred statements are not current user commands. Boolean
 * values such as “改为不计入” remain valid because they do not negate a verb. */
function nonActionableParameterText(text:string):boolean{
 return assistantBoundary(text,'PROJECT').readOnly||/[？?]|如果|假如|假设|例如|比如|是否|请问|怎么|如何|怎样|不要|不用改|不调整|别(?:把|将|再|改|调整|设|用)|先别|暂不|能否|能不能|(?:吗|么|行不行|可以不可以)[。！!]?$/u.test(text)
  || /(?:不|不用|不需要|无需|无须)\s*(?:修改|更改|改|调整|调|设置|设|采用|换|执行|测算|计算)|(?:先|暂时|暂且|现在|目前|还)\s*不/u.test(text)
  || /(?:他说|她说|有人说|对方说|原文|转述|之前说|上次说|以前说|曾经说|曾说)/u.test(text)
  || /[“「『"'][^”」』"']*(?:改为|修改|调整|设为|设置为|采用|换成)[^”」』"']*[”」』"']/u.test(text);
}

export function storageQuantityCommand(message:string,allowShort:boolean):string|null {
  const text=clean(message).replace(/\s/gu,'').replace(/^(?:请帮我|请将|请把|请|把|将)/u,'');
  const explicit=/^(?:储能(?:设备|柜)?(?:台数)?[，,]?(?:改[为成到]|调整[为成到]|调到|设[为成]|用|采用)|按)(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)台(储能(?:设备|柜)?)?(?:(?:重新|再|并)?(?:测算|计算|复算))?[。！!]?$/u.exec(text);
  const short=allowShort
    ? /^(?:那就|就|直接)?(?:按|用|选|采用|改[为成到]|换成)?(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)台(?:(?:重新|再|并)?(?:测算|计算|复算))?[。！!]?$/u.exec(text)
    : null;
  const count=(explicit&&(!text.startsWith('按')||explicit[2])?explicit[1]:null)??short?.[1];
  return count?'储能台数改为'+count+'台':null;
}

/** A negated value source constrains an explicit assignment; it is not a refusal to edit.
 * Qualifiers resolve only against the same exposed expert fields. Unknown/cancelled
 * instructions retain the original non-actionable boundary. No default is generated. */
function parameterDirective(text:string,targets:readonly Pick<ProjectParameterTarget,'key'|'names'>[]){
 const exclusions:string[]=[],parts:string[]=[];
 for(const part of text.split(/[，,；;\n]+/u)){
  const match=/^(?:不要(?:再)?(?:用|采用)|不用)\s*(?:当前|当地|系统)?推荐(?:的)?(.+?)[。！!]?$/u.exec(part.trim());
  const named=match?targets.filter(target=>target.names.some(name=>name===match[1]!.trim())):[];
  if(named.length===1)exclusions.push(named[0]!.key);else parts.push(part);
 }
 const directive=parts.join('，');
 return nonActionableParameterText(directive)?null:{text:directive,exclusions};
}

/** Read-only information from the mounted expert registry, including actual values/options.
 * A message cannot become a pending edit or start a calculation. */
export function readProjectParameterInquiry(message:string,targets:readonly ProjectParameterTarget[]):ProjectParameterReview|null{
 const text=clean(message);
 if(!(/选项|可选|有哪些|有什么/u.test(text)||/当前|现在|推荐/u.test(text)&&/[？?]|多少/u.test(text)))return null;
 const found=targets.flatMap(target=>target.names.filter(name=>name&&text.includes(name)).map(name=>({target,name})));
 if(!found.length)return null;
 const longest=Math.max(...found.map(row=>row.name.length));
 const models=(Object.entries(couplingModelLabels) as [ModelCode,string][]).filter(([,label])=>text.includes(label));
 const matches=found.filter(row=>row.name.length===longest),scoped=matches.filter(row=>models.some(([model])=>row.target.model===model));
 const unique=[...new Map((scoped.length?scoped:matches).map(row=>[row.target.key,row.target])).values()];
 if(unique.length!==1)return {message:'请说明要查看哪个模型的参数选项。本次未修改。'};
 const target=unique[0]!,field=target.field,lines=['当前'+target.label+'：'+target.display+'。'];
 if(field?.options?.length)lines.push('可选：'+field.options.map(option=>option.label).join('、')+'。');
 else if(field?.kind==='bool')lines.push('可选：是、否。');
 else if(field){
  const range=field.min!==undefined&&field.max!==undefined?field.min+'–'+field.max:field.min!==undefined?'不小于 '+field.min:field.max!==undefined?'不大于 '+field.max:'';
  lines.push('可自定义输入'+(range?' '+range:'')+(field.unit?' '+field.unit:'')+'。');
 }
 if(target.recommendations?.length)lines.push('本项目推荐：'+target.recommendations.map(row=>row.label).join('；')+'。');
 else if(field?.key==='tiltDeg')lines.push('当前没有可读取的地区推荐倾角，保留已有值。');
 lines.push('本次只查看，未修改参数或启动测算。');return {message:lines.join('\n')};
}

export function readProjectParameterEdit(message: string, targets: readonly ProjectParameterTarget[]):
  ProjectParameterReview|null {
  const command=parameterDirective(clean(message),targets);
  if(!command)return null;
  const text=command.text;
  const verb = editVerb.exec(text);
  if (!verb) return null;
  const named = targets.flatMap(target => target.names.map(clean).filter(name => text.includes(name)).map(name => ({target,name})));
  if (!named.length) return null;
  // Resolve overlapping aliases first (e.g. “倾角” inside “安装倾角”), but do
  // not let a longer field name consume another field's trailing assignment.
  const mentions=named.flatMap(item=>{
    const found:{key:string;start:number;end:number}[]=[];
    for(let start=text.indexOf(item.name);start>=0;start=text.indexOf(item.name,start+item.name.length))found.push({key:item.target.key,start,end:start+item.name.length});
    return found;
  });
  const specific=mentions.filter(a=>!mentions.some(b=>b.start<=a.start&&b.end>=a.end&&(b.start<a.start||b.end>a.end)));
  if(specific.some(a=>specific.some(b=>a.key!==b.key&&(a.end<=b.start||b.end<=a.start))))return {message:'请一次提交一项参数变更。'};
  if (/(?:或者|或是|还是|或)\s*\d/u.test(text)) return {message:'请给出要采用的一个明确数值。'};
  const clauses = text.split(/[，,；;、]|以及|同时|并且|然后/u);
  if (clauses.filter(clause => named.some(item => clause.includes(item.name)) && (editVerb.test(clause)||/\d/u.test(clause))).length > 1) {
    return {message:'请一次提交一项参数变更。'};
  }
  const matchLength = Math.max(...named.map(item => item.name.length));
  const models = (Object.entries(couplingModelLabels) as [ModelCode,string][]).filter(([,label]) => text.includes(label));
  const matches = named.filter(item => item.name.length === matchLength);
  const scoped = models.length ? matches.filter(item => item.target.model && models.some(([model]) => model === item.target.model)) : [];
  const candidates = [...new Map((scoped.length ? scoped : matches).map(item => [item.target.key,item])).values()];
  if (candidates.length !== 1) return {message:'请说明要调整的模型和参数。'};
  const {target,name} = candidates[0]!;
  if(command.exclusions.some(key=>key!==target.key))return {message:'取值限定与修改参数不一致，本次未修改。'};
  const start = text.indexOf(name) + name.length;
  const tail = text.slice(start).replace(/^[\s，,：:]+/u,'');
  const textValue=target.field?.kind==='text'&&!target.annual;
  const ownTail=textValue?tail:tail.split(/[，,；;、]|以及|同时|并且|然后/u)[0]!;
  const marker = /(?:改(?:为|成|到)?|调(?:整)?(?:为|成|到)|设(?:置)?(?:为|成|到)|设(?=\s*\d)|就用|采用|换成|→|=>)/gu;
  const assignments=[...tail.matchAll(marker)];
  if(assignments.length>1||assignments.some(item=>item.index!>=ownTail.length))return {message:'请一次提交一项参数变更。'};
  const assignment=assignments[0];
  if(assignment){
    const prefix=ownTail.slice(0,assignment.index).trim();
    if(prefix&&!/^(?:先|请|再|直接)$/u.test(prefix)){
      if(!/^(?:从|由)/u.test(prefix))return {message:'请给出「'+target.label+'」要采用的新值和单位。'};
      try{target.read(prefix.replace(/^(?:从|由)\s*/u,''));}catch{return {message:'请给出「'+target.label+'」要采用的新值和单位。'};}
    }
  }
  if(!assignment && verb.index>=start && !ownTail.trimStart().startsWith(verb[0]))return null;
  const after = assignment ? ownTail.slice(assignment.index!+assignment[0].length) : ownTail.replace(/^\s*(?:是|为|[:=])\s*/u,'');
  const valueText = textValue?after.trim():after.replace(/^[\s,，、:：=]+/u,'').split(/[,，。；;！？?!]|(?:后|并)?(?:重新|再|继续)?(?:测算|计算|复算)|[，,]?(?:然后|同时)/u)[0]!.trim();
  if (!valueText&&target.field)return {question:{key:target.key,label:target.label,current:target.display,field:target.field,...(target.recommendations?.length?{recommendations:target.recommendations}:{}),...(target.annual?{annual:target.annual}:{})}};
  if (!valueText || /^(?:从|由)|改为|调到|设为/u.test(valueText)) return {message:'请给出「'+target.label+'」要采用的新值和单位。'};
  try {
    const value = target.read(valueText);
    const display = target.format?.(value) ?? (target.field?parameterDisplay(target.field,value):valueText);
    return {change:{key:target.key,label:target.label,before:target.display,after:display,value,...target.describeChange?.(value)}};
  } catch {
    if(target.field?.kind==='enum')return {question:{key:target.key,label:target.label,current:target.display,field:target.field}};
    return {message:'「'+target.label+'」的值无法采用，请核对数值、单位或可选项。'};
  }
}

/** Review explicit years against the current expert mode's real annual fields. */
export function readAnnualProjectParameterEdit(message:string,targets:readonly ProjectParameterTarget[]):ProjectParameterReview|null{
 const text=clean(message);
 if(nonActionableParameterText(text)||!editVerb.test(text))return null;
 const years=/(从\s*)?第?\s*(\d+)\s*(?:年\s*)?(?:至|到|–|-|~|～)\s*第?\s*(\d+)\s*年|((?:从\s*)?第?\s*(\d+)\s*年)(起|开始|以后|之后)?/u.exec(text);
 if(!years||years.index>(editVerb.exec(text)?.index??-1))return null;
 const models=(Object.entries(couplingModelLabels) as [ModelCode,string][]).filter(([,label])=>text.includes(label));
 const all=targets.filter(target=>!!target.annual),candidates=models.length?all.filter(target=>models.some(([model])=>model===target.model)):all;
 if(candidates.length!==1)return {message:'请选择要调整逐年条款的模型。'};
 const target=candidates[0]!,annual=target.annual!;
 const aliases:Record<string,string[]>={fixedPriceCnyPerKwh:['合同价','合同价格','合同结算价'],emcOwnerRatio:['业主比例','业主分成','EMC比例'],electricityChargeCnyPerKwh:['对客电价','对客电费'],serviceFeeCnyPerKwh:['服务费'],dieselSaleCnyPerKwh:['售电价']};
 const fields=annual.fields.filter(field=>[field.label,...aliases[field.key]??[]].some(name=>text.includes(name)));
 const selected=fields.length===1?fields[0]:annual.fields.length===1?annual.fields[0]:undefined;
 const fromYear=Number(years[2]??years[5]),toYear=years[3]?Number(years[3]):years[6]?undefined:fromYear;
 if(!Number.isSafeInteger(fromYear)||fromYear<1||fromYear>annual.years||toYear!==undefined&&(toYear<fromYear||toYear>annual.years))return {message:'请填写运营期内的有效年份或年份区间。'};
 let input:string|undefined;
 if(selected){
  const labels=[selected.label,...aliases[selected.key]??[]].filter(name=>text.includes(name));
  const field:CouplingParameterField={key:selected.key,label:selected.label,unit:selected.unit,kind:selected.ratio?'ratio':'signed'};
  const reviewed=readProjectParameterEdit(text,[{key:target.key,label:selected.label,model:target.model,names:labels.length?labels:[years[0]],display:'',field,
   read:value=>{const raw=parameterText(value,selected.unit,selected.ratio?'ratio':'signed'),number=Exact.of(raw);if(selected.ratio&&(number.compare('0')<0||number.compare('100')>0))throw Error();return raw;},format:value=>String(value),apply:()=>{}}]);
  if(reviewed&&'message' in reviewed)return reviewed;
  if(!reviewed)return null;
  if('change' in reviewed)input=String(reviewed.change.value);
 }
 return {question:{key:target.key,label:target.label,current:target.display,field:target.field!,annual:{...annual,fromYear,...(toYear===undefined?{}:{toYear}),...(selected?{selectedKey:selected.key}:{}),...(input===undefined?{}:{input})}}};
}
