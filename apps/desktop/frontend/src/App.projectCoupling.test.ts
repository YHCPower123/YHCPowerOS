import {readProjectParameterInquiry,modelParameterAliases,pvInstallationFields} from './application/projectParameterEdit';
import {trialCommon,type PvTrialInput,type PvIntakeState} from './application/pvAssistantIntake';
import type { CouplingCommon } from './application/couplingTypes';
import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,expect,it,vi} from 'vitest';
import cases from '../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from './application/workingDraft';
import {createHash} from 'node:crypto';
import {ref} from 'vue';
import type {ProjectProgress} from './application/projectProgress';
import type {ProjectAiState} from './application/projectAi';
import * as tauriCore from '@tauri-apps/api/core';
import {pvClassificationAxis,readPvHistoricalSpotClassification} from './application/pvGenerationClassification';
import type {SpotMonth} from './application/spotPriceLibrary';
vi.mock('@tauri-apps/api/core',async original=>({...await original<typeof import('@tauri-apps/api/core')>(),invoke:vi.fn(async()=>{throw Error('UNAVAILABLE');})}));
const intakePort=vi.hoisted(()=>({value:null as any}));
vi.mock('./infrastructure/projectCouplingBridge',async original=>{
 const actual=await original<typeof import('./infrastructure/projectCouplingBridge')>();
 return {...actual,createProjectCouplingPort:(...args:Parameters<typeof actual.createProjectCouplingPort>)=>intakePort.value??actual.createProjectCouplingPort(...args)};
});
const mcp=vi.hoisted(()=>({handler:null as null|((name:string,args:unknown)=>Promise<any>),state:null as null|((value:any)=>void)}));
vi.mock('./infrastructure/localMcpBridge',()=>({openLocalMcpBridge:async(handler:any,state:any)=>{
 mcp.handler=handler;mcp.state=state;state({enabled:true,connected:true,clientName:'unit-client'});return()=>{mcp.handler=null;mcp.state=null;};
}}));
const api=vi.hoisted(()=>({scopes:[] as any[],tariffPort:null as any,policyWait:null as Promise<void>|null,create:vi.fn(),open:vi.fn(),save:vi.fn(),status:vi.fn(),summaryRows:null as null|any[],trialRegions:vi.fn().mockRejectedValue('UNAVAILABLE'),invoke:vi.fn(async(command:string,_args?: {message?:string;projectId?:string;localAnswer?:string;localCard?:unknown}):Promise<unknown>=>{if(command==='product_account_status')return {epoch:0,user:null,connected:false};throw Error('UNAVAILABLE');})}));
vi.mock('./application/loadPolicy',async original=>({...await original<typeof import('./application/loadPolicy')>(),LoadProjectCreation:class{constructor(private port:any,private operationId?:()=>string){} invalidate(){}async create(kind:string){if(api.policyWait)await api.policyWait;return this.port.create(kind,{operationId:this.operationId?.()??'published'});}}}));
vi.mock('./infrastructure/desktopBridge',async original=>{const actual=await original<typeof import('./infrastructure/desktopBridge')>();return {...actual,createCatalogQueryPort:(...args:Parameters<typeof actual.createCatalogQueryPort>)=>api.tariffPort??actual.createCatalogQueryPort(...args),isNativeDesktop:()=>true,invokeDesktopCommand:api.invoke,loopbackStatus:api.status,availableCatalogScopes:async()=>api.scopes,
 listLocalProjects:async()=>api.summaryRows??[{projectId:'new',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-10-23'},{projectId:'old',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-10-20'}],createLocalProject:api.create,
 createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),createProjectDraftPort:()=>({open:api.open,save:api.save}),
 createCatalogDistributionPort:()=>({syncGlobal:vi.fn().mockRejectedValue('UNAVAILABLE'),activeIdentity:async()=>null,readActive:async()=>null}),createWeatherResourcePort:()=>({distribution:api.trialRegions,month:vi.fn()})};});
import App from './App.vue';
import {proposalPort} from './features/proposals/proposalModels';
const workspace={name:'ProjectWorkspace',props:['projectId','ports','newlyCreated'],emits:['back','saved'],methods:{canLeave:()=>false,runToken:()=>null},template:'<section data-project-host />'};
async function confirmNewMaterial(w:any){const card=w.find('[aria-label="资料归属确认"]');if(card.exists()){await card.get('input[value="NEW"]').setValue(true);await card.get('form').trigger('submit');await flushPromises();}}
const signedIn={environment:'local',origin:'http://127.0.0.1:18205',connected:true};
const signedOut={...signedIn,connected:false,credentialSaved:true};

it.each(['AI_INTAKE','PROJECT_AI','EXPERT'] as const)('prepares first-run confidence from the original spot reader in %s, retaining truly missing data',async(entry)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'confidence',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-12-02',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成置信出力验收'}];
 const province='10000000-0000-4000-8000-000000000001',node='20000000-0000-4000-8000-000000000001';
 const axis=pvClassificationAxis({start:'2025-12-01',endExclusive:'2026-12-01'}),months=new Map<string,SpotMonth>();
 for(const timestamp of axis){const month=timestamp.slice(0,7);let row=months.get(month);if(!row){row={countryCode:'CN',nodeId:node,regionObjectId:province,displayName:'合成节点',sourceKind:'TEST',billingPeriod:month,releaseId:'30000000-0000-4000-8000-'+month.replace('-','').padStart(12,'0'),summary:{yearMonth:month,sourceHourCount:0,missingHourCount:0,bands:[],minimumPriceCnyPerKwh:'0.5',maximumPriceCnyPerKwh:'0.5'},hourly:[]};months.set(month,row);}row.hourly!.push({timestamp,priceCnyPerKwh:'0.5',band:4,durationMinutes:60});row.summary.sourceHourCount++;}
 let available=true;
 const transport=vi.mocked(tauriCore.invoke).mockImplementation((async(command:string,args:any)=>{
  if(command!=='read_spot_library')throw Error('UNAVAILABLE');
  const q=args.request;expect(q.countryCode).toBe('CN');expect(q.regionObjectIds).toEqual([province]);
  if(q.mode==='nodes')return available?[...months.values()]:[];
  if(q.mode==='month'){const row=months.get(q.month);expect(q.expectedReleaseId).toBe(row?.releaseId);return available?row??null:null;}
  throw Error('UNEXPECTED_SPOT_OPERATION');
 })as typeof tauriCore.invoke);
 const intake={name:'CouplingWorkspace',props:['ports','trialInput'],methods:{assistantStatus:()=>null},template:'<section />'};
 const projectHost={...workspace,methods:{...workspace.methods,canLeave:()=>true}};
 const previousInvoke=api.invoke.getMockImplementation()!;
 api.invoke.mockImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 });
 let w:ReturnType<typeof mount>|undefined;
 try{
  api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:province,parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'city',parentRegionObjectId:province}]});
  w=mount(App,{global:{stubs:{ProjectWorkspace:projectHost,CouplingWorkspace:intake}}});await flushPromises();
  if(entry==='AI_INTAKE'){
   await w.get('textarea[aria-label="项目目标"]').setValue('广东东莞市，每月15万度，想装光伏和储能');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);
   }else{await w.get('[data-sidebar-project="confidence"]').trigger('click');await flushPromises();await w.get(`button[data-mode=${entry==='EXPERT'?'expert':'ai'}]`).trigger('click');await flushPromises();}
  expect(w.get('main').attributes('aria-label')).toBe(entry==='AI_INTAKE'?'AI 对话':entry==='PROJECT_AI'?'项目 AI':'项目测算');
  const host=w.findComponent(entry==='AI_INTAKE'?intake:projectHost),spot=host.props('ports').readers('CN').spot;
  const context={source:'platform' as const,countryCode:'CN',scope:{countryCode:'CN',scopeType:'GLOBAL' as const,ownerOemId:null,featureCodes:['REALTIME_TARIFF']},regionObjectIds:[province],nodeId:node};
  const classification=spot?await readPvHistoricalSpotClassification(spot,context,'2026-12',axis):null;
  expect(classification).toMatchObject({mode:'SPOT',sourceStartMonth:'2025-12',sourceEndMonth:'2026-11'});
  expect(classification?.minuteCounts).toHaveLength(8760);expect(classification?.minuteCounts[0]).toEqual([0,60,0,0,0]);
  available=false;
  expect(await readPvHistoricalSpotClassification(spot,context,'2026-12',axis)).toBeNull();
 }finally{w?.unmount();transport.mockReset().mockRejectedValue(Error('UNAVAILABLE'));api.invoke.mockImplementation(previousInvoke);api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});

it('binds the weather page to the verified saved pin after a rejected save, then publishes a successful exact receipt',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'weather',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-29',countryCode:'CN',displayName:'气候回执合成项目'}];
 const old={countryCode:'CN',regionObjectId:'10000000-0000-4000-8000-000000000001',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const fresh={...old,resourceVersion:'c'.repeat(64),artifactSha256:'d'.repeat(64)};
 const content={...asDraftContentV4(emptyDraftContentV1()),projectName:'气候回执合成项目',weatherResourceReference:old};let allowSave=false;
 const weather={name:'WeatherResourcePage',props:['pinned'],emits:['select-reference'],methods:{choose(this:any){this.$emit('select-reference',fresh);}},template:'<button data-weather-choose @click="choose">采用所选县资源</button>'};
 await api.open.withImplementation(async()=>({projectId:'weather',revision:1,savedAt:'2026-11-29',content}),async()=>
  api.save.withImplementation(async(id,revision,submitted)=>{if(!allowSave)throw Error('DRAFT_REVISION_CONFLICT');return {projectId:id,revision:revision+1,savedAt:'2026-11-29',content:submitted};},async()=>{
   const w=mount(App,{global:{stubs:{ProjectWorkspace:{...workspace,methods:{canLeave:()=>true,runToken:()=>null}},WeatherResourcePage:weather}}});
   try{
    await flushPromises();await w.get('[data-sidebar-project="weather"]').trigger('click');await flushPromises();
    w.findComponent({name:'AppShell'}).vm.$emit('navigate','climate-resource');await flushPromises();
    expect(w.findComponent(weather).props('pinned')).toEqual(old);
    await w.get('[data-weather-choose]').trigger('click');await flushPromises();
    expect(w.text()).toContain('保存冲突');expect(w.findComponent(weather).props('pinned')).toEqual(old);
    allowSave=true;await w.get('[data-weather-choose]').trigger('click');await flushPromises();
    expect(w.findComponent(weather).props('pinned')).toEqual(fresh);
   }finally{w.unmount();}
  }));
});

it('routes local MCP through the real confirmation card and rechecks stale or disconnected requests at the click',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'mcp',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-29',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成东莞光储'}];
 const state=ref<ProjectAiState>({name:'合成东莞光储',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏','储能'],transformerKva:'500',
  businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,issues:[],ready:true,status:'',
  capacityGroups:[],result:{version:'v1',metrics:[['首年发电量','0.00 kWh']]},details:{models:['PV','STORAGE'],tiers:{},tariffs:[],facts:[]},
  resume:{draftSaved:true,latestCalculation:'v1',usesCurrentInput:true,currentProposal:null,latestProposal:null,proposalsLoaded:true}});
 const scope=ref('mcp'),run=vi.fn(()=>true);
 const child={...workspace,methods:{...workspace.methods,canLeave:()=>true,assistantState:()=>state.value,
  assistantMeterState:()=>({points:[{workspaceId:'mcp',ordinal:1,number:'synthetic'}],scope:scope.value,busy:false}),assistantReview:run}};
 await api.invoke.withImplementation(async command=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="mcp"]').trigger('click');await flushPromises();
   await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   // Consent must not scroll out with the conversation's automatic follow-latest.
   expect(w.get('[data-local-mcp-status]').element.closest('.product-workspace')).toBeNull();
   expect(await mcp.handler!('yhcpower_read_active',{})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
   const request=async()=>{
    if(w.find('[data-local-mcp-allow]').exists())await w.get('[data-local-mcp-allow]').trigger('click');
    const active=await mcp.handler!('yhcpower_read_active',{});
    expect(active.status).toBe('ACTIVE');
    expect(await mcp.handler!('yhcpower_request_calculation',{expected:active.context})).toMatchObject({status:'AWAITING_DESKTOP_CONFIRMATION',baselineProjectVersionId:'v1'});
    await flushPromises();return w.get('[data-ai-confirm-run]');};
   // A manually entered capacity with an existing saved version still has a real button.
   const first=await request();expect(run).not.toHaveBeenCalled();
   state.value={...state.value,revision:3};
   // No flush: the click guard must reject the old revision independently of watcher timing.
   await first.trigger('click');expect(run).not.toHaveBeenCalled();
   expect(await mcp.handler!('yhcpower_read_active',{})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
   const second=await request();scope.value='other-meter';scope.value='mcp';await flushPromises();
   expect(w.find('[data-ai-confirm-run]').exists()).toBe(false);
   await second.trigger('click');expect(run).not.toHaveBeenCalled();
   expect(await mcp.handler!('yhcpower_read_active',{})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
   await request();scope.value='other-meter';state.value={...state.value,result:null};await flushPromises();
   await w.get('[data-ai-confirm-run]').trigger('click');expect(run).toHaveBeenCalledExactlyOnceWith(3,undefined);
   run.mockClear();scope.value='mcp';state.value={...state.value,result:{version:'v1',metrics:[]}};await flushPromises();
   const revoked=await request();await w.get('[data-local-mcp-revoke]').trigger('click');await revoked.trigger('click');expect(run).not.toHaveBeenCalled();
   expect(await mcp.handler!('yhcpower_read_active',{})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
   const third=await request();mcp.state!({enabled:true,connected:false,clientName:''});await third.trigger('click');expect(run).not.toHaveBeenCalled();
   mcp.state!({enabled:true,connected:true,clientName:'unit-client'});
   expect(await mcp.handler!('yhcpower_read_active',{})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
   await (await request()).trigger('click');expect(run).toHaveBeenCalledExactlyOnceWith(3,undefined);
  }finally{w.unmount();}
 });
});
afterEach(()=>{api.scopes=[];api.tariffPort=null;api.policyWait=null;vi.unstubAllEnvs();api.summaryRows=null;api.status.mockReset();});

it.each([false,true])('rejects stale batch models before adoption and preserves acknowledged partial retries, partial=%s',async(partial)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'batch-existing',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成既有光储'}];
 const models=['PV','STORAGE'];let storedModels=[...models];
 const meters=['SYN-8023','SYN-8036'].map((number,index)=>({key:number,number,suffix:number.slice(-4),customerName:'合成企业',months:[{month:'2026-10',totalKwh:String(index+1),bandKwh:[],bandPrices:[],sources:[]}]}));
 const data={pdfFiles:2,duplicates:0,unreadablePdfs:0,meters,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const adopt=vi.fn(async(rows:any[],_new:boolean,_current:unknown,completed:(row:any)=>void)=>{storedModels=[...rows[0].settings.models];completed(rows[0]);throw Error('合成后续点暂时失败');});
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>({name:'合成既有光储',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏','储能'],transformerKva:'500',businessMonth:'2026-11',loadOrigin:null,billMonths:[],defaultValues:[],revision:1,busy:false,issues:[],ready:false,status:''}),assistantMeterState:()=>({scope:'batch-existing',busy:false,points:[{workspaceId:'batch-existing',ordinal:1,number:'SYN-8023'}]}),adoptAssistantBillBatch:adopt}};
 await api.invoke.withImplementation(async(command,args:any)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='read_project_meter_scope')return {models:[...storedModels],common:{businessMonth:'2026-11',meteringPoint:{number:'SYN-8023'}}};
  if(command==='inspect_desktop_bill_archives')return data;
  if(command==='add_project_attachments')return args.attachments.map((row:any)=>({name:row.name,bytes:9,sha256:'synthetic'}));
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="batch-existing"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   const chat=()=>w.findComponent({name:'AiConversationWorkspace'});
   const file=new File(['synthetic'],'合成多表.pdf',{type:'application/pdf'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new ArrayBuffer(8)});
   // Use an already verified destination: this test exercises retry and model
   // guards, not the separately covered destination-selection UI.
   await (w.vm as any).inspectBillArchives([file],()=>{},true,{data,billFiles:[file],billProblem:''});
   await vi.waitFor(()=>expect((chat().props('billZipItems') as any[]).at(-1)?.phase).toBe('ready'));
   await flushPromises();
   expect((w.vm as any).zipReading).toBe(false);expect((w.vm as any).draftSaving).toBe(false);expect((w.vm as any).conversationProjectId).toBe('batch-existing');expect((w.vm as any).projectAccessReady).toBe(true);expect((w.vm as any).nativeDraft).toBe(true);
   const item=(chat().props('billZipItems') as any[]).at(-1);expect(item.existingModels).toEqual(models);
   const confirmation={meters:meters.map((meter,index)=>({meter,ordinal:index+1,year:'2026'})),settings:{name:'合成既有光储',models:['PV'],businessMonth:'2026-11'}};
   if(partial){
    await (w.vm as any).confirmBillBatch(item.id,confirmation);await flushPromises();expect(adopt).toHaveBeenCalledTimes(1);
    expect(storedModels).toEqual(['PV']);
    await (w.vm as any).confirmBillBatch(item.id,confirmation);await flushPromises();expect(adopt).toHaveBeenCalledTimes(2);
    storedModels=['STORAGE'];
   }else storedModels=['PV'];
   const before=adopt.mock.calls.length;
   await (w.vm as any).confirmBillBatch(item.id,confirmation);await flushPromises();
   expect(adopt).toHaveBeenCalledTimes(before);
   expect((chat().props('billZipItems') as any[]).at(-1)?.error).toContain('项目模型已变化');
   expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});

it('opens the AI sign-in dialog and keeps the question without writing a turn', async () => {
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedOut);
 const polyfills={
  showModal(this:HTMLDialogElement){this.open=true;},
  close(this:HTMLDialogElement){this.open=false;},
 };
 const missing=(Object.keys(polyfills) as (keyof typeof polyfills)[]).filter(key=>typeof HTMLDialogElement.prototype[key]!=='function');
 for(const key of missing)Object.defineProperty(HTMLDialogElement.prototype,key,{configurable:true,value:polyfills[key]});
 const calls:string[]=[];
 try{await api.invoke.withImplementation(async command=>{
  calls.push(command);
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   const input=w.get<HTMLTextAreaElement>('textarea[aria-label="项目目标"]');
   await input.setValue('广东省上个月的分时电价');
   await input.trigger('keydown',{key:'Enter'});await flushPromises();
   expect(w.get('dialog.wechat-dialog').text()).toContain('登录源和储');
   expect(input.element.value).toBe('广东省上个月的分时电价');
   expect(calls).not.toContain('append_home_conversation');
   expect(calls).not.toContain('ask_home_ai');
  }finally{w.unmount();}
 });}finally{for(const key of missing)Reflect.deleteProperty(HTMLDialogElement.prototype,key);}
});

