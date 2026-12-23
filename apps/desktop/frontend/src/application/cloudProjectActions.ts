import type {CloudProjectState} from '../infrastructure/projectFiles';

export function createLatestCloudProjectReader(
 read:(epoch:number)=>Promise<CloudProjectState>,currentEpoch:()=>number,
 accept:(state:CloudProjectState|null)=>void,
){
 let latest=0;
 return async(epoch:number,isCurrent:()=>boolean=()=>true)=>{
  if(epoch!==currentEpoch()||!isCurrent())return null;
  const ticket=++latest;
  const state=await read(epoch).catch(()=>null);
  if(ticket!==latest||epoch!==currentEpoch()||!isCurrent())return null;
  accept(state);
  return state;
 };
}

// Mutation responses are not list snapshots. A failed read must not turn a
// completed mutation into a failure or prompt another write.
export async function runCloudProjectAction(
 action:()=>Promise<unknown>,refresh:()=>Promise<unknown>,
 options:{refreshOnFailure?:boolean}={},
):Promise<void>{
 try{await action();}
 catch(error){if(options.refreshOnFailure)await refresh();throw error;}
 await refresh();
}
