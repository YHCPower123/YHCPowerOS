import {mount,flushPromises} from '@vue/test-utils';
import {afterAll,afterEach,beforeAll,it,expect,vi} from 'vitest';
import * as XLSX from 'xlsx';
import type {BillZipReviewData} from './application/billZipIntake';
import type {LocalProject} from './infrastructure/desktopBridge';
import type {SoftwareProgress} from './application/softwareUpdateWorkflow';
const api=vi.hoisted(()=>({scopes:vi.fn(),sync:vi.fn(),active:vi.fn(async()=>null),status:vi.fn(),connect:vi.fn(),logout:vi.fn(),knowledge:vi.fn(),image:vi.fn(),wechat:vi.fn(),inspectBillArchives:vi.fn(),unpackLoadArchive:vi.fn(),projects:vi.fn(async():Promise<LocalProject[]>=>[]),updates:vi.fn(),softwareCheck:vi.fn(),softwareDownload:vi.fn(),softwareInstall:vi.fn(),saveProject:vi.fn(),chat:vi.fn(),append:vi.fn(),notice:vi.fn()}));
const homeInfo = vi.hoisted(() => vi.fn());
const readTurns = vi.hoisted(() => vi.fn(async():Promise<object[]>=>[]));
vi.mock('./infrastructure/desktopBridge',async original=>{const bridge=await original<typeof import('./infrastructure/desktopBridge')>();return {...bridge,
 openCatalogUpdates:api.updates,isNativeDesktop:()=>true,availableCatalogScopes:api.scopes,listLocalProjects:api.projects,loopbackStatus:api.status,connectLoopback:api.connect,logoutLoopback:api.logout,
 invokeDesktopCommand:(name:string,args?:Record<string,unknown>)=>(name==='read_update_notice'||name==='open_desktop_download_page')&&api.notice.getMockImplementation()?api.notice(name):name==='read_knowledge_image'?api.image(args):name==='read_desktop_home_info'?homeInfo(args):name==='read_home_conversation'?readTurns():name==='read_desktop_ai_status'&&api.chat.getMockImplementation()?Promise.resolve({chat:true}):name==='ask_home_ai'&&api.chat.getMockImplementation()?api.chat(args):name==='append_home_conversation'&&api.append.getMockImplementation()?api.append(args):name==='read_public_platform_knowledge'||name==='read_platform_knowledge'?api.knowledge(name,args):name==='local_wechat_demo'?api.wechat(args):name==='inspect_desktop_bill_archives'?api.inspectBillArchives(args):name==='unpack_desktop_load_archive'?api.unpackLoadArchive(args):name==='product_account_status'?Promise.resolve({epoch:0,user:null,connected:false}):bridge.invokeDesktopCommand(name,args),
 createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),
 createProjectDraftPort:()=>({open:async()=>null,save:api.saveProject}),
 createSoftwareUpdatePort:()=>({readState:async()=>({currentVersion:'0.1.10',lastSuccessfulCheckMs:null}),check:api.softwareCheck,download:api.softwareDownload,install:api.softwareInstall}),
 createCatalogDistributionPort:()=>({syncGlobal:api.sync,activeIdentity:api.active,readActive:async()=>null})};});
import App from './App.vue';
import * as desktopMaterialPreview from './infrastructure/desktopMaterialPreview';
const dialogPolyfills = {
 showModal(this: HTMLDialogElement) { this.open = true; },
 close(this: HTMLDialogElement) { this.open = false; },
};
const missingDialogMethods = (Object.keys(dialogPolyfills) as (keyof typeof dialogPolyfills)[])
 .filter(name => typeof HTMLDialogElement.prototype[name] !== 'function');
beforeAll(()=>{
 for(const name of missingDialogMethods)
  Object.defineProperty(HTMLDialogElement.prototype,name,{configurable:true,value:dialogPolyfills[name]});
});
afterAll(()=>{
 for(const name of missingDialogMethods)Reflect.deleteProperty(HTMLDialogElement.prototype,name);
});
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
it('keeps guest text and attachments behind an inline login card without reading material',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:false});
 api.wechat.mockImplementation(async({action}:{action:string})=>action==='remembered'?null:{epoch:0,user:null,connected:false});
 const w=mount(App);
 try{
  await flushPromises();
  await w.get('textarea').setValue('东莞工厂，每月约15万度，想做光储');
  const picker=w.get('input[type=file]');
  Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['local synthetic'],'合成账单.pdf',{type:'application/pdf'})]});
  await picker.trigger('change');
  await w.get('.send-action').trigger('click');await flushPromises();
  expect(w.get('[data-ai-access-card]').text()).toContain('登录后继续');
  expect(w.find('dialog[open]').exists()).toBe(false);
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toContain('东莞工厂');
  expect(w.get('[aria-label="附件预览"]').text()).toContain('合成账单.pdf');
  expect(api.inspectBillArchives).not.toHaveBeenCalled();
  expect(api.saveProject).not.toHaveBeenCalled();
 }finally{w.unmount();api.wechat.mockReset();}
});
it('refreshes the workbench home as a guest on open and on return', async () => {
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 api.status.mockResolvedValue({environment:'staging',connected:false});
 const content = (revision: number, theme: string) => ({
  revision, theme, cards: [1, 2, 3].map(index => ({title: `卡片 ${index}`, description: `${theme} ${index}`})),
 });
 homeInfo.mockResolvedValueOnce(content(1, '首次打开')).mockResolvedValueOnce(content(2, '再次打开'));
 const w = mount(App);
 try {
  await flushPromises();
  expect(homeInfo).toHaveBeenCalledWith({countryCode:'CN'});
  expect(w.get('.approved-home-theme').text()).toBe('首次打开');
  await w.get('[data-screen=library]').trigger('click');
  await w.get('[data-screen=start]').trigger('click');
  await flushPromises();
  expect(w.get('.approved-home-theme').text()).toBe('再次打开');
  expect(w.get('.approved-quick-grid').text()).toContain('再次打开 3');
 } finally { w.unmount(); homeInfo.mockReset(); }
});
it.each(['staging', 'production'])('opens bundled samples in the ordinary workspace for guests in %s', async environment => {
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 api.status.mockResolvedValue({environment,connected:false});
 const sample:LocalProject={projectId:'50c36a00-5b7e-4185-a619-afab7afe5a9d',projectKind:'SINGLE_ENTERPRISE',
  displayName:'广东光储项目样本',createdAt:'2026-11-13T00:00:00Z',workspaceKind:'COUPLED',bundledSample:true};
 const privateProject={...sample,projectId:'other',displayName:'个人项目甲',bundledSample:false};
 api.projects.mockResolvedValue([sample,privateProject]);
 const w=mount(App,{global:{stubs:{ProjectWorkspace:true}}});
 try{
  await flushPromises();
  expect(w.findAll('[data-sidebar-project]')).toHaveLength(1);
  await w.get('[data-screen=library]').trigger('click');
  await flushPromises();
  expect(w.get('tbody').text()).toContain(sample.displayName);
  expect(w.get('tbody').text()).not.toContain('个人项目甲');
  expect(w.findAll('[data-open-project]')).toHaveLength(1);
  await w.get('[data-open-project]').trigger('click');
  await flushPromises();
  const workspace=w.getComponent({name:'ProjectWorkspace'});
  expect(workspace.props('projectId')).toBe(sample.projectId);
  expect(workspace.props('ports').resident).toBeTruthy();
  expect(workspace.props('ports').formal).toBeTruthy();
  expect(w.find('dialog.wechat-dialog').exists()).toBe(false);
 } finally {api.projects.mockResolvedValue([]);w.unmount();}
});
it.each(['staging','production'])('opens the authorized installed tariff catalog before any network package probe in %s',async(environment)=>{
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 const origin=environment==='production'?'https://yhcpower.com':'https://staging.example.com';
 const scope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']};
 api.status.mockResolvedValue({environment,origin,connected:true});
 api.scopes.mockResolvedValue([scope]);
 api.sync.mockRejectedValue('LOOPBACK_ENTRY_MISMATCH');
 const w=mount(App);
 try {
  await flushPromises();
  expect(api.active).toHaveBeenCalledWith(scope);
  expect(api.sync).not.toHaveBeenCalled();
 } finally {w.unmount();}
});
const updateScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']};
const updateSettings={revision:1,startupDelayMinutes:10,checkMode:'EVERY_STARTUP',intervalDays:null};
const candidate={id:'pending',currentVersion:'0.1.10',version:'0.1.11',notes:'版本说明',sizeBytes:1024};
const updateIcon='[data-action="open-updates"]';
const updateDialog='[role="dialog"][aria-labelledby="software-update-title"]';

