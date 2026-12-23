import {expect,it,vi} from 'vitest';
import {adoptSimulationTrial, type TrialDraftPort} from './trialProjectAdoption';
import type {ProjectWorkspaceState} from './projectCouplingContract';
const draft={name:'光伏临时初测',country:'CN',workspace:{input:{models:['PV']}}} as ProjectWorkspaceState;
function adapter(revision=1):TrialDraftPort {
 return {open:vi.fn(async()=>({projectId:'new-id',revision,empty:true})),
  save:vi.fn(async()=>({projectId:'new-id',revision:revision+1})),
 };
}
it('saves the exact already prepared inputs once, never recycles trial run identity',async()=>{
 const port=adapter();
 await expect(adoptSimulationTrial(port,'new-id',draft,()=>true)).resolves.toEqual({projectId:'new-id',revision:2});
 expect(port.save).toHaveBeenCalledOnce();
 expect(port.save).toHaveBeenCalledWith('new-id',1,draft);
});
it('never writes stale accounts or nonempty existing drafts',async()=>{
 const port=adapter(2);
 await expect(adoptSimulationTrial(port,'new-id',draft,()=>true)).rejects.toThrow('TRIAL_DRAFT_NOT_EMPTY');
 const clean=adapter();
 await expect(adoptSimulationTrial(clean,'new-id',draft,()=>false)).rejects.toThrow('STALE_OPERATION');
 expect(port.save).not.toHaveBeenCalled();expect(clean.save).not.toHaveBeenCalled();
});
it('accepts a prior retry only when the current saved input is the same',async()=>{
 const port=adapter(2);
 port.open=vi.fn(async()=>({projectId:'new-id',revision:2,empty:false,state:draft}));
 await expect(adoptSimulationTrial(port,'new-id',draft,()=>true)).resolves.toEqual({projectId:'new-id',revision:2});
 expect(port.save).not.toHaveBeenCalled();
});
