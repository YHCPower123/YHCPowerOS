// Utility-scale topology teaching data. Positions/sizes are visual metres,
// not an equipment schedule or engineering layout. Positions are envelope centres
// except array support bases. Runtime owns mesh/port creation.
const zoneNodes=(id,label,x)=>[
  ...[-5,5].flatMap((dx,i)=>[
    {id:`${id}-array-${i+1}`,label:`${label} · 固定支架阵列 ${i+1}`,kind:'array',position:[x+dx,0,-12],size:[8.4,2.8,10],rows:3,cols:6,pitch:25,yaw:0,
      note:'地面固定倾角阵列，正面朝南（+Z）。显示少量组件代表一个阵列区，不据显示片数推算电站容量；支架基础、行间距及遮挡尚未工程校核。'},
    {id:`${id}-inverter-${i+1}`,label:`${label} · 三相组串逆变器 ${i+1}`,kind:'inverter',position:[x+dx,.9,-3.5],size:[1.2,1.8,.75],
      note:i===0?'本教学支路演示独立直流汇集/隔离保护后进入适配输入的三相逆变器，不意味着所有组串机都应前置汇流箱；输入电压电流、组串并联及保护需与设备核验。':'直达组串机示例：可由机内集成直流隔离/保护，各组串应接入适配的独立 MPPT 输入，不可任意跨 MPPT 并联。外壳及端点仅为功能示意，不套用厂家型号与端子布局。'}
  ]),
  {id:`${id}-dc-protection-1`,label:`${label} · 独立直流汇集保护（示例选型）`,kind:'combiner',position:[x-3,.65,-3.5],size:[.8,1.3,.5],asset:'assets/dc-combiner.glb',
    note:'仅示例一个采用独立直流汇集/隔离保护的支路，复用直流汇流箱外观；不表示每条组串逆变器支路都必须配置。并联数、熔断/隔离/SPD及输入电流需按适配方案设计，图中不补造额定值。'},
  {id:`${id}-lv-bus`,label:`${label} · 三相低压汇集柜`,kind:'bus',position:[x,1.1,2],size:[2.2,2.2,1.2],
    note:'本区两路逆变器交流出线在低压侧汇集，不与另一分区共用低压回路。柜内代表各支路断路/隔离与母线汇集功能；保护整定、接地和具体回路器件未展开。'},
  {id:`${id}-unit-transformer`,label:`${label} · 单元升压箱变`,kind:'transformer',position:[x,1.2,6.5],size:[3,2.4,2.2],asset:'assets/box-transformer.glb',
    note:'单元升压：三相低压交流→三相中压集电。仅复用通用封闭箱体外观，不显示内部相制、绕组、额定电压、容量或接线组别；不同于升压站主变。'},
  {id:`${id}-mv-feeder`,label:`${label} · 中压集电馈线柜`,kind:'switchgear',position:[x,1.1,11],size:[1.2,2.2,1.4],
    note:'本分区独立中压集电馈线的教学开关节点，接往升压站集电母线。未作开断能力、保护整定或电缆选型。'}
];
const zoneEdges=(id,label)=>[
  ...[1,2].flatMap(i=>[
    ...(i===1?[
      {from:`${id}-array-${i}`,to:`${id}-dc-protection-1`,type:'dc',role:'generation',label:`${label} · 直流汇集保护示例`},
      {from:`${id}-dc-protection-1`,to:`${id}-inverter-${i}`,type:'dc',role:'generation',label:`${label} · 经保护的直流输入`}
    ]:[{from:`${id}-array-${i}`,to:`${id}-inverter-${i}`,type:'dc',role:'generation',label:`${label} · 组串直达机内隔离/MPPT`}]),
    {from:`${id}-inverter-${i}`,to:`${id}-lv-bus`,type:'lv3',role:'generation',label:`${label} ${i} · 三相低压交流`}
  ]),
  {from:`${id}-lv-bus`,to:`${id}-unit-transformer`,type:'lv3',role:'generation',label:`${label} · 低压侧汇集`},
  {from:`${id}-unit-transformer`,to:`${id}-mv-feeder`,type:'mv3',role:'generation',label:`${label} · 单元升压后的中压侧`},
  {from:`${id}-mv-feeder`,to:'collector-bus',type:'mv3',role:'generation',label:`${label} · 独立中压集电馈线`}
];

