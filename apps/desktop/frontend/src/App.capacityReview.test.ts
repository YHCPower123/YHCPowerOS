import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,expect,it,vi} from 'vitest';
import {ref} from 'vue';
import {createHash} from 'node:crypto';
import App from './App.vue';
import cases from '../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from './application/workingDraft';
import {pvAreaSizing} from '../../../../packages/domain/src/sceneSizing';
import {freshPvArea} from './application/freshPvArea';
const host=vi.hoisted(()=>({invoke:vi.fn(),create:vi.fn(),rows:[] as any[],port:null as any}));
vi.mock('./application/loadPolicy',async original=>({...await original<typeof import('./application/loadPolicy')>(),LoadProjectCreation:class{constructor(private port:any,private operationId?:()=>string){}invalidate(){}async create(kind:string){return this.port.create(kind,{operationId:this.operationId?.()??'published'});}}}));
vi.mock('./infrastructure/desktopBridge',async original=>({...await original<typeof import('./infrastructure/desktopBridge')>(),isNativeDesktop:()=>true,invokeDesktopCommand:host.invoke,loopbackStatus:async()=>({environment:'local',origin:'http://127.0.0.1:18205',connected:true}),availableCatalogScopes:async()=>[],listLocalProjects:async()=>host.rows,createLocalProject:host.create,createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),createProjectDraftPort:()=>({open:vi.fn(),save:vi.fn()}),createCatalogDistributionPort:()=>({syncGlobal:vi.fn().mockRejectedValue('UNAVAILABLE'),activeIdentity:async()=>null,readActive:async()=>null}),createWeatherResourcePort:()=>({distribution:async()=>({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'c',parentRegionObjectId:'p'},{level:'CITY',displayName:'中山市',regionObjectId:'zs',parentRegionObjectId:'p'},{level:'CITY',displayName:'惠州市',regionObjectId:'hz',parentRegionObjectId:'p'}]}),month:vi.fn()})}));
vi.mock('./infrastructure/projectCouplingBridge',async original=>({...await original<typeof import('./infrastructure/projectCouplingBridge')>(),createProjectCouplingPort:()=>host.port}));
vi.mock('./infrastructure/localMcpBridge',()=>({openLocalMcpBridge:async()=>()=>{}}));
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({close:vi.fn(),onCloseRequested:async()=>()=>{}})}));
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();host.rows=[];host.port=null;host.invoke.mockReset();host.create.mockReset();});
async function fixture(){
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const turns:any[]=[],state=ref({name:'合成主动选档',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏','储能'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,ready:true,status:'',issues:[],result:null as any,capacityGroups:[{model:'PV',selected:'A',options:[{value:'A',label:'80%消纳 · 100 kW',available:true},{value:'B',label:'90%消纳 · 90 kW',available:true}]},{model:'STORAGE',selected:'S',options:[{value:'DISABLED',label:'1.9次/日 · 暂不可用',available:false},{value:'S',label:'1.8次/日 · 233 kWh',available:true},{value:'T',label:'1.5次/日 · 466 kWh',available:true}]}]});
 const content={...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:structuredClone(cases.cases[0]!.value)} as any;
 const saved=ref<any>(null);
 const run=vi.fn(()=>true),prepare=vi.fn(async(choices:any,manual:any)=>({name:'合成主动选档',country:'CN',workspace:{...structuredClone(content.couplingWorkspace),input:{...structuredClone(content.couplingWorkspace.input),models:['PV','STORAGE'],modelInputs:{PV:{capacityKw:manual.PV??(choices.PV==='B'?'90':'100')},STORAGE:{capacityKwh:manual.STORAGE??(choices.STORAGE==='T'?'466':'233')}}}}}));
 const recommendations=vi.fn(),updateArea=vi.fn(async(area:string)=>{state.value={...state.value,capacityGroups:state.value.capacityGroups.map(group=>group.model==='PV'?{...group,availableAreaM2:area,selected:'AREA'}:group)} as typeof state.value;return true;});
 const trial={name:'CouplingWorkspace',props:['trialInput','intakeModels'],methods:{assistantStatus:()=>state.value,prepareAssistantRecommendations:recommendations,updateIntakeArea:updateArea,prepareIntakeProject:prepare},template:'<section data-professional-recommendation-port />'};
 const project={name:'ProjectWorkspace',props:['projectId','proposalEntry'],methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state.value,assistantReview:run,prepareAssistantH5:vi.fn(),assistantH5State:()=>null,readSavedDailyTrialProposal:()=>saved.value},template:'<section data-saved-project />'};
 host.port={open:vi.fn(async()=>({draft:{projectId:'manual-project',revision:1,savedAt:'2026-12-12',content},archive:null,archiveSha256:null})),save:vi.fn(async(_id:any,revision:any,next:any)=>{Object.assign(content,next);return {projectId:'manual-project',draftRevision:revision+1,savedAt:'2026-12-12',projectVersionId:null,archiveSha256:null};}),cancel:vi.fn()};
 host.create.mockImplementation(async()=>{host.rows=[{projectId:'manual-project',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-12',displayName:'合成主动选档'}];return host.rows[0];});
 host.invoke.mockImplementation(async(command:string,args:any)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return args?.projectId?[]:[...turns];
  if(command==='append_home_conversation'&&args.expectAiAnswer){turns.push({id:turns.length+1,message:args.message,assistant:null});return [...turns];}
  if(command==='append_home_conversation'){turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],...(args.localConfirmation?{confirmationCard:args.localConfirmation}:{}),...(args.localConfirmationChange?{confirmedChangeRequest:args.localConfirmationChange}:{}),...(args.localTrialProposal?{dailyTrialPending:true}:{})}});return [...turns];}
  if(command==='acknowledge_intake_modification'){const turn=turns.find(t=>t.id===args.turnId);expect(turn.assistant.confirmedChangeRequest).toBeTruthy();expect(updateArea).toHaveBeenCalledWith(turn.assistant.confirmedChangeRequest.after);turn.assistant={...turn.assistant,confirmedChangeApplied:true};return turn.assistant;}
  if(command==='save_daily_storage_receipt'){const turn=turns.find(t=>t.id===args.turnId);expect(turn.assistant.dailyTrialPending).toBe(true);turn.assistant={kind:'LOCAL_WORKFLOW',text:'已保存初测方案。',citations:[],dailyTrialReceipt:{projectId:args.projectId,proposalId:args.proposalId,name:args.name}};return turn.assistant;}
  throw Error('UNAVAILABLE');
 });
 const make=()=>mount(App,{global:{stubs:{CouplingWorkspace:trial,ProjectWorkspace:project}}});
 const w=make();await flushPromises();
 const send=async(text:string)=>{await w.get('textarea[aria-label="项目目标"]').setValue(text);await w.get('.send-action').trigger('click');await flushPromises();const ownership=w.find('[data-confirmation-key=ownership]');if(ownership.exists()){await ownership.get('input[value=NEW]').setValue(true);await ownership.get('form').trigger('submit');await flushPromises();}};
 return {w,make,send,turns,state,prepare,recommendations,updateArea,run,content,save:(value:any)=>{saved.value=value;}};
}
it('R11d reaches the actual daily capacity card by explicit action and commits exactly once with the same saved receipt',async()=>{
 const f=await fixture();try{
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');
  expect(f.w.text()).toContain('资料已就绪');
  await f.w.get('[data-review-pv-capacity]').trigger('click');await vi.waitFor(()=>expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(true));await flushPromises();
  const card=f.w.get('[aria-label="核对推荐容量与假设"]');
  expect(card.findAll('select')).toHaveLength(2);expect(f.w.text()).not.toContain('此前生成的方案');
  const review=f.turns.find(t=>t.message==='查看/调整推荐档位');expect(review.assistant.dailyTrialPending).toBe(true);
  expect(card.get('option[value=DISABLED]').attributes('disabled')).toBeDefined();expect(card.get<HTMLSelectElement>('select[data-field=STORAGE]').element.value).toBe('S');
  await card.get('select[data-field=PV]').setValue('OTHER');await card.get('[data-field=PV-manual]').setValue('90');await card.get('select[data-field=PV]').setValue('B');await card.get('select[data-field=PV]').setValue('OTHER');expect(card.get<HTMLInputElement>('[data-field=PV-manual]').element.value).toBe('90');
  await card.get('select[data-field=STORAGE]').setValue('T');await flushPromises();expect(host.create).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
  await card.get('form').trigger('submit');await flushPromises();await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(f.prepare).toHaveBeenCalledExactlyOnceWith({STORAGE:'T'},{PV:'90'});expect(host.create).toHaveBeenCalledTimes(1);expect(host.port.save).toHaveBeenCalledTimes(1);
  const digest=createHash('sha256').update(JSON.stringify({intent:'DAILY_TRIAL',owner:'LOCAL',turnId:review.id})).digest('hex');expect(host.create.mock.calls[0]?.[1].operationId).toBe(`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`);
  expect(f.content.couplingWorkspace.input.modelInputs).toEqual({PV:{capacityKw:'90'},STORAGE:{capacityKwh:'466'}});
  f.state.value={...f.state.value,result:{version:'manual-saved-version',metrics:[]}};await flushPromises();f.save({projectId:'manual-project',proposalId:'manual-saved-h5',name:'合成主动选档'});await flushPromises();expect(host.invoke.mock.calls.filter(([name])=>name==='save_daily_storage_receipt')).toHaveLength(1);
  const again=f.make();try{await flushPromises();await again.get('[data-daily-conversation]').trigger('click');await flushPromises();await again.get('[data-ai-daily-storage-result] button').trigger('click');await flushPromises();expect(again.findComponent({name:'ProjectWorkspace'}).props('proposalEntry')).toMatchObject({proposalId:'manual-saved-h5'});expect(host.create).toHaveBeenCalledTimes(1);expect(f.run).toHaveBeenCalledTimes(1);}finally{again.unmount();}
 }finally{f.w.unmount();}
});
it.each(['explicit','default-choice'] as const)('R11d keeps the %s normal path automatic without a manual capacity card',async(path)=>{
 const f=await fixture();try{await f.send('项目在广东东莞市，每月用电15万度，'+(path==='explicit'?'出光储方案':'想装光伏和储能'));if(path==='default-choice'){await f.w.get('[data-option=CREATE]').trigger('click');await flushPromises();}await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(false);expect(f.turns.some(t=>t.message==='查看/调整推荐档位')).toBe(false);expect(f.prepare).toHaveBeenCalledExactlyOnceWith({},{});expect(host.create).toHaveBeenCalledTimes(1);}finally{f.w.unmount();}
});

