import {ownSavedProjectDraft} from '../../application/projectWorkflow';
import * as restoredWorkflow from '../../application/couplingWorkflow';
import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,expect,it,vi} from 'vitest';
import ProjectWorkspace from './ProjectWorkspace.vue';
import ProjectMeterTotals from './ProjectMeterTotals.vue';
import ProjectMeterBar from './ProjectMeterBar.vue';
import {pvClassificationAxis} from '../../application/pvGenerationClassification';
import {CouplingSession} from '../../application/couplingSession';
import {selectCouplingPvTier} from '../../application/couplingPvCapacity';
import {couplingProductKey,createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import type {ProductRecord} from '../../application/productCatalog';
import type {ProjectCouplingDraft} from '../../application/projectCouplingContract';
import type {MeterRead} from '../../application/projectMeterTotals';
import CouplingWorkspace from '../coupling/CouplingWorkspace.vue';
import CouplingBasics from '../coupling/CouplingBasics.vue';
import {emptyBill} from '../../application/couplingProjection';
import ProjectRooftopVisual from '../coupling/ProjectRooftopVisual.vue';
import EnergyBillDialog from '../coupling/EnergyBillDialog.vue';
import WorkspaceSettingsDialog from '../coupling/WorkspaceSettingsDialog.vue';
import {ProjectCouplingWorkflow} from '../../application/projectCouplingWorkflow';
import * as projectBridge from '../../infrastructure/projectCouplingBridge';
import {proposalPort} from '../proposals/proposalModels';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from '../../application/workingDraft';
import {buildRooftopScene} from '../../../../../../packages/ui-components/src/rooftop/geometry';
import {readProjectVisual, readSiteDesign, saveSiteDesign, saveSiteDesignIfCurrent, visualScope, type SiteDesign} from '../../infrastructure/projectVisuals';
const native=vi.hoisted(()=>({enabled:false,handler:null as null|((event:{preventDefault:()=>void})=>void),close:vi.fn(async()=>{}),unlisten:vi.fn()}));
const readGallery=vi.hoisted(()=>vi.fn());
vi.mock('../../infrastructure/desktopBridge',async original=>({...await original<typeof import('../../infrastructure/desktopBridge')>(),isNativeDesktop:()=>native.enabled}));
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({close:native.close,onCloseRequested:async(handler:typeof native.handler)=>{native.handler=handler;return native.unlisten;}})}));
vi.mock('../../infrastructure/projectVisuals',async original=>({
 ...await original<typeof import('../../infrastructure/projectVisuals')>(),
 readProjectVisual:vi.fn(async()=>undefined), readSiteDesign:vi.fn(async()=>undefined), saveSiteDesign:vi.fn(async()=>{}),
 readSiteDesignVersioned:vi.fn(async()=>({design:undefined,revision:null})),saveSiteDesignIfCurrent:vi.fn(async()=>"saved-revision"),
 readSiteRenderImages:readGallery,
}));
vi.mock('../../infrastructure/siteExitSave',async()=>{const m=await vi.importActual<{createExitSave:unknown}>('../../../public/visual-v62/site-exit-save.js');return {createSiteExitSave:m.createExitSave,acquireSiteExitLease:async()=>()=>{}};});
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
it('shows current and required PV areas in the expert capacity options',()=>{
 const tier={status:'SUCCESS',consumptionTarget:null,capacityKw:'605.8',moduleCount:932,
  installedCapacityKw:'605.8',actualConsumptionRatio:null,generationKwh:null} as const;
 const result={tiers:[{...tier,kind:'CONSUMPTION_90',requiredAreaM2:'2798.4',fitsAvailableArea:false},
  {...tier,kind:'AREA',installedCapacityKw:'216.45',fitsAvailableArea:true}]} as const;
 const rows={tiers:[...result.tiers]};
 expect(selectCouplingPvTier(rows,'AREA',{availableAreaM2:'1000'}).options.map(row=>row.label)).toEqual([
  '90%消纳 · 605.8 kW（需 2798.4 m² 的面积）','可用面积 · 216.45 kW（当前面积 1000 m²）',
 ]);
 expect(selectCouplingPvTier(rows,'AREA').options[0]!.label).toContain('超出可用面积');
});

it('uses the adopted load provenance and shows a bill discrepancy only on its month',async()=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 const timestamps=pvClassificationAxis({start:'2025-11-01',endExclusive:'2026-11-01'});
 const gap=timestamps.flatMap((time,i)=>time.startsWith('2025-11')||time==='2026-07-01T00:00:00'?[i]:[]);
 const missing=new Set(gap);
 const measured={timestamps,series:{load_kw:timestamps.map((_,i)=>missing.has(i)?null:'0')},
  missingIndexes:{load_kw:gap},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760-gap.length};
 const generated={...measured,origin:'GENERATED' as const,series:{load_kw:measured.series.load_kw.map(value=>value??'1')},missingIndexes:{load_kw:[]}};
 draft.input.load=measured;
 const base:CouplingWorkspacePreparation={regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},
  references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},
  spotNodes:[],loadPolicy:null,climate:{},readyToRun:false,load:generated,loadBillConflicts:[{month:'2026-07',measuredKwh:'1098720',billedKwh:'876720.00'}]};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 draft.adopted={catalog:{countryCode:'CN',projectType:draft.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null,preparation:base};
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'load-month-sources',ports,activePage:'BASICS',
  project:{id:'load-month-sources',name:'负荷月份核对',workspace:draft,restoreOnly:true}}});
 try{
  await flushPromises();
  const preview=w.findAll('.workspace-panel').find(panel=>panel.find('[data-load-input]').exists())!;
  const july=preview.get('button[data-chart-month="2026-07"]');
  expect(july.attributes('data-load-month-source')).toBe('MIXED');
  expect(july.attributes('title')).toContain('实测负荷合计 1098720 kWh 与票面电量 876720.00 kWh 不一致');
  expect(preview.get('button[data-chart-month="2026-06"]').attributes('data-load-month-source')).toBe('USER');
  expect(preview.get('button[data-chart-month="2025-11"]').attributes('data-load-month-source')).toBe('SIMULATED');
  expect(w.text()).not.toContain('实测负荷合计 1098720 kWh');
  await july.trigger('click');
  expect(july.attributes('aria-pressed')).toBe('true');
  expect(w.vm.exportProject().workspace.input.load).toEqual(measured);
 }finally{w.unmount();}
});

it('displays monthly electricity divided by positive load and bolds only values outside the inclusive range',()=>{
 const common={...new CouplingSession('CN').common,businessMonth:'2026-11'};
 const bill=emptyBill(common.businessMonth);
 const totals:Record<string,string>={'2026-05':'95','2026-06':'105','2026-07':'106','2026-08':'94','2026-09':'10','2026-10':'0'};
 for(const row of bill.months)row.totalKwh=totals[row.month]??null;
 const w=mount(CouplingBasics,{props:{common,models:[],bill,timestamps:[
  '2026-05-01T00:00:00','2026-05-01T01:00:00','2026-06-01T00:00:00','2026-07-01T00:00:00',
  '2026-08-01T00:00:00','2026-09-01T00:00:00','2026-10-01T00:00:00',
 ],load:['100','-50','100','100','100','0','100']}});
 try{
  for(const [month,value,outside] of [['05','0.95',false],['06','1.05',false],['07','1.06',true],['08','0.94',true],['09','—',false],['10','0.00',true]] as const){
   const cell=w.get(`[data-bill-review="2026-${month}"]`);
   expect(cell.text()).toBe(value);
   expect(cell.find('strong').exists()).toBe(outside);
  }
 }finally{w.unmount();}
});
it('reserves the gallery row on first paint and replaces the thumbnails after reading',async()=>{
 let finish!:(images:Awaited<ReturnType<typeof import('../../infrastructure/projectVisuals').readSiteRenderImages>>)=>void;
 readGallery.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'rooftop-loading',
  ports:createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})}),activePage:'BASICS',
  project:{id:'loading-visuals',name:'场地项目',workspace:draft,restoreOnly:true}}});
 const objectUrl=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:opened-gallery');
 try{
  expect(w.get('.project-rooftop-visual').attributes('aria-busy')).toBe('true');
  expect(w.find('[data-gallery-placeholder]').exists()).toBe(true);
  await flushPromises();
  finish([{id:'new',label:'透视图 · AI 效果图',image:new Blob(['render'])}]);
  await flushPromises();
  expect(w.find('[data-gallery-placeholder]').exists()).toBe(false);
  expect(w.get('.rooftop-thumbnails button').text()).toBe('透视图 · AI 效果图');
 }finally{w.unmount();objectUrl.mockRestore();readGallery.mockReset();}
});

it('shows a capacity estimate from the chosen energy mode and keeps a manual override',async()=>{
 const common={...new CouplingSession('CN').common,projectName:'容量估算项目'};
 const w=mount(WorkspaceSettingsDialog,{props:{open:true,projectMode:true,common,models:[],countries:[],regions:[]}});
 try{
  const energy=w.get('[data-energy-value]');
  const transformer=w.get<HTMLInputElement>('[data-transformer-capacity]');
  await energy.setValue('100');
  expect(transformer.attributes('placeholder')).toBe('500');
  await energy.setValue('1000');
  expect(transformer.attributes('placeholder')).toBe('4000');
  await energy.setValue('1600');
  expect(transformer.attributes('placeholder')).toBe('6000');
  await w.get('[data-energy-mode]').setValue('MONTHLY_ENERGY');
  await energy.setValue('10');
  expect(transformer.attributes('placeholder')).toBe('500');
  await transformer.setValue('630');
  await energy.setValue('100');
  expect(transformer.element.value).toBe('630');
  await w.get('form').trigger('submit');
  expect(w.emitted('confirm')?.[0]?.[0]).toMatchObject({common:{transformerCapacityKva:'630',gridImportLimitKw:'567'}});
 }finally{w.unmount();}
});

it('saves confirmed billed kVA on the project and uses the configured safety ratio',async()=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 Object.assign(draft.input.common,{transformerCapacityKva:null,transformerSafetyRatio:'0.9',gridImportLimitKw:null});
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'bill-capacity',
  ports:createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})}),activePage:'BASICS',
  project:{id:'bill-capacity',name:'账单计费容量',workspace:draft,restoreOnly:true}}});
 try{
  await flushPromises();
  const bill=w.vm.exportProject().workspace.input.bill;
  w.findComponent(EnergyBillDialog).vm.$emit('confirm',bill,{
   basicChargeMethod:'CAPACITY',contractDemandKw:null,billingCapacityKva:'1250',
  });
  await flushPromises();
  expect(w.vm.exportProject().workspace.input.common).toMatchObject({
   basicChargeMethod:'CAPACITY',transformerCapacityKva:'1250',gridImportLimitKw:'1125',
  });
  expect(w.get('[data-summary-billing]').text()).toBe('容量计费');
  expect(w.get('[data-summary-transformer]').text()).toMatch(/^变压器 [\d,]+ kVA$/);
 }finally{w.unmount();}
});

it('keeps basic data export and its entitlement feedback in a dialog',async()=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 draft.input.bill.months=[{month:'2026-09',totalKwh:'25600',reportedTotalKwh:'25600',
  bandKwh:[null,'10000','10000','5600',null],bandPrices:Array(5).fill(null)}];
 draft.input.bill.userEnergyEntered=true;
 const inputExport=vi.fn()
  .mockRejectedValueOnce(Error('请登录并连接账户后验证导出权益。'))
  .mockResolvedValueOnce({saved:true,weatherIncluded:false});
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'input-export',
  ports:createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})}),activePage:'BASICS',inputExport,
  project:{id:'input-export',name:'基础数据导出',workspace:draft,restoreOnly:true}}});
 try{
  await flushPromises();
  const trigger=w.get('[data-export-inputs]');
  expect(trigger.text()).toBe('导出基础数据');
  await trigger.trigger('click');
  const dialog=w.get('dialog[open]');
  expect(inputExport).not.toHaveBeenCalled();
  await dialog.get('.input-export-action').trigger('click');
  const confirm=dialog.get('dialog[open]');
  expect(confirm.text()).toContain('登录后可查看导出权益');
  expect(confirm.text()).toContain('¥980');
  expect(inputExport).not.toHaveBeenCalled();
  await confirm.get('[data-confirm-input-export]').trigger('click');
  await flushPromises();
  expect(confirm.get('[role="status"]').text()).toContain('验证导出权益');
  expect(w.get('[data-workspace-actions]').text()).not.toContain('验证导出权益');
  await confirm.get('[data-confirm-input-export]').trigger('click');
  await flushPromises();
  expect(dialog.get('[role="status"]').text()).toContain('已保存');
  await dialog.get('.preview-close').trigger('click');
  expect(w.find('dialog[open]').exists()).toBe(false);
 }finally{w.unmount();}
});

