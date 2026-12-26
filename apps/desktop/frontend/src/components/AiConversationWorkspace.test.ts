import { flushPromises, mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import AiConversationWorkspace from "./AiConversationWorkspace.vue";
import {conversationAccessPrompt} from '../application/conversationAccess';
import type { ProjectAiCard, ProjectAiState } from "../application/projectAi";
import type { BillZipConfirmation, BillZipConversationItem } from "../application/billZipIntake";
import {windMechanismQuestion} from '../application/projectWindMechanism';

const defaults = {
  onRecordConfirmation:(_snapshot:unknown,accept:(saved:boolean)=>void)=>accept(true),
  objective: "", draftAvailable: true, draftBusy: false,
  conversation: [], conversationBusy: false, sending: false,
  conversationMessage: "", aiAvailable: true, projectSuggestion: null, retryTurn: null,
};
const blankProject:ProjectAiState={name:'未命名项目',regions:[],projectType:'工商业',models:[],businessMonth:'2026-11',
 transformerKva:null,loadOrigin:null,billMonths:[],defaultValues:[['测算年限','25 年'],['折现率','4%']],revision:1,busy:false,
 ready:false,status:'项目资料已保存，测算结果还没有保存。',result:null,
 issues:['请选择本次采用的模型','请选择项目省份','请采用小时负荷，或填写用电量并生成负荷','请填写变压器容量及安全比例','请填写允许上网功率，不允许上网时明确填0']};
it('guides a blank project without treating defaults and expert checks as a pending confirmation',()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectName:blankProject.name,projectState:blankProject}});
 try{
  expect(w.text()).toContain('告诉我项目在哪、每月或每年大概用多少电、想做光伏还是光储');
  expect(w.find('[data-blank-project-guide]').exists()).toBe(true);
  expect(w.text()).not.toMatch(/核对项目设置|请选择本次采用的模型|允许上网功率|项目资料已保存/);
  expect(w.find('[data-conversation-dock] [aria-label="当前项目资料与测算"]').exists()).toBe(false);
  expect(w.get('[data-material-picker]').text()).toBe('上传电费单或负荷数据');
  expect(w.get('textarea').attributes('rows')).toBe('4');
  expect(w.emitted('confirmRun')).toBeUndefined();
 }finally{w.unmount();}
});
it('presents uncalculated project status without an unsolicited checklist or generic settings action',()=>{
 const state={...blankProject,name:'合成光伏',models:['光伏'],regions:['广东省','东莞市']};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectName:state.name,projectState:state}});
 try{
  expect(w.get('[data-project-status]').text()).toContain('项目资料已保存，还未测算');
  expect(w.text()).not.toMatch(/核对项目设置|请填写变压器容量|允许上网功率/);
  expect(w.find('[data-blank-project-guide]').exists()).toBe(false);
  expect(w.get('textarea').attributes('rows')).toBe('4');
 }finally{w.unmount();}
});
it('shows only the actual missing intake question and retains the multiline draft',()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,objective:'未发送的\n两行草稿',projectState:blankProject,
  pvIntake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}}}});
 try{
  expect(w.text()).toContain('项目省、市／区');
  expect(w.find('[aria-label="当前项目资料与测算"]').exists()).toBe(false);
  expect(w.text()).not.toMatch(/变压器容量及安全比例|允许上网功率|核对项目设置/);
  expect(w.get<HTMLTextAreaElement>('textarea[aria-label="对话输入"]').element.value).toBe('未发送的\n两行草稿');
  expect(w.emitted('confirmRun')).toBeUndefined();
 }finally{w.unmount();}
});
it('keeps ready calculation and explicit review as real confirmations while preserving stored project values',async()=>{
 const state={...blankProject,name:'合成光伏',models:['光伏'],regions:['广东省','东莞市'],ready:true,issues:[],recommendation:{message:'',busy:false}};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectName:state.name,projectState:state}});
 try{
  expect(w.get('[data-ai-confirm-run]').text()).toBe('确认并测算');
  expect(w.text()).toContain('查看推荐容量');expect(w.text()).not.toContain('核对项目设置');
  await w.setProps({reviewRequested:true});expect(w.get('[aria-label="当前项目资料与测算"] dl').text()).toContain('25 年');
  expect(state.defaultValues).toEqual([['测算年限','25 年'],['折现率','4%']]);
 }finally{w.unmount();}
});
it('does not repeat a project overview when a saved result already exists',()=>{
 const state={...blankProject,name:'合成光伏',models:['光伏'],regions:['广东省'],result:{version:'current',metrics:[] as [string,string][]}};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectName:state.name,projectState:state}});
 try{expect(w.find('[aria-label="当前项目资料与测算"]').exists()).toBe(false);}finally{w.unmount();}
});
it('keeps the actual project failure visible alongside conversation notices and never reports a failed save as saved',()=>{
 const failure='项目资料保存失败，输入仍保留，请重试。';
 const state={...blankProject,models:['光伏'],regions:['广东省'],status:failure,failure};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState:state,conversationMessage:'已收到你的补充说明。'}});
 try{
  expect(w.text()).toContain(failure);expect(w.text()).toContain('已收到你的补充说明');
  expect(w.get('[data-project-status]').text()).not.toContain('项目资料已保存');
 }finally{w.unmount();}
});
it('offers base data and complete proposal actions only for the current saved result, with inline format saves',async()=>{
 const result={version:'run-current',metrics:[['总投资','1,000 元']] as const};
 const state={name:'合成项目',models:['光伏','储能'],regions:[],defaultValues:[],billMonths:[],issues:[],busy:false,ready:true,status:'',result} as unknown as ProjectAiState;
 const steps=[{id:'old',after:null,label:'旧结果',rows:[],resultVersion:'old'},{id:'run-current',after:null,label:'已保存测算结果',rows:result.metrics,resultVersion:'run-current'}];
 const w=mount(AiConversationWorkspace,{props:{...defaults,contextKey:'project-A',projectState:state,projectSteps:steps}});
 try{
  expect(w.text()).not.toContain('输出图片方案');
  expect(w.findAll('[data-ai-base-export]')).toHaveLength(1);
  await w.get('[data-ai-base-export]').trigger('click');expect(w.emitted('exportBaseData')).toEqual([['run-current']]);
  expect(w.get('[data-ai-output]').text()).toBe('输出方案');
  await w.get('[data-ai-output]').trigger('click');expect(w.emitted('showOutput')).toEqual([['run-current']]);
  await w.setProps({h5:{html:'<p>同次完整方案</p>',error:'',message:'',canExport:true}});
  expect(w.findAll('[aria-label="项目 H5 方案"]')).toHaveLength(1);
  expect(w.get('[aria-label="项目 H5 方案"] iframe').attributes('srcdoc')).toBe('<p>同次完整方案</p>');
  expect(w.findAll('[data-ai-save-format]').map(x=>x.text())).toEqual(['保存 Word','保存 PDF','保存 PPT','保存 Excel 仿真']);
  await w.get('[data-ai-save-format="WORD"]').trigger('click');expect(w.emitted('saveProposal')).toEqual([['WORD','run-current']]);
  await w.setProps({projectState:{...state,result:null}});
  expect(w.find('[data-ai-base-export]').exists()).toBe(false);expect(w.find('[data-ai-save-format]').exists()).toBe(false);
 }finally{w.unmount();}
});
it('cleans old and new Beijing price answers at render time and preserves the exact detail event',async()=>{
 const text='北京市 · 2026 年 9 月 · 平台分时电价\n分时时段 · 北京电网 · BJ-2023-B\n工商业用电 · 两部制 · 1-10千伏 · TOTAL_RETAIL_TOU · 含税\n峰 0.83046875；平 0.59956675；谷 0.36866475；峰谷价差 0.461804 元/kWh\n代理购电价出处　平台目录发布记录 ae239a31-c388-5677-96f2-c500e66da2c9';
 const detail={kind:'PROXY' as const,countryCode:'CN',scopeType:'GLOBAL' as const,ownerOemId:null,month:'2026-09',province:'北京市',provinceId:'beijing',dimensions:{billingMode:'两部制',voltageLevel:'1-10千伏'},releaseId:'ae239a31-c388-5677-96f2-c500e66da2c9'};
 const conversation=[{id:1,message:'北京九月电价',assistant:{kind:'LOCAL_WORKFLOW' as const,text,citations:[]}},{id:2,message:'再查同一条件',assistant:{kind:'LOCAL_WORKFLOW' as const,text,citations:[],tariffDetail:detail}}];
 const w=mount(AiConversationWorkspace,{props:{...defaults,conversation}});
 try{
  expect(w.html()).not.toMatch(/BJ-2023-B|TOTAL_RETAIL_TOU|平台目录发布记录|ae239a31/u);
  expect(w.findAll('.reply-text').map(p=>p.text()).every(t=>t.includes('到户分时电价')&&t.includes('0.461804 元/kWh'))).toBe(true);
  await w.findAll('[data-tariff-detail]')[1]!.trigger('click');expect(w.emitted('openTariffLibrary')).toEqual([[detail]]);
  expect(conversation[0]!.assistant.text).toBe(text);expect(conversation[1]!.assistant.text).toBe(text);
 }finally{w.unmount();}
});
it('keeps tariff conditions in the dock and opens the exact saved price detail without generic suggestions',async()=>{
 const detail={kind:'PROXY' as const,countryCode:'CN',scopeType:'GLOBAL' as const,ownerOemId:null,month:'2026-10',province:'广东省',provinceId:'gd',city:'东莞市',cityId:'dg',dimensions:{billingMode:'两部制',voltageLevel:'1-10千伏'}};
 const question={inputs:['东莞市2026年10月代理购电价'],kind:'PROXY' as const,month:'2026-10',fields:[{id:'billingMode',label:'计费方式',kind:'radio' as const,required:true as const,options:[{value:'两部制',label:'两部制'},{value:'单一制',label:'单一制'}]}]};
 const w=mount(AiConversationWorkspace,{props:{...defaults,objective:'未发送\n草稿',tariffQuestion:question,conversation:[{id:1,message:'查电价',assistant:{kind:'LOCAL_WORKFLOW',text:'合成单价 平 0 元/kWh',citations:[],tariffDetail:detail,relatedQuestions:['如何生成项目方案？']}}]}});
 try{
  expect(w.get('[data-conversation-dock] [data-tariff-question]').text()).toContain('计费方式');
  expect(w.findAll('.ai-related-questions')).toHaveLength(0);
  await w.get('[data-tariff-question] input[type=radio]').setValue();
  await w.get('[data-tariff-question] form').trigger('submit');await flushPromises();
  expect(w.emitted('tariffAnswer')).toEqual([['两部制']]);
  expect(w.emitted('update:objective')).toBeUndefined();
  await w.get('[data-tariff-detail]').trigger('click');
  expect(w.emitted('openTariffLibrary')).toEqual([[detail]]);
 }finally{w.unmount();}
});