function setUpdateEnvironment(environment:string, software:boolean, check:ReturnType<typeof vi.fn>, apply:ReturnType<typeof vi.fn>) {
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 vi.stubEnv('VITE_PRODUCT_SOFTWARE_UPDATE',software?'1':'0');
 api.status.mockResolvedValue({environment,origin:environment==='production'?'https://yhcpower.com':'https://staging.example.com',connected:true});
 api.scopes.mockResolvedValue([updateScope]);
 api.updates.mockResolvedValue({context:{key:environment,sessionEpoch:3},port:{readState:async()=>({settings:updateSettings,lastSuccessfulCheckMs:null}),check,commitSuccess:vi.fn()},apply});
 api.softwareCheck.mockResolvedValue({currentVersion:'0.1.10',candidate,checkedAtMs:1});
}

it.each(['staging','production'])('automatically applies published catalog and plugin updates from the top icon in data-only %s',async environment=>{
 const appliedCategories=['MECHANISM_PRICE','OPTIMIZATION_ANALYSIS_PLUGIN','FINANCIAL_CALCULATION_PLUGIN'];
 const check=vi.fn(async()=>({settings:updateSettings,changedCategories:appliedCategories}));
 const apply=vi.fn(async()=>({installedIdentity:null,appliedCategories,changedCategories:[],failure:null}));
 setUpdateEnvironment(environment,false,check,apply);
 const w=mount(App);
 try {
  await flushPromises();
  await w.get(updateIcon).trigger('click');
  await flushPromises();
  expect(api.updates).toHaveBeenCalledWith(updateScope);
  expect(check).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledOnce();
  expect(api.softwareCheck).not.toHaveBeenCalled();
  expect(w.get(updateIcon).attributes('data-catalog-update-state')).toBe('current');
  expect(w.find(updateDialog).exists()).toBe(false);
  await w.get(updateIcon).trigger('click');
  const panel=w.get(updateDialog);
  expect(panel.get('[data-updated-categories]').findAll('li').map(row=>row.text())).toEqual(['机制电价','寻优分析','财务测算']);
  expect(panel.find('[data-software-install]').exists()).toBe(false);
 }finally{w.unmount();}
});

it('checks both channels, shows verified download progress, and restarts directly from an unsaved project',async()=>{
 const check=vi.fn(async()=>({settings:updateSettings,changedCategories:['LOAD_POLICY']}));
 const apply=vi.fn(async()=>({installedIdentity:null,appliedCategories:['LOAD_POLICY'],changedCategories:[],failure:null}));
 setUpdateEnvironment('staging',true,check,apply);
 const project:LocalProject={projectId:'50c36a00-5b7e-4185-a619-afab7afe5a9d',projectKind:'SINGLE_ENTERPRISE',
  displayName:'存量项目',createdAt:'2026-11-13T00:00:00Z',bundledSample:true};
 api.projects.mockResolvedValue([project]);
 let verifyDownload!:()=>void;
 api.softwareDownload.mockImplementationOnce((_id:string,onProgress:(progress:SoftwareProgress)=>void)=>{
  onProgress({downloadedBytes:512,totalBytes:1024});
  return new Promise<void>(resolve=>{verifyDownload=resolve;});
 });
 api.softwareInstall.mockResolvedValue(undefined);
 const w=mount(App);
 try {
  await flushPromises();
  await w.get('[data-sidebar-project]').trigger('click');
  await flushPromises();
  await w.get('input[aria-label="项目名称"]').setValue('尚未手动保存的项目名称');
  expect(w.get('main').text()).toContain('当前修改尚未保存。');
  await w.get(updateIcon).trigger('click');
  await flushPromises();
  expect(check).toHaveBeenCalledOnce();
  expect(api.softwareCheck).toHaveBeenCalledWith({key:'staging',sessionEpoch:3});
  expect(apply).toHaveBeenCalledOnce();
  expect(api.softwareDownload).toHaveBeenCalledWith('pending',expect.any(Function));
  expect(w.get(updateIcon).attributes('aria-busy')).toBe('true');
  expect(w.get(updateIcon).text()).toContain('50%');
  expect(w.find(updateDialog).exists()).toBe(false);
  verifyDownload();
  await flushPromises();
  expect(w.get(updateIcon).attributes('data-catalog-update-state')).toBe('restart');
  expect(w.get(updateIcon).text()).toBe('待重启');
  expect(w.get(updateIcon).attributes('aria-label')).toContain('还没有安装');
  await w.get(updateIcon).trigger('click');
  const panel=w.get(updateDialog);
  expect(panel.get('[data-updated-categories]').text()).toContain('负荷配置');
  expect(panel.text()).toContain('0.1.11');
  const restart=panel.get('[data-software-install]');
  expect(restart.text()).toBe('重启升级');
  expect(restart.attributes('disabled')).toBeUndefined();
  await restart.trigger('click');
  await flushPromises();
  expect(api.softwareInstall).toHaveBeenCalledExactlyOnceWith('pending');
  expect(api.saveProject).not.toHaveBeenCalled();
 }finally{api.projects.mockResolvedValue([]);w.unmount();}
});

