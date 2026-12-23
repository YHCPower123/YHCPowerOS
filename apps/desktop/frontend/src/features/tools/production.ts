import {exampleSupply,calculateSupply,supplyError,type Supply} from './productSupply';
import {lifeExample,lifeError,calculateLife,type Life} from './productLife';
import {outputLine,quantityAt,type Counter,type CountReading} from './outputLines';
import type {Frame} from './energyLab';
import {energyTag,rules,type Rule} from './processMeters';

export const media={
 electric:{name:'设备用电',unit:'kWh',rate:'kW',rating:5,main:'车间扣除空压机'},
 gas:{name:'直燃气',unit:'Nm³',rate:'Nm³/h',rating:2,main:'直燃支路'},
 air:{name:'压缩空气',unit:'Nm³',rate:'Nm³/min',rating:.18,main:'空压站供气'},
 steam:{name:'蒸汽',unit:'kg',rate:'kg/h',rating:50,main:'锅炉供汽'}
};
export type Medium=keyof typeof media;
export type Point={code:string;kind:Medium;source:'main'|'branch'|'direct';rating:number;weight?:number;meter?:Counter};
export type Machine={name:string;points:Point[]};
export type Stage={name:string;meter:string;counter?:Counter|null;cycle:number;yield:number;machines:Machine[]};
export type Product={name:string;unit:string;target:number;stages:Stage[];supply?:Supply;life?:Life};
export type Plant={name:string;products:Product[];allocation?:Partial<Record<Medium,Rule>>};
export type Routing={active:number;plants:Plant[]};
type V=number|null;
export type Batch={plant:Plant;points:V[];outputs:V[]};
export function newPoint(code:string,kind:Medium='electric',rating=media[kind].rating):Point{
 return {code,kind,rating,source:'branch'};
}
export function newStage(name:string,code:string,machine:string,cycle=3,points=[newPoint('E-'+code)]):Stage{
 return {name,meter:'Q-'+code,cycle,yield:1,machines:[{name:machine,points}]};
}
export function plantDefaults(target=.25):Routing{
 return {active:0,plants:[{name:'智造一厂',products:[
  {name:'精密壳体',unit:'件',target,supply:exampleSupply(0),life:lifeExample(0),stages:[
   newStage('冲压下料','101','数控冲床',2,[newPoint('E-101','electric',6),newPoint('A-101','air',.25)]),
   newStage('精加工','102','加工中心',3,[newPoint('E-102','electric',9)]),
   newStage('涂装固化','103','烘干线',4,[newPoint('G-103','gas',5),newPoint('E-103','electric',4)])
  ]},
  {name:'密封组件',unit:'套',target:.18,supply:exampleSupply(1),life:lifeExample(1),stages:[
   newStage('成型','201','注塑机',4,[newPoint('E-201','electric',5)]),
   newStage('蒸汽养护','202','养护釜',5,[newPoint('S-202','steam',115)])
  ]}
 ]},{name:'轻纺二厂',products:[{name:'染整面料',unit:'米',target:.09,supply:exampleSupply(2),life:lifeExample(2),stages:[
  {...newStage('前处理','301','退浆机',3,[newPoint('E-301','electric',6)]),yield:6},
  {...newStage('染色','302','染色缸',4,[newPoint('S-302','steam',120),newPoint('E-302','electric',7)]),yield:6},
  {...newStage('定型','303','定型机',5,[newPoint('G-303','gas',5)]),yield:6}
 ]}]}]};
}
const key=(x:string)=>x.trim().normalize('NFKC').toUpperCase();
const named=(x:string)=>typeof x==='string'&&!!x.trim()&&x.length<=40;
const positive=(x:number)=>Number.isFinite(x)&&x>0&&x<=1e6;
export function productionError(r:Routing){
 if(!r||!Array.isArray(r.plants)||!Number.isInteger(r.active)||!r.plants[r.active])return '请选择生产企业';
 const names=new Set<string>();
 for(const plant of r.plants){
  if(!named(plant.name)||names.has(key(plant.name)))return '请填写不重复的企业名称';
  names.add(key(plant.name));
  const bindings=new Set<string>();
  const outputUnits=new Map<Medium,string>();
  if(plant.allocation!==undefined&&(!plant.allocation||typeof plant.allocation!=='object'||Array.isArray(plant.allocation)||
    Object.entries(plant.allocation).some(([k,v])=>!Object.hasOwn(media,k)||!Object.hasOwn(rules,v))))return '请核对用能分摊规则';
  const seen=new Set<string>(),products=new Set<string>(),used=new Map<Medium,string>();
  const add=(x:string)=>!!(named(x)&&!seen.has(key(x))&&seen.add(key(x)));
  if(!Array.isArray(plant.products)||!plant.products.length)return plant.name+' 至少配置一种产品';
  for(const p of plant.products){
   if(!named(p.name)||products.has(key(p.name)))return plant.name+' 请填写不重复的产品名';
   products.add(key(p.name));
   const invalid=supplyError(p.supply)||lifeError(p.life);
   if(invalid)return plant.name+' / '+p.name+'　'+invalid;
   if(!named(p.unit)||p.unit.length>8||!positive(p.target))return p.name+' 请填写单位和正数目标';
   if(!Array.isArray(p.stages)||!p.stages.length)return p.name+' 至少配置一道工序';
   for(const s of p.stages){
    if(!named(s.name)||!Array.isArray(s.machines)||!s.machines.length)return p.name+' 请填写工序名称并至少绑定一台设备';
    const at=plant.name+' / '+p.name+' / '+s.name+'　';
    if(!add(s.meter))return at+'产量点编号空白或重复';
    if(s.counter!=null){
     const c=s.counter;
     if(!named(c.id)||!named(c.device)||!outputLine(c.kind)?.fields.includes(c.field)||p.unit!==c.unit)return at+'产量点或单位不一致，请重新选择';
     const address=c.kind+'/'+c.field;
     if(bindings.has(c.id)||bindings.has(address))return at+'产量采集点重复，不能共用同一累计读数';
     bindings.add(c.id);bindings.add(address);
    }
    if(!positive(s.yield)||!positive(s.cycle)||!Number.isInteger(s.cycle))return at+'请填写正整数周期和正数合格产量';
    const perStage=new Set<Medium>();
    for(const d of s.machines){
     if(!named(d.name)||!Array.isArray(d.points)||!d.points.length)return at+'请填写设备名并绑定能耗点';
     for(const pt of d.points){
      if(!add(pt.code))return at+'计量点编号空白或重复 '+(pt.code||'');
      if(!Object.hasOwn(media,pt.kind)||!['main','branch','direct'].includes(pt.source))return at+'请选择介质与计量方式';
      const rule=plant.allocation?.[pt.kind]??'rating';
      if(pt.source==='direct'){
       const m=pt.meter;
       if(!m||!named(m.id)||!named(m.device)||energyTag(m)?.medium!==pt.kind)return at+'请选择介质和单位匹配的独立用能采集点';
       const address=m.kind+'/'+m.field;
       if(bindings.has(m.id)||bindings.has(address))return at+'独立用能点重复，不能重复计量';
       bindings.add(m.id);bindings.add(address);
      }else if(pt.source==='branch'){
       if(rule==='rating'&&!positive(pt.rating))return at+'额定值须为正数';
       if(rule==='weight'&&!positive(pt.weight??1))return at+'分摊权重须为正数';
       if(rule==='quantity'){
        if(!s.counter)return at+'按产量分摊须先绑定本工序的产量采集点';
        if(outputUnits.has(pt.kind)&&outputUnits.get(pt.kind)!==p.unit)return at+'同一介质按产量分摊需要相同单位，请改用权重或额定值';
        if(perStage.has(pt.kind))return at+'同一工序的产量不可重复参与同介质分摊';
        outputUnits.set(pt.kind,p.unit);perStage.add(pt.kind);
       }
      }
      if(used.has(pt.kind)&&(pt.source==='main'||used.get(pt.kind)==='main'))return at+media[pt.kind].name+'总表不能重复使用或与分表同时使用';
      used.set(pt.kind,pt.source);
     }
    }
   }
  }
  if(JSON.stringify(plant).length>9500)return plant.name+' 超过当前本地采集容量，请精简计量点或产品清单';
 }
 return '';
}
export const activePlant=(r:Routing)=>r.plants[r.active]!;
export const stepsOf=(p:Plant)=>p.products.flatMap(x=>x.stages);
export const pointsOf=(p:Plant)=>stepsOf(p).flatMap(s=>s.machines.flatMap(d=>d.points));
export function validBatch(b:Batch){
 if(!b||!b.plant||productionError({active:0,plants:[b.plant]}))return false;
 const list=(xs:V[],size:number)=>Array.isArray(xs)&&xs.length===size&&xs.every(n=>n===null||Number.isFinite(n)&&n>=0);
 return list(b.points,pointsOf(b.plant).length)&&list(b.outputs,stepsOf(b.plant).length);
}
// Resolve each medium once for the complete analysis period. Historical pages
// carry additive meter quantities, never per-frame allocation ratios.
function allocate(plant:Plant,available:Record<Medium,V>,metered:boolean,
 interval:(index:number,counter:boolean,scale:number)=>V){
 const points=pointsOf(plant), stages=stepsOf(plant);
 const step=stages.flatMap((s,i)=>s.machines.flatMap(m=>m.points.map(()=>i)));
 const readings=points.map((p,i)=>interval(i,false,p.kind==='air'?60:3600));
 const amounts:V[]=points.map((p,i)=>p.source==='direct'?metered?readings[i]!:null:
  readings[i]==null?null:p.source==='main'?available[p.kind]:metered?null:readings[i]!);
 const fractions:V[]=points.map(()=>null),bases:V[]=points.map(()=>null);
 const issues=points.map(()=>'');
 const excess=new Set<Medium>();
 for(const k of Object.keys(media) as Medium[]){
  const group=points.flatMap((p,i)=>p.kind===k?[i]:[]);
  const branches=group.filter(i=>points[i]!.source==='branch');
  const direct=group.filter(i=>points[i]!.source==='direct');
  const pool=available[k];
  const used=group.reduce((v,i)=>v+(amounts[i]??0),0);
  if(pool!=null&&used>pool+1e-8){excess.add(k);continue}
  if(!metered||!branches.length)continue;
  const rule=plant.allocation?.[k]??'rating';
  const weights=branches.map(i=>rule==='quantity'?interval(step[i]!,true,1):
    rule==='weight'?(points[i]!.weight??1):points[i]!.rating);
  const total=sum(weights);
  const remaining=pool==null||direct.some(i=>amounts[i]==null)?null:Math.max(0,pool-used);
  for(const [j,i] of branches.entries()){
   bases[i]=remaining;
   if(remaining==null||readings[i]==null){
    issues[i]='总表或独立分表缺测、回退，无法分摊';continue;
   }
   if(total==null||!Number.isFinite(total)||total<=0){
    issues[i]='分摊所需的合格产量缺失或合计为零';continue;
   }
   const fraction=weights[j]!/total;
   fractions[i]=fraction;
   amounts[i]=remaining*fraction;
  }
 }
 return {amounts,fractions,bases,issues,excess};
}