it.each([true,false])('keeps a newer multiline composer draft but consumes the explicitly submitted original material: newer=%s',async(newer)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const turns:any[]=[],material='每月15万度，想装光伏',draft=newer?'还没发送的第一行\n第二行继续保留':'';
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){
   const confirmation=(args as any).localConfirmation;
   turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer??'',citations:[],...(confirmation?{confirmationCard:confirmation}:{})}});return [...turns];
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(material);await w.get('.send-action').trigger('click');await flushPromises();
   if(newer)await w.get('textarea[aria-label="对话输入"]').setValue(draft);
   const ownership=w.get('[aria-label="这份资料用到哪里？"]');await ownership.get('input[value="NEW"]').setValue(true);await ownership.get('form').trigger('submit');await flushPromises();
   expect(w.find('[data-pv-intake-card]').exists()).toBe(true);
   expect((w.get('textarea[aria-label="对话输入"]').element as HTMLTextAreaElement).value).toBe(draft);
   expect(turns.some(t=>t.message===draft)).toBe(false);expect(w.findAll('[data-confirmed-card]')).toHaveLength(1);
   expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});

it.each(['NORMAL','NEW','CANCEL_NEW'])('awaits original multi-model input validation before creating once from the confirmed draft: %s',async(timing)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'c',parentRegionObjectId:'p'}]});
 const turns:any[]=[],project={projectId:'validated-charging',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成充电预检'};
 const modelDraft=structuredClone(cases.cases[0]!.value) as any;modelDraft.input.models=['PV','STORAGE','CHARGING'];
 const content={...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:structuredClone(cases.cases[0]!.value)} as any;
 intakePort.value={open:vi.fn(async()=>({draft:{projectId:project.projectId,revision:1,savedAt:'2026-12-02',content},archive:null,archiveSha256:null})),save:vi.fn(async(_id:any,_revision:any,next:any)=>{Object.assign(content,next);return {projectId:project.projectId,draftRevision:2,savedAt:'2026-12-02',projectVersionId:null,archiveSha256:null};}),cancel:vi.fn()};
 let release!:(value:any)=>void;const pending=new Promise<any>(resolve=>release=resolve),preflight=vi.fn(()=>pending);
 const state={name:'合成充电预检',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏','储能','充电桩'],transformerKva:'500',businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[['充电桩·设备台数','2 台']],revision:1,busy:false,issues:[],ready:true,status:'',preparedNonCapacityModels:['CHARGING'],capacityGroups:[{model:'PV',selected:'AREA',options:[{value:'AREA',label:'原面积100kW',available:true}]},{model:'STORAGE',selected:'0',options:[{value:'0',label:'233kWh',available:true}]}],result:null};
 const temp={name:'CouplingWorkspace',props:['trialInput','intakeModels'],methods:{assistantStatus:()=>state,prepareAssistantRecommendations:()=>undefined,prepareIntakeProject:preflight},template:'<section />'};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state,assistantReview:()=>false}};
 try{await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'){const confirmation=(args as any)?.localConfirmation;turns.push({id:turns.length+1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer??'',citations:[],...(confirmation?{confirmationCard:confirmation}:{})}});return [...turns];}throw Error('UNAVAILABLE');
 },async()=>{await api.create.withImplementation(async()=>{api.summaryRows=[project];return {projectId:project.projectId,projectKind:project.projectKind,createdAt:project.createdAt};},async()=>{
  const w=mount(App,{global:{stubs:{CouplingWorkspace:temp,ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue('新建项目，广东东莞市，每月15万度，想装光储充');await w.get('.send-action').trigger('click');await flushPromises();
   const owner=w.get('[aria-label="这份资料用到哪里？"]');await owner.get('input[value="NEW"]').setValue(true);await owner.get('form').trigger('submit');await flushPromises();
   await w.get('[data-option=CREATE]').trigger('click');await flushPromises();await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();
   expect(preflight).toHaveBeenCalledOnce();expect(api.create).not.toHaveBeenCalled();
   if(timing!=='NORMAL'){
    await w.get('textarea[aria-label="对话输入"]').setValue('新建项目，广东惠州市，每月16万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();
    const next=w.get('[aria-label="这份资料用到哪里？"]');
    if(timing==='CANCEL_NEW'){await next.get('[data-card-cancel]').trigger('click');await flushPromises();}
    release({name:project.displayName,country:'CN',workspace:modelDraft});await flushPromises();
    expect(api.create).not.toHaveBeenCalled();expect(intakePort.value.save).not.toHaveBeenCalled();
    if(timing==='NEW')expect(w.get('[aria-label="这份资料用到哪里？"]').text()).toContain('每月16万度');
    return;
   }
   release({name:project.displayName,country:'CN',workspace:modelDraft});await flushPromises();
   expect(api.create,w.text()).toHaveBeenCalledOnce();expect(intakePort.value.save,w.text()).toHaveBeenCalledOnce();
   expect(w.findComponent(child).props('projectId')).toBe(project.projectId);
  }finally{w.unmount();release(null);}
 });});}finally{intakePort.value=null;api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});

it('sends a related question in the open conversation and preserves an unsent draft',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 const question='储能时长如何计算？';
 const history=[{id:1,message:'什么是储能？',assistant:{kind:'ANSWER',text:'储能说明',citations:[],relatedQuestions:[question]}}];
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return history;
  if(command==='append_home_conversation'&&args?.message===question&&!args.projectId)return [...history,{id:2,message:question,pending:true}];
  if(command==='ask_home_ai')return {kind:'ANSWER',text:'用可用容量除以放电功率。',citations:[]};
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   w.findComponent({name:'AppShell'}).vm.$emit('navigate','ai-chat');await flushPromises();
   const composer=w.get('textarea[aria-label="对话输入"]');
   await composer.setValue('这是还没写完的问题');
   await w.get('[aria-label="相关问题"] button').trigger('click');await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain('用可用容量除以放电功率。');
   expect(w.findAll('.chat-user').filter(turn=>turn.text().includes(question))).toHaveLength(1);
   expect((composer.element as HTMLTextAreaElement).value).toBe('这是还没写完的问题');
  }finally{w.unmount();}
 });
});

it('activates a verified rule on check and retains it when the next release fails validation',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 const key='yhc.desktop.ai-rules.v1:'+JSON.stringify(['local',signedIn.origin,null]);
 const previous=localStorage.getItem(key);
 localStorage.removeItem(key);
 const config={name:'应用规则',notes:'',project:[]};
 const release={version:2,releaseId:'32ad13df-bce6-4c9b-af05-ecdecbad2f52',
  contentSha256:createHash('sha256').update('{"name":"应用规则","notes":"","project":[]}').digest('hex'),config};
 let nextRelease=release;
 await api.invoke.withImplementation(async command=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='read_desktop_ai_rules')return nextRelease;
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   await w.get('button[data-screen="tools"]').trigger('click');await flushPromises();
   await w.get('button[data-tool="ai-rules"]').trigger('click');
   const check=()=>w.findAll('button').find(button=>button.text()==='检查更新')!;
   await check().trigger('click');
   await vi.waitFor(()=>expect(w.get('[data-ai-rule-current]').text()).toBe('已可使用'));
   expect(JSON.parse(localStorage.getItem(key)!)).toEqual(release);
   nextRelease={...release,version:3,config:{...config,notes:'哈希不匹配'}};
   await check().trigger('click');
   await vi.waitFor(()=>expect(check().attributes('disabled')).toBeUndefined());
   expect(w.get('[data-ai-rule-current]').text()).toBe('已可使用');
   expect(JSON.parse(localStorage.getItem(key)!)).toEqual(release);
  }finally{
   w.unmount();
   if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous);
  }
 });
});
it('uses the shared park contact from the library and returns from the team offer',async()=>{
 const qr='data:image/png;base64,AAAA';
 const contact=vi.spyOn(proposalPort,'platformContact').mockResolvedValue({revision:1,phone:'',groupQrCode:null,customerServiceQrCode:qr});
 api.summaryRows=[];
 const w=mount(App);
 try{
  await flushPromises();
  await w.get('button[data-screen="library"]').trigger('click');
  await w.get('[data-library-park]').trigger('click');
  await flushPromises();
  expect(w.get('.platform-contact-dialog img').attributes('src')).toBe(qr);
  await w.get('.platform-contact-dialog button').trigger('click');
  w.findComponent({name:'ProjectLibrary'}).vm.$emit('open-team-plan');
  await flushPromises();
  expect(w.get('[aria-labelledby="team-plan-title"]').text()).toContain('¥2,980');
  await w.get('.team-plan-back').trigger('click');
  expect(w.get('[aria-label="项目库"]').text()).toContain('全部项目');
 }finally{w.unmount();contact.mockRestore();}
});
it('opens the base team checkout from the full-page quote with a live team offer', async()=>{
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 api.status.mockResolvedValue({...signedIn, environment:'staging'});
 const prototype=HTMLDialogElement.prototype;
 const originalModal=Object.getOwnPropertyDescriptor(prototype,'showModal');
 Object.defineProperty(prototype,'showModal',{configurable:true,value(this:HTMLDialogElement){this.open=true;}});
 const calls:unknown[]=[];
 try{await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:7,user:{userId:'fixture',loginName:'fixture'},connected:true};
  if(command==='product_account_payment'){
   calls.push(args);
   return {enabled:true,channels:{WECHAT:true,ALIPAY:false},balance:0,orders:[],grants:[],
    offers:[{sku:'TEAM',kind:'TEAM',amountFen:298000,points:50000}]};
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   await w.get('button[data-screen="library"]').trigger('click');
   w.findComponent({name:'ProjectLibrary'}).vm.$emit('open-team-plan');
   await flushPromises();
   const team=w.get('[aria-labelledby="team-plan-title"]');
   await team.get('input[value="template"]').setValue(true);
   expect(team.text()).toContain('¥3,880');
   await team.get('.team-purchase').trigger('click');
   await flushPromises();
   const checkout=w.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
   expect(checkout.text()).toContain('¥2,980.00');
   expect(checkout.get<HTMLButtonElement>('[data-payment-channel="WECHAT"]').element.disabled).toBe(false);
   expect(calls).toEqual([{accountEpoch:7}]);
  }finally{w.unmount();}
 });}finally{
  if(originalModal)Object.defineProperty(prototype,'showModal',originalModal);
  else Reflect.deleteProperty(prototype,'showModal');
 }
});
it('keeps the latest rapid project choice when earlier leave checks resolve late',async()=>{
 api.summaryRows=['a','b','c'].map(projectId=>({projectId,projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:projectId,summary:{models:['STORAGE']}}));
 const releases:Array<(ok:boolean)=>void>=[],canLeave=vi.fn(()=>new Promise<boolean>(resolve=>releases.push(resolve))),child={...workspace,methods:{...workspace.methods,canLeave}};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});await flushPromises();const shell=w.findComponent({name:'AppShell'});
 shell.vm.$emit('openProject','a');await flushPromises();expect(w.findComponent(child).props('projectId')).toBe('a');
 shell.vm.$emit('openProject','b');shell.vm.$emit('openProject','c');await flushPromises();expect(releases).toHaveLength(2);
 releases[1]!(true);await flushPromises();expect(w.findComponent(child).props('projectId')).toBe('c');
 releases[0]!(true);await flushPromises();expect(w.findComponent(child).props('projectId')).toBe('c');w.unmount();
});
it.each(['navigate','modeChange'] as const)('keeps a later %s when an earlier project choice finishes waiting',async event=>{
 api.summaryRows=['a','b'].map(projectId=>({projectId,projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:projectId,summary:{models:['PV']}}));
 const releases:Array<(ok:boolean)=>void>=[],canLeave=vi.fn(()=>new Promise<boolean>(resolve=>releases.push(resolve))),child={...workspace,methods:{...workspace.methods,canLeave}};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child,ToolsPage:true}}});await flushPromises();const shell=w.findComponent({name:'AppShell'});shell.vm.$emit('openProject','a');await flushPromises();
 const target=event==='navigate'?'tools':'ai',screen=event==='navigate'?'tools':'project-ai';
 shell.vm.$emit('openProject','b');shell.vm.$emit(event,target);await flushPromises();expect(releases).toHaveLength(2);
 releases[1]!(true);await flushPromises();expect(shell.props('screen')).toBe(screen);
 releases[0]!(true);await flushPromises();expect(shell.props('screen')).toBe(screen);
 if(event==='modeChange')expect(w.findComponent(child).props('projectId')).toBe('a');
 else expect(w.findComponent(child).exists()).toBe(false);
 if(event==='modeChange')await w.get('button[data-mode=expert]').trigger('click');
 else shell.vm.$emit('open-project','a');
 await flushPromises();expect(w.findComponent(child).props('projectId')).toBe('a');w.unmount();
});
it('waits for asynchronous save before navigation and updates one sidebar summary without reopening projects',async()=>{
 api.open.mockImplementation(async(id:string)=>({projectId:id,revision:1,savedAt:'2026-10-23',content:{...asDraftContentV4(emptyDraftContentV1()),projectName:id,couplingWorkspace:structuredClone(cases.cases[0]!.value)}}));
 let finish!:(ok:boolean)=>void;const canLeave=vi.fn(()=>new Promise<boolean>(r=>{finish=r;}));
 const child={...workspace,emits:['back','saved','removed'],methods:{...workspace.methods,canLeave}};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});await flushPromises();
 const shell=w.findComponent({name:'AppShell'});shell.vm.$emit('navigate','library');await flushPromises();w.findComponent({name:'ProjectLibrary'}).vm.$emit('open','new');await flushPromises();
 const calls=api.open.mock.calls.length,state={name:'自动保存的项目',country:'CN',workspace:structuredClone(cases.cases[0]!.value) as any};state.workspace.input.models=['PV','STORAGE'];
 w.findComponent(child).vm.$emit('saved',state.name,state);await flushPromises();expect(api.open).toHaveBeenCalledTimes(calls);
 expect(shell.props('projects').find((p:any)=>p.projectId==='new')).toMatchObject({displayName:state.name,modelLabels:'光、储'});
 shell.vm.$emit('navigate','library');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(true);
 finish(false);await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(true);
 w.findComponent(child).vm.$emit('removed');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(false);expect(shell.props('projects').some((p:any)=>p.projectId==='new')).toBe(false);w.unmount();
});
it('routes marked projects to the shared workspace, keeps old projects on the old page and blocks dirty navigation',async()=>{
 api.open.mockImplementation(async(id:string)=>({projectId:id,revision:1,savedAt:'2026-10-23',content:{...asDraftContentV4(emptyDraftContentV1()),projectName:id,...(id==='new'?{couplingWorkspace:structuredClone(cases.cases[0]!.value)}:{})}}));
 const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,BasicInfoPage:true}}});await flushPromises();
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();w.findComponent({name:'ProjectLibrary'}).vm.$emit('open','old');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(false);expect(w.findComponent({name:'BasicInfoPage'}).exists()).toBe(true);
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();w.findComponent({name:'ProjectLibrary'}).vm.$emit('open','new');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(true);expect(w.findComponent(workspace).props('newlyCreated')).toBe(false);
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(true);w.unmount();
});
it('uses the published initialization and explicit coupled marker only for a new single-enterprise project',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.create.mockResolvedValue({projectId:'new',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-10-23'});
 const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,LoopbackAccess:true}}});await flushPromises();
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();w.findComponent({name:'ProjectLibrary'}).vm.$emit('create','SINGLE_ENTERPRISE');await flushPromises();
 expect(api.create).toHaveBeenLastCalledWith('SINGLE_ENTERPRISE',{operationId:'published'},'COUPLED');expect(w.findComponent(workspace).props('newlyCreated')).toBe(true);w.unmount();
});

