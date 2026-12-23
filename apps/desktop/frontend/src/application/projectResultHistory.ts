import type { HomeConversationTurn } from './homeConversation';
import type { ProjectAiStep } from './projectAi';
/** UI receipt only: immutable calculation/proposal identities remain authoritative. */
export interface ProjectResultReference {
 projectId:string; workspaceId:string; projectVersionId:string; proposalId:string; archiveSha256:string; draftRevision:number;
}
export interface ProjectResultReceipt extends ProjectResultReference {
 rows:readonly (readonly [string,string])[]; detail?:string; storageMetrics?:boolean;
 changedParameter?:import('./projectModification').ModificationParameter;
 installations?:ProjectAiStep['installations'];
}
export function savedProjectResultSteps(turns:readonly HomeConversationTurn[],projectId:string):ProjectAiStep[]{
 return turns.flatMap(turn=>{
  const receipt=turn.assistant?.projectResultReceipt;
  if(!receipt||receipt.projectId!==projectId)return [];
  return [{id:receipt.projectVersionId,after:turn.id,label:'已保存测算结果',rows:receipt.rows,
   resultVersion:receipt.projectVersionId,proposal:receipt,...(turn.assistant?.modificationLink?{modificationTurnId:turn.id}:{}),...(receipt.detail?{detail:receipt.detail}:{}),
   ...(receipt.storageMetrics?{storageMetrics:true}:{}),...(receipt.installations?{installations:receipt.installations}:{})}];
 });
}