const optimization: ProjectAiCard = {
  page: "OPTIMIZATION", label: "寻优分析", status: "当前项目资料", rows: [["容量步长", "10%"]],
};
it('collects only both missing wind inputs in one dock card and requires one explicit confirmation',async()=>{
 const q=windMechanismQuestion({models:['WIND'],enabled:true,references:{eligibleRatio:null,executionYears:null,mechanismPriceCnyPerKwh:'0.36'},
  fields:[{key:'eligibleRatio',label:'机制上网比例',unit:'',kind:'ratio'}, {key:'executionYears',label:'机制执行年限',unit:'年',kind:'integer',min:'1',max:'9999'}]})!;
 const state={name:'独立合成假设',revision:7,meterNumber:'TEST-1',busy:false,ready:true,models:['风电'],modelCodes:['WIND'],
  regions:[],projectType:'工商业',businessMonth:'2026-11',transformerKva:null,loadOrigin:null,billMonths:[],defaultValues:[],issues:[],status:'',result:null,requiredWindMechanism:q} as ProjectAiState;
 const w=mount(AiConversationWorkspace,{props:{...defaults,contextKey:'test-account-project-A',projectName:state.name,projectState:state,objective:'保留这段\n多行草稿'}});
 try{
  const card=w.get('[data-wind-mechanism-confirm]');expect(card.findAll('input')).toHaveLength(2);
  expect(card.text()).toContain('机制上网比例（%）');
  expect(w.emitted('confirmWindMechanism')).toBeUndefined();
  const inputs=card.findAll('input');await inputs[0]!.setValue('75');await inputs[1]!.setValue('10');
  expect(w.emitted('confirmWindMechanism')).toBeUndefined();await card.get('form').trigger('submit');await flushPromises();
  expect(w.emitted('confirmWindMechanism')).toEqual([[{contextKey:'test-account-project-A',question:q,values:{eligibleRatio:'75',executionYears:'10'},revision:7,meterNumber:'TEST-1'}]]);
  await card.get('form').trigger('submit');await flushPromises();expect(w.emitted('confirmWindMechanism')).toHaveLength(1);
  expect(w.get('textarea').element.value).toBe('保留这段\n多行草稿');
 }finally{w.unmount();}
});

