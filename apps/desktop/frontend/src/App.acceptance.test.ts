import {mount,flushPromises} from '@vue/test-utils';
import {afterEach,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({scopes:vi.fn(),sync:vi.fn(),load:vi.fn(async():Promise<any>=>null)}));
vi.mock('./infrastructure/desktopBridge',async original=>({...await original<typeof import('./infrastructure/desktopBridge')>(),
 isNativeDesktop:()=>true,availableCatalogScopes:state.scopes,listLocalProjects:async()=>[],
 createUnassignedDraftPort:()=>({openActive:state.load,save:vi.fn()}),
 createCatalogDistributionPort:()=>({syncGlobal:state.sync,activeIdentity:async()=>null,readActive:async()=>null}),
}));
import App from './App.vue';
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();state.load.mockResolvedValue(null);});
it('acceptance first sync waits for Native and sends only the matching resident scope',async()=>{
 vi.stubEnv('VITE_RESIDENTIAL_ACCEPTANCE','1');vi.stubEnv('VITE_CATALOG_ORIGIN','http://127.0.0.1:18009');
 let finish!:(v:any)=>void;state.scopes.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));state.sync.mockRejectedValue(new Error('TEST_FINISH_AFTER_REQUEST'));
 const w=mount(App);await flushPromises();expect(state.sync).not.toHaveBeenCalled();
 const scopes=['CN','VN'].map(countryCode=>({countryCode,scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','RETAIL_TOU_TARIFF']}));
 finish(scopes);await flushPromises();expect(state.sync).toHaveBeenCalledWith('http://127.0.0.1:18009',scopes[0]);w.unmount();
});
it('ordinary frontend keeps its existing default catalog request without waiting for TEST scopes',async()=>{
 vi.stubEnv('VITE_RESIDENTIAL_ACCEPTANCE','');vi.stubEnv('VITE_CATALOG_ORIGIN','http://127.0.0.1:18009');
 state.scopes.mockImplementation(()=>new Promise(()=>{}));state.sync.mockRejectedValue(new Error('TEST_FINISH_AFTER_REQUEST'));
 const w=mount(App);await flushPromises();expect(state.sync).toHaveBeenCalledWith('http://127.0.0.1:18009',expect.objectContaining({featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']}));w.unmount();
});

it('loads the saved VN country before reopening its editor in a CN acceptance edition',async()=>{
 vi.stubEnv('VITE_RESIDENTIAL_ACCEPTANCE','1');vi.stubEnv('VITE_DESKTOP_EDITION','cn');vi.stubEnv('VITE_CATALOG_ORIGIN','http://127.0.0.1:18009');
 const scopes=['CN','VN'].map(countryCode=>({countryCode,scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','RETAIL_TOU_TARIFF']}));
 state.scopes.mockResolvedValue(scopes);state.sync.mockRejectedValue(new Error('TEST_FINISH_AFTER_REQUEST'));
 const content={schemaVersion:4,countryCode:'VN',projectName:'已保存越南项目',objectiveText:'',geoSelection:null,touSelection:null,tariffSelection:null,retailSelection:null};
 state.load.mockResolvedValue({scratchId:'saved',revision:2,savedAt:'test',content});
 const w=mount(App);await flushPromises();
 w.findComponent({name:'AppShell'}).vm.$emit('navigate','basic-info');await flushPromises();
 w.findComponent({name:'BasicInfoPage'}).vm.$emit('open-info-dialog');await flushPromises();
 expect(state.sync).toHaveBeenLastCalledWith('http://127.0.0.1:18009',scopes[1]);
 expect(w.findComponent({name:'ProjectInfoDialog'}).props('selections').countryCode).toBe('VN');
 expect(w.findComponent({name:'ProjectInfoDialog'}).props('projectName')).toBe('已保存越南项目');w.unmount();
});
