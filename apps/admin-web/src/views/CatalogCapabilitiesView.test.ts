import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import CatalogCapabilitiesView from "./CatalogCapabilitiesView.vue";
import WindTierPreview from '../components/products/WindTierPreview.vue';
import StorageBudgetPreview from '../components/products/StorageBudgetPreview.vue';

const payload = {
  contractVersion: "1.0.0",
  capabilities: [
    { capabilityId: "GEO", name: "行政区与实际电价区域", capabilityType: "PLATFORM_CATALOG", version: "1.0.0", status: "AVAILABLE", provider: "Platform", contractVersion: "1.0.0", inputContract: "GEO_V2_RESOLVE", outputContract: "GEO_V2_RESOLUTION", dataRequirement: "geo-grid", runtimeTargets: ["PLATFORM_API"], plannedRuntimeTargets: ["DESKTOP_LOCAL", "MINI_APP_CACHE"], compatibleDataContractVersions: ["1.0.0"] },
    { capabilityId: "TOU", name: "普通日分时时段", capabilityType: "PLATFORM_CATALOG", version: "1.0.0", status: "AVAILABLE", provider: "Platform", contractVersion: "1.0.0", inputContract: "TOU_V2_EFFECTIVE", outputContract: "TOU_V2_SELECTION", dataRequirement: "tou-plans", runtimeTargets: ["PLATFORM_API"], plannedRuntimeTargets: ["DESKTOP_LOCAL", "MINI_APP_CACHE"], compatibleDataContractVersions: ["1.0.0"] },
    { capabilityId: "PROXY_TARIFF", name: "代理购电价", capabilityType: "PLATFORM_CATALOG", version: "1.0.0", status: "AVAILABLE", provider: "Platform", contractVersion: "1.0.0", inputContract: "PROXY_V2_EFFECTIVE", outputContract: "PROXY_V2_SELECTION", dataRequirement: "proxy-tariffs", runtimeTargets: ["PLATFORM_API"], plannedRuntimeTargets: ["DESKTOP_LOCAL", "MINI_APP_CACHE"], compatibleDataContractVersions: ["1.0.0"] },
  ],
  dataContent: { formalRevision: 12, readyRevision: 11, packageId: "a".repeat(64), status: "PENDING", chunks: [
    { catalogType: "geo-grid", recordCount: 32, sha256: "1".repeat(64) },
    { catalogType: "tou-plans", recordCount: 300, sha256: "2".repeat(64) },
    { catalogType: "proxy-tariffs", recordCount: 18000, sha256: "3".repeat(64) },
  ], coverage: { tariffBillingPeriodMin: "2023-01", tariffBillingPeriodMax: "2026-09" }, error: null },
};