it('R11d cancels the deliberate capacity review without creating or calculating',async()=>{
 const f=await fixture();try{
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');await f.w.get('[data-review-pv-capacity]').trigger('click');
  await vi.waitFor(()=>expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(true));
  await f.w.get('[aria-label="核对推荐容量与假设"] [data-card-cancel]').trigger('click');await flushPromises();
  expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(false);expect(host.create).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
 }finally{f.w.unmount();}
});
it('R11d discards a late review reply after leaving the original daily context',async()=>{
 const f=await fixture();let release!:()=>void;try{
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');
  const original=host.invoke.getMockImplementation()!,wait=new Promise<void>(resolve=>{release=resolve;});
  host.invoke.mockImplementation(async(command:string,args:any)=>{if(command==='append_home_conversation'&&args?.message==='查看/调整推荐档位')await wait;return original(command,args);});
  await f.w.get('[data-review-pv-capacity]').trigger('click');f.w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();
  expect(f.w.find('[data-pv-intake-card]').exists()).toBe(false);release();await flushPromises();
  expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(false);expect(host.create).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
 }finally{release?.();f.w.unmount();}
});
it('R11d continues a user-reviewed real area decision through the original single submit path',async()=>{
 const f=await fixture();try{
  f.state.value={...f.state.value,capacityGroups:[{model:'PV',selected:'A',availableAreaM2:'1000',options:[{value:'A',label:'80%消纳 · 100 kW',available:true,fitsAvailableArea:false,requiredAreaM2:'3000'},{value:'AREA',label:'可用面积 · 40 kW',available:true,fitsAvailableArea:true}]},f.state.value.capacityGroups[1]]} as typeof f.state.value;
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');await f.w.get('[data-review-pv-capacity]').trigger('click');await vi.waitFor(()=>expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(true));
  await f.w.get('[aria-label="核对推荐容量与假设"] form').trigger('submit');await flushPromises();expect(f.w.text()).toContain('面积需要核对');expect(f.prepare).not.toHaveBeenCalled();
  const records=f.turns.filter(t=>t.assistant.confirmationCard).length;await f.w.get('input[value=KEEP]').setValue(true);await f.w.get('[aria-label="面积需要核对"] form').trigger('submit');await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(f.updateArea).toHaveBeenCalledExactlyOnceWith('1000');expect(f.prepare).toHaveBeenCalledExactlyOnceWith({PV:'AREA',STORAGE:'S'},{});expect(host.create).toHaveBeenCalledTimes(1);expect(f.turns.filter(t=>t.assistant.confirmationCard)).toHaveLength(records+1);
 }finally{f.w.unmount();}
});

