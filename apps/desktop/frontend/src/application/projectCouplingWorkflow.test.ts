import {expect,it,vi} from 'vitest';
import cases from '../../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from './workingDraft';
import {ProjectCouplingWorkflow,type ProjectCouplingPort} from './projectCouplingWorkflow';
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const content=()=>({...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:clone(cases.cases[0]!.value) as any});
function port(){
 const saved={projectId:'project-a',revision:1,savedAt:'2026-10-23T00:00:00Z',content:content()};
 return {open:vi.fn(async(id:string)=>({draft:{...clone(saved),projectId:id},archive:null,archiveSha256:null})),
 begin:vi.fn(async(_id:string,_revision:number,_content:any)=>({token:'token',inputFingerprint:'a'.repeat(64)})),
 save:vi.fn(async(projectId:string,revision:number,next:any,calculation:any)=>{
  if(revision!==saved.revision)throw Error('DRAFT_REVISION_CONFLICT');saved.revision++;saved.content=clone(next);
  return {projectId,draftRevision:saved.revision,savedAt:saved.savedAt,projectVersionId:calculation?'version':null,archiveSha256:calculation?'b'.repeat(64):null};
 }),cancel:vi.fn(async()=>{})};
}
it.each([['PV','STORAGE'],['WIND','STORAGE'],['WIND','PV','STORAGE'],['PV','STORAGE','CHARGING'],['WIND','PV','STORAGE','CHARGING'],['WIND','PV','DIESEL','STORAGE','CHARGING']])('generic coupled input owner preserves fixed sources and saves before binding: %j',async(...models)=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),{sameOpenedInputSources}=await import('./projectCouplingContract');
 const raw=content().couplingWorkspace;raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=models;raw.input.modelInputs={PV:{capacityKw:'200'},WIND:{capacityKw:'100',hubHeightM:'31'},STORAGE:{capacityKwh:'233'},CHARGING:{count:1,dailySessions:'7.2',dailySessionsPerPile:'3.6'},DIESEL:{count:1}};raw.input.commonFinance={enabled:false,values:{}};
 const primary=models.includes('PV')?'PV':'WIND',input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();
 const first=codec.pack('generic-source',input,raw.editor,null),next=codec.pack('generic-source',{...input,modelInputs:{...input.modelInputs,[primary]:{...input.modelInputs[primary],capacityKw:'210'}}},raw.editor,null);
 expect(next.input.load).toBe(first.input.load);expect(next.input.modelInputs[primary]!.capacityKw).toBe('210');expect(first.input.modelInputs[primary]!.capacityKw).not.toBe('210');
 const draft=(w:typeof first)=>({...content(),projectName:'项目',couplingWorkspace:w});expect(sameOpenedInputSources(draft(first),draft(next))).toBe(true);
 const secondary=codec.pack('generic-source',{...input,modelInputs:{...input.modelInputs,STORAGE:{capacityKwh:'234'}}},raw.editor,null);expect(sameOpenedInputSources(draft(first),draft(secondary))).toBe(false);
 const saved={projectId:'project-a',revision:1,savedAt:'2026-11-06',content:draft(first)},receipt={projectId:'project-a',draftRevision:2,savedAt:'2026-11-06',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'run',inputFingerprint:'c'.repeat(64)};
 const p={...port(),openSummary:vi.fn(async()=>({draft:saved,saved:null,openedInput:{token:'opened',inputFingerprint:'a'.repeat(64),sourceFingerprint:'b'.repeat(64)}})),prepareInput:vi.fn(async():Promise<any>=>{throw Error('FULL_BODY_NOT_NEEDED');}),editInput:vi.fn(async()=>receipt),adoptOpenedInput:vi.fn(async()=>receipt)};
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('项目','CN',next);expect((await w.begin()).token).toBe('run');expect(p.adoptOpenedInput).toHaveBeenCalledOnce();expect(p.save).not.toHaveBeenCalled();expect(p.prepareInput).not.toHaveBeenCalled();expect(p.begin).not.toHaveBeenCalled();expect(w.draft.revision).toBe(2);
 p.prepareInput.mockResolvedValueOnce({...receipt,draftRevision:3,token:'refreshed-source'});w.update('项目','CN',secondary);expect((await w.begin()).token).toBe('refreshed-source');expect(p.prepareInput).toHaveBeenCalledOnce();expect((p.prepareInput.mock.calls[0]as any)[2].couplingWorkspace.input.modelInputs.STORAGE.capacityKwh).toBe('234');w.dispose();
});
it('flush serializes edits, skips unchanged input and begins only after persistence',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');
 await w.flush();expect(p.save).not.toHaveBeenCalled();
 w.update('第一版','CN',content().couplingWorkspace);
 const first=w.flush();w.update('第二版','CN',content().couplingWorkspace);const second=w.flush();
 await Promise.all([first,second]);expect(w.draft.dirty).toBe(false);expect(w.draft.content.projectName).toBe('第二版');
 const count=p.save.mock.calls.length;await w.flush();expect(p.save).toHaveBeenCalledTimes(count);
 w.update('计算前编辑','CN',content().couplingWorkspace);await w.begin();
 expect(p.begin.mock.calls.at(-1)?.[1]).toBe(w.draft.revision);
});
it('removal flushes input, cancels work, and prevents later edits and runs',async()=>{
 const p={...port(),remove:vi.fn(async(projectId:string)=>({projectId,removedAt:'2026-10-23T00:00:00Z'}))};
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('最后输入','CN',content().couplingWorkspace);
 await w.remove();expect(p.remove).toHaveBeenCalledWith('project-a',2);
 expect(()=>w.update('晚到输入','CN',content().couplingWorkspace)).toThrow();
 await expect(w.begin()).rejects.toThrow();
});
it('waits for a charging archive already saving before binding the next edited run',async()=>{
 const p=port(),persist=p.save.getMockImplementation()!;
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');
 const workspace=content().couplingWorkspace;workspace.input.models=['CHARGING'];
 w.update('charging','CN',workspace);const first=await w.begin();
 expect(w.complete(first,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(true);
 let finish!:()=>void;
 p.save.mockImplementationOnce((...args)=>new Promise(resolve=>{finish=()=>{void persist(...args).then(resolve);};}));
 const archiving=w.flush();for(let i=0;i<20;i++)await Promise.resolve();
 expect(finish).toBeTypeOf('function');
 w.update('charging edited','CN',workspace);
 let next:any,error:unknown;const beginning=w.begin().then(v=>{next=v;},cause=>{error=cause;});
 for(let i=0;i<20;i++)await Promise.resolve();
 expect(error).toBeUndefined();expect(next).toBeUndefined();
 finish();await Promise.all([archiving,beginning]);
 expect(error).toBeUndefined();expect(next?.token).toBe('token');
 expect(w.draft.dirty).toBe(false);expect(w.draft.content.projectName).toBe('charging edited');
 expect(p.begin.mock.calls.at(-1)?.[1]).toBe(w.draft.revision);w.dispose();
});
it('opens exact saved input without calculating or reading current defaults; saves incomplete settings',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');expect(p.begin).not.toHaveBeenCalled();
 w.update('我的项目','CN',content().couplingWorkspace);expect(w.draft.dirty).toBe(true);
 await w.save();expect(p.save.mock.calls[0]![3]).toBeNull();expect(w.draft.dirty).toBe(false);
 const again=new ProjectCouplingWorkflow(p);await again.open('project-a');expect(again.draft.content.projectName).toBe('我的项目');
});
it('passes only IDs of a matching completed run to save, never browser output tables',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');const binding=await w.begin();
 const run={actual:{requestId:'physical'},finance:{requestId:'finance'},baselines:{PV:{physical:{requestId:'bp'},finance:{requestId:'bf'}}}} as any;
 w.complete(binding,run);await w.save();
 expect(p.save.mock.calls[0]![3]).toEqual({...binding,selection:{actual:{physicalRequestId:'physical',financeRequestId:'finance'},baselines:{PV:{physicalRequestId:'bp',financeRequestId:'bf'}}}});
});
it('does not save an old result with edited inputs and preserves dirty state when saving fails',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');const binding=await w.begin();
 w.update('改名','CN',content().couplingWorkspace);w.complete(binding,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any);
 p.save.mockRejectedValueOnce(Error('DRAFT_REVISION_CONFLICT'));await expect(w.save()).rejects.toThrow('DRAFT_REVISION_CONFLICT');expect(w.draft.dirty).toBe(true);
 expect(p.save.mock.calls[0]![3]).toBeNull();
});
it('rejects mismatched successful receipts instead of claiming saved',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('修改','CN',content().couplingWorkspace);
 p.save.mockResolvedValueOnce({projectId:'other',draftRevision:2,savedAt:'2026-10-23T00:00:00Z',projectVersionId:null,archiveSha256:null});
 await expect(w.save()).rejects.toThrow('PROJECT_SAVE_RECEIPT_INVALID');expect(w.draft.dirty).toBe(true);
});
it('ignores late opens and late run bindings after switching or disposal',async()=>{
 const p=port();let finish!:(value:any)=>void;p.open.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 const w=new ProjectCouplingWorkflow(p as ProjectCouplingPort),first=w.open('project-a');await w.open('project-b');
 finish({draft:{projectId:'project-a',revision:1,savedAt:'2026-10-23T00:00:00Z',content:content()},archive:null,archiveSha256:null});await first;
 expect(w.draft.projectId).toBe('project-b');w.dispose();await expect(w.begin()).rejects.toThrow();expect(p.cancel).toHaveBeenCalled();
});