it('shows locally generated images on return to the project and reopen without saving the design again',async()=>{
 const savedImage={id:'old',label:'左视图 · AI 效果图',image:new Blob(['existing'])};
 const currentImage={id:'current',label:'透视图 · 已保存视图',image:new Blob(['source'])};
 const newImage={id:'new',label:'透视图 · AI 效果图',image:new Blob(['new'])};
 const snapshot:SiteDesign={version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{pvKw:null,moduleCount:0,qualified:false},
  outputs:{png:new Blob(['last']),glb:null,topology:'<svg>topology</svg>',wiring:'<svg>wiring</svg>',images:[savedImage]}};
 const props={projectId:'gallery-project',projectName:'场地项目',accountId:'gallery-owner'};
 readGallery.mockResolvedValue([savedImage]);
 vi.mocked(readSiteDesign).mockResolvedValueOnce(snapshot);
 const objectUrl=vi.spyOn(URL,'createObjectURL').mockImplementation(file=>`blob:gallery-${file instanceof Blob ? file.size : 'media'}`);
 const saveCalls=vi.mocked(saveSiteDesign).mock.calls.length;
 let w=mount(ProjectRooftopVisual,{props});
 try{
  await flushPromises();
  await w.get('[data-rooftop-project-entry]').trigger('click');
  await vi.dynamicImportSettled();
  readGallery.mockResolvedValue([currentImage,newImage,savedImage]);
  await w.get('dialog.site-visual-entry').findAll('button').find(button=>button.text()==='返回项目')!.trigger('click');
  await flushPromises();
  const labels=()=>w.findAll('.rooftop-thumbnails button').map(button=>button.text());
  expect(labels()).toEqual(['最后视角','透视图 · AI 效果图','左视图 · AI 效果图','拓扑图','接线图']);
  expect(w.get('.rooftop-thumbnails button:nth-child(2) img').attributes('src')).toBe('blob:gallery-3');
  expect(readGallery).toHaveBeenLastCalledWith(visualScope(props.accountId,props.projectId));
  expect(saveSiteDesign).toHaveBeenCalledTimes(saveCalls);
  w.unmount();
  vi.mocked(readSiteDesign).mockResolvedValueOnce(snapshot);
  w=mount(ProjectRooftopVisual,{props});
  await flushPromises();
  expect(labels()[1]).toBe('透视图 · AI 效果图');
  readGallery.mockResolvedValue([]);
  await w.get('[data-rooftop-project-entry]').trigger('click');
  await vi.dynamicImportSettled();
  await w.get('dialog.site-visual-entry').findAll('button').find(button=>button.text()==='返回项目')!.trigger('click');
  await flushPromises();
  expect(labels()).toEqual(['最后视角','拓扑图','接线图']);
 }finally{w.unmount();objectUrl.mockRestore();readGallery.mockReset();}
});
it('opens rooftop design between the project summary and bill without saving or navigating the project',async()=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 draft.input.models=['PV'];
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'rooftop',ports,activePage:'BASICS',
  project:{id:'roof-pv',name:'屋顶测试项目',workspace:draft,restoreOnly:true}}});
 try{
  await vi.dynamicImportSettled();
  await flushPromises();
  expect(w.findAll('.workspace-panel h2').slice(0,3).map(title=>title.text())).toEqual(['屋顶测试项目','AI效果图','电费单信息']);
  expect(w.find('[data-rooftop-preview]').exists()).toBe(false);
  const siteDesignEntry=w.get('[data-rooftop-project-entry]');
  expect(siteDesignEntry.text()).toBe('场地设计');
  expect(siteDesignEntry.element.closest('.project-rooftop-visual .panel-header')).not.toBeNull();
  await siteDesignEntry.trigger('click');
  await vi.dynamicImportSettled();
  await flushPromises();
  const dialog=w.get('dialog.site-visual-entry');
  expect(dialog.text()).toContain('屋顶测试项目');
  await dialog.findAll('button').find(item=>item.text()==='返回项目')!.trigger('click');
  expect(w.find('dialog.site-visual-entry').exists()).toBe(false);
  expect(w.emitted('projectChange')).toBeUndefined();
  expect(w.emitted('pageChange')).toBeUndefined();
 }finally{w.unmount();}
});
it.each([undefined,7])('refreshes the automatic PV inverter count against the adopted capacity (manual: %s)',async override=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 draft.input.models=['PV'];
 draft.input.modelInputs.PV={capacityKw:'500',inverterQuantity:override??5};
 draft.editor.pvManualCapacity=true;
 draft.editor.session.models.PV=override===undefined?['capacityKw']:['capacityKw','inverterQuantity'];
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:{capacityKw:'1644.5',inverterQuantity:16}},
  economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 delete ports.prepareBasics;
 ports.prepare=vi.fn(async()=>preparation);
 ports.sizingFacts=()=>({inverterRatedPowerKw:'100'});
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'pv-refresh',ports,activePage:'BASICS',
  project:{id:'pv-refresh',name:'光伏容量复核',workspace:draft,restoreOnly:true}}});
 try{
  await flushPromises();
  await w.get('[data-adopt-suite]').trigger('click');
  await vi.waitFor(()=>expect(ports.prepare).toHaveBeenCalledOnce());
  await flushPromises();
  expect(w.vm.exportProject().workspace.input.modelInputs.PV).toMatchObject({capacityKw:'500',inverterQuantity:override??5});
 }finally{w.unmount();}
});
it('opens existing previews and defaults to a saved drawing until the user chooses a capacity',async()=>{
 const draft=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
 draft.input.models=['PV'];
 draft.input.modelInputs.PV={capacityKw:'20',capacityTier:'DEFAULT'};
 draft.adopted={
  preparation:{regions:[],modelInputs:{},economicProfiles:{},physicalFields:{PV:[
   {key:'capacityKw',label:'光伏装机容量',kind:'amount',unit:'kW'},
   {key:'capacityTier',label:'装机容量推荐',kind:'enum',unit:'',options:[{value:'DEFAULT',label:'默认档位 · 20 kW'}]},
  ]},referenceFields:{},references:{},physicalReferenceKeys:{},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false},
  catalog:{countryCode:'CN',projectType:draft.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},
  sources:null,
 };
 const input={image:{width:600,height:400},planimetric:true,reference:[{x:0,y:0},{x:200,y:0}],referenceMetres:20,
  roof:[{x:20,y:60},{x:580,y:60},{x:580,y:350},{x:20,y:350}],exclusions:[]};
 const design={source:{name:'屋顶.png',image:new Blob(['roof'],{type:'image/png'})},input,
  scene:buildRooftopScene(input,{specification:{name:'650 W 测试组件',width:1.3,length:2.4,watts:650},setback:1,gap:.05,angle:0,limit:10})};
 const product:ProductRecord={productId:'test-pv',revision:1,ownership:'PLATFORM',configurationVersion:'pv-test',priceVersion:'pv-price',
  draft:{name:'场景组件 A',brand:'测试',model:'PV-600',category:'PV_MODULE',subcategory:'组件',description:'',
   dimensions:{widthMm:'1200',lengthMm:'2300'},weight:{},parameters:{kind:'PV_MODULE',ratedPowerWp:'600'},
   price:{currency:'CNY',unitPrice:null,totalPrice:null,basisQuantity:null,basisUnit:null,taxNote:'',scopeNote:''}}};
 const productKey=couplingProductKey(product);
 vi.mocked(readProjectVisual).mockResolvedValueOnce(design);
 const objectUrl=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:roof-fixture');
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 ports.readPvModuleChoices=vi.fn(async()=>({products:[product],selectedKey:productKey}));
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'rooftop',ports,activePage:'BASICS',
  project:{id:'roof-saved',name:'已有排布项目',workspace:draft,restoreOnly:true}},
  global:{stubs:{RooftopSceneView:{template:'<div data-rooftop-three-preview />'}}}});
 try{
  await vi.dynamicImportSettled();
  await flushPromises();
  expect(readProjectVisual).toHaveBeenCalledWith('roof-saved');
  expect(w.findAll('[data-rooftop-preview]').map(item=>item.text())).toEqual(['效果图','3D图']);
  await w.get('[data-rooftop-preview="three"]').trigger('click');
  await vi.dynamicImportSettled();
  expect(w.find('dialog.rooftop-preview [data-rooftop-three-preview]').exists()).toBe(true);
  await w.get('dialog.rooftop-preview header button[autofocus]').trigger('click');
  await w.get('[data-rooftop-preview="plan"]').trigger('click');
  const preview=w.get('dialog.rooftop-preview');
  expect(preview.findAll('svg [data-rooftop-preview-module]')).toHaveLength(10);
  await preview.get('[data-rooftop-edit]').trigger('click');
  await vi.dynamicImportSettled();
  await flushPromises();
  const editor=w.get('dialog.site-visual-entry');
  expect(editor.get('iframe').attributes('src')).toBe('/visual-v62/site-canvas.html?host=1&current-view=1');
  const result: SiteDesign={
   version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{pvKw:6,moduleCount:10,qualified:true},
   outputs:{png:new Blob(['current']),glb:null,topology:'<svg/>',wiring:'<svg/>',images:[
     {id:'view-1',label:'透视图 · 已保存视图',image:new Blob(['previous'])},
     {id:'view-2',label:'左视图 · 已保存视图',image:new Blob(['older'])},
     {id:'result-1',label:'透视图 · AI 效果图',image:new Blob(['rendered'])},
     {id:'result-2',label:'左视图 · AI 效果图',image:new Blob(['rendered left'])},
   ]},
  };
  const bridge={
   loadDesign:vi.fn(async()=>{}), getDesign:vi.fn(async()=>result),setReferenceImage:vi.fn(async()=>{}),setModuleProduct:vi.fn(async()=>{}),
  };
  const host=Object.assign(new EventTarget(),{yhcV62Editor:bridge,Event});
  Object.defineProperty(editor.get('iframe').element,'contentWindow',{value:host});
  await editor.get('iframe').trigger('load');
  await flushPromises();
  expect(bridge.loadDesign).toHaveBeenCalledWith({scope:visualScope(null,'roof-saved'),fallbackDesign:undefined});
  await editor.findAll('button').find(button=>button.text()==='带入原底图')!.trigger('click');
  expect(bridge.setReferenceImage).toHaveBeenCalledWith(expect.objectContaining({name:'原项目底图'}));
  const select=editor.get<HTMLSelectElement>('select[aria-label="选择光伏组件用于设计"]');
  await select.setValue(productKey);
  expect(bridge.setModuleProduct).toHaveBeenCalledWith({widthMm:1200,lengthMm:2300,watts:600,visual:expect.objectContaining({productId:'test-pv',sizeMm:[1200,30,2300]})});
  let completeSave!: (revision:string)=>void;
  vi.mocked(saveSiteDesignIfCurrent).mockImplementationOnce(()=>new Promise<string>(resolve=>{completeSave=resolve;}));
  host.dispatchEvent(new Event('yhc-v62-change'));
  await editor.findAll('button').find(button=>button.text()==='返回项目')!.trigger('click');
  await flushPromises();
  expect(editor.text()).toContain('正在保存设计与成果');
  completeSave('saved-revision');await flushPromises();
  expect(saveSiteDesignIfCurrent).toHaveBeenCalledWith(visualScope(null,'roof-saved'),result,null,expect.any(Function));
  expect(w.find('dialog.site-visual-entry').exists()).toBe(false);
  expect(w.findAll('.rooftop-thumbnails button').map(button=>button.text())).toEqual([
   '最后视角','透视图 · AI 效果图','左视图 · AI 效果图','拓扑图','接线图',
  ]);
  expect(w.findAll('[data-rooftop-preview]')).toHaveLength(0);
  const gallery=w.get<HTMLDialogElement>('dialog[aria-label="设计成果"]');
  gallery.element.showModal=()=>{ gallery.element.open=true; };
  gallery.element.close=()=>{ gallery.element.open=false; };
  await w.get('.rooftop-thumbnails button').trigger('click');
  expect(gallery.element.open).toBe(true);
  await gallery.get('[data-rooftop-edit]').trigger('click');
  expect(gallery.element.open).toBe(false);
  await flushPromises();
  const reopened=w.get('dialog.site-visual-entry');
  await reopened.findAll('button').find(button=>button.text()==='返回项目')!.trigger('click');
  expect(w.emitted<Parameters<NonNullable<InstanceType<typeof CouplingWorkspace>['$props']['onProjectChange']>>>('projectChange')
   ?.at(-1)?.[0].workspace.input.modelInputs.PV?.capacityKw).toBe('6');
  vi.mocked(readSiteDesign).mockResolvedValueOnce(result);
  await w.setProps({activePage:'ASSUMPTIONS'});
  await flushPromises();
  const capacity=w.get<HTMLInputElement>('input[data-physical="capacityKw"]');
  const tiers=w.get<HTMLSelectElement>('select[data-physical="capacityTier"]');
  expect(capacity.element.value).toBe('6');
  expect(tiers.findAll('option:not([hidden])').map(option=>option.text())).toEqual(['图纸设计容量 · 6 kWp','默认档位 · 20 kW']);
  expect(tiers.element.value).toBe('drawing');
  await capacity.setValue('9');
  expect(capacity.element.value).toBe('9');
  await tiers.setValue('drawing');
  expect(capacity.element.value).toBe('6');
 }finally{w.unmount();objectUrl.mockRestore();}
});
it('reads only the reopened meter’s saved capacity recommendations without starting a calculation',()=>{
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const prepare=vi.spyOn(ports,'prepare'),assemble=vi.spyOn(ports,'assemble');
 const preparation:CouplingWorkspacePreparation={
  regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false,
 };
 function openMeter(id:string,capacityKwh:string|null){
  const workspace=clone(cases.cases[0]!.value) as ProjectCouplingDraft;
  workspace.input.models=['STORAGE'];
  workspace.input.modelInputs={STORAGE:{capacityTier:'6'}};
  const {projectType,businessMonth}=workspace.input.common;
  workspace.adopted={
   preparation,catalog:{countryCode:'CN',projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},
   sources:{countryCode:'CN',projectType,businessMonth,sessionId:id,products:[],scenes:{},weatherIndex:null,weatherReference:null,wind:{},
    ...(capacityKwh===null?{}:{storageCapacityPlan:{version:'STORAGE_TIERS_PROJECT_V1',dependencySha256:'a'.repeat(64),tiers:[
     {tierIndex:5,cycleTarget:'1.5',cycleTargetExact:{numerator:'3',denominator:'2'},status:'UNREACHABLE',capacityExact:null,countExact:null,capacityKwh:null,equivalentCount:null,platformInterval:null},
     {tierIndex:6,cycleTarget:'1.4',cycleTargetExact:{numerator:'7',denominator:'5'},status:'REACHABLE',capacityExact:null,countExact:null,capacityKwh,equivalentCount:null,platformInterval:null},
    ]}}),
   },
  };
  return mount(CouplingWorkspace,{
   shallow:true,
   global:{stubs:{CouplingOptimization:{template:'<div/>',methods:{assistantProgress:()=>undefined}}}},
   props:{countryCode:'CN',countries:[],contextKey:id,ports,assistant:true,project:{id,name:id,workspace,restoreOnly:true}},
  });
 }
 for(const [id,capacity] of [['8023','1003.12'],['7815','526.36'],['unprepared',null]] as const){
  const w=openMeter(id,capacity);
  try{
   expect(w.vm.assistantStatus().capacityGroups).toEqual(capacity===null?[]:[{model:'STORAGE',selected:'6',options:[
    {value:'5',label:'1.5 次/日 · 暂不可用',available:false},
    {value:'6',label:`1.4 次/日 · ${capacity} kWh`,available:true},
   ]}]);
   expect(w.emitted('projectChange')).toBeUndefined();
  }finally{w.unmount();}
 }
 expect(prepare).not.toHaveBeenCalled();
 expect(assemble).not.toHaveBeenCalled();
});
it('shows the default point and exposes the same management action for one or several meters',async()=>{
 const point={workspaceId:'a',ordinal:1,number:null};
 const w=mount(ProjectMeterBar,{props:{points:[point],scope:'a',busy:false}});
 try{
  expect(w.get('strong').text()).toBe('1个计量点：');
  expect(w.get('[aria-pressed="true"]').text()).toBe('计量点1');
  expect(w.text()).not.toContain('计量点合计');
  await w.get('button[aria-haspopup="dialog"]').trigger('click');
  expect(w.emitted('manage')).toHaveLength(1);
  await w.setProps({points:[point,{workspaceId:'b',ordinal:2,number:'AB1234'}]});
  expect(w.text()).toContain('计量点合计');
  expect(w.text()).toContain('计量点2（1234）');
 }finally{w.unmount();}
});
it('uses the shared settings fields for new meters without asking for project details again',async()=>{
 const common=new CouplingSession('CN').common;
 const w=mount(WorkspaceSettingsDialog,{props:{open:true,mode:'METER',common,models:[],countries:[],regions:[]}});
 try{
  expect(w.get('h2').text()).toBe('新增计量点');
  expect(w.find('[data-settings-grid]').exists()).toBe(false);
  await w.get('[data-project-model="STORAGE"]').setValue(true);
  await w.get('[data-transformer-capacity]').setValue('315');
  await w.get('form').trigger('submit');
  expect(w.emitted('confirm')?.[0]?.[0]).toMatchObject({models:['STORAGE'],common:{transformerCapacityKva:'315'}});
  await w.setProps({open:false,mode:'PROJECT',meterOrdinal:2,sharedProject:true,energyLocked:true});
  await w.setProps({open:true});
  expect(w.get('legend strong').text()).toBe('计量点2');
  expect(w.get('legend small').text()).toContain('已采用电费单');
  expect(w.get('[data-project-name]').attributes('disabled')).toBeDefined();
  expect(w.get('[data-transformer-capacity]').attributes('disabled')).toBeUndefined();
 }finally{w.unmount();}
});
it('shows the aggregate load chart when both meters have saved hourly loads',async()=>{
 const timestamps=pvClassificationAxis({start:'2026-11-01',endExclusive:'2027-11-01'});
 const common=new CouplingSession('CN').common;
 const read=(v:string):MeterRead=>({projectName:'双计量点',revision:1,models:['STORAGE'],common,load:{
  timestamps,series:{load_kw:timestamps.map(()=>v)},missingIndexes:{load_kw:[]},droppedLeapRows:0,requiresConfirmation:false,sourceRows:8760
 }});
 const w=mount(ProjectMeterTotals,{props:{projectId:'a',sources:[],savedMetrics:null,page:'BASICS',points:[{workspaceId:'a',ordinal:1,number:null},{workspaceId:'b',ordinal:2,number:'1002'}],data:[read('10'),read('20')],busy:false}});
 try{
  await flushPromises();
  const navigation=w.get('[data-workspace-navigation]');
  expect(navigation.findAll('[role="tab"]').map(tab=>tab.text())).toEqual(['基础信息','模拟假设','仿真分析','财务分析','寻优分析','方案输出']);
  expect(navigation.get('[aria-selected="true"]').text()).toBe('基础信息');
  const panel=w.get('[role="tabpanel"]');
  expect(panel.findAll('.workspace-panel h2').map(title=>title.text())).toEqual(['双计量点','电费单信息','负荷预览','电价信息']);
  expect(panel.get('[data-energy-bill]').attributes('disabled')).toBeDefined();
  expect(panel.get('[data-load-input]').attributes('disabled')).toBeDefined();
  expect(panel.get('[data-project-price-input]').attributes('disabled')).toBeDefined();
  expect(panel.get('[data-summary-energy]').classes()).toContain('summary-energy');
  expect(w.find('canvas[aria-label^="负荷"]').exists()).toBe(true);
  await navigation.get('[data-workspace-page="FINANCE"]').trigger('click');
  expect(w.emitted('page')?.[0]).toEqual(['FINANCE']);
  await w.setProps({page:'FINANCE'});
  expect(w.get('[role="tabpanel"]').findAll('.workspace-panel h2').map(title=>title.text())).toEqual(['关键投资指标','财务报表合计']);
  expect(w.text()).not.toContain('还没有已保存的逐时负荷');
 }finally{w.unmount();}
});
function setup(){
 const saved={projectId:'a',revision:1,savedAt:'2026-10-23',content:{...asDraftContentV4(emptyDraftContentV1()),projectName:'原项目',couplingWorkspace:clone(cases.cases[0]!.value) as any}};
 const port={open:vi.fn(async()=>({draft:clone(saved),archive:null,archiveSha256:null})),begin:vi.fn(async()=>({token:'t',inputFingerprint:'a'.repeat(64)})),cancel:vi.fn(async()=>{}),save:vi.fn(async(id:string,revision:number,content:any,calculation:any)=>{saved.content=clone(content);saved.revision++;return {projectId:id,draftRevision:revision+1,projectVersionId:calculation?'v':null,archiveSha256:calculation?'b'.repeat(64):null,savedAt:'2026-10-23'};})};
 const ports={formal:null,defaults:{},prepare:vi.fn(),assemble:vi.fn()};
 return {saved,port,ports,props:{projectId:'a',contextKey:'local',countries:[{code:'CN',label:'中国'}],ports,port}};
}
const stub={name:'CouplingWorkspace',props:['project','countryCode','activePage','projectStatus','projectError','resultsLoading'],emits:['projectChange','pageChange'],template:'<div data-shared-pages><span>{{projectStatus}}</span><span>{{projectError}}</span></div>'};

