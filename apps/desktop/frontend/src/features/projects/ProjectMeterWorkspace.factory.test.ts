import {mount,flushPromises} from '@vue/test-utils';
import {defineComponent,h} from 'vue';
import {expect,it,vi} from 'vitest';
import ProjectMeterWorkspace from './ProjectMeterWorkspace.vue';
import * as bridge from '../../infrastructure/desktopBridge';
import {CouplingSession} from '../../application/couplingSession';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';

it('leaves a retired separate factory workspace untouched and keeps the selected meter on mode change',async()=>{
 const points=[{workspaceId:'root',ordinal:1,number:'A'},{workspaceId:'meter-b',ordinal:2,number:'B'}];
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_factory_scope')return {workspaceId:'legacy-factory'};
  if(name==='read_project_meter_scope')return {projectName:'合成项目',common:new CouplingSession('CN').common,models:['PV'],revision:1};
  throw Error(name);
 });
 const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
  expose({canLeave:async()=>true,assistantState:()=>({busy:false})});return()=>h('div',{'data-meter-under-test':props.projectId});
 }});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,Teleport:true}}});
 try{
  await flushPromises();expect(w.vm.assistantMeterState()?.scope).toBe('TOTAL');
  await w.vm.selectAssistantMeter('legacy-factory');expect(w.vm.assistantMeterState()?.scope).toBe('TOTAL');
  await w.vm.selectAssistantMeter('meter-b');await flushPromises();
  expect(w.get('[data-meter-under-test]').attributes('data-meter-under-test')).toBe('meter-b');
  await w.setProps({assistant:false});await flushPromises();
  expect(w.get('[data-meter-under-test]').attributes('data-meter-under-test')).toBe('meter-b');
  expect(invoke.mock.calls.some(([name])=>name.includes('factory'))).toBe(false);
  expect(w.text()).not.toContain('全厂光储');
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});

it('requires explicit non-overlap for the current owner and source set before asking the finance kernel',async()=>{
 const points=['root','b'].map((workspaceId,i)=>({workspaceId,ordinal:i+1,number:'point-'+i}));
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const previews:any[]=[];
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope')return {projectName:'合成项目',common:new CouplingSession('CN').common,models:['PV'],revision:1,
   partition:{projectVersionId:'v-'+args.workspaceId,draftRevision:1,archiveSha256:'a'.repeat(64)}};
  if(name==='preview_project_meter_metrics'){previews.push(args);throw Error('offline');}
  throw Error(name);
 });
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'first',assistant:false,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:true,Teleport:true}}});
 try{
  await vi.waitFor(()=>expect(w.find('[data-confirm-meter-scope]').exists()).toBe(true));
  expect(previews).toHaveLength(0);
  await w.get('[data-confirm-meter-scope]').trigger('click');await flushPromises();
  expect(previews).toEqual([{projectId:'root',scopeConfirmed:true,sources:points.map(p=>({workspaceId:p.workspaceId,projectVersionId:'v-'+p.workspaceId,draftRevision:1,archiveSha256:'a'.repeat(64)}))}]);
  expect(w.find('[data-confirm-meter-scope]').exists()).toBe(false);
  await w.setProps({contextKey:'second'});await flushPromises();
  expect(w.find('[data-confirm-meter-scope]').exists()).toBe(true);
  expect(previews).toHaveLength(1);
  expect(invoke.mock.calls.some(([name])=>name==='adopt_project_meter_proposal')).toBe(false);
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});

