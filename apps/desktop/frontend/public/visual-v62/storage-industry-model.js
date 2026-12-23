import {storageCatalog} from './storage-catalog.js';
const catalog=new Map(storageCatalog.map(n=>[n.id,n]));
export const industrySources=[{title:'Argonne · BatPaC 制造流程与建模手册',url:'https://publications.anl.gov/anlpubs/2022/07/176234.pdf',scope:'一般锂离子电池制造阶段，不证明本图设备几何、配方或 LFP 专线参数。'},{title:'DOE · 锂电池供应链蓝图',url:'https://www.energy.gov/sites/default/files/2021-06/FCAB%20National%20Blueprint%20Lithium%20Batteries%200621_0.pdf',scope:'原材料、制造、应用及回收的产业链范围。'},{title:'EPA · 锂离子电池回收',url:'https://www.epa.gov/hw/lithium-ion-battery-recycling',scope:'回收一般过程与管理背景，不替代所在地法规或安全操作规程。'}];
const rows=[
 ['materials','正负极材料分别供料','powder','原材料精制和活性材料生产在上游完成。本图从合格材料输入起讲解，不表示矿石直接成为电极。'],
 ['mixing','配料与混合','mixer','正、负极按各自工艺配料混合，不能将两种浆料混成一槽；此处为代表性设备。'],
 ['coating','涂布与干燥','roller','正负极浆料分别涂布到适用集流体并干燥；本图省略厂房公用系统，不给出溶剂、温度或速度。'],
 ['calendering','辊压 / 分切 / 干燥','roller','包括电极压实、裁切及后续干燥等阶段，实际顺序与设备配置因工艺而异。'],
 ['assembly','叠片或卷绕 / 入壳','stack','正负极与隔膜形成电芯内部组件，装配及入壳为概括阶段；不是同时采用叠片和卷绕。'],
 ['filling','注液 / 密封','filling','电解液加入并封装，润湿与密封检查依具体工艺。本图不提供注液操作、配方或安全条件。'],
 ['formation','化成 / 老化 / 分选','formation','化成、静置老化和检测分选用于电芯制造后段；几何机柜不代表完整测试设备或合格结论。'],
 ['storage-cell','合格电芯','asset','复用方形电芯外观；LFP 是课程背景，不能凭几何辨认化学体系。'],
 ['storage-module','模组 / PACK 集成','asset','示例采用模组成组，实际也存在无模组方案；数量与额定参数未定义。'],
 ['storage-rack','电池簇集成','asset','模组、电气连接及监测形成簇级组织，本图不定义串并数或真实端子。'],
 ['storage-cabinet','系统集成','asset','电池系统结合 PCS、BMS/EMS、冷却与保护等完成系统集成；并非只装入柜壳就完成交付。'],
 ['delivery','测试 / 运输 / 交付','delivery','系统测试、运输和现场验收属于交付阶段；未宣称通过认证或提供运输操作指令。'],
 ['recycling','退役评估 / 合规回收','recycling','退役后评估去向并交由合规专业体系回收。并非所有电池适合梯次使用，不建议用户自行拆解或处理。'],
 ['foil','集流体 / 辅材','foil','铝箔、铜箔等按电极工艺分别使用，材料品级与尺寸须另核。'],
 ['separator','隔膜','foil','隔膜为独立辅材输入，不是电极涂布的产物。'],
 ['electrolyte','电解液','tank','电解液为独立输入；本模型不展示化学配方或灌注方法。'],
 ['storage-pcs','PCS 功率转换','asset','独立设备汇入系统；制造物料箭头不等同运行功率线。'],
 ['storage-bms','BMS 监测协同','asset','监测与保护协同，不承载系统主功率。'],
 ['storage-ems','EMS 策略协调','asset','系统级策略指令，不替代 BMS 或主功率转换。']
];
export function buildStorageIndustry(scope='lifecycle'){
 if(!['lifecycle','cell','system'].includes(scope))throw Error('Unknown scope');
 let nodes=rows.map(([id,title,shape,note],i)=>({id,title,shape,note,asset:catalog.get(id)?.url||null,x:(i<7?i:i<13?12-i:i-13)*6,z:i<7?0:i<13?12:6}));
 const edges=rows.slice(1,13).map((n,i)=>({from:rows[i][0],to:n[0],type:i<7?'process':'material',label:'阶段流转'}));
 for(const [from,to,type,label]of [['foil','coating','material','集流体'],['separator','assembly','material','隔膜'],['electrolyte','filling','material','电解液'],['storage-pcs','storage-cabinet','material','配套设备'],['storage-bms','storage-cabinet','control','监测协同'],['storage-ems','storage-pcs','control','策略指令']])edges.push({from,to,type,label});
 if(scope==='cell')nodes=nodes.filter(n=>rows.findIndex(r=>r[0]===n.id)<8||['foil','separator','electrolyte'].includes(n.id));
 if(scope==='system')nodes=nodes.filter(n=>rows.findIndex(r=>r[0]===n.id)>=7&&!['foil','separator','electrolyte'].includes(n.id));
 if(scope!=='system'){nodes.unshift(...[['lithium','锂资源 / 锂盐提纯','天然锂资源经开采与精制得到适用锂盐，矿石路线与盐湖路线不同；仅为上游阶段，不展示提纯工艺参数。'],['lfp','LFP 正极材料制备','锂源、铁源与磷源等经相应工艺制备正极活性材料；原料来源、反应条件及表面处理因技术路线不同，不给出配方。'],['graphite','石墨负极材料制备','天然或人造石墨经过适当加工与材料制备成为负极材料，独立于 LFP 正极支路，不把两者混合生产。']].map(([id,title,note],i)=>({id,title,note,shape:i===0?'powder':'mixer',asset:null,x:i*12,z:-6})));edges.unshift({from:'lithium',to:'lfp',type:'process',label:'锂盐原料'},{from:'lfp',to:'materials',type:'material',label:'正极材料'},{from:'graphite',to:'materials',type:'material',label:'负极材料'});}const ids=new Set(nodes.map(n=>n.id));return {scope,title:{lifecycle:'LFP 储能产业链',cell:'电芯制造阶段',system:'成组到系统交付'}[scope],note:'概括产业链而非完整制造工艺。模型为代表性形态，不含配方、额定值、认证或施工说明；不写入正式测算。',nodes,edges:edges.filter(e=>ids.has(e.from)&&ids.has(e.to))};
}
export function detailFor(id,scope='lifecycle'){if(id==='ac')return {id,title:'交流侧边界',asset:null,href:null,note:'成品运行中的交流侧连接边界，不代表已设计负荷、接地、保护或并网条件；不属于电芯制造物料链。'};const n=buildStorageIndustry(['storage-rack','storage-pcs'].includes(id)?'lifecycle':scope).nodes.find(n=>n.id===id);return n?{...n,href:catalog.has(id)?'storage.html?asset='+id:null}:null;}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Code-drawn teaching pictograms. Not manufacturer or certified drafting symbols.
function stageGlyph(n){
 const shape=n.shape||n.id;let body;
 if(shape==='powder')body='<path d="M-15 10L-9-6L0-11L8-3L15 10Z M-9-6L1 7L8-3 M-15 10L1 7L15 10"/>';
 else if(shape==='mixer'||shape==='tank')body='<path d="M-12-8Q0-14 12-8V9Q0 15-12 9Z M-12-8Q0-2 12-8 M0-15V6 M-7 4L7 8 M-8 14V18 M8 14V18"/>';
 else if(shape==='roller')body='<circle cx="-10" cy="0" r="7"/><circle cx="10" cy="0" r="7"/><path d="M-17 10H17 M-17-10H17 M-13 15H13"/>';
 else if(shape==='foil'||shape==='stack')body='<path d="M-16-5L0-13L16-5L0 3Z M-16 1L0 9L16 1 M-16 7L0 15L16 7"/>';
 else if(shape==='filling')body='<path d="M-14-14H14 M-8-14V-3 M8-14V-3 M-12 2H-4V15H-12Z M4 2H12V15H4Z M-8-1V2 M8-1V2"/>';
 else if(shape==='recycling')body='<path d="M-13 4L-5-10L5-10 M1-14L6-10L1-6 M9-7L17 7L12 14 M12 8L12 14L18 13 M7 14H-10L-15 7 M-9 7L-15 7L-14 13"/>';
 else if(shape==='delivery')body='<path d="M-16-9H5V10H-16Z M5-3H12L17 3V10H5 M9-1V4H16"/><circle cx="-9" cy="12" r="3"/><circle cx="11" cy="12" r="3"/>';
 else if(n.id==='storage-cell')body='<rect x="-11" y="-13" width="22" height="28" rx="2"/><path d="M-7-17V-13 M7-17V-13 M-7-4H-1 M-4-7V-1 M3-4H9"/>';
 else if(n.id==='storage-pcs')body='<rect x="-15" y="-13" width="30" height="26"/><path d="M-15 13L15-13 M-11-6H-3 M-11-2H-3 M3 6Q6 0 9 6T14 6"/>';
 else if(n.id==='storage-bms'||n.id==='storage-ems')body='<rect x="-11" y="-11" width="22" height="22"/><path d="M-17-7H-11 M-17 0H-11 M-17 7H-11 M11-7H17 M11 0H17 M11 7H17 M-7-17V-11 M0-17V-11 M7-17V-11 M-7 11V17 M0 11V17 M7 11V17"/>';
 else body='<rect x="-14" y="-16" width="28" height="32" rx="2"/><path d="M-10-10H10 M-10-3H10 M-10 4H10 M-10 11H10"/>';
 return `<g data-glyph="${esc(n.id)}" transform="translate(-52 0)" fill="none" stroke="#3e7389" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
}
function functionalGlyph(n){
 const type=n.id==='storage-rack'?'battery':n.id==='storage-pcs'?'converter':'ac';
 const body=type==='battery'?'<path d="M-24 0H-9 M-9-18V18 M1-10V10 M11-18V18 M19-10V10 M19 0H24"/><text x="-13" y="-23" stroke="none" fill="#365463" font-size="12">+</text>':type==='converter'?'<rect x="-24" y="-22" width="48" height="44"/><path d="M-24 22L24-22 M-17-9H-5 M-17-4H-5 M3 10Q8 0 13 10T23 10"/>':'<circle r="24"/><path d="M-16 0Q-8-15 0 0T16 0"/>';
 return `<g data-functional="${type}" fill="none" stroke="#365463" stroke-width="2"><path data-terminal-lead="left" d="M-75 0H-24"/><path data-terminal-lead="right" d="M24 0H75"/>${body}</g>`;
}
const shortLabels={foil:['集流体','辅材'],materials:['正负极材料','分别供料'],lithium:['锂资源 / 锂盐','提纯'],lfp:['LFP 正极','材料制备'],graphite:['石墨负极','材料制备'],calendering:['辊压 / 分切','干燥'],assembly:['叠片或卷绕','入壳'],formation:['化成 / 老化','分选'],'storage-module':['模组 / PACK','集成'],'storage-rack':['电池簇','集成'],'storage-cabinet':['储能系统','集成'],delivery:['测试 / 运输','交付'],recycling:['退役评估','合规回收'],'storage-pcs':['PCS','功率转换'],'storage-bms':['BMS','监测协同'],'storage-ems':['EMS','策略协调']};
export function renderIndustryDiagram(f,mode='topology'){
 if(!['topology','wiring'].includes(mode))throw Error('Unknown view');
 const wiring=mode==='wiring',nodes=wiring?[{id:'storage-rack',title:'成组电池 DC'},{id:'storage-pcs',title:'PCS 双向转换'},{id:'ac',title:'交流侧边界'}]:f.nodes;
 const pos=new Map(nodes.map((n,i)=>[n.id,wiring?[250+i*500,430]:n.z===-6?[100+(n.x/12)*300,145]:[100+(n.x/6)*220,n.z===0?315:n.z===6?515:725]]));
 const edges=wiring?[{from:'storage-rack',to:'storage-pcs',type:'power',label:'充 / 放电 DC'},{from:'storage-pcs',to:'ac',type:'power',label:'充 / 放电 AC'}]:f.edges;
 const colors={material:'#327f9e',process:'#9d7b44',control:'#7964a4',power:'#b35640'};
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" role="img"><defs>${Object.entries(colors).map(([k,c])=>`<marker id="si-${k}" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto-start-reverse"><path d="M0 0L7 3.5L0 7Z" fill="${c}"/></marker>`).join('')}</defs><rect width="1600" height="900" fill="#f3f7f9"/><text x="25" y="38" font-size="22">${esc(f.title)} · ${wiring?'成品运行功率示意（非制造管线）':'物料 / 工序与配套关系'}</text><text x="25" y="73" font-size="14">蓝：物料　棕：工序流转　紫色虚线：控制关系　红：成品电力（双向）</text>${edges.map((e,i)=>{const a=pos.get(e.from),b=pos.get(e.to);let p;if(e.from==='storage-ems'&&e.to==='storage-pcs'){p=[[a[0],a[1]-26],[a[0],460],[b[0],460],[b[0],b[1]-26]]}else if(a[1]===b[1]){const d=Math.sign(b[0]-a[0]);p=[[a[0]+d*75,a[1]],[b[0]-d*75,b[1]]]}else{const lane=a[1]===145?235+(i%2)*30:a[1]===315?670:a[1]===515&&b[1]===315?425+(i%3)*22:600+(i%3)*22;const endX=b[0]+(e.type==='control'?22:e.from==='lfp'?-20:e.from==='graphite'?20:0);p=[[a[0],a[1]+(b[1]>a[1]?26:-26)],[a[0],lane],[endX,lane],[endX,b[1]+(b[1]>a[1]?-26:26)]]}return `<path d="${p.map((v,j)=>(j?'L':'M')+v.join(' ')).join(' ')}" fill="none" stroke="${colors[e.type]}" stroke-width="2" marker-end="url(#si-${e.type})" ${wiring?'marker-start="url(#si-power)"':''} ${e.type==='control'?'stroke-dasharray="6 5"':''}/>${wiring?`<text x="${(a[0]+b[0])/2}" y="400" text-anchor="middle">${e.label}</text>`:''}`}).join('')}${nodes.map((n,i)=>{const [x,y]=pos.get(n.id);return `<g data-stage="${n.id}" tabindex="0" role="button" aria-label="${esc(n.title)}" transform="translate(${x} ${y})" style="cursor:pointer">${wiring?`<rect x="-75" y="-26" width="150" height="52" fill="#ffffff" fill-opacity="0" pointer-events="all"/>${functionalGlyph(n)}<text y="48" font-size="15" text-anchor="middle">${esc(n.title)}</text>`:`<rect x="-75" y="-26" width="150" height="52" rx="7" fill="white" stroke="#64889a"/>${stageGlyph(n)}${(shortLabels[n.id]||[n.title.slice(0,7),n.title.slice(7)]).map((line,j)=>`<text x="17" y="${j?16:-3}" font-size="12" text-anchor="middle">${esc(line)}</text>`).join('')}`}</g>`}).join('')}<text x="25" y="830" font-size="14">${wiring?'教学功能符号，非认证电气图；接地、保护、相线、额定值及厂家端子均未定义，不可施工。':'箭头表达概念关联，不是车间输送管线。电极、电解液及回收工艺不提供操作参数。'}</text><text x="25" y="865" font-size="14">退役电池交由合规专业体系处理；不保证全部适合梯次利用。几何只作教学，不写测算。</text></svg>`;
}
