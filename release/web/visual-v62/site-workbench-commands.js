// Local draft command parser, not an LLM endpoint or production parameter writer.
// UI must obtain explicit preview confirmation before calling commitSitePreview.
const previews=new WeakMap();
const fields=Object.freeze({building:{x:[-100000,100000],z:[-100000,100000],w:[.1,10000],d:[.1,10000],h:[.1,300],yaw:[-360,360],slope:[0,75],floors:[1,100]},device:{x:[-100000,100000],z:[-100000,100000]},zone:{roofSide:['north','south','all'],x:[-100000,100000],z:[-100000,100000],w:[.1,10000],d:[.1,10000]}});
const listNames={building:'buildings',device:'devices',zone:'zones'};
function checkScene(s){if(!s||s.schema!=='yhc.site.v1'||typeof s.id!=='string'||!Number.isSafeInteger(s.revision)||s.revision<0||!['buildings','devices','zones','links'].every(k=>Array.isArray(s[k])))throw Error('场景格式或 revision 非法');}
const copy=x=>structuredClone(x);
function target(s,type,id){const matches=s[listNames[type]].filter(o=>o.id===id);if(matches.length!==1)throw Error('对象不存在或编号重复：'+id);return matches[0];}
function setOperation(type,id,field,value){return{op:'set',target:type,id,field,value};}
function resolve(s,type,name){const matches=s[listNames[type]].filter(o=>o.id===name||o.name===name);return matches.length===1?matches[0]:null;}
const number='([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))';
export function parseSiteCommand(text,scene){
 checkScene(scene);const unresolved=message=>({operations:[],unresolved:message});
 if(typeof text!=='string'||!text.trim()||text.length>500)return unresolved('请输入一条明确、简短的场景修改指令。');
 const t=text.trim().replace(/[。！!]+$/,'');let m;
 m=t.match(/^(?:(.+?))?(?:北坡不排板|北坡不铺光伏|排除北坡光伏|仅南坡铺光伏|只排南坡|南坡只排)$/);
 if(m){
  const pv=scene.zones.filter(z=>['pv','pv-zone','solar'].includes(z.kind)&&typeof z.buildingId==='string');
  const name=m[1]?.trim();let candidates=pv;
  if(name){
   const buildings=scene.buildings.filter(b=>b.id===name||b.name===name),zones=pv.filter(z=>z.id===name||z.name===name);
   if(buildings.length>1||zones.length>1||(buildings.length&&zones.length))return unresolved('名称对应多个建筑或区域，请使用唯一编号。');
   candidates=buildings.length?pv.filter(z=>z.buildingId===buildings[0].id):zones;
  }
  if(candidates.length!==1)return unresolved('请指定唯一建筑或屋顶光伏区域，不能猜测要排除哪个北坡。');
  const z=candidates[0];if(scene.buildings.filter(b=>b.id===z.buildingId).length!==1)return unresolved('区域的建筑关联无效，请先确认对应建筑。');
  if(z.roofSide==='north')return unresolved('这是独立北坡区域；排除北坡不能自动改成南坡新增容量。请明确删除/停用该区域，或提供已有兼容南坡区域。');
  if(z.roofSide==='south')return unresolved('该区域已限定南坡，不需要修改。');
  if(z.roofSide!=='all')return unresolved('该区域尚未明确可用坡向，请先确认。');
  return{operations:[setOperation('zone',z.id,'roofSide','south')],explanation:'只将该屋顶区域从全部坡向限制到南坡，不新增区域或容量；需预览后确认。'};
 }
 m=t.match(new RegExp('^(?:将|把)?(.+?)(?:加高|增高|高度增加)\\s*'+number+'\\s*(?:米|m)$'));
 if(m){const b=resolve(scene,'building',m[1].trim());if(!b)return unresolved('请用唯一建筑名称或编号指定要加高的建筑。');if(!Number.isFinite(b.h))return unresolved('该建筑缺少有效原高度。');if(Number(m[2])<=0)return unresolved('增加高度需为正数，请明确增加多少米。');return{operations:[setOperation('building',b.id,'h',b.h+Number(m[2]))]};}
 m=t.match(new RegExp('^(?:将|把)?(.+?)(?:高度改为|高度设为)\\s*'+number+'\\s*(?:米|m)$'));
 if(m){const b=resolve(scene,'building',m[1].trim());return b?{operations:[setOperation('building',b.id,'h',Number(m[2]))]}:unresolved('请指定唯一建筑名称或编号。');}
 m=t.match(new RegExp('^(?:将|把)?(.+?)(?:移动到|移到|位置改为)\\s*x\\s*[=:：]?\\s*'+number+'\\s*[,，;； ]*z\\s*[=:：]?\\s*'+number+'$', 'i'));
 if(m){const d=resolve(scene,'device',m[1].trim());return d?{operations:[setOperation('device',d.id,'x',Number(m[2])),setOperation('device',d.id,'z',Number(m[3]))]}:unresolved('请指定唯一设备或并网点名称/编号。');}
 m=t.match(new RegExp('^(?:将|把)?(.+?)(?:移动到|移到)(.+?)东侧\\s*'+number+'\\s*(?:米|m)$'));
 if(m){const d=resolve(scene,'device',m[1].trim()),b=resolve(scene,'building',m[2].trim());if(!d||!b)return unresolved('请同时指定唯一设备和参考建筑。');if(![b.x,b.z,b.w,b.d,b.yaw??0].every(Number.isFinite)||Number(m[3])<0)return unresolved('参考建筑尺寸/角度或距离无效。');
  const yaw=(b.yaw??0)*Math.PI/180,extent=(Math.abs(Math.cos(yaw))*b.w+Math.abs(Math.sin(yaw))*b.d)/2;
  return{operations:[setOperation('device',d.id,'x',b.x+extent+Number(m[3])),setOperation('device',d.id,'z',b.z)],explanation:'按东=+X，设备中心放在建筑旋转包络东侧指定距离，南北位置对齐建筑中心；不是设备外廓净距。'};
 }
 return unresolved('未能确定唯一修改。请写明对象和数值，例如“厂房加高2米”“储能柜移动到 x=12 z=-3”；不猜测合适位置，不执行脚本或改动测算参数。');
}
export function previewSiteOperations(scene,operations){
 checkScene(scene);if(!Array.isArray(operations)||operations.length<1||operations.length>100)throw Error('预览需要 1–100 项明确操作');
 const next=copy(scene),changes=[];
 for(const o of operations){
  if(!o||typeof o!=='object'||Object.keys(o).some(k=>!['op','target','id','field','value'].includes(k))||o.op!=='set'||!Object.hasOwn(fields,o.target)||!Object.hasOwn(fields[o.target],o.field)||typeof o.id!=='string')throw Error('不支持的操作或字段，只允许白名单场景几何修改');
  const item=target(next,o.target,o.id);
  if(o.target==='zone'&&o.field==='roofSide'){
   if(!['north','south','all'].includes(o.value))throw Error('坡向仅允许 north / south / all');
   if(!['pv','pv-zone','solar'].includes(item.kind)||typeof item.buildingId!=='string'||next.buildings.filter(b=>b.id===item.buildingId).length!==1)throw Error('坡向仅允许关联唯一建筑的屋顶光伏区域');
  }else{
   const [min,max]=fields[o.target][o.field];if(typeof o.value!=='number'||!Number.isFinite(o.value))throw Error('非法数值');if(o.value<min||o.value>max||(o.field==='floors'&&!Number.isInteger(o.value)))throw Error('几何数值超出允许范围');
  }
  const before=item[o.field];if(before===o.value)continue;
  item[o.field]=o.value;changes.push({target:o.target,id:o.id,name:item.name??o.id,field:o.field,before,after:o.value});
 }
 if(!changes.length)throw Error('没有实际变化，无需提交');
 const preview={scene:next,operations:copy(operations),changes,diff:changes.map(c=>`${c.name}.${c.field}: ${c.before??'未设置'} → ${c.after}`),sceneId:scene.id,baseRevision:scene.revision,warning:scene.calibration?.confirmed?'仅修改场景草稿，不更新生产项目或测算参数。':'尺寸尚未标定确认；本次仅为场景草稿几何预览，不是实测结果。'};
 previews.set(preview,{base:JSON.stringify(scene),shown:JSON.stringify(preview),scene:copy(next)});return preview;
}
export function commitSitePreview(current,preview){
 checkScene(current);const record=previews.get(preview);if(!record)throw Error('未知或已提交预览，请重新生成并明确确认');
 if(current.id!==preview.sceneId||current.revision!==preview.baseRevision||JSON.stringify(current)!==record.base)throw Error('场景版本 revision 或内容已变化，请重新预览');
 if(JSON.stringify(preview)!==record.shown)throw Error('预览已被篡改，请重新预览');
 if(!Number.isSafeInteger(current.revision+1))throw Error('revision 超出安全范围');
 const next=copy(record.scene);next.revision=current.revision+1;previews.delete(preview);return next;
}