it('does not infer non-overlap from two complete, separately metered inputs',async()=>{
 const points=[{workspaceId:'root',ordinal:1,number:'METER-A'},{workspaceId:'meter-b',ordinal:2,number:'METER-B'}];
 const period={start:'2026-01-01',endExclusive:'2027-01-01'};
 const axis=Array.from({length:8760},(_,i)=>new Date(Date.UTC(2026,0,1,i)).toISOString().slice(0,16));
 const meters=points.map((p,i)=>({number:p.number,missingHours:0,minutes:60 as const,firstTimestamp:axis[0]!,lastTimestamp:axis.at(-1)!,energyKwh:'2000',
  hourly:{timestamps:axis,series:{load_kw:axis.map((_,h)=>h===0?'0':String(10*(i+1)+h%2))},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760}}));
 const stored=new Map<string,typeof meters[number]['hourly']>();
 const versions=new Map<string,string>();
 const events:string[]=[];
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope'){
   const id=args.workspaceId,point=points.find(p=>p.workspaceId===id)!;
   return {projectName:'两个独立表',common:{...new CouplingSession('CN').common,meteringPoint:{name:point.number,number:point.number}},
    models:['PV'],revision:1,load:stored.get(id),...(versions.has(id)?{partition:{projectVersionId:versions.get(id),draftRevision:1,archiveSha256:id+'-sha'}}:{})};
  }
  if(name==='adopt_project_meter_proposal'){
   events.push('finance');expect(args.sources.map((r:any)=>r.workspaceId)).toEqual(['root','meter-b']);
   expect(args.sources.map((r:any)=>r.projectVersionId)).toEqual(['root-run','meter-b-run']);
   return {proposalId:'finance-only',number:1,adoptedAt:'',basis:'INVESTOR',sources:args.sources,
      display:points.map(p=>({label:p.number,capacities:[],cashflow:['-100','150'],discountRate:'0.04'}))};
  }
  throw Error(name);
 });
 const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
  expose({canLeave:async()=>true,
   applyAssistantMeterLoad:(number:string,load:typeof meters[number]['hourly'])=>{
    const index=points.findIndex(p=>p.workspaceId===props.projectId);expect(number).toBe(points[index]!.number);
    expect(load.series.load_kw.slice(0,3)).toEqual(index===0?['0','11','10']:['0','21','20']);stored.set(props.projectId,load);
   },
   dailyStorageProposalFailed:()=>false,saveDailyStorageProposal:async()=>({proposalId:props.projectId+"-only"}),
   assistantState:()=>({resume:{proposalsLoaded:true},busy:false,ready:true,revision:1,billMonths:[],result:versions.has(props.projectId)?{version:versions.get(props.projectId),metrics:[]}:null}),
   assistantReview:()=>{events.push(props.projectId);versions.set(props.projectId,props.projectId+'-run');return true;},
  });return()=>h('div');
 }});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,Teleport:true}}});
 try{
  await flushPromises();
  const result=await w.vm.runAssistantMeterLoads({period,files:2,meters},undefined,[],()=>true,()=>{},true);
  expect(result.proposalId).toBeUndefined();
  expect(result.meters.map(m=>m.proposalId)).toEqual(['root-only','meter-b-only']);
  expect(events).toEqual(['root','meter-b']);
  expect(invoke.mock.calls.some(([name])=>name.includes('factory'))).toBe(false);
  const incomplete=[meters[0]!,{...meters[1]!,missingHours:1}];
  await expect(w.vm.runAssistantMeterLoads({period,files:2,meters:incomplete},undefined,[],()=>true,()=>{},true)).rejects.toThrow('完整、独立');
  expect(events).toEqual(['root','meter-b']);
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});

it.each([false,true])('returns only successful batch receipt links and leaves independent results intact (partial save failure: %s)',async fail=>{
 const points=[{workspaceId:'root',ordinal:1,number:'001234'},{workspaceId:'b',ordinal:2,number:'1234'},{workspaceId:'c',ordinal:3,number:'301234'}];
 const months=['2026-09','2026-10'],businessMonth='2026-11';
 const versions=new Map<string,string>(),runs:string[]=[];
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope'){
   const p=points.find(p=>p.workspaceId===args.workspaceId)!;
   return {common:{...new CouplingSession('CN').common,businessMonth,meteringPoint:{number:p.number,name:p.number}},models:['PV','STORAGE'],revision:10};
  }
  throw Error(name);
 });
 const apply=vi.fn(()=>{throw Error('NO_LOAD_INJECTION_ALLOWED');});
 const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
  expose({
   canLeave:async()=>true,applyAssistantMeterLoad:apply,
   assistantState:()=>({busy:false,ready:props.projectId!=='c',revision:10,billMonths:months,businessMonth,
    meterNumber:points.find(p=>p.workspaceId===props.projectId)?.number,
    loadOrigin:props.projectId==='c'?null:'GENERATED',issues:props.projectId==='c'?['缺本表电量']:[],
    resume:{usesCurrentInput:versions.has(props.projectId),proposalsLoaded:true},
    result:versions.has(props.projectId)?{version:versions.get(props.projectId),metrics:[['年发电量','123 kWh']]}:null}),
   dailyStorageProposalFailed:()=>false,saveDailyStorageProposal:async(target:unknown)=>{
    expect(target).toEqual({workspaceId:props.projectId,projectVersionId:props.projectId+'-run',draftRevision:10});
    return fail&&props.projectId==='root'?null:{proposalId:props.projectId+'-proposal'};
   },
   assistantReview:(revision:number)=>{expect(revision).toBe(10);runs.push(props.projectId);versions.set(props.projectId,props.projectId+'-run');return true;},
  });return()=>h('div');
 }});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,Teleport:true}}});
 try{
  await flushPromises();
  const pilot={meters:points.map(({number})=>({number,billMonths:months})),businessMonth,mode:'EXPERT_CHECK' as const};
  await expect(w.vm.runAssistantMeterLoads(null,undefined,[],()=>true,()=>{},false,{...pilot,meters:pilot.meters.slice(0,2)})).rejects.toThrow('范围已变化');
  const result=await w.vm.runAssistantMeterLoads(null,undefined,[],()=>true,()=>{},false,pilot);
  expect(result).toMatchObject({individualOnly:true,meters:[{number:'001234',version:'root-run'},{number:'1234',version:'b-run',proposalId:'b-proposal',ordinal:2}]});
  expect(result.meters[0]?.proposalId).toBe(fail?undefined:'root-proposal');
  expect(result.blocked?.map(row=>row.reason)).toEqual([...(fail?['测算已保存，逐表方案未保存。']:[]),'缺本表电量']);
  expect(result.proposalId).toBeUndefined();
  await w.vm.runAssistantMeterLoads(null,undefined,[],()=>true,()=>{},false,pilot);
  expect(runs).toEqual(['root','b']);
  expect(apply).not.toHaveBeenCalled();
  expect(invoke.mock.calls.some(([name])=>name==='adopt_project_meter_proposal')).toBe(false);
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});

