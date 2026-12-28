import {assistantBoundary} from './assistantIntent';
import {guards} from '../../../../../services/platform-api/src/yhcpower_platform/identity_oem/intent_contract.json';
/** A document's coverage is not evidence of its electrical connection boundary. */
export function expresslyConnectsWholeSite(text:string):boolean {
  return !/(?:接入|覆盖).{0,22}(?:待定|待核|不确定|未知)|(?:不|未)(?:接入|覆盖|确认)|如果|假设|可能|是否|能否|？|\?/u.test(text)
    && text.split(/[，,。；;！!\n]+/u).some(segment=>/^(?:本次|这套)?光储(?:接入|覆盖)(?:全厂所有计量点|全部计量点|所有计量点)$/u.test(segment.trim()));
}

export type AssistantProjectGoal='PROPOSAL'|'EXPORT'|null;

// Business terminology shared by intent routing and model extraction.
const pvWithStorage=String.raw`光伏\s*(?:配\s*储(?:能)?|(?:加(?:上)?|和|与|及|、|[+＋])\s*储能)`;
// Both the desktop workflow and the read-only web handoff use the same complete clauses.
const projectDirective=new RegExp(guards.projectDirective,'u');
const planDirective=new RegExp(guards.planDirective,'u');
const proposalDirective=new RegExp(guards.proposalDirective,'u');
const pvWithStorageMention=new RegExp(pvWithStorage,'u');

export function mentionsPvWithStorage(text:string):boolean {
 return pvWithStorageMention.test(text);
}

/** An explicit configuration decision overrides a generic PV + storage project label. */
export function excludesStorageFromPvProject(text:string):boolean {
 return text.split(/[，,。；;！!\n]+/u).some(part =>
   /^(?:(?:先|暂时|目前|本次)?\s*(?:不|暂不)\s*(?:配|配置|装|安装|加|建设)\s*(?:储能|储)|储能\s*(?:先不做|暂不做|先不装|暂不配置)|(?:本次|这次|先)?\s*(?:只|仅)\s*(?:做|建|装)\s*光伏(?:项目)?)$/u.test(part.trim()));
}

export function refusesProposal(text:string):boolean {
 return assistantBoundary(text).refused;
}
/** Shared non-executing discussion boundary for goal recognition and intake. */
export function hypotheticalProjectRequest(text:string):boolean {
 return assistantBoundary(text).reported;
}

/** A refusal, hypothetical or question must never authorize a new automatic run. */
export function nonActionableProposal(text:string):boolean {
 return assistantBoundary(text).readOnly||/[？?]|(?:如何|怎么|怎样|能否|可否|能不能|是不是).{0,22}(?:做|测算|光储|光伏|项目|方案)/u.test(text);
}

/** The caller must already have resolved the subject and checked applicable models. */
export function assistantProjectGoal(text:string):AssistantProjectGoal {
  const boundary=assistantBoundary(text);
  if(boundary.exportOnly)return 'EXPORT';
  if(boundary.readOnly)return null;
  if(boundary.goal==='PROPOSAL')return 'PROPOSAL';
  const segments=text.split(/[，,。；;！!？?\n]+/u).map(x=>x.trim()).filter(Boolean);
  const exports=segments.some(x=>/^(?:(?:请|帮我|先|我|只|仅|单独|要|想|需要|把)\s*){0,5}(?:导出|下载|整理)\s*(?:这份|这些)?\s*(?:基础数据|电费单数据|负荷数据)(?:\s*(?:为|成)?\s*(?:Excel|表格))?(?:\s*(?:即可|就好))?$/iu.test(x)
    || /(?:只|仅)(?:要|需)?(?:导出|给我)?基础数据(?:\s*Excel)?/iu.test(x));
  const unscoped=boundary.target==='NONE'&&!boundary.excludeNew&&!boundary.excludeCurrent&&
    !/(?:当前|本|原|这个|已有|已建|其他|其它|另一个)项目|计量点|表号|修改|改为|更新|调整/u.test(text);
  // Refusals are scoped to operations and targets in the shared contract.
  // Re-scanning individual characters here incorrectly negates distribution verbs.
  const plans=!nonActionableProposal(text)&&segments.some(x=>!/测试.*?(?:建项|建.{0,8}项目|方案|测算)|示例|历史/u.test(x)
    && (projectDirective.test(x)||(unscoped&&proposalDirective.test(x))||planDirective.test(x)));
  return exports===plans?null:exports?'EXPORT':'PROPOSAL';
}

export function parentAssistantModel(models: readonly string[]|undefined):boolean {
  if(!models||new Set(models).size!==models.length)return false;
  return ['PV','PV|STORAGE','CHARGING|PV|STORAGE','CHARGING|PV|STORAGE|WIND'].includes([...models].sort().join('|'));
}

export const maxAssistantConfirmationRounds=2;
export function assistantCanAsk(rounds:number) {
  return Number.isInteger(rounds)&&rounds>=0&&rounds<maxAssistantConfirmationRounds;
}

export function assistantArchiveCanStart(input:{
  objective:string; models:readonly string[]|undefined; meterCount:number;
  completePeriods:boolean; verifiedLocation:boolean; unresolvedMaterial:boolean;
  loadScope:'NO_LOAD'|'METER'|'FACTORY'|'UNRESOLVED';
}) {
  if(assistantProjectGoal(input.objective)!=='PROPOSAL'||!parentAssistantModel(input.models)||
     !input.completePeriods||!input.verifiedLocation||input.unresolvedMaterial||
     !Number.isSafeInteger(input.meterCount)||input.meterCount<1)return false;
  return input.meterCount===1?(input.loadScope==='NO_LOAD'||input.loadScope==='METER'):
    input.loadScope==='METER';
}

/** A free-form request is not itself a usable address field. */
export function assistantExplicitLocation(text:string):string|undefined {
 const values=[...new Set([...text.matchAll(/项目(?:地址|地点|所在地)?\s*(?:位于|在|是|为|[:：])\s*([^，,。；;？！!?\r\n]+)/gu)].map(m=>m[1]!.trim()))];
 return values.length===1?values[0]:undefined;
}

export function assistantMeterScope(input:string,numbers:readonly string[]):string[]|null {
 const tokens=input.trim().split(/[、，,\s]+/u).filter(Boolean);
 if(!tokens.length)return null;
 const matches=tokens.map(t=>numbers.includes(t)?[t]:/^[0-9]{4}$/u.test(t)?numbers.filter(n=>n.endsWith(t)):[]);
 if(matches.some(m=>m.length!==1))return null;
 const result=matches.map(m=>m[0]!);
 return new Set(result).size===result.length?result:null;
}

/** Outstanding work may only execute against the exact project context that authorized it. */
export type AssistantRunContext={id:string|null;scope:string|undefined;epoch:number;generation:number;revision:number|null|undefined};
export function sameAssistantRunContext(expected:AssistantRunContext, current:AssistantRunContext) {
 return expected.id!==null&&expected.revision!=null&&expected.id===current.id&&expected.scope===current.scope
   &&expected.epoch===current.epoch&&expected.generation===current.generation&&expected.revision===current.revision;
}

/** Only a real answer can fill a pending project's fields; discussion disarms its automatic goal. */
export function interruptsAssistantIntake(text:string, structuredAnswer:boolean) {
 return nonActionableProposal(text) && (!structuredAnswer || refusesProposal(text) || /如果|假如|倘若|举例|示例|[？?]/u.test(text));
}