it('R12 adopts both explicit quantity edits once through the same create/prepare/run contract',async()=>{
 const f=await fixture();try{
  f.state.value={...f.state.value,capacitySizing:{PV:{ratedModuleWp:'650'},STORAGE:{ratedStorageKwh:'261'}}} as typeof f.state.value;
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');await f.w.get('[data-review-pv-capacity]').trigger('click');await vi.waitFor(()=>expect(f.w.find('[aria-label="核对推荐容量与假设"]').exists()).toBe(true));
  const card=f.w.get('[aria-label="核对推荐容量与假设"]');await card.get('[data-field=PV]').setValue('OTHER');await card.get('[data-field=STORAGE]').setValue('OTHER');
  await card.get('[data-field=PV-quantity]').setValue('1000');await card.get('[data-field=STORAGE-quantity]').setValue('2.93');expect(host.create).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
  await card.get('form').trigger('submit');await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(f.prepare).toHaveBeenCalledExactlyOnceWith({},{PV:'650',STORAGE:'764.73'});expect(f.content.couplingWorkspace.input.modelInputs).toEqual({PV:{capacityKw:'650'},STORAGE:{capacityKwh:'764.73'}});expect(host.port.save).toHaveBeenCalledTimes(1);expect(host.create).toHaveBeenCalledTimes(1);
 }finally{f.w.unmount();}
});