it('opens a summarized coupled project without reading its full draft in App',async()=>{
 api.summaryRows=[{projectId:'new',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-10-27',workspaceKind:'COUPLED',countryCode:'CN',displayName:'小项目头',summary:{models:['PV','STORAGE']}}];api.open.mockClear();
 const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace}}});await flushPromises();expect(api.open).not.toHaveBeenCalled();
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','library');await flushPromises();w.findComponent({name:'ProjectLibrary'}).vm.$emit('open','new');await flushPromises();expect(w.find('[data-project-host]').exists()).toBe(true);expect(api.open).not.toHaveBeenCalled();w.unmount();
});

it('asks Native to resume an unmarked enterprise draft and opens the confirmed project workspace', async () => {
 const project = { projectId:'unfinished', projectKind:'SINGLE_ENTERPRISE', createdAt:'2026-11-09', displayName:'未完成项目' };
 api.summaryRows=[project];
 const resumed = {projectId:project.projectId,revision:2,savedAt:'2026-11-09',content:{
  ...asDraftContentV4(emptyDraftContentV1()),projectName:project.displayName,
  couplingWorkspace:structuredClone(cases.cases[0]!.value),
 }};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,BasicInfoPage:true}}});
 try {
  await flushPromises();
  await api.open.withImplementation(async (id, country) => id === project.projectId && country === 'CN' ? resumed : null, async () => {
   await w.get('[data-sidebar-project=unfinished]').trigger('click');
   await flushPromises();
   expect(api.open).toHaveBeenLastCalledWith(project.projectId,'CN');
  });
  expect(w.findComponent({name:'AppShell'}).props('screen')).toBe('project-workspace');
  expect(w.findComponent(workspace).props('projectId')).toBe(project.projectId);
  expect(w.findComponent({name:'BasicInfoPage'}).exists()).toBe(false);
 } finally { w.unmount(); }
});

it('keeps projects private until verified login and clears the open project on logout',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const staging={environment:'staging',origin:'http://localhost:18302'};
 api.status.mockResolvedValue({...signedOut,...staging});
 api.summaryRows=[{projectId:'new',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:'私有项目'}];
 const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,AccountAccessDialog:true}}});
 try{
  await flushPromises();
  const shell=w.findComponent({name:'AppShell'});
  expect(shell.props('projects')).toEqual([]);
  expect(w.text()).toContain('登录后查看项目');
  expect(w.text()).not.toContain('私有项目');
  await w.get('button.approved-project-login').trigger('click');
  await flushPromises();
  expect(w.findComponent({name:'AccountAccessDialog'}).exists()).toBe(true);
  expect(w.find('[data-project-host]').exists()).toBe(false);
  const named={...signedIn,...staging,subjectDisplayName:'目录验收用户'};
  api.status.mockResolvedValue(named);
  w.findComponent({name:'AccountAccessDialog'}).vm.$emit('changed',named);
  w.findComponent({name:'AccountAccessDialog'}).vm.$emit('close');
  await flushPromises();
  expect(w.get('[data-sidebar-project=new]').text()).toContain('私有项目');
  expect(shell.props('accountName')).toBe('目录验收用户');
  expect(w.text()).toContain('嗨，目录验收用户');
  await w.get('[data-sidebar-project=new]').trigger('click');
  await flushPromises();
  expect(w.find('[data-project-host]').exists()).toBe(true);
  window.dispatchEvent(new Event('yhcpower:loopback-expired'));
  await flushPromises();
  expect(shell.props('screen')).toBe('start');
  expect(shell.props('activeProjectName')).toBeNull();
  expect(shell.props('accountName')).toBeFalsy();
  expect(shell.props('projects')).toEqual([]);
  expect(w.text()).not.toContain('私有项目');
  expect(w.find('[data-project-host]').exists()).toBe(false);
 } finally {w.unmount();}
});

it.each(['start','library','tools'] as const)('returns to %s after the project is removed',async origin=>{
 api.summaryRows=[{projectId:'new',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:'要移除的项目'}];
 const child={...workspace,emits:[...workspace.emits,'removed']};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child,ToolsPage:true}}});
 try {
  await flushPromises();
  const shell=w.findComponent({name:'AppShell'});
  shell.vm.$emit('navigate',origin);
  await flushPromises();
  shell.vm.$emit('open-project','new');
  await flushPromises();
  expect(w.findComponent(child).exists()).toBe(true);
  w.findComponent(child).vm.$emit('removed');
  await flushPromises();
  expect(shell.props('screen')).toBe(origin);
  expect(shell.props('mode')).toBe('ai');
  expect(shell.props('projects')).toEqual([]);
 } finally {w.unmount();}
});

it('routes the tool-library selection through the normal project workspace with the selected archive and template',async()=>{
 api.summaryRows=[{projectId:'project',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-08',workspaceKind:'COUPLED',countryCode:'CN',displayName:'项目'}];
 const child={...workspace,props:[...workspace.props,'proposalEntry']};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child,ToolsPage:true}}});
 await flushPromises();
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','tools');
 await flushPromises();
 w.findComponent({name:'ToolsPage'}).vm.$emit('openProposal','project',{templateId:'detail-v1',proposalId:'archive'});
 await flushPromises();
 const selected=w.findComponent(child);
 expect(selected.props('projectId')).toBe('project');
 expect(selected.props('proposalEntry')).toEqual({templateId:'detail-v1',proposalId:'archive'});
 w.unmount();
});

it('returns from the workbench to the selected summarized project in either mode',async()=>{
 api.summaryRows=[{projectId:'gd',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-08',workspaceKind:'COUPLED',countryCode:'CN',displayName:'广东项目样本'}];
 api.open.mockClear();
 const child={...workspace,methods:{...workspace.methods,canLeave:()=>true}};
 const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
 try {
  await flushPromises();
  await w.get('[data-sidebar-project=gd]').trigger('click');
  await flushPromises();
  expect(w.findComponent(child).props('projectId')).toBe('gd');
  await w.get('[data-screen=start]').trigger('click');
  await flushPromises();
  await w.get('button[data-mode=expert]').trigger('click');
  await flushPromises();
  expect(w.find('[data-project-host]').exists()).toBe(true);
  expect(w.find('.basic-info-page').exists()).toBe(false);
  const host=w.findComponent(child).vm;
  await w.get('button[data-mode=ai]').trigger('click');
  await flushPromises();
  expect(w.find('[aria-label="项目板块"]').exists()).toBe(true);
  expect(w.get('main').text()).toContain('广东项目样本');
  expect(w.findComponent(child).vm).toBe(host);
  await w.get('[data-screen=start]').trigger('click');
  await flushPromises();
  await w.get('button[data-mode=ai]').trigger('click');
  expect(w.find('[aria-label="项目板块"]').exists()).toBe(true);
  await w.get('button[data-mode=expert]').trigger('click');
  expect(w.findComponent(child).props('projectId')).toBe('gd');
  expect(api.open).not.toHaveBeenCalled();
 } finally {w.unmount();}
});


it('workbench stores tutorial turns and keeps material unassigned until the verified business branch',async()=>{
 const turns:{id:number;message:string}[]=[];
 const events:string[]=[];
 const project={projectId:'new-from-chat',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-08',workspaceKind:'COUPLED',countryCode:'CN',displayName:'对话新建项目'};
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 api.summaryRows=[];
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){
   events.push('saved');
   turns.push({id:turns.length+1,message:args.message});
   return [...turns];
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  await api.create.withImplementation(async()=>{
   events.push('created');
   api.summaryRows=[project];
   return project;
  },async()=>{
   const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace}}});
   try{
    await flushPromises();
    const input=w.get('textarea[aria-label="项目目标"]');
    await input.setValue('怎样新建光伏项目？');
    await w.get('.send-action').trigger('click');
    await flushPromises();
    expect(events).toEqual(['saved']);
    expect(w.get('main').attributes('aria-label')).toBe('AI 对话');
    expect(w.find('.approved-start').exists()).toBe(false);
    expect(w.get('.approved-conversation-history').text()).toContain('怎样新建光伏项目？');
    expect(w.get('[data-daily-conversation]').text()).toBe('日常对话');
    await w.get('textarea[aria-label="对话输入"]').setValue('广州市，年用电量150万，变压器500，光伏项目');
    await w.get('.send-action').trigger('click');
    await flushPromises();
    expect(events).toEqual(['saved']);
     expect(api.create).not.toHaveBeenCalled();
     expect(w.get('[aria-label="资料归属确认"]').text()).toContain('广州市');
     await confirmNewMaterial(w);
     expect(events).toEqual(['saved','saved']);
     expect(w.get('[data-pv-intake-card]').text()).toContain('1500000 kWh');
     expect(w.find('[aria-label="建项资料确认"]').exists()).toBe(false);
     expect(api.create).not.toHaveBeenCalled();
    }finally{w.unmount();}
  });
 });
});

it('retries the same stored question and waits for confirmation before creating from AI', async () => {
 const turns: {id:number;message:string}[]=[];
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 api.summaryRows=[];
 api.create.mockClear();
 let attempts=0;
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){
   turns.push({id:1,message:args.message});
   return [...turns];
  }
  if(command==='ask_home_ai'){
   if(++attempts===1)throw Error('AI_PROVIDER_UNAVAILABLE');
   return {kind:'CREATE_PROJECT',text:'请确认是否新建项目。',citations:[]};
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  await api.create.withImplementation(async()=>{
   const project={projectId:'ai-confirmed',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-09',workspaceKind:'COUPLED',countryCode:'CN',displayName:'AI 项目'};
   api.summaryRows=[project];
   return project;
  },async()=>{
   const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace}}});
   try {
    await flushPromises();
    expect(w.get('.send-action').text()).toBe('发送');
    await w.get('textarea[aria-label="项目目标"]').setValue('我想现在开个新的工商业光伏项目');
    await w.get('.send-action').trigger('click');
    await flushPromises();
    expect(turns).toHaveLength(1);
    await w.get('button[aria-label="重试 AI 回答"], .approved-conversation-history button').trigger('click');
    await flushPromises();
    expect(turns).toHaveLength(1);
    expect(attempts).toBe(2);
    expect(api.create).not.toHaveBeenCalled();
    await w.get('[data-ai-create-project]').trigger('click');
    await flushPromises();
    expect(api.create).not.toHaveBeenCalled();
    await w.get('[data-ai-confirm-intake]').trigger('click');
    await flushPromises();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(w.findComponent(workspace).props('projectId')).toBe('ai-confirmed');
   } finally { w.unmount(); }
  });
 });
});

it('answers a dated provincial tariff question through the local workflow', async () => {
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 let turns: object[] = [];
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return turns;
  if(command==='append_home_conversation'){
   turns=[{id:1,message:args?.message,
    ...(args?.localAnswer?{assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[]}}:{})}];
   return turns;
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   await w.get('textarea[aria-label="项目目标"]').setValue('广东省上个月的分时电价');
   await w.get('.send-action').trigger('click');
   await flushPromises();
   expect(w.get('.chat-assistant').text()).toContain('暂时查不到电价');
   expect(api.invoke.mock.calls.filter(([cmd])=>cmd==='ask_home_ai')).toHaveLength(0);
   await w.get('.chat-library-action').trigger('click');
   await flushPromises();
   expect(w.get('main').attributes('aria-label')).toBe('AI 对话');
   const preview=w.get('dialog.workspace-preview[open]');
   expect(preview.text()).toContain('适用区域与分类筛选');
   await preview.get('.preview-close').trigger('click');
   expect(w.find('dialog.workspace-preview[open]').exists()).toBe(false);
   expect(w.get('.chat-user').text()).toContain('广东省上个月的分时电价');
  }finally{w.unmount();}
 });
});

it('sends a system tutorial question without unrelated conversation history, including on retry', async () => {
 const question='如何在源和储模拟负荷曲线？';
 const turns: {id:number;message:string}[]=[];
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){
   turns.push({id:1,message:args.message});
   return [...turns];
  }
  if(command==='ask_home_ai')throw Error('AI_PROVIDER_UNAVAILABLE');
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   await w.get('textarea[aria-label="项目目标"]').setValue(question);
   await w.get('.send-action').trigger('click');
   await flushPromises();
   await w.get('.approved-conversation-history button').trigger('click');
   await flushPromises();
   expect(turns).toEqual([{id:1,message:question}]);
   expect(api.invoke.mock.calls.filter(([cmd])=>cmd==='ask_home_ai').map(([,args])=>args))
    .toEqual([expect.objectContaining({turnId:1,questionOnly:true}),expect.objectContaining({turnId:1,questionOnly:true})]);
  }finally{w.unmount();}
 });
});

it('recovers an unavailable daily AI answer on the same saved turn after reopening',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 let ready=false;
 const answered={kind:'ANSWER',text:'合成回答：示意内容。',citations:[]};
 let saved: {id:number;message:string;pending:boolean;assistant?:typeof answered}[]=[];
 const question='请解释什么是相对湿度？';
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:ready,image:false,pdf:false};
  if(command==='read_home_conversation')return saved.map(turn=>({...turn}));
  if(command==='append_home_conversation'){
   expect(args).toMatchObject({message:question,expectAiAnswer:true});
   saved=[...saved,{id:1,message:args!.message!,pending:true}];return saved.map(turn=>({...turn}));
  }
  if(command==='ask_home_ai'){
   expect(args).toMatchObject({turnId:1});
   saved=saved.map(turn=>({...turn,pending:false,assistant:answered}));return answered;
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  let w=mount(App);
  try {
   await flushPromises();
   await w.get('textarea[aria-label="项目目标"]').setValue(question);
   await w.get('.send-action').trigger('click');
   await flushPromises();
   expect(w.text()).toContain('AI 暂时无法回答');
   expect((w.get('textarea[aria-label="对话输入"]').element as HTMLTextAreaElement).value).toBe('');
   expect(w.get('[data-ai-retry-turn]').text()).toBe('重试 AI 回答');
   expect(api.invoke.mock.calls.filter(([cmd])=>cmd==='ask_home_ai')).toHaveLength(0);
   w.unmount();
   w=mount(App);await flushPromises();
   await w.get('[data-daily-conversation]').trigger('click');await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain(question);
   ready=true;
   await w.get('[data-ai-retry-turn]').trigger('click');await flushPromises();
   expect(saved).toHaveLength(1);
   expect(w.get('.approved-conversation-history').text()).toContain(answered.text);
   expect(w.find('[data-ai-retry-turn]').exists()).toBe(false);
   expect(api.invoke.mock.calls.filter(([cmd])=>cmd==='ask_home_ai')).toHaveLength(1);
  }finally{w.unmount();}
 });
});

it('reopens general chat from the home sidebar and keeps each project transcript separate', async () => {
 const turns = new Map<string, {id:number;message:string}[]>([['general', [{id:1,message:'普通历史'}]]]);
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue(signedIn);
 api.summaryRows=['a','b'].map(projectId=>({projectId,projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:projectId,summary:{models:[]}}));
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  const key = args?.projectId ?? 'general';
  if(command==='read_home_conversation')return [...(turns.get(key) ?? [])];
  if(command==='append_home_conversation'&&args?.message){
   const next=[...(turns.get(key)??[]),{id:2,message:args.message}];
   turns.set(key,next);
   return next;
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();
   await w.get('[data-daily-conversation]').trigger('click');
   await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain('普通历史');
   await w.get('[data-sidebar-project="a"]').trigger('click');
   await flushPromises();
   expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
   expect(w.find('[data-daily-conversation]').exists()).toBe(false);
   expect(w.find('.approved-conversation-history').exists()).toBe(false);
   await w.get('textarea[aria-label="项目对话输入"]').setValue('项目 A 消息');
   await w.get('.send-action').trigger('click');
   await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain('项目 A 消息');
   await w.get('[data-sidebar-project="b"]').trigger('click');
   await flushPromises();
   expect(w.find('.approved-conversation-history').exists()).toBe(false);
   await w.get('[data-sidebar-project="a"]').trigger('click');
   await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain('项目 A 消息');
   await w.get('[data-screen="library"]').trigger('click');
   await flushPromises();
   expect(w.find('[data-daily-conversation]').exists()).toBe(false);
   await w.get('[data-screen="start"]').trigger('click');
   await flushPromises();
   expect(w.find('.approved-conversation-history').exists()).toBe(false);
   expect(w.findAll('[data-daily-conversation]')).toHaveLength(1);
   await w.get('[data-daily-conversation]').trigger('click');
   await flushPromises();
   expect(w.get('.approved-conversation-history').text()).toContain('普通历史');
   expect(w.get('.approved-conversation-history').text()).not.toContain('项目 A 消息');
  }finally{w.unmount();}
 });
});