it.each([[true,true],[false,true],[true,false]])('starts the announced update from the notice (updates inside %s, signed in %s)',async(software,connected)=>{
 const check=vi.fn(async()=>({settings:updateSettings,changedCategories:[]}));
 setUpdateEnvironment('staging',software,check,vi.fn());
 if(!connected)api.status.mockResolvedValue({environment:'staging',origin:'https://staging.example.com',connected:false});
 api.wechat.mockImplementation(async({action}:{action:string})=>action==='remembered'?null:{epoch:0,user:null,connected:false});
 api.notice.mockImplementation(async(name:string)=>name==='read_update_notice'
  ?{currentVersion:'0.1.10',notice:{version:'0.1.11',notes:'版本说明',sizeBytes:1024}}:undefined);
 api.softwareDownload.mockResolvedValue(undefined);
 const w=mount(App);
 try {
  await flushPromises();
  expect(w.get('[data-update-notice]').text()).toContain('源和储 0.1.11 可以更新了');
  await w.get('[data-update-now]').trigger('click');
  await flushPromises();
  if(software&&connected){
   expect(api.softwareDownload).toHaveBeenCalledWith('pending',expect.any(Function));
   expect(api.notice).not.toHaveBeenCalledWith('open_desktop_download_page');
   await w.get('[data-update-restart]').trigger('click');
   await flushPromises();
   expect(api.softwareInstall).toHaveBeenCalledExactlyOnceWith('pending');
  }else{
   expect(api.softwareDownload).not.toHaveBeenCalled();
   // Only a build that cannot update itself leads to the web page; a guest signs in first.
   if(software)expect(api.notice).not.toHaveBeenCalledWith('open_desktop_download_page');
   else expect(api.notice).toHaveBeenCalledWith('open_desktop_download_page');
  }
 }finally{w.unmount();api.notice.mockReset();api.wechat.mockReset();}
});
it.each(['session','scopes','updates'] as const)('updates inside although %s are still being read when the notice is clicked',async slow=>{
 setUpdateEnvironment('staging',true,vi.fn(async()=>({settings:updateSettings,changedCategories:[]})),vi.fn());
 let go!:()=>void;const gate=new Promise<void>(resolve=>{go=resolve;});
 const read=slow==='session'?api.status:slow==='scopes'?api.scopes:api.updates;
 const answer=read.getMockImplementation()!;
 read.mockImplementation(async(...args:unknown[])=>{await gate;return answer(...args);});
 api.notice.mockImplementation(async(name:string)=>name==='read_update_notice'
  ?{currentVersion:'0.1.10',notice:{version:'0.1.11',notes:'',sizeBytes:0}}:undefined);
 api.softwareDownload.mockResolvedValue(undefined);
 const w=mount(App);
 try {
  await flushPromises();
  await w.get('[data-update-now]').trigger('click');
  await flushPromises();
  expect(w.get('[data-update-notice] [role=status]').text()).toBe('正在准备更新…');
  go();await flushPromises();await flushPromises();
  expect(api.softwareDownload).toHaveBeenCalledWith('pending',expect.any(Function));
  expect(api.notice).not.toHaveBeenCalledWith('open_desktop_download_page');
  expect(w.find('[data-update-restart]').exists()).toBe(true);
 }finally{w.unmount();api.notice.mockReset();}
});
it('shows update failures, retains successful data categories and retries the verified software channel',async()=>{
 const check=vi.fn()
  .mockResolvedValueOnce({settings:updateSettings,changedCategories:['WEATHER_RESOURCE','LOAD_POLICY']})
  .mockResolvedValueOnce({settings:updateSettings,changedCategories:['LOAD_POLICY']});
 const apply=vi.fn()
  .mockResolvedValueOnce({installedIdentity:null,appliedCategories:['WEATHER_RESOURCE'],changedCategories:['LOAD_POLICY'],failure:{stage:'INDEPENDENT',code:'LOAD_RESPONSE_FAILED'}})
  .mockResolvedValueOnce({installedIdentity:null,appliedCategories:['LOAD_POLICY'],changedCategories:[],failure:null});
 setUpdateEnvironment('staging',true,check,apply);
 api.softwareDownload.mockRejectedValueOnce('SOFTWARE_CDN_DOWNLOAD_FAILED').mockResolvedValueOnce(undefined);
 const w=mount(App);
 try {
  await flushPromises();
  await w.get(updateIcon).trigger('click');
  await flushPromises();
  expect(w.get(updateIcon).attributes('data-catalog-update-state')).toBe('failed');
  await w.get(updateIcon).trigger('click');
  const panel=w.get(updateDialog);
  expect(panel.text()).toContain('CDN 下载未完成');
  expect(panel.text()).not.toContain('LOAD_RESPONSE_FAILED');
  expect(panel.get('[data-updated-categories]').text()).toBe('气象与资源');
  expect(panel.find('[data-software-install]').exists()).toBe(false);
  await panel.get('[data-check-updates]').trigger('click');
  await flushPromises();
  expect(apply).toHaveBeenCalledTimes(2);
  expect(api.softwareDownload).toHaveBeenCalledTimes(2);
  expect(panel.get('[data-updated-categories]').findAll('li').map(row=>row.text())).toEqual(['气象与资源','负荷配置']);
  expect(panel.get('[data-software-install]').text()).toBe('重启升级');
 }finally{w.unmount();}
});
it('keeps a verified software download available when a later channel check fails',async()=>{
 const check=vi.fn()
  .mockRejectedValueOnce(Error('LOOPBACK_NETWORK_FAILED'))
  .mockResolvedValueOnce({settings:updateSettings,changedCategories:[]});
 const apply=vi.fn();
 setUpdateEnvironment('staging',true,check,apply);
 api.softwareCheck.mockResolvedValueOnce({currentVersion:'0.1.10',candidate,checkedAtMs:1})
  .mockRejectedValueOnce('SOFTWARE_CHECK_FAILED');
 api.softwareDownload.mockResolvedValueOnce(undefined);
 const w=mount(App);
 try {
  await flushPromises();
  await w.get(updateIcon).trigger('click');
  await flushPromises();
  await w.get(updateIcon).trigger('click');
  const panel=w.get(updateDialog);
  expect(panel.get('[data-software-install]').text()).toBe('重启升级');
  await panel.get('[data-check-updates]').trigger('click');
  await flushPromises();
  expect(panel.text()).toContain('软件更新检查失败');
  expect(panel.get('[data-software-install]').text()).toBe('重启升级');
  expect(api.softwareDownload).toHaveBeenCalledOnce();
  expect(apply).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('switches to chat while recognizing a mixed ZIP and separates the factory load from bill details',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});
 api.scopes.mockResolvedValue([]);
 api.wechat.mockResolvedValue({epoch:0,user:null,connected:false});
 let finish!: (data:BillZipReviewData)=>void;
 api.inspectBillArchives.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const w=mount(App);
 try {
  await flushPromises();
  const input=w.get('main textarea');
  await input.setValue('请整理电费单');
  const file = new File(['zip-data'], '合成账单.zip');
  const archiveBytes = new ArrayBuffer(8);
  Object.defineProperty(file, 'arrayBuffer', { value: async () => archiveBytes });
  await input.trigger('paste',{clipboardData:{files:[file]}});
  await input.trigger('keydown',{key:'Enter'});await flushPromises();
  expect(api.inspectBillArchives).not.toHaveBeenCalled();
  const ownership=w.get('[aria-label="资料归属确认"]');await ownership.get('input[value="NEW"]').setValue(true);await ownership.get('form').trigger('submit');
  await vi.waitFor(()=>expect(api.inspectBillArchives).toHaveBeenCalledOnce());
  expect(w.get('main h1').text()).toBe('AI 对话');
  expect(w.get('main .chat-user').text()).toContain('合成账单.zip');
  expect(w.get('main .chat-user').text()).toContain('请整理电费单');
  expect(w.get('main .chat-archive-reply').text()).toContain('正在识别电费单');
  expect(w.find('dialog[open]').exists()).toBe(false);
  const loadRows: unknown[][] = [['电力用户编码','电力用户名称','用电日期','分时','实际用电量（兆瓦时）']];
  for (let hour = 0; hour < 30 * 24; hour++) {
    loadRows.push(['ACCOUNT','合成企业','202506'+String(Math.floor(hour/24)+1).padStart(2,'0'),
      String(hour%24).padStart(2,'0')+':00',hour===0?'2.200123':'0']);
  }
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(loadRows),'逐时电量');
  api.unpackLoadArchive.mockResolvedValueOnce([{name:'分时数据.xlsx',base64:XLSX.write(workbook,{type:'base64',bookType:'xlsx'})}]);
  const source={pdfSha256:'fixture',page:1,start:'2025-06-01',end:'2025-06-30'};
  const row={month:'2025-06',totalKwh:'1300.123',bandKwh:['0','600','400.123','300',null],
    bandPrices:[null,'1.015','0.65','0.3',null],sources:[source],maxDemandKw:'20',demandSources:[source]};
  finish({pdfFiles:2,duplicates:1,unreadablePdfs:0,
    attachmentMembers:{workbooks:1,images:1,other:0,workbookArchives:[0]},
    meters:[{key:'one',number:'00008023',suffix:'8023',months:[row],customerName:'合成企业'},
      {key:'two',number:'00008036',suffix:'8036',months:[{...row,totalKwh:'900'}],customerName:'合成企业'}],
    usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}});
  await vi.waitFor(()=>expect(w.find('[aria-label="逐时负荷核对"]').exists()).toBe(true));
  expect(api.unpackLoadArchive).toHaveBeenCalledExactlyOnceWith(archiveBytes);
  expect(w.get('[aria-label="逐时负荷核对"]').text()).toContain('全厂实测负荷');
  expect(w.get('[aria-label="逐时负荷核对"]').text()).toContain('2,200.12 kWh');
  const card=w.get('section[aria-label="电费单识别汇总"]');
  expect(card.text()).toContain('2 份');
  expect(card.text()).toContain('2 个');
  expect(card.text()).toContain('1 个');
  expect(w.find('dialog[open]').exists()).toBe(false);
   expect(card.findAll('button').find(button=>button.text()==='确认全部资料，创建项目')!.attributes('disabled')).toBeDefined();
  expect(card.find('select').exists()).toBe(false);
  const meterButtons=card.get('[aria-label="计量点"]').findAll('button');
   expect(meterButtons.map(button=>button.text())).toEqual(['计量点合计','计量点1（8023）','计量点2（8036）']);
  expect(meterButtons[0]!.attributes('aria-pressed')).toBe('true');
   expect(card.get('[aria-label="所选计量点年度汇总"]').text()).toContain('2,200.12 kWh');
   await meterButtons[1]!.trigger('click');
   expect(card.get('[aria-label="所选计量点年度汇总"]').text()).toContain('1,300.12 kWh');
  expect(card.text()).toContain('20.00 kW');
   expect(card.text()).toContain('一次确认全部 2 个计量点');
   await meterButtons[2]!.trigger('click');
  expect(card.text()).toContain('900.00 kWh');
  await meterButtons[0]!.trigger('click');
  expect(w.find('dialog[open]').exists()).toBe(false);
  await card.get('button[aria-haspopup=dialog]').trigger('click');
  const dialog=w.get('dialog[open]');
  expect(dialog.text()).toContain('逐月账单明细');
  expect(dialog.text()).toContain('0.00 / —');
  expect(dialog.text()).toContain('— / —');
  await dialog.get('button').trigger('click');
  expect(w.find('dialog[open]').exists()).toBe(false);
  expect(w.get('main h1').text()).toBe('AI 对话');
  expect(meterButtons[0]!.attributes('aria-pressed')).toBe('true');
 }finally{w.unmount();}
});
it('uses Native fixed origin and authorized four-feature scope only after explicit connection',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');vi.stubEnv('VITE_CATALOG_ORIGIN','https://untrusted.example');
 const disconnected={environment:'staging',origin:'http://localhost:18302',connected:false};
 const connected={...disconnected,connected:true};api.status.mockResolvedValue(disconnected);api.connect.mockResolvedValue(connected);api.logout.mockResolvedValue(disconnected);
 const scopes=['CN','VN'].map(countryCode=>({countryCode,scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']}));api.scopes.mockResolvedValue(scopes);api.sync.mockRejectedValue('LOOPBACK_HTTP_503');
 const w=mount(App);await flushPromises();expect(api.sync).not.toHaveBeenCalled();
 await w.get('[data-screen=account]').trigger('click');await flushPromises();
 expect(w.find('.account-access-dialog').exists()).toBe(true);
 await w.get('.account-access-dialog input[type=password]').setValue('SYNTHETIC_ONLY');api.status.mockResolvedValue(connected);await w.get('.account-access-dialog form').trigger('submit');await flushPromises();
 expect(api.sync).toHaveBeenCalledWith(disconnected.origin,scopes[0]);
 expect(w.find('.account-access-dialog').exists()).toBe(false);
 await w.get('[data-screen=account]').trigger('click');await flushPromises();
 expect(w.find('.account-access-dialog').exists()).toBe(false);
 expect(w.get('main').findComponent({name:'ProductAccountPage'}).exists()).toBe(true);
 expect(w.get('main [data-loopback-logout]').text()).toContain('退出');
 const accountNavigation='nav[aria-label="账户栏目"]';
 expect(w.get('main').find(accountNavigation).exists()).toBe(false);
 const accountTabs=w.get(`#approved-context-sidebar ${accountNavigation}`).findAll('button');
 expect(accountTabs.map(button=>button.text())).toEqual(['账户总览','专属版本','我的团队','推广收益','消费记录','其他设置']);
 expect(accountTabs[0]?.attributes('aria-current')).toBe('page');
 await accountTabs.find(button=>button.text()==='专属版本')!.trigger('click');
 expect(w.get('main #edition-heading').text()).toBe('专属版本');
 expect(accountTabs[1]?.attributes('aria-current')).toBe('page');
 await w.get('.approved-sidebar-toggle').trigger('click');
 expect(w.find(accountNavigation).exists()).toBe(false);
 expect(w.get('main #edition-heading').text()).toBe('专属版本');
 await w.get('.approved-sidebar-toggle').trigger('click');
 expect(w.get(`#approved-context-sidebar ${accountNavigation} [aria-current="page"]`).text()).toBe('专属版本');
 const selectAccountSection=(label:string)=>w.get(accountNavigation).findAll('button').find(button=>button.text()===label)!.trigger('click');
 await selectAccountSection('其他设置');
 const font=w.get('select[aria-label="界面字体"]');
 await font.setValue('large');
 expect(w.get('.product-shell').classes()).toContain('font-size-large');
 await font.setValue('medium');
 await selectAccountSection('账户总览');
 api.status.mockResolvedValue(disconnected);await w.get('[data-loopback-logout]').trigger('click');await flushPromises();expect(w.text()).toContain('未连接');
 expect(api.logout).toHaveBeenCalledOnce();
 expect(w.find('.account-access-dialog').exists()).toBe(false);
 await w.get('[data-screen=account]').trigger('click');await flushPromises();
 expect(w.find('.account-access-dialog input[type=password]').exists()).toBe(true);
 expect(w.findComponent({name:'ProjectInfoDialog'}).props('catalog')).toBeNull();expect(w.html()).not.toContain('SYNTHETIC_ONLY');w.unmount();
});
it('401 expiry clears catalog eligibility and connection status without changing the saved project',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');const status={environment:'staging',origin:'http://localhost:18302',connected:true};api.status.mockResolvedValue(status);api.scopes.mockImplementation(()=>new Promise(()=>{}));
 const w=mount(App);await flushPromises();
 await w.get('[data-screen=account]').trigger('click');await flushPromises();
 expect(w.find('main [data-loopback-logout]').exists()).toBe(true);
 window.dispatchEvent(new Event('yhcpower:loopback-expired'));await flushPromises();
 expect(w.text()).toContain('未连接');expect(w.findComponent({name:'ProjectInfoDialog'}).props('catalog')).toBeNull();expect(api.sync).not.toHaveBeenCalled();w.unmount();
});

it('opens the single local QR dialog from Account and keeps developer access out of the account center',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:false});
 api.wechat.mockImplementation(({action})=>Promise.resolve(action==='start'
  ?{challengeId:'a'.repeat(32),scanPath:'/api/v2/account/wechat-demo/mobile/'+'a'.repeat(32),qrImage:'data:image/png;base64,AA==',expiresAt:'2026-11-10T00:00:00Z'}
  :action==='remembered'?null:{epoch:0,user:null,connected:false}));
 const w=mount(App);
 try {
  await flushPromises();
  await w.get('[data-screen=account]').trigger('click');await flushPromises();
  expect(api.wechat).toHaveBeenCalledWith({action:'remembered',body:{}});
  const dialog=w.get('dialog.wechat-dialog');
  expect(dialog.text()).toContain('登录源和储');
  expect(dialog.text()).toContain('在本机保持登录 7 天');
  expect(dialog.get('input[type=checkbox]').element).toHaveProperty('checked',false);
  expect(w.find('.account-access-dialog').exists()).toBe(false);
  expect(dialog.find('input[type=password]').exists()).toBe(false);
  expect(api.connect).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('opens account overview after connecting with the local development credential',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false,credentialSaved:true};
 const connected={...disconnected,connected:true,subjectDisplayName:'本机联调用户'};
 api.status.mockResolvedValue(disconnected);
 api.connect.mockResolvedValue(connected);
 api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(({action})=>Promise.resolve(action==='start'
  ?{challengeId:'b'.repeat(32),scanPath:'/api/v2/account/wechat-demo/mobile/'+'b'.repeat(32),qrImage:'data:image/png;base64,AA==',expiresAt:'2026-11-10T00:00:00Z'}
  :action==='remembered'?null:{epoch:0,user:null,connected:false}));
 const w=mount(App);
 try {
  await flushPromises();
  await w.findAll('button').find(button=>button.text()==='登录后查看项目')!.trigger('click');
  await flushPromises();
  api.status.mockResolvedValue(connected);
  await w.get('dialog.wechat-dialog .local-acceptance-access form').trigger('submit');
  await flushPromises();
  expect(api.connect).toHaveBeenCalledWith(null,true);
  expect(w.find('dialog.wechat-dialog').exists()).toBe(false);

  await w.get('[data-screen=account]').trigger('click');
  await flushPromises();
  expect(w.find('dialog.wechat-dialog').exists()).toBe(false);
  expect(w.get('main .account-metrics dd').text()).toBe('本机联调用户');
  expect(w.find('main #directory-access-heading').exists()).toBe(false);
  expect(w.find('main [data-account-form]').exists()).toBe(false);

  api.status.mockResolvedValue(disconnected);
  window.dispatchEvent(new Event('yhcpower:loopback-expired'));
  await flushPromises();
  expect(w.get('main .account-metrics dd').text()).toBe('访客');
  await w.get('[data-screen=account]').trigger('click');
  await flushPromises();
  expect(w.find('dialog.wechat-dialog').exists()).toBe(true);
 }finally{w.unmount();}
});

