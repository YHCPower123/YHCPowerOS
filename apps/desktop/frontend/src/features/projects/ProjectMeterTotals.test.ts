import {mount} from '@vue/test-utils';
import {afterEach,expect,it} from 'vitest';
import ProjectMeterTotals from './ProjectMeterTotals.vue';
import CouplingAnalysis from '../coupling/CouplingAnalysis.vue';
import {CouplingSession} from '../../application/couplingSession';
import {mergeMeterAnalysis,type MeterRead} from '../../application/projectMeterTotals';
import type {CoupledResult} from '../../application/couplingTypes';

const q=(n:number)=>({numerator:String(n),denominator:'1'});
const stamps=['2026-01-01T00:00:00','2026-01-01T01:00:00','2026-01-01T02:00:00'];
// Synthetic three-hour runs. Import = load - PV + curtailment.
function meter(load:string[],pv:string[]|null,waste=0,timestamps=stamps,years=1):MeterRead{
 const generation=(pv??[]).reduce((a,v)=>a+Number(v),0);
 const flows=pv?[{source:'PV',sink:'BASE_LOAD',energyKwhExact:q(generation-waste)},{source:'PV',sink:'CURTAILMENT',energyKwhExact:q(waste)}]:[];
 const month={month:'2026-01',totals:{},generationKwh:pv?{PV:q(generation)}:{},flows,bands:[]};
 const analysis={timestamps,missingIndexes:[],models:pv?[{modelCode:'PV',actual:{outputKwh:pv}}]:[{modelCode:'STORAGE',actual:{}}],
  sourceFlows:pv?[{source:'PV',sink:'CURTAILMENT',energyKwhExact:timestamps.map((_,i)=>q(i===1?waste:0))}]:[],
  hourly:{baseLoadKwh:load,storageChargeKwh:load.map((_,i)=>i===0?'2':'0'),storageDischargeKwh:load.map((_,i)=>i===2?'1':'0'),
   gridImportKwh:load,gridExportKwh:load.map(()=>'0')},
  projection:{operatingYears:years,years:[{year:1,months:[month]}]}} as unknown as CoupledResult;
 return {common:new CouplingSession('CN').common,projectName:'合成计量点',revision:1,models:pv?['PV']:['STORAGE'],analysis} as MeterRead;
}
const line=(result:NonNullable<ReturnType<typeof mergeMeterAnalysis>>,key:string)=>result.timeline.lines.find(item=>item.key===key)?.values;

it('adds saved hourly series and keeps the full load of a meter without PV after renewables',()=>{
 const total=mergeMeterAnalysis([meter(['10','10','10'],['0','6','0'],1),meter(['5','5','5'],null)])!;
 expect(line(total,'original')).toEqual(['15','15','15']);
 expect(line(total,'generation')).toEqual(['0','6','0']);
 expect(line(total,'afterRenewable')).toEqual(['15','10','15']);
 expect(line(total,'storage')).toEqual(['2','0','-1']);
 expect(total.models).toEqual(['PV','STORAGE']);
});
it('refuses to add runs with a different business year or operating life',()=>{
 const base=meter(['1','1','1'],['0','1','0']);
 expect(mergeMeterAnalysis([base,meter(['1','1','1'],null,0,stamps.map(t=>t.replace('2026','2027')))])).toBeNull();
 expect(mergeMeterAnalysis([base,meter(['1','1','1'],null,0,stamps,2)])).toBeNull();
 expect(mergeMeterAnalysis([base,null])).toBeNull();
});

const data=[meter(['10','10','10'],['0','6','0']),meter(['5','5','5'],null)];
const open:{unmount:()=>void}[]=[];
afterEach(()=>open.splice(0).forEach(w=>w.unmount()));
function page(over:Record<string,unknown>={}){
 const wrapper=mount(ProjectMeterTotals,{props:{projectId:'root',sources:[],savedMetrics:null,page:'ANALYSIS',data,analysisData:data,busy:false,scopeConfirmed:true,
  points:[{workspaceId:'root',ordinal:1,number:null},{workspaceId:'two',ordinal:2,number:null}],...over} as never,
  global:{stubs:{CouplingAnalysis:true}}});
 open.push(wrapper);return wrapper;
}
it('shows the total only after the meters are confirmed independent and every result is saved',()=>{
 const shown=(w:ReturnType<typeof page>)=>w.findComponent(CouplingAnalysis);
 expect(shown(page()).props('aggregate')).not.toBeNull();
 const unconfirmed=page({scopeConfirmed:false});
 expect(shown(unconfirmed).props('aggregate')).toBeNull();
 expect(unconfirmed.find('[data-confirm-meter-scope]').exists()).toBe(true);
 const missing=shown(page({analysisData:[data[0],null]}));
 expect(missing.props('aggregate')).toBeNull();
 expect(missing.props('aggregateStatus')).toContain('已保存 1 / 2');
 expect(shown(page({analysisBusy:true})).props('loading')).toBe(true);
});
