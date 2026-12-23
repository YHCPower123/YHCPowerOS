// Local demonstration scenarios only. No avoided-emissions credit or official factor data.
export const carriers={
 power:{name:'电力',unit:'kWh',factor:.5},
 gas:{name:'天然气',unit:'Nm³',factor:2},
 diesel:{name:'柴油',unit:'L',factor:2.6},
 heat:{name:'外购热力',unit:'GJ',factor:65}
};
export const treatments={
 recycle:{name:'材料再生',factor:.32,color:'#44dab9'},
 reuse:{name:'翻新再用',factor:.12,color:'#7ebaff'},
 burn:{name:'焚烧处理',factor:1.1,color:'#ffab68'},
 landfill:{name:'填埋处置',factor:.08,color:'#bf9aff'}
};
export type Energy={name:string;kind:keyof typeof carriers;annual:number;factor:number};
export type EndPath={kind:keyof typeof treatments;share:number;factor:number};
export type Life={years:number;target:number;energy:Energy[];mass:number;paths:EndPath[]};
export function energyItem(name='',annual=0,kind:Energy['kind']='power'):Energy{
 return {name,annual,kind,factor:carriers[kind].factor};
}
export function treatment(kind:EndPath['kind'],share:number):EndPath{
 return {kind,share,factor:treatments[kind].factor};
}
export function lifeExample(i:0|1|2):Life{
 if(i===0)return {years:8,target:.35,energy:[energyItem('维护清洗',.018)],mass:.098,
  paths:[treatment('recycle',85),treatment('reuse',15)]};
 if(i===1)return {years:5,target:.22,energy:[],mass:.043,
  paths:[treatment('recycle',35),treatment('burn',65)]};
 return {years:3,target:.8,energy:[energyItem('洗涤',.09),energyItem('烘干',.003,'gas')],mass:.16,
  paths:[treatment('reuse',20),treatment('recycle',55),treatment('burn',25)]};
}
const positive=(n:number)=>Number.isFinite(n)&&n>0&&n<=1e6;
const nonnegative=(n:number)=>Number.isFinite(n)&&n>=0&&n<=1e6;
export function lifeError(l:Life|undefined){
 if(l===undefined)return '';
 if(!l||!positive(l.years))return '请填写正数使用寿命（年）';
 if(!positive(l.target))return '请填写正数全生命周期目标';
 if(!Array.isArray(l.energy))return '请明确使用能耗或不耗能';
 const names=new Set<string>();
 for(const v of l.energy){
  const key=typeof v?.name==='string'?v.name.normalize('NFKC').trim().toUpperCase():'';
  if(!key||key.length>40||names.has(key))return '使用能耗项目名称不能为空或重复';
  names.add(key);
  if(!Object.hasOwn(carriers,v.kind)||!positive(v.annual))return v.name+' 请填写正数年能耗，无能耗请移除此项';
  if(!nonnegative(v.factor))return v.name+' 请填写非负使用排放因子';
 }
 if(!positive(l.mass))return '请填写每单位产品的报废重量';
 if(!Array.isArray(l.paths)||!l.paths.length)return '至少选择一种报废处理方式';
 const routes=new Set<string>();
 let sum=0;
 for(const p of l.paths){
  if(!p||!Object.hasOwn(treatments,p.kind)||routes.has(p.kind))return '请勿重复选择同一种报废回收方式';
  if(!positive(p.share)||p.share>100)return '处置比例应大于 0，合计为 100%';
  if(!nonnegative(p.factor))return '报废处理因子须为非负数，不能直接抵扣再生收益';
  routes.add(p.kind);sum+=p.share;
 }
 return Math.abs(100-sum)>1e-8?'报废回收比例合计必须为 100%':'';
}
type V=number|null;
// All downstream estimates refer to this cohort of finished goods, never to the park ledger.
// Energy repeats over the service life. End mass enters the selected treatment mix once.
export function calculateLife(l:Life|undefined,quantity:V,prior:V){
 if(l===undefined)return null;
 const n=quantity!=null&&quantity>0?quantity:null;
 const scale=(x:number)=>n==null?null:n*x;
 const energy=l.energy.map(v=>{
  const unitAmount=v.annual*l.years,perUnit=unitAmount*v.factor;
  return {...v,carrier:carriers[v.kind].name,unit:carriers[v.kind].unit,
   unitAmount,perUnit,amount:scale(unitAmount),kg:scale(perUnit)};
 });
 const paths=l.paths.map(p=>{
  const massPerUnit=l.mass*p.share/100,perUnit=massPerUnit*p.factor;
  return {...p,label:treatments[p.kind].name,color:treatments[p.kind].color,
   massPerUnit,perUnit,mass:scale(massPerUnit),kg:scale(perUnit)};
 });
 const usePerUnit=energy.reduce((s,i)=>s+i.perUnit,0),endPerUnit=paths.reduce((s,i)=>s+i.perUnit,0);
 const useKg=scale(usePerUnit),endKg=scale(endPerUnit);
 const total=prior==null||useKg==null||endKg==null?null:prior+useKg+endKg;
 return {years:l.years,target:l.target,mass:l.mass,batchMass:scale(l.mass),energy,paths,
  usePerUnit,endPerUnit,useKg,endKg,total,intensity:total==null||n==null?null:total/n};
}
export type LifeResult=NonNullable<ReturnType<typeof calculateLife>>;