it('restores generic factory archive cards on the AI first page through its existing meter report reader',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{}}};
 const readPage=vi.fn(async(_id:any,_token:any,page:any)=>({page}));
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const finance=vi.fn(),physical=vi.fn(),partition:any={actual:{},baselines:{}};
 vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);
 vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}};
 const w=mount(ProjectWorkspace,{props:{...p.props,assistant:true,factoryScope:true,additionalMeter:true,meterReports:vi.fn(async()=>null)},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await vi.waitFor(()=>expect(physical).toHaveBeenCalledOnce());expect(finance).toHaveBeenCalledOnce();
  expect(readPage.mock.calls.map(c=>c[2])).toEqual(['FINANCE','ANALYSIS']);
  expect(w.findComponent(child).props('activePage')).toBe('BASICS');
  expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('restores an ordinary saved second meter on the AI first page through its existing meter report reader',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{}}};
 const readPage=vi.fn(async(_id:any,_token:any,page:any)=>({page}));
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const finance=vi.fn(),physical=vi.fn(),partition:any={actual:{},baselines:{}};
 vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);
 vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}};
 const w=mount(ProjectWorkspace,{props:{...p.props,assistant:true,sharedProject:true,additionalMeter:true,meterReports:vi.fn(async()=>null)},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await vi.waitFor(()=>expect(physical).toHaveBeenCalledOnce());expect(finance).toHaveBeenCalledOnce();
  expect(readPage.mock.calls.map(c=>c[2])).toEqual(['FINANCE','ANALYSIS']);
  expect(w.findComponent(child).props('activePage')).toBe('BASICS');
  expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it.each(['BASICS','FINANCE'] as const)('opens matching second-meter metrics from %s without a new save or run',async meterPage=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 const saved={readToken:'saved-read',projectVersionId:'meter-2-version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{}}};
 const readPage=vi.fn(async(_id:any,_token:any,page:string,_draft:any,scope:string)=>({page,scope}));
 Object.assign(port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(proposalPort,'list').mockResolvedValue([]);
 const partition:any={actual:{},baselines:{}};
 vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);
 vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 let finance=false,physical=false,run=vi.fn();
 const child={...stub,methods:{
  restoreSavedMetrics:vi.fn(),restoreSavedFinance:()=>{finance=true;return true;},restoreSavedPhysical:()=>{physical=true;return true;},
  confirmAssistantRun:run,assistantStatus:()=>({name:'合成计量点2',modelCodes:['PV','STORAGE'],progress:[],busy:false,ready:true,
    metrics:finance&&physical?{values:{projectIrr:{status:'COMPLETE',value:'0.12'}}}:null}),
 }};
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true,sharedProject:true,additionalMeter:true,meterPage,meterReports:vi.fn(async()=>null)},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await flushPromises();
  expect(w.vm.assistantState()?.ready).toBe(false);
  expect(w.vm.assistantReview(1)).toBe(false);
  await vi.waitFor(()=>expect(w.vm.assistantState()?.result).toMatchObject({version:'meter-2-version',metrics:expect.arrayContaining([['全投资动态收益率','12.00%']])}));
  expect(readPage.mock.calls.map(c=>[c[2],c[4]??'ALL'])).toEqual([['FINANCE','ALL'],['ANALYSIS','ALL']]);
  await w.setProps({assistant:false});await w.setProps({assistant:true});await flushPromises();
  expect(w.vm.assistantState()?.result?.version).toBe('meter-2-version');
  expect(run).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('reads a fresh current receipt without reopening or retiring the saved workspace, and rejects stale or failed reads',async()=>{
 native.enabled=true;const p=setup(),{port,...props}=p.props;
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'b'.repeat(64),createdAt:'2026-11-29',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 const receipt={projectVersionId:'v',draftRevision:1,archiveSha256:'a'.repeat(64),inputFingerprint:'b'.repeat(64)};
 const read=vi.fn(async()=>receipt as typeof receipt|null);Object.assign(port,{readSavedReceipt:read});
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);
 vi.spyOn(proposalPort,'list').mockResolvedValue([]);
 const status={name:'Synthetic',models:['PV','STORAGE'],revision:1,busy:false,progress:[],ready:true,issues:[],status:'',metrics:{values:{}},modelCodes:['PV','STORAGE']};
 const child={...stub,methods:{assistantStatus:()=>status}};
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await flushPromises();const opened=port.open.mock.calls.length;
  const {draftRevision:_,...expected}=receipt;
  expect(await w.vm.readAssistantSavedResult()).toMatchObject(expected);
  expect(port.open).toHaveBeenCalledTimes(opened);expect(read).toHaveBeenCalledExactlyOnceWith('a');
  read.mockResolvedValueOnce({...receipt,archiveSha256:'c'.repeat(64)});expect(await w.vm.readAssistantSavedResult()).toBeNull();
  read.mockRejectedValueOnce(Error('PROJECT_SIGN_IN_REQUIRED'));await expect(w.vm.readAssistantSavedResult()).rejects.toThrow('PROJECT_SIGN_IN_REQUIRED');
  let finish!:(value:typeof receipt)=>void;read.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const pending=w.vm.readAssistantSavedResult();w.unmount();finish(receipt);expect(await pending).toBeNull();
 }finally{if(w.exists())w.unmount();}
});
it('opens the original base-data dialog only for the current saved AI result without writing or charging',async()=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),inputFingerprint:'b'.repeat(64),createdAt:'2026-11-29',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);
 vi.spyOn(proposalPort,'list').mockResolvedValue([]);
 const openInputExport=vi.fn(),inputExport={quote:vi.fn(),export:vi.fn()} as any;
 const status={name:'Synthetic',models:['PV','STORAGE'],revision:1,busy:false,progress:[],ready:true,issues:[],status:'',metrics:{values:{}},modelCodes:['PV','STORAGE']};
 const child={...stub,methods:{assistantStatus:()=>status,openInputExport}};
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true,inputExport},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await flushPromises();expect(w.vm.openAssistantInputExport('old')).toBe(false);
  // The conversation has to know which models there are: a project with only one has nothing to choose for the others.
  expect(w.vm.assistantState()?.modelCodes).toEqual(['PV','STORAGE']);
  expect(w.vm.openAssistantInputExport('v')).toBe(true);expect(openInputExport).toHaveBeenCalledOnce();
  status.busy=true;expect(w.vm.openAssistantInputExport('v')).toBe(false);
  expect(p.port.save).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();expect(inputExport.export).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it.each([false,true])('retries project settings only when the latest revision has unchanged content (changed: %s)',async changed=>{
 const p=setup(), persist=p.port.save.getMockImplementation()!;
 p.port.save.mockImplementation((id,revision,content,calculation)=>
  revision===p.saved.revision ? persist(id,revision,content,calculation) : Promise.reject(Error('DRAFT_REVISION_CONFLICT')));
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  const hooks=w.findComponent(stub).props('project');
  const workspace=clone(p.saved.content.couplingWorkspace);
  workspace.editor.projectAddress='验收用地址';
  workspace.input.models=['PV','STORAGE'];
  workspace.input.common.annualEnergyKwh='980000';
  p.saved.revision=2;
  if(changed)p.saved.content.projectName='来自另一处的项目修改';
  expect(await hooks.saveSettings({name:'原项目',country:'CN',workspace})).toBe(!changed);
  expect(p.port.save.mock.calls.map(call=>call[1])).toEqual(changed?[1]:[1,2]);
  expect(p.saved.content.projectName).toBe(changed?'来自另一处的项目修改':'原项目');
  expect(p.saved.content.couplingWorkspace.editor.projectAddress).toBe(changed?undefined:'验收用地址');
  expect(p.saved.revision).toBe(changed?2:3);
 }finally{w.unmount();}
});
it('keeps the settings dialog and entered address on a concurrent content change',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props});
 try{
  await flushPromises();
  await w.get('button[data-project-settings]').trigger('click');
  const dialog=w.findComponent(WorkspaceSettingsDialog);
  const workspace=w.findComponent(CouplingWorkspace);
  const changesBefore=workspace.emitted('projectChange')?.length??0;
  await dialog.get('[data-project-address]').setValue('保留此地址');
  p.saved.revision=2;p.saved.content.projectName='已在另一处修改';
  p.port.save.mockRejectedValue(Error('DRAFT_REVISION_CONFLICT'));
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(dialog.get('[role="alert"]').text()).toContain('保存冲突');
  expect((dialog.get('[data-project-address]').element as HTMLInputElement).value).toBe('保留此地址');
  expect(workspace.emitted('projectChange')?.length??0).toBe(changesBefore);
  expect(p.saved.content.projectName).toBe('已在另一处修改');
 }finally{w.unmount();}
});