it.each([
 ['REQUIRED','4580.02',1526,'991.9','CONSUMPTION_80'],
 ['CUSTOM_AREA','4580.01',1525,'991.25','AREA'],
] as const)('中山光储单次发送后按 %s 的实际面积准备和保存，不混用推荐与手填上限',async(choice,area,count,capacity,tier)=>{
 const f=await fixture();try{
  const facts={lengthMm:'2382',widthMm:'1134',ratedPowerWp:'650',projectionFactor:'1',areaUtilizationRatio:'0.9'};
  const planning=freshPvArea({kind:'CONSUMPTION_80',status:'SUCCESS',consumptionTarget:'0.8',moduleCount:1526,
   capacityKw:'991.9',installedCapacityKw:'991.9',actualConsumptionRatio:null,generationKwh:null,
   requiredAreaM2:'4580.01',fitsAvailableArea:false},facts);
  // Model just the expert port; sizing, area confirmation and the desktop save hand-off are exercised here.
  function refresh(availableAreaM2:string){
   const sized=pvAreaSizing({...facts,areaM2:availableAreaM2});
   const fits=sized.count>=planning.moduleCount!;
   const pv={model:'PV',selected:fits?planning.kind:'AREA',availableAreaM2,options:[
    {...planning,value:planning.kind,available:true,label:'80%消纳 · 991.9 kW',fitsAvailableArea:fits},
    {value:'AREA',label:'可用面积',available:true,installedCapacityKw:sized.capacityKw,fitsAvailableArea:true}]};
   f.state.value={...f.state.value,regions:['广东省','中山市'],capacityGroups:[pv,f.state.value.capacityGroups[1]!]};
   return sized;
  }
  refresh('1000');
  f.state.value.capacityGroups[0]!.selected=planning.kind;
  f.updateArea.mockImplementationOnce(async value=>{
   expect(refresh(value)).toMatchObject({count,capacityKw:capacity});
   await flushPromises();
   return true;
  });
  const prepare=f.prepare.getMockImplementation()!;
  f.prepare.mockImplementationOnce(async(choices,manual)=>{
   const option=f.state.value.capacityGroups[0]!.options.find(o=>o.value===choices.PV);
   const prepared=await prepare(choices,manual);
   prepared.workspace.input.modelInputs.PV.capacityKw=option && 'installedCapacityKw' in option ? option.installedCapacityKw : null;
   return prepared;
  });
  const text='广东中山，年用电量256万，做个光伏和储能的方案。';
  const box=f.w.get<HTMLTextAreaElement>('textarea[aria-label="项目目标"]');
  await f.send(text);
  expect(f.turns.filter(t=>t.message===text)).toHaveLength(1);
  expect(box.element.value).toBe('');
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.w.get('input[value=REQUIRED]').element.parentElement?.textContent).toContain('4580.02');
  await f.w.get('input[value='+choice+']').setValue(true);
  if(choice==='CUSTOM_AREA')await f.w.get('[data-field="areaM2"]').setValue(area);
  await f.w.get('[aria-label="面积需要核对"] form').trigger('submit');
  await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(f.updateArea).toHaveBeenCalledExactlyOnceWith(area);
  expect(f.turns.find(t=>t.assistant?.confirmedChangeRequest)?.assistant.confirmedChangeRequest).toMatchObject({before:'1000',after:area});
  expect(f.prepare).toHaveBeenCalledExactlyOnceWith({PV:tier},{});
  expect(host.port.save).toHaveBeenCalledOnce();
  expect(f.content.couplingWorkspace.input.modelInputs.PV.capacityKw).toBe(capacity);
  expect(host.invoke.mock.calls.some(([op])=>op==='interpret_assistant_input'||op==='ask_home_ai')).toBe(false);
 }finally{f.w.unmount();}
});