it.runIf(process.env.YHC_RESIDENT_PROJECT_ARCHIVE==='1')('reopens the actual Native V1.1 archive with original independent baselines and no calculation',async()=>{
 const {readFileSync}=await import('node:fs');const {createProjectCouplingPort}=await import('../infrastructure/projectCouplingBridge');const {restoreCouplingRun}=await import('./couplingWorkflow');
 const archived=JSON.parse(readFileSync('C:/example/coupled-runtime-migration-v10-20261025/m3-resident-project-opened.json','utf8'));
 const invoke=vi.fn(async(command:string)=>{if(command!=='open_project_coupling')throw Error('REOPEN_MUST_NOT_RECALCULATE');return archived;});
 const legacy=createProjectCouplingPort(invoke);delete legacy.openSummary; // Recorded old producer exposes only the original full view.
 const workflow=new ProjectCouplingWorkflow(legacy);await workflow.open(archived.draft.projectId);
 const restored=restoreCouplingRun(workflow.opened!.archive!.calculation);
 expect(restored.actual.contractVersion).toBe('1.1.0');expect(restored.actual.numericPolicy).toBeDefined();
 expect(restored.finance.evaluation.discountRate).toBe('0.07');expect(Object.keys(restored.baselines).sort()).toEqual(['PV','STORAGE']);
 expect(restored.baselines.PV!.physical.contractVersion).toBe('1.0.0');expect(restored.baselines.STORAGE!.physical.contractVersion).toBe('1.0.0');
 expect(restored).not.toHaveProperty('timings');expect(workflow.draft.dirty).toBe(false);expect(invoke).toHaveBeenCalledTimes(1);
},180000);

