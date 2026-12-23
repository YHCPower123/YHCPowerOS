import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,expect,it,vi} from 'vitest';
import {ref} from 'vue';
import App from './App.vue';
import ProjectWorkspace from './features/projects/ProjectWorkspace.vue';
import ProposalOutputPage from './features/proposals/ProposalOutputPage.vue';
import StorageOfficialProposal from './features/proposals/StorageOfficialProposal.vue';
import AiSavedProjectProposal from './components/AiSavedProjectProposal.vue';
import {proposalPort} from './features/proposals/proposalModels';
import * as savedWorkflow from './application/couplingWorkflow';
import cases from '../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from './application/workingDraft';
const host=vi.hoisted(()=>({port:null as any,rows:[] as any[],invoke:vi.fn(),mediaGate:null as Promise<unknown>|null,exportGate:null as Promise<Blob>|null}));
vi.mock('./infrastructure/desktopBridge',async original=>({...await original<typeof import('./infrastructure/desktopBridge')>(),isNativeDesktop:()=>true,invokeDesktopCommand:host.invoke,loopbackStatus:async()=>({environment:'local',origin:'http://127.0.0.1:18205',connected:true}),availableCatalogScopes:async()=>[],listLocalProjects:async()=>host.rows,createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),createProjectDraftPort:()=>({open:vi.fn(),save:vi.fn()}),createCatalogDistributionPort:()=>({syncGlobal:vi.fn().mockRejectedValue('UNAVAILABLE'),activeIdentity:async()=>null,readActive:async()=>null}),createWeatherResourcePort:()=>({distribution:vi.fn().mockRejectedValue('UNAVAILABLE'),month:vi.fn()})}));
vi.mock('./infrastructure/projectCouplingBridge',async original=>({...await original<typeof import('./infrastructure/projectCouplingBridge')>(),createProjectCouplingPort:()=>host.port}));
vi.mock('./infrastructure/localMcpBridge',()=>({openLocalMcpBridge:async()=>()=>{}}));
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({close:vi.fn(),onCloseRequested:async()=>()=>{}})}));
vi.mock('./features/proposals/personalCompanies',async original=>({...await original<typeof import('./features/proposals/personalCompanies')>(),getAccountState:async()=>({epoch:0,user:null}),personalCompanyPort:{list:async()=>[]}}));
vi.mock('./infrastructure/projectVisuals',async original=>({...await original<typeof import('./infrastructure/projectVisuals')>(),visualScope:()=> 'r11-h5-synthetic',readProposalVisualSnapshot:async()=>{if(host.mediaGate)await host.mediaGate;return {investor:{name:'合成出具方',introduction:'',cases:[]}};},pinProposalVisualSnapshot:vi.fn()}));
vi.mock('./features/proposals/storageProposalMedia',()=>({readStorageProposalMedia:async()=>({})}));
vi.mock('./features/proposals/proposalEquipment',()=>({loadProposalEquipmentImages:async(value:unknown)=>value}));
vi.mock('./features/proposals/proposalDocx',()=>({renderProposalDocx:async()=>host.exportGate??new Blob(['synthetic-word'])}));
vi.mock('./features/proposals/proposalDocument',async original=>({...await original<typeof import('./features/proposals/proposalDocument')>(),projectProposalData:()=>({actual:{models:[{modelCode:'PV',capacityKw:'100'}],projection:{operatingYears:20}}}),proposalFinanceView:()=>null,proposalFinancialSummary:()=>[]}));
vi.mock('./features/proposals/storageOfficialProposal',async original=>({...await original<typeof import('./features/proposals/storageOfficialProposal')>(),makeStorageSnapshotV1:()=>({projectName:'同一合成方案'}),proposalReportPeriod:()=>null,storageProposalDocument:()=>({title:'同一合成方案',versionLabel:'同一保存结果',branding:{name:'合成出具方'},sections:[]})}));
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();host.port=null;host.rows=[];host.mediaGate=null;host.exportGate=null;host.invoke.mockReset();});
async function fixture(modification:boolean|'result'|'discount'=false){
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const content={...asDraftContentV4(emptyDraftContentV1()),projectName:'同一合成项目',couplingWorkspace:clone(cases.cases[0]!.value)} as any;content.couplingWorkspace.input.models=['PV'];
 const draft={projectId:'r11-h5',revision:3,savedAt:'2026-12-12',content};
 const archive={schemaVersion:1,projectId:'r11-h5',projectVersionId:'same-saved-version',draftRevision:3,content:clone(content),inputFingerprint:'a'.repeat(64),createdAt:'2026-12-12',calculation:{selection:{},records:{}}};
 host.port={open:vi.fn(async()=>({draft:clone(draft),archive:clone(archive),archiveSha256:'b'.repeat(64)})),begin:vi.fn(),cancel:vi.fn(async()=>{}),save:vi.fn()};
 host.rows=[{projectId:'r11-h5',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',displayName:'同一合成项目'}];
 const proposal={proposalId:'same-saved-proposal',number:1,basis:'INVESTOR',projectVersionId:archive.projectVersionId,draftRevision:3,archiveSha256:'b'.repeat(64)};
 const opened={proposal,archive,settings:{owner:'',introduction:'',selectedMonth:null,photos:[]}};
 const reads=vi.spyOn(proposalPort,'read').mockResolvedValue(opened as never);vi.spyOn(proposalPort,'list').mockResolvedValue([proposal] as never);
 const adopts=vi.spyOn(proposalPort,'adopt').mockRejectedValue(Error('DO_NOT_ADOPT'));
 vi.spyOn(proposalPort,'settings').mockResolvedValue({revision:0,content:opened.settings});vi.spyOn(proposalPort,'catalog').mockResolvedValue({companies:[{id:'6354843f-2e44-4e65-9bf4-8f38a73bf6c7',name:'合成出具方',introduction:'',cases:[],contacts:[]}],templates:[]} as never);
 vi.spyOn(savedWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as never);
 const drafts=new Map<string,string>();host.invoke.mockImplementation(async(command:string,args:any)=>{
  if(command==='list_project_meter_scopes')return [{workspaceId:'r11-h5',ordinal:1,number:null}];
  if(command==='list_project_meter_proposals')return [];
  if(command==='product_account_status')return {epoch:0,user:{userId:'r11-h5-owner'},connected:true};
  if(command==='desktop_conversation_draft'){const key=args?.projectId??'daily';if(args?.draft!==undefined){drafts.set(key,args.draft);return null;}return drafts.get(key)??'';}
  if(command==='read_home_conversation'){
   const parameterKey=modification==='result'?'physical.PV.tiltDeg':modification==='discount'?'evaluation.discountRate':'physical.PV.availableAreaM2';
   const link={projectId:'r11-h5',workspaceId:'r11-h5',projectVersionId:'same-saved-version',proposalId:'same-saved-proposal',archiveSha256:'b'.repeat(64),draftRevision:3,parameterKey};
   const extra=modification==='result'||modification==='discount'?{projectResultReceipt:{...link,changedParameter:parameterKey,rows:[['项目净现值','10000 元']]},modificationLink:link}:modification?{confirmationCard:{id:'confirmation-can-leave',nodes:[{tag:'h3',children:['面积需要核对']}]},modificationLink:link}:{};
   return [{id:1,message:args?.projectId?'原项目历史':'原日常历史',assistant:{kind:'LOCAL_WORKFLOW',text:'保留的同一记录',citations:[],...extra}}];
  }throw Error('UNAVAILABLE');
 });
 const runBusy=ref(false),run=vi.fn(),focus=vi.fn().mockResolvedValue(true);
 // Calculation/IO ports are controlled. App and all three H5/workspace components
 // are real. No assistantH5State return value is stubbed.
 const calculation={name:'CouplingWorkspace',props:['project','activePage','assistantH5'],methods:{assistantStatus:()=>({name:'同一合成项目',projectType:'工商业',regions:['合成地区'],models:['光伏'],modelCodes:['PV'],transformerKva:null,businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],ready:true,busy:runBusy.value,progress:[],status:'',metrics:{values:{projectIrr:{status:'COMPLETE',value:'0.12'}}}}),focusChangedParameter:focus,confirmAssistantRun:run,openProjectSettings:()=>{},exportProject:()=>({name:'同一合成项目',country:'CN',workspace:clone(content.couplingWorkspace)})},template:`<section data-professional-port><slot v-if="assistantH5 || activePage==='PROPOSAL'" name="proposal" basis="INVESTOR" /></section>`};
 const w=mount(App,{global:{stubs:{CouplingWorkspace:calculation}}});await flushPromises();await w.get('[data-sidebar-project="r11-h5"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();

 await vi.waitFor(()=>expect(w.findComponent(ProjectWorkspace).vm.assistantH5State()?.html).toContain('同一合成方案')); 
 return {w,workspace:w.findComponent(ProjectWorkspace),runBusy,run,reads,adopts,opened,focus};
}
it('R11b keeps real saved H5 mounted through details and daily/project history without a write',async()=>{
 const f=await fixture();const {w,workspace}=f;try{
  const before=workspace.vm.assistantH5State()!.html,renderer=w.findComponent(StorageOfficialProposal).vm.$;
  await w.get('textarea[aria-label="项目对话输入"]').setValue('原多行草稿\n第二行仍未发送');workspace.vm.openAssistantSection('model-assumptions');await flushPromises();
  expect(w.findComponent(StorageOfficialProposal).vm.$).toBe(renderer);expect(workspace.vm.assistantH5State()).toMatchObject({html:before,busy:false,canExport:true});
  expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(false);expect(w.text()).not.toContain('正在使用已保存测算结果生成 H5');
  await w.get('[data-daily-conversation]').trigger('click');await flushPromises();expect(w.get('main').attributes('aria-label')).toBe('AI 对话');expect(w.text()).toContain('原日常历史');expect(w.text()).not.toContain('原项目历史');
  await w.get('[data-sidebar-project="r11-h5"]').trigger('click');await flushPromises();await vi.waitFor(()=>expect(w.findComponent(ProjectWorkspace).vm.assistantH5State()?.html).toBe(before));
  expect(w.findComponent(ProposalOutputPage).props('opened')?.proposal.proposalId).toBe('same-saved-proposal');expect(w.get<HTMLTextAreaElement>('textarea[aria-label="项目对话输入"]').element.value).toBe('原多行草稿\n第二行仍未发送');expect(w.text()).toContain('原项目历史');
  expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();expect(host.invoke.mock.calls.filter(([name])=>name==='append_home_conversation'||name==='ask_home_ai')).toEqual([]);
 }finally{w.unmount();}
});
it('R11b protects real H5 media preparation, export and calculation then unlocks',async()=>{
 const f=await fixture();const {w,workspace}=f;try{
  const renderer=w.findComponent(StorageOfficialProposal);let finishMedia!:()=>void;host.mediaGate=new Promise(resolve=>{finishMedia=()=>resolve(null);});renderer.vm.retryAssistantH5();await flushPromises();
  expect(workspace.vm.assistantH5State()?.busy).toBe(true);expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(true);w.findComponent({name:'AppShell'}).vm.$emit('navigate','ai-chat');await flushPromises();expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
  finishMedia();await flushPromises();expect(workspace.vm.assistantH5State()?.busy).toBe(false);expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(false);
  let finishExport!:(value:Blob)=>void;host.exportGate=new Promise(resolve=>{finishExport=resolve;});vi.spyOn(proposalPort,'saveExport').mockResolvedValue(null);const exporting=renderer.vm.saveFormat('WORD');await flushPromises();
  expect(workspace.vm.assistantH5State()).toMatchObject({busy:true,canExport:false});expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(true);finishExport(new Blob(['synthetic-word']));await exporting;await flushPromises();expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(false);
  f.runBusy.value=true;await flushPromises();expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(true);f.runBusy.value=false;await flushPromises();expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(false);expect(f.adopts).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('R11b distinguishes a settled missing H5 from actual settings and save work',async()=>{
 const f=await fixture(),props={...f.w.findComponent(ProposalOutputPage).props(),opened:null,candidate:null,pending:false};f.w.unmount();
 let finishSettings!:(value:any)=>void;vi.spyOn(proposalPort,'settings').mockImplementation(()=>new Promise(resolve=>{finishSettings=resolve;}));
 const page=mount(ProposalOutputPage,{props});try{
  await flushPromises();expect(page.vm.assistantH5State()).toMatchObject({html:'',busy:true,canExport:false});
  finishSettings({revision:0,content:f.opened.settings});await flushPromises();
  expect(page.vm.assistantH5State()).toMatchObject({html:'',busy:false,canExport:false});expect(page.vm.assistantH5State()?.message).toBe('');
  await page.setProps({pending:true});expect(page.vm.assistantH5State()?.busy).toBe(true);await page.setProps({pending:false});expect(page.vm.assistantH5State()?.busy).toBe(false);
  expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
 }finally{page.unmount();}
});
it('R11b never attaches another saved version to the current calculation H5',async()=>{
 const f=await fixture();try{
  f.workspace.vm.prepareAssistantH5('same-saved-version');await flushPromises();
  const older=clone(f.opened);older.proposal.proposalId='older-proposal';older.proposal.projectVersionId='older-version';older.proposal.archiveSha256='c'.repeat(64);older.archive.projectVersionId='older-version';
  f.reads.mockResolvedValueOnce(older as never);await f.workspace.vm.openSavedMeterProposal('older-proposal');await flushPromises();
  expect(f.w.findComponent(ProposalOutputPage).props('opened')?.proposal.proposalId).toBe('older-proposal');
  expect(f.workspace.vm.assistantState()?.result?.version).toBe('same-saved-version');expect(f.workspace.vm.assistantH5State()).toBeNull();
  expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
 }finally{f.w.unmount();}
});

it('R13 opens 查看修改 from its exact daily confirmation into the original input page, preserving both drafts',async()=>{
 const f=await fixture();const base=host.invoke.getMockImplementation()!;
 const link={projectId:'r11-h5',workspaceId:'r11-h5',projectVersionId:'same-saved-version',proposalId:'same-saved-proposal',archiveSha256:'b'.repeat(64),draftRevision:3,parameterKey:'physical.PV.availableAreaM2'};
 host.invoke.mockImplementation(async(name,args:any)=>{
  if(name==='read_home_conversation'&&!args?.projectId)return [{id:7,message:'原合成面积确认',assistant:{kind:'LOCAL_WORKFLOW',text:'已确认',citations:[],confirmationCard:{id:'confirmation-area',nodes:[{tag:'h3',children:['面积需要核对']},{tag:'p',children:['改为 7437.27 m²']}]},modificationLink:link}}];
  return base(name,args);
 });
 try{
  await f.w.get('textarea[aria-label="项目对话输入"]').setValue('项目草稿不发送');
  await f.w.get('[data-daily-conversation]').trigger('click');await flushPromises();
  await f.w.get('textarea[aria-label="对话输入"]').setValue('日常草稿不发送');
  const card=f.w.get('.confirmation-heading [data-view-modification]');expect(card.text()).toBe('查看修改');await card.trigger('click');await flushPromises();
  expect(f.w.findComponent(ProjectWorkspace).props('projectId')).toBe('r11-h5');
  expect(f.focus).toHaveBeenCalledWith('physical.PV.availableAreaM2');
  expect(f.w.findComponent({name:'CouplingWorkspace'}).props('activePage')).toBe('ASSUMPTIONS');
  await f.w.get('button[data-mode=ai]').trigger('click');await flushPromises();
  expect(f.w.get<HTMLTextAreaElement>('textarea[aria-label="项目对话输入"]').element.value).toBe('项目草稿不发送');
  await f.w.get('[data-daily-conversation]').trigger('click');await flushPromises();
  expect(f.w.get<HTMLTextAreaElement>('textarea[aria-label="对话输入"]').element.value).toBe('日常草稿不发送');
  expect(f.adopts).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
  expect(host.invoke.mock.calls.filter(([n])=>n==='append_home_conversation'||n==='ask_home_ai')).toHaveLength(0);
 }finally{f.w.unmount();}
});

it('R13 renders an exact historical proposal through the real saved H5 components, never adopts or runs',async()=>{
 const f=await fixture();f.w.unmount();const saved={...f.opened,archiveSha256:'b'.repeat(64)};f.reads.mockResolvedValue(saved as never);
 const reference={projectId:'r11-h5',workspaceId:'r11-h5',projectVersionId:'same-saved-version',proposalId:'same-saved-proposal',archiveSha256:'b'.repeat(64),draftRevision:3};
 const w=mount(AiSavedProjectProposal,{props:{reference,contextKey:'owner:0',accountId:'r11-h5-owner'}});try{
  await vi.waitFor(()=>expect(w.find('iframe').exists()).toBe(true));expect(w.get('iframe').attributes('srcdoc')).toContain('同一合成方案');
  expect(w.findComponent(ProposalOutputPage).props('history')).toBe(true);expect(w.findComponent(ProposalOutputPage).props('candidate')).toBeNull();
  expect(f.reads).toHaveBeenLastCalledWith('r11-h5','same-saved-proposal');expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
  const mismatch=clone(saved);mismatch.archive.projectVersionId='other-version';f.reads.mockResolvedValueOnce(mismatch as never);await w.setProps({reference:{...reference,proposalId:'other-proposal'}});await flushPromises();
  expect(w.find('iframe').exists()).toBe(false);expect(w.get('[role=alert]').text()).toContain('暂时无法打开');expect(f.adopts).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('R13 rechecks busy after reading a saved modification so a newer daily question is not interrupted',async()=>{
 const f=await fixture();const base=host.invoke.getMockImplementation()!;
 let pauseRead=false,releaseRead!:()=>void,releaseSend!:()=>void;const readGate=new Promise<void>(r=>{releaseRead=r;}),sendGate=new Promise<void>(r=>{releaseSend=r;});
 const daily=[{id:7,message:'原合成面积确认',assistant:{kind:'LOCAL_WORKFLOW',text:'已确认',citations:[],confirmationCard:{id:'confirmation-race',nodes:[{tag:'h3',children:['面积需要核对']}]},modificationLink:{projectId:'r11-h5',workspaceId:'r11-h5',projectVersionId:'same-saved-version',proposalId:'same-saved-proposal',archiveSha256:'b'.repeat(64),draftRevision:3,parameterKey:'physical.PV.availableAreaM2'}}}];
 host.invoke.mockImplementation(async(name,args:any)=>{
  if(name==='read_home_conversation'&&!args?.projectId){if(pauseRead)await readGate;return daily;}
  if(name==='append_home_conversation'){await sendGate;return [...daily,{id:8,message:args.message,assistant:{kind:'GENERAL',text:'合成回复',citations:[]}}];}
  return base(name,args);
 });
 try{
  await f.w.get('[data-daily-conversation]').trigger('click');await flushPromises();pauseRead=true;
  await f.w.get('[data-view-modification]').trigger('click');await flushPromises();
  await f.w.get('textarea[aria-label="对话输入"]').setValue('解释相对湿度');await f.w.get('.send-action').trigger('click');await flushPromises();
  releaseRead();await flushPromises();expect(f.w.get('main').attributes('aria-label')).toBe('AI 对话');expect(f.focus).not.toHaveBeenCalled();
  releaseSend();await flushPromises();expect(f.w.get('main').attributes('aria-label')).toBe('AI 对话');expect(f.run).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();
 }finally{releaseRead();releaseSend();f.w.unmount();}
});

it('R13 does not fall through to expert mode when new work starts during the same-project saved-link read',async()=>{
 const f=await fixture('result');let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
 const base=host.invoke.getMockImplementation()!;
 host.invoke.mockImplementation(async(name,args)=>{if(name==='read_home_conversation')await gate;return base(name,args);});
 try{
  await f.w.get('[data-view-modification]').trigger('click');await flushPromises();f.runBusy.value=true;await flushPromises();release();await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('项目 AI');expect(f.focus).not.toHaveBeenCalled();expect(f.run).not.toHaveBeenCalled();
 }finally{release();f.w.unmount();}
});

it.each(['result','discount'] as const)('R13 project %s modification reaches the original input without restarting the settled saved H5',async kind=>{
 const f=await fixture(kind);let finish!:()=>void;
 try{
  host.mediaGate=new Promise(resolve=>{finish=()=>resolve(null);});
  await f.w.get('textarea[aria-label="项目对话输入"]').setValue('未发送项目草稿');
  const calls=host.invoke.mock.calls.length;
  await f.w.get('[data-view-modification]').trigger('click');await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('项目测算');
  expect(f.focus).toHaveBeenCalledWith(kind==='result'?'physical.PV.tiltDeg':'evaluation.discountRate');
  expect(f.w.findComponent({name:'CouplingWorkspace'}).props('activePage')).toBe('ASSUMPTIONS');
  expect(f.run).not.toHaveBeenCalled();expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
  expect(host.invoke.mock.calls.slice(calls).filter(([name])=>name==='append_home_conversation')).toEqual([]);
 }finally{finish?.();host.mediaGate=null;await flushPromises();f.w.unmount();}
});

it('R13 leaves actual project H5 work protected before a modification navigation starts',async()=>{
 const f=await fixture('result');let finish!:()=>void;
 try{
  host.mediaGate=new Promise(resolve=>{finish=()=>resolve(null);});
  f.w.findComponent(StorageOfficialProposal).vm.retryAssistantH5();await flushPromises();
  expect(f.workspace.vm.assistantH5State()?.busy).toBe(true);
  expect(f.w.get<HTMLButtonElement>('[data-view-modification]').element.disabled).toBe(true);
  const before=host.invoke.mock.calls.length;
  f.w.findComponent({name:'AiConversationWorkspace'}).vm.$emit('viewModification',1);await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('项目 AI');expect(f.focus).not.toHaveBeenCalled();
  expect(host.invoke.mock.calls.slice(before).filter(([name])=>name==='read_home_conversation')).toEqual([]);
  expect(host.port.save).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();
 }finally{finish?.();host.mediaGate=null;await flushPromises();f.w.unmount();}
});

it('R13 never follows a late project modification response after returning to the daily conversation',async()=>{
 const f=await fixture('discount');let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;}),base=host.invoke.getMockImplementation()!;
 host.invoke.mockImplementation(async(name,args:any)=>{if(name==='read_home_conversation'&&args?.projectId)await gate;return base(name,args);});
 try{
  await f.w.get('textarea[aria-label="项目对话输入"]').setValue('项目草稿仍未发送');
  await f.w.get('[data-view-modification]').trigger('click');await flushPromises();
  await f.w.get('[data-daily-conversation]').trigger('click');await flushPromises();
  release();await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('AI 对话');expect(f.focus).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();expect(f.adopts).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();
 }finally{release();f.w.unmount();}
});

it('R13 protects a busy outer meter operation even when its inner calculation is idle',async()=>{
 const f=await fixture('result');
 const router=f.w.findComponent({name:'ProjectMeterWorkspace'}).vm.$.exposed as any;
 const read=router.assistantMeterState;
 router.assistantMeterState=()=>({...read(),busy:true});
 try{
  // Refresh the real App's exposed meter-state read; the inner engine returns
  // to idle, while the controlled outer-router contract remains busy.
  f.runBusy.value=true;await flushPromises();f.runBusy.value=false;await flushPromises();
  f.w.findComponent({name:'AiConversationWorkspace'}).vm.$emit('viewModification',1);await flushPromises();
  expect(f.w.get('main').attributes('aria-label')).toBe('项目 AI');
  expect(f.focus).not.toHaveBeenCalled();expect(host.port.save).not.toHaveBeenCalled();expect(host.port.begin).not.toHaveBeenCalled();
 }finally{router.assistantMeterState=read;f.w.unmount();}
});
