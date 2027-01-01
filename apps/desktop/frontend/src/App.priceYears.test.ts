import {mount,flushPromises} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
const scope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD']};
const opened=vi.hoisted(()=>{let done:(value:unknown)=>void=()=>{};const ready=new Promise(resolve=>{done=resolve;});return {ready,done:(value:unknown)=>done(value)};});
vi.mock('./infrastructure/desktopBridge',async original=>({...await original<typeof import('./infrastructure/desktopBridge')>(),
 isNativeDesktop:()=>true,availableCatalogScopes:async()=>[scope],listLocalProjects:async()=>[],
 loopbackStatus:async()=>({environment:'local',origin:'http://127.0.0.1:18205',connected:true}),
 invokeDesktopCommand:async(name:string,args?:{action?:string})=>name==='local_wechat_sign_in'&&args?.action==='remembered'?null:Promise.reject(Error(name)),
 createUnassignedDraftPort:()=>({openActive:async()=>null,save:vi.fn()}),
 createCatalogDistributionPort:()=>({syncGlobal:vi.fn(),activeIdentity:()=>opened.ready,
  readActive:async()=>({packageId:'p',content:{catalogType:'geo-grid',records:[]}}),readSelection:async()=>null})}));
vi.mock('./application/catalogTypes',async original=>({...await original<typeof import('./application/catalogTypes')>(),
 loadInstalledGeoCatalog:async()=>({contractVersion:'3.0.0',projection:'business-1',catalogType:'geo-grid',formalRevision:1,records:[]})}));
import App from './App.vue';

it('shows the years of the installed prices also when the price library was opened before they were ready',async()=>{
 vi.stubEnv('VITE_LOOPBACK_ACCEPTANCE','1');
 const w=mount(App,{global:{stubs:{PriceLibraryPage:{name:'PriceLibraryPage',props:['queryYears','installedClient'],template:'<div/>'}}}});
 try{
  await flushPromises();
  await w.findAll('button').find(button=>button.text().includes('电价库'))!.trigger('click');
  await flushPromises();
  const page=w.findComponent({name:'PriceLibraryPage'});
  expect(page.props('queryYears')).toEqual([]);
  opened.done({packageId:'p',formalRevision:1,projection:'business-1',contentScope:scope,queryYears:[2026,2025]});
  await vi.waitFor(()=>expect(page.props('installedClient')).not.toBeNull(),{timeout:3000});
  expect(page.props('queryYears')).toEqual([2026,2025]);
 }finally{w.unmount();vi.unstubAllEnvs();}
});