it.each([true,false])('finishes local directory authorization from one QR confirmation (success: %s)',async success=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false,credentialSaved:true};
 const account={epoch:1,user:{userId:'demo-user',loginName:'wx-demo-fixture',displayName:'合成用户'},connected:true};
 api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 let finish!:()=>void;
 api.wechat.mockImplementation(async({action})=>{
  if(action==='connect-directory')return new Promise((resolve,reject)=>{finish=()=>success
   ?resolve({...disconnected,connected:true}):reject('LOOPBACK_NETWORK_FAILED');});
  if(action==='start')return {challengeId:'a'.repeat(32),scanPath:'/api/v2/account/wechat-demo/mobile/'+'a'.repeat(32),qrImage:'data:image/png;base64,AA==',expiresAt:'2026-11-11T00:00:00Z'};
  return false;
 });
 const w=mount(App);
 try {
  await flushPromises();
  await w.findAll('button').find(button=>button.text()==='登录后查看项目')!.trigger('click');
  await flushPromises();
  expect(api.projects).not.toHaveBeenCalled();
  w.getComponent({name:'WechatDemoSignIn'}).vm.$emit('signedIn',account);
  await flushPromises();
  expect(api.wechat).toHaveBeenCalledWith({action:'connect-directory',body:{}});
  expect(api.connect).not.toHaveBeenCalled();
  expect(w.get('dialog').text()).toContain('登录成功');
  expect(api.projects).not.toHaveBeenCalled();
  if(success)api.status.mockResolvedValue({...disconnected,connected:true});
  finish();await flushPromises();
  expect(w.find('dialog.wechat-dialog').exists()).toBe(false);
  if(success){
   expect(api.projects).toHaveBeenCalledOnce();
   expect(w.text()).not.toContain('登录后查看项目');
   expect(w.find('dialog.account-access-dialog').exists()).toBe(false);
  }else{
   expect(api.projects).not.toHaveBeenCalled();
   expect(w.get('dialog.account-access-dialog').text()).toContain('扫码已确认');
   expect(w.get('dialog.account-access-dialog button.account-access-dialog__primary').text()).toBe('重试连接');
   expect(w.find('dialog.account-access-dialog input[type=password]').exists()).toBe(false);
  }
 }finally{w.unmount();}
});

