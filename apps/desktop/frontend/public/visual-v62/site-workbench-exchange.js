/** Offline review exchange. Keep the user's declaration, including invalid and
 * missing links. No inferred connections, permissions, installed capacity,
 * real terminals, grid approval or formal calculation writeback. */
const kinds=new Set(['pcs','inverter','pcc','grid','bus','charger','storage']);
const acKinds=new Set(['pcs','inverter','pcc','grid','bus','charger']);
const arr=x=>Array.isArray(x)?x:[];
const text=x=>typeof x==='string'?x:x===undefined||x===null?'':String(x);
const esc=x=>text(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy=x=>x===undefined?null:structuredClone(x);
const finiteKw=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const diag=(severity,code,message,nodeIds=[],linkIndex=null)=>({severity,code,message,nodeIds,linkIndex});

export function validateElectrical(scene,layout){
 const errors=[],warnings=[],pending=[],nodes=[],diagnostics=[];
 const add=(severity,code,message,nodeIds=[],linkIndex=null)=>{const d=diag(severity,code,message,nodeIds,linkIndex);diagnostics.push(d);({error:errors,warning:warnings,pending}[severity]).push(d);return d;};
 if(scene?.schema!=='yhc.site.v1')add('error','SCENE_SCHEMA','需要 yhc.site.v1 场景，未擅自转换旧方案。');
 if(!Array.isArray(scene?.devices))add('error','DEVICES_ARRAY','设备列表缺失或格式无效。');
 if(!Array.isArray(scene?.zones))add('error','ZONES_ARRAY','区域列表缺失或格式无效。');
 if(!Array.isArray(scene?.links))add('error','LINKS_ARRAY','声明连接列表缺失或格式无效。');
 if(!layout||typeof layout!=='object')add('pending','LAYOUT_MISSING','未提供当前排布结果，只能查看声明关系。');
 if(layout?.sceneRevision!==undefined&&layout.sceneRevision!==scene?.revision)add('pending','LAYOUT_STALE','排布版本与场景版本不同，交接前需重新排布。');
 const register=(n,kind,origin)=>{
  const id=text(n?.id),node={id,name:text(n?.name||n?.label||id)||'未命名设备',kind,origin,productId:n?.productId??null};nodes.push(node);
  if(!id)add('error','MISSING_NODE_ID','设备或光伏区域缺少编号。');
  if(origin==='device'&&!kinds.has(kind))add('error','UNSUPPORTED_DEVICE_KIND','设备 '+id+' 没有已声明的电气端口类型。',[id]);
  return node;
 };
 for(const z of arr(scene?.zones))if(z?.kind==='pv'){
  const n=register(z,'pv','zone');n.moduleCount=arr(layout?.modules).filter(m=>m?.zoneId===z.id).length;
  if(!n.moduleCount)add('pending','EMPTY_PV_ZONE','光伏区域 '+n.id+' 当前没有排布组件；区域本身不等于已安装电源。',[n.id]);
 }
 for(const d of arr(scene?.devices)){
  // Standalone hulls and companion cabinets declare no electrical ports.
  if(['diesel','auxiliary','wind','charging','terminal'].includes(d?.kind) && d.visual?.kind===d.kind && d.visual.productId===d.productId)continue;
  register(d,d?.kind,'device');
 }
 const groups=new Map();for(const n of nodes){if(!groups.has(n.id))groups.set(n.id,[]);groups.get(n.id).push(n);}
 for(const [id,list]of groups)if(list.length>1)add('error','DUPLICATE_NODE_ID','编号 '+id+' 重复，不能猜测连接到哪一个实体。',[id]);
 const placements=new Set(arr(layout?.placements).map(p=>p?.id)),seen=new Map(),validEdges=[];
 const links=arr(scene?.links).map((declared,index)=>{
  const e={index,from:text(declared?.from),to:text(declared?.to),type:text(declared?.type),declared:copy(declared),valid:true,status:'declared',diagnostics:[]};
  const reject=(code,message,ids=[e.from,e.to])=>{add('error',code,message,ids,index);e.valid=false;e.diagnostics.push(code);};
  const endpoints=[e.from,e.to].map(id=>{
   if(!groups.has(id)){reject(placements.has(id)?'UNREGISTERED_PLACEMENT':'MISSING_ENDPOINT',placements.has(id)?'排布设备 '+id+' 尚未登记为电气设备，不自动绑定。':'连接端点 '+(id||'（未给出）')+' 不存在。',[id]);return null;}
   if(groups.get(id).length!==1){reject('AMBIGUOUS_ENDPOINT','连接端点 '+id+' 编号歧义。',[id]);return null;}return groups.get(id)[0];
  });
  if(!['ac','dc'].includes(e.type))reject('INVALID_LINK_TYPE','连接只允许 AC 或 DC，不能把未知关系认成电力线。');
  if(e.from===e.to)reject('SELF_LINK','不能把同一编号连接到自身。');
  const key=JSON.stringify([...[e.from,e.to].sort(),e.type]);
  if(seen.has(key))reject('DUPLICATE_LINK','这条同类型连接已声明过，保留记录但不当成另一条有效支路。');else seen.set(key,index);
  const [a,b]=endpoints;
  if(a&&b&&['ac','dc'].includes(e.type)){
   const pair=[a.kind,b.kind].sort().join(':');
   const compatible=e.type==='dc'?['inverter:pv','pcs:storage'].includes(pair):acKinds.has(a.kind)&&acKinds.has(b.kind);
   if(!compatible)reject('WRONG_ELECTRICAL_TYPE','端口类型不匹配：'+a.kind+' — '+e.type.toUpperCase()+' — '+b.kind+'。裸储能电池需经 PCS，光伏区域需经逆变器。');
   if([a.kind,b.kind].includes('grid')&&![a.kind,b.kind].includes('pcc'))reject('GRID_BYPASSES_PCC','公用电网只能通过明确声明的 PCC 接口，不能绕过拟定连接点。');
  }
  if(e.valid)validEdges.push(e);
  e.status=e.valid?'declared':'invalid';return e;
 });
 if(nodes.length&&!links.length)add('pending','NO_DECLARED_LINKS','尚未声明任何连接；图纸不自动补线。');
 for(const n of nodes){
  if(groups.get(n.id).length!==1)continue;
  const connected=validEdges.filter(e=>e.from===n.id||e.to===n.id);
  if(!connected.length)add('pending','UNCONNECTED_NODE',n.name+' 未连接到有效支路。',[n.id]);
  if(['inverter','pcs'].includes(n.kind))for(const type of ['dc','ac'])if(!connected.some(e=>e.type===type))add('pending','CONVERTER_PORT_MISSING',n.name+' 缺少 '+type.toUpperCase()+' 侧声明连接，未自动补充。',[n.id]);
  if(n.kind==='pcc'){
   const others=connected.map(e=>e.from===n.id?e.to:e.from).map(id=>groups.get(id)?.[0]?.kind);
   if(!others.includes('grid'))add('pending','PCC_GRID_LINK_MISSING',n.name+' 尚未声明公用电网侧连接。',[n.id]);
   if(!others.some(k=>k!=='grid'))add('pending','PCC_SITE_LINK_MISSING',n.name+' 尚未声明场内侧连接。',[n.id]);
  }
 }
 const pccNodes=nodes.filter(n=>n.kind==='pcc'||n.kind==='grid');
 if(pccNodes.length&&scene?.settings?.pccConfirmed!==true){add('pending','PCC_NOT_CONFIRMED','拟定公共连接点尚未经用户确认；这不是电网企业许可，也不阻止查看草图。',pccNodes.map(n=>n.id));for(const e of links)if(e.valid&&pccNodes.some(n=>n.id===e.from||n.id===e.to))e.status='pending';}
 if(pccNodes.some(n=>n.kind==='grid')&&!pccNodes.some(n=>n.kind==='pcc'))add('pending','PCC_MISSING','已有公用网边界，但未声明 PCC 设备。');
 if(nodes.filter(n=>n.kind==='pcc').length>1)add('pending','MULTIPLE_PCC_REVIEW','存在多个拟定 PCC，全局确认不能代替逐一核对边界和电压。');
 // A locally closed component cannot be described as a confirmed grid-connected
 // proposal merely because all of its individual link types are compatible.
 const reached=new Set(nodes.filter(n=>n.kind==='grid').map(n=>n.id)),queue=[...reached];
 for(let i=0;i<queue.length;i++)for(const e of validEdges)if(e.from===queue[i]||e.to===queue[i]){const id=e.from===queue[i]?e.to:e.from;if(!reached.has(id)){reached.add(id);queue.push(id);}}
 for(const n of nodes)if(['pv','storage','charger'].includes(n.kind)&&!reached.has(n.id))add('pending','GRID_PATH_MISSING',n.name+' 尚未声明完整的公用网连接路径；也不能因此认作已具备孤网能力。',[n.id]);
 if(!nodes.length)add('pending','NO_ELECTRICAL_NODES','尚无光伏区域或电气设备。');
 add('warning','ENGINEERING_NOT_VERIFIED','这里只校核声明端点与 AC/DC 功能边界；电压、容量、保护、接地、施工及并网许可均未验证。');
 return {valid:errors.length===0,confirmedProposal:errors.length===0&&pending.length===0,errors,warnings,pending,diagnostics,nodes,links};
}

const rows=(s,n=11,max=3)=>{const chars=Array.from(text(s)),out=[];for(let i=0;i<chars.length&&out.length<max;i+=n)out.push(chars.slice(i,i+n).join(''));return out;};
const svgPath=p=>p.map((v,i)=>(i?'L':'M')+v.join(' ')).join(' ');
function symbol(n){
 if(n.kind==='pv')return '<rect x="-26" y="-18" width="52" height="36" fill="#fff"/><path d="M-26 0H26M0 -18V18M-26 -31L-15 -21M-21 -21H-15V-27"/>';
 if(n.kind==='storage')return '<path d="M-28 0H-17M16 0H28M-17 -10V10M-8 -21V21M3 -10V10M12 -21V21"/>';
 if(n.kind==='inverter'||n.kind==='pcs')return '<rect x="-28" y="-25" width="56" height="50" fill="#fff"/><path d="M-28 25L28 -25M-20 -14H-4M-20 -8H-14M-10 -8H-4M3 13q5-9 10 0t10 0"/>';
 if(n.kind==='bus')return '<path d="M0 -28V28" stroke-width="5"/><path d="M-28 0H28"/>';
 if(n.kind==='pcc')return '<path d="M-28 0H28M0 -28V28" stroke-dasharray="5 3"/><circle cx="-17" r="3" fill="#fff"/><circle cx="17" r="3" fill="#fff"/>';
 if(n.kind==='grid')return '<circle r="28" fill="#fff"/><path d="M-19 0q9-15 19 0t19 0"/>';
 if(n.kind==='charger')return '<rect x="-28" y="-23" width="56" height="46" fill="#fff"/><text y="5" text-anchor="middle" stroke="none" fill="#315565" font-size="13">AC 充电</text>';
 return '<path d="M-28 0L0 -28L28 0L0 28Z" fill="#fff3ee"/><text y="6" text-anchor="middle" stroke="none" fill="#a94b3c" font-size="22">?</text>';
}
function diagramLayout(check){
 const by=new Map(),nodes=check.nodes.map((n,i)=>({...n,key:'node-'+i,label:n.name}));
 for(const n of nodes){if(!by.has(n.id))by.set(n.id,[]);by.get(n.id).push(n);}
 const stubs=new Map();
 const endpoint=id=>{
  if(by.get(id)?.length===1)return by.get(id)[0];
  if(!stubs.has(id)){
   const ambiguous=by.has(id),unregistered=check.errors.some(d=>d.code==='UNREGISTERED_PLACEMENT'&&d.nodeIds.includes(id));
   const n={id,kind:'missing',key:'missing-'+stubs.size,label:(ambiguous?'编号歧义：':unregistered?'未登记排布设备：':'缺失端点：')+(id||'未给出'),origin:'diagnostic',ambiguous};stubs.set(id,n);nodes.push(n);
  }return stubs.get(id);
 };
 const edges=check.links.map(e=>({...e,a:endpoint(e.from),b:endpoint(e.to)}));
 const cols=[[],[],[],[],[]];for(const n of nodes){const c=n.kind==='missing'?4:['pv','storage','grid'].includes(n.kind)?0:['inverter','pcs','pcc'].includes(n.kind)?1:n.kind==='bus'?2:3;cols[c].push(n);}
 const height=Math.max(720,Math.max(...cols.map(c=>c.length))*150+220),width=Math.max(1280,height*16/9),step=(width-180)/5;
 cols.forEach((col,c)=>col.forEach((n,i)=>{n.x=100+c*step;n.y=150+i*150;n.incident=edges.filter(e=>e.a===n||e.b===n);n.rect={left:n.x-78,right:n.x+78,top:n.y-35,bottom:n.y+95};}));
 return {nodes,edges,width,height};
}
const crosses=(a,b,r)=>a[0]===b[0]?a[0]>r.left&&a[0]<r.right&&Math.max(a[1],b[1])>r.top&&Math.min(a[1],b[1])<r.bottom:a[1]>r.top&&a[1]<r.bottom&&Math.max(a[0],b[0])>r.left&&Math.min(a[0],b[0])<r.right;
function diagramRoute(e,nodes){
 const same=e.a===e.b,sign=e.b.x>=e.a.x?1:-1;
 const offset=(n)=>{const i=n.incident.indexOf(e),count=n.incident.length;return count<2?0:(i-(count-1)/2)*Math.min(8,40/(count-1));};
 const a=[e.a.x+78*sign,e.a.y+offset(e.a)],b=[e.b.x-78*sign,e.b.y+offset(e.b)];
 if(same)return {a:[e.a.x+78,e.a.y-12],b:[e.a.x+78,e.a.y+12],points:[[e.a.x+78,e.a.y-12],[e.a.x+105,e.a.y-12],[e.a.x+105,e.a.y+12],[e.a.x+78,e.a.y+12]]};
 const candidates=[[a,[b[0],a[1]],b],[a,[a[0],b[1]],b]];
 for(const n of nodes)for(const x of[n.rect.left-16,n.rect.right+16])candidates.push([a,[x,a[1]],[x,b[1]],b]);
 for(const n of nodes)for(const y of[n.rect.top-16,n.rect.bottom+16])candidates.push([a,[a[0]+sign*16,a[1]],[a[0]+sign*16,y],[b[0]-sign*16,y],[b[0]-sign*16,b[1]],b]);
 const valid=p=>p.every((b,i)=>!i||!nodes.some(n=>crosses(p[i-1],b,n.rect)));
 const length=p=>p.slice(1).reduce((sum,b,i)=>sum+Math.abs(b[0]-p[i][0])+Math.abs(b[1]-p[i][1]),0);
 const clean=p=>p.filter((v,i)=>!i||v.some((x,j)=>x!==p[i-1][j]));
 const chosen=candidates.map(clean).filter(valid).sort((a,b)=>length(a)-length(b))[0];
 // Malformed/self/multiply-defined declarations remain visible. If the small
 // layout is congested, a labelled external detour is safer than dropping it.
 const outside=Math.max(...nodes.map(n=>n.rect.bottom))+30+e.index*4;
 return {a,b,points:chosen??[a,[a[0]+sign*16,a[1]],[a[0]+sign*16,outside],[b[0]-sign*16,outside],[b[0]-sign*16,b[1]],b]};
}
export function buildSiteDiagram(scene,layout,mode='topology'){
 if(!['topology','wiring'].includes(mode))throw Error('图纸模式只支持 topology 或 wiring');
 const check=validateElectrical(scene,layout),d=diagramLayout(check),wiring=mode==='wiring';
 for(const e of d.edges)e.route=diagramRoute(e,d.nodes);
 const bottom=Math.max(d.height-75,...d.edges.flatMap(e=>e.route.points.map(p=>p[1])))+75,dH=Math.max(d.height,bottom),dW=Math.max(d.width,dH*16/9);
 const wires=d.edges.map(e=>{
  const color=e.status==='invalid'?'#bd493b':e.status==='pending'?'#bb882b':e.type==='dc'?'#9d652b':'#366f8f',path=svgPath(e.route.points);
  return `<g data-declared-link-index="${e.index}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-type="${esc(e.type)}" data-status="${e.status}"><title>${esc('声明 '+(e.index+1)+'：'+e.from+' → '+e.to+' · '+e.type.toUpperCase()+' · '+(e.diagnostics.join('、')||e.status))}</title><path d="${path}" fill="none" stroke="#fff" stroke-width="7"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.4" stroke-dasharray="${e.status==='invalid'?'3 4':e.status==='pending'?'9 4':''}"/><text x="${e.route.a[0]+4}" y="${e.route.a[1]-6}" fill="${color}" font-size="10">${e.index+1} · ${esc(e.type.toUpperCase()||'?')}</text></g>`;
 }).join('');
 const cards=d.nodes.map(n=>{
  const invalid=n.origin==='diagnostic'||check.errors.some(e=>e.nodeIds.includes(n.id)),unconnected=!n.incident.length,label=rows(n.label),kind=n.kind;
  const leads=n.incident.map(e=>{const endpoints=[];if(e.a===n)endpoints.push(e.route.a);if(e.b===n)endpoints.push(e.route.b);return endpoints.map(p=>{const sign=p[0]>=n.x?1:-1;return `<path d="${svgPath([[p[0]-n.x,p[1]-n.y],[sign*42,p[1]-n.y],[sign*42,0],[sign*(kind==='bus'?0:28),0]])}" stroke="#526b77" fill="none"/><circle cx="${p[0]-n.x}" cy="${p[1]-n.y}" r="2.4" fill="#fff" stroke="#526b77"/>`;}).join('');}).join('');
  return `<g data-node-id="${esc(n.id)}" data-node-key="${n.key}" data-node-state="${invalid?'invalid':unconnected?'unconnected':'declared'}" transform="translate(${n.x} ${n.y})"><title>${esc(n.label+'：'+(unconnected?'未连接；':'')+'仅声明功能，不代表施工或通电。')}</title>${wiring?`${leads}<g data-functional-glyph="${esc(kind)}" stroke="${invalid?'#bd493b':'#315565'}" stroke-width="1.8" fill="none">${symbol(n)}</g>`:`<rect x="-78" y="-35" width="156" height="75" rx="7" fill="${invalid?'#fff0ec':'#eff7f9'}" stroke="${invalid?'#bd493b':'#7998a7'}"/><text y="7" text-anchor="middle" font-size="13" fill="#315565">${esc(kind==='pv'?'光伏区域 · '+n.moduleCount+'块':kind)}</text>`}<text text-anchor="middle" fill="#315565" font-size="12">${label.map((s,i)=>`<tspan x="0" y="${wiring?48+i*14:57+i*14}">${esc(s)}</tspan>`).join('')}</text>${unconnected?'<text y="98" text-anchor="middle" font-size="11" fill="#ae7b27">未连接</text>':''}</g>`;
 }).join('');
 const message=check.errors.length?`有 ${check.errors.length} 项结构错误，红虚线保留原声明，不能视为有效接线。`:check.pending.length?`有 ${check.pending.length} 项待核，仅供草案查看，不能标记为已确认交接。`:'声明端点检查通过；只代表拟定方案，不代表电网批准。';
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dW} ${dH}" role="img" aria-label="场地方案${wiring?'接线':'拓扑'}草图" font-family="system-ui,Microsoft YaHei,sans-serif"><rect width="100%" height="100%" fill="#f8fbfc"/><text x="25" y="33" fill="#244d60" font-size="22">场地方案 · ${wiring?'功能单线接线':'声明连接拓扑'}草图</text><text x="25" y="60" fill="#865d3b" font-size="12">${esc(message)}</text><text x="25" y="82" fill="#56717f" font-size="12">只画声明，不自动补线；红=无效，黄=待确认。缺失/歧义端点以占位符呈现，不猜测真实对象。</text>${wires}${cards}${!d.nodes.length?'<text x="50" y="170" fill="#56717f">尚无电气设备或光伏区域。请先建立方案，不会自动生成连接。</text>':''}<text x="25" y="${dH-38}" font-size="12" fill="#56717f">${wiring?'功能符号，不是认证施工图；AC单线、DC正负极对等值，未展开保护、PE、相序。':'图纸分栏仅为阅读，不修改场地坐标。连接代表用户声明，不等于已完成电气设计。'}</text><text x="25" y="${dH-17}" font-size="12" fill="#56717f">PCC确认只表示用户确认拟定位置，不是电网/企业批准；不回写正式测算。无节点的交叉不相连。</text></svg>`;
}

