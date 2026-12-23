// A pulse channel is an independent cumulative good-output counter.
// 12 was already assigned to 'other'. Never repurpose a stored device kind.
export const lines=[
 {kind:13,name:'产量计数器 A',unit:'件',gain:1,fields:['q101','q102','q103'],labels:['冲压下料','精加工','涂装固化']},
 {kind:14,name:'产量计数器 B',unit:'套',gain:1,fields:['q201','q202'],labels:['成型','蒸汽养护']},
 {kind:15,name:'产量计数器 C',unit:'米',gain:6,fields:['q301','q302','q303'],labels:['前处理','染色','定型']},
];
export const outputLine=(kind:number)=>lines.find(l=>l.kind===kind);
export type Counter={device:string;id:string;kind:number;field:string;unit:string};
export type CountReading=Counter&{value:number|null};
export function sameCounter(a:Counter,b:Counter){
 return a.device===b.device&&a.id===b.id&&a.kind===b.kind&&a.field===b.field&&a.unit===b.unit;
}
export function quantityAt(binding:Counter|null|undefined,readings:CountReading[]){
 if(!binding)return null;
 const hits=readings.filter(r=>r&&sameCounter(binding,r));
 const v=hits.length===1?hits[0]!.value:null;
 return typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER?v:null;
}