export const utilityScenes=[{
  id:'utility',
  title:'集中式地面光伏 · 分区汇集与升压送出',
  summary:'两个地面固定支架分区各自逆变、低压汇集和单元升压，经独立中压馈线汇入升压站，再由主变升压送至电网边界。',
  note:'教学缩略场景，不是施工图或并网方案。A/B 区为空间分离的地面阵列分区；低压、中压、高压只表示本场景相对电压层级，不给定项目额定参数。线束和端点是功能示意，不代表实际电缆根数、相序、端子或保护配置；直流分正负极，交流线表示三相回路束，不逐相展开，也不表示 N/PE 配置。单元箱变与升压站主变是两个不同升压层级。组件数量、倾角、外包络和间距不构成发电量、容量、用地、结构、接地、防雷或并网审批依据。一条支路演示独立直流保护，另一条演示组串直达兼容机内保护的逆变器，不将独立汇流作为通用强制配置。站房仅作背景，站用电和计量保护二次回路未展开；CT/PT 一次间隔在主回路中，电能表为二次采样设备而非高压串联器件。',
  defaultHour:12,
  nodes:[
    ...zoneNodes('a','A 区',-17),
    ...zoneNodes('b','B 区',17),
    {id:'collector-bus',label:'升压站 · 三相中压集电母线',kind:'bus',position:[0,1.1,16],size:[8,2.2,1.4],
      note:'A/B 两条独立中压馈线在此汇集。简化为单段母线，未表示母联、备用间隔或实际运行方式。'},
    {id:'main-mv-switch',label:'升压站 · 主变中压进线柜',kind:'switchgear',position:[0,1.2,20],size:[1.4,2.4,1.4],
      note:'集电母线至主变中压侧的功能开关间隔，非 V29 单相开关实物；隔离、断路和保护功能在本层级合并表达。'},
    {id:'main-transformer',presentation:'oil-transformer',label:'升压站 · 主升压变压器',kind:'transformer',position:[0,2,25],size:[5.6,4,4],
      note:'主升压：三相中压集电→三相高压送出。采用可辨认的油浸式主变功能外观，不使用单相两绕组教学资产冒充三相主变；未表达内部结构、容量、变比或接线组别。'},
    {id:'export-switch',presentation:'hv-switchyard',label:'升压站 · 高压送出间隔',kind:'switchgear',position:[0,1.5,30.5],size:[2,3,2],
      note:'高压出口的开关/隔离功能集合，仅为中性外形与教学端点，不声称满足电气净距或开断要求。'},
    {id:'export-meter',presentation:'metering-interval',measurementRole:'export-settlement',label:'送出 · CT/PT 一次计量间隔',kind:'switchgear',position:[0,1.6,35],size:[2.2,3.2,2],
      note:'此节点代表含互感器的一次计量间隔位置，不是把电能表串入高压主回路。电能表通过 CT/PT 二次回路取样，二次接线和结算计量边界尚未展开。'},
    {id:'grid-boundary',presentation:'grid-hv',measurementRole:'pcc-boundary',label:'送出线路 · 外部电网边界',kind:'grid',position:[0,3,42],size:[4,6,3],
      note:'外部电网边界及高压送出方向的教学终点，不表示具体并网点、线路工程或接入批准。'},
    {id:'control-building',label:'升压站 · 控制站房（背景）',kind:'building',position:[-12,2,25],size:[6,4,5],asset:'assets/environments/flat-building.glb',
      note:'复用平屋面建筑外观作为控制站房体量背景。不是住宅屋顶光伏分区，未展开站用电、保护屏或实际站房设计。'}
  ],
  edges:[
    ...zoneEdges('a','A 区'),...zoneEdges('b','B 区'),
    {from:'collector-bus',to:'main-mv-switch',type:'mv3',role:'generation',label:'三相中压 · 集电母线汇出'},
    {from:'main-mv-switch',to:'main-transformer',type:'mv3',role:'generation',label:'主变 · 中压输入侧'},
    {from:'main-transformer',to:'export-switch',type:'hv3',role:'grid',label:'主变升压后 · 三相高压'},
    {from:'export-switch',to:'export-meter',type:'hv3',role:'grid',label:'高压一次送出通道'},
    {from:'export-meter',to:'grid-boundary',type:'hv3',role:'grid',label:'高压送出线路 · 电网边界'}
  ]
}];
