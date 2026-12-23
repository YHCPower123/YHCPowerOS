/** Strict declarative handover. Remote vision output is treated as untrusted data. */
import * as core from './site-workbench-core.js';
import {normalizeShape} from './site-canvas-shapes.js';
import {BUILDING_STYLES} from './site-kit.js';
const SCHEMA='yhc.site-vision.v1';
const BUILDINGS={factory:'厂房',house:'住宅',office:'办公楼',carport:'停车棚'};
const GROUNDS={grass:'草地',hedge:'绿篱',tree:'树木',road:'路面'};
const fail=msg=>{throw Error(msg);};
const plain=(obj,keys,label)=>{
 if(!obj||Array.isArray(obj)||typeof obj!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(obj)))fail(label+'格式无效。');
 for(const k of Object.keys(obj))if(!keys.includes(k))fail(label+'含不支持的字段：'+k);
 return obj;
};
const word=(v,label,max=120)=>typeof v==='string'&&v.length&&v.length<=max?v:fail(label+'格式无效。');
const range=(v,min,max,label)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fail(label+'超出范围。');
const items=(v,max,label)=>Array.isArray(v)&&v.length<=max?v:fail(label+'数量无效。');
const choice=(v,allowed,label)=>allowed.includes(v)?v:fail(label+'不受支持。');
const notes=v=>items(v??[],40,'待确认项').map(x=>word(x,'待确认项',160));
const numberFields=(obj,keys,label)=>{
 plain(obj,keys,label);return Object.fromEntries(keys.map(k=>[k,range(obj[k],-.0-(k==='x'||k==='z'||k==='offset'?1000:0),1000,label+' '+k)]));
};
function profilePatch(raw){
 const p=plain(raw,['category','style','roof','parapet','stairwell','openings','colors','floors','floorHeight'],'建筑参数');
 const out={category:choice(p.category,Object.keys(BUILDINGS),'建筑类别')};
 if(p.style!==undefined&&choice(p.style,Object.keys(BUILDING_STYLES),'建筑样子')&&BUILDING_STYLES[p.style][0]===out.category)out.style=p.style;
 if(p.roof!==undefined)out.roof=choice(p.roof,['flat','gable','shed'],'屋顶');
 if(p.parapet!==undefined){if(typeof p.parapet!=='boolean')fail('女儿墙参数格式无效。');out.parapet=p.parapet;}
 if(p.stairwell!==undefined){
  if(p.stairwell===null)out.stairwell=null;
  else {const {roof,...values}=plain(p.stairwell,['x','z','w','d','h','roof'],'楼梯井');
   out.stairwell={...numberFields(values,['x','z','w','d','h'],'楼梯井'),...(roof===undefined?{}:{roof:choice(roof,['flat','shed','gable'],'楼梯井屋顶')})};}
 }
 if(p.openings!==undefined)out.openings=items(p.openings,32,'门窗').map(raw=>{
  const o=plain(raw,['kind','face','offset','bottom','w','h'],'门窗');
  return {...numberFields({offset:o.offset,bottom:o.bottom,w:o.w,h:o.h},['offset','bottom','w','h'],'门窗'),kind:choice(o.kind,['door','window'],'门窗类型'),face:choice(o.face,['south','north','east','west'],'门窗朝向')};
 });
 if(p.colors!==undefined){out.colors={};const colors=plain(p.colors,['roof','wall','door','window'],'颜色');
  for(const [k,v]of Object.entries(colors)){if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))fail('建筑颜色须为 #rrggbb。');out.colors[k]=v.toLowerCase();}
 }
 if(p.floors!==undefined){out.floors=range(p.floors,1,100,'层数');if(!Number.isInteger(out.floors))fail('层数须为整数。');}
 if(p.floorHeight!==undefined)out.floorHeight=range(p.floorHeight,.5,30,'层高');
 return out;
}
export function parseSceneVision(value){
 if(typeof value==='string'){
  if(value.length>500000)fail('识别结果超过大小限制。');
  try{value=JSON.parse(value);}catch{fail('识别结果不是有效 JSON。');}
 }
 const doc=plain(value,['schema','scale','orientation','assets','unknowns'],'识别结果');
 if(doc.schema!==SCHEMA||doc.scale!=='approximate')fail('识别格式或比例标记不受支持。');
 const orientation=choice(doc.orientation??'unknown',['unknown','approximate'],'参考朝向');
 const ids=new Set(),assets=items(doc.assets,80,'识别对象').map(raw=>{
  plain(raw,['id','kind','name','points','closed','height','profile','confidence','unknowns'],'识别对象');
  const id=word(raw.id,'识别对象编号',60);
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)||ids.has(id))fail('识别对象编号无效或重复。');ids.add(id);
  const kind=choice(raw.kind,['building',...Object.keys(GROUNDS)],'识别对象类型');
  if(raw.closed!==undefined&&typeof raw.closed!=='boolean')fail('轮廓闭合标记无效。');
  if(kind==='building'&&raw.closed===false)fail('建筑轮廓必须闭合。');
  const shape=normalizeShape({kind:'line',closed:raw.closed!==false,points:items(raw.points,64,'轮廓顶点')});
  const a={id,kind,shape,confidence:raw.confidence==null?null:range(raw.confidence,0,1,'置信度'),unknowns:notes(raw.unknowns)};
  if(kind==='building'){
   if(!raw.profile)fail('建筑缺少类别和模板参数。');
   a.profile=profilePatch(raw.profile);a.height=raw.height==null?null:range(raw.height,.3,300,'檐高');
   a.name=raw.name===undefined?BUILDING_STYLES[a.profile.style]?.[1]??BUILDINGS[a.profile.category]:word(raw.name,'对象名称');
  }else{
   if(raw.profile!==undefined||raw.height!==undefined)fail('地面对象含不支持的建筑参数。');
   a.name=raw.name===undefined?GROUNDS[kind]:word(raw.name,'对象名称');
  }
  return a;
 });
 if(!assets.length)fail('识别结果没有可建模的对象。');
 return {schema:SCHEMA,scale:'approximate',orientation,assets,unknowns:notes(doc.unknowns)};
}
/** Height that a building of this kind usually has; the person corrects it afterwards. */
function usualHeight({category,style,floors}){
 const [storey,usual]={mall:[4.4,3],school:[3.6,4],apartment:[3,6],tower:[3.8,16],warehouse:[9,1],powerRoom:[4.2,1]}[style]??{office:[3.6,3],house:[3,2],carport:[3.5,1]}[category]??[8,1];
 return category==='factory'||category==='carport'?storey:Math.round(storey*(floors??usual)*10)/10;
}
export function sceneVisionToken(scene){return {id:scene?.id,revision:scene?.revision};}
export function appendSceneVision(current,parsed,token){
 if(!current||!token||current.id!==token.id||current.revision!==token.revision)fail('当前草稿已变化，请重新预览识别结果。');
 const scene=structuredClone(current),ids=new Set([...scene.buildings,...scene.zones,...scene.devices,...(scene.environment??[])].map(x=>x.id));
 function nextId(seed){const base='vision-'+seed;let id=base,n=2;while(ids.has(id))id=base+'-'+n++;ids.add(id);return id;}
 const warnings=['待确认：识别结果的尺寸和位置为示意，不是实测数据。'];
 if(parsed.orientation!=='approximate')warnings.push('待确认：没有可核验的北向依据。');
 warnings.push(...parsed.unknowns.map(v=>'待确认：'+v));
 for(const a of parsed.assets){
  if(a.confidence==null||a.confidence<.7)warnings.push('待确认：'+a.name+'识别把握不足，请核对轮廓和类别。');
  warnings.push(...a.unknowns.map(v=>'待确认：'+a.name+' · '+v));
  const id=nextId(a.id);
  if(a.kind==='building'){
   const fallback=a.profile.floors&&a.profile.floorHeight?a.profile.floors*a.profile.floorHeight:usualHeight(a.profile);
   let b=core.buildingFromShape({id,name:a.name,type:a.profile.roof??'flat',h:a.height??fallback,referenceEstimate:true},a.shape);
   b=core.updateBuildingProfile(b,{...a.profile,h:b.h,...(a.profile.floors?{}:['office','house'].includes(a.profile.category)?{floors:Math.max(1,Math.round(b.h/3.4))}:{})});
   // Provider estimates are never promoted to survey truth or recalibrate the existing project.
   if(a.height!=null)b={...b,h:a.height};
   if(a.height==null)warnings.push('待确认：'+a.name+'未识别出檐高，使用示意高度。');
   scene.buildings.push(b);
  }else{
   (scene.environment??=[]).push(core.environmentFromShape({id,name:a.name,kind:a.kind,referenceEstimate:true},a.shape));
  }
 }
 return {scene:core.validateSite(scene),warnings:[...new Set(warnings)]};
}
export {SCHEMA as SCENE_VISION_SCHEMA};