it('reuses wind capacity snapshots while keeping hub height and model changes in source identity',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow');
 const {sameOpenedInputSources}=await import('./projectCouplingContract');
 const raw=content().couplingWorkspace;raw.input.models=['WIND'];raw.input.modelInputs={WIND:{capacityKw:'100',hubHeightM:'31'}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();
 const a=codec.pack('wind-source',input,raw.editor,null);
 const b=codec.pack('wind-source',{...input,modelInputs:{WIND:{capacityKw:'101',hubHeightM:'31'}}},raw.editor,null);
 expect(a.input.modelInputs.WIND!.capacityKw).toBe('100');expect(b.input.modelInputs.WIND!.capacityKw).toBe('101');expect(b.input.load).toBe(a.input.load);
 const draft=(w:typeof a)=>({...content(),couplingWorkspace:w});
 expect(sameOpenedInputSources(draft(a),draft(b))).toBe(true);
 const c=codec.pack('wind-source',{...input,modelInputs:{WIND:{capacityKw:'101',hubHeightM:'40'}}},raw.editor,null);
 expect(c.input.modelInputs.WIND!.hubHeightM).toBe('40');expect(sameOpenedInputSources(draft(b),draft(c))).toBe(false);
 const d=codec.pack('wind-source',{...input,models:['WIND','STORAGE']},raw.editor,null);
 expect(sameOpenedInputSources(draft(c),draft(d))).toBe(false);
});

it('keeps storage power and resource reservations in the immutable input source',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow');const {sameOpenedInputSources}=await import('./projectCouplingContract');
 const raw=content().couplingWorkspace;raw.input.models=['STORAGE'];raw.input.modelInputs={STORAGE:{capacityKwh:'233',chargePowerKw:'112'}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();
 const a=codec.pack('storage-source',input,raw.editor,null),b=codec.pack('storage-source',{...input,modelInputs:{STORAGE:{capacityKwh:'234',chargePowerKw:'112'}}},raw.editor,null);
 const draft=(w:typeof a)=>({...content(),couplingWorkspace:w});
 expect(a.input.modelInputs.STORAGE!.capacityKwh).toBe('233');expect(b.input.modelInputs.STORAGE!.capacityKwh).toBe('234');expect(b.input.load).toBe(a.input.load);expect(sameOpenedInputSources(draft(a),draft(b))).toBe(true);
 const c=codec.pack('storage-source',{...input,modelInputs:{STORAGE:{capacityKwh:'234',chargePowerKw:'113'}}},raw.editor,null);
 expect(c.input.modelInputs.STORAGE!.chargePowerKw).toBe('113');expect(sameOpenedInputSources(draft(b),draft(c))).toBe(false);
 const d=codec.pack('storage-source',{...input,references:{...input.references,STORAGE:{...input.references.STORAGE,peakEnabled:true,peakPowerKw:'10'}}},raw.editor,null);
 expect(sameOpenedInputSources(draft(a),draft(d))).toBe(false);
});

it('prepares the full reopened storage input when a physical reservation changes',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),raw=content().couplingWorkspace;
 raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=['STORAGE'];raw.input.modelInputs={STORAGE:{capacityKwh:'233'}};raw.input.commonFinance={enabled:false,values:{}};
 const saved={projectId:'project-a',revision:1,savedAt:'2026-11-05',content:{...content(),projectName:'项目',couplingWorkspace:raw}};
 const receipt={projectId:'project-a',draftRevision:2,savedAt:'2026-11-05',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'run',inputFingerprint:'c'.repeat(64)};
 const p={...port(),openSummary:vi.fn(async()=>({draft:saved,saved:null,openedInput:{token:'opened',inputFingerprint:'a'.repeat(64),sourceFingerprint:'b'.repeat(64)}})),prepareInput:vi.fn(async()=>receipt),editInput:vi.fn(async()=>receipt),adoptOpenedInput:vi.fn(async()=>{throw Error('PHYSICAL_SOURCE_MUST_BE_PREPARED');})};
 const w=new ProjectCouplingWorkflow(p),codec=new ProjectInputCodec();await w.open('project-a');
 const next={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'},references:{...raw.input.references,STORAGE:{...raw.input.references.STORAGE,peakEnabled:true,peakPowerKw:'10'}}};
 w.update('项目','CN',codec.pack('source',next,raw.editor,null));expect((await w.begin()).token).toBe('run');expect(p.prepareInput).toHaveBeenCalledOnce();expect(p.adoptOpenedInput).not.toHaveBeenCalled();w.dispose();
});

