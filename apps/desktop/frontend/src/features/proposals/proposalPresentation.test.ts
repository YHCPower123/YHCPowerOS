import {proposalBillingCards} from './proposalBilling';
import type {EnergyBillInput} from '../../application/couplingTypes';
import { expect,it } from 'vitest';
import { proposalMetricDisplay,proposalTableDisplay,proposalSectionDisplay } from '../../../../../../packages/ui-components/src/proposal-preview/proposalDisplay';
import { proposalEditorialSections } from '../../../../../../packages/ui-components/src/proposal-preview/proposalEditorial';
import { paginateProposal } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { proposalSimulationImage,type ProposalDocument } from './proposalRender';

it('separates compact card units, without adding trailing zeros or turning small rates into zero',()=>{
  for(const [value,amount,unit] of [
    ['267,248.00 元','26.72','万元'],['145,884.77 kWh','14.59','万 kWh'],['123449.999 kWh','12.34','万 kWh'],['-10,000 元','-1','万元'],
    ['9,999.00 元','9,999','元'],['1,067.60 万元','1,067.6','万元'],['0.00 kWh','0','kWh'],
    ['0.00004 元/kWh','0.00004','元/kWh'],['0.005 %','0.005','%'],['5.8100 年','5.81','年'],
  ])expect(proposalMetricDisplay({label:'指标',value:value!})).toMatchObject({value:amount,unit});
  expect(proposalMetricDisplay({label:'缺项',value:'—'})).toEqual({label:'缺项',value:'—'});
});

it('rounds absolute table quantities once and retains protected rates/specifications and source precision',()=>{
  const table={columns:['月份','电量 kWh','收益 元','电价 元/kWh','IRR %','回收期 年','装机 kWp','数量 台','储能容量 kWh'],rows:[
    ['2027-01','-123456.789','12345.67','0.00004','0.005','5.8100','724.1000','1234','233.1234'],
    ['2027-02','0.499','—','0','0','—','0.00004','0','0'],
  ]};
  const before=JSON.stringify(table);
  expect(proposalTableDisplay(table).rows).toEqual([
    ['2027-01','-123,457','12,346','0.00004','0.005','5.81','724.1','1,234','233.1234'],
    ['2027-02','0','—','0','0','—','0.00004','0','0'],
  ]);
  expect(JSON.stringify(table)).toBe(before);
  const equipment={title:'设备',equipment:[{name:'组件',brand:'品牌',model:'P650',specification:'额定功率 650.25 Wp',quantity:'1234 块',totalPower:'724.1000 kWp',totalCapacity:'',investmentPrice:'0.00004 元/Wp',investmentTotal:'1633574.49 元'}]};
  expect(proposalSectionDisplay(equipment).equipment?.[0]).toMatchObject({quantity:'1,234 块',totalPower:'724.1 kWp',specification:'额定功率 650.25 Wp',investmentPrice:'0.00004 元/Wp',investmentTotal:'1,633,574 元'});
});

it('draws lighter separated card numbers and centered unwrapped integer monthly cells',()=>{
  const pages=paginateProposal({title:'合成客户方案',versionLabel:'',sections:[{title:'首年运行',metrics:[{label:'首年电量',value:'100000 kWh'}],table:{columns:['月份','电量 kWh'],rows:Array.from({length:12},(_,i)=>[`2027-${String(i+1).padStart(2,'0')}`,i===0?'—':i===1?'0':'-123456.789'])}}]});
  const page=pages.find(p=>p.title==='首年运行')!;
  const value=page.elements.find(e=>e.kind==='text'&&e.role==='metric-value')!;
  const unit=page.elements.find(e=>e.kind==='text'&&e.role==='metric-unit')!;
  if(value.kind!=='text'||unit.kind!=='text')throw Error('missing metric text');
  expect(value.text).toBe('10');expect(value.bold).toBe(false);expect(value.size).toBeLessThanOrEqual(22);
  expect(unit.text).toBe('万 kWh');expect(unit.x).toBeGreaterThanOrEqual(value.x+value.width+10);
  const cell=page.elements.find(e=>e.kind==='text'&&e.role==='table-cell'&&e.text==='-123,457')!;
  expect(cell).toMatchObject({align:'center',lines:['-123,457']});
});