it.each([true,false])('renews a remembered session without consulting official follow (legacy flag: %s)',async following=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false,credentialSaved:true};
 api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(async({action})=>{
  if(action==='restore')throw Error('ACCOUNT_NETWORK_FAILED');
  if(action==='remembered')return {displayName:'合成用户'};
  if(action==='remembered-follow')return {followStatus:following?'followed':'unfollowed',followQrImage:following?null:'data:image/svg+xml;base64,AA=='};
  if(action==='resume')return {epoch:1,user:{userId:'demo-user',loginName:'wx-demo-fixture',displayName:'合成用户'},connected:true};
  if(action==='connect-directory')return {...disconnected,connected:true};
 });
 const w=mount(App);
 try{
  await flushPromises();
  expect(api.wechat.mock.calls.map(([args])=>args.action)).toEqual(['restore']);
  await w.get('[data-screen=account]').trigger('click');await flushPromises();
  const dialog=w.get('dialog.wechat-dialog');
  expect(dialog.find('img[alt="源和储服务号关注二维码"]').exists()).toBe(false);
  expect(dialog.text()).not.toContain('公众号');
  expect(dialog.find('img[alt="微信登录二维码"]').exists()).toBe(false);
  expect(dialog.get('.remembered-avatar').text()).toBe('合成');
  expect(dialog.get('.remembered-account strong').text()).toBe('合成用户');
  await dialog.findAll('button').find(button=>button.text()==='登录')!.trigger('click');await flushPromises();
  expect(api.wechat.mock.calls.map(([args])=>args.action).filter(action=>action!=='overview')).toEqual(['restore','remembered','resume','connect-directory']);
  expect(api.connect).not.toHaveBeenCalled();
  expect(api.projects).toHaveBeenCalledOnce();
  expect(w.find('dialog.wechat-dialog, dialog.account-access-dialog').exists()).toBe(false);
 }finally{w.unmount();}
});

it('lists 15 entries per knowledge category, reveals batches, and opens titles through the shared permission flow',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:false});
 api.wechat.mockResolvedValue(false);
 const cards=Array.from({length:32},(_,index)=>({id:`base-${index+1}`,title:`基础条目 ${index+1}`,categoryId:'base',kind:'KNOWLEDGE',version:1,
  summary:'摘要',layers:[{id:'A',text:`正文 ${index+1}`}],sources:[],externalSource:null,visibility:'GUEST',canRead:true}));
 const locked={...cards[0],id:'locked',title:'登录条目',categoryId:'restricted',layers:[],visibility:'LOGIN',canRead:false};
 api.knowledge.mockImplementation((name:string)=>name==='read_platform_knowledge'?Promise.resolve(null):Promise.resolve({
  schemaVersion:1,revision:2,audience:'GUEST',retrieval:[],cards:[...cards,locked],
  categories:[{id:'base',label:'基础知识',position:1},{id:'restricted',label:'受限知识',position:2}],
 }));
 const w=mount(App,{attachTo:document.body});
 try {
  await w.get('[data-screen=knowledge]').trigger('click');await flushPromises();
  const base=w.get('[data-knowledge-group=base]');
  const entries=()=>base.findAll('[data-knowledge-article]');
  expect(entries()).toHaveLength(15);
  const restricted=w.get('[data-knowledge-group=restricted]');
  expect(restricted.find('[data-knowledge-more]').exists()).toBe(false);
  await base.get('[data-knowledge-more]').trigger('click');
  expect(entries()).toHaveLength(30);
  const category=base.get('.knowledge-nav-category');
  const list=base.get('ul');
  await category.trigger('click');
  expect(list.isVisible()).toBe(false);
  expect(category.attributes('aria-expanded')).toBe('false');
  expect(restricted.get('ul').isVisible()).toBe(true);
  expect(w.get('main').findAll('[aria-label="查看登录条目"]')).toHaveLength(0);
  await category.trigger('click');
  expect(list.isVisible()).toBe(true);
  expect(category.attributes('aria-expanded')).toBe('true');
  expect(entries()).toHaveLength(30);
  await category.trigger('click');
  expect(list.isVisible()).toBe(false);
  await category.trigger('click');
  expect(list.isVisible()).toBe(true);
  await base.get('[data-knowledge-more]').trigger('click');
  expect(entries()).toHaveLength(32);
  expect(base.find('[data-knowledge-more]').exists()).toBe(false);
  await base.get('[data-knowledge-article=base-31]').trigger('click');
  expect(w.get('main').text()).toContain('正文 31');
  expect(base.get('[data-knowledge-article=base-31]').attributes('aria-current')).toBe('page');
  await w.get('[data-knowledge-article=locked]').trigger('click');
  expect(w.find('dialog.wechat-dialog').exists()).toBe(true);
  expect(w.get('main').text()).not.toContain('正文 1');
 } finally { w.unmount(); }
});