it('confirms a scoped parameter before applying and shows workflow progress and the new result in the project',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'storage',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:'储能验收'}];
 const state=ref<ProjectAiState>({name:'储能验收',projectType:'工商业',regions:['广东省','东莞市'],models:['储能'],transformerKva:'500',
  businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[['储能容量','466 kWh']],revision:2,
  meterNumber:'8023',busy:false,issues:[],ready:true,status:'',result:{version:'initial',metrics:[['全投资净现值','91.78 万元']]}});
 const change={key:'physical.STORAGE.unitCount',label:'储能台数',before:'2.0 台 · 466 kWh',after:'3.0 台 · 699 kWh',value:'699'};
 const progress=ref<ProjectProgress[]>([]);
 const apply=vi.fn(async()=>{
  state.value={...state.value,revision:3,defaultValues:[['储能容量','699 kWh']],result:null};
  progress.value=[{phase:'READ_TARIFF'},{phase:'SIMULATE_LOAD'}];
  return true;
 });
 const child={...workspace,methods:{...workspace.methods,canLeave:()=>true,assistantState:()=>({...state.value,progress:progress.value}),
  assistantMeterState:()=>({points:[{workspaceId:'storage',ordinal:1,number:'8023'}],scope:'storage',busy:false}),
  assistantParameterEdit:()=>({change}),applyAssistantParameterEdit:apply}};
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="storage"]').trigger('click');await flushPromises();
   await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('按3台储能测算');
   await w.get('.send-action').trigger('click');await flushPromises();
   expect(apply).not.toHaveBeenCalled();
   expect(w.get('[data-parameter-confirm]').text()).toContain(change.before);
   expect(w.get('[data-parameter-confirm]').text()).toContain(change.after);
   state.value={...state.value,revision:3};await flushPromises();
   expect(w.find('[data-parameter-confirm]').exists()).toBe(false);
   w.findComponent({name:'AiConversationWorkspace'}).vm.$emit('confirmParameter',change);await flushPromises();
   expect(apply).not.toHaveBeenCalled();
   state.value={...state.value,revision:2};await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('按3台储能测算');
   await w.get('.send-action').trigger('click');await flushPromises();
   const confirm=w.get('[data-parameter-confirm] form');
   await confirm.trigger('submit');await flushPromises();
   await confirm.trigger('submit');await flushPromises();
   expect(apply).toHaveBeenCalledExactlyOnceWith('storage','储能台数改为3台',2,'8023',change);
   expect(w.find('[aria-label="确认修改参数"]').exists()).toBe(false);
   expect(w.get('[aria-label="参数已更新"]').text()).toContain('3.0 台 · 699 kWh');
   const checkPhase=(page:string,label:string)=>{
    expect(w.get('[data-project-progress]').text()).toContain(label);
    const tile=w.get('[data-project-card="'+page+'"]');
    expect(tile.text()).toContain(label);
    expect(tile.attributes('aria-busy')).toBe('true');
   };
   checkPhase('BASICS','正在读取电价和分时时段');
   checkPhase('ASSUMPTIONS','正在模拟全年小时负荷');
   progress.value=[{phase:'SIMULATE'}];await flushPromises();
   checkPhase('ANALYSIS','正在进行全年仿真测算');
   progress.value=[{phase:'FINANCE'}];await flushPromises();
   checkPhase('FINANCE','正在进行财务测算');
   expect(w.get('[data-project-card="ANALYSIS"]').attributes('aria-busy')).toBeUndefined();
   progress.value=[{phase:'SAVE_RESULT'}];await flushPromises();
   checkPhase('PROPOSAL','正在保存本次测算结果');
   progress.value=[];
   state.value={...state.value,result:{version:'new',metrics:[['全投资净现值','118.40 万元']]}};
   await flushPromises();
   expect(w.find('[data-project-progress]').exists()).toBe(false);
   expect(w.findAll('[data-ai-saved-result]').at(-1)?.text()).toContain('118.40 万元');
  }finally{w.unmount();}
 });
});

it('answers current parameters and the saved result from the selected project without sending those facts to a provider',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'facts',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-11-06',workspaceKind:'COUPLED',countryCode:'CN',displayName:'广州联调'}];
 const state={name:'广州联调',projectType:'工商业',regions:['广东省','广州市'],models:['光伏','储能'],transformerKva:'100',businessMonth:'2026-12',
  loadOrigin:'GENERATED',billMonths:['2026-11'],defaultValues:[['光伏装机容量','33 kW']],revision:2,busy:false,issues:[],ready:true,status:'',
  result:{version:'saved-fixture',metrics:[['全投资动态收益率','−4.20%']]},
  details:{models:['PV','STORAGE'],tiers:{PV:{selected:'80%消纳 · 33 kW',options:['80%消纳 · 33 kW','90%消纳 · 25 kW']}},
   tariffs:[{month:'2026-10',peak:'0.9231',valley:'0.3283',peakSource:'平台数据',valleySource:'用户数据',rows:[]}],facts:[
   {page:'ASSUMPTIONS',label:'EMC业主比例',parameterKey:'income.emcOwnerRatio',model:'PV',value:'15%'},
   {page:'ASSUMPTIONS',label:'EMC业主比例',parameterKey:'income.emcOwnerRatio',model:'STORAGE',value:'新能源配套 · EMC 比例不适用'},
  ]}};
 const openAssistantSection=vi.fn();
 const selectAssistantMeter=vi.fn();
 const meterScope=ref('facts');
 const child={...workspace,methods:{...workspace.methods,canLeave:()=>true,assistantState:()=>meterScope.value==='TOTAL'?null:state,openAssistantSection,
  assistantMeterState:()=>({points:[{workspaceId:'facts',ordinal:1,number:'8023'},{workspaceId:'second',ordinal:2,number:'7815'}],
    scope:meterScope.value,busy:false}),selectAssistantMeter}};
 const turns:{id:number;message:string;assistant:{kind:string;text:string;citations:never[]}}[]=[];
 const before=api.invoke.mock.calls.length;
 await api.invoke.withImplementation(async (command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return args?.projectId==='facts'?[...turns]:[];
  if(command==='append_home_conversation'&&args?.projectId==='facts'&&args.message&&args.localAnswer){
   turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],...(args.localCard?{projectCard:args.localCard}:{})}});
   return [...turns];
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="facts"]').trigger('click');await flushPromises();
   await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   const basics=w.get('[data-project-card="BASICS"]');
   const finance=w.get('[data-project-card="FINANCE"]');
   expect(w.findAll('[data-project-card]').map(button=>button.attributes('data-project-card'))).toEqual([
    'BASICS','METER','ASSUMPTIONS','RECOMMENDATION','ANALYSIS','FINANCE','OPTIMIZATION','PROPOSAL',
   ]);
   meterScope.value='TOTAL';await flushPromises();
   expect(w.findAll('[data-project-card]')).toHaveLength(8);
   expect(finance.attributes('disabled')).toBeDefined();
   expect(finance.text()).toContain('请选择计量点');
   expect(w.get('[data-project-card="METER"]').attributes('disabled')).toBeUndefined();
   meterScope.value='facts';await flushPromises();
   expect(finance.attributes('disabled')).toBeUndefined();
   expect(w.get('[data-project-card="RECOMMENDATION"]').attributes('disabled')).toBeDefined();
   if(w.get('[data-project-card="METER"]').attributes('aria-expanded')!=='true'){
    await w.get('[data-project-card="METER"]').trigger('click');
   }
   expect(w.find('.approved-project-conversation [data-project-meter-bar]').exists()).toBe(true);
   expect(w.find('.project-board [data-project-meter-bar]').exists()).toBe(true);
   await w.get('#project-board-METER button:nth-of-type(3)').trigger('click');
   expect(selectAssistantMeter).toHaveBeenCalledWith('second');
   await basics.trigger('click');
   expect(basics.attributes('aria-expanded')).toBe('true');
   expect(w.get('[data-project-card-summary]').text()).toContain('100 kVA');
   await finance.trigger('click');
   expect(basics.attributes('aria-expanded')).toBe('false');
   expect(w.findAll('[data-project-card-summary]').at(-1)?.text()).toContain('−4.20%');
   expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
   await finance.trigger('click');
   expect(finance.attributes('aria-expanded')).toBe('false');
   expect(w.findAll('.approved-conversation-history [data-project-card-summary]')).toHaveLength(2);
   expect(turns).toHaveLength(0);
   for(const text of ['查看当前项目参数','当前项目上次测算结果是多少？']){
    await w.get('textarea[aria-label="项目对话输入"]').setValue(text);await w.get('.send-action').trigger('click');await flushPromises();
   }
   expect(turns.map(turn=>turn.assistant.text)).toEqual([expect.stringContaining('100 kVA'),expect.stringContaining('saved-fixture')]);
   await w.get('textarea[aria-label="项目对话输入"]').setValue('推荐档位有哪些？');await w.get('.send-action').trigger('click');await flushPromises();
   const history=w.get('.approved-conversation-history');
   expect(history.find('[aria-label="当前项目资料与测算"]').exists()).toBe(true);
   expect(history.get('[data-ai-saved-result]').text()).toContain('−4.20%');
   const last=history.findAll('li').at(-1)!;
   expect(last.get('.chat-user').text()).toContain('推荐档位有哪些');
   expect(last.get('.chat-assistant [data-ai-project-answer]').text()).toContain('25 kW');
   const sectionButtons=last.findAll('[data-ai-project-answer] [data-ai-preview-section]');
   expect(sectionButtons.map(button=>button.text())).toEqual(['查看关键指标','查看测算参数假设','查看电量分析','查看资源与气候']);
   await last.get('[data-ai-project-answer] [data-ai-preview-section="model-assumptions"]').trigger('click');
   expect(openAssistantSection).toHaveBeenCalledWith('model-assumptions');
   expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
   await w.get('textarea[aria-label="项目对话输入"]').setValue('业主的分成是多少？');
   await w.get('.send-action').trigger('click');await flushPromises();
   const ownerAnswer=history.findAll('li').at(-1)!.get('[data-ai-project-answer]');
   expect(ownerAnswer.text()).toContain('15%');
   expect(ownerAnswer.text()).toContain('新能源配套 · EMC 比例不适用');
   for(const text of ['IRR是多少？','资方口径']){
    await w.get('textarea[aria-label="项目对话输入"]').setValue(text);await w.get('.send-action').trigger('click');await flushPromises();
   }
   expect(turns.slice(-2).map(turn=>turn.message)).toEqual(['IRR是多少？','资方口径']);
   const replies=history.findAll('li').slice(-2);
   expect(replies[0]!.text()).toContain('要查资方口径还是市场口径');
   expect(replies[1]!.text()).toContain('−4.20%');
   for(const text of ['峰谷价差多少？','2026年10月']){
    await w.get('textarea[aria-label="项目对话输入"]').setValue(text);await w.get('.send-action').trigger('click');await flushPromises();
   }
   expect(history.findAll('li').at(-2)!.text()).toContain('想查哪一年、哪个月');
   expect(history.findAll('li').at(-1)!.text()).toContain('0.5948 元/kWh');
   expect(api.invoke.mock.calls.slice(before).filter(([cmd])=>cmd==='ask_home_ai')).toHaveLength(0);
  }finally{w.unmount();}
 });
});

it.each([
 ['广东东莞',null],
 ['公司在深圳，项目在东莞长安镇','东莞长安镇'],
 ['长安镇',undefined],
])('uses the project city in the PV trial follow-up: %s',async(reply,projectAddress)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.trialRegions.mockResolvedValue({regions:[
  {level:'PROVINCE',displayName:'广东省',regionObjectId:'province',parentRegionObjectId:null},
  {level:'CITY',displayName:'深圳市',regionObjectId:'shenzhen',parentRegionObjectId:'province'},
  {level:'CITY',displayName:'东莞市',regionObjectId:'city',parentRegionObjectId:'province'},
 ]});
 const turns:{id:number;message:string;assistant?:{kind:string;text:string;citations:unknown[]}}[]=[];
 const commands:string[]=[];
 try{
  await api.invoke.withImplementation(async(command,args)=>{
   commands.push(command);
   if(command==='product_account_status')return {epoch:0,user:null,connected:false};
   if(command==='read_home_conversation')return [...turns];
   if(command==='append_home_conversation'){
    turns.push({id:turns.length+1,message:args!.message!,assistant:{kind:'ANSWER',text:args!.localAnswer!,citations:[]}});
    return [...turns];
   }
   throw Error('UNAVAILABLE');
  },async()=>{
   const w=mount(App,{global:{stubs:{CouplingWorkspace:{name:'CouplingWorkspace',props:{trialInput:Object,intakeModels:Boolean,newlyCreated:Boolean},methods:{assistantStatus:()=>null,prepareAssistantRecommendations:()=>undefined},template:'<section data-trial-host />'}}}});
   try{
    await flushPromises();
    const first=w.get('textarea[aria-label="项目目标"]');
    await first.setValue('每月 15 万度，能装多大光伏？');
    await first.trigger('keydown',{key:'Enter'});await flushPromises();
    await confirmNewMaterial(w);
     expect(w.text()).toContain('项目省、市／区');
    expect(w.findComponent({name:'CouplingWorkspace'}).exists()).toBe(false);
    const follow=w.get('textarea[aria-label="对话输入"]');
    await follow.setValue(reply);
    await follow.trigger('keydown',{key:'Enter'});await flushPromises();
    const tool=w.findComponent({name:'CouplingWorkspace'});
    if(projectAddress===undefined){
     expect(tool.exists()).toBe(false);
     expect(w.findAll('.chat-assistant').at(-1)?.text()).toContain('项目在哪个省、市');
    }else{
     expect(tool.props('trialInput')).toEqual({
      countryCode:'CN',location:{provinceObjectId:'province',cityObjectId:'city',countyObjectId:null},locationLabel:'东莞市',models:['PV'],energy:{period:'MONTHLY',kwh:'150000'},
      ...(projectAddress ? {projectAddress} : {}),
     });
    }
    if(projectAddress!==undefined){
      expect(tool.props('newlyCreated')).toBe(true);
      expect(tool.props('intakeModels')).toBe(false);
      expect(w.get('[data-option=CREATE]').text()).toContain('按默认推荐容量创建项目');
      await follow.setValue('每月30万度，想装光伏和储能');
      await follow.trigger('keydown',{key:'Enter'});await flushPromises();await confirmNewMaterial(w);
      expect(w.findComponent({name:'CouplingWorkspace'}).exists()).toBe(false);
      expect(w.find('[data-option=CREATE]').exists()).toBe(false);
      expect(w.get('[data-pv-intake-card]').text()).toContain('300000');
     }
     expect(commands).not.toContain('ask_home_ai');
    expect(api.create).not.toHaveBeenCalled();
   }finally{w.unmount();}
  });
 }finally{api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});