it('keeps the selected report tab visible while a different meter opens',async()=>{
 const p=setup();
 let finish!:()=>void;
 p.port.open.mockImplementationOnce(()=>new Promise(resolve=>{finish=()=>resolve({draft:clone(p.saved),archive:null,archiveSha256:null});}));
 const w=mount(ProjectWorkspace,{props:{...p.props,meterPage:'FINANCE'},global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  expect(w.get('[aria-selected="true"]').text()).toBe('财务分析');
  expect(w.get('[role="tabpanel"]').attributes('id')).toBe('workspace-panel-FINANCE');
  expect(w.find('[data-project-opening-basics]').exists()).toBe(false);
  finish();
  await flushPromises();
  expect(w.findComponent(stub).props('activePage')).toBe('FINANCE');
 }finally{w.unmount();}
});
it('prepares a saved manual bill again on explicit adoption when the load is missing',async()=>{
 const p=setup(),input=p.saved.content.couplingWorkspace.input;
 input.models=['PV'];
 input.bill.userEnergyEntered=true;
 input.bill.months=[{month:'2026-09',totalKwh:'199330',bandKwh:['0','54080','89850','55400','0'],bandPrices:Array(5).fill(null)}];
 const prepareBasics=vi.fn(async()=>{throw Error('TEST_PREPARATION');});
 const w=mount(ProjectWorkspace,{props:{...p.props,ports:{...p.ports,prepareBasics}}});
 try{
  await flushPromises();
  expect(prepareBasics).not.toHaveBeenCalled();
  await w.get('button[data-energy-bill]').trigger('click');
  const dialog=w.findComponent(EnergyBillDialog);
  dialog.vm.$emit('confirm',clone(dialog.props('value')));
  await flushPromises();
  expect(prepareBasics).toHaveBeenCalledOnce();
 }finally{w.unmount();}
});
it('keeps the project annual input and imported load after adopting one measured bill month and reopening',async()=>{
 const p=setup(),input=p.saved.content.couplingWorkspace.input;
 input.models=['PV','STORAGE'];
 Object.assign(input.common,{energyInputMode:'ANNUAL_ENERGY',annualEnergyKwh:'1130000'});
 input.bill.months=Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),
  totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)}));
 const measured={timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,19)),
  series:{load_kw:[null,...Array<string>(8759).fill('42')]},missingIndexes:{load_kw:[0]},requiresConfirmation:true,droppedLeapRows:0,sourceRows:8759};
 input.load=measured;
 const prepareBasics=vi.fn(async()=>{throw Error('TEST_PREPARATION');});
 const props={...p.props,ports:{...p.ports,prepareBasics}};
 async function open(){const view=mount(ProjectWorkspace,{props});await flushPromises();return view;}
 let w=await open();
 try{
  await w.get('[data-energy-bill]').trigger('click');
  const dialog=w.getComponent(EnergyBillDialog);
  const bill=clone(dialog.props('value'));
  const january=bill.months.find(month=>month.month==='2026-01')!;
  Object.assign(january,{reportedTotalKwh:'80056',totalKwh:'80056',bandKwh:['9767','14400','33338','22551',null]});
  bill.userEnergyEntered=true;
  dialog.vm.$emit('confirm',bill);
  await flushPromises();
  expect(await w.vm.canLeave()).toBe(true);
  expect(p.saved.content.couplingWorkspace.input.common.annualEnergyKwh).toBe('1130000');
  expect(p.saved.content.couplingWorkspace.input.load).toEqual(measured);
  w.unmount();
  w=await open();
  expect(w.get('[data-summary-energy]').text()).toContain('113 万kWh');
  expect(w.text()).not.toContain('电费单实录 1/12 个月');
  expect(w.findComponent(CouplingWorkspace).vm.exportProject().workspace.input.load).toEqual(measured);
 }finally{w.unmount();}
});
it('shows saved simulated months in the project and its bill editor without preparing again',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 input.models=['PV'];
 input.bill.userEnergyEntered=true;
 input.bill.months=[
  {month:'2026-08',totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)},
  {month:'2026-09',totalKwh:'199330',bandKwh:['0','54080','89850','55400','0'],bandPrices:Array(5).fill(null)},
 ];
 input.load={origin:'GENERATED',timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,19)),
  series:{load_kw:Array(8760).fill('1')},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 const simulated={month:'2026-08',totalKwh:'210000',bandKwh:['0','55000','95000','60000','0'],bandPrices:Array(5).fill(null),
  origins:{totalKwh:'SIMULATED',bandKwh:Array(5).fill('SIMULATED'),bandPrices:Array(5).fill(null)}};
 workspace.adopted={catalog:{profileStatus:'PUBLISHED'},sources:null,preparation:{
  regions:[],spotNodes:[],modelInputs:{},references:{},economicProfiles:{},physicalFields:{},readyToRun:false,
  bill:{...input.bill,months:[simulated,input.bill.months[1]!]},
 }};
 const w=mount(ProjectWorkspace,{props:p.props});
 try{
  await flushPromises();
  const totals=w.get('tbody').get('tr');
  expect(totals.get('td[data-value-origin="SIMULATED"]').text()).toBe('210,000');
  expect(totals.get('td[data-value-origin="USER"]').text()).toBe('199,330');
  expect(totals.get('td[data-value-origin="SIMULATED"]').attributes('title')).toBe('模拟数据');
  expect(totals.get('td[data-value-origin="USER"]').attributes('title')).toBe('用户数据');
  await w.get('[data-energy-bill]').trigger('click');
  const editor=w.getComponent(EnergyBillDialog);
  const total=editor.get<HTMLInputElement>('[data-bill-total="0"]');
  const peak=editor.get<HTMLInputElement>('[data-bill-band="0-1"]');
  expect(total.element.value).toBe('210,000.00');
  expect(peak.element.value).toBe('55,000.00');
  expect(total.attributes('data-value-origin')).toBe('SIMULATED');
  expect(peak.attributes('data-value-origin')).toBe('SIMULATED');
  expect(p.ports.prepare).not.toHaveBeenCalled();
  expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('opens only the requested saved project section and its editor without changing the draft or running a calculation',async()=>{
 const p=setup();
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const w=mount(ProjectWorkspace,{attachTo:document.body,props:{...p.props,assistant:true}});
 try{
  await flushPromises();
  expect(w.find('dialog.workspace-preview[open]').exists()).toBe(false);
  w.vm.openAssistantSection('project-summary');
  await flushPromises();
  const preview=w.get('dialog.workspace-preview[open]');
  expect(preview.get('h2').text()).toBe('原项目');
  expect(preview.text()).not.toContain('电费单信息');
  expect(preview.text()).not.toContain('负荷预览');
  await preview.get('button[data-project-settings]').trigger('click');
  await flushPromises();
  const settings=preview.get('.settings-dialog');
  expect(settings.text()).toContain('项目设置');
  await settings.trigger('keydown',{key:'Escape'});
  expect(preview.find('.settings-dialog').exists()).toBe(false);
  await preview.trigger('cancel');
  expect(w.find('dialog.workspace-preview[open]').exists()).toBe(false);
  w.vm.openAssistantSection('key-metrics');
  await flushPromises();
  const metrics=w.get('dialog.workspace-preview[open]');
  expect(metrics.get('h2').text()).toBe('关键指标');
  expect(metrics.text()).not.toContain('测算参数假设');
  expect(metrics.text()).not.toContain('资源与气候');
  await metrics.trigger('cancel');
  w.vm.openAssistantSection('investment-metrics');
  await flushPromises();
  const investments=w.get('dialog.workspace-preview[open]');
  expect(investments.get('h2').text()).toBe('关键投资指标');
  expect(investments.find('[data-finance-report-header]').exists()).toBe(false);
  await investments.trigger('cancel');
  w.vm.openAssistantSection('finance-report');
  await flushPromises();
  const report=w.get('dialog.workspace-preview[open]');
  expect(report.find('[data-finance-report-header]').exists()).toBe(true);
  expect(report.text()).not.toContain('关键投资指标');
  expect(p.port.begin).not.toHaveBeenCalled();
  expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('omits section preview buttons in expert mode while keeping inline views available',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{attachTo:document.body,props:p.props});
 try{
  await flushPromises();
  expect(w.find('[data-section-preview]').exists()).toBe(false);
  const price=w.findAll('[data-panel-views] button').find(button=>button.text()==='电价信息')!;
  await price.trigger('click');
  expect(price.attributes('aria-pressed')).toBe('true');
  expect(w.find('dialog.workspace-preview[open]').exists()).toBe(false);
  expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('allows leaving a read-only opening without saving, retaining disabled project controls',async()=>{
 const p=setup();let finish!:(value:any)=>void;p.port.open.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(w.findComponent(stub).exists()).toBe(false);expect(w.findAll('[data-workspace-page]').every(b=>b.attributes('disabled')!==undefined)).toBe(true);
 expect(await (w.vm as any).canLeave()).toBe(true);expect(p.port.save).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();
 w.unmount();finish({draft:clone(p.saved),archive:null,archiveSha256:null});await flushPromises();
 expect(w.emitted('saved')).toBeUndefined();expect(w.emitted('nameChange')).toBeUndefined();expect(p.port.save).not.toHaveBeenCalled();expect(p.port.cancel).toHaveBeenCalledOnce();
});
it('permits leaving a failed opening and ignores its late failure after another project opens',async()=>{
 const a=setup();let fail!:(reason:Error)=>void;a.port.open.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject;}));
 const first=mount(ProjectWorkspace,{props:a.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(await (first.vm as any).canLeave()).toBe(true);first.unmount();
 const b=setup();b.saved.projectId='b';b.saved.content.projectName='Current project B';b.props.projectId='b';
 const second=mount(ProjectWorkspace,{props:b.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 fail(Error('delayed A failure'));await flushPromises();expect(second.findComponent(stub).props('project')).toMatchObject({id:'b',name:'Current project B'});
 expect(second.text()).not.toContain('delayed A failure');expect(a.port.save).not.toHaveBeenCalled();expect(b.port.save).not.toHaveBeenCalled();second.unmount();
 const broken=setup();broken.port.open.mockRejectedValueOnce(Error('offline'));const third=mount(ProjectWorkspace,{props:broken.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();expect(await (third.vm as any).canLeave()).toBe(true);expect(broken.port.save).not.toHaveBeenCalled();third.unmount();
});
it('uses the current completed receipt when a coalesced flush returns no new receipt',async()=>{
 vi.useFakeTimers();
 const original=ProjectCouplingWorkflow.prototype.flush;
 const flush=vi.spyOn(ProjectCouplingWorkflow.prototype,'flush').mockImplementation(async function(this:ProjectCouplingWorkflow){await original.call(this);return null;});
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{await flushPromises();w.findComponent(stub).vm.$emit('projectChange',{name:'已修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await vi.advanceTimersByTimeAsync(500);await flushPromises();expect(w.get('[data-shared-pages]').text()).toContain('项目资料已保存');expect(w.get('[data-shared-pages]').text()).not.toContain('等待保存');}
 finally{w.unmount();flush.mockRestore();vi.useRealTimers();}
});
it('does not report an older result saved or allow leaving with a new edit after the archive flush',async()=>{
 const p=setup(),workspace=clone(p.saved.content.couplingWorkspace);
 workspace.input.modelInputs.PV={capacityKw:'1188.2'};
 p.saved.content.couplingWorkspace=workspace;
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  const child=w.findComponent(stub),state={name:'原项目',country:'CN',workspace};
  const hooks=child.props('project');
  await hooks.beforeRun(state);
  const latest=clone(workspace);latest.input.modelInputs.PV.capacityKw='1188.85';
  const original=ProjectCouplingWorkflow.prototype.flush;
  vi.spyOn(ProjectCouplingWorkflow.prototype,'flush').mockImplementationOnce(async function(this:ProjectCouplingWorkflow){
   const previous=await original.call(this);
   child.vm.$emit('projectChange',{...state,workspace:latest});
   return previous;
  });
  hooks.afterRun(state,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}});
  expect(await (w.vm as any).canLeave()).toBe(true);
  await flushPromises();
  expect(p.port.save).toHaveBeenCalledTimes(2);
  expect(p.port.save.mock.calls[1]?.[2].couplingWorkspace.input.modelInputs.PV.capacityKw).toBe('1188.85');
  expect(p.port.save.mock.calls[1]?.[3]).toBeNull();
  expect(w.text()).not.toContain('本次测算记录已保存');
  expect(w.text()).toContain('项目资料已保存');
 }finally{w.unmount();}
});
it('keeps existing meter binding while project settings edit only the current energy inputs',async()=>{
 const p=setup(),project=p.saved.content.couplingWorkspace.input;
 const common={...project.common,projectName:'Meter test',countryCode:'CN',meteringPoint:{name:'Existing',number:'00017'}};
 const w=mount(WorkspaceSettingsDialog,{props:{open:true,projectMode:true,
  common,models:project.models,countries:p.props.countries,regions:[]}});
 try{
  expect(w.find('[data-meter-point-id]').exists()).toBe(false);
  expect(w.find('[data-energy-value]').exists()).toBe(true);
  await w.get('form').trigger('submit');
  expect(w.emitted('confirm')?.[0]?.[0]).toMatchObject({common:{meteringPoint:common.meteringPoint}});
 }finally{w.unmount();}
});
it('asks for removal in a second dialog and cancels without emitting removal',async()=>{
 const p=setup(),project=p.saved.content.couplingWorkspace.input;
 const w=mount(WorkspaceSettingsDialog,{attachTo:document.body,props:{open:true,projectMode:true,
  common:project.common,models:project.models,countries:p.props.countries,regions:[]}});
 try{
  await w.get('.remove-project').trigger('click');
  const confirmation=w.get('[role=alertdialog]');
  expect(confirmation.text()).toContain('确定从项目列表移除该项目？');
  expect(confirmation.text()).not.toContain('历史资料和测算记录');
  expect(w.get('.settings-dialog').attributes('inert')).toBeDefined();
  expect(document.activeElement).toBe(confirmation.get('[data-remove-cancel]').element);
  expect(w.emitted('remove')).toBeUndefined();
  await confirmation.trigger('keydown',{key:'Escape'});
  expect(w.find('[role=alertdialog]').exists()).toBe(false);
  expect(document.activeElement).toBe(w.get('.remove-project').element);
  expect(w.emitted('cancel')).toBeUndefined();
  await w.get('.remove-project').trigger('click');
  await w.get('[data-remove-cancel]').trigger('click');
  expect(w.emitted('remove')).toBeUndefined();
  await w.get('.remove-project').trigger('click');
  await w.get('[data-remove-confirm]').trigger('click');
  expect(w.emitted('remove')).toEqual([[]]);
  expect(w.find('[role=alertdialog]').exists()).toBe(false);
 }finally{w.unmount();}
});
it('flushes edits first and preserves the current project after removal failure',async()=>{
 const p=setup(),remove=vi.fn(async()=>({projectId:'a',removedAt:'2026-10-23T08:00:00Z'}));Object.assign(p.port,{remove});
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const hooks=w.findComponent(stub).props('project');
 w.findComponent(stub).vm.$emit('projectChange',{name:'移除前最后输入',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();
 p.port.save.mockRejectedValueOnce(Error('offline'));await hooks.remove();expect(remove).not.toHaveBeenCalled();expect(w.emitted('removed')).toBeUndefined();
 remove.mockRejectedValueOnce(Error('busy'));await hooks.remove();expect(p.saved.content.projectName).toBe('移除前最后输入');expect(w.emitted('removed')).toBeUndefined();expect(w.text()).toContain('移除未完成');
 await hooks.remove();expect(remove).toHaveBeenLastCalledWith('a',2);expect(w.emitted('removed')).toHaveLength(1);
 w.findComponent(stub).vm.$emit('projectChange',{name:'晚到输入',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();expect(p.saved.content.projectName).toBe('移除前最后输入');w.unmount();
});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();native.enabled=false;native.handler=null;native.close.mockClear();native.unlisten.mockClear();});
it('allows switching and closing while a saved proposal is still being read',async()=>{
 native.enabled=true;
 const {props:{port,...props}}=setup();
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(proposalPort,'list').mockResolvedValue([]);
 let finishRead!:()=>void;
 const read=vi.spyOn(proposalPort,'read').mockImplementation(()=>new Promise((_resolve,reject)=>{finishRead=()=>reject(Error('read cancelled'));}));
 const w=mount(ProjectWorkspace,{props:{...props,proposalEntry:{templateId:'template',proposalId:'saved'}},global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();expect(read).toHaveBeenCalledWith('a','saved');
  expect(await w.vm.canLeave()).toBe(true);
  native.handler!({preventDefault:vi.fn()});await flushPromises();
  expect(native.close).toHaveBeenCalledOnce();expect(port.save).not.toHaveBeenCalled();
 }finally{w.unmount();finishRead?.();}
});
it('shows the saved calculation independently of an empty proposal library',async()=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);
 let finish!:(items:[])=>void;
 vi.spyOn(proposalPort,'list').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const w=mount(ProjectWorkspace,{props});
 try{
  await flushPromises();
  expect(w.get('[data-saved-proposals]').text()).toContain('正在读取已保存方案');
  finish([]);
  await flushPromises();
  const bar=w.get('[data-saved-proposals]');
  expect(bar.text()).toContain('尚未生成方案');
  expect(bar.get('[data-open-saved-calculation]').text()).toBe('查看测算归档');
  expect(bar.get('[data-go-to-proposal]').text()).toBe('前往方案输出');
  await bar.get('[data-open-saved-calculation]').trigger('click');
  expect(w.emitted('pageChange')?.at(-1)).toEqual(['ANALYSIS']);
 }finally{w.unmount();}
});
it.each(['INVESTOR','MARKET','OLD_VERSION','WRONG_ARCHIVE','READ_ERROR'] as const)('only reads a saved current investor H5 on reopen: %s',async(kind)=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);
 const proposal={proposalId:'saved-h5',number:1,basis:kind==='MARKET'?'MARKET':'INVESTOR',projectVersionId:kind==='OLD_VERSION'?'older':'v',archiveSha256:(kind==='WRONG_ARCHIVE'?'b':'a').repeat(64)};
 vi.spyOn(proposalPort,'list').mockResolvedValue([proposal] as never);
 const read=vi.spyOn(proposalPort,'read').mockImplementation(async()=>{
  if(kind==='READ_ERROR')throw Error('offline');
  return {proposal,archive} as never;
 });
 const adopt=vi.spyOn(proposalPort,'adopt').mockRejectedValue(Error('must not adopt on reopen'));
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true},global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  expect(read).toHaveBeenCalledTimes(kind==='INVESTOR'||kind==='READ_ERROR'?1:0);
  expect(w.vm.assistantH5State()!==null).toBe(kind==='INVESTOR');
  expect(adopt).not.toHaveBeenCalled();expect(port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('normal Desktop close waits for saving and refuses to close after a failed save',async()=>{
 native.enabled=true;const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 w.findComponent(stub).vm.$emit('projectChange',{name:'关闭前修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();
 let reject!:(e:Error)=>void;p.port.save.mockImplementationOnce(()=>new Promise((_r,r)=>{reject=r;}));
 const event={preventDefault:vi.fn()};native.handler!(event);await flushPromises();expect(event.preventDefault).toHaveBeenCalled();expect(native.close).not.toHaveBeenCalled();
 reject(Error('offline'));await flushPromises();expect(native.close).not.toHaveBeenCalled();expect(w.text()).toContain('保存未完成');
 native.handler!(event);await flushPromises();expect(native.close).toHaveBeenCalledOnce();expect(p.saved.content.projectName).toBe('关闭前修改');w.unmount();expect(native.unlisten).toHaveBeenCalledOnce();
});
it('automatically coalesces edits and removes the independent save action',async()=>{
 vi.useFakeTimers();const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(w.find('[data-save-project]').exists()).toBe(false);
 const child=w.findComponent(stub),state={name:'第一次',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)};
 child.vm.$emit('projectChange',state);await flushPromises();await vi.advanceTimersByTimeAsync(400);
 expect(p.port.save).not.toHaveBeenCalled();child.vm.$emit('projectChange',{...state,name:'第二次'});await flushPromises();
 await vi.advanceTimersByTimeAsync(500);await flushPromises();expect(p.port.save).toHaveBeenCalledOnce();expect(p.saved.content.projectName).toBe('第二次');
 w.unmount();vi.useRealTimers();
});
it('settings save waits for persistence and returns failure without claiming saved',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const hooks=w.findComponent(stub).props('project'),state={name:'设置修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)};
 p.port.save.mockRejectedValueOnce(Error('offline'));
 expect(await hooks.saveSettings(state)).toBe(false);expect(p.saved.content.projectName).toBe('原项目');
 expect(await hooks.saveSettings(state)).toBe(true);expect(p.saved.content.projectName).toBe('设置修改');w.unmount();
});
it('does not silently save a failed settings submission after the user cancels it',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 p.port.save.mockRejectedValueOnce(Error('offline'));
 expect(await w.findComponent(stub).props('project').saveSettings({name:'未确认成功',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)})).toBe(false);
 expect(await (w.vm as any).canLeave()).toBe(true);expect(p.saved.content.projectName).toBe('原项目');expect(p.port.save).toHaveBeenCalledOnce();w.unmount();
});
it('never replaces edits made during a calculation with its starting input',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const child=w.findComponent(stub),state={name:'原项目',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)},hooks=child.props('project');
 await hooks.beforeRun(state);child.vm.$emit('projectChange',{...state,name:'运行时修改的名称'});await flushPromises();
 hooks.afterRun(state,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}});
 await (w.vm as any).canLeave();await flushPromises();
 expect(p.port.save.mock.calls[0]![2].projectName).toBe('运行时修改的名称');expect(p.port.save.mock.calls[0]![3]).toBeNull();w.unmount();
});
it('keeps an unsaved calculation warning after unchanged input is emitted and saving fails',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const child=w.findComponent(stub),state={name:'原项目',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)};
 const hooks=child.props('project');await hooks.beforeRun(state);
 p.port.save.mockRejectedValueOnce(Error('offline'));
 hooks.afterRun(state,{actual:{requestId:'p'},finance:{requestId:'f'},baselines:{}});
 child.vm.$emit('projectChange',state);await flushPromises();
 expect(w.text()).toContain('保存未完成');
 p.port.save.mockRejectedValueOnce(Error('offline'));expect(await (w.vm as any).canLeave()).toBe(false);
 expect(await (w.vm as any).canLeave()).toBe(true);expect(p.port.save.mock.calls.at(-1)?.[3]).not.toBeNull();w.unmount();
});
it('reuses the four-page workspace; reopening a configured project does not refresh or calculate',async()=>{
 const p=setup();
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const child=w.findComponent(stub);expect(child.exists()).toBe(true);expect(child.props('project').name).toBe('原项目');expect(child.props('project').prepareOnOpen).toBe(false);expect(p.ports.prepare).not.toHaveBeenCalled();
 child.vm.$emit('projectChange',{name:'修改项目',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();expect(w.text()).toContain('等待保存');
 await (w.vm as any).canLeave();await flushPromises();expect(p.port.save).toHaveBeenCalledOnce();expect(w.text()).toContain('项目资料已保存');expect(p.port.save.mock.calls[0]![3]).toBeNull();
 expect(w.emitted('saved')?.[0]?.[0]).toBe('修改项目');expect(w.emitted('saved')?.[0]?.[2]).toBe('2026-10-23');w.unmount();expect(p.port.cancel).toHaveBeenCalled();
});
it('resumes the first preparation for a saved project with annual energy and no load or adopted sources',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace;
 workspace.input.models=['PV','STORAGE'];workspace.input.common.energyInputMode='ANNUAL_ENERGY';
 workspace.input.common.annualEnergyKwh='1580000';
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  expect(w.findComponent(stub).props('project')).toMatchObject({prepareOnOpen:false,restoreOnly:false,resumePreparation:true});
  expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('saves the resumed hourly load and restores the same values on the next open',async()=>{
 const p=setup(),input=p.saved.content.couplingWorkspace.input;
 input.models=['PV','STORAGE'];input.common.energyInputMode='ANNUAL_ENERGY';input.common.annualEnergyKwh='1580000';
 const timestamps=pvClassificationAxis({start:'2025-10-01',endExclusive:'2026-10-01'});
 const load={origin:'GENERATED' as const,timestamps,series:{load_kw:timestamps.map((_,i)=>String(i%24+1))},
  missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 const basic:CouplingWorkspacePreparation={regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},
  physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false,load};
 const prepareBasics=vi.fn(async(_input:ProjectCouplingDraft['input'])=>basic),props={...p.props,ports:{...p.ports,prepareBasics,prepare:vi.fn(async()=>basic)}};
 const first=mount(ProjectWorkspace,{props});
 try{
  await vi.waitFor(()=>{expect(first.findComponent(CouplingWorkspace).vm.exportProject().workspace.input.load?.series.load_kw).toHaveLength(8760);});
  expect(first.get('[data-summary-transformer]').text()).toBe('变压器估算 630 kVA');
  expect(first.get('[data-summary-billing]').text()).toBe('容量计费');
  expect(prepareBasics.mock.calls[0]?.[0].common).toMatchObject({transformerCapacityKva:'630',gridImportLimitKw:'567'});
  expect(await (first.vm as any).canLeave()).toBe(true);
  expect(p.saved.content.couplingWorkspace.input.load).toEqual(load);
  expect(p.saved.content.couplingWorkspace.input.common).toMatchObject({transformerCapacityKva:null,gridImportLimitKw:null});
  expect(p.saved.content.couplingWorkspace.adopted).toBeNull();
 }finally{first.unmount();}
 prepareBasics.mockClear();
 const reopened=mount(ProjectWorkspace,{props});
 try{
  await flushPromises();
  expect(reopened.findComponent(CouplingWorkspace).vm.exportProject().workspace.input.load).toEqual(load);
  expect(prepareBasics).toHaveBeenCalledOnce();
  expect(prepareBasics.mock.calls[0]?.[0].load).toEqual(load);
  expect(prepareBasics.mock.calls[0]?.[0].common.gridImportLimitKw).toBe('567');
 }finally{reopened.unmount();}
}, 15000);
it('retries an unarchived project that adopted load but could not recommend PV capacity',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 input.models=['PV','STORAGE'];input.common.annualEnergyKwh='2140000';
 input.modelInputs={PV:{capacityKw:null,capacityTier:null,tiltDeg:null}};
 const timestamps=pvClassificationAxis({start:'2025-10-01',endExclusive:'2026-10-01'});
 input.load={origin:'GENERATED',timestamps,series:{load_kw:timestamps.map(()=>'1')},
  missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 workspace.adopted={catalog:{profileStatus:'PUBLISHED'},sources:null,preparation:{
  regions:[],spotNodes:[],modelInputs:{},references:{},economicProfiles:{},physicalFields:{},readyToRun:true,
  inputIssues:[{model:'PV',field:'capacityTier',reason:'SOURCE'}],
 }};
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  expect(w.findComponent(stub).props('project')).toMatchObject({resumePreparation:true,restoreOnly:false});
 }finally{w.unmount();}
});
it('passes the archived climate pin separately when automatically retrying adopted sources',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 input.models=['PV'];input.common.annualEnergyKwh='2140000';input.modelInputs={PV:{capacityKw:null,capacityTier:null}};
 const timestamps=pvClassificationAxis({start:'2025-10-01',endExclusive:'2026-10-01'});
 input.load={origin:'GENERATED',timestamps,series:{load_kw:timestamps.map(()=>'1')},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 const pin={countryCode:'CN',regionObjectId:input.common.countyObjectId??input.common.provinceObjectId,sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 workspace.adopted={catalog:{countryCode:'CN',projectType:input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},
  sources:null,preparation:{regions:[],spotNodes:[],modelInputs:{},references:{},economicProfiles:{},physicalFields:{},readyToRun:true,
   inputIssues:[{model:'PV',field:'capacityTier',reason:'SOURCE'}]}};
 const retainedWeatherReference=vi.fn(()=>pin),prepareBasics=vi.fn(async(..._args:any[])=>{throw Error('STOP_AFTER_PIN_CHECK');});
 const w=mount(ProjectWorkspace,{props:{...p.props,ports:{...p.ports,retainedWeatherReference,prepareBasics}}});
 try{
  await vi.waitFor(()=>expect(prepareBasics).toHaveBeenCalledOnce());
  expect(retainedWeatherReference).toHaveBeenCalledOnce();
  expect(prepareBasics.mock.calls[0]?.[2]).toBeUndefined();
  expect(prepareBasics.mock.calls[0]?.[6]).toEqual(pin);
  expect(p.saved.content.couplingWorkspace.adopted?.sources).toBeNull();
 }finally{w.unmount();}
});
it('persists V1 before clearing adoption on a real settings month save and resumes that pin after closing immediately',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 Object.assign(input.common,{provinceObjectId:'10000000-0000-4000-8000-000000000001',cityObjectId:'10000000-0000-4000-8000-000000000002',countyObjectId:'10000000-0000-4000-8000-000000000003',annualEnergyKwh:'1000'});
 input.models=['PV'];input.modelInputs={PV:{capacityKw:'100',capacityTier:'MANUAL'}};
 const reference={countryCode:'CN',regionObjectId:input.common.countyObjectId,sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const preparation:CouplingWorkspacePreparation={regions:[],spotNodes:[],modelInputs:{PV:{capacityKw:'100'}},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},loadPolicy:null,climate:{},readyToRun:false};
 workspace.adopted={catalog:{countryCode:'CN',projectType:input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},preparation,
  sources:{countryCode:'CN',projectType:input.common.projectType,businessMonth:input.common.businessMonth,sessionId:'synthetic',products:[],scenes:{},weatherIndex:null,weatherReference:reference,wind:{}}};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const finishes:((value:CouplingWorkspacePreparation)=>void)[]=[];
 const prepareBasics=vi.fn((..._args:any[])=>new Promise<CouplingWorkspacePreparation>(resolve=>finishes.push(resolve)));ports.prepareBasics=prepareBasics;
 const first=mount(ProjectWorkspace,{props:{...p.props,ports}});
 try{
  await flushPromises();await first.get('[data-project-settings]').trigger('click');
  const dialog=first.findComponent(WorkspaceSettingsDialog);await dialog.get('input[type=month]').setValue('2026-11');await dialog.get('form').trigger('submit');
  await vi.waitFor(()=>expect(p.saved.content.couplingWorkspace.editor.weatherResourcePin?.reference).toEqual(reference));
  expect(p.saved.content.couplingWorkspace.adopted).toBeNull();expect(p.saved.content.couplingWorkspace.input.common.businessMonth).toBe('2026-11');
 }finally{first.unmount();}
 prepareBasics.mockClear();const reopened=mount(ProjectWorkspace,{props:{...p.props,ports}});
 try{
  await vi.waitFor(()=>expect(prepareBasics).toHaveBeenCalledOnce());
  expect(prepareBasics.mock.calls[0]?.[6]).toEqual(reference);
  expect(reopened.findComponent(CouplingWorkspace).vm.exportProject().workspace.editor.weatherResourcePin?.reference).toEqual(reference);
 }finally{reopened.unmount();for(const finish of finishes)finish(preparation);await flushPromises();}
});
it('keeps adopted V1 and original model values when explicit update sees V2 but its annual source is unavailable',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 Object.assign(input.common,{provinceObjectId:'10000000-0000-4000-8000-000000000001',cityObjectId:'10000000-0000-4000-8000-000000000002',countyObjectId:'10000000-0000-4000-8000-000000000003',annualEnergyKwh:'1000'});
 input.models=['PV'];input.modelInputs={PV:{capacityKw:'100',capacityTier:'MANUAL'}};
 const reference={countryCode:'CN',regionObjectId:input.common.countyObjectId,sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const preparation:CouplingWorkspacePreparation={regions:[],spotNodes:[],modelInputs:{PV:{capacityKw:'100'}},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},loadPolicy:null,climate:{},readyToRun:false};
 workspace.adopted={catalog:{countryCode:'CN',projectType:input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},preparation,
  sources:{countryCode:'CN',projectType:input.common.projectType,businessMonth:input.common.businessMonth,sessionId:'synthetic',products:[],scenes:{},weatherIndex:null,weatherReference:reference,wind:{}}};
 const weather={distribution:vi.fn(async()=>({countryCode:'CN',sourceYear:2024,regions:[{regionObjectId:reference.regionObjectId,parentRegionObjectId:input.common.cityObjectId,displayName:'合成县',level:'COUNTY' as const}],
  resources:[{regionObjectId:reference.regionObjectId,displayName:'合成县',level:'COUNTY',year:2024,resourceVersion:'c'.repeat(64)}]})),month:vi.fn(async()=>{throw Error('WEATHER_HTTP_409');})};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({weather})});
 const w=mount(ProjectWorkspace,{props:{...p.props,ports}});
 try{
  await flushPromises();await w.get('[data-adopt-suite]').trigger('click');
  await vi.waitFor(()=>expect(w.text()).toContain('原来采用的气候资料'));
  const state=w.findComponent(CouplingWorkspace).vm.exportProject().workspace;
  expect(state.adopted?.sources?.weatherReference).toEqual(reference);expect(state.input.modelInputs.PV?.capacityKw).toBe('100');
  expect(weather.month).toHaveBeenCalled();
 }finally{w.unmount();}
});
it('keeps a received empty draft byte-equivalent through opening initialization and remount until settings are confirmed',async()=>{
 const p=setup(),original=clone(p.saved.content);
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 vi.useFakeTimers();
 try{
  for(let opening=0;opening<2;opening++){
   const w=mount(ProjectWorkspace,{props:{...p.props,ports}});
   try{
    await flushPromises();await vi.advanceTimersByTimeAsync(1000);await flushPromises();
    const settings=w.findComponent(WorkspaceSettingsDialog);
    expect(settings.props('open')).toBe(true);
    expect(settings.get('form').isVisible()).toBe(true);
    expect(p.saved.revision).toBe(1);
    expect(p.saved.content).toEqual(original);
    expect(p.port.save).not.toHaveBeenCalled();
    expect(p.port.begin).not.toHaveBeenCalled();
   }finally{w.unmount();await flushPromises();}
  }
 }finally{vi.useRealTimers();}
});
it('still saves explicit settings edits on a received empty draft',async()=>{
 const p=setup(),ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const w=mount(ProjectWorkspace,{props:{...p.props,ports}});
 try{
  await flushPromises();
  const dialog=w.findComponent(WorkspaceSettingsDialog);
  expect(dialog.props('open')).toBe(true);
  await dialog.get('[data-project-name]').setValue('Confirmed local edit');
  await dialog.get('[data-project-model="PV"]').setValue(true);
  await dialog.get('form').trigger('submit');
  await vi.waitFor(()=>expect(p.saved.content.projectName).toBe('Confirmed local edit'));
  expect(p.saved.content.couplingWorkspace.input.models).toEqual(['PV']);
  expect(p.saved.revision).toBeGreaterThan(1);
  expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('opens incomplete saved settings without silently adopting current catalogue defaults',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try {
  await flushPromises();
  expect(w.findComponent(stub).props('project')).toMatchObject({prepareOnOpen:true,restoreOnly:true});
  expect(p.port.save).not.toHaveBeenCalled();
  expect(p.port.begin).not.toHaveBeenCalled();
 } finally {w.unmount();}
});
it('warns on leaving dirty input and preserves it when save conflicts',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 w.findComponent(stub).vm.$emit('projectChange',{name:'未保存项目',country:'CN',workspace:p.saved.content.couplingWorkspace});await flushPromises();
 p.port.save.mockRejectedValueOnce(Error('DRAFT_REVISION_CONFLICT'));expect(await (w.vm as any).canLeave()).toBe(false);await flushPromises();expect(w.text()).toContain('保存冲突');expect(w.text()).not.toContain('DRAFT_REVISION');
 expect(await (w.vm as any).canLeave()).toBe(true);w.unmount();
});
it('does not claim saved or allow leaving while the save receipt is pending',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 let finish!:(v:any)=>void;p.port.save.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
 w.findComponent(stub).vm.$emit('projectChange',{name:'待回执',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();
 let left=false;const leaving=(w.vm as any).canLeave().then((ok:boolean)=>{left=ok;});await flushPromises();expect(w.text()).toContain('正在保存');expect(left).toBe(false);
 finish({projectId:'a',draftRevision:2,projectVersionId:null,archiveSha256:null,savedAt:'2026-10-23'});await leaving;await flushPromises();expect(left).toBe(true);expect(w.text()).toContain('项目资料已保存');w.unmount();
});

it('restores only the archive whose saved content matches the current draft regardless of key order',async()=>{
 const reverse=(value:any):any=>Array.isArray(value)?value.map(reverse):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reverse(v)])):value;
 for(const matches of [true,false]){
  const p=setup();p.saved.content.couplingWorkspace.input.modelInputs.PV={capacityKw:'211'};
  const oldContent=reverse(clone(p.saved.content));if(!matches)oldContent.couplingWorkspace.input.modelInputs.PV.capacityKw='210';
  const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:oldContent,inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
  p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
  const restored={actual:{},finance:{},baselines:{}} as any,restore=vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>restored,complete:()=>restored,dispose:()=>{}});
  const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
  const project=w.findComponent(stub).props('project');
  expect(project.resultStale).toBe(!matches);expect(project.result).toEqual(matches?restored:null);expect(restore).toHaveBeenCalledTimes(matches?1:0);
  if(!matches)expect(w.text()).toContain('项目参数已修改，请重新测算');
  expect(p.port.save).not.toHaveBeenCalled();w.unmount();restore.mockRestore();
 }
});