it.each([false,true])('retires knowledge images across a continuous connected account switch, pending=%s',async pending=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([updateScope]);
 const entry={id:'ES-GUIDE',title:'Shared protected reading',categoryId:'base',kind:'KNOWLEDGE',version:1,sourceVersion:null,visibility:'LOGIN',canRead:true,summary:'shared',layers:[{id:'A',text:'body'}],sources:[],externalSource:null,publishedAt:'2026-11-24T00:00:00Z',reader:{thumbnail:'/knowledge-v2/assets/thumbs/es-guide-landscape.jpg',image:'/knowledge-v2/assets/covers/es-guide-landscape.jpg'}};
 const snapshot={schemaVersion:1,revision:81,categories:[{id:'base',label:'Base',position:1}],cards:[entry],retrieval:[]};
 api.knowledge.mockImplementation(async(name:string)=>name==='read_platform_knowledge'?snapshot:{...snapshot,audience:'GUEST',cards:[{...entry,canRead:false,layers:[],reader:{thumbnail:entry.reader.thumbnail}}]});
 const Original=globalThis.URL,make=vi.fn(()=> 'blob:account-a-cover'),revoke=vi.fn();vi.stubGlobal('URL',class extends Original{static createObjectURL=make;static revokeObjectURL=revoke;});
 let complete!:(value:ArrayBuffer)=>void;const jpeg=new Uint8Array([255,216,255,224,255,217]).buffer;
 api.image.mockImplementation(()=>pending?new Promise(resolve=>{complete=resolve;}):Promise.resolve(jpeg));
 const w=mount(App);
 try{
  await flushPromises();(w.vm as unknown as {productAccountChanged:(s:unknown)=>void}).productAccountChanged({epoch:1,user:{userId:'account-a',loginName:'a',displayName:'A'},connected:true});
  await w.get('[data-screen=knowledge]').trigger('click');await flushPromises();
  await w.get('[aria-label="查看Shared protected reading"]').trigger('click');
  await w.get('[aria-label="放大横版总览图"]').trigger('click');await flushPromises();
  await w.get('.knowledge-image-dialog img').trigger('error');await flushPromises();
  if(!pending)expect(w.get('.knowledge-image-dialog img').attributes('src')).toBe('blob:account-a-cover');
  (w.vm as unknown as {productAccountChanged:(s:unknown)=>void}).productAccountChanged({epoch:2,user:{userId:'account-b',loginName:'b',displayName:'B'},connected:true});await flushPromises();
  if(pending){complete(jpeg);await flushPromises();expect(make).not.toHaveBeenCalled();}else expect(revoke).toHaveBeenCalledWith('blob:account-a-cover');
  expect(w.find('.knowledge-image-dialog img').exists()).toBe(false);
  expect(w.getComponent({name:'KnowledgeWorkspace'}).props('connected')).toBe(true);
 }finally{w.unmount();vi.unstubAllGlobals();}
});


it('restores a verified saved session on startup and reconnects the same account directory',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:false});
 const account={epoch:1,user:{userId:'12345678-0000-4000-8000-000000000068',loginName:'wx-demo-aaaaaaaaaaaaaaaaaaaa',displayName:'重开合成账号'},connected:true};
 api.wechat.mockImplementation(async({action}:{action:string})=>{if(action==='restore')return account;if(action==='connect-directory')return {environment:'local',origin:'http://127.0.0.1:18205',connected:true,subjectDisplayName:'重开合成账号'};throw Error('Unexpected auth operation');});
 api.scopes.mockResolvedValue([]);
 const w=mount(App);
 try{await flushPromises();expect(w.get('[data-screen=account]').attributes('title')).toBe('重开合成账号');expect(api.wechat.mock.calls.map(([args])=>args.action)).toEqual(['restore','connect-directory']);expect(w.find('dialog.wechat-dialog').exists()).toBe(false);expect(api.saveProject).not.toHaveBeenCalled();}finally{w.unmount();api.wechat.mockReset();}
});


it('keeps startup offline failure on the workbench without claiming a logged-in account',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:false});
 api.wechat.mockRejectedValue(Error('ACCOUNT_NETWORK_FAILED'));const w=mount(App);
 try{await flushPromises();expect(w.get('[data-screen=account]').attributes('title')).toBe('账户中心');expect(w.find('dialog.wechat-dialog').exists()).toBe(false);expect(api.wechat.mock.calls.map(([args])=>args.action)).toEqual(['restore']);expect(api.saveProject).not.toHaveBeenCalled();}finally{w.unmount();api.wechat.mockReset();}
});

it('queues manual sign-in through startup restore and its pending directory connection',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false};api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 let finishRestore!:(value:unknown)=>void,finishDirectory!:(value:unknown)=>void;const restoring=new Promise(resolve=>{finishRestore=resolve;}),connecting=new Promise(resolve=>{finishDirectory=resolve;});let connections=0;
 api.wechat.mockImplementation(async({action}:{action:string})=>{if(action==='restore')return restoring;if(action==='remembered')return null;if(action==='start')return {challengeId:'a'.repeat(32),qrImage:'data:image/svg+xml;base64,AA==',scanPath:'/api/v2/account/wechat-demo/mobile/'+ 'a'.repeat(32),expiresAt:'2099-01-01T00:00:00Z'};if(action==='connect-directory'){connections++;return connections===1?connecting:{...disconnected,connected:true,subjectDisplayName:'新登录合成账号'};}return {};});
 const w=mount(App);try{await flushPromises();await w.get('[data-screen=account]').trigger('click');await flushPromises();
 expect(w.find('dialog.wechat-dialog').exists()).toBe(false);expect(api.wechat.mock.calls.map(([args])=>args.action)).toEqual(['restore']);
 finishRestore({epoch:1,user:{userId:'12345678-0000-4000-8000-000000000068',loginName:'wx-demo-aaaaaaaaaaaaaaaaaaaa',displayName:'启动恢复账号'},connected:true});await flushPromises();
 expect(w.find('dialog.wechat-dialog').exists()).toBe(false);expect(api.wechat.mock.calls.map(([args])=>args.action)).toEqual(['restore','connect-directory']);
 finishDirectory({...disconnected,connected:true,subjectDisplayName:'启动恢复账号'});await flushPromises();expect(w.find('dialog.wechat-dialog').exists()).toBe(true);
 w.getComponent({name:'WechatDemoSignIn'}).vm.$emit('signedIn',{epoch:2,user:{userId:'12345678-0000-4000-8000-000000000069',loginName:'wx-demo-bbbbbbbbbbbbbbbbbbbb',displayName:'新登录合成账号'},connected:true});await flushPromises();
 expect(w.get('[data-screen=account]').attributes('title')).toBe('新登录合成账号');expect(connections).toBe(2);expect(api.saveProject).not.toHaveBeenCalled();
 }finally{w.unmount();api.wechat.mockReset();}
});

it('does not offer seven-day renewal for a short saved session after an offline startup',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false};api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(async({action}:{action:string})=>{if(action==='restore')throw Error('ACCOUNT_NETWORK_FAILED');if(action==='remembered')return {displayName:'短会话用户',canRenew:false};if(action==='remembered-follow')return {followStatus:'followed',followQrImage:null};return {};});
 const w=mount(App);try{await flushPromises();await w.get('[data-screen=account]').trigger('click');await flushPromises();const dialog=w.get('dialog.wechat-dialog');expect(dialog.text()).toContain('上次登录仍然有效');expect(dialog.text()).not.toContain('7 天');}finally{w.unmount();api.wechat.mockReset();}
});


it('returns a revoked short session to normal QR login instead of claiming it is signed in',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false};api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(async({action}:{action:string})=>{if(action==='restore')throw Error('ACCOUNT_NETWORK_FAILED');if(action==='remembered')return {displayName:'待撤销短会话',canRenew:false};if(action==='remembered-follow')return {followStatus:'followed',followQrImage:null};if(action==='resume')return {epoch:1,user:null,connected:false};if(action==='start')return {challengeId:'a'.repeat(32),qrImage:'data:image/svg+xml;base64,AA==',scanPath:'/api/v2/account/wechat-demo/mobile/'+ 'a'.repeat(32),expiresAt:'2099-01-01T00:00:00Z'};return {};});
 const w=mount(App);try{await flushPromises();await w.get('[data-screen=account]').trigger('click');await flushPromises();const dialog=w.get('dialog.wechat-dialog');await dialog.findAll('button').find(b=>b.text()==='登录')!.trigger('click');await flushPromises();expect(w.get('dialog.wechat-dialog').find('img[alt="微信登录模拟二维码"]').exists()).toBe(true);expect(w.text()).not.toContain('扫码已确认，但项目数据暂时没有载入');expect(w.get('[data-screen=account]').attributes('title')).toBe('账户中心');}finally{w.unmount();api.wechat.mockReset();}
});

