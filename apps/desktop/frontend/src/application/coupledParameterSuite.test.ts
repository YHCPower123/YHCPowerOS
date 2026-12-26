import {expect,it} from 'vitest';
import {suiteAcceptsSource,type CoupledParameterSuite} from './coupledParameterSuite';
import {sha256Data} from './projectWorkflow';
import type {SimulationPreviewDefaults} from './simulationPreviewDefaults';

const record=(revision:number,threshold:number,price:string|null):SimulationPreviewDefaults=>({modelCode:'STORAGE',revision,threshold:{revision:threshold,defaultRatio:'0.5'},
 defaults:{soh:'1',economicProfiles:{COMMERCIAL_INDUSTRIAL:{income:{fixedPriceCnyPerKwh:price}},RESIDENTIAL:{income:{fixedPriceCnyPerKwh:null}}}}});

it('keeps a published suite in force after the default parameters were saved again',async()=>{
 const live=record(30,31,null),source={...live,defaults:{...live.defaults,economicProfiles:{COMMERCIAL_INDUSTRIAL:{income:{fixedPriceCnyPerKwh:null}}}}};
 const suite={payload:{projectType:'COMMERCIAL_INDUSTRIAL',models:{STORAGE:{owner:{modelCode:'STORAGE',revision:30,sha256:await sha256Data(source as unknown as Record<string,unknown>)},source}}}} as unknown as CoupledParameterSuite;
 const accepts=(row:SimulationPreviewDefaults|null)=>suiteAcceptsSource(suite,'STORAGE',row);
 expect(await accepts(live)).toBe(true);
 expect(await accepts(record(31,31,'9'))).toBe(true);
 expect(await accepts(record(30,32,null))).toBe(true);
 // Older than the publication, or other values under the same number.
 expect(await accepts(record(29,31,null))).toBe(false);
 expect(await accepts(record(31,30,'9'))).toBe(false);
 expect(await accepts(record(30,31,'9'))).toBe(false);
 expect(await accepts(null)).toBe(false);
});