it.each([[false,false],[true,false],[true,true]])('creates from real headers and retains the same candidate after failed open: sourceProject=%s interrupted=%s',async(sourceProject,interrupted)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);const oldProject={projectId:'A',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-01',displayName:'合成A'};api.summaryRows=sourceProject?[oldProject]:[];
 api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'c',parentRegionObjectId:'p'}]});
 const project={projectId:'intake-created',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成验收'};
 const content={...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:structuredClone(cases.cases[0]!.value)} as any;
 let revision=1,failOpen=sourceProject;
 intakePort.value={open:vi.fn(async()=>{if(failOpen){failOpen=false;throw Error('PROJECT_OPEN_FAILED');}return {draft:{projectId:project.projectId,revision,savedAt:'2026-12-02',content},archive:null,archiveSha256:null};}),save:vi.fn(async(_id:any,expected:any,next:any)=>{expect(expected).toBe(1);Object.assign(content,next);revision=2;return {projectId:project.projectId,draftRevision:2,savedAt:'2026-12-02',projectVersionId:null,archiveSha256:null};}),cancel:vi.fn()};
 const state=ref<ProjectAiState>({name:'合成验收',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,issues:[],ready:true,status:'',capacityGroups:[{model:'PV',selected:'MAX',options:[{value:'MAX',label:'原目录推荐',available:true}]}],result:null});
 const assemble=vi.fn(()=>true),draft={name:'合成验收',country:'CN',workspace:{...structuredClone(cases.cases[0]!.value),input:{...structuredClone(cases.cases[0]!.value!.input),models:['PV']}}};
 const temp={name:'CouplingWorkspace',props:['trialInput','intakeModels'],methods:{assistantStatus:()=>state.value,prepareAssistantRecommendations:()=>undefined,prepareIntakeProject:()=>draft},template:'<section />'};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state.value,assistantReview:assemble}};
 try{await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{await api.create.withImplementation(async()=>{api.summaryRows=[oldProject,project];return {projectId:project.projectId,projectKind:project.projectKind,createdAt:project.createdAt};},async()=>{
  const w=mount(App,{global:{stubs:{CouplingWorkspace:temp,ProjectWorkspace:child}}});
  try{
   await flushPromises();if(sourceProject){await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();}
   await w.get(sourceProject?'.approved-composer textarea':'textarea[aria-label="项目目标"]').setValue((sourceProject?'另一个项目，':'')+'广东东莞市，每月15万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();
   await confirmNewMaterial(w);
   expect(api.create).not.toHaveBeenCalled();expect(assemble).not.toHaveBeenCalled();
   await w.get('[data-option=CREATE]').trigger('click');await flushPromises();expect(api.create).not.toHaveBeenCalled();
   const confirm=w.get('[data-pv-intake-card] form');await confirm.trigger('submit');await confirm.trigger('submit');await flushPromises();
   if(sourceProject){expect(w.find('[data-pv-intake-card]').exists()).toBe(true);expect(assemble).not.toHaveBeenCalled();expect(w.text()).toContain('尚未确认');if(interrupted){await w.get('.approved-composer textarea').setValue('另一个项目，每月16万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();await w.get('[aria-label="资料归属确认"] [data-card-cancel]').trigger('click');await flushPromises();}await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();}
   expect(api.create).toHaveBeenCalledTimes(sourceProject?2:1);expect(new Set(api.create.mock.calls.map(call=>call[1]?.operationId)).size).toBe(1);expect(intakePort.value.save).toHaveBeenCalledTimes(1);
   expect(assemble).toHaveBeenCalledExactlyOnceWith(2);
   state.value={...state.value};await flushPromises();expect(assemble).toHaveBeenCalledTimes(1);
  }finally{w.unmount();}
 });});}finally{intakePort.value=null;api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});


it.each(['POLICY','CREATE'] as const)('rejects a late independent creation after a manual project switch at %s',async(stage)=>{
 const sourceProject=true;let release!:(value?:any)=>void;const hold=new Promise<any>(resolve=>{release=resolve;});if(stage==='POLICY')api.policyWait=hold;
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);const oldProject={projectId:'A',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-01',displayName:'合成A'};const otherProject={...oldProject,projectId:'B',displayName:'合成B'};api.summaryRows=[oldProject,otherProject];
 api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'c',parentRegionObjectId:'p'}]});
 const project={projectId:'intake-created',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成验收'};
 const content={...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:structuredClone(cases.cases[0]!.value)} as any;
 let revision=1,failOpen=false;
 intakePort.value={open:vi.fn(async()=>{if(failOpen){failOpen=false;throw Error('PROJECT_OPEN_FAILED');}return {draft:{projectId:project.projectId,revision,savedAt:'2026-12-02',content},archive:null,archiveSha256:null};}),save:vi.fn(async(_id:any,expected:any,next:any)=>{expect(expected).toBe(1);Object.assign(content,next);revision=2;return {projectId:project.projectId,draftRevision:2,savedAt:'2026-12-02',projectVersionId:null,archiveSha256:null};}),cancel:vi.fn()};
 const state=ref<ProjectAiState>({name:'合成验收',projectType:'工商业',regions:['广东省','东莞市'],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,issues:[],ready:true,status:'',capacityGroups:[{model:'PV',selected:'MAX',options:[{value:'MAX',label:'原目录推荐',available:true}]}],result:null});
 const assemble=vi.fn(()=>true),draft={name:'合成验收',country:'CN',workspace:{...structuredClone(cases.cases[0]!.value),input:{...structuredClone(cases.cases[0]!.value!.input),models:['PV']}}};
 const temp={name:'CouplingWorkspace',props:['trialInput','intakeModels'],methods:{assistantStatus:()=>state.value,prepareAssistantRecommendations:()=>undefined,prepareIntakeProject:()=>draft},template:'<section />'};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state.value,assistantReview:assemble}};
 try{await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{await api.create.withImplementation(async()=>{if(stage==='CREATE')await hold;api.summaryRows=[oldProject,otherProject,project];return {projectId:project.projectId,projectKind:project.projectKind,createdAt:project.createdAt};},async()=>{
  const w=mount(App,{global:{stubs:{CouplingWorkspace:temp,ProjectWorkspace:child}}});
  try{
   await flushPromises();if(sourceProject){await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();}
   await w.get(sourceProject?'.approved-composer textarea':'textarea[aria-label="项目目标"]').setValue((sourceProject?'另一个项目，':'')+'广东东莞市，每月15万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();
   await confirmNewMaterial(w);
   expect(api.create).not.toHaveBeenCalled();expect(assemble).not.toHaveBeenCalled();
   await w.get('[data-option=CREATE]').trigger('click');await flushPromises();expect(api.create).not.toHaveBeenCalled();
   await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();
   expect(api.create).toHaveBeenCalledTimes(stage==='POLICY'?0:1);
   // Model a previously queued navigation event; the rendered sidebar is disabled during creation.
   w.findComponent({name:'AppShell'}).vm.$emit('open-project','B');await flushPromises();
   expect(w.findComponent(child).props('projectId')).toBe('B');
   release();await flushPromises();
   expect(w.findComponent(child).props('projectId')).toBe('B');
   expect(api.create).toHaveBeenCalledTimes(stage==='POLICY'?0:1);
   expect(intakePort.value.open).not.toHaveBeenCalled();expect(intakePort.value.save).not.toHaveBeenCalled();expect(assemble).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });});}finally{intakePort.value=null;api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});


it.each([false,true])('routes A material to selected B through an independent context=%s and requires the original difference confirmation',async(independent)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 const rows=['A','B','C'].map(id=>({projectId:id,projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',savedAt:'2026-12-02',displayName:id==='A'?'合成项目A':'同名合成企业',summary:{region:'广东东莞'},materialHints:{address:id==='A'?'东莞长安合成路1号':'东莞南城合成路2号',meterName:'合成',meterNumber:id+'8023',revision:2}}));api.summaryRows=rows;
 const make=(name:string):ProjectAiState=>({name,projectType:'工商业',regions:['广东东莞'],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,meterNumber:'8023',busy:false,issues:[],ready:true,status:'',result:{version:name+'-saved',metrics:[['指标','原保存值']]}});
 const states:Record<string,ReturnType<typeof ref<ProjectAiState|null>>>={A:ref(make('A')),B:ref(null),C:ref(make('C'))};
 const beforeA=JSON.stringify(states.A!.value),edits:{project:string;text:string}[]=[],applies:string[]=[];
 const change={key:'settings.monthlyReferenceEnergyKwh',label:'典型月用电量',before:'100000 kWh',after:'150000 kWh',value:'150000'};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState(this:any){return states[this.projectId]?.value??null;},assistantMeterState(this:any){return {points:[],scope:this.projectId,busy:!states[this.projectId]?.value};},assistantParameterEdit(this:any,text:string){edits.push({project:this.projectId,text});return {change};},async applyAssistantParameterEdit(this:any){applies.push(this.projectId);return true;}}};
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   if(independent){await w.get('textarea').setValue('另一个项目，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);}
   await w.get('.approved-composer textarea').setValue(independent?'另一个项目，每月15万度，想装光伏':'每月15万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();
   expect(edits).toEqual([]);expect(applies).toEqual([]);expect(api.create).not.toHaveBeenCalled();
   const owner=w.get('[aria-label="资料归属确认"]');await owner.get('input[value="EXISTING"]').setValue(true);await owner.get('input[data-field="search"]').setValue('东莞南城');
   expect(owner.findAll('[data-material-target]')).toHaveLength(2);await owner.get('[data-material-target="B"]').setValue(true);await owner.get('form').trigger('submit');await flushPromises();
   expect(w.findComponent(child).props('projectId')).toBe('B');expect(edits).toEqual([]);expect(applies).toEqual([]);
   states.B!.value=make('B');await flushPromises();expect(edits).toEqual([{project:'B',text:'典型月用电量改为150000 kWh'}]);expect(applies).toEqual([]);
   await w.get('[data-parameter-confirm] form').trigger('submit');await flushPromises();expect(applies).toEqual(['B']);
   expect(JSON.stringify(states.A!.value)).toBe(beforeA);expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});

it('discards cancelled independent B candidates and late directory reads before accepting a fresh C',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'A',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成A'}];
 const a=ref<ProjectAiState>({name:'合成A',projectType:'工商业',regions:['广东东莞'],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:9,meterNumber:'A8023',busy:false,issues:[],ready:true,status:'',result:{version:'A-saved',metrics:[]}}),before=JSON.stringify(a.value);
 let finish!:(value:any)=>void;const late=new Promise(resolve=>{finish=resolve;});const regions={regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:'东莞市',regionObjectId:'c',parentRegionObjectId:'p'}]};api.trialRegions.mockReturnValueOnce(late).mockResolvedValue(regions);
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>a.value,assistantMeterState:()=>({points:[],scope:'A',busy:false})}};
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child,CouplingWorkspace:true}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('另一个项目，广东东莞，每月15万度，想装光伏和储能');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);
   expect(w.get('[aria-label="独立新项目资料区"]').text()).toContain('合成A');
   await w.get('[aria-label="独立新项目资料区"] button').trigger('click');await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('另一个项目，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);
   finish(regions);await flushPromises();
   expect(w.get('[data-pv-intake-card]').text()).not.toContain('150000');expect(w.get('[data-pv-intake-card]').find('input[data-field="energy"]').exists()).toBe(true);
   expect(JSON.stringify(a.value)).toBe(before);expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');
});


it('reopens the same once-created attachment project after an open failure and hides the remaining independent attachments',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const project={projectId:'material-created',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成附件验收'};
 const meter={key:'synthetic',number:'SYN-8023',suffix:'8023',customerName:'合成企业',months:[{month:'2025-06',totalKwh:'1000',bandKwh:[null,'400','300','300',null],bandPrices:[null,'1','0.6','0.3',null],sources:[]}]};
 const data={pdfFiles:1,duplicates:0,unreadablePdfs:0,meters:[meter],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>null,assistantMeterState:()=>null}};
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='inspect_desktop_bill_archives')return data;
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{await api.create.withImplementation(async()=>project,async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('textarea').setValue('另一个项目，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);
   const chat=()=>w.findComponent({name:'AiConversationWorkspace'});
   for(const name of ['合成资料一.pdf','合成资料二.pdf']){
    const file=new File(['synthetic'],name,{type:'application/pdf'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new ArrayBuffer(8)});
    chat().vm.$emit('inspectArchives',[file],()=>{});await flushPromises();
    await vi.waitFor(()=>expect((chat().props('billZipItems') as any[]).at(-1)?.phase).toBe('ready'));
   }
   const items=chat().props('billZipItems') as any[];expect(items).toHaveLength(2);expect(items[0].phase).toBe('ready');
   const confirmation={meter,year:'2025',settings:{name:'合成附件验收',models:['PV'],locationText:'广东东莞',transformerKva:'500'}};
   // The first refresh deliberately omits the newly-created ID: opening fails.
   chat().vm.$emit('confirmBillZip',items[0].id,confirmation);await flushPromises();
   expect(api.create).toHaveBeenCalledTimes(1);expect(chat().props('billZipItems')).toHaveLength(2);
   api.summaryRows=[project];
   chat().vm.$emit('confirmBillZip',items[0].id,confirmation);await flushPromises();
   expect(api.create).toHaveBeenCalledTimes(1);expect(w.findComponent(child).props('projectId')).toBe(project.projectId);
   expect((chat().props('billZipItems') as any[]).some(item=>item.id===items[1].id)).toBe(false);
   w.findComponent({name:'AppShell'}).vm.$emit('navigate','ai-chat');await flushPromises();
   expect(chat().props('billZipItems')).toHaveLength(0);
   chat().vm.$emit('confirmBillZip',items[1].id,confirmation);await flushPromises();expect(api.create).toHaveBeenCalledTimes(1);
  }finally{w.unmount();}
 });});
});


it('keeps an invalid structured city answer in its card without using the paid conversation fallback',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const calls:string[]=[];
 await api.invoke.withImplementation(async(command,args)=>{
  calls.push(command);if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();await w.get('textarea').setValue('每月15万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();await confirmNewMaterial(w);
   const card=w.get('[data-pv-intake-card]');await card.get('input[data-field="address"]').setValue('unmatched-address');await card.get('form').trigger('submit');await flushPromises();
   expect(w.get('[data-pv-intake-card]').text()).toContain('150000');
   expect((w.get('[data-pv-intake-card] input[data-field="address"]').element as HTMLInputElement).value).toBe('unmatched-address');
   expect(calls).not.toContain('ask_home_ai');expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});


it.each(['DURING_APPEND','AFTER_CARD','AFTER_CARD_NAVIGATION'])('retains scoped material for explicit retry when the native draft changes %s',async(timing)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=['A','B','C'].map(id=>({projectId:id,projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成'+id}));
 const make=(revision:number):ProjectAiState=>({name:'合成',projectType:'工商业',regions:[],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision,busy:false,issues:[],ready:true,status:'',result:null});
 const a=ref(make(2)),b=ref(make(2)),beforeA=JSON.stringify(a.value),apply=vi.fn(async()=>true);
 const change={key:'settings.monthlyReferenceEnergyKwh',label:'典型月用电量',before:'100000 kWh',after:'160000 kWh',value:'160000'};
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState(this:any){return this.projectId==='A'?a.value:b.value;},assistantMeterState(this:any){return {points:[],scope:this.projectId,busy:false};},assistantParameterEdit:()=>({change}),applyAssistantParameterEdit:apply}};
 let release!:()=>void,hold=timing==='DURING_APPEND';const delayed=new Promise<void>(resolve=>release=resolve);
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation'){if(hold)await delayed;return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];}throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   await w.get('.approved-composer textarea').setValue('每月16万度，想装光伏');await w.get('.send-action').trigger('click');await flushPromises();
   const selectB=async()=>{const owner=w.get('[aria-label="资料归属确认"]');if(w.findComponent(child).props('projectId')==='B')await owner.get('input[value="CURRENT"]').setValue(true);else{await owner.get('input[value="EXISTING"]').setValue(true);await owner.get('[data-material-target="B"]').setValue(true);}await owner.get('form').trigger('submit');await flushPromises();};
   await selectB();if(timing!=='DURING_APPEND')expect(w.find('[data-parameter-confirm]').exists()).toBe(true);
   b.value=make(3);hold=false;release();await flushPromises();
   expect(w.find('[data-parameter-confirm]').exists()).toBe(false);expect(apply).not.toHaveBeenCalled();
   const retained=w.get('[aria-label="已确认归属的资料"]');expect(retained.text()).toContain('每月16万度');
   if(timing==='AFTER_CARD_NAVIGATION'){
    const oldId=w.findComponent({name:'AiConversationWorkspace'}).props('queuedMaterial').id;
    w.findComponent({name:'AppShell'}).vm.$emit('open-project','C');await flushPromises();
    expect(w.find('[aria-label="已确认归属的资料"]').exists()).toBe(false);
    w.findComponent({name:'AiConversationWorkspace'}).vm.$emit('retryMaterial',oldId);await flushPromises();
    expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);expect(w.findComponent(child).props('projectId')).toBe('C');
    expect(apply).not.toHaveBeenCalled();expect(api.create).not.toHaveBeenCalled();expect(JSON.stringify(a.value)).toBe(beforeA);return;
   }

   await retained.get('[data-option="RETRY"]').trigger('click');await flushPromises();await selectB();
   await w.get('[data-parameter-confirm] form').trigger('submit');await flushPromises();expect(apply).toHaveBeenCalledOnce();
   expect(JSON.stringify(a.value)).toBe(beforeA);expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();release();}
 });
});


it.each([
 '只按知识库回答：储能初测需要哪些参数？',
 '只按知识库回答：工厂用电 100 MWh，光伏发电 40 MWh，其中厂内用了 30 MWh，消纳率和覆盖全厂用电的比例分别是多少？',
 '仅根据知识库回答：假设每月15万度，想装光伏，先解释消纳率，不要建立项目。',
])('routes an explicit knowledge-only question to the answer path without project material actions: %s',async question=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 api.create.mockClear();api.save.mockClear();const actions:string[]=[];const turns:{id:number;message:string}[]=[];
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){expect(args.localAnswer).toBeUndefined();turns.push({id:turns.length+1,message:args.message});return [...turns];}
  if(command==='ask_home_ai'){expect((args as any).questionOnly).toBe(true);expect((args as any).storageAssessment).toBeUndefined();actions.push(command);return {kind:'CREATE_PROJECT',text:'合成模型错误动作',citations:[]};}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace}}});
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(question);await w.get('.send-action').trigger('click');await flushPromises();
   expect(w.findComponent({name:'AiMaterialOwnershipCard'}).exists()).toBe(false);
   expect(w.find('[data-pv-intake-card]').exists()).toBe(false);
   expect(w.find('[data-ai-create-project]').exists()).toBe(false);expect(w.text()).toContain('当前知识库没有足够依据回答这个问题。');
   expect(actions).toEqual(['ask_home_ai']);expect(turns).toEqual([{id:1,message:question}]);
   expect(api.create).not.toHaveBeenCalled();expect(api.save).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});


it('keeps an opened project unchanged when a knowledge-only question contains storage assessment words',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'known-qa',projectKind:'SINGLE_ENTERPRISE',createdAt:'2026-12-03',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成知识只读项目'}];
 const original={projectId:'known-qa',revision:4,savedAt:'2026-12-03',content:asDraftContentV4(emptyDraftContentV1())};
 const before=JSON.stringify(original);const turns:{id:number;message:string}[]=[];const requests:any[]=[];
 const edits=vi.fn();const child={...workspace,methods:{...workspace.methods,canLeave:()=>true,assistantParameterEdit:edits,assistantState:()=>null}};
 await api.open.withImplementation(async()=>original,async()=>api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){expect(args.localAnswer).toBeUndefined();turns.push({id:turns.length+1,message:args.message});return [...turns];}
  if(command==='ask_home_ai'){requests.push(args);return {kind:'CREATE_PROJECT',text:'合成错误动作',citations:[]};}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="known-qa"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   const writes=api.save.mock.calls.length,creates=api.create.mock.calls.length,changes=edits.mock.calls.length;
   await w.get('textarea[aria-label="项目对话输入"]').setValue('只按知识库回答：储能初测需要哪些参数？');await w.get('.send-action').trigger('click');await flushPromises();
   expect(requests).toHaveLength(1);expect(requests[0]).toMatchObject({projectId:'known-qa',questionOnly:true});expect(requests[0].storageAssessment).toBeUndefined();
   expect(w.findComponent({name:'AiMaterialOwnershipCard'}).exists()).toBe(false);expect(w.find('[data-ai-create-project]').exists()).toBe(false);
   expect(api.save.mock.calls.length).toBe(writes);expect(api.create.mock.calls.length).toBe(creates);expect(edits.mock.calls.length).toBe(changes);expect(JSON.stringify(original)).toBe(before);
  }finally{w.unmount();}
 }));
});