it('keeps charging equipment count as an integer and power in the immutable source',async()=>{
 const {ProjectInputCodec,projectInputDelta}=await import('./projectCouplingWorkflow');const {sameOpenedInputSources}=await import('./projectCouplingContract');
 const raw=content().couplingWorkspace;raw.input.models=['CHARGING'];raw.input.modelInputs={CHARGING:{count:1,ratedPowerKw:'240'}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();
 const a=codec.pack('charging-source',input,raw.editor,null),b=codec.pack('charging-source',{...input,modelInputs:{CHARGING:{count:2,ratedPowerKw:'240'}}},raw.editor,null);
 expect(a.input.modelInputs.CHARGING!.count).toBe(1);expect(b.input.modelInputs.CHARGING!.count).toBe(2);expect(b.input.load).toBe(a.input.load);
 const delta=projectInputDelta(b);expect(delta.chargingCount).toBe(2);expect(delta).not.toHaveProperty('pvCapacityKw');expect(delta).not.toHaveProperty('storageCapacityKwh');
 const draft=(w:typeof a)=>({...content(),couplingWorkspace:w});expect(sameOpenedInputSources(draft(a),draft(b))).toBe(true);
 const c=codec.pack('charging-source',{...input,modelInputs:{CHARGING:{count:2,ratedPowerKw:'360'}}},raw.editor,null);
 expect(c.input.modelInputs.CHARGING!.ratedPowerKw).toBe('360');expect(sameOpenedInputSources(draft(b),draft(c))).toBe(false);
});

it.each([['PV'],['PV','STORAGE'],['WIND'],['STORAGE'],['CHARGING']])('owned %j snapshots reuse immutable adoption and combine persistence with the Run binding',async(...models)=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow');
 const raw=content().couplingWorkspace;raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=models;raw.input.modelInputs={PV:{capacityKw:'200'},WIND:{capacityKw:'100',hubHeightM:'31'},STORAGE:{capacityKwh:'233'},CHARGING:{count:1}};raw.input.commonFinance={enabled:false,values:{}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}};
 const codec=new ProjectInputCodec();const a=codec.pack('source-1',input,raw.editor,null);
 const b=codec.pack('source-1',{...input,evaluation:{operatingYears:25,discountRate:'0.07'}},raw.editor,null);
 expect(b.input.load).toBe(a.input.load);if(models.length===1&&models[0]==='STORAGE')expect(b.input.modelInputs.STORAGE).toEqual(a.input.modelInputs.STORAGE);else expect(b.input.modelInputs.STORAGE).toBe(a.input.modelInputs.STORAGE);
 const p={...port(),prepareInput:vi.fn(async(_id:string,revision:number)=>({projectId:'project-a',draftRevision:revision+1,savedAt:'2026-10-25T00:00:00Z',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'token',inputFingerprint:'a'.repeat(64)})),editInput:vi.fn(async()=>{throw Error('NOT_EXPECTED');}),disposeInput:vi.fn(async()=>{})};
 const w=new ProjectCouplingWorkflow(p as any);await w.open('project-a');w.update('项目','CN',a);const binding=await w.begin();
 expect(p.prepareInput).toHaveBeenCalledTimes(1);expect(p.begin).not.toHaveBeenCalled();expect(p.save).not.toHaveBeenCalled();expect(w.draft.revision).toBe(2);expect(binding.token).toBe('token');
 expect(Object.keys(binding).sort()).toEqual(['inputFingerprint','token']);
 expect(w.complete(binding,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(true);p.save.mockResolvedValueOnce({projectId:'project-a',draftRevision:3,savedAt:'2026-10-25T00:00:00Z',projectVersionId:'version',archiveSha256:'b'.repeat(64)});await w.save();expect(Object.keys(p.save.mock.calls.at(-1)![3]).sort()).toEqual(['inputFingerprint','selection','token']);w.dispose();expect(p.disposeInput).toHaveBeenCalled();
});

it('coalesces edits during combined persistence and rejects the superseded run binding',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow');const raw=content().couplingWorkspace;raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=['PV','STORAGE'];raw.input.modelInputs={PV:{capacityKw:'200'},STORAGE:{capacityKwh:'233'}};raw.input.commonFinance={enabled:false,values:{}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();
 let finish!:(value:any)=>void;const receipt=(revision:number)=>({projectId:'project-a',draftRevision:revision+1,savedAt:'2026-10-25T00:00:00Z',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:revision,token:'token-'+revision,inputFingerprint:'a'.repeat(64)});
 const p={...port(),prepareInput:vi.fn((_id:string,_r:number)=>new Promise<any>(resolve=>{finish=resolve;})),editInput:vi.fn(async(_id:string,r:number,_owner:any,_delta:any)=>receipt(r)),disposeInput:vi.fn(async()=>{})};
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('项目','CN',codec.pack('one',input,raw.editor,null));const flushing=w.flush();
 await Promise.resolve();w.update('项目','CN',codec.pack('one',{...input,evaluation:{operatingYears:25,discountRate:'0.07'}},raw.editor,null));w.update('项目','CN',codec.pack('one',{...input,evaluation:{operatingYears:25,discountRate:'0.08'}},raw.editor,null));finish(receipt(1));await flushing;
 expect(p.prepareInput).toHaveBeenCalledTimes(1);expect(p.editInput).toHaveBeenCalledTimes(1);expect(p.editInput.mock.calls[0]![3].evaluation.discountRate).toBe('0.08');expect(w.draft.revision).toBe(3);expect(w.draft.dirty).toBe(false);
 const binding=await w.begin();expect(binding.token).toBe('token-2');w.update('项目','CN',codec.pack('two',input,raw.editor,null));expect(w.complete(binding,{actual:{requestId:'old'},finance:{requestId:'old-finance'},baselines:{}} as any)).toBe(false);w.dispose();
});