export function cumulative(p:Point){
 return p.source==='direct'&&p.meter?.unit===media[p.kind].unit;
}
export function takeProduction(f:Frame,r:Routing,counters:CountReading[]=[]):Batch{
 const plant:Plant=JSON.parse(JSON.stringify(activePlant(r)));
 const p=f.process,shop=f.v[2];
 const power:Record<Medium,V>={
  electric:shop==null||p?.compressor==null?null:shop-p.compressor,gas:p?.fire??null,
  air:p?.air??null,steam:p?.steam??null
 };
 const tags=pointsOf(plant);
 const points=tags.map(pt=>{
  if(pt.source==='direct')return p?.metered?quantityAt(pt.meter,counters):null;
  const n=power[pt.kind];
  if(n==null||n<0)return null;
  if(pt.source==='main')return n;
  // An allocated row stores the source rate, never an invented device trace.
  // The actual quantity can be split only after direct readings and yields are known.
  if(p?.metered)return n;
  if(plant.allocation||tags.some(tag=>tag.source==='direct'))return null;
  // Reproduce the original standalone lab only for the legacy sample format.
  const seed=Array.from(pt.code).reduce((v,c)=>(v*31+c.charCodeAt(0))%997,1);
  const load=.68+.19*Math.sin(f.at/(9+seed%7)+seed)+.09*Math.cos(f.at/4+seed*.41);
  return n===0?0:pt.rating*load;
 });
 // An enrolled product must never silently get simulated elapsed-time
 // increments when a channel is offline, unassigned or changed.
 const outputs=plant.products.flatMap(product=>{
  const connected=product.stages.some(s=>s.counter!==undefined);
  return product.stages.map(s=>connected?quantityAt(s.counter,counters):Math.floor(f.at/s.cycle)*s.yield);
 });
 return {plant,points,outputs};
}
type Boundary={grid:V;gross:V;shop:V;air:V;compressor:V;steam:V;gas:V;boiler:V;factor:V};
const sum=(values:V[])=>values.some(v=>v==null)?null:values.reduce<number>((n,v)=>n+v!,0);
const ratio=(a:V,b:V)=>a==null||b==null?null:b>0?a/b:a===0?0:null;
const difference=(a:V,b:V)=>a==null||b==null||a<b?null:a-b;
export function calculateProduction(fs:Frame[],b:Boundary,productIndex=0){
 const plant=fs.at(-1)?.production?.plant;
 if(!plant)return null;
 const signature=JSON.stringify(plant),tags=pointsOf(plant);
 const continuous=fs.length>=2&&fs.every((f,i)=>f.production&&JSON.stringify(f.production.plant)===signature&&
  (!i||(!f.gap&&f.mapping===fs[0]!.mapping&&f.process?.metered===fs[0]!.process?.metered&&f.at>fs[i-1]!.at&&f.session===fs[i-1]!.session&&f.process?.factor===fs[0]!.process?.factor)));
 function interval(i:number,counter:boolean,scale:number):V{
  if(!continuous)return null;
  let total=0;
  const delta=counter||cumulative(tags[i]!);
  const read=(f:Frame)=>(counter?f.production!.outputs:f.production!.points)[i];
  for(let j=1;j<fs.length;j++){
   const a=fs[j-1]!,c=fs[j]!,x=read(a),y=read(c);
   if(x==null||y==null||delta&&y<x)return null;
   total+=delta?y-x:(x+y)*(c.at-a.at)/(2*scale);
  }
  return total;
 }
 return productionTotals(plant,b,continuous,interval,productIndex,!!fs[0]?.process?.metered);
}
// One allocation and five-stage calculation for both live samples and archived interval quantities.
export function productionTotals(plant:Plant,b:Boundary,continuous:boolean,
 interval:(index:number,counter:boolean,scale:number)=>V,productIndex:number,metered=false){
 const mismatch=b.shop!=null&&b.gross!=null&&b.shop>b.gross+1e-8;
 const kgPerKwh=mismatch?null:ratio(b.grid,b.gross);
 const kgAir=b.compressor==null||kgPerKwh==null?null:b.compressor*kgPerKwh;
 const kgSteam=(metered&&b.gas==null)||b.boiler==null||b.factor==null?null:b.boiler*b.factor;
 const available:Record<Medium,V>={electric:difference(b.shop,b.compressor),gas:b.gas,steam:b.steam,air:b.air};
 const factors:Record<Medium,V>={electric:kgPerKwh,gas:b.factor,steam:ratio(kgSteam,b.steam),air:ratio(kgAir,b.air)};
 const {amounts,excess,fractions,bases,issues}=allocate(plant,available,metered,interval);
 let point=0,step=0;
 const products=plant.products.map(p=>{
  const stages=p.stages.map(s=>{
   const outputIndex=step++,quantity=interval(outputIndex,true,1);
   const items=s.machines.flatMap(d=>d.points.map(pt=>{
    const index=point++,amount=amounts[index]??null,factor=factors[pt.kind];
    const over=excess.has(pt.kind);
    const kg=over||factor==null||amount==null||available[pt.kind]==null?null:amount*factor;
    const rule=plant.allocation?.[pt.kind]??'rating';
    const fraction=fractions[index]??null,base=bases[index]??null;
    const method=pt.source==='direct'?'独立计量':
      pt.source==='main'?'独占总表':!metered?'工序分表':rules[rule]+'分摊';
    const basis=method+(pt.source==='direct'?' · '+pt.meter?.field:'')+
        (fraction==null?'':' '+Number((fraction*100).toFixed(2))+'%');
    const problem=issues[index]||(pt.source==='direct'&&amount==null?'独立用能点缺测或累计表回退':'');
    return {...pt,index,machine:d.name,amount,factor,kg,over,method,basis,problem,fraction,base};
   }));
   const kg=sum(items.map(v=>v.kg));
   return {name:s.name,meter:s.meter,counter:s.counter,outputIndex,items,quantity,kg,intensity:quantity&&kg!=null?kg/quantity:null};
  });
  const collected=stages.some(s=>s.counter!==undefined);
  const incomplete=collected&&stages.some(s=>s.quantity==null);
  const quantity=stages.at(-1)!.quantity,kg=sum(stages.map(s=>s.kg));
  const intensity=!incomplete&&quantity&&kg!=null?kg/quantity:null;
  const issue=!continuous?'正在等待足够的读数':stages.some(s=>s.items.some(x=>x.over))?'分表用量超过对应总表，请核对配置':
   kg==null&&mismatch?'车间用电超过园区供电，请核对电表':kg==null?(stages.flatMap(s=>s.items).find(x=>x.problem)?.problem||'用能点或对应总表缺测'):incomplete?'工序产量未绑定、缺测或累计表回退':quantity==null?'末道产量缺测或计数器回退':!quantity?'区间还没有合格成品':'';
  const supply=calculateSupply(p.supply,quantity,kg);
  const life=calculateLife(p.life,quantity,supply?.total??null);
  const boundary=life?(supply?'全生命周期':'原料待配置'):supply?'前三环节':'仅工序';
  return {name:p.name,unit:p.unit,target:p.target,quantity,kg,intensity,stages,issue,supply,life,boundary,collected,
   displayTotal:life?life.total:supply?supply.total:kg,
   displayIntensity:incomplete?null:life?life.intensity:supply?supply.intensity:intensity,
   displayTarget:life?.target??supply?.target??p.target};
 });
 return {metered,name:plant.name,products,selected:products[productIndex]??products[0]!,kg:sum(products.map(p=>p.kg)),continuous};
}
export type FactoryResult=NonNullable<ReturnType<typeof calculateProduction>>;