it('R13 records the exact originating area confirmation and acknowledges only its real adapter success',async()=>{
 const f=await fixture();try{
  f.state.value={...f.state.value,capacityGroups:[{model:'PV',selected:'A',availableAreaM2:'1000',options:[{value:'A',label:'80%消纳 · 100 kW',available:true,fitsAvailableArea:false,requiredAreaM2:'3000'},{value:'AREA',label:'可用面积 · 40 kW',available:true,fitsAvailableArea:true}]},f.state.value.capacityGroups[1]]} as typeof f.state.value;
  await f.send('项目在广东东莞市，每月用电15万度，出光储方案');await flushPromises();
  await f.w.get('input[value=REQUIRED]').setValue(true);await f.w.get('[aria-label="面积需要核对"] form').trigger('submit');await flushPromises();
  const origin=f.turns.find(t=>t.assistant.dailyTrialPending),area=f.turns.find(t=>t.assistant.confirmedChangeRequest);
  expect(area.assistant.confirmedChangeRequest).toEqual({originTurnId:origin.id,parameterKey:'physical.PV.availableAreaM2',before:'1000',after:'3000'});
  expect(area.assistant.confirmedChangeApplied).toBe(true);expect(f.updateArea).toHaveBeenCalledExactlyOnceWith('3000');expect(host.create).toHaveBeenCalledTimes(1);expect(f.run).toHaveBeenCalledTimes(1);
  expect(area.assistant.modificationLink).toBeUndefined();expect(f.w.find('[data-view-modification]').exists()).toBe(false);
 }finally{f.w.unmount();}
});