it('opens login only from the card and keeps the guest draft after login without automatically sending',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const disconnected={environment:'local',origin:'http://127.0.0.1:18205',connected:false};
 api.status.mockResolvedValue(disconnected);api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(async({action}:{action:string})=>{
  if(action==='connect-directory')return {...disconnected,connected:true};
  if(action==='start')return {challengeId:'a'.repeat(32),qrImage:'data:image/svg+xml;base64,AA==',scanPath:'/scan',expiresAt:'2099-01-01T00:00:00Z'};
  return null;
 });
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('第一行合成草稿\n第二行保留');
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'合成.pdf',{type:'application/pdf'})]});
  await picker.trigger('change');await w.get('.send-action').trigger('click');await flushPromises();
  await w.get('[data-ai-access-card] button').trigger('click');await flushPromises();
  expect(w.find('dialog.wechat-dialog').exists()).toBe(true);
  w.getComponent({name:'WechatDemoSignIn'}).vm.$emit('signedIn',{epoch:1,user:{userId:'synthetic',loginName:'wx-demo-fixture',displayName:'合成用户'},connected:true});
  await flushPromises();
  expect(w.find('[data-ai-access-card]').exists()).toBe(false);
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('第一行合成草稿\n第二行保留');
  expect(w.get('[aria-label="附件预览"]').text()).toContain('合成.pdf');
  expect(api.append).not.toHaveBeenCalled();expect(api.chat).not.toHaveBeenCalled();expect(api.inspectBillArchives).not.toHaveBeenCalled();
 }finally{w.unmount();api.wechat.mockReset();}
});
// Use the native persistence contract: an unanswered metered turn has a NULL
// response and pending=true, including after the access check rejects it.
async function tariffConversation() {
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});
 api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 api.chat.mockRejectedValue('SOURCE_POINTS_INSUFFICIENT');
 const turns:object[]=[];
 readTurns.mockImplementation(async()=>[...turns]);
 api.append.mockImplementation(async(args:{message:string;localAnswer?:string;expectAiAnswer?:boolean})=>{
  turns.push({id:turns.length+1,message:args.message,pending:args.expectAiAnswer===true,
   ...(args.localAnswer?{assistant:{kind:'LOCAL_WORKFLOW',text:args.localAnswer,citations:[]}}:{})});
  return [...turns];
 });
 const w=mount(App);await flushPromises();
 async function send(text:string){
  await w.get('textarea').setValue(text);await w.get('.send-action').trigger('click');await flushPromises();
 }
 return {w,send,close(){w.unmount();readTurns.mockReset();api.wechat.mockReset();api.append.mockReset();api.chat.mockReset();}};
}
it.each(['广东中山工商业电价是多少？','请问广东中山的代理购电单价？','广东中山的峰谷时段是几点？'])('catalog route uses one local reply and no balance check for %s',async text=>{
 const {w,send,close}=await tariffConversation();
 try {
  await send(text);
  expect(api.chat).not.toHaveBeenCalled();
  expect(api.append).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({message:text,localAnswer:expect.stringContaining('查询月份')}));
  expect(w.find('[data-ai-access-card]').exists()).toBe(false);
  expect(w.find('[data-tariff-question]').exists()).toBe(true);
  expect(w.find('.chat-library-action').exists()).toBe(true);
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('');
  await send('10月');
  expect(api.append.mock.calls[1]![0].localAnswer).toContain('补充查询月份');
  await send('2026年10月');
  expect(api.append).toHaveBeenCalledTimes(3);
  expect(api.append.mock.calls[2]![0].localAnswer).toContain('暂时查不到电价');
  expect(api.chat).not.toHaveBeenCalled();
  expect(api.saveProject).not.toHaveBeenCalled();
 }finally{close();}
});
it.each(['为什么中山的工商业电价高？','只查知识库，中山工商业电价是多少？','假如明年电价下降，储能多久回本？','引用原文：“广东中山工商业电价是多少？”','光伏自发自用是什么意思？'])('metered question retains the access decision without catalog fallback for %s',async text=>{
 const {w,send,close}=await tariffConversation();
 try {
  await send(text);
  expect(api.chat).toHaveBeenCalledOnce();
  expect(api.append).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({message:text,expectAiAnswer:true}));
  expect(w.get('[data-ai-access-card]').text()).toContain('源力点不足');
  expect(w.find('.chat-library-action').exists()).toBe(false);
  expect(w.text()).not.toContain('所需月份的分时电价');
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe(text);
  expect(api.saveProject).not.toHaveBeenCalled();
 }finally{close();}
});
it.each(['SOURCE_POINTS_INSUFFICIENT','BILLING_UNAVAILABLE','NETWORK_FAILED'])('retains a failed AI question and maps only authoritative balance errors to a recharge card: %s',async reason=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const status={environment:'local',origin:'http://127.0.0.1:18205',connected:true};
 api.status.mockResolvedValue(status);api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 api.append.mockImplementation(async(args:{message:string})=>[{id:1,message:args.message}]);
 api.chat.mockRejectedValue(reason);
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('合成验收：解释一种常见现象');await w.get('.send-action').trigger('click');await flushPromises();
  expect(api.chat).toHaveBeenCalledOnce();
  expect(w.find('[data-ai-access-card]').exists()).toBe(reason==='SOURCE_POINTS_INSUFFICIENT');
  if(reason==='SOURCE_POINTS_INSUFFICIENT'){
   expect(w.get('[data-ai-access-card]').text()).toContain('前往充值');
   expect((w.get('textarea').element as HTMLTextAreaElement).value).toContain('合成验收');
   expect(api.append).toHaveBeenCalledOnce();
   await w.get('[data-ai-access-card] button').trigger('click');await flushPromises();
   const recharge=w.findAllComponents({name:'WorkspacePreviewDialog'}).find(item=>item.props('title')==='账户与充值')!;
   expect(recharge.props('open')).toBe(true);
   recharge.vm.$emit('requestClose');await flushPromises();
   expect((w.get('textarea').element as HTMLTextAreaElement).value).toContain('合成验收');
   expect(api.chat).toHaveBeenCalledOnce();
  }
 }finally{w.unmount();api.wechat.mockReset();api.append.mockReset();api.chat.mockReset();}
});

it('keeps a project question and staged material when opening and closing its recharge page',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 const project:LocalProject={projectId:'50c36a00-5b7e-4185-a619-afab7afe5a9d',projectKind:'SINGLE_ENTERPRISE',displayName:'合成充值往返项目',createdAt:'2026-11-13T00:00:00Z',workspaceKind:'COUPLED',bundledSample:true};
 api.projects.mockResolvedValue([project]);api.append.mockImplementation(async(args:{message:string})=>[{id:1,message:args.message}]);api.chat.mockRejectedValue('SOURCE_POINTS_INSUFFICIENT');
 const w=mount(App,{global:{stubs:{CouplingWorkspace:true}}});
 try{
  await flushPromises();await w.get('[data-sidebar-project]').trigger('click');await flushPromises();
  await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
  await w.get('textarea').setValue('合成项目里的普通问题');await w.get('.send-action').trigger('click');await flushPromises();
  expect(api.chat).toHaveBeenCalledOnce();
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'待发送合成.pdf',{type:'application/pdf'})]});await picker.trigger('change');
  await w.get('[data-ai-access-card] button').trigger('click');await flushPromises();
  const dialog=w.findAllComponents({name:'WorkspacePreviewDialog'}).find(item=>item.props('title')==='账户与充值')!;
  expect(dialog.props('open')).toBe(true);dialog.vm.$emit('requestClose');await flushPromises();
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('合成项目里的普通问题');
  expect(w.get('[aria-label="附件预览"]').text()).toContain('待发送合成.pdf');
  expect(w.getComponent({name:'AiConversationWorkspace'}).props('projectName')).toBe('合成充值往返项目');
  expect(api.chat).toHaveBeenCalledOnce();expect(api.saveProject).not.toHaveBeenCalled();
 }finally{w.unmount();api.projects.mockResolvedValue([]);api.wechat.mockReset();api.append.mockReset();api.chat.mockReset();}
});

it('starts explicitly requested new PV/storage material without an ownership question or creating a project',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 api.append.mockImplementation(async(args:{message:string;localAnswer?:string})=>[{id:1,message:args.message,...(args.localAnswer?{assistant:{kind:'ANSWER',text:args.localAnswer}}:{})}]);
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('新建项目，东莞工厂，每月约15万度，想做光储');await w.get('.send-action').trigger('click');await flushPromises();
  expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
  expect(api.saveProject).not.toHaveBeenCalled();expect(api.inspectBillArchives).not.toHaveBeenCalled();
  const intake=w.findComponent({name:'AiPvIntakeCard'});expect(intake.exists()).toBe(true);
  expect(intake.props('intake')).toMatchObject({models:['PV','STORAGE'],energy:{period:'MONTHLY',kwh:'150000'}});
 }finally{w.unmount();api.wechat.mockReset();api.append.mockReset();}
});

