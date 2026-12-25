import {renderElectricalDiagram} from './electrical-symbols.js';
import {teachingData} from './teaching-data.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
/** SVG drawing only; all connection identities originate in teachingData. */
export function renderDiagram({view='topology',selection='combination',parameters={},showNames=true,showLeaders=true}={}){
 if(view==='wiring')return renderElectricalDiagram({selection,parameters,showNames,showLeaders});
 const wire=view==='wiring', names={combination:'组合系统',pv:'光伏组件',inverter:'组串逆变器',dc:'直流线缆',ac:'交流线缆',bus:'用户交流母线'};
 if(!names[selection])selection='combination';
 let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 800" role="img" aria-label="${esc(names[selection])}${wire?'接线示意':'拓扑示意'}"><defs><linearGradient id="card" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#eff6fb"/></linearGradient><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" fill="#c4d5e1"/></pattern><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1L9 5L0 9" fill="none" stroke="#3185a8" stroke-width="1.4"/></marker></defs><rect width="1100" height="800" fill="#eaf2f7"/><rect x="26" y="112" width="1048" height="578" rx="20" fill="#f8fbfd" stroke="#d0dfe9"/><rect x="26" y="112" width="1048" height="578" rx="20" fill="url(#grid)"/><g font-family="'Microsoft YaHei','Noto Sans CJK SC',sans-serif" fill="#173f56"><text x="44" y="52" font-size="26" font-weight="700">${esc(names[selection])} · ${wire?'接线图（功能连接示意）':'拓扑图（功能关系）'}</text><text x="44" y="84" font-size="14" fill="#567789">${wire?'逻辑接口与连接关系；不是实际厂家线路、标准电气图或施工依据':'设备插画为代码绘制；表达结构与功能关系，不是标准电气符号或真实物理布局'}</text>`;
 const text=(x,y,t,size=15,color='#173f56',anchor='start')=>{s+=`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}">${esc(t)}</text>`};
 const lines=(x,y,ts,size=15,anchor='start')=>ts.forEach((t,i)=>text(x,y+i*23,t,size,'#173f56',anchor));
 const path=(d,color='#3185a8',dash=false,arrow=false)=>{s+=`<path d="${d}" fill="none" stroke="${color}" stroke-width="${dash?1.5:2.5}"${dash?' stroke-dasharray="6 5"':''}${arrow?' marker-end="url(#arrow)"':''}/>`};
 // Illustrated topology glyphs are educational device artwork, NOT standard circuit symbols.
 const iconKind=id=>selection==='pv'?({'1':'glass','2':'film','3':'cells','4':'film','5':parameters.glass==='double'?'glass':'backsheet','J':'junction'}[id]||'panel'):selection==='inverter'?({'1':'terminal','2':'inductor','3':'capacitor','4':'power','5':'controller','6':'relay'}[id]||'inverter'):({PV:'panel',INV:'inverter',AC:'bus',BUS:'bus',L:'factory',G:'grid',A:selection==='dc'?'panel':'inverter',B:selection==='dc'?'inverter':'bus'}[id]||'panel');
 const icon=(kind,x,y,size)=>{
  const shapes={
   panel:'<path d="M13 6H52L46 44H7Z" fill="#245a83"/><path d="M26 6L20 44M39 6L33 44M11 19H50M9 32H48" stroke="#9bcde1"/><path d="M19 45L16 55M39 45L43 55M11 56H47" stroke="#63879c" stroke-width="3"/>',
   cells:'<rect x="8" y="7" width="48" height="48" rx="3" fill="#245a83"/><path d="M24 7V55M40 7V55M8 23H56M8 39H56" stroke="#9bcde1"/><path d="M12 10V52M28 10V52M44 10V52" stroke="#6e9eb8" stroke-width=".7"/>',
   inverter:'<path d="M13 9L49 5L56 11V49L49 55L13 50Z" fill="#b9cbd6"/><rect x="11" y="10" width="38" height="43" rx="4" fill="#f1f6f9"/><rect x="18" y="19" width="24" height="10" rx="2" fill="#245a68"/><path d="M20 24H26M30 24Q32 19 34 24T38 24" stroke="#a4e8ee"/><path d="M19 36H40M19 40H40M19 44H40M19 53V59M26 53V59M40 53V59" stroke="#597889"/>',
   bus:'<rect x="13" y="5" width="39" height="53" rx="3" fill="#d8e7ef"/><path d="M20 13H45M20 26H45M20 39H45" stroke="#b88c4b" stroke-width="4"/><path d="M27 13V51M39 26V51" stroke="#376c8a"/><rect x="24" y="47" width="6" height="7" fill="#fff"/><rect x="36" y="47" width="6" height="7" fill="#fff"/>',
   factory:'<path d="M6 55V30L21 20V30L36 20V30L52 20V55Z" fill="#9eb9ca"/><path d="M46 23V6H53V25" fill="#cbd9e1"/><path d="M13 39H20M27 39H34M41 39H48" stroke="#e5f6ff" stroke-width="6"/><rect x="26" y="46" width="10" height="9" fill="#386b84"/>',
   grid:'<path d="M32 5L17 58M32 5L47 58M22 42H42M25 30H39M28 19H36M22 42L47 58M42 42L17 58M25 30L42 42M39 30L22 42M11 20H53M7 32H57M16 20V25M48 20V25M12 32V37M52 32V37" fill="none" stroke="#607f91" stroke-width="2.6"/>',
   glass:'<path d="M8 17L44 6L57 43L21 55Z" fill="#a7dae9" fill-opacity=".5"/><path d="M18 23L38 15M21 30L45 21" stroke="#fff" stroke-width="3"/><path d="M8 17L21 55L57 43" stroke="#5c9bb2"/>',
   film:'<path d="M8 19Q20 9 31 18T55 16V48Q43 56 31 47T8 49Z" fill="#f4dca5" fill-opacity=".8"/><path d="M9 25Q21 15 32 24T55 22" stroke="#fff3d3" stroke-width="3"/>',
   backsheet:'<path d="M9 17L45 7L56 44L20 55Z" fill="#f9fbfd"/><path d="M12 19L22 51L52 43" stroke="#aebecb"/>',
   junction:'<rect x="18" y="16" width="30" height="27" rx="4" fill="#344f5e"/><rect x="23" y="20" width="20" height="17" rx="2" fill="#577482"/><path d="M18 29H8V49H3" stroke="#344f5e" stroke-width="4"/><path d="M48 29H57V49H62" stroke="#d97562" stroke-width="4"/><path d="M32 23V33M27 28H37" stroke="#d2e2e9"/>',
   terminal:'<rect x="9" y="20" width="47" height="29" rx="3" fill="#dae5eb"/><path d="M24 21V48M40 21V48" stroke="#8a9fab"/><circle cx="17" cy="34" r="5" fill="#728894"/><circle cx="32" cy="34" r="5" fill="#728894"/><circle cx="48" cy="34" r="5" fill="#728894"/><path d="M17 20V11M32 20V11M48 20V11" stroke="#bc935b" stroke-width="4"/>',
   inductor:'<circle cx="32" cy="29" r="19" fill="#56696e"/><circle cx="32" cy="29" r="10" fill="#edf5f8"/><path d="M15 18L24 23M12 26L22 28M13 35L23 33M19 44L27 37M31 48L32 39M43 44L38 36M50 34L42 32M50 23L41 26M44 14L38 21M33 10L33 19M23 11L27 20" stroke="#dca567" stroke-width="5"/><path d="M18 43V57M44 43V57" stroke="#a17d4f" stroke-width="2"/>',
   capacitor:'<path d="M17 19V46C17 57 47 57 47 46V19" fill="#4b91ab"/><ellipse cx="32" cy="19" rx="15" ry="8" fill="#c8dce5"/><path d="M24 19H40M32 14V24" stroke="#718d9c"/><path d="M24 53V61M40 53V61" stroke="#9baeb9" stroke-width="2"/>',
   power:'<path d="M11 10H53V42H11Z" fill="#a9c0cd"/><path d="M15 10V42M23 10V42M31 10V42M39 10V42M47 10V42" stroke="#6d8c9d" stroke-width="3"/><rect x="21" y="24" width="22" height="24" rx="2" fill="#344d5b"/><circle cx="32" cy="29" r="3" fill="#c4d8e2"/><path d="M25 48V60M32 48V60M39 48V60" stroke="#bea46a" stroke-width="2"/>',
   controller:'<rect x="8" y="8" width="48" height="48" rx="3" fill="#468d78"/><path d="M25 10V20M32 10V20M39 10V20M25 44V54M32 44V54M39 44V54M10 25H20M10 32H20M10 39H20M44 25H54M44 32H54M44 39H54" stroke="#d6bd73" stroke-width="2"/><rect x="20" y="20" width="24" height="24" rx="2" fill="#2f4958"/><circle cx="25" cy="25" r="2" fill="#8fa8b6"/>',
   relay:'<path d="M12 16L39 8L53 17V47L27 55L12 47Z" fill="#849fb0"/><path d="M12 16L27 24L53 17M27 24V55" fill="none"/><path d="M18 50V60M28 55V63M43 51V60" stroke="#ba9a63" stroke-width="3"/><path d="M17 22L23 25V38L17 35Z" fill="#dcebf3"/>'
  };
  s+=`<g data-topology-icon="${kind}" transform="translate(${x} ${y}) scale(${size/64})" stroke="#477087" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${shapes[kind]||shapes.inverter}</g>`;
 };
 const box=(x,y,w,h,id,label,sub='')=>{
  if(wire){s+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="url(#card)" stroke="#8fb5cb" stroke-width="1.5"/><circle cx="${x+22}" cy="${y+23}" r="12" fill="#d9edf7"/>`;text(x+22,y+27,id,12,'#237695','middle');if(showNames){const a=(Array.isArray(label)?label:[label]).flatMap(t=>t.length>11?[t.slice(0,8),t.slice(8)]:[t]);lines(x+w/2,y+48,a,15,'middle');if(sub)text(x+w/2,y+h-13,sub,12,'#627f90','middle')}return;}
  s+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="url(#card)" stroke="#b7cfdd"/><circle cx="${x+17}" cy="${y+18}" r="11" fill="#d9edf7"/>`;text(x+17,y+22,id,10,'#237695','middle');
  const labels=(Array.isArray(label)?label:[label]).flatMap(t=>t.length>12?[t.slice(0,10),t.slice(10)]:[t]);
  const size=Math.min(54,h-30-labels.length*18-(sub?17:0));
  icon(iconKind(id),x+w/2-size/2,y+8,size);
  if(showNames){labels.forEach((t,i)=>text(x+w/2,y+size+25+i*18,t,13,'#173f56','middle'));if(sub)text(x+w/2,y+h-10,sub,11,'#627f90','middle');}
 };
 const port=(x,y,label,color='#3185a8')=>{s+=`<circle cx="${x}" cy="${y}" r="5" fill="white" stroke="${color}" stroke-width="2"/>`;text(x,y-12,label,12,color,'middle')};
 const note=(x,y,ts)=>{s+=`<rect x="${x-14}" y="${y-23}" width="920" height="${ts.length*23+20}" rx="9" fill="#e7f1f7"/>`;lines(x,y,ts,13)};
 const leader=(d)=>{if(showLeaders)path(d,'#7e9eae',true)};
 if(selection==='combination'){
  if(!wire){
   box(75,220,190,130,'PV',['组件阵列 / 组串'],'3 块串联演示');box(355,220,190,130,'INV',['组串逆变器'],'直流转交流');box(635,220,190,130,'AC',['用户交流母线'],'配电逻辑节点');
   path('M265 285H355','#3185a8',false,true);path('M545 285H635','#3185a8',false,true);text(310,270,'DC',13,'#c65048','middle');text(590,270,'AC',13,'#168ed0','middle');
   box(870,165,155,100,'L',['用户负荷']);box(870,370,155,100,'G',['上级电网'],'经变压器等接入');path('M825 285H845V215H870','#3185a8',false,true);path('M845 285V420H870','#3185a8',false,true);text(615,435,'下游为扩展教学',14);text(615,458,'3D 未建模',14);leader('M700 410V350');
   note(85,535,['实线箭头表示教学能量去向，不代表实际导线数量。','负荷不必先经过变压器；并网保护、计量与接地等项目差异未展开。']);
  }else{
   const px=[80,310,540];px.forEach((x,i)=>{box(x,220,170,130,'M'+(i+1),['光伏组件 '+(i+1)]);port(x+30,350,'M'+(i+1)+'/−','#26313e');port(x+140,350,'M'+(i+1)+'/+','#cc5144')});
   box(800,220,210,180,'INV',['组串逆变器']);port(820,400,'INV/DC+','#cc5144');port(880,400,'INV/DC−','#26313e');port(980,400,'INV/AC','#168ed0');
   const ds={'M1/+|M2/−':'M220 350V380H340V350','M2/+|M3/−':'M450 350V405H570V350','M3/+|INV/DC+':'M680 350V435H820V400','INV/DC−|M1/−':'M880 400V480H110V350','INV/AC|用户交流母线':'M980 400V565H825'};
   teachingData.connections.forEach(c=>{const d=ds[c.from+'|'+c.to];if(!d)throw Error('Missing diagram route: '+c.from+' -> '+c.to);path(d,c.color);s+=`<title>${esc(c.from+' → '+c.to)}</title>`});box(615,530,210,90,'AC',['用户交流母线']);
   text(85,172,'3 块仅演示串联，不代表满足逆变器启动电压',15);text(85,555,'紫色：前片正极 → 后片负极',14,'#8966ad');text(85,583,'红 / 深灰：组串正 / 负端',14);text(85,611,'蓝色：交流回路的合并表达',14,'#168ed0');
  }
 }else if(selection==='pv'){
  if(!wire){
   const items=[['1','前玻璃'],['2','封装胶膜'],['3','电池片互连'],['4','封装胶膜'],['5',parameters.glass==='double'?'后玻璃':'背板']];items.forEach(([id,n],i)=>{box(120+i*190,250,155,105,id,[n]);if(i<4)path(`M${275+i*190} 302H${310+i*190}`,'#8aa8b9',true,false)});
   box(440,450,220,90,'J',['背面接线盒 / 引出线']);path('M550 355V450','#3185a8',true);note(85,595,[`当前示意：${parameters.glass==='double'?'双玻':'单玻'} · 宽 ${parameters.width??'—'} m × 长 ${parameters.length??'—'} m；参数来自同一场景。`,'此为层叠结构，不是电流穿过玻璃和胶膜；边框及实际材料规格待补齐。']);
  }else{
   box(100,230,260,160,'PV',['电池片 / 子串互连'],'实际片数、分组待补齐');box(470,230,240,160,'J',['背面接线盒'],'旁路二极管配置待补齐');
   path('M360 275H470','#cc5144');path('M360 345H470','#26313e');path('M710 275H930','#cc5144');path('M710 345H930','#26313e');port(930,275,'组件 +','#cc5144');port(930,345,'组件 −','#26313e');
   note(85,510,['此图只表达组件内部互连 → 接线盒 → 正负引出线的功能连接。','不能据此推断电池串并联数量、旁路二极管数量或真实接线盒端子。','整块表面纹理不代表每个电池片都是独立可拆装实体。']);
  }
 }else if(selection==='inverter'){
  const defs=[['1',90,235,['直流端子 /','熔断保护示意']],['2',285,235,['电感 / DC-DC','功率级示意']],['3',480,235,['直流母线','电容组']],['4',675,235,['功率半导体 /','散热组件']],['6',870,235,['交流滤波 /','继电器示意']]];
  defs.forEach(([id,x,y,label],i)=>{if(id==='3'&&wire){box(x,y,150,125,id,[]);if(showNames){text(x+83,y+31,'直流母线',13,'#173f56','middle');text(x+75,y+114,'并联电容组',12,'#173f56','middle')}path(`M${x} 280H${x+150}`,'#cc5144');path(`M${x} 325H${x+150}`,'#26313e');path(`M${x+75} 280V296M${x+62} 296H${x+88}M${x+62} 305H${x+88}M${x+75} 305V325`,'#50758a');}else box(x,y,150,125,id,id==='4'?['逆变功率级','散热结构省略']:id==='3'?['直流母线 /','并联电容组']:teachingData.internalParts.find(p=>p.id===id).name.split(' / '));if(i<4){if(wire&&i===3){path(`M${x+150} 300H${x+195}`,'#168ed0');}else{path(`M${x+150} 280H${x+195}`,wire?'#cc5144':'#3185a8',false,!wire);if(wire)path(`M${x+150} 325H${x+195}`,'#26313e')}}});
  box(445,465,250,100,'5',teachingData.internalParts.find(p=>p.id==='5').name.split(' / '));for(const x of[360,750])path(`M570 465V410H${x}V360`,'#7295a7',true,true);
  if(wire){port(62,280,'DC+','#cc5144');port(62,325,'DC−','#26313e');path('M62 280H90','#cc5144');path('M62 325H90','#26313e');path('M1020 300H1050','#168ed0');port(1050,300,'AC','#168ed0');text(90,175,'功能级连接：正负母线及交流回路均是简化表达',15)}else{text(90,175,'功能功率链 + 控制 / 采样关系',15)}
  note(85,601,['编号与 3D 一致。DC/DC 为示例，型号可不同；MPPT 是控制功能，非必然独立功率级。','电容组跨接直流母线，不串联于主功率路径；散热结构不是电气回路。']);
 }else if(selection==='dc'||selection==='ac'){
  const dc=selection==='dc';box(105,260,235,140,'A',[dc?'直流源 / 组串':'逆变器交流端'],'逻辑起点');box(760,260,235,140,'B',[dc?'逆变器直流端':'用户交流母线'],'逻辑终点');
  path('M340 300H760',dc?'#cc5144':'#168ed0');if(dc)path('M340 360H760','#26313e');text(550,280,dc?'DC+':'交流回路（合并表达）',15,dc?'#cc5144':'#168ed0','middle');if(dc)text(550,385,'DC−',15,'#26313e','middle');
  leader('M550 450V365');text(550,480,'线缆是连接介质，不是具有内部变换拓扑的设备',16,'#315f76','middle');
  note(85,565,[dc?'正负导体表示直流回路；串联跨接在组合接线图中单独表达。':'未指定单相/三相制式，不能把蓝色单线解释为只有一根实际导体。','型号、线径、敷设、保护接地和端子规格待补齐；不用于施工或选型。']);
 }else{
  box(90,290,220,130,'INV',['逆变器 AC 输出']);box(420,290,220,130,'BUS',['用户交流母线']);box(805,195,220,110,'L',['用户负荷']);box(805,430,220,110,'G',['变压器 / 上级电网']);path('M310 355H420','#168ed0',false,!wire);path('M640 355H725V250H805','#168ed0',false,!wire);path('M725 355V485H805','#168ed0',false,!wire);
  note(85,610,['配电保护、断路器、计量、PE/N 和接入电压制式待具体项目资料补齐。']);
 }
 s+=`<line x1="44" y1="713" x2="1056" y2="713" stroke="#bdcfda"/>`;text(44,743,'通用教学示意 · 未校核电气参数 · 不替代厂家资料、设计审查与工程接线',14,'#537386');text(44,770,'实线：功能连接 / 回路；虚线：控制关系或标注引导，按上下文区分。',12,'#6d8998');return s+'</g></svg>';
}