it('starts owned input persistence during the calculation debounce and shares its current binding',async()=>{
 vi.useFakeTimers();const {ProjectInputCodec}=await import('../../application/projectCouplingWorkflow');
 const p=setup(),raw=clone(p.saved.content.couplingWorkspace);raw.input.common.projectType='COMMERCIAL_INDUSTRIAL';raw.input.models=['PV','STORAGE'];raw.input.modelInputs={PV:{capacityKw:'200'},STORAGE:{capacityKwh:'233'}};raw.input.commonFinance={enabled:false,values:{}};
 const codec=new ProjectInputCodec(),workspace=codec.pack('owned-source',{...raw.input,common:{...raw.input.common,projectName:'原项目',countryCode:'CN'}},raw.editor,null);
 let finish!:(v:any)=>void;const prepareInput=vi.fn(()=>new Promise<any>(resolve=>finish=resolve)),editInput=vi.fn(async()=>{throw Error('UNEXPECTED_DUPLICATE_SAVE');});Object.assign(p.port,{prepareInput,editInput});
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 const child=w.findComponent(stub),state={name:'原项目',country:'CN',workspace};child.vm.$emit('projectChange',state);await flushPromises();
 expect(prepareInput).toHaveBeenCalledOnce();expect(p.port.begin).not.toHaveBeenCalled();
 const updates=w.emitted('nameChange')?.length;let began=false;const beginning=child.props('project').beforeRun(state).then(()=>began=true);await flushPromises();expect(began).toBe(false);expect(w.emitted('nameChange')?.length).toBe(updates);
 finish({projectId:'a',draftRevision:2,savedAt:'2026-10-25',projectVersionId:null,archiveSha256:null,inputOwnerId:'owner',sourceFingerprint:'b'.repeat(64),sequence:1,token:'current',inputFingerprint:'a'.repeat(64)});
 await beginning;expect(began).toBe(true);expect(prepareInput).toHaveBeenCalledOnce();expect(editInput).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();w.unmount();
});