it('drops a wind confirmation whose project changed while its history receipt was pending',async()=>{
 const question=windMechanismQuestion({models:['WIND'],enabled:true,references:{eligibleRatio:null,executionYears:null,mechanismPriceCnyPerKwh:'0.36'},
  fields:[{key:'eligibleRatio',label:'机制上网比例',unit:'%',kind:'ratio'},{key:'executionYears',label:'机制执行年限',unit:'年',kind:'integer'}]})!;
 let finish!:(saved:boolean)=>void;
 const state={name:'合成A',revision:2,busy:false,ready:true,regions:[],models:['风电'],projectType:'工商业',businessMonth:'2026-11',
 transformerKva:null,loadOrigin:null,billMonths:[],defaultValues:[],issues:[],status:'',result:null,requiredWindMechanism:question} as ProjectAiState;
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState:state,projectName:'合成A',contextKey:'A',onRecordConfirmation:(_s,done)=>{finish=done;}}});
 try{
  const card=w.get('[data-wind-mechanism-confirm]'),inputs=card.findAll('input');await inputs[0]!.setValue('75');await inputs[1]!.setValue('10');
  await card.get('form').trigger('submit');await flushPromises();
  await w.setProps({contextKey:'B'});finish(true);await flushPromises();
  expect(w.emitted('confirmWindMechanism')).toBeUndefined();
 }finally{w.unmount();}
});
it('hands an attachment to its own archive without duplicating the pending text',async()=>{
 const text='按三表分别做光储方案';
 const item:BillZipConversationItem={id:23,after:null,projectId:null,fileNames:['Mixed.zip'],objective:text,phase:'reading',message:'正在读取电费单…'};
 const queue={id:'batch-test',text,error:'',processing:true,archiveId:23};
 const w=mount(AiConversationWorkspace,{props:{...defaults,queuedMaterial:queue}});
 try{
  expect(w.text().split(text)).toHaveLength(2);
  await w.setProps({billZipItems:[item]});
  expect(w.text().split(text)).toHaveLength(2);
  expect(w.text()).not.toContain('等待目标项目与计量点就绪');
  // An earlier submission with identical text must not suppress another queue.
  await w.setProps({queuedMaterial:{...queue,archiveId:24}});
  expect(w.text().split(text)).toHaveLength(3);
  await w.setProps({queuedMaterial:{...queue,processing:false,error:'未能处理，可重试'}});
  expect(w.text()).toContain('未能处理，可重试');
  expect(w.text()).toContain('重新确认归属');
 }finally{w.unmount();}
});