it('moves each operating chart once next to its first-year table with a larger plot and legend',()=>{
  const chart=(name:string)=>({title:name+'首年月度电量',unit:'kWh',labels:['1月'],series:[],monthlyAnalysis:{bands:[{key:'VALLEY',label:'低谷',color:'#123456'}],months:[{month:'2027-01',measures:[{key:'generation',label:'发电量',total:'100',bands:['100']}]}]}});
  const document:ProposalDocument={title:'合成方案',versionLabel:'',sections:[{title:'首年运行',details:[{title:'光伏首年运行',table:{columns:['月份','发电量 kWh'],rows:Array.from({length:12},(_,i)=>[`2027-${String(i+1).padStart(2,'0')}`,'1000.49'])}}],charts:[chart('光伏'),chart('储能')]},{title:'单日耦合运行'},{title:'运营期汇总'},{title:'附录 · 实际依据',paragraphs:['保留依据']}]};
  const before=JSON.stringify(document),sections=proposalEditorialSections(document);
  expect(sections.slice(0,4).map(s=>s.source.title)).toEqual(['首年运行','光伏首年月度电量','储能首年月度电量','单日耦合运行']);
  expect(sections.filter(s=>s.source.charts?.some(c=>c.title==='光伏首年月度电量'))).toHaveLength(1);
  expect(sections.find(s=>s.source.title==='光伏首年月度电量')?.chapter).toBe('运行表现');
  expect(sections.some(s=>/附录.*运行图表/.test(s.source.title))).toBe(false);
  expect(sections.some(s=>s.source.title==='附录 · 实际依据')).toBe(true);
  const page=paginateProposal(document).find(p=>p.title==='光伏首年月度电量')!;
  expect(paginateProposal(document).find(p=>p.title==='首年运行')!.elements.some(e=>e.kind==='text'&&e.text==='光伏首年月度电量')).toBe(false);
  expect(page.elements.some(e=>e.kind==='text'&&e.text==='单位：kWh')).toBe(true);
  expect(page.elements.find(e=>e.kind==='chart')?.height).toBeGreaterThanOrEqual(420);
  const image=proposalSimulationImage(chart('光伏'))!;
  const svg=new TextDecoder().decode(Uint8Array.from(atob(image.data.split(',')[1]!),v=>v.charCodeAt(0)));
  expect(svg).toContain('font-size="18"');expect(JSON.stringify(document)).toBe(before);
});

it('renders the system investment overview as three columns, enabled model strips and separated right-aligned values',()=>{
 const document:ProposalDocument={title:'合成',versionLabel:'',sections:[{title:'关键投资指标',investmentOverview:{models:[{name:'光伏',capacity:'724.1 kWp',price:'2.1 元/Wp'}],groups:['投资与融资','运营收支','投资回报'].map(title=>({title,items:[{label:'指标',value:'123,456.78',unit:'元'}]}))}}]};
 const page=paginateProposal(document).find(p=>p.title==='关键投资指标')!;
 expect(page.elements.filter(e=>e.kind==='text'&&e.role==='metric-value')).toHaveLength(3);
 expect(page.elements.filter(e=>e.kind==='text'&&e.role==='metric-value').every(e=>e.kind==='text'&&e.align==='right'&&e.lines.length===1)).toBe(true);
 expect(page.elements.filter(e=>e.kind==='text'&&e.role==='metric-unit').map(e=>e.kind==='text'&&e.text)).toEqual(['万元','万元','万元']);
 expect(paginateProposal(document).filter(p=>p.title==='关键投资指标')).toHaveLength(1);
});

