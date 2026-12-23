// Independent conceptual single-line teaching scenes. Three-phase edges are bundles,
// not one phase, manufacturer terminal assignments, protection settings or construction plans.
const bounds='独立三相单线教学示意：每条交流连线代表三相回路，不展开各相、N、PE或保护二次回路。设备外观为复用资产，接口由场景生成，非厂家端子；未确定额定电压、容量、导线截面、保护整定、计量结算或并网审批方案。南向为 +Z。';
const n=(id,label,kind,position,size,extra={})=>({id,label,kind,position,size,...extra});
const e=(from,to,type,label,role='generation')=>({from,to,type,label,role});
// Compact exhibition row: true device width + a visible gap, common exposed front.
// The gap is a viewing choice, not an installation or maintenance clearance.
function lineUp(nodes,ids,startX,frontZ,gap=.25){let x=startX;for(const id of ids){const node=nodes.find(n=>n.id===id);node.position[0]=x+node.size[0]/2;node.position[2]=frontZ-node.size[2]/2;x+=node.size[0]+gap;}}
function generation(){
 const nodes=[n('factory-building','厂房屋顶（视觉包络）','building',[0,2.5,-6],[22,5,10],{asset:'assets/industrial-roof.glb',note:'既有双坡彩钢瓦屋顶外观按包络缩放，Y=5 m仅为屋脊最高点；组件跟随实际南坡，非结构或防水设计。'})],edges=[];
 for(let i=1;i<=3;i++){
  const x=(i-2)*7;
  // Sampled from the existing industrial-roof GLB after its 22 × 5 × 10 envelope fit.
  // The geometry samples each actual row plane again; these conservative bounds and
  // the south-edge terminal height keep routing tied to the same physical envelope.
  const slope=.41052639888217,roofY=z=>4.77715830603472-slope*(z+6),z=-3.6,depth=3.6;
  nodes.push(n('pv-array-'+i,'南坡贴屋面光伏阵列 '+i,'array',[x,roofY(z),z],[6,.24,depth],{rows:2,cols:4,pitch:Math.atan(slope)*180/Math.PI,yaw:0,support:'metal',roofPose:{kind:'metal',host:'factory-building',mount:'low-rail-clamp',terminalY:roofY(z+depth/2)+.17,boundsY:[roofY(z+depth/2)-.02,roofY(z-depth/2)+.30]},note:'组件逐排跟随实际彩钢屋面南坡，以低位夹具和短支承导轨安装，不跨屋脊架设独立高支架；夹具位置仅几何示意，不证明锁边型号匹配或屋面承载。行列不用于真实串电压或容量匹配。'}));
  nodes.push(n('dc-isolator-'+i,'可选独立直流汇流 / 保护箱 '+i,'isolator',[x,1.15,-.1],[.55,.75,.24],{asset:'assets/dc-combiner.glb',optional:true,equipmentRole:'optional-dc-combiner-protection',note:'为展示单列的可选小型 DC 汇流 / 保护箱，不意味着每台组串逆变器都必须配置；实际可直入逆变器或采用集成保护。箱体展开看接口，墙面 / 支座未建模；一条 DC 双极边表示汇总，不推定实际组串数量、熔断器或 SPD 配置。'}));
  nodes.push(n('inverter-'+i,'三相组串逆变器 '+i,'inverter',[x,.9,2.2],[1.05,1.8,.6],{asset:'inverter.glb',note:'复用逆变器外观作为工商业三相设备示意；并非该外观资产的厂家三相型号证明。'}));
  edges.push(e('pv-array-'+i,'dc-isolator-'+i,'dc','阵列 '+i+' 独立直流流向'),e('dc-isolator-'+i,'inverter-'+i,'dc','独立 DC 输入'),e('inverter-'+i,'pv-ac-combiner','lv3','逆变器 '+i+' 直入汇流柜内支路保护'));
 }
 nodes.push(n('pv-ac-combiner','光伏交流汇流柜','combiner',[0,1,7.3],[1.6,2,.8],{asset:'assets/ac-distribution.glb',note:'三台逆变器直接接入交流汇流柜，各支路开关 / 保护在本例汇流柜内集成，不再外置三台独立保护柜；这不等于取消必要保护。支路并联而非逆变器串联，内部器件与整定未展开。'}));
 nodes.push(n('pv-grid-cabinet','光伏并网柜 · 总开关 / 保护','switchgear',[3.2,1,7.3],[1.3,2,.75],{asset:'assets/ac-distribution.glb',controlRole:'pv-trip-interface',equipmentRole:'pv-grid-cabinet',note:'与光伏交流汇流柜分列：汇流柜合并多逆变器支路，并网柜承担本例的光伏总开关、隔离与保护接口；不是所有项目都必须有两台独立柜，部分功能可合柜。此处不展开四可或防逆流通信线。'}));
 nodes.push(n('pv-meter','光伏支路发电计量','meter',[0,.8,9.6],[.65,1.2,.35],{asset:'assets/energy-meter.glb',measurementRole:'generation',note:'只对应光伏支路发电量，与用户和公用电网的双向结算计量不同；不等于逆变器遥测估算值，是否独立装表及配置按实际方案核定。'}));
 edges.push(e('pv-ac-combiner','pv-grid-cabinet','lv3','汇流后进入独立光伏并网柜'),e('pv-grid-cabinet','pv-meter','lv3','光伏总保护后的支路发电计量'));
 lineUp(nodes,['pv-ac-combiner','pv-grid-cabinet','pv-meter'],-2.025,6.8);
 return {nodes,edges};
}
function lowVoltage(){const {nodes,edges}=generation();
 const row=['user-lv-main','user-lv-bus','load-feeder','user-capacitor-bank'];
 nodes.push(
 n('user-lv-bus','用户低压母线 · 光伏接入点','bus',[0,1,6.4],[1.2,2,.8],{controlRole:'pv-connection-bus',note:'光伏接到用户既有变压器后的低压母线，与厂用负荷并联；不是独立光伏升压支路，不代表母线额定参数。'}),
 n('user-lv-main','用户低压进线柜','switchgear',[0,1,6.4],[1.2,2,.8],{asset:'assets/ac-distribution.glb',note:'连接既有用户干式变压器低压侧与用户低压母线；电网供电时为进线方向，光伏反送时同一路径反向，不另设一台光伏变压器。'}),
 n('load-feeder','厂用负荷馈线柜','switchgear',[0,.8,6.4],[.7,1.6,.55],{note:'用户低压母线到厂用负荷的出线 / 保护功能位置，不是逆变器额外串接的交流保护柜。'}),
 n('factory-load','厂用三相负荷','load',[-9,1,15.5],[1.8,2,1.5],{note:'工艺用电负荷集合置于用户低压区外侧，远离逆变器交流引出通道；避免俯视时将逆变器馈线误认成负荷进线。不按外形推断用电功率。'}),
 n('user-capacitor-bank','用户低压电容补偿柜','capacitor',[0,1,6.4],[1.2,2,.7],{presentation:'capacitor-bank',note:'并接用户低压母线的无功补偿示意，不是工艺有功负荷，也不画发电 / 用电能流；是否需要、容量、投切及谐波适应性未选型。'}),
 n('user-transformer','既有用户干式降压变压器','transformer',[4.5,1.4,11.7],[2.8,2.8,2.2],{presentation:'dry-transformer',transformerDuty:'user-step-down',note:'本代表方案明确已有用户自有干式降压变压器：公用中压供电经它降到用户低压母线。光伏在低压侧接入，反送经过同一既有变压器，不是新增独立光伏升压变；不能由外观推定双向运行许可、容量或保护条件。'}),
 n('grid-meter','用户中压结算计量间隔 · CT / PT','meter',[7.1,1,12.575],[.8,1.4,.45],{presentation:'metering-interval',measurementRole:'settlement',controlRole:'pcc-reference',meteringArrangement:'primary-ct-pt',note:'用户与公用电网的中压边界结算计量，区别于光伏支路发电表。主回路用 CT 取电流、PT 取电压的概念间隔，表计属于二次层；不把低压电表直接串入中压，也不保证结算表数据可用于防逆流闭环。'}),
 n('grid-interface','用户高压进线柜','switchgear',[8.25,1.3,12.35],[1,2.6,.9],{equipmentRole:'user-mv-incoming',note:'用户高压配电室内的中压进线开关 / 保护功能位置，公用网来电经此到 CT/PT 计量间隔，再到用户变压器。没有据此确认产权边界、柜型、保护整定或双电源联络状态。'}),
 n('grid','公用电网 · 中压供电边界','grid',[11,1.4,12.15],[1.3,2.8,1.3],{presentation:'grid-mv',note:'本例为公用中压供电给已有用户变压器；光伏接入点在用户低压侧，不能把“光伏低压接入”误读成“公用电网低压供电”。'}),
 );
 // First field band is reserved for PV collection/grid-control functions.
 // User LV and HV rooms occupy separate rear-left and rear-right bands.
 lineUp(nodes,row,-6.7,12.8);
 edges.push(
 e('pv-meter','user-lv-bus','lv3','光伏接入用户变压器后的低压母线'),
 e('user-lv-bus','load-feeder','lv3','厂用负荷支路','load'),e('load-feeder','factory-load','lv3','供给厂用负荷','load'),
 e('user-lv-bus','user-capacitor-bank','lv3','母线并联无功补偿 · 无有功能流','support'),
 e('user-lv-bus','user-lv-main','lv3','低压母线 / 进线柜双向交换','grid'),
 e('user-lv-main','user-transformer','lv3','既有用户变压器低压侧','grid'),
 e('user-transformer','grid-meter','mv3','既有用户变压器中压侧 / 结算间隔','grid'),
 e('grid-meter','grid-interface','mv3','用户中压计量与进线柜','grid'),
 e('grid-interface','grid','mv3','公用中压供电边界 · 双向交换','grid')
 );
 return {id:'commercial-lv',title:'工商业光伏 · 既有用户变压器低压侧接入',summary:'三台逆变器直接汇入带支路保护的交流汇流柜，经光伏并网柜与发电计量接用户低压母线；公用中压供电经用户高压进线、CT/PT 计量和既有干式变压器到达该母线。',note:bounds+' 本例特指既有用户降压变压器的低压侧光伏接入，不是公用低压直供方案，也没有独立光伏升压变压器。参考图沿光伏送出方向保持无环，电网供电时从中压边界沿同一路径反向到低压负荷；箭头不改变变压器既有供电职责。柜间小缝仅为可视化排布，不是工程安装净距。',defaultHour:12,
 equipmentGroups:[
  {id:'pv-equipment-group',label:'光伏设备组',members:['pv-ac-combiner','pv-grid-cabinet','pv-meter'],monitorRoles:['local-gateway','anti-export'],note:'首排仅归组光伏交流汇流柜、并网柜及发电计量位；四可 / 本地协调与按需防逆流属于旁置监控功能，不插入一次功率节点，也不表示必须独立设柜。用户低压配电设备不属于这个组。'},
  {id:'user-lv-room-group',label:'用户低压配电室',members:row,note:'后排左侧仅包含用户低压进线、母线、厂用负荷馈线及无功补偿柜；光伏柜列和厂用负荷实物都在框外。柜间展示缝不是工程安装、检修或疏散净距。'},
  {id:'user-mv-room-group',label:'用户高压配电室',members:['user-transformer','grid-meter','grid-interface'],note:'后排右侧合并标示既有用户干式降压变压器、中压 CT/PT 结算计量间隔与高压进线柜；仅是本例功能分区，图中实际电压层级为中压。用户干变没有重复归入另一个独立框，公用电网在室外；透明边界不证明可以共室安装或满足防火分隔。'}
 ],peripherals:[{id:'user-oil-transformer-alternative',type:'transformer-alternative',host:'user-transformer',label:'用户油浸式配电变压器 · 替代类型',presentation:'oil-transformer',note:'仅为既有用户干式配变的备选类型解释，不与干式变同时新增连接；是否适用需另行核验环境、消防、运行和结构条件。'}],nodes,edges};
}
function mediumVoltage(){const {nodes,edges}=generation();
 nodes.push(n('pv-lv-protection','光伏升压侧低压总保护','switchgear',[0,1,12],[.9,2,.7]),
 n('pv-step-up','光伏专用升压变压器','transformer',[0,1.4,15.4],[2.8,2.8,2.2],{asset:'assets/box-transformer.glb',note:'仅服务光伏交流汇集后升压，不是用户原有厂用变压器；复用箱变外观。'}),
 n('pv-mv-protection','光伏中压并网保护接口','switchgear',[0,1.3,19],[1,2.6,.9],{note:'中压开关与保护功能的概念接口，非一次二次设计。'}),
 n('site-mv-bus','用户侧中压母线','bus',[0,1.4,22],[2.4,1.3,.7],{note:'光伏升压支路、用户降压支路与公用电网在此并接。'}),
 n('user-mv-feeder','用户自有环网柜 / 变压器馈线','switchgear',[-4,1.3,22],[1,2.6,.9],{equipmentRole:'user-rmu',note:'用户侧环网柜的变压器馈线功能位置；本例按放射状供电展示，不虚构双电源闭环或联络状态，柜型与保护配置未选型。'}),
 n('user-transformer','用户自有干式降压变压器','transformer',[-8,1.4,22],[2.8,2.8,2.2],{presentation:'dry-transformer',transformerDuty:'user-step-down',note:'独立于光伏专用升压变压器，采用三相干式外形教学示意，经降压向用户低压母线供电；不从外形推定绝缘、变比、容量、温升或认证。油浸式仅在备选说明中，不同时接入。'}),
 n('user-lv-main','用户低压配电总柜 / 母线','switchgear',[-8,1,26],[1.2,2,.8],{asset:'assets/ac-distribution.glb',note:'用户自有干式变压器的低压侧，分别接厂用负荷和无功补偿支路，不混作光伏升压前低压母线。'}),
 n('factory-load','厂用三相低压负荷','load',[0,1,26],[1.8,2,1.5],{note:'厂用负荷集合置于用户低压配电区之外，不把工艺用电设备画成配电柜。'}),
 n('grid-meter','中压结算计量间隔 · CT / PT','meter',[4,1,22],[.8,1.4,.45],{presentation:'metering-interval',measurementRole:'settlement',controlRole:'pcc-reference',meteringArrangement:'primary-ct-pt',note:'表示一次回路中 CT 电流采样与 PT 电压采样的计量间隔：CT 一次取样关系在主回路，PT 为电压采样关系，不把两者都串联成负荷。电能表位于二次抽象层，不将低压表本体直接串到中压；倍率、准确级、端序与二次接线未核验。'}),
 n('grid-interface','公用电网中压接口开关','switchgear',[7,1.3,22],[1,2.6,.9]),
 n('grid','公用电网 · 中压接口','grid',[11,1.4,22],[1.3,2.8,1.3],{presentation:'grid-mv',note:'公用中压供电边界；不把此边界符号当作一台用户自有升压设备。'}));
 nodes.push(n('user-capacitor-bank','用户低压电容补偿柜','capacitor',[-6.55,1,26.05],[1.2,2,.7],{presentation:'capacitor-bank',note:'在用户干式降压变压器后的低压母线并联，属于无功补偿，不是有功负荷或光伏发电支路；本例不计算容量、投切、功率因数或谐波。'}));
 edges.push(e('user-lv-main','user-capacitor-bank','lv3','用户低压母线无功补偿 · 无有功能流','support'));
 edges.push(e('pv-meter','pv-lv-protection','lv3','光伏汇流低压侧'),e('pv-lv-protection','pv-step-up','lv3','光伏升压变低压输入'),e('pv-step-up','pv-mv-protection','mv3','光伏升压后中压输出'),e('pv-mv-protection','site-mv-bus','mv3','光伏支路并接中压母线'),e('site-mv-bus','user-mv-feeder','mv3','用户变压器供电支路','load'),e('user-mv-feeder','user-transformer','mv3','厂用变中压输入','load'),e('user-transformer','user-lv-main','lv3','厂用变降压输出','load'),e('user-lv-main','factory-load','lv3','厂用低压负荷','load'),e('site-mv-bus','grid-meter','mv3','中压计量接口','grid'),e('grid-meter','grid-interface','mv3','并网保护边界','grid'),e('grid-interface','grid','mv3','中压供电 / 余电交换接口','grid'));
 return {id:'commercial-mv',title:'工商业光伏 · 独立升压支路',summary:'另一个独立教学方案：光伏经专用升压变接入中压母线；用户自有降压变作为另一条支路向厂负荷供电。',note:bounds+' 此为选定边界的中压接入示例，不意味着工商业光伏都需升压；光伏升压变与用户降压干式变为两台不同设备；用户环网柜、干式变、低压配电室与补偿柜是用户供电支路，不能与光伏接入设备混为一体。',defaultHour:12,equipmentGroups:[{id:'pv-equipment-group',label:'光伏设备组',members:['pv-ac-combiner','pv-grid-cabinet','pv-meter'],monitorRoles:['local-gateway','anti-export'],note:'首排为光伏交流汇流、并网与发电计量，四可 / 本地防逆流功能作为监控叠加。该方案随后还有独立光伏升压支路，不能复制成低压接到用户变压器后的方案。'},{id:'user-lv-room-group',label:'用户低压配电室',members:['user-lv-main','user-capacitor-bank'],note:'仅包含用户干式变压器降压后的低压总柜与无功补偿柜，不包含独立光伏升压前的柜列或工艺负荷。'},{id:'user-mv-room-group',label:'用户高压配电室',members:['site-mv-bus','user-mv-feeder','pv-mv-protection','grid-meter','grid-interface','user-transformer'],note:'中压侧功能分区包含用户干式降压变、用户馈线、母线、光伏中压接入间隔、结算计量与公用网接口；独立光伏升压变仍在本框外，用户降压支路与光伏升压支路仍是两条不同的电气路径。边界是讲解归组，不证明真实同室安装、产权或防火检修合格。'}],peripherals:[{id:'user-oil-transformer-alternative',type:'transformer-alternative',host:'user-transformer',label:'用户油浸式配电变压器 · 替代类型',presentation:'oil-transformer',note:'可作为干式变压器的备选类型讨论，不是与干式变同时串并接的第二台设备；适用性、消防、环境与结构条件需另行选型。'}],nodes,edges};
}
export const commercialScenes=[lowVoltage(),mediumVoltage()];
