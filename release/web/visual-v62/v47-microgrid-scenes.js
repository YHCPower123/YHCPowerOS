/** V47 microgrid teaching definitions. All coordinates and sizes are display
 * spacing, not engineering dimensions. No control commands or sizing model.
 * Edges describe conversion boundaries; mode masks isolate the public grid. */
const scope='微电网连接与稳态关系的符号教学。图中大小、动画速度、颗粒数量不对应功率或容量，不进行设备选型、定容、调度求解或实际能量平衡计算。源侧供给与用能需求相等只是符号约束，储能充电和放电不能同时作为同一时刻的净功率。没有控制指令、启停下发、保护整定、并网许可或现场操作步骤；设备配电保护、接地、消防、辅助电源和上级变压器未展开，不因未画出而可省略。';
const node=(id,label,kind,position,size,note)=>({id,label,kind,position,size,note});
const edge=(from,to,type,label,direction='forward',extra={})=>({from,to,type,label,direction,...extra});
function microgrid({id,title,island=false,wind=false,diesel=false,ev=false}){
 const sources=['pv',...(wind?['wind']:[]),'battery',...(diesel?['diesel']:[])];
 const xs=sources.length===2?[-7,7]:sources.length===3?[-12,0,12]:[-18,-6,6,18];
 const x=id=>xs[sources.indexOf(id)];
 const nodes=[
  node('pv','光伏阵列','pv',[x('pv'),-14],6,'光伏组件在此形成直流源；经独立光伏逆变器接交流母线，不把组件直接并到交流电网。'),
  node('pv-inverter','光伏并网逆变器','inverter',[x('pv'),-6],3.5,'光伏 DC 转为 AC 的设备边界；没有兼作储能 PCS，不展示实际 MPPT、相序、额定电压或保护回路。'),
  ...(wind?[node('wind','风电机组 · AC 功能边界','wind',[x('wind'),-14],6,'将风轮、发电与该机组所需的变流并网环节合并为完整风电机组功能边界，输出以交流等值表示；不表示原始发电机可省略必要变流、变压和保护直接并网。')]:[]),
  node('battery','储能电池系统','storage',[x('battery'),-14],5,'电池侧是直流，BMS 与主保护属于设备功能边界；主功率必须经过独立 PCS 后接交流母线。没有光伏与电池直流直连。'),
  node('storage-pcs',island?'双向 PCS · 离网能力条件':'双向储能 PCS','pcs',[x('battery'),-6],3.5,island?'交流耦合的双向变流边界。孤网稳态只在该系统已具备经验证的电压/频率参考及功率协调条件下成立；构网是能力条件，不由此外观证明，不承诺黑启动、无缝切换或控制性能。':'交流耦合的双向变流边界。充电时 AC→DC、放电时 DC→AC；当前并网符号快照选取放电参与供电，不把双向能力理解为同时充放电。'),
  ...(diesel?[node('diesel','柴油发电机组','diesel',[x('diesel'),-14],5,'独立交流电源功能边界。本例并网快照选取待机、孤网稳态选取参与供电，仅是两张符号状态图，不演示启动、同步并列、负荷分配、调速励磁、最低出力或黑启动程序。')]:[]),
  node('ac-bus','微电网交流母线','bus',[0,3],6,'光伏、储能及可选风电/柴油支路在交流侧汇合。此母线不是直流汇流箱，未指定额定电压、短路能力或容量。'),
  node('site-load','本地用电负荷','load',[-13,3],4.5,'建筑或工商业用电负荷的合并边界，只消费电能，不假设电动机等全部负荷可在孤网中任意启动。'),
  ...(ev?[
   node('dc-charger','直流充电设备','charger',[13,3],3.5,'母线交流先进入充电设备完成 AC/DC 转换，再通过受控直流充电接口连接车辆；没有把交流母线或储能电池直接接到车端。'),
   node('ev','电动汽车 · 充电负荷','ev',[13,14],4.5,'普通单向直流充电负荷；本场景没有 V2G、反向放电、车辆供电或双向充电授权。是否允许充电与充电功率另由实际系统确定。')
  ]:[]),
  node('pcc','公共连接点 · 并离网边界','switch',[0,14],3.5,island?'PCC 是微电网与公用电网之间的电气隔离边界。孤网稳态下两侧连接边均置为断开，不仅停止箭头；本图不演示开合闸次序、同期或切换控制。':'公用电网与本地交流系统的连接边界；本例仅并网，不提供孤网运行模式或停电备电承诺。'),
  node('grid','公用电网等值边界','grid',[0,24],5,'上级公用电网的等值接口，未指定并网电压和容量。双向属性仅用于表达交换方向的可能性，不代表已获准上网；默认并网快照取电网补充本地供电。')
 ];
 const isolation=island?{inactiveIn:['island-stable']}:{};
 const edges=[
  edge('pv','pv-inverter','dc','光伏直流输入'),
  edge('pv-inverter','ac-bus','ac','光伏逆变后的交流支路'),
  ...(wind?[edge('wind','ac-bus','ac','完整风电机组的交流等值输出')]:[]),
  edge('battery','storage-pcs','dc','电池 DC 双向主回路','both'),
  edge('storage-pcs','ac-bus','ac','PCS AC 双向储能支路','both'),
  ...(diesel?[edge('diesel','ac-bus','ac','柴油机组交流支路 · 并网快照待机','forward',{inactiveIn:['grid-connected']})]:[]),
  edge('ac-bus','site-load','ac','本地用电支路'),
  ...(ev?[
   edge('ac-bus','dc-charger','ac','充电设备交流输入'),
   edge('dc-charger','ev','dc','普通单向直流充电 · 无 V2G')
  ]:[]),
  edge('grid','pcc','ac','公用电网至 PCC','both',isolation),
  edge('pcc','ac-bus','ac','PCC 至微电网母线','both',island?{inactiveIn:['island-stable']}:{})
 ];
 const modes=[{id:'grid-connected',label:'并网稳态',note:'公用电网经 PCC 接入。当前箭头是光伏/可选其他电源、储能放电和电网补充共同供电的一幅符号快照，不表示实测功率或最优策略；是否送电和储能是否充电均需实际运行条件，不能据此下发操作。'}];
 if(island)modes.push({id:'island-stable',label:'孤网稳态 · 条件假设',note:'假设已完成安全隔离，且系统具备验证过的电压/频率参考、保护及供需协调条件。PCC 两侧电气边均断开，公用电网不参与孤网供电。源侧供给与负荷需求的平衡仅为符号约束，未计算容量、可持续时长、启动冲击或弃电。不是切换过程、控制命令、黑启动或无缝切换证明。'});
 const combination=[...(wind?['风电']:[]),'光伏',...(diesel?['柴油发电']:[]),'储能',...(ev?['直流充电']:[])].join(' + ');
 return {id,title,summary:combination+'通过交流母线组成'+(island?'具备并网与条件性孤网稳态教学模式的组合。':'仅并网运行的组合，不包含孤网模式。'),group:'microgrid',note:scope,nodes,edges,modes};
}
export const microgridScenes=[
 microgrid({id:'microgrid-grid-pv-storage',title:'并网微电网 · 光储'}),
 microgrid({id:'microgrid-grid-pv-storage-ev',title:'并网微电网 · 光储充',ev:true}),
 microgrid({id:'microgrid-grid-wind-pv-storage',title:'并网微电网 · 风光储',wind:true}),
 microgrid({id:'microgrid-grid-wind-pv-storage-ev',title:'并网微电网 · 风光储充',wind:true,ev:true}),
 microgrid({id:'microgrid-island-pv-storage',title:'并 / 离网微电网 · 光储',island:true}),
 microgrid({id:'microgrid-island-wind-pv-storage',title:'并 / 离网微电网 · 风光储',island:true,wind:true}),
 microgrid({id:'microgrid-island-wind-pv-diesel-storage-ev',title:'并 / 离网微电网 · 风光柴储充',island:true,wind:true,diesel:true,ev:true})
];