it('shows two independent saved billing facts without guessing missing or historical settings',()=>{
 const bill={tariffScope:{billingMode:'两部制'},months:[{month:'2027-01'}]} as EnergyBillInput;
 expect(proposalBillingCards(bill,{basicChargeMethod:'CAPACITY'}).map(m=>m.value)).toEqual(['两部制','容量计费']);
 expect(proposalBillingCards(bill,{basicChargeMethod:'DEMAND'}).map(m=>m.value)).toEqual(['两部制','需量计费']);
 expect(proposalBillingCards(bill,{}).map(m=>m.value)).toEqual(['两部制','—']);
 bill.tariffScope.billingMode='单一制';expect(proposalBillingCards(bill,{basicChargeMethod:'DEMAND'}).map(m=>m.value)).toEqual(['单一制','—']);
 bill.tariffScope.billingMode='';expect(proposalBillingCards(bill,{basicChargeMethod:'CAPACITY'}).map(m=>m.value)).toEqual(['—','—']);
 bill.tariffScope.billingMode='两部制';bill.months[0]!.billing={basicChargeMethod:'DEMAND'};bill.months.push({...bill.months[0]!,month:'2027-02',billing:{basicChargeMethod:'CAPACITY'}});
 expect(proposalBillingCards(bill,{}).map(m=>m.value)).toEqual(['两部制','容量／需量（按月）']);
});
it('keeps all four overview cards on one equally sized row',()=>{
 const page=paginateProposal({title:'合成',versionLabel:'',sections:[{title:'基本信息与效果图',metricColumns:4,metrics:[{label:'项目地点',value:'北京市'},{label:'变压器容量',value:'1000 kVA'},{label:'电价制度',value:'两部制'},{label:'基本电费计费方式',value:'容量计费'}]}]}).find(p=>p.title==='基本信息与效果图')!;
 const cards=page.elements.filter(e=>e.kind==='text'&&e.role==='metric-label');
 expect(cards).toHaveLength(4);expect(new Set(cards.map(e=>e.y)).size).toBe(1);expect(new Set(cards.map(e=>e.width)).size).toBe(1);
});

it('centers absolute table values with explicit units on one unwrapped line',()=>{
 const pages=paginateProposal({title:'合成',versionLabel:'',sections:[{title:'收益清单',table:{columns:['项目','值'],rows:[['收益','-267248.499 元'],['数量','1234 台'],['缺项','—']]}}]});
 const cells=pages.flatMap(p=>p.elements).filter(e=>e.kind==='text'&&e.role==='table-cell');
 for(const text of ['-267,248 元','1,234 台'])expect(cells.find(e=>e.kind==='text'&&e.text===text)).toMatchObject({align:'center',lines:[text]});
});

it('fits five enabled models and seven investment rows without a blank continuation or footer overlap',()=>{
 const pages=paginateProposal({title:'合成',versionLabel:'',sections:[{title:'关键投资指标',investmentOverview:{models:['风电','光伏','柴油','储能','充电'].map(name=>({name,capacity:'100 kW',price:'0.00004 元/W'})),groups:['投资与融资','运营收支','投资回报'].map(title=>({title,items:Array.from({length:7},(_,i)=>({label:'指标'+i,value:'123456.78',unit:'元'}))}))}}]});
 const target=pages.filter(p=>p.title==='关键投资指标');expect(target).toHaveLength(1);
 expect(target[0]!.elements.filter(e=>!(e.kind==='text'&&e.role==='footer')&&!(e.kind==='rect'&&e.y===672)).every(e=>e.y+e.height<=646||e.kind==='rect'&&e.y===0)).toBe(true);
});

it('uses the page for the separated investment cashflow instead of retaining an inline compact chart',()=>{
 const page=paginateProposal({title:'合成',versionLabel:'',sections:[{title:'投资现金流',charts:[{title:'项目净现金流',unit:'元',kind:'line',compact:true,labels:['建设期','第1年'],series:[{name:'净现金流',values:[-1894945.92,397958.79]}]}]}]}).find(p=>p.title==='投资现金流')!;
 expect(page.elements.find(e=>e.kind==='chart')).toMatchObject({height:448});
});

it('reserves SVG viewport space for the enlarged right-axis percentage and cycle labels',()=>{
 for(const kind of ['CONSUMPTION','CYCLES'] as const){
 const chart={title:'运行电量',unit:'kWh',labels:[],series:[],monthlyAnalysis:{bands:[{key:'VALLEY',label:'谷',color:'#123456'}],months:[{month:'2027-01',measures:[{key:'generation',label:'发电量',total:'100',bands:['100']}],metric:{kind,value:kind==='CONSUMPTION'?'1':'1000'}}]}};
 const graphic=proposalSimulationImage(chart)!;expect(graphic.width).toBeGreaterThan(1000);
 const svg=new TextDecoder().decode(Uint8Array.from(atob(graphic.data.split(',')[1]!),v=>v.charCodeAt(0)));
 expect(svg).toContain(`viewBox="0 0 ${graphic.width} ${graphic.height}"`);
 }
});