it('does not silently retry failed early persistence when the same calculation reaches its binding gate',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),raw=content().couplingWorkspace;raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=['PV','STORAGE'];raw.input.modelInputs={PV:{capacityKw:'200'},STORAGE:{capacityKwh:'233'}};raw.input.commonFinance={enabled:false,values:{}};
 const codec=new ProjectInputCodec(),workspace=codec.pack('one',{...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},raw.editor,null);
 const receipt={projectId:'project-a',draftRevision:2,savedAt:'2026-10-25',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'current',inputFingerprint:'a'.repeat(64)};
 const p={...port(),prepareInput:vi.fn(async()=>receipt),editInput:vi.fn(async()=>receipt)};p.prepareInput.mockRejectedValueOnce(Error('SAVE_OFFLINE'));
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('项目','CN',workspace);await expect(w.flush()).rejects.toThrow('SAVE_OFFLINE');
 await expect(w.begin()).rejects.toThrow('PROJECT_SAVE_RETRY_REQUIRED');expect(p.prepareInput).toHaveBeenCalledOnce();expect(w.pendingSave).toBe(true);
 await w.flush();expect((await w.begin()).token).toBe('current');expect(p.prepareInput).toHaveBeenCalledTimes(2);w.dispose();
});

it('shows the owned saved input before the large archive arrives and rejects late restoration after editing',async()=>{
 const {ownSavedProjectDraft}=await import('./projectWorkflow');
 const p=port(),initial=ownSavedProjectDraft((await p.open('project-a')).draft);
 let finish!:(v:any)=>void;p.open.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
 const w=new ProjectCouplingWorkflow(p),ready=vi.fn();
 const opening=w.open('project-a',initial,ready);
 expect(ready).toHaveBeenCalledOnce();expect(w.draft.revision).toBe(1);
 expect(w.opened).toBeNull();
 w.update('归档读取中修改','CN',content().couplingWorkspace);
 finish({draft:structuredClone(initial),archive:null,archiveSha256:null});await opening;
 expect(w.draft.content.projectName).toBe('归档读取中修改');expect(w.draft.dirty).toBe(true);
 expect(w.archiveRestorable).toBe(false);expect(p.begin).not.toHaveBeenCalled();
});

it('opens the checked input as soon as it arrives and keeps an edit made before the saved result',async()=>{
 const {ownSavedProjectDraft}=await import('./projectWorkflow');const draft=ownSavedProjectDraft({projectId:'project-a',revision:1,savedAt:'2026-10-23T00:00:00Z',content:content()});
 let finish!:(v:any)=>void,show!:(v:any)=>void;const p=port(),releaseSaved=vi.fn(async()=>{}),openSummary=vi.fn((_id:any,_initial:any,_head:any,onInput:any)=>{show=onInput;return new Promise(r=>{finish=r;});});Object.assign(p,{openSummary,releaseSaved});
 const w=new ProjectCouplingWorkflow(p),ready=vi.fn(),pending=w.open('project-a',undefined,ready);await Promise.resolve();
 show({...draft});show(ownSavedProjectDraft({...draft,projectId:'project-b'}));expect(ready).not.toHaveBeenCalled();
 show(draft);show(draft);expect(ready).toHaveBeenCalledOnce();expect(w.draft.projectId).toBe('project-a');expect(w.opened).toBeNull();
 w.update('读取结果时修改','CN',content().couplingWorkspace);
 finish({draft,saved:{readToken:'native-read',projectVersionId:'v',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{}}});await pending;
 expect(ready).toHaveBeenCalledOnce();expect(w.draft.content.projectName).toBe('读取结果时修改');expect(w.archiveRestorable).toBe(false);expect(releaseSaved).toHaveBeenCalledWith('project-a','native-read');w.dispose();
});

it('cannot accept a caller boolean or a serialized object as an already validated opening snapshot',async()=>{
 const {ownSavedProjectDraft}=await import('./projectWorkflow');const p=port();
 const initial=ownSavedProjectDraft((await p.open('project-a')).draft);p.open.mockClear();
 const w=new ProjectCouplingWorkflow(p);await expect(w.open('project-a',structuredClone(initial))).rejects.toThrow('PROJECT_SAVED_DRAFT_NOT_OWNED');
 expect(p.open).not.toHaveBeenCalled();
});