it('renders workbook candidates in the actual attachment timeline and forwards only explicit staging',async()=>{
 const candidate={id:'excel-1',kind:'PRICE' as const,source:{fileName:'合成价格.xlsx',sheet:'价格',headerRow:1,startRow:2,endRow:2,headers:[]},
  identity:{meterNumbers:[],customerCodes:[],customerNames:[]},issues:[],samples:[],overlaps:[],rows:[]};
 const item:BillZipConversationItem={id:8,after:null,projectId:'synthetic',fileNames:['合成价格.xlsx'],objective:'补充电价',excelContent:{candidates:[candidate]},phase:'ready',error:'',
  data:{meters:[],pdfFiles:0,duplicates:0,unreadablePdfs:0,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}};
 const w=mount(AiConversationWorkspace,{props:{...defaults,billZipItems:[item]}});
 try{const card=w.get('[aria-label="补充项目资料"]');expect(card.text()).toContain('分时电价');
  expect(card.find('input[type="radio"]').exists()).toBe(false);expect(w.emitted('stageWorkbook')).toBeUndefined();
  expect(w.find('[aria-label="资料识别汇总"]').exists()).toBe(false);
  await card.get('[data-workbook-review]').trigger('click');expect(w.emitted('stageWorkbook')).toEqual([[8,'excel-1',false]]);
  await w.setProps({billZipItems:[{...item,phase:'finished',message:'已取消采用这份账单'}]});
  expect(w.find('[aria-label="补充项目资料"]').exists()).toBe(false);
  await w.setProps({billZipItems:[item]});
  expect(w.get('[data-workbook-review]').attributes('disabled')).toBeUndefined();
 }finally{w.unmount();}
});