afterEach(() => vi.unstubAllGlobals());
it('opens diesel defaults using existing settings, product and scene interfaces',async()=>{
 const paths:string[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const path=new URL(String(input),'http://localhost').pathname;paths.push(path);return new Response(JSON.stringify(path.endsWith('/simulation-preview-defaults/DIESEL')?{modelCode:'DIESEL',revision:0,defaults:{},threshold:null}:path.endsWith('/product-scenes')||path.endsWith('/products')?{items:[],total:0,revision:1}:payload));});
 const w=mount(CatalogCapabilitiesView);await flushPromises();await w.get('[data-diesel-defaults-card]').trigger('click');await flushPromises();expect(w.find('[data-diesel-default-panel]').exists()).toBe(true);
 expect(paths).toContain('/api/v2/admin/system/simulation-preview-defaults/DIESEL');expect(paths).toContain('/api/v2/admin/product-scenes');expect(paths.filter(p=>p.includes('calculate'))).toEqual([]);
 await w.get('[data-diesel-defaults-back]').trigger('click');expect(w.find('[data-diesel-defaults-card]').exists()).toBe(true);w.unmount();
});
it('opens charging defaults through existing settings and scenes interfaces only',async()=>{
 const paths:string[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const path=new URL(String(input),'http://localhost').pathname;paths.push(path);return new Response(JSON.stringify(path.endsWith('/simulation-preview-defaults/CHARGING')?{modelCode:'CHARGING',revision:0,defaults:{},threshold:null}:path.endsWith('/product-scenes')?{items:[],total:0,revision:1}:payload));});
 const w=mount(CatalogCapabilitiesView);await flushPromises();await w.get('[data-charging-defaults-card]').trigger('click');await flushPromises();expect(w.find('[data-charging-default-panel]').exists()).toBe(true);
 expect(paths).toEqual(['/api/v1/admin/data-capabilities','/api/v2/admin/system/simulation-preview-defaults/CHARGING','/api/v2/admin/product-scenes','/api/v2/system/financial-capability']);await w.get('[data-charging-defaults-back]').trigger('click');expect(w.find('[data-charging-defaults-card]').exists()).toBe(true);w.unmount();
});
it('opens wind formal defaults without requesting a six-tier calculation',async()=>{
 const paths:string[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const path=new URL(String(input),'http://localhost').pathname;paths.push(path);return new Response(JSON.stringify(path.endsWith('/simulation-preview-defaults/WIND')?{modelCode:'WIND',revision:1,defaults:{formalProfiles:{}},threshold:null}:payload));});
 const w=mount(CatalogCapabilitiesView);await flushPromises();await w.get('[data-wind-defaults-card]').trigger('click');await flushPromises();
 expect(w.find('[data-wind-default-panel]').exists()).toBe(true);expect(paths).toEqual(['/api/v1/admin/data-capabilities','/api/v2/admin/system/simulation-preview-defaults/WIND','/api/v2/system/financial-capability']);
 await w.get('[data-wind-defaults-back]').trigger('click');expect(w.find('[data-wind-defaults-card]').exists()).toBe(true);w.unmount();
});
it('opens storage defaults through the existing settings interface without invoking simulation',async()=>{
 const paths:string[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const path=new URL(String(input),'http://localhost').pathname;paths.push(path);return new Response(JSON.stringify(path.endsWith('/simulation-preview-defaults/STORAGE')?{modelCode:'STORAGE',revision:4,defaults:{operatingYears:'25'},threshold:{revision:2,defaultRatio:'0.3'}}:payload));});
 const w=mount(CatalogCapabilitiesView);await flushPromises();await w.get('[data-storage-defaults-card]').trigger('click');await flushPromises();expect(w.find('[data-storage-default-panel]').exists()).toBe(true);expect(paths).toEqual(['/api/v1/admin/data-capabilities','/api/v2/admin/system/simulation-preview-defaults/STORAGE','/api/v2/system/financial-capability']);
 await w.get('[data-storage-defaults-back]').trigger('click');expect(w.find('[data-storage-defaults-card]').exists()).toBe(true);w.unmount();
});

it('opens new parameter maintenance from the original capability page without executing a model',async()=>{
 const calls:URL[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const url=new URL(String(input),'http://localhost');calls.push(url);
  return new Response(JSON.stringify(url.pathname.endsWith('/simulation-presets')?{countryCode:'CN',category:'CABLE_LOSS_PROFILE',total:0,items:[]}:payload));});
 const w=mount(CatalogCapabilitiesView);try{await flushPromises();await w.get('[data-simulation-presets-card]').trigger('click');await flushPromises();
  expect(w.find('[data-simulation-preset-panel]').exists()).toBe(true);expect(calls.some(url=>/preview|calculate|\/methods/.test(url.pathname))).toBe(false);
  await w.get('[data-simulation-presets-back]').trigger('click');expect(w.find('[data-simulation-presets-card]').exists()).toBe(true);
 }finally{w.unmount();}
});

