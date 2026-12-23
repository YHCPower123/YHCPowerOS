import type {Frame} from './energyLab';
import {industry} from './industry';
import {media,type Plant,type FactoryResult} from './production';

type Period={plant:Plant;frames:Frame[]};
export type Section={title:string;method:string;columns:string[];rows:string[][]};
export function atTime(at:number){
 const d=new Date(at*1000),pad=(n:number)=>('0'+n).slice(-2);
 return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+[d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':');
}
export function numberText(v:number,places=6){
 if(!Number.isFinite(v))throw Error('数据异常，请核对工艺参数');
 const text=Number(v.toFixed(places));
 return !text&&v!==0?v.toExponential(3):String(text);
}
// Match the dashboard continuity rule. Keep old sessions selectable, never bridge a break.
export function reportPeriods(frames:Frame[],seconds:number):Period[]{
 const periods:Period[]=[];
 let signature='',prev:Frame|undefined;
 for(const frame of frames){
  if(!frame.production||!frame.process){prev=undefined;continue}
  const plant=frame.production.plant,key=JSON.stringify(plant);
  if(!prev||frame.gap||frame.session!==prev.session||frame.at<=prev.at||frame.at-prev.at>seconds+2||
     key!==signature||frame.process.factor!==prev.process?.factor)
   periods.push({plant,frames:[]});
  periods.at(-1)!.frames.push(frame);prev=frame;signature=key;
 }
 return periods.reverse();
}
function valid(n:number|null){
 if(n===null||!Number.isFinite(n)||n<0)throw Error('区间存在缺测或异常值，请选择完整区间');
 return n;
}
const f=(v:number|null)=>numberText(valid(v));
export function createFootprintReport(frames:Frame[],company:string,product:string,seconds:number){
 const group=reportPeriods(frames,seconds)[0];
 if(!group||frames.length<2||group.frames.length!==frames.length)throw Error('请至少选择两条连续读数');
 const plant=group.plant,index=plant.products.findIndex(x=>x.name===product);
 if(plant.name!==company||index<0)throw Error('该时段没有所选企业或产品的记录');
 return describeFootprint(industry(frames,index).factory,index,company,product,frames[0]!.at,frames.at(-1)!.at,frames.length);
}
export function describeFootprint(result:FactoryResult|null,index:number,company:string,product:string,
 start:number,end:number,count:number,covered=end-start,selection='',quality='',enterpriseDemo=false){
 const p=result?.products[index];
 if(!result?.continuous||!p||p.name!==product)throw Error('请选择工艺没有变化的连续时段');
 const s=p.supply,l=p.life;
 if(!s||!l)throw Error('本段记录缺少'+(!s?'原材料与运输':'使用与报废回收')+'配置，请补齐后重新采集');
 if(p.issue)throw Error(p.issue);
 const quantity=valid(p.quantity),unit=p.unit,total=valid(p.displayTotal),intensity=valid(p.displayIntensity);
 if(!quantity||p.stages.some(stage=>stage.quantity==null))throw Error('工序产量缺失或计数器回退');
 const methods=[...new Set(p.stages.flatMap(stage=>stage.items.map(x=>x.method)))].join('、');
 const parts=[
  {name:'原材料',kg:valid(s.materialKg),color:'#1879ae',advice:'优先核查高贡献材料的单位用量与供应商因子，评估减少边角损耗的效果。'},
  {name:'运输',kg:valid(s.transportKg),color:'#b6761c',advice:'比较主要运输段的距离和运输方式，优先核查高周转量路线。'},
  {name:'生产工艺',kg:valid(p.kg),color:'#00836f',advice:'先核对高排放工序的分表与良品产量，再评估设备节能潜力。'},
  {name:'产品使用',kg:valid(l.useKg),color:'#7656ac',advice:'用实际运行时长和维护周期核对年能耗，评估能效变化对整个使用期的影响。'},
  {name:'报废回收',kg:valid(l.endKg),color:'#557e27',advice:'复核实际报废质量和去向，再比较各处置方式的排放强度。'}
 ].map(x=>({...x,percent:total?100*x.kg/total:0,each:x.kg/quantity}));
 const main=parts.reduce((a,b)=>a.kg>=b.kg?a:b);
 const target=p.displayTarget,difference=intensity-target;
 const finding=total?main.name+'贡献最大，占本批排放的 '+numberText(main.percent,1)+'%。'+main.advice:'五个环节排放均为零，请复核因子与用量。';
 const comparison='每'+unit+'目标为 '+f(target)+' kg CO₂，'+(difference===0?'本批达到目标值。':'本批比目标'+(difference>0?'高 ':'低 ')+numberText(Math.abs(difference),6)+' kg CO₂。');
 const scope=s.outbound?'含原料进厂和成品配送':'仅计原料进厂，未计成品配送';
 const sections:Section[]=[
  {title:'01  原材料',method:'按每'+unit+'投料量乘以末道合格产量，再乘以对应材料的排放因子。',columns:['材料名称','单位用量 kg','本批用量 kg','因子 kg CO₂/kg','排放 kg CO₂'],
   rows:s.materials.map(m=>[m.name,f(m.kgPerUnit),f(m.mass),f(m.factor),f(m.kg)])},
  {title:'02  运输',method:scope+'。按货物质量换算为吨，逐段计算吨公里并乘以运输因子。',columns:['货物及运输段','方式与里程','周转量 t·km','因子 kg CO₂/(t·km)','排放 kg CO₂'],
   rows:s.legs.length?s.legs.map(x=>[x.name+' · '+x.segment,x.modeName+' '+f(x.km)+' km',f(x.tonKm),f(x.factor),f(x.kg)]):[['同址，无运输段','—','0','—','0']]},
  {title:'03  生产工艺',method:'按区间用量乘以对应因子。独立表取累计差值或速率积分，共享点只分摊扣减独立表后的余量。空压机、锅炉不重复计入。',
   columns:['工序及设备','计量点','区间用量','因子 kg CO₂/单位','排放 kg CO₂'],
   rows:p.stages.flatMap(stage=>stage.items.map(x=>[stage.name+(stage.counter?' · '+stage.counter.field+' 增量 '+f(stage.quantity)+' '+unit:'')+' / '+x.machine,x.code+' · '+media[x.kind].name+' · '+x.basis,f(x.amount)+' '+media[x.kind].unit,f(x.factor),f(x.kg)]))},
  {title:'04  产品使用',method:'设计寿命 '+f(l.years)+' 年。以每'+unit+'年用量不变估算本批产品的寿命期排放，未加入园区当期用能。',
   columns:['项目及能源','每年用量/'+unit,'批次寿命用量','因子 kg CO₂/单位','排放 kg CO₂'],
   rows:l.energy.length?l.energy.map(x=>[x.name+' · '+x.carrier,f(x.annual)+' '+x.unit,f(x.amount)+' '+x.unit,f(x.factor),f(x.kg)]):[['已配置不耗能','0','0','—','0']]},
  {title:'05  报废回收',method:'每'+unit+'报废重量 '+f(l.mass)+' kg，本批 '+f(l.batchMass)+' kg。按重量占比分配一次，不抵扣回收收益。',
   columns:['处理方式','重量占比','本批重量 kg','因子 kg CO₂/kg','排放 kg CO₂'],
   rows:l.paths.map(x=>[x.label,f(x.share)+'%',f(x.mass),f(x.factor),f(x.kg)])}
 ];
 if(enterpriseDemo){
  for(const section of sections){
   section.columns=section.columns.map(x=>x.replaceAll('kg CO₂','kg CO₂e'))
   section.method=section.method.replace('末道合格产量','演示估算产量')
  }
  const process=sections[2]!
  process.method='按本企业计量点的工艺用电量乘以产品用电生命周期因子，不重复计入购电排放。'
  process.columns[1]='用电范围'
  for(const row of process.rows)row[1]='本企业工艺用电'
 }
 return {enterpriseDemo,company,product,start,end,count,covered,selection,quality,quantity,unit,total,intensity,target,parts,sections,
  comparison:enterpriseDemo?'':comparison,finding,scope,meter:p.stages.at(-1)!.meter,period:atTime(start)+' 至 '+atTime(end),
  note:p.collected?'本地采集，产量取各工序累计表增量，末道计成品。用能采用'+methods+'。示例因子，使用与报废按配置估算，未经核证。':result.metered?'本地采集，用能采用'+methods+'，产量按生产节拍估算，采用示例排放因子，使用和报废为估算。本报告仅供参考，未经核证。':'本地点位数据，按产品配置和示例排放因子计算。使用和报废为估算。本报告仅供分析参考，未经核证。'};
}
export type FootprintReport=ReturnType<typeof createFootprintReport>;
export function reportName(r:FootprintReport,format:'docx'|'pdf'){
 const safe=(v:string)=>Array.from(v.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')).slice(0,14).join('');
 return '产品碳足迹_'+(r.selection?safe(r.selection.includes(' 至 ')?'自定义':r.selection.replace(' · ','_'))+'_':'')+safe(r.company)+'_'+safe(r.product)+'_'+[r.start,r.end].map(at=>atTime(at).replace(/\D/g,'')).join('-')+'.'+format;
}