it('renders the saved project input while archive reading is still pending',async()=>{
 const {ownSavedProjectDraft}=await import('../../application/projectWorkflow');const p=setup();
 const initial=ownSavedProjectDraft(structuredClone(p.saved));let finish!:(v:any)=>void;
 p.port.open.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
 const w=mount(ProjectWorkspace,{props:{...p.props,initialDraft:initial},global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(w.findComponent(stub).exists()).toBe(true);expect(w.findComponent(stub).props('project').name).toBe('原项目');
 expect(p.ports.prepare).not.toHaveBeenCalled();expect(p.ports.assemble).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();
 w.findComponent(stub).vm.$emit('projectChange',{name:'读取期间修改',country:'CN',workspace:structuredClone(p.saved.content.couplingWorkspace)});await flushPromises();
 finish({draft:structuredClone(initial),archive:null,archiveSha256:null});await flushPromises();
 expect(w.emitted('nameChange')?.at(-1)).toEqual(['读取期间修改']);await (w.vm as any).canLeave();w.unmount();
});

it('restores only saved joint views first and reads independent baselines on the requested report page',async()=>{
 const p=setup(),actual={actual:{},finance:{},baselines:{}} as any,full={...actual,baselines:{PV:{physical:{},finance:{}}}};
 const complete=vi.fn(()=>full),dispose=vi.fn();
 const restore=vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>actual,complete,dispose});
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
 try{await flushPromises();expect(w.findComponent(stub).props('project').result).toEqual(actual);expect(complete).not.toHaveBeenCalled();
  w.findComponent(stub).vm.$emit('pageChange','FINANCE');await vi.waitFor(()=>expect(complete).toHaveBeenCalledOnce());await flushPromises();expect(w.findComponent(stub).props('project').result).toEqual(full);expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();restore.mockRestore();}expect(dispose).toHaveBeenCalled();
});

it('discards a delayed saved baseline read after input changes or leaving the report page',async()=>{
 for(const action of ['edit','page'] as const){
  const p=setup(),actual={actual:{},finance:{},baselines:{}} as any,complete=vi.fn(()=>({...actual,baselines:{PV:{physical:{},finance:{}}}})),dispose=vi.fn();
  const restore=vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>actual,complete,dispose});
  const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
  p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
  let frame:FrameRequestCallback|undefined;const raf=vi.spyOn(window,'requestAnimationFrame').mockImplementation(callback=>{frame=callback;return 1;});
  const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});
  try{await flushPromises();const child=w.findComponent(stub);child.vm.$emit('pageChange','FINANCE');await flushPromises();expect(frame).toBeTypeOf('function');
   if(action==='edit')child.vm.$emit('projectChange',{name:'报告等待期间修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});
   else child.vm.$emit('pageChange','BASICS');
   await flushPromises();frame!(0);await flushPromises();expect(complete).not.toHaveBeenCalled();expect(w.findComponent(stub).props('project').result).toEqual(actual);
   if(action==='edit')expect(dispose).toHaveBeenCalledOnce();
  }finally{w.unmount();restore.mockRestore();raf.mockRestore();}
 }
});

it('restores qualified saved metrics first and retires a late complete read after an edit',async()=>{
 const p=setup(),restore=vi.fn(),restoreComplete=vi.fn();let finish!:(v:any)=>void;
 const saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{projectIrr:{value:'0.12',status:'COMPLETE'}}}};
 const openSummary=vi.fn(async()=>({draft:clone(p.saved),saved})),readSaved=vi.fn(()=>new Promise<any>(r=>{finish=r;})),releaseSaved=vi.fn(async()=>{});
 Object.assign(p.port,{openSummary,readSaved,releaseSaved});
 const child={...stub,methods:{restoreSavedMetrics:restore,restoreSavedResult:restoreComplete}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 await flushPromises();expect(openSummary).toHaveBeenCalledOnce();expect(p.port.open).not.toHaveBeenCalled();expect(restore).toHaveBeenCalledWith(saved.result);expect(readSaved).not.toHaveBeenCalled();
 w.findComponent(child).vm.$emit('pageChange','FINANCE');await flushPromises();await new Promise(r=>setTimeout(r,35));await flushPromises();expect(readSaved).toHaveBeenCalledOnce();
 w.findComponent(child).vm.$emit('projectChange',{name:'新输入',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();expect(releaseSaved).toHaveBeenCalledWith('a','saved-read');
 finish({draft:clone(p.saved),archive:null,archiveSha256:null});await flushPromises();expect(restoreComplete).not.toHaveBeenCalled();w.unmount();
});

it('keeps a V2 eleven-card summary available while complete reports preload on the assumptions page',async()=>{
 const p=setup(),restore=vi.fn(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{projectIrr:{value:'0.12',status:'COMPLETE'}},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const openSummary=vi.fn(async()=>({draft:clone(p.saved),saved})),readSaved=vi.fn(),releaseSaved=vi.fn(async()=>{});Object.assign(p.port,{openSummary,readSaved,releaseSaved});const child={...stub,methods:{restoreSavedMetrics:restore}};const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await flushPromises();expect(restore).toHaveBeenCalledWith(saved.result);w.findComponent(child).vm.$emit('pageChange','ASSUMPTIONS');await flushPromises();await vi.waitFor(()=>expect(readSaved).toHaveBeenCalledOnce());expect(restore).toHaveBeenCalledWith(saved.result);expect(p.port.begin).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();}finally{w.unmount();}
});

it('opens Basic Information directly and never flashes the saved indicator page while full input preparation is suspended',async()=>{
 const p=setup();let finish!:(v:any)=>void;const task=new Promise(resolve=>{finish=resolve;});
 const metrics=Object.fromEntries(['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback'].map(k=>[k,{value:'0.123',status:'COMPLETE'}]));
 Object.assign(p.port,{openSummary:vi.fn(async(_id:any,_initial:any,onHead:any)=>{onHead({kind:'PROJECT_OPEN_DISPLAY_V2',projectId:'a',revision:1,savedAt:'2026-10-27',head:{projectName:'已存项目先显示',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED',summary:{annualEnergyKwh:'2100000',transformerKva:'2000',region:'广东省',models:['PV','STORAGE']}},saved:{matchesInput:true,result:{metrics}}});return task;})});
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(w.find('[data-project-opening-display]').exists()).toBe(true);expect(w.find('.project-opening-card').exists()).toBe(false);expect(w.get('[aria-label="测算业务流程"]').findAll('button').map(b=>b.text())).toEqual(['基础信息','模拟假设','仿真分析','财务分析','寻优分析']);expect(w.text()).toContain('加载中');expect(w.text()).not.toContain('12.30');expect(w.get('[data-project-opening-basics]').text()).toContain('基础信息');expect(w.findComponent(stub).exists()).toBe(false);expect(p.ports.prepare).not.toHaveBeenCalled();
 finish({draft:clone(p.saved),saved:null});await flushPromises();expect(w.find('[data-project-opening-display]').exists()).toBe(false);expect(w.findComponent(stub).exists()).toBe(true);w.unmount();
});

it('passes authoritative project creation time through both saved input and archive opening',async()=>{
 const p=setup(),createdAt='2026-10-10T12:34:56+08:00',w=mount(ProjectWorkspace,{props:{...p.props,createdAt},global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();
 expect(w.findComponent(stub).props('project').createdAt).toBe(createdAt);w.unmount();
});

it('always starts a reopened project on Basic Information even when an old timing caller supplies ASSUMPTIONS',async()=>{
 const p=setup(),w=mount(ProjectWorkspace,{props:{...p.props,activePage:'ASSUMPTIONS'},global:{stubs:{CouplingWorkspace:stub}}});await flushPromises();expect(w.findComponent(stub).props('activePage')).toBe('BASICS');expect(w.findComponent(stub).props('project').id).toBe('a');expect(p.ports.prepare).not.toHaveBeenCalled();w.findComponent(stub).vm.$emit('pageChange','FINANCE');await flushPromises();expect(w.findComponent(stub).props('activePage')).toBe('FINANCE');w.unmount();
});

it('loads only the existing finance partition once for legacy baseline cards, never the complete archive or a calculation',async()=>{
 const p=setup();p.saved.content.couplingWorkspace!.input.models=['PV'];const saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const readSaved=vi.fn(),readPage=vi.fn(async()=>({page:'FINANCE'})),restore=vi.fn();Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readSaved,readPage,releaseSaved:vi.fn(async()=>{})});
 const restored={actual:{} as any,baselines:{PV:{views:[]}} as any};const spy=vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(restored);const child={...stub,methods:{restoreSavedFinance:restore,restoreSavedMetrics:vi.fn()}};
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});try{
  await flushPromises();expect(readPage).not.toHaveBeenCalled();w.findComponent(child).vm.$emit('pageChange','ASSUMPTIONS');await flushPromises();await new Promise(r=>setTimeout(r,40));await flushPromises();
   await vi.waitFor(()=>expect(readPage).toHaveBeenCalledTimes(2));expect((readPage.mock.calls[0] as any)?.[2]).toBe('FINANCE');expect(restore).toHaveBeenCalledWith(restored);expect(readSaved).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();expect(p.ports.assemble).not.toHaveBeenCalled();
   w.findComponent(child).vm.$emit('pageChange','BASICS');w.findComponent(child).vm.$emit('pageChange','ASSUMPTIONS');await flushPromises();await new Promise(r=>setTimeout(r,40));expect(readPage).toHaveBeenCalledTimes(2);
 }finally{w.unmount();spy.mockRestore();}
});

it('does not repeat a failed legacy baseline read or replace saved metrics with incomplete values',async()=>{
 const p=setup();p.saved.content.couplingWorkspace!.input.models=['PV'];const saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const readPage=vi.fn(async()=>{throw Error('unavailable');}),restore=vi.fn();Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:restore}};const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
  try{await flushPromises();w.findComponent(child).vm.$emit('pageChange','ASSUMPTIONS');await vi.waitFor(()=>expect(readPage).toHaveBeenCalledTimes(2));expect(readPage.mock.calls.map(c=>(c as any)[2])).toEqual(['FINANCE','ANALYSIS']);expect(restore).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();expect(w.text()).toContain('部分已保存结果读取未完成');}finally{w.unmount();}
});

it.each([['PV'],['STORAGE'],['WIND'],['CHARGING'],['DIESEL'],['PV','STORAGE'],['WIND','STORAGE']].map(models=>({models})))('reopens $models with the complete reader when the transport has no page partitions, never recalculating',async({models})=>{
 const p=setup();p.saved.content.couplingWorkspace.input.models=models;
 const saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{projectIrr:{value:'0.12',status:'COMPLETE'}}}};
 const archive:any={schemaVersion:1,projectId:'a',projectVersionId:'version',draftRevision:1,content:clone(p.saved.content),inputFingerprint:'a'.repeat(64),createdAt:'2026-11-02',calculation:{selection:{},records:{}}};
 const complete=vi.fn(()=>({actual:{runId:'saved-physical'},finance:{requestId:'saved-finance'},baselines:{}} as any)),dispose=vi.fn();
 const reader=vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:complete,complete,dispose});
 const restore=vi.fn(),readPage=vi.fn(),readSaved=vi.fn(async()=>({draft:clone(p.saved),archive,archiveSha256:'b'.repeat(64)}));
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readSaved,releaseSaved:vi.fn(async()=>{})});
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedResult:restore,restoreSavedPhysical:vi.fn()}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{
  await flushPromises();expect(readSaved).not.toHaveBeenCalled();
  w.findComponent(child).vm.$emit('pageChange','ASSUMPTIONS');await flushPromises();await new Promise(r=>setTimeout(r,40));await flushPromises();
  expect(readSaved).toHaveBeenCalledOnce();expect(readPage).not.toHaveBeenCalled();expect(restore).toHaveBeenCalledWith(complete.mock.results[0]!.value);
  for(const page of ['ANALYSIS','FINANCE','BASICS','ASSUMPTIONS']){w.findComponent(child).vm.$emit('pageChange',page);await flushPromises();}
  expect(readSaved).toHaveBeenCalledOnce();expect(complete).toHaveBeenCalledOnce();expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();expect(p.ports.assemble).not.toHaveBeenCalled();
 }finally{w.unmount();reader.mockRestore();}
});

