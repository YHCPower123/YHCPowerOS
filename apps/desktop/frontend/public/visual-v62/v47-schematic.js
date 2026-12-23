import {layers,edgeEnabled,edgeDirection} from './v47-systems-core.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function renderOverviewTopology(model,{mode=model.modes[0].id,selected='',selection=null,types=new Set(Object.keys(layers)),points=null}={}){
 const chosen=selection instanceof Set?selection:new Set(selected?[selected]:[]);
 const xy=new Map(model.nodes.map(n=>[n.id,n.position]));
 const all=model.nodes.map(n=>n.position).concat(...(points?[...points.values()].map(pts=>pts.map(p=>[p[0],p[2]])):[]));
 const xmin=Math.min(...all.map(p=>p[0]))-6,xmax=Math.max(...all.map(p=>p[0]))+6,zmin=Math.min(...all.map(p=>p[1]))-8,zmax=Math.max(...all.map(p=>p[1]))+5;
 const s=Math.min(21,1270/(xmax-xmin),1080/(zmax-zmin)),W=Math.max(510,Math.round((xmax-xmin)*s)),H=Math.max(430,Math.round((zmax-zmin)*s)),cx=W/2-(xmin+xmax)*s/2,cy=H/2-(zmin+zmax)*s/2;
 const put=([x,z])=>[Math.round((cx+x*s)*10)/10,Math.round((cy+z*s)*10)/10];
 const supported=Object.entries(layers).map(([k,v])=>`<marker id="arrow-${k}" viewBox="0 0 9 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L9 4L0 8Z" fill="${v.color}"/></marker>`).join('');
 const lines=model.edges.filter(e=>types.has(e.type)).map(e=>{
  const enabled=edgeEnabled(e,mode),d=edgeDirection(e,mode),powered=['ac','dc'].includes(e.type),on=chosen.has(e.from)||chosen.has(e.to)||!chosen.size;
  const r=points?.get(e.id)?.map(p=>[p[0],p[2]])??[xy.get(e.from),xy.get(e.to)];
  const proj=r.map(put);const marker=enabled&&powered;
  const path=proj.map((p,i)=>(i===0?'M':'L')+p.join(' ')).join(' ');
  const stroke=enabled?layers[e.type].color:'#a2a9ac';
  const dash=e.type==='data'?'5 5':e.type==='integrated'?'9 4 2 4':'';
  let span=[proj[0],proj[1]],best=-1;
  for(let i=1;i<proj.length;i++){
   const a=proj[i-1],b=proj[i],len=Math.hypot(a[0]-b[0],a[1]-b[1]);if(len>best){best=len;span=[a,b];}
  }
  const interp=t=>span[0].map((x,i)=>x+(span[1][i]-x)*t),mid=interp(.5);
  const arrow=d===-1?[interp(.62),interp(.44)]:[interp(.44),interp(.62)];
  const glyph=marker?`<path d="M${arrow[0].join(' ')}L${arrow[1].join(' ')}" fill="none" stroke="transparent" stroke-width="2" marker-end="url(#arrow-${e.type})"/>`:'';

  return `<g data-edge="${e.id}" opacity="${on?1:.22}"><title>${esc([layers[e.type].title,e.kv?e.kv+' kV':'',e.label,enabled?'':'停用'].filter(Boolean).join(' · '))}</title><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${powered?2.6:1.8}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${dash}" />${glyph}${e.kv&&on&&enabled&&powered?`<text x="${mid[0]+4}" y="${mid[1]-4}" font-size="10" fill="#704c3e" paint-order="stroke" stroke="#fff" stroke-width="4">${e.kv} kV</text>`:''}</g>`;
 }).join('');
 const cut=(s,n)=>[...s].reduce((a,c,i)=>(i%n===0?a.push(c):a[a.length-1]+=c,a),[]);
 const devices=model.nodes.map(n=>{
  const [x,y]=put(n.position),chunks=cut(n.label,9).slice(0,3),w=Math.max(58,Math.min(116,Math.max(...chunks.map(q=>[...q].length))*10+16)),h=20+Math.max(1,chunks.length)*12;
  return `<g tabindex="0" role="button" aria-label="${esc(n.label)}" data-node="${n.id}" class="${chosen.has(n.id)?'selected':''}" transform="translate(${x} ${y})"><title>${esc(n.note||n.label)}</title><rect x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" rx="6" fill="#f5fcfc" stroke="#608b96"/><text text-anchor="middle" font-size="10" font-weight="650" fill="#224d58">${chunks.map((t,i)=>`<tspan x="0" y="${-(chunks.length-1)*6+i*12+3.5}">${esc(t)}</tspan>`).join('')}</text></g>`;
 }).join('');
 const bands=model.group==='grid'?[[zmin, -18,'发电侧','#edf4f0'],[-18,35,'输配电侧','#eff4fa'],[35,zmax,'用户侧','#f3f1f8']].map(([a,b,title,col])=>{
  const yy=put([0,a])[1],h=Math.max(0,put([0,b])[1]-yy);
  return `<rect x="0" y="${yy}" width="${W}" height="${h}" fill="${col}"/><text x="15" y="${yy+17}" fill="#52717b" font-size="12">${title}</text>`;
 }).join(''):'';
 return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(model.title)}" viewBox="0 0 ${W} ${H}" font-family="system-ui,Microsoft YaHei,sans-serif"><defs>${supported}</defs>${bands}${lines}${devices}</svg>`;
}

