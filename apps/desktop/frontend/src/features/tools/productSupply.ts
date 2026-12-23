// Local simulation factors. Neither an official factor library nor a supplier declaration.
export const modes={
 road:{name:'公路',factor:.1},rail:{name:'铁路',factor:.02},
 ship:{name:'水运',factor:.01},air:{name:'航空',factor:.6}
};
export type Mode=keyof typeof modes;
export type Leg={mode:Mode;km:number;factor:number};
type Freight={kgPerUnit:number;legs:Leg[]};
export type Material=Freight & {name:string;factor:number};
export type Supply={target:number;materials:Material[];dispatch?:Freight};
export const newLeg=(mode:Mode='road',km=0):Leg=>({mode,km,factor:modes[mode].factor});
export const newMaterial=():Material=>({name:'',kgPerUnit:0,factor:0,legs:[newLeg()]});
export function exampleSupply(index:0|1|2):Supply{
 if(index===0)return {target:.25,materials:[
  {name:'冲压钢带',kgPerUnit:.102,factor:1.85,legs:[newLeg('road',180)]},
  {name:'粉末涂料',kgPerUnit:.006,factor:3.5,legs:[newLeg('rail',620),newLeg('road',35)]}
 ]};
 if(index===1)return {target:.18,materials:[
  {name:'密封胶料',kgPerUnit:.035,factor:3.2,legs:[newLeg('road',260)]},
  {name:'增强纤维',kgPerUnit:.012,factor:2.6,legs:[newLeg('ship',800),newLeg('road',40)]}
 ],dispatch:{kgPerUnit:.045,legs:[newLeg('road',320)]}};
 return {target:.55,materials:[
  {name:'坯布',kgPerUnit:.165,factor:2.8,legs:[newLeg('rail',950),newLeg('road',70)]},
  {name:'染料',kgPerUnit:.004,factor:4,legs:[newLeg('road',150)]}
 ]};
}
const positive=(v:number)=>Number.isFinite(v)&&v>0&&v<=1e6;
export function supplyError(s:Supply|undefined){
 if(s===undefined)return '';
 if(!s||!Array.isArray(s.materials)||!s.materials.length)return '至少配置一种原材料，或选择仅核算工序';
 if(!positive(s.target))return '请填写正数产品足迹目标';
 function route(f:Freight,label:string,dispatch=false){
  if(!f||!positive(f.kgPerUnit))return label+(dispatch?' 请填写每单位成品发运重量':' 请填写每单位原料用量');
  if(!Array.isArray(f.legs)||dispatch&&!f.legs.length)return label+' 请设置运输段';
  for(const [i,l] of f.legs.entries()){
   const at=label+' 第'+(i+1)+'段';
   if(!l||!Object.hasOwn(modes,l.mode))return at+' 请选运输方式';
   if(!positive(l.km))return at+' 请填写正数距离，同址请移除运输段';
   if(!positive(l.factor))return at+' 请填写正数运输因子';
  }
  return '';
 }
 const names=new Set<string>();
 for(const m of s.materials){
  const name=typeof m?.name==='string'?m.name.trim().normalize('NFKC').toUpperCase():'';
  if(!name||name.length>40||names.has(name))return '请填写不重复的原材料名称';
  names.add(name);
  if(!positive(m.factor))return m.name+' 请填写正数原料因子';
  const issue=route(m,m.name);
  if(issue)return issue;
 }
 return s.dispatch!==undefined?route(s.dispatch,'成品配送',true):'';
}
type V=number|null;
// Count each material once. Every consecutive leg carries the same consignment.
// kg of freight / 1000 × km = t·km. Keep upstream emissions out of the site ledger.
export function calculateSupply(s:Supply|undefined,quantity:V,processKg:V){
 if(s===undefined)return null;
 const count=quantity!=null&&quantity>0?quantity:null;
 const scale=(unit:number)=>count==null?null:count*unit;
 const materials=s.materials.map(m=>({
  name:m.name,kgPerUnit:m.kgPerUnit,mass:scale(m.kgPerUnit),factor:m.factor,
  kg:scale(m.kgPerUnit*m.factor),route:m.legs.map(l=>modes[l.mode].name).join(' → ')||'同址'
 }));
 function shipment(f:Freight,name:string,outbound:boolean){
  return f.legs.map((l,i)=>{
   const work=f.kgPerUnit/1000*l.km;
   return {...l,name,outbound,segment:i+1,modeName:modes[l.mode].name,mass:scale(f.kgPerUnit),
    tonKm:scale(work),kg:scale(work*l.factor)};
  });
 }
 const legs=s.materials.flatMap(m=>shipment(m,m.name,false));
 if(s.dispatch)legs.push(...shipment(s.dispatch,'成品配送',true));
 const totalOf=(items:{kg:V}[])=>count==null?null:items.reduce((n,v)=>n+v.kg!,0);
 const materialKg=totalOf(materials),transportKg=totalOf(legs);
 const total=materialKg==null||transportKg==null||processKg==null?null:materialKg+transportKg+processKg;
 return {target:s.target,materials,legs,outbound:!!s.dispatch,materialKg,transportKg,total,
  intensity:total==null||count==null?null:total/count};
}
export type SupplyResult=NonNullable<ReturnType<typeof calculateSupply>>;