it('restores the complete archive when Finance opens first on a transport without page partitions',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{}}};
 const archive:any={schemaVersion:1,projectId:'a',projectVersionId:'version',draftRevision:1,content:clone(p.saved.content),inputFingerprint:'a'.repeat(64),createdAt:'2026-11-02',calculation:{selection:{},records:{}}};
 const result:any={actual:{},finance:{},baselines:{}},restore=vi.fn(),complete=vi.fn(()=>result),spy=vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>result,complete,dispose:vi.fn()});
 const readSaved=vi.fn(async()=>({draft:clone(p.saved),archive,archiveSha256:'b'.repeat(64)})),readPage=vi.fn();Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readSaved,releaseSaved:vi.fn(async()=>{})});
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedResult:restore}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await flushPromises();w.findComponent(child).vm.$emit('pageChange','FINANCE');await flushPromises();await new Promise(r=>setTimeout(r,40));await flushPromises();expect(restore).toHaveBeenCalledWith(result);expect(readPage).not.toHaveBeenCalled();expect(p.ports.assemble).not.toHaveBeenCalled();}finally{w.unmount();spy.mockRestore();}
});

it('marks saved result reads as loading until the exact finance partition resolves, including optimization',async()=>{
 const p=setup();let finish!:(v:any)=>void;const waiting=new Promise(r=>{finish=r;});
 const saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const readPage=vi.fn(()=>waiting),restore=vi.fn();Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const partition={actual:{} as any,baselines:{}};const spy=vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition),child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:restore}};
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});try{
  await flushPromises();expect(w.findComponent(child).props('resultsLoading')).toBe(false);w.findComponent(child).vm.$emit('pageChange','OPTIMIZATION');await flushPromises();expect(w.findComponent(child).props('resultsLoading')).toBe(true);
  await new Promise(r=>setTimeout(r,40));expect((readPage.mock.calls[0] as any)?.[2]).toBe('FINANCE');finish({page:'FINANCE'});await flushPromises();expect(restore).toHaveBeenCalledWith(partition);expect(w.findComponent(child).props('resultsLoading')).toBe(false);expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();spy.mockRestore();}
});

it('ends loading when the opening result read fails after saved input is visible',async()=>{
 const {ownSavedProjectDraft}=await import('../../application/projectWorkflow');const p=setup();
 const initial=ownSavedProjectDraft(structuredClone(p.saved));let fail!:(e:Error)=>void;
 p.port.open.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject;}));
 const w=mount(ProjectWorkspace,{props:{...p.props,initialDraft:initial},global:{stubs:{CouplingWorkspace:stub}}});
 try{await flushPromises();expect(w.findComponent(stub).props('resultsLoading')).toBe(true);
  fail(Error('read unavailable'));await flushPromises();expect(w.findComponent(stub).props('resultsLoading')).toBe(false);
  expect(w.text()).toContain('已保存结果读取未完成');expect(w.findComponent(stub).props('project').workspace).toEqual(p.saved.content.couplingWorkspace);
  expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});


it.each([true,false])('reuses preloaded pages with or without compact cards (%s) without reading the complete archive or calculating again',async compact=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},...(compact?{keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}:{})}};
 const readPage=vi.fn(async(_id:any,_token:any,page:any)=>({page}));
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const finance=vi.fn(),physical=vi.fn(),partition:any={actual:{},baselines:{}};
 vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);
 vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,emits:[...stub.emits,'reportSelect'],methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}};
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 const settle=async()=>{await flushPromises();await new Promise(r=>setTimeout(r,45));await flushPromises();};
 try{
   await flushPromises();const c=w.findComponent(child);expect(readPage).not.toHaveBeenCalled();await vi.waitFor(()=>expect(physical).toHaveBeenCalledOnce());
   for(const [page,scope] of [['FINANCE','PV'],['FINANCE','ACTUAL'],['ANALYSIS','STORAGE'],['ANALYSIS','ACTUAL']] as const){c.vm.$emit('pageChange',page);c.vm.$emit('reportSelect',page,scope);await settle();}
   expect(readPage).toHaveBeenCalledTimes(2);expect(finance).toHaveBeenCalledOnce();expect(physical).toHaveBeenCalledOnce();
  expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it('queues the latest saved model selection after a pending page read and discards it on edit',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const finishes:((v:any)=>void)[]=[],readPage=vi.fn(()=>new Promise(r=>finishes.push(r)));
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const restore=vi.fn();vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue({actual:{} as any,baselines:{}});
 const child={...stub,emits:[...stub.emits,'reportSelect'],methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:restore}};
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 const settle=async()=>{await flushPromises();await new Promise(r=>setTimeout(r,45));await flushPromises();};
 try{
  await flushPromises();const c=w.findComponent(child);c.vm.$emit('pageChange','FINANCE');await settle();
  c.vm.$emit('reportSelect','FINANCE','PV');c.vm.$emit('reportSelect','FINANCE','STORAGE');await flushPromises();expect(readPage).toHaveBeenCalledOnce();
  finishes[0]!({page:'FINANCE'});await settle();expect(readPage).toHaveBeenCalledTimes(2);expect((readPage.mock.calls[1] as any)[4]).toBe('STORAGE');
  c.vm.$emit('projectChange',{name:'读取期间修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();
  finishes[1]!({page:'FINANCE'});await settle();expect(restore).toHaveBeenCalledOnce();expect(readPage).toHaveBeenCalledTimes(2);expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();}
});


it.each([false,true])('automatically preloads all saved report partitions without tab clicks, compositor paused=%s',async(paused)=>{
 const stoppedFrame=paused?vi.spyOn(window,'requestAnimationFrame').mockImplementation(()=>1):null;
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const readPage=vi.fn(async(_id:any,_token:any,page:any)=>({page}));Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});
 const partition:any={actual:{},baselines:{}},finance=vi.fn(),physical=vi.fn();vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await flushPromises();expect(w.findComponent(child).props('activePage')).toBe('BASICS');expect(readPage).not.toHaveBeenCalled();
 await vi.waitFor(()=>expect(readPage).toHaveBeenCalledTimes(2));await flushPromises();
 expect(readPage.mock.calls.map(c=>[c[2],(c as any)[4]??'ALL'])).toEqual([['FINANCE','ALL'],['ANALYSIS','ALL']]);expect(finance).toHaveBeenCalledOnce();expect(physical).toHaveBeenCalledOnce();
 w.findComponent(child).vm.$emit('pageChange','FINANCE');w.findComponent(child).vm.$emit('pageChange','ANALYSIS');await flushPromises();expect(readPage).toHaveBeenCalledTimes(2);expect(p.port.begin).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.ports.prepare).not.toHaveBeenCalled();
 }finally{w.unmount();stoppedFrame?.mockRestore();}
});

it('starts both background report reads without waiting for either page and restores each independently',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const finishes:Record<string,(v:any)=>void>={},readPage=vi.fn((_id:any,_token:any,page:string)=>new Promise(r=>{finishes[page]=r;})),finance=vi.fn(),physical=vi.fn(),partition:any={actual:{},baselines:{}};
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await vi.waitFor(()=>expect(readPage).toHaveBeenCalledTimes(2));expect(finance).not.toHaveBeenCalled();expect(physical).not.toHaveBeenCalled();
  finishes.ANALYSIS!({page:'ANALYSIS'});await flushPromises();expect(physical).toHaveBeenCalledOnce();expect(finance).not.toHaveBeenCalled();expect(w.text()).not.toContain('全部已保存结果已打开');
  finishes.FINANCE!({page:'FINANCE'});await vi.waitFor(()=>expect(w.text()).toContain('全部已保存结果已打开'));expect(finance).toHaveBeenCalledOnce();expect(readPage).toHaveBeenCalledTimes(2);expect(p.port.save).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();}
});

it.each(['edit','unmount'])('discards an automatic preload after %s without restoring old results',async(action)=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const finishes:Record<string,(v:any)=>void>={},readPage=vi.fn((_id:any,_token:any,page:string)=>new Promise(r=>{finishes[page]=r;})),restore=vi.fn(),releaseSaved=vi.fn(async()=>{});
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved});vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue({actual:{} as any,baselines:{}});
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:restore}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await vi.waitFor(()=>expect(readPage).toHaveBeenCalledTimes(2));if(action==='edit')w.findComponent(child).vm.$emit('projectChange',{name:'预加载期间的新输入',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});else w.unmount();await flushPromises();for(const[page,finish]of Object.entries(finishes))finish({page});await flushPromises();
 expect(restore).not.toHaveBeenCalled();expect(readPage).toHaveBeenCalledTimes(2);expect(releaseSaved).toHaveBeenCalledWith('a','saved-read');if(action==='edit')expect(w.emitted('nameChange')?.at(-1)).toEqual(['预加载期间的新输入']);
 }finally{if(action==='edit')w.unmount();}
});

it('preserves saved metrics after a preload failure and retries only when its page is requested',async()=>{
 const p=setup(),saved:any={readToken:'saved-read',projectVersionId:'version',draftRevision:1,inputFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),matchesInput:true,result:{metrics:{},keyMetrics:{kind:'COUPLED_KEY_METRICS_V1'}}};
 const readPage=vi.fn(async(_id:any,_token:any,page:any)=>({page})).mockRejectedValueOnce(Error('offline')),finance=vi.fn(),physical=vi.fn(),partition:any={actual:{},baselines:{}};
 Object.assign(p.port,{openSummary:vi.fn(async()=>({draft:clone(p.saved),saved})),readPage,releaseSaved:vi.fn(async()=>{})});vi.spyOn(restoredWorkflow,'restoreSavedFinancialPartition').mockReturnValue(partition);vi.spyOn(restoredWorkflow,'restoreSavedPhysicalPartition').mockReturnValue(partition);
 const child={...stub,methods:{restoreSavedMetrics:vi.fn(),restoreSavedFinance:finance,restoreSavedPhysical:physical}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await vi.waitFor(()=>expect(physical).toHaveBeenCalledOnce());expect(readPage).toHaveBeenCalledTimes(2);expect(finance).not.toHaveBeenCalled();expect(w.text()).toContain('部分已保存结果读取未完成');expect(w.findComponent(child).props('resultsLoading')).toBe(false);
 w.findComponent(child).vm.$emit('pageChange','FINANCE');await vi.waitFor(()=>expect(w.text()).toContain('全部已保存结果已打开'));expect(finance).toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();expect(p.port.begin).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('reports a failed full-input read alongside the current preview instead of promising indefinite loading',async()=>{
 const {CouplingSession}=await import('../../application/couplingSession');const p=setup(),common={...new CouplingSession('CN').common,projectName:'Current preview'};
 Object.assign(p.port,{openSummary:vi.fn(async(_id:any,_initial:any,onHead:any)=>{onHead({kind:'PROJECT_OPEN_HEAD_V1',projectId:'a',revision:1,savedAt:'2026-11-05',head:{projectName:common.projectName,countryCode:'CN',projectType:common.projectType,workspaceKind:'COUPLED',summary:{models:['STORAGE']},firstView:{common,models:['STORAGE'],bill:null}}});throw Error('broken full input');})});
 const w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:stub}}});try{await flushPromises();expect(w.get('[role="alert"]').text()).toContain('项目资料读取未完成');expect(w.get('[data-project-first-view]').attributes()).toHaveProperty('inert');expect(w.text()).not.toContain('其余资料正在加载');expect(p.port.save).not.toHaveBeenCalled();}finally{w.unmount();}
});
it('shows the current first-view bill while complete input is pending and safely hands off a settings action',async()=>{
 const {CouplingSession}=await import('../../application/couplingSession');const p=setup();p.saved.content.projectName='当前修订储能';
 const common={...new CouplingSession('CN').common,projectName:p.saved.content.projectName,annualEnergyKwh:'1200000',transformerCapacityKva:'1000'},bill:any={tariffScope:{},spotNodeId:null,loadPolicy:null,months:Array.from({length:12},(_,i)=>({month:`2025-${String(i+1).padStart(2,'0')}`,totalKwh:String(100+i),bandKwh:['0','20','30','50','0'],bandPrices:['0','0.9','0.6','0.3','0']}))};
 let finish!:(v:any)=>void;const task=new Promise<any>(resolve=>finish=resolve),openSettings=vi.fn();
 Object.assign(p.port,{openSummary:vi.fn(async(_id:any,_initial:any,onHead:any)=>{onHead({kind:'PROJECT_OPEN_DISPLAY_V2',projectId:'a',revision:1,savedAt:'2026-11-05',head:{projectName:p.saved.content.projectName,countryCode:'CN',projectType:common.projectType,workspaceKind:'COUPLED',summary:{region:'山西省',models:['STORAGE']},firstView:{common,models:['STORAGE'],bill}},saved:null});return task;})});
 const child={...stub,methods:{openProjectSettings:openSettings}},w=mount(ProjectWorkspace,{props:p.props,global:{stubs:{CouplingWorkspace:child}}});
 try{await flushPromises();expect(w.find('[data-project-first-view]').exists()).toBe(true);expect(w.find('[data-project-first-view] [data-gallery-placeholder]').exists()).toBe(true);expect(w.get('.project-opening').classes()).toEqual(expect.arrayContaining(['coupling-workspace','project-mode']));const tabs=w.findAll('[data-workspace-navigation] [role=tab]');expect(tabs).toHaveLength(5);expect(tabs.every(tab=>tab.attributes('disabled')!==undefined)).toBe(true);expect(w.findAll('[data-opening-actions] .workspace-icon')).toHaveLength(3);expect(w.text()).toContain('当前修订储能');expect(w.get('table').text()).toContain('100');expect(w.findComponent(child).exists()).toBe(false);expect(p.ports.prepare).not.toHaveBeenCalled();
 await w.get('[data-project-settings]').trigger('click');expect(openSettings).not.toHaveBeenCalled();expect(p.port.save).not.toHaveBeenCalled();
 finish({draft:clone(p.saved),saved:null});await flushPromises();expect(w.find('[data-project-first-view]').exists()).toBe(false);expect(w.findComponent(child).exists()).toBe(true);expect(openSettings).toHaveBeenCalledOnce();
 }finally{w.unmount();}
});