it('uses the explicit new-project draft for attached material without asking ownership or sending it to AI',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 const preview=vi.spyOn(desktopMaterialPreview,'prepareDesktopMaterial').mockResolvedValue({billFiles:[],billProblem:'',data:{pdfFiles:0,duplicates:0,unreadablePdfs:0,meters:[],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}});
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('新建光储项目，使用这份资料');
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'合成资料.zip',{type:'application/zip'})]});
  await picker.trigger('change');await w.get('.send-action').trigger('click');await flushPromises();
  expect(preview).toHaveBeenCalledOnce();
  expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
  expect(w.getComponent({name:'AiConversationWorkspace'}).props('independentIntake')).toBe(true);
  expect(api.saveProject).not.toHaveBeenCalled();expect(api.chat).not.toHaveBeenCalled();
 }finally{w.unmount();preview.mockRestore();api.wechat.mockReset();}
});

it('opens the conversation as soon as a bill is sent, keeps it when the reading fails, and goes on after a retry',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 let fail=(_:unknown)=>{};
 const data={pdfFiles:1,duplicates:0,unreadablePdfs:0,meters:[{key:'1001',number:'1001',suffix:'1001',customerName:'示例五金有限公司',locationText:'广东省东莞市',months:[{month:'2026-10',totalKwh:'900',bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null],sources:[],checks:['峰段的电量、电价和电费对不上']}]}],
  needsReview:[{file:'合成.pdf',page:1,reason:'峰段的电量、电价和电费对不上',kept:true as const}],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const preview=vi.spyOn(desktopMaterialPreview,'prepareDesktopMaterial').mockImplementationOnce(()=>new Promise((_,reject)=>{fail=reject;})).mockResolvedValue({billFiles:[],billProblem:'',data});
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('根据电费单，做个光伏、储能项目');
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'合成.pdf',{type:'application/pdf'})]});
  await picker.trigger('change');await w.get('.send-action').trigger('click');await flushPromises();
  const chat=()=>w.getComponent({name:'AiConversationWorkspace'});
  expect(chat().get('[data-arriving-material]').text()).toContain('合成.pdf');
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('');
  fail('AI_PROVIDER_RESPONSE_INVALID');await flushPromises();
  expect(chat().text()).toContain('模型没有返回可用结果，请重试。');
  chat().vm.$emit('retryArriving');await flushPromises();
  expect(preview).toHaveBeenCalledTimes(2);
  expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
  expect(w.find('[data-arriving-material]').exists()).toBe(false);
  expect(chat().props('billZipItems')[0].phase).toBe('ready');
  expect(w.text()).toContain('合成.pdf 第 1 页：峰段的电量、电价和电费对不上。请对照原件核对后再确认。');
  const review=w.getComponent({name:'BillZipReview'});await review.get('.zip-review-primary').trigger('click');
  expect(review.emitted('confirm')?.[0]?.[0]).toMatchObject({settings:{name:'示例五金有限公司',temporaryName:false,locationText:'广东省东莞市'}});
  expect(api.saveProject).not.toHaveBeenCalled();
 }finally{w.unmount();preview.mockRestore();api.wechat.mockReset();}
});

it('retains the frozen new-project objective when routing attachments out of project A',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 const project:LocalProject={projectId:'50c36a00-5b7e-4185-a619-afab7afe5a9d',projectKind:'SINGLE_ENTERPRISE',displayName:'合成项目A',createdAt:'2026-11-13T00:00:00Z',workspaceKind:'COUPLED',bundledSample:true};
 api.projects.mockResolvedValue([project]);
 const preview=vi.spyOn(desktopMaterialPreview,'prepareDesktopMaterial').mockResolvedValue({billFiles:[],billProblem:'',data:{pdfFiles:0,duplicates:0,unreadablePdfs:0,meters:[],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}});
 const w=mount(App,{global:{stubs:{CouplingWorkspace:true}}});
 const objective='新建光储项目，项目名B，倾角0度';
 try{
  await flushPromises();await w.get('[data-sidebar-project]').trigger('click');await flushPromises();await w.get('button[data-mode=ai]').trigger('click');await flushPromises();
  await w.get('textarea').setValue(objective);
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'合成资料.zip',{type:'application/zip'})]});await picker.trigger('change');await w.get('.send-action').trigger('click');await flushPromises();
  const chat=w.getComponent({name:'AiConversationWorkspace'});
  expect(chat.props('independentIntake')).toBe(true);
  expect(chat.props('billZipItems')[0].objective).toBe(objective);
  expect(w.find('[aria-label="资料归属确认"]').exists()).toBe(false);
  expect(api.saveProject).not.toHaveBeenCalled();expect(api.chat).not.toHaveBeenCalled();
 }finally{w.unmount();preview.mockRestore();api.projects.mockResolvedValue([]);api.wechat.mockReset();}
});

it('invalidates a read-only material export on account change without creating or calculating a project',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');api.status.mockResolvedValue({environment:'local',origin:'http://127.0.0.1:18205',connected:true});api.scopes.mockResolvedValue([]);api.wechat.mockResolvedValue(null);
 const meter={key:'synthetic',number:'SYN1',suffix:'SYN1',locationText:'广东省东莞市',months:[{month:'2026-01',totalKwh:'1',bandKwh:[],bandPrices:[],sources:[]}]};
 const preview=vi.spyOn(desktopMaterialPreview,'prepareDesktopMaterial').mockResolvedValue({billFiles:[],billProblem:'',data:{pdfFiles:1,duplicates:0,unreadablePdfs:0,meters:[meter],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}});
 const w=mount(App);
 try{
  await flushPromises();await w.get('textarea').setValue('新建光储项目');
  const file=new File(['synthetic'],'合成.zip',{type:'application/zip'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new ArrayBuffer(8)});
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[file]});await picker.trigger('change');await w.get('.send-action').trigger('click');await flushPromises();
  await vi.waitFor(()=>expect(w.findComponent({name:'BillZipReview'}).exists()).toBe(true));
  w.getComponent({name:'BillZipReview'}).vm.$emit('exportBase',{settings:{businessMonth:'2026-11',name:'合成资料'},meters:[{meter,ordinal:1,year:'2026'}]});await flushPromises();
  const dialog=w.getComponent({name:'ProjectInputExportDialog'});expect(dialog.props('open')).toBe(true);
  const exportData=dialog.props('exportData');
  (w.vm as unknown as {productAccountChanged:(s:unknown)=>void}).productAccountChanged({epoch:2,user:{userId:'other-synthetic',displayName:'其他合成用户',loginName:'other'},connected:true});await flushPromises();
  expect(dialog.props('open')).toBe(false);await expect(exportData(()=>true,0)).rejects.toThrow('资料或账户已变化');
  expect(api.saveProject).not.toHaveBeenCalled();expect(api.chat).not.toHaveBeenCalled();
 }finally{w.unmount();preview.mockRestore();api.wechat.mockReset();}
});

it('shows the mini-program scan without a follow or simulated handoff',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 vi.stubEnv('VITE_PRODUCT_HTTPS','1');
 api.status.mockResolvedValue({environment:'staging',origin:'https://staging.example.com',connected:false,credentialSaved:false,wechatSignInSupported:true});
 api.scopes.mockResolvedValue([]);
 api.wechat.mockImplementation(async({action})=>{
   if(action==='start')return {mode:'mini-program',challengeId:'b'.repeat(32),qrImage:'data:image/png;base64,AA==',scanPath:'pages/workspace/index',expiresAt:'2099-01-01T00:00:00Z'};
   return null;
 });
 const w=mount(App);
 try{
  await flushPromises();
  await w.get('[data-screen=account]').trigger('click');await flushPromises();
  const dialog=w.get('dialog.wechat-dialog');
  expect(dialog.text()).toContain('微信扫一扫');
  expect(dialog.text()).not.toMatch(/服务号|公众号|模拟/);
  expect(dialog.get('.code img').attributes('src')).toBe('data:image/png;base64,AA==');
  expect(api.wechat.mock.calls.map(([args])=>args.action)).not.toContain('remembered-follow');
 }finally{w.unmount();}
});
