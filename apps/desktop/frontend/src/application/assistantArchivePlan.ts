/** P0 pilot: the model proposes an intent. It never supplies project data or triggers a write on its own. */
export type ArchivePlanIntent = 'PRELIMINARY'|'MEASURED_ONLY'|'READ_ONLY'|'OUTSIDE_PILOT';
export function archivePlanIntent(value:unknown):ArchivePlanIntent|null {
 return value==='PRELIMINARY'||value==='MEASURED_ONLY'||value==='READ_ONLY'||value==='OUTSIDE_PILOT'?value:null;
}
export type ArchiveRunPlan<T> =
 | {kind:'MEASURED'; batch:T}
 | {kind:'EXPERT_CHECK'; numbers:readonly string[]}
 | {kind:'BLOCK'; message:string};
export function archiveRunPlan<T>(input:{
 intent:ArchivePlanIntent;
 models:readonly string[]|undefined;
 numbers:readonly string[];
 measured:T|null;
 touWarnings?:readonly string[];

}):ArchiveRunPlan<T>{
 if(input.intent!=='PRELIMINARY'&&input.intent!=='MEASURED_ONLY')
  return {kind:'BLOCK',message:'本次未请求光储测算。'};
 if(input.models?.length!==2||!input.models.includes('PV')||!input.models.includes('STORAGE'))
  return {kind:'BLOCK',message:'所选模型已变化，本次未自动测算。'};
 if(input.numbers.length<2||input.numbers.some(n=>!n||n!==n.trim())||new Set(input.numbers).size!==input.numbers.length)
  return {kind:'BLOCK',message:'未能确认各计量点的完整表号。'};
 // Schedule discrepancies are handled on the affected point, never as a batch-wide veto.
 // Both paths stay scoped per meter. A factory curve never enters this function.
 if(input.measured)return {kind:'MEASURED',batch:input.measured};
 if(input.intent==='MEASURED_ONLY')
  return {kind:'BLOCK',message:'已保留账单。未找到可归属到单表的完整实测负荷。本次要求按实测，请补充各表独立且完整的逐时负荷，未用模拟替代。'};
 return {kind:'EXPERT_CHECK',numbers:[...input.numbers]};
}