it('opening a saved wind project does not reprepare or save on the assumptions page', async()=>{
 const p=setup();
 const workspace=p.saved.content.couplingWorkspace;
 workspace.input.models=['WIND'];
 workspace.input.modelInputs={WIND:{capacityTier:'saved-tier'}};
 workspace.adopted={
   catalog:{profileStatus:'PUBLISHED'},
   preparation:{regions:[],spotNodes:[],modelInputs:{WIND:{}},inputIssues:[],references:{},economicProfiles:{},physicalFields:{},readyToRun:false},
   sources:null,
 };
 const prepareWindParameters=vi.fn(async()=>({...workspace.adopted.preparation}));
 const w=mount(ProjectWorkspace,{props:{...p.props,ports:{...p.ports,prepareWindParameters,selectWindCapacity:()=>null}}});
 try{
  await flushPromises();
  await w.get('[data-workspace-page="ASSUMPTIONS"]').trigger('click');
  await flushPromises();
  expect(prepareWindParameters).not.toHaveBeenCalled();
  expect(p.port.save).not.toHaveBeenCalled();
 }finally{w.unmount();}
});


it('holds AI changes until the full native opening and the latest input save settle',async()=>{
 const p=setup();let finish!:(v:any)=>void;p.port.open.mockImplementation(()=>new Promise(resolve=>finish=resolve));
 const child={...stub,methods:{assistantStatus:()=>({busy:false,ready:true,defaultValues:[],models:[],issues:[],capacityGroups:[],status:'',progress:[]})}};
 const w=mount(ProjectWorkspace,{props:{...p.props,assistant:true,initialDraft:ownSavedProjectDraft(clone(p.saved))},global:{stubs:{CouplingWorkspace:child}}});
 try{
  await flushPromises();expect(w.findComponent(child).props('project').archivePending).toBe(true);
  expect(w.vm.assistantState()?.busy).toBe(true);
  finish({draft:clone(p.saved),archive:null,archiveSha256:null});await flushPromises();
  expect(w.vm.assistantState()?.busy).toBe(false);
  p.port.save.mockRejectedValueOnce(Error('offline'));
  w.findComponent(child).vm.$emit('projectChange',{name:'尚未保存的合成修改',country:'CN',workspace:clone(p.saved.content.couplingWorkspace)});await flushPromises();
  await vi.waitFor(()=>expect(w.text()).toContain('保存未完成'));expect(w.vm.assistantState()?.busy).toBe(true);
 }finally{w.unmount();}
});

it('binds the combined cash metrics to the current archived sources and ignores late previews',async()=>{
 const {meterProposalPort}=await import('../proposals/meterProposal');
 const points=['a','b'].map((workspaceId,i)=>({workspaceId,ordinal:i+1,number:workspaceId}));
 const sources=points.map(p=>({workspaceId:p.workspaceId,projectVersionId:'v1',archiveSha256:'a'.repeat(64),draftRevision:1}));
 const cell=(value:string)=>({value,status:'COMPLETE' as const});
 const receipt=(irr:string)=>{
  const metrics={projectIrr:cell(irr),equityIrr:cell(irr),projectNpv:cell('100'),equityNpv:cell('100'),
   projectPayback:cell('0.5'),equityPayback:cell('0.5'),projectDynamicPayback:cell('0.52'),equityDynamicPayback:cell('0.52')};
  return {method:'yhc_finance.cashflow_metrics/1' as const,kernelSha256:'a'.repeat(64),investor:metrics,market:null};
 };
 const data=points.map(p=>({projectName:p.number,revision:1,models:['PV'],common:{businessMonth:'2026-11'},
  finance:{evaluation:{operatingYears:1,discountRate:'0.04'},views:[{scopeCode:'COMBINED',tables:[{sectionId:'project_cf',label:'现金流',rows:[
   {lineId:'project_cf.net_cashflow',label:'净现金流',unit:'元',cells:[cell('-50'),cell('100')]}]}]}]}})) as unknown as MeterRead[];
 let release!:(v:ReturnType<typeof receipt>)=>void;
 const preview=vi.spyOn(meterProposalPort,'preview').mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
 const w=mount(ProjectMeterTotals,{props:{projectId:'a',sources,points,data,page:'FINANCE',savedMetrics:null,busy:false}});
 try{
  expect(preview).not.toHaveBeenCalled();
  expect(w.text()).toContain('未核实');
  const overlap=data.map((p,i)=>({...p,finance:{...p.finance!,views:[{scopeCode:'COMBINED',tables:[{sectionId:'project_cf',label:'现金流',rows:[
   {lineId:'project_cf.net_cashflow',label:'节省',unit:'元',cells:[cell('0'),cell(i?'4000':'10000')]}]}]}]}})) as unknown as MeterRead[];
  await w.setProps({data:overlap});
  expect(w.text()).not.toMatch(/14,?000/);
  expect(w.find('.meter-metrics').exists()).toBe(false);
  expect(preview).not.toHaveBeenCalled();
  await w.setProps({page:'BASICS',data:data.map((p,i)=>({...p,common:{...new CouplingSession('CN').common,...p.common,annualEnergyKwh:i?'40':'100',transformerCapacityKva:i?'40':'100'}}))});
  expect(w.get('[data-meter-total-energy]').text()).toBe('—');
  expect(w.get('[data-meter-total-transformer]').text()).toBe('—');
  expect(w.findAll('button.meter-detail-link')).toHaveLength(2);
  await w.setProps({page:'FINANCE',data});
  await w.get('[data-confirm-meter-scope]').trigger('click');
  expect(w.emitted('confirm-scope')).toHaveLength(1);
  await w.setProps({scopeConfirmed:true});
  expect(preview).toHaveBeenCalledWith('a',sources,true);
  await w.setProps({sources:sources.map(s=>({...s,projectVersionId:'v2'})),savedMetrics:receipt('1')});
  release(receipt('0.33'));await flushPromises();
  expect(w.text()).toMatch(/100(?:\.00)?\s*%/);
  expect(w.text()).not.toMatch(/33(?:\.00)?\s*%/);
  await w.setProps({savedMetrics:'HISTORICAL'});await flushPromises();
  expect(w.text()).toContain('按保存方案时');
  expect(w.text()).not.toMatch(/100(?:\.00)?\s*%/);
  expect(preview).toHaveBeenCalledTimes(1);
  await w.setProps({scopeConfirmed:false,savedMetrics:receipt('1')});
  expect(w.text()).not.toMatch(/100(?:\.00)?\s*%/);
  expect(w.text()).toContain('未核实');
 }finally{w.unmount();preview.mockRestore();}
});

it('waits for the one investor snapshot reader before returning a daily meter receipt',async()=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);

 const proposal={proposalId:'new-h5',number:1,basis:'INVESTOR',projectVersionId:'v',archiveSha256:'a'.repeat(64)};
 vi.spyOn(proposalPort,'list').mockResolvedValueOnce([]).mockResolvedValue([proposal] as never);
 const adopt=vi.spyOn(proposalPort,'adopt').mockResolvedValue(proposal as never);
 let finish!:()=>void;
 const read=vi.spyOn(proposalPort,'read').mockImplementation(async()=>{
  await new Promise<void>(resolve=>{finish=resolve;});
  return {proposal,archive} as never;
 });
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true},global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  let settled=false;
  const saving=w.vm.saveDailyStorageProposal().finally(()=>{settled=true;});
  await flushPromises();
  expect(adopt).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(settled).toBe(false);
  finish();
  expect((await saving)?.proposalId).toBe('new-h5');
  await flushPromises();
  expect(read).toHaveBeenCalledOnce();
 }finally{finish?.();w.unmount();}
});


it.each(['saved','failed-list','revision','wrong-id','superseded','wrong-target','failed-adoption'] as const)(
 'uses only the frozen batch receipt and leaves explicit viewing to the user (%s)',async mode=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);


 const target={workspaceId:'a',projectVersionId:'v',draftRevision:1};
 const saved={proposalId:'frozen',number:1,basis:'INVESTOR',projectVersionId:'v',draftRevision:1,
  archiveSha256:'a'.repeat(64),irr:'0.22471686301',payback:'4.776123',
  capacities:[{label:'光伏',unit:'kW',value:'500.1234'}]};
 const other={...saved,proposalId:'other',projectVersionId:'newest',number:2};
 const refreshed=mode==='revision'?{...saved,draftRevision:2}:mode==='wrong-id'?{...saved,proposalId:'wrong'}:
   mode==='superseded'?{...saved,archiveSha256:'b'.repeat(64)}:saved;
 const list=vi.spyOn(proposalPort,'list').mockResolvedValueOnce([]);
 let finish!:()=>void;
 list.mockImplementation(async()=>{
  await new Promise<void>(resolve=>{finish=resolve;});
  if(mode==='failed-list')throw Error('list unavailable');
  return [other,refreshed] as never;
 });
 const adopt=vi.spyOn(proposalPort,'adopt').mockImplementation(async()=>{
  if(mode==='failed-adoption')throw Error('adoption rejected');
  return saved as never;
 });
 const read=vi.spyOn(proposalPort,'read').mockResolvedValue({proposal:saved,archive} as never);
 const w=mount(ProjectWorkspace,{props:{...props,assistant:true},global:{stubs:{CouplingWorkspace:stub,ProjectProposalPage:true}}});
 try{
  await flushPromises();
  if(mode==='wrong-target'){
   for(const wrong of [{workspaceId:'b'},{projectVersionId:'old'},{draftRevision:2}]){
    expect(await w.vm.saveDailyStorageProposal({...target,...wrong})).toBeNull();
   }
   expect(adopt).not.toHaveBeenCalled();
  }else if(mode==='failed-adoption'){
   await expect(w.vm.saveDailyStorageProposal(target)).rejects.toThrow('adoption rejected');
  }else{
   let settled=false;
   const saving=w.vm.saveDailyStorageProposal(target).finally(()=>{settled=true;});
   await flushPromises();
   expect(settled).toBe(false);
   expect(adopt).toHaveBeenCalledOnce();
   expect(read).not.toHaveBeenCalled();
   finish();
   const receipt=await saving;await flushPromises();
   expect(read).not.toHaveBeenCalled();
   if(mode==='saved'){
    expect(receipt).toMatchObject({projectId:'a',proposalId:'frozen'});
    expect(await w.vm.saveDailyStorageProposal(target)).toEqual(receipt);
    expect(adopt).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(w.vm.readSavedDailyTrialProposal('v')).toBeNull();
    await w.vm.openSavedMeterProposal(receipt!.proposalId);await flushPromises();
    expect(read.mock.calls).toEqual([['a','frozen']]);
    expect((w.vm.$ as any).setupState.proposalOpen.proposal).toEqual(saved);
    return;
   }
   expect(receipt).toBeNull();
  }
  expect(read).not.toHaveBeenCalled();
 }finally{finish?.();w.unmount();}
});

it('honours an explicit archived meter link during the automatic current proposal read',async()=>{
 native.enabled=true;
 const p=setup(),{port,...props}=p.props;
 p.saved.content.couplingWorkspace.input.models=['PV'];
 const archive={schemaVersion:1,projectId:'a',projectVersionId:'v',draftRevision:1,content:clone(p.saved.content),
  inputFingerprint:'a'.repeat(64),createdAt:'2026-10-25',calculation:{selection:{},records:{}}};
 p.port.open.mockResolvedValue({draft:clone(p.saved),archive,archiveSha256:'a'.repeat(64)} as any);
 vi.spyOn(projectBridge,'createProjectCouplingPort').mockReturnValue(port);
 vi.spyOn(restoredWorkflow,'createSavedCouplingReader').mockReturnValue({actual:()=>null,complete:()=>null,dispose:()=>{}} as any);

 const latest={proposalId:'latest',number:2,basis:'INVESTOR',projectVersionId:'v',archiveSha256:'a'.repeat(64)};
 const original={proposalId:'old',number:1,basis:'INVESTOR',projectVersionId:'previous',archiveSha256:'b'.repeat(64)};
 vi.spyOn(proposalPort,'list').mockResolvedValue([latest,original] as never);
 let release!:()=>void;
 const read=vi.spyOn(proposalPort,'read').mockImplementation(async(_,id)=>{
  if(id==='latest')await new Promise<void>(resolve=>{release=resolve;});
  return {proposal:id==='latest'?latest:original,archive:{...archive,projectVersionId:id==='latest'?'v':'previous'}} as never;
 });
 const w=mount(ProjectWorkspace,{props:{...props,meterPage:'PROPOSAL'},global:{stubs:{CouplingWorkspace:stub,ProjectProposalPage:true}}});
 try{
  await flushPromises();
  expect(read).toHaveBeenCalledWith('a','latest');
  const opening=w.vm.openSavedMeterProposal('old');
  await flushPromises();
  release();await opening;await flushPromises();
  expect(read.mock.calls).toEqual([['a','latest'],['a','old']]);
  expect((w.vm.$ as any).setupState.proposalOpen.proposal.proposalId).toBe('old');
  expect((w.vm.$ as any).setupState.proposalHistory).toBe(true);
 }finally{release?.();w.unmount();}
});

it('does not re-adopt a saved meter with a source snapshot on pure navigation when a tier is unresolved',async()=>{
 const p=setup(),workspace=p.saved.content.couplingWorkspace,input=workspace.input;
 input.models=['PV','STORAGE'];input.common.annualEnergyKwh='2140000';
 input.modelInputs={PV:{capacityKw:null,capacityTier:null,tiltDeg:null}};
 const timestamps=pvClassificationAxis({start:'2025-10-01',endExclusive:'2026-10-01'});
 input.load={origin:'GENERATED',timestamps,series:{load_kw:timestamps.map(()=>'1')},
  missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 workspace.adopted={catalog:{profileStatus:'PUBLISHED'},sources:{countryCode:"CN",projectType:input.common.projectType,businessMonth:input.common.businessMonth,sessionId:"fixture",products:[],scenes:{},weatherIndex:null,weatherReference:null,wind:{}},preparation:{
  regions:[],spotNodes:[],modelInputs:{},references:{},economicProfiles:{},physicalFields:{},readyToRun:true,
  inputIssues:[{model:'PV',field:'capacityTier',reason:'SOURCE'}],
 }};

 const w=mount(ProjectWorkspace,{props:{...p.props,additionalMeter:true},global:{stubs:{CouplingWorkspace:stub}}});
 try{
  await flushPromises();
  const child=w.findComponent(stub);
  expect(child.props('project')).toMatchObject({resumePreparation:false,restoreOnly:true,prepareOnOpen:false});
  expect(await w.vm.canLeave()).toBe(true);
  expect(p.port.save).not.toHaveBeenCalled();
  child.vm.$emit('projectChange',{name:'显式更改名称',country:'CN',workspace:clone(workspace)});
  await flushPromises();
  expect(await w.vm.canLeave()).toBe(true);
  expect(p.port.save).toHaveBeenCalledOnce();
 }finally{w.unmount();}
});