it('routes two deterministic knowledge source cards through the actual App knowledge navigation and back',async()=>{
 const {ratioAnswer,snapshot,units,ratio}=await import('../tests/replay/knowledge-fixtures');
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const question='只按知识库回答：两项比例？';const turns:any[]=[];
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [...turns];
  if(command==='append_home_conversation'&&args?.message){turns.push({id:1,message:args.message});return [...turns];}
  if(command==='ask_home_ai'){turns[0].assistant=structuredClone(ratioAnswer);return turns[0].assistant;}
  if(command==='read_platform_knowledge'||command==='read_public_platform_knowledge')return structuredClone(snapshot);
  throw Error('UNEXPECTED_KNOWLEDGE_REPLAY_COMMAND');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace}}});
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(question);await w.get('.send-action').trigger('click');await flushPromises();
   expect(w.findAll('[data-ai-knowledge-answer]')).toHaveLength(1);
   await w.findAll('.knowledge-answer-source')[1]!.get('button').trigger('click');await flushPromises();expect(w.get('.knowledge-reader h2').text()).toBe(units.title);
   w.findComponent({name:'AppShell'}).vm.$emit('navigate','start');await flushPromises();
   const reopen=w.findAll('button').find(b=>b.text()===question);expect(reopen).toBeTruthy();await reopen!.trigger('click');await flushPromises();
   expect(w.findAll('[data-ai-knowledge-answer]')).toHaveLength(1);await w.findAll('.knowledge-answer-source')[0]!.get('button').trigger('click');await flushPromises();expect(w.get('.knowledge-reader h2').text()).toBe(ratio.title);
   expect(turns).toHaveLength(1);
  }finally{w.unmount();}
 });
});

it('discards a delayed tariff response after GLOBAL to OEM to GLOBAL scope changes',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 const global={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']};
 const oem={...global,scopeType:'OEM',ownerOemId:'isolated-oem'};api.scopes=[global,oem];
 let finish!:(value:unknown)=>void;
 const delayed=new Promise(resolve=>{finish=resolve;});
 const navigation=(regions:unknown[])=>({packageId:'a'.repeat(64),formalRevision:1,sourceScope:global,response:{contractVersion:'2.0.0',countryCode:'CN',status:'RESOLVED',countries:[],regions}});
 api.tariffPort={readNavigation:async(_scope:unknown,month:string)=>month==='2026-10'?delayed:navigation([])};
 await api.invoke.withImplementation(async(command)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_desktop_ai_status')return {chat:true,image:false,pdf:false};
  if(command==='read_home_conversation')return [];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue('广东省2026年10月代理购电单价');await w.get('.send-action').trigger('click');await flushPromises();
   w.findComponent({name:'ProjectInfoDialog'}).vm.$emit('select-scope',JSON.stringify(oem));await flushPromises();
   finish(navigation([{regionObjectId:'gd',regionReleaseId:'gd-r',regionCode:'44',displayName:'广东省',level:'PROVINCE',parentRegionObjectId:null},{regionObjectId:'dg',regionReleaseId:'dg-r',regionCode:'dg',displayName:'东莞市',level:'CITY',parentRegionObjectId:'gd'}]));await flushPromises();
   expect(api.invoke.mock.calls.filter(([cmd])=>cmd==='append_home_conversation')).toHaveLength(0);
   expect(w.find('[data-tariff-question]').exists()).toBe(false);
  }finally{w.unmount();}
 });
});

it.each(['READY','READY_NEW','GUANGZHOU','GUANGZHOU_EXPLICIT','GUANGZHOU_PV_ONLY','CHARGING','WIND_CHARGING','AREA','TILT_THEN_AREA','HUIZHOU_REQUIRED','HUIZHOU_NO_TIER','HUIZHOU_TIER','HUIZHOU_TIER_GONE'] as const)('runs the explicit proposal once after only necessary answers: %s',async(path)=>{
 const charging=path==='CHARGING'||path==='WIND_CHARGING',wind=path==='WIND_CHARGING';
 const explicitNew=path==='READY_NEW',specified=path==='GUANGZHOU_EXPLICIT',natural=path==='GUANGZHOU'||specified||path==='GUANGZHOU_PV_ONLY',coupled=explicitNew||path==='GUANGZHOU'||specified||charging,ready=path==='READY'||explicitNew||natural||charging;
 const tierGone=path==='HUIZHOU_TIER_GONE',selectTier=path==='HUIZHOU_TIER'||tierGone,noTier=path==='HUIZHOU_NO_TIER'||tierGone,huizhou=path==='HUIZHOU_REQUIRED'||noTier||selectTier, bindsReceipt=ready||huizhou;
 const required=huizhou?'7488.29':'3000';
 const original=specified?'项目在广州市，年用电量300万，光伏容量500.1234kW，储能容量1200.5678kWh，做光伏配储项目':'项目在广州市，年用电量300万，做光伏配储项目'+(path==='GUANGZHOU_PV_ONLY'?'，先不配储':'');
 const city=huizhou?'惠州市':natural?'广州市':'东莞市';
 const areaConflict=!ready,needsTilt=path==='TILT_THEN_AREA';
 const sourceProject=false;
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);const oldProject={projectId:'A',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-01',displayName:'合成A'};api.summaryRows=sourceProject?[oldProject]:[];
 api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'p',parentRegionObjectId:null},{level:'CITY',displayName:city,regionObjectId:'c',parentRegionObjectId:'p'}]});
 const project={projectId:'intake-created',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成验收'};
 const content={...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:structuredClone(cases.cases[0]!.value)} as any;
 let revision=1,failOpen=sourceProject;
 intakePort.value={open:vi.fn(async()=>{if(failOpen){failOpen=false;throw Error('PROJECT_OPEN_FAILED');}return {draft:{projectId:project.projectId,revision,savedAt:'2026-12-02',content},archive:null,archiveSha256:null};}),save:vi.fn(async(_id:any,expected:any,next:any)=>{expect(expected).toBe(1);Object.assign(content,next);revision=2;return {projectId:project.projectId,draftRevision:2,savedAt:'2026-12-02',projectVersionId:null,archiveSha256:null};}),cancel:vi.fn()};
 const state=ref<ProjectAiState & Pick<PvIntakeState,'preparedNonCapacityModels'>>({name:'合成验收',projectType:'工商业',regions:['广东省',city],models:['光伏'],transformerKva:'500',businessMonth:'2026-12',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,issues:[],ready:true,status:'',capacityGroups:[{model:'PV',selected:'MAX',options:[{value:'MAX',label:'原目录推荐',available:true}]}],result:null});
 if(coupled||huizhou)state.value={...state.value,models:['光伏','储能'],capacityGroups:[...state.value.capacityGroups!,{model:'STORAGE',selected:'2',options:[{value:'2',label:'储能推荐',available:true}]}]};
 if(charging)state.value={...state.value,models:wind?['风电','光伏','储能','充电桩']:['光伏','储能','充电桩'],preparedNonCapacityModels:['CHARGING'],capacityGroups:[...state.value.capacityGroups!.map(group=>group.model==='STORAGE'?{...group,options:[{value:'first-unavailable',label:'1.9次/日 · 暂不可用',available:false},...group.options]}:group),...(wind?[{model:'WIND' as const,selected:'C80',options:[{value:'C80',label:'原风电推荐',available:true}]}]:[])],...(wind?{requiredWindMechanism:{signature:'synthetic-missing',fields:[{key:'eligibleRatio',label:'机制上网比例',unit:'%',kind:'ratio' as const},{key:'executionYears',label:'机制执行年限',unit:'年',kind:'integer' as const}]}}:{})};
 if(areaConflict)state.value={...state.value,...(needsTilt?{requiredPvTilt:true}:{}),capacityGroups:[{model:'PV',selected:'MAX',availableAreaM2:'1000',options:[
  {value:'MAX',label:'原目录推荐',available:true,fitsAvailableArea:false,requiredAreaM2:required},
  ...(selectTier?[{value:'C70',label:'70%消纳',available:true,consumptionTarget:'0.7',installedCapacityKw:'1900',fitsAvailableArea:false,requiredAreaM2:'9000'}]:[]),
  {value:'AREA',label:'现有面积推荐',available:true,fitsAvailableArea:true},
 ]},...(needsTilt||huizhou?[{model:'STORAGE' as const,selected:'2',options:[{value:'2',label:'储能推荐',available:true}]}]:[])]};
 let finishArea:()=>void=()=>{};
 const updateArea=vi.fn(async()=>{state.value={...state.value,capacityGroups:[{...state.value.capacityGroups![0]!,selected:huizhou?'MAX':'AREA',...(huizhou?{availableAreaM2:required}:{}),...(selectTier?{options:state.value.capacityGroups![0]!.options.map(option=>({...option,fitsAvailableArea:true,...(tierGone&&option.value==='C70'?{available:false}:{})}))}:{}),...(noTier&&!tierGone?{options:state.value.capacityGroups![0]!.options.map(option=>option.value==='AREA'?{...option,available:false}:option)}:{})},...state.value.capacityGroups!.slice(1)]};
  await new Promise<void>(resolve=>{finishArea=resolve;});return true;});
 const assemble=vi.fn(()=>true),openProposal=vi.fn(),draft={name:'合成验收',country:'CN',workspace:{...structuredClone(cases.cases[0]!.value),input:{...structuredClone(cases.cases[0]!.value!.input),models:coupled||huizhou?['PV','STORAGE']:['PV']}}};
 const temp={name:'CouplingWorkspace',props:['trialInput','intakeModels'],methods:{assistantStatus:()=>state.value,prepareAssistantRecommendations:()=>undefined,updateIntakeArea:updateArea,completeIntakeInputs(tilt:string){
  expect(tilt).toBe('0');state.value={...state.value,requiredPvTilt:false} as ProjectAiState;return true;
 },prepareIntakeProject(this:{trialInput:PvTrialInput},choices:{PV?:string},manual:Partial<Record<'PV'|'STORAGE',string>>){
  if(specified){expect(this.trialInput.settings?.modelInputs).toMatchObject({PV:{capacityKw:'500.1234'},STORAGE:{capacityKwh:'1200.5678'}});expect(manual).toEqual({PV:'500.1234',STORAGE:'1200.5678'});}
  expect(choices).toEqual(selectTier?{PV:'C70'}:areaConflict?{PV:'AREA'}:{});
  expect(this.trialInput.locationLabel).toBe(city);if(charging)expect(this.trialInput).toMatchObject({models:wind?['WIND','PV','STORAGE','CHARGING']:['PV','STORAGE','CHARGING'],settings:{modelInputs:{CHARGING:{count:2}}}});if(natural)expect(this.trialInput).toMatchObject({models:coupled||huizhou?['PV','STORAGE']:['PV'],energy:{period:'ANNUAL',kwh:'3000000'}});expect(this.trialInput.settings?.name).toBeUndefined();
  const {projectName}=trialCommon({...draft.workspace.input.common,projectName:draft.name,countryCode:draft.country} as CouplingCommon,this.trialInput);
  return {...draft,name:projectName,workspace:{...draft.workspace,input:{...draft.workspace.input,models:wind?['WIND','PV','STORAGE','CHARGING']:charging?['PV','STORAGE','CHARGING']:draft.workspace.input.models}}};
 }},template:'<section />'};
 const saved=ref<{projectId:string;proposalId:string;name:string}|null>(null);
 const turns:any[]=explicitNew?[{id:1,message:'历史其他项目',assistant:{kind:'LOCAL_WORKFLOW',text:'这是另一条记录',citations:[]}}]:[];
 const expectedTurnId=explicitNew?2:1;
 const associate=vi.fn();
 const child={...workspace,props:[...workspace.props,'proposalEntry'],methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state.value,assistantReview:assemble,prepareAssistantH5:openProposal,
  assistantH5State:()=>null,readSavedDailyTrialProposal:(version:string)=>version==='first-saved-version'?saved.value:null}};
 try{await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return (args as any)?.projectId?[]:[...turns];
  if(command==='append_home_conversation'){
   const assistant={kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[],confirmationCard:(args as any)?.localConfirmation,
    ...(bindsReceipt&&(args as any)?.localTrialProposal?{dailyTrialPending:true}:{})};
   turns.push({id:turns.length+1,message:args?.message,assistant});return [...turns];
  }
  if(command==='save_daily_storage_receipt'){
   associate(args);const assistant={kind:'LOCAL_WORKFLOW',text:'已保存初测方案。',citations:[],dailyTrialReceipt:saved.value};
   turns[expectedTurnId-1]={...turns[expectedTurnId-1],assistant};return assistant;
  }
  throw Error('UNAVAILABLE');
 },async()=>{await api.create.withImplementation(async()=>{api.summaryRows=[oldProject,project];return {projectId:project.projectId,projectKind:project.projectKind,createdAt:project.createdAt};},async()=>{
  const w=mount(App,{global:{stubs:{CouplingWorkspace:temp,ProjectWorkspace:child}}});
  try{
   await flushPromises();if(sourceProject){await w.get('[data-sidebar-project="A"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();}
   await w.get('textarea[aria-label="项目目标"]').setValue(charging?'新建'+(wind?'风光储充':'光储充')+'项目，项目在广东东莞市，每月用电15万度，充电设备2台，出方案':huizhou?'项目在惠州市，年用电量420万，做光伏配储项目':natural?original:explicitNew?'项目在广东东莞市，每月用电15万度，可用屋顶面积10000平方米，倾角0度，新建光储项目，按默认推荐容量输出方案。':needsTilt?'项目在广东东莞市，每月用电15万度，出光储方案':'项目在广东东莞市，每月15万度，出光伏方案');
   await w.get('.send-action').trigger('click');await flushPromises();
   if(needsTilt){
    await w.get('[data-field="pvTiltDeg"]').setValue('0');await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();
   }
   if(areaConflict){
    expect(w.text()).toContain('面积需要核对');
    if(selectTier)await w.get('[data-pv-area-tier]').setValue('C70');
    await w.get(huizhou?'input[value="REQUIRED"]':'input[value="KEEP"]').setValue(true);
    await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();
    try{expect(updateArea).toHaveBeenCalledExactlyOnceWith(selectTier?'9000':huizhou?required:'1000');expect(api.create).not.toHaveBeenCalled();}
    finally{finishArea();}
    await flushPromises();
   }
   if(wind){expect(w.findAll('[data-ai-question-card]')).toHaveLength(1);expect(w.get('[data-ai-question-card]').text()).toContain('补充风电机制参数');}
   else expect(w.find('[data-ai-question-card]').exists()).toBe(false);
   expect(w.find('[data-ai-confirm-run]').exists()).toBe(false);
   if(charging){expect(w.find('[data-option=CREATE]').exists()).toBe(false);expect(w.text()).not.toContain('核对推荐容量与假设');}
   if(noTier){
    expect(w.get('[data-pv-intake-card]').text()).toContain('已保留确认的可用面积');
    expect(w.get('[data-retry-proposal]').text()).toBe('重试生成方案');
    expect(w.get('[data-pv-intake-card]').text()).not.toContain('正在准备测算和方案');
    expect(api.create).not.toHaveBeenCalled();expect(assemble).not.toHaveBeenCalled();
    expect(turns.filter(t=>t.message.startsWith('项目在惠州市'))).toHaveLength(1);
    return;
   }
   if(bindsReceipt)await vi.waitFor(()=>expect(assemble,w.get('main').text()+JSON.stringify(api.create.mock.calls)).toHaveBeenCalledTimes(1));
   expect(w.get('[data-ai-auto-proposal-status]').text()).toContain('无需再次确认');
   expect(api.create).toHaveBeenCalledTimes(1);expect(intakePort.value.save).toHaveBeenCalledTimes(1);
   expect(content.projectName).toBe(huizhou?'惠州市 · 年用电420万度':natural?'广州市 · 年用电300万度':'东莞市 · 月用电15万度');
   if(natural){
    expect(w.findAll('[data-confirmed-card]')).toHaveLength(0);
    expect(turns.map(t=>t.message)).toEqual([original]);
    expect(content.couplingWorkspace.input.models).toEqual(coupled?['PV','STORAGE']:['PV']);
   }
   expect(assemble).toHaveBeenCalledExactlyOnceWith(2);
   state.value={...state.value,result:{version:'first-saved-version',metrics:[]}};await flushPromises();
   expect(openProposal).toHaveBeenCalledExactlyOnceWith('first-saved-version');
   state.value={...state.value};await flushPromises();expect(assemble).toHaveBeenCalledTimes(1);
   if(selectTier&&!tierGone){
    state.value={...state.value,result:{version:'first-saved-version',metrics:[],installations:[{model:'PV',capacityKw:'1900',capacityKwh:null,unitInvestment:'2.25'}]}};await flushPromises();
    expect(w.get('[data-ai-installations]').text()).toContain('1,900.00');
    state.value={...state.value,result:{version:'first-saved-version',metrics:[],installations:[{model:'PV',capacityKw:'9999',capacityKwh:null,unitInvestment:'9.99'}]}};await flushPromises();
    expect(w.get('[data-ai-installations]').text()).toContain('1,900.00');expect(w.get('[data-ai-installations]').text()).not.toContain('9,999');
   }
   if(bindsReceipt){
    expect(associate).not.toHaveBeenCalled();
    const hash=createHash('sha256').update(JSON.stringify({intent:'DAILY_TRIAL',owner:'LOCAL',turnId:expectedTurnId})).digest('hex');
    expect(api.create.mock.calls[0]?.[1]?.operationId).toBe(`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`);
    saved.value={projectId:'intake-created',proposalId:'exact-first-h5',name:'合成项目'};
    await flushPromises();expect(associate).toHaveBeenCalledExactlyOnceWith({...saved.value,turnId:expectedTurnId,accountEpoch:0,trial:true});
    if(explicitNew)expect(turns[0].assistant.text).toBe('这是另一条记录');
    const reopened=mount(App,{global:{stubs:{CouplingWorkspace:temp,ProjectWorkspace:child}}});
    try{
     await flushPromises();await reopened.get('[data-daily-conversation]').trigger('click');await flushPromises();
     const actions=reopened.get('[data-ai-daily-storage-result]');
     expect(actions.text()).toContain('已保存初测方案');
     expect(reopened.text()).not.toContain('正在准备测算');
     await actions.get('button').trigger('click');await flushPromises();
     expect(reopened.findComponent(child).props('proposalEntry')).toMatchObject({proposalId:'exact-first-h5'});
     expect(api.create).toHaveBeenCalledTimes(1);expect(assemble).toHaveBeenCalledTimes(1);expect(associate).toHaveBeenCalledTimes(1);
    }finally{reopened.unmount();}
   }
  }finally{w.unmount();}
 });});}finally{intakePort.value=null;api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
});