it('has separate cable and formal-PV parameter cards with correctly scoped requests',async()=>{
 const calls:URL[]=[];vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{const url=new URL(String(input),'http://localhost');calls.push(url);
  return new Response(JSON.stringify(url.pathname.endsWith('/simulation-presets')?{countryCode:'CN',category:url.searchParams.get('category'),total:0,items:[]}:payload));});
 const w=mount(CatalogCapabilitiesView);try{await flushPromises();const cards=w.findAll('[data-simulation-presets-card]');
  expect(cards.map(card=>card.text())).toEqual(expect.arrayContaining([expect.stringContaining('线损模拟仿真'),expect.stringContaining('光伏正式默认')]));
  expect(cards).toHaveLength(3);await cards[1]!.trigger('click');await flushPromises();
  expect(calls.at(-1)?.searchParams.get('category')).toBe('PV_FORMAL_DEFAULTS');
  await w.get('[data-simulation-presets-back]').trigger('click');await w.get('[data-simulation-presets-card="CABLE_LOSS_PROFILE"]').trigger('click');await flushPromises();
  expect(calls.at(-1)?.searchParams.get('category')).toBe('CABLE_LOSS_PROFILE');
  await w.get('[data-simulation-presets-back]').trigger('click');await w.get('[data-simulation-presets-card="COUPLED_SIMULATION_PROFILE"]').trigger('click');await flushPromises();
  expect(calls.at(-1)?.pathname).toBe('/api/v2/admin/system/coupled-parameter-suites');
 }finally{w.unmount();}
});

// Mount the real consumer: the old component-only method tests missed its hidden form.
async function tierMaintenance(initial:any={methods:[]},draft:any=null,failSave=false){
  const id='00000000-0000-4000-8000-000000000071',baseSceneId='PV-C-GENERAL';
  const reference={sceneId:baseSceneId,name:'一般工商业光伏',modelCode:'PV',primaryClass:'工商业',order:1,
    sourceVersion:'TEST',sourceSha256:'a'.repeat(64),pluginReleaseId:null,roles:{PV_MODULE:[]},manualOnlyProductIds:[],conditions:'',
    taxonomyVersion:null,taxonomySha256:null,taxonomyDocumentId:null,mappingDocumentId:null,taxonomyLine:null,mappingLine:null};
  const current={configurationId:id,ownership:'PLATFORM',ownerUserId:null,revision:1,status:'PUBLISHED',baseSceneId,reference,roles:{PV_MODULE:[]},ruleVersion:'TEST',updatedBy:'TEST',account:null};
  const published=(configuration:any,revision:number)=>({sceneId:baseSceneId,countryCode:'CN',revision,configurationVersion:'TEST-'+revision,configuration});
  let state:any={countryCode:'CN',sceneId:baseSceneId,revision:initial?4:0,draft,current:initial?published(initial,4):null,pvTierDefaults:{totalEfficiencyRatio:'0.82'}};
  const writes:Array<{url:URL;method:string;body:any}>=[];
  let pending:((response:Response)=>void)|null=null,hold=false;
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(input),'http://localhost'),method=init?.method??'GET';
    if(url.pathname.includes('/methods')){
      if(method==='GET')return new Response(JSON.stringify(state));
      const body=JSON.parse(String(init?.body));writes.push({url,method,body});
      if(failSave)return new Response('{}',{status:409});
      if(method==='PUT')state={...state,revision:state.revision+1,draft:body.configuration};
      else state={...state,current:published(state.draft,state.revision+1),revision:state.revision+1,draft:null};
      if(hold)return new Promise<Response>(resolve=>{pending=resolve;});
      return new Response(JSON.stringify(state));
    }
    if(url.searchParams.get('projection')==='reference')return new Response(JSON.stringify({items:[reference],total:1,revision:1}));
    if(url.searchParams.get('projection')==='configuration')return new Response(JSON.stringify({items:[current],total:1}));
    if(url.pathname.includes('/configurations/'))return new Response(JSON.stringify({draft:current,current}));
    if(url.pathname==='/api/v2/data/capabilities')return new Response(JSON.stringify(payload));
    return new Response('[]');
  }));
  const w=mount(CatalogCapabilitiesView);await flushPromises();
  await w.get('[data-application-scene-card]').trigger('click');await flushPromises();
  await w.get('[data-tier-page="PV"]').trigger('click');await flushPromises();
  await w.get('[data-pv-configuration-choice]').setValue(id);await flushPromises();
  return {w,writes,hold:()=>{hold=true;},resolve:()=>pending?.(new Response(JSON.stringify(state)))};
}

