/** Code-drawn conventional schematic glyphs. NOT certified IEC/GB artwork. */
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export const symbolSources=[{title:'IEC 60617：电气图用图形符号数据库',url:'https://webstore.iec.ch/en/publication/2723',scope:'确认符号体系与覆盖范围；未获得数据库逐项图形核验，不宣称逐符号符合标准。'},{title:'TI 单相逆变器参考设计',url:'https://www.ti.com/tool/TIDM-HV-1PH-DCAC',scope:'核对 DC/AC、LC 与 LCL 级的教学边界；本图不是该参考板的复刻电路。'}];
export const symbolKnowledge=[
 ['pv','光伏电源','PV','光照转换为直流电。图标表达光伏电源，不据此确定片数或串并联。'],
 ['converter','直流/交流变换器','DC/AC','斜分矩形与直流、交流标记表达能量变换；内部结构另见原理图。'],
 ['switch','开关触点','S / QS','斜刀线为开路状态。内部桥臂用作理想受控开关等效，不代表机械开关或特定 IGBT/MOSFET 型号。'],
 ['breaker','断路器','QF','矩形开关器件为单线图常用简化表达，保护类型、极数、额定值尚未确定。'],
 ['transformer','双绕组变压器','T','相交双圆表达两绕组。变比、接线组别及接地方式不得从此图推断。'],
 ['bus','母线','BUS','粗线表达公共连接点，不等同实际一根导线。'],
 ['capacitor','电容','C','平行极板。直流母线电容跨接正负母线，不串联在主功率通路。'],
 ['inductor','电感','L','连续线圈。示例输出 LC 滤波用于电压源原理讲解，并非并网保护设计。'],
 ['resistor','电阻性负载','R','矩形电阻是本教学例的简化负载，不代表工厂全部用电设备。'],
 ['terminal','端子','X','空心圆为端子；实心点为导线确实连接。交叉无点不相连。'],
 ['earth','保护接地','PE','接地符号只说明设备外壳保护接地关系，不意味着直流负极与 PE 相连。'],
 ['meter','电能表','Wh','圆圈内 Wh 表示电能计量，未表达 CT/PT 接线及计量边界。'],
 ['grid','交流电网','AC','圆圈交流标记表达交流来源/电网；电压等级与接入条件取项目设计。']
].map(([id,name,term,description])=>({id,name,term,description,href:`knowledge.html#symbol-${id}`,verification:'常用约定教学绘制，逐项标准图形待核验',sources:symbolSources.map(s=>s.url)}));
const glyph={
 pv:'<rect x="-21" y="-20" width="42" height="40"/><path d="M-21 0H21M0 -20V20M-35 -30L-23 -18M-35 -18L-23 -6M-28 -19L-23 -18L-24 -23M-28 -7L-23 -6L-24 -11"/>',
 converter:'<rect x="-24" y="-24" width="48" height="48"/><path d="M-24 24L24 -24M-17 -10H-5M-17 -6H-14M-12 -6H-9M-7 -6H-5M4 11Q8 3 12 11T20 11"/>',
 switch:'<path d="M0 -30V-12M0 12V30M0 12L-16 -10"/><circle cx="0" cy="-12" r="2"/><circle cx="0" cy="12" r="2"/>',
 breaker:'<path d="M0 -30V-13M0 13V30"/><rect x="-10" y="-13" width="20" height="26"/>',
 transformer:'<path d="M0 -40V-26M0 26V40"/><circle cy="-10" r="16"/><circle cy="10" r="16"/>',
 bus:'<path d="M-35 0H35" stroke-width="5"/>',
 capacitor:'<path d="M0 -30V-5M-17 -5H17M-17 5H17M0 5V30"/>',
 inductor:'<path d="M-30 0H-24C-24 -18 -12 -18 -12 0C-12 -18 0 -18 0 0C0 -18 12 -18 12 0C12 -18 24 -18 24 0H30"/>',
 resistor:'<path d="M0 -30V-18M0 18V30"/><rect x="-10" y="-18" width="20" height="36"/>',
 terminal:'<circle r="5"/>',
 earth:'<path d="M0 -25V0M-20 0H20M-13 8H13M-6 16H6"/>',
 meter:'<path d="M0 -30V-20M0 20V30"/><circle r="20"/><text x="0" y="5" stroke="none" fill="#16374a" text-anchor="middle" font-size="12">Wh</text>',
 grid:'<path d="M0 22V35"/><circle r="22"/><path d="M-14 0Q-7 -16 0 0T14 0"/>'
};
export function renderElectricalDiagram({selection='combination',showNames=true,showLeaders=true}={}){
 let s=''; const tx=(x,y,t,size=14)=>{s+=`<text x="${x}" y="${y}" font-size="${size}" fill="#23465a">${escape(t)}</text>`;};
 const p=(d,dash=false,w=2)=>{s+=`<path d="${d}" fill="none" stroke="#16374a" stroke-width="${w}"${dash?' stroke-dasharray="6 5"':''}/>`;};
 const dot=(x,y)=>s+=`<circle cx="${x}" cy="${y}" r="3.5" fill="#16374a"/>`;
 const sym=(id,x,y,label='',rotation=0)=>{const k=symbolKnowledge.find(k=>k.id===id);s+=`<a href="${k.href}" target="_blank" rel="noopener" data-symbol="${id}" aria-label="${escape(k.name+'：'+label)}"><title>${escape(k.name+' · '+k.description)}</title><g transform="translate(${x} ${y}) rotate(${rotation})" fill="white" stroke="#16374a" stroke-width="2" stroke-linejoin="round">${glyph[id]}</g>`;if(showNames)tx(x+31,y-16,label||k.name,13);else tx(x+31,y-16,(label.match(/^[A-Za-z]+[0-9]*/)||[])[0]||k.term,12);s+='</a>';};
 const heading=selection==='inverter'?'逆变器内部 · 单相全桥 LC 原理示例':selection==='combination'||selection==='bus'?'光伏并网 · 系统单线示意':selection==='pv'?'光伏组件 · 正负端与串联连接':selection==='dc'?'直流连接 · 双导体示意':'交流连接 · 单相 L / N / PE 示例';
 tx(40,47,heading,25);tx(40,78,'点击符号查看名称、术语与知识说明；常用符号教学绘制，逐项标准图形尚待核验。');
 if(selection==='combination'||selection==='bus'){
  sym('grid',550,147,'上级交流电网');p('M550 182V210');sym('breaker',550,240,'QF1 · 断路器');p('M550 270V300');sym('transformer',550,340,'T1 · 接入变压器（可选）');p('M550 380V410');sym('meter',550,440,'Wh1 · 计量');p('M550 470V500');p('M140 500H920',false,5);dot(550,500);tx(150,484,'用户交流母线 · 电压等级按项目配置');
  p('M230 500V520');sym('breaker',230,550,'QF2 · 断路器');p('M230 580V606');sym('converter',230,630,'INV1 · 逆变器',180);p('M230 654V690');sym('pv',230,710,'PV · 组串/阵列');dot(230,500);
  p('M790 500V520');sym('breaker',790,550,'QF3 · 断路器');p('M790 580V620');sym('resistor',790,650,'用电负载（等效）');dot(790,500);tx(40,774,'一条线表示一个回路。变压器、保护与计量位置是示例，不由当前 3D 场景自动确定。',13);
 }else if(selection==='inverter'){
  // Ideal-switch full bridge. A-B output is electrically distinct from the DC negative rail.
  p('M100 180H650M100 520H650');sym('terminal',100,180,'DC+');sym('terminal',100,520,'DC−');p('M240 180V320M240 380V520');sym('capacitor',240,350,'Cdc');dot(240,180);dot(240,520);
  for(const x of [430,650]){p(`M${x} 180V230M${x} 290V410M${x} 470V520`);sym('switch',x,260,x===430?'S1':'S3');sym('switch',x,440,x===430?'S2':'S4');dot(x,180);dot(x,520);}
  // A routed above B; crossing B bridge at y330 is explicitly insulated by bridge hop.
  p('M430 330H638Q650 314 662 330H730');dot(430,330);sym('inductor',760,330,'');p('M790 330H940V360');sym('resistor',940,390,'R负载');p('M940 420V580H700V370H650');dot(650,370);
  p('M840 330V425M840 485V580');sym('capacitor',840,455,'Cf');dot(840,330);dot(840,580);tx(735,304,'Lf',13);tx(443,318,'A',13);tx(663,365,'B',13);
  if(showLeaders){p('M350 640H620',true);tx(365,666,'PWM 控制 S1–S4（控制关系，不是功率导线）',13);}
  tx(40,720,'此为单相电压源全桥 + LC 教学例，非现有组串逆变器的实际厂家电路。',14);tx(40,747,'S1–S4 用理想开关等效；驱动、反并联二极管、保护及 MPPT/DC-DC 未展开。',13);tx(40,774,'并网型号可采用 LCL 等其他拓扑；不能用此图推断并网保护、器件型号或施工接线。',13);
 }else if(selection==='pv'||selection==='dc'){
  if(selection==='pv'){
   [230,480,730].forEach((x,i)=>{sym('pv',x,300,`M${i+1}`);sym('terminal',x-55,360,'−');sym('terminal',x+55,360,'+');p(`M${x-55} 360V330H${x-12}V320M${x+55} 360V330H${x+12}V320`);if(i<2)p(`M${x+60} 360H${x+190}`);});p('M170 360H110V490H330M790 360H920V490H700');sym('terminal',330,490,'串负端 DC−');sym('terminal',700,490,'串正端 DC+');tx(70,620,'三个符号仅用于展示串联：前一组件正极接后一组件负极。');tx(70,650,'不代表实际组件数量满足逆变器启动电压；旁路二极管与内部子串未展开。');
  }else{p('M190 270H870M190 420H870');for(const x of[190,870]){sym('terminal',x,270,x===190?'组串 DC+':'逆变器 DC+');sym('terminal',x,420,x===190?'组串 DC−':'逆变器 DC−');}tx(100,550,'两条实线为正、负导体；实际颜色、线径、连接器及保护依项目资料。');}
 }else{
  ['L（相线）','N（中性线）','PE（保护导体）'].forEach((v,i)=>{let y=240+i*130;p(`M220 ${y}H850`);sym('terminal',220,y,v);sym('terminal',850,y,'设备端');});p('M600 500V565');sym('earth',600,590,'设备外壳 PE');dot(600,500);tx(80,660,'此页选择单相三导体作教学示例，不代表所有逆变器均有 N 端。');tx(80,690,'三相三线、三相四线及保护接地应按产品与项目切换，未确认制式不能直接套用。');
 }
 tx(40,817,'实心点：连接；跨线拱桥：不连接。仅教学参考，不代替审图、厂家图纸或电气施工。',12);
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 850" role="img" aria-label="${escape(heading)}"><rect width="1100" height="850" fill="#fff"/><g font-family="Microsoft YaHei,Noto Sans CJK SC,sans-serif">${s}</g></svg>`;
}
export const symbolCatalog=symbolKnowledge.map(k=>({id:k.id,name:k.name,meaning:k.description,scope:'教学示意；具体设备参数和内部电路应由厂家及项目资料确认',sourceTitle:symbolSources[0].title,sourceUrl:symbolSources[0].url,standard:'IEC 60617 符号体系参考；未核验单项标准图形或编号',status:k.verification,term:k.term}));

export const nationalStandardSources=[{title:'GB/T 4728.6—2022 电气简图用图形符号 第6部分：电能的发生与转换',url:'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=01195C7C62A31C6D9F84B2A6B106EA71'},{title:'GB/T 4728.7—2022 电气简图用图形符号 第7部分：开关、控制和保护器件',url:'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=D0D8E532BD220616FADD0B9D3A4E1346'}];