// The wiring view deliberately does NOT project 3D routes. Electrical ranks,
// functional symbols, terminal leads and a separate obstacle-aware 2D router
// make this a teaching single-line drawing, not another equipment-card map.
const powerTypes=new Set(['ac','dc']);
const isPower=e=>powerTypes.has(e.type);
const path2=pts=>pts.map((p,i)=>(i?'L':'M')+p.join(' ')).join(' ');
const near=(a,b)=>Math.abs(a-b)<1e-7;
function tidy2(points){const out=[];for(const p of points){if(out.length&&p.every((v,k)=>near(v,out.at(-1)[k])))continue;while(out.length>1){const a=out.at(-2),b=out.at(-1);if(!((near(a[0],b[0])&&near(b[0],p[0]))||(near(a[1],b[1])&&near(b[1],p[1]))))break;out.pop();}out.push(p);}return out;}
function insideSegment(a,b,r){return near(a[0],b[0])?a[0]>r.left+1e-7&&a[0]<r.right-1e-7&&Math.max(a[1],b[1])>r.top+1e-7&&Math.min(a[1],b[1])<r.bottom-1e-7:a[1]>r.top+1e-7&&a[1]<r.bottom-1e-7&&Math.max(a[0],b[0])>r.left+1e-7&&Math.min(a[0],b[0])<r.right-1e-7;}
function routeWiring(a,b,rects,used,index){
 const start=[a[0]+12,a[1]],end=[b[0]-12,b[1]],clear=8;
 const walls=rects.map(r=>({left:r.left-clear,right:r.right+clear,top:r.top-clear,bottom:r.bottom+clear}));
 const unique=x=>[...new Set(x)].sort((a,b)=>a-b);
 const xs=unique([start[0],end[0],...walls.flatMap(r=>[r.left,r.right]),start[0]+4+index*1.5,end[0]-4-index*1.5]);
 const ys=unique([start[1],end[1],...walls.flatMap(r=>[r.top,r.bottom])]);
 const cols=ys.length,encode=(x,y)=>x*cols+y,point=k=>[xs[Math.floor(k/cols)],ys[k%cols]];
 const first=encode(xs.indexOf(start[0]),ys.indexOf(start[1])),last=encode(xs.indexOf(end[0]),ys.indexOf(end[1]));
 const dist=new Map([[first,0]]),prev=new Map(),open=[[first,0]],checked=new Map();
 const collision=(p,q)=>walls.some(r=>insideSegment(p,q,r));
 const overlap=(a,b,c,d)=>{
  const vertical=near(a[0],b[0]);if(vertical!==near(c[0],d[0])||!near(a[vertical?0:1],c[vertical?0:1]))return 0;
  const k=vertical?1:0;return Math.max(0,Math.min(Math.max(a[k],b[k]),Math.max(c[k],d[k]))-Math.max(Math.min(a[k],b[k]),Math.min(c[k],d[k])));
 };
 while(open.length){open.sort((a,b)=>b[1]-a[1]);const [key,g]=open.pop();if(g!==dist.get(key))continue;if(key===last){const list=[];for(let k=key;k!==undefined;k=prev.get(k))list.push(point(k));return tidy2([a,...list.reverse(),b]);}
  const x=Math.floor(key/cols),y=key%cols,p=point(key);
  for(const [i,j]of[[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){
   if(i<0||j<0||i>=xs.length||j>=ys.length)continue;const next=encode(i,j),q=point(next),link=[key,next].sort((a,b)=>a-b).join(':');
   if(!checked.has(link))checked.set(link,collision(p,q));if(checked.get(link))continue;
   const cost=g+Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1])+used.reduce((sum,[c,d])=>sum+overlap(p,q,c,d)*100,0);
   if(cost>=(dist.get(next)??Infinity)-1e-7)continue;dist.set(next,cost);prev.set(next,key);open.push([next,cost]);
  }
 }
 throw Error('接线图缺少可用走线通道：'+index);
}
function wiringGlyph(n,incident){
 if(['transformer','stepup','stepdown','ehv500','hv220','hv110'].includes(n.kind))return 'transformer';
 if(['thermal','nuclear','hydro','pumped','bio','wind','diesel'].includes(n.kind))return 'generator';
 if(n.kind==='bus')return 'bus';
 if(n.kind==='switch')return 'disconnect';
 if(n.kind==='switchgear')return 'protection';
 if(['inverter','pcs','obc','charge-cabinet','v2g'].includes(n.kind))return 'acdc-converter';
 if(['storage','battery','ev-battery'].includes(n.kind))return incident.every(e=>e.type==='ac')?'ac-storage-system':'battery';
 if(['pv','array'].includes(n.kind))return 'pv-source';
 if(n.kind==='ac-evse')return 'evse-contact';
 if(n.kind==='charger')return incident.some(e=>e.type==='ac')&&incident.some(e=>e.type==='dc')?'acdc-converter':'charging-terminal';
 if(n.kind==='ev')return 'ev-load';
 if(n.kind==='grid')return 'grid-equivalent';
 if(n.kind==='transmission')return 'transmission';
 return 'load';
}
export function layoutOverviewWiring(model,{mode=model.modes[0].id,types=new Set(Object.keys(layers))}={}){
 const allPower=model.edges.filter(isPower),incident=new Set(allPower.flatMap(e=>[e.from,e.to]));
 const nodes=model.nodes.filter(n=>incident.has(n.id)).map(n=>({...n,terminals:[],glyph:wiringGlyph(n,allPower.filter(e=>e.from===n.id||e.to===n.id))}));
 const by=new Map(nodes.map(n=>[n.id,n])),incoming=new Map(nodes.map(n=>[n.id,0])),rank=new Map(nodes.map(n=>[n.id,0]));
 for(const e of allPower)incoming.set(e.to,incoming.get(e.to)+1);
 const queue=nodes.filter(n=>!incoming.get(n.id)).map(n=>n.id);
 for(let i=0;i<queue.length;i++)for(const e of allPower.filter(e=>e.from===queue[i])){rank.set(e.to,Math.max(rank.get(e.to),rank.get(e.from)+1));incoming.set(e.to,incoming.get(e.to)-1);if(!incoming.get(e.to))queue.push(e.to);}
 if(queue.length!==nodes.length)throw Error('当前接线图需要无环功能基准图；双向能力通过运行方向表达');
 const columns=new Map();for(const n of nodes){const r=rank.get(n.id);if(!columns.has(r))columns.set(r,[]);columns.get(r).push(n);}
 for(const col of columns.values())col.sort((a,b)=>a.position[0]-b.position[0]||a.position[1]-b.position[1]||a.id.localeCompare(b.id));
 const colCount=columns.size,rowCount=Math.max(...[...columns.values()].map(col=>col.length));
 const height=Math.max(600,rowCount*156+210,(colCount*190+140)*9/16),width=height*16/9;
 const left=(width-(colCount-1)*190)/2,center=(height-170)/2+70;
 for(const [r,col]of columns)col.forEach((n,i)=>{n.x=left+r*190;n.y=center+(i-(col.length-1)/2)*156;n.bounds={left:n.x-64,right:n.x+64,top:n.y-35,bottom:n.y+92};});
 for(const n of nodes)for(const side of ['in','out']){
  const list=allPower.filter(e=>e[side==='in'?'to':'from']===n.id),sign=side==='in'?-1:1;
  list.forEach((e,i)=>{
   const offset=list.length===1?0:(i-(list.length-1)/2)*Math.min(10,36/(list.length-1));
   const terminal=[n.x+sign*64,n.y+offset],bus=n.glyph==='bus',attachment=[n.x+(bus?0:sign*26),n.y+(bus?offset:0)];
   const lead=bus?[terminal,attachment]:[terminal,[n.x+sign*40,n.y+offset],[n.x+sign*40,n.y],attachment];
   n.terminals.push({edge:e.id,side,points:tidy2(lead),attachment,shared:list.length>1||bus});
  });
 }
 const used=[],edges=allPower.filter(e=>types.has(e.type)).map((e,index)=>{
  const a=by.get(e.from),b=by.get(e.to),pa=a.terminals.find(t=>t.edge===e.id&&t.side==='out').points[0],pb=b.terminals.find(t=>t.edge===e.id&&t.side==='in').points[0];
  const points=routeWiring(pa,pb,nodes.map(n=>n.bounds),used,index);for(let i=1;i<points.length;i++)used.push([points[i-1],points[i]]);
  const enabled=edgeEnabled(e,mode),isolated=!enabled&&mode==='island-stable'&&(a.kind==='switch'||b.kind==='switch');
  return {...e,points,fromTerminal:pa,toTerminal:pb,direction:edgeDirection(e,mode),enabled,isolated};
 });
 return {width,height,nodes,edges,mode,omittedRelations:model.edges.filter(e=>!isPower(e)).length,omittedNodes:model.nodes.length-nodes.length};
}
function functionalSymbol(n,open){
 const fill='fill="#fff"';
 if(n.glyph==='transformer')return '<circle cx="-10" r="16" fill="#fff"/><circle cx="10" r="16" fill="#fff"/>';
 if(n.glyph==='generator')return '<circle r="26" fill="#fff"/><text y="5" text-anchor="middle" fill="#274d60" stroke="none" font-size="16">G</text><path d="M-10 14q5-7 10 0t10 0"/>';
 if(n.glyph==='grid-equivalent')return '<circle r="26" fill="#fff"/><path d="M-17 0q8-15 17 0t17 0"/>';
 if(n.glyph==='bus')return '<path d="M0 -25V25" stroke-width="5"/>';
 if(n.glyph==='disconnect')return `<path d="M-26 0H-13M13 0H26M-13 0L${open?'9 -16':'13 0'}"/><circle cx="-13" r="2.7" ${fill}/><circle cx="13" r="2.7" ${fill}/>`;
 if(n.glyph==='protection')return '<path d="M-26 0H-17M17 0H26"/><rect x="-17" y="-12" width="34" height="24" fill="#fff"/><path d="M-17 0H17M-6 -7L6 7M-6 7L6 -7"/>';
 if(n.glyph==='acdc-converter'){
  const rectifier=['obc','charge-cabinet','v2g','charger'].includes(n.kind);
  return `<rect x="-26" y="-25" width="52" height="50" ${fill}/><path d="M-26 25L26 -25"/><g transform="translate(${rectifier?10:-10} ${rectifier?12:-12})"><path d="M-7 -3H7M-7 3H-3M0 3H4M6 3H7"/></g><g transform="translate(${rectifier?-10:10} ${rectifier?-12:12})"><path d="M-8 0q4-8 8 0t8 0"/></g>`;
 }
 if(n.glyph==='battery')return '<path d="M-26 0H-17M17 0H26M-17 -10V10M-8 -20V20M3 -10V10M12 -20V20"/><path d="M-17 -26H-9M-13 -30V-22M8 -26H16"/>';
 if(n.glyph==='ac-storage-system')return '<rect x="-26" y="-25" width="52" height="50" fill="#fff"/><path d="M-17 -14V4M-10 -8V-2M-3 -14V4M4 -8V-2M-12 15q6-8 12 0t12 0"/>';
 if(n.glyph==='pv-source')return '<rect x="-26" y="-18" width="52" height="36" fill="#fff"/><path d="M-26 0H26M0 -18V18M-24 -32L-14 -22M-19 -22H-14V-27M-8 -32L2 -22M-3 -22H2V-27"/>';
 if(n.glyph==='evse-contact')return '<rect x="-26" y="-22" width="52" height="44" fill="#fff"/><path d="M-26 0H-12M-12 0H12M12 0H26M0 8V15M-6 15H6"/><circle cx="-12" r="2"/><circle cx="12" r="2"/>';
 if(n.glyph==='transmission')return '<path d="M-26 0H26M-8 -6L-14 6M14 -6L8 6"/>';
 if(n.glyph==='charging-terminal')return '<rect x="-26" y="-20" width="52" height="40" fill="#fff"/><path d="M-26 0H-10M10 0H26M-10 -9H10V9H-10ZM-5 -14V-9M5 -14V-9"/>';
 if(n.glyph==='ev-load')return '<rect x="-26" y="-21" width="52" height="42" fill="#fff"/><text y="5" text-anchor="middle" fill="#274d60" stroke="none" font-size="14">EV</text>';
 return '<rect x="-26" y="-16" width="52" height="32" fill="#fff"/><path d="M-18 8L18 -8"/>';
}
function lineSpan(points){let length=-1,result;for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]);if(d>length){length=d;result={a,b,i};}}return result;}
export function renderOverviewWiring(model,{mode=model.modes[0].id,selected='',selection=null,types=new Set(Object.keys(layers)),points=null}={}){
 const layout=layoutOverviewWiring(model,{mode,types}),chosen=selection instanceof Set?selection:new Set(selected?[selected]:[]),prefix='wiring-'+model.id;
 const definitions=[...powerTypes].map(type=>`<marker id="${prefix}-${type}" viewBox="0 0 9 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L9 4L0 8Z" fill="${layers[type].color}"/></marker>`).join('');
 const lines=layout.edges.map(e=>{
  const on=!chosen.size||chosen.has(e.from)||chosen.has(e.to),color=e.enabled?layers[e.type].color:'#9ba7af',span=lineSpan(e.points),mix=t=>span.a.map((v,i)=>v+(span.b[i]-v)*t),mid=mix(.5);
  let d=path2(e.points);
  if(e.isolated){const v=[span.b[0]-span.a[0],span.b[1]-span.a[1]],len=Math.hypot(...v),a=mid.map((p,i)=>p-v[i]/len*7),b=mid.map((p,i)=>p+v[i]/len*7);d=path2([...e.points.slice(0,span.i),a])+' '+path2([b,...e.points.slice(span.i)]);}
  const from=mix(e.direction===-1?.63:.37),to=mix(e.direction===-1?.37:.63);
  const arrow=e.enabled?`<path d="${path2([from,to])}" stroke="transparent" stroke-width="2" fill="none" marker-end="url(#${prefix}-${e.type})"${e.direction===2?` marker-start="url(#${prefix}-${e.type})"`:''}/>`:'';
  const kv=e.kv?` · ${e.kv} kV`:'';
  return `<g data-edge="${esc(e.id)}" data-circuit="${e.type}" data-direction="${e.direction}" data-isolated="${e.isolated?1:0}" opacity="${on?1:.22}"><title>${esc((e.label||layers[e.type].title)+kv+(e.isolated?' · 本模式隔离':e.enabled?'':' · 路径未激活，不等于检修隔离'))}</title><path d="${d}" fill="none" stroke="#fff" stroke-width="7"/><path class="single-line-wire" d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-dasharray="${e.enabled?'':'6 5'}"/>${arrow}${e.isolated?`<path data-isolation-gap="${esc(e.id)}" d="M${mid[0]-4} ${mid[1]-4}l8 8m-8 0l8-8" stroke="#8e6260" fill="none"/>`:''}${e.kv?`<text x="${mid[0]+5}" y="${mid[1]-7}" font-size="10" fill="${color}" paint-order="stroke" stroke="#fff" stroke-width="4">${e.kv} kV</text>`:''}</g>`;
 }).join('');
 const symbols=layout.nodes.map(n=>{
  const incident=model.edges.filter(e=>isPower(e)&&(e.from===n.id||e.to===n.id)),open=n.kind==='switch'&&mode==='island-stable'&&incident.every(e=>!edgeEnabled(e,mode));
  const label=Array.from(n.label),rows=[];for(let i=0;i<label.length&&rows.length<3;i+=11)rows.push(label.slice(i,i+11).join(''));
  const leads=n.terminals.filter(t=>types.has(model.edges.find(e=>e.id===t.edge).type)).map(t=>`<path data-lead="${esc(n.id+':'+t.edge+':'+t.side)}" d="${path2(t.points.map(p=>[p[0]-n.x,p[1]-n.y]))}" fill="none" stroke="#315565" stroke-width="2"/><circle data-terminal="${esc(n.id+':'+t.edge+':'+t.side)}" cx="${t.points[0][0]-n.x}" cy="${t.points[0][1]-n.y}" r="2.5" fill="#fff" stroke="#315565"/>${t.shared?`<circle cx="${n.glyph==='bus'?0:t.side==='in'?-40:40}" cy="${t.points[0][1]-n.y}" r="2.5" fill="#315565"/>`:''}`).join('');
  return `<g data-node="${esc(n.id)}" class="wiring-node ${chosen.has(n.id)?'selected':''}" tabindex="0" role="button" aria-pressed="${chosen.has(n.id)}" aria-label="${esc(n.label)}" transform="translate(${n.x} ${n.y})"><title>${esc(n.note||n.label)}</title><rect x="-66" y="-35" width="132" height="127" fill="#fff" fill-opacity="0" pointer-events="all"/>${chosen.has(n.id)?'<rect x="-61" y="-34" width="122" height="123" rx="7" fill="#dceff7" stroke="#2181aa" stroke-width="2"/>':''}${leads}<g data-functional-glyph="${n.glyph}"${n.kind==='switch'?` data-switch-state="${open?'open':'connected-symbol'}"`:''} fill="none" stroke="#315565" stroke-width="1.8" stroke-linejoin="round">${functionalSymbol(n,open)}</g><text text-anchor="middle" fill="#234b5d" font-size="12">${rows.map((row,i)=>`<tspan x="0" y="${48+i*15}">${esc(row)}</tspan>`).join('')}</text></g>`;
 }).join('');
 return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(model.title)} · 教学单线接线图" viewBox="0 0 ${layout.width} ${layout.height}" font-family="system-ui,Microsoft YaHei,sans-serif"><defs>${definitions}</defs><rect width="100%" height="100%" fill="#f8fbfc"/><text x="28" y="35" font-size="23" fill="#244d60">${esc(model.title)} · 教学单线接线图</text><text x="28" y="60" font-size="12" fill="#587382">功能符号，非标准认证图纸；AC为回路单线，DC为正负极对等值，未展开相序、PE与保护整定。</text>${lines}${symbols}<g data-wiring-notice="non-primary-omitted" fill="#587382" font-size="12"><text x="28" y="${layout.height-49}">仅画一次电力关系；通信 / 综合能源关系另见拓扑图（本页省略 ${layout.omittedRelations} 条非电力关系）。</text><text x="28" y="${layout.height-26}">无实心连接点的交叉不相连。灰虚线仅表示路径未激活；孤网PCC另画断开触点与断口。仅离线教学，不据图施工。</text></g></svg>`;
}
