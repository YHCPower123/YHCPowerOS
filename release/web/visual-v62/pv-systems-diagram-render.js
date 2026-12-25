/** V39 teaching vector diagrams. One terminal table drives glyph leads and external wires.
 * Symbols are functional illustrations, not certified IEC/GB drawings or manufacturer terminals.
 * The graph has single-line electrical families, not phase-resolved conductors or PE data.
 */
const family={dc:{label:'DC ±',color:'#b27630'},lv1:{label:'1~ LV',color:'#287799'},lv3:{label:'3~ LV',color:'#287799'},mv3:{label:'3~ MV',color:'#7956a3'},hv3:{label:'3~ HV',color:'#b2523a'}};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const path=pts=>pts.map((p,i)=>(i?'L':'M')+p[0]+' '+p[1]).join(' ');
const junctionKinds=new Set(['bus','combiner','junction']);
const sideSpread=(i,count)=>count===1?0:(i-(count-1)/2)*14;
function attachment(node,side,y,mode){
 const {kind,presentation}=node;
 if(mode==='topology')return [side==='in'?-30:30,y];
 if(junctionKinds.has(kind))return [0,y];
 if(presentation==='metering-interval')return [(side==='in'?-17:17),0];
 const ext={battery:23,pcs:27,ess:25,inverter:27,array:26,transformer:24,station:24,meter:19,grid:19,isolator:12,switchgear:17,load:23};
 const radius=ext[kind]??24;
 return [(side==='in'?-1:1)*radius,y];
}
export function layoutSystemDiagram(model,mode){
 if(!['wiring','topology'].includes(mode))throw Error('视图无效');
 const selected=model.nodes.filter(n=>mode==='topology'||n.kind!=='building'),groups=new Map();
 for(const n of selected){if(!Number.isFinite(n.rank))throw Error('图谱节点缺少编译层级');if(!groups.has(n.rank))groups.set(n.rank,[]);groups.get(n.rank).push(n)}
 const cols=Math.max(0,...groups.keys())+1,maxRows=Math.max(1,...[...groups.values()].map(g=>g.length));
 const width=Math.max(1280,cols*166+80,(maxRows*145+210)*16/9),height=width*9/16;
 const nodes=[];
 for(const [rank,list] of groups){list.forEach((source,index)=>{
  const incoming=model.edges.filter(e=>e.to===source.id),outgoing=model.edges.filter(e=>e.from===source.id);
  const node={...source,x:100+rank*166,y:125+(height-225)/2+(index-(list.length-1)/2)*145,terminals:[],symbolMode:mode==='wiring'&&junctionKinds.has(source.kind)?'junction':'inline'};
  let tap=0;const count=incoming.length+outgoing.length;
  for(const [side,edges] of [['in',incoming],['out',outgoing]])for(let i=0;i<edges.length;i++){
   const edge=edges[i],junction=node.symbolMode==='junction',y=junction?sideSpread(tap++,count):sideSpread(i,edges.length);
   const x=side==='in'?-44:44,at=attachment(source,side,y,mode);
   node.terminals.push({id:source.id+':'+edge.id+':'+side,edge:edge.id,side,x,y,attachment:at,lead:[[x,y],at],junction});
  }
  node.barMin=Math.min(-12,...node.terminals.map(t=>t.y))-8;node.barMax=Math.max(12,...node.terminals.map(t=>t.y))+8;
  nodes.push(node);
 })}
 const by=new Map(nodes.map(n=>[n.id,n]));
 const lanes=[];
 const edges=model.edges.map((e,index)=>{
  const a=by.get(e.from),b=by.get(e.to);if(!a||!b)throw Error('图谱线路缺少可见端点');
  const ta=a.terminals.find(t=>t.edge===e.id&&t.side==='out'),tb=b.terminals.find(t=>t.edge===e.id&&t.side==='in');
  const p=[a.x+ta.x,a.y+ta.y],q=[b.x+tb.x,b.y+tb.y];
  const preferred=p[0]+(q[0]-p[0])*(.36+(index%4)*.075);
  const low=Math.min(p[1],q[1]),high=Math.max(p[1],q[1]);
  let lane=preferred;
  if(model.id.startsWith('commercial-')&&high-low>1){
   for(const off of [0,7,-7,14,-14,21,-21,28,-28,35,-35]){
    const x=preferred+off;
    if(x<p[0]+8||x>q[0]-8||lanes.some(l=>Math.abs(l.x-x)<3&&Math.min(l.high,high)-Math.max(l.low,low)>=1))continue;
    lane=x;break;
   }
   lanes.push({x:lane,low,high});
  }
  return {...e,points:[p,[lane,p[1]],[lane,q[1]],q],fromTerminal:ta.id,toTerminal:tb.id};
 });
 return {width,height,nodes,edges,mode};
}
function glyph(n,top){
 if(!top&&n.kind==='capacitor')return '<path data-glyph="capacitor" d="M-24 0H-6M-6 -15V15M6 -15V15M6 0H22"/>';
 if(!top&&n.presentation==='metering-interval')return '<g data-glyph="ctpt-bay"><path d="M-17 0H17M0 0V11"/><circle cx="-5" cy="0" r="8"/><circle cx="8" cy="19" r="8"/><text x="8" y="22" text-anchor="middle" stroke="none" fill="#31556b" font-size="7">Wh</text></g>';
 if(!top&&n.kind==='isolator'&&n.asset==='assets/dc-combiner.glb')return '<g data-glyph="dc-protection"><path d="M-12 0L9 -10M-12 0h-7M12 0h7"/><circle cx="-12" r="2.5"/><circle cx="12" r="2.5"/><path d="M0 9v8m-4 0h8m-6 4h4"/><text y="-22" text-anchor="middle" stroke="none" fill="#31556b" font-size="9">DC 保护箱</text></g>';

 const common=top?' fill="#e8f1f5"':' fill="#fff"';
 if(top){
  const icons={battery:'<rect x="-21" y="-20" width="42" height="40" rx="2" fill="#c9e4e2"/><path d="M-13 -11H13M-13 -4H13M-13 3H13M-13 10H13M12 -13v4"/>',pcs:'<rect x="-20" y="-21" width="40" height="42" rx="5" fill="#d2e2ea"/><path d="M-11 -9H11M-11 -4H11M-10 9q5 -7 10 0t10 0"/>',ess:'<rect x="-21" y="-24" width="42" height="48" rx="3" fill="#c9e4e2"/><path d="M-9 -13H10M-9 -7H10M-9 -1H10M-9 8h4m3 0q4-6 8 0t8 0"/>',array:'<path d="M-25 -16H25V16H-25ZM-25 -5H25M-25 5H25M-8 -16V16M8 -16V16" fill="#b8d8e7"/>',inverter:'<rect x="-18" y="-23" width="36" height="46" rx="4" fill="#d2e2ea"/><path d="M-11 -13H11V-3H-11ZM-8 10H8"/>',grid:'<path d="M0 -23L-20 23M0 -23L20 23M-20 23H20M-13 9H13M-9 -4H9M-19 -10H19M-25 0H25M-13 9L20 23M13 9L-20 23"/>',building:'<path d="M-25 19V-4L0 -23L25 -4V19ZM-7 19V3H7V19" fill="#d2e2ea"/>',load:'<path d="M-25 19V-8L-9 0V-12L8 -3V-18L25 -6V19Z" fill="#d2e2ea"/>',transformer:'<rect x="-25" y="-18" width="50" height="36" rx="3" fill="#d2e2ea"/><path d="M-16 -12V12M-8 -12V12M0 -12V12M8 -12V12M16 -12V12"/>',meter:'<rect x="-18" y="-23" width="36" height="46" rx="4" fill="#d2e2ea"/><rect x="-12" y="-13" width="24" height="12"/><text y="14" stroke="none" fill="#31556b" text-anchor="middle" font-size="12">kWh</text>'};
  return `<rect x="-30" y="-32" width="60" height="64" rx="8" fill="#f0f6fa" stroke="#a8c2d0"/>${icons[n.kind]||'<rect x="-20" y="-24" width="40" height="48" rx="2" fill="#d2e2ea"/><path d="M-12 -12H12M-12 -3H12M-12 6H5"/>'}`;
 }
 if(n.symbolMode==='junction')return `<path d="M0 ${n.barMin}V${n.barMax}" stroke-width="5"/>`;
 const symbols={
 battery:'<path d="M-23 0H-13M-13 -8V8M-5 -14V14M3 -8V8M11 -14V14M11 0H23"/><path d="M12 -18H20M16 -22V-14M-20 -18H-12"/>',
 pcs:`<rect x="-27" y="-26" width="54" height="52"${common}/><path d="M-27 26L27 -26M-19 -13H-7M-19 -8H-15M-11 -8H-7M3 10Q8 0 13 10T23 10M-14 18h14m-5-3l5 3-5 3M14 -18H0m5-3l-5 3 5 3"/>`,
 ess:'<rect x="-25" y="-24" width="50" height="48" fill="#fff"/><path d="M-17 -13v15m5 -12v9m5-12v15m5-12v9m6 10q5-7 10 0t9 0M-15 12H-3M-7 9l4 3-4 3"/>',
 array:'<rect x="-26" y="-18" width="52" height="36" fill="#fff"/><path d="M-26 0H26M0 -18V18M-37 -30L-28 -21M-28 -24V-21H-31M-26 -34L-17 -25M-17 -28V-25H-20"/>',
 inverter:`<rect x="-27" y="-26" width="54" height="52"${common}/><path d="M-27 26L27 -26M-19 -13H-7M-19 -8H-15M-11 -8H-7M3 10Q8 0 13 10T23 10"/>`,
 transformer:'<circle cx="-10" r="14" fill="#fff"/><circle cx="10" r="14" fill="#fff"/>',
 station:'<circle cx="-10" r="14" fill="#fff"/><circle cx="10" r="14" fill="#fff"/>',
 meter:'<circle r="19" fill="#fff"/><text y="5" text-anchor="middle" fill="#31556b" stroke="none" font-size="13">Wh</text>',
 grid:'<circle r="19" fill="#fff"/><path d="M-13 0Q-6 -12 0 0T13 0"/>',
 load:'<path d="M-23 -12H23V12H-23Z" fill="#fff"/>',
 isolator:'<circle cx="-12" r="2.5" fill="#fff"/><circle cx="12" r="2.5" fill="#fff"/><path d="M-12 0L9 -12"/><text y="-24" text-anchor="middle" stroke="none" fill="#657e8b" font-size="10">隔离功能</text>',
 switchgear:'<rect x="-17" y="-12" width="34" height="24" fill="#fff"/><path d="M-17 0H17M-5 -6L5 6M5 -6L-5 6"/>'
 };
 return symbols[n.kind]||'<rect x="-24" y="-20" width="48" height="40" fill="#fff"/>';
}
function textRows(s,max=11){const chars=Array.from(String(s));const rows=[];for(let i=0;i<chars.length;i+=max)rows.push(chars.slice(i,i+max).join(''));return rows.slice(0,4)}
export function renderSystemDiagram(model,mode,{directions,runningMode}={}){
 const d=layoutSystemDiagram(model,mode),top=mode==='topology',storage=model.domain==='storage';
 const flowLabel={'grid-feed':' · 公用电网供电路径',discharge:' · 放电方向',charge:' · 充电方向',idle:' · 待机无主能流'}[runningMode]??'';
 const arrowFor=(e,color)=>{
  const dir=e.role==='support'?0:(storage||runningMode==='grid-feed')?(directions?.get(e.id)??0):top?1:0;
  if(!dir)return '';
  const end=e.points.at(-1),start=e.points[0],x=dir>0?end[0]-9:start[0]+9,y=dir>0?end[1]:start[1];
  return `<path data-direction="${dir}" d="M${x-7*dir} ${y-4}l${7*dir} 4l${-7*dir} 4" stroke="${color}" fill="none"/>`;
 };
 const links=d.edges.map(e=>{
  const f=family[e.type],p=path(e.points),a=e.points[0];
  return `<g data-edge="${esc(e.id)}" data-circuit="${e.type==='dc'?'dc':'ac'}" data-grid-feed="${runningMode==='grid-feed'&&directions?.get(e.id)?1:0}" data-from-terminal="${esc(e.fromTerminal)}" data-to-terminal="${esc(e.toTerminal)}"><title>${esc((e.a?.label||e.from)+(storage?' ↔ ':' → ')+(e.b?.label||e.to)+' · '+(e.label||f.label))}</title><path d="${p}" fill="none" stroke="#f9fcfe" stroke-width="7"/><path class="electrical-wire" d="${p}" fill="none" stroke="${f.color}" stroke-width="2.4"/>${arrowFor(e,f.color)}<text x="${a[0]+4}" y="${a[1]-7}" fill="${f.color}" font-size="10">${f.label}</text></g>`;
 }).join('');
 const symbols=d.nodes.map(n=>{
  const leads=n.terminals.map(t=>`<path data-lead="${esc(t.id)}" d="${path(t.lead)}" stroke="#31556b" stroke-width="2.4" fill="none"/><circle data-terminal="${esc(t.id)}" cx="${t.x}" cy="${t.y}" r="2.2" fill="#fff" stroke="#31556b" stroke-width="1.4"/>${t.junction?`<circle data-junction="${esc(t.id)}" cx="${t.attachment[0]}" cy="${t.attachment[1]}" r="3.5" fill="#31556b" stroke="none"/>`:''}`).join('');
  const labelY=Math.max(53,n.barMax+24);
  return `<g data-node="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}" transform="translate(${n.x} ${n.y})"><title>${esc(n.note||n.label)}</title><rect class="diagram-hit" x="-49" y="${Math.min(-38,n.barMin-8)}" width="98" height="${Math.max(80,n.barMax-n.barMin+16)}" fill="#ffffff" fill-opacity="0" pointer-events="all" stroke="none"/><g stroke="#31556b" stroke-width="1.8" fill="none" stroke-linejoin="round">${glyph(n,top)}${leads}</g><text text-anchor="middle" fill="#254c61" font-size="13">${textRows(n.label).map((line,i)=>`<tspan x="0" y="${labelY+i*17}">${esc(line)}</tspan>`).join('')}</text></g>`;
 }).join('');
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${d.width}" height="${d.height}" viewBox="0 0 ${d.width} ${d.height}" preserveAspectRatio="xMidYMid meet" aria-label="${esc(model.title)} · ${top?'设备拓扑':'电气单线示意'}"><rect width="100%" height="100%" fill="#f9fcfe"/><text x="35" y="36" fill="#173f55" font-size="23">${esc(model.title)} · ${top?'设备拓扑':'电气单线示意'}${flowLabel}</text><text x="35" y="62" fill="#526d7c" font-size="13">${storage?'双向主功率回路 · DC线表示±对，交流为单线；不画通信、热管理、消防或厂家端序。':top?'设备图标与功能连接；并非真实布线位置。':'矢量功能符号 · 非标准认证；DC线表示±对，1~/3~表示相制，非逐相接线。'}</text><text x="35" y="83" fill="#526d7c" font-size="12">实心点为汇接；无点交叉不连接。隔离符号不指定实际开合；PE/接地与保护二次回路未建模，不据图施工。</text>${links}${symbols}<g transform="translate(36 ${d.height-35})" stroke="#31556b" fill="none"><path d="M0 -14V0M-10 0H10M-7 4H7M-3 8H3"/><text x="20" y="4" fill="#526d7c" stroke="none" font-size="12">PE 接地符号识别（独立图例，未接入本图） · 场景容量仅参考，不写测算 · 非标准认证</text></g></svg>`;
}
