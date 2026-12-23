import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,expect,it,vi} from 'vitest';
import {ref} from 'vue';
import {flushVisualEditors} from './infrastructure/visualExitGuards';
import App from './App.vue';
import {preferenceKey} from './app/desktopNavigation';
const host=vi.hoisted(()=>({invoke:vi.fn(),rows:[{projectId:'synthetic-root',workspaceKind:'COUPLED',projectKind:'SINGLE_ENTERPRISE',countryCode:'CN',displayName:'合成三版光储'}]}));
vi.mock('./infrastructure/desktopBridge',async original=>({...await original<typeof import('./infrastructure/desktopBridge')>(),isNativeDesktop:()=>true,invokeDesktopCommand:host.invoke,loopbackStatus:async()=>({environment:'local',origin:'http://127.0.0.1:18205',connected:true}),availableCatalogScopes:async()=>[],listLocalProjects:async()=>host.rows,createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),createProjectDraftPort:()=>({open:vi.fn(),save:vi.fn()}),createCatalogDistributionPort:()=>({syncGlobal:vi.fn().mockRejectedValue('UNAVAILABLE'),activeIdentity:async()=>null,readActive:async()=>null}),createWeatherResourcePort:()=>({distribution:vi.fn().mockRejectedValue('UNAVAILABLE'),month:vi.fn()})}));
vi.mock('./infrastructure/localMcpBridge',()=>({openLocalMcpBridge:async()=>()=>{}}));
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({close:vi.fn(),onCloseRequested:async()=>()=>{}})}));
afterEach(()=>{vi.unstubAllEnvs();host.invoke.mockReset();});
it.each(['normal','lost-final-receipt','delayed-write'] as const)('R13 binds three original result turns through a hard App remount (%s)',async(mode)=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');let stored='[]',runs=0;let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 const state=ref<any>({name:'合成三版光储',projectType:'工商业',models:['光伏','储能'],regions:['广东','东莞'],businessMonth:'2026-11',transformerKva:null,loadOrigin:'GENERATED',billMonths:[],defaultValues:[],revision:4,busy:false,issues:[],ready:true,status:'',result:{version:'legacy-unbound',metrics:[['项目净现值','400 元']]}});
 const h5=ref<any>(null),saved=new Map<string,any>();
 const child={name:'ProjectWorkspace',props:['projectId'],methods:{canLeave:()=>true,runToken:()=>null,assistantState:()=>state.value,
  assistantMeterState:()=>({scope:'synthetic-root',points:[{workspaceId:'synthetic-root',ordinal:1,number:'TEST'}],busy:false}),
  assistantParameterEdit:(message:string)=>({change:{key:message.includes('倾角')?'physical.PV.tiltDeg':'evaluation.discountRate',label:message.includes('倾角')?'光伏 · 安装倾角':'折现率',before:'原值',after:'新值',value:message.includes('倾角')?'0':'0.08'}}),
  applyAssistantParameterEdit:async()=>{runs++;const version='frozen-'+runs,proposalId='proposal-'+runs,archiveSha256=String(runs).repeat(64);h5.value=null;saved.set(version,{projectId:'synthetic-root',proposalId,name:'合成三版光储',projectVersionId:version,archiveSha256,draftRevision:4+runs*2});state.value={...state.value,revision:4+runs*2,result:{version,metrics:[['项目净现值',String(400-runs*100)+' 元']]}};return true;},
  prepareAssistantH5:(version:string)=>{h5.value={html:'<p>冻结方案 '+version+'</p>',canExport:true,busy:false,error:'',message:''};},assistantH5State:()=>h5.value,
  readProjectResultTarget:(version:string)=>{const value=saved.get(version);if(!value)return null;const {proposalId,name,...target}=value;return {...target,workspaceId:'synthetic-root'};},
  readSavedProjectResult:(version:string)=>saved.get(version)??null},template:'<section data-professional-port />'};
 const readStored=()=>JSON.parse(stored).map((turn:any)=>{const target=turn.assistant.projectResultTarget,savedPlan=target&&saved.get(target.projectVersionId);return !turn.assistant.projectResultReceipt&&savedPlan?{...turn,assistant:{...turn.assistant,projectResultReceipt:{...target,proposalId:savedPlan.proposalId}}}:turn;});
 host.invoke.mockImplementation(async(command:string,args:any)=>{
  if(command==='product_account_status')return {epoch:0,user:{userId:'synthetic-owner'},connected:true};
  if(command==='read_desktop_ai_status')return {chat:true};
  if(command==='desktop_conversation_draft')return '';
  if(command==='read_home_conversation')return readStored();
  if(command==='append_home_conversation'){const turns=JSON.parse(stored);turns.push({id:turns.length+1,message:args.message,assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[],...(args.localProjectResult?{projectResultPending:args.localProjectResult}:{})}});stored=JSON.stringify(turns);return JSON.parse(stored);}
  if(command==='stage_project_result_receipt'){if(mode==='delayed-write'&&runs===1)await gate;const turns=JSON.parse(stored),turn=turns.find((t:any)=>t.id===args.turnId);turn.assistant.projectResultTarget=args.target;stored=JSON.stringify(turns);return turn.assistant;}
  if(command==='save_project_result_receipt'){if(mode==='lost-final-receipt')throw Error('response interrupted');const turns=JSON.parse(stored),turn=turns.find((t:any)=>t.id===args.turnId);expect(turn.assistant.projectResultPending.workspaceId).toBe('synthetic-root');turn.assistant.projectResultReceipt=args.receipt;delete turn.assistant.projectResultPending;stored=JSON.stringify(turns);return turn.assistant;}
  throw Error('UNAVAILABLE');
 });
 const open=async()=>{const w=mount(App,{global:{stubs:{ProjectWorkspace:child}}});await flushPromises();await w.get('[data-sidebar-project="synthetic-root"]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();return w;};
 let w=await open();try{
  for(const message of ['倾角改为0°，不要用推荐倾角','只把折现率改为8%，其他不变','只把折现率改为6%，其他不变']){
   await w.get('textarea[aria-label="项目对话输入"]').setValue(message);await w.get('.send-action').trigger('click');await flushPromises();
   if(mode==='delayed-write'&&runs===1){
    expect(w.get<HTMLButtonElement>('.send-action').element.disabled).toBe(true);
    let exited=false;const exit=flushVisualEditors().then(()=>{exited=true;});await flushPromises();expect(exited).toBe(false);
    release();await exit;await flushPromises();expect(exited).toBe(true);
   }
  }
  expect(runs).toBe(3);expect(host.invoke.mock.calls.filter(([n])=>n==='save_project_result_receipt')).toHaveLength(3);
  expect(readStored().map((t:any)=>[t.id,t.assistant.projectResultReceipt.projectVersionId,t.assistant.projectResultReceipt.proposalId])).toEqual([[1,'frozen-1','proposal-1'],[2,'frozen-2','proposal-2'],[3,'frozen-3','proposal-3']]);
  if(mode==='normal'){
   const field='textarea[aria-label="项目对话输入"]';
   const draft='验收草稿，请保留在输入框';
   const frozen=stored, plans=JSON.stringify([...saved.entries()]);
   const original=w.get(field).element;
   await w.get(field).setValue(draft);
   await w.get('.admin-entry').trigger('click');
   expect(w.find('.approved-global-rail,.approved-context-sidebar').exists()).toBe(false);
   await w.get('[data-category="regular"]').trigger('click');
   await w.get('[data-nav-item="price-library"] input').setValue(false);
   await w.get('[data-save-nav]').trigger('click');
   await w.get('[data-category="plugins"]').trigger('click');
   expect(w.get('[data-nav-item="price-library"]').text()).toContain('电价库');
   await w.get('[data-return-desktop]').trigger('click');await flushPromises();
   expect(w.get(field).element).toBe(original);
   expect(w.get<HTMLTextAreaElement>(field).element.value).toBe(draft);
   expect(w.find('[data-screen="price-library"]').exists()).toBe(false);
   expect(stored).toBe(frozen);
   expect(JSON.stringify([...saved.entries()])).toBe(plans);
   expect(host.invoke.mock.calls.filter(([n])=>n==='append_home_conversation')).toHaveLength(3);
  }
  w.unmount();w=await open();
  const links=w.findAll('[data-ai-saved-proposal]');expect(links).toHaveLength(3);expect(links.map(b=>b.attributes('data-ai-saved-proposal'))).toEqual(['proposal-1','proposal-2','proposal-3']);
  expect(w.text()).toContain('300 元');expect(w.text()).toContain('200 元');expect(w.text()).toContain('100 元');
  expect(runs).toBe(3);expect(host.invoke.mock.calls.filter(([n])=>n==='save_project_result_receipt')).toHaveLength(3);
 }finally{w.unmount();localStorage.removeItem(preferenceKey);}
});