it('releases a late saved projection after the already-shown input was edited',async()=>{
 const {ownSavedProjectDraft}=await import('./projectWorkflow');const initial=ownSavedProjectDraft({projectId:'project-a',revision:1,savedAt:'2026-10-23T00:00:00Z',content:content()});
 let finish!:(v:any)=>void;const p=port(),releaseSaved=vi.fn(async()=>{});Object.assign(p,{openSummary:vi.fn(()=>new Promise(r=>{finish=r;})),releaseSaved});
 const w=new ProjectCouplingWorkflow(p);const pending=w.open('project-a',initial);w.update('已经修改','CN',content().couplingWorkspace);
 finish({draft:initial,saved:{readToken:'native-read',projectVersionId:'v',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{}}});await pending;
 expect(w.archiveRestorable).toBe(false);expect(w.savedMetrics).toBeNull();expect(releaseSaved).toHaveBeenCalledWith('project-a','native-read');expect(w.draft.content.projectName).toBe('已经修改');w.dispose();
});

it.each([['PV'],['PV','STORAGE'],['WIND'],['STORAGE'],['CHARGING']])('adopts the native opened %j input for the first primary parameter edit without retransmitting the full body',async(...models)=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),raw=content().couplingWorkspace;raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=models;raw.input.modelInputs={PV:{capacityKw:'200'},WIND:{capacityKw:'200'},STORAGE:{capacityKwh:'233'},CHARGING:{count:1}};raw.input.commonFinance={enabled:false,values:{}};
 const saved={projectId:'project-a',revision:1,savedAt:'2026-10-26',content:{...content(),projectName:'项目',couplingWorkspace:raw}},openedInput={token:'opened-native',inputFingerprint:'a'.repeat(64),sourceFingerprint:'b'.repeat(64)};
 const receipt={projectId:'project-a',draftRevision:2,savedAt:'2026-10-26',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'run',inputFingerprint:'c'.repeat(64)};
 const p={...port(),openSummary:vi.fn(async()=>({draft:saved,saved:null,openedInput})),prepareInput:vi.fn(async()=>{throw Error('FULL_BODY_NOT_NEEDED');}),editInput:vi.fn(async()=>receipt),adoptOpenedInput:vi.fn(async(_project:string,_revision:number,_opened:any,_delta:any)=>receipt)};
 const model=models.length===1&&models[0]==='CHARGING'?'CHARGING':models.length===1&&models[0]==='STORAGE'?'STORAGE':models[0]==='WIND'?'WIND':'PV',field=model==='CHARGING'?'count':model==='STORAGE'?'capacityKwh':'capacityKw',value=model==='CHARGING'?2:'210';
 const w=new ProjectCouplingWorkflow(p),codec=new ProjectInputCodec();await w.open('project-a');const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'},modelInputs:{...raw.input.modelInputs,[model]:{[field]:value}}};
 w.update('项目','CN',codec.pack('same-source',input,raw.editor,null));const binding=await w.begin();expect(binding.token).toBe('run');expect(p.prepareInput).not.toHaveBeenCalled();expect(p.adoptOpenedInput).toHaveBeenCalledOnce();expect(p.adoptOpenedInput.mock.calls[0]![2]).toBe(openedInput);expect(p.adoptOpenedInput.mock.calls[0]![3][model==='CHARGING'?'chargingCount':model==='STORAGE'?'storageCapacityKwh':model==='WIND'?'windCapacityKw':'pvCapacityKw']).toBe(value);expect((w.draft.content as any).couplingWorkspace.input.modelInputs[model][field]).toBe(value);w.dispose();
});

it('seeds the codec only from a qualified read-only saved workspace and keeps immutable source identity',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),{readOnlyProjectWorkspace}=await import('./projectCouplingContract');const raw=content().couplingWorkspace,saved=readOnlyProjectWorkspace(raw),codec=new ProjectInputCodec() as any;
 expect(typeof codec.seed).toBe('function');codec.seed('restored-source',saved);
 const input={...saved.input,common:{...saved.input.common,projectName:'项目',countryCode:'CN'},evaluation:{operatingYears:25,discountRate:'0.07'}};
 const next=codec.pack('restored-source',input,saved.editor,saved.adopted);expect(next.input.load).toBe(saved.input.load);expect(next.adopted).toBe(saved.adopted);
 expect(()=>codec.seed('unknown',Object.freeze(clone(raw)))).toThrow('PROJECT_SAVED_DRAFT_NOT_OWNED');
});