export function buildHandoff(scene,layout){
 const electrical=validateElectrical(scene,layout),diagnostics=[...electrical.diagnostics],summary=layout?.summary||{};
 const reading=(value,basis,meaning,unit='kW')=>({value:finiteKw(value)?value:null,unit,basis,status:finiteKw(value)?'reported':'missing',meaning});
 const explicit=scene?.measurement?.installedKw,fromLayout=summary.installedKw;
 const installed=explicit!==undefined?explicit:fromLayout;
 if(explicit!==undefined&&fromLayout!==undefined&&finiteKw(explicit)&&finiteKw(fromLayout)&&Math.abs(explicit-fromLayout)>1e-9)diagnostics.push(diag('pending','INSTALLED_CAPACITY_CONFLICT','测量记录与排布汇总的装机值不一致；保留测量记录，不拿绘图或推荐容量覆盖。'));
 for(const [key,value]of Object.entries({drawingKw:summary.drawingKw,areaRecommendedKw:summary.areaRecommendedKw,installedKw:installed}))if(value!==undefined&&value!==null&&!finiteKw(value))diagnostics.push(diag('error','INVALID_CAPACITY_VALUE',key+' 必须为非负有限数值，不转换空串、负值或未知单位。'));
 if(arr(scene?.zones).some(z=>z?.kind==='pv')){
  if(summary.drawingKw===undefined||summary.drawingKw===null)diagnostics.push(diag('pending','DRAWING_CAPACITY_MISSING','图面容量尚未产生或排布不完整，不能用面积估算代替。'));
  if(summary.areaRecommendedKw===undefined||summary.areaRecommendedKw===null)diagnostics.push(diag('pending','AREA_CAPACITY_MISSING','面积估算容量尚未产生，保留未知值，不能用图面容量代替。'));
 }
 if(scene?.calibration?.confirmed!==true)diagnostics.push(diag('pending','CALIBRATION_UNCONFIRMED','比例/尺寸尚未确认，容量与布置不能作为已确认交接。'));
 const valid=!diagnostics.some(d=>d.severity==='error'),confirmed=valid&&electrical.confirmedProposal&&!diagnostics.some(d=>d.severity==='pending');
 return {
  schema:'yhc.site.handoff.v1',sceneId:scene?.id??null,revision:scene?.revision??null,status:valid?confirmed?'confirmed-proposal':'draft':'invalid',confirmedProposal:confirmed,
  formalWriteback:false,engineeringApproval:false,approvalMeaning:'仅用户确认拟定方案，不是电网企业或工程审批。',
  capacityReadings:{
   drawingKw:reading(summary.drawingKw,'layout.summary.drawingKw','图面已排组件的参考装机，非已建工程实测','kWp'),
   areaRecommendedKw:reading(summary.areaRecommendedKw,'layout.summary.areaRecommendedKw','依据可用面积的推荐参考，非已排或已安装容量','kWp'),
   installedKw:reading(installed,explicit!==undefined?'scene.measurement.installedKw':'layout.summary.installedKw','独立输入/记录的装机值，未据图面或面积推断')
  },
  scene:copy(scene),layout:copy(layout),electrical,diagnostics,
  notes:['三项容量分别保留，不能互相补缺、覆盖或自动回写正式测算。','原始场景、排布和连接保留供复核；排布实例不会自动登记为电气设备或补出连接。','校核不是电压/短路/保护/接地/结构/并网许可审核；图纸和导出均为离线交接草案。']
 };
}
