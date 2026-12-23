import {mount,flushPromises} from '@vue/test-utils';
import {it,expect} from 'vitest';
import AiConversationWorkspace from './AiConversationWorkspace.vue';
import type {ProjectAiState} from '../application/projectAi';
import type {ConfirmationSnapshot} from '../application/aiConfirmationPresentation';
const defaults={objective:'主聊天草稿',draftAvailable:true,draftBusy:false,conversation:[],conversationBusy:false,sending:false,conversationMessage:'',aiAvailable:true,projectSuggestion:null,retryTurn:null};
const projectState:ProjectAiState={name:'合成A',regions:['广东省','东莞市'],projectType:'工商业',models:['光伏','储能'],transformerKva:'315',businessMonth:'2026-11',loadOrigin:null,billMonths:[],defaultValues:[['年用电量','150000 kWh']],revision:2,busy:false,issues:[],ready:true,status:'已打开项目资料',result:null};
it('keeps the original confirmation above the composer and freezes it into the normal history after explicit confirmation',async()=>{
 let receipt:ConfirmationSnapshot|undefined;let done:((saved:boolean)=>void)|undefined;
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState,reviewRequested:true,onRecordConfirmation:(snapshot,accept)=>{receipt=snapshot;done=accept;}}});
 try{
  await flushPromises();const dock=w.get('[data-conversation-dock]');const pending=dock.get('[aria-label="当前项目资料与测算"]');
  expect(w.get('ol').text()).not.toContain('150000 kWh');expect(pending.text()).toContain('150000 kWh');
  await pending.get('[data-ai-confirm-run]').trigger('click');
  expect(receipt).toBeDefined();expect(w.emitted('confirmRun')).toBeUndefined();
  await pending.get('[data-ai-confirm-run]').trigger('click');expect(w.emitted('recordConfirmation')).toHaveLength(1);
  await w.setProps({conversation:[{id:1,message:'确认项目资料',assistant:{kind:'LOCAL_WORKFLOW',text:'已确认以下信息。',citations:[],confirmationCard:receipt!}}]});
  done!(true);await flushPromises();expect(w.emitted('confirmRun')).toHaveLength(1);
  const saved=w.get('ol [data-confirmed-card]');expect(saved.text()).toContain('150000 kWh');expect(saved.find('button').exists()).toBe(false);
  expect(w.find('.chat-user').exists()).toBe(false);
  expect(pending.isVisible()).toBe(false);
  await w.setProps({projectState:{...projectState,revision:3,defaultValues:[['年用电量','999 kWh']]}});
  expect(saved.text()).toContain('150000 kWh');expect(saved.text()).not.toContain('999 kWh');expect(dock.text()).toContain('999 kWh');
  expect(w.emitted('send')).toBeUndefined();expect(w.get<HTMLTextAreaElement>('textarea[aria-label="对话输入"]').element.value).toBe('主聊天草稿');
 }finally{w.unmount();}
});
it('retains the card and its draft when the history save fails, and blocks a delayed reply after project data changes',async()=>{
 let done:((saved:boolean)=>void)|undefined;
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState,onRecordConfirmation:(_s,accept)=>{done=accept;}}});
 try{
  await flushPromises();await w.get('[data-ai-confirm-run]').trigger('click');done!(false);await flushPromises();
  expect(w.get('[role="alert"]').text()).toContain('重试');expect(w.get('[data-ai-confirm-run]').isVisible()).toBe(true);expect(w.emitted('confirmRun')).toBeUndefined();
  await w.get('[data-ai-confirm-run]').trigger('click');await w.setProps({projectState:{...projectState,name:'合成B',revision:3}});done!(true);await flushPromises();
  expect(w.emitted('confirmRun')).toBeUndefined();expect(w.get('[role="alert"]').text()).toContain('重新确认');
 }finally{w.unmount();}
});
it('keeps parameter cancellation out of confirmed history and preserves validated form semantics',async()=>{
 const change={kind:'STORAGE_UNITS',label:'储能台数',before:'1 台',after:'2 台'} as never;
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState,parameterChange:change}});
 try{
  await flushPromises();const card=w.get('[aria-label="待确认信息"]');
  expect(card.text()).toContain('修改前');expect(card.text()).toContain('2 台');
  await card.findAll('button').find(b=>b.text()==='取消')!.trigger('click');
  expect(w.emitted('cancelParameter')).toHaveLength(1);expect(w.emitted('recordConfirmation')).toBeUndefined();expect(w.emitted('confirmParameter')).toBeUndefined();
 }finally{w.unmount();}
});
it('records distinct choices for basic export and recommended project creation',async()=>{
 const snapshots:ConfirmationSnapshot[]=[];
 for(const label of ['导出基础数据','按默认推荐容量创建项目']){
  const w=mount(AiConversationWorkspace,{props:{...defaults,pvIntake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}},pvResolved:true,pvPhase:'CHOICE',onRecordConfirmation:(s,done)=>{snapshots.push(s);done(true);}}});
  try{await flushPromises();await w.findAll('button').find(b=>b.text()===label)!.trigger('click');await flushPromises();expect(w.emitted('pvBranch')).toHaveLength(1);expect(JSON.stringify(snapshots.at(-1))).toContain(label);}
  finally{w.unmount();}
 }
 expect(JSON.stringify(snapshots[0]!.nodes)).not.toBe(JSON.stringify(snapshots[1]!.nodes));
});
it('records only the selected workbook candidate and leaves the other pending',async()=>{
 const make=(id:string,kind:'PRICE'|'ENERGY')=>({id,kind,source:{fileName:'合成.xlsx',sheet:id,headerRow:1,startRow:2,endRow:2,headers:[]},identity:{meterNumbers:['SYN-1'],customerCodes:[],customerNames:[]},issues:[],samples:[],overlaps:[],rows:[]});
 let snapshot:ConfirmationSnapshot|undefined;
 const item={id:8,after:null,projectId:'synthetic',fileNames:['合成.xlsx'],objective:'补资料',excelContent:{candidates:[make('A','PRICE'),make('B','ENERGY')]},phase:'ready' as const,error:'',data:{meters:[],pdfFiles:0,duplicates:0,unreadablePdfs:0,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}};
 const w=mount(AiConversationWorkspace,{props:{...defaults,billZipItems:[item],onRecordConfirmation:(s,done)=>{snapshot=s;done(true);}}});
 try{
  await flushPromises();await w.get('[data-excel-candidate="A"] button').trigger('click');await flushPromises();
  expect(w.emitted('stageWorkbook')).toEqual([[8,'A',false]]);
  expect(JSON.stringify(snapshot)).toContain('分时电价');expect(JSON.stringify(snapshot)).not.toContain('月度电量');
  expect(w.get('[aria-label="待确认信息"] [data-excel-candidate="B"]').isVisible()).toBe(true);
 }finally{w.unmount();}
});
it('does not create a replaced intake after its original confirmation was recorded',async()=>{
 let done:((saved:boolean)=>void)|undefined;
 const w=mount(AiConversationWorkspace,{props:{...defaults,intake:{name:'A',models:['PV']},onRecordConfirmation:(_s,accept)=>{done=accept;}}});
 try{await flushPromises();await w.get('[data-ai-confirm-intake]').trigger('click');await w.setProps({intake:{name:'B',models:['PV']}});done!(true);await flushPromises();expect(w.emitted('confirmIntake')).toBeUndefined();}
 finally{w.unmount();}
});
it('releases the real multi-meter form after a failed history write and retries with the original input',async()=>{
 let done:((saved:boolean)=>void)|undefined;
 const data={pdfFiles:2,duplicates:0,unreadablePdfs:0,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0},meters:['SYN-101','SYN-202'].map((number,i)=>({key:number,number,suffix:String(i),customerName:'合成验收企业',locationText:'广东省东莞市',months:[{month:'2026-10',totalKwh:'100',bandKwh:[],bandPrices:[],sources:[{pdfSha256:'synthetic-'+i,page:1,start:'2026-10-01',end:'2026-10-31'}]}]}))};
 const item={id:9,after:null,projectId:null,fileNames:['合成.zip'],objective:'',phase:'ready' as const,error:'',data};
 const w=mount(AiConversationWorkspace,{props:{...defaults,billZipItems:[item],onRecordConfirmation:(_s,accept)=>{done=accept;}}});
 try{
  await flushPromises();const name=w.findAll('label').find(label=>label.text().startsWith('项目名称'))!.get<HTMLInputElement>('input');await name.setValue('保留的合成项目名');
  await w.get('.zip-review-primary').trigger('click');await flushPromises();done!(false);await flushPromises();
  expect(w.get('.zip-review-primary').attributes('disabled')).toBeUndefined();expect(name.element.value).toBe('保留的合成项目名');
  await w.get('.zip-review-primary').trigger('click');await flushPromises();done!(true);await flushPromises();
  expect(w.emitted('confirmBillBatch')).toHaveLength(1);expect(w.emitted('confirmBillBatch')![0]![1]).toMatchObject({settings:{name:'保留的合成项目名'},meters:expect.any(Array)});
 }finally{w.unmount();}
});
it('uses the tier confirmed at click time even if a later programmatic selection arrives while recording',async()=>{
 let done:((saved:boolean)=>void)|undefined;let snapshot:ConfirmationSnapshot|undefined;
 const state={...projectState,recommendation:{message:'请选择容量',busy:false},capacityGroups:[{model:'STORAGE' as const,selected:'A',options:[{value:'A',label:'方案A · 100 kWh',available:true},{value:'B',label:'方案B · 200 kWh',available:true}]}]};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState:state,recommendations:true,onRecordConfirmation:(s,accept)=>{snapshot=s;done=accept;}}});
 try{
  await flushPromises();await w.get('[data-ai-apply-recommendation]').trigger('click');await flushPromises();
  expect(w.get('[aria-label="待确认信息"]').attributes('disabled')).toBeDefined();
  await w.findAll('[aria-label="储能推荐容量"] button').find(b=>b.text().includes('方案B'))!.trigger('click');
  done!(true);await flushPromises();expect(w.emitted('confirmRun')).toEqual([[{STORAGE:'A'}]]);
  expect(JSON.stringify(snapshot)).toContain('方案A · 100 kWh');expect(JSON.stringify(snapshot)).not.toContain('方案B · 200 kWh');
 }finally{w.unmount();}
});
it('links the pending card to a two-line composer and restores it without losing the chat draft',async()=>{
 const unsent='未发送草稿第一行\n第二行仍保留';
 const w=mount(AiConversationWorkspace,{props:{...defaults,objective:unsent,projectState}});
 try{
  await flushPromises();expect(w.get('textarea[aria-label="对话输入"]').attributes('rows')).toBe('2');
  expect(w.get('[data-conversation-dock]').classes()).toContain('has-question');
  await w.setProps({projectState:{...projectState,result:{version:'saved',metrics:[]}}});
  expect(w.get('textarea[aria-label="对话输入"]').attributes('rows')).toBe('4');
  expect(w.get<HTMLTextAreaElement>('textarea[aria-label="对话输入"]').element.value).toBe(unsent);
  expect(w.emitted('send')).toBeUndefined();
 }finally{w.unmount();}
});
it('allows selecting C after B becomes unavailable during the history write, without routing the stale B choice',async()=>{
 let done:((saved:boolean)=>void)|undefined;
 const projects=['A','B','C'].map(id=>({id,name:'合成'+id,region:'广东省',createdAt:'2026-01-01'}));
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectName:'合成A',materialOwnership:{id:'material-one',source:projects[0]!,text:'本批资料'},materialProjects:projects,onRecordConfirmation:(_s,accept)=>{done=accept;}}});
 try{
  await flushPromises();await w.get('input[value="EXISTING"]').setValue(true);await w.get('[data-material-target="B"]').setValue(true);
  await w.get('[data-ai-question-card] form').trigger('submit');await flushPromises();
  await w.setProps({materialProjects:[projects[0]!,projects[2]!]});done!(true);await flushPromises();
  expect(w.emitted('materialDestination')).toBeUndefined();
  await w.get('[data-material-target="C"]').setValue(true);await w.get('[data-ai-question-card] form').trigger('submit');await flushPromises();done!(true);await flushPromises();
  expect(w.emitted('materialDestination')).toEqual([[{kind:'EXISTING',projectId:'C'}]]);
 }finally{w.unmount();}
});
it('keeps an unchanged question retryable after processing returns the same failure',async()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState,onRecordConfirmation:(_s,accept)=>accept(true)}});
 try{
  await flushPromises();await w.get('[data-ai-confirm-run]').trigger('click');await flushPromises();
  await w.setProps({projectState:{...projectState,busy:true}});await w.setProps({projectState:{...projectState,failure:'本次测算未完成'}});
  await w.get('[data-ai-confirm-run]').trigger('click');await flushPromises();
  await w.setProps({projectState:{...projectState,busy:true}});await w.setProps({projectState:{...projectState,failure:'本次测算未完成'}});
  expect(w.get('[data-ai-confirm-run]').isVisible()).toBe(true);
 }finally{w.unmount();}
});
it('keeps CREATE and reopening export available after the export dialog is closed without exporting',async()=>{
 const snapshots:ConfirmationSnapshot[]=[];
 const w=mount(AiConversationWorkspace,{props:{...defaults,pvIntake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}},pvResolved:true,pvPhase:'CHOICE',onRecordConfirmation:(s,done)=>{snapshots.push(s);done(true);}}});
 try{
  await flushPromises();const exportButton=w.findAll('button').find(b=>b.text()==='导出基础数据')!;
  await exportButton.trigger('click');await flushPromises();
  expect(exportButton.isVisible()).toBe(true); // Closing the original dialog does not change the intake props.
  await exportButton.trigger('click');await flushPromises();
  expect(snapshots[0]!.id).toBe(snapshots[1]!.id);
  const create=w.findAll('button').find(b=>b.text()==='按默认推荐容量创建项目')!;expect(create.isVisible()).toBe(true);
  await create.trigger('click');await flushPromises();
  expect(w.emitted('pvBranch')).toEqual([['EXPORT'],['EXPORT'],['CREATE']]);
  expect(w.emitted('pvConfirm')).toBeUndefined();expect(w.emitted('confirmRun')).toBeUndefined();expect(w.emitted('send')).toBeUndefined();
 }finally{w.unmount();}
});
