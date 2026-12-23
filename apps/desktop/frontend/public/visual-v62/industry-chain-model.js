import {chainCatalog} from './chain-catalog.js';
const by=new Map(chainCatalog.map(n=>[n.id,n]));
const main=['quartz-feedstock','purification','siemens-deposition','polysilicon','furnace','ingot','wafer-saw','wafer','wafer-wet-bench','cell','stringer','assembly','laminator','module-finishing-station','tester','module'];
export function buildIndustryFlow(variant='backsheet'){
 if(!['backsheet','double-glass'].includes(variant))throw Error('Unknown rear layer');
 const nodes=main.map((id,i)=>({id,title:by.get(id)?.name||'冶炼 / 原料制备 / 提纯',asset:by.get(id)?.url||null,x:(i<8?i:15-i)*6,z:Math.floor(i/8)*12,kind:by.has(id)?'asset':'boundary'}));
 for(const [i,id]of ['glass','film',variant==='backsheet'?'backsheet':'rear-glass'].entries())nodes.push({id,title:id==='rear-glass'?'后玻璃（双玻可选）':by.get(id).name,asset:id==='rear-glass'?by.get('glass').url:by.get(id).url,x:18+i*6,z:6,kind:'material'});
 const edges=main.slice(1).map((id,i)=>({from:main[i],to:id,type:['furnace','wafer-saw','wafer-wet-bench','stringer','laminator','module-finishing-station','tester','purification','siemens-deposition'].includes(id)?'process':'material'}));
 for(const id of ['glass','film',variant==='backsheet'?'backsheet':'rear-glass'])edges.push({from:id,to:'assembly',type:'material'});
 return {variant,nodes,edges};
}
export function detailFor(id,variant='backsheet'){
 const n=buildIndustryFlow(variant).nodes.find(n=>n.id===id);if(!n)return null;
 const original=by.get(id==='rear-glass'?'glass':id);
 return {...n,href:original?'chain.html?asset='+original.id:null,note:id==='assembly'&&variant==='double-glass'?'本页将原叠层背板替换为后玻璃教学外观。单体详情仍是历史单玻模型；仅用于认识层次，不是双玻产品认证、结构设计或配方。':id==='purification'?'代表性三维工序站，不是完整提纯设备。上游还包括冶炼、化学原料制备和提纯，不能将石英直接送进沉积反应器。':id==='rear-glass'?'复用玻璃外观表达后玻璃；与背板互斥。真实双玻产品的玻璃、胶膜、厚度及工艺须按厂家资料选择。':id==='film'?'通用胶膜几何用于说明 EVA / POE 等封装材料，不据外观指定配方、认证或工艺。':original?.summary,knowledge:original?.knowledge};
}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function applyRearLayer(object,variant){
 if(variant!=='double-glass')return;
 object.traverse(o=>{if(o.isMesh&&/^Backsheet/i.test(o.name)){o.material=o.material.clone();o.material.color.set('#c3e2e8');o.material.transparent=true;o.material.opacity=.48;o.material.roughness=.24;o.material.depthWrite=false;o.userData.rearLayer='glass';o.userData.ownedMaterial=true;}});
}
export function topologyLayout(f){
 const pos=new Map(f.nodes.map(n=>[n.id,{x:n.kind==='material'?500+(n.x-18)/6*200:95+n.x/6*150,y:n.kind==='material'?345:n.z===0?135:570}]));
 const routes=f.edges.map(e=>{const a=pos.get(e.from),b=pos.get(e.to),aux=f.nodes.find(n=>n.id===e.from).kind==='material';let points;
 if(aux){const i=['glass','film','backsheet','rear-glass'].indexOf(e.from),offset=(Math.min(i,2)-1)*20,lane=440+Math.min(i,2)*28;points=[[a.x,a.y+27],[a.x,lane],[b.x+offset,lane],[b.x+offset,b.y-27]];}
 else if(a.y!==b.y)points=[[a.x,a.y+27],[a.x,b.y-27]];
 else{const sign=Math.sign(b.x-a.x);points=[[a.x+sign*64,a.y],[b.x-sign*64,b.y]];}
 return {...e,points};});return {pos,routes};
}
export function renderProcessTopology(f){
 const {pos,routes}=topologyLayout(f);
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" role="img" aria-label="光伏物料与工序拓扑"><defs><marker id="material-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7Z" fill="#327f9e"/></marker><marker id="process-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7Z" fill="#b47734"/></marker></defs><rect width="1280" height="720" fill="#f4f8fa"/><text x="30" y="35" font-size="20">物料与工序关系 · 非电气接线 · 可点击查看</text><text x="30" y="65" font-size="14">蓝色实线：材料流转 / 辅材汇入　橙色虚线：进入加工工序</text>${routes.map(e=>`<path d="${e.points.map((p,i)=>(i?'L':'M')+' '+p.join(' ')).join(' ')}" fill="none" stroke="${e.type==='process'?'#b47734':'#327f9e'}" stroke-width="2" marker-end="url(#${e.type}-arrow)" ${e.type==='process'?'stroke-dasharray="6 4"':''}/>`).join('')}${f.nodes.map((n,i)=>{const p=pos.get(n.id);return `<g data-stage="${n.id}" tabindex="0" role="button" aria-label="${esc(n.title)}" transform="translate(${p.x} ${p.y})" style="cursor:pointer"><rect x="-64" y="-27" width="128" height="54" rx="8" fill="${n.kind==='boundary'?'#fff1d9':'white'}" stroke="#608b9e"/><text y="-39" text-anchor="middle" font-size="12">${i<16?String(i+1).padStart(2,'0'):'辅材'}</text><text text-anchor="middle" font-size="12">${esc(n.title.slice(0,10))}</text><text y="17" text-anchor="middle" font-size="10">${esc(n.title.slice(10))}</text></g>`}).join('')}<text x="30" y="680" font-size="14">材料与设备交替排列仅为教学；省略部分中间工序与检验，不代表生产配方或设备管线。</text></svg>`;
}