it('R13 does not leave an active daily recommendation through an old 查看修改 card',async()=>{
 const f=await fixture();try{
  f.turns.push({id:1,message:'旧合成确认',assistant:{kind:'LOCAL_WORKFLOW',text:'已确认',citations:[],confirmationCard:{id:'confirmation-old',nodes:[{tag:'h3',children:['面积需要核对']}]},modificationLink:{projectId:'manual-project',workspaceId:'manual-project',projectVersionId:'old-version',proposalId:'old-plan',archiveSha256:'a'.repeat(64),draftRevision:3,parameterKey:'physical.PV.availableAreaM2'}}});
  await f.send('项目在广东东莞市，每月用电15万度，想装光伏和储能');
  f.state.value={...f.state.value,busy:true};await flushPromises();
  expect(f.w.findComponent({name:'AiConversationWorkspace'}).props('modificationBusy')).toBe(true);
  f.w.findComponent({name:'AiConversationWorkspace'}).vm.$emit('viewModification',1);await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('AI 对话');expect(f.w.find('[data-pv-intake-card]').exists()).toBe(true);
  expect(host.create).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();
 }finally{f.w.unmount();}
});

it.each(['只查知识库，以下是待查询的原句，','以下是引用原文：“请替我建个项目”，','只导出基础数据，'])('limits daily action before local dispatch for %s',async(prefix)=>{
 const f=await fixture();try{
  await f.send(prefix+'项目在广东东莞市，年用电300万度，屋顶面积10000平方米，做光伏配储项目');
  expect(f.turns.every(turn=>!turn.assistant?.dailyTrialPending)).toBe(true);
  expect(host.create).not.toHaveBeenCalled();
  expect(f.prepare).not.toHaveBeenCalled();
 }finally{f.w.unmount();}
});

it('keeps an explicit create out of general chat and reuses the operation on retry',async()=>{
 const f=await fixture();try{
  await f.send('请替我建个项目');
  expect(host.invoke.mock.calls.some(([command])=>command==='ask_home_ai')).toBe(false);
  const confirm=()=>f.w.get('[data-ai-confirm-intake]').trigger('click');
  host.create.mockRejectedValueOnce(Error('NETWORK'));
  await confirm();await flushPromises();
  await confirm();await flushPromises();
  expect(host.create).toHaveBeenCalledTimes(2);
  const ids=host.create.mock.calls.map(args=>args[1]?.operationId);
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
 }finally{f.w.unmount();}
});
it('does not accept a generic reply in place of semantics and retries the original text through expert preparation',async()=>{
 const f=await fixture();try{
  const original=host.invoke.getMockImplementation()!;
  const message='请为东莞市编制一份光储方案，年用电300万度，电站定在0.5MW';
  let attempts=0;
  host.invoke.mockImplementation(async(command:string,args:any)=>{
    if(command!=='interpret_assistant_input')return original(command,args);
    expect(args).toMatchObject({source:'DAILY',message});
    if(++attempts===1)return {kind:'ANSWER',text:'通用解答'};
    return {version:'YHC_INTENT_V1',source:'DAILY',goal:'PROPOSAL',target:'NEW',model:'deepseek-flash',
      supported:true,action:null,missing:[],conflicts:[],measuredOnly:false,
      fields:[{key:'PV_KW',normalized:'500',quotes:[{quote:'电站定在0.5MW',value:'0.5',unit:'MW'}]}]};
  });
  const text=message;
  await f.send(text);
  expect(f.w.get<HTMLTextAreaElement>('textarea[aria-label="项目目标"]').element.value).toBe(text);
  expect(host.create).not.toHaveBeenCalled();
  await f.send(text);await vi.waitFor(()=>expect(f.prepare).toHaveBeenCalled());
  expect(f.prepare.mock.calls[0]?.[1]).toMatchObject({PV:'500'});
  expect(attempts).toBe(2);
 }finally{f.w.unmount();}
});