it("replaces one batch progress message with the aggregate and keeps meter details collapsed", async () => {
  const entry = { id: 42, after: null, projectId: 'oufei', fileNames: ['欧斐.zip', '电费单.zip'], objective: '' };
  const running: BillZipConversationItem = { ...entry, phase: 'load-running', message: '正在处理第 2 / 5 个计量点' };
  const wrapper = mount(AiConversationWorkspace, { props: { ...defaults, billZipItems: [running] } });
  try {
    expect(wrapper.findAll('[data-meter-batch-progress]')).toHaveLength(1);
    await wrapper.setProps({ billZipItems: [{
      ...entry, phase: 'load-result', message: '已保存合计方案',
      result: { proposalId: 'aggregate', proposalNumber: 1, rows: [['储能功率','4200 kW']],
        meters: [
          { number: '4247', label: '计量点1', version: 'a', billMonths: ['2025-11'], rows: [['总投资','10 万元']] },
          { number: '4280', label: '计量点2', version: 'b', billMonths: ['2026-01'], rows: [['总投资','20 万元']] },
        ] },
    }] });
    const result = wrapper.get('[data-meter-batch-result]');
    expect(result.get('h2').text()).toContain('计量点合计方案');
    expect(result.text()).toContain('4200 kW');
    expect(result.get('details').attributes()).not.toHaveProperty('open');
    expect(result.get('h2').element.compareDocumentPosition(result.get('details').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await result.get('[data-open-meter-batch-proposal]').trigger('click');
    expect(wrapper.emitted('openMeterLoadProposal')).toEqual([['aggregate']]);
  } finally { wrapper.unmount(); }
});

it("shows the storage model and equivalent quantity and submits whole units for calculation", async () => {
  const projectState: ProjectAiState = {name:'合成项目',regions:[],projectType:'工商业',models:['储能'],
    transformerKva:null,businessMonth:'2026-11',loadOrigin:null,billMonths:[],defaultValues:[],
    revision:2,busy:false,issues:[],ready:true,status:'',result:null,recommendation:{message:'可选择档位。',busy:false},
    capacityGroups:[{model:'STORAGE',selected:'1',storageEquipment:{model:'ESS-233',ratedKwh:'233'},
      options:[{value:'1',label:'1.8 次/日 · 246.23 kWh · 约 1.1 台',available:true}]}]};
  const wrapper=mount(AiConversationWorkspace,{props:{...defaults,projectState,recommendations:true}});
  try {
    const card=wrapper.get('[aria-label="推荐容量"]');
    expect(card.get('[data-ai-storage-model]').text()).toBe('型号 ESS-233 · 单台 233 kWh');
    expect(card.text()).toContain('246.23 kWh · 约 1.1 台');
    const units=card.get('[data-ai-storage-units]');
    await units.setValue('1.5');
    expect(card.get('[data-ai-apply-units]').attributes('disabled')).toBeDefined();
    await units.setValue('2');
    await card.get('form').trigger('submit');
    expect(wrapper.emitted('applyStorageUnits')).toEqual([['2']]);
    expect(wrapper.emitted('confirmRun')).toBeUndefined();
  } finally { wrapper.unmount(); }
});

it("keeps saved results and completed steps in the timeline when another result arrives", async () => {
  const projectSteps = [
    { id: 'adopt', after: null, label: '账单已采用', rows: [['计量点', '8023']] },
    { id: 'recommend', after: null, label: '已确认推荐容量', rows: [['储能', '1,003.12 kWh']] },
    { id: 'saved-1', after: null, label: '已保存测算结果', rows: [['总投资', '100 元']] },
  ] as const;
  const wrapper = mount(AiConversationWorkspace, { props: { ...defaults, projectSteps } });
  await wrapper.setProps({ projectSteps: [
    ...projectSteps,
    { id: 'saved-2', after: 1, label: '已保存测算结果', rows: [['总投资', '200 元']] },
  ], conversation: [{ id: 1, message: '继续测算' }] });
  expect(wrapper.findAll('ol > li').map(item => item.text())).toEqual([
    expect.stringContaining('8023'), expect.stringContaining('1,003.12 kWh'),
    expect.stringContaining('100 元'), expect.stringContaining('继续测算'), expect.stringContaining('200 元'),
  ]);
});

it("requires a capacity confirmation and puts the saved result before the H5 thumbnail", async () => {
  const confirmation: BillZipConfirmation = {ordinal:1,year:'2025',settings:{models:['STORAGE']},
    meter:{key:'one',number:'00008023',suffix:'8023',months:[]}};
  const state: ProjectAiState = {name:'合成项目',regions:['广东省'],projectType:'工商业',models:['储能'],
    transformerKva:'2960',businessMonth:'2026-01',loadOrigin:'GENERATED',billMonths:[],defaultValues:[],
    revision:2,busy:false,issues:[],ready:true,status:'',result:null,capacityGroups:[{model:'STORAGE',
      selected:'1',options:[{value:'1',label:'1,000 kWh',available:true},{value:'2',label:'1,400 kWh',available:true}]}]};
  const billFlow = {archiveId:1,confirmation,stage:'capacity' as const,message:'正在模拟负荷并准备容量推荐。',error:''};
  const archive: BillZipConversationItem = {id:1,after:null,projectId:'project',fileNames:['账单.zip'],objective:'',
    phase:'ready',error:'',adoptedKeys:['one'],data:{pdfFiles:1,duplicates:0,unreadablePdfs:0,
      meters:[confirmation.meter,{...confirmation.meter,key:'two',number:'00007815',suffix:'7815'}],
      usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}};
  const adopted = {id:'bill-1',after:null,label:'账单已采用',rows:[['账期','2025 年 · 12 个月']] as const};
  const result = {id:'saved-run',after:null,label:'已保存测算结果',detail:'8023',rows:[['总投资','10,000 元']] as const,
    resultVersion:'saved-run',h5Html:'<p>8023 方案</p>'};
  const wrapper = mount(AiConversationWorkspace,{props:{...defaults,projectState:state,billFlow,billZipItems:[archive],projectSteps:[adopted]}});
  try {
    expect(wrapper.text()).toContain('2025 年 · 12 个月');
    expect(wrapper.text()).toContain('资料已准备就绪');
    expect(wrapper.text()).not.toContain('正在模拟负荷');
    expect(wrapper.find('.h5-thumbnail').exists()).toBe(false);
    await wrapper.get('[aria-label="储能容量档位"] button:nth-of-type(2)').trigger('click');
    await wrapper.get('[data-ai-confirm-run]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('confirmRun')).toEqual([[{STORAGE:'2'}]]);
    await wrapper.get('[data-ai-confirm-run]').trigger('click');await flushPromises();
    expect(wrapper.emitted('confirmRun')).toEqual([[{STORAGE:'2'}]]);
    await wrapper.setProps({billFlow:{...billFlow,stage:'result'},projectSteps:[adopted,result],projectState:{...state,
      result:{version:'saved-run',metrics:[['总投资','10,000 元']]}},h5:{html:'<p>方案</p>',error:'',message:'',canExport:true}});
    const items = wrapper.findAll('ol > li');
    expect(items[0]!.text()).toContain('账单.zip');
    expect(items.slice(1).filter(item=>item.find('section').exists()).map(item=>item.get('section').attributes('aria-label'))).toEqual([
      '账单已采用','已保存测算结果','项目 H5 方案',
    ]);
    expect(wrapper.get('[aria-label="待确认信息"]').text()).toContain('电费单识别汇总');
    expect(wrapper.findAll('[aria-label="账单附件"]')).toHaveLength(1);
    expect(wrapper.find('.h5-full').exists()).toBe(false);
    await wrapper.setProps({
      projectState:{...state,result:null},
      billFlow:{...billFlow,confirmation:{...confirmation,ordinal:2,meter:archive.data.meters[1]!}},
    });
    const previous=wrapper.get('[aria-label="已保存测算结果"]');
    expect(previous.text()).toContain('8023');
    await previous.get('button').trigger('click');
    expect(wrapper.get('.h5-full').attributes('srcdoc')).toBe('<p>8023 方案</p>');
    expect(wrapper.text()).not.toContain('保存 H5');
  } finally { wrapper.unmount(); }
});

it("offers two system questions for a general answer about load, and submits the selected question", async () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: { ...defaults, conversation: [{ id: 1, message: "怎么估算小时负荷？", assistant: {
      kind: "ANSWER", text: "可以先从月用电量和生产排班生成负荷曲线。", citations: [],
    } }] },
  });
  const choices = wrapper.findAll('[aria-label="相关问题"] button');
  expect(choices.map(choice => choice.text())).toEqual([
    "如何在源和储模拟负荷曲线？", "如何在源和储导入实测负荷？",
  ]);
  await choices[0]!.trigger("click");
  expect(wrapper.emitted("askRelatedQuestion")).toEqual([["如何在源和储模拟负荷曲线？"]]);
});

