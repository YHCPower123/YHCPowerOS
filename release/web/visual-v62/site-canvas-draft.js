// Existing editor validation shared with local project receive/readback.
import {validateSite} from './site-workbench-core.js';
import {normalizeShape} from './site-canvas-shapes.js';
export function validGuides(input){if(!Array.isArray(input)||input.length>200)throw Error('参考线格式或数量无效。');const ids=new Set();return input.map(g=>{if(typeof g.id!=='string'||!/^[\w-]{1,80}$/.test(g.id)||ids.has(g.id)||typeof g.name!=='string'||g.name.length>100||!['top','left','right'].includes(g.view)||!Array.isArray(g.a)||!Array.isArray(g.b)||[g.a,g.b].some(p=>p.length!==2||p.some(n=>!Number.isFinite(n)||Math.abs(n)>100000))||!(g.known===null||Number.isFinite(g.known)&&g.known>0))throw Error('参考线记录无效。');ids.add(g.id);const shape=normalizeShape(g.shape??{kind:'line',closed:false,points:[g.a,g.b]});
 if(shape.kind!=='line'||shape.closed)throw Error('参考线不能是闭合区域。');
 return {id:g.id,name:g.name,view:g.view,a:shape.points[0],b:shape.points.at(-1),known:g.known,...(g.shape?{shape}:{})};});}
export function validateCanvasDraft(input){
 if(input?.schema!=='yhc.site.canvas.v1')throw Error('设计草稿版本不受支持。');
 const scene=validateSite(input.scene),guides=validGuides(input.guides);
 if(guides.some(g=>[...scene.buildings,...scene.zones,...scene.devices,...(scene.environment??[])].some(o=>o.id===g.id)))throw Error('参考线编号与场景对象冲突。');
 return {...input,scene,guides};
}
