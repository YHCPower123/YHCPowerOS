/** Pure, accessible SVG for the separate PV data plane. Scene viewer chooses
 * whether/how a sourceId opens an inspector; logical nodes never fake power ids.
 */
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const route=p=>p.map((v,i)=>(i?'L':'M')+v.join(' ')).join(' ');
const colors={'authorized-data':'#365fb2',measurement:'#1d887c','local-feedback':'#b57424',telemetry:'#777b89'};
export function layoutPvControlsDiagram(model){
 if(model?.domain!=='pv-controls'||!Array.isArray(model.nodes)||!Array.isArray(model.edges))throw Error('需要独立光伏控制模型');
 let count=0;const nodes=model.nodes.map(n=>{
  let x=190,y=0,width=270,height=64;
  if(n.role==='inverter')y=180+count++*82;
  else if(n.role==='connection-sensing')y=n.presentation==='contextual-reference'?622:552;
  else if(n.role==='generation-meter')y=model.category==='household'?734:652;
  else if(n.role==='settlement-meter')y=model.category==='household'?552:734;
  else if(n.role==='local-gateway'){x=610;y=350;width=270;height=116;}
  else if(n.role==='anti-export'){x=610;y=552;width=270;height=90;}
  else if(n.role==='authorized-aggregator'){x=1010;y=220;width=260;height=90;}
  else if(n.role==='dispatch'){x=1380;y=220;width=260;height=90;}
  else if(n.role==='enterprise-om'){x=1380;y=505;width=270;height=94;}
  else throw Error('未知控制节点职责');
  return {...n,x,y,width,height};
 });
 const by=new Map(nodes.map(n=>[n.id,n])),inv=nodes.filter(n=>n.role==='inverter');
 const edges=model.edges.map(e=>{
  const a=by.get(e.from),b=by.get(e.to);if(!a||!b)throw Error('控制线路缺少端点');let points;
  if(a.role==='inverter'){
   const i=inv.findIndex(n=>n.id===a.id),qy=b.y+(i-(inv.length-1)/2)*20,lane=385+i*18;
   points=[[a.x+a.width/2,a.y],[lane,a.y],[lane,qy],[b.x-b.width/2,qy]];
  }else if(a.role==='connection-sensing'){
   const lane=448;points=[[a.x+a.width/2,a.y],[lane,a.y],[lane,b.y+36],[b.x-b.width/2,b.y+36]];
  }else if(a.role==='anti-export'){
   points=[[a.x,a.y-a.height/2],[b.x,b.y+b.height/2]];
  }else if(b.role==='enterprise-om'){
   points=[[a.x+a.width/2,a.y+26],[825,a.y+26],[825,b.y],[b.x-b.width/2,b.y]];
  }else if(a.role==='local-gateway'){
   points=[[a.x+a.width/2,a.y-26],[805,a.y-26],[805,b.y],[b.x-b.width/2,b.y]];
  }else points=[[a.x+a.width/2,a.y],[b.x-b.width/2,b.y]];
  return {...e,points};
 });
 const contexts=model.category==='household'?[{sourceId:nodes.find(n=>n.role==='settlement-meter')?.sourceId??'meter',x:42,y:475,width:296,height:193,label:'结算位置上下文 · 不新增设备',subtitle:'公共电网接入边界见一次图'}]:[];
 return {width:1600,height:900,nodes,edges,contexts};
}
function rows(text,max=17,limit=3){const letters=Array.from(text),out=[];for(let i=0;i<letters.length&&out.length<limit;i+=max)out.push(letters.slice(i,i+max).join(''));return out;}
function icon(role,contextual=false){
 if(contextual)return '<path data-reference-glyph="true" d="M-8 -17H-18V17H-8M8 -17H18V17H8M-8 0H8M4 -4L8 0L4 4"/>';
 if(role==='inverter')return '<rect x="-17" y="-18" width="34" height="36" rx="3"/><path d="M-12 12L12 -12M-11 -8H-2M2 8q4-8 8 0"/>';
 if(role.includes('meter')||role==='connection-sensing')return '<circle r="17"/><path d="M-11 6L-5 -2L0 3L8 -10"/><circle cx="0" cy="0" r="2"/>';
 if(role==='enterprise-om')return '<rect x="-20" y="-13" width="40" height="26" rx="3"/><path d="M0 13V20M-11 20H11M-14 4l7-8 7 5 12-7"/>';
 if(role==='anti-export')return '<path d="M-19 -14H19V14H-19ZM-12 0H9M5 -5l5 5-5 5M-2 -9V9"/>';
 return '<rect x="-19" y="-19" width="38" height="38" rx="4"/><path d="M-12 -10H12M-12 0H12M-12 10H12"/>';
}
export function renderPvControlsDiagram(model){
 const d=layoutPvControlsDiagram(model),prefix='pv-control-'+String(model.sceneId).replace(/[^\w-]/g,'');
 const markers=Object.entries(colors).map(([type,color])=>`<marker id="${prefix}-${type}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`).join('');
 const wires=d.edges.map(e=>{const c=colors[e.type]||colors.telemetry;return `<g data-control-edge="${esc(e.id)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-direction="${esc(e.direction)}"><title>${esc(e.label)}。仅逻辑关系，不是通信协议或电力导线。</title><path d="${route(e.points)}" fill="none" stroke="${c}" stroke-width="2.5" stroke-dasharray="${e.type==='telemetry'?'4 6':'9 5'}" marker-end="url(#${prefix}-${e.type})"${e.direction==='both'?` marker-start="url(#${prefix}-${e.type})"`:''}/></g>`}).join('');
 const contexts=d.contexts.map(c=>`<g data-measurement-context="${esc(c.sourceId)}"><rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="12" fill="#f5f7f8" stroke="#9bb0bd" stroke-dasharray="4 4"/><text x="${c.x+13}" y="${c.y+20}" font-size="12" fill="#536c7c">${esc(c.label)}</text><text x="${c.x+13}" y="${c.y+37}" font-size="11" fill="#536c7c">${esc(c.subtitle)}</text></g>`).join('');
 const boxes=d.nodes.map(n=>{
  const referenced=!!n.sourceId,body=rows(n.label,13,2),subtitle=n.role==='local-gateway'?model.category==='utility'?'站级功能，不是户用四可箱':'兼容功能可集成，非强制独立柜':n.role==='anti-export'?'可选本地反馈，不能代替保护':n.role==='connection-sensing'?n.presentation==='contextual-reference'?'取样链另核，不默认读取结算表':'测量位置引用 ≠ 结算表读取权限':n.role.includes('meter')?n.status==='not-expanded'?'位置未展开，不用估算值替代':'独立计量用途，不承担控制闭环':n.role==='enterprise-om'?'只读上传，不通往调度或设备控制':n.role==='dispatch'?'按调管关系授权，未接入':n.role==='authorized-aggregator'?'需授权，不等于普通企业云':'状态 / 测量 ↔ 授权调节意图';
  return `<g data-control-node="${esc(n.id)}"${referenced?` data-source-id="${esc(n.sourceId)}"`:''} role="img" aria-label="${esc(n.label+'。'+n.note)}" transform="translate(${n.x} ${n.y})"><title>${esc(n.note)}</title><rect x="${-n.width/2}" y="${-n.height/2}" width="${n.width}" height="${n.height}" rx="10" fill="${n.role.includes('meter')?'#f0f2f4':'#fff'}" stroke="${n.role==='anti-export'?'#b57424':'#a9c0d1'}"/><g transform="translate(${-n.width/2+31} -4)" fill="none" stroke="#315a74" stroke-width="1.7">${icon(n.role,n.presentation==='contextual-reference')}</g><text x="${-n.width/2+60}" y="${-body.length*8}" font-size="15" fill="#183e55">${body.map((t,i)=>`<tspan x="${-n.width/2+60}" dy="${i?18:0}">${esc(t)}</tspan>`).join('')}</text><text x="0" y="${n.height/2-9}" text-anchor="middle" font-size="11" fill="#546c7b">${esc(subtitle)}</text></g>`;
 }).join('');
 const refs=model.protectionRefs.map(p=>p.label).join('、');
 const pathLabel=model.options.dispatchPath==='aggregator'?'当前：经被授权聚合平台的代表路径':'当前：直接按调管关系接入的代表路径';
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="${esc(model.title)}" preserveAspectRatio="xMidYMid meet"><defs>${markers}</defs><rect width="1600" height="900" fill="#f4f8fb"/><text x="30" y="38" font-size="25" fill="#183e55">${esc(model.title)}</text><text x="30" y="68" font-size="14" fill="#536c7c">可观 · 可测 · 可调 · 可控是能力边界，不是统一箱体。${esc(pathLabel)}；仅离线示意。</text><text x="30" y="96" font-size="13" fill="#536c7c">蓝色双向虚线：状态与授权调节　绿色：按需测量逻辑　橙色：按需本地反馈　灰色单向：运维只读</text><rect x="30" y="120" width="320" height="660" rx="12" fill="#eaf1f6"/><text x="50" y="143" font-size="12" fill="#536c7c">设备 / 测量引用 · 不重画一次功率回路</text>${contexts}${wires}${boxes}<g transform="translate(800 625)"><rect width="720" height="145" rx="12" fill="#fff4df" stroke="#d8be89"/><text x="18" y="27" font-size="16" fill="#735b2d">一次保护仍独立，不以采集或防逆流代替</text>${rows(refs,42,2).map((t,i)=>`<text x="18" y="${53+i*20}" font-size="13" fill="#735b2d">${esc(t)}</text>`).join('')}<text x="18" y="105" font-size="13" fill="#735b2d">保护 / 隔离 / 反孤岛等按工程设计；此图没有远方跳闸接线或实际控制权。</text><text x="18" y="127" font-size="13" fill="#735b2d">发电计量、购售计量与并网点测量用途不同，不相互冒充。</text></g><text x="30" y="805" font-size="13" fill="#536c7c">${esc(model.policy.note)}</text><text x="30" y="831" font-size="13" fill="#536c7c">没有真实遥测、协议、凭据或可执行命令；不回写测算。防逆流只是按需方案，不等于反孤岛或完整并网保护。</text>${model.sources.slice(0,2).map((s,i)=>`<a href="${esc(s.url)}" target="_blank" rel="noopener"><text x="${30+i*660}" y="865" fill="#2465a0" text-decoration="underline" font-size="13">${esc(s.title)} ↗</text></a>`).join('')}</svg>`;
}