it("renders no placeholder suggestions when the answer has no relevant next step", () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: { ...defaults, conversation: [{ id: 1, message: "为什么天空是蓝色的？", assistant: {
      kind: "ANSWER", text: "短波长的蓝光更容易被大气散射。", citations: [],
    } }] },
  });
  expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
});

it("does not distract from a missing-data workflow with tutorial suggestions", () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: { ...defaults, conversation: [{ id: 1, message: "广东省上个月的分时电价", assistant: {
      kind: "LOCAL_WORKFLOW", text: "请补充电价区域和用电类别。", citations: [],
    } }] },
  });
  expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
});

it("keeps the real PV action card as the only next-step interaction", async () => {
 const wrapper=mount(AiConversationWorkspace,{props:{...defaults,conversation:[{id:1,message:'广东东莞，每月15万度，想装光伏',assistant:{kind:'LOCAL_WORKFLOW',text:'已匹配项目地区。可以先导出基础数据，或核对推荐容量后创建项目。',citations:[],relatedQuestions:['如何在源和储生成项目方案？','如何在源和储查询分时电价？']}}],pvIntake:{models:['PV'],monthlyKwh:150000} as any,pvResolved:true}});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
 expect(wrapper.text()).toContain('导出基础数据');
 await wrapper.setProps({pvIntake:null,materialOwnership:{id:'new',source:null,text:'新资料'}});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
});

it("grounds supplied questions in the answer and hides stale suggestions after new messages or project switches", async () => {
 const wrapper=mount(AiConversationWorkspace,{props:{...defaults,projectName:'合成项目A',conversation:[{id:1,message:'怎么估算小时负荷？',assistant:{kind:'ANSWER',text:'先按月用电量和生产排班生成负荷曲线。',citations:[],relatedQuestions:['如何导入实测负荷？','如何设置团队钱包？']}}]}});
 expect(wrapper.findAll('[aria-label="相关问题"] button').map(b=>b.text())).toEqual(['如何导入实测负荷？']);
 await wrapper.setProps({conversation:[...wrapper.props('conversation'),{id:2,message:'谢谢',assistant:{kind:'ANSWER',text:'好的。',citations:[]}}]});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
 await wrapper.setProps({boardCard:optimization,boardRelated:['寻优步长如何设置？']});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(true);
 await wrapper.setProps({contextKey:'account-1:project-B',conversation:[],boardCard:undefined});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
});

it("shows only the latest sidebar suggestions and discards them on a same-project meter switch", async()=>{
 const turn={id:1,message:'怎么估算小时负荷？',assistant:{kind:'ANSWER' as const,text:'先按月用电量和排班生成负荷。',citations:[]}};
 const wrapper=mount(AiConversationWorkspace,{props:{...defaults,contextKey:'account:A:meter-1',projectName:'合成A',conversation:[turn]}});
 expect(wrapper.findAll('[aria-label="相关问题"]')).toHaveLength(1);
 await wrapper.setProps({boardCard:{page:'FINANCE',label:'财务分析',status:'已保存',rows:[]},boardRelated:['财务指标如何理解？']});
 expect(wrapper.findAll('[aria-label="相关问题"]')).toHaveLength(1);
 expect(wrapper.get('[aria-label="相关问题"]').text()).toContain('财务指标');
 await wrapper.setProps({contextKey:'account:A:meter-2'});
 expect(wrapper.find('[aria-label="相关问题"]').exists()).toBe(false);
 await wrapper.setProps({conversation:[turn,{...turn,id:2}]});
 expect(wrapper.findAll('[aria-label="相关问题"]')).toHaveLength(1);
 expect(wrapper.get('[aria-label="相关问题"]').text()).toContain('负荷');
});

it('does not invent a catalog reply for an unanswered turn with a real access error', async () => {
  const wrapper=mount(AiConversationWorkspace,{props:{
    ...defaults, retryTurn:1,accessPrompt:conversationAccessPrompt('TOP_UP'),
    conversation:[{id:1,message:'广东中山工商业电价是多少？',pending:true}],
  }});
  try {
    expect(wrapper.get('[data-ai-access-card]').text()).toContain('源力点不足');
    expect(wrapper.find('.chat-library-action').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('所需月份的分时电价');
    await wrapper.setProps({accessPrompt:null,conversationMessage:'网络暂时不可用'});
    expect(wrapper.find('.chat-library-action').exists()).toBe(false);
  }finally{wrapper.unmount();}
});

it("recovers a saved tariff question that previously had no answer", async () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: { ...defaults, retryTurn: 1, conversation: [{ id: 1, message: "广东省上个月的分时电价", pending: true }] },
  });
  expect(wrapper.get(".chat-assistant").text()).toContain("市或区县");
  expect(wrapper.text()).not.toContain("重试 AI 回答");
  await wrapper.get(".chat-library-action").trigger("click");
  expect(wrapper.emitted("openTariffLibrary")).toEqual([[expect.stringContaining("市或区县")]]);
});

