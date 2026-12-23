import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import SpotPriceLibrary from './SpotPriceLibrary.vue';
import type {SpotPricePort,SpotRegionContext,SpotMonth} from '../../application/spotPriceLibrary';
const regionContext={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,packageId:'a'.repeat(64),formalRevision:1,regions:[{id:'cn',parentId:null,level:'COUNTRY',code:'CN',name:'中国'},{id:'gd',parentId:'cn',level:'PROVINCE',code:'44',name:'广东省'},{id:'dg',parentId:'gd',level:'CITY',code:'dg',name:'东莞市'},{id:'sz',parentId:'gd',level:'CITY',code:'sz',name:'深圳市'}]} as SpotRegionContext;
const row={nodeId:'node-b',releaseId:'release-b',countryCode:'CN',regionObjectId:'dg',displayName:'合成节点乙',sourceKind:'合成',billingPeriod:'2026-10',summary:{yearMonth:'2026-10',sourceHourCount:744,missingHourCount:0,bands:[],minimumPriceCnyPerKwh:'0',maximumPriceCnyPerKwh:'1'}} as SpotMonth;
it('opens the saved node, city and month and never substitutes an available month',async()=>{
 const port={nodes:vi.fn(async()=>[row]),month:vi.fn(async()=>row)} as unknown as SpotPricePort;
 const w=mount(SpotPriceLibrary,{props:{catalog:null,source:'platform',countryCode:'CN',regionObjectId:'gd',regionContext,port,initialSelection:{month:'2026-10',cityId:'dg',nodeId:'node-b',releaseId:'release-b'}}});
 try{await flushPromises();expect(port.month).toHaveBeenCalledWith(expect.objectContaining({nodeId:'node-b',regionObjectIds:['dg','gd']}),'2026-10','release-b');expect(w.get('[aria-label="现货城市"]').element).toHaveProperty('value','dg');}finally{w.unmount();}
 const missing=mount(SpotPriceLibrary,{props:{catalog:null,source:'platform',countryCode:'CN',regionObjectId:'gd',regionContext,port,initialSelection:{month:'2026-11',cityId:'dg',nodeId:'node-b'}}});
 try{vi.mocked(port.month).mockClear();await flushPromises();expect(port.month).not.toHaveBeenCalled();expect(missing.get('[data-curve-month="11"]').attributes('aria-pressed')).toBe('true');}finally{missing.unmount();}
});
it('refuses changed releases instead of displaying a new result as the saved answer',async()=>{
 const port={nodes:vi.fn(async()=>[{...row,releaseId:'new-release'}]),month:vi.fn(async()=>row)} as unknown as SpotPricePort;
 const w=mount(SpotPriceLibrary,{props:{catalog:null,source:'platform',countryCode:'CN',regionObjectId:'gd',regionContext,port,initialSelection:{month:'2026-10',cityId:'dg',nodeId:'node-b',releaseId:'release-b'}}});
 try{await flushPromises();expect(port.month).not.toHaveBeenCalled();expect(w.text()).toContain('已更新');}finally{w.unmount();}
});
it('a withdrawn node never opens the remaining different node',async()=>{
 const port={nodes:vi.fn(async()=>[{...row,nodeId:'node-c',releaseId:'release-c'}]),month:vi.fn(async()=>row)} as unknown as SpotPricePort;
 const w=mount(SpotPriceLibrary,{props:{catalog:null,source:'platform',countryCode:'CN',regionObjectId:'gd',regionContext,port,initialSelection:{month:'2026-10',cityId:'dg',nodeId:'node-b',releaseId:'release-b'}}});
 try{await flushPromises();expect(port.month).not.toHaveBeenCalled();expect(w.text()).toContain('原节点');}finally{w.unmount();}
});
