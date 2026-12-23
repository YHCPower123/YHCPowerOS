import type {Counter} from './outputLines';
import type {Medium} from './production';

export type Rule='rating'|'weight'|'quantity';
export const rules={rating:'按额定值',weight:'按自定义权重',quantity:'按工序合格产量'};
type Tag={field:string;medium:Medium;unit:string;label:string;gain:number;example?:string};
export const energyLines:{kind:number;name:string;tags:Tag[]}[]=[
 {kind:16,name:'工序电力分表',tags:[
  {field:'e101',medium:'electric',unit:'kWh',label:'冲床累计用电',gain:.001,example:'E-101'},
  {field:'e102',medium:'electric',unit:'kW',label:'机加工功率',gain:1,example:'E-102'},
  {field:'e201',medium:'electric',unit:'kW',label:'注塑功率',gain:1}
 ]},
 {kind:17,name:'工序气汽分表',tags:[
  {field:'g103',medium:'gas',unit:'Nm³/h',label:'烘干直燃气',gain:1,example:'G-103'},
  {field:'a101',medium:'air',unit:'Nm³/min',label:'冲床压缩空气',gain:1,example:'A-101'},
  {field:'s202',medium:'steam',unit:'kg/h',label:'养护釜蒸汽',gain:1,example:'S-202'}
 ]}
];
export const energyLine=(kind:number)=>energyLines.find(l=>l.kind===kind);
export function energyTag(c:Counter){
 return energyLine(c.kind)?.tags.find(t=>t.field===c.field&&t.unit===c.unit);
}
