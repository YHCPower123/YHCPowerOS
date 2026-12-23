import type {ProjectWorkspaceState} from './projectCouplingContract';

type Link = {projectId:string;revision:number};
export interface TrialDraftPort {
 open(projectId:string):Promise<Link & {empty:boolean;state?:ProjectWorkspaceState}>;
 save(projectId:string,expectedRevision:number,state:ProjectWorkspaceState):Promise<Link>;
}
const canonical = (v:unknown):string => {
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v && typeof v==='object')return '{'+Object.entries(v).filter(([,value])=>value!==undefined)
  .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,value])=>JSON.stringify(key)+':'+canonical(value)).join(',')+'}';
 return JSON.stringify(v)??'null';
};

/** Does not persist a tool Run as a project Run. There is no result argument. */
export async function adoptSimulationTrial(port:TrialDraftPort,projectId:string,state:ProjectWorkspaceState,current:()=>boolean):Promise<Link>{
 if(!current())throw Error('STALE_OPERATION');
 const existing=await port.open(projectId);
 if(!current())throw Error('STALE_OPERATION');
 if(existing.projectId!==projectId)throw Error('TRIAL_DRAFT_ID_MISMATCH');
 if(existing.state&&canonical(existing.state)===canonical(state))return {projectId,revision:existing.revision};
 if(!existing.empty||existing.revision!==1)throw Error('TRIAL_DRAFT_NOT_EMPTY');
 const receipt=await port.save(projectId,existing.revision,state);
 if(receipt.projectId!==projectId||receipt.revision!==existing.revision+1)throw Error('TRIAL_SAVE_RECEIPT_INVALID');
 return receipt;
}