it('reads saved pages separately and rejects a late page after input edits or project changes',async()=>{
 const draft={projectId:'project-a',revision:1,savedAt:'2026-10-27',content:content()};
 const saved={readToken:'read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{}};
 let finish!:(value:any)=>void;
 const p={...port(),openSummary:vi.fn(async()=>({draft,saved})),readPage:vi.fn(()=>new Promise<any>(r=>{finish=r;})),releaseSaved:vi.fn(async()=>{})};
 const w=new ProjectCouplingWorkflow(p as unknown as ProjectCouplingPort);await w.open('project-a');const partition={kind:'PROJECT_SAVED_PARTITION_V1',page:'FINANCE'};
 const first=w.readSavedPage('FINANCE');finish(partition);expect(await first).toBe(partition);expect(p.begin).not.toHaveBeenCalled();expect(p.save).not.toHaveBeenCalled();
 const late=w.readSavedPage('ANALYSIS');w.update('已修改','CN',content().couplingWorkspace);finish({...partition,page:'ANALYSIS'});expect(await late).toBeNull();
 expect(await w.readSavedPage('FINANCE')).toBeNull();expect(p.readPage).toHaveBeenCalledTimes(2);w.dispose();
});

it.each([['PV'],['PV','STORAGE'],['WIND'],['STORAGE'],['CHARGING']].flatMap(models=>['primary','commonFinance'].map(missing=>({models,missing}))))('saves unfinished $models through the original writer when $missing is absent',async({models,missing})=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),raw=content().couplingWorkspace;
 raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=models;raw.input.modelInputs={PV:{capacityKw:'200'},WIND:{capacityKw:'100'},STORAGE:{capacityKwh:'233'},CHARGING:{count:1}};raw.input.commonFinance={enabled:false,values:{}};
 const model=models.length===1&&models[0]==='CHARGING'?'CHARGING':models.length===1&&models[0]==='STORAGE'?'STORAGE':models[0]==='WIND'?'WIND':'PV',field=model==='CHARGING'?'count':model==='STORAGE'?'capacityKwh':'capacityKw';
 if(missing==='primary')delete raw.input.modelInputs[model]![field];else delete raw.input.commonFinance;
 const p={...port(),prepareInput:vi.fn(async()=>{throw Error('PROJECT_INPUT_DELTA_INVALID');}),editInput:vi.fn(async()=>{throw Error('PROJECT_INPUT_DELTA_INVALID');})};
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');const codec=new ProjectInputCodec();
 w.update('待完善的新项目','CN',codec.pack('new',{...raw.input,common:{...raw.input.common,projectName:'待完善的新项目',countryCode:'CN'}},raw.editor,null));
 await w.flush();expect(w.pendingSave).toBe(false);expect(w.draft.revision).toBe(2);expect(p.prepareInput).not.toHaveBeenCalled();expect(p.save).toHaveBeenCalledOnce();
 const saved=p.save.mock.calls[0]![2].couplingWorkspace.input;
 expect(Object.hasOwn(saved.modelInputs[model]!,field)).toBe(missing!=='primary');expect(Object.hasOwn(saved,'commonFinance')).toBe(missing!=='commonFinance');
 const next={...raw.input,common:{...raw.input.common,projectName:'待完善的新项目',countryCode:'CN'},evaluation:{...raw.input.evaluation,discountRate:'0.07'}};
 w.update('待完善的新项目','CN',codec.pack('new',next,raw.editor,null));await w.flush();expect(p.save).toHaveBeenCalledTimes(2);expect(p.prepareInput).not.toHaveBeenCalled();w.dispose();
});