describe('PV tier maintenance through the real parent page',()=>{
  it.each([false,true])('keeps actual preview inputs and instance during save and after failure=%s',async fail=>{
    const {w,hold,resolve}=await tierMaintenance({methods:[]},null,fail);
    const Preview=(await import('../components/products/SceneSimulationPreview.vue')).default;
    try{const instanceUid=w.getComponent(Preview).vm.$.uid;await w.get('[data-preview-energy]').setValue('123');await w.get('[data-preview-area]').setValue('456');
      await w.get('[data-pv-tier-efficiency]').setValue('87');await w.get('[data-pv-utilization-percent]').setValue('75');await w.get('[data-pv-projection-factor]').setValue('1.15');
      if(!fail)hold();await w.get('[data-tier-maintenance-efficiency]').setValue('82');await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();
      expect(w.findComponent(Preview).exists()).toBe(true);expect(w.getComponent(Preview).vm.$.uid).toBe(instanceUid);
      if(!fail){expect(w.get('[data-tier-preview-lock]').attributes('disabled')).toBeDefined();resolve();await flushPromises();}
      expect(w.getComponent(Preview).vm.$.uid).toBe(instanceUid);expect((w.get('[data-preview-energy]').element as HTMLInputElement).value).toBe('123');expect((w.get('[data-preview-area]').element as HTMLInputElement).value).toBe('456');
      expect((w.get('[data-pv-tier-efficiency]').element as HTMLInputElement).value).toBe('87');expect((w.get('[data-pv-utilization-percent]').element as HTMLInputElement).value).toBe('75');expect((w.get('[data-pv-projection-factor]').element as HTMLInputElement).value).toBe('1.15');
    }finally{w.unmount();}
  });
  it('saves 82 as exact 0.82 and preserves every existing non-tier parameter through publish',async()=>{
    const existing={methods:[{methodId:'PV_AREA',parameters:{areaUtilizationRatio:'0.8',projectionFactor:'1.2'}}],
      pvGeneration:{systemEfficiencyRatio:'0.85',firstYearLidRatio:'0.02',dcAcRatio:'1.1',balancedTiltDeg:'25',roofTiltDeg:'10'}};
    const {w,writes}=await tierMaintenance(existing);
    try{expect(w.find('[data-tier-maintenance]').exists()).toBe(true);
      expect(w.find('[data-area-utilization]').exists()).toBe(false);expect(w.find('[data-pv-generation-enabled]').exists()).toBe(false);
      await w.get('[data-tier-maintenance-efficiency]').setValue('82');await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();
      expect(writes[0]?.body).toEqual({expectedRevision:4,configuration:{...existing,pvTier:{totalEfficiencyRatio:'0.82'}}});
      expect(writes[0]?.url.searchParams.get('countryCode')).toBe('CN');
      await w.get('[data-tier-maintenance-publish]').trigger('click');await flushPromises();
      expect(writes[1]?.body).toEqual({expectedRevision:5});expect(w.text()).toContain('计算参数已发布');
      expect((w.get('[data-tier-maintenance-efficiency]').element as HTMLInputElement).value).toBe('82');
      expect((w.get('[data-pv-tier-efficiency]').element as HTMLInputElement).value).toBe('82');
    }finally{w.unmount();}
  });
  it('leaves absent parameters empty despite defaults and uses null CAS for first save',async()=>{
    const {w,writes}=await tierMaintenance(null);
    try{expect((w.get('[data-tier-maintenance-efficiency]').element as HTMLInputElement).value).toBe('');
      expect(w.get('[data-tier-maintenance-save]').attributes('disabled')).toBeDefined();
      await w.get('[data-tier-maintenance-efficiency]').setValue('82');await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();
      expect(writes[0]?.body).toEqual({expectedRevision:null,configuration:{methods:[],pvTier:{totalEfficiencyRatio:'0.82'}}});
    }finally{w.unmount();}
  });
  it.each(['','0','100.01','82%','bad'])('rejects invalid efficiency %s without writes',async raw=>{
    const {w,writes}=await tierMaintenance();try{await w.get('[data-tier-maintenance-efficiency]').setValue(raw);
      await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();expect(writes).toHaveLength(0);
      expect(w.get('[data-tier-maintenance-save]').attributes('disabled')).toBeDefined();
    }finally{w.unmount();}
  });
  it('blocks hidden non-tier draft changes without saving or publishing them',async()=>{
    const {w,writes}=await tierMaintenance({methods:[]},{methods:[{methodId:'PV_AREA',parameters:{areaUtilizationRatio:'0.7',projectionFactor:'1'}}]});
    try{expect(w.get('[data-tier-maintenance-conflict]').text()).toContain('还有其他改动');
      expect(w.get('[data-tier-maintenance-save]').attributes('disabled')).toBeDefined();expect(w.get('[data-tier-maintenance-publish]').attributes('disabled')).toBeDefined();
      await w.get('[data-tier-maintenance-form]').trigger('submit');expect(writes).toHaveLength(0);
    }finally{w.unmount();}
  });
  it('reports CAS conflict without enabling publish or claiming save success',async()=>{
    const {w,writes}=await tierMaintenance({methods:[]},null,true);
    try{await w.get('[data-tier-maintenance-efficiency]').setValue('82');await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();
      expect(writes).toHaveLength(1);expect(w.text()).toContain('内容已发生变化');expect(w.text()).not.toContain('草稿已保存');
      expect(w.get('[data-tier-maintenance-publish]').attributes('disabled')).toBeDefined();
    }finally{w.unmount();}
  });
  it('does not apply an in-flight save response after leaving the PV page',async()=>{
    const {w,writes,hold,resolve}=await tierMaintenance();
    try{hold();await w.get('[data-tier-maintenance-efficiency]').setValue('82');await w.get('[data-tier-maintenance-form]').trigger('submit');await flushPromises();
      expect(writes).toHaveLength(1);await w.get('[data-tier-page="PV"]').trigger('click');await flushPromises();resolve();await flushPromises();
      expect(w.find('[data-tier-maintenance]').exists()).toBe(false);expect(w.text()).not.toContain('草稿已保存');
      await w.get('[data-tier-page="PV"]').trigger('click');await flushPromises();expect(w.find('[data-tier-maintenance]').exists()).toBe(false);
      for(const kind of ['STORAGE','WIND']){await w.get(`[data-tier-page="${kind}"]`).trigger('click');await flushPromises();expect(w.findComponent(kind==='WIND'?WindTierPreview:StorageBudgetPreview).exists()).toBe(true);}
    }finally{w.unmount();}
  });
});