it.each(['partial','only','warning'] as const)('routes %s using a single independent 8760 and never re-runs a saved point',async mode=>{
 const points=['001234','1234','301234'].map((number,i)=>({ordinal:i+1,number,workspaceId:['root','b','c'][i]!}));
 const months=['2026-09','2026-10'],businessMonth='2026-11';
 const axis=Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,10,1,i)).toISOString().slice(0,16));
 const hourly={timestamps:axis,series:{load_kw:axis.map((_,h)=>String(h%2))},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 const measured={number:'1234',missingHours:0,minutes:60 as const,firstTimestamp:axis[0]!,lastTimestamp:axis.at(-1)!,hourly,energyKwh:'4380'};
 const batch={period:{start:'2025-11-01',endExclusive:'2026-11-01'},files:1,meters:[measured]};
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const runs:string[]=[],applied:string[]=[];
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope'){
   const p=points.find(p=>p.workspaceId===args.workspaceId)!;
   return {common:{...new CouplingSession('CN').common,businessMonth,meteringPoint:{number:p.number,name:p.number}},
    bill:{months:[{month:'2026-09',reportedTotalKwh:'8800',bandKwh:['8000','800']}]},
    load:applied.includes(p.workspaceId)?hourly:null,models:['PV','STORAGE'],revision:10};
  }
  throw Error(name);
 });
 const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
  expose({
   canLeave:async()=>true,applyAssistantMeterLoad:(number:string)=>{expect(number).toBe('1234');applied.push(props.projectId);},
   assistantState:()=>({busy:false,ready:props.projectId!=='c',revision:10,billMonths:months,businessMonth,
    meterNumber:points.find(p=>p.workspaceId===props.projectId)?.number,
    loadOrigin:applied.includes(props.projectId)?'IMPORTED':props.projectId==='c'?null:'GENERATED',issues:props.projectId==='c'?['缺本表电量']:[],
    resume:{usesCurrentInput:runs.includes(props.projectId),proposalsLoaded:true},
    result:runs.includes(props.projectId)?{version:props.projectId+'-run',metrics:[]}:null}),
   dailyStorageProposalFailed:()=>false,saveDailyStorageProposal:async()=>({proposalId:props.projectId+'-proposal'}),
   assistantReview:()=>{runs.push(props.projectId);return true;},
  });return()=>h('div');
 }});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,Teleport:true}}});
 try{
  await flushPromises();
  const pilot={meters:points.map(({number})=>({number,billMonths:months,...(mode==='warning'&&number==='001234'?{scheduleMismatch:['2026-09']}:{})})),
    businessMonth,mode:'MEASURED' as const,measuredOnly:mode==='only'};
  const run=(meters= batch.meters)=>w.vm.runAssistantMeterLoads({...batch,meters},undefined,[],()=>true,()=>{},true,pilot);
  await expect(run([measured,measured])).rejects.toThrow();
  await expect(run([{...measured,number:'OTHER-1234'}])).rejects.toThrow();
  expect(runs).toEqual([]);
  const result=await run();
  expect(result.meters.map(p=>[p.number,p.source,p.proposalId])).toEqual([
    ...(mode!=='only'?[['001234','GENERATED','root-proposal']]:[]),['1234','MEASURED','b-proposal']]);
  expect(result.individualOnly).toBe(true);
  expect(result.blocked?.at(-1)?.reason).toContain(mode==='only'?'实测':'缺本表电量');
  if(mode==='warning')expect(result.blocked).toHaveLength(1);
  await run();
  expect(runs).toEqual(mode!=='only'?['root','b']:['b']);
  expect(applied).toEqual(['b']);
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});
it.each(['confirm','skip','exhausted'])('groups only missing tilts, keeps an existing reference and respects the confirmation limit (%s)',async mode=>{
 const points=[{workspaceId:'root',ordinal:1,number:'001234'},{workspaceId:'b',ordinal:2,number:'1234'},{workspaceId:'c',ordinal:3,number:'301234'}];
 const months=['2026-09','2026-10'],businessMonth='2026-11';
 const versions=new Map<string,string>(),runs:string[]=[];
 const native=vi.spyOn(bridge,'isNativeDesktop').mockReturnValue(true);
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(name,args:any)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope'){
   const p=points.find(p=>p.workspaceId===args.workspaceId)!;
   return {common:{...new CouplingSession('CN').common,businessMonth,meteringPoint:{number:p.number,name:p.number}},models:['PV','STORAGE'],revision:10};
  }
  throw Error(name);
 });
 const apply=vi.fn(()=>{throw Error('NO_LOAD_INJECTION_ALLOWED');});
 const tilts=new Map<string,string>([['b','18.1234']]);
 const Child=defineComponent({props:{projectId:{type:String,required:true}},setup(props,{expose}){
  expose({
   canLeave:async()=>true,applyAssistantMeterLoad:apply,
   prepareAssistantRecommendations:async()=>{},
   completeMeterTilt:(value:string)=>{if(tilts.has(props.projectId))return false;tilts.set(props.projectId,value);return true;},
   assistantState:()=>({busy:false,ready:tilts.has(props.projectId),requiredPvTilt:!tilts.has(props.projectId),
    capacityGroups:tilts.has(props.projectId)?['PV','STORAGE'].map(model=>({model,selected:'A',options:[{value:'A',available:true}]})):[],revision:10,billMonths:months,businessMonth,
    meterNumber:points.find(p=>p.workspaceId===props.projectId)?.number,
    loadOrigin:'GENERATED',issues:[],
    resume:{usesCurrentInput:versions.has(props.projectId),proposalsLoaded:true},
    result:versions.has(props.projectId)?{version:versions.get(props.projectId),metrics:[['年发电量','123 kWh']]}:null}),
   dailyStorageProposalFailed:()=>false,saveDailyStorageProposal:async()=>({proposalId:props.projectId+'-proposal'}),
   assistantReview:(revision:number)=>{expect(revision).toBe(10);runs.push(props.projectId);versions.set(props.projectId,props.projectId+'-run');return true;},
  });return()=>h('div');
 }});
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',assistant:true,countries:[],ports:{} as CouplingWorkspacePorts},global:{stubs:{ProjectWorkspace:Child,Teleport:true}}});
 try{
  await flushPromises();
  const pilot={meters:points.map(({number})=>({number,billMonths:months})),businessMonth,mode:'EXPERT_CHECK' as const,firstProposal:{modelInputs:undefined}};
  const task=w.vm.runAssistantMeterLoads(null,undefined,[],()=>true,()=>{},false,{...pilot,rounds:mode==='exhausted'?2:1});
  if(mode!=='confirm'){
   await flushPromises();
   if(mode==='skip')await w.get('[data-skip-tilt]').trigger('click');
   else expect(w.find('[data-batch-tilt]').exists()).toBe(false);
   const result=await task;
   expect(result.meters).toHaveLength(1);
   expect(runs).toEqual(['b']);
   expect(result.blocked).toHaveLength(2);
   expect(Object.fromEntries(tilts)).toEqual({b:'18.1234'});
   return;
  }
  await flushPromises();
  const input=w.get('input[data-batch-tilt]');
  await input.setValue('181');
  expect(w.get('[data-apply-tilt]').attributes('disabled')).toBeDefined();
  await input.setValue('15.25');await w.get('[data-apply-tilt]').trigger('click');
  expect((await task).meters).toHaveLength(3);
  expect(Object.fromEntries(tilts)).toEqual({root:'15.25',b:'18.1234',c:'15.25'});
  expect(runs).toEqual(['root','b','c']);
  expect(w.find('[data-batch-tilt]').exists()).toBe(false);
 }finally{w.unmount();native.mockRestore();invoke.mockRestore();}
});
