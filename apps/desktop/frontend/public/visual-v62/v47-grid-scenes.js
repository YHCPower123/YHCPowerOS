/** V47 conceptual power-system teaching maps. X/Z are layout coordinates, not
 * metres, surveyed station locations or electrical clearances. No dispatch,
 * steady-state calculation, operational setpoint or project writeback exists.
 * The voltage ladder is ONE illustrative AC path, not a compulsory sequence
 * through which every real generator or every customer must pass.
 */
const node=(id,label,kind,x,z,note,size=5)=>({id,label,kind,position:[x,z],size,note});
const ac=(from,to,label,kv,extra={})=>({from,to,type:'ac',label,...(kv===undefined?{}:{kv}),direction:'forward',...extra});
const data=(from,to,label='状态 / 调度关系（概念）')=>({from,to,type:'data',label,direction:'both'});
const disclaimer='分层教学拓扑，不是实际网架或变电站设计；位置、设备数和流向不代表容量、实时出力或运行指令。通信与综合能源关系不参与电能通道，交叉没有节点就不连接。';
function sourceNodes(modern){
 const definitions=[
  ['thermal','火电','thermal','常规火力发电类别示意；不表示特定燃料、机组容量或实际污染物排放。'],
  ['nuclear','核电','nuclear','核能发电类别示意；不是反应堆系统或核安全设计。'],
  ['hydro','水电','hydro','水力发电类别示意；未建立流量、水头或库容模型。'],
  ['pumped','抽水蓄能','pumped','可在发电与抽水工况之间转换；双向线路表示能力，不能同时按两种方向计算功率。']
 ];
 if(modern)definitions.unshift(
  ['pv','光伏','pv','光伏系统的交流汇集侧示意，逆变转换包含在系统功能中；不是组件直流直接送入升压变。'],
  ['wind','风电','wind','风电场交流汇集侧示意；并网变流和场内集电未展开，不推断固定出力。'],
  ['bio','生物质等','bio','生物质发电类别示意，不将各类新能源都等同间歇性电源。']
 );
 return definitions.map(([id,label,kind,note],i)=>node(id,label,kind,modern?-36+i*12:-24+i*16,-24,note,kind==='pumped'||kind==='hydro'?6:5.5));
}
function gridNodes(){return [
 node('step-up','电源升压环节','stepup',0,-14,'把各厂站自身的变流、集电后升压环节合并为一处图标，绝不是多座电厂共用一台变压器；示意汇入500kV通道。',5.5),
 node('transmission-500','500 kV 输电线路','transmission',0,-5,'交流输电线路与铁塔识别；杆塔是线路支承，不是变压或功率转换设备。无真实相序、绝缘距离或线路设计。',3.2),
 node('substation-500','500 kV 枢纽变电站','ehv500',0,4,'图中以500kV侧接入、220kV侧送出表达一次降压层级；主变组别、台数与站内母线均未展开。',6),
 node('substation-220','220 kV 区域变电站','hv220',0,13,'本示例从220kV降至110kV，真实电网也可能采取其他层级与接法。',5.5),
 node('substation-110','110 kV 配电变电站','hv110',0,22,'本示例由110kV向10kV配电网供电；不把高压线路直接连到居民末端。',5.5),
 node('distribution','10 / 0.4 kV 配电降压','stepdown',0,31,'汇总末端配电变压器与低压配电功能。下方是用电类别代表，不表示所有工农业或商业用户都只能低压接入。',5)
];}
function users(){return [
 node('agri','第一产业 · 农业','agri',-24,42,'农业、灌溉等用电类别代表；非真实泵站或种植负荷模型。',4.5),
 node('industry','第二产业 · 工业','industry',-8,42,'工业用电类别代表；大型工厂常有更高电压接入，本图仅绘末端配电供电例。',5),
 node('commercial','第三产业 · 商业','commercial',8,42,'商业与服务业用电类别代表；无建筑能耗、需量或负荷曲线。',4.5),
 node('residential','居民用电','residential',24,42,'居民低压用电类别代表；不是具体小区线路或供电可靠性方案。',4.5)
];}
function mainEdges(sources,pumpMode){return [
 ...sources.map(n=>ac(n.id,'step-up',n.kind==='pumped'?'发电 / 抽水双向能力':'厂站交流汇集（简化）',undefined,n.kind==='pumped'?{reverseIn:[pumpMode]}:{})),
 ac('step-up','transmission-500','升压后汇入输电通道',500),
 ac('transmission-500','substation-500','500 kV 交流输电',500),
 ac('substation-500','substation-220','500 / 220 kV 降压后送出',220),
 ac('substation-220','substation-110','220 / 110 kV 降压后送出',110),
 ac('substation-110','distribution','110 / 10 kV 降压后配电',10),
 ...['agri','industry','commercial','residential'].map(id=>ac('distribution',id,'末端低压供电示例',.4))
];}
function traditional(){
 const sources=sourceNodes(false);
 return {
  id:'grid-traditional',title:'传统电力系统结构',group:'grid',summary:'上方集中电源，中间输电与逐级配电，下方四类用户。抽水蓄能仍有双向能力，传统调度只通过通信关系表达。'+disclaimer,
  nodes:[...sources,...gridNodes(),...users(),node('dispatch','传统调度','dispatch',24,5,'代表发电、输电和配电运行协调的通信关系，不是电源或变电站；这里没有在线控制或可执行指令。',5)],
  edges:[...mainEdges(sources,'pumping'),...sources.map(n=>data('dispatch',n.id)),data('dispatch','transmission-500'),data('dispatch','distribution')],
  modes:[
   {id:'generation',label:'常规供电 · 抽蓄发电示意',note:'仅显示电源向用户供电的方向；抽蓄处于发电方向，箭头不代表出力比例或调度安排。'},
   {id:'pumping',label:'抽水蓄能 · 抽水示意',note:'只把抽蓄支路改为从电网吸收电能的方向，其他用户仍受电；不是全网反向，也不演算储能水位与损耗。'}
  ]
 };
}
function modern(){
 const sources=sourceNodes(true);
 const supplementary=[
  node('storage','电网侧储能系统','storage',-24,13,'电化学储能系统功能汇总，包含所需变流与升压接口；示例在220kV层级交流接入，不是电池直连高压，也不是跨多个电压层级共用一个物理端口。',5),
  node('integrated','综合能源协同','integrated',-24,28,'电、热、冷等多能协同的功能节点；紫色关系线不等于电力导线、不指定介质、不等同一台已建能源站。',5),
  node('dispatch','智能调度','dispatch',24,5,'多源、多储和需求侧参与的授权信息协同示意；通信不限定5G，也不表示普通企业云获得调度权。没有真实测量或控制。',5),
  node('charger','普通充电负荷','charger',40,42,'本图普通充电桩只从电网取电；具备充电能力不自动具备向电网放电能力。',4),
  node('v2g','V2G · 条件具备时','v2g',40,28,'独立说明车网双向互动能力：车辆、双向充放电设备、接入及授权等条件需满足。不是普通充电桩的默认功能，也不保证任意车辆可反送。',4.5)
 ];
 return {
  id:'grid-modern',title:'新型电力系统结构',group:'grid',summary:'保留传统电源和完整输配电层级，新增风光、生物质、储能、智能调度、多能协同以及条件性的车网互动。'+disclaimer,
  nodes:[...sources,...gridNodes(),...users(),...supplementary],
  edges:[
   ...mainEdges(sources,'renewable-charge'),
   ac('storage','substation-220','储能站交流接口（含变流升压功能）',220,{inactiveIn:['normal'],reverseIn:['renewable-charge']}),
   ac('distribution','charger','普通充电 · 只消费电能',.4),
   ac('distribution','v2g','条件满足的双向充放电',.4,{inactiveIn:['normal','renewable-charge'],reverseIn:['flexibility']}),
   ...[...sources.map(n=>n.id),'storage','transmission-500','distribution','agri','industry','commercial','residential','charger','v2g','integrated'].map(id=>data('dispatch',id,'授权状态 / 协调关系（不限定通信介质）')),
   ...['agri','industry','commercial','residential','storage'].map(id=>({from:'integrated',to:id,type:'integrated',direction:'both',label:'多能协同关系（不是电力导线）'}))
  ],
  modes:[
   {id:'normal',label:'多源供电 · 储能与V2G待机',note:'展示多种电源及需求侧的结构；储能和V2G不画活动能流。没有假设各机组同时满发或任意车辆具备双向能力。'},
   {id:'renewable-charge',label:'富余电能 · 储能充能示意',note:'储能支路转为充电、抽蓄支路转为抽水；仅说明可能吸纳富余电能的方向，不宣称算法已判断富余或调度最优。'},
   {id:'flexibility',label:'灵活支撑 · 储能放电 / V2G示意',note:'储能和抽蓄取发电方向，V2G支路在条件具备的前提下示意反向送电；普通充电负荷仍单向取电，不代表实时可用容量。'}
  ]
 };
}
export const gridScenes=[traditional(),modern()];