it("keeps navigation and submits a distinct related question without taking a project action", async () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: {
      ...defaults,
      conversation: [
        { id: 1, message: "当前寻优步长", assistant: {
          kind: "LOCAL_WORKFLOW", text: "", citations: [], projectCard: optimization, ruleVersion: 4,
          relatedQuestions: ["步长如何设置？", " 步长如何设置？ ", "如何解读已存 IRR？", "投资步长是什么？", "第四个问题？"],
        } },
        { id: 2, message: "如何理解容量", assistant: {
          kind: "ANSWER", text: "模型说明", citations: [], ruleVersion: 5, relatedQuestions: ["在哪里查看容量？"],
        } },
      ],
    },
  });

  const answer = wrapper.get("[data-ai-project-answer]");
  const related = wrapper.findAll('[aria-label="相关问题"]');
  expect(answer.findAll('[data-ai-preview-section]').map(button=>button.text())).toEqual([
    "查看装机量与年用电量", "查看投资单价与合作结算",
  ]);
  expect(wrapper.findAll(".chat-assistant")).toHaveLength(2);
  expect(wrapper.text()).not.toMatch(/规则 v[45]/);
  expect(related.map(group => group.findAll("button").map(button => button.text()))).toEqual([["在哪里查看容量？"]]);

  await related[0]!.get("button").trigger("click");
  expect(wrapper.emitted("askRelatedQuestion")).toEqual([["在哪里查看容量？"]]);
  expect(wrapper.emitted("send")).toBeUndefined();
  expect(wrapper.emitted("previewSection")).toBeUndefined();
  await answer.get('[data-ai-preview-section="capacity-load"]').trigger("click");
  await answer.get('[data-ai-preview-section="investment-settlement"]').trigger("click");
  expect(wrapper.emitted("previewSection")).toEqual([["capacity-load"],["investment-settlement"]]);
});

it("snapshots each sidebar card's related questions when appending it to the timeline", async () => {
  const wrapper = mount(AiConversationWorkspace, {
    props: { ...defaults, boardCard: optimization, boardRelated: ["寻优问题？"] },
  });
  await wrapper.setProps({
    boardCard: { page: "FINANCE", label: "财务分析", status: "当前项目资料", rows: [] },
    boardRelated: ["财务问题？"],
  });
  const cards = wrapper.findAll("[data-project-card-summary]");
  expect(cards[0]!.find('[aria-label="相关问题"]').exists()).toBe(false);
  expect(cards[1]!.get('[aria-label="相关问题"] button').text()).toBe("财务问题？");
  await cards[1]!.get('[aria-label="相关问题"] button').trigger("click");
  expect(wrapper.emitted("askRelatedQuestion")).toEqual([["财务问题？"]]);
  expect(wrapper.emitted("send")).toBeUndefined();
});

it("renders a knowledge answer with its cited table and accepts media only for the exact excerpt", async () => {
  const citation = { articleId:"ES-ARTICLE-04", title:"储能功率和容量", version:2, sourceVersion:"v2",
    excerptId:"node-B-2", section:"功率与容量", text:"| 参数 | 单位 |\n| --- | --- |\n| 功率 | kW |", sources:[] };
  const thumbnail = "/knowledge-v2/assets/thumbs/es-04-landscape.jpg";
  const image = "/knowledge-v2/assets/covers/es-04-landscape.jpg";
  const assistant = { kind:"KNOWLEDGE" as const, text:citation.text, citations:[citation],
    knowledgeMedia:[{ articleId:citation.articleId, version:1, excerptId:citation.excerptId, thumbnail, image }] };
  const wrapper = mount(AiConversationWorkspace, {props:{...defaults, conversation:[{id:1,message:"功率单位？",assistant}]}});
  const card = wrapper.get("[data-ai-knowledge-answer]");
  expect(card.get("h3").text()).toBe("储能功率和容量");
  expect(card.get("table").text()).toContain("kW");
  expect(card.find("aside").exists()).toBe(false);
  const visuals = [
    { articleId:citation.articleId, articleVersion:2, assetId:"ci-cabinet-interior", assetVersion:"V62" as const,
      label:"一体储能柜内部", path:"/visual-v62/typical-scenes.html?scene=cabinet" as const },
    { articleId:citation.articleId, articleVersion:2, assetId:"storage-flow", assetVersion:"V62" as const,
      label:"储能层级与系统", path:"/visual-v62/typical-scenes.html?scene=big-storage" as const },
  ];
  await wrapper.setProps({ conversation:[{id:1,message:"功率单位？",assistant:{
    ...assistant, knowledgeMedia:[{...assistant.knowledgeMedia[0]!,version:2}], visualReferences:visuals,
  }}] });
  expect(card.get("aside img").attributes("src")).toBe(thumbnail);
  expect(card.findAll("aside button")).toHaveLength(1);
  await card.findAll("button").find(button=>button.text()==="查看原文")!.trigger("click");
  expect(wrapper.emitted("openKnowledgeReference")).toEqual([[citation]]);
  await wrapper.setProps({ conversation:[{id:1,message:"储能柜有 3D 吗？",assistant:{...assistant, visualReferences:visuals}}] });
  expect(card.findAll("aside button")).toHaveLength(1);
  expect(card.get("aside img").attributes("src")).toBe("/visual-v62/previews/ci-cabinet-interior.webp");
});