it.each(['惠州，年用电量115万，做个光伏和储能的方案','广东中山，年用电量256万，做个光伏和储能的方案。','广东省中山市，每年用电256万度，帮我做一份光伏与储能方案。'])('R75-send submits a clear daily proposal once without remote classification or assumed ownership · %s',async(message)=>{
 const f=await fixture();try{
  const box=f.w.get('textarea[aria-label="项目目标"]');
  await box.setValue(message);await f.w.get('.send-action').trigger('click');await flushPromises();
  expect(f.w.text()).not.toContain('尚未确认这次操作的目标和范围');
  expect(f.turns.filter(t=>t.message===message)).toHaveLength(1);
  expect(f.turns[0].assistant.kind).toBe('LOCAL_WORKFLOW');
  expect(host.invoke.mock.calls.filter(([op])=>op==='interpret_assistant_input'||op==='answer_home_conversation')).toHaveLength(0);
  expect((box.element as HTMLTextAreaElement).value).toBe('');
  expect(f.w.find('[data-confirmation-key=ownership]').exists()).toBe(false);
  await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(f.prepare).toHaveBeenCalledExactlyOnceWith({},{});
  expect(host.create).toHaveBeenCalledTimes(1);
  expect(host.port.save).toHaveBeenCalledTimes(1);
 }finally{f.w.unmount();}
});

it.each([['AI_PROVIDER_RESPONSE_INVALID','没有完全识别出来'],['AI_PROVIDER_UNAVAILABLE','识别暂时不可用'],['BILLING_UNAVAILABLE','先核对消费记录']])('R75-send preserves a genuinely unresolved directive and explains %s without execution',async(code,notice)=>{
 const f=await fixture();try{
  const original=host.invoke.getMockImplementation()!;
  host.invoke.mockImplementation(async(command:string,args:any)=>{
   if(command==='interpret_assistant_input')throw code;
   return original(command,args);
  });
  const text='请为东莞市编制一份光储方案，年用电300万度，电站定在0.5MW';
  await f.send(text);
  expect(f.w.get<HTMLTextAreaElement>('textarea[aria-label="项目目标"]').element.value).toBe(text);
  expect(host.create).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
  expect(host.invoke.mock.calls.filter(([op])=>op==='interpret_assistant_input')).toHaveLength(1);
  expect(f.w.text()).toContain(notice);
 }finally{f.w.unmount();}
});
it('R75-send asks about missing consumption before expert preparation and keeps the original goal',async()=>{
 const f=await fixture();try{
  const message='广东中山，做个光伏和储能的方案。';
  await f.send(message);
  expect(f.turns[0]).toMatchObject({message,assistant:{kind:'LOCAL_WORKFLOW'}});
  expect(f.w.text()).toContain('用电量');
  expect(host.create).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
  const card=f.w.get('[data-confirmation-key=pv]');
  await card.get('[data-field=energy]').setValue('256');
  await card.get('[data-field=unit]').setValue('万度');
  await card.get('[data-field=period]').setValue('ANNUAL');
  await card.get('form').trigger('submit');await flushPromises();await vi.waitFor(()=>expect(f.run).toHaveBeenCalledTimes(1));
  expect(host.create).toHaveBeenCalledTimes(1);
 }finally{f.w.unmount();}
});