it('restores a saved H5 thumbnail in the current meter without requesting a new simulation',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'h5-reopen',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成方案'}];
 const state={name:'合成方案',projectType:'工商业',regions:[],models:['光伏'],transformerKva:null,businessMonth:'2026-12',
  loadOrigin:'IMPORTED',billMonths:[],defaultValues:[],revision:3,busy:false,issues:[],ready:true,status:'',
  result:{version:'restored-version',metrics:[]}} as ProjectAiState;
 const preview=ref<null|{html:string;error:string;message:string;canExport:boolean}>(null),run=vi.fn();
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state,
  assistantReview:run,assistantH5State:()=>preview.value}};
 await api.invoke.withImplementation(async command=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();await w.get('[data-sidebar-project="h5-reopen"]').trigger('click');await flushPromises();
   await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   expect(w.find('iframe[title="H5 缩略预览"]').exists()).toBe(false);
   preview.value={html:'<h1>已存原方案</h1>',error:'',message:'',canExport:true};await flushPromises();
   expect(w.get('iframe[title="H5 缩略预览"]').attributes('srcdoc')).toContain('已存原方案');
   expect(run).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});

it('does not run a project simulation when AI is on the financial meter total',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'meter-finance',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',createdAt:'2026-12-02',displayName:'合成多表'}];
 const run=vi.fn(),calls:string[]=[];
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>null,
  assistantMeterState:()=>({points:[{workspaceId:'meter-finance',ordinal:1,number:'METER-A'},{workspaceId:'meter-b',ordinal:2,number:'METER-B'}],scope:'TOTAL',busy:false}),
  assistantReview:run}};
 await api.invoke.withImplementation(async(command,args)=>{
  calls.push(command);
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});try{
   await flushPromises();await w.get('[data-sidebar-project="meter-finance"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('出光储方案');await w.get('.send-action').trigger('click');await flushPromises();
   expect(w.text()).toContain('计量点合计只汇总已保存的财务结果');
   expect(w.text()).not.toContain('全厂光储');
   expect(run).not.toHaveBeenCalled();expect(calls).not.toContain('ensure_project_factory_scope');
  }finally{w.unmount();}
 });
});

it('does not start any project flow for a complete explicit refusal',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const w=mount(App,{global:{stubs:{CouplingWorkspace:true,ProjectWorkspace:workspace}}});
 try{
  await flushPromises();
  await w.get('textarea[aria-label="项目目标"]').setValue('东莞工厂，每月15万度，不想做光储');
  await w.get('.send-action').trigger('click');await flushPromises();
  expect(w.find('[data-pv-intake-card]').exists()).toBe(false);
  expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
  expect(api.create).not.toHaveBeenCalled();expect(api.trialRegions).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('does not borrow a previous proposal intent for a hypothetical follow-up',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 api.create.mockClear();api.trialRegions.mockClear();
 const turns:any[]=[];
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation'){turns.push({id:turns.length+1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}});return turns;}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{CouplingWorkspace:true,ProjectWorkspace:workspace}}});
  try{
   await flushPromises();
   await w.get('textarea[aria-label="项目目标"]').setValue('出光伏方案');await w.get('.send-action').trigger('click');await flushPromises();
   expect(w.find('[data-pv-intake-card]').exists()).toBe(true);
   const earlierRegionReads=api.trialRegions.mock.calls.length;
   await w.get('.approved-composer textarea').setValue('如果项目在东莞，每月15万度，能装多大光伏');
   await w.get('.send-action').trigger('click');await flushPromises();
   expect(w.text()).toContain('这条按假设讨论');
   expect(w.find('[data-option=CREATE]').exists()).toBe(false);
   expect(api.create).not.toHaveBeenCalled();expect(api.trialRegions).toHaveBeenCalledTimes(earlierRegionReads);
   expect(turns).toHaveLength(1);
  }finally{w.unmount();}
 });
});

it('moves a sent home attachment into chat once and clears only the submitted text',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 let exchange:any;
 const objective='新建光储项目，项目名 合成附件，按推荐容量测算并输出方案';
 const meter={key:'synthetic',number:'SYN-8023',suffix:'8023',customerName:'合成企业',months:[{month:'2025-06',totalKwh:'1000',bandKwh:[],bandPrices:[],sources:[]}]};
 let releaseScan!:()=>void;const scan=new Promise<void>(resolve=>{releaseScan=resolve;});const calls:string[]=[];
 await api.invoke.withImplementation(async(command,args)=>{
  calls.push(command);
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation'){
   exchange=(args as any).localArchiveExchange;
   return [{id:1,message:objective},{id:2,message:'现在用这份已识别的资料新建光储项目，输出方案',assistant:{kind:'LOCAL_WORKFLOW',text:'已沿用这份资料',citations:[]}}];}
  if(command==='inspect_desktop_bill_archives'){
   await scan;
   return {pdfFiles:1,duplicates:0,unreadablePdfs:0,meters:[meter],
     usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App);
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(objective);
   const file=new File(['synthetic'],'合成资料.pdf',{type:'application/pdf'});
   Object.defineProperty(file,'arrayBuffer',{value:async()=>new ArrayBuffer(9)});
   const picker=w.get<HTMLInputElement>('input[type=file]');
   Object.defineProperty(picker.element,'files',{configurable:true,value:[file]});
   await picker.trigger('change');
   await w.get('.send-action').trigger('click');await flushPromises();
   // The conversation opens while the file is still being read.
   expect(w.get('[data-arriving-material]').text()).toContain('合成资料.pdf');
   expect((w.get('.send-action').element as HTMLButtonElement).disabled).toBe(true);
   await w.get('textarea[aria-label="对话输入"]').trigger('keydown',{key:'Enter'});releaseScan();
   await vi.waitFor(()=>expect(w.find('[data-arriving-material]').exists()).toBe(false));
   await vi.waitFor(()=>expect(w.findComponent({name:'AiConversationWorkspace'}).props('billZipItems')).toHaveLength(1));
   await flushPromises();
   const area=w.get<HTMLTextAreaElement>('textarea[aria-label="对话输入"]');
   expect(area.element.value).toBe('');
   expect((w.get('.send-action').element as HTMLButtonElement).disabled).toBe(true);
   const chat=w.findComponent({name:'AiConversationWorkspace'});
   expect(w.find('.approved-project-conversation.from-home-conversation').exists()).toBe(true);
   expect(chat.props('billZipItems')).toMatchObject([{objective,fileNames:['合成资料.pdf'],phase:'ready'}]);
   expect(calls.filter(x=>x==='inspect_desktop_bill_archives')).toHaveLength(1);
   expect(api.create).not.toHaveBeenCalled();
   await vi.waitFor(()=>expect((w.vm as any).materialQueue).toBeNull());
   const followup='现在用这份已识别的资料新建光储项目，输出方案';
   await vi.waitFor(()=>expect(area.element.disabled).toBe(false));
   await area.setValue(followup);
   expect((w.get('.send-action').element as HTMLButtonElement).disabled).toBe(false);
   await w.get('.send-action').trigger('click');await flushPromises();
   expect(exchange).toMatchObject({original:objective,id:expect.any(String)});
   for(const text of [objective,followup])expect(chat.text().split(text)).toHaveLength(2);
   expect(chat.text().indexOf(objective)).toBeLessThan(chat.text().indexOf(followup));
   expect(chat.props('billZipItems')).toMatchObject([{objective:followup,fileNames:['合成资料.pdf'],phase:'ready'}]);
   expect(area.element.value).toBe('');expect(calls.filter(x=>x==='inspect_desktop_bill_archives')).toHaveLength(1);
   expect(api.create).not.toHaveBeenCalled();
  }finally{releaseScan();w.unmount();}
 });
});

it('restores a private unsent desktop draft on plain reopen without sending it',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 const sends=vi.fn();const text='合成未发送第一行\n合成未发送第二行';
 await api.invoke.withImplementation(async(command)=>{
  if(command==='product_account_status')return {epoch:7,user:{userId:'synthetic-draft-owner',loginName:'fixture'},connected:true};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')sends();
  throw Error('UNAVAILABLE');
 },async()=>{
  let w=mount(App);
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(text);
   w.unmount();w=mount(App);await flushPromises();
   expect(w.get<HTMLTextAreaElement>('textarea[aria-label="项目目标"]').element.value).toBe(text);
   expect(sends).not.toHaveBeenCalled();
   await w.get('textarea[aria-label="项目目标"]').setValue('');
  }finally{w.unmount();}
 });
});

it('restores the current user’s project draft after a clean WebView restart, without sending',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'draft-reopen',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',displayName:'未发送草稿验收'}];
 const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null}};
 const writes=new Map<string,string>(),sends=vi.fn();
 const message='只保留在本机的第一行\n第二行未发送';
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:{userId:'native-draft-fixture',loginName:'fixture'},connected:true};
  if(command==='read_home_conversation')return [];
  if(command==='desktop_conversation_draft'){
   const a=args as unknown as {projectId?:string;ownerId:string;draft?:string};
   expect(a.ownerId).toBe('native-draft-fixture');
   const key=a.projectId??'home';
   if(a.draft!==undefined){writes.set(key,a.draft);return null;}
   return writes.get(key)??'';
  }
  if(command==='append_home_conversation')sends();
  throw Error('UNAVAILABLE');
 },async()=>{
  const open=async(w:ReturnType<typeof mount>)=>{
   await flushPromises();await w.get('[data-sidebar-project="draft-reopen"]').trigger('click');await flushPromises();
   await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   return w.get<HTMLTextAreaElement>('textarea[aria-label="项目对话输入"]');
  };
  let w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await (await open(w)).setValue(message);await flushPromises();
   expect(writes.get('draft-reopen')).toBe(message);
   w.unmount();localStorage.removeItem('yhc:desktop:unsent-chat:v1:'+JSON.stringify(['native-draft-fixture','draft-reopen']));
   w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
   expect((await open(w)).element.value).toBe(message);expect(sends).not.toHaveBeenCalled();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('');
   await flushPromises();expect(writes.get('draft-reopen')).toBe('');
  }finally{w.unmount();}
 });
});

it.each([false,true])('keeps the exact Zhongshan request and links the same saved storage project (receipt retries: %s)',async(receiptFails)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 const original='月用电20万，广东中山，做储能项目';
 const row={projectId:'zs-storage',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',createdAt:'2026-12-06',countryCode:'CN',displayName:'中山市 · 月用电20万度 · 储能'};
 api.summaryRows=[];
 api.trialRegions.mockResolvedValue({regions:[{level:'PROVINCE',displayName:'广东省',regionObjectId:'gd',parentRegionObjectId:null},{level:'CITY',displayName:'中山市',regionObjectId:'zs',parentRegionObjectId:'gd'}]});
 api.create.mockImplementation(async()=>{api.summaryRows=[row];return {projectId:row.projectId,createdAt:row.createdAt,projectKind:row.projectKind};});
 const turns:any[]=[];
 const receipt={projectId:row.projectId,proposalId:'zs-h5',name:row.displayName};
 const state=ref<ProjectAiState|null>(null);
 const saveProposal=vi.fn(async()=>receipt);
 let savedReceiptAttempts=0;
 const child={...workspace,props:[...workspace.props,'assistantIntake','proposalEntry'],methods:{...workspace.methods,
  canLeave:()=>true,assistantState:()=>state.value,saveDailyStorageProposal:saveProposal}};
 await api.invoke.withImplementation(async(command,args:any)=>{
  if(command==='product_account_status')return {epoch:1,user:{userId:'storage-owner',displayName:'合成用户'},connected:true};
  if(command==='read_home_conversation')return args.projectId?[]:[...turns];
  if(command==='append_home_conversation'){turns.push({id:1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],dailyStorageRequest:args.localStorageRequest}});return [...turns];}
  if(command==='save_daily_storage_receipt'){expect(args).toMatchObject({...receipt,turnId:1,accountEpoch:1});if(++savedReceiptAttempts===1&&receiptFails)throw Error('RECEIPT_INTERRUPTED');const a={...turns[0].assistant,text:'已保存初测方案。',dailyStorageReceipt:receipt};turns[0]={...turns[0],assistant:a};return a;}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child,CouplingWorkspace:true}}});
  try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(original);await w.get('.send-action').trigger('click');await flushPromises();
   expect(turns).toHaveLength(1);expect(turns[0].message).toBe(original);
   expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);expect(w.find('[data-ai-confirm-intake]').exists()).toBe(false);
   expect((w.get('.approved-composer textarea').element as HTMLTextAreaElement).value).toBe('');
   expect(w.get('main').attributes('aria-label')).toBe('AI 对话');
   expect(w.get('.approved-composer textarea').attributes('disabled')).toBeUndefined();
   await w.get('.approved-composer textarea').setValue('我还要看下一版的投资回收期');
   expect(w.get('.send-action').attributes('disabled')).toBeDefined();
   expect(api.create).toHaveBeenCalledTimes(1);
   expect(w.findComponent(child).props('assistantIntake')).toMatchObject({name:row.displayName,models:['STORAGE'],assessment:{period:'MONTHLY',energyKwh:'200000',location:{cityObjectId:'zs',countyObjectId:null}}});
   state.value={name:row.displayName,projectType:'工商业',regions:['中山市'],models:['储能'],transformerKva:null,businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:2,busy:false,issues:[],ready:true,status:'',failure:'',capacityGroups:[],result:{version:'v1',metrics:[]},resume:{draftSaved:true,latestCalculation:'v1',usesCurrentInput:true,currentProposal:null,latestProposal:null,proposalsLoaded:true}};await flushPromises();
   expect(saveProposal).toHaveBeenCalledTimes(1);
   if(receiptFails){
    expect(w.find('[data-ai-daily-storage-result]').exists()).toBe(false);
    await w.get('[data-ai-daily-storage-status] button').trigger('click');
    await vi.waitFor(()=>expect(savedReceiptAttempts).toBe(2));
    await flushPromises();
    expect(turns).toHaveLength(1);
   }
   expect(w.get('[data-ai-daily-storage-result]').text()).toContain('初测方案');
   expect((w.get('.approved-composer textarea').element as HTMLTextAreaElement).value).toBe('我还要看下一版的投资回收期');
   await w.get('[data-ai-daily-storage-result] button:last-child').trigger('click');await flushPromises();
   expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
   expect(api.create).toHaveBeenCalledTimes(1);
  }finally{w.unmount();api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
 });
});

it.each([
 '假设月用电20万，广东中山，做储能项目',
 '只是了解，月用电20万，广东中山，做储能项目',
 '不要建项目，请问中山月用电20万大致能配多少储能？',
])('keeps storage discussion read-only from the actual home composer: %s',async(message)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];api.create.mockClear();
 const commits:string[]=[];let asked=false;
 await api.invoke.withImplementation(async(cmd,args:any)=>{
  if(cmd==='product_account_status')return {epoch:1,user:{userId:'storage-owner'},connected:true};
  if(cmd==='read_home_conversation')return [];
  if(cmd==='read_desktop_ai_status')return {chat:true,accountEpoch:1,directoryEpoch:1};
  if(cmd==='append_home_conversation'){
   expect(args.localStorageRequest).toBeUndefined();commits.push(args.message);return [{id:1,message:args.message}];
  }
  if(cmd==='ask_home_ai'){asked=true;expect(args.questionOnly).toBe(true);expect(args.storageAssessment).toBeUndefined();return {kind:'CREATE_PROJECT',text:'模型误提建项',citations:[]};}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,CouplingWorkspace:true}}});try{
   await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue(message);await w.get('.send-action').trigger('click');await flushPromises();
   expect(commits).toEqual([message]);expect(asked).toBe(true);expect(api.create).not.toHaveBeenCalled();
   expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
   expect(w.find('[data-ai-create-project]').exists()).toBe(false);
  }finally{w.unmount();}
 });
});