it('shares one binding task for the same committed input and never lets a duplicate begin cancel it',async()=>{
 const p=port();let finish!:(v:any)=>void;p.begin.mockImplementation(()=>new Promise(r=>{finish=r;}));
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');const a=w.begin(),b=w.begin();await Promise.resolve();await Promise.resolve();
 expect(p.begin).toHaveBeenCalledOnce();finish({token:'same-input',inputFingerprint:'a'.repeat(64)});
 const [x,y]=await Promise.all([a,b]);expect(x).toBe(y);expect(w.complete(x,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(true);w.dispose();
});


async function queuedArchiveFixture(){
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),raw=content().couplingWorkspace;
 raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=['PV','STORAGE'];raw.input.modelInputs={PV:{capacityKw:'200'},STORAGE:{capacityKwh:'233'}};raw.input.commonFinance={enabled:false,values:{}};
 const input={...raw.input,common:{...raw.input.common,projectName:'项目',countryCode:'CN'}},codec=new ProjectInputCodec();let revision=1;
 const receipt=(r:number,archive=false)=>({projectId:'project-a',draftRevision:r+1,savedAt:'2026-10-28',projectVersionId:archive?'version':null,archiveSha256:archive?'b'.repeat(64):null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:r,token:'token-'+r,inputFingerprint:'a'.repeat(64)});
 const commit=async(_id:string,r:number)=>{if(r!==revision)throw Error('DRAFT_REVISION_CONFLICT');revision++;return receipt(r);};
 let finish!:(error?:string)=>void;
 const p={...port(),prepareInput:vi.fn(commit),editInput:vi.fn(commit),save:vi.fn((_id:string,r:number)=>new Promise<any>((resolve,reject)=>{finish=(error?:string)=>{if(error)return reject(Error(error));if(r!==revision)return reject(Error('DRAFT_REVISION_CONFLICT'));revision++;resolve(receipt(r,true));};}))};
 const w=new ProjectCouplingWorkflow(p);await w.open('project-a');const edit=(capacity:string)=>w.update('项目','CN',codec.pack('source',{...input,modelInputs:{...input.modelInputs,PV:{capacityKw:capacity}}},raw.editor,null));
 edit('200');const binding=await w.begin();expect(w.complete(binding,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(true);
 return {w,p,edit,finish:(error?:string)=>finish(error),externalWrite:()=>{revision++;}};
}
it('binds newly saved input while the preceding complete archive is still packing',async()=>{
 const {w,p,edit,finish}=await queuedArchiveFixture();const archiving=w.flush();for(let i=0;i<20;i++)await Promise.resolve();expect(p.save).toHaveBeenCalledOnce();
 edit('210');let next:any;const binding=w.begin().then(v=>{next=v;});for(let i=0;i<20;i++)await Promise.resolve();
 expect(next?.token).toBe('token-2');expect(w.pendingSave).toBe(true);expect(w.draft.dirty).toBe(false);
 finish();await Promise.all([binding,archiving]);expect(w.draft.revision).toBe(3);expect(w.pendingSave).toBe(false);expect(w.inputSaveFailed).toBe(false);
 expect(w.complete(next,{actual:{requestId:'new-p'},finance:{requestId:'new-f'},baselines:{}} as any)).toBe(true);w.dispose();
});
it('keeps a real archive I/O failure visible without poisoning a newer committed input',async()=>{
 const {w,edit,finish}=await queuedArchiveFixture();const archiving=w.flush();const observed=expect(archiving).rejects.toThrow('DISK_FULL');for(let i=0;i<20;i++)await Promise.resolve();
 edit('220');const next=await w.begin();finish('DISK_FULL');await observed;
 expect(w.draft.revision).toBe(3);expect(w.inputSaveFailed).toBe(false);expect((await w.begin()).token).toBe(next.token);w.dispose();
});
it('reconciles only its own successful archive revision before persisting a newer input',async()=>{
 const {w,p,edit,finish}=await queuedArchiveFixture();const archiving=w.flush();for(let i=0;i<20;i++)await Promise.resolve();edit('230');finish();
 const binding=await w.begin();const saved=await archiving;expect(saved?.draftRevision).toBe(4);expect(saved?.projectVersionId).toBeNull();expect(binding.token).toBe('token-3');expect(w.draft.revision).toBe(4);expect(w.draft.dirty).toBe(false);expect(p.editInput.mock.calls.length).toBeLessThanOrEqual(2);w.dispose();
});
it('does not hide another writer conflict behind an in-flight archive',async()=>{
 const {w,edit,finish,externalWrite}=await queuedArchiveFixture();const archiving=w.flush();const observed=expect(archiving).rejects.toThrow('DRAFT_REVISION_CONFLICT');for(let i=0;i<20;i++)await Promise.resolve();
 edit('240');externalWrite();const beginning=w.begin();const rejected=expect(beginning).rejects.toThrow('DRAFT_REVISION_CONFLICT');finish();await Promise.all([observed,rejected]);expect(w.draft.dirty).toBe(true);w.dispose();
});

it('keeps address-only edits through the owned input codec instead of returning the previous revision',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow');const {restoreProjectInput}=await import('./projectCouplingContract');
 const seed=content().couplingWorkspace,codec=new ProjectInputCodec(),input=restoreProjectInput(seed,'项目','CN');
 const first=codec.pack('source',input,seed.editor,null);const next=codec.pack('source',input,{...seed.editor,projectAddress:'新地址'},null);
 expect(next).not.toBe(first);expect(next.editor.projectAddress).toBe('新地址');expect(first.editor.projectAddress).toBeUndefined();
 expect(codec.pack('source',input,{...seed.editor,projectAddress:'新地址'},null)).toBe(next);
});


it('does not discard a site-only edit in the unchanged-source input codec',async()=>{
 const {ProjectInputCodec}=await import('./projectCouplingWorkflow'),{restoreProjectInput}=await import('./projectCouplingContract');const seed=content().couplingWorkspace,codec=new ProjectInputCodec(),input=restoreProjectInput(seed,'项目','CN');
 const first=codec.pack('source',input,seed.editor,null),editor={...seed.editor,siteDetails:{PV:{type:'CUSTOM' as const,customText:'新场地'}}},next=codec.pack('source',input,editor,null);
 expect(next).not.toBe(first);expect(next.editor.siteDetails?.PV?.customText).toBe('新场地');expect(first.editor.siteDetails).toBeUndefined();expect(codec.pack('source',input,editor,null)).toBe(next);
});

it('prepares a saved context without writing a draft or creating a calculation flight',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');const old=JSON.stringify(w.draft.content),revision=w.draft.revision;
 const binding=await w.prepareBinding();expect(binding).toEqual({token:'token',inputFingerprint:'a'.repeat(64)});expect(p.save).not.toHaveBeenCalled();expect(w.draft.revision).toBe(revision);expect(JSON.stringify(w.draft.content)).toBe(old);
 expect(w.complete(binding!,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(false);
 expect(await w.begin()).toEqual(binding);expect(p.begin).toHaveBeenCalledTimes(1);
});
it('skips background preparation for dirty data and preserves an active calculation',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');w.update('edited','CN',content().couplingWorkspace);
 expect(await w.prepareBinding()).toBeNull();expect(p.begin).not.toHaveBeenCalled();expect(p.save).not.toHaveBeenCalled();
 const binding=await w.begin();expect(await w.prepareBinding()).toBeNull();expect(w.complete(binding,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}} as any)).toBe(true);
 expect(await w.prepareBinding()).toBeNull();
});
it('settles a retired preparation binding before saving and binding a new edit',async()=>{
 const p=port(),w=new ProjectCouplingWorkflow(p);await w.open('project-a');let release!:(value:any)=>void;
 p.begin.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));const warming=w.prepareBinding();await Promise.resolve();
 w.update('new edit','CN',content().couplingWorkspace);const running=w.begin();for(let i=0;i<10;i++)await Promise.resolve();expect(p.save).not.toHaveBeenCalled();
 release({token:'retired',inputFingerprint:'b'.repeat(64)});expect(await warming).toBeNull();expect((await running).token).toBe('token');expect(p.save).toHaveBeenCalledTimes(1);expect(p.begin).toHaveBeenCalledTimes(2);
});
