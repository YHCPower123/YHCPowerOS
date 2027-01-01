/** Building appearance draft metadata. Dimensions are metres in the building's local frame. */
import {BUILDING_STYLES} from './site-kit.js';
const categories=new Set(['factory','house','office','carport']);
const roofs=new Set(['flat','gable','shed']);
const faces=new Set(['north','south','east','west']);
const finishes={
 factory:{roof:'#748c96',wall:'#d6dbda',door:'#4c6571',window:'#59798b'},
 house:{roof:'#9c5b49',wall:'#e5d8c2',door:'#765647',window:'#7893a0'},
 office:{roof:'#7c8a9d',wall:'#c9d8e0',door:'#566478',window:'#51738e'},
 carport:{roof:'#60819c',wall:'#bfc8ce',door:'#4c6571',window:'#59798b'}
};
const fail=message=>{throw Error(message);};
const numeric=(n,label,lo,hi)=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi?n:fail(label+'超出合理范围。');
function count(n){const v=numeric(n,'楼层数',1,200);if(!Number.isInteger(v))fail('楼层数须为整数。');return v;}
const object=(input,name)=>input&&typeof input==='object'&&!Array.isArray(input)?input:fail(name+'无效。');
const rounded=n=>Math.round(n*1e8)/1e8;
export const legacyCategory=b=>b?.type==='office'?'office':b?.type==='carport'?'carport':'factory';
export const buildingRoof=b=>b?.profile?.roof??(b?.type==='gable'?'gable':b?.type==='shed'||b?.type==='carport'?'shed':'flat');
export function makeBuildingProfile(category,legacyBuilding){
 if(!categories.has(category))fail('建筑类别不支持。');
 const b=legacyBuilding;
 const floors=count(b?.profile?.floors??b?.floors??(category==='office'?3:category==='house'?2:1));
 const h=b?.h??(category==='factory'?6:category==='house'?6.2:category==='office'?9.6:3.5);
 return {version:1,category,roof:b?buildingRoof(b):category==='house'?'gable':category==='carport'?'shed':'flat',
   parapet:b?['office','flat'].includes(b.type):category==='office',stairwell:null,openings:[],
   colors:{...finishes[category]},floors,floorHeight:h/floors};
}
/** Suggested template joinery, not site observations; all four facades are represented. */
export function defaultBuildingOpenings(b,p){
 if(p.category==='carport'||Math.min(b.w,b.d,b.h)<.21)return [];
 const out=[], depth={south:b.w,north:b.w,east:b.d,west:b.d};
 const story=b.h/Math.max(1,p.floors), doorW=Math.min(p.category==='factory'?2.6:1.15,b.w*.24), doorH=Math.min(p.category==='factory'?2.7:2.05,story*.70);
 if(doorW>=.05&&doorH>=.05)out.push({kind:'door',face:'south',offset:0,bottom:0,w:doorW,h:doorH});
 for(const face of faces){
  const span=depth[face],w=Math.min(1.45,span*.19),h=Math.min(1.14,story*.27);
  if(w<.05||h<.05)continue;
  for(let floor=0;floor<Math.min(5,p.floors);floor++)out.push({kind:'window',face,offset:face==='south'?span*.29:0,bottom:floor*story+story*.49,w,h});
 }
 return out;
}
export function moveRoofStairwell(b,[dx,dz]){
 const s=b.profile?.stairwell;if(!s)return null;
 const r=(b.yaw??0)*Math.PI/180,c=Math.cos(r),q=Math.sin(r);
 return {...s,x:rounded(s.x+dx*c-dz*q),z:rounded(s.z+dx*q+dz*c)};
}
export function normalizeBuildingProfile(raw,h){
 const p=object(raw,'建筑参数');if(p.version!==undefined&&p.version!==1)fail('建筑参数版本不支持。');
 if(!categories.has(p.category))fail('建筑类别不支持。');
 if(!roofs.has(p.roof))fail('屋顶形式不支持。');
 if(typeof p.parapet!=='boolean')fail('女儿墙设置无效。');
 const floorHeight=numeric(p.floorHeight,'层高',.000001,10000),floors=count(p.floors);
 const colors={},rawColors=object(p.colors,'建筑颜色');
 for(const key of Object.keys(finishes[p.category])){
  const color=rawColors[key]??finishes[p.category][key];
  if(typeof color!=='string'||!/^#[\da-f]{6}$/i.test(color))fail('建筑颜色须为 #RRGGBB。');
  colors[key]=color.toLowerCase();
 }
 const style=p.style!==undefined&&BUILDING_STYLES[p.style]?.[0]===p.category?p.style:undefined;
 if(p.ownOpenings!==undefined&&typeof p.ownOpenings!=='boolean')fail('门窗设置无效。');
 if(p.openingsInitialized!==undefined&&typeof p.openingsInitialized!=='boolean')fail('门窗初始化状态无效。');
 if(!Array.isArray(p.openings)||p.openings.length>64)fail('门窗列表无效或过多。');
 const openings=Array.from(p.openings,entry=>{
  const o=object(entry,'门窗');
  if(!['door','window'].includes(o.kind)||!faces.has(o.face))fail('门窗类型或朝向无效。');
  return {kind:o.kind,face:o.face,offset:numeric(o.offset,'门窗水平位置',-10000,10000),
   bottom:numeric(o.bottom,'门窗底边高度',0,10000),w:numeric(o.w,'门窗宽度',.05,10000),h:numeric(o.h,'门窗高度',.05,10000)};
 });
 let stairwell=null;
 if(p.stairwell!==null){
  const s=object(p.stairwell,'楼梯间');
  stairwell={x:numeric(s.x,'楼梯间 X 位置',-10000,10000),z:numeric(s.z,'楼梯间 Z 位置',-10000,10000),
   w:numeric(s.w,'楼梯间长',.05,10000),d:numeric(s.d,'楼梯间宽',.05,10000),h:numeric(s.h,'楼梯间高',.05,10000)};
  if(s.roof!==undefined){if(!roofs.has(s.roof))fail('楼梯井屋顶形式不支持。');stairwell.roof=s.roof;}
 }
 // The separately recorded eave height stays authoritative on imported/direct edits.
 return {version:1,category:p.category,...(style?{style}:{}),...(p.ownOpenings===true?{ownOpenings:true}:{}),roof:p.roof,parapet:p.parapet,...(p.parapetHeight!==undefined?{parapetHeight:numeric(p.parapetHeight,'女儿墙高度',.1,5)}:{}),stairwell,openings,...(p.openingsInitialized===true?{openingsInitialized:true}:{}),colors,floors,
  floorHeight:Number.isFinite(h)?h/floors:floorHeight};
}
export const typeForProfile=p=>p.category==='carport'?'carport':p.category==='office'&&p.roof==='flat'?'office':p.roof;
export function updateBuildingProfile(building,changes={}){
 const b=object(building,'建筑'),patch=object(changes,'建筑修改');
 const category=patch.category??b.profile?.category??legacyCategory(b);
 const baseline=b.profile??makeBuildingProfile(category,b);
 const p=normalizeBuildingProfile({...baseline,...patch,colors:{...baseline.colors,...patch.colors}});
 const storyEdit=Object.hasOwn(patch,'floors')||Object.hasOwn(patch,'floorHeight');
 const h=Object.hasOwn(patch,'h')?numeric(patch.h,'檐高',.000001,10000):storyEdit?rounded(p.floors*p.floorHeight):b.h??rounded(p.floors*p.floorHeight);
 numeric(h,'檐高',.000001,10000);
 const type=b.type==='freeform'&&!b.shape?'freeform':typeForProfile(p);
 const slope=p.roof==='flat'?0:buildingRoof(b)==='flat'||!b.slope?15:b.slope;
 return {...b,type,h,slope,floors:p.floors,profile:{...p,floorHeight:h/p.floors}};
}