it.each([
 ['每月15万度，出光伏方案','不要建项目，请问什么是相对湿度？','广东中山'],
 ['月用电20万，做储能项目','不要建项目，请问储能的作用是什么？','广东中山市'],
])('disarms the old proposal on an informational refusal: %s',async(first,refusal,location)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 api.create.mockClear();api.trialRegions.mockResolvedValue({regions:[
   {level:'PROVINCE',displayName:'广东省',regionObjectId:'gd',parentRegionObjectId:null},
   {level:'CITY',displayName:'东莞市',regionObjectId:'dg',parentRegionObjectId:'gd'},
   {level:'CITY',displayName:'中山市',regionObjectId:'zs',parentRegionObjectId:'gd'},
 ]});
 const turns:any[]=[];
 const asked:any[]=[];
 await api.invoke.withImplementation(async(cmd,args:any)=>{
  if(cmd==='product_account_status')return {epoch:1,user:{userId:'discussion-owner'},connected:true};
  if(cmd==='read_home_conversation')return [...turns];
  if(cmd==='read_desktop_ai_status')return {chat:true,accountEpoch:1,directoryEpoch:1};
  if(cmd==='append_home_conversation'){
    const id=turns.length+1;
    turns.push({id,message:args.message,...(args.localAnswer?{assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[]}}:{})});
    expect(args.localStorageRequest).toBeUndefined();
    return [...turns];
  }
  if(cmd==='ask_home_ai'){
    asked.push(args);
    const turn=turns[args.turnId-1]!;
    const answer={kind:'ANSWER',text:'合成解释：这里仅作说明。',citations:[]};
    turns[args.turnId-1]={...turn,assistant:answer};return answer;
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:workspace,CouplingWorkspace:true}}});
  try {
   await flushPromises();
   const send=async(selector:string,text:string)=>{
    await w.get(selector).setValue(text);await w.get('.send-action').trigger('click');await flushPromises();
   };
   await send('textarea[aria-label="项目目标"]',first);
   expect(w.text()).toContain('项目所在');
   await send('.approved-composer textarea',refusal);
   expect(asked.find(args=>args.turnId===2)?.questionOnly).toBe(true);
   expect(w.find('[data-pv-intake-card]').exists()).toBe(false);
   await send('.approved-composer textarea',location);
   expect(turns.map(turn=>turn.message)).toEqual([first,refusal,location]);
   expect(w.find('[data-pv-intake-card]').exists()).toBe(false);
   expect(w.find('[data-ai-create-project]').exists()).toBe(false);
   expect(w.find('[data-ai-daily-storage-result]').exists()).toBe(false);
   expect(api.create).not.toHaveBeenCalled();
  } finally {w.unmount();api.trialRegions.mockReset().mockRejectedValue('UNAVAILABLE');}
 });
});

it.each([
 ['PRELIMINARY','做光储项目',false,false],
 ['PRELIMINARY','做光储项目',false,true],
 ['PRELIMINARY','只按实测做光储项目',false,false],
 ['MEASURED_ONLY','做光储项目',false,false],
 ['READ_ONLY','做光储项目',false,false],
 ['INVALID','做光储项目',false,false],
 ['PRELIMINARY','假如做光储项目会怎样？',true,false],
 ['PRELIMINARY','如果做光储项目',true,false],
 ['PRELIMINARY','怎么做光储项目',true,false],
] as const)('routes the daily multi-meter ZIP exactly once (%s): %s',async(intent,objective,discussion,tariffMismatch)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');vi.stubEnv('VITE_YHC_ARCHIVE_PLAN_PILOT','1');vi.setSystemTime(new Date(2026,11,7,12));api.status.mockResolvedValue(signedIn);
 const row={projectId:'pilot-created',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',createdAt:'2026-12-07',countryCode:'CN',displayName:'合成三表厂'};
 api.summaryRows=[];api.create.mockClear();
 api.create.mockImplementation(async()=>{api.summaryRows=[row];return row;});
 const meters=['001234','1234','4321'].map((number,index)=>({key:number,number,suffix:number.slice(-4),customerName:row.displayName,locationText:'广东省东莞市',
  months:Array.from({length:10},(_,month)=>({month:'2026-'+String(month+1).padStart(2,'0'),totalKwh:String((index+1)*10000),bandKwh:[],bandPrices:[],sources:[]}))}));
 const partial=objective.startsWith('只按实测');
 const data={pdfFiles:3,duplicates:0,unreadablePdfs:0,meters,...(partial?{excelContent:{candidates:[{
  id:'s',kind:'LOAD',scope:'METER',identity:{meterNumbers:['001234'],customerCodes:[],customerNames:[]},
  source:{fileName:'meter.xlsx',fileSha256:'a'.repeat(64),sheet:'load',headers:[],headerRow:1,startRow:2,endRow:8761},
  samples:pvClassificationAxis({start:'2025-11-01',endExclusive:'2026-11-01'}).map((timestamp,i)=>({timestamp,row:i+2,column:2,value:String(i%8)})),
  rows:[],issues:[],overlaps:[],load:{dataType:'POWER',unit:'kW',minutes:60,multiplier:'1'},
 }]}}:{}),hourlyLoad:{scope:'FACTORY_AGGREGATE',workbookCount:10,sourceRows:7296,totalKwh:'600000',firstMonth:'2026-01',lastMonth:'2026-10',monthCount:10,matchedMonths:10,meterCount:3},
  usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const run=vi.fn(async(..._args:unknown[])=>({individualOnly:true,meters:[{number:'001234',label:'表一',source:partial?'MEASURED':'GENERATED',version:'saved-run1',proposalId:'saved-meter-proposal-1',ordinal:1,billMonths:['2026-01'],rows:[['首年发电量','100 kWh']]}],rows:[],blocked:[{label:'表二',reason:'缺少已发布排班'}]}));
 const adopt=vi.fn(async(...args:any[])=>{
  if(tariffMismatch)args[5]?.('4321',['2026-05']);
  return tariffMismatch?['计量点 1：2026-05']:[];
 });
 const screen=vi.fn(async(..._args:unknown[])=>[{ordinal:1,months:['2026-05'],totalKwh:'10000',peakKw:'30'}]);
 const child={...workspace,methods:{...workspace.methods,canLeave:()=>true,assistantState:()=>null,adoptAssistantBillBatch:adopt,runAssistantMeterLoads:run,screenAssistantBillLoads:screen}};
 const classify=vi.fn<(args: Record<string,unknown>)=>void>(),save=vi.fn<(args: Record<string,unknown>)=>void>(),accepted=vi.fn(),turns:any[]=[];
 try{await api.invoke.withImplementation(async(command,args:any)=>{
  if(command==='product_account_status')return {epoch:1,user:{userId:'archive-pilot-owner',displayName:'合成用户'},connected:true};
  if(command==='read_home_conversation')return args.projectId?[]:[...turns];
  if(command==='classify_archive_plan'){classify(args);return intent;}
  if(command==='add_project_attachments')return args.attachments.map((x:any)=>({name:x.name,bytes:9,sha256:'synthetic'}));
  if(command==='append_home_conversation'&&args.localConfirmation){
   turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],confirmationCard:args.localConfirmation}});
   return [...turns];
  }
  if(command==='append_home_conversation'&&args.localArchiveProjectId){
   save(args);
   turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],archivePlanReceipt:{projectId:args.localArchiveProjectId,proposals:args.localArchiveProposals}}});
   return turns;
  }
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});
  try{
   await flushPromises();
   const file=new File(['synthetic'],'合成多表.zip',{type:'application/zip'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new ArrayBuffer(9)});
   await (w.vm as any).inspectBillArchives([file],accepted,false,{data,billFiles:[file],billProblem:''},objective);
   await flushPromises();
   if(discussion){
    expect(api.create).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
    expect(classify).not.toHaveBeenCalled();
    expect(w.find('.zip-review-primary').exists()).toBe(false);
    return;
   }
   expect(classify).toHaveBeenCalledExactlyOnceWith({accountEpoch:1,objective});
   expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
   if(intent==='INVALID'||intent==='READ_ONLY'){
    expect(accepted).not.toHaveBeenCalled();expect(api.create).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled();return;
   }
   await vi.waitFor(()=>expect(accepted).toHaveBeenCalledTimes(1));
   if(intent==='MEASURED_ONLY'){
    expect(api.create).not.toHaveBeenCalled();
    await w.get('.zip-review-primary').trigger('click');await flushPromises();
   }
   await vi.waitFor(()=>expect(save).toHaveBeenCalledTimes(1),{timeout:8000});
   expect(api.create).toHaveBeenCalledTimes(1);expect(adopt).toHaveBeenCalledTimes(1);
   if(intent==='MEASURED_ONLY'){
    expect(run).not.toHaveBeenCalled();expect(save.mock.calls[0]?.[0].localAnswer).toContain('未用模拟替代');
   }else if(partial){
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toMatchObject({meters:[{number:'001234',missingHours:0}]});
    expect(run.mock.calls[0]?.[6]).toMatchObject({mode:'MEASURED',measuredOnly:true});
    expect(adopt.mock.calls[0]?.[6]?.('4321')).toBe(true);
    expect(save.mock.calls[0]?.[0].localAnswer).toContain('独立实测');
   }else if(tariffMismatch){
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[6]).toMatchObject({meters:expect.arrayContaining([expect.objectContaining({number:'4321',scheduleMismatch:['2026-05']})])});
    expect(save.mock.calls[0]?.[0].localAnswer).toContain('系统时段');
    expect(save.mock.calls[0]?.[0].localAnswer).not.toMatch(/待核对|请您核对/);
   }else{
    expect(run).toHaveBeenCalledExactlyOnceWith(null,undefined,[],expect.any(Function),expect.any(Function),false,
     {meters:expect.arrayContaining(meters.map(m=>({number:m.number,billMonths:m.months.map(x=>x.month)}))),businessMonth:'2026-11',mode:'EXPERT_CHECK',rounds:0,firstProposal:{modelInputs:undefined}});
    expect(w.get('[data-meter-batch-result]').text()).toContain('缺少已发布排班');
    expect(w.get('[data-meter-batch-result]').text()).toContain('已采用 3 个计量点的账单');
    expect(w.get('[data-meter-batch-result]').text()).not.toContain('已采用账单 1 / 1');
    expect(save.mock.calls[0]?.[0].localAnswer).toContain('已采用 3 个计量点的账单');
    expect(w.get('[data-archive-point-proposal]').text()).toContain('查看本表方案');
    expect(save.mock.calls[0]?.[0].localArchiveProposals).toEqual([{ordinal:1,proposalId:'saved-meter-proposal-1'}]);
   }
   expect(save.mock.calls[0]?.[0]).toMatchObject({message:objective,localArchiveProjectId:'pilot-created'});
   await (w.vm as any).navigate('ai-chat');await flushPromises();
   await vi.waitFor(()=>expect(w.get('[data-archive-plan-receipt]').text()).toContain('打开同一项目'));
   if(intent==='PRELIMINARY'&&!tariffMismatch)
    expect(w.get('[data-saved-archive-point-proposal]').text()).toContain('查看计量点 1 方案');
   await w.get('[data-archive-plan-receipt] button').trigger('click');await flushPromises();
   expect(w.findComponent(child).props('projectId')).toBe('pilot-created');expect(api.create).toHaveBeenCalledTimes(1);
  }finally{w.unmount();}
 });}finally{vi.useRealTimers();}
});

it('R11 returns from project AI to the same daily history and preserves the project draft without a run',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'r11-existing',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成原项目'}];
 const state=ref<ProjectAiState>({name:'合成原项目',projectType:'工商业',regions:['惠州市'],models:['光伏'],transformerKva:null,businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:3,busy:false,issues:[],ready:true,status:'',result:{version:'saved-original',metrics:[]}});
 const run=vi.fn(),leave=vi.fn(()=>true),writes=vi.fn(),drafts=new Map<string,string>();
 const child={...workspace,methods:{canLeave:leave,runToken:()=>null,assistantState:()=>state.value,assistantReview:run}};
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:{userId:'r11-draft-owner'},connected:true};
  if(command==='desktop_conversation_draft'){const a=args as unknown as {projectId?:string;draft?:string};const key=a.projectId??'home';if(a.draft!==undefined){drafts.set(key,a.draft);return null;}return drafts.get(key)??'';}
  if(command==='read_home_conversation')return [{id:1,message:args?.projectId?'原项目历史':'原日常历史',assistant:{kind:'LOCAL_WORKFLOW',text:'已保存',citations:[]}}];
  if(command==='append_home_conversation'||command==='ask_home_ai'){writes();throw Error('NO_WRITE');}
  throw Error('UNAVAILABLE');
 },async()=>{
  const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});try{
   await flushPromises();await w.get('[data-sidebar-project="r11-existing"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
   await w.get('textarea[aria-label="项目对话输入"]').setValue('未发送第一行\n未发送第二行');
   expect(w.get('[data-daily-conversation]').text()).toBe('日常对话');state.value={...state.value,busy:true};await flushPromises();
   expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(true);
   w.findComponent({name:'AppShell'}).vm.$emit('navigate','ai-chat');await flushPromises();expect(w.get('main').attributes('aria-label')).toBe('项目 AI');
   state.value={...state.value,busy:false,ready:false,failure:'合成必需资料暂不可用'};await flushPromises();
   (w.vm as any).pvFirstRun={id:'r11-existing',epoch:0,revision:3};await flushPromises();
   expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(false);
   for(const key of ['zipReading','batchLoadRunning']){(w.vm as any)[key]=true;await flushPromises();expect(w.get<HTMLButtonElement>('[data-daily-conversation]').element.disabled).toBe(true);w.findComponent({name:'AppShell'}).vm.$emit('navigate','ai-chat');await flushPromises();expect(w.get('main').attributes('aria-label')).toBe('项目 AI');(w.vm as any)[key]=false;await flushPromises();}
   await w.get('[data-daily-conversation]').trigger('click');await flushPromises();
   expect(w.get('main').attributes('aria-label')).toBe('AI 对话');expect(w.text()).toContain('原日常历史');expect(w.text()).not.toContain('原项目历史');
   await w.get('[data-sidebar-project="r11-existing"]').trigger('click');await flushPromises();
   expect(w.get<HTMLTextAreaElement>('textarea[aria-label="项目对话输入"]').element.value).toBe('未发送第一行\n未发送第二行');expect(w.text()).toContain('原项目历史');
   expect(state.value.result?.version).toBe('saved-original');expect(run).not.toHaveBeenCalled();expect(writes).not.toHaveBeenCalled();expect(api.create).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});

it.each(['光伏','光储','光储充','风光储充'])('R11 never creates from a split-clause hypothetical %s goal',async model=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);api.summaryRows=[];
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};
  if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer??'按假设讨论。',citations:[]}}];
  throw Error('UNAVAILABLE');
 },async()=>{const w=mount(App,{global:{stubs:{CouplingWorkspace:true,ProjectWorkspace:workspace}}});try{
  await flushPromises();await w.get('textarea[aria-label="项目目标"]').setValue('假设项目在广东东莞市，每月用电15万度，出'+model+'方案');await w.get('.send-action').trigger('click');await flushPromises();
  expect(api.create).not.toHaveBeenCalled();expect(w.find('[data-pv-intake-card]').exists()).toBe(false);expect(w.find('[data-option=CREATE]').exists()).toBe(false);expect(w.find('[data-ai-confirm-run]').exists()).toBe(false);
 }finally{w.unmount();}});
});

it('R11 answers an unpunctuated parameter inquiry locally without sending project details to AI',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue(signedIn);
 api.summaryRows=[{projectId:'r11-readonly',projectKind:'SINGLE_ENTERPRISE',workspaceKind:'COUPLED',countryCode:'CN',displayName:'合成只读选项'}];
 const field=pvInstallationFields[0]!,target={key:'physical.PV.tiltDeg',label:'光伏 · 安装倾角',model:'PV' as const,names:[field.label,...modelParameterAliases('PV',field.key)],display:'21.18 °',field,read:()=>null,apply:()=>{},recommendations:[{value:'21.18',label:'采用当地最佳倾角21.18°（合成地区）'}]};
 const state={name:'合成只读选项',projectType:'工商业',regions:['合成地区'],models:['光伏'],transformerKva:null,businessMonth:'2026-11',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:3,busy:false,issues:[],ready:true,status:'',result:{version:'original',metrics:[]}} as ProjectAiState;
 const remote=vi.fn(),apply=vi.fn();const child={...workspace,methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state,assistantParameterEdit:(text:string)=>readProjectParameterInquiry(text,[target]),applyAssistantParameterEdit:apply}};
 await api.invoke.withImplementation(async(command,args)=>{
  if(command==='product_account_status')return {epoch:0,user:null,connected:false};if(command==='read_home_conversation')return [];
  if(command==='append_home_conversation')return [{id:1,message:args?.message,assistant:{kind:'LOCAL_WORKFLOW',text:args?.localAnswer,citations:[]}}];
  if(command==='ask_home_ai')remote();throw Error('UNAVAILABLE');
 },async()=>{const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});try{
  await flushPromises();await w.get('[data-sidebar-project="r11-readonly"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
  await w.get('textarea[aria-label="项目对话输入"]').setValue('倾角还有其他选项吗');await w.get('.send-action').trigger('click');await flushPromises();
  expect(w.text()).toContain('当前光伏 · 安装倾角：21.18');expect(w.text()).toContain('采用当地最佳倾角21.18');expect(w.text()).toContain('本次只查看');expect(remote).not.toHaveBeenCalled();expect(apply).not.toHaveBeenCalled();expect(api.create).not.toHaveBeenCalled();
 }finally{w.unmount();}});
});