it('forwards the custom capacity through the actual conversation workspace without falling back to a tier',async()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,pvIntake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}},pvResolved:true,pvPhase:'CAPACITY',pvState:{busy:false,ready:true,defaultValues:[],status:'',issues:[],capacityGroups:[{model:'PV',selected:'DEFAULT',options:[{value:'DEFAULT',label:'原推荐725.4kW',available:true}]}]}}});
 try{
  await w.get('select[data-field=PV]').setValue('OTHER');
  await w.get('[data-field="PV-manual"]').setValue('100.1');
  expect(w.emitted('pvConfirm')).toBeUndefined();
  await w.get('[data-pv-intake-card] form').trigger('submit');
  expect(w.emitted('pvConfirm')).toEqual([[{}, {PV:'100.1'}]]);
 }finally{w.unmount();}
});


it('forwards an explicitly supplied missing tilt without issuing a capacity confirmation',async()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,pvIntake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}},pvResolved:true,pvPhase:'CAPACITY',pvState:{busy:false,ready:false,requiredPvTilt:true,capacityGroups:[],defaultValues:[],status:'',issues:[]}} as never});
 try{
  await w.get('[data-field="pvTiltDeg"]').setValue('10');await w.get('[data-pv-intake-card] form').trigger('submit');
  expect(w.emitted('pvPrerequisite')).toEqual([['10']]);expect(w.emitted('pvConfirm')).toBeUndefined();
 }finally{w.unmount();}
});

it('does not invent project-guide suggestions for knowledge without published follow-ups',async()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,conversation:[{id:1,message:'方案模板有哪些内容？',assistant:{kind:'KNOWLEDGE',text:'方案输出包含项目摘要与财务指标。',citations:[{articleId:'synthetic',title:'储能容量',version:1,sourceVersion:null,excerptId:'part',section:'容量',text:'合成摘录',sources:[]}]}}]}});
 try{expect(w.find('[aria-label="相关问题"]').exists()).toBe(false);}finally{w.unmount();}
});

it('does not expose a separate factory connection route even if old evidence is present',async()=>{
 const factoryLoad={schemaVersion:1 as const,loadSha256:'a'.repeat(64),coveredMeterNumbers:['SYN-A','SYN-B'],connectedMeterNumbers:null,sources:[],measuredHours:8760,missingHours:0};
 const w=mount(AiConversationWorkspace,{props:{...defaults,contextKey:'legacy',objective:'未发送草稿',projectName:'合成项目',projectState:{...blankProject,factoryLoad}}});
 try{expect(w.find('[data-factory-connection-confirm]').exists()).toBe(false);expect(w.text()).not.toContain('这套光储供哪些计量点使用');}finally{w.unmount();}
});
it('R11b reports H5 processing only while the matching task is active',async()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState:{...blankProject,result:{version:'saved',metrics:[]}},projectSteps:[{id:'saved',after:null,label:'已保存',rows:[],resultVersion:'saved'}],h5:{html:'',error:'',message:'',canExport:false,busy:false}}});
 try{
  expect(w.text()).toContain('方案暂未就绪。');expect(w.text()).not.toContain('正在使用已保存测算结果生成 H5');
  await w.setProps({h5:{html:'',error:'',message:'',canExport:false,busy:true}});expect(w.text()).toContain('正在使用已保存测算结果生成 H5');
  await w.setProps({h5:{html:'',error:'读取未完成，请重试。',message:'',canExport:false,busy:false}});expect(w.text()).toContain('读取未完成，请重试。');expect(w.text()).not.toContain('正在使用已保存测算结果生成 H5');
 }finally{w.unmount();}
});

it('does not offer a generic automatic retry on the last blocked meter',async()=>{
 const result:BillZipConversationItem={id:53,phase:'load-result',projectId:'pair',after:null,fileNames:['pair.zip'],objective:'光储',
  message:'已采用 2 个计量点的账单。',result:{individualOnly:true,rows:[],meters:[],blocked:[{label:'表一',reason:'系统与票面不一致'}]}};
 const state={...blankProject,name:'合成厂',models:['光伏','储能'],regions:['广州'],ready:true,issues:[],status:''};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectState:state,billZipItems:[result]}});
 try{
  expect(w.text()).toContain('系统与票面不一致');
  expect(w.text()).not.toContain('确认并测算');
  await w.setProps({reviewRequested:true});
  expect(w.text()).toContain('确认并测算');
 }finally{w.unmount();}
});