describe("catalog capability management", () => {
  it('original tier navigation mounts independent forms without automatically invoking calculations',async()=>{
    const calls:URL[]=[];vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
      const url=new URL(String(input),'http://localhost');calls.push(url);
      return new Response(JSON.stringify(url.pathname==='/api/v2/admin/product-scenes'?{items:[],total:0,revision:0}:payload));
    }));
    const w=mount(CatalogCapabilitiesView);
    try{await flushPromises();await w.get('[data-application-scene-card]').trigger('click');await flushPromises();
      const nav=w.get('[data-tier-navigation]');expect(nav.findAll('button').map(b=>b.text())).toEqual(['光伏档位','储能档位','风电档位']);
      expect(nav.element.parentElement).toBe(w.get('[data-application-scene-back]').element.parentElement);
      for(const kind of ['STORAGE','WIND']){await w.get(`[data-tier-page="${kind}"]`).trigger('click');await flushPromises();
        expect(w.findComponent(kind==='WIND'?WindTierPreview:StorageBudgetPreview).exists()).toBe(true);
      }
      expect(calls.some(url=>/\/preview$|\/methods/.test(url.pathname))).toBe(false);
      await w.get('[data-application-scene-back]').trigger('click');expect(w.find('[data-application-scene-card]').exists()).toBe(true);
    }finally{w.unmount();}
  });
  it('configuration-only delivery mounts original scene management without calculation routes',async()=>{
    const calls:URL[]=[];vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
      const url=new URL(String(input),'http://localhost');calls.push(url);
      if(url.pathname==='/api/v2/admin/product-scenes')return new Response(JSON.stringify(url.searchParams.has('projection')?{items:[],total:0,revision:0}:[]));
      return new Response(JSON.stringify(payload));
    }));
    const wrapper=mount(CatalogCapabilitiesView);
    try{await flushPromises();expect(wrapper.get('[data-application-scene-card]').text()).not.toContain('计算方法');
      await wrapper.get('[data-application-scene-card]').trigger('click');await flushPromises();
      expect(wrapper.find('[data-config-query]').exists()).toBe(true);
      expect(calls.filter(url=>url.pathname==='/api/v2/admin/product-scenes').every(url=>url.searchParams.has('projection'))).toBe(true);
      expect(wrapper.text()).not.toMatch(/计算方法|模拟预览|暂无应用场景/);
    }finally{wrapper.unmount();}
  });
  it('application scene maintenance opens from the original page and returns without capability API availability',async()=>{
    vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>String(input).startsWith('/api/v2/admin/product-scenes?')
      ?new Response('[]',{status:200}):Promise.reject(new TypeError('offline'))));
    const wrapper=mount(CatalogCapabilitiesView);await flushPromises();
    expect(wrapper.find('[data-application-scene-card]').exists()).toBe(true);
    await wrapper.get('[data-application-scene-card]').trigger('click');await flushPromises();
    expect(wrapper.find('[data-application-scene-panel]').exists()).toBe(true);
    await wrapper.get('[data-application-scene-back]').trigger('click');await flushPromises();
    expect(wrapper.find('[data-application-scene-card]').exists()).toBe(true);
    expect(wrapper.find('[data-application-scene-panel]').exists()).toBe(false);
  });
  it("load policy maintenance remains visible when other capability data is unavailable",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new TypeError("offline")));
    const wrapper=mount(CatalogCapabilitiesView);await flushPromises();
    expect(wrapper.find("[data-load-policy-panel]").exists()).toBe(false);
    await wrapper.get('[data-load-plugin-card]').trigger('click');await flushPromises();
    expect(wrapper.find("[data-load-policy-panel]").exists()).toBe(true);
  });
  it("shows three capability cards and separately labels stale data content", async () => {
    vi.stubGlobal("fetch", vi.fn(async()=>new Response(JSON.stringify(payload), { status: 200 })));
    const wrapper = mount(CatalogCapabilitiesView);
    await flushPromises();
    expect(wrapper.findAll("[data-capability-card]")).toHaveLength(3);
    expect(wrapper.text()).toContain("能力版本");
    expect(wrapper.text()).toContain("正式目录修订12");
    expect(wrapper.text()).toContain("数据包就绪修订11");
    expect(wrapper.text()).toContain("待构建");
    expect(wrapper.text()).toContain("行政区与实际电价区域：32 条");
    expect(wrapper.text()).toContain("普通日分时时段：300 条");
    expect(wrapper.text()).toContain("代理购电价：18000 条");
    expect(wrapper.text()).toContain("2023-01 至 2026-09");
    expect(wrapper.text()).toContain("待接入端");
    expect(wrapper.text()).not.toContain("启用能力");
    expect(wrapper.text()).not.toContain("停用能力");
  });

  it("shows unavailable API without a fabricated state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const wrapper = mount(CatalogCapabilitiesView);
    await flushPromises();
    expect(wrapper.text()).toContain("能力状态暂不可核验");
    expect(wrapper.findAll("[data-capability-card]")).toHaveLength(0);
  });
});

