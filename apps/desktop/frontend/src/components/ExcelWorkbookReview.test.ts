import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import ExcelWorkbookReview from './ExcelWorkbookReview.vue';
import type {ExcelContentCandidate} from '../application/excelWorkbookContent';
it('does not repeat technical load blocks in the question card',()=>{
 const loads=[1,2].map(i=>({...candidate(),id:'load-'+i,kind:'LOAD' as const,rows:[],originalUnit:'MWh',load:{minutes:60 as const,unit:'MWh' as const,dataType:'ENERGY' as const,multiplier:'1'},samples:[{timestamp:'2026-0'+i+'-01T00:00:00',value:'1',row:2,column:1}]}));
 const w=mount(ExcelWorkbookReview,{props:{review:{candidates:loads},project:false,busy:false,factory:true}});
 expect(w.find('[data-excel-candidate]').exists()).toBe(false);expect(w.text()).not.toMatch(/实测记录|分钟|MWh|查看数据/);
 const single=mount(ExcelWorkbookReview,{props:{review:{candidates:loads},project:false,busy:false}});
 expect(single.findAll('[data-excel-candidate]')).toHaveLength(0);expect(single.text()).toContain('负荷');expect(single.text()).not.toMatch(/实测记录|分钟|MWh|查看数据/);
 const restricted=mount(ExcelWorkbookReview,{props:{review:{candidates:[{...loads[0]!,scope:'FACTORY_AGGREGATE',overlaps:['other']}]},project:false,busy:false}});
 expect(restricted.text()).toContain('不能分摊');expect(restricted.text()).toContain('重复时段');expect(restricted.text()).not.toMatch(/实测记录|分钟|MWh|查看数据/);
});
const candidate=():ExcelContentCandidate=>({id:'excel-1',kind:'PRICE',source:{fileName:'合成价格.xlsx',sheet:'价格',headerRow:1,startRow:2,endRow:2,headers:['账期','峰电价(元/kWh)']},identity:{meterNumbers:[],customerCodes:[],customerNames:[]},issues:['未确认计量点'],samples:[],overlaps:[],rows:[{month:'2026-01',totalKwh:null,bandKwh:[null,null,null,null,null],bandPrices:[null,'0',null,null,null],cost:null,row:2}]});
it('shows project data without repeated ownership or processing details; preview never writes',async()=>{
 const w=mount(ExcelWorkbookReview,{props:{review:{candidates:[candidate()]},project:true,busy:false}});
 expect(w.text()).toContain('分时电价');expect(w.text()).toContain('— / 0');
 expect(w.text()).not.toMatch(/第 2|区块|原字段|按表内|列映射/);expect(w.find('input[type="radio"]').exists()).toBe(false);
 expect(w.emitted('stage')).toBeUndefined();await w.get('[data-workbook-review]').trigger('click');expect(w.emitted('stage')).toEqual([['excel-1',false]]);
});
it('never offers adoption of an unknown, duplicate or factory aggregate',()=>{
 for(const c of [{...candidate(),kind:'UNKNOWN' as const},{...candidate(),duplicateOf:'other'}]){
  const w=mount(ExcelWorkbookReview,{props:{review:{candidates:[c]},project:true,busy:false}});expect(w.find('[data-workbook-review]').exists()).toBe(false);
 }
 const w=mount(ExcelWorkbookReview,{props:{review:{candidates:[candidate()]},project:true,busy:false,factory:true}});expect(w.find('[data-workbook-review]').exists()).toBe(false);expect(w.text()).toContain('全厂合计');
});
it('requires overlap review and does not enable a current-meter action outside a project',async()=>{
 const w=mount(ExcelWorkbookReview,{props:{review:{candidates:[{...candidate(),overlaps:['other']}]},project:true,busy:false}});
 expect(w.get('[data-workbook-review]').attributes('disabled')).toBeDefined();
 await w.get('input[type="checkbox"]').setValue();expect(w.get('[data-workbook-review]').attributes('disabled')).toBeUndefined();
 await w.setProps({busy:true});expect(w.get('[data-workbook-review]').attributes('disabled')).toBeDefined();
 await w.setProps({project:false,busy:false});expect(w.get('[data-workbook-review]').attributes('disabled')).toBeDefined();
});
it('shows differences inline and requires explicit replacement; close never writes',async()=>{
 const w=mount(ExcelWorkbookReview,{props:{review:{candidates:[candidate()]},project:true,busy:false,adoptions:{'excel-1':{token:'private-token',status:'REVIEW',message:'',edits:[{month:'2026-01',label:'峰电价',previous:'0.8',value:'0',unit:'元/kWh',status:'CONFLICT'}]}}}});
 expect(w.text()).toContain('0.8');expect(w.text()).not.toContain('private-token');
 await w.get('[data-workbook-confirm]').trigger('click');expect(w.emitted('stage')).toEqual([['excel-1',true]]);
 await w.get('[data-workbook-close]').trigger('click');expect(w.emitted('close')).toEqual([[]]);
});