it('opens recognition management on its classified API and links to the current bill guidance owner', async () => {
  const seen: string[] = [], openAdminPage = vi.fn();
  const field = (key: string) => ({ key, label: key, aliases: [key], required: false });
  const template = { name: '识别规则', category: 'DATA_RECOGNITION_PLUGIN', presetKey: 'LOAD_BILL_RECOGNITION', countryCode: 'CN', projectTypes: ['RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE'],
    contractVersion: '1.0.0', methodVersion: 'DATA_RECOGNITION_V1',
    sourceRefs: [{ sourceId: '993bd063-b354-42c7-9845-d617a09e6abe', sourceTypeCode: 'SYSTEM_CONTRACT', locator: 'synthetic', version: '1', sha256: 'a'.repeat(64) }],
    parameters: { pluginCode: 'LOAD_BILL_RECOGNITION',
      load: { enabled: true, method: 'LOAD_IMPORT_HOURLY_V1', inputTypes: ['POWER'], formats: ['LONG'], intervals: [60], defaultType: 'POWER', defaultFormat: 'LONG', defaultInterval: 60,
        maxFileBytes: 1000, maxRows: 100, maxColumns: 10, maxCells: 1000, maxExpandedBytes: 1000, previewRows: 50, fields: ['DATETIME', 'DATE', 'TIME', 'DATA'].map(field) },
      bill: { enabled: true, method: 'BILL_ENTRY_NORMALIZATION_V1',
        fields: ['month', 'totalKwh', 'bandKwh', 'bandPrices', 'basicChargeMethod', 'maximumDemandKw', 'tariffScope', 'loadPolicy', 'spotNodeId', 'touPlan'].map(field) },
      ai: { state: 'DISCONNECTED', stages: [{ role: 'VISION', provider: 'QWEN', modelVersion: null }, { role: 'STRUCTURE', provider: 'DEEPSEEK', modelVersion: null }],
        loadPrompt: null, billPrompt: null, candidateVersion: '1.0.0', requireConfirmation: true } } };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    seen.push(path);
    return new Response(JSON.stringify(path.includes('/data-recognition-plugins/') ? {
      countryCode: 'CN', category: 'DATA_RECOGNITION_PLUGIN', presetKey: 'LOAD_BILL_RECOGNITION',
      objectId: null, revision: 0, status: 'MISSING', draft: null, current: null, template,
    } : payload));
  });
  const wrapper = mount(CatalogCapabilitiesView, { global: { provide: { openAdminPage } } });
  try {
    await flushPromises();
    expect(wrapper.findAll('[data-capability-card]')).toHaveLength(3);
    await wrapper.get('[data-recognition-card]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part=bill]').trigger('click');
    expect(seen).toContain('/api/v2/admin/system/data-recognition-plugins/LOAD_BILL_RECOGNITION');
    expect(seen.some(path => path.includes('calculate'))).toBe(false);
    await wrapper.get('[data-recognition-ai-rules]').trigger('click');
    expect(openAdminPage).toHaveBeenCalledWith('ai-rules', 'bill');
  } finally { wrapper.unmount(); }
});

it('offers the standalone optimization management card',()=>{const w=mount(CatalogCapabilitiesView);expect(w.get('[data-optimization-card]').text()).toContain('寻优&敏感性分析');w.unmount();});
